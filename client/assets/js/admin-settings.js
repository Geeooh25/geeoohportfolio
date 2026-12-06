(function () {
  'use strict';

  const esc = (v) => (window.Admin ? window.Admin.escapeHTML(v) : String(v || ''));
  let currentRole = 'admin';
  let teamUsers = [];
  let loadedSettings = {};

  function setVal(id, val) {
    const el = document.getElementById(id);
    if (el) el.value = val ?? '';
  }

  function setCheck(id, val) {
    const el = document.getElementById(id);
    if (el) el.checked = Boolean(val);
  }

  function populateAccentOptions(themes, selectedSlug) {
    const sel = document.getElementById('setAccentColor');
    if (!sel) return;
    const list = Array.isArray(themes) && themes.length
      ? themes
      : [
          { slug: 'orange', name: 'Orange' },
          { slug: 'blue', name: 'Blue' },
          { slug: 'purple', name: 'Purple' },
          { slug: 'emerald', name: 'Emerald' },
          { slug: 'rose', name: 'Rose' },
          { slug: 'cyan', name: 'Cyan' }
        ];
    const target = selectedSlug === 'green' ? 'emerald' : (selectedSlug || 'orange');
    const hasTarget = list.some((t) => t.slug === target);
    const items = hasTarget ? list : [...list, { slug: target, name: target }];
    sel.innerHTML = items
      .map((t) => `<option value="${esc(t.slug)}">${esc(t.name || t.slug)}${t.isDefault ? ' (Default)' : ''}</option>`)
      .join('');
    sel.value = target;
  }

  async function loadSettings() {
    try {
      const [res, themesRes] = await Promise.all([
        window.api.getAdminSettings(),
        window.api.getAdminThemes().catch(() => null)
      ]);
      const s = res?.settings || {};
      loadedSettings = s;
      const themes = Array.isArray(themesRes?.themes) ? themesRes.themes : [];
      if (typeof window.applyCustomThemeRegistry === 'function' && themes.length) {
        window.applyCustomThemeRegistry(themes);
      }

      setVal('setSiteName', s.siteName);
      setVal('setSiteTagline', s.siteTagline);
      setVal('setSiteDescription', s.siteDescription);
      populateAccentOptions(themes, s.accentColor || 'orange');
      setVal('setDefaultTheme', s.defaultTheme || 'dark');

      setVal('setSeoTitle', s.seo?.metaTitle);
      setVal('setSeoBase', s.seo?.canonicalBase);
      setVal('setSeoDesc', s.seo?.metaDescription);
      setVal('setSeoKeywords', Array.isArray(s.seo?.keywords) ? s.seo.keywords.join(', ') : s.seo?.keywords || '');

      setVal('setRingTitle', s.discoveryRing?.title);
      setVal('setRingHint', s.discoveryRing?.hintText);
      setCheck('setRingEnabled', s.discoveryRing?.enabled !== false);
      setCheck('setMaintenanceEnabled', Boolean(s.maintenance?.enabled));
      setVal('setMaintenanceMsg', s.maintenance?.message);

      setVal('setHeroBadge', s.heroSection?.badge);
      setVal('setHeroTitle', s.heroSection?.title);
      setVal('setHeroSubtitle', s.heroSection?.subtitle);
      setVal('setHeroCta1', s.heroSection?.primaryCtaLabel);
      setVal('setHeroCta2', s.heroSection?.secondaryCtaLabel);
      setVal('setHeroImage', s.heroSection?.profileImage);
      setVal('setHeroDesc', s.heroSection?.description);

      setVal('setAboutHeading', s.aboutSection?.heading);
      setVal('setAboutCaption', s.aboutSection?.workspaceCaption);
      setVal('setAboutQuote', s.aboutSection?.hoverQuote);
      setVal('setAboutSig', s.aboutSection?.signatureLine);

      setVal('setNlEyebrow', s.newsletterSection?.eyebrow);
      setVal('setNlHeading', s.newsletterSection?.heading);
      setVal('setNlSubtitle', s.newsletterSection?.subtitle);
      setVal('setNlBtn', s.newsletterSection?.buttonText);
      setCheck('setNlEnabled', s.newsletterSection?.enabled !== false);

      setVal('setContactHeading', s.contactInfo?.heading);
      setVal('setContactLead', s.contactInfo?.lead);
      setVal('setContactEmail', s.contactInfo?.email);
      setVal('setContactPhone', s.contactInfo?.phone);
      setVal('setContactLocation', s.contactInfo?.location);
      setVal('setContactAvail', s.contactInfo?.availability);

      setVal('setSocialGithub', s.socialLinks?.github);
      setVal('setSocialLinkedin', s.socialLinks?.linkedin);
      setVal('setSocialTwitter', s.socialLinks?.twitter);
    } catch (err) {
      window.Admin.showToast(err.message || 'Unable to load settings', 'error');
    }
  }

  async function saveSettings() {
    const keywordsRaw = document.getElementById('setSeoKeywords')?.value || '';
    const payload = {
      siteName: document.getElementById('setSiteName')?.value.trim(),
      siteTagline: document.getElementById('setSiteTagline')?.value.trim(),
      siteDescription: document.getElementById('setSiteDescription')?.value.trim(),
      accentColor: document.getElementById('setAccentColor')?.value || 'orange',
      defaultTheme: document.getElementById('setDefaultTheme')?.value || 'dark',
      heroSection: {
        badge: document.getElementById('setHeroBadge')?.value.trim(),
        title: document.getElementById('setHeroTitle')?.value.trim(),
        subtitle: document.getElementById('setHeroSubtitle')?.value.trim(),
        description: document.getElementById('setHeroDesc')?.value.trim(),
        primaryCtaLabel: document.getElementById('setHeroCta1')?.value.trim(),
        secondaryCtaLabel: document.getElementById('setHeroCta2')?.value.trim(),
        profileImage: document.getElementById('setHeroImage')?.value.trim()
      },
      aboutSection: {
        heading: document.getElementById('setAboutHeading')?.value.trim(),
        workspaceCaption: document.getElementById('setAboutCaption')?.value.trim(),
        hoverQuote: document.getElementById('setAboutQuote')?.value.trim(),
        signatureLine: document.getElementById('setAboutSig')?.value.trim()
      },
      newsletterSection: {
        enabled: document.getElementById('setNlEnabled')?.checked ?? true,
        eyebrow: document.getElementById('setNlEyebrow')?.value.trim(),
        heading: document.getElementById('setNlHeading')?.value.trim(),
        subtitle: document.getElementById('setNlSubtitle')?.value.trim(),
        buttonText: document.getElementById('setNlBtn')?.value.trim()
      },
      contactInfo: {
        heading: document.getElementById('setContactHeading')?.value.trim(),
        lead: document.getElementById('setContactLead')?.value.trim(),
        email: document.getElementById('setContactEmail')?.value.trim(),
        phone: document.getElementById('setContactPhone')?.value.trim(),
        location: document.getElementById('setContactLocation')?.value.trim(),
        availability: document.getElementById('setContactAvail')?.value.trim()
      },
      socialLinks: {
        github: document.getElementById('setSocialGithub')?.value.trim(),
        linkedin: document.getElementById('setSocialLinkedin')?.value.trim(),
        twitter: document.getElementById('setSocialTwitter')?.value.trim()
      },
      seo: {
        metaTitle: document.getElementById('setSeoTitle')?.value.trim(),
        metaDescription: document.getElementById('setSeoDesc')?.value.trim(),
        canonicalBase: document.getElementById('setSeoBase')?.value.trim(),
        keywords: keywordsRaw.split(',').map((k) => k.trim()).filter(Boolean)
      },
      discoveryRing: {
        enabled: document.getElementById('setRingEnabled')?.checked ?? true,
        title: document.getElementById('setRingTitle')?.value.trim(),
        hintText: document.getElementById('setRingHint')?.value.trim()
      },
      maintenance: {
        enabled: document.getElementById('setMaintenanceEnabled')?.checked ?? false,
        message: document.getElementById('setMaintenanceMsg')?.value.trim()
      }
    };

    const saveBtn = document.getElementById('saveAllSettingsBtn');
    window.Admin.setButtonBusy(saveBtn, true, 'Saving...');
    try {
      const res = await window.api.updateSettings(payload);
      if (res?.success) {
        window.Admin.showToast('Site settings saved & published!', 'success');
        if (payload.accentColor) {
          localStorage.setItem('portfolio_server_accent', payload.accentColor);
          localStorage.removeItem('portfolio_accent_user_set');
          if (typeof window.setAccent === 'function') window.setAccent(payload.accentColor, false);
        }
        if (typeof window.setTheme === 'function' && payload.defaultTheme) {
          window.setTheme(payload.defaultTheme, false);
        }
        await loadAuditLog();
      } else {
        window.Admin.showToast(res?.message || 'Failed to save settings', 'error');
      }
    } catch (err) {
      window.Admin.showToast(err.message || 'Failed to save settings', 'error');
    } finally {
      window.Admin.setButtonBusy(saveBtn, false);
    }
  }

  async function resetSettingsSection(section, triggerBtn) {
    const labels = {
      all: 'all site settings (brand copy, theme defaults, Hero/About copy, contact details & ring)',
      general: 'Site Identity, SEO, Appearance & Discovery Ring settings',
      hero: 'Hero & About copy and profile image settings',
      contact: 'Newsletter & Contact info settings'
    };
    const ok = await window.Admin.confirm({
      title: 'Reset Settings to Default',
      message: `Reset ${labels[section] || 'these settings'} back to built-in defaults?`,
      confirmLabel: 'Reset to Default',
      dangerous: true
    });
    if (!ok) return;

    window.Admin.setButtonBusy(triggerBtn, true, 'Resetting...');
    try {
      const res = await window.api.resetAdminSettings(section);
      if (res?.success) {
        await loadSettings();
        await loadAuditLog();
        const s = res.settings || {};
        if ((section === 'all' || section === 'general') && s.accentColor) {
          localStorage.setItem('portfolio_server_accent', s.accentColor);
          localStorage.removeItem('portfolio_accent_user_set');
          if (typeof window.setAccent === 'function') window.setAccent(s.accentColor, false);
        }
        if ((section === 'all' || section === 'general') && s.defaultTheme && typeof window.setTheme === 'function') {
          window.setTheme(s.defaultTheme, false);
        }
        window.Admin.showToast(res.message || 'Settings restored to defaults', 'success');
      } else {
        window.Admin.showToast(res?.message || 'Reset failed', 'error');
      }
    } catch (err) {
      window.Admin.showToast(err.message || 'Reset failed', 'error');
    } finally {
      window.Admin.setButtonBusy(triggerBtn, false);
    }
  }

  async function loadMedia() {
    try {
      const res = await window.api.getAdminMedia();
      const statusEl = document.getElementById('resumeStatusInfo');
      const dlLink = document.getElementById('resumeDownloadLink');
      if (statusEl) {
        if (res?.resumeAvailable) {
          const resumeSize = res.resumeAsset?.size ?? res.resumeAsset?.sizeBytes ?? 0;
          const kb = resumeSize ? ` (${Math.round(resumeSize / 1024)} KB)` : '';
          statusEl.innerHTML = `<span class="admin-badge-ok">Active PDF Ready</span> Résumé downloadable via <code>/api/v1/public/resume</code>${esc(kb)}`;
          dlLink?.classList.remove('is-hidden');
        } else {
          statusEl.innerHTML = `<span class="admin-badge-warn">Not Uploaded</span> Upload your PDF résumé to enable the public download link.`;
          dlLink?.classList.add('is-hidden');
        }
      }

      const grid = document.getElementById('mediaGrid');
      const assets = Array.isArray(res?.assets) ? res.assets : [];
      if (!grid) return;
      if (!assets.length) {
        grid.innerHTML = '<div class="activity-empty">No uploaded media files yet.</div>';
        return;
      }

      grid.innerHTML = assets
        .map((a) => {
          const assetId = a._id || a.id || '';
          const sizeBytes = a.size ?? a.sizeBytes ?? 0;
          const isImg = /\.(png|jpe?g|webp|gif|svg)$/i.test(a.filename || a.url || '');
          return `
          <div class="media-card">
            <div class="media-card-thumb">
              ${
                isImg
                  ? `<img src="${esc(a.url)}" alt="${esc(a.filename)}" />`
                  : `<span class="material-symbols-outlined media-thumb-icon">description</span>`
              }
            </div>
            <div class="media-card-meta">
              <strong class="media-card-title" title="${esc(a.filename)}">${esc(a.filename)}</strong>
              <span class="media-card-sub">${esc(a.category || 'media')} · ${Math.max(1, Math.round(sizeBytes / 1024))} KB</span>
              <div class="media-card-actions">
                <button type="button" class="btn-admin-secondary btn-admin-sm media-card-copy-btn js-copy-media" data-url="${esc(a.url)}">Copy URL</button>
                ${
                  currentRole === 'admin'
                    ? `<button type="button" class="btn-admin-danger btn-admin-sm js-del-media" data-id="${esc(assetId)}">Del</button>`
                    : ''
                }
              </div>
            </div>
          </div>
        `;
        })
        .join('');

      grid.querySelectorAll('.js-copy-media').forEach((btn) => {
        btn.addEventListener('click', async () => {
          const url = btn.getAttribute('data-url') || '';
          try {
            await navigator.clipboard.writeText(url);
            window.Admin.showToast('Asset URL copied', 'success');
          } catch (_) {
            window.Admin.showToast(url, 'info');
          }
        });
      });

      grid.querySelectorAll('.js-del-media').forEach((btn) => {
        btn.addEventListener('click', async () => {
          const id = btn.getAttribute('data-id');
          if (!id) return;
          const ok = await window.Admin.confirm({
            title: 'Delete Media Asset',
            message: 'Delete this media asset permanently?',
            confirmLabel: 'Delete Asset',
            dangerous: true
          });
          if (!ok) return;
          window.Admin.setButtonBusy(btn, true, '...');
          try {
            await window.api.deleteAdminMedia(id);
            window.Admin.showToast('Media deleted', 'success');
            await Promise.all([loadMedia(), loadAuditLog()]);
          } catch (err) {
            window.Admin.showToast(err.message || 'Delete failed', 'error');
          } finally {
            window.Admin.setButtonBusy(btn, false);
          }
        });
      });
    } catch (err) {
      const grid = document.getElementById('mediaGrid');
      if (grid) grid.innerHTML = `<div class="activity-empty">${esc(err.message || 'Unable to load media.')}</div>`;
    }
  }

  async function loadTeam() {
    try {
      const res = await window.api.getAdminUsers();
      teamUsers = res?.success && Array.isArray(res.users) ? res.users : [];
      const body = document.getElementById('teamTableBody');
      if (!body) return;
      if (!teamUsers.length) {
        body.innerHTML = '<tr><td colspan="5" class="activity-empty">No team accounts found.</td></tr>';
        return;
      }
      body.innerHTML = teamUsers
        .map((u) => {
          const uid = u._id || u.id || '';
          return `
        <tr>
          <td>
            <div class="table-title">${esc(u.name)}</div>
            <div class="table-subtitle">${esc(u.email)}</div>
          </td>
          <td><span class="admin-role-pill">${esc(u.role)}</span></td>
          <td><span class="${u.active !== false ? 'admin-badge-ok' : 'admin-badge-warn'}">${u.active !== false ? 'Active' : 'Disabled'}</span></td>
          <td>${u.lastLoginAt ? new Date(u.lastLoginAt).toLocaleDateString() : 'Never'}</td>
          <td class="text-right-col">
            <div class="table-actions table-actions-right">
              ${
                currentRole === 'admin'
                  ? `<button type="button" class="js-edit-user" data-id="${esc(uid)}" title="Edit account"><span class="material-symbols-outlined">edit</span></button>
                     <button type="button" class="danger js-del-user" data-id="${esc(uid)}" title="Delete account"><span class="material-symbols-outlined">delete</span></button>`
                  : ''
              }
            </div>
          </td>
        </tr>
      `;
        })
        .join('');

      body.querySelectorAll('.js-edit-user').forEach((btn) => {
        btn.addEventListener('click', () => {
          const id = btn.getAttribute('data-id');
          const u = teamUsers.find((x) => (x._id || x.id) === id);
          if (u) openUserModal(u);
        });
      });

      body.querySelectorAll('.js-del-user').forEach((btn) => {
        btn.addEventListener('click', async () => {
          const id = btn.getAttribute('data-id');
          if (!id) return;
          const ok = await window.Admin.confirm({
            title: 'Remove Team Account',
            message: 'Delete this user account? They will immediately lose admin panel access.',
            confirmLabel: 'Remove Account',
            dangerous: true
          });
          if (!ok) return;
          window.Admin.setButtonBusy(btn, true);
          try {
            const r = await window.api.deleteAdminUser(id);
            if (r?.success) {
              window.Admin.showToast('User removed', 'success');
              await Promise.all([loadTeam(), loadAuditLog()]);
            } else {
              window.Admin.showToast(r?.message || 'Delete failed', 'error');
            }
          } catch (err) {
            window.Admin.showToast(err.message || 'Delete failed', 'error');
          } finally {
            window.Admin.setButtonBusy(btn, false);
          }
        });
      });
    } catch (err) {
      const body = document.getElementById('teamTableBody');
      if (body) body.innerHTML = `<tr><td colspan="5" class="activity-empty">${esc(err.message || 'Unable to load team users.')}</td></tr>`;
    }
  }

  let cachedAuditLogs = [];

  function renderAuditLog() {
    const wrap = document.getElementById('auditLogList');
    if (!wrap) return;
    const filter = (document.getElementById('auditActionFilter')?.value || 'all').toLowerCase();
    const logs = cachedAuditLogs.filter((l) => {
      if (filter === 'all') return true;
      const act = String(l.action || '').toLowerCase();
      if (filter === 'ai') return act.includes('ai') || String(l.resourceType || '').toLowerCase().includes('ai');
      return act === filter || act.includes(filter);
    });
    if (!logs.length) {
      wrap.innerHTML = '<div class="activity-empty">No matching activity logs recorded yet.</div>';
      return;
    }
    wrap.innerHTML = logs
      .map(
        (l) => `
      <div class="audit-log-item">
        <div class="audit-log-main">
          <div class="audit-log-detail"><strong>${esc(l.action || 'activity')}</strong> — ${esc(l.summary || l.target || l.resourceType || '')}</div>
          <div class="audit-log-meta">Actor: ${esc(l.actorEmail || 'system')} (${esc(l.actorRole || 'admin')})</div>
        </div>
        <span class="audit-log-meta">${l.createdAt ? new Date(l.createdAt).toLocaleString() : ''}</span>
      </div>
    `
      )
      .join('');
  }

  async function loadAuditLog() {
    try {
      const res = await window.api.getAdminActivity(50);
      cachedAuditLogs = res?.success
        ? (Array.isArray(res.activity) ? res.activity : Array.isArray(res.logs) ? res.logs : [])
        : [];
      renderAuditLog();
    } catch (err) {
      const wrap = document.getElementById('auditLogList');
      if (wrap) wrap.innerHTML = `<div class="activity-empty">${esc(err.message || 'Unable to load audit log.')}</div>`;
    }
  }

  function openUserModal(u = null) {
    document.getElementById('userForm')?.reset();
    document.getElementById('teamUserId').value = u?._id || u?.id || '';
    document.getElementById('teamUserName').value = u?.name || '';
    document.getElementById('teamUserEmail').value = u?.email || '';
    document.getElementById('teamUserEmail').disabled = Boolean(u);
    document.getElementById('teamUserRole').value = u?.role || 'editor';
    document.getElementById('teamUserActive').checked = u ? u.active !== false : true;
    const passEl = document.getElementById('teamUserPassword');
    if (passEl) {
      passEl.required = !u;
      passEl.value = '';
    }
    document.getElementById('teamPassHint').textContent = u ? '(leave blank to keep existing)' : '(min 8 chars)';
    document.getElementById('userModalTitle').textContent = u ? `Edit: ${u.name}` : 'Add Team Member';
    document.getElementById('userModal')?.classList.add('open');
  }

  function activateSettingsTab(tab, updateUrl = true) {
    if (!tab) return;
    const targetBtn = document.querySelector(`#settingsTabs .admin-tab-btn[data-tab="${tab}"]`);
    if (!targetBtn) return;
    document.querySelectorAll('#settingsTabs .admin-tab-btn').forEach((b) => b.classList.remove('active'));
    targetBtn.classList.add('active');
    document.querySelectorAll('.settings-panel').forEach((p) => {
      p.classList.toggle('is-hidden', p.getAttribute('data-panel') !== tab);
    });
    if (updateUrl) {
      const url = new URL(window.location.href);
      if (url.searchParams.get('tab') !== tab) {
        url.searchParams.set('tab', tab);
        window.history.pushState({ tab }, '', url.toString());
      }
    }
    if (window.AdminShell && typeof window.AdminShell.syncActiveNavTab === 'function') {
      window.AdminShell.syncActiveNavTab(tab);
    }
  }

  async function init() {
    const user = await window.AdminShell.ready();
    currentRole = user?.role || 'admin';
    await Promise.all([loadSettings(), loadMedia(), loadTeam(), loadAuditLog()]);

    const initialTab = new URLSearchParams(window.location.search).get('tab');
    if (initialTab) activateSettingsTab(initialTab, false);

    document.getElementById('settingsTabs')?.addEventListener('click', (e) => {
      const btn = e.target.closest('.admin-tab-btn');
      if (!btn) return;
      activateSettingsTab(btn.getAttribute('data-tab'), true);
    });

    window.addEventListener('popstate', () => {
      const tab = new URLSearchParams(window.location.search).get('tab') || 'general';
      activateSettingsTab(tab, false);
    });

    document.getElementById('saveAllSettingsBtn')?.addEventListener('click', saveSettings);
    document.getElementById('resetAllSettingsBtn')?.addEventListener('click', function () {
      resetSettingsSection('all', this);
    });
    document.querySelectorAll('.js-reset-settings-section').forEach((btn) => {
      btn.addEventListener('click', () => {
        resetSettingsSection(btn.getAttribute('data-section') || 'all', btn);
      });
    });
    document.getElementById('auditActionFilter')?.addEventListener('change', renderAuditLog);
    document.getElementById('refreshAuditBtn')?.addEventListener('click', loadAuditLog);
    document.getElementById('setAccentColor')?.addEventListener('change', (e) => {
      if (typeof window.setAccent === 'function') window.setAccent(e.target.value, false);
    });
    document.getElementById('setDefaultTheme')?.addEventListener('change', (e) => {
      if (typeof window.setTheme === 'function') window.setTheme(e.target.value, false);
    });

    document.getElementById('heroImageUpload')?.addEventListener('change', async (e) => {
      const file = e.target.files?.[0];
      if (!file) return;
      try {
        const res = await window.api.uploadFile(file, 'hero');
        if (res?.success && res.url) {
          setVal('setHeroImage', res.url);
          window.Admin.showToast('Hero image uploaded! Click Save Settings to apply.', 'success');
          await Promise.all([loadMedia(), loadAuditLog()]);
        } else {
          window.Admin.showToast(res?.message || 'Upload failed', 'error');
        }
      } catch (err) {
        window.Admin.showToast(err.message || 'Upload failed', 'error');
      }
    });

    document.getElementById('resumeUploadInput')?.addEventListener('change', async (e) => {
      const file = e.target.files?.[0];
      if (!file) return;
      try {
        const res = await window.api.uploadResume(file);
        if (res?.success) {
          window.Admin.showToast('Résumé PDF uploaded!', 'success');
          await Promise.all([loadMedia(), loadAuditLog()]);
        } else {
          window.Admin.showToast(res?.message || 'Résumé upload failed', 'error');
        }
      } catch (err) {
        window.Admin.showToast(err.message || 'Résumé upload failed', 'error');
      }
    });

    document.getElementById('mediaUploadInput')?.addEventListener('change', async (e) => {
      const file = e.target.files?.[0];
      if (!file) return;
      try {
        const res = await window.api.uploadFile(file, 'media');
        if (res?.success) {
          window.Admin.showToast('Media uploaded!', 'success');
          await Promise.all([loadMedia(), loadAuditLog()]);
        } else {
          window.Admin.showToast(res?.message || 'Upload failed', 'error');
        }
      } catch (err) {
        window.Admin.showToast(err.message || 'Upload failed', 'error');
      }
    });

    document.getElementById('newUserBtn')?.addEventListener('click', () => openUserModal(null));
    document.getElementById('closeUserModal')?.addEventListener('click', () => document.getElementById('userModal')?.classList.remove('open'));
    document.getElementById('cancelUserModal')?.addEventListener('click', () => document.getElementById('userModal')?.classList.remove('open'));

    document.getElementById('userForm')?.addEventListener('submit', async (e) => {
      e.preventDefault();
      const id = document.getElementById('teamUserId').value.trim();
      const password = document.getElementById('teamUserPassword').value;
      const payload = {
        name: document.getElementById('teamUserName').value.trim(),
        role: document.getElementById('teamUserRole').value,
        active: document.getElementById('teamUserActive').checked
      };
      if (password) payload.password = password;
      if (!id) payload.email = document.getElementById('teamUserEmail').value.trim();

      const submitBtn = e.target.querySelector('button[type="submit"]');
      window.Admin.setButtonBusy(submitBtn, true, 'Saving...');
      try {
        const res = id ? await window.api.updateAdminUser(id, payload) : await window.api.createAdminUser(payload);
        if (res?.success) {
          window.Admin.showToast(id ? 'Account updated' : 'Team member added', 'success');
          document.getElementById('userModal')?.classList.remove('open');
          await Promise.all([loadTeam(), loadAuditLog()]);
        } else {
          window.Admin.showToast(res?.message || 'Save user failed', 'error');
        }
      } catch (err) {
        window.Admin.showToast(err.message || 'Save user failed', 'error');
      } finally {
        window.Admin.setButtonBusy(submitBtn, false);
      }
    });
  }

  document.addEventListener('DOMContentLoaded', init);
})();
