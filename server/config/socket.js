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
const teamChatService = require('../services/teamChatService');
const commsNotificationService = require('../services/commsNotificationService');
const pushService = require('../services/pushService');
const aiModelService = require('../services/aiModelService');
const commsPolicy = require('../services/commsPolicyService');

const setupSocket = (server, options = {}) => {
  if (server && server.__geeoohIo && server.__geeoohIo.engine) {
    monitoringService.setIo(server.__geeoohIo);
    commsNotificationService.setIo(server.__geeoohIo);
    pushService.setIo(server.__geeoohIo);
    aiModelService.setIo(server.__geeoohIo);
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
  commsNotificationService.setIo(io);
  pushService.setIo(io);
  aiModelService.setIo(io);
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
          const conv = chatFallbackStore.getConversation(cid);
          commsPolicy.emitVisitorAuthorized(io, conv || { conversationId: cid }, 'user-offline', { conversationId: cid }, { includeStatsUpdate: false });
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
    if (socket.data?.adminEmail) {
      try { socket.leave('user:' + String(socket.data.adminEmail).toLowerCase()); } catch (_) {}
    }
    adminOnline.delete(socket.id);
    if (socket.data) {
      socket.data.isAdmin = false;
      socket.data.adminRole = null;
    }
    setTimeout(() => {
      try { socket.disconnect(true); } catch (_) {}
    }, 120);
  }

  function emitTeamRecipients(emails = [], eventName, payload = {}) {
    try {
      const unique = Array.from(new Set((emails || []).map((e) => String(e || '').trim().toLowerCase()).filter(Boolean)));
      for (const email of unique) {
        io.to('user:' + email).emit(eventName, payload);
        io.to('user:' + email).emit('admin:stats-updated', { source: 'team_chat', updatedAt: new Date().toISOString() });
      }
    } catch (_) {}
  }

  function getSocketActorObject(socket, auth = null) {
    if (auth && socket?.data) {
      socket.data.isAdmin = true;
      socket.data.adminRole = auth.role || 'viewer';
      socket.data.adminEmail = auth.user?.sub ? String(auth.user.sub).toLowerCase() : socket.data.adminEmail;
      socket.data.adminName = auth.user?.name || socket.data.adminName || 'Admin';
      socket.data.adminSid = auth.sid || socket.data.adminSid;
      socket.data.isOwner = Boolean(auth.isOwner);
      socket.data.isTemporary = Boolean(auth.isTemporary);
    }
    const email = String(socket.data?.adminEmail || '').trim().toLowerCase();
    return {
      id: email,
      email,
      name: socket.data?.adminName || email || 'Admin',
      role: socket.data?.adminRole || 'viewer',
      isOwner: Boolean(socket.data?.isOwner),
      isTemporary: Boolean(socket.data?.isTemporary)
    };
  }

  function clearActiveTypingForSocket(socket, onlyCid = null) {
    const timers = socket.data?.typingTimers;
    if (timers) {
      if (onlyCid) {
        const t = timers.get(onlyCid);
        if (t) clearTimeout(t);
        timers.delete(onlyCid);
      } else {
        for (const t of timers.values()) clearTimeout(t);
        timers.clear();
      }
    }
    const active = socket.data?.activeTypingConvs;
    if (!active || active.size === 0) return;
    const cids = onlyCid ? (active.has(onlyCid) ? [onlyCid] : []) : Array.from(active);
    for (const cid of cids) {
      active.delete(cid);
      const conv = chatFallbackStore.getConversation(cid);
      if (socket.data.isAdmin) {
        const name = socket.data.adminName || 'Ganiyu Usman';
        const payload = { conversationId: cid, senderType: 'admin', name, isTyping: false };
        socket.to(cid).emit('typing', payload);
        commsPolicy.emitVisitorAuthorized(io, conv || { conversationId: cid }, 'typing', payload, {
          excludeEmails: socket.data?.adminEmail ? [socket.data.adminEmail] : [],
          includeStatsUpdate: false
        });
      } else {
        const name = conv?.visitorName || socket.data?.visitorNames?.get?.(cid) || 'Website Visitor';
        commsPolicy.emitVisitorAuthorized(
          io,
          conv || { conversationId: cid },
          'typing',
          { conversationId: cid, senderType: 'visitor', name, isTyping: false },
          { includeStatsUpdate: false }
        );
      }
    }
  }

  function clearTeamTypingForSocket(socket, onlyCid = null) {
    const timers = socket.data?.teamTypingTimers;
    if (timers) {
      if (onlyCid) {
        const t = timers.get(onlyCid);
        if (t) clearTimeout(t);
        timers.delete(onlyCid);
      } else {
        for (const t of timers.values()) clearTimeout(t);
        timers.clear();
      }
    }
    const active = socket.data?.activeTeamTypingConvs;
    if (!active || active.size === 0) return;
    const cids = onlyCid ? (active.has(onlyCid) ? [onlyCid] : []) : Array.from(active);
    const actor = getSocketActorObject(socket);
    for (const cid of cids) {
      active.delete(cid);
      const convRes = teamChatService.getConversationForUser(cid, actor);
      if (convRes.status !== 200) continue;
      const recipients = teamChatService.getAuthorizedRecipientEmails(convRes.rawConversation);
      for (const email of recipients) {
        if (email === actor?.email) continue;
        io.to('user:' + email).emit('comms:team-typing', {
          conversationId: cid,
          actorEmail: actor?.email,
          actorName: actor?.name,
          isTyping: false
        });
      }
    }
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
    socket.data.activeTypingConvs = new Set();
    socket.data.typingTimers = new Map();
    socket.data.activeTeamTypingConvs = new Set();
    socket.data.teamTypingTimers = new Map();
    socket.data.visitorNames = new Map();
    const initialAuth = resolveAdminAuth(socket);
    socket.data.isAdmin = Boolean(initialAuth);
    socket.data.adminRole = initialAuth?.role || null;
    socket.data.adminEmail = initialAuth?.user?.sub ? String(initialAuth.user.sub).toLowerCase() : null;
    socket.data.adminName = initialAuth?.user?.name || 'Ganiyu Usman';
    socket.data.adminSid = initialAuth?.sid || null;
    socket.data.isOwner = Boolean(initialAuth?.isOwner);
    socket.data.isTemporary = Boolean(initialAuth?.isTemporary);
    if (socket.data.isAdmin && socket.data.adminEmail) {
      socket.join('user:' + socket.data.adminEmail);
    }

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
      socket.data.adminEmail = auth.user?.sub ? String(auth.user.sub).toLowerCase() : socket.data.adminEmail;
      socket.data.adminName = auth.user?.name || socket.data.adminName || 'Ganiyu Usman';
      socket.data.adminSid = auth.sid || socket.data.adminSid;
      socket.data.isOwner = Boolean(auth.isOwner);
      socket.data.isTemporary = Boolean(auth.isTemporary);
      adminOnline.add(socket.id);
      socket.join('admin-room');
      if (socket.data.adminEmail) {
        socket.join('user:' + socket.data.adminEmail);
      }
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
          socket.data.adminEmail = auth.user?.sub ? String(auth.user.sub).toLowerCase() : socket.data.adminEmail;
          socket.data.adminName = auth.user?.name || socket.data.adminName || 'Ganiyu Usman';
          socket.data.adminSid = auth.sid || socket.data.adminSid;
          socket.data.isOwner = Boolean(auth.isOwner);
          socket.data.isTemporary = Boolean(auth.isTemporary);
          adminOnline.add(socket.id);
          socket.join('admin-room');
          if (socket.data.adminEmail) {
            socket.join('user:' + socket.data.adminEmail);
          }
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
        if (access.conversation?.visitorName) {
          socket.data.visitorNames.set(cid, access.conversation.visitorName);
        }
        addVisitorSocket(cid, socket.id);
        socket.join(cid);

        socket.emit('chat:session', {
          conversationId: cid,
          conversation: sanitizeConversation(access.conversation)
        });

        const convStatus = access.conversation?.status;
        if (['requested', 'waiting', 'human_active'].includes(convStatus)) {
          commsPolicy.emitVisitorAuthorized(
            io,
            access.conversation,
            'user-online',
            {
              conversationId: cid,
              name: userData.name || access.conversation.visitorName || 'Website Visitor'
            },
            { includeStatsUpdate: false }
          );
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
        socket.data.adminEmail = auth.user?.sub ? String(auth.user.sub).toLowerCase() : socket.data.adminEmail;
        socket.data.adminName = auth.user?.name || socket.data.adminName || 'Ganiyu Usman';
        socket.data.adminSid = auth.sid || socket.data.adminSid;
        socket.data.isOwner = Boolean(auth.isOwner);
        socket.data.isTemporary = Boolean(auth.isTemporary);
        if (socket.data.adminRole === 'viewer') {
          return ack({ ok: false, status: 403, error: 'Viewer accounts have read-only access' });
        }

        const cid = data.conversationId;
        if (!cid) {
          return ack({ ok: false, error: 'conversationId is required' });
        }

        const actorObj = {
          id: auth.user?.uid || socket.data.adminEmail,
          name: socket.data.adminName || 'Ganiyu Usman',
          email: socket.data.adminEmail || '',
          role: socket.data.adminRole,
          isOwner: Boolean(socket.data.isOwner),
          isTemporary: Boolean(socket.data.isTemporary)
        };

        const existingConv = chatFallbackStore.getConversation ? chatFallbackStore.getConversation(cid) : null;
        if (existingConv && !commsPolicy.canTakeoverVisitorConversation(existingConv, actorObj)) {
          return ack({ ok: false, status: 403, error: 'You are not authorized to reply to this visitor conversation.' });
        }

        const safeClientMsgId =
          data.clientMessageId ||
          `sock_adm_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
        const { markConversationHumanActive } = require('../services/handoverService');

        let updatedConv = null;
        let savedResult = null;
        try {
          updatedConv = await markConversationHumanActive({
            io,
            conversationId: cid,
            channel: data.source || 'dashboard',
            actor: actorObj
          });

          savedResult = await saveMessage({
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
            mimeType: data.mimeType || undefined,
            source: data.source || 'dashboard',
            clientMessageId: safeClientMsgId,
            delivered: false
          });

          if (isMongoReady()) {
            await Conversation.updateOne({ conversationId: cid }, { $set: { unreadCount: 0 } });
          } else {
            chatFallbackStore.markMessagesReadBySide(cid, 'admin');
          }
        } catch (primaryErr) {
          console.warn('[socket] handleAdminReply primary store failed, falling back to JSON store:', primaryErr.message);
          updatedConv = chatFallbackStore.markConversationHumanActive(cid, actorObj);
          savedResult = chatFallbackStore.saveChatMessage({
            conversationId: cid,
            senderType: 'admin',
            sender: {
              name: data.sender?.name || socket.data.adminName || 'Ganiyu Usman',
              email: socket.data.adminEmail || 'admin@geeooh.dev'
            },
            content: data.content || '',
            fileUrl: data.fileUrl || undefined,
            fileName: data.fileName || undefined,
            mimeType: data.mimeType || undefined,
            source: data.source || 'dashboard',
            clientMessageId: safeClientMsgId,
            delivered: false
          });
        }

        const { message, duplicate, conversation: savedConv } = savedResult;
        const resolvedConv = sanitizeConversation(updatedConv || savedConv) || updatedConv || savedConv || existingConv || null;
        clearActiveTypingForSocket(socket, cid);

        if (!duplicate) {
          io.to(cid).emit('new-message', message);
          io.to(cid).emit('admin-reply', message);
          commsPolicy.emitVisitorAuthorized(io, resolvedConv || { conversationId: cid }, 'admin-notification', {
            type: 'new-message',
            conversationId: cid,
            message,
            timestamp: new Date().toISOString()
          });
          if (resolvedConv) {
            commsPolicy.emitVisitorAuthorized(io, resolvedConv, 'conversation-updated', resolvedConv, {
              includeStatsUpdate: false,
              source: 'admin_reply'
            });
          }
        }

        return ack({
          ok: true,
          success: true,
          duplicate,
          messageId: String(message._id),
          clientMessageId: message.clientMessageId || safeClientMsgId,
          message,
          conversation: resolvedConv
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
          mimeType: data.mimeType || undefined,
          source: 'website',
          clientMessageId: data.clientMessageId,
          delivered: false,
          metadata: { platform: 'web' }
        });
        clearActiveTypingForSocket(socket, cid);

        const isHumanThread = Boolean(targetConv && ['requested', 'waiting', 'human_active'].includes(targetConv.status));
        if (!duplicate) {
          socket.to(cid).emit('new-message', message);
          if (isHumanThread) {
            commsPolicy.emitVisitorAuthorized(io, targetConv, 'admin-notification', {
              type: 'new-message',
              importance: 'high',
              priority: 'important',
              sound: true,
              conversationId: cid,
              message,
              timestamp: new Date().toISOString()
            });
            const preview = chatFallbackStore.getPrivacySafePreview
              ? chatFallbackStore.getPrivacySafePreview(targetConv, message)
              : (message.content || 'New visitor message');
            pushService.sendPushToUsers({
              io,
              category: 'visitor_message',
              title: targetConv?.visitorName ? `Visitor: ${targetConv.visitorName}` : 'New Visitor Message',
              body: preview,
              url: `/pages/admin/messages?cid=${encodeURIComponent(cid)}`,
              area: 'visitor',
              visitorCid: cid
            }).catch(() => {});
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
          status: message.read ? 'read' : message.delivered ? 'delivered' : 'sent'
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

    // ── Focus tracking (push suppression & read-state awareness) ──────
    socket.on('comms:focus', (data = {}) => {
      const auth = resolveAdminAuth(socket);
      if (!auth) return;
      socket.data.isAdmin = true;
      socket.data.adminEmail = auth.user?.sub ? String(auth.user.sub).toLowerCase() : socket.data.adminEmail;
      socket.data.commsFocus = {
        area: String(data?.area || ''),
        visitorCid: String(data?.visitorCid || ''),
        teamCid: String(data?.teamCid || ''),
        visible: Boolean(data?.visible),
        updatedAt: Date.now()
      };
    });

    socket.on('visitor:focus', (data = {}) => {
      const cid = String(data?.conversationId || '').trim();
      if (!cid) return;
      socket.data.visitorFocus = {
        conversationId: cid,
        open: Boolean(data?.open),
        visible: Boolean(data?.visible),
        updatedAt: Date.now()
      };
    });

    // ── Explicit per-message delivery acknowledgement ────────────────
    socket.on('message-delivered', async (data = {}) => {
      try {
        const cid = String(data?.conversationId || '').trim();
        const messageIds = Array.isArray(data?.messageIds)
          ? data.messageIds
          : data?.messageId
            ? [data.messageId]
            : [];
        if (!cid) return;

        const auth = socket.data.isAdmin ? resolveAdminAuth(socket) : null;
        if (auth) {
          const actor = getSocketActorObject(socket, auth);
          const conv = chatFallbackStore.getConversation(cid);
          if (conv && !commsPolicy.canAccessVisitorConversation(conv, actor)) return;

          if (isMongoReady()) {
            const query = {
              conversationId: cid,
              senderType: 'visitor',
              delivered: false
            };
            if (messageIds.length) {
              query.$or = [{ _id: { $in: messageIds } }, { clientMessageId: { $in: messageIds } }];
            }
            const targets = await Message.find(query).select('_id clientMessageId').lean();
            const updatedIds = targets.map((t) => String(t._id));
            if (updatedIds.length > 0) {
              const now = new Date();
              await Message.updateMany({ _id: { $in: updatedIds } }, {
                delivered: true,
                deliveredAt: now,
                deliveryStatus: 'delivered'
              });
              const payload = {
                conversationId: cid,
                messageId: updatedIds[0] || null,
                messageIds: updatedIds,
                clientMessageId: data?.clientMessageId || null,
                status: updatedIds.length === 1 ? 'delivered' : 'delivered-all',
                deliveredAt: now.toISOString()
              };
              io.to(cid).emit('message-status', payload);
              commsPolicy.emitVisitorAuthorized(io, conv || { conversationId: cid }, 'messages-delivered', {
                conversationId: cid,
                messageIds: updatedIds,
                deliveredAt: now.toISOString()
              }, { includeStatsUpdate: false });
            }
          } else {
            const out = chatFallbackStore.markMessagesDeliveredBySide(cid, 'admin', messageIds);
            if (out.changed > 0) {
              const updatedIds = (out.updatedMessages || []).map((m) => String(m._id));
              const deliveredAt = out.updatedMessages?.[0]?.deliveredAt || new Date().toISOString();
              io.to(cid).emit('message-status', {
                conversationId: cid,
                messageId: updatedIds[0] || messageIds[0] || null,
                messageIds: updatedIds,
                clientMessageId: data?.clientMessageId || null,
                status: updatedIds.length === 1 ? 'delivered' : 'delivered-all',
                deliveredAt
              });
              commsPolicy.emitVisitorAuthorized(io, conv || { conversationId: cid }, 'messages-delivered', {
                conversationId: cid,
                messageIds: updatedIds,
                deliveredAt
              }, { includeStatsUpdate: false });
            }
          }
          return;
        }

        if (!socket.data.verifiedConversations.has(cid)) {
          const access = await verifyGuestAccess({ conversationId: cid, guestToken: data?.guestToken });
          if (!access.ok) return;
          socket.data.verifiedConversations.add(cid);
        }
        const conv = chatFallbackStore.getConversation(cid);
        if (isMongoReady()) {
          const query = {
            conversationId: cid,
            senderType: { $in: ['admin', 'ai'] },
            delivered: false
          };
          if (messageIds.length) {
            query.$or = [{ _id: { $in: messageIds } }, { clientMessageId: { $in: messageIds } }];
          }
          const targets = await Message.find(query).select('_id').lean();
          const updatedIds = targets.map((t) => String(t._id));
          if (updatedIds.length > 0) {
            const now = new Date();
            await Message.updateMany({ _id: { $in: updatedIds } }, {
              delivered: true,
              deliveredAt: now,
              deliveryStatus: 'delivered'
            });
            io.to(cid).emit('message-status', {
              conversationId: cid,
              messageId: updatedIds[0] || null,
              messageIds: updatedIds,
              clientMessageId: data?.clientMessageId || null,
              status: updatedIds.length === 1 ? 'delivered' : 'delivered-all',
              deliveredAt: now.toISOString()
            });
            commsPolicy.emitVisitorAuthorized(io, conv || { conversationId: cid }, 'messages-delivered', {
              conversationId: cid,
              messageIds: updatedIds,
              deliveredAt: now.toISOString()
            }, { includeStatsUpdate: false });
          }
        } else {
          const out = chatFallbackStore.markMessagesDeliveredBySide(cid, 'visitor', messageIds);
          if (out.changed > 0) {
            const updatedIds = (out.updatedMessages || []).map((m) => String(m._id));
            const deliveredAt = out.updatedMessages?.[0]?.deliveredAt || new Date().toISOString();
            io.to(cid).emit('message-status', {
              conversationId: cid,
              messageId: updatedIds[0] || messageIds[0] || null,
              messageIds: updatedIds,
              clientMessageId: data?.clientMessageId || null,
              status: updatedIds.length === 1 ? 'delivered' : 'delivered-all',
              deliveredAt
            });
            commsPolicy.emitVisitorAuthorized(io, conv || { conversationId: cid }, 'messages-delivered', {
              conversationId: cid,
              messageIds: updatedIds,
              deliveredAt
            }, { includeStatsUpdate: false });
          }
        }
      } catch (_) {}
    });

    // ── Admin opens & views visible visitor messages → marks as READ ─
    socket.on('admin-mark-read', async (data = {}) => {
      try {
        const wasAdmin = Boolean(socket.data.isAdmin);
        const auth = resolveAdminAuth(socket);
        if (!auth) {
          if (wasAdmin) disconnectExpiredAdminSocket(socket, 'expired');
          return;
        }
        const actor = getSocketActorObject(socket, auth);
        if (actor.role === 'viewer') return;
        const cid = data.conversationId;
        if (!cid) return;
        const conv = chatFallbackStore.getConversation(cid);
        if (conv && !commsPolicy.canAccessVisitorConversation(conv, actor)) return;

        const messageIds = Array.isArray(data?.messageIds) ? data.messageIds : [];
        if (isMongoReady()) {
          const query = { conversationId: cid, senderType: 'visitor', read: false };
          if (messageIds.length) {
            query.$or = [{ _id: { $in: messageIds } }, { clientMessageId: { $in: messageIds } }];
          }
          const targets = await Message.find(query).select('_id').lean();
          const updatedIds = targets.map((t) => String(t._id));
          const readAt = new Date();
          if (updatedIds.length > 0) {
            await Message.updateMany({ _id: { $in: updatedIds } }, { read: true, delivered: true, readAt, deliveryStatus: 'read' });
          }
          const remainingUnread = await Message.countDocuments({ conversationId: cid, senderType: 'visitor', read: false });
          await Conversation.updateOne({ conversationId: cid }, { $set: { unreadCount: remainingUnread } });
          if (updatedIds.length > 0) {
            io.to(cid).emit('message-status', {
              conversationId: cid,
              status: 'read',
              messageIds: updatedIds,
              readAt: readAt.toISOString()
            });
            commsPolicy.emitVisitorAuthorized(io, conv || { conversationId: cid }, 'messages-read', {
              conversationId: cid,
              messageIds: updatedIds,
              readAt: readAt.toISOString()
            }, { includeStatsUpdate: true });
          }
        } else {
          const out = chatFallbackStore.markMessagesReadBySide(cid, 'admin', messageIds);
          if ((out.updatedIds || []).length > 0 || out.changed > 0) {
            io.to(cid).emit('message-status', {
              conversationId: cid,
              status: 'read',
              messageIds: out.updatedIds || [],
              readAt: out.readAt
            });
            commsPolicy.emitVisitorAuthorized(io, conv || { conversationId: cid }, 'messages-read', {
              conversationId: cid,
              messageIds: out.updatedIds || [],
              readAt: out.readAt
            }, { includeStatsUpdate: true });
          }
        }
      } catch (e) {
        console.error('Admin mark read error:', e);
      }
    });

    // ── Visitor views visible admin/AI messages → marks as READ ──────
    socket.on('mark-read', async (data = {}) => {
      try {
        const cid = data.conversationId;
        if (!cid) return;
        if (!socket.data.verifiedConversations.has(cid)) {
          const access = await verifyGuestAccess({ conversationId: cid, guestToken: data.guestToken });
          if (!access.ok) return;
          socket.data.verifiedConversations.add(cid);
        }
        const conv = chatFallbackStore.getConversation(cid);
        const messageIds = Array.isArray(data?.messageIds) ? data.messageIds : [];
        let updatedIds = [];
        let readAtIso = new Date().toISOString();

        if (isMongoReady()) {
          const query = { conversationId: cid, senderType: { $in: ['admin', 'ai'] }, read: false };
          if (messageIds.length) {
            query.$or = [{ _id: { $in: messageIds } }, { clientMessageId: { $in: messageIds } }];
          }
          const targets = await Message.find(query).select('_id').lean();
          updatedIds = targets.map((t) => String(t._id));
          if (updatedIds.length > 0) {
            const readAt = new Date();
            readAtIso = readAt.toISOString();
            await Message.updateMany({ _id: { $in: updatedIds } }, { read: true, delivered: true, readAt, deliveryStatus: 'read' });
          }
        } else {
          const out = chatFallbackStore.markMessagesReadBySide(cid, 'visitor', messageIds);
          updatedIds = out.updatedIds || [];
          readAtIso = out.readAt || readAtIso;
        }
        if (updatedIds.length > 0) {
          io.to(cid).emit('message-status', {
            conversationId: cid,
            status: 'read',
            messageIds: updatedIds,
            readAt: readAtIso
          });
          commsPolicy.emitVisitorAuthorized(io, conv || { conversationId: cid }, 'messages-read', {
            conversationId: cid,
            messageIds: updatedIds,
            readAt: readAtIso
          }, { includeStatsUpdate: false });
        }
      } catch (e) {
        console.error('Mark read error:', e);
      }
    });

    // ── Typing relay (server-authoritative identity + scoped room broadcast + 8s TTL) ──
    socket.on('typing', async (data = {}) => {
      const cid = String(data?.conversationId || '').trim();
      if (!cid) return;
      const isTyping = data?.isTyping !== false;
      const conv = chatFallbackStore.getConversation(cid);

      if (socket.data.isAdmin) {
        const auth = resolveAdminAuth(socket);
        if (!auth || auth.role === 'viewer') return;
        const actor = getSocketActorObject(socket, auth);
        if (conv && !commsPolicy.canAccessVisitorConversation(conv, actor)) return;
        const name = socket.data.adminName || auth.user?.name || 'Ganiyu Usman';
        const prevTimer = socket.data.typingTimers.get(cid);
        if (prevTimer) clearTimeout(prevTimer);
        if (isTyping) {
          socket.data.activeTypingConvs.add(cid);
          const timer = setTimeout(() => clearActiveTypingForSocket(socket, cid), 8000);
          if (typeof timer.unref === 'function') timer.unref();
          socket.data.typingTimers.set(cid, timer);
        } else {
          socket.data.activeTypingConvs.delete(cid);
          socket.data.typingTimers.delete(cid);
        }
        const payload = { conversationId: cid, senderType: 'admin', name, isTyping };
        socket.to(cid).emit('typing', payload);
        commsPolicy.emitVisitorAuthorized(io, conv || { conversationId: cid }, 'typing', payload, {
          excludeEmails: actor.email ? [actor.email] : [],
          includeStatsUpdate: false
        });
        return;
      }

      if (!socket.data.verifiedConversations.has(cid)) {
        const access = await verifyGuestAccess({ conversationId: cid, guestToken: data?.guestToken }).catch(() => null);
        if (!access?.ok) return;
        socket.data.verifiedConversations.add(cid);
        if (access.conversation?.visitorName) {
          socket.data.visitorNames.set(cid, access.conversation.visitorName);
        }
      }
      const visitorName = socket.data.visitorNames.get(cid) || conv?.visitorName || 'Website Visitor';
      const prevTimer = socket.data.typingTimers.get(cid);
      if (prevTimer) clearTimeout(prevTimer);
      if (isTyping) {
        socket.data.activeTypingConvs.add(cid);
        const timer = setTimeout(() => clearActiveTypingForSocket(socket, cid), 8000);
        if (typeof timer.unref === 'function') timer.unref();
        socket.data.typingTimers.set(cid, timer);
      } else {
        socket.data.activeTypingConvs.delete(cid);
        socket.data.typingTimers.delete(cid);
      }
      commsPolicy.emitVisitorAuthorized(
        io,
        conv || { conversationId: cid },
        'typing',
        {
          conversationId: cid,
          senderType: 'visitor',
          name: visitorName,
          isTyping
        },
        { includeStatsUpdate: false }
      );
    });

    // ── Team Messaging Socket Events ──────────────────────────────────
    socket.on('comms:join-team', (data = {}, ackCallback) => {
      const ack = typeof ackCallback === 'function' ? ackCallback : () => {};
      const auth = resolveAdminAuth(socket);
      if (!auth) return ack({ ok: false, error: 'Authentication required.' });
      const cid = String(data?.conversationId || '').trim();
      if (!cid) return ack({ ok: false, error: 'conversationId is required.' });
      const actor = getSocketActorObject(socket, auth);
      const convRes = teamChatService.getConversationForUser(cid, actor);
      if (convRes.status !== 200) {
        return ack({ ok: false, error: convRes.message });
      }
      socket.join('team:' + cid);
      return ack({ ok: true, conversation: convRes.conversation });
    });

    socket.on('comms:team-send', (data = {}, ackCallback) => {
      const ack = typeof ackCallback === 'function' ? ackCallback : () => {};
      const auth = resolveAdminAuth(socket);
      if (!auth) return ack({ ok: false, error: 'Authentication required.' });
      const actor = getSocketActorObject(socket, auth);
      const out = teamChatService.postMessage(
        {
          conversationId: data?.conversationId,
          content: data?.content,
          attachments: data?.attachments,
          clientMessageId: data?.clientMessageId
        },
        actor
      );
      if (out.status >= 400) {
        return ack({ ok: false, status: out.status, error: out.message });
      }
      clearTeamTypingForSocket(socket, String(data?.conversationId || ''));
      ack({
        ok: true,
        success: true,
        duplicate: Boolean(out.duplicate),
        message: out.message,
        conversation: out.conversation
      });
      if (!out.duplicate) {
        emitTeamRecipients(out.recipientEmails || [], 'comms:team-message', {
          conversationId: data?.conversationId,
          message: out.message,
          conversation: out.conversation
        });
        emitTeamRecipients(out.recipientEmails || [], 'comms:team-conversation-updated', out.conversation);
        const senderEmail = String(actor?.email || '').trim().toLowerCase();
        const senderName = actor?.name || senderEmail || 'Team Member';
        const preview = out.conversation?.lastMessageText || out.message?.content || 'Sent an attachment';
        pushService.sendPushToUsers({
          io,
          emails: out.recipientEmails || [],
          excludeEmails: senderEmail ? [senderEmail] : [],
          category: 'team_message',
          title: out.conversation?.type === 'direct' ? senderName : `${out.conversation?.title || 'Team Chat'} · ${senderName}`,
          body: preview,
          url: `/pages/admin/messages?area=team&tid=${encodeURIComponent(String(data?.conversationId || ''))}`,
          area: 'team',
          teamCid: String(data?.conversationId || '')
        }).catch(() => {});
      }
    });

    socket.on('comms:team-receipt', (data = {}, ackCallback) => {
      const ack = typeof ackCallback === 'function' ? ackCallback : () => {};
      const auth = resolveAdminAuth(socket);
      if (!auth) return ack({ ok: false, error: 'Authentication required.' });
      const actor = getSocketActorObject(socket, auth);
      const out = teamChatService.markReceipt(
        {
          conversationId: data?.conversationId,
          mode: data?.mode === 'read' ? 'read' : 'delivered',
          messageIds: data?.messageIds
        },
        actor
      );
      if (out.status >= 400) {
        return ack({ ok: false, error: out.message });
      }
      ack({ ok: true, ...out });
      if ((out.updatedIds || []).length > 0) {
        emitTeamRecipients(out.recipientEmails || [], 'comms:team-receipt', {
          conversationId: data?.conversationId,
          mode: out.mode,
          actorEmail: out.actorEmail,
          updatedIds: out.updatedIds,
          updatedMessages: out.updatedMessages
        });
      }
    });

    socket.on('comms:team-typing', (data = {}) => {
      const auth = resolveAdminAuth(socket);
      if (!auth || !data?.conversationId) return;
      const cid = String(data.conversationId).trim();
      const isTyping = Boolean(data?.isTyping);
      const actor = getSocketActorObject(socket, auth);
      const convRes = teamChatService.getConversationForUser(cid, actor);
      if (convRes.status !== 200) return;
      const prevTimer = socket.data.teamTypingTimers.get(cid);
      if (prevTimer) clearTimeout(prevTimer);
      if (isTyping) {
        socket.data.activeTeamTypingConvs.add(cid);
        const timer = setTimeout(() => clearTeamTypingForSocket(socket, cid), 8000);
        if (typeof timer.unref === 'function') timer.unref();
        socket.data.teamTypingTimers.set(cid, timer);
      } else {
        socket.data.activeTeamTypingConvs.delete(cid);
        socket.data.teamTypingTimers.delete(cid);
      }
      const recipients = teamChatService.getAuthorizedRecipientEmails(convRes.rawConversation);
      for (const email of recipients) {
        if (email === actor?.email) continue;
        io.to('user:' + email).emit('comms:team-typing', {
          conversationId: cid,
          actorEmail: actor?.email,
          actorName: actor?.name,
          isTyping
        });
      }
    });

    // ── Disconnect ───────────────────────────────────────────────────
    socket.on('disconnect', () => {
      clearActiveTypingForSocket(socket);
      clearTeamTypingForSocket(socket);
      removeVisitorSocket(socket.id);
      adminOnline.delete(socket.id);
    });
  });

  return io;
};

module.exports = setupSocket;
