(function () {
  'use strict';

  const esc = (v) => (window.Admin ? window.Admin.escapeHTML(v) : String(v || ''));
  let allSubscribers = [];
  let allCampaigns = [];
  let currentRole = 'admin';
  let currentUser = null;
  let activeSubscriberCount = 0;
  let previewTimer = null;

  function setVal(id, val) {
    const el = document.getElementById(id);
    if (el) el.value = val ?? '';
  }

  function getCampaignFormPayload() {
    return {
      subject: (document.getElementById('nlCampSubject')?.value || '').trim(),
      previewText: (document.getElementById('nlCampPreviewText')?.value || '').trim(),
      eyebrow: (document.getElementById('nlCampEyebrow')?.value || '').trim() || 'STAY IN THE LOOP',
      heading: (document.getElementById('nlCampHeading')?.value || '').trim(),
      intro: (document.getElementById('nlCampIntro')?.value || '').trim(),
      body: (document.getElementById('nlCampBody')?.value || '').trim(),
      ctaLabel: (document.getElementById('nlCampCtaLabel')?.value || '').trim(),
      ctaUrl: (document.getElementById('nlCampCtaUrl')?.value || '').trim(),
      footerNote: (document.getElementById('nlCampFooterNote')?.value || '').trim()
    };
  }

  function fillCampaignForm(c = null) {
    setVal('nlCampId', c?._id || '');
    setVal('nlCampSubject', c?.subject || '');
    setVal('nlCampPreviewText', c?.previewText || '');
    setVal('nlCampEyebrow', c?.eyebrow || 'STAY IN THE LOOP');
    setVal('nlCampHeading', c?.heading || '');
    setVal('nlCampIntro', c?.intro || '');
    setVal('nlCampBody', c?.body || '');
    setVal('nlCampCtaLabel', c?.ctaLabel || '');
    setVal('nlCampCtaUrl', c?.ctaUrl || '');
    setVal('nlCampFooterNote', c?.footerNote || '');
    renderCampaignList();
    renderCampaignPreview();
  }

  function activateNewsletterTab(tab, updateUrl = true) {
    if (!tab) return;
    const btn = document.querySelector(`#newsletterTabs .admin-tab-btn[data-tab="${tab}"]`);
    if (!btn) return;
    document.querySelectorAll('#newsletterTabs .admin-tab-btn').forEach((b) => {
      const on = b === btn;
      b.classList.toggle('active', on);
      b.setAttribute('aria-selected', on ? 'true' : 'false');
    });
    document.querySelectorAll('.settings-panel[data-panel]').forEach((p) => {
      p.classList.toggle('is-hidden', p.getAttribute('data-panel') !== tab);
    });
    if (tab === 'campaigns') {
      renderCampaignPreview();
    } else if (tab === 'my-subscription') {
      loadMySubscriptionStatus();
    }
    if (updateUrl) {
      const url = new URL(window.location.href);
      if (url.searchParams.get('tab') !== tab) {
        url.searchParams.set('tab', tab);
        window.history.pushState({ tab }, '', url.toString());
      }
    }
  }

  async function loadSubscribers() {
    try {
      const res = await window.api.getNewsletterSubscribers();
      allSubscribers = res?.success && Array.isArray(res.subscribers) ? res.subscribers : [];
      const sum = res?.summary || {
        total: allSubscribers.length,
        active: allSubscribers.filter((s) => s.status === 'active').length,
        unsubscribed: allSubscribers.filter((s) => s.status !== 'active').length,
        campaignsCount: allCampaigns.length
      };
      activeSubscriberCount = Number(sum.active || 0);
      document.getElementById('nlTotal').textContent = String(sum.total || 0);
      document.getElementById('nlActive').textContent = String(activeSubscriberCount);
      document.getElementById('nlUnsubscribed').textContent = String(sum.unsubscribed || 0);
      if (typeof sum.campaignsCount === 'number') {
        document.getElementById('nlCampaignCount').textContent = String(sum.campaignsCount);
      }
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
            await Promise.all([loadSubscribers(), loadMySubscriptionStatus()]);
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
            await Promise.all([loadSubscribers(), loadMySubscriptionStatus()]);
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

  async function loadCampaigns() {
    try {
      const res = await window.api.getNewsletterCampaigns();
      allCampaigns = res?.success && Array.isArray(res.campaigns) ? res.campaigns : [];
      document.getElementById('nlCampaignCount').textContent = String(allCampaigns.length);
      renderCampaignList();
    } catch (err) {
      const list = document.getElementById('nlCampaignList');
      if (list) list.innerHTML = `<div class="activity-empty">${esc(err.message || 'Unable to load campaigns.')}</div>`;
    }
  }

  function renderCampaignList() {
    const wrap = document.getElementById('nlCampaignList');
    if (!wrap) return;
    if (!allCampaigns.length) {
      wrap.innerHTML = '<div class="activity-empty">No newsletter campaigns created yet.</div>';
      return;
    }
    const selectedId = document.getElementById('nlCampId')?.value || '';
    wrap.innerHTML = allCampaigns
      .map((c) => {
        const isSent = c.status === 'sent' || c.status === 'partial';
        const statsText = isSent || c.sentAt
          ? `Sent ${c.sentCount || 0} / ${c.recipientTotal || 0}${c.failedCount ? ` (${c.failedCount} failed)` : ''} · ${new Date(c.sentAt || c.updatedAt).toLocaleString()}`
          : `Draft · Updated ${new Date(c.updatedAt || c.createdAt).toLocaleDateString()}`;
        return `
        <div class="nl-campaign-item${selectedId === c._id ? ' is-selected' : ''}">
          <div style="min-width:0;flex:1;">
            <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap;">
              <strong class="table-title">${esc(c.subject || c.heading || 'Untitled Campaign')}</strong>
              <span class="${c.status === 'sent' ? 'admin-badge-ok' : 'admin-badge-warn'}">${esc(String(c.status || 'draft').toUpperCase())}</span>
            </div>
            <div class="nl-campaign-meta">${esc(statsText)}</div>
          </div>
          <div class="table-actions">
            <button type="button" class="js-edit-camp" data-id="${esc(c._id)}" title="Load into composer"><span class="material-symbols-outlined">edit</span></button>
            ${
              currentRole !== 'viewer'
                ? `<button type="button" class="js-dup-camp" data-id="${esc(c._id)}" title="Duplicate as new draft"><span class="material-symbols-outlined">content_copy</span></button>`
                : ''
            }
            ${
              currentRole === 'admin'
                ? `<button type="button" class="danger js-del-camp" data-id="${esc(c._id)}" title="Delete campaign"><span class="material-symbols-outlined">delete</span></button>`
                : ''
            }
          </div>
        </div>
      `;
      })
      .join('');

    wrap.querySelectorAll('.js-edit-camp').forEach((btn) => {
      btn.addEventListener('click', () => {
        const c = allCampaigns.find((x) => x._id === btn.getAttribute('data-id'));
        if (c) fillCampaignForm(c);
      });
    });

    wrap.querySelectorAll('.js-dup-camp').forEach((btn) => {
      btn.addEventListener('click', () => {
        const c = allCampaigns.find((x) => x._id === btn.getAttribute('data-id'));
        if (!c) return;
        fillCampaignForm({ ...c, _id: '', subject: `${c.subject || 'Campaign'} (Copy)` });
        window.Admin.showToast('Loaded copy as a new draft.', 'info');
      });
    });

    wrap.querySelectorAll('.js-del-camp').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const id = btn.getAttribute('data-id');
        if (!id) return;
        const ok = await window.Admin.confirm({
          title: 'Delete Campaign',
          message: 'Delete this newsletter campaign record permanently?',
          confirmLabel: 'Delete Campaign',
          dangerous: true
        });
        if (!ok) return;
        window.Admin.setButtonBusy(btn, true);
        try {
          await window.api.deleteNewsletterCampaign(id);
          if (document.getElementById('nlCampId')?.value === id) fillCampaignForm(null);
          window.Admin.showToast('Campaign deleted', 'success');
          await loadCampaigns();
        } catch (err) {
          window.Admin.showToast(err?.message || 'Delete failed', 'error');
        } finally {
          window.Admin.setButtonBusy(btn, false);
        }
      });
    });
  }

  async function renderCampaignPreview() {
    const frame = document.getElementById('nlCampaignPreviewFrame');
    if (!frame) return;
    const draft = getCampaignFormPayload();
    if (!draft.subject && !draft.heading && !draft.intro && !draft.body) {
      draft.subject = 'What We Shipped at GEEOOH';
      draft.heading = 'Engineering Notes & New Releases';
      draft.intro = 'Highlights from recent architecture upgrades, open-source tooling, and system reliability work.';
      draft.body = 'Compose your campaign on the left to inspect the live mobile and desktop layout.';
      draft.ctaLabel = 'Explore Portfolio';
      draft.ctaUrl = window.location.origin;
    }
    try {
      const res = await window.api.previewNewsletterCampaign(draft);
      if (res?.success && res.html) {
        frame.srcdoc = res.html;
      }
    } catch (_) {}
  }

  function scheduleCampaignPreview() {
    clearTimeout(previewTimer);
    previewTimer = setTimeout(renderCampaignPreview, 240);
  }

  async function loadMySubscriptionStatus() {
    const emailEl = document.getElementById('nlSelfEmail');
    const nameEl = document.getElementById('nlSelfName');
    const idEl = document.getElementById('nlSelfIdentity');
    const detailEl = document.getElementById('nlSelfStatusDetail');
    const badgeEl = document.getElementById('nlSelfStatusBadge');
    const subBtn = document.getElementById('nlSelfSubscribeBtn');
    const unsubBtn = document.getElementById('nlSelfUnsubscribeBtn');
    const consentWrap = document.getElementById('nlSelfConsentWrap');
    const consentBox = document.getElementById('nlSelfConsentCheckbox');
    try {
      const res = await window.api.getMyNewsletterStatus();
      const email = res?.email || currentUser?.email || '';
      const name = res?.name || currentUser?.name || '';
      if (emailEl) emailEl.value = email;
      if (nameEl && !nameEl.value) nameEl.value = name;
      if (idEl) idEl.textContent = `${name ? `${name} · ` : ''}${email}`;

      const status = res?.status || 'not_subscribed';
      if (badgeEl) {
        badgeEl.className = status === 'active' ? 'admin-badge-ok' : 'admin-badge-warn';
        badgeEl.textContent =
          status === 'active'
            ? 'Active Opt-in'
            : status === 'unsubscribed'
              ? 'Unsubscribed'
              : status === 'pending'
                ? 'Pending Confirmation'
                : 'Not Subscribed';
      }
      if (detailEl) {
        detailEl.textContent =
          status === 'active'
            ? `Subscribed on ${res.subscribedAt ? new Date(res.subscribedAt).toLocaleDateString() : 'record'} (${res.source || 'admin_opt_in'}).`
            : status === 'unsubscribed'
              ? 'You previously unsubscribed. You can opt back in explicitly anytime.'
              : 'Your admin account is not subscribed to Stay in the Loop campaigns.';
      }
      if (subBtn) subBtn.textContent = status === 'active' ? 'Already Subscribed' : 'Subscribe Me';
      if (subBtn) subBtn.disabled = status === 'active';
      if (unsubBtn) unsubBtn.classList.toggle('is-hidden', status !== 'active');
      if (consentWrap) consentWrap.classList.toggle('is-hidden', status === 'active');
      if (consentBox && status === 'active') consentBox.checked = false;
    } catch (err) {
      if (detailEl) detailEl.textContent = err?.message || 'Unable to check status.';
    }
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

  function applyNewsletterRbac() {
    if (currentRole === 'viewer') {
      document.querySelectorAll('#nlCampaignForm input, #nlCampaignForm textarea').forEach((el) => {
        el.disabled = true;
      });
    }
  }

  async function init() {
    const user = await window.AdminShell.ready();
    currentUser = user || null;
    currentRole = String(user?.role || 'admin').toLowerCase();
    applyNewsletterRbac();

    const testRecipient = document.getElementById('nlTestRecipient');
    if (testRecipient && !testRecipient.value && user?.email) {
      testRecipient.value = user.email;
    }

    await Promise.all([loadSubscribers(), loadCampaigns(), loadMySubscriptionStatus()]);

    const initialTab = new URLSearchParams(window.location.search).get('tab');
    if (initialTab) activateNewsletterTab(initialTab, false);

    document.getElementById('newsletterTabs')?.addEventListener('click', (e) => {
      const btn = e.target.closest('.admin-tab-btn');
      if (!btn) return;
      activateNewsletterTab(btn.getAttribute('data-tab'), true);
    });

    window.addEventListener('popstate', () => {
      const tab = new URLSearchParams(window.location.search).get('tab') || 'subscribers';
      activateNewsletterTab(tab, false);
    });

    document.getElementById('nlSearch')?.addEventListener('input', renderTable);
    document.getElementById('nlStatusFilter')?.addEventListener('change', renderTable);
    document.getElementById('exportCsvBtn')?.addEventListener('click', function () { downloadExport('csv', this); });
    document.getElementById('exportJsonBtn')?.addEventListener('click', function () { downloadExport('json', this); });

    document.getElementById('nlNewDraftBtn')?.addEventListener('click', () => fillCampaignForm(null));
    document.getElementById('nlRefreshCampaignsBtn')?.addEventListener('click', loadCampaigns);
    document.getElementById('nlRefreshPreviewBtn')?.addEventListener('click', renderCampaignPreview);
    document.getElementById('nlCampaignForm')?.addEventListener('input', scheduleCampaignPreview);

    document.querySelectorAll('.nl-preview-vp-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        document.querySelectorAll('.nl-preview-vp-btn').forEach((b) => b.classList.remove('active'));
        btn.classList.add('active');
        const frame = document.getElementById('nlCampaignPreviewFrame');
        if (!frame) return;
        frame.classList.toggle('vp-mobile-375', btn.getAttribute('data-vp') === 'mobile-375');
      });
    });

    document.getElementById('nlCampaignForm')?.addEventListener('submit', async (e) => {
      e.preventDefault();
      if (currentRole === 'viewer') return;
      const id = (document.getElementById('nlCampId')?.value || '').trim();
      const payload = getCampaignFormPayload();
      const btn = document.getElementById('nlSaveDraftBtn');
      window.Admin.setButtonBusy(btn, true, 'Saving...');
      try {
        const res = id
          ? await window.api.updateNewsletterCampaign(id, payload)
          : await window.api.createNewsletterCampaign(payload);
        if (res?.success && res.campaign) {
          setVal('nlCampId', res.campaign._id);
          window.Admin.showToast('Newsletter campaign draft saved.', 'success');
          await Promise.all([loadCampaigns(), loadSubscribers()]);
        } else {
          window.Admin.showToast(res?.message || 'Unable to save draft', 'error');
        }
      } catch (err) {
        window.Admin.showToast(err?.message || 'Unable to save draft', 'error');
      } finally {
        window.Admin.setButtonBusy(btn, false);
      }
    });

    document.getElementById('nlSendTestCampaignBtn')?.addEventListener('click', async function () {
      if (currentRole === 'viewer') return;
      const to = (document.getElementById('nlTestRecipient')?.value || '').trim();
      const banner = document.getElementById('nlTestResultBanner');
      if (banner) {
        banner.className = 'admin-banner-alert is-hidden';
        banner.innerHTML = '';
      }
      window.Admin.setButtonBusy(this, true, 'Sending...');
      try {
        const res = await window.api.sendTestNewsletterCampaign({ ...getCampaignFormPayload(), to });
        if (banner) {
          banner.className = 'admin-banner-alert is-success';
          banner.innerHTML = `<div class="banner-content"><strong>Sent:</strong> ${esc(res?.message || 'Test campaign dispatched.')}</div>`;
        }
        window.Admin.showToast(res?.message || 'Test campaign sent!', 'success');
      } catch (err) {
        const hint = err?.data?.hint ? ` ${err.data.hint}` : '';
        const msg = (err?.message || 'Unable to send test email.') + hint;
        if (banner) {
          banner.className = 'admin-banner-alert is-warning';
          banner.innerHTML = `<div class="banner-content"><strong>Delivery Notice:</strong> ${esc(msg)}</div>`;
        }
        window.Admin.showToast(msg, 'error');
      } finally {
        window.Admin.setButtonBusy(this, false);
      }
    });

    document.getElementById('nlBroadcastBtn')?.addEventListener('click', async function () {
      if (currentRole !== 'admin') return;
      const payload = getCampaignFormPayload();
      if (!payload.subject || (!payload.intro && !payload.body)) {
        window.Admin.showToast('Add a subject and intro or message body before sending.', 'error');
        return;
      }
      const ok = await window.Admin.confirm({
        title: 'Broadcast Newsletter Campaign',
        message: `Save and send "${payload.subject}" to ${activeSubscriberCount} active subscriber(s)?`,
        confirmLabel: 'Send Campaign Now'
      });
      if (!ok) return;

      window.Admin.setButtonBusy(this, true, 'Broadcasting...');
      try {
        let campId = (document.getElementById('nlCampId')?.value || '').trim();
        const saved = campId
          ? await window.api.updateNewsletterCampaign(campId, payload)
          : await window.api.createNewsletterCampaign(payload);
        campId = saved?.campaign?._id || campId;
        if (!campId) throw new Error('Could not save campaign before broadcast.');
        setVal('nlCampId', campId);

        const res = await window.api.sendNewsletterCampaign(campId);
        window.Admin.showToast(res?.message || 'Campaign delivered.', res?.failedCount ? 'warning' : 'success');
        await loadCampaigns();
      } catch (err) {
        const hint = err?.data?.hint ? ` ${err.data.hint}` : '';
        window.Admin.showToast((err?.message || 'Campaign broadcast failed.') + hint, 'error');
      } finally {
        window.Admin.setButtonBusy(this, false);
      }
    });

    document.getElementById('nlSelfSubscribeBtn')?.addEventListener('click', async function () {
      const consent = Boolean(document.getElementById('nlSelfConsentCheckbox')?.checked);
      const feedback = document.getElementById('nlSelfFeedback');
      const email = (document.getElementById('nlSelfEmail')?.value || '').trim();
      const name = (document.getElementById('nlSelfName')?.value || '').trim();
      if (feedback) {
        feedback.className = 'admin-banner-alert is-hidden';
        feedback.innerHTML = '';
      }
      if (!consent) {
        if (feedback) {
          feedback.className = 'admin-banner-alert is-warning';
          feedback.innerHTML = '<div class="banner-content">Please check the opt-in consent box before subscribing.</div>';
        }
        window.Admin.showToast('Confirm the opt-in checkbox first.', 'warning');
        return;
      }
      window.Admin.setButtonBusy(this, true, 'Subscribing...');
      try {
        const res = await window.api.subscribeNewsletter({ email, name, source: 'admin_opt_in' });
        const emailNote = res?.emailSent
          ? ' Welcome email sent.'
          : res?.emailStatus === 'not_configured'
            ? ' (Subscription saved; SMTP outbound email not configured.)'
            : '';
        if (feedback) {
          feedback.className = 'admin-banner-alert is-success';
          feedback.innerHTML = `<div class="banner-content">${esc((res?.message || 'Subscribed!') + emailNote)}</div>`;
        }
        window.Admin.showToast(res?.message || 'Subscribed to Stay in the Loop!', res?.duplicate ? 'info' : 'success');
        await Promise.all([loadMySubscriptionStatus(), loadSubscribers()]);
      } catch (err) {
        if (feedback) {
          feedback.className = 'admin-banner-alert is-warning';
          feedback.innerHTML = `<div class="banner-content">${esc(err?.message || 'Subscription failed.')}</div>`;
        }
        window.Admin.showToast(err?.message || 'Subscription failed', 'error');
      } finally {
        window.Admin.setButtonBusy(this, false);
      }
    });

    document.getElementById('nlSelfUnsubscribeBtn')?.addEventListener('click', async function () {
      const email = (document.getElementById('nlSelfEmail')?.value || '').trim();
      const feedback = document.getElementById('nlSelfFeedback');
      window.Admin.setButtonBusy(this, true, 'Updating...');
      try {
        const res = await window.api.unsubscribeNewsletter({ email });
        if (feedback) {
          feedback.className = 'admin-banner-alert is-success';
          feedback.innerHTML = `<div class="banner-content">${esc(res?.message || 'Unsubscribed.')}</div>`;
        }
        window.Admin.showToast(res?.message || 'Unsubscribed from Stay in the Loop.', 'info');
        await Promise.all([loadMySubscriptionStatus(), loadSubscribers()]);
      } catch (err) {
        window.Admin.showToast(err?.message || 'Unsubscribe failed', 'error');
      } finally {
        window.Admin.setButtonBusy(this, false);
      }
    });
    if (window.AdminShell && typeof window.AdminShell.subscribeRealtime === 'function') {
      let _nlRtTimer = null;
      window.AdminShell.subscribeRealtime((evName, payload) => {
        if (evName !== 'cms:updated') return;
        const dom = String(payload?.domain || '').toLowerCase();
        if (dom && dom !== 'newsletter') return;
        clearTimeout(_nlRtTimer);
        _nlRtTimer = setTimeout(() => {
          loadSubscribers().catch(() => {});
          loadCampaigns().catch(() => {});
          loadMySubscriptionStatus().catch(() => {});
        }, 250);
      });
    }
  }

  document.addEventListener('DOMContentLoaded', init);
})();
