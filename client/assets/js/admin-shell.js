/**
 * admin-shell.js - Unified Admin Navigation, Drawer/Collapse Shell, Auth Guard, RBAC & Live Theme Sync
 */
(function (window) {
  'use strict';

  var rawPage = (window.location.pathname.split('/').pop() || 'dashboard.html').toLowerCase();
  var currentPage = rawPage.endsWith('.html') ? rawPage : rawPage + '.html';
  var currentTab = (new URLSearchParams(window.location.search).get('tab') || '').toLowerCase();

  var NAV_SECTIONS = [
    {
      title: 'Overview',
      items: [
        { href: './dashboard.html', page: 'dashboard.html', icon: 'dashboard', label: 'Dashboard' },
        { href: './assistant.html', page: 'assistant.html', icon: 'neurology', label: 'AI Copilot' }
      ]
    },
    {
      title: 'Content',
      items: [
        { href: './settings.html?tab=hero', page: 'settings.html', tab: 'hero', icon: 'web', label: 'Website Content' },
        { href: './projects.html', page: 'projects.html', icon: 'deployed_code', label: 'Projects' },
        { href: './blog.html', page: 'blog.html', icon: 'edit_note', label: 'Blog' },
        { href: './skills.html', page: 'skills.html', icon: 'trophy', label: 'Skills' },
        { href: './experience.html', page: 'experience.html', icon: 'work_history', label: 'Experience' },
        { href: './settings.html?tab=media', page: 'settings.html', tab: 'media', icon: 'perm_media', label: 'Media & Résumé' }
      ]
    },
    {
      title: 'Engagement',
      items: [
        { href: './messages.html', page: 'messages.html', icon: 'chat', label: 'Messages', badgeId: 'messageBadge' },
        { href: './testimonials.html', page: 'testimonials.html', icon: 'reviews', label: 'Testimonials' },
        { href: './newsletter.html', page: 'newsletter.html', icon: 'mark_email_unread', label: 'Newsletter' }
      ]
    },
    {
      title: 'System & Access',
      items: [
        { href: './themes.html', page: 'themes.html', icon: 'palette', label: 'Themes' },
        { href: './settings.html?tab=general', page: 'settings.html', tab: 'general', icon: 'tune', label: 'Site & Settings' },
        { href: './settings.html?tab=contact', page: 'settings.html', tab: 'contact', icon: 'hub', label: 'Contact & Socials' },
        { href: './settings.html?tab=team', page: 'settings.html', tab: 'team', icon: 'admin_panel_settings', label: 'Users & RBAC' },
        { href: './settings.html?tab=audit', page: 'settings.html', tab: 'audit', icon: 'history', label: 'Activity Logs' },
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
        '<a href="./dashboard.html">Admin</a>' +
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
          window.setTheme(next, true, rect.left + rect.width / 2, rect.top + rect.height / 2);
        }
      });
    });

    // Unread messages pill link in header actions
    if (!actions.querySelector('#topbarUnreadLink') && currentPage !== 'messages.html') {
      var pill = document.createElement('a');
      pill.href = './messages.html';
      pill.id = 'topbarUnreadLink';
      pill.className = 'topbar-unread-pill';
      pill.style.display = 'none';
      pill.title = 'Unread visitor messages';
      pill.innerHTML =
        '<span class="material-symbols-outlined">mark_chat_unread</span>' +
        '<span id="topbarUnreadCount">0</span>';
      actions.insertBefore(pill, actions.firstChild);
    }

    // 6-accent palette bar in header actions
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
    var nameEl = document.getElementById('userName');
    var roleEl = document.getElementById('userRole');
    var avatarEl = document.getElementById('userAvatar');
    if (nameEl && user?.name) nameEl.textContent = user.name;
    if (roleEl) roleEl.textContent = role.charAt(0).toUpperCase() + role.slice(1);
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

  var resolveReady;
  var readyPromise = new Promise(function (resolve) {
    resolveReady = resolve;
  });

  async function initShell() {
    renderUnifiedSidebarNav();
    ensureShellControls();
    injectHeaderControls();

    if (!window.Admin || typeof window.Admin.verifyAuth !== 'function') {
      resolveReady(null);
      return;
    }

    var auth = await window.Admin.verifyAuth();
    if (!auth || !auth.authenticated) {
      window.location.href = '/pages/admin/login.html';
      return;
    }

    window.Admin.currentUser = auth.user;
    applyRbacHints(auth.user);

    try {
      var statsRes = await window.api.getAdminStats();
      syncUnreadIndicators(statsRes?.stats?.unreadMessages || 0);
    } catch (_) {}

    resolveReady(auth.user);
  }

  window.AdminShell = {
    ready: function () {
      return readyPromise;
    },
    applyRbacHints: applyRbacHints,
    syncUnreadIndicators: syncUnreadIndicators,
    syncActiveNavTab: syncActiveNavTab
  };

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', initShell);
  } else {
    initShell();
  }
})(window);
