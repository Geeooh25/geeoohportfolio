let mongoose;
try {
  mongoose = require('mongoose');
} catch (_) {
  mongoose = null;
}

if (!mongoose) {
  module.exports = null;
} else {
  const HandoverRequestSchema = new mongoose.Schema(
    {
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
      shortRef: {
        type: String,
        required: true,
        index: true
      },
      requestedBy: {
        type: String,
        enum: ['visitor', 'ai_suggestion', 'admin'],
        default: 'visitor'
      },
      reason: {
        type: String,
        trim: true,
        maxlength: 1000
      },
      visitorName: {
        type: String,
        trim: true,
        default: 'Website Visitor'
      },
      visitorContact: {
        email: { type: String, trim: true, lowercase: true },
        phone: { type: String, trim: true },
        preferredMethod: {
          type: String,
          enum: ['website_chat', 'email', 'whatsapp', 'any'],
          default: 'website_chat'
        },
        note: { type: String, trim: true, maxlength: 500 }
      },
      consentMode: {
        type: String,
        enum: ['none', 'full_history', 'selected_or_summary', 'summary_plus_latest', 'declined'],
        default: 'none'
      },
      consentedAt: {
        type: Date
      },
      consentRevokedAt: {
        type: Date
      },
      consentedMessageIds: {
        type: [String],
        default: []
      },
      summary: {
        type: String,
        maxlength: 2000
      },
      sharedHistorySnapshot: {
        type: [mongoose.Schema.Types.Mixed],
        default: []
      },
      latestMessage: {
        type: String,
        maxlength: 2000
      },
      status: {
        type: String,
        enum: ['consent_pending', 'requested', 'waiting', 'active', 'resolved', 'returned_to_ai', 'cancelled'],
        default: 'consent_pending',
        index: true
      },
      claimedByChannel: {
        type: String,
        enum: ['none', 'dashboard', 'telegram', 'whatsapp', 'email'],
        default: 'none'
      },
      claimedAt: {
        type: Date
      },
      resolvedAt: {
        type: Date
      }
    },
    {
      timestamps: true
    }
  );

  HandoverRequestSchema.index({ conversationId: 1, createdAt: -1 });

  module.exports = mongoose.models.HandoverRequest || mongoose.model('HandoverRequest', HandoverRequestSchema);
}
