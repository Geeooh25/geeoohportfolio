const express = require('express');
const router = express.Router();
const {
  needsFirstRunBootstrap,
  bootstrapFirstAdmin,
  verifyAdminCredentials,
  signSessionToken,
  extractAdminFromRequest,
  isSameOriginMutation,
  setAdminSessionCookie,
  clearAdminSessionCookie
} = require('../services/adminAuthService');

router.get('/me', (req, res) => {
  const auth = extractAdminFromRequest(req);
  if (!auth) {
    return res.status(200).json({
      success: true,
      authenticated: false,
      needsBootstrap: needsFirstRunBootstrap(),
      user: null
    });
  }
  return res.status(200).json({
    success: true,
    authenticated: true,
    needsBootstrap: false,
    user: {
      email: auth.user.sub,
      name: auth.user.name || 'Ganiyu Usman',
      role: auth.user.role || 'admin'
    }
  });
});

router.post('/bootstrap', (req, res) => {
  if (!isSameOriginMutation(req)) {
    return res.status(403).json({ success: false, message: 'Invalid origin for admin setup request.' });
  }
  const { email, password, name, rememberMe } = req.body || {};
  const result = bootstrapFirstAdmin({ email, password, name });
  if (!result.ok) {
    return res.status(result.status || 400).json({ success: false, message: result.error });
  }
  const hasPref = typeof rememberMe === 'boolean';
  const ttlSeconds = hasPref ? (rememberMe ? 60 * 60 * 24 * 30 : 60 * 60 * 12) : 60 * 60 * 24 * 7;
  const token = signSessionToken(result.user, ttlSeconds);
  setAdminSessionCookie(req, res, token, {
    persistent: hasPref ? rememberMe : true,
    maxAgeSeconds: ttlSeconds
  });
  return res.status(201).json({
    success: true,
    user: result.user
  });
});

router.post('/login', (req, res) => {
  if (!isSameOriginMutation(req)) {
    return res.status(403).json({ success: false, message: 'Invalid origin for login request.' });
  }
  const { email, password, rememberMe } = req.body || {};
  const result = verifyAdminCredentials(email, password);
  if (!result.ok) {
    return res.status(result.needsBootstrap ? 409 : 401).json({
      success: false,
      needsBootstrap: Boolean(result.needsBootstrap),
      message: result.error
    });
  }
  const hasPref = typeof rememberMe === 'boolean';
  const ttlSeconds = hasPref ? (rememberMe ? 60 * 60 * 24 * 30 : 60 * 60 * 12) : 60 * 60 * 24 * 7;
  const token = signSessionToken(result.user, ttlSeconds);
  setAdminSessionCookie(req, res, token, {
    persistent: hasPref ? rememberMe : true,
    maxAgeSeconds: ttlSeconds
  });
  return res.status(200).json({
    success: true,
    user: result.user,
    rememberMe: hasPref ? rememberMe : true
  });
});

router.post('/logout', (req, res) => {
  clearAdminSessionCookie(req, res);
  return res.status(200).json({ success: true });
});

module.exports = router;
