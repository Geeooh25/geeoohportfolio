const express = require('express');
const router = express.Router();
const { requireRole } = require('../middleware/auth');
const blogSyncService = require('../services/blogSyncService');

router.get('/stats', requireRole('admin', 'editor', 'viewer'), async (_req, res) => {
  try {
    const stats = await blogSyncService.getBlogStats();
    return res.json({ success: true, stats });
  } catch (err) {
    console.error('[blogs/stats] Failed to load blog statistics:', err);
    return res.status(err?.status || 500).json({
      success: false,
      message: err?.message || 'Failed to load blog statistics.'
    });
  }
});

router.get('/', requireRole('admin', 'editor', 'viewer'), async (req, res) => {
  const { status, category, search, page, limit } = req.query || {};
  const data = await blogSyncService.listAdminBlogs({
    status: typeof status === 'string' ? status : undefined,
    category: typeof category === 'string' ? category : undefined,
    search: typeof search === 'string' ? search : undefined,
    page: Number(page || 1),
    limit: Number(limit || 50)
  });
  return res.json({ success: true, ...data });
});

router.get('/:id', requireRole('admin', 'editor', 'viewer'), async (req, res) => {
  const blog = await blogSyncService.getAdminBlog(req.params.id);
  if (!blog) {
    return res.status(404).json({ success: false, message: 'Blog post not found.' });
  }
  return res.json({ success: true, blog });
});

router.post('/', requireRole('admin', 'editor'), async (req, res) => {
  try {
    const blog = await blogSyncService.createBlog(req.body || {}, req.user);
    return res.status(201).json({ success: true, blog });
  } catch (err) {
    return res.status(err?.status || 400).json({ success: false, message: err?.message || 'Could not create blog post.' });
  }
});

router.put('/:id', requireRole('admin', 'editor'), async (req, res) => {
  try {
    const blog = await blogSyncService.updateBlog(req.params.id, req.body || {}, req.user);
    if (!blog) {
      return res.status(404).json({ success: false, message: 'Blog post not found.' });
    }
    return res.json({ success: true, blog });
  } catch (err) {
    return res.status(err?.status || 400).json({ success: false, message: err?.message || 'Could not update blog post.' });
  }
});

router.patch('/:id/status', requireRole('admin', 'editor'), async (req, res) => {
  try {
    const patch = { status: req.body?.status };
    if (req.body?.publishedAt !== undefined) patch.publishedAt = req.body.publishedAt;
    const blog = await blogSyncService.updateBlog(req.params.id, patch, req.user);
    if (!blog) {
      return res.status(404).json({ success: false, message: 'Blog post not found.' });
    }
    return res.json({ success: true, blog });
  } catch (err) {
    return res.status(err?.status || 400).json({ success: false, message: err?.message || 'Could not update blog status.' });
  }
});

router.delete('/:id', requireRole('admin'), async (req, res) => {
  const removed = await blogSyncService.deleteBlog(req.params.id, req.user);
  if (!removed) {
    return res.status(404).json({ success: false, message: 'Blog post not found.' });
  }
  return res.json({ success: true, removed });
});

router.patch('/:id/comments/:cid', requireRole('admin', 'editor'), async (req, res) => {
  const action =
    req.body?.approved === false || req.body?.status === 'hide' || req.body?.action === 'hide'
      ? 'hide'
      : 'approve';
  const result = await blogSyncService.moderateBlogComment(req.params.id, req.params.cid, action, req.user);
  if (!result) {
    return res.status(404).json({ success: false, message: 'Comment not found.' });
  }
  return res.json({ success: true, ...result });
});

router.delete('/:id/comments/:cid', requireRole('admin', 'editor'), async (req, res) => {
  const result = await blogSyncService.moderateBlogComment(req.params.id, req.params.cid, 'delete', req.user);
  if (!result) {
    return res.status(404).json({ success: false, message: 'Comment not found.' });
  }
  return res.json({ success: true, ...result });
});

router.delete('/:id/likes', requireRole('admin'), async (req, res) => {
  const blog = await blogSyncService.resetBlogLikes(req.params.id, req.user);
  if (!blog) {
    return res.status(404).json({ success: false, message: 'Blog post not found.' });
  }
  return res.json({ success: true, blog });
});

module.exports = router;
