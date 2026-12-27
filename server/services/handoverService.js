const crypto = require('crypto');
const Conversation = require('../models/Conversation');
const Contact = require('../models/Contact');
const HandoverRequest = require('../models/HandoverRequest');
const { isMongoReady, loadState, saveState } = require('./chatFallbackStore');
const { saveMessage, sanitizeConversation } = require('./chatService');
const { notifyOwnerHandover } = require('./notificationService');
const commsPolicy = require('./commsPolicyService');

function deriveShortRef(conversationId) {
  const hash = crypto.createHash('sha1').update(String(conversationId)).digest('hex').slice(0, 5).toUpperCase();
  return hash;
}

async function initiateHandover({ io, conversation, reason, requestedBy = 'visitor' }) {
  const cid = conversation.conversationId;
  const shortRef = conversation.metadata?.shortRef || deriveShortRef(cid);

  let handover = null;
  if (!isMongoReady()) {
    const st = loadState();
    const now = new Date().toISOString();
    handover = st.handovers
      .filter((h) => h.conversationId === cid && ['consent_pending', 'requested', 'waiting', 'active'].includes(h.status))
      .sort((a, b) => new Date(b.createdAt || 0) - new Date(a.createdAt || 0))[0] || null;
    if (!handover) {
      handover = {
        _id: 'ho_' + Date.now() + '_' + crypto.randomBytes(3).toString('hex'),
        conversationId: cid,
        shortRef,
        requestedBy,
        reason: String(reason || '').slice(0, 900),
        visitorName: conversation.visitorName || 'Website Visitor',
        status: 'consent_pending',
        createdAt: now,
        updatedAt: now
      };
      st.handovers.push(handover);
    }
    conversation.status = 'requested';
    conversation.handoverState = 'consent_pending';
    conversation.metadata = { ...(conversation.metadata || {}), shortRef };
    const cIdx = st.conversations.findIndex((c) => c.conversationId === cid);
    if (cIdx >= 0) {
      st.conversations[cIdx] = { ...st.conversations[cIdx], ...conversation, updatedAt: now };
    }
    saveState(st);
  } else {
    handover = await HandoverRequest.findOne({
      conversationId: cid,
      status: { $in: ['consent_pending', 'requested', 'waiting', 'active'] }
    }).sort({ createdAt: -1 });

    if (!handover) {
      handover = await HandoverRequest.create({
        conversationId: cid,
        conversationRef: conversation._id,
        contactRef: conversation.contactRef,
        shortRef,
        requestedBy,
        reason: String(reason || '').slice(0, 900),
        visitorName: conversation.visitorName || 'Website Visitor',
        status: 'consent_pending'
      });
    }

    conversation.status = 'requested';
    conversation.handoverState = 'consent_pending';
    conversation.metadata = { ...(conversation.metadata || {}), shortRef };
    await conversation.save();
  }

  if (io) {
    io.to(cid).emit('chat:session', {
      conversationId: cid,
      conversation: sanitizeConversation(conversation)
    });
  }

  return {
    handover,
    conversation: sanitizeConversation(conversation)
  };
}

async function submitHandoverConsent({
  io,
  conversation,
  consentMode,
  visitorName,
  visitorContact,
  reason,
  selectedMessageIds = [],
  customSummary = ''
}) {
  const allowedModes = ['full_history', 'selected_or_summary', 'summary_plus_latest', 'declined'];
  if (!allowedModes.includes(consentMode)) {
    throw new Error('Invalid consentMode choice');
  }

  const cid = conversation.conversationId;
  const shortRef = conversation.metadata?.shortRef || deriveShortRef(cid);

  const cleanName = visitorName && String(visitorName).trim()
    ? String(visitorName).trim().slice(0, 80)
    : conversation.visitorName || 'Website Visitor';

  const cleanContact = {
    email: visitorContact?.email ? String(visitorContact.email).trim().toLowerCase().slice(0, 120) : undefined,
    phone: visitorContact?.phone ? String(visitorContact.phone).trim().slice(0, 30) : undefined,
    preferredMethod: ['website_chat', 'email', 'whatsapp', 'any'].includes(visitorContact?.preferredMethod)
      ? visitorContact.preferredMethod
      : 'website_chat',
    note: visitorContact?.note ? String(visitorContact.note).trim().slice(0, 450) : undefined
  };

  let handover = null;
  if (!isMongoReady()) {
    const st = loadState();
    const now = new Date().toISOString();
    if (cleanName !== conversation.visitorName || cleanContact.email || cleanContact.phone) {
      conversation.visitorName = cleanName;
      if (cleanContact.email) conversation.visitorEmail = cleanContact.email;
      if (cleanContact.phone) conversation.visitorPhone = cleanContact.phone;
      const ctIdx = st.contacts.findIndex((ct) => ct.guestId === conversation.guestId);
      if (ctIdx >= 0) {
        st.contacts[ctIdx].name = cleanName;
        if (cleanContact.email) st.contacts[ctIdx].email = cleanContact.email;
        if (cleanContact.phone) st.contacts[ctIdx].phone = cleanContact.phone;
      }
    }

    handover = st.handovers
      .filter((h) => h.conversationId === cid && ['consent_pending', 'requested', 'waiting', 'active'].includes(h.status))
      .sort((a, b) => new Date(b.createdAt || 0) - new Date(a.createdAt || 0))[0] || null;
    if (!handover) {
      handover = {
        _id: 'ho_' + Date.now() + '_' + crypto.randomBytes(3).toString('hex'),
        conversationId: cid,
        shortRef,
        createdAt: now
      };
      st.handovers.push(handover);
    }

    handover.visitorName = cleanName;
    handover.visitorContact = cleanContact;
    handover.consentMode = consentMode;
    handover.consentedAt = now;
    handover.consentRevokedAt = undefined;
    if (reason) handover.reason = String(reason).slice(0, 900);
    if (consentMode === 'declined') {
      handover.consentedMessageIds = [];
      handover.sharedHistorySnapshot = [];
      handover.summary = '';
      handover.latestMessage = '';
    }
    handover.status = 'waiting';
    handover.updatedAt = now;

    conversation.status = 'waiting';
    conversation.handoverState = 'waiting';
    conversation.consentMode = consentMode;
    conversation.consentRevokedAt = undefined;
    if (consentMode === 'declined') {
      conversation.consentedMessageIds = [];
      conversation.approvedSummary = '';
      conversation.sharedHistorySnapshot = [];
      conversation.aiSummary = '';
    }
    conversation.metadata = { ...(conversation.metadata || {}), shortRef, hasHumanHandover: true };
    const cIdx = st.conversations.findIndex((c) => c.conversationId === cid);
    if (cIdx >= 0) {
      st.conversations[cIdx] = { ...st.conversations[cIdx], ...conversation, updatedAt: now };
    }
    saveState(st);
  } else {
    if (cleanName !== conversation.visitorName || cleanContact.email || cleanContact.phone) {
      conversation.visitorName = cleanName;
      if (cleanContact.email) conversation.visitorEmail = cleanContact.email;
      if (cleanContact.phone) conversation.visitorPhone = cleanContact.phone;
      if (conversation.contactRef) {
        const contactUpdate = { name: cleanName };
        if (cleanContact.email) contactUpdate.email = cleanContact.email;
        if (cleanContact.phone) contactUpdate.phone = cleanContact.phone;
        await Contact.updateOne({ _id: conversation.contactRef }, { $set: contactUpdate });
      }
    }

    handover = await HandoverRequest.findOne({
      conversationId: cid,
      status: { $in: ['consent_pending', 'requested', 'waiting', 'active'] }
    }).sort({ createdAt: -1 });

    if (!handover) {
      handover = new HandoverRequest({
        conversationId: cid,
        conversationRef: conversation._id,
        contactRef: conversation.contactRef,
        shortRef
      });
    }

    handover.visitorName = cleanName;
    handover.visitorContact = cleanContact;
    handover.consentMode = consentMode;
    handover.consentedAt = new Date();
    handover.consentRevokedAt = undefined;
    if (reason) handover.reason = String(reason).slice(0, 900);
    if (consentMode === 'declined') {
      handover.consentedMessageIds = [];
      handover.sharedHistorySnapshot = [];
      handover.summary = '';
      handover.latestMessage = '';
    }
    handover.status = 'waiting';
    await handover.save();

    conversation.status = 'waiting';
    conversation.handoverState = 'waiting';
    conversation.consentMode = consentMode;
    conversation.consentRevokedAt = undefined;
    if (consentMode === 'declined') {
      conversation.consentedMessageIds = [];
      conversation.approvedSummary = '';
      conversation.sharedHistorySnapshot = [];
      conversation.aiSummary = '';
    }
    conversation.metadata = { ...(conversation.metadata || {}), shortRef };
    await conversation.save();
  }

  const { message: noticeMsg } = await saveMessage({
    conversationId: cid,
    senderType: 'system',
    type: 'system',
    sender: { name: 'System' },
    content:
      consentMode === 'declined'
        ? "Ganiyu has been notified that you'd like to speak directly (no AI chat history was shared). Messages you type from now on will go straight to Ganiyu."
        : "I've notified Ganiyu Usman directly with the context you approved. You can keep messaging here — Ganiyu can reply live on the website.",
    source: 'website',
    clientMessageId: `sys_handover_${handover._id}_${Date.now()}`,
    delivered: true
  });

  if (io) {
    io.to(cid).emit('new-message', noticeMsg);
    io.to(cid).emit('chat:session', {
      conversationId: cid,
      conversation: sanitizeConversation(conversation)
    });
  }

  const notificationResult = await notifyOwnerHandover({
    io,
    conversation,
    handover,
    selectedMessageIds,
    customSummary
  });

  try {
    const pushService = require('./pushService');
    const isDeclined = consentMode === 'declined';
    pushService.sendPushToUsers({
      io,
      category: 'ai_handover',
      title: `Live Handover: ${cleanName} (#${shortRef})`,
      body: isDeclined
        ? 'Visitor requested assistance. Conversation history was not shared.'
        : (handover?.summary || 'Visitor requested live human assistance.').slice(0, 200),
      url: `/pages/admin/messages?cid=${encodeURIComponent(cid)}`,
      tag: `geeooh_ho_${cid}`,
      area: 'visitor',
      visitorCid: cid
    }).catch(() => {});
  } catch (_) {}

  if (io) {
    commsPolicy.emitVisitorAuthorized(io, conversation, 'conversation-updated', sanitizeConversation(conversation), { source: 'handover_consent' });
  }

  return {
    handover,
    conversation: sanitizeConversation(conversation),
    systemMessage: noticeMsg,
    channels: notificationResult.channels
  };
}

async function withdrawHandoverConsent({ io, conversation }) {
  if (!conversation) return null;
  const cid = conversation.conversationId;
  const now = new Date();

  conversation.consentMode = 'declined';
  conversation.consentRevokedAt = now;
  conversation.consentedMessageIds = [];
  conversation.approvedSummary = '';
  conversation.sharedHistorySnapshot = [];
  conversation.aiSummary = '';

  if (!isMongoReady()) {
    const st = loadState();
    const iso = now.toISOString();
    const cIdx = st.conversations.findIndex((c) => c.conversationId === cid);
    if (cIdx >= 0) {
      st.conversations[cIdx] = { ...st.conversations[cIdx], ...conversation, consentRevokedAt: iso, updatedAt: iso };
    }
    st.handovers.forEach((h) => {
      if (h.conversationId === cid && ['consent_pending', 'requested', 'waiting', 'active'].includes(h.status)) {
        h.consentMode = 'declined';
        h.consentRevokedAt = iso;
        h.consentedMessageIds = [];
        h.sharedHistorySnapshot = [];
        h.summary = '';
        h.latestMessage = '';
      }
    });
    saveState(st);
  } else {
    await conversation.save();

    await HandoverRequest.updateMany(
      { conversationId: cid, status: { $in: ['consent_pending', 'requested', 'waiting', 'active'] } },
      {
        $set: {
          consentMode: 'declined',
          consentRevokedAt: now,
          consentedMessageIds: [],
          sharedHistorySnapshot: [],
          summary: '',
          latestMessage: ''
        }
      }
    );
  }

  const { message: sysMsg } = await saveMessage({
    conversationId: cid,
    senderType: 'system',
    type: 'system',
    sender: { name: 'System' },
    content: 'You withdrew shared AI conversation context. Prior AI messages and summaries are no longer visible in the owner inbox.',
    source: 'website',
    clientMessageId: `sys_withdraw_${cid}_${now.getTime()}`,
    delivered: true
  });

  if (io) {
    io.to(cid).emit('new-message', sysMsg);
    io.to(cid).emit('chat:session', {
      conversationId: cid,
      conversation: sanitizeConversation(conversation)
    });
    commsPolicy.emitVisitorAuthorized(io, conversation, 'conversation-updated', sanitizeConversation(conversation), { source: 'handover_withdraw' });
  }

  return { conversation: sanitizeConversation(conversation), systemMessage: sysMsg };
}

async function markConversationHumanActive({ io, conversationId, channel = 'dashboard', actor = null }) {
  let conv = null;
  let wasAlreadyHuman = false;
  if (!isMongoReady()) {
    const st = loadState();
    const iso = new Date().toISOString();
    const idx = st.conversations.findIndex((c) => c.conversationId === conversationId);
    if (idx === -1) {
      conv = {
        conversationId,
        guestId: 'guest_' + conversationId,
        channel: ['whatsapp', 'telegram', 'email'].includes(channel) ? channel : 'website',
        status: 'human_active',
        workflowStatus: 'waiting_visitor',
        handoverState: 'active',
        consentMode: 'none',
        hasHumanHandover: true,
        visitorName: 'Visitor #' + String(conversationId || '0000').slice(-4),
        unreadCount: 0,
        lastMessageText: '',
        lastMessageSender: 'admin',
        lastMessageAt: iso,
        metadata: { hasHumanHandover: true },
        createdAt: iso,
        updatedAt: iso
      };
      st.conversations.push(conv);
    } else {
      conv = st.conversations[idx];
      wasAlreadyHuman = conv.status === 'human_active';
      conv.status = 'human_active';
      conv.workflowStatus = 'waiting_visitor';
      conv.handoverState = 'active';
      conv.hasHumanHandover = true;
      conv.unreadCount = 0;
      conv.metadata = { ...(conv.metadata || {}), hasHumanHandover: true };
      conv.updatedAt = iso;
    }
    if (!conv.assignedTo && actor && (actor.email || actor.sub)) {
      conv.assignedTo = {
        id: String(actor.id || actor.uid || actor.email || actor.sub),
        name: actor.name || actor.email || actor.sub,
        email: String(actor.email || actor.sub).toLowerCase()
      };
    }
    st.handovers.forEach((h) => {
      if (h.conversationId === conversationId && ['consent_pending', 'requested', 'waiting'].includes(h.status)) {
        h.status = 'active';
        h.claimedByChannel = channel;
        h.claimedAt = iso;
      }
    });
    saveState(st);
  } else {
    conv = await Conversation.findOne({ conversationId });
    if (!conv) {
      conv = await Conversation.create({
        conversationId,
        channel: ['whatsapp', 'telegram', 'email', 'dashboard', 'contact', 'contact_form'].includes(channel) ? channel : 'website',
        status: 'human_active',
        workflowStatus: 'waiting_visitor',
        handoverState: 'active',
        hasHumanHandover: true,
        visitorName: 'Visitor #' + String(conversationId || '0000').slice(-4),
        unreadCount: 0,
        metadata: { hasHumanHandover: true },
        ...(actor && (actor.email || actor.sub)
          ? {
              assignedTo: {
                id: String(actor.id || actor.uid || actor.email || actor.sub),
                name: actor.name || actor.email || actor.sub,
                email: String(actor.email || actor.sub).toLowerCase()
              }
            }
          : {})
      });
    } else {
      wasAlreadyHuman = conv.status === 'human_active';
      conv.status = 'human_active';
      conv.workflowStatus = 'waiting_visitor';
      conv.handoverState = 'active';
      conv.hasHumanHandover = true;
      conv.unreadCount = 0;
      conv.metadata = { ...(conv.metadata || {}), hasHumanHandover: true };
      if (!conv.assignedTo?.email && actor && (actor.email || actor.sub)) {
        conv.assignedTo = {
          id: String(actor.id || actor.uid || actor.email || actor.sub),
          name: actor.name || actor.email || actor.sub,
          email: String(actor.email || actor.sub).toLowerCase()
        };
      }
      await conv.save();
    }

    await HandoverRequest.updateMany(
      { conversationId, status: { $in: ['consent_pending', 'requested', 'waiting'] } },
      { $set: { status: 'active', claimedByChannel: channel, claimedAt: new Date() } }
    );
  }

  if (!wasAlreadyHuman) {
    const { message: sysMsg } = await saveMessage({
      conversationId,
      senderType: 'system',
      type: 'system',
      sender: { name: 'System' },
      content: 'Ganiyu connected to chat.',
      source: channel,
      clientMessageId: `sys_human_${conversationId}_${Date.now()}`,
      delivered: true
    });
    if (io) {
      io.to(conversationId).emit('new-message', sysMsg);
      io.to(conversationId).emit('chat:session', {
        conversationId,
        conversation: sanitizeConversation(conv)
      });
      commsPolicy.emitVisitorAuthorized(io, conv, 'conversation-updated', sanitizeConversation(conv), { source: 'handover_human_active' });
    }
  } else if (io) {
    io.to(conversationId).emit('chat:session', {
      conversationId,
      conversation: sanitizeConversation(conv)
    });
    commsPolicy.emitVisitorAuthorized(io, conv, 'conversation-updated', sanitizeConversation(conv), { source: 'handover_human_active' });
  }

  return conv;
}

async function updateConversationHandoverState({ io, conversationId, action }) {
  if (action === 'takeover') {
    return markConversationHumanActive({ io, conversationId, channel: 'dashboard' });
  }

  let conv = null;
  let noticeText = '';

  if (!isMongoReady()) {
    const st = loadState();
    const idx = st.conversations.findIndex((c) => c.conversationId === conversationId);
    if (idx === -1) return null;
    conv = st.conversations[idx];
    const iso = new Date().toISOString();
    if (action === 'resolve') {
      conv.status = 'resolved';
      conv.handoverState = 'resolved';
      noticeText = 'This conversation has been marked as resolved.';
      st.handovers.forEach((h) => {
        if (h.conversationId === conversationId && ['consent_pending', 'requested', 'waiting', 'active'].includes(h.status)) {
          h.status = 'resolved';
          h.resolvedAt = iso;
        }
      });
    } else if (action === 'return_to_ai' || action === 'reopen') {
      conv.status = action === 'return_to_ai' ? 'returned_to_ai' : 'waiting';
      conv.handoverState = action === 'return_to_ai' ? 'none' : 'waiting';
      if (action === 'return_to_ai') {
        noticeText = 'GEEOOH Assistant (AI) is back to help with any other questions.';
        st.handovers.forEach((h) => {
          if (h.conversationId === conversationId && ['requested', 'waiting', 'active'].includes(h.status)) {
            h.status = 'returned_to_ai';
          }
        });
      }
    }
    conv.updatedAt = iso;
    saveState(st);
  } else {
    conv = await Conversation.findOne({ conversationId });
    if (!conv) return null;

    if (action === 'resolve') {
      conv.status = 'resolved';
      conv.handoverState = 'resolved';
      noticeText = 'This conversation has been marked as resolved.';
      await HandoverRequest.updateMany(
        { conversationId, status: { $in: ['consent_pending', 'requested', 'waiting', 'active'] } },
        { $set: { status: 'resolved', resolvedAt: new Date() } }
      );
    } else if (action === 'return_to_ai' || action === 'reopen') {
      conv.status = action === 'return_to_ai' ? 'returned_to_ai' : 'waiting';
      conv.handoverState = action === 'return_to_ai' ? 'none' : 'waiting';
      if (action === 'return_to_ai') {
        noticeText = 'GEEOOH Assistant (AI) is back to help with any other questions.';
        await HandoverRequest.updateMany(
          { conversationId, status: { $in: ['requested', 'waiting', 'active'] } },
          { $set: { status: 'returned_to_ai' } }
        );
      }
    }

    await conv.save();
  }

  let systemMessage = null;
  if (noticeText) {
    const saved = await saveMessage({
      conversationId,
      senderType: 'system',
      type: 'system',
      sender: { name: 'System' },
      content: noticeText,
      source: 'website',
      clientMessageId: `sys_state_${conversationId}_${action}_${Date.now()}`,
      delivered: true
    });
    systemMessage = saved.message;
  }

  if (io) {
    if (systemMessage) io.to(conversationId).emit('new-message', systemMessage);
    io.to(conversationId).emit('chat:session', {
      conversationId,
      conversation: sanitizeConversation(conv)
    });
    commsPolicy.emitVisitorAuthorized(io, conv, 'conversation-updated', sanitizeConversation(conv), { source: 'handover_state_change' });
  }

  return { conversation: sanitizeConversation(conv), systemMessage };
}

module.exports = {
  deriveShortRef,
  initiateHandover,
  submitHandoverConsent,
  withdrawHandoverConsent,
  markConversationHumanActive,
  updateConversationHandoverState
};
