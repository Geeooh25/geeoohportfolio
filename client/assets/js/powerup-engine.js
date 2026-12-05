/**
 * powerup-engine.js — Canvas 2D Awakening & Energy Particle Field
 * Reads live CSS custom properties from theme.css / theme.js dynamically.
 * Zero external network calls or dependencies.
 */
(function (window, document) {
  'use strict';

  function readThemePalette() {
    var root = document.documentElement;
    var styles = getComputedStyle(root);
    var accent = styles.getPropertyValue('--accent-primary').trim() || '#FF6B00';
    var accentSecondary = styles.getPropertyValue('--accent-secondary').trim() || accent;
    var textPrimary = styles.getPropertyValue('--text-primary').trim() || '#F9FAFB';
    var mode = root.getAttribute('data-theme') ||
      (document.body && document.body.classList.contains('light-theme') ? 'light' : 'dark');

    return {
      accent: accent,
      accentSecondary: accentSecondary,
      textPrimary: textPrimary,
      isLight: mode === 'light'
    };
  }

  function createEngine(canvas) {
    if (!canvas) {
      return {
        start: function () {},
        setStage: function () {},
        setEnergy: function () {},
        setPointer: function () {},
        destroy: function () {}
      };
    }

    var ctx = canvas.getContext('2d');
    if (!ctx) {
      return {
        start: function () {},
        setStage: function () {},
        setEnergy: function () {},
        setPointer: function () {},
        destroy: function () {}
      };
    }

    var rafId = null;
    var active = false;
    var stage = 1;
    var energy = 0.2;
    var reducedMotion = false;
    var isPulse = false;
    var particles = [];
    var pointer = { x: 0.5, y: 0.46, active: false };
    var palette = readThemePalette();
    var lastTime = 0;

    function getCount() {
      var w = window.innerWidth || 1024;
      return w <= 640 ? 40 : 72;
    }

    function resize() {
      var dpr = Math.min(window.devicePixelRatio || 1, 2);
      var w = Math.max(300, window.innerWidth || canvas.clientWidth || 800);
      var h = Math.max(300, window.innerHeight || canvas.clientHeight || 600);
      canvas.width = Math.floor(w * dpr);
      canvas.height = Math.floor(h * dpr);
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    }

    function seedParticles() {
      particles = [];
      var count = getCount();
      for (var i = 0; i < count; i++) {
        var angle = (i / count) * Math.PI * 2 + (Math.random() - 0.5) * 0.25;
        var radius = isPulse
          ? 0.08 + Math.random() * 0.24
          : 0.16 + Math.random() * 0.44;
        particles.push({
          angle: angle,
          radius: radius,
          baseRadius: 0.1 + (i % 5) * 0.032 + Math.random() * 0.04,
          speed: (0.28 + Math.random() * 0.52) * (i % 2 === 0 ? 1 : -1),
          size: 1.1 + Math.random() * 2.1,
          alpha: 0.35 + Math.random() * 0.65,
          secondary: i % 3 === 0
        });
      }
    }

    function refreshPalette() {
      palette = readThemePalette();
    }

    function drawStatic() {
      var w = window.innerWidth || 800;
      var h = window.innerHeight || 600;
      var minDim = Math.min(w, h);
      var cx = w * 0.5;
      var cy = h * 0.46;

      ctx.clearRect(0, 0, w, h);
      for (var i = 0; i < particles.length; i++) {
        var p = particles[i];
        var dist = p.baseRadius * minDim * 1.15;
        var px = cx + Math.cos(p.angle) * dist;
        var py = cy + Math.sin(p.angle) * dist;

        ctx.beginPath();
        ctx.arc(px, py, p.size, 0, Math.PI * 2);
        ctx.fillStyle = p.secondary ? palette.accentSecondary : palette.accent;
        ctx.globalAlpha = p.alpha * (palette.isLight ? 0.55 : 0.7);
        ctx.fill();
      }
      ctx.globalAlpha = 1;
    }

    function tick(now) {
      if (!active) {
        rafId = null;
        return;
      }

      if (!lastTime) lastTime = now;
      var dt = Math.min(0.05, Math.max(0.004, (now - lastTime) * 0.001));
      lastTime = now;

      var w = window.innerWidth || 800;
      var h = window.innerHeight || 600;
      var minDim = Math.min(w, h);
      var cx = w * 0.5;
      var cy = h * 0.46;
      var ptrX = pointer.x * w;
      var ptrY = pointer.y * h;

      ctx.clearRect(0, 0, w, h);

      var alphaScale = palette.isLight ? 0.65 : 0.85;
      var orbitTightness = stage === 1 ? 0.45 : stage === 2 ? 0.92 : 0;

      for (var i = 0; i < particles.length; i++) {
        var p = particles[i];

        if (stage === 1) {
          p.angle += p.speed * dt * (0.6 + energy * 0.9);
          p.radius += (p.baseRadius * 1.15 - p.radius) * Math.min(1, dt * 2.2);
        } else if (stage === 2) {
          p.angle += p.speed * dt * (1.35 + energy * 1.15);
          p.radius += (p.baseRadius - p.radius) * Math.min(1, dt * 3.6);
        } else {
          p.angle += p.speed * dt * 1.8;
          p.radius += dt * (0.95 + (i % 4) * 0.25);
        }

        var rPx = p.radius * minDim * (0.9 + orbitTightness * 0.15);
        var x = cx + Math.cos(p.angle) * rPx;
        var y = cy + Math.sin(p.angle) * rPx;

        if (pointer.active && stage < 3) {
          var dx = ptrX - x;
          var dy = ptrY - y;
          var distSq = dx * dx + dy * dy;
          var influence = minDim * 0.34;
          if (distSq > 4 && distSq < influence * influence) {
            var pull = (1 - Math.sqrt(distSq) / influence) * 18;
            x += (dx / Math.sqrt(distSq)) * pull;
            y += (dy / Math.sqrt(distSq)) * pull;
          }
        }

        // Subtle kinetic filament toward center in Stage 2
        if (stage === 2 && i % 4 === 0) {
          ctx.beginPath();
          ctx.moveTo(x, y);
          ctx.lineTo(
            x - Math.cos(p.angle) * 14,
            y - Math.sin(p.angle) * 14
          );
          ctx.strokeStyle = p.secondary ? palette.accentSecondary : palette.accent;
          ctx.lineWidth = 1;
          ctx.globalAlpha = p.alpha * 0.35 * alphaScale;
          ctx.stroke();
        }

        ctx.beginPath();
        ctx.arc(x, y, p.size * (stage === 2 ? 1.1 : 1), 0, Math.PI * 2);
        ctx.fillStyle = p.secondary ? palette.accentSecondary : palette.accent;
        ctx.globalAlpha = p.alpha * alphaScale * (stage === 3 ? Math.max(0, 1 - (p.radius - 0.2)) : 1);
        ctx.fill();
      }

      ctx.globalAlpha = 1;
      rafId = requestAnimationFrame(tick);
    }

    function onThemeUpdate() {
      refreshPalette();
      if (reducedMotion && active) drawStatic();
    }

    function onResize() {
      if (!active) return;
      resize();
      if (reducedMotion) drawStatic();
    }

    function start(opts) {
      destroy();
      opts = opts || {};
      reducedMotion = Boolean(opts.reducedMotion);
      isPulse = Boolean(opts.pulse);
      stage = opts.stage || 1;
      energy = typeof opts.energy === 'number' ? opts.energy : 0.2;
      active = true;
      lastTime = 0;

      refreshPalette();
      resize();
      seedParticles();

      window.addEventListener('resize', onResize, { passive: true });
      window.addEventListener('theme-change', onThemeUpdate);
      window.addEventListener('accent-change', onThemeUpdate);

      if (reducedMotion) {
        drawStatic();
      } else {
        rafId = requestAnimationFrame(tick);
      }
    }

    function setStage(nextStage) {
      stage = nextStage;
    }

    function setEnergy(val) {
      energy = Math.max(0, Math.min(1, Number(val) || 0));
    }

    function setPointer(clientX, clientY, isActive) {
      var w = window.innerWidth || 1;
      var h = window.innerHeight || 1;
      pointer.x = clientX / w;
      pointer.y = clientY / h;
      pointer.active = Boolean(isActive);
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
      setStage: setStage,
      setEnergy: setEnergy,
      setPointer: setPointer,
      destroy: destroy
    };
  }

  window.GeeoohPowerUpEngine = {
    create: createEngine
  };
})(window, document);
