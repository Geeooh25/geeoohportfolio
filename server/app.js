const express = require('express');
const cors = require('cors');
const helmet = require('helmet');
const compression = require('compression');
const morgan = require('morgan');
const rateLimit = require('express-rate-limit');
const path = require('path');
const fs = require('fs');
const cookieParser = require('cookie-parser');

const cmsStore = require('./services/cmsStoreService');
const shareCardService = require('./services/shareCardService');
const adminAuthService = require('./services/adminAuthService');

const app = express();
app.set('trust proxy', 1);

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
    allowedHeaders: ['Content-Type', 'Authorization', 'X-Guest-Token', 'X-Guest-Id', 'X-Requested-With']
  });
}));

// ===== RATE LIMITING =====
const limiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 300,
  message: {
    success: false,
    message: 'Too many requests, please try again later.'
  }
});
app.use('/api/', limiter);

const authLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 20,
  message: {
    success: false,
    message: 'Too many login attempts, please try again later.'
  }
});
app.use('/api/v1/auth/login', authLimiter);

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

// ===== STATIC FILES (scoped safely; never expose workspace root data/.env/server-backend) =====
if (process.env.NODE_ENV === 'production') {
  const distDir = path.join(__dirname, '../dist');
  if (fs.existsSync(distDir)) {
    app.use(express.static(distDir));
  }
}

app.get('/assets/js/powerup-bundle.js', (req, res, next) => {
  const candidates = [
    path.join(__dirname, '../assets/js/powerup-bundle.js'),
    path.join(__dirname, '../client/assets/js/powerup-bundle.js')
  ];
  const found = candidates.find((p) => fs.existsSync(p));
  if (found) {
    res.setHeader('Content-Type', 'application/javascript; charset=utf-8');
    return res.sendFile(found);
  }
  return next();
});

app.use('/assets', express.static(path.join(__dirname, '../assets')));
app.use('/assets', express.static(path.join(__dirname, '../client/assets')));
app.use('/assets/images', express.static(path.join(__dirname, 'assets/images')));
app.use('/admin', express.static(path.join(__dirname, '../admin')));
app.use('/admin', express.static(path.join(__dirname, '../client/pages/admin')));
app.use('/pages', express.static(path.join(__dirname, '../pages')));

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
  // Prevent 416 Range Not Satisfiable on legacy 0-byte audio files
  if (req.headers.range) {
    const rel = String(req.path || '').replace(/^\/+/, '');
    if (rel && !rel.includes('..') && !rel.includes('\0')) {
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
  }
  next();
});
uploadStaticRoots.forEach((dir) => {
  app.use('/uploads', express.static(dir, {
    setHeaders: (res) => res.setHeader('X-Content-Type-Options', 'nosniff')
  }));
});

// ===== API ROUTES =====
app.use('/api/v1/auth', require('./routes/auth'));
app.use('/api/v1/projects', require('./routes/projects'));
app.use('/api/v1/blogs', require('./routes/blogs'));
app.use('/api/v1/messages', require('./routes/messages'));
app.use('/api/v1/upload', require('./routes/upload'));
app.use('/api/v1/public', require('./routes/public'));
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

app.get('/og-image/project/:slug.svg', (req, res) => {
  const s = cmsStore.getSettings({ isAdmin: false });
  const activeTheme = cmsStore.getThemeByIdOrSlug(s.accentColor || 'orange');
  const p = cmsStore.getProjectBySlugOrId(req.params.slug, { includeDrafts: false });
  const origin = shareCardService.normalizeOrigin(process.env.PUBLIC_SITE_URL || s.seo?.canonicalBase);
  const svg = shareCardService.renderShareCardSvg({
    eyebrow: p ? `PROJECT CASE STUDY · ${String(p.category || 'fullstack').toUpperCase()}` : 'GEEOOH PROJECT',
    title: p ? p.title : 'Portfolio Project Case Study',
    subtitle: p ? (p.purpose || p.description) : 'Full-stack engineering case study by Ganiyu Usman (GEEOOH).',
    tags: p ? (p.technologies || []).slice(0, 4) : ['Full-Stack', 'Architecture'],
    metaLine: p?.timeline ? `${p.timeline} · Ganiyu Usman` : `${origin.replace(/^https?:\/\//, '')}/projects`,
    accent: s.accentColor || 'orange',
    palette: activeTheme?.tokens || null
  });
  res.setHeader('Content-Type', 'image/svg+xml; charset=utf-8');
  res.setHeader('Cache-Control', 'public, max-age=300');
  res.send(svg);
});

app.get('/og-image/blog/:slug.svg', (req, res) => {
  const s = cmsStore.getSettings({ isAdmin: false });
  const activeTheme = cmsStore.getThemeByIdOrSlug(s.accentColor || 'orange');
  const b = cmsStore.getBlogBySlugOrId(req.params.slug, { includeDrafts: false });
  const origin = shareCardService.normalizeOrigin(process.env.PUBLIC_SITE_URL || s.seo?.canonicalBase);
  const svg = shareCardService.renderShareCardSvg({
    eyebrow: b ? `ENGINEERING JOURNAL · ${String(b.category || 'article').toUpperCase()}` : 'GEEOOH JOURNAL',
    title: b ? b.title : 'GEEOOH Engineering Blog',
    subtitle: b ? b.excerpt : 'Thoughts on full-stack architecture, real-time systems, and craft.',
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

function sendHtmlCandidates(res, candidates, statusCode = 200) {
  const filePath = resolveHtmlFile(candidates);
  if (!filePath) {
    return res.status(404).send('<h1>404 - Page Not Found</h1><p><a href="/">Return Home</a></p>');
  }
  return res.status(statusCode).sendFile(filePath);
}

function servePublicHtml(req, res, candidates, meta) {
  const filePath = resolveHtmlFile(candidates);
  if (!filePath) {
    return res.status(404).send('<h1>404 - Page Not Found</h1><p><a href="/">Return Home</a></p>');
  }
  let rawHtml = fs.readFileSync(filePath, 'utf8');
  // server-backend serves without Vite transform, so swap bare-specifier ESM entrypoint to the prebuilt browser bundle when available
  if (rawHtml.includes('./src/powerup/entry.js')) {
    const bundleExists =
      fs.existsSync(path.join(__dirname, '../assets/js/powerup-bundle.js')) ||
      fs.existsSync(path.join(__dirname, '../client/assets/js/powerup-bundle.js'));
    if (bundleExists) {
      rawHtml = rawHtml.replace(
        /<script\s+type=["']module["']\s+src=["']\.?\/src\/powerup\/entry\.js["']\s*><\/script>/gi,
        '<script src="./assets/js/powerup-bundle.js"></script>'
      );
    }
  }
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
    type: meta.type || 'website'
  });
  res.setHeader('Content-Type', 'text/html; charset=utf-8');
  return res.send(html);
}

// Admin routes (both clean slugs and .html)
app.get(['/admin', '/admin/', '/admin/login', '/admin/login.html', '/pages/admin/login.html'], (_req, res) => {
  sendHtmlCandidates(res, ['pages/admin/login.html', 'admin/login.html']);
});

app.get(['/messages.html', '/pages/admin/messages.html'], (req, res) => {
  const qs = req.url.includes('?') ? req.url.slice(req.url.indexOf('?')) : '';
  return res.redirect(301, `/admin/messages.html${qs}`);
});

const ADMIN_PAGES = [
  'dashboard',
  'projects',
  'blog',
  'skills',
  'experience',
  'testimonials',
  'newsletter',
  'assistant',
  'themes',
  'settings',
  'messages'
];

ADMIN_PAGES.forEach((slug) => {
  app.get(`/admin/${slug}`, (req, res) => {
    const qs = req.url.includes('?') ? req.url.slice(req.url.indexOf('?')) : '';
    return res.redirect(`/admin/${slug}.html${qs}`);
  });
  app.get(`/admin/${slug}.html`, (_req, res) => {
    sendHtmlCandidates(res, [`admin/${slug}.html`, `pages/admin/${slug}.html`]);
  });
});

// Public HTML routes with dynamic OG injection
app.get(['/', '/index.html'], (req, res) => {
  const s = cmsStore.getSettings({ isAdmin: false });
  servePublicHtml(req, res, ['index.html'], {
    title: s.seo?.metaTitle || 'Ganiyu Usman · Fullstack Developer Portfolio',
    description: s.seo?.metaDescription || s.siteDescription,
    image: '/og-image/site.svg',
    type: 'website'
  });
});

app.get(['/projects', '/projects.html'], (req, res) => {
  const s = cmsStore.getSettings({ isAdmin: false });
  servePublicHtml(req, res, ['projects.html'], {
    title: `Projects · ${s.siteName || 'GEEOOH'} Portfolio`,
    description: 'Explore full-stack applications, real-time systems, and engineering case studies by Ganiyu Usman (GEEOOH).',
    image: '/og-image/site.svg',
    type: 'website'
  });
});

app.get(['/project-detail.html', '/projects/:slug'], (req, res) => {
  const slug = String(req.params.slug || req.query.slug || '');
  const p = slug ? cmsStore.getProjectBySlugOrId(slug, { includeDrafts: false }) : null;
  const heroImg = p?.images?.find((i) => i.isHero)?.url || p?.images?.[0]?.url || (p ? `/og-image/project/${p.slug}.svg` : '/og-image/site.svg');
  servePublicHtml(req, res, ['project-detail.html'], {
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
    image: '/og-image/site.svg',
    type: 'website'
  });
});

app.get(['/blog-detail.html', '/blog/:slug'], (req, res) => {
  const slug = String(req.params.slug || req.query.slug || '');
  const b = slug ? cmsStore.getBlogBySlugOrId(slug, { includeDrafts: false }) : null;
  const img = (b?.coverImage && !b.coverImage.includes('og-image')) ? b.coverImage : (b ? `/og-image/blog/${b.slug}.svg` : '/og-image/site.svg');
  servePublicHtml(req, res, ['blog-detail.html'], {
    title: b ? `${b.title} · GEEOOH Journal` : 'Article · GEEOOH Journal',
    description: b ? b.excerpt : 'Engineering article on GEEOOH Portfolio.',
    image: img,
    type: 'article'
  });
});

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
    /\.(css|js|mjs|map|png|jpe?g|gif|webp|svg|ico|woff2?|ttf|webm|mp4|m4a|mp3|ogg|wav|pdf)$/i.test(req.path)
  ) {
    if (/\.css$/i.test(req.path)) return res.status(404).type('text/css').send('/* Not Found */');
    if (/\.(js|mjs)$/i.test(req.path)) return res.status(404).type('application/javascript').send('// Not Found');
    return res.status(404).type('text/plain').send('Not Found');
  }
  sendHtmlCandidates(res, ['404.html'], 404);
});

app.use((err, _req, res, _next) => {
  console.error('Error:', err);
  const statusCode = err.statusCode || 500;
  const message = err.message || 'Internal Server Error';
  res.status(statusCode).json({
    success: false,
    message,
    ...(process.env.NODE_ENV === 'development' && { stack: err.stack })
  });
});

module.exports = app;
