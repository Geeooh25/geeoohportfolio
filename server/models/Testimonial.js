let mongoose;
try {
  mongoose = require('mongoose');
} catch (_) {
  mongoose = null;
}

if (!mongoose) {
  module.exports = null;
} else {
  const testimonialSchema = new mongoose.Schema(
    {
      name: { type: String, trim: true },
      author: { type: String, trim: true },
      role: { type: String, default: '' },
      company: { type: String, default: '' },
      quote: { type: String, default: '' },
      content: { type: String, default: '' },
      rating: { type: Number, default: 5 },
      impact: mongoose.Schema.Types.Mixed,
      status: { type: String, default: 'approved' },
      approved: { type: Boolean, default: true },
      visible: { type: Boolean, default: true },
      published: { type: Boolean, default: true },
      featured: { type: Boolean, default: false },
      order: { type: Number, default: 0 }
    },
    {
      timestamps: true,
      strict: false,
      collection: 'testimonials'
    }
  );

  module.exports = mongoose.models.Testimonial || mongoose.model('Testimonial', testimonialSchema);
}
