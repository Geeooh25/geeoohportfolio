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

function inferImageMime(imgUrl) {
  const clean = String(imgUrl || '').split('?')[0].toLowerCase();
  if (clean.endsWith('.png')) return 'image/png';
  if (clean.endsWith('.webp')) return 'image/webp';
  return 'image/jpeg';
}

function injectHtmlMeta(html, meta = {}) {
  let out = String(html || '');
  const origin = normalizeOrigin(meta.origin || DEFAULT_SITE_ORIGIN);
  const title = escapeHtmlAttr(meta.title || 'Ganiyu Usman · GEEOOH');
  const desc = escapeHtmlAttr(meta.description || 'Full-stack developer crafting fast, scalable web apps.');
  const url = escapeHtmlAttr(meta.url || origin);
  const fallbackRaster = toAbsoluteUrl(DEFAULT_OG_IMAGE_PATH, origin);
  const rawImage = toAbsoluteUrl(meta.image || DEFAULT_OG_IMAGE_PATH, origin);
  const isSvgOrDataPrimary = /\.svg(?:$|\?)/i.test(rawImage) || /^data:/i.test(rawImage);
  // Social scrapers (WhatsApp, iMessage, LinkedIn, X) require a single clean raster image (<600 KB) and ignore or fail on SVG.
  let chosenImg = isSvgOrDataPrimary ? fallbackRaster : rawImage;
  if (/\/assets\/images\/og-preview\.jpg(?:$|\?)/i.test(chosenImg) && !chosenImg.includes('v=')) {
    chosenImg = fallbackRaster;
  }
  const primarySocialImg = escapeHtmlAttr(chosenImg);
  const isDefaultBrandCard = /\/assets\/images\/og-preview\.jpg/i.test(chosenImg);
  const imgMime = inferImageMime(chosenImg);
  const imgWidth = meta.imageWidth || (isDefaultBrandCard ? 1200 : '');
  const imgHeight = meta.imageHeight || (isDefaultBrandCard ? 630 : '');
  const imageAlt = escapeHtmlAttr(meta.imageAlt || meta.title || 'Ganiyu Usman · GEEOOH Portfolio');
  const siteName = escapeHtmlAttr(meta.siteName || 'GEEOOH');
  const type = escapeHtmlAttr(meta.type || 'website');

  if (/<title>[\s\S]*?<\/title>/i.test(out)) {
    out = out.replace(/<title>[\s\S]*?<\/title>/i, `<title>${title}</title>`);
  }

  // Strip existing og:image* tags (including secure_url/type/width/height/alt) before upserting cleanly
  out = out.replace(/[ \t]*<meta\s+[^>]*property=["']og:image(?::secure_url|:url|:type|:alt|:width|:height)?["'][^>]*>[ \t]*\r?\n?/gi, '');
  out = out.replace(/[ \t]*<script[^>]*id=["']geeooh-ld-json["'][^>]*>[\s\S]*?<\/script>[ \t]*\r?\n?/gi, '');

  const upsertMeta = (attr, key, val) => {
    const rx = new RegExp(`<meta\\s+[^>]*${attr}=["']${key.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}["'][^>]*>`, 'gi');
    const tag = `<meta ${attr}="${key}" content="${val}" />`;
    if (rx.test(out)) {
      let replaced = false;
      out = out.replace(rx, () => {
        if (replaced) return '';
        replaced = true;
        return tag;
      });
    } else {
      out = out.replace(/<\/head>/i, `  ${tag}\n</head>`);
    }
  };

  upsertMeta('name', 'description', desc);
  upsertMeta('property', 'og:site_name', siteName);
  upsertMeta('property', 'og:type', type);
  upsertMeta('property', 'og:url', url);
  upsertMeta('property', 'og:title', title);
  upsertMeta('property', 'og:description', desc);
  upsertMeta('name', 'twitter:card', 'summary_large_image');
  upsertMeta('property', 'twitter:card', 'summary_large_image');
  upsertMeta('property', 'twitter:url', url);
  upsertMeta('property', 'twitter:title', title);
  upsertMeta('property', 'twitter:description', desc);
  upsertMeta('property', 'twitter:image', primarySocialImg);
  upsertMeta('name', 'twitter:image', primarySocialImg);
  upsertMeta('name', 'twitter:image:alt', imageAlt);

  const imageMetaLines = [
    `  <meta property="og:image" content="${primarySocialImg}" />`,
    `  <meta property="og:image:secure_url" content="${primarySocialImg}" />`,
    `  <meta property="og:image:type" content="${imgMime}" />`,
    imgWidth ? `  <meta property="og:image:width" content="${imgWidth}" />` : '',
    imgHeight ? `  <meta property="og:image:height" content="${imgHeight}" />` : '',
    `  <meta property="og:image:alt" content="${imageAlt}" />`
  ].filter(Boolean).join('\n');
  out = out.replace(/<\/head>/i, `${imageMetaLines}\n</head>`);

  if (/<link\s+rel=["']canonical["'][^>]*>/i.test(out)) {
    out = out.replace(/<link\s+rel=["']canonical["'][^>]*>/i, `<link rel="canonical" href="${url}" />`);
  } else {
    out = out.replace(/<\/head>/i, `  <link rel="canonical" href="${url}" />\n</head>`);
  }

  if (meta.jsonLd) {
    const safeJson = JSON.stringify(meta.jsonLd).replace(/</g, '\\u003c');
    out = out.replace(/<\/head>/i, `  <script id="geeooh-ld-json" type="application/ld+json">${safeJson}</script>\n</head>`);
  }

  return out;
}

module.exports = {
  DEFAULT_SITE_ORIGIN,
  normalizeOrigin,
  toAbsoluteUrl,
  renderShareCardSvg,
  injectHtmlMeta
};
