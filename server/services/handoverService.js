const crypto = require('crypto');
const Conversation = require('../models/Conversation');
const Contact = require('../models/Contact');
const HandoverRequest = require('../models/HandoverRequest');
const { saveMessage, sanitizeConversation } = require('./chatService');
const { notifyOwnerHandover } = require('./notificationService');

function deriveShortRef(conversationId) {
  const hash = crypto.createHash('sha1').update(String(conversationId)).digest('hex').slice(0, 5).toUpperCase();
  return hash;
}

async function initiateHandover({ io, conversation, reason, requestedBy = 'visitor' }) {
  const cid = conversation.conversationId;
  const shortRef = conversation.metadata?.shortRef || deriveShortRef(cid);

  let handover = await HandoverRequest.findOne({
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

  let handover = await HandoverRequest.findOne({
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

  if (io) {
    io.to('admin-room').emit('conversation-updated', sanitizeConversation(conversation));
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
    io.to('admin-room').emit('conversation-updated', sanitizeConversation(conversation));
  }

  return { conversation: sanitizeConversation(conversation), systemMessage: sysMsg };
}

async function markConversationHumanActive({ io, conversationId, channel = 'dashboard' }) {
  const conv = await Conversation.findOne({ conversationId });
  if (!conv) return null;

  const wasAlreadyHuman = conv.status === 'human_active';
  conv.status = 'human_active';
  conv.handoverState = 'active';
  await conv.save();

  await HandoverRequest.updateMany(
    { conversationId, status: { $in: ['consent_pending', 'requested', 'waiting'] } },
    { $set: { status: 'active', claimedByChannel: channel, claimedAt: new Date() } }
  );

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
      io.to('admin-room').emit('conversation-updated', sanitizeConversation(conv));
    }
  } else if (io) {
    io.to(conversationId).emit('chat:session', {
      conversationId,
      conversation: sanitizeConversation(conv)
    });
    io.to('admin-room').emit('conversation-updated', sanitizeConversation(conv));
  }

  return conv;
}

async function updateConversationHandoverState({ io, conversationId, action }) {
  const conv = await Conversation.findOne({ conversationId });
  if (!conv) return null;

  let noticeText = '';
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
  } else if (action === 'takeover') {
    return markConversationHumanActive({ io, conversationId, channel: 'dashboard' });
  }

  await conv.save();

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
    io.to('admin-room').emit('conversation-updated', sanitizeConversation(conv));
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
