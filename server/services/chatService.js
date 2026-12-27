const crypto = require('crypto');
const Contact = require('../models/Contact');
const Conversation = require('../models/Conversation');
const Message = require('../models/Message');
const { isMongoReady, loadState, saveState, deriveShortRef } = require('./chatFallbackStore');

const WELCOME_MESSAGE =
  "Hey! Welcome to GEEOOH. Curious about something I've built, exploring an idea, or just want to talk? I'm here to help you find your way around.";

const QUICK_ACTIONS = [
  'Explore my projects',
  'What can you build?',
  'Tell me about your skills',
  "Let's discuss an idea",
  'Talk to a human'
];

function hashToken(token) {
  return crypto.createHash('sha256').update(String(token || '')).digest('hex');
}

function safeCompareHash(a, b) {
  if (!a || !b || typeof a !== 'string' || typeof b !== 'string') return false;
  const bufA = Buffer.from(a, 'utf8');
  const bufB = Buffer.from(b, 'utf8');
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

function generateGuestId() {
  return 'guest_' + crypto.randomBytes(8).toString('hex');
}

function generateGuestToken() {
  return crypto.randomBytes(24).toString('hex');
}

function generateConversationId() {
  return 'conv_' + Date.now() + '_' + crypto.randomBytes(5).toString('hex');
}

function sanitizeConversation(conv) {
  if (!conv) return null;
  return {
    conversationId: conv.conversationId,
    guestId: conv.guestId,
    channel: conv.channel,
    status: conv.status,
    workflowStatus: conv.workflowStatus || (conv.status === 'resolved' ? 'resolved' : conv.status === 'waiting' ? 'waiting_team' : conv.status === 'human_active' ? 'waiting_visitor' : 'active'),
    handoverState: conv.handoverState,
    consentMode: conv.consentMode,
    isPrivacyDeclined: Boolean(conv.consentRevokedAt || conv.consentMode === 'declined'),
    hasHumanHandover: Boolean(conv.hasHumanHandover || conv.metadata?.hasHumanHandover),
    isContactForm: Boolean(conv.isContactForm || conv.metadata?.isContactForm || conv.channel === 'email'),
    assignedTo: conv.assignedTo || null,
    visitorName: conv.visitorName,
    unreadCount: conv.unreadCount || 0,
    lastMessageText: conv.lastMessageText || '',
    lastMessageAt: conv.lastMessageAt,
    createdAt: conv.createdAt,
    updatedAt: conv.updatedAt
  };
}

function sanitizeMessage(msg) {
  if (!msg) return null;
  const plain = typeof msg.toObject === 'function' ? msg.toObject() : msg;
  return {
    _id: String(plain._id),
    conversationId: plain.conversationId,
    sender: plain.sender || { name: 'Visitor' },
    senderType: plain.senderType || (plain.type === 'admin' ? 'admin' : 'visitor'),
    type: plain.type,
    content: plain.content || '',
    fileUrl: plain.fileUrl,
    fileName: plain.fileName,
    mimeType: plain.mimeType,
    source: plain.source || 'website',
    clientMessageId: plain.clientMessageId,
    read: !!plain.read,
    delivered: !!plain.delivered,
    deliveryStatus: plain.deliveryStatus || (plain.read ? 'read' : plain.delivered ? 'delivered' : 'sent'),
    sentAt: plain.sentAt || plain.createdAt,
    deliveredAt: plain.deliveredAt || (plain.delivered ? plain.createdAt : undefined),
    readAt: plain.readAt || undefined,
    createdAt: plain.createdAt
  };
}

async function ensureWelcomeMessage(conversation) {
  if (!conversation) return null;
  const welcomeClientId = 'welcome_' + conversation.conversationId;
  if (!isMongoReady()) {
    const st = loadState();
    const existing = st.messages.find(
      (m) => m.conversationId === conversation.conversationId && m.clientMessageId === welcomeClientId
    );
    if (existing) return existing;
    const anyMessage = st.messages.find((m) => m.conversationId === conversation.conversationId);
    if (anyMessage) return anyMessage;

    const now = new Date().toISOString();
    const created = {
      _id: 'msg_welcome_' + Date.now() + '_' + crypto.randomBytes(2).toString('hex'),
      conversationId: conversation.conversationId,
      sender: { name: 'GEEOOH Assistant', email: 'assistant@geeooh.dev' },
      senderType: 'ai',
      type: 'admin',
      content: WELCOME_MESSAGE,
      source: 'ai',
      clientMessageId: welcomeClientId,
      read: true,
      delivered: true,
      deliveryStatus: 'delivered',
      createdAt: now
    };
    st.messages.push(created);
    const convObj = st.conversations.find((c) => c.conversationId === conversation.conversationId);
    if (convObj) {
      convObj.lastMessageText = WELCOME_MESSAGE;
      convObj.lastMessageSender = 'ai';
      convObj.lastMessageAt = now;
      convObj.updatedAt = now;
    }
    saveState(st);
    return created;
  }

  const existing = await Message.findOne({
    conversationId: conversation.conversationId,
    clientMessageId: welcomeClientId
  });
  if (existing) return existing;

  const anyMessage = await Message.findOne({ conversationId: conversation.conversationId });
  if (anyMessage) return anyMessage;

  const created = await Message.create({
    conversationId: conversation.conversationId,
    conversationRef: conversation._id,
    contactRef: conversation.contactRef,
    sender: { name: 'GEEOOH Assistant', email: 'assistant@geeooh.dev' },
    senderType: 'ai',
    type: 'admin',
    content: WELCOME_MESSAGE,
    source: 'ai',
    clientMessageId: welcomeClientId,
    read: true,
    delivered: true,
    deliveryStatus: 'delivered'
  });

  await Conversation.updateOne(
    { _id: conversation._id },
    {
      $set: {
        lastMessageText: WELCOME_MESSAGE,
        lastMessageSender: 'ai',
        lastMessageAt: created.createdAt
      }
    }
  );

  return created;
}

async function verifyGuestAccess({ conversationId, guestToken }) {
  if (!conversationId) {
    return { ok: false, status: 400, error: 'conversationId is required' };
  }

  if (!isMongoReady()) {
    const st = loadState();
    const conversation = st.conversations.find((c) => c.conversationId === conversationId) || null;
    if (!conversation) {
      return { ok: false, status: 404, error: 'Conversation not found' };
    }
    const contact = st.contacts.find((ct) => ct.guestId === conversation.guestId) || null;
    if (contact && contact.guestTokenHash) {
      if (!guestToken || !safeCompareHash(hashToken(guestToken), contact.guestTokenHash)) {
        return { ok: false, status: 401, error: 'Invalid or missing guest session token' };
      }
    }
    return { ok: true, conversation, contact };
  }

  const conversation = await Conversation.findOne({ conversationId }).populate('contactRef', '+guestTokenHash');
  if (!conversation) {
    return { ok: false, status: 404, error: 'Conversation not found' };
  }

  // Token-bound session check
  const contact = conversation.contactRef;
  if (contact && contact.guestTokenHash) {
    if (!guestToken || !safeCompareHash(hashToken(guestToken), contact.guestTokenHash)) {
      return { ok: false, status: 401, error: 'Invalid or missing guest session token' };
    }
  }

  return { ok: true, conversation, contact };
}

async function bootstrapGuestSession({ guestId, guestToken, conversationId, name, pageUrl, userAgent }) {
  if (!isMongoReady()) {
    const st = loadState();
    const now = new Date().toISOString();
    let contact = null;
    let plainGuestToken = guestToken;
    let tokenMatched = false;

    if (guestId && guestToken) {
      const existing = st.contacts.find(
        (ct) => ct.guestId === guestId && ct.guestTokenHash && safeCompareHash(hashToken(guestToken), ct.guestTokenHash)
      );
      if (existing) {
        contact = existing;
        tokenMatched = true;
      }
    }

    if (!contact) {
      plainGuestToken = generateGuestToken();
      contact = {
        _id: 'ct_' + Date.now() + '_' + crypto.randomBytes(3).toString('hex'),
        guestId: generateGuestId(),
        guestTokenHash: hashToken(plainGuestToken),
        name: (name && String(name).trim().slice(0, 60)) || 'Website Visitor',
        channel: 'website',
        metadata: {
          userAgent: userAgent ? String(userAgent).slice(0, 250) : undefined,
          firstPageUrl: pageUrl ? String(pageUrl).slice(0, 300) : undefined,
          lastPageUrl: pageUrl ? String(pageUrl).slice(0, 300) : undefined
        },
        lastSeenAt: now,
        createdAt: now
      };
      st.contacts.push(contact);
    } else {
      contact.lastSeenAt = now;
      if (pageUrl) contact.metadata = { ...(contact.metadata || {}), lastPageUrl: String(pageUrl).slice(0, 300) };
      if (name && String(name).trim()) contact.name = String(name).trim().slice(0, 60);
    }

    let conversation = null;
    if (conversationId && tokenMatched) {
      conversation = st.conversations.find(
        (c) => c.conversationId === conversationId && c.guestId === contact.guestId
      ) || null;
    }

    if (!conversation) {
      conversation = {
        _id: 'c_' + Date.now() + '_' + crypto.randomBytes(3).toString('hex'),
        conversationId: generateConversationId(),
        guestId: contact.guestId,
        channel: 'website',
        status: 'ai_active',
        handoverState: 'none',
        consentMode: 'none',
        visitorName: contact.name || 'Website Visitor',
        pageUrl: pageUrl ? String(pageUrl).slice(0, 300) : undefined,
        unreadCount: 0,
        lastMessageAt: now,
        createdAt: now,
        updatedAt: now
      };
      st.conversations.push(conversation);
    } else if (pageUrl) {
      conversation.pageUrl = String(pageUrl).slice(0, 300);
      conversation.updatedAt = now;
    }

    saveState(st);
    await ensureWelcomeMessage(conversation);
    const messages = loadState()
      .messages.filter((m) => m.conversationId === conversation.conversationId)
      .sort((a, b) => new Date(a.createdAt || 0) - new Date(b.createdAt || 0))
      .slice(0, 150);

    return {
      guestId: contact.guestId,
      guestToken: plainGuestToken,
      conversationId: conversation.conversationId,
      conversation: sanitizeConversation(conversation),
      quickActions: QUICK_ACTIONS,
      messages: messages.map(sanitizeMessage)
    };
  }

  let contact = null;
  let plainGuestToken = guestToken;
  let tokenMatched = false;

  if (guestId && guestToken) {
    const existingContact = await Contact.findOne({ guestId }).select('+guestTokenHash');
    if (existingContact && existingContact.guestTokenHash && safeCompareHash(hashToken(guestToken), existingContact.guestTokenHash)) {
      contact = existingContact;
      tokenMatched = true;
    }
  }

  if (!contact) {
    const newGuestId = generateGuestId();
    plainGuestToken = generateGuestToken();
    contact = await Contact.create({
      guestId: newGuestId,
      guestTokenHash: hashToken(plainGuestToken),
      name: (name && String(name).trim().slice(0, 60)) || 'Website Visitor',
      channel: 'website',
      metadata: {
        userAgent: userAgent ? String(userAgent).slice(0, 250) : undefined,
        firstPageUrl: pageUrl ? String(pageUrl).slice(0, 300) : undefined,
        lastPageUrl: pageUrl ? String(pageUrl).slice(0, 300) : undefined
      },
      lastSeenAt: new Date()
    });
  } else {
    await Contact.updateOne(
      { _id: contact._id },
      {
        $set: {
          lastSeenAt: new Date(),
          ...(pageUrl ? { 'metadata.lastPageUrl': String(pageUrl).slice(0, 300) } : {}),
          ...(name && String(name).trim() ? { name: String(name).trim().slice(0, 60) } : {})
        }
      }
    );
  }

  let conversation = null;
  if (conversationId && tokenMatched) {
    conversation = await Conversation.findOne({
      conversationId,
      contactRef: contact._id
    });
  }

  if (!conversation) {
    const newConvId = generateConversationId();
    conversation = await Conversation.create({
      conversationId: newConvId,
      contactRef: contact._id,
      guestId: contact.guestId,
      channel: 'website',
      status: 'ai_active',
      handoverState: 'none',
      consentMode: 'none',
      visitorName: contact.name || 'Website Visitor',
      pageUrl: pageUrl ? String(pageUrl).slice(0, 300) : undefined,
      unreadCount: 0,
      lastMessageAt: new Date()
    });
  } else if (pageUrl) {
    await Conversation.updateOne(
      { _id: conversation._id },
      { $set: { pageUrl: String(pageUrl).slice(0, 300) } }
    );
  }

  await ensureWelcomeMessage(conversation);
  const messages = await Message.find({ conversationId: conversation.conversationId }).sort({ createdAt: 1 }).limit(150);

  return {
    guestId: contact.guestId,
    guestToken: plainGuestToken,
    conversationId: conversation.conversationId,
    conversation: sanitizeConversation(conversation),
    quickActions: QUICK_ACTIONS,
    messages: messages.map(sanitizeMessage)
  };
}

async function startNewConversation({ guestId, guestToken, name, pageUrl, userAgent }) {
  const session = await bootstrapGuestSession({
    guestId,
    guestToken,
    conversationId: null, // Force creating a fresh conversation under verified contact
    name,
    pageUrl,
    userAgent
  });
  return session;
}

async function getConversationHistory({ conversationId, guestToken, limit = 150, after = '' }) {
  const access = await verifyGuestAccess({ conversationId, guestToken });
  if (!access.ok) return access;

  await ensureWelcomeMessage(access.conversation);
  const maxItems = Math.min(Number(limit) || 150, 300);
  const parsedAfter = after ? Date.parse(String(after)) : NaN;
  const hasAfter = Number.isFinite(parsedAfter) && parsedAfter > 0;

  let messages;
  if (isMongoReady()) {
    const query = { conversationId: access.conversation.conversationId };
    if (hasAfter) {
      query.createdAt = { $gt: new Date(parsedAfter) };
    }
    messages = await Message.find(query)
      .sort({ createdAt: 1 })
      .limit(maxItems);
  } else {
    messages = loadState()
      .messages.filter((m) => {
        if (m.conversationId !== access.conversation.conversationId) return false;
        if (!hasAfter) return true;
        return new Date(m.createdAt || 0).getTime() > parsedAfter;
      })
      .sort((a, b) => new Date(a.createdAt || 0) - new Date(b.createdAt || 0))
      .slice(0, maxItems);
  }

  return {
    ok: true,
    conversation: sanitizeConversation(access.conversation),
    quickActions: QUICK_ACTIONS,
    messages: messages.map(sanitizeMessage)
  };
}

async function saveMessage({
  conversationId,
  senderType = 'visitor',
  type,
  sender,
  content = '',
  fileUrl,
  fileName,
  mimeType,
  source = 'website',
  clientMessageId,
  providerMessageId,
  delivered = false,
  metadata
}) {
  if (!conversationId) {
    throw new Error('conversationId is required');
  }

  const safeFileUrl = (() => {
    if (!fileUrl || typeof fileUrl !== 'string') return undefined;
    const trimmedUrl = fileUrl.trim();
    if (/^(https?:\/\/|\/[^/])/i.test(trimmedUrl)) return trimmedUrl.slice(0, 1000);
    return undefined;
  })();

  const trimmedContent = typeof content === 'string' ? content.trim().slice(0, 6000) : '';
  if (!trimmedContent && !safeFileUrl) {
    throw new Error('Message content or file attachment is required');
  }

  const resolvedSenderType = senderType || (type === 'admin' ? 'admin' : 'visitor');
  const legacyType = type || (resolvedSenderType === 'visitor' ? 'visitor' : 'admin');

  if (!isMongoReady()) {
    const st = loadState();
    const now = new Date().toISOString();
    if (clientMessageId) {
      const existingByClient = st.messages.find((m) => m.conversationId === conversationId && m.clientMessageId === clientMessageId);
      if (existingByClient) return { message: sanitizeMessage(existingByClient), duplicate: true };
    }
    if (providerMessageId && source) {
      const existingByProvider = st.messages.find((m) => m.source === source && m.providerMessageId === providerMessageId);
      if (existingByProvider) return { message: sanitizeMessage(existingByProvider), duplicate: true };
    }

    let conversation = st.conversations.find((c) => c.conversationId === conversationId);
    if (!conversation) {
      conversation = {
        _id: 'c_' + Date.now() + '_' + crypto.randomBytes(3).toString('hex'),
        conversationId,
        channel: source === 'whatsapp' || source === 'telegram' ? source : 'website',
        status: 'ai_active',
        handoverState: 'none',
        consentMode: 'none',
        visitorName: (sender && sender.name) || 'Website Visitor',
        unreadCount: 0,
        createdAt: now,
        updatedAt: now
      };
      st.conversations.push(conversation);
    }

    const doc = {
      _id: 'msg_' + Date.now() + '_' + crypto.randomBytes(3).toString('hex'),
      conversationId,
      sender: {
        name: (sender && sender.name) || conversation.visitorName || (resolvedSenderType === 'visitor' ? 'Website Visitor' : 'GEEOOH Assistant'),
        email: (sender && sender.email) || undefined
      },
      senderType: resolvedSenderType,
      type: legacyType,
      content: trimmedContent || (fileName ? '📎 ' + fileName : ''),
      fileUrl: safeFileUrl || undefined,
      fileName: fileName || undefined,
      mimeType: mimeType || undefined,
      source,
      clientMessageId: clientMessageId || undefined,
      providerMessageId: providerMessageId || undefined,
      delivered: delivered === true,
      deliveryStatus: delivered === true ? 'delivered' : 'sent',
      sentAt: now,
      deliveredAt: delivered === true ? now : undefined,
      read: resolvedSenderType === 'system',
      readAt: resolvedSenderType === 'system' ? now : undefined,
      metadata: metadata || undefined,
      createdAt: now
    };
    st.messages.push(doc);

    const previewText = (trimmedContent ? trimmedContent.replace(/^\s*\[([^\]\n]+)\]\s*\n+/, '$1 — ').replace(/\s+/g, ' ').trim() : '') || (fileName ? '📎 ' + fileName : '📎 Attachment');
    conversation.lastMessageText = previewText.slice(0, 240);
    conversation.lastMessageSender = resolvedSenderType;
    conversation.lastMessageAt = now;
    conversation.updatedAt = now;
    if (resolvedSenderType === 'visitor') {
      conversation.unreadCount = (conversation.unreadCount || 0) + 1;
      if (['waiting', 'human_active', 'requested'].includes(conversation.status)) {
        conversation.workflowStatus = 'waiting_team';
      }
      if (sender && sender.name && sender.name !== 'Visitor' && sender.name !== 'Website Visitor') {
        conversation.visitorName = sender.name;
      }
    } else if (resolvedSenderType === 'admin') {
      conversation.unreadCount = 0;
      conversation.status = 'human_active';
      conversation.workflowStatus = 'waiting_visitor';
      conversation.handoverState = 'active';
      conversation.hasHumanHandover = true;
      conversation.metadata = {
        ...(conversation.metadata || {}),
        shortRef: conversation.metadata?.shortRef || deriveShortRef(conversationId),
        hasHumanHandover: true
      };
    }
    saveState(st);
    return { message: sanitizeMessage(doc), duplicate: false, conversation: sanitizeConversation(conversation) };
  }

  // Idempotency checks
  if (clientMessageId) {
    const existingByClient = await Message.findOne({ conversationId, clientMessageId });
    if (existingByClient) {
      const existingConv = await Conversation.findOne({ conversationId }).lean();
      return { message: sanitizeMessage(existingByClient), duplicate: true, conversation: sanitizeConversation(existingConv) };
    }
  }
  if (providerMessageId && source) {
    const existingByProvider = await Message.findOne({ source, providerMessageId });
    if (existingByProvider) {
      const existingConv = await Conversation.findOne({ conversationId }).lean();
      return { message: sanitizeMessage(existingByProvider), duplicate: true, conversation: sanitizeConversation(existingConv) };
    }
  }

  let conversation = await Conversation.findOne({ conversationId });
  if (!conversation) {
    const safeChannel = ['whatsapp', 'telegram', 'email', 'dashboard', 'contact', 'contact_form'].includes(source)
      ? source
      : 'website';
    conversation = await Conversation.create({
      conversationId,
      channel: safeChannel,
      status: resolvedSenderType === 'admin' ? 'human_active' : 'ai_active',
      workflowStatus: resolvedSenderType === 'admin' ? 'waiting_visitor' : 'active',
      handoverState: resolvedSenderType === 'admin' ? 'active' : 'none',
      hasHumanHandover: resolvedSenderType === 'admin' || source === 'contact' || source === 'contact_form',
      visitorName: resolvedSenderType === 'admin'
        ? ('Visitor #' + String(conversationId || '0000').slice(-4))
        : ((sender && sender.name) || 'Website Visitor'),
      metadata: {
        shortRef: deriveShortRef(conversationId),
        hasHumanHandover: resolvedSenderType === 'admin' || source === 'contact' || source === 'contact_form',
        isContactForm: source === 'contact' || source === 'contact_form'
      }
    });
  }

  const doc = await Message.create({
    conversationId,
    conversationRef: conversation._id,
    contactRef: conversation.contactRef,
    sender: {
      name: (sender && sender.name) || conversation.visitorName || (resolvedSenderType === 'visitor' ? 'Website Visitor' : 'GEEOOH Assistant'),
      email: (sender && sender.email) || undefined,
      ip: (sender && sender.ip) || undefined
    },
    senderType: resolvedSenderType,
    type: legacyType,
    content: trimmedContent || (fileName ? '📎 ' + fileName : ''),
    fileUrl: safeFileUrl || undefined,
    fileName: fileName || undefined,
    mimeType: mimeType || undefined,
    source,
    clientMessageId: clientMessageId || undefined,
    providerMessageId: providerMessageId || undefined,
    delivered: delivered === true,
    deliveryStatus: delivered === true ? 'delivered' : 'sent',
    sentAt: new Date(),
    deliveredAt: delivered === true ? new Date() : undefined,
    read: resolvedSenderType === 'system',
    readAt: resolvedSenderType === 'system' ? new Date() : undefined,
    metadata: metadata || undefined
  });

  const previewText = (trimmedContent ? trimmedContent.replace(/^\s*\[([^\]\n]+)\]\s*\n+/, '$1 — ').replace(/\s+/g, ' ').trim() : '') || (fileName ? '📎 ' + fileName : '📎 Attachment');
  const convUpdate = {
    $set: {
      lastMessageText: previewText.slice(0, 240),
      lastMessageSender: resolvedSenderType,
      lastMessageAt: doc.createdAt
    }
  };
  if (resolvedSenderType === 'visitor') {
    convUpdate.$inc = { unreadCount: 1 };
    if (['waiting', 'human_active', 'requested'].includes(conversation.status)) {
      convUpdate.$set.workflowStatus = 'waiting_team';
    }
    if (sender && sender.name && sender.name !== 'Visitor' && sender.name !== 'Website Visitor') {
      convUpdate.$set.visitorName = sender.name;
    }
  } else if (resolvedSenderType === 'admin') {
    convUpdate.$set.status = 'human_active';
    convUpdate.$set.workflowStatus = 'waiting_visitor';
    convUpdate.$set.handoverState = 'active';
    convUpdate.$set.hasHumanHandover = true;
    convUpdate.$set.unreadCount = 0;
    convUpdate.$set['metadata.hasHumanHandover'] = true;
  }
  await Conversation.updateOne({ _id: conversation._id }, convUpdate);
  const refreshedConversation = await Conversation.findById(conversation._id).lean();

  return { message: sanitizeMessage(doc), duplicate: false, conversation: sanitizeConversation(refreshedConversation || conversation) };
}

module.exports = {
  WELCOME_MESSAGE,
  QUICK_ACTIONS,
  hashToken,
  safeCompareHash,
  bootstrapGuestSession,
  startNewConversation,
  verifyGuestAccess,
  getConversationHistory,
  saveMessage,
  ensureWelcomeMessage,
  sanitizeConversation,
  sanitizeMessage
};
