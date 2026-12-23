let mongoose = null;
try {
  mongoose = require('mongoose');
} catch (_) {
  mongoose = null;
}

if (!mongoose) {
  module.exports = null;
} else {
  const authSecurityStateSchema = new mongoose.Schema(
    {
      _id: { type: String, required: true },
      state: { type: mongoose.Schema.Types.Mixed, default: {} },
      updatedAt: { type: String, default: '' }
    },
    {
      timestamps: false,
      collection: 'auth_security_state'
    }
  );

  module.exports =
    mongoose.models.AuthSecurityState ||
    mongoose.model('AuthSecurityState', authSecurityStateSchema);
}
