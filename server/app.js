const express = require('express');
const cors = require('cors');
const helmet = require('helmet');
const compression = require('compression');
const morgan = require('morgan');
const { rateLimit } = require('express-rate-limit');
const path = require('path');
const fs = require('fs');
const cookieParser = require('cookie-parser');

const cmsStore = require('./services/cmsStoreService');
const projectSyncService = require('./services/projectSyncService');
const blogSyncService = require('./services/blogSyncService');
const shareCardService = require('./services/shareCardService');
const adminAuthService = require('./services/adminAuthService');
const monitoringService = require('./services/monitoringService');
const commsNotificationService = require('./services/commsNotificationService');
const pushService = require('./services/pushService');
const { getStoredFileBuffer } = require('./services/uploadedFileService');
const { maintenanceMiddleware } = require('./middleware/maintenance');
const {
  requestCorrelationMiddleware,
  expressErrorMonitoringMiddleware
} = require('./middleware/monitoring');
const {
  publicMonitoringRouter,
  adminMonitoringRouter
} = require('./routes/monitoring');

const app = express();
app.set('trust proxy', 1);
app.use((req, _res, next) => {
  const attachedIo = req.app?.get?.('io');
  if (attachedIo && attachedIo.engine) {
    if (!monitoringService.getIo()) monitoringService.setIo(attachedIo);
    commsNotificationService.setIo(attachedIo);
    pushService.setIo(attachedIo);
  }
  next();
});

// ===== UPTIMEROBOT KEEP-ALIVE PING (unauthenticated, rate-limit & maintenance exempt, zero DB queries) =====
function getUptimeHealthPayload() {
  let dbReadyState = 0;
  try {
    const mongoose = require('mongoose');
    dbReadyState = Number(mongoose?.connection?.readyState ?? 0);
  } catch (_) {}
  const dbStatusMap = { 0: 'disconnected', 1: 'connected', 2: 'connecting', 3: 'disconnecting' };
  const mongoConfigured = Boolean(String(process.env.MONGODB_URI || '').trim());
  return {
    ok: true,
    status: 'alive',
    service: 'geeooh-portfolio',
    uptimeSec: Math.round(process.uptime()),
    timestamp: new Date().toISOString(),
    db: {
      configured: mongoConfigured,
      readyState: dbReadyState,
      status: mongoConfigured ? (dbStatusMap[dbReadyState] || 'unknown') : 'json_fallback'
    }
  };
}

function handleUptimePing(req, res) {
  res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, private');
  res.setHeader('Pragma', 'no-cache');
  res.setHeader('Expires', '0');
  if (req.method === 'HEAD') {
    return res.status(200).end();
  }
  return res.status(200).json(getUptimeHealthPayload());
}

app.route('/api/health/uptime').get(handleUptimePing).head(handleUptimePing);

// ===== SECURITY MIDDLEWARE =====
app.use(helmet({
  contentSecurityPolicy: false,
  crossOriginEmbedderPolicy: false,
  crossOriginResourcePolicy: { policy: 'cross-origin' }
}));

app.use(cors((req, callback) => {
  const origin = req.header('Origin');
  const allowed = Boolean(origin && adminAuthService.isAllowedCorsOrigin(origin, req));
  callback(null, {
    origin: allowed ? origin : false,
    credentials: true,
    methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
    allowedHeaders: ['Content-Type', 'Authorization', 'X-Guest-Token', 'X-Guest-Id', 'X-Requested-With'],
    exposedHeaders: ['X-Request-Id', 'X-Monitoring-Captured']
  });
}));

// ===== RATE LIMITING =====
const limiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 300,
  skip: (req) => req.path === '/health/uptime' || req.originalUrl?.split('?')[0] === '/api/health/uptime',
  message: {
    success: false,
    message: 'Too many requests, please try again later.'
  }
});
app.use('/api/', limiter);

const authLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 100,
  message: {
    success: false,
    message: 'Too many authentication requests, please try again later.'
  }
});
app.use('/api/v1/auth/', authLimiter);

// ===== BODY PARSING =====
app.use(express.json({
  limit: '50mb',
  verify: (req, _res, buf) => {
    req.rawBody = buf;
  }
}));
app.use(express.urlencoded({ extended: true, limit: '50mb' }));
app.use(cookieParser());

// ===== COMPRESSION & LOGGING =====
app.use(compression());
if (process.env.NODE_ENV === 'development') {
  app.use(morgan('dev'));
}

app.use(requestCorrelationMiddleware);

// Ensure authoritative MongoDB CMS state is hydrated before evaluating maintenance mode or CMS routes
app.use(async (_req, _res, next) => {
  try {
    await cmsStore.ensureHydratedForRequest();
  } catch (err) {
    console.error('[app] CMS MongoDB hydration guard error:', err?.message || err);
    if (err?.isCmsInitFailure) {
      return next(err);
    }
  }
  return next();
});

// ===== MAINTENANCE MODE GATE (enforces HTTP 503 across public pages & public APIs while keeping Admin, Auth & authenticated ?preview=1 live) =====
app.use(maintenanceMiddleware);

// ===== STATIC ASSETS & PUBLIC FILES (admin HTML files are served exclusively via protected routes below) =====
app.get('/favicon.ico', (_req, res) => {
  const candidates = [
    path.join(__dirname, '../favicon.ico'),
    path.join(__dirname, '../dist/favicon.ico'),
    path.join(__dirname, '../client/favicon.ico')
  ];
  const found = candidates.find((p) => fs.existsSync(p));
  if (found) return res.sendFile(found);
  return res.status(404).end();
});

app.get('/site.webmanifest', (_req, res) => {
  const candidates = [
    path.join(__dirname, '../site.webmanifest'),
    path.join(__dirname, '../dist/site.webmanifest'),
    path.join(__dirname, '../client/site.webmanifest')
  ];
  const found = candidates.find((p) => fs.existsSync(p));
  if (found) {
    res.setHeader('Content-Type', 'application/manifest+json; charset=utf-8');
    return res.sendFile(found);
  }
  return res.status(404).end();
});

const assetStaticOpts = {
  setHeaders: (res, filePath) => {
    if (/\.(png|jpe?g|webp|svg|gif|ico)$/i.test(filePath)) {
      res.setHeader('Access-Control-Allow-Origin', '*');
      res.setHeader('Cross-Origin-Resource-Policy', 'cross-origin');
      res.setHeader('X-Content-Type-Options', 'nosniff');
    }
  }
};
app.use('/assets', express.static(path.join(__dirname, '../assets'), assetStaticOpts));
app.use('/assets', express.static(path.join(__dirname, '../dist/assets'), assetStaticOpts));
app.use('/assets', express.static(path.join(__dirname, '../client/assets'), assetStaticOpts));
app.use('/assets/images', express.static(path.join(__dirname, 'assets/images'), assetStaticOpts));
app.use('/src', express.static(path.join(__dirname, '../src')));
app.use('/src', express.static(path.join(__dirname, '../client/src')));

const staticPublicDirs = [
  path.join(__dirname, '../client')
];
staticPublicDirs.forEach((dir) => {
  if (fs.existsSync(dir)) {
    app.use(express.static(dir));
  }
});

const uploadStaticRoots = [
  path.join(__dirname, 'uploads'),
  path.join(__dirname, '../uploads')
];
app.use('/uploads', (req, res, next) => {
  const rel = String(req.path || '').replace(/^\/+/, '');
  if (!rel || rel.includes('..') || rel.includes('\0')) {
    return res.status(400).json({ success: false, message: 'Invalid upload path.' });
  }
  const segs = rel.split('/');
  const scope = segs[0] || '';
  const filename = segs[1] || '';

  if (scope === 'team') {
    return res.status(403).json({ success: false, message: 'Direct access to private team attachments is forbidden.' });
  }

  if (scope === 'public' && filename) {
    const chatFallbackStore = require('./services/chatFallbackStore');
    if (chatFallbackStore.isUploadFileRevoked(filename)) {
      return res.status(404).json({ success: false, message: 'Attachment has been deleted or revoked.' });
    }
    const adminActor = adminAuthService.extractAdminFromRequest(req);
    const guestToken = String(req.headers['x-guest-token'] || req.query?.guestToken || '').trim();
    if (adminActor) {
      if (!chatFallbackStore.canAccessPublicAttachment(filename, { actor: adminActor })) {
        return res.status(403).json({ success: false, message: 'You do not have permission to access this attachment.' });
      }
    } else if (guestToken) {
      if (!chatFallbackStore.canAccessPublicAttachment(filename, { guestToken })) {
        return res.status(403).json({ success: false, message: 'Invalid guest attachment access.' });
      }
    }
  }

  // Prevent 416 Range Not Satisfiable on legacy 0-byte audio files
  if (req.headers.range) {
    for (const root of uploadStaticRoots) {
      const candidate = path.resolve(root, rel);
      if (candidate.startsWith(root + path.sep) && fs.existsSync(candidate)) {
        try {
          if (fs.statSync(candidate).size === 0) {
            delete req.headers.range;
          }
        } catch (_) {}
        break;
      }
    }
  }
  next();
});
uploadStaticRoots.forEach((dir) => {
  app.use('/uploads', express.static(dir, {
    setHeaders: (res) => {
      res.setHeader('Cross-Origin-Resource-Policy', 'cross-origin');
      res.setHeader('X-Content-Type-Options', 'nosniff');
    }
  }));
});

app.get('/sw.js', (_req, res) => {
  const candidates = [
    path.join(__dirname, '../public/sw.js'),
    path.join(__dirname, '../dist/sw.js'),
    path.join(__dirname, '../sw.js')
  ];
  const found = candidates.find((p) => fs.existsSync(p));
  if (!found) return res.status(404).type('application/javascript').send('// sw not found');
  res.setHeader('Content-Type', 'application/javascript; charset=utf-8');
  res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate');
  res.setHeader('Service-Worker-Allowed', '/');
  return res.sendFile(found);
});

app.get('/uploads/:scope(public|media)/:filename', async (req, res, next) => {
  try {
    if (req.params.scope === 'public') {
      const chatFallbackStore = require('./services/chatFallbackStore');
      if (chatFallbackStore.isUploadFileRevoked(req.params.filename)) {
        return res.status(404).json({ success: false, message: 'Attachment has been deleted or revoked.' });
      }
      const adminActor = adminAuthService.extractAdminFromRequest(req);
      if (adminActor && !chatFallbackStore.canAccessPublicAttachment(req.params.filename, { actor: adminActor })) {
        return res.status(403).json({ success: false, message: 'You do not have permission to access this attachment.' });
      }
    }
    const stored = await getStoredFileBuffer({ scope: req.params.scope, filename: req.params.filename });
    if (!stored) return next();
    if (!stored.buffer && stored.redirectUrl) {
      return res.redirect(302, stored.redirectUrl);
    }
    if (!stored.buffer) return next();
    res.setHeader('Cross-Origin-Resource-Policy', 'cross-origin');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Cache-Control', 'no-cache');
    res.setHeader('Content-Type', stored.mimeType || 'application/octet-stream');
    return res.send(stored.buffer);
  } catch (_) {
    return next();
  }
});

// ===== API ROUTES =====
app.use('/api/v1/auth', require('./routes/auth'));
app.use('/api/v1/projects', require('./routes/projects'));
app.use('/api/v1/blogs', require('./routes/blogs'));
app.use('/api/v1/messages', require('./routes/messages'));
app.use('/api/v1/comms', require('./routes/comms'));
app.use('/api/v1/push', require('./routes/push'));
app.use('/push', require('./routes/push'));
app.use('/api/v1/upload', require('./routes/upload'));
app.use('/api/v1/public/monitoring', publicMonitoringRouter);
app.use('/api/v1/public', require('./routes/public'));
app.use('/api/v1/admin/monitoring', adminMonitoringRouter);
app.use('/api/v1/admin', require('./routes/admin'));
app.use('/api/v1/settings', require('./routes/settings'));
app.use('/api/webhooks', require('./routes/webhooks'));

// ===== DYNAMIC OG / TWITTER SHARE CARDS =====
app.get('/og-image/site.svg', (_req, res) => {
  const s = cmsStore.getSettings({ isAdmin: false });
  const activeTheme = cmsStore.getThemeByIdOrSlug(s.accentColor || 'orange');
  const svg = shareCardService.renderShareCardSvg({
    eyebrow: 'GEEOOH PORTFOLIO',
    title: s.seo?.metaTitle || `${s.heroSection?.title || 'Ganiyu Usman'} — ${s.heroSection?.subtitle || 'Fullstack Developer'}`,
    subtitle: s.heroSection?.description || s.siteDescription,
    tags: ['React & TypeScript', 'Node.js', 'Socket.IO', 'Full-Stack'],
    metaLine: `${s.contactInfo?.location || 'Lagos, Nigeria'} · ${shareCardService.normalizeOrigin(s.seo?.canonicalBase).replace(/^https?:\/\//, '')}`,
    accent: s.accentColor || 'orange',
    palette: activeTheme?.tokens || null
  });
  res.setHeader('Content-Type', 'image/svg+xml; charset=utf-8');
  res.setHeader('Cache-Control', 'public, max-age=300');
  res.send(svg);
});

app.get('/og-image/project/:slug.svg', async (req, res) => {
  const s = cmsStore.getSettings({ isAdmin: false });
  const activeTheme = cmsStore.getThemeByIdOrSlug(s.accentColor || 'orange');
  const p = await projectSyncService.getPublicProject(req.params.slug, { incrementViews: false });
  const origin = shareCardService.normalizeOrigin(process.env.PUBLIC_SITE_URL || s.seo?.canonicalBase);
  const timelineMeta = p?.timeline && typeof p.timeline === 'object' ? (p.timeline.duration || p.timeline.status || '') : (p?.timeline || '');
  const svg = shareCardService.renderShareCardSvg({
    eyebrow: p ? `PROJECT CASE STUDY · ${String(p.category || 'fullstack').toUpperCase()}` : 'GEEOOH PROJECT',
    title: p ? p.title : 'Portfolio Project Case Study',
    subtitle: p ? (p.purpose || p.description) : 'Full-stack engineering case study by Ganiyu Usman (GEEOOH).',
    tags: p ? (p.technologies || []).slice(0, 4) : ['Full-Stack', 'Architecture'],
    metaLine: timelineMeta ? `${timelineMeta} · Ganiyu Usman` : `${origin.replace(/^https?:\/\//, '')}/projects`,
    accent: s.accentColor || 'orange',
    palette: activeTheme?.tokens || null
  });
  res.setHeader('Content-Type', 'image/svg+xml; charset=utf-8');
  res.setHeader('Cache-Control', 'no-cache');
  res.send(svg);
});

app.get('/og-image/blog/:slug.svg', async (req, res) => {
  const s = cmsStore.getSettings({ isAdmin: false });
  const activeTheme = cmsStore.getThemeByIdOrSlug(s.accentColor || 'orange');
  const b = await blogSyncService.getPublicBlog(req.params.slug, { incrementViews: false });
  const origin = shareCardService.normalizeOrigin(process.env.PUBLIC_SITE_URL || s.seo?.canonicalBase);
  const svg = shareCardService.renderShareCardSvg({
    eyebrow: b ? `ENGINEERING JOURNAL · ${String(b.category || 'article').toUpperCase()}` : 'GEEOOH JOURNAL',
    title: b ? b.title : 'GEEOOH Engineering Blog',
    subtitle: b ? (b.seoDescription || b.excerpt) : 'Thoughts on full-stack architecture, real-time systems, and craft.',
    tags: b ? (b.tags || []).slice(0, 4) : ['Engineering', 'Architecture'],
    metaLine: b ? `${b.readTime || 2} min read · ${b.likes || 0} likes` : `${origin.replace(/^https?:\/\//, '')}/blog`,
    accent: s.accentColor || 'orange',
    palette: activeTheme?.tokens || null
  });
  res.setHeader('Content-Type', 'image/svg+xml; charset=utf-8');
  res.setHeader('Cache-Control', 'public, max-age=300');
  res.send(svg);
});

// ===== RESILIENT HTML FILE RESOLUTION (supports workspace root /*, ../dist/*, and legacy ../client/*) =====
function resolveHtmlFile(candidates) {
  for (const rel of candidates) {
    if (process.env.NODE_ENV === 'production') {
      const distPath = path.resolve(__dirname, '../dist', rel);
      if (fs.existsSync(distPath)) return distPath;
    }
    const rootPath = path.resolve(__dirname, '..', rel);
    if (fs.existsSync(rootPath)) return rootPath;
    const clientPath = path.resolve(__dirname, '../client', rel);
    if (fs.existsSync(clientPath)) return clientPath;
  }
  return null;
}

function sendHtmlCandidates(res, candidates, statusCode = 200, noStore = false) {
  const filePath = resolveHtmlFile(candidates);
  if (!filePath) {
    return res.status(404).send('<h1>404 - Page Not Found</h1><p><a href="/">Return Home</a></p>');
  }
  if (noStore) {
    res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, proxy-revalidate');
    res.setHeader('Pragma', 'no-cache');
    res.setHeader('Expires', '0');
  }
  return res.status(statusCode).sendFile(filePath);
}

function requireAdminPageAuth(req, res) {
  const auth = adminAuthService.extractAdminFromRequest(req);
  if (auth) return true;
  const safeReturnTo = adminAuthService.sanitizeReturnTo(req.originalUrl || req.url);
  res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, proxy-revalidate');
  res.redirect(302, `/pages/admin/login?returnTo=${encodeURIComponent(safeReturnTo)}`);
  return false;
}

function servePublicHtml(req, res, candidates, meta) {
  const filePath = resolveHtmlFile(candidates);
  if (!filePath) {
    return res.status(404).send('<h1>404 - Page Not Found</h1><p><a href="/">Return Home</a></p>');
  }
  let rawHtml = fs.readFileSync(filePath, 'utf8');
  const proto = String(req.headers['x-forwarded-proto'] || req.protocol || 'http').split(',')[0].trim();
  const host = String(req.headers['x-forwarded-host'] || req.headers.host || 'localhost:3000');
  const origin = `${proto}://${host}`;
  const cleanPath = (req.path || '/').replace(/\/+$/, '') || '/';
  const fullUrl = `${origin}${cleanPath}${req.query && req.query.slug ? `?slug=${encodeURIComponent(String(req.query.slug))}` : ''}`;
  const fullImg = meta.image.startsWith('http')
    ? meta.image
    : `${origin}${meta.image.startsWith('/') ? meta.image : '/' + meta.image}`;
  const html = shareCardService.injectHtmlMeta(rawHtml, {
    origin,
    title: meta.title,
    description: meta.description,
    url: fullUrl,
    image: fullImg,
    imageAlt: meta.imageAlt,
    type: meta.type || 'website',
    jsonLd: meta.jsonLd
  });
  res.setHeader('Content-Type', 'text/html; charset=utf-8');
  return res.send(html);
}

// Canonical Admin Login & Section routes (/pages/admin/<slug>)
app.get(['/admin', '/admin/', '/admin/login', '/admin/login/', '/admin/login.html'], (req, res) => {
  const qs = req.url.includes('?') ? req.url.slice(req.url.indexOf('?')) : '';
  return res.redirect(302, `/pages/admin/login${qs}`);
});

app.get(['/pages/admin/login', '/pages/admin/login/', '/pages/admin/login.html'], (_req, res) => {
  sendHtmlCandidates(res, ['pages/admin/login.html', 'admin/login.html'], 200, true);
});

app.get('/messages.html', (req, res) => {
  const qs = req.url.includes('?') ? req.url.slice(req.url.indexOf('?')) : '';
  return res.redirect(301, `/pages/admin/messages${qs}`);
});

const ADMIN_PAGE_MAP = {
  dashboard: 'dashboard.html',
  projects: 'projects.html',
  blog: 'blog.html',
  skills: 'skills.html',
  experience: 'experience.html',
  testimonials: 'testimonials.html',
  messages: 'messages.html',
  assistant: 'assistant.html',
  newsletter: 'newsletter.html',
  themes: 'themes.html',
  settings: 'settings.html',
  monitoring: 'monitoring.html',
  'website-content': 'settings.html'
};

Object.entries(ADMIN_PAGE_MAP).forEach(([slug, htmlFile]) => {
  app.get([`/admin/${slug}`, `/admin/${slug}/`, `/admin/${slug}.html`, `/pages/admin/${slug}.html`], (req, res) => {
    const qs = req.url.includes('?') ? req.url.slice(req.url.indexOf('?')) : '';
    return res.redirect(301, `/pages/admin/${slug}${qs}`);
  });
  app.get([`/pages/admin/${slug}`, `/pages/admin/${slug}/`], (req, res) => {
    if (!requireAdminPageAuth(req, res)) return;
    return sendHtmlCandidates(res, [`admin/${htmlFile}`, `pages/admin/${htmlFile}`], 200, true);
  });
});

// Unknown routes under /pages/admin/* or /admin/* must return genuine 404
app.get(['/pages/admin/*', '/admin/*'], (_req, res) => {
  return sendHtmlCandidates(res, ['404.html'], 404, true);
});

// Public HTML routes with dynamic OG injection
app.get(['/', '/index.html'], (req, res) => {
  const s = cmsStore.getSettings({ isAdmin: false });
  servePublicHtml(req, res, ['index.html'], {
    title: s.seo?.metaTitle || 'Ganiyu Usman · Fullstack Developer Portfolio',
    description: s.seo?.metaDescription || s.siteDescription,
    image: shareCardService.DEFAULT_OG_IMAGE_PATH,
    type: 'website'
  });
});

app.get(['/projects', '/projects.html'], (req, res) => {
  const s = cmsStore.getSettings({ isAdmin: false });
  servePublicHtml(req, res, ['projects.html'], {
    title: `Projects · ${s.siteName || 'GEEOOH'} Portfolio`,
    description: 'Explore full-stack applications, real-time systems, and engineering case studies by Ganiyu Usman (GEEOOH).',
    image: shareCardService.DEFAULT_OG_IMAGE_PATH,
    type: 'website'
  });
});

app.get(['/project-detail.html', '/projects/:slug'], async (req, res) => {
  const slug = String(req.params.slug || req.query.slug || '').trim();
  const p = slug ? await projectSyncService.getPublicProject(slug, { incrementViews: false }) : null;
  if (slug && !p) {
    return sendHtmlCandidates(res, ['404.html'], 404);
  }
  const heroImg = shareCardService.resolveReachableSocialImage(
    p?.images?.find((i) => i.isHero)?.url || p?.images?.[0]?.url || '',
    shareCardService.DEFAULT_OG_IMAGE_PATH
  );
  return servePublicHtml(req, res, ['project-detail.html'], {
    title: p ? `${p.title} · GEEOOH Case Study` : 'Project Case Study · GEEOOH',
    description: p ? (p.purpose || p.description) : 'Full-stack project case study by Ganiyu Usman (GEEOOH).',
    image: heroImg,
    type: 'article'
  });
});

app.get(['/blog', '/blog.html'], (req, res) => {
  const s = cmsStore.getSettings({ isAdmin: false });
  servePublicHtml(req, res, ['blog.html'], {
    title: `Journal & Engineering Notes · ${s.siteName || 'GEEOOH'}`,
    description: 'Engineering notes, architecture deep dives, and thoughts on building resilient real-time software by Ganiyu Usman.',
    image: shareCardService.DEFAULT_OG_IMAGE_PATH,
    type: 'website'
  });
});

app.get(['/blog-detail.html', '/blog/:slug'], async (req, res) => {
  const slug = String(req.params.slug || req.query.slug || '').trim();
  const b = slug ? await blogSyncService.getPublicBlog(slug, { incrementViews: false }) : null;
  if (slug && !b) {
    return sendHtmlCandidates(res, ['404.html'], 404);
  }
  const rawImg =
    (b?.socialImage && String(b.socialImage).trim()) ||
    (b?.coverImage && !String(b.coverImage).includes('og-image') ? b.coverImage : '');
  const img = shareCardService.resolveReachableSocialImage(rawImg, shareCardService.DEFAULT_OG_IMAGE_PATH);
  const proto = String(req.headers['x-forwarded-proto'] || req.protocol || 'http').split(',')[0].trim();
  const host = String(req.headers['x-forwarded-host'] || req.headers.host || 'localhost:3000');
  const origin = `${proto}://${host}`;
  const postUrl = b ? `${origin}/blog/${encodeURIComponent(b.slug)}` : `${origin}/blog`;
  return servePublicHtml(req, res, ['blog-detail.html'], {
    title: b ? (b.seoTitle || `${b.title} · GEEOOH Journal`) : 'Article · GEEOOH Journal',
    description: b ? (b.seoDescription || b.excerpt || b.subtitle || 'Engineering article on GEEOOH Portfolio.') : 'Engineering article on GEEOOH Portfolio.',
    image: img,
    imageAlt: b?.coverImageAlt || b?.title || 'GEEOOH Journal Article',
    type: 'article',
    jsonLd: b
      ? {
          '@context': 'https://schema.org',
          '@type': 'BlogPosting',
          headline: b.seoTitle || b.title,
          description: b.seoDescription || b.excerpt || b.subtitle || '',
          url: postUrl,
          image: img.startsWith('http') ? img : `${origin}${img.startsWith('/') ? img : '/' + img}`,
          datePublished: b.publishedAt || b.createdAt,
          dateModified: b.updatedAt || b.publishedAt || b.createdAt,
          author: {
            '@type': 'Person',
            name: b.author?.name || 'Ganiyu Usman (GEEOOH)'
          }
        }
      : undefined
  });
});

if (process.env.NODE_ENV === 'production') {
  const distDir = path.join(__dirname, '../dist');
  if (fs.existsSync(distDir)) {
    const distStatic = express.static(distDir, { index: false });
    app.use((req, res, next) => {
      const p = (req.path || '').toLowerCase();
      if (p.startsWith('/admin') || p.startsWith('/pages/admin')) return next();
      return distStatic(req, res, next);
    });
  }
}

app.get('/404.html', (_req, res) => {
  sendHtmlCandidates(res, ['404.html'], 404);
});

// ===== ERROR HANDLING =====
app.use((req, res) => {
  if (req.path.startsWith('/api/')) {
    return res.status(404).json({
      success: false,
      message: 'API route not found'
    });
  }
  if (
    req.path.startsWith('/uploads/') ||
    req.path.startsWith('/assets/') ||
    /\.(css|js|mjs|map|png|jpe?g|gif|webp|svg|ico|woff2?|ttf|webm|mp4|m4a|mp3|ogg|wav|pdf|webmanifest)$/i.test(req.path)
  ) {
    if (/\.css$/i.test(req.path)) return res.status(404).type('text/css').send('/* Not Found */');
    if (/\.(js|mjs)$/i.test(req.path)) return res.status(404).type('application/javascript').send('// Not Found');
    return res.status(404).type('text/plain').send('Not Found');
  }
  sendHtmlCandidates(res, ['404.html'], 404);
});

app.use(expressErrorMonitoringMiddleware);

module.exports = app;
