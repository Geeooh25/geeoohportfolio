const express = require('express');
const router = express.Router();
const { requireRole } = require('../middleware/auth');
const cmsStore = require('../services/cmsStoreService');

router.get('/', (_req, res) => {
  res.json({ success: true, settings: cmsStore.getSettings({ isAdmin: false }) });
});

router.put('/', requireRole('admin'), (req, res) => {
  const settings = cmsStore.updateSettings(req.body || {}, req.user);
  res.json({ success: true, settings });
});

module.exports = router;
