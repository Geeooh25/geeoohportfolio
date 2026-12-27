const express = require('express');
const { rateLimit } = require('express-rate-limit');
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const router = express.Router();

const cmsStore = require('../services/cmsStoreService');
const projectSyncService = require('../services/projectSyncService');
const blogSyncService = require('../services/blogSyncService');
const { setNoStoreHeaders } = require('../middleware/maintenance');
const runtimeConfigService = require('../services/runtimeConfigService');
const adminAuthService = require('../services/adminAuthService');
const emailService = require('../services/emailService');
const emailTemplateService = require('../services/emailTemplateService');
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
const commsPolicy = require('../services/commsPolicyService');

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
function getMergedPublicProjects(opts = {}) {
  return projectSyncService.listPublicProjects(opts);
}

router.get('/projects', async (req, res) => {
  setNoStoreHeaders(res);
  const category = typeof req.query.category === 'string' ? req.query.category : undefined;
  const featured = req.query.featured === 'true' ? true : (req.query.featured === 'false' ? false : undefined);
  const projects = await getMergedPublicProjects({ category, featured });
  res.json({ success: true, projects });
});

router.get('/projects/featured', async (_req, res) => {
  setNoStoreHeaders(res);
  const projects = await getMergedPublicProjects({ featured: true });
  res.json({ success: true, projects });
});

router.get('/projects/:slug', async (req, res) => {
  setNoStoreHeaders(res);
  const target = String(req.params.slug || '');
  const project = await projectSyncService.getPublicProject(target, { incrementViews: true });
  if (!project) {
    return res.status(404).json({ success: false, message: 'Project not found.' });
  }
  const all = (await getMergedPublicProjects()).filter((p) => String(p._id) !== String(project._id) && p.slug !== project.slug);
  const related = all.slice(0, 3);
  res.json({ success: true, project, related, relatedProjects: related });
});

// ===== BLOGS =====
function getMergedPublicBlogs(opts = {}) {
  return blogSyncService.listPublicBlogs(opts);
}

router.get('/blogs', async (req, res) => {
  setNoStoreHeaders(res);
  const visitorHash = getOrCreateVisitorHash(req, res);
  const { category, tag, search, featured, page, limit } = req.query || {};
  const featuredFilter = featured === 'true' ? true : (featured === 'false' ? false : undefined);
  const data = await getMergedPublicBlogs({
    category: typeof category === 'string' ? category : undefined,
    tag: typeof tag === 'string' ? tag : undefined,
    search: typeof search === 'string' ? search : undefined,
    featured: featuredFilter,
    page: Number(page || 1),
    limit: Number(limit || 20),
    visitorHash
  });
  res.json({ success: true, ...data });
});

router.get('/blogs/featured', async (req, res) => {
  setNoStoreHeaders(res);
  const visitorHash = getOrCreateVisitorHash(req, res);
  const limit = Math.max(1, Math.min(20, Number(req.query?.limit || 3) || 3));
  const data = await getMergedPublicBlogs({
    featured: true,
    page: 1,
    limit,
    visitorHash
  });
  res.json({ success: true, ...data });
});

router.get('/blogs/:slug', async (req, res) => {
  setNoStoreHeaders(res);
  const visitorHash = getOrCreateVisitorHash(req, res);
  const target = String(req.params.slug || '');
  const blog = await blogSyncService.getPublicBlog(target, { incrementViews: true, visitorHash });
  if (!blog) {
    return res.status(404).json({ success: false, message: 'Blog post not found.' });
  }
  const [relations, relatedData] = await Promise.all([
    blogSyncService.resolveBlogRelations(blog, { visitorHash }),
    getMergedPublicBlogs({ limit: 6, visitorHash })
  ]);
  const publicBlog = {
    ...blog,
    comments: (blog.comments || [])
      .filter((c) => c.approved !== false)
      .map((c) => ({
        _id: c._id,
        name: c.name,
        content: c.content,
        createdAt: c.createdAt
      })),
    relatedProjectsData: relations.relatedProjectsData,
    relatedArticlesData: relations.relatedArticlesData
  };
  const related = (relatedData.blogs || []).filter((b) => String(b._id) !== String(blog._id) && b.slug !== blog.slug).slice(0, 3);
  res.json({
    success: true,
    blog: publicBlog,
    related,
    relatedProjectsData: relations.relatedProjectsData,
    relatedArticlesData: relations.relatedArticlesData
  });
});

router.get('/blogs/:slug/like', async (req, res) => {
  setNoStoreHeaders(res);
  const visitorHash = getOrCreateVisitorHash(req, res);
  const target = String(req.params.slug || '');
  const blog = await blogSyncService.getPublicBlog(target, { incrementViews: false, visitorHash });
  if (!blog) {
    return res.status(404).json({ success: false, message: 'Blog post not found.' });
  }
  res.json({ success: true, blogId: blog._id, slug: blog.slug, likes: Number(blog.likes || 0), liked: Boolean(blog.liked) });
});

router.post('/blogs/:slug/like', async (req, res) => {
  const visitorHash = getOrCreateVisitorHash(req, res);
  const desired = ['like', 'unlike', 'toggle'].includes(req.body?.action) ? req.body.action : 'toggle';
  const target = String(req.params.slug || '');
  const result = await blogSyncService.toggleBlogLike(target, visitorHash, desired);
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
    const comment = await blogSyncService.addBlogComment(target, req.body || {});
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
const cmsCollectionSyncService = require('../services/cmsCollectionSyncService');

async function getMergedPublicSkills() {
  return cmsCollectionSyncService.listPublicSkills();
}

async function getMergedPublicExperiences() {
  return cmsCollectionSyncService.listPublicExperiences();
}

async function getMergedPublicTestimonials() {
  return cmsCollectionSyncService.listPublicTestimonials();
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
  setNoStoreHeaders(res);
  const testimonials = await getMergedPublicTestimonials();
  res.json({ success: true, testimonials });
});

// ===== SETTINGS, THEMES, SEARCH =====

router.get('/settings', (_req, res) => {
  setNoStoreHeaders(res);
  const maintenanceSchedulerService = require('../services/maintenanceSchedulerService');
  maintenanceSchedulerService.evaluateAndApplyMaintenanceExpiry({ source: 'public_settings_get' });
  res.json({ success: true, settings: cmsStore.getSettings({ isAdmin: false }) });
});

router.get('/bootstrap', async (req, res) => {
  setNoStoreHeaders(res);
  const maintenanceSchedulerService = require('../services/maintenanceSchedulerService');
  maintenanceSchedulerService.evaluateAndApplyMaintenanceExpiry({ source: 'public_bootstrap_get' });
  const visitorHash = typeof getOrCreateVisitorHash === 'function' ? getOrCreateVisitorHash(req, res) : '';
  const [settings, projects, skills, experiences, blogData, testimonials] = await Promise.all([
    Promise.resolve(cmsStore.getSettings({ isAdmin: false })),
    getMergedPublicProjects({ featured: true }).catch(() => []),
    getMergedPublicSkills().catch(() => []),
    getMergedPublicExperiences().catch(() => []),
    getMergedPublicBlogs({ featured: true, page: 1, limit: 3, visitorHash }).catch(() => ({ blogs: [] })),
    getMergedPublicTestimonials().catch(() => [])
  ]);
  res.json({
    success: true,
    settings,
    projects: Array.isArray(projects) ? projects : [],
    skills: Array.isArray(skills) ? skills : [],
    experiences: Array.isArray(experiences) ? experiences : [],
    blogs: Array.isArray(blogData?.blogs) ? blogData.blogs : [],
    testimonials: Array.isArray(testimonials) ? testimonials : []
  });
});

router.get('/themes', (_req, res) => {
  setNoStoreHeaders(res);
  const maintenanceSchedulerService = require('../services/maintenanceSchedulerService');
  maintenanceSchedulerService.evaluateAndApplyMaintenanceExpiry({ source: 'public_themes_get' });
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
router.post('/newsletter/subscribe', async (req, res) => {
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

  let emailSent = false;
  let emailStatus = emailService.isSmtpConfigured() ? 'skipped' : 'not_configured';
  if (!result.duplicate && emailService.isSmtpConfigured()) {
    const origin = adminAuthService.getTrustedSiteOrigin(req);
    const unsubToken = result.unsubscribeToken || cmsStore.createSignedUnsubscribeToken(result.subscriber);
    const unsubUrl = unsubToken
      ? `${origin.replace(/\/$/, '')}/api/v1/public/newsletter/unsubscribe?token=${encodeURIComponent(unsubToken)}`
      : '';
    const mailRes = await emailService
      .sendNewsletterWelcomeEmail({
        to: result.subscriber?.email,
        name: name || '',
        unsubscribeUrl: unsubUrl,
        requireConfirm: false,
        siteOrigin: origin
      })
      .catch((err) => ({ ok: false, error: err?.message }));
    emailSent = Boolean(mailRes?.ok);
    emailStatus = emailSent ? 'sent' : mailRes?.skipped ? 'not_configured' : 'failed';
  }

  return res.status(result.duplicate ? 200 : 201).json({
    success: true,
    duplicate: Boolean(result.duplicate),
    reactivated: Boolean(result.reactivated),
    emailSent,
    emailStatus,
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

router.get('/newsletter/unsubscribe', (req, res) => {
  const token = String(req.query.token || '').trim();
  const origin = adminAuthService.getTrustedSiteOrigin(req);
  const removed = token ? cmsStore.unsubscribeNewsletter({ token }) : null;
  const rendered = emailTemplateService.renderEmailDocument({
    siteOrigin: origin,
    isPreview: true,
    scenario: 'newsletter',
    preheader: removed ? 'Unsubscribed from Stay in the Loop' : 'Invalid unsubscribe link',
    eyebrow: 'STAY IN THE LOOP',
    tone: removed ? 'success' : 'warning',
    title: removed ? 'You Have Been Unsubscribed' : 'Unsubscribe Link Not Recognized',
    subtitle: removed
      ? `${removed.email} will no longer receive Stay in the Loop newsletter campaigns.`
      : 'This unsubscribe link may have expired or already been revoked.',
    paragraphs: [
      removed
        ? 'Your preference was updated immediately. You can resubscribe anytime from the portfolio footer or blog page.'
        : 'If you still want to update your preferences, use the unsubscribe control on the site or reply to our support address.'
    ],
    cta: {
      label: 'Return to GEEOOH Portfolio',
      url: origin
    }
  });
  res.setHeader('Content-Type', 'text/html; charset=utf-8');
  return res.status(removed ? 200 : 400).send(rendered.html);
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
  setNoStoreHeaders(res);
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
      content: cleanContent,
      siteOrigin: adminAuthService.getTrustedSiteOrigin(req)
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
      limit: req.query.limit,
      after: req.query.after || ''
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

    const io = req.app.get('io');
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
      mimeType: req.body.mimeType || undefined,
      source: 'website',
      clientMessageId: req.body.clientMessageId,
      delivered: false,
      metadata: {
        userAgent: req.headers['user-agent'],
        platform: 'web',
        preferredLanguage
      }
    });

    const convStatus = access.conversation?.status || 'ai_active';
    const isHumanThread = ['requested', 'waiting', 'human_active'].includes(convStatus);
    if (io && !duplicate) {
      io.to(conversationId).emit('new-message', message);
      if (isHumanThread) {
        commsPolicy.emitVisitorAuthorized(
          io,
          access.conversation,
          'admin-notification',
          {
            type: 'new-message',
            importance: 'high',
            priority: 'important',
            sound: true,
            conversationId,
            message,
            timestamp: new Date()
          },
          { includeStatsUpdate: true, source: 'visitor_message' }
        );
      }
    }
    if (isHumanThread && !duplicate) {
      try {
        const pushService = require('../services/pushService');
        const fallbackStore = require('../services/chatFallbackStore');
        const preview = fallbackStore.getPrivacySafePreview
          ? fallbackStore.getPrivacySafePreview(access.conversation, message)
          : (message.content || 'New visitor message');
        pushService.sendPushToUsers({
          io,
          category: 'visitor_message',
          title: access.conversation?.visitorName ? `Visitor: ${access.conversation.visitorName}` : 'New Visitor Message',
          body: preview,
          url: `/pages/admin/messages?cid=${encodeURIComponent(conversationId)}`,
          area: 'visitor',
          visitorCid: conversationId
        }).catch(() => {});
      } catch (_) {}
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

router.patch('/chat/messages/:id', chatLimiter, async (req, res) => {
  try {
    const conversationId = req.body?.conversationId || req.query?.conversationId;
    const guestToken = req.headers['x-guest-token'] || req.body?.guestToken;
    const access = await verifyGuestAccess({ conversationId, guestToken });
    if (!access.ok) {
      return res.status(access.status || 401).json({ success: false, message: access.error });
    }
    const io = req.app.get('io');
    const out = chatFallbackStore.editChatMessage(
      {
        conversationId,
        messageId: req.params.id,
        content: req.body?.content
      },
      { isAdmin: false, guestId: access.conversation?.guestId || 'guest' }
    );
    if (out.status >= 400) {
      return res.status(out.status).json({ success: false, message: out.message });
    }
    if (io) {
      io.to(conversationId).emit('message-updated', {
        conversationId,
        message: out.message,
        conversation: out.conversation
      });
      commsPolicy.emitVisitorAuthorized(io, out.conversation || access.conversation, 'message-updated', {
        conversationId,
        message: out.message,
        conversation: out.conversation
      });
    }
    return res.json({ success: true, message: out.message, conversation: out.conversation });
  } catch (error) {
    return res.status(500).json({ success: false, message: error.message || 'Unable to edit message.' });
  }
});

router.delete('/chat/messages/:id', chatLimiter, async (req, res) => {
  try {
    const conversationId = req.body?.conversationId || req.query?.conversationId;
    const guestToken = req.headers['x-guest-token'] || req.body?.guestToken || req.query?.guestToken;
    const access = await verifyGuestAccess({ conversationId, guestToken });
    if (!access.ok) {
      return res.status(access.status || 401).json({ success: false, message: access.error });
    }
    const mode = String(req.query?.mode || req.body?.mode || 'me').trim().toLowerCase() === 'everyone' ? 'everyone' : 'me';
    const io = req.app.get('io');
    const out = chatFallbackStore.deleteChatMessage(
      {
        conversationId,
        messageId: req.params.id,
        mode
      },
      { isAdmin: false, guestId: access.conversation?.guestId || 'guest' }
    );
    if (out.status >= 400) {
      return res.status(out.status).json({ success: false, message: out.message });
    }
    if (out.mode === 'everyone' && io) {
      const payload = {
        conversationId,
        messageId: out.messageId || req.params.id,
        mode: 'everyone',
        message: out.message,
        conversation: out.conversation
      };
      io.to(conversationId).emit('message-deleted', payload);
      commsPolicy.emitVisitorAuthorized(io, out.conversation || access.conversation, 'message-deleted', payload);
    }
    return res.json({
      success: true,
      mode: out.mode,
      messageId: out.messageId,
      message: out.message || null,
      conversation: out.conversation || null
    });
  } catch (error) {
    return res.status(500).json({ success: false, message: error.message || 'Unable to delete message.' });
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
    if (!access.ok) {
      return res.status(access.status || 401).json({ success: false, message: access.error || 'Conversation session not found' });
    }

    const io = req.app.get('io');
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
      mimeType: req.body.mimeType || undefined,
      source: 'website',
      clientMessageId: req.body.clientMessageId,
      delivered: false
    });

    const convStatus = access.conversation?.status || 'ai_active';
    const isHumanThread = ['requested', 'waiting', 'human_active'].includes(convStatus);
    if (io && !duplicate) {
      io.to(conversationId).emit('new-message', message);
      if (isHumanThread) {
        commsPolicy.emitVisitorAuthorized(
          io,
          access.conversation,
          'admin-notification',
          {
            type: 'new-message',
            importance: 'high',
            priority: 'important',
            sound: true,
            conversationId,
            message,
            timestamp: new Date()
          },
          { includeStatsUpdate: true, source: 'visitor_message' }
        );
      }
    }
    if (isHumanThread && !duplicate) {
      try {
        const pushService = require('../services/pushService');
        const fallbackStore = require('../services/chatFallbackStore');
        const preview = fallbackStore.getPrivacySafePreview
          ? fallbackStore.getPrivacySafePreview(access.conversation, message)
          : (message.content || 'New visitor message');
        pushService.sendPushToUsers({
          io,
          category: 'visitor_message',
          title: access.conversation?.visitorName ? `Visitor: ${access.conversation.visitorName}` : 'New Visitor Message',
          body: preview,
          url: `/pages/admin/messages?cid=${encodeURIComponent(conversationId)}`,
          area: 'visitor',
          visitorCid: conversationId
        }).catch(() => {});
      } catch (_) {}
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
      guestToken,
      after: req.query.after || ''
    });
    if (!result.ok) {
      return res.status(result.status || 401).json({ success: false, message: result.error });
    }
    res.status(200).json({ success: true, messages: result.messages });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
});

router.get('/brand-assets/:filename', (req, res) => {
  const brandAssetService = require('../services/brandAssetService');
  return brandAssetService.handlePublicBrandAssetRequest(req, res);
});

module.exports = router;
