const DEFAULT_SITE_ORIGIN = 'https://geeoohdev.netlify.app';
const DEFAULT_OG_IMAGE_PATH = '/assets/images/og-preview.jpg?v=202612';

const ACCENT_PALETTES = {
  orange: { primary: '#FF6B00', secondary: '#FF8C42', glow: 'rgba(255,107,0,0.28)' },
  blue: { primary: '#3B82F6', secondary: '#60A5FA', glow: 'rgba(59,130,246,0.28)' },
  purple: { primary: '#8B5CF6', secondary: '#A78BFA', glow: 'rgba(139,92,246,0.28)' },
  emerald: { primary: '#10B981', secondary: '#34D399', glow: 'rgba(16,185,129,0.28)' },
  green: { primary: '#10B981', secondary: '#34D399', glow: 'rgba(16,185,129,0.28)' },
  rose: { primary: '#F43F5E', secondary: '#FB7185', glow: 'rgba(244,63,94,0.28)' },
  cyan: { primary: '#06B6D4', secondary: '#22D3EE', glow: 'rgba(6,182,212,0.28)' }
};

function escapeXml(str) {
  return String(str || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function escapeHtmlAttr(str) {
  return String(str || '')
    .replace(/&/g, '&amp;')
    .replace(/"/g, '&quot;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

function normalizeOrigin(origin) {
  const raw = String(origin || '').trim().replace(/\/+$/, '');
  if (!raw || raw === 'https://geeooh.dev' || raw === 'http://geeooh.dev' || raw === 'https://www.geeooh.dev') {
    return DEFAULT_SITE_ORIGIN;
  }
  return raw;
}

function toAbsoluteUrl(urlOrPath, origin = DEFAULT_SITE_ORIGIN) {
  const base = normalizeOrigin(origin);
  const val = String(urlOrPath || '').trim();
  if (!val) return `${base}${DEFAULT_OG_IMAGE_PATH}`;
  if (/^https?:\/\//i.test(val)) return val;
  const normalized = val.replace(/^\.\//, '/');
  return `${base}${normalized.startsWith('/') ? normalized : `/${normalized}`}`;
}

function wrapLines(text, maxChars = 34, maxLines = 3) {
  const words = String(text || '').trim().split(/\s+/).filter(Boolean);
  const lines = [];
  let cur = '';
  for (const w of words) {
    const candidate = cur ? `${cur} ${w}` : w;
    if (candidate.length <= maxChars) {
      cur = candidate;
    } else {
      if (cur) lines.push(cur);
      cur = w;
      if (lines.length >= maxLines) break;
    }
  }
  if (cur && lines.length < maxLines) lines.push(cur);
  if (lines.length === maxLines && words.join(' ').length > lines.join(' ').length) {
    lines[maxLines - 1] = lines[maxLines - 1].slice(0, Math.max(0, maxChars - 3)) + '...';
  }
  return lines;
}

function safeSvgHex(val, fallback) {
  return /^#[0-9a-fA-F]{6}$/.test(String(val || '').trim()) ? String(val).trim() : fallback;
}

function renderShareCardSvg({
  eyebrow = 'GEEOOH PORTFOLIO',
  title = 'Ganiyu Usman · Full-Stack Engineer',
  subtitle = 'Building Scalable Applications, Real-Time Systems, and Premium Digital Experiences',
  tags = [],
  metaLine = 'geeoohdev.netlify.app · Lagos, Nigeria',
  accent = 'orange',
  palette = null
}) {
  const basePal = ACCENT_PALETTES[accent] || ACCENT_PALETTES.orange;
  const pal = palette && palette.primary
    ? {
        primary: safeSvgHex(palette.primary, basePal.primary),
        secondary: safeSvgHex(palette.secondary, basePal.secondary),
        glow: basePal.glow
      }
    : basePal;
  const titleLines = wrapLines(title, 30, 3);
  const subLines = wrapLines(subtitle, 62, 2);
  const safeTags = (Array.isArray(tags) ? tags : []).filter(Boolean).slice(0, 4);

  const titleSvg = titleLines
    .map((line, i) => `<text x="80" y="${235 + i * 64}" font-family="'Space Grotesk', Inter, system-ui, sans-serif" font-size="54" font-weight="800" fill="#F8FAFC" letter-spacing="-1">${escapeXml(line)}</text>`)
    .join('\n  ');

  const subStartY = 235 + titleLines.length * 64 + 22;
  const subSvg = subLines
    .map((line, i) => `<text x="80" y="${subStartY + i * 32}" font-family="Inter, system-ui, sans-serif" font-size="24" fill="#94A3B8">${escapeXml(line)}</text>`)
    .join('\n  ');

  let chipX = 80;
  const tagsY = 505;
  const tagsSvg = safeTags
    .map((tag) => {
      const label = String(tag).slice(0, 22);
      const w = Math.max(82, label.length * 11 + 32);
      const node = `
  <rect x="${chipX}" y="${tagsY}" width="${w}" height="38" rx="19" fill="rgba(255,255,255,0.06)" stroke="${pal.primary}" stroke-opacity="0.45" />
  <text x="${chipX + w / 2}" y="${tagsY + 24}" text-anchor="middle" font-family="Inter, system-ui, sans-serif" font-size="16" font-weight="600" fill="#E2E8F0">${escapeXml(label)}</text>`;
      chipX += w + 12;
      return node;
    })
    .join('');

  return `<?xml version="1.0" encoding="UTF-8"?>
<svg xmlns="http://www.w3.org/2000/svg" width="1200" height="630" viewBox="0 0 1200 630">
  <defs>
    <linearGradient id="bgGrad" x1="0" y1="0" x2="1" y2="1">
      <stop offset="0%" stop-color="#0B0F19" />
      <stop offset="100%" stop-color="#111827" />
    </linearGradient>
    <linearGradient id="accentGrad" x1="0" y1="0" x2="1" y2="1">
      <stop offset="0%" stop-color="${pal.primary}" />
      <stop offset="100%" stop-color="${pal.secondary}" />
    </linearGradient>
    <pattern id="grid" width="48" height="48" patternUnits="userSpaceOnUse">
      <path d="M 48 0 L 0 0 0 48" fill="none" stroke="rgba(255,255,255,0.04)" stroke-width="1" />
    </pattern>
  </defs>

  <rect width="1200" height="630" fill="url(#bgGrad)" />
  <rect width="1200" height="630" fill="url(#grid)" />

  <circle cx="1040" cy="110" r="240" fill="${pal.primary}" opacity="0.16" />
  <circle cx="140" cy="560" r="200" fill="${pal.secondary}" opacity="0.10" />

  <rect x="36" y="36" width="1128" height="558" rx="28" fill="none" stroke="rgba(255,255,255,0.09)" stroke-width="1.5" />
  <rect x="80" y="92" width="6" height="36" rx="3" fill="url(#accentGrad)" />
  <text x="102" y="117" font-family="Inter, system-ui, sans-serif" font-size="18" font-weight="700" letter-spacing="3" fill="${pal.primary}">${escapeXml(eyebrow.toUpperCase())}</text>

  <g transform="translate(1030, 82)">
    <rect width="88" height="44" rx="22" fill="url(#accentGrad)" />
    <text x="44" y="29" text-anchor="middle" font-family="'Space Grotesk', Arial, sans-serif" font-size="18" font-weight="800" fill="#FFFFFF">GEEOOH</text>
  </g>

  ${titleSvg}
  ${subSvg}
  ${tagsSvg}

  <line x1="80" y1="564" x2="1120" y2="564" stroke="rgba(255,255,255,0.08)" stroke-width="1" />
  <text x="80" y="592" font-family="Inter, system-ui, sans-serif" font-size="16" font-weight="600" fill="#94A3B8">${escapeXml(metaLine)}</text>
  <text x="1120" y="592" text-anchor="end" font-family="Inter, system-ui, sans-serif" font-size="16" font-weight="700" fill="${pal.secondary}">Ganiyu Usman · Full-Stack Software Engineer</text>
</svg>`;
}

const fs = require('fs');
const path = require('path');

const DEFAULT_LOGO_PATH = '/assets/images/apple-touch-icon.png';

function inferImageMime(imgUrl) {
  const clean = String(imgUrl || '').split('?')[0].toLowerCase();
  if (clean.endsWith('.png')) return 'image/png';
  if (clean.endsWith('.webp')) return 'image/webp';
  return 'image/jpeg';
}

function resolveReachableSocialImage(rawImage, fallbackPath = DEFAULT_OG_IMAGE_PATH) {
  const val = String(rawImage || '').trim();
  if (!val) return fallbackPath;
  if (/\.svg(?:$|\?)/i.test(val) || /^data:/i.test(val)) return fallbackPath;
  // Local /uploads/* paths can be missing on ephemeral hosts or dev clones; verify on disk before using as og:image
  if (/^\/?uploads\//i.test(val)) {
    const cleanRel = val.split('?')[0].replace(/^\/+/, '');
    const rootCandidate = path.resolve(__dirname, '../..', cleanRel);
    const backendCandidate = path.resolve(__dirname, '..', cleanRel);
    if (!fs.existsSync(rootCandidate) && !fs.existsSync(backendCandidate)) {
      return fallbackPath;
    }
  }
  return val;
}

function injectHtmlMeta(html, meta = {}) {
  let out = String(html || '');
  const origin = normalizeOrigin(meta.origin || DEFAULT_SITE_ORIGIN);
  const title = escapeHtmlAttr(meta.title || 'Ganiyu Usman · GEEOOH');
  const desc = escapeHtmlAttr(meta.description || 'Full-stack developer crafting fast, scalable web apps.');
  const url = escapeHtmlAttr(meta.url || origin);
  const fallbackRaster = toAbsoluteUrl(DEFAULT_OG_IMAGE_PATH, origin);
  const resolvedInput = resolveReachableSocialImage(meta.image, DEFAULT_OG_IMAGE_PATH);
  const rawImage = toAbsoluteUrl(resolvedInput, origin);
  const isSvgOrDataPrimary = /\.svg(?:$|\?)/i.test(rawImage) || /^data:/i.test(rawImage);
  // Social scrapers (WhatsApp, iMessage, LinkedIn, X) require a clean raster image (<600 KB) and ignore SVG.
  let chosenImg = isSvgOrDataPrimary ? fallbackRaster : rawImage;
  if (/\/assets\/images\/og-preview\.jpg(?:$|\?)/i.test(chosenImg) && !chosenImg.includes('v=')) {
    chosenImg = fallbackRaster;
  }
  const primarySocialImg = escapeHtmlAttr(chosenImg);
  const logoUrl = escapeHtmlAttr(toAbsoluteUrl(DEFAULT_LOGO_PATH, origin));
  const isDefaultBrandCard = /\/assets\/images\/og-preview\.jpg/i.test(chosenImg);
  const imgMime = inferImageMime(chosenImg);
  const imgWidth = meta.imageWidth || (isDefaultBrandCard ? 1200 : '');
  const imgHeight = meta.imageHeight || (isDefaultBrandCard ? 630 : '');
  const imageAlt = escapeHtmlAttr(meta.imageAlt || meta.title || 'Ganiyu Usman · GEEOOH Portfolio');
  const siteName = escapeHtmlAttr(meta.siteName || 'GEEOOH');
  const type = escapeHtmlAttr(meta.type || 'website');
  const isHttpsImg = /^https:\/\//i.test(chosenImg);

  if (/<title>[\s\S]*?<\/title>/i.test(out)) {
    out = out.replace(/<title>[\s\S]*?<\/title>/i, `<title>${title}</title>`);
  }

  // Remove existing Open Graph, Twitter Card, canonical, and JSON-LD tags cleanly so they sit near the top of <head> without duplicates
  out = out.replace(/[ \t]*<!--\s*(?:Open Graph|Twitter Card)\s*-->[ \t]*\r?\n?/gi, '');
  out = out.replace(/[ \t]*<meta\s+[^>]*property=["']og:(?:site_name|type|url|title|description|logo|image(?::secure_url|:url|:type|:alt|:width|:height)?)["'][^>]*>[ \t]*\r?\n?/gi, '');
  out = out.replace(/[ \t]*<meta\s+[^>]*(?:name|property)=["']twitter:(?:card|url|title|description|image(?::alt)?)["'][^>]*>[ \t]*\r?\n?/gi, '');
  out = out.replace(/[ \t]*<link\s+rel=["']canonical["'][^>]*>[ \t]*\r?\n?/gi, '');
  out = out.replace(/[ \t]*<script[^>]*id=["']geeooh-ld-json["'][^>]*>[\s\S]*?<\/script>[ \t]*\r?\n?/gi, '');

  const descRx = /<meta\s+[^>]*name=["']description["'][^>]*>/i;
  const descTag = `<meta name="description" content="${desc}" />`;
  if (descRx.test(out)) {
    let replacedDesc = false;
    out = out.replace(descRx, () => {
      if (replacedDesc) return '';
      replacedDesc = true;
      return descTag;
    });
  } else {
    out = out.replace(/<head[^>]*>/i, (m) => `${m}\n  ${descTag}`);
  }

  const socialHeadBlock = [
    `  <!-- Open Graph -->`,
    `  <meta property="og:site_name" content="${siteName}" />`,
    `  <meta property="og:type" content="${type}" />`,
    `  <meta property="og:url" content="${url}" />`,
    `  <meta property="og:title" content="${title}" />`,
    `  <meta property="og:description" content="${desc}" />`,
    `  <meta property="og:logo" content="${logoUrl}" />`,
    `  <meta property="og:image" content="${primarySocialImg}" />`,
    isHttpsImg ? `  <meta property="og:image:secure_url" content="${primarySocialImg}" />` : '',
    `  <meta property="og:image:type" content="${imgMime}" />`,
    imgWidth ? `  <meta property="og:image:width" content="${imgWidth}" />` : '',
    imgHeight ? `  <meta property="og:image:height" content="${imgHeight}" />` : '',
    `  <meta property="og:image:alt" content="${imageAlt}" />`,
    `  <!-- Twitter Card -->`,
    `  <meta name="twitter:card" content="summary_large_image" />`,
    `  <meta name="twitter:url" content="${url}" />`,
    `  <meta name="twitter:title" content="${title}" />`,
    `  <meta name="twitter:description" content="${desc}" />`,
    `  <meta name="twitter:image" content="${primarySocialImg}" />`,
    `  <meta name="twitter:image:alt" content="${imageAlt}" />`,
    `  <link rel="canonical" href="${url}" />`
  ].filter(Boolean).join('\n');

  // Insert early in <head> (immediately after <meta name="description"> or <title>) so crawlers with early byte cutoffs always see OG/Twitter tags
  if (/<meta\s+name=["']author["'][^>]*>/i.test(out)) {
    out = out.replace(/(<meta\s+name=["']author["'][^>]*>)/i, `$1\n${socialHeadBlock}`);
  } else if (descRx.test(out)) {
    out = out.replace(descRx, (m) => `${m}\n${socialHeadBlock}`);
  } else {
    out = out.replace(/<\/head>/i, `${socialHeadBlock}\n</head>`);
  }

  if (meta.jsonLd) {
    const safeJson = JSON.stringify(meta.jsonLd).replace(/</g, '\\u003c');
    out = out.replace(/<\/head>/i, `  <script id="geeooh-ld-json" type="application/ld+json">${safeJson}</script>\n</head>`);
  }

  return out;
}

module.exports = {
  DEFAULT_SITE_ORIGIN,
  DEFAULT_OG_IMAGE_PATH,
  DEFAULT_LOGO_PATH,
  normalizeOrigin,
  toAbsoluteUrl,
  resolveReachableSocialImage,
  renderShareCardSvg,
  injectHtmlMeta
};
