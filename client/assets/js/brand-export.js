/**
 * brand-export.js - Official GEEOOH Vector Logo & Raster Export Engine
 * Uses the exact canonical vector paths from /assets/images/geeooh-symbol.svg
 * paired with pure-vector Sora Bold (700) glyph outlines for G-E-E-O-O-H.
 */
(function (window) {
  'use strict';

  // Exact canonical symbol paths from /assets/images/geeooh-symbol.svg (viewBox 0 0 100 100)
  var SYMBOL_PATHS = [
    'M 70.85 21.89 C 68.10 23.60 65.10 25.50 61.75 28.45 C 54.40 24.10 42.20 24.40 34.40 31.10 C 25.15 39.89 25.43 49.03 28.47 56.51 L 20.16 62.05 C 17.12 58.45 16.01 51.25 16.01 47.92 C 16.01 31.30 30.96 15.52 51.04 15.52 C 57.83 15.52 65.17 18.01 70.85 21.89 Z',
    'M 34.57 62.60 C 39.55 68.14 48.41 68.97 55.48 68.97 C 52.29 72.43 49.80 76.59 46.75 79.91 C 37.47 79.22 30.69 74.79 24.04 68.42 L 32.90 62.60 Z',
    'M 15.45 54.02 C 11.30 59.28 8.81 65.09 9.08 66.76 C 9.92 67.86 12.41 68.70 20.72 63.71 C 31.80 57.06 40.94 49.58 50.63 42.66 L 87.74 42.66 L 71.40 68.28 C 66.97 75.07 56.17 79.22 45.37 84.48 L 72.51 50.14 L 49.80 50.14 C 44.54 50.97 30.96 60.94 16.29 68.42 C 9.36 71.74 6.04 72.30 5.21 70.63 C 4.10 68.14 7.42 62.05 15.45 54.02 Z',
    'M 76.66 20.23 C 87.47 17.73 95.77 16.07 94.94 21.61 C 95.22 24.66 89.96 31.86 76.66 39.61 L 66.42 39.61 C 83.31 30.89 90.79 23.55 89.68 20.78 C 89.13 19.12 84.97 19.12 76.66 20.23 Z'
  ];

  // Pure-vector TrueType glyph outlines extracted from Sora Bold (wght=700, UPEM=1000)
  // Note: SVG fill-rule MUST remain default "nonzero" because TrueType contours use opposite winding for holes ('O')
  // and consistent winding for overlapping strokes ('G', 'E', 'H').
  var WORDMARK_GLYPHS = {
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

  var WORDMARK_TEXT = ['G', 'E', 'E', 'O', 'O', 'H'];
  var WORDMARK_UPEM = 1000;
  var WORDMARK_TRACKING = 100; // 0.1em at UPEM=1000 (matches theme.css letter-spacing: 0.1em)

  // Built-in GEEOOH accent registry matching /assets/css/theme.css
  var BUILTIN_ACCENT_MAP = {
    orange: { slug: 'orange', name: 'Orange (Default)', primary: '#FF6B00', secondary: '#FF8C42' },
    blue: { slug: 'blue', name: 'Blue', primary: '#3B82F6', secondary: '#60A5FA' },
    purple: { slug: 'purple', name: 'Purple', primary: '#8B5CF6', secondary: '#A78BFA' },
    emerald: { slug: 'emerald', name: 'Emerald', primary: '#10B981', secondary: '#34D399' },
    green: { slug: 'emerald', name: 'Emerald', primary: '#10B981', secondary: '#34D399' },
    rose: { slug: 'rose', name: 'Rose', primary: '#F43F5E', secondary: '#FB7185' },
    cyan: { slug: 'cyan', name: 'Cyan', primary: '#06B6D4', secondary: '#22D3EE' }
  };

  var MODE_COLORS = {
    dark: { bg: '#0B0F19', surface: '#111827', ink: '#F9FAFB' },
    light: { bg: '#F8FAFC', surface: '#FFFFFF', ink: '#0F172A' }
  };

  var FORMAT_META = {
    svg: { ext: 'svg', mime: 'image/svg+xml;charset=utf-8', supportsAlpha: true, label: 'SVG (Vector)' },
    png: { ext: 'png', mime: 'image/png', supportsAlpha: true, label: 'PNG' },
    webp: { ext: 'webp', mime: 'image/webp', supportsAlpha: true, label: 'WebP' },
    jpeg: { ext: 'jpg', mime: 'image/jpeg', supportsAlpha: false, label: 'JPEG' }
  };

  function safeHex(val, fallback) {
    var s = String(val || '').trim();
    if (/^#[0-9a-fA-F]{6}$/.test(s)) return s.toUpperCase();
    return fallback || '';
  }

  function escAttr(val) {
    return String(val || '')
      .replace(/&/g, '&amp;')
      .replace(/"/g, '&quot;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;');
  }

  function roundCoord(n) {
    return Number(Number(n).toFixed(3));
  }

  function computeWordmarkLayout() {
    var cursorX = 0;
    var minX = Infinity;
    var minY = Infinity;
    var maxX = -Infinity;
    var maxY = -Infinity;

    var glyphs = WORDMARK_TEXT.map(function (ch, idx) {
      var g = WORDMARK_GLYPHS[ch];
      var sx0 = cursorX + g.bbox[0];
      var sy0 = -g.bbox[3];
      var sx1 = cursorX + g.bbox[2];
      var sy1 = -g.bbox[1];
      if (sx0 < minX) minX = sx0;
      if (sy0 < minY) minY = sy0;
      if (sx1 > maxX) maxX = sx1;
      if (sy1 > maxY) maxY = sy1;
      var item = { ch: ch, x: cursorX, d: g.d };
      cursorX += g.advance + (idx < WORDMARK_TEXT.length - 1 ? WORDMARK_TRACKING : 0);
      return item;
    });

    return {
      glyphs: glyphs,
      minX: minX,
      minY: minY,
      maxX: maxX,
      maxY: maxY,
      width: maxX - minX,
      height: maxY - minY
    };
  }

  var WORDMARK_LAYOUT = computeWordmarkLayout();

  function getBaseGeometry(asset) {
    if (asset === 'symbol') {
      // Canonical viewBox 0 0 100 100 matching /assets/images/geeooh-symbol.svg
      return {
        asset: 'symbol',
        minX: 0,
        minY: 0,
        width: 100,
        height: 100,
        squareDefault: true
      };
    }

    if (asset === 'wordmark') {
      // Wordmark normalized to 40px height space with optical anti-alias margin
      var targetScale = 40 / WORDMARK_LAYOUT.height;
      var w = WORDMARK_LAYOUT.width * targetScale;
      var h = 40;
      var margin = 3.2;
      return {
        asset: 'wordmark',
        minX: -margin,
        minY: -margin,
        width: w + margin * 2,
        height: h + margin * 2,
        scale: targetScale,
        offsetX: -WORDMARK_LAYOUT.minX * targetScale,
        offsetY: -WORDMARK_LAYOUT.minY * targetScale,
        squareDefault: false
      };
    }

    // Full GEEOOH Lockup matching theme.css `.logo` proportions:
    // Symbol = 38px (0..38 in 100-unit mark), gap = 10px, Wordmark = 21.12px Sora Bold (0.1em tracking)
    var symSize = 38;
    var gap = 10;
    var fontSize = 21.12;
    var wmScale = fontSize / WORDMARK_UPEM;
    var wmMidY = (WORDMARK_LAYOUT.minY + WORDMARK_LAYOUT.maxY) / 2;
    var wmYOffset = (symSize / 2) - (wmMidY * wmScale);
    var wmXOffset = symSize + gap - (WORDMARK_LAYOUT.minX * wmScale);

    // Ink bounds inside 38px height lockup:
    // Symbol ink sits at x: 1.558..36.184, y: 5.898..32.102
    // Wordmark ink sits at x: 48..151.995, y: 10.858..27.142
    var inkMinX = 4.10 * 0.38;
    var inkMinY = 15.52 * 0.38;
    var inkMaxX = wmXOffset + (WORDMARK_LAYOUT.maxX * wmScale);
    var inkMaxY = 84.48 * 0.38;
    var lockupMargin = 3.2;

    return {
      asset: 'logo',
      minX: inkMinX - lockupMargin,
      minY: inkMinY - lockupMargin,
      width: (inkMaxX - inkMinX) + lockupMargin * 2,
      height: (inkMaxY - inkMinY) + lockupMargin * 2,
      symScale: symSize / 100,
      wmScale: wmScale,
      wmXOffset: wmXOffset,
      wmYOffset: wmYOffset,
      squareDefault: false
    };
  }

  function resolveAccentInfo(accentSlug, themesList) {
    var slug = String(accentSlug || 'orange').toLowerCase().trim();
    if (slug === 'green') slug = 'emerald';
    if (Array.isArray(themesList)) {
      var found = themesList.find(function (t) {
        return t && String(t.slug || '').toLowerCase() === slug;
      });
      if (found && found.tokens) {
        return {
          slug: slug,
          name: found.name || slug,
          primary: safeHex(found.tokens.primary, '#FF6B00'),
          secondary: safeHex(found.tokens.secondary, safeHex(found.tokens.primary, '#FF6B00')),
          darkBg: safeHex(found.tokens.darkBg, MODE_COLORS.dark.bg),
          lightBg: safeHex(found.tokens.lightBg, MODE_COLORS.light.bg)
        };
      }
    }
    var builtin = BUILTIN_ACCENT_MAP[slug] || BUILTIN_ACCENT_MAP.orange;
    return {
      slug: builtin.slug,
      name: builtin.name,
      primary: builtin.primary,
      secondary: builtin.secondary,
      darkBg: MODE_COLORS.dark.bg,
      lightBg: MODE_COLORS.light.bg
    };
  }

  function resolveColors(opts, themesList) {
    var variant = opts.variant || 'theme-accent';
    var polarity = opts.polarity === 'light' ? 'light' : 'dark';
    var accentInfo = resolveAccentInfo(opts.accent, themesList);
    var modePalette = MODE_COLORS[polarity];

    var symbolColor = accentInfo.primary;
    var wordmarkColor = modePalette.ink;
    var autoBg = polarity === 'light' ? (accentInfo.lightBg || modePalette.bg) : (accentInfo.darkBg || modePalette.bg);

    if (variant === 'theme-accent') {
      symbolColor = accentInfo.primary;
      wordmarkColor = modePalette.ink;
    } else if (variant === 'theme-ink') {
      symbolColor = modePalette.ink;
      wordmarkColor = modePalette.ink;
    } else if (variant === 'mono-dark') {
      symbolColor = '#0F172A';
      wordmarkColor = '#0F172A';
      autoBg = '#F8FAFC';
    } else if (variant === 'mono-light') {
      symbolColor = '#F8FAFC';
      wordmarkColor = '#F8FAFC';
      autoBg = '#0B0F19';
    } else if (variant === 'accent-solid') {
      symbolColor = accentInfo.primary;
      wordmarkColor = accentInfo.primary;
    }

    var format = FORMAT_META[opts.format] ? opts.format : 'svg';
    var transparent = FORMAT_META[format].supportsAlpha ? Boolean(opts.transparent) : false;
    var bgColor = transparent ? 'transparent' : safeHex(opts.bgColor, autoBg);

    return {
      variant: variant,
      polarity: polarity,
      accentInfo: accentInfo,
      symbolColor: symbolColor,
      wordmarkColor: wordmarkColor,
      transparent: transparent,
      bgColor: bgColor,
      autoBg: autoBg
    };
  }

  function computeOutputDimensions(opts) {
    var asset = opts.asset || 'logo';
    var geo = getBaseGeometry(asset);
    var baseRatio = geo.width / geo.height;

    var paddingPct = Math.max(0, Math.min(24, Number(opts.paddingPct || 0)));
    var padRatio = paddingPct / 100;

    // Padded viewBox preserving base aspect ratio unless custom W/H specifies another box
    var scaleFactor = 1 / (1 - 2 * padRatio);
    var paddedW = geo.width * scaleFactor;
    var paddedH = geo.height * scaleFactor;
    var vbX = geo.minX - (paddedW - geo.width) / 2;
    var vbY = geo.minY - (paddedH - geo.height) / 2;

    var resMode = String(opts.resolution || '2048');
    var pixelW;
    var pixelH;

    if (resMode === 'custom') {
      pixelW = Math.max(64, Math.min(8192, Math.round(Number(opts.customWidth) || 2048)));
      pixelH = Math.max(64, Math.min(8192, Math.round(Number(opts.customHeight) || Math.round(pixelW / baseRatio))));
    } else {
      var preset = Math.max(64, Math.min(8192, Number(resMode) || 2048));
      if (asset === 'symbol') {
        pixelW = preset;
        pixelH = preset;
      } else {
        pixelW = preset;
        pixelH = Math.max(64, Math.round(preset / baseRatio));
      }
    }

    // If custom aspect differs from padded base box (e.g. non-locked custom dimensions),
    // expand viewBox around artwork center so solid backgrounds fill 100% and artwork stays centered without stretching.
    var targetRatio = pixelW / pixelH;
    var finalVbX = vbX;
    var finalVbY = vbY;
    var finalVbW = paddedW;
    var finalVbH = paddedH;

    if (Math.abs(targetRatio - baseRatio) > 0.002) {
      if (targetRatio > baseRatio) {
        finalVbW = paddedH * targetRatio;
        finalVbX = vbX - (finalVbW - paddedW) / 2;
      } else {
        finalVbH = paddedW / targetRatio;
        finalVbY = vbY - (finalVbH - paddedH) / 2;
      }
    }

    return {
      geo: geo,
      aspectRatio: baseRatio,
      pixelW: pixelW,
      pixelH: pixelH,
      viewBox: [
        roundCoord(finalVbX),
        roundCoord(finalVbY),
        roundCoord(finalVbW),
        roundCoord(finalVbH)
      ],
      paddingPct: paddingPct
    };
  }

  function buildSvgString(opts, themesList, svgOptions) {
    var extra = svgOptions || {};
    var asset = opts.asset || 'logo';
    var colors = resolveColors(opts, themesList);
    var dims = computeOutputDimensions(opts);
    var geo = dims.geo;
    var vb = dims.viewBox;

    var ariaTitle = asset === 'symbol'
      ? 'GEEOOH Brand Symbol'
      : asset === 'wordmark'
        ? 'GEEOOH Wordmark'
        : 'GEEOOH Official Logo';

    var bgRect = '';
    if (!colors.transparent && colors.bgColor !== 'transparent') {
      bgRect =
        '\n  <rect x="' + vb[0] + '" y="' + vb[1] + '" width="' + vb[2] + '" height="' + vb[3] +
        '" fill="' + escAttr(colors.bgColor) + '"/>';
    }

    var isAdaptiveMonoSvg = Boolean(extra.adaptiveMonoSvg && colors.variant === 'theme-ink' && colors.transparent);
    var styleBlock = '';
    var symFillAttr = 'fill="' + escAttr(colors.symbolColor) + '"';
    var wmFillAttr = 'fill="' + escAttr(colors.wordmarkColor) + '"';

    if (isAdaptiveMonoSvg) {
      styleBlock =
        '\n  <style>' +
        '\n    .geeooh-mono-ink { fill: #0F172A; }' +
        '\n    @media (prefers-color-scheme: dark) { .geeooh-mono-ink { fill: #F8FAFC; } }' +
        '\n  </style>';
      symFillAttr = 'class="geeooh-mono-ink" fill="#0F172A"';
      wmFillAttr = 'class="geeooh-mono-ink" fill="#0F172A"';
    }

    var bodyChunks = [];

    if (asset === 'symbol') {
      bodyChunks.push(
        '  <g id="geeooh-symbol" ' + symFillAttr + '>\n' +
        SYMBOL_PATHS.map(function (d) { return '    <path d="' + d + '"/>'; }).join('\n') +
        '\n  </g>'
      );
    } else if (asset === 'wordmark') {
      var wmGroup = WORDMARK_LAYOUT.glyphs.map(function (g) {
        return '    <path transform="translate(' + g.x + ', 0)" d="' + g.d + '"/>';
      }).join('\n');
      bodyChunks.push(
        '  <g id="geeooh-wordmark" transform="translate(' + roundCoord(geo.offsetX) + ', ' + roundCoord(geo.offsetY) + ') scale(' + geo.scale.toFixed(6) + ')" ' + wmFillAttr + '>\n' +
        wmGroup +
        '\n  </g>'
      );
    } else {
      // Full official lockup: symbol + wordmark
      bodyChunks.push(
        '  <g id="geeooh-symbol" transform="scale(' + geo.symScale.toFixed(4) + ')" ' + symFillAttr + '>\n' +
        SYMBOL_PATHS.map(function (d) { return '    <path d="' + d + '"/>'; }).join('\n') +
        '\n  </g>'
      );
      var lockupWm = WORDMARK_LAYOUT.glyphs.map(function (g) {
        return '    <path transform="translate(' + g.x + ', 0)" d="' + g.d + '"/>';
      }).join('\n');
      bodyChunks.push(
        '  <g id="geeooh-wordmark" transform="translate(' + roundCoord(geo.wmXOffset) + ', ' + roundCoord(geo.wmYOffset) + ') scale(' + geo.wmScale.toFixed(6) + ')" ' + wmFillAttr + '>\n' +
        lockupWm +
        '\n  </g>'
      );
    }

    var sizeAttrs = '';
    if (extra.explicitPixelSize !== false) {
      sizeAttrs = ' width="' + dims.pixelW + '" height="' + dims.pixelH + '"';
    }

    return (
      '<svg xmlns="http://www.w3.org/2000/svg" viewBox="' + vb.join(' ') + '"' + sizeAttrs +
      ' fill="none" role="img" aria-label="' + escAttr(ariaTitle) + '">' +
      '\n  <title>' + escAttr(ariaTitle) + '</title>' +
      styleBlock +
      bgRect +
      '\n' + bodyChunks.join('\n') +
      '\n</svg>\n'
    );
  }

  function buildSuggestedFilename(opts, themesList) {
    var asset = opts.asset || 'logo';
    var format = FORMAT_META[opts.format] ? opts.format : 'svg';
    var ext = FORMAT_META[format].ext;
    var variant = opts.variant || 'theme-accent';
    var polarity = opts.polarity === 'light' ? 'light' : 'dark';
    var accentInfo = resolveAccentInfo(opts.accent, themesList);

    var parts = ['geeooh', asset];

    if (variant === 'mono-dark') {
      parts.push('mono-dark');
    } else if (variant === 'mono-light') {
      parts.push('mono-light');
    } else if (variant === 'accent-solid') {
      parts.push(accentInfo.slug);
    } else if (variant === 'theme-ink') {
      parts.push(polarity);
    } else if (accentInfo.slug !== 'orange' || polarity !== 'dark') {
      parts.push(accentInfo.slug + '-' + polarity);
    }

    if (format !== 'svg') {
      if (String(opts.resolution) === 'custom') {
        var dims = computeOutputDimensions(opts);
        parts.push(dims.pixelW + 'x' + dims.pixelH);
      } else {
        parts.push(String(opts.resolution || '2048'));
      }
    }

    return parts.join('-') + '.' + ext;
  }

  function hexLuminance(hex) {
    var clean = safeHex(hex, '');
    if (!clean) return 0;
    var r = parseInt(clean.slice(1, 3), 16) / 255;
    var g = parseInt(clean.slice(3, 5), 16) / 255;
    var b = parseInt(clean.slice(5, 7), 16) / 255;
    var lin = function (c) {
      return c <= 0.03928 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
    };
    return 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b);
  }

  function contrastRatio(hexA, hexB) {
    var lumA = hexLuminance(hexA);
    var lumB = hexLuminance(hexB);
    var hi = Math.max(lumA, lumB);
    var lo = Math.min(lumA, lumB);
    return (hi + 0.05) / (lo + 0.05);
  }

  function syncBgForCurrentPalette(forceAuto) {
    var colors = resolveColors(
      Object.assign({}, controllerState, { transparent: false }),
      controllerState.themes
    );
    var currentBg = safeHex(controllerState.bgColor, '');
    if (!currentBg || forceAuto) {
      controllerState.bgColor = colors.autoBg;
      return;
    }
    var minContrast = Math.min(
      contrastRatio(colors.wordmarkColor, currentBg),
      contrastRatio(colors.symbolColor, currentBg)
    );
    if (minContrast < 2.2) {
      controllerState.bgColor = colors.autoBg;
    }
  }

  function svgToRasterBlob(svgString, width, height, format, bgColor) {
    return new Promise(function (resolve, reject) {
      var meta = FORMAT_META[format];
      if (!meta || format === 'svg') {
        reject(new Error('Unsupported raster export format.'));
        return;
      }
      if (!Number.isFinite(width) || !Number.isFinite(height) || width < 64 || height < 64 || width > 8192 || height > 8192) {
        reject(new Error('Target dimensions must be between 64 px and 8192 px.'));
        return;
      }

      var svgBlob = new Blob([svgString], { type: 'image/svg+xml;charset=utf-8' });
      var svgUrl = URL.createObjectURL(svgBlob);
      var img = new Image();
      img.decoding = 'async';

      function cleanup() {
        try { URL.revokeObjectURL(svgUrl); } catch (_) {}
      }

      function renderToCanvas() {
        try {
          var canvas = document.createElement('canvas');
          canvas.width = width;
          canvas.height = height;
          var ctx = canvas.getContext('2d', { alpha: meta.supportsAlpha });
          if (!ctx) {
            cleanup();
            reject(new Error('Unable to initialize 2D canvas context for raster export.'));
            return;
          }

          ctx.imageSmoothingEnabled = true;
          ctx.imageSmoothingQuality = 'high';

          if (!meta.supportsAlpha || (bgColor && bgColor !== 'transparent')) {
            ctx.fillStyle = bgColor && bgColor !== 'transparent' ? bgColor : '#0B0F19';
            ctx.fillRect(0, 0, width, height);
          } else {
            ctx.clearRect(0, 0, width, height);
          }

          ctx.drawImage(img, 0, 0, width, height);
          cleanup();

          var quality = (format === 'webp' || format === 'jpeg') ? 0.94 : undefined;
          canvas.toBlob(function (blob) {
            if (!blob || !blob.size) {
              reject(new Error('Raster export produced an empty file. Try reducing custom dimensions.'));
              return;
            }
            if (blob.type && blob.type !== meta.mime) {
              reject(new Error('Your browser does not support native ' + meta.label + ' encoding. Try PNG or SVG instead.'));
              return;
            }
            resolve(blob);
          }, meta.mime, quality);
        } catch (err) {
          cleanup();
          reject(err instanceof Error ? err : new Error('Failed to render raster export.'));
        }
      }

      img.onload = function () {
        if (typeof img.decode === 'function') {
          img.decode().then(renderToCanvas, renderToCanvas);
        } else {
          renderToCanvas();
        }
      };

      img.onerror = function () {
        cleanup();
        reject(new Error('Unable to decode vector artwork for rasterization.'));
      };

      img.src = svgUrl;
    });
  }

  function triggerBlobDownload(blob, filename) {
    if (!blob || !blob.size) {
      throw new Error('Cannot download an empty asset.');
    }
    var url = URL.createObjectURL(blob);
    var link = document.createElement('a');
    link.href = url;
    link.download = filename;
    link.rel = 'noopener';
    document.body.appendChild(link);
    link.click();
    link.remove();
    setTimeout(function () {
      try { URL.revokeObjectURL(url); } catch (_) {}
    }, 1500);
  }

  // Controller state for Admin Settings -> Brand Assets & Logo Export panel
  var controllerState = {
    initialized: false,
    role: 'admin',
    themes: [],
    asset: 'logo',
    variant: 'theme-accent',
    accent: 'orange',
    polarity: 'dark',
    format: 'svg',
    resolution: '2048',
    customWidth: 2048,
    customHeight: 468,
    aspectLocked: true,
    transparent: false,
    bgColor: '#0B0F19',
    paddingPct: 0,
    busy: false
  };

  function getEl(id) {
    return document.getElementById(id);
  }

  function getAccentOptions() {
    var list = [
      BUILTIN_ACCENT_MAP.orange,
      BUILTIN_ACCENT_MAP.blue,
      BUILTIN_ACCENT_MAP.purple,
      BUILTIN_ACCENT_MAP.emerald,
      BUILTIN_ACCENT_MAP.rose,
      BUILTIN_ACCENT_MAP.cyan
    ];
    var seen = new Set(list.map(function (a) { return a.slug; }));

    (controllerState.themes || []).forEach(function (t) {
      if (!t || !t.slug) return;
      var slug = String(t.slug).toLowerCase().trim();
      if (!slug || seen.has(slug)) return;
      seen.add(slug);
      list.push({
        slug: slug,
        name: t.name || slug,
        primary: safeHex(t.tokens && t.tokens.primary, '#FF6B00')
      });
    });
    return list;
  }

  function populateAccentSelect() {
    var sel = getEl('brandExportAccent');
    if (!sel) return;
    var options = getAccentOptions();
    var current = String(controllerState.accent || 'orange').toLowerCase();
    sel.innerHTML = options.map(function (opt) {
      return '<option value="' + escAttr(opt.slug) + '">' + escAttr(opt.name) + ' (' + escAttr(opt.primary) + ')</option>';
    }).join('');
    if (options.some(function (o) { return o.slug === current; })) {
      sel.value = current;
    } else {
      sel.value = 'orange';
      controllerState.accent = 'orange';
    }
  }

  function syncCustomHeightFromWidth(widthVal) {
    var dims = computeOutputDimensions({
      asset: controllerState.asset,
      resolution: '512',
      paddingPct: controllerState.paddingPct
    });
    var w = Math.max(64, Math.min(8192, Math.round(Number(widthVal) || 2048)));
    controllerState.customWidth = w;
    controllerState.customHeight = Math.max(64, Math.min(8192, Math.round(w / dims.aspectRatio)));
    var hEl = getEl('brandExportCustomHeight');
    if (hEl) hEl.value = String(controllerState.customHeight);
  }

  function syncCustomWidthFromHeight(heightVal) {
    var dims = computeOutputDimensions({
      asset: controllerState.asset,
      resolution: '512',
      paddingPct: controllerState.paddingPct
    });
    var h = Math.max(64, Math.min(8192, Math.round(Number(heightVal) || 512)));
    controllerState.customHeight = h;
    controllerState.customWidth = Math.max(64, Math.min(8192, Math.round(h * dims.aspectRatio)));
    var wEl = getEl('brandExportCustomWidth');
    if (wEl) wEl.value = String(controllerState.customWidth);
  }

  function setStatusMessage(msg, type) {
    var el = getEl('brandExportError');
    if (!el) return;
    if (!msg) {
      el.classList.add('is-hidden');
      el.textContent = '';
      el.removeAttribute('data-tone');
      return;
    }
    el.textContent = msg;
    el.setAttribute('data-tone', type || 'error');
    el.classList.remove('is-hidden');
  }

  function updateControlsVisibility() {
    var isSvg = controllerState.format === 'svg';
    var supportsAlpha = FORMAT_META[controllerState.format]?.supportsAlpha !== false;
    var isCustomRes = controllerState.resolution === 'custom';
    var usesAccent = controllerState.variant === 'theme-accent' || controllerState.variant === 'accent-solid';
    var usesPolarity = controllerState.variant === 'theme-accent' || controllerState.variant === 'theme-ink';

    var resRow = getEl('brandExportResolutionGroup');
    if (resRow) resRow.classList.toggle('is-hidden', isSvg);

    var customRow = getEl('brandExportCustomDimsRow');
    if (customRow) customRow.classList.toggle('is-hidden', isSvg || !isCustomRes);

    var accentWrap = getEl('brandExportAccentWrap');
    if (accentWrap) accentWrap.classList.toggle('is-hidden', !usesAccent);

    var polarityWrap = getEl('brandExportPolarityWrap');
    if (polarityWrap) polarityWrap.classList.toggle('is-hidden', !usesPolarity);

    var alphaToggle = getEl('brandExportTransparent');
    var alphaLabel = getEl('brandExportAlphaNote');
    if (alphaToggle) {
      if (!supportsAlpha) {
        controllerState.transparent = false;
        alphaToggle.checked = false;
        alphaToggle.disabled = true;
      } else {
        alphaToggle.checked = controllerState.transparent;
        alphaToggle.disabled = controllerState.role !== 'admin';
      }
    }
    if (alphaLabel) {
      if (!supportsAlpha) {
        alphaLabel.textContent = 'JPEG does not support transparency — select a solid background below';
      } else if (controllerState.transparent) {
        var cCheck = resolveColors(controllerState, controllerState.themes);
        var usesLightInk = hexLuminance(cCheck.wordmarkColor) > 0.7 || hexLuminance(cCheck.symbolColor) > 0.7;
        if (controllerState.variant === 'theme-ink' && isSvg) {
          alphaLabel.textContent = 'Adaptive Transparent SVG: renders dark (#0F172A) on light viewers and light (#F8FAFC) in dark mode.';
        } else if (usesLightInk) {
          alphaLabel.textContent = 'Transparent background enabled: saved file contains NO dark background, so white/light artwork will blend into white image viewers.';
        } else {
          alphaLabel.textContent = 'Transparent background enabled (ideal for overlays & vector design)';
        }
      } else {
        alphaLabel.textContent = 'Solid surface background will be baked directly into the exported file';
      }
    }

    var contrastNotice = getEl('brandExportContrastNotice');
    if (contrastNotice) {
      var cNow = resolveColors(controllerState, controllerState.themes);
      var hasLightInk = hexLuminance(cNow.wordmarkColor) > 0.7 || hexLuminance(cNow.symbolColor) > 0.7;
      if (supportsAlpha && controllerState.transparent && hasLightInk) {
        if (controllerState.variant === 'theme-ink' && isSvg) {
          contrastNotice.className = 'brand-export-notice is-info';
          contrastNotice.innerHTML =
            '<span><strong>Adaptive Vector SVG:</strong> Automatically renders Dark Ink (<code>#0F172A</code>) in light viewers and Light Ink (<code>#F8FAFC</code>) in dark mode.</span>';
        } else {
          contrastNotice.className = 'brand-export-notice is-warning';
          contrastNotice.innerHTML =
            '<span><strong>White Ink on Transparent:</strong> Exported pixels are white with no backdrop and will appear blank on white viewers.</span>' +
            '<span class="brand-notice-actions">' +
              '<button type="button" class="btn-admin-secondary btn-admin-sm" data-export-fix="solid-dark">Bake #0B0F19 Backdrop</button>' +
              '<button type="button" class="btn-admin-secondary btn-admin-sm" data-export-fix="mono-dark">Switch to Dark Ink</button>' +
            '</span>';
        }
      } else {
        contrastNotice.className = 'brand-export-notice is-hidden';
        contrastNotice.innerHTML = '';
      }
    }

    var bgPickerWrap = getEl('brandExportBgPickerWrap');
    if (bgPickerWrap) {
      bgPickerWrap.classList.toggle('is-hidden', supportsAlpha && controllerState.transparent);
    }

    var bgInput = getEl('brandExportBgColor');
    var bgHexInput = getEl('brandExportBgHex');
    var cleanBg = safeHex(controllerState.bgColor, '#0B0F19');
    if (bgInput && bgInput.value.toUpperCase() !== cleanBg) bgInput.value = cleanBg;
    if (bgHexInput && bgHexInput.value.toUpperCase() !== cleanBg) bgHexInput.value = cleanBg;

    // Highlight active segmented buttons
    document.querySelectorAll('#brandExportSection [data-export-asset]').forEach(function (btn) {
      var active = btn.getAttribute('data-export-asset') === controllerState.asset;
      btn.classList.toggle('active', active);
      btn.setAttribute('aria-pressed', String(active));
    });
    document.querySelectorAll('#brandExportSection [data-export-format]').forEach(function (btn) {
      var active = btn.getAttribute('data-export-format') === controllerState.format;
      btn.classList.toggle('active', active);
      btn.setAttribute('aria-pressed', String(active));
    });
    document.querySelectorAll('#brandExportSection [data-export-res]').forEach(function (btn) {
      var active = btn.getAttribute('data-export-res') === String(controllerState.resolution);
      btn.classList.toggle('active', active);
      btn.setAttribute('aria-pressed', String(active));
    });
    document.querySelectorAll('#brandExportSection [data-export-bg-preset]').forEach(function (btn) {
      var active = !controllerState.transparent && btn.getAttribute('data-export-bg-preset') === cleanBg;
      btn.classList.toggle('active', active);
    });
  }

  function renderPreview() {
    syncBgForCurrentPalette(false);
    updateControlsVisibility();

    var stage = getEl('brandPreviewStage');
    var canvasWrap = getEl('brandPreviewArtwork');
    var metaLine = getEl('brandExportMetaReadout');
    var filenamePreview = getEl('brandExportFilenamePreview');
    var paddingVal = getEl('brandExportPaddingValue');

    var colors = resolveColors(controllerState, controllerState.themes);
    var dims = computeOutputDimensions(controllerState);
    var svg = buildSvgString(controllerState, controllerState.themes, { explicitPixelSize: false });

    if (canvasWrap) {
      canvasWrap.innerHTML = svg;
      var svgEl = canvasWrap.querySelector('svg');
      if (svgEl) {
        svgEl.setAttribute('preserveAspectRatio', 'xMidYMid meet');
      }
    }

    if (stage) {
      stage.classList.toggle('is-transparent-bg', colors.transparent);
      stage.classList.toggle('is-light-checker', colors.transparent && (controllerState.variant === 'mono-dark' || (colors.polarity === 'light' && controllerState.variant !== 'mono-light')));
      stage.style.backgroundColor = colors.transparent ? '' : colors.bgColor;
    }

    if (paddingVal) {
      paddingVal.textContent = controllerState.paddingPct + '%';
    }

    var formatMeta = FORMAT_META[controllerState.format] || FORMAT_META.svg;
    var bgSummary = colors.transparent ? 'Transparent' : ('Solid ' + colors.bgColor);
    var ratioNum = (dims.pixelW / dims.pixelH).toFixed(2);
    var sizeSummary = controllerState.format === 'svg'
      ? ('Vector · viewBox ' + dims.viewBox[2] + '×' + dims.viewBox[3])
      : (dims.pixelW + ' × ' + dims.pixelH + ' px · ' + ratioNum + ':1');

    if (metaLine) {
      metaLine.textContent = formatMeta.label + ' · ' + sizeSummary + ' · ' + bgSummary;
    }

    if (filenamePreview) {
      filenamePreview.textContent = buildSuggestedFilename(controllerState, controllerState.themes);
    }
  }

  function applyRbac(role) {
    controllerState.role = String(role || 'admin').toLowerCase();
    var isOwner = controllerState.role === 'admin';
    var section = getEl('brandExportSection');
    var notice = getEl('brandExportRbacNotice');

    if (notice) {
      notice.classList.toggle('is-hidden', isOwner);
      if (!isOwner) {
        notice.innerHTML =
          '<span class="material-symbols-outlined">lock</span>' +
          '<span>Signed in as <strong>' + escAttr(controllerState.role) +
          '</strong>. Official Brand Asset exports require <strong>Admin / Owner</strong> permissions.</span>';
      }
    }

    if (section) {
      section.querySelectorAll('button, input, select').forEach(function (ctrl) {
        ctrl.disabled = !isOwner;
      });
    }
    updateControlsVisibility();
  }

  async function handleDownload() {
    setStatusMessage('');
    if (controllerState.role !== 'admin') {
      setStatusMessage('Only Admin / Owner accounts can download official GEEOOH brand exports.', 'error');
      return;
    }
    if (controllerState.busy) return;

    var format = controllerState.format;
    var meta = FORMAT_META[format];
    if (!meta) {
      setStatusMessage('Unsupported export format selected.', 'error');
      return;
    }

    if (format !== 'svg' && controllerState.resolution === 'custom') {
      var cw = Number(getEl('brandExportCustomWidth')?.value || controllerState.customWidth);
      var ch = Number(getEl('brandExportCustomHeight')?.value || controllerState.customHeight);
      if (!Number.isFinite(cw) || !Number.isFinite(ch) || cw < 64 || ch < 64 || cw > 8192 || ch > 8192) {
        setStatusMessage('Custom width and height must both be between 64 px and 8192 px.', 'error');
        return;
      }
      controllerState.customWidth = Math.round(cw);
      controllerState.customHeight = Math.round(ch);
    }

    if (!controllerState.transparent) {
      syncBgForCurrentPalette(false);
      var validBg = safeHex(controllerState.bgColor, '');
      if (!validBg) {
        setStatusMessage('Enter a valid 6-digit hex background color (for example #0B0F19).', 'error');
        return;
      }
    }

    var downloadBtn = getEl('brandExportDownloadBtn');
    controllerState.busy = true;
    if (window.Admin && downloadBtn) {
      window.Admin.setButtonBusy(downloadBtn, true, format === 'svg' ? 'Preparing SVG...' : 'Rendering ' + format.toUpperCase() + '...');
    }

    try {
      var filename = buildSuggestedFilename(controllerState, controllerState.themes);
      var dims = computeOutputDimensions(controllerState);
      var colors = resolveColors(controllerState, controllerState.themes);

      if (format === 'svg') {
        var svgContent = buildSvgString(controllerState, controllerState.themes, {
          explicitPixelSize: true,
          adaptiveMonoSvg: controllerState.variant === 'theme-ink' && colors.transparent
        });
        var svgBlob = new Blob([svgContent], { type: 'image/svg+xml;charset=utf-8' });
        triggerBlobDownload(svgBlob, filename);
        if (window.Admin) window.Admin.showToast('Downloaded ' + filename, 'success');
      } else {
        // Render foreground SVG (transparent canvas background, let Canvas paint solid bg underneath cleanly)
        var svgForRaster = buildSvgString(
          Object.assign({}, controllerState, { transparent: true }),
          controllerState.themes,
          { explicitPixelSize: true }
        );
        var rasterBlob = await svgToRasterBlob(
          svgForRaster,
          dims.pixelW,
          dims.pixelH,
          format,
          colors.transparent ? 'transparent' : colors.bgColor
        );
        triggerBlobDownload(rasterBlob, filename);
        if (window.Admin) {
          window.Admin.showToast('Downloaded ' + filename + ' (' + dims.pixelW + '×' + dims.pixelH + ' px)', 'success');
        }
      }
    } catch (err) {
      var errMsg = err && err.message ? err.message : 'Unable to export brand asset.';
      setStatusMessage(errMsg, 'error');
      if (window.Admin) window.Admin.showToast(errMsg, 'error');
    } finally {
      controllerState.busy = false;
      if (window.Admin && downloadBtn) {
        window.Admin.setButtonBusy(downloadBtn, false);
      }
    }
  }

  function bindEvents() {
    var section = getEl('brandExportSection');
    if (!section || section.dataset.bound === '1') return;
    section.dataset.bound = '1';

    section.addEventListener('click', function (e) {
      var assetBtn = e.target.closest('[data-export-asset]');
      if (assetBtn) {
        controllerState.asset = assetBtn.getAttribute('data-export-asset') || 'logo';
        syncCustomHeightFromWidth(controllerState.customWidth);
        setStatusMessage('');
        renderPreview();
        return;
      }

      var fmtBtn = e.target.closest('[data-export-format]');
      if (fmtBtn) {
        var nextFmt = fmtBtn.getAttribute('data-export-format') || 'svg';
        controllerState.format = nextFmt;
        if (nextFmt === 'jpeg') {
          controllerState.transparent = false;
          syncBgForCurrentPalette(false);
        }
        setStatusMessage('');
        renderPreview();
        return;
      }

      var resBtn = e.target.closest('[data-export-res]');
      if (resBtn) {
        controllerState.resolution = resBtn.getAttribute('data-export-res') || '2048';
        if (controllerState.resolution === 'custom') {
          syncCustomHeightFromWidth(controllerState.customWidth || 2048);
          var wInput = getEl('brandExportCustomWidth');
          if (wInput) wInput.value = String(controllerState.customWidth);
        }
        setStatusMessage('');
        renderPreview();
        return;
      }

      var fixBtn = e.target.closest('[data-export-fix]');
      if (fixBtn) {
        var action = fixBtn.getAttribute('data-export-fix');
        if (action === 'solid-dark') {
          controllerState.transparent = false;
          syncBgForCurrentPalette(true);
        } else if (action === 'mono-dark') {
          controllerState.variant = 'mono-dark';
          var varSel = getEl('brandExportVariant');
          if (varSel) varSel.value = 'mono-dark';
          syncBgForCurrentPalette(true);
        }
        setStatusMessage('');
        renderPreview();
        return;
      }

      var bgPresetBtn = e.target.closest('[data-export-bg-preset]');
      if (bgPresetBtn) {
        var hex = safeHex(bgPresetBtn.getAttribute('data-export-bg-preset'), '#0B0F19');
        var testColors = resolveColors(Object.assign({}, controllerState, { transparent: false }), controllerState.themes);
        var minC = Math.min(contrastRatio(testColors.wordmarkColor, hex), contrastRatio(testColors.symbolColor, hex));
        if (minC < 2.2) {
          setStatusMessage('That backdrop (' + hex + ') would make the current artwork invisible. Keeping high-contrast ' + testColors.autoBg + '.', 'error');
          controllerState.transparent = false;
          controllerState.bgColor = testColors.autoBg;
        } else {
          controllerState.transparent = false;
          controllerState.bgColor = hex;
          setStatusMessage('');
        }
        renderPreview();
      }
    });

    getEl('brandExportVariant')?.addEventListener('change', function (e) {
      controllerState.variant = e.target.value || 'theme-accent';
      syncBgForCurrentPalette(true);
      setStatusMessage('');
      renderPreview();
    });

    getEl('brandExportAccent')?.addEventListener('change', function (e) {
      controllerState.accent = e.target.value || 'orange';
      setStatusMessage('');
      renderPreview();
    });

    getEl('brandExportPolarity')?.addEventListener('change', function (e) {
      controllerState.polarity = e.target.value === 'light' ? 'light' : 'dark';
      syncBgForCurrentPalette(true);
      setStatusMessage('');
      renderPreview();
    });

    getEl('brandExportTransparent')?.addEventListener('change', function (e) {
      controllerState.transparent = Boolean(e.target.checked);
      if (!controllerState.transparent) {
        syncBgForCurrentPalette(false);
      }
      setStatusMessage('');
      renderPreview();
    });

    getEl('brandExportBgColor')?.addEventListener('input', function (e) {
      var hex = safeHex(e.target.value, '');
      if (hex) {
        controllerState.transparent = false;
        controllerState.bgColor = hex;
        setStatusMessage('');
        renderPreview();
      }
    });

    getEl('brandExportBgHex')?.addEventListener('input', function (e) {
      var val = String(e.target.value || '').trim();
      if (val && val.charAt(0) !== '#') val = '#' + val;
      var hex = safeHex(val, '');
      if (hex) {
        controllerState.transparent = false;
        controllerState.bgColor = hex;
        setStatusMessage('');
        renderPreview();
      }
    });

    getEl('brandExportPadding')?.addEventListener('input', function (e) {
      controllerState.paddingPct = Math.max(0, Math.min(24, Number(e.target.value) || 0));
      if (controllerState.aspectLocked) {
        syncCustomHeightFromWidth(controllerState.customWidth);
      }
      renderPreview();
    });

    getEl('brandExportAspectLock')?.addEventListener('change', function (e) {
      controllerState.aspectLocked = Boolean(e.target.checked);
      if (controllerState.aspectLocked) {
        syncCustomHeightFromWidth(controllerState.customWidth);
        renderPreview();
      }
    });

    getEl('brandExportCustomWidth')?.addEventListener('input', function (e) {
      var v = Math.round(Number(e.target.value));
      if (Number.isFinite(v) && v > 0) {
        controllerState.customWidth = v;
        if (controllerState.aspectLocked && v >= 64 && v <= 8192) {
          syncCustomHeightFromWidth(v);
        }
        renderPreview();
      }
    });

    getEl('brandExportCustomHeight')?.addEventListener('input', function (e) {
      var v = Math.round(Number(e.target.value));
      if (Number.isFinite(v) && v > 0) {
        controllerState.customHeight = v;
        if (controllerState.aspectLocked && v >= 64 && v <= 8192) {
          syncCustomWidthFromHeight(v);
        }
        renderPreview();
      }
    });

    getEl('brandExportSyncSiteThemeBtn')?.addEventListener('click', function () {
      var docAccent = document.documentElement.getAttribute('data-accent') || 'orange';
      var docTheme = document.documentElement.getAttribute('data-theme') === 'light' ? 'light' : 'dark';
      controllerState.accent = docAccent;
      controllerState.polarity = docTheme;
      controllerState.variant = 'theme-accent';
      syncBgForCurrentPalette(true);
      var vSel = getEl('brandExportVariant');
      var pSel = getEl('brandExportPolarity');
      if (vSel) vSel.value = 'theme-accent';
      if (pSel) pSel.value = docTheme;
      populateAccentSelect();
      renderPreview();
    });

    getEl('brandExportDownloadBtn')?.addEventListener('click', handleDownload);
  }

  function init(config) {
    var cfg = config || {};
    if (Array.isArray(cfg.themes)) {
      controllerState.themes = cfg.themes;
    }
    if (cfg.role) {
      controllerState.role = String(cfg.role).toLowerCase();
    }

    if (!controllerState.initialized) {
      var activeAccent = cfg.settings?.accentColor || document.documentElement.getAttribute('data-accent') || 'orange';
      var activeMode = cfg.settings?.defaultTheme || (document.documentElement.getAttribute('data-theme') === 'light' ? 'light' : 'dark');
      controllerState.accent = activeAccent === 'green' ? 'emerald' : activeAccent;
      controllerState.polarity = activeMode === 'light' ? 'light' : 'dark';
      controllerState.transparent = false;
      syncBgForCurrentPalette(true);
      var pSel = getEl('brandExportPolarity');
      if (pSel) pSel.value = controllerState.polarity;
      syncCustomHeightFromWidth(2048);
      controllerState.initialized = true;
    }

    populateAccentSelect();
    bindEvents();
    applyRbac(controllerState.role);
    renderPreview();
  }

  function updateContext(config) {
    var cfg = config || {};
    if (Array.isArray(cfg.themes)) {
      controllerState.themes = cfg.themes;
      populateAccentSelect();
    }
    if (cfg.role) {
      applyRbac(cfg.role);
    }
    renderPreview();
  }

  window.GeeoohBrandExport = {
    SYMBOL_PATHS: SYMBOL_PATHS,
    WORDMARK_GLYPHS: WORDMARK_GLYPHS,
    init: init,
    updateContext: updateContext,
    applyRbac: applyRbac,
    buildSvgString: buildSvgString,
    computeOutputDimensions: computeOutputDimensions,
    buildSuggestedFilename: buildSuggestedFilename,
    svgToRasterBlob: svgToRasterBlob,
    resolveColors: resolveColors,
    getState: function () { return Object.assign({}, controllerState); }
  };
})(window);
