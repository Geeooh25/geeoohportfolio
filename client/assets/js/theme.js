// ===== THEME & ACCENT SYSTEM + DYNAMIC THEME REGISTRY + COMMAND PALETTE =====
(function(window) {
  'use strict';

  var BUILTIN_ACCENTS = ['orange', 'blue', 'purple', 'emerald', 'green', 'rose', 'cyan'];
  var CACHE_KEY = 'portfolio_themes_cache_v1';
  var SNAPSHOT_KEY = 'portfolio_active_theme_snapshot_v1';
  var dynamicThemes = [];

  function safeHex(val) {
    var s = String(val || '').trim();
    return /^#[0-9a-fA-F]{6}$/.test(s) ? s.toUpperCase() : '';
  }

  function safeSlug(val) {
    return String(val || '').toLowerCase().trim().replace(/[^a-z0-9-]+/g, '');
  }

  function hexToRgba(hex, alpha) {
    var clean = safeHex(hex);
    if (!clean) return '';
    var num = parseInt(clean.slice(1), 16);
    var r = (num >> 16) & 255;
    var g = (num >> 8) & 255;
    var b = num & 255;
    return 'rgba(' + r + ', ' + g + ', ' + b + ', ' + alpha + ')';
  }

  function getCachedThemes() {
    var list = [];
    try {
      var raw = localStorage.getItem(CACHE_KEY);
      if (raw) {
        var parsed = JSON.parse(raw);
        if (Array.isArray(parsed)) list = parsed;
      }
    } catch (_) {}
    try {
      var snapRaw = localStorage.getItem(SNAPSHOT_KEY);
      if (snapRaw) {
        var snap = JSON.parse(snapRaw);
        if (snap && snap.slug && snap.tokens) {
          var sSlug = safeSlug(snap.slug);
          var hasSnap = list.some(function(item) { return item && safeSlug(item.slug) === sSlug; });
          if (!hasSnap) list.push(snap);
        }
      }
    } catch (_) {}
    return list;
  }

  function setCachedThemes(list) {
    try {
      localStorage.setItem(CACHE_KEY, JSON.stringify(Array.isArray(list) ? list : []));
    } catch (_) {}
  }

  function saveActiveThemeSnapshot(slug, list) {
    var clean = safeSlug(slug);
    var source = Array.isArray(list) && list.length ? list : dynamicThemes;
    var matched = (source || []).find(function(t) { return t && safeSlug(t.slug) === clean; });
    try {
      if (matched && matched.tokens) {
        localStorage.setItem(SNAPSHOT_KEY, JSON.stringify({
          slug: clean,
          name: matched.name || clean,
          tokens: matched.tokens
        }));
      } else if (BUILTIN_ACCENTS.includes(clean)) {
        localStorage.removeItem(SNAPSHOT_KEY);
      }
    } catch (_) {}
  }

  dynamicThemes = getCachedThemes();

  function getValidAccentSlugs() {
    var set = new Set(BUILTIN_ACCENTS);
    dynamicThemes.forEach(function(t) {
      if (t && t.slug) set.add(safeSlug(t.slug));
    });
    return Array.from(set).filter(Boolean);
  }

  function injectDynamicThemeCss(themes) {
    var styleId = 'geeoohDynamicThemeCss';
    var styleEl = document.getElementById(styleId);
    if (!document.head && !document.documentElement) return;

    var cssChunks = [];
    (themes || []).forEach(function(t) {
      var slug = safeSlug(t && t.slug);
      if (!slug || !t.tokens) return;
      var p = safeHex(t.tokens.primary);
      var sec = safeHex(t.tokens.secondary) || p;
      var hov = safeHex(t.tokens.hover) || p;
      if (!p) return;

      var soft = hexToRgba(p, 0.14);
      var border = hexToRgba(p, 0.34);
      var glow = '0 0 25px ' + hexToRgba(p, 0.32);
      var grad = 'linear-gradient(135deg, ' + p + ' 0%, ' + sec + ' 100%)';

      cssChunks.push(
        'html[data-accent="' + slug + '"], body.accent-' + slug + ' {' +
        '  --accent-primary: ' + p + ';' +
        '  --accent-secondary: ' + sec + ';' +
        '  --accent-hover: ' + hov + ';' +
        '  --accent-soft: ' + soft + ';' +
        '  --accent-border: ' + border + ';' +
        '  --gradient-primary: ' + grad + ';' +
        '  --shadow-glow: ' + glow + ';' +
        '  --admin-accent: ' + p + ';' +
        '  --admin-accent-hover: ' + hov + ';' +
        '  --admin-accent-light: ' + sec + ';' +
        '  --admin-accent-soft: ' + soft + ';' +
        '  --admin-accent-glow: ' + hexToRgba(p, 0.32) + ';' +
        '  --chat-accent: ' + p + ';' +
        '  --chat-accent-gradient: ' + grad + ';' +
        '}'
      );

      var darkBg = safeHex(t.tokens.darkBg);
      var darkSurf = safeHex(t.tokens.darkSurface);
      if (darkBg || darkSurf) {
        cssChunks.push(
          'html[data-theme="dark"][data-accent="' + slug + '"], body.dark-theme.accent-' + slug + ' {' +
          (darkBg ? '  --bg-primary: ' + darkBg + '; --admin-bg: ' + darkBg + ';' : '') +
          (darkSurf ? '  --bg-secondary: ' + darkSurf + '; --bg-card: ' + darkSurf + '; --admin-card: ' + darkSurf + '; --admin-surface: ' + darkSurf + ';' : '') +
          '}'
        );
      }

      var lightBg = safeHex(t.tokens.lightBg);
      var lightSurf = safeHex(t.tokens.lightSurface);
      if (lightBg || lightSurf) {
        cssChunks.push(
          'html[data-theme="light"][data-accent="' + slug + '"], body.light-theme.accent-' + slug + ' {' +
          (lightBg ? '  --bg-primary: ' + lightBg + '; --admin-bg: ' + lightBg + ';' : '') +
          (lightSurf ? '  --bg-secondary: ' + lightSurf + '; --bg-card: ' + lightSurf + '; --admin-card: ' + lightSurf + '; --admin-surface: ' + lightSurf + ';' : '') +
          '}'
        );
      }
    });

    if (!styleEl) {
      styleEl = document.createElement('style');
      styleEl.id = styleId;
      (document.head || document.documentElement).appendChild(styleEl);
    }
    styleEl.textContent = cssChunks.join('\n');
  }

  function renderPaletteSwatches(themes) {
    if (!Array.isArray(themes) || !themes.length) return;
    var activeThemes = themes.filter(function(t) { return t && (t.isActive !== false || t.isDefault); });
    if (!activeThemes.length) return;

    var currentAccent = document.documentElement.getAttribute('data-accent') || 'orange';
    document.querySelectorAll('#accentPaletteBar, [data-accent-bar]').forEach(function(bar) {
      bar.innerHTML = '';
      activeThemes.forEach(function(t) {
        var slug = safeSlug(t.slug);
        if (!slug) return;
        var primary = safeHex(t.tokens && t.tokens.primary) || '#FF6B00';
        var btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'accent-swatch swatch-' + slug + (slug === currentAccent ? ' active' : '');
        btn.setAttribute('data-accent', slug);
        btn.setAttribute('title', t.name || slug);
        btn.setAttribute('aria-label', t.name || slug);
        btn.setAttribute('aria-checked', String(slug === currentAccent));
        btn.style.background = primary;
        bar.appendChild(btn);
      });
    });
  }

  var themeSwitchTimer = null;

  function hasExplicitStoredTheme() {
    try {
      var s = localStorage.getItem('portfolio_theme') ||
              localStorage.getItem('geeooh_theme') ||
              localStorage.getItem('admin_theme');
      return s === 'dark' || s === 'light';
    } catch (_) {
      return false;
    }
  }

  function hasExplicitStoredAccent() {
    try {
      var s = localStorage.getItem('portfolio_accent') ||
              localStorage.getItem('geeooh_accent') ||
              localStorage.getItem('admin_accent');
      return Boolean(s && getValidAccentSlugs().includes(safeSlug(s)));
    } catch (_) {
      return false;
    }
  }

  function readStoredTheme() {
    try {
      var stored = localStorage.getItem('portfolio_theme') ||
                   localStorage.getItem('geeooh_theme') ||
                   localStorage.getItem('admin_theme');
      if (stored === 'dark' || stored === 'light') return stored;
    } catch (_) {}
    try {
      var srv = localStorage.getItem('portfolio_server_theme');
      if (srv === 'dark' || srv === 'light') return srv;
    } catch (_) {}
    return 'dark';
  }

  function readStoredAccent() {
    var stored = '';
    try {
      stored = localStorage.getItem('portfolio_accent') ||
               localStorage.getItem('geeooh_accent') ||
               localStorage.getItem('admin_accent') ||
               localStorage.getItem('portfolio_server_accent') ||
               'orange';
    } catch (_) {
      stored = 'orange';
    }
    var clean = safeSlug(stored) || 'orange';
    if (clean === 'green') return 'emerald';
    var valid = getValidAccentSlugs();
    if (valid.includes(clean)) return clean;
    // If registry cache hasn't hydrated yet, preserve valid-looking custom slug instead of flashing orange
    return (!dynamicThemes.length && clean) ? clean : 'orange';
  }

  // Inject cached custom CSS early to prevent accent flash
  injectDynamicThemeCss(dynamicThemes);

  var savedTheme = readStoredTheme();
  var savedAccent = readStoredAccent();

  function syncThemeToggleAria(normalizedTheme) {
    var isDark = normalizedTheme === 'dark';
    document.querySelectorAll('#themeToggle, #themeToggleDesk, #themeToggleMobile, .theme-toggle, .theme-toggle-admin').forEach(function(btn) {
      btn.setAttribute('aria-pressed', String(isDark));
      btn.setAttribute('aria-label', isDark ? 'Switch to light mode' : 'Switch to dark mode');
    });
  }

  function applyTheme(theme, animate, _clickX, _clickY, isUserAction) {
    var normalizedTheme = theme === 'light' ? 'light' : 'dark';
    var isDark = normalizedTheme === 'dark';
    var reducedMotion = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;

    if (animate && !reducedMotion && document.documentElement) {
      if (themeSwitchTimer) {
        clearTimeout(themeSwitchTimer);
        themeSwitchTimer = null;
      }
      document.documentElement.classList.add('theme-switching');
      themeSwitchTimer = setTimeout(function() {
        document.documentElement.classList.remove('theme-switching');
        themeSwitchTimer = null;
      }, 280);
    }

    document.documentElement.setAttribute('data-theme', normalizedTheme);
    document.documentElement.style.colorScheme = normalizedTheme;
    document.documentElement.classList.remove('dark-theme', 'light-theme');
    document.documentElement.classList.add(isDark ? 'dark-theme' : 'light-theme');

    if (document.body) {
      document.body.classList.remove('dark-theme', 'light-theme');
      document.body.classList.add(isDark ? 'dark-theme' : 'light-theme');
      document.body.classList.add('theme-ready');
    }

    try {
      localStorage.setItem('portfolio_theme', normalizedTheme);
      localStorage.setItem('geeooh_theme', normalizedTheme);
      localStorage.setItem('admin_theme', normalizedTheme);
      if (isUserAction) {
        localStorage.setItem('portfolio_theme_user_set', '1');
      }
    } catch (_) {}

    syncThemeToggleAria(normalizedTheme);
    window.dispatchEvent(new CustomEvent('theme-change', { detail: { theme: normalizedTheme } }));
  }

  function applyAccent(accent, isUserAction) {
    if (!dynamicThemes.length) {
      dynamicThemes = getCachedThemes();
      if (dynamicThemes.length) injectDynamicThemeCss(dynamicThemes);
    }
    var valid = getValidAccentSlugs();
    var clean = safeSlug(accent);
    if (!clean) clean = 'orange';
    if (!valid.includes(clean) && dynamicThemes.length) clean = 'orange';
    var normalized = clean === 'green' ? 'emerald' : clean;
    if (!valid.includes(normalized)) valid.push(normalized);

    document.documentElement.setAttribute('data-accent', normalized);
    valid.forEach(function(a) {
      document.documentElement.classList.remove('accent-' + a);
    });
    document.documentElement.classList.add('accent-' + normalized);

    if (document.body) {
      valid.forEach(function(a) {
        document.body.classList.remove('accent-' + a);
      });
      document.body.classList.add('accent-' + normalized);
      document.body.classList.add('theme-ready');
    }

    try {
      localStorage.setItem('portfolio_accent', normalized);
      localStorage.setItem('geeooh_accent', normalized);
      localStorage.setItem('admin_accent', normalized);
      if (isUserAction) {
        localStorage.setItem('portfolio_accent_user_set', '1');
      }
    } catch (_) {}
    saveActiveThemeSnapshot(normalized, dynamicThemes);

    var swatches = document.querySelectorAll('.accent-swatch');
    swatches.forEach(function(s) {
      var swatchAccent = s.getAttribute('data-accent');
      if (swatchAccent === normalized || (normalized === 'emerald' && swatchAccent === 'green')) {
        s.classList.add('active');
        s.setAttribute('aria-checked', 'true');
      } else {
        s.classList.remove('active');
        s.setAttribute('aria-checked', 'false');
      }
    });

    window.dispatchEvent(new CustomEvent('accent-change', { detail: { accent: normalized } }));
  }

  function applyThemeRegistry(themes, defaultAccent, defaultThemeMode) {
    if (Array.isArray(themes) && themes.length) {
      dynamicThemes = themes;
      setCachedThemes(themes);
      injectDynamicThemeCss(themes);
      renderPaletteSwatches(themes);
    }
    var valid = getValidAccentSlugs();
    var serverAccent = defaultAccent ? safeSlug(defaultAccent) : '';
    var lastServerAccent = localStorage.getItem('portfolio_server_accent');
    var userOverrode = localStorage.getItem('portfolio_accent_user_set') === '1';

    if (serverAccent && valid.includes(serverAccent)) {
      var serverAccentChanged = Boolean(lastServerAccent && lastServerAccent !== serverAccent);
      if ((!userOverrode && !hasExplicitStoredAccent()) || serverAccentChanged) {
        if (readStoredAccent() !== serverAccent) {
          applyAccent(serverAccent, false);
        } else {
          saveActiveThemeSnapshot(serverAccent, dynamicThemes);
        }
        if (serverAccentChanged) {
          localStorage.removeItem('portfolio_accent_user_set');
        }
      } else {
        saveActiveThemeSnapshot(readStoredAccent(), dynamicThemes);
      }
      localStorage.setItem('portfolio_server_accent', serverAccent);
    } else {
      saveActiveThemeSnapshot(readStoredAccent(), dynamicThemes);
    }

    if (defaultThemeMode === 'dark' || defaultThemeMode === 'light') {
      var lastServerTheme = localStorage.getItem('portfolio_server_theme');
      var userOverrodeTheme = localStorage.getItem('portfolio_theme_user_set') === '1';
      var serverThemeChanged = Boolean(lastServerTheme && lastServerTheme !== defaultThemeMode);
      if ((!userOverrodeTheme && !hasExplicitStoredTheme()) || serverThemeChanged) {
        if (readStoredTheme() !== defaultThemeMode) {
          applyTheme(defaultThemeMode, false, null, null, false);
        }
        if (serverThemeChanged) {
          localStorage.removeItem('portfolio_theme_user_set');
        }
      }
      localStorage.setItem('portfolio_server_theme', defaultThemeMode);
    }
  }

  function isSafePublicUrl(url) {
    var s = String(url || '').trim();
    return Boolean(s && (/^\/(?!\/)/.test(s) || /^https?:\/\//i.test(s)));
  }

  function applyPublicChrome(settings) {
    if (!settings || (document.body && (document.body.classList.contains('admin-body') || document.body.getAttribute('data-page') === 'login'))) return;
    if (settings.siteName) {
      document.querySelectorAll('.logo-text, .footer-brand h3, .id-space-brand').forEach(function(el) {
        el.textContent = settings.siteName;
      });
    }
    if (settings.siteTagline) {
      document.querySelectorAll('.footer-brand p').forEach(function(el) {
        el.textContent = settings.siteTagline;
      });
    }
    if (settings.footerSection) {
      if (settings.footerSection.tagline) {
        document.querySelectorAll('.footer-tagline').forEach(function(el) {
          el.textContent = settings.footerSection.tagline;
        });
      }
      if (settings.footerSection.copyrightText) {
        document.querySelectorAll('.footer-bottom p:first-child').forEach(function(el) {
          el.textContent = settings.footerSection.copyrightText;
        });
      }
    }
    var customLogo = String(settings.logoUrl || '').trim();
    document.querySelectorAll('.logo-icon-link, .logo-link').forEach(function(link) {
      var svgMark = link.querySelector('.logo-mark');
      var imgEl = link.querySelector('.logo-custom-img');
      if (isSafePublicUrl(customLogo)) {
        if (!imgEl) {
          imgEl = document.createElement('img');
          imgEl.className = 'logo-custom-img';
          imgEl.style.cssText = 'width:38px;height:38px;border-radius:10px;object-fit:cover;display:block;';
          link.appendChild(imgEl);
        }
        imgEl.src = customLogo;
        imgEl.alt = (settings.siteName || 'GEEOOH') + ' logo';
        if (svgMark) svgMark.style.display = 'none';
      } else {
        if (imgEl) imgEl.remove();
        if (svgMark) svgMark.style.display = '';
      }
    });
    var fav = String(settings.faviconUrl || '').trim();
    if (isSafePublicUrl(fav)) {
      document.querySelectorAll('link[rel="icon"]').forEach(function(iconLink) {
        iconLink.removeAttribute('type');
        iconLink.removeAttribute('sizes');
        iconLink.setAttribute('href', fav);
      });
    }
    var socials = settings.socialLinks || settings.contactInfo || {};
    if (socials.github) {
      document.querySelectorAll('a[href*="github.com"], a[data-social="github"]').forEach(function(a) {
        if (!a.href.includes('tab=repositories') && !a.closest('#projectGallery')) a.href = socials.github;
      });
    }
    if (socials.linkedin) {
      document.querySelectorAll('a[href*="linkedin.com"], a[data-social="linkedin"]').forEach(function(a) { a.href = socials.linkedin; });
    }
    if (socials.twitter) {
      document.querySelectorAll('a[href*="twitter.com"], a[href*="x.com"], a[data-social="x"]').forEach(function(a) { a.href = socials.twitter; });
    }
    if (window.GeeoohSocial && typeof window.GeeoohSocial.hydrate === 'function') {
      window.GeeoohSocial.hydrate(document);
    }
    var maintEnabled = Boolean((settings.maintenance && settings.maintenance.enabled) || settings.maintenanceMode);
    var maintMsg = (settings.maintenance && settings.maintenance.message) || settings.maintenanceMessage || 'Maintenance mode is active for public visitors.';
    var existingBanner = document.getElementById('maintenanceBanner');
    if (maintEnabled && document.body) {
      var banner = existingBanner || document.createElement('div');
      banner.id = 'maintenanceBanner';
      banner.style.cssText = 'background:var(--accent-soft);border-bottom:1px solid var(--accent-border);color:var(--text-primary);padding:8px 16px;font-size:0.85rem;font-weight:600;position:relative;z-index:120;display:flex;align-items:center;justify-content:center;gap:12px;flex-wrap:wrap;';
      banner.textContent = '';
      var msgSpan = document.createElement('span');
      msgSpan.textContent = 'Preview Mode (503 active publicly): ' + maintMsg;
      var exitLink = document.createElement('a');
      exitLink.href = '?preview=0';
      exitLink.textContent = 'Exit Preview';
      exitLink.style.cssText = 'color:var(--accent-primary);text-decoration:underline;font-weight:700;';
      banner.appendChild(msgSpan);
      banner.appendChild(exitLink);
      if (!existingBanner) document.body.prepend(banner);
    } else if (existingBanner) {
      existingBanner.remove();
    }
  }

  function syncGlobalAccent() {
    var apiBase = (window.API_CONFIG && window.API_CONFIG.BASE_URL)
      ? window.API_CONFIG.BASE_URL.replace(/\/$/, '')
      : ((window.location.port === '5500') ? 'http://localhost:5000/api/v1' : '/api/v1');

    var themesPromise = (window.api && typeof window.api.getPublicThemes === 'function')
      ? window.api.getPublicThemes().catch(function() { return null; })
      : fetch(apiBase + '/public/themes').then(function(res) { return res.ok ? res.json() : null; }).catch(function() { return null; });

    themesPromise
      .then(function(data) {
        if (data && data.success && Array.isArray(data.themes)) {
          applyThemeRegistry(data.themes, data.defaultAccent, data.defaultThemeMode);
        }
        if (window.api && typeof window.api.getSettings === 'function') {
          return window.api.getSettings().catch(function() { return null; });
        }
        return fetch(apiBase + '/public/settings').then(function(r) { return r.ok ? r.json() : null; }).catch(function() { return null; });
      })
      .then(function(settingsData) {
        if (!settingsData || !settingsData.success || !settingsData.settings) return;
        applyThemeRegistry(dynamicThemes, settingsData.settings.accentColor, settingsData.settings.defaultTheme);
        applyPublicChrome(settingsData.settings);
      })
      .catch(function() {});
  }

  // Apply immediately upon script execution
  if (document.documentElement) {
    document.documentElement.setAttribute('data-theme', savedTheme);
    document.documentElement.setAttribute('data-accent', savedAccent);
    document.documentElement.classList.remove('dark-theme', 'light-theme');
    document.documentElement.classList.add(savedTheme === 'dark' ? 'dark-theme' : 'light-theme');
    getValidAccentSlugs().forEach(function(a) {
      document.documentElement.classList.remove('accent-' + a);
    });
    document.documentElement.classList.add('accent-' + savedAccent);
  }
  if (document.body) {
    applyTheme(savedTheme, false);
    applyAccent(savedAccent, false);
  } else {
    document.addEventListener('DOMContentLoaded', function() {
      applyTheme(savedTheme, false);
      applyAccent(savedAccent, false);
      if (dynamicThemes.length) renderPaletteSwatches(dynamicThemes);
    });
  }
  syncGlobalAccent();

  window.addEventListener('storage', function(e) {
    if (!e || !e.key) return;
    if ((e.key === 'geeooh_theme' || e.key === 'admin_theme' || e.key === 'portfolio_theme') && e.newValue) {
      applyTheme(e.newValue, false);
    } else if ((e.key === 'geeooh_accent' || e.key === 'admin_accent' || e.key === 'portfolio_accent') && e.newValue) {
      applyAccent(e.newValue, false);
    } else if (e.key === CACHE_KEY && e.newValue) {
      dynamicThemes = getCachedThemes();
      injectDynamicThemeCss(dynamicThemes);
      renderPaletteSwatches(dynamicThemes);
    }
  });

  window.setTheme = function(theme, animate, clickX, clickY, isUser) {
    applyTheme(theme, animate, clickX, clickY, isUser === true);
  };
  window.setAccent = function(accent, isUser) { applyAccent(accent, isUser !== false); };
  window.geeoohApplyPublicChrome = applyPublicChrome;
  window.applyCustomThemeRegistry = function(themes, defaultAccent, defaultMode) {
    applyThemeRegistry(themes, defaultAccent, defaultMode);
  };
  window.geeoohThemeRegistry = {
    getThemes: function() { return dynamicThemes.slice(); },
    refresh: syncGlobalAccent,
    injectCss: injectDynamicThemeCss,
    renderSwatches: renderPaletteSwatches
  };

  // 4. Command Palette & Event Bindings
  function onThemeReady() {
    applyTheme(readStoredTheme(), false);
    applyAccent(readStoredAccent(), false);
    if (dynamicThemes.length) renderPaletteSwatches(dynamicThemes);

    document.querySelectorAll('#themeToggle, #themeToggleDesk, #themeToggleMobile, .theme-toggle, .theme-toggle-admin').forEach(function(btn) {
      if (btn.dataset.themeBound === 'true') return;
      btn.dataset.themeBound = 'true';
      btn.addEventListener('click', function() {
        var current = document.documentElement.getAttribute('data-theme') || (document.body.classList.contains('dark-theme') ? 'dark' : 'light');
        var next = current === 'dark' ? 'light' : 'dark';
        var rect = btn.getBoundingClientRect();
        applyTheme(next, true, rect.left + rect.width / 2, rect.top + rect.height / 2, true);
      });
    });

    document.querySelectorAll('#accentPaletteBar, [data-accent-bar]').forEach(function(bar) {
      if (bar.dataset.accentBound === 'true') return;
      bar.dataset.accentBound = 'true';
      bar.addEventListener('click', function(e) {
        var swatch = e.target.closest('.accent-swatch');
        if (swatch) {
          var targetAccent = swatch.getAttribute('data-accent');
          if (targetAccent) applyAccent(targetAccent, true);
        }
      });
    });

    var cmdBtn = document.getElementById('cmdBtn');
    var cmdPalette = document.getElementById('commandPalette');
    var cmdInput = document.getElementById('commandInput');
    var cmdResults = document.getElementById('commandResults');

    var isHome = window.location.pathname === '/' || window.location.pathname.endsWith('/index.html');
    function goHomeAnchor(hash) {
      if (isHome) {
        location.hash = hash;
      } else {
        if (typeof window.geeoohMarkInternalNav === 'function') {
          window.geeoohMarkInternalNav('/' + hash);
        }
        window.location.href = '/' + (hash === '#home' ? '' : hash);
      }
    }

    function buildCommands() {
      var list = [
        { id: 'theme-dark', name: 'Switch to Dark Mode', desc: 'Deep high-contrast dark aesthetic', icon: '🌙', action: function() { applyTheme('dark', true, null, null, true); } },
        { id: 'theme-light', name: 'Switch to Light Mode', desc: 'Clean, crisp high-contrast light aesthetic', icon: '☀️', action: function() { applyTheme('light', true, null, null, true); } }
      ];

      if (dynamicThemes.length) {
        dynamicThemes.filter(function(t) { return t && (t.isActive !== false || t.isDefault); }).forEach(function(t) {
          list.push({
            id: 'accent-' + t.slug,
            name: 'Accent: ' + (t.name || t.slug),
            desc: ((t.tokens && t.tokens.primary) || '') + (t.description ? ' — ' + t.description : ''),
            icon: '🎨',
            action: function() { applyAccent(t.slug, true); }
          });
        });
      } else {
        list.push(
          { id: 'accent-orange', name: 'Accent: Brand Orange', desc: '#FF6B00 — Signature Geeooh color', icon: '🟠', action: function() { applyAccent('orange', true); } },
          { id: 'accent-blue', name: 'Accent: Sapphire Blue', desc: '#3B82F6 — Tech & clarity', icon: '🔵', action: function() { applyAccent('blue', true); } },
          { id: 'accent-purple', name: 'Accent: Royal Purple', desc: '#8B5CF6 — Creative & luxury', icon: '🟣', action: function() { applyAccent('purple', true); } },
          { id: 'accent-emerald', name: 'Accent: Emerald Green', desc: '#10B981 — Vibrant & fresh', icon: '🟢', action: function() { applyAccent('emerald', true); } },
          { id: 'accent-rose', name: 'Accent: Vivid Rose', desc: '#F43F5E — Bold & cinematic', icon: '🌹', action: function() { applyAccent('rose', true); } },
          { id: 'accent-cyan', name: 'Accent: Electric Cyan', desc: '#06B6D4 — Futuristic neon', icon: '🌊', action: function() { applyAccent('cyan', true); } }
        );
      }

      var tmSection = document.getElementById('testimonials');
      var hasVisibleTestimonials = (!tmSection && window.__geeoohHasTestimonials !== false) || (tmSection && !tmSection.hidden);
      var navList = [
        { id: 'nav-home', name: 'Go to Home', desc: 'Hero section & The Unknown ring', icon: '🏠', action: function() { goHomeAnchor('#home'); } },
        { id: 'nav-projects', name: 'Browse All Projects', desc: 'Full interactive projects catalog', icon: '💼', action: function() { window.location.href = '/projects.html'; } },
        { id: 'nav-blog', name: 'Read Engineering Blog', desc: 'Articles, notes, likes & discussions', icon: '📝', action: function() { window.location.href = '/blog.html'; } },
        { id: 'nav-skills', name: 'Go to Skills', desc: 'Tech stack & interactive skill cloud', icon: '⚡', action: function() { goHomeAnchor('#skills'); } },
        { id: 'nav-exp', name: 'Go to Experience', desc: 'Timeline & measurable impact', icon: '🏆', action: function() { goHomeAnchor('#experience'); } }
      ];
      if (hasVisibleTestimonials) {
        navList.push({ id: 'nav-testimonials', name: 'Go to Testimonials', desc: 'Client reviews & recommendations', icon: '💬', action: function() { goHomeAnchor('#testimonials'); } });
      }
      navList.push(
        { id: 'nav-contact', name: 'Go to Contact', desc: 'Get in touch & direct inquiry', icon: '✉️', action: function() { goHomeAnchor('#contact'); } },
        { id: 'nav-newsletter', name: 'Stay in the Loop', desc: 'Subscribe to blog & project updates', icon: '📬', action: function() { goHomeAnchor('#newsletter'); } },
        { id: 'replay-powerup', name: 'Replay Intro', desc: 'Re-experience the GEEOOH entrance sequence', icon: '⚡', action: function() {
          if (window.GeeoohPowerUp && typeof window.GeeoohPowerUp.replay === 'function') {
            window.GeeoohPowerUp.replay();
          } else {
            if (typeof window.geeoohClearInternalNav === 'function') {
              window.geeoohClearInternalNav();
            }
            window.location.href = '/?replayboot=1';
          }
        }},
        { id: 'open-chat', name: 'Open Live Chat', desc: 'Ask AI or message Ganiyu live', icon: '💬', action: function() {
          var chatToggle = document.getElementById('chatToggle');
          if (chatToggle) chatToggle.click();
        }}
      );
      return list.concat(navList);
    }

    var activeCmdIndex = 0;
    var filteredCommands = buildCommands();

    function renderCommandResults(list) {
      if (!cmdResults) return;
      if (!list.length) {
        cmdResults.innerHTML = '<div class="command-empty">No matching commands found.</div>';
        return;
      }

      cmdResults.innerHTML = '';
      list.forEach(function(cmd, idx) {
        var row = document.createElement('div');
        row.className = 'command-item' + (idx === activeCmdIndex ? ' active' : '');
        row.setAttribute('data-idx', String(idx));

        var ic = document.createElement('div');
        ic.className = 'command-icon';
        ic.textContent = cmd.icon;

        var info = document.createElement('div');
        info.className = 'command-info';

        var nm = document.createElement('span');
        nm.className = 'command-name';
        nm.textContent = cmd.name;

        var ds = document.createElement('span');
        ds.className = 'command-desc';
        ds.textContent = cmd.desc;

        info.appendChild(nm);
        info.appendChild(ds);
        row.appendChild(ic);
        row.appendChild(info);
        cmdResults.appendChild(row);
      });
    }

    function openCommandPalette() {
      if (!cmdPalette) return;
      cmdPalette.classList.add('open');
      if (cmdInput) {
        cmdInput.value = '';
        cmdInput.focus();
      }
      activeCmdIndex = 0;
      filteredCommands = buildCommands();
      renderCommandResults(filteredCommands);
    }

    function closeCommandPalette() {
      if (!cmdPalette) return;
      cmdPalette.classList.remove('open');
    }

    if (cmdBtn) {
      cmdBtn.addEventListener('click', function(e) {
        e.preventDefault();
        openCommandPalette();
      });
    }

    window.addEventListener('keydown', function(e) {
      if ((e.ctrlKey || e.metaKey) && (e.key === 'k' || e.key === 'K')) {
        e.preventDefault();
        if (cmdPalette && cmdPalette.classList.contains('open')) {
          closeCommandPalette();
        } else {
          openCommandPalette();
        }
      } else if (e.key === 'Escape' && cmdPalette && cmdPalette.classList.contains('open')) {
        closeCommandPalette();
      }
    });

    if (cmdPalette) {
      var overlay = cmdPalette.querySelector('.command-palette-overlay');
      if (overlay) {
        overlay.addEventListener('click', closeCommandPalette);
      }
    }

    if (cmdInput) {
      cmdInput.addEventListener('input', function() {
        var all = buildCommands();
        var q = cmdInput.value.toLowerCase().trim();
        if (!q) {
          filteredCommands = all;
        } else {
          filteredCommands = all.filter(function(c) {
            return c.name.toLowerCase().includes(q) || c.desc.toLowerCase().includes(q);
          });
        }
        activeCmdIndex = 0;
        renderCommandResults(filteredCommands);
      });

      cmdInput.addEventListener('keydown', function(e) {
        if (e.key === 'ArrowDown') {
          e.preventDefault();
          if (filteredCommands.length > 0) {
            activeCmdIndex = (activeCmdIndex + 1) % filteredCommands.length;
            renderCommandResults(filteredCommands);
            ensureCmdVisible();
          }
        } else if (e.key === 'ArrowUp') {
          e.preventDefault();
          if (filteredCommands.length > 0) {
            activeCmdIndex = (activeCmdIndex - 1 + filteredCommands.length) % filteredCommands.length;
            renderCommandResults(filteredCommands);
            ensureCmdVisible();
          }
        } else if (e.key === 'Enter') {
          e.preventDefault();
          if (filteredCommands[activeCmdIndex]) {
            var enterAction = filteredCommands[activeCmdIndex].action;
            closeCommandPalette();
            enterAction();
          }
        }
      });
    }

    function ensureCmdVisible() {
      if (!cmdResults) return;
      var activeEl = cmdResults.querySelector('.command-item.active');
      if (activeEl) {
        activeEl.scrollIntoView({ block: 'nearest' });
      }
    }

    if (cmdResults) {
      cmdResults.addEventListener('click', function(e) {
        var item = e.target.closest('.command-item');
        if (item) {
          var idx = parseInt(item.getAttribute('data-idx'), 10);
          if (filteredCommands[idx]) {
            var clickAction = filteredCommands[idx].action;
            closeCommandPalette();
            clickAction();
          }
        }
      });
    }
  }

  if (document.readyState !== 'loading') onThemeReady();
  else document.addEventListener('DOMContentLoaded', onThemeReady);
})(window);
