/**
 * identity-orbit.js — GEEOOH — THE UNKNOWN
 * Restores and expands the hero profile-image ring into an interactive
 * five-discovery world plus one hidden sixth unlockable experience.
 */
(function (window, document) {
  'use strict';

  var STORAGE_KEY = 'geeooh_unknown_discovered_v1';
  var DISCOVERY_ORDER = ['anomaly', 'archive', 'lab', 'frequency', 'beyond'];

  var DISCOVERY_META = {
    anomaly: {
      code: '01',
      glyph: '◇',
      name: 'The Anomaly',
      kicker: 'Signal 01 · The Anomaly',
      chatPrompt: 'What sparks GEEOOH’s curiosity when experimenting with unconventional ideas?'
    },
    archive: {
      code: '02',
      glyph: '▣',
      name: 'The Archive',
      kicker: 'Signal 02 · The Archive',
      chatPrompt: 'Tell me more about Ganiyu’s projects in the portfolio archive.'
    },
    lab: {
      code: '03',
      glyph: '△',
      name: 'The Lab',
      kicker: 'Signal 03 · The Lab',
      chatPrompt: 'How did building a calculator first inspire Ganiyu to become a developer?'
    },
    frequency: {
      code: '04',
      glyph: '∿',
      name: 'The Frequency',
      kicker: 'Signal 04 · The Frequency',
      chatPrompt: 'What role does music play in GEEOOH’s development workflow?'
    },
    beyond: {
      code: '05',
      glyph: '◎',
      name: 'The Beyond',
      kicker: 'Signal 05 · The Beyond',
      chatPrompt: 'What kind of products and problems does GEEOOH want to build next?'
    },
    unknown: {
      code: 'VI',
      glyph: '✦',
      name: 'The Unknown Within',
      kicker: 'Secret Chamber · The Unknown Within',
      chatPrompt: 'I unlocked The Unknown Within on your portfolio!'
    }
  };

  var NODE_ANGLES = {
    anomaly: -90,
    archive: -18,
    lab: 54,
    frequency: 126,
    beyond: 198,
    unknown: -144
  };

  var ANOMALY_MESSAGES = [
    'Tap or drag inside the field to disturb the geometry.',
    'Phase shifted — symmetry is rarely the whole picture.',
    'Core fractured into dual harmonics. Keep probing.',
    'Dimensions inverted. Curious minds press further.',
    'Not everything is meant to behave as expected.'
  ];

  var FREQUENCY_MOODS = {
    chill: { label: 'Night Lo-Fi · 72 BPM', freqs: [196, 246.94, 293.66], speed: 0.75, ringDur: '18s' },
    focus: { label: 'Deep Focus · 96 BPM', freqs: [220, 277.18, 329.63], speed: 1.2, ringDur: '11s' },
    flow: { label: 'Shipping Flow · 122 BPM', freqs: [261.63, 329.63, 392.0], speed: 1.85, ringDur: '5s' }
  };

  var BEYOND_LENSES = {
    problems: {
      label: 'Problems Worth Solving',
      body: 'Tools that turn messy everyday friction into calm, fast software — systems where reliability, speed, and thoughtful UX feel invisible because everything just works.'
    },
    products: {
      label: 'Products in Mind',
      body: 'Interactive real-time communication platforms, developer utilities, and consumer apps ambitious enough to grow into everyday essentials built from Nigeria for the world.'
    },
    defaults: {
      label: 'Challenging Defaults',
      body: 'Instead of copying generic templates, I enjoy questioning why an interface feels static and inventing interactions people actually remember.'
    }
  };

  function escapeHtml(str) {
    return String(str == null ? '' : str)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  /* Safe recursive-descent math parser (no eval / no Function constructor) */
  function safeEvalExpression(rawInput) {
    var src = String(rawInput || '')
      .replace(/×/g, '*')
      .replace(/÷/g, '/')
      .replace(/−/g, '-')
      .replace(/\s+/g, '');
    if (!src) return null;

    var pos = 0;

    function peek() {
      return src[pos];
    }

    function parseExpression() {
      var left = parseTerm();
      while (peek() === '+' || peek() === '-') {
        var op = src[pos++];
        var right = parseTerm();
        left = op === '+' ? left + right : left - right;
      }
      return left;
    }

    function parseTerm() {
      var left = parsePower();
      while (peek() === '*' || peek() === '/' || peek() === '%') {
        var op = src[pos++];
        var right = parsePower();
        if (op === '*') left *= right;
        else if (op === '/') {
          if (right === 0) throw new Error('Division by zero');
          left /= right;
        } else {
          if (right === 0) throw new Error('Modulo by zero');
          left %= right;
        }
      }
      return left;
    }

    function parsePower() {
      var base = parseUnary();
      if (peek() === '^') {
        pos++;
        var exp = parsePower();
        return Math.pow(base, exp);
      }
      return base;
    }

    function parseUnary() {
      if (peek() === '-') {
        pos++;
        return -parseUnary();
      }
      if (peek() === '+') {
        pos++;
        return parseUnary();
      }
      return parsePrimary();
    }

    function parsePrimary() {
      if (src.slice(pos, pos + 4) === 'sqrt') {
        pos += 4;
        if (peek() !== '(') throw new Error('Expected ( after sqrt');
        pos++;
        var inner = parseExpression();
        if (peek() !== ')') throw new Error('Missing )');
        pos++;
        if (inner < 0) throw new Error('Negative sqrt');
        return Math.sqrt(inner);
      }
      if (src.slice(pos, pos + 2).toLowerCase() === 'pi') {
        pos += 2;
        return Math.PI;
      }
      if (peek() === '(') {
        pos++;
        var val = parseExpression();
        if (peek() !== ')') throw new Error('Unmatched (');
        pos++;
        return val;
      }
      var match = src.slice(pos).match(/^(\d+(?:\.\d+)?)/);
      if (!match) throw new Error('Invalid syntax');
      pos += match[1].length;
      return parseFloat(match[1]);
    }

    var result = parseExpression();
    if (pos !== src.length || !isFinite(result)) {
      throw new Error('Invalid expression');
    }
    return Math.round(result * 1e10) / 1e10;
  }

  document.addEventListener('DOMContentLoaded', function () {
    var heroSection = document.getElementById('home');
    var stage = document.getElementById('idOrbitStage');
    var spaceBar = document.getElementById('idSpaceBar');
    var trackerPips = document.getElementById('idTrackerPips');
    var spaceCounter = document.getElementById('idSpaceCounter');
    var constellation = document.getElementById('idConstellation');
    var constellationSvg = document.getElementById('idConstellationSvg');
    var spaceCanvas = document.getElementById('idSpaceCanvas');
    var wrapper = document.getElementById('idWrapper');
    var photo = document.getElementById('idPhoto');
    var photoLabel = document.getElementById('idPhotoLabel');
    var ambient = document.getElementById('idAmbient');
    var ring = document.getElementById('idRing');
    var reveal = document.getElementById('idReveal');
    var closeBtn = document.getElementById('idOrbitClose');
    var hint = document.getElementById('idHint');
    var hintText = document.getElementById('idHintText');
    var panel = document.getElementById('idOrbitPanel');

    if (!stage || !wrapper || !photo || !panel) return;

    function ensureUnknownMarkup() {
      if (wrapper.hasAttribute('data-tilt')) {
        wrapper.removeAttribute('data-tilt');
      }

      if (!spaceCanvas && heroSection) {
        var heroBg = heroSection.querySelector('.hero-background');
        if (heroBg) {
          spaceCanvas = document.createElement('canvas');
          spaceCanvas.className = 'id-space-canvas';
          spaceCanvas.id = 'idSpaceCanvas';
          spaceCanvas.setAttribute('aria-hidden', 'true');
          heroBg.appendChild(spaceCanvas);
        }
      }

      if (!spaceBar) {
        spaceBar = document.createElement('div');
        spaceBar.className = 'id-space-bar';
        spaceBar.id = 'idSpaceBar';
        spaceBar.setAttribute('aria-hidden', 'true');
        spaceBar.innerHTML =
          '<div class="id-space-crumb">' +
            '<span class="id-space-brand">GEEOOH</span>' +
            '<span aria-hidden="true">·</span>' +
            '<span class="id-space-subtitle">THE UNKNOWN</span>' +
          '</div>' +
          '<div class="id-space-actions">' +
            '<div class="id-tracker" id="idTracker" aria-live="polite" title="Unique discoveries explored">' +
              '<div class="id-tracker-pips" id="idTrackerPips" aria-hidden="true"></div>' +
              '<span class="id-space-counter" id="idSpaceCounter">00 / 05 DISCOVERED</span>' +
            '</div>' +
            '<button type="button" class="id-space-exit" id="idOrbitClose" aria-label="Close The Unknown and return to hero">' +
              '<span class="material-symbols-outlined" aria-hidden="true">close</span>' +
              '<span>Close</span>' +
            '</button>' +
          '</div>';
        stage.insertBefore(spaceBar, stage.firstChild);
        trackerPips = document.getElementById('idTrackerPips');
        spaceCounter = document.getElementById('idSpaceCounter');
        closeBtn = document.getElementById('idOrbitClose');
      }

      if (!constellationSvg) {
        var svgNs = 'http://www.w3.org/2000/svg';
        constellationSvg = document.createElementNS(svgNs, 'svg');
        constellationSvg.setAttribute('class', 'id-constellation-svg');
        constellationSvg.setAttribute('id', 'idConstellationSvg');
        constellationSvg.setAttribute('viewBox', '-220 -220 440 440');
        constellationSvg.setAttribute('aria-hidden', 'true');
        wrapper.insertBefore(constellationSvg, photo);
      }

      var orbitNodesContainer = document.getElementById('idOrbitNodes') || (reveal && reveal.querySelector('.id-orbit-nodes'));
      if (!orbitNodesContainer && reveal) {
        orbitNodesContainer = document.createElement('div');
        orbitNodesContainer.className = 'id-orbit-nodes';
        orbitNodesContainer.id = 'idOrbitNodes';
        reveal.innerHTML = '';
        reveal.appendChild(orbitNodesContainer);
      }
      var hasAllExpectedNodes = DISCOVERY_ORDER.concat(['unknown']).every(function (k) {
        return !!wrapper.querySelector('.id-orbit-node[data-node="' + k + '"]');
      });
      if (orbitNodesContainer && !hasAllExpectedNodes) {
        orbitNodesContainer.setAttribute('role', 'tablist');
        orbitNodesContainer.setAttribute('aria-label', 'GEEOOH The Unknown Discoveries');
        orbitNodesContainer.innerHTML = DISCOVERY_ORDER.map(function (k) {
          var meta = DISCOVERY_META[k];
          return (
            '<button type="button" class="id-orbit-node" data-node="' + k + '" role="tab" aria-selected="false" style="--node-angle: ' + NODE_ANGLES[k] + 'deg;" aria-label="Discovery ' + meta.code + '">' +
              '<span class="id-node-glyph" aria-hidden="true">' + meta.glyph + '</span>' +
              '<span class="id-node-label" data-mystery="' + meta.code + ' · ?">' + meta.code + ' · ?</span>' +
            '</button>'
          );
        }).join('') +
        '<button type="button" class="id-orbit-node id-secret-node" data-node="unknown" role="tab" aria-selected="false" style="--node-angle: ' + NODE_ANGLES.unknown + 'deg;" aria-label="Secret Discovery: The Unknown Within" hidden>' +
          '<span class="id-node-glyph" aria-hidden="true">✦</span>' +
          '<span class="id-node-label">The Unknown Within</span>' +
        '</button>';
      }

      var overlayIcon = photo.querySelector('.id-photo-overlay .material-symbols-outlined');
      if (overlayIcon && overlayIcon.textContent.trim() === 'orbit') {
        overlayIcon.textContent = 'explore';
      }
      if (photoLabel && !photoLabel.textContent.trim()) {
        photoLabel.textContent = 'Enter The Unknown';
      }
    }

    ensureUnknownMarkup();

    var reducedMotion = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    var isOpen = false;
    var activeKey = null; // null = Gateway Hub (mystery symbols visible first)
    var discovered = new Set();
    var justUnlockedSecret = false;

    // Interactive state across the discoveries
    var anomalyState = { phase: 0, clicks: 0, inverted: false, pointerX: 0.5, pointerY: 0.5 };
    var archiveState = { projects: null, loading: false, selectedIndex: 0 };
    var labState = {
      tab: 'calc',
      expr: '2^8 + 44',
      calcOut: '300',
      calcHistory: [],
      cipherText: 'GEEOOH',
      bits: [0, 1, 0, 1],
      bitMoves: 0,
      bitSolvedOnce: false
    };
    var freqState = {
      mood: 'focus',
      playing: false,
      muted: false,
      volume: 0.3,
      ripples: []
    };
    var beyondState = { lens: 'problems' };
    var secretState = { locks: [false, false, false], ringAngles: [20, 145, 270] };

    // Web Audio & Canvas Animation refs (cleaned up strictly)
    var audioCtx = null;
    var masterGain = null;
    var activeOscs = [];
    var spaceRaf = null;
    var expRaf = null;
    var spaceParticles = [];

    // Restore lightweight local progress if available
    try {
      var saved = JSON.parse(localStorage.getItem(STORAGE_KEY) || '[]');
      if (Array.isArray(saved)) {
        saved.forEach(function (id) {
          if (DISCOVERY_ORDER.indexOf(id) !== -1) discovered.add(id);
        });
      }
    } catch (_) {}

    function persistDiscovery() {
      try {
        localStorage.setItem(STORAGE_KEY, JSON.stringify(Array.from(discovered)));
      } catch (_) {}
    }

    function getThemeColor(varName, fallback) {
      var v = getComputedStyle(document.body).getPropertyValue(varName).trim() ||
              getComputedStyle(document.documentElement).getPropertyValue(varName).trim();
      return v || fallback;
    }

    // Build responsive mobile discovery dock dynamically
    var mobileTabs = document.createElement('div');
    mobileTabs.className = 'id-mobile-tabs';
    mobileTabs.setAttribute('role', 'tablist');
    mobileTabs.setAttribute('aria-label', 'GEEOOH Discovery Objects');
    if (constellation && hint) {
      constellation.insertBefore(mobileTabs, hint);
    }

    function syncMobileTabs() {
      var order = DISCOVERY_ORDER.slice();
      if (discovered.size === DISCOVERY_ORDER.length) order.push('unknown');

      mobileTabs.innerHTML = order.map(function (key) {
        var meta = DISCOVERY_META[key];
        var found = key === 'unknown' || discovered.has(key);
        var active = isOpen && activeKey === key;
        var labelText = key === 'unknown'
          ? '✦ Unknown Within'
          : (found ? (meta.code + ' ' + meta.name.replace(/^The\s+/, '')) : (meta.code + ' · ?'));
        return (
          '<button type="button" class="id-mobile-tab' +
            (active ? ' is-active' : '') +
            (key === 'unknown' ? ' id-secret-node' : '') +
          '" data-node="' + key + '" role="tab" aria-selected="' + active + '" aria-label="' + escapeHtml(found ? meta.name : ('Discovery ' + meta.code)) + '">' +
            '<span aria-hidden="true">' + meta.glyph + '</span>' +
            '<span>' + escapeHtml(labelText) + '</span>' +
          '</button>'
        );
      }).join('');

      mobileTabs.querySelectorAll('.id-mobile-tab').forEach(function (btn) {
        btn.addEventListener('click', function (e) {
          e.stopPropagation();
          selectDiscovery(this.getAttribute('data-node'));
        });
      });
    }

    function renderConstellationSvg() {
      if (!constellationSvg) return;
      var radius = 174;
      var lines = [];
      var coords = {};

      DISCOVERY_ORDER.forEach(function (key) {
        var rad = (NODE_ANGLES[key] * Math.PI) / 180;
        coords[key] = {
          x: Math.round(Math.cos(rad) * radius),
          y: Math.round(Math.sin(rad) * radius)
        };
        var found = discovered.has(key);
        lines.push(
          '<line class="id-constellation-line' + (found ? ' is-found' : '') + '" x1="0" y1="0" x2="' + coords[key].x + '" y2="' + coords[key].y + '" />'
        );
      });

      // Constellation energy web connecting all 5 once unlocked
      if (discovered.size === DISCOVERY_ORDER.length) {
        for (var i = 0; i < DISCOVERY_ORDER.length; i++) {
          var a = coords[DISCOVERY_ORDER[i]];
          var b = coords[DISCOVERY_ORDER[(i + 2) % DISCOVERY_ORDER.length]];
          lines.push(
            '<line class="id-constellation-line is-web" x1="' + a.x + '" y1="' + a.y + '" x2="' + b.x + '" y2="' + b.y + '" />'
          );
        }
        var uRad = (NODE_ANGLES.unknown * Math.PI) / 180;
        lines.push(
          '<line class="id-constellation-line is-found" x1="0" y1="0" x2="' + Math.round(Math.cos(uRad) * radius) + '" y2="' + Math.round(Math.sin(uRad) * radius) + '" />'
        );
      }

      constellationSvg.innerHTML = lines.join('');
    }

    function syncProgressAndNodes() {
      var count = discovered.size;
      var allFive = count === DISCOVERY_ORDER.length;

      if (spaceCounter) {
        spaceCounter.textContent = (count < 10 ? '0' + count : count) + ' / 05 DISCOVERED';
      }

      if (trackerPips) {
        var pipsHtml = DISCOVERY_ORDER.map(function (key) {
          return '<span class="id-tracker-pip' + (discovered.has(key) ? ' is-found' : '') + '"></span>';
        }).join('');
        pipsHtml += '<span class="id-tracker-pip is-secret' + (allFive ? ' is-unlocked' : '') + '"></span>';
        trackerPips.innerHTML = pipsHtml;
      }

      wrapper.querySelectorAll('.id-orbit-node').forEach(function (btn) {
        var key = btn.getAttribute('data-node');
        if (key === 'unknown') {
          btn.hidden = !allFive;
          btn.classList.toggle('is-active', isOpen && activeKey === 'unknown');
          btn.setAttribute('aria-selected', String(isOpen && activeKey === 'unknown'));
          return;
        }
        var meta = DISCOVERY_META[key];
        if (!meta) return;
        var found = discovered.has(key);
        var active = isOpen && activeKey === key;
        var labelEl = btn.querySelector('.id-node-label');
        if (labelEl) {
          labelEl.textContent = found ? (meta.code + ' ' + meta.name.replace(/^The\s+/, '')) : (meta.code + ' · ?');
        }
        btn.setAttribute('aria-label', found ? meta.name : ('Discovery ' + meta.code));
        btn.classList.toggle('is-visited', found);
        btn.classList.toggle('is-active', active);
        btn.setAttribute('aria-selected', String(active));
      });

      syncMobileTabs();
      renderConstellationSvg();
    }

    /* ---------- BACKGROUND SPACE PARTICLES ---------- */
    function stopSpaceCanvas() {
      if (spaceRaf) {
        cancelAnimationFrame(spaceRaf);
        spaceRaf = null;
      }
    }

    function startSpaceCanvas() {
      stopSpaceCanvas();
      if (!spaceCanvas || !isOpen) return;
      var ctx = spaceCanvas.getContext('2d');
      if (!ctx) return;

      function resize() {
        var rect = spaceCanvas.parentElement.getBoundingClientRect();
        spaceCanvas.width = Math.max(300, Math.floor(rect.width));
        spaceCanvas.height = Math.max(300, Math.floor(rect.height));
      }
      resize();

      if (!spaceParticles.length) {
        for (var i = 0; i < 42; i++) {
          spaceParticles.push({
            x: Math.random(),
            y: Math.random(),
            r: 0.9 + Math.random() * 1.8,
            vx: (Math.random() - 0.5) * 0.00028,
            vy: (Math.random() - 0.5) * 0.00028,
            alpha: 0.25 + Math.random() * 0.55
          });
        }
      }

      var accent = getThemeColor('--accent-primary', '#FF6B00');
      var w = spaceCanvas.width;
      var h = spaceCanvas.height;

      if (reducedMotion) {
        ctx.clearRect(0, 0, w, h);
        spaceParticles.forEach(function (p) {
          ctx.beginPath();
          ctx.arc(p.x * w, p.y * h, p.r, 0, Math.PI * 2);
          ctx.fillStyle = accent;
          ctx.globalAlpha = p.alpha * 0.45;
          ctx.fill();
        });
        return;
      }

      function tick() {
        if (!isOpen || document.hidden) {
          spaceRaf = null;
          return;
        }
        w = spaceCanvas.width;
        h = spaceCanvas.height;
        ctx.clearRect(0, 0, w, h);
        spaceParticles.forEach(function (p) {
          p.x = (p.x + p.vx + 1) % 1;
          p.y = (p.y + p.vy + 1) % 1;
          ctx.beginPath();
          ctx.arc(p.x * w, p.y * h, p.r, 0, Math.PI * 2);
          ctx.fillStyle = accent;
          ctx.globalAlpha = p.alpha * 0.45;
          ctx.fill();
        });
        spaceRaf = requestAnimationFrame(tick);
      }
      spaceRaf = requestAnimationFrame(tick);
    }

    function stopExperienceCanvas() {
      if (expRaf) {
        cancelAnimationFrame(expRaf);
        expRaf = null;
      }
    }

    /* ---------- WEB AUDIO ENGINE (USER-CONTROLLED ONLY) ---------- */
    function stopFrequencyAudio(updateBtn) {
      activeOscs.forEach(function (node) {
        try { node.stop(); } catch (_) {}
        try { node.disconnect(); } catch (_) {}
      });
      activeOscs = [];
      freqState.playing = false;
      if (updateBtn && isOpen && activeKey === 'frequency') {
        renderPanel();
      }
    }

    function startFrequencyAudio() {
      var AudioCtx = window.AudioContext || window.webkitAudioContext;
      if (!AudioCtx) return;
      if (!audioCtx) {
        audioCtx = new AudioCtx();
      }
      if (audioCtx.state === 'suspended') {
        audioCtx.resume().catch(function () {});
      }
      stopFrequencyAudio(false);

      masterGain = audioCtx.createGain();
      var filter = audioCtx.createBiquadFilter();
      filter.type = 'lowpass';
      filter.frequency.value = 680;

      var targetVol = freqState.muted ? 0 : freqState.volume * 0.16;
      masterGain.gain.setValueAtTime(0.0001, audioCtx.currentTime);
      masterGain.gain.exponentialRampToValueAtTime(Math.max(0.0001, targetVol), audioCtx.currentTime + 0.35);

      filter.connect(masterGain);
      masterGain.connect(audioCtx.destination);

      var mood = FREQUENCY_MOODS[freqState.mood] || FREQUENCY_MOODS.focus;
      mood.freqs.forEach(function (hz, idx) {
        var osc = audioCtx.createOscillator();
        var oscGain = audioCtx.createGain();
        osc.type = idx === 0 ? 'sine' : 'triangle';
        osc.frequency.value = hz;
        oscGain.gain.value = idx === 0 ? 0.5 : 0.25;
        osc.connect(oscGain);
        oscGain.connect(filter);
        osc.start();
        activeOscs.push(osc);
      });

      freqState.playing = true;
    }

    function syncAudioGain() {
      if (!audioCtx || !masterGain) return;
      var target = (freqState.muted || !freqState.playing) ? 0.0001 : Math.max(0.0001, freqState.volume * 0.16);
      masterGain.gain.setTargetAtTime(target, audioCtx.currentTime, 0.08);
    }

    /* ---------- DISCOVERY PANEL RENDERERS ---------- */
    function renderGatewayHub() {
      var tilesHtml = DISCOVERY_ORDER.map(function (key) {
        var meta = DISCOVERY_META[key];
        var found = discovered.has(key);
        return (
          '<button type="button" class="id-hub-tile' + (found ? ' is-found' : '') + '" data-jump="' + key + '">' +
            '<span class="id-hub-glyph" aria-hidden="true">' + meta.glyph + '</span>' +
            '<span class="id-hub-meta">' +
              '<span class="id-hub-code">' + meta.code + (found ? ' · Found' : ' · Unexplored') + '</span>' +
              '<span class="id-hub-name">' + escapeHtml(found ? meta.name : 'Unknown Signal') + '</span>' +
            '</span>' +
          '</button>'
        );
      }).join('');

      if (discovered.size === DISCOVERY_ORDER.length) {
        tilesHtml +=
          '<button type="button" class="id-hub-tile is-found" data-jump="unknown">' +
            '<span class="id-hub-glyph" aria-hidden="true">✦</span>' +
            '<span class="id-hub-meta">' +
              '<span class="id-hub-code">VI · Unlocked</span>' +
              '<span class="id-hub-name">The Unknown Within</span>' +
            '</span>' +
          '</button>';
      }

      panel.innerHTML =
        '<div class="id-panel-top">' +
          '<span class="id-panel-kicker">Gateway · Five Unknown Signals</span>' +
          (discovered.size > 0 ? '<button type="button" class="id-panel-back-hub" id="idResetProgressBtn">Reset Progress</button>' : '') +
        '</div>' +
        '<h3 class="id-panel-title">Curiosity unlocks what hides inside.</h3>' +
        '<p class="id-panel-lead">Five distinct experiences orbit this portrait. Select any mysterious symbol to uncover it — visit all five unique discoveries to awaken the hidden sixth.</p>' +
        '<div class="id-hub-grid">' + tilesHtml + '</div>' +
        '<div class="id-panel-footer">' +
          '<span style="font-size:0.78rem;color:var(--text-tertiary);">Use ← / → arrows or click any orbital object</span>' +
          '<button type="button" class="id-panel-chat-btn" id="idAskAiBtn">Ask GEEOOH Chat</button>' +
        '</div>';

      panel.querySelectorAll('[data-jump]').forEach(function (btn) {
        btn.addEventListener('click', function (e) {
          e.stopPropagation();
          selectDiscovery(this.getAttribute('data-jump'));
        });
      });

      var resetBtn = document.getElementById('idResetProgressBtn');
      if (resetBtn) {
        resetBtn.addEventListener('click', function (e) {
          e.stopPropagation();
          discovered.clear();
          justUnlockedSecret = false;
          persistDiscovery();
          syncProgressAndNodes();
          renderPanel();
        });
      }
    }

    function renderAnomalyView() {
      var msgIdx = Math.min(ANOMALY_MESSAGES.length - 1, anomalyState.clicks);
      return (
        '<div class="id-anomaly-stage">' +
          '<canvas class="id-anomaly-canvas" id="idAnomalyCanvas" aria-label="Interactive Anomaly geometry field. Click or move across it to fracture and morph the shape."></canvas>' +
          '<div class="id-anomaly-bar">' +
            '<span id="idAnomalyStatus">' + escapeHtml(ANOMALY_MESSAGES[msgIdx]) + '</span>' +
            '<div class="id-anomaly-controls">' +
              '<button type="button" class="id-mini-btn" id="idAnomalyInvert">' + (anomalyState.inverted ? 'Restore Polarity' : 'Invert') + '</button>' +
              '<button type="button" class="id-mini-btn" id="idAnomalyReset">Stabilize</button>' +
            '</div>' +
          '</div>' +
        '</div>'
      );
    }

    function mountAnomalyCanvas() {
      var canvas = document.getElementById('idAnomalyCanvas');
      if (!canvas) return;
      var ctx = canvas.getContext('2d');
      if (!ctx) return;

      var rect = canvas.getBoundingClientRect();
      canvas.width = Math.max(280, Math.floor(rect.width || 460));
      canvas.height = 210;

      var accent = getThemeColor('--accent-primary', '#FF6B00');
      var accentSec = getThemeColor('--accent-secondary', '#FF8C42');
      var textColor = getThemeColor('--text-primary', '#F9FAFB');
      var start = performance.now();

      function draw(now) {
        if (!isOpen || activeKey !== 'anomaly') {
          expRaf = null;
          return;
        }
        var t = (now - start) * 0.001;
        var w = canvas.width;
        var h = canvas.height;
        ctx.clearRect(0, 0, w, h);

        var cx = w * 0.5 + (anomalyState.pointerX - 0.5) * 34;
        var cy = h * 0.5 + (anomalyState.pointerY - 0.5) * 24;
        var phase = anomalyState.phase % 4;
        var sides = phase === 0 ? 6 : phase === 1 ? 4 : phase === 2 ? 8 : 12;
        var baseR = 54 + Math.sin(t * 2.1) * 5;
        var copies = phase === 1 ? 2 : phase === 3 ? 3 : 1;

        for (var c = 0; c < copies; c++) {
          var offsetX = copies === 1 ? 0 : (c - (copies - 1) / 2) * (phase === 1 ? 58 : 38);
          ctx.save();
          ctx.translate(cx + offsetX, cy);
          ctx.rotate(t * (anomalyState.inverted ? -0.9 : 0.7) + c * 0.7);
          ctx.beginPath();
          for (var i = 0; i <= sides; i++) {
            var a = (i / sides) * Math.PI * 2;
            var wobble = phase >= 2 ? Math.sin(a * 3 + t * 3) * 8 : 0;
            var r = baseR / (copies > 1 ? 1.25 : 1) + wobble;
            var px = Math.cos(a) * r;
            var py = Math.sin(a) * r;
            if (i === 0) ctx.moveTo(px, py);
            else ctx.lineTo(px, py);
          }
          ctx.closePath();
          ctx.strokeStyle = anomalyState.inverted ? textColor : (c % 2 === 0 ? accent : accentSec);
          ctx.lineWidth = 2;
          ctx.fillStyle = accent;
          ctx.globalAlpha = 0.14;
          ctx.fill();
          ctx.globalAlpha = 0.92;
          ctx.stroke();

          // Inner core node
          ctx.beginPath();
          ctx.arc(0, 0, phase === 3 ? 9 : 5, 0, Math.PI * 2);
          ctx.fillStyle = textColor;
          ctx.globalAlpha = 0.85;
          ctx.fill();
          ctx.restore();
        }

        if (!reducedMotion && !document.hidden) {
          expRaf = requestAnimationFrame(draw);
        }
      }

      if (reducedMotion) {
        draw(start);
      } else {
        expRaf = requestAnimationFrame(draw);
      }

      canvas.addEventListener('pointermove', function (e) {
        var r = canvas.getBoundingClientRect();
        anomalyState.pointerX = Math.max(0, Math.min(1, (e.clientX - r.left) / r.width));
        anomalyState.pointerY = Math.max(0, Math.min(1, (e.clientY - r.top) / r.height));
      });

      canvas.addEventListener('click', function (e) {
        e.stopPropagation();
        anomalyState.phase = (anomalyState.phase + 1) % 4;
        anomalyState.clicks += 1;
        var st = document.getElementById('idAnomalyStatus');
        if (st) {
          st.textContent = ANOMALY_MESSAGES[Math.min(ANOMALY_MESSAGES.length - 1, anomalyState.clicks)];
        }
        if (reducedMotion) draw(performance.now());
      });

      var invBtn = document.getElementById('idAnomalyInvert');
      if (invBtn) {
        invBtn.addEventListener('click', function (e) {
          e.stopPropagation();
          anomalyState.inverted = !anomalyState.inverted;
          this.textContent = anomalyState.inverted ? 'Restore Polarity' : 'Invert';
          if (reducedMotion) draw(performance.now());
        });
      }

      var rstBtn = document.getElementById('idAnomalyReset');
      if (rstBtn) {
        rstBtn.addEventListener('click', function (e) {
          e.stopPropagation();
          anomalyState = { phase: 0, clicks: 0, inverted: false, pointerX: 0.5, pointerY: 0.5 };
          renderPanel();
        });
      }
    }

    function resolveProjectThumb(project) {
      var hero = (project.images || []).find(function (img) { return img.isHero; }) || (project.images || [])[0];
      if (!hero || !hero.url) return '';
      if (hero.url.startsWith('http') || hero.url.startsWith('data:')) return hero.url;
      if (hero.url.startsWith('/')) return window.location.origin + hero.url;
      return hero.url;
    }

    function loadArchiveProjectsIfNeeded() {
      if (archiveState.projects !== null || archiveState.loading) return;
      if (window.portfolioApp && Array.isArray(window.portfolioApp.projects) && window.portfolioApp.projects.length > 0) {
        archiveState.projects = window.portfolioApp.projects;
        return;
      }
      archiveState.loading = true;
      var fetcher = (window.api && typeof window.api.getPublicProjects === 'function')
        ? window.api.getPublicProjects()
        : fetch('/api/v1/public/projects').then(function (r) { return r.json(); });
      fetcher.then(function (data) {
        archiveState.projects = (data && data.success && Array.isArray(data.projects)) ? data.projects : [];
      }).catch(function () {
        archiveState.projects = [];
      }).finally(function () {
        archiveState.loading = false;
        if (isOpen && activeKey === 'archive') renderPanel();
      });
    }

    function renderArchiveView() {
      if (archiveState.projects === null && !archiveState.loading) {
        loadArchiveProjectsIfNeeded();
      }
      if (archiveState.loading || archiveState.projects === null) {
        return '<div class="id-lab-box" style="text-align:center;color:var(--text-secondary);font-size:0.86rem;">Decrypting portfolio archive...</div>';
      }
      if (!archiveState.projects.length) {
        return (
          '<div class="id-lab-box" style="text-align:center;">' +
            '<p style="margin:0 0 10px;font-size:0.86rem;color:var(--text-secondary);">No published project transmissions found in the archive right now.</p>' +
            '<button type="button" class="id-mini-btn" id="idArchiveRetry">Retry Archive Scan</button>' +
          '</div>'
        );
      }

      var list = archiveState.projects;
      var selIdx = Math.max(0, Math.min(list.length - 1, archiveState.selectedIndex));
      var sel = list[selIdx];
      var thumb = resolveProjectThumb(sel);
      var techText = Array.isArray(sel.technologies) && sel.technologies.length
        ? sel.technologies.slice(0, 6).join(' · ')
        : '';

      var rows = list.map(function (p, i) {
        var code = 'ARC-' + (i + 1 < 10 ? '0' + (i + 1) : i + 1);
        return (
          '<button type="button" class="id-archive-item' + (i === selIdx ? ' is-selected' : '') + '" data-arc-idx="' + i + '">' +
            '<span class="id-archive-code">' + code + '</span>' +
            '<span class="id-archive-title">' + escapeHtml(p.title || 'Untitled Project') + '</span>' +
            '<span class="id-archive-cat">' + escapeHtml(p.category || '') + '</span>' +
          '</button>'
        );
      }).join('');

      var linksHtml = '';
      if (sel.slug || sel._id) {
        linksHtml += '<a class="id-archive-link" href="./project-detail.html?slug=' + encodeURIComponent(sel.slug || sel._id) + '">Inspect Case Study ↗</a>';
      }
      if (sel.links && sel.links.live && sel.links.live !== '#') {
        linksHtml += '<a class="id-archive-link" href="' + escapeHtml(sel.links.live) + '" target="_blank" rel="noopener">Live ↗</a>';
      }
      if (sel.links && sel.links.github) {
        linksHtml += '<a class="id-archive-link" href="' + escapeHtml(sel.links.github) + '" target="_blank" rel="noopener">Source ↗</a>';
      }

      var thumbHtml = thumb
        ? '<img src="' + escapeHtml(thumb) + '" alt="' + escapeHtml(sel.title || 'Project preview') + '" onerror="this.style.display=\'none\'" />'
        : '<span style="font-size:1.4rem;color:var(--accent-primary);">▣</span>';

      return (
        '<div class="id-archive-detail">' +
          '<div class="id-archive-thumb">' + thumbHtml + '</div>' +
          '<div style="min-width:0;">' +
            '<div style="font-size:0.72rem;font-weight:600;color:var(--accent-primary);margin-bottom:3px;">' + escapeHtml(sel.category || 'Project Record') + '</div>' +
            '<h4 style="margin:0 0 6px;font-size:0.96rem;color:var(--text-primary);">' + escapeHtml(sel.title || '') + '</h4>' +
            '<p style="margin:0 0 6px;font-size:0.81rem;line-height:1.48;color:var(--text-secondary);">' + escapeHtml(sel.description || '') + '</p>' +
            (techText ? '<div style="font-size:0.74rem;color:var(--text-tertiary);">' + escapeHtml(techText) + '</div>' : '') +
            '<div class="id-archive-links">' + linksHtml + '</div>' +
          '</div>' +
        '</div>' +
        '<div class="id-archive-list" role="listbox" aria-label="Archive records">' + rows + '</div>'
      );
    }

    function renderLabView() {
      var tabsHtml =
        '<div class="id-lab-tabs" role="tablist" aria-label="The Lab Experiments">' +
          '<button type="button" class="id-lab-tab' + (labState.tab === 'calc' ? ' is-active' : '') + '" data-lab-tab="calc">Calculator</button>' +
          '<button type="button" class="id-lab-tab' + (labState.tab === 'cipher' ? ' is-active' : '') + '" data-lab-tab="cipher">Signal Cipher</button>' +
          '<button type="button" class="id-lab-tab' + (labState.tab === 'puzzle' ? ' is-active' : '') + '" data-lab-tab="puzzle">Bit-Lock Puzzle</button>' +
        '</div>';

      if (labState.tab === 'calc') {
        var intVal = Number.isInteger(Number(labState.calcOut)) ? Number(labState.calcOut) : null;
        var baseText = intVal !== null && Math.abs(intVal) < 1e9
          ? ('HEX ' + intVal.toString(16).toUpperCase() + '  |  BIN ' + (intVal >>> 0).toString(2))
          : 'Supports +, -, *, /, ^, %, sqrt(), pi';

        var keys = ['7', '8', '9', '/', 'C', '4', '5', '6', '*', 'sqrt(', '1', '2', '3', '-', '(', '0', '.', '^', '+', ')'];
        return (
          tabsHtml +
          '<div class="id-lab-box">' +
            '<div class="id-calc-display">' +
              '<input type="text" class="id-calc-input" id="idCalcInput" value="' + escapeHtml(labState.expr) + '" aria-label="Calculator expression" />' +
              '<div class="id-calc-result" id="idCalcOut">= ' + escapeHtml(labState.calcOut) + '</div>' +
              '<div class="id-calc-bases" id="idCalcBases">' + escapeHtml(baseText) + '</div>' +
            '</div>' +
            '<div class="id-calc-keys">' +
              keys.map(function (k) {
                return '<button type="button" class="id-calc-key" data-ckey="' + escapeHtml(k) + '">' + escapeHtml(k) + '</button>';
              }).join('') +
              '<button type="button" class="id-calc-key" data-ckey="DEL">DEL</button>' +
              '<button type="button" class="id-calc-key is-eq" style="grid-column:span 4;" data-ckey="=">Compute (=)</button>' +
            '</div>' +
          '</div>'
        );
      }

      if (labState.tab === 'cipher') {
        var txt = labState.cipherText || '';
        var bytes = Array.from(txt).map(function (ch) { return ch.charCodeAt(0); });
        var binStr = bytes.slice(0, 14).map(function (b) { return b.toString(2).padStart(8, '0'); }).join(' ');
        var hexStr = bytes.map(function (b) { return b.toString(16).toUpperCase().padStart(2, '0'); }).join(' ');
        var revStr = Array.from(txt).reverse().join('');
        return (
          tabsHtml +
          '<div class="id-lab-box">' +
            '<input type="text" class="id-cipher-input" id="idCipherInput" value="' + escapeHtml(txt) + '" placeholder="Type anything to encode..." maxlength="64" aria-label="Text to encode" />' +
            '<div class="id-cipher-out">' +
              '<div><strong>HEX:</strong> <span id="idCipherHex">' + escapeHtml(hexStr || '—') + '</span></div>' +
              '<div><strong>BIN:</strong> <span id="idCipherBin">' + escapeHtml(binStr || '—') + (bytes.length > 14 ? ' …' : '') + '</span></div>' +
              '<div><strong>REV:</strong> <span id="idCipherRev">' + escapeHtml(revStr || '—') + '</span></div>' +
            '</div>' +
          '</div>'
        );
      }

      var solved = labState.bits.every(function (b) { return b === 1; });
      if (solved) labState.bitSolvedOnce = true;
      return (
        tabsHtml +
        '<div class="id-lab-box">' +
          '<div style="display:flex;justify-content:space-between;align-items:center;gap:8px;font-size:0.8rem;color:var(--text-secondary);">' +
            '<span>Align all 4 nodes to <strong>1</strong>. Toggling a node flips its neighbor.</span>' +
            '<span style="font-variant-numeric:tabular-nums;">Moves: ' + labState.bitMoves + '</span>' +
          '</div>' +
          '<div class="id-bitlock-row">' +
            labState.bits.map(function (b, idx) {
              return '<button type="button" class="id-bit-btn' + (b ? ' is-on' : '') + '" data-bit="' + idx + '" aria-label="Bit node ' + (idx + 1) + ' value ' + b + '">' + b + '</button>';
            }).join('') +
          '</div>' +
          '<div style="display:flex;justify-content:space-between;align-items:center;gap:8px;">' +
            '<span style="font-size:0.8rem;font-weight:600;color:' + (solved ? 'var(--accent-primary)' : 'var(--text-tertiary)') + ';">' +
              (solved ? 'Sequence aligned — Lock cleared.' : 'Signal unaligned') +
            '</span>' +
            '<button type="button" class="id-mini-btn" id="idBitReset">Reset Puzzle</button>' +
          '</div>' +
        '</div>'
      );
    }

    function renderFrequencyView() {
      var mood = FREQUENCY_MOODS[freqState.mood] || FREQUENCY_MOODS.focus;
      return (
        '<div class="id-freq-stage">' +
          '<canvas class="id-freq-canvas" id="idFreqCanvas" aria-label="Interactive harmonic sound-wave visualizer. Click or tap to emit wave pulses."></canvas>' +
          '<div class="id-freq-controls">' +
            '<div class="id-freq-transport">' +
              '<button type="button" class="id-mini-btn is-primary" id="idFreqPlayBtn">' + (freqState.playing ? 'Pause' : 'Play Signal') + '</button>' +
              '<button type="button" class="id-mini-btn' + (freqState.muted ? ' is-active' : '') + '" id="idFreqMuteBtn">' + (freqState.muted ? 'Unmute' : 'Mute') + '</button>' +
              '<button type="button" class="id-mini-btn" id="idFreqStopBtn">Stop</button>' +
              '<input type="range" class="id-freq-vol" id="idFreqVol" min="0" max="1" step="0.05" value="' + freqState.volume + '" aria-label="Audio volume" />' +
            '</div>' +
            '<div class="id-tempo-group" role="group" aria-label="Studio Frequency Mood">' +
              '<button type="button" class="id-tempo-pill' + (freqState.mood === 'chill' ? ' is-active' : '') + '" data-mood="chill">Lo-Fi</button>' +
              '<button type="button" class="id-tempo-pill' + (freqState.mood === 'focus' ? ' is-active' : '') + '" data-mood="focus">Focus</button>' +
              '<button type="button" class="id-tempo-pill' + (freqState.mood === 'flow' ? ' is-active' : '') + '" data-mood="flow">Flow</button>' +
            '</div>' +
          '</div>' +
        '</div>' +
        '<p style="margin:0 0 12px;font-size:0.82rem;color:var(--text-tertiary);">' +
          'Active profile: <strong style="color:var(--text-primary);">' + escapeHtml(mood.label) + '</strong> · Audio stays muted until you press Play.' +
        '</p>'
      );
    }

    function mountFrequencyCanvas() {
      var canvas = document.getElementById('idFreqCanvas');
      if (!canvas) return;
      var ctx = canvas.getContext('2d');
      if (!ctx) return;

      var rect = canvas.getBoundingClientRect();
      canvas.width = Math.max(280, Math.floor(rect.width || 460));
      canvas.height = 150;

      var accent = getThemeColor('--accent-primary', '#FF6B00');
      var accentSec = getThemeColor('--accent-secondary', '#FF8C42');
      var start = performance.now();

      function draw(now) {
        if (!isOpen || activeKey !== 'frequency') {
          expRaf = null;
          return;
        }
        var mood = FREQUENCY_MOODS[freqState.mood] || FREQUENCY_MOODS.focus;
        var t = (now - start) * 0.002 * mood.speed;
        var w = canvas.width;
        var h = canvas.height;
        ctx.clearRect(0, 0, w, h);

        var ampBoost = freqState.playing && !freqState.muted ? 1.45 : 0.85;
        for (var layer = 0; layer < 3; layer++) {
          ctx.beginPath();
          for (var x = 0; x <= w; x += 6) {
            var norm = x / w;
            var env = Math.sin(norm * Math.PI);
            var y = h * 0.5 +
              Math.sin(norm * (7 + layer * 2) + t * (1 + layer * 0.3)) * (18 * ampBoost) * env +
              Math.cos(norm * 14 - t * 1.4) * (6 * ampBoost) * env;
            if (x === 0) ctx.moveTo(x, y);
            else ctx.lineTo(x, y);
          }
          ctx.strokeStyle = layer === 0 ? accent : accentSec;
          ctx.lineWidth = layer === 0 ? 2.4 : 1.4;
          ctx.globalAlpha = layer === 0 ? 0.92 : 0.42;
          ctx.stroke();
        }

        // Interactive click ripples
        freqState.ripples = freqState.ripples.filter(function (rp) {
          rp.r += 2.2;
          rp.alpha *= 0.95;
          if (rp.alpha < 0.04) return false;
          ctx.beginPath();
          ctx.arc(rp.x, rp.y, rp.r, 0, Math.PI * 2);
          ctx.strokeStyle = accent;
          ctx.globalAlpha = rp.alpha;
          ctx.lineWidth = 1.5;
          ctx.stroke();
          return true;
        });

        if (!reducedMotion && !document.hidden) {
          expRaf = requestAnimationFrame(draw);
        }
      }

      if (reducedMotion) draw(start);
      else expRaf = requestAnimationFrame(draw);

      canvas.addEventListener('click', function (e) {
        e.stopPropagation();
        var r = canvas.getBoundingClientRect();
        freqState.ripples.push({
          x: ((e.clientX - r.left) / r.width) * canvas.width,
          y: ((e.clientY - r.top) / r.height) * canvas.height,
          r: 6,
          alpha: 0.9
        });
        if (reducedMotion) draw(performance.now());
      });

      var playBtn = document.getElementById('idFreqPlayBtn');
      if (playBtn) {
        playBtn.addEventListener('click', function (e) {
          e.stopPropagation();
          if (freqState.playing) {
            stopFrequencyAudio(true);
          } else {
            startFrequencyAudio();
            renderPanel();
          }
        });
      }

      var muteBtn = document.getElementById('idFreqMuteBtn');
      if (muteBtn) {
        muteBtn.addEventListener('click', function (e) {
          e.stopPropagation();
          freqState.muted = !freqState.muted;
          syncAudioGain();
          renderPanel();
        });
      }

      var stopBtn = document.getElementById('idFreqStopBtn');
      if (stopBtn) {
        stopBtn.addEventListener('click', function (e) {
          e.stopPropagation();
          stopFrequencyAudio(true);
        });
      }

      var volInput = document.getElementById('idFreqVol');
      if (volInput) {
        volInput.addEventListener('input', function () {
          freqState.volume = parseFloat(this.value);
          if (freqState.muted && freqState.volume > 0) freqState.muted = false;
          syncAudioGain();
        });
      }

      panel.querySelectorAll('[data-mood]').forEach(function (btn) {
        btn.addEventListener('click', function (e) {
          e.stopPropagation();
          freqState.mood = this.getAttribute('data-mood') || 'focus';
          if (ring) {
            ring.style.setProperty('--orbit-spin-duration', (FREQUENCY_MOODS[freqState.mood] || FREQUENCY_MOODS.focus).ringDur);
          }
          if (freqState.playing) startFrequencyAudio();
          renderPanel();
        });
      });
    }

    function renderBeyondView() {
      var lens = BEYOND_LENSES[beyondState.lens] || BEYOND_LENSES.problems;
      return (
        '<blockquote class="id-beyond-quote">“The things I haven’t built yet may be the most interesting.”</blockquote>' +
        '<div class="id-beyond-axes" role="tablist" aria-label="Future direction lenses">' +
          Object.keys(BEYOND_LENSES).map(function (k) {
            return '<button type="button" class="id-mini-btn' + (beyondState.lens === k ? ' is-active' : '') + '" data-beyond-lens="' + k + '">' + escapeHtml(BEYOND_LENSES[k].label) + '</button>';
          }).join('') +
        '</div>' +
        '<div class="id-beyond-card">' + escapeHtml(lens.body) + '</div>'
      );
    }

    function renderUnknownWithinView() {
      var allLocked = secretState.locks.every(Boolean);
      var summaryParts = [];
      if (anomalyState.clicks > 0) summaryParts.push(anomalyState.clicks + ' Anomaly fracture' + (anomalyState.clicks > 1 ? 's' : ''));
      if (labState.bitSolvedOnce) summaryParts.push('Lab bit-lock cleared');
      if (freqState.playing) summaryParts.push('Frequency active');
      var journeyNote = summaryParts.length
        ? ('Telemetry recorded: ' + summaryParts.join(' · ') + '.')
        : 'All five discoveries completed across the ring.';

      return (
        '<div class="id-secret-box">' +
          '<div style="font-size:0.78rem;color:var(--accent-primary);font-weight:600;margin-bottom:6px;">' + escapeHtml(journeyNote) + '</div>' +
          '<p style="margin:0 0 10px;font-size:0.86rem;line-height:1.5;color:var(--text-secondary);">Lock all three phase rings to decrypt GEEOOH’s hidden core note:</p>' +
          '<div class="id-ring-locks">' +
            secretState.locks.map(function (locked, idx) {
              return (
                '<button type="button" class="id-lock-btn' + (locked ? ' is-locked' : '') + '" data-ring-lock="' + idx + '">' +
                  '<span style="font-size:1.05rem;">' + (locked ? '✦' : '◎') + '</span>' +
                  '<span>Phase ' + (idx + 1) + (locked ? ' Locked' : ' · Lock') + '</span>' +
                '</button>'
              );
            }).join('') +
          '</div>' +
          (allLocked
            ? '<div style="margin-top:10px;padding:12px;border-radius:12px;background:var(--bg-card);border:1px solid var(--accent-primary);font-size:0.86rem;line-height:1.55;color:var(--text-primary);">' +
                '<strong>Decrypted Signature:</strong> “Every memorable product starts inside the unknown. Investigate deeply, respect the quiet details, and keep building beyond ordinary limits.” — Ganiyu Usman (GEEOOH)' +
              '</div>'
            : '<button type="button" class="id-mini-btn" id="idAlignAllBtn">Synchronize All Phases</button>'
          ) +
        '</div>'
      );
    }

    function bindLabHandlers() {
      panel.querySelectorAll('[data-lab-tab]').forEach(function (btn) {
        btn.addEventListener('click', function (e) {
          e.stopPropagation();
          labState.tab = this.getAttribute('data-lab-tab');
          renderPanel();
        });
      });

      var calcIn = document.getElementById('idCalcInput');
      var calcOut = document.getElementById('idCalcOut');
      var calcBases = document.getElementById('idCalcBases');

      function computeCalc() {
        try {
          var val = safeEvalExpression(labState.expr);
          labState.calcOut = val === null ? '0' : String(val);
        } catch (err) {
          labState.calcOut = err.message || 'Error';
        }
        if (calcOut) calcOut.textContent = '= ' + labState.calcOut;
        if (calcBases) {
          var num = Number(labState.calcOut);
          calcBases.textContent = Number.isInteger(num) && Math.abs(num) < 1e9
            ? ('HEX ' + num.toString(16).toUpperCase() + '  |  BIN ' + (num >>> 0).toString(2))
            : 'Supports +, -, *, /, ^, %, sqrt(), pi';
        }
      }

      if (calcIn) {
        calcIn.addEventListener('input', function () {
          labState.expr = this.value;
          computeCalc();
        });
        calcIn.addEventListener('keydown', function (e) {
          if (e.key === 'Enter') {
            e.preventDefault();
            computeCalc();
          }
        });
      }

      panel.querySelectorAll('[data-ckey]').forEach(function (btn) {
        btn.addEventListener('click', function (e) {
          e.stopPropagation();
          var k = this.getAttribute('data-ckey');
          if (k === 'C') labState.expr = '';
          else if (k === 'DEL') labState.expr = labState.expr.slice(0, -1);
          else if (k === '=') { computeCalc(); return; }
          else labState.expr += k;
          if (calcIn) calcIn.value = labState.expr;
          computeCalc();
        });
      });

      var cipherIn = document.getElementById('idCipherInput');
      if (cipherIn) {
        cipherIn.addEventListener('input', function () {
          labState.cipherText = this.value;
          var bytes = Array.from(labState.cipherText).map(function (ch) { return ch.charCodeAt(0); });
          var hexEl = document.getElementById('idCipherHex');
          var binEl = document.getElementById('idCipherBin');
          var revEl = document.getElementById('idCipherRev');
          if (hexEl) hexEl.textContent = bytes.map(function (b) { return b.toString(16).toUpperCase().padStart(2, '0'); }).join(' ') || '—';
          if (binEl) binEl.textContent = (bytes.slice(0, 14).map(function (b) { return b.toString(2).padStart(8, '0'); }).join(' ') || '—') + (bytes.length > 14 ? ' …' : '');
          if (revEl) revEl.textContent = Array.from(labState.cipherText).reverse().join('') || '—';
        });
      }

      panel.querySelectorAll('[data-bit]').forEach(function (btn) {
        btn.addEventListener('click', function (e) {
          e.stopPropagation();
          var idx = parseInt(this.getAttribute('data-bit'), 10);
          labState.bits[idx] = labState.bits[idx] ? 0 : 1;
          if (idx + 1 < labState.bits.length) {
            labState.bits[idx + 1] = labState.bits[idx + 1] ? 0 : 1;
          }
          labState.bitMoves += 1;
          renderPanel();
        });
      });

      var bitRst = document.getElementById('idBitReset');
      if (bitRst) {
        bitRst.addEventListener('click', function (e) {
          e.stopPropagation();
          labState.bits = [0, 1, 0, 1];
          labState.bitMoves = 0;
          renderPanel();
        });
      }
    }

    function renderPanel() {
      stopExperienceCanvas();
      syncProgressAndNodes();

      if (!activeKey) {
        renderGatewayHub();
        var askDefault = document.getElementById('idAskAiBtn');
        if (askDefault) {
          askDefault.addEventListener('click', function (e) {
            e.stopPropagation();
            closeOrbit();
            if (typeof window.openGeeoohChat === 'function') {
              window.openGeeoohChat('Tell me about GEEOOH — The Unknown');
            }
          });
        }
        return;
      }

      var meta = DISCOVERY_META[activeKey] || DISCOVERY_META.anomaly;
      var bodyHtml = '';
      var subtitle = '';

      if (activeKey === 'anomaly') {
        subtitle = 'An interactive geometry experiment — probe, fracture, and invert.';
        bodyHtml = renderAnomalyView();
      } else if (activeKey === 'archive') {
        subtitle = 'Verified records and builds pulled directly from this portfolio.';
        bodyHtml = renderArchiveView();
      } else if (activeKey === 'lab') {
        subtitle = 'Working micro-tools crafted from the ideas that sparked GEEOOH.';
        bodyHtml = renderLabView();
      } else if (activeKey === 'frequency') {
        subtitle = 'Music fuels calm focus and creative rhythm during long build sessions.';
        bodyHtml = renderFrequencyView();
      } else if (activeKey === 'beyond') {
        subtitle = 'Where curiosity points next — ideas still in motion.';
        bodyHtml = renderBeyondView();
      } else if (activeKey === 'unknown') {
        subtitle = 'Hidden sixth chamber unlocked after discovering all five signals.';
        bodyHtml = renderUnknownWithinView();
      }

      var order = DISCOVERY_ORDER.slice();
      if (discovered.size === DISCOVERY_ORDER.length) order.push('unknown');
      var idx = order.indexOf(activeKey);
      var prevKey = order[(idx - 1 + order.length) % order.length];
      var nextKey = order[(idx + 1) % order.length];

      var unlockBanner = justUnlockedSecret && activeKey !== 'unknown'
        ? '<div class="id-unlock-alert"><span><strong>All 5 discovered!</strong> ✦ The Unknown Within has emerged on the ring.</span><button type="button" class="id-unlock-alert-btn" id="idOpenSecretBtn">Enter VI</button></div>'
        : '';

      panel.innerHTML =
        '<div class="id-panel-top">' +
          '<span class="id-panel-kicker"><span aria-hidden="true">' + meta.glyph + '</span>' + escapeHtml(meta.kicker) + '</span>' +
          '<button type="button" class="id-panel-back-hub" id="idBackToHub">← Orbit Hub</button>' +
        '</div>' +
        unlockBanner +
        '<h3 class="id-panel-title">' + escapeHtml(meta.name) + '</h3>' +
        '<p class="id-panel-lead">' + escapeHtml(subtitle) + '</p>' +
        bodyHtml +
        '<div class="id-panel-footer">' +
          '<div class="id-panel-nav">' +
            '<button type="button" class="id-panel-nav-btn" data-jump="' + prevKey + '">← Prev</button>' +
            '<button type="button" class="id-panel-nav-btn" data-jump="' + nextKey + '">Next →</button>' +
          '</div>' +
          '<button type="button" class="id-panel-chat-btn" id="idAskAiBtn">Explore in Chat</button>' +
        '</div>';

      // Bind panel controls
      var hubBtn = document.getElementById('idBackToHub');
      if (hubBtn) {
        hubBtn.addEventListener('click', function (e) {
          e.stopPropagation();
          activeKey = null;
          renderPanel();
        });
      }

      var secretBtn = document.getElementById('idOpenSecretBtn');
      if (secretBtn) {
        secretBtn.addEventListener('click', function (e) {
          e.stopPropagation();
          justUnlockedSecret = false;
          selectDiscovery('unknown');
        });
      }

      panel.querySelectorAll('[data-jump]').forEach(function (btn) {
        btn.addEventListener('click', function (e) {
          e.stopPropagation();
          selectDiscovery(this.getAttribute('data-jump'));
        });
      });

      var askBtn = document.getElementById('idAskAiBtn');
      if (askBtn) {
        askBtn.addEventListener('click', function (e) {
          e.stopPropagation();
          closeOrbit();
          if (typeof window.openGeeoohChat === 'function') {
            window.openGeeoohChat(meta.chatPrompt);
          }
        });
      }

      if (activeKey === 'anomaly') mountAnomalyCanvas();
      if (activeKey === 'frequency') mountFrequencyCanvas();
      if (activeKey === 'lab') bindLabHandlers();

      if (activeKey === 'archive') {
        panel.querySelectorAll('[data-arc-idx]').forEach(function (btn) {
          btn.addEventListener('click', function (e) {
            e.stopPropagation();
            archiveState.selectedIndex = parseInt(this.getAttribute('data-arc-idx'), 10) || 0;
            renderPanel();
          });
        });
        var retryArc = document.getElementById('idArchiveRetry');
        if (retryArc) {
          retryArc.addEventListener('click', function (e) {
            e.stopPropagation();
            archiveState.projects = null;
            renderPanel();
          });
        }
      }

      if (activeKey === 'beyond') {
        panel.querySelectorAll('[data-beyond-lens]').forEach(function (btn) {
          btn.addEventListener('click', function (e) {
            e.stopPropagation();
            beyondState.lens = this.getAttribute('data-beyond-lens') || 'problems';
            renderPanel();
          });
        });
      }

      if (activeKey === 'unknown') {
        panel.querySelectorAll('[data-ring-lock]').forEach(function (btn) {
          btn.addEventListener('click', function (e) {
            e.stopPropagation();
            var idxLock = parseInt(this.getAttribute('data-ring-lock'), 10);
            secretState.locks[idxLock] = !secretState.locks[idxLock];
            renderPanel();
          });
        });
        var alignAll = document.getElementById('idAlignAllBtn');
        if (alignAll) {
          alignAll.addEventListener('click', function (e) {
            e.stopPropagation();
            secretState.locks = [true, true, true];
            renderPanel();
          });
        }
      }
    }

    function selectDiscovery(key) {
      if (key === 'unknown' && discovered.size < DISCOVERY_ORDER.length) return;
      if (!DISCOVERY_META[key]) return;

      if (key === 'unknown') {
        justUnlockedSecret = false;
      }
      var wasSize = discovered.size;
      if (key !== 'unknown') {
        discovered.add(key);
        persistDiscovery();
      }
      if (wasSize < DISCOVERY_ORDER.length && discovered.size === DISCOVERY_ORDER.length) {
        justUnlockedSecret = true;
        wrapper.classList.remove('unlock-surge');
        void wrapper.offsetWidth;
        wrapper.classList.add('unlock-surge');
      }

      activeKey = key;
      if (!isOpen) {
        openOrbit(key);
      } else {
        renderPanel();
      }
    }

    function openOrbit(initialKey) {
      isOpen = true;
      if (initialKey && DISCOVERY_META[initialKey]) {
        activeKey = initialKey;
      }
      if (heroSection) {
        heroSection.classList.add('orbit-space-active');
        if (window.scrollY > 40) {
          heroSection.scrollIntoView({ behavior: 'smooth', block: 'start' });
        }
      }
      stage.classList.add('orbit-open');
      if (spaceBar) spaceBar.setAttribute('aria-hidden', 'false');
      photo.classList.add('revealing');
      photo.setAttribute('aria-expanded', 'true');
      if (photoLabel) photoLabel.textContent = 'Close Orbit';
      if (ambient) ambient.classList.add('active');
      if (ring) ring.classList.add('active');
      if (reveal) {
        reveal.classList.add('visible');
        reveal.setAttribute('aria-hidden', 'false');
      }
      if (hintText) hintText.textContent = 'Select any symbol · Esc to close';
      panel.classList.add('visible');
      panel.setAttribute('aria-hidden', 'false');
      startSpaceCanvas();
      renderPanel();
    }

    function closeOrbit() {
      isOpen = false;
      justUnlockedSecret = false;
      stopSpaceCanvas();
      stopExperienceCanvas();
      stopFrequencyAudio(false);
      if (heroSection) heroSection.classList.remove('orbit-space-active');
      stage.classList.remove('orbit-open');
      if (spaceBar) spaceBar.setAttribute('aria-hidden', 'true');
      photo.classList.remove('revealing');
      photo.setAttribute('aria-expanded', 'false');
      if (photoLabel) photoLabel.textContent = 'Enter The Unknown';
      if (ambient) ambient.classList.remove('active');
      if (ring) ring.classList.remove('active');
      if (reveal) {
        reveal.classList.remove('visible');
        reveal.setAttribute('aria-hidden', 'true');
      }
      if (hintText) hintText.textContent = 'Tap portrait · Enter The Unknown';
      panel.classList.remove('visible');
      panel.setAttribute('aria-hidden', 'true');
      syncProgressAndNodes();
    }

    // Core event bindings (preserve central portrait click to open/close)
    photo.addEventListener('click', function (e) {
      e.stopPropagation();
      if (isOpen) closeOrbit();
      else openOrbit(activeKey);
    });

    if (hint) {
      hint.addEventListener('click', function (e) {
        e.stopPropagation();
        if (!isOpen) openOrbit(activeKey);
      });
    }

    if (closeBtn) {
      closeBtn.addEventListener('click', function (e) {
        e.stopPropagation();
        closeOrbit();
        photo.focus();
      });
    }

    wrapper.querySelectorAll('.id-orbit-node').forEach(function (btn) {
      btn.addEventListener('click', function (e) {
        e.stopPropagation();
        selectDiscovery(this.getAttribute('data-node'));
      });
    });

    document.addEventListener('keydown', function (e) {
      if (!isOpen) return;
      if (e.key === 'Escape') {
        closeOrbit();
        photo.focus();
      } else if (e.key === 'ArrowRight' || e.key === 'ArrowLeft') {
        if (document.activeElement && (document.activeElement.tagName === 'INPUT' || document.activeElement.tagName === 'TEXTAREA')) {
          return;
        }
        var order = DISCOVERY_ORDER.slice();
        if (discovered.size === DISCOVERY_ORDER.length) order.push('unknown');
        var curIdx = activeKey ? order.indexOf(activeKey) : -1;
        var nextIdx = e.key === 'ArrowRight'
          ? (curIdx + 1) % order.length
          : (curIdx <= 0 ? order.length - 1 : curIdx - 1);
        selectDiscovery(order[nextIdx]);
      }
    });

    document.addEventListener('visibilitychange', function () {
      if (!document.hidden && isOpen) {
        startSpaceCanvas();
        if (activeKey === 'anomaly') mountAnomalyCanvas();
        if (activeKey === 'frequency') mountFrequencyCanvas();
      }
    });

    window.addEventListener('resize', function () {
      if (isOpen) {
        startSpaceCanvas();
        if (activeKey === 'anomaly') mountAnomalyCanvas();
        if (activeKey === 'frequency') mountFrequencyCanvas();
      }
    });

    window.addEventListener('pagehide', function () {
      stopSpaceCanvas();
      stopExperienceCanvas();
      stopFrequencyAudio(false);
    });

    syncProgressAndNodes();
  });
})(window, document);
