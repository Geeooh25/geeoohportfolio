(function () {
  'use strict';

  const esc = (v) => (window.Admin ? window.Admin.escapeHTML(v) : String(v || ''));
  let allExperiences = [];
  let activeType = 'all';
  let currentRole = 'admin';

  async function loadExperiences() {
    try {
      const res = await window.api.getAdminExperiences();
      allExperiences = res?.success && Array.isArray(res.experiences) ? res.experiences : [];
      renderTimeline();
    } catch (err) {
      const wrap = document.getElementById('expTimeline');
      if (wrap) wrap.innerHTML = `<div class="activity-empty">${esc(err.message || 'Unable to load experiences.')}</div>`;
    }
  }

  function renderTimeline() {
    const wrap = document.getElementById('expTimeline');
    if (!wrap) return;
    const filtered = allExperiences.filter((item) => activeType === 'all' || item.type === activeType);
    if (!filtered.length) {
      wrap.innerHTML = '<div class="activity-empty">No experience entries in this category yet.</div>';
      return;
    }

    const iconFor = (type) => (type === 'education' ? 'school' : type === 'certification' ? 'verified' : 'work');

    wrap.innerHTML = filtered
      .map((exp) => {
        const range = `${exp.startDate || '—'} – ${exp.current ? 'Present' : exp.endDate || '—'}`;
        const highlights = Array.isArray(exp.achievements) ? exp.achievements : [];
        const skills = Array.isArray(exp.skills) ? exp.skills : [];
        return `
        <div class="timeline-item-admin" data-id="${esc(exp._id)}">
          <div class="timeline-dot-admin" title="${esc(exp.type || 'work')}">
            <span class="material-symbols-outlined">${iconFor(exp.type)}</span>
          </div>
          <div class="timeline-content-admin">
            <div class="timeline-header-admin">
              <div>
                <h3>${esc(exp.title)}</h3>
                <div class="timeline-company">${esc(exp.organization || '')}${exp.location ? ' · ' + esc(exp.location) : ''}</div>
              </div>
              <div class="exp-meta-row">
                <span class="timeline-type-badge ${esc(exp.type || 'work')}">${esc(exp.type || 'work')}</span>
                <span class="timeline-date">${esc(range)}</span>
                ${exp.visible === false ? '<span class="admin-badge-warn">Hidden</span>' : '<span class="admin-badge-ok">Public</span>'}
              </div>
            </div>
            ${exp.description ? `<p class="timeline-desc">${esc(exp.description)}</p>` : ''}
            ${
              highlights.length
                ? `<ul class="exp-highlights">${highlights.map((h) => `<li>${esc(h)}</li>`).join('')}</ul>`
                : ''
            }
            ${
              skills.length
                ? `<div class="exp-skills-row">${skills
                    .map((s) => `<span class="table-badge">${esc(s)}</span>`)
                    .join('')}</div>`
                : ''
            }
            <div class="timeline-actions">
              ${
                currentRole !== 'viewer'
                  ? `<button type="button" class="js-edit-exp" data-id="${esc(exp._id)}" title="Edit milestone"><span class="material-symbols-outlined">edit</span></button>`
                  : ''
              }
              ${
                currentRole === 'admin'
                  ? `<button type="button" class="danger js-del-exp" data-id="${esc(exp._id)}" title="Delete milestone"><span class="material-symbols-outlined">delete</span></button>`
                  : ''
              }
            </div>
          </div>
        </div>
      `;
      })
      .join('');

    wrap.querySelectorAll('.js-edit-exp').forEach((btn) => {
      btn.addEventListener('click', () => {
        const exp = allExperiences.find((x) => x._id === btn.getAttribute('data-id'));
        if (exp) openModal(exp);
      });
    });

    wrap.querySelectorAll('.js-del-exp').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const id = btn.getAttribute('data-id');
        if (!id) return;
        const ok = await window.Admin.confirm({
          title: 'Delete Experience Milestone',
          message: 'Delete this experience entry permanently?',
          confirmLabel: 'Delete Entry',
          dangerous: true
        });
        if (!ok) return;
        window.Admin.setButtonBusy(btn, true);
        try {
          const res = await window.api.deleteExperience(id);
          if (res?.success) {
            window.Admin.showToast('Milestone deleted', 'success');
            await loadExperiences();
          } else {
            window.Admin.showToast(res?.message || 'Delete failed', 'error');
          }
        } catch (err) {
          window.Admin.showToast(err.message || 'Delete failed', 'error');
        } finally {
          window.Admin.setButtonBusy(btn, false);
        }
      });
    });
  }

  function syncCurrentToggle() {
    const isCurrent = document.getElementById('expCurrent')?.checked;
    const endEl = document.getElementById('expEnd');
    if (endEl) {
      endEl.disabled = Boolean(isCurrent);
      if (isCurrent) endEl.value = '';
    }
  }

  function openModal(exp = null) {
    document.getElementById('expForm')?.reset();
    document.getElementById('expId').value = exp?._id || '';
    document.getElementById('expType').value = exp?.type || 'work';
    document.getElementById('expTitle').value = exp?.title || '';
    document.getElementById('expOrg').value = exp?.organization || '';
    document.getElementById('expLocation').value = exp?.location || '';
    document.getElementById('expStart').value = exp?.startDate || '';
    document.getElementById('expEnd').value = exp?.endDate || '';
    document.getElementById('expCurrent').checked = Boolean(exp?.current);
    document.getElementById('expVisible').checked = exp ? exp.visible !== false : true;
    document.getElementById('expDesc').value = exp?.description || '';
    document.getElementById('expAchievements').value = Array.isArray(exp?.achievements) ? exp.achievements.join('\n') : '';
    document.getElementById('expSkills').value = Array.isArray(exp?.skills) ? exp.skills.join(', ') : '';
    document.getElementById('expOrder').value = exp?.order ?? 0;
    document.getElementById('expModalTitle').textContent = exp ? `Edit: ${exp.title}` : 'Add Experience';
    document.getElementById('deleteExpBtn')?.classList.toggle('is-hidden', !(exp && currentRole === 'admin'));
    syncCurrentToggle();
    document.getElementById('expModal')?.classList.add('open');
  }

  async function init() {
    const user = await window.AdminShell.ready();
    currentRole = user?.role || 'admin';
    await loadExperiences();

    document.getElementById('expTypeTabs')?.addEventListener('click', (e) => {
      const btn = e.target.closest('.admin-tab-btn');
      if (!btn) return;
      document.querySelectorAll('#expTypeTabs .admin-tab-btn').forEach((b) => b.classList.remove('active'));
      btn.classList.add('active');
      activeType = btn.getAttribute('data-type') || 'all';
      renderTimeline();
    });

    document.getElementById('expCurrent')?.addEventListener('change', syncCurrentToggle);
    document.getElementById('newExpBtn')?.addEventListener('click', () => openModal(null));
    document.getElementById('closeExpModal')?.addEventListener('click', () => document.getElementById('expModal')?.classList.remove('open'));
    document.getElementById('cancelExpModal')?.addEventListener('click', () => document.getElementById('expModal')?.classList.remove('open'));

    document.getElementById('expForm')?.addEventListener('submit', async (e) => {
      e.preventDefault();
      const id = document.getElementById('expId').value.trim();
      const isCurrent = document.getElementById('expCurrent').checked;
      const payload = {
        type: document.getElementById('expType').value,
        title: document.getElementById('expTitle').value.trim(),
        organization: document.getElementById('expOrg').value.trim(),
        location: document.getElementById('expLocation').value.trim(),
        startDate: document.getElementById('expStart').value.trim(),
        endDate: isCurrent ? '' : document.getElementById('expEnd').value.trim(),
        current: isCurrent,
        visible: document.getElementById('expVisible').checked,
        description: document.getElementById('expDesc').value.trim(),
        achievements: document
          .getElementById('expAchievements')
          .value.split(/\r?\n/)
          .map((s) => s.trim())
          .filter(Boolean),
        skills: document
          .getElementById('expSkills')
          .value.split(',')
          .map((s) => s.trim())
          .filter(Boolean),
        order: Number(document.getElementById('expOrder').value) || 0
      };

      const submitBtn = e.target.querySelector('button[type="submit"]');
      window.Admin.setButtonBusy(submitBtn, true, 'Saving...');
      try {
        const res = id ? await window.api.updateExperience(id, payload) : await window.api.createExperience(payload);
        if (res?.success) {
          window.Admin.showToast(id ? 'Milestone updated!' : 'Milestone added!', 'success');
          document.getElementById('expModal')?.classList.remove('open');
          await loadExperiences();
        } else {
          window.Admin.showToast(res?.message || 'Save failed', 'error');
        }
      } catch (err) {
        window.Admin.showToast(err.message || 'Save failed', 'error');
      } finally {
        window.Admin.setButtonBusy(submitBtn, false);
      }
    });

    document.getElementById('deleteExpBtn')?.addEventListener('click', async function () {
      const id = document.getElementById('expId').value.trim();
      if (!id) return;
      const ok = await window.Admin.confirm({
        title: 'Delete Experience Milestone',
        message: 'Delete this experience entry permanently?',
        confirmLabel: 'Delete Entry',
        dangerous: true
      });
      if (!ok) return;
      window.Admin.setButtonBusy(this, true, 'Deleting...');
      try {
        const res = await window.api.deleteExperience(id);
        if (res?.success) {
          window.Admin.showToast('Milestone deleted', 'success');
          document.getElementById('expModal')?.classList.remove('open');
          await loadExperiences();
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
