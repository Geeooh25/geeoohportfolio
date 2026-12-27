(function () {
  'use strict';

  const VALID_TABS = ['overview', 'errors', 'events', 'health', 'performance', 'notifications'];
  const state = {
    activeTab: 'overview',
    overview: null,
    errorsData: null,
    selectedErrorId: null,
    eventsData: null,
    healthData: null,
    performanceData: null,
    notificationsData: null,
    lastRefreshedAt: null,
    lastProbedAt: null,
    probing: false,
    refreshing: false
  };

  function esc(val) {
    return window.Admin ? window.Admin.escapeHTML(val) : String(val ?? '');
  }

  function toast(msg, type = 'info') {
    if (window.Admin && typeof window.Admin.showToast === 'function') {
      window.Admin.showToast(msg, type);
    }
  }

  function fmtTime(iso) {
    if (!iso) return '—';
    const d = new Date(iso);
    if (isNaN(d.getTime())) return '—';
    return d.toLocaleString('en-US', {
      month: 'short',
      day: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit'
    });
  }

  function fmtDuration(ms) {
    if (ms === null || ms === undefined || !Number.isFinite(Number(ms))) return '—';
    const n = Number(ms);
    if (n < 1000) return `${Math.round(n)} ms`;
    const sec = Math.round(n / 1000);
    if (sec < 60) return `${sec}s`;
    const min = Math.floor(sec / 60);
    if (min < 60) return `${min}m ${sec % 60}s`;
    const hr = Math.floor(min / 60);
    return `${hr}h ${min % 60}m`;
  }

  function statusBadgeClass(kind, val) {
    const clean = String(val || '').toLowerCase();
    if (kind === 'health') {
      if (clean === 'healthy') return 'health-healthy';
      if (clean === 'degraded') return 'health-degraded';
      if (clean === 'down' || clean === 'outage') return 'health-outage';
      return 'health-not_configured';
    }
    if (kind === 'severity') {
      return `sev-${['critical', 'error', 'warning', 'security', 'info'].includes(clean) ? clean : 'info'}`;
    }
    if (kind === 'status') {
      return `status-${['open', 'reopened', 'resolved', 'investigating'].includes(clean) ? clean : 'open'}`;
    }
    return '';
  }

  function setTab(tabName, updateUrl = true, skipLoad = false) {
    const clean = VALID_TABS.includes(tabName) ? tabName : 'overview';
    state.activeTab = clean;

    document.querySelectorAll('.mon-tab-btn').forEach((btn) => {
      const match = btn.getAttribute('data-mon-tab') === clean;
      btn.classList.toggle('active', match);
      btn.setAttribute('aria-selected', String(match));
    });

    const panelMap = {
      overview: 'monPanelOverview',
      errors: 'monPanelErrors',
      events: 'monPanelEvents',
      health: 'monPanelHealth',
      performance: 'monPanelPerformance',
      notifications: 'monPanelNotifications'
    };
    Object.keys(panelMap).forEach((k) => {
      const el = document.getElementById(panelMap[k]);
      if (el) el.classList.toggle('is-hidden', k !== clean);
    });

    if (updateUrl) {
      try {
        const u = new URL(window.location.href);
        u.searchParams.set('tab', clean);
        window.history.replaceState({}, '', u.toString());
      } catch (_) {}
    }

    if (!skipLoad) {
      loadTab(clean);
    }
  }

  function updateStatusStrip({ overallStatus, openGroups, syncedAt, probedAt } = {}) {
    if (syncedAt) state.lastRefreshedAt = syncedAt;
    if (probedAt) state.lastProbedAt = probedAt;

    const status = overallStatus || state.healthData?.overallStatus || state.overview?.overallStatus || 'healthy';
    const openCount = typeof openGroups === 'number'
      ? openGroups
      : Number(state.overview?.counts?.openGroups || 0);

    const badge = document.getElementById('monStripHealthBadge');
    if (badge) {
      badge.className = `mon-status-label ${statusBadgeClass('health', status)}`;
      badge.textContent = `System: ${String(status).toUpperCase()}`;
    }

    const openEl = document.getElementById('monStripOpenErrors');
    if (openEl) {
      openEl.textContent = `${openCount} open error group${openCount === 1 ? '' : 's'}`;
    }

    const syncEl = document.getElementById('monStripSyncMeta');
    if (syncEl) {
      const parts = [];
      if (state.lastRefreshedAt) parts.push(`Refreshed: ${fmtTime(state.lastRefreshedAt)}`);
      if (state.lastProbedAt) parts.push(`Live Probe: ${fmtTime(state.lastProbedAt)}`);
      syncEl.textContent = parts.length ? parts.join(' · ') : 'Ready';
    }

    if (window.AdminShell && typeof window.AdminShell.syncMonitoringIndicators === 'function') {
      window.AdminShell.syncMonitoringIndicators({
        overallStatus: status,
        openGroups: openCount,
        criticalOpen: Number(state.overview?.counts?.criticalOpen || 0),
        securityOpen: Number(state.overview?.counts?.securityOpen || 0)
      });
    }
  }

  async function loadTab(tab, options = {}) {
    try {
      if (tab === 'overview') await loadOverview();
      else if (tab === 'errors') await loadErrors();
      else if (tab === 'events') await loadEvents();
      else if (tab === 'health') await loadHealth(Boolean(options.probeExternal));
      else if (tab === 'performance') await loadPerformance();
      else if (tab === 'notifications') await loadNotifications();
      updateStatusStrip({ syncedAt: new Date().toISOString() });
    } catch (err) {
      toast(err?.message || 'Failed to load monitoring data.', 'error');
    }
  }

  // ===== TAB 1: OVERVIEW =====
  async function loadOverview() {
    const res = await window.api.getMonitoringOverview();
    const ov = res?.overview;
    if (!ov) return;
    state.overview = ov;

    const counts = ov.counts || {};
    const perf = ov.performance || {};
    const openCount = Number(counts.openGroups || 0);
    const badgeEl = document.getElementById('monTabErrorsCount');
    if (badgeEl) badgeEl.textContent = String(openCount);

    const kpis = document.getElementById('monOverviewKpis');
    if (kpis) {
      kpis.innerHTML = `
        <div class="mon-kpi-card">
          <div class="mon-kpi-top"><span class="mon-kpi-label">Open Error Groups</span></div>
          <div class="mon-kpi-value">${openCount}</div>
          <div class="mon-kpi-sub">${Number(counts.reopenedGroups || 0)} reopened · ${Number(counts.resolvedGroups || 0)} resolved</div>
        </div>
        <div class="mon-kpi-card">
          <div class="mon-kpi-top"><span class="mon-kpi-label">Critical &amp; Security</span></div>
          <div class="mon-kpi-value">${Number(counts.criticalOpen || 0) + Number(counts.securityOpen || 0)}</div>
          <div class="mon-kpi-sub">${Number(counts.criticalOpen || 0)} critical · ${Number(counts.securityOpen || 0)} security</div>
        </div>
        <div class="mon-kpi-card">
          <div class="mon-kpi-top"><span class="mon-kpi-label">24h Occurrences</span></div>
          <div class="mon-kpi-value">${Number(counts.last24hOccurrences || 0)}</div>
          <div class="mon-kpi-sub">Avg resolution: ${fmtDuration(counts.avgResolutionMs)}</div>
        </div>
        <div class="mon-kpi-card">
          <div class="mon-kpi-top"><span class="mon-kpi-label">API Latency &amp; 5xx</span></div>
          <div class="mon-kpi-value">${Number(perf.apiAvgMs || 0)} ms</div>
          <div class="mon-kpi-sub">P95 ${Number(perf.apiP95Ms || 0)} ms · Error rate ${Number(perf.errorRatePct || 0)}%</div>
        </div>
      `;
    }

    const overallBadge = document.getElementById('monOverallStatusBadge');
    if (overallBadge) {
      overallBadge.className = `mon-status-label ${statusBadgeClass('health', ov.overallStatus)}`;
      overallBadge.textContent = String(ov.overallStatus || 'unknown').toUpperCase();
    }

    const errBox = document.getElementById('monOverviewErrors');
    if (errBox) {
      const list = (ov.topRecurring && ov.topRecurring.length ? ov.topRecurring : ov.recentErrors) || [];
      if (!list.length) {
        errBox.innerHTML = '<div class="activity-empty">No captured errors recorded. System is clean.</div>';
      } else {
        errBox.innerHTML = list.map((e) => `
          <div class="mon-event-row" data-open-error="${esc(e.id)}" style="cursor:pointer;">
            <span class="mon-status-label ${statusBadgeClass('severity', e.severity)}">${esc(e.severity)}</span>
            <div class="mon-event-body">
              <div class="mon-event-summary">${esc(e.title)}</div>
              <div class="mon-event-sub">${esc(e.module)} · ${esc(e.route || e.category)} · ${Number(e.occurrenceCount || 1)} hit(s)</div>
            </div>
            <span class="mon-status-label ${statusBadgeClass('status', e.status)}">${esc(e.status)}</span>
          </div>
        `).join('');
      }
    }

    renderOverviewServicesList(ov.services || []);

    updateStatusStrip({
      overallStatus: ov.overallStatus,
      openGroups: openCount,
      syncedAt: new Date().toISOString()
    });

    const evtBox = document.getElementById('monOverviewEvents');
    if (evtBox) {
      const evts = (ov.recentEvents || []).slice(0, 8);
      if (!evts.length) {
        evtBox.innerHTML = '<div class="activity-empty">No recent events recorded.</div>';
      } else {
        evtBox.innerHTML = renderEventsHtml(evts);
      }
    }
  }

  // ===== TAB 2: ERROR LOGS =====
  function getErrorFilterParams() {
    return {
      search: document.getElementById('monErrSearch')?.value.trim() || '',
      severity: document.getElementById('monErrSeverity')?.value || 'all',
      status: document.getElementById('monErrStatus')?.value || 'unresolved',
      category: document.getElementById('monErrCategory')?.value || 'all',
      source: document.getElementById('monErrSource')?.value || 'all',
      recurrence: document.getElementById('monErrRecurrence')?.value || 'all',
      sort: document.getElementById('monErrSort')?.value || 'recent',
      module: document.getElementById('monErrModule')?.value || 'all',
      environment: document.getElementById('monErrEnv')?.value || 'all',
      from: document.getElementById('monErrFrom')?.value || '',
      to: document.getElementById('monErrTo')?.value || ''
    };
  }

  function populateErrorFacets(facets = {}) {
    const modSel = document.getElementById('monErrModule');
    const envSel = document.getElementById('monErrEnv');
    if (modSel && Array.isArray(facets.modules)) {
      const cur = modSel.value || 'all';
      modSel.innerHTML = '<option value="all">All Modules</option>' +
        facets.modules.map((m) => `<option value="${esc(m)}">${esc(m)}</option>`).join('');
      if (facets.modules.includes(cur)) modSel.value = cur;
    }
    if (envSel && Array.isArray(facets.environments)) {
      const cur = envSel.value || 'all';
      envSel.innerHTML = '<option value="all">All Environments</option>' +
        facets.environments.map((e) => `<option value="${esc(e)}">${esc(e)}</option>`).join('');
      if (facets.environments.includes(cur)) envSel.value = cur;
    }
  }

  async function loadErrors() {
    const res = await window.api.getMonitoringErrors(getErrorFilterParams());
    state.errorsData = res;
    if (res?.summary) {
      const badgeEl = document.getElementById('monTabErrorsCount');
      if (badgeEl) badgeEl.textContent = String(Number(res.summary.open || 0) + Number(res.summary.reopened || 0));
    }
    populateErrorFacets(res?.facets);

    const meta = document.getElementById('monErrResultMeta');
    if (meta) {
      meta.textContent = `${Number(res?.totalFiltered || 0)} group(s) shown · ${Number(res?.summary?.totalOccurrences || 0)} total hits`;
    }

    const tbody = document.getElementById('monErrTableBody');
    if (!tbody) return;
    const rows = Array.isArray(res?.errors) ? res.errors : [];
    if (!rows.length) {
      tbody.innerHTML = '<tr><td colspan="6" class="activity-empty">No matching error groups found.</td></tr>';
      return;
    }

    tbody.innerHTML = rows.map((err) => `
      <tr data-open-error="${esc(err.id)}">
        <td>
          <div class="mon-err-title">${esc(err.title)}</div>
          <div class="mon-err-meta">${esc(err.source)} · ${esc(err.module)}${err.route ? ` · ${esc(err.route)}` : ''}${err.statusCode ? ` · HTTP ${esc(err.statusCode)}` : ''}</div>
        </td>
        <td><span class="mon-status-label ${statusBadgeClass('severity', err.severity)}">${esc(err.severity)}</span></td>
        <td><span class="mon-err-meta">${esc(err.category)}</span></td>
        <td><span class="mon-status-label ${statusBadgeClass('status', err.status)}">${esc(err.status)}</span></td>
        <td class="tabular-nums"><strong>${Number(err.occurrenceCount || 1)}</strong>${err.reopenCount ? ` <span class="mon-err-meta">(+${err.reopenCount} reopen)</span>` : ''}</td>
        <td class="mon-err-meta tabular-nums">${fmtTime(err.lastSeenAt)}</td>
      </tr>
    `).join('');
  }

  // ===== ERROR DETAIL DRAWER & AI ADVISORY =====
  async function openErrorDrawer(errorId) {
    state.selectedErrorId = errorId;
    const backdrop = document.getElementById('monErrorDrawerBackdrop');
    const body = document.getElementById('monDrawerBody');
    const titleEl = document.getElementById('monDrawerTitle');
    const badgesEl = document.getElementById('monDrawerBadges');
    if (!backdrop || !body) return;

    backdrop.classList.remove('is-hidden');
    body.innerHTML = '<div class="activity-empty">Loading error record...</div>';

    try {
      const res = await window.api.getMonitoringError(errorId);
      const err = res?.error;
      if (!err) throw new Error('Error record not found.');

      if (titleEl) titleEl.textContent = err.title || err.errorType || 'Error Detail';
      if (badgesEl) {
        badgesEl.innerHTML = `
          <span class="mon-status-label ${statusBadgeClass('severity', err.severity)}">${esc(err.severity)}</span>
          <span class="mon-status-label ${statusBadgeClass('status', err.status)}">${esc(err.status)}</span>
          <span class="mon-err-meta">${esc(err.category)} · ${esc(err.source)} · ${esc(err.environment)}</span>
        `;
      }

      const ai = err.aiInvestigation;
      const aiHtml = ai
        ? `
          <div class="mon-ai-box">
            <h4><span class="material-symbols-outlined">neurology</span> AI Advisory Diagnosis (${esc(ai.model || 'Gemini')})</h4>
            <p style="margin:0 0 10px;font-size:0.84rem;line-height:1.5;">${esc(ai.explanation)}</p>
            <div class="mon-err-meta" style="margin-bottom:8px;">Advisory only — inspect listed files and apply fixes carefully.</div>
            ${ai.rootCauses?.length ? `<div style="margin-bottom:8px;"><strong>Probable Root Causes:</strong><ul style="margin:4px 0 0 18px;font-size:0.82rem;">${ai.rootCauses.map((c) => `<li>${esc(c)}</li>`).join('')}</ul></div>` : ''}
            ${ai.filesToInspect?.length ? `<div style="margin-bottom:8px;"><strong>Files to Inspect:</strong><div class="mon-err-meta">${ai.filesToInspect.map((f) => esc(f)).join(' · ')}</div></div>` : ''}
            ${ai.recommendedFix ? `<div style="margin-bottom:8px;"><strong>Recommended Fix:</strong><div style="font-size:0.82rem;margin-top:4px;white-space:pre-wrap;">${esc(ai.recommendedFix)}</div></div>` : ''}
            ${ai.risks?.length ? `<div><strong>Risks &amp; Trade-offs:</strong><ul style="margin:4px 0 0 18px;font-size:0.82rem;">${ai.risks.map((r) => `<li>${esc(r)}</li>`).join('')}</ul></div>` : ''}
          </div>
        `
        : '';

      const notesHtml = (err.notes || []).length
        ? err.notes.map((n) => `
            <div class="mon-event-row" style="grid-template-columns:1fr auto;">
              <div class="mon-event-body">
                <div class="mon-event-summary" style="font-weight:500;">${esc(n.text)}</div>
                <div class="mon-event-sub">${esc(n.author)} (${esc(n.authorRole)})</div>
              </div>
              <span class="mon-err-meta tabular-nums">${fmtTime(n.at)}</span>
            </div>
          `).join('')
        : '<div class="mon-err-meta">No investigation notes added yet.</div>';

      const occHtml = (err.occurrences || []).slice(0, 8).map((o) => `
        <div class="mon-err-meta" style="padding:4px 0;border-bottom:1px solid var(--admin-border);">
          ${fmtTime(o.at)} · ${esc(o.method || '—')} ${esc(o.route || '—')}${o.statusCode ? ` · HTTP ${esc(o.statusCode)}` : ''}${o.requestId ? ` · req:${esc(o.requestId)}` : ''}
        </div>
      `).join('');

      body.innerHTML = `
        <div style="display:flex;gap:8px;flex-wrap:wrap;align-items:center;">
          ${err.status !== 'resolved'
            ? `<button type="button" class="btn-admin-primary btn-admin-sm" id="monDrawerResolveBtn">Mark Resolved</button>`
            : `<button type="button" class="btn-admin-secondary btn-admin-sm" id="monDrawerReopenBtn">Reopen Issue</button>`}
          <button type="button" class="btn-admin-secondary btn-admin-sm" id="monDrawerAiBtn">
            <span class="material-symbols-outlined">neurology</span>
            <span>${ai ? 'Re-run AI Diagnosis' : 'Investigate with Gemini AI'}</span>
          </button>
        </div>

        <div class="mon-health-times">
          <div>ID: ${esc(err.id)}</div>
          <div>Occurrences: ${Number(err.occurrenceCount || 1)}</div>
          <div>First Seen: ${fmtTime(err.firstSeenAt)}</div>
          <div>Last Seen: ${fmtTime(err.lastSeenAt)}</div>
          <div>Module: ${esc(err.module)}</div>
          <div>Request ID: ${esc(err.requestId || '—')}</div>
          ${err.resolvedAt ? `<div>Resolved: ${fmtTime(err.resolvedAt)}</div><div>Resolution Time: ${fmtDuration(err.resolutionTimeMs)}</div>` : ''}
        </div>

        <div>
          <div class="brand-control-label" style="margin-bottom:6px;">Message</div>
          <pre class="mon-code-block">${esc(err.message)}</pre>
        </div>

        ${err.stackTrace ? `
          <div>
            <div class="brand-control-label" style="margin-bottom:6px;">Stack Trace</div>
            <pre class="mon-code-block">${esc(err.stackTrace)}</pre>
          </div>
        ` : ''}

        ${err.context && Object.keys(err.context).length ? `
          <div>
            <div class="brand-control-label" style="margin-bottom:6px;">Sanitized Context</div>
            <pre class="mon-code-block">${esc(JSON.stringify(err.context, null, 2))}</pre>
          </div>
        ` : ''}

        ${aiHtml}

        <div>
          <div class="brand-control-label" style="margin-bottom:6px;">Investigation Notes</div>
          <form id="monDrawerNoteForm" style="display:flex;gap:8px;margin-bottom:10px;">
            <input type="text" id="monDrawerNoteInput" placeholder="Add root-cause note or fix summary..." style="flex:1;padding:8px 10px;border-radius:6px;border:1px solid var(--admin-input-border);background:var(--admin-input-bg);color:var(--admin-text);font-size:0.83rem;" required />
            <button type="submit" class="btn-admin-secondary btn-admin-sm">Add Note</button>
          </form>
          <div class="mon-events-list">${notesHtml}</div>
        </div>

        <div>
          <div class="brand-control-label" style="margin-bottom:6px;">Recent Occurrences</div>
          <div>${occHtml || '<div class="mon-err-meta">Single occurrence</div>'}</div>
        </div>
      `;

      document.getElementById('monDrawerResolveBtn')?.addEventListener('click', async (ev) => {
        const btn = ev.currentTarget;
        if (window.Admin) window.Admin.setButtonBusy(btn, true, 'Resolving...');
        try {
          await window.api.updateMonitoringErrorStatus(err.id, 'resolved');
          toast('Error marked resolved.', 'success');
          await openErrorDrawer(err.id);
          await loadOverview();
          if (state.activeTab !== 'overview') await loadTab(state.activeTab);
        } catch (actionErr) {
          toast(actionErr?.message || 'Unable to resolve error.', 'error');
        } finally {
          if (window.Admin) window.Admin.setButtonBusy(btn, false);
        }
      });

      document.getElementById('monDrawerReopenBtn')?.addEventListener('click', async (ev) => {
        const btn = ev.currentTarget;
        if (window.Admin) window.Admin.setButtonBusy(btn, true, 'Reopening...');
        try {
          await window.api.updateMonitoringErrorStatus(err.id, 'reopened');
          toast('Error reopened.', 'info');
          await openErrorDrawer(err.id);
          await loadOverview();
          if (state.activeTab !== 'overview') await loadTab(state.activeTab);
        } catch (actionErr) {
          toast(actionErr?.message || 'Unable to reopen error.', 'error');
        } finally {
          if (window.Admin) window.Admin.setButtonBusy(btn, false);
        }
      });

      document.getElementById('monDrawerAiBtn')?.addEventListener('click', async (ev) => {
        const btn = ev.currentTarget;
        if (window.Admin) window.Admin.setButtonBusy(btn, true, 'Analyzing with Gemini...');
        try {
          await window.api.investigateMonitoringError(err.id);
          toast('Advisory diagnosis generated.', 'success');
          await openErrorDrawer(err.id);
        } catch (aiErr) {
          toast(aiErr?.message || 'AI diagnosis unavailable.', 'warning');
          await openErrorDrawer(err.id);
        } finally {
          if (window.Admin) window.Admin.setButtonBusy(btn, false);
        }
      });

      document.getElementById('monDrawerNoteForm')?.addEventListener('submit', async (ev) => {
        ev.preventDefault();
        const input = document.getElementById('monDrawerNoteInput');
        const submitBtn = ev.currentTarget.querySelector('button[type="submit"]');
        const note = input?.value.trim();
        if (!note) return;
        if (window.Admin && submitBtn) window.Admin.setButtonBusy(submitBtn, true, 'Saving...');
        try {
          await window.api.addMonitoringErrorNote(err.id, note);
          toast('Note saved.', 'success');
          await openErrorDrawer(err.id);
        } catch (noteErr) {
          toast(noteErr?.message || 'Unable to save note.', 'error');
        } finally {
          if (window.Admin && submitBtn) window.Admin.setButtonBusy(submitBtn, false);
        }
      });
    } catch (err) {
      body.innerHTML = `<div class="brand-export-error">${esc(err?.message || 'Unable to load error details.')}</div>`;
    }
  }

  function closeErrorDrawer() {
    state.selectedErrorId = null;
    document.getElementById('monErrorDrawerBackdrop')?.classList.add('is-hidden');
  }

  // ===== TAB 3: EVENTS =====
  function renderEventsHtml(events = []) {
    return events.map((ev) => `
      <div class="mon-event-row">
        <span class="mon-status-label ${statusBadgeClass('severity', ev.level)}">${esc(ev.level)}</span>
        <div class="mon-event-body">
          <div class="mon-event-summary">${esc(ev.title || ev.message)}</div>
          <div class="mon-event-sub">${esc(ev.message && ev.message !== ev.title ? `${ev.message} · ` : '')}${esc(ev.module || ev.category)}${ev.actor?.email ? ` · by ${esc(ev.actor.email)}` : ''}${ev.route ? ` · ${esc(ev.route)}` : ''}</div>
        </div>
        <span class="mon-err-meta tabular-nums">${fmtTime(ev.createdAt)}</span>
      </div>
    `).join('');
  }

  async function loadEvents() {
    const search = document.getElementById('monEvtSearch')?.value.trim() || '';
    const level = document.getElementById('monEvtLevel')?.value || 'all';
    const res = await window.api.getMonitoringEvents({ search, level, limit: 150 });
    state.eventsData = res;
    const box = document.getElementById('monEventsList');
    if (!box) return;
    const list = Array.isArray(res?.events) ? res.events : [];
    box.innerHTML = list.length ? renderEventsHtml(list) : '<div class="activity-empty">No matching system events found.</div>';
  }

  function renderOverviewServicesList(svcs = []) {
    const svcBox = document.getElementById('monOverviewServices');
    if (!svcBox) return;
    svcBox.innerHTML = svcs.map((s) => `
      <div class="mon-event-row">
        <span class="mon-status-label ${statusBadgeClass('health', s.status)}">${esc(s.status)}</span>
        <div class="mon-event-body">
          <div class="mon-event-summary">${esc(s.name)}</div>
          <div class="mon-event-sub">${esc(s.error || s.summary)}</div>
        </div>
        <span class="mon-err-meta tabular-nums">${s.latencyMs !== null && s.latencyMs !== undefined ? `${s.latencyMs} ms` : '—'}</span>
      </div>
    `).join('');
  }

  function renderHealthCards(h) {
    if (!h) return;
    state.healthData = h;

    const meta = document.getElementById('monHealthCheckedMeta');
    if (meta) {
      const modeText = h.probeExternal ? 'Live External & Internal Probe' : 'Cached Snapshot';
      meta.textContent = `Overall: ${String(h.overallStatus || '').toUpperCase()} · ${modeText} · Checked: ${fmtTime(h.checkedAt)}`;
    }

    const overallBadge = document.getElementById('monOverallStatusBadge');
    if (overallBadge) {
      overallBadge.className = `mon-status-label ${statusBadgeClass('health', h.overallStatus)}`;
      overallBadge.textContent = String(h.overallStatus || 'unknown').toUpperCase();
    }

    renderOverviewServicesList(h.services || []);

    const grid = document.getElementById('monHealthGrid');
    if (grid) {
      grid.innerHTML = (h.services || []).map((svc) => `
        <div class="mon-health-card">
          <div class="mon-health-head">
            <div class="mon-health-name">${esc(svc.name)}</div>
            <span class="mon-status-label ${statusBadgeClass('health', svc.status)}">${esc(svc.status)}</span>
          </div>
          <div class="mon-health-detail">${esc(svc.summary)}</div>
          ${svc.error ? `<div class="brand-export-error">${esc(svc.error)}</div>` : ''}
          <div class="mon-health-times">
            <div>Latency: ${svc.latencyMs !== null && svc.latencyMs !== undefined ? `${svc.latencyMs} ms` : '—'}</div>
            <div>Checked: ${fmtTime(svc.lastCheckedAt)}</div>
            <div>Last Healthy: ${fmtTime(svc.lastHealthyAt)}</div>
            <div>Last Failure: ${fmtTime(svc.lastFailureAt)}</div>
          </div>
        </div>
      `).join('');
    }

    updateStatusStrip({
      overallStatus: h.overallStatus,
      syncedAt: new Date().toISOString(),
      probedAt: h.probeExternal ? h.checkedAt : undefined
    });
  }

  // ===== TAB 4: SERVICE HEALTH =====
  async function loadHealth(probeExternal = false) {
    const res = probeExternal
      ? await window.api.runMonitoringHealthCheck()
      : await window.api.getMonitoringHealth();
    const h = res?.health;
    if (!h) return null;
    renderHealthCards(h);
    return h;
  }

  // ===== TAB 5: PERFORMANCE =====
  async function loadPerformance() {
    const res = await window.api.getMonitoringPerformance();
    const p = res?.performance;
    if (!p) return;
    state.performanceData = p;

    const api = p.api || {};
    const fe = p.frontend || {};
    const rt = p.runtime || {};
    const db = p.database || {};

    const kpis = document.getElementById('monPerfKpis');
    if (kpis) {
      kpis.innerHTML = `
        <div class="mon-kpi-card">
          <div class="mon-kpi-top"><span class="mon-kpi-label">API Avg / P95</span></div>
          <div class="mon-kpi-value">${Number(api.avgLatencyMs || 0)} / ${Number(api.p95LatencyMs || 0)} ms</div>
          <div class="mon-kpi-sub">Max ${Number(api.maxLatencyMs || 0)} ms across ${Number(api.sampleCount || 0)} samples</div>
        </div>
        <div class="mon-kpi-card">
          <div class="mon-kpi-top"><span class="mon-kpi-label">Slow &amp; Failed API</span></div>
          <div class="mon-kpi-value">${Number(api.slowRequestCount || 0)} slow</div>
          <div class="mon-kpi-sub">${Number(api.failed5xxCount || 0)} 5xx (${Number(api.errorRatePct || 0)}%) · ${Number(api.client4xxCount || 0)} 4xx</div>
        </div>
        <div class="mon-kpi-card">
          <div class="mon-kpi-top"><span class="mon-kpi-label">Frontend Load Avg</span></div>
          <div class="mon-kpi-value">${Number(fe.avgLoadEventMs || 0)} ms</div>
          <div class="mon-kpi-sub">TTFB ${Number(fe.avgTtfbMs || 0)} ms · FCP ${Number(fe.avgFcpMs || 0)} ms (${Number(fe.sampleCount || 0)} samples)</div>
        </div>
        <div class="mon-kpi-card">
          <div class="mon-kpi-top"><span class="mon-kpi-label">Node Runtime &amp; Store</span></div>
          <div class="mon-kpi-value">${Number(rt.heapUsedMb || 0)} MB</div>
          <div class="mon-kpi-sub">Uptime ${fmtDuration((rt.uptimeSeconds || 0) * 1000)} · DB ${esc(db.mode || 'json')}</div>
        </div>
      `;
    }

    const routesBody = document.getElementById('monPerfRoutesBody');
    if (routesBody) {
      const routes = api.topRoutes || [];
      routesBody.innerHTML = routes.length
        ? routes.map((r) => `
            <tr>
              <td><code class="mon-err-meta">${esc(r.method)} ${esc(r.route)}</code></td>
              <td class="tabular-nums">${r.count}</td>
              <td class="tabular-nums">${r.avgMs} ms</td>
              <td class="tabular-nums"><strong>${r.p95Ms} ms</strong></td>
              <td class="tabular-nums">${r.maxMs} ms</td>
              <td class="tabular-nums">${r.errors}</td>
            </tr>
          `).join('')
        : '<tr><td colspan="6" class="activity-empty">No API traffic samples collected yet.</td></tr>';
    }

    const vitalsPanel = document.getElementById('monPerfVitalsPanel');
    if (vitalsPanel) {
      const samples = fe.recentSamples || [];
      vitalsPanel.innerHTML = `
        <div class="mon-health-times" style="border-top:none;padding-top:0;">
          <div>Environment: ${esc(rt.environment || 'development')}</div>
          <div>Node: ${esc(rt.nodeVersion || '—')}</div>
          <div>RSS Memory: ${Number(rt.rssMb || 0)} MB</div>
          <div>DB Probe Latency: ${db.lastCheckLatencyMs !== null ? `${db.lastCheckLatencyMs} ms` : '—'}</div>
        </div>
        ${samples.length
          ? samples.slice(0, 6).map((s) => `
              <div class="mon-event-row" style="grid-template-columns:1fr auto;">
                <div class="mon-event-body">
                  <div class="mon-event-summary">${esc(s.path)}</div>
                  <div class="mon-event-sub">TTFB ${s.ttfbMs ?? '—'} ms · DCL ${s.domContentLoadedMs ?? '—'} ms · Load ${s.loadEventMs ?? '—'} ms · FCP ${s.fcpMs ?? '—'} ms</div>
                </div>
                <span class="mon-err-meta tabular-nums">${fmtTime(s.at)}</span>
              </div>
            `).join('')
          : '<div class="activity-empty">Waiting for frontend Web Vitals beacons from page loads.</div>'
        }
      `;
    }

    const slowList = document.getElementById('monPerfSlowList');
    if (slowList) {
      const slow = api.recentSlowRequests || [];
      slowList.innerHTML = slow.length
        ? slow.map((s) => `
            <div class="mon-event-row">
              <span class="mon-status-label sev-warning">${s.durationMs} ms</span>
              <div class="mon-event-body">
                <div class="mon-event-summary">${esc(s.method)} ${esc(s.route)} (HTTP ${s.statusCode})</div>
                <div class="mon-event-sub">req:${esc(s.requestId || '—')}</div>
              </div>
              <span class="mon-err-meta tabular-nums">${fmtTime(s.at)}</span>
            </div>
          `).join('')
        : '<div class="activity-empty">No requests have exceeded the 800 ms slow threshold.</div>';
    }
  }

  // ===== TAB 6: NOTIFICATIONS =====
  async function loadNotifications() {
    const res = await window.api.getMonitoringNotifications();
    state.notificationsData = res;
    const prefs = res?.prefs || {};
    const avail = res?.channelsAvailability || {};

    document.getElementById('monNtfEnabled').checked = Boolean(prefs.enabled);
    document.getElementById('monNtfMinSeverity').value = prefs.minSeverity || 'error';
    document.getElementById('monNtfRepeatedThreshold').value = Number(prefs.repeatedThreshold || 3);
    document.getElementById('monNtfCooldown').value = Number(prefs.cooldownMinutes || 15);

    document.getElementById('monNtfChanDashboard').checked = Boolean(prefs.channels?.dashboard);
    document.getElementById('monNtfChanEmail').checked = Boolean(prefs.channels?.email);
    document.getElementById('monNtfChanTelegram').checked = Boolean(prefs.channels?.telegram);

    const smtpHint = document.getElementById('monNtfSmtpHint');
    const emailProvLabel = avail.emailProvider === 'smtp' ? 'SMTP' : 'Gmail API';
    if (smtpHint) smtpHint.textContent = avail.email ? `(${emailProvLabel} ready)` : `(${emailProvLabel} env not configured)`;
    const tgHint = document.getElementById('monNtfTgHint');
    if (tgHint) tgHint.textContent = avail.telegram ? '(Bot connected)' : '(Telegram env not configured)';

    document.getElementById('monNtfTrigCritical').checked = Boolean(prefs.triggers?.critical_errors);
    document.getElementById('monNtfTrigRepeated').checked = Boolean(prefs.triggers?.repeated_failures);
    document.getElementById('monNtfTrigOutage').checked = Boolean(prefs.triggers?.service_outage);
    document.getElementById('monNtfTrigAuth').checked = Boolean(prefs.triggers?.auth_anomalies);
    document.getElementById('monNtfTrigAi').checked = Boolean(prefs.triggers?.ai_failures);
    document.getElementById('monNtfTrigRecovery').checked = Boolean(prefs.triggers?.service_recovery);

    const histBox = document.getElementById('monNotifyHistory');
    if (histBox) {
      const hist = res?.history || [];
      histBox.innerHTML = hist.length
        ? hist.map((item) => `
            <div class="mon-event-row">
              <span class="mon-status-label ${statusBadgeClass('severity', item.severity)}">${esc(item.triggerType)}</span>
              <div class="mon-event-body">
                <div class="mon-event-summary">${esc(item.title)}</div>
                <div class="mon-event-sub">Dashboard: ${item.deliveries?.dashboard?.ok ? 'sent' : 'off'} · Email: ${item.deliveries?.email?.ok ? 'sent' : (item.deliveries?.email?.skipped ? 'skipped' : 'failed')} · Telegram: ${item.deliveries?.telegram?.ok ? 'sent' : (item.deliveries?.telegram?.skipped ? 'skipped' : 'failed')}</div>
              </div>
              <span class="mon-err-meta tabular-nums">${fmtTime(item.at)}</span>
            </div>
          `).join('')
        : '<div class="activity-empty">No alerts have been dispatched yet.</div>';
    }
  }

  function bindUiEvents() {
    document.querySelectorAll('.mon-tab-btn').forEach((btn) => {
      btn.addEventListener('click', () => setTab(btn.getAttribute('data-mon-tab')));
    });

    document.addEventListener('click', (e) => {
      const gotoBtn = e.target.closest('[data-goto-tab]');
      if (gotoBtn) {
        setTab(gotoBtn.getAttribute('data-goto-tab'));
        return;
      }
      const errTarget = e.target.closest('[data-open-error]');
      if (errTarget) {
        openErrorDrawer(errTarget.getAttribute('data-open-error'));
      }
    });

    const refreshBtn = document.getElementById('monRefreshAllBtn');
    refreshBtn?.addEventListener('click', async () => {
      if (state.refreshing) return;
      state.refreshing = true;
      if (window.Admin) window.Admin.setButtonBusy(refreshBtn, true, 'Refreshing...');
      try {
        if (state.activeTab === 'overview') {
          await loadOverview();
        } else {
          await Promise.all([loadTab(state.activeTab), loadOverview()]);
        }
        updateStatusStrip({ syncedAt: new Date().toISOString() });
        toast('Monitoring data refreshed.', 'success');
      } catch (err) {
        toast(err?.message || 'Failed to refresh monitoring data.', 'error');
      } finally {
        state.refreshing = false;
        if (window.Admin) window.Admin.setButtonBusy(refreshBtn, false);
      }
    });

    const runProbes = async (triggerBtn, fromTopbar = false) => {
      if (state.probing) return;
      state.probing = true;
      const topProbeBtn = document.getElementById('monRunHealthBtn');
      const deepProbeBtn = document.getElementById('monRunDeepProbeBtn');
      [topProbeBtn, deepProbeBtn].forEach((b) => {
        if (b && window.Admin) window.Admin.setButtonBusy(b, true, b === triggerBtn ? 'Probing Services...' : 'Probing...');
      });

      try {
        const health = await loadHealth(true);
        await loadOverview();
        if (health) renderHealthCards(health);
        if (fromTopbar && state.activeTab !== 'overview' && state.activeTab !== 'health') {
          setTab('health', true, true);
        }
        const svcs = Array.isArray(health?.services) ? health.services : [];
        const downSvcs = svcs.filter((s) => s.status === 'down').map((s) => s.name);
        const degSvcs = svcs.filter((s) => s.status === 'degraded').map((s) => s.name);
        if (downSvcs.length) {
          toast(`Health probes finished: ${downSvcs.join(', ')} DOWN.`, 'error');
        } else if (degSvcs.length) {
          toast(`Health probes finished: ${degSvcs.join(', ')} DEGRADED.`, 'warning');
        } else {
          toast('All live service health probes passed.', 'success');
        }
      } catch (err) {
        toast(err?.message || 'Health probe failed.', 'error');
      } finally {
        state.probing = false;
        [topProbeBtn, deepProbeBtn].forEach((b) => {
          if (b && window.Admin) window.Admin.setButtonBusy(b, false);
        });
      }
    };
    document.getElementById('monRunHealthBtn')?.addEventListener('click', (e) => runProbes(e.currentTarget, true));
    document.getElementById('monRunDeepProbeBtn')?.addEventListener('click', (e) => runProbes(e.currentTarget, false));

    document.getElementById('monCleanupBtn')?.addEventListener('click', async (e) => {
      const btn = e.currentTarget;
      if (window.Admin) window.Admin.setButtonBusy(btn, true, 'Cleaning...');
      try {
        const res = await window.api.runMonitoringCleanup();
        toast(`Retention cleanup removed ${res?.removedErrors || 0} old error(s) and ${res?.removedEvents || 0} event(s).`, 'success');
        await Promise.all([loadErrors(), loadOverview()]);
      } catch (err) {
        toast(err?.message || 'Retention cleanup failed.', 'error');
      } finally {
        if (window.Admin) window.Admin.setButtonBusy(btn, false);
      }
    });

    document.getElementById('monBulkResolveBtn')?.addEventListener('click', async (e) => {
      const btn = e.currentTarget;
      const category = document.getElementById('monErrCategory')?.value || 'all';
      const source = document.getElementById('monErrSource')?.value || 'all';
      const ok = window.Admin?.confirm
        ? await window.Admin.confirm({
            title: 'Resolve Open Error Groups',
            message: category !== 'all'
              ? `Mark all open/acknowledged errors in category "${category}" as resolved?`
              : 'Mark all open/acknowledged error groups in the log as resolved? (New occurrences will automatically re-open if an issue recurs.)',
            confirmLabel: 'Resolve Open Errors'
          })
        : true;
      if (!ok) return;
      if (window.Admin) window.Admin.setButtonBusy(btn, true, 'Resolving...');
      try {
        const res = await window.api.bulkResolveMonitoringErrors({ category, source });
        const count = Number(res?.resolvedCount || 0);
        toast(
          count > 0
            ? `Resolved ${count} open error group${count === 1 ? '' : 's'}.`
            : 'No open or acknowledged error groups matched.',
          count > 0 ? 'success' : 'info'
        );
        await Promise.all([loadErrors(), loadOverview()]);
      } catch (err) {
        toast(err?.message || 'Bulk resolve failed.', 'error');
      } finally {
        if (window.Admin) window.Admin.setButtonBusy(btn, false);
      }
    });

    // Error filter inputs
    let searchTimer = null;
    document.getElementById('monErrSearch')?.addEventListener('input', () => {
      clearTimeout(searchTimer);
      searchTimer = setTimeout(loadErrors, 220);
    });
    ['monErrSeverity', 'monErrStatus', 'monErrCategory', 'monErrSource', 'monErrRecurrence', 'monErrSort', 'monErrModule', 'monErrEnv', 'monErrFrom', 'monErrTo']
      .forEach((id) => document.getElementById(id)?.addEventListener('change', loadErrors));

    let evtTimer = null;
    document.getElementById('monEvtSearch')?.addEventListener('input', () => {
      clearTimeout(evtTimer);
      evtTimer = setTimeout(loadEvents, 220);
    });
    document.getElementById('monEvtLevel')?.addEventListener('change', loadEvents);

    document.getElementById('monDrawerCloseBtn')?.addEventListener('click', closeErrorDrawer);
    document.getElementById('monErrorDrawerBackdrop')?.addEventListener('click', (e) => {
      if (e.target.id === 'monErrorDrawerBackdrop') closeErrorDrawer();
    });
    window.addEventListener('keydown', (e) => {
      if (e.key === 'Escape' && state.selectedErrorId) closeErrorDrawer();
    });

    document.getElementById('monNotifyForm')?.addEventListener('submit', async (e) => {
      e.preventDefault();
      const saveBtn = document.getElementById('monSaveNotifyBtn');
      if (window.Admin && saveBtn) window.Admin.setButtonBusy(saveBtn, true, 'Saving...');
      try {
        const payload = {
          enabled: document.getElementById('monNtfEnabled').checked,
          minSeverity: document.getElementById('monNtfMinSeverity').value,
          repeatedThreshold: Number(document.getElementById('monNtfRepeatedThreshold').value || 3),
          cooldownMinutes: Number(document.getElementById('monNtfCooldown').value || 15),
          channels: {
            dashboard: document.getElementById('monNtfChanDashboard').checked,
            email: document.getElementById('monNtfChanEmail').checked,
            telegram: document.getElementById('monNtfChanTelegram').checked
          },
          triggers: {
            critical_errors: document.getElementById('monNtfTrigCritical').checked,
            repeated_failures: document.getElementById('monNtfTrigRepeated').checked,
            service_outage: document.getElementById('monNtfTrigOutage').checked,
            auth_anomalies: document.getElementById('monNtfTrigAuth').checked,
            ai_failures: document.getElementById('monNtfTrigAi').checked,
            service_recovery: document.getElementById('monNtfTrigRecovery').checked
          }
        };
        await window.api.updateMonitoringNotifications(payload);
        toast('Monitoring notification settings saved.', 'success');
        await loadNotifications();
      } catch (err) {
        toast(err?.message || 'Failed to save notification settings.', 'error');
      } finally {
        if (window.Admin && saveBtn) window.Admin.setButtonBusy(saveBtn, false);
      }
    });

    document.getElementById('monTestAlertBtn')?.addEventListener('click', async (e) => {
      const btn = e.currentTarget;
      if (window.Admin) window.Admin.setButtonBusy(btn, true, 'Sending...');
      try {
        const res = await window.api.testMonitoringNotifications('all');
        if (res?.dispatched) {
          const emailErr = res?.deliveries?.email?.error;
          const tgErr = res?.deliveries?.telegram?.error;
          if (emailErr || tgErr) {
            toast(`Test alert dispatched (Dashboard OK; notice: ${emailErr || tgErr}).`, 'warning');
          } else {
            toast('Test alert dispatched to enabled channels.', 'success');
          }
        } else {
          toast('Test alert skipped (monitoring alerts may be disabled).', 'warning');
        }
        await loadNotifications();
      } catch (err) {
        toast(err?.message || 'Failed sending test alert.', 'error');
      } finally {
        if (window.Admin) window.Admin.setButtonBusy(btn, false);
      }
    });
  }

  let monitoringSocket = null;
  function setupRealtimeSocket() {
    try {
      if (typeof window.io !== 'function') return;
      if (monitoringSocket) {
        try {
          monitoringSocket.removeAllListeners();
          monitoringSocket.disconnect();
        } catch (_) {}
        monitoringSocket = null;
      }
      const socketUrl = (window.API_CONFIG && window.API_CONFIG.SOCKET_URL) || window.location.origin;
      let isNetlifyProxy = false;
      try {
        const parsed = new URL(socketUrl, window.location.origin);
        isNetlifyProxy = parsed.origin === window.location.origin && /(?:^|\.)netlify\.app$/i.test(parsed.hostname);
      } catch (_) {}
      const sock = window.io(socketUrl, {
        withCredentials: true,
        transports: isNetlifyProxy ? ['polling'] : ['polling', 'websocket'],
        upgrade: !isNetlifyProxy,
        reconnection: true,
        reconnectionAttempts: 8,
        reconnectionDelay: 1500,
        reconnectionDelayMax: 10000
      });
      monitoringSocket = sock;
      sock.on('connect_error', (err) => {
        if (err && /websocket/i.test(String(err.message || err.description || ''))) {
          try {
            sock.io.opts.transports = ['polling'];
            sock.io.opts.upgrade = false;
          } catch (_) {}
        }
      });
      sock.on('connect', () => {
        sock.emit('user-join', { role: 'admin' });
      });
      sock.on('monitoring:alert', (alert) => {
        toast(`[Alert] ${alert?.title || 'System alert triggered'}`, alert?.severity === 'critical' ? 'error' : 'warning');
        if (state.activeTab === 'notifications') loadNotifications();
      });
      const refreshAfterError = () => {
        loadOverview().catch(() => {});
        if (state.activeTab === 'errors') loadErrors().catch(() => {});
      };
      sock.on('monitoring:error', refreshAfterError);
      sock.on('monitoring:error-updated', refreshAfterError);
      sock.on('monitoring:event', () => {
        if (state.activeTab === 'events') loadEvents().catch(() => {});
        else if (state.activeTab === 'overview') loadOverview().catch(() => {});
      });
    } catch (_) {}
  }

  let _monRtTimer = null;
  function setupRealtimeMonitoring() {
    if (!window.AdminShell || typeof window.AdminShell.subscribeRealtime !== 'function') {
      setupRealtimeSocket();
      return;
    }
    window.AdminShell.subscribeRealtime((evName, alert) => {
      if (evName === 'monitoring:alert') {
        toast(`[Alert] ${alert?.title || 'System alert triggered'}`, alert?.severity === 'critical' ? 'error' : 'warning');
        if (state.activeTab === 'notifications') loadNotifications().catch(() => {});
      }
      if (evName === 'monitoring:error' || evName === 'monitoring:error-updated') {
        clearTimeout(_monRtTimer);
        _monRtTimer = setTimeout(() => {
          loadOverview().catch(() => {});
          if (state.activeTab === 'errors') loadErrors().catch(() => {});
          if (state.selectedErrorId) openErrorDrawer(state.selectedErrorId).catch(() => {});
        }, 200);
      } else if (evName === 'monitoring:event') {
        clearTimeout(_monRtTimer);
        _monRtTimer = setTimeout(() => {
          if (state.activeTab === 'events') loadEvents().catch(() => {});
          else if (state.activeTab === 'overview') loadOverview().catch(() => {});
        }, 250);
      }
    });
  }

  async function init() {
    const user = await window.AdminShell.ready();
    if (!user || String(user.role || '').toLowerCase() !== 'admin') {
      document.getElementById('monAccessNotice')?.classList.remove('is-hidden');
      document.getElementById('monWorkspace')?.classList.add('is-hidden');
      return;
    }

    bindUiEvents();
    setupRealtimeMonitoring();

    const urlTab = new URLSearchParams(window.location.search).get('tab') || 'overview';
    setTab(urlTab, false);
    if (urlTab !== 'overview') {
      loadOverview().catch(() => {});
    }
  }

  document.addEventListener('DOMContentLoaded', init);
})();
