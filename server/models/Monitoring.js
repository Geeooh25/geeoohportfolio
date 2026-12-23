let mongoose = null;
try {
  mongoose = require('mongoose');
} catch (_) {
  mongoose = null;
}

if (!mongoose) {
  module.exports = null;
} else {
  const ErrorNoteSchema = new mongoose.Schema(
    {
      id: { type: String, required: true },
      text: { type: String, required: true },
      author: { type: String, default: 'Admin' },
      authorRole: { type: String, default: 'admin' },
      at: { type: String, required: true }
    },
    { _id: false }
  );

  const ErrorOccurrenceSchema = new mongoose.Schema(
    {
      at: { type: String, required: true },
      requestId: { type: String, default: '' },
      statusCode: { type: Number, default: null },
      route: { type: String, default: '' },
      method: { type: String, default: '' },
      environment: { type: String, default: 'development' },
      message: { type: String, default: '' },
      stackTrace: { type: String, default: '' }
    },
    { _id: false }
  );

  const MonitoringErrorGroupSchema = new mongoose.Schema(
    {
      id: { type: String, required: true, unique: true, index: true },
      fingerprint: { type: String, required: true, unique: true, index: true },
      incidentKey: { type: String, default: '', index: true },
      title: { type: String, required: true },
      message: { type: String, required: true },
      errorType: { type: String, default: 'Error' },
      severity: { type: String, default: 'error', index: true },
      category: { type: String, default: 'backend', index: true },
      source: { type: String, default: 'backend', index: true },
      module: { type: String, default: 'core', index: true },
      route: { type: String, default: '' },
      method: { type: String, default: '' },
      statusCode: { type: Number, default: null },
      environment: { type: String, default: 'development', index: true },
      requestId: { type: String, default: '' },
      stackTrace: { type: String, default: '' },
      context: { type: mongoose.Schema.Types.Mixed, default: null },
      occurrenceCount: { type: Number, default: 1 },
      firstSeenAt: { type: String, required: true, index: true },
      lastSeenAt: { type: String, required: true, index: true },
      isFirstSeen: { type: Boolean, default: true },
      isRecurring: { type: Boolean, default: false },
      status: { type: String, default: 'open', index: true },
      resolvedAt: { type: String, default: null },
      resolvedBy: { type: String, default: null },
      resolutionTimeMs: { type: Number, default: null },
      reopenCount: { type: Number, default: 0 },
      lastReopenedAt: { type: String, default: null },
      occurrences: { type: [ErrorOccurrenceSchema], default: [] },
      notes: { type: [ErrorNoteSchema], default: [] },
      aiInvestigation: { type: mongoose.Schema.Types.Mixed, default: null }
    },
    {
      timestamps: true,
      collection: 'monitoring_errors'
    }
  );

  const MonitoringEventSchema = new mongoose.Schema(
    {
      id: { type: String, required: true, unique: true, index: true },
      level: { type: String, default: 'info', index: true },
      category: { type: String, default: 'system', index: true },
      source: { type: String, default: 'backend' },
      module: { type: String, default: 'core' },
      action: { type: String, default: 'event' },
      title: { type: String, required: true },
      message: { type: String, default: '' },
      actor: { type: mongoose.Schema.Types.Mixed, default: null },
      route: { type: String, default: '' },
      requestId: { type: String, default: '' },
      metadata: { type: mongoose.Schema.Types.Mixed, default: null },
      createdAt: { type: String, required: true, index: true }
    },
    {
      timestamps: false,
      collection: 'monitoring_events'
    }
  );

  const MonitoringConfigSchema = new mongoose.Schema(
    {
      key: { type: String, required: true, unique: true },
      notificationPrefs: { type: mongoose.Schema.Types.Mixed, default: {} },
      retention: { type: mongoose.Schema.Types.Mixed, default: {} },
      serviceHistory: { type: mongoose.Schema.Types.Mixed, default: {} },
      cooldownMap: { type: mongoose.Schema.Types.Mixed, default: {} },
      incidents: { type: mongoose.Schema.Types.Mixed, default: {} },
      updatedAt: { type: String, default: '' }
    },
    {
      timestamps: false,
      collection: 'monitoring_config'
    }
  );

  const MonitoringErrorGroup =
    mongoose.models.MonitoringErrorGroup ||
    mongoose.model('MonitoringErrorGroup', MonitoringErrorGroupSchema);
  const MonitoringEvent =
    mongoose.models.MonitoringEvent ||
    mongoose.model('MonitoringEvent', MonitoringEventSchema);
  const MonitoringConfig =
    mongoose.models.MonitoringConfig ||
    mongoose.model('MonitoringConfig', MonitoringConfigSchema);

  module.exports = {
    MonitoringErrorGroup,
    MonitoringEvent,
    MonitoringConfig
  };
}
