const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const webpush = require('web-push');

const DATA_DIR = path.resolve(__dirname, '../../data');
const VAPID_FILE = path.join(DATA_DIR, 'push-vapid.json');
const SUBS_FILE = path.join(DATA_DIR, 'push-subscriptions.json');

const DEFAULT_CATEGORIES = Object.freeze({
  visitor_message: true,
  ai_handover: true,
  team_message: true,
  system_alert: true
});

const DEFAULT_PREFERENCES = Object.freeze({
  enabled: true,
  categories: { ...DEFAULT_CATEGORIES },
  quietHours: {
    enabled: false,
    startHour: 22,
    endHour: 7,
    startHourUtc: 22,
    endHourUtc: 7
  }
});

let ioRef = null;
let vapidConfigured = false;
let cachedVapid = null;

function setIo(io) {
  ioRef = io || null;
}

const { writeAtomicSync } = require('./atomicJsonStore');

function ensureDir(dir) {
  if (!fs.existsSync(dir)) {
    fs.mkdirSync(dir, { recursive: true });
  }
}

function writeJsonAtomic(filePath, data) {
  return writeAtomicSync(filePath, data, {
    publicErrorMessage: 'Unable to save push configuration right now.'
  });
}

function normalizeEmail(email) {
  return String(email || '').trim().toLowerCase();
}

function getOrCreateVapidKeys() {
  if (cachedVapid) return cachedVapid;

  const envPub = String(process.env.VAPID_PUBLIC_KEY || '').trim();
  const envPriv = String(process.env.VAPID_PRIVATE_KEY || '').trim();
  const envSub = String(process.env.VAPID_SUBJECT || 'mailto:ganiyuusman43@gmail.com').trim();

  if (envPub && envPriv) {
    cachedVapid = { publicKey: envPub, privateKey: envPriv, subject: envSub, source: 'env' };
  } else {
    try {
      if (fs.existsSync(VAPID_FILE)) {
        const parsed = JSON.parse(fs.readFileSync(VAPID_FILE, 'utf8'));
        if (parsed && parsed.publicKey && parsed.privateKey) {
          cachedVapid = {
            publicKey: String(parsed.publicKey),
            privateKey: String(parsed.privateKey),
            subject: String(parsed.subject || envSub),
            source: 'file'
          };
        }
      }
    } catch (_) {}

    if (!cachedVapid) {
      const pair = webpush.generateVAPIDKeys();
      cachedVapid = {
        publicKey: pair.publicKey,
        privateKey: pair.privateKey,
        subject: envSub,
        source: 'generated',
        createdAt: new Date().toISOString()
      };
      try {
        writeJsonAtomic(VAPID_FILE, cachedVapid);
      } catch (_) {}
    }
  }

  try {
    webpush.setVapidDetails(cachedVapid.subject || envSub, cachedVapid.publicKey, cachedVapid.privateKey);
    vapidConfigured = true;
  } catch (err) {
    vapidConfigured = false;
    console.warn('[pushService] Failed to configure VAPID details:', err?.message || err);
  }

  return cachedVapid;
}

function loadStore() {
  ensureDir(DATA_DIR);
  try {
    if (fs.existsSync(SUBS_FILE)) {
      const raw = fs.readFileSync(SUBS_FILE, 'utf8');
      if (raw && raw.trim()) {
        const parsed = JSON.parse(raw);
        if (parsed && typeof parsed.users === 'object' && parsed.users !== null) {
          return parsed;
        }
      }
    }
  } catch (_) {}
  const init = { version: 1, users: {}, updatedAt: new Date().toISOString() };
  try { writeJsonAtomic(SUBS_FILE, init); } catch (_) {}
  return init;
}

function saveStore(store) {
  store.updatedAt = new Date().toISOString();
  writeJsonAtomic(SUBS_FILE, store);
  return store;
}

function mergeQuietHours(existingQh = {}, incomingQh = {}) {
  const cur = existingQh && typeof existingQh === 'object' ? existingQh : {};
  const inc = incomingQh && typeof incomingQh === 'object' ? incomingQh : {};
  const hasIncStart = inc.startHour !== undefined || inc.startHourUtc !== undefined;
  const hasIncEnd = inc.endHour !== undefined || inc.endHourUtc !== undefined;
  const startVal = hasIncStart
    ? (inc.startHour !== undefined ? inc.startHour : inc.startHourUtc)
    : (cur.startHour !== undefined ? cur.startHour : cur.startHourUtc);
  const endVal = hasIncEnd
    ? (inc.endHour !== undefined ? inc.endHour : inc.endHourUtc)
    : (cur.endHour !== undefined ? cur.endHour : cur.endHourUtc);
  return {
    enabled: inc.enabled !== undefined ? Boolean(inc.enabled) : Boolean(cur.enabled),
    startHour: startVal,
    endHour: endVal,
    startHourUtc: startVal,
    endHourUtc: endVal
  };
}

function normalizePreferences(raw = {}) {
  const cats = raw.categories || {};
  const qh = raw.quietHours || {};
  const rawStart = qh.startHour !== undefined ? qh.startHour : qh.startHourUtc;
  const rawEnd = qh.endHour !== undefined ? qh.endHour : qh.endHourUtc;
  const startHour = Number.isFinite(Number(rawStart)) ? Math.max(0, Math.min(23, Math.trunc(Number(rawStart)))) : 22;
  const endHour = Number.isFinite(Number(rawEnd)) ? Math.max(0, Math.min(23, Math.trunc(Number(rawEnd)))) : 7;
  return {
    enabled: raw.enabled !== false,
    categories: {
      visitor_message: cats.visitor_message !== false,
      ai_handover: cats.ai_handover !== false,
      team_message: cats.team_message !== false,
      system_alert: cats.system_alert !== false
    },
    quietHours: {
      enabled: Boolean(qh.enabled),
      startHour,
      endHour,
      startHourUtc: startHour,
      endHourUtc: endHour
    }
  };
}

function ensureUserRecord(store, email, role = 'admin') {
  const cleanEmail = normalizeEmail(email);
  if (!cleanEmail) return null;
  if (!store.users[cleanEmail]) {
    store.users[cleanEmail] = {
      email: cleanEmail,
      role: String(role || 'admin').toLowerCase(),
      preferences: normalizePreferences(DEFAULT_PREFERENCES),
      subscriptions: []
    };
  } else {
    store.users[cleanEmail].preferences = normalizePreferences(store.users[cleanEmail].preferences);
    if (!Array.isArray(store.users[cleanEmail].subscriptions)) {
      store.users[cleanEmail].subscriptions = [];
    }
    if (role) store.users[cleanEmail].role = String(role).toLowerCase();
  }
  return store.users[cleanEmail];
}

function isPushConfigured() {
  getOrCreateVapidKeys();
  return vapidConfigured;
}

function getVapidPublicKey() {
  const keys = getOrCreateVapidKeys();
  return keys?.publicKey || '';
}

function getUserPushState(email) {
  const cleanEmail = normalizeEmail(email);
  const store = loadStore();
  const rec = cleanEmail ? store.users[cleanEmail] : null;
  const prefs = normalizePreferences(rec?.preferences || DEFAULT_PREFERENCES);
  const subs = Array.isArray(rec?.subscriptions) ? rec.subscriptions : [];
  return {
    email: cleanEmail,
    subscribed: subs.length > 0,
    subscriptionCount: subs.length,
    endpoints: subs.map((s) => s.endpoint),
    preferences: prefs,
    prefs
  };
}

function saveSubscription(email, role, subscription, meta = {}) {
  const cleanEmail = normalizeEmail(email);
  if (!cleanEmail) return { ok: false, status: 400, message: 'User email required.' };
  const endpoint = String(subscription?.endpoint || '').trim();
  const p256dh = String(subscription?.keys?.p256dh || '').trim();
  const auth = String(subscription?.keys?.auth || '').trim();
  if (!endpoint || !p256dh || !auth || !/^https?:\/\//i.test(endpoint)) {
    return { ok: false, status: 400, message: 'Valid push subscription endpoint and keys are required.' };
  }

  const store = loadStore();
  const rec = ensureUserRecord(store, cleanEmail, role);
  const incomingPrefs = meta.preferences && typeof meta.preferences === 'object'
    ? meta.preferences
    : meta.prefs && typeof meta.prefs === 'object'
      ? meta.prefs
      : null;
  if (incomingPrefs) {
    rec.preferences = normalizePreferences({
      ...rec.preferences,
      ...incomingPrefs,
      enabled: incomingPrefs.enabled !== undefined ? Boolean(incomingPrefs.enabled) : true,
      categories: {
        ...rec.preferences.categories,
        ...(incomingPrefs.categories && typeof incomingPrefs.categories === 'object' ? incomingPrefs.categories : {})
      },
      quietHours: mergeQuietHours(rec.preferences.quietHours, incomingPrefs.quietHours)
    });
  } else {
    rec.preferences = normalizePreferences({ ...rec.preferences, enabled: true });
  }
  const nowIso = new Date().toISOString();
  const existingIdx = rec.subscriptions.findIndex((s) => s.endpoint === endpoint);
  const nextItem = {
    endpoint,
    keys: { p256dh, auth },
    expirationTime: subscription.expirationTime || null,
    deviceLabel: String(meta.deviceLabel || '').slice(0, 80) || 'Browser',
    userAgent: String(meta.userAgent || '').slice(0, 180),
    createdAt: existingIdx !== -1 ? rec.subscriptions[existingIdx].createdAt : nowIso,
    updatedAt: nowIso
  };
  if (existingIdx !== -1) rec.subscriptions[existingIdx] = nextItem;
  else rec.subscriptions.push(nextItem);
  if (rec.subscriptions.length > 10) {
    rec.subscriptions = rec.subscriptions.slice(-10);
  }
  saveStore(store);
  return { ok: true, state: getUserPushState(cleanEmail) };
}

function removeSubscription(email, endpoint = '') {
  const cleanEmail = normalizeEmail(email);
  if (!cleanEmail) return { ok: false, status: 400, message: 'User email required.' };
  const store = loadStore();
  const rec = store.users[cleanEmail];
  if (!rec) return { ok: true, state: getUserPushState(cleanEmail) };
  if (endpoint) {
    rec.subscriptions = (rec.subscriptions || []).filter((s) => s.endpoint !== endpoint);
  } else {
    rec.subscriptions = [];
  }
  saveStore(store);
  return { ok: true, state: getUserPushState(cleanEmail) };
}

function updatePreferences(email, role, prefs = {}) {
  const cleanEmail = normalizeEmail(email);
  if (!cleanEmail) return { ok: false, status: 400, message: 'User email required.' };
  const store = loadStore();
  const rec = ensureUserRecord(store, cleanEmail, role);
  const merged = {
    enabled: prefs.enabled !== undefined ? Boolean(prefs.enabled) : rec.preferences.enabled,
    categories: {
      ...rec.preferences.categories,
      ...(prefs.categories && typeof prefs.categories === 'object' ? prefs.categories : {})
    },
    quietHours: mergeQuietHours(rec.preferences.quietHours, prefs.quietHours)
  };
  rec.preferences = normalizePreferences(merged);
  saveStore(store);
  return { ok: true, state: getUserPushState(cleanEmail) };
}

function isWithinQuietHours(prefs, nowDate = new Date()) {
  const qh = prefs?.quietHours;
  if (!qh || !qh.enabled) return false;
  const start = Number(qh.startHour);
  const end = Number(qh.endHour);
  if (!Number.isFinite(start) || !Number.isFinite(end) || start === end) return false;
  const hour = nowDate.getUTCHours();
  if (start < end) {
    return hour >= start && hour < end;
  }
  return hour >= start || hour < end;
}

function shouldSuppressPushForUser(io, email, { area = '', visitorCid = '', teamCid = '' } = {}) {
  const targetSocketServer = io || ioRef;
  const cleanEmail = normalizeEmail(email);
  if (!targetSocketServer || !cleanEmail || !targetSocketServer.sockets?.sockets) return false;

  for (const sock of targetSocketServer.sockets.sockets.values()) {
    if (!sock || sock.disconnected) continue;
    const sockEmail = normalizeEmail(
      sock.data?.adminEmail || sock.data?.adminUser?.email || sock.data?.user?.email || ''
    );
    if (!sockEmail || sockEmail !== cleanEmail) continue;
    const focus = sock.data?.commsFocus;
    if (!focus || focus.visible !== true) continue;
    if (visitorCid && focus.area === 'visitor' && focus.visitorCid === visitorCid) {
      return true;
    }
    if (teamCid && focus.area === 'team' && focus.teamCid === teamCid) {
      return true;
    }
    if (!visitorCid && !teamCid && area && focus.area === area) {
      return true;
    }
  }
  return false;
}

async function sendPushToUsers({
  io = null,
  emails = null,
  excludeEmails = [],
  category = 'system_alert',
  title = 'GEEOOH Communications',
  body = '',
  url = '/pages/admin/messages',
  tag = '',
  area = '',
  visitorCid = '',
  teamCid = '',
  data = {},
  bypassQuietHours = false,
  bypassFocusSuppression = false
} = {}) {
  if (!isPushConfigured()) {
    return { sent: 0, skipped: 0, pruned: 0, failed: 0, reason: 'vapid_not_configured' };
  }

  const store = loadStore();
  const excludedSet = new Set((excludeEmails || []).map(normalizeEmail).filter(Boolean));
  const targetList = Array.isArray(emails) && emails.length
    ? emails.map(normalizeEmail).filter(Boolean)
    : Object.keys(store.users || {});

  let sent = 0;
  let skipped = 0;
  let pruned = 0;
  let failed = 0;
  let storeChanged = false;

  const payloadJson = JSON.stringify({
    title: String(title || 'GEEOOH Communications').slice(0, 120),
    body: String(body || '').slice(0, 240),
    url: String(url || '/pages/admin/messages'),
    category,
    tag: tag || undefined,
    area: area || (teamCid ? 'team' : visitorCid ? 'visitor' : 'notifications'),
    conversationId: visitorCid || teamCid || data?.conversationId || null,
    priority: category === 'ai_handover' ? 'important' : 'normal',
    data: {
      url: String(url || '/pages/admin/messages'),
      category,
      conversationId: visitorCid || teamCid || data?.conversationId || null,
      ...data
    }
  });

  const isVisitorScoped = Boolean(visitorCid || category === 'ai_handover' || category === 'visitor_message');
  const commsPolicy = isVisitorScoped ? require('./commsPolicyService') : null;
  const chatFallbackStore = isVisitorScoped ? require('./chatFallbackStore') : null;
  const adminAuthService = isVisitorScoped || category === 'system_alert' ? require('./adminAuthService') : null;
  const linkedVisitorConv = visitorCid && chatFallbackStore
    ? (chatFallbackStore.getConversation(visitorCid) || { conversationId: visitorCid })
    : null;

  for (const email of targetList) {
    if (excludedSet.has(email)) {
      skipped += 1;
      continue;
    }
    const rec = store.users[email];
    if (!rec || !Array.isArray(rec.subscriptions) || !rec.subscriptions.length) continue;

    if (isVisitorScoped && commsPolicy) {
      const acct = adminAuthService?.findAccountByEmail ? adminAuthService.findAccountByEmail(email) : null;
      if (!acct || !commsPolicy.canAccessVisitorConversation(linkedVisitorConv, acct)) {
        skipped += 1;
        continue;
      }
    } else if (category === 'system_alert' && adminAuthService?.findAccountByEmail && commsPolicy) {
      const acct = adminAuthService.findAccountByEmail(email);
      if (!acct || (!commsPolicy.isOwnerActor(acct) && (acct.role !== 'admin' || acct.isTemporary))) {
        skipped += 1;
        continue;
      }
    }

    const prefs = normalizePreferences(rec.preferences);
    if (!prefs.enabled || prefs.categories[category] === false) {
      skipped += 1;
      continue;
    }
    if (!bypassQuietHours && isWithinQuietHours(prefs)) {
      skipped += 1;
      continue;
    }
    if (!bypassFocusSuppression && shouldSuppressPushForUser(io, email, { area, visitorCid, teamCid })) {
      skipped += 1;
      continue;
    }

    const deadEndpoints = new Set();
    for (const sub of rec.subscriptions) {
      try {
        await webpush.sendNotification(
          { endpoint: sub.endpoint, keys: sub.keys },
          payloadJson,
          { TTL: 3600 }
        );
        sent += 1;
        sub.lastSuccessAt = new Date().toISOString();
        storeChanged = true;
      } catch (err) {
        const statusCode = Number(err?.statusCode || 0);
        if (statusCode === 404 || statusCode === 410) {
          deadEndpoints.add(sub.endpoint);
          pruned += 1;
        } else {
          failed += 1;
        }
      }
    }

    if (deadEndpoints.size > 0) {
      rec.subscriptions = rec.subscriptions.filter((s) => !deadEndpoints.has(s.endpoint));
      storeChanged = true;
    }
  }

  if (storeChanged) {
    try { saveStore(store); } catch (_) {}
  }

  return { sent, skipped, pruned, failed };
}

async function sendTestPush(email, io = null) {
  const cleanEmail = normalizeEmail(email);
  const state = getUserPushState(cleanEmail);
  if (!state.subscribed) {
    return { ok: false, sent: 0, message: 'No active browser push subscription found for your account on this device.' };
  }
  const result = await sendPushToUsers({
    io,
    emails: [cleanEmail],
    category: 'system_alert',
    title: 'GEEOOH Push Notifications Active',
    body: 'Real-time Web Push delivery is verified for your Communications Centre.',
    url: '/pages/admin/messages',
    tag: 'geeooh_push_test_' + Date.now(),
    bypassQuietHours: true,
    bypassFocusSuppression: true
  });
  const latestState = getUserPushState(cleanEmail);
  let msg = '';
  if (result.sent > 0) {
    msg = `Test notification sent to ${result.sent} device(s).` +
      (result.pruned > 0 ? ` (${result.pruned} stale subscription(s) cleaned up.)` : '');
  } else if (result.pruned > 0) {
    msg = 'Browser push subscription was expired (HTTP 404/410) and has been removed. Re-enable Push Alerts and Save to register this browser.';
  } else if (result.reason === 'vapid_not_configured') {
    msg = 'Web Push VAPID keys are not configured on the server.';
  } else {
    msg = 'Push delivery failed on the browser push endpoint.';
  }
  return {
    ok: result.sent > 0,
    ...result,
    state: latestState,
    subscribed: latestState.subscribed,
    endpoints: latestState.endpoints,
    preferences: latestState.preferences,
    prefs: latestState.prefs,
    message: msg
  };
}

module.exports = {
  setIo,
  isPushConfigured,
  getVapidPublicKey,
  getUserPushState,
  saveSubscription,
  removeSubscription,
  updatePreferences,
  isWithinQuietHours,
  shouldSuppressPushForUser,
  sendPushToUsers,
  sendTestPush
};
