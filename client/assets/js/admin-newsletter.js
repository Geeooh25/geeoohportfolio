(function () {
  'use strict';

  const esc = (v) => (window.Admin ? window.Admin.escapeHTML(v) : String(v || ''));
  let allSubscribers = [];
  let currentRole = 'admin';

  async function loadSubscribers() {
    try {
      const res = await window.api.getNewsletterSubscribers();
      allSubscribers = res?.success && Array.isArray(res.subscribers) ? res.subscribers : [];
      const sum = res?.summary || {
        total: allSubscribers.length,
        active: allSubscribers.filter((s) => s.status === 'active').length,
        unsubscribed: allSubscribers.filter((s) => s.status !== 'active').length
      };
      document.getElementById('nlTotal').textContent = String(sum.total || 0);
      document.getElementById('nlActive').textContent = String(sum.active || 0);
      document.getElementById('nlUnsubscribed').textContent = String(sum.unsubscribed || 0);
      renderTable();
    } catch (err) {
      const body = document.getElementById('nlTableBody');
      if (body) body.innerHTML = `<tr><td colspan="5" class="activity-empty">${esc(err.message || 'Unable to load subscribers.')}</td></tr>`;
    }
  }

  function renderTable() {
    const body = document.getElementById('nlTableBody');
    if (!body) return;
    const query = (document.getElementById('nlSearch')?.value || '').trim().toLowerCase();
    const status = document.getElementById('nlStatusFilter')?.value || 'all';

    const list = allSubscribers.filter((sub) => {
      if (status !== 'all' && sub.status !== status) return false;
      if (query) {
        const hay = `${sub.email} ${sub.name || ''} ${sub.source || ''}`.toLowerCase();
        if (!hay.includes(query)) return false;
      }
      return true;
    });

    if (!list.length) {
      body.innerHTML = '<tr><td colspan="5" class="activity-empty">No subscribers match the current filter.</td></tr>';
      return;
    }

    body.innerHTML = list
      .map((s) => {
        const isActive = s.status === 'active';
        const rawDate = s.createdAt || s.subscribedAt;
        const dateStr = rawDate ? new Date(rawDate).toLocaleDateString() : '—';
        return `
        <tr>
          <td>
            <div class="table-title">${esc(s.email)}</div>
            ${s.name ? `<div class="table-subtitle">${esc(s.name)}</div>` : ''}
          </td>
          <td><span class="table-badge">${esc(s.source || 'homepage')}</span></td>
          <td><span class="${isActive ? 'admin-badge-ok' : 'admin-badge-warn'}">${esc(s.status || 'active')}</span></td>
          <td>${esc(dateStr)}</td>
          <td class="text-right-col">
            <div class="table-actions table-actions-right">
              ${
                currentRole !== 'viewer'
                  ? `<button type="button" class="js-toggle-nl" data-id="${esc(s._id)}" title="${isActive ? 'Unsubscribe' : 'Reactivate'}"><span class="material-symbols-outlined">${isActive ? 'unsubscribe' : 'mark_email_read'}</span></button>`
                  : ''
              }
              ${
                currentRole === 'admin'
                  ? `<button type="button" class="danger js-del-nl" data-id="${esc(s._id)}" title="Delete subscriber"><span class="material-symbols-outlined">delete</span></button>`
                  : ''
              }
            </div>
          </td>
        </tr>
      `;
      })
      .join('');

    body.querySelectorAll('.js-toggle-nl').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const sub = allSubscribers.find((x) => x._id === btn.getAttribute('data-id'));
        if (!sub) return;
        const nextStatus = sub.status === 'active' ? 'unsubscribed' : 'active';
        window.Admin.setButtonBusy(btn, true);
        try {
          const res = await window.api.updateNewsletterSubscriber(sub._id, { status: nextStatus });
          if (res?.success) {
            window.Admin.showToast(`Subscriber marked ${nextStatus}`, 'success');
            await loadSubscribers();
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

    body.querySelectorAll('.js-del-nl').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const id = btn.getAttribute('data-id');
        if (!id) return;
        const ok = await window.Admin.confirm({
          title: 'Delete Subscriber',
          message: 'Remove this subscriber record permanently?',
          confirmLabel: 'Remove Subscriber',
          dangerous: true
        });
        if (!ok) return;
        window.Admin.setButtonBusy(btn, true);
        try {
          const res = await window.api.deleteNewsletterSubscriber(id);
          if (res?.success) {
            window.Admin.showToast('Subscriber deleted', 'success');
            await loadSubscribers();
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

  async function downloadExport(format, triggerBtn) {
    window.Admin.setButtonBusy(triggerBtn, true, 'Exporting...');
    try {
      const url = `${window.API_CONFIG.BASE_URL}/admin/newsletter/export?format=${encodeURIComponent(format)}`;
      const res = await fetch(url, {
        method: 'GET',
        credentials: 'include',
        headers: { 'X-Requested-With': 'XMLHttpRequest' }
      });
      if (!res.ok) {
        const errData = await window.Admin.parseResponseJson(res);
        throw new Error(errData?.message || `Export failed (HTTP ${res.status})`);
      }
      const blob = await res.blob();
      const objUrl = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = objUrl;
      a.download = format === 'json' ? 'geeooh-newsletter.json' : 'geeooh-newsletter.csv';
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(objUrl);
      window.Admin.showToast(`Exported ${format.toUpperCase()}`, 'success');
    } catch (err) {
      window.Admin.showToast(err.message || 'Export failed', 'error');
    } finally {
      window.Admin.setButtonBusy(triggerBtn, false);
    }
  }

  async function init() {
    const user = await window.AdminShell.ready();
    currentRole = user?.role || 'admin';
    await loadSubscribers();

    document.getElementById('nlSearch')?.addEventListener('input', renderTable);
    document.getElementById('nlStatusFilter')?.addEventListener('change', renderTable);
    document.getElementById('exportCsvBtn')?.addEventListener('click', function () { downloadExport('csv', this); });
    document.getElementById('exportJsonBtn')?.addEventListener('click', function () { downloadExport('json', this); });
  }

  document.addEventListener('DOMContentLoaded', init);
})();
