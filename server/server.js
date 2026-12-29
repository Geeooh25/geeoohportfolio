// Load .env only in development (Render injects env vars directly)
if (process.env.NODE_ENV !== 'production') {
  try {
    require('dotenv').config({ path: require('path').join(__dirname, '..', '.env') });
  } catch (e) {
    console.log('dotenv not loaded (this is fine in production)');
  }
}

const http = require('http');
const fs = require('fs');
const path = require('path');
const app = require('./app');
const setupSocket = require('./config/socket');
const monitoringService = require('./services/monitoringService');
const githubService = require('./services/githubService');
const maintenanceSchedulerService = require('./services/maintenanceSchedulerService');
const authSecurityStore = require('./services/authSecurityStore');
const teamChatService = require('./services/teamChatService');
const commsNotificationService = require('./services/commsNotificationService');
const cmsStore = require('./services/cmsStoreService');

async function connectDatabaseIfAvailable() {
  const dbConfigPath = path.join(__dirname, 'config', 'db.js');
  if (fs.existsSync(dbConfigPath)) {
    const connectDB = require('./config/db');
    await connectDB();
    return;
  }

  const uri = String(process.env.MONGODB_URI || '').trim();
  if (!uri) {
    console.log('[server] MONGODB_URI not set; running with persistent JSON store.');
    return;
  }

  try {
    const mongoose = require('mongoose');
    await mongoose.connect(uri, { serverSelectionTimeoutMS: 10000 });
    console.log('[server] Connected to MongoDB.');
  } catch (err) {
    console.warn('[server] MongoDB connection failed; falling back to JSON store:', err?.message || err);
    monitoringService.captureError({
      source: 'backend',
      category: 'database',
      severity: 'warning',
      module: 'mongodb',
      errorType: err?.name || 'MongoConnectionError',
      message: err?.message || 'MongoDB initial connection failed'
    });
  }
}

async function startServer() {
  try {
    await connectDatabaseIfAvailable();

    const server = http.createServer(app);
    const io = setupSocket(server, { app });
    app.set('io', io);
    monitoringService.setIo(io);
    commsNotificationService.setIo(io);
    // Gate HTTP startup and maintenance scheduling on authoritative CMS MongoDB hydration
    try {
      const cmsHydration = await cmsStore.hydrateFromMongoIfAvailable();
      if (cmsHydration?.hydrated) {
        const parts = [];
        if (cmsHydration.initializedDomains?.length) {
          parts.push(`initialized=[${cmsHydration.initializedDomains.join(',')}] method=${cmsHydration.method || 'staged'}`);
        }
        if (cmsHydration.migratedDomains?.length) {
          parts.push(`migrated=[${cmsHydration.migratedDomains.join(',')}]`);
        }
        if (cmsHydration.hydratedDomains?.length) {
          parts.push(`loaded=[${cmsHydration.hydratedDomains.join(',')}]`);
        }
        console.log(`[server] CMS MongoDB state hydrated${parts.length ? ` (${parts.join('; ')})` : ''}.`);
      }
    } catch (hydrationErr) {
      try {
        monitoringService.captureError({
          source: 'backend',
          category: 'database',
          severity: 'critical',
          module: 'cms-store-hydration',
          errorType: hydrationErr?.name || 'CmsHydrationError',
          message: hydrationErr?.message || 'CMS MongoDB hydration failed on startup',
          stack: hydrationErr?.stack || ''
        });
      } catch (_) {}
      if (hydrationErr?.isCmsInitFailure || cmsStore.isExplicitInitRequested()) {
        console.error('❌ [server] Explicit CMS MongoDB initialization failed; aborting startup without falling back to stale JSON:', hydrationErr?.message || hydrationErr);
        throw hydrationErr;
      }
      console.error('[server] CMS MongoDB hydration failed; continuing with local compatibility store:', hydrationErr?.message || hydrationErr);
    }

    monitoringService.hydrateFromMongoIfAvailable().catch(() => {});
    authSecurityStore.hydrateFromMongoIfAvailable().catch(() => {});
    teamChatService.hydrateFromMongoIfAvailable().catch(() => {});
    commsNotificationService.hydrateFromMongoIfAvailable().catch(() => {});

    const PORT = Number(process.env.PORT) || 5000;
    const HOST = process.env.HOST || '0.0.0.0';

    server.listen(PORT, HOST, () => {
      console.log(`🚀 GEEOOH backend listening on http://${HOST === '0.0.0.0' ? 'localhost' : HOST}:${PORT} (${process.env.NODE_ENV || 'development'})`);
      try {
        githubService.startSyncScheduler();
      } catch (_) {}
      try {
        maintenanceSchedulerService.evaluateAndApplyMaintenanceExpiry({ source: 'startup' });
        maintenanceSchedulerService.rescheduleMaintenanceAutoReopen({ source: 'startup' });
      } catch (_) {}
      monitoringService.getHealthSnapshot({ probeExternal: false }).catch(() => {});
    });

    process.on('unhandledRejection', (err) => {
      console.error('Unhandled Rejection:', err);
      try {
        monitoringService.captureError({
          source: 'backend',
          category: 'runtime',
          severity: 'critical',
          module: 'process',
          errorType: err?.name || 'UnhandledRejection',
          message: err?.message || String(err || 'Unhandled promise rejection'),
          stackTrace: err?.stack || ''
        });
      } catch (_) {}
    });
  } catch (error) {
    console.error('❌ Failed to start server:', error.message);
    process.exit(1);
  }
}

if (require.main === module) {
  startServer();
}

module.exports = { startServer };
