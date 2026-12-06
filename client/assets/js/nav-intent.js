/**
 * nav-intent.js — Intentional Same-Tab Navigation Marker
 * Communicates normal internal navigation to index.html so the power-up intro
 * only plays on fresh external entries, new tabs, and deliberate page reloads.
 */
(function (window, document) {
  'use strict';

  var NAV_MARKER_KEY = 'geeooh_internal_nav';
  var TAB_VISITED_KEY = 'geeooh_tab_visited';

  try {
    window.sessionStorage.setItem(TAB_VISITED_KEY, '1');
  } catch (_) {}

  window.geeoohMarkInternalNav = function (targetUrl) {
    try {
      window.sessionStorage.setItem(
        NAV_MARKER_KEY,
        JSON.stringify({
          ts: Date.now(),
          from: window.location.pathname || '/',
          to: String(targetUrl || '')
        })
      );
    } catch (_) {}
  };

  window.geeoohClearInternalNav = function () {
    try {
      window.sessionStorage.removeItem(NAV_MARKER_KEY);
    } catch (_) {}
  };

  document.addEventListener(
    'click',
    function (e) {
      if (!e || e.defaultPrevented) return;
      if (e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;

      var target = e.target;
      if (!target || typeof target.closest !== 'function') return;
      var link = target.closest('a[href]');
      if (!link) return;

      if (link.hasAttribute('download')) return;
      var linkTarget = (link.getAttribute('target') || '').trim().toLowerCase();
      if (linkTarget && linkTarget !== '_self') return;

      var rawHref = (link.getAttribute('href') || '').trim();
      if (!rawHref || rawHref.charAt(0) === '#') return;
      if (/^(mailto:|tel:|javascript:|data:|blob:)/i.test(rawHref)) return;

      var parsed;
      try {
        parsed = new URL(link.href, window.location.href);
      } catch (_) {
        return;
      }

      if (parsed.origin !== window.location.origin) return;
      if (parsed.pathname === window.location.pathname && parsed.search === window.location.search) {
        return;
      }

      window.geeoohMarkInternalNav(parsed.pathname + parsed.search + parsed.hash);
    },
    true
  );

  window.addEventListener('pageshow', function (ev) {
    if (!ev || !ev.persisted) return;
    try {
      document.documentElement.classList.remove('geeooh-skip-boot');
      if (document.body) {
        document.body.classList.remove('boot-active');
      }
      var screen = document.getElementById('loadingScreen');
      if (screen && window.__geeoohBootDone && screen.parentNode) {
        screen.parentNode.removeChild(screen);
      }
    } catch (_) {}
  });
})(window, document);
