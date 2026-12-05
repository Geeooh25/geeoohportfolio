(function () {
  'use strict';

  function esc(v) {
    return window.Admin ? window.Admin.escapeHTML(v) : String(v || '');
  }

  function relTime(iso) {
    if (!iso) return '';
    const d = new Date(iso);
    if (isNaN(d.getTime())) return '';
    return d.toLocaleString('en-US', { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' });
  }

  async function loadDashboard() {
    const user = await window.AdminShell.ready();
    const role = String(user?.role || 'viewer').toLowerCase();

    const [statsRes, actRes, aiRes, healthRes] = await Promise.allSettled([
      window.api.getAdminStats(),
      window.api.getAdminActivity(15),
      role !== 'viewer' ? window.api.getAdminAiState() : Promise.resolve(null),
      window.api.fetchAPI('/admin/health')
    ]);

    const stats = statsRes.status === 'fulfilled' && statsRes.value?.stats ? statsRes.value.stats : {};
    document.getElementById('statProjects').textContent = String(stats.projects || 0);
    document.getElementById('statIncomplete').textContent = String(stats.incompleteProjects || 0);
    document.getElementById('statBlogs').textContent = String(stats.blogs || 0);
    document.getElementById('statLikes').textContent = String(stats.blogLikes || 0);
    document.getElementById('statViews').textContent = String(stats.blogViews || 0);
    document.getElementById('statSubs').textContent = String(stats.subscribers || 0);
    document.getElementById('statMsgs').textContent = String(stats.unreadMessages || 0);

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
            <a href="./assistant.html?project=${encodeURIComponent(inc[0]._id)}" class="btn-admin-sm btn-admin-primary">Complete with AI</a>
            <a href="./projects.html" class="btn-admin-sm">Open Projects</a>
          </div>
        `;
      }
    }

    const feed = document.getElementById('activityFeed');
    if (feed) {
      const list = actRes.status === 'fulfilled' && Array.isArray(actRes.value?.activity) ? actRes.value.activity : [];
      if (!list.length) {
        feed.innerHTML = '<div class="activity-empty">No recent CMS edits logged yet.</div>';
      } else {
        feed.innerHTML = list
          .map(
            (item) => `
          <div class="activity-item">
            <div class="activity-info">
              <div class="activity-title">${esc(item.summary || item.action)}</div>
              <div class="activity-meta">${esc(item.actorEmail || 'admin')} · ${esc(item.actorRole || 'admin')} · ${esc(item.resourceType || '')}</div>
            </div>
            <span class="activity-time">${relTime(item.createdAt)}</span>
          </div>
        `
          )
          .join('');
      }
    }

    const healthEl = document.getElementById('healthList');
    if (healthEl) {
      const h = healthRes.status === 'fulfilled' ? healthRes.value : null;
      const integrations = h?.integrations || {};
      const geminiOk = Boolean(integrations.gemini?.configured);
      const groqOk = Boolean(integrations.groq?.configured);
      const smtpOk = Boolean(integrations.emailSmtp?.configured);
      const tgOk = Boolean(integrations.telegram?.configured);
      const waOk = Boolean(integrations.whatsapp?.configured);
      const ghCount = Number(integrations.github?.repoCount || 0);
      const rows = [
        { label: 'Portfolio CMS & Themes', ok: true, detail: `JSON Atomic · ${Number(stats.themes || 6)} themes · ${ghCount} cached repos` },
        { label: 'Public & Private AI Providers', ok: geminiOk || groqOk, detail: geminiOk ? 'Gemini Ready' : groqOk ? 'Groq Ready' : 'Audit Fallback (No LLM Key)' },
        { label: 'Email (SMTP)', ok: smtpOk, detail: smtpOk ? 'Configured' : 'Not configured in env' },
        { label: 'Telegram Bridge', ok: tgOk, detail: tgOk ? 'Connected' : 'Not configured in env' },
        { label: 'WhatsApp Bridge', ok: waOk, detail: waOk ? 'Connected' : 'Not configured in env' }
      ];
      healthEl.innerHTML = rows
        .map(
          (r) => `
        <div class="status-item">
          <div>
            <div class="status-label">${esc(r.label)}</div>
            <div class="activity-meta">${esc(r.detail)}</div>
          </div>
          <span class="status-indicator ${r.ok ? 'online' : 'offline'}"></span>
        </div>
      `
        )
        .join('');
    }
  }

  document.addEventListener('DOMContentLoaded', loadDashboard);
})();
