const Message = require('../models/Message');
const NotificationLog = require('../models/NotificationLog');
const { isMongoReady, loadState, saveState } = require('./chatFallbackStore');
const { sendHandoverEmail } = require('./emailService');
const { sendTelegramHandoverAlert, sendTelegramVisitorFollowup } = require('./telegramService');
const { sendWhatsAppHandoverAlert, sendWhatsAppVisitorFollowup } = require('../utils/whatsapp');
const commsPolicy = require('./commsPolicyService');

function formatSenderLabel(m) {
  if (m.senderType === 'visitor' || m.type === 'visitor') {
    return m.sender?.name || 'Visitor';
  }
  if (m.senderType === 'ai' || m.source === 'ai') {
    return 'GEEOOH Assistant (AI)';
  }
  if (m.senderType === 'admin') {
    return m.sender?.name || 'Ganiyu Usman';
  }
  return 'System';
}

async function buildShareableContext({
  conversationId,
  consentMode,
  reason,
  selectedMessageIds = [],
  customSummary = ''
}) {
  if (consentMode === 'declined') {
    return {
      messages: [],
      consentedMessageIds: [],
      summary: '',
      latestMessage: '',
      textBlock: 'Privacy notice: Visitor chose notification-only handover without sharing AI chat history or summary.'
    };
  }

  const raw = isMongoReady()
    ? await Message.find({
        conversationId,
        senderType: { $ne: 'system' }
      })
        .sort({ createdAt: -1 })
        .limit(consentMode === 'full_history' ? 25 : 20)
        .lean()
    : loadState()
        .messages.filter((m) => m.conversationId === conversationId && m.senderType !== 'system')
        .sort((a, b) => new Date(b.createdAt || 0) - new Date(a.createdAt || 0))
        .slice(0, consentMode === 'full_history' ? 25 : 20);

  const ordered = raw.slice().reverse();
  const formattedAll = ordered.map((m) => ({
    id: String(m._id || m.clientMessageId || ''),
    senderLabel: formatSenderLabel(m),
    senderType: m.senderType || m.type || 'visitor',
    content: String(m.content || (m.fileName ? `[Attachment: ${m.fileName}]` : '')).slice(0, 600),
    createdAt: m.createdAt
  }));

  const visitorMsgs = ordered.filter((m) => m.senderType === 'visitor' || m.type === 'visitor');
  const latestVisitorMsg = visitorMsgs.length
    ? String(visitorMsgs[visitorMsgs.length - 1].content || '').slice(0, 800)
    : reason || '';

  if (consentMode === 'selected_or_summary' || consentMode === 'summary_plus_latest') {
    const cleanCustomSummary = String(customSummary || '').trim().slice(0, 1800);
    const idSet = new Set(
      Array.isArray(selectedMessageIds)
        ? selectedMessageIds.map((id) => String(id || '').trim()).filter(Boolean)
        : []
    );

    const selectedFormatted = idSet.size
      ? formattedAll.filter((m) => idSet.has(m.id))
      : [];

    const topics = visitorMsgs
      .slice(-4)
      .map((m) => String(m.content || '').trim())
      .filter(Boolean)
      .map((t) => (t.length > 90 ? t.slice(0, 90) + '...' : t));

    const summaryText =
      cleanCustomSummary ||
      String(reason || '').trim() ||
      (selectedFormatted.length
        ? ''
        : topics.length
          ? `Visitor inquired about: ${topics.join(' / ')}`
          : 'Visitor requested human assistance after browsing the portfolio.');

    const sharedMessages = selectedFormatted.length
      ? selectedFormatted
      : latestVisitorMsg
        ? [{ id: String(visitorMsgs[visitorMsgs.length - 1]?._id || ''), senderLabel: 'Latest Visitor Message', senderType: 'visitor', content: latestVisitorMsg }]
        : [];

    const textParts = [];
    if (summaryText) textParts.push(`Approved Summary: ${summaryText}`);
    if (sharedMessages.length) {
      textParts.push(
        'Selected Context:\n' + sharedMessages.map((m) => `[${m.senderLabel}]: ${m.content}`).join('\n')
      );
    }

    return {
      messages: sharedMessages,
      consentedMessageIds: sharedMessages.map((m) => m.id).filter(Boolean),
      summary: summaryText,
      latestMessage: sharedMessages.length ? sharedMessages[sharedMessages.length - 1].content : latestVisitorMsg,
      textBlock: textParts.filter(Boolean).join('\n\n') || 'Visitor requested direct support.'
    };
  }

  // full_history
  const transcriptText = formattedAll.length
    ? 'Conversation Transcript (Shared by visitor):\n' + formattedAll.map((m) => `[${m.senderLabel}]: ${m.content}`).join('\n')
    : 'No prior messages in thread.';

  const cleanSummary = String(customSummary || '').trim().slice(0, 1800);
  return {
    messages: formattedAll,
    consentedMessageIds: formattedAll.map((m) => m.id).filter(Boolean),
    summary: cleanSummary || latestVisitorMsg || reason || 'Full conversation shared by visitor.',
    latestMessage: latestVisitorMsg,
    textBlock: transcriptText
  };
}

async function logAndDispatch({
  conversationId,
  handoverRequestRef,
  shortRef,
  eventKey,
  channel,
  dispatcher
}) {
  try {
    if (!isMongoReady()) {
      const st = loadState();
      const existing = st.channelLogs.find((l) => l.eventKey === eventKey);
      if (existing && (existing.status === 'sent' || existing.status === 'skipped')) {
        return existing;
      }
      const res = await dispatcher();
      const doc = {
        _id: 'log_' + Date.now() + '_' + Math.random().toString(36).slice(2, 6),
        conversationId,
        handoverRequestRef,
        shortRef,
        eventKey,
        channel,
        status: res?.ok ? 'sent' : res?.skipped ? 'skipped' : 'failed',
        providerMessageId: res?.providerMessageId,
        recipient: res?.recipient,
        errorMessage: res?.error,
        metadata: { windowExpired: !!res?.windowExpired, usedTemplate: !!res?.usedTemplate },
        createdAt: new Date().toISOString()
      };
      const idx = st.channelLogs.findIndex((l) => l.eventKey === eventKey);
      if (idx >= 0) st.channelLogs[idx] = doc;
      else st.channelLogs.unshift(doc);
      saveState(st);
      return doc;
    }

    const existing = await NotificationLog.findOne({ eventKey }).lean();
    if (existing && (existing.status === 'sent' || existing.status === 'skipped')) {
      return existing;
    }

    const res = await dispatcher();
    const doc = await NotificationLog.findOneAndUpdate(
      { eventKey },
      {
        conversationId,
        handoverRequestRef,
        shortRef,
        eventKey,
        channel,
        status: res?.ok ? 'sent' : res?.skipped ? 'skipped' : 'failed',
        providerMessageId: res?.providerMessageId,
        recipient: res?.recipient,
        errorMessage: res?.error,
        metadata: { windowExpired: !!res?.windowExpired, usedTemplate: !!res?.usedTemplate }
      },
      { upsert: true, new: true }
    );
    return doc;
  } catch (err) {
    console.error(`Notification dispatch [${channel}] error:`, err.message);
    return null;
  }
}

async function notifyOwnerHandover({ io, conversation, handover, selectedMessageIds = [], customSummary = '' }) {
  const cid = conversation.conversationId;
  const shortRef = handover.shortRef;
  const baseKey = `handover_${handover._id}_${Date.now()}`;

  const shareableContext = await buildShareableContext({
    conversationId: cid,
    consentMode: handover.consentMode,
    reason: handover.reason,
    selectedMessageIds,
    customSummary
  });

  // Persist strictly what visitor approved (and zero history when declined)
  handover.summary = shareableContext.summary;
  handover.latestMessage = shareableContext.latestMessage;
  handover.consentedMessageIds = shareableContext.consentedMessageIds || [];
  handover.sharedHistorySnapshot = shareableContext.messages || [];
  if (typeof handover.save === 'function') {
    await handover.save();
  } else {
    const st = loadState();
    const hIdx = st.handovers.findIndex((h) => h._id === handover._id);
    if (hIdx >= 0) st.handovers[hIdx] = handover;
    saveState(st);
  }

  conversation.approvedSummary = shareableContext.summary || '';
  conversation.consentedMessageIds = shareableContext.consentedMessageIds || [];
  conversation.sharedHistorySnapshot = shareableContext.messages || [];
  conversation.aiSummary = handover.consentMode === 'declined' ? '' : (shareableContext.summary || '');

  // 1. Dashboard real-time alert
  const dashLog = await logAndDispatch({
    conversationId: cid,
    handoverRequestRef: handover._id,
    shortRef,
    eventKey: `${baseKey}_dashboard`,
    channel: 'dashboard',
    dispatcher: async () => {
      if (io) {
        commsPolicy.emitVisitorAuthorized(
          io,
          conversation,
          'admin-notification',
          {
            type: 'handover-requested',
            importance: 'high',
            priority: 'important',
            sound: true,
            conversationId: cid,
            shortRef,
            visitorName: handover.visitorName,
            consentMode: handover.consentMode,
            summary: shareableContext.summary,
            latestMessage: shareableContext.latestMessage,
            timestamp: new Date()
          },
          { includeStatsUpdate: false, source: 'handover_requested' }
        );
      }
      return { ok: true, recipient: 'authorized-admin-room' };
    }
  });

  // 2. Gmail SMTP email, Telegram, WhatsApp in parallel (each non-blocking & failure-isolated)
  const [emailLog, telegramLog, whatsappLog] = await Promise.all([
    logAndDispatch({
      conversationId: cid,
      handoverRequestRef: handover._id,
      shortRef,
      eventKey: `${baseKey}_email`,
      channel: 'email',
      dispatcher: () =>
        sendHandoverEmail({
          conversationId: cid,
          shortRef,
          visitorName: handover.visitorName,
          visitorContact: handover.visitorContact,
          consentMode: handover.consentMode,
          shareableContext,
          pageUrl: conversation.pageUrl,
          siteOrigin: process.env.PUBLIC_SITE_URL || process.env.APP_URL || ''
        })
    }),
    logAndDispatch({
      conversationId: cid,
      handoverRequestRef: handover._id,
      shortRef,
      eventKey: `${baseKey}_telegram`,
      channel: 'telegram',
      dispatcher: () =>
        sendTelegramHandoverAlert({
          conversationId: cid,
          shortRef,
          visitorName: handover.visitorName,
          visitorContact: handover.visitorContact,
          consentMode: handover.consentMode,
          shareableContext,
          pageUrl: conversation.pageUrl
        })
    }),
    logAndDispatch({
      conversationId: cid,
      handoverRequestRef: handover._id,
      shortRef,
      eventKey: `${baseKey}_whatsapp`,
      channel: 'whatsapp',
      dispatcher: () =>
        sendWhatsAppHandoverAlert({
          conversationId: cid,
          shortRef,
          visitorName: handover.visitorName,
          visitorContact: handover.visitorContact,
          consentMode: handover.consentMode,
          shareableContext
        })
    })
  ]);

  const channels = {
    dashboard: dashLog?.status || 'sent',
    email: emailLog?.status || 'skipped',
    telegram: telegramLog?.status || 'skipped',
    whatsapp: whatsappLog?.status || 'skipped'
  };

  conversation.ownerChannelStatus = channels;
  if (typeof conversation.save === 'function') {
    await conversation.save();
  } else {
    const st = loadState();
    const cIdx = st.conversations.findIndex((c) => c.conversationId === conversation.conversationId);
    if (cIdx >= 0) {
      st.conversations[cIdx] = {
        ...st.conversations[cIdx],
        approvedSummary: conversation.approvedSummary,
        consentedMessageIds: conversation.consentedMessageIds,
        sharedHistorySnapshot: conversation.sharedHistorySnapshot,
        aiSummary: conversation.aiSummary,
        ownerChannelStatus: channels
      };
      saveState(st);
    }
  }

  return {
    shareableContext,
    channels
  };
}

async function forwardVisitorMessageToOwnerChannels({ conversation, visitorMessage }) {
  if (!conversation || !visitorMessage) return;
  const status = conversation.status;
  if (!['requested', 'waiting', 'human_active'].includes(status)) return;
  const cid = conversation.conversationId;
  const shortRef = conversation.metadata?.shortRef || cid.slice(-5).toUpperCase();
  const baseKey = `followup_${visitorMessage._id}`;
  const content = String(visitorMessage.content || '').trim() || (visitorMessage.fileName ? `[Attachment: ${visitorMessage.fileName}]` : 'New visitor message');

  await Promise.all([
    logAndDispatch({
      conversationId: cid,
      shortRef,
      eventKey: `${baseKey}_telegram`,
      channel: 'telegram',
      dispatcher: () =>
        sendTelegramVisitorFollowup({
          shortRef,
          visitorName: conversation.visitorName,
          content
        })
    }),
    logAndDispatch({
      conversationId: cid,
      shortRef,
      eventKey: `${baseKey}_whatsapp`,
      channel: 'whatsapp',
      dispatcher: () =>
        sendWhatsAppVisitorFollowup({
          shortRef,
          visitorName: conversation.visitorName,
          content
        })
    })
  ]);
}

module.exports = {
  buildShareableContext,
  notifyOwnerHandover,
  forwardVisitorMessageToOwnerChannels
};
