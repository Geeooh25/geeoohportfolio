let mongoose;
try {
  mongoose = require('mongoose');
} catch (_) {
  mongoose = null;
}

if (!mongoose) {
  module.exports = null;
} else {
  const projectSchema = new mongoose.Schema(
    {
      title: { type: String, required: true, trim: true },
      slug: { type: String, trim: true, index: true },
      category: { type: String, default: 'fullstack' },
      description: { type: String, default: '' },
      longDescription: { type: String, default: '' },
      purpose: { type: String, default: '' },
      inspiration: { type: String, default: '' },
      personalNote: { type: String, default: '' },
      technologies: [String],
      tags: [String],
      contributions: [String],
      features: [mongoose.Schema.Types.Mixed],
      challenges: [mongoose.Schema.Types.Mixed],
      timelineSteps: [mongoose.Schema.Types.Mixed],
      impact: mongoose.Schema.Types.Mixed,
      credentials: mongoose.Schema.Types.Mixed,
      clientFeedback: mongoose.Schema.Types.Mixed,
      images: [mongoose.Schema.Types.Mixed],
      stats: {
        stars: { type: Number, default: 0 },
        forks: { type: Number, default: 0 },
        views: { type: Number, default: 0 }
      },
      links: {
        live: String,
        github: String,
        demo: String
      },
      timeline: mongoose.Schema.Types.Mixed,
      role: String,
      duration: String,
      status: { type: String, default: 'published' },
      published: { type: Boolean, default: true },
      featured: { type: Boolean, default: false },
      order: { type: Number, default: 0 }
    },
    {
      timestamps: true,
      strict: false,
      collection: 'projects'
    }
  );

  module.exports = mongoose.models.Project || mongoose.model('Project', projectSchema);
}
