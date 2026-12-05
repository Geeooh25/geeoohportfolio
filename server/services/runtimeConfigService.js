const fs = require('fs');
const path = require('path');

const DATA_DIR = path.resolve(__dirname, '../../data');
const CONFIG_FILE = path.join(DATA_DIR, 'ai-runtime-config.json');
const USAGE_FILE = path.join(DATA_DIR, 'ai-usage.json');

const DEFAULT_CONFIG = {
  features: {
    textAi: true,
    voiceStt: true,
    voiceTts: true,
    githubIntel: true
  },
  languages: {
    defaultMode: 'auto',
    enabled: ['auto', 'en', 'pcm', 'yo', 'ha', 'ig', 'fr', 'es']
  },
  limits: {
    chatPerMinute: 25,
    voicePerMinute: 10,
    maxUploadBytes: 10 * 1024 * 1024
  },
  retention: {
    retentionDays: 90
  },
  updatedAt: new Date().toISOString()
};

const DEFAULT_USAGE = {
  dateKey: new Date().toISOString().slice(0, 10),
  daily: {
    textRequests: 0,
    sttRequests: 0,
    ttsRequests: 0
  },
  totals: {
    textRequests: 0,
    sttRequests: 0,
    ttsRequests: 0,
    handoverRequests: 0
  },
  recentErrors: []
};

const rateBuckets = new Map();

function ensureDataDir() {
  if (!fs.existsSync(DATA_DIR)) {
    fs.mkdirSync(DATA_DIR, { recursive: true });
  }
}

function readJsonSafe(filePath, fallback) {
  ensureDataDir();
  try {
    if (fs.existsSync(filePath)) {
      const raw = fs.readFileSync(filePath, 'utf8');
      if (raw && raw.trim()) {
        return JSON.parse(raw);
      }
    }
  } catch (err) {
    console.warn(`[runtimeConfigService] Failed reading ${path.basename(filePath)}:`, err.message);
  }
  return JSON.parse(JSON.stringify(fallback));
}

function writeJsonSafe(filePath, data) {
  ensureDataDir();
  const tmpPath = `${filePath}.tmp`;
  fs.writeFileSync(tmpPath, JSON.stringify(data, null, 2), 'utf8');
  fs.renameSync(tmpPath, filePath);
}

function getConfig() {
  const stored = readJsonSafe(CONFIG_FILE, DEFAULT_CONFIG);
  const storedFeatures = stored.features && typeof stored.features === 'object' ? stored.features : {};
  const cleanFeatures = {};
  for (const k of Object.keys(DEFAULT_CONFIG.features)) {
    cleanFeatures[k] = typeof storedFeatures[k] === 'boolean' ? storedFeatures[k] : DEFAULT_CONFIG.features[k];
  }
  return {
    features: cleanFeatures,
    languages: {
      defaultMode: stored.languages?.defaultMode || DEFAULT_CONFIG.languages.defaultMode,
      enabled: Array.isArray(stored.languages?.enabled) && stored.languages.enabled.length
        ? stored.languages.enabled
        : DEFAULT_CONFIG.languages.enabled
    },
    limits: {
      chatPerMinute: Number(stored.limits?.chatPerMinute) || DEFAULT_CONFIG.limits.chatPerMinute,
      voicePerMinute: Number(stored.limits?.voicePerMinute) || DEFAULT_CONFIG.limits.voicePerMinute,
      maxUploadBytes: Number(stored.limits?.maxUploadBytes) || DEFAULT_CONFIG.limits.maxUploadBytes
    },
    retention: {
      retentionDays: Number(stored.retention?.retentionDays) || DEFAULT_CONFIG.retention.retentionDays
    },
    updatedAt: stored.updatedAt || new Date().toISOString()
  };
}

function updateConfig(patch = {}) {
  const current = getConfig();
  const next = {
    features: { ...current.features },
    languages: { ...current.languages },
    limits: { ...current.limits },
    retention: { ...current.retention },
    updatedAt: new Date().toISOString()
  };

  if (patch.features && typeof patch.features === 'object') {
    for (const k of Object.keys(DEFAULT_CONFIG.features)) {
      if (typeof patch.features[k] === 'boolean') {
        next.features[k] = patch.features[k];
      }
    }
  }
  if (patch.languages && typeof patch.languages === 'object') {
    if (typeof patch.languages.defaultMode === 'string') {
      next.languages.defaultMode = patch.languages.defaultMode.slice(0, 12);
    }
    if (Array.isArray(patch.languages.enabled)) {
      const cleaned = patch.languages.enabled.map((x) => String(x).trim()).filter(Boolean).slice(0, 15);
      if (cleaned.length) next.languages.enabled = cleaned;
    }
  }
  if (patch.limits && typeof patch.limits === 'object') {
    const clamp = (val, min, max, fallback) => {
      const num = Number(val);
      return Number.isFinite(num) ? Math.max(min, Math.min(max, Math.round(num))) : fallback;
    };
    next.limits.chatPerMinute = clamp(patch.limits.chatPerMinute, 1, 200, current.limits.chatPerMinute);
    next.limits.voicePerMinute = clamp(patch.limits.voicePerMinute, 1, 60, current.limits.voicePerMinute);
  }
  if (patch.retention && typeof patch.retention === 'object') {
    const days = Number(patch.retention.retentionDays);
    if (Number.isFinite(days)) {
      next.retention.retentionDays = Math.max(1, Math.min(3650, Math.round(days)));
    }
  }

  writeJsonSafe(CONFIG_FILE, next);
  return next;
}

function loadUsage() {
  const usage = readJsonSafe(USAGE_FILE, DEFAULT_USAGE);
  const today = new Date().toISOString().slice(0, 10);
  if (usage.dateKey !== today) {
    usage.dateKey = today;
    usage.daily = { ...DEFAULT_USAGE.daily };
  }
  return usage;
}

function recordUsage(kind) {
  const usage = loadUsage();
  const fieldMap = {
    text: 'textRequests',
    stt: 'sttRequests',
    tts: 'ttsRequests',
    handover: 'handoverRequests'
  };
  const field = fieldMap[kind];
  if (!field) return usage;
  if (field !== 'handoverRequests') {
    usage.daily[field] = (usage.daily[field] || 0) + 1;
  }
  usage.totals[field] = (usage.totals[field] || 0) + 1;
  writeJsonSafe(USAGE_FILE, usage);
  return usage;
}

function recordError(area, message) {
  const usage = loadUsage();
  const safeMsg = String(message || 'Unknown error')
    .replace(/AIza[0-9A-Za-z_-]{20,}/g, '[REDACTED_KEY]')
    .replace(/gsk_[0-9A-Za-z_-]{15,}/g, '[REDACTED_KEY]')
    .replace(/ghp_[0-9A-Za-z_-]{15,}/g, '[REDACTED_TOKEN]')
    .slice(0, 260);
  usage.recentErrors = [
    { area: String(area || 'system').slice(0, 40), message: safeMsg, at: new Date().toISOString() },
    ...(Array.isArray(usage.recentErrors) ? usage.recentErrors : [])
  ].slice(0, 20);
  writeJsonSafe(USAGE_FILE, usage);
}

function checkRateLimit(bucket, key, maxPerMinute) {
  const now = Date.now();
  const mapKey = `${bucket}:${key || 'anon'}`;
  const list = (rateBuckets.get(mapKey) || []).filter((ts) => now - ts < 60 * 1000);
  if (list.length >= maxPerMinute) {
    return { allowed: false, retryAfterSec: Math.max(1, Math.ceil((60000 - (now - list[0])) / 1000)) };
  }
  list.push(now);
  rateBuckets.set(mapKey, list);
  return { allowed: true };
}

function getPublicConfig() {
  const cfg = getConfig();
  const publicSocketUrl = String(process.env.PUBLIC_SOCKET_URL || '').trim().replace(/\/$/, '');
  return {
    features: cfg.features,
    languages: cfg.languages,
    limits: {
      maxUploadBytes: cfg.limits.maxUploadBytes
    },
    ...(publicSocketUrl ? { socketUrl: publicSocketUrl } : {})
  };
}

function getUsageSummary() {
  return loadUsage();
}

module.exports = {
  getConfig,
  getPublicConfig,
  updateConfig,
  recordUsage,
  recordError,
  checkRateLimit,
  getUsageSummary
};
