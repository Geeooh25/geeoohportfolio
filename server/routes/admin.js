const express = require('express');
const router = express.Router();
const crypto = require('crypto');
const { requireRole } = require('../middleware/auth');
const adminAuthService = require('../services/adminAuthService');
const hashPasswordScrypt =
  typeof adminAuthService.hashPasswordScrypt === 'function'
    ? adminAuthService.hashPasswordScrypt
    : (password) => {
        const salt = crypto.randomBytes(16).toString('hex');
        const derived = crypto.scryptSync(String(password), salt, 64).toString('hex');
        return `scrypt:${salt}:${derived}`;
      };
const cmsStore = require('../services/cmsStoreService');
const adminAiService = require('../services/adminAiService');
const { getFullKnowledgeOverview, saveAdminKnowledge } = require('../services/personalKnowledge');
const {
  getGitHubSnapshot,
  syncGitHubRepositories,
  updateRepoAdminOverride
} = require('../services/githubService');
const { getConfig, updateConfig, getUsageSummary } = require('../services/runtimeConfigService');

function isMongoReady() {
  try {
    const mongoose = require('mongoose');
    return Boolean(mongoose.connection && mongoose.connection.readyState === 1);
  } catch (_) {
    return false;
  }
}

const chatFallbackStore = require('../services/chatFallbackStore');

async function getMergedAdminCollection(jsonItems, modelPath, normalizer, keyFn) {
  if (!isMongoReady()) return jsonItems;
  try {
    const Model = require(modelPath);
    if (!Model || typeof Model.find !== 'function') return jsonItems;
    const mongoDocs = await Model.find({}).lean();
    if (!Array.isArray(mongoDocs) || mongoDocs.length === 0) return jsonItems;
    const merged = new Map();
    mongoDocs.forEach((raw, idx) => {
      const norm = normalizer(raw, idx);
      if (norm) merged.set(keyFn(norm), norm);
    });
    for (const item of jsonItems) merged.set(keyFn(item), item);
    return Array.from(merged.values());
  } catch (_) {
    return jsonItems;
  }
}

// ===== ADMIN DASHBOARD STATS & ACTIVITY =====
router.get('/stats', requireRole('admin', 'editor', 'viewer'), async (_req, res) => {
  try {
    let projects = cmsStore.listProjects({ includeDrafts: true });
    let blogStats = cmsStore.getBlogStats();
    const subscribers = cmsStore.listSubscribers({});
    let skills = cmsStore.listSkills({ includeHidden: true });
    let experiences = cmsStore.listExperiences({ includeHidden: true });
    let testimonials = cmsStore.listTestimonials({ includeHidden: true });
    const themes = cmsStore.listThemes({ includeInactive: true });

    let visibleConversations = 0;
    let unreadMessages = 0;
    let mongoReadOk = false;

    if (isMongoReady()) {
      const [mProjects, mBlogs, mSkills, mExperiences, mTestimonials] = await Promise.all([
        getMergedAdminCollection(projects, '../models/Project', cmsStore.normalizeStoredProject, (p) => String(p.slug || p._id)),
        getMergedAdminCollection(cmsStore.listBlogs({ includeDrafts: true, page: 1, limit: 500 }).blogs || [], '../models/Blog', cmsStore.normalizeStoredBlog, (b) => String(b.slug || b._id)),
        getMergedAdminCollection(skills, '../models/Skill', cmsStore.normalizeStoredSkill, (s) => String(s.name || s._id).toLowerCase()),
        getMergedAdminCollection(experiences, '../models/Experience', cmsStore.normalizeStoredExperience, (e) => `${String(e.type || 'work').toLowerCase()}::${String(e.title || '').toLowerCase()}::${String(e.organization || '').toLowerCase()}`),
        getMergedAdminCollection(testimonials, '../models/Testimonial', cmsStore.normalizeStoredTestimonial, (t) => `${String(t.name || '').toLowerCase()}::${String(t.company || t._id || '').toLowerCase()}`)
      ]);
      projects = mProjects;
      skills = mSkills;
      experiences = mExperiences;
      testimonials = mTestimonials;
      blogStats = {
        total: mBlogs.length,
        published: mBlogs.filter(cmsStore.isBlogPublished).length,
        totalLikes: mBlogs.reduce((sum, b) => sum + Number(b.likes || 0), 0),
        totalViews: mBlogs.reduce((sum, b) => sum + Number(b.views || 0), 0)
      };

      try {
        const Conversation = require('../models/Conversation');
        const Message = require('../models/Message');
        const convs = await Conversation.find({
          $or: [
            { 'metadata.isContactForm': true },
            { 'metadata.hasHumanHandover': true },
            { status: { $in: ['waiting', 'human_active', 'resolved', 'closed'] } }
          ]
        })
          .select('unreadCount')
          .lean();
        visibleConversations = convs.length;
        unreadMessages = convs.reduce((sum, c) => sum + Number(c.unreadCount || 0), 0);
        if (!visibleConversations) {
          unreadMessages = await Message.countDocuments({ read: false, senderType: 'visitor' });
        }
        mongoReadOk = true;
      } catch (_) {}
    }

    if (!mongoReadOk) {
      const fb = chatFallbackStore.getDashboardConversationCounts();
      visibleConversations = fb.visibleConversations;
      unreadMessages = fb.unreadMessages;
    }

    res.json({
      success: true,
      stats: {
        projects: projects.length,
        publishedProjects: projects.filter((p) => p.status === 'published').length,
        incompleteProjects: projects.filter((p) => (p.missingFields || []).length > 0).length,
        blogs: blogStats.total,
        publishedBlogs: blogStats.published,
        blogLikes: blogStats.totalLikes,
        blogViews: blogStats.totalViews,
        skills: skills.length,
        experiences: experiences.length,
        testimonials: testimonials.length,
        themes: themes.length,
        subscribers: subscribers.filter((s) => s.status === 'active').length,
        totalSubscribers: subscribers.length,
        unreadMessages,
        conversations: visibleConversations
      }
    });
  } catch (err) {
    res.status(200).json({
      success: true,
      warning: err?.message || 'Partial stats fallback',
      stats: {
        projects: 0,
        publishedProjects: 0,
        incompleteProjects: 0,
        blogs: 0,
        publishedBlogs: 0,
        blogLikes: 0,
        blogViews: 0,
        skills: 0,
        experiences: 0,
        testimonials: 0,
        themes: 0,
        subscribers: 0,
        totalSubscribers: 0,
        unreadMessages: 0,
        conversations: 0
      }
    });
  }
});

router.get('/activity', requireRole('admin', 'editor', 'viewer'), (req, res) => {
  const logs = cmsStore.listActivityLogs(Number(req.query.limit || 50));
  res.json({ success: true, activity: logs });
});

// ===== KNOWLEDGE & GITHUB INTEL =====
router.get('/knowledge', requireRole('admin', 'editor', 'viewer'), (_req, res) => {
  res.json({ success: true, ...getFullKnowledgeOverview() });
});

router.put('/knowledge', requireRole('admin', 'editor'), (req, res) => {
  const saved = saveAdminKnowledge(req.body || {});
  res.json({ success: true, adminKnowledge: saved });
});

router.get('/github', requireRole('admin', 'editor', 'viewer'), (_req, res) => {
  res.json({ success: true, snapshot: getGitHubSnapshot() });
});

router.get('/github/repos', requireRole('admin', 'editor', 'viewer'), (_req, res) => {
  const snapshot = getGitHubSnapshot();
  res.json({ success: true, repos: snapshot.repos || [], snapshot });
});

router.post('/github/sync', requireRole('admin', 'editor'), async (_req, res) => {
  const snapshot = await syncGitHubRepositories({ force: true });
  res.json({ success: snapshot.syncStatus !== 'error', snapshot });
});

router.patch('/github/repos/:name', requireRole('admin', 'editor'), (req, res) => {
  const updated = updateRepoAdminOverride(req.params.name, req.body || {});
  if (!updated) {
    return res.status(404).json({ success: false, message: 'Repository not found in snapshot' });
  }
  res.json({ success: true, repo: updated });
});

router.post('/projects/import-github', requireRole('admin', 'editor'), (req, res) => {
  const repoName = String(req.body?.repoName || '').trim();
  const snap = getGitHubSnapshot();
  const repo = (snap.repos || []).find((r) => r.name === repoName);
  if (!repo) {
    return res.status(404).json({ success: false, message: 'GitHub repository not found in snapshot.' });
  }
  try {
    const techs = Array.from(
      new Set([repo.primaryLanguage, ...(repo.frameworks || []), ...(repo.topics || [])].filter((x) => x && x !== 'Unknown'))
    );
    const created = cmsStore.createProject(
      {
        title: repo.name.replace(/[-_]+/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase()),
        slug: repo.name,
        category: techs.some((t) => /node|express|mongo|sql|postgres/i.test(t)) ? 'fullstack' : 'frontend',
        description: repo.customDescription || repo.description || '',
        technologies: techs,
        links: { github: repo.htmlUrl, live: repo.homepage || '' },
        stats: { stars: repo.stars || 0, forks: repo.forks || 0, views: 0 },
        repoName: repo.name,
        status: 'draft'
      },
      req.user
    );
    res.status(201).json({ success: true, project: created });
  } catch (err) {
    res.status(400).json({ success: false, message: err?.message || 'Could not import repository.' });
  }
});

// ===== SKILLS CRUD =====
router.get('/skills', requireRole('admin', 'editor', 'viewer'), async (_req, res) => {
  const skills = await getMergedAdminCollection(
    cmsStore.listSkills({ includeHidden: true }),
    '../models/Skill',
    cmsStore.normalizeStoredSkill,
    (s) => String(s.name || s._id).toLowerCase()
  );
  skills.sort((a, b) => (a.order ?? 999) - (b.order ?? 999) || b.level - a.level);
  res.json({ success: true, skills });
});

router.post('/skills', requireRole('admin', 'editor'), (req, res) => {
  try {
    res.status(201).json({ success: true, skill: cmsStore.createSkill(req.body || {}, req.user) });
  } catch (err) {
    res.status(400).json({ success: false, message: err?.message });
  }
});

router.put('/skills/:id', requireRole('admin', 'editor'), (req, res) => {
  const skill = cmsStore.updateSkill(req.params.id, req.body || {}, req.user);
  if (!skill) return res.status(404).json({ success: false, message: 'Skill not found.' });
  res.json({ success: true, skill });
});

router.delete('/skills/:id', requireRole('admin'), async (req, res) => {
  const removed = cmsStore.deleteSkill(req.params.id, req.user);
  if (isMongoReady() && removed) {
    try {
      const Skill = require('../models/Skill');
      if (Skill) await Skill.deleteMany({ $or: [{ _id: req.params.id }, ...(removed.name ? [{ name: removed.name }] : [])] }).catch(() => {});
    } catch (_) {}
  }
  if (!removed) return res.status(404).json({ success: false, message: 'Skill not found.' });
  res.json({ success: true, removed });
});

// ===== EXPERIENCES CRUD =====
router.get('/experiences', requireRole('admin', 'editor', 'viewer'), async (_req, res) => {
  const experiences = await getMergedAdminCollection(
    cmsStore.listExperiences({ includeHidden: true }),
    '../models/Experience',
    cmsStore.normalizeStoredExperience,
    (e) => `${String(e.type || 'work').toLowerCase()}::${String(e.title || '').toLowerCase()}::${String(e.organization || '').toLowerCase()}`
  );
  experiences.sort(
    (a, b) => (a.order ?? 999) - (b.order ?? 999) || new Date(b.startDate || 0).getTime() - new Date(a.startDate || 0).getTime()
  );
  res.json({ success: true, experiences });
});

router.post('/experiences', requireRole('admin', 'editor'), (req, res) => {
  try {
    res.status(201).json({ success: true, experience: cmsStore.createExperience(req.body || {}, req.user) });
  } catch (err) {
    res.status(400).json({ success: false, message: err?.message });
  }
});

router.put('/experiences/:id', requireRole('admin', 'editor'), (req, res) => {
  const experience = cmsStore.updateExperience(req.params.id, req.body || {}, req.user);
  if (!experience) return res.status(404).json({ success: false, message: 'Experience entry not found.' });
  res.json({ success: true, experience });
});

router.delete('/experiences/:id', requireRole('admin'), async (req, res) => {
  const removed = cmsStore.deleteExperience(req.params.id, req.user);
  if (isMongoReady() && removed) {
    try {
      const Experience = require('../models/Experience');
      if (Experience) await Experience.deleteMany({ title: removed.title, organization: removed.organization }).catch(() => {});
    } catch (_) {}
  }
  if (!removed) return res.status(404).json({ success: false, message: 'Experience entry not found.' });
  res.json({ success: true, removed });
});

// ===== TESTIMONIALS CRUD =====
router.get('/testimonials', requireRole('admin', 'editor', 'viewer'), async (_req, res) => {
  const testimonials = await getMergedAdminCollection(
    cmsStore.listTestimonials({ includeHidden: true }),
    '../models/Testimonial',
    cmsStore.normalizeStoredTestimonial,
    (t) => `${String(t.name || '').toLowerCase()}::${String(t.company || t._id || '').toLowerCase()}`
  );
  testimonials.sort(
    (a, b) => (a.order ?? 999) - (b.order ?? 999) || new Date(b.createdAt || 0).getTime() - new Date(a.createdAt || 0).getTime()
  );
  res.json({ success: true, testimonials });
});

router.post('/testimonials', requireRole('admin', 'editor'), (req, res) => {
  try {
    res.status(201).json({ success: true, testimonial: cmsStore.createTestimonial(req.body || {}, req.user) });
  } catch (err) {
    res.status(400).json({ success: false, message: err?.message });
  }
});

router.put('/testimonials/:id', requireRole('admin', 'editor'), (req, res) => {
  const testimonial = cmsStore.updateTestimonial(req.params.id, req.body || {}, req.user);
  if (!testimonial) return res.status(404).json({ success: false, message: 'Testimonial not found.' });
  res.json({ success: true, testimonial });
});

router.delete('/testimonials/:id', requireRole('admin'), async (req, res) => {
  const removed = cmsStore.deleteTestimonial(req.params.id, req.user);
  if (isMongoReady() && removed) {
    try {
      const Testimonial = require('../models/Testimonial');
      if (Testimonial) await Testimonial.deleteMany({ name: removed.name, quote: removed.quote }).catch(() => {});
    } catch (_) {}
  }
  if (!removed) return res.status(404).json({ success: false, message: 'Testimonial not found.' });
  res.json({ success: true, removed });
});

// ===== SETTINGS & THEME STUDIO =====
router.get('/settings', requireRole('admin', 'editor', 'viewer'), (_req, res) => {
  res.json({ success: true, settings: cmsStore.getSettings({ isAdmin: true }) });
});

router.put('/settings', requireRole('admin'), (req, res) => {
  const settings = cmsStore.updateSettings(req.body || {}, req.user);
  res.json({ success: true, settings });
});

router.post('/settings/reset', requireRole('admin'), (req, res) => {
  try {
    const section = String(req.body?.section || 'all');
    const settings = cmsStore.resetSettings(section, req.user);
    res.json({ success: true, settings, section });
  } catch (err) {
    res.status(400).json({ success: false, message: err?.message || 'Could not reset settings.' });
  }
});

router.get('/themes', requireRole('admin', 'editor', 'viewer'), (_req, res) => {
  const settings = cmsStore.getSettings({ isAdmin: true });
  res.json({
    success: true,
    defaultAccent: settings.accentColor || 'orange',
    defaultThemeMode: settings.defaultTheme || 'dark',
    themes: cmsStore.listThemes({ includeInactive: true })
  });
});

router.post('/themes', requireRole('admin'), (req, res) => {
  try {
    const theme = cmsStore.createTheme(req.body || {}, req.user);
    res.status(201).json({ success: true, theme });
  } catch (err) {
    res.status(400).json({ success: false, message: err?.message || 'Could not create theme.' });
  }
});

router.put('/themes/:id', requireRole('admin'), (req, res) => {
  try {
    const theme = cmsStore.updateTheme(req.params.id, req.body || {}, req.user);
    if (!theme) return res.status(404).json({ success: false, message: 'Theme not found.' });
    res.json({ success: true, theme });
  } catch (err) {
    res.status(400).json({ success: false, message: err?.message || 'Could not update theme.' });
  }
});

router.patch('/themes/:id/activate', requireRole('admin'), (req, res) => {
  const result = cmsStore.activateTheme(req.params.id, req.body || {}, req.user);
  if (!result) return res.status(404).json({ success: false, message: 'Theme not found.' });
  res.json({ success: true, ...result });
});

router.post('/themes/reset', requireRole('admin'), (req, res) => {
  try {
    const result = cmsStore.resetThemeToDefault('all', req.user);
    res.json({ success: true, ...result });
  } catch (err) {
    res.status(400).json({ success: false, message: err?.message || 'Could not reset themes.' });
  }
});

router.post('/themes/:id/reset', requireRole('admin'), (req, res) => {
  try {
    const result = cmsStore.resetThemeToDefault(req.params.id, req.user);
    if (!result) return res.status(404).json({ success: false, message: 'Theme preset not found.' });
    res.json({ success: true, ...result });
  } catch (err) {
    res.status(400).json({ success: false, message: err?.message || 'Could not reset theme preset.' });
  }
});

router.delete('/themes/:id', requireRole('admin'), (req, res) => {
  try {
    const removed = cmsStore.deleteTheme(req.params.id, req.user);
    if (!removed) return res.status(404).json({ success: false, message: 'Theme not found.' });
    res.json({ success: true, removed });
  } catch (err) {
    res.status(400).json({ success: false, message: err?.message || 'Could not delete theme.' });
  }
});

// ===== MEDIA LIBRARY =====
router.get('/media', requireRole('admin', 'editor', 'viewer'), (_req, res) => {
  res.json({ success: true, ...cmsStore.listMediaAssets() });
});

router.delete('/media/:id', requireRole('admin'), (req, res) => {
  const removed = cmsStore.deleteMediaAsset(req.params.id, req.user);
  if (!removed) return res.status(404).json({ success: false, message: 'Media asset not found.' });
  res.json({ success: true, removed });
});

// ===== NEWSLETTER ADMIN =====
router.get('/newsletter', requireRole('admin', 'editor', 'viewer'), (req, res) => {
  const { status, search } = req.query || {};
  const subscribers = cmsStore.listSubscribers({
    status: typeof status === 'string' ? status : undefined,
    search: typeof search === 'string' ? search : undefined
  });
  res.json({
    success: true,
    subscribers,
    summary: {
      total: subscribers.length,
      active: subscribers.filter((s) => s.status === 'active').length,
      unsubscribed: subscribers.filter((s) => s.status === 'unsubscribed').length
    }
  });
});

router.get('/newsletter/export', requireRole('admin', 'editor'), (req, res) => {
  const format = req.query.format === 'json' ? 'json' : 'csv';
  const subscribers = cmsStore.listSubscribers({
    status: typeof req.query.status === 'string' ? req.query.status : undefined
  });
  if (format === 'json') {
    res.setHeader('Content-Disposition', 'attachment; filename="newsletter-subscribers.json"');
    return res.json(subscribers);
  }
  const csvEsc = (v) => `"${String(v || '').replace(/"/g, '""')}"`;
  const csv = [
    ['Email', 'Name', 'Status', 'Source', 'SubscribedAt'].join(','),
    ...subscribers.map((s) => [csvEsc(s.email), csvEsc(s.name), csvEsc(s.status), csvEsc(s.source), csvEsc(s.createdAt)].join(','))
  ].join('\n');
  res.setHeader('Content-Type', 'text/csv; charset=utf-8');
  res.setHeader('Content-Disposition', 'attachment; filename="newsletter-subscribers.csv"');
  return res.send(csv);
});

router.patch('/newsletter/:id', requireRole('admin', 'editor'), (req, res) => {
  const sub = cmsStore.updateSubscriberStatus(req.params.id, req.body?.status, req.user);
  if (!sub) return res.status(404).json({ success: false, message: 'Subscriber not found or invalid status.' });
  res.json({ success: true, subscriber: sub });
});

router.delete('/newsletter/:id', requireRole('admin'), (req, res) => {
  const removed = cmsStore.deleteSubscriber(req.params.id, req.user);
  if (!removed) return res.status(404).json({ success: false, message: 'Subscriber not found.' });
  res.json({ success: true, removed });
});

// ===== RBAC USERS =====
router.get('/users', requireRole('admin'), (_req, res) => {
  res.json({ success: true, users: cmsStore.listUsers() });
});

router.post('/users', requireRole('admin'), (req, res) => {
  const { email, name, role, password, active } = req.body || {};
  if (!password || String(password).length < 8) {
    return res.status(400).json({ success: false, message: 'Password must be at least 8 characters.' });
  }
  try {
    const user = cmsStore.upsertUser(
      { email, name, role, passwordHash: hashPasswordScrypt(password), active },
      req.user
    );
    res.status(201).json({ success: true, user });
  } catch (err) {
    res.status(400).json({ success: false, message: err?.message });
  }
});

router.put('/users/:id', requireRole('admin'), (req, res) => {
  const users = cmsStore.listUsers();
  const target = users.find((u) => u._id === req.params.id);
  if (!target) return res.status(404).json({ success: false, message: 'User not found.' });
  const { name, role, password, active } = req.body || {};
  try {
    const user = cmsStore.upsertUser(
      {
        email: target.email,
        name,
        role: role || target.role,
        passwordHash: password && String(password).length >= 8 ? hashPasswordScrypt(password) : undefined,
        active: active !== undefined ? active : target.active
      },
      req.user
    );
    res.json({ success: true, user });
  } catch (err) {
    res.status(400).json({ success: false, message: err?.message });
  }
});

router.delete('/users/:id', requireRole('admin'), (req, res) => {
  const removed = cmsStore.deleteUser(req.params.id, req.user);
  if (!removed) return res.status(404).json({ success: false, message: 'User not found.' });
  res.json({ success: true, removed });
});

// ===== ADMIN AI COPILOT ROUTES =====
router.get('/ai/state', requireRole('admin', 'editor'), (_req, res) => {
  try {
    res.json({ success: true, ...adminAiService.getAdminAiState() });
  } catch (err) {
    console.warn('[admin routes] /ai/state fallback:', err?.message);
    res.status(200).json({
      success: true,
      persistentInstructions: [],
      messages: [],
      pendingProposals: [],
      incompleteProjects: [],
      warning: err?.message || 'Admin AI state loaded with degraded defaults.'
    });
  }
});

router.post('/ai/chat', requireRole('admin', 'editor'), async (req, res) => {
  try {
    const out = await adminAiService.sendAdminAiMessage(
      {
        prompt: req.body?.prompt,
        focusProjectId: req.body?.focusProjectId,
        saveAsInstruction: Boolean(req.body?.saveAsInstruction),
        instructionTitle: req.body?.instructionTitle
      },
      req.user
    );
    res.json({ success: true, ...out });
  } catch (err) {
    res.status(400).json({ success: false, message: err?.message || 'Admin AI request failed.' });
  }
});

router.delete('/ai/history', requireRole('admin', 'editor'), (req, res) => {
  try {
    res.json({ success: true, ...adminAiService.clearAdminChatHistory(req.user) });
  } catch (err) {
    res.status(400).json({ success: false, message: err?.message || 'Could not clear history.' });
  }
});

router.post('/ai/instructions', requireRole('admin', 'editor'), (req, res) => {
  try {
    const instruction = adminAiService.addPersistentInstruction(req.body || {}, req.user);
    res.status(201).json({ success: true, instruction });
  } catch (err) {
    res.status(400).json({ success: false, message: err?.message });
  }
});

router.put('/ai/instructions/:id', requireRole('admin', 'editor'), (req, res) => {
  try {
    const instruction = adminAiService.updatePersistentInstruction(req.params.id, req.body || {}, req.user);
    if (!instruction) return res.status(404).json({ success: false, message: 'Instruction not found.' });
    res.json({ success: true, instruction });
  } catch (err) {
    res.status(400).json({ success: false, message: err?.message || 'Could not update instruction.' });
  }
});

router.delete('/ai/instructions/:id', requireRole('admin', 'editor'), (req, res) => {
  try {
    const removed = adminAiService.deletePersistentInstruction(req.params.id, req.user);
    if (!removed) return res.status(404).json({ success: false, message: 'Instruction not found.' });
    res.json({ success: true, removed });
  } catch (err) {
    res.status(400).json({ success: false, message: err?.message || 'Could not delete instruction.' });
  }
});

router.post('/ai/proposals/:id/approve', requireRole('admin', 'editor'), (req, res) => {
  try {
    const result = adminAiService.approveProposal(req.params.id, req.user);
    if (!result.ok) return res.status(result.status || 400).json({ success: false, message: result.message });
    res.json({ success: true, proposal: result.proposal, result: result.result });
  } catch (err) {
    res.status(400).json({ success: false, message: err?.message || 'Could not approve proposal.' });
  }
});

router.post('/ai/proposals/:id/reject', requireRole('admin', 'editor'), (req, res) => {
  try {
    const result = adminAiService.rejectProposal(req.params.id, req.user);
    if (!result.ok) return res.status(result.status || 400).json({ success: false, message: result.message });
    res.json({ success: true, proposal: result.proposal });
  } catch (err) {
    res.status(400).json({ success: false, message: err?.message || 'Could not reject proposal.' });
  }
});

// ===== AI CONFIG, HEALTH, USAGE, MAINTENANCE, ANALYTICS =====
router.get('/ai-config', requireRole('admin', 'editor', 'viewer'), (_req, res) => {
  try {
    res.json({ success: true, config: getConfig() });
  } catch (err) {
    res.status(200).json({ success: true, config: {} });
  }
});

router.put('/ai-config', requireRole('admin'), (req, res) => {
  try {
    const config = updateConfig(req.body || {});
    res.json({ success: true, config });
  } catch (err) {
    res.status(400).json({ success: false, message: err?.message || 'Could not update AI config.' });
  }
});

router.get('/health', requireRole('admin', 'editor', 'viewer'), (_req, res) => {
  const gh = getGitHubSnapshot();
  res.json({
    success: true,
    integrations: {
      gemini: { configured: Boolean(process.env.GEMINI_API_KEY) },
      groq: { configured: Boolean(process.env.GROQ_API_KEY) },
      github: {
        username: gh.username,
        tokenConfigured: gh.hasToken,
        syncStatus: gh.syncStatus,
        lastSyncAt: gh.lastSyncAt,
        lastError: gh.lastError,
        repoCount: gh.repos.length
      },
      cloudinary: {
        configured: Boolean(
          process.env.CLOUDINARY_CLOUD_NAME &&
            process.env.CLOUDINARY_API_KEY &&
            process.env.CLOUDINARY_API_SECRET
        )
      },
      telegram: { configured: Boolean(process.env.TELEGRAM_BOT_TOKEN && process.env.TELEGRAM_OWNER_ID) },
      whatsapp: { configured: Boolean(process.env.WHATSAPP_CLOUD_TOKEN && process.env.WHATSAPP_PHONE_NUMBER_ID) },
      emailSmtp: { configured: Boolean(process.env.SMTP_USER && process.env.SMTP_PASS) }
    }
  });
});

router.get('/usage', requireRole('admin', 'editor', 'viewer'), (_req, res) => {
  res.json({
    success: true,
    usage: getUsageSummary(),
    config: getConfig()
  });
});

router.post('/maintenance/prune', requireRole('admin'), async (req, res) => {
  const cfg = getConfig();
  const days = Math.max(7, Math.min(365, parseInt(req.body?.retentionDays || cfg.retention?.retentionDays || 90, 10) || 90));
  const cutoffMs = Date.now() - days * 86400000;
  const cutoff = new Date(cutoffMs);
  let deletedCount = 0;
  if (isMongoReady()) {
    try {
      const Message = require('../models/Message');
      const result = await Message.deleteMany({ createdAt: { $lt: cutoff } });
      deletedCount = result?.deletedCount || 0;
    } catch (_) {}
  } else {
    deletedCount = chatFallbackStore.pruneMessagesOlderThan(cutoffMs);
  }
  updateConfig({ retention: { retentionDays: days } });
  res.json({
    success: true,
    retentionDays: days,
    deletedMessages: deletedCount
  });
});

router.get('/analytics', requireRole('admin', 'editor', 'viewer'), async (_req, res) => {
  const statusCounts = { ai_active: 0, waiting: 0, human_active: 0, resolved: 0, returned_to_ai: 0 };
  const consentCounts = { full_history: 0, selected_or_summary: 0, declined: 0 };
  const kThreshold = 3;

  if (!isMongoReady()) {
    return res.json({
      success: true,
      privacyNote: 'Aggregate metrics only. Private AI transcripts and personal identifiers are excluded; topic trends require >= 3 distinct visitors.',
      analytics: chatFallbackStore.getAnalyticsSummary()
    });
  }

  try {
    const Conversation = require('../models/Conversation');
    const HandoverRequest = require('../models/HandoverRequest');
    const Message = require('../models/Message');

    const [convs, handovers, contactMessages, visitorMessages] = await Promise.all([
      Conversation.find().select('conversationId guestId status consentMode metadata').lean(),
      HandoverRequest.find().select('conversationId status consentMode').lean(),
      Message.countDocuments({ source: 'contact' }),
      Message.find({ senderType: 'visitor' }).select('conversationId content').limit(2000).lean()
    ]);

    convs.forEach((c) => {
      if (statusCounts[c.status] !== undefined) statusCounts[c.status] += 1;
    });
    handovers.forEach((h) => {
      if (h.consentMode === 'full_history') consentCounts.full_history += 1;
      else if (h.consentMode === 'selected_or_summary' || h.consentMode === 'summary_plus_latest') consentCounts.selected_or_summary += 1;
      else if (h.consentMode === 'declined') consentCounts.declined += 1;
    });

    const convGuestMap = {};
    convs.forEach((c) => {
      convGuestMap[c.conversationId] = c.guestId || c.conversationId;
    });

    const topicRules = [
      { key: 'projects', label: 'Portfolio & Projects', rx: /\b(project|portfolio|built|demo|github|repo|code)\b/i },
      { key: 'hiring', label: 'Hiring & Collaboration', rx: /\b(hire|work with|freelance|contract|job|role|collaborat|quote|pricing)\b/i },
      { key: 'skills', label: 'Tech Stack & Skills', rx: /\b(skill|stack|react|node|mongo|sql|backend|frontend|api)\b/i },
      { key: 'about', label: 'About GEEOOH / Background', rx: /\b(who|geeooh|ganiyu|background|lagos|origin)\b/i },
      { key: 'handover', label: 'Direct Owner Request', rx: /\b(human|person|ganiyu|owner|call|email|whatsapp)\b/i }
    ];

    const topicBuckets = topicRules.map((t) => ({
      key: t.key,
      label: t.label,
      visitors: new Set(),
      count: 0
    }));

    visitorMessages.forEach((m) => {
      const txt = String(m.content || '');
      if (!txt) return;
      const vid = convGuestMap[m.conversationId] || m.conversationId;
      for (const bucket of topicBuckets) {
        const rule = topicRules.find((r) => r.key === bucket.key);
        if (rule && rule.rx.test(txt)) {
          bucket.count += 1;
          bucket.visitors.add(vid);
        }
      }
    });

    const topics = topicBuckets
      .filter((b) => b.visitors.size >= kThreshold)
      .map((b) => ({
        key: b.key,
        label: b.label,
        distinctVisitors: b.visitors.size,
        messageCount: b.count
      }));

    res.json({
      success: true,
      privacyNote: 'Aggregate metrics only. Private AI transcripts and personal identifiers are excluded; topic trends require >= 3 distinct visitors.',
      analytics: {
        totalSessions: convs.length,
        privateAiSessions: convs.filter((c) => c.status === 'ai_active' || c.status === 'returned_to_ai').length,
        handoverTotal: handovers.length,
        contactFormSubmissions: contactMessages,
        statusCounts,
        consentCounts,
        kThreshold,
        topics
      }
    });
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
});

module.exports = router;
