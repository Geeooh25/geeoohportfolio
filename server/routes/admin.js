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
const projectSyncService = require('../services/projectSyncService');
const cmsCollectionSyncService = require('../services/cmsCollectionSyncService');
const blogSyncService = require('../services/blogSyncService');
const adminAiService = require('../services/adminAiService');
const aiModelService = require('../services/aiModelService');
const { getFullKnowledgeOverview, saveAdminKnowledge } = require('../services/personalKnowledge');
const {
  getGitHubSnapshot,
  syncGitHubRepositories,
  updateRepoAdminOverride
} = require('../services/githubService');
const { getConfig, updateConfig, getUsageSummary } = require('../services/runtimeConfigService');
const emailService = require('../services/emailService');
const securityStore = require('../services/authSecurityStore');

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

const {
  setNoStoreHeaders,
  renderMaintenanceHtml,
  buildMaintenancePreviewSettings
} = require('../middleware/maintenance');
const { getPublicMaintenanceView } = require('../utils/maintenanceUtils');
const teamChatService = require('../services/teamChatService');
const commsNotificationService = require('../services/commsNotificationService');

// ===== ADMIN DASHBOARD STATS & ACTIVITY =====
router.get('/stats', requireRole('admin', 'editor', 'viewer'), async (req, res) => {
  setNoStoreHeaders(res);
  try {
    const [projects, blogStats, skills, experiences, testimonials] = await Promise.all([
      projectSyncService.listAdminProjects(),
      blogSyncService.getBlogStats(),
      cmsCollectionSyncService.listAdminSkills(),
      cmsCollectionSyncService.listAdminExperiences(),
      cmsCollectionSyncService.listAdminTestimonials()
    ]);
    const subscribers = cmsStore.listSubscribers({});
    const themes = cmsStore.listThemes({ includeInactive: true });

    let visibleConversations = 0;
    let unreadMessages = 0;

    if (isMongoReady()) {
      const Conversation = require('../models/Conversation');
      const Message = require('../models/Message');
      const commsPolicy = require('../services/commsPolicyService');
      const convs = await Conversation.find({
        $or: [
          { 'metadata.isContactForm': true },
          { 'metadata.hasHumanHandover': true },
          { status: { $in: ['waiting', 'human_active', 'resolved', 'closed'] } }
        ]
      })
        .select('conversationId assignedTo status metadata unreadCount')
        .lean();
      const visibleConvs = convs.filter((c) => commsPolicy.canAccessVisitorConversation(c, req.user));
      visibleConversations = visibleConvs.length;
      unreadMessages = visibleConvs.reduce((sum, c) => sum + Number(c.unreadCount || 0), 0);
      if (!visibleConversations && commsPolicy.isOwnerActor(req.user)) {
        unreadMessages = await Message.countDocuments({ read: false, senderType: 'visitor' });
      }
    } else {
      const fb = chatFallbackStore.getDashboardConversationCounts(req.user);
      visibleConversations = fb.visibleConversations;
      unreadMessages = fb.unreadMessages;
    }

    const teamUnread = teamChatService.getTotalUnreadForUser(req.user);
    const newNotifications = commsNotificationService.getNewNotificationCount(req.user);

    return res.json({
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
        teamUnread,
        newNotifications,
        totalCommsUnread: Number(unreadMessages || 0) + Number(teamUnread || 0) + Number(newNotifications || 0),
        conversations: visibleConversations
      }
    });
  } catch (err) {
    console.error('[admin/stats] Failed to load dashboard statistics:', err);
    return res.status(err?.status || 500).json({
      success: false,
      message: err?.message || 'Failed to load dashboard statistics.'
    });
  }
});

router.get('/activity', requireRole('admin', 'editor', 'viewer'), (req, res) => {
  setNoStoreHeaders(res);
  const logs = cmsStore.listActivityLogs(Number(req.query.limit || 50));
  res.json({ success: true, activity: logs });
});

// ===== KNOWLEDGE & GITHUB INTEL =====
router.get('/knowledge', requireRole('admin', 'editor', 'viewer'), (_req, res) => {
  res.json({ success: true, ...getFullKnowledgeOverview() });
});

const knowledgeService = require('../services/knowledgeService');
router.put('/knowledge', requireRole('admin'), (req, res) => {
  setNoStoreHeaders(res);
  const saved = saveAdminKnowledge(req.body || {});
  try { knowledgeService.invalidateKnowledgeCache(); } catch (_) {}
  cmsStore.recordActivity({
    actor: req.user,
    action: 'update',
    resourceType: 'ai_knowledge',
    summary: 'Updated Personal Knowledge Base'
  });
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

router.post('/projects/import-github', requireRole('admin', 'editor'), async (req, res) => {
  setNoStoreHeaders(res);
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
    const created = await projectSyncService.createProject(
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
    res.status(err?.status || 400).json({ success: false, message: err?.message || 'Could not import repository.' });
  }
});

// ===== SKILLS CRUD =====
router.get('/skills', requireRole('admin', 'editor', 'viewer'), async (_req, res) => {
  const skills = await cmsCollectionSyncService.listAdminSkills();
  res.json({ success: true, skills });
});

router.patch('/skills/reorder', requireRole('admin', 'editor'), async (req, res) => {
  try {
    const skills = await cmsCollectionSyncService.reorderSkills(req.body?.orderedIds || [], req.user);
    res.json({ success: true, skills });
  } catch (err) {
    res.status(err?.status || 400).json({ success: false, message: err?.message || 'Failed to reorder skills.' });
  }
});

router.post('/skills', requireRole('admin', 'editor'), async (req, res) => {
  try {
    const skill = await cmsCollectionSyncService.createSkill(req.body || {}, req.user);
    res.status(201).json({ success: true, skill });
  } catch (err) {
    res.status(err?.status || 400).json({ success: false, message: err?.message });
  }
});

router.put('/skills/:id', requireRole('admin', 'editor'), async (req, res) => {
  try {
    const skill = await cmsCollectionSyncService.updateSkill(req.params.id, req.body || {}, req.user);
    if (!skill) return res.status(404).json({ success: false, message: 'Skill not found.' });
    res.json({ success: true, skill });
  } catch (err) {
    res.status(err?.status || 400).json({ success: false, message: err?.message });
  }
});

router.delete('/skills/:id', requireRole('admin'), async (req, res) => {
  try {
    const removed = await cmsCollectionSyncService.deleteSkill(req.params.id, req.user);
    if (!removed) return res.status(404).json({ success: false, message: 'Skill not found.' });
    res.json({ success: true, removed });
  } catch (err) {
    res.status(err?.status || 500).json({ success: false, message: err?.message || 'Failed to delete skill.' });
  }
});

// ===== EXPERIENCES CRUD =====
router.get('/experiences', requireRole('admin', 'editor', 'viewer'), async (_req, res) => {
  const experiences = await cmsCollectionSyncService.listAdminExperiences();
  res.json({ success: true, experiences });
});

router.patch('/experiences/reorder', requireRole('admin', 'editor'), async (req, res) => {
  try {
    const experiences = await cmsCollectionSyncService.reorderExperiences(req.body?.orderedIds || [], req.user);
    res.json({ success: true, experiences });
  } catch (err) {
    res.status(err?.status || 400).json({ success: false, message: err?.message || 'Failed to reorder experiences.' });
  }
});

router.post('/experiences', requireRole('admin', 'editor'), async (req, res) => {
  try {
    const experience = await cmsCollectionSyncService.createExperience(req.body || {}, req.user);
    res.status(201).json({ success: true, experience });
  } catch (err) {
    res.status(err?.status || 400).json({ success: false, message: err?.message });
  }
});

router.put('/experiences/:id', requireRole('admin', 'editor'), async (req, res) => {
  try {
    const experience = await cmsCollectionSyncService.updateExperience(req.params.id, req.body || {}, req.user);
    if (!experience) return res.status(404).json({ success: false, message: 'Experience entry not found.' });
    res.json({ success: true, experience });
  } catch (err) {
    res.status(err?.status || 400).json({ success: false, message: err?.message });
  }
});

router.delete('/experiences/:id', requireRole('admin'), async (req, res) => {
  try {
    const removed = await cmsCollectionSyncService.deleteExperience(req.params.id, req.user);
    if (!removed) return res.status(404).json({ success: false, message: 'Experience entry not found.' });
    res.json({ success: true, removed });
  } catch (err) {
    res.status(err?.status || 500).json({ success: false, message: err?.message || 'Failed to delete experience.' });
  }
});

// ===== TESTIMONIALS CRUD =====
router.get('/testimonials', requireRole('admin', 'editor', 'viewer'), async (_req, res) => {
  const testimonials = await cmsCollectionSyncService.listAdminTestimonials();
  res.json({ success: true, testimonials });
});

router.patch('/testimonials/reorder', requireRole('admin', 'editor'), async (req, res) => {
  try {
    const testimonials = await cmsCollectionSyncService.reorderTestimonials(req.body?.orderedIds || [], req.user);
    res.json({ success: true, testimonials });
  } catch (err) {
    res.status(err?.status || 400).json({ success: false, message: err?.message || 'Failed to reorder testimonials.' });
  }
});

router.post('/testimonials', requireRole('admin', 'editor'), async (req, res) => {
  try {
    const testimonial = await cmsCollectionSyncService.createTestimonial(req.body || {}, req.user);
    res.status(201).json({ success: true, testimonial });
  } catch (err) {
    res.status(err?.status || 400).json({ success: false, message: err?.message });
  }
});

router.put('/testimonials/:id', requireRole('admin', 'editor'), async (req, res) => {
  try {
    const testimonial = await cmsCollectionSyncService.updateTestimonial(req.params.id, req.body || {}, req.user);
    if (!testimonial) return res.status(404).json({ success: false, message: 'Testimonial not found.' });
    res.json({ success: true, testimonial });
  } catch (err) {
    res.status(err?.status || 400).json({ success: false, message: err?.message });
  }
});

router.delete('/testimonials/:id', requireRole('admin'), async (req, res) => {
  try {
    const removed = await cmsCollectionSyncService.deleteTestimonial(req.params.id, req.user);
    if (!removed) return res.status(404).json({ success: false, message: 'Testimonial not found.' });
    res.json({ success: true, removed });
  } catch (err) {
    res.status(err?.status || 500).json({ success: false, message: err?.message || 'Failed to delete testimonial.' });
  }
});

// ===== SETTINGS & THEME STUDIO =====
router.get('/settings', requireRole('admin', 'editor', 'viewer'), (_req, res) => {
  setNoStoreHeaders(res);
  const maintenanceSchedulerService = require('../services/maintenanceSchedulerService');
  maintenanceSchedulerService.evaluateAndApplyMaintenanceExpiry({ source: 'admin_settings_get' });
  res.json({ success: true, settings: cmsStore.getSettings({ isAdmin: true }) });
});

router.put('/settings', requireRole('admin'), (req, res) => {
  setNoStoreHeaders(res);
  try {
    const commsPolicy = require('../services/commsPolicyService');
    const isOwner = commsPolicy.isOwnerActor(req.user);
    if (
      req.body &&
      (Object.prototype.hasOwnProperty.call(req.body, 'teamCommunication') ||
        Object.prototype.hasOwnProperty.call(req.body, 'visitorAccessPolicy')) &&
      !isOwner
    ) {
      return res.status(403).json({
        success: false,
        message: 'Only the primary Portfolio Owner can modify workspace communication permissions.'
      });
    }
    const maintenanceSchedulerService = require('../services/maintenanceSchedulerService');
    const prevSettings = cmsStore.getSettings({ isAdmin: true });
    const prevShared = Boolean(prevSettings?.teamCommunication?.sharedTeamCommunicationEnabled);
    const settings = cmsStore.updateSettings(req.body || {}, req.user);
    const nextShared = Boolean(settings?.teamCommunication?.sharedTeamCommunicationEnabled);
    maintenanceSchedulerService.rescheduleMaintenanceAutoReopen({ source: 'admin_settings_put' });
    try { require('../services/brandAssetService').prewarmBrandAssets(); } catch (_) {}

    const policyTouched =
      req.body &&
      (Object.prototype.hasOwnProperty.call(req.body, 'teamCommunication') ||
        Object.prototype.hasOwnProperty.call(req.body, 'visitorAccessPolicy'));
    if (prevShared !== nextShared || policyTouched) {
      const io = req.app?.get?.('io');
      if (io) {
        io.to('admin-room').emit('comms:config-updated', {
          sharedTeamCommunicationEnabled: nextShared,
          visitorAccessPolicy: settings?.visitorAccessPolicy,
          teamPermissions: settings?.teamCommunication
        });
      }
      if (prevShared !== nextShared) {
        try {
          require('../services/commsNotificationService').createNotification({
            category: 'admin_event',
            severity: 'info',
            title: `Shared Team Communication ${nextShared ? 'Enabled' : 'Disabled'}`,
            message: `${req.user?.name || req.user?.email || 'Workspace Owner'} ${nextShared ? 'enabled' : 'disabled'} Shared Team Channels and Team Announcements.`,
            sourceModule: 'settings',
            actorEmail: req.user?.email || ''
          });
        } catch (_) {}
      }
    }

    const outcome = settings.__maintenanceOutcome || {};
    res.json({
      success: true,
      settings,
      ...(outcome.immediateAutoReopen
        ? {
            autoReopenedImmediately: true,
            maintenanceNotice: 'Scheduled return time has already passed with automatic reopening enabled, so Maintenance Mode was reopened automatically by System Scheduler.'
          }
        : {})
    });
  } catch (err) {
    res.status(err?.status || 400).json({
      success: false,
      message: err?.message || 'Could not update settings.',
      ...(err?.code ? { code: err.code } : {}),
      ...(err?.latestSettings ? { latestSettings: err.latestSettings } : {})
    });
  }
});

router.post('/maintenance/preview', requireRole('admin', 'editor', 'viewer'), (req, res) => {
  setNoStoreHeaders(res);
  try {
    const draftSettings = buildMaintenancePreviewSettings(req.body || {});
    const html = renderMaintenanceHtml(draftSettings, {
      previewMode: true,
      siteOrigin: adminAuthService.getTrustedSiteOrigin(req)
    });
    const meta = getPublicMaintenanceView(draftSettings);
    res.json({ success: true, html, meta });
  } catch (err) {
    res.status(err?.status || 400).json({ success: false, message: err?.message || 'Could not render maintenance preview.' });
  }
});

router.post('/settings/reset', requireRole('admin'), (req, res) => {
  setNoStoreHeaders(res);
  try {
    const maintenanceSchedulerService = require('../services/maintenanceSchedulerService');
    const section = String(req.body?.section || 'all');
    if (
      (section === 'teamCommunication' || section === 'visitorAccessPolicy' || section === 'all') &&
      (!req.user?.isOwner || req.user?.isTemporary)
    ) {
      return res.status(403).json({
        success: false,
        message: 'Only the primary Portfolio Owner can reset workspace communication permissions.'
      });
    }
    const settings = cmsStore.resetSettings(section, req.user);
    maintenanceSchedulerService.rescheduleMaintenanceAutoReopen({ source: 'admin_settings_reset' });
    try { require('../services/brandAssetService').prewarmBrandAssets(); } catch (_) {}
    res.json({ success: true, settings, section });
  } catch (err) {
    res.status(400).json({ success: false, message: err?.message || 'Could not reset settings.' });
  }
});

router.get('/themes', requireRole('admin', 'editor', 'viewer'), (_req, res) => {
  setNoStoreHeaders(res);
  const settings = cmsStore.getSettings({ isAdmin: true });
  res.json({
    success: true,
    defaultAccent: cmsStore.getEffectiveDefaultAccent() || settings.accentColor || '',
    defaultThemeMode: settings.defaultTheme || 'dark',
    themes: cmsStore.listThemes({ includeInactive: true })
  });
});

router.post('/themes', requireRole('admin'), (req, res) => {
  try {
    const theme = cmsStore.createTheme(req.body || {}, req.user);
    try { require('../services/brandAssetService').prewarmBrandAssets(); } catch (_) {}
    res.status(201).json({ success: true, theme });
  } catch (err) {
    res.status(400).json({ success: false, message: err?.message || 'Could not create theme.' });
  }
});

router.put('/themes/:id', requireRole('admin'), (req, res) => {
  try {
    const theme = cmsStore.updateTheme(req.params.id, req.body || {}, req.user);
    if (!theme) return res.status(404).json({ success: false, message: 'Theme not found.' });
    try { require('../services/brandAssetService').prewarmBrandAssets(); } catch (_) {}
    const settings = cmsStore.getSettings({ isAdmin: true });
    res.json({
      success: true,
      theme,
      defaultAccent: cmsStore.getEffectiveDefaultAccent() || settings.accentColor || '',
      defaultThemeMode: settings.defaultTheme || 'dark'
    });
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
    try { require('../services/brandAssetService').prewarmBrandAssets(); } catch (_) {}
    res.json({ success: true, ...result });
  } catch (err) {
    res.status(400).json({ success: false, message: err?.message || 'Could not reset themes.' });
  }
});

router.post('/themes/:id/reset', requireRole('admin'), (req, res) => {
  try {
    const result = cmsStore.resetThemeToDefault(req.params.id, req.user);
    if (!result) return res.status(404).json({ success: false, message: 'Theme preset not found.' });
    try { require('../services/brandAssetService').prewarmBrandAssets(); } catch (_) {}
    res.json({ success: true, ...result });
  } catch (err) {
    res.status(400).json({ success: false, message: err?.message || 'Could not reset theme preset.' });
  }
});

router.delete('/themes/:id', requireRole('admin'), (req, res) => {
  try {
    const removed = cmsStore.deleteTheme(req.params.id, req.user);
    if (!removed) return res.status(404).json({ success: false, message: 'Theme not found.' });
    try { require('../services/brandAssetService').prewarmBrandAssets(); } catch (_) {}
    const settings = cmsStore.getSettings({ isAdmin: true });
    res.json({
      success: true,
      removed,
      defaultAccent: cmsStore.getEffectiveDefaultAccent() || settings.accentColor || '',
      defaultThemeMode: settings.defaultTheme || 'dark'
    });
  } catch (err) {
    res.status(400).json({ success: false, message: err?.message || 'Could not delete theme.' });
  }
});

// ===== MEDIA LIBRARY =====
router.get('/media', requireRole('admin', 'editor', 'viewer'), (_req, res) => {
  setNoStoreHeaders(res);
  res.json({ success: true, ...cmsStore.listMediaAssets() });
});

router.delete('/media/:id', requireRole('admin'), (req, res) => {
  setNoStoreHeaders(res);
  const force = req.query.force === '1' || req.query.force === 'true';
  const result = cmsStore.deleteMediaAsset(req.params.id, req.user, { force });
  if (!result.ok) {
    return res.status(result.status || 404).json({
      success: false,
      code: result.code,
      references: result.references || [],
      message: result.message || 'Media asset not found.'
    });
  }
  res.json({ success: true, removed: result.removed });
});

router.delete('/resume', requireRole('admin', 'editor'), (req, res) => {
  setNoStoreHeaders(res);
  const out = cmsStore.deleteUploadedResume(req.user);
  res.json({ success: true, ...out });
});

// ===== EMAIL BRANDING PREVIEW & TEST =====
router.post('/email-branding/preview', requireRole('admin', 'editor', 'viewer'), (req, res) => {
  setNoStoreHeaders(res);
  try {
    const scenario = String(req.body?.scenario || 'reset').trim().toLowerCase();
    const brandingOverride = req.body?.brandingOverride && typeof req.body.brandingOverride === 'object' ? req.body.brandingOverride : null;
    const campaign = req.body?.campaign && typeof req.body.campaign === 'object' ? req.body.campaign : null;
    const rendered = emailService.renderEmailPreview({
      scenario,
      brandingOverride,
      campaign,
      siteOrigin: adminAuthService.getTrustedSiteOrigin(req),
      assetOrigin: adminAuthService.getTrustedBackendOrigin(req)
    });
    res.json({ success: true, ...rendered });
  } catch (err) {
    res.status(400).json({ success: false, message: err?.message || 'Unable to render email preview.' });
  }
});

router.post('/email-branding/test', requireRole('admin'), async (req, res) => {
  setNoStoreHeaders(res);
  const to = String(req.body?.to || req.user?.email || '').trim().toLowerCase();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(to)) {
    return res.status(400).json({ success: false, message: 'Enter a valid recipient email address for the test email.' });
  }
  const scenario = String(req.body?.scenario || 'reset').trim().toLowerCase();
  const brandingOverride = req.body?.brandingOverride && typeof req.body.brandingOverride === 'object' ? req.body.brandingOverride : null;
  if (!emailService.isEmailConfigured()) {
    return res.status(503).json({
      success: false,
      code: 'EMAIL_NOT_CONFIGURED',
      message: 'Outbound email delivery is not configured on the server.',
      hint: 'Set GOOGLE_CLIENT_ID, GOOGLE_CLIENT_SECRET, GOOGLE_REFRESH_TOKEN, and GMAIL_SENDER_EMAIL in the server environment (or set EMAIL_PROVIDER=smtp).'
    });
  }
  const mailRes = await emailService.sendTestBrandingEmail({
    to,
    scenario,
    brandingOverride,
    siteOrigin: adminAuthService.getTrustedSiteOrigin(req)
  });
  if (!mailRes.ok) {
    return res.status(502).json({
      success: false,
      code: mailRes.category === 'auth' ? 'EMAIL_AUTH_FAILED' : 'EMAIL_DELIVERY_FAILED',
      message: mailRes.error || 'Test email delivery failed.',
      hint: mailRes.hint || ''
    });
  }
  cmsStore.recordActivity({
    actor: req.user,
    action: 'email_test',
    resourceType: 'email_branding',
    summary: `Sent ${scenario} branded test email to ${to}`
  });
  return res.json({
    success: true,
    recipient: to,
    provider: mailRes.provider || emailService.getEmailProvider(),
    providerMessageId: mailRes.providerMessageId,
    message: `Test email sent via ${mailRes.provider === 'smtp' ? 'SMTP' : 'Gmail API'} to ${to}.`
  });
});

// ===== NEWSLETTER ADMIN =====
router.get('/newsletter', requireRole('admin', 'editor', 'viewer'), (req, res) => {
  setNoStoreHeaders(res);
  const { status, search } = req.query || {};
  const allSubscribers = cmsStore.listSubscribers({});
  const subscribers = cmsStore.listSubscribers({
    status: typeof status === 'string' ? status : undefined,
    search: typeof search === 'string' ? search : undefined
  });
  const campaigns = cmsStore.listNewsletterCampaigns();
  res.json({
    success: true,
    subscribers,
    summary: {
      total: allSubscribers.length,
      active: allSubscribers.filter((s) => s.status === 'active').length,
      unsubscribed: allSubscribers.filter((s) => s.status === 'unsubscribed').length,
      pending: allSubscribers.filter((s) => s.status === 'pending').length,
      campaignsCount: campaigns.length
    }
  });
});

router.get('/newsletter/my-status', requireRole('admin', 'editor', 'viewer'), (req, res) => {
  setNoStoreHeaders(res);
  const statusInfo = cmsStore.getSubscriberStatusByEmail(req.user?.email || '');
  res.json({
    success: true,
    ...statusInfo,
    name: req.user?.name || statusInfo.name || ''
  });
});

router.get('/newsletter/campaigns', requireRole('admin', 'editor', 'viewer'), (_req, res) => {
  setNoStoreHeaders(res);
  res.json({ success: true, campaigns: cmsStore.listNewsletterCampaigns() });
});

router.post('/newsletter/campaigns', requireRole('admin', 'editor'), (req, res) => {
  setNoStoreHeaders(res);
  const body = req.body || {};
  if (!String(body.subject || '').trim() && !String(body.heading || '').trim()) {
    return res.status(400).json({ success: false, message: 'Campaign subject or headline is required.' });
  }
  const campaign = cmsStore.createNewsletterCampaign(body, req.user);
  res.status(201).json({ success: true, campaign });
});

router.put('/newsletter/campaigns/:id', requireRole('admin', 'editor'), (req, res) => {
  setNoStoreHeaders(res);
  const updated = cmsStore.updateNewsletterCampaign(req.params.id, req.body || {}, req.user);
  if (!updated) return res.status(404).json({ success: false, message: 'Newsletter campaign not found.' });
  res.json({ success: true, campaign: updated });
});

router.delete('/newsletter/campaigns/:id', requireRole('admin'), (req, res) => {
  setNoStoreHeaders(res);
  const removed = cmsStore.deleteNewsletterCampaign(req.params.id, req.user);
  if (!removed) return res.status(404).json({ success: false, message: 'Newsletter campaign not found.' });
  res.json({ success: true, removed });
});

router.post('/newsletter/campaigns/preview', requireRole('admin', 'editor', 'viewer'), (req, res) => {
  setNoStoreHeaders(res);
  try {
    const campaign = req.body && typeof req.body === 'object' ? req.body : {};
    const rendered = emailService.renderEmailPreview({
      scenario: 'newsletter',
      campaign,
      siteOrigin: adminAuthService.getTrustedSiteOrigin(req),
      assetOrigin: adminAuthService.getTrustedBackendOrigin(req)
    });
    res.json({ success: true, ...rendered });
  } catch (err) {
    res.status(400).json({ success: false, message: err?.message || 'Unable to preview campaign.' });
  }
});

router.post('/newsletter/campaigns/test', requireRole('admin', 'editor'), async (req, res) => {
  setNoStoreHeaders(res);
  const body = req.body || {};
  const to = String(body.to || req.user?.email || '').trim().toLowerCase();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(to)) {
    return res.status(400).json({ success: false, message: 'Valid recipient email is required for test email.' });
  }
  const subject = String(body.subject || body.heading || 'GEEOOH Newsletter Update').trim();
  const origin = adminAuthService.getTrustedSiteOrigin(req);
  if (!emailService.isEmailConfigured()) {
    return res.status(503).json({
      success: false,
      code: 'EMAIL_NOT_CONFIGURED',
      message: 'Outbound email delivery is not configured on the server, so test emails cannot be sent yet.',
      hint: 'Configure Gmail API OAuth credentials (GOOGLE_CLIENT_ID, GOOGLE_CLIENT_SECRET, GOOGLE_REFRESH_TOKEN, GMAIL_SENDER_EMAIL) or EMAIL_PROVIDER=smtp.'
    });
  }
  const mailRes = await emailService.sendNewsletterCampaignEmail({
    to,
    name: req.user?.name || 'Admin',
    subject,
    previewText: body.previewText || '',
    eyebrow: body.eyebrow || 'STAY IN THE LOOP',
    heading: body.heading || subject,
    intro: body.intro || '',
    body: body.body || '',
    ctaLabel: body.ctaLabel || '',
    ctaUrl: body.ctaUrl || '',
    footerNote: body.footerNote || '',
    unsubscribeUrl: `${origin.replace(/\/$/, '')}/api/v1/public/newsletter/unsubscribe?token=preview`,
    siteOrigin: origin,
    isTest: true
  });
  if (!mailRes.ok) {
    return res.status(502).json({
      success: false,
      code: mailRes.category === 'auth' ? 'EMAIL_AUTH_FAILED' : 'EMAIL_DELIVERY_FAILED',
      message: mailRes.error || 'Failed to deliver campaign test email.',
      hint: mailRes.hint || ''
    });
  }
  return res.json({
    success: true,
    recipient: to,
    provider: mailRes.provider || emailService.getEmailProvider(),
    providerMessageId: mailRes.providerMessageId,
    message: `Test campaign delivered to ${to} (subscribers and campaign counters untouched).`
  });
});

router.post('/newsletter/campaigns/:id/send', requireRole('admin'), async (req, res) => {
  setNoStoreHeaders(res);
  const campaign = cmsStore.getNewsletterCampaign(req.params.id);
  if (!campaign) return res.status(404).json({ success: false, message: 'Newsletter campaign not found.' });
  if (!String(campaign.subject || '').trim() || (!String(campaign.intro || '').trim() && !String(campaign.body || '').trim())) {
    return res.status(400).json({ success: false, message: 'Campaign must have a subject and body content before sending.' });
  }
  if (!emailService.isEmailConfigured()) {
    return res.status(503).json({
      success: false,
      code: 'EMAIL_NOT_CONFIGURED',
      message: 'Cannot broadcast campaign because outbound email delivery is not configured on the server.',
      hint: 'Configure Gmail API OAuth credentials on the server (or EMAIL_PROVIDER=smtp).'
    });
  }
  const recipients = cmsStore.getActiveSubscribersForBroadcast();
  if (!recipients.length) {
    return res.status(400).json({ success: false, message: 'There are no active subscribers to send this campaign to.' });
  }

  const origin = adminAuthService.getTrustedSiteOrigin(req).replace(/\/$/, '');
  const results = [];
  let sentCount = 0;
  let failedCount = 0;

  for (const sub of recipients) {
    const unsubUrl = `${origin}/api/v1/public/newsletter/unsubscribe?token=${encodeURIComponent(sub.unsubscribeToken)}`;
    const r = await emailService
      .sendNewsletterCampaignEmail({
        to: sub.email,
        name: sub.name || '',
        subject: campaign.subject,
        previewText: campaign.previewText,
        eyebrow: campaign.eyebrow || 'STAY IN THE LOOP',
        heading: campaign.heading || campaign.subject,
        intro: campaign.intro,
        body: campaign.body,
        ctaLabel: campaign.ctaLabel,
        ctaUrl: campaign.ctaUrl,
        footerNote: campaign.footerNote,
        unsubscribeUrl: unsubUrl,
        siteOrigin: origin,
        isTest: false
      })
      .catch((err) => ({ ok: false, error: err?.message || 'Send error' }));
    if (r?.ok) {
      sentCount++;
      results.push({ email: sub.email, ok: true });
    } else {
      failedCount++;
      results.push({ email: sub.email, ok: false, error: String(r?.error || 'Failed').slice(0, 140) });
    }
  }

  const updated = cmsStore.recordNewsletterCampaignDelivery(
    campaign._id,
    { sentCount, failedCount, recipientTotal: recipients.length, results },
    req.user
  );
  return res.status(sentCount > 0 ? 200 : 502).json({
    success: sentCount > 0,
    campaign: updated,
    sentCount,
    failedCount,
    recipientTotal: recipients.length,
    message: sentCount > 0
      ? `Campaign delivered to ${sentCount} of ${recipients.length} active subscriber${recipients.length === 1 ? '' : 's'}${failedCount ? ` (${failedCount} failed)` : ''}.`
      : `Campaign delivery failed for all ${recipients.length} subscriber(s).`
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

// ===== RBAC USERS, TEMPORARY ACCESS & TEAM INVITATIONS =====
function rejectIfTemporaryAccount(req, res) {
  if (req.user?.isTemporary) {
    res.status(403).json({
      success: false,
      message: 'Temporary accounts cannot manage team members.'
    });
    return true;
  }
  return false;
}

router.get('/users', requireRole('admin'), (req, res) => {
  setNoStoreHeaders(res);
  if (rejectIfTemporaryAccount(req, res)) return;
  const isOwner = Boolean(req.user?.isOwner);
  res.json({
    success: true,
    canManageTemporaryAccounts: isOwner,
    users: cmsStore.listUsers(),
    deletedHistory: isOwner ? cmsStore.listDeletedUsersHistory(50) : []
  });
});

async function dispatchTeamInviteEmail({ req, targetUser, inviter }) {
  if (!emailService.isEmailConfigured()) {
    return {
      ok: false,
      skipped: true,
      statusCode: 503,
      inviteStatus: 'not_configured',
      error: 'Outbound email delivery is not configured on the server.',
      hint: 'Configure Gmail API OAuth credentials on the server to send team invitations.'
    };
  }
  const account = adminAuthService.findAccountByEmail(targetUser.email);
  const origin = adminAuthService.getTrustedSiteOrigin(req);
  const issued = securityStore.createResetToken({
    email: targetUser.email,
    accountGeneration: account?.passwordGeneration || '',
    requestedIp: adminAuthService.getClientIp(req),
    ttlMinutes: 1440,
    purpose: 'invite',
    invitedBy: inviter?.email || inviter?.name || 'Portfolio Owner'
  });
  const inviteUrl = `${origin.replace(/\/$/, '')}/pages/admin/login?mode=reset&token=${encodeURIComponent(issued.rawToken)}`;
  const mailRes = await emailService.sendAdminInviteEmail({
    to: targetUser.email,
    name: targetUser.name,
    role: targetUser.role,
    invitedBy: inviter?.name || inviter?.email || 'Portfolio Owner',
    inviteUrl,
    expiresHours: 24,
    isTemporary: Boolean(targetUser.isTemporary),
    accessExpiresAt: targetUser.expiresAt || '',
    durationLabel: targetUser.durationPreset && targetUser.durationPreset !== 'custom' ? targetUser.durationPreset : '',
    siteOrigin: origin
  });
  if (!mailRes.ok) {
    securityStore.consumeResetToken(issued.id, 'delivery_failed');
    return {
      ok: false,
      statusCode: 502,
      inviteStatus: 'failed',
      error: mailRes.error || 'Failed to deliver invitation email.',
      hint: mailRes.hint || ''
    };
  }
  cmsStore.recordActivity({
    actor: inviter,
    action: 'invite',
    resourceType: 'user',
    resourceId: targetUser._id,
    summary: `Sent 24h team invitation email to ${targetUser.email} (${targetUser.isTemporary ? 'temporary ' : ''}${targetUser.role})`
  });
  return { ok: true, inviteStatus: 'sent', expiresHours: 24 };
}

router.post('/users', requireRole('admin'), async (req, res) => {
  setNoStoreHeaders(res);
  if (rejectIfTemporaryAccount(req, res)) return;
  const { email, name, role, password, active, sendInvite, accountType, isTemporary, durationPreset, expiresAt } = req.body || {};
  const wantsInvite = Boolean(sendInvite);
  const cleanPass = String(password || '');
  if (!wantsInvite && cleanPass.length < 8) {
    return res.status(400).json({ success: false, message: 'Password must be at least 8 characters unless Send Invitation Email is selected.' });
  }
  if (cleanPass && cleanPass.length < 8) {
    return res.status(400).json({ success: false, message: 'Password must be at least 8 characters.' });
  }
  try {
    const initialSecret = cleanPass || crypto.randomBytes(24).toString('hex');
    const user = cmsStore.upsertUser(
      {
        email,
        name,
        role,
        passwordHash: hashPasswordScrypt(initialSecret),
        active,
        accountType,
        isTemporary,
        durationPreset,
        expiresAt
      },
      req.user
    );
    if (wantsInvite && user.active !== false) {
      const inviteRes = await dispatchTeamInviteEmail({ req, targetUser: user, inviter: req.user });
      return res.status(201).json({
        success: true,
        user,
        inviteEmailSent: Boolean(inviteRes.ok),
        inviteStatus: inviteRes.inviteStatus,
        inviteError: inviteRes.error,
        inviteHint: inviteRes.hint
      });
    }
    res.status(201).json({ success: true, user, inviteEmailSent: false });
  } catch (err) {
    res.status(err?.status || 400).json({ success: false, message: err?.message });
  }
});

router.post('/users/:id/invite', requireRole('admin'), async (req, res) => {
  setNoStoreHeaders(res);
  if (rejectIfTemporaryAccount(req, res)) return;
  const users = cmsStore.listUsers();
  const target = users.find((u) => u._id === req.params.id);
  if (!target) return res.status(404).json({ success: false, message: 'User not found.' });
  if (target.isTemporary && !req.user?.isOwner) {
    return res.status(403).json({ success: false, message: 'Only the Portfolio Owner can invite or manage temporary accounts.' });
  }
  if (target.active === false || target.accessStatus === 'revoked' || target.accessStatus === 'expired') {
    return res.status(400).json({ success: false, message: 'Activate or extend the user account before sending an invitation email.' });
  }
  const inviteRes = await dispatchTeamInviteEmail({ req, targetUser: target, inviter: req.user });
  if (!inviteRes.ok) {
    return res.status(inviteRes.statusCode || 502).json({
      success: false,
      inviteEmailSent: false,
      inviteStatus: inviteRes.inviteStatus,
      message: inviteRes.error || 'Unable to send invitation email.',
      hint: inviteRes.hint || ''
    });
  }
  return res.json({
    success: true,
    inviteEmailSent: true,
    inviteStatus: 'sent',
    expiresHours: inviteRes.expiresHours,
    message: `Invitation link (valid 24 hours) sent to ${target.email}.`
  });
});

router.delete('/users/:id/invite', requireRole('admin'), (req, res) => {
  setNoStoreHeaders(res);
  if (rejectIfTemporaryAccount(req, res)) return;
  const users = cmsStore.listUsers();
  const target = users.find((u) => u._id === req.params.id);
  if (!target) return res.status(404).json({ success: false, message: 'User not found.' });
  if (target.isTemporary && !req.user?.isOwner) {
    return res.status(403).json({ success: false, message: 'Only the Portfolio Owner can manage invitations for temporary accounts.' });
  }
  const rev = securityStore.revokeUserInviteTokens(target.email, req.user);
  if (!rev.revokedCount) {
    return res.status(400).json({ success: false, message: 'No active pending invitation found for this team member.' });
  }
  cmsStore.recordActivity({
    actor: req.user,
    action: 'invite_revoked',
    resourceType: 'user',
    resourceId: target._id,
    summary: `Revoked pending team invitation for ${target.email}`
  });
  return res.json({
    success: true,
    inviteStatus: 'revoked',
    revokedCount: rev.revokedCount,
    message: `Pending invitation revoked for ${target.email}.`
  });
});

router.put('/users/:id', requireRole('admin'), (req, res) => {
  setNoStoreHeaders(res);
  if (rejectIfTemporaryAccount(req, res)) return;
  const users = cmsStore.listUsers();
  const target = users.find((u) => u._id === req.params.id);
  if (!target) return res.status(404).json({ success: false, message: 'User not found.' });
  const { name, role, password, active, accountType, isTemporary, durationPreset, expiresAt } = req.body || {};
  try {
    const user = cmsStore.upsertUser(
      {
        email: target.email,
        name,
        role: role || target.role,
        passwordHash: password && String(password).length >= 8 ? hashPasswordScrypt(password) : undefined,
        active: active !== undefined ? active : target.active,
        accountType,
        isTemporary,
        durationPreset,
        expiresAt
      },
      req.user
    );
    if (!user.active || user.accessStatus === 'revoked' || user.accessStatus === 'expired') {
      adminAuthService.enforceUserSocketAccess(
        user.email,
        user.accessStatus === 'revoked' ? 'revoked' : 'expired'
      );
    } else {
      adminAuthService.syncUserSocketRole(user.email, user);
    }
    res.json({ success: true, user });
  } catch (err) {
    res.status(err?.status || 400).json({ success: false, message: err?.message });
  }
});

router.post('/users/:id/extend', adminAuthService.requireOwner, (req, res) => {
  setNoStoreHeaders(res);
  try {
    const user = cmsStore.extendUserAccess(req.params.id, req.body || {}, req.user);
    return res.json({
      success: true,
      user,
      message: `Temporary access for ${user.email} extended until ${user.expiresAt}.`
    });
  } catch (err) {
    return res.status(err?.status || 400).json({ success: false, message: err?.message });
  }
});

router.post('/users/:id/revoke', adminAuthService.requireOwner, (req, res) => {
  setNoStoreHeaders(res);
  try {
    const user = cmsStore.revokeUserAccess(req.params.id, { reason: req.body?.reason || '' }, req.user);
    adminAuthService.enforceUserSocketAccess(
      user.email,
      'revoked',
      'Your temporary workspace access has been revoked by the Portfolio Owner.'
    );
    return res.json({
      success: true,
      user,
      message: `Temporary access revoked immediately for ${user.email}.`
    });
  } catch (err) {
    return res.status(err?.status || 400).json({ success: false, message: err?.message });
  }
});

router.delete('/users/:id', requireRole('admin'), (req, res) => {
  setNoStoreHeaders(res);
  if (rejectIfTemporaryAccount(req, res)) return;
  try {
    const removed = cmsStore.deleteUser(req.params.id, req.user);
    if (!removed) return res.status(404).json({ success: false, message: 'User not found.' });
    adminAuthService.enforceUserSocketAccess(
      removed.email,
      'revoked',
      'Your team account has been permanently removed by an administrator.'
    );
    res.json({ success: true, removed });
  } catch (err) {
    res.status(err?.status || 400).json({ success: false, message: err?.message });
  }
});

// ===== ADMIN AI COPILOT ROUTES =====
router.get('/ai/state', requireRole('admin', 'editor', 'viewer'), async (req, res) => {
  setNoStoreHeaders(res);
  try {
    res.json({ success: true, ...(await adminAiService.getAdminAiState(req.user)) });
  } catch (err) {
    console.warn('[admin routes] /ai/state fallback:', err?.message);
    res.status(200).json({
      success: true,
      persistentInstructions: [],
      temporaryInstructions: [],
      messages: [],
      pendingProposals: [],
      proposalHistory: [],
      incompleteProjects: [],
      conflicts: [],
      warning: err?.message || 'Admin AI state loaded with degraded defaults.'
    });
  }
});

router.post('/ai/chat', requireRole('admin', 'editor', 'viewer'), async (req, res) => {
  setNoStoreHeaders(res);
  try {
    const out = await adminAiService.sendAdminAiMessage(
      {
        prompt: req.body?.prompt,
        focusProjectId: req.body?.focusProjectId,
        mode: req.body?.mode,
        saveAsInstruction: Boolean(req.body?.saveAsInstruction),
        instructionTitle: req.body?.instructionTitle,
        instructionScope: req.body?.instructionScope,
        modelOverride: req.body?.modelOverride || null
      },
      req.user
    );
    res.json({ success: true, ...out });
  } catch (err) {
    if (err?.isAiProviderFailure) {
      return res.status(err.httpStatus || 502).json({
        success: false,
        aiFailed: true,
        retryable: err.retryable !== false,
        errorCategory: err.errorCategory || 'provider_error',
        message: aiModelService.normalizeUserFacingAiError(err),
        modelStatusSummary: err.modelStatusSummary || aiModelService.getSelectableModelsOverview()
      });
    }
    const status = err?.status || 400;
    const isClientValidation = status === 400 || status === 403 || status === 404;
    res.status(status).json({
      success: false,
      aiFailed: !isClientValidation,
      retryable: !isClientValidation,
      message: isClientValidation
        ? (err?.message || 'Admin AI request failed.')
        : aiModelService.normalizeUserFacingAiError(err),
      modelStatusSummary: aiModelService.getSelectableModelsOverview()
    });
  }
});

router.delete('/ai/history', requireRole('admin', 'editor', 'viewer'), (req, res) => {
  setNoStoreHeaders(res);
  try {
    res.json({ success: true, ...adminAiService.clearAdminChatHistory(req.user) });
  } catch (err) {
    res.status(err?.status || 400).json({ success: false, message: err?.message || 'Could not clear history.' });
  }
});

router.post('/ai/instructions', requireRole('admin', 'editor'), (req, res) => {
  setNoStoreHeaders(res);
  try {
    const out = adminAiService.addPersistentInstruction(req.body || {}, req.user);
    res.status(201).json({ success: true, instruction: out.instruction, conflicts: out.conflicts || [] });
  } catch (err) {
    res.status(err?.status || 400).json({ success: false, message: err?.message });
  }
});

router.put('/ai/instructions/:id', requireRole('admin', 'editor'), (req, res) => {
  setNoStoreHeaders(res);
  try {
    const out = adminAiService.updatePersistentInstruction(req.params.id, req.body || {}, req.user);
    if (!out) return res.status(404).json({ success: false, message: 'Instruction not found.' });
    res.json({ success: true, instruction: out.instruction, conflicts: out.conflicts || [] });
  } catch (err) {
    res.status(err?.status || 400).json({ success: false, message: err?.message || 'Could not update instruction.' });
  }
});

router.delete('/ai/instructions/:id', requireRole('admin', 'editor'), (req, res) => {
  setNoStoreHeaders(res);
  try {
    const removed = adminAiService.deletePersistentInstruction(req.params.id, req.user);
    if (!removed) return res.status(404).json({ success: false, message: 'Instruction not found.' });
    res.json({ success: true, removed });
  } catch (err) {
    res.status(err?.status || 400).json({ success: false, message: err?.message || 'Could not delete instruction.' });
  }
});

router.post('/ai/instructions/test', requireRole('admin', 'editor', 'viewer'), async (req, res) => {
  setNoStoreHeaders(res);
  try {
    const preview = await adminAiService.testInstructionImpact(req.body || {}, req.user);
    res.json({ success: true, preview });
  } catch (err) {
    res.status(err?.status || 400).json({ success: false, message: err?.message || 'Rule preview failed.' });
  }
});

router.post('/ai/proposals/batch/:batchId/approve', requireRole('admin', 'editor'), async (req, res) => {
  setNoStoreHeaders(res);
  try {
    const result = await adminAiService.approveBatch(req.params.batchId, req.user);
    if (!result.ok && result.appliedCount === 0) {
      return res.status(result.status || 400).json({ success: false, message: result.message || 'Batch approval failed.', ...result });
    }
    res.json({ success: true, ...result });
  } catch (err) {
    res.status(err?.status || 400).json({ success: false, message: err?.message || 'Could not approve batch.' });
  }
});

router.post('/ai/proposals/batch/:batchId/reject', requireRole('admin', 'editor'), (req, res) => {
  setNoStoreHeaders(res);
  try {
    const result = adminAiService.rejectBatch(req.params.batchId, req.user, req.body?.reason || '');
    if (!result.ok) return res.status(result.status || 400).json({ success: false, message: result.message });
    res.json({ success: true, ...result });
  } catch (err) {
    res.status(err?.status || 400).json({ success: false, message: err?.message || 'Could not reject batch.' });
  }
});

router.post('/ai/proposals/:id/approve', requireRole('admin', 'editor'), async (req, res) => {
  setNoStoreHeaders(res);
  try {
    const result = await adminAiService.approveProposal(req.params.id, req.user);
    if (!result.ok) return res.status(result.status || 400).json({ success: false, message: result.message, proposal: result.proposal });
    res.json({ success: true, proposal: result.proposal, result: result.result });
  } catch (err) {
    res.status(err?.status || 400).json({ success: false, message: err?.message || 'Could not approve proposal.' });
  }
});

router.post('/ai/proposals/:id/reject', requireRole('admin', 'editor'), (req, res) => {
  setNoStoreHeaders(res);
  try {
    const result = adminAiService.rejectProposal(req.params.id, req.user, req.body?.reason || '');
    if (!result.ok) return res.status(result.status || 400).json({ success: false, message: result.message });
    res.json({ success: true, proposal: result.proposal });
  } catch (err) {
    res.status(err?.status || 400).json({ success: false, message: err?.message || 'Could not reject proposal.' });
  }
});

router.post('/ai/proposals/:id/cancel', requireRole('admin', 'editor'), (req, res) => {
  setNoStoreHeaders(res);
  try {
    const result = adminAiService.cancelProposal(req.params.id, req.user, req.body?.reason || '');
    if (!result.ok) return res.status(result.status || 400).json({ success: false, message: result.message });
    res.json({ success: true, proposal: result.proposal });
  } catch (err) {
    res.status(err?.status || 400).json({ success: false, message: err?.message || 'Could not cancel proposal.' });
  }
});

// ===== AI MODEL CONTROL CENTRE ROUTES =====
router.get('/ai/models/overview', requireRole('admin', 'editor', 'viewer'), async (_req, res) => {
  try {
    const overview = await aiModelService.getControlCentreOverview();
    res.json({ success: true, ...overview });
  } catch (err) {
    res.status(err?.status || 500).json({ success: false, message: err?.message || 'Could not load AI Model Control overview.' });
  }
});

router.post('/ai/models/discover', requireRole('admin'), async (req, res) => {
  try {
    const provider = ['all', 'gemini', 'groq'].includes(req.body?.provider) ? req.body.provider : 'all';
    const out = await aiModelService.discoverProviderModels(provider, req.user);
    res.json({ success: true, ...out, selectableModels: aiModelService.getSelectableModelsOverview(out.config) });
  } catch (err) {
    res.status(err?.status || 500).json({ success: false, message: err?.message || 'Model discovery failed.' });
  }
});

router.post('/ai/models/test', requireRole('admin'), async (req, res) => {
  try {
    const result = await aiModelService.testSingleModel(req.body || {}, req.user);
    res.json({ success: true, testResult: result, selectableModels: aiModelService.getSelectableModelsOverview() });
  } catch (err) {
    res.status(err?.status || 400).json({ success: false, message: err?.message || 'Model test failed.' });
  }
});

router.put('/ai/models/config', requireRole('admin'), (req, res) => {
  try {
    const config = aiModelService.validateAndSaveModelConfig(req.body || {}, req.user);
    res.json({ success: true, config, selectableModels: aiModelService.getSelectableModelsOverview(config) });
  } catch (err) {
    res.status(err?.status || 400).json({ success: false, message: err?.message || 'Could not save AI Model Control configuration.' });
  }
});

router.post('/ai/models/verify-credentials', requireRole('admin'), async (req, res) => {
  try {
    const report = await aiModelService.verifyProviderCredentials(req.user);
    res.json({ success: true, report });
  } catch (err) {
    res.status(err?.status || 500).json({ success: false, message: err?.message || 'Credential verification failed.' });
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
      emailSmtp: emailService.getEmailDiagnostic()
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
