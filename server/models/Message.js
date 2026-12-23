let mongoose;
try {
  mongoose = require('mongoose');
} catch (_) {
  mongoose = null;
}

if (!mongoose) {
  module.exports = null;
} else {
  const messageSchema = new mongoose.Schema({
    conversationId: {
      type: String,
      required: true,
      index: true
    },
    conversationRef: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Conversation',
      index: true
    },
    contactRef: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Contact'
    },
    sender: {
      name: String,
      email: String,
      ip: String
    },
    senderType: {
      type: String,
      enum: ['visitor', 'ai', 'admin', 'system'],
      default: 'visitor',
      index: true
    },
    content: {
      type: String,
      default: ''
    },
    type: {
      type: String,
      enum: ['text', 'file', 'image', 'video', 'audio', 'other', 'visitor', 'admin', 'ai', 'system'],
      default: 'visitor'
    },
    fileUrl: String,
    fileName: String,
    read: {
      type: Boolean,
      default: false
    },
    readAt: Date,
    replied: {
      type: Boolean,
      default: false
    },
    repliedAt: Date,
    replyContent: String,
    source: {
      type: String,
      enum: ['website', 'contact', 'contact_form', 'dashboard', 'team', 'whatsapp', 'telegram', 'email', 'ai', 'instagram', 'twitter', 'linkedin', 'other'],
      default: 'website'
    },
    clientMessageId: {
      type: String,
      trim: true
    },
    providerMessageId: {
      type: String,
      trim: true
    },
    delivered: {
      type: Boolean,
      default: false
    },
    deliveryStatus: {
      type: String,
      enum: ['pending', 'sent', 'delivered', 'read', 'failed'],
      default: 'sent'
    },
    metadata: {
      userAgent: String,
      platform: String,
      location: String,
      model: String,
      provider: String
    }
  }, {
    timestamps: true
  });

  messageSchema.index(
    { conversationId: 1, clientMessageId: 1 },
    { unique: true, partialFilterExpression: { clientMessageId: { $type: 'string' } } }
  );
  messageSchema.index(
    { source: 1, providerMessageId: 1 },
    { unique: true, partialFilterExpression: { providerMessageId: { $type: 'string' } } }
  );

  module.exports = mongoose.models.Message || mongoose.model('Message', messageSchema);
}
