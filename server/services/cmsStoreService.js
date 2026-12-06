const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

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

function normalizeThemesList(rawThemes, defaultSlug = 'orange') {
  const now = new Date().toISOString();
  const normDefault = defaultSlug === 'green' ? 'emerald' : (defaultSlug || 'orange');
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
      isDefault: false,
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
      isDefault: false,
      tokens,
      createdAt: item.createdAt || now,
      updatedAt: item.updatedAt || now
    });
  }

  const normalized = Array.from(bySlug.values());
  let defaultItem = normalized.find((t) => t.slug === normDefault);
  if (!defaultItem) defaultItem = normalized[0];
  if (defaultItem) {
    defaultItem.isDefault = true;
    defaultItem.isActive = true;
  }
  return normalized;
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
      maintenance: {
        enabled: false,
        message: 'Portfolio is undergoing scheduled maintenance. Back shortly.'
      },
      updatedAt: now
    },
    themes: buildSeedThemes('orange', now),
    users: [],
    activityLogs: [],
    mediaAssets: []
  };
}

function loadStore() {
  ensureDir(DATA_DIR);
  try {
    if (fs.existsSync(CMS_FILE)) {
      const raw = fs.readFileSync(CMS_FILE, 'utf8');
      if (raw && raw.trim()) {
        const parsed = JSON.parse(raw);
        const seed = createInitialSeedData();
        const mergedSeo = { ...seed.settings.seo, ...(parsed.settings?.seo || {}) };
        if (!mergedSeo.canonicalBase || mergedSeo.canonicalBase === 'https://geeooh.dev') {
          mergedSeo.canonicalBase = seed.settings.seo.canonicalBase;
        }
        const mergedSettings = {
          ...seed.settings,
          ...(parsed.settings || {}),
          heroSection: { ...seed.settings.heroSection, ...(parsed.settings?.heroSection || {}) },
          aboutSection: { ...seed.settings.aboutSection, ...(parsed.settings?.aboutSection || {}) },
          newsletterSection: { ...seed.settings.newsletterSection, ...(parsed.settings?.newsletterSection || {}) },
          contactInfo: { ...seed.settings.contactInfo, ...(parsed.settings?.contactInfo || {}) },
          socialLinks: { ...seed.settings.socialLinks, ...(parsed.settings?.socialLinks || {}) },
          seo: mergedSeo,
          discoveryRing: { ...seed.settings.discoveryRing, ...(parsed.settings?.discoveryRing || {}) },
          maintenance: { ...seed.settings.maintenance, ...(parsed.settings?.maintenance || {}) }
        };
        const themes = normalizeThemesList(parsed.themes, mergedSettings.accentColor || 'orange');
        const activeDef = themes.find((t) => t.isDefault) || themes[0];
        if (activeDef) mergedSettings.accentColor = activeDef.slug;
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
          blogLikes: parsed.blogLikes && typeof parsed.blogLikes === 'object' ? parsed.blogLikes : {},
          newsletterSubscribers: Array.isArray(parsed.newsletterSubscribers) ? parsed.newsletterSubscribers : [],
          skills: Array.isArray(parsed.skills)
            ? parsed.skills.map((s, idx) => normalizeStoredSkill(s, idx)).filter(Boolean)
            : seed.skills,
          experiences: Array.isArray(parsed.experiences)
            ? parsed.experiences.map((e, idx) => normalizeStoredExperience(e, idx)).filter(Boolean)
            : seed.experiences,
          testimonials: Array.isArray(parsed.testimonials)
            ? parsed.testimonials.map((t, idx) => normalizeStoredTestimonial(t, idx)).filter(Boolean)
            : seed.testimonials,
          users: Array.isArray(parsed.users) ? parsed.users : [],
          activityLogs: Array.isArray(parsed.activityLogs) ? parsed.activityLogs : [],
          mediaAssets: Array.isArray(parsed.mediaAssets) ? parsed.mediaAssets : []
        };
      }
    }
  } catch (err) {
    console.warn('[cmsStoreService] Read error, using defaults:', err.message);
  }
  const initial = createInitialSeedData();
  saveStore(initial);
  return initial;
}

function saveStore(data) {
  ensureDir(DATA_DIR);
  const payload = JSON.stringify(data, null, 2);
  const tmp = `${CMS_FILE}.${process.pid}.tmp`;
  try {
    fs.writeFileSync(tmp, payload, 'utf8');
    try {
      fs.renameSync(tmp, CMS_FILE);
    } catch (renameErr) {
      if (renameErr && ['EPERM', 'EBUSY', 'EXDEV', 'EACCES'].includes(renameErr.code)) {
        fs.writeFileSync(CMS_FILE, payload, 'utf8');
      } else {
        throw renameErr;
      }
    }
  } finally {
    try {
      if (fs.existsSync(tmp)) fs.unlinkSync(tmp);
    } catch (_) {}
  }
  return data;
}

function recordActivity({ actor, action, resourceType, resourceId = '', summary = '' }) {
  const store = loadStore();
  const entry = {
    _id: 'act_' + Date.now() + '_' + crypto.randomBytes(3).toString('hex'),
    actorEmail: actor?.email || actor?.sub || 'system',
    actorRole: actor?.role || 'admin',
    action: String(action || 'update').slice(0, 60),
    resourceType: String(resourceType || 'system').slice(0, 60),
    resourceId: String(resourceId || '').slice(0, 100),
    summary: String(summary || '').slice(0, 400),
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
  if (rawTimeline && typeof rawTimeline === 'object' && !Array.isArray(rawTimeline)) {
    const duration = String(rawTimeline.duration || '').trim().slice(0, 80);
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
  const title = String(raw.title || raw.name || '').trim();
  if (!title) return null;
  const slug = String(raw.slug || '').trim() || slugify(title);
  const rawStatus = typeof raw.status === 'string' ? raw.status.trim().toLowerCase() : '';
  const status = ['draft', 'published', 'archived'].includes(rawStatus)
    ? rawStatus
    : (raw.published === false ? 'draft' : 'published');
  const rawCategory = String(raw.category || 'fullstack').trim().toLowerCase();
  const category = ['fullstack', 'frontend', 'backend', 'ai', 'mobile', 'other'].includes(rawCategory)
    ? rawCategory
    : 'fullstack';
  const fallbackImg = raw.heroImage || raw.coverImage || raw.image || raw.thumbnail || '';
  return {
    ...raw,
    _id: String(raw._id || raw.id || ('proj_' + slug)),
    title,
    slug,
    category,
    description: String(raw.description || raw.summary || '').trim(),
    technologies: normalizeStringList(raw.technologies, 24, 60),
    tags: normalizeStringList(raw.tags, 20, 60),
    images: normalizeProjectImages(raw.images, title, fallbackImg),
    stats: {
      stars: Math.max(0, Number(raw.stats?.stars) || 0),
      forks: Math.max(0, Number(raw.stats?.forks) || 0),
      views: Math.max(0, Number(raw.stats?.views) || 0)
    },
    links: {
      live: sanitizeUrl(raw.links?.live || raw.liveUrl || '', true),
      github: sanitizeUrl(raw.links?.github || raw.githubUrl || '', false),
      demo: sanitizeUrl(raw.links?.demo || raw.demoUrl || '', true)
    },
    status,
    featured: Boolean(raw.featured),
    order: typeof raw.order === 'number' ? raw.order : idx,
    createdAt: raw.createdAt || new Date().toISOString(),
    updatedAt: raw.updatedAt || raw.createdAt || new Date().toISOString()
  };
}

function isBlogPublished(b) {
  if (!b || typeof b !== 'object') return false;
  if (typeof b.status === 'string' && b.status.trim()) {
    return b.status.trim().toLowerCase() === 'published';
  }
  if (typeof b.published === 'boolean') return b.published;
  if (typeof b.isPublished === 'boolean') return b.isPublished;
  return true;
}

function normalizeStoredBlog(raw, idx = 0) {
  if (!raw || typeof raw !== 'object') return null;
  const doc = typeof raw.toObject === 'function' ? raw.toObject() : raw;
  const title = String(doc.title || doc.name || '').trim();
  if (!title) return null;
  const slug = String(doc.slug || '').trim() || slugify(title);
  const rawStatus = typeof doc.status === 'string' ? doc.status.trim().toLowerCase() : '';
  const status = ['draft', 'published', 'archived'].includes(rawStatus)
    ? rawStatus
    : (doc.published === false || doc.isPublished === false ? 'draft' : 'published');
  const content = String(doc.content || doc.body || doc.markdown || '').trim();
  const rawExcerpt = String(doc.excerpt || doc.summary || doc.description || '').trim();
  const excerpt = rawExcerpt || content.replace(/[#>*`\n]+/g, ' ').trim().slice(0, 220);
  const rawCover = doc.coverImage || doc.image || doc.thumbnail || doc.heroImage || '';
  const coverImage = sanitizeUrl(rawCover, true) || `/og-image/blog/${slug}.svg`;
  const tags = normalizeStringList(doc.tags, 15, 60);
  const category = String(doc.category || 'engineering').trim().toLowerCase().slice(0, 40) || 'engineering';
  const readTime = Math.max(1, Number(doc.readTime || doc.readingTime) || estimateReadTime(content || excerpt));
  const authorObj = doc.author && typeof doc.author === 'object' ? doc.author : null;
  const author = {
    name: String(authorObj?.name || (typeof doc.author === 'string' ? doc.author : '') || 'Ganiyu Usman (GEEOOH)').slice(0, 80),
    avatar: sanitizeUrl(authorObj?.avatar || '/assets/images/ganiyu usman.png', true),
    bio: String(authorObj?.bio || 'Full-Stack Software Engineer building scalable web applications and real-time systems.').slice(0, 300)
  };
  const createdAt = doc.createdAt || doc.date || new Date().toISOString();
  const publishedAt = status === 'published' ? (doc.publishedAt || doc.date || createdAt) : (doc.publishedAt || null);
  return {
    ...doc,
    _id: String(doc._id || doc.id || `blog_${slug}_${idx}`),
    title: title.slice(0, 180),
    slug,
    excerpt: excerpt.slice(0, 400),
    content: content.slice(0, 60000),
    category,
    tags,
    coverImage,
    readTime,
    author,
    status,
    featured: Boolean(doc.featured),
    views: Math.max(0, Number(doc.views) || 0),
    likes: Math.max(0, Number(doc.likes) || 0),
    comments: Array.isArray(doc.comments) ? doc.comments : [],
    publishedAt,
    createdAt,
    updatedAt: doc.updatedAt || createdAt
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

function isSkillVisible(s) {
  if (!s || typeof s !== 'object') return false;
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
  return {
    ...doc,
    _id: String(doc._id || doc.id || `sk_${slugify(name)}_${idx}`),
    name: name.slice(0, 80),
    level,
    category: normalizeSkillCategory(doc.category),
    icon: String(doc.icon || 'code').slice(0, 40),
    order: typeof doc.order === 'number' ? doc.order : idx,
    visible: isSkillVisible(doc)
  };
}

function isExperienceVisible(e) {
  if (!e || typeof e !== 'object') return false;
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
  return {
    ...doc,
    _id: String(doc._id || doc.id || `exp_${slugify(title || organization)}_${idx}`),
    type,
    title: (title || organization).slice(0, 120),
    organization: organization.slice(0, 120),
    location: String(doc.location || '').trim().slice(0, 100),
    startDate: String(doc.startDate || doc.from || '').slice(0, 30),
    endDate: doc.current ? '' : String(doc.endDate || doc.to || '').slice(0, 30),
    current: Boolean(doc.current),
    description: String(doc.description || doc.summary || '').trim().slice(0, 2000),
    skills: normalizeStringList(doc.skills || doc.technologies, 20, 60),
    achievements: Array.isArray(doc.achievements)
      ? doc.achievements.map((a) => String(a || '').trim()).filter(Boolean).slice(0, 15)
      : String(doc.achievements || '').split(/\n+/).map((a) => a.trim()).filter(Boolean).slice(0, 15),
    color: String(doc.color || '').trim().slice(0, 30),
    order: typeof doc.order === 'number' ? doc.order : idx,
    visible: isExperienceVisible(doc)
  };
}

function isTestimonialVisible(t) {
  if (!t || typeof t !== 'object') return false;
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
  return {
    ...doc,
    _id: String(doc._id || doc.id || `tm_${slugify(name || 'client')}_${idx}`),
    name: (name || 'Client').slice(0, 100),
    role: String(doc.role || doc.position || doc.title || doc.jobTitle || '').trim().slice(0, 100),
    company: String(doc.company || doc.organization || doc.org || '').trim().slice(0, 100),
    quote: quote.slice(0, 1500),
    rating: Math.max(1, Math.min(5, Number(doc.rating) || 5)),
    impact: {
      metrics: rawMetrics.filter((m) => m && m.value && m.label).slice(0, 4)
    },
    status,
    featured: Boolean(doc.featured),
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
  const idx = store.projects.findIndex((p) => p._id === idOrSlug || p.slug === idOrSlug);
  if (idx === -1) return null;
  const proj = store.projects[idx];
  if (!includeDrafts && !isProjectPublished(proj)) return null;
  if (incrementViews) {
    proj.stats = { ...(proj.stats || { stars: 0, forks: 0, views: 0 }), views: Number(proj.stats?.views || 0) + 1 };
    saveStore(store);
  }
  return decorateProject(proj);
}

function createProject(input = {}, actor = null) {
  const store = loadStore();
  const title = String(input.title || '').trim();
  if (!title) throw new Error('Project title is required.');
  const baseSlug = slugify(input.slug || title);
  let slug = baseSlug;
  let counter = 2;
  while (store.projects.some((p) => p.slug === slug)) {
    slug = `${baseSlug}-${counter++}`;
  }
  const now = new Date().toISOString();
  const normalizedImpact = normalizeProjectImpact(input.impact);
  const normalizedCredentials = normalizeProjectCredentials(input.credentials);
  const normalizedFeedback = normalizeClientFeedback(input.clientFeedback);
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
      live: sanitizeUrl(input.links?.live || '', true),
      github: sanitizeUrl(input.links?.github || '', false),
      demo: sanitizeUrl(input.links?.demo || '', true)
    },
    timeline: normalizeProjectTimeline(input.timeline, ''),
    role: String(input.role || '').trim().slice(0, 100),
    duration: String(input.duration || '').trim().slice(0, 80),
    repoName: String(input.repoName || '').trim().slice(0, 120),
    status: ['draft', 'published', 'archived'].includes(input.status) ? input.status : (input.published === true ? 'published' : 'draft'),
    featured: Boolean(input.featured),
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
  const idx = store.projects.findIndex((p) => p._id === idOrSlug || p.slug === idOrSlug);
  if (idx === -1) return null;
  const cur = store.projects[idx];
  const next = { ...cur };

  if (typeof patch.title === 'string' && patch.title.trim()) next.title = patch.title.trim().slice(0, 140);
  if (typeof patch.slug === 'string' && patch.slug.trim()) {
    const candidate = slugify(patch.slug);
    if (!store.projects.some((p, i) => i !== idx && p.slug === candidate)) {
      next.slug = candidate;
    }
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
      live: patch.links.live !== undefined ? sanitizeUrl(patch.links.live, true) : (cur.links?.live || ''),
      github: patch.links.github !== undefined ? sanitizeUrl(patch.links.github, false) : (cur.links?.github || ''),
      demo: patch.links.demo !== undefined ? sanitizeUrl(patch.links.demo, true) : (cur.links?.demo || '')
    };
  }
  if (patch.timeline !== undefined) {
    next.timeline = normalizeProjectTimeline(patch.timeline, cur.timeline || '');
  }
  if (typeof patch.role === 'string') next.role = patch.role.trim().slice(0, 100);
  if (typeof patch.duration === 'string') next.duration = patch.duration.trim().slice(0, 80);
  if (typeof patch.repoName === 'string') next.repoName = patch.repoName.trim().slice(0, 120);
  if (['draft', 'published', 'archived'].includes(patch.status)) next.status = patch.status;
  if (typeof patch.featured === 'boolean') next.featured = patch.featured;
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
  const idx = store.projects.findIndex((p) => p._id === idOrSlug || p.slug === idOrSlug);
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
  const map = new Map(orderedIds.map((id, idx) => [String(id), idx]));
  store.projects.forEach((p, fallback) => {
    if (map.has(p._id)) p.order = map.get(p._id);
    else p.order = orderedIds.length + fallback;
  });
  store.projects.sort((a, b) => a.order - b.order);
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
  const likeBucket = store.blogLikes[blog._id] || {};
  const hasDynamicLikes = Object.keys(likeBucket).length > 0 || blog.likesSeedOffset !== undefined;
  const totalLikes = hasDynamicLikes
    ? Math.max(0, Object.keys(likeBucket).length + Number(blog.likesSeedOffset ?? blog.likes ?? 0))
    : Math.max(0, Number(blog.likes || 0));
  const liked = Boolean(visitorHash && likeBucket[visitorHash]);
  const comments = Array.isArray(blog.comments) ? blog.comments : [];
  return {
    ...blog,
    likes: totalLikes,
    liked,
    commentsCount: comments.filter((c) => c.approved !== false).length
  };
}

function listBlogs({ includeDrafts = false, category, tag, search, page = 1, limit = 20, visitorHash = '' } = {}) {
  const store = loadStore();
  let items = store.blogs.slice();
  if (!includeDrafts) {
    items = items.filter(isBlogPublished);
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
  const idx = store.blogs.findIndex((b) => b._id === idOrSlug || b.slug === idOrSlug);
  if (idx === -1) return null;
  const blog = store.blogs[idx];
  if (!includeDrafts && !isBlogPublished(blog)) return null;
  if (incrementViews) {
    blog.views = Number(blog.views || 0) + 1;
    saveStore(store);
  }
  return decorateBlog(store, blog, visitorHash);
}

function createBlog(input = {}, actor = null) {
  const store = loadStore();
  const title = String(input.title || '').trim();
  if (!title) throw new Error('Blog title is required.');
  const content = String(input.content || '').trim();
  if (!content) throw new Error('Blog content is required.');

  const baseSlug = slugify(input.slug || title);
  let slug = baseSlug;
  let counter = 2;
  while (store.blogs.some((b) => b.slug === slug)) {
    slug = `${baseSlug}-${counter++}`;
  }
  const now = new Date().toISOString();
  const status = ['draft', 'published', 'archived'].includes(input.status) ? input.status : 'draft';
  const blog = {
    _id: 'blog_' + Date.now() + '_' + crypto.randomBytes(3).toString('hex'),
    title: title.slice(0, 180),
    slug,
    excerpt: String(input.excerpt || content.replace(/[#>*`\n]+/g, ' ').trim().slice(0, 220)).slice(0, 400),
    content: content.slice(0, 60000),
    category: String(input.category || 'engineering').trim().toLowerCase().slice(0, 40) || 'engineering',
    tags: Array.isArray(input.tags)
      ? input.tags.map((t) => String(t).trim()).filter(Boolean).slice(0, 15)
      : String(input.tags || '').split(',').map((t) => t.trim()).filter(Boolean).slice(0, 15),
    coverImage: sanitizeUrl(input.coverImage || `/og-image/blog/${slug}.svg`, true),
    readTime: estimateReadTime(content),
    author: {
      name: String(input.author?.name || store.settings.heroSection?.title || 'Ganiyu Usman (GEEOOH)').slice(0, 80),
      avatar: sanitizeUrl(input.author?.avatar || store.settings.heroSection?.profileImage || '/assets/images/ganiyu usman.png', true),
      bio: String(input.author?.bio || 'Full-Stack Software Engineer building scalable web applications and real-time systems.').slice(0, 300)
    },
    status,
    featured: Boolean(input.featured),
    views: 0,
    likes: 0,
    likesSeedOffset: 0,
    comments: [],
    publishedAt: status === 'published' ? (input.publishedAt || now) : null,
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
  const idx = store.blogs.findIndex((b) => b._id === idOrSlug || b.slug === idOrSlug);
  if (idx === -1) return null;
  const cur = store.blogs[idx];
  const next = { ...cur };

  if (typeof patch.title === 'string' && patch.title.trim()) next.title = patch.title.trim().slice(0, 180);
  if (typeof patch.slug === 'string' && patch.slug.trim()) {
    const candidate = slugify(patch.slug);
    if (!store.blogs.some((b, i) => i !== idx && b.slug === candidate)) next.slug = candidate;
  }
  if (typeof patch.excerpt === 'string') next.excerpt = patch.excerpt.trim().slice(0, 400);
  if (typeof patch.content === 'string') {
    next.content = patch.content.trim().slice(0, 60000);
    next.readTime = estimateReadTime(next.content);
  }
  if (typeof patch.category === 'string' && patch.category.trim()) {
    next.category = patch.category.trim().toLowerCase().slice(0, 40);
  }
  if (Array.isArray(patch.tags)) {
    next.tags = patch.tags.map((t) => String(t).trim()).filter(Boolean).slice(0, 15);
  } else if (typeof patch.tags === 'string') {
    next.tags = patch.tags.split(',').map((t) => t.trim()).filter(Boolean).slice(0, 15);
  }
  if (typeof patch.coverImage === 'string') {
    next.coverImage = sanitizeUrl(patch.coverImage, true) || `/og-image/blog/${next.slug}.svg`;
  }
  if (typeof patch.featured === 'boolean') next.featured = patch.featured;
  if (['draft', 'published', 'archived'].includes(patch.status)) {
    next.status = patch.status;
    if (next.status === 'published' && !next.publishedAt) {
      next.publishedAt = new Date().toISOString();
    }
  }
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
  const idx = store.blogs.findIndex((b) => b._id === idOrSlug || b.slug === idOrSlug);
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
  const idx = store.blogs.findIndex((b) => b._id === idOrSlug || b.slug === idOrSlug);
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
  const idx = store.blogs.findIndex((b) => b._id === idOrSlug || b.slug === idOrSlug);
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
  const idx = store.blogs.findIndex((b) => b._id === idOrSlug || b.slug === idOrSlug);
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
  const blog = store.blogs.find((b) => b._id === blogIdOrSlug || b.slug === blogIdOrSlug);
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
    drafts: blogs.filter((b) => !isBlogPublished(b)).length,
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

function unsubscribeNewsletter({ email, token }) {
  const store = loadStore();
  let sub = null;
  if (token) {
    const hash = sha256(token);
    sub = store.newsletterSubscribers.find((s) => s.unsubTokenHash === hash);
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

// ===== SKILLS CRUD =====
function listSkills({ includeHidden = false } = {}) {
  const store = loadStore();
  let items = store.skills.slice();
  if (!includeHidden) items = items.filter(isSkillVisible);
  items.sort((a, b) => (a.order ?? 999) - (b.order ?? 999) || b.level - a.level);
  return items;
}

function createSkill(input = {}, actor = null) {
  const store = loadStore();
  const name = String(input.name || '').trim();
  if (!name) throw new Error('Skill name is required.');
  const skill = {
    _id: 'sk_' + Date.now() + '_' + crypto.randomBytes(3).toString('hex'),
    name: name.slice(0, 80),
    level: Math.max(1, Math.min(100, Number(input.level) || 80)),
    category: ['frontend', 'backend', 'database', 'tools', 'devops', 'other'].includes(input.category) ? input.category : 'frontend',
    icon: String(input.icon || 'code').slice(0, 40),
    order: typeof input.order === 'number' ? input.order : store.skills.length,
    visible: input.visible !== false
  };
  store.skills.push(skill);
  saveStore(store);
  recordActivity({ actor, action: 'create', resourceType: 'skill', resourceId: skill._id, summary: `Added skill "${skill.name}" (${skill.level}%)` });
  return skill;
}

function updateSkill(id, patch = {}, actor = null) {
  const store = loadStore();
  const idx = store.skills.findIndex((s) => s._id === id);
  if (idx === -1) return null;
  const cur = store.skills[idx];
  const next = {
    ...cur,
    ...(typeof patch.name === 'string' && patch.name.trim() ? { name: patch.name.trim().slice(0, 80) } : {}),
    ...(patch.level !== undefined ? { level: Math.max(1, Math.min(100, Number(patch.level) || cur.level)) } : {}),
    ...(patch.category && ['frontend', 'backend', 'database', 'tools', 'devops', 'other'].includes(patch.category) ? { category: patch.category } : {}),
    ...(typeof patch.icon === 'string' ? { icon: patch.icon.trim().slice(0, 40) } : {}),
    ...(typeof patch.order === 'number' ? { order: patch.order } : {}),
    ...(typeof patch.visible === 'boolean' ? { visible: patch.visible } : {})
  };
  store.skills[idx] = next;
  saveStore(store);
  recordActivity({ actor, action: 'update', resourceType: 'skill', resourceId: next._id, summary: `Updated skill "${next.name}"` });
  return next;
}

function deleteSkill(id, actor = null) {
  const store = loadStore();
  const idx = store.skills.findIndex((s) => s._id === id);
  if (idx === -1) return null;
  const [removed] = store.skills.splice(idx, 1);
  saveStore(store);
  recordActivity({ actor, action: 'delete', resourceType: 'skill', resourceId: removed._id, summary: `Deleted skill "${removed.name}"` });
  return removed;
}

// ===== EXPERIENCES CRUD =====
function listExperiences({ includeHidden = false } = {}) {
  const store = loadStore();
  let items = store.experiences.slice();
  if (!includeHidden) items = items.filter(isExperienceVisible);
  items.sort((a, b) => (a.order ?? 999) - (b.order ?? 999) || new Date(b.startDate || 0).getTime() - new Date(a.startDate || 0).getTime());
  return items;
}

function createExperience(input = {}, actor = null) {
  const store = loadStore();
  const title = String(input.title || '').trim();
  const organization = String(input.organization || '').trim();
  if (!title || !organization) throw new Error('Title and organization are required.');
  const exp = {
    _id: 'exp_' + Date.now() + '_' + crypto.randomBytes(3).toString('hex'),
    type: ['work', 'education', 'certification'].includes(input.type) ? input.type : 'work',
    title: title.slice(0, 120),
    organization: organization.slice(0, 120),
    location: String(input.location || '').trim().slice(0, 100),
    startDate: String(input.startDate || new Date().toISOString().slice(0, 10)).slice(0, 30),
    endDate: input.current ? '' : String(input.endDate || '').slice(0, 30),
    current: Boolean(input.current),
    description: String(input.description || '').trim().slice(0, 2000),
    skills: Array.isArray(input.skills)
      ? input.skills.map((s) => String(s).trim()).filter(Boolean).slice(0, 20)
      : String(input.skills || '').split(',').map((s) => s.trim()).filter(Boolean).slice(0, 20),
    achievements: Array.isArray(input.achievements)
      ? input.achievements.map((a) => String(a).trim()).filter(Boolean).slice(0, 15)
      : String(input.achievements || '').split('\n').map((a) => a.trim()).filter(Boolean).slice(0, 15),
    color: String(input.color || '').trim().slice(0, 30),
    order: typeof input.order === 'number' ? input.order : store.experiences.length,
    visible: input.visible !== false
  };
  store.experiences.push(exp);
  saveStore(store);
  recordActivity({ actor, action: 'create', resourceType: 'experience', resourceId: exp._id, summary: `Added ${exp.type} "${exp.title}" at ${exp.organization}` });
  return exp;
}

function updateExperience(id, patch = {}, actor = null) {
  const store = loadStore();
  const idx = store.experiences.findIndex((e) => e._id === id);
  if (idx === -1) return null;
  const cur = store.experiences[idx];
  const next = { ...cur };
  if (['work', 'education', 'certification'].includes(patch.type)) next.type = patch.type;
  if (typeof patch.title === 'string' && patch.title.trim()) next.title = patch.title.trim().slice(0, 120);
  if (typeof patch.organization === 'string' && patch.organization.trim()) next.organization = patch.organization.trim().slice(0, 120);
  if (typeof patch.location === 'string') next.location = patch.location.trim().slice(0, 100);
  if (typeof patch.startDate === 'string') next.startDate = patch.startDate.slice(0, 30);
  if (typeof patch.current === 'boolean') next.current = patch.current;
  if (typeof patch.endDate === 'string') next.endDate = next.current ? '' : patch.endDate.slice(0, 30);
  if (typeof patch.description === 'string') next.description = patch.description.trim().slice(0, 2000);
  if (Array.isArray(patch.skills)) next.skills = patch.skills.map((s) => String(s).trim()).filter(Boolean).slice(0, 20);
  else if (typeof patch.skills === 'string') next.skills = patch.skills.split(',').map((s) => s.trim()).filter(Boolean).slice(0, 20);
  if (Array.isArray(patch.achievements)) next.achievements = patch.achievements.map((a) => String(a).trim()).filter(Boolean).slice(0, 15);
  else if (typeof patch.achievements === 'string') next.achievements = patch.achievements.split('\n').map((a) => a.trim()).filter(Boolean).slice(0, 15);
  if (typeof patch.color === 'string') next.color = patch.color.trim().slice(0, 30);
  if (typeof patch.order === 'number') next.order = patch.order;
  if (typeof patch.visible === 'boolean') next.visible = patch.visible;

  store.experiences[idx] = next;
  saveStore(store);
  recordActivity({ actor, action: 'update', resourceType: 'experience', resourceId: next._id, summary: `Updated experience "${next.title}"` });
  return next;
}

function deleteExperience(id, actor = null) {
  const store = loadStore();
  const idx = store.experiences.findIndex((e) => e._id === id);
  if (idx === -1) return null;
  const [removed] = store.experiences.splice(idx, 1);
  saveStore(store);
  recordActivity({ actor, action: 'delete', resourceType: 'experience', resourceId: removed._id, summary: `Deleted experience "${removed.title}"` });
  return removed;
}

// ===== TESTIMONIALS CRUD =====
function listTestimonials({ includeHidden = false } = {}) {
  const store = loadStore();
  let items = store.testimonials.slice();
  if (!includeHidden) {
    items = items.filter(isTestimonialVisible);
  }
  items.sort((a, b) => (a.order ?? 999) - (b.order ?? 999) || new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());
  return items;
}

function createTestimonial(input = {}, actor = null) {
  const store = loadStore();
  const name = String(input.name || '').trim();
  const quote = String(input.quote || '').trim();
  if (!name || !quote) throw new Error('Client name and testimonial quote are required.');
  const tm = {
    _id: 'tm_' + Date.now() + '_' + crypto.randomBytes(3).toString('hex'),
    name: name.slice(0, 100),
    role: String(input.role || '').trim().slice(0, 100),
    company: String(input.company || '').trim().slice(0, 100),
    quote: quote.slice(0, 1500),
    rating: Math.max(1, Math.min(5, Number(input.rating) || 5)),
    impact: {
      metrics: Array.isArray(input.impact?.metrics)
        ? input.impact.metrics.filter((m) => m && m.value && m.label).slice(0, 4)
        : []
    },
    status: ['approved', 'pending', 'hidden'].includes(input.status) ? input.status : 'approved',
    featured: Boolean(input.featured),
    order: typeof input.order === 'number' ? input.order : store.testimonials.length,
    createdAt: new Date().toISOString()
  };
  store.testimonials.push(tm);
  saveStore(store);
  recordActivity({ actor, action: 'create', resourceType: 'testimonial', resourceId: tm._id, summary: `Added testimonial from ${tm.name}` });
  return tm;
}

function updateTestimonial(id, patch = {}, actor = null) {
  const store = loadStore();
  const idx = store.testimonials.findIndex((t) => t._id === id);
  if (idx === -1) return null;
  const cur = store.testimonials[idx];
  const next = { ...cur };
  if (typeof patch.name === 'string' && patch.name.trim()) next.name = patch.name.trim().slice(0, 100);
  if (typeof patch.role === 'string') next.role = patch.role.trim().slice(0, 100);
  if (typeof patch.company === 'string') next.company = patch.company.trim().slice(0, 100);
  if (typeof patch.quote === 'string' && patch.quote.trim()) next.quote = patch.quote.trim().slice(0, 1500);
  if (patch.rating !== undefined) next.rating = Math.max(1, Math.min(5, Number(patch.rating) || cur.rating));
  if (patch.impact && Array.isArray(patch.impact.metrics)) {
    next.impact = { metrics: patch.impact.metrics.filter((m) => m && m.value && m.label).slice(0, 4) };
  }
  if (['approved', 'pending', 'hidden'].includes(patch.status)) next.status = patch.status;
  if (typeof patch.featured === 'boolean') next.featured = patch.featured;
  if (typeof patch.order === 'number') next.order = patch.order;
  store.testimonials[idx] = next;
  saveStore(store);
  recordActivity({ actor, action: 'update', resourceType: 'testimonial', resourceId: next._id, summary: `Updated testimonial from ${next.name} (${next.status})` });
  return next;
}

function deleteTestimonial(id, actor = null) {
  const store = loadStore();
  const idx = store.testimonials.findIndex((t) => t._id === id);
  if (idx === -1) return null;
  const [removed] = store.testimonials.splice(idx, 1);
  saveStore(store);
  recordActivity({ actor, action: 'delete', resourceType: 'testimonial', resourceId: removed._id, summary: `Deleted testimonial from ${removed.name}` });
  return removed;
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

  if (patch.isActive === false && cur.isDefault) {
    throw new Error('Cannot hide the active default site theme. Activate another theme first.');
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
    ...(typeof patch.isActive === 'boolean' ? { isActive: cur.isDefault ? true : patch.isActive } : {}),
    tokens,
    updatedAt: now
  };

  if (patch.isDefault === true) {
    store.themes.forEach((t, i) => { t.isDefault = i === idx; });
    next.isDefault = true;
    next.isActive = true;
    store.settings.accentColor = next.slug;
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
  if (target.isDefault) {
    throw new Error('Cannot delete the active default theme. Activate another theme first.');
  }
  const [removed] = store.themes.splice(idx, 1);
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

function getSettings({ isAdmin = false } = {}) {
  const store = loadStore();
  if (isAdmin) return store.settings;
  const { maintenance, ...rest } = store.settings;
  return {
    ...rest,
    maintenance: { enabled: Boolean(maintenance?.enabled), message: maintenance?.message || '' }
  };
}

function updateSettings(patch = {}, actor = null) {
  const store = loadStore();
  const cur = store.settings;
  const validAccents = Array.from(
    new Set(['orange', 'blue', 'purple', 'emerald', 'rose', 'cyan', ...(store.themes || []).map((t) => t.slug)])
  );
  const normalizedAccent = patch.accentColor === 'green' ? 'emerald' : patch.accentColor;
  const nextAccent = normalizedAccent && validAccents.includes(normalizedAccent) ? normalizedAccent : cur.accentColor;

  if (Array.isArray(store.themes) && nextAccent !== cur.accentColor) {
    store.themes.forEach((t) => {
      t.isDefault = t.slug === nextAccent;
      if (t.isDefault) t.isActive = true;
    });
  }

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
    contactInfo: { ...cur.contactInfo, ...(patch.contactInfo && typeof patch.contactInfo === 'object' ? patch.contactInfo : {}) },
    socialLinks: { ...cur.socialLinks, ...(patch.socialLinks && typeof patch.socialLinks === 'object' ? patch.socialLinks : {}) },
    seo: { ...cur.seo, ...(patch.seo && typeof patch.seo === 'object' ? patch.seo : {}) },
    discoveryRing: { ...cur.discoveryRing, ...(patch.discoveryRing && typeof patch.discoveryRing === 'object' ? patch.discoveryRing : {}) },
    maintenance: { ...cur.maintenance, ...(patch.maintenance && typeof patch.maintenance === 'object' ? patch.maintenance : {}) },
    updatedAt: new Date().toISOString()
  };

  store.settings = next;
  saveStore(store);
  recordActivity({ actor, action: 'update', resourceType: 'settings', summary: 'Updated portfolio site settings' });
  return next;
}

function resetSettings(section = 'all', actor = null) {
  const store = loadStore();
  const seedSettings = createInitialSeedData().settings;
  const cur = store.settings;
  const sec = String(section || 'all').trim();
  const now = new Date().toISOString();
  let next;

  if (sec === 'all') {
    next = { ...seedSettings, updatedAt: now };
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
      accentColor: seedSettings.accentColor,
      defaultTheme: seedSettings.defaultTheme,
      seo: { ...seedSettings.seo },
      discoveryRing: { ...seedSettings.discoveryRing },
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
  } else if (Object.prototype.hasOwnProperty.call(seedSettings, sec) && typeof seedSettings[sec] === 'object') {
    next = {
      ...cur,
      [sec]: { ...seedSettings[sec] },
      updatedAt: now
    };
  } else {
    throw new Error(`Unknown settings section "${sec}".`);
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
function listMediaAssets() {
  const store = loadStore();
  const resumeExists =
    fs.existsSync(path.join(UPLOADS_ROOT, 'resume.pdf')) ||
    fs.existsSync(path.resolve(__dirname, '../../assets/documents/resume.pdf'));
  return {
    assets: store.mediaAssets.slice(0, 200),
    resumeAvailable: resumeExists,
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

function deleteMediaAsset(id, actor = null) {
  const store = loadStore();
  const idx = store.mediaAssets.findIndex((a) => a._id === id);
  if (idx === -1) return null;
  const [removed] = store.mediaAssets.splice(idx, 1);
  saveStore(store);
  if (removed.url && removed.url.startsWith('/uploads/')) {
    try {
      const rel = removed.url.replace(/^\/uploads\//, '');
      const full = path.resolve(UPLOADS_ROOT, rel);
      if (full.startsWith(UPLOADS_ROOT + path.sep) && fs.existsSync(full)) {
        fs.unlinkSync(full);
      }
    } catch (_) {}
  }
  recordActivity({ actor, action: 'delete', resourceType: 'media', resourceId: removed._id, summary: `Deleted media ${removed.originalName}` });
  return removed;
}

// ===== RBAC SUB-USERS =====
function listUsers() {
  const store = loadStore();
  return store.users.map((u) => ({
    _id: u._id,
    email: u.email,
    name: u.name,
    role: u.role,
    active: u.active !== false,
    createdAt: u.createdAt,
    lastLoginAt: u.lastLoginAt || null
  }));
}

function findUserByEmail(email) {
  const clean = String(email || '').trim().toLowerCase();
  if (!clean) return null;
  const store = loadStore();
  return store.users.find((u) => u.email === clean) || null;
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

function upsertUser({ email, name, role = 'editor', passwordHash, active = true }, actor = null) {
  const cleanEmail = String(email || '').trim().toLowerCase();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail)) throw new Error('Valid email is required.');
  if (!['admin', 'editor', 'viewer'].includes(role)) throw new Error('Role must be admin, editor, or viewer.');
  const store = loadStore();
  const idx = store.users.findIndex((u) => u.email === cleanEmail);
  const now = new Date().toISOString();
  if (idx !== -1) {
    const cur = store.users[idx];
    const next = {
      ...cur,
      name: String(name || cur.name).trim().slice(0, 80) || cur.name,
      role,
      active: Boolean(active),
      ...(passwordHash ? { passwordHash } : {}),
      updatedAt: now
    };
    store.users[idx] = next;
    saveStore(store);
    recordActivity({ actor, action: 'update', resourceType: 'user', resourceId: next._id, summary: `Updated team account ${next.email} (${next.role})` });
    return { _id: next._id, email: next.email, name: next.name, role: next.role, active: next.active, createdAt: next.createdAt };
  }
  if (!passwordHash) throw new Error('Password (min 8 chars) is required for a new user.');
  const user = {
    _id: 'usr_' + Date.now() + '_' + crypto.randomBytes(3).toString('hex'),
    email: cleanEmail,
    name: String(name || cleanEmail.split('@')[0]).trim().slice(0, 80),
    role,
    passwordHash,
    active: Boolean(active),
    createdAt: now,
    lastLoginAt: null
  };
  store.users.push(user);
  saveStore(store);
  recordActivity({ actor, action: 'create', resourceType: 'user', resourceId: user._id, summary: `Created ${user.role} account ${user.email}` });
  return { _id: user._id, email: user.email, name: user.name, role: user.role, active: user.active, createdAt: user.createdAt };
}

function deleteUser(id, actor = null) {
  const store = loadStore();
  const idx = store.users.findIndex((u) => u._id === id);
  if (idx === -1) return null;
  const [removed] = store.users.splice(idx, 1);
  saveStore(store);
  recordActivity({ actor, action: 'delete', resourceType: 'user', resourceId: removed._id, summary: `Deleted team account ${removed.email}` });
  return removed;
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
  slugify,
  loadStore,
  saveStore,
  recordActivity,
  isProjectPublished,
  normalizeStoredProject,
  isBlogPublished,
  normalizeStoredBlog,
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
  unsubscribeNewsletter,
  updateSubscriberStatus,
  deleteSubscriber,
  listSkills,
  createSkill,
  updateSkill,
  deleteSkill,
  listExperiences,
  createExperience,
  updateExperience,
  deleteExperience,
  listTestimonials,
  createTestimonial,
  updateTestimonial,
  deleteTestimonial,
  listThemes,
  getThemeByIdOrSlug,
  createTheme,
  updateTheme,
  activateTheme,
  deleteTheme,
  resetThemeToDefault,
  getSettings,
  updateSettings,
  resetSettings,
  listMediaAssets,
  recordMediaAsset,
  deleteMediaAsset,
  listUsers,
  findUserByEmail,
  touchUserLogin,
  upsertUser,
  deleteUser,
  listActivityLogs,
  searchPublicSite
};
