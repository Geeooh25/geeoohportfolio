/**
 * admin-themes.js - Theme Management Studio Controller
 */
(function () {
  'use strict';

  var themes = [];
  var defaultAccent = '';
  var defaultThemeMode = 'dark';
  var currentFilter = 'all';
  var previewSlug = '';
  var previewMode = 'dark';
  var currentUser = null;

  function resolveDefaultAccentFromThemes(list, preferred) {
    var arr = Array.isArray(list) ? list : [];
    var selectable = arr.filter(function (t) { return t && (t.isActive !== false || t.isDefault); });
    var cleanPref = preferred === 'green' ? 'emerald' : String(preferred || '').trim().toLowerCase();
    if (cleanPref && selectable.some(function (t) { return t.slug === cleanPref; })) return cleanPref;
    var def = selectable.find(function (t) { return t.isDefault; }) || selectable[0] || arr[0];
    return (def && def.slug) || cleanPref || '';
  }

  function esc(s) {
    return window.Admin ? window.Admin.escapeHTML(s) : String(s || '');
  }

  function safeHex(val) {
    var s = String(val || '').trim();
    return /^#[0-9a-fA-F]{6}$/.test(s) ? s.toUpperCase() : '';
  }

  function hexToRgba(hex, alpha) {
    var clean = safeHex(hex) || '#FF6B00';
    var num = parseInt(clean.slice(1), 16);
    var r = (num >> 16) & 255;
    var g = (num >> 8) & 255;
    var b = num & 255;
    return 'rgba(' + r + ', ' + g + ', ' + b + ', ' + alpha + ')';
  }

  function syncGlobalThemeRegistry() {
    if (typeof window.applyCustomThemeRegistry === 'function') {
      window.applyCustomThemeRegistry(themes, defaultAccent, defaultThemeMode);
    }
  }

  function updateSummaryBar() {
    var active = themes.find(function (t) { return t.isDefault || t.slug === defaultAccent; }) || themes[0];
    var dot = document.getElementById('activeThemeDot');
    var title = document.getElementById('activeThemeTitle');
    var sub = document.getElementById('activeThemeSubtitle');
    var modeSel = document.getElementById('siteDefaultModeSelect');

    if (active) {
      var p = (active.tokens && active.tokens.primary) || '#FF6B00';
      var sec = (active.tokens && active.tokens.secondary) || p;
      if (dot) dot.style.background = 'linear-gradient(135deg, ' + p + ', ' + sec + ')';
      if (title) title.textContent = active.name + ' (' + active.slug + ') · Active Site Default';
      if (sub) {
        sub.textContent =
          'Primary ' + p + ' · ' +
          themes.filter(function (t) { return t.isActive !== false; }).length + ' of ' + themes.length +
          ' themes visible in public palette switcher.';
      }
    }
    if (modeSel) {
      modeSel.value = defaultThemeMode === 'light' ? 'light' : 'dark';
    }
  }

  function updatePreviewStage(themeObj) {
    var t = themeObj || themes.find(function (x) { return x.slug === previewSlug; }) || themes[0];
    if (!t) return;
    previewSlug = t.slug;

    var stage = document.getElementById('themePreviewStage');
    var nameEl = document.getElementById('previewThemeName');
    var slugEl = document.getElementById('previewThemeSlug');
    var hexEl = document.getElementById('previewHexLabel');
    var activateBtn = document.getElementById('activatePreviewedBtn');

    var tokens = t.tokens || {};
    var p = safeHex(tokens.primary) || '#FF6B00';
    var sec = safeHex(tokens.secondary) || p;

    if (nameEl) nameEl.textContent = t.name + (t.isDefault ? ' (Default)' : '');
    if (slugEl) slugEl.textContent = t.slug + (t.isBuiltIn ? ' · built-in preset' : ' · custom theme');
    if (hexEl) hexEl.textContent = p;

    if (stage) {
      stage.classList.toggle('is-light-preview', previewMode === 'light');
      stage.style.setProperty('--preview-primary', p);
      stage.style.setProperty('--preview-secondary', sec);
      stage.style.setProperty('--preview-soft', hexToRgba(p, 0.16));
      stage.style.setProperty('--preview-border', hexToRgba(p, 0.36));
      stage.style.setProperty('--preview-bg', safeHex(tokens.darkBg) || '#0B0F19');
      stage.style.setProperty('--preview-surface', safeHex(tokens.darkSurface) || '#111827');
      stage.style.setProperty('--preview-light-bg', safeHex(tokens.lightBg) || '#F8FAFC');
      stage.style.setProperty('--preview-light-surface', safeHex(tokens.lightSurface) || '#FFFFFF');
    }

    if (activateBtn) {
      activateBtn.disabled = t.isDefault || (currentUser && currentUser.role !== 'admin');
      activateBtn.innerHTML = t.isDefault
        ? '<span class="material-symbols-outlined">verified</span><span>Currently Active Site Default</span>'
        : '<span class="material-symbols-outlined">check_circle</span><span>Activate "' + esc(t.name) + '" as Site Default</span>';
    }
  }

  function renderThemesGrid() {
    var grid = document.getElementById('themesGrid');
    if (!grid) return;

    var list = themes.filter(function (t) {
      if (currentFilter === 'active') return t.isActive !== false || t.isDefault;
      if (currentFilter === 'custom') return !t.isBuiltIn;
      if (currentFilter === 'builtin') return Boolean(t.isBuiltIn);
      return true;
    });

    if (!list.length) {
      grid.innerHTML = '<div class="activity-empty span-full">No themes match this filter. Create a custom theme to get started.</div>';
      return;
    }

    var isAdmin = !currentUser || currentUser.role === 'admin';

    grid.innerHTML = list.map(function (t) {
      var p = (t.tokens && t.tokens.primary) || '#FF6B00';
      var sec = (t.tokens && t.tokens.secondary) || p;
      var hov = (t.tokens && t.tokens.hover) || p;
      var statusLabel = t.isDefault
        ? 'Site Default'
        : t.isActive === false
          ? 'Hidden'
          : (t.isBuiltIn ? 'Preset' : 'Custom');

      return (
        '<article class="theme-card' + (t.isDefault ? ' is-default' : '') + (t.isActive === false ? ' is-inactive' : '') + '" data-id="' + esc(t._id) + '">' +
          '<div class="theme-card-head">' +
            '<div>' +
              '<h3 class="theme-card-title">' + esc(t.name) + '</h3>' +
              '<div class="theme-card-slug">' + esc(t.slug) + '</div>' +
            '</div>' +
            '<span class="theme-card-status">' + esc(statusLabel) + '</span>' +
          '</div>' +
          '<p class="theme-card-desc">' + esc(t.description || 'Custom palette configured for portfolio & admin surfaces.') + '</p>' +
          '<div class="theme-swatch-strip">' +
            '<div class="theme-swatch-item">' +
              '<div class="theme-swatch-color" style="background:' + esc(p) + ';"></div>' +
              '<div class="theme-swatch-meta"><span>Pri</span><span>' + esc(p) + '</span></div>' +
            '</div>' +
            '<div class="theme-swatch-item">' +
              '<div class="theme-swatch-color" style="background:' + esc(sec) + ';"></div>' +
              '<div class="theme-swatch-meta"><span>Sec</span><span>' + esc(sec) + '</span></div>' +
            '</div>' +
            '<div class="theme-swatch-item">' +
              '<div class="theme-swatch-color" style="background:' + esc(hov) + ';"></div>' +
              '<div class="theme-swatch-meta"><span>Hov</span><span>' + esc(hov) + '</span></div>' +
            '</div>' +
          '</div>' +
          '<div class="theme-card-actions">' +
            '<button type="button" class="btn-admin-sm js-preview-theme" data-slug="' + esc(t.slug) + '">' +
              '<span class="material-symbols-outlined">visibility</span><span>Preview</span>' +
            '</button>' +
            (t.isDefault
              ? '<button type="button" class="btn-admin-sm active" disabled><span class="material-symbols-outlined">verified</span><span>Active</span></button>'
              : '<button type="button" class="btn-admin-sm js-activate-theme" data-id="' + esc(t._id) + '"' + (isAdmin ? '' : ' disabled') + '>Activate</button>'
            ) +
            '<button type="button" class="btn-icon-action js-edit-theme" data-id="' + esc(t._id) + '" title="Edit Theme Tokens"' + (isAdmin ? '' : ' disabled') + '>' +
              '<span class="material-symbols-outlined">edit</span>' +
            '</button>' +
            '<button type="button" class="btn-icon-action js-dup-theme" data-id="' + esc(t._id) + '" title="Duplicate Theme"' + (isAdmin ? '' : ' disabled') + '>' +
              '<span class="material-symbols-outlined">content_copy</span>' +
            '</button>' +
            (t.isBuiltIn
              ? '<button type="button" class="btn-icon-action js-reset-theme" data-id="' + esc(t._id) + '" title="Reset Preset to Default"' + (isAdmin ? '' : ' disabled') + '><span class="material-symbols-outlined">restart_alt</span></button>'
              : (!t.isDefault
                  ? '<button type="button" class="btn-icon-action danger js-del-theme" data-id="' + esc(t._id) + '" title="Delete Custom Theme"' + (isAdmin ? '' : ' disabled') + '><span class="material-symbols-outlined">delete</span></button>'
                  : '')
            ) +
          '</div>' +
        '</article>'
      );
    }).join('');
  }

  async function loadThemes() {
    var grid = document.getElementById('themesGrid');
    if (grid) grid.innerHTML = '<div class="activity-empty span-full">Loading themes...</div>';
    try {
      var res = await window.api.getAdminThemes();
      if (res && res.success) {
        themes = res.themes || [];
        defaultAccent = resolveDefaultAccentFromThemes(themes, res.defaultAccent);
        defaultThemeMode = res.defaultThemeMode || 'dark';
        if (!previewSlug || !themes.some(function (t) { return t.slug === previewSlug && (t.isActive !== false || t.isDefault); })) {
          previewSlug = defaultAccent;
        }
        syncGlobalThemeRegistry();
        updateSummaryBar();
        renderThemesGrid();
        updatePreviewStage();
      } else if (grid) {
        grid.innerHTML = '<div class="activity-empty span-full">' + esc((res && res.message) || 'Could not load themes.') + '</div>';
      }
    } catch (err) {
      if (grid) grid.innerHTML = '<div class="activity-empty span-full">' + esc(err.message || 'Could not load themes.') + '</div>';
      window.Admin.showToast(err.message || 'Could not load themes', 'error');
    }
  }

  function syncColorInputPair(pickerId, textId, value, defaultHex) {
    var picker = document.getElementById(pickerId);
    var text = document.getElementById(textId);
    var valid = safeHex(value);
    if (text) text.value = valid || (defaultHex ? '' : '');
    if (picker) picker.value = valid || defaultHex || '#FF6B00';
  }

  function bindColorPair(pickerId, textId) {
    var picker = document.getElementById(pickerId);
    var text = document.getElementById(textId);
    if (!picker || !text) return;
    picker.addEventListener('input', function () {
      text.value = picker.value.toUpperCase();
    });
    text.addEventListener('input', function () {
      var v = safeHex(text.value);
      if (v) picker.value = v;
    });
  }

  function openModal(theme, isDuplicate) {
    var modal = document.getElementById('themeModal');
    var form = document.getElementById('themeForm');
    if (!modal || !form) return;
    form.reset();

    var isEdit = Boolean(theme && !isDuplicate);
    document.getElementById('themeModalTitle').textContent = isEdit
      ? 'Edit Theme: ' + theme.name
      : isDuplicate
        ? 'Duplicate Theme: ' + theme.name
        : 'Create Custom Theme';

    document.getElementById('themeEditId').value = isEdit ? theme._id : '';
    document.getElementById('themeName').value = isEdit
      ? theme.name
      : isDuplicate
        ? theme.name + ' Copy'
        : '';
    var slugEl = document.getElementById('themeSlug');
    slugEl.value = isEdit ? theme.slug : (isDuplicate ? theme.slug + '-copy' : '');
    slugEl.disabled = isEdit;

    document.getElementById('themeDesc').value = theme ? (theme.description || '') : '';

    var tk = (theme && theme.tokens) || {};
    syncColorInputPair('themePrimaryPicker', 'themePrimaryHex', tk.primary || '#FF6B00', '#FF6B00');
    if (!isEdit && !theme) document.getElementById('themePrimaryHex').value = '#FF6B00';
    syncColorInputPair('themeSecondaryPicker', 'themeSecondaryHex', tk.secondary || '#FF8C42', '#FF8C42');
    if (!isEdit && !theme) document.getElementById('themeSecondaryHex').value = '#FF8C42';
    syncColorInputPair('themeHoverPicker', 'themeHoverHex', tk.hover || '#E65100', '#E65100');
    if (!isEdit && !theme) document.getElementById('themeHoverHex').value = '#E65100';

    syncColorInputPair('themeDarkBgPicker', 'themeDarkBg', tk.darkBg || '', '#0B0F19');
    syncColorInputPair('themeDarkSurfacePicker', 'themeDarkSurface', tk.darkSurface || '', '#111827');
    syncColorInputPair('themeLightBgPicker', 'themeLightBg', tk.lightBg || '', '#F8FAFC');
    syncColorInputPair('themeLightSurfacePicker', 'themeLightSurface', tk.lightSurface || '', '#FFFFFF');

    var activeCb = document.getElementById('themeIsActive');
    activeCb.checked = theme ? (theme.isActive !== false) : true;
    activeCb.disabled = Boolean(isEdit && theme.isDefault);

    var defCb = document.getElementById('themeMakeDefault');
    defCb.checked = Boolean(isEdit && theme.isDefault);

    var delBtn = document.getElementById('deleteThemeModalBtn');
    if (delBtn) {
      delBtn.classList.toggle('is-hidden', !(isEdit && !theme.isBuiltIn && !theme.isDefault));
    }

    modal.classList.add('open');
  }

  function closeModal() {
    var modal = document.getElementById('themeModal');
    if (modal) modal.classList.remove('open');
  }

  async function activateThemeById(idOrSlug, triggerBtn) {
    window.Admin.setButtonBusy(triggerBtn, true, 'Activating...');
    try {
      var res = await window.api.activateAdminTheme(idOrSlug);
      if (res && res.success) {
        if (res.theme) {
          var nextSlug = res.theme.slug;
          var replaced = false;
          themes = themes.map(function (t) {
            if (t._id === res.theme._id || t.slug === nextSlug) {
              replaced = true;
              return res.theme;
            }
            return Object.assign({}, t, { isDefault: false });
          });
          if (!replaced) themes.push(res.theme);
          defaultAccent = nextSlug;
        } else {
          defaultAccent = idOrSlug;
        }
        localStorage.setItem('portfolio_server_accent', defaultAccent);
        localStorage.removeItem('portfolio_accent_user_set');
        syncGlobalThemeRegistry();
        if (typeof window.setAccent === 'function') {
          window.setAccent(defaultAccent, false);
        }
        window.Admin.showToast('Site theme activated: ' + ((res.theme && res.theme.name) || defaultAccent), 'success');
        await loadThemes();
      } else {
        window.Admin.showToast((res && res.message) || 'Could not activate theme', 'error');
      }
    } catch (err) {
      window.Admin.showToast(err.message || 'Could not activate theme', 'error');
    } finally {
      window.Admin.setButtonBusy(triggerBtn, false);
    }
  }

  async function resetThemeDefaults(idOrSlug, triggerBtn) {
    var isAll = !idOrSlug || idOrSlug === 'all';
    var target = !isAll ? themes.find(function (t) { return t._id === idOrSlug || t.slug === idOrSlug; }) : null;
    var ok = await window.Admin.confirm({
      title: isAll ? 'Reset All Default Themes' : 'Reset Theme Preset',
      message: isAll
        ? 'Restore all built-in theme presets, visitor mode (dark), and default orange accent?'
        : 'Reset "' + (target ? target.name : idOrSlug) + '" back to its built-in default colors?',
      confirmLabel: 'Reset to Default',
      dangerous: true
    });
    if (!ok) return;

    window.Admin.setButtonBusy(triggerBtn, true);
    try {
      var res = await window.api.resetAdminTheme(isAll ? 'all' : idOrSlug);
      if (res && res.success) {
        await loadThemes();
        if (isAll || defaultAccent === (target && target.slug)) {
          localStorage.setItem('portfolio_server_accent', defaultAccent);
          localStorage.removeItem('portfolio_accent_user_set');
          if (typeof window.setAccent === 'function') window.setAccent(defaultAccent, false);
          if (isAll && typeof window.setTheme === 'function') window.setTheme(defaultThemeMode, false);
        }
        window.Admin.showToast(res.message || 'Theme defaults restored', 'success');
      } else {
        window.Admin.showToast((res && res.message) || 'Could not reset theme', 'error');
      }
    } catch (err) {
      window.Admin.showToast(err.message || 'Could not reset theme', 'error');
    } finally {
      window.Admin.setButtonBusy(triggerBtn, false);
    }
  }

  async function deleteThemeById(id, triggerBtn) {
    var target = themes.find(function (t) { return t._id === id; });
    var label = target ? target.name : 'this custom theme';
    var deletedSlug = target ? target.slug : '';
    var ok = await window.Admin.confirm({
      title: 'Delete Custom Theme',
      message: 'Delete "' + label + '" permanently?',
      confirmLabel: 'Delete Theme',
      dangerous: true
    });
    if (!ok) return;

    var storedAccentBefore = '';
    try {
      storedAccentBefore = localStorage.getItem('portfolio_accent') ||
                           localStorage.getItem('geeooh_accent') ||
                           localStorage.getItem('admin_accent') || '';
    } catch (_) {}
    var viewedBefore = document.documentElement.getAttribute('data-accent') || '';

    window.Admin.setButtonBusy(triggerBtn, true);
    try {
      var res = await window.api.deleteAdminTheme(id);
      if (res && res.success) {
        window.Admin.showToast('Theme deleted.', 'success');
        closeModal();
        if (deletedSlug && (storedAccentBefore === deletedSlug || viewedBefore === deletedSlug || previewSlug === deletedSlug)) {
          try {
            localStorage.removeItem('portfolio_accent_user_set');
            localStorage.removeItem('portfolio_active_theme_snapshot_v1');
          } catch (_) {}
        }
        await loadThemes();
        var fallbackAccent = resolveDefaultAccentFromThemes(themes, res.defaultAccent || defaultAccent);
        if (fallbackAccent) {
          defaultAccent = fallbackAccent;
          try {
            localStorage.setItem('portfolio_server_accent', fallbackAccent);
          } catch (_) {}
          var viewedAfter = document.documentElement.getAttribute('data-accent') || '';
          if (deletedSlug && (storedAccentBefore === deletedSlug || viewedBefore === deletedSlug || viewedAfter === deletedSlug || !viewedAfter)) {
            try {
              localStorage.removeItem('portfolio_accent_user_set');
              localStorage.removeItem('portfolio_active_theme_snapshot_v1');
            } catch (_) {}
            if (typeof window.setAccent === 'function') {
              window.setAccent(fallbackAccent, false);
            }
          }
        }
      } else {
        window.Admin.showToast((res && res.message) || 'Could not delete theme', 'error');
      }
    } catch (err) {
      window.Admin.showToast(err.message || 'Could not delete theme', 'error');
    } finally {
      window.Admin.setButtonBusy(triggerBtn, false);
    }
  }

  function bindEvents() {
    document.querySelectorAll('#themeFilterTabs .admin-tab-btn').forEach(function (btn) {
      btn.addEventListener('click', function () {
        document.querySelectorAll('#themeFilterTabs .admin-tab-btn').forEach(function (b) { b.classList.remove('active'); });
        btn.classList.add('active');
        currentFilter = btn.getAttribute('data-filter') || 'all';
        renderThemesGrid();
      });
    });

    var newBtn = document.getElementById('newThemeBtn');
    if (newBtn) newBtn.addEventListener('click', function () { openModal(null, false); });

    document.getElementById('closeThemeModal').addEventListener('click', closeModal);
    document.getElementById('cancelThemeModal').addEventListener('click', closeModal);

    document.getElementById('clearSurfaceBtn').addEventListener('click', function () {
      ['themeDarkBg', 'themeDarkSurface', 'themeLightBg', 'themeLightSurface'].forEach(function (id) {
        var el = document.getElementById(id);
        if (el) el.value = '';
      });
    });

    bindColorPair('themePrimaryPicker', 'themePrimaryHex');
    bindColorPair('themeSecondaryPicker', 'themeSecondaryHex');
    bindColorPair('themeHoverPicker', 'themeHoverHex');
    bindColorPair('themeDarkBgPicker', 'themeDarkBg');
    bindColorPair('themeDarkSurfacePicker', 'themeDarkSurface');
    bindColorPair('themeLightBgPicker', 'themeLightBg');
    bindColorPair('themeLightSurfacePicker', 'themeLightSurface');

    var pDark = document.getElementById('previewDarkBtn');
    var pLight = document.getElementById('previewLightBtn');
    if (pDark && pLight) {
      pDark.addEventListener('click', function () {
        previewMode = 'dark';
        pDark.classList.add('active');
        pLight.classList.remove('active');
        updatePreviewStage();
      });
      pLight.addEventListener('click', function () {
        previewMode = 'light';
        pLight.classList.add('active');
        pDark.classList.remove('active');
        updatePreviewStage();
      });
    }

    var resetAllBtn = document.getElementById('resetAllThemesBtn');
    if (resetAllBtn) resetAllBtn.addEventListener('click', function () { resetThemeDefaults('all', this); });

    var activatePrevBtn = document.getElementById('activatePreviewedBtn');
    if (activatePrevBtn) {
      activatePrevBtn.addEventListener('click', function () {
        var t = themes.find(function (x) { return x.slug === previewSlug; });
        if (t && !t.isDefault) activateThemeById(t._id, this);
      });
    }

    var modeSel = document.getElementById('siteDefaultModeSelect');
    if (modeSel) {
      modeSel.addEventListener('change', async function () {
        var nextMode = modeSel.value === 'light' ? 'light' : 'dark';
        modeSel.disabled = true;
        try {
          var res = await window.api.updateSettings({ defaultTheme: nextMode });
          if (res && res.success) {
            defaultThemeMode = nextMode;
            window.Admin.showToast('Default visitor mode set to ' + nextMode + '.', 'success');
          } else {
            modeSel.value = defaultThemeMode;
            window.Admin.showToast((res && res.message) || 'Failed to update default mode', 'error');
          }
        } catch (err) {
          modeSel.value = defaultThemeMode;
          window.Admin.showToast(err.message || 'Failed to update default mode', 'error');
        } finally {
          modeSel.disabled = false;
        }
      });
    }

    document.getElementById('themesGrid').addEventListener('click', function (e) {
      var prev = e.target.closest('.js-preview-theme');
      if (prev) {
        var sl = prev.getAttribute('data-slug');
        var found = themes.find(function (t) { return t.slug === sl; });
        if (found) {
          updatePreviewStage(found);
          if (typeof window.setAccent === 'function') window.setAccent(found.slug, true);
        }
        return;
      }

      var act = e.target.closest('.js-activate-theme');
      if (act) {
        activateThemeById(act.getAttribute('data-id'), act);
        return;
      }

      var edit = e.target.closest('.js-edit-theme');
      if (edit) {
        var t = themes.find(function (x) { return x._id === edit.getAttribute('data-id'); });
        if (t) openModal(t, false);
        return;
      }

      var dup = e.target.closest('.js-dup-theme');
      if (dup) {
        var src = themes.find(function (x) { return x._id === dup.getAttribute('data-id'); });
        if (src) openModal(src, true);
        return;
      }

      var rst = e.target.closest('.js-reset-theme');
      if (rst) {
        resetThemeDefaults(rst.getAttribute('data-id'), rst);
        return;
      }

      var del = e.target.closest('.js-del-theme');
      if (del) {
        deleteThemeById(del.getAttribute('data-id'), del);
      }
    });

    document.getElementById('deleteThemeModalBtn').addEventListener('click', function () {
      var id = document.getElementById('themeEditId').value;
      if (id) deleteThemeById(id, this);
    });

    document.getElementById('themeForm').addEventListener('submit', async function (e) {
      e.preventDefault();
      var editId = document.getElementById('themeEditId').value;
      var payload = {
        name: document.getElementById('themeName').value.trim(),
        slug: document.getElementById('themeSlug').value.trim() || undefined,
        description: document.getElementById('themeDesc').value.trim(),
        primary: document.getElementById('themePrimaryHex').value.trim(),
        secondary: document.getElementById('themeSecondaryHex').value.trim(),
        hover: document.getElementById('themeHoverHex').value.trim(),
        darkBg: document.getElementById('themeDarkBg').value.trim(),
        darkSurface: document.getElementById('themeDarkSurface').value.trim(),
        lightBg: document.getElementById('themeLightBg').value.trim(),
        lightSurface: document.getElementById('themeLightSurface').value.trim(),
        isActive: document.getElementById('themeIsActive').checked,
        isDefault: document.getElementById('themeMakeDefault').checked
      };

      var submitBtn = e.target.querySelector('button[type="submit"]');
      window.Admin.setButtonBusy(submitBtn, true, 'Saving...');
      try {
        var res = editId
          ? await window.api.updateAdminTheme(editId, payload)
          : await window.api.createAdminTheme(payload);

        if (res && res.success) {
          window.Admin.showToast(editId ? 'Theme updated.' : 'Custom theme created.', 'success');
          closeModal();
          var storedAccentBefore = '';
          try {
            storedAccentBefore = localStorage.getItem('portfolio_accent') ||
                                 localStorage.getItem('geeooh_accent') ||
                                 localStorage.getItem('admin_accent') || '';
          } catch (_) {}
          var viewedBefore = document.documentElement.getAttribute('data-accent') || '';

          if (res.theme) {
            var savedTheme = res.theme;
            var foundIdx = themes.findIndex(function (t) { return t._id === savedTheme._id || t.slug === savedTheme.slug; });
            if (payload.isDefault) {
              themes = themes.map(function (t) { return Object.assign({}, t, { isDefault: false }); });
              defaultAccent = savedTheme.slug;
            }
            if (foundIdx >= 0) themes[foundIdx] = savedTheme;
            else themes.push(savedTheme);
            if (savedTheme.isActive !== false || savedTheme.isDefault) {
              previewSlug = savedTheme.slug;
            }
            syncGlobalThemeRegistry();
          }
          await loadThemes();
          var currentViewed = document.documentElement.getAttribute('data-accent') || '';
          var savedSlug = res.theme && res.theme.slug;
          var isDeactivatedNow = Boolean(res.theme && res.theme.isActive === false && !res.theme.isDefault);
          if (res.theme && isDeactivatedNow && (currentViewed === savedSlug || viewedBefore === savedSlug || storedAccentBefore === savedSlug)) {
            var fallbackAccent = resolveDefaultAccentFromThemes(themes, res.defaultAccent || defaultAccent);
            try {
              localStorage.removeItem('portfolio_accent_user_set');
              localStorage.removeItem('portfolio_active_theme_snapshot_v1');
              if (fallbackAccent) localStorage.setItem('portfolio_server_accent', fallbackAccent);
            } catch (_) {}
            if (fallbackAccent && typeof window.setAccent === 'function') {
              window.setAccent(fallbackAccent, false);
            }
          } else if (res.theme && !isDeactivatedNow && (payload.isDefault || currentViewed === savedSlug)) {
            if (payload.isDefault) {
              try {
                localStorage.setItem('portfolio_server_accent', savedSlug);
                localStorage.removeItem('portfolio_accent_user_set');
              } catch (_) {}
            }
            if (typeof window.setAccent === 'function') {
              window.setAccent(savedSlug, !payload.isDefault);
            }
          }
        } else {
          window.Admin.showToast((res && res.message) || 'Could not save theme', 'error');
        }
      } catch (err) {
        window.Admin.showToast(err.message || 'Could not save theme', 'error');
      } finally {
        window.Admin.setButtonBusy(submitBtn, false);
      }
    });
  }

  document.addEventListener('DOMContentLoaded', async function () {
    currentUser = await window.AdminShell.ready();
    if (!currentUser) return;
    bindEvents();
    await loadThemes();
    if (window.AdminShell && typeof window.AdminShell.subscribeRealtime === 'function') {
      var _themeRtTimer = null;
      window.AdminShell.subscribeRealtime(function (evName, payload) {
        if (evName !== 'cms:updated') return;
        var dom = String((payload && payload.domain) || '').toLowerCase();
        if (dom && dom !== 'themes' && dom !== 'settings') return;
        if (document.getElementById('themeModal')?.classList.contains('open')) return;
        clearTimeout(_themeRtTimer);
        _themeRtTimer = setTimeout(function () { loadThemes().catch(function () {}); }, 250);
      });
    }
  });
})();
