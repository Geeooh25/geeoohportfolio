const express = require('express');
const rateLimit = require('express-rate-limit');
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const router = express.Router();

const cmsStore = require('../services/cmsStoreService');
const runtimeConfigService = require('../services/runtimeConfigService');
const emailService = require('../services/emailService');
const { validateMessage } = require('../middleware/validate');
const {
  bootstrapGuestSession,
  startNewConversation,
  verifyGuestAccess,
  getConversationHistory,
  saveMessage,
  hashToken
} = require('../services/chatService');
const { handleVisitorAiTurn } = require('../services/chatOrchestrator');
const { initiateHandover, submitHandoverConsent, withdrawHandoverConsent } = require('../services/handoverService');
const chatFallbackStore = require('../services/chatFallbackStore');

const chatLimiter = rateLimit({
  windowMs: 60 * 1000,
  max: 60,
  standardHeaders: true,
  legacyHeaders: false,
  message: { success: false, message: 'Too many chat requests, please slow down.' }
});

function isMongoReady() {
  try {
    const mongoose = require('mongoose');
    return Boolean(mongoose.connection && mongoose.connection.readyState === 1);
  } catch (_) {
    return false;
  }
}

const VISITOR_COOKIE_NAME = 'geeooh_visitor_id';
function parseCookieMap(req) {
  const header = req.headers?.cookie || '';
  const out = {};
  header.split(';').forEach((part) => {
    const idx = part.indexOf('=');
    if (idx === -1) return;
    const k = part.slice(0, idx).trim();
    const v = part.slice(idx + 1).trim();
    if (k) out[k] = decodeURIComponent(v);
  });
  return out;
}

function getOrCreateVisitorHash(req, res) {
  const cookies = parseCookieMap(req);
  let vid = cookies[VISITOR_COOKIE_NAME];
  if (!vid || vid.length < 8) {
    vid = crypto.randomBytes(18).toString('hex');
    if (res) {
      const proto = String(req.headers['x-forwarded-proto'] || req.protocol || 'http').toLowerCase();
      const isSecure = proto === 'https' || req.secure;
      const attrs = [
        `${VISITOR_COOKIE_NAME}=${encodeURIComponent(vid)}`,
        'Path=/',
        'HttpOnly',
        `Max-Age=${60 * 60 * 24 * 365}`,
        isSecure ? 'Secure; SameSite=None; Partitioned' : 'SameSite=Lax'
      ];
      const existing = res.getHeader('Set-Cookie');
      const next = existing
        ? Array.isArray(existing)
          ? [...existing, attrs.join('; ')]
          : [String(existing), attrs.join('; ')]
        : attrs.join('; ');
      res.setHeader('Set-Cookie', next);
    }
  }
  return hashToken(`visitor:${vid}`);
}

// ===== PROJECTS =====
function normalizeExternalProjectDoc(raw) {
  if (!raw || typeof raw !== 'object') return null;
  const doc = typeof raw.toObject === 'function' ? raw.toObject() : raw;
  const idStr = doc._id ? String(doc._id) : '';
  const slug = String(doc.slug || cmsStore.slugify(doc.title || doc.name || idStr || 'project'));
  const rawStatus = typeof doc.status === 'string' ? doc.status.trim().toLowerCase() : '';
  const status = ['draft', 'published', 'archived'].includes(rawStatus)
    ? rawStatus
    : (doc.published === false ? 'draft' : 'published');
  const images = Array.isArray(doc.images)
    ? doc.images
        .map((img, i) => {
          if (typeof img === 'string' && img.trim()) return { url: img.trim(), alt: doc.title || '', caption: '', isHero: i === 0 };
          if (img && img.url) return { url: img.url, alt: img.alt || doc.title || '', caption: img.caption || '', isHero: Boolean(img.isHero ?? i === 0) };
          return null;
        })
        .filter(Boolean)
    : [];
  if (!images.length && (doc.coverImage || doc.image || doc.heroImage)) {
    images.push({ url: doc.coverImage || doc.image || doc.heroImage, alt: doc.title || '', caption: '', isHero: true });
  }
  return {
    ...doc,
    _id: idStr || ('proj_' + slug),
    slug,
    category: String(doc.category || 'fullstack').toLowerCase(),
    technologies: Array.isArray(doc.technologies) ? doc.technologies : [],
    images,
    stats: {
      stars: Number(doc.stats?.stars || 0),
      forks: Number(doc.stats?.forks || 0),
      views: Number(doc.stats?.views || 0)
    },
    links: {
      live: doc.links?.live || doc.liveUrl || '#',
      github: doc.links?.github || doc.githubUrl || '',
      demo: doc.links?.demo || doc.demoUrl || ''
    },
    status,
    featured: Boolean(doc.featured),
    order: typeof doc.order === 'number' ? doc.order : 999
  };
}

async function getMergedPublicProjects({ category, featured } = {}) {
  const jsonProjects = cmsStore.listProjects({ includeDrafts: false, category, featured });
  if (!isMongoReady()) return jsonProjects;

  try {
    const Project = require('../models/Project');
    if (!Project || typeof Project.find !== 'function') return jsonProjects;
    const mongoDocs = await Project.find({}).lean();
    if (!Array.isArray(mongoDocs) || mongoDocs.length === 0) return jsonProjects;

    const mergedBySlug = new Map();
    for (const p of jsonProjects) {
      mergedBySlug.set(String(p.slug || p._id), p);
    }
    for (const raw of mongoDocs) {
      const norm = normalizeExternalProjectDoc(raw);
      if (!norm || norm.status !== 'published') continue;
      if (category && category !== 'all' && norm.category !== category.toLowerCase()) continue;
      if (typeof featured === 'boolean' && Boolean(norm.featured) !== featured) continue;
      mergedBySlug.set(String(norm.slug || norm._id), norm);
    }
    return Array.from(mergedBySlug.values()).sort(
      (a, b) => (a.order ?? 999) - (b.order ?? 999) || new Date(b.createdAt || 0).getTime() - new Date(a.createdAt || 0).getTime()
    );
  } catch (err) {
    console.warn('[public/projects] Mongo lookup fallback to JSON:', err.message);
    return jsonProjects;
  }
}

router.get('/projects', async (req, res) => {
  const category = typeof req.query.category === 'string' ? req.query.category : undefined;
  const featured = req.query.featured === 'true' ? true : undefined;
  const projects = await getMergedPublicProjects({ category, featured });
  res.json({ success: true, projects });
});

router.get('/projects/featured', async (_req, res) => {
  const projects = await getMergedPublicProjects({ featured: true });
  res.json({ success: true, projects });
});

router.get('/projects/:slug', async (req, res) => {
  const target = String(req.params.slug || '');
  let project = cmsStore.getProjectBySlugOrId(target, { includeDrafts: false, incrementViews: true });
  if (!project && isMongoReady()) {
    try {
      const Project = require('../models/Project');
      if (Project && typeof Project.findOne === 'function') {
        const query = /^[a-f0-9]{24}$/i.test(target) ? { $or: [{ slug: target }, { _id: target }] } : { slug: target };
        const found = await Project.findOne(query).lean();
        const norm = normalizeExternalProjectDoc(found);
        if (norm && norm.status === 'published') {
          project = norm;
        }
      }
    } catch (_) {}
  }
  if (!project) {
    return res.status(404).json({ success: false, message: 'Project not found.' });
  }
  const all = (await getMergedPublicProjects()).filter((p) => String(p._id) !== String(project._id) && p.slug !== project.slug);
  const related = all.slice(0, 3);
  res.json({ success: true, project, related, relatedProjects: related });
});

// ===== BLOGS =====
async function getMergedPublicBlogs({ category, tag, search, page = 1, limit = 20, visitorHash = '' } = {}) {
  if (!isMongoReady()) {
    return cmsStore.listBlogs({ includeDrafts: false, category, tag, search, page, limit, visitorHash });
  }
  const baseData = cmsStore.listBlogs({ includeDrafts: false, page: 1, limit: 500, visitorHash });
  let items = baseData.blogs.slice();
  try {
    const Blog = require('../models/Blog');
    if (Blog && typeof Blog.find === 'function') {
      const mongoDocs = await Blog.find({}).lean();
      if (Array.isArray(mongoDocs) && mongoDocs.length > 0) {
        const bySlug = new Map();
        for (const b of items) {
          bySlug.set(String(b.slug || b._id), b);
        }
        mongoDocs.forEach((raw, idx) => {
          const norm = cmsStore.normalizeStoredBlog(raw, idx);
          if (!norm || !cmsStore.isBlogPublished(norm)) return;
          const comments = Array.isArray(norm.comments) ? norm.comments : [];
          bySlug.set(String(norm.slug || norm._id), {
            ...norm,
            liked: false,
            commentsCount: comments.filter((c) => c && c.approved !== false).length
          });
        });
        items = Array.from(bySlug.values());
      }
    }
  } catch (err) {
    console.warn('[public/blogs] Mongo lookup fallback to JSON:', err.message);
  }

  if (category && category !== 'all') {
    const cLow = String(category).toLowerCase();
    items = items.filter((b) => String(b.category || '').toLowerCase() === cLow);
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
  items.sort((a, b) => new Date(b.publishedAt || b.createdAt || 0).getTime() - new Date(a.publishedAt || a.createdAt || 0).getTime());

  const total = items.length;
  const safeLimit = Math.max(1, Math.min(100, Number(limit) || 20));
  const safePage = Math.max(1, Number(page) || 1);
  const start = (safePage - 1) * safeLimit;
  return {
    blogs: items.slice(start, start + safeLimit),
    total,
    page: safePage,
    pages: Math.max(1, Math.ceil(total / safeLimit))
  };
}

async function findMongoBlogBySlugOrId(target) {
  if (!isMongoReady()) return null;
  try {
    const Blog = require('../models/Blog');
    if (!Blog || typeof Blog.findOne !== 'function') return null;
    const query = /^[a-f0-9]{24}$/i.test(target) ? { $or: [{ slug: target }, { _id: target }] } : { slug: target };
    const found = await Blog.findOne(query);
    return found || null;
  } catch (_) {
    return null;
  }
}

router.get('/blogs', async (req, res) => {
  const visitorHash = getOrCreateVisitorHash(req, res);
  const { category, tag, search, page, limit } = req.query || {};
  const data = await getMergedPublicBlogs({
    category: typeof category === 'string' ? category : undefined,
    tag: typeof tag === 'string' ? tag : undefined,
    search: typeof search === 'string' ? search : undefined,
    page: Number(page || 1),
    limit: Number(limit || 20),
    visitorHash
  });
  res.json({ success: true, ...data });
});

router.get('/blogs/:slug', async (req, res) => {
  const visitorHash = getOrCreateVisitorHash(req, res);
  const target = String(req.params.slug || '');
  let blog = cmsStore.getBlogBySlugOrId(target, { includeDrafts: false, incrementViews: true, visitorHash });
  if (!blog && isMongoReady()) {
    const mongoDoc = await findMongoBlogBySlugOrId(target);
    if (mongoDoc) {
      const norm = cmsStore.normalizeStoredBlog(mongoDoc);
      if (norm && cmsStore.isBlogPublished(norm)) {
        try {
          mongoDoc.views = Number(mongoDoc.views || 0) + 1;
          await mongoDoc.save();
          norm.views = mongoDoc.views;
        } catch (_) {}
        blog = {
          ...norm,
          liked: false,
          commentsCount: (norm.comments || []).filter((c) => c && c.approved !== false).length
        };
      }
    }
  }
  if (!blog) {
    return res.status(404).json({ success: false, message: 'Blog post not found.' });
  }
  const publicBlog = {
    ...blog,
    comments: (blog.comments || [])
      .filter((c) => c.approved !== false)
      .map((c) => ({
        _id: c._id,
        name: c.name,
        content: c.content,
        createdAt: c.createdAt
      }))
  };
  const relatedData = await getMergedPublicBlogs({ limit: 6, visitorHash });
  const related = (relatedData.blogs || []).filter((b) => String(b._id) !== String(blog._id) && b.slug !== blog.slug).slice(0, 3);
  res.json({ success: true, blog: publicBlog, related });
});

router.get('/blogs/:slug/like', async (req, res) => {
  const visitorHash = getOrCreateVisitorHash(req, res);
  const target = String(req.params.slug || '');
  let blog = cmsStore.getBlogBySlugOrId(target, { includeDrafts: false, incrementViews: false, visitorHash });
  if (!blog && isMongoReady()) {
    const mongoDoc = await findMongoBlogBySlugOrId(target);
    const norm = mongoDoc ? cmsStore.normalizeStoredBlog(mongoDoc) : null;
    if (norm && cmsStore.isBlogPublished(norm)) blog = norm;
  }
  if (!blog) {
    return res.status(404).json({ success: false, message: 'Blog post not found.' });
  }
  res.json({ success: true, blogId: blog._id, slug: blog.slug, likes: Number(blog.likes || 0), liked: Boolean(blog.liked) });
});

router.post('/blogs/:slug/like', async (req, res) => {
  const visitorHash = getOrCreateVisitorHash(req, res);
  const desired = ['like', 'unlike', 'toggle'].includes(req.body?.action) ? req.body.action : 'toggle';
  const target = String(req.params.slug || '');
  let result = cmsStore.toggleBlogLike(target, visitorHash, desired);
  if (!result && isMongoReady()) {
    const mongoDoc = await findMongoBlogBySlugOrId(target);
    const norm = mongoDoc ? cmsStore.normalizeStoredBlog(mongoDoc) : null;
    if (norm && cmsStore.isBlogPublished(norm)) {
      const nextLikes = desired === 'unlike' ? Math.max(0, Number(mongoDoc.likes || 0) - 1) : Number(mongoDoc.likes || 0) + 1;
      mongoDoc.likes = nextLikes;
      await mongoDoc.save().catch(() => {});
      result = { blogId: String(mongoDoc._id), slug: norm.slug, likes: nextLikes, liked: desired !== 'unlike' };
    }
  }
  if (!result) {
    return res.status(404).json({ success: false, message: 'Blog post not found.' });
  }
  res.json({ success: true, ...result });
});

router.post('/blogs/:slug/comments', async (req, res) => {
  const rate = runtimeConfigService.checkRateLimit('blog_comment', req.ip || 'anon', 10);
  if (!rate.allowed) {
    return res.status(429).json({ success: false, message: `Too many comments. Please wait ${rate.retryAfterSec}s.` });
  }
  try {
    const target = String(req.params.slug || '');
    let comment = cmsStore.addBlogComment(target, req.body || {});
    if (!comment && isMongoReady()) {
      const mongoDoc = await findMongoBlogBySlugOrId(target);
      const norm = mongoDoc ? cmsStore.normalizeStoredBlog(mongoDoc) : null;
      if (norm && cmsStore.isBlogPublished(norm)) {
        const cleanName = String(req.body?.name || '').trim().slice(0, 80);
        const cleanEmail = String(req.body?.email || '').trim().toLowerCase().slice(0, 140);
        const cleanContent = String(req.body?.content || '').trim().slice(0, 2000);
        if (cleanName.length < 2) throw new Error('Please enter your name (at least 2 characters).');
        if (cleanContent.length < 2) throw new Error('Comment content cannot be empty.');
        comment = {
          _id: 'cmt_' + Date.now() + '_' + crypto.randomBytes(3).toString('hex'),
          name: cleanName,
          email: cleanEmail,
          content: cleanContent,
          approved: true,
          createdAt: new Date().toISOString()
        };
        if (!Array.isArray(mongoDoc.comments)) mongoDoc.comments = [];
        mongoDoc.comments.unshift(comment);
        await mongoDoc.save();
      }
    }
    if (!comment) {
      return res.status(404).json({ success: false, message: 'Blog post not found.' });
    }
    res.status(201).json({
      success: true,
      comment: { _id: comment._id, name: comment.name, content: comment.content, createdAt: comment.createdAt }
    });
  } catch (err) {
    res.status(400).json({ success: false, message: err?.message || 'Could not post comment.' });
  }
});

// ===== SKILLS, EXPERIENCE, TESTIMONIALS =====
async function getMergedPublicSkills() {
  const jsonSkills = cmsStore.listSkills({ includeHidden: false });
  if (!isMongoReady()) return jsonSkills;
  try {
    const Skill = require('../models/Skill');
    if (!Skill || typeof Skill.find !== 'function') return jsonSkills;
    const mongoDocs = await Skill.find({}).lean();
    if (!Array.isArray(mongoDocs) || mongoDocs.length === 0) return jsonSkills;

    const merged = new Map();
    for (const s of jsonSkills) {
      merged.set(String(s.name || s._id).toLowerCase(), s);
    }
    mongoDocs.forEach((raw, idx) => {
      const norm = cmsStore.normalizeStoredSkill(raw, idx);
      if (!norm || !cmsStore.isSkillVisible(norm)) return;
      merged.set(String(norm.name || norm._id).toLowerCase(), norm);
    });
    return Array.from(merged.values()).sort((a, b) => (a.order ?? 999) - (b.order ?? 999) || b.level - a.level);
  } catch (err) {
    console.warn('[public/skills] Mongo lookup fallback to JSON:', err.message);
    return jsonSkills;
  }
}

async function getMergedPublicExperiences() {
  const jsonExp = cmsStore.listExperiences({ includeHidden: false });
  if (!isMongoReady()) return jsonExp;
  try {
    const Experience = require('../models/Experience');
    if (!Experience || typeof Experience.find !== 'function') return jsonExp;
    const mongoDocs = await Experience.find({}).lean();
    if (!Array.isArray(mongoDocs) || mongoDocs.length === 0) return jsonExp;

    const merged = new Map();
    for (const e of jsonExp) {
      const key = `${String(e.type || 'work').toLowerCase()}::${String(e.title || '').toLowerCase()}::${String(e.organization || '').toLowerCase()}`;
      merged.set(key, e);
    }
    mongoDocs.forEach((raw, idx) => {
      const norm = cmsStore.normalizeStoredExperience(raw, idx);
      if (!norm || !cmsStore.isExperienceVisible(norm)) return;
      const key = `${String(norm.type || 'work').toLowerCase()}::${String(norm.title || '').toLowerCase()}::${String(norm.organization || '').toLowerCase()}`;
      merged.set(key, norm);
    });
    return Array.from(merged.values()).sort(
      (a, b) => (a.order ?? 999) - (b.order ?? 999) || new Date(b.startDate || 0).getTime() - new Date(a.startDate || 0).getTime()
    );
  } catch (err) {
    console.warn('[public/experiences] Mongo lookup fallback to JSON:', err.message);
    return jsonExp;
  }
}

async function getMergedPublicTestimonials() {
  const jsonTms = cmsStore.listTestimonials({ includeHidden: false });
  if (!isMongoReady()) return jsonTms;
  try {
    const Testimonial = require('../models/Testimonial');
    if (!Testimonial || typeof Testimonial.find !== 'function') return jsonTms;
    const mongoDocs = await Testimonial.find({}).lean();
    if (!Array.isArray(mongoDocs) || mongoDocs.length === 0) return jsonTms;

    const merged = new Map();
    for (const t of jsonTms) {
      const key = `${String(t.name || '').toLowerCase()}::${String(t.company || t._id || '').toLowerCase()}`;
      merged.set(key, t);
    }
    mongoDocs.forEach((raw, idx) => {
      const norm = cmsStore.normalizeStoredTestimonial(raw, idx);
      if (!norm || !cmsStore.isTestimonialVisible(norm)) return;
      const key = `${String(norm.name || '').toLowerCase()}::${String(norm.company || norm._id || '').toLowerCase()}`;
      merged.set(key, norm);
    });
    return Array.from(merged.values()).sort(
      (a, b) => (a.order ?? 999) - (b.order ?? 999) || new Date(b.createdAt || 0).getTime() - new Date(a.createdAt || 0).getTime()
    );
  } catch (err) {
    console.warn('[public/testimonials] Mongo lookup fallback to JSON:', err.message);
    return jsonTms;
  }
}

router.get('/skills', async (_req, res) => {
  const skills = await getMergedPublicSkills();
  res.json({ success: true, skills });
});

router.get('/experiences', async (_req, res) => {
  const experiences = await getMergedPublicExperiences();
  res.json({ success: true, experiences });
});

router.get('/testimonials', async (_req, res) => {
  const testimonials = await getMergedPublicTestimonials();
  res.json({ success: true, testimonials });
});

// ===== SETTINGS, THEMES, SEARCH =====
router.get('/settings', (_req, res) => {
  res.json({ success: true, settings: cmsStore.getSettings({ isAdmin: false }) });
});

router.get('/themes', (_req, res) => {
  const settings = cmsStore.getSettings({ isAdmin: false });
  const themes = cmsStore.listThemes({ includeInactive: false });
  const activeDefault = themes.find((t) => t.isDefault) || themes.find((t) => t.slug === settings.accentColor) || themes[0] || null;
  res.json({
    success: true,
    defaultAccent: activeDefault?.slug || settings.accentColor || 'orange',
    defaultThemeMode: settings.defaultTheme || 'dark',
    activeTheme: activeDefault,
    themes
  });
});

router.get('/search', async (req, res) => {
  const q = String(req.query.q || '').trim();
  if (!isMongoReady()) {
    return res.json({ success: true, ...cmsStore.searchPublicSite(q) });
  }
  const ql = q.toLowerCase();
  if (!ql) return res.json({ success: true, projects: [], blogs: [], skills: [] });
  const [allProjects, allBlogs, allSkills] = await Promise.all([
    getMergedPublicProjects(),
    getMergedPublicBlogs({ limit: 100 }),
    getMergedPublicSkills()
  ]);
  const projects = allProjects
    .filter((p) => `${p.title} ${p.description} ${(p.technologies || []).join(' ')}`.toLowerCase().includes(ql))
    .slice(0, 8);
  const blogs = (allBlogs.blogs || [])
    .filter((b) => `${b.title} ${b.excerpt} ${(b.tags || []).join(' ')}`.toLowerCase().includes(ql))
    .slice(0, 8);
  const skills = allSkills
    .filter((s) => String(s.name || '').toLowerCase().includes(ql))
    .slice(0, 10);
  res.json({ success: true, projects, blogs, skills });
});

// ===== NEWSLETTER =====
router.post('/newsletter/subscribe', (req, res) => {
  const { email, name, source, website } = req.body || {};
  if (typeof website === 'string' && website.trim()) {
    return res.status(200).json({ success: true, message: 'Subscribed!' });
  }
  const rate = runtimeConfigService.checkRateLimit('newsletter', req.ip || 'anon', 8);
  if (!rate.allowed) {
    return res.status(429).json({ success: false, message: `Too many requests. Please wait ${rate.retryAfterSec}s.` });
  }
  const result = cmsStore.subscribeNewsletter({
    email,
    name,
    source: source || 'website',
    requireEmailConfirm: false
  });
  if (!result.ok) {
    return res.status(result.status || 400).json({ success: false, message: result.message });
  }
  return res.status(result.duplicate ? 200 : 201).json({
    success: true,
    duplicate: Boolean(result.duplicate),
    reactivated: Boolean(result.reactivated),
    subscriber: result.subscriber,
    message: result.message
  });
});

router.get('/newsletter/confirm', (req, res) => {
  const token = String(req.query.token || '');
  const confirmed = token ? cmsStore.confirmNewsletterToken(token) : null;
  if (!confirmed) {
    return res.status(400).json({ success: false, message: 'Invalid or expired confirmation token.' });
  }
  return res.json({ success: true, subscriber: confirmed, message: 'Subscription confirmed!' });
});

router.post('/newsletter/unsubscribe', (req, res) => {
  const { email, token } = req.body || {};
  const removed = cmsStore.unsubscribeNewsletter({ email, token });
  if (!removed) {
    return res.status(404).json({ success: false, message: 'Subscription not found.' });
  }
  return res.json({ success: true, subscriber: removed, message: 'You have been unsubscribed from Stay in the Loop updates.' });
});

// ===== RÉSUMÉ PDF DOWNLOAD =====
router.get('/resume', (_req, res) => {
  const candidates = [
    path.resolve(__dirname, '../uploads/resume.pdf'),
    path.resolve(__dirname, '../../uploads/resume.pdf'),
    path.resolve(__dirname, '../../assets/documents/resume.pdf'),
    path.resolve(__dirname, '../../client/assets/documents/resume.pdf')
  ];
  const found = candidates.find((p) => fs.existsSync(p));
  if (!found) {
    return res.status(404).json({
      success: false,
      available: false,
      message: 'Résumé PDF has not been uploaded to the site yet.'
    });
  }
  return res.download(found, 'Ganiyu-Usman-GEEOOH-Resume.pdf');
});

// ===== CONTACT FORM =====
async function handleContactSubmission(req, res) {
  const { name, email, subject, content, message, website, company_url } = req.body || {};

  if ((typeof website === 'string' && website.trim()) || (typeof company_url === 'string' && company_url.trim())) {
    return res.status(200).json({
      success: true,
      saved: false,
      emailSent: false,
      message: 'Thank you! Your inquiry has been received.'
    });
  }

  const rate = runtimeConfigService.checkRateLimit('contact_form', req.ip || 'anon', 8);
  if (!rate.allowed) {
    return res.status(429).json({
      success: false,
      message: `Too many contact submissions. Please wait ${rate.retryAfterSec}s and try again.`
    });
  }

  const cleanName = String(name || '').trim().slice(0, 100);
  const cleanEmail = String(email || '').trim().toLowerCase().slice(0, 150);
  const cleanSubject = String(subject || '').trim().slice(0, 140);
  const cleanContent = String(content || message || '').trim().slice(0, 4000);
  const formattedBody = cleanSubject ? `[${cleanSubject}]\n\n${cleanContent}` : cleanContent;

  let savedViaMongo = false;
  let contactMsgForSocket = null;

  if (isMongoReady()) {
    try {
      const Contact = require('../models/Contact');
      await Contact.create({
        name: cleanName,
        email: cleanEmail,
        subject: cleanSubject,
        message: cleanContent,
        ip: req.ip
      });
    } catch (err) {
      console.warn('Contact model persist error:', err.message);
    }
    try {
      const conversationId = 'conv_contact_' + cleanEmail.replace(/[^a-zA-Z0-9]/g, '_');
      const saved = await saveMessage({
        conversationId,
        senderType: 'visitor',
        type: 'visitor',
        sender: { name: cleanName, email: cleanEmail, ip: req.ip },
        content: formattedBody,
        source: 'contact',
        metadata: { userAgent: req.headers['user-agent'], platform: 'web' }
      });
      contactMsgForSocket = saved?.message || null;
      savedViaMongo = true;
    } catch (err) {
      console.warn('Contact message persist error:', err.message);
    }
  }

  if (!savedViaMongo) {
    try {
      const { message: fallbackMsg } = chatFallbackStore.createOrUpdateContactConversation({
        name: cleanName,
        email: cleanEmail,
        subject: cleanSubject,
        content: cleanContent
      });
      contactMsgForSocket = fallbackMsg;
    } catch (err) {
      console.warn('Contact fallback persist error:', err.message);
    }
  }

  try {
    const io = req.app?.get('io');
    if (io && contactMsgForSocket) {
      io.to('admin-room').emit('admin-notification', {
        type: 'new-message',
        importance: 'high',
        priority: 'important',
        sound: true,
        message: contactMsgForSocket,
        timestamp: new Date().toISOString()
      });
    }
  } catch (_) {}

  const emailRes = await emailService
    .sendContactFormEmail({
      name: cleanName,
      email: cleanEmail,
      subject: cleanSubject,
      content: cleanContent
    })
    .catch((err) => ({ ok: false, error: err?.message }));

  const emailSent = Boolean(emailRes?.ok);
  const emailStatus = emailSent ? 'sent' : emailRes?.skipped ? 'not_configured' : 'failed';

  return res.status(201).json({
    success: true,
    saved: true,
    emailSent,
    emailStatus,
    message: emailSent
      ? 'Message sent! It has been delivered to GEEOOH’s email and saved in the owner inbox.'
      : 'Your message has been saved directly to GEEOOH’s owner inbox. (Note: Outbound SMTP email forwarding is not configured in this server environment.)'
  });
}

router.post('/contact', validateMessage, handleContactSubmission);
router.post('/contact-form', validateMessage, handleContactSubmission);

// ===== PERSISTENT GUEST CHAT SESSION & HISTORY =====
router.post('/chat/session', chatLimiter, async (req, res) => {
  try {
    const guestToken = req.headers['x-guest-token'] || req.body?.guestToken;
    const guestId = req.headers['x-guest-id'] || req.body?.guestId;
    const session = await bootstrapGuestSession({
      guestId,
      guestToken,
      conversationId: req.body?.conversationId,
      name: req.body?.name,
      pageUrl: req.body?.pageUrl,
      userAgent: req.headers['user-agent']
    });
    res.status(200).json({ success: true, ...session });
  } catch (error) {
    console.error('Chat session error:', error.message);
    res.status(500).json({ success: false, message: 'Unable to initialize chat session' });
  }
});

router.post('/chat/new', chatLimiter, async (req, res) => {
  try {
    const guestToken = req.headers['x-guest-token'] || req.body?.guestToken;
    const guestId = req.headers['x-guest-id'] || req.body?.guestId;
    const session = await startNewConversation({
      guestId,
      guestToken,
      name: req.body?.name,
      pageUrl: req.body?.pageUrl,
      userAgent: req.headers['user-agent']
    });
    res.status(201).json({ success: true, ...session });
  } catch (error) {
    console.error('New chat session error:', error.message);
    res.status(500).json({ success: false, message: 'Unable to start a new chat' });
  }
});

router.get('/chat/history', chatLimiter, async (req, res) => {
  try {
    const conversationId = req.query.conversationId;
    const guestToken = req.headers['x-guest-token'];
    const result = await getConversationHistory({
      conversationId,
      guestToken,
      limit: req.query.limit
    });
    if (!result.ok) {
      return res.status(result.status || 401).json({ success: false, message: result.error });
    }
    res.status(200).json({
      success: true,
      conversation: result.conversation,
      quickActions: result.quickActions,
      messages: result.messages
    });
  } catch (error) {
    console.error('Chat history error:', error.message);
    res.status(500).json({ success: false, message: 'Unable to load conversation history' });
  }
});

router.get('/chat/config', (_req, res) => {
  res.status(200).json({ success: true, config: runtimeConfigService.getPublicConfig() });
});

router.post('/chat/messages', chatLimiter, async (req, res) => {
  try {
    const conversationId = req.body.conversationId;
    const preferredLanguage = req.body.preferredLanguage || 'auto';
    const guestToken = req.headers['x-guest-token'] || req.body.guestToken;
    const access = await verifyGuestAccess({ conversationId, guestToken });
    if (!access.ok) {
      return res.status(access.status || 401).json({ success: false, message: access.error });
    }

    const { message, duplicate } = await saveMessage({
      conversationId,
      senderType: 'visitor',
      type: 'visitor',
      sender: {
        name: req.body.sender?.name || access.conversation.visitorName || 'Website Visitor',
        email: req.body.sender?.email,
        ip: req.ip
      },
      content: req.body.content || '',
      fileUrl: req.body.fileUrl || undefined,
      fileName: req.body.fileName || undefined,
      source: 'website',
      clientMessageId: req.body.clientMessageId,
      metadata: {
        userAgent: req.headers['user-agent'],
        platform: 'web',
        preferredLanguage
      }
    });

    const io = req.app.get('io');
    const convStatus = access.conversation?.status || 'ai_active';
    const isHumanThread = ['requested', 'waiting', 'human_active'].includes(convStatus);
    if (io && !duplicate) {
      io.to(conversationId).emit('new-message', message);
      if (isHumanThread) {
        io.to('admin-room').emit('admin-notification', {
          type: 'new-message',
          importance: 'high',
          priority: 'important',
          sound: true,
          message,
          timestamp: new Date()
        });
      }
    }

    const aiTurn = !duplicate
      ? await handleVisitorAiTurn({
          io,
          conversation: access.conversation,
          visitorMessage: message,
          duplicate,
          preferredLanguage
        })
      : { aiMessage: null };

    res.status(duplicate ? 200 : 201).json({
      success: true,
      duplicate,
      message,
      aiMessage: aiTurn.aiMessage || undefined,
      aiError: aiTurn.aiError || undefined,
      suggestHandover: !!aiTurn.suggestHandover
    });
  } catch (error) {
    console.error('Chat send error:', error.message);
    res.status(400).json({ success: false, message: error.message });
  }
});

router.post('/chat/voice/transcribe', chatLimiter, async (req, res) => {
  const multer = require('multer');
  const { transcribeAudio } = require('../services/aiMediaService');
  const uploadMem = multer({ storage: multer.memoryStorage(), limits: { fileSize: 10 * 1024 * 1024 } }).single('audio');

  uploadMem(req, res, async (err) => {
    if (err || !req.file) {
      return res.status(400).json({ success: false, message: err?.message || 'Audio recording required' });
    }
    try {
      const cfg = runtimeConfigService.getConfig();
      if (!cfg.features.voiceStt) {
        return res.status(503).json({ success: false, message: 'Voice input is currently disabled by admin.' });
      }
      const conversationId = req.body.conversationId;
      const guestToken = req.headers['x-guest-token'] || req.body.guestToken;
      const access = await verifyGuestAccess({ conversationId, guestToken });
      if (!access.ok) return res.status(access.status || 401).json({ success: false, message: access.error });

      const rate = runtimeConfigService.checkRateLimit('voice_stt', conversationId || req.ip, cfg.limits.voicePerMinute);
      if (!rate.allowed) {
        return res.status(429).json({ success: false, message: `Too many voice requests. Retry in ${rate.retryAfterSec}s.` });
      }
      const result = await transcribeAudio({
        buffer: req.file.buffer,
        mimeType: req.file.mimetype,
        preferredLanguage: req.body.preferredLanguage || 'auto'
      });
      runtimeConfigService.recordUsage('stt');
      return res.json({ success: true, ...result });
    } catch (e) {
      runtimeConfigService.recordError('voice_stt', e.message);
      const status = e?.status || e?.statusCode || 500;
      return res.status(status).json({ success: false, message: e.message || 'Could not transcribe audio' });
    }
  });
});

router.post('/chat/voice/speak', chatLimiter, async (req, res) => {
  const { synthesizeSpeech } = require('../services/aiMediaService');
  try {
    const cfg = runtimeConfigService.getConfig();
    if (!cfg.features.voiceTts) {
      return res.status(503).json({ success: false, message: 'Voice playback is currently disabled by admin.' });
    }
    const { conversationId, text, language } = req.body || {};
    const guestToken = req.headers['x-guest-token'] || req.body?.guestToken;
    const access = await verifyGuestAccess({ conversationId, guestToken });
    if (!access.ok) return res.status(access.status || 401).json({ success: false, message: access.error });

    const rate = runtimeConfigService.checkRateLimit('voice_tts', conversationId || req.ip, cfg.limits.voicePerMinute);
    if (!rate.allowed) {
      return res.status(429).json({ success: false, message: `Too many speech requests. Retry in ${rate.retryAfterSec}s.` });
    }
    const audio = await synthesizeSpeech({ text, language });
    runtimeConfigService.recordUsage('tts');
    return res.json({ success: true, ...audio });
  } catch (e) {
    runtimeConfigService.recordError('voice_tts', e.message);
    const status = e?.status || e?.statusCode || 500;
    return res.status(status).json({ success: false, message: e.message || 'Voice playback failed' });
  }
});

router.post('/chat/handover', chatLimiter, async (req, res) => {
  try {
    const conversationId = req.body.conversationId;
    const guestToken = req.headers['x-guest-token'] || req.body.guestToken;
    const access = await verifyGuestAccess({ conversationId, guestToken });
    if (!access.ok) {
      return res.status(access.status || 401).json({ success: false, message: access.error });
    }

    const io = req.app.get('io');
    const result = await initiateHandover({
      io,
      conversation: access.conversation,
      reason: req.body.reason,
      requestedBy: req.body.requestedBy === 'ai_suggestion' ? 'ai_suggestion' : 'visitor'
    });

    res.status(200).json({
      success: true,
      handoverId: String(result.handover._id),
      shortRef: result.handover.shortRef,
      conversation: result.conversation
    });
  } catch (error) {
    console.error('Handover initiation error:', error.message);
    res.status(400).json({ success: false, message: error.message });
  }
});

router.post('/chat/handover/consent', chatLimiter, async (req, res) => {
  try {
    const conversationId = req.body.conversationId;
    const guestToken = req.headers['x-guest-token'] || req.body.guestToken;
    const access = await verifyGuestAccess({ conversationId, guestToken });
    if (!access.ok) {
      return res.status(access.status || 401).json({ success: false, message: access.error });
    }

    const io = req.app.get('io');
    const result = await submitHandoverConsent({
      io,
      conversation: access.conversation,
      consentMode: req.body.consentMode,
      visitorName: req.body.visitorName,
      visitorContact: req.body.visitorContact,
      reason: req.body.reason,
      selectedMessageIds: req.body.selectedMessageIds,
      customSummary: req.body.customSummary
    });

    res.status(200).json({
      success: true,
      shortRef: result.handover.shortRef,
      conversation: result.conversation,
      systemMessage: result.systemMessage,
      channels: result.channels
    });
  } catch (error) {
    console.error('Handover consent error:', error.message);
    res.status(400).json({ success: false, message: error.message });
  }
});

router.post('/chat/handover/withdraw', chatLimiter, async (req, res) => {
  try {
    const conversationId = req.body.conversationId;
    const guestToken = req.headers['x-guest-token'] || req.body.guestToken;
    const access = await verifyGuestAccess({ conversationId, guestToken });
    if (!access.ok) {
      return res.status(access.status || 401).json({ success: false, message: access.error });
    }

    const io = req.app.get('io');
    const result = await withdrawHandoverConsent({
      io,
      conversation: access.conversation
    });

    res.status(200).json({
      success: true,
      conversation: result?.conversation,
      systemMessage: result?.systemMessage
    });
  } catch (error) {
    console.error('Handover consent withdraw error:', error.message);
    res.status(400).json({ success: false, message: error.message });
  }
});

router.post('/chat/return-to-ai', chatLimiter, async (req, res) => {
  try {
    const conversationId = req.body.conversationId;
    const guestToken = req.headers['x-guest-token'] || req.body.guestToken;
    const access = await verifyGuestAccess({ conversationId, guestToken });
    if (!access.ok) {
      return res.status(access.status || 401).json({ success: false, message: access.error });
    }

    const io = req.app.get('io');
    const chatFallbackStore = require('../services/chatFallbackStore');
    let result;
    if (chatFallbackStore.isMongoReady()) {
      const { updateConversationHandoverState } = require('../services/handoverService');
      result = await updateConversationHandoverState({
        io,
        conversationId,
        action: 'return_to_ai'
      });
    } else {
      result = chatFallbackStore.updateConversationStatus(conversationId, 'return_to_ai');
      if (io && result?.conversation) {
        if (result.systemMessage) io.to(conversationId).emit('new-message', result.systemMessage);
        io.to(conversationId).emit('chat:session', { conversationId, conversation: result.conversation });
      }
    }

    res.status(200).json({
      success: true,
      conversation: result?.conversation,
      systemMessage: result?.systemMessage
    });
  } catch (error) {
    console.error('Return to AI error:', error.message);
    res.status(400).json({ success: false, message: error.message });
  }
});

router.post('/chat/whatsapp/link', chatLimiter, async (req, res) => {
  try {
    const { normalizePhone } = require('../utils/whatsapp');
    const conversationId = req.body.conversationId;
    const guestToken = req.headers['x-guest-token'] || req.body.guestToken;
    const access = await verifyGuestAccess({ conversationId, guestToken });
    if (!access.ok || !access.conversation) {
      return res.status(access.status || 401).json({ success: false, message: access.error || 'Unauthorized' });
    }

    const linkCode = 'GEEOOH-' + crypto.randomBytes(4).toString('hex').toUpperCase();
    const expiresAt = new Date(Date.now() + 15 * 60 * 1000);

    access.conversation.whatsappLink = {
      tokenHash: hashToken(linkCode),
      expiresAt,
      status: 'pending'
    };
    if (typeof access.conversation.save === 'function') {
      await access.conversation.save();
    } else {
      const chatFallbackStore = require('../services/chatFallbackStore');
      const st = chatFallbackStore.loadState();
      const idx = st.conversations.findIndex((c) => c.conversationId === conversationId);
      if (idx >= 0) {
        st.conversations[idx].whatsappLink = {
          tokenHash: hashToken(linkCode),
          expiresAt: expiresAt.toISOString(),
          status: 'pending'
        };
        chatFallbackStore.saveState(st);
      }
    }

    const businessNumber = normalizePhone(
      process.env.WHATSAPP_PUBLIC_NUMBER || process.env.WHATSAPP_ADMIN_NUMBER
    );
    const prefillText = `Hi Ganiyu, I'd like to continue our website conversation on WhatsApp. Verification code: ${linkCode}`;
    const waUrl = businessNumber
      ? `https://wa.me/${businessNumber}?text=${encodeURIComponent(prefillText)}`
      : null;

    res.status(200).json({
      success: true,
      linkCode,
      expiresAt,
      waUrl
    });
  } catch (error) {
    console.error('WhatsApp link generation error:', error.message);
    res.status(400).json({ success: false, message: error.message });
  }
});

router.post('/messages', chatLimiter, async (req, res) => {
  try {
    const conversationId = req.body.conversationId;
    const guestToken = req.headers['x-guest-token'] || req.body.guestToken;
    if (!conversationId) {
      return res.status(400).json({ success: false, message: 'conversationId is required' });
    }

    const access = await verifyGuestAccess({ conversationId, guestToken });
    if (!access.ok && access.status !== 404) {
      return res.status(access.status).json({ success: false, message: access.error });
    }

    const { message, duplicate } = await saveMessage({
      conversationId,
      senderType: 'visitor',
      type: 'visitor',
      sender: {
        name: req.body.sender?.name || 'Website Visitor',
        email: req.body.sender?.email
      },
      content: req.body.content || '',
      fileUrl: req.body.fileUrl || undefined,
      fileName: req.body.fileName || undefined,
      source: 'website',
      clientMessageId: req.body.clientMessageId
    });

    const io = req.app.get('io');
    const convStatus = access.conversation?.status || 'ai_active';
    const isHumanThread = ['requested', 'waiting', 'human_active'].includes(convStatus);
    if (io && !duplicate) {
      io.to(conversationId).emit('new-message', message);
      if (isHumanThread) {
        io.to('admin-room').emit('admin-notification', {
          type: 'new-message',
          importance: 'high',
          priority: 'important',
          sound: true,
          message,
          timestamp: new Date()
        });
      }
    }

    res.status(duplicate ? 200 : 201).json({ success: true, duplicate, message });
  } catch (error) {
    console.error('Message save error:', error.message);
    res.status(500).json({ success: false, message: error.message });
  }
});

router.get('/messages/:conversationId', chatLimiter, async (req, res) => {
  try {
    const guestToken = req.headers['x-guest-token'];
    const result = await getConversationHistory({
      conversationId: req.params.conversationId,
      guestToken
    });
    if (!result.ok) {
      return res.status(result.status || 401).json({ success: false, message: result.error });
    }
    res.status(200).json({ success: true, messages: result.messages });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
});

module.exports = router;
