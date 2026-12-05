let mongoose;
try {
  mongoose = require('mongoose');
} catch (_) {
  mongoose = null;
}

if (!mongoose) {
  module.exports = null;
} else {
  const experienceSchema = new mongoose.Schema(
    {
      type: { type: String, default: 'work' },
      title: { type: String, trim: true },
      role: { type: String, trim: true },
      organization: { type: String, trim: true },
      company: { type: String, trim: true },
      location: { type: String, default: '' },
      startDate: { type: String, default: '' },
      endDate: { type: String, default: '' },
      current: { type: Boolean, default: false },
      description: { type: String, default: '' },
      skills: [String],
      achievements: [String],
      color: { type: String, default: '' },
      order: { type: Number, default: 0 },
      visible: { type: Boolean, default: true },
      published: { type: Boolean, default: true }
    },
    {
      timestamps: true,
      strict: false,
      collection: 'experiences'
    }
  );

  module.exports = mongoose.models.Experience || mongoose.model('Experience', experienceSchema);
}
