(function () {
  'use strict';

  const dashState = {
    isAdmin: false,
    stats: {},
    health: null,
    monitoring: null
  };

  function esc(v) {
    return window.Admin ? window.Admin.escapeHTML(v) : String(v || '');
  }

  function relTime(iso) {
    if (!iso) return '';
    const d = new Date(iso);
    if (isNaN(d.getTime())) return '';
    return d.toLocaleString('en-US', { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' });
  }

  function renderSystemAlertBanner(ov) {
    const banner = document.getElementById('systemHealthBanner');
    if (!banner) return;

    if (!dashState.isAdmin || !ov) {
      banner.classList.add('is-hidden');
      banner.classList.remove('is-danger');
      banner.innerHTML = '';
      return;
    }

    const counts = ov.counts || {};
    const openErrors = Number(counts.openGroups || 0);
    const criticalOpen = Number(counts.criticalOpen || 0);
    const securityOpen = Number(counts.securityOpen || 0);
    const services = Array.isArray(ov.services) ? ov.services : [];
    const downServices = services.filter((s) => s.status === 'down');
    const degradedServices = services.filter((s) => s.status === 'degraded');
    const failingServices = [...downServices, ...degradedServices];
    const overall = String(ov.overallStatus || 'healthy').toLowerCase();

    const hasIssue = openErrors > 0 || failingServices.length > 0 || overall === 'down' || overall === 'degraded';
    if (!hasIssue) {
      banner.classList.add('is-hidden');
      banner.classList.remove('is-danger');
      banner.innerHTML = '';
      return;
    }

    const isDanger = overall === 'down' || downServices.length > 0 || criticalOpen > 0 || securityOpen > 0;
    banner.classList.remove('is-hidden');
    banner.classList.toggle('is-danger', isDanger);

    let headline = '';
    if (failingServices.length && openErrors > 0) {
      headline = `${failingServices.length} service issue${failingServices.length === 1 ? '' : 's'} & ${openErrors} open error${openErrors === 1 ? '' : 's'} detected`;
    } else if (failingServices.length) {
      headline = `${failingServices.length} system service${failingServices.length === 1 ? ' is' : 's are'} ${downServices.length ? 'down' : 'degraded'}`;
    } else {
      const urgents = [];
      if (criticalOpen > 0) urgents.push(`${criticalOpen} critical`);
      if (securityOpen > 0) urgents.push(`${securityOpen} security`);
      headline = `${openErrors} open system error${openErrors === 1 ? '' : 's'} require attention${urgents.length ? ` (${urgents.join(', ')})` : ''}`;
    }

    const topService = failingServices[0] || null;
    const openRecentErrors = (ov.recentErrors || []).filter((e) => e.status === 'open' || e.status === 'reopened');
    const topError = openRecentErrors[0] || null;

    const detailParts = [];
    if (topService) {
      detailParts.push(`${topService.name}: ${topService.error || topService.lastError || topService.summary || topService.status}`);
    }
    if (topError) {
      detailParts.push(`Latest error: ${topError.title || topError.message}`);
    }
    const detailLine = detailParts.join(' · ') || 'Open System & Monitoring to inspect full diagnostic traces.';

    banner.innerHTML = `
      <div class="banner-content">
        <strong>${esc(headline)}</strong>
        <div>${esc(detailLine)}</div>
      </div>
      <div class="banner-actions">
        ${openErrors > 0 ? `<a href="/pages/admin/monitoring?tab=errors" class="btn-admin-sm btn-admin-primary">Inspect Errors (${openErrors})</a>` : ''}
        <a href="/pages/admin/monitoring?tab=health" class="btn-admin-sm">Open Monitoring</a>
        <button type="button" class="btn-admin-sm" id="dashRunProbeBtn">Run Health Probe</button>
      </div>
    `;

    const probeBtn = document.getElementById('dashRunProbeBtn');
    if (probeBtn) {
      probeBtn.addEventListener('click', runDashboardProbe);
    }
  }

  function renderHealthCard(h, stats, ov) {
    const healthEl = document.getElementById('healthList');
    if (!healthEl) return;

    if (!h || h.success === false) {
      healthEl.innerHTML = `
        <div class="status-item">
          <div class="status-info">
            <div class="status-label">Backend Health Check</div>
            <div class="activity-meta">Unable to reach /api/v1/admin/health right now.</div>
          </div>
          <span class="status-indicator offline" role="status" aria-label="Unavailable" title="Unavailable"></span>
        </div>
      `;
      return;
    }

    const integrations = h.integrations || {};
    const geminiOk = Boolean(integrations.gemini?.configured);
    const groqOk = Boolean(integrations.groq?.configured);
    const smtpOk = Boolean(integrations.emailSmtp?.configured);
    const tgOk = Boolean(integrations.telegram?.configured);
    const waOk = Boolean(integrations.whatsapp?.configured);
    const ghCount = Number(integrations.github?.repoCount || 0);

    const svcMap = new Map((Array.isArray(ov?.services) ? ov.services : []).map((s) => [s.id, s]));
    const dbSvc = svcMap.get('database');
    const aiSvc = svcMap.get('ai_providers');
    const notifSvc = svcMap.get('notifications');
    const notifErr = String(notifSvc?.error || notifSvc?.lastError || '');

    let dbState = 'online';
    let dbDetail = `JSON Atomic · ${Number(stats.themes || 6)} themes · ${ghCount} cached repos`;
    if (dbSvc && dbSvc.status === 'down') {
      dbState = 'offline';
      dbDetail = dbSvc.error || dbSvc.summary || 'Database probe failed';
    } else if (dbSvc && dbSvc.status === 'degraded') {
      dbState = 'warning';
      dbDetail = dbSvc.error || dbSvc.summary || 'Database degraded';
    }

    let aiState = (geminiOk || groqOk) ? 'online' : 'offline';
    let aiDetail = geminiOk ? 'Gemini Ready' : groqOk ? 'Groq Ready' : 'Audit Fallback (No LLM Key)';
    if (aiSvc && aiSvc.status === 'down') {
      aiState = 'offline';
      aiDetail = aiSvc.error || aiSvc.summary || 'AI provider probe failed';
    } else if (aiSvc && aiSvc.status === 'degraded') {
      aiState = 'warning';
      aiDetail = aiSvc.error || aiSvc.summary || 'AI provider degraded';
    }

    const emailDiag = integrations.emailSmtp || {};
    const emailProviderLabel = emailDiag.provider === 'smtp' ? 'SMTP' : 'Gmail API';
    let smtpState = smtpOk ? 'online' : 'offline';
    let smtpDetail = smtpOk ? `Configured (${emailProviderLabel})` : 'Not configured in env';
    if (smtpOk && notifSvc && (notifSvc.status === 'down' || notifSvc.status === 'degraded')) {
      const mentionsSmtp = /smtp|gmail|email|oauth|invalid_grant|535|auth|econnrefused|etimedout/i.test(notifErr) || !/telegram/i.test(notifErr);
      if (mentionsSmtp) {
        smtpState = notifSvc.status === 'down' ? 'offline' : 'warning';
        smtpDetail = notifErr || notifSvc.summary || 'Email delivery check failed';
      }
    }

    let tgState = tgOk ? 'online' : 'offline';
    let tgDetail = tgOk ? 'Connected' : 'Not configured in env';
    if (tgOk && notifSvc && (notifSvc.status === 'down' || notifSvc.status === 'degraded') && /telegram|bot|401|404/i.test(notifErr)) {
      tgState = notifSvc.status === 'down' ? 'offline' : 'warning';
      tgDetail = notifErr || 'Telegram probe failed';
    }

    const rows = [
      { label: 'Portfolio CMS & Themes', state: dbState, detail: dbDetail },
      { label: 'Public & Private AI Providers', state: aiState, detail: aiDetail },
      { label: `Email (${emailProviderLabel})`, state: smtpState, detail: smtpDetail },
      { label: 'Telegram Bridge', state: tgState, detail: tgDetail },
      { label: 'WhatsApp Bridge', state: waOk ? 'online' : 'offline', detail: waOk ? 'Connected' : 'Not configured in env' }
    ];

    if (dashState.isAdmin && ov) {
      const counts = ov.counts || {};
      const openGroups = Number(counts.openGroups || 0);
      const criticalOpen = Number(counts.criticalOpen || 0);
      const overall = String(ov.overallStatus || 'healthy').toLowerCase();
      const monState = (overall === 'down' || criticalOpen > 0)
        ? 'offline'
        : (overall === 'degraded' || openGroups > 0 ? 'warning' : 'online');
      const monDetail = `${openGroups} open error${openGroups === 1 ? '' : 's'} · P95 ${Number(ov.performance?.apiP95Ms || 0)} ms · System ${overall.toUpperCase()}`;
      rows.push({
        label: 'System Monitoring & Errors',
        state: monState,
        detail: monDetail,
        href: `/pages/admin/monitoring?tab=${openGroups > 0 && overall === 'healthy' ? 'errors' : 'health'}`
      });
    }

    const labelForState = (s) => (s === 'online' ? 'Online' : s === 'warning' ? 'Degraded' : 'Offline');

    healthEl.innerHTML = rows
      .map((r) => {
        const inner = `
          <div class="status-info">
            <div class="status-label">${esc(r.label)}</div>
            <div class="activity-meta">${esc(r.detail)}</div>
          </div>
          <span class="status-indicator ${esc(r.state)}" role="status" aria-label="${labelForState(r.state)}" title="${esc(labelForState(r.state) + ': ' + r.detail)}"></span>
        `;
        if (r.href) {
          return `<a href="${esc(r.href)}" class="status-item status-item-link">${inner}</a>`;
        }
        return `<div class="status-item">${inner}</div>`;
      })
      .join('');
  }

  async function runDashboardProbe() {
    if (!dashState.isAdmin || !window.api?.runMonitoringHealthCheck) return;
    const btn = document.getElementById('dashRunProbeBtn');
    if (window.Admin?.setButtonBusy && btn) {
      window.Admin.setButtonBusy(btn, true, 'Probing...');
    } else if (btn) {
      btn.disabled = true;
    }

    try {
      const res = await window.api.runMonitoringHealthCheck();
      const ovRes = await window.api.getMonitoringOverview();
      if (ovRes?.overview) {
        dashState.monitoring = ovRes.overview;
      } else if (res?.health) {
        dashState.monitoring = {
          ...(dashState.monitoring || {}),
          overallStatus: res.health.overallStatus,
          services: res.health.services
        };
      }

      renderSystemAlertBanner(dashState.monitoring);
      renderHealthCard(dashState.health, dashState.stats, dashState.monitoring);
      if (window.AdminShell?.syncMonitoringIndicators && dashState.monitoring) {
        window.AdminShell.syncMonitoringIndicators(dashState.monitoring);
      }

      const overall = String(dashState.monitoring?.overallStatus || res?.health?.overallStatus || 'healthy').toLowerCase();
      const failing = (dashState.monitoring?.services || []).filter((s) => s.status === 'down' || s.status === 'degraded');
      if (window.Admin?.showToast) {
        if (overall === 'down') {
          window.Admin.showToast(`Health probe detected outage (${failing[0]?.name || 'service down'}).`, 'error');
        } else if (overall === 'degraded') {
          window.Admin.showToast(`Health probe finished: system degraded (${failing.length} issue).`, 'warning');
        } else {
          window.Admin.showToast('All live service health probes passed.', 'success');
        }
      }
    } catch (err) {
      if (window.Admin?.showToast) {
        window.Admin.showToast(err?.message || 'Unable to run live health probe.', 'error');
      }
    } finally {
      const currentBtn = document.getElementById('dashRunProbeBtn');
      if (currentBtn && window.Admin?.setButtonBusy) {
        window.Admin.setButtonBusy(currentBtn, false);
      }
    }
  }

  async function loadDashboard() {
    const user = await window.AdminShell.ready();
    const role = String(user?.role || 'viewer').toLowerCase();
    dashState.isAdmin = role === 'admin';

    const dashMonLink = document.getElementById('dashMonitoringLink');
    if (dashMonLink) {
      dashMonLink.classList.toggle('is-hidden', !dashState.isAdmin);
    }

    const [statsRes, actRes, aiRes, healthRes, monRes] = await Promise.allSettled([
      window.api.getAdminStats(),
      window.api.getAdminActivity(15),
      role !== 'viewer' ? window.api.getAdminAiState() : Promise.resolve(null),
      window.api.fetchAPI('/admin/health'),
      dashState.isAdmin && typeof window.api.getMonitoringOverview === 'function'
        ? window.api.getMonitoringOverview()
        : Promise.resolve(null)
    ]);

    const stats = statsRes.status === 'fulfilled' && statsRes.value?.stats ? statsRes.value.stats : {};
    dashState.stats = stats;
    dashState.health = healthRes.status === 'fulfilled' ? healthRes.value : null;
    dashState.monitoring = monRes.status === 'fulfilled' && monRes.value?.overview ? monRes.value.overview : null;

    document.getElementById('statProjects').textContent = String(stats.projects || 0);
    document.getElementById('statIncomplete').textContent = String(stats.incompleteProjects || 0);
    document.getElementById('statBlogs').textContent = String(stats.blogs || 0);
    document.getElementById('statLikes').textContent = String(stats.blogLikes || 0);
    document.getElementById('statViews').textContent = String(stats.blogViews || 0);
    document.getElementById('statSubs').textContent = String(stats.subscribers || 0);
    document.getElementById('statMsgs').textContent = String(stats.unreadMessages || 0);

    renderSystemAlertBanner(dashState.monitoring);
    if (dashState.isAdmin && dashState.monitoring && window.AdminShell?.syncMonitoringIndicators) {
      window.AdminShell.syncMonitoringIndicators(dashState.monitoring);
    }

    if (aiRes.status === 'fulfilled' && aiRes.value?.incompleteProjects?.length) {
      const inc = aiRes.value.incompleteProjects;
      const banner = document.getElementById('missingFieldsBanner');
      if (banner) {
        banner.classList.remove('is-hidden');
        banner.innerHTML = `
          <div class="banner-content">
            <strong>${inc.length} project(s) have incomplete case-study details</strong>
            <div>Missing story/purpose/gallery fields stay hidden publicly instead of being guessed. Review with Private AI or edit manually.</div>
          </div>
          <div class="banner-actions">
            <a href="/pages/admin/assistant?project=${encodeURIComponent(inc[0]._id)}" class="btn-admin-sm btn-admin-primary">Complete with AI</a>
            <a href="/pages/admin/projects" class="btn-admin-sm">Open Projects</a>
          </div>
        `;
      }
    }

    const feed = document.getElementById('activityFeed');
    if (feed) {
      if (actRes.status === 'rejected') {
        feed.innerHTML = '<div class="activity-empty">Unable to load recent activity log right now.</div>';
      } else {
        const list = actRes.value && Array.isArray(actRes.value.activity) ? actRes.value.activity : [];
        if (!list.length) {
          feed.innerHTML = '<div class="activity-empty">No recent CMS edits logged yet.</div>';
        } else {
          feed.innerHTML = list
            .map((item) => {
              const rType = String(item.resourceType || '').toLowerCase();
              const dotClass = rType === 'project' ? 'project' : rType === 'blog' ? 'blog' : '';
              return `
                <div class="activity-item">
                  <span class="activity-dot ${dotClass}" aria-hidden="true"></span>
                  <div class="activity-info">
                    <div class="activity-title">${esc(item.summary || item.action)}</div>
                    <div class="activity-meta">${esc(item.actorEmail || 'admin')} · ${esc(item.actorRole || 'admin')}${item.resourceType ? ` · ${esc(item.resourceType)}` : ''}</div>
                  </div>
                  <span class="activity-time">${relTime(item.createdAt)}</span>
                </div>
              `;
            })
            .join('');
        }
      }
    }

    renderHealthCard(dashState.health, stats, dashState.monitoring);
  }

  let _dashRealtimeTimer = null;
  function setupRealtimeDashboard() {
    if (!window.AdminShell || typeof window.AdminShell.subscribeRealtime !== 'function') return;
    window.AdminShell.subscribeRealtime((evName) => {
      if (
        evName === 'admin:stats-updated' ||
        evName === 'cms:updated' ||
        evName === 'admin-notification' ||
        evName === 'conversation-updated' ||
        evName === 'conversation-deleted' ||
        evName === 'comms:team-message' ||
        evName === 'comms:notification' ||
        evName === 'comms:notification-updated' ||
        evName === 'comms:notifications-bulk-updated' ||
        String(evName || '').startsWith('monitoring:')
      ) {
        clearTimeout(_dashRealtimeTimer);
        _dashRealtimeTimer = setTimeout(() => {
          if (!document.querySelector('.modal-overlay.open, .modal-overlay.active')) {
            loadDashboard().catch(() => {});
          }
        }, 280);
      }
    });
  }

  document.addEventListener('DOMContentLoaded', () => {
    loadDashboard();
    setupRealtimeDashboard();
  });
})();
