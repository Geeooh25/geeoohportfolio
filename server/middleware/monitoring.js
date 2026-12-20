const crypto = require('crypto');
const monitoringService = require('../services/monitoringService');

function inferModuleFromPath(reqPath = '') {
  const p = String(reqPath || '').toLowerCase();
  if (p.includes('/auth/')) return 'auth';
  if (p.includes('/ai/') || p.includes('/ai-preview') || p.includes('/voice')) return 'ai';
  if (p.includes('/chat') || p.includes('/handover') || p.includes('/messages')) return 'chat';
  if (p.includes('/upload')) return 'upload';
  if (p.includes('/projects')) return 'projects';
  if (p.includes('/blogs')) return 'blog';
  if (p.includes('/settings') || p.includes('/maintenance')) return 'settings';
  if (p.includes('/themes')) return 'themes';
  if (p.includes('/monitoring')) return 'monitoring';
  return 'api';
}

function requestCorrelationMiddleware(req, res, next) {
  try {
    const incomingId = String(req.headers?.['x-request-id'] || '').trim().replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 48);
    const correlationId = incomingId || `req_${Date.now().toString(36)}_${crypto.randomBytes(4).toString('hex')}`;
    req.correlationId = correlationId;
    res.setHeader('X-Request-Id', correlationId);

    const pathStr = String(req.originalUrl || req.path || '/').split('?')[0];
    if (pathStr.startsWith('/api/')) {
      const startNs = process.hrtime.bigint();
      res.on('finish', () => {
        try {
          const durationMs = Number(process.hrtime.bigint() - startNs) / 1e6;
          monitoringService.recordApiMetric({
            method: req.method,
            route: pathStr,
            statusCode: res.statusCode,
            durationMs,
            requestId: correlationId
          });

          if (res.statusCode >= 500 && !res.locals?.monitoringCaptured && !pathStr.startsWith('/api/v1/public/monitoring')) {
            const mod = inferModuleFromPath(pathStr);
            const cat = mod === 'projects' || mod === 'blog' || mod === 'themes' || mod === 'settings' ? 'cms' : mod;
            monitoringService.captureError({
              source: 'backend',
              category: cat,
              severity: res.statusCode === 503 && pathStr.includes('/maintenance') ? 'info' : 'error',
              module: mod,
              route: pathStr,
              method: req.method,
              statusCode: res.statusCode,
              requestId: correlationId,
              errorType: `Http${res.statusCode}Error`,
              message: res.locals?.errorMessage || `${req.method} ${pathStr} responded with HTTP ${res.statusCode}`
            });
          }
        } catch (_) {}
      });
    }
  } catch (_) {}
  next();
}

function expressErrorMonitoringMiddleware(err, req, res, _next) {
  const pathStr = String(req?.originalUrl || req?.path || '/').split('?')[0];
  let statusCode = Number(err?.statusCode || err?.status || 500);
  if (err?.name === 'MulterError' || err?.type === 'entity.parse.failed') {
    statusCode = 400;
  }
  if (!Number.isFinite(statusCode) || statusCode < 400 || statusCode > 599) {
    statusCode = 500;
  }

  const safeMsg = monitoringService.redactString(err?.message || 'Internal Server Error', 400);
  const mod = inferModuleFromPath(pathStr);
  const cat = mod === 'projects' || mod === 'blog' || mod === 'themes' || mod === 'settings' ? 'cms' : (statusCode >= 500 ? 'backend' : mod);

  if (res && res.locals) {
    res.locals.monitoringCaptured = true;
    res.locals.errorMessage = safeMsg;
  }

  try {
    const shouldCapture = statusCode >= 500 || err?.name === 'MulterError' || statusCode === 401 || statusCode === 403;
    if (shouldCapture) {
      monitoringService.captureError({
        source: 'backend',
        category: cat,
        severity: statusCode >= 500 ? 'critical' : 'warning',
        module: mod,
        route: pathStr,
        method: req?.method || 'GET',
        statusCode,
        requestId: req?.correlationId || '',
        errorType: err?.name || 'UnhandledExpressError',
        message: safeMsg,
        stackTrace: err?.stack || ''
      });
    }
  } catch (_) {}

  console.error('[expressError]', req?.correlationId || '', statusCode, safeMsg);

  if (res.headersSent) return;

  try {
    res.setHeader('X-Monitoring-Captured', '1');
  } catch (_) {}

  if (pathStr.startsWith('/api/')) {
    return res.status(statusCode).json({
      success: false,
      requestId: req?.correlationId || undefined,
      message: statusCode >= 500 && process.env.NODE_ENV === 'production'
        ? 'An unexpected server error occurred. Reference ID: ' + (req?.correlationId || 'unknown')
        : safeMsg
    });
  }

  return res.status(statusCode).type('text/plain').send('Internal Server Error');
}

module.exports = {
  inferModuleFromPath,
  requestCorrelationMiddleware,
  expressErrorMonitoringMiddleware
};
