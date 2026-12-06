// ===== GEEOOH POWER-UP CONTROLLER (3D SANCTUM + ACCESSIBLE FALLBACK) =====
(function () {
  'use strict';

  var SEEN_STORAGE_KEY = 'geeooh_powerup_seen_v2';
  window.GeeoohBoot = true;
  window.__geeoohBootDone = false;

  var moduleSpecifierFailed = false;
  var bundleLoadedOrRequested = false;
  window.addEventListener('error', function (ev) {
    var msg = ev && ev.message ? String(ev.message) : '';
    if (msg.indexOf('module specifier') !== -1 || msg.indexOf('three') !== -1) {
      moduleSpecifierFailed = true;
    }
  });

  function onReady(fn) {
    if (document.readyState !== 'loading') fn();
    else document.addEventListener('DOMContentLoaded', fn, { once: true });
  }

  function isSkipBootRequested() {
    try {
      var params = new URLSearchParams(window.location.search);
      if (params.get('replayboot') === '1') return false;
      if (params.get('skipboot') === 'true' || params.get('skipBoot') === '1') return true;
      if (window.__geeoohSkipBootByNav || document.documentElement.classList.contains('geeooh-skip-boot')) {
        return true;
      }
      var navEntry = (window.performance && typeof window.performance.getEntriesByType === 'function')
        ? window.performance.getEntriesByType('navigation')[0]
        : null;
      if (navEntry && navEntry.type === 'reload') return false;
      var hash = window.location.hash || '';
      if (hash && hash !== '#' && hash !== '#home') {
        return true;
      }
    } catch (_) {}
    return false;
  }

  function hasSeenIntro() {
    try {
      return localStorage.getItem(SEEN_STORAGE_KEY) === '1';
    } catch (_) {
      return false;
    }
  }

  function markIntroSeen() {
    try {
      localStorage.setItem(SEEN_STORAGE_KEY, '1');
    } catch (_) {}
  }

  function buildPowerUpMarkup() {
    var letters = 'GEEOOH'.split('').map(function (ch) {
      return '<span class="powerup-letter">' + ch + '</span>';
    }).join('');

    return (
      '<div class="powerup-webgl-host" id="powerupWebglHost"></div>' +
      '<canvas class="powerup-canvas" id="powerupCanvas" aria-hidden="true"></canvas>' +
      '<div class="powerup-grid" aria-hidden="true"></div>' +
      '<button type="button" class="powerup-skip-btn" id="powerupSkipBtn" aria-label="Skip introduction">' +
        '<span>Skip</span>' +
        '<span class="powerup-skip-key" aria-hidden="true">Esc</span>' +
      '</button>' +
      '<div class="powerup-fallback-core">' +
        '<h1 class="powerup-wordmark" aria-label="GEEOOH">' + letters + '</h1>' +
        '<p class="powerup-tagline">Building Beyond Limits</p>' +
      '</div>' +
      '<button type="button" class="powerup-awaken-a11y" id="powerupAwakenTrigger">Awaken the Artifact</button>' +
      '<div class="powerup-whisper" id="powerupWhisper" aria-hidden="true">Drag to explore · Hold or tap the artifact to awaken</div>' +
      '<div class="powerup-status-sr" id="powerupStatus" aria-live="polite">Entering the GEEOOH Astral Observatory…</div>'
    );
  }

  function createScreenElement() {
    var existing = document.getElementById('loadingScreen');
    if (existing) {
      existing.className = 'boot-screen powerup-screen';
      if (!existing.querySelector('#powerupWebglHost')) {
        existing.innerHTML = buildPowerUpMarkup();
      }
      return existing;
    }
    var el = document.createElement('div');
    el.id = 'loadingScreen';
    el.className = 'boot-screen powerup-screen';
    el.setAttribute('role', 'dialog');
    el.setAttribute('aria-modal', 'true');
    el.setAttribute('aria-label', 'GEEOOH — Enter Another Reality');
    el.innerHTML = buildPowerUpMarkup();
    document.body.appendChild(el);
    return el;
  }

  var activeCleanup = null;

  function runPowerUpSequence(options) {
    options = options || {};
    var forceFull = Boolean(options.forceFull);
    var isReplay = Boolean(options.isReplay);

    if (typeof activeCleanup === 'function') {
      activeCleanup();
      activeCleanup = null;
    }

    var screen = createScreenElement();
    if (!screen) return;

    var reducedMotion = window.matchMedia &&
      window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    var isPulse = !forceFull && hasSeenIntro();

    var webglHost = document.getElementById('powerupWebglHost');
    var canvas2d = document.getElementById('powerupCanvas');
    var skipBtn = document.getElementById('powerupSkipBtn');
    var awakenBtn = document.getElementById('powerupAwakenTrigger');
    var whisperEl = document.getElementById('powerupWhisper');
    var statusEl = document.getElementById('powerupStatus');

    var finished = false;
    var used3D = false;
    var timers = [];
    var sceneCtrl = null;
    var engine2d = null;
    var sceneReadyHandler = null;
    var moduleScriptEl = null;
    var onModuleError = null;

    document.documentElement.classList.remove('geeooh-skip-boot');
    document.body.classList.add('boot-active');

    if (isPulse) {
      screen.classList.add('is-pulse');
      if (whisperEl) whisperEl.classList.add('is-hidden');
    }

    function updatePhaseHUD(state) {
      if (!state) return;
      if (state.phase === 'dormant') {
        if (whisperEl) {
          if (state.holdingCore) {
            whisperEl.textContent = 'Charging resonance — release or hold to awaken';
          } else if (state.hoveringCore) {
            whisperEl.textContent = 'Hold or tap to awaken the artifact';
          } else {
            whisperEl.textContent = 'Drag to explore · Hold or tap the artifact to awaken';
          }
          whisperEl.classList.remove('is-hidden');
        }
      } else if (state.phase === 'awakening') {
        if (whisperEl) whisperEl.classList.add('is-hidden');
        if (awakenBtn) awakenBtn.setAttribute('aria-hidden', 'true');
        if (statusEl) statusEl.textContent = 'Artifact awakened — charging dimension…';
      } else if (state.phase === 'portal_climax') {
        if (whisperEl) whisperEl.classList.add('is-hidden');
        if (statusEl) statusEl.textContent = 'GEEOOH — Portal opening…';
      } else if (state.phase === 'portal_warp') {
        if (whisperEl) whisperEl.classList.add('is-hidden');
        if (statusEl) statusEl.textContent = 'Entering GEEOOH portfolio…';
      }
    }

    function cleanupListenersAndEngines() {
      timers.forEach(function (t) { clearTimeout(t); });
      timers = [];
      if (sceneReadyHandler) {
        window.removeEventListener('geeooh-powerup-scene-ready', sceneReadyHandler);
        sceneReadyHandler = null;
      }
      if (moduleScriptEl && onModuleError) {
        moduleScriptEl.removeEventListener('error', onModuleError);
        moduleScriptEl = null;
        onModuleError = null;
      }
      if (sceneCtrl) {
        sceneCtrl.destroy();
        sceneCtrl = null;
      }
      if (engine2d) {
        engine2d.destroy();
        engine2d = null;
      }
      document.removeEventListener('keydown', onKeyDown, true);
      if (skipBtn) skipBtn.removeEventListener('click', onSkipClick);
      if (awakenBtn) awakenBtn.removeEventListener('click', onAwakenBtnClick);
    }

    function completeAndUnmount(immediate) {
      if (finished) return;
      finished = true;
      if (used3D || immediate) {
        markIntroSeen();
      }
      cleanupListenersAndEngines();
      document.body.classList.remove('boot-active');
      window.__geeoohBootDone = true;
      window.dispatchEvent(new CustomEvent('boot-complete', { detail: { replay: isReplay } }));

      if (immediate || reducedMotion) {
        screen.classList.add('hidden');
        if (screen.parentNode) screen.parentNode.removeChild(screen);
        return;
      }

      screen.classList.add('stage-transition');
      var exitDelay = isPulse ? 480 : 720;
      setTimeout(function () {
        screen.classList.add('hidden');
        if (screen.parentNode) screen.parentNode.removeChild(screen);
        var postHash = window.location.hash;
        if (postHash && postHash.length > 1 && postHash !== '#home') {
          var target = document.getElementById(postHash.slice(1));
          if (target) target.scrollIntoView({ behavior: 'auto', block: 'start' });
        }
      }, exitDelay);
    }

    function onSkipClick(e) {
      if (e) {
        e.preventDefault();
        e.stopPropagation();
      }
      completeAndUnmount(true);
    }

    function onAwakenBtnClick(e) {
      if (e) {
        e.preventDefault();
        e.stopPropagation();
      }
      if (sceneCtrl && typeof sceneCtrl.awaken === 'function') {
        sceneCtrl.awaken();
      }
    }

    function onKeyDown(e) {
      if (e.key === 'Escape') {
        e.preventDefault();
        completeAndUnmount(true);
      } else if ((e.key === ' ' || e.key === 'Enter') && document.activeElement !== awakenBtn) {
        if (sceneCtrl && sceneCtrl.getPhase && sceneCtrl.getPhase() === 'dormant') {
          // Allow Enter/Space when focused on canvas/body to skip immediately if user wants
          e.preventDefault();
          completeAndUnmount(true);
        }
      }
    }

    if (skipBtn) skipBtn.addEventListener('click', onSkipClick);
    if (awakenBtn) awakenBtn.addEventListener('click', onAwakenBtnClick);
    document.addEventListener('keydown', onKeyDown, true);

    activeCleanup = cleanupListenersAndEngines;

    function ensureAmbient2DRunning() {
      if (finished || sceneCtrl || engine2d) return;
      if (window.GeeoohPowerUpEngine && canvas2d) {
        engine2d = window.GeeoohPowerUpEngine.create(canvas2d);
        engine2d.start({
          reducedMotion: reducedMotion,
          pulse: isPulse,
          stage: 2,
          energy: 0.7
        });
      }
    }

    function start2DFallback() {
      if (finished || sceneCtrl) return;
      screen.classList.remove('has-webgl');
      if (whisperEl) whisperEl.classList.add('is-hidden');
      ensureAmbient2DRunning();
      var fallbackDuration = reducedMotion ? 420 : (isPulse ? 620 : 1800);
      timers.push(setTimeout(function () {
        completeAndUnmount(false);
      }, fallbackDuration));
    }

    function tryMount3D() {
      if (finished || sceneCtrl || !window.GeeoohPowerUpScene || !webglHost) return false;
      try {
        sceneCtrl = window.GeeoohPowerUpScene.mount(webglHost, {
          pulse: isPulse,
          onStateChange: updatePhaseHUD,
          onWarpProgress: function (warpT) {
            if (warpT > 0.84 && !finished) {
              var fade = Math.max(0, Math.min(1, 1 - (warpT - 0.84) / 0.16));
              screen.style.opacity = String(fade);
            }
          },
          onComplete: function () {
            completeAndUnmount(false);
          }
        });
      } catch (err) {
        console.warn('[PowerUp] 3D mount error:', err);
        sceneCtrl = null;
      }
      if (sceneCtrl) {
        if (engine2d) {
          engine2d.destroy();
          engine2d = null;
        }
        used3D = true;
        screen.classList.add('has-webgl');
        // Emergency ceiling if WebGL stalls unexpectedly (30s ceiling vs ~15s natural discovery+awakening arc)
        timers.push(setTimeout(function () {
          if (!finished) completeAndUnmount(false);
        }, isPulse ? 4500 : 30000));
        return true;
      }
      return false;
    }

    if (reducedMotion) {
      start2DFallback();
      return;
    }

    if (!tryMount3D()) {
      // Keep canvas visually alive while Three.js ESM downloads over remote proxies
      timers.push(setTimeout(function () {
        if (!sceneCtrl && !finished) {
          ensureAmbient2DRunning();
        }
      }, 280));

      sceneReadyHandler = function () {
        if (!tryMount3D()) {
          start2DFallback();
        }
      };
      window.addEventListener('geeooh-powerup-scene-ready', sceneReadyHandler, { once: true });

      function loadClassic3DBundle() {
        if (sceneCtrl || finished || window.GeeoohPowerUpScene) {
          tryMount3D();
          return;
        }
        if (bundleLoadedOrRequested) return;
        bundleLoadedOrRequested = true;
        var bundleUrl = new URL('./assets/js/powerup-bundle.js', window.location.href).href;

        function appendBundleScript() {
          if (sceneCtrl || finished || window.GeeoohPowerUpScene) {
            tryMount3D();
            return;
          }
          var s = document.createElement('script');
          s.src = bundleUrl;
          s.async = true;
          s.onload = function () {
            if (!sceneCtrl && !finished) {
              if (!tryMount3D()) {
                start2DFallback();
              }
            }
          };
          s.onerror = function () {
            if (!sceneCtrl && !finished) {
              start2DFallback();
            }
          };
          document.body.appendChild(s);
        }

        if (typeof window.fetch === 'function') {
          window.fetch(bundleUrl, { credentials: 'same-origin' })
            .then(function (res) {
              if (!res || !res.ok) throw new Error('Bundle HTTP ' + (res ? res.status : 'error'));
              var ctype = String(res.headers.get('content-type') || '').toLowerCase();
              if (ctype.indexOf('text/html') !== -1) {
                throw new Error('Bundle returned HTML fallback');
              }
              return res.text().then(function (txt) {
                var head = String(txt || '').replace(/^\s+/, '').slice(0, 1);
                if (!txt || head === '<') {
                  throw new Error('Bundle content is HTML/empty');
                }
                appendBundleScript();
              });
            })
            .catch(function () {
              if (!sceneCtrl && !finished) {
                start2DFallback();
              }
            });
          return;
        }

        appendBundleScript();
      }

      moduleScriptEl = document.querySelector('script[type="module"][src*="powerup/entry"], script[type="module"][src*="/assets/index-"]');
      if (moduleScriptEl) {
        onModuleError = function () {
          if (!sceneCtrl && !finished) {
            loadClassic3DBundle();
          }
        };
        moduleScriptEl.addEventListener('error', onModuleError, { once: true });
      }

      if (moduleSpecifierFailed) {
        // Non-Vite server (e.g. localhost:5000 without Vite transform) -> load self-contained 3D bundle immediately
        loadClassic3DBundle();
      } else {
        // If ESM hasn't mounted 3D within 900ms, load self-contained 3D bundle cleanly
        timers.push(setTimeout(function () {
          if (!sceneCtrl && !finished && !window.GeeoohPowerUpScene) {
            loadClassic3DBundle();
          }
        }, 900));
      }

      // Allow cold bundle download time before graceful 2D fallback if WebGL is genuinely unavailable
      timers.push(setTimeout(function () {
        if (!sceneCtrl && !finished) {
          start2DFallback();
        }
      }, 10000));
    }
  }

  window.GeeoohPowerUp = {
    replay: function () {
      runPowerUpSequence({ forceFull: true, isReplay: true });
    }
  };

  onReady(function () {
    if (isSkipBootRequested()) {
      var screen = document.getElementById('loadingScreen');
      if (screen && screen.parentNode) {
        screen.parentNode.removeChild(screen);
      }
      document.documentElement.classList.remove('geeooh-skip-boot');
      document.body.classList.remove('boot-active');
      window.__geeoohBootDone = true;
      window.dispatchEvent(new CustomEvent('boot-complete'));

      var hash = window.location.hash;
      if (hash && hash.length > 1) {
        requestAnimationFrame(function () {
          setTimeout(function () {
            var target = document.getElementById(hash.slice(1));
            if (target) {
              target.scrollIntoView({ behavior: 'auto', block: 'start' });
            }
          }, 60);
        });
      }
      return;
    }

    runPowerUpSequence({ forceFull: false, isReplay: false });
  });

  window.addEventListener('pageshow', function (ev) {
    if (ev && ev.persisted && window.__geeoohBootDone) {
      document.documentElement.classList.remove('geeooh-skip-boot');
      if (document.body) document.body.classList.remove('boot-active');
      var screen = document.getElementById('loadingScreen');
      if (screen && screen.parentNode) screen.parentNode.removeChild(screen);
    }
  });
})();
