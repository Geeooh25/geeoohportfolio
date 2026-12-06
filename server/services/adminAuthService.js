const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const DATA_DIR = path.resolve(__dirname, '../../data');
const AUTH_FILE = path.join(DATA_DIR, 'admin-auth.json');
const SESSION_COOKIE_NAME = 'geeooh_admin_session';

let ephemeralSecret = null;

function getSigningSecret() {
  if (process.env.JWT_SECRET && process.env.JWT_SECRET.length >= 16) {
    return process.env.JWT_SECRET;
  }
  if (!ephemeralSecret) {
    ephemeralSecret = crypto.randomBytes(32).toString('hex');
  }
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
  if (!password || !storedHash || !storedHash.includes(':')) return false;
  const [salt, expectedHex] = storedHash.split(':');
  const actualBuf = crypto.scryptSync(String(password), salt, 64);
  const expectedBuf = Buffer.from(expectedHex, 'hex');
  if (actualBuf.length !== expectedBuf.length) return false;
  return crypto.timingSafeEqual(actualBuf, expectedBuf);
}

function loadAdminRecord() {
  if (process.env.ADMIN_PASSWORD) {
    const email = (process.env.ADMIN_EMAIL || 'ganiyuusman43@gmail.com').trim().toLowerCase();
    return {
      configured: true,
      source: 'env',
      email,
      name: 'Ganiyu Usman',
      role: 'admin',
      passwordPlainEnv: process.env.ADMIN_PASSWORD
    };
  }

  ensureDataDir();
  try {
    if (fs.existsSync(AUTH_FILE)) {
      const parsed = JSON.parse(fs.readFileSync(AUTH_FILE, 'utf8'));
      if (parsed && parsed.email && parsed.passwordHash) {
        return {
          configured: true,
          source: 'store',
          email: parsed.email,
          name: parsed.name || 'Ganiyu Usman',
          role: 'admin',
          passwordHash: parsed.passwordHash
        };
      }
    }
  } catch (_) {}

  return {
    configured: false,
    source: 'unclaimed',
    email: (process.env.ADMIN_EMAIL || 'ganiyuusman43@gmail.com').trim().toLowerCase(),
    name: 'Ganiyu Usman',
    role: 'admin'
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
  if (cleanPass.length < 8) {
    return { ok: false, status: 400, error: 'Admin password must be at least 8 characters.' };
  }

  const record = {
    email: cleanEmail,
    name: String(name || 'Ganiyu Usman').trim().slice(0, 80) || 'Ganiyu Usman',
    role: 'admin',
    passwordHash: hashPasswordScrypt(cleanPass),
    createdAt: new Date().toISOString()
  };
  ensureDataDir();
  const tmp = `${AUTH_FILE}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(record, null, 2), 'utf8');
  fs.renameSync(tmp, AUTH_FILE);

  return {
    ok: true,
    user: { email: record.email, name: record.name, role: record.role }
  };
}

const VALID_ROLES = ['admin', 'editor', 'viewer'];

function findSubUser(email) {
  try {
    const cmsStore = require('./cmsStoreService');
    return cmsStore.findUserByEmail(email);
  } catch (_) {
    return null;
  }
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
      return { ok: true, user: { email: rec.email, name: rec.name, role: 'admin' } };
    }
    return { ok: false, error: 'Invalid admin email or password.' };
  }

  // Check RBAC sub-users in CMS store
  const subUser = findSubUser(inputEmail);
  if (subUser && subUser.active !== false && verifyPasswordScrypt(password, subUser.passwordHash)) {
    try {
      require('./cmsStoreService').touchUserLogin(subUser.email);
    } catch (_) {}
    const role = VALID_ROLES.includes(subUser.role) ? subUser.role : 'viewer';
    return { ok: true, user: { email: subUser.email, name: subUser.name, role } };
  }

  return { ok: false, error: 'Invalid admin email or password.' };
}

function signSessionToken(user, ttlSeconds = 60 * 60 * 24 * 7) {
  const role = VALID_ROLES.includes(user?.role) ? user.role : 'admin';
  const payload = {
    sub: user.email,
    name: user.name,
    role,
    exp: Math.floor(Date.now() / 1000) + ttlSeconds
  };
  const payloadB64 = Buffer.from(JSON.stringify(payload)).toString('base64url');
  const sig = crypto.createHmac('sha256', getSigningSecret()).update(payloadB64).digest('base64url');
  return `${payloadB64}.${sig}`;
}

function verifySessionToken(token) {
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
    if (!VALID_ROLES.includes(payload.role)) return null;
    return payload;
  } catch (_) {
    return null;
  }
}

function parseCookies(req) {
  const header = req.headers?.cookie || '';
  const out = {};
  header.split(';').forEach((part) => {
    const idx = part.indexOf('=');
    if (idx === -1) return;
    const key = part.slice(0, idx).trim();
    const val = part.slice(idx + 1).trim();
    if (key) out[key] = decodeURIComponent(val);
  });
  return out;
}

function extractAdminFromRequest(req) {
  const authHeader = String(req.headers?.authorization || '');
  if (authHeader.startsWith('Bearer ')) {
    const token = authHeader.slice(7).trim();
    const decoded = verifySessionToken(token);
    if (decoded) return { user: decoded, via: 'bearer', role: decoded.role || 'admin' };
  }
  const cookies = parseCookies(req);
  if (cookies[SESSION_COOKIE_NAME]) {
    const decoded = verifySessionToken(cookies[SESSION_COOKIE_NAME]);
    if (decoded) return { user: decoded, via: 'cookie', role: decoded.role || 'admin' };
  }
  return null;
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

    const allowedOrigins = getAllowedFrontendOrigins();
    if (allowedOrigins.has(originLower)) return true;
  } catch (_) {}
  return false;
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
  // Same-origin XHR/fetch without cross-site CSRF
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

function setAdminSessionCookie(req, res, token, opts = {}) {
  const isSecure = isSecureProxyRequest(req);
  const persistent = opts.persistent !== false;
  const maxAgeSeconds = Number(opts.maxAgeSeconds) > 0 ? Math.floor(Number(opts.maxAgeSeconds)) : 60 * 60 * 24 * 7;
  const attrs = [
    `${SESSION_COOKIE_NAME}=${encodeURIComponent(token)}`,
    'Path=/',
    'HttpOnly'
  ];
  if (persistent) {
    attrs.push(`Max-Age=${maxAgeSeconds}`);
  }
  if (isSecure) {
    attrs.push('Secure', 'SameSite=None', 'Partitioned');
  } else {
    attrs.push('SameSite=Lax');
  }
  appendSetCookieHeader(res, attrs.join('; '));
}

function clearAdminSessionCookie(req, res) {
  const isSecure = isSecureProxyRequest(req);
  const attrs = [
    `${SESSION_COOKIE_NAME}=`,
    'Path=/',
    'HttpOnly',
    'Max-Age=0'
  ];
  if (isSecure) {
    attrs.push('Secure', 'SameSite=None', 'Partitioned');
  } else {
    attrs.push('SameSite=Lax');
  }
  appendSetCookieHeader(res, attrs.join('; '));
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
  req.user = {
    _id: auth.user.sub,
    id: auth.user.sub,
    email: auth.user.sub,
    name: auth.user.name || 'Ganiyu Usman',
    role: auth.user.role || 'admin'
  };
  return next();
}

function requireRole(...allowedRoles) {
  const allowed = new Set(allowedRoles.length ? allowedRoles : ['admin']);
  return (req, res, next) => {
    requireAdminAuth(req, res, () => {
      const role = req.user?.role || 'viewer';
      if (!allowed.has(role)) {
        return res.status(403).json({
          success: false,
          message: `Insufficient permissions. Requires role: ${Array.from(allowed).join(' or ')}.`
        });
      }
      return next();
    });
  };
}

module.exports = {
  VALID_ROLES,
  SESSION_COOKIE_NAME,
  hashPasswordScrypt,
  needsFirstRunBootstrap,
  bootstrapFirstAdmin,
  verifyAdminCredentials,
  signSessionToken,
  verifySessionToken,
  extractAdminFromRequest,
  getAllowedFrontendOrigins,
  isTrustedOriginUrl,
  isAllowedCorsOrigin,
  isSameOriginMutation,
  appendSetCookieHeader,
  setAdminSessionCookie,
  clearAdminSessionCookie,
  requireAdminAuth,
  requireRole
};
