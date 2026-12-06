(function () {
  'use strict';

  const esc = (v) => (window.Admin ? window.Admin.escapeHTML(v) : String(v || ''));
  let allItems = [];
  let activeStatus = 'all';
  let currentRole = 'admin';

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
        const rating = Math.min(5, Math.max(1, Number(t.rating || 5)));
        const stars = Array.from({ length: 5 }, (_, i) => `<span class="star ${i < rating ? 'filled' : ''}">★</span>`).join('');
        const metrics = Array.isArray(t.impact?.metrics) ? t.impact.metrics : [];
        const initials = (t.name || 'C').trim().charAt(0).toUpperCase();
        const isPublic = t.status === 'approved';

        return `
        <div class="testimonial-card-admin ${isPublic ? '' : 'unapproved'}" data-id="${esc(t._id)}">
          <div class="testimonial-card-top">
            <div class="testimonial-avatar-admin">${esc(initials)}</div>
            <div class="testimonial-info">
              <span class="testimonial-name">${esc(t.name)} ${t.featured ? '<span class="admin-role-pill featured-inline-pill">Featured</span>' : ''}</span>
              <span class="testimonial-role">${esc(t.role || '')}${t.company ? ' @ ' + esc(t.company) : ''}</span>
              <div class="testimonial-stars">${stars}</div>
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
                ? `<button type="button" class="js-toggle-approve" data-id="${esc(t._id)}" title="${isPublic ? 'Hide from public' : 'Approve for public'}"><span class="material-symbols-outlined">${isPublic ? 'visibility_off' : 'check_circle'}</span></button>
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
    document.getElementById('testRating').value = String(item?.rating || 5);
    document.getElementById('testQuote').value = item?.quote || '';
    document.getElementById('testMetrics').value = Array.isArray(item?.impact?.metrics)
      ? item.impact.metrics.map((m) => `${m.value}${m.label ? ' | ' + m.label : ''}`).join('\n')
      : '';
    document.getElementById('testStatus').value = item?.status || 'approved';
    document.getElementById('testOrder').value = item?.order ?? 0;
    document.getElementById('testFeatured').checked = Boolean(item?.featured);
    document.getElementById('testModalTitle').textContent = item ? `Edit: ${item.name}` : 'Add Testimonial';
    document.getElementById('deleteTestBtn')?.classList.toggle('is-hidden', !(item && currentRole === 'admin'));
    document.getElementById('testModal')?.classList.add('open');
  }

  async function init() {
    const user = await window.AdminShell.ready();
    currentRole = user?.role || 'admin';
    await loadTestimonials();

    document.getElementById('testStatusTabs')?.addEventListener('click', (e) => {
      const btn = e.target.closest('.admin-tab-btn');
      if (!btn) return;
      document.querySelectorAll('#testStatusTabs .admin-tab-btn').forEach((b) => b.classList.remove('active'));
      btn.classList.add('active');
      activeStatus = btn.getAttribute('data-status') || 'all';
      renderGrid();
    });

    document.getElementById('newTestBtn')?.addEventListener('click', () => openModal(null));
    document.getElementById('closeTestModal')?.addEventListener('click', () => document.getElementById('testModal')?.classList.remove('open'));
    document.getElementById('cancelTestModal')?.addEventListener('click', () => document.getElementById('testModal')?.classList.remove('open'));

    document.getElementById('testForm')?.addEventListener('submit', async (e) => {
      e.preventDefault();
      const id = document.getElementById('testId').value.trim();
      const payload = {
        name: document.getElementById('testName').value.trim(),
        role: document.getElementById('testRole').value.trim(),
        company: document.getElementById('testCompany').value.trim(),
        rating: Number(document.getElementById('testRating').value) || 5,
        quote: document.getElementById('testQuote').value.trim(),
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
  }

  document.addEventListener('DOMContentLoaded', init);
})();
