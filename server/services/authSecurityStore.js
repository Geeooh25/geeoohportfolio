const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const DATA_DIR = path.resolve(__dirname, '../../data');
const SECURITY_FILE = path.join(DATA_DIR, 'auth-security.json');
const FALLBACK_TOTP_KEY_FILE = path.join(DATA_DIR, '.totp-fallback.key');

const SESSION_IDLE_REMEMBER_MS = 7 * 24 * 60 * 60 * 1000; // 7 days idle for persistent sessions
const SESSION_IDLE_EPHEMERAL_MS = 4 * 60 * 60 * 1000;     // 4 hours idle for browser-session logins
const SESSION_MAX_REMEMBER_MS = 30 * 24 * 60 * 60 * 1000; // 30 days hard cap
const SESSION_MAX_EPHEMERAL_MS = 12 * 60 * 60 * 1000;     // 12 hours hard cap
const TOUCH_THROTTLE_MS = 30 * 1000;

let ephemeralTotpKey = null;

class TwoFactorDecryptError extends Error {
  constructor(message, details = {}) {
    super(message || 'Encrypted TOTP secret could not be decrypted.');
    this.name = 'TwoFactorDecryptError';
    this.code = 'TOTP_KEY_MISMATCH';
    this.details = details;
  }
}

function ensureDataDir() {
  if (!fs.existsSync(DATA_DIR)) {
    fs.mkdirSync(DATA_DIR, { recursive: true });
  }
}

function defaultState() {
  return {
    version: 1,
    twoFactorPolicy: {
      ownerRequired: true,
      editorRequired: true,
      viewerRequired: false,
      updatedAt: null,
      updatedBy: null
    },
    twoFactorAccounts: {},
    sessions: {},
    challenges: {},
    resetTokens: {},
    trustedDevices: {},
    rateLimits: {}
  };
}

let cachedSecurityState = null;
let mongoHydrated = false;

function getAuthSecurityModel() {
  try {
    return require('../models/AuthSecurityState');
  } catch (_) {
    return null;
  }
}

function isMongoReady() {
  try {
    const mongoose = require('mongoose');
    return Boolean(mongoose.connection && mongoose.connection.readyState === 1);
  } catch (_) {
    return false;
  }
}

function normalizeLoadedState(parsed = {}) {
  const def = defaultState();
  return {
    version: 1,
    twoFactorPolicy: {
      ...def.twoFactorPolicy,
      ...(parsed.twoFactorPolicy && typeof parsed.twoFactorPolicy === 'object' ? parsed.twoFactorPolicy : {})
    },
    twoFactorAccounts: parsed.twoFactorAccounts && typeof parsed.twoFactorAccounts === 'object' ? parsed.twoFactorAccounts : {},
    sessions: parsed.sessions && typeof parsed.sessions === 'object' ? parsed.sessions : {},
    challenges: parsed.challenges && typeof parsed.challenges === 'object' ? parsed.challenges : {},
    resetTokens: parsed.resetTokens && typeof parsed.resetTokens === 'object' ? parsed.resetTokens : {},
    trustedDevices: parsed.trustedDevices && typeof parsed.trustedDevices === 'object' ? parsed.trustedDevices : {},
    rateLimits: parsed.rateLimits && typeof parsed.rateLimits === 'object' ? parsed.rateLimits : {}
  };
}

function syncToMongoAsync(prunedState) {
  const Model = getAuthSecurityModel();
  if (!Model || !isMongoReady() || !prunedState) return;
  Model.findOneAndUpdate(
    { _id: 'auth_security_v1' },
    {
      $set: {
        _id: 'auth_security_v1',
        state: prunedState,
        updatedAt: new Date().toISOString()
      }
    },
    { upsert: true, new: true }
  ).catch(() => {});
}

function loadState() {
  ensureDataDir();
  try {
    if (fs.existsSync(SECURITY_FILE)) {
      const parsed = JSON.parse(fs.readFileSync(SECURITY_FILE, 'utf8'));
      cachedSecurityState = normalizeLoadedState(parsed);
      return cachedSecurityState;
    }
  } catch (_) {}
  if (cachedSecurityState) {
    return cachedSecurityState;
  }
  return defaultState();
}

function saveState(state, options = {}) {
  ensureDataDir();
  const pruned = pruneExpiredState(state);
  cachedSecurityState = pruned;
  const tmp = `${SECURITY_FILE}.${process.pid}.${Date.now()}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(pruned, null, 2), 'utf8');
  fs.renameSync(tmp, SECURITY_FILE);
  if (!options.skipMongoSync) {
    syncToMongoAsync(pruned);
  }
  return pruned;
}

function mergeTwoFactorRecord(localRec, remoteRec) {
  if (!localRec) return remoteRec;
  if (!remoteRec) return localRec;
  const localTs = Date.parse(localRec.updatedAt || localRec.enabledAt || localRec.pendingCreatedAt || 0) || 0;
  const remoteTs = Date.parse(remoteRec.updatedAt || remoteRec.enabledAt || remoteRec.pendingCreatedAt || 0) || 0;
  return remoteTs >= localTs ? remoteRec : localRec;
}

async function hydrateFromMongoIfAvailable() {
  if (mongoHydrated || !isMongoReady()) return false;
  mongoHydrated = true;
  try {
    const Model = getAuthSecurityModel();
    if (!Model) return false;
    const doc = await Model.findOne({ _id: 'auth_security_v1' }).lean();
    const local = loadState();
    if (!doc || !doc.state || typeof doc.state !== 'object') {
      if (Object.keys(local.twoFactorAccounts || {}).length > 0 || local.twoFactorPolicy?.updatedAt) {
        syncToMongoAsync(pruneExpiredState(local));
      }
      return false;
    }
    const remote = normalizeLoadedState(doc.state);
    const merged = defaultState();

    const localPolicyTs = Date.parse(local.twoFactorPolicy?.updatedAt || 0) || 0;
    const remotePolicyTs = Date.parse(remote.twoFactorPolicy?.updatedAt || 0) || 0;
    merged.twoFactorPolicy = remotePolicyTs >= localPolicyTs ? remote.twoFactorPolicy : local.twoFactorPolicy;

    const emails = new Set([
      ...Object.keys(remote.twoFactorAccounts || {}),
      ...Object.keys(local.twoFactorAccounts || {})
    ]);
    for (const email of emails) {
      const winner = mergeTwoFactorRecord(local.twoFactorAccounts?.[email], remote.twoFactorAccounts?.[email]);
      if (winner) merged.twoFactorAccounts[email] = winner;
    }

    merged.sessions = { ...(remote.sessions || {}), ...(local.sessions || {}) };
    merged.challenges = { ...(remote.challenges || {}), ...(local.challenges || {}) };
    merged.resetTokens = { ...(remote.resetTokens || {}), ...(local.resetTokens || {}) };
    merged.trustedDevices = { ...(remote.trustedDevices || {}), ...(local.trustedDevices || {}) };
    merged.rateLimits = { ...(remote.rateLimits || {}), ...(local.rateLimits || {}) };

    saveState(merged, { skipMongoSync: false });
    return true;
  } catch (_) {
    return false;
  }
}

function pruneExpiredState(state) {
  const now = Date.now();
  const next = state || defaultState();

  for (const [sid, s] of Object.entries(next.sessions || {})) {
    if (!s || s.revokedAt && now - new Date(s.revokedAt).getTime() > 24 * 60 * 60 * 1000) {
      delete next.sessions[sid];
      continue;
    }
    if (s.expiresAt && Number(s.expiresAt) + 24 * 60 * 60 * 1000 < now) {
      delete next.sessions[sid];
    }
  }

  for (const [cid, c] of Object.entries(next.challenges || {})) {
    if (!c || (c.expiresAt && Number(c.expiresAt) + 60 * 60 * 1000 < now)) {
      delete next.challenges[cid];
    }
  }

  for (const [id, r] of Object.entries(next.resetTokens || {})) {
    if (!r || (r.expiresAt && Number(r.expiresAt) + 24 * 60 * 60 * 1000 < now)) {
      delete next.resetTokens[id];
    }
  }

  for (const [tid, d] of Object.entries(next.trustedDevices || {})) {
    if (!d || (d.expiresAt && Number(d.expiresAt) < now) || (d.revokedAt && now - new Date(d.revokedAt).getTime() > 24 * 60 * 60 * 1000)) {
      delete next.trustedDevices[tid];
    }
  }

  for (const [key, rl] of Object.entries(next.rateLimits || {})) {
    if (!rl) {
      delete next.rateLimits[key];
      continue;
    }
    const staleBefore = now - 24 * 60 * 60 * 1000;
    const lastTs = Math.max(Number(rl.windowStart || 0), Number(rl.lockUntil || 0), Number(rl.lastAttemptAt || 0));
    if (lastTs < staleBefore) {
      delete next.rateLimits[key];
    }
  }

  return next;
}

function sha256Hex(value) {
  return crypto.createHash('sha256').update(String(value || ''), 'utf8').digest('hex');
}

function normalizeEmail(email) {
  return String(email || '').trim().toLowerCase();
}

function deriveKeyFromTotpEnv(rawKey) {
  const clean = String(rawKey || '').trim();
  if (!clean) return null;
  if (/^[0-9a-f]{64}$/i.test(clean)) {
    return Buffer.from(clean, 'hex');
  }
  return crypto.createHash('sha256').update(`geeooh-totp-key:${clean}`, 'utf8').digest();
}

function deriveKeyFromJwtEnv(rawSecret) {
  const clean = String(rawSecret || '').trim();
  if (clean.length < 16) return null;
  return crypto.createHash('sha256').update(`geeooh-totp-derived:${clean}`, 'utf8').digest();
}

function readExistingLocalFallbackKey() {
  try {
    if (fs.existsSync(FALLBACK_TOTP_KEY_FILE)) {
      const hex = fs.readFileSync(FALLBACK_TOTP_KEY_FILE, 'utf8').trim();
      if (/^[0-9a-f]{64}$/i.test(hex)) {
        return Buffer.from(hex, 'hex');
      }
    }
  } catch (_) {}
  return null;
}

function getOrCreateLocalFallbackKey() {
  if (ephemeralTotpKey) return ephemeralTotpKey;
  const existing = readExistingLocalFallbackKey();
  if (existing) {
    ephemeralTotpKey = existing;
    return ephemeralTotpKey;
  }
  ensureDataDir();
  const generated = crypto.randomBytes(32);
  try {
    const tmp = `${FALLBACK_TOTP_KEY_FILE}.${process.pid}.tmp`;
    fs.writeFileSync(tmp, generated.toString('hex'), { encoding: 'utf8', mode: 0o600 });
    fs.renameSync(tmp, FALLBACK_TOTP_KEY_FILE);
    try { fs.chmodSync(FALLBACK_TOTP_KEY_FILE, 0o600); } catch (_) {}
  } catch (_) {}
  ephemeralTotpKey = generated;
  return ephemeralTotpKey;
}

function getEncryptionKey() {
  const rawKey = String(process.env.TOTP_ENCRYPTION_KEY || '').trim();
  if (rawKey) {
    return deriveKeyFromTotpEnv(rawKey);
  }
  const jwtSecret = String(process.env.JWT_SECRET || '').trim();
  if (jwtSecret.length >= 16) {
    return deriveKeyFromJwtEnv(jwtSecret);
  }
  return getOrCreateLocalFallbackKey();
}

function getCandidateDecryptionKeys() {
  const keys = [];
  const seenHex = new Set();
  const pushKey = (buf, isPrimary = false) => {
    if (!buf || !Buffer.isBuffer(buf) || buf.length !== 32) return;
    const h = buf.toString('hex');
    if (seenHex.has(h)) return;
    seenHex.add(h);
    keys.push({ buf, isPrimary });
  };

  const primary = getEncryptionKey();
  pushKey(primary, true);
  pushKey(deriveKeyFromJwtEnv(process.env.JWT_SECRET), false);
  pushKey(deriveKeyFromTotpEnv(process.env.TOTP_ENCRYPTION_KEY_PREVIOUS), false);
  pushKey(deriveKeyFromJwtEnv(process.env.JWT_SECRET_PREVIOUS), false);
  pushKey(readExistingLocalFallbackKey(), false);
  return keys;
}

function isPersistentEncryptionConfigured() {
  return Boolean(
    String(process.env.TOTP_ENCRYPTION_KEY || '').trim() ||
    String(process.env.JWT_SECRET || '').trim().length >= 16
  );
}

function getEncryptionDiagnosticStatus() {
  const hasTotpKeyEnv = Boolean(String(process.env.TOTP_ENCRYPTION_KEY || '').trim());
  const hasJwtSecretEnv = String(process.env.JWT_SECRET || '').trim().length >= 16;
  const persistentConfigured = hasTotpKeyEnv || hasJwtSecretEnv;
  return {
    persistentConfigured,
    hasTotpKeyEnv,
    hasJwtSecretEnv,
    hasPreviousKeyEnv: Boolean(
      String(process.env.TOTP_ENCRYPTION_KEY_PREVIOUS || '').trim() ||
      String(process.env.JWT_SECRET_PREVIOUS || '').trim().length >= 16
    ),
    usingLocalFallbackKey: !persistentConfigured,
    isRender: Boolean(process.env.RENDER || process.env.RENDER_SERVICE_ID || process.env.RENDER_INSTANCE_ID)
  };
}

function encryptSecret(plaintext) {
  const key = getEncryptionKey();
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const ct = Buffer.concat([cipher.update(String(plaintext), 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return {
    v: 1,
    iv: iv.toString('hex'),
    tag: tag.toString('hex'),
    ct: ct.toString('hex')
  };
}

function decryptSecretWithMeta(enc) {
  if (!enc || typeof enc !== 'object' || !enc.iv || !enc.tag || !enc.ct) {
    throw new TwoFactorDecryptError('Encrypted TOTP secret payload is invalid.', { reason: 'malformed_payload' });
  }
  const iv = Buffer.from(enc.iv, 'hex');
  const tag = Buffer.from(enc.tag, 'hex');
  const ct = Buffer.from(enc.ct, 'hex');
  const candidates = getCandidateDecryptionKeys();

  for (const candidate of candidates) {
    try {
      const decipher = crypto.createDecipheriv('aes-256-gcm', candidate.buf, iv);
      decipher.setAuthTag(tag);
      const pt = Buffer.concat([decipher.update(ct), decipher.final()]);
      return {
        plaintext: pt.toString('utf8'),
        rotatedFromSecondary: !candidate.isPrimary
      };
    } catch (_) {
      // Try next candidate key without mutating stored ciphertexts
    }
  }

  throw new TwoFactorDecryptError(
    'Two-factor secret could not be decrypted with the current server encryption key.',
    getEncryptionDiagnosticStatus()
  );
}

function decryptSecret(enc) {
  return decryptSecretWithMeta(enc).plaintext;
}

// ===== TWO-FACTOR POLICY & ACCOUNT STATE =====
function getTwoFactorPolicy() {
  const state = loadState();
  return {
    ownerRequired: state.twoFactorPolicy?.ownerRequired !== false,
    editorRequired: state.twoFactorPolicy?.editorRequired !== false,
    viewerRequired: Boolean(state.twoFactorPolicy?.viewerRequired),
    updatedAt: state.twoFactorPolicy?.updatedAt || null,
    updatedBy: state.twoFactorPolicy?.updatedBy || null
  };
}

function setTwoFactorPolicy(updates = {}, actorEmail = null) {
  const state = loadState();
  const current = getTwoFactorPolicy();
  const next = {
    ownerRequired: updates.ownerRequired !== undefined ? Boolean(updates.ownerRequired) : current.ownerRequired,
    editorRequired: updates.editorRequired !== undefined ? Boolean(updates.editorRequired) : current.editorRequired,
    viewerRequired: updates.viewerRequired !== undefined ? Boolean(updates.viewerRequired) : current.viewerRequired,
    updatedAt: new Date().toISOString(),
    updatedBy: actorEmail ? normalizeEmail(actorEmail) : current.updatedBy
  };
  state.twoFactorPolicy = next;
  saveState(state);
  return next;
}

function isTwoFactorRequiredForRole(role = 'viewer', isOwner = false) {
  const policy = getTwoFactorPolicy();
  const cleanRole = String(role || 'viewer').toLowerCase();
  if (isOwner || cleanRole === 'admin') return Boolean(policy.ownerRequired);
  if (cleanRole === 'editor') return Boolean(policy.editorRequired);
  return Boolean(policy.viewerRequired);
}

function getTwoFactorRecord(email) {
  const key = normalizeEmail(email);
  if (!key) return null;
  const state = loadState();
  return state.twoFactorAccounts[key] || null;
}

function getTwoFactorSummary(email) {
  const rec = getTwoFactorRecord(email);
  const recoveryCodes = Array.isArray(rec?.recoveryCodeHashes) ? rec.recoveryCodeHashes : [];
  const remainingRecoveryCodes = recoveryCodes.filter((c) => c && !c.usedAt).length;
  return {
    enabled: Boolean(rec?.enabled && rec?.secretEnc),
    verifiedAt: rec?.verifiedAt || null,
    remainingRecoveryCodes,
    totalRecoveryCodes: recoveryCodes.length
  };
}

function savePendingTwoFactor(email, plainSecret) {
  const key = normalizeEmail(email);
  const state = loadState();
  const existing = state.twoFactorAccounts[key] || {};
  state.twoFactorAccounts[key] = {
    ...existing,
    email: key,
    pendingSecretEnc: encryptSecret(plainSecret),
    pendingCreatedAt: new Date().toISOString()
  };
  saveState(state);
  return true;
}

function getPendingTwoFactorSecret(email) {
  const rec = getTwoFactorRecord(email);
  if (!rec || !rec.pendingSecretEnc) return null;
  // Pending setup secret expires after 20 minutes
  if (rec.pendingCreatedAt && Date.now() - new Date(rec.pendingCreatedAt).getTime() > 20 * 60 * 1000) {
    return null;
  }
  return decryptSecret(rec.pendingSecretEnc);
}

function getActiveTwoFactorSecret(email) {
  const key = normalizeEmail(email);
  const rec = getTwoFactorRecord(key);
  if (!rec || !rec.enabled || !rec.secretEnc) return null;
  const { plaintext, rotatedFromSecondary } = decryptSecretWithMeta(rec.secretEnc);
  // Seamless rotation: if an older/fallback key decrypted the secret, re-encrypt under current primary key
  if (rotatedFromSecondary) {
    try {
      const state = loadState();
      if (state.twoFactorAccounts[key] && state.twoFactorAccounts[key].enabled) {
        state.twoFactorAccounts[key].secretEnc = encryptSecret(plaintext);
        state.twoFactorAccounts[key].keyRotatedAt = new Date().toISOString();
        saveState(state);
      }
    } catch (_) {}
  }
  return {
    secret: plaintext,
    lastUsedStep: Number.isFinite(rec.lastUsedStep) ? rec.lastUsedStep : null
  };
}

function activateTwoFactor(email, plainSecret, recoveryCodeHashes, lastUsedStep = null) {
  const key = normalizeEmail(email);
  const state = loadState();
  state.twoFactorAccounts[key] = {
    email: key,
    enabled: true,
    secretEnc: encryptSecret(plainSecret),
    verifiedAt: new Date().toISOString(),
    lastUsedStep: Number.isFinite(lastUsedStep) ? lastUsedStep : null,
    recoveryCodeHashes: Array.isArray(recoveryCodeHashes) ? recoveryCodeHashes : [],
    pendingSecretEnc: null,
    pendingCreatedAt: null
  };
  saveState(state);
  return getTwoFactorSummary(key);
}

function recordTwoFactorStepUsed(email, step) {
  const key = normalizeEmail(email);
  const state = loadState();
  const rec = state.twoFactorAccounts[key];
  if (!rec) return;
  rec.lastUsedStep = step;
  rec.lastVerifiedAt = new Date().toISOString();
  saveState(state);
}

function replaceRecoveryCodes(email, recoveryCodeHashes) {
  const key = normalizeEmail(email);
  const state = loadState();
  const rec = state.twoFactorAccounts[key];
  if (!rec || !rec.enabled) return null;
  rec.recoveryCodeHashes = Array.isArray(recoveryCodeHashes) ? recoveryCodeHashes : [];
  rec.recoveryRegeneratedAt = new Date().toISOString();
  saveState(state);
  return getTwoFactorSummary(key);
}

function consumeRecoveryCode(email, rawCode) {
  const key = normalizeEmail(email);
  const normalized = String(rawCode || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
  if (!normalized || normalized.length < 6) return { ok: false };
  const inputHash = sha256Hex(normalized);
  const state = loadState();
  const rec = state.twoFactorAccounts[key];
  if (!rec || !rec.enabled || !Array.isArray(rec.recoveryCodeHashes)) {
    return { ok: false };
  }
  const inputBuf = Buffer.from(inputHash, 'hex');
  for (const item of rec.recoveryCodeHashes) {
    if (!item || item.usedAt || !item.hash) continue;
    const expectedBuf = Buffer.from(item.hash, 'hex');
    if (expectedBuf.length === inputBuf.length && crypto.timingSafeEqual(expectedBuf, inputBuf)) {
      item.usedAt = new Date().toISOString();
      saveState(state);
      return {
        ok: true,
        remainingRecoveryCodes: rec.recoveryCodeHashes.filter((c) => c && !c.usedAt).length
      };
    }
  }
  return { ok: false };
}

function disableTwoFactor(email) {
  const key = normalizeEmail(email);
  if (!key) return false;
  const state = loadState();
  delete state.twoFactorAccounts[key];
  for (const [tid, dev] of Object.entries(state.trustedDevices || {})) {
    if (dev && dev.email === key && !dev.revokedAt) {
      dev.revokedAt = new Date().toISOString();
      dev.revokedReason = '2fa_disabled';
    }
  }
  saveState(state);
  return true;
}

function deleteAccountSecurityData(email) {
  const key = normalizeEmail(email);
  if (!key) return;
  const state = loadState();
  delete state.twoFactorAccounts[key];
  for (const [sid, s] of Object.entries(state.sessions || {})) {
    if (s && s.email === key) delete state.sessions[sid];
  }
  for (const [cid, c] of Object.entries(state.challenges || {})) {
    if (c && c.email === key) delete state.challenges[cid];
  }
  for (const [rid, r] of Object.entries(state.resetTokens || {})) {
    if (r && r.email === key) delete state.resetTokens[rid];
  }
  for (const [tid, d] of Object.entries(state.trustedDevices || {})) {
    if (d && d.email === key) delete state.trustedDevices[tid];
  }
  saveState(state);
}

// ===== SESSIONS =====
function createSession({ uid, email, role, isOwner, rememberMe = false, userAgent = '', ip = '', trustedDeviceId = null, maxExpiresAtMs = null }) {
  const state = loadState();
  const sid = crypto.randomBytes(24).toString('base64url');
  const now = Date.now();
  const cappedMs = Number.isFinite(Number(maxExpiresAtMs)) && Number(maxExpiresAtMs) > now
    ? Number(maxExpiresAtMs)
    : null;
  const effectiveRemember = cappedMs ? false : Boolean(rememberMe);
  const maxMs = effectiveRemember ? SESSION_MAX_REMEMBER_MS : SESSION_MAX_EPHEMERAL_MS;
  const idleMs = effectiveRemember ? SESSION_IDLE_REMEMBER_MS : SESSION_IDLE_EPHEMERAL_MS;
  const hardExpiresAt = cappedMs ? Math.min(now + maxMs, cappedMs) : (now + maxMs);
  const idleExpiresAt = Math.min(now + idleMs, hardExpiresAt);
  const session = {
    sid,
    uid: String(uid || email),
    email: normalizeEmail(email),
    role: String(role || 'viewer'),
    isOwner: Boolean(isOwner),
    rememberMe: effectiveRemember,
    maxExpiresAtMs: cappedMs,
    trustedDeviceId: trustedDeviceId || null,
    uaSummary: String(userAgent || '').slice(0, 140),
    ipSummary: String(ip || '').slice(0, 64),
    createdAt: new Date(now).toISOString(),
    lastSeenAt: new Date(now).toISOString(),
    expiresAt: hardExpiresAt,
    idleExpiresAt,
    revokedAt: null,
    revokedReason: null
  };
  state.sessions[sid] = session;
  saveState(state);
  return session;
}

function getValidSession(sid) {
  if (!sid || typeof sid !== 'string') return null;
  const state = loadState();
  const session = state.sessions[sid];
  if (!session || session.revokedAt) return null;
  const now = Date.now();
  if ((session.expiresAt && now > Number(session.expiresAt)) || (session.idleExpiresAt && now > Number(session.idleExpiresAt))) {
    session.revokedAt = new Date(now).toISOString();
    session.revokedReason = 'expired';
    saveState(state);
    return null;
  }
  // Throttled touch of idle timeout
  const lastSeenMs = session.lastSeenAt ? new Date(session.lastSeenAt).getTime() : 0;
  if (!lastSeenMs || now - lastSeenMs > TOUCH_THROTTLE_MS) {
    const idleMs = session.rememberMe ? SESSION_IDLE_REMEMBER_MS : SESSION_IDLE_EPHEMERAL_MS;
    session.lastSeenAt = new Date(now).toISOString();
    session.idleExpiresAt = Math.min(Number(session.expiresAt || now + idleMs), now + idleMs);
    saveState(state);
  }
  return session;
}

function revokeSession(sid, reason = 'logout') {
  if (!sid) return false;
  const state = loadState();
  const session = state.sessions[sid];
  if (!session || session.revokedAt) return false;
  session.revokedAt = new Date().toISOString();
  session.revokedReason = reason;
  saveState(state);
  return true;
}

function revokeAllUserSessions(email, reason = 'security_event', exceptSid = null) {
  const key = normalizeEmail(email);
  if (!key) return 0;
  const state = loadState();
  let count = 0;
  const nowIso = new Date().toISOString();
  for (const s of Object.values(state.sessions || {})) {
    if (s && s.email === key && !s.revokedAt && (!exceptSid || s.sid !== exceptSid)) {
      s.revokedAt = nowIso;
      s.revokedReason = reason;
      count++;
    }
  }
  for (const c of Object.values(state.challenges || {})) {
    if (c && c.email === key && !c.usedAt) {
      c.usedAt = nowIso;
    }
  }
  if (reason === 'password_reset' || reason === 'password_changed' || reason === 'account_deactivated' || reason === 'role_changed') {
    for (const d of Object.values(state.trustedDevices || {})) {
      if (d && d.email === key && !d.revokedAt) {
        d.revokedAt = nowIso;
        d.revokedReason = reason;
      }
    }
  }
  if (count > 0 || reason === 'password_reset' || reason === 'password_changed') {
    saveState(state);
  }
  return count;
}

function revokeUserAccessArtifacts(email, reason = 'temporary_access_revoked') {
  const key = normalizeEmail(email);
  if (!key) return 0;
  const state = loadState();
  const nowIso = new Date().toISOString();
  let changed = false;
  let revokedCount = 0;

  for (const s of Object.values(state.sessions || {})) {
    if (s && s.email === key && !s.revokedAt) {
      s.revokedAt = nowIso;
      s.revokedReason = reason;
      changed = true;
      revokedCount++;
    }
  }
  for (const c of Object.values(state.challenges || {})) {
    if (c && c.email === key && !c.usedAt) {
      c.usedAt = nowIso;
      changed = true;
    }
  }
  for (const d of Object.values(state.trustedDevices || {})) {
    if (d && d.email === key && !d.revokedAt) {
      d.revokedAt = nowIso;
      d.revokedReason = reason;
      changed = true;
    }
  }
  for (const r of Object.values(state.resetTokens || {})) {
    if (r && r.email === key && !r.usedAt) {
      r.usedAt = nowIso;
      r.invalidatedReason = reason === 'temporary_access_expired' ? 'expired' : 'revoked';
      changed = true;
    }
  }

  if (changed) saveState(state);
  return revokedCount;
}

function listUserSessions(email, currentSid = null) {
  const key = normalizeEmail(email);
  const state = loadState();
  const now = Date.now();
  const sessions = Object.values(state.sessions || {})
    .filter((s) => s && s.email === key && !s.revokedAt && Number(s.expiresAt || 0) > now && Number(s.idleExpiresAt || 0) > now)
    .sort((a, b) => new Date(b.lastSeenAt || b.createdAt).getTime() - new Date(a.lastSeenAt || a.createdAt).getTime())
    .map((s) => ({
      sid: s.sid,
      current: Boolean(currentSid && s.sid === currentSid),
      rememberMe: Boolean(s.rememberMe),
      userAgent: s.uaSummary || 'Browser Session',
      ip: s.ipSummary || '',
      createdAt: s.createdAt,
      lastSeenAt: s.lastSeenAt,
      expiresAt: new Date(s.expiresAt).toISOString()
    }));

  const trustedDevices = Object.values(state.trustedDevices || {})
    .filter((d) => d && d.email === key && !d.revokedAt && Number(d.expiresAt || 0) > now)
    .sort((a, b) => new Date(b.lastUsedAt || b.createdAt).getTime() - new Date(a.lastUsedAt || a.createdAt).getTime())
    .map((d) => ({
      tid: d.tid,
      label: d.label || 'Trusted Browser',
      createdAt: d.createdAt,
      lastUsedAt: d.lastUsedAt,
      expiresAt: new Date(d.expiresAt).toISOString()
    }));

  return { sessions, trustedDevices };
}

// ===== PRE-AUTH CHALLENGES =====
function createChallenge({ uid, email, name, role, isOwner, purpose, rememberMe = false, returnTo = '', maxExpiresAtMs = null }) {
  const state = loadState();
  const cid = crypto.randomBytes(20).toString('base64url');
  const now = Date.now();
  const cappedMs = Number.isFinite(Number(maxExpiresAtMs)) && Number(maxExpiresAtMs) > now
    ? Number(maxExpiresAtMs)
    : null;
  const challenge = {
    cid,
    uid: String(uid || email),
    email: normalizeEmail(email),
    name: String(name || ''),
    role: String(role || 'viewer'),
    isOwner: Boolean(isOwner),
    purpose: purpose === '2fa_enroll' ? '2fa_enroll' : '2fa_verify',
    rememberMe: cappedMs ? false : Boolean(rememberMe),
    returnTo: String(returnTo || ''),
    attempts: 0,
    createdAt: new Date(now).toISOString(),
    expiresAt: cappedMs ? Math.min(now + 10 * 60 * 1000, cappedMs) : (now + 10 * 60 * 1000), // 10 minutes max
    usedAt: null
  };
  state.challenges[cid] = challenge;
  saveState(state);
  return challenge;
}

function getValidChallenge(cid) {
  if (!cid || typeof cid !== 'string') return null;
  const state = loadState();
  const ch = state.challenges[cid];
  if (!ch || ch.usedAt) return null;
  if (Number(ch.expiresAt || 0) < Date.now()) return null;
  if (Number(ch.attempts || 0) >= 8) return null;
  return ch;
}

function recordChallengeAttempt(cid) {
  if (!cid) return 0;
  const state = loadState();
  const ch = state.challenges[cid];
  if (!ch) return 0;
  ch.attempts = Number(ch.attempts || 0) + 1;
  saveState(state);
  return ch.attempts;
}

function consumeChallenge(cid) {
  if (!cid) return null;
  const state = loadState();
  const ch = state.challenges[cid];
  if (!ch || ch.usedAt || Number(ch.expiresAt || 0) < Date.now()) return null;
  ch.usedAt = new Date().toISOString();
  saveState(state);
  return ch;
}

// ===== TRUSTED DEVICES =====
function issueTrustedDevice({ uid, email, userAgent = '' }) {
  const state = loadState();
  const tid = crypto.randomBytes(12).toString('base64url');
  const secret = crypto.randomBytes(24).toString('base64url');
  const rawToken = `${tid}.${secret}`;
  const now = Date.now();
  const maxAgeMs = 30 * 24 * 60 * 60 * 1000;
  state.trustedDevices[tid] = {
    tid,
    uid: String(uid || email),
    email: normalizeEmail(email),
    tokenHash: sha256Hex(rawToken),
    label: String(userAgent || 'Browser').slice(0, 120),
    createdAt: new Date(now).toISOString(),
    lastUsedAt: new Date(now).toISOString(),
    expiresAt: now + maxAgeMs,
    revokedAt: null
  };
  saveState(state);
  return { tid, rawToken, maxAgeSeconds: Math.floor(maxAgeMs / 1000) };
}

function verifyTrustedDevice(rawToken, email) {
  if (!rawToken || typeof rawToken !== 'string' || !rawToken.includes('.')) return null;
  const [tid] = rawToken.split('.');
  if (!tid) return null;
  const state = loadState();
  const dev = state.trustedDevices[tid];
  if (!dev || dev.revokedAt || Number(dev.expiresAt || 0) < Date.now()) return null;
  if (dev.email !== normalizeEmail(email)) return null;
  const expected = Buffer.from(dev.tokenHash, 'hex');
  const actual = Buffer.from(sha256Hex(rawToken), 'hex');
  if (expected.length !== actual.length || !crypto.timingSafeEqual(expected, actual)) {
    return null;
  }
  dev.lastUsedAt = new Date().toISOString();
  saveState(state);
  return dev;
}

function revokeTrustedDevice(tid, email = null) {
  if (!tid) return false;
  const state = loadState();
  const dev = state.trustedDevices[tid];
  if (!dev || dev.revokedAt) return false;
  if (email && dev.email !== normalizeEmail(email)) return false;
  dev.revokedAt = new Date().toISOString();
  dev.revokedReason = 'manual_revoke';
  saveState(state);
  return true;
}

// ===== PASSWORD RESET & INVITATION TOKENS =====
function createResetToken({ email, accountGeneration = '', requestedIp = '', ttlMinutes = 30, purpose = 'reset', invitedBy = '' }) {
  const key = normalizeEmail(email);
  const state = loadState();
  const now = Date.now();
  const normalizedPurpose = purpose === 'invite' ? 'invite' : 'reset';
  // Invalidate previous active reset/invite tokens for the same account
  for (const r of Object.values(state.resetTokens || {})) {
    if (r && r.email === key && !r.usedAt) {
      r.usedAt = new Date(now).toISOString();
      r.invalidatedReason = 'superseded';
    }
  }
  const rawToken = crypto.randomBytes(32).toString('base64url');
  const id = crypto.randomBytes(12).toString('hex');
  state.resetTokens[id] = {
    id,
    email: key,
    purpose: normalizedPurpose,
    invitedBy: String(invitedBy || '').slice(0, 120),
    tokenHash: sha256Hex(rawToken),
    accountGeneration: String(accountGeneration || ''),
    requestedIp: String(requestedIp || '').slice(0, 64),
    createdAt: new Date(now).toISOString(),
    expiresAt: now + ttlMinutes * 60 * 1000,
    usedAt: null
  };
  saveState(state);
  return {
    id,
    rawToken,
    purpose: normalizedPurpose,
    expiresMinutes: ttlMinutes,
    expiresAt: new Date(now + ttlMinutes * 60 * 1000).toISOString()
  };
}

function findResetToken(rawToken) {
  if (!rawToken || typeof rawToken !== 'string' || rawToken.length < 20) return null;
  const targetHash = sha256Hex(rawToken.trim());
  const targetBuf = Buffer.from(targetHash, 'hex');
  const state = loadState();
  const now = Date.now();
  for (const r of Object.values(state.resetTokens || {})) {
    if (!r || !r.tokenHash) continue;
    const expectedBuf = Buffer.from(r.tokenHash, 'hex');
    if (expectedBuf.length === targetBuf.length && crypto.timingSafeEqual(expectedBuf, targetBuf)) {
      if (r.usedAt || Number(r.expiresAt || 0) < now) {
        let reason = 'expired';
        if (r.usedAt) {
          if (r.invalidatedReason === 'revoked') reason = 'revoked';
          else if (r.invalidatedReason === 'superseded') reason = 'superseded';
          else if (r.invalidatedReason === 'delivery_failed') reason = 'delivery_failed';
          else reason = 'used';
        }
        return { valid: false, reason, record: r };
      }
      return { valid: true, record: r };
    }
  }
  return null;
}

function consumeResetToken(id, reason = 'consumed') {
  if (!id) return false;
  const state = loadState();
  const r = state.resetTokens[id];
  if (!r || r.usedAt || Number(r.expiresAt || 0) < Date.now()) return false;
  r.usedAt = new Date().toISOString();
  if (reason && reason !== 'consumed') {
    r.invalidatedReason = String(reason).slice(0, 64);
  }
  saveState(state);
  return true;
}

function revokeUserInviteTokens(email, actor = null) {
  const key = normalizeEmail(email);
  if (!key) return { revokedCount: 0, revokedAt: null };
  const state = loadState();
  const nowIso = new Date().toISOString();
  let revokedCount = 0;
  for (const r of Object.values(state.resetTokens || {})) {
    if (r && r.email === key && !r.usedAt && (r.purpose === 'invite' || !r.purpose)) {
      r.usedAt = nowIso;
      r.invalidatedReason = 'revoked';
      if (actor?.email) r.revokedBy = String(actor.email).slice(0, 120);
      revokedCount += 1;
    }
  }
  if (revokedCount > 0) saveState(state);
  return { revokedCount, revokedAt: revokedCount > 0 ? nowIso : null };
}

function getUserInviteSummary(email) {
  const key = normalizeEmail(email);
  if (!key) return { status: 'none', sentAt: null, expiresAt: null, acceptedAt: null, revokedAt: null };
  const state = loadState();
  const invites = Object.values(state.resetTokens || {})
    .filter((r) => r && r.email === key && r.purpose === 'invite')
    .sort((a, b) => new Date(b.createdAt || 0).getTime() - new Date(a.createdAt || 0).getTime());
  if (!invites.length) {
    return { status: 'none', sentAt: null, expiresAt: null, acceptedAt: null, revokedAt: null };
  }
  const latest = invites[0];
  const now = Date.now();
  const expiresMs = Number(latest.expiresAt || 0);
  const expiresAt = expiresMs ? new Date(expiresMs).toISOString() : null;
  if (!latest.usedAt) {
    return {
      status: expiresMs && expiresMs < now ? 'expired' : 'pending',
      sentAt: latest.createdAt || null,
      expiresAt,
      acceptedAt: null,
      revokedAt: null
    };
  }
  if (latest.invalidatedReason === 'revoked') {
    return {
      status: 'revoked',
      sentAt: latest.createdAt || null,
      expiresAt,
      acceptedAt: null,
      revokedAt: latest.usedAt
    };
  }
  if (latest.invalidatedReason === 'delivery_failed') {
    return {
      status: 'failed',
      sentAt: latest.createdAt || null,
      expiresAt,
      acceptedAt: null,
      revokedAt: null
    };
  }
  if (!latest.invalidatedReason || latest.invalidatedReason === 'consumed') {
    return {
      status: 'accepted',
      sentAt: latest.createdAt || null,
      expiresAt,
      acceptedAt: latest.usedAt,
      revokedAt: null
    };
  }
  return {
    status: latest.invalidatedReason === 'password_changed' ? 'accepted' : 'expired',
    sentAt: latest.createdAt || null,
    expiresAt,
    acceptedAt: latest.invalidatedReason === 'password_changed' ? latest.usedAt : null,
    revokedAt: null
  };
}

function invalidateUserResetTokens(email) {
  const key = normalizeEmail(email);
  const state = loadState();
  let changed = false;
  const nowIso = new Date().toISOString();
  for (const r of Object.values(state.resetTokens || {})) {
    if (r && r.email === key && !r.usedAt) {
      r.usedAt = nowIso;
      r.invalidatedReason = 'password_changed';
      changed = true;
    }
  }
  if (changed) saveState(state);
}

// ===== PERSISTENT AUTH RATE LIMITING =====
const RATE_POLICIES = {
  login_ip: { windowMs: 15 * 60 * 1000, maxAttempts: 12, baseLockMs: 60 * 1000, maxLockMs: 15 * 60 * 1000 },
  login_account: { windowMs: 15 * 60 * 1000, maxAttempts: 6, baseLockMs: 45 * 1000, maxLockMs: 10 * 60 * 1000 },
  twofa_ip: { windowMs: 15 * 60 * 1000, maxAttempts: 12, baseLockMs: 60 * 1000, maxLockMs: 15 * 60 * 1000 },
  twofa_account: { windowMs: 15 * 60 * 1000, maxAttempts: 6, baseLockMs: 60 * 1000, maxLockMs: 15 * 60 * 1000 },
  forgot_ip: { windowMs: 15 * 60 * 1000, maxAttempts: 6, baseLockMs: 2 * 60 * 1000, maxLockMs: 15 * 60 * 1000 },
  forgot_account: { windowMs: 15 * 60 * 1000, maxAttempts: 4, baseLockMs: 3 * 60 * 1000, maxLockMs: 15 * 60 * 1000 },
  reset_ip: { windowMs: 15 * 60 * 1000, maxAttempts: 10, baseLockMs: 2 * 60 * 1000, maxLockMs: 15 * 60 * 1000 },
  bootstrap_ip: { windowMs: 15 * 60 * 1000, maxAttempts: 8, baseLockMs: 2 * 60 * 1000, maxLockMs: 15 * 60 * 1000 }
};

function makeRateKey(policyName, rawIdentifier) {
  return `${policyName}:${sha256Hex(String(rawIdentifier || 'unknown').trim().toLowerCase()).slice(0, 24)}`;
}

function checkRateLimit(buckets = []) {
  const state = loadState();
  const now = Date.now();
  let blocked = false;
  let maxRetryAfterMs = 0;

  for (const { policy, identifier } of buckets) {
    if (!identifier) continue;
    const cfg = RATE_POLICIES[policy];
    if (!cfg) continue;
    const k = makeRateKey(policy, identifier);
    const rec = state.rateLimits[k];
    if (!rec) continue;
    if (rec.lockUntil && Number(rec.lockUntil) > now) {
      blocked = true;
      maxRetryAfterMs = Math.max(maxRetryAfterMs, Number(rec.lockUntil) - now);
    }
  }

  return {
    allowed: !blocked,
    retryAfterSeconds: blocked ? Math.max(1, Math.ceil(maxRetryAfterMs / 1000)) : 0
  };
}

function recordRateAttempt(buckets = []) {
  const state = loadState();
  const now = Date.now();
  let maxRetryAfterMs = 0;
  let blocked = false;

  for (const { policy, identifier } of buckets) {
    if (!identifier) continue;
    const cfg = RATE_POLICIES[policy];
    if (!cfg) continue;
    const k = makeRateKey(policy, identifier);
    const existing = state.rateLimits[k];
    if (!existing || now - Number(existing.windowStart || 0) > cfg.windowMs) {
      state.rateLimits[k] = {
        windowStart: now,
        count: 1,
        strikes: existing?.strikes || 0,
        lockUntil: 0,
        lastAttemptAt: now
      };
    } else {
      existing.count = Number(existing.count || 0) + 1;
      existing.lastAttemptAt = now;
      if (existing.count >= cfg.maxAttempts) {
        existing.strikes = Number(existing.strikes || 0) + 1;
        const lockDuration = Math.min(cfg.maxLockMs, cfg.baseLockMs * Math.pow(2, Math.min(existing.strikes - 1, 4)));
        existing.lockUntil = Math.max(Number(existing.lockUntil || 0), now + lockDuration);
        blocked = true;
        maxRetryAfterMs = Math.max(maxRetryAfterMs, existing.lockUntil - now);
      }
    }
  }

  saveState(state);
  return {
    blocked,
    retryAfterSeconds: blocked ? Math.max(1, Math.ceil(maxRetryAfterMs / 1000)) : 0
  };
}

function clearRateAttempts(buckets = []) {
  const state = loadState();
  let changed = false;
  for (const { policy, identifier } of buckets) {
    if (!identifier) continue;
    const k = makeRateKey(policy, identifier);
    if (state.rateLimits[k]) {
      delete state.rateLimits[k];
      changed = true;
    }
  }
  if (changed) saveState(state);
}

module.exports = {
  SECURITY_FILE,
  TwoFactorDecryptError,
  sha256Hex,
  normalizeEmail,
  isPersistentEncryptionConfigured,
  getEncryptionDiagnosticStatus,
  encryptSecret,
  decryptSecret,
  decryptSecretWithMeta,
  getTwoFactorPolicy,
  setTwoFactorPolicy,
  isTwoFactorRequiredForRole,
  getTwoFactorRecord,
  getTwoFactorSummary,
  savePendingTwoFactor,
  getPendingTwoFactorSecret,
  getActiveTwoFactorSecret,
  activateTwoFactor,
  recordTwoFactorStepUsed,
  replaceRecoveryCodes,
  consumeRecoveryCode,
  disableTwoFactor,
  deleteAccountSecurityData,
  createSession,
  getValidSession,
  revokeSession,
  revokeAllUserSessions,
  revokeUserAccessArtifacts,
  listUserSessions,
  createChallenge,
  getValidChallenge,
  recordChallengeAttempt,
  consumeChallenge,
  issueTrustedDevice,
  verifyTrustedDevice,
  revokeTrustedDevice,
  createResetToken,
  findResetToken,
  consumeResetToken,
  revokeUserInviteTokens,
  getUserInviteSummary,
  invalidateUserResetTokens,
  checkRateLimit,
  recordRateAttempt,
  clearRateAttempts,
  hydrateFromMongoIfAvailable
};
