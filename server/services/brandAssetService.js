const fs = require('fs');
const path = require('path');
const zlib = require('zlib');
const crypto = require('crypto');
const cmsStore = require('./cmsStoreService');

const ROOT_DIR = path.resolve(__dirname, '../..');
const CANONICAL_SYMBOL_SVG_PATHS = [
  path.join(ROOT_DIR, 'assets/images/geeooh-symbol.svg'),
  path.join(__dirname, '../assets/images/geeooh-symbol.svg'),
  path.join(ROOT_DIR, 'dist/assets/images/geeooh-symbol.svg')
];

const CACHE_DIRS = [
  path.join(ROOT_DIR, 'assets/images/email'),
  path.join(__dirname, '../assets/images/email')
];

const DIST_EMAIL_DIR = path.join(ROOT_DIR, 'dist/assets/images/email');
const ASSET_GENERATOR_VERSION = '4.0.0';

// Fallback canonical paths from /assets/images/geeooh-symbol.svg (viewBox 0 0 100 100)
const FALLBACK_SYMBOL_PATHS = [
  'M 70.85 21.89 C 68.10 23.60 65.10 25.50 61.75 28.45 C 54.40 24.10 42.20 24.40 34.40 31.10 C 25.15 39.89 25.43 49.03 28.47 56.51 L 20.16 62.05 C 17.12 58.45 16.01 51.25 16.01 47.92 C 16.01 31.30 30.96 15.52 51.04 15.52 C 57.83 15.52 65.17 18.01 70.85 21.89 Z',
  'M 34.57 62.60 C 39.55 68.14 48.41 68.97 55.48 68.97 C 52.29 72.43 49.80 76.59 46.75 79.91 C 37.47 79.22 30.69 74.79 24.04 68.42 L 32.90 62.60 Z',
  'M 15.45 54.02 C 11.30 59.28 8.81 65.09 9.08 66.76 C 9.92 67.86 12.41 68.70 20.72 63.71 C 31.80 57.06 40.94 49.58 50.63 42.66 L 87.74 42.66 L 71.40 68.28 C 66.97 75.07 56.17 79.22 45.37 84.48 L 72.51 50.14 L 49.80 50.14 C 44.54 50.97 30.96 60.94 16.29 68.42 C 9.36 71.74 6.04 72.30 5.21 70.63 C 4.10 68.14 7.42 62.05 15.45 54.02 Z',
  'M 76.66 20.23 C 87.47 17.73 95.77 16.07 94.94 21.61 C 95.22 24.66 89.96 31.86 76.66 39.61 L 66.42 39.61 C 83.31 30.89 90.79 23.55 89.68 20.78 C 89.13 19.12 84.97 19.12 76.66 20.23 Z'
];

// Canonical Sora Bold (700) UPEM=1000 TrueType glyph outlines (matching /assets/js/brand-export.js)
const WORDMARK_GLYPHS = {
  G: {
    advance: 833,
    bbox: [43, -19, 809, 752],
    d: 'M428 19 Q330 19 257 -13.5 Q184 -46 136.5 -101 Q89 -156 66 -223 Q43 -290 43 -357 L43 -379 Q43 -448 66 -514 Q89 -580 135.5 -634 Q182 -688 251.5 -720 Q321 -752 412 -752 Q511 -752 587 -715.5 Q663 -679 709 -614.5 Q755 -550 762 -465 L598 -465 Q592 -505 566.5 -535 Q541 -565 501.5 -582 Q462 -599 412 -599 Q364 -599 326.5 -582 Q289 -565 262.5 -534 Q236 -503 222.5 -460.5 Q209 -418 209 -367 Q209 -314 223.5 -270.5 Q238 -227 266 -195.5 Q294 -164 335.5 -147 Q377 -130 428 -130 Q496 -130 546 -158 Q596 -186 618 -232 L598 -120 L598 -294 L749 -294 L749 -138 Q702 -62 619.5 -21.5 Q537 19 428 19 Z M407 -262 L407 -380 L809 -380 L809 -262 L407 -262 Z'
  },
  E: {
    advance: 594,
    bbox: [82, 0, 541, 730],
    d: 'M82 0 L82 -730 L242 -730 L242 0 L82 0 Z M222 0 L222 -136 L541 -136 L541 0 L222 0 Z M222 -303 L222 -439 L518 -439 L518 -303 L222 -303 Z M222 -594 L222 -730 L534 -730 L534 -594 L222 -594 Z'
  },
  O: {
    advance: 864,
    bbox: [43, -19, 822, 752],
    d: 'M432 19 Q333 19 259.5 -15.5 Q186 -50 138 -106.5 Q90 -163 66.5 -229 Q43 -295 43 -356 L43 -378 Q43 -446 67.5 -512.5 Q92 -579 141 -633 Q190 -687 263 -719.5 Q336 -752 432 -752 Q528 -752 601 -719.5 Q674 -687 723 -633 Q772 -579 797 -512.5 Q822 -446 822 -378 L822 -356 Q822 -295 798 -229 Q774 -163 726 -106.5 Q678 -50 604.5 -15.5 Q531 19 432 19 Z M432 -134 Q484 -134 525.5 -152 Q567 -170 596.5 -202 Q626 -234 641 -276 Q656 -318 656 -366 Q656 -417 640.5 -459.5 Q625 -502 595.5 -533.5 Q566 -565 525 -582 Q484 -599 432 -599 Q380 -599 339 -582 Q298 -565 268.5 -533.5 Q239 -502 224 -459.5 Q209 -417 209 -366 Q209 -318 224 -276 Q239 -234 268.5 -202 Q298 -170 339 -152 Q380 -134 432 -134 Z'
  },
  H: {
    advance: 800,
    bbox: [82, 0, 718, 730],
    d: 'M554 0 L554 -730 L718 -730 L718 0 L554 0 Z M82 0 L82 -730 L246 -730 L246 0 L82 0 Z M217 -295 L217 -439 L583 -439 L583 -295 L217 -295 Z'
  }
};

const WORDMARK_TEXT = ['G', 'E', 'E', 'O', 'O', 'H'];
const WORDMARK_UPEM = 1000;
const WORDMARK_TRACKING = 100;

const BUILTIN_ACCENTS = {
  orange: { slug: 'orange', primary: '#FF6B00', secondary: '#FF8C42' },
  blue: { slug: 'blue', primary: '#3B82F6', secondary: '#60A5FA' },
  purple: { slug: 'purple', primary: '#8B5CF6', secondary: '#A78BFA' },
  emerald: { slug: 'emerald', primary: '#10B981', secondary: '#34D399' },
  rose: { slug: 'rose', primary: '#F43F5E', secondary: '#FB7185' },
  cyan: { slug: 'cyan', primary: '#06B6D4', secondary: '#22D3EE' }
};

const BADGE_SCENARIOS = new Set([
  'reset',
  'invite',
  'security',
  'password-changed',
  'handover',
  'contact',
  'monitoring',
  'newsletter'
]);

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let i = 0; i < 256; i++) {
    let c = i;
    for (let k = 0; k < 8; k++) {
      c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    table[i] = c >>> 0;
  }
  return table;
})();

function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  }
  return (c ^ 0xffffffff) >>> 0;
}

function pngChunk(type, data) {
  const typeBuf = Buffer.from(type, 'ascii');
  const lenBuf = Buffer.alloc(4);
  lenBuf.writeUInt32BE(data.length, 0);
  const crcBuf = Buffer.alloc(4);
  const combined = Buffer.concat([typeBuf, data]);
  crcBuf.writeUInt32BE(crc32(combined), 0);
  return Buffer.concat([lenBuf, combined, crcBuf]);
}

function encodeRgbaPng(width, height, rgba) {
  const stride = width * 4;
  const raw = Buffer.alloc((stride + 1) * height);
  for (let y = 0; y < height; y++) {
    const rowStart = y * (stride + 1);
    raw[rowStart] = 0; // filter type 0 (None)
    rgba.copy(raw, rowStart + 1, y * stride, (y + 1) * stride);
  }

  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // RGBA
  ihdr[10] = 0;
  ihdr[11] = 0;
  ihdr[12] = 0;

  const idat = zlib.deflateSync(raw, { level: 9 });
  return Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    pngChunk('IHDR', ihdr),
    pngChunk('IDAT', idat),
    pngChunk('IEND', Buffer.alloc(0))
  ]);
}

function parseHexColor(hex, fallback = '#FF6B00') {
  const clean = /^#[0-9a-fA-F]{6}$/.test(String(hex || '').trim())
    ? String(hex).trim()
    : fallback;
  return {
    hex: clean.toUpperCase(),
    r: parseInt(clean.slice(1, 3), 16),
    g: parseInt(clean.slice(3, 5), 16),
    b: parseInt(clean.slice(5, 7), 16)
  };
}

function relativeLuminance({ r, g, b }) {
  const toLin = (c) => {
    const s = c / 255;
    return s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
  };
  return 0.2126 * toLin(r) + 0.7152 * toLin(g) + 0.0722 * toLin(b);
}

function contrastRatio(rgbA, rgbB) {
  const l1 = relativeLuminance(rgbA);
  const l2 = relativeLuminance(rgbB);
  const hi = Math.max(l1, l2);
  const lo = Math.min(l1, l2);
  return (hi + 0.05) / (lo + 0.05);
}

function mixRgb(rgbA, rgbB, t) {
  const clamp = (n) => Math.max(0, Math.min(255, Math.round(n)));
  return {
    r: clamp(rgbA.r + (rgbB.r - rgbA.r) * t),
    g: clamp(rgbA.g + (rgbB.g - rgbA.g) * t),
    b: clamp(rgbA.b + (rgbB.b - rgbA.b) * t)
  };
}

function ensureVisibleAccentRgb(rawHex, polarity) {
  let rgb = parseHexColor(rawHex, '#FF6B00');
  const backdrop = polarity === 'light'
    ? parseHexColor('#FFFFFF')
    : parseHexColor('#111621');
  const target = polarity === 'light'
    ? parseHexColor('#0F172A')
    : parseHexColor('#F8FAFC');

  let ratio = contrastRatio(rgb, backdrop);
  let step = 0;
  while (ratio < 2.6 && step < 8) {
    rgb = mixRgb(rgb, target, 0.2);
    ratio = contrastRatio(rgb, backdrop);
    step++;
  }
  return rgb;
}

function parseSvgPathData(d) {
  const tokens = String(d || '').match(/[a-zA-Z]|[-+]?(?:\d*\.\d+|\d+\.?)(?:[eE][-+]?\d+)?/g) || [];
  const subpaths = [];
  let idx = 0;
  let cmd = '';
  let cx = 0;
  let cy = 0;
  let sx = 0;
  let sy = 0;
  let current = [];

  const nextNum = () => Number(tokens[idx++]);
  const isNum = () => idx < tokens.length && !/^[a-zA-Z]$/.test(tokens[idx]);

  const flushSubpath = (closed = false) => {
    if (current.length >= 2) {
      if (closed) {
        const last = current[current.length - 1];
        if (Math.hypot(last[0] - sx, last[1] - sy) > 1e-4) {
          current.push([sx, sy]);
        }
      }
      subpaths.push(current);
    }
    current = [];
  };

  while (idx < tokens.length) {
    if (/^[a-zA-Z]$/.test(tokens[idx])) {
      cmd = tokens[idx++];
    } else if (!cmd) {
      idx++;
      continue;
    }

    const upper = cmd.toUpperCase();
    const rel = cmd !== upper;

    if (upper === 'Z') {
      cx = sx;
      cy = sy;
      flushSubpath(true);
      cmd = '';
      continue;
    }

    if (upper === 'M') {
      let first = true;
      while (isNum()) {
        const x = nextNum() + (rel ? cx : 0);
        const y = nextNum() + (rel ? cy : 0);
        if (first) {
          flushSubpath(false);
          sx = x;
          sy = y;
          current = [[x, y]];
          first = false;
          cmd = rel ? 'l' : 'L';
        } else {
          current.push([x, y]);
        }
        cx = x;
        cy = y;
      }
      continue;
    }

    if (upper === 'L') {
      while (isNum()) {
        const x = nextNum() + (rel ? cx : 0);
        const y = nextNum() + (rel ? cy : 0);
        current.push([x, y]);
        cx = x;
        cy = y;
      }
      continue;
    }

    if (upper === 'H') {
      while (isNum()) {
        const x = nextNum() + (rel ? cx : 0);
        current.push([x, cy]);
        cx = x;
      }
      continue;
    }

    if (upper === 'V') {
      while (isNum()) {
        const y = nextNum() + (rel ? cy : 0);
        current.push([cx, y]);
        cy = y;
      }
      continue;
    }

    if (upper === 'Q') {
      while (isNum()) {
        const x1 = nextNum() + (rel ? cx : 0);
        const y1 = nextNum() + (rel ? cy : 0);
        const x = nextNum() + (rel ? cx : 0);
        const y = nextNum() + (rel ? cy : 0);
        const steps = 14;
        const x0 = cx;
        const y0 = cy;
        for (let s = 1; s <= steps; s++) {
          const t = s / steps;
          const mt = 1 - t;
          const px = mt * mt * x0 + 2 * mt * t * x1 + t * t * x;
          const py = mt * mt * y0 + 2 * mt * t * y1 + t * t * y;
          current.push([px, py]);
        }
        cx = x;
        cy = y;
      }
      continue;
    }

    if (upper === 'C') {
      while (isNum()) {
        const x1 = nextNum() + (rel ? cx : 0);
        const y1 = nextNum() + (rel ? cy : 0);
        const x2 = nextNum() + (rel ? cx : 0);
        const y2 = nextNum() + (rel ? cy : 0);
        const x = nextNum() + (rel ? cx : 0);
        const y = nextNum() + (rel ? cy : 0);
        const steps = 18;
        const x0 = cx;
        const y0 = cy;
        for (let s = 1; s <= steps; s++) {
          const t = s / steps;
          const mt = 1 - t;
          const px =
            mt * mt * mt * x0 +
            3 * mt * mt * t * x1 +
            3 * mt * t * t * x2 +
            t * t * t * x;
          const py =
            mt * mt * mt * y0 +
            3 * mt * mt * t * y1 +
            3 * mt * t * t * y2 +
            t * t * t * y;
          current.push([px, py]);
        }
        cx = x;
        cy = y;
      }
      continue;
    }

    // Skip unsupported commands cleanly without infinite loops
    if (isNum()) nextNum();
  }
  flushSubpath(false);
  return subpaths;
}

function readCanonicalSymbolSource() {
  for (const filePath of CANONICAL_SYMBOL_SVG_PATHS) {
    try {
      if (!fs.existsSync(filePath)) continue;
      const stat = fs.statSync(filePath);
      const raw = fs.readFileSync(filePath, 'utf8');
      const matches = [...raw.matchAll(/<path[^>]*\sd="([^"]+)"/gi)].map((m) => m[1]).filter(Boolean);
      if (matches.length) {
        return {
          filePath,
          mtimeMs: Math.round(stat.mtimeMs || 0),
          hash: crypto.createHash('sha1').update(matches.join('|')).digest('hex').slice(0, 12),
          paths: matches
        };
      }
    } catch (_) {}
  }
  return {
    filePath: 'embedded-fallback',
    mtimeMs: 0,
    hash: crypto.createHash('sha1').update(FALLBACK_SYMBOL_PATHS.join('|')).digest('hex').slice(0, 12),
    paths: FALLBACK_SYMBOL_PATHS
  };
}

function createSupersampledCanvas(outW, outH, ss = 3) {
  const hiW = outW * ss;
  const hiH = outH * ss;
  const buf = Buffer.alloc(hiW * hiH * 4, 0);

  const blendPixel = (x, y, r, g, b, a = 255) => {
    if (x < 0 || y < 0 || x >= hiW || y >= hiH || a <= 0) return;
    const idx = (y * hiW + x) * 4;
    if (a >= 255) {
      buf[idx] = r;
      buf[idx + 1] = g;
      buf[idx + 2] = b;
      buf[idx + 3] = 255;
      return;
    }
    const srcA = a / 255;
    const dstA = buf[idx + 3] / 255;
    const outA = srcA + dstA * (1 - srcA);
    if (outA <= 0) return;
    buf[idx] = Math.round((r * srcA + buf[idx] * dstA * (1 - srcA)) / outA);
    buf[idx + 1] = Math.round((g * srcA + buf[idx + 1] * dstA * (1 - srcA)) / outA);
    buf[idx + 2] = Math.round((b * srcA + buf[idx + 2] * dstA * (1 - srcA)) / outA);
    buf[idx + 3] = Math.round(outA * 255);
  };

  const fillPolygons = (subpaths, transformPt, rgb, alpha = 255, rule = 'nonzero') => {
    const transformed = subpaths
      .map((pts) => pts.map(([px, py]) => transformPt(px, py)))
      .filter((pts) => pts.length >= 2);
    if (!transformed.length) return;

    let minY = Infinity;
    let maxY = -Infinity;
    for (const poly of transformed) {
      for (const [, py] of poly) {
        if (py < minY) minY = py;
        if (py > maxY) maxY = py;
      }
    }
    const y0 = Math.max(0, Math.floor(minY));
    const y1 = Math.min(hiH - 1, Math.ceil(maxY));

    for (let y = y0; y <= y1; y++) {
      const scanY = y + 0.5;
      const crossings = [];
      for (const poly of transformed) {
        for (let i = 0; i < poly.length; i++) {
          const [x1, y1p] = poly[i];
          const [x2, y2p] = poly[(i + 1) % poly.length];
          if ((y1p <= scanY && y2p > scanY) || (y2p <= scanY && y1p > scanY)) {
            const t = (scanY - y1p) / (y2p - y1p);
            const ix = x1 + t * (x2 - x1);
            const dir = y2p > y1p ? 1 : -1;
            crossings.push({ x: ix, dir });
          }
        }
      }
      if (!crossings.length) continue;
      crossings.sort((a, b) => a.x - b.x);

      if (rule === 'evenodd') {
        for (let i = 0; i + 1 < crossings.length; i += 2) {
          const xs = Math.max(0, Math.ceil(crossings[i].x - 0.5));
          const xe = Math.min(hiW - 1, Math.floor(crossings[i + 1].x - 0.5));
          for (let x = xs; x <= xe; x++) {
            blendPixel(x, y, rgb.r, rgb.g, rgb.b, alpha);
          }
        }
      } else {
        let winding = 0;
        let spanStart = 0;
        for (let i = 0; i < crossings.length; i++) {
          const prevWinding = winding;
          winding += crossings[i].dir;
          if (prevWinding === 0 && winding !== 0) {
            spanStart = crossings[i].x;
          } else if (prevWinding !== 0 && winding === 0) {
            const xs = Math.max(0, Math.ceil(spanStart - 0.5));
            const xe = Math.min(hiW - 1, Math.floor(crossings[i].x - 0.5));
            for (let x = xs; x <= xe; x++) {
              blendPixel(x, y, rgb.r, rgb.g, rgb.b, alpha);
            }
          }
        }
      }
    }
  };

  const fillCircle = (cx, cy, radius, rgb, alpha = 255) => {
    const cxH = cx * ss;
    const cyH = cy * ss;
    const rH = radius * ss;
    const rSq = rH * rH;
    const y0 = Math.max(0, Math.floor(cyH - rH - 1));
    const y1 = Math.min(hiH - 1, Math.ceil(cyH + rH + 1));
    const x0 = Math.max(0, Math.floor(cxH - rH - 1));
    const x1 = Math.min(hiW - 1, Math.ceil(cxH + rH + 1));
    for (let y = y0; y <= y1; y++) {
      const dy = y + 0.5 - cyH;
      for (let x = x0; x <= x1; x++) {
        const dx = x + 0.5 - cxH;
        if (dx * dx + dy * dy <= rSq) {
          blendPixel(x, y, rgb.r, rgb.g, rgb.b, alpha);
        }
      }
    }
  };

  const fillRoundRect = (rx, ry, rw, rh, radius, rgb, alpha = 255) => {
    const x0 = rx * ss;
    const y0 = ry * ss;
    const w = rw * ss;
    const h = rh * ss;
    const rad = Math.min(radius * ss, w / 2, h / 2);
    const px0 = Math.max(0, Math.floor(x0));
    const py0 = Math.max(0, Math.floor(y0));
    const px1 = Math.min(hiW - 1, Math.ceil(x0 + w));
    const py1 = Math.min(hiH - 1, Math.ceil(y0 + h));
    for (let y = py0; y <= py1; y++) {
      const py = y + 0.5;
      for (let x = px0; x <= px1; x++) {
        const px = x + 0.5;
        if (px < x0 || px > x0 + w || py < y0 || py > y0 + h) continue;
        let inside = true;
        if (rad > 0) {
          const cx = px < x0 + rad ? x0 + rad : px > x0 + w - rad ? x0 + w - rad : px;
          const cy = py < y0 + rad ? y0 + rad : py > y0 + h - rad ? y0 + h - rad : py;
          if ((px - cx) * (px - cx) + (py - cy) * (py - cy) > rad * rad) inside = false;
        }
        if (inside) blendPixel(x, y, rgb.r, rgb.g, rgb.b, alpha);
      }
    }
  };

  const strokeLine = (x1, y1, x2, y2, thickness, rgb, alpha = 255) => {
    const ax = x1 * ss;
    const ay = y1 * ss;
    const bx = x2 * ss;
    const by = y2 * ss;
    const rad = (thickness * ss) / 2;
    const rSq = rad * rad;
    const dx = bx - ax;
    const dy = by - ay;
    const lenSq = dx * dx + dy * dy || 1;
    const minX = Math.max(0, Math.floor(Math.min(ax, bx) - rad - 1));
    const maxX = Math.min(hiW - 1, Math.ceil(Math.max(ax, bx) + rad + 1));
    const minY = Math.max(0, Math.floor(Math.min(ay, by) - rad - 1));
    const maxY = Math.min(hiH - 1, Math.ceil(Math.max(ay, by) + rad + 1));
    for (let y = minY; y <= maxY; y++) {
      const py = y + 0.5;
      for (let x = minX; x <= maxX; x++) {
        const px = x + 0.5;
        const t = Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / lenSq));
        const cx = ax + t * dx;
        const cy = ay + t * dy;
        const distSq = (px - cx) * (px - cx) + (py - cy) * (py - cy);
        if (distSq <= rSq) {
          blendPixel(x, y, rgb.r, rgb.g, rgb.b, alpha);
        }
      }
    }
  };

  const downsamplePng = () => {
    const out = Buffer.alloc(outW * outH * 4, 0);
    const samples = ss * ss;
    for (let y = 0; y < outH; y++) {
      for (let x = 0; x < outW; x++) {
        let aSum = 0;
        let rPremul = 0;
        let gPremul = 0;
        let bPremul = 0;
        for (let sy = 0; sy < ss; sy++) {
          const hy = y * ss + sy;
          for (let sx = 0; sx < ss; sx++) {
            const hx = x * ss + sx;
            const idx = (hy * hiW + hx) * 4;
            const a = buf[idx + 3];
            if (a > 0) {
              aSum += a;
              rPremul += buf[idx] * a;
              gPremul += buf[idx + 1] * a;
              bPremul += buf[idx + 2] * a;
            }
          }
        }
        const outIdx = (y * outW + x) * 4;
        const avgA = Math.round(aSum / samples);
        if (avgA > 0 && aSum > 0) {
          out[outIdx] = Math.min(255, Math.round(rPremul / aSum));
          out[outIdx + 1] = Math.min(255, Math.round(gPremul / aSum));
          out[outIdx + 2] = Math.min(255, Math.round(bPremul / aSum));
          out[outIdx + 3] = Math.min(255, avgA);
        }
      }
    }
    return encodeRgbaPng(outW, outH, out);
  };

  return {
    ss,
    fillPolygons,
    fillCircle,
    fillRoundRect,
    strokeLine,
    downsamplePng
  };
}

function computeWordmarkLayout() {
  let cursorX = 0;
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  const glyphs = WORDMARK_TEXT.map((ch, idx) => {
    const g = WORDMARK_GLYPHS[ch];
    const sx0 = cursorX + g.bbox[0];
    const sy0 = -g.bbox[3];
    const sx1 = cursorX + g.bbox[2];
    const sy1 = -g.bbox[1];
    if (sx0 < minX) minX = sx0;
    if (sy0 < minY) minY = sy0;
    if (sx1 > maxX) maxX = sx1;
    if (sy1 > maxY) maxY = sy1;
    const item = { ch, x: cursorX, subpaths: parseSvgPathData(g.d) };
    cursorX += g.advance + (idx < WORDMARK_TEXT.length - 1 ? WORDMARK_TRACKING : 0);
    return item;
  });
  return { glyphs, minX, minY, maxX, maxY, width: maxX - minX, height: maxY - minY };
}

const WORDMARK_LAYOUT = computeWordmarkLayout();

function resolveThemeRegistryEntry(accentSlug) {
  const raw = String(accentSlug || 'mono').trim().toLowerCase();
  if (raw === 'mono') {
    return {
      slug: 'mono',
      primary: '#0F172A',
      secondary: '#334155',
      mono: true,
      known: true
    };
  }
  const slug = raw === 'green' ? 'emerald' : raw;
  const themes = typeof cmsStore.listThemes === 'function' ? cmsStore.listThemes({ includeInactive: true }) : [];
  const match = Array.isArray(themes)
    ? themes.find((t) => t && String(t.slug || '').toLowerCase() === slug)
    : null;
  if (match && match.tokens) {
    return {
      slug,
      primary: match.tokens.primary || BUILTIN_ACCENTS[slug]?.primary || '#FF6B00',
      secondary: match.tokens.secondary || BUILTIN_ACCENTS[slug]?.secondary || '#FF8C42',
      known: true
    };
  }
  if (BUILTIN_ACCENTS[slug]) {
    return {
      slug,
      primary: BUILTIN_ACCENTS[slug].primary,
      secondary: BUILTIN_ACCENTS[slug].secondary,
      known: true
    };
  }
  return null;
}

function renderSymbolPng({ symbolSource, accentHex, polarity, mono = false }) {
  const outW = 128;
  const outH = 128;
  const canvas = createSupersampledCanvas(outW, outH, 3);
  const isLight = polarity === 'light';

  const symbolRgb = mono
    ? parseHexColor(isLight ? '#000000' : '#FFFFFF')
    : ensureVisibleAccentRgb(accentHex, polarity);
  const scale = (outW * (mono ? 0.90 : 0.84)) / 100;
  const offX = (outW - 100 * scale) / 2;
  const offY = (outH - 100 * scale) / 2;
  const parsed = symbolSource.paths.map((d) => parseSvgPathData(d));

  for (const subpaths of parsed) {
    canvas.fillPolygons(
      subpaths,
      (px, py) => [(px * scale + offX) * canvas.ss, (py * scale + offY) * canvas.ss],
      symbolRgb,
      255,
      'nonzero'
    );
  }
  return canvas.downsamplePng();
}

function renderLogoLockupPng({ symbolSource, accentHex, polarity, mono = false }) {
  const outW = mono ? 480 : 520;
  const outH = mono ? 96 : 128;
  const canvas = createSupersampledCanvas(outW, outH, 3);
  const isLight = polarity === 'light';

  const symbolRgb = mono
    ? parseHexColor(isLight ? '#000000' : '#FFFFFF')
    : ensureVisibleAccentRgb(accentHex, polarity);
  const wordmarkRgb = mono
    ? parseHexColor(isLight ? '#000000' : '#FFFFFF')
    : parseHexColor(isLight ? '#0F172A' : '#FFFFFF');

  // Proportions matching brand-export.js `.logo`:
  // symSize=38, gap=10, fontSize=21.12 -> tightly framed on 480x96 transparent canvas for mono email assets
  const symSize = 38;
  const gap = 10;
  const fontSize = 21.12;
  const wmScale = fontSize / WORDMARK_UPEM;
  const wmMidY = (WORDMARK_LAYOUT.minY + WORDMARK_LAYOUT.maxY) / 2;
  const wmYOffset = symSize / 2 - wmMidY * wmScale;
  const wmXOffset = symSize + gap - WORDMARK_LAYOUT.minX * wmScale;

  const minX = 4.1 * 0.38;
  const minY = 15.52 * 0.38;
  const maxX = wmXOffset + WORDMARK_LAYOUT.maxX * wmScale;
  const maxY = 84.48 * 0.38;
  const lockupW = maxX - minX;
  const lockupH = maxY - minY;

  const padX = mono ? 4 : 16;
  const padY = mono ? 6 : 12;
  const uniformScale = Math.min((outW - padX * 2) / lockupW, (outH - padY * 2) / lockupH);
  const originX = mono
    ? padX - minX * uniformScale
    : (outW - lockupW * uniformScale) / 2 - minX * uniformScale;
  const originY = (outH - lockupH * uniformScale) / 2 - minY * uniformScale;

  const symScale = (symSize / 100) * uniformScale;
  const parsedSym = symbolSource.paths.map((d) => parseSvgPathData(d));
  for (const subpaths of parsedSym) {
    canvas.fillPolygons(
      subpaths,
      (px, py) => [(px * symScale + originX) * canvas.ss, (py * symScale + originY) * canvas.ss],
      symbolRgb,
      255,
      'nonzero'
    );
  }

  for (const glyph of WORDMARK_LAYOUT.glyphs) {
    canvas.fillPolygons(
      glyph.subpaths,
      (px, py) => [
        ((wmXOffset + (glyph.x + px) * wmScale) * uniformScale + originX) * canvas.ss,
        ((wmYOffset + py * wmScale) * uniformScale + originY) * canvas.ss
      ],
      wordmarkRgb,
      255,
      'nonzero'
    );
  }

  return canvas.downsamplePng();
}

function renderScenarioBadgePng({ scenario, accentHex, polarity }) {
  const outW = 144;
  const outH = 144;
  const canvas = createSupersampledCanvas(outW, outH, 3);
  const isLight = polarity === 'light';

  let mainRgb = ensureVisibleAccentRgb(accentHex, polarity);
  if (scenario === 'security' || scenario === 'handover') {
    mainRgb = ensureVisibleAccentRgb('#EF4444', polarity);
  } else if (scenario === 'monitoring') {
    mainRgb = ensureVisibleAccentRgb('#F59E0B', polarity);
  } else if (scenario === 'password-changed') {
    mainRgb = ensureVisibleAccentRgb('#10B981', polarity);
  }

  const circleAlpha = isLight ? 34 : 46;
  const innerCircleAlpha = isLight ? 52 : 68;
  const cx = 72;
  const cy = 74;

  // Soft outer halo + crisp circular aura matching the reference mockup
  canvas.fillCircle(cx, cy, 56, mainRgb, circleAlpha);
  canvas.fillCircle(cx, cy, 46, mainRgb, Math.round(innerCircleAlpha * 0.45));

  // Decorative 3 subtle spark ticks on top-right for celebratory/security focus
  if (scenario === 'reset' || scenario === 'invite' || scenario === 'newsletter' || scenario === 'password-changed') {
    canvas.strokeLine(108, 30, 116, 20, 4.5, mainRgb, 230);
    canvas.strokeLine(116, 40, 127, 36, 4.2, mainRgb, 210);
    canvas.strokeLine(97, 23, 100, 12, 4.2, mainRgb, 200);
  }

  if (scenario === 'reset') {
    const bodyRgb = mainRgb;
    const cutoutRgb = parseHexColor('#FFFFFF');
    // Shackle arch
    const shacklePath = parseSvgPathData(
      'M 54 64 L 54 50 C 54 37 90 37 90 50 L 90 64 L 81 64 L 81 51 C 81 44 63 44 63 51 L 63 64 Z'
    );
    canvas.fillPolygons(shacklePath, (x, y) => [x * canvas.ss, y * canvas.ss], bodyRgb, 255);
    // Lock body
    canvas.fillRoundRect(46, 62, 52, 40, 9, bodyRgb, 255);
    // Keyhole
    canvas.fillCircle(72, 78, 5.2, cutoutRgb, 255);
    canvas.fillRoundRect(69.5, 80, 5, 11, 2.5, cutoutRgb, 255);
  } else if (scenario === 'invite') {
    // Three-person group silhouette
    const sideRgb = mixRgb(mainRgb, parseHexColor(isLight ? '#FFFFFF' : '#0B0F19'), 0.25);
    // Left user
    canvas.fillCircle(44, 65, 9, sideRgb, 240);
    canvas.fillPolygons(
      parseSvgPathData('M 27 95 C 27 81 36 77 44 77 C 52 77 56 81 56 95 Z'),
      (x, y) => [x * canvas.ss, y * canvas.ss],
      sideRgb,
      240
    );
    // Right user
    canvas.fillCircle(100, 65, 9, sideRgb, 240);
    canvas.fillPolygons(
      parseSvgPathData('M 88 95 C 88 81 92 77 100 77 C 108 77 117 81 117 95 Z'),
      (x, y) => [x * canvas.ss, y * canvas.ss],
      sideRgb,
      240
    );
    // Center primary user
    canvas.fillCircle(72, 56, 12.5, mainRgb, 255);
    canvas.fillPolygons(
      parseSvgPathData('M 48 98 C 48 79 58 72 72 72 C 86 72 96 79 96 98 Z'),
      (x, y) => [x * canvas.ss, y * canvas.ss],
      mainRgb,
      255
    );
  } else if (scenario === 'security' || scenario === 'monitoring' || scenario === 'password-changed') {
    const iconCutout = parseHexColor('#FFFFFF');
    const shieldPath = parseSvgPathData(
      'M 72 34 L 104 46 L 104 68 C 104 90 88 104 72 112 C 56 104 40 90 40 68 L 40 46 Z'
    );
    canvas.fillPolygons(shieldPath, (x, y) => [x * canvas.ss, y * canvas.ss], mainRgb, 255);
    if (scenario === 'security') {
      // Exclamation mark inside shield
      canvas.fillRoundRect(68.5, 53, 7, 24, 3.5, iconCutout, 255);
      canvas.fillCircle(72, 87, 4.2, iconCutout, 255);
    } else if (scenario === 'password-changed') {
      // Bold checkmark inside shield
      canvas.strokeLine(55, 74, 67, 86, 6.2, iconCutout, 255);
      canvas.strokeLine(67, 86, 90, 61, 6.2, iconCutout, 255);
    } else {
      // Telemetry pulse inside shield
      canvas.strokeLine(50, 74, 60, 74, 4.5, iconCutout, 255);
      canvas.strokeLine(60, 74, 67, 58, 4.5, iconCutout, 255);
      canvas.strokeLine(67, 58, 76, 86, 4.5, iconCutout, 255);
      canvas.strokeLine(76, 86, 83, 70, 4.5, iconCutout, 255);
      canvas.strokeLine(83, 70, 94, 70, 4.5, iconCutout, 255);
    }
  } else if (scenario === 'handover') {
    const cutout = parseHexColor('#FFFFFF');
    // Speech bubble
    canvas.fillRoundRect(38, 46, 68, 48, 14, mainRgb, 255);
    canvas.fillPolygons(
      parseSvgPathData('M 48 90 L 44 106 L 64 92 Z'),
      (x, y) => [x * canvas.ss, y * canvas.ss],
      mainRgb,
      255
    );
    canvas.fillCircle(56, 70, 4.5, cutout, 255);
    canvas.fillCircle(72, 70, 4.5, cutout, 255);
    canvas.fillCircle(88, 70, 4.5, cutout, 255);
  } else {
    // Envelope / Mail / Newsletter
    const cutout = parseHexColor('#FFFFFF');
    canvas.fillRoundRect(38, 50, 68, 46, 9, mainRgb, 255);
    canvas.strokeLine(43, 55, 72, 77, 4.5, cutout, 255);
    canvas.strokeLine(101, 55, 72, 77, 4.5, cutout, 255);
  }

  return canvas.downsamplePng();
}

function getManifestPath(dir) {
  return path.join(dir, '.brand-asset-manifest.json');
}

function readManifest(dir) {
  try {
    const p = getManifestPath(dir);
    if (fs.existsSync(p)) {
      return JSON.parse(fs.readFileSync(p, 'utf8')) || {};
    }
  } catch (_) {}
  return {};
}

function writeManifest(dir, data) {
  try {
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(getManifestPath(dir), JSON.stringify(data, null, 2), 'utf8');
  } catch (_) {}
}

function isConfinedChildPath(baseDir, childFilename) {
  const baseResolved = path.resolve(baseDir);
  const fullResolved = path.resolve(baseResolved, childFilename);
  return fullResolved.startsWith(baseResolved + path.sep);
}

function parseAssetFilename(filename) {
  const clean = String(filename || '').trim();
  if (!clean || clean.includes('..') || clean.includes('/') || clean.includes('\\') || clean.includes('%') || path.basename(clean) !== clean) {
    return null;
  }
  if (/[\x00-\x1f]/.test(clean)) return null;
  if (clean === 'geeooh-symbol.svg') {
    return { kind: 'svg', filename: clean };
  }
  const dedicatedEmailMatch = clean.match(/^geeooh-email-(logo|symbol)-(dark|light)\.png$/);
  if (dedicatedEmailMatch) {
    return {
      kind: dedicatedEmailMatch[1],
      accentSlug: 'mono',
      polarity: dedicatedEmailMatch[2],
      filename: clean
    };
  }
  const lockupMatch = clean.match(/^(logo|symbol)-([a-z0-9-]+)-(dark|light)\.png$/);
  if (lockupMatch) {
    return {
      kind: lockupMatch[1],
      accentSlug: lockupMatch[2],
      polarity: lockupMatch[3],
      filename: clean
    };
  }
  const badgeMatch = clean.match(/^badge-(reset|invite|security|password-changed|handover|contact|monitoring|newsletter)-([a-z0-9-]+)-(dark|light)\.png$/);
  if (badgeMatch) {
    return {
      kind: 'badge',
      scenario: badgeMatch[1],
      accentSlug: badgeMatch[2],
      polarity: badgeMatch[3],
      filename: clean
    };
  }
  return null;
}

function writeAssetToAllCacheDirs(filename, buffer, extraDirs = []) {
  const targets = [...CACHE_DIRS];
  if (fs.existsSync(path.join(ROOT_DIR, 'dist'))) {
    targets.push(DIST_EMAIL_DIR);
  }
  for (const d of extraDirs) {
    if (d && !targets.includes(d)) targets.push(d);
  }
  let primaryWrittenPath = '';
  for (const dir of targets) {
    if (!isConfinedChildPath(dir, filename)) continue;
    try {
      fs.mkdirSync(dir, { recursive: true });
      const outPath = path.join(dir, filename);
      fs.writeFileSync(outPath, buffer);
      if (!primaryWrittenPath) primaryWrittenPath = outPath;
    } catch (err) {
      console.warn(`[brandAssetService] Failed caching ${filename} in ${dir}:`, err?.message || err);
    }
  }
  return primaryWrittenPath;
}

function ensureBrandAssetFile(filename, extraDirs = []) {
  const parsed = parseAssetFilename(filename);
  if (!parsed) {
    return { ok: false, reason: 'invalid_filename' };
  }

  if (parsed.kind === 'svg') {
    const svgPath = CANONICAL_SYMBOL_SVG_PATHS.find((p) => {
      try {
        return fs.existsSync(p) && fs.statSync(p).isFile();
      } catch (_) {
        return false;
      }
    });
    if (!svgPath) {
      console.warn('[brandAssetService] Canonical SVG geeooh-symbol.svg not found on disk.');
      return { ok: false, reason: 'svg_missing' };
    }
    return {
      ok: true,
      filename,
      contentType: 'image/svg+xml; charset=utf-8',
      filePath: svgPath,
      buffer: fs.readFileSync(svgPath)
    };
  }

  const theme = resolveThemeRegistryEntry(parsed.accentSlug);
  if (!theme) {
    return { ok: false, reason: 'unknown_theme_slug' };
  }

  const symbolSource = readCanonicalSymbolSource();
  const signature = `${ASSET_GENERATOR_VERSION}:${symbolSource.hash}:${theme.primary}:${Boolean(theme.mono)}:${parsed.kind}:${parsed.scenario || ''}:${parsed.polarity}`;

  const primaryDir = CACHE_DIRS[0];
  const manifest = readManifest(primaryDir);
  const existingPath = [...CACHE_DIRS, DIST_EMAIL_DIR]
    .filter((dir) => isConfinedChildPath(dir, filename))
    .map((dir) => path.join(dir, filename))
    .find((p) => {
      try {
        return fs.existsSync(p) && fs.statSync(p).isFile() && fs.statSync(p).size > 100;
      } catch (_) {
        return false;
      }
    });

  if (existingPath && manifest[filename] === signature) {
    const buf = fs.readFileSync(existingPath);
    return {
      ok: true,
      filename,
      contentType: 'image/png',
      filePath: existingPath,
      buffer: buf,
      etag: `"${crypto.createHash('sha1').update(signature).digest('hex').slice(0, 16)}"`
    };
  }

  let pngBuffer;
  try {
    if (parsed.kind === 'symbol') {
      pngBuffer = renderSymbolPng({
        symbolSource,
        accentHex: theme.primary,
        polarity: parsed.polarity,
        mono: Boolean(theme.mono)
      });
    } else if (parsed.kind === 'logo') {
      pngBuffer = renderLogoLockupPng({
        symbolSource,
        accentHex: theme.primary,
        polarity: parsed.polarity,
        mono: Boolean(theme.mono)
      });
    } else {
      pngBuffer = renderScenarioBadgePng({
        scenario: parsed.scenario,
        accentHex: theme.primary,
        polarity: parsed.polarity
      });
    }
  } catch (genErr) {
    console.error(`[brandAssetService] Failed generating ${filename}:`, genErr?.message || genErr);
    if (existingPath) {
      return {
        ok: true,
        filename,
        contentType: 'image/png',
        filePath: existingPath,
        buffer: fs.readFileSync(existingPath)
      };
    }
    return { ok: false, reason: 'generation_failed' };
  }

  const primaryWrittenPath = writeAssetToAllCacheDirs(filename, pngBuffer, extraDirs);
  manifest[filename] = signature;
  writeManifest(primaryDir, manifest);
  writeManifest(CACHE_DIRS[1], manifest);

  return {
    ok: true,
    filename,
    contentType: 'image/png',
    filePath: primaryWrittenPath || existingPath,
    buffer: pngBuffer,
    generated: true,
    etag: `"${crypto.createHash('sha1').update(signature).digest('hex').slice(0, 16)}"`
  };
}

function prewarmBrandAssets(targetDistDir = '') {
  const extraDirs = targetDistDir ? [path.join(targetDistDir, 'assets/images/email')] : [];
  const themes = typeof cmsStore.listThemes === 'function' ? cmsStore.listThemes({ includeInactive: true }) : [];
  const slugs = Array.from(
    new Set([
      'mono',
      ...Object.keys(BUILTIN_ACCENTS),
      ...(Array.isArray(themes) ? themes.map((t) => String(t?.slug || '').toLowerCase()).filter(Boolean) : [])
    ])
  );
  const polarities = ['dark', 'light'];
  let count = 0;
  for (const pol of polarities) {
    for (const prefix of ['logo', 'symbol']) {
      const monoRes = ensureBrandAssetFile(`${prefix}-mono-${pol}.png`, extraDirs);
      if (monoRes.ok) {
        count++;
        // Keep dedicated static email-only PNGs in /assets/images/geeooh-email-*.png in sync (never touches global brand assets)
        const legacyEmailName = `geeooh-email-${prefix}-${pol}.png`;
        const rootImgDir = path.join(ROOT_DIR, 'assets/images');
        try {
          if (isConfinedChildPath(rootImgDir, legacyEmailName)) {
            fs.writeFileSync(path.join(rootImgDir, legacyEmailName), monoRes.buffer);
          }
          if (targetDistDir) {
            const distImgDir = path.join(targetDistDir, 'assets/images');
            if (isConfinedChildPath(distImgDir, legacyEmailName) && fs.existsSync(distImgDir)) {
              fs.writeFileSync(path.join(distImgDir, legacyEmailName), monoRes.buffer);
            }
          }
        } catch (syncErr) {
          console.warn(`[brandAssetService] Failed syncing ${legacyEmailName}:`, syncErr?.message || syncErr);
        }
      }
    }
  }
  for (const slug of slugs) {
    if (slug === 'mono') continue;
    for (const pol of polarities) {
      for (const prefix of ['logo', 'symbol']) {
        const res = ensureBrandAssetFile(`${prefix}-${slug}-${pol}.png`, extraDirs);
        if (res.ok) count++;
      }
      for (const scenario of BADGE_SCENARIOS) {
        const res = ensureBrandAssetFile(`badge-${scenario}-${slug}-${pol}.png`, extraDirs);
        if (res.ok) count++;
      }
    }
  }
  return { ok: true, count };
}

function handlePublicBrandAssetRequest(req, res) {
  const filename = String(req.params.filename || '').trim();
  const resolved = ensureBrandAssetFile(filename);
  if (!resolved.ok) {
    console.warn(`[brandAssetService] 404 for "${filename}" (${resolved.reason})`);
    return res.status(404).type('text/plain').send('Brand asset not found');
  }
  res.setHeader('Content-Type', resolved.contentType);
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Cross-Origin-Resource-Policy', 'cross-origin');
  res.setHeader('Cache-Control', 'public, max-age=86400');
  if (resolved.etag) res.setHeader('ETag', resolved.etag);
  res.setHeader('X-Content-Type-Options', 'nosniff');
  return res.send(resolved.buffer);
}

module.exports = {
  parseAssetFilename,
  resolveThemeRegistryEntry,
  ensureBrandAssetFile,
  prewarmBrandAssets,
  handlePublicBrandAssetRequest
};
