(function () {
  'use strict';

  const esc = (v) => (window.Admin ? window.Admin.escapeHTML(v) : String(v || ''));
  let allSkills = [];
  let activeCat = 'all';
  let currentRole = 'admin';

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
    grid.innerHTML = list
      .map((s) => {
        const pct = Math.min(100, Math.max(0, Number(s.level || 0)));
        const isVisible = s.visible !== false;
        return `
      <div class="skill-card-admin">
        <div class="skill-card-top">
          <div class="skill-card-icon">
            <span class="material-symbols-outlined">${esc(s.icon || 'code')}</span>
          </div>
          <div class="skill-card-info">
            <div class="skill-card-name">${esc(s.name)}</div>
            <div class="skill-card-meta">${esc(s.category || 'other')} · ${isVisible ? 'Visible' : 'Hidden'}</div>
          </div>
          <strong class="skill-card-pct">${pct}%</strong>
        </div>
        <div class="skill-card-level">
          <div class="skill-progress-bar" style="width:${pct}%"></div>
        </div>
        <div class="skill-card-actions">
          <span class="${isVisible ? 'admin-badge-ok' : 'admin-badge-warn'}">${isVisible ? 'Public' : 'Hidden'}</span>
          ${currentRole !== 'viewer' ? `<button type="button" class="btn-admin-secondary btn-admin-sm js-edit-skill" data-id="${esc(s._id)}">Edit</button>` : ''}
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
  }

  function openModal(s = null) {
    document.getElementById('skillForm')?.reset();
    document.getElementById('skillId').value = s?._id || '';
    document.getElementById('skillName').value = s?.name || '';
    document.getElementById('skillCategory').value = s?.category || 'frontend';
    document.getElementById('skillLevel').value = s?.level ?? 85;
    document.getElementById('skillIcon').value = s?.icon || 'code';
    document.getElementById('skillVisible').checked = s ? s.visible !== false : true;
    document.getElementById('skillModalTitle').textContent = s ? `Edit: ${s.name}` : 'Add Skill';
    document.getElementById('deleteSkillBtn')?.classList.toggle('is-hidden', !(s && currentRole === 'admin'));
    document.getElementById('skillModal')?.classList.add('open');
  }

  async function init() {
    const user = await window.AdminShell.ready();
    currentRole = user?.role || 'admin';
    await loadSkills();

    document.getElementById('skillsCatTabs')?.addEventListener('click', (e) => {
      const btn = e.target.closest('.admin-tab-btn');
      if (!btn) return;
      document.querySelectorAll('#skillsCatTabs .admin-tab-btn').forEach((b) => b.classList.remove('active'));
      btn.classList.add('active');
      activeCat = btn.getAttribute('data-cat') || 'all';
      renderGrid();
    });

    document.getElementById('newSkillBtn')?.addEventListener('click', () => openModal(null));
    document.getElementById('closeSkillModal')?.addEventListener('click', () => document.getElementById('skillModal')?.classList.remove('open'));
    document.getElementById('cancelSkillModal')?.addEventListener('click', () => document.getElementById('skillModal')?.classList.remove('open'));

    document.getElementById('skillForm')?.addEventListener('submit', async (e) => {
      e.preventDefault();
      const id = document.getElementById('skillId').value.trim();
      const payload = {
        name: document.getElementById('skillName').value.trim(),
        category: document.getElementById('skillCategory').value,
        level: Number(document.getElementById('skillLevel').value) || 80,
        icon: document.getElementById('skillIcon').value.trim() || 'code',
        visible: document.getElementById('skillVisible').checked
      };
      const submitBtn = e.target.querySelector('button[type="submit"]');
      window.Admin.setButtonBusy(submitBtn, true, 'Saving...');
      try {
        const res = id ? await window.api.updateSkill(id, payload) : await window.api.createSkill(payload);
        if (res?.success) {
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
  }

  document.addEventListener('DOMContentLoaded', init);
})();
