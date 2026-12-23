(function () {
  'use strict';

  const esc = (v) => (window.Admin ? window.Admin.escapeHTML(v) : String(v || ''));
  const iconLib = window.GeeoohMaterialIcons || {
    CATEGORIES: [{ id: 'all', label: 'All' }],
    ICONS: [{ name: 'code', label: 'Code', category: 'code', keywords: 'code' }],
    sanitize: (v, fb = 'code') => String(v || fb).replace(/[^a-z0-9_]/gi, '').toLowerCase() || fb,
    findByName: () => null
  };

  let allSkills = [];
  let activeCat = 'all';
  let currentRole = 'admin';
  let iconFilterCat = 'all';
  let iconSearchQuery = '';
  let modalDirty = false;

  function sanitizeIcon(raw) {
    return iconLib.sanitize(raw, 'code');
  }

  function syncSelectedIconUI(rawName, { updateInput = true } = {}) {
    const clean = sanitizeIcon(rawName);
    const meta = typeof iconLib.findByName === 'function' ? iconLib.findByName(clean) : null;
    const glyphEl = document.getElementById('skillIconPreviewGlyph');
    const codeEl = document.getElementById('skillIconCodeLabel');
    const titleEl = document.getElementById('skillIconTitleLabel');
    const inputEl = document.getElementById('skillIcon');

    if (glyphEl) glyphEl.textContent = clean;
    if (codeEl) codeEl.textContent = clean;
    if (titleEl) titleEl.textContent = meta ? meta.label : clean.replace(/_/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase());
    if (updateInput && inputEl) inputEl.value = clean;

    document.querySelectorAll('#skillIconGrid .icon-picker-item').forEach((btn) => {
      const selected = btn.getAttribute('data-icon') === clean;
      btn.classList.toggle('is-selected', selected);
      btn.setAttribute('aria-selected', String(selected));
    });
  }

  function renderIconCategories() {
    const wrap = document.getElementById('skillIconCats');
    if (!wrap) return;
    wrap.innerHTML = (iconLib.CATEGORIES || [])
      .map(
        (cat) => `
          <button type="button" class="icon-picker-cat-btn ${cat.id === iconFilterCat ? 'active' : ''}" data-icon-cat="${esc(cat.id)}" role="tab" aria-selected="${cat.id === iconFilterCat ? 'true' : 'false'}">
            ${esc(cat.label)}
          </button>
        `
      )
      .join('');
  }

  function renderIconGrid() {
    const grid = document.getElementById('skillIconGrid');
    if (!grid) return;
    const selectedName = sanitizeIcon(document.getElementById('skillIcon')?.value || 'code');
    const q = iconSearchQuery.trim().toLowerCase();

    const filtered = (iconLib.ICONS || []).filter((item) => {
      if (iconFilterCat !== 'all' && item.category !== iconFilterCat) return false;
      if (!q) return true;
      return `${item.name} ${item.label} ${item.keywords || ''} ${item.category}`.toLowerCase().includes(q);
    });

    if (!filtered.length) {
      grid.innerHTML = `<div class="icon-picker-empty">No preset icons match "${esc(iconSearchQuery)}". You can still type a valid Material Symbol name above.</div>`;
      return;
    }

    grid.innerHTML = filtered
      .map((item) => {
        const isSelected = item.name === selectedName;
        return `
          <button type="button" class="icon-picker-item ${isSelected ? 'is-selected' : ''}" data-icon="${esc(item.name)}" role="option" aria-selected="${isSelected ? 'true' : 'false'}" title="${esc(item.label)} (${esc(item.name)})">
            <span class="material-symbols-outlined" aria-hidden="true">${esc(item.name)}</span>
            <span class="icon-picker-item-label">${esc(item.label)}</span>
          </button>
        `;
      })
      .join('');
  }

  async function loadSkills() {
    try {
      const res = await window.api.getAdminSkills();
      allSkills = res?.success && Array.isArray(res.skills) ? res.skills : [];
      renderGrid();
    } catch (err) {
      allSkills = [];
      const grid = document.getElementById('skillsGrid');
      if (grid) grid.innerHTML = `<div class="activity-empty">${esc(err.message || 'Unable to load skills.')}</div>`;
      window.Admin.showToast(err.message || 'Unable to load skills', 'error');
    }
  }

  function renderGrid() {
    const grid = document.getElementById('skillsGrid');
    if (!grid) return;
    const list = allSkills.filter((s) => activeCat === 'all' || s.category === activeCat);
    if (!list.length) {
      grid.innerHTML = '<div class="activity-empty">No skills in this category.</div>';
      return;
    }
    const canEdit = currentRole !== 'viewer';
    grid.innerHTML = list
      .map((s) => {
        const pct = Math.min(100, Math.max(1, Number(s.level || 0)));
        const isVisible = s.visible !== false;
        const iconName = sanitizeIcon(s.icon);
        const fullIdx = allSkills.findIndex((x) => x._id === s._id);
        return `
          <div class="skill-card-admin ${isVisible ? '' : 'is-hidden-item'}">
            <div class="skill-card-top">
              <div class="skill-card-icon" title="Icon: ${esc(iconName)}">
                <span class="material-symbols-outlined" aria-hidden="true">${esc(iconName)}</span>
              </div>
              <div class="skill-card-info">
                <div class="skill-card-name">${esc(s.name)}</div>
                <div class="skill-card-meta">${esc(s.category || 'other')} · <code>${esc(iconName)}</code></div>
              </div>
              <strong class="skill-card-pct">${pct}%</strong>
            </div>
            <div class="skill-card-level">
              <div class="skill-progress-bar" style="width:${pct}%"></div>
            </div>
            <div class="skill-card-actions">
              <span class="${isVisible ? 'admin-badge-ok' : 'admin-badge-warn'}">${isVisible ? 'Public' : 'Hidden'}</span>
              ${
                canEdit
                  ? `<div class="skill-card-btn-group">
                      <button type="button" class="btn-admin-sm js-move-skill" data-id="${esc(s._id)}" data-dir="-1" title="Move earlier" ${fullIdx <= 0 ? 'disabled' : ''}>↑</button>
                      <button type="button" class="btn-admin-sm js-move-skill" data-id="${esc(s._id)}" data-dir="1" title="Move later" ${fullIdx >= allSkills.length - 1 ? 'disabled' : ''}>↓</button>
                      <button type="button" class="btn-admin-sm js-toggle-skill-vis" data-id="${esc(s._id)}">${isVisible ? 'Hide' : 'Publish'}</button>
                      <button type="button" class="btn-admin-secondary btn-admin-sm js-edit-skill" data-id="${esc(s._id)}">Edit</button>
                    </div>`
                  : ''
              }
            </div>
          </div>
        `;
      })
      .join('');

    grid.querySelectorAll('.js-edit-skill').forEach((btn) => {
      btn.addEventListener('click', () => {
        const s = allSkills.find((x) => x._id === btn.getAttribute('data-id'));
        if (s) openModal(s);
      });
    });

    grid.querySelectorAll('.js-toggle-skill-vis').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const s = allSkills.find((x) => x._id === btn.getAttribute('data-id'));
        if (!s) return;
        const nextVisible = s.visible === false;
        window.Admin.setButtonBusy(btn, true, '...');
        try {
          const res = await window.api.updateSkill(s._id, { visible: nextVisible });
          if (res?.success) {
            window.Admin.showToast(nextVisible ? `"${s.name}" is now public` : `"${s.name}" hidden from portfolio`, 'success');
            await loadSkills();
          } else {
            window.Admin.showToast(res?.message || 'Visibility update failed', 'error');
          }
        } catch (err) {
          window.Admin.showToast(err.message || 'Visibility update failed', 'error');
        } finally {
          window.Admin.setButtonBusy(btn, false);
        }
      });
    });

    grid.querySelectorAll('.js-move-skill').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const id = btn.getAttribute('data-id');
        const dir = Number(btn.getAttribute('data-dir') || 0);
        const idx = allSkills.findIndex((x) => x._id === id);
        const swapIdx = idx + dir;
        if (idx < 0 || swapIdx < 0 || swapIdx >= allSkills.length) return;
        const reordered = allSkills.slice();
        [reordered[idx], reordered[swapIdx]] = [reordered[swapIdx], reordered[idx]];
        window.Admin.setButtonBusy(btn, true);
        try {
          const res = await window.api.reorderSkills(reordered.map((x) => x._id));
          if (res?.success && Array.isArray(res.skills)) {
            allSkills = res.skills;
            renderGrid();
            window.Admin.showToast('Skill order updated', 'success');
          }
        } catch (err) {
          window.Admin.showToast(err.message || 'Reorder failed', 'error');
        } finally {
          window.Admin.setButtonBusy(btn, false);
        }
      });
    });
  }

  function openModal(s = null) {
    document.getElementById('skillForm')?.reset();
    document.getElementById('skillId').value = s?._id || '';
    document.getElementById('skillName').value = s?.name || '';
    document.getElementById('skillCategory').value = s?.category || 'frontend';
    document.getElementById('skillLevel').value = s?.level ?? 85;
    document.getElementById('skillVisible').checked = s ? s.visible !== false : true;

    const initialIcon = sanitizeIcon(s?.icon || 'code');
    iconFilterCat = 'all';
    iconSearchQuery = '';
    const searchEl = document.getElementById('skillIconSearch');
    if (searchEl) searchEl.value = '';
    renderIconCategories();
    renderIconGrid();
    syncSelectedIconUI(initialIcon);

    document.getElementById('skillModalTitle').textContent = s ? `Edit: ${s.name}` : 'Add Skill';
    document.getElementById('deleteSkillBtn')?.classList.toggle('is-hidden', !(s && currentRole === 'admin'));

    const isViewer = currentRole === 'viewer';
    document.querySelectorAll('#skillForm input, #skillForm select').forEach((el) => {
      el.disabled = isViewer;
    });

    modalDirty = false;
    document.getElementById('skillModal')?.classList.add('open');
  }

  async function requestCloseModal() {
    if (modalDirty && currentRole !== 'viewer') {
      const ok = await window.Admin.confirm({
        title: 'Discard Unsaved Changes?',
        message: 'You have unsaved changes to this skill. Leave without saving?',
        confirmLabel: 'Discard Changes',
        dangerous: true
      });
      if (!ok) return;
    }
    modalDirty = false;
    document.getElementById('skillModal')?.classList.remove('open');
  }

  async function init() {
    const user = await window.AdminShell.ready();
    currentRole = user?.role || 'admin';
    await loadSkills();

    renderIconCategories();
    renderIconGrid();

    document.getElementById('skillsCatTabs')?.addEventListener('click', (e) => {
      const btn = e.target.closest('.admin-tab-btn');
      if (!btn) return;
      document.querySelectorAll('#skillsCatTabs .admin-tab-btn').forEach((b) => b.classList.remove('active'));
      btn.classList.add('active');
      activeCat = btn.getAttribute('data-cat') || 'all';
      renderGrid();
    });

    document.getElementById('skillIconCats')?.addEventListener('click', (e) => {
      const btn = e.target.closest('.icon-picker-cat-btn');
      if (!btn) return;
      iconFilterCat = btn.getAttribute('data-icon-cat') || 'all';
      renderIconCategories();
      renderIconGrid();
    });

    document.getElementById('skillIconSearch')?.addEventListener('input', (e) => {
      iconSearchQuery = e.target.value || '';
      renderIconGrid();
    });

    document.getElementById('skillIconGrid')?.addEventListener('click', (e) => {
      if (currentRole === 'viewer') return;
      const btn = e.target.closest('.icon-picker-item');
      if (!btn) return;
      const icon = btn.getAttribute('data-icon');
      if (!icon) return;
      syncSelectedIconUI(icon, { updateInput: true });
      modalDirty = true;
    });

    document.getElementById('skillIcon')?.addEventListener('input', (e) => {
      syncSelectedIconUI(e.target.value, { updateInput: false });
      modalDirty = true;
    });

    document.getElementById('resetSkillIconBtn')?.addEventListener('click', () => {
      if (currentRole === 'viewer') return;
      syncSelectedIconUI('code', { updateInput: true });
      modalDirty = true;
    });

    ['skillName', 'skillCategory', 'skillLevel', 'skillVisible'].forEach((id) => {
      const el = document.getElementById(id);
      if (!el) return;
      el.addEventListener(el.tagName === 'SELECT' || el.type === 'checkbox' ? 'change' : 'input', () => {
        modalDirty = true;
      });
    });

    document.getElementById('newSkillBtn')?.addEventListener('click', () => openModal(null));
    document.getElementById('closeSkillModal')?.addEventListener('click', requestCloseModal);
    document.getElementById('cancelSkillModal')?.addEventListener('click', requestCloseModal);
    window.Admin?.bindDirtyModal?.(document.getElementById('skillModal'), requestCloseModal);

    document.getElementById('skillForm')?.addEventListener('submit', async (e) => {
      e.preventDefault();
      if (currentRole === 'viewer') return;
      const id = document.getElementById('skillId').value.trim();
      const name = document.getElementById('skillName').value.trim();
      const level = Number(document.getElementById('skillLevel').value);
      if (!name) {
        window.Admin.showToast('Skill name is required.', 'error');
        return;
      }
      if (!Number.isFinite(level) || level < 1 || level > 100) {
        window.Admin.showToast('Level must be between 1 and 100.', 'error');
        return;
      }
      const payload = {
        name,
        category: document.getElementById('skillCategory').value,
        level: Math.round(level),
        icon: sanitizeIcon(document.getElementById('skillIcon').value),
        visible: document.getElementById('skillVisible').checked
      };
      const submitBtn = e.target.querySelector('button[type="submit"]');
      window.Admin.setButtonBusy(submitBtn, true, 'Saving...');
      try {
        const res = id ? await window.api.updateSkill(id, payload) : await window.api.createSkill(payload);
        if (res?.success) {
          modalDirty = false;
          window.Admin.showToast(id ? 'Skill updated!' : 'Skill added!', 'success');
          document.getElementById('skillModal')?.classList.remove('open');
          await loadSkills();
        } else {
          window.Admin.showToast(res?.message || 'Save failed', 'error');
        }
      } catch (err) {
        window.Admin.showToast(err.message || 'Save failed', 'error');
      } finally {
        window.Admin.setButtonBusy(submitBtn, false);
      }
    });

    document.getElementById('deleteSkillBtn')?.addEventListener('click', async function () {
      const id = document.getElementById('skillId').value.trim();
      if (!id) return;
      const ok = await window.Admin.confirm({
        title: 'Delete Skill',
        message: 'Delete this skill permanently?',
        confirmLabel: 'Delete Skill',
        dangerous: true
      });
      if (!ok) return;
      window.Admin.setButtonBusy(this, true, 'Deleting...');
      try {
        const res = await window.api.deleteSkill(id);
        if (res?.success) {
          modalDirty = false;
          window.Admin.showToast('Skill deleted', 'success');
          document.getElementById('skillModal')?.classList.remove('open');
          await loadSkills();
        } else {
          window.Admin.showToast(res?.message || 'Delete failed', 'error');
        }
      } catch (err) {
        window.Admin.showToast(err.message || 'Delete failed', 'error');
      } finally {
        window.Admin.setButtonBusy(this, false);
      }
    });
    if (window.AdminShell && typeof window.AdminShell.subscribeRealtime === 'function') {
      let _skillsRtTimer = null;
      window.AdminShell.subscribeRealtime((evName, payload) => {
        if (evName !== 'cms:updated') return;
        const dom = String(payload?.domain || '').toLowerCase();
        if (dom && dom !== 'skills') return;
        if (document.getElementById('skillModal')?.classList.contains('open')) return;
        clearTimeout(_skillsRtTimer);
        _skillsRtTimer = setTimeout(() => { loadSkills().catch(() => {}); }, 250);
      });
    }
  }

  document.addEventListener('DOMContentLoaded', init);
})();
