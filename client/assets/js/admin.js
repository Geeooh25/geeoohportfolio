/**
 * admin.js - GEEOOH Admin Helper & Utilities
 */
(function (window) {
  'use strict';

  var Admin = {
    API_BASE: (window.API_CONFIG && window.API_CONFIG.BASE_URL)
      ? window.API_CONFIG.BASE_URL.replace(/\/$/, '')
      : '/api/v1',
    currentUser: null,

    checkAuth: function () {
      return true; // Initialized asynchronously via verifyAuth() in admin pages
    },

    verifyAuth: async function () {
      try {
        var res = await fetch(this.API_BASE + '/auth/me', {
          method: 'GET',
          credentials: 'include',
          headers: { 'X-Requested-With': 'XMLHttpRequest' }
        });
        var data = await res.json();
        this.currentUser = data && data.authenticated ? data.user : null;
        return data;
      } catch (err) {
        return { success: false, authenticated: false, needsBootstrap: false, user: null };
      }
    },

    logout: async function () {
      this.currentUser = null;
      try {
        await fetch(this.API_BASE + '/auth/logout', {
          method: 'POST',
          credentials: 'include',
          headers: { 'X-Requested-With': 'XMLHttpRequest' }
        });
      } catch (_) {}
      window.location.href = '/pages/admin/login.html';
    },

    escapeHTML: function (str) {
      if (!str) return '';
      return String(str)
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&#39;');
    },

    request: async function (url, options) {
      options = options || {};
      options.credentials = 'include';
      options.headers = Object.assign({ 'X-Requested-With': 'XMLHttpRequest' }, options.headers || {});
      if (options.body && typeof options.body === 'object' && !(options.body instanceof FormData)) {
        options.headers['Content-Type'] = 'application/json';
        options.body = JSON.stringify(options.body);
      } else if (typeof options.body === 'string' && !options.headers['Content-Type']) {
        options.headers['Content-Type'] = 'application/json';
      }

      var fullUrl = url.startsWith('http')
        ? url
        : (url === this.API_BASE || url.startsWith(this.API_BASE + '/'))
          ? url
          : (this.API_BASE + (url.startsWith('/') ? url : '/' + url));
      try {
        var res = await fetch(fullUrl, options);
        if (res.status === 401) {
          var unauthData = await res.json().catch(function () { return {}; });
          return Object.assign({ success: false, status: 401, unauthorized: true }, unauthData);
        }
        if (res.ok) {
          return await res.json();
        }
        if (res.status === 404) {
          var altUrl = fullUrl.indexOf('/api/v1') !== -1
            ? fullUrl.replace('/api/v1', '')
            : fullUrl.replace(/(\/\/[^/]+)?(\/.*)/, '$1/api/v1$2');
          if (altUrl && altUrl !== fullUrl) {
            var altRes = await fetch(altUrl, options);
            if (altRes.ok) return await altRes.json();
          }
        }
        return await res.json();
      } catch (err) {
        if (url.startsWith('http')) {
          try {
            var pathOnly = url.replace(/^[a-zA-Z]+:\/\/[^/]+/, '');
            var localRes = await fetch(pathOnly, options);
            if (localRes.ok) return await localRes.json();
            var localApiRes = await fetch('/api/v1' + pathOnly, options);
            if (localApiRes.ok) return await localApiRes.json();
          } catch (e2) {}
        }
        return { success: false, error: err.message };
      }
    },

    showToast: function (message, type) {
      type = type || 'info';
      var container = document.getElementById('toastContainer');
      if (!container) {
        container = document.createElement('div');
        container.id = 'toastContainer';
        container.className = 'toast-container';
        document.body.appendChild(container);
      }

      var el = document.createElement('div');
      el.className = 'admin-toast ' + type;
      el.textContent = message;
      container.appendChild(el);

      setTimeout(function () {
        el.style.opacity = '0';
        el.style.transform = 'translateY(10px)';
        el.style.transition = 'opacity 0.2s, transform 0.2s';
        setTimeout(function () { el.remove(); }, 200);
      }, 3200);
    }
  };

  window.Admin = Admin;

  // Initialize common UI bindings on DOM ready
  document.addEventListener('DOMContentLoaded', function () {
    var logoutBtn = document.getElementById('logoutBtn');

    if (logoutBtn) {
      logoutBtn.addEventListener('click', function (e) {
        e.preventDefault();
        Admin.logout();
      });
    }
  });
})(window);
