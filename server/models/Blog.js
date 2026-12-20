let mongoose;
try {
  mongoose = require('mongoose');
} catch (_) {
  mongoose = null;
}

if (!mongoose) {
  module.exports = null;
} else {
  const blogSchema = new mongoose.Schema(
    {
      title: { type: String, required: true, trim: true },
      subtitle: { type: String, default: '' },
      slug: { type: String, trim: true, index: true },
      previousSlugs: [String],
      excerpt: { type: String, default: '' },
      content: { type: String, default: '' },
      blocks: [mongoose.Schema.Types.Mixed],
      category: { type: String, default: 'engineering' },
      tags: [String],
      coverImage: { type: String, default: '' },
      coverImageAlt: { type: String, default: '' },
      seoTitle: { type: String, default: '' },
      seoDescription: { type: String, default: '' },
      socialImage: { type: String, default: '' },
      relatedProjects: [String],
      relatedArticles: [String],
      readTime: { type: Number, default: 2 },
      readTimeManual: { type: Boolean, default: false },
      author: mongoose.Schema.Types.Mixed,
      status: { type: String, default: 'published' },
      published: { type: Boolean, default: true },
      featured: { type: Boolean, default: false },
      views: { type: Number, default: 0 },
      likes: { type: Number, default: 0 },
      comments: [mongoose.Schema.Types.Mixed],
      publishedAt: Date
    },
    {
      timestamps: true,
      strict: false,
      collection: 'blogs'
    }
  );

  module.exports = mongoose.models.Blog || mongoose.model('Blog', blogSchema);
}
