const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const commsPolicy = require('./commsPolicyService');

const DATA_DIR = path.resolve(__dirname, '../../data');
const CHAT_FILE = path.join(DATA_DIR, 'chat-fallback.json');
const MESSAGE_EDIT_WINDOW_MS = 15 * 60 * 1000;

function isMongoReady() {
  try {
    const mongoose = require('mongoose');
    return Boolean(mongoose && mongoose.connection && mongoose.connection.readyState === 1);
  } catch (_) {
    return false;
  }
}

function ensureDir() {
  if (!fs.existsSync(DATA_DIR)) {
    fs.mkdirSync(DATA_DIR, { recursive: true });
  }
}

const { writeAtomicSync } = require('./atomicJsonStore');

function writeJsonAtomic(filePath, data) {
  return writeAtomicSync(filePath, data, {
    publicErrorMessage: 'Unable to save chat state right now. Please try again.'
  });
}

function defaultState() {
  return {
    contacts: [],
    conversations: [],
    messages: [],
    handovers: [],
    channelLogs: [],
    whatsappLinks: [],
    revokedUploadFiles: []
  };
}

function loadState() {
  ensureDir();
  try {
    if (fs.existsSync(CHAT_FILE)) {
      const parsed = JSON.parse(fs.readFileSync(CHAT_FILE, 'utf8'));
      return {
        contacts: Array.isArray(parsed.contacts) ? parsed.contacts : [],
        conversations: Array.isArray(parsed.conversations) ? parsed.conversations : [],
        messages: Array.isArray(parsed.messages) ? parsed.messages : [],
        handovers: Array.isArray(parsed.handovers) ? parsed.handovers : [],
        channelLogs: Array.isArray(parsed.channelLogs) ? parsed.channelLogs : [],
        whatsappLinks: Array.isArray(parsed.whatsappLinks) ? parsed.whatsappLinks : [],
        revokedUploadFiles: Array.isArray(parsed.revokedUploadFiles) ? parsed.revokedUploadFiles : []
      };
    }
  } catch (err) {
    console.warn('[chatFallbackStore] Read failed, using empty store:', err.message);
  }
  const initial = defaultState();
  try {
    writeJsonAtomic(CHAT_FILE, initial);
  } catch (_) {}
  return initial;
}

function saveState(state) {
  writeJsonAtomic(CHAT_FILE, state);
  return state;
}

function hashToken(token) {
  return crypto.createHash('sha256').update(String(token || '')).digest('hex');
}

function safeCompareHash(a, b) {
  if (!a || !b) return false;
  const bufA = Buffer.from(String(a), 'utf8');
  const bufB = Buffer.from(String(b), 'utf8');
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

function deriveShortRef(cid) {
  return crypto.createHash('sha1').update(String(cid || '')).digest('hex').slice(0, 5).toUpperCase();
}

function resolveConversationDisplayName(cid, convDoc, msgs = []) {
  if (convDoc?.visitorName && convDoc.visitorName !== 'Visitor' && convDoc.visitorName !== 'Website Visitor') {
    return convDoc.visitorName;
  }
  const sorted = msgs.slice().sort((a, b) => new Date(b.createdAt || 0) - new Date(a.createdAt || 0));
  for (const m of sorted) {
    if (m.type === 'admin' || m.senderType === 'admin' || m.senderType === 'ai' || m.senderType === 'system') continue;
    const n = m.sender?.name;
    if (n && String(n).trim() && n !== 'Visitor' && n !== 'Website Visitor') return n;
  }
  return 'Visitor #' + String(cid || '0000').slice(-4);
}

function isConversationVisibleToAdmin(convDoc, msgs = []) {
  if (!convDoc) {
    return msgs.some(
      (m) => m.source === 'contact' || m.source === 'contact_form' || m.source === 'dashboard' || m.senderType === 'admin' || m.type === 'admin' || m.source === 'whatsapp' || m.source === 'telegram'
    );
  }
  if (convDoc.metadata?.isContactForm || convDoc.isContactForm || convDoc.metadata?.hasHumanHandover || convDoc.hasHumanHandover) {
    return true;
  }
  if (msgs.some((m) => m.senderType === 'admin' || (m.type === 'admin' && m.source === 'dashboard') || m.source === 'dashboard' || m.source === 'contact' || m.source === 'contact_form')) {
    return true;
  }
  if (['requested', 'waiting', 'human_active', 'resolved', 'closed'].includes(convDoc.status)) {
    if (convDoc.status === 'requested' && convDoc.handoverState === 'consent_pending') {
      return false;
    }
    return true;
  }
  if (convDoc.handoverState && !['none', 'consent_pending'].includes(convDoc.handoverState)) return true;
  return false;
}

function getAdminActorKey(actor) {
  if (!actor) return '';
  const email = commsPolicy.normalizeEmail(actor.email || actor.sub || '');
  return email ? `admin:${email}` : '';
}

function isMessageHiddenForViewer(m, viewerKey = '') {
  if (!m) return true;
  if (viewerKey && Array.isArray(m.deletedFor) && m.deletedFor.includes(viewerKey)) {
    return true;
  }
  return false;
}

function sanitizeMessageForClient(m, viewerKey = '') {
  if (!m || isMessageHiddenForViewer(m, viewerKey)) return null;
  const { editHistory, deletedFor, deletedAudit, ...rest } = m;
  if (rest.deletedForEveryone) {
    return {
      ...rest,
      content: 'This message was deleted',
      fileUrl: undefined,
      fileName: undefined,
      mimeType: undefined,
      attachments: [],
      deletedForEveryone: true
    };
  }
  return rest;
}

function unlinkLocalPublicAttachment(fileUrl) {
  if (!fileUrl || typeof fileUrl !== 'string') return '';
  const cleanUrl = fileUrl.split('?')[0];
  const m = cleanUrl.match(/\/uploads\/public\/([^/?#]+)$/);
  if (!m) return '';
  const filename = path.basename(decodeURIComponent(m[1]));
  if (!filename) return '';
  const roots = [
    path.resolve(__dirname, '../../uploads/public'),
    path.resolve(__dirname, '../uploads/public')
  ];
  for (const root of roots) {
    const candidate = path.resolve(root, filename);
    if (candidate.startsWith(root + path.sep) && fs.existsSync(candidate)) {
      try { fs.unlinkSync(candidate); } catch (_) {}
    }
  }
  return filename;
}

function isUploadFileRevoked(filename) {
  const cleanName = path.basename(String(filename || ''));
  if (!cleanName) return false;
  const st = loadState();
  return Array.isArray(st.revokedUploadFiles) && st.revokedUploadFiles.includes(cleanName);
}

function filterVisibleMessagesForAdmin(messages = [], convDoc, hoDoc, viewerKey = '') {
  const baseFilter = (list) =>
    list
      .filter((m) => !isMessageHiddenForViewer(m, viewerKey))
      .map((m) => sanitizeMessageForClient(m, viewerKey))
      .filter(Boolean);

  if (!convDoc) return baseFilter(messages);
  const consentMode = convDoc.consentMode || hoDoc?.consentMode || 'none';
  if (convDoc.metadata?.isContactForm || convDoc.isContactForm || convDoc.channel === 'email' || convDoc.channel === 'contact') {
    return baseFilter(messages);
  }

  const cutoff = hoDoc?.consentedAt || convDoc.consentedAt || convDoc.consentRevokedAt || hoDoc?.createdAt || null;
  const cutoffTs = cutoff ? new Date(cutoff).getTime() : 0;

  if (convDoc.consentRevokedAt || consentMode === 'declined') {
    return baseFilter(
      messages.filter((m) => {
        if (m.senderType === 'ai' || m.source === 'ai') return false;
        if (
          m.senderType === 'admin' ||
          m.type === 'admin' ||
          m.source === 'dashboard' ||
          m.senderType === 'system' ||
          m.source === 'contact' ||
          m.source === 'contact_form' ||
          m.source === 'whatsapp' ||
          m.source === 'telegram'
        ) {
          return true;
        }
        const t = new Date(m.createdAt || 0).getTime();
        return cutoffTs > 0 && t >= cutoffTs;
      })
    );
  }

  if (consentMode === 'selected_or_summary' || consentMode === 'summary_plus_latest') {
    const allowedIds = new Set(
      (convDoc.consentedMessageIds || hoDoc?.consentedMessageIds || []).map((id) => String(id))
    );
    return baseFilter(
      messages.filter((m) => {
        if (
          m.senderType === 'admin' ||
          m.type === 'admin' ||
          m.source === 'dashboard' ||
          m.senderType === 'system' ||
          m.source === 'contact' ||
          m.source === 'contact_form' ||
          m.source === 'whatsapp' ||
          m.source === 'telegram'
        ) {
          return true;
        }
        if (allowedIds.has(String(m._id)) || (m.clientMessageId && allowedIds.has(String(m.clientMessageId)))) return true;
        const t = new Date(m.createdAt || 0).getTime();
        return cutoffTs > 0 && t >= cutoffTs && m.senderType !== 'ai';
      })
    );
  }

  return baseFilter(messages);
}

function resolveWorkflowStatus(c, newestMsg = null) {
  if (c?.status === 'resolved' || c?.status === 'closed' || c?.workflowStatus === 'resolved') return 'resolved';
  if (c?.workflowStatus && ['active', 'waiting_visitor', 'waiting_team', 'resolved'].includes(c.workflowStatus)) {
    return c.workflowStatus;
  }
  if (c?.status === 'waiting' || c?.status === 'requested') return 'waiting_team';
  if (c?.status === 'human_active') {
    if (newestMsg && newestMsg.senderType === 'visitor') return 'waiting_team';
    return 'waiting_visitor';
  }
  if (c?.status === 'returned_to_ai') return 'active';
  return 'active';
}

function formatPreviewText(rawText = '', fileName = '', mimeType = '') {
  let clean = String(rawText || '')
    .replace(/^\s*\[([^\]\n]{1,100})\]\s*\n+/, '$1 — ')
    .replace(/\s+/g, ' ')
    .trim();
  if (clean) {
    return clean.length > 220 ? clean.slice(0, 217).trimEnd() + '…' : clean;
  }
  if (fileName) {
    return `📎 ${String(fileName).trim()}`;
  }
  if (/^audio\//i.test(String(mimeType || ''))) {
    return '📎 Voice Note';
  }
  return '';
}

function getPrivacySafePreview(c, newestMsg = null) {
  const isDeclined = Boolean(c?.consentRevokedAt || c?.consentMode === 'declined');
  if (isDeclined && !newestMsg) {
    return 'Visitor requested assistance. Conversation history was not shared.';
  }
  if (isDeclined && newestMsg && newestMsg.senderType === 'system' && /withdrew|declined|notified/i.test(String(newestMsg.content || ''))) {
    return 'Visitor requested assistance. Conversation history was not shared.';
  }
  const formatted = formatPreviewText(newestMsg?.content, newestMsg?.fileName, newestMsg?.mimeType);
  if (formatted) return formatted;
  if (isDeclined) return 'Visitor requested assistance. Conversation history was not shared.';
  return formatPreviewText(c?.lastMessageText || '');
}

function sanitizeConversationSummary(c) {
  if (!c) return null;
  const isDeclined = Boolean(c.consentRevokedAt || c.consentMode === 'declined');
  return {
    conversationId: c.conversationId,
    guestId: c.guestId,
    channel: c.channel || 'website',
    status: c.status || 'waiting',
    workflowStatus: resolveWorkflowStatus(c),
    handoverState: c.handoverState || 'waiting',
    consentMode: c.consentMode || 'none',
    consentRevokedAt: c.consentRevokedAt || null,
    isPrivacyDeclined: isDeclined,
    assignedTo: c.assignedTo || null,
    isContactForm: Boolean(c.isContactForm || c.metadata?.isContactForm || c.channel === 'email'),
    hasHumanHandover: Boolean(c.hasHumanHandover || c.metadata?.hasHumanHandover),
    visitorName: c.visitorName || 'Website Visitor',
    visitorEmail: c.visitorEmail || '',
    visitorPhone: c.visitorPhone || '',
    pageUrl: c.pageUrl || '',
    unreadCount: c.unreadCount || 0,
    lastMessageText: isDeclined && !c.lastMessageSender?.match(/admin|visitor/) ? 'Visitor requested assistance. Conversation history was not shared.' : (c.lastMessageText || ''),
    lastMessageSender: c.lastMessageSender || '',
    lastMessageAt: c.lastMessageAt || c.createdAt || new Date().toISOString(),
    createdAt: c.createdAt,
    updatedAt: c.updatedAt
  };
}

function getMessages(actor = null) {
  const st = loadState();
  const viewerKey = getAdminActorKey(actor);
  const { visitorPolicy } = commsPolicy.getEffectivePolicies();
  const convByCid = {};
  st.conversations.forEach((c) => {
    convByCid[c.conversationId] = c;
  });

  const latestHoByCid = {};
  st.handovers
    .slice()
    .sort((a, b) => new Date(b.createdAt || 0) - new Date(a.createdAt || 0))
    .forEach((h) => {
      if (!latestHoByCid[h.conversationId]) latestHoByCid[h.conversationId] = h;
    });

  const msgsByCid = {};
  st.messages
    .slice()
    .sort((a, b) => new Date(b.createdAt || 0) - new Date(a.createdAt || 0))
    .forEach((m) => {
      const cid = m.conversationId || 'unknown';
      if (!msgsByCid[cid]) msgsByCid[cid] = [];
      msgsByCid[cid].push(m);
    });

  const allCids = Array.from(new Set([...Object.keys(convByCid), ...Object.keys(msgsByCid)]));
  const visibleMessages = [];
  const conversations = [];

  for (const cid of allCids) {
    const rawMsgs = msgsByCid[cid] || [];
    const convDoc = convByCid[cid];
    const hoDoc = latestHoByCid[cid];
    if (!isConversationVisibleToAdmin(convDoc, rawMsgs)) continue;
    if (actor && !commsPolicy.canAccessVisitorConversation(convDoc || { conversationId: cid }, actor, visitorPolicy)) {
      continue;
    }

    const threadMsgs = filterVisibleMessagesForAdmin(rawMsgs, convDoc, hoDoc, viewerKey);
    visibleMessages.push(...threadMsgs);
    const newestMsg = threadMsgs[0] || null;
    const unreadFromMsgs = threadMsgs.filter(
      (m) => !m.read && m.type !== 'admin' && m.senderType !== 'system' && m.senderType !== 'ai'
    ).length;
    const unreadCount = convDoc ? Math.max(convDoc.unreadCount || 0, unreadFromMsgs) : unreadFromMsgs;
    const isDeclined = Boolean(convDoc?.consentRevokedAt || convDoc?.consentMode === 'declined');
    const summaryText = isDeclined ? '' : convDoc?.approvedSummary || hoDoc?.summary || hoDoc?.reason || '';

    conversations.push({
      _id: cid,
      conversationId: cid,
      visitorName: resolveConversationDisplayName(cid, convDoc, threadMsgs),
      visitorEmail: convDoc?.visitorEmail || hoDoc?.visitorContact?.email || '',
      visitorPhone: convDoc?.visitorPhone || hoDoc?.visitorContact?.phone || '',
      channel: convDoc?.channel || newestMsg?.source || 'website',
      isContactForm: Boolean(convDoc?.isContactForm || convDoc?.metadata?.isContactForm || newestMsg?.source === 'contact'),
      status: convDoc?.status || 'waiting',
      workflowStatus: resolveWorkflowStatus(convDoc, newestMsg),
      handoverState: convDoc?.handoverState || 'waiting',
      consentMode: convDoc?.consentMode || hoDoc?.consentMode || 'none',
      consentRevokedAt: convDoc?.consentRevokedAt || null,
      isPrivacyDeclined: isDeclined,
      assignedTo: convDoc?.assignedTo || null,
      shortRef: convDoc?.metadata?.shortRef || hoDoc?.shortRef || deriveShortRef(cid),
      metadata: {
        ...(convDoc?.metadata || {}),
        shortRef: convDoc?.metadata?.shortRef || hoDoc?.shortRef || deriveShortRef(cid),
        isContactForm: Boolean(convDoc?.isContactForm || convDoc?.metadata?.isContactForm || newestMsg?.source === 'contact'),
        hasHumanHandover: Boolean(convDoc?.hasHumanHandover || convDoc?.metadata?.hasHumanHandover)
      },
      approvedSummary: summaryText,
      handoverSummary: summaryText,
      ownerChannelStatus: convDoc?.ownerChannelStatus || {},
      pageUrl: convDoc?.pageUrl || '',
      lastMessage: newestMsg,
      lastMessageText: getPrivacySafePreview(convDoc, newestMsg),
      lastMessageSender: convDoc?.lastMessageSender || newestMsg?.senderType || '',
      unreadCount,
      totalMessages: threadMsgs.length,
      lastMessageAt: convDoc?.lastMessageAt || newestMsg?.createdAt || convDoc?.createdAt || new Date().toISOString()
    });
  }

  conversations.sort((a, b) => new Date(b.lastMessageAt) - new Date(a.lastMessageAt));
  return { count: visibleMessages.length, conversations, messages: visibleMessages };
}

function getConversations({ filter = 'all', search = '', actor = null } = {}) {
  const f = String(filter || 'all').toLowerCase();
  const q = String(search || '').trim().toLowerCase();
  const st = loadState();
  const viewerKey = getAdminActorKey(actor);
  const { visitorPolicy } = commsPolicy.getEffectivePolicies();

  const latestHo = {};
  st.handovers
    .slice()
    .sort((a, b) => new Date(b.createdAt || 0) - new Date(a.createdAt || 0))
    .forEach((h) => {
      if (!latestHo[h.conversationId]) latestHo[h.conversationId] = h;
    });

  const msgsByCid = {};
  st.messages
    .slice()
    .sort((a, b) => new Date(b.createdAt || 0) - new Date(a.createdAt || 0))
    .forEach((m) => {
      const cid = m.conversationId || 'unknown';
      if (!msgsByCid[cid]) msgsByCid[cid] = [];
      msgsByCid[cid].push(m);
    });

  const convByCid = {};
  st.conversations.forEach((c) => {
    convByCid[c.conversationId] = c;
  });

  const allCids = Array.from(new Set([...Object.keys(convByCid), ...Object.keys(msgsByCid)]));
  let items = [];
  for (const cid of allCids) {
    const c = convByCid[cid];
    const ho = latestHo[cid];
    const rawThread = msgsByCid[cid] || [];
    if (!isConversationVisibleToAdmin(c, rawThread)) continue;
    if (actor && !commsPolicy.canAccessVisitorConversation(c || { conversationId: cid }, actor, visitorPolicy)) {
      continue;
    }
    const thread = filterVisibleMessagesForAdmin(rawThread, c, ho, viewerKey);
    const newest = thread[0] || null;
    const isDeclined = Boolean(c?.consentRevokedAt || c?.consentMode === 'declined');
    const summaryText = isDeclined ? '' : c?.approvedSummary || ho?.summary || '';
    items.push({
      ...(c ? sanitizeConversationSummary(c) : { conversationId: cid, status: 'waiting', workflowStatus: 'waiting_team', handoverState: 'waiting', consentMode: 'none', unreadCount: 0 }),
      visitorName: resolveConversationDisplayName(cid, c, thread),
      visitorEmail: c?.visitorEmail || ho?.visitorContact?.email || '',
      visitorPhone: c?.visitorPhone || ho?.visitorContact?.phone || '',
      channel: c?.channel || newest?.source || 'website',
      workflowStatus: resolveWorkflowStatus(c, newest),
      isPrivacyDeclined: isDeclined,
      assignedTo: c?.assignedTo || null,
      isContactForm: Boolean(c?.isContactForm || c?.metadata?.isContactForm || newest?.source === 'contact' || c?.channel === 'email'),
      shortRef: c?.metadata?.shortRef || ho?.shortRef || deriveShortRef(cid),
      metadata: {
        ...(c?.metadata || {}),
        shortRef: c?.metadata?.shortRef || ho?.shortRef || deriveShortRef(cid),
        isContactForm: Boolean(c?.isContactForm || c?.metadata?.isContactForm || newest?.source === 'contact' || c?.channel === 'email'),
        hasHumanHandover: Boolean(c?.hasHumanHandover || c?.metadata?.hasHumanHandover)
      },
      approvedSummary: summaryText,
      handoverSummary: summaryText,
      ownerChannelStatus: c?.ownerChannelStatus || {},
      lastMessageText: getPrivacySafePreview(c, newest),
      lastMessageSender: c?.lastMessageSender || newest?.senderType || '',
      totalMessages: thread.length,
      lastMessageAt: c?.lastMessageAt || newest?.createdAt || c?.createdAt || new Date().toISOString()
    });
  }

  if (f === 'unread') items = items.filter((c) => (c.unreadCount || 0) > 0);
  else if (f === 'active') items = items.filter((c) => c.workflowStatus === 'active' || ['human_active', 'ai_active', 'returned_to_ai'].includes(c.status));
  else if (f === 'waiting_visitor') items = items.filter((c) => c.workflowStatus === 'waiting_visitor');
  else if (f === 'waiting_team' || f === 'human_needed') items = items.filter((c) => c.workflowStatus === 'waiting_team' || ['requested', 'waiting'].includes(c.status));
  else if (f === 'contact') items = items.filter((c) => c.isContactForm || c.channel === 'email');
  else if (f === 'ai_active') items = items.filter((c) => ['ai_active', 'returned_to_ai'].includes(c.status));
  else if (f === 'resolved') items = items.filter((c) => c.workflowStatus === 'resolved' || c.status === 'resolved' || c.status === 'closed');

  if (q) {
    items = items.filter((c) => {
      const textMatch =
        (c.visitorName || '').toLowerCase().includes(q) ||
        (c.visitorEmail || '').toLowerCase().includes(q) ||
        (c.shortRef || '').toLowerCase().includes(q) ||
        (c.approvedSummary || '').toLowerCase().includes(q) ||
        (c.lastMessageText || '').toLowerCase().includes(q);
      const visibleThread = filterVisibleMessagesForAdmin(msgsByCid[c.conversationId] || [], convByCid[c.conversationId], latestHo[c.conversationId], viewerKey);
      const msgMatch = visibleThread.some((m) => (m.content || '').toLowerCase().includes(q));
      return textMatch || msgMatch;
    });
  }

  items.sort((a, b) => new Date(b.lastMessageAt) - new Date(a.lastMessageAt));
  return { count: items.length, conversations: items };
}

function getConversationDetail(cid, actor = null) {
  const st = loadState();
  const viewerKey = getAdminActorKey(actor);
  const conv = st.conversations.find((c) => c.conversationId === cid) || null;
  const handover =
    st.handovers
      .filter((h) => h.conversationId === cid)
      .sort((a, b) => new Date(b.createdAt || 0) - new Date(a.createdAt || 0))[0] || null;
  const rawMessages = st.messages
    .filter((m) => m.conversationId === cid)
    .sort((a, b) => new Date(a.createdAt || 0) - new Date(b.createdAt || 0));
  const channelLogs = st.channelLogs.filter((l) => l.conversationId === cid).slice(0, 12);

  if (!conv && !rawMessages.length) {
    return { status: 404, message: 'Conversation not found' };
  }
  if (!isConversationVisibleToAdmin(conv, rawMessages)) {
    return {
      status: 403,
      message: 'This AI conversation is private and has not been shared via visitor handover consent.'
    };
  }
  if (actor && !commsPolicy.canAccessVisitorConversation(conv || { conversationId: cid }, actor)) {
    return {
      status: 403,
      message: 'You do not have permission to access this visitor conversation.'
    };
  }

  const messages = filterVisibleMessagesForAdmin(rawMessages, conv, handover, viewerKey);
  const safeHandover = handover
    ? {
        ...handover,
        summary: conv?.consentMode === 'declined' ? '' : conv?.approvedSummary || handover.summary || '',
        latestMessage: conv?.consentMode === 'declined' ? '' : handover.latestMessage || ''
      }
    : null;

  return {
    status: 200,
    conversation: conv ? sanitizeConversationSummary(conv) : { conversationId: cid, status: 'waiting' },
    handover: safeHandover,
    channelLogs,
    messages
  };
}

function ensureWelcomeMessage(conversationId, welcomeMessage) {
  const st = loadState();
  const existing = st.messages.some((m) => m.conversationId === conversationId);
  if (!existing && welcomeMessage) {
    const now = new Date().toISOString();
    st.messages.push({
      _id: 'welcome_' + conversationId,
      conversationId,
      sender: { name: 'GEEOOH Assistant', email: 'assistant@geeooh.dev' },
      senderType: 'ai',
      type: 'admin',
      source: 'ai',
      clientMessageId: 'welcome_' + conversationId,
      content: welcomeMessage,
      read: true,
      delivered: true,
      deliveryStatus: 'delivered',
      replied: false,
      createdAt: now
    });
    saveState(st);
  }
}

function verifyGuestAccess(conversationId, guestToken) {
  if (!conversationId) return { ok: false, status: 400, error: 'conversationId is required' };
  const st = loadState();
  const conv = st.conversations.find((c) => c.conversationId === conversationId) || null;
  if (!conv) {
    const hasLegacy = st.messages.some((m) => m.conversationId === conversationId);
    if (!hasLegacy) return { ok: false, status: 404, error: 'Conversation not found' };
    return { ok: true, conversation: null };
  }
  const contact = st.contacts.find((c) => c.guestId === conv.guestId);
  if (contact && contact.guestTokenHash) {
    if (!guestToken || !safeCompareHash(hashToken(guestToken), contact.guestTokenHash)) {
      return { ok: false, status: 401, error: 'Invalid or missing guest session token' };
    }
  }
  return { ok: true, conversation: conv };
}

function bootstrapGuestSession({ guestId, guestToken, conversationId, name, pageUrl, forceNew, welcomeMessage, quickActions = [] } = {}) {
  const st = loadState();
  let contact = null;
  let plainToken = guestToken || '';
  let tokenMatched = false;
  const now = new Date().toISOString();

  if (guestId && guestToken) {
    const found = st.contacts.find((c) => c.guestId === guestId);
    if (found && safeCompareHash(hashToken(guestToken), found.guestTokenHash)) {
      contact = found;
      tokenMatched = true;
      contact.lastSeenAt = now;
    }
  }

  if (!contact) {
    const newGuestId = 'guest_' + crypto.randomBytes(8).toString('hex');
    plainToken = crypto.randomBytes(24).toString('hex');
    contact = {
      guestId: newGuestId,
      guestTokenHash: hashToken(plainToken),
      name: (name && String(name).trim()) || 'Website Visitor',
      channel: 'website',
      lastSeenAt: now,
      createdAt: now
    };
    st.contacts.push(contact);
  }

  let conversation = null;
  if (!forceNew && conversationId && tokenMatched) {
    const foundConv = st.conversations.find((c) => c.conversationId === conversationId && c.guestId === contact.guestId);
    if (foundConv) conversation = foundConv;
  }

  if (!conversation) {
    const newConvId = 'conv_' + Date.now() + '_' + crypto.randomBytes(5).toString('hex');
    conversation = {
      conversationId: newConvId,
      guestId: contact.guestId,
      channel: 'website',
      status: 'ai_active',
      handoverState: 'none',
      consentMode: 'none',
      visitorName: contact.name,
      pageUrl: pageUrl || '',
      unreadCount: 0,
      lastMessageText: welcomeMessage || '',
      lastMessageSender: 'ai',
      lastMessageAt: now,
      metadata: {
        shortRef: deriveShortRef(newConvId),
        hasHumanHandover: false,
        isContactForm: false
      },
      createdAt: now,
      updatedAt: now
    };
    st.conversations.push(conversation);
  }

  if (welcomeMessage && !st.messages.some((m) => m.conversationId === conversation.conversationId)) {
    st.messages.push({
      _id: 'welcome_' + conversation.conversationId,
      conversationId: conversation.conversationId,
      sender: { name: 'GEEOOH Assistant', email: 'assistant@geeooh.dev' },
      senderType: 'ai',
      type: 'admin',
      source: 'ai',
      clientMessageId: 'welcome_' + conversation.conversationId,
      content: welcomeMessage,
      read: true,
      delivered: true,
      deliveryStatus: 'delivered',
      replied: false,
      createdAt: now
    });
  }

  saveState(st);
  const messages = st.messages.filter((m) => m.conversationId === conversation.conversationId);
  return {
    guestId: contact.guestId,
    guestToken: plainToken,
    conversationId: conversation.conversationId,
    conversation,
    quickActions,
    messages
  };
}

function getConversation(cid) {
  const st = loadState();
  return st.conversations.find((c) => c.conversationId === cid) || null;
}

function getThreadMessages(cid, { after = '', viewerKey = '' } = {}) {
  const st = loadState();
  const parsedAfter = after ? Date.parse(String(after)) : NaN;
  const hasAfter = Number.isFinite(parsedAfter) && parsedAfter > 0;
  return st.messages
    .filter((m) => {
      if (m.conversationId !== cid) return false;
      if (isMessageHiddenForViewer(m, viewerKey)) return false;
      if (!hasAfter) return true;
      return new Date(m.createdAt || 0).getTime() > parsedAfter;
    })
    .sort((a, b) => new Date(a.createdAt || 0) - new Date(b.createdAt || 0))
    .map((m) => sanitizeMessageForClient(m, viewerKey))
    .filter(Boolean);
}

function saveChatMessage(payload = {}) {
  const st = loadState();
  const cid = payload.conversationId;
  if (payload.clientMessageId) {
    const existing = st.messages.find(
      (m) => m.conversationId === cid && m.clientMessageId === payload.clientMessageId
    );
    if (existing) {
      return { message: sanitizeMessageForClient(existing), duplicate: true, conv: st.conversations.find((c) => c.conversationId === cid) || null };
    }
  }

  const now = new Date().toISOString();
  const senderType = payload.senderType || (payload.type === 'admin' ? 'admin' : 'visitor');
  const rawContent = String(payload.content || '').trim();
  const isImageAttachment = /^image\//i.test(String(payload.mimeType || ''));
  const content = rawContent || (payload.fileUrl && !isImageAttachment && payload.fileName ? '📎 ' + payload.fileName : '');
  const id = 'msg_' + Date.now() + '_' + crypto.randomBytes(3).toString('hex');
  const source = payload.source || (senderType === 'ai' ? 'ai' : senderType === 'system' ? 'system' : 'website');

  const isDelivered = payload.delivered === true;
  const isSystemMsg = senderType === 'system';

  const message = {
    _id: id,
    conversationId: cid,
    sender: payload.sender || { name: senderType === 'admin' ? 'Ganiyu Usman' : 'Website Visitor' },
    senderType,
    type: senderType === 'visitor' ? 'visitor' : senderType === 'system' ? 'system' : 'admin',
    source,
    content,
    fileUrl: payload.fileUrl || undefined,
    fileName: payload.fileName || undefined,
    mimeType: payload.mimeType || undefined,
    clientMessageId: payload.clientMessageId,
    read: isSystemMsg,
    readAt: isSystemMsg ? now : null,
    delivered: isDelivered,
    deliveredAt: isDelivered ? now : null,
    sentAt: now,
    deliveryStatus: isSystemMsg ? 'read' : isDelivered ? 'delivered' : 'sent',
    metadata: payload.metadata || undefined,
    createdAt: now
  };
  st.messages.push(message);

  const cleanPreview = formatPreviewText(content, payload.fileName, payload.mimeType) || '📎 Attachment';
  let conv = st.conversations.find((c) => c.conversationId === cid) || null;
  if (!conv) {
    conv = {
      conversationId: cid,
      guestId: 'guest_' + cid,
      channel: source === 'ai' || source === 'system' ? 'website' : source,
      status: senderType === 'admin' ? 'human_active' : 'ai_active',
      workflowStatus: senderType === 'admin' ? 'waiting_visitor' : 'active',
      handoverState: senderType === 'admin' ? 'active' : 'none',
      consentMode: 'none',
      hasHumanHandover: senderType === 'admin' || source === 'contact',
      assignedTo: payload.assignedTo || null,
      visitorName: senderType === 'admin' ? ('Visitor #' + String(cid).slice(-4)) : (message.sender?.name || 'Website Visitor'),
      visitorEmail: senderType === 'admin' ? '' : (message.sender?.email || ''),
      unreadCount: senderType === 'visitor' ? 1 : 0,
      lastMessageText: cleanPreview,
      lastMessageSender: senderType,
      lastMessageAt: now,
      metadata: {
        shortRef: deriveShortRef(cid),
        hasHumanHandover: senderType === 'admin' || source === 'contact',
        isContactForm: source === 'contact'
      },
      createdAt: now,
      updatedAt: now
    };
    st.conversations.push(conv);
  } else {
    conv.lastMessageText = cleanPreview;
    conv.lastMessageSender = senderType;
    conv.lastMessageAt = now;
    conv.updatedAt = now;
    if (senderType === 'visitor') {
      conv.unreadCount = (conv.unreadCount || 0) + 1;
      if (['waiting', 'human_active', 'requested'].includes(conv.status)) {
        conv.workflowStatus = 'waiting_team';
      }
    } else if (senderType === 'admin') {
      conv.unreadCount = 0;
      conv.status = 'human_active';
      conv.workflowStatus = 'waiting_visitor';
      conv.handoverState = 'active';
      conv.hasHumanHandover = true;
      conv.metadata = {
        ...(conv.metadata || {}),
        shortRef: conv.metadata?.shortRef || deriveShortRef(cid),
        hasHumanHandover: true
      };
    }
  }

  saveState(st);
  return { message, duplicate: false, conv };
}

function createOrUpdateContactConversation({ name, email, subject, content }) {
  const st = loadState();
  const cleanName = String(name || '').trim().slice(0, 100);
  const cleanEmail = String(email || '').trim().toLowerCase().slice(0, 150);
  const cleanSubject = String(subject || '').trim().slice(0, 140);
  const cleanContent = String(content || '').trim().slice(0, 4000);
  const conversationId = 'conv_contact_' + cleanEmail.replace(/[^a-zA-Z0-9]/g, '_');
  const nowIso = new Date().toISOString();
  const formattedBody = cleanSubject ? `[${cleanSubject}]\n\n${cleanContent}` : cleanContent;

  let existingConv = st.conversations.find((c) => c.conversationId === conversationId);
  if (existingConv) {
    existingConv.visitorName = cleanName;
    existingConv.visitorEmail = cleanEmail;
    existingConv.status = 'waiting';
    existingConv.handoverState = 'waiting';
    existingConv.isContactForm = true;
    existingConv.hasHumanHandover = true;
    existingConv.metadata = {
      ...(existingConv.metadata || {}),
      shortRef: existingConv.metadata?.shortRef || deriveShortRef(conversationId),
      isContactForm: true,
      hasHumanHandover: true
    };
    existingConv.unreadCount = (existingConv.unreadCount || 0) + 1;
    existingConv.lastMessageText = formattedBody.slice(0, 220);
    existingConv.lastMessageSender = 'visitor';
    existingConv.lastMessageAt = nowIso;
    existingConv.updatedAt = nowIso;
  } else {
    existingConv = {
      conversationId,
      guestId: 'contact_' + cleanEmail,
      channel: 'email',
      status: 'waiting',
      handoverState: 'waiting',
      consentMode: 'full_history',
      isContactForm: true,
      hasHumanHandover: true,
      visitorName: cleanName,
      visitorEmail: cleanEmail,
      unreadCount: 1,
      lastMessageText: formattedBody.slice(0, 220),
      lastMessageSender: 'visitor',
      lastMessageAt: nowIso,
      metadata: {
        shortRef: deriveShortRef(conversationId),
        isContactForm: true,
        hasHumanHandover: true
      },
      createdAt: nowIso,
      updatedAt: nowIso
    };
    st.conversations.push(existingConv);
  }

  const newMsg = {
    _id: 'contact_' + Date.now() + '_' + crypto.randomBytes(2).toString('hex'),
    conversationId,
    sender: { name: cleanName, email: cleanEmail },
    senderType: 'visitor',
    source: 'contact',
    content: formattedBody,
    type: 'visitor',
    read: false,
    delivered: true,
    deliveryStatus: 'delivered',
    createdAt: nowIso
  };
  st.messages.push(newMsg);
  st.contacts.push({
    name: cleanName,
    email: cleanEmail,
    subject: cleanSubject,
    message: cleanContent,
    conversationId,
    createdAt: nowIso
  });

  saveState(st);
  return { conv: existingConv, message: newMsg };
}

function initiateHandover({ conversationId, reason, requestedBy }) {
  const st = loadState();
  const conv = st.conversations.find((c) => c.conversationId === conversationId);
  if (!conv) return null;
  const shortRef = deriveShortRef(conversationId);
  const nowIso = new Date().toISOString();
  conv.status = 'requested';
  conv.handoverState = 'consent_pending';
  conv.updatedAt = nowIso;

  const handover = {
    _id: 'ho_' + Date.now() + '_' + crypto.randomBytes(2).toString('hex'),
    conversationId,
    shortRef,
    requestedBy: requestedBy === 'ai_suggestion' ? 'ai_suggestion' : 'visitor',
    reason: String(reason || '').slice(0, 800),
    status: 'consent_pending',
    consentMode: 'none',
    createdAt: nowIso
  };
  st.handovers.push(handover);
  saveState(st);
  return { conv, handover, shortRef };
}

function submitHandoverConsent({
  conversationId,
  consentMode,
  visitorName,
  visitorContact,
  reason,
  selectedMessageIds,
  customSummary
}) {
  const st = loadState();
  const conv = st.conversations.find((c) => c.conversationId === conversationId);
  if (!conv) return null;

  if (visitorName && String(visitorName).trim()) {
    conv.visitorName = String(visitorName).trim().slice(0, 80);
  }
  if (visitorContact?.email) conv.visitorEmail = String(visitorContact.email).trim().slice(0, 120);
  if (visitorContact?.phone) conv.visitorPhone = String(visitorContact.phone).trim().slice(0, 30);

  const nowIso = new Date().toISOString();
  const shortRef = deriveShortRef(conversationId);
  conv.status = 'waiting';
  conv.handoverState = 'waiting';
  conv.consentMode = consentMode;
  conv.hasHumanHandover = true;
  conv.metadata = {
    ...(conv.metadata || {}),
    shortRef,
    hasHumanHandover: true
  };
  conv.consentedAt = nowIso;
  conv.consentRevokedAt = undefined;
  conv.updatedAt = nowIso;

  const threadMsgs = st.messages.filter((m) => m.conversationId === conversationId && m.senderType !== 'system');
  const visitorMsgs = threadMsgs.filter((m) => m.senderType === 'visitor' || m.type === 'visitor');
  const latestMessage = visitorMsgs.length ? visitorMsgs[visitorMsgs.length - 1].content : '';

  let sharedHistory = [];
  let derivedSummary = '';
  let consentedIds = [];

  if (consentMode === 'declined') {
    sharedHistory = [];
    derivedSummary = '';
    consentedIds = [];
  } else if (consentMode === 'selected_or_summary' || consentMode === 'summary_plus_latest') {
    const idSet = new Set(Array.isArray(selectedMessageIds) ? selectedMessageIds.map((x) => String(x)) : []);
    sharedHistory = idSet.size
      ? threadMsgs.filter((m) => idSet.has(String(m._id)) || (m.clientMessageId && idSet.has(String(m.clientMessageId))))
      : visitorMsgs.length
        ? [visitorMsgs[visitorMsgs.length - 1]]
        : [];
    consentedIds = sharedHistory.map((m) => String(m._id));
    derivedSummary = String(
      customSummary || reason || (latestMessage ? `Latest inquiry: ${latestMessage.slice(0, 140)}` : 'Visitor requested human support.')
    )
      .trim()
      .slice(0, 1800);
  } else {
    sharedHistory = threadMsgs.slice(-25);
    consentedIds = sharedHistory.map((m) => String(m._id));
    derivedSummary = String(customSummary || reason || latestMessage || 'Full conversation shared by visitor.')
      .trim()
      .slice(0, 1800);
  }

  conv.consentedMessageIds = consentedIds;
  conv.approvedSummary = derivedSummary;
  conv.sharedHistorySnapshot = sharedHistory;

  let handover = st.handovers.filter((h) => h.conversationId === conversationId).pop();
  if (!handover) {
    handover = { _id: 'ho_' + Date.now(), conversationId, shortRef, createdAt: nowIso };
    st.handovers.push(handover);
  }
  handover.consentMode = consentMode;
  handover.consentedAt = nowIso;
  handover.consentRevokedAt = undefined;
  handover.consentedMessageIds = consentedIds;
  handover.summary = derivedSummary;
  handover.latestMessage = consentMode === 'declined' ? '' : latestMessage;
  handover.status = 'waiting';
  handover.visitorContact = visitorContact || {};

  const sysText =
    consentMode === 'declined'
      ? "Ganiyu has been notified that you'd like to speak directly (no AI chat history was shared). Messages you type from now on will go straight to Ganiyu."
      : "I've notified Ganiyu Usman directly with the context you approved. You can keep messaging here — Ganiyu can reply live on the website.";

  const systemMessage = {
    _id: 'msg_' + Date.now() + '_' + crypto.randomBytes(2).toString('hex'),
    conversationId,
    sender: { name: 'System' },
    senderType: 'system',
    type: 'system',
    source: 'system',
    content: sysText,
    clientMessageId: 'sys_ho_' + Date.now(),
    read: true,
    delivered: true,
    deliveryStatus: 'delivered',
    createdAt: nowIso
  };
  st.messages.push(systemMessage);
  conv.lastMessageText = sysText.slice(0, 240);
  conv.lastMessageSender = 'system';
  conv.lastMessageAt = nowIso;

  saveState(st);
  return { conv, handover, systemMessage, sharedHistory, derivedSummary, latestMessage, shortRef };
}

function recordChannelLogs(conversationId, ownerChannelStatus, logs = []) {
  const st = loadState();
  const conv = st.conversations.find((c) => c.conversationId === conversationId);
  if (conv && ownerChannelStatus) {
    conv.ownerChannelStatus = ownerChannelStatus;
  }
  if (Array.isArray(logs) && logs.length) {
    st.channelLogs.push(...logs);
  }
  saveState(st);
}

function findConversationIdByProviderMsgId(channel, providerMsgId) {
  if (!providerMsgId) return null;
  const st = loadState();
  const target = String(providerMsgId);
  for (let i = st.channelLogs.length - 1; i >= 0; i--) {
    const l = st.channelLogs[i];
    if (l.channel === channel && String(l.providerMessageId || '') === target) {
      return l.conversationId;
    }
  }
  return null;
}

function withdrawHandoverConsent(conversationId) {
  const st = loadState();
  const conv = st.conversations.find((c) => c.conversationId === conversationId);
  if (!conv) return null;
  const nowIso = new Date().toISOString();
  conv.consentMode = 'declined';
  conv.consentRevokedAt = nowIso;
  conv.consentedMessageIds = [];
  conv.approvedSummary = '';
  conv.sharedHistorySnapshot = [];
  conv.updatedAt = nowIso;

  st.handovers.forEach((h) => {
    if (h.conversationId === conversationId) {
      h.consentMode = 'declined';
      h.consentRevokedAt = nowIso;
      h.consentedMessageIds = [];
      h.summary = '';
      h.latestMessage = '';
    }
  });

  const systemMessage = {
    _id: 'msg_' + Date.now() + '_' + crypto.randomBytes(2).toString('hex'),
    conversationId,
    sender: { name: 'System' },
    senderType: 'system',
    type: 'system',
    source: 'system',
    content: 'You withdrew shared AI conversation context. Prior AI messages and summaries are no longer visible in the owner inbox.',
    clientMessageId: 'sys_withdraw_' + Date.now(),
    read: true,
    delivered: true,
    deliveryStatus: 'delivered',
    createdAt: nowIso
  };
  st.messages.push(systemMessage);
  saveState(st);
  return { conv, systemMessage };
}

function createWhatsappLink(conversationId) {
  const st = loadState();
  const now = Date.now();
  st.whatsappLinks = st.whatsappLinks.filter((w) => Number(w.expiresAt || 0) > now);
  const linkCode = 'GEEOOH-' + crypto.randomBytes(4).toString('hex').toUpperCase();
  const tokenHash = hashToken(linkCode);
  const expiresAt = now + 15 * 60 * 1000;
  st.whatsappLinks.push({ conversationId, tokenHash, expiresAt });
  saveState(st);
  return { linkCode, expiresAt: new Date(expiresAt).toISOString() };
}

function consumeWhatsappLink(linkCode) {
  const st = loadState();
  const now = Date.now();
  const targetHash = hashToken(String(linkCode || '').toUpperCase());
  const idx = st.whatsappLinks.findIndex((w) => safeCompareHash(w.tokenHash, targetHash));
  if (idx === -1) return null;
  const rec = st.whatsappLinks[idx];
  st.whatsappLinks.splice(idx, 1);
  if (Number(rec.expiresAt || 0) <= now) {
    saveState(st);
    return null;
  }
  const conv = st.conversations.find((c) => c.conversationId === rec.conversationId);
  if (!conv) {
    saveState(st);
    return null;
  }
  const nowIso = new Date().toISOString();
  conv.channel = 'whatsapp';
  conv.updatedAt = nowIso;
  const sysMsg = {
    _id: 'msg_' + Date.now() + '_' + crypto.randomBytes(2).toString('hex'),
    conversationId: conv.conversationId,
    sender: { name: 'System' },
    senderType: 'system',
    type: 'system',
    source: 'system',
    content: 'WhatsApp verified & connected to this conversation.',
    read: true,
    delivered: true,
    deliveryStatus: 'delivered',
    createdAt: nowIso
  };
  st.messages.push(sysMsg);
  saveState(st);
  return { conv, sysMsg };
}

function resolveConvByRef(ref) {
  const st = loadState();
  if (ref) {
    const clean = String(ref).trim().toUpperCase();
    return (
      st.conversations.find(
        (c) => deriveShortRef(c.conversationId) === clean || c.conversationId === ref
      ) || null
    );
  }
  const open = st.conversations.filter((c) => ['waiting', 'human_active', 'requested'].includes(c.status));
  return open.length === 1 ? open[0] : null;
}

function markConversationHumanActive(cid, actor = null) {
  const st = loadState();
  const now = new Date().toISOString();
  let conv = st.conversations.find((c) => c.conversationId === cid);
  if (!conv) {
    const existingVisitorMsg = st.messages.find((m) => m.conversationId === cid && m.senderType === 'visitor');
    conv = {
      conversationId: cid,
      guestId: 'guest_' + cid,
      channel: existingVisitorMsg?.source || 'website',
      status: 'human_active',
      workflowStatus: 'waiting_visitor',
      handoverState: 'active',
      consentMode: 'none',
      hasHumanHandover: true,
      visitorName: existingVisitorMsg?.sender?.name || ('Visitor #' + String(cid || '').slice(-4)),
      visitorEmail: existingVisitorMsg?.sender?.email || '',
      unreadCount: 0,
      lastMessageText: existingVisitorMsg?.content || '',
      lastMessageSender: existingVisitorMsg?.senderType || 'admin',
      lastMessageAt: now,
      metadata: { shortRef: deriveShortRef(cid), hasHumanHandover: true, isContactForm: existingVisitorMsg?.source === 'contact' },
      createdAt: now,
      updatedAt: now
    };
    st.conversations.push(conv);
  } else {
    conv.status = 'human_active';
    conv.workflowStatus = 'waiting_visitor';
    conv.handoverState = 'active';
    conv.hasHumanHandover = true;
    conv.metadata = {
      ...(conv.metadata || {}),
      shortRef: conv.metadata?.shortRef || deriveShortRef(cid),
      hasHumanHandover: true
    };
    conv.unreadCount = 0;
    conv.updatedAt = now;
  }
  if (!conv.assignedTo && actor && (actor.email || actor.sub)) {
    conv.assignedTo = {
      id: actor.id || actor.email || actor.sub,
      name: actor.name || actor.email || actor.sub,
      email: String(actor.email || actor.sub).toLowerCase()
    };
  }
  saveState(st);
  return sanitizeConversationSummary(conv);
}

function markMessagesDeliveredBySide(cid, recipientSide, messageIds = []) {
  const st = loadState();
  const now = new Date().toISOString();
  const idFilter = Array.isArray(messageIds) && messageIds.length ? new Set(messageIds.map(String)) : null;
  let changed = 0;
  const updatedMessages = [];
  st.messages.forEach((m) => {
    if (cid && m.conversationId !== cid) return;
    if (idFilter && !idFilter.has(String(m._id)) && !(m.clientMessageId && idFilter.has(String(m.clientMessageId)))) return;
    if (recipientSide === 'visitor') {
      if ((m.type === 'admin' || m.senderType === 'admin' || m.senderType === 'ai') && !m.delivered) {
        m.delivered = true;
        m.deliveredAt = m.deliveredAt || now;
        if (!m.read) m.deliveryStatus = 'delivered';
        changed += 1;
        updatedMessages.push({ _id: m._id, clientMessageId: m.clientMessageId, conversationId: m.conversationId, status: m.read ? 'read' : 'delivered', deliveredAt: m.deliveredAt });
      }
    } else if (recipientSide === 'admin') {
      if (m.type !== 'admin' && m.senderType === 'visitor' && !m.delivered) {
        m.delivered = true;
        m.deliveredAt = m.deliveredAt || now;
        if (!m.read) m.deliveryStatus = 'delivered';
        changed += 1;
        updatedMessages.push({ _id: m._id, clientMessageId: m.clientMessageId, conversationId: m.conversationId, status: m.read ? 'read' : 'delivered', deliveredAt: m.deliveredAt });
      }
    }
  });
  if (changed > 0) saveState(st);
  return { changed, updatedMessages };
}

function markMessagesReadBySide(cid, side, messageIds = []) {
  const st = loadState();
  const now = new Date().toISOString();
  const idFilter = Array.isArray(messageIds) && messageIds.length ? new Set(messageIds.map(String)) : null;
  let changed = 0;
  const updatedIds = [];
  const updatedMessages = [];
  st.messages.forEach((m) => {
    if (m.conversationId !== cid) return;
    if (idFilter && !idFilter.has(String(m._id)) && !(m.clientMessageId && idFilter.has(String(m.clientMessageId)))) return;
    if (side === 'visitor') {
      if ((m.type === 'admin' || m.senderType === 'admin' || m.senderType === 'ai') && !m.read) {
        m.delivered = true;
        m.deliveredAt = m.deliveredAt || now;
        m.read = true;
        m.readAt = now;
        m.deliveryStatus = 'read';
        changed += 1;
        updatedIds.push(m._id);
        updatedMessages.push({ _id: m._id, clientMessageId: m.clientMessageId, conversationId: m.conversationId, status: 'read', readAt: now, deliveredAt: m.deliveredAt });
      }
    } else if (side === 'admin') {
      if (m.type !== 'admin' && m.senderType === 'visitor' && !m.read) {
        m.delivered = true;
        m.deliveredAt = m.deliveredAt || now;
        m.read = true;
        m.readAt = now;
        m.deliveryStatus = 'read';
        changed += 1;
        updatedIds.push(m._id);
        updatedMessages.push({ _id: m._id, clientMessageId: m.clientMessageId, conversationId: m.conversationId, status: 'read', readAt: now, deliveredAt: m.deliveredAt });
      }
    }
  });
  if (side === 'admin') {
    const conv = st.conversations.find((c) => c.conversationId === cid);
    const hasUnreadVisitorLeft = st.messages.some(
      (m) => m.conversationId === cid && m.type !== 'admin' && m.senderType === 'visitor' && !m.read
    );
    if (conv && !hasUnreadVisitorLeft && conv.unreadCount !== 0) {
      conv.unreadCount = 0;
      changed += 1;
    } else if (conv && hasUnreadVisitorLeft) {
      const remaining = st.messages.filter(
        (m) => m.conversationId === cid && m.type !== 'admin' && m.senderType === 'visitor' && !m.read
      ).length;
      if (conv.unreadCount !== remaining) {
        conv.unreadCount = remaining;
        changed += 1;
      }
    }
  }
  if (changed > 0) saveState(st);
  return { changed, updatedIds, readAt: now, updatedMessages };
}

function setConversationUnread(cid, unreadCount = 1) {
  const st = loadState();
  const conv = st.conversations.find((c) => c.conversationId === cid);
  if (conv) {
    conv.unreadCount = Number(unreadCount);
    conv.updatedAt = new Date().toISOString();
    saveState(st);
  }
  return conv || null;
}

function pruneMessagesOlderThan(cutoffMs) {
  const st = loadState();
  const before = st.messages.length;
  st.messages = st.messages.filter((m) => new Date(m.createdAt || 0).getTime() >= cutoffMs);
  const deletedCount = before - st.messages.length;
  if (deletedCount > 0) saveState(st);
  return deletedCount;
}

function getAnalyticsSummary() {
  const st = loadState();
  const statusCounts = { ai_active: 0, waiting: 0, human_active: 0, resolved: 0, returned_to_ai: 0 };
  const consentCounts = { full_history: 0, selected_or_summary: 0, declined: 0 };
  const convGuestMap = {};

  st.conversations.forEach((c) => {
    if (statusCounts[c.status] !== undefined) statusCounts[c.status] += 1;
    convGuestMap[c.conversationId] = c.guestId || c.conversationId;
  });
  st.handovers.forEach((h) => {
    if (h.consentMode === 'full_history') consentCounts.full_history += 1;
    else if (h.consentMode === 'selected_or_summary' || h.consentMode === 'summary_plus_latest') {
      consentCounts.selected_or_summary += 1;
    } else if (h.consentMode === 'declined') consentCounts.declined += 1;
  });

  const topicRules = [
    { key: 'projects', label: 'Portfolio & Projects', rx: /\b(project|portfolio|built|demo|github|repo|code)\b/i },
    { key: 'hiring', label: 'Hiring & Collaboration', rx: /\b(hire|work with|freelance|contract|job|role|collaborat|quote|pricing)\b/i },
    { key: 'skills', label: 'Tech Stack & Skills', rx: /\b(skill|stack|react|node|mongo|sql|backend|frontend|api)\b/i },
    { key: 'about', label: 'About GEEOOH / Background', rx: /\b(who|geeooh|ganiyu|background|lagos|origin)\b/i },
    { key: 'handover', label: 'Direct Owner Request', rx: /\b(human|person|ganiyu|owner|call|email|whatsapp)\b/i }
  ];

  const topicBuckets = topicRules.map((r) => ({ ...r, visitors: new Set(), count: 0 }));
  st.messages.forEach((m) => {
    if (m.senderType !== 'visitor' && m.type !== 'visitor') return;
    const txt = String(m.content || '');
    if (!txt) return;
    const visitorKey = convGuestMap[m.conversationId] || m.conversationId;
    for (const b of topicBuckets) {
      if (b.rx.test(txt)) {
        b.count += 1;
        b.visitors.add(visitorKey);
      }
    }
  });

  const kThreshold = 3;
  const topics = topicBuckets
    .filter((b) => b.visitors.size >= kThreshold)
    .map((b) => ({ key: b.key, label: b.label, distinctVisitors: b.visitors.size, messageCount: b.count }));

  return {
    totalSessions: st.conversations.length,
    privateAiSessions: st.conversations.filter((c) => c.status === 'ai_active' || c.status === 'returned_to_ai').length,
    handoverTotal: st.handovers.length,
    contactFormSubmissions: st.messages.filter((m) => m.source === 'contact').length,
    statusCounts,
    consentCounts,
    kThreshold,
    topics
  };
}

function sendMessage(body = {}, user = null) {
  const st = loadState();
  const cid = body.conversationId || `conv_${Date.now()}`;
  const isAdminReply = Boolean(user) || body.type === 'admin' || body.senderType === 'admin';
  const now = new Date().toISOString();

  if (body.clientMessageId) {
    const existing = st.messages.find(
      (m) => m.conversationId === cid && m.clientMessageId === body.clientMessageId
    );
    if (existing) {
      return { message: existing, duplicate: true, conv: st.conversations.find((c) => c.conversationId === cid) || null };
    }
  }

  const isDelivered = body.delivered === true;
  const msg = {
    _id: 'msg_' + Date.now() + '_' + crypto.randomBytes(3).toString('hex'),
    conversationId: cid,
    senderType: isAdminReply ? 'admin' : 'visitor',
    type: isAdminReply ? 'admin' : 'visitor',
    sender: {
      name: isAdminReply
        ? user?.name || body.sender?.name || 'Ganiyu Usman'
        : body.sender?.name || body.name || 'Website Visitor',
      email: isAdminReply ? user?.email || body.sender?.email || 'admin@geeooh.dev' : body.sender?.email || body.email || ''
    },
    content: body.content || '',
    fileUrl: body.fileUrl || undefined,
    fileName: body.fileName || undefined,
    mimeType: body.mimeType || undefined,
    source: isAdminReply ? 'dashboard' : body.source || 'website',
    clientMessageId: body.clientMessageId,
    delivered: isDelivered,
    deliveredAt: isDelivered ? now : null,
    sentAt: now,
    read: false,
    readAt: null,
    deliveryStatus: isDelivered ? 'delivered' : 'sent',
    createdAt: now
  };
  st.messages.push(msg);

  let conv = st.conversations.find((c) => c.conversationId === cid);
  if (!conv) {
    conv = {
      conversationId: cid,
      visitorName: isAdminReply ? ('Visitor #' + String(cid || '0000').slice(-4)) : msg.sender.name,
      visitorEmail: isAdminReply ? '' : msg.sender.email,
      channel: ['whatsapp', 'telegram', 'email', 'dashboard', 'contact', 'contact_form'].includes(msg.source) ? msg.source : 'website',
      status: isAdminReply ? 'human_active' : 'waiting',
      workflowStatus: isAdminReply ? 'waiting_visitor' : 'waiting_team',
      handoverState: isAdminReply ? 'active' : 'waiting',
      hasHumanHandover: true,
      unreadCount: isAdminReply ? 0 : 1,
      metadata: {
        shortRef: deriveShortRef(cid),
        hasHumanHandover: true,
        isContactForm: msg.source === 'contact' || msg.source === 'contact_form'
      },
      createdAt: now,
      updatedAt: now
    };
    st.conversations.push(conv);
  }
  conv.lastMessageText = formatPreviewText(msg.content, msg.fileName, msg.mimeType) || '📎 Attachment';
  conv.lastMessageSender = msg.senderType;
  conv.lastMessageAt = now;
  conv.updatedAt = now;
  if (isAdminReply) {
    conv.status = 'human_active';
    conv.workflowStatus = 'waiting_visitor';
    conv.handoverState = 'active';
    conv.hasHumanHandover = true;
    conv.unreadCount = 0;
    conv.metadata = {
      ...(conv.metadata || {}),
      shortRef: conv.metadata?.shortRef || deriveShortRef(cid),
      hasHumanHandover: true
    };
  } else {
    conv.workflowStatus = 'waiting_team';
    conv.unreadCount = (conv.unreadCount || 0) + 1;
  }

  saveState(st);
  return { message: msg, duplicate: false, conv };
}

function replyMessage(id, replyContent) {
  const st = loadState();
  const msg = st.messages.find((m) => String(m._id) === String(id));
  if (!msg) return null;
  msg.replied = true;
  msg.repliedAt = new Date().toISOString();
  msg.replyContent = replyContent;
  saveState(st);
  return msg;
}

function markAsRead(id) {
  const st = loadState();
  const msg = st.messages.find((m) => String(m._id) === String(id));
  if (!msg) return null;
  msg.read = true;
  msg.readAt = new Date().toISOString();
  saveState(st);
  return msg;
}

function markAllAsRead(cid) {
  const st = loadState();
  const now = new Date().toISOString();
  st.messages.forEach((m) => {
    if ((!cid || m.conversationId === cid) && !m.read) {
      m.read = true;
      m.readAt = now;
      m.deliveryStatus = 'read';
    }
  });
  st.conversations.forEach((c) => {
    if (!cid || c.conversationId === cid) {
      c.unreadCount = 0;
    }
  });
  saveState(st);
}

function markConversationUnread(cid) {
  const st = loadState();
  const conv = st.conversations.find((c) => c.conversationId === cid);
  if (conv) conv.unreadCount = Math.max(1, conv.unreadCount || 1);
  const visitorMsgs = st.messages
    .filter((m) => m.conversationId === cid && m.senderType === 'visitor')
    .sort((a, b) => new Date(b.createdAt || 0) - new Date(a.createdAt || 0));
  if (visitorMsgs[0]) visitorMsgs[0].read = false;
  saveState(st);
}

function updateConversationStatus(cid, action, actor = null) {
  const st = loadState();
  let conv = st.conversations.find((c) => c.conversationId === cid);
  const now = new Date().toISOString();
  if (!conv) {
    conv = {
      conversationId: cid,
      guestId: 'legacy_' + cid,
      channel: 'website',
      status: 'ai_active',
      workflowStatus: 'active',
      handoverState: 'none',
      consentMode: 'none',
      hasHumanHandover: false,
      visitorName: st.messages.find((m) => m.conversationId === cid && m.type !== 'admin')?.sender?.name || 'Website Visitor',
      unreadCount: 0,
      lastMessageText: '',
      lastMessageSender: 'visitor',
      lastMessageAt: now,
      metadata: { shortRef: deriveShortRef(cid), hasHumanHandover: false, isContactForm: false },
      createdAt: now,
      updatedAt: now
    };
    st.conversations.push(conv);
  }
  let notice = '';
  const actorName = actor?.name || 'Ganiyu';
  if (action === 'resolve') {
    conv.status = 'resolved';
    conv.workflowStatus = 'resolved';
    conv.handoverState = 'resolved';
    conv.hasHumanHandover = true;
    conv.metadata = { ...(conv.metadata || {}), hasHumanHandover: true };
    notice = 'This conversation has been marked as resolved.';
  } else if (action === 'reopen' || action === 'waiting_team') {
    conv.status = 'waiting';
    conv.workflowStatus = 'waiting_team';
    conv.handoverState = 'waiting';
    conv.hasHumanHandover = true;
    conv.metadata = { ...(conv.metadata || {}), hasHumanHandover: true };
  } else if (action === 'waiting_visitor') {
    conv.status = 'human_active';
    conv.workflowStatus = 'waiting_visitor';
    conv.handoverState = 'active';
    conv.hasHumanHandover = true;
    conv.metadata = { ...(conv.metadata || {}), hasHumanHandover: true };
  } else if (action === 'active') {
    conv.status = 'human_active';
    conv.workflowStatus = 'active';
    conv.handoverState = 'active';
    conv.hasHumanHandover = true;
    conv.metadata = { ...(conv.metadata || {}), hasHumanHandover: true };
  } else if (action === 'return_to_ai') {
    conv.status = 'returned_to_ai';
    conv.workflowStatus = 'active';
    conv.handoverState = 'none';
    conv.hasHumanHandover = true;
    conv.metadata = { ...(conv.metadata || {}), hasHumanHandover: true };
    notice = 'GEEOOH Assistant (AI) is back to help with any other questions.';
  } else if (action === 'takeover') {
    conv.status = 'human_active';
    conv.workflowStatus = 'active';
    conv.handoverState = 'active';
    conv.hasHumanHandover = true;
    conv.metadata = { ...(conv.metadata || {}), hasHumanHandover: true };
    if (actor && (actor.email || actor.sub)) {
      conv.assignedTo = {
        id: actor.id || actor.email || actor.sub,
        name: actor.name || actor.email || actor.sub,
        email: String(actor.email || actor.sub).toLowerCase()
      };
    }
    notice = `${actorName} connected to chat.`;
  } else {
    return null;
  }
  conv.updatedAt = now;
  let sysMsg = null;
  if (notice) {
    sysMsg = {
      _id: 'sys_' + Date.now() + '_' + crypto.randomBytes(2).toString('hex'),
      conversationId: cid,
      sender: { name: 'System' },
      senderType: 'system',
      type: 'system',
      content: notice,
      source: 'system',
      read: true,
      delivered: true,
      deliveryStatus: 'delivered',
      createdAt: now
    };
    st.messages.push(sysMsg);
  }
  saveState(st);
  return { conversation: sanitizeConversationSummary(conv), systemMessage: sysMsg };
}

function assignConversation(cid, assignee = null) {
  const st = loadState();
  const conv = st.conversations.find((c) => c.conversationId === cid);
  if (!conv) return null;
  const previousAssigneeEmail = commsPolicy.getConversationAssigneeEmail(conv);
  conv.assignedTo = assignee && assignee.email
    ? {
        id: assignee.id || assignee.email,
        name: assignee.name || assignee.email,
        email: String(assignee.email).toLowerCase()
      }
    : null;
  conv.updatedAt = new Date().toISOString();
  saveState(st);
  const summary = sanitizeConversationSummary(conv);
  if (summary) {
    Object.defineProperty(summary, '__previousAssigneeEmail', {
      value: previousAssigneeEmail,
      enumerable: false,
      configurable: true
    });
  }
  return summary;
}

function isOriginalMessageSender(msg, { isAdmin = false, actor = null, conversationId = '' } = {}) {
  if (!msg) return false;
  if (isAdmin) {
    if (msg.senderType !== 'admin' && msg.type !== 'admin') return false;
    const actorEmail = commsPolicy.normalizeEmail(actor?.email || actor?.sub || '');
    const msgEmail = commsPolicy.normalizeEmail(msg.sender?.email || '');
    if (msgEmail && actorEmail) return msgEmail === actorEmail;
    return commsPolicy.isOwnerActor(actor);
  }
  return msg.senderType === 'visitor' && (!conversationId || msg.conversationId === conversationId);
}

function editChatMessage({ messageId, content = '', isAdmin = false, actor = null, conversationId = '' } = {}) {
  const cleanContent = String(content || '').trim().slice(0, 5000);
  if (!cleanContent) {
    return { status: 400, message: 'Message content cannot be empty.' };
  }
  const st = loadState();
  const idx = st.messages.findIndex((m) => String(m._id) === String(messageId));
  if (idx === -1) return { status: 404, message: 'Message not found.' };
  const msg = st.messages[idx];
  if (conversationId && msg.conversationId !== conversationId) {
    return { status: 403, message: 'You cannot edit a message in another conversation.' };
  }
  if (msg.deletedForEveryone) {
    return { status: 400, message: 'Deleted messages cannot be edited.' };
  }
  if (!isOriginalMessageSender(msg, { isAdmin, actor, conversationId: msg.conversationId })) {
    return { status: 403, message: 'Only the original sender can edit this message.' };
  }
  const createdMs = new Date(msg.createdAt || 0).getTime();
  if (!Number.isFinite(createdMs) || Date.now() - createdMs > MESSAGE_EDIT_WINDOW_MS) {
    return { status: 403, message: 'Messages can only be edited within 15 minutes of sending.' };
  }

  const nowIso = new Date().toISOString();
  if (!Array.isArray(msg.editHistory)) msg.editHistory = [];
  msg.editHistory.push({
    previousContent: msg.content || '',
    editedAt: nowIso,
    editedBy: isAdmin ? commsPolicy.normalizeEmail(actor?.email || actor?.sub || '') : 'visitor'
  });
  msg.content = cleanContent;
  msg.edited = true;
  msg.editedAt = nowIso;

  const conv = st.conversations.find((c) => c.conversationId === msg.conversationId);
  if (conv) {
    const latest = st.messages
      .filter((m) => m.conversationId === msg.conversationId)
      .sort((a, b) => new Date(b.createdAt || 0) - new Date(a.createdAt || 0))[0];
    if (latest && String(latest._id) === String(msg._id)) {
      conv.lastMessageText = formatPreviewText(msg.content, msg.fileName, msg.mimeType) || '📎 Attachment';
    }
    conv.updatedAt = nowIso;
  }

  saveState(st);
  const viewerKey = isAdmin ? getAdminActorKey(actor) : `visitor:${msg.conversationId}`;
  return {
    status: 200,
    message: sanitizeMessageForClient(msg, viewerKey),
    conversation: conv ? sanitizeConversationSummary(conv) : null
  };
}

function deleteChatMessage({ messageId, mode = 'me', isAdmin = false, actor = null, conversationId = '' } = {}) {
  const cleanMode = mode === 'everyone' ? 'everyone' : 'me';
  const st = loadState();
  const idx = st.messages.findIndex((m) => String(m._id) === String(messageId));
  if (idx === -1) return { status: 404, message: 'Message not found.' };
  const msg = st.messages[idx];
  if (conversationId && msg.conversationId !== conversationId) {
    return { status: 403, message: 'You cannot delete a message in another conversation.' };
  }

  const viewerKey = isAdmin ? getAdminActorKey(actor) : `visitor:${msg.conversationId}`;
  if (!viewerKey) return { status: 401, message: 'Authentication required.' };

  if (cleanMode === 'me') {
    if (isAdmin) {
      const conv = st.conversations.find((c) => c.conversationId === msg.conversationId);
      if (!commsPolicy.canAccessVisitorConversation(conv || { conversationId: msg.conversationId }, actor)) {
        return { status: 403, message: 'Access denied.' };
      }
    }
    if (!Array.isArray(msg.deletedFor)) msg.deletedFor = [];
    if (!msg.deletedFor.includes(viewerKey)) {
      msg.deletedFor.push(viewerKey);
      saveState(st);
    }
    return {
      status: 200,
      mode: 'me',
      messageId: String(msg._id),
      conversationId: msg.conversationId,
      viewerKey
    };
  }

  // Delete for everyone
  if (!isOriginalMessageSender(msg, { isAdmin, actor, conversationId: msg.conversationId })) {
    return { status: 403, message: 'Only the original sender can delete a message for everyone.' };
  }
  const createdMs = new Date(msg.createdAt || 0).getTime();
  if (!Number.isFinite(createdMs) || Date.now() - createdMs > MESSAGE_EDIT_WINDOW_MS) {
    return { status: 403, message: 'Messages can only be deleted for everyone within 15 minutes of sending.' };
  }

  const nowIso = new Date().toISOString();
  const revokedFiles = [];
  if (msg.fileUrl) {
    const f = unlinkLocalPublicAttachment(msg.fileUrl);
    if (f) revokedFiles.push(f);
  }
  if (Array.isArray(msg.attachments)) {
    for (const att of msg.attachments) {
      if (att?.url) {
        const f = unlinkLocalPublicAttachment(att.url);
        if (f) revokedFiles.push(f);
      }
    }
  }
  if (revokedFiles.length) {
    if (!Array.isArray(st.revokedUploadFiles)) st.revokedUploadFiles = [];
    for (const rf of revokedFiles) {
      if (!st.revokedUploadFiles.includes(rf)) st.revokedUploadFiles.push(rf);
    }
  }

  msg.deletedAudit = {
    previousContent: msg.content || '',
    previousFileUrl: msg.fileUrl || null,
    deletedAt: nowIso,
    deletedBy: isAdmin ? commsPolicy.normalizeEmail(actor?.email || actor?.sub || '') : 'visitor'
  };
  msg.deletedForEveryone = true;
  msg.deletedAt = nowIso;
  msg.deletedBy = isAdmin ? commsPolicy.normalizeEmail(actor?.email || actor?.sub || '') : 'visitor';
  msg.content = 'This message was deleted';
  msg.fileUrl = undefined;
  msg.fileName = undefined;
  msg.mimeType = undefined;
  msg.attachments = [];

  const conv = st.conversations.find((c) => c.conversationId === msg.conversationId);
  if (conv) {
    const latest = st.messages
      .filter((m) => m.conversationId === msg.conversationId)
      .sort((a, b) => new Date(b.createdAt || 0) - new Date(a.createdAt || 0))[0];
    if (latest && String(latest._id) === String(msg._id)) {
      conv.lastMessageText = 'This message was deleted';
    }
    conv.updatedAt = nowIso;
  }

  saveState(st);
  return {
    status: 200,
    mode: 'everyone',
    messageId: String(msg._id),
    conversationId: msg.conversationId,
    message: sanitizeMessageForClient(msg, viewerKey),
    conversation: conv ? sanitizeConversationSummary(conv) : null
  };
}

function canAccessPublicAttachment(filename, { actor = null, guestToken = '', conversationId = '' } = {}) {
  const cleanName = path.basename(String(filename || ''));
  if (!cleanName) return false;
  const st = loadState();
  if (Array.isArray(st.revokedUploadFiles) && st.revokedUploadFiles.includes(cleanName)) {
    return false;
  }
  const linkedMsgs = st.messages.filter((m) =>
    (m.fileUrl && String(m.fileUrl).includes('/' + cleanName)) ||
    (Array.isArray(m.attachments) && m.attachments.some((a) => String(a?.url || '').includes('/' + cleanName)))
  );
  if (linkedMsgs.length === 0) {
    // Unlinked / newly uploaded attachment prior to send: allowed
    return true;
  }
  // If ANY linked message belongs to a visitor thread, verify either authorized admin actor or valid guest token
  if (actor) {
    return linkedMsgs.some((m) => {
      const conv = st.conversations.find((c) => c.conversationId === m.conversationId);
      return commsPolicy.canAccessVisitorConversation(conv || { conversationId: m.conversationId }, actor);
    });
  }
  if (guestToken) {
    return linkedMsgs.some((m) => {
      if (conversationId && m.conversationId !== conversationId) return false;
      const access = verifyGuestAccess(m.conversationId, guestToken);
      return access.ok;
    });
  }
  return false;
}

function deleteConversation(cid) {
  const st = loadState();
  const before = st.messages.length;
  st.messages = st.messages.filter((m) => m.conversationId !== cid);
  st.conversations = st.conversations.filter((c) => c.conversationId !== cid);
  st.handovers = st.handovers.filter((h) => h.conversationId !== cid);
  st.channelLogs = st.channelLogs.filter((l) => l.conversationId !== cid);
  saveState(st);
  return before - st.messages.length;
}

function deleteMessage(id) {
  const st = loadState();
  const idx = st.messages.findIndex((m) => String(m._id) === String(id));
  if (idx === -1) return null;
  const [removed] = st.messages.splice(idx, 1);
  saveState(st);
  return removed;
}

function getMessageStats() {
  const st = loadState();
  const convIds = new Set(st.messages.map((m) => m.conversationId).filter(Boolean));
  const sevenDaysAgo = Date.now() - 7 * 24 * 60 * 60 * 1000;
  const dayCounts = {};
  st.messages.forEach((m) => {
    const dt = new Date(m.createdAt || 0);
    if (dt.getTime() >= sevenDaysAgo) {
      const key = dt.toISOString().slice(0, 10);
      dayCounts[key] = (dayCounts[key] || 0) + 1;
    }
  });
  const last7Days = Object.keys(dayCounts)
    .sort()
    .map((_id) => ({ _id, count: dayCounts[_id] }));

  return {
    stats: {
      totalMessages: st.messages.length,
      unreadMessages: st.messages.filter((m) => !m.read).length,
      repliedMessages: st.messages.filter((m) => m.replied).length,
      totalConversations: Math.max(convIds.size, st.conversations.length)
    },
    last7Days
  };
}

function getDashboardConversationCounts(actor = null) {
  const st = loadState();
  const { visitorPolicy } = commsPolicy.getEffectivePolicies();
  const visible = st.conversations.filter((c) => {
    const raw = st.messages.filter((m) => m.conversationId === c.conversationId);
    if (!isConversationVisibleToAdmin(c, raw)) return false;
    if (actor && !commsPolicy.canAccessVisitorConversation(c, actor, visitorPolicy)) return false;
    return true;
  });
  const unreadMessages = visible.reduce((sum, c) => sum + Number(c.unreadCount || 0), 0);
  return {
    visibleConversations: visible.length,
    unreadMessages
  };
}

module.exports = {
  isMongoReady,
  loadState,
  saveState,
  hashToken,
  safeCompareHash,
  deriveShortRef,
  isConversationVisibleToAdmin,
  getAdminActorKey,
  isMessageHiddenForViewer,
  sanitizeMessageForClient,
  isUploadFileRevoked,
  canAccessPublicAttachment,
  bootstrapGuestSession,
  verifyGuestAccess,
  ensureWelcomeMessage,
  getConversation,
  getThreadMessages,
  saveChatMessage,
  createOrUpdateContactConversation,
  initiateHandover,
  submitHandoverConsent,
  withdrawHandoverConsent,
  recordChannelLogs,
  findConversationIdByProviderMsgId,
  createWhatsappLink,
  consumeWhatsappLink,
  resolveConvByRef,
  markConversationHumanActive,
  markMessagesDeliveredBySide,
  markMessagesReadBySide,
  setConversationUnread,
  pruneMessagesOlderThan,
  getAnalyticsSummary,
  getMessages,
  getConversations,
  getConversationDetail,
  sendMessage,
  replyMessage,
  markAsRead,
  markAllAsRead,
  markConversationUnread,
  updateConversationStatus,
  assignConversation,
  editChatMessage,
  deleteChatMessage,
  deleteConversation,
  deleteMessage,
  getMessageStats,
  getDashboardConversationCounts,
  resolveWorkflowStatus,
  formatPreviewText,
  getPrivacySafePreview,
  sanitizeConversationSummary
};
