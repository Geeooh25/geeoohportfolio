const express = require('express');
const router = express.Router();
const { requireRole } = require('../middleware/auth');
const { setNoStoreHeaders } = require('../middleware/maintenance');
const projectSyncService = require('../services/projectSyncService');

router.get('/', requireRole('admin', 'editor', 'viewer'), async (req, res) => {
  setNoStoreHeaders(res);
  try {
    const category = typeof req.query.category === 'string' ? req.query.category : undefined;
    const projects = await projectSyncService.listAdminProjects({ category });
    return res.json({ success: true, projects });
  } catch (err) {
    return res.status(err?.status || 500).json({ success: false, message: err?.message || 'Unable to load projects.' });
  }
});

router.patch('/reorder', requireRole('admin', 'editor'), async (req, res) => {
  setNoStoreHeaders(res);
  try {
    const projects = await projectSyncService.reorderProjects(req.body?.orderedIds || [], req.user);
    return res.json({ success: true, projects });
  } catch (err) {
    return res.status(err?.status || 400).json({ success: false, message: err?.message || 'Failed to reorder projects.' });
  }
});

router.get('/:id', requireRole('admin', 'editor', 'viewer'), async (req, res) => {
  setNoStoreHeaders(res);
  const project = await projectSyncService.getAdminProject(req.params.id);
  if (!project) {
    return res.status(404).json({ success: false, message: 'Project not found.' });
  }
  return res.json({ success: true, project });
});

router.post('/', requireRole('admin', 'editor'), async (req, res) => {
  setNoStoreHeaders(res);
  try {
    const project = await projectSyncService.createProject(req.body || {}, req.user);
    return res.status(201).json({ success: true, project });
  } catch (err) {
    return res.status(err?.status || 400).json({ success: false, message: err?.message || 'Failed to create project.' });
  }
});

router.put('/:id', requireRole('admin', 'editor'), async (req, res) => {
  setNoStoreHeaders(res);
  try {
    const project = await projectSyncService.updateProject(req.params.id, req.body || {}, req.user);
    if (!project) {
      return res.status(404).json({ success: false, message: 'Project not found.' });
    }
    return res.json({ success: true, project });
  } catch (err) {
    return res.status(err?.status || 400).json({ success: false, message: err?.message || 'Failed to update project.' });
  }
});

router.delete('/:id', requireRole('admin'), async (req, res) => {
  setNoStoreHeaders(res);
  try {
    const removed = await projectSyncService.deleteProject(req.params.id, req.user);
    if (!removed) {
      return res.status(404).json({ success: false, message: 'Project not found.' });
    }
    return res.json({ success: true, removed });
  } catch (err) {
    return res.status(err?.status || 500).json({ success: false, message: err?.message || 'Failed to delete project.' });
  }
});

module.exports = router;
