const express = require('express');
const adminAuthService = require('../services/adminAuthService');
const runtimeConfigService = require('../services/runtimeConfigService');
const monitoringService = require('../services/monitoringService');
const { setNoStoreHeaders } = require('../middleware/maintenance') || {};

function applyNoStore(res) {
  if (typeof setNoStoreHeaders === 'function') {
    setNoStoreHeaders(res);
  } else {
    res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, proxy-revalidate');
    res.setHeader('Pragma', 'no-cache');
    res.setHeader('Expires', '0');
  }
}

function ensureMonitoringIo(req) {
  if (!monitoringService.getIo()) {
    const appIo = req?.app?.get?.('io');
    if (appIo && appIo.engine) {
      monitoringService.setIo(appIo);
    }
  }
}

// ===== PUBLIC TELEMETRY INGESTION (STRICTLY FRONTEND-ONLY, SANITIZED, RATE-LIMITED) =====
const publicMonitoringRouter = express.Router();

publicMonitoringRouter.post('/client-error', (req, res) => {
  applyNoStore(res);
  const ip = adminAuthService.getClientIp(req);
  const rl = runtimeConfigService.checkRateLimit('public_client_err', ip, 25);
  if (!rl.allowed) {
    res.setHeader('Retry-After', String(rl.retryAfterSec));
    return res.status(429).json({ success: false, message: 'Rate limit exceeded for client telemetry.' });
  }

  const body = req.body && typeof req.body === 'object' ? req.body : {};
  const rawMessage = String(body.message || '').trim();
  if (!rawMessage) {
    return res.status(400).json({ success: false, message: 'Error message is required.' });
  }

  const allowedClientCats = new Set(['frontend', 'api', 'runtime', 'upload', 'chat']);
  const category = allowedClientCats.has(String(body.category || '').toLowerCase())
    ? String(body.category).toLowerCase()
    : 'frontend';
  const allowedClientSev = new Set(['critical', 'error', 'warning']);
  const severity = allowedClientSev.has(String(body.severity || '').toLowerCase())
    ? String(body.severity).toLowerCase()
    : 'error';

  const statusCode = Number.isFinite(Number(body.statusCode)) ? Math.max(0, Math.min(599, Number(body.statusCode))) : null;

  // Enforce source: 'frontend' so visitors can NEVER forge trusted backend error records
  const captured = monitoringService.captureError({
    source: 'frontend',
    category,
    severity,
    module: String(body.module || 'browser').replace(/[^a-zA-Z0-9_.:-]/g, '').slice(0, 48) || 'browser',
    route: String(body.route || '/').slice(0, 180),
    method: String(body.method || '').toUpperCase().slice(0, 10),
    statusCode,
    requestId: req.correlationId || '',
    errorType: String(body.errorType || 'ClientError').replace(/[^a-zA-Z0-9_.-]/g, '').slice(0, 64) || 'ClientError',
    message: rawMessage.slice(0, 500),
    stackTrace: String(body.stackTrace || '').slice(0, 2400),
    context: {
      pagePath: String(body.pagePath || '').split('?')[0].slice(0, 140),
      userAgent: String(req.headers?.['user-agent'] || '').slice(0, 160)
    }
  });

  return res.status(202).json({
    success: true,
    id: captured?.id || null
  });
});

publicMonitoringRouter.post('/vitals', (req, res) => {
  applyNoStore(res);
  const ip = adminAuthService.getClientIp(req);
  const rl = runtimeConfigService.checkRateLimit('public_client_vitals', ip, 40);
  if (!rl.allowed) {
    res.setHeader('Retry-After', String(rl.retryAfterSec));
    return res.status(429).json({ success: false, message: 'Rate limit exceeded.' });
  }

  const body = req.body && typeof req.body === 'object' ? req.body : {};
  const recorded = monitoringService.recordClientVitals({
    path: String(body.path || '/').slice(0, 140),
    ttfbMs: body.ttfbMs,
    domContentLoadedMs: body.domContentLoadedMs,
    loadEventMs: body.loadEventMs,
    fcpMs: body.fcpMs
  });

  return res.status(202).json({
    success: true,
    recorded: Boolean(recorded)
  });
});

// ===== ADMIN MONITORING API (STRICTLY ADMIN / OWNER ROLE ONLY) =====
const adminMonitoringRouter = express.Router();
adminMonitoringRouter.use(adminAuthService.requireRole('admin'));
adminMonitoringRouter.use((_req, res, next) => {
  applyNoStore(res);
  next();
});

adminMonitoringRouter.get('/overview', async (req, res) => {
  try {
    ensureMonitoringIo(req);
    const overview = await monitoringService.getOverview();
    return res.json({ success: true, overview });
  } catch (err) {
    return res.status(500).json({ success: false, message: err?.message || 'Failed to load monitoring overview.' });
  }
});

adminMonitoringRouter.get('/errors', (req, res) => {
  try {
    const data = monitoringService.listErrors(req.query || {});
    return res.json({ success: true, ...data });
  } catch (err) {
    return res.status(500).json({ success: false, message: err?.message || 'Failed to list errors.' });
  }
});

adminMonitoringRouter.get('/errors/:id', (req, res) => {
  const errRec = monitoringService.getErrorById(req.params.id);
  if (!errRec) {
    return res.status(404).json({ success: false, message: 'Error record not found.' });
  }
  return res.json({ success: true, error: errRec });
});

adminMonitoringRouter.patch('/errors/:id/status', (req, res) => {
  const nextStatus = String(req.body?.status || '').toLowerCase();
  const note = String(req.body?.note || '').trim();
  const out = monitoringService.updateErrorStatus(req.params.id, nextStatus, req.user, note);
  if (!out.ok) {
    return res.status(out.status || 400).json({ success: false, message: out.message });
  }
  return res.json({ success: true, error: out.error });
});

adminMonitoringRouter.post('/errors/bulk-resolve', (req, res) => {
  ensureMonitoringIo(req);
  const category = String(req.body?.category || 'all').trim();
  const ids = Array.isArray(req.body?.ids) ? req.body.ids : [];
  const note = String(req.body?.note || '').trim();
  const out = monitoringService.bulkResolveErrors({ category, ids }, req.user, note);
  return res.json({ success: true, ...out });
});

adminMonitoringRouter.post('/errors/:id/notes', (req, res) => {
  const text = String(req.body?.note || req.body?.text || '').trim();
  const out = monitoringService.addErrorNote(req.params.id, text, req.user);
  if (!out.ok) {
    return res.status(out.status || 400).json({ success: false, message: out.message });
  }
  return res.status(201).json({ success: true, note: out.note, error: out.error });
});

adminMonitoringRouter.post('/errors/:id/investigate', async (req, res) => {
  const out = await monitoringService.investigateErrorWithAi(req.params.id, req.user);
  if (!out.ok) {
    return res.status(out.status || 500).json({ success: false, message: out.message });
  }
  return res.json({ success: true, investigation: out.investigation, error: out.error });
});

adminMonitoringRouter.post('/cleanup', (req, res) => {
  const errorDays = req.body?.errorDays;
  const eventDays = req.body?.eventDays;
  const result = monitoringService.runRetentionCleanup({ errorDays, eventDays }, req.user);
  return res.json({ success: true, ...result });
});

adminMonitoringRouter.get('/events', (req, res) => {
  try {
    const data = monitoringService.listEvents(req.query || {});
    return res.json({ success: true, ...data });
  } catch (err) {
    return res.status(500).json({ success: false, message: err?.message || 'Failed to load activity events.' });
  }
});

adminMonitoringRouter.get('/health', async (req, res) => {
  try {
    ensureMonitoringIo(req);
    const health = await monitoringService.getHealthSnapshot({ probeExternal: false });
    return res.json({ success: true, health });
  } catch (err) {
    return res.status(500).json({ success: false, message: err?.message || 'Failed to read health status.' });
  }
});

adminMonitoringRouter.post('/health/check', async (req, res) => {
  try {
    ensureMonitoringIo(req);
    const health = await monitoringService.getHealthSnapshot({ probeExternal: true });
    return res.json({ success: true, health });
  } catch (err) {
    return res.status(500).json({ success: false, message: err?.message || 'Failed running live health probes.' });
  }
});

adminMonitoringRouter.get('/performance', (_req, res) => {
  try {
    const performance = monitoringService.getPerformanceMetrics();
    return res.json({ success: true, performance });
  } catch (err) {
    return res.status(500).json({ success: false, message: err?.message || 'Failed to compute performance metrics.' });
  }
});

adminMonitoringRouter.get('/notifications', (_req, res) => {
  const data = monitoringService.getNotificationPrefs();
  return res.json({ success: true, ...data });
});

adminMonitoringRouter.put('/notifications', (req, res) => {
  const data = monitoringService.updateNotificationPrefs(req.body || {}, req.user);
  return res.json({ success: true, ...data });
});

adminMonitoringRouter.post('/notifications/test', async (req, res) => {
  try {
    const out = await monitoringService.sendTestNotification(req.user);
    return res.json({ success: true, ...out });
  } catch (err) {
    return res.status(500).json({ success: false, message: err?.message || 'Failed sending test alert.' });
  }
});

module.exports = {
  publicMonitoringRouter,
  adminMonitoringRouter
};
