const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const DATA_DIR = path.resolve(__dirname, '../../data');
const CHAT_FILE = path.join(DATA_DIR, 'chat-fallback.json');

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

function writeJsonAtomic(filePath, data) {
  ensureDir();
  const payload = JSON.stringify(data, null, 2);
  const tmp = `${filePath}.${process.pid}.tmp`;
  try {
    fs.writeFileSync(tmp, payload, 'utf8');
    try {
      fs.renameSync(tmp, filePath);
    } catch (renameErr) {
      if (renameErr && ['EPERM', 'EBUSY', 'EXDEV', 'EACCES'].includes(renameErr.code)) {
        fs.writeFileSync(filePath, payload, 'utf8');
      } else {
        throw renameErr;
      }
    }
  } finally {
    try {
      if (fs.existsSync(tmp)) fs.unlinkSync(tmp);
    } catch (_) {}
  }
}

function defaultState() {
  return {
    contacts: [],
    conversations: [],
    messages: [],
    handovers: [],
    channelLogs: []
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
        channelLogs: Array.isArray(parsed.channelLogs) ? parsed.channelLogs : []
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
      (m) => m.source === 'contact' || m.senderType === 'admin' || m.source === 'whatsapp' || m.source === 'telegram'
    );
  }
  if (convDoc.metadata?.isContactForm || convDoc.isContactForm || convDoc.metadata?.hasHumanHandover) return true;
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
  if (convDoc.metadata?.isContactForm || convDoc.isContactForm) return messages;

  const cutoff = hoDoc?.consentedAt || convDoc.consentedAt || convDoc.consentRevokedAt || hoDoc?.createdAt || null;
  const cutoffTs = cutoff ? new Date(cutoff).getTime() : 0;

  if (consentMode === 'declined') {
    return messages.filter((m) => {
      if (m.senderType === 'ai' || m.source === 'ai') return false;
      if (m.senderType === 'admin' || m.senderType === 'system' || m.source === 'contact') return true;
      const t = new Date(m.createdAt || 0).getTime();
      return cutoffTs > 0 && t >= cutoffTs;
    });
  }

  if (consentMode === 'selected_or_summary' || consentMode === 'summary_plus_latest') {
    const allowedIds = new Set(
      (convDoc.consentedMessageIds || hoDoc?.consentedMessageIds || []).map((id) => String(id))
    );
    return messages.filter((m) => {
      if (m.senderType === 'admin' || m.senderType === 'system' || m.source === 'contact') return true;
      if (allowedIds.has(String(m._id)) || (m.clientMessageId && allowedIds.has(String(m.clientMessageId)))) return true;
      const t = new Date(m.createdAt || 0).getTime();
      return cutoffTs > 0 && t >= cutoffTs && m.senderType !== 'ai';
    });
  }

  return messages;
}

function sanitizeConversationSummary(c) {
  if (!c) return null;
  return {
    conversationId: c.conversationId,
    guestId: c.guestId,
    channel: c.channel || 'website',
    status: c.status || 'waiting',
    handoverState: c.handoverState || 'waiting',
    consentMode: c.consentMode || 'none',
    visitorName: c.visitorName || 'Website Visitor',
    unreadCount: c.unreadCount || 0,
    lastMessageText: c.lastMessageText || '',
    lastMessageAt: c.lastMessageAt || c.createdAt || new Date().toISOString(),
    createdAt: c.createdAt,
    updatedAt: c.updatedAt
  };
}

function getMessages() {
  const st = loadState();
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

    const threadMsgs = filterVisibleMessagesForAdmin(rawMsgs, convDoc, hoDoc);
    visibleMessages.push(...threadMsgs);
    const newestMsg = threadMsgs[0] || null;
    const unreadFromMsgs = threadMsgs.filter(
      (m) => !m.read && m.type !== 'admin' && m.senderType === 'visitor'
    ).length;
    const unreadCount = convDoc ? Math.max(convDoc.unreadCount || 0, unreadFromMsgs) : unreadFromMsgs;

    conversations.push({
      _id: cid,
      conversationId: cid,
      visitorName: resolveConversationDisplayName(cid, convDoc, threadMsgs),
      visitorEmail: convDoc?.visitorEmail || hoDoc?.visitorContact?.email || '',
      visitorPhone: convDoc?.visitorPhone || hoDoc?.visitorContact?.phone || '',
      channel: convDoc?.channel || newestMsg?.source || 'website',
      status: convDoc?.status || 'waiting',
      handoverState: convDoc?.handoverState || 'waiting',
      consentMode: convDoc?.consentMode || hoDoc?.consentMode || 'none',
      shortRef: convDoc?.metadata?.shortRef || hoDoc?.shortRef || deriveShortRef(cid),
      handoverSummary: convDoc?.consentMode === 'declined' ? '' : convDoc?.approvedSummary || hoDoc?.summary || '',
      ownerChannelStatus: convDoc?.ownerChannelStatus || {},
      pageUrl: convDoc?.pageUrl || '',
      lastMessage: newestMsg,
      unreadCount,
      totalMessages: threadMsgs.length,
      lastMessageAt: convDoc?.lastMessageAt || newestMsg?.createdAt || convDoc?.createdAt || new Date().toISOString()
    });
  }

  conversations.sort((a, b) => new Date(b.lastMessageAt) - new Date(a.lastMessageAt));
  return { count: visibleMessages.length, conversations, messages: visibleMessages };
}

function getConversations({ filter = 'all', search = '' } = {}) {
  const f = String(filter || 'all').toLowerCase();
  const q = String(search || '').trim().toLowerCase();
  const st = loadState();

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
      if (!msgsByCid[m.conversationId]) msgsByCid[m.conversationId] = [];
      msgsByCid[m.conversationId].push(m);
    });

  let items = [];
  for (const c of st.conversations) {
    const ho = latestHo[c.conversationId];
    const rawThread = msgsByCid[c.conversationId] || [];
    if (!isConversationVisibleToAdmin(c, rawThread)) continue;
    const thread = filterVisibleMessagesForAdmin(rawThread, c, ho);
    const newest = thread[0] || null;
    items.push({
      ...sanitizeConversationSummary(c),
      visitorName: resolveConversationDisplayName(c.conversationId, c, thread),
      visitorEmail: c.visitorEmail || ho?.visitorContact?.email || '',
      shortRef: c.metadata?.shortRef || ho?.shortRef || deriveShortRef(c.conversationId),
      handoverSummary: c.consentMode === 'declined' ? '' : c.approvedSummary || ho?.summary || '',
      ownerChannelStatus: c.ownerChannelStatus || {},
      lastMessageText:
        newest?.content ||
        (c.consentMode === 'declined' ? 'Notification-only handover (history withheld)' : c.lastMessageText || ''),
      totalMessages: thread.length
    });
  }

  if (f === 'unread') items = items.filter((c) => (c.unreadCount || 0) > 0);
  else if (f === 'human_needed') items = items.filter((c) => ['requested', 'waiting', 'human_active'].includes(c.status));
  else if (f === 'resolved') items = items.filter((c) => c.status === 'resolved' || c.status === 'closed');

  if (q) {
    items = items.filter((c) => {
      const textMatch =
        (c.visitorName || '').toLowerCase().includes(q) ||
        (c.visitorEmail || '').toLowerCase().includes(q) ||
        (c.shortRef || '').toLowerCase().includes(q) ||
        (c.lastMessageText || '').toLowerCase().includes(q);
      const visibleThread = filterVisibleMessagesForAdmin(msgsByCid[c.conversationId] || [], c, latestHo[c.conversationId]);
      const msgMatch = visibleThread.some((m) => (m.content || '').toLowerCase().includes(q));
      return textMatch || msgMatch;
    });
  }

  items.sort((a, b) => new Date(b.lastMessageAt) - new Date(a.lastMessageAt));
  return { count: items.length, conversations: items };
}

function getConversationDetail(cid) {
  const st = loadState();
  const conv = st.conversations.find((c) => c.conversationId === cid) || null;
  const handover = st.handovers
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

  const messages = filterVisibleMessagesForAdmin(rawMessages, conv, handover);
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
      return { message: existing, duplicate: true };
    }
  }

  const msg = {
    _id: 'msg_' + Date.now() + '_' + crypto.randomBytes(3).toString('hex'),
    conversationId: cid,
    senderType: isAdminReply ? 'admin' : 'visitor',
    type: isAdminReply ? 'admin' : 'visitor',
    sender: {
      name: isAdminReply
        ? user?.name || 'Ganiyu Usman'
        : body.sender?.name || body.name || 'Website Visitor',
      email: isAdminReply ? user?.email || 'admin@geeooh.dev' : body.sender?.email || body.email || ''
    },
    content: body.content || '',
    fileUrl: body.fileUrl || undefined,
    fileName: body.fileName || undefined,
    source: isAdminReply ? 'dashboard' : body.source || 'website',
    clientMessageId: body.clientMessageId,
    delivered: true,
    read: isAdminReply,
    readAt: isAdminReply ? now : null,
    deliveryStatus: isAdminReply ? 'read' : 'delivered',
    createdAt: now
  };
  st.messages.push(msg);

  let conv = st.conversations.find((c) => c.conversationId === cid);
  if (!conv) {
    conv = {
      conversationId: cid,
      visitorName: msg.sender.name,
      visitorEmail: msg.sender.email,
      channel: msg.source,
      status: isAdminReply ? 'human_active' : 'waiting',
      handoverState: isAdminReply ? 'human_active' : 'waiting',
      unreadCount: isAdminReply ? 0 : 1,
      metadata: {
        shortRef: deriveShortRef(cid),
        hasHumanHandover: true,
        isContactForm: msg.source === 'contact'
      },
      createdAt: now,
      updatedAt: now
    };
    st.conversations.push(conv);
  }
  conv.lastMessageText = msg.content || (msg.fileName ? `[File: ${msg.fileName}]` : '');
  conv.lastMessageAt = now;
  conv.updatedAt = now;
  if (isAdminReply) {
    conv.status = 'human_active';
    conv.handoverState = 'human_active';
    conv.unreadCount = 0;
    st.messages.forEach((m) => {
      if (m.conversationId === cid && m.senderType === 'visitor' && !m.read) {
        m.read = true;
        m.readAt = now;
      }
    });
  } else {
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

function updateConversationStatus(cid, action) {
  const st = loadState();
  const conv = st.conversations.find((c) => c.conversationId === cid);
  if (!conv) return null;
  const now = new Date().toISOString();
  let notice = '';
  if (action === 'resolve') {
    conv.status = 'resolved';
    conv.handoverState = 'resolved';
    notice = 'Conversation marked as resolved.';
  } else if (action === 'reopen') {
    conv.status = 'waiting';
    conv.handoverState = 'waiting';
    notice = 'Conversation reopened.';
  } else if (action === 'return_to_ai') {
    conv.status = 'returned_to_ai';
    conv.handoverState = 'returned_to_ai';
    notice = 'Conversation returned to GEEOOH AI Assistant.';
  } else if (action === 'takeover') {
    conv.status = 'human_active';
    conv.handoverState = 'human_active';
    notice = 'Ganiyu Usman joined the chat.';
  }
  conv.updatedAt = now;
  let sysMsg = null;
  if (notice) {
    sysMsg = {
      _id: 'sys_' + Date.now() + '_' + crypto.randomBytes(2).toString('hex'),
      conversationId: cid,
      senderType: 'system',
      type: 'system',
      content: notice,
      source: 'system',
      createdAt: now
    };
    st.messages.push(sysMsg);
  }
  saveState(st);
  return { conversation: sanitizeConversationSummary(conv), systemMessage: sysMsg };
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

function getDashboardConversationCounts() {
  const st = loadState();
  const visible = st.conversations.filter((c) => {
    const raw = st.messages.filter((m) => m.conversationId === c.conversationId);
    return isConversationVisibleToAdmin(c, raw);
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
  getMessages,
  getConversations,
  getConversationDetail,
  sendMessage,
  replyMessage,
  markAsRead,
  markAllAsRead,
  markConversationUnread,
  updateConversationStatus,
  deleteConversation,
  deleteMessage,
  getMessageStats,
  getDashboardConversationCounts
};
