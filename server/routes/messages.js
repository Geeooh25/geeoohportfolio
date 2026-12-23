const express = require('express');
const router = express.Router();
const {
  getMessages,
  getConversations,
  getConversationDetail,
  sendMessage,
  replyMessage,
  markAsRead,
  markAllAsRead,
  markConversationUnread,
  updateConversationStatus,
  assignConversation,
  deleteConversation,
  deleteMessage,
  getMessageStats
} = require('../controllers/messageController');
const { protect, requireRole } = require('../middleware/auth');

router.use(protect);

router.get('/', getMessages);
router.post('/', requireRole('admin', 'editor'), sendMessage);
router.get('/stats', getMessageStats);
router.get('/conversations', getConversations);
router.get('/conversations/:conversationId', getConversationDetail);
router.patch('/conversations/:conversationId/status', requireRole('admin', 'editor'), updateConversationStatus);
router.patch('/conversations/:conversationId/assign', requireRole('admin', 'editor'), assignConversation);
router.delete('/conversations/:conversationId', requireRole('admin'), deleteConversation);
router.put('/read-all', requireRole('admin', 'editor'), markAllAsRead);
router.put('/conversation/:conversationId/read-all', requireRole('admin', 'editor'), markAllAsRead);
router.put('/conversation/:conversationId/unread', requireRole('admin', 'editor'), markConversationUnread);
router.put('/:id/reply', requireRole('admin', 'editor'), replyMessage);
router.put('/:id/read', requireRole('admin', 'editor'), markAsRead);
router.delete('/:id', requireRole('admin'), deleteMessage);

module.exports = router;
