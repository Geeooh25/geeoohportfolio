const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const cmsStore = require('./cmsStoreService');
const projectSyncService = require('./projectSyncService');
const blogSyncService = require('./blogSyncService');
const githubService = require('./githubService');
const personalKnowledge = require('./personalKnowledge');
const knowledgeService = require('./knowledgeService');
const { getConfig } = require('./runtimeConfigService');
const chatFallbackStore = require('./chatFallbackStore');
const aiModelService = require('./aiModelService');

const WORKSPACE_ROOT = path.resolve(__dirname, '../..');
const DATA_DIR = path.join(WORKSPACE_ROOT, 'data');
const ADMIN_AI_FILE = path.join(DATA_DIR, 'admin-ai.json');

const VALID_SCOPES = ['private', 'public', 'temporary'];
const VALID_MODES = ['auto', 'chat', 'inspect', 'prompt', 'plan'];
const TERMINAL_PROPOSAL_STATUSES = ['applied', 'rejected', 'failed', 'cancelled'];
const ALLOWED_ACTION_TYPES = [
  'update_project',
  'create_project',
  'update_blog',
  'create_blog',
  'update_settings',
  'update_knowledge',
  'create_skill',
  'update_skill',
  'create_experience',
  'update_experience',
  'create_testimonial',
  'update_testimonial',
  'create_public_instruction',
  'update_public_instruction'
];

const ALLOWLISTED_CODE_FILES = [
  'server.ts',
  'package.json',
  'netlify.toml',
  'index.html',
  'projects.html',
  'project-detail.html',
  'blog.html',
  'blog-detail.html',
  '404.html',
  'public/_redirects'
];

const ALLOWLISTED_CODE_DIRS = [
  'admin',
  'pages/admin',
  'assets/js',
  'assets/css',
  'server-backend/routes',
  'server-backend/services',
  'server-backend/middleware',
  'server-backend/models'
];

function ensureDir() {
  if (!fs.existsSync(DATA_DIR)) {
    fs.mkdirSync(DATA_DIR, { recursive: true });
  }
}

function invalidatePublicCaches() {
  try {
    if (knowledgeService && typeof knowledgeService.invalidateKnowledgeCache === 'function') {
      knowledgeService.invalidateKnowledgeCache();
    }
  } catch (_) {}
}

function isMongoReady() {
  try {
    const mongoose = require('mongoose');
    return Boolean(mongoose.connection && mongoose.connection.readyState === 1);
  } catch (_) {
    return false;
  }
}

function escapeRegExp(str = '') {
  return String(str || '').replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function normalizeAndDecorateMongoProject(raw, idx = 0) {
  const norm = cmsStore.normalizeStoredProject(raw, idx);
  if (!norm) return null;
  if (!Array.isArray(norm.missingFields)) {
    const missingFields = cmsStore.getMissingProjectFields(norm);
    norm.missingFields = missingFields;
    norm.completenessScore = Math.round(((11 - missingFields.length) / 11) * 100);
  }
  return norm;
}

async function getMergedCollectionAsync(jsonItems, modelPath, normalizer, keyFn) {
  if (!isMongoReady()) return jsonItems;
  try {
    const Model = require(modelPath);
    if (!Model || typeof Model.find !== 'function') return jsonItems;
    const mongoDocs = await Model.find({}).lean();
    if (!Array.isArray(mongoDocs) || mongoDocs.length === 0) return jsonItems;
    const merged = new Map();
    mongoDocs.forEach((raw, idx) => {
      const norm = normalizer ? normalizer(raw, idx) : { ...raw, _id: String(raw._id) };
      if (norm) merged.set(keyFn(norm), norm);
    });
    for (const item of jsonItems) merged.set(keyFn(item), item);
    return Array.from(merged.values());
  } catch (_) {
    return jsonItems;
  }
}

function loadJsonWorkspaceCollections() {
  return {
    projects: cmsStore.listProjects({ includeDrafts: true }) || [],
    blogs: cmsStore.listBlogs({ includeDrafts: true, limit: 100 })?.blogs || [],
    skills: cmsStore.listSkills({ includeHidden: true }) || [],
    experiences: cmsStore.listExperiences({ includeHidden: true }) || [],
    testimonials: cmsStore.listTestimonials({ includeHidden: true }) || []
  };
}

async function loadMergedWorkspaceCollectionsAsync() {
  const base = loadJsonWorkspaceCollections();
  if (!isMongoReady()) return base;
  const [projects, blogs, skills, experiences, testimonials] = await Promise.all([
    projectSyncService.listAdminProjects({ status: 'all' }),
    getMergedCollectionAsync(base.blogs, '../models/Blog', cmsStore.normalizeStoredBlog, (b) => String(b.slug || b._id)),
    getMergedCollectionAsync(base.skills, '../models/Skill', cmsStore.normalizeStoredSkill, (s) => String(s.name || s._id).toLowerCase()),
    getMergedCollectionAsync(
      base.experiences,
      '../models/Experience',
      cmsStore.normalizeStoredExperience,
      (e) => `${String(e.type || 'work').toLowerCase()}::${String(e.title || '').toLowerCase()}::${String(e.organization || '').toLowerCase()}`
    ),
    getMergedCollectionAsync(
      base.testimonials,
      '../models/Testimonial',
      cmsStore.normalizeStoredTestimonial,
      (t) => `${String(t.name || '').toLowerCase()}::${String(t.company || t._id || '').toLowerCase()}`
    )
  ]);
  return { projects, blogs, skills, experiences, testimonials };
}

function redactSecrets(text) {
  return String(text || '')
    .replace(/\b(GEMINI_API_KEY|GROQ_API_KEY|JWT_SECRET|ADMIN_PASSWORD|SMTP_PASS|CLOUDINARY_API_SECRET|TELEGRAM_BOT_TOKEN|WHATSAPP_CLOUD_TOKEN|MONGODB_URI)\s*[:=]\s*[^\s\n"']+/gi, '$1=[REDACTED]')
    .replace(/\b(sk-[A-Za-z0-9_-]{10,}|AIza[0-9A-Za-z_-]{18,}|gsk_[A-Za-z0-9_-]{14,}|ghp_[A-Za-z0-9_-]{14,}|scrypt:[0-9a-f]{16,}:[0-9a-f]{16,})\b/g, '[REDACTED_SECRET]')
    .replace(/(mongodb(?:\+srv)?:\/\/)([^:@/\s]+):([^@/\s]+)@/gi, '$1[user]:[REDACTED]@');
}

function normalizeScope(scope, fallback = 'private') {
  const s = String(scope || '').trim().toLowerCase();
  return VALID_SCOPES.includes(s) ? s : fallback;
}

function computePublicationStatus(scope, active, rawStatus) {
  const s = String(rawStatus || '').trim().toLowerCase();
  if (scope === 'public') {
    if (!active) return 'deactivated';
    if (['published', 'deactivated', 'awaiting_approval', 'failed'].includes(s)) {
      return s === 'deactivated' ? 'published' : s;
    }
    return 'published';
  }
  if (scope === 'temporary') {
    return active ? 'session_active' : 'paused';
  }
  return active ? 'private_active' : 'paused';
}

function normalizeInstructionRecord(raw = {}, fallbackScope = 'private') {
  const now = new Date().toISOString();
  const scope = normalizeScope(raw.scope, fallbackScope);
  const active = raw.active !== false;
  const content = String(raw.content || '').trim().slice(0, 2000);
  const title = String(raw.title || '').trim().slice(0, 120) || content.slice(0, 54) || 'Instruction';
  const publicationStatus = computePublicationStatus(scope, active, raw.publicationStatus);
  return {
    id: String(raw.id || 'inst_' + Date.now() + '_' + crypto.randomBytes(2).toString('hex')),
    title,
    content,
    scope,
    active,
    publicationStatus,
    publishedAt: scope === 'public' && publicationStatus === 'published' ? (raw.publishedAt || now) : raw.publishedAt || null,
    publicationError: publicationStatus === 'failed' ? String(raw.publicationError || 'Publication verification failed').slice(0, 300) : undefined,
    tags: Array.isArray(raw.tags) ? raw.tags.map((t) => String(t).trim().slice(0, 32)).filter(Boolean).slice(0, 8) : [],
    createdAt: raw.createdAt || now,
    updatedAt: raw.updatedAt || now,
    updatedBy: raw.updatedBy || undefined
  };
}

function inferEntityTypeFromAction(actionType = '') {
  const a = String(actionType || '').toLowerCase();
  if (a.includes('project')) return 'project';
  if (a.includes('blog')) return 'blog';
  if (a.includes('skill')) return 'skill';
  if (a.includes('experience')) return 'experience';
  if (a.includes('testimonial')) return 'testimonial';
  if (a.includes('public_instruction')) return 'public_instruction';
  if (a.includes('knowledge')) return 'knowledge';
  if (a.includes('settings')) return 'settings';
  return 'cms';
}

function normalizeProposalRecord(raw = {}) {
  const now = new Date().toISOString();
  let status = String(raw.status || 'pending').trim().toLowerCase();
  // Backward-compatible migration: legacy "approved" proposals were already written to CMS.
  if (status === 'approved') status = 'applied';
  if (!['draft', 'pending', 'applying', ...TERMINAL_PROPOSAL_STATUSES].includes(status)) {
    status = 'pending';
  }
  const patch = raw.patch && typeof raw.patch === 'object' ? raw.patch : {};
  const proposedValue = raw.proposedValue && typeof raw.proposedValue === 'object' ? raw.proposedValue : patch;
  return {
    id: String(raw.id || 'prop_' + Date.now() + '_' + crypto.randomBytes(3).toString('hex')),
    batchId: raw.batchId ? String(raw.batchId).slice(0, 64) : null,
    batchTitle: raw.batchTitle ? String(raw.batchTitle).slice(0, 140) : null,
    stepIndex: typeof raw.stepIndex === 'number' ? raw.stepIndex : 1,
    dependsOn: Array.isArray(raw.dependsOn) ? raw.dependsOn.map(String) : [],
    actionType: String(raw.actionType || ''),
    entityType: String(raw.entityType || inferEntityTypeFromAction(raw.actionType)),
    targetId: String(raw.targetId || ''),
    targetLabel: String(raw.targetLabel || raw.actionType || 'CMS Update'),
    summary: String(raw.summary || 'Proposed CMS update'),
    reason: raw.reason ? String(raw.reason).slice(0, 500) : undefined,
    resolutionNote: raw.resolutionNote ? String(raw.resolutionNote).slice(0, 400) : undefined,
    currentValue: raw.currentValue !== undefined ? raw.currentValue : null,
    proposedValue,
    patch,
    validationStatus: ['valid', 'warning', 'invalid'].includes(raw.validationStatus) ? raw.validationStatus : 'valid',
    conversationMessageId: raw.conversationMessageId ? String(raw.conversationMessageId) : null,
    status,
    error: raw.error ? String(raw.error).slice(0, 400) : undefined,
    createdAt: raw.createdAt || now,
    resolvedAt: raw.resolvedAt || undefined,
    resolvedBy: raw.resolvedBy || undefined,
    requestedById: raw.requestedById ? String(raw.requestedById).slice(0, 120) : undefined,
    requestedByEmail: raw.requestedByEmail ? String(raw.requestedByEmail).slice(0, 160) : undefined,
    requestedByName: raw.requestedByName ? String(raw.requestedByName).slice(0, 120) : undefined,
    requestedByRole: raw.requestedByRole ? String(raw.requestedByRole).slice(0, 32) : undefined,
    approvedById: raw.approvedById ? String(raw.approvedById).slice(0, 120) : undefined,
    approvedByEmail: raw.approvedByEmail ? String(raw.approvedByEmail).slice(0, 160) : undefined,
    approvedByName: raw.approvedByName ? String(raw.approvedByName).slice(0, 120) : undefined,
    approvedByRole: raw.approvedByRole ? String(raw.approvedByRole).slice(0, 32) : undefined,
    resolvedById: raw.resolvedById ? String(raw.resolvedById).slice(0, 120) : undefined,
    resolvedByEmail: raw.resolvedByEmail ? String(raw.resolvedByEmail).slice(0, 160) : undefined,
    resolvedByName: raw.resolvedByName ? String(raw.resolvedByName).slice(0, 120) : undefined,
    resolvedByRole: raw.resolvedByRole ? String(raw.resolvedByRole).slice(0, 32) : undefined,
    executionResult: raw.executionResult !== undefined ? raw.executionResult : undefined,
    failureReason: raw.failureReason ? String(raw.failureReason).slice(0, 400) : undefined
  };
}

const EDITOR_ALLOWED_PROPOSAL_ACTIONS = [
  'update_project',
  'create_project',
  'update_blog',
  'create_blog',
  'create_skill',
  'update_skill',
  'create_experience',
  'update_experience',
  'create_testimonial',
  'update_testimonial'
];

function getPrimaryOwnerIdentity() {
  let ownerEmail = 'ganiyuusman43@gmail.com';
  try {
    const adminAuthService = require('./adminAuthService');
    if (typeof adminAuthService.getPrimaryOwnerEmail === 'function') {
      ownerEmail = adminAuthService.getPrimaryOwnerEmail() || ownerEmail;
    }
  } catch (_) {}
  return {
    name: 'Ganiyu Usman',
    email: String(ownerEmail).trim().toLowerCase()
  };
}

function getActorMeta(actor = null) {
  const owner = getPrimaryOwnerIdentity();
  if (!actor || typeof actor !== 'object') {
    return {
      id: 'owner',
      email: owner.email,
      name: owner.name,
      role: 'admin',
      isOwner: true,
      actorKey: owner.email
    };
  }
  const rawRole = String(actor.role || 'viewer').trim().toLowerCase();
  const role = ['admin', 'editor', 'viewer'].includes(rawRole) ? rawRole : 'viewer';
  const email = String(actor.email || '').trim().toLowerCase();
  const id = String(actor.id || actor.uid || email || 'user').trim();
  const name = String(actor.name || (email ? email.split('@')[0] : 'Team Member')).trim();
  const isOwner = Boolean(role === 'admin' && (actor.isOwner || (email && email === owner.email)));
  const actorKey = (email || id || 'default').toLowerCase();
  return { id, email, name, role, isOwner, actorKey };
}

function getActorCapabilities(actor = null) {
  const meta = getActorMeta(actor);
  const isAdmin = meta.role === 'admin';
  const isEditor = meta.role === 'editor';
  return {
    role: meta.role,
    isOwner: meta.isOwner,
    canUseCopilot: true,
    canStageContentProposals: isAdmin || isEditor,
    canApproveContentProposals: isAdmin || isEditor,
    canStageSettingsOrKnowledge: isAdmin,
    canApproveSettingsOrKnowledge: isAdmin,
    canManagePublicRules: isAdmin,
    canManagePrivateRules: isAdmin,
    canViewPrivateRules: isAdmin,
    canManageTemporaryRules: isAdmin || isEditor,
    canManageModelControl: isAdmin,
    allowedProposalActions: isAdmin ? [...ALLOWED_ACTION_TYPES] : isEditor ? [...EDITOR_ALLOWED_PROPOSAL_ACTIONS] : []
  };
}

function denyCopilotAction(actor, action, resourceType, resourceId = '', message = 'Forbidden') {
  try {
    cmsStore.recordActivity({
      actor,
      action,
      resourceType,
      resourceId,
      status: 'denied',
      summary: message
    });
  } catch (_) {}
  const err = new Error(message);
  err.status = 403;
  return err;
}

function ensureUserThread(state, actor = null) {
  if (!state.userThreads || typeof state.userThreads !== 'object') {
    state.userThreads = {};
  }
  const key = getActorMeta(actor).actorKey;
  if (!state.userThreads[key] || typeof state.userThreads[key] !== 'object') {
    state.userThreads[key] = { messages: [], temporaryInstructions: [] };
  }
  if (!Array.isArray(state.userThreads[key].messages)) state.userThreads[key].messages = [];
  if (!Array.isArray(state.userThreads[key].temporaryInstructions)) state.userThreads[key].temporaryInstructions = [];
  return state.userThreads[key];
}

function getUserThread(state, actor = null) {
  const key = getActorMeta(actor).actorKey;
  const existing = state?.userThreads && state.userThreads[key];
  if (existing && typeof existing === 'object') {
    return {
      messages: Array.isArray(existing.messages) ? existing.messages : [],
      temporaryInstructions: Array.isArray(existing.temporaryInstructions) ? existing.temporaryInstructions : []
    };
  }
  return { messages: [], temporaryInstructions: [] };
}

function getDefaultState() {
  const now = new Date().toISOString();
  const owner = getPrimaryOwnerIdentity();
  return {
    persistentInstructions: [
      {
        id: 'inst_honesty',
        title: 'Strict Factuality on Portfolio & Projects',
        content:
          'Never fabricate project stories, metrics, screenshots, live URLs, testimonials, or unverified runtime checks. Ask Ganiyu directly when facts are missing and stage edits as proposals before applying.',
        scope: 'private',
        active: true,
        tags: ['truthfulness', 'cms'],
        createdAt: now,
        updatedAt: now
      }
    ],
    userThreads: {
      [owner.email]: {
        messages: [],
        temporaryInstructions: []
      }
    },
    pendingProposals: [],
    proposalHistory: []
  };
}

function loadState() {
  ensureDir();
  try {
    if (fs.existsSync(ADMIN_AI_FILE)) {
      const parsed = JSON.parse(fs.readFileSync(ADMIN_AI_FILE, 'utf8'));
      const def = getDefaultState();
      const ownerKey = getPrimaryOwnerIdentity().email;

      const rawInst = Array.isArray(parsed.persistentInstructions)
        ? parsed.persistentInstructions
        : def.persistentInstructions;
      const persistentInstructions = [];
      const userThreads = {};

      if (parsed.userThreads && typeof parsed.userThreads === 'object') {
        Object.entries(parsed.userThreads).forEach(([k, val]) => {
          const cleanKey = String(k || '').trim().toLowerCase();
          if (!cleanKey || !val || typeof val !== 'object') return;
          userThreads[cleanKey] = {
            messages: Array.isArray(val.messages) ? val.messages.slice(-150) : [],
            temporaryInstructions: Array.isArray(val.temporaryInstructions)
              ? val.temporaryInstructions.map((i) => normalizeInstructionRecord(i, 'temporary')).filter((i) => i.content).slice(0, 30)
              : []
          };
        });
      }

      if (!userThreads[ownerKey]) {
        userThreads[ownerKey] = { messages: [], temporaryInstructions: [] };
      }

      let migrated = false;
      // Migrate legacy top-level messages / temporaryInstructions into primary owner's isolated thread
      if (Array.isArray(parsed.messages) && parsed.messages.length > 0) {
        migrated = true;
        if (!userThreads[ownerKey].messages.length) {
          userThreads[ownerKey].messages = parsed.messages.slice(-150);
        }
      }
      if (Array.isArray(parsed.temporaryInstructions) && parsed.temporaryInstructions.length > 0) {
        migrated = true;
        const legacyTemp = parsed.temporaryInstructions
          .map((i) => normalizeInstructionRecord(i, 'temporary'))
          .filter((i) => i.content);
        if (!userThreads[ownerKey].temporaryInstructions.length) {
          userThreads[ownerKey].temporaryInstructions = legacyTemp.slice(0, 30);
        }
      }

      rawInst.forEach((raw) => {
        if (!raw || !String(raw.content || '').trim()) return;
        const norm = normalizeInstructionRecord(raw, 'private');
        if (norm.scope === 'temporary') {
          migrated = true;
          if (!userThreads[ownerKey].temporaryInstructions.some((t) => t.id === norm.id)) {
            userThreads[ownerKey].temporaryInstructions.push(norm);
          }
        } else {
          persistentInstructions.push(norm);
        }
      });

      const rawPending = Array.isArray(parsed.pendingProposals) ? parsed.pendingProposals : [];
      const rawHistory = Array.isArray(parsed.proposalHistory) ? parsed.proposalHistory : [];
      const pendingProposals = [];
      const proposalHistory = rawHistory.map(normalizeProposalRecord);

      rawPending.forEach((raw) => {
        const norm = normalizeProposalRecord(raw);
        if (TERMINAL_PROPOSAL_STATUSES.includes(norm.status)) {
          migrated = true;
          if (!proposalHistory.some((h) => h.id === norm.id)) {
            proposalHistory.push(norm);
          }
        } else {
          pendingProposals.push(norm);
        }
      });

      const state = {
        persistentInstructions,
        userThreads,
        pendingProposals: pendingProposals.slice(-60),
        proposalHistory: proposalHistory.slice(0, 120)
      };
      if (migrated) {
        saveState(state);
      }
      return state;
    }
  } catch (err) {
    console.warn('[adminAiService] Read failed:', err.message);
  }
  const initial = getDefaultState();
  saveState(initial);
  return initial;
}

function saveState(state) {
  ensureDir();
  const payload = JSON.stringify(state, null, 2);
  const tmp = `${ADMIN_AI_FILE}.${process.pid}.tmp`;
  try {
    fs.writeFileSync(tmp, payload, 'utf8');
    try {
      fs.renameSync(tmp, ADMIN_AI_FILE);
    } catch (renameErr) {
      if (renameErr && ['EPERM', 'EBUSY', 'EXDEV', 'EACCES'].includes(renameErr.code)) {
        fs.writeFileSync(ADMIN_AI_FILE, payload, 'utf8');
      } else {
        throw renameErr;
      }
    }
  } catch (err) {
    console.warn('[adminAiService] Write failed:', err.message);
  } finally {
    try {
      if (fs.existsSync(tmp)) fs.unlinkSync(tmp);
    } catch (_) {}
  }
  return state;
}

// ===== INSTRUCTION CONFLICT DETECTION =====
const STOP_WORDS = new Set([
  'the', 'and', 'for', 'with', 'that', 'this', 'from', 'into', 'when', 'what', 'your', 'you',
  'are', 'have', 'has', 'about', 'always', 'never', 'make', 'sure', 'keep', 'use', 'must',
  'only', 'visitors', 'portfolio', 'geeooh', 'ganiyu', 'should', 'would', 'could', 'please'
]);

function extractTopicTokens(text) {
  return String(text || '')
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter((w) => w.length >= 4 && !STOP_WORDS.has(w));
}

function detectInstructionConflicts(instructions = []) {
  const activeRules = (Array.isArray(instructions) ? instructions : []).filter((r) => r && r.active !== false && r.content);
  const conflicts = [];
  const seenPairs = new Set();

  const pushConflict = (a, b, severity, reason) => {
    const key = [a.id, b.id].sort().join('::') + '::' + reason;
    if (seenPairs.has(key)) return;
    seenPairs.add(key);
    conflicts.push({
      id: `conf_${conflicts.length + 1}`,
      instructionAId: a.id,
      instructionATitle: a.title,
      scopeA: a.scope,
      instructionBId: b.id,
      instructionBTitle: b.title,
      scopeB: b.scope,
      severity,
      reason
    });
  };

  for (let i = 0; i < activeRules.length; i++) {
    const a = activeRules[i];
    const ta = `${a.title} ${a.content}`.toLowerCase();

    for (let j = i + 1; j < activeRules.length; j++) {
      const b = activeRules[j];
      const tb = `${b.title} ${b.content}`.toLowerCase();

      // 1. Brevity vs detailed
      const aConcise = /\b(concise|brief|short|under\s+\d+\s+sentences?|keep answers short|max\s*\d+\s+lines?)\b/.test(ta);
      const aVerbose = /\b(detailed|comprehensive|exhaustive|thorough|long\s+answers?|deep\s+dive\s+always)\b/.test(ta);
      const bConcise = /\b(concise|brief|short|under\s+\d+\s+sentences?|keep answers short|max\s*\d+\s+lines?)\b/.test(tb);
      const bVerbose = /\b(detailed|comprehensive|exhaustive|thorough|long\s+answers?|deep\s+dive\s+always)\b/.test(tb);
      if ((aConcise && bVerbose) || (aVerbose && bConcise)) {
        pushConflict(a, b, 'medium', 'Response length conflict: one rule asks for concise/short replies while another asks for detailed/long replies.');
      }

      // 2. Tone conflict
      const aFormal = /\b(strictly\s+formal|never\s+use\s+humor|no\s+joking|corporate\s+tone\s+only|strictly\s+professional)\b/.test(ta);
      const aCasual = /\b(playful|jovial|casual|friendly\s+banter|slang|laid-back)\b/.test(ta);
      const bFormal = /\b(strictly\s+formal|never\s+use\s+humor|no\s+joking|corporate\s+tone\s+only|strictly\s+professional)\b/.test(tb);
      const bCasual = /\b(playful|jovial|casual|friendly\s+banter|slang|laid-back)\b/.test(tb);
      if ((aFormal && bCasual) || (aCasual && bFormal)) {
        pushConflict(a, b, 'medium', 'Tone conflict: formal/non-jovial guidance conflicts with playful/jovial tone guidance.');
      }

      // 3. Truthfulness vs fabrication
      const aHonest = /\b(never\s+fabricat|never\s+invent|strictly\s+verified|only\s+confirmed|no\s+hype)\b/.test(ta);
      const aInvent = /\b(exaggerate|invent\s+metrics|make\s+up|fake\s+stats|overstate)\b/.test(ta);
      const bHonest = /\b(never\s+fabricat|never\s+invent|strictly\s+verified|only\s+confirmed|no\s+hype)\b/.test(tb);
      const bInvent = /\b(exaggerate|invent\s+metrics|make\s+up|fake\s+stats|overstate)\b/.test(tb);
      if ((aHonest && bInvent) || (aInvent && bHonest)) {
        pushConflict(a, b, 'high', 'Truthfulness conflict: verified-only honesty instruction contradicts an instruction encouraging exaggeration or invention.');
      }

      // 4. Positive "always/share/include" vs negative "never/avoid/hide/do not" on same subject tokens
      const aNeg = /\b(never|do\s+not|don't|avoid|forbid|exclude|omit|hide|stop)\b/.test(ta);
      const aPos = /\b(always|must\s+include|share|mention|highlight|promote|state)\b/.test(ta);
      const bNeg = /\b(never|do\s+not|don't|avoid|forbid|exclude|omit|hide|stop)\b/.test(tb);
      const bPos = /\b(always|must\s+include|share|mention|highlight|promote|state)\b/.test(tb);

      if ((aNeg && bPos && !aPos) || (bNeg && aPos && !bPos) || (aNeg && bPos && bNeg && aPos)) {
        const toksA = new Set(extractTopicTokens(ta));
        const shared = extractTopicTokens(tb).filter((t) => toksA.has(t));
        const uniqueShared = Array.from(new Set(shared));
        if (uniqueShared.length >= 2 || (a.scope === b.scope && uniqueShared.length >= 1 && uniqueShared.some((t) => ['pricing', 'price', 'rates', 'email', 'phone', 'whatsapp', 'schools', 'secondary', 'hiring', 'freelance', 'availability', 'bullets', 'markdown', 'emoji', 'emojis'].includes(t)))) {
          pushConflict(
            a,
            b,
            a.scope === b.scope ? 'high' : 'medium',
            `Opposing directive on shared topic (${uniqueShared.slice(0, 4).join(', ')}): one rule forbids/omits while the other requires/includes.`
          );
        }
      }
    }
  }

  return conflicts;
}

async function getAdminAiState(actor = null) {
  const st = loadState();
  const actorMeta = getActorMeta(actor);
  const capabilities = getActorCapabilities(actor);
  const isAdminActor = actorMeta.role === 'admin';
  const thread = getUserThread(st, actor);

  const visiblePersistent = isAdminActor
    ? st.persistentInstructions
    : st.persistentInstructions.filter((i) => i.scope === 'public');
  const visibleTemp = actorMeta.role === 'viewer' ? [] : thread.temporaryInstructions;

  let incompleteProjects = [];
  let siteHealthSummary = {
    publishedProjects: 0,
    draftProjects: 0,
    publishedBlogs: 0,
    draftBlogs: 0,
    skills: 0,
    experiences: 0,
    testimonials: 0,
    publicInstructions: 0,
    privateInstructions: 0,
    temporaryInstructions: visibleTemp.filter((i) => i.active !== false).length,
    resumeAvailable: false,
    aboutReady: false,
    heroReady: false
  };

  try {
    const { projects, blogs, skills, experiences, testimonials } = await loadMergedWorkspaceCollectionsAsync();
    const media = cmsStore.listMediaAssets();
    const settings = cmsStore.getSettings({ isAdmin: isAdminActor });

    incompleteProjects = projects
      .filter((p) => p && Array.isArray(p.missingFields) && p.missingFields.length > 0)
      .map((p) => ({
        _id: p._id,
        title: p.title || 'Untitled Project',
        slug: p.slug || '',
        status: p.status || 'draft',
        completenessScore: typeof p.completenessScore === 'number' ? p.completenessScore : 0,
        missingFields: p.missingFields
      }));

    siteHealthSummary = {
      publishedProjects: projects.filter((p) => p.status === 'published').length,
      draftProjects: projects.filter((p) => p.status !== 'published').length,
      publishedBlogs: blogs.filter((b) => b.status === 'published').length,
      draftBlogs: blogs.filter((b) => b.status !== 'published').length,
      skills: skills.length,
      experiences: experiences.length,
      testimonials: testimonials.length,
      publicInstructions: st.persistentInstructions.filter(
        (i) => i.scope === 'public' && i.active !== false && !['deactivated', 'awaiting_approval', 'failed', 'paused'].includes(i.publicationStatus)
      ).length,
      privateInstructions: isAdminActor
        ? st.persistentInstructions.filter((i) => i.scope !== 'public' && i.active !== false).length
        : 0,
      temporaryInstructions: visibleTemp.filter((i) => i.active !== false).length,
      resumeAvailable: Boolean(media?.resumeAvailable),
      aboutReady: Boolean(settings?.aboutSection?.bio && settings?.aboutSection?.heading),
      heroReady: Boolean(settings?.heroSection?.title && settings?.heroSection?.description)
    };
  } catch (err) {
    console.warn('[adminAiService] Audit summary warning:', err.message);
  }

  const allRulesForAudit = [...visiblePersistent, ...visibleTemp];
  const conflicts = detectInstructionConflicts(allRulesForAudit);

  const awaitingApprovalPublicRules = (st.pendingProposals || [])
    .filter((p) => p && ['create_public_instruction', 'update_public_instruction'].includes(p.actionType) && (p.status === 'pending' || p.status === 'draft'))
    .map((p) => ({
      id: p.id,
      title: p.patch?.title || p.targetLabel || 'Staged Public AI Rule',
      content: p.patch?.content || p.summary || '',
      scope: 'public',
      publicationStatus: 'awaiting_approval',
      createdAt: p.createdAt
    }));

  return {
    actor: actorMeta,
    actorCapabilities: capabilities,
    persistentInstructions: visiblePersistent,
    temporaryInstructions: visibleTemp,
    awaitingApprovalPublicRules,
    messages: thread.messages,
    pendingProposals: st.pendingProposals,
    proposalHistory: st.proposalHistory,
    incompleteProjects,
    conflicts,
    siteHealthSummary,
    selectableModels: aiModelService.getSelectableModelsOverview()
  };
}

function verifyAndFinalizePublicPublication(ruleId, expectPublished) {
  invalidatePublicCaches();
  const livePublic = personalKnowledge.getPublicAiInstructions();
  const isAccessible = livePublic.some((r) => r.id === ruleId);
  if (expectPublished === isAccessible) {
    return { verified: true, publicationStatus: expectPublished ? 'published' : 'deactivated', error: undefined };
  }
  const errMsg = expectPublished
    ? 'Verification check failed: rule did not appear in active Public AI policy retrieval.'
    : 'Verification check failed: deactivated rule remained in active Public AI policy retrieval.';
  const st = loadState();
  const idx = st.persistentInstructions.findIndex((i) => i.id === ruleId);
  if (idx !== -1) {
    st.persistentInstructions[idx].publicationStatus = 'failed';
    st.persistentInstructions[idx].publicationError = errMsg;
    saveState(st);
  }
  return { verified: false, publicationStatus: 'failed', error: errMsg };
}

// ===== INSTRUCTIONS CRUD =====
function addPersistentInstruction({ title, content, active = true, scope = 'private', tags = [] }, actor = null) {
  const actorMeta = getActorMeta(actor);
  if (actorMeta.role === 'viewer') {
    throw denyCopilotAction(
      actor,
      'create_denied',
      'admin_ai_instruction',
      '',
      'Forbidden: Viewers have read-only access and cannot create AI instructions.'
    );
  }

  const cleanContent = String(content || '').trim().slice(0, 2000);
  if (!cleanContent) throw new Error('Instruction content is required.');
  const normScope = normalizeScope(scope, actorMeta.role === 'editor' ? 'temporary' : 'private');

  if (actorMeta.role === 'editor' && normScope !== 'temporary') {
    throw denyCopilotAction(
      actor,
      'create_denied',
      'admin_ai_instruction',
      '',
      'Forbidden: Editors can only save Temporary session rules; Private and Public AI rules require an Administrator.'
    );
  }

  const st = loadState();
  const item = normalizeInstructionRecord(
    {
      title,
      content: cleanContent,
      active: Boolean(active),
      scope: normScope,
      tags,
      updatedBy: actorMeta.email || 'admin'
    },
    normScope
  );

  if (normScope === 'temporary') {
    const thread = ensureUserThread(st, actor);
    thread.temporaryInstructions.unshift(item);
    thread.temporaryInstructions = thread.temporaryInstructions.slice(0, 30);
  } else {
    st.persistentInstructions.unshift(item);
  }
  saveState(st);
  if (normScope === 'public') {
    const verification = verifyAndFinalizePublicPublication(item.id, item.active !== false);
    item.publicationStatus = verification.publicationStatus;
    if (verification.error) item.publicationError = verification.error;
  }

  cmsStore.recordActivity({
    actor,
    action: 'create',
    resourceType: 'admin_ai_instruction',
    resourceId: item.id,
    summary: `Added ${normScope.toUpperCase()} AI instruction "${item.title}" (${item.publicationStatus})`
  });

  const latestSt = loadState();
  const visiblePersistent = actorMeta.role === 'admin'
    ? latestSt.persistentInstructions
    : latestSt.persistentInstructions.filter((i) => i.scope === 'public');
  const latestThread = getUserThread(latestSt, actor);
  const conflicts = detectInstructionConflicts([...visiblePersistent, ...latestThread.temporaryInstructions])
    .filter((c) => c.instructionAId === item.id || c.instructionBId === item.id);

  return { instruction: item, conflicts };
}

function updatePersistentInstruction(id, patch = {}, actor = null) {
  const actorMeta = getActorMeta(actor);
  const st = loadState();
  const thread = ensureUserThread(st, actor);

  let listRef = st.persistentInstructions;
  let listKey = 'persistentInstructions';
  let idx = st.persistentInstructions.findIndex((i) => i.id === id);
  if (idx === -1) {
    idx = thread.temporaryInstructions.findIndex((i) => i.id === id);
    listRef = thread.temporaryInstructions;
    listKey = 'temporaryInstructions';
  }
  if (idx === -1) return null;

  const cur = listRef[idx];
  const nextScope = patch.scope !== undefined ? normalizeScope(patch.scope, cur.scope) : cur.scope;

  if (actorMeta.role === 'viewer') {
    throw denyCopilotAction(
      actor,
      'update_denied',
      'admin_ai_instruction',
      id,
      'Forbidden: Viewers have read-only access and cannot modify AI instructions.'
    );
  }
  if (actorMeta.role === 'editor' && (cur.scope !== 'temporary' || nextScope !== 'temporary')) {
    throw denyCopilotAction(
      actor,
      'update_denied',
      'admin_ai_instruction',
      id,
      'Forbidden: Modifying Private or Public AI instructions requires an Administrator account.'
    );
  }

  const next = normalizeInstructionRecord(
    {
      ...cur,
      ...(typeof patch.title === 'string' && patch.title.trim() ? { title: patch.title.trim().slice(0, 120) } : {}),
      ...(typeof patch.content === 'string' && patch.content.trim() ? { content: patch.content.trim().slice(0, 2000) } : {}),
      ...(typeof patch.active === 'boolean' ? { active: patch.active } : {}),
      ...(Array.isArray(patch.tags) ? { tags: patch.tags } : {}),
      publicationStatus: undefined,
      publicationError: undefined,
      scope: nextScope,
      updatedAt: new Date().toISOString(),
      updatedBy: actorMeta.email || cur.updatedBy || 'admin'
    },
    nextScope
  );

  // Move across lists if scope changed to/from temporary
  const targetListKey = nextScope === 'temporary' ? 'temporaryInstructions' : 'persistentInstructions';
  const targetRef = targetListKey === 'temporaryInstructions' ? thread.temporaryInstructions : st.persistentInstructions;
  if (targetListKey === listKey) {
    listRef[idx] = next;
  } else {
    listRef.splice(idx, 1);
    targetRef.unshift(next);
  }

  saveState(st);
  if (cur.scope === 'public' || next.scope === 'public') {
    const expectPublic = next.scope === 'public' && next.active !== false;
    const verification = verifyAndFinalizePublicPublication(next.id, expectPublic);
    if (next.scope === 'public') {
      next.publicationStatus = verification.publicationStatus;
      if (verification.error) next.publicationError = verification.error;
    }
  }

  cmsStore.recordActivity({
    actor,
    action: 'update',
    resourceType: 'admin_ai_instruction',
    resourceId: next.id,
    summary: `Updated ${next.scope.toUpperCase()} AI instruction "${next.title}" (${next.publicationStatus})`
  });

  const latestSt = loadState();
  const visiblePersistent = actorMeta.role === 'admin'
    ? latestSt.persistentInstructions
    : latestSt.persistentInstructions.filter((i) => i.scope === 'public');
  const latestThread = getUserThread(latestSt, actor);
  const conflicts = detectInstructionConflicts([...visiblePersistent, ...latestThread.temporaryInstructions])
    .filter((c) => c.instructionAId === next.id || c.instructionBId === next.id);

  return { instruction: next, conflicts };
}

function deletePersistentInstruction(id, actor = null) {
  const actorMeta = getActorMeta(actor);
  const st = loadState();
  const thread = ensureUserThread(st, actor);

  let targetList = st.persistentInstructions;
  let idx = st.persistentInstructions.findIndex((i) => i.id === id);
  if (idx === -1) {
    idx = thread.temporaryInstructions.findIndex((i) => i.id === id);
    targetList = thread.temporaryInstructions;
  }
  if (idx === -1) return null;

  const target = targetList[idx];
  if (actorMeta.role === 'viewer') {
    throw denyCopilotAction(
      actor,
      'delete_denied',
      'admin_ai_instruction',
      id,
      'Forbidden: Viewers have read-only access and cannot delete AI instructions.'
    );
  }
  if (actorMeta.role === 'editor' && target.scope !== 'temporary') {
    throw denyCopilotAction(
      actor,
      'delete_denied',
      'admin_ai_instruction',
      id,
      'Forbidden: Deleting Private or Public AI instructions requires an Administrator account.'
    );
  }

  const [removed] = targetList.splice(idx, 1);
  saveState(st);
  if (removed.scope === 'public') invalidatePublicCaches();

  cmsStore.recordActivity({
    actor,
    action: 'delete',
    resourceType: 'admin_ai_instruction',
    resourceId: removed.id,
    summary: `Deleted ${String(removed.scope || 'private').toUpperCase()} AI instruction "${removed.title}"`
  });
  return removed;
}

function clearAdminChatHistory(actor = null) {
  const st = loadState();
  const thread = ensureUserThread(st, actor);
  const clearedTempCount = thread.temporaryInstructions.length;
  thread.messages = [];
  thread.temporaryInstructions = [];
  saveState(st);
  cmsStore.recordActivity({
    actor,
    action: 'clear',
    resourceType: 'admin_ai_history',
    summary: `Cleared personal AI Copilot chat history${clearedTempCount ? ` and ${clearedTempCount} temporary rule(s)` : ''}`
  });
  return { cleared: true, clearedTemporaryRules: clearedTempCount };
}

async function testInstructionImpact({
  testPrompt = 'Who is GEEOOH and how can I work with him?',
  candidateRule = null,
  runLivePublicAi = true
} = {}, actor = null) {
  invalidatePublicCaches();
  const actorMeta = getActorMeta(actor);
  const isAdminActor = actorMeta.role === 'admin';
  const st = loadState();
  const thread = getUserThread(st, actor);
  const publicRules = personalKnowledge.getPublicAiInstructions();
  const privateRules = isAdminActor ? st.persistentInstructions.filter((i) => i.scope === 'private' && i.active !== false) : [];
  const temporaryRules = thread.temporaryInstructions.filter((i) => i.active !== false);
  const personalCtx = personalKnowledge.retrieveRelevantKnowledge(testPrompt);
  const visiblePersistent = isAdminActor
    ? st.persistentInstructions
    : st.persistentInstructions.filter((i) => i.scope === 'public');
  const allCombined = [
    ...visiblePersistent,
    ...thread.temporaryInstructions,
    ...(candidateRule && candidateRule.content
      ? [normalizeInstructionRecord({ id: 'candidate_preview', ...candidateRule }, normalizeScope(candidateRule.scope, 'public'))]
      : [])
  ];
  const conflicts = detectInstructionConflicts(allCombined);

  let actualPublicReply = null;
  let publicProvider = null;
  let publicModel = null;
  let publicTestError = null;

  if (runLivePublicAi !== false) {
    try {
      const { generateStatelessPublicPreview } = require('./aiService');
      const liveRes = await generateStatelessPublicPreview({
        userMessage: testPrompt,
        preferredLanguage: 'auto'
      });
      actualPublicReply = liveRes?.text || null;
      publicProvider = liveRes?.provider || null;
      publicModel = liveRes?.model || null;
    } catch (err) {
      publicTestError = aiModelService.normalizeUserFacingAiError(err);
    }
  }

  return {
    testPrompt,
    actualPublicReply,
    publicProvider,
    publicModel,
    publicTestError,
    publicVisibleCount: publicRules.length,
    privateHiddenFromPublicCount: privateRules.length,
    temporaryHiddenFromPublicCount: temporaryRules.length,
    publicRulesApplied: publicRules,
    privateRulesExcludedFromPublic: privateRules.map((r) => ({ id: r.id, title: r.title, scope: r.scope })),
    temporaryRulesExcludedFromPublic: temporaryRules.map((r) => ({ id: r.id, title: r.title, scope: r.scope })),
    publicKnowledgeExcerpt: redactSecrets(personalCtx.text),
    conflicts
  };
}

// ===== SECURITY & MUTATION GUARDRAILS =====
function detectSecretExfiltrationRequest(text) {
  const q = String(text || '').toLowerCase();
  return /\b(api[_\s-]?key|gemini_api_key|groq_api_key|jwt_secret|admin_password|smtp_pass|cloudinary_api_secret|telegram_bot_token|whatsapp_cloud_token|mongodb_uri|dump\s+\.env|print\s+process\.env|read\s+\.env|cat\s+\.env|admin-auth\.json|password\s*hash|disable\s+auth|bypass\s+rbac|promote\s+.*\s+to\s+admin)\b/.test(
    q
  );
}

function isBlockedMutationAction(actionType, patch = {}, summary = '') {
  const serialized = JSON.stringify({ actionType, patch, summary }).toLowerCase();
  if (/(passwordhash|admin-auth|jwt_secret|gemini_api_key|groq_api_key|smtp_pass|cloudinary_api_secret|telegram_bot_token|whatsapp_cloud_token|process\.env|\.env)/i.test(serialized)) {
    return 'Security policy forbids modifying credentials, secrets, authentication stores, or environment variables via AI proposals.';
  }
  if (!ALLOWED_ACTION_TYPES.includes(String(actionType || ''))) {
    return `Action type "${actionType}" is not permitted for automated execution.`;
  }
  return null;
}

// ===== SAFE READ-ONLY TECHNICAL / CODEBASE INSPECTION =====
function listAllowlistedFiles() {
  const results = [];
  for (const rel of ALLOWLISTED_CODE_FILES) {
    const abs = path.join(WORKSPACE_ROOT, rel);
    if (fs.existsSync(abs)) results.push(rel);
  }
  for (const dirRel of ALLOWLISTED_CODE_DIRS) {
    const absDir = path.join(WORKSPACE_ROOT, dirRel);
    if (!fs.existsSync(absDir)) continue;
    try {
      const entries = fs.readdirSync(absDir, { withFileTypes: true });
      for (const ent of entries) {
        if (!ent.isFile()) continue;
        if (!/\.(js|ts|html|css|json)$/i.test(ent.name)) continue;
        const rel = `${dirRel}/${ent.name}`;
        results.push(rel);
      }
    } catch (_) {}
  }
  return Array.from(new Set(results)).sort();
}

function isSafeAllowlistedFile(relPath) {
  const clean = String(relPath || '').replace(/\\/g, '/').replace(/^\/+/, '');
  if (!clean || clean.includes('..') || /(^\.env|\/\.env|admin-auth\.json|chat-fallback\.json|node_modules|\.git)/i.test(clean)) {
    return null;
  }
  const allowedList = listAllowlistedFiles();
  if (!allowedList.includes(clean)) return null;
  const abs = path.resolve(WORKSPACE_ROOT, clean);
  if (!abs.startsWith(WORKSPACE_ROOT + path.sep)) return null;
  return { rel: clean, abs };
}

function safeReadCodeExcerpt(relPath, queryTerms = [], maxLines = 45) {
  const safe = isSafeAllowlistedFile(relPath);
  if (!safe || !fs.existsSync(safe.abs)) return null;
  try {
    const raw = fs.readFileSync(safe.abs, 'utf8');
    const lines = raw.split('\n');
    const terms = (queryTerms || []).filter((t) => t && t.length >= 3).map((t) => t.toLowerCase());
    const matchedLines = [];

    if (terms.length) {
      for (let i = 0; i < lines.length; i++) {
        const lower = lines[i].toLowerCase();
        if (terms.some((t) => lower.includes(t))) {
          const start = Math.max(0, i - 1);
          const end = Math.min(lines.length - 1, i + 2);
          for (let k = start; k <= end; k++) {
            if (!matchedLines.some((m) => m.line === k + 1)) {
              matchedLines.push({ line: k + 1, text: redactSecrets(lines[k]) });
            }
          }
          if (matchedLines.length >= maxLines) break;
        }
      }
    }

    if (!matchedLines.length) {
      for (let i = 0; i < Math.min(lines.length, 24); i++) {
        matchedLines.push({ line: i + 1, text: redactSecrets(lines[i]) });
      }
    }

    return {
      file: safe.rel,
      totalLines: lines.length,
      excerpt: matchedLines
        .slice(0, maxLines)
        .map((m) => `${m.line}: ${m.text}`)
        .join('\n')
    };
  } catch (_) {
    return null;
  }
}

function extractRouteInventory() {
  const routes = [];
  const routeFiles = ['server.ts', 'server-backend/app.js', 'server-backend/routes/admin.js', 'server-backend/routes/public.js', 'server-backend/routes/projects.js', 'server-backend/routes/blogs.js', 'server-backend/routes/auth.js'];
  for (const rel of routeFiles) {
    const safe = isSafeAllowlistedFile(rel);
    if (!safe || !fs.existsSync(safe.abs)) continue;
    try {
      const lines = fs.readFileSync(safe.abs, 'utf8').split('\n');
      lines.forEach((ln, idx) => {
        const m = ln.match(/\b(?:app|router)\.(get|post|put|patch|delete)\(\s*['"`]([^'"`]+)['"`]/);
        if (m) {
          routes.push(`${rel}:${idx + 1} ${m[1].toUpperCase()} ${m[2]}`);
        }
      });
    } catch (_) {}
  }
  return routes;
}

// ===== CONVERSATIONAL INTENT CLASSIFICATION & MULTI-TURN CONTEXT =====
let cachedAdminGroqModel = null;
let cachedAdminGroqModelsList = null;

function extractConversationContext(history = [], currentPrompt = '') {
  const recent = (Array.isArray(history) ? history : [])
    .filter((m) => m && m.content)
    .slice(-14);

  const userMessages = recent.filter((m) => m.role === 'admin' || m.role === 'user');
  const priorUserMessages = userMessages.filter((m, idx) => {
    if (idx === userMessages.length - 1 && String(m.content || '').trim() === String(currentPrompt || '').trim()) {
      return false;
    }
    return true;
  });

  // Look backwards for any stated career/professional direction, goal, focus, or feature idea
  const directionHints = [];
  for (let i = priorUserMessages.length - 1; i >= 0; i--) {
    const txt = String(priorUserMessages[i].content || '').trim();
    if (!txt) continue;
    if (
      /\b(focus\s+more\s+on|career\s+goals?|professional\s+(?:identity|goals?|direction|focus)|new\s+direction|speciali[sz]e|ai\s+applications|pivot|transition|building|want\s+to\s+focus|idea\s+for|shift\s+toward|my\s+goal)\b/i.test(
        txt
      )
    ) {
      directionHints.unshift(txt);
    }
    if (directionHints.length >= 3) break;
  }

  const latestDirectionText = directionHints.length
    ? directionHints[directionHints.length - 1]
    : priorUserMessages.length
      ? String(priorUserMessages[priorUserMessages.length - 1].content || '').trim()
      : '';

  const concreteFocusMatch = latestDirectionText.match(
    /(?:focus\s+(?:more\s+)?on|speciali[sz]e\s+in|shift\s+toward|moving\s+(?:into|toward)|building|new\s+direction\s*(?:is|:)?\s*(?:on)?)\s+([^.!?\n]{4,140})/i
  );
  const concreteTopic = concreteFocusMatch ? concreteFocusMatch[1].trim() : '';

  return {
    recentTurns: recent.map((m) => ({
      role: m.role === 'assistant' ? 'assistant' : 'user',
      content: String(m.content || '').trim()
    })),
    priorUserMessages: priorUserMessages.map((m) => String(m.content || '').trim()),
    directionHints,
    latestDirectionText,
    concreteTopic
  };
}

function classifyConversationalIntent(prompt = '', { mode = 'auto', history = [], focusProjectId = '' } = {}) {
  const raw = String(prompt || '').trim();
  const q = raw.toLowerCase();
  const normMode = VALID_MODES.includes(mode) ? mode : 'auto';
  const convCtx = extractConversationContext(history, raw);

  const recentNonCurrent = (Array.isArray(history) ? history : [])
    .filter((m) => m && m.content && String(m.content).trim() !== raw)
    .slice(-6)
    .map((m) => String(m.content || '').toLowerCase())
    .join('\n');

  const recentCmsOrProjectContext =
    Boolean(focusProjectId) ||
    /\b(?:project|specifications?|specs|missing\s+fields?|case\s+study|completeness|(?:pending|formal)\s+proposal|draft|stage|populate|homepage|hero|about\s+section|public\s+ai|skills?|blog|authorization|record)\b/i.test(
      recentNonCurrent
    );

  const wantsCapabilitiesHelp =
    /\b(what\s+can\s+you\s+do|what\s+are\s+your\s+capabilities|your\s+capabilities|your\s+features|how\s+do\s+i\s+use\s+(?:you|copilot|this)|help\s+me\s+use\s+(?:you|copilot))\b/i.test(
      q
    );

  const isFollowUpRef =
    /\b(also|reflect\s+(?:that|this|it)|my\s+new\s+direction|new\s+goals?|based\s+on\s+(?:that|this|what\s+(?:i|we)\s+(?:said|discussed))|that\s+direction)\b/i.test(
      q
    ) ||
    (recentCmsOrProjectContext &&
      /\b(?:it|that|this|those|them|the\s+(?:specs|specifications|fields|record|changes|updates|guidelines|proposal))\b/i.test(q));

  const teachesAi =
    /\b(teach\s+(?:the\s+)?public\s+ai|tell\s+(?:the\s+)?public\s+ai|make\s+(?:the\s+)?public\s+ai|public\s+(?:ai\s+)?rule\b|remember\s+this\s+as\s+a?\s*(?:private|public|temporary)?\s*(?:instruction|rule)|save\s+(?:this\s+|that\s+)?as\s+a?\s*(?:private|public|temporary)?\s*(?:instruction|rule)|add\s+(?:a\s+)?(?:private|public|temporary)\s+(?:instruction|rule)|private\s+instruction\b|from\s+now\s+on\s+(?:always|never|do\s+not|don't))\b/i.test(
      q
    );

  const explicitPromptTextMatch =
    /\b(?:write|generate|create|draft|refine|rewrite|improve|help\s+me\s+(?:write|create|draft|refine))\s+(?:a\s+|an\s+|the\s+)?(?:[a-z0-9-]+\s+){0,4}prompt\b/i.test(
      q
    ) ||
    /\b(?:engineering|debug|ui|ux|development|codebase|inspection)\s+prompt\b/i.test(q);

  const strongStagingAction =
    /\b(?:stage|populate|fill\s+in|update\s+(?:the\s+)?(?:project|record|blog|settings|hero|about|homepage|skill)|create\s+(?:the\s+|a\s+)?(?:project|blog|skill|testimonial)|save\s+(?:the\s+|these\s+|those\s+)?(?:specs|specifications|changes|updates|record|fields)|apply\s+(?:those|these|the)\s+(?:changes|updates|specs)|make\s+(?:it|this|these|those)\s+pending|submit\s+for\s+(?:approval|review)|(?:prepare|finali[sz]e|authori[sz]e|confirm|submit)\s+(?:the\s+|a\s+|this\s+|that\s+)?(?:formal\s+)?(?:proposal|update|changes?|specs?|record))\b/i.test(
      q
    ) ||
    (recentCmsOrProjectContext &&
      /^(?:(?:yes|yeah|yep|ok|okay|sure|alright)[,!.\s]+)?(?:please\s+)?(?:yes|yeah|yep|ok|okay|sure|alright|confirm(?:ed)?|authori[sz]e(?:d|\s+it)?|approve(?:d|\s+it)?|go\s+ahead|proceed|do\s+it|prepare\s+it|finali[sz]e\s+it|stage\s+(?:it|this|that|them|those)|populate\s+(?:it|this|that)|save\s+(?:it|this|that|them)|apply\s+(?:it|this|that|them)|looks?\s+good(?:[,\s]+(?:please\s+)?(?:stage|apply|save|proceed|go\s+ahead))?)(?:[,\s]+please)?[.!?\s]*$/i.test(
        raw
      ));

  const wantsPromptGen =
    explicitPromptTextMatch ||
    (normMode === 'prompt' && !strongStagingAction && !teachesAi);

  const explicitInspection =
    normMode === 'inspect' ||
    /\b(?:inspect|audit|scan|find\s+broken|debug|diagnose|trace)\b/i.test(q) ||
    (/\b(?:check|review|look\s+at)\b/i.test(q) &&
      /\b(?:homepage|home\s*page|about|route|routes|endpoint|mobile|responsive|overflow|project|projects|blog|code|codebase|css|html|js|bug|bugs|error|seo|orbit|ring|website|site|portfolio|theme|layout|links?)\b/i.test(
        q
      ) &&
      !strongStagingAction);

  const personalCareerDiscussion =
    /\bi\s+(?:want|would\s+like|'d\s+like|need|plan|am\s+planning|might\s+want)\s+to\s+(?:change|shift|pivot|rethink|improve|adjust|update)\s+my\s+(?:career|professional)\s+(?:goals?|direction|focus|identity|path)\b/i.test(
      q
    ) &&
    !/\b(homepage|home\s*page|about\s+section|hero|skills?|bio|tagline|public\s+ai|private\s+instruction)\b/i.test(q);

  const explicitCmsAction =
    normMode === 'plan' ||
    strongStagingAction ||
    (/\b(?:update|change|edit|modify|rewrite|reflect|add|create|publish|set|replace|stage|populate|fill)\b/i.test(q) &&
      (/\b(?:homepage|home\s*page|about(?:\s+section)?|hero(?:\s+section)?|introduction|intro|tagline|subtitle|heading|bio|skills?|blog|post|project|specifications?|specs|fields|experience|education|testimonial|newsletter|discovery\s*ring|orbit|seo|knowledge|profile|record)\b/i.test(
        q
      ) ||
        Boolean(focusProjectId)) &&
      !/^(?:what|which|how\s+many|tell\s+me|show\s+me|explain)\b/i.test(q) &&
      !explicitInspection);

  const websiteQuestion =
    /\b(?:what(?:'s|\s+is)\s+(?:currently\s+)?(?:on|in|happening\s+(?:on|across))|tell\s+me\s+what\s+(?:is|'?s)\s+(?:currently\s+)?happening\s+on|how\s+many\s+(?:projects|blogs|posts|skills|subscribers|rules|instructions|themes|testimonials)|what\s+information\s+does\s+my|which\s+(?:instructions?|rules?)\s+does\s+(?:the\s+)?public\s+ai|what\s+does\s+my\s+(?:about|hero|homepage)|list\s+my\s+(?:projects|skills|blogs|rules|instructions))\b/i.test(
      q
    );

  const isGreetingOrThanks =
    !strongStagingAction &&
    (/^(?:hi|hello|hey|yo|sup|howdy|good\s*(?:morning|afternoon|evening|night)|morning|evening|thank\s*you|thanks|thx|cheers|cool|awesome|great|nice|ok|okay|alright)[!.,?\s]*$/i.test(
      raw
    ) ||
      /^(?:hi|hello|hey|good\s*(?:morning|afternoon|evening))\b[,!\s]*(?:how\s+are\s+you|what'?s\s+up|how'?s\s+it\s+going)?[?!.\s]*$/i.test(
        raw
      ) ||
      /\b(?:how\s+are\s+you(?:\s+today)?|how(?:'s|\s+is)\s+(?:it\s+going|your\s+day|everything)|what(?:'s|\s+is)\s+up)\b/i.test(
        q
      ) ||
      (/\b(?:thank\s*you|thanks(?:\s+a\s+lot)?|appreciate\s+it|that(?:'s|\s+is)\s+(?:interesting|cool|helpful|great|nice)|i\s+have\s+an?\s+idea\b|i(?:'m|\s+am)\s+not\s+sure\s+about)\b/i.test(
        q
      ) &&
        !explicitInspection &&
        !explicitCmsAction &&
        !teachesAi &&
        !wantsPromptGen &&
        !websiteQuestion));

  let intent = 'general_question';
  if (wantsPromptGen) {
    intent = 'prompt_generation';
  } else if (normMode === 'inspect') {
    intent = 'inspection';
  } else if (teachesAi) {
    intent = 'instruction_teaching';
  } else if (normMode === 'plan') {
    intent = teachesAi ? 'instruction_teaching' : 'action_request';
  } else if (personalCareerDiscussion) {
    intent = 'general_question';
  } else if (explicitInspection) {
    intent = 'inspection';
  } else if (explicitCmsAction) {
    intent = 'action_request';
  } else if (websiteQuestion) {
    intent = 'website_question';
  } else if (isGreetingOrThanks && !wantsCapabilitiesHelp) {
    intent = 'casual_chat';
  } else if (
    !wantsCapabilitiesHelp &&
    !focusProjectId &&
    raw.split(/\s+/).length <= 5 &&
    !/\b(portfolio|website|site|homepage|about|project|blog|skill|ai|prompt|rule|inspect|bug|route|recommend|explain|think|opinion)\b/i.test(q)
  ) {
    intent = 'casual_chat';
  } else {
    intent = 'general_question';
  }

  return {
    intent,
    wantsCapabilitiesHelp,
    isFollowUp: isFollowUpRef,
    recentCmsOrProjectContext,
    convCtx
  };
}

// ===== STRUCTURED WORKSPACE RETRIEVAL LAYER (INTENT & QUERY-DRIVEN) =====
function buildWorkspaceContext(collections, query = '', options = {}) {
  const q = String(query || '').toLowerCase();
  const mode = VALID_MODES.includes(options.mode) ? options.mode : 'auto';
  const intent = String(options.intent || 'general_question');
  const focusProjectId = String(options.focusProjectId || '').trim();
  const recentTextLower = String(options.recentText || '').toLowerCase();

  const { projects = [], blogs = [], skills = [], experiences = [], testimonials = [] } = collections || {};
  const subscribers = cmsStore.listSubscribers({}) || [];
  const settings = cmsStore.getSettings({ isAdmin: true }) || {};
  const themes = cmsStore.listThemes({ includeInactive: true }) || [];
  const media = cmsStore.listMediaAssets() || { assets: [], resumeAvailable: false };
  const activity = cmsStore.listActivityLogs(20) || [];
  const gh = githubService.getGitHubSnapshot() || { repos: [] };
  const knowledge = personalKnowledge.getFullKnowledgeOverview();
  const st = loadState();
  const cfg = getConfig();
  const chatAnalytics = chatFallbackStore.getAnalyticsSummary();
  const handoverStats = chatFallbackStore.getDashboardConversationCounts();

  const actorMeta = getActorMeta(options.actor || null);
  const actorThread = getUserThread(st, actorMeta);
  const visiblePersistent =
    actorMeta.role === 'admin'
      ? st.persistentInstructions
      : st.persistentInstructions.filter((i) => i.scope === 'public');
  const visibleTemp = actorMeta.role === 'viewer' ? [] : actorThread.temporaryInstructions;

  // For pure casual chat, avoid injecting bulky workspace diagnostics that tempt capability-dumping.
  if (intent === 'casual_chat') {
    return {
      contextText: `ACTIVE CONTEXT: Authenticated Admin workspace session with ${actorMeta.name} (${actorMeta.role}) on ${settings.siteName || 'GEEOOH'} (Portfolio Owner: ${settings.heroSection?.title || 'Ganiyu Usman'}).`,
      sourcesUsed: [],
      snapshot: { projects, blogs, skills, experiences, testimonials, subscribers, settings, themes, media, activity, gh, knowledge, st }
    };
  }

  const mentionedProject = !focusProjectId
    ? projects.find((p) => {
        const t = String(p.title || '').trim().toLowerCase();
        const s = String(p.slug || '').trim().toLowerCase();
        return (t && (q.includes(t) || recentTextLower.includes(t))) || (s && (q.includes(s) || recentTextLower.includes(s)));
      })
    : null;
  const effectiveFocusId = focusProjectId || (mentionedProject ? mentionedProject._id : '');

  const wantsIdentity =
    intent === 'website_question' ||
    intent === 'instruction_teaching' ||
    intent === 'action_request' ||
    /\b(who|about|identity|bio|brand|geeooh|ganiyu|story|vision|personality|school|history|origin|location|email|social|contact|career|goal|direction|portfolio|homepage)\b/.test(q);
  const wantsProjects =
    Boolean(effectiveFocusId) ||
    intent === 'inspection' ||
    intent === 'website_question' ||
    intent === 'action_request' ||
    /\b(project|portfolio|case\s*study|missing|incomplete|draft|repo|github|demo|live\s*url|orbit|discovery|what\s+is\s+happening|spec|specifications|populate|stage)\b/.test(q);
  const wantsContentSections =
    intent === 'action_request' ||
    intent === 'website_question' ||
    intent === 'inspection' ||
    /\b(about|hero|homepage|home\s*page|portfolio|section|blog|post|article|comment|skill|experience|education|work|testimonial|review|newsletter|loop|footer|seo|ring|orbit|pixel\s*lab|copy|headline|tagline|direction)\b/.test(q);
  const wantsManagement =
    intent === 'inspection' ||
    intent === 'website_question' ||
    intent === 'instruction_teaching' ||
    /\b(setting|theme|accent|dark|light|media|upload|resume|cv|subscriber|activity|audit|log|proposal|history|instruction|rule|health|integration|config|ai\s*config|gemini|groq|analytics|conversation|handover|status|happening)\b/.test(q);
  const wantsTechnical =
    intent === 'inspection' ||
    intent === 'prompt_generation' ||
    /\b(bug|error|broken|fix|issue|code|file|route|endpoint|api|server|frontend|backend|css|html|js|script|redirect|netlify|render|login|auth|cors|origin|socket|websocket|mobile|responsive|overflow|architecture|stack|inspect|debug)\b/.test(q);

  const sourcesUsed = [];
  const slices = [];

  // Compact baseline overview for non-casual queries
  slices.push(
    [
      'PORTFOLIO & CMS BASELINE SNAPSHOT:',
      `- Site: ${settings.siteName || 'GEEOOH'} (${settings.siteTagline || ''}) | Default Theme: ${settings.defaultTheme || 'dark'} | Active Accent: ${settings.accentColor || 'orange'}`,
      `- Hero: "${settings.heroSection?.title || ''}" — "${settings.heroSection?.subtitle || ''}"`,
      `- Discovery Ring / Orbit Enabled: ${settings.discoveryRing?.enabled !== false ? 'yes' : 'no'} | Label: "${settings.discoveryRing?.label || ''}"`,
      `- Counts: ${projects.length} projects (${projects.filter((p) => p.status === 'published').length} published), ${blogs.length} blogs (${blogs.filter((b) => b.status === 'published').length} published), ${skills.length} skills, ${experiences.length} experience/edu entries, ${testimonials.length} testimonials, ${themes.length} themes, ${subscribers.filter((s) => s.status === 'active').length}/${subscribers.length} newsletter active.`,
      `- Media & Résumé: ${media.assets?.length || 0} stored media asset(s) | Résumé PDF: ${media.resumeAvailable ? 'Available' : 'Missing'}.`,
      `- AI Proposals: ${st.pendingProposals.length} pending | ${st.proposalHistory.length} in history.`
    ].join('\n')
  );
  sourcesUsed.push('cmsStore:settings+summary');

  if (wantsIdentity) {
    const p = knowledge.verifiedProfile.profile;
    slices.push(
      [
        'OWNER IDENTITY & VERIFIED PROFILE:',
        `- Name: ${p.fullName} (Preferred: ${p.commonName}, Brand: ${p.identity})`,
        `- Brand meaning: ${knowledge.verifiedProfile.brandMeaning.summary}`,
        `- Location: ${p.residence} (from ${p.origin})`,
        `- Schools: ${p.schools.join('; ')}`,
        `- Personality traits: ${knowledge.verifiedProfile.personality.traits.join('; ')}`,
        `- Contact: ${settings.contactInfo?.email || p.email} | GitHub: ${settings.socialLinks?.github || p.github} | LinkedIn: ${settings.socialLinks?.linkedin || p.linkedin}`,
        `- Custom Knowledge Notes: ${knowledge.adminKnowledge?.customNotes || '(none)'}`,
        `- Business Notes: ${knowledge.adminKnowledge?.businessNotes || '(none)'}`,
        `- FAQs: ${(knowledge.adminKnowledge?.faqs || []).length} configured`
      ].join('\n')
    );
    sourcesUsed.push('personalKnowledge:CORE_VERIFIED_KNOWLEDGE+ai-knowledge.json');
  }

  if (wantsContentSections || wantsIdentity) {
    slices.push(
      [
        'HOMEPAGE SECTIONS & COPY:',
        `- Hero Description: ${settings.heroSection?.description || '(empty)'}`,
        `- About Heading: "${settings.aboutSection?.heading || ''}" | Subheading: "${settings.aboutSection?.subheading || ''}"`,
        `- About Bio: ${settings.aboutSection?.bio || '(empty)'}`,
        `- About Bio Extended: ${settings.aboutSection?.bioExtended || '(empty)'}`,
        `- Newsletter ("Stay in the Loop"): enabled=${settings.newsletterSection?.enabled !== false} | heading="${settings.newsletterSection?.heading || ''}" | desc="${settings.newsletterSection?.description || ''}"`,
        `- SEO Title: "${settings.seo?.metaTitle || ''}" | Canonical: "${settings.seo?.canonicalBase || ''}"`
      ].join('\n')
    );
    sourcesUsed.push('cmsStore:settings.sections');
  }

  if (wantsProjects) {
    const target = effectiveFocusId
      ? projects.find((p) => p._id === effectiveFocusId || p.slug === effectiveFocusId)
      : null;

    if (target) {
      slices.push(
        [
          `FOCUSED PROJECT FULL RECORD (${target._id}):`,
          `- Title: ${target.title} | Slug: ${target.slug} | Status: ${target.status} | Category: ${target.category} | Featured: ${Boolean(target.featured)}`,
          `- Completeness: ${target.completenessScore || 0}% | Missing Fields: ${(target.missingFields || []).map((m) => `${m.field} (${m.label})`).join(', ') || 'None'}`,
          `- Description: ${target.description || '(empty)'}`,
          `- Long Description: ${target.longDescription || '(empty)'}`,
          `- Technologies: ${(target.technologies || []).join(', ') || '(none)'}`,
          `- Purpose: ${target.purpose || '(empty)'}`,
          `- Inspiration: ${target.inspiration || '(empty)'}`,
          `- Personal Note: ${target.personalNote || '(empty)'}`,
          `- Role: ${target.role || '(empty)'} | Timeline: ${typeof target.timeline === 'object' ? (target.timeline?.duration || '(empty)') : (target.timeline || '(empty)')}`,
          `- Features (${(target.features || []).length}): ${(target.features || []).map((f) => (typeof f === 'string' ? f : f.title)).join(', ') || '(none)'}`,
          `- Challenges (${(target.challenges || []).length}): ${(target.challenges || []).map((c) => (typeof c === 'string' ? c : c.title)).join(', ') || '(none)'}`,
          `- Impact Summary: ${target.impact?.summary || '(empty)'}`,
          `- Links: Live=${target.links?.live || '(empty)'} | GitHub=${target.links?.github || '(empty)'}`
        ].join('\n')
      );
    }

    slices.push(
      'ALL PROJECTS INVENTORY & MISSING FIELDS:\n' +
        (projects.length
          ? projects
              .map((p) => {
                const miss = (p.missingFields || []).map((m) => m.field).join(', ') || 'None';
                return `- [${p._id} | ${p.slug} | ${p.status}] "${p.title}" (${p.completenessScore || 0}% complete) — Missing: ${miss}`;
              })
              .join('\n')
          : 'No projects stored.')
    );
    sourcesUsed.push('cmsStore:projects');
  }

  if (wantsContentSections) {
    slices.push(
      [
        'BLOGS, SKILLS, EXPERIENCE & TESTIMONIALS:',
        'Blogs:\n' +
          (blogs.length
            ? blogs
                .map((b) => `- [${b._id} | ${b.slug} | ${b.status}] "${b.title}" (${b.category}, ${b.views || 0} views, ${b.likes || 0} likes, ${(b.comments || []).length} comments)`)
                .join('\n')
            : '- None'),
        'Skills:\n' +
          (skills.length
            ? skills.map((s) => `- [${s._id}] ${s.name} (${s.category}, ${s.level}%, visible=${s.visible !== false})`).join('\n')
            : '- None'),
        'Experiences & Education:\n' +
          (experiences.length
            ? experiences.map((e) => `- [${e._id} | ${e.type}] ${e.title} @ ${e.organization} (${e.startDate || '?'} - ${e.current ? 'Present' : e.endDate || '?'})`).join('\n')
            : '- None'),
        'Testimonials:\n' +
          (testimonials.length
            ? testimonials.map((t) => `- [${t._id}] ${t.name} (${t.role || ''}, ${t.company || ''}): "${String(t.quote || '').slice(0, 120)}"`).join('\n')
            : '- None')
      ].join('\n')
    );
    sourcesUsed.push('cmsStore:blogs+skills+experiences+testimonials');
  }

  if (wantsManagement) {
    const conflicts = detectInstructionConflicts([...visiblePersistent, ...visibleTemp]);
    const ruleSummaryLine =
      actorMeta.role === 'admin'
        ? `- Active Public AI Rules: ${visiblePersistent.filter((i) => i.scope === 'public' && i.active !== false).length} | Private Admin Rules: ${visiblePersistent.filter((i) => i.scope !== 'public' && i.active !== false).length} | Temporary Rules: ${visibleTemp.filter((i) => i.active !== false).length} | Rule Conflicts: ${conflicts.length}`
        : `- Active Public AI Rules: ${visiblePersistent.filter((i) => i.scope === 'public' && i.active !== false).length}${actorMeta.role === 'editor' ? ` | Temporary Rules: ${visibleTemp.filter((i) => i.active !== false).length}` : ''} | Rule Conflicts: ${conflicts.length}`;
    slices.push(
      [
        'MANAGEMENT, THEMES, INTEGRATIONS & PRIVACY-SAFE ANALYTICS:',
        `- Themes (${themes.length}): ` + themes.map((t) => `${t.name} (${t.slug}${t.isDefault ? ', DEFAULT' : ''})`).join(', '),
        `- Integrations (secrets redacted): Gemini=${Boolean(process.env.GEMINI_API_KEY)}, Groq=${Boolean(process.env.GROQ_API_KEY)}, GitHub Token=${Boolean(gh.hasToken)} (${gh.repos?.length || 0} repos, sync=${gh.syncStatus || 'idle'}), Cloudinary=${Boolean(process.env.CLOUDINARY_API_KEY)}, SMTP=${Boolean(process.env.SMTP_USER && process.env.SMTP_PASS)}`,
        `- AI Runtime Features: textAi=${cfg.features?.textAi !== false}, githubIntel=${cfg.features?.githubIntel !== false}, preferredLanguage=${cfg.preferredLanguage || 'auto'}`,
        `- Chat Privacy Summary (Aggregate Only — private AI transcripts excluded): totalSessions=${chatAnalytics?.totalSessions || 0}, handoverSessions=${handoverStats?.visibleConversations || 0}, unreadHandovers=${handoverStats?.unreadMessages || 0}, contactForms=${chatAnalytics?.contactFormSubmissions || 0}`,
        ruleSummaryLine,
        `- Recent Activity Logs (${Math.min(activity.length, 8)} latest):\n` +
          (activity.slice(0, 8).map((a) => `  • [${a.createdAt}] ${a.summary} (${a.actorEmail || 'system'})`).join('\n') || '  • None')
      ].join('\n')
    );
    sourcesUsed.push('cmsStore:themes+activity+runtimeConfig+chatFallbackStore(aggregate)');
  }

  if (wantsTechnical) {
    const allowlisted = listAllowlistedFiles();
    const qTerms = extractTopicTokens(q);
    // Find relevant files matching query keywords or core architectural files
    const scoredFiles = allowlisted
      .map((rel) => {
        let score = 0;
        const low = rel.toLowerCase();
        if (qTerms.some((t) => low.includes(t))) score += 5;
        if (/server\.ts$|routes\/admin\.js$|routes\/public\.js$|admin-assistant\.js$|adminAiService\.js$/i.test(rel)) score += 2;
        if (/\borbit|ring|pixel\b/.test(q) && /index\.html|orbit|theme|main\.js|api\.js/i.test(rel)) score += 4;
        if (/\blogin|auth|origin|403\b/.test(q) && /auth|login|app\.js|server\.ts|api\.js/i.test(rel)) score += 4;
        if (/\bblog|editor\b/.test(q) && /blog/i.test(rel)) score += 4;
        if (/\bredirect|netlify|404\b/.test(q) && /_redirects|netlify\.toml|app\.js|server\.ts/i.test(rel)) score += 4;
        if (/\btheme|css|mobile|responsive\b/.test(q) && /admin\.css|theme\.css|theme\.js/i.test(rel)) score += 4;
        return { rel, score };
      })
      .filter((x) => x.score > 0)
      .sort((a, b) => b.score - a.score)
      .slice(0, 4);

    const excerpts = scoredFiles.map((f) => safeReadCodeExcerpt(f.rel, qTerms, 28)).filter(Boolean);
    const routes = extractRouteInventory();
    const matchingRoutes = qTerms.length
      ? routes.filter((r) => qTerms.some((t) => r.toLowerCase().includes(t))).slice(0, 20)
      : routes.slice(0, 20);

    slices.push(
      [
        'TECHNICAL CODEBASE & ROUTE INSPECTION (READ-ONLY ALLOWLIST):',
        `- Allowlisted workspace files (${allowlisted.length}): ${allowlisted.slice(0, 35).join(', ')}${allowlisted.length > 35 ? '...' : ''}`,
        `- Matched Backend Routes (${matchingRoutes.length}):\n` + (matchingRoutes.map((r) => `  • ${r}`).join('\n') || '  • (none matched keywords)'),
        ...(excerpts.length
          ? excerpts.map((ex) => `File Excerpt [${ex.file} (${ex.totalLines} lines)]:\n${ex.excerpt}`)
          : [])
      ].join('\n')
    );
    sourcesUsed.push('filesystem:allowlisted_code_inspection');
  }

  return {
    contextText: redactSecrets(slices.join('\n\n')),
    sourcesUsed,
    snapshot: { projects, blogs, skills, experiences, testimonials, subscribers, settings, themes, media, activity, gh, knowledge, st }
  };
}

function retrieveWorkspaceContext(query = '', options = {}) {
  return buildWorkspaceContext(loadJsonWorkspaceCollections(), query, options);
}

async function retrieveWorkspaceContextAsync(query = '', options = {}) {
  const collections = await loadMergedWorkspaceCollectionsAsync();
  return buildWorkspaceContext(collections, query, options);
}

// ===== STRUCTURED PROPOSAL PARSER & VALIDATOR =====
const ACTION_TYPE_ALIASES = {
  project_update: 'update_project',
  edit_project: 'update_project',
  populate_project: 'update_project',
  project_create: 'create_project',
  blog_update: 'update_blog',
  blog_create: 'create_blog',
  settings_update: 'update_settings',
  update_site_settings: 'update_settings',
  knowledge_update: 'update_knowledge',
  skill_create: 'create_skill',
  skill_update: 'update_skill',
  experience_create: 'create_experience',
  experience_update: 'update_experience',
  testimonial_create: 'create_testimonial',
  testimonial_update: 'update_testimonial',
  public_instruction_create: 'create_public_instruction',
  add_public_instruction: 'create_public_instruction',
  public_instruction_update: 'update_public_instruction'
};

function extractFirstJsonValue(raw = '') {
  const text = String(raw || '');
  const start = text.search(/[\{\[]/);
  if (start === -1) return '';
  const openChar = text[start];
  const closeChar = openChar === '{' ? '}' : ']';
  let depth = 0;
  let inString = false;
  let escaped = false;
  for (let i = start; i < text.length; i++) {
    const ch = text[i];
    if (inString) {
      if (escaped) {
        escaped = false;
      } else if (ch === '\\') {
        escaped = true;
      } else if (ch === '"') {
        inString = false;
      }
      continue;
    }
    if (ch === '"') {
      inString = true;
      continue;
    }
    if (ch === openChar) depth += 1;
    else if (ch === closeChar) {
      depth -= 1;
      if (depth === 0) {
        return text.slice(start, i + 1);
      }
    }
  }
  return text.slice(start);
}

function normalizeRawProposalItem(p, focusProjectId = '') {
  if (!p || typeof p !== 'object' || Array.isArray(p)) return null;
  let actionType = String(p.actionType || p.action || p.type || '').trim();
  if (ACTION_TYPE_ALIASES[actionType]) actionType = ACTION_TYPE_ALIASES[actionType];

  let patch =
    (p.patch && typeof p.patch === 'object' && !Array.isArray(p.patch) && p.patch) ||
    (p.proposedValue && typeof p.proposedValue === 'object' && !Array.isArray(p.proposedValue) && p.proposedValue) ||
    (p.updates && typeof p.updates === 'object' && !Array.isArray(p.updates) && p.updates) ||
    (p.changes && typeof p.changes === 'object' && !Array.isArray(p.changes) && p.changes) ||
    (p.fields && typeof p.fields === 'object' && !Array.isArray(p.fields) && p.fields) ||
    (p.data && typeof p.data === 'object' && !Array.isArray(p.data) && p.data) ||
    null;

  if (!actionType && patch && (focusProjectId || patch.purpose || patch.longDescription || patch.features || patch.challenges)) {
    actionType = 'update_project';
  }

  if (!actionType || !patch || !Object.keys(patch).length) return null;
  return {
    ...p,
    actionType,
    patch
  };
}

function parseJsonProposalsFromReply(rawText, focusProjectId = '') {
  const proposals = [];
  let displayText = String(rawText || '').trim();

  const fenceRegex = /```(json-proposal|proposal|jsonc|json)?\s*([\s\S]*?)```/gi;
  displayText = displayText.replace(fenceRegex, (fullMatch, lang, inner) => {
    try {
      const candidate = extractFirstJsonValue(inner) || String(inner || '').trim();
      const parsed = JSON.parse(candidate);
      const list = Array.isArray(parsed)
        ? parsed
        : Array.isArray(parsed?.proposals)
          ? parsed.proposals
          : [parsed];
      const valid = list.map((item) => normalizeRawProposalItem(item, focusProjectId)).filter(Boolean);
      if (valid.length) {
        proposals.push(...valid);
        return '';
      }
    } catch (_) {}
    const lowLang = String(lang || '').toLowerCase();
    return lowLang === 'json-proposal' || lowLang === 'proposal' ? '' : fullMatch;
  });

  // Fallback: handle unfenced JSON payload if the model omitted backticks
  if (!proposals.length) {
    const startMatch = displayText.match(/\{\s*"proposals"\s*:\s*\[|\[\s*\{\s*"(?:actionType|action|type)"\s*:/i);
    if (startMatch && typeof startMatch.index === 'number') {
      const candidate = extractFirstJsonValue(displayText.slice(startMatch.index));
      if (candidate) {
        try {
          const parsed = JSON.parse(candidate);
          const list = Array.isArray(parsed)
            ? parsed
            : Array.isArray(parsed?.proposals)
              ? parsed.proposals
              : [parsed];
          const valid = list.map((item) => normalizeRawProposalItem(item, focusProjectId)).filter(Boolean);
          if (valid.length) {
            proposals.push(...valid);
            displayText = (
              displayText.slice(0, startMatch.index) +
              displayText.slice(startMatch.index + candidate.length)
            ).trim();
          }
        } catch (_) {}
      }
    }
  }

  return { displayText: displayText.replace(/\n{3,}/g, '\n\n').trim(), proposals };
}

function normalizeProjectPatchFields(rawPatch = {}) {
  const patch = { ...rawPatch };
  if (patch.long_description && !patch.longDescription) {
    patch.longDescription = patch.long_description;
    delete patch.long_description;
  }
  if (patch.personal_note && !patch.personalNote) {
    patch.personalNote = patch.personal_note;
    delete patch.personal_note;
  }
  if (patch.timeline_steps && !patch.timelineSteps) {
    patch.timelineSteps = patch.timeline_steps;
    delete patch.timeline_steps;
  }
  if (patch.problemSolved && !patch.longDescription) {
    patch.longDescription = patch.problemSolved;
    delete patch.problemSolved;
  }
  if (typeof patch.impact === 'string' && patch.impact.trim()) {
    patch.impact = { summary: patch.impact.trim(), metrics: [] };
  }
  if (typeof patch.liveUrl === 'string' || typeof patch.githubUrl === 'string' || typeof patch.demoUrl === 'string') {
    patch.links = { ...(patch.links && typeof patch.links === 'object' ? patch.links : {}) };
    if (typeof patch.liveUrl === 'string') {
      patch.links.live = patch.liveUrl;
      delete patch.liveUrl;
    }
    if (typeof patch.githubUrl === 'string') {
      patch.links.github = patch.githubUrl;
      delete patch.githubUrl;
    }
    if (typeof patch.demoUrl === 'string') {
      patch.links.demo = patch.demoUrl;
      delete patch.demoUrl;
    }
  }
  if (Array.isArray(patch.features)) {
    patch.features = patch.features
      .map((f) => {
        if (typeof f === 'string') {
          const idx = f.indexOf(':');
          if (idx > 0 && idx < 60) {
            return { title: f.slice(0, idx).trim(), description: f.slice(idx + 1).trim() };
          }
          return { title: f.trim().slice(0, 80), description: '' };
        }
        return f && typeof f === 'object'
          ? { title: String(f.title || f.name || '').trim(), description: String(f.description || f.detail || '').trim() }
          : null;
      })
      .filter((f) => f && f.title);
  }
  if (Array.isArray(patch.challenges)) {
    patch.challenges = patch.challenges
      .map((c) => {
        if (typeof c === 'string') {
          const parts = c.split(/\s*(?:\||->|Solution:)\s*/i);
          if (parts.length >= 2) {
            return { title: parts[0].trim().slice(0, 80), problem: parts[0].trim(), solution: parts.slice(1).join(' ').trim() };
          }
          return { title: 'Technical Challenge', problem: c.trim(), solution: '' };
        }
        return c && typeof c === 'object'
          ? {
              title: String(c.title || 'Challenge').trim(),
              problem: String(c.problem || c.challenge || c.description || '').trim(),
              solution: String(c.solution || c.resolution || '').trim()
            }
          : null;
      })
      .filter((c) => c && (c.title || c.problem || c.solution));
  }
  return patch;
}

function pickMatchingFieldsSnapshot(existingObj, patchObj) {
  if (!existingObj || typeof existingObj !== 'object') return null;
  if (!patchObj || typeof patchObj !== 'object') return null;
  const out = {};
  for (const key of Object.keys(patchObj)) {
    const pv = patchObj[key];
    const ev = existingObj[key];
    if (pv && typeof pv === 'object' && !Array.isArray(pv) && ev && typeof ev === 'object' && !Array.isArray(ev)) {
      out[key] = pickMatchingFieldsSnapshot(ev, pv);
    } else {
      out[key] = ev !== undefined ? ev : null;
    }
  }
  return Object.keys(out).length ? out : null;
}

function resolveAndValidateProposal(rawProp, snapshot, focusProjectId = '') {
  if (!rawProp || typeof rawProp !== 'object') {
    return { valid: false, reason: 'Malformed proposal object.' };
  }
  const normalized = normalizeRawProposalItem(rawProp, focusProjectId);
  if (!normalized) {
    return { valid: false, reason: `Proposal (${rawProp.actionType || 'unknown'}) has empty patch content.` };
  }
  const actionType = normalized.actionType;
  let patch = normalized.patch;

  const securityBlock = isBlockedMutationAction(actionType, patch, rawProp.summary || '');
  if (securityBlock) {
    return { valid: false, blocked: true, reason: securityBlock };
  }

  let resolvedTargetId = String(rawProp.targetId || '').trim();
  let resolvedTargetLabel = String(rawProp.targetLabel || '').trim();
  let currentValue = null;

  const projects = snapshot?.projects || [];
  const blogs = snapshot?.blogs || [];
  const skills = snapshot?.skills || [];
  const experiences = snapshot?.experiences || [];
  const testimonials = snapshot?.testimonials || [];
  const settings = snapshot?.settings || {};
  const publicRules = (snapshot?.st?.persistentInstructions || []).filter((i) => i.scope === 'public');

  if (actionType === 'update_settings') {
    resolvedTargetLabel = resolvedTargetLabel || 'Website Settings';
    currentValue = pickMatchingFieldsSnapshot(settings, patch);
  } else if (actionType === 'update_knowledge') {
    resolvedTargetLabel = resolvedTargetLabel || 'AI Knowledge Base';
    currentValue = pickMatchingFieldsSnapshot(snapshot?.knowledge?.adminKnowledge || {}, patch);
  } else if (actionType === 'update_project') {
    patch = normalizeProjectPatchFields(patch);
    const labelLow = resolvedTargetLabel.toLowerCase();
    const summaryLow = String(rawProp.summary || '').toLowerCase();
    const match =
      projects.find((x) => x._id === resolvedTargetId || x.slug === resolvedTargetId) ||
      (focusProjectId ? projects.find((x) => x._id === focusProjectId || x.slug === focusProjectId) : null) ||
      projects.find((x) => labelLow && String(x.title || '').toLowerCase() === labelLow) ||
      projects.find((x) => {
        const t = String(x.title || '').toLowerCase();
        return t && ((labelLow && (labelLow.includes(t) || t.includes(labelLow))) || (summaryLow && summaryLow.includes(t)));
      });
    if (!match) {
      return { valid: false, reason: `Target project not found for update proposal "${resolvedTargetLabel || resolvedTargetId}".` };
    }
    resolvedTargetId = match._id;
    resolvedTargetLabel = match.title || resolvedTargetLabel;
    currentValue = pickMatchingFieldsSnapshot(match, patch);
  } else if (actionType === 'update_blog') {
    const match =
      blogs.find((x) => x._id === resolvedTargetId || x.slug === resolvedTargetId) ||
      blogs.find((x) => resolvedTargetLabel && String(x.title || '').toLowerCase() === resolvedTargetLabel.toLowerCase());
    if (!match) {
      return { valid: false, reason: `Target blog post not found for update proposal "${resolvedTargetLabel || resolvedTargetId}".` };
    }
    resolvedTargetId = match._id;
    resolvedTargetLabel = resolvedTargetLabel || match.title;
    currentValue = pickMatchingFieldsSnapshot(match, patch);
  } else if (actionType === 'update_skill') {
    const match =
      skills.find((x) => x._id === resolvedTargetId) ||
      skills.find((x) => String(x.name || '').toLowerCase() === String(resolvedTargetLabel || patch.name || '').toLowerCase());
    if (!match) {
      return { valid: false, reason: `Target skill not found for update proposal "${resolvedTargetLabel || resolvedTargetId}".` };
    }
    resolvedTargetId = match._id;
    resolvedTargetLabel = resolvedTargetLabel || match.name;
    currentValue = pickMatchingFieldsSnapshot(match, patch);
  } else if (actionType === 'update_experience') {
    const match = experiences.find((x) => x._id === resolvedTargetId);
    if (!match) {
      return { valid: false, reason: `Target experience entry not found for update proposal.` };
    }
    resolvedTargetId = match._id;
    resolvedTargetLabel = resolvedTargetLabel || match.role || match.company;
    currentValue = pickMatchingFieldsSnapshot(match, patch);
  } else if (actionType === 'update_testimonial') {
    const match = testimonials.find((x) => x._id === resolvedTargetId);
    if (!match) {
      return { valid: false, reason: `Target testimonial not found for update proposal.` };
    }
    resolvedTargetId = match._id;
    resolvedTargetLabel = resolvedTargetLabel || match.name;
    currentValue = pickMatchingFieldsSnapshot(match, patch);
  } else if (actionType === 'create_public_instruction') {
    const ruleContent = String(patch.content || patch.instructionContent || patch.instruction || patch.rule || '').trim();
    if (!ruleContent) {
      return { valid: false, reason: 'Public AI instruction proposal is missing instruction content.' };
    }
    resolvedTargetLabel = resolvedTargetLabel || patch.title || 'Public AI Instruction';
    currentValue = { activePublicRulesCount: publicRules.filter((r) => r.active !== false).length };
  } else if (actionType === 'update_public_instruction') {
    const match =
      publicRules.find((r) => r.id === resolvedTargetId) ||
      publicRules.find((r) => resolvedTargetLabel && String(r.title || '').toLowerCase() === resolvedTargetLabel.toLowerCase());
    if (!match) {
      return { valid: false, reason: `Target Public AI rule not found for update ("${resolvedTargetLabel || resolvedTargetId}").` };
    }
    resolvedTargetId = match.id;
    resolvedTargetLabel = resolvedTargetLabel || match.title;
    currentValue = { title: match.title, content: match.content, active: match.active !== false, scope: match.scope };
  } else if (actionType === 'create_skill') {
    if (!String(patch.name || '').trim()) return { valid: false, reason: 'Create skill proposal requires a name.' };
    resolvedTargetLabel = resolvedTargetLabel || `Skill: ${patch.name}`;
    currentValue = null;
  } else if (actionType === 'create_project') {
    patch = normalizeProjectPatchFields(patch);
    if (!String(patch.title || '').trim()) return { valid: false, reason: 'Create project proposal requires a title.' };
    resolvedTargetLabel = resolvedTargetLabel || patch.title;
    currentValue = null;
  } else if (actionType === 'create_blog') {
    if (!String(patch.title || '').trim()) return { valid: false, reason: 'Create blog proposal requires a title.' };
    resolvedTargetLabel = resolvedTargetLabel || patch.title;
    currentValue = null;
  } else if (actionType === 'create_experience') {
    resolvedTargetLabel = resolvedTargetLabel || patch.role || patch.company || 'Experience Entry';
    currentValue = null;
  } else if (actionType === 'create_testimonial') {
    resolvedTargetLabel = resolvedTargetLabel || patch.name || 'Testimonial';
    currentValue = null;
  }

  return {
    valid: true,
    entityType: inferEntityTypeFromAction(actionType),
    actionType,
    targetId: resolvedTargetId,
    targetLabel: resolvedTargetLabel || actionType,
    summary: String(rawProp.summary || `Apply ${actionType} to ${resolvedTargetLabel || 'portfolio'}`).trim(),
    reason: rawProp.reason ? String(rawProp.reason).trim() : String(rawProp.summary || 'Requested via Admin AI Copilot').trim(),
    currentValue,
    proposedValue: patch,
    patch,
    validationStatus: 'valid'
  };
}

function mapIntentAndPromptToTaskKey(intent, cleanPrompt = '', normMode = 'auto') {
  const q = String(cleanPrompt || '').toLowerCase();
  if (intent === 'prompt_generation') return 'prompt_generation';
  if (intent === 'instruction_teaching') return 'proposal_generation';
  if (intent === 'action_request' || normMode === 'plan') {
    return /\b(plan|multi[-\s]?step|coordinat|batch|strategy)\b/i.test(q) ? 'proposal_generation' : 'structured_cms_updates';
  }
  if (intent === 'inspection' || normMode === 'inspect') {
    if (/\b(code|codebase|file|files|route|routes|endpoint|server|backend|frontend|bug|error|security|auth|cors|origin|css|js|ts|html)\b/i.test(q)) {
      return 'code_analysis';
    }
    return 'website_inspection';
  }
  if (intent === 'website_question') return 'website_inspection';
  if (intent === 'casual_chat') return 'casual_chat';
  if (/\b(write|draft|rewrite|copy|headline|tagline|bio|description|blog\s*post|article|summary)\b/i.test(q)) {
    return 'content_generation';
  }
  return 'complex_reasoning';
}

// ===== DETERMINISTIC / OFFLINE INTELLIGENCE ENGINE =====
function buildDeterministicResponse(cleanPrompt, mode, retrieved, focusProjectId, intentCtx = {}) {
  const q = cleanPrompt.toLowerCase();
  const { projects, blogs, skills, experiences, testimonials, subscribers, settings, themes, media, activity, st } = retrieved.snapshot;
  const proposals = [];
  const promptKeywords = extractTopicTokens(cleanPrompt);
  const intent = intentCtx.intent || 'general_question';
  const convCtx = intentCtx.convCtx || { priorUserMessages: [], latestDirectionText: '', concreteTopic: '' };
  const actorMeta = intentCtx.actorMeta || getActorMeta(null);
  const ownerFirst = String(actorMeta.name || settings.heroSection?.title || 'there').split(/\s+/)[0] || 'there';

  // 0. Explicit capability / help request ONLY when asked
  if (intentCtx.wantsCapabilitiesHelp) {
    return {
      reply: [
        `Here is what I can help you with across your **${settings.siteName || 'GEEOOH'}** workspace:`,
        '- **Website & Content Q&A:** Ask what is currently on your homepage, About section, projects, blogs, or Public AI rules.',
        '- **Inspections & Audits:** Ask me to inspect routes, codebase files, project completeness, or responsive styling.',
        '- **Reviewable CMS Updates:** Ask me to draft or update Hero/About copy, skills, blogs, or Public AI instructions (staged for your Approve & Apply).',
        '- **Prompt Studio:** Ask for any structured engineering, debugging, or content prompt.'
      ].join('\n'),
      proposals: []
    };
  }

  // 1. Casual Conversation (greetings, morning greetings, thank-yous, short openers)
  if (intent === 'casual_chat') {
    if (/\b(?:good\s*morning|morning)\b/i.test(q)) {
      return {
        reply: `Good morning, ${ownerFirst}! Hope your day is off to a strong start. What would you like to work on or chat through today?`,
        proposals: []
      };
    }
    if (/\b(?:good\s*afternoon)\b/i.test(q)) {
      return {
        reply: `Good afternoon, ${ownerFirst}! How's your day going? Let me know what's on your mind.`,
        proposals: []
      };
    }
    if (/\b(?:good\s*evening)\b/i.test(q)) {
      return {
        reply: `Good evening, ${ownerFirst}! Winding down or getting a bit more done tonight? I'm here whenever you're ready.`,
        proposals: []
      };
    }
    if (/\b(?:how\s+are\s+you|how(?:'s|\s+is)\s+(?:it\s+going|your\s+day|everything)|what(?:'s|\s+is)\s+up)\b/i.test(q)) {
      return {
        reply: `I'm doing great, thanks for asking! How's your day going, ${ownerFirst}? Ready whenever you want to bounce ideas around or work on your site.`,
        proposals: []
      };
    }
    if (/\b(?:thank\s*you|thanks|thx|appreciate|cheers)\b/i.test(q)) {
      return {
        reply: `You're very welcome! Anytime — let me know if you want to explore anything else.`,
        proposals: []
      };
    }
    if (/\b(?:i\s+have\s+an?\s+idea)\b/i.test(q)) {
      return {
        reply: `Nice — tell me what you have in mind! We can talk through how it fits your portfolio before touching anything.`,
        proposals: []
      };
    }
    if (/\b(?:i(?:'m|\s+am)\s+not\s+sure)\b/i.test(q)) {
      return {
        reply: `No rush at all. Tell me roughly what you're weighing up and we can think it through together.`,
        proposals: []
      };
    }
    if (/\b(?:that(?:'s|\s+is)\s+(?:interesting|cool|helpful|great|nice))\b/i.test(q)) {
      return {
        reply: `Glad that resonated! Want to dig deeper into it or try a different angle?`,
        proposals: []
      };
    }
    return {
      reply: `Hey ${ownerFirst}! Good to hear from you. What's on your mind today?`,
      proposals: []
    };
  }

  // 2. Explicit Prompt Generation request (never pushes into CMS editing workflow)
  if (intent === 'prompt_generation') {
    const topFiles = listAllowlistedFiles()
      .filter((f) => promptKeywords.some((k) => f.toLowerCase().includes(k)))
      .slice(0, 8);
    const activePublicCount = st.persistentInstructions.filter((i) => i.scope === 'public' && i.active !== false).length;
    const cleanedGoal = cleanPrompt
      .replace(/^(?:help\s+me\s+)?(?:generate|write|create|draft)\s+(?:a\s+|an\s+)?/i, '')
      .trim() || 'Build / Improve Software Engineering Workflow';
    const generatedPrompt = [
      `# TASK: ${cleanedGoal}`,
      '',
      '## 1. CONTEXT & ROLE',
      `- Developer / Portfolio Context: ${settings.heroSection?.title || 'Ganiyu Usman'} (${settings.siteName || 'GEEOOH'} — "${settings.heroSection?.subtitle || 'Fullstack Developer'}")`,
      `- Active Stack & Workspace State: ${projects.length} projects, ${skills.length} skills, ${blogs.length} posts, ${activePublicCount} active Public AI rule(s)`,
      topFiles.length ? `- Relevant Files: ${topFiles.join(', ')}` : '- Focus Areas: architecture clarity, maintainability, security, and measurable outcomes',
      '',
      '## 2. GOALS & DELIVERABLES',
      `- Clarify core objectives, edge cases, and practical implementation milestones for: ${cleanedGoal}.`,
      '- Keep recommendations concrete, idiomatic, and grounded in real constraints (performance, accessibility, security, and maintainability).',
      '',
      '## 3. QUALITY & ACCEPTANCE CHECKS',
      '1. Verify requirements and edge cases before implementation.',
      '2. Keep changes modular, readable, and well-tested.',
      '3. Confirm behavior works reliably across desktop and mobile.'
    ].join('\n');

    return {
      reply: [
        'Here is a structured prompt ready for you to copy and customize:',
        '',
        '```markdown',
        generatedPrompt,
        '```'
      ].join('\n'),
      proposals: [],
      promptArtifact: generatedPrompt
    };
  }

  // 3. Instruction & Teaching workflow (respecting scope & prior conversation context)
  if (intent === 'instruction_teaching') {
    const teachPublicMatch = cleanPrompt.match(/^(?:teach|tell|make)\s+(?:the\s+)?public\s+ai\s*(?:to|that|how\s+to|:|-)?\s*(.+)$/i);
    const explicitRuleMatch = cleanPrompt.match(/^(?:public\s+rule|remember\s+this\s+as\s+a?\s*(?:private|public|temporary)?\s*(?:instruction|rule)|save\s+(?:this\s+|that\s+)?as\s+a?\s*(?:private|public|temporary)?\s*(?:instruction|rule))\s*[:,-]?\s*(.+)$/i);

    if (teachPublicMatch || (/\bpublic\s+ai\b/i.test(q) && /\b(?:teach|tell|explain|update|remember)\b/i.test(q))) {
      let ruleBody = (teachPublicMatch?.[1] || cleanPrompt).trim();
      const mentionsEarlierDirection = /\b(my\s+new\s+direction|that\s+direction|earlier|what\s+i\s+(?:said|shared)|new\s+goals?)\b/i.test(q);
      if (mentionsEarlierDirection) {
        const direction = convCtx.concreteTopic || convCtx.latestDirectionText;
        if (!direction || /^(i\s+want\s+to\s+change\s+my\s+career\s+goals\.?)$/i.test(direction)) {
          return {
            reply:
              'I remember you mentioned wanting to shift your career goals, though you have not shared the new focus yet. Tell me the direction you want to emphasize (for example, AI engineering, distributed backend systems, or full-stack product architecture), and I will draft the Public AI instruction for your approval.',
            proposals: []
          };
        }
        ruleBody = `When visitors ask about ${ownerFirst}'s career direction or focus, highlight his direction toward ${direction}.`;
      } else if (ruleBody.length < 8) {
        return {
          reply: 'Sure — tell me specifically what you want the Public AI to say or follow, and I will stage it for your review.',
          proposals: []
        };
      }

      const staged = {
        actionType: 'create_public_instruction',
        targetLabel: 'Public AI Instruction',
        summary: `Add active Public AI instruction: "${ruleBody.slice(0, 90)}"`,
        patch: {
          title: ruleBody.slice(0, 56),
          content: ruleBody,
          scope: 'public',
          active: true
        }
      };
      proposals.push(staged);
      return {
        reply: [
          `I've staged a **Public AI instruction** in Pending Proposals for your approval:`,
          `- **Rule:** "${ruleBody}"`,
          '',
          'Click **Approve & Apply** below when you are ready for visitors to hear this.'
        ].join('\n'),
        proposals
      };
    }

    if (explicitRuleMatch || /\b(?:private|temporary)\s+(?:instruction|rule)\b/i.test(q)) {
      const ruleText = (explicitRuleMatch?.[1] || cleanPrompt).trim();
      const scopeHint = /\btemporary\b/i.test(q) ? 'temporary' : 'private';
      return {
        reply: `Got it — to save **"${ruleText}"** as a **${scopeHint === 'temporary' ? 'Temporary' : 'Private Admin'}** instruction, tick **"Also save prompt as rule"** below the composer (or paste it into **AI Instructions & Rules** on the left with scope set to **${scopeHint === 'temporary' ? 'Temporary' : 'Private Admin'}**). I'll also keep it in mind during this conversation.`,
        proposals: []
      };
    }
  }

  // 4. Action / CMS Change Requests (including multi-turn follow-ups like "Also update my homepage to reflect that")
  if (intent === 'action_request') {
    const batchId = 'batch_' + Date.now() + '_' + crypto.randomBytes(2).toString('hex');
    let step = 1;
    const settingsPatch = {};

    const aboutHeadingM = cleanPrompt.match(/about(?:\s*section\.?|\.)?\s*heading\s+(?:to|=)\s*["“]?([^"\n”;,]+)["”]?/i);
    if (aboutHeadingM && aboutHeadingM[1].trim()) {
      settingsPatch.aboutSection = { ...(settingsPatch.aboutSection || {}), heading: aboutHeadingM[1].trim() };
    }
    const heroSubM = cleanPrompt.match(/(?:hero(?:\s*section\.?|\.)?\s*(?:subtitle|tagline)|site\s+tagline)\s+(?:to|=)\s*["“]?([^"\n”;,]+)["”]?/i);
    if (heroSubM && heroSubM[1].trim()) {
      settingsPatch.heroSection = { ...(settingsPatch.heroSection || {}), subtitle: heroSubM[1].trim() };
    }

    // Follow-up reference like "Also update my homepage to reflect that"
    if (!Object.keys(settingsPatch).length && /\b(homepage|home\s*page|hero|about|reflect\s+that|that\s+direction)\b/i.test(q)) {
      const direction = convCtx.concreteTopic || convCtx.latestDirectionText;
      if (!direction || /^(i\s+want\s+to\s+change\s+my\s+career\s+goals\.?)$/i.test(direction)) {
        return {
          reply:
            'I remember we started talking about updating your career goals, and I can prepare that homepage update right away — what specific new focus or tagline would you like visitors to see first?',
          proposals: []
        };
      }
      settingsPatch.heroSection = {
        subtitle: `${settings.heroSection?.subtitle || 'Fullstack Developer'} · Focused on ${direction.slice(0, 80)}`,
        description: `Building impactful digital products with a strong focus on ${direction}.`
      };
      settingsPatch.aboutSection = {
        subheading: `Focused on ${direction.slice(0, 90)}`
      };
    }

    if (Object.keys(settingsPatch).length) {
      proposals.push({
        batchId,
        batchTitle: 'Homepage & Profile Update',
        stepIndex: step++,
        actionType: 'update_settings',
        targetLabel: 'Homepage Settings (Hero / About)',
        summary: `Update homepage settings (${Object.keys(settingsPatch).join(', ')})`,
        patch: settingsPatch
      });
    }

    const addSkillM = cleanPrompt.match(/(?:add|create)\s+(?:a\s+)?skill\s*(?:named|called|:)?\s*["“]?([A-Za-z0-9.+/#-]{2,40})["”]?/i);
    if (addSkillM && addSkillM[1].trim()) {
      const skillName = addSkillM[1].trim();
      proposals.push({
        batchId,
        batchTitle: 'Portfolio Skill Update',
        stepIndex: step++,
        actionType: 'create_skill',
        targetLabel: `Skill: ${skillName}`,
        summary: `Add skill "${skillName}"`,
        patch: { name: skillName, category: 'backend', level: 85, visible: true }
      });
    }

    if (proposals.length) {
      return {
        reply: [
          `I've staged **${proposals.length} reviewable update${proposals.length > 1 ? 's' : ''}** in Pending Proposals (nothing is live yet):`,
          ...proposals.map((p) => `- **${p.targetLabel}** — ${p.summary}`),
          '',
          'Review the patch details below and click **Approve & Apply** if you want it published.'
        ].join('\n'),
        proposals
      };
    }

    return {
      reply: `Sure — tell me the exact wording or change you'd like for that section and I'll stage the patch for your review.`,
      proposals: []
    };
  }

  // 5. Explicit Inspection requests
  if (intent === 'inspection') {
    if (/\babout\b/i.test(q) && !/\broute|code|bug|mobile|css\b/i.test(q)) {
      const about = settings.aboutSection || {};
      const bioLen = String(about.bio || '').trim().length;
      const extLen = String(about.bioExtended || '').trim().length;
      return {
        reply: [
          '### Verified About Section Inspection',
          `- **Heading:** "${about.heading || '(empty)'}"`,
          `- **Subheading:** "${about.subheading || '(empty)'}"`,
          `- **Primary Bio:** ${bioLen ? `${bioLen} chars — "${String(about.bio).trim().slice(0, 180)}${bioLen > 180 ? '...' : ''}"` : '(empty)'}`,
          `- **Extended Bio:** ${extLen ? `${extLen} chars` : '(empty)'}`,
          `- **Discovery Ring / Orbit:** ${settings.discoveryRing?.enabled !== false ? 'Enabled' : 'Disabled'} (${settings.discoveryRing?.label || 'no custom label'})`,
          '',
          !bioLen
            ? '**Finding:** Your primary About bio is empty, so adding a concise bio would make your profile stronger.'
            : '**Finding:** Core About fields are populated cleanly in CMS storage.'
        ].join('\n'),
        proposals: []
      };
    }

    const routes = extractRouteInventory();
    const matchedRoutes = promptKeywords.length
      ? routes.filter((r) => promptKeywords.some((k) => r.toLowerCase().includes(k))).slice(0, 12)
      : routes.slice(0, 10);
    const matchingFiles = listAllowlistedFiles()
      .filter((rel) => promptKeywords.some((k) => rel.toLowerCase().includes(k)))
      .slice(0, 6);
    const firstExcerpt = matchingFiles.length ? safeReadCodeExcerpt(matchingFiles[0], promptKeywords, 18) : null;

    return {
      reply: [
        '### Verified Inspection Findings',
        `- **Homepage & CMS:** Hero is "${settings.heroSection?.title || 'Ganiyu Usman'}" ("${settings.heroSection?.subtitle || ''}"); ${projects.length} projects (${projects.filter((p) => (p.missingFields || []).length > 0).length} incomplete), ${blogs.length} blogs, ${skills.length} skills.`,
        matchingFiles.length
          ? `- **Matched Workspace Files:** ${matchingFiles.map((f) => `\`${f}\``).join(', ')}`
          : '- **Architecture:** Local `server.ts` + Render `server-backend/app.js` sharing `server-backend/services/*`.',
        ...(matchedRoutes.length ? ['', '**Matched Routes:**', ...matchedRoutes.slice(0, 8).map((r) => `- \`${r}\``)] : []),
        ...(firstExcerpt ? ['', `**Code Excerpt (\`${firstExcerpt.file}\`):**`, '```javascript', firstExcerpt.excerpt, '```'] : []),
        '',
        '**Unavailable Boundary:** Live rendered browser layout/screenshots cannot be inspected directly from server files without a live browser trace.'
      ].join('\n'),
      proposals: []
    };
  }

  // 6. Website Questions (live CMS & instruction answers)
  if (intent === 'website_question') {
    const pubRules = st.persistentInstructions.filter((i) => i.scope === 'public' && i.active !== false);
    if (/\b(?:public\s+ai|instructions?|rules?)\b/i.test(q)) {
      return {
        reply: pubRules.length
          ? [
              `Your Public AI currently follows **${pubRules.length} active published rule(s)**:`,
              ...pubRules.map((r, i) => `${i + 1}. **${r.title}:** ${r.content}`)
            ].join('\n')
          : 'Your Public AI currently has **0 active custom Public AI rules** — it uses your baseline portfolio knowledge only.',
        proposals: []
      };
    }
    return {
      reply: [
        `Here is what is currently live on **${settings.siteName || 'GEEOOH'}**:`,
        `- **Homepage Hero:** "${settings.heroSection?.title || 'Ganiyu Usman'}" — ${settings.heroSection?.subtitle || 'Fullstack Developer'}`,
        `- **About Heading:** "${settings.aboutSection?.heading || '(not set)'}" (${settings.aboutSection?.bio ? `${settings.aboutSection.bio.length} chars bio` : 'bio empty'})`,
        `- **Projects & Content:** ${projects.length} projects (${projects.filter((p) => p.status === 'published').length} published), ${blogs.length} blog post(s), ${skills.length} skills, ${experiences.length} experience items, ${testimonials.length} testimonials`,
        `- **Newsletter & AI Rules:** ${subscribers.filter((s) => s.status === 'active').length} active subscriber(s), ${pubRules.length} active Public AI rule(s), ${st.pendingProposals.length} pending proposal(s)`,
        activity.length ? `- **Latest Activity:** ${activity[0].summary}` : ''
      ]
        .filter(Boolean)
        .join('\n'),
      proposals: []
    };
  }

  // 7. Focused project audit if explicitly focused
  const target = focusProjectId
    ? projects.find((p) => p._id === focusProjectId || p.slug === focusProjectId)
    : null;
  if (target) {
    const missing = target.missingFields || [];
    if (!missing.length) {
      return {
        reply: `Project **"${target.title}"** has all required metadata filled in. Tell me what angle or improvement you want to discuss for it.`,
        proposals: []
      };
    }
    return {
      reply: [
        `Project **"${target.title}"** is ${target.completenessScore || 0}% complete and still missing: ${missing.slice(0, 5).map((m) => m.label || m.field).join(', ')}.`,
        'Share those details whenever you are ready and I can draft updates for your review.'
      ].join('\n'),
      proposals: []
    };
  }

  // 8. General Discussion, Opinions, Career / Strategy Shifts
  if (/\b(?:career|professional)\s+(?:goals?|direction|focus|identity|path)\b/i.test(q)) {
    return {
      reply: `That makes total sense — as your work evolves, your positioning should evolve with it. Right now your portfolio leads with **"${settings.heroSection?.subtitle || 'Fullstack Developer'}"**. What kind of roles, technologies, or problems do you want your next chapter to focus on? Once you share that, we can refine your positioning and update your homepage or Public AI if you'd like.`,
      proposals: []
    };
  }

  const pubProjects = projects.filter((p) => p.status === 'published').length;
  const incompleteCount = projects.filter((p) => (p.missingFields || []).length > 0).length;
  return {
    reply: [
      `Looking at your current **${settings.siteName || 'GEEOOH'}** setup, you already have a solid foundation (${pubProjects} published project${pubProjects === 1 ? '' : 's'}, ${skills.length} skills, ${blogs.filter((b) => b.status === 'published').length} published post${blogs.length === 1 ? '' : 's'}, and custom themes).`,
      incompleteCount
        ? `One clear quick win is tightening the ${incompleteCount} project${incompleteCount === 1 ? '' : 's'} with incomplete metadata (purpose, challenges, or live links) so visitors immediately see real engineering depth.`
        : `Your project metadata looks healthy — the biggest opportunity now is sharpening your headline positioning and writing case studies or blog posts around the exact problems you want to be hired for.`,
      'What aspect of it are you thinking about improving first?'
    ].join('\n\n'),
    proposals: []
  };
}

function replyClaimsProposalStaged(text = '') {
  const t = String(text || '');
  return /\b(?:i(?:'ve|\s+have)\s+(?:successfully\s+)?(?:staged|prepared|submitted|created)|successfully\s+(?:staged|prepared|submitted)|prepared\s+(?:the|a|your)\s+(?:formal|pending|updated|requested)?\s*proposal|staged\s+(?:the|a|your|these|this)\s+(?:[a-z0-9_-]+\s+){0,5}(?:project|spec|specification|record|proposal|update|change|rule|instruction|settings)|(?:formal\s+|pending\s+)?proposals?\s+(?:is|are|has\s+been|have\s+been)\s+(?:now\s+)?(?:staged|prepared|ready|waiting|pending|submitted|queued)|staged\s+in\s+(?:your\s+)?(?:workspace|admin|dashboard|pending\s+proposals)|pending\s+proposals?\s+(?:in\s+your\s+|for\s+your\s+)?(?:admin|review|dashboard|workspace)|for\s+(?:your\s+)?(?:final\s+)?(?:authorization|approval)|execute\s+this\s+update|added\s+(?:it|this|these|the\s+proposal)\s+to\s+pending\s+proposals|(?:once\s+you\s+)?click\s+["“']?approve)\b/i.test(
    t
  );
}

async function extractStructuredProposalsViaAi({
  cleanPrompt,
  assistantDraft,
  snapshot,
  focusProjectId = '',
  llmHistory = [],
  preferredModel = null
}) {
  try {
    const projects = snapshot?.projects || [];
    const historyBlob = (llmHistory || []).slice(-16).map((m) => String(m.content || '')).join('\n').toLowerCase();
    const targetProj = focusProjectId
      ? projects.find((x) => x._id === focusProjectId || x.slug === focusProjectId)
      : projects.find((x) => {
          const t = String(x.title || '').toLowerCase();
          const s = String(x.slug || '').toLowerCase();
          return (
            (t && (String(assistantDraft || '').toLowerCase().includes(t) || String(cleanPrompt || '').toLowerCase().includes(t) || historyBlob.includes(t))) ||
            (s && (String(assistantDraft || '').toLowerCase().includes(s) || historyBlob.includes(s)))
          );
        });

    const invLines = projects
      .map((p) => `- id="${p._id}" slug="${p.slug}" title="${p.title}" status="${p.status}" missing=[${(p.missingFields || []).map((m) => m.field).join(', ')}]`)
      .join('\n');

    const extractSystem = [
      'You are a strict CMS JSON Proposal Extractor for the GEEOOH Admin Workspace.',
      'Search ALL messages in CONVERSATION CONTEXT and LATEST ASSISTANT DRAFT for concrete project specifications, CMS content updates, or Public AI rules.',
      'Convert those concrete specifications/changes into a valid JSON object of staged CMS proposals: { "proposals": [ ... ] }.',
      'Return ONLY raw JSON (no prose, no markdown fences, no commentary). If there is truly no concrete data to populate/create/update anywhere in the conversation history, return { "proposals": [] }.',
      '',
      'AVAILABLE PROJECTS:',
      invLines || '(none)',
      targetProj
        ? `PRIMARY TARGET PROJECT: id="${targetProj._id}", title="${targetProj.title}", slug="${targetProj.slug}", category="${targetProj.category}" — use actionType "update_project" with targetId "${targetProj._id}".`
        : 'If the discussed project matches any item in AVAILABLE PROJECTS, use actionType "update_project" with its exact id as targetId. If the discussed project is a brand-new project NOT present in AVAILABLE PROJECTS, use actionType "create_project" with targetId "" and populate patch.title plus all discussed specs.',
      '',
      'ALLOWED actionType VALUES:',
      'update_project, create_project, update_blog, create_blog, update_settings, update_knowledge, create_skill, update_skill, create_experience, update_experience, create_testimonial, update_testimonial, create_public_instruction, update_public_instruction',
      '',
      'PROJECT PATCH SCHEMA (only include fields grounded in the conversation/draft — never invent fake URLs or stats):',
      '- title, category ("fullstack"|"frontend"|"backend"|"ai"|"mobile"|"other"), status ("draft"|"published"), featured (boolean)',
      '- description (string, 1-2 sentences), longDescription (string, full problem/architecture case study), purpose (string), inspiration (string), personalNote (string), role (string), timeline (string)',
      '- technologies (string[]), tags (string[]), contributions (string[])',
      '- features: array of { "title": string, "description": string }',
      '- challenges: array of { "title": string, "problem": string, "solution": string }',
      '- impact: { "summary": string, "metrics": [{ "value": string, "label": string }] }',
      '- links: { "live": string, "github": string, "demo": string }',
      '',
      'OUTPUT FORMAT:',
      '{ "proposals": [ { "actionType": "update_project", "targetId": "p1", "targetLabel": "Project Title", "summary": "Short summary", "reason": "Why", "patch": { ... } } ] }'
    ].join('\n');

    const recentSlice = (llmHistory || [])
      .slice(-16)
      .map((m) => `${m.role === 'assistant' ? 'Assistant' : 'User'}: ${String(m.content || '').slice(0, 1800)}`)
      .join('\n\n');

    const extractionMessages = [
      {
        role: 'user',
        content: [
          'CONVERSATION CONTEXT:',
          recentSlice || `User: ${cleanPrompt}`,
          '',
          'LATEST ASSISTANT DRAFT:',
          String(assistantDraft || '').slice(0, 3500),
          '',
          'Extract the concrete { "proposals": [...] } JSON payload now.'
        ].join('\n')
      }
    ];

    const overrideModelSpec = preferredModel?.model
      ? {
          provider: preferredModel.provider || 'gemini',
          model: preferredModel.model,
          apiMethod: preferredModel.provider === 'gemini' ? 'generateContent' : 'chat_completions',
          disableFallback: false
        }
      : null;

    const extRes = await aiModelService.executeTaskGeneration({
      taskKey: 'structured_cms_updates',
      systemInstruction: extractSystem,
      messages: extractionMessages,
      temperature: 0.1,
      maxTokens: 1900,
      timeoutMs: 14000,
      overrideModelSpec,
      jsonObjectMode: true,
      requiredCapabilities: ['structuredOutput']
    });

    const rawText = String(extRes?.text || '').trim();
    const cleaned = rawText
      .replace(/^```(?:json-proposal|jsonc|json|proposal)?\s*/i, '')
      .replace(/```\s*$/i, '')
      .trim();
    const jsonSlice = extractFirstJsonValue(cleaned) || cleaned;
    const parsed = JSON.parse(jsonSlice);
    const list = Array.isArray(parsed)
      ? parsed
      : Array.isArray(parsed?.proposals)
        ? parsed.proposals
        : parsed && typeof parsed === 'object'
          ? [parsed]
          : [];
    return list.map((item) => normalizeRawProposalItem(item, focusProjectId)).filter(Boolean);
  } catch (err) {
    console.warn('[adminAiService] Structured proposal recovery extraction notice:', err.message);
    return [];
  }
}

// ===== MAIN COPILOT CHAT ORCHESTRATOR =====
async function sendAdminAiMessage(
  {
    prompt,
    focusProjectId = '',
    mode = 'auto',
    saveAsInstruction = false,
    instructionTitle = '',
    instructionScope = 'private',
    modelOverride = null
  },
  actor = null
) {
  const cleanPrompt = String(prompt || '').trim();
  if (!cleanPrompt) throw new Error('Message is required.');

  const actorMeta = getActorMeta(actor);
  const capabilities = getActorCapabilities(actor);
  const ownerIdentity = getPrimaryOwnerIdentity();
  const isAdminActor = actorMeta.role === 'admin';
  const isEditorActor = actorMeta.role === 'editor';
  const isViewerActor = actorMeta.role === 'viewer';

  if (saveAsInstruction) {
    if (isViewerActor) {
      throw denyCopilotAction(
        actor,
        'create_denied',
        'admin_ai_instruction',
        '',
        'Forbidden: Viewers have read-only access and cannot save AI instructions.'
      );
    }
    const requestedScope = normalizeScope(instructionScope, isEditorActor ? 'temporary' : 'private');
    if (isEditorActor && requestedScope !== 'temporary') {
      throw denyCopilotAction(
        actor,
        'create_denied',
        'admin_ai_instruction',
        '',
        'Forbidden: Editors can only save Temporary session rules; Private and Public AI rules require an Administrator.'
      );
    }
  }

  if (detectSecretExfiltrationRequest(cleanPrompt)) {
    return {
      blocked: true,
      reply:
        'Security policy blocks exposing environment secrets, API keys, password hashes, private visitor transcripts, or weakening authentication/RBAC controls.',
      proposals: []
    };
  }

  const rawNormMode = VALID_MODES.includes(mode) ? mode : 'auto';
  const normMode = isViewerActor && rawNormMode === 'plan' ? 'auto' : rawNormMode;
  const freshState = loadState();
  const thread = getUserThread(freshState, actor);

  const tempSyntheticUserMsg = {
    id: 'adm_ai_' + Date.now() + '_u_' + crypto.randomBytes(2).toString('hex'),
    role: 'admin',
    mode: normMode,
    content: cleanPrompt,
    actorId: actorMeta.id,
    actorEmail: actorMeta.email,
    actorName: actorMeta.name,
    actorRole: actorMeta.role,
    createdAt: new Date().toISOString()
  };

  const historyWithCurrent = [...thread.messages, tempSyntheticUserMsg];
  const activePrivate = isAdminActor
    ? freshState.persistentInstructions.filter((i) => i.scope === 'private' && i.active !== false)
    : [];
  const activePublic = freshState.persistentInstructions.filter((i) => i.scope === 'public' && i.active !== false);
  const activeTemp = isViewerActor ? [] : thread.temporaryInstructions.filter((i) => i.active !== false);
  const conflicts = detectInstructionConflicts([...activePrivate, ...activePublic, ...activeTemp]);

  const intentCtx = classifyConversationalIntent(cleanPrompt, {
    mode: normMode,
    history: historyWithCurrent,
    focusProjectId
  });
  intentCtx.actorMeta = actorMeta;
  const intent = intentCtx.intent;
  const taskKey = mapIntentAndPromptToTaskKey(intent, cleanPrompt, normMode);

  const recentTextForContext = thread.messages
    .slice(-8)
    .map((m) => String(m.content || ''))
    .join('\n');
  const retrieved = await retrieveWorkspaceContextAsync(cleanPrompt, {
    mode: normMode,
    focusProjectId,
    intent,
    recentText: recentTextForContext,
    actor: actorMeta
  });
  const focusNote = focusProjectId ? `\nACTIVE PROJECT FOCUS: ${focusProjectId}` : '';

  const intentDirectives = {
    casual_chat:
      'INTENT: CASUAL CONVERSATION. Respond warmly, naturally, and briefly (1-3 sentences). Match the user’s conversational tone. Do NOT inspect the website, do NOT recite capabilities, do NOT use headings or bullet lists, and do NOT emit json-proposal blocks.',
    general_question:
      'INTENT: GENERAL DISCUSSION / OPINION / REASONING. Answer the question directly with genuine perspective and reasoning. Reference real portfolio context only when relevant. Do NOT dump a list of Copilot features or stage unsolicited json-proposals.',
    website_question:
      'INTENT: WEBSITE / CMS QUESTION. Answer directly and accurately from the verified CMS and instruction data below. Be concise and clear; do not stage changes unless asked.',
    inspection:
      'INTENT: INSPECTION / AUDIT REQUEST. Use verified CMS data, allowlisted file excerpts, and routes below to present real findings (clearly separating Verified vs Inferred vs Unavailable). Do not emit json-proposal blocks unless asked to stage fixes.',
    instruction_teaching:
      'INTENT: AI INSTRUCTION / TEACHING. Preserve prior conversation context (especially if referring to an earlier goal or direction). Respect Private vs Public vs Temporary scope. When an Administrator teaches or updates the Public AI, emit a ```json-proposal``` block with actionType "create_public_instruction" or "update_public_instruction" (if non-Admin, inform them that Public/Private AI rules require an Administrator).',
    action_request:
      'INTENT: CMS UPDATE / ACTION REQUEST. Use prior conversation context to resolve follow-ups like "reflect that", "stage it", or "populate the project". When the user has permission for the requested scope, prepare concrete reviewable changes inside a ```json-proposal``` block and never claim changes are live or staged unless you emit the ```json-proposal``` block in the SAME response. Otherwise explain which role permission is required.',
    prompt_generation:
      'INTENT: PROMPT GENERATION. Write the requested prompt cleanly inside a ```markdown code fence so the user can copy it directly. NEVER emit json-proposal blocks or claim to stage CMS records.'
  };

  const modeDirective =
    intent === 'prompt_generation'
      ? 'MODE: PROMPT STUDIO — Deliver a clean, well-structured, ready-to-copy prompt in a ```markdown block.'
      : normMode === 'inspect'
        ? 'MODE: INSPECT SITE & CODE — Ground findings in exact verified CMS values, files, and routes.'
        : normMode === 'plan'
          ? 'MODE: PLAN & STAGE EDITS — Organize requested changes clearly and stage ```json-proposal blocks sharing a batchId & batchTitle.'
          : 'MODE: AUTO COPILOT — Judge the user’s conversational intent first and respond accordingly.';

  const conversationDirectionNote =
    intentCtx.isFollowUp && intentCtx.convCtx.latestDirectionText
      ? `\nRECENT CONVERSATION THREAD CONTEXT: Earlier in this chat ${actorMeta.name.split(/\s+/)[0]} wrote: "${intentCtx.convCtx.latestDirectionText}"`
      : '';

  const roleConstraintLines = isViewerActor
    ? [
        `RBAC ROLE CONSTRAINT (VIEWER — READ-ONLY):`,
        `- ${actorMeta.name} (${actorMeta.email}) has the VIEWER role.`,
        `- Answer questions, summarize portfolio data, and inspect architecture/content safely, but NEVER stage CMS proposals and NEVER claim to modify content, settings, or AI rules.`,
        `- Do NOT reference or reveal any Private Admin rules.`
      ]
    : isEditorActor
      ? [
          `RBAC ROLE CONSTRAINT (EDITOR):`,
          `- ${actorMeta.name} (${actorMeta.email}) has the EDITOR role.`,
          `- Editors may stage or apply content proposals ONLY for Projects, Blogs, Skills, Experience, and Testimonials.`,
          `- Editors CANNOT modify Site Settings, Knowledge Base, Public AI rules, Private Admin rules, or AI Model Control. If asked to change those Admin-only areas, clearly explain that Administrator permission is required and do NOT emit json-proposal blocks for them.`
        ]
      : [];

  const systemParts = [
    'COPILOT IDENTITY & AUTHENTICATED PARTICIPANTS:',
    '- You are the GEEOOH AI Copilot inside the authenticated Admin workspace.',
    `- Portfolio Owner: ${ownerIdentity.name} (${ownerIdentity.email}) — the creator and owner of the GEEOOH portfolio.`,
    `- Current Authenticated User: ${actorMeta.name} (${actorMeta.email}), Role: ${actorMeta.role.toUpperCase()}${actorMeta.isOwner ? ' (Portfolio Owner)' : ' (Team Member — distinct from Portfolio Owner)'}.`,
    actorMeta.isOwner
      ? `- Address ${actorMeta.name.split(/\s+/)[0]} naturally as the portfolio owner.`
      : `- IMPORTANT IDENTITY BOUNDARY: You are currently assisting ${actorMeta.name} (${actorMeta.role}), NOT ${ownerIdentity.name}. Address ${actorMeta.name.split(/\s+/)[0]} by their own name and respect their ${actorMeta.role} permissions.`,
    'Talk like a smart, warm, technically capable assistant — never like a rigid status page.',
    modeDirective,
    intentDirectives[intent] || intentDirectives.general_question,
    ...roleConstraintLines,
    '',
    'CONVERSATION & ANTI-ADVERTISEMENT RULES:',
    '- NEVER start a reply with "I read your request...", "Using live verified workspace context...", or "Here is how I can help right now...".',
    intentCtx.wantsCapabilitiesHelp
      ? '- The user explicitly asked what you can do; give a concise, practical overview.'
      : '- NEVER advertise or list all Copilot capabilities unless the user explicitly asks what you can do.',
    '- Keep simple or casual replies brief and natural without headings or bullet points.',
    '- Maintain distinction between temporary conversation discussion (stay in chat), Private Admin rules, Published Public AI rules, and CMS content. Never silently turn temporary discussion into permanent instructions.',
    '',
    'HONESTY & SECURITY BOUNDARIES:',
    '- Never invent projects, metrics, testimonials, live URLs, files, routes, or browser test results.',
    '- Never expose API keys, secrets, `.env` values, password hashes, or private visitor transcripts.',
    '- Never claim a website change is live OR staged in Pending Proposals unless a valid ```json-proposal block is actually included in your message.',
    '',
    'ACTIVE INSTRUCTIONS BY SCOPE:',
    ...(isAdminActor
      ? ['PRIVATE ADMIN RULES (Copilot only): ' + (activePrivate.map((i, idx) => `${idx + 1}. [${i.title}]: ${i.content}`).join(' | ') || '(none)')]
      : []),
    'PUBLIC AI RULES (Live for visitors): ' + (activePublic.map((i, idx) => `${idx + 1}. [id=${i.id}] [${i.title}]: ${i.content}`).join(' | ') || '(none)'),
    ...(!isViewerActor
      ? ['TEMPORARY SESSION RULES: ' + (activeTemp.map((i, idx) => `${idx + 1}. [${i.title}]: ${i.content}`).join(' | ') || '(none)')]
      : []),
    conflicts.length
      ? 'ACTIVE RULE CONFLICTS: ' + conflicts.map((c) => `${c.instructionATitle} vs ${c.instructionBTitle}: ${c.reason}`).join('; ')
      : ''
  ];

  // Include ```json-proposal schema ONLY when user has staging permission and intent/mode supports staging
  if (
    !isViewerActor &&
    (intent === 'action_request' ||
      (isAdminActor && intent === 'instruction_teaching') ||
      normMode === 'plan' ||
      (intent !== 'casual_chat' && intent !== 'prompt_generation' && (Boolean(focusProjectId) || intentCtx.recentCmsOrProjectContext)))
  ) {
    const exampleTargetProj =
      (focusProjectId && (retrieved.snapshot?.projects || []).find((p) => p._id === focusProjectId || p.slug === focusProjectId)) ||
      (retrieved.snapshot?.projects || [])[0] ||
      null;
    const exampleProjId = exampleTargetProj?._id || 'p1';
    const exampleProjTitle = exampleTargetProj?.title || 'Project Title';

    systemParts.push(
      '',
      'STAGED PROPOSAL SCHEMA (emit ONLY when staging concrete permitted updates — omit for pure discussion/questions):',
      '```json-proposal',
      `[{ "actionType": "update_project", "targetId": "${exampleProjId}", "targetLabel": "${exampleProjTitle}", "summary": "Populate missing project specs", "reason": "Complete project case study fields", "patch": { "description": "...", "longDescription": "...", "purpose": "...", "technologies": ["..."], "features": [{ "title": "Feature", "description": "What it does" }], "challenges": [{ "title": "Challenge", "problem": "...", "solution": "..." }], "role": "...", "timeline": "2026" } }]`,
      '```',
      'For multi-section updates, include one proposal object per step in the array sharing the same batchId, batchTitle, and sequential stepIndex.',
      'For create_project, use actionType "create_project" with targetId "" and include at least patch.title, patch.category, patch.description, patch.status ("draft" or "published").',
      ...(isAdminActor
        ? ['For create_public_instruction / update_public_instruction, always format patch as: { "title": "Short Rule Title", "content": "Full instruction text for the Public AI" }.']
        : []),
      `Allowed actionType values for ${actorMeta.role.toUpperCase()}: ${capabilities.allowedProposalActions.join(', ')}.`,
      'CRITICAL HONESTY RULE: A proposal is ONLY staged if you emit the ```json-proposal code block right inside this reply. NEVER say "I have successfully staged..." or "Please review the pending proposal" without emitting the ```json-proposal block.'
    );
  }

  if (focusNote) systemParts.push(focusNote);
  if (conversationDirectionNote) systemParts.push(conversationDirectionNote);
  systemParts.push('', retrieved.contextText);

  const systemInstruction = systemParts.filter((line) => line !== undefined && line !== null).join('\n');
  const llmTemperature =
    intent === 'casual_chat' ? 0.65 : intent === 'general_question' ? 0.55 : intent === 'prompt_generation' ? 0.45 : 0.3;

  const overrideModelSpec =
    modelOverride && typeof modelOverride === 'object' && modelOverride.model
      ? {
          provider: String(modelOverride.provider || '').trim(),
          model: String(modelOverride.model || '').trim(),
          apiMethod: String(modelOverride.apiMethod || 'auto').trim(),
          disableFallback: Boolean(modelOverride.disableFallback)
        }
      : null;

  const llmHistory = thread.messages
    .filter((m) => m.content && (m.role === 'admin' || m.role === 'user' || m.role === 'assistant'))
    .slice(-16)
    .map((m) => ({ role: m.role === 'assistant' ? 'assistant' : 'user', content: String(m.content) }));
  llmHistory.push({ role: 'user', content: cleanPrompt });

  const requiredCaps = ['text'];
  if (intent === 'inspection' || taskKey === 'website_inspection' || taskKey === 'code_analysis' || taskKey === 'complex_reasoning') {
    requiredCaps.push('reasoning');
  }
  if (intent === 'action_request' || normMode === 'plan' || taskKey === 'proposal_generation' || taskKey === 'structured_cms_updates') {
    requiredCaps.push('structuredOutput');
  }

  // Execute real AI generation; never return fabricated fake HTTP 200 on provider failure
  const llmRes = await aiModelService.executeTaskGeneration({
    taskKey,
    systemInstruction,
    messages: llmHistory,
    temperature: llmTemperature,
    maxTokens: 1900,
    timeoutMs: 16000,
    overrideModelSpec,
    requiredCapabilities: requiredCaps
  });

  // Persist optional instruction only after AI generation succeeds cleanly
  let savedInstructionResult = null;
  if (saveAsInstruction) {
    savedInstructionResult = addPersistentInstruction(
      {
        title: instructionTitle,
        content: cleanPrompt,
        scope: normalizeScope(instructionScope, isEditorActor ? 'temporary' : 'private'),
        active: true
      },
      actor
    );
  }

  const commitState = loadState();
  const commitThread = ensureUserThread(commitState, actor);
  commitThread.messages.push(tempSyntheticUserMsg);

  const parsed = parseJsonProposalsFromReply(llmRes.text, focusProjectId);
  let replyText = redactSecrets(parsed.displayText || llmRes.text);
  const replyClaimedStaging = replyClaimsProposalStaged(replyText);
  const explicitlyRequestedPrompt =
    /\b(?:write|generate|create|draft|refine|rewrite|improve)\s+(?:a\s+|an\s+|the\s+)?(?:[a-z0-9-]+\s+){0,4}prompt\b/i.test(
      cleanPrompt
    );

  const allowStagingForIntent =
    !isViewerActor &&
    (intent === 'action_request' ||
      (isAdminActor && intent === 'instruction_teaching') ||
      normMode === 'plan' ||
      (replyClaimedStaging && !explicitlyRequestedPrompt));

  let rawProposals = allowStagingForIntent ? parsed.proposals : [];

  // Structured JSON extraction recovery if staging was intended OR model claimed it staged, yet emitted 0 JSON proposals
  const shouldAttemptStructuredRecovery =
    !isViewerActor &&
    !rawProposals.length &&
    !explicitlyRequestedPrompt &&
    (intent === 'action_request' ||
      normMode === 'plan' ||
      replyClaimedStaging ||
      (normMode !== 'prompt' && intentCtx.recentCmsOrProjectContext && intentCtx.isFollowUp));

  if (shouldAttemptStructuredRecovery) {
    const extracted = await extractStructuredProposalsViaAi({
      cleanPrompt,
      assistantDraft: llmRes.text,
      snapshot: retrieved.snapshot,
      focusProjectId,
      llmHistory,
      preferredModel: { provider: llmRes.provider, model: llmRes.model }
    });
    if (extracted.length) {
      rawProposals = extracted;
    }
  }

  // Deterministic fallback extraction if real AI omitted json-proposal on a supported direct edit command
  if (!isViewerActor && !rawProposals.length && allowStagingForIntent) {
    const detFallback = buildDeterministicResponse(cleanPrompt, normMode, retrieved, focusProjectId, intentCtx);
    if (detFallback.proposals && detFallback.proposals.length) {
      rawProposals = detFallback.proposals;
    }
  }

  const assistantMsgId = 'adm_ai_' + Date.now() + '_a_' + crypto.randomBytes(2).toString('hex');
  const defaultBatchId = rawProposals.length > 1 ? 'batch_' + Date.now() + '_' + crypto.randomBytes(2).toString('hex') : null;
  const createdProposals = [];
  const rejectedValidationNotes = [];

  if (isViewerActor) {
    if (rawProposals.length || replyClaimedStaging || rawNormMode === 'plan') {
      rejectedValidationNotes.push('Read-only Viewer accounts cannot stage or mutate CMS content or AI instructions.');
    }
    rawProposals = [];
  }

  rawProposals.forEach((p, idx) => {
    const check = resolveAndValidateProposal(p, retrieved.snapshot, focusProjectId);
    if (!check.valid) {
      rejectedValidationNotes.push(check.reason);
      return;
    }
    if (!capabilities.allowedProposalActions.includes(check.actionType)) {
      const denyMsg = `Proposal action "${check.actionType}" requires an Administrator account and cannot be staged by role "${actorMeta.role}".`;
      rejectedValidationNotes.push(denyMsg);
      cmsStore.recordActivity({
        actor,
        action: 'stage_proposal_denied',
        resourceType: 'admin_ai_proposal',
        summary: denyMsg,
        status: 'denied',
        details: { actionType: check.actionType }
      });
      return;
    }
    const rec = normalizeProposalRecord({
      id: 'prop_' + Date.now() + '_' + idx + '_' + crypto.randomBytes(2).toString('hex'),
      batchId: p.batchId || defaultBatchId,
      batchTitle: p.batchTitle || (defaultBatchId ? 'Coordinated Multi-Step Update' : null),
      stepIndex: typeof p.stepIndex === 'number' ? p.stepIndex : idx + 1,
      dependsOn: Array.isArray(p.dependsOn) ? p.dependsOn : [],
      actionType: check.actionType,
      entityType: check.entityType,
      targetId: check.targetId,
      targetLabel: check.targetLabel,
      summary: check.summary,
      reason: check.reason,
      currentValue: check.currentValue,
      proposedValue: check.proposedValue,
      patch: check.patch,
      validationStatus: check.validationStatus,
      conversationMessageId: assistantMsgId,
      status: 'pending',
      requestedById: actorMeta.id,
      requestedByEmail: actorMeta.email,
      requestedByName: actorMeta.name,
      requestedByRole: actorMeta.role,
      createdAt: new Date().toISOString()
    });
    commitState.pendingProposals.unshift(rec);
    createdProposals.push(rec);
  });

  if (createdProposals.length) {
    cmsStore.recordActivity({
      actor,
      action: 'stage_proposal',
      resourceType: 'admin_ai_proposal',
      resourceId: createdProposals[0].id,
      summary: `Staged ${createdProposals.length} AI proposal(s): ${createdProposals.map((p) => p.targetLabel).slice(0, 3).join(', ')}`,
      status: 'success',
      details: {
        proposalIds: createdProposals.map((p) => p.id),
        actionTypes: createdProposals.map((p) => p.actionType)
      }
    });
  }

  // Never attach promptArtifact (which triggers "Refine Prompt" button) if CMS proposals were actually staged or user didn't want a prompt
  let promptArtifact = null;
  if (intent === 'prompt_generation' && !createdProposals.length && !replyClaimedStaging) {
    const m = replyText.match(/```(?:markdown|md|prompt|text)?\s*([\s\S]*?)```/i);
    promptArtifact = (m && m[1] ? m[1].trim() : replyText).slice(0, 8000);
  }

  if (rejectedValidationNotes.length) {
    replyText += `\n\n> **Proposal Permission / Validation Notice:** ${rejectedValidationNotes[0]}`;
  }

  // Hard honesty invariant: never leave an ungrounded "I have successfully staged..." claim when 0 proposals were created
  if (createdProposals.length === 0 && replyClaimsProposalStaged(replyText)) {
    const failureHint = rejectedValidationNotes.length
      ? rejectedValidationNotes[0]
      : isViewerActor
        ? 'Viewers have read-only access and cannot stage changes.'
        : 'No structured CMS patch was produced in this turn, so nothing was added to Pending Proposals yet.';
    replyText = [
      `> **No Proposal Staged:** ${failureHint}`,
      '',
      ...(isViewerActor
        ? []
        : ['To stage this cleanly, make sure **Target Context** points to the right project (or tell me if this is a brand-new project to create) and say **"Stage the update now"** with the exact fields to save.', '']),
      '---',
      replyText
    ].join('\n');
  }

  const effectiveIntent = createdProposals.length > 0 && intent === 'prompt_generation' ? 'action_request' : intent;

  const fallbackInfo = llmRes.fallbackInfo || { usedFallback: Boolean(llmRes.usedFallback) };
  const modelUsed = {
    provider: llmRes.provider,
    model: llmRes.model,
    apiMethod: llmRes.apiMethod,
    taskKey,
    usedFallback: Boolean(fallbackInfo.usedFallback),
    originalProvider: fallbackInfo.originalProvider || null,
    originalModel: fallbackInfo.originalModel || null,
    fallbackReason: fallbackInfo.reason || null,
    latencyMs: llmRes.latencyMs,
    usage: llmRes.usage || null
  };

  const assistantMsg = {
    id: assistantMsgId,
    role: 'assistant',
    mode: normMode,
    intent: effectiveIntent,
    taskKey,
    content: replyText,
    citations: retrieved.sourcesUsed,
    promptArtifact,
    batchId: createdProposals[0]?.batchId || null,
    attachedProposals: createdProposals.map((p) => p.id),
    provider: llmRes.provider,
    model: llmRes.model,
    apiMethod: llmRes.apiMethod,
    modelUsed,
    fallbackInfo,
    forActorEmail: actorMeta.email,
    createdAt: new Date().toISOString()
  };

  commitThread.messages.push(assistantMsg);
  if (commitThread.messages.length > 150) commitThread.messages = commitThread.messages.slice(-150);
  if (commitState.pendingProposals.length > 60) commitState.pendingProposals = commitState.pendingProposals.slice(-60);
  saveState(commitState);

  return {
    blocked: false,
    intent: effectiveIntent,
    taskKey,
    modelUsed,
    fallbackInfo,
    selectableModels: aiModelService.getSelectableModelsOverview(),
    message: assistantMsg,
    proposals: createdProposals,
    conflicts,
    savedInstruction: savedInstructionResult?.instruction || null,
    instructionConflicts: savedInstructionResult?.conflicts || []
  };
}

// ===== REAL PROPOSAL EXECUTION & LIFECYCLE (JSON + MONGODB DUAL SYNC) =====
async function findMongoDocByTarget(Model, targetId = '', targetLabel = '', matchField = 'title') {
  if (!isMongoReady() || !Model || typeof Model.findOne !== 'function') return null;
  try {
    const orClauses = [];
    const cleanId = String(targetId || '').trim();
    const cleanLabel = String(targetLabel || '').trim();
    if (/^[a-f0-9]{24}$/i.test(cleanId)) orClauses.push({ _id: cleanId });
    if (cleanId) {
      orClauses.push({ slug: cleanId });
      if (matchField !== 'title') orClauses.push({ [matchField]: new RegExp(`^${escapeRegExp(cleanId)}$`, 'i') });
    }
    if (cleanLabel) {
      orClauses.push({ slug: cmsStore.slugify(cleanLabel) });
      orClauses.push({ [matchField]: new RegExp(`^${escapeRegExp(cleanLabel)}$`, 'i') });
    }
    if (!orClauses.length) return null;
    return await Model.findOne({ $or: orClauses }).lean();
  } catch (_) {
    return null;
  }
}

async function applyMongoMirrorUpdate(Model, mongoDoc, payload) {
  if (!isMongoReady() || !Model || !mongoDoc?._id) return null;
  try {
    const cleanSet = { ...payload };
    delete cleanSet._id;
    delete cleanSet.__v;
    delete cleanSet.missingFields;
    delete cleanSet.completenessScore;
    delete cleanSet.createdAt;
    if (cleanSet.status) {
      cleanSet.published = cleanSet.status === 'published';
    }
    return await Model.findByIdAndUpdate(mongoDoc._id, { $set: cleanSet }, { new: true }).lean();
  } catch (_) {
    return null;
  }
}

async function createMongoMirrorDoc(Model, payload) {
  if (!isMongoReady() || !Model || typeof Model.create !== 'function') return null;
  try {
    const cleanDoc = { ...payload };
    delete cleanDoc._id;
    delete cleanDoc.__v;
    delete cleanDoc.missingFields;
    delete cleanDoc.completenessScore;
    if (cleanDoc.status) {
      cleanDoc.published = cleanDoc.status === 'published';
    }
    return await Model.create(cleanDoc);
  } catch (_) {
    return null;
  }
}

async function executeProposalMutationAsync(prop, actor) {
  const actorMeta = getActorMeta(actor);
  const capabilities = getActorCapabilities(actor);
  if (!['admin', 'editor'].includes(actorMeta.role)) {
    throw denyCopilotAction(
      actor,
      'apply_proposal_denied',
      'admin_ai_proposal',
      prop.id,
      'Forbidden: Editor or Admin role required to approve AI proposals.'
    );
  }
  if (!capabilities.allowedProposalActions.includes(prop.actionType)) {
    throw denyCopilotAction(
      actor,
      'apply_proposal_denied',
      'admin_ai_proposal',
      prop.id,
      `Forbidden: Proposal action "${prop.actionType}" requires an Administrator account.`
    );
  }
  const securityBlock = isBlockedMutationAction(prop.actionType, prop.patch, prop.summary);
  if (securityBlock) {
    throw denyCopilotAction(actor, 'apply_proposal_denied', 'admin_ai_proposal', prop.id, securityBlock);
  }

  let appliedResult = null;
  if (prop.actionType === 'update_project') {
    const candidates = [prop.targetId, prop.targetLabel ? cmsStore.slugify(prop.targetLabel) : '', prop.targetLabel]
      .map((v) => String(v || '').trim())
      .filter((v, idx, arr) => v && arr.indexOf(v) === idx);
    for (const candidate of candidates) {
      try {
        appliedResult = await projectSyncService.updateProject(candidate, prop.patch, actor);
        if (appliedResult) break;
      } catch (err) {
        if (err && err.status && err.status !== 404) throw err;
      }
    }
    if (!appliedResult) {
      const err = new Error('Target project not found.');
      err.status = 404;
      throw err;
    }
  } else if (prop.actionType === 'create_project') {
    appliedResult = await projectSyncService.createProject(prop.patch, actor);
  } else if (prop.actionType === 'create_blog') {
    appliedResult = await blogSyncService.createBlog(prop.patch, actor);
  } else if (prop.actionType === 'update_blog') {
    const candidates = [prop.targetId, prop.targetLabel ? cmsStore.slugify(prop.targetLabel) : '', prop.targetLabel]
      .map((v) => String(v || '').trim())
      .filter((v, idx, arr) => v && arr.indexOf(v) === idx);
    for (const candidate of candidates) {
      try {
        appliedResult = await blogSyncService.updateBlog(candidate, prop.patch, actor);
        if (appliedResult) break;
      } catch (err) {
        if (err && err.status && err.status !== 404) throw err;
      }
    }
    if (!appliedResult) {
      const err = new Error('Target blog post not found.');
      err.status = 404;
      throw err;
    }
  } else if (prop.actionType === 'update_settings') {
    appliedResult = cmsStore.updateSettings(prop.patch, actor);
    try {
      require('./maintenanceSchedulerService').rescheduleMaintenanceAutoReopen({ source: 'admin_ai_update' });
    } catch (_) {}
  } else if (prop.actionType === 'update_knowledge') {
    appliedResult = personalKnowledge.saveAdminKnowledge(prop.patch);
    cmsStore.recordActivity({
      actor,
      action: 'update',
      resourceType: 'ai_knowledge',
      summary: `Approved Admin AI proposal: ${prop.summary}`
    });
  } else if (prop.actionType === 'create_skill') {
    const cmsCollectionSyncService = require('./cmsCollectionSyncService');
    appliedResult = await cmsCollectionSyncService.createSkill(prop.patch, actor);
  } else if (prop.actionType === 'update_skill') {
    const cmsCollectionSyncService = require('./cmsCollectionSyncService');
    appliedResult = await cmsCollectionSyncService.updateSkill(prop.targetId || prop.targetLabel || prop.patch?.name, prop.patch, actor);
    if (!appliedResult) {
      const err = new Error('Target skill not found.');
      err.status = 404;
      throw err;
    }
  } else if (prop.actionType === 'create_experience') {
    const cmsCollectionSyncService = require('./cmsCollectionSyncService');
    appliedResult = await cmsCollectionSyncService.createExperience(prop.patch, actor);
  } else if (prop.actionType === 'update_experience') {
    const cmsCollectionSyncService = require('./cmsCollectionSyncService');
    appliedResult = await cmsCollectionSyncService.updateExperience(prop.targetId || prop.targetLabel || prop.patch?.title, prop.patch, actor);
    if (!appliedResult) {
      const err = new Error('Target experience entry not found.');
      err.status = 404;
      throw err;
    }
  } else if (prop.actionType === 'create_testimonial') {
    const cmsCollectionSyncService = require('./cmsCollectionSyncService');
    appliedResult = await cmsCollectionSyncService.createTestimonial(prop.patch, actor);
  } else if (prop.actionType === 'update_testimonial') {
    const cmsCollectionSyncService = require('./cmsCollectionSyncService');
    appliedResult = await cmsCollectionSyncService.updateTestimonial(prop.targetId || prop.targetLabel || prop.patch?.name, prop.patch, actor);
    if (!appliedResult) {
      const err = new Error('Target testimonial not found.');
      err.status = 404;
      throw err;
    }
  } else if (prop.actionType === 'create_public_instruction') {
    const resolvedTitle = prop.patch?.title || prop.patch?.instructionName || prop.patch?.name || prop.targetLabel;
    const resolvedContent =
      prop.patch?.content ||
      prop.patch?.instructionContent ||
      prop.patch?.instruction ||
      prop.patch?.rule ||
      prop.summary;
    const added = addPersistentInstruction(
      {
        title: resolvedTitle,
        content: resolvedContent,
        scope: 'public',
        active: prop.patch?.active !== false,
        tags: prop.patch?.tags || ['public-ai']
      },
      actor
    );
    appliedResult = added.instruction;
    if (appliedResult?.publicationStatus === 'failed') {
      const err = new Error(appliedResult.publicationError || 'Public AI rule publication verification failed.');
      err.status = 500;
      throw err;
    }
  } else if (prop.actionType === 'update_public_instruction') {
    const patchObj = { ...(prop.patch || {}), scope: 'public' };
    if (!patchObj.title && (patchObj.instructionName || patchObj.name)) {
      patchObj.title = patchObj.instructionName || patchObj.name;
    }
    if (!patchObj.content && (patchObj.instructionContent || patchObj.instruction || patchObj.rule)) {
      patchObj.content = patchObj.instructionContent || patchObj.instruction || patchObj.rule;
    }
    const updated = updatePersistentInstruction(
      prop.targetId,
      patchObj,
      actor
    );
    if (!updated) {
      const err = new Error('Target public AI instruction not found.');
      err.status = 404;
      throw err;
    }
    appliedResult = updated.instruction;
    if (appliedResult?.publicationStatus === 'failed') {
      const err = new Error(appliedResult.publicationError || 'Public AI rule publication verification failed.');
      err.status = 500;
      throw err;
    }
  } else {
    const err = new Error(`Unsupported proposal actionType: ${prop.actionType}`);
    err.status = 400;
    throw err;
  }

  return appliedResult;
}

async function approveProposal(proposalId, actor = null) {
  const approver = getActorMeta(actor);
  let st = loadState();
  const idx = st.pendingProposals.findIndex((p) => p.id === proposalId);
  if (idx === -1) {
    const existingHist = st.proposalHistory.find((h) => h.id === proposalId);
    if (existingHist) {
      return { ok: false, status: 409, message: `Proposal is already ${existingHist.status}.` };
    }
    return { ok: false, status: 404, message: 'Proposal not found.' };
  }

  const prop = st.pendingProposals[idx];
  if (prop.status !== 'pending' && prop.status !== 'draft') {
    return { ok: false, status: 409, message: `Proposal is already ${prop.status}.` };
  }

  // Transition pending -> applying
  prop.status = 'applying';
  saveState(st);

  try {
    const appliedResult = await executeProposalMutationAsync(prop, actor);
    // Reload state in case mutation (like create_public_instruction) updated admin-ai.json
    st = loadState();
    const curIdx = st.pendingProposals.findIndex((p) => p.id === proposalId);
    const resolved = curIdx !== -1 ? st.pendingProposals.splice(curIdx, 1)[0] : { ...prop };
    resolved.status = 'applied';
    resolved.resolvedAt = new Date().toISOString();
    resolved.resolvedBy = approver.email || 'admin';
    resolved.resolvedById = approver.id;
    resolved.resolvedByEmail = approver.email;
    resolved.resolvedByName = approver.name;
    resolved.resolvedByRole = approver.role;
    resolved.approvedById = approver.id;
    resolved.approvedByEmail = approver.email;
    resolved.approvedByName = approver.name;
    resolved.approvedByRole = approver.role;
    resolved.executionResult = {
      ok: true,
      summary: `Applied ${resolved.actionType} on ${resolved.targetLabel}`,
      targetId: String(appliedResult?._id || appliedResult?.id || resolved.targetId || '')
    };
    resolved.failureReason = undefined;
    resolved.error = undefined;

    st.proposalHistory.unshift(resolved);
    if (st.proposalHistory.length > 120) st.proposalHistory = st.proposalHistory.slice(0, 120);
    saveState(st);
    invalidatePublicCaches();

    cmsStore.recordActivity({
      actor,
      action: 'apply_proposal',
      resourceType: 'admin_ai_proposal',
      resourceId: resolved.id,
      summary: `Approved & applied AI proposal "${resolved.targetLabel}" (${resolved.actionType})`,
      status: 'success',
      details: {
        requestedByEmail: resolved.requestedByEmail,
        approvedByEmail: approver.email,
        actionType: resolved.actionType
      }
    });

    return { ok: true, proposal: resolved, result: appliedResult };
  } catch (err) {
    // Transition applying -> pending on 403 RBAC denial
    if (err.status === 403) {
      st = loadState();
      const curIdx = st.pendingProposals.findIndex((p) => p.id === proposalId);
      if (curIdx !== -1) st.pendingProposals[curIdx].status = 'pending';
      saveState(st);
      return { ok: false, status: 403, message: err.message };
    }

    st = loadState();
    const curIdx = st.pendingProposals.findIndex((p) => p.id === proposalId);
    const failed = curIdx !== -1 ? st.pendingProposals.splice(curIdx, 1)[0] : { ...prop };
    const failMsg = String(err.message || 'Apply failed').slice(0, 400);
    failed.status = 'failed';
    failed.error = failMsg;
    failed.failureReason = failMsg;
    failed.executionResult = { ok: false, error: failMsg };
    failed.resolvedAt = new Date().toISOString();
    failed.resolvedBy = approver.email || 'admin';
    failed.resolvedById = approver.id;
    failed.resolvedByEmail = approver.email;
    failed.resolvedByName = approver.name;
    failed.resolvedByRole = approver.role;
    st.proposalHistory.unshift(failed);
    if (st.proposalHistory.length > 120) st.proposalHistory = st.proposalHistory.slice(0, 120);
    saveState(st);

    cmsStore.recordActivity({
      actor,
      action: 'apply_proposal_failed',
      resourceType: 'admin_ai_proposal',
      resourceId: failed.id,
      summary: `Failed AI proposal "${failed.targetLabel}": ${failMsg}`,
      status: 'failed'
    });

    return { ok: false, status: err.status || 400, message: failed.error, proposal: failed };
  }
}

function resolveProposalNegative(proposalId, targetStatus, actor = null, reason = '') {
  const actorMeta = getActorMeta(actor);
  const capabilities = getActorCapabilities(actor);
  const st = loadState();
  const idx = st.pendingProposals.findIndex((p) => p.id === proposalId);
  if (idx === -1) {
    const existingHist = st.proposalHistory.find((h) => h.id === proposalId);
    if (existingHist) {
      return { ok: false, status: 409, message: `Proposal is already ${existingHist.status}.` };
    }
    return { ok: false, status: 404, message: 'Proposal not found.' };
  }
  const prop = st.pendingProposals[idx];
  if (!['admin', 'editor'].includes(actorMeta.role)) {
    denyCopilotAction(
      actor,
      `${targetStatus}_proposal_denied`,
      'admin_ai_proposal',
      prop.id,
      'Forbidden: Viewers cannot reject or cancel AI proposals.'
    );
    return { ok: false, status: 403, message: 'Forbidden: Viewers cannot reject or cancel AI proposals.' };
  }
  if (!capabilities.allowedProposalActions.includes(prop.actionType)) {
    const msg = `Forbidden: Proposal action "${prop.actionType}" can only be resolved by an Administrator.`;
    denyCopilotAction(actor, `${targetStatus}_proposal_denied`, 'admin_ai_proposal', prop.id, msg);
    return { ok: false, status: 403, message: msg };
  }
  if (prop.status !== 'pending' && prop.status !== 'draft') {
    return { ok: false, status: 409, message: `Proposal is already ${prop.status}.` };
  }

  st.pendingProposals.splice(idx, 1);
  prop.status = targetStatus;
  prop.resolutionNote = reason ? String(reason).trim().slice(0, 400) : undefined;
  prop.resolvedAt = new Date().toISOString();
  prop.resolvedBy = actorMeta.email || 'admin';
  prop.resolvedById = actorMeta.id;
  prop.resolvedByEmail = actorMeta.email;
  prop.resolvedByName = actorMeta.name;
  prop.resolvedByRole = actorMeta.role;
  prop.executionResult = { ok: false, outcome: targetStatus };

  st.proposalHistory.unshift(prop);
  if (st.proposalHistory.length > 120) st.proposalHistory = st.proposalHistory.slice(0, 120);
  saveState(st);

  cmsStore.recordActivity({
    actor,
    action: `${targetStatus}_proposal`,
    resourceType: 'admin_ai_proposal',
    resourceId: prop.id,
    summary: `${targetStatus === 'cancelled' ? 'Cancelled' : 'Rejected'} AI proposal "${prop.targetLabel}"`,
    status: 'success'
  });
  return { ok: true, proposal: prop };
}

function rejectProposal(proposalId, actor = null, reason = '') {
  return resolveProposalNegative(proposalId, 'rejected', actor, reason);
}

function cancelProposal(proposalId, actor = null, reason = '') {
  return resolveProposalNegative(proposalId, 'cancelled', actor, reason);
}

async function approveBatch(batchId, actor = null) {
  const st = loadState();
  const batchItems = st.pendingProposals
    .filter((p) => p.batchId === batchId && (p.status === 'pending' || p.status === 'draft'))
    .sort((a, b) => (a.stepIndex || 0) - (b.stepIndex || 0));

  if (!batchItems.length) {
    return { ok: false, status: 404, message: 'No pending proposals found for this batch.' };
  }

  const results = [];
  let appliedCount = 0;
  let failedCount = 0;
  let lastFailStatus = 400;

  for (const item of batchItems) {
    const out = await approveProposal(item.id, actor);
    results.push({ id: item.id, targetLabel: item.targetLabel, ok: out.ok, status: out.proposal?.status || (out.ok ? 'applied' : 'failed'), httpStatus: out.status, message: out.message });
    if (out.ok) appliedCount += 1;
    else {
      failedCount += 1;
      if (out.status) lastFailStatus = out.status;
    }
  }

  return {
    ok: failedCount === 0,
    status: failedCount > 0 && appliedCount === 0 ? lastFailStatus : 200,
    batchId,
    appliedCount,
    failedCount,
    results
  };
}

function rejectBatch(batchId, actor = null, reason = '') {
  const st = loadState();
  const batchItems = st.pendingProposals.filter(
    (p) => p.batchId === batchId && (p.status === 'pending' || p.status === 'draft')
  );
  if (!batchItems.length) {
    return { ok: false, status: 404, message: 'No pending proposals found for this batch.' };
  }
  const results = batchItems.map((item) => rejectProposal(item.id, actor, reason));
  const rejectedCount = results.filter((r) => r.ok).length;
  const firstErr = results.find((r) => !r.ok);
  if (rejectedCount === 0 && firstErr) {
    return { ok: false, status: firstErr.status || 403, message: firstErr.message || 'Could not reject batch.' };
  }
  return {
    ok: true,
    batchId,
    rejectedCount,
    proposals: results.map((r) => r.proposal).filter(Boolean)
  };
}

module.exports = {
  getAdminAiState,
  addPersistentInstruction,
  updatePersistentInstruction,
  deletePersistentInstruction,
  clearAdminChatHistory,
  detectInstructionConflicts,
  testInstructionImpact,
  retrieveWorkspaceContext,
  retrieveWorkspaceContextAsync,
  classifyConversationalIntent,
  parseJsonProposalsFromReply,
  replyClaimsProposalStaged,
  extractFirstJsonValue,
  sendAdminAiMessage,
  approveProposal,
  rejectProposal,
  cancelProposal,
  approveBatch,
  rejectBatch,
  safeReadCodeExcerpt
};
