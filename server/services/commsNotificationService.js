const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const DATA_DIR = path.resolve(__dirname, '../../data');
const NOTIFICATIONS_FILE = path.join(DATA_DIR, 'comms-notifications.json');

const VALID_CATEGORIES = ['ai_handover', 'security', 'system_error', 'delivery_failure', 'admin_event'];
const VALID_SEVERITIES = ['info', 'warning', 'error', 'critical', 'security'];
const VALID_STATUSES = ['new', 'acknowledged', 'dismissed'];
const MAX_NOTIFICATIONS = 500;

let ioRef = null;

function setIo(io) {
  ioRef = io || null;
}

const { writeAtomicSync } = require('./atomicJsonStore');
const commsPolicy = require('./commsPolicyService');
const chatFallbackStore = require('./chatFallbackStore');

function ensureDir(dir) {
  if (!fs.existsSync(dir)) {
    fs.mkdirSync(dir, { recursive: true });
  }
}

function writeJsonAtomic(filePath, data) {
  return writeAtomicSync(filePath, data, {
    publicErrorMessage: 'Unable to save notifications right now.'
  });
}

function loadState() {
  ensureDir(DATA_DIR);
  try {
    if (fs.existsSync(NOTIFICATIONS_FILE)) {
      const raw = fs.readFileSync(NOTIFICATIONS_FILE, 'utf8');
      if (raw && raw.trim()) {
        const parsed = JSON.parse(raw);
        return {
          version: Number(parsed.version || 1),
          notifications: Array.isArray(parsed.notifications) ? parsed.notifications : [],
          updatedAt: parsed.updatedAt || new Date().toISOString()
        };
      }
    }
  } catch (_) {}
  const def = { version: 1, notifications: [], updatedAt: new Date().toISOString() };
  writeJsonAtomic(NOTIFICATIONS_FILE, def);
  return def;
}

let mongoHydrated = false;

function isMongoReady() {
  try {
    const mongoose = require('mongoose');
    return Boolean(mongoose.connection && mongoose.connection.readyState === 1);
  } catch (_) {
    return false;
  }
}

function getNotificationModel() {
  try {
    return require('../models/SystemNotification');
  } catch (_) {
    return null;
  }
}

function syncNotificationToMongoAsync(item) {
  const Model = getNotificationModel();
  if (!Model || !isMongoReady() || !item?._id) return;
  Model.findOneAndUpdate(
    { _id: item._id },
    { $set: item },
    { upsert: true, new: true }
  ).catch(() => {});
}

async function hydrateFromMongoIfAvailable() {
  if (mongoHydrated || !isMongoReady()) return false;
  mongoHydrated = true;
  try {
    const Model = getNotificationModel();
    if (!Model) return false;
    const st = loadState();
    const remote = await Model.find({}).sort({ createdAt: -1 }).limit(MAX_NOTIFICATIONS).lean();
    if (Array.isArray(remote) && remote.length) {
      const byId = new Map(st.notifications.map((n) => [String(n._id), n]));
      for (const rn of remote) {
        const id = String(rn._id);
        const ln = byId.get(id);
        if (!ln || new Date(rn.updatedAt || rn.createdAt || 0).getTime() > new Date(ln.updatedAt || ln.createdAt || 0).getTime()) {
          byId.set(id, { ...rn, _id: id });
        }
      }
      st.notifications = Array.from(byId.values())
        .sort((a, b) => new Date(b.createdAt || 0) - new Date(a.createdAt || 0))
        .slice(0, MAX_NOTIFICATIONS);
      saveState(st);
    } else if (st.notifications.length) {
      st.notifications.forEach(syncNotificationToMongoAsync);
    }
    return true;
  } catch (_) {
    return false;
  }
}

function saveState(state, { changedNotifications = [] } = {}) {
  if (state.notifications.length > MAX_NOTIFICATIONS) {
    state.notifications = state.notifications
      .sort((a, b) => new Date(b.createdAt || 0) - new Date(a.createdAt || 0))
      .slice(0, MAX_NOTIFICATIONS);
  }
  state.updatedAt = new Date().toISOString();
  writeJsonAtomic(NOTIFICATIONS_FILE, state);
  changedNotifications.forEach(syncNotificationToMongoAsync);
  return state;
}

function redactText(val, maxLen = 500) {
  let s = String(val || '').trim();
  if (!s) return '';
  s = s
    .replace(/Bearer\s+[A-Za-z0-9._~+/=-]{8,}/gi, 'Bearer [REDACTED]')
    .replace(/\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{6,}\b/g, '[REDACTED_JWT]')
    .replace(/AIza[0-9A-Za-z_-]{16,}/g, '[REDACTED_KEY]')
    .replace(/gsk_[0-9A-Za-z_-]{12,}/g, '[REDACTED_KEY]');
  return s.slice(0, maxLen);
}

function sanitizeMetadata(meta = {}) {
  if (!meta || typeof meta !== 'object') return {};
  const clean = {};
  const forbiddenKeys = /password|token|secret|cookie|transcript|sharedHistory|rawMessages|chatHistory|visitorMessage/i;
  for (const k of Object.keys(meta).slice(0, 20)) {
    if (forbiddenKeys.test(k)) continue;
    const v = meta[k];
    if (v === null || v === undefined) continue;
    if (typeof v === 'string') clean[k] = redactText(v, 300);
    else if (typeof v === 'number' || typeof v === 'boolean') clean[k] = v;
    else if (typeof v === 'object' && !Array.isArray(v)) {
      const nested = {};
      for (const nk of Object.keys(v).slice(0, 12)) {
        if (forbiddenKeys.test(nk)) continue;
        if (typeof v[nk] === 'string' || typeof v[nk] === 'number' || typeof v[nk] === 'boolean') {
          nested[nk] = typeof v[nk] === 'string' ? redactText(v[nk], 180) : v[nk];
        }
      }
      clean[k] = nested;
    }
  }
  return clean;
}

function createNotification(payload = {}) {
  const st = loadState();
  const category = VALID_CATEGORIES.includes(payload.category) ? payload.category : 'admin_event';
  const severity = VALID_SEVERITIES.includes(payload.severity) ? payload.severity : 'info';
  const nowMs = Date.now();
  const nowIso = new Date(nowMs).toISOString();

  const dedupeKey = String(payload.dedupeKey || '').trim().slice(0, 140);
  const dedupeWindowMs = Number(payload.dedupeWindowMs || 15000);
  if (dedupeKey) {
    const existing = st.notifications.find(
      (n) =>
        n.dedupeKey === dedupeKey &&
        n.status === 'new' &&
        nowMs - new Date(n.createdAt || 0).getTime() < dedupeWindowMs
    );
    if (existing) {
      return { notification: existing, duplicate: true };
    }
  }

  let safeMessage = redactText(payload.message || payload.summary || '', 800);
  if (category === 'ai_handover' && (payload.consentMode === 'declined' || payload.privacyDeclined)) {
    safeMessage = 'Visitor requested assistance. Conversation history was not shared.';
  }

  const item = {
    _id: 'notif_' + nowMs + '_' + crypto.randomBytes(3).toString('hex'),
    category,
    severity,
    status: 'new',
    title: redactText(payload.title || 'Workspace Notification', 160),
    message: safeMessage,
    conversationId: payload.conversationId ? String(payload.conversationId).slice(0, 120) : null,
    shortRef: payload.shortRef ? String(payload.shortRef).slice(0, 24) : null,
    sourceModule: payload.sourceModule ? String(payload.sourceModule).slice(0, 80) : '',
    actorEmail: payload.actorEmail ? String(payload.actorEmail).toLowerCase().slice(0, 120) : '',
    metadata: sanitizeMetadata(payload.metadata),
    dedupeKey: dedupeKey || undefined,
    createdAt: nowIso,
    updatedAt: nowIso,
    acknowledgedAt: null,
    acknowledgedBy: null,
    dismissedAt: null,
    dismissedBy: null
  };

  st.notifications.unshift(item);
  saveState(st, { changedNotifications: [item] });

  try {
    if (ioRef) {
      commsPolicy.emitNotificationAuthorized(ioRef, item, 'comms:notification');
    }
  } catch (_) {}

  try {
    if (['ai_handover', 'security', 'system_error', 'delivery_failure'].includes(category)) {
      const pushService = require('./pushService');
      const pushCat = category === 'ai_handover' ? 'ai_handover' : 'system_alert';
      const targetUrl = item.conversationId
        ? `/pages/admin/messages?cid=${encodeURIComponent(item.conversationId)}`
        : '/pages/admin/messages?area=notifications';
      pushService.sendPushToUsers({
        io: ioRef,
        category: pushCat,
        title: item.title,
        body: item.message || 'Workspace notification requires review.',
        url: targetUrl,
        tag: `geeooh_${category}_${item.conversationId || item._id}`,
        area: item.conversationId ? 'visitor' : 'notifications',
        visitorCid: item.conversationId || ''
      }).catch(() => {});
    }
  } catch (_) {}

  return { notification: item, duplicate: false };
}

function computeCounts(items) {
  const counts = {
    total: items.length,
    new: 0,
    acknowledged: 0,
    dismissed: 0,
    byCategory: {
      ai_handover: 0,
      security: 0,
      system_error: 0,
      delivery_failure: 0,
      admin_event: 0
    }
  };
  for (const n of items) {
    if (counts[n.status] !== undefined) counts[n.status] += 1;
    if (n.status === 'new' && counts.byCategory[n.category] !== undefined) {
      counts.byCategory[n.category] += 1;
    }
  }
  return counts;
}

function listNotifications({ category = 'all', status = 'all', search = '', limit = 150, actor = null } = {}) {
  const st = loadState();
  const sorted = st.notifications
    .slice()
    .sort((a, b) => new Date(b.createdAt || 0) - new Date(a.createdAt || 0));

  const visibleBase = actor
    ? sorted.filter((n) => {
        const cid = String(n.conversationId || '').trim();
        const linkedConv = cid ? chatFallbackStore.getConversation(cid) : null;
        return commsPolicy.canAccessNotification(n, actor, linkedConv);
      })
    : sorted;

  const counts = computeCounts(visibleBase);

  const cat = String(category || 'all').toLowerCase();
  const stat = String(status || 'all').toLowerCase();
  const q = String(search || '').trim().toLowerCase();

  let items = visibleBase;
  if (cat !== 'all' && VALID_CATEGORIES.includes(cat)) {
    items = items.filter((n) => n.category === cat);
  }
  if (stat !== 'all' && VALID_STATUSES.includes(stat)) {
    items = items.filter((n) => n.status === stat);
  }
  if (q) {
    items = items.filter(
      (n) =>
        (n.title || '').toLowerCase().includes(q) ||
        (n.message || '').toLowerCase().includes(q) ||
        (n.shortRef || '').toLowerCase().includes(q) ||
        (n.category || '').toLowerCase().includes(q) ||
        (n.sourceModule || '').toLowerCase().includes(q)
    );
  }

  return {
    notifications: items.slice(0, Math.max(1, Math.min(300, Number(limit) || 150))),
    counts
  };
}

function getNotificationById(id) {
  const st = loadState();
  return st.notifications.find((n) => String(n._id) === String(id)) || null;
}

function updateNotificationStatus(id, nextStatus, actor = null) {
  if (!VALID_STATUSES.includes(nextStatus)) {
    return { status: 400, message: 'Invalid notification status.' };
  }
  const st = loadState();
  const item = st.notifications.find((n) => String(n._id) === String(id));
  if (!item) return { status: 404, message: 'Notification not found.' };
  if (actor) {
    const cid = String(item.conversationId || '').trim();
    const linkedConv = cid ? chatFallbackStore.getConversation(cid) : null;
    if (!commsPolicy.canAccessNotification(item, actor, linkedConv)) {
      return { status: 403, message: 'You are not authorized to manage this notification.' };
    }
  }

  const nowIso = new Date().toISOString();
  const actorInfo = actor
    ? {
        name: actor.name || actor.email || actor.sub || 'Admin',
        email: String(actor.email || actor.sub || '').toLowerCase()
      }
    : null;

  item.status = nextStatus;
  item.updatedAt = nowIso;
  if (nextStatus === 'acknowledged') {
    item.acknowledgedAt = nowIso;
    item.acknowledgedBy = actorInfo;
  } else if (nextStatus === 'dismissed') {
    item.dismissedAt = nowIso;
    item.dismissedBy = actorInfo;
  } else if (nextStatus === 'new') {
    item.acknowledgedAt = null;
    item.acknowledgedBy = null;
    item.dismissedAt = null;
    item.dismissedBy = null;
  }

  saveState(st, { changedNotifications: [item] });

  try {
    if (ioRef) {
      commsPolicy.emitNotificationAuthorized(ioRef, item, 'comms:notification-updated');
    }
  } catch (_) {}

  const visibleForActor = actor
    ? st.notifications.filter((n) => commsPolicy.canAccessNotification(n, actor, n.conversationId ? chatFallbackStore.getConversation(n.conversationId) : null))
    : st.notifications;

  return { status: 200, notification: item, counts: computeCounts(visibleForActor) };
}

function bulkUpdateStatus({ category = 'all', nextStatus = 'acknowledged' } = {}, actor = null) {
  if (!['acknowledged', 'dismissed'].includes(nextStatus)) {
    return { status: 400, message: 'Invalid bulk status.' };
  }
  const st = loadState();
  const cat = String(category || 'all').toLowerCase();
  const nowIso = new Date().toISOString();
  const actorInfo = actor
    ? { name: actor.name || actor.email || actor.sub || 'Admin', email: String(actor.email || actor.sub || '').toLowerCase() }
    : null;

  let changed = 0;
  for (const n of st.notifications) {
    if (n.status !== 'new') continue;
    if (cat !== 'all' && n.category !== cat) continue;
    if (actor) {
      const cid = String(n.conversationId || '').trim();
      const linkedConv = cid ? chatFallbackStore.getConversation(cid) : null;
      if (!commsPolicy.canAccessNotification(n, actor, linkedConv)) continue;
    }
    n.status = nextStatus;
    n.updatedAt = nowIso;
    if (nextStatus === 'acknowledged') {
      n.acknowledgedAt = nowIso;
      n.acknowledgedBy = actorInfo;
    } else {
      n.dismissedAt = nowIso;
      n.dismissedBy = actorInfo;
    }
    changed += 1;
  }
  if (changed > 0) {
    const changedItems = st.notifications.filter((n) => n.status === nextStatus && (cat === 'all' || n.category === cat) && n.updatedAt === nowIso);
    saveState(st, { changedNotifications: changedItems });
  }

  try {
    if (ioRef && changed > 0) {
      ioRef.to('admin-room').emit('comms:notifications-bulk-updated', { category: cat, status: nextStatus, changed });
    }
  } catch (_) {}

  const visibleForActor = actor
    ? st.notifications.filter((n) => commsPolicy.canAccessNotification(n, actor, n.conversationId ? chatFallbackStore.getConversation(n.conversationId) : null))
    : st.notifications;

  return { status: 200, changed, counts: computeCounts(visibleForActor) };
}

function getNewNotificationCount(actor = null) {
  const st = loadState();
  return st.notifications.filter((n) => {
    if (n.status !== 'new') return false;
    if (!actor) return true;
    const cid = String(n.conversationId || '').trim();
    const linkedConv = cid ? chatFallbackStore.getConversation(cid) : null;
    return commsPolicy.canAccessNotification(n, actor, linkedConv);
  }).length;
}

module.exports = {
  setIo,
  createNotification,
  listNotifications,
  getNotificationById,
  updateNotificationStatus,
  bulkUpdateStatus,
  getNewNotificationCount,
  hydrateFromMongoIfAvailable
};
