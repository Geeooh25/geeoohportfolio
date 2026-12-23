(function () {
  'use strict';

  const esc = (v) => (window.Admin ? window.Admin.escapeHTML(v) : String(v || ''));
  let allExperiences = [];
  let activeType = 'all';
  let currentRole = 'admin';
  let modalDirty = false;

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
        const isVisible = exp.visible !== false;
        const fullIdx = allExperiences.findIndex((x) => x._id === exp._id);
        return `
        <div class="timeline-item-admin ${isVisible ? '' : 'is-hidden-item'}" data-id="${esc(exp._id)}">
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
                <span class="${isVisible ? 'admin-badge-ok' : 'admin-badge-warn'}">${isVisible ? 'Public' : 'Hidden'}</span>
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
                  ? `<button type="button" class="js-move-exp" data-id="${esc(exp._id)}" data-dir="-1" title="Move earlier" ${fullIdx <= 0 ? 'disabled' : ''}><span class="material-symbols-outlined">arrow_upward</span></button>
                     <button type="button" class="js-move-exp" data-id="${esc(exp._id)}" data-dir="1" title="Move later" ${fullIdx >= allExperiences.length - 1 ? 'disabled' : ''}><span class="material-symbols-outlined">arrow_downward</span></button>
                     <button type="button" class="js-toggle-exp-vis" data-id="${esc(exp._id)}" title="${isVisible ? 'Hide from public' : 'Show on portfolio'}"><span class="material-symbols-outlined">${isVisible ? 'visibility_off' : 'visibility'}</span></button>
                     <button type="button" class="js-edit-exp" data-id="${esc(exp._id)}" title="Edit milestone"><span class="material-symbols-outlined">edit</span></button>`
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

    wrap.querySelectorAll('.js-toggle-exp-vis').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const exp = allExperiences.find((x) => x._id === btn.getAttribute('data-id'));
        if (!exp) return;
        const nextVisible = exp.visible === false;
        window.Admin.setButtonBusy(btn, true);
        try {
          const res = await window.api.updateExperience(exp._id, { visible: nextVisible });
          if (res?.success) {
            window.Admin.showToast(nextVisible ? `"${exp.title}" is now public` : `"${exp.title}" hidden`, 'success');
            await loadExperiences();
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

    wrap.querySelectorAll('.js-move-exp').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const id = btn.getAttribute('data-id');
        const dir = Number(btn.getAttribute('data-dir') || 0);
        const idx = allExperiences.findIndex((x) => x._id === id);
        const swapIdx = idx + dir;
        if (idx < 0 || swapIdx < 0 || swapIdx >= allExperiences.length) return;
        const reordered = allExperiences.slice();
        [reordered[idx], reordered[swapIdx]] = [reordered[swapIdx], reordered[idx]];
        window.Admin.setButtonBusy(btn, true);
        try {
          const res = await window.api.reorderExperiences(reordered.map((x) => x._id));
          if (res?.success && Array.isArray(res.experiences)) {
            allExperiences = res.experiences;
            renderTimeline();
            window.Admin.showToast('Timeline order updated', 'success');
          }
        } catch (err) {
          window.Admin.showToast(err.message || 'Reorder failed', 'error');
        } finally {
          window.Admin.setButtonBusy(btn, false);
        }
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
      endEl.disabled = currentRole === 'viewer' || Boolean(isCurrent);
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
    document.getElementById('expEnd').value = exp?.current ? '' : (exp?.endDate || '');
    document.getElementById('expCurrent').checked = Boolean(exp?.current);
    document.getElementById('expVisible').checked = exp ? exp.visible !== false : true;
    document.getElementById('expDesc').value = exp?.description || '';
    document.getElementById('expAchievements').value = Array.isArray(exp?.achievements) ? exp.achievements.join('\n') : '';
    document.getElementById('expSkills').value = Array.isArray(exp?.skills) ? exp.skills.join(', ') : '';
    document.getElementById('expOrder').value = exp?.order ?? 0;
    const colorEl = document.getElementById('expColor');
    if (colorEl) colorEl.value = exp?.color || '';
    document.getElementById('expModalTitle').textContent = exp ? `Edit: ${exp.title}` : 'Add Experience';
    document.getElementById('deleteExpBtn')?.classList.toggle('is-hidden', !(exp && currentRole === 'admin'));

    const isViewer = currentRole === 'viewer';
    document.querySelectorAll('#expForm input, #expForm select, #expForm textarea').forEach((el) => {
      el.disabled = isViewer;
    });

    syncCurrentToggle();
    modalDirty = false;
    document.getElementById('expModal')?.classList.add('open');
  }

  async function requestCloseModal() {
    if (modalDirty && currentRole !== 'viewer') {
      const ok = await window.Admin.confirm({
        title: 'Discard Unsaved Changes?',
        message: 'You have unsaved edits in this experience entry. Leave without saving?',
        confirmLabel: 'Discard Changes',
        dangerous: true
      });
      if (!ok) return;
    }
    modalDirty = false;
    document.getElementById('expModal')?.classList.remove('open');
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

    ['expType', 'expTitle', 'expOrg', 'expLocation', 'expStart', 'expEnd', 'expCurrent', 'expVisible', 'expDesc', 'expAchievements', 'expSkills', 'expOrder', 'expColor'].forEach((id) => {
      const el = document.getElementById(id);
      if (!el) return;
      el.addEventListener(el.tagName === 'SELECT' || el.type === 'checkbox' ? 'change' : 'input', () => {
        modalDirty = true;
      });
    });

    document.getElementById('expCurrent')?.addEventListener('change', syncCurrentToggle);
    document.getElementById('newExpBtn')?.addEventListener('click', () => openModal(null));
    document.getElementById('closeExpModal')?.addEventListener('click', requestCloseModal);
    document.getElementById('cancelExpModal')?.addEventListener('click', requestCloseModal);
    window.Admin?.bindDirtyModal?.(document.getElementById('expModal'), requestCloseModal);

    document.getElementById('expForm')?.addEventListener('submit', async (e) => {
      e.preventDefault();
      if (currentRole === 'viewer') return;
      const id = document.getElementById('expId').value.trim();
      const title = document.getElementById('expTitle').value.trim();
      const organization = document.getElementById('expOrg').value.trim();
      if (!title || !organization) {
        window.Admin.showToast('Title and organization are required.', 'error');
        return;
      }
      const isCurrent = document.getElementById('expCurrent').checked;
      const payload = {
        type: document.getElementById('expType').value,
        title,
        organization,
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
        color: document.getElementById('expColor')?.value.trim() || '',
        order: Number(document.getElementById('expOrder').value) || 0
      };

      const submitBtn = e.target.querySelector('button[type="submit"]');
      window.Admin.setButtonBusy(submitBtn, true, 'Saving...');
      try {
        const res = id ? await window.api.updateExperience(id, payload) : await window.api.createExperience(payload);
        if (res?.success) {
          modalDirty = false;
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
          modalDirty = false;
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
    if (window.AdminShell && typeof window.AdminShell.subscribeRealtime === 'function') {
      let _expRtTimer = null;
      window.AdminShell.subscribeRealtime((evName, payload) => {
        if (evName !== 'cms:updated') return;
        const dom = String(payload?.domain || '').toLowerCase();
        if (dom && dom !== 'experiences') return;
        if (document.getElementById('expModal')?.classList.contains('open')) return;
        clearTimeout(_expRtTimer);
        _expRtTimer = setTimeout(() => { loadExperiences().catch(() => {}); }, 250);
      });
    }
  }

  document.addEventListener('DOMContentLoaded', init);
})();
