(function () {
  'use strict';

  const esc = (v) => (window.Admin ? window.Admin.escapeHTML(v) : String(v || ''));
  let currentRole = 'admin';
  let canManageTemporaryAccounts = false;
  let teamUsers = [];
  let deletedUsersHistory = [];
  let teamCountdownTimer = null;
  let loadedSettings = {};
  let loadedThemes = [];
  let isSettingsDirty = false;

  function setSettingsDirty(dirty) {
    isSettingsDirty = Boolean(dirty);
    const badge = document.getElementById('settingsDirtyBadge');
    if (badge) badge.classList.toggle('is-hidden', !isSettingsDirty);
  }

  function renderFieldImagePreview(inputId, url) {
    const input = document.getElementById(inputId);
    const group = input?.closest('.form-group');
    if (!group) return;
    let preview = group.querySelector('.settings-upload-preview');
    const clean = String(url || '').trim();
    if (!clean || (!clean.startsWith('/') && !/^https?:\/\//i.test(clean))) {
      if (preview) preview.remove();
      return;
    }
    if (!preview) {
      preview = document.createElement('div');
      preview.className = 'settings-upload-preview';
      preview.style.cssText = 'display:flex;align-items:center;gap:8px;margin-top:6px;font-size:0.75rem;opacity:0.86;';
      group.appendChild(preview);
    }
    preview.innerHTML = `<img src="${esc(clean)}" alt="Preview" style="width:28px;height:28px;border-radius:6px;object-fit:cover;border:1px solid var(--admin-border,rgba(255,255,255,0.16));background:var(--admin-surface,#111827);" onerror="this.style.display='none'" /><span>${esc(clean)}</span>`;
  }

  function syncAllImageFieldPreviews() {
    renderFieldImagePreview('setLogoUrl', document.getElementById('setLogoUrl')?.value);
    renderFieldImagePreview('setFaviconUrl', document.getElementById('setFaviconUrl')?.value);
    renderFieldImagePreview('setHeroImage', document.getElementById('setHeroImage')?.value);
    renderFieldImagePreview('setMaintenanceIllustration', document.getElementById('setMaintenanceIllustration')?.value);
  }

  const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
  function validateClientEmail(val, label, fieldId, tabName) {
    const clean = String(val || '').trim();
    if (!clean) return true;
    if (!EMAIL_RE.test(clean)) {
      if (typeof activateSettingsTab === 'function' && tabName) activateSettingsTab(tabName, true);
      window.Admin.showToast(`${label} must be a valid email address.`, 'error');
      document.getElementById(fieldId)?.focus();
      return false;
    }
    return true;
  }

  function validateClientUrl(val, label, fieldId, tabName, { allowRelative = false, allowHash = false } = {}) {
    const clean = String(val || '').trim();
    if (!clean) return true;
    if (allowHash && clean === '#') return true;
    if (allowRelative && clean.startsWith('/')) return true;
    if (allowHash && /^mailto:[^\s@]+@[^\s@]+\.[^\s@]{2,}$/i.test(clean)) return true;
    try {
      const parsed = new URL(clean);
      if (parsed.protocol === 'http:' || parsed.protocol === 'https:') return true;
    } catch (_) {}
    if (typeof activateSettingsTab === 'function' && tabName) activateSettingsTab(tabName, true);
    window.Admin.showToast(`${label} must start with https://, http://${allowRelative ? ', or /' : ''}.`, 'error');
    document.getElementById(fieldId)?.focus();
    return false;
  }

  const TEMP_PRESET_MS = {
    '1h': 3600000,
    '2h': 7200000,
    '12h': 43200000,
    '24h': 86400000,
    '3d': 259200000,
    '7d': 604800000
  };

  function setVal(id, val) {
    const el = document.getElementById(id);
    if (el) el.value = val ?? '';
  }

  function setCheck(id, val) {
    const el = document.getElementById(id);
    if (el) el.checked = Boolean(val);
  }

  function getBrowserTimeZone() {
    try {
      return Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';
    } catch (_) {
      return 'UTC';
    }
  }

  function populateTimezoneOptions(selectedTz) {
    const sel = document.getElementById('setMaintenanceTimezone');
    if (!sel) return;
    const browserTz = getBrowserTimeZone();
    const fallbackZones = [
      'UTC',
      'Africa/Lagos',
      'Europe/London',
      'Europe/Berlin',
      'Europe/Paris',
      'America/New_York',
      'America/Chicago',
      'America/Denver',
      'America/Los_Angeles',
      'America/Toronto',
      'America/Sao_Paulo',
      'Asia/Dubai',
      'Asia/Kolkata',
      'Asia/Singapore',
      'Asia/Tokyo',
      'Australia/Sydney'
    ];
    let allZones = fallbackZones;
    try {
      if (typeof Intl.supportedValuesOf === 'function') {
        const supported = Intl.supportedValuesOf('timeZone');
        if (Array.isArray(supported) && supported.length) {
          allZones = Array.from(new Set([...fallbackZones, ...supported]));
        }
      }
    } catch (_) {}

    const chosen = selectedTz && allZones.includes(selectedTz) ? selectedTz : (selectedTz || 'UTC');
    if (chosen && !allZones.includes(chosen)) allZones = [chosen, ...allZones];

    const prioritized = Array.from(new Set([browserTz, 'UTC', 'Africa/Lagos', ...allZones]));
    sel.innerHTML = prioritized
      .map((tz) => {
        const suffix = tz === browserTz ? ' (Your Local Timezone)' : '';
        return `<option value="${esc(tz)}">${esc(tz)}${esc(suffix)}</option>`;
      })
      .join('');
    sel.value = chosen;
  }

  function getZoneOffsetMs(utcMs, timeZone) {
    const dtf = new Intl.DateTimeFormat('en-US', {
      timeZone,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
      hourCycle: 'h23'
    });
    const parts = {};
    dtf.formatToParts(new Date(utcMs)).forEach((p) => {
      if (p.type !== 'literal') parts[p.type] = p.value;
    });
    const hour = parts.hour === '24' ? 0 : Number(parts.hour);
    const asUtc = Date.UTC(
      Number(parts.year),
      Number(parts.month) - 1,
      Number(parts.day),
      hour,
      Number(parts.minute),
      Number(parts.second)
    );
    return asUtc - utcMs;
  }

  function zonedDateTimeToMs(dateStr, timeStr, timeZone) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(dateStr) || !/^([01]\d|2[0-3]):([0-5]\d)$/.test(timeStr)) return null;
    try {
      const [y, m, d] = dateStr.split('-').map(Number);
      const [hh, mm] = timeStr.split(':').map(Number);
      const guess = Date.UTC(y, m - 1, d, hh, mm, 0);
      const off1 = getZoneOffsetMs(guess, timeZone);
      const off2 = getZoneOffsetMs(guess - off1, timeZone);
      return guess - off2;
    } catch (_) {
      return null;
    }
  }

  function getMaintenanceFormPayload() {
    return {
      enabled: Boolean(document.getElementById('setMaintenanceEnabled')?.checked),
      statusLabel: (document.getElementById('setMaintenanceStatusLabel')?.value || '').trim(),
      heading: (document.getElementById('setMaintenanceHeading')?.value || '').trim(),
      message: (document.getElementById('setMaintenanceMsg')?.value || '').trim(),
      supportingText: (document.getElementById('setMaintenanceSupporting')?.value || '').trim(),
      smallNote: (document.getElementById('setMaintenanceNote')?.value || '').trim(),
      showReturnEstimate: Boolean(document.getElementById('setMaintenanceShowReturn')?.checked),
      showCountdown: Boolean(document.getElementById('setMaintenanceShowCountdown')?.checked),
      autoDisableAtReturn: Boolean(document.getElementById('setMaintenanceAutoDisable')?.checked),
      returnDate: (document.getElementById('setMaintenanceReturnDate')?.value || '').trim(),
      returnTime: (document.getElementById('setMaintenanceReturnTime')?.value || '').trim(),
      returnTimezone: (document.getElementById('setMaintenanceTimezone')?.value || 'UTC').trim() || 'UTC',
      contactEmail: (document.getElementById('setMaintenanceContactEmail')?.value || '').trim(),
      contactLink: (document.getElementById('setMaintenanceContactLink')?.value || '').trim(),
      contactLinkLabel: (document.getElementById('setMaintenanceContactLinkLabel')?.value || '').trim(),
      illustrationUrl: (document.getElementById('setMaintenanceIllustration')?.value || '').trim(),
      illustrationAlt: (document.getElementById('setMaintenanceIllustrationAlt')?.value || '').trim(),
      teamSignInLabel: (document.getElementById('setMaintenanceTeamLabel')?.value || '').trim()
    };
  }

  function isMaintenanceDirty() {
    const saved = loadedSettings?.maintenance || {};
    const cur = getMaintenanceFormPayload();
    const keys = [
      'enabled',
      'statusLabel',
      'heading',
      'message',
      'supportingText',
      'smallNote',
      'showReturnEstimate',
      'showCountdown',
      'autoDisableAtReturn',
      'returnDate',
      'returnTime',
      'returnTimezone',
      'contactEmail',
      'contactLink',
      'contactLinkLabel',
      'illustrationUrl',
      'illustrationAlt',
      'teamSignInLabel'
    ];
    return keys.some((k) => {
      if (typeof cur[k] === 'boolean') return Boolean(cur[k]) !== Boolean(saved[k]);
      return String(cur[k] ?? '') !== String(saved[k] ?? '');
    });
  }

  function updateMaintenanceSummary() {
    const cur = getMaintenanceFormPayload();
    const savedMaint = loadedSettings?.maintenance || {};
    const statusEl = document.getElementById('maintSumStatus');
    const schedEl = document.getElementById('maintSumSchedule');
    const autoEl = document.getElementById('maintSumAutoReopen');
    const visEl = document.getElementById('maintSumVisible');
    const tzEl = document.getElementById('maintSumTimezone');
    const dirtyEl = document.getElementById('maintSumDirty');
    const readoutEl = document.getElementById('maintenanceEstimateReadout');

    if (statusEl) {
      statusEl.textContent = cur.enabled ? 'Active (HTTP 503)' : 'Inactive (Live Site)';
      statusEl.classList.toggle('is-active', cur.enabled);
    }
    if (tzEl) tzEl.textContent = cur.returnTimezone || 'UTC';
    if (dirtyEl) {
      const dirty = isMaintenanceDirty();
      dirtyEl.textContent = dirty ? 'Unsaved changes' : 'Saved';
      dirtyEl.classList.toggle('is-unsaved', dirty);
    }

    const hasDate = Boolean(cur.returnDate);
    const hasTime = Boolean(cur.returnTime);
    const targetMs = hasDate && hasTime ? zonedDateTimeToMs(cur.returnDate, cur.returnTime, cur.returnTimezone) : null;
    const isPastTarget = targetMs !== null && targetMs <= Date.now();

    if (schedEl) {
      if (hasDate && hasTime) schedEl.textContent = `${cur.returnDate} ${cur.returnTime}`;
      else if (hasDate) schedEl.textContent = `${cur.returnDate} (Date only)`;
      else if (hasTime) schedEl.textContent = 'Missing return date';
      else schedEl.textContent = 'Not set (Indefinite)';
    }

    if (autoEl) {
      autoEl.classList.remove('is-active', 'is-unsaved');
      if (!cur.enabled) {
        if (savedMaint.lastReopenedMode === 'automatic') {
          autoEl.textContent = 'Auto-reopened';
          autoEl.classList.add('is-active');
        } else if (cur.autoDisableAtReturn) {
          autoEl.textContent = 'Armed on enable';
        } else {
          autoEl.textContent = 'Off (Manual)';
        }
      } else if (!cur.autoDisableAtReturn) {
        autoEl.textContent = 'Off (Manual)';
      } else if (!hasDate || !hasTime || targetMs === null) {
        autoEl.textContent = 'Needs date & time';
        autoEl.classList.add('is-unsaved');
      } else if (isPastTarget) {
        autoEl.textContent = 'Due (Reopening)';
        autoEl.classList.add('is-unsaved');
      } else {
        autoEl.textContent = 'Scheduled';
        autoEl.classList.add('is-active');
      }
    }

    if (visEl) {
      if (!cur.showReturnEstimate) {
        visEl.textContent = hasDate ? 'Hidden (Schedule saved)' : 'Hidden';
      } else if (hasDate) {
        visEl.textContent = 'Shown to visitors';
      } else {
        visEl.textContent = 'Shown (No date set yet)';
      }
      visEl.classList.toggle('is-active', Boolean(cur.showReturnEstimate && hasDate));
    }

    if (readoutEl) {
      readoutEl.classList.remove('is-warn');
      if (!cur.enabled && savedMaint.lastReopenedAt && !hasDate && !hasTime) {
        const reopenedAtStr = new Date(savedMaint.lastReopenedAt).toLocaleString();
        const modeText = savedMaint.lastReopenedMode === 'automatic'
          ? `automatically reopened by ${savedMaint.lastReopenedBy || 'System Scheduler'}`
          : `manually disabled by ${savedMaint.lastReopenedBy || 'Admin'}`;
        readoutEl.textContent = `Maintenance Mode is currently inactive (last ${modeText} on ${reopenedAtStr}).`;
      } else if (!hasDate && !hasTime) {
        readoutEl.textContent = cur.autoDisableAtReturn
          ? 'No return date/time set — add an expected return date and time for automatic reopening, otherwise maintenance runs indefinitely.'
          : 'No return date/time set — maintenance will run indefinitely until manually disabled.';
      } else if (hasTime && !hasDate) {
        readoutEl.textContent = 'Please select an Expected Return Date along with the return time before saving.';
        readoutEl.classList.add('is-warn');
      } else if (hasDate && !hasTime) {
        readoutEl.textContent = cur.autoDisableAtReturn
          ? `Date-only configured (${cur.returnDate} ${cur.returnTimezone}). Add an Expected Return Time so the server knows the exact instant to automatically reopen the site.`
          : `Date-only estimate: ${cur.returnDate} (${cur.returnTimezone}). Add a time to compute an exact Retry-After & countdown.`;
        if (cur.autoDisableAtReturn) readoutEl.classList.add('is-warn');
      } else if (targetMs === null) {
        readoutEl.textContent = 'Invalid date, time, or timezone combination.';
        readoutEl.classList.add('is-warn');
      } else {
        const fmt = new Intl.DateTimeFormat('en-US', {
          timeZone: cur.returnTimezone,
          weekday: 'short',
          month: 'short',
          day: 'numeric',
          year: 'numeric',
          hour: 'numeric',
          minute: '2-digit',
          timeZoneName: 'short'
        }).format(new Date(targetMs));
        const visLabel = cur.showReturnEstimate ? 'Publicly displayed' : 'Hidden from visitors';

        if (!cur.enabled) {
          const pastSuffix = isPastTarget ? ' (in the past — update before enabling with auto-reopen)' : '';
          readoutEl.textContent = `Maintenance Mode is inactive. Saved schedule (${visLabel}): ${fmt}${pastSuffix}.`;
          if (isPastTarget && cur.autoDisableAtReturn) readoutEl.classList.add('is-warn');
        } else if (cur.autoDisableAtReturn) {
          if (isPastTarget) {
            readoutEl.textContent = `Scheduled time ${fmt} has already passed — saving with Automatic Reopening enabled will reopen the live site immediately.`;
            readoutEl.classList.add('is-warn');
          } else {
            readoutEl.textContent = `Automatic reopening scheduled for ${fmt} (${visLabel}).`;
          }
        } else if (isPastTarget) {
          readoutEl.textContent = `${fmt} is in the past — Automatic Reopening is OFF, so Maintenance Mode stays active until you turn it off manually.`;
          readoutEl.classList.add('is-warn');
        } else {
          readoutEl.textContent = `${visLabel}: ${fmt} (Informational only — Automatic Reopening is OFF; turn it on to reopen automatically at this time).`;
        }
      }
    }
  }

  function populateAccentOptions(themes, selectedSlug) {
    const sel = document.getElementById('setAccentColor');
    if (!sel) return;
    const rawList = Array.isArray(themes) ? themes : [];
    const activeList = rawList.filter((t) => t && (t.isActive !== false || t.isDefault));
    const list = activeList.length
      ? activeList
      : rawList.length
        ? rawList
        : [
            { slug: 'orange', name: 'Orange' },
            { slug: 'blue', name: 'Blue' },
            { slug: 'purple', name: 'Purple' },
            { slug: 'emerald', name: 'Emerald' },
            { slug: 'rose', name: 'Rose' },
            { slug: 'cyan', name: 'Cyan' }
          ];
    const cleanSelected = selectedSlug === 'green' ? 'emerald' : String(selectedSlug || '').trim().toLowerCase();
    const hasTarget = Boolean(cleanSelected && list.some((t) => t.slug === cleanSelected));
    const defaultEntry = list.find((t) => t.isDefault) || list[0];
    const target = hasTarget ? cleanSelected : (defaultEntry ? defaultEntry.slug : '');
    sel.innerHTML = list
      .map((t) => `<option value="${esc(t.slug)}">${esc(t.name || t.slug)}${t.isDefault ? ' (Default)' : ''}</option>`)
      .join('');
    if (target) sel.value = target;
  }

  function populateEmailAccentOptions(themes, selectedSlug) {
    const sel = document.getElementById('setEmailAccent');
    if (!sel) return;
    const rawList = Array.isArray(themes) ? themes : [];
    const activeList = rawList.filter((t) => t && (t.isActive !== false || t.isDefault));
    const base = activeList.length
      ? activeList
      : rawList.length
        ? rawList
        : [
            { slug: 'orange', name: 'Orange' },
            { slug: 'blue', name: 'Blue' },
            { slug: 'purple', name: 'Purple' },
            { slug: 'emerald', name: 'Emerald' },
            { slug: 'rose', name: 'Rose' },
            { slug: 'cyan', name: 'Cyan' }
          ];
    const cleanSelected = selectedSlug === 'green' ? 'emerald' : String(selectedSlug || '').trim().toLowerCase();
    const options = [{ slug: 'inherit', name: 'Inherit Site Default Accent' }, ...base];
    const target = options.some((o) => o.slug === cleanSelected) ? cleanSelected : 'inherit';
    sel.innerHTML = options.map((t) => `<option value="${esc(t.slug)}">${esc(t.name || t.slug)}</option>`).join('');
    sel.value = target;
  }

  const EMAIL_ONLY_LOGO_ASSETS = new Set([
    'logo-mono-dark.png',
    'logo-mono-light.png',
    'symbol-mono-dark.png',
    'symbol-mono-light.png'
  ]);

  function resolveEffectiveEmailAsset(polarityVal, showWordmarkVal) {
    const rawPol = String(polarityVal || 'dark').toLowerCase();
    const effectivePol = rawPol === 'auto'
      ? (String(document.getElementById('setDefaultTheme')?.value || 'dark').toLowerCase() === 'light' ? 'light' : 'dark')
      : (rawPol === 'light' ? 'light' : 'dark');
    const prefix = showWordmarkVal !== false ? 'logo-mono-' : 'symbol-mono-';
    return `${prefix}${effectivePol}.png`;
  }

  function syncEmailLogoAssetPreviewUI() {
    const sel = document.getElementById('setEmailLogoAsset');
    const polarity = document.getElementById('setEmailPolarity')?.value || 'dark';
    const showLogo = document.getElementById('setEmailShowLogo')?.checked !== false;
    const showWordmark = document.getElementById('setEmailShowWordmark')?.checked !== false;
    const computedAsset = resolveEffectiveEmailAsset(polarity, showWordmark);
    if (sel && EMAIL_ONLY_LOGO_ASSETS.has(computedAsset)) {
      sel.value = computedAsset;
    }
    const card = document.getElementById('emailLogoAssetPreviewCard');
    const img = document.getElementById('emailLogoAssetPreviewImg');
    const fnameEl = document.getElementById('emailLogoAssetFilename');
    const noteEl = document.getElementById('emailLogoAssetRuleNote');
    const isLight = computedAsset.endsWith('-light.png');
    if (card) {
      card.classList.toggle('is-light', isLight);
      card.classList.toggle('is-dark', !isLight);
      card.classList.toggle('is-hidden-logo', !showLogo);
    }
    if (img) {
      const targetSrc = `/api/v1/public/brand-assets/${computedAsset}`;
      if (!img.getAttribute('src') || img.getAttribute('src') !== targetSrc) {
        img.src = targetSrc;
      }
      img.alt = showLogo ? 'GEEOOH transparent email logo' : 'GEEOOH footer symbol (header logo hidden)';
    }
    if (fnameEl) fnameEl.textContent = computedAsset;
    if (noteEl) {
      const surfaceLabel = isLight ? 'light editorial surface (#FFFFFF)' : 'dark brand surface (#121622)';
      const inkLabel = isLight ? 'Black transparent PNG' : 'White transparent PNG';
      const roleLabel = computedAsset.startsWith('symbol-mono-') ? 'standalone symbol' : 'full logo';
      noteEl.textContent = showLogo
        ? `${inkLabel} (${roleLabel}) paired with ${surfaceLabel}`
        : `Header logo disabled — ${inkLabel} symbol used in footer on ${surfaceLabel}`;
    }
    return computedAsset;
  }

  function applyEmailLogoAssetSelection(assetName) {
    if (!EMAIL_ONLY_LOGO_ASSETS.has(assetName)) return;
    const targetPol = assetName.endsWith('-light.png') ? 'light' : 'dark';
    const targetWordmark = !assetName.startsWith('symbol-mono-');
    setVal('setEmailPolarity', targetPol);
    setCheck('setEmailShowWordmark', targetWordmark);
    syncEmailLogoAssetPreviewUI();
  }

  function getEmailBrandingFormPayload() {
    const rawPolarity = String(document.getElementById('setEmailPolarity')?.value || 'dark').toLowerCase();
    const polarity = rawPolarity === 'light' || rawPolarity === 'auto' ? rawPolarity : 'dark';
    const showLogo = document.getElementById('setEmailShowLogo')?.checked !== false;
    const showWordmark = document.getElementById('setEmailShowWordmark')?.checked !== false;
    const logoAsset = resolveEffectiveEmailAsset(polarity, showWordmark);
    const tagline = document.getElementById('setEmailTagline')?.value.trim() || '';
    return {
      showLogo,
      showWordmark,
      polarity,
      themePolarity: polarity,
      logoAsset,
      accentColor: document.getElementById('setEmailAccent')?.value || 'inherit',
      senderName: document.getElementById('setEmailSenderName')?.value.trim() || 'GEEOOH · Ganiyu Usman',
      tagline,
      headerTagline: tagline,
      supportEmail: document.getElementById('setEmailSupportEmail')?.value.trim() || '',
      supportNote: document.getElementById('setEmailSupportNote')?.value.trim() || '',
      footerText: document.getElementById('setEmailFooterText')?.value.trim() || ''
    };
  }

  let emailPreviewTimer = null;
  let emailPreviewSeq = 0;
  function updateEmailPreviewAssetNotice(statusText, isWarning) {
    const banner = document.getElementById('emailTestResultBanner');
    if (!banner) return;
    if (!isWarning && banner.dataset.kind !== 'asset-check') return;
    if (!isWarning) {
      banner.className = 'admin-banner-alert is-hidden';
      banner.innerHTML = '';
      delete banner.dataset.kind;
      return;
    }
    banner.dataset.kind = 'asset-check';
    banner.className = 'admin-banner-alert is-warning';
    banner.innerHTML = `<div class="banner-content"><strong>Brand Asset Preview Notice:</strong> ${esc(statusText)}</div>`;
  }

  function probeSinglePreviewImage(url) {
    return new Promise((resolve) => {
      const img = new Image();
      img.onload = () => resolve({ ok: img.naturalWidth > 0, url });
      img.onerror = () => resolve({ ok: false, url });
      img.src = url;
    });
  }

  async function verifyPreviewEmailAssets(meta, showLogo, seq) {
    const urls = [];
    if (showLogo !== false) {
      const logoUrl = meta?.proxyLogoUrl || meta?.resolvedImgSrc || '';
      if (/^https?:\/\//i.test(logoUrl)) urls.push({ label: 'Brand logo', url: logoUrl });
    }
    const badgeUrl = meta?.proxyBadgeUrl || '';
    if (/^https?:\/\//i.test(badgeUrl)) urls.push({ label: 'Scenario badge', url: badgeUrl });
    if (!urls.length) {
      updateEmailPreviewAssetNotice('', false);
      return;
    }
    const results = await Promise.all(urls.map((item) => probeSinglePreviewImage(item.url).then((r) => ({ ...r, label: item.label }))));
    if (seq !== emailPreviewSeq) return;
    const failed = results.find((r) => !r.ok);
    if (failed) {
      updateEmailPreviewAssetNotice(`${failed.label} failed to load from ${failed.url}.`, true);
    } else {
      updateEmailPreviewAssetNotice('', false);
    }
  }

  async function renderEmailBrandingPreview() {
    const frame = document.getElementById('emailBrandingPreviewFrame');
    if (!frame) return;
    const seq = ++emailPreviewSeq;
    syncEmailLogoAssetPreviewUI();
    const scenario = document.getElementById('emailPreviewScenario')?.value || 'reset';
    const brandingOverride = getEmailBrandingFormPayload();
    try {
      const res = await window.api.previewEmailBranding({
        scenario,
        brandingOverride
      });
      if (seq !== emailPreviewSeq) return;
      if (res?.success && res.html) {
        frame.srcdoc = res.html;
        verifyPreviewEmailAssets(res.meta || {}, brandingOverride.showLogo, seq);
      }
    } catch (err) {
      if (seq !== emailPreviewSeq) return;
      window.Admin?.showToast?.(err?.message || 'Unable to render email preview', 'error');
    }
  }

  function scheduleEmailBrandingPreview() {
    clearTimeout(emailPreviewTimer);
    emailPreviewTimer = setTimeout(() => {
      renderEmailBrandingPreview();
    }, 220);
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
      loadedThemes = themes;
      const resolvedDefaultAccent = themesRes?.defaultAccent || s.accentColor || '';
      const resolvedDefaultMode = themesRes?.defaultThemeMode || s.defaultTheme || 'dark';
      if (typeof window.applyCustomThemeRegistry === 'function' && themes.length) {
        window.applyCustomThemeRegistry(themes, resolvedDefaultAccent, resolvedDefaultMode);
      }
      if (window.GeeoohBrandExport) {
        window.GeeoohBrandExport.updateContext({ role: currentRole, themes: loadedThemes });
      }

      setVal('setSiteName', s.siteName);
      setVal('setSiteTagline', s.siteTagline);
      setVal('setLogoUrl', s.logoUrl);
      setVal('setFaviconUrl', s.faviconUrl);
      setVal('setSiteDescription', s.siteDescription);
      setVal('setFooterTagline', s.footerSection?.tagline);
      setVal('setFooterCopyright', s.footerSection?.copyrightText);
      populateAccentOptions(themes, resolvedDefaultAccent);
      setVal('setDefaultTheme', resolvedDefaultMode);

      setVal('setSeoTitle', s.seo?.metaTitle);
      setVal('setSeoBase', s.seo?.canonicalBase);
      setVal('setSeoDesc', s.seo?.metaDescription);
      setVal('setSeoKeywords', Array.isArray(s.seo?.keywords) ? s.seo.keywords.join(', ') : s.seo?.keywords || '');

      setVal('setRingTitle', s.discoveryRing?.title);
      setVal('setRingHint', s.discoveryRing?.hintText);
      setCheck('setRingEnabled', s.discoveryRing?.enabled !== false);

      const m = s.maintenance || {};
      setCheck('setMaintenanceEnabled', Boolean(m.enabled));
      setVal('setMaintenanceStatusLabel', m.statusLabel ?? 'Scheduled Maintenance');
      setVal('setMaintenanceHeading', m.heading ?? "We'll be right back online.");
      setVal('setMaintenanceMsg', m.message ?? '');
      setVal('setMaintenanceSupporting', m.supportingText ?? '');
      setVal('setMaintenanceNote', m.smallNote ?? '');
      setCheck('setMaintenanceShowReturn', Boolean(m.showReturnEstimate));
      setCheck('setMaintenanceShowCountdown', Boolean(m.showCountdown));
      setCheck('setMaintenanceAutoDisable', Boolean(m.autoDisableAtReturn));
      setVal('setMaintenanceReturnDate', m.returnDate ?? '');
      setVal('setMaintenanceReturnTime', m.returnTime ?? '');
      populateTimezoneOptions(m.returnTimezone || 'UTC');
      setVal('setMaintenanceContactEmail', m.contactEmail ?? '');
      setVal('setMaintenanceContactLink', m.contactLink ?? '');
      setVal('setMaintenanceContactLinkLabel', m.contactLinkLabel ?? '');
      setVal('setMaintenanceIllustration', m.illustrationUrl ?? '');
      setVal('setMaintenanceIllustrationAlt', m.illustrationAlt ?? '');
      setVal('setMaintenanceTeamLabel', m.teamSignInLabel ?? 'Team Sign In');
      updateMaintenanceSummary();

      setVal('setHeroBadge', s.heroSection?.badge);
      setVal('setHeroTitle', s.heroSection?.title);
      setVal('setHeroSubtitle', s.heroSection?.subtitle);
      setVal('setHeroCta1', s.heroSection?.primaryCtaLabel);
      setVal('setHeroCta2', s.heroSection?.secondaryCtaLabel);
      setVal('setHeroImage', s.heroSection?.profileImage);
      setVal('setHeroDesc', s.heroSection?.description);

      setVal('setAboutHeading', s.aboutSection?.heading);
      setVal('setAboutSubheading', s.aboutSection?.subheading);
      setVal('setAboutBio', s.aboutSection?.bio);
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

      const eb = s.emailBranding || {};
      const rawPol = String(eb.themePolarity || eb.polarity || 'dark').toLowerCase();
      const resolvedPolarity = rawPol === 'light' || rawPol === 'auto' ? rawPol : 'dark';
      setCheck('setEmailShowLogo', eb.showLogo !== false);
      setCheck('setEmailShowWordmark', eb.showWordmark !== false);
      setVal('setEmailPolarity', resolvedPolarity);
      populateEmailAccentOptions(themes, eb.accentColor || 'inherit');
      setVal('setEmailSenderName', eb.senderName ?? 'GEEOOH · Ganiyu Usman');
      setVal('setEmailTagline', eb.headerTagline ?? eb.tagline ?? 'Fullstack Software Engineering & Real-Time Systems');
      setVal('setEmailSupportEmail', eb.supportEmail ?? s.contactInfo?.email ?? '');
      setVal('setEmailSupportNote', eb.supportNote ?? 'Need help or want to reply directly? Reach out anytime.');
      setVal('setEmailFooterText', eb.footerText ?? 'Built by Ganiyu Usman (GEEOOH) · Lagos, Nigeria');
      syncEmailLogoAssetPreviewUI();
      renderEmailBrandingPreview();

      const sharedCommsOn = Boolean(s.teamCommunication?.sharedTeamCommunicationEnabled);
      syncTeamCommsVisibilityUI(sharedCommsOn);
      syncAllImageFieldPreviews();
      setSettingsDirty(false);
    } catch (err) {
      window.Admin.showToast(err.message || 'Unable to load settings', 'error');
    }
  }

  function syncTeamCommsVisibilityUI(enabled) {
    const chk = document.getElementById('setSharedTeamCommsEnabled');
    const badge = document.getElementById('teamCommsVisibilityBadge');
    const saveBtn = document.getElementById('saveTeamCommsVisibilityBtn');
    const hintEl = document.getElementById('teamCommsOwnerOnlyHint');
    const isOwner = Boolean(canManageTemporaryAccounts || window.Admin?.currentUser?.isOwner);
    const val = Boolean(enabled);
    if (chk) {
      chk.checked = val;
      chk.disabled = !isOwner;
    }
    if (badge) {
      badge.textContent = val ? 'Shared Spaces Enabled' : 'Private DMs & Groups Only';
      badge.className = val ? 'admin-badge-ok' : 'admin-badge-neutral';
    }
    if (saveBtn) {
      saveBtn.disabled = !isOwner;
      saveBtn.classList.toggle('is-hidden', !isOwner);
    }
    if (hintEl) {
      hintEl.classList.toggle('is-hidden', isOwner);
    }
  }

  async function saveSettings() {
    const keywordsRaw = document.getElementById('setSeoKeywords')?.value || '';
    const payload = {
      siteName: document.getElementById('setSiteName')?.value.trim(),
      siteTagline: document.getElementById('setSiteTagline')?.value.trim(),
      logoUrl: document.getElementById('setLogoUrl')?.value.trim(),
      faviconUrl: document.getElementById('setFaviconUrl')?.value.trim(),
      siteDescription: document.getElementById('setSiteDescription')?.value.trim(),
      accentColor: document.getElementById('setAccentColor')?.value ||
        loadedSettings?.accentColor ||
        (loadedThemes.find((t) => t.isDefault) || loadedThemes.find((t) => t.isActive !== false))?.slug ||
        '',
      defaultTheme: document.getElementById('setDefaultTheme')?.value || 'dark',
      footerSection: {
        tagline: document.getElementById('setFooterTagline')?.value.trim(),
        copyrightText: document.getElementById('setFooterCopyright')?.value.trim()
      },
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
        subheading: document.getElementById('setAboutSubheading')?.value.trim(),
        bio: document.getElementById('setAboutBio')?.value.trim(),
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
      ...((canManageTemporaryAccounts || window.Admin?.currentUser?.isOwner)
        ? {
            teamCommunication: {
              sharedTeamCommunicationEnabled: Boolean(document.getElementById('setSharedTeamCommsEnabled')?.checked)
            }
          }
        : {}),
      emailBranding: getEmailBrandingFormPayload(),
      maintenance: getMaintenanceFormPayload(),
      expectedUpdatedAt: loadedSettings?.updatedAt || undefined
    };

    if (!payload.siteName) {
      if (typeof activateSettingsTab === 'function') activateSettingsTab('general', true);
      window.Admin.showToast('Site Name cannot be empty.', 'error');
      document.getElementById('setSiteName')?.focus();
      return;
    }
    if (
      !validateClientUrl(payload.logoUrl, 'Logo URL', 'setLogoUrl', 'general', { allowRelative: true }) ||
      !validateClientUrl(payload.faviconUrl, 'Favicon URL', 'setFaviconUrl', 'general', { allowRelative: true }) ||
      !validateClientUrl(payload.seo?.canonicalBase, 'Canonical Base URL', 'setSeoBase', 'general') ||
      !validateClientEmail(payload.maintenance?.contactEmail, 'Maintenance Contact Email', 'setMaintenanceContactEmail', 'general') ||
      !validateClientUrl(payload.maintenance?.contactLink, 'Maintenance Contact Link', 'setMaintenanceContactLink', 'general', { allowRelative: true, allowHash: true }) ||
      !validateClientUrl(payload.maintenance?.illustrationUrl, 'Maintenance Illustration URL', 'setMaintenanceIllustration', 'general', { allowRelative: true }) ||
      !validateClientUrl(payload.heroSection?.profileImage, 'Hero Profile Image URL', 'setHeroImage', 'hero', { allowRelative: true }) ||
      !validateClientEmail(payload.contactInfo?.email, 'Contact Email', 'setContactEmail', 'contact') ||
      !validateClientUrl(payload.socialLinks?.github, 'GitHub URL', 'setSocialGithub', 'contact', { allowHash: true }) ||
      !validateClientUrl(payload.socialLinks?.linkedin, 'LinkedIn URL', 'setSocialLinkedin', 'contact', { allowHash: true }) ||
      !validateClientUrl(payload.socialLinks?.twitter, 'Twitter / X URL', 'setSocialTwitter', 'contact', { allowHash: true }) ||
      !validateClientEmail(payload.emailBranding?.supportEmail, 'Email Branding Support Email', 'setEmailSupportEmail', 'email')
    ) {
      return;
    }

    if (payload.maintenance.returnTime && !payload.maintenance.returnDate) {
      if (typeof activateSettingsTab === 'function') activateSettingsTab('general', true);
      window.Admin.showToast('Please enter an Expected Return Date along with the return time, or clear the return time.', 'error');
      document.getElementById('setMaintenanceReturnDate')?.focus();
      return;
    }

    const applySavedResponse = async (res) => {
      if (res?.settings) {
        loadedSettings = res.settings;
        const m = res.settings.maintenance || {};
        setCheck('setMaintenanceEnabled', Boolean(m.enabled));
        setCheck('setMaintenanceAutoDisable', Boolean(m.autoDisableAtReturn));
        setVal('setMaintenanceReturnDate', m.returnDate ?? '');
        setVal('setMaintenanceReturnTime', m.returnTime ?? '');
        setCheck('setMaintenanceShowReturn', Boolean(m.showReturnEstimate));
        setCheck('setMaintenanceShowCountdown', Boolean(m.showCountdown));
        populateTimezoneOptions(m.returnTimezone || 'UTC');
        updateMaintenanceSummary();
      }
      setSettingsDirty(false);
      syncAllImageFieldPreviews();
      if (res.autoReopenedImmediately && res.maintenanceNotice) {
        window.Admin.showToast(res.maintenanceNotice, 'info');
      } else {
        window.Admin.showToast('Site settings saved & published!', 'success');
      }
      if (payload.accentColor) {
        localStorage.setItem('portfolio_server_accent', payload.accentColor);
        localStorage.removeItem('portfolio_accent_user_set');
        if (typeof window.setAccent === 'function') window.setAccent(payload.accentColor, false);
      }
      if (payload.defaultTheme && typeof window.setTheme === 'function') {
        localStorage.setItem('portfolio_server_theme', payload.defaultTheme);
        localStorage.removeItem('portfolio_theme_user_set');
        window.setTheme(payload.defaultTheme, false);
      }
      await loadAuditLog();
      renderEmailBrandingPreview();
    };

    const saveBtn = document.getElementById('saveAllSettingsBtn');
    window.Admin.setButtonBusy(saveBtn, true, 'Saving...');
    try {
      const res = await window.api.updateSettings(payload);
      if (res?.success) {
        await applySavedResponse(res);
      } else {
        window.Admin.showToast(res?.message || 'Failed to save settings', 'error');
      }
    } catch (err) {
      if (err?.status === 409 || err?.data?.code === 'SETTINGS_CONFLICT') {
        const overwrite = await window.Admin.confirm({
          title: 'Settings Changed Elsewhere',
          message: 'Settings were updated in another tab or session after this page loaded. Click "Overwrite with Mine" to force-save your edits, or Cancel to reload the latest saved settings.',
          confirmLabel: 'Overwrite with Mine',
          dangerous: true
        });
        if (overwrite) {
          try {
            const forcedRes = await window.api.updateSettings({ ...payload, forceOverwrite: true });
            if (forcedRes?.success) {
              await applySavedResponse(forcedRes);
              return;
            }
          } catch (retryErr) {
            window.Admin.showToast(retryErr?.message || 'Failed to overwrite settings', 'error');
            return;
          }
        } else {
          await loadSettings();
          window.Admin.showToast('Loaded the latest saved settings.', 'info');
          return;
        }
      }
      window.Admin.showToast(err.message || 'Failed to save settings', 'error');
    } finally {
      window.Admin.setButtonBusy(saveBtn, false);
    }
  }

  async function resetSettingsSection(section, triggerBtn) {
    const labels = {
      all: 'all site settings (brand copy, theme defaults, Hero/About copy, contact details, email branding & ring)',
      general: 'Site Identity, SEO, Appearance & Discovery Ring settings',
      hero: 'Hero & About copy and profile image settings',
      contact: 'Newsletter & Contact info settings',
      email: 'Email Branding appearance & sender defaults',
      teamCommunication: 'Team Communication visibility defaults',
      maintenance: 'Maintenance Mode settings'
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
          localStorage.setItem('portfolio_server_theme', s.defaultTheme);
          localStorage.removeItem('portfolio_theme_user_set');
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
      const delResumeBtn = document.getElementById('deleteResumeBtn');
      if (statusEl) {
        if (res?.resumeAvailable) {
          const resumeSize = res.resumeAsset?.size ?? res.resumeAsset?.sizeBytes ?? 0;
          const kb = resumeSize ? ` (${Math.round(resumeSize / 1024)} KB)` : '';
          statusEl.innerHTML = `<span class="admin-badge-ok">Uploaded PDF Ready</span> Active uploaded résumé served at <code>/api/v1/public/resume</code>${esc(kb)}`;
          dlLink?.classList.remove('is-hidden');
          delResumeBtn?.classList.remove('is-hidden');
        } else {
          statusEl.innerHTML = `<span class="admin-badge-warn">Not Uploaded</span> Upload your PDF résumé to enable the public download link.`;
          dlLink?.classList.add('is-hidden');
          delResumeBtn?.classList.add('is-hidden');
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
          const refs = Array.isArray(a.references) ? a.references : [];
          const inUseBadge = a.inUse
            ? `<span class="admin-badge-warn" title="${esc(refs.join(' · '))}">In Use (${refs.length})</span>`
            : '';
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
              <strong class="media-card-title" title="${esc(a.originalName || a.filename)}">${esc(a.originalName || a.filename)}</strong>
              <span class="media-card-sub">${esc(a.category || 'media')} · ${Math.max(1, Math.round(sizeBytes / 1024))} KB ${inUseBadge}</span>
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
            if (err.status === 409 || err.data?.code === 'MEDIA_IN_USE') {
              const refs = Array.isArray(err.data?.references) ? err.data.references.join(', ') : 'active CMS items';
              const forceOk = await window.Admin.confirm({
                title: 'Media Currently Referenced',
                message: `This file is still referenced by ${refs}. Delete anyway?`,
                confirmLabel: 'Force Delete',
                dangerous: true
              });
              if (forceOk) {
                try {
                  await window.api.deleteAdminMedia(id, true);
                  window.Admin.showToast('Media force-deleted', 'success');
                  await Promise.all([loadMedia(), loadAuditLog()]);
                } catch (err2) {
                  window.Admin.showToast(err2.message || 'Force delete failed', 'error');
                }
              }
            } else {
              window.Admin.showToast(err.message || 'Delete failed', 'error');
            }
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

  function renderInviteStatusBadge(u) {
    const status = String(u?.inviteStatus || 'none').toLowerCase();
    const sentStr = u?.inviteMeta?.sentAt ? `Sent ${new Date(u.inviteMeta.sentAt).toLocaleString()}` : '';
    const expStr = u?.inviteMeta?.expiresAt ? ` · Expires ${new Date(u.inviteMeta.expiresAt).toLocaleString()}` : '';
    const titleAttr = sentStr ? ` title="${esc(sentStr + expStr)}"` : '';
    if (status === 'pending') return `<span class="admin-badge-warn"${titleAttr}>Pending Invite</span>`;
    if (status === 'accepted') return `<span class="admin-badge-ok"${titleAttr}>Accepted</span>`;
    if (status === 'revoked') return `<span class="admin-badge-danger"${titleAttr}>Revoked</span>`;
    if (status === 'expired') return `<span class="admin-badge-warn"${titleAttr}>Expired</span>`;
    if (status === 'failed') return `<span class="admin-badge-danger"${titleAttr}>Send Failed</span>`;
    return '<span class="table-subtitle">—</span>';
  }

  function formatUtcTimestamp(iso) {
    if (!iso) return '—';
    const d = new Date(iso);
    if (!Number.isFinite(d.getTime())) return '—';
    return d.toISOString().replace('T', ' ').slice(0, 16) + ' UTC';
  }

  function toUtcDatetimeLocalValue(ms) {
    const d = new Date(ms);
    if (!Number.isFinite(d.getTime())) return '';
    return d.toISOString().slice(0, 16);
  }

  function parseUtcDatetimeLocalInput(val) {
    const raw = String(val || '').trim();
    if (!raw) return null;
    const normalized = raw.length === 16 ? `${raw}:00.000Z` : (raw.endsWith('Z') ? raw : `${raw}Z`);
    const ms = Date.parse(normalized);
    if (!Number.isFinite(ms)) return null;
    return new Date(ms).toISOString();
  }

  function formatRemainingDuration(ms) {
    if (!Number.isFinite(ms) || ms <= 0) return 'Expired';
    const totalSec = Math.floor(ms / 1000);
    const days = Math.floor(totalSec / 86400);
    const hours = Math.floor((totalSec % 86400) / 3600);
    const mins = Math.floor((totalSec % 3600) / 60);
    const secs = totalSec % 60;
    if (days > 0) return `${days}d ${String(hours).padStart(2, '0')}h ${String(mins).padStart(2, '0')}m`;
    if (hours > 0) return `${hours}h ${String(mins).padStart(2, '0')}m ${String(secs).padStart(2, '0')}s`;
    return `${mins}m ${String(secs).padStart(2, '0')}s`;
  }

  function updateTeamCountdowns() {
    document.querySelectorAll('.js-temp-countdown[data-expires-at]').forEach((el) => {
      const iso = el.getAttribute('data-expires-at');
      const ms = iso ? Date.parse(iso) : NaN;
      if (!Number.isFinite(ms)) return;
      const diff = ms - Date.now();
      el.textContent = diff > 0 ? `${formatRemainingDuration(diff)} left` : 'Expired';
    });
  }

  function renderAccessStatusBadge(u) {
    let status = String(u?.accessStatus || (u?.active === false ? 'inactive' : 'active')).toLowerCase();
    const expMs = u?.expiresAt ? Date.parse(u.expiresAt) : NaN;
    if (u?.isTemporary && status !== 'revoked' && Number.isFinite(expMs) && expMs <= Date.now()) {
      status = 'expired';
    }

    let badgeHtml = '<span class="admin-badge-ok">Active</span>';
    if (status === 'expiring_soon') badgeHtml = '<span class="admin-badge-warn">Expiring Soon</span>';
    else if (status === 'expired') badgeHtml = '<span class="admin-badge-danger">Expired</span>';
    else if (status === 'revoked') badgeHtml = '<span class="admin-badge-danger">Revoked</span>';
    else if (status === 'inactive') badgeHtml = '<span class="admin-badge-warn">Disabled</span>';

    if (!u?.isTemporary) return badgeHtml;

    const metaParts = [];
    if (u.expiresAt) {
      metaParts.push(`<span>${esc(formatUtcTimestamp(u.expiresAt))}</span>`);
    }
    if (status === 'active' || status === 'expiring_soon') {
      const remText = Number.isFinite(expMs) ? `${formatRemainingDuration(expMs - Date.now())} left` : '';
      if (remText) {
        metaParts.push(`<span class="team-countdown-live js-temp-countdown" data-expires-at="${esc(u.expiresAt)}">${esc(remText)}</span>`);
      }
    } else if (status === 'revoked' && u.revokeReason) {
      metaParts.push(`<span>Reason: ${esc(u.revokeReason)}</span>`);
    }

    return `${badgeHtml}${metaParts.length ? `<div class="team-expiry-meta">${metaParts.join(' · ')}</div>` : ''}`;
  }

  function renderDeletedUsersHistory() {
    const section = document.getElementById('deletedUsersHistorySection');
    const body = document.getElementById('deletedUsersHistoryBody');
    if (!section || !body) return;
    section.classList.toggle('is-hidden', !canManageTemporaryAccounts);
    if (!canManageTemporaryAccounts) return;
    if (!deletedUsersHistory.length) {
      body.innerHTML = '<tr><td colspan="7" class="activity-empty">No deleted accounts recorded yet.</td></tr>';
      return;
    }
    body.innerHTML = deletedUsersHistory
      .map((entry) => {
        const typeLabel = entry.isTemporary || entry.accountType === 'temporary' ? 'Temporary' : 'Permanent';
        return `
      <tr>
        <td>
          <div class="table-title">${esc(entry.name || 'Team Member')}</div>
          <div class="table-subtitle">${esc(entry.email || '')}</div>
        </td>
        <td>
          <span class="admin-badge-danger">Deleted</span>
          <div class="team-expiry-meta">${esc(typeLabel)}</div>
        </td>
        <td><span class="admin-role-pill">${esc(entry.role || 'editor')}</span></td>
        <td>${entry.expiresAt ? esc(formatUtcTimestamp(entry.expiresAt)) : '<span class="table-subtitle">N/A</span>'}</td>
        <td><span class="table-subtitle">${esc(entry.createdBy || 'Owner')}</span></td>
        <td><span class="table-subtitle">${esc(entry.deletedBy || 'Owner')}</span></td>
        <td><span class="table-subtitle">${esc(formatUtcTimestamp(entry.deletedAt))}</span></td>
      </tr>
    `;
      })
      .join('');
  }

  async function loadTeam() {
    try {
      const res = await window.api.getAdminUsers();
      teamUsers = res?.success && Array.isArray(res.users) ? res.users : [];
      canManageTemporaryAccounts = Boolean(
        res?.canManageTemporaryAccounts !== undefined
          ? res.canManageTemporaryAccounts
          : window.Admin?.currentUser?.isOwner
      );
      deletedUsersHistory = Array.isArray(res?.deletedHistory) ? res.deletedHistory : [];
      renderDeletedUsersHistory();

      const body = document.getElementById('teamTableBody');
      if (!body) return;
      if (!teamUsers.length) {
        body.innerHTML = '<tr><td colspan="8" class="activity-empty">No team accounts found.</td></tr>';
        return;
      }
      body.innerHTML = teamUsers
        .map((u) => {
          const uid = u._id || u.id || '';
          const isTemp = Boolean(u.isTemporary);
          const twoFaHtml = u.twoFactorEnabled
            ? '<span class="admin-badge-ok">Enabled</span>'
            : '<span class="admin-badge-warn">Off</span>';
          const isPending = String(u.inviteStatus || '').toLowerCase() === 'pending';
          const inviteTitle = isPending ? 'Resend 24h Invitation Email' : 'Send 24h Invitation Email';
          const accessTypeBadge = isTemp
            ? '<span class="admin-badge-warn">Temporary</span>'
            : '<span class="admin-badge-neutral">Permanent</span>';

          let actionsHtml = '';
          if (isTemp && !canManageTemporaryAccounts) {
            actionsHtml = '<span class="table-subtitle" title="Only the Portfolio Owner can manage temporary accounts">Owner Only</span>';
          } else if (currentRole === 'admin') {
            actionsHtml = `
              ${isTemp && canManageTemporaryAccounts
                ? `<button type="button" class="js-extend-user" data-id="${esc(uid)}" title="Extend Temporary Access"><span class="material-symbols-outlined">more_time</span></button>
                   ${String(u.accessStatus || '') !== 'revoked' ? `<button type="button" class="danger js-revoke-temp-user" data-id="${esc(uid)}" title="Revoke Temporary Access Immediately"><span class="material-symbols-outlined">block</span></button>` : ''}`
                : ''}
              ${u.twoFactorEnabled && canManageTemporaryAccounts
                ? `<button type="button" class="danger js-reset-user-2fa" data-id="${esc(uid)}" title="Reset 2FA (Clears corrupted/lost Authenticator so member can re-enroll)"><span class="material-symbols-outlined">lock_reset</span></button>`
                : ''}
              <button type="button" class="js-invite-user" data-id="${esc(uid)}" title="${inviteTitle}"><span class="material-symbols-outlined">mail</span></button>
              ${isPending ? `<button type="button" class="danger js-revoke-invite" data-id="${esc(uid)}" title="Revoke Pending Invitation"><span class="material-symbols-outlined">cancel_schedule_send</span></button>` : ''}
              <button type="button" class="js-edit-user" data-id="${esc(uid)}" title="Edit account"><span class="material-symbols-outlined">edit</span></button>
              <button type="button" class="danger js-del-user" data-id="${esc(uid)}" title="Delete account"><span class="material-symbols-outlined">delete</span></button>
            `;
          }

          return `
        <tr>
          <td>
            <div class="table-title">${esc(u.name)}</div>
            <div class="table-subtitle">${esc(u.email)}</div>
          </td>
          <td><span class="admin-role-pill">${esc(u.role)}</span></td>
          <td>${accessTypeBadge}</td>
          <td>${renderInviteStatusBadge(u)}</td>
          <td>${twoFaHtml}</td>
          <td>${renderAccessStatusBadge(u)}</td>
          <td>${u.lastLoginAt ? new Date(u.lastLoginAt).toLocaleDateString() : 'Never'}</td>
          <td class="text-right-col">
            <div class="table-actions table-actions-right">
              ${actionsHtml}
            </div>
          </td>
        </tr>
      `;
        })
        .join('');

      if (teamCountdownTimer) {
        clearInterval(teamCountdownTimer);
        teamCountdownTimer = null;
      }
      if (teamUsers.some((u) => u.isTemporary)) {
        updateTeamCountdowns();
        teamCountdownTimer = setInterval(updateTeamCountdowns, 1000);
      }

      body.querySelectorAll('.js-extend-user').forEach((btn) => {
        btn.addEventListener('click', () => {
          const id = btn.getAttribute('data-id');
          const u = teamUsers.find((x) => (x._id || x.id) === id);
          if (u) openExtendAccessModal(u);
        });
      });

      body.querySelectorAll('.js-revoke-temp-user').forEach((btn) => {
        btn.addEventListener('click', async () => {
          const id = btn.getAttribute('data-id');
          const u = teamUsers.find((x) => (x._id || x.id) === id);
          if (!u) return;
          const ok = await window.Admin.confirm({
            title: 'Revoke Temporary Access Immediately',
            message: `Revoke access for ${u.email} right now? Active admin sessions and live Socket.IO rooms for this user will be disconnected immediately.`,
            confirmLabel: 'Revoke Now',
            dangerous: true
          });
          if (!ok) return;
          window.Admin.setButtonBusy(btn, true);
          try {
            const r = await window.api.revokeAdminUser(id, 'Revoked by Portfolio Owner');
            window.Admin.showToast(r?.message || `Access revoked for ${u.email}`, 'success');
            await Promise.all([loadTeam(), loadAuditLog()]);
          } catch (err) {
            window.Admin.showToast(err?.message || 'Unable to revoke temporary access.', 'error');
          } finally {
            window.Admin.setButtonBusy(btn, false);
          }
        });
      });

      body.querySelectorAll('.js-invite-user').forEach((btn) => {
        btn.addEventListener('click', async () => {
          const id = btn.getAttribute('data-id');
          const u = teamUsers.find((x) => (x._id || x.id) === id);
          if (!u) return;
          const isPending = String(u.inviteStatus || '').toLowerCase() === 'pending';
          const ok = await window.Admin.confirm({
            title: isPending ? 'Resend Team Invitation Email' : 'Send Team Invitation Email',
            message: isPending
              ? `Resend a fresh 24-hour password setup link to ${u.email} (${u.role})? This supersedes the previous pending invitation.`
              : `Send a 24-hour password setup link to ${u.email} (${u.role})?`,
            confirmLabel: isPending ? 'Resend Invite' : 'Send Invite'
          });
          if (!ok) return;
          window.Admin.setButtonBusy(btn, true);
          try {
            const r = await window.api.inviteAdminUser(id);
            window.Admin.showToast(r?.message || `Invitation email sent to ${u.email}`, 'success');
            await Promise.all([loadTeam(), loadAuditLog()]);
          } catch (err) {
            const hint = err?.data?.hint ? ` ${err.data.hint}` : '';
            window.Admin.showToast((err?.message || 'Failed to send invitation email.') + hint, 'error');
            await loadTeam();
          } finally {
            window.Admin.setButtonBusy(btn, false);
          }
        });
      });

      body.querySelectorAll('.js-revoke-invite').forEach((btn) => {
        btn.addEventListener('click', async () => {
          const id = btn.getAttribute('data-id');
          const u = teamUsers.find((x) => (x._id || x.id) === id);
          if (!u) return;
          const ok = await window.Admin.confirm({
            title: 'Revoke Pending Invitation',
            message: `Revoke the active invitation link for ${u.email}? The existing email link will immediately stop working.`,
            confirmLabel: 'Revoke Invite',
            dangerous: true
          });
          if (!ok) return;
          window.Admin.setButtonBusy(btn, true);
          try {
            const r = await window.api.revokeAdminUserInvite(id);
            window.Admin.showToast(r?.message || `Invitation revoked for ${u.email}`, 'success');
            await Promise.all([loadTeam(), loadAuditLog()]);
          } catch (err) {
            window.Admin.showToast(err?.message || 'Unable to revoke invitation.', 'error');
          } finally {
            window.Admin.setButtonBusy(btn, false);
          }
        });
      });

      body.querySelectorAll('.js-edit-user').forEach((btn) => {
        btn.addEventListener('click', () => {
          const id = btn.getAttribute('data-id');
          const u = teamUsers.find((x) => (x._id || x.id) === id);
          if (u) openUserModal(u);
        });
      });

      body.querySelectorAll('.js-reset-user-2fa').forEach((btn) => {
        btn.addEventListener('click', async () => {
          const id = btn.getAttribute('data-id');
          if (!id || !canManageTemporaryAccounts) return;
          const u = teamUsers.find((x) => (x._id || x.id) === id);
          const ok = await window.Admin.confirm({
            title: 'Reset Google Authenticator 2FA',
            message: `Reset 2FA for ${u?.email || 'this account'}? This clears their current Authenticator secret, revokes active trusted browsers/sessions, and lets them re-enroll a fresh QR code at next sign-in.`,
            confirmLabel: 'Reset 2FA',
            dangerous: true
          });
          if (!ok) return;
          window.Admin.setButtonBusy(btn, true);
          try {
            const r = await window.api.resetUserTwoFactor(id);
            if (r?.success) {
              window.Admin.showToast(r.message || `2FA reset for ${u?.email || 'account'}`, 'success');
              await Promise.all([loadTeam(), loadAuditLog(), loadSecurityPanel()]);
            } else {
              window.Admin.showToast(r?.message || 'Unable to reset 2FA', 'error');
            }
          } catch (err) {
            window.Admin.showToast(err?.message || 'Unable to reset 2FA', 'error');
          } finally {
            window.Admin.setButtonBusy(btn, false);
          }
        });
      });

      body.querySelectorAll('.js-del-user').forEach((btn) => {
        btn.addEventListener('click', async () => {
          const id = btn.getAttribute('data-id');
          if (!id) return;
          const u = teamUsers.find((x) => (x._id || x.id) === id);
          const ok = await window.Admin.confirm({
            title: 'Delete Team Account',
            message: `Permanently delete ${u?.email || 'this user account'}? They will immediately lose admin panel access and the deletion will be recorded in the audit log. Existing CMS content remains untouched.`,
            confirmLabel: 'Delete Account',
            dangerous: true
          });
          if (!ok) return;
          window.Admin.setButtonBusy(btn, true);
          try {
            const r = await window.api.deleteAdminUser(id);
            if (r?.success) {
              window.Admin.showToast('Account deleted and logged', 'success');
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
      syncTeamCommsVisibilityUI(Boolean(loadedSettings?.teamCommunication?.sharedTeamCommunicationEnabled));
    } catch (err) {
      const body = document.getElementById('teamTableBody');
      if (body) body.innerHTML = `<tr><td colspan="8" class="activity-empty">${esc(err.message || 'Unable to load team users.')}</td></tr>`;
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
      const resType = String(l.resourceType || '').toLowerCase();
      const status = String(l.status || 'success').toLowerCase();
      if (filter === 'auto_reopen') return act === 'auto_reopen';
      if (filter === 'maintenance') return resType === 'maintenance' || act === 'auto_reopen' || act === 'manual_reopen';
      if (filter === 'denied' || filter === 'failed') return status === filter || act.includes(filter);
      if (filter === 'ai') return act.includes('ai') || resType.includes('ai');
      return act === filter || act.includes(filter);
    });
    if (!logs.length) {
      wrap.innerHTML = '<div class="activity-empty">No matching activity logs recorded yet.</div>';
      return;
    }
    wrap.innerHTML = logs
      .map((l) => {
        const st = String(l.status || 'success').toLowerCase();
        const badgeCls = st === 'success' ? 'admin-badge-ok' : 'admin-badge-warn';
        const actorLabel = l.actorName && l.actorName !== l.actorEmail
          ? `${l.actorName} (${l.actorEmail || 'system'})`
          : (l.actorEmail || 'system');
        const det = l.details && typeof l.details === 'object' ? l.details : null;
        const detParts = [];
        if (det?.scheduledReturnAtIso) detParts.push(`Scheduled: ${new Date(det.scheduledReturnAtIso).toLocaleString()} (${det.returnTimezone || 'UTC'})`);
        if (det?.actualReopenedAtIso) detParts.push(`Actual Reopen: ${new Date(det.actualReopenedAtIso).toLocaleString()}`);
        if (det?.triggerSource) detParts.push(`Trigger: ${det.triggerSource}`);
        return `
      <div class="audit-log-item">
        <div class="audit-log-main">
          <div class="audit-log-detail">
            <span class="${badgeCls}">${esc(st.toUpperCase())}</span>
            <strong>${esc(l.action || 'activity')}</strong> — ${esc(l.summary || l.target || l.resourceType || '')}
          </div>
          <div class="audit-log-meta">Actor: ${esc(actorLabel)} · Role: ${esc(l.actorRole || 'admin')}</div>
          ${detParts.length ? `<div class="audit-log-subdetail">${esc(detParts.join(' · '))}</div>` : ''}
        </div>
        <span class="audit-log-meta">${l.createdAt ? new Date(l.createdAt).toLocaleString() : ''}</span>
      </div>
    `;
      })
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

  function syncTeamPasswordRequirement() {
    const isEdit = Boolean(document.getElementById('teamUserId')?.value.trim());
    const inviteChecked = Boolean(document.getElementById('teamUserSendInvite')?.checked);
    const passEl = document.getElementById('teamUserPassword');
    const hintEl = document.getElementById('teamPassHint');
    if (!passEl || !hintEl) return;
    if (isEdit) {
      passEl.required = false;
      hintEl.textContent = '(leave blank to keep existing)';
    } else if (inviteChecked) {
      passEl.required = false;
      hintEl.textContent = '(optional when sending invite email)';
    } else {
      passEl.required = true;
      hintEl.textContent = '(min 8 chars)';
    }
  }

  function updateTempDurationPreview(presetId, customInputId, previewId, existingExpiresAt) {
    const preset = document.getElementById(presetId)?.value || '24h';
    const previewEl = document.getElementById(previewId);
    const customWrap = document.getElementById(customInputId === 'teamTempCustomAt' ? 'teamTempCustomWrap' : 'extendCustomWrap');
    const customInput = document.getElementById(customInputId);
    if (customWrap) customWrap.classList.toggle('is-hidden', preset !== 'custom');

    if (!previewEl) return;
    if (preset === 'keep' && existingExpiresAt) {
      previewEl.textContent = `Current expiry: ${formatUtcTimestamp(existingExpiresAt)}`;
      return;
    }
    if (preset === 'custom') {
      if (customInput && !customInput.value) {
        customInput.value = toUtcDatetimeLocalValue(Date.now() + TEMP_PRESET_MS['24h']);
      }
      const iso = parseUtcDatetimeLocalInput(customInput?.value);
      previewEl.textContent = iso
        ? `Target UTC expiry: ${formatUtcTimestamp(iso)}`
        : 'Enter a valid future UTC date and time.';
      return;
    }
    const delta = TEMP_PRESET_MS[preset] || TEMP_PRESET_MS['24h'];
    const targetIso = new Date(Date.now() + delta).toISOString();
    previewEl.textContent = `Target UTC expiry: ${formatUtcTimestamp(targetIso)}`;
  }

  function syncUserModalAccessUI(editingUser = null) {
    const typeGroup = document.getElementById('teamAccountTypeGroup');
    const typeSel = document.getElementById('teamUserAccountType');
    const roleSel = document.getElementById('teamUserRole');
    const adminOpt = document.getElementById('teamRoleAdminOpt');
    const durationWrap = document.getElementById('teamTempDurationWrap');
    const keepOpt = document.getElementById('teamTempKeepOpt');

    const showOwnerControls = canManageTemporaryAccounts;
    if (typeGroup) typeGroup.classList.toggle('is-hidden', !showOwnerControls);
    if (!showOwnerControls && typeSel) {
      typeSel.value = 'permanent';
    }

    const isTemp = showOwnerControls && typeSel?.value === 'temporary';
    if (adminOpt) {
      adminOpt.disabled = isTemp;
      adminOpt.hidden = isTemp;
    }
    if (isTemp && roleSel && roleSel.value === 'admin') {
      roleSel.value = 'editor';
    }
    if (durationWrap) durationWrap.classList.toggle('is-hidden', !isTemp);
    if (keepOpt) {
      const canKeep = Boolean(editingUser && editingUser.isTemporary && editingUser.expiresAt);
      keepOpt.hidden = !canKeep;
      keepOpt.disabled = !canKeep;
    }
    if (isTemp) {
      updateTempDurationPreview('teamTempPreset', 'teamTempCustomAt', 'teamTempUtcPreview', editingUser?.expiresAt);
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

    const typeSel = document.getElementById('teamUserAccountType');
    const presetSel = document.getElementById('teamTempPreset');
    const customInput = document.getElementById('teamTempCustomAt');
    if (typeSel) {
      typeSel.value = (canManageTemporaryAccounts && u?.isTemporary) ? 'temporary' : 'permanent';
    }
    if (presetSel) {
      presetSel.value = u?.isTemporary && u?.expiresAt ? 'keep' : '24h';
    }
    if (customInput) {
      customInput.value = u?.isTemporary && u?.expiresAt ? toUtcDatetimeLocalValue(Date.parse(u.expiresAt)) : '';
    }

    const inviteWrap = document.getElementById('teamSendInviteWrap');
    const inviteChk = document.getElementById('teamUserSendInvite');
    if (inviteWrap) inviteWrap.classList.toggle('is-hidden', Boolean(u));
    if (inviteChk) inviteChk.checked = !u;
    const passEl = document.getElementById('teamUserPassword');
    if (passEl) passEl.value = '';
    syncTeamPasswordRequirement();
    syncUserModalAccessUI(u);
    document.getElementById('userModalTitle').textContent = u ? `Edit: ${u.name}` : 'Add Team Member';
    document.getElementById('userModal')?.classList.add('open');
  }

  function openExtendAccessModal(u) {
    if (!u || !canManageTemporaryAccounts) return;
    document.getElementById('extendAccessForm')?.reset();
    document.getElementById('extendUserId').value = u._id || u.id || '';
    const sumEl = document.getElementById('extendUserSummary');
    if (sumEl) {
      const curExp = u.expiresAt ? formatUtcTimestamp(u.expiresAt) : 'Not set';
      sumEl.textContent = `${u.name || u.email} (${u.role}) · Current expiry: ${curExp}`;
    }
    const presetSel = document.getElementById('extendPreset');
    if (presetSel) presetSel.value = '24h';
    const customInput = document.getElementById('extendCustomAt');
    if (customInput) customInput.value = toUtcDatetimeLocalValue(Date.now() + TEMP_PRESET_MS['24h']);
    updateTempDurationPreview('extendPreset', 'extendCustomAt', 'extendUtcPreview');
    document.getElementById('extendAccessModal')?.classList.add('open');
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
    if (tab === 'email') {
      renderEmailBrandingPreview();
    }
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

  async function renderMaintenancePreviewModal(openModal = true) {
    const modal = document.getElementById('maintenancePreviewModal');
    const frame = document.getElementById('maintenancePreviewFrame');
    const metaEl = document.getElementById('maintenancePreviewMeta');
    const triggerBtn = document.getElementById('openMaintenancePreviewBtn');
    const refreshBtn = document.getElementById('refreshMaintenancePreviewBtn');

    const draftMaintenance = getMaintenanceFormPayload();
    if (draftMaintenance.returnTime && !draftMaintenance.returnDate) {
      window.Admin.showToast('Please enter an Expected Return Date along with the return time to preview.', 'error');
      return;
    }

    const draftPayload = {
      siteName: document.getElementById('setSiteName')?.value.trim() || loadedSettings.siteName,
      siteTagline: document.getElementById('setSiteTagline')?.value.trim() ?? loadedSettings.siteTagline,
      logoUrl: document.getElementById('setLogoUrl')?.value.trim() ?? loadedSettings.logoUrl,
      accentColor: document.getElementById('setAccentColor')?.value ||
        loadedSettings.accentColor ||
        (loadedThemes.find((t) => t.isDefault) || loadedThemes.find((t) => t.isActive !== false))?.slug ||
        '',
      defaultTheme: document.getElementById('setDefaultTheme')?.value || loadedSettings.defaultTheme || 'dark',
      contactInfo: {
        email: document.getElementById('setContactEmail')?.value.trim() || loadedSettings.contactInfo?.email || ''
      },
      maintenance: draftMaintenance
    };

    window.Admin.setButtonBusy(openModal ? triggerBtn : refreshBtn, true, 'Rendering...');
    try {
      const res = await window.api.previewMaintenancePage(draftPayload);
      if (res?.success && res.html) {
        if (frame) frame.srcdoc = res.html;
        if (metaEl) {
          const parts = [isMaintenanceDirty() ? 'Unsaved draft preview' : 'Matches saved config'];
          if (draftMaintenance.autoDisableAtReturn) {
            parts.push('Auto-reopen ON');
          }
          if (res.meta?.showReturnEstimate && res.meta?.formattedFull) {
            parts.push(res.meta.retryAfterSeconds ? `Retry-After: ${res.meta.retryAfterSeconds}s` : 'Estimate passed');
          } else {
            parts.push('No public return estimate');
          }
          metaEl.textContent = parts.join(' · ');
        }
        if (openModal) modal?.classList.add('open');
      } else {
        window.Admin.showToast(res?.message || 'Unable to generate preview', 'error');
      }
    } catch (err) {
      window.Admin.showToast(err.message || 'Unable to generate preview', 'error');
    } finally {
      window.Admin.setButtonBusy(openModal ? triggerBtn : refreshBtn, false);
    }
  }

  const securityState = {
    enabled: false,
    required: false,
    remainingRecoveryCodes: 0,
    recoveryCodes: [],
    setupSecret: ''
  };

  function showSecurityRecoveryCodes(codes) {
    const wrap = document.getElementById('secRecoveryDisplay');
    const grid = document.getElementById('secRecoveryGrid');
    const list = Array.isArray(codes) ? codes : [];
    securityState.recoveryCodes = list;
    if (!wrap || !grid) return;
    if (!list.length) {
      wrap.classList.add('is-hidden');
      grid.innerHTML = '';
      return;
    }
    grid.innerHTML = list.map((c) => `<div class="login-recovery-code">${esc(c)}</div>`).join('');
    wrap.classList.remove('is-hidden');
  }

  function renderSecuritySessions(sessionsData) {
    const sessList = document.getElementById('secSessionsList');
    const devList = document.getElementById('secTrustedDevicesList');
    const sessions = Array.isArray(sessionsData?.sessions) ? sessionsData.sessions : [];
    const devices = Array.isArray(sessionsData?.trustedDevices) ? sessionsData.trustedDevices : [];

    if (sessList) {
      if (!sessions.length) {
        sessList.innerHTML = '<div class="activity-empty">No active sessions recorded.</div>';
      } else {
        sessList.innerHTML = sessions
          .map((s) => {
            const when = s.lastSeenAt ? new Date(s.lastSeenAt).toLocaleString() : 'Unknown';
            const exp = s.expiresAt ? new Date(s.expiresAt).toLocaleDateString() : '';
            const curBadge = s.current ? '<span class="admin-badge-ok">Current Session</span>' : '';
            return `
              <div class="sec-session-item">
                <div>
                  <div><strong>${esc(s.userAgent || 'Browser session')}</strong> ${curBadge}</div>
                  <div class="sec-session-meta">IP: ${esc(s.ip || 'unknown')} · Last active: ${esc(when)}${exp ? ` · Expires ${esc(exp)}` : ''}</div>
                </div>
                ${
                  s.current
                    ? ''
                    : `<button type="button" class="btn-admin-danger btn-admin-sm js-revoke-session" data-sid="${esc(s.sid)}">Revoke</button>`
                }
              </div>
            `;
          })
          .join('');

        sessList.querySelectorAll('.js-revoke-session').forEach((btn) => {
          btn.addEventListener('click', async () => {
            const sid = btn.getAttribute('data-sid');
            if (!sid) return;
            window.Admin.setButtonBusy(btn, true, '...');
            try {
              await window.api.revokeAuthSession(sid);
              window.Admin.showToast('Session revoked', 'success');
              await loadSecurityPanel();
            } catch (err) {
              window.Admin.showToast(err.message || 'Unable to revoke session', 'error');
            } finally {
              window.Admin.setButtonBusy(btn, false);
            }
          });
        });
      }
    }

    if (devList) {
      if (!devices.length) {
        devList.innerHTML = '';
      } else {
        devList.innerHTML =
          '<div class="admin-section-fieldset-title" style="margin-top: 6px;">Trusted 2FA Browsers (30 Days)</div>' +
          devices
            .map((d) => {
              const exp = d.expiresAt ? new Date(d.expiresAt).toLocaleDateString() : '';
              return `
                <div class="sec-session-item">
                  <div>
                    <div><strong>${esc(d.label || 'Trusted browser')}</strong></div>
                    <div class="sec-session-meta">IP: ${esc(d.ip || 'unknown')}${exp ? ` · Valid until ${esc(exp)}` : ''}</div>
                  </div>
                  <button type="button" class="btn-admin-danger btn-admin-sm js-revoke-device" data-tid="${esc(d.tid)}">Remove Trust</button>
                </div>
              `;
            })
            .join('');

        devList.querySelectorAll('.js-revoke-device').forEach((btn) => {
          btn.addEventListener('click', async () => {
            const tid = btn.getAttribute('data-tid');
            if (!tid) return;
            window.Admin.setButtonBusy(btn, true, '...');
            try {
              await window.api.revokeTrustedDevice(tid);
              window.Admin.showToast('Trusted browser removed', 'success');
              await loadSecurityPanel();
            } catch (err) {
              window.Admin.showToast(err.message || 'Unable to remove trusted browser', 'error');
            } finally {
              window.Admin.setButtonBusy(btn, false);
            }
          });
        });
      }
    }
  }

  async function loadSecurityPanel() {
    try {
      const [meRes, sessRes, policyRes] = await Promise.all([
        window.api.getMe(),
        window.api.getAuthSessions().catch(() => null),
        window.api.getAuthPolicy().catch(() => null)
      ]);
      const u = meRes?.user || {};
      const enabled = Boolean(u.twoFactorEnabled);
      const required = Boolean(u.twoFactorRequired);
      const remaining = Number(u.remainingRecoveryCodes || 0);
      securityState.enabled = enabled;
      securityState.required = required;
      securityState.remainingRecoveryCodes = remaining;

      const headEl = document.getElementById('secStatusHeadline');
      const subEl = document.getElementById('secStatusSub');
      const pillEl = document.getElementById('secStatusPill');
      const startBtn = document.getElementById('secStartSetupBtn');
      const manageWrap = document.getElementById('secManageActiveControls');
      const envNotice = document.getElementById('secEnvKeyNotice');

      if (headEl) {
        headEl.textContent = enabled
          ? 'Google Authenticator 2FA is active'
          : 'Google Authenticator 2FA is not enabled';
      }
      if (subEl) {
        if (enabled) {
          subEl.textContent = `${remaining} unused backup recovery code${remaining === 1 ? '' : 's'} remaining. ${required ? 'Required for your role.' : 'Optional for your role.'}`;
        } else {
          subEl.textContent = required
            ? 'Team policy requires Google Authenticator 2FA for your role.'
            : 'Optional for your role — recommended to protect your account.';
        }
      }
      if (pillEl) {
        pillEl.textContent = enabled ? 'Enabled' : 'Not Set';
        pillEl.className = `table-status ${enabled ? 'published' : 'draft'}`;
      }
      if (startBtn) {
        startBtn.innerHTML = enabled
          ? '<span class="material-symbols-outlined">qr_code_2</span><span>Reconfigure Authenticator</span>'
          : '<span class="material-symbols-outlined">qr_code_2</span><span>Set Up Authenticator</span>';
      }
      if (manageWrap) {
        manageWrap.classList.toggle('is-hidden', !enabled);
      }
      if (envNotice) {
        const diag = policyRes?.securityDiagnostics || {};
        const showWarning = policyRes?.encryptionKeyConfigured === false || Boolean(diag.usingLocalFallbackKey) || !diag.hasTotpKeyEnv;
        envNotice.classList.toggle('is-hidden', !showWarning);
        const contentEl = document.getElementById('secEnvKeyNoticeContent');
        if (contentEl && showWarning) {
          if (diag.usingLocalFallbackKey || (!diag.hasTotpKeyEnv && !diag.hasJwtSecretEnv)) {
            contentEl.innerHTML =
              `<strong>Critical Key Persistence Warning:</strong> Neither <code>TOTP_ENCRYPTION_KEY</code> nor <code>JWT_SECRET</code> is set in server environment variables${diag.isRender ? ' on Render' : ''}. When the service sleeps/wakes or deploys, ephemeral keys change and Google Authenticator 2FA codes will fail to decrypt. Set a static 64-hex <code>TOTP_ENCRYPTION_KEY</code> and <code>JWT_SECRET</code> in your host environment variables immediately.`;
          } else if (!diag.hasTotpKeyEnv && diag.hasJwtSecretEnv) {
            contentEl.innerHTML =
              `<strong>Recommended Security Hardening:</strong> 2FA secrets are currently derived from <code>JWT_SECRET</code> because <code>TOTP_ENCRYPTION_KEY</code> is not set separately. Add a dedicated persistent 64-hex <code>TOTP_ENCRYPTION_KEY</code> environment variable (if rotating later, keep the old key in <code>TOTP_ENCRYPTION_KEY_PREVIOUS</code> for one cycle so existing 2FA records re-encrypt seamlessly).`;
          }
        }
      }

      if (policyRes?.policy) {
        setCheck('polOwnerReq', Boolean(policyRes.policy.ownerRequired));
        setCheck('polEditorReq', Boolean(policyRes.policy.editorRequired));
        setCheck('polViewerReq', Boolean(policyRes.policy.viewerRequired));
      }

      if (sessRes?.success) {
        renderSecuritySessions(sessRes);
      }
    } catch (err) {
      const sessList = document.getElementById('secSessionsList');
      if (sessList) sessList.innerHTML = `<div class="activity-empty">${esc(err.message || 'Unable to load security details.')}</div>`;
    }
  }

  function bindSecurityPanel() {
    document.getElementById('secStartSetupBtn')?.addEventListener('click', async function () {
      const panel = document.getElementById('secSetupPanel');
      const qrBox = document.getElementById('secSetupQrBox');
      const secretEl = document.getElementById('secSetupSecret');
      window.Admin.setButtonBusy(this, true, 'Generating...');
      try {
        const res = await window.api.getTwoFactorSetup(securityState.enabled);
        securityState.setupSecret = res.secret || '';
        if (qrBox) qrBox.innerHTML = res.qrSvg || '<span class="login-qr-loading">QR unavailable</span>';
        if (secretEl) secretEl.textContent = securityState.setupSecret;
        panel?.classList.remove('is-hidden');
        document.getElementById('secSetupCode')?.focus();
      } catch (err) {
        window.Admin.showToast(err.message || 'Unable to start 2FA setup', 'error');
      } finally {
        window.Admin.setButtonBusy(this, false);
      }
    });

    document.getElementById('secCancelSetupBtn')?.addEventListener('click', () => {
      document.getElementById('secSetupPanel')?.classList.add('is-hidden');
      document.getElementById('secSetupVerifyForm')?.reset();
    });

    document.getElementById('secCopySecretBtn')?.addEventListener('click', async () => {
      if (!securityState.setupSecret) return;
      try {
        await navigator.clipboard.writeText(securityState.setupSecret);
        window.Admin.showToast('Setup key copied', 'success');
      } catch (_) {
        window.Admin.showToast(securityState.setupSecret, 'info');
      }
    });

    document.getElementById('secSetupVerifyForm')?.addEventListener('submit', async (e) => {
      e.preventDefault();
      const code = (document.getElementById('secSetupCode')?.value || '').trim();
      const btn = document.getElementById('secConfirmSetupBtn');
      window.Admin.setButtonBusy(btn, true, 'Activating...');
      try {
        const res = await window.api.verifyTwoFactorSetup({ code });
        document.getElementById('secSetupPanel')?.classList.add('is-hidden');
        document.getElementById('secSetupVerifyForm')?.reset();
        showSecurityRecoveryCodes(res.recoveryCodes || []);
        window.Admin.showToast('Google Authenticator 2FA enabled! Save your backup codes.', 'success');
        await Promise.all([loadSecurityPanel(), loadTeam(), loadAuditLog()]);
      } catch (err) {
        window.Admin.showToast(err.message || 'Verification failed', 'error');
      } finally {
        window.Admin.setButtonBusy(btn, false);
      }
    });

    document.getElementById('secCopyRecoveryBtn')?.addEventListener('click', async () => {
      if (!securityState.recoveryCodes.length) return;
      try {
        await navigator.clipboard.writeText(securityState.recoveryCodes.join('\n'));
        window.Admin.showToast('Recovery codes copied', 'success');
      } catch (_) {
        window.Admin.showToast('Copy failed — use Download .txt', 'info');
      }
    });

    document.getElementById('secDownloadRecoveryBtn')?.addEventListener('click', () => {
      if (!securityState.recoveryCodes.length) return;
      const content = [
        'GEEOOH Admin - Single-Use Backup Recovery Codes',
        'Generated: ' + new Date().toISOString(),
        '',
        ...securityState.recoveryCodes
      ].join('\n');
      const blob = new Blob([content], { type: 'text/plain;charset=utf-8' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = 'geeooh-admin-recovery-codes.txt';
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    });

    document.getElementById('secDismissRecoveryBtn')?.addEventListener('click', () => {
      showSecurityRecoveryCodes([]);
    });

    document.getElementById('secRegenCodesForm')?.addEventListener('submit', async (e) => {
      e.preventDefault();
      const password = document.getElementById('secRegenPassword')?.value || '';
      const code = (document.getElementById('secRegenCode')?.value || '').trim();
      const btn = document.getElementById('secRegenBtn');
      window.Admin.setButtonBusy(btn, true, 'Generating...');
      try {
        const res = await window.api.regenerateRecoveryCodes({ password, code });
        document.getElementById('secRegenCodesForm')?.reset();
        showSecurityRecoveryCodes(res.recoveryCodes || []);
        window.Admin.showToast('New backup recovery codes generated.', 'success');
        await Promise.all([loadSecurityPanel(), loadAuditLog()]);
      } catch (err) {
        window.Admin.showToast(err.message || 'Unable to regenerate codes', 'error');
      } finally {
        window.Admin.setButtonBusy(btn, false);
      }
    });

    document.getElementById('secDisableForm')?.addEventListener('submit', async (e) => {
      e.preventDefault();
      const password = document.getElementById('secDisablePassword')?.value || '';
      const code = (document.getElementById('secDisableCode')?.value || '').trim();
      const btn = document.getElementById('secDisableBtn');

      let confirmReenroll = false;
      if (securityState.required) {
        const ok = await window.Admin.confirm({
          title: '2FA Required by Team Policy',
          message: 'Your role requires two-factor authentication. Disabling 2FA means you will be prompted to re-enroll at your next login. Continue?',
          confirmLabel: 'Disable 2FA',
          dangerous: true
        });
        if (!ok) return;
        confirmReenroll = true;
      }

      window.Admin.setButtonBusy(btn, true, 'Disabling...');
      try {
        await window.api.disableTwoFactor({ password, code, confirmReenroll });
        document.getElementById('secDisableForm')?.reset();
        showSecurityRecoveryCodes([]);
        window.Admin.showToast('Google Authenticator 2FA disabled.', 'success');
        await Promise.all([loadSecurityPanel(), loadTeam(), loadAuditLog()]);
      } catch (err) {
        window.Admin.showToast(err.message || 'Unable to disable 2FA', 'error');
      } finally {
        window.Admin.setButtonBusy(btn, false);
      }
    });

    document.getElementById('saveAuthPolicyBtn')?.addEventListener('click', async function () {
      if (currentRole !== 'admin') return;
      window.Admin.setButtonBusy(this, true, 'Saving...');
      try {
        const res = await window.api.updateAuthPolicy({
          ownerRequired: Boolean(document.getElementById('polOwnerReq')?.checked),
          editorRequired: Boolean(document.getElementById('polEditorReq')?.checked),
          viewerRequired: Boolean(document.getElementById('polViewerReq')?.checked)
        });
        if (res?.success) {
          window.Admin.showToast('Team 2FA security policy updated', 'success');
          await Promise.all([loadSecurityPanel(), loadAuditLog()]);
        } else {
          window.Admin.showToast(res?.message || 'Unable to update policy', 'error');
        }
      } catch (err) {
        window.Admin.showToast(err.message || 'Unable to update policy', 'error');
      } finally {
        window.Admin.setButtonBusy(this, false);
      }
    });

    document.getElementById('revokeOtherSessionsBtn')?.addEventListener('click', async function () {
      const ok = await window.Admin.confirm({
        title: 'Sign Out Other Devices',
        message: 'Revoke all other active sessions across other browsers and devices?',
        confirmLabel: 'Sign Out Others',
        dangerous: true
      });
      if (!ok) return;
      window.Admin.setButtonBusy(this, true, 'Signing out...');
      try {
        const res = await window.api.revokeOtherAuthSessions();
        window.Admin.showToast(`Signed out ${res?.revokedCount || 0} other session(s).`, 'success');
        await Promise.all([loadSecurityPanel(), loadAuditLog()]);
      } catch (err) {
        window.Admin.showToast(err.message || 'Unable to revoke sessions', 'error');
      } finally {
        window.Admin.setButtonBusy(this, false);
      }
    });
  }

  function applySettingsRbac(role) {
    const isAdmin = role === 'admin';
    const form = document.getElementById('settingsForm');
    if (!form) return;
    let notice = document.getElementById('settingsRbacNotice');
    if (!isAdmin) {
      if (!notice) {
        notice = document.createElement('div');
        notice.id = 'settingsRbacNotice';
        notice.className = 'settings-rbac-notice';
        notice.innerHTML = `<span class="material-symbols-outlined">lock</span><span>Signed in as <strong>${esc(role)}</strong>. Site settings require <strong>Admin</strong> permissions and are shown in read-only mode.</span>`;
        form.prepend(notice);
      }
      form.querySelectorAll('input, select, textarea').forEach((el) => {
        if (el.id === 'emailPreviewScenario') {
          el.disabled = false;
          return;
        }
        el.disabled = true;
      });
      document.querySelectorAll('#team2faPolicyCard input, #team2faPolicyCard button').forEach((el) => {
        el.disabled = true;
      });
    } else if (notice) {
      notice.remove();
    }
    if (window.GeeoohBrandExport) {
      window.GeeoohBrandExport.applyRbac(role);
    }
  }

  async function init() {
    const user = await window.AdminShell.ready();
    currentRole = String(user?.role || 'admin').toLowerCase();
    await Promise.all([loadSettings(), loadMedia(), loadTeam(), loadAuditLog(), loadSecurityPanel()]);
    if (window.GeeoohBrandExport) {
      window.GeeoohBrandExport.init({ role: currentRole, settings: loadedSettings, themes: loadedThemes });
    }
    applySettingsRbac(currentRole);
    bindSecurityPanel();
    syncTeamCommsVisibilityUI(Boolean(loadedSettings?.teamCommunication?.sharedTeamCommunicationEnabled));

    document.getElementById('saveTeamCommsVisibilityBtn')?.addEventListener('click', async function () {
      const isOwner = Boolean(canManageTemporaryAccounts || window.Admin?.currentUser?.isOwner);
      if (!isOwner) return;
      const enabled = Boolean(document.getElementById('setSharedTeamCommsEnabled')?.checked);
      window.Admin.setButtonBusy(this, true, 'Saving...');
      const teamPayload = {
        teamCommunication: { sharedTeamCommunicationEnabled: enabled },
        expectedUpdatedAt: loadedSettings?.updatedAt || undefined
      };
      try {
        const res = await window.api.updateSettings(teamPayload);
        if (res?.success) {
          if (res.settings) loadedSettings = res.settings;
          syncTeamCommsVisibilityUI(Boolean(res.settings?.teamCommunication?.sharedTeamCommunicationEnabled ?? enabled));
          setSettingsDirty(false);
          window.Admin.showToast(
            enabled
              ? 'Shared Team Spaces & Announcements enabled across team workspace.'
              : 'Team Messages restricted to Private 1-to-1 DMs & Private Groups only.',
            'success'
          );
          await loadAuditLog();
        } else {
          window.Admin.showToast(res?.message || 'Unable to save Team Communication visibility', 'error');
        }
      } catch (err) {
        if (err?.status === 409 || err?.data?.code === 'SETTINGS_CONFLICT') {
          const forcedRes = await window.api.updateSettings({ ...teamPayload, forceOverwrite: true }).catch(() => null);
          if (forcedRes?.success) {
            if (forcedRes.settings) loadedSettings = forcedRes.settings;
            syncTeamCommsVisibilityUI(Boolean(forcedRes.settings?.teamCommunication?.sharedTeamCommunicationEnabled ?? enabled));
            setSettingsDirty(false);
            window.Admin.showToast('Team Communication visibility saved.', 'success');
            await loadAuditLog();
            return;
          }
        }
        window.Admin.showToast(err?.message || 'Unable to save Team Communication visibility', 'error');
      } finally {
        window.Admin.setButtonBusy(this, false);
      }
    });

    const settingsFormEl = document.getElementById('settingsForm');
    if (settingsFormEl) {
      const onFormMutate = (e) => {
        const tid = e.target?.id;
        if (tid === 'emailPreviewScenario' || tid === 'emailTestRecipient' || tid === 'auditActionFilter') return;
        setSettingsDirty(true);
        if (tid === 'setLogoUrl' || tid === 'setFaviconUrl' || tid === 'setHeroImage' || tid === 'setMaintenanceIllustration') {
          renderFieldImagePreview(tid, e.target.value);
        }
      };
      settingsFormEl.addEventListener('input', onFormMutate);
      settingsFormEl.addEventListener('change', onFormMutate);
    }

    if (window.AdminShell && typeof window.AdminShell.subscribeRealtime === 'function') {
      let rtSettingsTimer = null;
      window.AdminShell.subscribeRealtime((evName, payload) => {
        if (evName === 'comms:config-updated') {
          const nextShared = Boolean(payload?.sharedTeamCommunicationEnabled);
          if (!loadedSettings.teamCommunication) loadedSettings.teamCommunication = {};
          loadedSettings.teamCommunication.sharedTeamCommunicationEnabled = nextShared;
          syncTeamCommsVisibilityUI(nextShared);
          return;
        }
        if (evName === 'cms:updated') {
          const domain = payload?.domain;
          if (!['settings', 'users', 'themes', 'media', 'auth'].includes(domain)) return;
          clearTimeout(rtSettingsTimer);
          rtSettingsTimer = setTimeout(() => {
            if (domain === 'users') loadTeam().catch(() => {});
            else if (domain === 'media') loadMedia().catch(() => {});
            else if (domain === 'settings' || domain === 'themes') {
              const userModalOpen = document.getElementById('userModal')?.classList.contains('open');
              const activeTag = (document.activeElement?.tagName || '').toLowerCase();
              const isTypingInForm = document.getElementById('settingsForm')?.contains(document.activeElement) && ['input', 'textarea', 'select'].includes(activeTag);
              if (!userModalOpen && !isTypingInForm) {
                loadSettings().catch(() => {});
              }
            }
            loadAuditLog().catch(() => {});
          }, 260);
        }
      });
    }

    const isWebsiteContentPath = /\/website-content\/?$/i.test(window.location.pathname || '');
    const initialTab = new URLSearchParams(window.location.search).get('tab') || (isWebsiteContentPath ? 'hero' : '');
    if (initialTab) activateSettingsTab(initialTab, false);

    document.getElementById('jumpBrandExportBtn')?.addEventListener('click', () => {
      activateSettingsTab('brand', true);
    });
    document.getElementById('jumpBrandExportFromEmailBtn')?.addEventListener('click', () => {
      activateSettingsTab('brand', true);
    });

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

    // Live Maintenance Summary & Control Wiring
    const maintSection = document.getElementById('maintenanceSettingsSection');
    maintSection?.addEventListener('input', updateMaintenanceSummary);
    maintSection?.addEventListener('change', updateMaintenanceSummary);

    // Email Branding live preview & test email delivery
    const emailPanel = document.getElementById('emailBrandingPanel');
    document.getElementById('setEmailLogoAsset')?.addEventListener('change', (e) => {
      applyEmailLogoAssetSelection(e.target?.value);
      renderEmailBrandingPreview();
    });
    document.getElementById('setDefaultTheme')?.addEventListener('change', () => {
      if (document.getElementById('setEmailPolarity')?.value === 'auto') {
        syncEmailLogoAssetPreviewUI();
        renderEmailBrandingPreview();
      }
    });
    emailPanel?.addEventListener('input', (e) => {
      if (e.target && e.target.id === 'emailTestRecipient') return;
      scheduleEmailBrandingPreview();
    });
    emailPanel?.addEventListener('change', (e) => {
      if (e.target && (e.target.id === 'emailTestRecipient' || e.target.id === 'setEmailLogoAsset')) return;
      syncEmailLogoAssetPreviewUI();
      renderEmailBrandingPreview();
    });
    document.getElementById('refreshEmailPreviewBtn')?.addEventListener('click', renderEmailBrandingPreview);
    document.querySelectorAll('.email-preview-vp-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        document.querySelectorAll('.email-preview-vp-btn').forEach((b) => b.classList.remove('active'));
        btn.classList.add('active');
        const frame = document.getElementById('emailBrandingPreviewFrame');
        if (!frame) return;
        const vp = btn.getAttribute('data-vp');
        frame.classList.remove('vp-mobile-375', 'vp-mobile-320');
        if (vp === 'mobile-375') frame.classList.add('vp-mobile-375');
        else if (vp === 'mobile-320') frame.classList.add('vp-mobile-320');
      });
    });
    const testRecipientInput = document.getElementById('emailTestRecipient');
    if (testRecipientInput && !testRecipientInput.value && user?.email) {
      testRecipientInput.value = user.email;
    }
    document.getElementById('sendTestEmailBrandingBtn')?.addEventListener('click', async function () {
      if (currentRole !== 'admin') return;
      const to = (document.getElementById('emailTestRecipient')?.value || '').trim();
      const scenario = document.getElementById('emailPreviewScenario')?.value || 'reset';
      const banner = document.getElementById('emailTestResultBanner');
      if (banner) {
        banner.className = 'admin-banner-alert is-hidden';
        banner.innerHTML = '';
      }
      window.Admin.setButtonBusy(this, true, 'Sending...');
      try {
        const res = await window.api.sendTestEmailBranding({
          to,
          scenario,
          brandingOverride: getEmailBrandingFormPayload()
        });
        if (banner) {
          banner.className = 'admin-banner-alert is-success';
          banner.innerHTML = `<div class="banner-content"><strong>Sent:</strong> ${esc(res?.message || 'Test email dispatched.')}</div>`;
        }
        window.Admin.showToast(res?.message || 'Test email sent!', 'success');
        await loadAuditLog();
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

    document.getElementById('useBrowserTzBtn')?.addEventListener('click', () => {
      if (currentRole !== 'admin') return;
      const tz = getBrowserTimeZone();
      populateTimezoneOptions(tz);
      setVal('setMaintenanceTimezone', tz);
      updateMaintenanceSummary();
      window.Admin.showToast(`Timezone set to ${tz}. Click Save Settings to apply.`, 'info');
    });

    document.getElementById('clearMaintenanceReturnBtn')?.addEventListener('click', () => {
      if (currentRole !== 'admin') return;
      setVal('setMaintenanceReturnDate', '');
      setVal('setMaintenanceReturnTime', '');
      setCheck('setMaintenanceShowReturn', false);
      setCheck('setMaintenanceShowCountdown', false);
      updateMaintenanceSummary();
      window.Admin.showToast('Return date & time cleared in form. Click Save Settings to apply.', 'info');
    });

    document.getElementById('clearMaintenanceIllustrationBtn')?.addEventListener('click', () => {
      if (currentRole !== 'admin') return;
      setVal('setMaintenanceIllustration', '');
      setVal('setMaintenanceIllustrationAlt', '');
      updateMaintenanceSummary();
      window.Admin.showToast('Maintenance illustration cleared in form.', 'info');
    });

    document.getElementById('openMaintenancePreviewBtn')?.addEventListener('click', () => renderMaintenancePreviewModal(true));
    document.getElementById('refreshMaintenancePreviewBtn')?.addEventListener('click', () => renderMaintenancePreviewModal(false));
    const closePreviewModal = () => document.getElementById('maintenancePreviewModal')?.classList.remove('open');
    document.getElementById('closeMaintenancePreviewModal')?.addEventListener('click', closePreviewModal);
    document.getElementById('closeMaintenancePreviewFooterBtn')?.addEventListener('click', closePreviewModal);
    document.querySelectorAll('.maint-preview-vp-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        document.querySelectorAll('.maint-preview-vp-btn').forEach((b) => b.classList.remove('active'));
        btn.classList.add('active');
        const frame = document.getElementById('maintenancePreviewFrame');
        if (!frame) return;
        frame.classList.remove('vp-mobile-375', 'vp-mobile-320');
        const vp = btn.getAttribute('data-vp');
        if (vp === 'mobile-375') frame.classList.add('vp-mobile-375');
        else if (vp === 'mobile-320') frame.classList.add('vp-mobile-320');
      });
    });

    const bindImageUpload = (inputId, targetId, category, label) => {
      document.getElementById(inputId)?.addEventListener('change', async (e) => {
        const file = e.target.files?.[0];
        if (!file) return;
        try {
          const res = await window.api.uploadFile(file, category);
          if (res?.success && res.url) {
            setVal(targetId, res.url);
            renderFieldImagePreview(targetId, res.url);
            setSettingsDirty(true);
            updateMaintenanceSummary();
            window.Admin.showToast(`${label} uploaded! Click Save Settings to apply.`, 'success');
            await Promise.all([loadMedia(), loadAuditLog()]);
          } else {
            window.Admin.showToast(res?.message || 'Upload failed', 'error');
          }
        } catch (err) {
          window.Admin.showToast(err.message || 'Upload failed', 'error');
        } finally {
          e.target.value = '';
        }
      });
    };

    bindImageUpload('heroImageUpload', 'setHeroImage', 'hero', 'Hero image');
    bindImageUpload('logoUpload', 'setLogoUrl', 'media', 'Logo');
    bindImageUpload('faviconUpload', 'setFaviconUrl', 'media', 'Favicon');
    bindImageUpload('maintenanceIllustrationUpload', 'setMaintenanceIllustration', 'media', 'Maintenance illustration');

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
      } finally {
        e.target.value = '';
      }
    });

    document.getElementById('deleteResumeBtn')?.addEventListener('click', async function () {
      const ok = await window.Admin.confirm({
        title: 'Remove Uploaded Résumé',
        message: 'Remove the uploaded résumé PDF? Public visitors will be notified that no résumé is currently uploaded.',
        confirmLabel: 'Remove PDF',
        dangerous: true
      });
      if (!ok) return;
      window.Admin.setButtonBusy(this, true, 'Removing...');
      try {
        const res = await window.api.deleteResume();
        if (res?.success) {
          window.Admin.showToast('Uploaded résumé removed', 'success');
          await Promise.all([loadMedia(), loadAuditLog()]);
        } else {
          window.Admin.showToast(res?.message || 'Remove failed', 'error');
        }
      } catch (err) {
        window.Admin.showToast(err.message || 'Remove failed', 'error');
      } finally {
        window.Admin.setButtonBusy(this, false);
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
      } finally {
        e.target.value = '';
      }
    });

    document.getElementById('newUserBtn')?.addEventListener('click', () => openUserModal(null));
    document.getElementById('teamUserSendInvite')?.addEventListener('change', syncTeamPasswordRequirement);
    document.getElementById('teamUserAccountType')?.addEventListener('change', () => {
      const uid = document.getElementById('teamUserId')?.value.trim();
      const existing = uid ? teamUsers.find((x) => (x._id || x.id) === uid) : null;
      if (document.getElementById('teamUserAccountType')?.value === 'temporary') {
        const presetSel = document.getElementById('teamTempPreset');
        if (presetSel && presetSel.value === 'keep' && !(existing?.isTemporary && existing?.expiresAt)) {
          presetSel.value = '24h';
        }
      }
      syncUserModalAccessUI(existing);
    });
    document.getElementById('teamTempPreset')?.addEventListener('change', () => {
      const uid = document.getElementById('teamUserId')?.value.trim();
      const existing = uid ? teamUsers.find((x) => (x._id || x.id) === uid) : null;
      updateTempDurationPreview('teamTempPreset', 'teamTempCustomAt', 'teamTempUtcPreview', existing?.expiresAt);
    });
    document.getElementById('teamTempCustomAt')?.addEventListener('input', () => {
      const uid = document.getElementById('teamUserId')?.value.trim();
      const existing = uid ? teamUsers.find((x) => (x._id || x.id) === uid) : null;
      updateTempDurationPreview('teamTempPreset', 'teamTempCustomAt', 'teamTempUtcPreview', existing?.expiresAt);
    });
    document.getElementById('closeUserModal')?.addEventListener('click', () => document.getElementById('userModal')?.classList.remove('open'));
    document.getElementById('cancelUserModal')?.addEventListener('click', () => document.getElementById('userModal')?.classList.remove('open'));

    document.getElementById('extendPreset')?.addEventListener('change', () => {
      updateTempDurationPreview('extendPreset', 'extendCustomAt', 'extendUtcPreview');
    });
    document.getElementById('extendCustomAt')?.addEventListener('input', () => {
      updateTempDurationPreview('extendPreset', 'extendCustomAt', 'extendUtcPreview');
    });
    document.getElementById('closeExtendModal')?.addEventListener('click', () => document.getElementById('extendAccessModal')?.classList.remove('open'));
    document.getElementById('cancelExtendModal')?.addEventListener('click', () => document.getElementById('extendAccessModal')?.classList.remove('open'));

    document.getElementById('extendAccessForm')?.addEventListener('submit', async (e) => {
      e.preventDefault();
      const id = document.getElementById('extendUserId')?.value.trim();
      if (!id || !canManageTemporaryAccounts) return;
      const preset = document.getElementById('extendPreset')?.value || '24h';
      const payload = {};
      if (preset === 'custom') {
        const iso = parseUtcDatetimeLocalInput(document.getElementById('extendCustomAt')?.value);
        if (!iso || Date.parse(iso) <= Date.now() + 60000) {
          window.Admin.showToast('Choose a future UTC date and time (at least 1 minute from now).', 'error');
          return;
        }
        payload.durationPreset = 'custom';
        payload.expiresAt = iso;
      } else {
        payload.durationPreset = preset;
      }
      const submitBtn = e.target.querySelector('button[type="submit"]');
      window.Admin.setButtonBusy(submitBtn, true, 'Extending...');
      try {
        const res = await window.api.extendAdminUser(id, payload);
        if (res?.success) {
          window.Admin.showToast(res.message || 'Temporary access extended', 'success');
          document.getElementById('extendAccessModal')?.classList.remove('open');
          await Promise.all([loadTeam(), loadAuditLog()]);
        } else {
          window.Admin.showToast(res?.message || 'Unable to extend temporary access', 'error');
        }
      } catch (err) {
        window.Admin.showToast(err?.message || 'Unable to extend temporary access', 'error');
      } finally {
        window.Admin.setButtonBusy(submitBtn, false);
      }
    });

    document.getElementById('userForm')?.addEventListener('submit', async (e) => {
      e.preventDefault();
      const id = document.getElementById('teamUserId').value.trim();
      const password = document.getElementById('teamUserPassword').value;
      const sendInvite = !id && Boolean(document.getElementById('teamUserSendInvite')?.checked);
      const payload = {
        name: document.getElementById('teamUserName').value.trim(),
        role: document.getElementById('teamUserRole').value,
        active: document.getElementById('teamUserActive').checked
      };
      if (canManageTemporaryAccounts) {
        const accountType = document.getElementById('teamUserAccountType')?.value === 'temporary' ? 'temporary' : 'permanent';
        payload.accountType = accountType;
        payload.isTemporary = accountType === 'temporary';
        if (accountType === 'temporary') {
          if (payload.role === 'admin') {
            window.Admin.showToast('Temporary accounts cannot hold Admin privileges. Choose Editor or Viewer.', 'error');
            return;
          }
          const preset = document.getElementById('teamTempPreset')?.value || '24h';
          if (preset === 'custom') {
            const iso = parseUtcDatetimeLocalInput(document.getElementById('teamTempCustomAt')?.value);
            if (!iso || Date.parse(iso) <= Date.now() + 60000) {
              window.Admin.showToast('Choose a future UTC expiration (at least 1 minute from now).', 'error');
              return;
            }
            payload.durationPreset = 'custom';
            payload.expiresAt = iso;
          } else if (preset !== 'keep') {
            payload.durationPreset = preset;
          }
        }
      }
      if (password) payload.password = password;
      if (!id) {
        payload.email = document.getElementById('teamUserEmail').value.trim();
        payload.sendInvite = sendInvite;
      }

      const submitBtn = e.target.querySelector('button[type="submit"]');
      window.Admin.setButtonBusy(submitBtn, true, 'Saving...');
      try {
        const res = id ? await window.api.updateAdminUser(id, payload) : await window.api.createAdminUser(payload);
        if (res?.success) {
          if (!id && sendInvite) {
            if (res.inviteEmailSent) {
              window.Admin.showToast(`Team member added & invitation email sent to ${payload.email}.`, 'success');
            } else {
              window.Admin.showToast(
                `Team member created, but invite email could not be delivered: ${res.inviteError || 'Email delivery unavailable'}.`,
                'warning'
              );
            }
          } else {
            window.Admin.showToast(id ? 'Account updated' : 'Team member added', 'success');
          }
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
