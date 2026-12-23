let mongoose;
try {
  mongoose = require('mongoose');
} catch (_) {
  mongoose = null;
}

if (!mongoose) {
  module.exports = null;
} else {
  const conversationSchema = new mongoose.Schema({
    conversationId: {
      type: String,
      required: true,
      unique: true,
      index: true
    },
    contactRef: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Contact',
      index: true
    },
    guestId: {
      type: String,
      index: true
    },
    channel: {
      type: String,
      enum: ['website', 'whatsapp', 'telegram', 'email', 'dashboard', 'contact', 'contact_form', 'other'],
      default: 'website'
    },
    status: {
      type: String,
      enum: [
        'ai_active',
        'requested',
        'waiting',
        'human_active',
        'resolved',
        'returned_to_ai',
        'closed'
      ],
      default: 'ai_active',
      index: true
    },
    handoverState: {
      type: String,
      enum: ['none', 'consent_pending', 'requested', 'waiting', 'active', 'resolved'],
      default: 'none'
    },
    consentMode: {
      type: String,
      enum: ['none', 'full_history', 'selected_or_summary', 'summary_plus_latest', 'declined'],
      default: 'none'
    },
    consentedMessageIds: {
      type: [String],
      default: []
    },
    approvedSummary: {
      type: String,
      default: ''
    },
    sharedHistorySnapshot: {
      type: [mongoose.Schema.Types.Mixed],
      default: []
    },
    consentRevokedAt: {
      type: Date
    },
    assignedOwner: {
      type: Boolean,
      default: false
    },
    workflowStatus: {
      type: String,
      enum: ['active', 'waiting_visitor', 'waiting_team', 'resolved'],
      default: 'active'
    },
    hasHumanHandover: {
      type: Boolean,
      default: false
    },
    assignedTo: {
      id: { type: String },
      name: { type: String },
      email: { type: String, lowercase: true, trim: true }
    },
    visitorName: {
      type: String,
      trim: true,
      default: 'Website Visitor'
    },
    visitorEmail: {
      type: String,
      trim: true,
      lowercase: true
    },
    visitorPhone: {
      type: String,
      trim: true
    },
    pageUrl: {
      type: String,
      trim: true
    },
    unreadCount: {
      type: Number,
      default: 0
    },
    lastMessageText: {
      type: String,
      default: ''
    },
    lastMessageSender: {
      type: String,
      enum: ['visitor', 'ai', 'admin', 'system'],
      default: 'ai'
    },
    lastMessageAt: {
      type: Date,
      default: Date.now,
      index: true
    },
    aiSummary: {
      type: String,
      default: ''
    },
    activeOwnerChannel: {
      type: String,
      enum: ['dashboard', 'telegram', 'whatsapp', 'email', null],
      default: null
    },
    ownerChannelStatus: {
      type: mongoose.Schema.Types.Mixed,
      default: {}
    },
    whatsappLink: {
      tokenHash: { type: String, index: true, sparse: true },
      expiresAt: { type: Date },
      linkedAt: { type: Date },
      status: { type: String, enum: ['none', 'pending', 'linked'], default: 'none' }
    },
    metadata: {
      type: mongoose.Schema.Types.Mixed,
      default: {}
    }
  }, {
    timestamps: true
  });

  conversationSchema.index({ status: 1, lastMessageAt: -1 });

  module.exports = mongoose.models.Conversation || mongoose.model('Conversation', conversationSchema);
}
