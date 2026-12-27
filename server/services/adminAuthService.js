const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const securityStore = require('./authSecurityStore');
const { writeAtomicSync } = require('./atomicJsonStore');

const DATA_DIR = path.resolve(__dirname, '../../data');
const AUTH_FILE = path.join(DATA_DIR, 'admin-auth.json');
const SESSION_COOKIE_NAME = 'geeooh_admin_session';
const CHALLENGE_COOKIE_NAME = 'geeooh_admin_challenge';
const TRUSTED_DEVICE_COOKIE_NAME = 'geeooh_trusted_device';

const FALLBACK_JWT_KEY_FILE = path.join(DATA_DIR, '.jwt-fallback.key');

let ephemeralSecret = null;

function isPersistentJwtConfigured() {
  return Boolean(process.env.JWT_SECRET && String(process.env.JWT_SECRET).trim().length >= 16);
}

function getSigningSecret() {
  if (isPersistentJwtConfigured()) {
    return String(process.env.JWT_SECRET).trim();
  }
  if (ephemeralSecret) {
    return ephemeralSecret;
  }
  try {
    if (fs.existsSync(FALLBACK_JWT_KEY_FILE)) {
      const stored = fs.readFileSync(FALLBACK_JWT_KEY_FILE, 'utf8').trim();
      if (stored.length >= 32) {
        ephemeralSecret = stored;
        return ephemeralSecret;
      }
    }
  } catch (_) {}
  ensureDataDir();
  const generated = crypto.randomBytes(32).toString('hex');
  try {
    writeAtomicSync(FALLBACK_JWT_KEY_FILE, generated, { raw: true, mode: 0o600 });
  } catch (_) {}
  ephemeralSecret = generated;
  return ephemeralSecret;
}

function ensureDataDir() {
  if (!fs.existsSync(DATA_DIR)) {
    fs.mkdirSync(DATA_DIR, { recursive: true });
  }
}

function hashPasswordScrypt(password, salt) {
  const s = salt || crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(String(password), s, 64).toString('hex');
  return `${s}:${derived}`;
}

function verifyPasswordScrypt(password, storedHash) {
  if (!password || !storedHash || !String(storedHash).includes(':')) return false;
  const parts = String(storedHash).split(':');
  // Supports both "salt:hex" and legacy "scrypt:salt:hex" formats cleanly
  const salt = parts.length === 3 && parts[0] === 'scrypt' ? parts[1] : parts[0];
  const expectedHex = parts.length === 3 && parts[0] === 'scrypt' ? parts[2] : parts[1];
  if (!salt || !expectedHex) return false;
  const actualBuf = crypto.scryptSync(String(password), salt, 64);
  const expectedBuf = Buffer.from(expectedHex, 'hex');
  if (actualBuf.length !== expectedBuf.length) return false;
  return crypto.timingSafeEqual(actualBuf, expectedBuf);
}

function validatePasswordStrength(password) {
  const raw = String(password || '');
  if (raw.length < 8) {
    return { ok: false, error: 'Password must be at least 8 characters long.' };
  }
  if (raw.length > 128) {
    return { ok: false, error: 'Password must be 128 characters or fewer.' };
  }
  if (!/[a-zA-Z]/.test(raw) || !/[0-9!@#$%^&*()_+\-=[\]{};':"\\|,.<>/?~`]/.test(raw)) {
    return { ok: false, error: 'Password must include letters and at least one number or symbol.' };
  }
  return { ok: true };
}

function readStoredAuthFile() {
  ensureDataDir();
  try {
    if (fs.existsSync(AUTH_FILE)) {
      const parsed = JSON.parse(fs.readFileSync(AUTH_FILE, 'utf8'));
      if (parsed && parsed.email && parsed.passwordHash) {
        return parsed;
      }
    }
  } catch (_) {}
  return null;
}

function writeStoredAuthFile(record) {
  ensureDataDir();
  writeAtomicSync(AUTH_FILE, record, {
    publicErrorMessage: 'Unable to save admin credentials right now. Please try again.'
  });
}

function loadAdminRecord() {
  const envPass = process.env.ADMIN_PASSWORD ? String(process.env.ADMIN_PASSWORD) : '';
  const stored = readStoredAuthFile();

  // If owner reset/updated password while an env ADMIN_PASSWORD exists, respect stored password until env ADMIN_PASSWORD changes
  if (envPass) {
    const envDigest = securityStore.sha256Hex(envPass);
    if (stored && stored.passwordHash && stored.replacesEnvDigest === envDigest) {
      return {
        configured: true,
        source: 'store',
        email: String(stored.email).trim().toLowerCase(),
        name: stored.name || 'Ganiyu Usman',
        role: 'admin',
        passwordHash: stored.passwordHash,
        passwordGeneration: securityStore.sha256Hex(stored.passwordHash).slice(0, 16)
      };
    }
    const email = (process.env.ADMIN_EMAIL || stored?.email || 'ganiyuusman43@gmail.com').trim().toLowerCase();
    return {
      configured: true,
      source: 'env',
      email,
      name: stored?.name || 'Ganiyu Usman',
      role: 'admin',
      passwordPlainEnv: envPass,
      passwordGeneration: envDigest.slice(0, 16)
    };
  }

  if (stored) {
    return {
      configured: true,
      source: 'store',
      email: String(stored.email).trim().toLowerCase(),
      name: stored.name || 'Ganiyu Usman',
      role: 'admin',
      passwordHash: stored.passwordHash,
      passwordGeneration: securityStore.sha256Hex(stored.passwordHash).slice(0, 16)
    };
  }

  return {
    configured: false,
    source: 'unclaimed',
    email: (process.env.ADMIN_EMAIL || 'ganiyuusman43@gmail.com').trim().toLowerCase(),
    name: 'Ganiyu Usman',
    role: 'admin',
    passwordGeneration: ''
  };
}

function needsFirstRunBootstrap() {
  return !loadAdminRecord().configured;
}

function bootstrapFirstAdmin({ email, password, name }) {
  const current = loadAdminRecord();
  if (current.configured) {
    return { ok: false, status: 409, error: 'Admin account is already configured.' };
  }
  const cleanEmail = String(email || '').trim().toLowerCase();
  const cleanPass = String(password || '');
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail)) {
    return { ok: false, status: 400, error: 'Valid admin email is required.' };
  }
  const strength = validatePasswordStrength(cleanPass);
  if (!strength.ok) {
    return { ok: false, status: 400, error: strength.error };
  }

  const record = {
    email: cleanEmail,
    name: String(name || 'Ganiyu Usman').trim().slice(0, 80) || 'Ganiyu Usman',
    role: 'admin',
    passwordHash: hashPasswordScrypt(cleanPass),
    createdAt: new Date().toISOString()
  };
  writeStoredAuthFile(record);

  return {
    ok: true,
    user: { email: record.email, name: record.name, role: record.role }
  };
}

function updateOwnerPassword(newPassword) {
  const strength = validatePasswordStrength(newPassword);
  if (!strength.ok) {
    return { ok: false, status: 400, error: strength.error };
  }
  const rec = loadAdminRecord();
  if (!rec.configured) {
    return { ok: false, status: 404, error: 'Owner account is not configured.' };
  }
  const existing = readStoredAuthFile() || {};
  const nextRecord = {
    ...existing,
    email: rec.email,
    name: rec.name || existing.name || 'Ganiyu Usman',
    role: 'admin',
    passwordHash: hashPasswordScrypt(newPassword),
    createdAt: existing.createdAt || new Date().toISOString(),
    passwordUpdatedAt: new Date().toISOString()
  };
  if (process.env.ADMIN_PASSWORD) {
    nextRecord.replacesEnvDigest = securityStore.sha256Hex(process.env.ADMIN_PASSWORD);
  }
  writeStoredAuthFile(nextRecord);
  return { ok: true, email: nextRecord.email, name: nextRecord.name };
}

const VALID_ROLES = ['admin', 'editor', 'viewer'];

function getUserPermissions(role = 'viewer', isOwner = false, isTemporary = false) {
  const cleanRole = VALID_ROLES.includes(role) ? role : 'viewer';
  const isAdmin = cleanRole === 'admin';
  const isEditor = cleanRole === 'editor';
  const allowUserAdmin = isAdmin && !isTemporary;
  return {
    role: cleanRole,
    isOwner: Boolean(isOwner && isAdmin && !isTemporary),
    isTemporary: Boolean(isTemporary),
    canEditContent: isAdmin || isEditor,
    canDeleteContent: isAdmin,
    canManageSettings: isAdmin,
    canManageUsers: allowUserAdmin,
    canManageTemporaryAccounts: Boolean(isOwner && isAdmin && !isTemporary),
    canManageThemes: isAdmin,
    canManageModelConfig: isAdmin,
    canManageKnowledge: isAdmin,
    canManagePublicInstructions: isAdmin,
    canManagePrivateInstructions: isAdmin,
    canViewCopilot: true,
    canStageContentProposals: isAdmin || isEditor,
    canApproveContentProposals: isAdmin || isEditor
  };
}

function getPrimaryOwnerEmail() {
  return String(loadAdminRecord().email || 'ganiyuusman43@gmail.com').trim().toLowerCase();
}

function findSubUser(email) {
  try {
    const cmsStore = require('./cmsStoreService');
    return cmsStore.findUserByEmail(email);
  } catch (_) {
    return null;
  }
}

function getSubUserBlockInfo(subUser) {
  if (!subUser) {
    return { blocked: true, code: 'ACCOUNT_NOT_FOUND', message: 'Account not found.' };
  }
  const cmsStore = require('./cmsStoreService');
  const state = cmsStore.computeUserAccessState(subUser);
  if (state.accessStatus === 'revoked') {
    try { securityStore.revokeUserAccessArtifacts(subUser.email, 'temporary_access_revoked'); } catch (_) {}
    return {
      blocked: true,
      code: 'TEMP_ACCOUNT_REVOKED',
      reason: 'revoked',
      message: 'This temporary workspace access has been revoked by the Portfolio Owner.'
    };
  }
  if (state.accessStatus === 'expired') {
    try {
      if (!subUser.expiredAt) cmsStore.markUserExpired(subUser.email);
      securityStore.revokeUserAccessArtifacts(subUser.email, 'temporary_access_expired');
    } catch (_) {}
    return {
      blocked: true,
      code: 'TEMP_ACCOUNT_EXPIRED',
      reason: 'expired',
      message: 'This temporary workspace access has expired. Contact the Portfolio Owner to extend access.'
    };
  }
  if (subUser.active === false || state.accessStatus === 'inactive') {
    return {
      blocked: true,
      code: 'ACCOUNT_INACTIVE',
      reason: 'inactive',
      message: 'This team account is currently inactive.'
    };
  }
  return { blocked: false, state };
}

function findAccountByEmail(email) {
  const cleanEmail = String(email || '').trim().toLowerCase();
  if (!cleanEmail) return null;
  const owner = loadAdminRecord();
  if (owner.configured && cleanEmail === owner.email) {
    return {
      id: 'owner',
      uid: 'owner',
      email: owner.email,
      name: owner.name || 'Ganiyu Usman',
      role: 'admin',
      isOwner: true,
      active: true,
      accountType: 'permanent',
      isTemporary: false,
      expiresAt: null,
      accessStatus: 'active',
      passwordGeneration: owner.passwordGeneration || '',
      permissions: getUserPermissions('admin', true, false)
    };
  }
  const sub = findSubUser(cleanEmail);
  if (!sub) return null;
  const block = getSubUserBlockInfo(sub);
  if (block.blocked) return null;
  const isTemp = Boolean(block.state?.isTemporary);
  const rawRole = VALID_ROLES.includes(sub.role) ? sub.role : 'viewer';
  const role = isTemp && rawRole === 'admin' ? 'viewer' : rawRole;
  return {
    id: sub._id || sub.email,
    uid: sub._id || sub.email,
    email: sub.email,
    name: sub.name || sub.email.split('@')[0],
    role,
    isOwner: false,
    active: sub.active !== false,
    accountType: isTemp ? 'temporary' : 'permanent',
    isTemporary: isTemp,
    expiresAt: isTemp ? (sub.expiresAt || null) : null,
    durationPreset: isTemp ? (sub.durationPreset || null) : null,
    accessStatus: block.state?.accessStatus || 'active',
    passwordGeneration: sub.passwordHash ? securityStore.sha256Hex(sub.passwordHash).slice(0, 16) : '',
    permissions: getUserPermissions(role, false, isTemp)
  };
}

function verifyPasswordForEmail(email, password) {
  const inputEmail = String(email || '').trim().toLowerCase();
  if (!inputEmail || !password) return false;
  const rec = loadAdminRecord();
  if (rec.configured && inputEmail === rec.email) {
    if (rec.source === 'env') {
      const a = Buffer.from(String(password || ''), 'utf8');
      const b = Buffer.from(String(rec.passwordPlainEnv || ''), 'utf8');
      return a.length === b.length && crypto.timingSafeEqual(a, b);
    }
    return verifyPasswordScrypt(password, rec.passwordHash);
  }
  const subUser = findSubUser(inputEmail);
  if (!subUser) return false;
  const block = getSubUserBlockInfo(subUser);
  if (block.blocked) return false;
  return verifyPasswordScrypt(password, subUser.passwordHash);
}

function updateUserPasswordByEmail(email, newPassword) {
  const cleanEmail = String(email || '').trim().toLowerCase();
  const strength = validatePasswordStrength(newPassword);
  if (!strength.ok) {
    return { ok: false, status: 400, error: strength.error };
  }
  const rec = loadAdminRecord();
  if (rec.configured && cleanEmail === rec.email) {
    return updateOwnerPassword(newPassword);
  }
  const sub = findSubUser(cleanEmail);
  if (!sub) {
    return { ok: false, status: 404, error: 'Account not found or inactive.' };
  }
  const block = getSubUserBlockInfo(sub);
  if (block.blocked) {
    return { ok: false, status: 403, code: block.code, error: block.message };
  }
  const cmsStore = require('./cmsStoreService');
  const updated = cmsStore.updateUserPasswordHash(sub.email, hashPasswordScrypt(newPassword));
  if (!updated) {
    return { ok: false, status: 404, error: 'Account not found.' };
  }
  return { ok: true, email: updated.email, name: updated.name };
}

function verifyAdminCredentials(email, password) {
  const rec = loadAdminRecord();
  if (!rec.configured) {
    return { ok: false, needsBootstrap: true, error: 'Admin setup required before signing in.' };
  }
  const inputEmail = String(email || '').trim().toLowerCase();
  const emailBuf = Buffer.from(inputEmail, 'utf8');
  const expectedEmailBuf = Buffer.from(rec.email, 'utf8');
  const emailMatches = emailBuf.length === expectedEmailBuf.length && crypto.timingSafeEqual(emailBuf, expectedEmailBuf);

  if (emailMatches) {
    let passMatches = false;
    if (rec.source === 'env') {
      const a = Buffer.from(String(password || ''), 'utf8');
      const b = Buffer.from(String(rec.passwordPlainEnv || ''), 'utf8');
      passMatches = a.length === b.length && crypto.timingSafeEqual(a, b);
    } else {
      passMatches = verifyPasswordScrypt(password, rec.passwordHash);
    }
    if (passMatches) {
      return {
        ok: true,
        user: {
          id: 'owner',
          email: rec.email,
          name: rec.name,
          role: 'admin',
          isOwner: true,
          accountType: 'permanent',
          isTemporary: false,
          expiresAt: null,
          accessStatus: 'active',
          permissions: getUserPermissions('admin', true, false)
        }
      };
    }
    return { ok: false, error: 'Invalid admin email or password.' };
  }

  // Check RBAC sub-users in CMS store
  const subUser = findSubUser(inputEmail);
  if (subUser && verifyPasswordScrypt(password, subUser.passwordHash)) {
    const block = getSubUserBlockInfo(subUser);
    if (block.blocked) {
      return { ok: false, status: 403, code: block.code, error: block.message };
    }
    try {
      require('./cmsStoreService').touchUserLogin(subUser.email);
    } catch (_) {}
    const isTemp = Boolean(block.state?.isTemporary);
    const rawRole = VALID_ROLES.includes(subUser.role) ? subUser.role : 'viewer';
    const role = isTemp && rawRole === 'admin' ? 'viewer' : rawRole;
    return {
      ok: true,
      user: {
        id: subUser._id || subUser.email,
        email: subUser.email,
        name: subUser.name,
        role,
        isOwner: false,
        accountType: isTemp ? 'temporary' : 'permanent',
        isTemporary: isTemp,
        expiresAt: isTemp ? (subUser.expiresAt || null) : null,
        durationPreset: isTemp ? (subUser.durationPreset || null) : null,
        accessStatus: block.state?.accessStatus || 'active',
        permissions: getUserPermissions(role, false, isTemp)
      }
    };
  }

  return { ok: false, error: 'Invalid admin email or password.' };
}

function signHmacToken(payload) {
  const payloadB64 = Buffer.from(JSON.stringify(payload)).toString('base64url');
  const sig = crypto.createHmac('sha256', getSigningSecret()).update(payloadB64).digest('base64url');
  return `${payloadB64}.${sig}`;
}

function verifyHmacToken(token) {
  if (!token || typeof token !== 'string' || !token.includes('.')) return null;
  const parts = token.split('.');
  if (parts.length !== 2) return null;
  const [payloadB64, sigB64] = parts;
  const expectedSig = crypto.createHmac('sha256', getSigningSecret()).update(payloadB64).digest('base64url');
  const a = Buffer.from(sigB64, 'utf8');
  const b = Buffer.from(expectedSig, 'utf8');
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return null;
  try {
    const payload = JSON.parse(Buffer.from(payloadB64, 'base64url').toString('utf8'));
    if (!payload.exp || payload.exp < Math.floor(Date.now() / 1000)) return null;
    return payload;
  } catch (_) {
    return null;
  }
}

function signSessionToken(user, ttlSeconds = 60 * 60 * 24 * 7, sid = null) {
  const role = VALID_ROLES.includes(user?.role) ? user.role : 'admin';
  const payload = {
    typ: 'session',
    sid: sid || user?.sid || undefined,
    uid: user.id || user.uid || (user.isOwner ? 'owner' : user.email),
    sub: user.email,
    name: user.name,
    role,
    isOwner: Boolean(user.isOwner),
    exp: Math.floor(Date.now() / 1000) + ttlSeconds
  };
  return signHmacToken(payload);
}

function verifySessionToken(token) {
  const payload = verifyHmacToken(token);
  if (!payload) return null;
  if (payload.typ && payload.typ !== 'session') return null;
  if (!VALID_ROLES.includes(payload.role)) return null;
  if (!payload.sid) return null;
  const activeSession = securityStore.getValidSession(payload.sid);
  if (!activeSession) return null;
  if (activeSession.email !== String(payload.sub || '').trim().toLowerCase()) return null;
  return payload;
}

function parseCookies(req) {
  const header = req.headers?.cookie || '';
  const out = {};
  header.split(';').forEach((part) => {
    const idx = part.indexOf('=');
    if (idx === -1) return;
    const key = part.slice(0, idx).trim();
    const val = part.slice(idx + 1).trim();
    if (!key) return;
    try {
      out[key] = decodeURIComponent(val);
    } catch (_) {
      out[key] = val;
    }
  });
  return out;
}

function revalidateDecodedUser(decoded) {
  if (!decoded || !decoded.sub) return null;
  const cleanEmail = String(decoded.sub).trim().toLowerCase();
  const ownerRec = loadAdminRecord();
  if (ownerRec.configured && cleanEmail === String(ownerRec.email || '').trim().toLowerCase()) {
    const permissions = getUserPermissions('admin', true, false);
    return {
      user: {
        ...decoded,
        uid: 'owner',
        sub: ownerRec.email,
        name: ownerRec.name || 'Ganiyu Usman',
        role: 'admin',
        isOwner: true,
        accountType: 'permanent',
        isTemporary: false,
        expiresAt: null,
        accessStatus: 'active'
      },
      role: 'admin',
      isOwner: true,
      sid: decoded.sid || null,
      permissions
    };
  }

  const subUser = findSubUser(cleanEmail);
  if (!subUser) {
    if (decoded.sid) {
      securityStore.revokeSession(decoded.sid, 'account_deleted');
    }
    return null;
  }
  const block = getSubUserBlockInfo(subUser);
  if (block.blocked) {
    if (decoded.sid) {
      securityStore.revokeSession(decoded.sid, block.reason || 'account_inactive_or_expired');
    }
    return null;
  }
  const isTemp = Boolean(block.state?.isTemporary);
  const rawRole = VALID_ROLES.includes(subUser.role) ? subUser.role : 'viewer';
  const liveRole = isTemp && rawRole === 'admin' ? 'viewer' : rawRole;
  const permissions = getUserPermissions(liveRole, false, isTemp);
  return {
    user: {
      ...decoded,
      uid: subUser._id || cleanEmail,
      sub: subUser.email,
      name: subUser.name || cleanEmail.split('@')[0],
      role: liveRole,
      isOwner: false,
      accountType: isTemp ? 'temporary' : 'permanent',
      isTemporary: isTemp,
      expiresAt: isTemp ? (subUser.expiresAt || null) : null,
      durationPreset: isTemp ? (subUser.durationPreset || null) : null,
      accessStatus: block.state?.accessStatus || 'active'
    },
    role: liveRole,
    isOwner: false,
    sid: decoded.sid || null,
    permissions
  };
}

function extractAdminFromRequest(req) {
  const authHeader = String(req.headers?.authorization || '');
  if (authHeader.startsWith('Bearer ')) {
    const token = authHeader.slice(7).trim();
    const decoded = verifySessionToken(token);
    const live = revalidateDecodedUser(decoded);
    if (live) return { ...live, via: 'bearer' };
  }
  const cookies = parseCookies(req);
  if (cookies[SESSION_COOKIE_NAME]) {
    const decoded = verifySessionToken(cookies[SESSION_COOKIE_NAME]);
    const live = revalidateDecodedUser(decoded);
    if (live) return { ...live, via: 'cookie' };
  }
  return null;
}

function extractChallengeFromRequest(req) {
  const cookies = parseCookies(req);
  const raw = cookies[CHALLENGE_COOKIE_NAME];
  if (!raw) return null;
  const payload = verifyHmacToken(raw);
  if (!payload || payload.typ !== 'challenge' || !payload.cid) return null;
  const challenge = securityStore.getValidChallenge(payload.cid);
  if (!challenge) return null;
  const account = findAccountByEmail(challenge.email);
  if (!account) return null;
  return { challenge, account };
}

function getAllowedFrontendOrigins() {
  let settingsCanonical = '';
  try {
    const cmsStore = require('./cmsStoreService');
    settingsCanonical = cmsStore.getSettings({ isAdmin: false })?.seo?.canonicalBase || '';
  } catch (_) {}

  const raw = [
    'https://geeoohdev.netlify.app',
    'https://www.geeoohdev.netlify.app',
    'https://geeoohportfolio-j34k.onrender.com',
    'https://geeooh.dev',
    'https://www.geeooh.dev',
    settingsCanonical,
    process.env.CLIENT_URL,
    process.env.PUBLIC_SITE_URL,
    process.env.APP_URL,
    process.env.RENDER_EXTERNAL_URL,
    process.env.URL,
    process.env.DEPLOY_PRIME_URL,
    process.env.NETLIFY_URL
  ]
    .filter(Boolean)
    .join(',');

  const set = new Set();
  raw
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean)
    .forEach((entry) => {
      const normalized = /^https?:\/\//i.test(entry) ? entry : `https://${entry}`;
      try {
        set.add(new URL(normalized).origin.toLowerCase());
      } catch (_) {}
    });
  return set;
}

function normalizeHostValue(hostStr) {
  return String(hostStr || '')
    .trim()
    .toLowerCase()
    .replace(/:(80|443)$/, '');
}

function isTrustedOriginUrl(rawUrl, req) {
  if (!rawUrl || rawUrl === 'null') return false;
  try {
    const parsed = new URL(rawUrl);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return false;
    const originLower = parsed.origin.toLowerCase();
    const originHost = normalizeHostValue(parsed.host);
    const originHostname = parsed.hostname.toLowerCase();

    const rawHostHeaders = [
      req?.headers?.['x-forwarded-host'],
      req?.headers?.['x-original-host'],
      req?.headers?.host
    ]
      .filter(Boolean)
      .join(',');
    const reqHosts = rawHostHeaders
      .split(',')
      .map(normalizeHostValue)
      .filter(Boolean);
    if (reqHosts.includes(originHost)) return true;

    if (originHostname === 'localhost' || originHostname === '127.0.0.1' || originHostname === '[::1]') {
      return true;
    }

    if (/^https:\/\/[a-z0-9-]+--geeoohdev\.netlify\.app$/i.test(originLower)) {
      return true;
    }
    if (/^https:\/\/geeoohportfolio(?:-[a-z0-9]+)?\.onrender\.com$/i.test(originLower)) {
      return true;
    }
    if (/^https:\/\/ais-(dev|pre)-[a-z0-9-]+(?:-[0-9]+)?\.[a-z0-9-]+\.run\.app$/i.test(originLower)) {
      return true;
    }

    const allowedOrigins = getAllowedFrontendOrigins();
    if (allowedOrigins.has(originLower)) return true;
  } catch (_) {}
  return false;
}

function getTrustedSiteOrigin(req) {
  const candidates = [
    process.env.PUBLIC_SITE_URL,
    process.env.APP_URL,
    process.env.URL
  ].filter(Boolean);

  try {
    const cmsStore = require('./cmsStoreService');
    const canonical = cmsStore.getSettings({ isAdmin: false })?.seo?.canonicalBase;
    if (canonical) candidates.push(canonical);
  } catch (_) {}

  // Prefer verified browser Origin/Referer first so local/AI Studio/Netlify previews resolve to the active origin
  const reqOrigin = req?.headers?.origin || req?.headers?.referer;
  if (reqOrigin) {
    try {
      const parsed = new URL(reqOrigin);
      if (['localhost', '127.0.0.1', '[::1]'].includes(parsed.hostname.toLowerCase())) {
        return parsed.origin;
      }
      if (isTrustedOriginUrl(parsed.origin, req)) {
        return parsed.origin;
      }
    } catch (_) {}
  }

  // Fallback to forwarded host when Origin/Referer are absent on direct requests
  const fwdHostRaw = String(req?.headers?.['x-forwarded-host'] || req?.headers?.['x-original-host'] || '').split(',')[0].trim();
  if (fwdHostRaw) {
    const proto = String(req?.headers?.['x-forwarded-proto'] || req?.protocol || 'https').split(',')[0].trim().toLowerCase();
    const scheme = proto === 'http' ? 'http' : 'https';
    try {
      const fwdUrl = new URL(`${scheme}://${fwdHostRaw}`);
      if (isTrustedOriginUrl(fwdUrl.origin, req)) {
        return fwdUrl.origin;
      }
    } catch (_) {}
  }

  for (const cand of candidates) {
    try {
      const normalized = /^https?:\/\//i.test(cand) ? cand : `https://${cand}`;
      const u = new URL(normalized);
      if (u.protocol === 'http:' || u.protocol === 'https:') {
        return u.origin;
      }
    } catch (_) {}
  }

  return 'https://geeoohdev.netlify.app';
}

function getTrustedBackendOrigin(req) {
  const hostRaw = String(
    req?.headers?.['x-forwarded-host'] ||
    req?.headers?.['x-original-host'] ||
    (typeof req?.get === 'function' ? req.get('host') : req?.headers?.host) ||
    ''
  )
    .split(',')[0]
    .trim();

  if (hostRaw) {
    const protoRaw = String(
      req?.headers?.['x-forwarded-proto'] || req?.protocol || (req?.secure ? 'https' : 'http')
    )
      .split(',')[0]
      .trim()
      .toLowerCase();
    const scheme = protoRaw === 'https' ? 'https' : 'http';
    try {
      const candidate = new URL(`${scheme}://${hostRaw}`);
      const hostname = candidate.hostname.toLowerCase();
      if (
        ['localhost', '127.0.0.1', '[::1]'].includes(hostname) ||
        isTrustedOriginUrl(candidate.origin, req)
      ) {
        return candidate.origin;
      }
    } catch (_) {}
  }

  return getTrustedSiteOrigin(req);
}

function sanitizeReturnTo(raw) {
  const fallback = '/pages/admin/dashboard';
  if (!raw || typeof raw !== 'string') return fallback;
  const trimmed = raw.trim();
  if (!trimmed.startsWith('/') || trimmed.startsWith('//') || trimmed.startsWith('/\\')) {
    return fallback;
  }
  if (/[\x00-\x1f\\]/.test(trimmed)) return fallback;
  try {
    const parsed = new URL(trimmed, 'http://localhost');
    if (parsed.origin !== 'http://localhost') return fallback;
    const pathLower = parsed.pathname.toLowerCase();
    if (
      pathLower.startsWith('/pages/admin/login') ||
      pathLower.startsWith('/admin/login')
    ) {
      return fallback;
    }
    const slugMatch = pathLower.match(/^\/(?:pages\/)?admin\/(dashboard|projects|blog|skills|experience|testimonials|messages|assistant|newsletter|themes|settings|monitoring|website-content)(?:\.html|\/)?$/);
    if (slugMatch) {
      return `/pages/admin/${slugMatch[1]}${parsed.search}${parsed.hash}`;
    }
    if (pathLower === '/messages.html') {
      return `/pages/admin/messages${parsed.search}${parsed.hash}`;
    }
    if (pathLower.startsWith('/pages/admin/') || pathLower.startsWith('/admin/')) {
      return `${parsed.pathname}${parsed.search}${parsed.hash}`;
    }
    return fallback;
  } catch (_) {
    return fallback;
  }
}

function getClientIp(req) {
  const fwd = String(req?.headers?.['x-forwarded-for'] || '').split(',')[0].trim();
  return fwd || String(req?.ip || req?.socket?.remoteAddress || 'unknown');
}

function isAllowedCorsOrigin(origin, req) {
  if (!origin) return false;
  return isTrustedOriginUrl(origin, req);
}

function isSameOriginMutation(req) {
  if (['GET', 'HEAD', 'OPTIONS'].includes(req.method)) return true;
  const origin = req.headers?.origin;
  if (origin) {
    return isTrustedOriginUrl(origin, req);
  }
  const referer = req.headers?.referer || req.headers?.referrer;
  if (referer && isTrustedOriginUrl(referer, req)) {
    return true;
  }
  return Boolean(req.headers?.['x-requested-with']);
}

function isSecureProxyRequest(req) {
  const proto = String(req?.headers?.['x-forwarded-proto'] || req?.protocol || 'http')
    .split(',')[0]
    .trim()
    .toLowerCase();
  const sslHeader = String(req?.headers?.['x-forwarded-ssl'] || '').trim().toLowerCase();
  return proto === 'https' || sslHeader === 'on' || Boolean(req?.secure);
}

function appendSetCookieHeader(res, cookieStr) {
  const existing = typeof res.getHeader === 'function' ? res.getHeader('Set-Cookie') : undefined;
  if (!existing) {
    res.setHeader('Set-Cookie', cookieStr);
    return;
  }
  const list = Array.isArray(existing) ? existing.slice() : [String(existing)];
  list.push(cookieStr);
  res.setHeader('Set-Cookie', list);
}

function formatCookie(name, value, req, opts = {}) {
  const isSecure = isSecureProxyRequest(req);
  const attrs = [
    `${name}=${encodeURIComponent(value)}`,
    'Path=/',
    'HttpOnly'
  ];
  if (opts.maxAgeSeconds !== undefined && opts.maxAgeSeconds !== null) {
    attrs.push(`Max-Age=${Math.max(0, Math.floor(Number(opts.maxAgeSeconds)))}`);
  }
  if (isSecure) {
    attrs.push('Secure', 'SameSite=None', 'Partitioned');
  } else {
    attrs.push('SameSite=Lax');
  }
  return attrs.join('; ');
}

function setAdminSessionCookie(req, res, token, opts = {}) {
  const persistent = opts.persistent !== false;
  const maxAgeSeconds = persistent
    ? (Number(opts.maxAgeSeconds) > 0 ? Math.floor(Number(opts.maxAgeSeconds)) : 60 * 60 * 24 * 30)
    : null;
  appendSetCookieHeader(res, formatCookie(SESSION_COOKIE_NAME, token, req, { maxAgeSeconds }));
}

function clearAdminSessionCookie(req, res) {
  appendSetCookieHeader(res, formatCookie(SESSION_COOKIE_NAME, '', req, { maxAgeSeconds: 0 }));
}

function issueFullSession(req, res, user, opts = {}) {
  const isTemp = Boolean(user?.isTemporary && user?.expiresAt);
  const expMs = isTemp ? new Date(user.expiresAt).getTime() : null;
  const remainingSec = isTemp && Number.isFinite(expMs)
    ? Math.max(1, Math.floor((expMs - Date.now()) / 1000))
    : null;
  const rememberMe = isTemp ? false : Boolean(opts.rememberMe);
  const baseTtlSeconds = rememberMe ? 60 * 60 * 24 * 30 : 60 * 60 * 12;
  const ttlSeconds = remainingSec ? Math.min(baseTtlSeconds, remainingSec) : baseTtlSeconds;

  const session = securityStore.createSession({
    uid: user.id || user.uid || user.email,
    email: user.email,
    role: user.role,
    isOwner: Boolean(user.isOwner),
    rememberMe,
    userAgent: req?.headers?.['user-agent'] || '',
    ip: getClientIp(req),
    trustedDeviceId: isTemp ? null : (opts.trustedDeviceId || null),
    maxExpiresAtMs: isTemp && Number.isFinite(expMs) ? expMs : null
  });
  const token = signSessionToken(user, ttlSeconds, session.sid);
  setAdminSessionCookie(req, res, token, {
    persistent: isTemp ? false : rememberMe,
    maxAgeSeconds: ttlSeconds
  });
  return { session, token, rememberMe };
}

function setChallengeCookie(req, res, challenge) {
  const token = signHmacToken({
    typ: 'challenge',
    cid: challenge.cid,
    sub: challenge.email,
    purpose: challenge.purpose,
    exp: Math.floor(Number(challenge.expiresAt) / 1000)
  });
  appendSetCookieHeader(res, formatCookie(CHALLENGE_COOKIE_NAME, token, req, { maxAgeSeconds: 600 }));
}

function clearChallengeCookie(req, res) {
  appendSetCookieHeader(res, formatCookie(CHALLENGE_COOKIE_NAME, '', req, { maxAgeSeconds: 0 }));
}

function issueTrustedDeviceCookie(req, res, user) {
  const issued = securityStore.issueTrustedDevice({
    uid: user.id || user.uid || user.email,
    email: user.email,
    userAgent: req?.headers?.['user-agent'] || ''
  });
  appendSetCookieHeader(
    res,
    formatCookie(TRUSTED_DEVICE_COOKIE_NAME, issued.rawToken, req, { maxAgeSeconds: issued.maxAgeSeconds })
  );
  return issued;
}

function getTrustedDeviceForRequest(req, email) {
  const cookies = parseCookies(req);
  const raw = cookies[TRUSTED_DEVICE_COOKIE_NAME];
  if (!raw) return null;
  return securityStore.verifyTrustedDevice(raw, email);
}

function clearTrustedDeviceCookie(req, res) {
  appendSetCookieHeader(res, formatCookie(TRUSTED_DEVICE_COOKIE_NAME, '', req, { maxAgeSeconds: 0 }));
}

function requireAdminAuth(req, res, next) {
  const auth = extractAdminFromRequest(req);
  if (!auth) {
    return res.status(401).json({
      success: false,
      needsBootstrap: needsFirstRunBootstrap(),
      message: 'Admin authentication required.'
    });
  }
  if (auth.via === 'cookie' && !isSameOriginMutation(req)) {
    return res.status(403).json({
      success: false,
      message: 'Origin check failed for cookie-authenticated mutation.'
    });
  }
  req.adminUser = auth.user;
  req.adminSessionId = auth.sid || null;
  req.user = {
    _id: auth.user.uid || auth.user.sub,
    id: auth.user.uid || auth.user.sub,
    userId: auth.user.uid || auth.user.sub,
    email: auth.user.sub,
    name: auth.user.name || 'Ganiyu Usman',
    role: auth.user.role || 'viewer',
    isOwner: Boolean(auth.isOwner),
    accountType: auth.user.accountType || (auth.user.isTemporary ? 'temporary' : 'permanent'),
    isTemporary: Boolean(auth.user.isTemporary),
    expiresAt: auth.user.expiresAt || null,
    durationPreset: auth.user.durationPreset || null,
    accessStatus: auth.user.accessStatus || 'active',
    permissions: auth.permissions
  };
  return next();
}

function requireRole(...allowedRoles) {
  const allowed = new Set(allowedRoles.length ? allowedRoles : ['admin']);
  return (req, res, next) => {
    requireAdminAuth(req, res, () => {
      const role = req.user?.role || 'viewer';
      if (!allowed.has(role)) {
        try {
          require('./cmsStoreService').recordActivity({
            actor: req.user,
            action: 'denied',
            resourceType: 'rbac',
            resourceId: String(req.originalUrl || req.path || '').slice(0, 100),
            summary: `Denied ${req.method} ${req.originalUrl || req.path} for ${req.user?.email} (${role})`,
            status: 'denied',
            details: { requiredRoles: Array.from(allowed), method: req.method, path: req.originalUrl || req.path }
          });
        } catch (_) {}
        try {
          require('./monitoringService').recordEvent({
            level: 'security',
            category: 'security',
            module: 'rbac',
            action: 'rbac_denied',
            actorEmail: req.user?.email || '',
            actorName: req.user?.name || '',
            actorRole: role,
            summary: `RBAC denied ${req.method} ${req.originalUrl || req.path} for ${role}`,
            details: { requiredRoles: Array.from(allowed), method: req.method, path: req.originalUrl || req.path }
          });
        } catch (_) {}
        return res.status(403).json({
          success: false,
          message: `Insufficient permissions. Requires role: ${Array.from(allowed).join(' or ')}.`
        });
      }
      return next();
    });
  };
}

function requireOwner(req, res, next) {
  return requireRole('admin')(req, res, () => {
    if (!req.user?.isOwner || req.user?.isTemporary) {
      try {
        require('./cmsStoreService').recordActivity({
          actor: req.user,
          action: 'denied',
          resourceType: 'rbac',
          resourceId: String(req.originalUrl || req.path || '').slice(0, 100),
          summary: `Owner-only action denied for ${req.user?.email} (${req.user?.role})`,
          status: 'denied'
        });
      } catch (_) {}
      return res.status(403).json({
        success: false,
        message: 'Only the primary Portfolio Owner can perform this action.'
      });
    }
    return next();
  });
}

function enforceUserSocketAccess(email, reason = 'expired', message = '') {
  const cleanEmail = String(email || '').trim().toLowerCase();
  if (!cleanEmail) return 0;
  let disconnected = 0;
  try {
    const monitoringService = require('./monitoringService');
    const io = typeof monitoringService.getIo === 'function' ? monitoringService.getIo() : null;
    if (!io || !io.sockets || !io.sockets.sockets) return 0;
    const noticeMsg = message || (
      reason === 'revoked'
        ? 'Your temporary workspace access was revoked by the Portfolio Owner.'
        : 'Your workspace session or temporary access has expired.'
    );
    for (const sock of io.sockets.sockets.values()) {
      if (!sock) continue;
      const sockEmail = String(sock.data?.adminEmail || '').trim().toLowerCase();
      if (sockEmail === cleanEmail) {
        try {
          sock.emit('admin-session-expired', { reason, message: noticeMsg });
        } catch (_) {}
        try { sock.leave('admin-room'); } catch (_) {}
        try { sock.leave('user:' + cleanEmail); } catch (_) {}
        try {
          for (const room of sock.rooms || []) {
            if (typeof room === 'string' && room.startsWith('team:')) {
              sock.leave(room);
            }
          }
        } catch (_) {}
        if (sock.data) {
          sock.data.isAdmin = false;
          sock.data.adminRole = null;
        }
        setTimeout(() => {
          try { sock.disconnect(true); } catch (_) {}
        }, 120);
        disconnected++;
      }
    }
  } catch (_) {}
  return disconnected;
}

function syncUserSocketRole(email, updatedUser = {}) {
  const cleanEmail = String(email || '').trim().toLowerCase();
  if (!cleanEmail) return 0;
  let updated = 0;
  try {
    const monitoringService = require('./monitoringService');
    const io = typeof monitoringService.getIo === 'function' ? monitoringService.getIo() : null;
    if (!io || !io.sockets || !io.sockets.sockets) return 0;
    const isBlocked =
      updatedUser.active === false ||
      updatedUser.accessStatus === 'revoked' ||
      updatedUser.accessStatus === 'expired';
    if (isBlocked) {
      return enforceUserSocketAccess(
        cleanEmail,
        updatedUser.accessStatus === 'revoked' ? 'revoked' : 'expired'
      );
    }
    const nextRole = VALID_ROLES.includes(updatedUser.role) ? updatedUser.role : 'viewer';
    const nextIsOwner = Boolean(updatedUser.isOwner && nextRole === 'admin' && !updatedUser.isTemporary);
    const nextPerms = getUserPermissions(nextRole, nextIsOwner, Boolean(updatedUser.isTemporary));
    for (const sock of io.sockets.sockets.values()) {
      if (!sock || !sock.data?.isAdmin) continue;
      const sockEmail = String(sock.data?.adminEmail || '').trim().toLowerCase();
      if (sockEmail !== cleanEmail) continue;
      sock.data.adminRole = nextRole;
      sock.data.isOwner = nextIsOwner;
      if (updatedUser.name) sock.data.adminName = updatedUser.name;
      try {
        sock.emit('admin:session-updated', {
          email: cleanEmail,
          name: updatedUser.name || sock.data.adminName,
          role: nextRole,
          isOwner: nextIsOwner,
          permissions: nextPerms
        });
      } catch (_) {}
      updated++;
    }
  } catch (_) {}
  return updated;
}

module.exports = {
  VALID_ROLES,
  SESSION_COOKIE_NAME,
  CHALLENGE_COOKIE_NAME,
  TRUSTED_DEVICE_COOKIE_NAME,
  hashPasswordScrypt,
  verifyPasswordScrypt,
  validatePasswordStrength,
  loadAdminRecord,
  getPrimaryOwnerEmail,
  getUserPermissions,
  getSubUserBlockInfo,
  needsFirstRunBootstrap,
  bootstrapFirstAdmin,
  updateOwnerPassword,
  updateUserPasswordByEmail,
  findAccountByEmail,
  verifyPasswordForEmail,
  verifyAdminCredentials,
  signSessionToken,
  verifySessionToken,
  extractAdminFromRequest,
  extractChallengeFromRequest,
  issueFullSession,
  setChallengeCookie,
  clearChallengeCookie,
  issueTrustedDeviceCookie,
  getTrustedDeviceForRequest,
  clearTrustedDeviceCookie,
  getAllowedFrontendOrigins,
  isTrustedOriginUrl,
  getTrustedSiteOrigin,
  getTrustedBackendOrigin,
  sanitizeReturnTo,
  getClientIp,
  isAllowedCorsOrigin,
  isSameOriginMutation,
  appendSetCookieHeader,
  setAdminSessionCookie,
  clearAdminSessionCookie,
  requireAdminAuth,
  requireRole,
  requireOwner,
  enforceUserSocketAccess,
  syncUserSocketRole,
  isPersistentJwtConfigured
};
