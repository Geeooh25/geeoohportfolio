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

router.get('/', requireRole('admin', 'editor', 'viewer'), async (req, res) => {
  const category = typeof req.query.category === 'string' ? req.query.category : undefined;
  const jsonProjects = cmsStore.listProjects({ includeDrafts: true, category });
  if (!isMongoReady()) {
    return res.json({ success: true, projects: jsonProjects });
  }
  try {
    const Project = require('../models/Project');
    if (Project && typeof Project.find === 'function') {
      const mongoDocs = await Project.find({}).lean();
      const mergedBySlug = new Map();
      for (const raw of mongoDocs) {
        const slug = String(raw.slug || cmsStore.slugify(raw.title || raw._id));
        const rawStatus = typeof raw.status === 'string' ? raw.status.trim().toLowerCase() : '';
        const status = ['draft', 'published', 'archived'].includes(rawStatus)
          ? rawStatus
          : (raw.published === false ? 'draft' : 'published');
        if (category && category !== 'all' && String(raw.category || '').toLowerCase() !== category.toLowerCase()) continue;
        mergedBySlug.set(slug, {
          ...raw,
          _id: String(raw._id),
          slug,
          status
        });
      }
      for (const p of jsonProjects) mergedBySlug.set(String(p.slug || p._id), p);
      return res.json({ success: true, projects: Array.from(mergedBySlug.values()) });
    }
  } catch (_) {}
  res.json({ success: true, projects: jsonProjects });
});

router.patch('/reorder', requireRole('admin', 'editor'), (req, res) => {
  const projects = cmsStore.reorderProjects(req.body?.orderedIds || [], req.user);
  res.json({ success: true, projects });
});

router.get('/:id', requireRole('admin', 'editor', 'viewer'), async (req, res) => {
  let project = cmsStore.getProjectBySlugOrId(req.params.id, { includeDrafts: true });
  if (!project && isMongoReady()) {
    try {
      const Project = require('../models/Project');
      const target = String(req.params.id || '');
      const query = /^[a-f0-9]{24}$/i.test(target) ? { $or: [{ _id: target }, { slug: target }] } : { slug: target };
      const found = Project ? await Project.findOne(query).lean() : null;
      if (found) project = { ...found, _id: String(found._id) };
    } catch (_) {}
  }
  if (!project) {
    return res.status(404).json({ success: false, message: 'Project not found.' });
  }
  res.json({ success: true, project });
});

router.post('/', requireRole('admin', 'editor'), (req, res) => {
  try {
    const project = cmsStore.createProject(req.body || {}, req.user);
    res.status(201).json({ success: true, project });
  } catch (err) {
    res.status(400).json({ success: false, message: err?.message || 'Failed to create project.' });
  }
});

router.put('/:id', requireRole('admin', 'editor'), (req, res) => {
  const project = cmsStore.updateProject(req.params.id, req.body || {}, req.user);
  if (!project) {
    return res.status(404).json({ success: false, message: 'Project not found.' });
  }
  res.json({ success: true, project });
});

router.delete('/:id', requireRole('admin'), async (req, res) => {
  const removed = cmsStore.deleteProject(req.params.id, req.user);
  if (isMongoReady()) {
    try {
      const Project = require('../models/Project');
      const target = String(req.params.id || '');
      const query = /^[a-f0-9]{24}$/i.test(target)
        ? { $or: [{ _id: target }, { slug: target }, ...(removed?.slug ? [{ slug: removed.slug }] : [])] }
        : { $or: [{ slug: target }, ...(removed?.slug ? [{ slug: removed.slug }] : [])] };
      if (Project) await Project.deleteMany(query);
    } catch (_) {}
  }
  if (!removed) {
    return res.status(404).json({ success: false, message: 'Project not found.' });
  }
  res.json({ success: true, removed });
});

module.exports = router;
