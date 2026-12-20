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
  monthKey: new Date().toISOString().slice(0, 7),
  daily: {
    textRequests: 0,
    sttRequests: 0,
    ttsRequests: 0,
    inputTokens: 0,
    outputTokens: 0,
    totalTokens: 0,
    errors: 0
  },
  monthly: {
    textRequests: 0,
    sttRequests: 0,
    ttsRequests: 0,
    inputTokens: 0,
    outputTokens: 0,
    totalTokens: 0,
    errors: 0
  },
  totals: {
    textRequests: 0,
    sttRequests: 0,
    ttsRequests: 0,
    handoverRequests: 0,
    inputTokens: 0,
    outputTokens: 0,
    totalTokens: 0,
    errors: 0
  },
  byModel: {},
  byTask: {},
  latestRateLimits: {},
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
  const month = today.slice(0, 7);
  if (usage.dateKey !== today) {
    usage.dateKey = today;
    usage.daily = { ...DEFAULT_USAGE.daily };
  }
  if (!usage.monthKey || usage.monthKey !== month) {
    usage.monthKey = month;
    usage.monthly = { ...DEFAULT_USAGE.monthly };
  }
  usage.daily = { ...DEFAULT_USAGE.daily, ...(usage.daily || {}) };
  usage.monthly = { ...DEFAULT_USAGE.monthly, ...(usage.monthly || {}) };
  usage.totals = { ...DEFAULT_USAGE.totals, ...(usage.totals || {}) };
  usage.byModel = usage.byModel && typeof usage.byModel === 'object' ? usage.byModel : {};
  usage.byTask = usage.byTask && typeof usage.byTask === 'object' ? usage.byTask : {};
  usage.latestRateLimits = usage.latestRateLimits && typeof usage.latestRateLimits === 'object' ? usage.latestRateLimits : {};
  usage.recentErrors = Array.isArray(usage.recentErrors) ? usage.recentErrors : [];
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
    usage.monthly[field] = (usage.monthly[field] || 0) + 1;
  }
  usage.totals[field] = (usage.totals[field] || 0) + 1;
  writeJsonSafe(USAGE_FILE, usage);
  return usage;
}

function recordModelMetrics({
  provider = 'gemini',
  model = '',
  taskKey = 'general',
  apiMethod = 'generateContent',
  ok = true,
  latencyMs = 0,
  inputTokens = 0,
  outputTokens = 0,
  totalTokens = 0,
  errorCategory = null,
  rateLimits = null
} = {}) {
  const usage = loadUsage();
  const inTok = Math.max(0, Number(inputTokens) || 0);
  const outTok = Math.max(0, Number(outputTokens) || 0);
  const totTok = Math.max(inTok + outTok, Number(totalTokens) || 0);
  const key = `${provider}:${model}`;

  if (ok) {
    usage.daily.textRequests += 1;
    usage.monthly.textRequests += 1;
    usage.totals.textRequests += 1;
    usage.daily.inputTokens += inTok;
    usage.daily.outputTokens += outTok;
    usage.daily.totalTokens += totTok;
    usage.monthly.inputTokens += inTok;
    usage.monthly.outputTokens += outTok;
    usage.monthly.totalTokens += totTok;
    usage.totals.inputTokens += inTok;
    usage.totals.outputTokens += outTok;
    usage.totals.totalTokens += totTok;
  } else {
    usage.daily.errors += 1;
    usage.monthly.errors += 1;
    usage.totals.errors += 1;
  }

  const prevM = usage.byModel[key] || {
    provider,
    model,
    requests: 0,
    errors: 0,
    inputTokens: 0,
    outputTokens: 0,
    totalTokens: 0,
    avgLatencyMs: 0,
    lastLatencyMs: null,
    lastApiMethod: apiMethod,
    lastUsedAt: null,
    lastErrorCategory: null
  };
  const nextReqCount = prevM.requests + (ok ? 1 : 0);
  const cleanLat = Number(latencyMs) > 0 ? Math.round(Number(latencyMs)) : prevM.lastLatencyMs;
  const nextAvgLat =
    ok && Number(latencyMs) > 0
      ? Math.round(((prevM.avgLatencyMs || 0) * prevM.requests + Number(latencyMs)) / Math.max(1, nextReqCount))
      : prevM.avgLatencyMs;

  usage.byModel[key] = {
    ...prevM,
    requests: nextReqCount,
    errors: prevM.errors + (ok ? 0 : 1),
    inputTokens: prevM.inputTokens + (ok ? inTok : 0),
    outputTokens: prevM.outputTokens + (ok ? outTok : 0),
    totalTokens: prevM.totalTokens + (ok ? totTok : 0),
    avgLatencyMs: nextAvgLat,
    lastLatencyMs: cleanLat,
    lastApiMethod: apiMethod || prevM.lastApiMethod,
    lastUsedAt: ok ? new Date().toISOString() : prevM.lastUsedAt,
    lastErrorCategory: ok ? null : errorCategory || prevM.lastErrorCategory
  };

  if (taskKey) {
    const prevT = usage.byTask[taskKey] || { requests: 0, errors: 0, totalTokens: 0, lastModel: null };
    usage.byTask[taskKey] = {
      requests: prevT.requests + (ok ? 1 : 0),
      errors: prevT.errors + (ok ? 0 : 1),
      totalTokens: prevT.totalTokens + (ok ? totTok : 0),
      lastModel: ok ? `${provider}:${model}` : prevT.lastModel
    };
  }

  if (rateLimits && typeof rateLimits === 'object') {
    usage.latestRateLimits[provider] = rateLimits;
  }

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
    { area: String(area || 'system').slice(0, 60), message: safeMsg, at: new Date().toISOString() },
    ...(Array.isArray(usage.recentErrors) ? usage.recentErrors : [])
  ].slice(0, 30);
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
  loadUsage,
  recordUsage,
  recordModelMetrics,
  recordError,
  checkRateLimit,
  getUsageSummary
};
