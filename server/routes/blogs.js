const express = require('express');
const router = express.Router();
const { requireRole } = require('../middleware/auth');
const cmsStore = require('../services/cmsStoreService');

function isMongoReady() {
  try {
    const mongoose = require('mongoose');
    return Boolean(mongoose.connection && mongoose.connection.readyState === 1);
  } catch (_) {
    return false;
  }
}

async function getMergedAdminBlogs() {
  const jsonAll = cmsStore.listBlogs({ includeDrafts: true, page: 1, limit: 500 }).blogs || [];
  if (!isMongoReady()) return jsonAll;
  try {
    const Blog = require('../models/Blog');
    if (!Blog || typeof Blog.find !== 'function') return jsonAll;
    const mongoDocs = await Blog.find({}).lean();
    if (!Array.isArray(mongoDocs) || mongoDocs.length === 0) return jsonAll;

    const bySlug = new Map();
    mongoDocs.forEach((raw, idx) => {
      const norm = cmsStore.normalizeStoredBlog(raw, idx);
      if (!norm) return;
      const comments = Array.isArray(norm.comments) ? norm.comments : [];
      bySlug.set(String(norm.slug || norm._id), {
        ...norm,
        commentsCount: comments.filter((c) => c && c.approved !== false).length
      });
    });
    for (const b of jsonAll) bySlug.set(String(b.slug || b._id), b);
    return Array.from(bySlug.values()).sort(
      (a, b) => new Date(b.publishedAt || b.createdAt || 0).getTime() - new Date(a.publishedAt || a.createdAt || 0).getTime()
    );
  } catch (_) {
    return jsonAll;
  }
}

router.get('/stats', requireRole('admin', 'editor', 'viewer'), async (_req, res) => {
  if (!isMongoReady()) {
    return res.json({ success: true, stats: cmsStore.getBlogStats() });
  }
  const blogs = await getMergedAdminBlogs();
  return res.json({
    success: true,
    stats: {
      total: blogs.length,
      published: blogs.filter(cmsStore.isBlogPublished).length,
      drafts: blogs.filter((b) => !cmsStore.isBlogPublished(b)).length,
      totalViews: blogs.reduce((sum, b) => sum + Number(b.views || 0), 0),
      totalLikes: blogs.reduce((sum, b) => sum + Number(b.likes || 0), 0),
      totalComments: blogs.reduce((sum, b) => sum + Number((b.comments || []).length), 0)
    }
  });
});

router.get('/', requireRole('admin', 'editor', 'viewer'), async (req, res) => {
  const { status, category, search, page, limit } = req.query || {};
  if (!isMongoReady()) {
    const data = cmsStore.listBlogs({
      includeDrafts: true,
      category: typeof category === 'string' ? category : undefined,
      search: typeof search === 'string' ? search : undefined,
      page: Number(page || 1),
      limit: Number(limit || 50)
    });
    if (status && status !== 'all') {
      data.blogs = data.blogs.filter((b) => b.status === status);
    }
    return res.json({ success: true, ...data });
  }
  let items = await getMergedAdminBlogs();
  if (category && category !== 'all') {
    const cLow = String(category).toLowerCase();
    items = items.filter((b) => String(b.category || '').toLowerCase() === cLow);
  }
  if (search) {
    const q = String(search).toLowerCase().trim();
    items = items.filter(
      (b) =>
        (b.title || '').toLowerCase().includes(q) ||
        (b.excerpt || '').toLowerCase().includes(q) ||
        (b.category || '').toLowerCase().includes(q)
    );
  }
  if (status && status !== 'all') {
    items = items.filter((b) => b.status === status);
  }
  const safeLimit = Math.max(1, Math.min(100, Number(limit || 50)));
  const safePage = Math.max(1, Number(page || 1));
  const start = (safePage - 1) * safeLimit;
  res.json({
    success: true,
    blogs: items.slice(start, start + safeLimit),
    total: items.length,
    page: safePage,
    pages: Math.max(1, Math.ceil(items.length / safeLimit))
  });
});

router.get('/:id', requireRole('admin', 'editor', 'viewer'), async (req, res) => {
  let blog = cmsStore.getBlogBySlugOrId(req.params.id, { includeDrafts: true });
  if (!blog && isMongoReady()) {
    try {
      const Blog = require('../models/Blog');
      const target = String(req.params.id || '');
      const query = /^[a-f0-9]{24}$/i.test(target) ? { $or: [{ _id: target }, { slug: target }] } : { slug: target };
      const found = Blog ? await Blog.findOne(query).lean() : null;
      if (found) blog = cmsStore.normalizeStoredBlog(found);
    } catch (_) {}
  }
  if (!blog) {
    return res.status(404).json({ success: false, message: 'Blog post not found.' });
  }
  res.json({ success: true, blog });
});

router.post('/', requireRole('admin', 'editor'), (req, res) => {
  try {
    const blog = cmsStore.createBlog(req.body || {}, req.user);
    res.status(201).json({ success: true, blog });
  } catch (err) {
    res.status(400).json({ success: false, message: err?.message || 'Could not create blog post.' });
  }
});

router.put('/:id', requireRole('admin', 'editor'), (req, res) => {
  const blog = cmsStore.updateBlog(req.params.id, req.body || {}, req.user);
  if (!blog) {
    return res.status(404).json({ success: false, message: 'Blog post not found.' });
  }
  res.json({ success: true, blog });
});

router.patch('/:id/status', requireRole('admin', 'editor'), (req, res) => {
  const blog = cmsStore.updateBlog(req.params.id, { status: req.body?.status }, req.user);
  if (!blog) {
    return res.status(404).json({ success: false, message: 'Blog post not found.' });
  }
  res.json({ success: true, blog });
});

router.delete('/:id', requireRole('admin'), async (req, res) => {
  const removed = cmsStore.deleteBlog(req.params.id, req.user);
  if (isMongoReady()) {
    try {
      const Blog = require('../models/Blog');
      const target = String(req.params.id || '');
      const query = /^[a-f0-9]{24}$/i.test(target)
        ? { $or: [{ _id: target }, { slug: target }, ...(removed?.slug ? [{ slug: removed.slug }] : [])] }
        : { $or: [{ slug: target }, ...(removed?.slug ? [{ slug: removed.slug }] : [])] };
      if (Blog) await Blog.deleteMany(query);
    } catch (_) {}
  }
  if (!removed) {
    return res.status(404).json({ success: false, message: 'Blog post not found.' });
  }
  res.json({ success: true, removed });
});

router.patch('/:id/comments/:cid', requireRole('admin', 'editor'), (req, res) => {
  const action =
    req.body?.approved === false || req.body?.status === 'hide' || req.body?.action === 'hide'
      ? 'hide'
      : 'approve';
  const result = cmsStore.moderateBlogComment(req.params.id, req.params.cid, action, req.user);
  if (!result) {
    return res.status(404).json({ success: false, message: 'Comment not found.' });
  }
  res.json({ success: true, ...result });
});

router.delete('/:id/comments/:cid', requireRole('admin', 'editor'), (req, res) => {
  const result = cmsStore.moderateBlogComment(req.params.id, req.params.cid, 'delete', req.user);
  if (!result) {
    return res.status(404).json({ success: false, message: 'Comment not found.' });
  }
  res.json({ success: true, ...result });
});

router.delete('/:id/likes', requireRole('admin'), (req, res) => {
  const blog = cmsStore.resetBlogLikes(req.params.id, req.user);
  if (!blog) {
    return res.status(404).json({ success: false, message: 'Blog post not found.' });
  }
  res.json({ success: true, blog });
});

module.exports = router;
