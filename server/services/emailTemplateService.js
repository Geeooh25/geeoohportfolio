const cmsStore = require('./cmsStoreService');
const brandAssetService = require('./brandAssetService');

const BRAND_LOGO_CID = 'geeooh-brand-logo@geeooh.dev';
const HERO_BADGE_CID = 'geeooh-hero-badge@geeooh.dev';
const FOOTER_SYMBOL_CID = 'geeooh-footer-symbol@geeooh.dev';

const BUILTIN_EMAIL_ACCENTS = {
  orange: {
    slug: 'orange',
    primary: '#FF6B00',
    ctaBg: '#F96302',
    secondary: '#FB923C',
    softDark: '#231710',
    softLight: '#FFF4EC',
    borderDark: '#593218',
    borderLight: '#FED7BA'
  },
  blue: {
    slug: 'blue',
    primary: '#3B82F6',
    ctaBg: '#2563EB',
    secondary: '#60A5FA',
    softDark: '#121E33',
    softLight: '#EFF6FF',
    borderDark: '#1E3A8A',
    borderLight: '#BFDBFE'
  },
  purple: {
    slug: 'purple',
    primary: '#8B5CF6',
    ctaBg: '#5B3DF5',
    secondary: '#A78BFA',
    softDark: '#1E1635',
    softLight: '#F4F2FF',
    borderDark: '#4C1D95',
    borderLight: '#DDD6FE'
  },
  emerald: {
    slug: 'emerald',
    primary: '#10B981',
    ctaBg: '#059669',
    secondary: '#34D399',
    softDark: '#0D241E',
    softLight: '#ECFDF5',
    borderDark: '#065F46',
    borderLight: '#A7F3D0'
  },
  rose: {
    slug: 'rose',
    primary: '#F43F5E',
    ctaBg: '#E11D48',
    secondary: '#FB7185',
    softDark: '#2A121B',
    softLight: '#FFF1F2',
    borderDark: '#881337',
    borderLight: '#FECDD3'
  },
  cyan: {
    slug: 'cyan',
    primary: '#06B6D4',
    ctaBg: '#0891B2',
    secondary: '#22D3EE',
    softDark: '#0D222B',
    softLight: '#ECFEFF',
    borderDark: '#155E75',
    borderLight: '#A5F3FC'
  }
};

function escapeHtml(str) {
  return String(str == null ? '' : str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function sanitizeHref(rawUrl, fallback = '') {
  const s = String(rawUrl || '').trim();
  if (!s) return fallback;
  if (/^https?:\/\//i.test(s) || /^mailto:/i.test(s)) return s;
  return fallback;
}

function stripUnsafeScriptsFromEmailHtml(html) {
  return String(html || '')
    .replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, '')
    .replace(/<noscript\b[^>]*>[\s\S]*?<\/noscript>/gi, '')
    .replace(/<iframe\b[^>]*>[\s\S]*?<\/iframe>/gi, '')
    .replace(/<object\b[^>]*>[\s\S]*?<\/object>/gi, '')
    .replace(/<embed\b[^>]*>/gi, '')
    .replace(/\s+on[a-z]+\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+)/gi, '')
    .replace(/\bhref\s*=\s*(?:"javascript:[^"]*"|'javascript:[^']*')/gi, 'href="#"');
}

function getCanonicalSiteOrigin(settings = null, explicitOrigin = '') {
  const candidates = [
    explicitOrigin,
    process.env.PUBLIC_SITE_URL,
    process.env.APP_URL,
    settings?.seo?.canonicalBase
  ];
  for (const raw of candidates) {
    const val = String(raw || '').trim().replace(/\/+$/, '');
    if (/^https?:\/\/[^/\s]+$/i.test(val)) {
      return val;
    }
    try {
      if (val) {
        const u = new URL(val);
        if (u.protocol === 'http:' || u.protocol === 'https:') {
          return u.origin;
        }
      }
    } catch (_) {}
  }
  return 'https://geeoohdev.netlify.app';
}

function isValidHex(val) {
  return /^#[0-9a-fA-F]{6}$/.test(String(val || '').trim());
}

function resolveEmailPalette(branding = {}, settings = {}, themes = []) {
  const rawPolarity = String(branding.polarity ?? branding.themePolarity ?? 'dark').trim().toLowerCase();
  const effectivePolarity = rawPolarity === 'auto'
    ? (settings?.defaultTheme === 'light' ? 'light' : 'dark')
    : (rawPolarity === 'light' ? 'light' : 'dark');
  const isLight = effectivePolarity === 'light';

  let requestedAccent = String(branding.accentColor || 'inherit').trim().toLowerCase();
  if (!requestedAccent || requestedAccent === 'inherit') {
    requestedAccent = String(settings.accentColor || 'orange').trim().toLowerCase();
  }
  if (requestedAccent === 'green') requestedAccent = 'emerald';

  const builtin = BUILTIN_EMAIL_ACCENTS[requestedAccent] || null;
  const matchedTheme = Array.isArray(themes)
    ? themes.find((t) => t && String(t.slug || '').toLowerCase() === requestedAccent)
    : null;
  const knownThemeEntry = brandAssetService.resolveThemeRegistryEntry(requestedAccent);

  const primary = isValidHex(matchedTheme?.tokens?.primary)
    ? matchedTheme.tokens.primary.toUpperCase()
    : (builtin?.primary || '#FF6B00');
  const secondary = isValidHex(matchedTheme?.tokens?.secondary)
    ? matchedTheme.tokens.secondary.toUpperCase()
    : (builtin?.secondary || '#FB923C');
  const ctaBg = builtin
    ? builtin.ctaBg
    : (isValidHex(matchedTheme?.tokens?.primary) ? matchedTheme.tokens.primary.toUpperCase() : '#F96302');

  const softTint = builtin
    ? (isLight ? builtin.softLight : builtin.softDark)
    : (isLight ? '#F8FAFC' : '#181E2C');
  const accentBorder = builtin
    ? (isLight ? builtin.borderLight : builtin.borderDark)
    : (isLight ? '#CBD5E1' : '#2D3748');

  let assetSlug = knownThemeEntry ? knownThemeEntry.slug : '';
  if (!assetSlug) {
    console.warn(`[emailTemplateService] Accent slug "${requestedAccent}" not found in theme registry; falling back to "orange" for brand asset.`);
    assetSlug = 'orange';
  }

  return {
    configuredPolarity: ['dark', 'light', 'auto'].includes(rawPolarity) ? rawPolarity : 'dark',
    polarity: effectivePolarity,
    isLight,
    accentSlug: requestedAccent || 'orange',
    assetSlug,
    primary,
    ctaBg,
    secondary,
    softTint,
    accentBorder,
    canvasBg: isLight ? '#EEF1F6' : '#090B11',
    cardBg: isLight ? '#FFFFFF' : '#121622',
    headerBg: isLight ? '#FFFFFF' : '#121622',
    footerBg: isLight ? '#F8FAFC' : '#0E131D',
    panelBg: isLight ? '#F5F7FA' : '#1A2030',
    codeBg: isLight ? '#F1F5F9' : '#0D111A',
    border: isLight ? '#E5E9F0' : '#242C3F',
    divider: isLight ? '#EDF0F5' : '#1F2638',
    textPrimary: isLight ? '#0F172A' : '#F8FAFC',
    textSecondary: isLight ? '#334155' : '#CBD5E1',
    textMuted: isLight ? '#64748B' : '#94A3B8',
    buttonText: '#FFFFFF'
  };
}

function resolveEmailBrandConfig(brandingOverride = null, explicitOrigin = '', explicitAssetOrigin = '') {
  const settings = cmsStore.getSettings({ isAdmin: true }) || {};
  const themes = typeof cmsStore.listThemes === 'function' ? cmsStore.listThemes({ includeInactive: true }) : [];
  const savedBranding = settings.emailBranding || {};
  const validLogoAssets = new Set([
    'logo-mono-dark.png',
    'logo-mono-light.png',
    'symbol-mono-dark.png',
    'symbol-mono-light.png'
  ]);
  const overrideObj = brandingOverride && typeof brandingOverride === 'object' ? brandingOverride : null;
  const branding = overrideObj
    ? { ...savedBranding, ...overrideObj }
    : { ...savedBranding };

  if (overrideObj && validLogoAssets.has(overrideObj.logoAsset)) {
    if (overrideObj.polarity === undefined && overrideObj.themePolarity === undefined) {
      branding.polarity = overrideObj.logoAsset.endsWith('-light.png') ? 'light' : 'dark';
      branding.themePolarity = branding.polarity;
    }
    if (typeof overrideObj.showWordmark !== 'boolean') {
      branding.showWordmark = !overrideObj.logoAsset.startsWith('symbol-mono-');
    }
  }

  const palette = resolveEmailPalette(branding, settings, themes);
  const siteOrigin = getCanonicalSiteOrigin(settings, explicitOrigin);
  const assetOrigin = getCanonicalSiteOrigin(settings, explicitAssetOrigin || explicitOrigin);
  const showLogo = branding.showLogo !== false;
  let showWordmark = branding.showWordmark !== false;
  if (typeof branding.showWordmark !== 'boolean' && typeof branding.logoAsset === 'string' && validLogoAssets.has(branding.logoAsset)) {
    showWordmark = !branding.logoAsset.startsWith('symbol-mono-');
  }
  const rawTagline = branding.tagline ?? branding.headerTagline;

  // Email header and footer brand marks strictly use the 4 dedicated transparent monochrome email PNGs
  // White/light surface -> Black transparent logo/symbol (*-mono-light.png)
  // Dark/navy surface   -> White transparent logo/symbol (*-mono-dark.png)
  const logoFilename = showWordmark
    ? `logo-mono-${palette.polarity}.png`
    : `symbol-mono-${palette.polarity}.png`;
  const symbolFilename = `symbol-mono-${palette.polarity}.png`;

  const resolvedLogo = brandAssetService.ensureBrandAssetFile(logoFilename);
  const resolvedSymbol = brandAssetService.ensureBrandAssetFile(symbolFilename);

  const logoPath = `/api/v1/public/brand-assets/${logoFilename}`;
  const proxyLogoPath = `/api/v1/public/brand-assets/${logoFilename}`;
  const proxySymbolPath = `/api/v1/public/brand-assets/${symbolFilename}`;

  return {
    settings,
    branding: {
      polarity: palette.configuredPolarity,
      effectivePolarity: palette.polarity,
      themePolarity: palette.configuredPolarity,
      accentColor: branding.accentColor || 'inherit',
      logoAsset: logoFilename,
      showLogo,
      showWordmark,
      senderName: String(branding.senderName || 'GEEOOH · Ganiyu Usman').trim() || 'GEEOOH · Ganiyu Usman',
      tagline: String(rawTagline ?? '').trim(),
      headerTagline: String(rawTagline ?? '').trim(),
      supportEmail: String(branding.supportEmail || settings.contactInfo?.email || 'ganiyuusman43@gmail.com').trim(),
      supportNote: String(branding.supportNote || '').trim(),
      footerText: String(branding.footerText || 'Built by Ganiyu Usman (GEEOOH) · Lagos, Nigeria').trim()
    },
    palette,
    siteOrigin,
    assetOrigin,
    logoFilename,
    symbolFilename,
    logoPath,
    logoUrl: `${siteOrigin}${logoPath}`,
    proxyLogoUrl: `${assetOrigin}${proxyLogoPath}`,
    proxySymbolUrl: `${assetOrigin}${proxySymbolPath}`,
    localLogoPath: resolvedLogo.ok ? resolvedLogo.filePath : '',
    localSymbolPath: resolvedSymbol.ok ? resolvedSymbol.filePath : ''
  };
}

function renderToneColors(tone, palette) {
  if (tone === 'critical' || tone === 'danger') {
    return {
      bg: palette.isLight ? '#FEF2F2' : '#2A1419',
      border: palette.isLight ? '#FECACA' : '#6E222E',
      dot: '#EF4444',
      ctaBg: '#EF232C',
      pillText: palette.isLight ? '#B91C1C' : '#FCA5A5',
      text: palette.isLight ? '#7F1D1D' : '#FECACA',
      topStripe: 'linear-gradient(90deg, #EF4444, #FB7185)',
      topColor: '#EF4444'
    };
  }
  if (tone === 'warning') {
    return {
      bg: palette.isLight ? '#FFFBEB' : '#271D10',
      border: palette.isLight ? '#FDE68A' : '#684718',
      dot: '#F59E0B',
      ctaBg: '#D97706',
      pillText: palette.isLight ? '#92400E' : '#FCD34D',
      text: palette.isLight ? '#78350F' : '#FDE68A',
      topStripe: 'linear-gradient(90deg, #F59E0B, #FBBF24)',
      topColor: '#F59E0B'
    };
  }
  if (tone === 'success') {
    return {
      bg: palette.isLight ? '#ECFDF5' : '#0E241C',
      border: palette.isLight ? '#A7F3D0' : '#14533C',
      dot: '#10B981',
      ctaBg: '#059669',
      pillText: palette.isLight ? '#065F46' : '#6EE7B7',
      text: palette.isLight ? '#064E3B' : '#A7F3D0',
      topStripe: 'linear-gradient(90deg, #10B981, #34D399)',
      topColor: '#10B981'
    };
  }
  return {
    bg: palette.softTint,
    border: palette.accentBorder,
    dot: palette.primary,
    ctaBg: palette.ctaBg,
    pillText: palette.isLight ? palette.ctaBg : palette.secondary,
    text: palette.isLight ? palette.textPrimary : palette.textSecondary,
    topStripe: `linear-gradient(90deg, ${palette.primary}, ${palette.secondary})`,
    topColor: palette.primary
  };
}

function renderEmailDocument(options = {}) {
  const {
    brandingOverride = null,
    siteOrigin: explicitOrigin = '',
    assetOrigin: explicitAssetOrigin = '',
    embedCidLogo = false,
    isPreview = false,
    scenario = 'reset',
    preheader = '',
    eyebrow = 'Security',
    tone = 'brand', // 'brand' | 'critical' | 'warning' | 'success'
    title = '',
    subtitle = '',
    greeting = '',
    paragraphs = [],
    keyValues = [],
    infoCard = null, // { iconGlyph: 'i' | '!' | 'clock', lines: [{ label, text }], text }
    callout = null, // { title, body, tone }
    codeBox = null, // { label, content }
    items = [], // [{ title, body, meta }]
    cta = null, // { label, url, showFallbackUrl }
    secondaryNote = '',
    footerLine = '',
    unsubscribeUrl = '',
    unsubscribeLabel = 'Unsubscribe from Stay in the Loop'
  } = options;

  const ctx = resolveEmailBrandConfig(brandingOverride, explicitOrigin, explicitAssetOrigin);
  const {
    palette,
    branding,
    siteOrigin,
    assetOrigin,
    logoUrl,
    proxyLogoUrl,
    proxySymbolUrl,
    localLogoPath,
    localSymbolPath,
    logoFilename,
    symbolFilename
  } = ctx;
  const toneColors = renderToneColors(tone, palette);

  const rawScenario = String(scenario || '').toLowerCase().replace(/_/g, '-');
  const safeScenario = ['reset', 'invite', 'security', 'password-changed', 'handover', 'contact', 'monitoring', 'newsletter'].includes(rawScenario)
    ? rawScenario
    : 'reset';
  const badgeFilename = `badge-${safeScenario}-${palette.assetSlug}-${palette.polarity}.png`;
  const resolvedBadge = brandAssetService.ensureBrandAssetFile(badgeFilename);
  const proxyBadgeUrl = `${assetOrigin}/api/v1/public/brand-assets/${badgeFilename}`;
  const publicBadgeUrl = `${siteOrigin}/api/v1/public/brand-assets/${badgeFilename}`;

  const canUseCidLogo = Boolean(embedCidLogo && !isPreview && branding.showLogo && localLogoPath);
  const canUseCidBadge = Boolean(embedCidLogo && !isPreview && resolvedBadge.ok && resolvedBadge.filePath);
  const canUseCidFooterSym = Boolean(embedCidLogo && !isPreview && branding.showLogo && localSymbolPath);

  const resolvedImgSrc = canUseCidLogo
    ? `cid:${BRAND_LOGO_CID}`
    : (isPreview ? proxyLogoUrl : logoUrl);
  const resolvedBadgeSrc = canUseCidBadge
    ? `cid:${HERO_BADGE_CID}`
    : (isPreview ? proxyBadgeUrl : publicBadgeUrl);
  const resolvedFooterSymSrc = canUseCidFooterSym
    ? `cid:${FOOTER_SYMBOL_CID}`
    : (isPreview ? proxySymbolUrl : `${siteOrigin}/api/v1/public/brand-assets/${symbolFilename}`);

  const attachments = [];
  if (canUseCidLogo) {
    attachments.push({
      filename: logoFilename,
      path: localLogoPath,
      cid: BRAND_LOGO_CID,
      contentDisposition: 'inline',
      contentType: 'image/png'
    });
  }
  if (canUseCidBadge) {
    attachments.push({
      filename: badgeFilename,
      path: resolvedBadge.filePath,
      cid: HERO_BADGE_CID,
      contentDisposition: 'inline',
      contentType: 'image/png'
    });
  }
  if (canUseCidFooterSym && localSymbolPath !== localLogoPath) {
    attachments.push({
      filename: symbolFilename,
      path: localSymbolPath,
      cid: FOOTER_SYMBOL_CID,
      contentDisposition: 'inline',
      contentType: 'image/png'
    });
  }

  let brandHeaderInner = '';
  if (branding.showLogo) {
    const imgWidth = branding.showWordmark ? 160 : 34;
    const imgHeight = branding.showWordmark ? 32 : 34;
    brandHeaderInner = `
      <a href="${escapeHtml(siteOrigin)}" style="text-decoration:none;display:inline-block;max-width:100%;border:0;outline:none;background-color:transparent;">
        <img data-geeooh-logo="1" data-logo-asset="${escapeHtml(logoFilename)}" src="${escapeHtml(resolvedImgSrc)}" width="${imgWidth}" height="${imgHeight}" alt="GEEOOH" style="display:block;width:${imgWidth}px;max-width:100%;height:auto;border:0;outline:none;text-decoration:none;background-color:transparent;font-family:'Sora',Inter,Arial,sans-serif;font-size:18px;font-weight:800;line-height:30px;letter-spacing:0.12em;color:${palette.textPrimary};" />
      </a>
    `;
  } else if (branding.showWordmark) {
    brandHeaderInner = `
      <a href="${escapeHtml(siteOrigin)}" style="text-decoration:none;display:inline-block;">
        <table role="presentation" cellpadding="0" cellspacing="0">
          <tr>
            <td style="width:9px;height:9px;border-radius:50%;background-color:${palette.primary};font-size:0;line-height:0;" valign="middle">&nbsp;</td>
            <td style="padding-left:8px;font-family:'Sora',Inter,Arial,sans-serif;font-size:18px;font-weight:800;letter-spacing:0.14em;color:${palette.textPrimary};" valign="middle">GEEOOH</td>
          </tr>
        </table>
      </a>
    `;
  } else {
    brandHeaderInner = `
      <a href="${escapeHtml(siteOrigin)}" style="text-decoration:none;font-family:Inter,Arial,sans-serif;font-size:15px;font-weight:700;letter-spacing:-0.01em;color:${palette.textPrimary};display:inline-block;">
        ${escapeHtml(branding.senderName)}
      </a>
    `;
  }

  const heroBadgeHtml = resolvedBadge.ok
    ? `<table role="presentation" cellpadding="0" cellspacing="0" width="100%" style="width:100%;margin:4px 0 14px;">
        <tr>
          <td align="center">
            <img src="${escapeHtml(resolvedBadgeSrc)}" width="68" height="68" alt="" style="display:block;width:68px;height:68px;border:0;outline:none;margin:0 auto;" />
          </td>
        </tr>
      </table>`
    : '';

  const safeCtaUrl = cta && cta.url ? sanitizeHref(cta.url, siteOrigin) : '';
  const ctaHtml = cta && cta.label && safeCtaUrl
    ? `<table role="presentation" cellpadding="0" cellspacing="0" width="100%" class="email-cta-table" style="width:100%;margin:20px 0 14px;">
        <tr>
          <td align="center" bgcolor="${toneColors.ctaBg}" style="border-radius:10px;background-color:${toneColors.ctaBg};">
            <a href="${escapeHtml(safeCtaUrl)}" class="email-cta-link" style="display:block;padding:13px 22px;font-family:Inter,-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Arial,sans-serif;font-size:14.5px;font-weight:600;letter-spacing:-0.01em;color:${palette.buttonText};background-color:${toneColors.ctaBg};text-decoration:none;border-radius:10px;text-align:center;">
              <span style="color:${palette.buttonText};text-decoration:none;">${escapeHtml(cta.label)} &rarr;</span>
            </a>
          </td>
        </tr>
      </table>`
    : '';

  const kvRows = Array.isArray(keyValues) ? keyValues.filter((kv) => kv && kv.label) : [];
  let compactInfoHtml = '';
  if (infoCard && (infoCard.text || (Array.isArray(infoCard.lines) && infoCard.lines.length))) {
    const iconChar = infoCard.iconGlyph === '!' ? '!' : 'i';
    const linesHtml = Array.isArray(infoCard.lines) && infoCard.lines.length
      ? infoCard.lines
          .map(
            (ln, idx) => `<div style="${idx > 0 ? 'margin-top:3px;' : ''}font-size:12.5px;line-height:1.5;color:${palette.textSecondary};overflow-wrap:anywhere;word-break:break-word;">${ln.label ? `<span style="font-weight:600;color:${palette.textPrimary};">${escapeHtml(ln.label)}:</span> ` : ''}${escapeHtml(ln.text)}</div>`
          )
          .join('')
      : `<div style="font-size:12.5px;line-height:1.5;color:${palette.textSecondary};overflow-wrap:anywhere;word-break:break-word;">${escapeHtml(infoCard.text)}</div>`;
    const isTintCard = tone === 'critical' && !palette.isLight ? false : (tone === 'critical' && infoCard.tinted);
    const infoCardBg = isTintCard ? toneColors.bg : palette.panelBg;
    const infoCardBorder = isTintCard ? toneColors.border : palette.border;
    compactInfoHtml = `<table role="presentation" cellpadding="0" cellspacing="0" width="100%" bgcolor="${infoCardBg}" style="width:100%;table-layout:fixed;margin:0 0 14px;background-color:${infoCardBg};border:1px solid ${infoCardBorder};border-radius:10px;border-collapse:separate;">
        <tr>
          <td valign="middle" bgcolor="${infoCardBg}" style="width:42px;padding:12px 0 12px 14px;vertical-align:middle;background-color:${infoCardBg};">
            <table role="presentation" cellpadding="0" cellspacing="0" bgcolor="${toneColors.bg}" style="width:24px;height:24px;border-radius:50%;background-color:${toneColors.bg};border:1px solid ${toneColors.border};">
              <tr>
                <td align="center" valign="middle" style="font-size:12px;font-weight:700;line-height:22px;color:${toneColors.pillText};text-align:center;">${iconChar}</td>
              </tr>
            </table>
          </td>
          <td valign="middle" bgcolor="${infoCardBg}" style="padding:12px 14px 12px 8px;vertical-align:middle;background-color:${infoCardBg};overflow-wrap:anywhere;word-break:break-word;">
            ${linesHtml}
          </td>
        </tr>
      </table>`;
  } else if (kvRows.length) {
    compactInfoHtml = `<table role="presentation" cellpadding="0" cellspacing="0" width="100%" bgcolor="${palette.panelBg}" class="email-kv-table" style="width:100%;table-layout:fixed;margin:14px 0;background-color:${palette.panelBg};border:1px solid ${palette.border};border-radius:10px;border-collapse:separate;">
        ${kvRows
          .map(
            (kv, idx) => `
          <tr>
            <td class="email-kv-label" bgcolor="${palette.panelBg}" style="padding:9px 14px;font-size:11px;font-weight:600;text-transform:uppercase;letter-spacing:0.04em;color:${palette.textMuted};background-color:${palette.panelBg};width:34%;vertical-align:top;overflow-wrap:anywhere;word-break:break-word;${idx < kvRows.length - 1 ? `border-bottom:1px solid ${palette.divider};` : ''}">${escapeHtml(kv.label)}</td>
            <td class="email-kv-val" bgcolor="${palette.panelBg}" style="padding:9px 14px;font-size:12.5px;font-weight:500;line-height:1.45;color:${palette.textPrimary};background-color:${palette.panelBg};vertical-align:top;overflow-wrap:anywhere;word-break:break-word;${idx < kvRows.length - 1 ? `border-bottom:1px solid ${palette.divider};` : ''}">${kv.isHtml ? kv.value : escapeHtml(kv.value)}</td>
          </tr>`
          )
          .join('')}
      </table>`;
  }

  const calloutHtml = callout && (callout.title || callout.body)
    ? (() => {
        const cTone = renderToneColors(callout.tone || tone, palette);
        return `<table role="presentation" cellpadding="0" cellspacing="0" width="100%" bgcolor="${cTone.bg}" style="width:100%;table-layout:fixed;margin:14px 0;background-color:${cTone.bg};border:1px solid ${cTone.border};border-radius:10px;border-collapse:separate;">
          <tr>
            <td bgcolor="${cTone.bg}" style="padding:13px 16px;background-color:${cTone.bg};overflow-wrap:anywhere;word-break:break-word;">
              ${callout.title ? `<div style="font-size:11.5px;font-weight:700;letter-spacing:0.02em;color:${cTone.pillText};margin-bottom:5px;"><span style="display:inline-block;width:6px;height:6px;border-radius:50%;background-color:${cTone.dot};margin-right:6px;vertical-align:middle;"></span>${escapeHtml(callout.title)}</div>` : ''}
              ${callout.body ? `<div style="font-size:13px;line-height:1.58;color:${cTone.text};white-space:pre-wrap;overflow-wrap:anywhere;word-break:break-word;">${escapeHtml(callout.body)}</div>` : ''}
            </td>
          </tr>
        </table>`;
      })()
    : '';

  const codeBoxHtml = codeBox && codeBox.content
    ? `<table role="presentation" cellpadding="0" cellspacing="0" width="100%" bgcolor="${palette.codeBg}" style="width:100%;table-layout:fixed;margin:14px 0;background-color:${palette.codeBg};border:1px solid ${palette.border};border-radius:10px;border-collapse:separate;">
        ${codeBox.label ? `<tr><td bgcolor="${palette.codeBg}" style="padding:8px 14px;background-color:${palette.codeBg};border-bottom:1px solid ${palette.divider};font-size:10.5px;font-weight:700;letter-spacing:0.05em;text-transform:uppercase;color:${palette.textMuted};">${escapeHtml(codeBox.label)}</td></tr>` : ''}
        <tr>
          <td bgcolor="${palette.codeBg}" style="padding:12px 14px;background-color:${palette.codeBg};font-family:ui-monospace,SFMono-Regular,Menlo,Monaco,Consolas,monospace;font-size:12px;line-height:1.55;color:${palette.textPrimary};white-space:pre-wrap;overflow-wrap:anywhere;word-break:break-word;">${escapeHtml(codeBox.content)}</td>
        </tr>
      </table>`
    : '';

  const itemsHtml = Array.isArray(items) && items.length
    ? `<table role="presentation" cellpadding="0" cellspacing="0" width="100%" style="margin:14px 0;border-collapse:separate;">
        ${items
          .map(
            (item, idx) => `<tr>
              <td style="${idx < items.length - 1 ? 'padding-bottom:8px;' : ''}">
                <table role="presentation" cellpadding="0" cellspacing="0" width="100%" bgcolor="${palette.panelBg}" style="background-color:${palette.panelBg};border:1px solid ${palette.border};border-radius:10px;border-collapse:separate;">
                  <tr>
                    <td bgcolor="${palette.panelBg}" style="padding:11px 14px;background-color:${palette.panelBg};">
                      <div style="font-size:11.5px;font-weight:700;color:${palette.textPrimary};margin-bottom:4px;">
                        ${escapeHtml(item.title || '')}
                        ${item.meta ? `<span style="font-weight:500;font-size:11px;color:${palette.textMuted};margin-left:6px;">${escapeHtml(item.meta)}</span>` : ''}
                      </div>
                      <div style="font-size:13px;line-height:1.55;color:${palette.textSecondary};white-space:pre-wrap;">${escapeHtml(item.body || '')}</div>
                    </td>
                  </tr>
                </table>
              </td>
            </tr>`
          )
          .join('')}
      </table>`
    : '';

  const subtleFallbackHtml = cta && cta.showFallbackUrl && safeCtaUrl
    ? `<p style="margin:2px 0 10px;font-size:11.5px;line-height:1.5;color:${palette.textMuted};text-align:center;overflow-wrap:anywhere;word-break:break-all;">
        Trouble with the button? <a href="${escapeHtml(safeCtaUrl)}" style="color:${palette.isLight ? palette.ctaBg : palette.secondary};text-decoration:underline;word-break:break-all;">Open direct link</a>
      </p>`
    : '';

  const bodyParagraphsHtml = (Array.isArray(paragraphs) ? paragraphs : [])
    .filter((p) => typeof p === 'string' && p.trim().length > 0)
    .map(
      (p) => `<p style="margin:0 0 12px;font-size:14.5px;line-height:1.62;color:${palette.textSecondary};white-space:pre-line;overflow-wrap:anywhere;word-break:break-word;">${escapeHtml(p)}</p>`
    )
    .join('');

  const safeUnsubUrl = unsubscribeUrl ? sanitizeHref(unsubscribeUrl, '') : '';
  const safeSupportMail = /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(branding.supportEmail) ? branding.supportEmail : '';
  const cleanDomain = siteOrigin.replace(/^https?:\/\//i, '');
  const footerSummary = footerLine || branding.footerText;
  const footerBrandRight = branding.tagline || cleanDomain;

  const miniLockupSymbolHtml = branding.showLogo && resolvedSymbolSrcValid(resolvedFooterSymSrc, localSymbolPath, isPreview)
    ? `<img src="${escapeHtml(resolvedFooterSymSrc)}" width="18" height="18" alt="" style="display:inline-block;width:18px;height:18px;border:0;outline:none;background-color:transparent;vertical-align:middle;margin-right:6px;" />`
    : `<span style="display:inline-block;width:7px;height:7px;border-radius:50%;background-color:${palette.primary};margin-right:6px;vertical-align:middle;"></span>`;

  const colorSchemeMeta = palette.isLight ? 'light dark' : 'dark light';
  const html = `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <meta http-equiv="Content-Type" content="text/html; charset=UTF-8" />
  ${isPreview ? '' : '<meta name="viewport" content="width=device-width, initial-scale=1.0" />'}
  <meta name="color-scheme" content="${colorSchemeMeta}" />
  <meta name="supported-color-schemes" content="${colorSchemeMeta}" />
  <title>${escapeHtml(title || 'GEEOOH')}</title>
  <style>
    :root { color-scheme: ${colorSchemeMeta}; supported-color-schemes: ${colorSchemeMeta}; }
    *, *::before, *::after { box-sizing: border-box; }
    html, body {
      width: 100% !important;
      max-width: 100% !important;
      margin: 0 !important;
      padding: 0 !important;
      overflow-x: hidden !important;
      -webkit-text-size-adjust: 100%;
      -ms-text-size-adjust: 100%;
    }
    table { max-width: 100% !important; }
    a, p, div, td, span, h1 { overflow-wrap: anywhere; word-break: break-word; }
    [data-ogsc] .email-cta-link span { color: #FFFFFF !important; }
    @media only screen and (max-width: 560px) {
      .email-outer-pad { padding: 10px 6px !important; }
      .email-shell { width: 100% !important; max-width: 100% !important; border-radius: 14px !important; }
      .email-header-pad { padding: 16px 18px !important; }
      .email-body-pad { padding: 20px 18px 18px !important; }
      .email-footer-pad { padding: 16px 18px 20px !important; }
      .email-title { font-size: 20px !important; line-height: 1.26 !important; }
      .email-header-table,
      .email-header-table > tbody,
      .email-header-table > tbody > tr { display: block !important; width: 100% !important; }
      .email-header-row { display: block !important; width: 100% !important; }
      .email-header-badge { display: block !important; width: 100% !important; text-align: left !important; padding-left: 0 !important; padding-top: 10px !important; }
      .email-kv-table,
      .email-kv-table > tbody,
      .email-kv-table > tbody > tr,
      .email-kv-label,
      .email-kv-val { display: block !important; width: 100% !important; }
      .email-kv-label { padding: 8px 14px 2px !important; border-bottom: none !important; }
      .email-kv-val { padding: 0 14px 8px !important; }
      .email-cta-link { display: block !important; width: 100% !important; padding: 13px 16px !important; }
    }
  </style>
</head>
<body bgcolor="${palette.canvasBg}" style="margin:0;padding:0;width:100%;max-width:100%;overflow-x:hidden;background-color:${palette.canvasBg};font-family:Inter,-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Arial,sans-serif;color:${palette.textPrimary};-webkit-font-smoothing:antialiased;">
  ${preheader ? `<div style="display:none;max-height:0;overflow:hidden;opacity:0;color:transparent;font-size:1px;line-height:1px;">${escapeHtml(preheader)}&nbsp;&zwnj;&nbsp;&zwnj;&nbsp;&zwnj;&nbsp;&zwnj;&nbsp;&zwnj;</div>` : ''}
  <table role="presentation" cellpadding="0" cellspacing="0" width="100%" bgcolor="${palette.canvasBg}" class="email-outer-pad" style="width:100%;max-width:100%;table-layout:fixed;background-color:${palette.canvasBg};padding:24px 12px;">
    <tr>
      <td align="center" bgcolor="${palette.canvasBg}" style="width:100%;padding:0;background-color:${palette.canvasBg};">
        <!--[if mso]><table role="presentation" cellpadding="0" cellspacing="0" width="540" align="center"><tr><td><![endif]-->
        <table role="presentation" cellpadding="0" cellspacing="0" width="100%" bgcolor="${palette.cardBg}" class="email-shell" style="width:100%;max-width:540px;table-layout:fixed;margin:0 auto;background-color:${palette.cardBg};border:1px solid ${palette.border};border-radius:16px;overflow:hidden;border-collapse:separate;">
          <!-- Sleek Top Accent Stripe -->
          <tr>
            <td bgcolor="${toneColors.topColor}" style="height:3px;background-color:${toneColors.topColor};background-image:${toneColors.topStripe};font-size:0;line-height:0;">&nbsp;</td>
          </tr>
          <!-- Compact Brand Header -->
          <tr>
            <td class="email-header-pad" bgcolor="${palette.headerBg}" style="padding:18px 26px 15px;background-color:${palette.headerBg};border-bottom:1px solid ${palette.divider};">
              <table role="presentation" cellpadding="0" cellspacing="0" width="100%" class="email-header-table" style="width:100%;">
                <tr>
                  <td align="left" valign="middle" class="email-header-row" bgcolor="${palette.headerBg}" style="vertical-align:middle;background-color:${palette.headerBg};">
                    ${brandHeaderInner}
                    ${branding.tagline ? `<div style="margin-top:5px;font-size:11px;line-height:1.35;color:${palette.textMuted};">${escapeHtml(branding.tagline)}</div>` : ''}
                  </td>
                  <td align="right" valign="middle" class="email-header-badge" bgcolor="${palette.headerBg}" style="padding-left:12px;vertical-align:middle;text-align:right;background-color:${palette.headerBg};white-space:nowrap;">
                    <span style="display:inline-block;padding:5px 11px;border-radius:999px;background-color:${toneColors.bg};border:1px solid ${toneColors.border};color:${toneColors.pillText};font-size:11px;font-weight:600;line-height:1.2;white-space:nowrap;">
                      <span style="display:inline-block;width:6px;height:6px;border-radius:50%;background-color:${toneColors.dot};margin-right:6px;vertical-align:middle;"></span>${escapeHtml(eyebrow)}
                    </span>
                  </td>
                </tr>
              </table>
            </td>
          </tr>
          <!-- Centered Hero + Concise Body -->
          <tr>
            <td class="email-body-pad" bgcolor="${palette.cardBg}" style="padding:22px 26px 18px;background-color:${palette.cardBg};">
              ${heroBadgeHtml}
              ${title ? `<h1 class="email-title" style="margin:0 0 ${subtitle ? '6px' : '18px'};font-family:'Sora',Inter,-apple-system,BlinkMacSystemFont,'Segoe UI',Arial,sans-serif;font-size:21px;line-height:1.28;letter-spacing:-0.025em;font-weight:700;color:${palette.textPrimary};text-align:center;">${escapeHtml(title)}</h1>` : ''}
              ${subtitle ? `<p style="margin:0 0 18px;font-size:13.5px;line-height:1.5;color:${palette.textMuted};text-align:center;">${escapeHtml(subtitle)}</p>` : ''}
              ${greeting ? `<p style="margin:0 0 10px;font-size:14.5px;font-weight:600;color:${palette.textPrimary};">${escapeHtml(greeting)}</p>` : ''}
              ${bodyParagraphsHtml}
              ${ctaHtml}
              ${compactInfoHtml}
              ${calloutHtml}
              ${codeBoxHtml}
              ${itemsHtml}
              ${subtleFallbackHtml}
              ${secondaryNote ? `<p style="margin:14px 0 0;font-size:12px;line-height:1.55;color:${palette.textMuted};text-align:center;">${escapeHtml(secondaryNote)}</p>` : ''}
            </td>
          </tr>
          <!-- Compact Branded Footer -->
          <tr>
            <td class="email-footer-pad" bgcolor="${palette.footerBg}" style="padding:16px 26px 20px;background-color:${palette.footerBg};border-top:1px solid ${palette.divider};text-align:center;">
              <div style="margin:0 0 6px;font-size:12px;line-height:1.45;color:${palette.textMuted};">
                ${miniLockupSymbolHtml}<span style="font-family:'Sora',Inter,Arial,sans-serif;font-weight:800;letter-spacing:0.1em;color:${palette.textPrimary};vertical-align:middle;">GEEOOH</span><span style="color:${palette.textMuted};padding:0 7px;vertical-align:middle;">|</span><span style="vertical-align:middle;">${escapeHtml(footerBrandRight)}</span>
              </div>
              <p style="margin:0;font-size:11.5px;line-height:1.5;color:${palette.textMuted};">
                ${escapeHtml(footerSummary)}${safeSupportMail ? ` &middot; <a href="mailto:${escapeHtml(safeSupportMail)}" style="color:${palette.isLight ? palette.ctaBg : palette.secondary};text-decoration:none;font-weight:600;">${escapeHtml(safeSupportMail)}</a>` : ''}
              </p>
              ${branding.supportNote ? `<p style="margin:6px 0 0;font-size:11px;line-height:1.45;color:${palette.textMuted};">${escapeHtml(branding.supportNote)}</p>` : ''}
              ${safeUnsubUrl ? `<p style="margin:8px 0 0;font-size:11px;color:${palette.textMuted};"><a href="${escapeHtml(safeUnsubUrl)}" style="color:${palette.textMuted};text-decoration:underline;">${escapeHtml(unsubscribeLabel)}</a></p>` : ''}
            </td>
          </tr>
        </table>
        <!--[if mso]></td></tr></table><![endif]-->
      </td>
    </tr>
  </table>
</body>
</html>`;

  const infoLinesText = infoCard
    ? (Array.isArray(infoCard.lines) && infoCard.lines.length
        ? infoCard.lines.map((ln) => `${ln.label ? `${ln.label}: ` : ''}${ln.text}`).join('\n')
        : infoCard.text || '')
    : '';

  const textParts = [
    `${branding.senderName}${eyebrow ? ` | ${eyebrow}` : ''}`,
    title || null,
    subtitle || null,
    '',
    greeting || null,
    ...(Array.isArray(paragraphs) ? paragraphs : []),
    cta && cta.label && safeCtaUrl ? `\n${cta.label}: ${safeCtaUrl}` : null,
    infoLinesText ? `\n${infoLinesText}` : null,
    kvRows.length ? '\n' + kvRows.map((kv) => `${kv.label}: ${kv.value}`).join('\n') : null,
    callout && (callout.title || callout.body) ? `\n[${callout.title || 'NOTE'}]\n${callout.body || ''}` : null,
    codeBox && codeBox.content ? `\n${codeBox.label ? `${codeBox.label}:\n` : ''}${codeBox.content}` : null,
    items && items.length ? '\n' + items.map((i) => `${i.title}${i.meta ? ` (${i.meta})` : ''}: ${i.body}`).join('\n\n') : null,
    secondaryNote ? `\n${secondaryNote}` : null,
    '\n---',
    footerSummary,
    safeSupportMail ? `Support: ${safeSupportMail}` : null,
    `Website: ${siteOrigin}`,
    safeUnsubUrl ? `Unsubscribe: ${safeUnsubUrl}` : null
  ];

  const safeHtml = stripUnsafeScriptsFromEmailHtml(html);
  const text = textParts.filter((p) => p !== null && p !== undefined).join('\n');

  return {
    html: safeHtml,
    text,
    attachments,
    meta: {
      configuredPolarity: palette.configuredPolarity,
      polarity: palette.polarity,
      accentSlug: palette.accentSlug,
      assetSlug: palette.assetSlug,
      siteOrigin,
      assetOrigin,
      logoFilename,
      badgeFilename,
      logoUrl,
      proxyLogoUrl,
      proxyBadgeUrl,
      resolvedImgSrc,
      cidAttached: canUseCidLogo,
      senderName: branding.senderName
    }
  };
}

function resolvedSymbolSrcValid(src, localSymbolPath, isPreview) {
  if (!src) return false;
  if (isPreview) return true;
  return Boolean(localSymbolPath || src.startsWith('http'));
}

function buildPreviewSample(scenario = 'reset', brandingOverride = null, explicitOrigin = '', options = {}) {
  const assetOrigin = options.assetOrigin || '';
  const ctx = resolveEmailBrandConfig(brandingOverride, explicitOrigin, assetOrigin);
  const origin = ctx.siteOrigin;
  const key = String(scenario || 'reset').toLowerCase();
  const isPreview = options.isPreview !== false;
  const embedCidLogo = Boolean(options.embedCidLogo);

  if (key === 'invite') {
    return renderEmailDocument({
      brandingOverride,
      siteOrigin: origin,
      assetOrigin,
      isPreview,
      embedCidLogo,
      scenario: 'invite',
      preheader: 'You have been invited to collaborate on the GEEOOH Admin Workspace.',
      eyebrow: 'Team Invite',
      tone: 'brand',
      title: 'Join the GEEOOH Admin Workspace',
      greeting: 'Hi Alex Rivera,',
      paragraphs: [
        'Ganiyu Usman invited you to join the GEEOOH Admin Workspace as an Editor. Accept your invitation below to create your password and activate your account.'
      ],
      cta: {
        label: 'Accept Invitation',
        url: `${origin}/pages/admin/login?mode=reset&token=sample-invite-token-preview`,
        showFallbackUrl: true
      },
      infoCard: {
        iconGlyph: 'i',
        lines: [
          { label: 'Role', text: 'Editor' },
          { label: 'Expires', text: 'in 24 hours (Single-use)' },
          { label: 'Account', text: 'alex.rivera@example.com' }
        ]
      },
      secondaryNote: 'Two-factor authentication via Google Authenticator is guided on first sign-in for elevated roles.',
      footerLine: 'Thank you for being part of our team.'
    });
  }

  if (key === 'handover') {
    return renderEmailDocument({
      brandingOverride,
      siteOrigin: origin,
      assetOrigin,
      isPreview,
      embedCidLogo,
      scenario: 'handover',
      preheader: 'A portfolio visitor requested live human handover in Visitor Chat.',
      eyebrow: 'Live Handover',
      tone: 'critical',
      title: 'Visitor Handover Request #4092',
      greeting: 'Hello Ganiyu,',
      paragraphs: [
        'Elena Rostova requested to speak with you directly in live portfolio chat.'
      ],
      cta: {
        label: 'Reply Live in Admin Inbox',
        url: `${origin}/pages/admin/messages`
      },
      keyValues: [
        { label: 'Visitor', value: 'Elena Rostova' },
        { label: 'Contact', value: 'elena@example.com · Website Live Chat' },
        { label: 'Source', value: `${origin}/#projects` },
        { label: 'Consent', value: 'Summary + latest message approved' }
      ],
      items: [
        {
          title: 'Elena Rostova (Visitor)',
          meta: 'Just now',
          body: 'Hi Ganiyu - we are scaling our real-time analytics platform and would love to discuss architecture consulting.'
        }
      ],
      footerLine: 'Live visitor chat notification.'
    });
  }

  if (key === 'contact') {
    return renderEmailDocument({
      brandingOverride,
      siteOrigin: origin,
      assetOrigin,
      isPreview,
      embedCidLogo,
      scenario: 'contact',
      preheader: 'Direct portfolio inquiry submitted via Contact Form.',
      eyebrow: 'Inquiry',
      tone: 'brand',
      title: 'New Portfolio Contact Message',
      greeting: 'Hello Ganiyu,',
      paragraphs: [
        'Marcus Vance submitted a new inquiry directly from your portfolio contact form.'
      ],
      cta: {
        label: 'Open Messages Inbox',
        url: `${origin}/pages/admin/messages`
      },
      keyValues: [
        { label: 'Sender', value: 'Marcus Vance' },
        { label: 'Reply Email', value: 'marcus@cloudpulse.example' },
        { label: 'Topic', value: 'Real-Time Dashboard Architecture' }
      ],
      callout: {
        title: 'Message Content',
        body: 'Looking to collaborate on a low-latency telemetry platform in Q1. Would appreciate a 20-minute intro call this week.',
        tone: 'brand'
      },
      footerLine: 'Portfolio contact notification.'
    });
  }

  if (key === 'password_changed' || key === 'password-changed') {
    return renderEmailDocument({
      brandingOverride,
      siteOrigin: origin,
      assetOrigin,
      isPreview,
      embedCidLogo,
      scenario: 'password-changed',
      preheader: 'Your GEEOOH Admin password was updated successfully.',
      eyebrow: 'Confirmed',
      tone: 'success',
      title: 'Your Password Has Been Updated',
      greeting: 'Hello Ganiyu,',
      paragraphs: [
        'Your GEEOOH Admin password has been changed and all previous active sessions were signed out automatically. You can now sign in with your new credentials.'
      ],
      cta: {
        label: 'Sign In to Admin',
        url: `${origin}/pages/admin/login`
      },
      infoCard: {
        iconGlyph: 'i',
        lines: [
          { label: 'Account', text: 'ganiyuusman43@gmail.com' },
          { label: 'Security', text: 'Previous sessions invalidated · Single-use link consumed' }
        ]
      },
      secondaryNote: "If you did not make this change, contact the workspace owner immediately.",
      footerLine: 'Automated password change confirmation.'
    });
  }

  if (key === 'security') {
    return renderEmailDocument({
      brandingOverride,
      siteOrigin: origin,
      assetOrigin,
      isPreview,
      embedCidLogo,
      scenario: 'security',
      preheader: 'Security update detected on your GEEOOH Admin account.',
      eyebrow: 'Security Alert',
      tone: 'critical',
      title: 'Account Security Notification',
      greeting: 'Hello Ganiyu,',
      paragraphs: [
        'Suspicious login activity or a critical security change was detected on your GEEOOH Admin account. If this was not you, review your account immediately.'
      ],
      cta: {
        label: 'Review Account Activity',
        url: `${origin}/pages/admin/settings`
      },
      infoCard: {
        iconGlyph: '!',
        tinted: true,
        lines: [
          { label: 'Account', text: 'ganiyuusman43@gmail.com' },
          { label: 'Status', text: 'Sessions & security credentials monitored automatically' }
        ]
      },
      footerLine: 'Stay safe. The GEEOOH Team'
    });
  }

  if (key === 'monitoring') {
    return renderEmailDocument({
      brandingOverride,
      siteOrigin: origin,
      assetOrigin,
      isPreview,
      embedCidLogo,
      scenario: 'monitoring',
      preheader: 'System Health & Error Monitoring alert detected.',
      eyebrow: 'Monitoring',
      tone: 'warning',
      title: 'Service Alert: System Health Check',
      greeting: 'Hello Ganiyu,',
      paragraphs: [
        'Automated System & Monitoring detected an issue that requires inspection.'
      ],
      cta: {
        label: 'Inspect System & Monitoring',
        url: `${origin}/pages/admin/monitoring`
      },
      keyValues: [
        { label: 'Severity', value: 'CRITICAL' },
        { label: 'Module', value: 'realtime_chat' },
        { label: 'Occurrences', value: '3' }
      ],
      codeBox: {
        label: 'Diagnostic Detail',
        content: 'WebSocket handshake probe reported elevated latency on /socket.io/.'
      },
      footerLine: 'Automated monitoring notification.'
    });
  }

  if (key === 'newsletter') {
    return renderEmailDocument({
      brandingOverride,
      siteOrigin: origin,
      assetOrigin,
      isPreview,
      embedCidLogo,
      scenario: 'newsletter',
      preheader: 'Inside the engineering decisions behind GEEOOH real-time handover & monitoring.',
      eyebrow: 'Stay in the Loop',
      tone: 'brand',
      title: 'Designing Resilient Real-Time UX',
      greeting: 'Hi there,',
      paragraphs: [
        'This week I published a new engineering breakdown on privacy-first AI-to-human chat handover and live service telemetry without bloating the stack.'
      ],
      cta: {
        label: 'Read Full Article',
        url: `${origin}/blog.html`
      },
      infoCard: {
        iconGlyph: 'i',
        text: 'Engineering notes, architecture deep dives, and new builds from GEEOOH.'
      },
      unsubscribeUrl: `${origin}/api/v1/public/newsletter/unsubscribe?token=preview`,
      footerLine: 'Stay in the Loop Newsletter.'
    });
  }

  // Default: password reset preview (matches reference Card 1)
  return renderEmailDocument({
    brandingOverride,
    siteOrigin: origin,
    assetOrigin,
    isPreview,
    embedCidLogo,
    scenario: 'reset',
    preheader: 'Single-use password reset link for your GEEOOH Admin account.',
    eyebrow: 'Security',
    tone: 'brand',
    title: 'Reset Your Password',
    greeting: 'Hello Ganiyu,',
    paragraphs: [
      'We received a request to reset your GEEOOH Admin password. Click the button below to choose a new password.'
    ],
    cta: {
      label: 'Reset Password',
      url: `${origin}/pages/admin/login?mode=reset&token=sample-reset-token-preview`,
      showFallbackUrl: true
    },
    infoCard: {
      iconGlyph: 'i',
      text: 'This link expires in 30 minutes and can only be used once.'
    },
    secondaryNote: "If you didn't request this, you can safely ignore this email.",
    footerLine: 'Automated security notification.'
  });
}

module.exports = {
  BRAND_LOGO_CID,
  HERO_BADGE_CID,
  FOOTER_SYMBOL_CID,
  escapeHtml,
  getCanonicalSiteOrigin,
  resolveEmailBrandConfig,
  renderEmailDocument,
  buildPreviewSample
};
