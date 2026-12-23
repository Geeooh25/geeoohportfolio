(function () {
  'use strict';

  const esc = (v) => (window.Admin ? window.Admin.escapeHTML(v) : String(v || ''));
  let allItems = [];
  let activeStatus = 'all';
  let currentRole = 'admin';
  let currentRating = 5;
  let hoverRating = 0;
  let modalDirty = false;

  function clampStarRating(val) {
    const n = Number(val);
    if (!Number.isFinite(n) || !Number.isInteger(n) || n < 1 || n > 5) return 5;
    return n;
  }

  function renderStarPicker() {
    const starsWrap = document.getElementById('testRatingStars');
    const readoutEl = document.getElementById('testRatingText');
    const hiddenEl = document.getElementById('testRating');
    if (hiddenEl) hiddenEl.value = String(currentRating);

    const visualVal = hoverRating > 0 ? hoverRating : currentRating;
    if (starsWrap) {
      starsWrap.querySelectorAll('.star-rate-btn').forEach((btn) => {
        const val = Number(btn.getAttribute('data-value') || 0);
        const isFilled = val <= visualVal;
        const isChecked = val === currentRating;
        btn.classList.toggle('is-active', isFilled);
        btn.classList.toggle('is-hover', hoverRating > 0 && val <= hoverRating);
        btn.setAttribute('aria-checked', String(isChecked));
        btn.tabIndex = isChecked ? 0 : -1;
        btn.disabled = currentRole === 'viewer';
      });
    }
    if (readoutEl) {
      readoutEl.textContent = `${visualVal} / 5 ${visualVal === 1 ? 'Star' : 'Stars'}`;
    }
  }

  function setStarRating(val, { markDirty = false } = {}) {
    const next = Math.min(5, Math.max(1, Math.round(Number(val) || 5)));
    currentRating = next;
    hoverRating = 0;
    renderStarPicker();
    if (markDirty) modalDirty = true;
  }

  async function loadTestimonials() {
    try {
      const res = await window.api.getAdminTestimonials();
      allItems = res?.success && Array.isArray(res.testimonials) ? res.testimonials : [];
      renderGrid();
    } catch (err) {
      const grid = document.getElementById('testimonialsGrid');
      if (grid) grid.innerHTML = `<div class="activity-empty">${esc(err.message || 'Unable to load testimonials.')}</div>`;
    }
  }

  function parseMetrics(raw) {
    return String(raw || '')
      .split(/\r?\n/)
      .map((line) => line.trim())
      .filter(Boolean)
      .map((line) => {
        const parts = line.split('|');
        return { value: (parts[0] || '').trim(), label: (parts[1] || '').trim() };
      })
      .filter((m) => m.value);
  }

  function renderGrid() {
    const grid = document.getElementById('testimonialsGrid');
    if (!grid) return;
    const list = allItems.filter((t) => activeStatus === 'all' || t.status === activeStatus);
    if (!list.length) {
      grid.innerHTML = '<div class="activity-empty">No testimonials in this view.</div>';
      return;
    }

    grid.innerHTML = list
      .map((t) => {
        const rating = Math.min(5, Math.max(1, Math.round(Number(t.rating || 5))));
        const stars = Array.from({ length: 5 }, (_, i) => `<span class="star ${i < rating ? 'filled' : ''}">★</span>`).join('');
        const metrics = Array.isArray(t.impact?.metrics) ? t.impact.metrics : [];
        const initials = (t.name || 'C').trim().charAt(0).toUpperCase();
        const isPublic = t.status === 'approved';
        const fullIdx = allItems.findIndex((x) => x._id === t._id);

        return `
        <div class="testimonial-card-admin ${isPublic ? '' : 'unapproved'}" data-id="${esc(t._id)}">
          <div class="testimonial-card-top">
            <div class="testimonial-avatar-admin">${esc(initials)}</div>
            <div class="testimonial-info">
              <span class="testimonial-name">${esc(t.name)} ${t.featured ? '<span class="admin-role-pill featured-inline-pill">Featured</span>' : ''}</span>
              <span class="testimonial-role">${esc(t.role || '')}${t.company ? ' @ ' + esc(t.company) : ''}</span>
              <div class="testimonial-stars" title="${rating} out of 5 stars">${stars} <span class="testimonial-rating-num">${rating}/5</span></div>
            </div>
            <span class="${isPublic ? 'admin-badge-ok' : 'admin-badge-warn'}">${esc(t.status || 'approved')}</span>
          </div>
          <blockquote class="testimonial-quote">"${esc(t.quote)}"</blockquote>
          ${
            metrics.length
              ? `<div class="testimonial-metrics-tags">${metrics
                  .map((m) => `<span class="metric-pill">${esc(m.value)}${m.label ? ' ' + esc(m.label) : ''}</span>`)
                  .join('')}</div>`
              : ''
          }
          <div class="testimonial-actions">
            ${
              currentRole !== 'viewer'
                ? `<button type="button" class="js-move-test" data-id="${esc(t._id)}" data-dir="-1" title="Move earlier" ${fullIdx <= 0 ? 'disabled' : ''}><span class="material-symbols-outlined">arrow_upward</span></button>
                   <button type="button" class="js-move-test" data-id="${esc(t._id)}" data-dir="1" title="Move later" ${fullIdx >= allItems.length - 1 ? 'disabled' : ''}><span class="material-symbols-outlined">arrow_downward</span></button>
                   <button type="button" class="js-toggle-feat-test ${t.featured ? 'is-featured' : ''}" data-id="${esc(t._id)}" title="${t.featured ? 'Remove featured highlight' : 'Feature testimonial'}"><span class="material-symbols-outlined">${t.featured ? 'star' : 'star_outline'}</span></button>
                   <button type="button" class="js-toggle-approve" data-id="${esc(t._id)}" title="${isPublic ? 'Hide from public' : 'Approve for public'}"><span class="material-symbols-outlined">${isPublic ? 'visibility_off' : 'check_circle'}</span></button>
                   <button type="button" class="js-edit-test" data-id="${esc(t._id)}" title="Edit"><span class="material-symbols-outlined">edit</span></button>`
                : ''
            }
            ${
              currentRole === 'admin'
                ? `<button type="button" class="danger js-del-test" data-id="${esc(t._id)}" title="Delete"><span class="material-symbols-outlined">delete</span></button>`
                : ''
            }
          </div>
        </div>
      `;
      })
      .join('');

    grid.querySelectorAll('.js-toggle-approve').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const item = allItems.find((x) => x._id === btn.getAttribute('data-id'));
        if (!item) return;
        const nextStatus = item.status === 'approved' ? 'hidden' : 'approved';
        window.Admin.setButtonBusy(btn, true);
        try {
          const res = await window.api.updateTestimonial(item._id, { status: nextStatus });
          if (res?.success) {
            window.Admin.showToast(`Marked as ${nextStatus}`, 'success');
            await loadTestimonials();
          } else {
            window.Admin.showToast(res?.message || 'Update failed', 'error');
          }
        } catch (err) {
          window.Admin.showToast(err.message || 'Update failed', 'error');
        } finally {
          window.Admin.setButtonBusy(btn, false);
        }
      });
    });

    grid.querySelectorAll('.js-toggle-feat-test').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const item = allItems.find((x) => x._id === btn.getAttribute('data-id'));
        if (!item) return;
        const nextFeatured = !item.featured;
        window.Admin.setButtonBusy(btn, true);
        try {
          const res = await window.api.updateTestimonial(item._id, { featured: nextFeatured });
          if (res?.success) {
            window.Admin.showToast(nextFeatured ? 'Featured testimonial enabled' : 'Removed featured highlight', 'success');
            await loadTestimonials();
          } else {
            window.Admin.showToast(res?.message || 'Update failed', 'error');
          }
        } catch (err) {
          window.Admin.showToast(err.message || 'Update failed', 'error');
        } finally {
          window.Admin.setButtonBusy(btn, false);
        }
      });
    });

    grid.querySelectorAll('.js-move-test').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const id = btn.getAttribute('data-id');
        const dir = Number(btn.getAttribute('data-dir') || 0);
        const idx = allItems.findIndex((x) => x._id === id);
        const swapIdx = idx + dir;
        if (idx < 0 || swapIdx < 0 || swapIdx >= allItems.length) return;
        const reordered = allItems.slice();
        [reordered[idx], reordered[swapIdx]] = [reordered[swapIdx], reordered[idx]];
        window.Admin.setButtonBusy(btn, true);
        try {
          const res = await window.api.reorderTestimonials(reordered.map((x) => x._id));
          if (res?.success && Array.isArray(res.testimonials)) {
            allItems = res.testimonials;
            renderGrid();
            window.Admin.showToast('Testimonial order updated', 'success');
          }
        } catch (err) {
          window.Admin.showToast(err.message || 'Reorder failed', 'error');
        } finally {
          window.Admin.setButtonBusy(btn, false);
        }
      });
    });

    grid.querySelectorAll('.js-edit-test').forEach((btn) => {
      btn.addEventListener('click', () => {
        const item = allItems.find((x) => x._id === btn.getAttribute('data-id'));
        if (item) openModal(item);
      });
    });

    grid.querySelectorAll('.js-del-test').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const id = btn.getAttribute('data-id');
        if (!id) return;
        const ok = await window.Admin.confirm({
          title: 'Delete Testimonial',
          message: 'Delete this testimonial permanently?',
          confirmLabel: 'Delete',
          dangerous: true
        });
        if (!ok) return;
        window.Admin.setButtonBusy(btn, true);
        try {
          const res = await window.api.deleteTestimonial(id);
          if (res?.success) {
            window.Admin.showToast('Testimonial deleted', 'success');
            await loadTestimonials();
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

  function openModal(item = null) {
    document.getElementById('testForm')?.reset();
    document.getElementById('testId').value = item?._id || '';
    document.getElementById('testName').value = item?.name || '';
    document.getElementById('testRole').value = item?.role || '';
    document.getElementById('testCompany').value = item?.company || '';
    document.getElementById('testQuote').value = item?.quote || '';
    document.getElementById('testMetrics').value = Array.isArray(item?.impact?.metrics)
      ? item.impact.metrics.map((m) => `${m.value}${m.label ? ' | ' + m.label : ''}`).join('\n')
      : '';
    document.getElementById('testStatus').value = item?.status || 'approved';
    document.getElementById('testOrder').value = item?.order ?? 0;
    document.getElementById('testFeatured').checked = Boolean(item?.featured);
    document.getElementById('testModalTitle').textContent = item ? `Edit: ${item.name}` : 'Add Testimonial';
    document.getElementById('deleteTestBtn')?.classList.toggle('is-hidden', !(item && currentRole === 'admin'));

    const isViewer = currentRole === 'viewer';
    document.querySelectorAll('#testForm input, #testForm select, #testForm textarea').forEach((el) => {
      el.disabled = isViewer;
    });

    setStarRating(clampStarRating(item?.rating ?? 5), { markDirty: false });
    modalDirty = false;
    document.getElementById('testModal')?.classList.add('open');
  }

  async function requestCloseModal() {
    if (modalDirty && currentRole !== 'viewer') {
      const ok = await window.Admin.confirm({
        title: 'Discard Unsaved Changes?',
        message: 'You have unsaved edits in this testimonial. Leave without saving?',
        confirmLabel: 'Discard Changes',
        dangerous: true
      });
      if (!ok) return;
    }
    modalDirty = false;
    document.getElementById('testModal')?.classList.remove('open');
  }

  function wireStarPickerEvents() {
    const starsWrap = document.getElementById('testRatingStars');
    if (!starsWrap) return;

    starsWrap.addEventListener('click', (e) => {
      if (currentRole === 'viewer') return;
      const btn = e.target.closest('.star-rate-btn');
      if (!btn) return;
      const val = Number(btn.getAttribute('data-value') || 0);
      if (val >= 1 && val <= 5) setStarRating(val, { markDirty: true });
    });

    starsWrap.addEventListener('mouseover', (e) => {
      if (currentRole === 'viewer') return;
      const btn = e.target.closest('.star-rate-btn');
      if (!btn) return;
      const val = Number(btn.getAttribute('data-value') || 0);
      if (val >= 1 && val <= 5 && hoverRating !== val) {
        hoverRating = val;
        renderStarPicker();
      }
    });

    starsWrap.addEventListener('mouseleave', () => {
      if (hoverRating !== 0) {
        hoverRating = 0;
        renderStarPicker();
      }
    });

    starsWrap.addEventListener('keydown', (e) => {
      if (currentRole === 'viewer') return;
      let nextVal = null;
      if (e.key === 'ArrowRight' || e.key === 'ArrowUp') {
        nextVal = Math.min(5, currentRating + 1);
      } else if (e.key === 'ArrowLeft' || e.key === 'ArrowDown') {
        nextVal = Math.max(1, currentRating - 1);
      } else if (e.key === 'Home') {
        nextVal = 1;
      } else if (e.key === 'End') {
        nextVal = 5;
      } else if (/^[1-5]$/.test(e.key)) {
        nextVal = Number(e.key);
      }
      if (nextVal !== null) {
        e.preventDefault();
        setStarRating(nextVal, { markDirty: true });
        starsWrap.querySelector(`.star-rate-btn[data-value="${nextVal}"]`)?.focus();
      }
    });
  }

  async function init() {
    const user = await window.AdminShell.ready();
    currentRole = user?.role || 'admin';
    wireStarPickerEvents();
    await loadTestimonials();

    document.getElementById('testStatusTabs')?.addEventListener('click', (e) => {
      const btn = e.target.closest('.admin-tab-btn');
      if (!btn) return;
      document.querySelectorAll('#testStatusTabs .admin-tab-btn').forEach((b) => b.classList.remove('active'));
      btn.classList.add('active');
      activeStatus = btn.getAttribute('data-status') || 'all';
      renderGrid();
    });

    ['testName', 'testRole', 'testCompany', 'testQuote', 'testMetrics', 'testStatus', 'testOrder', 'testFeatured'].forEach((id) => {
      const el = document.getElementById(id);
      if (!el) return;
      el.addEventListener(el.tagName === 'SELECT' || el.type === 'checkbox' ? 'change' : 'input', () => {
        modalDirty = true;
      });
    });

    document.getElementById('newTestBtn')?.addEventListener('click', () => openModal(null));
    document.getElementById('closeTestModal')?.addEventListener('click', requestCloseModal);
    document.getElementById('cancelTestModal')?.addEventListener('click', requestCloseModal);
    window.Admin?.bindDirtyModal?.(document.getElementById('testModal'), requestCloseModal);

    document.getElementById('testForm')?.addEventListener('submit', async (e) => {
      e.preventDefault();
      if (currentRole === 'viewer') return;
      const id = document.getElementById('testId').value.trim();
      const name = document.getElementById('testName').value.trim();
      const quote = document.getElementById('testQuote').value.trim();
      const ratingVal = Number(document.getElementById('testRating').value);

      if (!name || !quote) {
        window.Admin.showToast('Author name and quote are required.', 'error');
        return;
      }
      if (!Number.isInteger(ratingVal) || ratingVal < 1 || ratingVal > 5) {
        window.Admin.showToast('Rating must be a whole number from 1 to 5 stars.', 'error');
        return;
      }

      const payload = {
        name,
        role: document.getElementById('testRole').value.trim(),
        company: document.getElementById('testCompany').value.trim(),
        rating: ratingVal,
        quote,
        impact: { metrics: parseMetrics(document.getElementById('testMetrics').value) },
        status: document.getElementById('testStatus').value,
        order: Number(document.getElementById('testOrder').value) || 0,
        featured: document.getElementById('testFeatured').checked
      };

      const submitBtn = e.target.querySelector('button[type="submit"]');
      window.Admin.setButtonBusy(submitBtn, true, 'Saving...');
      try {
        const res = id ? await window.api.updateTestimonial(id, payload) : await window.api.createTestimonial(payload);
        if (res?.success) {
          modalDirty = false;
          window.Admin.showToast(id ? 'Testimonial updated!' : 'Testimonial created!', 'success');
          document.getElementById('testModal')?.classList.remove('open');
          await loadTestimonials();
        } else {
          window.Admin.showToast(res?.message || 'Save failed', 'error');
        }
      } catch (err) {
        window.Admin.showToast(err.message || 'Save failed', 'error');
      } finally {
        window.Admin.setButtonBusy(submitBtn, false);
      }
    });

    document.getElementById('deleteTestBtn')?.addEventListener('click', async function () {
      const id = document.getElementById('testId').value.trim();
      if (!id) return;
      const ok = await window.Admin.confirm({
        title: 'Delete Testimonial',
        message: 'Delete this testimonial permanently?',
        confirmLabel: 'Delete',
        dangerous: true
      });
      if (!ok) return;
      window.Admin.setButtonBusy(this, true, 'Deleting...');
      try {
        const res = await window.api.deleteTestimonial(id);
        if (res?.success) {
          modalDirty = false;
          window.Admin.showToast('Testimonial deleted', 'success');
          document.getElementById('testModal')?.classList.remove('open');
          await loadTestimonials();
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
      let _testRtTimer = null;
      window.AdminShell.subscribeRealtime((evName, payload) => {
        if (evName !== 'cms:updated') return;
        const dom = String(payload?.domain || '').toLowerCase();
        if (dom && dom !== 'testimonials') return;
        if (document.getElementById('testModal')?.classList.contains('open')) return;
        clearTimeout(_testRtTimer);
        _testRtTimer = setTimeout(() => { loadTestimonials().catch(() => {}); }, 250);
      });
    }
  }

  document.addEventListener('DOMContentLoaded', init);
})();
