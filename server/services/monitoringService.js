const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const emailService = require('./emailService');
const telegramService = require('./telegramService');
const whatsappUtils = require('../utils/whatsapp');
const runtimeConfigService = require('./runtimeConfigService');
const commsNotificationService = require('./commsNotificationService');

let GoogleGenAIClass = null;
let GenAIType = null;
try {
  const genai = require('@google/genai');
  GoogleGenAIClass = genai.GoogleGenAI;
  GenAIType = genai.Type;
} catch (_) {
  GoogleGenAIClass = null;
  GenAIType = null;
}

const DATA_DIR = path.resolve(__dirname, '../../data');
const UPLOADS_PUBLIC_DIR = path.resolve(__dirname, '../../uploads/public');
const MONITORING_FILE = path.join(DATA_DIR, 'monitoring-data.json');

const VALID_SEVERITIES = ['critical', 'error', 'warning', 'info', 'security'];
const VALID_STATUSES = ['open', 'resolved', 'reopened'];
const VALID_EVENT_LEVELS = ['error', 'warning', 'info', 'security'];
const VALID_SOURCES = ['frontend', 'backend'];
const VALID_CATEGORIES = [
  'frontend',
  'backend',
  'api',
  'database',
  'auth',
  'security',
  'email',
  'cms',
  'ai',
  'chat',
  'upload',
  'maintenance',
  'runtime',
  'system'
];

const SEVERITY_RANK = {
  critical: 5,
  security: 4,
  error: 3,
  warning: 2,
  info: 1
};

const SENSITIVE_KEY_RE = /pass(word)?|token|secret|cookie|authorization|api[-_]?key|credential|totp|recovery[-_]?code|raw[-_]?body|private[-_]?key|session[-_]?id|signing[-_]?key|otp|pin/i;
const PRIVATE_CHAT_KEY_RE = /^(sharedHistorySnapshot|approvedSummary|transcript|chatHistory|visitorMessage|messages|consentedMessageIds|rawMessages)$/i;

let ioRef = null;
let storeCache = null;
let mongoHydrated = false;
let savingInProgress = false;

// Per-incident concurrency queues so simultaneous errors cannot race past deduplication
const incidentLockMap = new Map();
const telegramRateTimestamps = [];
const TELEGRAM_RATE_WINDOW_5MIN_MS = 5 * 60 * 1000;
const TELEGRAM_MAX_PER_5MIN = 10;
const TELEGRAM_RATE_WINDOW_HOUR_MS = 60 * 60 * 1000;
const TELEGRAM_MAX_PER_HOUR = 24;

// In-memory rolling performance windows (bounded, lightweight)
const apiMetricsBuffer = [];
const MAX_API_METRICS = 600;
const SLOW_REQUEST_THRESHOLD_MS = 800;

const clientVitalsBuffer = [];
const MAX_CLIENT_VITALS = 100;

function setIo(io) {
  ioRef = io || null;
}

function getIo() {
  return ioRef;
}

function getEnvironmentName() {
  return String(process.env.NODE_ENV || 'development').trim() || 'development';
}

function ensureDirSafe(dirPath) {
  try {
    if (!fs.existsSync(dirPath)) {
      fs.mkdirSync(dirPath, { recursive: true });
    }
  } catch (_) {}
}

function isMongoReady() {
  try {
    const mongoose = require('mongoose');
    return Boolean(mongoose.connection && mongoose.connection.readyState === 1);
  } catch (_) {
    return false;
  }
}

function getDefaultNotificationPrefs() {
  return {
    enabled: true,
    channels: {
      dashboard: true,
      email: true,
      telegram: true
    },
    minSeverity: 'error',
    triggers: {
      critical_errors: true,
      repeated_failures: true,
      service_outage: true,
      auth_anomalies: true,
      ai_failures: true,
      service_recovery: true
    },
    repeatedThreshold: 3,
    cooldownMinutes: 15,
    summaryIntervalMinutes: 60,
    updatedAt: new Date().toISOString(),
    updatedBy: 'system'
  };
}

function getDefaultStore() {
  return {
    version: 2,
    errors: [],
    events: [],
    notificationHistory: [],
    cooldownMap: {},
    incidents: {},
    serviceHistory: {},
    retention: {
      errorDays: 30,
      eventDays: 30,
      maxErrors: 500,
      maxEvents: 1000
    },
    notificationPrefs: getDefaultNotificationPrefs(),
    updatedAt: new Date().toISOString()
  };
}

function redactString(input, maxLen = 2000) {
  let text = String(input ?? '');
  if (!text) return '';
  text = text
    .replace(/\b(GEMINI_API_KEY|GROQ_API_KEY|JWT_SECRET|ADMIN_PASSWORD|GOOGLE_CLIENT_SECRET|GOOGLE_REFRESH_TOKEN|GMAIL_SENDER_EMAIL|SMTP_PASS|SMTP_USER|SMTP_FROM|OWNER_NOTIFY_EMAIL|OWNER_ALERT_EMAIL|CLOUDINARY_API_SECRET|TELEGRAM_BOT_TOKEN|TELEGRAM_WEBHOOK_SECRET|WHATSAPP_CLOUD_TOKEN|WHATSAPP_APP_SECRET|MONGODB_URI|TOTP_ENCRYPTION_KEY|GITHUB_TOKEN|client_secret|refresh_token|access_token)\s*[:=]\s*[^\s\n,"'`]+/gi, '$1=[REDACTED]')
    .replace(/\bya29\.[0-9A-Za-z._-]{10,}\b/g, '[REDACTED_GOOGLE_TOKEN]')
    .replace(/\b1\/\/[0-9A-Za-z._-]{10,}\b/g, '[REDACTED_REFRESH_TOKEN]')
    .replace(/\bAUTH\s+(?:PLAIN|LOGIN)\s+[A-Za-z0-9+/=]{6,}/gi, 'AUTH [REDACTED]')
    .replace(/AIza[0-9A-Za-z_-]{16,}/g, '[REDACTED_GEMINI_KEY]')
    .replace(/gsk_[0-9A-Za-z_-]{12,}/g, '[REDACTED_GROQ_KEY]')
    .replace(/gh[pousr]_[0-9A-Za-z_-]{12,}/g, '[REDACTED_GITHUB_TOKEN]')
    .replace(/xox[baprs]-[0-9A-Za-z-]{10,}/g, '[REDACTED_TOKEN]')
    .replace(/\bsk-[A-Za-z0-9_-]{10,}\b/g, '[REDACTED_API_KEY]')
    .replace(/\bscrypt:[0-9a-f]{16,}:[0-9a-f]{16,}\b/gi, '[REDACTED_HASH]')
    .replace(/Bearer\s+[A-Za-z0-9._~+/=-]{8,}/gi, 'Bearer [REDACTED]')
    .replace(/\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{6,}\b/g, '[REDACTED_JWT]')
    .replace(/(mongodb(?:\+srv)?:\/\/|smtps?:\/\/)([^:@/\s]+):([^@/\s]+)@/gi, '$1[user]:[REDACTED]@')
    .replace(/([?&](?:token|key|secret|password|pass|code|auth|signature|sig)=)[^&\s#]+/gi, '$1[REDACTED]')
    .replace(/(cookie\s*[:=]\s*)([^\n;]+)/gi, '$1[REDACTED]')
    .replace(/(set-cookie\s*[:=]\s*)([^\n]+)/gi, '$1[REDACTED]');
  const liveSecrets = [
    process.env.GOOGLE_CLIENT_SECRET,
    process.env.GOOGLE_REFRESH_TOKEN,
    process.env.SMTP_PASS,
    process.env.TELEGRAM_BOT_TOKEN
  ].filter((s) => typeof s === 'string' && s.trim().length >= 4);
  for (const secret of liveSecrets) {
    const cleanSecret = secret.trim();
    const compactSecret = cleanSecret.replace(/[\s-]+/g, '');
    if (cleanSecret.length >= 4) text = text.split(cleanSecret).join('[REDACTED]');
    if (compactSecret.length >= 4 && compactSecret !== cleanSecret) {
      text = text.split(compactSecret).join('[REDACTED]');
    }
  }
  if (text.length > maxLen) {
    text = text.slice(0, maxLen) + '…';
  }
  return text;
}

function redactSecretsDeep(value, keyHint = '', depth = 0) {
  if (depth > 6) return '[TRUNCATED]';
  if (value === null || value === undefined) return value;

  if (keyHint && SENSITIVE_KEY_RE.test(keyHint)) {
    return '[REDACTED]';
  }
  if (keyHint && PRIVATE_CHAT_KEY_RE.test(keyHint)) {
    return '[PRIVATE_CHAT_REDACTED]';
  }

  if (typeof value === 'string') {
    return redactString(value, 1000);
  }
  if (typeof value === 'number' || typeof value === 'boolean') {
    return value;
  }
  if (Array.isArray(value)) {
    return value.slice(0, 20).map((item) => redactSecretsDeep(item, '', depth + 1));
  }
  if (typeof value === 'object') {
    const out = {};
    const keys = Object.keys(value).slice(0, 30);
    for (const k of keys) {
      if (SENSITIVE_KEY_RE.test(k)) {
        out[k] = '[REDACTED]';
      } else if (PRIVATE_CHAT_KEY_RE.test(k)) {
        out[k] = '[PRIVATE_CHAT_REDACTED]';
      } else if (k === 'content' && (value.conversationId || value.senderType || value.visitorName)) {
        out[k] = '[PRIVATE_CHAT_REDACTED]';
      } else {
        out[k] = redactSecretsDeep(value[k], k, depth + 1);
      }
    }
    return out;
  }
  return String(value);
}

function normalizeNotificationPrefs(raw = {}, fallback = getDefaultNotificationPrefs()) {
  const base = fallback || getDefaultNotificationPrefs();
  const minSev = ['critical', 'error', 'warning', 'security'].includes(raw.minSeverity) ? raw.minSeverity : base.minSeverity;
  const threshold = Number(raw.repeatedThreshold);
  const cooldown = Number(raw.cooldownMinutes);
  const summaryMin = Number(raw.summaryIntervalMinutes);
  return {
    enabled: typeof raw.enabled === 'boolean' ? raw.enabled : base.enabled,
    channels: {
      dashboard: typeof raw.channels?.dashboard === 'boolean' ? raw.channels.dashboard : base.channels.dashboard,
      email: typeof raw.channels?.email === 'boolean' ? raw.channels.email : base.channels.email,
      telegram: typeof raw.channels?.telegram === 'boolean' ? raw.channels.telegram : base.channels.telegram
    },
    minSeverity: minSev,
    triggers: {
      critical_errors: typeof raw.triggers?.critical_errors === 'boolean' ? raw.triggers.critical_errors : base.triggers.critical_errors,
      repeated_failures: typeof raw.triggers?.repeated_failures === 'boolean' ? raw.triggers.repeated_failures : base.triggers.repeated_failures,
      service_outage: typeof raw.triggers?.service_outage === 'boolean' ? raw.triggers.service_outage : base.triggers.service_outage,
      auth_anomalies: typeof raw.triggers?.auth_anomalies === 'boolean' ? raw.triggers.auth_anomalies : base.triggers.auth_anomalies,
      ai_failures: typeof raw.triggers?.ai_failures === 'boolean' ? raw.triggers.ai_failures : base.triggers.ai_failures,
      service_recovery: typeof raw.triggers?.service_recovery === 'boolean' ? raw.triggers.service_recovery : base.triggers.service_recovery
    },
    repeatedThreshold: Number.isFinite(threshold) ? Math.max(2, Math.min(50, Math.round(threshold))) : base.repeatedThreshold,
    cooldownMinutes: Number.isFinite(cooldown) ? Math.max(1, Math.min(1440, Math.round(cooldown))) : base.cooldownMinutes,
    summaryIntervalMinutes: Number.isFinite(summaryMin) ? Math.max(1, Math.min(1440, Math.round(summaryMin))) : (base.summaryIntervalMinutes || 60),
    updatedAt: raw.updatedAt || base.updatedAt,
    updatedBy: raw.updatedBy || base.updatedBy
  };
}

function compactLegacyStormStore(store) {
  let changed = false;
  const nowMs = Date.now();
  if (store.cooldownMap && typeof store.cooldownMap === 'object') {
    const keys = Object.keys(store.cooldownMap);
    if (keys.length > 200) {
      for (const k of keys) {
        if ((nowMs - Number(store.cooldownMap[k] || 0)) > 86400000 || k.startsWith('err:')) {
          delete store.cooldownMap[k];
          changed = true;
        }
      }
    }
  }
  const removedIds = [];
  if (Array.isArray(store.errors) && store.errors.length > 1) {
    const mergedByFp = new Map();
    let mergedDupes = 0;
    for (const err of store.errors) {
      if (!err || typeof err !== 'object') continue;
      const cleanCat = VALID_CATEGORIES.includes(err.category) ? err.category : (err.module === 'smtp_delivery' ? 'email' : 'backend');
      const fp = computeFingerprint({
        source: err.source || 'backend',
        category: cleanCat,
        module: err.module || 'core',
        route: err.route || '',
        errorType: err.errorType || 'Error',
        message: err.message || ''
      });
      const incKey = resolveIncidentKey({
        category: cleanCat,
        module: err.module || 'core',
        fingerprint: fp,
        errorType: err.errorType || 'Error',
        message: err.message || '',
        statusCode: err.statusCode,
        route: err.route,
        incidentKey: err.incidentKey
      });
      const normalized = {
        ...err,
        category: cleanCat,
        fingerprint: fp,
        incidentKey: incKey
      };
      if (normalized.fingerprint !== err.fingerprint || normalized.category !== err.category || normalized.incidentKey !== err.incidentKey) {
        changed = true;
      }
      const existing = mergedByFp.get(fp);
      if (existing) {
        mergedDupes += 1;
        changed = true;
        existing.occurrenceCount = Number(existing.occurrenceCount || 1) + Number(normalized.occurrenceCount || 1);
        if (new Date(normalized.firstSeenAt || 0).getTime() < new Date(existing.firstSeenAt || Infinity).getTime()) {
          existing.firstSeenAt = normalized.firstSeenAt;
        }
        if (new Date(normalized.lastSeenAt || 0).getTime() > new Date(existing.lastSeenAt || 0).getTime()) {
          existing.lastSeenAt = normalized.lastSeenAt;
          existing.message = normalized.message;
          if (normalized.status === 'resolved') {
            existing.status = 'resolved';
            existing.resolvedAt = normalized.resolvedAt || existing.resolvedAt;
            existing.resolvedBy = normalized.resolvedBy || existing.resolvedBy;
          }
        }
        if (normalized.id && normalized.id !== existing.id) {
          removedIds.push(normalized.id);
        }
        existing.isFirstSeen = false;
        existing.isRecurring = true;
      } else {
        mergedByFp.set(fp, normalized);
      }
    }
    if (mergedDupes > 0) {
      store.errors = Array.from(mergedByFp.values())
        .sort((a, b) => new Date(b.lastSeenAt || 0).getTime() - new Date(a.lastSeenAt || 0).getTime())
        .slice(0, store.retention?.maxErrors || 500);
    }
  }
  store._lastCompactedRemovedIds = removedIds;
  return changed;
}

function reloadStoreFromDisk() {
  storeCache = null;
  mongoHydrated = false;
  return loadStore();
}

function loadStore() {
  if (storeCache) return storeCache;
  ensureDirSafe(DATA_DIR);
  const def = getDefaultStore();
  try {
    if (fs.existsSync(MONITORING_FILE)) {
      const raw = fs.readFileSync(MONITORING_FILE, 'utf8');
      if (raw && raw.trim()) {
        const parsed = JSON.parse(raw);
        storeCache = {
          ...def,
          ...parsed,
          errors: Array.isArray(parsed.errors) ? parsed.errors : [],
          events: Array.isArray(parsed.events) ? parsed.events : [],
          notificationHistory: Array.isArray(parsed.notificationHistory) ? parsed.notificationHistory : [],
          cooldownMap: parsed.cooldownMap && typeof parsed.cooldownMap === 'object' ? parsed.cooldownMap : {},
          incidents: parsed.incidents && typeof parsed.incidents === 'object' ? parsed.incidents : {},
          serviceHistory: parsed.serviceHistory && typeof parsed.serviceHistory === 'object' ? parsed.serviceHistory : {},
          retention: {
            errorDays: Math.max(1, Math.min(365, Number(parsed.retention?.errorDays) || 30)),
            eventDays: Math.max(1, Math.min(365, Number(parsed.retention?.eventDays) || 30)),
            maxErrors: Math.max(50, Math.min(2000, Number(parsed.retention?.maxErrors) || 500)),
            maxEvents: Math.max(100, Math.min(3000, Number(parsed.retention?.maxEvents) || 1000))
          },
          notificationPrefs: normalizeNotificationPrefs(parsed.notificationPrefs, def.notificationPrefs)
        };
        if (compactLegacyStormStore(storeCache)) {
          saveStore(storeCache);
        }
        return storeCache;
      }
    }
  } catch (err) {
    console.warn('[monitoringService] Could not parse monitoring-data.json, starting fresh:', err?.message || err);
  }
  storeCache = def;
  saveStore(storeCache);
  return storeCache;
}

function saveStore(data) {
  if (savingInProgress) return data;
  savingInProgress = true;
  try {
    ensureDirSafe(DATA_DIR);
    data.updatedAt = new Date().toISOString();
    const payload = JSON.stringify(data, null, 2);
    const tmp = `${MONITORING_FILE}.${process.pid}.${Date.now()}.tmp`;
    try {
      fs.writeFileSync(tmp, payload, 'utf8');
      try {
        fs.renameSync(tmp, MONITORING_FILE);
      } catch (renameErr) {
        if (renameErr && ['EPERM', 'EBUSY', 'EXDEV', 'EACCES'].includes(renameErr.code)) {
          fs.writeFileSync(MONITORING_FILE, payload, 'utf8');
        } else {
          throw renameErr;
        }
      }
    } finally {
      try {
        if (fs.existsSync(tmp)) fs.unlinkSync(tmp);
      } catch (_) {}
    }
  } catch (err) {
    console.warn('[monitoringService] Failed saving monitoring-data.json:', err?.message || err);
  } finally {
    savingInProgress = false;
  }
  return data;
}

function getMonitoringModels() {
  if (!isMongoReady()) return null;
  try {
    return require('../models/Monitoring');
  } catch (_) {
    return null;
  }
}

function syncErrorToMongoAsync(errorGroup) {
  const models = getMonitoringModels();
  if (!models?.MonitoringErrorGroup || !errorGroup?.id) return;
  models.MonitoringErrorGroup.findOneAndUpdate(
    { id: errorGroup.id },
    { $set: errorGroup },
    { upsert: true, new: true }
  ).catch(() => {});
}

function syncEventToMongoAsync(evt) {
  const models = getMonitoringModels();
  if (!models?.MonitoringEvent || !evt?.id) return;
  models.MonitoringEvent.findOneAndUpdate(
    { id: evt.id },
    { $set: evt },
    { upsert: true, new: true }
  ).catch(() => {});
}

function syncConfigToMongoAsync(store) {
  const models = getMonitoringModels();
  if (!models?.MonitoringConfig) return;
  models.MonitoringConfig.findOneAndUpdate(
    { key: 'default' },
    {
      $set: {
        key: 'default',
        notificationPrefs: store.notificationPrefs,
        retention: store.retention,
        serviceHistory: store.serviceHistory,
        cooldownMap: store.cooldownMap || {},
        incidents: store.incidents || {},
        updatedAt: store.updatedAt
      }
    },
    { upsert: true, new: true }
  ).catch(() => {});
}

async function hydrateFromMongoIfAvailable() {
  if (mongoHydrated || !isMongoReady()) return;
  mongoHydrated = true;
  try {
    const models = getMonitoringModels();
    if (!models) return;
    const store = loadStore();
    const [mongoErrors, mongoEvents, mongoCfg] = await Promise.all([
      models.MonitoringErrorGroup.find({}).sort({ lastSeenAt: -1 }).limit(500).lean(),
      models.MonitoringEvent.find({}).sort({ createdAt: -1 }).limit(1000).lean(),
      models.MonitoringConfig.findOne({ key: 'default' }).lean()
    ]);

    if (Array.isArray(mongoErrors) && mongoErrors.length) {
      const byFp = new Map(store.errors.map((e) => [e.fingerprint, e]));
      for (const me of mongoErrors) {
        if (!me?.fingerprint) continue;
        const local = byFp.get(me.fingerprint);
        if (!local || new Date(me.lastSeenAt || 0).getTime() > new Date(local.lastSeenAt || 0).getTime()) {
          byFp.set(me.fingerprint, me);
        }
      }
      store.errors = Array.from(byFp.values())
        .sort((a, b) => new Date(b.lastSeenAt).getTime() - new Date(a.lastSeenAt).getTime())
        .slice(0, store.retention.maxErrors);
      const compacted = compactLegacyStormStore(store);
      const removedIds = Array.isArray(store._lastCompactedRemovedIds) ? store._lastCompactedRemovedIds : [];
      delete store._lastCompactedRemovedIds;
      if (compacted && removedIds.length && models.MonitoringErrorGroup) {
        models.MonitoringErrorGroup.deleteMany({ id: { $in: removedIds } }).catch(() => {});
        for (const errRec of store.errors.slice(0, 60)) {
          syncErrorToMongoAsync(errRec);
        }
      }
    }

    if (Array.isArray(mongoEvents) && mongoEvents.length) {
      const byId = new Map(store.events.map((e) => [e.id, e]));
      for (const ev of mongoEvents) {
        if (ev?.id && !byId.has(ev.id)) byId.set(ev.id, ev);
      }
      store.events = Array.from(byId.values())
        .sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime())
        .slice(0, store.retention.maxEvents);
    }

    if (mongoCfg?.notificationPrefs) {
      store.notificationPrefs = normalizeNotificationPrefs(mongoCfg.notificationPrefs, store.notificationPrefs);
    }
    if (mongoCfg?.serviceHistory) {
      store.serviceHistory = { ...mongoCfg.serviceHistory, ...store.serviceHistory };
    }
    if (mongoCfg?.cooldownMap && typeof mongoCfg.cooldownMap === 'object') {
      store.cooldownMap = store.cooldownMap || {};
      for (const [k, v] of Object.entries(mongoCfg.cooldownMap)) {
        store.cooldownMap[k] = Math.max(Number(store.cooldownMap[k] || 0), Number(v || 0));
      }
    }
    if (mongoCfg?.incidents && typeof mongoCfg.incidents === 'object') {
      store.incidents = store.incidents || {};
      for (const [k, remoteInc] of Object.entries(mongoCfg.incidents)) {
        if (!remoteInc || typeof remoteInc !== 'object') continue;
        const localInc = store.incidents[k];
        if (!localInc || new Date(remoteInc.lastSeenAt || 0).getTime() > new Date(localInc.lastSeenAt || 0).getTime()) {
          store.incidents[k] = remoteInc;
        }
      }
    }
    saveStore(store);
  } catch (_) {}
}

function normalizeRouteForFingerprint(route) {
  return String(route || '')
    .split('?')[0]
    .replace(/\/[0-9a-f]{24}\b/gi, '/:id')
    .replace(/\/\d+\b/g, '/:n')
    .replace(/\/err_[a-z0-9_]+/gi, '/:id')
    .trim()
    .slice(0, 180);
}

function normalizeMessageForFingerprint(msg) {
  return redactString(msg, 320)
    .replace(/\b\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?Z\b/g, '<TS>')
    .replace(/\breq_[a-f0-9-]+\b/gi, '<REQ>')
    .replace(/\b[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\b/gi, '<UUID>')
    .replace(/\b[a-z0-9._-]{2,}\s*-\s*gsmtp\b/gi, '<GSMTP_ID>')
    .replace(/\bFor more information,?\s*go to\s*(?:535\s+5\.7\.8\s+)?https?:\/\/support\.google\.com\/mail\/\S*/gi, '<GMAIL_AUTH_HELP>')
    .replace(/retry(?:\s+in|Delay["']?\s*[:=]\s*["']?)\s*\d+(?:\.\d+)?\s*s\b/gi, '<RETRY_DELAY>')
    .replace(/\blimit:\s*\d+\b/gi, 'limit: <NUM>')
    .replace(/\bquotaValue["']?\s*:\s*["']?\d+["']?/gi, 'quotaValue: <NUM>')
    .replace(/\?[^\s"']+/g, '')
    .replace(/—\s*target:\s*[^\s]+/gi, '')
    .replace(/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g, '<EMAIL>')
    .replace(/\b\d{1,3}(?:\.\d{1,3}){3}(?::\d+)?\b/g, '<IP>')
    .replace(/\b[0-9a-f]{12,}\b/gi, '<HEX>')
    .replace(/\b\d+\s*ms\b/gi, '<MS>')
    .replace(/\s+/g, ' ')
    .trim();
}

function computeFingerprint({ source, category, module, route, errorType, message }) {
  const cleanMsg = normalizeMessageForFingerprint(message);
  const parts = [
    String(source || 'backend').toLowerCase(),
    String(category || 'backend').toLowerCase(),
    String(module || 'core').toLowerCase(),
    normalizeRouteForFingerprint(route),
    String(errorType || 'Error').trim(),
    cleanMsg
  ];
  return crypto.createHash('sha256').update(parts.join('|')).digest('hex').slice(0, 24);
}

function isColdStartWakeSignal({ errorType = '', message = '', statusCode = 0, route = '' } = {}) {
  const typeLower = String(errorType || '').toLowerCase();
  const msgLower = String(message || '').toLowerCase();
  const code = Number(statusCode || 0);
  if (typeLower === 'servicerecovered') return false;
  if (
    /waking up|temporarily unavailable|cold[- ]?start|gateway timeout|service unavailable/i.test(msgLower) ||
    code === 502 ||
    code === 503 ||
    code === 504 ||
    (typeLower === 'aborterror' && /settings|themes|health/i.test(String(route || '')))
  ) {
    return true;
  }
  return false;
}

function resolveIncidentKey({ category, module, fingerprint, errorType, message, statusCode, route, incidentKey } = {}) {
  const explicit = String(incidentKey || '').trim();
  if (explicit) return explicit;
  const cat = String(category || 'backend').toLowerCase();
  const mod = String(module || 'core').toLowerCase();
  const typeLower = String(errorType || '').toLowerCase();
  const msgLower = String(message || '').toLowerCase();
  const isSmtpError =
    cat === 'email' ||
    mod.includes('smtp') ||
    mod.includes('email') ||
    typeLower.includes('smtp') ||
    typeLower === 'eauth';

  if (isSmtpError && (/535|534|eauth|invalid login|username and password not accepted|application-specific password/i.test(msgLower) || typeLower === 'eauth')) {
    return 'email:smtp_auth';
  }
  if (isColdStartWakeSignal({ errorType, message, statusCode, route })) {
    return 'api:cold_start_wake';
  }
  return `err:${cat}:${mod}:${fingerprint}`;
}

function buildTitleFromError(errorType, message, route) {
  const cleanType = String(errorType || 'Error').trim().slice(0, 48);
  const cleanMsg = redactString(message || 'Unexpected error', 110).replace(/\s+/g, ' ').trim();
  if (cleanMsg.toLowerCase().startsWith(cleanType.toLowerCase())) {
    return cleanMsg;
  }
  if (cleanType && cleanType !== 'Error' && cleanType !== 'UnknownError') {
    return `${cleanType}: ${cleanMsg}`.slice(0, 130);
  }
  return route ? `${cleanMsg} (${normalizeRouteForFingerprint(route)})`.slice(0, 130) : cleanMsg;
}

function emitSocketToAdmins(eventName, payload) {
  try {
    if (ioRef && typeof ioRef.to === 'function') {
      ioRef.to('admin-room').emit(eventName, payload);
    }
  } catch (_) {}
}

function recordEvent({
  level = 'info',
  category = 'system',
  source = 'backend',
  module = 'core',
  action = 'event',
  title = '',
  message = '',
  actor = null,
  route = '',
  requestId = '',
  metadata = null
} = {}) {
  try {
    const store = loadStore();
    const cleanLevel = VALID_EVENT_LEVELS.includes(level) ? level : 'info';
    const cleanCat = VALID_CATEGORIES.includes(category) ? category : 'system';
    const cleanSrc = VALID_SOURCES.includes(source) ? source : 'backend';

    const entry = {
      id: 'evt_' + Date.now() + '_' + crypto.randomBytes(4).toString('hex'),
      level: cleanLevel,
      category: cleanCat,
      source: cleanSrc,
      module: String(module || 'core').slice(0, 64),
      action: String(action || 'event').slice(0, 64),
      title: redactString(title || action || 'System Event', 160),
      message: redactString(message || title || '', 600),
      actor: actor
        ? {
            email: redactString(actor.email || actor.sub || '', 120),
            name: redactString(actor.name || '', 80),
            role: String(actor.role || '').slice(0, 32)
          }
        : null,
      route: redactString(route || '', 200),
      requestId: String(requestId || '').slice(0, 80),
      metadata: metadata && typeof metadata === 'object' ? redactSecretsDeep(metadata) : null,
      createdAt: new Date().toISOString()
    };

    store.events.unshift(entry);
    const maxEvents = store.retention?.maxEvents || 1000;
    if (store.events.length > maxEvents) {
      store.events = store.events.slice(0, maxEvents);
    }
    saveStore(store);
    syncEventToMongoAsync(entry);
    emitSocketToAdmins('monitoring:event', entry);
    return entry;
  } catch (_) {
    return null;
  }
}

function captureError(input = {}) {
  try {
    const store = loadStore();
    const nowIso = new Date().toISOString();

    const cleanSource = input.source === 'frontend' ? 'frontend' : 'backend';
    const cleanCategory = VALID_CATEGORIES.includes(input.category)
      ? input.category
      : (cleanSource === 'frontend' ? 'frontend' : 'backend');
    const cleanSeverity = VALID_SEVERITIES.includes(input.severity) ? input.severity : 'error';
    const cleanModule = String(input.module || cleanCategory || 'core').trim().slice(0, 64) || 'core';
    const cleanRoute = redactString(input.route || '', 220);
    const cleanMethod = String(input.method || '').toUpperCase().slice(0, 12);
    const cleanStatus = Number.isFinite(Number(input.statusCode)) ? Number(input.statusCode) : null;
    const cleanErrorType = String(input.errorType || input.name || 'Error').trim().slice(0, 80) || 'Error';
    const cleanMessage = redactString(input.message || input.error || 'Unexpected application error', 600) || 'Unexpected application error';
    const cleanStack = redactString(input.stackTrace || input.stack || '', 3200);
    const cleanEnv = String(input.environment || getEnvironmentName()).trim().slice(0, 40);
    const cleanReqId = String(input.requestId || '').trim().slice(0, 80);
    const cleanContext = input.context && typeof input.context === 'object' ? redactSecretsDeep(input.context) : null;

    if (cleanErrorType === 'ServiceRecovered' || cleanContext?.recovered === true) {
      const recovered = recordEvent({
        level: 'info',
        category: 'system',
        source: cleanSource,
        module: cleanModule,
        action: 'cold_start_recovered',
        title: 'Backend Service Recovered',
        message: cleanMessage,
        route: cleanRoute,
        requestId: cleanReqId,
        metadata: cleanContext
      });
      if (store.incidents?.['api:cold_start_wake']?.status === 'active') {
        store.incidents['api:cold_start_wake'].status = 'resolved';
        store.incidents['api:cold_start_wake'].resolvedAt = nowIso;
        store.incidents['api:cold_start_wake'].resolvedReason = 'client_recovery_confirmed';
        saveStore(store);
      }
      return recovered;
    }

    const isWakeSignal = isColdStartWakeSignal({
      errorType: cleanErrorType,
      message: cleanMessage,
      statusCode: cleanStatus,
      route: cleanRoute
    });
    const effectiveSeverity = isWakeSignal && cleanSeverity === 'error' ? 'warning' : cleanSeverity;

    const fingerprint = computeFingerprint({
      source: cleanSource,
      category: cleanCategory,
      module: cleanModule,
      route: cleanRoute,
      errorType: cleanErrorType,
      message: cleanMessage
    });
    const incidentKey = resolveIncidentKey({
      category: cleanCategory,
      module: cleanModule,
      fingerprint,
      errorType: cleanErrorType,
      message: cleanMessage,
      statusCode: cleanStatus,
      route: cleanRoute,
      incidentKey: input.incidentKey
    });

    const snapshot = {
      at: nowIso,
      requestId: cleanReqId,
      statusCode: cleanStatus,
      route: cleanRoute,
      method: cleanMethod,
      environment: cleanEnv,
      message: cleanMessage,
      stackTrace: cleanStack
    };

    let existing = store.errors.find((e) => e.fingerprint === fingerprint);
    let eventKind = 'new_error';
    let wasReopened = false;

    if (existing) {
      eventKind = 'recurring_error';
      existing.incidentKey = incidentKey;
      existing.occurrenceCount = Number(existing.occurrenceCount || 1) + 1;
      existing.lastSeenAt = nowIso;
      existing.isFirstSeen = false;
      existing.isRecurring = true;
      existing.message = cleanMessage;
      if (cleanStack) existing.stackTrace = cleanStack;
      if (cleanReqId) existing.requestId = cleanReqId;
      if (cleanStatus) existing.statusCode = cleanStatus;
      if (cleanRoute) existing.route = cleanRoute;
      if (cleanContext) existing.context = cleanContext;

      if ((SEVERITY_RANK[cleanSeverity] || 0) > (SEVERITY_RANK[existing.severity] || 0)) {
        existing.severity = cleanSeverity;
      }

      if (existing.status === 'resolved') {
        existing.status = 'reopened';
        existing.reopenCount = Number(existing.reopenCount || 0) + 1;
        existing.lastReopenedAt = nowIso;
        existing.resolvedAt = null;
        existing.resolvedBy = null;
        existing.resolutionTimeMs = null;
        wasReopened = true;
        eventKind = 'reopened_error';
      }

      existing.occurrences = Array.isArray(existing.occurrences) ? existing.occurrences : [];
      existing.occurrences.unshift(snapshot);
      if (existing.occurrences.length > 25) {
        existing.occurrences = existing.occurrences.slice(0, 25);
      }
    } else {
      existing = {
        id: 'err_' + Date.now() + '_' + crypto.randomBytes(4).toString('hex'),
        fingerprint,
        incidentKey,
        title: redactString(input.title || buildTitleFromError(cleanErrorType, cleanMessage, cleanRoute), 160),
        message: cleanMessage,
        errorType: cleanErrorType,
        severity: effectiveSeverity,
        category: cleanCategory,
        source: cleanSource,
        module: cleanModule,
        route: cleanRoute,
        method: cleanMethod,
        statusCode: cleanStatus,
        environment: cleanEnv,
        requestId: cleanReqId,
        stackTrace: cleanStack,
        context: cleanContext,
        occurrenceCount: 1,
        firstSeenAt: nowIso,
        lastSeenAt: nowIso,
        isFirstSeen: true,
        isRecurring: false,
        status: 'open',
        resolvedAt: null,
        resolvedBy: null,
        resolutionTimeMs: null,
        reopenCount: 0,
        lastReopenedAt: null,
        occurrences: [snapshot],
        notes: [],
        aiInvestigation: null
      };
      store.errors.unshift(existing);
    }

    store.errors.sort((a, b) => new Date(b.lastSeenAt).getTime() - new Date(a.lastSeenAt).getTime());
    const maxErrors = store.retention?.maxErrors || 500;
    if (store.errors.length > maxErrors) {
      store.errors = store.errors.slice(0, maxErrors);
    }

    saveStore(store);
    syncErrorToMongoAsync(existing);

    if (eventKind === 'new_error' || wasReopened || existing.severity === 'critical' || existing.severity === 'security') {
      const evtLevel = existing.severity === 'security'
        ? 'security'
        : existing.severity === 'warning'
          ? 'warning'
          : 'error';
      recordEvent({
        level: evtLevel,
        category: existing.category,
        source: existing.source,
        module: existing.module,
        action: wasReopened ? 'error_reopened' : (eventKind === 'new_error' ? 'error_captured' : 'error_recurring'),
        title: wasReopened
          ? `Reopened: ${existing.title}`
          : existing.title,
        message: existing.message,
        route: existing.route,
        requestId: existing.requestId,
        metadata: {
          errorId: existing.id,
          severity: existing.severity,
          occurrenceCount: existing.occurrenceCount
        }
      });
    }

    emitSocketToAdmins('monitoring:error', {
      id: existing.id,
      title: existing.title,
      severity: existing.severity,
      category: existing.category,
      module: existing.module,
      status: existing.status,
      occurrenceCount: existing.occurrenceCount,
      lastSeenAt: existing.lastSeenAt
    });

    maybeNotifyForError(existing, { wasReopened }).catch(() => {});

    try {
      if (
        eventKind === 'new_error' ||
        wasReopened ||
        existing.severity === 'critical' ||
        existing.severity === 'security' ||
        existing.severity === 'error'
      ) {
        const isSecurity = existing.category === 'security' || existing.severity === 'security';
        const isDelivery = existing.module === 'email-smtp' || existing.context?.channel === 'smtp';
        commsNotificationService.createNotification({
          category: isSecurity ? 'security' : (isDelivery ? 'delivery_failure' : 'system_error'),
          severity: existing.severity || 'error',
          title: existing.title || 'System Alert',
          message: redactString(existing.message || '', 450),
          sourceModule: existing.module || existing.category || 'monitoring',
          actorEmail: input.userEmail || '',
          metadata: {
            errorId: existing.id,
            route: existing.route || '',
            statusCode: existing.statusCode || null,
            occurrenceCount: existing.occurrenceCount || 1
          },
          dedupeKey: `mon:${existing.fingerprint || existing.id}`,
          dedupeWindowMs: 30000
        });
      }
    } catch (_) {}

    return existing;
  } catch (_) {
    return null;
  }
}

function listErrors(filters = {}) {
  const store = loadStore();
  let items = store.errors.slice();

  const severity = String(filters.severity || '').toLowerCase();
  const status = String(filters.status || '').toLowerCase();
  const category = String(filters.category || '').toLowerCase();
  const source = String(filters.source || '').toLowerCase();
  const mod = String(filters.module || '').toLowerCase();
  const env = String(filters.environment || '').toLowerCase();
  const recurrence = String(filters.recurrence || '').toLowerCase();
  const search = String(filters.search || '').trim().toLowerCase();
  const fromMs = filters.from ? new Date(filters.from).getTime() : null;
  const toMs = filters.to ? new Date(filters.to).getTime() : null;
  const sort = String(filters.sort || 'recent').toLowerCase();

  if (severity && severity !== 'all') {
    items = items.filter((e) => e.severity === severity);
  }
  if (status && status !== 'all') {
    if (status === 'unresolved') {
      items = items.filter((e) => e.status === 'open' || e.status === 'reopened');
    } else {
      items = items.filter((e) => e.status === status);
    }
  }
  if (category && category !== 'all') {
    items = items.filter((e) => String(e.category || '').toLowerCase() === category);
  }
  if (source && source !== 'all') {
    items = items.filter((e) => String(e.source || '').toLowerCase() === source);
  }
  if (mod && mod !== 'all') {
    items = items.filter((e) => String(e.module || '').toLowerCase() === mod);
  }
  if (env && env !== 'all') {
    items = items.filter((e) => String(e.environment || '').toLowerCase() === env);
  }
  if (recurrence === 'new') {
    items = items.filter((e) => Number(e.occurrenceCount || 1) === 1 && Number(e.reopenCount || 0) === 0);
  } else if (recurrence === 'recurring') {
    items = items.filter((e) => Number(e.occurrenceCount || 1) > 1 || Number(e.reopenCount || 0) > 0);
  }
  if (Number.isFinite(fromMs)) {
    items = items.filter((e) => new Date(e.lastSeenAt).getTime() >= fromMs);
  }
  if (Number.isFinite(toMs)) {
    // Include entire end date if YYYY-MM-DD was provided
    const adjustedTo = String(filters.to).length <= 10 ? toMs + 86399999 : toMs;
    items = items.filter((e) => new Date(e.lastSeenAt).getTime() <= adjustedTo);
  }
  if (search) {
    items = items.filter((e) => {
      const hay = `${e.id} ${e.title} ${e.message} ${e.errorType} ${e.module} ${e.route} ${e.category} ${e.requestId}`.toLowerCase();
      return hay.includes(search);
    });
  }

  if (sort === 'frequent') {
    items.sort((a, b) => (b.occurrenceCount || 1) - (a.occurrenceCount || 1) || new Date(b.lastSeenAt).getTime() - new Date(a.lastSeenAt).getTime());
  } else if (sort === 'severity') {
    items.sort((a, b) => (SEVERITY_RANK[b.severity] || 0) - (SEVERITY_RANK[a.severity] || 0) || new Date(b.lastSeenAt).getTime() - new Date(a.lastSeenAt).getTime());
  } else {
    items.sort((a, b) => new Date(b.lastSeenAt).getTime() - new Date(a.lastSeenAt).getTime());
  }

  const limit = Math.max(1, Math.min(200, Number(filters.limit) || 100));
  const facets = {
    modules: Array.from(new Set(store.errors.map((e) => e.module).filter(Boolean))).sort(),
    environments: Array.from(new Set(store.errors.map((e) => e.environment).filter(Boolean))).sort(),
    categories: Array.from(new Set(store.errors.map((e) => e.category).filter(Boolean))).sort()
  };

  const summary = {
    total: store.errors.length,
    open: store.errors.filter((e) => e.status === 'open').length,
    reopened: store.errors.filter((e) => e.status === 'reopened').length,
    resolved: store.errors.filter((e) => e.status === 'resolved').length,
    critical: store.errors.filter((e) => e.status !== 'resolved' && e.severity === 'critical').length,
    security: store.errors.filter((e) => e.status !== 'resolved' && e.severity === 'security').length,
    totalOccurrences: store.errors.reduce((sum, e) => sum + Number(e.occurrenceCount || 1), 0)
  };

  return {
    errors: items.slice(0, limit).map(stripHeavyOccurrences),
    totalFiltered: items.length,
    summary,
    facets
  };
}

function stripHeavyOccurrences(err) {
  return {
    ...err,
    occurrences: Array.isArray(err.occurrences) ? err.occurrences.slice(0, 3) : []
  };
}

function getErrorById(id) {
  const store = loadStore();
  return store.errors.find((e) => e.id === id || e.fingerprint === id) || null;
}

function updateErrorStatus(id, nextStatus, actor = null, noteText = '') {
  if (!VALID_STATUSES.includes(nextStatus)) {
    return { ok: false, status: 400, message: 'Invalid status. Expected open, resolved, or reopened.' };
  }
  const store = loadStore();
  const target = store.errors.find((e) => e.id === id);
  if (!target) {
    return { ok: false, status: 404, message: 'Error record not found.' };
  }

  const nowIso = new Date().toISOString();
  const prevStatus = target.status;
  target.status = nextStatus;

  if (nextStatus === 'resolved') {
    target.resolvedAt = nowIso;
    target.resolvedBy = actor?.email || actor?.name || 'admin';
    const firstMs = new Date(target.firstSeenAt || nowIso).getTime();
    const refMs = target.lastReopenedAt ? Math.max(firstMs, new Date(target.lastReopenedAt).getTime()) : firstMs;
    target.resolutionTimeMs = Math.max(0, Date.now() - refMs);
  } else {
    if (prevStatus === 'resolved' || nextStatus === 'reopened') {
      target.status = 'reopened';
      target.reopenCount = Number(target.reopenCount || 0) + 1;
      target.lastReopenedAt = nowIso;
    }
    target.resolvedAt = null;
    target.resolvedBy = null;
    target.resolutionTimeMs = null;
  }

  if (noteText && String(noteText).trim()) {
    target.notes = Array.isArray(target.notes) ? target.notes : [];
    target.notes.unshift({
      id: 'note_' + Date.now() + '_' + crypto.randomBytes(2).toString('hex'),
      text: redactString(noteText, 1200),
      author: actor?.name || actor?.email || 'Admin',
      authorRole: actor?.role || 'admin',
      at: nowIso
    });
  }

  saveStore(store);
  syncErrorToMongoAsync(target);

  recordEvent({
    level: target.status === 'resolved' ? 'info' : 'warning',
    category: target.category,
    source: 'backend',
    module: target.module,
    action: target.status === 'resolved' ? 'error_resolved' : 'error_reopened',
    title: `${target.status === 'resolved' ? 'Resolved' : 'Reopened'} error: ${target.title}`,
    message: `Status changed from ${prevStatus} to ${target.status} by ${actor?.email || 'admin'}.`,
    actor,
    route: target.route,
    metadata: { errorId: target.id, resolutionTimeMs: target.resolutionTimeMs }
  });

  emitSocketToAdmins('monitoring:error-updated', {
    id: target.id,
    status: target.status,
    resolvedAt: target.resolvedAt,
    resolutionTimeMs: target.resolutionTimeMs
  });

  if (nextStatus === 'resolved') {
    const incKey = target.incidentKey || resolveIncidentKey(target);
    resolveIncident(incKey, {
      reason: 'manual_resolved',
      summary: `Incident marked resolved by ${actor?.email || actor?.name || 'Admin'}: ${target.title}`,
      resolveErrorRecords: false
    }).catch(() => {});
  }

  return { ok: true, error: target };
}

function bulkResolveErrors(filters = {}, actor = null, noteText = '') {
  const store = loadStore();
  const nowIso = new Date().toISOString();
  const catFilter = String(filters.category || '').toLowerCase();
  const idsFilter = Array.isArray(filters.ids) && filters.ids.length ? new Set(filters.ids.map(String)) : null;

  let resolvedCount = 0;
  const incidentKeys = new Set();

  for (const target of store.errors) {
    if (!target || target.status === 'resolved') continue;
    if (idsFilter && !idsFilter.has(target.id)) continue;
    if (catFilter && catFilter !== 'all' && String(target.category || '').toLowerCase() !== catFilter) continue;

    target.status = 'resolved';
    target.resolvedAt = nowIso;
    target.resolvedBy = actor?.email || actor?.name || 'admin';
    const firstMs = new Date(target.firstSeenAt || nowIso).getTime();
    const refMs = target.lastReopenedAt ? Math.max(firstMs, new Date(target.lastReopenedAt).getTime()) : firstMs;
    target.resolutionTimeMs = Math.max(0, Date.now() - refMs);
    if (noteText && String(noteText).trim()) {
      target.notes = Array.isArray(target.notes) ? target.notes : [];
      target.notes.unshift({
        id: 'note_' + Date.now() + '_' + crypto.randomBytes(2).toString('hex'),
        text: redactString(noteText, 1200),
        author: actor?.name || actor?.email || 'Admin',
        authorRole: actor?.role || 'admin',
        at: nowIso
      });
    }
    if (target.incidentKey) incidentKeys.add(target.incidentKey);
    syncErrorToMongoAsync(target);
    resolvedCount += 1;
  }

  if (resolvedCount > 0) {
    saveStore(store);
    for (const incKey of incidentKeys) {
      resolveIncident(incKey, {
        reason: 'manual_bulk_resolved',
        summary: `Bulk resolved by ${actor?.email || actor?.name || 'Admin'}`,
        resolveErrorRecords: false
      }).catch(() => {});
    }
    recordEvent({
      level: 'info',
      category: 'system',
      source: 'backend',
      module: 'monitoring_errors',
      action: 'errors_bulk_resolved',
      title: `Bulk resolved ${resolvedCount} open error group(s)`,
      message: `Resolved ${resolvedCount} open/reopened error group(s) by ${actor?.email || 'admin'}.`,
      actor,
      metadata: { resolvedCount, category: catFilter || 'all' }
    });
    emitSocketToAdmins('monitoring:error-updated', { bulkResolved: true, resolvedCount, resolvedAt: nowIso });
  }

  const openRemaining = store.errors.filter((e) => e.status === 'open' || e.status === 'reopened').length;
  return { ok: true, resolvedCount, openRemaining };
}

function addErrorNote(id, text, actor = null) {
  const cleanText = redactString(String(text || '').trim(), 1500);
  if (!cleanText) {
    return { ok: false, status: 400, message: 'Investigation note text is required.' };
  }
  const store = loadStore();
  const target = store.errors.find((e) => e.id === id);
  if (!target) {
    return { ok: false, status: 404, message: 'Error record not found.' };
  }
  const note = {
    id: 'note_' + Date.now() + '_' + crypto.randomBytes(3).toString('hex'),
    text: cleanText,
    author: actor?.name || actor?.email || 'Admin',
    authorRole: actor?.role || 'admin',
    at: new Date().toISOString()
  };
  target.notes = Array.isArray(target.notes) ? target.notes : [];
  target.notes.unshift(note);
  saveStore(store);
  syncErrorToMongoAsync(target);
  return { ok: true, note, error: target };
}

function listEvents(filters = {}) {
  const store = loadStore();
  let cmsActivities = [];
  try {
    const cmsStore = require('./cmsStoreService');
    const rawLogs = cmsStore.listActivityLogs(250) || [];
    cmsActivities = rawLogs.map((a) => {
      let level = 'info';
      if (a.status === 'denied' || a.action === 'login_failed' || a.action === '2fa_failed' || a.resourceType === 'rbac') {
        level = 'security';
      } else if (a.status === 'failed') {
        level = 'error';
      } else if (a.action === 'auto_reopen') {
        level = 'info';
      }
      return {
        id: String(a._id || 'cms_' + a.createdAt),
        level,
        category: String(a.resourceType || 'cms'),
        source: 'backend',
        module: String(a.resourceType || 'cms'),
        action: String(a.action || 'activity'),
        title: redactString(a.summary || `${a.action} ${a.resourceType}`, 160),
        message: redactString(a.summary || '', 400),
        actor: {
          email: redactString(a.actorEmail || '', 120),
          name: redactString(a.actorName || '', 80),
          role: String(a.actorRole || '')
        },
        route: String(a.details?.path || ''),
        requestId: '',
        metadata: a.details ? redactSecretsDeep(a.details) : null,
        createdAt: a.createdAt
      };
    });
  } catch (_) {}

  const combinedMap = new Map();
  for (const e of store.events) {
    combinedMap.set(e.id, e);
  }
  for (const a of cmsActivities) {
    if (!combinedMap.has(a.id)) combinedMap.set(a.id, a);
  }

  let items = Array.from(combinedMap.values());
  const level = String(filters.level || '').toLowerCase();
  const category = String(filters.category || '').toLowerCase();
  const search = String(filters.search || '').trim().toLowerCase();
  const fromMs = filters.from ? new Date(filters.from).getTime() : null;
  const toMs = filters.to ? new Date(filters.to).getTime() : null;

  if (level && level !== 'all') {
    items = items.filter((e) => e.level === level);
  }
  if (category && category !== 'all') {
    items = items.filter((e) => String(e.category || '').toLowerCase() === category);
  }
  if (Number.isFinite(fromMs)) {
    items = items.filter((e) => new Date(e.createdAt).getTime() >= fromMs);
  }
  if (Number.isFinite(toMs)) {
    const adjustedTo = String(filters.to).length <= 10 ? toMs + 86399999 : toMs;
    items = items.filter((e) => new Date(e.createdAt).getTime() <= adjustedTo);
  }
  if (search) {
    items = items.filter((e) => {
      const hay = `${e.title} ${e.message} ${e.module} ${e.action} ${e.category} ${e.actor?.email || ''} ${e.route}`.toLowerCase();
      return hay.includes(search);
    });
  }

  items.sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());
  const limit = Math.max(1, Math.min(300, Number(filters.limit) || 120));

  return {
    events: items.slice(0, limit),
    totalFiltered: items.length,
    countsByLevel: {
      error: items.filter((e) => e.level === 'error').length,
      warning: items.filter((e) => e.level === 'warning').length,
      security: items.filter((e) => e.level === 'security').length,
      info: items.filter((e) => e.level === 'info').length
    }
  };
}

// ===== PERFORMANCE TRACKING =====
function recordApiMetric({ method, route, statusCode, durationMs, requestId } = {}) {
  try {
    const cleanRoute = normalizeRouteForFingerprint(route || '/');
    if (cleanRoute.startsWith('/api/v1/public/monitoring')) return;
    const entry = {
      at: new Date().toISOString(),
      method: String(method || 'GET').toUpperCase().slice(0, 10),
      route: cleanRoute,
      statusCode: Number(statusCode || 200),
      durationMs: Math.max(0, Math.round(Number(durationMs) || 0)),
      requestId: String(requestId || '').slice(0, 64)
    };
    apiMetricsBuffer.unshift(entry);
    if (apiMetricsBuffer.length > MAX_API_METRICS) {
      apiMetricsBuffer.length = MAX_API_METRICS;
    }
  } catch (_) {}
}

function recordClientVitals({ path: pagePath, ttfbMs, domContentLoadedMs, loadEventMs, fcpMs } = {}) {
  try {
    const clampMs = (v) => {
      const n = Number(v);
      return Number.isFinite(n) && n >= 0 && n <= 120000 ? Math.round(n) : null;
    };
    const entry = {
      at: new Date().toISOString(),
      path: redactString(String(pagePath || '/').split('?')[0], 120),
      ttfbMs: clampMs(ttfbMs),
      domContentLoadedMs: clampMs(domContentLoadedMs),
      loadEventMs: clampMs(loadEventMs),
      fcpMs: clampMs(fcpMs)
    };
    clientVitalsBuffer.unshift(entry);
    if (clientVitalsBuffer.length > MAX_CLIENT_VITALS) {
      clientVitalsBuffer.length = MAX_CLIENT_VITALS;
    }
    return entry;
  } catch (_) {
    return null;
  }
}

function percentile(sortedNums, p) {
  if (!sortedNums.length) return 0;
  const idx = Math.min(sortedNums.length - 1, Math.max(0, Math.ceil((p / 100) * sortedNums.length) - 1));
  return sortedNums[idx];
}

function avgNums(nums) {
  if (!nums.length) return 0;
  return Math.round(nums.reduce((a, b) => a + b, 0) / nums.length);
}

function getPerformanceMetrics() {
  const store = loadStore();
  const sample = apiMetricsBuffer.slice();
  const durations = sample.map((s) => s.durationMs).sort((a, b) => a - b);
  const failed5xx = sample.filter((s) => s.statusCode >= 500);
  const client4xx = sample.filter((s) => s.statusCode >= 400 && s.statusCode < 500);
  const slowRequests = sample.filter((s) => s.durationMs >= SLOW_REQUEST_THRESHOLD_MS);

  const byRoute = new Map();
  for (const item of sample) {
    const key = `${item.method} ${item.route}`;
    if (!byRoute.has(key)) {
      byRoute.set(key, {
        method: item.method,
        route: item.route,
        durations: [],
        errors: 0,
        lastSeenAt: item.at
      });
    }
    const r = byRoute.get(key);
    r.durations.push(item.durationMs);
    if (item.statusCode >= 500) r.errors += 1;
  }

  const routeBreakdown = Array.from(byRoute.values())
    .map((r) => {
      const sorted = r.durations.slice().sort((a, b) => a - b);
      return {
        method: r.method,
        route: r.route,
        count: sorted.length,
        avgMs: avgNums(sorted),
        p95Ms: percentile(sorted, 95),
        maxMs: sorted[sorted.length - 1] || 0,
        errors: r.errors,
        lastSeenAt: r.lastSeenAt
      };
    })
    .sort((a, b) => b.p95Ms - a.p95Ms || b.count - a.count)
    .slice(0, 15);

  const validTtfb = clientVitalsBuffer.map((v) => v.ttfbMs).filter((n) => n !== null);
  const validDcl = clientVitalsBuffer.map((v) => v.domContentLoadedMs).filter((n) => n !== null);
  const validLoad = clientVitalsBuffer.map((v) => v.loadEventMs).filter((n) => n !== null);
  const validFcp = clientVitalsBuffer.map((v) => v.fcpMs).filter((n) => n !== null);

  const mem = process.memoryUsage();
  const dbCheck = store.serviceHistory?.database || null;

  return {
    api: {
      sampleCount: sample.length,
      avgLatencyMs: avgNums(durations),
      p95LatencyMs: percentile(durations, 95),
      maxLatencyMs: durations.length ? durations[durations.length - 1] : 0,
      slowThresholdMs: SLOW_REQUEST_THRESHOLD_MS,
      slowRequestCount: slowRequests.length,
      failed5xxCount: failed5xx.length,
      client4xxCount: client4xx.length,
      errorRatePct: sample.length ? Number(((failed5xx.length / sample.length) * 100).toFixed(2)) : 0,
      topRoutes: routeBreakdown,
      recentSlowRequests: slowRequests.slice(0, 20)
    },
    frontend: {
      sampleCount: clientVitalsBuffer.length,
      avgTtfbMs: avgNums(validTtfb),
      avgDomContentLoadedMs: avgNums(validDcl),
      avgLoadEventMs: avgNums(validLoad),
      avgFcpMs: avgNums(validFcp),
      recentSamples: clientVitalsBuffer.slice(0, 15)
    },
    database: {
      mode: isMongoReady() ? 'mongodb+json' : (process.env.MONGODB_URI ? 'mongodb_disconnected_fallback' : 'json_file_store'),
      lastCheckLatencyMs: dbCheck?.latencyMs ?? null,
      lastCheckedAt: dbCheck?.lastCheckedAt || null
    },
    runtime: {
      environment: getEnvironmentName(),
      uptimeSeconds: Math.round(process.uptime()),
      heapUsedMb: Number((mem.heapUsed / (1024 * 1024)).toFixed(1)),
      rssMb: Number((mem.rss / (1024 * 1024)).toFixed(1)),
      nodeVersion: process.version
    }
  };
}

// ===== LIVE SERVICE HEALTH PROBES (GENUINE CHECKS, NEVER FABRICATED) =====
async function probeGeminiExternal() {
  const key = String(process.env.GEMINI_API_KEY || '').trim();
  if (!key) {
    return { configured: false, ok: false, status: 'unconfigured', error: 'GEMINI_API_KEY not set' };
  }
  const start = Date.now();
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 5000);
  try {
    const res = await fetch(`https://generativelanguage.googleapis.com/v1beta/models?pageSize=1&key=${encodeURIComponent(key)}`, {
      method: 'GET',
      signal: controller.signal
    });
    const latencyMs = Date.now() - start;
    if (!res.ok) {
      return { configured: true, ok: false, status: res.status === 401 || res.status === 403 ? 'down' : 'degraded', latencyMs, error: `HTTP ${res.status}` };
    }
    return { configured: true, ok: true, status: 'healthy', latencyMs };
  } catch (err) {
    return { configured: true, ok: false, status: 'down', latencyMs: Date.now() - start, error: redactString(err?.message || 'Gemini ping failed', 180) };
  } finally {
    clearTimeout(timer);
  }
}

async function probeGroqExternal() {
  const key = String(process.env.GROQ_API_KEY || '').trim();
  if (!key) {
    return { configured: false, ok: false, status: 'unconfigured', error: 'GROQ_API_KEY not set' };
  }
  const start = Date.now();
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 5000);
  try {
    const res = await fetch('https://api.groq.com/openai/v1/models', {
      method: 'GET',
      headers: { Authorization: `Bearer ${key}` },
      signal: controller.signal
    });
    const latencyMs = Date.now() - start;
    if (!res.ok) {
      return { configured: true, ok: false, status: res.status === 401 ? 'down' : 'degraded', latencyMs, error: `HTTP ${res.status}` };
    }
    return { configured: true, ok: true, status: 'healthy', latencyMs };
  } catch (err) {
    return { configured: true, ok: false, status: 'down', latencyMs: Date.now() - start, error: redactString(err?.message || 'Groq ping failed', 180) };
  } finally {
    clearTimeout(timer);
  }
}

function updateServiceHistoryRecord(store, serviceId, probeResult, nowIso, options = {}) {
  store.serviceHistory = store.serviceHistory && typeof store.serviceHistory === 'object' ? store.serviceHistory : {};
  const prev = store.serviceHistory[serviceId] || {
    status: 'unknown',
    lastCheckedAt: null,
    lastHealthyAt: null,
    lastFailureAt: null,
    lastError: null,
    latencyMs: null
  };

  const next = {
    status: probeResult.status,
    lastCheckedAt: nowIso,
    lastHealthyAt: probeResult.status === 'healthy' ? nowIso : prev.lastHealthyAt,
    lastFailureAt: (probeResult.status === 'degraded' || probeResult.status === 'down') ? nowIso : prev.lastFailureAt,
    lastError: (probeResult.status === 'degraded' || probeResult.status === 'down' || probeResult.status === 'unconfigured')
      ? (probeResult.error || null)
      : null,
    latencyMs: Number.isFinite(probeResult.latencyMs) ? probeResult.latencyMs : prev.latencyMs
  };
  store.serviceHistory[serviceId] = next;

  const wasFailing = prev.status === 'degraded' || prev.status === 'down';
  const isFailing = next.status === 'degraded' || next.status === 'down';
  const wasHealthy = prev.status === 'healthy';

  if (isFailing && (!wasFailing || prev.status !== next.status)) {
    recordEvent({
      level: next.status === 'down' ? 'error' : 'warning',
      category: serviceId === 'database' ? 'database' : serviceId === 'ai_providers' ? 'ai' : serviceId === 'notifications' ? 'email' : 'system',
      source: 'backend',
      module: `health:${serviceId}`,
      action: 'service_outage',
      title: `${probeResult.name} is ${next.status.toUpperCase()}`,
      message: next.lastError || `Health check reported ${next.status} for ${probeResult.name}.`,
      metadata: { serviceId, status: next.status, latencyMs: next.latencyMs }
    });
    if (!options?.suppressAlert) {
      maybeNotifyServiceState({
        serviceId,
        name: probeResult.name,
        state: next.status,
        error: next.lastError,
        isRecovery: false
      }).catch(() => {});
    }
  } else if (wasFailing && next.status === 'healthy') {
    recordEvent({
      level: 'info',
      category: serviceId === 'database' ? 'database' : serviceId === 'ai_providers' ? 'ai' : serviceId === 'notifications' ? 'email' : 'system',
      source: 'backend',
      module: `health:${serviceId}`,
      action: 'service_recovery',
      title: `${probeResult.name} recovered`,
      message: `${probeResult.name} passed live health check (${next.latencyMs ?? 0} ms).`,
      metadata: { serviceId, status: 'healthy', latencyMs: next.latencyMs }
    });
    if (!options?.suppressAlert) {
      maybeNotifyServiceState({
        serviceId,
        name: probeResult.name,
        state: 'healthy',
        latencyMs: next.latencyMs,
        isRecovery: true
      }).catch(() => {});
    }
  } else if (!wasHealthy && next.status === 'healthy' && !prev.lastCheckedAt) {
    // Baseline recorded silently
  }

  return next;
}

function recordServiceHint(serviceId, { name, status, error = null, latencyMs = null } = {}, options = {}) {
  try {
    if (!serviceId || !['healthy', 'degraded', 'down', 'unconfigured'].includes(status)) return null;
    const store = loadStore();
    const nowIso = new Date().toISOString();
    const next = updateServiceHistoryRecord(
      store,
      serviceId,
      {
        name: name || serviceId,
        status,
        error: error ? redactString(error, 200) : null,
        latencyMs
      },
      nowIso,
      options
    );
    saveStore(store);
    syncConfigToMongoAsync(store);
    return next;
  } catch (_) {
    return null;
  }
}

async function getHealthSnapshot({ probeExternal = false } = {}) {
  const store = loadStore();
  const nowIso = new Date().toISOString();
  const services = [];

  // 1. Backend / Express API
  const perfSample = apiMetricsBuffer.slice(0, 100);
  const recent5xx = perfSample.filter((r) => r.statusCode >= 500).length;
  const backendErrorRate = perfSample.length ? recent5xx / perfSample.length : 0;
  const backendStatus = backendErrorRate > 0.35 ? 'down' : backendErrorRate > 0.1 ? 'degraded' : 'healthy';
  services.push({
    id: 'backend_api',
    name: 'Backend API Server',
    status: backendStatus,
    latencyMs: perfSample.length ? avgNums(perfSample.map((r) => r.durationMs)) : 1,
    summary: `Process uptime ${Math.round(process.uptime())}s · ${perfSample.length ? `${recent5xx}/${perfSample.length} recent 5xx` : 'Express ready'}`,
    error: backendStatus !== 'healthy' ? `Elevated 5xx rate (${(backendErrorRate * 100).toFixed(1)}%)` : null
  });

  // 2. Database & CMS Store
  const dbStart = Date.now();
  let dbStatus = 'healthy';
  let dbErr = null;
  let dbSummary = '';
  const hasMongoUri = Boolean(process.env.MONGODB_URI && String(process.env.MONGODB_URI).trim());
  let mongoOk = false;
  if (hasMongoUri) {
    try {
      const mongoose = require('mongoose');
      if (mongoose.connection && mongoose.connection.readyState === 1) {
        await mongoose.connection.db.admin().ping();
        mongoOk = true;
      } else {
        dbStatus = 'degraded';
        dbErr = 'MONGODB_URI is configured but Mongoose connection is not active (using JSON fallback).';
      }
    } catch (e) {
      dbStatus = 'degraded';
      dbErr = redactString(e?.message || 'MongoDB ping failed', 180);
    }
  }
  try {
    const cmsStore = require('./cmsStoreService');
    const cms = cmsStore.loadStore();
    if (!cms || !cms.settings) throw new Error('CMS store payload invalid');
    ensureDirSafe(DATA_DIR);
    const probePath = path.join(DATA_DIR, `.healthcheck.${process.pid}.tmp`);
    fs.writeFileSync(probePath, 'ok', 'utf8');
    fs.unlinkSync(probePath);
    dbSummary = mongoOk
      ? `MongoDB connected + JSON store writable (${cms.projects?.length || 0} projects)`
      : `JSON Store read/write OK (${cms.projects?.length || 0} projects${hasMongoUri ? ', Mongo fallback active' : ''})`;
  } catch (e) {
    dbStatus = mongoOk ? 'degraded' : 'down';
    dbErr = redactString(e?.message || 'CMS data store read/write failed', 180);
    dbSummary = 'CMS persistent store probe failed';
  }
  services.push({
    id: 'database',
    name: 'Database & CMS Store',
    status: dbStatus,
    latencyMs: Date.now() - dbStart,
    summary: dbSummary,
    error: dbErr
  });

  // 3. Authentication & 2FA Sessions
  const authStart = Date.now();
  let authStatus = 'healthy';
  let authErr = null;
  let authSummary = '';
  try {
    const adminAuthService = require('./adminAuthService');
    const securityStore = require('./authSecurityStore');
    const rec = adminAuthService.loadAdminRecord();
    const encConfigured = securityStore.isPersistentEncryptionConfigured();
    if (!rec.configured) {
      authStatus = 'degraded';
      authErr = 'Owner admin credentials have not been claimed/configured yet.';
      authSummary = 'Bootstrap setup pending';
    } else if (!encConfigured && process.env.NODE_ENV === 'production') {
      authStatus = 'degraded';
      authErr = 'Persistent TOTP/JWT encryption key env is missing; using runtime fallback.';
      authSummary = `Admin auth active (${rec.source}) · ephemeral secret warning`;
    } else {
      authSummary = `Admin auth ready (${rec.source}) · TOTP & HMAC sessions active`;
    }
  } catch (e) {
    authStatus = 'down';
    authErr = redactString(e?.message || 'Auth subsystem check failed', 180);
    authSummary = 'Auth subsystem check failed';
  }
  services.push({
    id: 'auth_security',
    name: 'Auth & 2FA Security',
    status: authStatus,
    latencyMs: Date.now() - authStart,
    summary: authSummary,
    error: authErr
  });

  // 4. AI Providers (Gemini / Groq)
  const geminiConfigured = Boolean(String(process.env.GEMINI_API_KEY || '').trim());
  const groqConfigured = Boolean(String(process.env.GROQ_API_KEY || '').trim());
  const aiUsage = runtimeConfigService.getUsageSummary();
  let aiStatus = 'unconfigured';
  let aiLatency = null;
  let aiErr = null;
  let aiSummary = 'No AI provider keys configured (GEMINI_API_KEY / GROQ_API_KEY missing)';

  if (probeExternal && (geminiConfigured || groqConfigured)) {
    const [gRes, qRes] = await Promise.all([
      geminiConfigured ? probeGeminiExternal() : Promise.resolve(null),
      groqConfigured ? probeGroqExternal() : Promise.resolve(null)
    ]);
    const activeChecks = [gRes, qRes].filter(Boolean);
    const anyHealthy = activeChecks.some((r) => r.ok);
    const allHealthy = activeChecks.every((r) => r.ok);
    aiStatus = allHealthy ? 'healthy' : anyHealthy ? 'degraded' : 'down';
    aiLatency = activeChecks.find((r) => Number.isFinite(r.latencyMs))?.latencyMs ?? null;
    const failedParts = activeChecks.filter((r) => !r.ok).map((r) => r.error).filter(Boolean);
    aiErr = failedParts.length ? failedParts.join(' | ') : null;
    aiSummary = `Gemini: ${gRes ? gRes.status : 'off'} · Groq: ${qRes ? qRes.status : 'off'} · Errors today: ${aiUsage?.daily?.errors || 0}`;
  } else if (geminiConfigured || groqConfigured) {
    const prevAi = store.serviceHistory?.ai_providers;
    const errsToday = Number(aiUsage?.daily?.errors || 0);
    const reqsToday = Number(aiUsage?.daily?.textRequests || 0);
    if (prevAi && prevAi.lastCheckedAt && ['healthy', 'degraded', 'down'].includes(prevAi.status)) {
      aiStatus = prevAi.status;
      aiLatency = prevAi.latencyMs;
      aiErr = prevAi.lastError;
    } else {
      aiStatus = errsToday > 0 && reqsToday === 0 ? 'degraded' : 'healthy';
    }
    aiSummary = `Configured (${[geminiConfigured ? 'Gemini' : null, groqConfigured ? 'Groq' : null].filter(Boolean).join(' + ')}) · Daily reqs: ${reqsToday}, errors: ${errsToday}`;
  }
  services.push({
    id: 'ai_providers',
    name: 'AI Providers (Gemini / Groq)',
    status: aiStatus,
    latencyMs: aiLatency,
    summary: aiSummary,
    error: aiErr
  });

  // 5. Chat & Socket.IO Realtime
  const chatStart = Date.now();
  let chatStatus = 'healthy';
  let chatErr = null;
  let chatSummary = '';
  try {
    const chatFallbackStore = require('./chatFallbackStore');
    const counts = chatFallbackStore.getDashboardConversationCounts();
    const socketAttached = Boolean(ioRef && ioRef.engine);
    const connectedClients = socketAttached
      ? Number(ioRef.sockets?.sockets?.size ?? ioRef.engine?.clientsCount ?? 0)
      : 0;
    const adminRoomClients = socketAttached
      ? Number(ioRef.sockets?.adapter?.rooms?.get('admin-room')?.size ?? 0)
      : 0;
    const configuredTransports = Array.isArray(ioRef?.opts?.transports) && ioRef.opts.transports.length
      ? ioRef.opts.transports.join('+')
      : 'polling+websocket';
    if (!socketAttached) {
      chatStatus = 'degraded';
      chatErr = 'Socket.IO server reference is not attached in this process.';
    }
    chatSummary = `${socketAttached ? `Socket.IO live (${configuredTransports} · ${connectedClients} connected · ${adminRoomClients} admin)` : 'Socket.IO detached'} · ${counts.visibleConversations || 0} handover threads`;
  } catch (e) {
    chatStatus = 'down';
    chatErr = redactString(e?.message || 'Chat store check failed', 180);
    chatSummary = 'Chat storage probe failed';
  }
  services.push({
    id: 'realtime_chat',
    name: 'Visitor Chat & Socket.IO',
    status: chatStatus,
    latencyMs: Date.now() - chatStart,
    summary: chatSummary,
    error: chatErr
  });

  // 6. File & Media Storage
  const fsStart = Date.now();
  let fsStatus = 'healthy';
  let fsErr = null;
  let fsSummary = '';
  try {
    ensureDirSafe(UPLOADS_PUBLIC_DIR);
    const probeFile = path.join(UPLOADS_PUBLIC_DIR, `.health.${process.pid}.tmp`);
    fs.writeFileSync(probeFile, 'ok', 'utf8');
    fs.unlinkSync(probeFile);
    const count = fs.existsSync(UPLOADS_PUBLIC_DIR) ? fs.readdirSync(UPLOADS_PUBLIC_DIR).filter((f) => !f.startsWith('.')).length : 0;
    fsSummary = `Uploads directory writable (${count} public files)`;
  } catch (e) {
    fsStatus = 'down';
    fsErr = redactString(e?.message || 'Uploads directory not writable', 180);
    fsSummary = 'File storage probe failed';
  }
  services.push({
    id: 'file_storage',
    name: 'File & Media Storage',
    status: fsStatus,
    latencyMs: Date.now() - fsStart,
    summary: fsSummary,
    error: fsErr
  });

  // 7. Notification Channels (Gmail API / SMTP Email, Telegram, WhatsApp)
  const notifStart = Date.now();
  const emailProvider = typeof emailService.getEmailProvider === 'function' ? emailService.getEmailProvider() : 'gmail_api';
  const emailLabel = emailProvider === 'smtp' ? 'SMTP' : 'Gmail API';
  const emailCfg = typeof emailService.isEmailConfigured === 'function' ? emailService.isEmailConfigured() : emailService.isSmtpConfigured();
  const tgCfg = telegramService.isTelegramConfigured();
  const waCfg = whatsappUtils.isWhatsAppConfigured();
  let notifStatus = 'unconfigured';
  let notifErr = null;
  let notifLatency = null;
  let notifSummary = 'No external notification channels configured (Email / Telegram / WhatsApp missing)';

  if (probeExternal && (emailCfg || tgCfg)) {
    const [emailProbe, tgProbe] = await Promise.all([
      emailCfg
        ? (typeof emailService.verifyEmailConnection === 'function'
            ? emailService.verifyEmailConnection()
            : emailService.verifySmtpConnection())
        : Promise.resolve(null),
      tgCfg ? telegramService.verifyTelegramBot() : Promise.resolve(null)
    ]);
    const checked = [emailProbe, tgProbe].filter(Boolean);
    const anyOk = checked.some((c) => c.ok);
    const allOk = checked.every((c) => c.ok);
    notifStatus = allOk ? 'healthy' : anyOk ? 'degraded' : 'down';
    notifLatency = checked.find((c) => Number.isFinite(c.latencyMs))?.latencyMs ?? (Date.now() - notifStart);
    const errs = checked.filter((c) => !c.ok).map((c) => c.error).filter(Boolean);
    notifErr = errs.length ? errs.join(' | ') : null;
    notifSummary = `Email (${emailLabel}): ${emailProbe ? emailProbe.status : 'off'} · Telegram: ${tgProbe ? tgProbe.status : 'off'} · WhatsApp: ${waCfg ? 'configured' : 'off'}`;
  } else if (emailCfg || tgCfg || waCfg) {
    const prevNotif = store.serviceHistory?.notifications;
    notifStatus = (prevNotif && ['healthy', 'degraded', 'down'].includes(prevNotif.status)) ? prevNotif.status : 'healthy';
    notifLatency = prevNotif?.latencyMs ?? (Date.now() - notifStart);
    notifErr = prevNotif?.lastError || null;
    notifSummary = `Email (${emailLabel}): ${emailCfg ? 'configured' : 'off'} · Telegram: ${tgCfg ? 'configured' : 'off'} · WhatsApp: ${waCfg ? 'configured' : 'off'}`;
  }
  services.push({
    id: 'notifications',
    name: 'Notification Channels (Email / Telegram / WhatsApp)',
    status: notifStatus,
    latencyMs: notifLatency,
    summary: notifSummary,
    error: notifErr
  });

  const enriched = services.map((svc) => {
    const history = updateServiceHistoryRecord(store, svc.id, svc, nowIso);
    return {
      ...svc,
      lastCheckedAt: history.lastCheckedAt,
      lastHealthyAt: history.lastHealthyAt,
      lastFailureAt: history.lastFailureAt,
      lastError: history.lastError
    };
  });

  saveStore(store);
  syncConfigToMongoAsync(store);

  const downCount = enriched.filter((s) => s.status === 'down').length;
  const degradedCount = enriched.filter((s) => s.status === 'degraded').length;
  const overallStatus = downCount > 0 ? 'down' : degradedCount > 0 ? 'degraded' : 'healthy';
  const emailDiag = typeof emailService.getEmailDiagnostic === 'function'
    ? emailService.getEmailDiagnostic()
    : (typeof emailService.getSmtpDiagnostic === 'function' ? emailService.getSmtpDiagnostic() : null);

  return {
    overallStatus,
    checkedAt: nowIso,
    probeExternal: Boolean(probeExternal),
    services: enriched,
    integrations: {
      emailProvider,
      emailConfigured: emailCfg,
      smtpConfigured: emailCfg,
      smtpRecipientConfigured: Boolean(emailService.getOwnerNotifyRecipient()),
      emailDiagnostic: emailDiag,
      smtpDiagnostic: emailDiag,
      telegramConfigured: tgCfg,
      whatsappConfigured: waCfg,
      geminiConfigured,
      groqConfigured,
      mongoConfigured: hasMongoUri,
      mongoConnected: mongoOk
    }
  };
}

// ===== OPTIONAL READ-ONLY AI ERROR INVESTIGATION =====
async function investigateErrorWithAi(errorId, actor = null) {
  const aiModelService = require('./aiModelService');
  const creds = aiModelService.getProviderCredentialsStatus();
  if (!creds.gemini?.configured && !creds.groq?.configured) {
    return {
      ok: false,
      status: 503,
      message: 'No AI provider API key is configured on the server, so AI error investigation is unavailable.'
    };
  }

  const store = loadStore();
  const errRec = store.errors.find((e) => e.id === errorId);
  if (!errRec) {
    return { ok: false, status: 404, message: 'Error record not found.' };
  }

  // Gather safe allowlisted code excerpts (redacted by adminAiService.safeReadCodeExcerpt)
  const excerpts = [];
  try {
    const adminAi = require('./adminAiService');
    if (typeof adminAi.safeReadCodeExcerpt === 'function') {
      const candidateFiles = new Set(['server.ts', 'server-backend/app.js']);
      const mod = String(errRec.module || '').toLowerCase();
      if (mod.includes('auth') || mod.includes('2fa')) {
        candidateFiles.add('server-backend/routes/auth.js');
        candidateFiles.add('server-backend/services/adminAuthService.js');
      }
      if (mod.includes('maint')) {
        candidateFiles.add('server-backend/middleware/maintenance.js');
        candidateFiles.add('server-backend/services/maintenanceSchedulerService.js');
      }
      if (mod.includes('ai')) {
        candidateFiles.add('server-backend/services/aiModelService.js');
      }
      if (mod.includes('cms') || mod.includes('project') || mod.includes('blog')) {
        candidateFiles.add('server-backend/services/cmsStoreService.js');
        candidateFiles.add('server-backend/routes/admin.js');
      }
      if (errRec.source === 'frontend' || mod.includes('frontend')) {
        candidateFiles.add('assets/js/api.js');
      }
      // Also parse allowlisted file paths from redacted stack trace
      const stackMatches = String(errRec.stackTrace || '').match(/(?:server\.ts|server-backend\/[a-zA-Z0-9_/-]+\.js|assets\/js\/[a-zA-Z0-9_/-]+\.js)/g) || [];
      stackMatches.slice(0, 3).forEach((f) => candidateFiles.add(f));

      const terms = [errRec.errorType, errRec.module, ...(String(errRec.route || '').split('/').filter((s) => s.length >= 3))].slice(0, 5);
      for (const rel of Array.from(candidateFiles).slice(0, 4)) {
        const ex = adminAi.safeReadCodeExcerpt(rel, terms, 24);
        if (ex && ex.excerpt) {
          excerpts.push(`File: ${ex.file}\n${redactString(ex.excerpt, 1400)}`);
        }
      }
    }
  } catch (_) {}

  const sanitizedDiagnostic = {
    title: redactString(errRec.title, 180),
    errorType: errRec.errorType,
    severity: errRec.severity,
    category: errRec.category,
    source: errRec.source,
    module: errRec.module,
    route: redactString(errRec.route, 200),
    method: errRec.method,
    statusCode: errRec.statusCode,
    environment: errRec.environment,
    occurrenceCount: errRec.occurrenceCount,
    status: errRec.status,
    message: redactString(errRec.message, 600),
    stackTrace: redactString(errRec.stackTrace, 2000),
    context: redactSecretsDeep(errRec.context || {})
  };

  const prompt = [
    'You are a senior full-stack software engineer helping an admin diagnose an error in the GEEOOH portfolio & CMS application.',
    'Analyze ONLY the sanitized diagnostic record and allowlisted code excerpts below.',
    'CRITICAL SAFETY RULES:',
    '- Provide advisory diagnosis ONLY. Never claim you modified code, database records, or settings.',
    '- Any proposed fix must be reviewed and applied manually or via an explicit approval workflow.',
    '- Be concrete, accurate, and concise. Never invent file paths that are not grounded in the diagnostic or typical Express/Vite structure.',
    '- Output strictly valid JSON with keys: explanation (string), rootCauses (string[]), filesToInspect (string[]), recommendedFix (string), risks (string[]).',
    '',
    'DIAGNOSTIC RECORD (JSON):',
    JSON.stringify(sanitizedDiagnostic, null, 2),
    excerpts.length ? '\nALLOWLISTED CODE EXCERPTS:\n' + excerpts.join('\n\n') : ''
  ].join('\n');

  const start = Date.now();
  try {
    const aiRes = await aiModelService.executeTaskGeneration({
      taskKey: 'code_analysis',
      systemInstruction:
        'Return strictly valid JSON describing the error diagnosis with keys: explanation, rootCauses, filesToInspect, recommendedFix, risks.',
      messages: [{ role: 'user', content: prompt }],
      temperature: 0.2,
      maxTokens: 1400,
      timeoutMs: 18000,
      jsonObjectMode: true,
      requiredCapabilities: ['text', 'structuredOutput']
    });

    const rawText = String(aiRes?.text || '')
      .replace(/^```json\s*/i, '')
      .replace(/```$/i, '')
      .trim();
    const parsed = JSON.parse(rawText);
    const usedModelLabel = `${aiRes.provider}/${aiRes.model}`;
    const investigation = {
      explanation: redactString(parsed.explanation || '', 1200),
      rootCauses: Array.isArray(parsed.rootCauses) ? parsed.rootCauses.slice(0, 6).map((x) => redactString(x, 300)) : [],
      filesToInspect: Array.isArray(parsed.filesToInspect) ? parsed.filesToInspect.slice(0, 8).map((x) => redactString(x, 180)) : [],
      recommendedFix: redactString(parsed.recommendedFix || '', 1600),
      risks: Array.isArray(parsed.risks) ? parsed.risks.slice(0, 6).map((x) => redactString(x, 300)) : [],
      model: usedModelLabel,
      usedFallback: Boolean(aiRes.usedFallback),
      latencyMs: aiRes.latencyMs || (Date.now() - start),
      analyzedAt: new Date().toISOString(),
      analyzedBy: actor?.email || actor?.name || 'admin',
      advisoryOnly: true
    };

    errRec.aiInvestigation = investigation;
    saveStore(store);
    syncErrorToMongoAsync(errRec);

    recordEvent({
      level: 'info',
      category: 'ai',
      source: 'backend',
      module: 'monitoring_ai',
      action: 'ai_error_investigation',
      title: `AI advisory diagnosis generated for ${errRec.id}`,
      message: `Read-only diagnostic analysis completed using ${usedModelLabel} (${investigation.latencyMs} ms).`,
      actor,
      metadata: { errorId: errRec.id, model: usedModelLabel }
    });

    return { ok: true, investigation, error: errRec };
  } catch (err) {
    const userSafeMsg = aiModelService.normalizeUserFacingAiError(err);
    return {
      ok: false,
      status: err?.httpStatus || 503,
      message: userSafeMsg
    };
  }
}

// ===== NOTIFICATIONS & PREFERENCES =====
function getNotificationPrefs() {
  const store = loadStore();
  return {
    prefs: normalizeNotificationPrefs(store.notificationPrefs),
    history: (store.notificationHistory || []).slice(0, 50),
    channelsAvailability: {
      dashboard: true,
      email: typeof emailService.isEmailConfigured === 'function' ? emailService.isEmailConfigured() : emailService.isSmtpConfigured(),
      emailProvider: typeof emailService.getEmailProvider === 'function' ? emailService.getEmailProvider() : 'gmail_api',
      emailRecipientSet: Boolean(emailService.getOwnerNotifyRecipient()),
      telegram: telegramService.isTelegramConfigured()
    }
  };
}

function updateNotificationPrefs(patch = {}, actor = null) {
  const store = loadStore();
  const next = normalizeNotificationPrefs(
    {
      ...patch,
      updatedAt: new Date().toISOString(),
      updatedBy: actor?.email || actor?.name || 'admin'
    },
    store.notificationPrefs
  );
  store.notificationPrefs = next;
  saveStore(store);
  syncConfigToMongoAsync(store);

  recordEvent({
    level: 'info',
    category: 'system',
    source: 'backend',
    module: 'monitoring_notifications',
    action: 'update_notification_prefs',
    title: 'Updated monitoring notification preferences',
    message: `Enabled=${next.enabled}, MinSeverity=${next.minSeverity}, Channels=[${Object.keys(next.channels).filter((k) => next.channels[k]).join(', ')}]`,
    actor
  });

  return getNotificationPrefs();
}

function meetsMinSeverity(severity, minSeverity) {
  const minRank = SEVERITY_RANK[minSeverity] || SEVERITY_RANK.error;
  const sevRank = SEVERITY_RANK[severity] || SEVERITY_RANK.error;
  return sevRank >= minRank;
}

function canPassCooldown(store, cooldownKey, cooldownMinutes) {
  const lastMs = Number(store.cooldownMap?.[cooldownKey] || 0);
  const waitMs = Math.max(1, Number(cooldownMinutes || 15)) * 60 * 1000;
  return (Date.now() - lastMs) >= waitMs;
}

function withIncidentLock(lockKey, taskFn) {
  const key = String(lockKey || '__global__');
  const prev = incidentLockMap.get(key) || Promise.resolve();
  const next = prev
    .catch(() => {})
    .then(() => taskFn())
    .finally(() => {
      if (incidentLockMap.get(key) === next) {
        incidentLockMap.delete(key);
      }
    });
  incidentLockMap.set(key, next);
  return next;
}

function canSendTelegramWithinRateLimit(alertKind = 'initial') {
  const now = Date.now();
  while (telegramRateTimestamps.length && (now - telegramRateTimestamps[0]) > TELEGRAM_RATE_WINDOW_HOUR_MS) {
    telegramRateTimestamps.shift();
  }
  const inLast5Min = telegramRateTimestamps.filter((t) => (now - t) <= TELEGRAM_RATE_WINDOW_5MIN_MS).length;
  const limit5Min = alertKind === 'recovered' ? TELEGRAM_MAX_PER_5MIN + 2 : TELEGRAM_MAX_PER_5MIN;
  const limitHour = alertKind === 'recovered' ? TELEGRAM_MAX_PER_HOUR + 4 : TELEGRAM_MAX_PER_HOUR;
  if (inLast5Min >= limit5Min || telegramRateTimestamps.length >= limitHour) {
    return false;
  }
  telegramRateTimestamps.push(now);
  return true;
}

async function deliverAlertChannels({
  store,
  prefs,
  triggerType,
  alertKind = 'initial',
  title,
  severity = 'error',
  category = 'system',
  module = 'core',
  summary = '',
  count = 1,
  suppressedCount = 0,
  durationMs = null,
  route = '',
  requestId = '',
  incidentKey = '',
  isTest = false
}) {
  const deliveries = {};
  const cleanTitle = redactString(title, 150);
  const cleanSummary = redactString(summary, 500);

  if (prefs.channels.dashboard) {
    emitSocketToAdmins('monitoring:alert', {
      id: 'alr_' + Date.now(),
      triggerType,
      alertKind,
      incidentKey,
      title: cleanTitle,
      severity,
      category,
      module,
      summary: cleanSummary,
      count,
      suppressedCount,
      durationMs,
      route,
      isTest,
      at: new Date().toISOString()
    });
    deliveries.dashboard = { ok: true };
  } else {
    deliveries.dashboard = { ok: false, skipped: true, reason: 'channel_disabled' };
  }

  // Never attempt to email about an active failing email outage (loop/delay guard); recovery can still notify
  const isFailingEmailIncident =
    !isTest &&
    alertKind !== 'recovered' &&
    (category === 'email' || String(incidentKey || '').startsWith('email:smtp_') || String(incidentKey || '').startsWith('email:gmail_'));

  if (prefs.channels.email && !isFailingEmailIncident) {
    const publicOrigin = String(process.env.PUBLIC_SITE_URL || process.env.APP_URL || '').trim();
    deliveries.email = await emailService.sendMonitoringAlertEmail({
      title: cleanTitle,
      severity,
      category,
      module,
      summary: cleanSummary,
      count,
      route,
      requestId,
      isTest,
      siteOrigin: publicOrigin
    });
  } else {
    deliveries.email = {
      ok: false,
      skipped: true,
      reason: isFailingEmailIncident ? 'email_outage_loop_guard' : 'channel_disabled'
    };
  }

  if (prefs.channels.telegram) {
    if (!isTest && !canSendTelegramWithinRateLimit(alertKind)) {
      deliveries.telegram = { ok: false, skipped: true, reason: 'telegram_global_rate_limit' };
    } else {
      deliveries.telegram = await telegramService.sendTelegramMonitoringAlert({
        title: cleanTitle,
        severity,
        category,
        module,
        summary: cleanSummary,
        count,
        suppressedCount,
        alertKind: isTest ? 'test' : alertKind,
        durationMs,
        route,
        isTest
      });
    }
  } else {
    deliveries.telegram = { ok: false, skipped: true, reason: 'channel_disabled' };
  }

  const record = {
    id: 'ntf_' + Date.now() + '_' + crypto.randomBytes(3).toString('hex'),
    triggerType: triggerType || 'alert',
    alertKind: isTest ? 'test' : alertKind,
    incidentKey: incidentKey || undefined,
    title: cleanTitle,
    severity,
    category,
    module,
    summary: redactString(cleanSummary, 300),
    count: Number(count) || 1,
    suppressedCount: Number(suppressedCount) || 0,
    isTest: Boolean(isTest),
    deliveries: {
      dashboard: { ok: Boolean(deliveries.dashboard?.ok), skipped: Boolean(deliveries.dashboard?.skipped) },
      email: {
        ok: Boolean(deliveries.email?.ok),
        skipped: Boolean(deliveries.email?.skipped),
        error: deliveries.email?.error ? redactString(deliveries.email.error, 160) : undefined
      },
      telegram: {
        ok: Boolean(deliveries.telegram?.ok),
        skipped: Boolean(deliveries.telegram?.skipped),
        error: deliveries.telegram?.error ? redactString(deliveries.telegram.error, 160) : undefined
      }
    },
    at: new Date().toISOString()
  };

  store.notificationHistory = Array.isArray(store.notificationHistory) ? store.notificationHistory : [];
  store.notificationHistory.unshift(record);
  if (store.notificationHistory.length > 100) {
    store.notificationHistory = store.notificationHistory.slice(0, 100);
  }
  saveStore(store);
  syncConfigToMongoAsync(store);

  return { dispatched: true, record, deliveries };
}

async function dispatchAlert({
  alertKey,
  triggerType,
  alertKind = 'initial',
  title,
  severity = 'error',
  category = 'system',
  module = 'core',
  summary = '',
  count = 1,
  suppressedCount = 0,
  durationMs = null,
  route = '',
  requestId = '',
  incidentKey = '',
  isTest = false
}) {
  const lockId = isTest ? '__test__' : (incidentKey || alertKey || '__default__');
  return withIncidentLock(lockId, async () => {
    const store = loadStore();
    const prefs = store.notificationPrefs || getDefaultNotificationPrefs();

    if (!isTest) {
      if (!prefs.enabled) return { dispatched: false, reason: 'disabled' };
      if (triggerType && prefs.triggers && prefs.triggers[triggerType] === false) {
        return { dispatched: false, reason: 'trigger_disabled' };
      }
      if (triggerType !== 'service_recovery' && triggerType !== 'service_outage') {
        if (!meetsMinSeverity(severity, prefs.minSeverity)) {
          return { dispatched: false, reason: 'below_min_severity' };
        }
      }
      if (alertKey && !canPassCooldown(store, alertKey, prefs.cooldownMinutes)) {
        return { dispatched: false, reason: 'cooldown_active' };
      }
      if (alertKey) {
        // Claim cooldown BEFORE awaiting network calls to eliminate concurrent duplicate races
        store.cooldownMap = store.cooldownMap || {};
        store.cooldownMap[alertKey] = Date.now();
        saveStore(store);
      }
    }

    return deliverAlertChannels({
      store,
      prefs,
      triggerType,
      alertKind,
      title,
      severity,
      category,
      module,
      summary,
      count,
      suppressedCount,
      durationMs,
      route,
      requestId,
      incidentKey: incidentKey || alertKey || '',
      isTest
    });
  });
}

async function maybeNotifyForError(errRec, { wasReopened = false } = {}) {
  const incKey = errRec.incidentKey || resolveIncidentKey(errRec);
  if (incKey === 'api:cold_start_wake') {
    return { dispatched: false, reason: 'cold_start_wake_suppressed' };
  }
  return withIncidentLock(incKey, async () => {
    const store = loadStore();
    const prefs = store.notificationPrefs || getDefaultNotificationPrefs();
    if (!prefs.enabled) return { dispatched: false, reason: 'disabled' };

    let triggerType = null;
    if (errRec.severity === 'critical') {
      triggerType = 'critical_errors';
    } else if (errRec.severity === 'security' || errRec.category === 'security') {
      triggerType = 'auth_anomalies';
    } else if (errRec.category === 'ai') {
      triggerType = 'ai_failures';
    } else {
      triggerType = 'critical_errors';
    }

    const triggerAllowed =
      prefs.triggers?.[triggerType] !== false ||
      prefs.triggers?.repeated_failures !== false;

    const nowMs = Date.now();
    const nowIso = new Date(nowMs).toISOString();
    store.incidents = store.incidents && typeof store.incidents === 'object' ? store.incidents : {};
    let incident = store.incidents[incKey];

    const severityEligible = meetsMinSeverity(errRec.severity, prefs.minSeverity);
    if (!severityEligible || !triggerAllowed) {
      // Still track occurrence internally even if below alert severity/trigger threshold
      if (incident && incident.status === 'active') {
        incident.occurrenceCount = Number(incident.occurrenceCount || 0) + 1;
        incident.lastSeenAt = nowIso;
        incident.suppressedSinceLastAlert = Number(incident.suppressedSinceLastAlert || 0) + 1;
        incident.totalSuppressed = Number(incident.totalSuppressed || 0) + 1;
        saveStore(store);
      }
      return { dispatched: false, reason: !severityEligible ? 'below_min_severity' : 'trigger_disabled' };
    }

    if (!incident || incident.status !== 'active') {
      const reopened = Boolean(incident && incident.status === 'resolved') || wasReopened;
      incident = {
        incidentKey: incKey,
        fingerprint: errRec.fingerprint,
        category: errRec.category,
        module: errRec.module,
        severity: errRec.severity,
        title: redactString(errRec.title || 'System Incident', 140),
        summary: redactString(errRec.message || '', 300),
        route: errRec.route || '',
        status: 'active',
        firstSeenAt: nowIso,
        lastSeenAt: nowIso,
        occurrenceCount: Number(errRec.occurrenceCount || 1),
        suppressedSinceLastAlert: 0,
        totalSuppressed: 0,
        initialAlertSentAt: nowIso,
        lastNotifiedAt: nowIso,
        lastSummarySentAt: null,
        resolvedAt: null,
        resolvedReason: null,
        reopenCount: Number(incident?.reopenCount || 0) + (reopened ? 1 : 0)
      };
      store.incidents[incKey] = incident;
      saveStore(store);
      syncConfigToMongoAsync(store);

      return deliverAlertChannels({
        store,
        prefs,
        triggerType,
        alertKind: 'initial',
        title: reopened ? `Reopened: ${errRec.title}` : errRec.title,
        severity: errRec.severity,
        category: errRec.category,
        module: errRec.module,
        summary: `${errRec.message}${reopened ? ' (Issue returned after recovery)' : ''}`,
        count: incident.occurrenceCount,
        suppressedCount: 0,
        route: errRec.route,
        requestId: errRec.requestId,
        incidentKey: incKey
      });
    }

    // Active incident already open: increment internal counts & suppress repeats until summary interval
    incident.occurrenceCount = Math.max(Number(incident.occurrenceCount || 1) + 1, Number(errRec.occurrenceCount || 1));
    incident.lastSeenAt = nowIso;
    if ((SEVERITY_RANK[errRec.severity] || 0) > (SEVERITY_RANK[incident.severity] || 0)) {
      incident.severity = errRec.severity;
    }

    const summaryWaitMs = Math.max(1, Number(prefs.summaryIntervalMinutes || 60)) * 60 * 1000;
    const lastNotifMs = Date.parse(incident.lastNotifiedAt || incident.initialAlertSentAt || 0) || 0;
    const newSuppressed = Number(incident.suppressedSinceLastAlert || 0) + 1;

    if ((nowMs - lastNotifMs) >= summaryWaitMs && newSuppressed > 0) {
      incident.lastNotifiedAt = nowIso;
      incident.lastSummarySentAt = nowIso;
      incident.suppressedSinceLastAlert = 0;
      incident.totalSuppressed = Number(incident.totalSuppressed || 0) + 1;
      saveStore(store);
      syncConfigToMongoAsync(store);

      return deliverAlertChannels({
        store,
        prefs,
        triggerType,
        alertKind: 'summary',
        title: `Ongoing: ${incident.title}`,
        severity: incident.severity,
        category: incident.category,
        module: incident.module,
        summary: `${errRec.message} (${newSuppressed} repeated occurrence(s) suppressed since last update)`,
        count: incident.occurrenceCount,
        suppressedCount: incident.totalSuppressed,
        durationMs: Math.max(0, nowMs - (Date.parse(incident.firstSeenAt) || nowMs)),
        route: errRec.route || incident.route,
        requestId: errRec.requestId,
        incidentKey: incKey
      });
    }

    incident.suppressedSinceLastAlert = newSuppressed;
    incident.totalSuppressed = Number(incident.totalSuppressed || 0) + 1;
    saveStore(store);

    return {
      dispatched: false,
      suppressed: true,
      reason: 'active_incident_suppressed',
      incidentKey: incKey,
      occurrenceCount: incident.occurrenceCount,
      suppressedCount: incident.totalSuppressed
    };
  });
}

async function resolveIncident(incidentKey, meta = {}) {
  const incKey = String(incidentKey || '').trim();
  if (!incKey) return { resolved: false, reason: 'missing_key' };

  return withIncidentLock(incKey, async () => {
    const store = loadStore();
    store.incidents = store.incidents && typeof store.incidents === 'object' ? store.incidents : {};
    const incident = store.incidents[incKey];
    if (!incident || incident.status !== 'active') {
      return { resolved: false, reason: 'not_active' };
    }

    const nowMs = Date.now();
    const nowIso = new Date(nowMs).toISOString();
    const firstMs = Date.parse(incident.firstSeenAt || nowIso) || nowMs;
    const durationMs = Math.max(0, nowMs - firstMs);

    incident.status = 'resolved';
    incident.resolvedAt = nowIso;
    incident.resolvedReason = String(meta.reason || 'recovered');
    incident.suppressedSinceLastAlert = 0;

    if (meta.resolveErrorRecords !== false && Array.isArray(store.errors)) {
      for (const err of store.errors) {
        if (!err || err.status === 'resolved') continue;
        const errIncKey = err.incidentKey || resolveIncidentKey(err);
        if (errIncKey === incKey || err.fingerprint === incident.fingerprint) {
          err.status = 'resolved';
          err.resolvedAt = nowIso;
          err.resolvedBy = 'system:recovery';
          err.resolutionTimeMs = Math.max(0, nowMs - (Date.parse(err.firstSeenAt || nowIso) || nowMs));
          syncErrorToMongoAsync(err);
        }
      }
    }

    saveStore(store);
    syncConfigToMongoAsync(store);

    recordEvent({
      level: 'info',
      category: incident.category || 'system',
      source: 'backend',
      module: incident.module || 'core',
      action: 'incident_recovered',
      title: `Recovered: ${incident.title}`,
      message: meta.summary || `Incident resolved after ${incident.occurrenceCount || 1} occurrence(s).`,
      metadata: {
        incidentKey: incKey,
        occurrenceCount: incident.occurrenceCount || 1,
        suppressedCount: incident.totalSuppressed || 0,
        durationMs
      }
    });

    const prefs = store.notificationPrefs || getDefaultNotificationPrefs();
    if (!prefs.enabled || prefs.triggers?.service_recovery === false) {
      return { resolved: true, notified: false, reason: 'recovery_alerts_disabled', incident };
    }

    const delivery = await deliverAlertChannels({
      store,
      prefs,
      triggerType: 'service_recovery',
      alertKind: 'recovered',
      title: `Recovered: ${incident.title}`,
      severity: 'info',
      category: incident.category || 'system',
      module: incident.module || 'core',
      summary: meta.summary || `Issue resolved cleanly after ${incident.occurrenceCount || 1} occurrence(s).`,
      count: incident.occurrenceCount || 1,
      suppressedCount: incident.totalSuppressed || 0,
      durationMs,
      route: incident.route || '',
      incidentKey: incKey
    });

    return { resolved: true, notified: true, incident, delivery };
  });
}

function resolveActiveIncidentsByPrefix(prefix, meta = {}) {
  const cleanPrefix = String(prefix || '').trim();
  if (!cleanPrefix) return { resolvedCount: 0, keys: [] };
  const store = loadStore();
  const activeKeys = Object.values(store.incidents || {})
    .filter((inc) => inc && inc.status === 'active' && String(inc.incidentKey || '').startsWith(cleanPrefix))
    .map((inc) => inc.incidentKey);

  if (!activeKeys.length) {
    return { resolvedCount: 0, keys: [] };
  }

  for (const key of activeKeys) {
    resolveIncident(key, meta).catch(() => {});
  }
  return { resolvedCount: activeKeys.length, keys: activeKeys };
}

async function resolveActiveIncidentsByPrefixAsync(prefix, meta = {}) {
  const cleanPrefix = String(prefix || '').trim();
  if (!cleanPrefix) return { resolvedCount: 0, keys: [] };
  const store = loadStore();
  const activeKeys = Object.values(store.incidents || {})
    .filter((inc) => inc && inc.status === 'active' && String(inc.incidentKey || '').startsWith(cleanPrefix))
    .map((inc) => inc.incidentKey);

  const results = [];
  for (const key of activeKeys) {
    results.push(await resolveIncident(key, meta));
  }
  return { resolvedCount: results.filter((r) => r.resolved).length, keys: activeKeys, results };
}

function getIncidentSnapshot(incidentKey = '') {
  const store = loadStore();
  if (incidentKey) {
    return store.incidents?.[incidentKey] || null;
  }
  return store.incidents || {};
}

async function maybeNotifyServiceState({ serviceId, name, state, error, latencyMs, isRecovery }) {
  const incKey = `svc:${serviceId}`;
  return dispatchAlert({
    alertKey: `svc:${serviceId}:${isRecovery ? 'recovered' : state}`,
    triggerType: isRecovery ? 'service_recovery' : 'service_outage',
    alertKind: isRecovery ? 'recovered' : 'initial',
    title: isRecovery ? `Service Recovered: ${name}` : `Service ${String(state).toUpperCase()}: ${name}`,
    severity: isRecovery ? 'info' : (state === 'down' ? 'critical' : 'warning'),
    category: serviceId === 'database' ? 'database' : serviceId === 'ai_providers' ? 'ai' : serviceId === 'notifications' ? 'email' : 'system',
    module: `health:${serviceId}`,
    summary: isRecovery
      ? `${name} is healthy again (${latencyMs ?? 0} ms).`
      : (error || `${name} reported ${state} status during live health check.`),
    count: 1,
    incidentKey: incKey
  });
}

async function sendTestNotification(actor = null) {
  const res = await dispatchAlert({
    alertKey: null,
    triggerType: 'test',
    title: 'Test Monitoring Alert (GEEOOH System Health)',
    severity: 'warning',
    category: 'system',
    module: 'monitoring_test',
    summary: `Manual verification alert triggered by ${actor?.email || 'Admin'} at ${new Date().toISOString()}.`,
    count: 1,
    route: '/pages/admin/monitoring',
    isTest: true
  });
  recordEvent({
    level: 'info',
    category: 'system',
    source: 'backend',
    module: 'monitoring_notifications',
    action: 'test_notification',
    title: 'Triggered monitoring test notification',
    message: 'Dispatched test alert to enabled monitoring notification channels.',
    actor
  });
  return res;
}

// ===== RETENTION & OVERVIEW =====
function runRetentionCleanup({ errorDays = 30, eventDays = 30 } = {}, actor = null) {
  const store = loadStore();
  const cleanErrDays = Math.max(1, Math.min(365, Number(errorDays) || 30));
  const cleanEvtDays = Math.max(1, Math.min(365, Number(eventDays) || 30));
  const nowMs = Date.now();
  const errCutoff = nowMs - cleanErrDays * 86400000;
  const evtCutoff = nowMs - cleanEvtDays * 86400000;

  const beforeErrors = store.errors.length;
  const beforeEvents = store.events.length;

  // Keep open/reopened errors unless older than 2x window, prune resolved errors past errorDays
  store.errors = store.errors.filter((e) => {
    const t = new Date(e.lastSeenAt || e.firstSeenAt || nowMs).getTime();
    if (e.status === 'resolved') return t >= errCutoff;
    return t >= (nowMs - cleanErrDays * 2 * 86400000);
  });
  store.events = store.events.filter((ev) => {
    const t = new Date(ev.createdAt || nowMs).getTime();
    return t >= evtCutoff;
  });

  // Prune expired cooldown entries (> 24h) and old resolved incidents
  if (store.cooldownMap && typeof store.cooldownMap === 'object') {
    for (const k of Object.keys(store.cooldownMap)) {
      if ((nowMs - Number(store.cooldownMap[k] || 0)) > 86400000) {
        delete store.cooldownMap[k];
      }
    }
  }
  if (store.incidents && typeof store.incidents === 'object') {
    for (const k of Object.keys(store.incidents)) {
      const inc = store.incidents[k];
      if (inc?.status === 'resolved') {
        const resMs = Date.parse(inc.resolvedAt || inc.lastSeenAt || nowMs) || nowMs;
        if (resMs < errCutoff) {
          delete store.incidents[k];
        }
      }
    }
  }

  store.retention.errorDays = cleanErrDays;
  store.retention.eventDays = cleanEvtDays;
  saveStore(store);

  const removedErrors = beforeErrors - store.errors.length;
  const removedEvents = beforeEvents - store.events.length;

  if (actor) {
    recordEvent({
      level: 'info',
      category: 'system',
      source: 'backend',
      module: 'monitoring_retention',
      action: 'retention_cleanup',
      title: 'Ran monitoring retention cleanup',
      message: `Removed ${removedErrors} old error group(s) and ${removedEvents} old event(s) (policy: ${cleanErrDays}d errors / ${cleanEvtDays}d events).`,
      actor
    });
  }

  return {
    removedErrors,
    removedEvents,
    remainingErrors: store.errors.length,
    remainingEvents: store.events.length,
    retention: store.retention
  };
}

async function getOverview() {
  const store = loadStore();
  const [health, perf] = await Promise.all([
    getHealthSnapshot({ probeExternal: false }),
    Promise.resolve(getPerformanceMetrics())
  ]);
  const nowMs = Date.now();
  const dayAgoMs = nowMs - 86400000;

  const openErrors = store.errors.filter((e) => e.status === 'open' || e.status === 'reopened');
  const resolvedWithTime = store.errors.filter((e) => e.status === 'resolved' && Number.isFinite(e.resolutionTimeMs));
  const avgResolutionMs = resolvedWithTime.length
    ? Math.round(resolvedWithTime.reduce((s, e) => s + Number(e.resolutionTimeMs), 0) / resolvedWithTime.length)
    : null;

  const topRecurring = store.errors
    .slice()
    .sort((a, b) => (b.occurrenceCount || 1) - (a.occurrenceCount || 1))
    .slice(0, 6)
    .map(stripHeavyOccurrences);

  const recentErrors = store.errors.slice(0, 8).map(stripHeavyOccurrences);
  const eventsData = listEvents({ limit: 12 });

  return {
    overallStatus: health.overallStatus,
    checkedAt: health.checkedAt,
    counts: {
      totalGroups: store.errors.length,
      openGroups: openErrors.length,
      reopenedGroups: store.errors.filter((e) => e.status === 'reopened').length,
      resolvedGroups: store.errors.filter((e) => e.status === 'resolved').length,
      criticalOpen: openErrors.filter((e) => e.severity === 'critical').length,
      securityOpen: openErrors.filter((e) => e.severity === 'security').length,
      activeIncidents: Object.values(store.incidents || {}).filter((i) => i && i.status === 'active').length,
      last24hOccurrences: store.errors
        .filter((e) => new Date(e.lastSeenAt).getTime() >= dayAgoMs)
        .reduce((sum, e) => sum + Number(e.occurrenceCount || 1), 0),
      avgResolutionMs
    },
    services: health.services,
    integrations: health.integrations,
    performance: {
      apiAvgMs: perf.api.avgLatencyMs,
      apiP95Ms: perf.api.p95LatencyMs,
      errorRatePct: perf.api.errorRatePct,
      slowRequests: perf.api.slowRequestCount,
      frontendAvgLoadMs: perf.frontend.avgLoadEventMs,
      uptimeSeconds: perf.runtime.uptimeSeconds,
      heapUsedMb: perf.runtime.heapUsedMb
    },
    topRecurring,
    recentErrors,
    recentEvents: eventsData.events,
    retention: store.retention
  };
}

module.exports = {
  VALID_SEVERITIES,
  VALID_STATUSES,
  VALID_EVENT_LEVELS,
  VALID_CATEGORIES,
  setIo,
  getIo,
  redactString,
  redactSecretsDeep,
  normalizeMessageForFingerprint,
  resolveIncidentKey,
  reloadStoreFromDisk,
  hydrateFromMongoIfAvailable,
  captureError,
  recordEvent,
  listErrors,
  getErrorById,
  updateErrorStatus,
  bulkResolveErrors,
  addErrorNote,
  listEvents,
  recordApiMetric,
  recordClientVitals,
  getPerformanceMetrics,
  getHealthSnapshot,
  recordServiceHint,
  investigateErrorWithAi,
  getNotificationPrefs,
  updateNotificationPrefs,
  dispatchAlert,
  resolveIncident,
  resolveActiveIncidentsByPrefix,
  resolveActiveIncidentsByPrefixAsync,
  getIncidentSnapshot,
  sendTestNotification,
  runRetentionCleanup,
  getOverview
};
