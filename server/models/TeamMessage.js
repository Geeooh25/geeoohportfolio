let mongoose;
try {
  mongoose = require('mongoose');
} catch (_) {
  mongoose = null;
}

if (!mongoose) {
  module.exports = null;
} else {
  const teamMessageSchema = new mongoose.Schema(
    {
      _id: { type: String, required: true },
      conversationId: { type: String, required: true, index: true },
      sender: {
        id: { type: String },
        email: { type: String, required: true, lowercase: true, trim: true },
        name: { type: String, required: true },
        role: { type: String, default: 'viewer' }
      },
      content: { type: String, default: '' },
      attachments: [
        {
          url: String,
          name: String,
          mimeType: String,
          size: Number
        }
      ],
      clientMessageId: { type: String, index: true, sparse: true },
      deliveredTo: [{ email: String, at: Date }],
      readBy: [{ email: String, at: Date }],
      deliveryStatus: {
        type: String,
        enum: ['pending', 'sent', 'delivered', 'read', 'failed'],
        default: 'sent'
      }
    },
    { timestamps: true }
  );

  teamMessageSchema.index({ conversationId: 1, createdAt: 1 });
  module.exports = mongoose.models.TeamMessage || mongoose.model('TeamMessage', teamMessageSchema);
}
