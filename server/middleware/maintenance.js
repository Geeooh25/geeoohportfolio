const adminAuthService = require('../services/adminAuthService');
const cmsStore = require('../services/cmsStoreService');
const maintenanceSchedulerService = require('../services/maintenanceSchedulerService');
const {
  normalizeMaintenanceSettings,
  getPublicMaintenanceView
} = require('../utils/maintenanceUtils');

const PREVIEW_COOKIE_NAME = 'geeooh_maint_preview';

function escapeHtml(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function safeJsonForScript(value) {
  return JSON.stringify(value)
    .replace(/</g, '\\u003c')
    .replace(/>/g, '\\u003e')
    .replace(/&/g, '\\u0026')
    .replace(/\u2028/g, '\\u2028')
    .replace(/\u2029/g, '\\u2029');
}

function safeHex(val, fallback = '#FF6B00') {
  const s = String(val || '').trim();
  return /^#[0-9a-fA-F]{6}$/.test(s) ? s.toUpperCase() : fallback;
}

function hexToRgba(hex, alpha = 0.14) {
  const clean = safeHex(hex, '#FF6B00');
  const num = parseInt(clean.slice(1), 16);
  const r = (num >> 16) & 255;
  const g = (num >> 8) & 255;
  const b = num & 255;
  return `rgba(${r}, ${g}, ${b}, ${alpha})`;
}

function sanitizeSafeSlug(val) {
  return String(val || '').toLowerCase().trim().replace(/[^a-z0-9-]+/g, '');
}

function parseCookies(req) {
  const header = req?.headers?.cookie || '';
  const out = {};
  header.split(';').forEach((part) => {
    const idx = part.indexOf('=');
    if (idx === -1) return;
    const k = part.slice(0, idx).trim();
    const v = part.slice(idx + 1).trim();
    if (k) {
      try {
        out[k] = decodeURIComponent(v);
      } catch (_) {
        out[k] = v;
      }
    }
  });
  return out;
}

function isSecureRequest(req) {
  const proto = String(req?.headers?.['x-forwarded-proto'] || req?.protocol || 'http')
    .split(',')[0]
    .trim()
    .toLowerCase();
  const sslHeader = String(req?.headers?.['x-forwarded-ssl'] || '').trim().toLowerCase();
  return proto === 'https' || sslHeader === 'on' || Boolean(req?.secure);
}

function setPreviewCookie(req, res) {
  const secure = isSecureRequest(req);
  const attrs = [
    `${PREVIEW_COOKIE_NAME}=1`,
    'Path=/',
    'HttpOnly',
    `Max-Age=${60 * 60 * 6}`,
    secure ? 'Secure; SameSite=None; Partitioned' : 'SameSite=Lax'
  ];
  adminAuthService.appendSetCookieHeader(res, attrs.join('; '));
}

function clearPreviewCookie(req, res) {
  const secure = isSecureRequest(req);
  const attrs = [
    `${PREVIEW_COOKIE_NAME}=`,
    'Path=/',
    'HttpOnly',
    'Max-Age=0',
    secure ? 'Secure; SameSite=None; Partitioned' : 'SameSite=Lax'
  ];
  adminAuthService.appendSetCookieHeader(res, attrs.join('; '));
}

function setNoStoreHeaders(res, retryAfterSeconds = null) {
  res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, proxy-revalidate');
  res.setHeader('Pragma', 'no-cache');
  res.setHeader('Expires', '0');
  res.setHeader('Surrogate-Control', 'no-store');
  if (typeof retryAfterSeconds === 'number' && Number.isFinite(retryAfterSeconds) && retryAfterSeconds > 0) {
    res.setHeader('Retry-After', String(Math.round(retryAfterSeconds)));
  }
}

function isAlwaysExemptPath(reqPath) {
  const p = String(reqPath || '/');
  if (
    p === '/admin' ||
    p.startsWith('/admin/') ||
    p.startsWith('/pages/admin') ||
    p.startsWith('/assets/') ||
    p.startsWith('/uploads/') ||
    p === '/favicon.ico' ||
    p === '/site.webmanifest' ||
    p.endsWith('.webmanifest') ||
    p === '/api/health' ||
    p === '/api/health/uptime' ||
    p === '/health' ||
    p.startsWith('/api/v1/auth') ||
    p.startsWith('/auth/') ||
    p.startsWith('/api/v1/admin') ||
    p.startsWith('/api/v1/comms') ||
    p.startsWith('/api/v1/settings') ||
    p === '/api/v1/public/settings' ||
    p === '/api/v1/public/themes' ||
    p.startsWith('/api/v1/public/brand-assets/') ||
    p.startsWith('/api/webhooks/') ||
    p.startsWith('/socket.io') ||
    p.startsWith('/@') ||
    p.startsWith('/src/') ||
    p.startsWith('/node_modules/')
  ) {
    return true;
  }
  if (p.startsWith('/api/v1/upload') && p !== '/api/v1/upload/public') {
    return true;
  }
  if (p.startsWith('/api/v1/projects') || p.startsWith('/api/v1/blogs')) {
    return true;
  }
  return false;
}

function isPublicMaintenanceBlockedPath(req) {
  const p = String(req.path || '/');
  if (isAlwaysExemptPath(p)) return false;

  if (
    p.startsWith('/api/v1/public/') ||
    p === '/api/v1/contact' ||
    p === '/api/v1/upload/public' ||
    p.startsWith('/public/') ||
    p.startsWith('/og-image/')
  ) {
    return true;
  }

  if (p.startsWith('/api/v1/messages')) {
    const auth = adminAuthService.extractAdminFromRequest(req);
    return !auth;
  }

  if (
    p === '/' ||
    p === '/index.html' ||
    p === '/projects' ||
    p === '/projects.html' ||
    p.startsWith('/projects/') ||
    p === '/project-detail.html' ||
    p === '/blog' ||
    p === '/blog.html' ||
    p.startsWith('/blog/') ||
    p === '/blog-detail.html' ||
    /\.html$/i.test(p)
  ) {
    return true;
  }

  if (req.method === 'GET' && !p.startsWith('/api/') && !/\.(css|js|mjs|map|png|jpe?g|gif|webp|svg|ico|woff2?|ttf)$/i.test(p)) {
    return true;
  }

  return false;
}

function buildMaintenancePreviewSettings(draftBody = {}) {
  const cur = cmsStore.getSettings({ isAdmin: true });
  const body = draftBody && typeof draftBody === 'object' ? draftBody : {};

  const validAccents = Array.from(
    new Set(['orange', 'blue', 'purple', 'emerald', 'rose', 'cyan', ...(cmsStore.listThemes({ includeInactive: true }) || []).map((t) => t.slug)])
  );
  const rawAccent = body.accentColor === 'green' ? 'emerald' : body.accentColor;
  const accentColor = rawAccent && validAccents.includes(rawAccent) ? rawAccent : cur.accentColor;
  const defaultTheme = body.defaultTheme && ['dark', 'light'].includes(body.defaultTheme) ? body.defaultTheme : cur.defaultTheme;

  const nextContactInfo = {
    ...cur.contactInfo,
    ...(body.contactInfo && typeof body.contactInfo === 'object' ? body.contactInfo : {})
  };

  const maintenancePatch = body.maintenance && typeof body.maintenance === 'object' ? body.maintenance : body;
  const nextMaintenance = normalizeMaintenanceSettings(maintenancePatch, cur.maintenance, {
    strict: true,
    fallbackEmail: nextContactInfo.email || cur.contactInfo?.email || ''
  });

  return {
    ...cur,
    siteName: typeof body.siteName === 'string' && body.siteName.trim() ? body.siteName.trim().slice(0, 80) : cur.siteName,
    siteTagline: typeof body.siteTagline === 'string' ? body.siteTagline.trim().slice(0, 160) : cur.siteTagline,
    logoUrl: typeof body.logoUrl === 'string' ? body.logoUrl.trim() : cur.logoUrl,
    accentColor,
    defaultTheme,
    contactInfo: nextContactInfo,
    maintenance: nextMaintenance
  };
}

function buildThemeCssRules(themes = []) {
  const chunks = [];
  themes.forEach((t) => {
    const slug = sanitizeSafeSlug(t && t.slug);
    if (!slug || !t.tokens) return;
    const p = safeHex(t.tokens.primary);
    const sec = safeHex(t.tokens.secondary, p);
    const hov = safeHex(t.tokens.hover, p);
    const soft = hexToRgba(p, 0.13);
    const border = hexToRgba(p, 0.34);
    const glow = `0 0 28px ${hexToRgba(p, 0.28)}`;
    const grad = `linear-gradient(135deg, ${p} 0%, ${sec} 100%)`;

    chunks.push(
      `html[data-accent="${slug}"] {` +
      `--accent-primary:${p};--accent-secondary:${sec};--accent-hover:${hov};` +
      `--accent-soft:${soft};--accent-border:${border};--gradient-primary:${grad};--shadow-glow:${glow};` +
      `}`
    );

    const darkBg = /^#[0-9a-fA-F]{6}$/.test(String(t.tokens.darkBg || '')) ? t.tokens.darkBg.toUpperCase() : '';
    const darkSurf = /^#[0-9a-fA-F]{6}$/.test(String(t.tokens.darkSurface || '')) ? t.tokens.darkSurface.toUpperCase() : '';
    if (darkBg || darkSurf) {
      chunks.push(
        `html[data-theme="dark"][data-accent="${slug}"] {` +
        (darkBg ? `--bg-primary:${darkBg};` : '') +
        (darkSurf ? `--bg-card:${darkSurf};--bg-secondary:${darkSurf};` : '') +
        `}`
      );
    }

    const lightBg = /^#[0-9a-fA-F]{6}$/.test(String(t.tokens.lightBg || '')) ? t.tokens.lightBg.toUpperCase() : '';
    const lightSurf = /^#[0-9a-fA-F]{6}$/.test(String(t.tokens.lightSurface || '')) ? t.tokens.lightSurface.toUpperCase() : '';
    if (lightBg || lightSurf) {
      chunks.push(
        `html[data-theme="light"][data-accent="${slug}"] {` +
        (lightBg ? `--bg-primary:${lightBg};` : '') +
        (lightSurf ? `--bg-card:${lightSurf};--bg-secondary:${lightSurf};` : '') +
        `}`
      );
    }
  });
  return chunks.join('\n    ');
}

function renderDefaultOrbitalSvg(siteName) {
  return `<svg class="maint-orbital-svg" viewBox="0 0 360 280" fill="none" role="img" aria-label="${escapeHtml(siteName)} architectural system mark">
    <defs>
      <radialGradient id="maintOrbGlow" cx="50%" cy="50%" r="50%">
        <stop offset="0%" stop-color="var(--accent-primary)" stop-opacity="0.22" />
        <stop offset="65%" stop-color="var(--accent-primary)" stop-opacity="0.04" />
        <stop offset="100%" stop-color="var(--accent-primary)" stop-opacity="0" />
      </radialGradient>
    </defs>
    <circle cx="180" cy="140" r="118" fill="url(#maintOrbGlow)" />
    <circle cx="180" cy="140" r="112" stroke="var(--border-color-strong)" stroke-width="1" stroke-dasharray="3 6" />
    <circle cx="180" cy="140" r="82" stroke="var(--accent-border)" stroke-width="1.15" />
    <ellipse cx="180" cy="140" rx="124" ry="44" transform="rotate(-22 180 140)" stroke="var(--accent-primary)" stroke-opacity="0.55" stroke-width="1.25" />
    <line x1="36" y1="140" x2="324" y2="140" stroke="var(--border-color)" stroke-width="1" />
    <line x1="180" y1="16" x2="180" y2="264" stroke="var(--border-color)" stroke-width="1" />
    <circle cx="282" cy="99" r="4" fill="var(--accent-primary)" />
    <circle cx="88" cy="186" r="3" fill="var(--text-tertiary)" />
    <g transform="translate(140 100) scale(0.8)" fill="var(--text-primary)">
      <path d="M 70.85 21.89 C 68.10 23.60 65.10 25.50 61.75 28.45 C 54.40 24.10 42.20 24.40 34.40 31.10 C 25.15 39.89 25.43 49.03 28.47 56.51 L 20.16 62.05 C 17.12 58.45 16.01 51.25 16.01 47.92 C 16.01 31.30 30.96 15.52 51.04 15.52 C 57.83 15.52 65.17 18.01 70.85 21.89 Z"/>
      <path d="M 34.57 62.60 C 39.55 68.14 48.41 68.97 55.48 68.97 C 52.29 72.43 49.80 76.59 46.75 79.91 C 37.47 79.22 30.69 74.79 24.04 68.42 L 32.90 62.60 Z"/>
      <path d="M 15.45 54.02 C 11.30 59.28 8.81 65.09 9.08 66.76 C 9.92 67.86 12.41 68.70 20.72 63.71 C 31.80 57.06 40.94 49.58 50.63 42.66 L 87.74 42.66 L 71.40 68.28 C 66.97 75.07 56.17 79.22 45.37 84.48 L 72.51 50.14 L 49.80 50.14 C 44.54 50.97 30.96 60.94 16.29 68.42 C 9.36 71.74 6.04 72.30 5.21 70.63 C 4.10 68.14 7.42 62.05 15.45 54.02 Z"/>
      <path fill="var(--accent-primary)" d="M 76.66 20.23 C 87.47 17.73 95.77 16.07 94.94 21.61 C 95.22 24.66 89.96 31.86 76.66 39.61 L 66.42 39.61 C 83.31 30.89 90.79 23.55 89.68 20.78 C 89.13 19.12 84.97 19.12 76.66 20.23 Z"/>
    </g>
  </svg>`;
}

function renderMaintenanceHtml(settings = {}, options = {}) {
  const { previewMode = false, siteOrigin = '' } = options || {};
  const cleanBaseOrigin = (() => {
    const raw = String(siteOrigin || '').trim().replace(/\/+$/, '');
    if (!raw) return '';
    try {
      const u = new URL(raw);
      return (u.protocol === 'http:' || u.protocol === 'https:') ? u.origin : '';
    } catch (_) {
      return '';
    }
  })();
  const maint = getPublicMaintenanceView(settings);
  const siteName = escapeHtml(settings.siteName || 'GEEOOH');
  const tagline = escapeHtml(settings.siteTagline || 'Full-Stack Developer & Real-Time Systems Architect');

  const themes = cmsStore.listThemes({ includeInactive: false }) || [];
  const activeTheme = cmsStore.getThemeByIdOrSlug(settings.accentColor || 'orange');
  const defaultAccent = sanitizeSafeSlug(activeTheme?.slug || settings.accentColor || 'orange') || 'orange';
  const defaultThemeMode = settings.defaultTheme === 'light' ? 'light' : 'dark';

  const validAccents = Array.from(
    new Set(['orange', 'blue', 'purple', 'emerald', 'rose', 'cyan', ...themes.map((t) => sanitizeSafeSlug(t.slug))])
  ).filter(Boolean);

  const primaryHex = safeHex(activeTheme?.tokens?.primary, '#FF6B00');
  const secondaryHex = safeHex(activeTheme?.tokens?.secondary, '#FF8C42');
  const hoverHex = safeHex(activeTheme?.tokens?.hover, '#E05E00');
  const dynamicThemeCss = buildThemeCssRules(
    activeTheme && !themes.some((t) => t.slug === activeTheme.slug) ? [...themes, activeTheme] : themes
  );

  const safeLogoUrl = (() => {
    const u = String(settings.logoUrl || '').trim();
    if (!u) return '';
    if ((u.startsWith('/uploads/') || u.startsWith('/assets/') || /^https?:\/\//i.test(u)) && !u.includes('..')) {
      return u;
    }
    return '';
  })();

  const hasCustomIllustration = Boolean(maint.illustrationUrl);
  const hasContactEmail = Boolean(maint.contactEmail);
  const hasContactLink = Boolean(maint.contactLink);

  const returnSectionHtml = maint.showReturnEstimate
    ? `<section class="maint-estimate" aria-label="Estimated maintenance schedule" data-return-ms="${maint.returnAtMs ?? ''}" data-return-tz="${escapeHtml(maint.returnTimezone)}" data-show-countdown="${maint.showCountdown ? '1' : '0'}">
        <div class="maint-estimate-head">
          <span class="maint-estimate-label">Estimated Return</span>
          <span class="maint-estimate-tz">${escapeHtml(maint.tzShort || maint.returnTimezone)}</span>
        </div>
        <div class="maint-estimate-value">${escapeHtml(maint.formattedFull)}</div>
        <div class="maint-estimate-local is-hidden" id="maintLocalTime"></div>
        ${
          maint.showCountdown
            ? `<div class="maint-countdown-wrap" id="maintCountdownWrap">
                ${
                  maint.isExpired
                    ? `<p class="maint-estimate-expired" id="maintExpiredMsg">Maintenance is taking slightly longer than initially estimated. We'll be back online shortly.</p>`
                    : `<div class="maint-countdown" id="maintCountdownGrid" role="timer" aria-live="off">
                        <div class="maint-cd-cell"><span class="maint-cd-num" id="cdDays">00</span><span class="maint-cd-unit">Days</span></div>
                        <div class="maint-cd-cell"><span class="maint-cd-num" id="cdHours">00</span><span class="maint-cd-unit">Hrs</span></div>
                        <div class="maint-cd-cell"><span class="maint-cd-num" id="cdMins">00</span><span class="maint-cd-unit">Min</span></div>
                        <div class="maint-cd-cell"><span class="maint-cd-num" id="cdSecs">00</span><span class="maint-cd-unit">Sec</span></div>
                      </div>
                      <p class="maint-estimate-expired is-hidden" id="maintExpiredMsg">Maintenance is taking slightly longer than initially estimated. We'll be back online shortly.</p>`
                }
              </div>`
            : maint.isExpired
              ? `<p class="maint-estimate-expired">Maintenance is taking slightly longer than initially estimated. We'll be back online shortly.</p>`
              : ''
        }
      </section>`
    : '';

  const visualColumnHtml = hasCustomIllustration
    ? `<aside class="maint-visual has-illustration" aria-label="${escapeHtml(maint.illustrationAlt)}">
        <div class="maint-illustration-frame">
          <img src="${escapeHtml(maint.illustrationUrl)}" alt="${escapeHtml(maint.illustrationAlt)}" width="480" height="360" loading="eager" decoding="async" id="maintIllustrationImg" />
          <div class="maint-illustration-fallback is-hidden" id="maintIllustrationFallback">
            ${renderDefaultOrbitalSvg(settings.siteName || 'GEEOOH')}
          </div>
        </div>
      </aside>`
    : `<aside class="maint-visual is-orbital" aria-hidden="true">
        ${renderDefaultOrbitalSvg(settings.siteName || 'GEEOOH')}
      </aside>`;

  const clientConfig = {
    previewMode: Boolean(previewMode),
    defaultThemeMode,
    defaultAccent,
    validAccents,
    returnAtMs: maint.showReturnEstimate ? maint.returnAtMs : null,
    returnTimezone: maint.returnTimezone,
    hasTime: Boolean(maint.returnAtMs),
    showCountdown: Boolean(maint.showCountdown),
    autoDisableAtReturn: Boolean(maint.autoDisableAtReturn)
  };

  return `<!DOCTYPE html>
<html lang="en" data-theme="${escapeHtml(defaultThemeMode)}" data-accent="${escapeHtml(defaultAccent)}">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0, viewport-fit=cover" />
  <meta name="robots" content="noindex, nofollow" />
  ${previewMode && cleanBaseOrigin ? `<base href="${escapeHtml(cleanBaseOrigin)}/" />` : ''}
  <title>${escapeHtml(maint.statusLabel)} · ${siteName}</title>
  <link rel="icon" type="image/svg+xml" href="/assets/images/geeooh-symbol.svg" />
  <link rel="icon" type="image/png" sizes="32x32" href="/assets/images/favicon-32x32.png" />
  <link rel="apple-touch-icon" sizes="180x180" href="/assets/images/apple-touch-icon.png" />
  <link rel="preconnect" href="https://fonts.googleapis.com" />
  <link rel="preconnect" href="https://fonts.gstatic.com" crossorigin />
  <link href="https://fonts.googleapis.com/css2?family=Inter:wght@400;500;600;700&family=JetBrains+Mono:wght@400;500;600&family=Sora:wght@600;700&family=Space+Grotesk:wght@500;600;700&display=swap" rel="stylesheet" />
  ${previewMode ? '' : `<script>
    (function () {
      var cfg = ${safeJsonForScript(clientConfig)};
      var root = document.documentElement;
      try {
        var srvTheme = localStorage.getItem('portfolio_server_theme');
        var userThemeSet = localStorage.getItem('portfolio_theme_user_set') === '1';
        var localTheme = localStorage.getItem('portfolio_theme') || localStorage.getItem('geeooh_theme');
        var chosenTheme = (userThemeSet || !srvTheme) ? (localTheme || cfg.defaultThemeMode) : cfg.defaultThemeMode;
        if (srvTheme && srvTheme !== cfg.defaultThemeMode && !userThemeSet) chosenTheme = cfg.defaultThemeMode;
        if (chosenTheme !== 'light' && chosenTheme !== 'dark') chosenTheme = cfg.defaultThemeMode;

        var srvAccent = localStorage.getItem('portfolio_server_accent');
        var userAccentSet = localStorage.getItem('portfolio_accent_user_set') === '1';
        var localAccent = localStorage.getItem('portfolio_accent') || localStorage.getItem('geeooh_accent');
        if (localAccent === 'green') localAccent = 'emerald';
        var chosenAccent = (userAccentSet || !srvAccent) ? (localAccent || cfg.defaultAccent) : cfg.defaultAccent;
        if (srvAccent && srvAccent !== cfg.defaultAccent && !userAccentSet) chosenAccent = cfg.defaultAccent;
        if (cfg.validAccents.indexOf(chosenAccent) === -1) chosenAccent = cfg.defaultAccent;

        root.setAttribute('data-theme', chosenTheme);
        root.setAttribute('data-accent', chosenAccent);
      } catch (_) {
        root.setAttribute('data-theme', cfg.defaultThemeMode);
        root.setAttribute('data-accent', cfg.defaultAccent);
      }
    })();
  </script>`}
  <style>
    :root {
      --bg-primary: #0B0F19;
      --bg-secondary: #111827;
      --bg-card: #111827;
      --bg-subtle: rgba(255, 255, 255, 0.03);
      --text-primary: #F9FAFB;
      --text-secondary: #9CA3AF;
      --text-tertiary: #6B7280;
      --border-color: rgba(255, 255, 255, 0.09);
      --border-color-strong: rgba(255, 255, 255, 0.16);
      --grid-line: rgba(255, 255, 255, 0.035);
      --surface-shadow: 0 24px 60px rgba(0, 0, 0, 0.42);
      --accent-primary: ${primaryHex};
      --accent-secondary: ${secondaryHex};
      --accent-hover: ${hoverHex};
      --accent-soft: ${hexToRgba(primaryHex, 0.13)};
      --accent-border: ${hexToRgba(primaryHex, 0.34)};
      --gradient-primary: linear-gradient(135deg, ${primaryHex} 0%, ${secondaryHex} 100%);
      --shadow-glow: 0 0 28px ${hexToRgba(primaryHex, 0.28)};
      --font-brand: "Sora", "Space Grotesk", -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif;
      --font-display: "Space Grotesk", -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif;
      --font-sans: "Inter", -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
      --font-mono: "JetBrains Mono", ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
    }

    html[data-theme="light"] {
      --bg-primary: #F8FAFC;
      --bg-secondary: #FFFFFF;
      --bg-card: #FFFFFF;
      --bg-subtle: rgba(15, 23, 42, 0.028);
      --text-primary: #0F172A;
      --text-secondary: #334155;
      --text-tertiary: #64748B;
      --border-color: rgba(15, 23, 42, 0.09);
      --border-color-strong: rgba(15, 23, 42, 0.18);
      --grid-line: rgba(15, 23, 42, 0.045);
      --surface-shadow: 0 20px 50px rgba(15, 23, 42, 0.08);
    }

    html[data-theme="dark"] {
      --bg-primary: #0B0F19;
      --bg-secondary: #111827;
      --bg-card: #111827;
      --bg-subtle: rgba(255, 255, 255, 0.03);
      --text-primary: #F9FAFB;
      --text-secondary: #9CA3AF;
      --text-tertiary: #6B7280;
      --border-color: rgba(255, 255, 255, 0.09);
      --border-color-strong: rgba(255, 255, 255, 0.16);
      --grid-line: rgba(255, 255, 255, 0.035);
      --surface-shadow: 0 24px 60px rgba(0, 0, 0, 0.42);
    }

    ${dynamicThemeCss}

    *, *::before, *::after {
      box-sizing: border-box;
    }

    html, body {
      margin: 0;
      padding: 0;
      width: 100%;
      max-width: 100%;
      overflow-x: hidden;
      background-color: var(--bg-primary);
      color: var(--text-primary);
      font-family: var(--font-sans);
      -webkit-font-smoothing: antialiased;
      text-rendering: optimizeLegibility;
    }

    body {
      min-height: 100svh;
      display: flex;
      flex-direction: column;
      align-items: center;
      justify-content: center;
      padding: clamp(12px, 3vw, 32px);
      background-image:
        linear-gradient(to right, var(--grid-line) 1px, transparent 1px),
        linear-gradient(to bottom, var(--grid-line) 1px, transparent 1px);
      background-size: 44px 44px;
    }

    .maint-shell {
      width: 100%;
      max-width: 920px;
      min-width: 0;
      background: var(--bg-card);
      border: 1px solid var(--border-color);
      border-top: 2px solid var(--accent-primary);
      border-radius: 16px;
      box-shadow: var(--surface-shadow);
      padding: clamp(18px, 3.6vw, 44px);
    }

    .maint-layout {
      display: grid;
      grid-template-columns: minmax(0, 1.35fr) minmax(0, 0.95fr);
      gap: clamp(20px, 3.5vw, 42px);
      align-items: center;
    }

    .maint-content {
      min-width: 0;
    }

    /* 1. Brand Identity */
    .maint-brand {
      display: inline-flex;
      align-items: center;
      gap: 10px;
      margin-bottom: clamp(18px, 3vw, 26px);
      min-width: 0;
      color: var(--text-primary);
    }

    .maint-symbol {
      width: 34px;
      height: 34px;
      flex-shrink: 0;
      display: inline-block;
      color: inherit;
      background-color: currentColor;
      -webkit-mask: url('/assets/images/geeooh-symbol.svg') center / contain no-repeat;
      mask: url('/assets/images/geeooh-symbol.svg') center / contain no-repeat;
    }

    .maint-logo-img {
      width: 34px;
      height: 34px;
      border-radius: 8px;
      object-fit: cover;
      flex-shrink: 0;
      display: block;
    }

    .maint-brand-name {
      font-family: var(--font-brand);
      font-weight: 700;
      font-size: 1.2rem;
      letter-spacing: 0.1em;
      text-transform: uppercase;
      color: inherit;
      line-height: 1;
      display: inline-flex;
      align-items: center;
      overflow-wrap: break-word;
    }

    /* 2. Maintenance Status Eyebrow */
    .maint-status {
      display: flex;
      align-items: center;
      gap: 8px;
      font-family: var(--font-mono);
      font-size: 0.74rem;
      font-weight: 600;
      letter-spacing: 0.09em;
      text-transform: uppercase;
      color: var(--accent-primary);
      margin-bottom: 12px;
      flex-wrap: wrap;
    }

    .maint-status-dot {
      width: 7px;
      height: 7px;
      border-radius: 50%;
      background: var(--accent-primary);
      flex-shrink: 0;
    }

    /* 3. Headline */
    h1 {
      margin: 0 0 14px;
      font-family: var(--font-display);
      font-size: clamp(1.5rem, 4vw, 2.45rem);
      font-weight: 700;
      line-height: 1.14;
      letter-spacing: -0.025em;
      color: var(--text-primary);
      text-wrap: balance;
      overflow-wrap: break-word;
    }

    /* 4. Primary & Supporting Messages */
    .maint-lead {
      margin: 0 0 14px;
      color: var(--text-secondary);
      font-size: clamp(0.94rem, 1.8vw, 1.04rem);
      line-height: 1.65;
      max-width: 56ch;
      overflow-wrap: break-word;
    }

    .maint-supporting {
      margin: 0 0 12px;
      color: var(--text-secondary);
      font-size: 0.9rem;
      line-height: 1.6;
      max-width: 56ch;
      overflow-wrap: break-word;
    }

    .maint-small-note {
      margin: 0 0 14px;
      color: var(--text-tertiary);
      font-size: 0.82rem;
      line-height: 1.5;
      overflow-wrap: break-word;
    }

    /* 5. Optional Estimated Return Block */
    .maint-estimate {
      margin-top: 20px;
      padding: 14px 16px;
      background: var(--bg-subtle);
      border: 1px solid var(--border-color);
      border-left: 3px solid var(--accent-primary);
      border-radius: 10px;
      min-width: 0;
    }

    .maint-estimate-head {
      display: flex;
      align-items: baseline;
      justify-content: space-between;
      gap: 8px;
      flex-wrap: wrap;
      margin-bottom: 6px;
    }

    .maint-estimate-label {
      font-family: var(--font-mono);
      font-size: 0.72rem;
      font-weight: 600;
      letter-spacing: 0.08em;
      text-transform: uppercase;
      color: var(--text-tertiary);
    }

    .maint-estimate-tz {
      font-family: var(--font-mono);
      font-size: 0.72rem;
      color: var(--accent-primary);
      overflow-wrap: anywhere;
    }

    .maint-estimate-value {
      font-family: var(--font-display);
      font-size: clamp(0.98rem, 2.2vw, 1.12rem);
      font-weight: 600;
      color: var(--text-primary);
      line-height: 1.4;
      font-variant-numeric: tabular-nums;
      overflow-wrap: break-word;
    }

    .maint-estimate-local {
      margin-top: 4px;
      font-family: var(--font-mono);
      font-size: 0.76rem;
      color: var(--text-tertiary);
      font-variant-numeric: tabular-nums;
      overflow-wrap: break-word;
    }

    .maint-countdown-wrap {
      margin-top: 12px;
      padding-top: 12px;
      border-top: 1px solid var(--border-color);
    }

    .maint-countdown {
      display: grid;
      grid-template-columns: repeat(4, minmax(0, 1fr));
      gap: 8px;
      max-width: 340px;
    }

    .maint-cd-cell {
      padding: 8px 6px;
      border: 1px solid var(--border-color);
      border-radius: 8px;
      background: var(--bg-secondary);
      text-align: center;
      min-width: 0;
    }

    .maint-cd-num {
      display: block;
      font-family: var(--font-mono);
      font-size: clamp(1rem, 3vw, 1.22rem);
      font-weight: 600;
      line-height: 1.2;
      color: var(--text-primary);
      font-variant-numeric: tabular-nums;
    }

    .maint-cd-unit {
      display: block;
      margin-top: 2px;
      font-family: var(--font-mono);
      font-size: 0.65rem;
      letter-spacing: 0.08em;
      text-transform: uppercase;
      color: var(--text-tertiary);
    }

    .maint-estimate-expired {
      margin: 0;
      font-size: 0.84rem;
      line-height: 1.5;
      color: var(--text-secondary);
    }

    /* Visual Column */
    .maint-visual {
      display: flex;
      align-items: center;
      justify-content: center;
      min-width: 0;
    }

    .maint-orbital-svg {
      width: 100%;
      max-width: 320px;
      height: auto;
      display: block;
    }

    .maint-illustration-frame {
      width: 100%;
      aspect-ratio: 4 / 3;
      border-radius: 12px;
      border: 1px solid var(--border-color);
      background: var(--bg-subtle);
      overflow: hidden;
      display: flex;
      align-items: center;
      justify-content: center;
    }

    .maint-illustration-frame img {
      width: 100%;
      height: 100%;
      object-fit: cover;
      display: block;
    }

    .maint-illustration-fallback {
      width: 100%;
      height: 100%;
      display: flex;
      align-items: center;
      justify-content: center;
      padding: 16px;
    }

    /* 6. Secondary Footer Strip */
    .maint-footer {
      margin-top: clamp(22px, 3.5vw, 32px);
      padding-top: 18px;
      border-top: 1px solid var(--border-color);
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      justify-content: space-between;
      gap: 12px 20px;
      min-width: 0;
    }

    .maint-contacts {
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      gap: 8px 18px;
      min-width: 0;
      font-size: 0.86rem;
      color: var(--text-secondary);
    }

    .maint-contact-item {
      display: inline-flex;
      align-items: center;
      gap: 6px;
      min-height: 36px;
      color: var(--text-secondary);
      text-decoration: none;
      overflow-wrap: anywhere;
      transition: color 0.16s ease;
    }

    .maint-contact-item strong {
      color: var(--accent-primary);
      font-weight: 600;
    }

    .maint-contact-item:hover strong,
    .maint-contact-item:focus-visible strong {
      text-decoration: underline;
    }

    .maint-team-link {
      display: inline-flex;
      align-items: center;
      justify-content: center;
      gap: 6px;
      min-height: 40px;
      padding: 8px 14px;
      border-radius: 8px;
      border: 1px solid var(--border-color-strong);
      background: transparent;
      color: var(--text-primary);
      font-family: var(--font-sans);
      font-size: 0.84rem;
      font-weight: 600;
      text-decoration: none;
      white-space: nowrap;
      transition: border-color 0.16s ease, color 0.16s ease, background-color 0.16s ease;
    }

    .maint-team-link:hover {
      border-color: var(--accent-primary);
      color: var(--accent-primary);
      background: var(--accent-soft);
    }

    a:focus-visible {
      outline: 2px solid var(--accent-primary);
      outline-offset: 2px;
    }

    .is-hidden {
      display: none !important;
    }

    @media (max-width: 860px) {
      .maint-layout {
        grid-template-columns: minmax(0, 1fr);
        gap: 20px;
      }

      .maint-visual.is-orbital {
        display: none;
      }

      .maint-illustration-frame {
        aspect-ratio: 16 / 9;
        max-height: 220px;
      }
    }

    @media (max-width: 480px) {
      body {
        padding: 12px;
      }

      .maint-shell {
        border-radius: 14px;
        padding: 18px 16px;
      }

      .maint-footer {
        flex-direction: column;
        align-items: stretch;
        gap: 10px;
      }

      .maint-contacts {
        flex-direction: column;
        align-items: flex-start;
        gap: 4px;
      }

      .maint-contact-item,
      .maint-team-link {
        min-height: 44px;
      }

      .maint-team-link {
        width: 100%;
      }
    }

    @media (max-width: 340px) {
      body {
        padding: 8px;
      }

      .maint-shell {
        padding: 16px 14px;
      }

      .maint-countdown {
        gap: 6px;
      }

      .maint-cd-cell {
        padding: 6px 4px;
      }
    }

    @media (prefers-reduced-motion: reduce) {
      *, *::before, *::after {
        transition: none !important;
        animation: none !important;
      }
    }
  </style>
</head>
<body>
  <main class="maint-shell" role="main">
    <div class="maint-layout">
      <div class="maint-content">
        <header class="maint-brand">
          ${
            safeLogoUrl
              ? `<img src="${escapeHtml(safeLogoUrl)}" alt="${siteName} logo" width="34" height="34" class="maint-logo-img" id="maintLogoImg" /><span class="maint-symbol is-hidden" id="maintLogoFallback" aria-hidden="true"></span>`
              : `<span class="maint-symbol" aria-hidden="true"></span>`
          }
          <span class="maint-brand-name">${siteName}</span>
        </header>

        <div class="maint-status">
          <span class="maint-status-dot" aria-hidden="true"></span>
          <span>HTTP 503 · ${escapeHtml(maint.statusLabel)}</span>
        </div>

        <h1>${escapeHtml(maint.heading)}</h1>

        <p class="maint-lead">${escapeHtml(maint.message)}</p>
        ${maint.supportingText ? `<p class="maint-supporting">${escapeHtml(maint.supportingText)}</p>` : ''}
        ${maint.smallNote ? `<p class="maint-small-note">${escapeHtml(maint.smallNote)}</p>` : ''}

        ${returnSectionHtml}
      </div>

      ${visualColumnHtml}
    </div>

    <footer class="maint-footer">
      <div class="maint-contacts">
        ${
          hasContactEmail
            ? `<a class="maint-contact-item" href="mailto:${escapeHtml(maint.contactEmail)}"><span>Contact:</span> <strong>${escapeHtml(maint.contactEmail)}</strong></a>`
            : ''
        }
        ${
          hasContactLink
            ? `<a class="maint-contact-item" href="${escapeHtml(maint.contactLink)}"${/^https?:\/\//i.test(maint.contactLink) ? ' target="_blank" rel="noopener noreferrer"' : ''}><strong>${escapeHtml(maint.contactLinkLabel)}</strong></a>`
            : ''
        }
      </div>
      <a class="maint-team-link" href="/pages/admin/login.html">${escapeHtml(maint.teamSignInLabel)}</a>
    </footer>
  </main>

  <script>
    (function () {
      var cfg = ${safeJsonForScript(clientConfig)};

      var logoImg = document.getElementById('maintLogoImg');
      var logoFallback = document.getElementById('maintLogoFallback');
      if (logoImg) {
        logoImg.addEventListener('error', function () {
          logoImg.classList.add('is-hidden');
          if (logoFallback) logoFallback.classList.remove('is-hidden');
        });
      }

      var illImg = document.getElementById('maintIllustrationImg');
      var illFallback = document.getElementById('maintIllustrationFallback');
      if (illImg) {
        illImg.addEventListener('error', function () {
          illImg.classList.add('is-hidden');
          if (illFallback) illFallback.classList.remove('is-hidden');
        });
      }

      if (cfg.returnAtMs && Number.isFinite(cfg.returnAtMs)) {
        var localEl = document.getElementById('maintLocalTime');
        try {
          var visitorTz = Intl.DateTimeFormat().resolvedOptions().timeZone;
          if (localEl && visitorTz && visitorTz !== cfg.returnTimezone) {
            var dt = new Date(cfg.returnAtMs);
            var localFmt = new Intl.DateTimeFormat(undefined, {
              weekday: 'short',
              month: 'short',
              day: 'numeric',
              hour: 'numeric',
              minute: '2-digit',
              timeZoneName: 'short'
            }).format(dt);
            localEl.textContent = 'Your local time: ' + localFmt;
            localEl.classList.remove('is-hidden');
          }
        } catch (_) {}
      }

      if (cfg.showCountdown && cfg.returnAtMs && Number.isFinite(cfg.returnAtMs)) {
        var dEl = document.getElementById('cdDays');
        var hEl = document.getElementById('cdHours');
        var mEl = document.getElementById('cdMins');
        var sEl = document.getElementById('cdSecs');
        var gridEl = document.getElementById('maintCountdownGrid');
        var expEl = document.getElementById('maintExpiredMsg');

        var pad = function (n) { return String(Math.max(0, Math.floor(n))).padStart(2, '0'); };
        var autoCheckStarted = false;
        var checkReopened = function (attempt) {
          if (cfg.previewMode || !cfg.autoDisableAtReturn || typeof fetch !== 'function') return;
          fetch('/api/v1/public/settings', { cache: 'no-store' })
            .then(function (r) { return r.ok ? r.json() : null; })
            .then(function (data) {
              if (data && data.success && data.settings && data.settings.maintenance && data.settings.maintenance.enabled === false) {
                window.location.reload();
              } else if (attempt < 2) {
                setTimeout(function () { checkReopened(attempt + 1); }, 2500);
              }
            })
            .catch(function () {});
        };
        var timer = null;
        var tick = function () {
          var diff = cfg.returnAtMs - Date.now();
          if (diff <= 0) {
            if (dEl) dEl.textContent = '00';
            if (hEl) hEl.textContent = '00';
            if (mEl) mEl.textContent = '00';
            if (sEl) sEl.textContent = '00';
            if (gridEl) gridEl.classList.add('is-hidden');
            if (expEl) expEl.classList.remove('is-hidden');
            if (timer) clearInterval(timer);
            if (!autoCheckStarted && !cfg.previewMode && cfg.autoDisableAtReturn) {
              autoCheckStarted = true;
              setTimeout(function () { checkReopened(0); }, 350);
            }
            return;
          }
          var totalSec = Math.floor(diff / 1000);
          var days = Math.floor(totalSec / 86400);
          var hours = Math.floor((totalSec % 86400) / 3600);
          var mins = Math.floor((totalSec % 3600) / 60);
          var secs = totalSec % 60;
          if (dEl) dEl.textContent = pad(days);
          if (hEl) hEl.textContent = pad(hours);
          if (mEl) mEl.textContent = pad(mins);
          if (sEl) sEl.textContent = pad(secs);
        };
        if (gridEl) {
          tick();
          timer = setInterval(tick, 1000);
        }
      }
    })();
  </script>
</body>
</html>`;
}

function maintenanceMiddleware(req, res, next) {
  maintenanceSchedulerService.evaluateAndApplyMaintenanceExpiry({ source: 'middleware' });
  const settings = cmsStore.getSettings({ isAdmin: true });
  const maintView = getPublicMaintenanceView(settings);
  const isMaintEnabled = Boolean(maintView.enabled);
  const cookies = parseCookies(req);
  const hasPreviewCookie = cookies[PREVIEW_COOKIE_NAME] === '1';

  if (req.query && req.query.preview === '0') {
    if (hasPreviewCookie) {
      clearPreviewCookie(req, res);
    }
  }

  if (!isMaintEnabled) {
    if (hasPreviewCookie) {
      clearPreviewCookie(req, res);
    }
    return next();
  }

  if (!isPublicMaintenanceBlockedPath(req)) {
    return next();
  }

  const auth = adminAuthService.extractAdminFromRequest(req);
  const wantsPreview = req.query?.preview === '1' || (hasPreviewCookie && req.query?.preview !== '0');

  if (auth && wantsPreview) {
    if (req.query?.preview === '1' && !hasPreviewCookie) {
      setPreviewCookie(req, res);
    }
    setNoStoreHeaders(res, null);
    res.setHeader('X-Maintenance-Preview', 'active');
    return next();
  }

  setNoStoreHeaders(res, maintView.retryAfterSeconds);

  const isApi =
    String(req.path || '').startsWith('/api/') ||
    String(req.path || '').startsWith('/public/') ||
    String(req.headers.accept || '').includes('application/json');

  if (isApi && !String(req.path || '').startsWith('/og-image/')) {
    return res.status(503).json({
      success: false,
      maintenance: true,
      status: 503,
      message: maintView.message,
      ...(maintView.showReturnEstimate && maintView.returnAtIso
        ? { estimatedReturnAt: maintView.returnAtIso, timezone: maintView.returnTimezone }
        : {})
    });
  }

  if (String(req.path || '').startsWith('/og-image/')) {
    return res.status(503).type('text/plain').send('Portfolio undergoing scheduled maintenance.');
  }

  return res.status(503).type('text/html; charset=utf-8').send(renderMaintenanceHtml(settings));
}

module.exports = {
  PREVIEW_COOKIE_NAME,
  setNoStoreHeaders,
  maintenanceMiddleware,
  renderMaintenanceHtml,
  buildMaintenancePreviewSettings
};
