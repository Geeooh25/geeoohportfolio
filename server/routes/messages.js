const express = require('express');
const router = express.Router();
const controller = require('../controllers/messageController');
const { protect, requireRole } = require('../middleware/auth');

function ensureHandler(fn, name) {
  if (typeof fn === 'function') return fn;
  console.error(`[routes/messages] Missing controller handler: ${name}`);
  return (_req, res) =>
    res.status(503).json({
      success: false,
      message: `Message handler '${name}' is temporarily unavailable.`
    });
}

router.use(protect);

router.get('/', ensureHandler(controller.getMessages, 'getMessages'));
router.post('/', requireRole('admin', 'editor'), ensureHandler(controller.sendMessage, 'sendMessage'));
router.get('/stats', ensureHandler(controller.getMessageStats, 'getMessageStats'));
router.get('/conversations', ensureHandler(controller.getConversations, 'getConversations'));
router.get('/conversations/:conversationId', ensureHandler(controller.getConversationDetail, 'getConversationDetail'));
router.patch('/conversations/:conversationId/status', requireRole('admin', 'editor'), ensureHandler(controller.updateConversationStatus, 'updateConversationStatus'));
router.patch('/conversations/:conversationId/assign', requireRole('admin', 'editor'), ensureHandler(controller.assignConversation, 'assignConversation'));
router.delete('/conversations/:conversationId', requireRole('admin'), ensureHandler(controller.deleteConversation, 'deleteConversation'));
router.put('/read-all', requireRole('admin', 'editor'), ensureHandler(controller.markAllAsRead, 'markAllAsRead'));
router.put('/conversations/:conversationId/read-all', requireRole('admin', 'editor'), ensureHandler(controller.markAllAsRead, 'markAllAsRead'));
router.put('/conversation/:conversationId/read-all', requireRole('admin', 'editor'), ensureHandler(controller.markAllAsRead, 'markAllAsRead'));
router.put('/conversations/:conversationId/unread', requireRole('admin', 'editor'), ensureHandler(controller.markConversationUnread, 'markConversationUnread'));
router.put('/conversation/:conversationId/unread', requireRole('admin', 'editor'), ensureHandler(controller.markConversationUnread, 'markConversationUnread'));
router.put('/:id/reply', requireRole('admin', 'editor'), ensureHandler(controller.replyMessage, 'replyMessage'));
router.put('/:id/read', requireRole('admin', 'editor'), ensureHandler(controller.markAsRead, 'markAsRead'));
router.patch('/:id', requireRole('admin', 'editor', 'viewer'), ensureHandler(controller.editMessage, 'editMessage'));
router.delete('/:id', requireRole('admin', 'editor', 'viewer'), ensureHandler(controller.deleteMessage, 'deleteMessage'));

module.exports = router;
