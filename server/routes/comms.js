const express = require('express');
const multer = require('multer');
const path = require('path');
const fs = require('fs');
const crypto = require('crypto');

const router = express.Router();
const { requireRole } = require('../middleware/auth');
const { setNoStoreHeaders } = require('../middleware/maintenance');
const teamChatService = require('../services/teamChatService');
const commsNotificationService = require('../services/commsNotificationService');
const { validateUploadedFile } = require('../services/uploadValidationService');
const {
  sanitizeFilename,
  persistUploadedFileToMongo,
  getStoredFileBuffer
} = require('../services/uploadedFileService');

const UPLOADS_BASE_DIR = fs.existsSync(path.resolve(__dirname, '../uploads'))
  ? path.resolve(__dirname, '../uploads')
  : path.resolve(__dirname, '../../uploads');
const UPLOAD_TEAM_DIR = path.join(UPLOADS_BASE_DIR, 'team');
if (!fs.existsSync(UPLOAD_TEAM_DIR)) {
  fs.mkdirSync(UPLOAD_TEAM_DIR, { recursive: true });
}

const TEAM_ALLOWED_MIMES = new Set([
  'image/jpeg',
  'image/png',
  'image/gif',
  'image/webp',
  'application/pdf',
  'text/plain',
  'application/msword',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  'audio/webm',
  'audio/ogg',
  'audio/mpeg',
  'audio/mp3',
  'audio/mp4',
  'audio/x-m4a',
  'audio/wav',
  'audio/wave'
]);

const MIME_TO_EXT = {
  'image/jpeg': '.jpg',
  'image/png': '.png',
  'image/gif': '.gif',
  'image/webp': '.webp',
  'application/pdf': '.pdf',
  'text/plain': '.txt',
  'application/msword': '.doc',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document': '.docx',
  'audio/webm': '.webm',
  'audio/ogg': '.ogg',
  'audio/mpeg': '.mp3',
  'audio/mp3': '.mp3',
  'audio/mp4': '.mp4',
  'audio/x-m4a': '.m4a',
  'audio/wav': '.wav',
  'audio/wave': '.wav'
};

const teamDiskUpload = multer({
  storage: multer.diskStorage({
    destination: (_req, _file, cb) => cb(null, UPLOAD_TEAM_DIR),
    filename: (_req, file, cb) => {
      const cleanMime = String(file.mimetype || '').split(';')[0].trim().toLowerCase();
      const safeExt =
        MIME_TO_EXT[cleanMime] ||
        path.extname(file.originalname || '').toLowerCase().replace(/[^a-z0-9.]/g, '') ||
        '.bin';
      cb(null, `${Date.now()}_${crypto.randomBytes(6).toString('hex')}${safeExt}`);
    }
  }),
  limits: { fileSize: 10 * 1024 * 1024 },
  fileFilter: (_req, file, cb) => {
    const cleanMime = String(file.mimetype || '').split(';')[0].trim().toLowerCase();
    if (!TEAM_ALLOWED_MIMES.has(cleanMime)) {
      return cb(new Error('Unsupported team attachment type. Allowed: images, audio voice notes, PDF, DOC, TXT.'));
    }
    cb(null, true);
  }
});

function emitAdminRealtime(req, eventName, payload = {}, source = '') {
  const io = req.app?.get?.('io');
  if (!io) return;
  try {
    io.to('admin-room').emit(eventName, payload);
    if (eventName !== 'admin:stats-updated') {
      io.to('admin-room').emit('admin:stats-updated', { source: source || eventName, updatedAt: new Date().toISOString() });
    }
  } catch (_) {}
}

function emitTeamRecipients(req, emails = [], eventName, payload = {}) {
  const io = req.app?.get?.('io');
  if (!io) return;
  try {
    const unique = Array.from(new Set((emails || []).map((e) => String(e || '').trim().toLowerCase()).filter(Boolean)));
    for (const email of unique) {
      io.to('user:' + email).emit(eventName, payload);
      io.to('user:' + email).emit('admin:stats-updated', { source: 'team_chat', updatedAt: new Date().toISOString() });
    }
  } catch (_) {}
}

router.get('/config', requireRole('admin', 'editor', 'viewer'), (req, res) => {
  setNoStoreHeaders(res);
  res.json({
    success: true,
    sharedTeamCommunicationEnabled: teamChatService.isSharedCommunicationEnabled(),
    isOwner: Boolean(req.user?.isOwner),
    role: req.user?.role || 'viewer'
  });
});

router.get('/members', requireRole('admin', 'editor', 'viewer'), (_req, res) => {
  setNoStoreHeaders(res);
  res.json({
    success: true,
    members: teamChatService.listDirectoryMembers()
  });
});

router.get('/team/conversations', requireRole('admin', 'editor', 'viewer'), (req, res) => {
  setNoStoreHeaders(res);
  const data = teamChatService.listConversationsForUser(req.user);
  res.json({ success: true, ...data });
});

router.post('/team/conversations', requireRole('admin', 'editor', 'viewer'), (req, res) => {
  setNoStoreHeaders(res);
  const out = teamChatService.createOrOpenConversation(req.body || {}, req.user);
  if (out.status >= 400) {
    return res.status(out.status).json({ success: false, message: out.message });
  }
  if (!out.existing && out.conversation) {
    if (out.conversation.type === 'shared' || out.conversation.type === 'announcement') {
      emitAdminRealtime(req, 'comms:team-conversation-updated', out.conversation, 'team_space_created');
    } else {
      emitTeamRecipients(req, out.conversation.participantEmails || [], 'comms:team-conversation-updated', out.conversation);
    }
  }
  return res.status(out.status).json({ success: true, existing: Boolean(out.existing), conversation: out.conversation });
});

router.patch('/team/conversations/:id', requireRole('admin', 'editor', 'viewer'), (req, res) => {
  setNoStoreHeaders(res);
  const out = teamChatService.updateGroupConversation(req.params.id, req.body || {}, req.user);
  if (out.status >= 400) {
    return res.status(out.status).json({ success: false, message: out.message });
  }
  if (out.conversation) {
    emitTeamRecipients(req, out.conversation.participantEmails || [], 'comms:team-conversation-updated', out.conversation);
  }
  return res.json({ success: true, conversation: out.conversation });
});

router.get('/team/conversations/:id/messages', requireRole('admin', 'editor', 'viewer'), (req, res) => {
  setNoStoreHeaders(res);
  const out = teamChatService.getMessagesForUser(req.params.id, req.user);
  if (out.status >= 400) {
    return res.status(out.status).json({ success: false, message: out.message });
  }
  return res.json({ success: true, ...out });
});

router.post('/team/conversations/:id/messages', requireRole('admin', 'editor', 'viewer'), (req, res) => {
  setNoStoreHeaders(res);
  const out = teamChatService.postMessage(
    {
      conversationId: req.params.id,
      content: req.body?.content,
      attachments: req.body?.attachments,
      clientMessageId: req.body?.clientMessageId
    },
    req.user
  );
  if (out.status >= 400) {
    return res.status(out.status).json({ success: false, message: out.message });
  }
  if (!out.duplicate) {
    emitTeamRecipients(req, out.recipientEmails || [], 'comms:team-message', {
      conversationId: req.params.id,
      message: out.message,
      conversation: out.conversation
    });
    emitTeamRecipients(req, out.recipientEmails || [], 'comms:team-conversation-updated', out.conversation);
  }
  return res.status(out.status).json({
    success: true,
    duplicate: Boolean(out.duplicate),
    message: out.message,
    conversation: out.conversation
  });
});

router.put('/team/conversations/:id/receipt', requireRole('admin', 'editor', 'viewer'), (req, res) => {
  setNoStoreHeaders(res);
  const mode = req.body?.mode === 'read' ? 'read' : 'delivered';
  const out = teamChatService.markReceipt(
    {
      conversationId: req.params.id,
      mode,
      messageIds: req.body?.messageIds
    },
    req.user
  );
  if (out.status >= 400) {
    return res.status(out.status).json({ success: false, message: out.message });
  }
  if ((out.updatedIds || []).length > 0) {
    emitTeamRecipients(req, out.recipientEmails || [], 'comms:team-receipt', {
      conversationId: req.params.id,
      mode: out.mode,
      actorEmail: out.actorEmail,
      updatedIds: out.updatedIds,
      updatedMessages: out.updatedMessages
    });
  }
  return res.json({ success: true, ...out });
});

router.post('/team/upload', requireRole('admin', 'editor', 'viewer'), (req, res) => {
  setNoStoreHeaders(res);
  teamDiskUpload.single('file')(req, res, async (err) => {
    if (err) {
      return res.status(400).json({ success: false, message: err.message || 'Upload failed' });
    }
    if (!req.file) {
      return res.status(400).json({ success: false, message: 'No file provided' });
    }
    const check = validateUploadedFile(req.file);
    if (!check.ok) {
      return res.status(400).json({ success: false, message: check.message });
    }
    teamChatService.registerTeamAttachment(req.file.filename, req.user);
    await persistUploadedFileToMongo({
      filePath: req.file.path,
      filename: req.file.filename,
      scope: 'team',
      mimeType: check.mimeType || req.file.mimetype,
      originalName: req.file.originalname,
      size: check.size,
      uploaderEmail: req.user?.email || ''
    });
    return res.status(200).json({
      success: true,
      url: `/api/v1/comms/team/uploads/${encodeURIComponent(req.file.filename)}`,
      filename: req.file.originalname,
      mimeType: check.mimeType || req.file.mimetype,
      size: check.size
    });
  });
});

router.get('/team/uploads/:filename', requireRole('admin', 'editor', 'viewer'), async (req, res) => {
  setNoStoreHeaders(res);
  const cleanName = sanitizeFilename(req.params.filename);
  if (!cleanName) {
    return res.status(400).json({ success: false, message: 'Invalid attachment name.' });
  }
  if (!teamChatService.canAccessTeamAttachment(cleanName, req.user)) {
    return res.status(403).json({ success: false, message: 'You do not have permission to access this attachment.' });
  }
  const stored = await getStoredFileBuffer({ scope: 'team', filename: cleanName });
  if (!stored) {
    return res.status(404).json({ success: false, message: 'Team attachment not found.' });
  }
  res.setHeader('X-Content-Type-Options', 'nosniff');
  if (stored.filePath) {
    return res.sendFile(stored.filePath);
  }
  res.setHeader('Content-Type', stored.mimeType || 'application/octet-stream');
  return res.send(stored.buffer);
});

router.get('/notifications', requireRole('admin', 'editor', 'viewer'), (req, res) => {
  setNoStoreHeaders(res);
  const out = commsNotificationService.listNotifications({
    category: typeof req.query.category === 'string' ? req.query.category : 'all',
    status: typeof req.query.status === 'string' ? req.query.status : 'all',
    search: typeof req.query.search === 'string' ? req.query.search : '',
    limit: Number(req.query.limit || 150)
  });
  res.json({ success: true, ...out });
});

router.patch('/notifications/:id/status', requireRole('admin', 'editor'), (req, res) => {
  setNoStoreHeaders(res);
  const out = commsNotificationService.updateNotificationStatus(req.params.id, req.body?.status, req.user);
  if (out.status >= 400) {
    return res.status(out.status).json({ success: false, message: out.message });
  }
  emitAdminRealtime(req, 'admin:stats-updated', { source: 'comms_notification' }, 'comms_notification');
  return res.json({ success: true, notification: out.notification, counts: out.counts });
});

router.post('/notifications/bulk-status', requireRole('admin', 'editor'), (req, res) => {
  setNoStoreHeaders(res);
  const out = commsNotificationService.bulkUpdateStatus(req.body || {}, req.user);
  if (out.status >= 400) {
    return res.status(out.status).json({ success: false, message: out.message });
  }
  emitAdminRealtime(req, 'admin:stats-updated', { source: 'comms_notifications_bulk' }, 'comms_notifications_bulk');
  return res.json({ success: true, changed: out.changed, counts: out.counts });
});

module.exports = router;
