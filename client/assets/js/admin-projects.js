(function () {
  'use strict';

  const esc = (v) => (window.Admin ? window.Admin.escapeHTML(v) : String(v || ''));
  let allProjects = [];
  let currentRole = 'admin';
  let slugManuallyEdited = false;
  let editingImageCaptions = new Map();
  let isSavingProject = false;

  const DEFAULT_UPLOAD_HINT = 'Or paste image URLs below (one per line, first image is hero)';

  function slugifyTitle(value) {
    return String(value || '')
      .toLowerCase()
      .trim()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/(^-|-$)/g, '');
  }

  function isValidOptionalUrl(value) {
    const raw = String(value || '').trim();
    if (!raw) return true;
    if (raw.startsWith('/')) return true;
    try {
      const parsed = new URL(raw);
      return parsed.protocol === 'http:' || parsed.protocol === 'https:';
    } catch (_) {
      return false;
    }
  }

  function formatMissingField(item) {
    if (!item) return '';
    if (typeof item === 'string') return item;
    return item.label || item.field || '';
  }

  function formatTimelineInput(tl) {
    if (!tl) return '';
    if (typeof tl === 'string') return tl;
    if (typeof tl === 'object') {
      if (tl.duration) return String(tl.duration).trim();
      if (tl.start && tl.end) return `${tl.start} – ${tl.end}`;
      return tl.year || tl.start || (tl.current ? 'Ongoing' : '') || '';
    }
    return '';
  }

  function getImageUrlsFromTextarea() {
    const area = document.getElementById('projImages');
    if (!area) return [];
    const seen = new Set();
    return area.value
      .split('\n')
      .map((u) => u.trim())
      .filter((u) => {
        if (!u || seen.has(u)) return false;
        seen.add(u);
        return true;
      });
  }

  function setImageUrlsToTextarea(urls) {
    const area = document.getElementById('projImages');
    if (!area) return;
    area.value = urls.join('\n');
    renderImagesPreview();
  }

  function renderImagesPreview() {
    const grid = document.getElementById('projImagesPreviewGrid');
    if (!grid) return;
    const urls = getImageUrlsFromTextarea();
    if (!urls.length) {
      grid.innerHTML = '<div class="proj-images-empty">No custom cover or gallery images yet — auto-generated SVG cover will be used publicly.</div>';
      return;
    }

    const canEdit = currentRole !== 'viewer';
    grid.innerHTML = urls
      .map((url, idx) => {
        const isHero = idx === 0;
        const safeSrc = isValidOptionalUrl(url) ? esc(url) : '';
        return `
          <div class="proj-image-preview-card ${isHero ? 'is-hero' : ''}" data-img-index="${idx}">
            <div class="proj-image-thumb-wrap">
              ${
                safeSrc
                  ? `<img src="${safeSrc}" alt="Project image ${idx + 1}" loading="lazy" class="proj-image-thumb" />`
                  : `<div class="proj-image-fallback">Invalid URL</div>`
              }
              <span class="proj-image-role-badge ${isHero ? 'is-hero' : ''}">${isHero ? 'Hero Cover' : `#${idx + 1}`}</span>
            </div>
            <div class="proj-image-meta">
              <div class="proj-image-url" title="${esc(url)}">${esc(url)}</div>
              ${
                canEdit
                  ? `<div class="proj-image-actions">
                      ${
                        !isHero
                          ? `<button type="button" class="btn-admin-sm js-set-hero-img" data-img-index="${idx}" title="Use as Hero cover image">Set Hero</button>`
                          : ''
                      }
                      <button type="button" class="btn-admin-sm is-danger js-remove-img" data-img-index="${idx}" title="Remove image from project">Remove</button>
                    </div>`
                  : ''
              }
            </div>
          </div>
        `;
      })
      .join('');

    grid.querySelectorAll('img.proj-image-thumb').forEach((imgEl) => {
      imgEl.addEventListener('error', function () {
        const wrap = this.parentElement;
        if (!wrap) return;
        this.remove();
        const fallback = document.createElement('div');
        fallback.className = 'proj-image-fallback';
        fallback.textContent = 'Preview unavailable';
        wrap.insertBefore(fallback, wrap.firstChild);
      });
    });

    grid.querySelectorAll('.js-set-hero-img').forEach((btn) => {
      btn.addEventListener('click', () => {
        const idx = Number(btn.getAttribute('data-img-index'));
        const list = getImageUrlsFromTextarea();
        if (idx <= 0 || idx >= list.length) return;
        const [picked] = list.splice(idx, 1);
        list.unshift(picked);
        setImageUrlsToTextarea(list);
      });
    });

    grid.querySelectorAll('.js-remove-img').forEach((btn) => {
      btn.addEventListener('click', () => {
        const idx = Number(btn.getAttribute('data-img-index'));
        const list = getImageUrlsFromTextarea();
        if (idx < 0 || idx >= list.length) return;
        list.splice(idx, 1);
        setImageUrlsToTextarea(list);
      });
    });
  }

  function renderSummaryBar(filteredCount) {
    const bar = document.getElementById('projectsSummaryBar');
    if (!bar) return;
    const total = allProjects.length;
    const published = allProjects.filter((p) => p.status === 'published').length;
    const featured = allProjects.filter((p) => p.status === 'published' && p.featured).length;
    const hiddenCount = total - published;
    const showingText = filteredCount !== total ? `${filteredCount} of ${total} shown` : `${total} total`;

    bar.innerHTML = `
      <span class="projects-summary-chip"><strong>${total}</strong> Total (${esc(showingText)})</span>
      <span class="projects-summary-chip is-published"><strong>${published}</strong> Published</span>
      <span class="projects-summary-chip is-featured"><strong>${featured}</strong> Featured on Homepage</span>
      <span class="projects-summary-chip is-muted"><strong>${hiddenCount}</strong> Draft / Archived</span>
    `;
  }

  async function loadProjects() {
    try {
      const res = await window.api.getProjects();
      allProjects = res?.success && Array.isArray(res.projects) ? res.projects : [];
      renderTable();
    } catch (err) {
      allProjects = [];
      renderSummaryBar(0);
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
    const orderedIds = allProjects.map((p) => p._id || p.slug).filter(Boolean);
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
    const feat = document.getElementById('projFeaturedFilter')?.value || 'all';
    const isUnfiltered = !q && cat === 'all' && st === 'all' && feat === 'all';

    const list = allProjects.filter((p) => {
      if (cat !== 'all' && p.category !== cat) return false;
      if (st !== 'all' && p.status !== st) return false;
      if (feat === 'featured' && !p.featured) return false;
      if (feat === 'standard' && p.featured) return false;
      if (q && !`${p.title} ${p.slug} ${(p.technologies || []).join(' ')} ${(p.tags || []).join(' ')}`.toLowerCase().includes(q)) return false;
      return true;
    });

    renderSummaryBar(list.length);

    if (!list.length) {
      tbody.innerHTML = '<tr><td colspan="5" class="activity-empty">No projects match your current filters.</td></tr>';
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
        const statusCls = p.status === 'published' ? 'published' : (p.status === 'draft' ? 'draft' : '');
        const isPublished = p.status === 'published';
        const viewTitle = isPublished
          ? 'Open published case study page'
          : 'Unpublished project — public link returns 404 until published';

        const featBadge = p.featured
          ? (isPublished ? '· ★ Featured' : `· ★ Featured (Hidden while ${p.status})`)
          : '';
        return `
          <tr>
            <td>
              <div class="table-title">${esc(p.title)}</div>
              <div class="table-subtitle">/${esc(p.slug)} ${esc(featBadge)}</div>
            </td>
            <td><span class="table-badge">${esc(p.category)}</span></td>
            <td><span class="table-status ${statusCls}">${esc(p.status)}</span></td>
            <td>${compBadge}</td>
            <td>
              <div class="table-actions-wrap">
                <a href="/projects/${encodeURIComponent(p.slug || p._id)}" target="_blank" rel="noopener noreferrer" class="btn-admin-sm ${isPublished ? '' : 'is-muted-link'}" title="${esc(viewTitle)}">${isPublished ? 'View' : 'Preview URL'}</a>
                ${
                  currentRole !== 'viewer'
                    ? `<a href="./assistant.html?project=${encodeURIComponent(p._id || p.slug)}" class="btn-admin-sm" title="Ask AI to interview &amp; fill missing fields">AI Fill</a>
                       <button type="button" class="btn-admin-sm js-toggle-proj-status" data-id="${esc(p._id)}" title="Toggle Published / Draft">${p.status === 'published' ? 'Unpublish' : 'Publish'}</button>
                       <button type="button" class="btn-admin-sm js-toggle-proj-feat" data-id="${esc(p._id)}" title="Toggle Featured on Homepage">${p.featured ? '★ Featured' : '☆ Feature'}</button>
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
        const targetId = p._id || p.slug;
        const nextStatus = p.status === 'published' ? 'draft' : 'published';
        window.Admin.setButtonBusy(btn, true, '...');
        try {
          const res = await window.api.updateProject(targetId, { status: nextStatus });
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
        const targetId = p._id || p.slug;
        window.Admin.setButtonBusy(btn, true, '...');
        try {
          const res = await window.api.updateProject(targetId, { featured: !p.featured });
          if (res?.success) {
            window.Admin.showToast(
              p.featured
                ? 'Removed from Homepage Featured'
                : p.status === 'published'
                  ? 'Featured on Homepage'
                  : 'Marked Featured (will appear on Homepage once published)',
              'success'
            );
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

  function applyModalReadOnlyState(readOnly) {
    const form = document.getElementById('projectForm');
    if (!form) return;
    form.querySelectorAll('input, textarea, select').forEach((el) => {
      if (el.type === 'hidden') return;
      el.disabled = Boolean(readOnly);
    });
    const submitBtn = form.querySelector('button[type="submit"]');
    if (submitBtn) submitBtn.classList.toggle('is-hidden', Boolean(readOnly));
  }

  function openModal(p = null) {
    const isReadOnly = currentRole === 'viewer';
    if (!p && isReadOnly) {
      window.Admin.showToast('Viewer accounts cannot create projects.', 'error');
      return;
    }

    const modal = document.getElementById('projectModal');
    const title = document.getElementById('projectModalTitle');
    const delBtn = document.getElementById('deleteProjectModalBtn');
    const form = document.getElementById('projectForm');
    form?.reset();

    slugManuallyEdited = Boolean(p && p.slug);
    editingImageCaptions = new Map();
    if (Array.isArray(p?.images)) {
      p.images.forEach((img) => {
        if (img && img.url && img.caption) {
          editingImageCaptions.set(String(img.url).trim(), String(img.caption));
        }
      });
    }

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

    document.getElementById('projImages').value = (p?.images || []).map((i) => i.url).filter(Boolean).join('\n');
    const uploadStatus = document.getElementById('projUploadStatus');
    if (uploadStatus) uploadStatus.textContent = DEFAULT_UPLOAD_HINT;

    renderImagesPreview();
    applyModalReadOnlyState(isReadOnly);

    if (title) {
      title.textContent = p ? (isReadOnly ? `View: ${p.title}` : `Edit: ${p.title}`) : 'Create New Project';
    }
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
    document.getElementById('projFeaturedFilter')?.addEventListener('change', renderTable);

    document.getElementById('newProjectBtn')?.addEventListener('click', () => openModal(null));
    document.getElementById('closeProjectModal')?.addEventListener('click', closeModal);
    document.getElementById('cancelProjectModal')?.addEventListener('click', closeModal);

    const projectModalEl = document.getElementById('projectModal');
    projectModalEl?.addEventListener('click', (e) => {
      if (e.target === projectModalEl && !isSavingProject) closeModal();
    });

    const ghModal = document.getElementById('githubImportModal');
    ghModal?.addEventListener('click', (e) => {
      if (e.target === ghModal) ghModal.classList.remove('open');
    });

    document.addEventListener('keydown', (e) => {
      if (e.key !== 'Escape') return;
      if (ghModal?.classList.contains('open')) {
        ghModal.classList.remove('open');
        return;
      }
      if (projectModalEl?.classList.contains('open') && !isSavingProject) {
        closeModal();
      }
    });

    const titleInput = document.getElementById('projTitle');
    const slugInput = document.getElementById('projSlug');
    slugInput?.addEventListener('input', () => {
      slugManuallyEdited = Boolean(slugInput.value.trim());
    });
    titleInput?.addEventListener('input', () => {
      const id = document.getElementById('projId')?.value.trim();
      if (!id && !slugManuallyEdited && slugInput) {
        slugInput.value = slugifyTitle(titleInput.value);
      }
    });

    document.getElementById('projImages')?.addEventListener('input', renderImagesPreview);

    document.getElementById('projImageUpload')?.addEventListener('change', async (e) => {
      if (currentRole === 'viewer') return;
      const inputEl = e.target;
      const file = inputEl.files?.[0];
      if (!file) return;

      if (!String(file.type || '').startsWith('image/')) {
        window.Admin.showToast('Please select a valid image file (PNG, JPG, WebP, GIF, SVG).', 'error');
        inputEl.value = '';
        return;
      }
      if (file.size > 10 * 1024 * 1024) {
        window.Admin.showToast('Image exceeds the 10MB upload limit.', 'error');
        inputEl.value = '';
        return;
      }

      const statusEl = document.getElementById('projUploadStatus');
      inputEl.disabled = true;
      if (statusEl) statusEl.textContent = `Uploading ${file.name}...`;

      try {
        const res = await window.api.uploadFile(file, 'projects');
        if (res?.url) {
          const area = document.getElementById('projImages');
          const currentUrls = getImageUrlsFromTextarea();
          if (!currentUrls.includes(res.url)) {
            currentUrls.push(res.url);
            area.value = currentUrls.join('\n');
          }
          renderImagesPreview();
          window.Admin.showToast('Image uploaded to gallery!', 'success');
        } else {
          window.Admin.showToast(res?.message || 'Image upload failed', 'error');
        }
      } catch (err) {
        window.Admin.showToast(err.message || 'Image upload failed', 'error');
      } finally {
        inputEl.disabled = false;
        inputEl.value = '';
        if (statusEl) statusEl.textContent = DEFAULT_UPLOAD_HINT;
      }
    });

    document.getElementById('projectForm')?.addEventListener('submit', async (e) => {
      e.preventDefault();
      if (currentRole === 'viewer') {
        window.Admin.showToast('Viewer accounts cannot save project changes.', 'error');
        return;
      }
      if (isSavingProject) return;

      const id = document.getElementById('projId').value.trim();
      const titleVal = document.getElementById('projTitle').value.trim();
      const descVal = document.getElementById('projDescription').value.trim();
      const rawSlug = document.getElementById('projSlug').value.trim();
      const githubVal = document.getElementById('projGithub').value.trim();
      const liveVal = document.getElementById('projLive').value.trim();
      const credsUrlVal = document.getElementById('projCredsUrl').value.trim();
      const imageUrls = getImageUrlsFromTextarea();

      if (!titleVal) {
        window.Admin.showToast('Project Title is required.', 'error');
        document.getElementById('projTitle')?.focus();
        return;
      }
      if (!descVal) {
        window.Admin.showToast('Short Summary is required.', 'error');
        document.getElementById('projDescription')?.focus();
        return;
      }
      if (rawSlug && !slugifyTitle(rawSlug)) {
        window.Admin.showToast('Slug must include letters or numbers (e.g., my-project).', 'error');
        document.getElementById('projSlug')?.focus();
        return;
      }
      if (!isValidOptionalUrl(githubVal)) {
        window.Admin.showToast('GitHub URL must start with https:// or http:// (or leave blank).', 'error');
        document.getElementById('projGithub')?.focus();
        return;
      }
      if (!isValidOptionalUrl(liveVal)) {
        window.Admin.showToast('Live URL must start with https:// or http:// (or leave blank).', 'error');
        document.getElementById('projLive')?.focus();
        return;
      }
      if (!isValidOptionalUrl(credsUrlVal)) {
        window.Admin.showToast('Demo Access URL must start with https://, http://, or / (or leave blank).', 'error');
        document.getElementById('projCredsUrl')?.focus();
        return;
      }
      const badImageUrl = imageUrls.find((u) => !isValidOptionalUrl(u));
      if (badImageUrl) {
        window.Admin.showToast(`Invalid image URL: ${badImageUrl}. Use /uploads/... or https://...`, 'error');
        document.getElementById('projImages')?.focus();
        return;
      }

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
      const images = imageUrls.map((url, idx) => ({
        url,
        caption: editingImageCaptions.get(url) || '',
        isHero: idx === 0
      }));

      const fbQuote = document.getElementById('projFeedbackQuote').value.trim();
      const fbName = document.getElementById('projFeedbackName').value.trim();
      const fbRole = document.getElementById('projFeedbackRole').value.trim();

      const payload = {
        title: titleVal,
        slug: rawSlug ? slugifyTitle(rawSlug) : undefined,
        category: document.getElementById('projCategory').value,
        status: document.getElementById('projStatus').value,
        featured: document.getElementById('projFeatured').checked,
        description: descVal,
        longDescription: document.getElementById('projLongDesc').value.trim(),
        purpose: document.getElementById('projPurpose').value.trim(),
        inspiration: document.getElementById('projInspiration').value.trim(),
        personalNote: document.getElementById('projPersonalNote').value.trim(),
        role: document.getElementById('projRole').value.trim(),
        timeline: document.getElementById('projTimeline').value.trim(),
        duration: document.getElementById('projDuration').value.trim(),
        links: {
          github: githubVal,
          live: liveVal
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
          adminUrl: credsUrlVal,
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
      isSavingProject = true;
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
        isSavingProject = false;
        window.Admin.setButtonBusy(submitBtn, false);
      }
    });

    document.getElementById('deleteProjectModalBtn')?.addEventListener('click', async function () {
      if (currentRole !== 'admin') {
        window.Admin.showToast('Only Owners / Admins can delete projects.', 'error');
        return;
      }
      const id = document.getElementById('projId').value.trim();
      if (!id) return;
      const projTitle = document.getElementById('projTitle').value.trim() || 'this project';
      const ok = await window.Admin.confirm({
        title: 'Delete Project',
        message: `Delete "${projTitle}" permanently? Shared media files used by other items are kept safely.`,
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

    document.getElementById('openImportGithubBtn')?.addEventListener('click', async () => {
      if (currentRole === 'viewer') return;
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
      if (currentRole === 'viewer') return;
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
    if (window.AdminShell && typeof window.AdminShell.subscribeRealtime === 'function') {
      let _projRtTimer = null;
      window.AdminShell.subscribeRealtime((evName, payload) => {
        if (evName !== 'cms:updated') return;
        const dom = String(payload?.domain || '').toLowerCase();
        if (dom && dom !== 'projects' && dom !== 'github') return;
        if (document.querySelector('.modal-overlay.open, .modal-overlay.active')) return;
        clearTimeout(_projRtTimer);
        _projRtTimer = setTimeout(() => { loadProjects().catch(() => {}); }, 250);
      });
    }
  }

  document.addEventListener('DOMContentLoaded', init);
})();
