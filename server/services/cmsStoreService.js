const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const {
  DEFAULT_MAINTENANCE_SETTINGS,
  parseBooleanFlag,
  computeScheduledReturnTimestamp,
  normalizeMaintenanceSettings,
  getPublicMaintenanceView
} = require('../utils/maintenanceUtils');
const blogContentService = require('./blogContentService');

function parseOptionalBoolean(val) {
  if (typeof val === 'boolean') return val;
  if (typeof val === 'number') return val !== 0;
  if (typeof val === 'string') {
    const clean = val.trim().toLowerCase();
    if (clean === 'true' || clean === '1' || clean === 'yes' || clean === 'on') return true;
    if (clean === 'false' || clean === '0' || clean === 'no' || clean === 'off') return false;
  }
  return undefined;
}

const DATA_DIR = path.resolve(__dirname, '../../data');
const CMS_FILE = path.join(DATA_DIR, 'cms-data.json');
const UPLOADS_ROOT = path.resolve(__dirname, '../../uploads');

function ensureDir(dir) {
  if (!fs.existsSync(dir)) {
    fs.mkdirSync(dir, { recursive: true });
  }
}

function slugify(str) {
  return String(str || '')
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 90) || ('item-' + Date.now());
}

function strictSlugify(str) {
  return String(str || '')
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 90);
}

function estimateReadTime(text) {
  const words = String(text || '')
    .replace(/<[^>]+>/g, ' ')
    .trim()
    .split(/\s+/)
    .filter(Boolean).length;
  return Math.max(1, Math.ceil(words / 200));
}

function sha256(val) {
  return crypto.createHash('sha256').update(String(val || '')).digest('hex');
}

function sanitizeUrl(url, allowRelative = true) {
  const s = String(url || '').trim();
  if (!s || s === '#') return s === '#' ? '#' : '';
  if (allowRelative && (s.startsWith('/') || s.startsWith('./'))) return s;
  if (/^https?:\/\//i.test(s)) return s;
  return '';
}

function validateOptionalUrl(raw, label, allowRelative = true, allowHash = false) {
  if (raw === undefined || raw === null) return '';
  const s = String(raw).trim();
  if (!s) return '';
  if (s === '#') return allowHash ? '#' : '';
  const cleaned = sanitizeUrl(s, allowRelative);
  if (!cleaned) {
    const err = new Error(`${label} must start with https://, http://${allowRelative ? ', or /' : ''}.`);
    err.status = 400;
    throw err;
  }
  return cleaned;
}

function validateOptionalEmail(raw, label) {
  if (raw === undefined || raw === null) return '';
  const s = String(raw).trim();
  if (!s) return '';
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(s)) {
    const err = new Error(`${label} must be a valid email address.`);
    err.status = 400;
    throw err;
  }
  return s;
}

function sanitizeHex(val, fallback = '') {
  const raw = String(val || '').trim();
  if (!raw) return fallback;
  const full = raw.match(/^#([0-9a-fA-F]{6})$/);
  if (full) return '#' + full[1].toUpperCase();
  const short = raw.match(/^#([0-9a-fA-F]{3})$/);
  if (short) {
    const c = short[1].toUpperCase();
    return '#' + c[0] + c[0] + c[1] + c[1] + c[2] + c[2];
  }
  return fallback;
}

function adjustHex(hex, amount = 0) {
  const clean = sanitizeHex(hex, '');
  if (!clean) return '#FF6B00';
  const num = parseInt(clean.slice(1), 16);
  const clamp = (n) => Math.max(0, Math.min(255, Math.round(n)));
  const r = clamp(((num >> 16) & 255) + amount);
  const g = clamp(((num >> 8) & 255) + amount);
  const b = clamp((num & 255) + amount);
  return '#' + [r, g, b].map((v) => v.toString(16).padStart(2, '0')).join('').toUpperCase();
}

function hexToRgba(hex, alpha = 0.14) {
  const clean = sanitizeHex(hex, '#FF6B00');
  const num = parseInt(clean.slice(1), 16);
  const r = (num >> 16) & 255;
  const g = (num >> 8) & 255;
  const b = num & 255;
  return `rgba(${r}, ${g}, ${b}, ${alpha})`;
}

const BUILTIN_THEME_PRESETS = [
  {
    _id: 'thm_orange',
    slug: 'orange',
    name: 'Solar Flare',
    description: 'Signature GEEOOH high-contrast orange accent',
    primary: '#FF6B00',
    secondary: '#FF8C42',
    hover: '#E65100'
  },
  {
    _id: 'thm_blue',
    slug: 'blue',
    name: 'Electric Cobalt',
    description: 'Precision engineering cobalt blue palette',
    primary: '#3B82F6',
    secondary: '#60A5FA',
    hover: '#2563EB'
  },
  {
    _id: 'thm_purple',
    slug: 'purple',
    name: 'Violet Nebula',
    description: 'Deep studio violet accent & gradient',
    primary: '#8B5CF6',
    secondary: '#A78BFA',
    hover: '#7C3AED'
  },
  {
    _id: 'thm_emerald',
    slug: 'emerald',
    name: 'Jade Signal',
    description: 'Vibrant emerald telemetry green',
    primary: '#10B981',
    secondary: '#34D399',
    hover: '#059669'
  },
  {
    _id: 'thm_rose',
    slug: 'rose',
    name: 'Crimson Pulse',
    description: 'Warm coral-rose editorial accent',
    primary: '#F43F5E',
    secondary: '#FB7185',
    hover: '#E11D48'
  },
  {
    _id: 'thm_cyan',
    slug: 'cyan',
    name: 'Cyber Cyan',
    description: 'Crisp terminal cyan highlight',
    primary: '#06B6D4',
    secondary: '#22D3EE',
    hover: '#0891B2'
  }
];

function buildThemeTokens(rawTokens = {}, fallbackPreset = BUILTIN_THEME_PRESETS[0]) {
  const primary = sanitizeHex(rawTokens.primary, fallbackPreset.primary || '#FF6B00');
  const secondary = sanitizeHex(rawTokens.secondary, adjustHex(primary, 32));
  const hover = sanitizeHex(rawTokens.hover, adjustHex(primary, -26));
  const soft = hexToRgba(primary, 0.14);
  const border = hexToRgba(primary, 0.34);
  const darkBg = sanitizeHex(rawTokens.darkBg, '');
  const darkSurface = sanitizeHex(rawTokens.darkSurface, '');
  const lightBg = sanitizeHex(rawTokens.lightBg, '');
  const lightSurface = sanitizeHex(rawTokens.lightSurface, '');
  return { primary, secondary, hover, soft, border, darkBg, darkSurface, lightBg, lightSurface };
}

function buildSeedThemes(defaultSlug = 'orange', now = new Date().toISOString()) {
  const normDefault = defaultSlug === 'green' ? 'emerald' : defaultSlug;
  return BUILTIN_THEME_PRESETS.map((p) => ({
    _id: p._id,
    slug: p.slug,
    name: p.name,
    description: p.description,
    isBuiltIn: true,
    isActive: true,
    isDefault: p.slug === normDefault,
    tokens: buildThemeTokens(p, p),
    createdAt: now,
    updatedAt: now
  }));
}

function resolveEffectiveThemeSelection(themesList, preferredSlug = '') {
  const list = Array.isArray(themesList) ? themesList.filter(Boolean) : [];
  if (!list.length) return null;
  const cleanPreferred = preferredSlug === 'green'
    ? 'emerald'
    : String(preferredSlug || '').trim().toLowerCase();
  if (cleanPreferred) {
    const preferred = list.find((t) => t.slug === cleanPreferred && t.isActive !== false);
    if (preferred) return preferred;
  }
  const activeDefault = list.find((t) => t.isDefault && t.isActive !== false);
  if (activeDefault) return activeDefault;
  const firstActive = list.find((t) => t.isActive !== false);
  if (firstActive) return firstActive;
  return list.find((t) => t.isDefault) || list[0] || null;
}

function normalizeThemesList(rawThemes, defaultSlug = '') {
  const now = new Date().toISOString();
  const normDefault = defaultSlug === 'green' ? 'emerald' : String(defaultSlug || '').trim().toLowerCase();
  const list = Array.isArray(rawThemes) ? rawThemes : [];
  const bySlug = new Map();

  for (const preset of BUILTIN_THEME_PRESETS) {
    const existing = list.find((t) => t && (t.slug === preset.slug || t._id === preset._id));
    bySlug.set(preset.slug, {
      _id: existing?._id || preset._id,
      slug: preset.slug,
      name: String(existing?.name || preset.name).trim().slice(0, 60) || preset.name,
      description: String(existing?.description ?? preset.description).trim().slice(0, 180),
      isBuiltIn: true,
      isActive: existing ? existing.isActive !== false : true,
      isDefault: Boolean(existing?.isDefault),
      tokens: buildThemeTokens(existing?.tokens || preset, preset),
      createdAt: existing?.createdAt || now,
      updatedAt: existing?.updatedAt || now
    });
  }

  for (const item of list) {
    if (!item || !item.slug) continue;
    const cleanSlug = slugify(item.slug);
    if (bySlug.has(cleanSlug)) continue;
    const tokens = buildThemeTokens(item.tokens || item, BUILTIN_THEME_PRESETS[0]);
    bySlug.set(cleanSlug, {
      _id: String(item._id || ('thm_' + cleanSlug)),
      slug: cleanSlug,
      name: String(item.name || cleanSlug).trim().slice(0, 60) || cleanSlug,
      description: String(item.description || '').trim().slice(0, 180),
      isBuiltIn: Boolean(item.isBuiltIn),
      isActive: item.isActive !== false,
      isDefault: Boolean(item.isDefault),
      tokens,
      createdAt: item.createdAt || now,
      updatedAt: item.updatedAt || now
    });
  }

  const normalized = Array.from(bySlug.values());
  const defaultItem = resolveEffectiveThemeSelection(normalized, normDefault);
  normalized.forEach((t) => { t.isDefault = false; });
  if (defaultItem) {
    defaultItem.isDefault = true;
    defaultItem.isActive = true;
  }
  return normalized;
}

const EMAIL_ONLY_LOGO_ASSETS = [
  'logo-mono-dark.png',
  'logo-mono-light.png',
  'symbol-mono-dark.png',
  'symbol-mono-light.png'
];

const DEFAULT_EMAIL_BRANDING = {
  polarity: 'dark',
  themePolarity: 'dark',
  accentColor: 'inherit',
  logoAsset: 'logo-mono-dark.png',
  showLogo: true,
  showWordmark: true,
  senderName: 'GEEOOH · Ganiyu Usman',
  tagline: 'Fullstack Software Engineering & Real-Time Systems',
  headerTagline: 'Fullstack Software Engineering & Real-Time Systems',
  supportEmail: 'ganiyuusman43@gmail.com',
  supportNote: 'Need help or want to reply directly? Reach out anytime.',
  footerText: 'Built by Ganiyu Usman (GEEOOH) · Lagos, Nigeria'
};

function normalizeEmailBranding(raw = {}, current = DEFAULT_EMAIL_BRANDING) {
  const base = { ...DEFAULT_EMAIL_BRANDING, ...(current && typeof current === 'object' ? current : {}) };
  const src = raw && typeof raw === 'object' ? raw : {};
  const rawPolarity = src.polarity ?? src.themePolarity;
  const basePolarity = base.polarity ?? base.themePolarity;
  let polarity = ['dark', 'light', 'auto'].includes(rawPolarity)
    ? rawPolarity
    : (['dark', 'light', 'auto'].includes(basePolarity) ? basePolarity : 'dark');
  const rawAccent = typeof src.accentColor === 'string' ? src.accentColor.trim().toLowerCase() : base.accentColor;
  const accentColor = rawAccent === 'green' ? 'emerald' : (rawAccent || 'inherit').slice(0, 60);
  const showLogo = typeof src.showLogo === 'boolean' ? src.showLogo : Boolean(base.showLogo);
  let showWordmark = typeof src.showWordmark === 'boolean' ? src.showWordmark : Boolean(base.showWordmark);

  const requestedAsset = typeof src.logoAsset === 'string' ? src.logoAsset.trim() : '';
  if (EMAIL_ONLY_LOGO_ASSETS.includes(requestedAsset)) {
    if (typeof src.showWordmark !== 'boolean') {
      showWordmark = !requestedAsset.startsWith('symbol-mono-');
    }
    if (rawPolarity === undefined) {
      polarity = requestedAsset.endsWith('-light.png') ? 'light' : 'dark';
    }
  }
  const effectiveAssetPolarity = polarity === 'light' ? 'light' : 'dark';
  const logoAsset = showWordmark
    ? `logo-mono-${effectiveAssetPolarity}.png`
    : `symbol-mono-${effectiveAssetPolarity}.png`;

  const senderName = typeof src.senderName === 'string'
    ? (src.senderName.trim().slice(0, 80) || DEFAULT_EMAIL_BRANDING.senderName)
    : base.senderName;
  const rawTagline = typeof src.tagline === 'string'
    ? src.tagline
    : (typeof src.headerTagline === 'string' ? src.headerTagline : null);
  const tagline = rawTagline !== null
    ? rawTagline.trim().slice(0, 140)
    : String(base.tagline ?? base.headerTagline ?? DEFAULT_EMAIL_BRANDING.tagline);
  const rawSupportEmail = typeof src.supportEmail === 'string' ? src.supportEmail.trim().slice(0, 150) : base.supportEmail;
  const supportEmail = /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(rawSupportEmail) ? rawSupportEmail : base.supportEmail;
  const supportNote = typeof src.supportNote === 'string' ? src.supportNote.trim().slice(0, 240) : base.supportNote;
  const footerText = typeof src.footerText === 'string'
    ? (src.footerText.trim().slice(0, 200) || DEFAULT_EMAIL_BRANDING.footerText)
    : base.footerText;
  return {
    polarity,
    themePolarity: polarity,
    accentColor,
    logoAsset,
    showLogo,
    showWordmark,
    senderName,
    tagline,
    headerTagline: tagline,
    supportEmail,
    supportNote,
    footerText
  };
}

function normalizeEmailListField(list) {
  if (!Array.isArray(list)) return [];
  return Array.from(new Set(list.map((e) => String(e || '').trim().toLowerCase()).filter((e) => e && e.includes('@'))));
}

function normalizePairListField(list) {
  if (!Array.isArray(list)) return [];
  const out = new Set();
  for (const item of list) {
    let a = '';
    let b = '';
    if (typeof item === 'string' && item.includes('|')) {
      const parts = item.split('|');
      a = parts[0];
      b = parts[1];
    } else if (Array.isArray(item) && item.length >= 2) {
      a = item[0];
      b = item[1];
    } else if (item && typeof item === 'object' && ((item.a && item.b) || (item.userA && item.userB))) {
      a = item.a || item.userA;
      b = item.b || item.userB;
    }
    const cleanA = String(a || '').trim().toLowerCase();
    const cleanB = String(b || '').trim().toLowerCase();
    if (cleanA && cleanB && cleanA !== cleanB) {
      out.add([cleanA, cleanB].sort().join('|'));
    }
  }
  return Array.from(out);
}

const DEFAULT_VISITOR_ACCESS_POLICY = {
  assignedOnlyForNonOwners: true,
  editorCanViewUnassigned: false,
  viewerCanViewVisitor: false,
  sharedInboxEmails: [],
  takeoverRoles: ['owner', 'admin', 'editor'],
  takeoverAllowedEmails: [],
  nonOwnerCanReassign: false,
  updatedAt: null,
  updatedBy: null
};

function normalizeVisitorAccessPolicy(raw = {}, current = DEFAULT_VISITOR_ACCESS_POLICY) {
  const base = { ...DEFAULT_VISITOR_ACCESS_POLICY, ...(current && typeof current === 'object' ? current : {}) };
  const src = raw && typeof raw === 'object' ? raw : {};
  const assignedFlag = parseOptionalBoolean(src.assignedOnlyForNonOwners);
  const editorFlag = parseOptionalBoolean(src.editorCanViewUnassigned);
  const viewerFlag = parseOptionalBoolean(src.viewerCanViewVisitor);
  const reassignFlag = parseOptionalBoolean(src.nonOwnerCanReassign);

  let takeoverRoles = Array.isArray(src.takeoverRoles)
    ? Array.from(new Set(src.takeoverRoles.map((r) => String(r || '').trim().toLowerCase()).filter((r) => ['owner', 'admin', 'editor'].includes(r))))
    : (Array.isArray(base.takeoverRoles) ? base.takeoverRoles.slice() : ['owner', 'admin', 'editor']);
  if (!takeoverRoles.includes('owner')) takeoverRoles.unshift('owner');

  return {
    assignedOnlyForNonOwners: assignedFlag !== undefined ? assignedFlag : Boolean(base.assignedOnlyForNonOwners),
    editorCanViewUnassigned: editorFlag !== undefined ? editorFlag : Boolean(base.editorCanViewUnassigned),
    viewerCanViewVisitor: viewerFlag !== undefined ? viewerFlag : Boolean(base.viewerCanViewVisitor),
    sharedInboxEmails: src.sharedInboxEmails !== undefined ? normalizeEmailListField(src.sharedInboxEmails) : normalizeEmailListField(base.sharedInboxEmails),
    takeoverRoles,
    takeoverAllowedEmails: src.takeoverAllowedEmails !== undefined ? normalizeEmailListField(src.takeoverAllowedEmails) : normalizeEmailListField(base.takeoverAllowedEmails),
    nonOwnerCanReassign: reassignFlag !== undefined ? reassignFlag : Boolean(base.nonOwnerCanReassign),
    updatedAt: src.updatedAt || base.updatedAt || null,
    updatedBy: src.updatedBy || base.updatedBy || null
  };
}

const DEFAULT_TEAM_COMMUNICATION = {
  sharedTeamCommunicationEnabled: false,
  directoryVisibility: false,
  allowDirectMessages: false,
  allowEditorToEditor: false,
  viewerMessagingMode: 'disabled',
  allowGroupCreation: false,
  sharedChannelAccessMode: 'designated',
  sharedChannelAllowedEmails: [],
  channelParticipantsById: {},
  authorizedPairs: [],
  updatedAt: null,
  updatedBy: null
};

function normalizeTeamCommunication(raw = {}, current = DEFAULT_TEAM_COMMUNICATION) {
  const base = { ...DEFAULT_TEAM_COMMUNICATION, ...(current && typeof current === 'object' ? current : {}) };
  const src = raw && typeof raw === 'object' ? raw : {};
  const parsedFlag = parseOptionalBoolean(src.sharedTeamCommunicationEnabled);
  const dirFlag = parseOptionalBoolean(src.directoryVisibility);
  const dmFlag = parseOptionalBoolean(src.allowDirectMessages);
  const e2eFlag = parseOptionalBoolean(src.allowEditorToEditor);
  const groupFlag = parseOptionalBoolean(src.allowGroupCreation);
  const viewerModeRaw = String(src.viewerMessagingMode ?? base.viewerMessagingMode ?? 'disabled').trim().toLowerCase();
  const viewerMessagingMode = ['disabled', 'reply_only', 'full'].includes(viewerModeRaw) ? viewerModeRaw : 'disabled';
  const sharedModeRaw = String(src.sharedChannelAccessMode ?? base.sharedChannelAccessMode ?? 'designated').trim().toLowerCase();
  const sharedChannelAccessMode = ['all', 'designated'].includes(sharedModeRaw) ? sharedModeRaw : 'designated';

  const rawChanMap = src.channelParticipantsById !== undefined ? src.channelParticipantsById : base.channelParticipantsById;
  const channelParticipantsById = {};
  if (rawChanMap && typeof rawChanMap === 'object') {
    for (const [cid, list] of Object.entries(rawChanMap)) {
      const cleanCid = String(cid || '').trim();
      if (cleanCid) channelParticipantsById[cleanCid] = normalizeEmailListField(list);
    }
  }

  return {
    sharedTeamCommunicationEnabled: parsedFlag !== undefined ? parsedFlag : Boolean(base.sharedTeamCommunicationEnabled),
    directoryVisibility: dirFlag !== undefined ? dirFlag : Boolean(base.directoryVisibility),
    allowDirectMessages: dmFlag !== undefined ? dmFlag : Boolean(base.allowDirectMessages),
    allowEditorToEditor: e2eFlag !== undefined ? e2eFlag : Boolean(base.allowEditorToEditor),
    viewerMessagingMode,
    allowGroupCreation: groupFlag !== undefined ? groupFlag : Boolean(base.allowGroupCreation),
    sharedChannelAccessMode,
    sharedChannelAllowedEmails: src.sharedChannelAllowedEmails !== undefined ? normalizeEmailListField(src.sharedChannelAllowedEmails) : normalizeEmailListField(base.sharedChannelAllowedEmails),
    channelParticipantsById,
    authorizedPairs: src.authorizedPairs !== undefined ? normalizePairListField(src.authorizedPairs) : normalizePairListField(base.authorizedPairs),
    updatedAt: src.updatedAt || base.updatedAt || null,
    updatedBy: src.updatedBy || base.updatedBy || null
  };
}

function createInitialSeedData() {
  const now = new Date().toISOString();
  return {
    projects: [
      {
        _id: 'p1',
        title: 'Institutional Crypto & Stock Analytics Engine',
        slug: 'fintech-analytics-engine',
        category: 'fullstack',
        description:
          'Ultra-low-latency financial dashboard with streaming order book, real-time depth charts, and automated portfolio rebalancing.',
        longDescription: '',
        purpose: '',
        inspiration: '',
        personalNote: '',
        technologies: ['React 19', 'TypeScript', 'Node.js', 'Socket.IO', 'Tailwind CSS'],
        features: [],
        challenges: [],
        images: [],
        stats: { stars: 142, forks: 28, views: 0 },
        links: { live: '#', github: 'https://github.com/geeooh25' },
        timeline: '',
        role: '',
        duration: '',
        status: 'published',
        featured: true,
        order: 0,
        createdAt: now,
        updatedAt: now
      },
      {
        _id: 'p2',
        title: 'Collaborative Real-time Canvas & Whiteboard',
        slug: 'collab-canvas-whiteboard',
        category: 'frontend',
        description:
          'Multi-user infinite vector workspace with CRDT-based shape syncing, peer cursor tracking, and instant export.',
        longDescription: '',
        purpose: '',
        inspiration: '',
        personalNote: '',
        technologies: ['TypeScript', 'Konva', 'WebSockets', 'Tailwind CSS'],
        features: [],
        challenges: [],
        images: [],
        stats: { stars: 98, forks: 19, views: 0 },
        links: { live: '#', github: 'https://github.com/geeooh25' },
        timeline: '',
        role: '',
        duration: '',
        status: 'published',
        featured: true,
        order: 1,
        createdAt: now,
        updatedAt: now
      },
      {
        _id: 'p3',
        title: 'AI Code Intelligence & Telemetry Platform',
        slug: 'ai-telemetry-platform',
        category: 'backend',
        description:
          'Distributed event processing system analyzing AST telemetry, crash logs, and developer productivity metrics.',
        longDescription: '',
        purpose: '',
        inspiration: '',
        personalNote: '',
        technologies: ['Node.js', 'Express', 'PostgreSQL', 'Docker'],
        features: [],
        challenges: [],
        images: [],
        stats: { stars: 215, forks: 44, views: 0 },
        links: { live: '#', github: 'https://github.com/geeooh25' },
        timeline: '',
        role: '',
        duration: '',
        status: 'published',
        featured: false,
        order: 2,
        createdAt: now,
        updatedAt: now
      }
    ],
    blogs: [
      {
        _id: 'blog_realtime_handover',
        title: 'Designing Privacy-First AI to Human Chat Handover',
        slug: 'privacy-first-ai-human-handover',
        excerpt:
          'How I structured visitor consent, selective transcript sharing, and multi-channel WebSocket sync so visitors stay in control before speaking with a real human.',
        content: `## Why Consent Matters in Portfolio Chat\n\nMost portfolio widgets treat AI conversations as automatically owned by the site operator. In **GEEOOH**, I wanted visitors to explore freely in private first—and only share conversation history when *they* explicitly ask for human follow-up.\n\n## Three-Tier Context Architecture\n\n1. **Private AI Mode**: Visitor sessions remain isolated from the owner inbox until a handover request is submitted.\n2. **Consent Checkpoint**: Visitors choose between sharing full history, selecting specific messages or a custom summary, or sending a notification-only ping.\n3. **Live Two-Way Sync**: Once approved, Socket.IO joins both the visitor thread and admin console in real time, with optional Telegram and WhatsApp bridge alerts.\n\n> Software feels trustworthy when the interface respects the person using it before they even have to ask.`,
        category: 'architecture',
        tags: ['Socket.IO', 'Privacy', 'Node.js', 'Real-Time'],
        coverImage: '/og-image/blog/privacy-first-ai-human-handover.svg',
        readTime: 3,
        author: {
          name: 'Ganiyu Usman (GEEOOH)',
          avatar: '/assets/images/ganiyu usman.png',
          bio: 'Full-Stack Software Engineer building scalable web applications and real-time systems in Lagos, Nigeria.'
        },
        status: 'published',
        featured: true,
        views: 24,
        likes: 4,
        comments: [],
        publishedAt: now,
        createdAt: now,
        updatedAt: now
      },
      {
        _id: 'blog_details_feel',
        title: 'Why the 200ms Details Shape How Software Feels',
        slug: 'why-200ms-details-shape-software',
        excerpt:
          'Notes on debugging root causes instead of guessing, tightening theme consistency, and caring about the tiny interaction edges users feel.',
        content: `## Planning Before Code\n\nEvery solid system starts with clear thinking before opening an editor. When debugging fails or an interface feels stiff, guessing patches around symptoms only compounds technical debt.\n\n## Root-Cause Inspection\n\n- Trace the actual data flow between client and API.\n- Eliminate mismatched CSS tokens so dark, light, and accent themes never clash.\n- Validate inputs honestly on both ends and give clear, helpful feedback rather than blaming the user.\n\nGood engineering shows up in how effortlessly a visitor moves from landing on a page to getting an answer.`,
        category: 'engineering',
        tags: ['Frontend', 'UI/UX', 'Debugging', 'Architecture'],
        coverImage: '/og-image/blog/why-200ms-details-shape-software.svg',
        readTime: 2,
        author: {
          name: 'Ganiyu Usman (GEEOOH)',
          avatar: '/assets/images/ganiyu usman.png',
          bio: 'Full-Stack Software Engineer building scalable web applications and real-time systems in Lagos, Nigeria.'
        },
        status: 'published',
        featured: false,
        views: 15,
        likes: 2,
        comments: [],
        publishedAt: now,
        createdAt: now,
        updatedAt: now
      }
    ],
    blogLikes: {},
    newsletterSubscribers: [],
    newsletterCampaigns: [],
    skills: [
      { _id: 'sk1', name: 'React / Next.js', level: 95, category: 'frontend', icon: 'code', order: 0, visible: true },
      { _id: 'sk2', name: 'TypeScript', level: 92, category: 'frontend', icon: 'terminal', order: 1, visible: true },
      { _id: 'sk3', name: 'Tailwind CSS', level: 96, category: 'frontend', icon: 'palette', order: 2, visible: true },
      { _id: 'sk4', name: 'Node.js & Express', level: 90, category: 'backend', icon: 'dns', order: 3, visible: true },
      { _id: 'sk5', name: 'Socket.IO / WebSockets', level: 94, category: 'backend', icon: 'hub', order: 4, visible: true },
      { _id: 'sk6', name: 'PostgreSQL / SQL', level: 85, category: 'database', icon: 'database', order: 5, visible: true },
      { _id: 'sk7', name: 'REST & GraphQL APIs', level: 88, category: 'backend', icon: 'api', order: 6, visible: true },
      { _id: 'sk8', name: 'System Architecture', level: 86, category: 'tools', icon: 'schema', order: 7, visible: true },
      { _id: 'sk9', name: 'Docker & CI/CD', level: 80, category: 'tools', icon: 'deployed_code', order: 8, visible: true }
    ],
    experiences: [
      {
        _id: 'exp1',
        type: 'work',
        title: 'Lead Full-Stack Engineer',
        organization: 'Apex Digital Labs',
        location: 'Lagos, Nigeria',
        startDate: '2023-01-15',
        endDate: '',
        current: true,
        description:
          'Architecting high-scale web platforms, real-time messaging subsystems, and design systems for enterprise clients.',
        skills: ['React', 'Node.js', 'Socket.IO', 'TypeScript', 'System Architecture'],
        achievements: [
          'Engineered real-time notification engine processing 50k+ events/sec with zero packet loss.',
          'Reduced web app interaction latency by 45% through predictive state updates.'
        ],
        color: '',
        order: 0,
        visible: true
      },
      {
        _id: 'exp2',
        type: 'work',
        title: 'Senior Frontend Developer',
        organization: 'Nova Cloud Systems',
        location: 'Remote',
        startDate: '2021-06-01',
        endDate: '2022-12-30',
        current: false,
        description:
          'Developed responsive client dashboards, interactive data visualizers, and offline PWA workflows.',
        skills: ['TypeScript', 'React', 'Tailwind CSS', 'WebSockets'],
        achievements: [
          'Led migration of monolithic frontend to modular micro-frontends with zero downtime.'
        ],
        color: '',
        order: 1,
        visible: true
      },
      {
        _id: 'exp3',
        type: 'education',
        title: 'B.Sc. in Computer Science',
        organization: 'Federal University of Technology',
        location: 'Nigeria',
        startDate: '2017-09-01',
        endDate: '2021-07-30',
        current: false,
        description: 'Specialized in Software Engineering, Distributed Systems, and Human-Computer Interaction.',
        skills: ['Algorithms', 'Distributed Systems', 'HCI'],
        achievements: [],
        color: '',
        order: 2,
        visible: true
      }
    ],
    testimonials: [
      {
        _id: 'tm1',
        name: 'Elena Rostova',
        role: 'VP of Product',
        company: 'FintechStream Global',
        quote:
          'Ganiyu transformed our dashboard performance. Message synchronization and real-time updates are flawlessly responsive, delivering a 40% boost in user retention.',
        rating: 5,
        impact: {
          metrics: [
            { value: '40%', label: 'Retention Boost' },
            { value: '<30ms', label: 'Message Latency' }
          ]
        },
        status: 'approved',
        featured: true,
        order: 0,
        createdAt: now
      },
      {
        _id: 'tm2',
        name: 'Marcus Vance',
        role: 'Chief Technology Officer',
        company: 'CloudPulse Technologies',
        quote:
          'Working with Ganiyu is a breath of fresh air. High engineering standards, meticulous UI detail, and deep understanding of real-time multi-user synchronization.',
        rating: 5,
        impact: {
          metrics: [
            { value: '99.99%', label: 'Uptime' },
            { value: '3x', label: 'Dev Velocity' }
          ]
        },
        status: 'approved',
        featured: true,
        order: 1,
        createdAt: now
      }
    ],
    settings: {
      siteName: 'GEEOOH',
      siteTagline: 'Full-Stack Developer & Real-Time Systems Architect',
      siteDescription:
        'Full-stack developer crafting fast, scalable web apps with premium digital experiences.',
      accentColor: 'orange',
      defaultTheme: 'dark',
      logoUrl: '',
      faviconUrl: '',
      heroSection: {
        badge: 'Available for Projects',
        title: 'Ganiyu Usman',
        subtitle: 'Fullstack Developer',
        description:
          'Building Scalable Applications, Real-Time Systems, and Premium Digital Experiences',
        primaryCtaLabel: 'View Projects',
        secondaryCtaLabel: 'Contact Me',
        profileImage: '/assets/images/ganiyu usman.png'
      },
      aboutSection: {
        heading: 'The mind behind the work',
        subheading: 'Full-Stack Developer & Problem Solver',
        bio: 'I design and build high-reliability web platforms, real-time messaging architectures, and responsive interfaces powered by modern JavaScript, Node.js, and thoughtful product craft.',
        bioExtended: '',
        workspaceCaption: "Geeooh's workspace.",
        hoverQuote: 'Crafting high-fidelity real-time interfaces & resilient systems.',
        signatureLine: 'The details you don\'t notice are the ones that matter most.'
      },
      newsletterSection: {
        enabled: true,
        eyebrow: 'STAY IN THE LOOP',
        heading: 'Engineering Notes, New Builds & Deep Dives',
        subtitle:
          'Get occasional updates when I publish technical breakdowns, launch real-time systems, or open new collaboration slots.',
        buttonText: 'Subscribe'
      },
      contactInfo: {
        heading: "LET'S WORK TOGETHER",
        lead: 'Have an idea, project, or problem? Let\'s connect and turn your vision into something amazing.',
        email: 'ganiyuusman43@gmail.com',
        phone: '+234 903 659 6606',
        location: 'Ikorodu, Lagos, Nigeria',
        availability: 'Open to select fullstack & real-time engineering engagements'
      },
      socialLinks: {
        github: 'https://github.com/geeooh25',
        linkedin: 'https://linkedin.com/in/geeooh',
        twitter: 'https://twitter.com/geeooh_dev'
      },
      seo: {
        metaTitle: 'Ganiyu Usman · Fullstack Developer Portfolio',
        metaDescription:
          'Full-stack developer crafting fast, scalable web apps with premium digital experiences.',
        keywords: 'fullstack developer, react, node.js, portfolio, ganiyu usman, geeooh, geeooh25',
        canonicalBase: 'https://geeoohdev.netlify.app'
      },
      discoveryRing: {
        enabled: true,
        title: 'GEEOOH — THE UNKNOWN',
        hintText: 'Tap portrait · Enter The Unknown'
      },
      footerSection: {
        tagline: 'Full-Stack Developer crafting resilient real-time systems & crisp digital experiences.',
        copyrightText: '© Ganiyu Usman (GEEOOH). Built with precision.'
      },
      emailBranding: { ...DEFAULT_EMAIL_BRANDING },
      visitorAccessPolicy: { ...DEFAULT_VISITOR_ACCESS_POLICY },
      teamCommunication: { ...DEFAULT_TEAM_COMMUNICATION },
      maintenance: { ...DEFAULT_MAINTENANCE_SETTINGS },
      updatedAt: now
    },
    themes: buildSeedThemes('orange', now),
    users: [],
    deletedUsersHistory: [],
    deletedTestimonialMarkers: { ids: [], keys: [] },
    activityLogs: [],
    mediaAssets: []
  };
}

const { writeAtomicSync } = require('./atomicJsonStore');

// ===== MONGODB CMS STATE PERSISTENCE (PHASE 1) =====
const CMS_MONGO_DOMAINS = Object.freeze([
  { domain: 'settings', docId: 'cms_settings_v1' },
  { domain: 'themes', docId: 'cms_themes_v1' },
  { domain: 'users', docId: 'cms_users_v1' },
  { domain: 'newsletter', docId: 'cms_newsletter_v1' },
  { domain: 'media_catalog', docId: 'cms_media_catalog_v1' },
  { domain: 'activity', docId: 'cms_activity_v1' },
  { domain: 'markers_likes', docId: 'cms_markers_likes_v1' }
]);
const CMS_DOMAIN_DOC_MAP = new Map(CMS_MONGO_DOMAINS.map((d) => [d.domain, d.docId]));
const CMS_ALL_DOC_IDS = CMS_MONGO_DOMAINS.map((d) => d.docId);
const CMS_INIT_ENV_KEY = 'CMS_FORCE_JSON_INIT';
const CMS_INIT_ENV_VALUE = 'replace_cms_state_from_json_once';

let cachedStore = null;
let cachedFileMtimeMs = null;
let cachedFileSize = null;
let mongoHydrated = false;
let hydrationPromise = null;
let initInProgress = false;
let lastHydratedAt = null;
let lastMongoError = null;
let mongoConnectionListenerBound = false;
let dirtyRetryTimer = null;
let dirtyRetryAttempt = 0;

const pendingDirtyDomains = new Set();
const lastSyncedHashes = {};
const lastKnownHashes = {};
const domainRevisions = {};
const domainWriteChains = {};

function getCmsStateModel() {
  try {
    return require('../models/CmsState');
  } catch (_) {
    return null;
  }
}

function isMongoReady() {
  try {
    const mongoose = require('mongoose');
    return Boolean(mongoose && mongoose.connection && mongoose.connection.readyState === 1);
  } catch (_) {
    return false;
  }
}

function ensureMongoReconnectListener() {
  if (mongoConnectionListenerBound) return;
  try {
    const mongoose = require('mongoose');
    if (mongoose && mongoose.connection && typeof mongoose.connection.on === 'function') {
      mongoConnectionListenerBound = true;
      const handleReconnect = () => {
        if (!mongoHydrated) {
          hydrateFromMongoIfAvailable().catch((err) => {
            console.error('[cmsStoreService] Reconnect hydration failed:', err?.message || err);
          });
        } else if (pendingDirtyDomains.size > 0) {
          flushPendingMongoWrites().catch((err) => {
            console.error('[cmsStoreService] Reconnect dirty-domain flush failed:', err?.message || err);
          });
        }
      };
      mongoose.connection.on('connected', handleReconnect);
      mongoose.connection.on('reconnected', handleReconnect);
    }
  } catch (_) {}
}

function stableSerialize(value) {
  if (value === null || typeof value !== 'object') {
    return JSON.stringify(value);
  }
  if (Array.isArray(value)) {
    return '[' + value.map((item) => (item === undefined ? 'null' : stableSerialize(item))).join(',') + ']';
  }
  const keys = Object.keys(value).sort();
  const parts = [];
  for (const k of keys) {
    const v = value[k];
    if (v === undefined || typeof v === 'function') continue;
    parts.push(JSON.stringify(k) + ':' + stableSerialize(v));
  }
  return '{' + parts.join(',') + '}';
}

function hashDomainSlice(domain, store) {
  const slice = extractDomainSlice(domain, store);
  return crypto.createHash('sha256').update(stableSerialize(slice)).digest('hex');
}

function captureAllDomainHashes(targetMap, store) {
  for (const { domain } of CMS_MONGO_DOMAINS) {
    targetMap[domain] = hashDomainSlice(domain, store);
  }
}

function dedupeUsersList(rawUsers) {
  if (!Array.isArray(rawUsers)) return [];
  const byEmail = new Map();
  const seenIds = new Set();

  for (const raw of rawUsers) {
    if (!raw || typeof raw !== 'object') continue;
    const cleanEmail = String(raw.email || '').trim().toLowerCase();
    if (!cleanEmail || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail)) continue;

    const existing = byEmail.get(cleanEmail);
    const rawTs = Date.parse(raw.updatedAt || raw.lastLoginAt || raw.createdAt || 0) || 0;
    const exTs = existing ? (Date.parse(existing.updatedAt || existing.lastLoginAt || existing.createdAt || 0) || 0) : -1;

    if (!existing || rawTs >= exTs) {
      const mergedHistory = Array.isArray(raw.accessHistory) && raw.accessHistory.length
        ? raw.accessHistory
        : (Array.isArray(existing?.accessHistory) ? existing.accessHistory : []);
      let candidateId = String(raw._id || existing?._id || ('usr_' + sha256(cleanEmail).slice(0, 12))).trim();
      if (seenIds.has(candidateId) && existing?._id !== candidateId) {
        candidateId = 'usr_' + sha256(cleanEmail).slice(0, 12);
      }
      byEmail.set(cleanEmail, {
        ...(existing || {}),
        ...raw,
        _id: candidateId,
        email: cleanEmail,
        role: ['admin', 'editor', 'viewer'].includes(raw.role) ? raw.role : (existing?.role || 'viewer'),
        active: raw.active !== undefined ? raw.active !== false : (existing?.active !== false),
        passwordHash: raw.passwordHash || existing?.passwordHash || '',
        accessHistory: mergedHistory
      });
      seenIds.add(candidateId);
    } else if (existing && !existing.passwordHash && raw.passwordHash) {
      existing.passwordHash = raw.passwordHash;
    }
  }
  return Array.from(byEmail.values());
}

function dedupeDeletedUsersHistoryList(rawHistory) {
  if (!Array.isArray(rawHistory)) return [];
  const seen = new Set();
  const out = [];
  for (const item of rawHistory) {
    if (!item || typeof item !== 'object') continue;
    const email = String(item.email || '').trim().toLowerCase();
    const id = String(item._id || '').trim();
    const deletedAt = String(item.deletedAt || '').trim();
    const key = `${id}::${email}::${deletedAt}`;
    if (!email && !id) continue;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push({ ...item, ...(email ? { email } : {}) });
    if (out.length >= 200) break;
  }
  return out;
}

function subscriberPriorityScore(sub) {
  const status = String(sub?.status || '').toLowerCase();
  if (status === 'active') return 3;
  if (status === 'pending') return 2;
  if (status === 'unsubscribed') return 1;
  return 0;
}

function dedupeSubscribersList(rawSubscribers) {
  if (!Array.isArray(rawSubscribers)) return [];
  const byEmail = new Map();
  for (const raw of rawSubscribers) {
    if (!raw || typeof raw !== 'object') continue;
    const cleanEmail = String(raw.email || '').trim().toLowerCase();
    if (!cleanEmail || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail)) continue;
    const existing = byEmail.get(cleanEmail);
    if (!existing) {
      byEmail.set(cleanEmail, {
        ...raw,
        _id: String(raw._id || ('sub_' + sha256(cleanEmail).slice(0, 12))),
        email: cleanEmail
      });
      continue;
    }
    const rawTs = Date.parse(raw.confirmedAt || raw.unsubscribedAt || raw.updatedAt || raw.createdAt || 0) || 0;
    const exTs = Date.parse(existing.confirmedAt || existing.unsubscribedAt || existing.updatedAt || existing.createdAt || 0) || 0;
    const preferRaw = rawTs > exTs || (rawTs === exTs && subscriberPriorityScore(raw) >= subscriberPriorityScore(existing));
    if (preferRaw) {
      byEmail.set(cleanEmail, {
        ...existing,
        ...raw,
        _id: String(existing._id || raw._id || ('sub_' + sha256(cleanEmail).slice(0, 12))),
        email: cleanEmail
      });
    }
  }
  return Array.from(byEmail.values());
}

function dedupeCampaignsList(rawCampaigns) {
  if (!Array.isArray(rawCampaigns)) return [];
  const byId = new Map();
  for (const raw of rawCampaigns) {
    if (!raw || typeof raw !== 'object') continue;
    const id = String(raw._id || '').trim();
    if (!id) continue;
    const existing = byId.get(id);
    const rawTs = Date.parse(raw.updatedAt || raw.lastSentAt || raw.createdAt || 0) || 0;
    const exTs = existing ? (Date.parse(existing.updatedAt || existing.lastSentAt || existing.createdAt || 0) || 0) : -1;
    if (!existing || rawTs >= exTs) {
      byId.set(id, { ...raw, _id: id });
    }
  }
  return Array.from(byId.values());
}

function dedupeMediaAssetsList(rawAssets) {
  if (!Array.isArray(rawAssets)) return [];
  const byId = new Map();
  let seenResume = false;
  for (const raw of rawAssets) {
    if (!raw || typeof raw !== 'object') continue;
    const id = String(raw._id || '').trim();
    if (!id) continue;
    if (raw.category === 'resume') {
      if (seenResume) continue;
      seenResume = true;
    }
    if (!byId.has(id)) {
      byId.set(id, { ...raw, _id: id });
    }
  }
  return Array.from(byId.values());
}

function dedupeActivityLogsList(rawLogs) {
  if (!Array.isArray(rawLogs)) return [];
  const seen = new Set();
  const out = [];
  for (const raw of rawLogs) {
    if (!raw || typeof raw !== 'object') continue;
    const key = String(raw._id || `${raw.createdAt || ''}::${raw.action || ''}::${raw.summary || ''}`);
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(raw);
    if (out.length >= 500) break;
  }
  return out;
}

function normalizeBlogLikesMap(rawLikes) {
  if (!rawLikes || typeof rawLikes !== 'object' || Array.isArray(rawLikes)) return {};
  const out = {};
  for (const [blogId, bucket] of Object.entries(rawLikes)) {
    if (!blogId || !bucket || typeof bucket !== 'object' || Array.isArray(bucket)) continue;
    out[blogId] = { ...bucket };
  }
  return out;
}

function normalizeSettingsObject(rawSettings, seedSettings) {
  const src = rawSettings && typeof rawSettings === 'object' ? rawSettings : {};
  const mergedSeo = { ...seedSettings.seo, ...(src.seo || {}) };
  if (!mergedSeo.canonicalBase || mergedSeo.canonicalBase === 'https://geeooh.dev') {
    mergedSeo.canonicalBase = seedSettings.seo.canonicalBase;
  }
  return {
    ...seedSettings,
    ...src,
    heroSection: { ...seedSettings.heroSection, ...(src.heroSection || {}) },
    aboutSection: { ...seedSettings.aboutSection, ...(src.aboutSection || {}) },
    newsletterSection: { ...seedSettings.newsletterSection, ...(src.newsletterSection || {}) },
    contactInfo: { ...seedSettings.contactInfo, ...(src.contactInfo || {}) },
    socialLinks: { ...seedSettings.socialLinks, ...(src.socialLinks || {}) },
    seo: mergedSeo,
    discoveryRing: { ...seedSettings.discoveryRing, ...(src.discoveryRing || {}) },
    footerSection: { ...seedSettings.footerSection, ...(src.footerSection || {}) },
    emailBranding: normalizeEmailBranding(src.emailBranding || {}, seedSettings.emailBranding),
    visitorAccessPolicy: normalizeVisitorAccessPolicy(src.visitorAccessPolicy || {}, seedSettings.visitorAccessPolicy),
    teamCommunication: normalizeTeamCommunication(src.teamCommunication || {}, seedSettings.teamCommunication),
    maintenance: normalizeMaintenanceSettings(
      src.maintenance || {},
      src.maintenance || {},
      {
        strict: false,
        fallbackEmail: src.contactInfo?.email || seedSettings.contactInfo.email
      }
    )
  };
}

function normalizeParsedStore(parsed = {}, seedInput = null) {
  const seed = seedInput || createInitialSeedData();
  const mergedSettings = normalizeSettingsObject(parsed.settings || {}, seed.settings);
  const themes = normalizeThemesList(parsed.themes, mergedSettings.accentColor || '');
  const activeDef = resolveEffectiveThemeSelection(themes, mergedSettings.accentColor);
  if (activeDef) mergedSettings.accentColor = activeDef.slug;
  const markers = normalizeDeletedTestimonialMarkers(parsed.deletedTestimonialMarkers);
  return {
    ...seed,
    ...parsed,
    settings: mergedSettings,
    themes,
    projects: Array.isArray(parsed.projects)
      ? parsed.projects.map((p, idx) => normalizeStoredProject(p, idx)).filter(Boolean)
      : seed.projects,
    blogs: Array.isArray(parsed.blogs)
      ? parsed.blogs.map((b, idx) => normalizeStoredBlog(b, idx)).filter(Boolean)
      : seed.blogs,
    blogLikes: normalizeBlogLikesMap(parsed.blogLikes),
    newsletterSubscribers: dedupeSubscribersList(parsed.newsletterSubscribers),
    newsletterCampaigns: dedupeCampaignsList(parsed.newsletterCampaigns),
    skills: Array.isArray(parsed.skills)
      ? parsed.skills.map((s, idx) => normalizeStoredSkill(s, idx)).filter(Boolean)
      : seed.skills,
    experiences: Array.isArray(parsed.experiences)
      ? parsed.experiences.map((e, idx) => normalizeStoredExperience(e, idx)).filter(Boolean)
      : seed.experiences,
    testimonials: Array.isArray(parsed.testimonials)
      ? parsed.testimonials
        .map((t, idx) => normalizeStoredTestimonial(t, idx))
        .filter((t) => Boolean(t) && !isTestimonialDeletedWithMarkers(t, null, markers))
      : seed.testimonials.filter((t) => !isTestimonialDeletedWithMarkers(t, null, markers)),
    deletedTestimonialMarkers: markers,
    users: dedupeUsersList(parsed.users),
    deletedUsersHistory: dedupeDeletedUsersHistoryList(parsed.deletedUsersHistory),
    activityLogs: dedupeActivityLogsList(parsed.activityLogs),
    mediaAssets: dedupeMediaAssetsList(parsed.mediaAssets)
  };
}

function extractDomainSlice(domain, store) {
  const s = store || {};
  let rawSlice = {};
  switch (domain) {
    case 'settings':
      rawSlice = { settings: s.settings && typeof s.settings === 'object' ? s.settings : {} };
      break;
    case 'themes':
      rawSlice = { themes: Array.isArray(s.themes) ? s.themes : [] };
      break;
    case 'users':
      rawSlice = {
        users: dedupeUsersList(s.users),
        deletedUsersHistory: dedupeDeletedUsersHistoryList(s.deletedUsersHistory)
      };
      break;
    case 'newsletter':
      rawSlice = {
        newsletterSubscribers: dedupeSubscribersList(s.newsletterSubscribers),
        newsletterCampaigns: dedupeCampaignsList(s.newsletterCampaigns)
      };
      break;
    case 'media_catalog':
      rawSlice = {
        mediaAssets: dedupeMediaAssetsList(s.mediaAssets)
      };
      break;
    case 'activity':
      rawSlice = {
        activityLogs: dedupeActivityLogsList(s.activityLogs)
      };
      break;
    case 'markers_likes':
      rawSlice = {
        deletedTestimonialMarkers: normalizeDeletedTestimonialMarkers(s.deletedTestimonialMarkers),
        blogLikes: normalizeBlogLikesMap(s.blogLikes)
      };
      break;
    default:
      rawSlice = {};
      break;
  }
  return JSON.parse(JSON.stringify(rawSlice));
}

function applyDomainSliceToParsed(parsedTarget, domain, sliceData, seed) {
  const d = sliceData && typeof sliceData === 'object' ? sliceData : {};
  switch (domain) {
    case 'settings': {
      const rawSettings = d.settings && typeof d.settings === 'object' ? d.settings : d;
      parsedTarget.settings = normalizeSettingsObject(rawSettings, seed.settings);
      break;
    }
    case 'themes': {
      const rawThemes = Array.isArray(d.themes) ? d.themes : (Array.isArray(d) ? d : []);
      parsedTarget.themes = rawThemes;
      break;
    }
    case 'users': {
      parsedTarget.users = dedupeUsersList(d.users);
      parsedTarget.deletedUsersHistory = dedupeDeletedUsersHistoryList(d.deletedUsersHistory);
      break;
    }
    case 'newsletter': {
      parsedTarget.newsletterSubscribers = dedupeSubscribersList(d.newsletterSubscribers);
      parsedTarget.newsletterCampaigns = dedupeCampaignsList(d.newsletterCampaigns);
      break;
    }
    case 'media_catalog': {
      parsedTarget.mediaAssets = dedupeMediaAssetsList(d.mediaAssets);
      break;
    }
    case 'activity': {
      parsedTarget.activityLogs = dedupeActivityLogsList(d.activityLogs);
      break;
    }
    case 'markers_likes': {
      parsedTarget.deletedTestimonialMarkers = normalizeDeletedTestimonialMarkers(d.deletedTestimonialMarkers);
      parsedTarget.blogLikes = normalizeBlogLikesMap(d.blogLikes);
      break;
    }
    default:
      break;
  }
}

function recordMongoPersistError(domain, err) {
  const message = err?.message || String(err || 'Unknown MongoDB persistence error');
  lastMongoError = {
    domain,
    message,
    at: new Date().toISOString()
  };
  console.error(`[cmsStoreService] MongoDB persistence failed for domain "${domain}":`, message);
  try {
    require('./monitoringService').captureError({
      source: 'backend',
      category: 'database',
      severity: 'critical',
      module: 'cms-store-mongo',
      errorType: err?.name || 'CmsMongoPersistError',
      message: `Failed persisting CMS domain "${domain}" to MongoDB: ${message}`,
      stack: err?.stack || '',
      context: { domain }
    });
  } catch (_) {}
}

function scheduleDirtyDomainRetry() {
  if (dirtyRetryTimer || pendingDirtyDomains.size === 0) return;
  const delayMs = Math.min(30000, 2000 * Math.pow(2, Math.min(dirtyRetryAttempt, 4)));
  dirtyRetryAttempt += 1;
  dirtyRetryTimer = setTimeout(() => {
    dirtyRetryTimer = null;
    if (pendingDirtyDomains.size === 0) {
      dirtyRetryAttempt = 0;
      return;
    }
    if (isMongoReady() && mongoHydrated) {
      flushPendingMongoWrites().catch((err) => {
        console.error('[cmsStoreService] Retry flush error:', err?.message || err);
      });
    } else if (isMongoReady() && !mongoHydrated) {
      hydrateFromMongoIfAvailable().catch((err) => {
        console.error('[cmsStoreService] Deferred hydration retry error:', err?.message || err);
      });
    } else {
      scheduleDirtyDomainRetry();
    }
  }, delayMs);
  if (typeof dirtyRetryTimer.unref === 'function') {
    dirtyRetryTimer.unref();
  }
}

function enqueueDomainMongoWrite(domain, sliceData, snapshotHash) {
  const Model = getCmsStateModel();
  const docId = CMS_DOMAIN_DOC_MAP.get(domain);
  if (!Model || !docId || !isMongoReady()) {
    pendingDirtyDomains.add(domain);
    scheduleDirtyDomainRetry();
    return Promise.resolve({ ok: false, queued: true });
  }

  const prevChain = domainWriteChains[domain] || Promise.resolve();
  const nextChain = prevChain
    .catch(() => {})
    .then(async () => {
      const nextRev = (Number(domainRevisions[domain]) || 0) + 1;
      const nowIso = new Date().toISOString();
      const updatedDoc = await Model.findOneAndUpdate(
        { _id: docId },
        {
          $set: {
            _id: docId,
            domain,
            version: 1,
            revision: nextRev,
            data: sliceData,
            updatedAt: nowIso
          }
        },
        {
          upsert: true,
          returnDocument: 'after'
        }
      ).lean();

      domainRevisions[domain] = Number(updatedDoc?.revision || nextRev);
      lastSyncedHashes[domain] = snapshotHash;

      // Clear dirty flag only if no newer local mutation changed the domain while write was in flight
      if (cachedStore && hashDomainSlice(domain, cachedStore) === snapshotHash) {
        pendingDirtyDomains.delete(domain);
        if (pendingDirtyDomains.size === 0) {
          dirtyRetryAttempt = 0;
        }
      } else if (cachedStore) {
        pendingDirtyDomains.add(domain);
      }
      return { ok: true, domain, revision: domainRevisions[domain] };
    })
    .catch((err) => {
      pendingDirtyDomains.add(domain);
      recordMongoPersistError(domain, err);
      scheduleDirtyDomainRetry();
      return { ok: false, domain, error: err?.message || String(err) };
    });

  domainWriteChains[domain] = nextChain;
  return nextChain;
}

async function flushPendingMongoWrites() {
  const store = cachedStore || loadStore();
  if (!isMongoReady()) {
    return {
      ok: false,
      reason: 'mongo_not_ready',
      flushed: [],
      pending: Array.from(pendingDirtyDomains)
    };
  }
  if (!mongoHydrated) {
    await hydrateFromMongoIfAvailable();
  }

  const domainsToFlush = Array.from(pendingDirtyDomains);
  const promises = [];
  for (const domain of domainsToFlush) {
    const slice = extractDomainSlice(domain, store);
    const hash = hashDomainSlice(domain, store);
    promises.push(enqueueDomainMongoWrite(domain, slice, hash));
  }
  const activeChains = Object.values(domainWriteChains);
  const results = await Promise.all([...promises, ...activeChains]);
  return {
    ok: pendingDirtyDomains.size === 0,
    flushed: domainsToFlush.filter((d) => !pendingDirtyDomains.has(d)),
    pending: Array.from(pendingDirtyDomains),
    results: results.filter((r) => r && r.domain)
  };
}

function readDiskStoreRaw() {
  ensureDir(DATA_DIR);
  if (!fs.existsSync(CMS_FILE)) {
    return { exists: false, parsed: null, mtimeMs: null, size: null };
  }
  const stat = fs.statSync(CMS_FILE);
  const raw = fs.readFileSync(CMS_FILE, 'utf8');
  if (!raw || !raw.trim()) {
    return { exists: false, parsed: null, mtimeMs: stat.mtimeMs, size: stat.size };
  }
  return {
    exists: true,
    parsed: JSON.parse(raw),
    mtimeMs: stat.mtimeMs,
    size: stat.size
  };
}

function loadStore() {
  ensureDir(DATA_DIR);
  ensureMongoReconnectListener();

  if (cachedStore) {
    if (mongoHydrated) {
      return cachedStore;
    }
    try {
      if (fs.existsSync(CMS_FILE)) {
        const st = fs.statSync(CMS_FILE);
        if (st.mtimeMs === cachedFileMtimeMs && st.size === cachedFileSize) {
          return cachedStore;
        }
      } else if (cachedFileMtimeMs === null) {
        return cachedStore;
      }
    } catch (_) {}
  }

  try {
    const disk = readDiskStoreRaw();
    if (disk.exists && disk.parsed) {
      const normalized = normalizeParsedStore(disk.parsed);
      cachedStore = normalized;
      cachedFileMtimeMs = disk.mtimeMs;
      cachedFileSize = disk.size;
      captureAllDomainHashes(lastKnownHashes, normalized);
      if (Object.keys(lastSyncedHashes).length === 0) {
        captureAllDomainHashes(lastSyncedHashes, normalized);
      }
      return cachedStore;
    }
  } catch (err) {
    console.warn('[cmsStoreService] Read error, using defaults:', err.message);
  }

  const initial = createInitialSeedData();
  saveStore(initial, { isInitialSeed: true, skipMongoSync: true });
  return cachedStore || initial;
}

function saveStore(data, options = {}) {
  const { skipMongoSync = false, isInitialSeed = false } = options || {};
  ensureDir(DATA_DIR);
  ensureMongoReconnectListener();

  // Preserve non-enumerable metadata attached to settings (e.g. __maintenanceOutcome)
  const maintOutcome = data?.settings
    ? Object.getOwnPropertyDescriptor(data.settings, '__maintenanceOutcome')
    : null;

  try {
    writeAtomicSync(CMS_FILE, data, {
      publicErrorMessage: 'Unable to save workspace data right now. Please try again.'
    });
  } catch (writeErr) {
    try {
      require('./monitoringService').captureError({
        source: 'backend',
        category: 'database',
        severity: 'critical',
        module: 'cms-store',
        errorType: writeErr?.originalCode || writeErr?.code || writeErr?.name || 'CmsStoreWriteError',
        message: writeErr?.message || 'Failed writing CMS store file',
        stack: writeErr?.stack || ''
      });
    } catch (_) {}
    throw writeErr;
  }

  try {
    if (fs.existsSync(CMS_FILE)) {
      const st = fs.statSync(CMS_FILE);
      cachedFileMtimeMs = st.mtimeMs;
      cachedFileSize = st.size;
    }
  } catch (_) {}

  cachedStore = data;
  if (maintOutcome && cachedStore?.settings) {
    try {
      Object.defineProperty(cachedStore.settings, '__maintenanceOutcome', maintOutcome);
    } catch (_) {}
  }

  if (isInitialSeed) {
    captureAllDomainHashes(lastKnownHashes, cachedStore);
    return data;
  }

  if (skipMongoSync) {
    captureAllDomainHashes(lastKnownHashes, cachedStore);
    captureAllDomainHashes(lastSyncedHashes, cachedStore);
    return data;
  }

  const baseline = mongoHydrated ? lastSyncedHashes : lastKnownHashes;
  const changedDomains = [];

  for (const { domain } of CMS_MONGO_DOMAINS) {
    const newHash = hashDomainSlice(domain, cachedStore);
    if (baseline[domain] !== newHash) {
      pendingDirtyDomains.add(domain);
      changedDomains.push({ domain, newHash });
    }
    lastKnownHashes[domain] = newHash;
  }

  if (isMongoReady()) {
    if (mongoHydrated) {
      for (const domain of Array.from(pendingDirtyDomains)) {
        const hash = hashDomainSlice(domain, cachedStore);
        const slice = extractDomainSlice(domain, cachedStore);
        enqueueDomainMongoWrite(domain, slice, hash);
      }
    } else if (changedDomains.length > 0) {
      hydrateFromMongoIfAvailable().catch((err) => {
        console.error('[cmsStoreService] Lazy hydration triggered by saveStore failed:', err?.message || err);
      });
    }
  } else if (pendingDirtyDomains.size > 0) {
    scheduleDirtyDomainRetry();
  }

  return data;
}

function isExplicitInitRequested() {
  const raw = String(process.env[CMS_INIT_ENV_KEY] || '').trim();
  if (!raw) return false;
  if (raw !== CMS_INIT_ENV_VALUE) {
    console.warn(`[cmsStoreService] Ignoring unrecognized ${CMS_INIT_ENV_KEY} value; exact value "${CMS_INIT_ENV_VALUE}" is required.`);
    return false;
  }
  return true;
}

function createCmsInitError(message, cause = null) {
  const err = new Error(message);
  err.name = 'CmsInitializationError';
  err.isCmsInitFailure = true;
  if (cause) err.cause = cause;
  return err;
}

function isUnsupportedTransactionError(err) {
  const msg = String(err?.message || '');
  const code = Number(err?.code);
  const codeName = String(err?.codeName || '');
  return (
    code === 20 ||
    codeName === 'IllegalOperation' ||
    /Transaction numbers are only allowed on a replica set|Transactions are not supported|does not support transactions|startSession is not a function/i.test(msg)
  );
}

function validateAndPrepareInitStore(seedInput = null) {
  ensureDir(DATA_DIR);
  if (!fs.existsSync(CMS_FILE)) {
    throw createCmsInitError(`CMS initialization aborted: local JSON file not found at ${CMS_FILE}.`);
  }

  let raw = '';
  try {
    raw = fs.readFileSync(CMS_FILE, 'utf8');
  } catch (readErr) {
    throw createCmsInitError(`CMS initialization aborted: unable to read local JSON file (${readErr?.message || readErr}).`, readErr);
  }

  if (!raw || !raw.trim()) {
    throw createCmsInitError('CMS initialization aborted: local cms-data.json is empty.');
  }

  let parsed;
  try {
    parsed = JSON.parse(raw);
  } catch (parseErr) {
    throw createCmsInitError(`CMS initialization aborted: local cms-data.json contains invalid JSON (${parseErr?.message || parseErr}).`, parseErr);
  }

  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw createCmsInitError('CMS initialization aborted: local cms-data.json root must be a JSON object.');
  }

  // Validate all seven domains explicitly prior to normalization or any database write
  if (!parsed.settings || typeof parsed.settings !== 'object' || Array.isArray(parsed.settings)) {
    throw createCmsInitError('CMS initialization aborted: domain "settings" must be an object.');
  }
  if (!Array.isArray(parsed.themes) || parsed.themes.length === 0) {
    throw createCmsInitError('CMS initialization aborted: domain "themes" must be a non-empty array.');
  }
  for (const theme of parsed.themes) {
    if (!theme || typeof theme !== 'object' || (!theme.slug && !theme.name)) {
      throw createCmsInitError('CMS initialization aborted: domain "themes" contains an invalid theme entry.');
    }
  }
  if (!Array.isArray(parsed.users)) {
    throw createCmsInitError('CMS initialization aborted: domain "users" must be an array.');
  }
  if (parsed.deletedUsersHistory !== undefined && !Array.isArray(parsed.deletedUsersHistory)) {
    throw createCmsInitError('CMS initialization aborted: field "deletedUsersHistory" must be an array.');
  }
  if (!Array.isArray(parsed.newsletterSubscribers)) {
    throw createCmsInitError('CMS initialization aborted: domain "newsletterSubscribers" must be an array.');
  }
  if (parsed.newsletterCampaigns !== undefined && !Array.isArray(parsed.newsletterCampaigns)) {
    throw createCmsInitError('CMS initialization aborted: field "newsletterCampaigns" must be an array.');
  }
  if (!Array.isArray(parsed.mediaAssets)) {
    throw createCmsInitError('CMS initialization aborted: domain "mediaAssets" must be an array.');
  }
  for (const asset of parsed.mediaAssets) {
    if (!asset || typeof asset !== 'object' || (!asset._id && !asset.url && !asset.filename)) {
      throw createCmsInitError('CMS initialization aborted: domain "media_catalog" contains an invalid asset entry.');
    }
  }
  if (!Array.isArray(parsed.activityLogs)) {
    throw createCmsInitError('CMS initialization aborted: domain "activityLogs" must be an array.');
  }
  if (!parsed.deletedTestimonialMarkers || typeof parsed.deletedTestimonialMarkers !== 'object' || Array.isArray(parsed.deletedTestimonialMarkers)) {
    throw createCmsInitError('CMS initialization aborted: field "deletedTestimonialMarkers" must be an object.');
  }
  if (!parsed.blogLikes || typeof parsed.blogLikes !== 'object' || Array.isArray(parsed.blogLikes)) {
    throw createCmsInitError('CMS initialization aborted: field "blogLikes" must be an object.');
  }

  let normalized;
  try {
    normalized = normalizeParsedStore(parsed, seedInput || createInitialSeedData());
  } catch (normErr) {
    throw createCmsInitError(`CMS initialization aborted: store normalization failed (${normErr?.message || normErr}).`, normErr);
  }

  if (parsed.users.length > 0 && normalized.users.length === 0) {
    throw createCmsInitError('CMS initialization aborted: domain "users" contains only invalid user entries.');
  }
  if (parsed.newsletterSubscribers.length > 0 && normalized.newsletterSubscribers.length === 0) {
    throw createCmsInitError('CMS initialization aborted: domain "newsletter" contains only invalid subscriber entries.');
  }

  const slicesByDomain = {};
  for (const { domain } of CMS_MONGO_DOMAINS) {
    const slice = extractDomainSlice(domain, normalized);
    if (!slice || typeof slice !== 'object' || Array.isArray(slice)) {
      throw createCmsInitError(`CMS initialization aborted: extracted slice for domain "${domain}" is invalid.`);
    }
    slicesByDomain[domain] = slice;
  }

  const rawSourcePayload = {
    settings: parsed.settings,
    themes: parsed.themes,
    users: parsed.users,
    deletedUsersHistory: parsed.deletedUsersHistory ?? [],
    newsletterSubscribers: parsed.newsletterSubscribers,
    newsletterCampaigns: parsed.newsletterCampaigns ?? [],
    mediaAssets: parsed.mediaAssets,
    activityLogs: parsed.activityLogs,
    deletedTestimonialMarkers: parsed.deletedTestimonialMarkers,
    blogLikes: parsed.blogLikes
  };
  const rawSourceHash = crypto.createHash('sha256').update(stableSerialize(rawSourcePayload)).digest('hex');
  const normalizedSlicesHash = crypto.createHash('sha256').update(stableSerialize(slicesByDomain)).digest('hex');
  const initSourceHash = `${rawSourceHash}:${normalizedSlicesHash}`;
  return { normalized, slicesByDomain, rawSourceHash, normalizedSlicesHash, initSourceHash };
}

function matchesInitSnapshotHash(storedHash, validated) {
  if (!storedHash || !validated) return false;
  const parts = String(storedHash).split(':').filter(Boolean);
  return parts.includes(validated.rawSourceHash) || parts.includes(validated.normalizedSlicesHash);
}

async function replaceAllCmsDomainsAtomically(Model, { slicesByDomain, remoteByDocId, initSourceHash, nowIso }) {
  const preExistingByDocId = new Map();
  for (const { docId } of CMS_MONGO_DOMAINS) {
    const existing = remoteByDocId.get(docId);
    if (existing && typeof existing === 'object') {
      preExistingByDocId.set(docId, JSON.parse(JSON.stringify(existing)));
    }
  }

  const payloads = CMS_MONGO_DOMAINS.map(({ domain, docId }) => {
    const prev = preExistingByDocId.get(docId);
    const nextRev = Math.max(1, Number(prev?.revision || 0) + 1);
    return {
      domain,
      docId,
      payload: {
        _id: docId,
        domain,
        version: 1,
        revision: nextRev,
        data: slicesByDomain[domain],
        updatedAt: nowIso,
        migratedFromJsonAt: prev?.migratedFromJsonAt || nowIso,
        initializedAt: nowIso,
        initSourceHash
      }
    };
  });

  // 1. Prefer MongoDB multi-document transaction when replica-set transactions are supported
  let mongoose = null;
  try {
    mongoose = require('mongoose');
  } catch (_) {}

  if (mongoose && typeof mongoose.startSession === 'function') {
    let session = null;
    try {
      session = await mongoose.startSession();
      if (session && typeof session.withTransaction === 'function') {
        const txResults = new Map();
        await session.withTransaction(async () => {
          txResults.clear();
          for (const { docId, payload } of payloads) {
            const doc = await Model.findOneAndUpdate(
              { _id: docId },
              { $set: payload },
              { upsert: true, returnDocument: 'after', session }
            ).lean();
            txResults.set(docId, doc);
          }
        });
        return { method: 'transaction', docsById: txResults };
      }
    } catch (txErr) {
      if (!isUnsupportedTransactionError(txErr)) {
        throw createCmsInitError(`CMS initialization transaction failed: ${txErr?.message || txErr}`, txErr);
      }
    } finally {
      if (session && typeof session.endSession === 'function') {
        await session.endSession().catch(() => {});
      }
    }
  }

  // 2. Fallback: staged sequential replacement with reverse-order compensating rollback
  const appliedDocIds = [];
  const stagedResults = new Map();
  try {
    for (const { docId, payload } of payloads) {
      const updated = await Model.findOneAndUpdate(
        { _id: docId },
        { $set: payload },
        { upsert: true, returnDocument: 'after' }
      ).lean();
      appliedDocIds.push(docId);
      stagedResults.set(docId, updated);
    }
    return { method: 'staged_with_rollback', docsById: stagedResults };
  } catch (stageErr) {
    const rollbackErrors = [];
    for (const docId of appliedDocIds.slice().reverse()) {
      try {
        if (preExistingByDocId.has(docId)) {
          const prevDoc = preExistingByDocId.get(docId);
          if (typeof Model.replaceOne === 'function') {
            await Model.replaceOne({ _id: docId }, prevDoc, { upsert: true });
          } else {
            await Model.findOneAndUpdate(
              { _id: docId },
              { $set: prevDoc },
              { upsert: true, returnDocument: 'after' }
            );
          }
        } else if (typeof Model.deleteOne === 'function') {
          await Model.deleteOne({ _id: docId });
        }
      } catch (rbErr) {
        rollbackErrors.push(`${docId}: ${rbErr?.message || rbErr}`);
      }
    }

    if (rollbackErrors.length > 0) {
      const combinedMsg = `CMS initialization failed (${stageErr?.message || stageErr}) and rollback encountered errors [${rollbackErrors.join('; ')}]`;
      recordMongoPersistError('initialization_rollback', new Error(combinedMsg));
      throw createCmsInitError(combinedMsg, stageErr);
    }
    throw createCmsInitError(`CMS initialization failed and was safely rolled back (${stageErr?.message || stageErr}).`, stageErr);
  }
}

async function hydrateFromMongoIfAvailable({ force = false } = {}) {
  const initRequested = isExplicitInitRequested();
  const Model = getCmsStateModel();

  if (hydrationPromise && (!force || initInProgress)) {
    return hydrationPromise;
  }

  if (!Model || !isMongoReady()) {
    if (initRequested) {
      const err = createCmsInitError(
        !Model
          ? 'CMS initialization aborted: CmsState Mongoose model is unavailable.'
          : 'CMS initialization aborted: MongoDB is not connected or ready.'
      );
      recordMongoPersistError('initialization', err);
      throw err;
    }
    return {
      hydrated: false,
      reason: !Model ? 'no_model' : 'mongo_not_ready',
      migratedDomains: [],
      hydratedDomains: []
    };
  }

  ensureMongoReconnectListener();

  if (mongoHydrated && !force && !initRequested) {
    if (pendingDirtyDomains.size > 0) {
      await flushPendingMongoWrites();
    }
    return {
      hydrated: true,
      alreadyHydrated: true,
      migratedDomains: [],
      hydratedDomains: []
    };
  }

  const runHydration = async () => {
    const seed = createInitialSeedData();
    const activeInitRequest = isExplicitInitRequested();
    if (activeInitRequest) {
      initInProgress = true;
    }

    // Validate local JSON and all 7 domain slices BEFORE touching MongoDB when initialization is requested
    let validatedInit = null;
    if (activeInitRequest) {
      validatedInit = validateAndPrepareInitStore(seed);
    }

    const remoteDocs = await Model.find({ _id: { $in: CMS_ALL_DOC_IDS } }).lean();
    const remoteByDocId = new Map();
    for (const doc of remoteDocs || []) {
      if (doc && doc._id) {
        remoteByDocId.set(String(doc._id), doc);
      }
    }

    const nowIso = new Date().toISOString();

    if (activeInitRequest && validatedInit) {
      const alreadyInitializedSameSnapshot = CMS_MONGO_DOMAINS.every(
        ({ docId }) => matchesInitSnapshotHash(remoteByDocId.get(docId)?.initSourceHash, validatedInit)
      );

      if (alreadyInitializedSameSnapshot) {
        delete process.env[CMS_INIT_ENV_KEY];
        console.log('[cmsStoreService] One-time CMS initialization already completed for this JSON snapshot; hydrating normally from MongoDB.');
      } else {
        const replaceOutcome = await replaceAllCmsDomainsAtomically(Model, {
          slicesByDomain: validatedInit.slicesByDomain,
          remoteByDocId,
          initSourceHash: validatedInit.initSourceHash,
          nowIso
        });

        // Clear opt-in so in-process reconnects/re-hydrations never re-run replacement
        delete process.env[CMS_INIT_ENV_KEY];

        if (dirtyRetryTimer) {
          clearTimeout(dirtyRetryTimer);
          dirtyRetryTimer = null;
        }
        pendingDirtyDomains.clear();
        dirtyRetryAttempt = 0;
        lastMongoError = null;

        for (const { domain, docId } of CMS_MONGO_DOMAINS) {
          const doc = replaceOutcome.docsById.get(docId);
          domainRevisions[domain] = Number(doc?.revision || 1);
        }

        const finalInitStore = validatedInit.normalized;
        try {
          ensureDir(DATA_DIR);
          writeAtomicSync(CMS_FILE, finalInitStore, {
            publicErrorMessage: 'Unable to save workspace data right now. Please try again.'
          });
          if (fs.existsSync(CMS_FILE)) {
            const st = fs.statSync(CMS_FILE);
            cachedFileMtimeMs = st.mtimeMs;
            cachedFileSize = st.size;
          }
        } catch (diskErr) {
          console.error('[cmsStoreService] Warning: could not refresh local cms-data.json after initialization:', diskErr?.message || diskErr);
        }

        cachedStore = finalInitStore;
        mongoHydrated = true;
        lastHydratedAt = nowIso;
        captureAllDomainHashes(lastKnownHashes, finalInitStore);
        captureAllDomainHashes(lastSyncedHashes, finalInitStore);

        return {
          hydrated: true,
          initialized: true,
          method: replaceOutcome.method,
          initSourceHash: validatedInit.initSourceHash,
          initializedDomains: CMS_MONGO_DOMAINS.map((d) => d.domain),
          migratedDomains: [],
          hydratedDomains: []
        };
      }
    }

    let disk = { exists: false, parsed: null };
    try {
      disk = readDiskStoreRaw();
    } catch (readErr) {
      console.warn('[cmsStoreService] Disk JSON read error during Mongo hydration:', readErr?.message || readErr);
    }

    const hadLocalJson = Boolean(disk.exists && disk.parsed && typeof disk.parsed === 'object');
    const localBase = cachedStore
      ? cachedStore
      : (hadLocalJson ? normalizeParsedStore(disk.parsed, seed) : seed);

    const mergedParsed = {
      ...localBase
    };

    const hydratedDomains = [];
    const migratedDomains = [];

    for (const { domain, docId } of CMS_MONGO_DOMAINS) {
      const remoteDoc = remoteByDocId.get(docId);

      // Preserve any unsaved in-process mutations that happened before Mongo finished connecting
      if (pendingDirtyDomains.has(domain) && cachedStore) {
        const localSlice = extractDomainSlice(domain, cachedStore);
        applyDomainSliceToParsed(mergedParsed, domain, localSlice, seed);
        domainRevisions[domain] = Math.max(
          Number(domainRevisions[domain] || 0),
          Number(remoteDoc?.revision || 0)
        );
        continue;
      }

      if (remoteDoc && remoteDoc.data && typeof remoteDoc.data === 'object') {
        // MongoDB is authoritative for persisted records: ignore stale JSON on disk
        applyDomainSliceToParsed(mergedParsed, domain, remoteDoc.data, seed);
        domainRevisions[domain] = Number(remoteDoc.revision || 1);
        hydratedDomains.push(domain);
        continue;
      }

      // Domain not yet persisted in MongoDB: safely migrate existing JSON (or seed) without overwriting concurrent writers
      const migrationSlice = extractDomainSlice(domain, localBase);
      const insertedOrExisting = await Model.findOneAndUpdate(
        { _id: docId },
        {
          $setOnInsert: {
            _id: docId,
            domain,
            version: 1,
            revision: 1,
            data: migrationSlice,
            updatedAt: nowIso,
            migratedFromJsonAt: hadLocalJson ? nowIso : ''
          }
        },
        {
          upsert: true,
          returnDocument: 'after'
        }
      ).lean();

      const authoritativeSlice = insertedOrExisting?.data && typeof insertedOrExisting.data === 'object'
        ? insertedOrExisting.data
        : migrationSlice;
      applyDomainSliceToParsed(mergedParsed, domain, authoritativeSlice, seed);
      domainRevisions[domain] = Number(insertedOrExisting?.revision || 1);

      if (hadLocalJson) {
        migratedDomains.push(domain);
      } else {
        hydratedDomains.push(domain);
      }
    }

    const finalStore = normalizeParsedStore(mergedParsed, seed);

    try {
      ensureDir(DATA_DIR);
      writeAtomicSync(CMS_FILE, finalStore, {
        publicErrorMessage: 'Unable to save workspace data right now. Please try again.'
      });
      if (fs.existsSync(CMS_FILE)) {
        const st = fs.statSync(CMS_FILE);
        cachedFileMtimeMs = st.mtimeMs;
        cachedFileSize = st.size;
      }
    } catch (diskErr) {
      console.error('[cmsStoreService] Warning: could not refresh local cms-data.json backup after Mongo hydration:', diskErr?.message || diskErr);
    }

    cachedStore = finalStore;
    mongoHydrated = true;
    lastHydratedAt = new Date().toISOString();
    captureAllDomainHashes(lastKnownHashes, finalStore);
    for (const { domain } of CMS_MONGO_DOMAINS) {
      if (!pendingDirtyDomains.has(domain)) {
        lastSyncedHashes[domain] = lastKnownHashes[domain];
      }
    }

    if (pendingDirtyDomains.size > 0) {
      await flushPendingMongoWrites();
    }

    return {
      hydrated: true,
      initialized: false,
      migratedDomains,
      hydratedDomains,
      pendingDirtyDomains: Array.from(pendingDirtyDomains)
    };
  };

  hydrationPromise = runHydration()
    .catch((err) => {
      recordMongoPersistError(err?.isCmsInitFailure ? 'initialization' : 'hydration', err);
      throw err;
    })
    .finally(() => {
      initInProgress = false;
      hydrationPromise = null;
    });

  return hydrationPromise;
}

async function ensureHydratedForRequest() {
  if (mongoHydrated && !isExplicitInitRequested()) return true;
  if (hydrationPromise) {
    await hydrationPromise;
    return mongoHydrated;
  }
  if (!isMongoReady()) {
    if (isExplicitInitRequested()) {
      await hydrateFromMongoIfAvailable();
    }
    return false;
  }
  await hydrateFromMongoIfAvailable();
  return mongoHydrated;
}

function getMongoPersistenceStatus() {
  return {
    hydrated: mongoHydrated,
    hydrating: Boolean(hydrationPromise),
    mongoReady: isMongoReady(),
    lastHydratedAt,
    pendingDirtyDomains: Array.from(pendingDirtyDomains),
    domainRevisions: { ...domainRevisions },
    lastError: lastMongoError
  };
}

function resetInMemoryCacheForTests() {
  if (dirtyRetryTimer) {
    clearTimeout(dirtyRetryTimer);
    dirtyRetryTimer = null;
  }
  cachedStore = null;
  cachedFileMtimeMs = null;
  cachedFileSize = null;
  mongoHydrated = false;
  hydrationPromise = null;
  lastHydratedAt = null;
  lastMongoError = null;
  dirtyRetryAttempt = 0;
  pendingDirtyDomains.clear();
  for (const k of Object.keys(lastSyncedHashes)) delete lastSyncedHashes[k];
  for (const k of Object.keys(lastKnownHashes)) delete lastKnownHashes[k];
  for (const k of Object.keys(domainRevisions)) delete domainRevisions[k];
  for (const k of Object.keys(domainWriteChains)) delete domainWriteChains[k];
}

function recordActivity({ actor, action, resourceType, resourceId = '', summary = '', status = 'success', details = null }) {
  const store = loadStore();
  const cleanStatus = ['success', 'denied', 'failed'].includes(status) ? status : 'success';
  const entry = {
    _id: 'act_' + Date.now() + '_' + crypto.randomBytes(3).toString('hex'),
    actorId: String(actor?.id || actor?.userId || actor?.uid || actor?.email || actor?.sub || 'system').slice(0, 100),
    actorEmail: String(actor?.email || actor?.sub || 'system').slice(0, 120),
    actorName: String(actor?.name || actor?.email || actor?.sub || 'System').slice(0, 100),
    actorRole: String(actor?.role || 'admin').slice(0, 30),
    action: String(action || 'update').slice(0, 60),
    resourceType: String(resourceType || 'system').slice(0, 60),
    resourceId: String(resourceId || '').slice(0, 100),
    summary: String(summary || '').slice(0, 400),
    status: cleanStatus,
    details: details && typeof details === 'object' ? details : null,
    createdAt: new Date().toISOString()
  };
  store.activityLogs.unshift(entry);
  if (store.activityLogs.length > 500) {
    store.activityLogs = store.activityLogs.slice(0, 500);
  }
  saveStore(store);
  return entry;
}

function normalizeProjectTimeline(rawTimeline, fallback = '') {
  if (rawTimeline === null || rawTimeline === '') return '';
  if (rawTimeline && typeof rawTimeline === 'object' && !Array.isArray(rawTimeline)) {
    const rangeFallback = rawTimeline.start && rawTimeline.end
      ? `${rawTimeline.start} – ${rawTimeline.end}`
      : (rawTimeline.start || (rawTimeline.current ? 'Ongoing' : ''));
    const duration = String(rawTimeline.duration || rawTimeline.year || rangeFallback || '').trim().slice(0, 80);
    const status = String(rawTimeline.status || '').trim().slice(0, 60);
    if (!duration && !status) return fallback;
    return { duration, status };
  }
  if (typeof rawTimeline === 'string') {
    return rawTimeline.trim().slice(0, 80);
  }
  return fallback;
}

function getTimelineText(project) {
  if (!project) return '';
  if (typeof project.timeline === 'string' && project.timeline.trim()) return project.timeline.trim();
  if (project.timeline && typeof project.timeline === 'object' && project.timeline.duration) {
    return String(project.timeline.duration).trim();
  }
  if (typeof project.duration === 'string' && project.duration.trim()) return project.duration.trim();
  return '';
}

function normalizeStringList(raw, maxItems = 24, maxLen = 140) {
  if (Array.isArray(raw)) {
    return raw.map((x) => String(x || '').trim().slice(0, maxLen)).filter(Boolean).slice(0, maxItems);
  }
  if (typeof raw === 'string') {
    return raw.split(/[\n,]+/).map((x) => x.trim().slice(0, maxLen)).filter(Boolean).slice(0, maxItems);
  }
  return [];
}

function normalizeTimelineSteps(raw) {
  if (!Array.isArray(raw)) return [];
  return raw
    .filter((s) => s && (s.phase || s.description || s.details || s.duration || s.date))
    .slice(0, 20)
    .map((s) => ({
      phase: String(s.phase || '').trim().slice(0, 120),
      duration: String(s.duration || s.date || '').trim().slice(0, 80),
      description: String(s.description || s.details || '').trim().slice(0, 1000)
    }))
    .filter((s) => s.phase || s.description);
}

function normalizeProjectImpact(raw) {
  if (!raw || typeof raw !== 'object') return undefined;
  const summary = String(raw.summary || '').trim().slice(0, 2000);
  const metrics = Array.isArray(raw.metrics)
    ? raw.metrics
        .filter((m) => m && (m.value || m.label))
        .slice(0, 12)
        .map((m) => ({
          value: String(m.value || '').trim().slice(0, 60),
          label: String(m.label || '').trim().slice(0, 100),
          icon: String(m.icon || '').trim().slice(0, 24)
        }))
        .filter((m) => m.value && m.label)
    : [];
  if (!summary && metrics.length === 0) return { summary: '', metrics: [] };
  return { summary, metrics };
}

function normalizeProjectCredentials(raw) {
  if (!raw || typeof raw !== 'object') return undefined;
  const adminUrl = sanitizeUrl(raw.adminUrl || '', true);
  const username = String(raw.username || '').trim().slice(0, 120);
  const password = String(raw.password || '').trim().slice(0, 120);
  const note = String(raw.note || '').trim().slice(0, 400);
  const hasCredentials = Boolean(raw.hasCredentials || adminUrl || username || password);
  return { hasCredentials, adminUrl, username, password, note };
}

function normalizeClientFeedback(raw) {
  if (!raw || typeof raw !== 'object') return undefined;
  const quote = String(raw.quote || '').trim().slice(0, 1500);
  const name = String(raw.name || raw.author || '').trim().slice(0, 100);
  const role = String(raw.role || '').trim().slice(0, 100);
  if (!quote && !name && !role) return { quote: '', name: '', author: '', role: '' };
  return { quote, name, author: name, role };
}

function asTrimmedStr(val) {
  return typeof val === 'string' ? val.trim() : '';
}

function getMissingProjectFields(project) {
  if (!project || typeof project !== 'object') return [];
  const missing = [];
  if (asTrimmedStr(project.description).length < 20) {
    missing.push({ field: 'description', label: 'Short Summary', question: 'What is a crisp 1-2 sentence summary of what this project does?' });
  }
  if (!asTrimmedStr(project.longDescription)) {
    missing.push({ field: 'longDescription', label: 'Case Study / Problem & Solution', question: 'What problem did this project solve and how did you architect the solution?' });
  }
  if (!asTrimmedStr(project.purpose)) {
    missing.push({ field: 'purpose', label: 'Project Purpose', question: 'What was the main purpose or target user goal for this project?' });
  }
  if (!asTrimmedStr(project.inspiration)) {
    missing.push({ field: 'inspiration', label: 'Inspiration', question: 'What inspired you to build this project?' });
  }
  if (!asTrimmedStr(project.personalNote)) {
    missing.push({ field: 'personalNote', label: 'Developer Note', question: 'What personal takeaway or honest developer note would you share about building it?' });
  }
  if (!Array.isArray(project.images) || project.images.length === 0) {
    missing.push({ field: 'images', label: 'Screenshots / Cover Image', question: 'Do you have real screenshots or a cover image URL to attach (you can upload via Media/Images)?' });
  }
  if (!Array.isArray(project.features) || project.features.length === 0) {
    missing.push({ field: 'features', label: 'Key Features', question: 'What are 3-5 core working features of this project?' });
  }
  if (!Array.isArray(project.challenges) || project.challenges.length === 0) {
    missing.push({ field: 'challenges', label: 'Technical Challenges', question: 'What was the toughest technical challenge and how did you solve it?' });
  }
  if (!project.links?.live || project.links.live === '#') {
    missing.push({ field: 'links.live', label: 'Live Demo URL', question: 'Is there a live deployment URL for this project, or should Live Demo remain unlinked?' });
  }
  if (!asTrimmedStr(project.role)) {
    missing.push({ field: 'role', label: 'Your Role', question: 'What was your exact role (e.g., Solo Full-Stack Developer, Backend Lead)?' });
  }
  if (!getTimelineText(project)) {
    missing.push({ field: 'timeline', label: 'Timeline / Year', question: 'When was this built (year or month range)?' });
  }
  return missing;
}

function isProjectPublished(p) {
  if (!p || typeof p !== 'object') return false;
  if (typeof p.status === 'string' && p.status.trim()) {
    return p.status.trim().toLowerCase() === 'published';
  }
  if (typeof p.published === 'boolean') {
    return p.published;
  }
  return true;
}

function normalizeProjectImages(rawImages, fallbackTitle = '', fallbackSingleUrl = '') {
  const list = [];
  if (Array.isArray(rawImages)) {
    rawImages.forEach((img, i) => {
      if (typeof img === 'string' && img.trim()) {
        const url = sanitizeUrl(img.trim(), true);
        if (url) list.push({ url, alt: String(fallbackTitle || 'Project preview').slice(0, 140), caption: '', isHero: i === 0 });
      } else if (img && typeof img === 'object' && img.url) {
        const url = sanitizeUrl(img.url, true);
        if (url) {
          list.push({
            url,
            alt: String(img.alt || fallbackTitle || 'Project preview').slice(0, 140),
            caption: String(img.caption || '').slice(0, 240),
            isHero: Boolean(img.isHero ?? i === 0)
          });
        }
      }
    });
  } else if (typeof rawImages === 'string' && rawImages.trim()) {
    const url = sanitizeUrl(rawImages.trim(), true);
    if (url) list.push({ url, alt: String(fallbackTitle || 'Project preview').slice(0, 140), caption: '', isHero: true });
  }
  if (!list.length && fallbackSingleUrl) {
    const url = sanitizeUrl(fallbackSingleUrl, true);
    if (url) list.push({ url, alt: String(fallbackTitle || 'Project preview').slice(0, 140), caption: '', isHero: true });
  }
  return list;
}

function normalizeStoredProject(raw, idx = 0) {
  if (!raw || typeof raw !== 'object') return null;
  const doc = typeof raw.toObject === 'function' ? raw.toObject() : raw;
  const title = String(doc.title || doc.name || '').trim();
  if (!title) return null;
  const slug = String(doc.slug || '').trim() || slugify(title);
  const rawStatus = typeof doc.status === 'string' ? doc.status.trim().toLowerCase() : '';
  const status = ['draft', 'published', 'archived'].includes(rawStatus)
    ? rawStatus
    : (doc.published === false ? 'draft' : 'published');
  const rawCategory = String(doc.category || 'fullstack').trim().toLowerCase();
  const category = ['fullstack', 'frontend', 'backend', 'ai', 'mobile', 'other'].includes(rawCategory)
    ? rawCategory
    : 'fullstack';
  const fallbackImg = doc.heroImage || doc.coverImage || doc.image || doc.thumbnail || '';
  const previousSlugs = Array.isArray(doc.previousSlugs)
    ? Array.from(new Set(doc.previousSlugs.map((s) => strictSlugify(s)).filter((s) => s && s !== slug))).slice(0, 8)
    : undefined;
  return {
    ...doc,
    _id: String(doc._id || doc.id || ('proj_' + slug)),
    title,
    slug,
    ...(previousSlugs?.length ? { previousSlugs } : {}),
    category,
    description: String(doc.description || doc.summary || '').trim(),
    longDescription: String(doc.longDescription || '').trim(),
    purpose: String(doc.purpose || '').trim(),
    inspiration: String(doc.inspiration || '').trim(),
    personalNote: String(doc.personalNote || '').trim(),
    role: String(doc.role || '').trim().slice(0, 100),
    duration: String(doc.duration || '').trim().slice(0, 80),
    timeline: normalizeProjectTimeline(doc.timeline, ''),
    technologies: normalizeStringList(doc.technologies, 24, 60),
    tags: normalizeStringList(doc.tags, 20, 60),
    contributions: normalizeStringList(doc.contributions, 20, 280),
    images: normalizeProjectImages(doc.images, title, fallbackImg),
    stats: {
      stars: Math.max(0, Number(doc.stats?.stars) || 0),
      forks: Math.max(0, Number(doc.stats?.forks) || 0),
      views: Math.max(0, Number(doc.stats?.views) || 0)
    },
    links: {
      live: sanitizeUrl(doc.links?.live || doc.liveUrl || '', true),
      github: sanitizeUrl(doc.links?.github || doc.githubUrl || '', false),
      demo: sanitizeUrl(doc.links?.demo || doc.demoUrl || '', true)
    },
    status,
    published: status === 'published',
    featured: parseBooleanFlag(doc.featured, false),
    order: typeof doc.order === 'number' ? doc.order : idx,
    createdAt: doc.createdAt || new Date().toISOString(),
    updatedAt: doc.updatedAt || doc.createdAt || new Date().toISOString()
  };
}

function parseValidIsoDate(raw) {
  if (!raw) return null;
  const ms = Date.parse(String(raw));
  if (!Number.isFinite(ms)) return null;
  return new Date(ms).toISOString();
}

function isBlogPublished(b) {
  if (!b || typeof b !== 'object' || b.deletedAt) return false;
  if (typeof b.status === 'string' && b.status.trim()) {
    const s = b.status.trim().toLowerCase();
    if (s === 'published') return true;
    if (s === 'scheduled') {
      const ms = Date.parse(String(b.publishedAt || ''));
      return Number.isFinite(ms) && ms <= Date.now();
    }
    if (s === 'draft' || s === 'archived') return false;
  }
  if (typeof b.published === 'boolean') return b.published;
  if (typeof b.isPublished === 'boolean') return b.isPublished;
  return true;
}

function findBlogIndex(blogs, idOrSlug) {
  const raw = String(idOrSlug || '').trim();
  if (!raw || !Array.isArray(blogs)) return -1;
  let idx = blogs.findIndex((b) => String(b._id || '') === raw || String(b.id || '') === raw);
  if (idx !== -1) return idx;
  idx = blogs.findIndex((b) => String(b.slug || '') === raw);
  if (idx !== -1) return idx;
  const lower = raw.toLowerCase();
  idx = blogs.findIndex(
    (b) =>
      String(b._id || '').toLowerCase() === lower ||
      String(b.id || '').toLowerCase() === lower ||
      String(b.slug || '').toLowerCase() === lower
  );
  if (idx !== -1) return idx;
  return blogs.findIndex(
    (b) => Array.isArray(b.previousSlugs) && b.previousSlugs.some((s) => String(s || '').toLowerCase() === lower)
  );
}

function normalizeStoredBlog(raw, idx = 0) {
  if (!raw || typeof raw !== 'object') return null;
  const doc = typeof raw.toObject === 'function' ? raw.toObject() : raw;
  const title = String(doc.title || doc.name || '').trim();
  if (!title) return null;
  const slug = strictSlugify(doc.slug) || slugify(title);
  const rawStatus = typeof doc.status === 'string' ? doc.status.trim().toLowerCase() : '';
  const status = ['draft', 'published', 'scheduled', 'archived'].includes(rawStatus)
    ? rawStatus
    : (doc.published === false || doc.isPublished === false ? 'draft' : 'published');
  const rawContent = String(doc.content || doc.body || doc.markdown || '').trim();
  let blocks = Array.isArray(doc.blocks) && doc.blocks.length ? blogContentService.normalizeBlocks(doc.blocks) : [];
  if (!blocks.length && rawContent) {
    blocks = blogContentService.migrateLegacyContentToBlocks(rawContent);
  }
  const compiledContent = blocks.length ? blogContentService.compileBlocksToMarkdown(blocks) : rawContent;
  const rawExcerpt = String(doc.excerpt || doc.summary || doc.description || '').trim();
  const excerpt =
    rawExcerpt ||
    blogContentService.extractPlainExcerptFromBlocks(blocks, 220) ||
    compiledContent.replace(/[#>*`\n]+/g, ' ').trim().slice(0, 220);
  const rawCover = doc.coverImage || doc.image || doc.thumbnail || doc.heroImage || '';
  const coverImage = sanitizeUrl(rawCover, true) || `/og-image/blog/${slug}.svg`;
  const coverImageAlt = String(doc.coverImageAlt || '').trim().slice(0, 180);
  const tags = normalizeStringList(doc.tags, 15, 60);
  const category = String(doc.category || 'engineering').trim().toLowerCase().slice(0, 40) || 'engineering';
  const calculatedRead = blogContentService.calculateReadTimeFromBlocks(blocks, compiledContent || excerpt);
  const readTimeManual = Boolean(doc.readTimeManual && Number(doc.readTime) > 0);
  const readTime = readTimeManual ? Math.max(1, Math.round(Number(doc.readTime))) : (Number(doc.readTime || doc.readingTime) || calculatedRead);
  const authorObj = doc.author && typeof doc.author === 'object' ? doc.author : null;
  const author = {
    name: String(authorObj?.name || (typeof doc.author === 'string' ? doc.author : '') || 'Ganiyu Usman (GEEOOH)').slice(0, 80),
    avatar: sanitizeUrl(authorObj?.avatar || '/assets/images/ganiyu usman.png', true),
    bio: String(authorObj?.bio || 'Full-Stack Software Engineer building scalable web applications and real-time systems.').slice(0, 300)
  };
  const createdAt = parseValidIsoDate(doc.createdAt || doc.date) || new Date().toISOString();
  const parsedPub = parseValidIsoDate(doc.publishedAt || doc.date);
  const publishedAt = status === 'published' ? (parsedPub || createdAt) : parsedPub;
  const previousSlugs = Array.isArray(doc.previousSlugs)
    ? Array.from(new Set(doc.previousSlugs.map((s) => strictSlugify(s)).filter((s) => s && s !== slug))).slice(0, 8)
    : undefined;
  return {
    ...doc,
    _id: String(doc._id || doc.id || `blog_${slug}_${idx}`),
    title: title.slice(0, 180),
    subtitle: String(doc.subtitle || '').trim().slice(0, 240),
    slug,
    ...(previousSlugs?.length ? { previousSlugs } : {}),
    excerpt: excerpt.slice(0, 400),
    content: compiledContent.slice(0, 60000),
    blocks,
    category,
    tags,
    coverImage,
    coverImageAlt,
    seoTitle: String(doc.seoTitle || '').trim().slice(0, 120),
    seoDescription: String(doc.seoDescription || '').trim().slice(0, 320),
    socialImage: sanitizeUrl(doc.socialImage || '', true),
    relatedProjects: normalizeStringList(doc.relatedProjects, 6, 120),
    relatedArticles: normalizeStringList(doc.relatedArticles, 6, 120),
    readTime,
    readTimeManual,
    author,
    status,
    published: status === 'published' || (status === 'scheduled' && isBlogPublished({ status, publishedAt })),
    featured: parseBooleanFlag(doc.featured, false),
    views: Math.max(0, Number(doc.views) || 0),
    likes: Math.max(0, Number(doc.likes) || 0),
    comments: Array.isArray(doc.comments) ? doc.comments : [],
    publishedAt,
    createdAt,
    updatedAt: parseValidIsoDate(doc.updatedAt) || createdAt
  };
}

function normalizeSkillCategory(val) {
  const raw = String(val || 'frontend').trim().toLowerCase();
  if (['frontend', 'backend', 'database', 'tools', 'devops', 'other'].includes(raw)) return raw;
  if (raw.includes('front') || raw.includes('ui') || raw.includes('css') || raw.includes('client')) return 'frontend';
  if (raw.includes('back') || raw.includes('server') || raw.includes('api') || raw.includes('node')) return 'backend';
  if (raw.includes('data') || raw.includes('sql') || raw.includes('mongo') || raw.includes('redis')) return 'database';
  if (raw.includes('devops') || raw.includes('cloud') || raw.includes('infra')) return 'devops';
  if (raw.includes('tool') || raw.includes('arch') || raw.includes('test') || raw.includes('git')) return 'tools';
  return 'other';
}

function sanitizeMaterialIconName(raw, fallback = 'code') {
  const clean = String(raw || '')
    .replace(/<[^>]*>/g, ' ')
    .trim()
    .toLowerCase()
    .replace(/[\s-]+/g, '_')
    .replace(/[^a-z0-9_]/g, '')
    .slice(0, 48);
  return clean || fallback;
}

function parseStrictTestimonialRating(val) {
  const num = typeof val === 'number' ? val : Number(String(val ?? '').trim());
  if (!Number.isFinite(num) || !Number.isInteger(num) || num < 1 || num > 5) {
    const err = new Error('Testimonial rating must be a whole number between 1 and 5.');
    err.status = 400;
    throw err;
  }
  return num;
}

function parseSkillLevel(val, fallback = 80) {
  if (val === undefined || val === null || val === '') return fallback;
  const num = typeof val === 'number' ? val : Number(String(val).trim());
  if (!Number.isFinite(num) || num < 1 || num > 100) {
    const err = new Error('Skill level must be a number between 1 and 100.');
    err.status = 400;
    throw err;
  }
  return Math.round(num);
}

function isSkillVisible(s) {
  if (!s || typeof s !== 'object' || s.deletedAt) return false;
  if (s.visible === false || s.published === false || s.active === false) return false;
  if (typeof s.status === 'string' && ['hidden', 'draft', 'inactive', 'archived'].includes(s.status.trim().toLowerCase())) {
    return false;
  }
  return true;
}

function normalizeStoredSkill(raw, idx = 0) {
  if (!raw || typeof raw !== 'object') return null;
  const doc = typeof raw.toObject === 'function' ? raw.toObject() : raw;
  const name = String(doc.name || doc.title || doc.skill || doc.label || '').trim();
  if (!name) return null;
  let parsedLevel = Number(doc.level ?? doc.proficiency ?? doc.percentage ?? doc.percent ?? doc.score ?? doc.rating);
  if (
    doc.level === undefined &&
    doc.proficiency === undefined &&
    doc.percentage === undefined &&
    doc.percent === undefined &&
    doc.rating !== undefined &&
    Number.isFinite(parsedLevel) &&
    parsedLevel <= 5
  ) {
    parsedLevel = parsedLevel * 20;
  }
  const level = Math.max(1, Math.min(100, Number.isFinite(parsedLevel) && parsedLevel > 0 ? Math.round(parsedLevel) : 80));
  const visible = isSkillVisible(doc);
  return {
    ...doc,
    _id: String(doc._id || doc.id || `sk_${slugify(name)}_${idx}`),
    name: name.slice(0, 80),
    level,
    category: normalizeSkillCategory(doc.category),
    icon: sanitizeMaterialIconName(doc.icon, 'code'),
    order: typeof doc.order === 'number' ? doc.order : idx,
    visible,
    published: visible,
    active: visible,
    status: visible ? 'active' : 'hidden'
  };
}

function isExperienceVisible(e) {
  if (!e || typeof e !== 'object' || e.deletedAt) return false;
  if (e.visible === false || e.published === false || e.active === false) return false;
  if (typeof e.status === 'string' && ['hidden', 'draft', 'inactive', 'archived'].includes(e.status.trim().toLowerCase())) {
    return false;
  }
  return true;
}

function normalizeStoredExperience(raw, idx = 0) {
  if (!raw || typeof raw !== 'object') return null;
  const doc = typeof raw.toObject === 'function' ? raw.toObject() : raw;
  const title = String(doc.title || doc.role || doc.position || '').trim();
  const organization = String(doc.organization || doc.company || doc.school || doc.institution || '').trim();
  if (!title && !organization) return null;
  const rawType = String(doc.type || 'work').trim().toLowerCase();
  let type = 'work';
  if (['education', 'school', 'degree', 'university'].includes(rawType)) type = 'education';
  else if (['certification', 'cert', 'certificate', 'award'].includes(rawType)) type = 'certification';
  const current = parseBooleanFlag(doc.current, false);
  const visible = isExperienceVisible(doc);
  return {
    ...doc,
    _id: String(doc._id || doc.id || `exp_${slugify(title || organization)}_${idx}`),
    type,
    title: (title || organization).slice(0, 120),
    organization: organization.slice(0, 120),
    location: String(doc.location || '').trim().slice(0, 100),
    startDate: String(doc.startDate || doc.from || '').slice(0, 30),
    endDate: current ? '' : String(doc.endDate || doc.to || '').slice(0, 30),
    current,
    description: String(doc.description || doc.summary || '').trim().slice(0, 2000),
    skills: normalizeStringList(doc.skills || doc.technologies, 20, 60),
    achievements: Array.isArray(doc.achievements)
      ? doc.achievements.map((a) => String(a || '').trim()).filter(Boolean).slice(0, 15)
      : String(doc.achievements || '').split(/\n+/).map((a) => a.trim()).filter(Boolean).slice(0, 15),
    color: String(doc.color || '').trim().slice(0, 30),
    order: typeof doc.order === 'number' ? doc.order : idx,
    visible,
    published: visible,
    active: visible,
    status: visible ? 'active' : 'hidden'
  };
}

function isTestimonialVisible(t) {
  if (!t || typeof t !== 'object' || t.deletedAt) return false;
  if (t.approved === false || t.visible === false || t.published === false) return false;
  if (typeof t.status === 'string' && t.status.trim()) {
    const s = t.status.trim().toLowerCase();
    return ['approved', 'published', 'active', 'visible'].includes(s);
  }
  return true;
}

function normalizeStoredTestimonial(raw, idx = 0) {
  if (!raw || typeof raw !== 'object') return null;
  const doc = typeof raw.toObject === 'function' ? raw.toObject() : raw;
  const name = String(doc.name || doc.author || doc.clientName || doc.client || doc.fullName || '').trim();
  const quote = String(doc.quote || doc.content || doc.text || doc.message || doc.testimonial || doc.feedback || doc.comment || '').trim();
  if (!name && !quote) return null;
  const rawStatus = typeof doc.status === 'string' ? doc.status.trim().toLowerCase() : '';
  let status = 'approved';
  if (rawStatus === 'pending') status = 'pending';
  else if (['hidden', 'draft', 'rejected', 'archived'].includes(rawStatus) || doc.approved === false || doc.visible === false || doc.published === false) {
    status = 'hidden';
  }
  const rawMetrics = Array.isArray(doc.impact?.metrics)
    ? doc.impact.metrics
    : (Array.isArray(doc.impact) ? doc.impact : (Array.isArray(doc.metrics) ? doc.metrics : []));
  const rawRating = Number(doc.rating);
  const rating = Number.isFinite(rawRating) && rawRating >= 1 && rawRating <= 5 ? Math.round(rawRating) : 5;
  return {
    ...doc,
    _id: String(doc._id || doc.id || `tm_${slugify(name || 'client')}_${idx}`),
    name: (name || 'Client').slice(0, 100),
    role: String(doc.role || doc.position || doc.title || doc.jobTitle || '').trim().slice(0, 100),
    company: String(doc.company || doc.organization || doc.org || '').trim().slice(0, 100),
    quote: quote.slice(0, 1500),
    rating,
    impact: {
      metrics: rawMetrics.filter((m) => m && m.value && m.label).slice(0, 4)
    },
    status,
    approved: status === 'approved',
    visible: status === 'approved',
    published: status === 'approved',
    featured: parseBooleanFlag(doc.featured, false),
    order: typeof doc.order === 'number' ? doc.order : idx,
    createdAt: doc.createdAt || new Date().toISOString()
  };
}

function decorateProject(p) {
  const missingFields = getMissingProjectFields(p);
  return {
    ...p,
    missingFields,
    completenessScore: Math.round(((11 - missingFields.length) / 11) * 100)
  };
}

function findProjectIndex(projects, idOrSlug) {
  const raw = String(idOrSlug || '').trim();
  if (!raw || !Array.isArray(projects)) return -1;
  let idx = projects.findIndex((p) => String(p._id || '') === raw || String(p.id || '') === raw);
  if (idx !== -1) return idx;
  idx = projects.findIndex((p) => String(p.slug || '') === raw);
  if (idx !== -1) return idx;
  const lower = raw.toLowerCase();
  idx = projects.findIndex(
    (p) =>
      String(p._id || '').toLowerCase() === lower ||
      String(p.id || '').toLowerCase() === lower ||
      String(p.slug || '').toLowerCase() === lower
  );
  if (idx !== -1) return idx;
  return projects.findIndex(
    (p) => Array.isArray(p.previousSlugs) && p.previousSlugs.some((s) => String(s || '').toLowerCase() === lower)
  );
}

// ===== PROJECTS CRUD =====
function listProjects({ includeDrafts = false, category, featured } = {}) {
  const store = loadStore();
  let items = store.projects.slice();
  if (!includeDrafts) {
    items = items.filter(isProjectPublished);
  }
  if (category && category !== 'all') {
    items = items.filter((p) => String(p.category || '').toLowerCase() === String(category).toLowerCase());
  }
  if (typeof featured === 'boolean') {
    items = items.filter((p) => Boolean(p.featured) === featured);
  }
  items.sort((a, b) => (a.order ?? 999) - (b.order ?? 999) || new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());
  return items.map(decorateProject);
}

function getProjectBySlugOrId(idOrSlug, { includeDrafts = false, incrementViews = false } = {}) {
  const store = loadStore();
  const idx = findProjectIndex(store.projects, idOrSlug);
  if (idx === -1) return null;
  const proj = store.projects[idx];
  if (!includeDrafts && !isProjectPublished(proj)) return null;
  if (incrementViews) {
    proj.stats = { ...(proj.stats || { stars: 0, forks: 0, views: 0 }), views: Number(proj.stats?.views || 0) + 1 };
    saveStore(store);
  }
  return decorateProject(proj);
}

function upsertSyncedProject(raw) {
  const store = loadStore();
  const norm = normalizeStoredProject(raw, store.projects.length);
  if (!norm) return null;
  let idx = findProjectIndex(store.projects, norm._id);
  if (idx === -1 && norm.slug) {
    idx = findProjectIndex(store.projects, norm.slug);
  }
  if (idx === -1) {
    store.projects.push(norm);
    saveStore(store);
    return decorateProject(norm);
  }
  const existing = store.projects[idx];
  const merged = {
    ...existing,
    ...norm,
    _id: String(existing._id || norm._id)
  };
  store.projects[idx] = merged;
  saveStore(store);
  return decorateProject(merged);
}

function createProject(input = {}, actor = null) {
  const store = loadStore();
  const title = String(input.title || '').trim();
  if (!title) {
    const err = new Error('Project title is required.');
    err.status = 400;
    throw err;
  }
  let baseSlug = input.slug !== undefined && String(input.slug).trim() ? strictSlugify(input.slug) : strictSlugify(title);
  if (!baseSlug) {
    if (input.slug !== undefined && String(input.slug).trim()) {
      const err = new Error('Slug must contain letters or numbers.');
      err.status = 400;
      throw err;
    }
    baseSlug = slugify(title);
  }
  let slug = baseSlug;
  let counter = 2;
  while (store.projects.some((p) => String(p.slug || '').toLowerCase() === slug.toLowerCase())) {
    slug = `${baseSlug}-${counter++}`;
  }

  const liveUrl = validateOptionalUrl(input.links?.live, 'Live URL', true);
  const githubUrl = validateOptionalUrl(input.links?.github, 'GitHub URL', false);
  const demoUrl = validateOptionalUrl(input.links?.demo, 'Demo URL', true);

  const now = new Date().toISOString();
  const normalizedImpact = normalizeProjectImpact(input.impact);
  const normalizedCredentials = normalizeProjectCredentials(input.credentials);
  const normalizedFeedback = normalizeClientFeedback(input.clientFeedback);
  const status = ['draft', 'published', 'archived'].includes(input.status)
    ? input.status
    : (input.published === true ? 'published' : 'draft');

  const project = {
    _id: 'proj_' + Date.now() + '_' + crypto.randomBytes(3).toString('hex'),
    title: title.slice(0, 140),
    slug,
    category: ['fullstack', 'frontend', 'backend', 'ai', 'mobile', 'other'].includes(input.category) ? input.category : 'fullstack',
    description: String(input.description || '').trim().slice(0, 500),
    longDescription: String(input.longDescription || '').trim().slice(0, 10000),
    purpose: String(input.purpose || '').trim().slice(0, 1500),
    inspiration: String(input.inspiration || '').trim().slice(0, 1500),
    personalNote: String(input.personalNote || '').trim().slice(0, 1500),
    technologies: normalizeStringList(input.technologies, 24, 60),
    tags: normalizeStringList(input.tags, 20, 60),
    contributions: normalizeStringList(input.contributions, 20, 280),
    features: Array.isArray(input.features) ? input.features.slice(0, 20) : [],
    challenges: Array.isArray(input.challenges) ? input.challenges.slice(0, 15) : [],
    timelineSteps: normalizeTimelineSteps(input.timelineSteps),
    ...(normalizedImpact ? { impact: normalizedImpact } : {}),
    ...(normalizedCredentials ? { credentials: normalizedCredentials } : {}),
    ...(normalizedFeedback ? { clientFeedback: normalizedFeedback } : {}),
    images: Array.isArray(input.images)
      ? input.images
          .filter((img) => img && img.url)
          .map((img, i) => ({
            url: sanitizeUrl(img.url, true),
            alt: String(img.alt || title).slice(0, 140),
            caption: String(img.caption || '').slice(0, 240),
            isHero: Boolean(img.isHero ?? i === 0)
          }))
          .filter((img) => img.url)
      : [],
    stats: {
      stars: Math.max(0, Number(input.stats?.stars) || 0),
      forks: Math.max(0, Number(input.stats?.forks) || 0),
      views: Math.max(0, Number(input.stats?.views) || 0)
    },
    links: {
      live: liveUrl,
      github: githubUrl,
      demo: demoUrl
    },
    timeline: normalizeProjectTimeline(input.timeline, ''),
    role: String(input.role || '').trim().slice(0, 100),
    duration: String(input.duration || '').trim().slice(0, 80),
    repoName: String(input.repoName || '').trim().slice(0, 120),
    status,
    published: status === 'published',
    featured: parseBooleanFlag(input.featured, false),
    order: typeof input.order === 'number' ? input.order : store.projects.length,
    createdAt: now,
    updatedAt: now
  };
  store.projects.push(project);
  saveStore(store);
  recordActivity({
    actor,
    action: 'create',
    resourceType: 'project',
    resourceId: project._id,
    summary: `Created project "${project.title}" (${project.status})`
  });
  return decorateProject(project);
}

function updateProject(idOrSlug, patch = {}, actor = null) {
  const store = loadStore();
  const idx = findProjectIndex(store.projects, idOrSlug);
  if (idx === -1) return null;
  const cur = store.projects[idx];
  const next = { ...cur };

  if (patch.title !== undefined) {
    const cleanTitle = String(patch.title || '').trim();
    if (!cleanTitle) {
      const err = new Error('Project title cannot be empty.');
      err.status = 400;
      throw err;
    }
    next.title = cleanTitle.slice(0, 140);
  }
  if (typeof patch.slug === 'string' && patch.slug.trim()) {
    const candidate = strictSlugify(patch.slug);
    if (!candidate) {
      const err = new Error('Slug must contain letters or numbers.');
      err.status = 400;
      throw err;
    }
    if (store.projects.some((p, i) => i !== idx && String(p.slug || '').toLowerCase() === candidate.toLowerCase())) {
      const err = new Error(`A project with slug "${candidate}" already exists.`);
      err.status = 409;
      throw err;
    }
    if (candidate !== cur.slug) {
      const prev = Array.isArray(cur.previousSlugs) ? cur.previousSlugs.slice() : [];
      if (cur.slug && !prev.includes(cur.slug)) prev.unshift(cur.slug);
      next.previousSlugs = prev.filter((s) => s && s !== candidate).slice(0, 8);
    }
    next.slug = candidate;
  }
  if (['fullstack', 'frontend', 'backend', 'ai', 'mobile', 'other'].includes(patch.category)) {
    next.category = patch.category;
  }
  if (typeof patch.description === 'string') next.description = patch.description.trim().slice(0, 500);
  if (typeof patch.longDescription === 'string') next.longDescription = patch.longDescription.trim().slice(0, 10000);
  if (typeof patch.purpose === 'string') next.purpose = patch.purpose.trim().slice(0, 1500);
  if (typeof patch.inspiration === 'string') next.inspiration = patch.inspiration.trim().slice(0, 1500);
  if (typeof patch.personalNote === 'string') next.personalNote = patch.personalNote.trim().slice(0, 1500);
  if (patch.technologies !== undefined) {
    next.technologies = normalizeStringList(patch.technologies, 24, 60);
  }
  if (patch.tags !== undefined) {
    next.tags = normalizeStringList(patch.tags, 20, 60);
  }
  if (patch.contributions !== undefined) {
    next.contributions = normalizeStringList(patch.contributions, 20, 280);
  }
  if (Array.isArray(patch.features)) next.features = patch.features.slice(0, 20);
  if (Array.isArray(patch.challenges)) next.challenges = patch.challenges.slice(0, 15);
  if (Array.isArray(patch.timelineSteps)) {
    next.timelineSteps = normalizeTimelineSteps(patch.timelineSteps);
  }
  if (patch.impact !== undefined) {
    const normalizedImpact = normalizeProjectImpact(patch.impact);
    if (normalizedImpact) next.impact = normalizedImpact;
  }
  if (patch.credentials !== undefined) {
    const normalizedCredentials = normalizeProjectCredentials(patch.credentials);
    if (normalizedCredentials) next.credentials = normalizedCredentials;
  }
  if (patch.clientFeedback !== undefined) {
    const normalizedFeedback = normalizeClientFeedback(patch.clientFeedback);
    if (normalizedFeedback) next.clientFeedback = normalizedFeedback;
  }
  if (Array.isArray(patch.images)) {
    next.images = patch.images
      .filter((img) => img && img.url)
      .map((img, i) => ({
        url: sanitizeUrl(img.url, true),
        alt: String(img.alt || next.title).slice(0, 140),
        caption: String(img.caption || '').slice(0, 240),
        isHero: Boolean(img.isHero ?? i === 0)
      }))
      .filter((img) => img.url);
  }
  if (patch.stats && typeof patch.stats === 'object') {
    next.stats = {
      stars: patch.stats.stars !== undefined ? Math.max(0, Number(patch.stats.stars) || 0) : (cur.stats?.stars || 0),
      forks: patch.stats.forks !== undefined ? Math.max(0, Number(patch.stats.forks) || 0) : (cur.stats?.forks || 0),
      views: patch.stats.views !== undefined ? Math.max(0, Number(patch.stats.views) || 0) : (cur.stats?.views || 0)
    };
  }
  if (patch.links && typeof patch.links === 'object') {
    next.links = {
      live: patch.links.live !== undefined ? validateOptionalUrl(patch.links.live, 'Live URL', true) : (cur.links?.live || ''),
      github: patch.links.github !== undefined ? validateOptionalUrl(patch.links.github, 'GitHub URL', false) : (cur.links?.github || ''),
      demo: patch.links.demo !== undefined ? validateOptionalUrl(patch.links.demo, 'Demo URL', true) : (cur.links?.demo || '')
    };
  }
  if (patch.timeline !== undefined) {
    next.timeline = normalizeProjectTimeline(patch.timeline, '');
  }
  if (typeof patch.role === 'string') next.role = patch.role.trim().slice(0, 100);
  if (typeof patch.duration === 'string') next.duration = patch.duration.trim().slice(0, 80);
  if (typeof patch.repoName === 'string') next.repoName = patch.repoName.trim().slice(0, 120);
  if (['draft', 'published', 'archived'].includes(patch.status)) {
    next.status = patch.status;
    next.published = patch.status === 'published';
  }
  const parsedFeatured = parseOptionalBoolean(patch.featured);
  if (parsedFeatured !== undefined) next.featured = parsedFeatured;
  if (typeof patch.order === 'number') next.order = patch.order;
  next.updatedAt = new Date().toISOString();

  store.projects[idx] = next;
  saveStore(store);
  recordActivity({
    actor,
    action: 'update',
    resourceType: 'project',
    resourceId: next._id,
    summary: `Updated project "${next.title}"`
  });
  return decorateProject(next);
}

function deleteProject(idOrSlug, actor = null) {
  const store = loadStore();
  const idx = findProjectIndex(store.projects, idOrSlug);
  if (idx === -1) return null;
  const [removed] = store.projects.splice(idx, 1);
  saveStore(store);
  recordActivity({
    actor,
    action: 'delete',
    resourceType: 'project',
    resourceId: removed._id,
    summary: `Deleted project "${removed.title}"`
  });
  return removed;
}

function reorderProjects(orderedIds = [], actor = null) {
  const store = loadStore();
  const map = new Map((Array.isArray(orderedIds) ? orderedIds : []).map((id, idx) => [String(id), idx]));
  store.projects.forEach((p, fallback) => {
    if (map.has(String(p._id))) p.order = map.get(String(p._id));
    else if (map.has(String(p.slug))) p.order = map.get(String(p.slug));
    else p.order = map.size + fallback;
  });
  store.projects.sort((a, b) => a.order - b.order);
  store.projects.forEach((p, i) => { p.order = i; });
  saveStore(store);
  recordActivity({ actor, action: 'reorder', resourceType: 'project', summary: 'Reordered projects' });
  return store.projects.map(decorateProject);
}

// ===== BLOGS & LIKES CRUD =====
function getBlogLikeCount(store, blog) {
  const bucket = store.blogLikes[blog._id];
  if (bucket && typeof bucket === 'object') {
    const trackedCount = Object.keys(bucket).length;
    const baseOffset = Number(blog.likesSeedOffset || 0);
    return Math.max(0, trackedCount + baseOffset);
  }
  return Math.max(0, Number(blog.likes || 0));
}

function decorateBlog(store, blog, visitorHash = '') {
  const norm = normalizeStoredBlog(blog) || blog;
  const likeBucket = store.blogLikes[norm._id] || {};
  const hasDynamicLikes = Object.keys(likeBucket).length > 0 || norm.likesSeedOffset !== undefined;
  const totalLikes = hasDynamicLikes
    ? Math.max(0, Object.keys(likeBucket).length + Number(norm.likesSeedOffset ?? norm.likes ?? 0))
    : Math.max(0, Number(norm.likes || 0));
  const liked = Boolean(visitorHash && likeBucket[visitorHash]);
  const comments = Array.isArray(norm.comments) ? norm.comments : [];
  return {
    ...norm,
    likes: totalLikes,
    liked,
    commentsCount: comments.filter((c) => c && c.approved !== false).length
  };
}

function listBlogs({ includeDrafts = false, category, tag, search, featured, page = 1, limit = 20, visitorHash = '' } = {}) {
  const store = loadStore();
  let items = store.blogs.slice();
  if (!includeDrafts) {
    items = items.filter(isBlogPublished);
  }
  if (typeof featured === 'boolean') {
    items = items.filter((b) => Boolean(b.featured) === featured);
  }
  if (category && category !== 'all') {
    items = items.filter((b) => String(b.category || '').toLowerCase() === String(category).toLowerCase());
  }
  if (tag) {
    const tLow = String(tag).toLowerCase();
    items = items.filter((b) => (Array.isArray(b.tags) ? b.tags : []).some((x) => String(x).toLowerCase() === tLow));
  }
  if (search) {
    const q = String(search).toLowerCase().trim();
    items = items.filter(
      (b) =>
        (b.title || '').toLowerCase().includes(q) ||
        (b.subtitle || '').toLowerCase().includes(q) ||
        (b.excerpt || '').toLowerCase().includes(q) ||
        (b.category || '').toLowerCase().includes(q) ||
        (Array.isArray(b.tags) ? b.tags : []).some((x) => String(x).toLowerCase().includes(q))
    );
  }
  items.sort((a, b) => new Date(b.publishedAt || b.createdAt).getTime() - new Date(a.publishedAt || a.createdAt).getTime());

  const total = items.length;
  const safeLimit = Math.max(1, Math.min(100, Number(limit) || 20));
  const safePage = Math.max(1, Number(page) || 1);
  const start = (safePage - 1) * safeLimit;
  const paged = items.slice(start, start + safeLimit).map((b) => decorateBlog(store, b, visitorHash));
  return {
    blogs: paged,
    total,
    page: safePage,
    pages: Math.max(1, Math.ceil(total / safeLimit))
  };
}

function getBlogBySlugOrId(idOrSlug, { includeDrafts = false, incrementViews = false, visitorHash = '' } = {}) {
  const store = loadStore();
  const idx = findBlogIndex(store.blogs, idOrSlug);
  if (idx === -1) return null;
  const blog = store.blogs[idx];
  if (!includeDrafts && !isBlogPublished(blog)) return null;
  if (incrementViews) {
    blog.views = Number(blog.views || 0) + 1;
    saveStore(store);
  }
  return decorateBlog(store, blog, visitorHash);
}

function upsertSyncedBlog(raw) {
  const store = loadStore();
  const norm = normalizeStoredBlog(raw, store.blogs.length);
  if (!norm) return null;
  let idx = findBlogIndex(store.blogs, norm._id);
  if (idx === -1 && norm.slug) {
    idx = findBlogIndex(store.blogs, norm.slug);
  }
  if (idx === -1) {
    store.blogs.unshift(norm);
    saveStore(store);
    return decorateBlog(store, norm);
  }
  const existing = store.blogs[idx];
  const merged = {
    ...existing,
    ...norm,
    _id: String(existing._id || norm._id)
  };
  store.blogs[idx] = merged;
  saveStore(store);
  return decorateBlog(store, merged);
}

function createBlog(input = {}, actor = null) {
  const store = loadStore();
  const title = String(input.title || '').trim();
  if (!title) {
    const err = new Error('Blog title is required.');
    err.status = 400;
    throw err;
  }

  let blocks = Array.isArray(input.blocks) ? blogContentService.normalizeBlocks(input.blocks) : [];
  const rawContent = String(input.content || '').trim();
  if (!blocks.length && rawContent) {
    blocks = blogContentService.migrateLegacyContentToBlocks(rawContent);
  }
  const compiledContent = blocks.length ? blogContentService.compileBlocksToMarkdown(blocks) : rawContent;
  if (!blocks.length && !compiledContent) {
    const err = new Error('Article needs at least one structured content block.');
    err.status = 400;
    throw err;
  }

  let baseSlug = input.slug !== undefined && String(input.slug).trim() ? strictSlugify(input.slug) : strictSlugify(title);
  if (!baseSlug) {
    if (input.slug !== undefined && String(input.slug).trim()) {
      const err = new Error('Slug must contain letters or numbers.');
      err.status = 400;
      throw err;
    }
    baseSlug = slugify(title);
  }
  let slug = baseSlug;
  let counter = 2;
  while (store.blogs.some((b) => String(b.slug || '').toLowerCase() === slug.toLowerCase())) {
    slug = `${baseSlug}-${counter++}`;
  }

  const now = new Date().toISOString();
  const status = ['draft', 'published', 'scheduled', 'archived'].includes(input.status) ? input.status : 'draft';
  const parsedPublishedAt = parseValidIsoDate(input.publishedAt);
  if (status === 'scheduled' && !parsedPublishedAt) {
    const err = new Error('Scheduled posts require a valid publish date and time.');
    err.status = 400;
    throw err;
  }

  const coverImage = input.coverImage ? validateOptionalUrl(input.coverImage, 'Cover image', true) : `/og-image/blog/${slug}.svg`;
  const socialImage = input.socialImage ? validateOptionalUrl(input.socialImage, 'Social image', true) : '';
  const authorAvatar = input.author?.avatar
    ? validateOptionalUrl(input.author.avatar, 'Author avatar', true)
    : sanitizeUrl(store.settings.heroSection?.profileImage || '/assets/images/ganiyu usman.png', true);

  const excerptFallback =
    blogContentService.extractPlainExcerptFromBlocks(blocks, 220) ||
    compiledContent.replace(/[#>*`\n]+/g, ' ').trim().slice(0, 220);

  const calculatedRead = blogContentService.calculateReadTimeFromBlocks(blocks, compiledContent || excerptFallback);
  const readTimeManual = Boolean(input.readTimeManual && Number(input.readTime) > 0);
  const readTime = readTimeManual ? Math.max(1, Math.round(Number(input.readTime))) : calculatedRead;

  const publishedAt = status === 'published' ? (parsedPublishedAt || now) : parsedPublishedAt;

  const blog = {
    _id: 'blog_' + Date.now() + '_' + crypto.randomBytes(3).toString('hex'),
    title: title.slice(0, 180),
    subtitle: String(input.subtitle || '').trim().slice(0, 240),
    slug,
    excerpt: String(input.excerpt || excerptFallback).trim().slice(0, 400),
    content: compiledContent.slice(0, 60000),
    blocks,
    category: String(input.category || 'engineering').trim().toLowerCase().slice(0, 40) || 'engineering',
    tags: normalizeStringList(input.tags, 15, 60),
    coverImage: coverImage || `/og-image/blog/${slug}.svg`,
    coverImageAlt: String(input.coverImageAlt || '').trim().slice(0, 180),
    seoTitle: String(input.seoTitle || '').trim().slice(0, 120),
    seoDescription: String(input.seoDescription || '').trim().slice(0, 320),
    socialImage,
    relatedProjects: normalizeStringList(input.relatedProjects, 6, 120),
    relatedArticles: normalizeStringList(input.relatedArticles, 6, 120),
    readTime,
    readTimeManual,
    author: {
      name: String(input.author?.name || store.settings.heroSection?.title || 'Ganiyu Usman (GEEOOH)').trim().slice(0, 80),
      avatar: authorAvatar || '/assets/images/ganiyu usman.png',
      bio: String(input.author?.bio || 'Full-Stack Software Engineer building scalable web applications and real-time systems.').trim().slice(0, 300)
    },
    status,
    published: status === 'published' || (status === 'scheduled' && isBlogPublished({ status, publishedAt })),
    featured: parseBooleanFlag(input.featured, false),
    views: 0,
    likes: 0,
    likesSeedOffset: 0,
    comments: [],
    publishedAt,
    createdAt: now,
    updatedAt: now
  };
  store.blogs.unshift(blog);
  saveStore(store);
  recordActivity({
    actor,
    action: 'create',
    resourceType: 'blog',
    resourceId: blog._id,
    summary: `Created blog post "${blog.title}" (${blog.status})`
  });
  return decorateBlog(store, blog);
}

function updateBlog(idOrSlug, patch = {}, actor = null) {
  const store = loadStore();
  const idx = findBlogIndex(store.blogs, idOrSlug);
  if (idx === -1) return null;
  const cur = normalizeStoredBlog(store.blogs[idx], idx) || store.blogs[idx];
  const next = { ...cur };

  if (patch.title !== undefined) {
    const cleanTitle = String(patch.title || '').trim();
    if (!cleanTitle) {
      const err = new Error('Blog title cannot be empty.');
      err.status = 400;
      throw err;
    }
    next.title = cleanTitle.slice(0, 180);
  }
  if (typeof patch.subtitle === 'string') {
    next.subtitle = patch.subtitle.trim().slice(0, 240);
  }
  if (typeof patch.slug === 'string' && patch.slug.trim()) {
    const candidate = strictSlugify(patch.slug);
    if (!candidate) {
      const err = new Error('Slug must contain letters or numbers.');
      err.status = 400;
      throw err;
    }
    if (store.blogs.some((b, i) => i !== idx && String(b.slug || '').toLowerCase() === candidate.toLowerCase())) {
      const err = new Error(`An article with slug "${candidate}" already exists.`);
      err.status = 409;
      throw err;
    }
    if (candidate !== cur.slug) {
      const prev = Array.isArray(cur.previousSlugs) ? cur.previousSlugs.slice() : [];
      if (cur.slug && !prev.includes(cur.slug)) prev.unshift(cur.slug);
      next.previousSlugs = prev.filter((s) => s && s !== candidate).slice(0, 8);
      if (cur.coverImage === `/og-image/blog/${cur.slug}.svg`) {
        next.coverImage = `/og-image/blog/${candidate}.svg`;
      }
    }
    next.slug = candidate;
  }

  let blocksUpdated = false;
  if (Array.isArray(patch.blocks)) {
    const normBlocks = blogContentService.normalizeBlocks(patch.blocks);
    if (!normBlocks.length) {
      const err = new Error('Article must contain at least one valid content block.');
      err.status = 400;
      throw err;
    }
    next.blocks = normBlocks;
    next.content = blogContentService.compileBlocksToMarkdown(normBlocks);
    blocksUpdated = true;
  } else if (typeof patch.content === 'string') {
    const rawC = patch.content.trim();
    if (!rawC) {
      const err = new Error('Article content cannot be empty.');
      err.status = 400;
      throw err;
    }
    const migrated = blogContentService.migrateLegacyContentToBlocks(rawC);
    next.blocks = migrated;
    next.content = migrated.length ? blogContentService.compileBlocksToMarkdown(migrated) : rawC.slice(0, 60000);
    blocksUpdated = true;
  }

  if (typeof patch.excerpt === 'string') {
    const cleanEx = patch.excerpt.trim().slice(0, 400);
    next.excerpt =
      cleanEx ||
      blogContentService.extractPlainExcerptFromBlocks(next.blocks || [], 220) ||
      String(next.content || '').replace(/[#>*`\n]+/g, ' ').trim().slice(0, 220);
  } else if (blocksUpdated && !next.excerpt) {
    next.excerpt = blogContentService.extractPlainExcerptFromBlocks(next.blocks || [], 220);
  }

  if (typeof patch.category === 'string' && patch.category.trim()) {
    next.category = patch.category.trim().toLowerCase().slice(0, 40);
  }
  if (patch.tags !== undefined) {
    next.tags = normalizeStringList(patch.tags, 15, 60);
  }
  if (patch.coverImage !== undefined) {
    const rawCov = String(patch.coverImage || '').trim();
    next.coverImage = rawCov ? validateOptionalUrl(rawCov, 'Cover image', true) : `/og-image/blog/${next.slug}.svg`;
  }
  if (typeof patch.coverImageAlt === 'string') {
    next.coverImageAlt = patch.coverImageAlt.trim().slice(0, 180);
  }
  if (typeof patch.seoTitle === 'string') {
    next.seoTitle = patch.seoTitle.trim().slice(0, 120);
  }
  if (typeof patch.seoDescription === 'string') {
    next.seoDescription = patch.seoDescription.trim().slice(0, 320);
  }
  if (patch.socialImage !== undefined) {
    const rawSoc = String(patch.socialImage || '').trim();
    next.socialImage = rawSoc ? validateOptionalUrl(rawSoc, 'Social image', true) : '';
  }
  if (patch.relatedProjects !== undefined) {
    next.relatedProjects = normalizeStringList(patch.relatedProjects, 6, 120);
  }
  if (patch.relatedArticles !== undefined) {
    next.relatedArticles = normalizeStringList(patch.relatedArticles, 6, 120);
  }
  if (patch.author && typeof patch.author === 'object') {
    next.author = {
      name: patch.author.name !== undefined ? String(patch.author.name || '').trim().slice(0, 80) || cur.author.name : cur.author.name,
      avatar:
        patch.author.avatar !== undefined
          ? (String(patch.author.avatar || '').trim() ? validateOptionalUrl(patch.author.avatar, 'Author avatar', true) : '/assets/images/ganiyu usman.png')
          : cur.author.avatar,
      bio: patch.author.bio !== undefined ? String(patch.author.bio || '').trim().slice(0, 300) : cur.author.bio
    };
  }

  const parsedFeatured = parseOptionalBoolean(patch.featured);
  if (parsedFeatured !== undefined) next.featured = parsedFeatured;

  if (patch.publishedAt !== undefined) {
    if (patch.publishedAt === null || patch.publishedAt === '') {
      next.publishedAt = null;
    } else {
      const validIso = parseValidIsoDate(patch.publishedAt);
      if (!validIso) {
        const err = new Error('Invalid publish date/time.');
        err.status = 400;
        throw err;
      }
      next.publishedAt = validIso;
    }
  }

  if (['draft', 'published', 'scheduled', 'archived'].includes(patch.status)) {
    next.status = patch.status;
    if (next.status === 'scheduled' && !next.publishedAt) {
      const err = new Error('Scheduled posts require a valid publish date and time.');
      err.status = 400;
      throw err;
    }
    if (next.status === 'published' && !next.publishedAt) {
      next.publishedAt = new Date().toISOString();
    }
  }

  if (patch.readTimeManual !== undefined) {
    next.readTimeManual = parseBooleanFlag(patch.readTimeManual, Boolean(cur.readTimeManual));
  }
  if (patch.readTime !== undefined && next.readTimeManual) {
    next.readTime = Math.max(1, Math.round(Number(patch.readTime) || 1));
  } else if (!next.readTimeManual && (blocksUpdated || patch.readTimeManual !== undefined)) {
    next.readTime = blogContentService.calculateReadTimeFromBlocks(next.blocks || [], next.content);
  } else if (patch.readTime !== undefined && Number(patch.readTime) > 0 && patch.readTimeManual === undefined && cur.readTimeManual) {
    next.readTime = Math.max(1, Math.round(Number(patch.readTime)));
  } else if (!next.readTime) {
    next.readTime = blogContentService.calculateReadTimeFromBlocks(next.blocks || [], next.content);
  }

  next.published = next.status === 'published' || (next.status === 'scheduled' && isBlogPublished(next));
  next.updatedAt = new Date().toISOString();
  store.blogs[idx] = next;
  saveStore(store);
  recordActivity({
    actor,
    action: 'update',
    resourceType: 'blog',
    resourceId: next._id,
    summary: `Updated blog post "${next.title}" (${next.status})`
  });
  return decorateBlog(store, next);
}

function deleteBlog(idOrSlug, actor = null) {
  const store = loadStore();
  const idx = findBlogIndex(store.blogs, idOrSlug);
  if (idx === -1) return null;
  const [removed] = store.blogs.splice(idx, 1);
  delete store.blogLikes[removed._id];
  saveStore(store);
  recordActivity({
    actor,
    action: 'delete',
    resourceType: 'blog',
    resourceId: removed._id,
    summary: `Deleted blog post "${removed.title}"`
  });
  return removed;
}

function toggleBlogLike(idOrSlug, visitorHash, desiredAction = 'toggle') {
  const store = loadStore();
  const idx = findBlogIndex(store.blogs, idOrSlug);
  if (idx === -1) return null;
  const blog = store.blogs[idx];
  if (!isBlogPublished(blog)) return null;
  if (!visitorHash) throw new Error('Visitor identifier required');

  if (!store.blogLikes[blog._id] || typeof store.blogLikes[blog._id] !== 'object') {
    store.blogLikes[blog._id] = {};
  }
  if (blog.likesSeedOffset === undefined) {
    blog.likesSeedOffset = Math.max(0, Number(blog.likes || 0));
  }
  const bucket = store.blogLikes[blog._id];
  const alreadyLiked = Boolean(bucket[visitorHash]);
  let liked = alreadyLiked;

  if (desiredAction === 'like' && !alreadyLiked) {
    bucket[visitorHash] = { createdAt: new Date().toISOString() };
    liked = true;
  } else if (desiredAction === 'unlike' && alreadyLiked) {
    delete bucket[visitorHash];
    liked = false;
  } else if (desiredAction === 'toggle') {
    if (alreadyLiked) {
      delete bucket[visitorHash];
      liked = false;
    } else {
      bucket[visitorHash] = { createdAt: new Date().toISOString() };
      liked = true;
    }
  }

  const totalLikes = Math.max(0, Object.keys(bucket).length + Number(blog.likesSeedOffset || 0));
  blog.likes = totalLikes;
  saveStore(store);
  return { blogId: blog._id, slug: blog.slug, likes: totalLikes, liked };
}

function resetBlogLikes(idOrSlug, actor = null) {
  const store = loadStore();
  const idx = findBlogIndex(store.blogs, idOrSlug);
  if (idx === -1) return null;
  const blog = store.blogs[idx];
  store.blogLikes[blog._id] = {};
  blog.likesSeedOffset = 0;
  blog.likes = 0;
  saveStore(store);
  recordActivity({
    actor,
    action: 'moderate_likes',
    resourceType: 'blog',
    resourceId: blog._id,
    summary: `Reset likes count on blog "${blog.title}"`
  });
  return decorateBlog(store, blog);
}

function addBlogComment(idOrSlug, { name, email, content }) {
  const store = loadStore();
  const idx = findBlogIndex(store.blogs, idOrSlug);
  if (idx === -1) return null;
  const blog = store.blogs[idx];
  if (!isBlogPublished(blog)) return null;

  const cleanName = String(name || '').trim().slice(0, 80);
  const cleanEmail = String(email || '').trim().toLowerCase().slice(0, 140);
  const cleanContent = String(content || '').trim().slice(0, 2000);
  if (cleanName.length < 2) throw new Error('Please enter your name (at least 2 characters).');
  if (cleanContent.length < 2) throw new Error('Comment content cannot be empty.');

  const comment = {
    _id: 'cmt_' + Date.now() + '_' + crypto.randomBytes(3).toString('hex'),
    name: cleanName,
    email: cleanEmail,
    content: cleanContent,
    approved: true,
    createdAt: new Date().toISOString()
  };
  if (!Array.isArray(blog.comments)) blog.comments = [];
  blog.comments.unshift(comment);
  saveStore(store);
  return comment;
}

function moderateBlogComment(blogIdOrSlug, commentId, action, actor = null) {
  const store = loadStore();
  const idx = findBlogIndex(store.blogs, blogIdOrSlug);
  const blog = idx === -1 ? null : store.blogs[idx];
  if (!blog || !Array.isArray(blog.comments)) return null;
  const cIdx = blog.comments.findIndex((c) => c._id === commentId);
  if (cIdx === -1) return null;

  if (action === 'delete') {
    const [removed] = blog.comments.splice(cIdx, 1);
    saveStore(store);
    recordActivity({
      actor,
      action: 'delete_comment',
      resourceType: 'blog',
      resourceId: blog._id,
      summary: `Deleted comment by ${removed.name} on "${blog.title}"`
    });
    return { deleted: true, comment: removed };
  }
  blog.comments[cIdx].approved = action === 'approve';
  saveStore(store);
  recordActivity({
    actor,
    action: action === 'approve' ? 'approve_comment' : 'hide_comment',
    resourceType: 'blog',
    resourceId: blog._id,
    summary: `${action === 'approve' ? 'Approved' : 'Hidden'} comment by ${blog.comments[cIdx].name} on "${blog.title}"`
  });
  return { deleted: false, comment: blog.comments[cIdx] };
}

function getBlogStats() {
  const store = loadStore();
  const blogs = store.blogs.map((b) => decorateBlog(store, b));
  return {
    total: blogs.length,
    published: blogs.filter(isBlogPublished).length,
    scheduled: blogs.filter((b) => b.status === 'scheduled' && !isBlogPublished(b)).length,
    drafts: blogs.filter((b) => b.status === 'draft').length,
    archived: blogs.filter((b) => b.status === 'archived').length,
    totalViews: blogs.reduce((sum, b) => sum + Number(b.views || 0), 0),
    totalLikes: blogs.reduce((sum, b) => sum + Number(b.likes || 0), 0),
    totalComments: blogs.reduce((sum, b) => sum + Number((b.comments || []).length), 0)
  };
}

// ===== NEWSLETTER ("STAY IN THE LOOP") =====
function listSubscribers({ status, search } = {}) {
  const store = loadStore();
  let items = store.newsletterSubscribers.slice();
  if (status && status !== 'all') {
    items = items.filter((s) => s.status === status);
  }
  if (search) {
    const q = String(search).toLowerCase().trim();
    items = items.filter(
      (s) =>
        (s.email || '').toLowerCase().includes(q) ||
        (s.name || '').toLowerCase().includes(q) ||
        (s.source || '').toLowerCase().includes(q)
    );
  }
  items.sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());
  return items.map((s) => ({
    _id: s._id,
    email: s.email,
    name: s.name,
    status: s.status,
    source: s.source,
    createdAt: s.createdAt,
    confirmedAt: s.confirmedAt,
    unsubscribedAt: s.unsubscribedAt
  }));
}

function subscribeNewsletter({ email, name = '', source = 'homepage', requireEmailConfirm = false }) {
  const cleanEmail = String(email || '').trim().toLowerCase().slice(0, 150);
  const cleanName = String(name || '').trim().slice(0, 100);
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail)) {
    return { ok: false, status: 400, message: 'Please enter a valid email address.' };
  }

  const store = loadStore();
  const existingIdx = store.newsletterSubscribers.findIndex((s) => s.email === cleanEmail);
  const now = new Date().toISOString();
  const plainConfirmToken = crypto.randomBytes(20).toString('hex');
  const plainUnsubToken = crypto.randomBytes(20).toString('hex');

  if (existingIdx !== -1) {
    const existing = store.newsletterSubscribers[existingIdx];
    if (existing.status === 'active') {
      return {
        ok: true,
        duplicate: true,
        alreadySubscribed: true,
        subscriber: {
          _id: existing._id,
          email: existing.email,
          status: existing.status
        },
        message: 'You are already subscribed to Stay in the Loop updates.'
      };
    }
    existing.name = cleanName || existing.name;
    existing.source = source || existing.source;
    existing.status = requireEmailConfirm ? 'pending' : 'active';
    existing.confirmTokenHash = sha256(plainConfirmToken);
    existing.unsubTokenHash = sha256(plainUnsubToken);
    existing.confirmedAt = requireEmailConfirm ? null : now;
    existing.unsubscribedAt = null;
    saveStore(store);
    return {
      ok: true,
      reactivated: true,
      duplicate: false,
      confirmToken: plainConfirmToken,
      unsubscribeToken: plainUnsubToken,
      subscriber: { _id: existing._id, email: existing.email, status: existing.status },
      message: requireEmailConfirm
        ? 'Welcome back! Check your email to confirm your Stay in the Loop subscription.'
        : 'Welcome back! Your Stay in the Loop subscription is active.'
    };
  }

  const sub = {
    _id: 'sub_' + Date.now() + '_' + crypto.randomBytes(3).toString('hex'),
    email: cleanEmail,
    name: cleanName,
    status: requireEmailConfirm ? 'pending' : 'active',
    source: String(source || 'homepage').slice(0, 50),
    confirmTokenHash: sha256(plainConfirmToken),
    unsubTokenHash: sha256(plainUnsubToken),
    createdAt: now,
    confirmedAt: requireEmailConfirm ? null : now,
    unsubscribedAt: null
  };
  store.newsletterSubscribers.unshift(sub);
  saveStore(store);
  return {
    ok: true,
    duplicate: false,
    confirmToken: plainConfirmToken,
    unsubscribeToken: plainUnsubToken,
    subscriber: { _id: sub._id, email: sub.email, status: sub.status },
    message: requireEmailConfirm
      ? 'Almost there! Please confirm your subscription using the link sent to your email.'
      : "You're subscribed to Stay in the Loop! You'll receive occasional engineering notes and launch updates."
  };
}

function confirmNewsletterToken(token) {
  const hash = sha256(token);
  const store = loadStore();
  const sub = store.newsletterSubscribers.find((s) => s.confirmTokenHash === hash);
  if (!sub) return null;
  sub.status = 'active';
  sub.confirmedAt = new Date().toISOString();
  saveStore(store);
  return { _id: sub._id, email: sub.email, status: sub.status };
}

function getNewsletterUnsubscribeSecret() {
  return String(
    process.env.NEWSLETTER_UNSUB_SECRET ||
    process.env.JWT_SECRET ||
    process.env.SESSION_SECRET ||
    'geeooh-newsletter-unsub-v1'
  );
}

function createSignedUnsubscribeToken(sub) {
  if (!sub || !sub._id || !sub.email) return '';
  const sig = crypto
    .createHmac('sha256', getNewsletterUnsubscribeSecret())
    .update(`${sub._id}:${String(sub.email).toLowerCase()}`)
    .digest('hex')
    .slice(0, 32);
  return `v1.${sub._id}.${sig}`;
}

function verifySignedUnsubscribeToken(token, subscribers = []) {
  const parts = String(token || '').trim().split('.');
  if (parts.length !== 3 || parts[0] !== 'v1') return null;
  const [, id, sig] = parts;
  const sub = subscribers.find((s) => s._id === id);
  if (!sub) return null;
  const expected = crypto
    .createHmac('sha256', getNewsletterUnsubscribeSecret())
    .update(`${sub._id}:${String(sub.email).toLowerCase()}`)
    .digest('hex')
    .slice(0, 32);
  try {
    const a = Buffer.from(sig, 'utf8');
    const b = Buffer.from(expected, 'utf8');
    if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return null;
    return sub;
  } catch (_) {
    return null;
  }
}

function getSubscriberStatusByEmail(email) {
  const cleanEmail = String(email || '').trim().toLowerCase();
  if (!cleanEmail) return { found: false, status: 'not_subscribed' };
  const store = loadStore();
  const sub = store.newsletterSubscribers.find((s) => s.email === cleanEmail);
  if (!sub) return { found: false, status: 'not_subscribed', email: cleanEmail };
  return {
    found: true,
    _id: sub._id,
    email: sub.email,
    name: sub.name || '',
    status: sub.status || 'active',
    source: sub.source || 'homepage',
    createdAt: sub.createdAt,
    confirmedAt: sub.confirmedAt,
    unsubscribedAt: sub.unsubscribedAt
  };
}

function unsubscribeNewsletter({ email, token }) {
  const store = loadStore();
  let sub = null;
  if (token) {
    sub = verifySignedUnsubscribeToken(token, store.newsletterSubscribers);
    if (!sub) {
      const hash = sha256(token);
      sub = store.newsletterSubscribers.find((s) => s.unsubTokenHash === hash);
    }
  }
  if (!sub && email) {
    const cleanEmail = String(email).trim().toLowerCase();
    sub = store.newsletterSubscribers.find((s) => s.email === cleanEmail);
  }
  if (!sub) return null;
  sub.status = 'unsubscribed';
  sub.unsubscribedAt = new Date().toISOString();
  saveStore(store);
  return { _id: sub._id, email: sub.email, status: sub.status };
}

function updateSubscriberStatus(id, status, actor = null) {
  if (!['active', 'pending', 'unsubscribed'].includes(status)) return null;
  const store = loadStore();
  const sub = store.newsletterSubscribers.find((s) => s._id === id);
  if (!sub) return null;
  sub.status = status;
  if (status === 'active' && !sub.confirmedAt) sub.confirmedAt = new Date().toISOString();
  if (status === 'unsubscribed') sub.unsubscribedAt = new Date().toISOString();
  saveStore(store);
  recordActivity({
    actor,
    action: 'update',
    resourceType: 'newsletter',
    resourceId: sub._id,
    summary: `Updated subscriber ${sub.email} status to ${status}`
  });
  return sub;
}

function deleteSubscriber(id, actor = null) {
  const store = loadStore();
  const idx = store.newsletterSubscribers.findIndex((s) => s._id === id);
  if (idx === -1) return null;
  const [removed] = store.newsletterSubscribers.splice(idx, 1);
  saveStore(store);
  recordActivity({
    actor,
    action: 'delete',
    resourceType: 'newsletter',
    resourceId: removed._id,
    summary: `Removed newsletter subscriber ${removed.email}`
  });
  return removed;
}

function normalizeCampaignPayload(input = {}, current = null) {
  const now = new Date().toISOString();
  return {
    _id: current?._id || ('cmp_' + Date.now() + '_' + crypto.randomBytes(3).toString('hex')),
    subject: String(input.subject ?? current?.subject ?? '').trim().slice(0, 160),
    previewText: String(input.previewText ?? current?.previewText ?? '').trim().slice(0, 200),
    eyebrow: String(input.eyebrow ?? current?.eyebrow ?? 'STAY IN THE LOOP').trim().slice(0, 60) || 'STAY IN THE LOOP',
    heading: String(input.heading ?? current?.heading ?? '').trim().slice(0, 160),
    intro: String(input.intro ?? current?.intro ?? '').trim().slice(0, 1000),
    body: String(input.body ?? current?.body ?? '').trim().slice(0, 12000),
    ctaLabel: String(input.ctaLabel ?? current?.ctaLabel ?? '').trim().slice(0, 60),
    ctaUrl: sanitizeUrl(input.ctaUrl ?? current?.ctaUrl ?? '', true),
    footerNote: String(input.footerNote ?? current?.footerNote ?? '').trim().slice(0, 400),
    status: current?.status === 'sent' ? 'sent' : (input.status === 'sent' ? 'sent' : 'draft'),
    sentCount: Number(current?.sentCount || 0),
    failedCount: Number(current?.failedCount || 0),
    recipientTotal: Number(current?.recipientTotal || 0),
    lastSentAt: current?.lastSentAt || null,
    lastDeliveryResults: Array.isArray(current?.lastDeliveryResults) ? current.lastDeliveryResults : [],
    createdAt: current?.createdAt || now,
    updatedAt: now
  };
}

function listNewsletterCampaigns() {
  const store = loadStore();
  return (store.newsletterCampaigns || [])
    .slice()
    .sort((a, b) => new Date(b.updatedAt || b.createdAt).getTime() - new Date(a.updatedAt || a.createdAt).getTime());
}

function getNewsletterCampaign(id) {
  const store = loadStore();
  return (store.newsletterCampaigns || []).find((c) => c._id === id) || null;
}

function createNewsletterCampaign(payload = {}, actor = null) {
  const store = loadStore();
  const campaign = normalizeCampaignPayload(payload, null);
  store.newsletterCampaigns = Array.isArray(store.newsletterCampaigns) ? store.newsletterCampaigns : [];
  store.newsletterCampaigns.unshift(campaign);
  saveStore(store);
  recordActivity({
    actor,
    action: 'create',
    resourceType: 'newsletter_campaign',
    resourceId: campaign._id,
    summary: `Created newsletter campaign draft "${campaign.subject || campaign.heading || 'Untitled'}"`
  });
  return campaign;
}

function updateNewsletterCampaign(id, payload = {}, actor = null) {
  const store = loadStore();
  const list = Array.isArray(store.newsletterCampaigns) ? store.newsletterCampaigns : [];
  const idx = list.findIndex((c) => c._id === id);
  if (idx === -1) return null;
  const updated = normalizeCampaignPayload(payload, list[idx]);
  list[idx] = updated;
  store.newsletterCampaigns = list;
  saveStore(store);
  recordActivity({
    actor,
    action: 'update',
    resourceType: 'newsletter_campaign',
    resourceId: updated._id,
    summary: `Updated newsletter campaign "${updated.subject || updated.heading || 'Untitled'}"`
  });
  return updated;
}

function deleteNewsletterCampaign(id, actor = null) {
  const store = loadStore();
  const list = Array.isArray(store.newsletterCampaigns) ? store.newsletterCampaigns : [];
  const idx = list.findIndex((c) => c._id === id);
  if (idx === -1) return null;
  const [removed] = list.splice(idx, 1);
  store.newsletterCampaigns = list;
  saveStore(store);
  recordActivity({
    actor,
    action: 'delete',
    resourceType: 'newsletter_campaign',
    resourceId: removed._id,
    summary: `Deleted newsletter campaign "${removed.subject || removed.heading || 'Untitled'}"`
  });
  return removed;
}

function getActiveSubscribersForBroadcast() {
  const store = loadStore();
  return (store.newsletterSubscribers || [])
    .filter((s) => s.status === 'active')
    .map((s) => ({
      _id: s._id,
      email: s.email,
      name: s.name || '',
      unsubscribeToken: createSignedUnsubscribeToken(s)
    }));
}

function recordNewsletterCampaignDelivery(id, summary = {}, actor = null) {
  const store = loadStore();
  const list = Array.isArray(store.newsletterCampaigns) ? store.newsletterCampaigns : [];
  const idx = list.findIndex((c) => c._id === id);
  if (idx === -1) return null;
  const now = new Date().toISOString();
  const sentCount = Number(summary.sentCount || 0);
  const failedCount = Number(summary.failedCount || 0);
  const existing = list[idx];
  const next = {
    ...existing,
    status: sentCount > 0 ? 'sent' : (failedCount > 0 ? 'partial_error' : existing.status),
    sentCount,
    failedCount,
    recipientTotal: Number(summary.recipientTotal || sentCount + failedCount),
    lastSentAt: now,
    lastDeliveryResults: Array.isArray(summary.results) ? summary.results.slice(0, 100) : [],
    updatedAt: now
  };
  list[idx] = next;
  store.newsletterCampaigns = list;
  saveStore(store);
  recordActivity({
    actor,
    action: 'send',
    resourceType: 'newsletter_campaign',
    resourceId: next._id,
    summary: `Sent newsletter campaign "${next.subject}" (${sentCount} delivered, ${failedCount} failed)`
  });
  return next;
}

// ===== SKILLS CRUD =====
function findSkillIndex(skills, idOrKey) {
  const raw = String(idOrKey || '').trim();
  if (!raw || !Array.isArray(skills)) return -1;
  let idx = skills.findIndex((s) => String(s._id || '') === raw || String(s.id || '') === raw);
  if (idx !== -1) return idx;
  const lower = raw.toLowerCase();
  idx = skills.findIndex(
    (s) =>
      String(s._id || '').toLowerCase() === lower ||
      String(s.id || '').toLowerCase() === lower ||
      String(s.name || '').trim().toLowerCase() === lower
  );
  if (idx !== -1) return idx;
  const slugKey = slugify(raw);
  return skills.findIndex((s) => slugify(s.name || '') === slugKey);
}

function listSkills({ includeHidden = false } = {}) {
  const store = loadStore();
  let items = store.skills.slice();
  if (!includeHidden) items = items.filter(isSkillVisible);
  items.sort((a, b) => (a.order ?? 999) - (b.order ?? 999) || b.level - a.level);
  return items;
}

function getSkillById(id) {
  const store = loadStore();
  const idx = findSkillIndex(store.skills, id);
  return idx !== -1 ? store.skills[idx] : null;
}

function upsertSyncedSkill(raw) {
  const store = loadStore();
  const norm = normalizeStoredSkill(raw, store.skills.length);
  if (!norm) return null;
  let idx = findSkillIndex(store.skills, norm._id);
  if (idx === -1 && norm.name) {
    idx = findSkillIndex(store.skills, norm.name);
  }
  if (idx === -1) {
    store.skills.push(norm);
    saveStore(store);
    return norm;
  }
  const existing = store.skills[idx];
  const merged = {
    ...existing,
    ...norm,
    _id: String(existing._id || norm._id)
  };
  store.skills[idx] = merged;
  saveStore(store);
  return merged;
}

function createSkill(input = {}, actor = null) {
  const store = loadStore();
  const name = String(input.name || '').trim();
  if (!name) {
    const err = new Error('Skill name is required.');
    err.status = 400;
    throw err;
  }
  const level = parseSkillLevel(input.level, 80);
  const parsedVisible = parseOptionalBoolean(input.visible);
  const visible = parsedVisible !== undefined ? parsedVisible : true;
  const skill = {
    _id: 'sk_' + Date.now() + '_' + crypto.randomBytes(3).toString('hex'),
    name: name.slice(0, 80),
    level,
    category: ['frontend', 'backend', 'database', 'tools', 'devops', 'other'].includes(input.category) ? input.category : 'frontend',
    icon: sanitizeMaterialIconName(input.icon, 'code'),
    order: typeof input.order === 'number' && Number.isFinite(input.order) ? input.order : store.skills.length,
    visible,
    published: visible,
    active: visible,
    status: visible ? 'active' : 'hidden'
  };
  store.skills.push(skill);
  saveStore(store);
  recordActivity({ actor, action: 'create', resourceType: 'skill', resourceId: skill._id, summary: `Added skill "${skill.name}" (${skill.level}%)` });
  return skill;
}

function updateSkill(id, patch = {}, actor = null) {
  const store = loadStore();
  const idx = findSkillIndex(store.skills, id);
  if (idx === -1) return null;
  const cur = store.skills[idx];
  const next = { ...cur };
  if (patch.name !== undefined) {
    const cleanName = String(patch.name || '').trim();
    if (!cleanName) {
      const err = new Error('Skill name cannot be empty.');
      err.status = 400;
      throw err;
    }
    next.name = cleanName.slice(0, 80);
  }
  if (patch.level !== undefined) {
    next.level = parseSkillLevel(patch.level, cur.level || 80);
  }
  if (patch.category && ['frontend', 'backend', 'database', 'tools', 'devops', 'other'].includes(patch.category)) {
    next.category = patch.category;
  }
  if (typeof patch.icon === 'string') {
    next.icon = sanitizeMaterialIconName(patch.icon, 'code');
  }
  if (typeof patch.order === 'number' && Number.isFinite(patch.order)) {
    next.order = patch.order;
  }
  const parsedVisible = parseOptionalBoolean(patch.visible);
  const statusVisible =
    typeof patch.status === 'string' && ['active', 'published', 'visible', 'hidden', 'inactive', 'draft', 'archived'].includes(patch.status.trim().toLowerCase())
      ? !['hidden', 'inactive', 'draft', 'archived'].includes(patch.status.trim().toLowerCase())
      : undefined;
  const resolvedVisible = parsedVisible !== undefined ? parsedVisible : (statusVisible !== undefined ? statusVisible : isSkillVisible(next));
  next.visible = resolvedVisible;
  next.published = resolvedVisible;
  next.active = resolvedVisible;
  next.status = resolvedVisible ? 'active' : 'hidden';

  store.skills[idx] = next;
  saveStore(store);
  recordActivity({ actor, action: 'update', resourceType: 'skill', resourceId: next._id, summary: `Updated skill "${next.name}" (${resolvedVisible ? 'public' : 'hidden'})` });
  return next;
}

function deleteSkill(id, actor = null) {
  const store = loadStore();
  const idx = findSkillIndex(store.skills, id);
  if (idx === -1) return null;
  const [removed] = store.skills.splice(idx, 1);
  saveStore(store);
  recordActivity({ actor, action: 'delete', resourceType: 'skill', resourceId: removed._id, summary: `Deleted skill "${removed.name}"` });
  return removed;
}

function reorderSkills(orderedIds = [], actor = null) {
  const store = loadStore();
  const map = new Map((Array.isArray(orderedIds) ? orderedIds : []).map((id, idx) => [String(id), idx]));
  store.skills.forEach((s, fallback) => {
    if (map.has(String(s._id))) s.order = map.get(String(s._id));
    else s.order = map.size + fallback;
  });
  store.skills.sort((a, b) => (a.order ?? 999) - (b.order ?? 999) || b.level - a.level);
  store.skills.forEach((s, i) => { s.order = i; });
  saveStore(store);
  recordActivity({ actor, action: 'reorder', resourceType: 'skill', summary: 'Reordered skills' });
  return store.skills.slice();
}

// ===== EXPERIENCES CRUD =====
function getExperienceNaturalKey(e) {
  return `${String(e?.type || 'work').trim().toLowerCase()}::${String(e?.title || '').trim().toLowerCase()}::${String(e?.organization || '').trim().toLowerCase()}`;
}

function findExperienceIndex(exps, idOrKey) {
  const raw = String(idOrKey || '').trim();
  if (!raw || !Array.isArray(exps)) return -1;
  let idx = exps.findIndex((e) => String(e._id || '') === raw || String(e.id || '') === raw);
  if (idx !== -1) return idx;
  const lower = raw.toLowerCase();
  idx = exps.findIndex(
    (e) =>
      String(e._id || '').toLowerCase() === lower ||
      String(e.id || '').toLowerCase() === lower ||
      getExperienceNaturalKey(e) === lower ||
      String(e.title || '').trim().toLowerCase() === lower
  );
  return idx;
}

function listExperiences({ includeHidden = false } = {}) {
  const store = loadStore();
  let items = store.experiences.slice();
  if (!includeHidden) items = items.filter(isExperienceVisible);
  items.sort((a, b) => (a.order ?? 999) - (b.order ?? 999) || new Date(b.startDate || 0).getTime() - new Date(a.startDate || 0).getTime());
  return items;
}

function getExperienceById(id) {
  const store = loadStore();
  const idx = findExperienceIndex(store.experiences, id);
  return idx !== -1 ? store.experiences[idx] : null;
}

function upsertSyncedExperience(raw) {
  const store = loadStore();
  const norm = normalizeStoredExperience(raw, store.experiences.length);
  if (!norm) return null;
  let idx = findExperienceIndex(store.experiences, norm._id);
  if (idx === -1) {
    idx = store.experiences.findIndex((e) => getExperienceNaturalKey(e) === getExperienceNaturalKey(norm));
  }
  if (idx === -1) {
    store.experiences.push(norm);
    saveStore(store);
    return norm;
  }
  const existing = store.experiences[idx];
  const merged = {
    ...existing,
    ...norm,
    _id: String(existing._id || norm._id)
  };
  store.experiences[idx] = merged;
  saveStore(store);
  return merged;
}

function createExperience(input = {}, actor = null) {
  const store = loadStore();
  const title = String(input.title || '').trim();
  const organization = String(input.organization || '').trim();
  if (!title || !organization) {
    const err = new Error('Title and organization are required.');
    err.status = 400;
    throw err;
  }
  const current = parseBooleanFlag(input.current, false);
  const parsedVisible = parseOptionalBoolean(input.visible);
  const visible = parsedVisible !== undefined ? parsedVisible : true;
  const exp = {
    _id: 'exp_' + Date.now() + '_' + crypto.randomBytes(3).toString('hex'),
    type: ['work', 'education', 'certification'].includes(input.type) ? input.type : 'work',
    title: title.slice(0, 120),
    organization: organization.slice(0, 120),
    location: String(input.location || '').trim().slice(0, 100),
    startDate: String(input.startDate || new Date().toISOString().slice(0, 10)).slice(0, 30),
    endDate: current ? '' : String(input.endDate || '').slice(0, 30),
    current,
    description: String(input.description || '').trim().slice(0, 2000),
    skills: Array.isArray(input.skills)
      ? input.skills.map((s) => String(s).trim()).filter(Boolean).slice(0, 20)
      : String(input.skills || '').split(',').map((s) => s.trim()).filter(Boolean).slice(0, 20),
    achievements: Array.isArray(input.achievements)
      ? input.achievements.map((a) => String(a).trim()).filter(Boolean).slice(0, 15)
      : String(input.achievements || '').split('\n').map((a) => a.trim()).filter(Boolean).slice(0, 15),
    color: String(input.color || '').trim().slice(0, 30),
    order: typeof input.order === 'number' && Number.isFinite(input.order) ? input.order : store.experiences.length,
    visible,
    published: visible,
    active: visible,
    status: visible ? 'active' : 'hidden'
  };
  store.experiences.push(exp);
  saveStore(store);
  recordActivity({ actor, action: 'create', resourceType: 'experience', resourceId: exp._id, summary: `Added ${exp.type} "${exp.title}" at ${exp.organization}` });
  return exp;
}

function updateExperience(id, patch = {}, actor = null) {
  const store = loadStore();
  const idx = findExperienceIndex(store.experiences, id);
  if (idx === -1) return null;
  const cur = store.experiences[idx];
  const next = { ...cur };
  if (['work', 'education', 'certification'].includes(patch.type)) next.type = patch.type;
  if (patch.title !== undefined) {
    const cleanTitle = String(patch.title || '').trim();
    if (!cleanTitle) {
      const err = new Error('Experience title cannot be empty.');
      err.status = 400;
      throw err;
    }
    next.title = cleanTitle.slice(0, 120);
  }
  if (patch.organization !== undefined) {
    const cleanOrg = String(patch.organization || '').trim();
    if (!cleanOrg) {
      const err = new Error('Organization name cannot be empty.');
      err.status = 400;
      throw err;
    }
    next.organization = cleanOrg.slice(0, 120);
  }
  if (typeof patch.location === 'string') next.location = patch.location.trim().slice(0, 100);
  if (typeof patch.startDate === 'string') next.startDate = patch.startDate.slice(0, 30);
  const parsedCurrent = parseOptionalBoolean(patch.current);
  if (parsedCurrent !== undefined) next.current = parsedCurrent;
  if (next.current) {
    next.endDate = '';
  } else if (typeof patch.endDate === 'string') {
    next.endDate = patch.endDate.slice(0, 30);
  }
  if (typeof patch.description === 'string') next.description = patch.description.trim().slice(0, 2000);
  if (Array.isArray(patch.skills)) next.skills = patch.skills.map((s) => String(s).trim()).filter(Boolean).slice(0, 20);
  else if (typeof patch.skills === 'string') next.skills = patch.skills.split(',').map((s) => s.trim()).filter(Boolean).slice(0, 20);
  if (Array.isArray(patch.achievements)) next.achievements = patch.achievements.map((a) => String(a).trim()).filter(Boolean).slice(0, 15);
  else if (typeof patch.achievements === 'string') next.achievements = patch.achievements.split('\n').map((a) => a.trim()).filter(Boolean).slice(0, 15);
  if (typeof patch.color === 'string') next.color = patch.color.trim().slice(0, 30);
  if (typeof patch.order === 'number' && Number.isFinite(patch.order)) next.order = patch.order;

  const parsedVisible = parseOptionalBoolean(patch.visible);
  const statusVisible =
    typeof patch.status === 'string' && ['active', 'published', 'visible', 'hidden', 'inactive', 'draft', 'archived'].includes(patch.status.trim().toLowerCase())
      ? !['hidden', 'inactive', 'draft', 'archived'].includes(patch.status.trim().toLowerCase())
      : undefined;
  const resolvedVisible = parsedVisible !== undefined ? parsedVisible : (statusVisible !== undefined ? statusVisible : isExperienceVisible(next));
  next.visible = resolvedVisible;
  next.published = resolvedVisible;
  next.active = resolvedVisible;
  next.status = resolvedVisible ? 'active' : 'hidden';

  store.experiences[idx] = next;
  saveStore(store);
  recordActivity({ actor, action: 'update', resourceType: 'experience', resourceId: next._id, summary: `Updated experience "${next.title}" (${resolvedVisible ? 'public' : 'hidden'})` });
  return next;
}

function deleteExperience(id, actor = null) {
  const store = loadStore();
  const idx = findExperienceIndex(store.experiences, id);
  if (idx === -1) return null;
  const [removed] = store.experiences.splice(idx, 1);
  saveStore(store);
  recordActivity({ actor, action: 'delete', resourceType: 'experience', resourceId: removed._id, summary: `Deleted experience "${removed.title}"` });
  return removed;
}

function reorderExperiences(orderedIds = [], actor = null) {
  const store = loadStore();
  const map = new Map((Array.isArray(orderedIds) ? orderedIds : []).map((id, idx) => [String(id), idx]));
  store.experiences.forEach((e, fallback) => {
    if (map.has(String(e._id))) e.order = map.get(String(e._id));
    else e.order = map.size + fallback;
  });
  store.experiences.sort((a, b) => (a.order ?? 999) - (b.order ?? 999) || new Date(b.startDate || 0).getTime() - new Date(a.startDate || 0).getTime());
  store.experiences.forEach((e, i) => { e.order = i; });
  saveStore(store);
  recordActivity({ actor, action: 'reorder', resourceType: 'experience', summary: 'Reordered timeline experiences' });
  return store.experiences.slice();
}

// ===== TESTIMONIALS CRUD =====
function getTestimonialNaturalKey(t) {
  return `${String(t?.name || '').trim().toLowerCase()}::${String(t?.company || t?._id || '').trim().toLowerCase()}`;
}

function getTestimonialMarkerKeys(item = null) {
  if (!item || typeof item !== 'object') return [];
  const keys = [];
  const name = String(item.name || item.author || item.clientName || item.client || '').trim().toLowerCase();
  const company = String(item.company || item.organization || item.org || '').trim().toLowerCase();
  const quote = String(item.quote || item.content || item.text || item.message || item.testimonial || '').trim();
  if (name && company) keys.push(`${name}::${company}`);
  if (name && quote) keys.push(`${name}::q:${sha256(quote).slice(0, 16)}`);
  return Array.from(new Set(keys));
}

function normalizeDeletedTestimonialMarkers(raw) {
  const src = raw && typeof raw === 'object' ? raw : {};
  const ids = Array.isArray(src.ids)
    ? Array.from(new Set(src.ids.map((x) => String(x || '').trim().toLowerCase()).filter(Boolean)))
    : [];
  const keys = Array.isArray(src.keys)
    ? Array.from(new Set(src.keys.map((x) => String(x || '').trim().toLowerCase()).filter(Boolean)))
    : [];
  return { ids, keys };
}

function isTestimonialDeletedWithMarkers(item, extraRaw = null, rawMarkers = null) {
  const markers = normalizeDeletedTestimonialMarkers(rawMarkers);
  if (!markers.ids.length && !markers.keys.length) return false;
  const candidateIds = [
    item?._id,
    item?.id,
    item?.cmsId,
    extraRaw?._id,
    extraRaw?.id,
    extraRaw?.cmsId
  ].map((x) => String(x || '').trim().toLowerCase()).filter(Boolean);
  if (candidateIds.some((id) => markers.ids.includes(id))) return true;
  const candidateKeys = [
    ...getTestimonialMarkerKeys(item),
    ...getTestimonialMarkerKeys(extraRaw)
  ];
  return candidateKeys.some((k) => markers.keys.includes(k));
}

function isTestimonialDeleted(item, extraRaw = null) {
  const store = loadStore();
  return isTestimonialDeletedWithMarkers(item, extraRaw, store.deletedTestimonialMarkers);
}

function markTestimonialDeleted(idOrItem, extraItem = null) {
  const store = loadStore();
  const markers = normalizeDeletedTestimonialMarkers(store.deletedTestimonialMarkers);
  const idSet = new Set(markers.ids);
  const keySet = new Set(markers.keys);
  const addIds = [];
  if (typeof idOrItem === 'string') {
    addIds.push(idOrItem);
  } else if (idOrItem && typeof idOrItem === 'object') {
    addIds.push(idOrItem._id, idOrItem.id, idOrItem.cmsId);
    getTestimonialMarkerKeys(idOrItem).forEach((k) => keySet.add(k));
  }
  if (extraItem && typeof extraItem === 'object') {
    addIds.push(extraItem._id, extraItem.id, extraItem.cmsId);
    getTestimonialMarkerKeys(extraItem).forEach((k) => keySet.add(k));
  }
  addIds.map((x) => String(x || '').trim().toLowerCase()).filter(Boolean).forEach((id) => idSet.add(id));
  store.deletedTestimonialMarkers = {
    ids: Array.from(idSet).slice(-500),
    keys: Array.from(keySet).slice(-500)
  };
  saveStore(store);
  return store.deletedTestimonialMarkers;
}

function findTestimonialIndex(items, idOrKey) {
  const raw = String(idOrKey || '').trim();
  if (!raw || !Array.isArray(items)) return -1;
  let idx = items.findIndex((t) => String(t._id || '') === raw || String(t.id || '') === raw);
  if (idx !== -1) return idx;
  const lower = raw.toLowerCase();
  idx = items.findIndex(
    (t) =>
      String(t._id || '').toLowerCase() === lower ||
      String(t.id || '').toLowerCase() === lower ||
      getTestimonialNaturalKey(t) === lower ||
      String(t.name || '').trim().toLowerCase() === lower
  );
  return idx;
}

function listTestimonials({ includeHidden = false } = {}) {
  const store = loadStore();
  let items = store.testimonials.filter((t) => !isTestimonialDeletedWithMarkers(t, null, store.deletedTestimonialMarkers));
  if (!includeHidden) {
    items = items.filter(isTestimonialVisible);
  }
  items.sort((a, b) => (a.order ?? 999) - (b.order ?? 999) || new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());
  return items;
}

function getTestimonialById(id) {
  const store = loadStore();
  const idx = findTestimonialIndex(store.testimonials, id);
  return idx !== -1 ? store.testimonials[idx] : null;
}

function upsertSyncedTestimonial(raw) {
  const store = loadStore();
  const norm = normalizeStoredTestimonial(raw, store.testimonials.length);
  if (!norm) return null;
  if (isTestimonialDeletedWithMarkers(norm, raw, store.deletedTestimonialMarkers)) return null;
  let idx = findTestimonialIndex(store.testimonials, norm._id);
  if (idx === -1) {
    idx = store.testimonials.findIndex((t) => getTestimonialNaturalKey(t) === getTestimonialNaturalKey(norm));
  }
  if (idx === -1) {
    store.testimonials.push(norm);
    saveStore(store);
    return norm;
  }
  const existing = store.testimonials[idx];
  const merged = {
    ...existing,
    ...norm,
    _id: String(existing._id || norm._id)
  };
  store.testimonials[idx] = merged;
  saveStore(store);
  return merged;
}

function createTestimonial(input = {}, actor = null) {
  const store = loadStore();
  const name = String(input.name || '').trim();
  const quote = String(input.quote || '').trim();
  if (!name || !quote) {
    const err = new Error('Client name and testimonial quote are required.');
    err.status = 400;
    throw err;
  }
  const rating = input.rating === undefined || input.rating === '' ? 5 : parseStrictTestimonialRating(input.rating);
  let status = 'approved';
  if (typeof input.status === 'string' && ['approved', 'pending', 'hidden'].includes(input.status.trim().toLowerCase())) {
    status = input.status.trim().toLowerCase();
  } else if (parseOptionalBoolean(input.visible) === false || parseOptionalBoolean(input.approved) === false) {
    status = 'hidden';
  }
  const isApproved = status === 'approved';
  const tm = {
    _id: 'tm_' + Date.now() + '_' + crypto.randomBytes(3).toString('hex'),
    name: name.slice(0, 100),
    role: String(input.role || '').trim().slice(0, 100),
    company: String(input.company || '').trim().slice(0, 100),
    quote: quote.slice(0, 1500),
    rating,
    impact: {
      metrics: Array.isArray(input.impact?.metrics)
        ? input.impact.metrics.filter((m) => m && m.value && m.label).slice(0, 4)
        : []
    },
    status,
    approved: isApproved,
    visible: isApproved,
    published: isApproved,
    featured: parseBooleanFlag(input.featured, false),
    order: typeof input.order === 'number' && Number.isFinite(input.order) ? input.order : store.testimonials.length,
    createdAt: new Date().toISOString()
  };
  const markers = normalizeDeletedTestimonialMarkers(store.deletedTestimonialMarkers);
  const recreatedKeys = new Set(getTestimonialMarkerKeys(tm));
  if (recreatedKeys.size && markers.keys.length) {
    markers.keys = markers.keys.filter((k) => !recreatedKeys.has(k));
  }
  store.deletedTestimonialMarkers = markers;
  store.testimonials.push(tm);
  saveStore(store);
  recordActivity({ actor, action: 'create', resourceType: 'testimonial', resourceId: tm._id, summary: `Added testimonial from ${tm.name}` });
  return tm;
}

function updateTestimonial(id, patch = {}, actor = null) {
  const store = loadStore();
  const idx = findTestimonialIndex(store.testimonials, id);
  if (idx === -1) return null;
  const cur = store.testimonials[idx];
  const next = { ...cur };
  if (patch.name !== undefined) {
    const cleanName = String(patch.name || '').trim();
    if (!cleanName) {
      const err = new Error('Client name cannot be empty.');
      err.status = 400;
      throw err;
    }
    next.name = cleanName.slice(0, 100);
  }
  if (typeof patch.role === 'string') next.role = patch.role.trim().slice(0, 100);
  if (typeof patch.company === 'string') next.company = patch.company.trim().slice(0, 100);
  if (patch.quote !== undefined) {
    const cleanQuote = String(patch.quote || '').trim();
    if (!cleanQuote) {
      const err = new Error('Testimonial quote cannot be empty.');
      err.status = 400;
      throw err;
    }
    next.quote = cleanQuote.slice(0, 1500);
  }
  if (patch.rating !== undefined) {
    next.rating = parseStrictTestimonialRating(patch.rating);
  }
  if (patch.impact && Array.isArray(patch.impact.metrics)) {
    next.impact = { metrics: patch.impact.metrics.filter((m) => m && m.value && m.label).slice(0, 4) };
  }
  const rawPatchStatus = typeof patch.status === 'string' ? patch.status.trim().toLowerCase() : '';
  if (['approved', 'pending', 'hidden'].includes(rawPatchStatus)) {
    next.status = rawPatchStatus;
  } else {
    const parsedVis = parseOptionalBoolean(patch.visible);
    const parsedApp = parseOptionalBoolean(patch.approved);
    if (parsedVis !== undefined) next.status = parsedVis ? 'approved' : 'hidden';
    else if (parsedApp !== undefined) next.status = parsedApp ? 'approved' : 'hidden';
  }
  const isApproved = next.status === 'approved';
  next.approved = isApproved;
  next.visible = isApproved;
  next.published = isApproved;

  const parsedFeatured = parseOptionalBoolean(patch.featured);
  if (parsedFeatured !== undefined) next.featured = parsedFeatured;
  if (typeof patch.order === 'number' && Number.isFinite(patch.order)) next.order = patch.order;
  store.testimonials[idx] = next;
  saveStore(store);
  recordActivity({ actor, action: 'update', resourceType: 'testimonial', resourceId: next._id, summary: `Updated testimonial from ${next.name} (${next.status})` });
  return next;
}

function deleteTestimonial(id, actor = null) {
  const store = loadStore();
  const idx = findTestimonialIndex(store.testimonials, id);
  if (idx === -1) return null;
  const [removed] = store.testimonials.splice(idx, 1);
  const markers = normalizeDeletedTestimonialMarkers(store.deletedTestimonialMarkers);
  const idSet = new Set(markers.ids);
  const keySet = new Set(markers.keys);
  [id, removed._id, removed.id, removed.cmsId]
    .map((x) => String(x || '').trim().toLowerCase())
    .filter(Boolean)
    .forEach((v) => idSet.add(v));
  getTestimonialMarkerKeys(removed).forEach((k) => keySet.add(k));
  store.deletedTestimonialMarkers = {
    ids: Array.from(idSet).slice(-500),
    keys: Array.from(keySet).slice(-500)
  };
  saveStore(store);
  recordActivity({ actor, action: 'delete', resourceType: 'testimonial', resourceId: removed._id, summary: `Deleted testimonial from ${removed.name}` });
  return removed;
}

function reorderTestimonials(orderedIds = [], actor = null) {
  const store = loadStore();
  const map = new Map((Array.isArray(orderedIds) ? orderedIds : []).map((id, idx) => [String(id), idx]));
  store.testimonials.forEach((t, fallback) => {
    if (map.has(String(t._id))) t.order = map.get(String(t._id));
    else t.order = map.size + fallback;
  });
  store.testimonials.sort((a, b) => (a.order ?? 999) - (b.order ?? 999) || new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());
  store.testimonials.forEach((t, i) => { t.order = i; });
  saveStore(store);
  recordActivity({ actor, action: 'reorder', resourceType: 'testimonial', summary: 'Reordered testimonials' });
  return store.testimonials.slice();
}

// ===== SETTINGS & THEME MANAGEMENT =====
function listThemes({ includeInactive = false } = {}) {
  const store = loadStore();
  let items = store.themes.slice();
  if (!includeInactive) {
    items = items.filter((t) => t.isActive !== false || t.isDefault);
  }
  return items;
}

function getThemeByIdOrSlug(idOrSlug) {
  const key = String(idOrSlug || '').trim();
  if (!key) return null;
  const clean = key === 'green' ? 'emerald' : key;
  const store = loadStore();
  return store.themes.find((t) => t._id === clean || t.slug === clean) || null;
}

function createTheme(input = {}, actor = null) {
  const store = loadStore();
  const name = String(input.name || '').trim();
  if (!name) throw new Error('Theme name is required.');

  const primary = sanitizeHex(input.primary || input.tokens?.primary, '');
  if (!primary) throw new Error('Valid 6-digit hex Primary Color (e.g. #FF6B00) is required.');

  const baseSlug = slugify(input.slug || name);
  if (!baseSlug) throw new Error('Theme slug is invalid.');
  let slug = baseSlug;
  let counter = 2;
  while (store.themes.some((t) => t.slug === slug)) {
    slug = `${baseSlug}-${counter++}`;
  }

  const now = new Date().toISOString();
  const tokens = buildThemeTokens(
    {
      primary,
      secondary: input.secondary || input.tokens?.secondary,
      hover: input.hover || input.tokens?.hover,
      darkBg: input.darkBg || input.tokens?.darkBg,
      darkSurface: input.darkSurface || input.tokens?.darkSurface,
      lightBg: input.lightBg || input.tokens?.lightBg,
      lightSurface: input.lightSurface || input.tokens?.lightSurface
    },
    { primary }
  );

  const makeDefault = Boolean(input.isDefault);
  if (makeDefault) {
    store.themes.forEach((t) => { t.isDefault = false; });
    store.settings.accentColor = slug;
    store.settings.updatedAt = now;
  }

  const theme = {
    _id: 'thm_' + Date.now() + '_' + crypto.randomBytes(3).toString('hex'),
    slug,
    name: name.slice(0, 60),
    description: String(input.description || '').trim().slice(0, 180),
    isBuiltIn: false,
    isActive: makeDefault ? true : input.isActive !== false,
    isDefault: makeDefault,
    tokens,
    createdAt: now,
    updatedAt: now
  };

  store.themes.push(theme);
  saveStore(store);
  recordActivity({
    actor,
    action: 'create',
    resourceType: 'theme',
    resourceId: theme._id,
    summary: `Created theme "${theme.name}" (${theme.tokens.primary})`
  });
  return theme;
}

function updateTheme(idOrSlug, patch = {}, actor = null) {
  const store = loadStore();
  const idx = store.themes.findIndex((t) => t._id === idOrSlug || t.slug === idOrSlug);
  if (idx === -1) return null;
  const cur = store.themes[idx];
  const now = new Date().toISOString();

  const wasDefault = Boolean(cur.isDefault || store.settings?.accentColor === cur.slug);
  let fallbackTheme = null;
  if (patch.isActive === false && wasDefault) {
    const remaining = store.themes.filter((_, i) => i !== idx);
    fallbackTheme = resolveEffectiveThemeSelection(remaining, '');
    if (!fallbackTheme || fallbackTheme.isActive === false) {
      throw new Error('Cannot hide the only active theme.');
    }
  }

  const mergedRawTokens = {
    ...cur.tokens,
    ...(patch.tokens && typeof patch.tokens === 'object' ? patch.tokens : {}),
    ...(patch.primary !== undefined ? { primary: patch.primary } : {}),
    ...(patch.secondary !== undefined ? { secondary: patch.secondary } : {}),
    ...(patch.hover !== undefined ? { hover: patch.hover } : {}),
    ...(patch.darkBg !== undefined ? { darkBg: patch.darkBg } : {}),
    ...(patch.darkSurface !== undefined ? { darkSurface: patch.darkSurface } : {}),
    ...(patch.lightBg !== undefined ? { lightBg: patch.lightBg } : {}),
    ...(patch.lightSurface !== undefined ? { lightSurface: patch.lightSurface } : {})
  };

  const nextPrimary = sanitizeHex(mergedRawTokens.primary, cur.tokens.primary);
  const tokens = buildThemeTokens(mergedRawTokens, { primary: nextPrimary });

  const next = {
    ...cur,
    ...(typeof patch.name === 'string' && patch.name.trim() ? { name: patch.name.trim().slice(0, 60) } : {}),
    ...(typeof patch.description === 'string' ? { description: patch.description.trim().slice(0, 180) } : {}),
    ...(typeof patch.isActive === 'boolean'
      ? { isActive: patch.isActive === false ? false : true }
      : {}),
    tokens,
    updatedAt: now
  };

  if (patch.isDefault === true) {
    store.themes.forEach((t, i) => { t.isDefault = i === idx; });
    next.isDefault = true;
    next.isActive = true;
    store.settings.accentColor = next.slug;
    store.settings.updatedAt = now;
  } else if (fallbackTheme) {
    store.themes.forEach((t) => {
      t.isDefault = t.slug === fallbackTheme.slug;
      if (t.isDefault) {
        t.isActive = true;
        t.updatedAt = now;
      }
    });
    next.isDefault = false;
    next.isActive = false;
    store.settings.accentColor = fallbackTheme.slug;
    store.settings.updatedAt = now;
  }

  store.themes[idx] = next;
  saveStore(store);
  recordActivity({
    actor,
    action: 'update',
    resourceType: 'theme',
    resourceId: next._id,
    summary: `Updated theme "${next.name}"`
  });
  return next;
}

function activateTheme(idOrSlug, options = {}, actor = null) {
  const store = loadStore();
  const key = idOrSlug === 'green' ? 'emerald' : idOrSlug;
  const idx = store.themes.findIndex((t) => t._id === key || t.slug === key);
  if (idx === -1) return null;

  const now = new Date().toISOString();
  store.themes.forEach((t, i) => {
    t.isDefault = i === idx;
    if (i === idx) {
      t.isActive = true;
      t.updatedAt = now;
    }
  });
  const target = store.themes[idx];
  store.settings.accentColor = target.slug;
  if (options.defaultTheme && ['dark', 'light'].includes(options.defaultTheme)) {
    store.settings.defaultTheme = options.defaultTheme;
  }
  store.settings.updatedAt = now;
  saveStore(store);
  recordActivity({
    actor,
    action: 'activate',
    resourceType: 'theme',
    resourceId: target._id,
    summary: `Activated site theme "${target.name}"`
  });
  return { theme: target, settings: store.settings };
}

function deleteTheme(idOrSlug, actor = null) {
  const store = loadStore();
  const idx = store.themes.findIndex((t) => t._id === idOrSlug || t.slug === idOrSlug);
  if (idx === -1) return null;
  const target = store.themes[idx];
  if (target.isBuiltIn) {
    throw new Error('Built-in system presets cannot be deleted. You can hide them from the switcher or edit their colors.');
  }
  const wasDefault = Boolean(target.isDefault || store.settings?.accentColor === target.slug);
  let fallbackTheme = null;
  if (wasDefault) {
    const remaining = store.themes.filter((_, i) => i !== idx);
    fallbackTheme = resolveEffectiveThemeSelection(remaining, '');
    if (!fallbackTheme) {
      throw new Error('Cannot delete the only remaining theme.');
    }
  }
  const [removed] = store.themes.splice(idx, 1);
  if (fallbackTheme) {
    const nowIso = new Date().toISOString();
    store.themes.forEach((t) => {
      t.isDefault = t.slug === fallbackTheme.slug;
      if (t.isDefault) {
        t.isActive = true;
        t.updatedAt = nowIso;
      }
    });
    store.settings.accentColor = fallbackTheme.slug;
    store.settings.updatedAt = nowIso;
  }
  saveStore(store);
  recordActivity({
    actor,
    action: 'delete',
    resourceType: 'theme',
    resourceId: removed._id,
    summary: `Deleted custom theme "${removed.name}"`
  });
  return removed;
}

function resetThemeToDefault(idOrSlug = 'all', actor = null) {
  const store = loadStore();
  const now = new Date().toISOString();
  const key = String(idOrSlug || 'all').trim();

  if (!key || key === 'all') {
    const builtInIds = new Set(BUILTIN_THEME_PRESETS.map((p) => p.slug));
    const customThemes = (store.themes || []).filter((t) => t && !t.isBuiltIn && !builtInIds.has(t.slug));
    const freshBuiltIns = buildSeedThemes('orange', now);
    store.themes = [
      ...freshBuiltIns,
      ...customThemes.map((t) => ({ ...t, isDefault: false, updatedAt: now }))
    ];
    store.settings.accentColor = 'orange';
    store.settings.defaultTheme = 'dark';
    store.settings.updatedAt = now;
    saveStore(store);
    recordActivity({
      actor,
      action: 'reset',
      resourceType: 'theme',
      resourceId: 'all',
      summary: 'Reset all built-in themes and site appearance to factory defaults (Solar Flare · Dark)'
    });
    return {
      themes: store.themes,
      defaultAccent: store.settings.accentColor,
      defaultThemeMode: store.settings.defaultTheme
    };
  }

  const normalizedKey = key === 'green' ? 'emerald' : key;
  const preset = BUILTIN_THEME_PRESETS.find((p) => p.slug === normalizedKey || p._id === normalizedKey);
  if (!preset) {
    const existsCustom = (store.themes || []).some((t) => t._id === key || t.slug === key);
    if (existsCustom) {
      throw new Error('Only built-in presets have factory defaults. Custom themes can be edited or deleted.');
    }
    return null;
  }

  const idx = store.themes.findIndex((t) => t.slug === preset.slug || t._id === preset._id);
  const existing = idx !== -1 ? store.themes[idx] : null;
  const restored = {
    _id: preset._id,
    slug: preset.slug,
    name: preset.name,
    description: preset.description,
    isBuiltIn: true,
    isActive: true,
    isDefault: Boolean(existing?.isDefault || store.settings.accentColor === preset.slug),
    tokens: buildThemeTokens(preset, preset),
    createdAt: existing?.createdAt || now,
    updatedAt: now
  };
  if (idx !== -1) store.themes[idx] = restored;
  else store.themes.unshift(restored);

  saveStore(store);
  recordActivity({
    actor,
    action: 'reset',
    resourceType: 'theme',
    resourceId: restored._id,
    summary: `Reset preset theme "${restored.name}" to factory colors`
  });
  return {
    theme: restored,
    themes: store.themes,
    defaultAccent: store.settings.accentColor,
    defaultThemeMode: store.settings.defaultTheme
  };
}

function getEffectiveDefaultAccent(storeInput = null) {
  const store = storeInput || loadStore();
  const selected = resolveEffectiveThemeSelection(store.themes, store.settings?.accentColor);
  return selected?.slug || store.settings?.accentColor || '';
}

function getSettings({ isAdmin = false } = {}) {
  const store = loadStore();
  const effectiveAccent = getEffectiveDefaultAccent(store);
  const effectiveSettings = effectiveAccent && store.settings.accentColor !== effectiveAccent
    ? { ...store.settings, accentColor: effectiveAccent }
    : store.settings;
  if (isAdmin) return effectiveSettings;
  const { maintenance: _rawMaint, emailBranding: _rawEmailBranding, teamCommunication: _rawTeamComm, visitorAccessPolicy: _rawVisitorPolicy, ...rest } = effectiveSettings;
  return {
    ...rest,
    maintenance: getPublicMaintenanceView(effectiveSettings)
  };
}

function updateSettings(patch = {}, actor = null) {
  const store = loadStore();
  const cur = store.settings;
  const nowMs = Date.now();
  const nowIso = new Date(nowMs).toISOString();
  const actorLabel = actor ? String(actor.name || actor.email || actor.sub || 'Admin').slice(0, 120) : 'Admin';

  if (
    !patch.forceOverwrite &&
    patch.expectedUpdatedAt &&
    cur.updatedAt &&
    String(patch.expectedUpdatedAt) !== String(cur.updatedAt)
  ) {
    const err = new Error('Settings were updated elsewhere since this page loaded. Reload the latest values or confirm overwrite.');
    err.status = 409;
    err.code = 'SETTINGS_CONFLICT';
    err.latestSettings = cur;
    throw err;
  }

  if (Object.prototype.hasOwnProperty.call(patch, 'siteName') && !String(patch.siteName || '').trim()) {
    const err = new Error('Site Name cannot be empty.');
    err.status = 400;
    throw err;
  }

  const storeThemesList = Array.isArray(store.themes) ? store.themes : [];
  const activeSlugs = storeThemesList
    .filter((t) => t && (t.isActive !== false || t.isDefault))
    .map((t) => t.slug);
  const validAccents = activeSlugs.length
    ? activeSlugs
    : BUILTIN_THEME_PRESETS.map((p) => p.slug);
  const normalizedAccent = patch.accentColor === 'green'
    ? 'emerald'
    : String(patch.accentColor || '').trim().toLowerCase();
  const requestedAccent = normalizedAccent && validAccents.includes(normalizedAccent) ? normalizedAccent : '';
  const currentEffectiveAccent = validAccents.includes(cur.accentColor)
    ? cur.accentColor
    : (resolveEffectiveThemeSelection(storeThemesList, '')?.slug || cur.accentColor);
  const nextAccent = requestedAccent || currentEffectiveAccent;

  const nextContactInfo = {
    ...cur.contactInfo,
    ...(patch.contactInfo && typeof patch.contactInfo === 'object' ? patch.contactInfo : {})
  };
  if (patch.contactInfo && Object.prototype.hasOwnProperty.call(patch.contactInfo, 'email')) {
    nextContactInfo.email = validateOptionalEmail(patch.contactInfo.email, 'Contact Email');
  }
  if (patch.emailBranding && Object.prototype.hasOwnProperty.call(patch.emailBranding, 'supportEmail')) {
    validateOptionalEmail(patch.emailBranding.supportEmail, 'Email Branding Support Email');
  }
  if (patch.maintenance && Object.prototype.hasOwnProperty.call(patch.maintenance, 'contactEmail')) {
    validateOptionalEmail(patch.maintenance.contactEmail, 'Maintenance Contact Email');
  }
  if (Object.prototype.hasOwnProperty.call(patch, 'logoUrl')) {
    validateOptionalUrl(patch.logoUrl, 'Logo URL', true, false);
  }
  if (Object.prototype.hasOwnProperty.call(patch, 'faviconUrl')) {
    validateOptionalUrl(patch.faviconUrl, 'Favicon URL', true, false);
  }
  if (patch.heroSection && Object.prototype.hasOwnProperty.call(patch.heroSection, 'profileImage')) {
    validateOptionalUrl(patch.heroSection.profileImage, 'Hero Profile Image URL', true, false);
  }
  if (patch.seo && Object.prototype.hasOwnProperty.call(patch.seo, 'canonicalBase')) {
    validateOptionalUrl(patch.seo.canonicalBase, 'SEO Canonical Base URL', false, false);
  }
  if (patch.socialLinks && typeof patch.socialLinks === 'object') {
    if (Object.prototype.hasOwnProperty.call(patch.socialLinks, 'github')) {
      validateOptionalUrl(patch.socialLinks.github, 'GitHub URL', false, true);
    }
    if (Object.prototype.hasOwnProperty.call(patch.socialLinks, 'linkedin')) {
      validateOptionalUrl(patch.socialLinks.linkedin, 'LinkedIn URL', false, true);
    }
    if (Object.prototype.hasOwnProperty.call(patch.socialLinks, 'twitter')) {
      validateOptionalUrl(patch.socialLinks.twitter, 'Twitter/X URL', false, true);
    }
  }
  if (patch.maintenance && typeof patch.maintenance === 'object') {
    if (Object.prototype.hasOwnProperty.call(patch.maintenance, 'illustrationUrl')) {
      validateOptionalUrl(patch.maintenance.illustrationUrl, 'Maintenance Illustration URL', true, false);
    }
    if (Object.prototype.hasOwnProperty.call(patch.maintenance, 'contactLink')) {
      validateOptionalUrl(patch.maintenance.contactLink, 'Maintenance Contact Link', true, true);
    }
  }

  const curMaint = normalizeMaintenanceSettings({}, cur.maintenance, {
    strict: false,
    fallbackEmail: cur.contactInfo?.email || ''
  });

  const nextMaintenance =
    patch.maintenance && typeof patch.maintenance === 'object'
      ? normalizeMaintenanceSettings(patch.maintenance, cur.maintenance, {
          strict: true,
          fallbackEmail: nextContactInfo.email || cur.contactInfo?.email || ''
        })
      : normalizeMaintenanceSettings({}, cur.maintenance, {
          strict: false,
          fallbackEmail: nextContactInfo.email || cur.contactInfo?.email || ''
        });

  const maintToggledOn = !curMaint.enabled && nextMaintenance.enabled;
  const maintToggledOff = curMaint.enabled && !nextMaintenance.enabled;
  const scheduleChanged =
    nextMaintenance.returnDate !== curMaint.returnDate ||
    nextMaintenance.returnTime !== curMaint.returnTime ||
    nextMaintenance.returnTimezone !== curMaint.returnTimezone ||
    nextMaintenance.autoDisableAtReturn !== curMaint.autoDisableAtReturn;
  const maintDisplayChanged =
    nextMaintenance.showReturnEstimate !== curMaint.showReturnEstimate ||
    nextMaintenance.showCountdown !== curMaint.showCountdown ||
    nextMaintenance.heading !== curMaint.heading ||
    nextMaintenance.message !== curMaint.message ||
    nextMaintenance.statusLabel !== curMaint.statusLabel;

  if (maintToggledOn) {
    nextMaintenance.enabledBy = actorLabel;
    nextMaintenance.enabledAt = nowIso;
  }
  if (maintToggledOff) {
    nextMaintenance.lastReopenedMode = 'manual';
    nextMaintenance.lastReopenedBy = actorLabel;
    nextMaintenance.lastReopenedAt = nowIso;
  }
  if (scheduleChanged) {
    nextMaintenance.scheduleUpdatedBy = actorLabel;
    nextMaintenance.scheduleUpdatedAt = nowIso;
  }

  let immediateAutoReopen = false;
  if (
    nextMaintenance.enabled &&
    nextMaintenance.autoDisableAtReturn &&
    Number.isFinite(nextMaintenance.returnAtMs) &&
    nowMs >= nextMaintenance.returnAtMs
  ) {
    immediateAutoReopen = true;
    nextMaintenance.enabled = false;
    nextMaintenance.lastReopenedAt = nowIso;
    nextMaintenance.lastReopenedMode = 'automatic';
    nextMaintenance.lastReopenedBy = 'System Scheduler';
  }

  if (Array.isArray(store.themes) && store.themes.length && nextAccent) {
    store.themes.forEach((t) => {
      t.isDefault = t.slug === nextAccent;
      if (t.isDefault) t.isActive = true;
    });
  }

  const nextVisitorPolicy = patch.visitorAccessPolicy && typeof patch.visitorAccessPolicy === 'object'
    ? normalizeVisitorAccessPolicy(
        {
          ...patch.visitorAccessPolicy,
          updatedAt: nowIso,
          updatedBy: actorLabel
        },
        cur.visitorAccessPolicy || DEFAULT_VISITOR_ACCESS_POLICY
      )
    : normalizeVisitorAccessPolicy({}, cur.visitorAccessPolicy || DEFAULT_VISITOR_ACCESS_POLICY);

  const nextTeamComm = patch.teamCommunication && typeof patch.teamCommunication === 'object'
    ? normalizeTeamCommunication(
        {
          ...patch.teamCommunication,
          updatedAt: nowIso,
          updatedBy: actorLabel
        },
        cur.teamCommunication || DEFAULT_TEAM_COMMUNICATION
      )
    : normalizeTeamCommunication({}, cur.teamCommunication || DEFAULT_TEAM_COMMUNICATION);

  const next = {
    ...cur,
    ...(typeof patch.siteName === 'string' && patch.siteName.trim() ? { siteName: patch.siteName.trim().slice(0, 80) } : {}),
    ...(typeof patch.siteTagline === 'string' ? { siteTagline: patch.siteTagline.trim().slice(0, 160) } : {}),
    ...(typeof patch.siteDescription === 'string' ? { siteDescription: patch.siteDescription.trim().slice(0, 400) } : {}),
    accentColor: nextAccent,
    ...(patch.defaultTheme && ['dark', 'light'].includes(patch.defaultTheme) ? { defaultTheme: patch.defaultTheme } : {}),
    ...(typeof patch.logoUrl === 'string' ? { logoUrl: sanitizeUrl(patch.logoUrl, true) } : {}),
    ...(typeof patch.faviconUrl === 'string' ? { faviconUrl: sanitizeUrl(patch.faviconUrl, true) } : {}),
    heroSection: { ...cur.heroSection, ...(patch.heroSection && typeof patch.heroSection === 'object' ? patch.heroSection : {}) },
    aboutSection: { ...cur.aboutSection, ...(patch.aboutSection && typeof patch.aboutSection === 'object' ? patch.aboutSection : {}) },
    newsletterSection: { ...cur.newsletterSection, ...(patch.newsletterSection && typeof patch.newsletterSection === 'object' ? patch.newsletterSection : {}) },
    contactInfo: nextContactInfo,
    socialLinks: { ...cur.socialLinks, ...(patch.socialLinks && typeof patch.socialLinks === 'object' ? patch.socialLinks : {}) },
    seo: { ...cur.seo, ...(patch.seo && typeof patch.seo === 'object' ? patch.seo : {}) },
    discoveryRing: { ...cur.discoveryRing, ...(patch.discoveryRing && typeof patch.discoveryRing === 'object' ? patch.discoveryRing : {}) },
    footerSection: { ...cur.footerSection, ...(patch.footerSection && typeof patch.footerSection === 'object' ? patch.footerSection : {}) },
    emailBranding: normalizeEmailBranding(patch.emailBranding || {}, cur.emailBranding || DEFAULT_EMAIL_BRANDING),
    visitorAccessPolicy: nextVisitorPolicy,
    teamCommunication: nextTeamComm,
    maintenance: nextMaintenance,
    updatedAt: nowIso
  };

  store.settings = next;
  saveStore(store);
  recordActivity({ actor, action: 'update', resourceType: 'settings', summary: 'Updated portfolio site settings' });

  if (maintToggledOn || maintToggledOff || scheduleChanged || maintDisplayChanged || immediateAutoReopen) {
    const schedLabel = nextMaintenance.returnAtIso
      ? `${nextMaintenance.returnAtIso} (${nextMaintenance.returnTimezone})`
      : (nextMaintenance.returnDate ? `${nextMaintenance.returnDate} (${nextMaintenance.returnTimezone}, no exact time)` : 'Indefinite');
    let maintSummary = `Updated maintenance settings (auto-reopen: ${nextMaintenance.autoDisableAtReturn ? 'ON' : 'OFF'}, schedule: ${schedLabel})`;
    if (maintToggledOff) {
      maintSummary = 'Manually disabled Maintenance Mode (live website reopened)';
    } else if (maintToggledOn && immediateAutoReopen) {
      maintSummary = `Enabled Maintenance Mode with past return schedule (${schedLabel}) and automatic reopening ON`;
    } else if (maintToggledOn) {
      maintSummary = `Enabled Maintenance Mode (${schedLabel}; auto-reopen: ${nextMaintenance.autoDisableAtReturn ? 'ON' : 'OFF'})`;
    }

    recordActivity({
      actor,
      action: maintToggledOff ? 'manual_reopen' : 'update',
      resourceType: 'maintenance',
      resourceId: 'maintenance',
      summary: maintSummary,
      details: {
        enabled: nextMaintenance.enabled,
        autoDisableAtReturn: nextMaintenance.autoDisableAtReturn,
        scheduledReturnAtMs: nextMaintenance.returnAtMs,
        scheduledReturnAtIso: nextMaintenance.returnAtIso,
        returnDate: nextMaintenance.returnDate,
        returnTime: nextMaintenance.returnTime,
        returnTimezone: nextMaintenance.returnTimezone,
        reopenMode: maintToggledOff ? 'manual' : null
      }
    });

    if (immediateAutoReopen) {
      recordActivity({
        actor: { id: 'system', email: 'system@geeooh.local', name: 'System Scheduler', role: 'system' },
        action: 'auto_reopen',
        resourceType: 'maintenance',
        resourceId: 'maintenance',
        summary: `Maintenance Mode automatically disabled immediately because scheduled return time (${nextMaintenance.returnAtIso}) had already passed`,
        details: {
          mode: 'automatic',
          triggerSource: 'save_expired_schedule',
          scheduledReturnAtMs: nextMaintenance.returnAtMs,
          scheduledReturnAtIso: nextMaintenance.returnAtIso,
          actualReopenedAtIso: nowIso,
          returnDate: nextMaintenance.returnDate,
          returnTime: nextMaintenance.returnTime,
          returnTimezone: nextMaintenance.returnTimezone,
          enabledBy: nextMaintenance.enabledBy,
          enabledAt: nextMaintenance.enabledAt,
          scheduleUpdatedBy: nextMaintenance.scheduleUpdatedBy,
          scheduleUpdatedAt: nextMaintenance.scheduleUpdatedAt
        }
      });
    }
  }

  Object.defineProperty(next, '__maintenanceOutcome', {
    value: {
      immediateAutoReopen,
      maintToggledOn,
      maintToggledOff,
      scheduleChanged
    },
    enumerable: false,
    configurable: true
  });

  return next;
}

function resetSettings(section = 'all', actor = null) {
  const store = loadStore();
  const seedSettings = createInitialSeedData().settings;
  const cur = store.settings;
  const sec = String(section || 'all').trim();
  const now = new Date().toISOString();
  const actorLabel = actor ? String(actor.name || actor.email || actor.sub || 'Admin').slice(0, 120) : 'Admin';
  let next;

  if (sec === 'all') {
    next = {
      ...seedSettings,
      visitorAccessPolicy: actor?.isOwner
        ? { ...DEFAULT_VISITOR_ACCESS_POLICY, updatedAt: now, updatedBy: actorLabel }
        : normalizeVisitorAccessPolicy({}, cur.visitorAccessPolicy || DEFAULT_VISITOR_ACCESS_POLICY),
      teamCommunication: actor?.isOwner
        ? { ...DEFAULT_TEAM_COMMUNICATION, updatedAt: now, updatedBy: actorLabel }
        : normalizeTeamCommunication({}, cur.teamCommunication || DEFAULT_TEAM_COMMUNICATION),
      updatedAt: now
    };
    if (Array.isArray(store.themes)) {
      store.themes.forEach((t) => {
        t.isDefault = t.slug === next.accentColor;
        if (t.isDefault) t.isActive = true;
      });
    }
  } else if (sec === 'general') {
    next = {
      ...cur,
      siteName: seedSettings.siteName,
      siteTagline: seedSettings.siteTagline,
      siteDescription: seedSettings.siteDescription,
      logoUrl: seedSettings.logoUrl,
      faviconUrl: seedSettings.faviconUrl,
      accentColor: seedSettings.accentColor,
      defaultTheme: seedSettings.defaultTheme,
      seo: { ...seedSettings.seo },
      discoveryRing: { ...seedSettings.discoveryRing },
      footerSection: { ...seedSettings.footerSection },
      maintenance: { ...seedSettings.maintenance },
      updatedAt: now
    };
    if (Array.isArray(store.themes)) {
      store.themes.forEach((t) => {
        t.isDefault = t.slug === next.accentColor;
        if (t.isDefault) t.isActive = true;
      });
    }
  } else if (sec === 'hero') {
    next = {
      ...cur,
      heroSection: { ...seedSettings.heroSection },
      aboutSection: { ...seedSettings.aboutSection },
      updatedAt: now
    };
  } else if (sec === 'contact') {
    next = {
      ...cur,
      newsletterSection: { ...seedSettings.newsletterSection },
      contactInfo: { ...seedSettings.contactInfo },
      socialLinks: { ...seedSettings.socialLinks },
      updatedAt: now
    };
  } else if (sec === 'email' || sec === 'emailBranding') {
    next = {
      ...cur,
      emailBranding: { ...DEFAULT_EMAIL_BRANDING },
      updatedAt: now
    };
  } else if (sec === 'visitorAccessPolicy') {
    next = {
      ...cur,
      visitorAccessPolicy: { ...DEFAULT_VISITOR_ACCESS_POLICY },
      updatedAt: now
    };
  } else if (sec === 'teamCommunication') {
    next = {
      ...cur,
      teamCommunication: { ...DEFAULT_TEAM_COMMUNICATION },
      updatedAt: now
    };
  } else if (Object.prototype.hasOwnProperty.call(seedSettings, sec) && typeof seedSettings[sec] === 'object') {
    next = {
      ...cur,
      [sec]: { ...seedSettings[sec] },
      updatedAt: now
    };
  } else {
    throw new Error(`Unknown settings section "${sec}".`);
  }

  if (cur.maintenance?.enabled && !next.maintenance?.enabled) {
    next.maintenance = {
      ...next.maintenance,
      lastReopenedAt: now,
      lastReopenedMode: 'manual',
      lastReopenedBy: actorLabel
    };
  }

  store.settings = next;
  saveStore(store);
  recordActivity({
    actor,
    action: 'reset',
    resourceType: 'settings',
    resourceId: sec,
    summary: sec === 'all' ? 'Reset all site settings to factory defaults' : `Reset settings section "${sec}" to defaults`
  });
  return next;
}

// ===== MEDIA ASSETS =====
function findMediaReferencesInStore(store, targetUrl) {
  const url = String(targetUrl || '').trim();
  if (!url) return [];
  const refs = [];
  const s = store.settings || {};
  if (s.heroSection?.profileImage === url) refs.push('Site Settings · Hero Portrait');
  if (s.logoUrl === url) refs.push('Site Settings · Brand Logo');
  if (s.faviconUrl === url) refs.push('Site Settings · Favicon');
  if (s.maintenance?.illustrationUrl === url) refs.push('Site Settings · Maintenance Illustration');
  (store.projects || []).forEach((p) => {
    if (Array.isArray(p.images) && p.images.some((img) => img?.url === url)) {
      refs.push(`Project: ${p.title || p.slug}`);
    }
  });
  (store.blogs || []).forEach((b) => {
    const label = `Blog Post: ${b.title || b.slug}`;
    if (b.coverImage === url || b.socialImage === url || b.author?.avatar === url) {
      refs.push(label);
    } else if (
      Array.isArray(b.blocks) &&
      b.blocks.some((blk) => blk && (blk.url === url || blk.linkUrl === url || blk.poster === url))
    ) {
      refs.push(label);
    }
  });
  return refs;
}

function findMediaReferences(url) {
  return findMediaReferencesInStore(loadStore(), url);
}

function listMediaAssets() {
  const store = loadStore();
  const uploadedResume = path.join(UPLOADS_ROOT, 'resume.pdf');
  const bundledResume = path.resolve(__dirname, '../../assets/documents/resume.pdf');
  const uploadedResumeExists = fs.existsSync(uploadedResume);
  const resumeExists = uploadedResumeExists || fs.existsSync(bundledResume);
  const assets = store.mediaAssets.slice(0, 200).map((a) => {
    const references = findMediaReferencesInStore(store, a.url);
    return {
      ...a,
      references,
      inUse: references.length > 0
    };
  });
  return {
    assets,
    resumeAvailable: resumeExists,
    uploadedResumeAvailable: uploadedResumeExists,
    resumeAsset: store.mediaAssets.find((a) => a.category === 'resume') || null
  };
}

function recordMediaAsset(asset, actor = null) {
  const store = loadStore();
  const rec = {
    _id: 'media_' + Date.now() + '_' + crypto.randomBytes(3).toString('hex'),
    filename: asset.filename,
    originalName: asset.originalName || asset.filename,
    url: asset.url,
    mimeType: asset.mimeType,
    size: asset.size || 0,
    category: asset.category || 'general',
    uploadedBy: actor?.email || actor?.sub || 'admin',
    createdAt: new Date().toISOString()
  };
  if (rec.category === 'resume') {
    store.mediaAssets = store.mediaAssets.filter((a) => a.category !== 'resume');
  }
  store.mediaAssets.unshift(rec);
  saveStore(store);
  recordActivity({ actor, action: 'upload', resourceType: 'media', resourceId: rec._id, summary: `Uploaded ${rec.category}: ${rec.originalName}` });
  return rec;
}

function deleteMediaAsset(id, actor = null, options = {}) {
  const { force = false } = options || {};
  const store = loadStore();
  const idx = store.mediaAssets.findIndex((a) => a._id === id);
  if (idx === -1) {
    return { ok: false, status: 404, message: 'Media asset not found.' };
  }
  const target = store.mediaAssets[idx];
  const references = findMediaReferencesInStore(store, target.url);
  if (references.length > 0 && !force) {
    return {
      ok: false,
      status: 409,
      code: 'MEDIA_IN_USE',
      references,
      message: `Cannot delete media asset because it is currently referenced by: ${references.join(', ')}.`
    };
  }

  const [removed] = store.mediaAssets.splice(idx, 1);
  if (force && references.length > 0 && store.settings) {
    if (store.settings.heroSection?.profileImage === removed.url) store.settings.heroSection.profileImage = '/assets/images/ganiyu usman.png';
    if (store.settings.logoUrl === removed.url) store.settings.logoUrl = '';
    if (store.settings.faviconUrl === removed.url) store.settings.faviconUrl = '';
  }
  saveStore(store);

  if (removed.category === 'resume' || removed.url === '/api/v1/public/resume') {
    const resumeFile = path.join(UPLOADS_ROOT, 'resume.pdf');
    try {
      if (fs.existsSync(resumeFile)) fs.unlinkSync(resumeFile);
    } catch (_) {}
  } else if (removed.url && removed.url.startsWith('/uploads/')) {
    try {
      const rel = removed.url.replace(/^\/uploads\//, '');
      const full = path.resolve(UPLOADS_ROOT, rel);
      if (full.startsWith(UPLOADS_ROOT + path.sep) && fs.existsSync(full)) {
        fs.unlinkSync(full);
      }
    } catch (_) {}
  }
  recordActivity({
    actor,
    action: 'delete',
    resourceType: 'media',
    resourceId: removed._id,
    summary: `Deleted media ${removed.originalName}${force && references.length ? ' (forced)' : ''}`
  });
  return { ok: true, removed };
}

function deleteUploadedResume(actor = null) {
  const store = loadStore();
  const uploadedResume = path.join(UPLOADS_ROOT, 'resume.pdf');
  let unlinked = false;
  try {
    if (fs.existsSync(uploadedResume)) {
      fs.unlinkSync(uploadedResume);
      unlinked = true;
    }
  } catch (_) {}
  const prevLen = store.mediaAssets.length;
  store.mediaAssets = store.mediaAssets.filter((a) => a.category !== 'resume' && a.url !== '/api/v1/public/resume');
  if (store.mediaAssets.length !== prevLen || unlinked) {
    saveStore(store);
    recordActivity({
      actor,
      action: 'delete',
      resourceType: 'resume',
      resourceId: 'resume.pdf',
      summary: 'Removed uploaded portfolio résumé PDF'
    });
  }
  const bundledExists = fs.existsSync(path.resolve(__dirname, '../../assets/documents/resume.pdf'));
  return { deleted: unlinked || store.mediaAssets.length !== prevLen, fallbackAvailable: bundledExists };
}

// ===== RBAC SUB-USERS & OWNER-ONLY TEMPORARY ACCOUNTS =====
const TEMP_DURATION_PRESETS_MS = Object.freeze({
  '1h': 1 * 60 * 60 * 1000,
  '2h': 2 * 60 * 60 * 1000,
  '12h': 12 * 60 * 60 * 1000,
  '24h': 24 * 60 * 60 * 1000,
  '3d': 3 * 24 * 60 * 60 * 1000,
  '7d': 7 * 24 * 60 * 60 * 1000
});
const TEMP_EXPIRING_SOON_MS = 2 * 60 * 60 * 1000;
const TEMP_MIN_DURATION_MS = 60 * 1000;
const TEMP_MAX_DURATION_MS = 365 * 24 * 60 * 60 * 1000;

function getOwnerEmailForGuard() {
  if (process.env.ADMIN_EMAIL) return String(process.env.ADMIN_EMAIL).trim().toLowerCase();
  try {
    const authFile = path.join(DATA_DIR, 'admin-auth.json');
    if (fs.existsSync(authFile)) {
      const parsed = JSON.parse(fs.readFileSync(authFile, 'utf8'));
      if (parsed?.email) return String(parsed.email).trim().toLowerCase();
    }
  } catch (_) {}
  return 'ganiyuusman43@gmail.com';
}

function createHttpError(message, status = 400) {
  const err = new Error(message);
  err.status = status;
  return err;
}

function resolveTemporaryExpiry({ durationPreset = '', expiresAt = '', baseTimeMs = Date.now() } = {}) {
  const nowMs = Date.now();
  const preset = String(durationPreset || '').trim().toLowerCase();
  if (preset && preset !== 'custom' && TEMP_DURATION_PRESETS_MS[preset]) {
    const anchor = Number.isFinite(baseTimeMs) && baseTimeMs > nowMs ? baseTimeMs : nowMs;
    const targetMs = anchor + TEMP_DURATION_PRESETS_MS[preset];
    if (targetMs - nowMs > TEMP_MAX_DURATION_MS) {
      throw createHttpError('Temporary expiration cannot exceed 365 days from now.', 400);
    }
    return {
      expiresAt: new Date(targetMs).toISOString(),
      durationPreset: preset
    };
  }

  if (expiresAt) {
    const parsedMs = new Date(expiresAt).getTime();
    if (!Number.isFinite(parsedMs)) {
      throw createHttpError('Expiration timestamp must be a valid UTC date/time.', 400);
    }
    if (parsedMs < nowMs + TEMP_MIN_DURATION_MS) {
      throw createHttpError('Expiration timestamp must be at least 1 minute in the future (UTC).', 400);
    }
    if (parsedMs > nowMs + TEMP_MAX_DURATION_MS) {
      throw createHttpError('Temporary expiration cannot exceed 365 days in the future.', 400);
    }
    return {
      expiresAt: new Date(parsedMs).toISOString(),
      durationPreset: preset === 'custom' || !TEMP_DURATION_PRESETS_MS[preset] ? 'custom' : preset
    };
  }

  throw createHttpError('Choose a valid duration preset (1h, 2h, 12h, 24h, 3d, 7d) or future UTC expiration date.', 400);
}

function computeUserAccessState(u, nowMs = Date.now()) {
  if (!u || typeof u !== 'object') {
    return { accessStatus: 'inactive', remainingMs: null, isTemporary: false, accountType: 'permanent' };
  }
  const isTemp = Boolean(u.isTemporary || u.accountType === 'temporary');
  if (!isTemp) {
    return {
      accountType: 'permanent',
      isTemporary: false,
      accessStatus: u.active !== false ? 'active' : 'inactive',
      remainingMs: null
    };
  }
  if (u.revokedAt) {
    return {
      accountType: 'temporary',
      isTemporary: true,
      accessStatus: 'revoked',
      remainingMs: 0
    };
  }
  if (u.active === false) {
    return {
      accountType: 'temporary',
      isTemporary: true,
      accessStatus: 'inactive',
      remainingMs: 0
    };
  }
  const expMs = u.expiresAt ? new Date(u.expiresAt).getTime() : NaN;
  if (!Number.isFinite(expMs) || expMs <= nowMs) {
    return {
      accountType: 'temporary',
      isTemporary: true,
      accessStatus: 'expired',
      remainingMs: 0
    };
  }
  const remainingMs = Math.max(0, expMs - nowMs);
  return {
    accountType: 'temporary',
    isTemporary: true,
    accessStatus: remainingMs <= TEMP_EXPIRING_SOON_MS ? 'expiring_soon' : 'active',
    remainingMs
  };
}

function appendUserHistoryEntry(historyList, entry) {
  const arr = Array.isArray(historyList) ? historyList.slice(0, 29) : [];
  arr.unshift({
    at: new Date().toISOString(),
    action: String(entry?.action || 'updated').slice(0, 40),
    by: String(entry?.by || 'owner').slice(0, 120),
    note: String(entry?.note || '').slice(0, 240),
    expiresAt: entry?.expiresAt || null
  });
  return arr;
}

function sanitizeUserForApi(u, securityStore = null) {
  if (!u) return null;
  let sec = securityStore;
  if (!sec) {
    try { sec = require('./authSecurityStore'); } catch (_) {}
  }
  const inviteMeta = sec && typeof sec.getUserInviteSummary === 'function'
    ? sec.getUserInviteSummary(u.email)
    : { status: 'none', sentAt: null, expiresAt: null, acceptedAt: null, revokedAt: null };
  const state = computeUserAccessState(u);
  return {
    _id: u._id,
    email: u.email,
    name: u.name,
    role: u.role,
    active: u.active !== false,
    accountType: state.accountType,
    isTemporary: state.isTemporary,
    expiresAt: state.isTemporary ? (u.expiresAt || null) : null,
    durationPreset: state.isTemporary ? (u.durationPreset || null) : null,
    revokedAt: u.revokedAt || null,
    revokedBy: u.revokedBy || null,
    revokeReason: u.revokeReason || '',
    expiredAt: u.expiredAt || null,
    createdBy: u.createdBy || null,
    accessStatus: state.accessStatus,
    remainingMs: state.remainingMs,
    accessHistory: Array.isArray(u.accessHistory) ? u.accessHistory : [],
    twoFactorEnabled: sec ? sec.getTwoFactorSummary(u.email).enabled : false,
    inviteStatus: inviteMeta.status || 'none',
    inviteMeta,
    createdAt: u.createdAt,
    updatedAt: u.updatedAt || u.createdAt,
    lastLoginAt: u.lastLoginAt || null
  };
}

function listUsers() {
  const store = loadStore();
  let securityStore = null;
  try {
    securityStore = require('./authSecurityStore');
  } catch (_) {}
  return store.users.map((u) => sanitizeUserForApi(u, securityStore));
}

function findUserByEmail(email) {
  const clean = String(email || '').trim().toLowerCase();
  if (!clean) return null;
  const store = loadStore();
  return store.users.find((u) => u.email === clean) || null;
}

function findUserById(id) {
  const targetId = String(id || '').trim();
  if (!targetId) return null;
  const store = loadStore();
  return store.users.find((u) => u._id === targetId) || null;
}

function touchUserLogin(email) {
  const clean = String(email || '').trim().toLowerCase();
  const store = loadStore();
  const u = store.users.find((x) => x.email === clean);
  if (u) {
    u.lastLoginAt = new Date().toISOString();
    saveStore(store);
  }
}

function markUserExpired(email) {
  const clean = String(email || '').trim().toLowerCase();
  if (!clean) return false;
  const store = loadStore();
  const u = store.users.find((x) => x.email === clean);
  if (!u || !(u.isTemporary || u.accountType === 'temporary')) return false;
  if (u.expiredAt) return true;
  const nowIso = new Date().toISOString();
  u.expiredAt = nowIso;
  u.accessHistory = appendUserHistoryEntry(u.accessHistory, {
    action: 'expired',
    by: 'system',
    note: `Temporary access expired at ${u.expiresAt || nowIso}`,
    expiresAt: u.expiresAt || null
  });
  saveStore(store);
  recordActivity({
    actor: { email: 'system@geeooh.local', name: 'Access Enforcement', role: 'admin' },
    action: 'temp_access_expired',
    resourceType: 'user',
    resourceId: u._id,
    summary: `Temporary ${u.role} access expired for ${u.email}`
  });
  return true;
}

function updateUserPasswordHash(email, passwordHash) {
  const clean = String(email || '').trim().toLowerCase();
  if (!clean || !passwordHash) return null;
  const store = loadStore();
  const idx = store.users.findIndex((u) => u.email === clean);
  if (idx === -1) return null;
  const cur = store.users[idx];
  const next = {
    ...cur,
    passwordHash,
    updatedAt: new Date().toISOString(),
    accessHistory: appendUserHistoryEntry(cur.accessHistory, {
      action: 'password_updated',
      by: clean,
      note: 'User set or reset account password',
      expiresAt: cur.expiresAt || null
    })
  };
  store.users[idx] = next;
  saveStore(store);
  try {
    const securityStore = require('./authSecurityStore');
    securityStore.revokeAllUserSessions(next.email, 'password_changed');
    securityStore.invalidateUserResetTokens(next.email);
  } catch (_) {}
  recordActivity({
    actor: { email: next.email, name: next.name, role: next.role },
    action: 'update',
    resourceType: 'user',
    resourceId: next._id,
    summary: `Updated password for ${next.email}`
  });
  return sanitizeUserForApi(next);
}

function upsertUser(input = {}, actor = null) {
  const {
    email,
    name,
    role = 'editor',
    passwordHash,
    active = true,
    accountType,
    isTemporary,
    durationPreset,
    expiresAt
  } = input;

  const cleanEmail = String(email || '').trim().toLowerCase();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail)) throw createHttpError('Valid email is required.', 400);
  if (!['admin', 'editor', 'viewer'].includes(role)) throw createHttpError('Role must be admin, editor, or viewer.', 400);

  if (actor && actor.isTemporary) {
    throw createHttpError('Temporary accounts cannot create or modify team members.', 403);
  }

  const ownerEmail = getOwnerEmailForGuard();
  if (cleanEmail === ownerEmail) {
    throw createHttpError('Cannot create or overwrite the primary Portfolio Owner account in team sub-users.', 409);
  }

  const store = loadStore();
  const idx = store.users.findIndex((u) => u.email === cleanEmail);
  const now = new Date().toISOString();
  const isOwnerActor = Boolean(actor?.isOwner);

  if (idx !== -1) {
    const cur = store.users[idx];
    const curIsTemp = Boolean(cur.isTemporary || cur.accountType === 'temporary');
    const requestedTempField =
      isTemporary !== undefined ||
      accountType !== undefined ||
      durationPreset !== undefined ||
      expiresAt !== undefined;

    const targetIsTemp = isTemporary !== undefined
      ? Boolean(isTemporary)
      : accountType !== undefined
        ? String(accountType).toLowerCase() === 'temporary'
        : curIsTemp;

    if ((curIsTemp || targetIsTemp || requestedTempField) && !isOwnerActor) {
      throw createHttpError('Only the Portfolio Owner can create or manage temporary team accounts.', 403);
    }

    if (targetIsTemp && role === 'admin') {
      throw createHttpError('Temporary accounts cannot hold Admin privileges. Choose Editor or Viewer.', 400);
    }

    let nextExpiresAt = cur.expiresAt || null;
    let nextDurationPreset = cur.durationPreset || null;
    let nextRevokedAt = cur.revokedAt || null;
    let nextRevokedBy = cur.revokedBy || null;
    let nextRevokeReason = cur.revokeReason || '';
    let nextExpiredAt = cur.expiredAt || null;
    const historyNotes = [];

    if (targetIsTemp) {
      if (durationPreset || expiresAt) {
        const resolved = resolveTemporaryExpiry({ durationPreset, expiresAt, baseTimeMs: Date.now() });
        nextExpiresAt = resolved.expiresAt;
        nextDurationPreset = resolved.durationPreset;
        nextRevokedAt = null;
        nextRevokedBy = null;
        nextRevokeReason = '';
        nextExpiredAt = null;
        historyNotes.push(`Expiry set to ${nextExpiresAt} (${nextDurationPreset})`);
      } else if (!nextExpiresAt) {
        throw createHttpError('Expiration duration or UTC timestamp is required for temporary accounts.', 400);
      }
    } else {
      nextExpiresAt = null;
      nextDurationPreset = null;
      nextRevokedAt = null;
      nextRevokedBy = null;
      nextRevokeReason = '';
      nextExpiredAt = null;
      if (curIsTemp) historyNotes.push('Converted from temporary to permanent account');
    }

    const nextActive = active !== undefined ? Boolean(active) : cur.active !== false;
    if (cur.role !== role) historyNotes.push(`Role changed from ${cur.role} to ${role}`);
    if (cur.active !== nextActive) historyNotes.push(nextActive ? 'Account activated' : 'Account deactivated');

    const next = {
      ...cur,
      name: String(name || cur.name).trim().slice(0, 80) || cur.name,
      role,
      active: nextActive,
      accountType: targetIsTemp ? 'temporary' : 'permanent',
      isTemporary: targetIsTemp,
      expiresAt: nextExpiresAt,
      durationPreset: nextDurationPreset,
      revokedAt: nextRevokedAt,
      revokedBy: nextRevokedBy,
      revokeReason: nextRevokeReason,
      expiredAt: nextExpiredAt,
      ...(passwordHash ? { passwordHash } : {}),
      updatedAt: now,
      accessHistory: appendUserHistoryEntry(cur.accessHistory, {
        action: 'updated',
        by: actor?.email || 'owner',
        note: historyNotes.join(' · ') || 'Updated account details',
        expiresAt: nextExpiresAt
      })
    };

    store.users[idx] = next;
    saveStore(store);

    try {
      const securityStore = require('./authSecurityStore');
      if (passwordHash) {
        securityStore.revokeAllUserSessions(next.email, 'password_changed');
        securityStore.invalidateUserResetTokens(next.email);
      } else if (!next.active) {
        securityStore.revokeUserAccessArtifacts(next.email, 'account_deactivated');
      } else if (cur.role !== next.role) {
        securityStore.revokeAllUserSessions(next.email, 'role_changed');
      } else if (targetIsTemp && nextExpiresAt && new Date(nextExpiresAt).getTime() <= Date.now()) {
        securityStore.revokeUserAccessArtifacts(next.email, 'temporary_access_expired');
      }
    } catch (_) {}

    recordActivity({
      actor,
      action: 'update',
      resourceType: 'user',
      resourceId: next._id,
      summary: `Updated ${next.isTemporary ? 'temporary ' : ''}${next.role} account ${next.email}${next.active ? '' : ' (inactive)'}`
    });
    return sanitizeUserForApi(next);
  }

  // Create new team user
  const wantsTemp = Boolean(isTemporary) || String(accountType || '').toLowerCase() === 'temporary' || Boolean(durationPreset) || Boolean(expiresAt);
  if (wantsTemp && !isOwnerActor) {
    throw createHttpError('Only the Portfolio Owner can create temporary team accounts.', 403);
  }
  if (wantsTemp && role === 'admin') {
    throw createHttpError('Temporary accounts cannot hold Admin privileges. Choose Editor or Viewer.', 400);
  }
  if (!passwordHash) throw createHttpError('Password (min 8 chars) is required for a new user.', 400);

  let tempMeta = {
    accountType: 'permanent',
    isTemporary: false,
    expiresAt: null,
    durationPreset: null
  };
  if (wantsTemp) {
    const resolved = resolveTemporaryExpiry({ durationPreset, expiresAt, baseTimeMs: Date.now() });
    tempMeta = {
      accountType: 'temporary',
      isTemporary: true,
      expiresAt: resolved.expiresAt,
      durationPreset: resolved.durationPreset
    };
  }

  const user = {
    _id: 'usr_' + Date.now() + '_' + crypto.randomBytes(3).toString('hex'),
    email: cleanEmail,
    name: String(name || cleanEmail.split('@')[0]).trim().slice(0, 80),
    role,
    passwordHash,
    active: Boolean(active),
    ...tempMeta,
    revokedAt: null,
    revokedBy: null,
    revokeReason: '',
    expiredAt: null,
    createdBy: actor?.email || ownerEmail,
    accessHistory: [
      {
        at: now,
        action: 'created',
        by: actor?.email || ownerEmail,
        note: tempMeta.isTemporary
          ? `Created temporary ${role} account (${tempMeta.durationPreset}, expires ${tempMeta.expiresAt})`
          : `Created permanent ${role} account`,
        expiresAt: tempMeta.expiresAt
      }
    ],
    createdAt: now,
    updatedAt: now,
    lastLoginAt: null
  };
  store.users.push(user);
  saveStore(store);
  recordActivity({
    actor,
    action: 'create',
    resourceType: 'user',
    resourceId: user._id,
    summary: tempMeta.isTemporary
      ? `Created temporary ${user.role} account ${user.email} (expires ${user.expiresAt})`
      : `Created ${user.role} account ${user.email}`
  });
  return sanitizeUserForApi(user);
}

function extendUserAccess(id, { durationPreset = '', expiresAt = '', addHours = null } = {}, actor = null) {
  if (!actor?.isOwner) {
    throw createHttpError('Only the Portfolio Owner can extend temporary account access.', 403);
  }
  const store = loadStore();
  const idx = store.users.findIndex((u) => u._id === id);
  if (idx === -1) throw createHttpError('Team user not found.', 404);
  const cur = store.users[idx];
  if (!(cur.isTemporary || cur.accountType === 'temporary')) {
    throw createHttpError('Only temporary accounts can be extended.', 400);
  }
  if (cur.role === 'admin') {
    throw createHttpError('Temporary accounts cannot hold Admin privileges.', 400);
  }

  const nowMs = Date.now();
  const curExpMs = cur.expiresAt ? new Date(cur.expiresAt).getTime() : 0;
  const anchorMs = Number.isFinite(curExpMs) && curExpMs > nowMs ? curExpMs : nowMs;
  let resolved;
  if (addHours !== null && addHours !== undefined && addHours !== '') {
    const hrs = Number(addHours);
    if (!Number.isFinite(hrs) || hrs <= 0 || hrs > 24 * 365) {
      throw createHttpError('Additional hours must be between 0.05 and 8760.', 400);
    }
    const targetMs = anchorMs + Math.round(hrs * 60 * 60 * 1000);
    resolved = resolveTemporaryExpiry({ expiresAt: new Date(targetMs).toISOString(), durationPreset: 'custom' });
  } else {
    resolved = resolveTemporaryExpiry({
      durationPreset,
      expiresAt,
      baseTimeMs: durationPreset && durationPreset !== 'custom' ? anchorMs : nowMs
    });
  }

  const nowIso = new Date(nowMs).toISOString();
  const next = {
    ...cur,
    active: true,
    accountType: 'temporary',
    isTemporary: true,
    expiresAt: resolved.expiresAt,
    durationPreset: resolved.durationPreset,
    revokedAt: null,
    revokedBy: null,
    revokeReason: '',
    expiredAt: null,
    updatedAt: nowIso,
    accessHistory: appendUserHistoryEntry(cur.accessHistory, {
      action: 'extended',
      by: actor.email,
      note: `Extended access to ${resolved.expiresAt} (${resolved.durationPreset})`,
      expiresAt: resolved.expiresAt
    })
  };
  store.users[idx] = next;
  saveStore(store);

  recordActivity({
    actor,
    action: 'temp_access_extended',
    resourceType: 'user',
    resourceId: next._id,
    summary: `Extended temporary ${next.role} access for ${next.email} until ${next.expiresAt}`,
    details: { expiresAt: next.expiresAt, durationPreset: next.durationPreset }
  });
  return sanitizeUserForApi(next);
}

function revokeUserAccess(id, { reason = '' } = {}, actor = null) {
  if (!actor?.isOwner) {
    throw createHttpError('Only the Portfolio Owner can revoke temporary account access.', 403);
  }
  const store = loadStore();
  const idx = store.users.findIndex((u) => u._id === id);
  if (idx === -1) throw createHttpError('Team user not found.', 404);
  const cur = store.users[idx];
  if (!(cur.isTemporary || cur.accountType === 'temporary')) {
    throw createHttpError('Only temporary accounts support access revocation. Deactivate or delete permanent accounts instead.', 400);
  }

  const nowIso = new Date().toISOString();
  const cleanReason = String(reason || '').trim().slice(0, 200);
  const next = {
    ...cur,
    active: false,
    revokedAt: nowIso,
    revokedBy: actor.email,
    revokeReason: cleanReason,
    updatedAt: nowIso,
    accessHistory: appendUserHistoryEntry(cur.accessHistory, {
      action: 'revoked',
      by: actor.email,
      note: cleanReason ? `Access revoked: ${cleanReason}` : 'Temporary access revoked immediately by Owner',
      expiresAt: cur.expiresAt || null
    })
  };
  store.users[idx] = next;
  saveStore(store);

  try {
    require('./authSecurityStore').revokeUserAccessArtifacts(next.email, 'temporary_access_revoked');
  } catch (_) {}

  recordActivity({
    actor,
    action: 'temp_access_revoked',
    resourceType: 'user',
    resourceId: next._id,
    summary: `Revoked temporary access for ${next.email}${cleanReason ? ` (${cleanReason})` : ''}`
  });
  return sanitizeUserForApi(next);
}

function deleteUser(id, actor = null) {
  if (actor && actor.isTemporary) {
    throw createHttpError('Temporary accounts cannot delete team members.', 403);
  }
  const store = loadStore();
  const idx = store.users.findIndex((u) => u._id === id);
  if (idx === -1) return null;
  const cur = store.users[idx];
  const curIsTemp = Boolean(cur.isTemporary || cur.accountType === 'temporary');
  if (curIsTemp && !actor?.isOwner) {
    throw createHttpError('Only the Portfolio Owner can permanently delete temporary team accounts.', 403);
  }

  const [removed] = store.users.splice(idx, 1);
  const nowIso = new Date().toISOString();
  if (!Array.isArray(store.deletedUsersHistory)) {
    store.deletedUsersHistory = [];
  }
  store.deletedUsersHistory.unshift({
    _id: removed._id,
    email: removed.email,
    name: removed.name,
    role: removed.role,
    accountType: curIsTemp ? 'temporary' : 'permanent',
    isTemporary: curIsTemp,
    durationPreset: removed.durationPreset || null,
    expiresAt: removed.expiresAt || null,
    revokedAt: removed.revokedAt || null,
    expiredAt: removed.expiredAt || null,
    createdAt: removed.createdAt || null,
    createdBy: removed.createdBy || null,
    lastLoginAt: removed.lastLoginAt || null,
    deletedAt: nowIso,
    deletedBy: actor?.email || 'owner',
    status: 'deleted',
    accessHistory: Array.isArray(removed.accessHistory) ? removed.accessHistory : []
  });
  if (store.deletedUsersHistory.length > 200) {
    store.deletedUsersHistory = store.deletedUsersHistory.slice(0, 200);
  }
  saveStore(store);

  try {
    require('./authSecurityStore').deleteAccountSecurityData(removed.email);
  } catch (_) {}
  recordActivity({
    actor,
    action: 'delete',
    resourceType: 'user',
    resourceId: removed._id,
    summary: `Permanently deleted ${curIsTemp ? 'temporary ' : ''}${removed.role} account ${removed.email} (CMS records preserved)`
  });
  return {
    _id: removed._id,
    email: removed.email,
    name: removed.name,
    role: removed.role,
    accountType: curIsTemp ? 'temporary' : 'permanent',
    isTemporary: curIsTemp,
    deletedAt: nowIso
  };
}

function listDeletedUsersHistory(limit = 50) {
  const store = loadStore();
  const list = Array.isArray(store.deletedUsersHistory) ? store.deletedUsersHistory : [];
  return list.slice(0, Math.max(1, Math.min(200, Number(limit) || 50)));
}

function listActivityLogs(limit = 50) {
  const store = loadStore();
  return store.activityLogs.slice(0, Math.max(1, Math.min(200, Number(limit) || 50)));
}

function searchPublicSite(query = '') {
  const q = String(query || '').toLowerCase().trim();
  if (!q) return { projects: [], blogs: [], skills: [] };
  const store = loadStore();
  const projects = store.projects
    .filter((p) => isProjectPublished(p) && (`${p.title} ${p.description} ${(p.technologies || []).join(' ')}`).toLowerCase().includes(q))
    .map(decorateProject)
    .slice(0, 8);
  const blogs = store.blogs
    .filter((b) => isBlogPublished(b) && (`${b.title} ${b.excerpt} ${(b.tags || []).join(' ')}`).toLowerCase().includes(q))
    .map((b) => decorateBlog(store, b))
    .slice(0, 8);
  const skills = store.skills
    .filter((s) => isSkillVisible(s) && String(s.name || '').toLowerCase().includes(q))
    .slice(0, 10);
  return { projects, blogs, skills };
}

module.exports = {
  TEMP_DURATION_PRESETS_MS,
  slugify,
  strictSlugify,
  loadStore,
  saveStore,
  recordActivity,
  isProjectPublished,
  normalizeStoredProject,
  decorateProject,
  findProjectIndex,
  upsertSyncedProject,
  findBlogIndex,
  upsertSyncedBlog,
  isBlogPublished,
  normalizeStoredBlog,
  decorateBlog,
  isSkillVisible,
  normalizeStoredSkill,
  isExperienceVisible,
  normalizeStoredExperience,
  isTestimonialVisible,
  normalizeStoredTestimonial,
  getMissingProjectFields,
  listProjects,
  getProjectBySlugOrId,
  createProject,
  updateProject,
  deleteProject,
  reorderProjects,
  listBlogs,
  getBlogBySlugOrId,
  createBlog,
  updateBlog,
  deleteBlog,
  toggleBlogLike,
  resetBlogLikes,
  addBlogComment,
  moderateBlogComment,
  getBlogStats,
  listSubscribers,
  subscribeNewsletter,
  confirmNewsletterToken,
  createSignedUnsubscribeToken,
  getSubscriberStatusByEmail,
  unsubscribeNewsletter,
  updateSubscriberStatus,
  deleteSubscriber,
  listNewsletterCampaigns,
  getNewsletterCampaign,
  createNewsletterCampaign,
  updateNewsletterCampaign,
  deleteNewsletterCampaign,
  getActiveSubscribersForBroadcast,
  recordNewsletterCampaignDelivery,
  listSkills,
  getSkillById,
  findSkillIndex,
  upsertSyncedSkill,
  createSkill,
  updateSkill,
  deleteSkill,
  reorderSkills,
  listExperiences,
  getExperienceById,
  findExperienceIndex,
  upsertSyncedExperience,
  createExperience,
  updateExperience,
  deleteExperience,
  reorderExperiences,
  isTestimonialDeleted,
  markTestimonialDeleted,
  getTestimonialMarkerKeys,
  listTestimonials,
  getTestimonialById,
  findTestimonialIndex,
  upsertSyncedTestimonial,
  createTestimonial,
  updateTestimonial,
  deleteTestimonial,
  reorderTestimonials,
  listThemes,
  getThemeByIdOrSlug,
  createTheme,
  updateTheme,
  activateTheme,
  deleteTheme,
  resetThemeToDefault,
  resolveEffectiveThemeSelection,
  getEffectiveDefaultAccent,
  getSettings,
  updateSettings,
  resetSettings,
  listMediaAssets,
  findMediaReferences,
  recordMediaAsset,
  deleteMediaAsset,
  deleteUploadedResume,
  computeUserAccessState,
  listUsers,
  findUserByEmail,
  findUserById,
  touchUserLogin,
  markUserExpired,
  updateUserPasswordHash,
  upsertUser,
  extendUserAccess,
  revokeUserAccess,
  deleteUser,
  listDeletedUsersHistory,
  listActivityLogs,
  searchPublicSite,
  hydrateFromMongoIfAvailable,
  ensureHydratedForRequest,
  flushPendingMongoWrites,
  getMongoPersistenceStatus,
  isExplicitInitRequested,
  CMS_INIT_ENV_KEY,
  CMS_INIT_ENV_VALUE,
  resetInMemoryCacheForTests
};
