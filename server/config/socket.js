let Message = null;
let Conversation = null;
try {
  Message = require('../models/Message');
  Conversation = require('../models/Conversation');
} catch (_) {}
const chatFallbackStore = require('../services/chatFallbackStore');
const { isMongoReady } = chatFallbackStore;
const {
  verifyGuestAccess,
  saveMessage,
  sanitizeConversation
} = require('../services/chatService');
const { handleVisitorAiTurn } = require('../services/chatOrchestrator');
const { isAllowedCorsOrigin, extractAdminFromRequest, findAccountByEmail } = require('../services/adminAuthService');
const securityStore = require('../services/authSecurityStore');
const monitoringService = require('../services/monitoringService');

const setupSocket = (server, options = {}) => {
  if (server && server.__geeoohIo && server.__geeoohIo.engine) {
    monitoringService.setIo(server.__geeoohIo);
    if (options?.app && typeof options.app.set === 'function') {
      options.app.set('io', server.__geeoohIo);
    }
    return server.__geeoohIo;
  }

  const io = require('socket.io')(server, {
    transports: ['polling', 'websocket'],
    allowUpgrades: true,
    pingTimeout: 25000,
    pingInterval: 10000,
    cors: (req, callback) => {
      const origin = req?.headers?.origin;
      if (!origin) {
        return callback(null, { origin: false, methods: ['GET', 'POST'], credentials: true });
      }
      const allowed = Boolean(isAllowedCorsOrigin(origin, req));
      return callback(null, {
        origin: allowed ? origin : false,
        methods: ['GET', 'POST'],
        credentials: true
      });
    }
  });

  if (server) {
    server.__geeoohIo = io;
  }
  monitoringService.setIo(io);
  if (options?.app && typeof options.app.set === 'function') {
    options.app.set('io', io);
  }

  const onlineVisitors = new Map(); // conversationId -> Set<socketId>
  const adminOnline = new Set();

  function addVisitorSocket(cid, sid) {
    if (!onlineVisitors.has(cid)) onlineVisitors.set(cid, new Set());
    onlineVisitors.get(cid).add(sid);
  }

  function removeVisitorSocket(sid) {
    for (const [cid, sockets] of onlineVisitors.entries()) {
      if (sockets.has(sid)) {
        sockets.delete(sid);
        if (sockets.size === 0) {
          onlineVisitors.delete(cid);
          io.to('admin-room').emit('user-offline', { conversationId: cid });
        }
        break;
      }
    }
  }

  function resolveAdminAuth(socket) {
    return extractAdminFromRequest({ headers: socket.handshake?.headers || {} });
  }

  function disconnectExpiredAdminSocket(socket, reason = 'expired', message = 'Your workspace session or temporary access has expired.') {
    if (!socket) return;
    try {
      socket.emit('admin-session-expired', { reason, message });
    } catch (_) {}
    try { socket.leave('admin-room'); } catch (_) {}
    adminOnline.delete(socket.id);
    if (socket.data) {
      socket.data.isAdmin = false;
      socket.data.adminRole = null;
    }
    setTimeout(() => {
      try { socket.disconnect(true); } catch (_) {}
    }, 120);
  }

  const adminExpirySweepTimer = setInterval(() => {
    try {
      for (const sock of io.sockets.sockets.values()) {
        if (!sock?.data?.isAdmin) continue;
        const email = String(sock.data.adminEmail || '').trim().toLowerCase();
        const sid = sock.data.adminSid || null;
        const liveAccount = email ? findAccountByEmail(email) : null;
        const liveSession = sid ? securityStore.getValidSession(sid) : true;
        if (!liveAccount || !liveSession) {
          disconnectExpiredAdminSocket(sock, 'expired', 'Your workspace session or temporary access has expired.');
        }
      }
    } catch (_) {}
  }, 10000);
  if (typeof adminExpirySweepTimer.unref === 'function') {
    adminExpirySweepTimer.unref();
  }

  io.on('connection', (socket) => {
    socket.data.verifiedConversations = new Set();
    const initialAuth = resolveAdminAuth(socket);
    socket.data.isAdmin = Boolean(initialAuth);
    socket.data.adminRole = initialAuth?.role || null;
    socket.data.adminEmail = initialAuth?.user?.sub || null;
    socket.data.adminName = initialAuth?.user?.name || 'Ganiyu Usman';
    socket.data.adminSid = initialAuth?.sid || null;

    // ── Admin explicit room join ─────────────────────────────────────
    socket.on('join-admin', () => {
      const wasAdmin = Boolean(socket.data.isAdmin);
      const auth = resolveAdminAuth(socket);
      if (!auth) {
        if (wasAdmin) {
          disconnectExpiredAdminSocket(socket, 'expired');
          return;
        }
        socket.emit('chat:error', {
          code: 'UNAUTHORIZED_ADMIN',
          message: 'Admin authentication required.'
        });
        return;
      }
      socket.data.isAdmin = true;
      socket.data.adminRole = auth.role || 'viewer';
      socket.data.adminEmail = auth.user?.sub || socket.data.adminEmail;
      socket.data.adminName = auth.user?.name || socket.data.adminName || 'Ganiyu Usman';
      socket.data.adminSid = auth.sid || socket.data.adminSid;
      adminOnline.add(socket.id);
      socket.join('admin-room');
    });

    // ── Visitor / Admin join ─────────────────────────────────────────
    socket.on('user-join', async (userData = {}) => {
      try {
        if (userData.role === 'admin') {
          const wasAdmin = Boolean(socket.data.isAdmin);
          const auth = resolveAdminAuth(socket);
          if (!auth) {
            if (wasAdmin) {
              disconnectExpiredAdminSocket(socket, 'expired');
              return;
            }
            socket.emit('chat:error', {
              code: 'UNAUTHORIZED_ADMIN',
              message: 'Admin authentication required.'
            });
            return;
          }
          socket.data.isAdmin = true;
          socket.data.adminRole = auth.role || 'viewer';
          socket.data.adminEmail = auth.user?.sub || socket.data.adminEmail;
          socket.data.adminName = auth.user?.name || socket.data.adminName || 'Ganiyu Usman';
          socket.data.adminSid = auth.sid || socket.data.adminSid;
          adminOnline.add(socket.id);
          socket.join('admin-room');
          return;
        }

        const cid = userData.conversationId;
        if (!cid) return;

        const access = await verifyGuestAccess({
          conversationId: cid,
          guestToken: userData.guestToken
        });
        if (!access.ok) {
          socket.emit('chat:error', {
            code: 'UNAUTHORIZED_SESSION',
            message: access.error || 'Session verification failed'
          });
          return;
        }

        socket.data.verifiedConversations.add(cid);
        addVisitorSocket(cid, socket.id);
        socket.join(cid);

        socket.emit('chat:session', {
          conversationId: cid,
          conversation: sanitizeConversation(access.conversation)
        });

        const convStatus = access.conversation?.status;
        if (['requested', 'waiting', 'human_active'].includes(convStatus)) {
          io.to('admin-room').emit('user-online', {
            conversationId: cid,
            name: userData.name || access.conversation.visitorName || 'Website Visitor'
          });
        }

        if (isMongoReady()) {
          Message.updateMany(
            { conversationId: cid, senderType: { $in: ['admin', 'ai'] }, delivered: false },
            { delivered: true, deliveryStatus: 'delivered' }
          )
            .then(() => io.to('admin-room').emit('messages-delivered', { conversationId: cid }))
            .catch(() => {});
        }
      } catch (err) {
        console.error('user-join error:', err.message);
      }
    });

    async function handleAdminReply(data = {}, callback) {
      const ack = typeof callback === 'function' ? callback : () => {};
      try {
        const wasAdmin = Boolean(socket.data.isAdmin);
        const auth = resolveAdminAuth(socket);
        if (!auth) {
          if (wasAdmin) disconnectExpiredAdminSocket(socket, 'expired');
          return ack({ ok: false, error: 'Admin authentication expired or required' });
        }
        socket.data.isAdmin = true;
        socket.data.adminRole = auth.role || 'viewer';
        socket.data.adminEmail = auth.user?.sub || socket.data.adminEmail;
        socket.data.adminName = auth.user?.name || socket.data.adminName || 'Ganiyu Usman';
        socket.data.adminSid = auth.sid || socket.data.adminSid;
        if (socket.data.adminRole === 'viewer') {
          return ack({ ok: false, error: 'Viewer accounts have read-only access' });
        }

        const cid = data.conversationId;
        if (!cid) {
          return ack({ ok: false, error: 'conversationId is required' });
        }

        const visitorOnline = onlineVisitors.has(cid);
        const { markConversationHumanActive } = require('../services/handoverService');
        const updatedConv = await markConversationHumanActive({
          io,
          conversationId: cid,
          channel: data.source || 'dashboard'
        });

        const { message, duplicate } = await saveMessage({
          conversationId: cid,
          senderType: 'admin',
          type: 'admin',
          sender: {
            name: data.sender?.name || socket.data.adminName || 'Ganiyu Usman',
            email: socket.data.adminEmail || 'admin@geeooh.dev'
          },
          content: data.content || '',
          fileUrl: data.fileUrl || undefined,
          fileName: data.fileName || undefined,
          source: data.source || 'dashboard',
          clientMessageId: data.clientMessageId,
          delivered: visitorOnline
        });

        if (isMongoReady()) {
          await Conversation.updateOne({ conversationId: cid }, { $set: { unreadCount: 0 } });
        } else {
          chatFallbackStore.markMessagesReadBySide(cid, 'admin');
        }

        if (!duplicate) {
          io.to(cid).emit('new-message', message);
          io.to(cid).emit('admin-reply', message);
          io.to('admin-room').emit('admin-notification', {
            type: 'new-message',
            message,
            timestamp: new Date().toISOString()
          });
          if (updatedConv) {
            io.to('admin-room').emit('conversation-updated', sanitizeConversation(updatedConv));
          }
        }

        return ack({
          ok: true,
          success: true,
          duplicate,
          messageId: String(message._id),
          clientMessageId: message.clientMessageId,
          message
        });
      } catch (error) {
        console.error('Admin reply error:', error.message);
        return ack({ ok: false, error: error.message });
      }
    }

    // ── Visitor or Admin sends message (Idempotent + RBAC/Token-checked) ─
    socket.on('send-message', async (data = {}, callback) => {
      const isAdminSender = data.type === 'admin' || data.senderType === 'admin';
      if (isAdminSender) {
        return handleAdminReply(data, callback);
      }

      const ack = typeof callback === 'function' ? callback : () => {};
      try {
        const cid = data.conversationId;
        if (!cid) {
          return ack({ ok: false, error: 'conversationId is required' });
        }

        if (!socket.data.verifiedConversations.has(cid)) {
          const access = await verifyGuestAccess({
            conversationId: cid,
            guestToken: data.guestToken
          });
          if (!access.ok) {
            return ack({ ok: false, error: access.error || 'Unauthorized session' });
          }
          socket.data.verifiedConversations.add(cid);
          addVisitorSocket(cid, socket.id);
          socket.join(cid);
        }

        const adminIsOnline = adminOnline.size > 0;
        const { message, duplicate, conversation: targetConv } = await saveMessage({
          conversationId: cid,
          senderType: 'visitor',
          type: 'visitor',
          sender: {
            name: data.sender?.name || 'Website Visitor',
            email: data.sender?.email
          },
          content: data.content || '',
          fileUrl: data.fileUrl || undefined,
          fileName: data.fileName || undefined,
          source: 'website',
          clientMessageId: data.clientMessageId,
          delivered: adminIsOnline,
          metadata: { platform: 'web' }
        });

        const isHumanThread = Boolean(targetConv && ['requested', 'waiting', 'human_active'].includes(targetConv.status));
        if (!duplicate) {
          socket.to(cid).emit('new-message', message);
          if (isHumanThread) {
            io.to('admin-room').emit('admin-notification', {
              type: 'new-message',
              importance: 'high',
              priority: 'important',
              sound: true,
              message,
              timestamp: new Date().toISOString()
            });
          }
        }

        ack({
          ok: true,
          success: true,
          duplicate,
          messageId: String(message._id),
          clientMessageId: message.clientMessageId,
          message
        });

        socket.emit('message-status', {
          messageId: String(message._id),
          clientMessageId: message.clientMessageId,
          status: adminIsOnline ? 'delivered' : 'sent'
        });

        if (!duplicate) {
          handleVisitorAiTurn({
            io,
            visitorMessage: message,
            duplicate
          }).catch((e) => console.error('Socket AI turn error:', e.message));
        }
      } catch (error) {
        console.error('Message error:', error.message);
        ack({ ok: false, error: error.message });
      }
    });

    // ── Admin sends reply (dedicated event) ──────────────────────────
    socket.on('admin-reply', handleAdminReply);

    // ── Admin opens chat → marks visitor messages as READ ────────────
    socket.on('admin-mark-read', async (data = {}) => {
      try {
        const wasAdmin = Boolean(socket.data.isAdmin);
        const auth = resolveAdminAuth(socket);
        if (!auth) {
          if (wasAdmin) disconnectExpiredAdminSocket(socket, 'expired');
          return;
        }
        socket.data.isAdmin = true;
        socket.data.adminRole = auth.role || 'viewer';
        if (socket.data.adminRole === 'viewer') return;
        const cid = data.conversationId;
        if (!cid) return;

        if (isMongoReady()) {
          const result = await Message.updateMany(
            { conversationId: cid, senderType: 'visitor', read: false },
            { read: true, readAt: new Date(), deliveryStatus: 'read' }
          );
          await Conversation.updateOne({ conversationId: cid }, { $set: { unreadCount: 0 } });
          if (result.modifiedCount > 0) {
            io.to(cid).emit('message-status', { conversationId: cid, status: 'read-all' });
            io.to('admin-room').emit('messages-read', { conversationId: cid });
          }
        } else {
          chatFallbackStore.markMessagesReadBySide(cid, 'admin');
          io.to(cid).emit('message-status', { conversationId: cid, status: 'read-all' });
          io.to('admin-room').emit('messages-read', { conversationId: cid });
        }
      } catch (e) {
        console.error('Admin mark read error:', e);
      }
    });

    // ── Visitor opens chat → marks admin/AI messages as READ ─────────
    socket.on('mark-read', async (data = {}) => {
      try {
        const cid = data.conversationId;
        if (!cid) return;
        if (!socket.data.verifiedConversations.has(cid)) {
          const access = await verifyGuestAccess({ conversationId: cid, guestToken: data.guestToken });
          if (!access.ok) return;
          socket.data.verifiedConversations.add(cid);
        }
        if (isMongoReady()) {
          await Message.updateMany(
            { conversationId: cid, senderType: { $in: ['admin', 'ai'] }, read: false },
            { read: true, readAt: new Date(), deliveryStatus: 'read' }
          );
        } else {
          chatFallbackStore.markMessagesReadBySide(cid, 'visitor');
        }
        io.to(cid).emit('message-status', { conversationId: cid, status: 'read-all' });
        io.to('admin-room').emit('messages-read', { conversationId: cid });
      } catch (e) {
        console.error('Mark read error:', e);
      }
    });

    // ── Typing relay ─────────────────────────────────────────────────
    socket.on('typing', (data = {}) => {
      if (data.conversationId) {
        io.to(data.conversationId).emit('typing', data);
        io.to('admin-room').emit('typing', {
          conversationId: data.conversationId,
          name: data.name || 'Website Visitor'
        });
      }
    });

    // ── Disconnect ───────────────────────────────────────────────────
    socket.on('disconnect', () => {
      removeVisitorSocket(socket.id);
      adminOnline.delete(socket.id);
    });
  });

  return io;
};

module.exports = setupSocket;
