/**
 * powerup-engine.js — Unified 2D Particle & SVG-Construction Engine (4-Stage Intro)
 *
 * Frame 0 draws immediately inside start() — zero blank delay.
 * Supports two calibrated modes:
 *  - 'initial' (~1.12s): Full 4-stage particle convergence -> SVG clipPath symbol + orbital sweep -> crossbar beam wordmark -> readiness-gated dissolve
 *  - 'refresh' (~0.76s): Fast internal replay preset if explicitly requested
 */
(function (window, document) {
  'use strict';

  var PROFILES = {
    initial: {
      STAGE1_END: 180,
      CORE_START: 150,
      CORE_DUR: 260,
      BOWL_START: 260,
      BOWL_DUR: 220,
      ORBIT_SWEEP_START: 380,
      SWEEP_DUR: 280,
      ORBIT_WING_START: 540,
      WING_DUR: 220,
      STAGE2_END: 760,
      STAGE3_END: 980,
      REVEAL_MS: 1120
    },
    refresh: {
      STAGE1_END: 130,
      CORE_START: 110,
      CORE_DUR: 190,
      BOWL_START: 180,
      BOWL_DUR: 160,
      ORBIT_SWEEP_START: 250,
      SWEEP_DUR: 210,
      ORBIT_WING_START: 340,
      WING_DUR: 170,
      STAGE2_END: 480,
      STAGE3_END: 640,
      REVEAL_MS: 760
    }
  };

  function clamp01(v) {
    return v < 0 ? 0 : v > 1 ? 1 : v;
  }

  function easeOutCubic(t) {
    var inv = 1 - clamp01(t);
    return 1 - inv * inv * inv;
  }

  function easeInOutCubic(t) {
    t = clamp01(t);
    return t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2;
  }

  function readThemePalette() {
    var root = document.documentElement;
    var rootStyles = getComputedStyle(root);
    var bodyStyles = document.body ? getComputedStyle(document.body) : rootStyles;
    function readVar(name, fallback) {
      return (rootStyles.getPropertyValue(name) || bodyStyles.getPropertyValue(name) || '').trim() || fallback;
    }
    var mode = root.getAttribute('data-theme') ||
      (root.classList.contains('light-theme') || (document.body && document.body.classList.contains('light-theme')) ? 'light' : 'dark');
    var accent = readVar('--accent-primary', '#FF6B00');
    var accentSecondary = readVar('--accent-secondary', accent);
    var textPrimary = readVar('--text-primary', mode === 'light' ? '#0F172A' : '#F9FAFB');

    return {
      accent: accent,
      accentSecondary: accentSecondary,
      textPrimary: textPrimary,
      isLight: mode === 'light'
    };
  }

  function samplePathNormalized(pathEl, count) {
    var pts = [];
    if (!pathEl || typeof pathEl.getTotalLength !== 'function' || typeof pathEl.getPointAtLength !== 'function') {
      return pts;
    }
    try {
      var len = pathEl.getTotalLength();
      if (!len || !isFinite(len)) return pts;
      for (var i = 0; i < count; i++) {
        var frac = i / Math.max(1, count - 1);
        var pt = pathEl.getPointAtLength(frac * len);
        pts.push({ vx: pt.x / 100, vy: pt.y / 100, t: frac });
      }
    } catch (_) {}
    return pts;
  }

  function fallbackPoints(group, count) {
    var pts = [];
    for (var i = 0; i < count; i++) {
      var t = i / Math.max(1, count - 1);
      if (group === 'upper') {
        var ang = -0.35 + t * Math.PI * 1.15;
        pts.push({ vx: 0.48 + Math.cos(ang) * 0.28, vy: 0.47 - Math.sin(ang) * 0.28, t: t });
      } else if (group === 'bowl') {
        pts.push({ vx: 0.26 + t * 0.29, vy: 0.72 + Math.sin(t * Math.PI) * 0.06, t: t });
      } else if (group === 'sweep') {
        pts.push({
          vx: 0.08 + t * 0.76,
          vy: 0.69 - t * 0.26 + (t > 0.65 ? (t - 0.65) * 0.4 : 0),
          t: t
        });
      } else {
        pts.push({ vx: 0.68 + t * 0.25, vy: 0.37 - t * 0.16, t: t });
      }
    }
    return pts;
  }

  function createEngine(canvas) {
    if (!canvas) return null;

    var ctx = null;
    try {
      ctx = canvas.getContext('2d');
    } catch (_) {
      ctx = null;
    }
    if (!ctx) return null;

    var rafId = null;
    var active = false;
    var reducedMotion = false;
    var svgEl = null;
    var wordmarkEl = null;
    var onMilestone = null;
    var profile = PROFILES.initial;

    var clipPolys = { upper: null, bowl: null, sweep: null, wing: null };
    var fragGroups = { upper: null, bowl: null, sweep: null, wing: null };
    var clipDone = { upper: false, bowl: false, sweep: false, wing: false };

    var targets = {
      upper: fallbackPoints('upper', 44),
      bowl: fallbackPoints('bowl', 20),
      sweep: fallbackPoints('sweep', 44),
      wing: fallbackPoints('wing', 22)
    };

    var particles = [];
    var palette = readThemePalette();

    var lastFrameAt = 0;
    var elapsedMs = 0;
    var emitted = {};
    var viewW = 1024;
    var viewH = 768;

    function getParticleCount(w, isRefresh) {
      if (isRefresh) {
        if (w <= 480) return 40;
        return 64;
      }
      if (w <= 480) return 58;
      if (w <= 900) return 84;
      return 120;
    }

    function resize() {
      var dpr = Math.min(window.devicePixelRatio || 1, 2);
      viewW = Math.max(300, window.innerWidth || canvas.clientWidth || 800);
      viewH = Math.max(300, window.innerHeight || canvas.clientHeight || 600);
      canvas.width = Math.floor(viewW * dpr);
      canvas.height = Math.floor(viewH * dpr);
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    }

    function getSymbolBox() {
      if (svgEl && svgEl.getBoundingClientRect) {
        var r = svgEl.getBoundingClientRect();
        if (r && r.width > 16 && r.height > 16) {
          return {
            left: r.left,
            top: r.top,
            width: r.width,
            height: r.height,
            cx: r.left + r.width * 0.5,
            cy: r.top + r.height * 0.5
          };
        }
      }
      var size = viewW <= 480
        ? Math.min(68, Math.max(44, viewW * 0.14))
        : Math.min(168, Math.max(72, viewW * 0.118));
      return {
        left: viewW * 0.5 - size * 0.5,
        top: viewH * 0.5 - size * 0.5,
        width: size,
        height: size,
        cx: viewW * 0.5,
        cy: viewH * 0.5
      };
    }

    function getWordmarkSpan(symbolBox) {
      if (wordmarkEl && wordmarkEl.getBoundingClientRect) {
        var r = wordmarkEl.getBoundingClientRect();
        if (r && r.width > 24) {
          return {
            left: r.left,
            width: r.width,
            cy: r.top + r.height * 0.5,
            halfH: Math.max(14, r.height * 0.44)
          };
        }
      }
      return {
        left: symbolBox.left + symbolBox.width + Math.max(10, symbolBox.width * 0.2),
        width: symbolBox.width * 2.75,
        cy: symbolBox.cy,
        halfH: symbolBox.height * 0.34
      };
    }

    function sampleSvgTargets(el) {
      svgEl = el || null;
      if (!svgEl || !svgEl.querySelector) return;

      var u = samplePathNormalized(svgEl.querySelector('#bootPathUpper'), 44);
      var b = samplePathNormalized(svgEl.querySelector('#bootPathBowl'), 20);
      var s = samplePathNormalized(svgEl.querySelector('#bootPathOrbitSweep'), 44);
      var w = samplePathNormalized(svgEl.querySelector('#bootPathOrbitWing'), 22);

      if (u.length > 8) targets.upper = u;
      if (b.length > 6) targets.bowl = b;
      if (s.length > 8) targets.sweep = s;
      if (w.length > 6) targets.wing = w;

      clipPolys.upper = svgEl.querySelector('#bootClipUpperPoly');
      clipPolys.bowl = svgEl.querySelector('#bootClipBowlPoly');
      clipPolys.sweep = svgEl.querySelector('#bootClipOrbitSweepPoly');
      clipPolys.wing = svgEl.querySelector('#bootClipOrbitWingPoly');

      fragGroups.upper = svgEl.querySelector('.boot-frag-upper');
      fragGroups.bowl = svgEl.querySelector('.boot-frag-bowl');
      fragGroups.sweep = svgEl.querySelector('.boot-frag-orbit-sweep');
      fragGroups.wing = svgEl.querySelector('.boot-frag-orbit-wing');

      clipDone = { upper: false, bowl: false, sweep: false, wing: false };
    }

    function updateSvgClips(ms) {
      function applyTransform(key, poly, grp, progress, dx0, dy0) {
        if (!poly) return;
        if (progress <= 0) {
          poly.setAttribute('transform', 'translate(' + dx0 + ', ' + dy0 + ')');
          return;
        }
        if (progress >= 1) {
          if (!clipDone[key]) {
            clipDone[key] = true;
            poly.setAttribute('transform', 'translate(0, 0)');
            if (grp && grp.removeAttribute) grp.removeAttribute('clip-path');
          }
          return;
        }
        var e = easeOutCubic(progress);
        var dx = Math.round(((1 - e) * dx0) * 100) / 100;
        var dy = Math.round(((1 - e) * dy0) * 100) / 100;
        poly.setAttribute('transform', 'translate(' + dx + ', ' + dy + ')');
      }

      var upperT = clamp01((ms - profile.CORE_START) / profile.CORE_DUR);
      var bowlT = clamp01((ms - profile.BOWL_START) / profile.BOWL_DUR);
      var sweepT = clamp01((ms - profile.ORBIT_SWEEP_START) / profile.SWEEP_DUR);
      var wingT = clamp01((ms - profile.ORBIT_WING_START) / profile.WING_DUR);

      applyTransform('upper', clipPolys.upper, fragGroups.upper, upperT, 76, -72);
      applyTransform('bowl', clipPolys.bowl, fragGroups.bowl, bowlT, -84, 0);
      applyTransform('sweep', clipPolys.sweep, fragGroups.sweep, sweepT, -104, 52);
      applyTransform('wing', clipPolys.wing, fragGroups.wing, wingT, -52, 34);
    }

    function seedParticles(isRefresh) {
      particles = [];
      var count = getParticleCount(viewW, isRefresh);
      var box = getSymbolBox();
      var spreadScale = isRefresh ? 0.55 : 1;
      var spanW = Math.min(viewW * 0.42, Math.max(box.width * 2.2, 180)) * spreadScale;
      var spanH = Math.min(viewH * 0.4, Math.max(box.height * 2.1, 170)) * spreadScale;

      for (var i = 0; i < count; i++) {
        var frac = i / count;
        var group;
        if (frac < 0.35) group = 'upper';
        else if (frac < 0.52) group = 'bowl';
        else if (frac < 0.84) group = 'sweep';
        else group = 'wing';

        var list = targets[group];
        var tgt = list[i % list.length];
        var tx = box.left + tgt.vx * box.width;
        var ty = box.top + tgt.vy * box.height;

        var startX, startY, curveMag;
        var jitterA = Math.sin(i * 1.97) * 0.5 + 0.5;
        var jitterB = Math.cos(i * 2.63) * 0.5 + 0.5;

        if (group === 'upper') {
          var upperAng = -Math.PI * 0.15 - tgt.t * Math.PI * 1.1 + (jitterA - 0.5) * 0.55;
          var uDist = 0.55 + jitterB * 0.65;
          startX = box.cx + Math.cos(upperAng) * spanW * uDist;
          startY = box.cy + Math.sin(upperAng) * spanH * uDist;
          curveMag = (i % 2 === 0 ? 1 : -0.6) * (20 + jitterA * 38) * spreadScale;
        } else if (group === 'bowl') {
          startX = box.cx + (tgt.vx - 0.5) * spanW * (1.2 + jitterA * 0.5) - spanW * 0.25;
          startY = box.cy + spanH * (0.55 + jitterB * 0.55);
          curveMag = (18 + jitterA * 24) * spreadScale;
        } else if (group === 'sweep') {
          var diag = -0.58;
          var distBack = spanW * (0.65 + jitterA * 0.72);
          var perp = (jitterB - 0.5) * box.height * 0.65;
          startX = tx - Math.cos(diag) * distBack - Math.sin(diag) * perp;
          startY = ty - Math.sin(diag) * distBack + Math.cos(diag) * perp;
          curveMag = (jitterB - 0.5) * 34 * spreadScale;
        } else {
          startX = box.cx + spanW * (0.6 + jitterA * 0.55);
          startY = box.cy - spanH * (0.38 + jitterB * 0.45);
          curveMag = (-20 - jitterA * 22) * spreadScale;
        }

        particles.push({
          group: group,
          idx: i,
          tgt: tgt,
          startX: startX,
          startY: startY,
          x: startX,
          y: startY,
          prevX: startX,
          prevY: startY,
          curveMag: curveMag,
          delayFrac: (i % 7) * 0.032,
          size: group === 'sweep' || group === 'upper' ? (1.55 + (i % 3) * 0.5) : (1.35 + (i % 3) * 0.45),
          alpha: 0.65 + (i % 4) * 0.08,
          secondary: i % 3 === 0,
          wordmarkCarrier: i % 2 === 0
        });
      }
    }

    function emitOnce(key, payload) {
      if (emitted[key]) return;
      emitted[key] = true;
      if (typeof onMilestone === 'function') {
        try {
          onMilestone(key, payload);
        } catch (_) {}
      }
    }

    function renderFrame(dt) {
      var box = getSymbolBox();
      var alphaScale = palette.isLight ? 0.8 : 0.94;
      var globalFade = 1;

      if (elapsedMs >= profile.STAGE2_END) {
        updateSvgClips(profile.STAGE2_END);
      } else if (elapsedMs >= profile.CORE_START) {
        updateSvgClips(elapsedMs);
      }

      if (elapsedMs >= profile.STAGE3_END) {
        globalFade = Math.max(0, 1 - (elapsedMs - profile.STAGE3_END) / Math.max(120, profile.REVEAL_MS - profile.STAGE3_END));
      } else if (elapsedMs >= profile.STAGE2_END) {
        globalFade = Math.max(0.28, 1 - ((elapsedMs - profile.STAGE2_END) / Math.max(1, profile.STAGE3_END - profile.STAGE2_END)) * 0.68);
      }

      ctx.clearRect(0, 0, viewW, viewH);
      if (globalFade <= 0.01) return;

      var wordSpan = elapsedMs >= profile.STAGE2_END ? getWordmarkSpan(box) : null;
      var stage3T = elapsedMs >= profile.STAGE2_END
        ? clamp01((elapsedMs - profile.STAGE2_END) / Math.max(1, profile.STAGE3_END - profile.STAGE2_END))
        : 0;
      var beamFrontX = wordSpan ? (wordSpan.left + easeOutCubic(Math.min(1, stage3T * 1.18)) * wordSpan.width) : box.cx;

      var crossbarTipX = box.left + box.width * 0.875;
      var crossbarTipY = box.top + box.height * 0.46;

      for (var i = 0; i < particles.length; i++) {
        var p = particles[i];
        p.prevX = p.x;
        p.prevY = p.y;

        var tx = box.left + p.tgt.vx * box.width;
        var ty = box.top + p.tgt.vy * box.height;
        var goalX = tx;
        var goalY = ty;
        var useDirectCurve = false;

        if (elapsedMs < profile.STAGE1_END) {
          useDirectCurve = true;
          var rawP = (elapsedMs / Math.max(1, profile.STAGE1_END) - p.delayFrac) / (1 - p.delayFrac);
          var t1 = easeInOutCubic(rawP);
          var dx1 = tx - p.startX;
          var dy1 = ty - p.startY;
          var len1 = Math.max(1, Math.hypot(dx1, dy1));
          var nx = -dy1 / len1;
          var ny = dx1 / len1;
          var arc = Math.sin(t1 * Math.PI) * p.curveMag * (1 - t1 * 0.65);
          p.x = p.startX + dx1 * t1 + nx * arc;
          p.y = p.startY + dy1 * t1 + ny * arc;
        } else if (elapsedMs < profile.STAGE2_END) {
          if (p.group === 'upper') {
            var uWave = clamp01((elapsedMs - profile.CORE_START) / profile.CORE_DUR);
            var shimmerU = (1 - uWave) * 3.2;
            goalX = tx + Math.cos(elapsedMs * 0.012 + i) * shimmerU;
            goalY = ty + Math.sin(elapsedMs * 0.012 + i) * shimmerU;
          } else if (p.group === 'bowl') {
            var bWave = clamp01((elapsedMs - profile.BOWL_START) / profile.BOWL_DUR);
            goalX = tx - (1 - bWave) * box.width * 0.08;
            goalY = ty;
          } else if (p.group === 'sweep') {
            if (elapsedMs < profile.ORBIT_SWEEP_START) {
              var pre = clamp01((elapsedMs - profile.CORE_START) / Math.max(1, profile.ORBIT_SWEEP_START - profile.CORE_START));
              goalX = tx - (1 - pre * 0.4) * box.width * 0.22;
              goalY = ty + (1 - pre * 0.4) * box.height * 0.12;
            } else {
              goalX = tx;
              goalY = ty;
            }
          } else {
            if (elapsedMs < profile.ORBIT_WING_START) {
              goalX = tx - box.width * 0.14;
              goalY = ty + box.height * 0.09;
            } else {
              goalX = tx;
              goalY = ty;
            }
          }
          var pull2 = Math.min(1, dt * 15);
          p.x += (goalX - p.x) * pull2;
          p.y += (goalY - p.y) * pull2;
        } else {
          if (p.wordmarkCarrier && wordSpan) {
            var slotFrac = (i % 18) / 17;
            var targetLetterX = wordSpan.left + slotFrac * wordSpan.width;
            var launchDelay = slotFrac * 0.42;
            var localT = easeOutCubic(clamp01((stage3T - launchDelay) / 0.58));
            var waveY = Math.sin(slotFrac * Math.PI * 3 + elapsedMs * 0.008 + i) * (wordSpan.halfH * 0.52) * (1 - localT * 0.45);
            goalX = crossbarTipX + (Math.min(beamFrontX, targetLetterX) - crossbarTipX) * localT;
            goalY = crossbarTipY + (wordSpan.cy + waveY - crossbarTipY) * localT;
            var pull3 = Math.min(1, dt * 13);
            p.x += (goalX - p.x) * pull3;
            p.y += (goalY - p.y) * pull3;
          } else {
            var pullHold = Math.min(1, dt * 12);
            p.x += (tx - p.x) * pullHold;
            p.y += (ty - p.y) * pullHold;
          }
        }

        var moveDx = p.x - p.prevX;
        var moveDy = p.y - p.prevY;
        var moveLen = Math.hypot(moveDx, moveDy);

        if (moveLen > 0.45 || useDirectCurve) {
          var tailX = useDirectCurve ? p.prevX - moveDx * 1.4 : p.prevX - moveDx * 1.1;
          var tailY = useDirectCurve ? p.prevY - moveDy * 1.4 : p.prevY - moveDy * 1.1;
          ctx.beginPath();
          ctx.moveTo(tailX, tailY);
          ctx.lineTo(p.x, p.y);
          ctx.strokeStyle = p.secondary ? palette.accentSecondary : palette.accent;
          ctx.lineWidth = Math.max(1.1, p.size * 0.85);
          ctx.globalAlpha = p.alpha * 0.58 * alphaScale * globalFade;
          ctx.stroke();
        }

        ctx.beginPath();
        ctx.arc(p.x, p.y, p.size, 0, Math.PI * 2);
        ctx.fillStyle = p.secondary ? palette.accentSecondary : palette.textPrimary;
        ctx.globalAlpha = p.alpha * alphaScale * globalFade;
        ctx.fill();
      }

      ctx.globalAlpha = 1;
    }

    function tick(now) {
      if (!active) {
        rafId = null;
        return;
      }

      if (document.hidden) {
        lastFrameAt = now;
        rafId = requestAnimationFrame(tick);
        return;
      }

      if (!lastFrameAt) lastFrameAt = now;
      var rawDt = (now - lastFrameAt) * 0.001;
      lastFrameAt = now;
      var dt = Math.min(0.048, Math.max(0.008, rawDt));
      elapsedMs += dt * 1000;

      if (elapsedMs >= profile.STAGE1_END) emitOnce('stage:2', 2);
      if (elapsedMs >= profile.CORE_START) emitOnce('phase:core', true);
      if (elapsedMs >= profile.ORBIT_SWEEP_START) emitOnce('phase:orbit', true);
      if (elapsedMs >= profile.STAGE2_END) emitOnce('stage:3', 3);
      if (elapsedMs >= profile.STAGE3_END) emitOnce('stage:4', 4);
      if (elapsedMs >= profile.REVEAL_MS) {
        updateSvgClips(profile.STAGE2_END);
        emitOnce('phase:reveal', true);
        active = false;
        rafId = null;
        ctx.clearRect(0, 0, viewW, viewH);
        return;
      }

      renderFrame(dt);
      rafId = requestAnimationFrame(tick);
    }

    function onThemeUpdate() {
      palette = readThemePalette();
      if (reducedMotion && active) ctx.clearRect(0, 0, viewW, viewH);
    }

    function onResize() {
      if (!active) return;
      resize();
      if (reducedMotion) ctx.clearRect(0, 0, viewW, viewH);
    }

    function start(opts) {
      destroy();
      opts = opts || {};
      var mode = opts.mode === 'refresh' ? 'refresh' : 'initial';
      profile = PROFILES[mode] || PROFILES.initial;
      reducedMotion = Boolean(opts.reducedMotion);
      svgEl = opts.svgEl || null;
      wordmarkEl = opts.wordmarkEl || null;
      onMilestone = typeof opts.onMilestone === 'function' ? opts.onMilestone : null;

      elapsedMs = 0;
      lastFrameAt = 0;
      emitted = {};
      active = true;

      if (svgEl) sampleSvgTargets(svgEl);
      palette = readThemePalette();
      resize();
      seedParticles(mode === 'refresh');

      window.addEventListener('resize', onResize, { passive: true });
      window.addEventListener('theme-change', onThemeUpdate);
      window.addEventListener('accent-change', onThemeUpdate);

      emitOnce('stage:1', 1);

      if (reducedMotion) {
        updateSvgClips(profile.STAGE2_END);
        ctx.clearRect(0, 0, viewW, viewH);
      } else {
        renderFrame(0.016);
        rafId = requestAnimationFrame(tick);
      }
    }

    function destroy() {
      active = false;
      if (rafId) {
        cancelAnimationFrame(rafId);
        rafId = null;
      }
      window.removeEventListener('resize', onResize);
      window.removeEventListener('theme-change', onThemeUpdate);
      window.removeEventListener('accent-change', onThemeUpdate);
    }

    return {
      start: start,
      destroy: destroy
    };
  }

  window.GeeoohPowerUpEngine = {
    create: createEngine,
    PROFILES: PROFILES
  };
})(window, document);
