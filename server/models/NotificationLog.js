let mongoose;
try {
  mongoose = require('mongoose');
} catch (_) {
  mongoose = null;
}

if (!mongoose) {
  module.exports = null;
} else {
  const NotificationLogSchema = new mongoose.Schema(
    {
      conversationId: {
        type: String,
        required: true,
        index: true
      },
      handoverRequestRef: {
        type: mongoose.Schema.Types.ObjectId,
        ref: 'HandoverRequest',
        index: true
      },
      shortRef: {
        type: String,
        index: true
      },
      eventKey: {
        type: String,
        required: true,
        unique: true
      },
      channel: {
        type: String,
        enum: ['dashboard', 'email', 'telegram', 'whatsapp'],
        required: true,
        index: true
      },
      status: {
        type: String,
        enum: ['pending', 'sent', 'failed', 'skipped'],
        default: 'pending',
        index: true
      },
      providerMessageId: {
        type: String,
        index: true,
        sparse: true
      },
      recipient: {
        type: String
      },
      errorMessage: {
        type: String
      },
      metadata: {
        type: mongoose.Schema.Types.Mixed
      }
    },
    {
      timestamps: true
    }
  );

  NotificationLogSchema.index({ channel: 1, providerMessageId: 1 });

  module.exports = mongoose.models.NotificationLog || mongoose.model('NotificationLog', NotificationLogSchema);
}
