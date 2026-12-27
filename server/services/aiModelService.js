const fs = require('fs');
const path = require('path');
const { getConfig, recordUsage, recordError, loadUsage, recordModelMetrics } = require('./runtimeConfigService');
const cmsStore = require('./cmsStoreService');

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
const MODEL_CONFIG_FILE = path.join(DATA_DIR, 'ai-model-config.json');

let _io = null;
let _emitTimer = null;

function setIo(ioInstance) {
  _io = ioInstance || null;
}

function scheduleEmitModelsUpdated(reason = 'updated', cfg = null) {
  if (!_io || typeof _io.to !== 'function') return;
  if (_emitTimer) clearTimeout(_emitTimer);
  _emitTimer = setTimeout(() => {
    _emitTimer = null;
    try {
      const latestCfg = cfg || loadModelConfig();
      const selectableModels = getSelectableModelsOverview(latestCfg);
      _io.to('admin-room').emit('ai:models-updated', {
        reason,
        selectableModels,
        updatedAt: new Date().toISOString()
      });
    } catch (_) {}
  }, 150);
  if (_emitTimer.unref) _emitTimer.unref();
}

// Retired / deprecated models that must never be used or defaulted
const DEPRECATED_MODEL_RE = /^(?:gemini-1\.0|gemini-1\.5|gemini-2\.0|gemini-2\.5|gemini-pro(?:-\d+)?$)/i;

const MODEL_HEALTH_STATES = Object.freeze({
  AVAILABLE: 'available',
  DEGRADED: 'degraded',
  TEMPORARILY_UNAVAILABLE: 'temporarily_unavailable',
  PERMANENTLY_UNSUPPORTED: 'permanently_unsupported'
});

const USER_ERROR_MESSAGES = Object.freeze({
  MODEL_TEMPORARILY_UNAVAILABLE: 'Model temporarily unavailable.',
  PROVIDER_QUOTA_REACHED: 'Provider quota reached.',
  MODEL_NO_LONGER_SUPPORTED: 'Model no longer supported.',
  CONNECTION_PROBLEM: 'Connection problem.',
  AI_SERVICE_TEMPORARILY_UNAVAILABLE: 'AI service temporarily unavailable.'
});

// Standard task definitions requested by Admin Model Control Centre
const TASK_DEFINITIONS = [
  {
    key: 'casual_chat',
    label: 'General Conversation',
    description: 'Warm, natural everyday replies and short follow-up dialogue.',
    requires: ['text']
  },
  {
    key: 'public_ai',
    label: 'Public Portfolio AI',
    description: 'Visitor-facing portfolio Q&A, Public AI rule enforcement, and handover detection.',
    requires: ['text']
  },
  {
    key: 'website_inspection',
    label: 'Website Inspection',
    description: 'Audits live CMS sections, routes, links, SEO, and portfolio completeness.',
    requires: ['text', 'reasoning']
  },
  {
    key: 'code_analysis',
    label: 'Code Analysis',
    description: 'Allowlisted file reading, bug tracing, and backend/frontend architecture checks.',
    requires: ['text', 'reasoning']
  },
  {
    key: 'complex_reasoning',
    label: 'Complex Reasoning',
    description: 'Strategy discussions, opinions, trade-offs, and multi-factor architectural advice.',
    requires: ['text', 'reasoning']
  },
  {
    key: 'proposal_generation',
    label: 'Proposal Generation',
    description: 'Multi-step coordinated change plans and Public AI instruction proposals.',
    requires: ['text', 'structuredOutput']
  },
  {
    key: 'content_generation',
    label: 'Content Generation',
    description: 'Drafting bios, project case studies, headlines, and blog copy.',
    requires: ['text']
  },
  {
    key: 'prompt_generation',
    label: 'Prompt Generation',
    description: 'Structured engineering and inspection prompts inside Prompt Studio.',
    requires: ['text']
  },
  {
    key: 'structured_cms_updates',
    label: 'Structured CMS Updates',
    description: 'Validated JSON proposals modifying settings, sections, projects, or rules.',
    requires: ['text', 'structuredOutput']
  }
];

const SUPPORTED_API_METHODS = ['auto', 'generateContent', 'interactions'];

function ensureDataDir() {
  if (!fs.existsSync(DATA_DIR)) {
    fs.mkdirSync(DATA_DIR, { recursive: true });
  }
}

function redactSecretText(text) {
  return String(text || '')
    .replace(/AIza[0-9A-Za-z_-]{16,}/g, '[REDACTED_GEMINI_KEY]')
    .replace(/gsk_[0-9A-Za-z_-]{12,}/g, '[REDACTED_GROQ_KEY]')
    .replace(/ghp_[0-9A-Za-z_-]{12,}/g, '[REDACTED_GITHUB_TOKEN]')
    .replace(/Bearer\s+[A-Za-z0-9._-]{12,}/gi, 'Bearer [REDACTED]');
}

function getDefaultModelConfig() {
  return {
    version: 1,
    defaultProvider: 'gemini',
    defaultModel: '',
    defaultApiMethod: 'auto', // 'auto' | 'generateContent' | 'interactions'
    fallbackProvider: 'gemini',
    fallbackModel: '',
    enableCrossProviderFallback: true,
    crossProviderFallbackProvider: 'groq',
    crossProviderFallbackModel: '',
    budgetThresholds: {
      dailyRequestsWarn: 500,
      monthlyRequestsWarn: 10000,
      dailyTokensWarn: 500000
    },
    tasks: TASK_DEFINITIONS.reduce((acc, t) => {
      acc[t.key] = {
        useDefault: true,
        provider: '',
        model: '',
        apiMethod: 'auto',
        fallbackProvider: '',
        fallbackModel: ''
      };
      return acc;
    }, {}),
    discovery: {
      gemini: { lastDiscoveredAt: null, lastError: null, models: [] },
      groq: { lastDiscoveredAt: null, lastError: null, models: [] }
    },
    modelHealth: {}, // key: `${provider}:${model}` -> telemetry
    lastUsed: null,
    updatedAt: new Date().toISOString(),
    updatedBy: null
  };
}

function normalizeModelConfig(raw = {}) {
  const base = getDefaultModelConfig();
  const cfg = raw && typeof raw === 'object' ? raw : {};

  const out = {
    version: Number(cfg.version) >= 1 ? Number(cfg.version) : 1,
    defaultProvider: ['gemini', 'groq'].includes(cfg.defaultProvider) ? cfg.defaultProvider : base.defaultProvider,
    defaultModel: typeof cfg.defaultModel === 'string' && !DEPRECATED_MODEL_RE.test(cfg.defaultModel) ? cfg.defaultModel.trim() : '',
    defaultApiMethod: SUPPORTED_API_METHODS.includes(cfg.defaultApiMethod) ? cfg.defaultApiMethod : 'auto',
    fallbackProvider: ['gemini', 'groq'].includes(cfg.fallbackProvider) ? cfg.fallbackProvider : 'gemini',
    fallbackModel: typeof cfg.fallbackModel === 'string' && !DEPRECATED_MODEL_RE.test(cfg.fallbackModel) ? cfg.fallbackModel.trim() : '',
    enableCrossProviderFallback: cfg.enableCrossProviderFallback !== false,
    crossProviderFallbackProvider: ['gemini', 'groq'].includes(cfg.crossProviderFallbackProvider) ? cfg.crossProviderFallbackProvider : 'groq',
    crossProviderFallbackModel:
      typeof cfg.crossProviderFallbackModel === 'string' && !DEPRECATED_MODEL_RE.test(cfg.crossProviderFallbackModel)
        ? cfg.crossProviderFallbackModel.trim()
        : '',
    budgetThresholds: {
      dailyRequestsWarn: Math.max(10, Number(cfg.budgetThresholds?.dailyRequestsWarn) || 500),
      monthlyRequestsWarn: Math.max(50, Number(cfg.budgetThresholds?.monthlyRequestsWarn) || 10000),
      dailyTokensWarn: Math.max(5000, Number(cfg.budgetThresholds?.dailyTokensWarn) || 500000)
    },
    tasks: {},
    discovery: {
      gemini: {
        lastDiscoveredAt: cfg.discovery?.gemini?.lastDiscoveredAt || null,
        lastError: cfg.discovery?.gemini?.lastError || null,
        models: Array.isArray(cfg.discovery?.gemini?.models) ? cfg.discovery.gemini.models : []
      },
      groq: {
        lastDiscoveredAt: cfg.discovery?.groq?.lastDiscoveredAt || null,
        lastError: cfg.discovery?.groq?.lastError || null,
        models: Array.isArray(cfg.discovery?.groq?.models) ? cfg.discovery.groq.models : []
      }
    },
    modelHealth: cfg.modelHealth && typeof cfg.modelHealth === 'object' ? { ...cfg.modelHealth } : {},
    lastUsed: cfg.lastUsed && typeof cfg.lastUsed === 'object' ? cfg.lastUsed : null,
    updatedAt: cfg.updatedAt || base.updatedAt,
    updatedBy: cfg.updatedBy || null
  };

  for (const def of TASK_DEFINITIONS) {
    const t = cfg.tasks && cfg.tasks[def.key] ? cfg.tasks[def.key] : {};
    const m = typeof t.model === 'string' && !DEPRECATED_MODEL_RE.test(t.model) ? t.model.trim() : '';
    const fm = typeof t.fallbackModel === 'string' && !DEPRECATED_MODEL_RE.test(t.fallbackModel) ? t.fallbackModel.trim() : '';
    out.tasks[def.key] = {
      useDefault: t.useDefault !== false || !m,
      provider: ['gemini', 'groq'].includes(t.provider) ? t.provider : '',
      model: m,
      apiMethod: SUPPORTED_API_METHODS.includes(t.apiMethod) ? t.apiMethod : 'auto',
      fallbackProvider: ['gemini', 'groq'].includes(t.fallbackProvider) ? t.fallbackProvider : '',
      fallbackModel: fm
    };
  }

  return out;
}

function reconcileExpiredCooldowns(cfg) {
  if (!cfg || !cfg.modelHealth || typeof cfg.modelHealth !== 'object') return false;
  const now = Date.now();
  let healed = false;
  for (const key of Object.keys(cfg.modelHealth)) {
    const h = cfg.modelHealth[key];
    if (!h || typeof h !== 'object') continue;
    if (h.status === MODEL_HEALTH_STATES.TEMPORARILY_UNAVAILABLE) {
      const untilMs = h.cooldownUntil ? Date.parse(h.cooldownUntil) : 0;
      if (!untilMs || untilMs <= now) {
        h.status = MODEL_HEALTH_STATES.AVAILABLE;
        h.cooldownUntil = null;
        h.consecutiveFailures = 0;
        h.lastErrorCategory = null;
        h.lastErrorMessage = null;
        healed = true;
      }
    }
  }
  return healed;
}

function loadModelConfig() {
  ensureDataDir();
  try {
    if (fs.existsSync(MODEL_CONFIG_FILE)) {
      const raw = fs.readFileSync(MODEL_CONFIG_FILE, 'utf8');
      if (raw && raw.trim()) {
        const parsed = normalizeModelConfig(JSON.parse(raw));
        if (reconcileExpiredCooldowns(parsed)) {
          saveModelConfig(parsed);
          scheduleEmitModelsUpdated('cooldown_recovered', parsed);
        }
        return parsed;
      }
    }
  } catch (err) {
    console.warn('[aiModelService] Failed reading ai-model-config.json:', err.message);
  }
  return getDefaultModelConfig();
}

function saveModelConfig(cfg) {
  ensureDataDir();
  const normalized = normalizeModelConfig(cfg);
  const tmp = `${MODEL_CONFIG_FILE}.${process.pid}.${Date.now()}.tmp`;
  const payload = JSON.stringify(normalized, null, 2);
  try {
    fs.writeFileSync(tmp, payload, 'utf8');
    try {
      fs.renameSync(tmp, MODEL_CONFIG_FILE);
    } catch (renameErr) {
      if (renameErr && ['EPERM', 'EBUSY', 'EXDEV', 'EACCES'].includes(renameErr.code)) {
        fs.writeFileSync(MODEL_CONFIG_FILE, payload, 'utf8');
      } else {
        throw renameErr;
      }
    }
  } finally {
    try {
      if (fs.existsSync(tmp)) fs.unlinkSync(tmp);
    } catch (_) {}
  }
  return normalized;
}

function modelHealthKey(provider, modelId) {
  return `${String(provider || 'gemini').toLowerCase()}:${String(modelId || '').replace(/^models\//, '')}`;
}

function isGemini4TextModel(modelId) {
  return /^gemini-4-(?:hydrogen|neon|argon|carbon)/i.test(String(modelId || '').replace(/^models\//, ''));
}

function normalizeUserFacingAiError(input = {}) {
  const cat = String(
    typeof input === 'string'
      ? input
      : input?.errorCategory || input?.category || input?.code || ''
  ).toLowerCase();
  const status = Number(input?.httpStatus || input?.status || 0);
  const attempts = Array.isArray(input?.attempts) ? input.attempts : [];

  if (cat === 'no_compatible_model' || cat === 'all_unavailable') {
    return USER_ERROR_MESSAGES.AI_SERVICE_TEMPORARILY_UNAVAILABLE;
  }

  // When a multi-attempt fallback chain exhausted all options, examine failure mix cleanly
  if (attempts.length > 1) {
    const cats = new Set(attempts.map((a) => String(a?.category || '').toLowerCase()).filter(Boolean));
    if (cats.size === 1) {
      if (cats.has('rate_limit')) return USER_ERROR_MESSAGES.PROVIDER_QUOTA_REACHED;
      if (cats.has('timeout') || cats.has('network_error')) return USER_ERROR_MESSAGES.CONNECTION_PROBLEM;
      if (cats.has('model_not_found') || cats.has('permanently_unsupported')) return USER_ERROR_MESSAGES.MODEL_NO_LONGER_SUPPORTED;
    }
    if (cats.has('rate_limit') && !cats.has('timeout') && !cats.has('network_error')) {
      return USER_ERROR_MESSAGES.PROVIDER_QUOTA_REACHED;
    }
    return USER_ERROR_MESSAGES.AI_SERVICE_TEMPORARILY_UNAVAILABLE;
  }

  if (status === 404 || cat === 'model_not_found' || cat === 'permanently_unsupported') {
    return USER_ERROR_MESSAGES.MODEL_NO_LONGER_SUPPORTED;
  }
  if (status === 429 || cat === 'rate_limit') {
    return USER_ERROR_MESSAGES.PROVIDER_QUOTA_REACHED;
  }
  if (cat === 'timeout' || cat === 'network_error' || status === 504) {
    return USER_ERROR_MESSAGES.CONNECTION_PROBLEM;
  }
  if (cat === 'temporarily_unavailable' || cat === 'degraded' || cat === 'provider_error' || cat === 'invalid_output' || cat === 'auth_error' || cat === 'permission_error' || cat === 'bad_request') {
    return attempts.length === 1 && !cat.includes('auth')
      ? USER_ERROR_MESSAGES.MODEL_TEMPORARILY_UNAVAILABLE
      : USER_ERROR_MESSAGES.AI_SERVICE_TEMPORARILY_UNAVAILABLE;
  }
  return USER_ERROR_MESSAGES.AI_SERVICE_TEMPORARILY_UNAVAILABLE;
}

function parseRetryAfterMs(headers = null, err = null, consecutiveFailures = 1) {
  const defaultBackoff = Math.min(300000, 60000 * Math.pow(2, Math.max(0, Math.min(3, (Number(consecutiveFailures) || 1) - 1))));
  const msg = String(err?.message || err || '');
  const isZeroOrDailyQuota = /\blimit:\s*0\b|free[_\s-]?tier|PerDay|RequestsPerDay/i.test(msg);
  let msgDelayMs = 0;
  const retrySecMatch = msg.match(/retry(?:\s+in|Delay["']?\s*[:=]\s*["']?)\s*(\d+(?:\.\d+)?)\s*s\b/i);
  if (retrySecMatch && Number.isFinite(Number(retrySecMatch[1]))) {
    msgDelayMs = Math.ceil(Number(retrySecMatch[1]) * 1000);
  }
  const fromErr = Number(err?.retryAfterMs || 0);
  const maxCap = isZeroOrDailyQuota ? 3600000 : 300000;
  const minFloor = isZeroOrDailyQuota ? 1800000 : 15000;
  if (fromErr > 0) return Math.min(maxCap, Math.max(minFloor, fromErr));
  const rawHeader =
    (headers && typeof headers.get === 'function' ? headers.get('retry-after') : headers?.['retry-after']) ||
    (headers && typeof headers.get === 'function' ? headers.get('x-ratelimit-reset-requests') : null);
  if (rawHeader) {
    const secs = Number(rawHeader);
    if (Number.isFinite(secs) && secs > 0) {
      return Math.min(maxCap, Math.max(minFloor, Math.round(secs * 1000)));
    }
    const asDate = Date.parse(String(rawHeader));
    if (!Number.isNaN(asDate)) {
      return Math.min(maxCap, Math.max(minFloor, asDate - Date.now()));
    }
  }
  if (msgDelayMs > 0) {
    return Math.min(maxCap, Math.max(minFloor, msgDelayMs));
  }
  return isZeroOrDailyQuota ? 1800000 : defaultBackoff;
}

function summarizeSafeProviderError(err, classified = null) {
  const cls = classified || classifyProviderError(err, err?.status || err?.statusCode);
  const raw = redactSecretText(err?.message || '').trim();
  const cat = cls?.category || 'provider_error';
  if (cat === 'rate_limit') {
    if (/\blimit:\s*0\b|free[_\s-]?tier/i.test(raw)) {
      return 'Free-tier quota limit reached on this model (429). Placed in temporary cooldown; fallback handles requests automatically.';
    }
    return 'Provider rate limit or quota reached (429). Placed in temporary cooldown while compatible fallback models handle requests.';
  }
  if (cat === 'model_not_found') return USER_ERROR_MESSAGES.MODEL_NO_LONGER_SUPPORTED;
  if (cat === 'auth_error' || cat === 'permission_error') return 'Provider API credential or permission check failed.';
  if (cat === 'timeout' || cat === 'network_error') return USER_ERROR_MESSAGES.CONNECTION_PROBLEM;
  const looksRawJson = /[{<>}\n]|quotaMetric|quotaViolations|generativelanguage|googleapis|api\.groq|stack/i.test(raw);
  if (raw && !looksRawJson && raw.length <= 160) return raw;
  return cls?.userMessage || USER_ERROR_MESSAGES.MODEL_TEMPORARILY_UNAVAILABLE;
}

function classifyProviderError(err, httpStatus = null) {
  const rawMsg = String(err?.message || err || '');
  const status = Number(httpStatus || err?.status || err?.statusCode || 0);
  const lower = rawMsg.toLowerCase();

  if (status === 401 || /api[_\s-]?key[_\s-]?invalid|unauthorized|invalid\s+api\s+key|invalid_argument.*api key/i.test(lower)) {
    return {
      category: 'auth_error',
      httpStatus: 401,
      healthStatus: MODEL_HEALTH_STATES.TEMPORARILY_UNAVAILABLE,
      retryableSameProvider: false,
      retryableFallback: true,
      userMessage: USER_ERROR_MESSAGES.AI_SERVICE_TEMPORARILY_UNAVAILABLE
    };
  }
  if (status === 403 || /permission[_\s-]?denied|forbidden|caller does not have permission/i.test(lower)) {
    return {
      category: 'permission_error',
      httpStatus: 403,
      healthStatus: MODEL_HEALTH_STATES.TEMPORARILY_UNAVAILABLE,
      retryableSameProvider: false,
      retryableFallback: true,
      userMessage: USER_ERROR_MESSAGES.AI_SERVICE_TEMPORARILY_UNAVAILABLE
    };
  }
  if (status === 404 || /not[_\s-]?found|is no longer available|not supported for generatecontent|does not exist|model_not_found|deprecated or unavailable|has been decommissioned|decommissioned/i.test(lower)) {
    return {
      category: 'model_not_found',
      httpStatus: 404,
      healthStatus: MODEL_HEALTH_STATES.PERMANENTLY_UNSUPPORTED,
      retryableSameProvider: true,
      retryableFallback: true,
      userMessage: USER_ERROR_MESSAGES.MODEL_NO_LONGER_SUPPORTED
    };
  }
  if (status === 429 || /resource[_\s-]?exhausted|rate[_\s-]?limit|quota|too many requests/i.test(lower)) {
    return {
      category: 'rate_limit',
      httpStatus: 429,
      healthStatus: MODEL_HEALTH_STATES.TEMPORARILY_UNAVAILABLE,
      retryableSameProvider: true,
      retryableFallback: true,
      userMessage: USER_ERROR_MESSAGES.PROVIDER_QUOTA_REACHED
    };
  }
  if (/abort|timeout|timed out|etimedout/i.test(lower) || status === 504) {
    return {
      category: 'timeout',
      httpStatus: 504,
      healthStatus: MODEL_HEALTH_STATES.DEGRADED,
      retryableSameProvider: true,
      retryableFallback: true,
      userMessage: USER_ERROR_MESSAGES.CONNECTION_PROBLEM
    };
  }
  if (/econnrefused|enotfound|fetch failed|network|socket hang up/i.test(lower)) {
    return {
      category: 'network_error',
      httpStatus: 502,
      healthStatus: MODEL_HEALTH_STATES.DEGRADED,
      retryableSameProvider: false,
      retryableFallback: true,
      userMessage: USER_ERROR_MESSAGES.CONNECTION_PROBLEM
    };
  }
  if (/empty.*response|invalid json|structured output/i.test(lower)) {
    return {
      category: 'invalid_output',
      httpStatus: 502,
      healthStatus: MODEL_HEALTH_STATES.DEGRADED,
      retryableSameProvider: true,
      retryableFallback: true,
      userMessage: USER_ERROR_MESSAGES.MODEL_TEMPORARILY_UNAVAILABLE
    };
  }
  if (status === 400 || /invalid_argument|unsupported/i.test(lower)) {
    return {
      category: 'bad_request',
      httpStatus: 400,
      healthStatus: MODEL_HEALTH_STATES.DEGRADED,
      retryableSameProvider: true,
      retryableFallback: true,
      userMessage: USER_ERROR_MESSAGES.MODEL_TEMPORARILY_UNAVAILABLE
    };
  }
  return {
    category: 'provider_error',
    httpStatus: status >= 400 ? status : 502,
    healthStatus: MODEL_HEALTH_STATES.DEGRADED,
    retryableSameProvider: true,
    retryableFallback: true,
    userMessage: USER_ERROR_MESSAGES.MODEL_TEMPORARILY_UNAVAILABLE
  };
}

function getProviderCredentialsStatus() {
  return {
    gemini: {
      provider: 'gemini',
      label: 'Google Gemini API',
      configured: Boolean(process.env.GEMINI_API_KEY && process.env.GEMINI_API_KEY.trim()),
      envVarName: 'GEMINI_API_KEY',
      sdkAvailable: Boolean(GoogleGenAIClass),
      keyManagementNote: 'Managed securely on the server via Settings > Secrets or process.env.GEMINI_API_KEY. Never exposed in browser code.'
    },
    groq: {
      provider: 'groq',
      label: 'Groq Cloud API',
      configured: Boolean(process.env.GROQ_API_KEY && process.env.GROQ_API_KEY.trim()),
      envVarName: 'GROQ_API_KEY',
      sdkAvailable: true,
      keyManagementNote: 'Managed securely on the server via Settings > Secrets or process.env.GROQ_API_KEY. Never exposed in browser code.'
    }
  };
}

function inferGeminiCapabilities(rawModel) {
  const fullName = String(rawModel?.name || '');
  const id = fullName.replace(/^models\//, '');
  const displayName = String(rawModel?.displayName || id);
  const desc = String(rawModel?.description || '');
  const methods = Array.isArray(rawModel?.supportedGenerationMethods)
    ? rawModel.supportedGenerationMethods
    : Array.isArray(rawModel?.supportedActions)
      ? rawModel.supportedActions
      : [];

  const lowerId = id.toLowerCase();
  const isDeprecated = DEPRECATED_MODEL_RE.test(id) || /deprecated|legacy/i.test(desc);
  const isEmbedding = /embedding/i.test(lowerId) || methods.includes('embedContent') && !methods.includes('generateContent');
  const isImageGen = /imagen|image/i.test(lowerId) && !/hydrogen|neon|argon|carbon|flash/i.test(lowerId) || /-image$/i.test(lowerId);
  const isAudioTtsOnly = /tts$|transcribe/i.test(lowerId);
  const isLiveOnly = /-live(?:-translate)?$/i.test(lowerId) || /bidiGenerateContent/i.test(methods.join(',')) && !methods.includes('generateContent');
  const isVideoOrWorld = /veo|omni|genie/i.test(lowerId);
  const isDecisionOnly = /decision/i.test(lowerId);
  const isLyria = /lyria/i.test(lowerId);

  const supportsGenerateContent = methods.length
    ? methods.includes('generateContent')
    : !isEmbedding && !isAudioTtsOnly && !isLiveOnly && !isVideoOrWorld && !isDecisionOnly && !isLyria;

  const isTextCapable =
    supportsGenerateContent &&
    !isEmbedding &&
    !isAudioTtsOnly &&
    !isLiveOnly &&
    !isImageGen &&
    !isLyria &&
    !isDecisionOnly &&
    !isDeprecated;

  const supportsStructuredOutput = isTextCapable;
  const supportsToolCalling = isTextCapable && !/gemma/i.test(lowerId);
  const supportsMultimodal = isTextCapable && !/gemma/i.test(lowerId);
  const supportsStreaming = isTextCapable;
  const supportsInteractionsApi =
    isTextCapable &&
    Boolean(GoogleGenAIClass) &&
    (/^gemini-(?:3|4)/i.test(lowerId) || /flash|pro|hydrogen|neon|argon|carbon/i.test(lowerId));
  const supportsReasoning = isTextCapable && !/^gemini-1/i.test(lowerId);

  return {
    id,
    fullName: fullName || `models/${id}`,
    provider: 'gemini',
    displayName,
    description: desc.slice(0, 220),
    inputTokenLimit: Number(rawModel?.inputTokenLimit || 0) || null,
    outputTokenLimit: Number(rawModel?.outputTokenLimit || 0) || null,
    supportedActions: methods,
    apiMethodsSupported: [
      ...(supportsGenerateContent ? ['generateContent'] : []),
      ...(supportsInteractionsApi ? ['interactions'] : [])
    ],
    capabilities: {
      text: isTextCapable,
      streaming: supportsStreaming,
      structuredOutput: supportsStructuredOutput,
      toolCalling: supportsToolCalling,
      multimodal: supportsMultimodal,
      reasoning: supportsReasoning,
      interactionsApi: supportsInteractionsApi
    },
    isDeprecated,
    usableForCopilot: isTextCapable && !isDeprecated,
    modalityCategory: isEmbedding
      ? 'embedding'
      : isAudioTtsOnly
        ? 'speech'
        : isLiveOnly
          ? 'live'
          : isImageGen
            ? 'image'
            : isVideoOrWorld
              ? 'video'
              : isLyria
                ? 'music'
                : isDecisionOnly
                  ? 'decision'
                  : 'text'
  };
}

function inferGroqCapabilities(rawModel) {
  const id = String(rawModel?.id || '').trim();
  const lower = id.toLowerCase();
  const isAudioOrGuard = /whisper|guard|tts|safeguard|prompt-guard|orpheus/i.test(lower);
  const isTextCapable = Boolean(id) && !isAudioOrGuard;
  const isReasoning = /llama-3\.3|gpt-oss|qwen|deepseek|r1/i.test(lower);
  const supportsStructured = isTextCapable && /llama-3\.3|llama-3\.1|gpt-oss|qwen|llama-4/i.test(lower);

  return {
    id,
    fullName: id,
    provider: 'groq',
    displayName: id,
    description: rawModel?.owned_by ? `Owned by ${rawModel.owned_by}` : 'Groq Chat Completions model',
    inputTokenLimit: Number(rawModel?.context_window || 0) || null,
    outputTokenLimit: Number(rawModel?.max_completion_tokens || 0) || null,
    supportedActions: isTextCapable ? ['chat.completions'] : ['specialized'],
    apiMethodsSupported: isTextCapable ? ['chat_completions'] : [],
    capabilities: {
      text: isTextCapable,
      streaming: isTextCapable,
      structuredOutput: supportsStructured,
      toolCalling: supportsStructured,
      multimodal: /vision|llama-4/i.test(lower),
      reasoning: isReasoning,
      interactionsApi: false
    },
    isDeprecated: false,
    usableForCopilot: isTextCapable,
    modalityCategory: isAudioOrGuard ? 'specialized' : 'text'
  };
}

async function fetchGeminiModelsRaw(apiKey) {
  const models = [];
  if (GoogleGenAIClass) {
    try {
      const ai = new GoogleGenAIClass({
        apiKey,
        httpOptions: { headers: { 'User-Agent': 'aistudio-build' }, timeout: 9000 }
      });
      if (ai.models && typeof ai.models.list === 'function') {
        const pager = await Promise.race([
          ai.models.list({ config: { pageSize: 100 } }),
          new Promise((_, rej) => setTimeout(() => rej(new Error('Gemini models.list timed out')), 9000))
        ]);
        if (pager && typeof pager[Symbol.asyncIterator] === 'function') {
          for await (const m of pager) {
            models.push(m);
            if (models.length >= 120) break;
          }
          if (models.length) return models;
        } else if (Array.isArray(pager?.page)) {
          return pager.page;
        } else if (Array.isArray(pager?.models)) {
          return pager.models;
        }
      }
    } catch (sdkErr) {
      // Fallback directly to v1beta REST endpoint if SDK pager wrapper differs or fails
      console.warn('[aiModelService] Gemini SDK models.list notice:', redactSecretText(sdkErr.message));
    }
  }

  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 9000);
  try {
    const res = await fetch('https://generativelanguage.googleapis.com/v1beta/models?pageSize=100', {
      headers: { 'x-goog-api-key': apiKey, 'User-Agent': 'aistudio-build' },
      signal: ctrl.signal
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      const err = new Error(data?.error?.message || `Gemini models list HTTP ${res.status}`);
      err.status = res.status;
      throw err;
    }
    return Array.isArray(data?.models) ? data.models : [];
  } finally {
    clearTimeout(timer);
  }
}

async function discoverProviderModels(providerInput = 'all', actor = null) {
  const providers = providerInput === 'all' ? ['gemini', 'groq'] : [providerInput];
  const cfg = loadModelConfig();
  const results = {};

  for (const provider of providers) {
    if (provider === 'gemini') {
      const apiKey = process.env.GEMINI_API_KEY;
      if (!apiKey) {
        cfg.discovery.gemini.lastError = 'GEMINI_API_KEY is not configured in server secrets.';
        results.gemini = { ok: false, errorCategory: 'auth_error', error: cfg.discovery.gemini.lastError, models: cfg.discovery.gemini.models || [] };
        continue;
      }
      try {
        const raw = await fetchGeminiModelsRaw(apiKey);
        const mapped = raw
          .map(inferGeminiCapabilities)
          .filter((m) => m.id)
          .sort((a, b) => {
            if (a.usableForCopilot !== b.usableForCopilot) return a.usableForCopilot ? -1 : 1;
            const rank = (id) => {
              if (/^gemini-3\.5-flash-lite$/i.test(id)) return 0;
              if (/^gemini-3\.1-flash-lite$/i.test(id)) return 1;
              if (/^gemini-3/i.test(id)) return 2;
              if (/^gemini-4-hydrogen$/i.test(id)) return 3;
              if (/^gemini-4-neon$/i.test(id)) return 4;
              if (/^gemini-4-/i.test(id)) return 5;
              return 10;
            };
            return rank(a.id) - rank(b.id) || a.id.localeCompare(b.id);
          });
        cfg.discovery.gemini = {
          lastDiscoveredAt: new Date().toISOString(),
          lastError: null,
          models: mapped
        };
        results.gemini = { ok: true, count: mapped.length, usableCount: mapped.filter((m) => m.usableForCopilot).length, models: mapped };
      } catch (err) {
        const classified = classifyProviderError(err);
        cfg.discovery.gemini.lastError = redactSecretText(err.message);
        results.gemini = {
          ok: false,
          errorCategory: classified.category,
          error: redactSecretText(classified.userMessage),
          models: cfg.discovery.gemini.models || []
        };
      }
    } else if (provider === 'groq') {
      const apiKey = process.env.GROQ_API_KEY;
      if (!apiKey) {
        cfg.discovery.groq.lastError = 'GROQ_API_KEY is not configured in server secrets.';
        results.groq = { ok: false, errorCategory: 'auth_error', error: cfg.discovery.groq.lastError, models: cfg.discovery.groq.models || [] };
        continue;
      }
      try {
        const ctrl = new AbortController();
        const timer = setTimeout(() => ctrl.abort(), 8000);
        const res = await fetch('https://api.groq.com/openai/v1/models', {
          headers: { Authorization: `Bearer ${apiKey}` },
          signal: ctrl.signal
        });
        clearTimeout(timer);
        const data = await res.json().catch(() => ({}));
        if (!res.ok) {
          const err = new Error(data?.error?.message || `Groq models list HTTP ${res.status}`);
          err.status = res.status;
          throw err;
        }
        const mapped = (data?.data || [])
          .map(inferGroqCapabilities)
          .filter((m) => m.id)
          .sort((a, b) => {
            if (a.usableForCopilot !== b.usableForCopilot) return a.usableForCopilot ? -1 : 1;
            const rank = (id) => {
              if (/gpt-oss-120b/i.test(id)) return 0;
              if (/llama-3\.3-70b/i.test(id)) return 1;
              if (/llama-3\.1-8b/i.test(id)) return 2;
              return 5;
            };
            return rank(a.id) - rank(b.id) || a.id.localeCompare(b.id);
          });
        cfg.discovery.groq = {
          lastDiscoveredAt: new Date().toISOString(),
          lastError: null,
          models: mapped
        };
        results.groq = { ok: true, count: mapped.length, usableCount: mapped.filter((m) => m.usableForCopilot).length, models: mapped };
      } catch (err) {
        const classified = classifyProviderError(err);
        cfg.discovery.groq.lastError = redactSecretText(err.message);
        results.groq = {
          ok: false,
          errorCategory: classified.category,
          error: redactSecretText(classified.userMessage),
          models: cfg.discovery.groq.models || []
        };
      }
    }
  }

  // Auto-heal empty or deprecated default/fallback selections using discovered usable models
  ensureValidModelDefaults(cfg);
  const savedDiscovered = saveModelConfig(cfg);
  scheduleEmitModelsUpdated('discovery', savedDiscovered);

  if (actor) {
    cmsStore.recordActivity({
      actor,
      action: 'discover_models',
      resourceType: 'ai_model_control',
      summary: `Discovered AI models (${Object.keys(results).map((k) => `${k}: ${results[k].usableCount || 0} usable`).join(', ')})`
    });
  }

  return { config: savedDiscovered, results };
}

function getEffectiveModelHealth(cfg, provider, modelId) {
  const cleanId = String(modelId || '').replace(/^models\//, '').trim();
  if (!cleanId || DEPRECATED_MODEL_RE.test(cleanId)) {
    return {
      provider,
      model: cleanId,
      status: MODEL_HEALTH_STATES.PERMANENTLY_UNSUPPORTED,
      selectable: false,
      inCooldown: false,
      cooldownRemainingSec: 0,
      reason: 'Retired model'
    };
  }
  const h = cfg?.modelHealth?.[modelHealthKey(provider, cleanId)] || null;
  if (!h || !h.status || h.status === 'unknown' || h.status === MODEL_HEALTH_STATES.AVAILABLE) {
    return {
      ...(h || {}),
      provider,
      model: cleanId,
      status: MODEL_HEALTH_STATES.AVAILABLE,
      selectable: true,
      inCooldown: false,
      cooldownRemainingSec: 0
    };
  }

  let effectiveStatus = h.status;
  if (effectiveStatus === 'unavailable') {
    if (h.lastErrorCategory === 'model_not_found') effectiveStatus = MODEL_HEALTH_STATES.PERMANENTLY_UNSUPPORTED;
    else if (h.lastErrorCategory === 'rate_limit' || h.lastErrorCategory === 'auth_error' || h.lastErrorCategory === 'permission_error') {
      effectiveStatus = MODEL_HEALTH_STATES.TEMPORARILY_UNAVAILABLE;
    } else {
      effectiveStatus = MODEL_HEALTH_STATES.DEGRADED;
    }
  }

  if (effectiveStatus === MODEL_HEALTH_STATES.PERMANENTLY_UNSUPPORTED) {
    return {
      ...h,
      provider,
      model: cleanId,
      status: MODEL_HEALTH_STATES.PERMANENTLY_UNSUPPORTED,
      selectable: false,
      inCooldown: false,
      cooldownRemainingSec: 0
    };
  }

  if (effectiveStatus === MODEL_HEALTH_STATES.TEMPORARILY_UNAVAILABLE) {
    const untilMs = h.cooldownUntil ? Date.parse(h.cooldownUntil) : 0;
    const now = Date.now();
    if (untilMs > now) {
      return {
        ...h,
        provider,
        model: cleanId,
        status: MODEL_HEALTH_STATES.TEMPORARILY_UNAVAILABLE,
        selectable: true,
        inCooldown: true,
        cooldownRemainingSec: Math.max(1, Math.ceil((untilMs - now) / 1000))
      };
    }
    return {
      ...h,
      provider,
      model: cleanId,
      status: MODEL_HEALTH_STATES.AVAILABLE,
      selectable: true,
      inCooldown: false,
      cooldownRemainingSec: 0,
      recoveredFromCooldown: true
    };
  }

  return {
    ...h,
    provider,
    model: cleanId,
    status: effectiveStatus === MODEL_HEALTH_STATES.DEGRADED ? MODEL_HEALTH_STATES.DEGRADED : MODEL_HEALTH_STATES.AVAILABLE,
    selectable: true,
    inCooldown: false,
    cooldownRemainingSec: 0
  };
}

function getDiscoveredModelRecord(cfg, provider, modelId) {
  const cleanId = String(modelId || '').replace(/^models\//, '').trim();
  const list = cfg.discovery?.[provider]?.models || [];
  return list.find((m) => m.id === cleanId) || null;
}

function ensureValidModelDefaults(cfg) {
  const isHealthySelectable = (prov, id) => {
    const eff = getEffectiveModelHealth(cfg, prov, id);
    return eff.status !== MODEL_HEALTH_STATES.PERMANENTLY_UNSUPPORTED;
  };
  const isImmediatelyReady = (prov, id) => {
    const eff = getEffectiveModelHealth(cfg, prov, id);
    return eff.status !== MODEL_HEALTH_STATES.PERMANENTLY_UNSUPPORTED && !eff.inCooldown;
  };
  const gemUsable = (cfg.discovery?.gemini?.models || []).filter((m) => m.usableForCopilot && isHealthySelectable('gemini', m.id));
  const groqUsable = (cfg.discovery?.groq?.models || []).filter((m) => m.usableForCopilot && isHealthySelectable('groq', m.id));

  const pickBestGemini = (exclude = '') => {
    const prefs = [
      process.env.GEMINI_MODEL,
      'gemini-3.5-flash-lite',
      'gemini-3.1-flash-lite',
      'gemini-4-hydrogen',
      'gemini-4-argon',
      'gemini-4-neon'
    ].filter(Boolean);
    for (const p of prefs) {
      if (p !== exclude && gemUsable.some((m) => m.id === p) && isImmediatelyReady('gemini', p)) return p;
    }
    const readyAny = gemUsable.find((m) => m.id !== exclude && isImmediatelyReady('gemini', m.id));
    if (readyAny) return readyAny.id;
    for (const p of prefs) {
      if (p !== exclude && gemUsable.some((m) => m.id === p)) return p;
    }
    return gemUsable.find((m) => m.id !== exclude)?.id || '';
  };

  const pickBestGroq = (exclude = '') => {
    const prefs = [process.env.GROQ_MODEL, 'openai/gpt-oss-120b', 'llama-3.3-70b-versatile', 'llama-3.1-8b-instant', 'openai/gpt-oss-20b'].filter(Boolean);
    for (const p of prefs) {
      if (p !== exclude && groqUsable.some((m) => m.id === p) && isImmediatelyReady('groq', p)) return p;
    }
    const readyAny = groqUsable.find((m) => m.id !== exclude && isImmediatelyReady('groq', m.id));
    if (readyAny) return readyAny.id;
    for (const p of prefs) {
      if (p !== exclude && groqUsable.some((m) => m.id === p)) return p;
    }
    return groqUsable.find((m) => m.id !== exclude)?.id || '';
  };

  if (
    !cfg.defaultModel ||
    DEPRECATED_MODEL_RE.test(cfg.defaultModel) ||
    !isHealthySelectable(cfg.defaultProvider, cfg.defaultModel) ||
    (gemUsable.length && cfg.defaultProvider === 'gemini' && !gemUsable.some((m) => m.id === cfg.defaultModel))
  ) {
    if (gemUsable.length) {
      cfg.defaultProvider = 'gemini';
      cfg.defaultModel = pickBestGemini();
    } else if (groqUsable.length) {
      cfg.defaultProvider = 'groq';
      cfg.defaultModel = pickBestGroq();
    } else if (!cfg.defaultModel) {
      cfg.defaultProvider = 'gemini';
      cfg.defaultModel = process.env.GEMINI_MODEL && !DEPRECATED_MODEL_RE.test(process.env.GEMINI_MODEL) ? process.env.GEMINI_MODEL : 'gemini-3.5-flash-lite';
    }
  }

  if (
    !cfg.fallbackModel ||
    DEPRECATED_MODEL_RE.test(cfg.fallbackModel) ||
    !isHealthySelectable(cfg.fallbackProvider || cfg.defaultProvider, cfg.fallbackModel) ||
    cfg.fallbackModel === cfg.defaultModel
  ) {
    if (cfg.fallbackProvider === 'gemini' && gemUsable.length) {
      cfg.fallbackModel = pickBestGemini(cfg.defaultModel);
    } else if (groqUsable.length) {
      cfg.fallbackProvider = 'groq';
      cfg.fallbackModel = pickBestGroq(cfg.defaultModel);
    }
  }

  if (!cfg.crossProviderFallbackModel || DEPRECATED_MODEL_RE.test(cfg.crossProviderFallbackModel) || !isHealthySelectable(cfg.crossProviderFallbackProvider || 'groq', cfg.crossProviderFallbackModel)) {
    if (groqUsable.length) {
      cfg.crossProviderFallbackProvider = 'groq';
      cfg.crossProviderFallbackModel = pickBestGroq();
    } else {
      cfg.crossProviderFallbackModel = '';
    }
  }
}

async function ensureDiscoveredIfEmpty() {
  const cfg = loadModelConfig();
  const needsGemini = Boolean(process.env.GEMINI_API_KEY) && !(cfg.discovery?.gemini?.models || []).length && !cfg.discovery?.gemini?.lastDiscoveredAt;
  const needsGroq = Boolean(process.env.GROQ_API_KEY) && !(cfg.discovery?.groq?.models || []).length && !cfg.discovery?.groq?.lastDiscoveredAt;
  if (needsGemini || needsGroq) {
    await discoverProviderModels('all');
    return loadModelConfig();
  }
  return cfg;
}

function updateModelTelemetry(provider, modelId, telemetryPatch = {}) {
  const cfg = loadModelConfig();
  const key = modelHealthKey(provider, modelId);
  const existing = cfg.modelHealth[key] || {
    provider,
    model: modelId,
    status: MODEL_HEALTH_STATES.AVAILABLE,
    consecutiveFailures: 0,
    cooldownUntil: null,
    lastSuccessAt: null,
    lastFailureAt: null,
    lastErrorCategory: null,
    lastErrorMessage: null,
    lastLatencyMs: null,
    lastApiMethod: null,
    testedCapabilities: null
  };
  const next = { ...existing, ...telemetryPatch };
  if (telemetryPatch.status === MODEL_HEALTH_STATES.AVAILABLE) {
    next.consecutiveFailures = 0;
    next.cooldownUntil = null;
    next.lastErrorCategory = null;
    next.lastErrorMessage = null;
  }
  cfg.modelHealth[key] = next;
  if (next.status === MODEL_HEALTH_STATES.PERMANENTLY_UNSUPPORTED) {
    if (cfg.defaultProvider === provider && cfg.defaultModel === modelId) {
      cfg.defaultModel = '';
    }
    if ((cfg.fallbackProvider || cfg.defaultProvider) === provider && cfg.fallbackModel === modelId) {
      cfg.fallbackModel = '';
    }
    if ((cfg.crossProviderFallbackProvider || 'groq') === provider && cfg.crossProviderFallbackModel === modelId) {
      cfg.crossProviderFallbackModel = '';
    }
    ensureValidModelDefaults(cfg);
  }
  if (telemetryPatch.status === MODEL_HEALTH_STATES.AVAILABLE && telemetryPatch.recordAsLastUsed) {
    cfg.lastUsed = {
      provider,
      model: modelId,
      apiMethod: telemetryPatch.lastApiMethod || existing.lastApiMethod || 'generateContent',
      taskKey: telemetryPatch.taskKey || 'casual_chat',
      at: new Date().toISOString()
    };
  }
  const savedTelemetryCfg = saveModelConfig(cfg);
  if (existing.status !== next.status || telemetryPatch.cooldownUntil || telemetryPatch.testedCapabilities) {
    scheduleEmitModelsUpdated('health_change', savedTelemetryCfg);
  }
  return next;
}

function classifyAndRecordModelHealth(provider, modelId, err, httpStatus = null, headers = null, extra = {}) {
  const cls = classifyProviderError(err, httpStatus);
  const cfg = loadModelConfig();
  const key = modelHealthKey(provider, modelId);
  const existing = cfg.modelHealth[key] || {};
  const consecutiveFailures = Number(existing.consecutiveFailures || 0) + 1;
  const nowIso = new Date().toISOString();
  const safeErrMsg = summarizeSafeProviderError(err, cls);

  let cooldownUntil = null;
  if (cls.healthStatus === MODEL_HEALTH_STATES.TEMPORARILY_UNAVAILABLE) {
    const cooldownMs = parseRetryAfterMs(headers, err, consecutiveFailures);
    cooldownUntil = new Date(Date.now() + cooldownMs).toISOString();
  }

  const telemetry = updateModelTelemetry(provider, modelId, {
    status: cls.healthStatus,
    consecutiveFailures,
    cooldownUntil,
    lastFailureAt: nowIso,
    lastErrorCategory: cls.category,
    lastErrorMessage: safeErrMsg,
    lastApiMethod: extra.apiMethod || existing.lastApiMethod || null
  });

  if (typeof recordError === 'function') {
    recordError(`${provider}:${modelId}`, `${cls.category}: ${safeErrMsg}`);
  }
  if (typeof recordModelMetrics === 'function') {
    recordModelMetrics({
      provider,
      model: modelId,
      taskKey: extra.taskKey || 'general',
      apiMethod: extra.apiMethod || 'auto',
      ok: false,
      errorCategory: cls.category
    });
  }
  try {
    require('./monitoringService').captureError({
      source: 'backend',
      category: 'ai',
      severity: cls.category === 'auth_error' || cls.category === 'permission_error' ? 'critical' : 'error',
      module: `ai-${provider}`,
      errorType: `Ai_${cls.category}`,
      message: `${provider}/${modelId} (${extra.taskKey || 'general'}) failed: ${safeErrMsg}`,
      stack: err?.stack || '',
      statusCode: cls.httpStatus || 502,
      context: {
        provider,
        model: modelId,
        taskKey: extra.taskKey || 'general',
        apiMethod: extra.apiMethod || 'auto',
        errorCategory: cls.category,
        healthStatus: cls.healthStatus,
        cooldownUntil
      }
    });
  } catch (_) {}

  return { classified: cls, telemetry, safeErrMsg, cooldownUntil };
}

// Extract rate limit info from HTTP response headers (when exposed by Groq or Google REST)
function extractRateLimitHeaders(headers) {
  if (!headers || typeof headers.get !== 'function') return null;
  const remReq = headers.get('x-ratelimit-remaining-requests');
  const limReq = headers.get('x-ratelimit-limit-requests');
  const remTok = headers.get('x-ratelimit-remaining-tokens');
  const limTok = headers.get('x-ratelimit-limit-tokens');
  if (!remReq && !limReq && !remTok && !limTok) return null;
  return {
    remainingRequests: remReq != null ? Number(remReq) : null,
    limitRequests: limReq != null ? Number(limReq) : null,
    remainingTokens: remTok != null ? Number(remTok) : null,
    limitTokens: limTok != null ? Number(limTok) : null,
    capturedAt: new Date().toISOString()
  };
}

// ===== ADAPTER LAYER (generateContent / interactions / Groq chat.completions) =====
async function invokeGeminiGenerateContent({ apiKey, model, systemInstruction, messages, temperature = 0.4, timeoutMs = 14000, jsonSchema = null, jsonObjectMode = false }) {
  if (!GoogleGenAIClass) {
    throw new Error('@google/genai SDK is not installed.');
  }
  const ai = new GoogleGenAIClass({
    apiKey,
    httpOptions: { headers: { 'User-Agent': 'aistudio-build' }, timeout: timeoutMs }
  });

  const contents = [];
  for (const m of messages || []) {
    const role = m.role === 'model' || m.role === 'assistant' ? 'model' : 'user';
    const text = String(m.content || m.text || '').trim();
    if (!text) continue;
    contents.push({ role, parts: [{ text }] });
  }
  if (!contents.length) {
    contents.push({ role: 'user', parts: [{ text: 'Hello' }] });
  }

  const config = {};
  if (systemInstruction) config.systemInstruction = systemInstruction;
  // Never pass deprecated sampling params (temperature) to Gemini 4 text models per SDK contract
  if (!isGemini4TextModel(model) && typeof temperature === 'number') {
    config.temperature = temperature;
  }
  if (jsonSchema) {
    config.responseMimeType = 'application/json';
    config.responseSchema = jsonSchema;
  } else if (jsonObjectMode) {
    config.responseMimeType = 'application/json';
  }

  const start = Date.now();
  const res = await Promise.race([
    ai.models.generateContent({ model, contents, config }),
    new Promise((_, rej) => setTimeout(() => rej(new Error(`Gemini timeout (${model})`)), timeoutMs))
  ]);
  const latencyMs = Date.now() - start;
  const text = String(res?.text || '').trim();
  if (!text) throw new Error('Empty response from Gemini');

  const meta = res?.usageMetadata || {};
  return {
    text,
    provider: 'gemini',
    model,
    apiMethod: 'generateContent',
    latencyMs,
    usage: {
      inputTokens: Number(meta.promptTokenCount || 0),
      outputTokens: Number(meta.candidatesTokenCount || 0),
      totalTokens: Number(meta.totalTokenCount || (Number(meta.promptTokenCount || 0) + Number(meta.candidatesTokenCount || 0)))
    },
    rateLimits: null
  };
}

async function invokeGeminiInteractions({ apiKey, model, systemInstruction, messages, timeoutMs = 15000, responseFormat = null }) {
  if (!GoogleGenAIClass) {
    throw new Error('@google/genai SDK is not installed.');
  }
  const ai = new GoogleGenAIClass({
    apiKey,
    httpOptions: { headers: { 'User-Agent': 'aistudio-build' }, timeout: timeoutMs }
  });
  if (!ai.interactions || typeof ai.interactions.create !== 'function') {
    const err = new Error('Interactions API is unavailable in the installed SDK.');
    err.status = 400;
    throw err;
  }

  // Format multi-turn transcript cleanly for stateless interaction execution
  const turns = (messages || []).filter((m) => String(m.content || m.text || '').trim());
  let inputPayload = '';
  if (turns.length <= 1) {
    inputPayload = String(turns[0]?.content || turns[0]?.text || 'Hello').trim();
  } else {
    inputPayload = turns
      .map((m) => `${m.role === 'assistant' || m.role === 'model' ? 'Assistant' : 'User'}: ${String(m.content || m.text || '').trim()}`)
      .join('\n\n');
  }

  const payload = {
    model,
    input: inputPayload,
    store: false
  };
  if (systemInstruction) payload.system_instruction = systemInstruction;
  if (responseFormat) payload.response_format = responseFormat;

  const start = Date.now();
  const interaction = await Promise.race([
    ai.interactions.create(payload),
    new Promise((_, rej) => setTimeout(() => rej(new Error(`Gemini Interactions timeout (${model})`)), timeoutMs))
  ]);
  const latencyMs = Date.now() - start;

  let text = String(interaction?.output_text || '').trim();
  if (!text && Array.isArray(interaction?.steps)) {
    const parts = [];
    for (const step of interaction.steps) {
      if (step?.type === 'model_output' && Array.isArray(step.content)) {
        for (const c of step.content) {
          if (c?.type === 'text' && c.text) parts.push(c.text);
        }
      }
    }
    text = parts.join('\n').trim();
  }
  if (!text) throw new Error('Empty response from Gemini Interactions API');

  const u = interaction?.usage || {};
  const inTok = Number(u.total_input_tokens ?? u.input_tokens ?? 0);
  const outTok = Number(u.total_output_tokens ?? u.output_tokens ?? 0);
  return {
    text,
    provider: 'gemini',
    model,
    apiMethod: 'interactions',
    latencyMs,
    usage: {
      inputTokens: inTok,
      outputTokens: outTok,
      totalTokens: Number(u.total_tokens ?? inTok + outTok)
    },
    rateLimits: null
  };
}

async function invokeGroqChatCompletions({ apiKey, model, systemInstruction, messages, temperature = 0.4, maxTokens = 1800, timeoutMs = 12000, jsonObjectMode = false }) {
  const formatted = [];
  if (systemInstruction) formatted.push({ role: 'system', content: systemInstruction });
  for (const m of messages || []) {
    const role = m.role === 'assistant' || m.role === 'model' ? 'assistant' : 'user';
    const content = String(m.content || m.text || '').trim();
    if (content) formatted.push({ role, content });
  }
  if (formatted.length === (systemInstruction ? 1 : 0)) {
    formatted.push({ role: 'user', content: 'Hello' });
  }

  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  const start = Date.now();
  try {
    const body = {
      model,
      messages: formatted,
      temperature,
      max_tokens: maxTokens
    };
    if (jsonObjectMode) {
      body.response_format = { type: 'json_object' };
    }
    const res = await fetch('https://api.groq.com/openai/v1/chat/completions', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${apiKey}`
      },
      body: JSON.stringify(body),
      signal: ctrl.signal
    });
    const latencyMs = Date.now() - start;
    const rateLimits = extractRateLimitHeaders(res.headers);
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      const err = new Error(data?.error?.message || `Groq HTTP ${res.status}`);
      err.status = res.status;
      err.rateLimits = rateLimits;
      throw err;
    }
    const text = String(data?.choices?.[0]?.message?.content || '').trim();
    if (!text) throw new Error('Empty Groq response');
    const u = data?.usage || {};
    return {
      text,
      provider: 'groq',
      model,
      apiMethod: 'chat_completions',
      latencyMs,
      usage: {
        inputTokens: Number(u.prompt_tokens || 0),
        outputTokens: Number(u.completion_tokens || 0),
        totalTokens: Number(u.total_tokens || Number(u.prompt_tokens || 0) + Number(u.completion_tokens || 0))
      },
      rateLimits
    };
  } finally {
    clearTimeout(timer);
  }
}

async function callSingleAdapter({ provider, model, apiMethod = 'auto', systemInstruction, messages, temperature, maxTokens, timeoutMs, recordMetrics = true, taskKey = 'general', jsonObjectMode = false }) {
  const cleanModel = String(model || '').replace(/^models\//, '').trim();
  if (!cleanModel) {
    const err = new Error(`No model specified for provider ${provider}`);
    err.status = 400;
    throw err;
  }
  if (DEPRECATED_MODEL_RE.test(cleanModel)) {
    const err = new Error(`Deprecated or unavailable model blocked: ${cleanModel}`);
    err.status = 404;
    throw err;
  }

  let out = null;
  if (provider === 'gemini') {
    const apiKey = process.env.GEMINI_API_KEY;
    if (!apiKey) {
      const err = new Error('GEMINI_API_KEY not configured on server.');
      err.status = 401;
      throw err;
    }

    const cfg = loadModelConfig();
    const rec = getDiscoveredModelRecord(cfg, 'gemini', cleanModel);
    if (apiMethod === 'interactions' && !jsonObjectMode) {
      if (rec && rec.capabilities && rec.capabilities.interactionsApi === false) {
        const err = new Error(`Model ${cleanModel} does not support the Gemini Interactions API.`);
        err.status = 400;
        throw err;
      }
      out = await invokeGeminiInteractions({ apiKey, model: cleanModel, systemInstruction, messages, timeoutMs });
    } else if (apiMethod === 'auto' && !jsonObjectMode) {
      // Check cached health to see if interactions succeeded or failed previously
      const h = cfg.modelHealth[modelHealthKey('gemini', cleanModel)];
      const preferInteractions = h?.interactionsCompatible === true;
      if (preferInteractions) {
        try {
          out = await invokeGeminiInteractions({ apiKey, model: cleanModel, systemInstruction, messages, timeoutMs });
        } catch (interErr) {
          const cls = classifyProviderError(interErr);
          if (cls.category === 'bad_request' || cls.category === 'model_not_found') {
            updateModelTelemetry('gemini', cleanModel, { interactionsCompatible: false });
            out = await invokeGeminiGenerateContent({ apiKey, model: cleanModel, systemInstruction, messages, temperature, timeoutMs, jsonObjectMode });
          } else {
            throw interErr;
          }
        }
      } else {
        out = await invokeGeminiGenerateContent({ apiKey, model: cleanModel, systemInstruction, messages, temperature, timeoutMs, jsonObjectMode });
      }
    } else {
      out = await invokeGeminiGenerateContent({ apiKey, model: cleanModel, systemInstruction, messages, temperature, timeoutMs, jsonObjectMode });
    }
  } else if (provider === 'groq') {
    const apiKey = process.env.GROQ_API_KEY;
    if (!apiKey) {
      const err = new Error('GROQ_API_KEY not configured on server.');
      err.status = 401;
      throw err;
    }
    out = await invokeGroqChatCompletions({ apiKey, model: cleanModel, systemInstruction, messages, temperature, maxTokens, timeoutMs, jsonObjectMode });
  } else {
    const err = new Error(`Unsupported provider: ${provider}`);
    err.status = 400;
    throw err;
  }

  if (recordMetrics && out) {
    updateModelTelemetry(out.provider, out.model, {
      status: 'available',
      lastSuccessAt: new Date().toISOString(),
      lastErrorCategory: null,
      lastErrorMessage: null,
      lastLatencyMs: out.latencyMs,
      lastApiMethod: out.apiMethod,
      rateLimits: out.rateLimits || null,
      recordAsLastUsed: true,
      taskKey
    });
    if (typeof recordModelMetrics === 'function') {
      recordModelMetrics({
        provider: out.provider,
        model: out.model,
        taskKey,
        apiMethod: out.apiMethod,
        ok: true,
        latencyMs: out.latencyMs,
        inputTokens: out.usage?.inputTokens || 0,
        outputTokens: out.usage?.outputTokens || 0,
        totalTokens: out.usage?.totalTokens || 0,
        rateLimits: out.rateLimits || null
      });
    }
  }

  return out;
}

function isModelCompatibleWithTask(cfg, provider, modelId, taskKey, requiredCapabilities = []) {
  const def = TASK_DEFINITIONS.find((t) => t.key === taskKey);
  const reqCaps = Array.from(new Set([...(def?.requires || ['text']), ...(Array.isArray(requiredCapabilities) ? requiredCapabilities : [])]));
  const cleanId = String(modelId || '').replace(/^models\//, '').trim();
  if (!cleanId) return { ok: false, reason: 'Model ID cannot be empty.' };
  if (DEPRECATED_MODEL_RE.test(cleanId)) {
    return { ok: false, reason: `Model "${cleanId}" is deprecated and unsupported.` };
  }
  const health = getEffectiveModelHealth(cfg, provider, cleanId);
  if (health.status === MODEL_HEALTH_STATES.PERMANENTLY_UNSUPPORTED) {
    return { ok: false, reason: `Model "${cleanId}" is marked permanently unsupported on ${provider}.` };
  }
  const rec = getDiscoveredModelRecord(cfg, provider, cleanId);
  if (!rec) {
    if (/embedding|whisper|guard|tts|transcribe|imagen|lyria|veo|genie|decision/i.test(cleanId)) {
      return { ok: false, reason: `Model "${cleanId}" is a specialized modality model and incompatible with ${def?.label || taskKey}.` };
    }
    if (reqCaps.includes('multimodal') && provider === 'groq' && !/vision|llama-4/i.test(cleanId)) {
      return { ok: false, reason: `Model "${cleanId}" does not support multimodal image input.` };
    }
    return { ok: true, warning: 'Not yet confirmed via discovery.' };
  }
  if (!rec.usableForCopilot) {
    return { ok: false, reason: `Model "${cleanId}" (${rec.modalityCategory}) cannot handle text Copilot tasks.` };
  }
  for (const reqCap of reqCaps) {
    if (rec.capabilities && rec.capabilities[reqCap] === false) {
      return { ok: false, reason: `Model "${cleanId}" lacks required capability "${reqCap}" for ${def?.label || taskKey}.` };
    }
  }
  return { ok: true, record: rec };
}

function resolveCandidateChain(cfg, taskKey = 'casual_chat', overrideModelSpec = null, requiredCapabilities = []) {
  const taskCfg = cfg.tasks?.[taskKey] || { useDefault: true };
  const hasExplicitOverride = Boolean(overrideModelSpec && overrideModelSpec.model);
  if (hasExplicitOverride) {
    const ovProv = overrideModelSpec.provider || cfg.defaultProvider || 'gemini';
    const compat = isModelCompatibleWithTask(cfg, ovProv, overrideModelSpec.model, taskKey, requiredCapabilities);
    if (!compat.ok) {
      const err = new Error(USER_ERROR_MESSAGES.MODEL_NO_LONGER_SUPPORTED);
      err.status = 400;
      err.errorCategory = 'model_not_found';
      throw err;
    }
  }

  const primaryProvider = overrideModelSpec?.provider || (!taskCfg.useDefault && taskCfg.provider ? taskCfg.provider : cfg.defaultProvider);
  const primaryModel = overrideModelSpec?.model || (!taskCfg.useDefault && taskCfg.model ? taskCfg.model : cfg.defaultModel);
  const primaryApiMethod = overrideModelSpec?.apiMethod || (!taskCfg.useDefault && taskCfg.apiMethod ? taskCfg.apiMethod : cfg.defaultApiMethod || 'auto');

  const rawCandidates = [];
  const seen = new Set();
  const pushCandidate = (provider, model, apiMethod = 'auto', role = 'primary') => {
    const clean = String(model || '').replace(/^models\//, '').trim();
    if (!provider || !clean) return;
    if (DEPRECATED_MODEL_RE.test(clean)) return;
    const compat = isModelCompatibleWithTask(cfg, provider, clean, taskKey, requiredCapabilities);
    if (!compat.ok) return;
    const health = getEffectiveModelHealth(cfg, provider, clean);
    if (health.status === MODEL_HEALTH_STATES.PERMANENTLY_UNSUPPORTED) return;
    if (health.status === MODEL_HEALTH_STATES.TEMPORARILY_UNAVAILABLE && health.inCooldown) return;
    const k = `${provider}:${clean}`;
    if (seen.has(k)) return;
    seen.add(k);
    rawCandidates.push({
      provider,
      model: clean,
      apiMethod,
      role,
      healthStatus: health.status
    });
  };

  pushCandidate(primaryProvider, primaryModel, primaryApiMethod, 'primary');

  if (!overrideModelSpec?.disableFallback) {
    if (!taskCfg.useDefault && taskCfg.fallbackModel) {
      pushCandidate(taskCfg.fallbackProvider || primaryProvider, taskCfg.fallbackModel, 'auto', 'task_fallback');
    }

    if (cfg.fallbackModel) {
      pushCandidate(cfg.fallbackProvider || cfg.defaultProvider, cfg.fallbackModel, 'auto', 'global_fallback');
    }

    const sameDiscovered = (cfg.discovery?.[primaryProvider]?.models || []).filter((m) => m.usableForCopilot);
    for (const m of sameDiscovered.slice(0, 8)) {
      pushCandidate(primaryProvider, m.id, 'auto', 'discovered_fallback');
    }

    if (cfg.enableCrossProviderFallback !== false) {
      if (cfg.crossProviderFallbackModel) {
        pushCandidate(cfg.crossProviderFallbackProvider || 'groq', cfg.crossProviderFallbackModel, 'auto', 'cross_provider_fallback');
      }
      const otherProv = primaryProvider === 'gemini' ? 'groq' : 'gemini';
      const otherDiscovered = (cfg.discovery?.[otherProv]?.models || []).filter((m) => m.usableForCopilot);
      for (const m of otherDiscovered.slice(0, 6)) {
        pushCandidate(otherProv, m.id, 'auto', 'discovered_cross_fallback');
      }
    }
  }

  // Rank healthy 'available' models ahead of 'degraded' fallbacks while preserving primary priority when available
  const roleOrder = {
    primary: 0,
    task_fallback: 1,
    global_fallback: 2,
    discovered_fallback: 3,
    cross_provider_fallback: 4,
    discovered_cross_fallback: 5
  };
  return rawCandidates.sort((a, b) => {
    const degA = a.healthStatus === MODEL_HEALTH_STATES.DEGRADED ? 1 : 0;
    const degB = b.healthStatus === MODEL_HEALTH_STATES.DEGRADED ? 1 : 0;
    if (degA !== degB) return degA - degB;
    return (roleOrder[a.role] ?? 9) - (roleOrder[b.role] ?? 9);
  });
}

async function getPublicAiCandidateChain(requiredCapabilities = []) {
  const cfg = await ensureDiscoveredIfEmpty();
  const chain = resolveCandidateChain(cfg, 'public_ai', null, requiredCapabilities);
  return { config: cfg, candidates: chain };
}

class AiProviderFailureError extends Error {
  constructor(message, details = {}) {
    super(message);
    this.name = 'AiProviderFailureError';
    this.isAiProviderFailure = true;
    this.code = details.code || 'AI_PROVIDER_FAILED';
    this.errorCategory = details.errorCategory || 'provider_error';
    this.httpStatus = details.httpStatus || 502;
    this.retryable = details.retryable !== false;
    this.attempts = details.attempts || [];
    this.modelStatusSummary = details.modelStatusSummary || [];
  }
}

async function executeTaskGeneration({
  taskKey = 'casual_chat',
  systemInstruction = '',
  messages = [],
  temperature = 0.4,
  maxTokens = 1800,
  timeoutMs = 15000,
  overrideModelSpec = null,
  jsonObjectMode = false,
  requiredCapabilities = []
}) {
  const cfg = await ensureDiscoveredIfEmpty();
  const taskCfg = cfg.tasks?.[taskKey] || { useDefault: true };
  const intendedProvider = overrideModelSpec?.provider || (!taskCfg.useDefault && taskCfg.provider ? taskCfg.provider : cfg.defaultProvider);
  const intendedModel = overrideModelSpec?.model || (!taskCfg.useDefault && taskCfg.model ? taskCfg.model : cfg.defaultModel);
  const candidates = resolveCandidateChain(cfg, taskKey, overrideModelSpec, requiredCapabilities);

  if (!candidates.length) {
    const primaryHealth = intendedModel ? getEffectiveModelHealth(cfg, intendedProvider, intendedModel) : null;
    const cat =
      primaryHealth?.status === MODEL_HEALTH_STATES.TEMPORARILY_UNAVAILABLE
        ? 'rate_limit'
        : primaryHealth?.status === MODEL_HEALTH_STATES.PERMANENTLY_UNSUPPORTED
          ? 'model_not_found'
          : 'no_compatible_model';
    throw new AiProviderFailureError(
      normalizeUserFacingAiError({ errorCategory: cat, httpStatus: cat === 'rate_limit' ? 429 : 503 }),
      {
        code: 'NO_COMPATIBLE_MODEL',
        errorCategory: cat,
        httpStatus: cat === 'rate_limit' ? 429 : 503,
        retryable: true,
        attempts: [],
        modelStatusSummary: getSelectableModelsOverview(cfg)
      }
    );
  }

  const attempts = [];
  const brokenAuthProviders = new Set();

  for (const cand of candidates) {
    if (brokenAuthProviders.has(cand.provider)) {
      continue;
    }

    const liveHealth = getEffectiveModelHealth(loadModelConfig(), cand.provider, cand.model);
    if (liveHealth.status === MODEL_HEALTH_STATES.PERMANENTLY_UNSUPPORTED) {
      continue;
    }
    if (liveHealth.status === MODEL_HEALTH_STATES.TEMPORARILY_UNAVAILABLE && liveHealth.inCooldown) {
      continue;
    }

    try {
      const result = await callSingleAdapter({
        provider: cand.provider,
        model: cand.model,
        apiMethod: cand.apiMethod,
        systemInstruction,
        messages,
        temperature,
        maxTokens,
        timeoutMs,
        recordMetrics: true,
        taskKey,
        jsonObjectMode
      });
      const switchedFromOriginal = Boolean(
        cand.role !== 'primary' ||
        (intendedModel && (cand.provider !== intendedProvider || cand.model !== intendedModel))
      );
      const skippedPrimaryReason = switchedFromOriginal && attempts[0]?.category
        ? attempts[0].category
        : switchedFromOriginal
          ? 'cooldown_or_health'
          : null;
      return {
        ...result,
        taskKey,
        usedFallback: switchedFromOriginal,
        fallbackInfo: switchedFromOriginal
          ? {
              usedFallback: true,
              originalProvider: intendedProvider || null,
              originalModel: intendedModel || null,
              activeProvider: result.provider,
              activeModel: result.model,
              reason: skippedPrimaryReason
            }
          : { usedFallback: false },
        candidateRole: cand.role,
        attempts: [...attempts, { provider: cand.provider, model: cand.model, apiMethod: result.apiMethod, ok: true, latencyMs: result.latencyMs }]
      };
    } catch (err) {
      const { classified, safeErrMsg } = classifyAndRecordModelHealth(
        cand.provider,
        cand.model,
        err,
        err?.status,
        err?.rateLimits || err?.headers,
        { apiMethod: cand.apiMethod, taskKey }
      );
      attempts.push({
        provider: cand.provider,
        model: cand.model,
        apiMethod: cand.apiMethod,
        ok: false,
        category: classified.category,
        httpStatus: classified.httpStatus,
        message: safeErrMsg
      });

      if (classified.category === 'auth_error' || classified.category === 'permission_error') {
        brokenAuthProviders.add(cand.provider);
      }
      console.warn(`[aiModelService] ${cand.provider}/${cand.model} (${taskKey}) failed [${classified.category}]: ${safeErrMsg}`);
    }
  }

  const last = attempts[attempts.length - 1] || {};
  const finalStatus = last.httpStatus || 503;
  const finalCat = last.category || 'no_compatible_model';
  const safeUserMessage = normalizeUserFacingAiError({
    errorCategory: finalCat,
    httpStatus: finalStatus,
    attempts
  });
  throw new AiProviderFailureError(
    safeUserMessage,
    {
      code: 'AI_PROVIDER_FAILED',
      errorCategory: finalCat,
      httpStatus: finalStatus >= 400 ? finalStatus : 503,
      retryable: finalCat !== 'auth_error' && finalCat !== 'permission_error',
      attempts,
      modelStatusSummary: getSelectableModelsOverview(loadModelConfig())
    }
  );
}

// ===== MODEL TESTING (Distinguishes Connectivity vs Real Tasks) =====
async function testSingleModel({ provider = 'gemini', model, apiMethod = 'auto', testSuite = 'full' }, actor = null) {
  const cleanModel = String(model || '').replace(/^models\//, '').trim();
  if (!cleanModel) throw new Error('Model ID is required.');
  if (DEPRECATED_MODEL_RE.test(cleanModel)) {
    throw new Error(`Model "${cleanModel}" is deprecated and cannot be used.`);
  }

  const checks = {
    connectivityAndAuth: { ok: false, detail: '', latencyMs: null },
    basicTextGeneration: { ok: false, detail: '', latencyMs: null, sample: null, apiMethod: null },
    structuredJsonOutput: { ok: false, detail: '', latencyMs: null },
    interactionsApiCheck: { ok: false, detail: '', supported: null, latencyMs: null }
  };

  // Check 1: Connectivity + Authentication via model endpoint / metadata
  const startConn = Date.now();
  try {
    if (provider === 'gemini') {
      const apiKey = process.env.GEMINI_API_KEY;
      if (!apiKey) throw Object.assign(new Error('GEMINI_API_KEY missing on server'), { status: 401 });
      const res = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(cleanModel)}`, {
        headers: { 'x-goog-api-key': apiKey, 'User-Agent': 'aistudio-build' }
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw Object.assign(new Error(data?.error?.message || `HTTP ${res.status}`), { status: res.status });
      checks.connectivityAndAuth = {
        ok: true,
        detail: `Model metadata verified (${data.displayName || cleanModel})`,
        latencyMs: Date.now() - startConn
      };
    } else if (provider === 'groq') {
      const apiKey = process.env.GROQ_API_KEY;
      if (!apiKey) throw Object.assign(new Error('GROQ_API_KEY missing on server'), { status: 401 });
      const groqModelPath = cleanModel.split('/').map((seg) => encodeURIComponent(seg)).join('/');
      const res = await fetch(`https://api.groq.com/openai/v1/models/${groqModelPath}`, {
        headers: { Authorization: `Bearer ${apiKey}` }
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw Object.assign(new Error(data?.error?.message || `HTTP ${res.status}`), { status: res.status });
      checks.connectivityAndAuth = {
        ok: true,
        detail: `Groq model verified (${data.id || cleanModel})`,
        latencyMs: Date.now() - startConn
      };
    } else {
      throw new Error(`Unsupported provider: ${provider}`);
    }
  } catch (err) {
    const { classified } = classifyAndRecordModelHealth(
      provider,
      cleanModel,
      err,
      err?.status,
      err?.rateLimits || err?.headers,
      { taskKey: 'model_test' }
    );
    checks.connectivityAndAuth = {
      ok: false,
      detail: classified.userMessage,
      latencyMs: Date.now() - startConn,
      errorCategory: classified.category
    };
    return {
      ok: false,
      provider,
      model: cleanModel,
      overallStatus: classified.healthStatus,
      errorCategory: classified.category,
      checks
    };
  }

  // Check 2: Real Basic Text Generation
  try {
    const textRes = await callSingleAdapter({
      provider,
      model: cleanModel,
      apiMethod: apiMethod === 'interactions' ? 'interactions' : 'generateContent',
      systemInstruction: 'Reply concisely in one short sentence.',
      messages: [{ role: 'user', content: 'Confirm you are operational by replying: "Model check passed."' }],
      temperature: 0.1,
      timeoutMs: 12000,
      recordMetrics: false
    });
    checks.basicTextGeneration = {
      ok: true,
      detail: `Generated ${textRes.usage?.totalTokens || 0} tokens in ${textRes.latencyMs}ms via ${textRes.apiMethod}`,
      latencyMs: textRes.latencyMs,
      apiMethod: textRes.apiMethod,
      usage: textRes.usage,
      sample: textRes.text.slice(0, 120)
    };
  } catch (err) {
    const cls = classifyProviderError(err, err?.status);
    checks.basicTextGeneration = {
      ok: false,
      detail: summarizeSafeProviderError(err, cls),
      errorCategory: cls.category
    };
  }

  // Check 3: Structured JSON Output Check (when testSuite !== 'connectivity')
  if (testSuite !== 'connectivity') {
    try {
      const apiKey = provider === 'gemini' ? process.env.GEMINI_API_KEY : process.env.GROQ_API_KEY;
      let structRes;
      if (provider === 'gemini') {
        const schema = GenAIType
          ? {
              type: GenAIType.OBJECT,
              properties: {
                status: { type: GenAIType.STRING },
                ready: { type: GenAIType.BOOLEAN }
              }
            }
          : null;
        structRes = await invokeGeminiGenerateContent({
          apiKey,
          model: cleanModel,
          systemInstruction: 'Return valid JSON only matching {"status":"ok","ready":true}.',
          messages: [{ role: 'user', content: 'Output JSON status check.' }],
          timeoutMs: 12000,
          jsonSchema: schema
        });
      } else {
        structRes = await invokeGroqChatCompletions({
          apiKey,
          model: cleanModel,
          systemInstruction: 'Return valid JSON only with keys "status" and "ready".',
          messages: [{ role: 'user', content: 'Respond with {"status":"ok","ready":true}' }],
          temperature: 0,
          timeoutMs: 12000,
          jsonObjectMode: true
        });
      }
      const parsed = JSON.parse(structRes.text.replace(/^```json\s*/i, '').replace(/```$/i, '').trim());
      if (typeof parsed !== 'object' || !parsed) throw new Error('Parsed value is not a JSON object');
      checks.structuredJsonOutput = {
        ok: true,
        detail: `Validated structured JSON object in ${structRes.latencyMs}ms`,
        latencyMs: structRes.latencyMs
      };
    } catch (err) {
      const cls = classifyProviderError(err, err?.status);
      checks.structuredJsonOutput = {
        ok: false,
        detail: summarizeSafeProviderError(err, cls),
        errorCategory: cls.category
      };
    }
  }

  // Check 4: Interactions API Support Check (Gemini only)
  if (provider === 'gemini' && testSuite !== 'connectivity') {
    const startInter = Date.now();
    try {
      const apiKey = process.env.GEMINI_API_KEY;
      const interRes = await invokeGeminiInteractions({
        apiKey,
        model: cleanModel,
        systemInstruction: 'Reply concisely.',
        messages: [{ role: 'user', content: 'Say "Interactions OK".' }],
        timeoutMs: 8000
      });
      checks.interactionsApiCheck = {
        ok: true,
        supported: true,
        detail: `Interactions API verified in ${interRes.latencyMs}ms`,
        latencyMs: interRes.latencyMs
      };
    } catch (err) {
      const cls = classifyProviderError(err, err?.status);
      checks.interactionsApiCheck = {
        ok: false,
        supported: false,
        detail: summarizeSafeProviderError(err, cls),
        latencyMs: Date.now() - startInter
      };
    }
  } else {
    checks.interactionsApiCheck = {
      ok: false,
      supported: false,
      detail: 'Interactions API applies to Gemini models only.',
      latencyMs: null
    };
  }

  const allOk = checks.connectivityAndAuth.ok && checks.basicTextGeneration.ok;
  let derivedStatus = MODEL_HEALTH_STATES.AVAILABLE;
  let derivedCooldownUntil = null;
  if (!allOk) {
    const errCat = checks.basicTextGeneration.errorCategory || 'provider_error';
    if (errCat === 'model_not_found') derivedStatus = MODEL_HEALTH_STATES.PERMANENTLY_UNSUPPORTED;
    else if (errCat === 'rate_limit') {
      derivedStatus = MODEL_HEALTH_STATES.TEMPORARILY_UNAVAILABLE;
      derivedCooldownUntil = new Date(Date.now() + parseRetryAfterMs(null, null, 1)).toISOString();
    } else derivedStatus = MODEL_HEALTH_STATES.DEGRADED;
  }
  updateModelTelemetry(provider, cleanModel, {
    status: derivedStatus,
    cooldownUntil: derivedCooldownUntil,
    ...(allOk
      ? {
          lastSuccessAt: new Date().toISOString(),
          lastErrorCategory: null,
          lastErrorMessage: null,
          lastLatencyMs: checks.basicTextGeneration.latencyMs,
          lastApiMethod: checks.basicTextGeneration.apiMethod || 'generateContent'
        }
      : {
          lastFailureAt: new Date().toISOString(),
          lastErrorCategory: checks.basicTextGeneration.errorCategory || 'provider_error',
          lastErrorMessage: checks.basicTextGeneration.detail
        }),
    interactionsCompatible: checks.interactionsApiCheck.supported === true,
    testedCapabilities: {
      connectivity: checks.connectivityAndAuth.ok,
      text: checks.basicTextGeneration.ok,
      structuredOutput: checks.structuredJsonOutput.ok,
      interactionsApi: checks.interactionsApiCheck.ok,
      testedAt: new Date().toISOString()
    }
  });

  if (actor) {
    cmsStore.recordActivity({
      actor,
      action: 'test_model',
      resourceType: 'ai_model_control',
      summary: `Tested AI model ${provider}/${cleanModel}: ${allOk ? 'Available' : derivedStatus} (text=${checks.basicTextGeneration.ok}, json=${checks.structuredJsonOutput.ok}, interactions=${checks.interactionsApiCheck.ok})`
    });
  }

  return {
    ok: allOk,
    provider,
    model: cleanModel,
    overallStatus: derivedStatus,
    checks
  };
}

async function verifyProviderCredentials(actor = null) {
  const status = getProviderCredentialsStatus();
  const report = { gemini: { configured: status.gemini.configured, valid: false, message: '' }, groq: { configured: status.groq.configured, valid: false, message: '' } };

  if (status.gemini.configured) {
    try {
      const raw = await fetchGeminiModelsRaw(process.env.GEMINI_API_KEY);
      report.gemini.valid = true;
      report.gemini.message = `Authenticated cleanly (${raw.length} models listed via official API).`;
    } catch (err) {
      const cls = classifyProviderError(err, err?.status);
      report.gemini.valid = false;
      report.gemini.errorCategory = cls.category;
      report.gemini.message = redactSecretText(cls.userMessage);
    }
  } else {
    report.gemini.message = 'GEMINI_API_KEY is not set in server environment secrets.';
  }

  if (status.groq.configured) {
    try {
      const res = await fetch('https://api.groq.com/openai/v1/models', {
        headers: { Authorization: `Bearer ${process.env.GROQ_API_KEY}` }
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw Object.assign(new Error(data?.error?.message || `HTTP ${res.status}`), { status: res.status });
      report.groq.valid = true;
      report.groq.message = `Authenticated cleanly (${(data.data || []).length} models accessible).`;
    } catch (err) {
      const cls = classifyProviderError(err, err?.status);
      report.groq.valid = false;
      report.groq.errorCategory = cls.category;
      report.groq.message = redactSecretText(cls.userMessage);
    }
  } else {
    report.groq.message = 'GROQ_API_KEY is not set in server environment secrets.';
  }

  if (actor) {
    cmsStore.recordActivity({
      actor,
      action: 'verify_credentials',
      resourceType: 'ai_model_control',
      summary: `Verified AI provider credentials (Gemini=${report.gemini.valid}, Groq=${report.groq.valid})`
    });
  }
  return report;
}

function validateAndSaveModelConfig(patch = {}, actor = null) {
  const previous = loadModelConfig();

  // Check raw incoming fields BEFORE normalizeModelConfig strips deprecated strings
  const rawDefaultModel = typeof patch.defaultModel === 'string' ? patch.defaultModel.replace(/^models\//, '').trim() : '';
  if (rawDefaultModel && DEPRECATED_MODEL_RE.test(rawDefaultModel)) {
    const err = new Error(`Default model rejected: Model "${rawDefaultModel}" is deprecated and unsupported.`);
    err.status = 400;
    throw err;
  }
  const rawFallbackModel = typeof patch.fallbackModel === 'string' ? patch.fallbackModel.replace(/^models\//, '').trim() : '';
  if (rawFallbackModel && DEPRECATED_MODEL_RE.test(rawFallbackModel)) {
    const err = new Error(`Fallback model rejected: Model "${rawFallbackModel}" is deprecated and unsupported.`);
    err.status = 400;
    throw err;
  }
  const rawCrossModel = typeof patch.crossProviderFallbackModel === 'string' ? patch.crossProviderFallbackModel.replace(/^models\//, '').trim() : '';
  if (rawCrossModel && DEPRECATED_MODEL_RE.test(rawCrossModel)) {
    const err = new Error(`Cross-provider fallback rejected: Model "${rawCrossModel}" is deprecated and unsupported.`);
    err.status = 400;
    throw err;
  }
  if (patch.tasks && typeof patch.tasks === 'object') {
    for (const def of TASK_DEFINITIONS) {
      const rawT = patch.tasks[def.key];
      if (!rawT || typeof rawT !== 'object') continue;
      const rawTm = typeof rawT.model === 'string' ? rawT.model.replace(/^models\//, '').trim() : '';
      if (rawTm && DEPRECATED_MODEL_RE.test(rawTm)) {
        const err = new Error(`Task "${def.label}" rejected: Model "${rawTm}" is deprecated and unsupported.`);
        err.status = 400;
        throw err;
      }
      const rawTfm = typeof rawT.fallbackModel === 'string' ? rawT.fallbackModel.replace(/^models\//, '').trim() : '';
      if (rawTfm && DEPRECATED_MODEL_RE.test(rawTfm)) {
        const err = new Error(`Fallback for "${def.label}" rejected: Model "${rawTfm}" is deprecated and unsupported.`);
        err.status = 400;
        throw err;
      }
    }
  }

  const next = normalizeModelConfig({
    ...previous,
    ...patch,
    tasks: {
      ...(previous.tasks || {}),
      ...(patch.tasks || {})
    },
    budgetThresholds: {
      ...(previous.budgetThresholds || {}),
      ...(patch.budgetThresholds || {})
    },
    discovery: previous.discovery,
    modelHealth: previous.modelHealth
  });

  // Strict validation before saving: reject invalid/incompatible models & preserve previous config
  if (next.defaultModel) {
    const compat = isModelCompatibleWithTask(next, next.defaultProvider, next.defaultModel, 'casual_chat');
    if (!compat.ok) {
      const err = new Error(`Default model rejected: ${compat.reason}`);
      err.status = 400;
      throw err;
    }
  }
  if (next.defaultApiMethod === 'interactions' && next.defaultProvider !== 'gemini') {
    const err = new Error('The Interactions API method is only supported on Gemini models.');
    err.status = 400;
    throw err;
  }
  if (next.fallbackModel) {
    const fbCompat = isModelCompatibleWithTask(next, next.fallbackProvider || next.defaultProvider, next.fallbackModel, 'casual_chat');
    if (!fbCompat.ok) {
      const err = new Error(`Fallback model rejected: ${fbCompat.reason}`);
      err.status = 400;
      throw err;
    }
  }

  for (const def of TASK_DEFINITIONS) {
    const t = next.tasks[def.key];
    if (!t || t.useDefault) continue;
    const prov = t.provider || next.defaultProvider;
    const compat = isModelCompatibleWithTask(next, prov, t.model, def.key);
    if (!compat.ok) {
      const err = new Error(`Task "${def.label}" rejected: ${compat.reason}`);
      err.status = 400;
      throw err;
    }
    if (t.apiMethod === 'interactions' && prov !== 'gemini') {
      const err = new Error(`Task "${def.label}" cannot use Interactions API with provider "${prov}".`);
      err.status = 400;
      throw err;
    }
    if (t.fallbackModel) {
      const fbProv = t.fallbackProvider || prov;
      const fbCompat = isModelCompatibleWithTask(next, fbProv, t.fallbackModel, def.key);
      if (!fbCompat.ok) {
        const err = new Error(`Fallback for "${def.label}" rejected: ${fbCompat.reason}`);
        err.status = 400;
        throw err;
      }
    }
  }

  next.version = (previous.version || 1) + 1;
  next.updatedAt = new Date().toISOString();
  next.updatedBy = actor?.email || 'admin';

  const saved = saveModelConfig(next);
  scheduleEmitModelsUpdated('config_updated', saved);
  if (actor) {
    cmsStore.recordActivity({
      actor,
      action: 'update_model_config',
      resourceType: 'ai_model_control',
      summary: `Updated AI Model Control configuration v${saved.version} (Default: ${saved.defaultProvider}/${saved.defaultModel}, Method: ${saved.defaultApiMethod})`
    });
  }
  return saved;
}

function getSelectableModelsOverview(cfgInput = null) {
  const cfg = cfgInput || loadModelConfig();
  const out = [];
  const seen = new Set();
  for (const prov of ['gemini', 'groq']) {
    const models = (cfg.discovery?.[prov]?.models || []).filter((m) => m.usableForCopilot && !m.isDeprecated && !DEPRECATED_MODEL_RE.test(m.id));
    for (const m of models) {
      const eff = getEffectiveModelHealth(cfg, prov, m.id);
      if (eff.status === MODEL_HEALTH_STATES.PERMANENTLY_UNSUPPORTED) continue;
      const k = `${prov}:${m.id}`;
      if (seen.has(k)) continue;
      seen.add(k);
      out.push({
        provider: prov,
        id: m.id,
        displayName: m.displayName || m.id,
        capabilities: m.capabilities || { text: true },
        apiMethodsSupported: m.apiMethodsSupported || [],
        status: eff.status,
        inCooldown: Boolean(eff.inCooldown),
        cooldownRemainingSec: eff.cooldownRemainingSec || 0,
        lastLatencyMs: eff.lastLatencyMs || null
      });
    }
  }
  if (!out.length && cfg.defaultModel && !DEPRECATED_MODEL_RE.test(cfg.defaultModel)) {
    const eff = getEffectiveModelHealth(cfg, cfg.defaultProvider, cfg.defaultModel);
    if (eff.status !== MODEL_HEALTH_STATES.PERMANENTLY_UNSUPPORTED) {
      out.push({
        provider: cfg.defaultProvider,
        id: cfg.defaultModel,
        displayName: cfg.defaultModel,
        capabilities: { text: true, reasoning: true, structuredOutput: true },
        apiMethodsSupported: [],
        status: eff.status,
        inCooldown: Boolean(eff.inCooldown),
        cooldownRemainingSec: eff.cooldownRemainingSec || 0,
        lastLatencyMs: eff.lastLatencyMs || null
      });
    }
  }
  return out;
}

async function getControlCentreOverview() {
  const cfg = await ensureDiscoveredIfEmpty();
  const usage = typeof loadUsage === 'function' ? loadUsage() : {};
  const credentials = getProviderCredentialsStatus();

  const dailyReq = Number(usage?.daily?.textRequests || 0);
  const monthlyReq = Number(usage?.monthly?.textRequests || usage?.totals?.textRequests || 0);
  const dailyTokens = Number(usage?.daily?.totalTokens || 0);
  const warnings = [];
  if (dailyReq >= cfg.budgetThresholds.dailyRequestsWarn * 0.8) {
    warnings.push(`Daily requests (${dailyReq}) are at or above 80% of warning threshold (${cfg.budgetThresholds.dailyRequestsWarn}).`);
  }
  if (monthlyReq >= cfg.budgetThresholds.monthlyRequestsWarn * 0.8) {
    warnings.push(`Monthly requests (${monthlyReq}) are at or above 80% of warning threshold (${cfg.budgetThresholds.monthlyRequestsWarn}).`);
  }
  if (dailyTokens >= cfg.budgetThresholds.dailyTokensWarn * 0.8) {
    warnings.push(`Daily tokens (${dailyTokens.toLocaleString()}) are at or above 80% of warning threshold (${cfg.budgetThresholds.dailyTokensWarn.toLocaleString()}).`);
  }

  return {
    credentials,
    tasks: TASK_DEFINITIONS,
    supportedApiMethods: SUPPORTED_API_METHODS,
    config: cfg,
    selectableModels: getSelectableModelsOverview(cfg),
    usage: {
      ...usage,
      costDisclosure:
        'Token counts, request counts, latency, and Groq rate-limit headers reflect actual provider API responses. Direct billing/cost totals are not exposed by the Gemini/Groq inference APIs; view invoice billing in Google AI Studio or Groq Console.',
      warnings
    }
  };
}

module.exports = {
  TASK_DEFINITIONS,
  SUPPORTED_API_METHODS,
  MODEL_HEALTH_STATES,
  USER_ERROR_MESSAGES,
  DEPRECATIONS_BLOCKED_RE: DEPRECATED_MODEL_RE,
  setIo,
  scheduleEmitModelsUpdated,
  reconcileExpiredCooldowns,
  isGemini4TextModel,
  loadModelConfig,
  saveModelConfig,
  validateAndSaveModelConfig,
  discoverProviderModels,
  testSingleModel,
  verifyProviderCredentials,
  executeTaskGeneration,
  callSingleAdapter,
  getPublicAiCandidateChain,
  resolveCandidateChain,
  updateModelTelemetry,
  classifyAndRecordModelHealth,
  getEffectiveModelHealth,
  getSelectableModelsOverview,
  normalizeUserFacingAiError,
  getControlCentreOverview,
  getProviderCredentialsStatus,
  classifyProviderError,
  redactSecretText,
  isModelCompatibleWithTask,
  AiProviderFailureError
};
