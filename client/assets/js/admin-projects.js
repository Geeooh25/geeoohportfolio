(function () {
  'use strict';

  const esc = (v) => (window.Admin ? window.Admin.escapeHTML(v) : String(v || ''));
  let allProjects = [];
  let currentRole = 'admin';

  function formatMissingField(item) {
    if (!item) return '';
    if (typeof item === 'string') return item;
    return item.label || item.field || '';
  }

  function formatTimelineInput(tl) {
    if (!tl) return '';
    if (typeof tl === 'string') return tl;
    if (typeof tl === 'object') {
      if (tl.start && tl.end) return `${tl.start} – ${tl.end}`;
      return tl.year || tl.start || (tl.current ? 'Ongoing' : '') || '';
    }
    return '';
  }

  async function loadProjects() {
    try {
      const res = await window.api.getProjects();
      allProjects = res?.success && Array.isArray(res.projects) ? res.projects : [];
      renderTable();
    } catch (err) {
      allProjects = [];
      const tbody = document.getElementById('projectsTableBody');
      if (tbody) tbody.innerHTML = `<tr><td colspan="5" class="activity-empty">${esc(err.message || 'Unable to load projects.')}</td></tr>`;
      window.Admin.showToast(err.message || 'Unable to load projects', 'error');
    }
  }

  async function moveProject(id, direction, triggerBtn) {
    const idx = allProjects.findIndex((p) => p._id === id);
    if (idx < 0) return;
    const swapIdx = direction === 'up' ? idx - 1 : idx + 1;
    if (swapIdx < 0 || swapIdx >= allProjects.length) return;
    const orderedIds = allProjects.map((p) => p._id);
    const tmp = orderedIds[idx];
    orderedIds[idx] = orderedIds[swapIdx];
    orderedIds[swapIdx] = tmp;
    window.Admin.setButtonBusy(triggerBtn, true);
    try {
      const res = await window.api.reorderProjects(orderedIds);
      if (res?.success) {
        window.Admin.showToast('Project order updated', 'success');
        await loadProjects();
      } else {
        window.Admin.showToast(res?.message || 'Reorder failed', 'error');
      }
    } catch (err) {
      window.Admin.showToast(err.message || 'Reorder failed', 'error');
    } finally {
      window.Admin.setButtonBusy(triggerBtn, false);
    }
  }

  function renderTable() {
    const tbody = document.getElementById('projectsTableBody');
    if (!tbody) return;
    const q = (document.getElementById('projSearchInput')?.value || '').trim().toLowerCase();
    const cat = document.getElementById('projCategoryFilter')?.value || 'all';
    const st = document.getElementById('projStatusFilter')?.value || 'all';
    const isUnfiltered = !q && cat === 'all' && st === 'all';

    const list = allProjects.filter((p) => {
      if (cat !== 'all' && p.category !== cat) return false;
      if (st !== 'all' && p.status !== st) return false;
      if (q && !`${p.title} ${p.slug} ${(p.technologies || []).join(' ')} ${(p.tags || []).join(' ')}`.toLowerCase().includes(q)) return false;
      return true;
    });

    if (!list.length) {
      tbody.innerHTML = '<tr><td colspan="5" class="activity-empty">No projects found.</td></tr>';
      return;
    }

    tbody.innerHTML = list
      .map((p, idx) => {
        const missingRaw = Array.isArray(p.missingFields) ? p.missingFields : [];
        const missingLabels = missingRaw.map(formatMissingField).filter(Boolean);
        const compBadge =
          missingLabels.length > 0
            ? `<span class="admin-badge-warn" title="Missing: ${esc(missingLabels.join(', '))}">${Number(p.completenessScore || 0)}% · ${missingLabels.length} missing</span>`
            : `<span class="admin-badge-ok">100% Complete</span>`;
        const statusCls = p.status === 'published' ? 'published' : '';

        return `
          <tr>
            <td>
              <div class="table-title">${esc(p.title)}</div>
              <div class="table-subtitle">/${esc(p.slug)} ${p.featured ? '· ★ Featured' : ''}</div>
            </td>
            <td><span class="table-badge">${esc(p.category)}</span></td>
            <td><span class="table-status ${statusCls}">${esc(p.status)}</span></td>
            <td>${compBadge}</td>
            <td>
              <div class="table-actions-wrap">
                <a href="/projects/${encodeURIComponent(p.slug || p._id)}" target="_blank" rel="noopener noreferrer" class="btn-admin-sm" title="Preview live page">View</a>
                <a href="./assistant.html?project=${encodeURIComponent(p._id)}" class="btn-admin-sm" title="Ask AI to interview &amp; fill missing fields">AI Fill</a>
                ${
                  currentRole !== 'viewer'
                    ? `<button type="button" class="btn-admin-sm js-toggle-proj-status" data-id="${esc(p._id)}" title="Toggle Published / Draft">${p.status === 'published' ? 'Unpublish' : 'Publish'}</button>
                       <button type="button" class="btn-admin-sm js-toggle-proj-feat" data-id="${esc(p._id)}" title="Toggle Featured on Homepage">${p.featured ? '★' : '☆'}</button>
                       ${
                         isUnfiltered
                           ? `<button type="button" class="btn-admin-sm js-move-proj" data-dir="up" data-id="${esc(p._id)}" ${idx === 0 ? 'disabled' : ''} title="Move Up">↑</button>
                              <button type="button" class="btn-admin-sm js-move-proj" data-dir="down" data-id="${esc(p._id)}" ${idx === list.length - 1 ? 'disabled' : ''} title="Move Down">↓</button>`
                           : ''
                       }
                       <button type="button" class="btn-admin-sm js-edit-proj" data-id="${esc(p._id)}">Edit</button>`
                    : ''
                }
              </div>
            </td>
          </tr>
        `;
      })
      .join('');

    tbody.querySelectorAll('.js-edit-proj').forEach((btn) => {
      btn.addEventListener('click', () => {
        const p = allProjects.find((x) => x._id === btn.getAttribute('data-id'));
        if (p) openModal(p);
      });
    });

    tbody.querySelectorAll('.js-toggle-proj-status').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const p = allProjects.find((x) => x._id === btn.getAttribute('data-id'));
        if (!p) return;
        const nextStatus = p.status === 'published' ? 'draft' : 'published';
        window.Admin.setButtonBusy(btn, true, '...');
        try {
          const res = await window.api.updateProject(p._id, { status: nextStatus });
          if (res?.success) {
            window.Admin.showToast(`Project marked ${nextStatus}`, 'success');
            await loadProjects();
          } else {
            window.Admin.showToast(res?.message || 'Status update failed', 'error');
          }
        } catch (err) {
          window.Admin.showToast(err.message || 'Status update failed', 'error');
        } finally {
          window.Admin.setButtonBusy(btn, false);
        }
      });
    });

    tbody.querySelectorAll('.js-toggle-proj-feat').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const p = allProjects.find((x) => x._id === btn.getAttribute('data-id'));
        if (!p) return;
        window.Admin.setButtonBusy(btn, true);
        try {
          const res = await window.api.updateProject(p._id, { featured: !p.featured });
          if (res?.success) {
            window.Admin.showToast(p.featured ? 'Removed from Featured' : 'Marked as Featured', 'success');
            await loadProjects();
          } else {
            window.Admin.showToast(res?.message || 'Update failed', 'error');
          }
        } catch (err) {
          window.Admin.showToast(err.message || 'Featured toggle failed', 'error');
        } finally {
          window.Admin.setButtonBusy(btn, false);
        }
      });
    });

    tbody.querySelectorAll('.js-move-proj').forEach((btn) => {
      btn.addEventListener('click', () => {
        moveProject(btn.getAttribute('data-id'), btn.getAttribute('data-dir'), btn);
      });
    });
  }

  function openModal(p = null) {
    const modal = document.getElementById('projectModal');
    const title = document.getElementById('projectModalTitle');
    const delBtn = document.getElementById('deleteProjectModalBtn');
    document.getElementById('projectForm')?.reset();

    document.getElementById('projId').value = p?._id || '';
    document.getElementById('projTitle').value = p?.title || '';
    document.getElementById('projSlug').value = p?.slug || '';
    document.getElementById('projCategory').value = p?.category || 'fullstack';
    document.getElementById('projStatus').value = p?.status || 'published';
    document.getElementById('projFeatured').checked = Boolean(p?.featured);
    document.getElementById('projDescription').value = p?.description || '';
    document.getElementById('projLongDesc').value = p?.longDescription || '';
    document.getElementById('projPurpose').value = p?.purpose || '';
    document.getElementById('projInspiration').value = p?.inspiration || '';
    document.getElementById('projPersonalNote').value = p?.personalNote || '';
    document.getElementById('projRole').value = p?.role || '';
    document.getElementById('projTimeline').value = formatTimelineInput(p?.timeline);
    document.getElementById('projDuration').value = p?.duration || '';
    document.getElementById('projGithub').value = p?.links?.github && p.links.github !== '#' ? p.links.github : '';
    document.getElementById('projLive').value = p?.links?.live && p.links.live !== '#' ? p.links.live : '';
    document.getElementById('projTech').value = (p?.technologies || []).join(', ');
    document.getElementById('projTags').value = (p?.tags || []).join(', ');
    document.getElementById('projFeatures').value = (p?.features || []).map((f) => `${f.title} | ${f.description || ''}`).join('\n');
    document.getElementById('projChallenges').value = (p?.challenges || []).map((c) => `${c.title} | ${c.problem || ''} | ${c.solution || ''}`).join('\n');
    document.getElementById('projContributions').value = (p?.contributions || []).join('\n');
    document.getElementById('projTimelineSteps').value = (p?.timelineSteps || [])
      .map((s) => `${s.phase || ''} | ${s.duration || s.date || ''} | ${s.description || s.details || ''}`)
      .join('\n');
    document.getElementById('projImpactSummary').value = p?.impact?.summary || '';
    document.getElementById('projImpactMetrics').value = (p?.impact?.metrics || [])
      .map((m) => `${m.value || ''} | ${m.label || ''}`)
      .join('\n');

    document.getElementById('projCredsEnabled').checked = Boolean(p?.credentials?.hasCredentials);
    document.getElementById('projCredsUrl').value = p?.credentials?.adminUrl || '';
    document.getElementById('projCredsUser').value = p?.credentials?.username || '';
    document.getElementById('projCredsPass').value = p?.credentials?.password || '';
    document.getElementById('projCredsNote').value = p?.credentials?.note || '';

    document.getElementById('projFeedbackQuote').value = p?.clientFeedback?.quote || '';
    document.getElementById('projFeedbackName').value = p?.clientFeedback?.name || p?.clientFeedback?.author || '';
    document.getElementById('projFeedbackRole').value = p?.clientFeedback?.role || '';

    document.getElementById('projImages').value = (p?.images || []).map((i) => i.url).join('\n');

    if (title) title.textContent = p ? `Edit: ${p.title}` : 'Create New Project';
    if (delBtn) delBtn.classList.toggle('is-hidden', !(p && currentRole === 'admin'));
    modal?.classList.add('open');
  }

  function closeModal() {
    document.getElementById('projectModal')?.classList.remove('open');
  }

  async function init() {
    const user = await window.AdminShell.ready();
    currentRole = user?.role || 'admin';
    await loadProjects();

    document.getElementById('projSearchInput')?.addEventListener('input', renderTable);
    document.getElementById('projCategoryFilter')?.addEventListener('change', renderTable);
    document.getElementById('projStatusFilter')?.addEventListener('change', renderTable);

    document.getElementById('newProjectBtn')?.addEventListener('click', () => openModal(null));
    document.getElementById('closeProjectModal')?.addEventListener('click', closeModal);
    document.getElementById('cancelProjectModal')?.addEventListener('click', closeModal);

    document.getElementById('projImageUpload')?.addEventListener('change', async (e) => {
      const file = e.target.files?.[0];
      if (!file) return;
      try {
        const res = await window.api.uploadFile(file, 'projects');
        if (res?.url) {
          const area = document.getElementById('projImages');
          area.value = (area.value ? area.value + '\n' : '') + res.url;
          window.Admin.showToast('Image uploaded to gallery!', 'success');
        }
      } catch (err) {
        window.Admin.showToast(err.message || 'Image upload failed', 'error');
      }
      e.target.value = '';
    });

    document.getElementById('projectForm')?.addEventListener('submit', async (e) => {
      e.preventDefault();
      const id = document.getElementById('projId').value.trim();
      const features = document
        .getElementById('projFeatures')
        .value.split('\n')
        .map((l) => l.trim())
        .filter(Boolean)
        .map((l) => {
          const [t, ...rest] = l.split('|');
          return { title: t.trim(), description: rest.join('|').trim() };
        });
      const challenges = document
        .getElementById('projChallenges')
        .value.split('\n')
        .map((l) => l.trim())
        .filter(Boolean)
        .map((l) => {
          const [t, p, s] = l.split('|');
          return { title: (t || '').trim(), problem: (p || '').trim(), solution: (s || '').trim() };
        });
      const contributions = document
        .getElementById('projContributions')
        .value.split('\n')
        .map((l) => l.trim())
        .filter(Boolean);
      const timelineSteps = document
        .getElementById('projTimelineSteps')
        .value.split('\n')
        .map((l) => l.trim())
        .filter(Boolean)
        .map((l) => {
          const [phase, duration, ...description] = l.split('|');
          return { phase: (phase || '').trim(), duration: (duration || '').trim(), description: description.join('|').trim() };
        });
      const impactMetrics = document
        .getElementById('projImpactMetrics')
        .value.split('\n')
        .map((l) => l.trim())
        .filter(Boolean)
        .map((l) => {
          const [value, ...label] = l.split('|');
          return { value: (value || '').trim(), label: label.join('|').trim() };
        });
      const images = document
        .getElementById('projImages')
        .value.split('\n')
        .map((u) => u.trim())
        .filter(Boolean)
        .map((url, idx) => ({ url, caption: '', isHero: idx === 0 }));

      const fbQuote = document.getElementById('projFeedbackQuote').value.trim();
      const fbName = document.getElementById('projFeedbackName').value.trim();
      const fbRole = document.getElementById('projFeedbackRole').value.trim();

      const payload = {
        title: document.getElementById('projTitle').value.trim(),
        slug: document.getElementById('projSlug').value.trim() || undefined,
        category: document.getElementById('projCategory').value,
        status: document.getElementById('projStatus').value,
        featured: document.getElementById('projFeatured').checked,
        description: document.getElementById('projDescription').value.trim(),
        longDescription: document.getElementById('projLongDesc').value.trim(),
        purpose: document.getElementById('projPurpose').value.trim(),
        inspiration: document.getElementById('projInspiration').value.trim(),
        personalNote: document.getElementById('projPersonalNote').value.trim(),
        role: document.getElementById('projRole').value.trim(),
        timeline: document.getElementById('projTimeline').value.trim(),
        duration: document.getElementById('projDuration').value.trim(),
        links: {
          github: document.getElementById('projGithub').value.trim() || '#',
          live: document.getElementById('projLive').value.trim() || '#'
        },
        technologies: document
          .getElementById('projTech')
          .value.split(',')
          .map((t) => t.trim())
          .filter(Boolean),
        tags: document
          .getElementById('projTags')
          .value.split(',')
          .map((t) => t.trim())
          .filter(Boolean),
        features,
        challenges,
        contributions,
        timelineSteps,
        impact: {
          summary: document.getElementById('projImpactSummary').value.trim(),
          metrics: impactMetrics
        },
        credentials: {
          hasCredentials: document.getElementById('projCredsEnabled').checked,
          adminUrl: document.getElementById('projCredsUrl').value.trim(),
          username: document.getElementById('projCredsUser').value.trim(),
          password: document.getElementById('projCredsPass').value.trim(),
          note: document.getElementById('projCredsNote').value.trim()
        },
        clientFeedback: {
          quote: fbQuote,
          name: fbName,
          author: fbName,
          role: fbRole
        },
        images
      };

      const submitBtn = e.target.querySelector('button[type="submit"]');
      window.Admin.setButtonBusy(submitBtn, true, 'Saving...');
      try {
        const res = id ? await window.api.updateProject(id, payload) : await window.api.createProject(payload);
        if (res?.success) {
          window.Admin.showToast(id ? 'Project updated!' : 'Project created!', 'success');
          closeModal();
          await loadProjects();
        } else {
          window.Admin.showToast(res?.message || 'Save failed', 'error');
        }
      } catch (err) {
        window.Admin.showToast(err.message || 'Save failed', 'error');
      } finally {
        window.Admin.setButtonBusy(submitBtn, false);
      }
    });

    document.getElementById('deleteProjectModalBtn')?.addEventListener('click', async function () {
      const id = document.getElementById('projId').value.trim();
      if (!id) return;
      const ok = await window.Admin.confirm({
        title: 'Delete Project',
        message: 'Delete this project permanently?',
        confirmLabel: 'Delete Project',
        dangerous: true
      });
      if (!ok) return;
      window.Admin.setButtonBusy(this, true, 'Deleting...');
      try {
        const res = await window.api.deleteProject(id);
        if (res?.success) {
          window.Admin.showToast('Project deleted', 'success');
          closeModal();
          await loadProjects();
        } else {
          window.Admin.showToast(res?.message || 'Delete failed', 'error');
        }
      } catch (err) {
        window.Admin.showToast(err.message || 'Delete failed', 'error');
      } finally {
        window.Admin.setButtonBusy(this, false);
      }
    });

    const ghModal = document.getElementById('githubImportModal');
    document.getElementById('openImportGithubBtn')?.addEventListener('click', async () => {
      ghModal?.classList.add('open');
      const sel = document.getElementById('githubRepoSelect');
      sel.innerHTML = '<option value="">Loading repositories...</option>';
      try {
        const res = await window.api.fetchAPI('/admin/github/repos');
        const repos = res?.snapshot?.repos || res?.repos || [];
        sel.innerHTML = repos.length
          ? repos.map((r) => `<option value="${esc(r.name)}">${esc(r.name)} (${esc(r.classification || 'project')})</option>`).join('')
          : '<option value="">No repositories cached yet</option>';
      } catch (err) {
        sel.innerHTML = '<option value="">Could not load GitHub snapshot</option>';
        window.Admin.showToast(err.message || 'Could not load GitHub snapshot', 'error');
      }
    });
    document.getElementById('closeGithubImportModal')?.addEventListener('click', () => ghModal?.classList.remove('open'));
    document.getElementById('cancelGithubImportBtn')?.addEventListener('click', () => ghModal?.classList.remove('open'));
    document.getElementById('confirmGithubImportBtn')?.addEventListener('click', async function () {
      const repoName = document.getElementById('githubRepoSelect')?.value;
      if (!repoName) return;
      window.Admin.setButtonBusy(this, true, 'Importing...');
      try {
        const res = await window.api.importGithubProject(repoName);
        if (res?.success) {
          window.Admin.showToast('Imported GitHub repository as draft!', 'success');
          ghModal?.classList.remove('open');
          await loadProjects();
        } else {
          window.Admin.showToast(res?.message || 'Import failed', 'error');
        }
      } catch (err) {
        window.Admin.showToast(err.message || 'Import failed', 'error');
      } finally {
        window.Admin.setButtonBusy(this, false);
      }
    });
  }

  document.addEventListener('DOMContentLoaded', init);
})();
