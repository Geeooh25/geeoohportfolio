const fallbackStore = require('../services/chatFallbackStore');
const pushService = require('../services/pushService');
const commsPolicy = require('../services/commsPolicyService');

function hasOnlineAdminSocket(_io) {
  return false;
}

function hasOnlineVisitorInRoom(_io, _cid) {
  return false;
}

function safeRequire(modPath) {
  try {
    return require(modPath);
  } catch (_) {
    return null;
  }
}

function getMongoModels() {
  return {
    Message: safeRequire('../models/Message'),
    Conversation: safeRequire('../models/Conversation'),
    HandoverRequest: safeRequire('../models/HandoverRequest'),
    NotificationLog: safeRequire('../models/NotificationLog'),
    chatService: safeRequire('../services/chatService'),
    handoverService: safeRequire('../services/handoverService')
  };
}

function isMongoReady() {
  return fallbackStore.isMongoReady();
}

function resolveConversationDisplayName(cid, convDoc, msgs, contactDoc) {
  if (convDoc?.visitorName && convDoc.visitorName !== 'Visitor' && convDoc.visitorName !== 'Website Visitor') {
    return convDoc.visitorName;
  }
  if (contactDoc?.name && contactDoc.name !== 'Visitor' && contactDoc.name !== 'Website Visitor') {
    return contactDoc.name;
  }
  const sorted = (msgs || []).slice().sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt));
  for (const m of sorted) {
    if (m.type === 'admin' || m.senderType === 'admin' || m.senderType === 'ai' || m.senderType === 'system') continue;
    const n = m.sender?.name;
    if (n && String(n).trim() && n !== 'Visitor' && n !== 'Website Visitor') return n;
  }
  return 'Visitor #' + String(cid || '0000').slice(-4);
}

function isConversationVisibleToAdmin(convDoc, msgs = []) {
  if (!convDoc) {
    return msgs.some((m) => m.source === 'contact' || m.source === 'contact_form' || m.source === 'dashboard' || m.senderType === 'admin' || m.type === 'admin' || m.source === 'whatsapp' || m.source === 'telegram');
  }
  if (convDoc.metadata?.isContactForm || convDoc.metadata?.hasHumanHandover || convDoc.hasHumanHandover) return true;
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

function filterVisibleMessagesForAdmin(messages = [], convDoc, hoDoc) {
  if (!convDoc) return messages;
  const consentMode = convDoc.consentMode || hoDoc?.consentMode || 'none';
  if (convDoc.metadata?.isContactForm || convDoc.isContactForm || convDoc.channel === 'email' || convDoc.channel === 'contact') return messages;

  const cutoff = hoDoc?.consentedAt || convDoc.consentRevokedAt || hoDoc?.createdAt || null;
  const cutoffTs = cutoff ? new Date(cutoff).getTime() : 0;

  if (convDoc.consentRevokedAt || consentMode === 'declined') {
    return messages.filter((m) => {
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
    });
  }

  if (consentMode === 'selected_or_summary' || consentMode === 'summary_plus_latest') {
    const allowedIds = new Set(
      (convDoc.consentedMessageIds || hoDoc?.consentedMessageIds || []).map((id) => String(id))
    );
    return messages.filter((m) => {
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
    });
  }

  return messages;
}

function fallbackSanitizeConv(conv) {
  if (!conv) return null;
  return {
    conversationId: conv.conversationId,
    guestId: conv.guestId,
    channel: conv.channel,
    status: conv.status,
    workflowStatus: conv.workflowStatus || null,
    hasHumanHandover: Boolean(conv.hasHumanHandover || conv.metadata?.hasHumanHandover),
    isContactForm: Boolean(conv.isContactForm || conv.metadata?.isContactForm || conv.channel === 'email'),
    isPrivacyDeclined: Boolean(conv.consentRevokedAt || conv.consentMode === 'declined'),
    assignedTo: conv.assignedTo || null,
    handoverState: conv.handoverState,
    consentMode: conv.consentMode,
    visitorName: conv.visitorName,
    unreadCount: conv.unreadCount || 0,
    lastMessageText: conv.lastMessageText || '',
    lastMessageAt: conv.lastMessageAt,
    createdAt: conv.createdAt,
    updatedAt: conv.updatedAt
  };
}

// @desc    Get all messages + enriched conversation summaries (admin)
exports.getMessages = async (req, res) => {
  try {
    if (isMongoReady()) {
      const { Message, Conversation, HandoverRequest } = getMongoModels();
      if (Message && Conversation && HandoverRequest) {
        try {
          const [messages, convDocs, handoverDocs] = await Promise.all([
            Message.find().sort({ createdAt: -1 }).lean(),
            Conversation.find().populate('contactRef').lean(),
            HandoverRequest.find().sort({ createdAt: -1 }).lean()
          ]);

          const convByCid = {};
          convDocs.forEach((c) => {
            convByCid[c.conversationId] = c;
          });

          const latestHandoverByCid = {};
          handoverDocs.forEach((h) => {
            if (!latestHandoverByCid[h.conversationId]) {
              latestHandoverByCid[h.conversationId] = h;
            }
          });

          const msgsByCid = {};
          messages.forEach((m) => {
            const cid = m.conversationId || 'unknown';
            if (!msgsByCid[cid]) msgsByCid[cid] = [];
            msgsByCid[cid].push(m);
          });

          const allCids = Array.from(new Set([...Object.keys(convByCid), ...Object.keys(msgsByCid)]));
          const visibleMessages = [];
          const conversations = [];
          const viewerKey = fallbackStore.getAdminActorKey ? fallbackStore.getAdminActorKey(req.user) : '';

          for (const cid of allCids) {
            const rawMsgs = msgsByCid[cid] || [];
            const convDoc = convByCid[cid];
            const hoDoc = latestHandoverByCid[cid];
            if (!isConversationVisibleToAdmin(convDoc, rawMsgs)) continue;
            if (!commsPolicy.canAccessVisitorConversation(convDoc || { conversationId: cid }, req.user)) continue;

            const threadMsgs = filterVisibleMessagesForAdmin(rawMsgs, convDoc, hoDoc)
              .filter((m) => !(fallbackStore.isMessageHiddenForViewer && fallbackStore.isMessageHiddenForViewer(m, viewerKey)))
              .map((m) => (fallbackStore.sanitizeMessageForClient ? fallbackStore.sanitizeMessageForClient(m) : m));
            visibleMessages.push(...threadMsgs);
            const contactDoc = convDoc?.contactRef;
            const newestMsg = threadMsgs[0] || null;
            const unreadFromMsgs = threadMsgs.filter(
              (m) => !m.read && m.type !== 'admin' && m.senderType === 'visitor'
            ).length;
            const unreadCount = convDoc ? Math.max(convDoc.unreadCount || 0, unreadFromMsgs) : unreadFromMsgs;

            conversations.push({
              _id: cid,
              conversationId: cid,
              visitorName: resolveConversationDisplayName(cid, convDoc, threadMsgs, contactDoc),
              visitorEmail: contactDoc?.email || hoDoc?.visitorContact?.email || '',
              visitorPhone: contactDoc?.phone || contactDoc?.whatsappPhone || hoDoc?.visitorContact?.phone || '',
              channel: convDoc?.channel || newestMsg?.source || 'website',
              status: convDoc?.status || 'waiting',
              workflowStatus: convDoc?.workflowStatus || (convDoc?.status === 'resolved' ? 'resolved' : convDoc?.status === 'waiting' ? 'waiting_team' : convDoc?.status === 'human_active' ? 'waiting_visitor' : 'active'),
              handoverState: convDoc?.handoverState || 'waiting',
              consentMode: convDoc?.consentMode || hoDoc?.consentMode || 'none',
              assignedTo: convDoc?.assignedTo || null,
              shortRef: convDoc?.metadata?.shortRef || hoDoc?.shortRef || cid.slice(-5).toUpperCase(),
              handoverSummary: convDoc?.consentMode === 'declined' ? '' : convDoc?.approvedSummary || hoDoc?.summary || '',
              ownerChannelStatus: convDoc?.ownerChannelStatus || {},
              pageUrl: convDoc?.pageUrl || '',
              lastMessage: newestMsg,
              lastMessageText: fallbackStore.getPrivacySafePreview
                ? fallbackStore.getPrivacySafePreview(convDoc, newestMsg)
                : (newestMsg?.content || ''),
              unreadCount,
              totalMessages: threadMsgs.length,
              lastMessageAt:
                convDoc?.lastMessageAt || newestMsg?.createdAt || convDoc?.createdAt || new Date().toISOString()
            });
          }

          conversations.sort((a, b) => new Date(b.lastMessageAt) - new Date(a.lastMessageAt));

          return res.status(200).json({
            success: true,
            count: visibleMessages.length,
            conversations,
            messages: visibleMessages
          });
        } catch (mongoErr) {
          console.warn('[messageController] Mongo getMessages failed, falling back to JSON store:', mongoErr.message);
        }
      }
    }

    const data = fallbackStore.getMessages(req.user || null);
    return res.status(200).json({ success: true, fallback: true, ...data });
  } catch (error) {
    console.error('Get messages error:', error.message);
    return res.status(200).json({
      success: true,
      fallback: true,
      count: 0,
      conversations: [],
      messages: []
    });
  }
};

// @desc    Get filtered conversation list (admin)
exports.getConversations = async (req, res) => {
  try {
    const filter = String(req.query.filter || 'all').toLowerCase();
    const q = String(req.query.search || '').trim().toLowerCase();

    if (isMongoReady()) {
      const { Message, Conversation, HandoverRequest, chatService } = getMongoModels();
      const sanitize = chatService?.sanitizeConversation || fallbackSanitizeConv;
      if (Message && Conversation && HandoverRequest) {
        try {
          const [convDocs, handoverDocs, recentMsgs] = await Promise.all([
            Conversation.find().populate('contactRef').sort({ lastMessageAt: -1 }).lean(),
            HandoverRequest.find().sort({ createdAt: -1 }).lean(),
            Message.find().sort({ createdAt: -1 }).limit(1000).lean()
          ]);

          const latestHo = {};
          handoverDocs.forEach((h) => {
            if (!latestHo[h.conversationId]) latestHo[h.conversationId] = h;
          });

          const msgsByCid = {};
          recentMsgs.forEach((m) => {
            if (!msgsByCid[m.conversationId]) msgsByCid[m.conversationId] = [];
            msgsByCid[m.conversationId].push(m);
          });

          let items = [];
          for (const c of convDocs) {
            const ho = latestHo[c.conversationId];
            const rawThread = msgsByCid[c.conversationId] || [];
            if (!isConversationVisibleToAdmin(c, rawThread)) continue;
            if (!commsPolicy.canAccessVisitorConversation(c, req.user)) continue;
            const thread = filterVisibleMessagesForAdmin(rawThread, c, ho);
            const newest = thread[0] || null;
            items.push({
              ...sanitize(c),
              visitorName: resolveConversationDisplayName(c.conversationId, c, thread, c.contactRef),
              visitorEmail: c.contactRef?.email || ho?.visitorContact?.email || '',
              shortRef: c.metadata?.shortRef || ho?.shortRef || c.conversationId.slice(-5).toUpperCase(),
              handoverSummary: c.consentMode === 'declined' ? '' : c.approvedSummary || ho?.summary || '',
              ownerChannelStatus: c.ownerChannelStatus || {},
              lastMessageText: fallbackStore.getPrivacySafePreview
                ? fallbackStore.getPrivacySafePreview(c, newest)
                : (newest?.content ||
                  (c.consentMode === 'declined' ? 'Notification-only handover (history withheld)' : c.lastMessageText)),
              totalMessages: thread.length
            });
          }

          if (filter === 'unread') {
            items = items.filter((c) => (c.unreadCount || 0) > 0);
          } else if (filter === 'human_needed') {
            items = items.filter((c) => ['requested', 'waiting', 'human_active'].includes(c.status));
          } else if (filter === 'resolved') {
            items = items.filter((c) => c.status === 'resolved' || c.status === 'closed');
          }

          if (q) {
            items = items.filter((c) => {
              const textMatch =
                (c.visitorName || '').toLowerCase().includes(q) ||
                (c.visitorEmail || '').toLowerCase().includes(q) ||
                (c.shortRef || '').toLowerCase().includes(q) ||
                (c.lastMessageText || '').toLowerCase().includes(q);
              const visibleThread = filterVisibleMessagesForAdmin(
                msgsByCid[c.conversationId] || [],
                c,
                latestHo[c.conversationId]
              );
              const msgMatch = visibleThread.some((m) => (m.content || '').toLowerCase().includes(q));
              return textMatch || msgMatch;
            });
          }

          return res.status(200).json({
            success: true,
            count: items.length,
            conversations: items
          });
        } catch (mongoErr) {
          console.warn('[messageController] Mongo getConversations failed, falling back:', mongoErr.message);
        }
      }
    }

    const data = fallbackStore.getConversations({ filter, search: q, actor: req.user || null });
    return res.status(200).json({ success: true, fallback: true, ...data });
  } catch (error) {
    console.error('Get conversations error:', error.message);
    return res.status(200).json({ success: true, fallback: true, count: 0, conversations: [] });
  }
};

// @desc    Get single conversation detail + thread messages (admin)
exports.getConversationDetail = async (req, res) => {
  try {
    const cid = req.params.conversationId;
    const afterRaw = String(req.query.after || '').trim();
    const afterMs = afterRaw ? new Date(afterRaw).getTime() : 0;
    const applyAfterFilter = (list = []) => {
      if (!afterRaw || !Number.isFinite(afterMs) || afterMs <= 0) return list;
      return list.filter((m) => new Date(m.createdAt || 0).getTime() > afterMs);
    };
    if (isMongoReady()) {
      const { Message, Conversation, HandoverRequest, NotificationLog, chatService } = getMongoModels();
      const sanitize = chatService?.sanitizeConversation || fallbackSanitizeConv;
      if (Message && Conversation && HandoverRequest && NotificationLog) {
        try {
          const [conv, handover, rawMessages, channelLogs] = await Promise.all([
            Conversation.findOne({ conversationId: cid }).populate('contactRef').lean(),
            HandoverRequest.findOne({ conversationId: cid }).sort({ createdAt: -1 }).lean(),
            Message.find({ conversationId: cid }).sort({ createdAt: 1 }).lean(),
            NotificationLog.find({ conversationId: cid }).sort({ createdAt: -1 }).limit(12).lean()
          ]);

          if (!conv && !rawMessages.length) {
            return res.status(404).json({ success: false, message: 'Conversation not found' });
          }
          if (!isConversationVisibleToAdmin(conv, rawMessages)) {
            return res.status(403).json({
              success: false,
              message: 'This AI conversation is private and has not been shared via visitor handover consent.'
            });
          }
          if (!commsPolicy.canAccessVisitorConversation(conv || { conversationId: cid }, req.user)) {
            return res.status(403).json({
              success: false,
              message: 'You are not authorized to access this visitor conversation.'
            });
          }

          const viewerKey = fallbackStore.getAdminActorKey ? fallbackStore.getAdminActorKey(req.user) : '';
          const messages = applyAfterFilter(
            filterVisibleMessagesForAdmin(rawMessages, conv, handover)
              .filter((m) => !(fallbackStore.isMessageHiddenForViewer && fallbackStore.isMessageHiddenForViewer(m, viewerKey)))
              .map((m) => (fallbackStore.sanitizeMessageForClient ? fallbackStore.sanitizeMessageForClient(m) : m))
          );
          const safeHandover = handover
            ? {
                ...handover,
                summary: conv?.consentMode === 'declined' ? '' : conv?.approvedSummary || handover.summary || '',
                latestMessage: conv?.consentMode === 'declined' ? '' : handover.latestMessage
              }
            : null;

          return res.status(200).json({
            success: true,
            conversation: conv ? sanitize(conv) : { conversationId: cid, status: 'waiting' },
            handover: safeHandover,
            channelLogs,
            messages
          });
        } catch (mongoErr) {
          console.warn('[messageController] Mongo getConversationDetail failed, falling back:', mongoErr.message);
        }
      }
    }

    const detail = fallbackStore.getConversationDetail(cid, req.user || null);
    if (detail.status !== 200) {
      return res.status(detail.status).json({ success: false, message: detail.message });
    }
    return res.status(200).json({
      success: true,
      fallback: true,
      conversation: detail.conversation,
      handover: detail.handover,
      channelLogs: detail.channelLogs,
      messages: applyAfterFilter(detail.messages || [])
    });
  } catch (error) {
    return res.status(500).json({ success: false, message: error.message });
  }
};

// @desc    Send message / admin reply
exports.sendMessage = async (req, res) => {
  try {
    const cid = req.body.conversationId || `conv_${Date.now()}`;
    const isAdminReply = Boolean(req.user) || req.body.type === 'admin' || req.body.senderType === 'admin';
    const io = req.app.get('io');

    if (isAdminReply) {
      const existingConv = fallbackStore.getConversation ? fallbackStore.getConversation(cid) : null;
      if (existingConv && !commsPolicy.canTakeoverVisitorConversation(existingConv, req.user)) {
        return res.status(403).json({
          success: false,
          message: 'You are not authorized to reply to this visitor conversation.'
        });
      }
    }

    if (isMongoReady()) {
      const { Message, Conversation, chatService, handoverService } = getMongoModels();
      if (Message && Conversation && chatService && handoverService) {
        try {
          if (isAdminReply) {
            const mongoConv = await Conversation.findOne({ conversationId: cid }).lean();
            if (mongoConv && !commsPolicy.canTakeoverVisitorConversation(mongoConv, req.user)) {
              return res.status(403).json({
                success: false,
                message: 'You are not authorized to reply to this visitor conversation.'
              });
            }
            await handoverService.markConversationHumanActive({
              io,
              conversationId: cid,
              channel: 'dashboard',
              actor: req.user || null
            });
          }

          const { message, duplicate, conversation: savedConv } = await chatService.saveMessage({
            conversationId: cid,
            senderType: isAdminReply ? 'admin' : 'visitor',
            type: isAdminReply ? 'admin' : 'visitor',
            sender: {
              name: isAdminReply
                ? req.user?.name || 'Ganiyu Usman'
                : req.body.sender?.name || req.body.name || 'Website Visitor',
              email: isAdminReply
                ? req.user?.email || 'admin@geeooh.dev'
                : req.body.sender?.email || req.body.email
            },
            content: req.body.content || '',
            fileUrl: req.body.fileUrl || undefined,
            fileName: req.body.fileName || undefined,
            mimeType: req.body.mimeType || undefined,
            source: isAdminReply ? 'dashboard' : req.body.source || 'website',
            clientMessageId: req.body.clientMessageId,
            delivered: false
          });

          if (isAdminReply) {
            await Conversation.updateOne({ conversationId: cid }, { $set: { unreadCount: 0 } });
          }

          const conv = await Conversation.findOne({ conversationId: cid }).populate('contactRef').lean();
          if (isAdminReply) {
            try {
              if (conv?.contactRef?.verifiedChannels?.whatsapp && conv?.contactRef?.whatsappPhone && message.content) {
                const { sendWhatsAppText } = require('../utils/whatsapp');
                await sendWhatsAppText(conv.contactRef.whatsappPhone, `Ganiyu (GEEOOH): ${message.content}`);
              }
            } catch (_) {}
          }

          const isHumanVisible =
            isAdminReply ||
            message.source === 'contact' ||
            message.source === 'contact_form' ||
            (conv && ['requested', 'waiting', 'human_active', 'resolved', 'closed'].includes(conv.status));
          if (io && !duplicate) {
            io.to(cid).emit('new-message', message);
            if (isAdminReply) {
              io.to(cid).emit('admin-reply', message);
            }
            if (isHumanVisible) {
              commsPolicy.emitVisitorAuthorized(io, conv || { conversationId: cid }, 'admin-notification', {
                type: 'new-message',
                conversationId: cid,
                message,
                timestamp: new Date()
              });
            }
          }
          if (!duplicate && !isAdminReply && isHumanVisible) {
            const preview = fallbackStore.getPrivacySafePreview
              ? fallbackStore.getPrivacySafePreview(conv, message)
              : (message.content || 'New visitor message');
            pushService.sendPushToUsers({
              io,
              category: 'visitor_message',
              title: conv?.visitorName ? `Visitor: ${conv.visitorName}` : 'New Visitor Message',
              body: preview,
              url: `/pages/admin/messages?cid=${encodeURIComponent(cid)}`,
              area: 'visitor',
              visitorCid: cid
            }).catch(() => {});
          }

          const sanitizedConv = chatService.sanitizeConversation(conv) || savedConv || fallbackSanitizeConv(conv);
          return res.status(duplicate ? 200 : 201).json({ success: true, duplicate, message, conversation: sanitizedConv });
        } catch (mongoErr) {
          console.warn('[messageController] Mongo sendMessage failed, falling back:', mongoErr.message);
        }
      }
    }

    const { message, duplicate, conv } = fallbackStore.sendMessage(
      { ...(req.body || {}), delivered: false },
      req.user || null
    );
    if (io && !duplicate) {
      io.to(message.conversationId).emit('new-message', message);
      if (isAdminReply) io.to(message.conversationId).emit('admin-reply', message);
      commsPolicy.emitVisitorAuthorized(io, conv, 'admin-notification', {
        type: 'new-message',
        conversationId: message.conversationId,
        message,
        timestamp: new Date()
      });
    }
    if (!duplicate && !isAdminReply) {
      const preview = fallbackStore.getPrivacySafePreview
        ? fallbackStore.getPrivacySafePreview(conv, message)
        : (message.content || 'New visitor message');
      pushService.sendPushToUsers({
        io,
        category: 'visitor_message',
        title: conv?.visitorName ? `Visitor: ${conv.visitorName}` : 'New Visitor Message',
        body: preview,
        url: `/pages/admin/messages?cid=${encodeURIComponent(message.conversationId)}`,
        area: 'visitor',
        visitorCid: message.conversationId
      }).catch(() => {});
    }
    return res.status(duplicate ? 200 : 201).json({
      success: true,
      fallback: true,
      duplicate,
      message,
      conversation: fallbackStore.sanitizeConversationSummary ? fallbackStore.sanitizeConversationSummary(conv) : fallbackSanitizeConv(conv)
    });
  } catch (error) {
    console.error('Send message error:', error.message);
    return res.status(500).json({ success: false, message: error.message });
  }
};

// @desc    Reply to message (admin)
exports.replyMessage = async (req, res) => {
  try {
    const { replyContent } = req.body;
    const io = req.app.get('io');

    if (isMongoReady()) {
      const { Message } = getMongoModels();
      if (Message) {
        try {
          const message = await Message.findByIdAndUpdate(
            req.params.id,
            { replied: true, repliedAt: new Date(), replyContent },
            { new: true }
          );
          if (!message) {
            return res.status(404).json({ success: false, message: 'Message not found' });
          }
          if (io) {
            io.to(message.conversationId).emit('admin-reply', { message, replyContent });
          }
          return res.status(200).json({ success: true, message });
        } catch (mongoErr) {
          console.warn('[messageController] Mongo replyMessage failed, falling back:', mongoErr.message);
        }
      }
    }

    const message = fallbackStore.replyMessage(req.params.id, replyContent);
    if (!message) return res.status(404).json({ success: false, message: 'Message not found' });
    if (io) io.to(message.conversationId).emit('admin-reply', { message, replyContent });
    return res.status(200).json({ success: true, fallback: true, message });
  } catch (error) {
    return res.status(500).json({ success: false, message: error.message });
  }
};

// @desc    Mark message as read
exports.markAsRead = async (req, res) => {
  try {
    const existingConv = fallbackStore.getConversation ? fallbackStore.getConversationByMessageId?.(req.params.id) : null;
    if (existingConv && !commsPolicy.canAccessVisitorConversation(existingConv, req.user)) {
      return res.status(403).json({ success: false, message: 'Access denied.' });
    }
    if (isMongoReady()) {
      const { Message, Conversation } = getMongoModels();
      if (Message && Conversation) {
        try {
          const existing = await Message.findById(req.params.id).lean();
          if (!existing) return res.status(404).json({ success: false, message: 'Message not found' });
          const conv = await Conversation.findOne({ conversationId: existing.conversationId }).lean();
          if (conv && !commsPolicy.canAccessVisitorConversation(conv, req.user)) {
            return res.status(403).json({ success: false, message: 'Access denied.' });
          }
          const message = await Message.findByIdAndUpdate(
            req.params.id,
            { read: true, delivered: true, readAt: new Date(), deliveryStatus: 'read' },
            { new: true }
          );
          return res.status(200).json({ success: true, message });
        } catch (mongoErr) {
          console.warn('[messageController] Mongo markAsRead failed, falling back:', mongoErr.message);
        }
      }
    }
    const message = fallbackStore.markAsRead(req.params.id);
    if (!message) return res.status(404).json({ success: false, message: 'Message not found' });
    return res.status(200).json({ success: true, fallback: true, message });
  } catch (error) {
    return res.status(500).json({ success: false, message: error.message });
  }
};

// @desc    Mark all messages in conversation (or globally) as read
exports.markAllAsRead = async (req, res) => {
  try {
    const cid = req.params.conversationId;
    const messageIds = Array.isArray(req.body?.messageIds) ? req.body.messageIds : null;
    const io = req.app.get('io');

    if (cid) {
      const fbConv = fallbackStore.getConversation(cid);
      if (fbConv && !commsPolicy.canAccessVisitorConversation(fbConv, req.user)) {
        return res.status(403).json({ success: false, message: 'You are not authorized to access this conversation.' });
      }
    }

    if (isMongoReady()) {
      const { Message, Conversation } = getMongoModels();
      if (Message && Conversation) {
        try {
          if (cid) {
            const conv = await Conversation.findOne({ conversationId: cid }).lean();
            if (conv && !commsPolicy.canAccessVisitorConversation(conv, req.user)) {
              return res.status(403).json({ success: false, message: 'Access denied.' });
            }
            const query = { conversationId: cid, read: false, senderType: { $ne: 'admin' } };
            if (messageIds && messageIds.length) {
              query.$or = [{ _id: { $in: messageIds } }, { clientMessageId: { $in: messageIds } }];
            }
            const targets = await Message.find(query).select('_id').lean();
            const targetIds = targets.map((m) => String(m._id));
            const readAt = new Date();
            if (targetIds.length) {
              await Message.updateMany({ _id: { $in: targetIds } }, { read: true, delivered: true, readAt, deliveryStatus: 'read' });
            }
            const remainingUnread = await Message.countDocuments({ conversationId: cid, read: false, senderType: 'visitor' });
            await Conversation.updateOne({ conversationId: cid }, { $set: { unreadCount: remainingUnread } });
            if (io && targetIds.length) {
              io.to(cid).emit('message-status', { status: 'read', conversationId: cid, messageIds: targetIds, readAt: readAt.toISOString() });
              commsPolicy.emitVisitorAuthorized(io, conv || { conversationId: cid }, 'messages-read', { conversationId: cid, messageIds: targetIds, readAt: readAt.toISOString() });
            }
            return res.status(200).json({ success: true, message: 'Messages marked as read', updatedIds: targetIds });
          } else if (commsPolicy.isOwnerActor(req.user)) {
            await Message.updateMany({ read: false }, { read: true, delivered: true, readAt: new Date(), deliveryStatus: 'read' });
            await Conversation.updateMany({}, { $set: { unreadCount: 0 } });
            return res.status(200).json({ success: true, message: 'Messages marked as read' });
          }
          return res.status(403).json({ success: false, message: 'Only Owner can mark all conversations read.' });
        } catch (mongoErr) {
          console.warn('[messageController] Mongo markAllAsRead failed, falling back:', mongoErr.message);
        }
      }
    }

    if (cid) {
      const conv = fallbackStore.getConversation(cid);
      const out = fallbackStore.markMessagesReadBySide
        ? fallbackStore.markMessagesReadBySide(cid, 'admin', messageIds)
        : { changed: true, updatedIds: [], readAt: new Date().toISOString() };
      if (io && (out.changed || (out.updatedIds && out.updatedIds.length))) {
        const readPayload = { status: 'read', conversationId: cid, messageIds: out.updatedIds || [], readAt: out.readAt };
        io.to(cid).emit('message-status', readPayload);
        commsPolicy.emitVisitorAuthorized(io, conv || { conversationId: cid }, 'messages-read', {
          conversationId: cid,
          messageIds: out.updatedIds || [],
          readAt: out.readAt
        });
      }
      return res.status(200).json({ success: true, fallback: true, message: 'Messages marked as read', updatedIds: out.updatedIds || [] });
    }
    if (!commsPolicy.isOwnerActor(req.user)) {
      return res.status(403).json({ success: false, message: 'Only Owner can mark all conversations read.' });
    }
    fallbackStore.markAllAsRead(cid);
    return res.status(200).json({ success: true, fallback: true, message: 'Messages marked as read' });
  } catch (error) {
    return res.status(500).json({ success: false, message: error.message });
  }
};

// @desc    Mark conversation unread (persisted)
exports.markConversationUnread = async (req, res) => {
  try {
    const cid = req.params.conversationId;
    const fbConv = fallbackStore.getConversation(cid);
    if (fbConv && !commsPolicy.canAccessVisitorConversation(fbConv, req.user)) {
      return res.status(403).json({ success: false, message: 'Access denied.' });
    }
    if (isMongoReady()) {
      const { Message, Conversation } = getMongoModels();
      if (Message && Conversation) {
        try {
          const conv = await Conversation.findOne({ conversationId: cid }).lean();
          if (conv && !commsPolicy.canAccessVisitorConversation(conv, req.user)) {
            return res.status(403).json({ success: false, message: 'Access denied.' });
          }
          await Conversation.updateOne({ conversationId: cid }, { $set: { unreadCount: 1 } });
          const latestVisitor = await Message.findOne({ conversationId: cid, senderType: 'visitor' }).sort({ createdAt: -1 });
          if (latestVisitor) {
            latestVisitor.read = false;
            await latestVisitor.save();
          }
          return res.status(200).json({ success: true, conversationId: cid, unreadCount: 1 });
        } catch (mongoErr) {
          console.warn('[messageController] Mongo markConversationUnread failed, falling back:', mongoErr.message);
        }
      }
    }

    fallbackStore.markConversationUnread(cid);
    return res.status(200).json({ success: true, fallback: true, conversationId: cid, unreadCount: 1 });
  } catch (error) {
    return res.status(500).json({ success: false, message: error.message });
  }
};

// @desc    Update conversation handover / resolution status (resolve | reopen | return_to_ai | takeover | waiting_team | waiting_visitor | active)
exports.updateConversationStatus = async (req, res) => {
  try {
    const cid = req.params.conversationId;
    const action = req.body.action;
    if (!['resolve', 'reopen', 'return_to_ai', 'takeover', 'waiting_team', 'waiting_visitor', 'active'].includes(action)) {
      return res.status(400).json({ success: false, message: 'Invalid status action' });
    }

    const fbConv = fallbackStore.getConversation ? fallbackStore.getConversation(cid) : null;
    if (fbConv) {
      const allowed = action === 'takeover'
        ? commsPolicy.canTakeoverVisitorConversation(fbConv, req.user)
        : commsPolicy.canAccessVisitorConversation(fbConv, req.user);
      if (!allowed) {
        return res.status(403).json({ success: false, message: 'You are not authorized for this conversation action.' });
      }
    }

    const io = req.app.get('io');
    if (isMongoReady()) {
      const { handoverService, chatService, Conversation } = getMongoModels();
      const sanitize = chatService?.sanitizeConversation || fallbackSanitizeConv;
      if (['waiting_team', 'waiting_visitor', 'active'].includes(action) && Conversation) {
        try {
          const existing = await Conversation.findOne({ conversationId: cid }).lean();
          if (!existing) return res.status(404).json({ success: false, message: 'Conversation not found' });
          if (!commsPolicy.canAccessVisitorConversation(existing, req.user)) {
            return res.status(403).json({ success: false, message: 'Access denied.' });
          }
          const nextStatus = action === 'waiting_team' ? 'waiting' : 'human_active';
          const conv = await Conversation.findOneAndUpdate(
            { conversationId: cid },
            { $set: { status: nextStatus, workflowStatus: action, handoverState: nextStatus === 'waiting' ? 'waiting' : 'active' } },
            { new: true }
          );
          if (!conv) return res.status(404).json({ success: false, message: 'Conversation not found' });
          const clean = sanitize(conv);
          if (io) {
            commsPolicy.emitVisitorAuthorized(io, clean, 'conversation-updated', clean, { source: 'conversation_status' });
          }
          return res.status(200).json({ success: true, conversation: clean, systemMessage: null });
        } catch (mongoErr) {
          console.warn('[messageController] Mongo workflowStatus update failed, falling back:', mongoErr.message);
        }
      } else if (handoverService) {
        try {
          const existing = await Conversation?.findOne({ conversationId: cid }).lean();
          if (existing) {
            const allowed = action === 'takeover'
              ? commsPolicy.canTakeoverVisitorConversation(existing, req.user)
              : commsPolicy.canAccessVisitorConversation(existing, req.user);
            if (!allowed) {
              return res.status(403).json({ success: false, message: 'You are not authorized for this conversation action.' });
            }
          }
          const result = await handoverService.updateConversationHandoverState({ io, conversationId: cid, action });
          if (!result) {
            return res.status(404).json({ success: false, message: 'Conversation not found' });
          }

          return res.status(200).json({
            success: true,
            conversation: result.conversation || sanitize(result),
            systemMessage: result.systemMessage || null
          });
        } catch (mongoErr) {
          console.warn('[messageController] Mongo updateConversationStatus failed, falling back:', mongoErr.message);
        }
      }
    }

    const result = fallbackStore.updateConversationStatus(cid, action, req.user || null);
    if (!result) return res.status(404).json({ success: false, message: 'Conversation not found' });
    if (io) {
      if (result.systemMessage) io.to(cid).emit('new-message', result.systemMessage);
      io.to(cid).emit('chat:session', { conversationId: cid, conversation: result.conversation });
      commsPolicy.emitVisitorAuthorized(io, result.conversation, 'conversation-updated', result.conversation, { source: 'conversation_status' });
    }
    return res.status(200).json({ success: true, fallback: true, ...result });
  } catch (error) {
    return res.status(500).json({ success: false, message: error.message });
  }
};

// @desc    Assign or unassign a visitor conversation to an authorised team member
exports.assignConversation = async (req, res) => {
  try {
    const cid = req.params.conversationId;
    const teamChatService = safeRequire('../services/teamChatService');
    const commsNotificationService = safeRequire('../services/commsNotificationService');
    const adminAuthService = safeRequire('../services/adminAuthService');
    const existingConv = fallbackStore.getConversation ? fallbackStore.getConversation(cid) : null;
    if (!commsPolicy.canAssignVisitorConversation(existingConv, req.user)) {
      return res.status(403).json({
        success: false,
        message: 'Only the Portfolio Owner or an explicitly authorized responder can assign conversations.'
      });
    }

    const assigneeEmail = String(req.body?.assigneeEmail || '').trim().toLowerCase();
    let assignee = null;

    if (assigneeEmail) {
      const member = teamChatService?.findMemberByEmail ? teamChatService.findMemberByEmail(assigneeEmail) : null;
      if (!member) {
        return res.status(404).json({ success: false, message: 'Selected responder was not found or is inactive.' });
      }
      assignee = { id: member.id, name: member.name, email: member.email };
    }

    const io = req.app.get('io');
    let updated = null;
    let previousAssigneeEmail = commsPolicy.getConversationAssigneeEmail(existingConv);

    if (isMongoReady()) {
      const { Conversation, chatService } = getMongoModels();
      const sanitize = chatService?.sanitizeConversation || fallbackSanitizeConv;
      if (Conversation) {
        try {
          const prevDoc = await Conversation.findOne({ conversationId: cid }).lean();
          if (!prevDoc) return res.status(404).json({ success: false, message: 'Conversation not found.' });
          previousAssigneeEmail = commsPolicy.getConversationAssigneeEmail(prevDoc);
          const doc = await Conversation.findOneAndUpdate(
            { conversationId: cid },
            { $set: { assignedTo: assignee } },
            { new: true }
          );
          updated = sanitize(doc);
        } catch (mongoErr) {
          console.warn('[messageController] Mongo assignConversation failed, falling back:', mongoErr.message);
        }
      }
    }

    if (!updated) {
      updated = fallbackStore.assignConversation(cid, assignee);
      if (!updated) {
        return res.status(404).json({ success: false, message: 'Conversation not found.' });
      }
      previousAssigneeEmail = updated.__previousAssigneeEmail || previousAssigneeEmail || '';
    }

    if (io) {
      if (previousAssigneeEmail && previousAssigneeEmail !== assigneeEmail) {
        const prevAcct = adminAuthService?.findAccountByEmail ? adminAuthService.findAccountByEmail(previousAssigneeEmail) : { email: previousAssigneeEmail, role: 'editor', isOwner: false };
        if (!commsPolicy.canAccessVisitorConversation(updated, prevAcct)) {
          io.to('user:' + previousAssigneeEmail).emit('conversation-revoked', {
            conversationId: cid,
            reason: assignee ? 'reassigned' : 'unassigned'
          });
          io.to('user:' + previousAssigneeEmail).emit('admin:stats-updated', { source: 'conversation_revoked', updatedAt: new Date().toISOString() });
        }
      }
      commsPolicy.emitVisitorAuthorized(io, updated, 'conversation-updated', updated, { source: 'conversation_assign' });
    }
    try {
      if (commsNotificationService) {
        commsNotificationService.createNotification({
          category: 'admin_event',
          severity: 'info',
          title: assignee ? `Conversation assigned to ${assignee.name}` : 'Conversation unassigned',
          message: assignee
            ? `${req.user?.name || req.user?.email || 'Admin'} assigned visitor conversation ${updated.shortRef || cid} to ${assignee.name}.`
            : `${req.user?.name || req.user?.email || 'Admin'} cleared the assignee on ${updated.shortRef || cid}.`,
          conversationId: cid,
          shortRef: updated.shortRef || null,
          sourceModule: 'visitor_inbox',
          actorEmail: req.user?.email || ''
        });
      }
    } catch (_) {}

    return res.status(200).json({ success: true, conversation: updated });
  } catch (error) {
    return res.status(500).json({ success: false, message: error.message });
  }
};

// @desc    Delete entire conversation and associated records
exports.deleteConversation = async (req, res) => {
  try {
    const cid = req.params.conversationId;
    if (!commsPolicy.isOwnerActor(req.user)) {
      return res.status(403).json({ success: false, message: 'Only the primary Portfolio Owner can delete conversations.' });
    }
    const io = req.app.get('io');

    if (isMongoReady()) {
      const { Message, Conversation, HandoverRequest, NotificationLog } = getMongoModels();
      if (Message && Conversation && HandoverRequest && NotificationLog) {
        try {
          const [msgResult] = await Promise.all([
            Message.deleteMany({ conversationId: cid }),
            HandoverRequest.deleteMany({ conversationId: cid }),
            NotificationLog.deleteMany({ conversationId: cid }),
            Conversation.deleteOne({ conversationId: cid })
          ]);

          if (io) {
            io.to('admin-room').emit('conversation-deleted', { conversationId: cid });
          }

          return res.status(200).json({
            success: true,
            conversationId: cid,
            deletedMessages: msgResult.deletedCount || 0
          });
        } catch (mongoErr) {
          console.warn('[messageController] Mongo deleteConversation failed, falling back:', mongoErr.message);
        }
      }
    }

    const deletedMessages = fallbackStore.deleteConversation(cid);
    if (io) io.to('admin-room').emit('conversation-deleted', { conversationId: cid });
    return res.status(200).json({
      success: true,
      fallback: true,
      conversationId: cid,
      deletedMessages
    });
  } catch (error) {
    return res.status(500).json({ success: false, message: error.message });
  }
};

// @desc    Edit single message within 15m (original sender only)
exports.editMessage = async (req, res) => {
  try {
    const messageId = req.params.id;
    const io = req.app.get('io');
    const out = fallbackStore.editChatMessage(
      { messageId, content: req.body?.content },
      { isAdmin: true, actor: req.user }
    );
    if (out.status >= 400) {
      return res.status(out.status).json({ success: false, message: out.message });
    }
    if (io && out.conversation) {
      const payload = {
        conversationId: out.conversation.conversationId,
        message: out.message,
        conversation: out.conversation
      };
      io.to(out.conversation.conversationId).emit('message-updated', payload);
      commsPolicy.emitVisitorAuthorized(io, out.conversation, 'message-updated', payload, { source: 'message_edited' });
    }
    return res.status(200).json({ success: true, message: out.message, conversation: out.conversation });
  } catch (error) {
    return res.status(500).json({ success: false, message: error.message });
  }
};

// @desc    Delete single message (mode=me | everyone)
exports.deleteMessage = async (req, res) => {
  try {
    const mode = String(req.query?.mode || req.body?.mode || '').trim().toLowerCase();
    const io = req.app.get('io');
    if (mode === 'me' || mode === 'everyone') {
      const out = fallbackStore.deleteChatMessage(
        { messageId: req.params.id, mode },
        { isAdmin: true, actor: req.user }
      );
      if (out.status >= 400) {
        return res.status(out.status).json({ success: false, message: out.message });
      }
      if (out.mode === 'everyone' && io && out.conversation) {
        const payload = {
          conversationId: out.conversation.conversationId,
          messageId: out.messageId || req.params.id,
          mode: 'everyone',
          message: out.message,
          conversation: out.conversation
        };
        io.to(out.conversation.conversationId).emit('message-deleted', payload);
        commsPolicy.emitVisitorAuthorized(io, out.conversation, 'message-deleted', payload, { source: 'message_deleted' });
      }
      return res.status(200).json({
        success: true,
        mode: out.mode,
        messageId: out.messageId,
        message: out.message || null,
        conversation: out.conversation || null
      });
    }

    if (!commsPolicy.isOwnerActor(req.user)) {
      return res.status(403).json({ success: false, message: 'Only the primary Portfolio Owner can permanently purge messages without delete mode.' });
    }

    if (isMongoReady()) {
      const { Message } = getMongoModels();
      if (Message) {
        try {
          const message = await Message.findByIdAndDelete(req.params.id);
          if (!message) {
            return res.status(404).json({ success: false, message: 'Message not found' });
          }
          return res.status(200).json({ success: true, message: 'Message deleted' });
        } catch (mongoErr) {
          console.warn('[messageController] Mongo deleteMessage failed, falling back:', mongoErr.message);
        }
      }
    }

    const removed = fallbackStore.deleteMessage(req.params.id);
    if (!removed) return res.status(404).json({ success: false, message: 'Message not found' });
    return res.status(200).json({ success: true, fallback: true, message: 'Message deleted' });
  } catch (error) {
    return res.status(500).json({ success: false, message: error.message });
  }
};

// @desc    Get message statistics
exports.getMessageStats = async (_req, res) => {
  try {
    if (isMongoReady()) {
      const { Message } = getMongoModels();
      if (Message) {
        try {
          const stats = await Message.aggregate([
            {
              $group: {
                _id: null,
                totalMessages: { $sum: 1 },
                unreadMessages: { $sum: { $cond: [{ $eq: ['$read', false] }, 1, 0] } },
                repliedMessages: { $sum: { $cond: [{ $eq: ['$replied', true] }, 1, 0] } },
                totalConversations: { $addToSet: '$conversationId' }
              }
            },
            {
              $project: {
                _id: 0,
                totalMessages: 1,
                unreadMessages: 1,
                repliedMessages: 1,
                totalConversations: { $size: '$totalConversations' }
              }
            }
          ]);

          const last7Days = await Message.aggregate([
            { $match: { createdAt: { $gte: new Date(Date.now() - 7 * 24 * 60 * 60 * 1000) } } },
            { $group: { _id: { $dateToString: { format: '%Y-%m-%d', date: '$createdAt' } }, count: { $sum: 1 } } },
            { $sort: { _id: 1 } }
          ]);

          return res.status(200).json({
            success: true,
            stats: stats[0] || {
              totalMessages: 0,
              unreadMessages: 0,
              repliedMessages: 0,
              totalConversations: 0
            },
            last7Days
          });
        } catch (mongoErr) {
          console.warn('[messageController] Mongo getMessageStats failed, falling back:', mongoErr.message);
        }
      }
    }

    const data = fallbackStore.getMessageStats();
    return res.status(200).json({ success: true, fallback: true, ...data });
  } catch (error) {
    console.error('Get message stats error:', error.message);
    return res.status(200).json({
      success: true,
      fallback: true,
      stats: { totalMessages: 0, unreadMessages: 0, repliedMessages: 0, totalConversations: 0 },
      last7Days: []
    });
  }
};
