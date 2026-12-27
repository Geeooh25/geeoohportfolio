const express = require('express');
const router = express.Router();
const adminAuthService = require('../services/adminAuthService');
const securityStore = require('../services/authSecurityStore');
const totpService = require('../services/totpService');
const emailService = require('../services/emailService');
const cmsStore = require('../services/cmsStoreService');
const monitoringService = require('../services/monitoringService');
const commsNotificationService = require('../services/commsNotificationService');

function setAuthNoStore(res) {
  res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, proxy-revalidate');
  res.setHeader('Pragma', 'no-cache');
  res.setHeader('Expires', '0');
}

function maskEmail(email) {
  const clean = String(email || '').trim();
  const parts = clean.split('@');
  if (parts.length !== 2) return '';
  const local = parts[0];
  const domain = parts[1];
  const shown = local.length <= 2 ? local.slice(0, 1) : local.slice(0, 2);
  return `${shown}***@${domain}`;
}

function sendRateLimitError(res, retryAfterSeconds, label = 'too many attempts') {
  const secs = Math.max(1, Number(retryAfterSeconds) || 60);
  try {
    monitoringService.captureError({
      source: 'backend',
      category: 'security',
      severity: 'warning',
      module: 'auth-rate-limit',
      errorType: 'AuthRateLimitTriggered',
      message: `Auth rate limit triggered (${label}), retry in ${secs}s`,
      statusCode: 429,
      context: { label, retryAfterSeconds: secs }
    });
  } catch (_) {}
  res.setHeader('Retry-After', String(secs));
  return res.status(429).json({
    success: false,
    rateLimited: true,
    retryAfterSeconds: secs,
    message: `Too many ${label}. Please wait ${secs} seconds before trying again.`
  });
}

function auditAuthEvent({ actor, action, summary, status = 'success', details = null }) {
  try {
    cmsStore.recordActivity({
      actor: actor || { name: 'System Auth', email: 'auth@geeooh.local', role: 'admin' },
      action,
      resourceType: 'auth',
      resourceId: actor?.email || actor?.sub || 'auth',
      summary,
      status,
      details
    });
  } catch (_) {}
  try {
    const level = status === 'failed' ? 'security' : (status === 'denied' ? 'warning' : 'info');
    monitoringService.recordEvent({
      level,
      category: 'auth',
      module: 'auth',
      action,
      actorEmail: actor?.email || actor?.sub || '',
      actorName: actor?.name || '',
      actorRole: actor?.role || '',
      summary,
      details
    });
  } catch (_) {}
  try {
    const alertActions = new Set([
      'login_failed',
      'login_denied',
      '2fa_failed',
      '2fa_decrypt_mismatch',
      '2fa_enabled',
      '2fa_disabled',
      '2fa_recovery_regenerated',
      'password_reset',
      '2fa_owner_reset'
    ]);
    if (alertActions.has(action) || status === 'failed' || status === 'denied') {
      const isFailure = status === 'failed' || status === 'denied' || action === '2fa_decrypt_mismatch';
      commsNotificationService.createNotification({
        category: 'security',
        severity: action === '2fa_decrypt_mismatch' ? 'critical' : (isFailure ? 'security' : 'info'),
        title: action === '2fa_decrypt_mismatch'
          ? 'TOTP Encryption Key Mismatch'
          : (isFailure ? 'Admin Authentication Security Alert' : 'Admin Account Security Update'),
        message: summary,
        sourceModule: 'auth',
        actorEmail: actor?.email || actor?.sub || '',
        metadata: { action, status },
        dedupeKey: `auth:${action}:${String(actor?.email || actor?.sub || '').toLowerCase()}`,
        dedupeWindowMs: 30000
      });
    }
  } catch (_) {}
}

function buildPublicUserPayload(userObj) {
  const email = String(userObj.email || userObj.sub || '').trim().toLowerCase();
  const role = userObj.role || 'viewer';
  const isOwner = Boolean(userObj.isOwner);
  const twoFactor = securityStore.getTwoFactorSummary(email);
  const twoFactorRequired = securityStore.isTwoFactorRequiredForRole(role, isOwner);
  const isTemporary = Boolean(userObj.isTemporary || userObj.accountType === 'temporary');
  return {
    id: userObj.id || userObj.uid || email,
    email,
    name: userObj.name || 'Ganiyu Usman',
    role,
    isOwner,
    accountType: isTemporary ? 'temporary' : 'permanent',
    isTemporary,
    expiresAt: isTemporary ? (userObj.expiresAt || null) : null,
    durationPreset: isTemporary ? (userObj.durationPreset || null) : null,
    accessStatus: userObj.accessStatus || 'active',
    permissions: userObj.permissions || adminAuthService.getUserPermissions(role, isOwner, isTemporary),
    twoFactorEnabled: twoFactor.enabled,
    twoFactorRequired,
    remainingRecoveryCodes: twoFactor.remainingRecoveryCodes
  };
}

// ===== SESSION & CHALLENGE STATUS =====
router.get('/me', (req, res) => {
  setAuthNoStore(res);
  const auth = adminAuthService.extractAdminFromRequest(req);
  const policy = securityStore.getTwoFactorPolicy();

  const securityDiagnostics = {
    ...securityStore.getEncryptionDiagnosticStatus(),
    jwtEnvConfigured: adminAuthService.isPersistentJwtConfigured()
  };

  if (auth) {
    return res.status(200).json({
      success: true,
      authenticated: true,
      needsBootstrap: false,
      policy,
      smtpConfigured: emailService.isSmtpConfigured(),
      encryptionKeyConfigured: securityDiagnostics.persistentConfigured,
      securityDiagnostics,
      user: buildPublicUserPayload(auth.user)
    });
  }

  const chCtx = adminAuthService.extractChallengeFromRequest(req);
  if (chCtx) {
    return res.status(200).json({
      success: true,
      authenticated: false,
      needsBootstrap: false,
      policy,
      smtpConfigured: emailService.isSmtpConfigured(),
      user: null,
      pendingChallenge: {
        purpose: chCtx.challenge.purpose,
        emailMasked: maskEmail(chCtx.challenge.email),
        role: chCtx.account.role,
        twoFactorEnabled: securityStore.getTwoFactorSummary(chCtx.account.email).enabled
      }
    });
  }

  return res.status(200).json({
    success: true,
    authenticated: false,
    needsBootstrap: adminAuthService.needsFirstRunBootstrap(),
    policy,
    smtpConfigured: emailService.isSmtpConfigured(),
    user: null
  });
});

// ===== FIRST-RUN BOOTSTRAP =====
router.post('/bootstrap', (req, res) => {
  setAuthNoStore(res);
  if (!adminAuthService.isSameOriginMutation(req)) {
    return res.status(403).json({ success: false, message: 'Invalid origin for admin setup request.' });
  }

  const clientIp = adminAuthService.getClientIp(req);
  const ipCheck = securityStore.checkRateLimit([{ policy: 'bootstrap_ip', identifier: clientIp }]);
  if (!ipCheck.allowed) {
    return sendRateLimitError(res, ipCheck.retryAfterSeconds, 'admin setup attempts');
  }

  const { email, password, name, rememberMe, returnTo } = req.body || {};
  const result = adminAuthService.bootstrapFirstAdmin({ email, password, name });
  if (!result.ok) {
    const rec = securityStore.recordRateAttempt([{ policy: 'bootstrap_ip', identifier: clientIp }]);
    if (rec.blocked) {
      return sendRateLimitError(res, rec.retryAfterSeconds, 'admin setup attempts');
    }
    return res.status(result.status || 400).json({ success: false, message: result.error });
  }

  securityStore.clearRateAttempts([{ policy: 'bootstrap_ip', identifier: clientIp }]);

  const ownerUser = {
    id: 'owner',
    ...result.user,
    isOwner: true,
    permissions: adminAuthService.getUserPermissions('admin', true)
  };
  const safeRedirect = adminAuthService.sanitizeReturnTo(returnTo);

  // Respect team 2FA policy for newly created owner account if mandatory
  const twoFactorRequired = securityStore.isTwoFactorRequiredForRole('admin', true);
  if (twoFactorRequired && !securityStore.getTwoFactorSummary(ownerUser.email).enabled) {
    const challenge = securityStore.createChallenge({
      uid: ownerUser.id,
      email: ownerUser.email,
      name: ownerUser.name,
      role: 'admin',
      isOwner: true,
      purpose: '2fa_enroll',
      rememberMe: typeof rememberMe === 'boolean' ? rememberMe : true,
      returnTo: safeRedirect
    });
    adminAuthService.setChallengeCookie(req, res, challenge);
    auditAuthEvent({
      actor: ownerUser,
      action: 'bootstrap',
      summary: `Created initial Owner account ${ownerUser.email} (pending mandatory 2FA setup)`
    });
    return res.status(201).json({
      success: true,
      requiresTwoFactorSetup: true,
      authenticated: false,
      emailMasked: maskEmail(ownerUser.email),
      redirectTo: safeRedirect
    });
  }

  adminAuthService.issueFullSession(req, res, ownerUser, {
    rememberMe: typeof rememberMe === 'boolean' ? rememberMe : true
  });
  auditAuthEvent({
    actor: ownerUser,
    action: 'bootstrap',
    summary: `Created initial Owner account ${ownerUser.email}`
  });
  return res.status(201).json({
    success: true,
    authenticated: true,
    user: buildPublicUserPayload(ownerUser),
    redirectTo: safeRedirect
  });
});

// ===== EMAIL & PASSWORD LOGIN =====
router.post('/login', (req, res) => {
  setAuthNoStore(res);
  if (!adminAuthService.isSameOriginMutation(req)) {
    return res.status(403).json({ success: false, message: 'Invalid origin for login request.' });
  }

  const clientIp = adminAuthService.getClientIp(req);
  const rawEmail = String(req.body?.email || '').trim().toLowerCase();
  const password = String(req.body?.password || '');
  const rememberMe = Boolean(req.body?.rememberMe);
  const safeReturnTo = adminAuthService.sanitizeReturnTo(req.body?.returnTo);

  const buckets = [{ policy: 'login_ip', identifier: clientIp }];
  if (rawEmail) buckets.push({ policy: 'login_account', identifier: rawEmail });

  const rlCheck = securityStore.checkRateLimit(buckets);
  if (!rlCheck.allowed) {
    return sendRateLimitError(res, rlCheck.retryAfterSeconds, 'sign-in attempts');
  }

  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(rawEmail) || !password) {
    const rec = securityStore.recordRateAttempt(buckets);
    if (rec.blocked) return sendRateLimitError(res, rec.retryAfterSeconds, 'sign-in attempts');
    return res.status(400).json({ success: false, message: 'Valid email and password are required.' });
  }

  const result = adminAuthService.verifyAdminCredentials(rawEmail, password);
  if (!result.ok) {
    const rec = securityStore.recordRateAttempt(buckets);
    auditAuthEvent({
      actor: { email: rawEmail, name: rawEmail, role: 'unknown' },
      action: result.code === 'TEMP_ACCOUNT_EXPIRED' || result.code === 'TEMP_ACCOUNT_REVOKED' ? 'login_denied' : 'login_failed',
      status: result.status === 403 ? 'denied' : 'failed',
      summary: `Blocked/failed sign-in attempt for ${rawEmail}${result.code ? ` (${result.code})` : ''}`,
      details: { ip: clientIp, code: result.code || null }
    });
    if (rec.blocked) {
      return sendRateLimitError(res, rec.retryAfterSeconds, 'sign-in attempts');
    }
    return res.status(result.status || (result.needsBootstrap ? 409 : 401)).json({
      success: false,
      needsBootstrap: Boolean(result.needsBootstrap),
      code: result.code || undefined,
      message: result.error
    });
  }

  // Password succeeded — clear login attempt counters
  securityStore.clearRateAttempts(buckets);

  const user = result.user;
  const maxExpMs = user.isTemporary && user.expiresAt ? new Date(user.expiresAt).getTime() : null;
  const twoFactor = securityStore.getTwoFactorSummary(user.email);
  const twoFactorRequired = securityStore.isTwoFactorRequiredForRole(user.role, user.isOwner);

  // If 2FA is active for this account
  if (twoFactor.enabled) {
    const trustedDevice = user.isTemporary ? null : adminAuthService.getTrustedDeviceForRequest(req, user.email);
    if (trustedDevice) {
      adminAuthService.clearChallengeCookie(req, res);
      adminAuthService.issueFullSession(req, res, user, {
        rememberMe: user.isTemporary ? false : rememberMe,
        trustedDeviceId: trustedDevice.tid
      });
      auditAuthEvent({
        actor: user,
        action: 'login',
        summary: `Signed in ${user.email} (${user.role}) via trusted device`
      });
      return res.status(200).json({
        success: true,
        authenticated: true,
        user: buildPublicUserPayload(user),
        rememberMe: user.isTemporary ? false : rememberMe,
        trustedDeviceUsed: true,
        redirectTo: safeReturnTo
      });
    }

    const challenge = securityStore.createChallenge({
      uid: user.id,
      email: user.email,
      name: user.name,
      role: user.role,
      isOwner: user.isOwner,
      purpose: '2fa_verify',
      rememberMe: user.isTemporary ? false : rememberMe,
      returnTo: safeReturnTo,
      maxExpiresAtMs: maxExpMs
    });
    adminAuthService.clearAdminSessionCookie(req, res);
    adminAuthService.setChallengeCookie(req, res, challenge);
    return res.status(200).json({
      success: true,
      authenticated: false,
      requiresTwoFactor: true,
      method: 'totp',
      emailMasked: maskEmail(user.email),
      remainingRecoveryCodes: twoFactor.remainingRecoveryCodes,
      redirectTo: safeReturnTo
    });
  }

  // If 2FA is not active yet, check if team policy requires enrollment
  if (twoFactorRequired) {
    const challenge = securityStore.createChallenge({
      uid: user.id,
      email: user.email,
      name: user.name,
      role: user.role,
      isOwner: user.isOwner,
      purpose: '2fa_enroll',
      rememberMe: user.isTemporary ? false : rememberMe,
      returnTo: safeReturnTo,
      maxExpiresAtMs: maxExpMs
    });
    adminAuthService.clearAdminSessionCookie(req, res);
    adminAuthService.setChallengeCookie(req, res, challenge);
    return res.status(200).json({
      success: true,
      authenticated: false,
      requiresTwoFactorSetup: true,
      emailMasked: maskEmail(user.email),
      redirectTo: safeReturnTo
    });
  }

  // Optional 2FA role (e.g. Viewer with optional policy and no 2FA set)
  adminAuthService.clearChallengeCookie(req, res);
  adminAuthService.issueFullSession(req, res, user, { rememberMe: user.isTemporary ? false : rememberMe });
  auditAuthEvent({
    actor: user,
    action: 'login',
    summary: `Signed in ${user.email} (${user.isTemporary ? 'temporary ' : ''}${user.role})`
  });
  return res.status(200).json({
    success: true,
    authenticated: true,
    user: buildPublicUserPayload(user),
    rememberMe: user.isTemporary ? false : rememberMe,
    redirectTo: safeReturnTo
  });
});

// ===== 2FA VERIFY (TOTP OR RECOVERY CODE) =====
router.post('/2fa/verify', (req, res) => {
  setAuthNoStore(res);
  if (!adminAuthService.isSameOriginMutation(req)) {
    return res.status(403).json({ success: false, message: 'Invalid origin for 2FA verification.' });
  }

  const chCtx = adminAuthService.extractChallengeFromRequest(req);
  if (!chCtx || chCtx.challenge.purpose !== '2fa_verify') {
    return res.status(401).json({
      success: false,
      challengeExpired: true,
      message: 'Your two-factor verification session expired. Please sign in again.'
    });
  }

  const { account, challenge } = chCtx;
  const clientIp = adminAuthService.getClientIp(req);
  const buckets = [
    { policy: 'twofa_ip', identifier: clientIp },
    { policy: 'twofa_account', identifier: account.email }
  ];
  const rlCheck = securityStore.checkRateLimit(buckets);
  if (!rlCheck.allowed) {
    return sendRateLimitError(res, rlCheck.retryAfterSeconds, 'two-factor verification attempts');
  }

  const code = String(req.body?.code || '').trim();
  const useRecoveryCode = Boolean(req.body?.useRecoveryCode);
  const trustDevice = Boolean(req.body?.trustDevice);

  let verified = false;
  let usedMethod = 'totp';

  if (useRecoveryCode || /^[A-Z0-9]{4}-[A-Z0-9]{4}$/i.test(code)) {
    const recCheck = securityStore.consumeRecoveryCode(account.email, code);
    if (recCheck.ok) {
      verified = true;
      usedMethod = 'recovery_code';
    }
  }

  if (!verified && !useRecoveryCode) {
    let activeTotp = null;
    try {
      activeTotp = securityStore.getActiveTwoFactorSecret(account.email);
    } catch (decErr) {
      try {
        monitoringService.captureError({
          source: 'backend',
          category: 'security',
          severity: 'critical',
          module: 'auth-2fa',
          errorType: decErr?.name || 'TwoFactorDecryptError',
          message: decErr?.message || 'Two-factor secret decryption failure (TOTP_ENCRYPTION_KEY mismatch)',
          stack: decErr?.stack || '',
          route: req.originalUrl || req.path,
          method: req.method,
          statusCode: 503,
          userRole: account?.role || '',
          userEmail: account?.email || ''
        });
      } catch (_) {}
      auditAuthEvent({
        actor: account,
        action: '2fa_decrypt_mismatch',
        status: 'failed',
        summary: `Stored TOTP secret for ${account.email} could not be decrypted with the active server key. Stored secret preserved; use a recovery code or configure TOTP_ENCRYPTION_KEY.`
      });
      return res.status(503).json({
        success: false,
        code: decErr?.code || 'TOTP_KEY_MISMATCH',
        twoFactorKeyMismatch: true,
        persistentKeyConfigured: securityStore.isPersistentEncryptionConfigured(),
        message: 'Your authenticator secret could not be unlocked because the server encryption key changed (for example after a host restart without a persistent TOTP_ENCRYPTION_KEY). Sign in using one of your 8-character backup recovery codes, then re-enroll Google Authenticator in Security settings.'
      });
    }
    if (!activeTotp) {
      return res.status(400).json({ success: false, message: 'Two-factor authentication is not active for this account.' });
    }
    const totpCheck = totpService.verifyTotpCode(activeTotp.secret, code, {
      window: 1,
      lastUsedStep: activeTotp.lastUsedStep
    });
    if (totpCheck.valid) {
      verified = true;
      securityStore.recordTwoFactorStepUsed(account.email, totpCheck.step);
    } else if (totpCheck.reason === 'replay') {
      securityStore.recordChallengeAttempt(challenge.cid);
      const rec = securityStore.recordRateAttempt(buckets);
      if (rec.blocked) return sendRateLimitError(res, rec.retryAfterSeconds, 'two-factor verification attempts');
      return res.status(401).json({
        success: false,
        message: 'That authenticator code has already been used. Wait for the next 30-second code.'
      });
    }
  }

  if (!verified) {
    securityStore.recordChallengeAttempt(challenge.cid);
    const rec = securityStore.recordRateAttempt(buckets);
    auditAuthEvent({
      actor: account,
      action: '2fa_failed',
      status: 'failed',
      summary: `Invalid 2FA verification code for ${account.email}`
    });
    if (rec.blocked) return sendRateLimitError(res, rec.retryAfterSeconds, 'two-factor verification attempts');
    return res.status(401).json({
      success: false,
      message: useRecoveryCode ? 'Invalid or already used recovery code.' : 'Invalid 6-digit authenticator code.'
    });
  }

  // Success: consume single-use challenge, clear rate limit & challenge cookie, issue rotated session
  securityStore.clearRateAttempts(buckets);
  securityStore.consumeChallenge(challenge.cid);
  adminAuthService.clearChallengeCookie(req, res);

  let trustedDeviceId = null;
  if (trustDevice) {
    const td = adminAuthService.issueTrustedDeviceCookie(req, res, account);
    trustedDeviceId = td.tid;
  }

  adminAuthService.issueFullSession(req, res, account, {
    rememberMe: Boolean(challenge.rememberMe),
    trustedDeviceId
  });

  const redirectTo = adminAuthService.sanitizeReturnTo(req.body?.returnTo || challenge.returnTo);
  auditAuthEvent({
    actor: account,
    action: 'login',
    summary: `Signed in ${account.email} (${account.role}) after 2FA (${usedMethod})`
  });

  return res.status(200).json({
    success: true,
    authenticated: true,
    usedMethod,
    user: buildPublicUserPayload(account),
    redirectTo
  });
});

// ===== 2FA SETUP (WORKS FOR AUTHENTICATED USERS OR ACTIVE 2FA_ENROLL CHALLENGE) =====
function resolveSetupActor(req) {
  const fullAuth = adminAuthService.extractAdminFromRequest(req);
  if (fullAuth) {
    const account = adminAuthService.findAccountByEmail(fullAuth.user.sub);
    if (!account) return null;
    return { mode: 'authenticated', account, challenge: null, via: fullAuth.via };
  }
  const chCtx = adminAuthService.extractChallengeFromRequest(req);
  if (chCtx && chCtx.challenge.purpose === '2fa_enroll') {
    return { mode: 'challenge', account: chCtx.account, challenge: chCtx.challenge, via: 'cookie' };
  }
  return null;
}

async function handleBeginTwoFactorSetup(req, res) {
  setAuthNoStore(res);
  if (req.method !== 'GET' && !adminAuthService.isSameOriginMutation(req)) {
    return res.status(403).json({ success: false, message: 'Origin check failed.' });
  }
  const actorCtx = resolveSetupActor(req);
  if (!actorCtx) {
    return res.status(401).json({ success: false, message: 'Authentication required to configure 2FA.' });
  }

  const { account } = actorCtx;
  const existing = securityStore.getTwoFactorSummary(account.email);
  if (existing.enabled && req.query?.reset !== '1' && req.body?.reconfigure !== true) {
    return res.status(409).json({
      success: false,
      message: 'Google Authenticator 2FA is already enabled on this account.'
    });
  }

  const secret = totpService.generateTotpSecret(20);
  securityStore.savePendingTwoFactor(account.email, secret);
  const otpauthUri = totpService.buildOtpAuthUri({
    secret,
    email: account.email,
    issuer: 'GEEOOH Admin'
  });
  const qrSvg = await totpService.generateQrSvg(otpauthUri);

  return res.status(200).json({
    success: true,
    email: account.email,
    secret,
    issuer: 'GEEOOH Admin',
    qrSvg,
    encryptionKeyConfigured: securityStore.isPersistentEncryptionConfigured()
  });
}

router.get('/2fa/setup', handleBeginTwoFactorSetup);
router.post('/2fa/setup', handleBeginTwoFactorSetup);

router.post('/2fa/verify-setup', (req, res) => {
  setAuthNoStore(res);
  if (!adminAuthService.isSameOriginMutation(req)) {
    return res.status(403).json({ success: false, message: 'Origin check failed.' });
  }
  const actorCtx = resolveSetupActor(req);
  if (!actorCtx) {
    return res.status(401).json({ success: false, message: 'Authentication or active 2FA setup session required.' });
  }

  const { account, mode, challenge } = actorCtx;
  const clientIp = adminAuthService.getClientIp(req);
  const buckets = [
    { policy: 'twofa_ip', identifier: clientIp },
    { policy: 'twofa_account', identifier: account.email }
  ];
  const rlCheck = securityStore.checkRateLimit(buckets);
  if (!rlCheck.allowed) {
    return sendRateLimitError(res, rlCheck.retryAfterSeconds, 'two-factor setup attempts');
  }

  let pendingSecret = null;
  try {
    pendingSecret = securityStore.getPendingTwoFactorSecret(account.email);
  } catch (_) {
    pendingSecret = null;
  }
  if (!pendingSecret) {
    return res.status(400).json({
      success: false,
      message: 'Pending 2FA setup expired or missing. Generate a fresh QR code and try again.'
    });
  }

  const code = String(req.body?.code || '').trim();
  const totpCheck = totpService.verifyTotpCode(pendingSecret, code, { window: 1 });
  if (!totpCheck.valid) {
    const rec = securityStore.recordRateAttempt(buckets);
    if (rec.blocked) return sendRateLimitError(res, rec.retryAfterSeconds, 'two-factor setup attempts');
    return res.status(400).json({
      success: false,
      message: 'Verification code did not match. Check your device clock and enter the current 6-digit code.'
    });
  }

  securityStore.clearRateAttempts(buckets);
  const recovery = totpService.generateRecoveryCodes(8);
  securityStore.activateTwoFactor(account.email, pendingSecret, recovery.hashes, totpCheck.step);

  auditAuthEvent({
    actor: account,
    action: '2fa_enabled',
    summary: `Enabled Google Authenticator 2FA for ${account.email}`
  });

  if (emailService.isSmtpConfigured()) {
    emailService.sendSecurityAlertEmail({
      to: account.email,
      name: account.name,
      eventTitle: 'Google Authenticator 2FA Enabled',
      summary: 'Two-factor authentication has been activated on your GEEOOH Admin account.',
      siteOrigin: adminAuthService.getTrustedSiteOrigin(req)
    }).catch(() => {});
  }

  let redirectTo = '/pages/admin/dashboard';
  if (mode === 'challenge' && challenge) {
    const trustDevice = Boolean(req.body?.trustDevice);
    securityStore.consumeChallenge(challenge.cid);
    adminAuthService.clearChallengeCookie(req, res);
    let trustedDeviceId = null;
    if (trustDevice) {
      trustedDeviceId = adminAuthService.issueTrustedDeviceCookie(req, res, account).tid;
    }
    adminAuthService.issueFullSession(req, res, account, {
      rememberMe: Boolean(challenge.rememberMe),
      trustedDeviceId
    });
    redirectTo = adminAuthService.sanitizeReturnTo(req.body?.returnTo || challenge.returnTo);
    auditAuthEvent({
      actor: account,
      action: 'login',
      summary: `Completed initial 2FA setup and signed in ${account.email} (${account.role})`
    });
  }

  return res.status(200).json({
    success: true,
    enabled: true,
    authenticated: true,
    recoveryCodes: recovery.plain,
    user: buildPublicUserPayload(account),
    redirectTo
  });
});

// ===== 2FA DISABLE & RECOVERY CODES MANAGEMENT (AUTHENTICATED ONLY) =====
router.post('/2fa/disable', adminAuthService.requireAdminAuth, (req, res) => {
  setAuthNoStore(res);
  const email = req.user.email;
  const currentPassword = String(req.body?.password || '');
  const code = String(req.body?.code || '').trim();

  if (!currentPassword || !adminAuthService.verifyPasswordForEmail(email, currentPassword)) {
    return res.status(401).json({ success: false, message: 'Current password is incorrect.' });
  }

  const twoFactor = securityStore.getTwoFactorSummary(email);
  if (!twoFactor.enabled) {
    return res.status(400).json({ success: false, message: '2FA is not currently enabled.' });
  }

  const isMandatory = securityStore.isTwoFactorRequiredForRole(req.user.role, req.user.isOwner);
  if (isMandatory && !req.body?.confirmReenroll) {
    return res.status(400).json({
      success: false,
      mandatoryForRole: true,
      message: 'Your role requires 2FA under team security policy. Re-enroll immediately or update the team 2FA policy first.'
    });
  }

  let secondFactorOk = false;
  let totpDecryptMismatch = false;
  let activeTotp = null;
  try {
    activeTotp = securityStore.getActiveTwoFactorSecret(email);
  } catch (decErr) {
    totpDecryptMismatch = true;
  }
  if (activeTotp) {
    const check = totpService.verifyTotpCode(activeTotp.secret, code, {
      window: 1,
      lastUsedStep: activeTotp.lastUsedStep
    });
    if (check.valid) {
      secondFactorOk = true;
      securityStore.recordTwoFactorStepUsed(email, check.step);
    }
  }
  if (!secondFactorOk) {
    const rec = securityStore.consumeRecoveryCode(email, code);
    if (rec.ok) secondFactorOk = true;
  }

  if (!secondFactorOk) {
    return res.status(totpDecryptMismatch ? 401 : 401).json({
      success: false,
      code: totpDecryptMismatch ? 'TOTP_KEY_MISMATCH' : undefined,
      message: totpDecryptMismatch
        ? 'Your authenticator secret cannot be unlocked with the current server key. Enter an unused backup recovery code to disable and re-enroll 2FA.'
        : 'Provide a valid 6-digit authenticator code or unused backup recovery code to disable 2FA.'
    });
  }

  securityStore.disableTwoFactor(email);
  adminAuthService.clearTrustedDeviceCookie(req, res);

  auditAuthEvent({
    actor: req.user,
    action: '2fa_disabled',
    summary: `Disabled Google Authenticator 2FA for ${email}`
  });

  if (emailService.isSmtpConfigured()) {
    emailService.sendSecurityAlertEmail({
      to: email,
      name: req.user.name,
      eventTitle: 'Google Authenticator 2FA Disabled',
      summary: 'Two-factor authentication was disabled on your GEEOOH Admin account.',
      siteOrigin: adminAuthService.getTrustedSiteOrigin(req)
    }).catch(() => {});
  }

  return res.status(200).json({
    success: true,
    enabled: false,
    user: buildPublicUserPayload(req.user)
  });
});

router.post('/2fa/recovery-codes/regenerate', adminAuthService.requireAdminAuth, (req, res) => {
  setAuthNoStore(res);
  const email = req.user.email;
  const currentPassword = String(req.body?.password || '');
  const code = String(req.body?.code || '').trim();

  if (!currentPassword || !adminAuthService.verifyPasswordForEmail(email, currentPassword)) {
    return res.status(401).json({ success: false, message: 'Current password is incorrect.' });
  }

  let activeTotp = null;
  try {
    activeTotp = securityStore.getActiveTwoFactorSecret(email);
  } catch (decErr) {
    return res.status(503).json({
      success: false,
      code: decErr?.code || 'TOTP_KEY_MISMATCH',
      message: 'Your authenticator secret could not be decrypted with the current server encryption key. Re-enroll 2FA before regenerating recovery codes.'
    });
  }
  if (!activeTotp) {
    return res.status(400).json({ success: false, message: 'Enable 2FA before generating recovery codes.' });
  }
  const check = totpService.verifyTotpCode(activeTotp.secret, code, {
    window: 1,
    lastUsedStep: activeTotp.lastUsedStep
  });
  if (!check.valid) {
    return res.status(401).json({
      success: false,
      message: 'Enter a fresh 6-digit code from Google Authenticator to regenerate recovery codes.'
    });
  }
  securityStore.recordTwoFactorStepUsed(email, check.step);

  const recovery = totpService.generateRecoveryCodes(8);
  securityStore.replaceRecoveryCodes(email, recovery.hashes);
  auditAuthEvent({
    actor: req.user,
    action: '2fa_recovery_regenerated',
    summary: `Regenerated single-use 2FA recovery codes for ${email}`
  });

  return res.status(200).json({
    success: true,
    recoveryCodes: recovery.plain,
    remainingRecoveryCodes: recovery.plain.length
  });
});

// ===== TEAM 2FA POLICY (ADMIN / OWNER ONLY) =====
router.get('/policy', adminAuthService.requireAdminAuth, (_req, res) => {
  setAuthNoStore(res);
  const securityDiagnostics = {
    ...securityStore.getEncryptionDiagnosticStatus(),
    jwtEnvConfigured: adminAuthService.isPersistentJwtConfigured()
  };
  return res.status(200).json({
    success: true,
    policy: securityStore.getTwoFactorPolicy(),
    encryptionKeyConfigured: securityDiagnostics.persistentConfigured,
    securityDiagnostics
  });
});

router.put('/policy', adminAuthService.requireRole('admin'), (req, res) => {
  setAuthNoStore(res);
  const body = req.body || {};
  const next = securityStore.setTwoFactorPolicy(
    {
      ownerRequired: body.ownerRequired,
      editorRequired: body.editorRequired,
      viewerRequired: body.viewerRequired
    },
    req.user.email
  );
  auditAuthEvent({
    actor: req.user,
    action: 'update',
    summary: `Updated team 2FA policy (Owner: ${next.ownerRequired}, Editor: ${next.editorRequired}, Viewer: ${next.viewerRequired})`
  });
  return res.status(200).json({ success: true, policy: next });
});

// ===== SESSION & TRUSTED DEVICE MANAGEMENT =====
router.get('/sessions', adminAuthService.requireAdminAuth, (req, res) => {
  setAuthNoStore(res);
  const data = securityStore.listUserSessions(req.user.email, req.adminSessionId);
  return res.status(200).json({
    success: true,
    ...data
  });
});

router.delete('/sessions/:sid', adminAuthService.requireAdminAuth, (req, res) => {
  setAuthNoStore(res);
  const list = securityStore.listUserSessions(req.user.email, req.adminSessionId);
  const target = list.sessions.find((s) => s.sid === req.params.sid);
  if (!target) {
    return res.status(404).json({ success: false, message: 'Session not found.' });
  }
  securityStore.revokeSession(req.params.sid, 'user_revoked');
  if (req.adminSessionId && req.params.sid === req.adminSessionId) {
    adminAuthService.clearAdminSessionCookie(req, res);
  }
  auditAuthEvent({
    actor: req.user,
    action: 'session_revoked',
    summary: `Revoked active session for ${req.user.email}`
  });
  return res.status(200).json({ success: true });
});

router.delete('/sessions', adminAuthService.requireAdminAuth, (req, res) => {
  setAuthNoStore(res);
  const revokedCount = securityStore.revokeAllUserSessions(req.user.email, 'user_revoked_others', req.adminSessionId);
  auditAuthEvent({
    actor: req.user,
    action: 'sessions_revoked_all',
    summary: `Revoked ${revokedCount} other session(s) for ${req.user.email}`
  });
  return res.status(200).json({ success: true, revokedCount });
});

router.delete('/trusted-devices/:tid', adminAuthService.requireAdminAuth, (req, res) => {
  setAuthNoStore(res);
  const ok = securityStore.revokeTrustedDevice(req.params.tid, req.user.email);
  if (!ok) {
    return res.status(404).json({ success: false, message: 'Trusted device not found.' });
  }
  auditAuthEvent({
    actor: req.user,
    action: 'trusted_device_revoked',
    summary: `Revoked trusted 2FA device for ${req.user.email}`
  });
  return res.status(200).json({ success: true });
});

// ===== FORGOT PASSWORD & RESET PASSWORD =====
router.post('/forgot-password', async (req, res) => {
  setAuthNoStore(res);
  if (!adminAuthService.isSameOriginMutation(req)) {
    return res.status(403).json({ success: false, message: 'Invalid origin for password reset request.' });
  }

  const clientIp = adminAuthService.getClientIp(req);
  const email = String(req.body?.email || '').trim().toLowerCase();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    return res.status(400).json({ success: false, message: 'Please enter a valid email address.' });
  }

  const buckets = [
    { policy: 'forgot_ip', identifier: clientIp },
    { policy: 'forgot_account', identifier: email }
  ];
  const rlCheck = securityStore.checkRateLimit(buckets);
  if (!rlCheck.allowed) {
    return sendRateLimitError(res, rlCheck.retryAfterSeconds, 'password reset requests');
  }

  // Honest delivery availability check BEFORE account lookup so account existence is never leaked
  if (!emailService.isEmailConfigured()) {
    return res.status(503).json({
      success: false,
      code: 'EMAIL_NOT_CONFIGURED',
      message: 'Password reset emails cannot be sent right now because server email delivery is not configured.'
    });
  }

  const rlAttempt = securityStore.recordRateAttempt(buckets);
  if (rlAttempt.blocked) {
    return sendRateLimitError(res, rlAttempt.retryAfterSeconds, 'password reset requests');
  }

  const account = adminAuthService.findAccountByEmail(email);
  if (account) {
    const issued = securityStore.createResetToken({
      email: account.email,
      accountGeneration: account.passwordGeneration || '',
      requestedIp: clientIp,
      ttlMinutes: 30
    });
    const baseOrigin = adminAuthService.getTrustedSiteOrigin(req);
    const resetUrl = `${baseOrigin.replace(/\/$/, '')}/pages/admin/login?mode=reset&token=${encodeURIComponent(issued.rawToken)}`;

    const mailRes = await emailService.sendPasswordResetEmail({
      to: account.email,
      name: account.name,
      resetUrl,
      expiresMinutes: issued.expiresMinutes,
      siteOrigin: baseOrigin,
      skipFailureAlert: true
    });

    if (!mailRes.ok) {
      securityStore.consumeResetToken(issued.id);
      if (res.locals) res.locals.monitoringCaptured = true;
      res.setHeader('X-Monitoring-Captured', '1');
      const emailErrMsg = String(mailRes.error || 'Email delivery failed').slice(0, 260);
      const emailSummary = mailRes.hint ? `${emailErrMsg} — ${mailRes.hint}` : emailErrMsg;
      const provider = mailRes.provider || emailService.getEmailProvider();
      console.warn('[auth/forgot-password] Email delivery failed:', {
        requestId: req.correlationId || '',
        provider,
        host: mailRes.host || '',
        port: mailRes.port || '',
        category: mailRes.category || 'delivery',
        code: mailRes.code || '',
        responseCode: mailRes.responseCode || null,
        error: emailErrMsg
      });
      try {
        monitoringService.captureError({
          source: 'backend',
          category: 'email',
          severity: 'error',
          module: provider === 'smtp' ? 'email-smtp' : 'email-gmail-api',
          route: '/api/v1/auth/forgot-password',
          method: 'POST',
          statusCode: 502,
          requestId: req.correlationId || '',
          incidentKey: mailRes.incidentKey || (provider === 'smtp' ? `email:smtp_${mailRes.category || 'delivery'}` : `email:gmail_${mailRes.category || 'delivery'}`),
          errorType: mailRes.code || (provider === 'smtp' ? 'SmtpDeliveryError' : 'GmailApiDeliveryError'),
          message: `Password reset email delivery failed: ${emailErrMsg}`,
          context: {
            channel: provider,
            action: 'forgot_password',
            incidentKey: mailRes.incidentKey || (provider === 'smtp' ? `email:smtp_${mailRes.category || 'delivery'}` : `email:gmail_${mailRes.category || 'delivery'}`),
            host: mailRes.host || '',
            port: mailRes.port || null,
            triedPorts: Array.isArray(mailRes.triedPorts) ? mailRes.triedPorts : [],
            failureCategory: mailRes.category || 'delivery',
            errorCode: mailRes.code || '',
            responseCode: mailRes.responseCode || null,
            hint: mailRes.hint || ''
          }
        });
        monitoringService.recordServiceHint('notifications', {
          name: 'Notification Channels (Email / Telegram / WhatsApp)',
          status: mailRes.category === 'auth' ? 'down' : 'degraded',
          error: emailSummary.slice(0, 260)
        }, { suppressAlert: true });
      } catch (_) {}
      return res.status(502).json({
        success: false,
        code: mailRes.category === 'auth' ? 'EMAIL_AUTH_FAILED' : 'EMAIL_DELIVERY_FAILED',
        requestId: req.correlationId || undefined,
        message: 'Unable to deliver the reset email right now. Please try again later.'
      });
    }

    auditAuthEvent({
      actor: { email: account.email, name: account.name, role: account.role },
      action: 'password_reset_requested',
      summary: `Password reset email dispatched for ${account.email}`
    });
  }

  return res.status(200).json({
    success: true,
    message: 'If an active account exists for that email, a password reset link has been sent.'
  });
});

router.get('/reset-password/validate', (req, res) => {
  setAuthNoStore(res);
  const rawToken = String(req.query?.token || '').trim();
  const found = securityStore.findResetToken(rawToken);
  if (!found || !found.valid) {
    let reason = 'This password reset link is invalid or has expired.';
    if (found?.reason === 'revoked') {
      reason = 'This invitation link has been revoked by an administrator.';
    } else if (found?.reason === 'superseded') {
      reason = 'This link has been replaced by a newer invitation or reset email.';
    } else if (found?.reason === 'used') {
      reason = 'This password setup link has already been used.';
    }
    return res.status(400).json({ success: false, valid: false, reason: found?.reason || 'invalid', message: reason });
  }
  const account = adminAuthService.findAccountByEmail(found.record.email);
  if (!account || (found.record.accountGeneration && account.passwordGeneration && found.record.accountGeneration !== account.passwordGeneration)) {
    return res.status(400).json({
      success: false,
      valid: false,
      message: 'This password reset link is no longer valid.'
    });
  }
  return res.status(200).json({
    success: true,
    valid: true,
    purpose: found.record.purpose === 'invite' ? 'invite' : 'reset',
    emailMasked: maskEmail(account.email),
    twoFactorEnabled: securityStore.getTwoFactorSummary(account.email).enabled
  });
});

router.post('/reset-password', async (req, res) => {
  setAuthNoStore(res);
  if (!adminAuthService.isSameOriginMutation(req)) {
    return res.status(403).json({ success: false, message: 'Invalid origin for password reset.' });
  }

  const clientIp = adminAuthService.getClientIp(req);
  const buckets = [{ policy: 'reset_ip', identifier: clientIp }];
  const rlCheck = securityStore.checkRateLimit(buckets);
  if (!rlCheck.allowed) {
    return sendRateLimitError(res, rlCheck.retryAfterSeconds, 'password reset attempts');
  }

  const token = String(req.body?.token || '').trim();
  const password = String(req.body?.password || '');
  const confirmPassword = String(req.body?.confirmPassword || '');

  if (!token) {
    return res.status(400).json({ success: false, message: 'Reset token is required.' });
  }
  if (password !== confirmPassword) {
    return res.status(400).json({ success: false, message: 'Passwords do not match.' });
  }

  const strength = adminAuthService.validatePasswordStrength(password);
  if (!strength.ok) {
    return res.status(400).json({ success: false, message: strength.error });
  }

  const found = securityStore.findResetToken(token);
  if (!found || !found.valid) {
    securityStore.recordRateAttempt(buckets);
    let reason = 'This password reset link is invalid or has expired.';
    if (found?.reason === 'revoked') {
      reason = 'This invitation link has been revoked by an administrator.';
    } else if (found?.reason === 'superseded') {
      reason = 'This link has been replaced by a newer invitation or reset email.';
    } else if (found?.reason === 'used') {
      reason = 'This password setup link has already been used.';
    }
    return res.status(400).json({ success: false, reason: found?.reason || 'invalid', message: reason });
  }

  const account = adminAuthService.findAccountByEmail(found.record.email);
  if (!account || (found.record.accountGeneration && account.passwordGeneration && found.record.accountGeneration !== account.passwordGeneration)) {
    return res.status(400).json({ success: false, message: 'This password reset link is no longer valid.' });
  }

  const consumed = securityStore.consumeResetToken(found.record.id);
  if (!consumed) {
    return res.status(400).json({ success: false, message: 'This password reset link has already been used.' });
  }

  const updated = adminAuthService.updateUserPasswordByEmail(account.email, password);
  if (!updated.ok) {
    return res.status(updated.status || 400).json({ success: false, message: updated.error || 'Could not update password.' });
  }

  securityStore.revokeAllUserSessions(account.email, 'password_reset');
  securityStore.invalidateUserResetTokens(account.email);
  adminAuthService.clearAdminSessionCookie(req, res);
  adminAuthService.clearChallengeCookie(req, res);
  adminAuthService.clearTrustedDeviceCookie(req, res);

  auditAuthEvent({
    actor: account,
    action: 'password_reset',
    summary: `Password reset completed for ${account.email}; all active sessions revoked`
  });

  if (emailService.isSmtpConfigured()) {
    emailService.sendPasswordChangedEmail({
      to: account.email,
      name: account.name,
      mode: found.record.purpose === 'invite' ? 'invite' : 'reset',
      siteOrigin: adminAuthService.getTrustedSiteOrigin(req)
    }).catch(() => {});
  }

  return res.status(200).json({
    success: true,
    message: 'Password updated successfully. You can now sign in with your new password.'
  });
});

// ===== LOGOUT =====
router.post('/logout', (req, res) => {
  setAuthNoStore(res);
  const auth = adminAuthService.extractAdminFromRequest(req);
  if (auth && auth.sid) {
    securityStore.revokeSession(auth.sid, 'logout');
    auditAuthEvent({
      actor: { email: auth.user.sub, name: auth.user.name, role: auth.user.role },
      action: 'logout',
      summary: `Signed out ${auth.user.sub}`
    });
  }
  const chCtx = adminAuthService.extractChallengeFromRequest(req);
  if (chCtx && chCtx.challenge) {
    securityStore.consumeChallenge(chCtx.challenge.cid);
  }
  adminAuthService.clearAdminSessionCookie(req, res);
  adminAuthService.clearChallengeCookie(req, res);
  return res.status(200).json({ success: true });
});

router.use((err, _req, res, _next) => {
  setAuthNoStore(res);
  const status = Number(err?.status) || (err?.code === 'PERSISTENCE_WRITE_FAILED' ? 503 : 500);
  const safeMessage =
    err?.code === 'PERSISTENCE_WRITE_FAILED'
      ? 'Unable to save security state right now. Please try again.'
      : 'Authentication request could not be completed. Please try again.';
  return res.status(status).json({
    success: false,
    message: safeMessage
  });
});

module.exports = router;
