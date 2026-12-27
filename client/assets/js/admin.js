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

    parseResponseJson: async function (res) {
      try {
        var text = await res.text();
        if (!text || !text.trim()) return {};
        try {
          return JSON.parse(text);
        } catch (_) {
          return {
            success: false,
            status: res.status,
            nonJson: true,
            message: res.status >= 500
              ? 'Backend service is temporarily unavailable or waking up. Please try again.'
              : 'Unexpected response from server (HTTP ' + res.status + ').'
          };
        }
      } catch (err) {
        return { success: false, status: res.status, error: err && err.message };
      }
    },

    verifyAuth: async function () {
      try {
        var res = await fetch(this.API_BASE + '/auth/me', {
          method: 'GET',
          credentials: 'include',
          cache: 'no-store',
          headers: { 'X-Requested-With': 'XMLHttpRequest' }
        });
        var data = await this.parseResponseJson(res);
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
      window.location.href = '/pages/admin/login';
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
      if (!options.method || String(options.method).toUpperCase() === 'GET') {
        options.cache = options.cache || 'no-store';
      }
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
          var unauthData = await this.parseResponseJson(res);
          return Object.assign({ success: false, status: 401, unauthorized: true }, unauthData);
        }
        if (res.ok) {
          return await this.parseResponseJson(res);
        }
        if (res.status === 404 && options.retryWithoutApiPrefix) {
          var altUrl = fullUrl.indexOf('/api/v1') !== -1
            ? fullUrl.replace('/api/v1', '')
            : fullUrl.replace(/(\/\/[^/]+)?(\/.*)/, '$1/api/v1$2');
          if (altUrl && altUrl !== fullUrl) {
            var altRes = await fetch(altUrl, options);
            if (altRes.ok) return await this.parseResponseJson(altRes);
          }
        }
        var errData = await this.parseResponseJson(res);
        return Object.assign({ success: false, status: res.status }, errData);
      } catch (err) {
        if (url.startsWith('http')) {
          try {
            var pathOnly = url.replace(/^[a-zA-Z]+:\/\/[^/]+/, '');
            var localRes = await fetch(pathOnly, options);
            if (localRes.ok) return await this.parseResponseJson(localRes);
            var localApiRes = await fetch('/api/v1' + pathOnly, options);
            if (localApiRes.ok) return await this.parseResponseJson(localApiRes);
          } catch (e2) {}
        }
        return { success: false, error: err.message, message: err.message };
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
    },

    setButtonBusy: function (btn, busy, busyLabel) {
      if (!btn) return;
      if (busy) {
        if (btn.dataset.origHtml === undefined) {
          btn.dataset.origHtml = btn.innerHTML;
          btn.dataset.origDisabled = btn.disabled ? '1' : '0';
        }
        btn.disabled = true;
        if (busyLabel) btn.textContent = busyLabel;
      } else {
        if (btn.dataset.origHtml !== undefined) {
          btn.innerHTML = btn.dataset.origHtml;
          btn.disabled = btn.dataset.origDisabled === '1' && !btn.classList.contains('is-rbac-disabled') ? true : btn.classList.contains('is-rbac-disabled');
          delete btn.dataset.origHtml;
          delete btn.dataset.origDisabled;
        } else {
          btn.disabled = btn.classList.contains('is-rbac-disabled');
        }
      }
    },

    confirm: function (opts) {
      var cfg = typeof opts === 'string' ? { message: opts } : (opts || {});
      var title = cfg.title || 'Confirm Action';
      var message = cfg.message || 'Are you sure you want to continue?';
      var confirmLabel = cfg.confirmLabel || 'Confirm';
      var cancelLabel = cfg.cancelLabel || 'Cancel';
      var dangerous = Boolean(cfg.dangerous);

      return new Promise(function (resolve) {
        var prevFocus = document.activeElement;
        var overlay = document.createElement('div');
        overlay.className = 'modal-overlay active admin-dialog-overlay';
        overlay.setAttribute('role', 'dialog');
        overlay.setAttribute('aria-modal', 'true');
        overlay.setAttribute('aria-labelledby', 'adminConfirmTitle');

        overlay.innerHTML =
          '<div class="modal-premium modal-sm admin-confirm-modal">' +
            '<div class="modal-header">' +
              '<h2 id="adminConfirmTitle">' + Admin.escapeHTML(title) + '</h2>' +
              '<button type="button" class="modal-close js-confirm-close" aria-label="Close"><span class="material-symbols-outlined">close</span></button>' +
            '</div>' +
            '<div class="modal-body-pad">' +
              '<p class="admin-confirm-message">' + Admin.escapeHTML(message) + '</p>' +
              '<div class="modal-actions">' +
                '<button type="button" class="btn-admin-secondary js-confirm-cancel">' + Admin.escapeHTML(cancelLabel) + '</button>' +
                '<button type="button" class="' + (dangerous ? 'btn-admin-danger' : 'btn-admin-primary') + ' js-confirm-ok">' + Admin.escapeHTML(confirmLabel) + '</button>' +
              '</div>' +
            '</div>' +
          '</div>';

        document.body.appendChild(overlay);

        var okBtn = overlay.querySelector('.js-confirm-ok');
        var cancelBtn = overlay.querySelector('.js-confirm-cancel');
        var closeBtn = overlay.querySelector('.js-confirm-close');
        var settled = false;

        function cleanup(result) {
          if (settled) return;
          settled = true;
          document.removeEventListener('keydown', onKey);
          overlay.classList.remove('active');
          setTimeout(function () {
            overlay.remove();
            if (prevFocus && typeof prevFocus.focus === 'function') {
              try { prevFocus.focus(); } catch (_) {}
            }
          }, 120);
          resolve(result);
        }

        function onKey(e) {
          if (e.key === 'Escape') {
            e.preventDefault();
            cleanup(false);
          }
        }

        document.addEventListener('keydown', onKey);
        if (okBtn) okBtn.addEventListener('click', function () { cleanup(true); });
        if (cancelBtn) cancelBtn.addEventListener('click', function () { cleanup(false); });
        if (closeBtn) closeBtn.addEventListener('click', function () { cleanup(false); });
        overlay.addEventListener('click', function (e) {
          if (e.target === overlay) cleanup(false);
        });

        setTimeout(function () {
          if (cancelBtn && dangerous) cancelBtn.focus();
          else if (okBtn) okBtn.focus();
        }, 25);
      });
    },

    bindDirtyModal: function (modalEl, onRequestClose) {
      if (!modalEl || typeof onRequestClose !== 'function' || modalEl.dataset.dirtyModalBound === '1') return;
      modalEl.dataset.dirtyModalBound = '1';
      modalEl.addEventListener('click', function (e) {
        if (e.target === modalEl) onRequestClose();
      });
      document.addEventListener('keydown', function (e) {
        if (e.key === 'Escape' && (modalEl.classList.contains('open') || modalEl.classList.contains('active'))) {
          if (document.querySelector('.admin-dialog-overlay')) return;
          e.preventDefault();
          onRequestClose();
        }
      });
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
