const Conversation = require('../models/Conversation');
const { isMongoReady, loadState } = require('./chatFallbackStore');
const { saveMessage } = require('./chatService');
const { readChatAttachmentForVision } = require('./uploadedFileService');
const {
  generateAssistantReply,
  detectHumanHandoverIntent,
  detectAssistantOfferedHandover,
  sanitizeChatAiMarkdown
} = require('./aiService');
const { forwardVisitorMessageToOwnerChannels } = require('./notificationService');

async function handleVisitorAiTurn({ io, conversation, visitorMessage, duplicate, preferredLanguage }) {
  if (duplicate || !visitorMessage || !visitorMessage.conversationId) {
    return { aiMessage: null, skipped: true };
  }

  let conv = conversation || null;
  if (!conv) {
    if (isMongoReady()) {
      conv = await Conversation.findOne({ conversationId: visitorMessage.conversationId });
    } else {
      const st = loadState();
      conv = st.conversations.find((c) => c.conversationId === visitorMessage.conversationId) || null;
    }
  }
  const status = conv ? conv.status : 'ai_active';

  // Forward live visitor follow-up messages to owner channels when awaiting/in human chat
  if (['requested', 'waiting', 'human_active'].includes(status)) {
    forwardVisitorMessageToOwnerChannels({ conversation: conv, visitorMessage }).catch((e) =>
      console.error('Owner channel follow-up forwarding error:', e.message)
    );
    return { aiMessage: null, skipped: true };
  }

  // AI only replies automatically in ai_active or returned_to_ai states
  if (status !== 'ai_active' && status !== 'returned_to_ai') {
    return { aiMessage: null, skipped: true };
  }

  const rawPromptText = String(visitorMessage.content || '').trim();
  const hasAttachment = Boolean(visitorMessage.fileUrl);
  if (!rawPromptText && !hasAttachment) {
    return { aiMessage: null, skipped: true };
  }

  const imageAttachment = hasAttachment
    ? await readChatAttachmentForVision(visitorMessage.fileUrl, visitorMessage.mimeType || '').catch(() => null)
    : null;

  const isPureFilenameFallback =
    visitorMessage.fileName &&
    rawPromptText === `📎 ${visitorMessage.fileName}`;

  const promptText = (!rawPromptText || isPureFilenameFallback) && hasAttachment
    ? (imageAttachment?.isImage
        ? 'The visitor uploaded an image with no caption. Inspect the attached image carefully and respond helpfully.'
        : `The visitor uploaded a file (${visitorMessage.fileName || 'attachment'}). Acknowledge it helpfully and ask how you can help.`)
    : rawPromptText;

  const cid = visitorMessage.conversationId;
  if (io) {
    io.to(cid).emit('typing', {
      conversationId: cid,
      senderType: 'ai',
      name: 'GEEOOH Assistant',
      isTyping: true
    });
  }

  const streamId = 'st_' + String(visitorMessage._id);
  let lastEmitAt = 0;

  try {
    const reply = await generateAssistantReply({
      conversationId: cid,
      userMessage: promptText,
      imageAttachment: imageAttachment?.isImage ? imageAttachment : null,
      preferredLanguage: preferredLanguage || visitorMessage.metadata?.preferredLanguage || 'auto',
      onChunk: io
        ? (_delta, fullText) => {
            const now = Date.now();
            if (now - lastEmitAt < 45) return;
            lastEmitAt = now;
            io.to(cid).emit('chat:ai-stream', {
              conversationId: cid,
              streamId,
              content: sanitizeChatAiMarkdown(fullText, { streaming: true }),
              done: false
            });
          }
        : undefined
    });

    const cleanReplyText = sanitizeChatAiMarkdown(reply.text);

    const { message: aiMessage } = await saveMessage({
      conversationId: cid,
      senderType: 'ai',
      type: 'admin',
      sender: { name: 'GEEOOH Assistant', email: 'assistant@geeooh.dev' },
      content: cleanReplyText,
      source: 'ai',
      clientMessageId: 'ai_' + visitorMessage._id,
      delivered: true,
      metadata: {
        provider: reply.provider,
        model: reply.model,
        streamId
      }
    });

    const suggestHandover =
      detectHumanHandoverIntent(promptText, reply.history) ||
      detectAssistantOfferedHandover(cleanReplyText);

    if (io) {
      io.to(cid).emit('typing', {
        conversationId: cid,
        senderType: 'ai',
        name: 'GEEOOH Assistant',
        isTyping: false
      });
      io.to(cid).emit('chat:ai-stream', {
        conversationId: cid,
        streamId,
        content: cleanReplyText,
        message: aiMessage,
        done: true,
        suggestHandover
      });
      io.to(cid).emit('new-message', aiMessage);
    }

    return {
      aiMessage,
      suggestHandover
    };
  } catch (err) {
    console.error('AI turn failed:', err.message);
    if (io) {
      io.to(cid).emit('typing', {
        conversationId: cid,
        senderType: 'ai',
        name: 'GEEOOH Assistant',
        isTyping: false
      });
      io.to(cid).emit('chat:ai-error', {
        conversationId: cid,
        code: err.code || 'AI_UNAVAILABLE',
        suggestHandover: true,
        message: "GEEOOH Assistant couldn't reach the AI service right now. Please try again or reach out to Ganiyu directly."
      });
    }
    return {
      aiMessage: null,
      aiError: err.message,
      suggestHandover: true
    };
  }
}

module.exports = {
  handleVisitorAiTurn
};
