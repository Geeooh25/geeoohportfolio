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
  deleteConversation,
  deleteMessage,
  getMessageStats
} = require('../controllers/messageController');
const { protect } = require('../middleware/auth');

router.use(protect);

router.get('/', getMessages);
router.post('/', sendMessage);
router.get('/stats', getMessageStats);
router.get('/conversations', getConversations);
router.get('/conversations/:conversationId', getConversationDetail);
router.patch('/conversations/:conversationId/status', updateConversationStatus);
router.delete('/conversations/:conversationId', deleteConversation);
router.put('/read-all', markAllAsRead);
router.put('/conversation/:conversationId/read-all', markAllAsRead);
router.put('/conversation/:conversationId/unread', markConversationUnread);
router.put('/:id/reply', replyMessage);
router.put('/:id/read', markAsRead);
router.delete('/:id', deleteMessage);

module.exports = router;
