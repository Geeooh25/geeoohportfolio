/**
 * admin-shell.js - Unified Admin Navigation, Drawer/Collapse Shell, Auth Guard, RBAC & Live Theme Sync
 */
(function (window) {
  'use strict';

  if (document.documentElement) {
    document.documentElement.classList.add('auth-checking');
  }

  var rawPath = (window.location.pathname || '').replace(/\/+$/, '');
  var rawPage = (rawPath.split('/').pop() || 'dashboard.html').toLowerCase();
  var isWebsiteContentRoute = rawPage === 'website-content' || rawPage === 'website-content.html';
  var currentPage = isWebsiteContentRoute
    ? 'settings.html'
    : (rawPage.endsWith('.html') ? rawPage : rawPage + '.html');
  var currentTab = (new URLSearchParams(window.location.search).get('tab') || (isWebsiteContentRoute ? 'hero' : '')).toLowerCase();

  var NAV_SECTIONS = [
    {
      title: 'Overview',
      items: [
        { href: '/pages/admin/dashboard', page: 'dashboard.html', icon: 'dashboard', label: 'Dashboard' },
        { href: '/pages/admin/assistant', page: 'assistant.html', icon: 'neurology', label: 'AI Copilot' }
      ]
    },
    {
      title: 'Content',
      items: [
        { href: '/pages/admin/website-content', page: 'settings.html', tab: 'hero', icon: 'web', label: 'Website Content' },
        { href: '/pages/admin/projects', page: 'projects.html', icon: 'deployed_code', label: 'Projects' },
        { href: '/pages/admin/blog', page: 'blog.html', icon: 'edit_note', label: 'Blog' },
        { href: '/pages/admin/skills', page: 'skills.html', icon: 'trophy', label: 'Skills' },
        { href: '/pages/admin/experience', page: 'experience.html', icon: 'work_history', label: 'Experience' },
        { href: '/pages/admin/settings?tab=media', page: 'settings.html', tab: 'media', icon: 'perm_media', label: 'Media & Résumé' }
      ]
    },
    {
      title: 'Engagement',
      items: [
        { href: '/pages/admin/messages', page: 'messages.html', icon: 'chat', label: 'Communications', badgeId: 'messageBadge' },
        { href: '/pages/admin/testimonials', page: 'testimonials.html', icon: 'reviews', label: 'Testimonials' },
        { href: '/pages/admin/newsletter', page: 'newsletter.html', icon: 'mark_email_unread', label: 'Newsletter' }
      ]
    },
    {
      title: 'System & Access',
      items: [
        { href: '/pages/admin/themes', page: 'themes.html', icon: 'palette', label: 'Themes' },
        { href: '/pages/admin/settings?tab=brand', page: 'settings.html', tab: 'brand', icon: 'verified', label: 'Brand Assets' },
        { href: '/pages/admin/settings?tab=email', page: 'settings.html', tab: 'email', icon: 'mail', label: 'Email Branding' },
        { href: '/pages/admin/settings?tab=general', page: 'settings.html', tab: 'general', icon: 'tune', label: 'Site & Settings' },
        { href: '/pages/admin/settings?tab=contact', page: 'settings.html', tab: 'contact', icon: 'hub', label: 'Contact & Socials' },
        { href: '/pages/admin/settings?tab=team', page: 'settings.html', tab: 'team', icon: 'admin_panel_settings', label: 'Users & RBAC' },
        { href: '/pages/admin/settings?tab=security', page: 'settings.html', tab: 'security', icon: 'verified_user', label: 'Security & 2FA' },
        { href: '/pages/admin/monitoring', page: 'monitoring.html', icon: 'monitor_heart', label: 'System & Monitoring', badgeId: 'monitoringBadge' },
        { href: '/pages/admin/settings?tab=audit', page: 'settings.html', tab: 'audit', icon: 'history', label: 'Activity Logs' },
        { href: '/index.html', page: '__live__', icon: 'open_in_new', label: 'View Live Site', external: true }
      ]
    }
  ];

  function isNavItemActive(item) {
    if (currentPage !== item.page) return false;
    if (item.page === 'settings.html') {
      var activeTab = currentTab || 'general';
      return item.tab === activeTab;
    }
    return true;
  }

  function renderUnifiedSidebarNav() {
    var nav = document.querySelector('#sidebar .sidebar-nav');
    if (!nav) return;

    nav.innerHTML = NAV_SECTIONS.map(function (sec) {
      var links = sec.items
        .map(function (item) {
          var activeMatch = isNavItemActive(item);
          var isActive = activeMatch ? ' active' : '';
          var ariaCurrent = activeMatch ? ' aria-current="page"' : '';
          var badge = item.badgeId
            ? '<span class="nav-badge is-hidden" id="' + item.badgeId + '">0</span>'
            : '';
          var targetAttr = item.external ? ' target="_blank" rel="noopener noreferrer"' : '';
          return (
            '<a href="' +
            item.href +
            '" class="nav-item' +
            isActive +
            '" title="' +
            item.label +
            '"' +
            ariaCurrent +
            targetAttr +
            '>' +
            '<span class="material-symbols-outlined nav-icon">' +
            item.icon +
            '</span>' +
            '<span class="nav-label">' +
            item.label +
            '</span>' +
            badge +
            '</a>'
          );
        })
        .join('');

      return '<div class="nav-section"><div class="nav-section-title">' + sec.title + '</div>' + links + '</div>';
    }).join('');
  }

  function syncActiveNavTab(tab) {
    currentTab = String(tab || '').toLowerCase();
    var nav = document.querySelector('#sidebar .sidebar-nav');
    if (nav) {
      var links = nav.querySelectorAll('.nav-item');
      var idx = 0;
      NAV_SECTIONS.forEach(function (sec) {
        sec.items.forEach(function (item) {
          var link = links[idx++];
          if (!link) return;
          var activeMatch = isNavItemActive(item);
          link.classList.toggle('active', activeMatch);
          if (activeMatch) link.setAttribute('aria-current', 'page');
          else link.removeAttribute('aria-current');
        });
      });
    }
    var bc = document.querySelector('.admin-breadcrumb');
    if (bc) {
      var activeSection = 'Admin';
      var activeLabel = 'Dashboard';
      NAV_SECTIONS.forEach(function (sec) {
        sec.items.forEach(function (it) {
          if (isNavItemActive(it)) {
            activeSection = sec.title;
            activeLabel = it.label;
          }
        });
      });
      var spans = bc.querySelectorAll('span:not([aria-hidden])');
      if (spans.length >= 2) {
        spans[0].textContent = activeSection;
        spans[1].textContent = activeLabel;
      }
    }
  }

  function ensureShellControls() {
    var sidebar = document.getElementById('sidebar');
    var overlay = document.getElementById('menuOverlay');
    var topbar = document.querySelector('.admin-topbar');
    var sidebarHeader = sidebar ? sidebar.querySelector('.sidebar-header') : null;

    if (sidebarHeader) {
      var logoLink = sidebarHeader.querySelector('.sidebar-logo-link');
      if (logoLink) logoLink.setAttribute('href', '/pages/admin/dashboard');

      if (!sidebarHeader.querySelector('#sidebarCollapseBtn')) {
        var collapseBtn = document.createElement('button');
        collapseBtn.type = 'button';
        collapseBtn.id = 'sidebarCollapseBtn';
        collapseBtn.className = 'sidebar-collapse-btn';
        collapseBtn.setAttribute('aria-label', 'Collapse sidebar');
        collapseBtn.setAttribute('title', 'Collapse sidebar');
        collapseBtn.innerHTML = '<span class="material-symbols-outlined">chevron_left</span>';
        sidebarHeader.appendChild(collapseBtn);
      }

      if (!sidebarHeader.querySelector('.sidebar-close-btn')) {
        var closeBtn = document.createElement('button');
        closeBtn.type = 'button';
        closeBtn.className = 'sidebar-close-btn';
        closeBtn.setAttribute('aria-label', 'Close navigation menu');
        closeBtn.setAttribute('title', 'Close menu');
        closeBtn.innerHTML = '<span class="material-symbols-outlined">close</span>';
        sidebarHeader.appendChild(closeBtn);
      }
    }

    if (topbar && !topbar.querySelector('#menuToggle')) {
      var hamburger = document.createElement('button');
      hamburger.type = 'button';
      hamburger.id = 'menuToggle';
      hamburger.className = 'hamburger-admin';
      hamburger.setAttribute('aria-label', 'Open navigation menu');
      hamburger.setAttribute('aria-controls', 'sidebar');
      hamburger.setAttribute('aria-expanded', 'false');
      hamburger.innerHTML = '<span></span><span></span><span></span>';
      topbar.insertBefore(hamburger, topbar.firstChild);
    }

    // Remove legacy redundant .mobile-header blocks if any exist at runtime
    document.querySelectorAll('.mobile-header').forEach(function (el) {
      el.remove();
    });

    // Apply persisted desktop sidebar collapsed state
    var isCollapsed = localStorage.getItem('admin_sidebar_collapsed') === '1';
    if (document.body) {
      document.body.classList.toggle('sidebar-collapsed', isCollapsed);
    }
    var cBtn = document.getElementById('sidebarCollapseBtn');
    if (cBtn) {
      cBtn.setAttribute('aria-pressed', String(isCollapsed));
      var cIcon = cBtn.querySelector('.material-symbols-outlined');
      if (cIcon) cIcon.textContent = isCollapsed ? 'chevron_right' : 'chevron_left';
      cBtn.title = isCollapsed ? 'Expand sidebar' : 'Collapse sidebar';
      if (cBtn.dataset.bound !== '1') {
        cBtn.dataset.bound = '1';
        cBtn.addEventListener('click', function () {
          var next = !document.body.classList.contains('sidebar-collapsed');
          document.body.classList.toggle('sidebar-collapsed', next);
          localStorage.setItem('admin_sidebar_collapsed', next ? '1' : '0');
          cBtn.setAttribute('aria-pressed', String(next));
          if (cIcon) cIcon.textContent = next ? 'chevron_right' : 'chevron_left';
          cBtn.title = next ? 'Expand sidebar' : 'Collapse sidebar';
        });
      }
    }

    function setDrawerOpen(open) {
      var shouldOpen = Boolean(open);
      if (sidebar) {
        sidebar.classList.toggle('open', shouldOpen);
        sidebar.classList.toggle('active', shouldOpen);
      }
      if (overlay) {
        overlay.classList.toggle('active', shouldOpen);
        overlay.setAttribute('aria-hidden', String(!shouldOpen));
      }
      if (document.body) {
        document.body.classList.toggle('drawer-open', shouldOpen);
      }
      var toggle = document.getElementById('menuToggle');
      if (toggle) {
        toggle.classList.toggle('active', shouldOpen);
        toggle.setAttribute('aria-expanded', String(shouldOpen));
      }
      if (shouldOpen) {
        var firstFocus = sidebar ? sidebar.querySelector('.sidebar-close-btn, .nav-item') : null;
        if (firstFocus && typeof firstFocus.focus === 'function') {
          setTimeout(function () { firstFocus.focus(); }, 20);
        }
      } else if (toggle && window.innerWidth <= 900 && document.activeElement && sidebar && sidebar.contains(document.activeElement)) {
        toggle.focus();
      }
    }

    var menuToggleBtn = document.getElementById('menuToggle');
    if (menuToggleBtn && menuToggleBtn.dataset.drawerBound !== '1') {
      menuToggleBtn.dataset.drawerBound = '1';
      menuToggleBtn.addEventListener('click', function (e) {
        e.preventDefault();
        var isOpen = sidebar ? sidebar.classList.contains('open') : false;
        setDrawerOpen(!isOpen);
      });
    }

    var closeDrawerBtn = sidebarHeader ? sidebarHeader.querySelector('.sidebar-close-btn') : null;
    if (closeDrawerBtn && closeDrawerBtn.dataset.drawerBound !== '1') {
      closeDrawerBtn.dataset.drawerBound = '1';
      closeDrawerBtn.addEventListener('click', function () {
        setDrawerOpen(false);
      });
    }

    if (overlay && overlay.dataset.drawerBound !== '1') {
      overlay.dataset.drawerBound = '1';
      overlay.addEventListener('click', function () {
        setDrawerOpen(false);
      });
    }

    if (sidebar && sidebar.dataset.navDrawerBound !== '1') {
      sidebar.dataset.navDrawerBound = '1';
      sidebar.addEventListener('click', function (e) {
        if (window.innerWidth <= 900 && e.target.closest('.nav-item')) {
          setDrawerOpen(false);
        }
      });
    }

    if (!window.__adminShellKeyBound) {
      window.__adminShellKeyBound = true;
      window.addEventListener('keydown', function (e) {
        if (e.key === 'Escape' && document.body && document.body.classList.contains('drawer-open')) {
          setDrawerOpen(false);
        }
      });
      window.addEventListener('resize', function () {
        if (window.innerWidth > 900 && document.body && document.body.classList.contains('drawer-open')) {
          setDrawerOpen(false);
        }
      });
      window.addEventListener('popstate', function () {
        var nextTab = (new URLSearchParams(window.location.search).get('tab') || '').toLowerCase();
        syncActiveNavTab(nextTab);
        setDrawerOpen(false);
      });
      window.addEventListener('pageshow', function () {
        setDrawerOpen(false);
      });
    }
  }

  function injectHeaderControls() {
    var greeting = document.querySelector('.admin-topbar .topbar-greeting');
    if (greeting && !greeting.querySelector('.admin-breadcrumb')) {
      var activeSection = 'Admin';
      var activeLabel = 'Dashboard';
      NAV_SECTIONS.forEach(function (sec) {
        sec.items.forEach(function (it) {
          if (isNavItemActive(it)) {
            activeSection = sec.title;
            activeLabel = it.label;
          }
        });
      });
      var bc = document.createElement('nav');
      bc.className = 'admin-breadcrumb';
      bc.setAttribute('aria-label', 'Breadcrumb');
      bc.innerHTML =
        '<a href="/pages/admin/dashboard">Admin</a>' +
        '<span aria-hidden="true">/</span>' +
        '<span>' + activeSection + '</span>' +
        '<span aria-hidden="true">/</span>' +
        '<span class="admin-breadcrumb-current">' + activeLabel + '</span>';
      greeting.insertBefore(bc, greeting.firstChild);
    }

    var actions = document.querySelector('.top-bar-actions, .topbar-actions');
    if (!actions) return;

    // Ensure theme toggle exists inside topbar actions
    if (!actions.querySelector('.theme-toggle-admin')) {
      var tBtn = document.createElement('button');
      tBtn.type = 'button';
      tBtn.id = 'themeToggleDesk';
      tBtn.className = 'theme-toggle-admin';
      tBtn.title = 'Toggle Dark/Light Theme';
      tBtn.setAttribute('aria-label', 'Toggle Dark/Light Theme');
      tBtn.innerHTML =
        '<span class="material-symbols-outlined light-icon">light_mode</span>' +
        '<span class="material-symbols-outlined dark-icon">dark_mode</span>';
      actions.appendChild(tBtn);
    }

    // Ensure freshly injected theme toggle is wired if theme.js ran before injection
    actions.querySelectorAll('.theme-toggle-admin').forEach(function (btn) {
      if (btn.dataset.themeBound === 'true') return;
      btn.dataset.themeBound = 'true';
      btn.addEventListener('click', function () {
        var current = document.documentElement.getAttribute('data-theme') || 'dark';
        var next = current === 'dark' ? 'light' : 'dark';
        if (typeof window.setTheme === 'function') {
          var rect = btn.getBoundingClientRect();
          window.setTheme(next, true, rect.left + rect.width / 2, rect.top + rect.height / 2, true);
        }
      });
    });

    // Unread messages pill link in header actions
    if (!actions.querySelector('#topbarUnreadLink') && currentPage !== 'messages.html') {
      var pill = document.createElement('a');
      pill.href = '/pages/admin/messages';
      pill.id = 'topbarUnreadLink';
      pill.className = 'topbar-unread-pill is-hidden';
      pill.title = 'Unread visitor messages';
      pill.innerHTML =
        '<span class="material-symbols-outlined">mark_chat_unread</span>' +
        '<span id="topbarUnreadCount">0</span>';
      actions.insertBefore(pill, actions.firstChild);
    }

    // System health / open monitoring alert pill in header actions
    if (!actions.querySelector('#topbarHealthLink')) {
      var healthPill = document.createElement('a');
      healthPill.href = '/pages/admin/monitoring';
      healthPill.id = 'topbarHealthLink';
      healthPill.className = 'topbar-health-pill is-hidden';
      healthPill.title = 'System Health & Open Errors';
      healthPill.innerHTML =
        '<span class="material-symbols-outlined">monitor_heart</span>' +
        '<span id="topbarHealthLabel">Issues</span>';
      actions.insertBefore(healthPill, actions.firstChild);
    }

    // Accent palette bar in header actions
    if (!actions.querySelector('[data-accent-bar]')) {
      var html =
        '<div class="accent-palette-bar" data-accent-bar role="radiogroup" aria-label="Accent Theme">' +
        '  <button type="button" class="accent-swatch swatch-orange" data-accent="orange" title="Orange" aria-label="Orange"></button>' +
        '  <button type="button" class="accent-swatch swatch-blue" data-accent="blue" title="Blue" aria-label="Blue"></button>' +
        '  <button type="button" class="accent-swatch swatch-purple" data-accent="purple" title="Purple" aria-label="Purple"></button>' +
        '  <button type="button" class="accent-swatch swatch-emerald" data-accent="emerald" title="Emerald" aria-label="Emerald"></button>' +
        '  <button type="button" class="accent-swatch swatch-rose" data-accent="rose" title="Rose" aria-label="Rose"></button>' +
        '  <button type="button" class="accent-swatch swatch-cyan" data-accent="cyan" title="Cyan" aria-label="Cyan"></button>' +
        '</div>';
      actions.insertAdjacentHTML('afterbegin', html);
    }

    if (window.geeoohThemeRegistry && typeof window.geeoohThemeRegistry.renderSwatches === 'function') {
      var regThemes = window.geeoohThemeRegistry.getThemes();
      if (Array.isArray(regThemes) && regThemes.length) {
        window.geeoohThemeRegistry.renderSwatches(regThemes);
      }
    }

    var currentAccent = document.documentElement.getAttribute('data-accent') || 'orange';
    document.querySelectorAll('[data-accent-bar]').forEach(function (bar) {
      bar.querySelectorAll('.accent-swatch').forEach(function (s) {
        var matched = s.getAttribute('data-accent') === currentAccent;
        s.classList.toggle('active', matched);
        s.setAttribute('aria-checked', String(matched));
      });
      if (bar.dataset.shellBound === '1' || bar.dataset.accentBound === 'true') return;
      bar.dataset.shellBound = '1';
      bar.addEventListener('click', function (e) {
        var sw = e.target.closest('.accent-swatch');
        if (sw && typeof window.setAccent === 'function') {
          window.setAccent(sw.getAttribute('data-accent'), true);
        }
      });
    });
  }

  function applyRbacHints(user) {
    var role = String(user?.role || 'admin').toLowerCase();
    var isTemp = Boolean(user?.isTemporary);
    var nameEl = document.getElementById('userName');
    var roleEl = document.getElementById('userRole');
    var avatarEl = document.getElementById('userAvatar');
    if (nameEl && user?.name) nameEl.textContent = user.name;
    if (roleEl) {
      var roleLabel = role.charAt(0).toUpperCase() + role.slice(1);
      if (isTemp) {
        var expLabel = user?.expiresAt ? (' (expires ' + new Date(user.expiresAt).toISOString().replace('T', ' ').slice(0, 16) + ' UTC)') : '';
        roleEl.textContent = roleLabel + ' · Temp';
        roleEl.title = 'Temporary account' + expLabel;
      } else {
        roleEl.textContent = roleLabel;
        roleEl.removeAttribute('title');
      }
    }
    if (avatarEl && user?.name) avatarEl.textContent = user.name.trim().charAt(0).toUpperCase() || 'G';

    var allowed = {
      admin: ['admin', 'editor', 'viewer'],
      editor: ['editor', 'viewer'],
      viewer: ['viewer']
    }[role] || ['viewer'];

    document.querySelectorAll('[data-requires-role]').forEach(function (el) {
      var reqRole = el.getAttribute('data-requires-role');
      var isAllowed = allowed.includes(reqRole);
      var nestedControls = el.querySelectorAll('input, button, select, textarea');
      if (!isAllowed) {
        if ('disabled' in el) el.disabled = true;
        el.setAttribute('aria-disabled', 'true');
        el.title = 'Requires ' + reqRole + ' permissions (signed in as ' + role + ')';
        el.classList.add('is-rbac-disabled');
        nestedControls.forEach(function (ctrl) { ctrl.disabled = true; });
      } else {
        if ('disabled' in el) el.disabled = false;
        el.removeAttribute('aria-disabled');
        el.classList.remove('is-rbac-disabled');
        nestedControls.forEach(function (ctrl) { ctrl.disabled = false; });
      }
    });
  }

  var _tempExpiryTimer = null;
  var _tempVerifyInterval = null;
  function redirectExpiredTempSession(reason) {
    if (_tempExpiryTimer) {
      clearTimeout(_tempExpiryTimer);
      _tempExpiryTimer = null;
    }
    if (_tempVerifyInterval) {
      clearInterval(_tempVerifyInterval);
      _tempVerifyInterval = null;
    }
    var safeReason = ['expired', 'revoked', 'inactive'].indexOf(reason) !== -1 ? reason : 'expired';
    window.location.replace('/pages/admin/login?reason=' + encodeURIComponent(safeReason));
  }

  function startTemporaryAccessMonitor(user) {
    if (!user || !user.isTemporary) return;
    if (_tempExpiryTimer) {
      clearTimeout(_tempExpiryTimer);
      _tempExpiryTimer = null;
    }
    if (_tempVerifyInterval) {
      clearInterval(_tempVerifyInterval);
      _tempVerifyInterval = null;
    }
    var expMs = user.expiresAt ? Date.parse(user.expiresAt) : NaN;
    if (Number.isFinite(expMs)) {
      var remainingMs = expMs - Date.now();
      if (remainingMs <= 0) {
        redirectExpiredTempSession('expired');
        return;
      }
      _tempExpiryTimer = setTimeout(function () {
        redirectExpiredTempSession('expired');
      }, Math.min(remainingMs + 500, 2147483000));
    }
    _tempVerifyInterval = setInterval(async function () {
      if (!window.Admin || typeof window.Admin.verifyAuth !== 'function') return;
      try {
        var check = await window.Admin.verifyAuth();
        if (!check || !check.authenticated) {
          var reason = check?.reason || (check?.user?.accessStatus === 'revoked' ? 'revoked' : 'expired');
          redirectExpiredTempSession(reason);
        } else if (check.user && check.user.isTemporary && check.user.expiresAt) {
          if (Date.parse(check.user.expiresAt) <= Date.now()) {
            redirectExpiredTempSession('expired');
          }
        }
      } catch (_) {}
    }, 20000);
  }

  function syncUnreadIndicators(unread) {
    var count = Number(unread || 0);
    var badge = document.getElementById('messageBadge');
    if (badge) {
      badge.textContent = String(count);
      badge.classList.toggle('is-hidden', count <= 0);
      badge.style.display = '';
    }
    var topPill = document.getElementById('topbarUnreadLink');
    var topCount = document.getElementById('topbarUnreadCount');
    if (topPill && topCount) {
      topCount.textContent = String(count);
      topPill.classList.toggle('is-hidden', count <= 0);
      topPill.style.display = '';
    }
  }

  function syncMonitoringIndicators(data) {
    var ov = data || {};
    var counts = ov.counts || {};
    var openCount = typeof ov.openGroups === 'number' ? ov.openGroups : Number(counts.openGroups || 0);
    var criticalOpen = typeof ov.criticalOpen === 'number' ? ov.criticalOpen : Number(counts.criticalOpen || 0);
    var securityOpen = typeof ov.securityOpen === 'number' ? ov.securityOpen : Number(counts.securityOpen || 0);
    var overall = String(ov.overallStatus || 'healthy').toLowerCase();
    var services = Array.isArray(ov.services) ? ov.services : [];
    var downServices = services.filter(function (s) { return s.status === 'down'; }).length;
    var degradedServices = services.filter(function (s) { return s.status === 'degraded'; }).length;

    var hasServiceProblem = overall === 'down' || overall === 'degraded' || downServices > 0 || degradedServices > 0;
    var isDanger = overall === 'down' || downServices > 0 || criticalOpen > 0 || securityOpen > 0;
    var hasAlert = openCount > 0 || hasServiceProblem;

    var badge = document.getElementById('monitoringBadge');
    if (badge) {
      if (openCount > 0) {
        badge.textContent = String(openCount);
        badge.classList.remove('is-hidden');
        badge.classList.toggle('is-danger', isDanger);
      } else if (hasServiceProblem) {
        badge.textContent = overall === 'down' ? 'DOWN' : 'WARN';
        badge.classList.remove('is-hidden');
        badge.classList.toggle('is-danger', isDanger);
      } else {
        badge.textContent = '0';
        badge.classList.add('is-hidden');
        badge.classList.remove('is-danger');
      }
      badge.style.display = '';
    }

    var pill = document.getElementById('topbarHealthLink');
    var label = document.getElementById('topbarHealthLabel');
    if (pill && label) {
      if (!hasAlert || currentPage === 'monitoring.html') {
        pill.classList.add('is-hidden');
        pill.classList.remove('is-danger');
      } else {
        var targetTab = openCount > 0 && !downServices && !degradedServices ? 'errors' : 'health';
        if (openCount > 0 && hasServiceProblem) {
          label.textContent = openCount + ' err · ' + overall.toUpperCase();
        } else if (openCount > 0) {
          label.textContent = openCount + ' error' + (openCount === 1 ? '' : 's');
        } else {
          label.textContent = 'System ' + overall.toUpperCase();
        }
        pill.href = '/pages/admin/monitoring?tab=' + targetTab;
        pill.classList.remove('is-hidden');
        pill.classList.toggle('is-danger', isDanger);
      }
    }
  }

  var _adminSocket = null;
  var _socketInitPromise = null;

  function resolveSocketUrl() {
    if (window.API_CONFIG && window.API_CONFIG.SOCKET_URL) {
      return String(window.API_CONFIG.SOCKET_URL).replace(/\/$/, '');
    }
    if ((window.location.hostname === 'localhost' || window.location.hostname === '127.0.0.1') && window.location.port === '5500') {
      return 'http://localhost:5000';
    }
    return window.location.origin;
  }

  function ensureSocketIoClient() {
    if (typeof window.io === 'function') return Promise.resolve(window.io);
    if (_socketInitPromise) return _socketInitPromise;
    _socketInitPromise = new Promise(function (resolve) {
      var script = document.createElement('script');
      script.src = resolveSocketUrl() + '/socket.io/socket.io.js';
      script.async = true;
      script.onload = function () {
        resolve(typeof window.io === 'function' ? window.io : null);
      };
      script.onerror = function () {
        var fallback = document.createElement('script');
        fallback.src = '/socket.io/socket.io.js';
        fallback.async = true;
        fallback.onload = function () {
          resolve(typeof window.io === 'function' ? window.io : null);
        };
        fallback.onerror = function () { resolve(null); };
        document.head.appendChild(fallback);
      };
      document.head.appendChild(script);
    });
    return _socketInitPromise;
  }

  function dispatchRealtime(eventName, payload) {
    try {
      window.dispatchEvent(new CustomEvent('geeooh:realtime', {
        detail: { event: eventName, payload: payload }
      }));
    } catch (_) {}
  }

  var _statsRefreshTimer = null;
  function scheduleStatsRefresh() {
    if (_statsRefreshTimer) return;
    _statsRefreshTimer = setTimeout(async function () {
      _statsRefreshTimer = null;
      try {
        if (window.api && typeof window.api.getAdminStats === 'function') {
          var statsRes = await window.api.getAdminStats();
          var totalUnread = statsRes?.stats?.totalCommsUnread ?? statsRes?.stats?.unreadMessages ?? 0;
          syncUnreadIndicators(totalUnread);
        }
      } catch (_) {}
    }, 220);
  }

  async function initAdminRealtimeSocket(user) {
    var ioFn = await ensureSocketIoClient();
    if (!ioFn) return null;
    if (_adminSocket) return _adminSocket;

    var socketUrl = resolveSocketUrl();
    var isNetlifyProxy = false;
    try {
      var parsed = new URL(socketUrl, window.location.origin);
      isNetlifyProxy = parsed.origin === window.location.origin && /(?:^|\.)netlify\.app$/i.test(parsed.hostname);
    } catch (_) {}

    var sock = ioFn(socketUrl, {
      withCredentials: true,
      transports: isNetlifyProxy ? ['polling'] : ['polling', 'websocket'],
      upgrade: !isNetlifyProxy,
      reconnection: true,
      reconnectionAttempts: 12,
      reconnectionDelay: 1500,
      reconnectionDelayMax: 10000
    });
    _adminSocket = sock;

    sock.on('connect_error', function (err) {
      if (err && /websocket/i.test(String(err.message || err.description || ''))) {
        try {
          sock.io.opts.transports = ['polling'];
          sock.io.opts.upgrade = false;
        } catch (_) {}
      }
      dispatchRealtime('socket:error', { message: err && err.message ? err.message : 'connect_error' });
    });

    sock.on('disconnect', function (reason) {
      dispatchRealtime('socket:disconnect', { reason: reason || 'disconnect' });
    });

    sock.on('connect', function () {
      sock.emit('user-join', { role: 'admin', email: user?.email || '' });
      sock.emit('comms:join-team', {});
      dispatchRealtime('socket:connect', { connected: true });
    });

    sock.on('admin-session-expired', function (payload) {
      try {
        if (sock.io && sock.io.opts) sock.io.opts.reconnection = false;
      } catch (_) {}
      var reason = (payload && payload.reason) ? String(payload.reason) : 'expired';
      if (window.Admin && typeof window.Admin.showToast === 'function' && payload?.message) {
        window.Admin.showToast(String(payload.message), 'error');
      }
      setTimeout(function () {
        window.location.replace('/pages/admin/login?reason=' + encodeURIComponent(reason));
      }, 850);
    });

    sock.on('admin:session-updated', function (payload) {
      if (!payload || typeof payload !== 'object') return;
      var cur = window.Admin && window.Admin.currentUser ? window.Admin.currentUser : null;
      if (cur && payload.role) {
        var prevRole = cur.role;
        cur.role = payload.role;
        if (typeof payload.isOwner === 'boolean') cur.isOwner = payload.isOwner;
        if (payload.name) cur.name = payload.name;
        if (payload.permissions) cur.permissions = payload.permissions;
        applyRbacHints(cur);
        if (prevRole !== payload.role && window.Admin && typeof window.Admin.showToast === 'function') {
          window.Admin.showToast('Your workspace role was updated to ' + String(payload.role).toUpperCase() + '.', 'info');
        }
      }
      dispatchRealtime('admin:session-updated', payload);
    });

    sock.on('admin:stats-updated', function (payload) {
      scheduleStatsRefresh();
      dispatchRealtime('admin:stats-updated', payload || {});
    });

    [
      'cms:updated',
      'admin-notification',
      'new-message',
      'admin-reply',
      'conversation-updated',
      'conversation-deleted',
      'conversation-revoked',
      'message-status',
      'message-updated',
      'message-deleted',
      'typing',
      'messages-delivered',
      'messages-read',
      'user-online',
      'user-offline',
      'comms:team-message',
      'comms:team-message-updated',
      'comms:team-message-deleted',
      'comms:team-conversation-updated',
      'comms:team-receipt',
      'comms:team-typing',
      'comms:notification',
      'comms:notification-updated',
      'comms:notifications-bulk-updated',
      'comms:config-updated',
      'monitoring:error',
      'monitoring:error-updated',
      'monitoring:event',
      'monitoring:alert',
      'ai:models-updated'
    ].forEach(function (evName) {
      sock.on(evName, function (payload) {
        if (
          evName === 'admin-notification' ||
          evName === 'conversation-updated' ||
          evName === 'conversation-deleted' ||
          evName === 'conversation-revoked' ||
          evName === 'comms:team-message' ||
          evName === 'comms:team-message-deleted' ||
          evName === 'comms:team-receipt' ||
          evName === 'comms:notification' ||
          evName === 'comms:notification-updated' ||
          evName === 'comms:notifications-bulk-updated'
        ) {
          scheduleStatsRefresh();
        }
        if (
          (evName === 'monitoring:error' || evName === 'monitoring:error-updated' || evName === 'monitoring:alert') &&
          String(user?.role || '').toLowerCase() === 'admin' &&
          window.api &&
          typeof window.api.getMonitoringOverview === 'function'
        ) {
          window.api.getMonitoringOverview()
            .then(function (monRes) {
              if (monRes && monRes.overview) syncMonitoringIndicators(monRes.overview);
            })
            .catch(function () {});
        }
        dispatchRealtime(evName, payload);
      });
    });

    return sock;
  }

  var resolveReady;
  var readyPromise = new Promise(function (resolve) {
    resolveReady = resolve;
  });

  async function initShell() {
    renderUnifiedSidebarNav();
    ensureShellControls();
    injectHeaderControls();

    if (!window.Admin || typeof window.Admin.verifyAuth !== 'function') {
      if (document.documentElement) document.documentElement.classList.remove('auth-checking');
      resolveReady(null);
      return;
    }

    var auth = await window.Admin.verifyAuth();
    if (!auth || !auth.authenticated) {
      var returnTo = window.location.pathname + (window.location.search || '');
      var loginUrl = '/pages/admin/login' + (returnTo && returnTo.indexOf('/login') === -1 ? ('?returnTo=' + encodeURIComponent(returnTo)) : '');
      window.location.replace(loginUrl);
      return;
    }

    if (document.documentElement) document.documentElement.classList.remove('auth-checking');
    window.Admin.currentUser = auth.user;
    applyRbacHints(auth.user);
    startTemporaryAccessMonitor(auth.user);

    try {
      var statsRes = await window.api.getAdminStats();
      syncUnreadIndicators(statsRes?.stats?.totalCommsUnread ?? statsRes?.stats?.unreadMessages ?? 0);
    } catch (_) {}

    if (String(auth.user?.role || '').toLowerCase() === 'admin' && window.api && typeof window.api.getMonitoringOverview === 'function') {
      window.api.getMonitoringOverview()
        .then(function (monRes) {
          if (monRes && monRes.overview) syncMonitoringIndicators(monRes.overview);
        })
        .catch(function () {});
    }

    initAdminRealtimeSocket(auth.user).catch(function () {});

    resolveReady(auth.user);
  }

  window.AdminShell = {
    ready: function () {
      return readyPromise;
    },
    applyRbacHints: applyRbacHints,
    syncUnreadIndicators: syncUnreadIndicators,
    syncMonitoringIndicators: syncMonitoringIndicators,
    syncActiveNavTab: syncActiveNavTab,
    getSocket: function () {
      return _adminSocket;
    },
    ensureSocket: function () {
      return _adminSocket ? Promise.resolve(_adminSocket) : initAdminRealtimeSocket(window.Admin?.currentUser || null);
    },
    subscribeRealtime: function (callback) {
      if (typeof callback !== 'function') return function () {};
      var handler = function (e) {
        callback(e.detail?.event, e.detail?.payload);
      };
      window.addEventListener('geeooh:realtime', handler);
      return function () {
        window.removeEventListener('geeooh:realtime', handler);
      };
    }
  };

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', initShell);
  } else {
    initShell();
  }
})(window);
