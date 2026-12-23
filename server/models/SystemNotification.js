let mongoose;
try {
  mongoose = require('mongoose');
} catch (_) {
  mongoose = null;
}

if (!mongoose) {
  module.exports = null;
} else {
  const systemNotificationSchema = new mongoose.Schema(
    {
      _id: { type: String, required: true },
      category: {
        type: String,
        enum: ['ai_handover', 'security', 'system_error', 'delivery_failure', 'admin_event'],
        required: true,
        index: true
      },
      severity: {
        type: String,
        enum: ['info', 'warning', 'error', 'critical', 'security'],
        default: 'info'
      },
      status: {
        type: String,
        enum: ['new', 'acknowledged', 'dismissed'],
        default: 'new',
        index: true
      },
      title: { type: String, required: true },
      message: { type: String, default: '' },
      conversationId: { type: String, default: null },
      shortRef: { type: String, default: null },
      sourceModule: { type: String, default: '' },
      actorEmail: { type: String, default: '' },
      metadata: { type: mongoose.Schema.Types.Mixed, default: {} },
      dedupeKey: { type: String, index: true, sparse: true },
      acknowledgedAt: { type: Date, default: null },
      acknowledgedBy: { name: String, email: String },
      dismissedAt: { type: Date, default: null },
      dismissedBy: { name: String, email: String }
    },
    { timestamps: true }
  );

  module.exports = mongoose.models.SystemNotification || mongoose.model('SystemNotification', systemNotificationSchema);
}
