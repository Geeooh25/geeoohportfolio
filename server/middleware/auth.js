const adminAuthService = require('../services/adminAuthService');
const {
  requireAdminAuth,
  extractAdminFromRequest
} = adminAuthService;

function requireRole(...allowedRoles) {
  if (typeof adminAuthService.requireRole === 'function') {
    return adminAuthService.requireRole(...allowedRoles);
  }
  const allowed = new Set(allowedRoles.length ? allowedRoles : ['admin']);
  return (req, res, next) => {
    requireAdminAuth(req, res, () => {
      const user = req.user || req.adminUser || {};
      const role = user.role || 'admin';
      if (!allowed.has(role)) {
        return res.status(403).json({
          success: false,
          message: `Insufficient permissions. Requires role: ${Array.from(allowed).join(' or ')}.`
        });
      }
      if (!req.user) {
        req.user = {
          _id: user.sub,
          id: user.sub,
          email: user.sub,
          name: user.name || 'Ganiyu Usman',
          role
        };
      }
      return next();
    });
  };
}

/**
 * Protect route: verifies signed admin session cookie/Bearer token (or optional legacy JWT User when available).
 */
async function protect(req, res, next) {
  const auth = extractAdminFromRequest(req);
  if (auth) {
    return requireAdminAuth(req, res, next);
  }

  // Optional compatibility fallback for legacy Mongoose User JWTs when User model & jsonwebtoken exist
  try {
    const authHeader = String(req.headers?.authorization || '');
    if (authHeader.startsWith('Bearer ') && process.env.JWT_SECRET) {
      const jwt = require('jsonwebtoken');
      const User = require('../models/User');
      const token = authHeader.slice(7).trim();
      const decoded = jwt.verify(token, process.env.JWT_SECRET);
      if (decoded?.id) {
        const user = await User.findById(decoded.id).select('-password');
        if (user) {
          req.user = user;
          return next();
        }
      }
    }
  } catch (_) {}

  return requireAdminAuth(req, res, next);
}

/**
 * Role-based authorization middleware factory: e.g. authorize('admin', 'editor')
 */
function authorize(...roles) {
  return (req, res, next) => {
    const user = req.user || req.adminUser;
    if (!user) {
      return res.status(401).json({
        success: false,
        message: 'Not authorized to access this route'
      });
    }
    const userRole = user.role || 'admin';
    if (roles.length && !roles.includes(userRole)) {
      return res.status(403).json({
        success: false,
        message: `User role '${userRole}' is not authorized to access this route`
      });
    }
    return next();
  };
}

/**
 * Attach authenticated user if present without rejecting anonymous visitors.
 */
function optionalAuth(req, _res, next) {
  const auth = extractAdminFromRequest(req);
  if (auth) {
    req.adminUser = auth.user;
    req.user = {
      _id: auth.user.uid || auth.user.sub,
      id: auth.user.uid || auth.user.sub,
      userId: auth.user.uid || auth.user.sub,
      email: auth.user.sub,
      name: auth.user.name || 'Ganiyu Usman',
      role: auth.user.role || 'viewer',
      isOwner: Boolean(auth.isOwner),
      permissions: auth.permissions
    };
  }
  return next();
}

module.exports = {
  protect,
  authorize,
  optionalAuth,
  requireRole
};
