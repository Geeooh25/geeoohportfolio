let mongoose = null;
try {
  mongoose = require('mongoose');
} catch (_) {
  mongoose = null;
}

if (!mongoose) {
  module.exports = null;
} else {
  const cmsStateSchema = new mongoose.Schema(
    {
      _id: { type: String, required: true },
      domain: { type: String, required: true, index: true },
      version: { type: Number, default: 1 },
      revision: { type: Number, default: 1 },
      data: { type: mongoose.Schema.Types.Mixed, default: {} },
      updatedAt: { type: String, default: '' },
      migratedFromJsonAt: { type: String, default: '' },
      initializedAt: { type: String, default: '' },
      initSourceHash: { type: String, default: '' }
    },
    {
      timestamps: false,
      minimize: false,
      collection: 'cms_state'
    }
  );

  module.exports =
    mongoose.models.CmsState ||
    mongoose.model('CmsState', cmsStateSchema);
}
