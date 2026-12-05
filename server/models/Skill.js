let mongoose;
try {
  mongoose = require('mongoose');
} catch (_) {
  mongoose = null;
}

if (!mongoose) {
  module.exports = null;
} else {
  const skillSchema = new mongoose.Schema(
    {
      name: { type: String, trim: true },
      title: { type: String, trim: true },
      level: { type: Number, default: 80 },
      proficiency: { type: Number },
      category: { type: String, default: 'frontend' },
      icon: { type: String, default: 'code' },
      order: { type: Number, default: 0 },
      visible: { type: Boolean, default: true },
      published: { type: Boolean, default: true }
    },
    {
      timestamps: true,
      strict: false,
      collection: 'skills'
    }
  );

  module.exports = mongoose.models.Skill || mongoose.model('Skill', skillSchema);
}
