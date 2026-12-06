const Message = require('../models/Message');
const Conversation = require('../models/Conversation');
const { isMongoReady } = require('../services/chatFallbackStore');
const {
  verifyGuestAccess,
  saveMessage,
  sanitizeConversation
} = require('../services/chatService');
const { handleVisitorAiTurn } = require('../services/chatOrchestrator');
const { isAllowedCorsOrigin, extractAdminFromRequest } = require('../services/adminAuthService');

const setupSocket = (server) => {
  const io = require('socket.io')(server, {
    cors: {
      origin: (origin, cb) => {
        if (!origin || isAllowedCorsOrigin(origin)) {
          return cb(null, true);
        }
        return cb(new Error('Origin not allowed by CORS'));
      },
      methods: ['GET', 'POST'],
      credentials: true
    }
  });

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

  io.on('connection', (socket) => {
    socket.data.verifiedConversations = new Set();
    const socketAuth = extractAdminFromRequest({ headers: socket.handshake?.headers || {} });
    socket.data.isAdmin = Boolean(socketAuth);
    socket.data.adminRole = socketAuth?.role || null;

    // ── Visitor / Admin join ─────────────────────────────────────────
    socket.on('user-join', async (userData = {}) => {
      try {
        if (userData.role === 'admin') {
          const auth = socketAuth || extractAdminFromRequest({ headers: socket.handshake?.headers || {} });
          if (!auth) {
            socket.emit('chat:error', {
              code: 'UNAUTHORIZED_ADMIN',
              message: 'Admin authentication required.'
            });
            return;
          }
          socket.data.isAdmin = true;
          socket.data.adminRole = auth.role || 'viewer';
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

        io.to('admin-room').emit('user-online', {
          conversationId: cid,
          name: userData.name || access.conversation.visitorName || 'Website Visitor'
        });

        // Mark pending admin/AI messages delivered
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

    // ── Visitor sends message (Idempotent + Token-checked) ───────────
    socket.on('send-message', async (data = {}, callback) => {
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
          socket.join(cid);
        }

        const adminIsOnline = adminOnline.size > 0;
        const { message, duplicate } = await saveMessage({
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

        if (!duplicate) {
          // Echo to other tabs/devices in the same conversation & notify admin
          socket.to(cid).emit('new-message', message);
          io.to('admin-room').emit('admin-notification', {
            type: 'new-message',
            message,
            timestamp: new Date()
          });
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

    // ── Admin sends reply ────────────────────────────────────────────
    socket.on('admin-reply', async (data = {}, callback) => {
      const ack = typeof callback === 'function' ? callback : () => {};
      try {
        const visitorOnline = onlineVisitors.has(data.conversationId);
        const { markConversationHumanActive } = require('../services/handoverService');
        await markConversationHumanActive({
          io,
          conversationId: data.conversationId,
          channel: data.source || 'dashboard'
        });

        const { message, duplicate } = await saveMessage({
          conversationId: data.conversationId,
          senderType: 'admin',
          type: 'admin',
          sender: { name: 'Ganiyu Usman', email: 'admin@geeooh.dev' },
          content: data.content || '',
          fileUrl: data.fileUrl || undefined,
          fileName: data.fileName || undefined,
          source: data.source || 'website',
          clientMessageId: data.clientMessageId,
          delivered: visitorOnline
        });

        await Conversation.updateOne(
          { conversationId: data.conversationId },
          { $set: { unreadCount: 0 } }
        );

        if (!duplicate) {
          io.to(data.conversationId).emit('admin-reply', message);
          io.to('admin-room').emit('admin-notification', {
            type: 'new-message',
            message,
            timestamp: new Date()
          });
        }
        ack({ ok: true, messageId: String(message._id), message });
      } catch (error) {
        console.error('Admin reply error:', error.message);
        ack({ ok: false, error: error.message });
      }
    });

    // ── Admin opens chat → marks visitor messages as READ ────────────
    socket.on('admin-mark-read', async (data = {}) => {
      try {
        if (!data.conversationId) return;
        const result = await Message.updateMany(
          { conversationId: data.conversationId, senderType: 'visitor', read: false },
          { read: true, readAt: new Date(), deliveryStatus: 'read' }
        );
        await Conversation.updateOne(
          { conversationId: data.conversationId },
          { $set: { unreadCount: 0 } }
        );
        if (result.modifiedCount > 0) {
          io.to(data.conversationId).emit('message-status', {
            conversationId: data.conversationId,
            status: 'read-all'
          });
          io.to('admin-room').emit('messages-read', { conversationId: data.conversationId });
        }
      } catch (e) {
        console.error('Admin mark read error:', e);
      }
    });

    // ── Visitor opens chat → marks admin/AI messages as READ ─────────
    socket.on('mark-read', async (data = {}) => {
      try {
        if (!data.conversationId) return;
        if (isMongoReady()) {
          await Message.updateMany(
            { conversationId: data.conversationId, senderType: { $in: ['admin', 'ai'] }, read: false },
            { read: true, readAt: new Date(), deliveryStatus: 'read' }
          );
        }
        io.to('admin-room').emit('messages-read', { conversationId: data.conversationId });
      } catch (e) {
        console.error('Mark read error:', e);
      }
    });

    // ── Typing relay ─────────────────────────────────────────────────
    socket.on('typing', (data = {}) => {
      if (data.conversationId) {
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
