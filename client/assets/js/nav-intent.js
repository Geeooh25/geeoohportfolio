/**
 * nav-intent.js — Navigation Lifecycle & History Back/Forward Boot Guard
 * Distinguishes internal navigation, hash jumps, and bfcache restores from initial/reload entry.
 */
(function (window, document) {
  'use strict';

  var BOOT_SESSION_KEY = 'geeooh_boot_completed_v1';
  var INTERNAL_NAV_KEY = 'geeooh_internal_nav_v1';

  function getNavType() {
    try {
      var entries = window.performance && window.performance.getEntriesByType
        ? window.performance.getEntriesByType('navigation')
        : null;
      if (entries && entries.length && entries[0].type) {
        return entries[0].type;
      }
      if (window.performance && window.performance.navigation) {
        var code = window.performance.navigation.type;
        if (code === 1) return 'reload';
        if (code === 2) return 'back_forward';
      }
    } catch (_) {}
    return 'navigate';
  }

  function dismissBootImmediately() {
    try {
      document.documentElement.classList.remove('geeooh-boot-pending', 'geeooh-boot-refresh');
      document.documentElement.classList.add('geeooh-boot-done');
      if (document.body) {
        document.body.classList.remove('boot-active');
      }
      var screen = document.getElementById('loadingScreen');
      if (screen && screen.parentNode) {
        screen.parentNode.removeChild(screen);
      }
      window.__geeoohBootDone = true;
    } catch (_) {}
  }

  window.geeoohMarkInternalNav = function () {
    try {
      window.sessionStorage.setItem(INTERNAL_NAV_KEY, String(Date.now()));
    } catch (_) {}
  };

  window.geeoohClearInternalNav = function () {
    try {
      window.sessionStorage.removeItem(INTERNAL_NAV_KEY);
    } catch (_) {}
  };

  window.geeoohGetNavType = getNavType;

  // Automatically tag internal same-origin navigation clicks before unload
  document.addEventListener('click', function (ev) {
    var anchor = ev.target && ev.target.closest ? ev.target.closest('a[href]') : null;
    if (!anchor) return;
    if (anchor.target === '_blank' || anchor.hasAttribute('download')) return;
    var href = anchor.getAttribute('href') || '';
    if (!href || href.charAt(0) === '#' || /^mailto:|^tel:|^javascript:/i.test(href)) return;
    try {
      var targetUrl = new URL(anchor.href, window.location.href);
      if (targetUrl.origin === window.location.origin) {
        window.geeoohMarkInternalNav();
      }
    } catch (_) {}
  }, { capture: true });

  window.addEventListener('pageshow', function (ev) {
    var navType = getNavType();
    var done = false;
    try {
      done = window.sessionStorage.getItem(BOOT_SESSION_KEY) === '1';
    } catch (_) {}
    if ((ev && ev.persisted) || navType === 'back_forward') {
      if (done || window.__geeoohBootDone || navType === 'back_forward') {
        dismissBootImmediately();
      }
    }
  });
})(window, document);
