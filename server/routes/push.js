const express = require('express');
const router = express.Router();
const { requireRole } = require('../middleware/auth');
const { setNoStoreHeaders } = require('../middleware/maintenance');
const pushService = require('../services/pushService');

router.get('/vapid-public-key', requireRole('admin', 'editor', 'viewer'), (_req, res) => {
  setNoStoreHeaders(res);
  return res.json({
    success: true,
    configured: pushService.isPushConfigured(),
    publicKey: pushService.getVapidPublicKey()
  });
});

router.get('/preferences', requireRole('admin', 'editor', 'viewer'), (req, res) => {
  setNoStoreHeaders(res);
  return res.json({
    success: true,
    configured: pushService.isPushConfigured(),
    publicKey: pushService.getVapidPublicKey(),
    ...pushService.getUserPushState(req.user?.email)
  });
});

router.post('/subscribe', requireRole('admin', 'editor', 'viewer'), (req, res) => {
  const out = pushService.saveSubscription(
    req.user?.email,
    req.user?.role,
    req.body?.subscription || req.body,
    {
      deviceLabel: req.body?.deviceLabel,
      userAgent: req.headers['user-agent'],
      preferences: req.body?.preferences || req.body?.prefs || null
    }
  );
  if (!out.ok) {
    return res.status(out.status || 400).json({ success: false, message: out.message });
  }
  return res.json({ success: true, ...out.state });
});

router.post('/unsubscribe', requireRole('admin', 'editor', 'viewer'), (req, res) => {
  const out = pushService.removeSubscription(req.user?.email, req.body?.endpoint || '');
  if (!out.ok) {
    return res.status(out.status || 400).json({ success: false, message: out.message });
  }
  return res.json({ success: true, ...out.state });
});

router.put('/preferences', requireRole('admin', 'editor', 'viewer'), (req, res) => {
  const out = pushService.updatePreferences(req.user?.email, req.user?.role, req.body || {});
  if (!out.ok) {
    return res.status(out.status || 400).json({ success: false, message: out.message });
  }
  return res.json({ success: true, ...out.state });
});

router.post('/test', requireRole('admin', 'editor', 'viewer'), async (req, res) => {
  const out = await pushService.sendTestPush(req.user?.email, req.app?.get('io'));
  return res.status(out.ok ? 200 : 400).json({ success: Boolean(out.ok), ...out });
});

module.exports = router;
