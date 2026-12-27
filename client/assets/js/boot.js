// ===== GEEOOH AUTHORITATIVE BOOT CONTROLLER (UNIFIED 4-STAGE LIFECYCLE) =====
(function (window, document) {
  'use strict';

  var BOOT_SESSION_KEY = 'geeooh_boot_completed_v1';
  window.GeeoohBoot = true;
  window.__geeoohBootDone = false;

  var memoryCompleted = false;
  var hasBootStarted = false;
  var activeCleanup = null;

  var SYMBOL_PATH_UPPER =
    'M 70.85 21.89 C 68.10 23.60 65.10 25.50 61.75 28.45 C 54.40 24.10 42.20 24.40 34.40 31.10 ' +
    'C 25.15 39.89 25.43 49.03 28.47 56.51 L 20.16 62.05 C 17.12 58.45 16.01 51.25 16.01 47.92 ' +
    'C 16.01 31.30 30.96 15.52 51.04 15.52 C 57.83 15.52 65.17 18.01 70.85 21.89 Z';
  var SYMBOL_PATH_BOWL =
    'M 34.57 62.60 C 39.55 68.14 48.41 68.97 55.48 68.97 C 52.29 72.43 49.80 76.59 46.75 79.91 ' +
    'C 37.47 79.22 30.69 74.79 24.04 68.42 L 32.90 62.60 Z';
  var SYMBOL_PATH_ORBIT_SWEEP =
    'M 15.45 54.02 C 11.30 59.28 8.81 65.09 9.08 66.76 C 9.92 67.86 12.41 68.70 20.72 63.71 ' +
    'C 31.80 57.06 40.94 49.58 50.63 42.66 L 87.74 42.66 L 71.40 68.28 C 66.97 75.07 56.17 79.22 45.37 84.48 ' +
    'L 72.51 50.14 L 49.80 50.14 C 44.54 50.97 30.96 60.94 16.29 68.42 C 9.36 71.74 6.04 72.30 5.21 70.63 ' +
    'C 4.10 68.14 7.42 62.05 15.45 54.02 Z';
  var SYMBOL_PATH_ORBIT_WING =
    'M 76.66 20.23 C 87.47 17.73 95.77 16.07 94.94 21.61 C 95.22 24.66 89.96 31.86 76.66 39.61 ' +
    'L 66.42 39.61 C 83.31 30.89 90.79 23.55 89.68 20.78 C 89.13 19.12 84.97 19.12 76.66 20.23 Z';

  function onReady(fn) {
    if (document.readyState !== 'loading') fn();
    else document.addEventListener('DOMContentLoaded', fn, { once: true });
  }

  function hasCompletedBoot() {
    try {
      if (window.sessionStorage.getItem(BOOT_SESSION_KEY) === '1') {
        memoryCompleted = true;
        return true;
      }
    } catch (_) {}
    return memoryCompleted;
  }

  function markBootCompleted() {
    memoryCompleted = true;
    window.__geeoohBootCompleted = true;
    try {
      window.sessionStorage.setItem(BOOT_SESSION_KEY, '1');
    } catch (_) {}
  }

  function getNavType() {
    if (typeof window.geeoohGetNavType === 'function') {
      return window.geeoohGetNavType();
    }
    try {
      var entries = window.performance && window.performance.getEntriesByType
        ? window.performance.getEntriesByType('navigation')
        : null;
      if (entries && entries.length && entries[0].type) return entries[0].type;
    } catch (_) {}
    return 'navigate';
  }

  function clearStraySelectionAndOverlays() {
    try {
      var sel = window.getSelection && window.getSelection();
      if (sel && typeof sel.removeAllRanges === 'function') sel.removeAllRanges();
    } catch (_) {}
    try {
      if (document.activeElement && typeof document.activeElement.blur === 'function') {
        document.activeElement.blur();
      }
    } catch (_) {}
    try {
      var cmdPalette = document.getElementById('commandPalette');
      if (cmdPalette) cmdPalette.classList.remove('open');
    } catch (_) {}
  }

  function isReplayRequested() {
    try {
      var params = new URLSearchParams(window.location.search);
      return params.get('replayboot') === '1';
    } catch (_) {
      return false;
    }
  }

  function stripReplayParamFromUrl() {
    try {
      var url = new URL(window.location.href);
      if (url.searchParams.has('replayboot')) {
        url.searchParams.delete('replayboot');
        var clean = url.pathname + (url.search ? url.search : '') + (url.hash || '');
        window.history.replaceState(null, '', clean);
      }
    } catch (_) {}
  }

  function scrollToHashIfNeeded() {
    var hash = window.location.hash;
    if (!hash || hash.length <= 1 || hash === '#home') return;
    var target = document.getElementById(hash.slice(1));
    if (!target) return;

    var userInteracted = false;
    var markInteracted = function () { userInteracted = true; };
    window.addEventListener('wheel', markInteracted, { passive: true, once: true });
    window.addEventListener('touchstart', markInteracted, { passive: true, once: true });

    var snapToTarget = function () {
      if (userInteracted) return;
      try {
        var rootStyle = document.documentElement.style;
        var prevBehavior = rootStyle.scrollBehavior;
        rootStyle.scrollBehavior = 'auto';
        var top = Math.max(0, Math.round(target.getBoundingClientRect().top + window.scrollY - 76));
        window.scrollTo(0, top);
        requestAnimationFrame(function () {
          rootStyle.scrollBehavior = prevBehavior;
        });
      } catch (_) {}
    };

    requestAnimationFrame(function () {
      setTimeout(snapToTarget, 40);
    });

    if (!window.__geeoohCriticalContentLoaded && !window.__geeoohContentLoaded) {
      window.addEventListener('geeooh:critical-ready', function () {
        requestAnimationFrame(function () {
          setTimeout(snapToTarget, 60);
        });
      }, { once: true });
    }
  }

  function isDestinationReady(isReplay) {
    if (document.readyState === 'loading') return false;
    if (isReplay) return true;
    if (window.portfolioApp && !window.__geeoohCriticalContentLoaded && !window.__geeoohContentLoaded) return false;
    return true;
  }

  function buildBootMarkup() {
    var letters = 'GEEOOH'.split('').map(function (ch, idx) {
      return '<span class="boot-letter" style="--li:' + idx + '">' + ch + '</span>';
    }).join('');

    return (
      '<canvas class="powerup-canvas" id="powerupCanvas" aria-hidden="true"></canvas>' +
      '<div class="geeooh-boot-lockup" id="geeoohBootLockup">' +
        '<div class="geeooh-boot-symbol-wrap" aria-hidden="true">' +
          '<svg class="geeooh-boot-symbol" id="geeoohBootSymbol" viewBox="0 0 100 100" fill="none" xmlns="http://www.w3.org/2000/svg">' +
            '<defs>' +
              '<clipPath id="bootClipUpper" clipPathUnits="userSpaceOnUse">' +
                '<polygon id="bootClipUpperPoly" points="-10,-10 110,-10 110,110 -10,110" transform="translate(76, -72)" />' +
              '</clipPath>' +
              '<clipPath id="bootClipBowl" clipPathUnits="userSpaceOnUse">' +
                '<polygon id="bootClipBowlPoly" points="-10,-10 110,-10 110,110 -10,110" transform="translate(-84, 0)" />' +
              '</clipPath>' +
              '<clipPath id="bootClipOrbitSweep" clipPathUnits="userSpaceOnUse">' +
                '<polygon id="bootClipOrbitSweepPoly" points="-10,-10 110,-10 92,110 -28,110" transform="translate(-104, 52)" />' +
              '</clipPath>' +
              '<clipPath id="bootClipOrbitWing" clipPathUnits="userSpaceOnUse">' +
                '<polygon id="bootClipOrbitWingPoly" points="-10,-10 110,-10 95,110 -25,110" transform="translate(-52, 34)" />' +
              '</clipPath>' +
            '</defs>' +
            '<g class="boot-frag boot-frag-upper" clip-path="url(#bootClipUpper)"><path id="bootPathUpper" d="' + SYMBOL_PATH_UPPER + '" fill="currentColor" /></g>' +
            '<g class="boot-frag boot-frag-bowl" clip-path="url(#bootClipBowl)"><path id="bootPathBowl" d="' + SYMBOL_PATH_BOWL + '" fill="currentColor" /></g>' +
            '<g class="boot-frag boot-frag-orbit-sweep" clip-path="url(#bootClipOrbitSweep)"><path id="bootPathOrbitSweep" d="' + SYMBOL_PATH_ORBIT_SWEEP + '" fill="currentColor" /></g>' +
            '<g class="boot-frag boot-frag-orbit-wing" clip-path="url(#bootClipOrbitWing)"><path id="bootPathOrbitWing" d="' + SYMBOL_PATH_ORBIT_WING + '" fill="currentColor" /></g>' +
          '</svg>' +
        '</div>' +
        '<div class="geeooh-boot-wordmark" id="geeoohBootWordmark" aria-label="GEEOOH">' + letters + '</div>' +
      '</div>' +
      '<div class="powerup-status-hint" id="powerupStatus" aria-live="polite" hidden>Preparing portfolio…</div>' +
      '<div class="powerup-recovery" id="powerupRecovery" hidden>' +
        '<span class="powerup-recovery-msg" id="powerupRecoveryMsg">Loading content is taking longer than expected.</span>' +
        '<div class="powerup-recovery-actions">' +
          '<button type="button" class="powerup-rec-btn" id="powerupRetryBtn">Retry</button>' +
          '<button type="button" class="powerup-rec-btn is-primary" id="powerupContinueBtn">Continue</button>' +
        '</div>' +
      '</div>'
    );
  }

  function createFreshScreenElement(isReplay, bootMode) {
    var existing = document.getElementById('loadingScreen');
    if (existing && !isReplay && existing.querySelector('#bootClipUpperPoly') && existing.querySelector('#powerupCanvas')) {
      existing.className = 'boot-screen powerup-screen';
      existing.style.cssText = '';
      existing.setAttribute('data-boot-stage', '1');
      existing.setAttribute('data-boot-mode', bootMode || 'initial');
      existing.removeAttribute('data-boot-core');
      existing.removeAttribute('data-boot-orbit');
      return existing;
    }

    if (existing && existing.parentNode) {
      existing.parentNode.removeChild(existing);
    }

    var el = document.createElement('div');
    el.id = 'loadingScreen';
    el.className = 'boot-screen powerup-screen';
    el.setAttribute('data-boot-stage', '1');
    el.setAttribute('data-boot-mode', bootMode || 'initial');
    el.setAttribute('role', 'dialog');
    el.setAttribute('aria-modal', 'true');
    el.setAttribute('aria-label', 'GEEOOH');
    el.innerHTML = buildBootMarkup();

    if (document.body) {
      document.body.insertBefore(el, document.body.firstChild);
    }
    return el;
  }

  function measureSymbolCenterShift(lockupEl, wordmarkEl) {
    if (!lockupEl || !wordmarkEl) return;
    try {
      var wordWidth = wordmarkEl.getBoundingClientRect().width;
      var gapRaw = getComputedStyle(lockupEl).columnGap || getComputedStyle(lockupEl).gap || '18px';
      var gap = parseFloat(gapRaw) || 18;
      if (wordWidth > 10) {
        var shift = Math.round(((wordWidth + gap) * 0.5) * 10) / 10;
        lockupEl.style.setProperty('--boot-center-shift', shift + 'px');
      }
    } catch (_) {}
  }

  function revealImmediatelyWithoutBoot(detail) {
    var root = document.documentElement;
    root.classList.remove('geeooh-boot-pending', 'geeooh-boot-refresh');
    root.classList.add('geeooh-boot-done');
    if (document.body) {
      document.body.classList.remove('boot-active');
    }
    var screen = document.getElementById('loadingScreen');
    if (screen && screen.parentNode) {
      screen.parentNode.removeChild(screen);
    }
    window.__geeoohBootDone = true;
    window.__geeoohBootCompleted = true;
    window.dispatchEvent(new CustomEvent('boot-complete', { detail: detail || { skippedBySession: true } }));
    scrollToHashIfNeeded();
  }

  function runBootSequence(options) {
    options = options || {};
    var isReplay = Boolean(options.isReplay);
    var bootMode = options.mode === 'refresh' ? 'refresh' : 'initial';
    var isRefresh = bootMode === 'refresh';

    if (typeof activeCleanup === 'function') {
      activeCleanup();
      activeCleanup = null;
    }

    clearStraySelectionAndOverlays();

    var screen = createFreshScreenElement(isReplay, bootMode);
    if (!screen) {
      markBootCompleted();
      revealImmediatelyWithoutBoot({ mode: bootMode, fallback: true });
      return;
    }

    var lockupEl = document.getElementById('geeoohBootLockup');
    var wordmarkEl = document.getElementById('geeoohBootWordmark');
    var svgEl = document.getElementById('geeoohBootSymbol');
    var canvas2d = document.getElementById('powerupCanvas');
    var statusEl = document.getElementById('powerupStatus');

    var root = document.documentElement;
    root.classList.remove('geeooh-boot-done');
    root.classList.add('geeooh-boot-pending');
    if (isRefresh) root.classList.add('geeooh-boot-refresh');
    else root.classList.remove('geeooh-boot-refresh');

    if (document.body) {
      document.body.classList.add('boot-active');
    }

    measureSymbolCenterShift(lockupEl, wordmarkEl);
    void screen.offsetWidth;

    var reducedMotion = window.matchMedia &&
      window.matchMedia('(prefers-reduced-motion: reduce)').matches;

    var finished = false;
    var revealStarted = false;
    var fallbackRafId = null;
    var revealTimer = null;
    var readyWaitTimer = null;
    var failsafeTimer = null;
    var engine2d = null;
    var fontReadyCancelled = false;
    var contentReadyListener = null;

    if (document.fonts && document.fonts.ready && typeof document.fonts.ready.then === 'function') {
      document.fonts.ready.then(function () {
        if (!fontReadyCancelled && !finished && (screen.getAttribute('data-boot-stage') === '1' || screen.getAttribute('data-boot-stage') === '2')) {
          measureSymbolCenterShift(lockupEl, wordmarkEl);
        }
      }).catch(function () {});
    }

    function onWindowResize() {
      if (!finished && (screen.getAttribute('data-boot-stage') === '1' || screen.getAttribute('data-boot-stage') === '2')) {
        measureSymbolCenterShift(lockupEl, wordmarkEl);
      }
    }
    window.addEventListener('resize', onWindowResize, { passive: true });

    function setStage(nextStage) {
      if (finished) return;
      screen.setAttribute('data-boot-stage', String(nextStage));
      if (!statusEl) return;
      if (nextStage === 1) statusEl.textContent = 'Entering GEEOOH…';
      else if (nextStage === 2) statusEl.textContent = 'Forming GEEOOH symbol…';
      else if (nextStage === 3) statusEl.textContent = 'GEEOOH';
      else if (nextStage === 4) statusEl.textContent = 'Welcome to GEEOOH.';
    }

    function unlockAllSvgClips() {
      if (!svgEl || !svgEl.querySelectorAll) return;
      try {
        var polys = svgEl.querySelectorAll('clipPath polygon');
        for (var i = 0; i < polys.length; i++) {
          polys[i].setAttribute('transform', 'translate(0, 0)');
        }
        var frags = svgEl.querySelectorAll('.boot-frag');
        for (var j = 0; j < frags.length; j++) {
          frags[j].removeAttribute('clip-path');
        }
      } catch (_) {}
    }

    function handleMilestone(key) {
      if (finished) return;
      if (key === 'stage:1') setStage(1);
      else if (key === 'stage:2') setStage(2);
      else if (key === 'phase:core') screen.setAttribute('data-boot-core', 'ready');
      else if (key === 'phase:orbit') screen.setAttribute('data-boot-orbit', 'ready');
      else if (key === 'stage:3') setStage(3);
      else if (key === 'stage:4') {
        unlockAllSvgClips();
        setStage(4);
      } else if (key === 'phase:reveal') {
        waitForWebsiteReadyThenReveal();
      }
    }

    function cleanupResources() {
      fontReadyCancelled = true;
      window.removeEventListener('resize', onWindowResize);
      if (contentReadyListener) {
        window.removeEventListener('content-loaded', contentReadyListener);
        window.removeEventListener('load', contentReadyListener);
        contentReadyListener = null;
      }
      if (fallbackRafId) {
        cancelAnimationFrame(fallbackRafId);
        fallbackRafId = null;
      }
      if (readyWaitTimer) {
        clearTimeout(readyWaitTimer);
        readyWaitTimer = null;
      }
      if (revealTimer) {
        clearTimeout(revealTimer);
        revealTimer = null;
      }
      if (failsafeTimer) {
        clearTimeout(failsafeTimer);
        failsafeTimer = null;
      }
      if (engine2d) {
        try { engine2d.destroy(); } catch (_) {}
        engine2d = null;
      }
    }

    function finalizeDismiss() {
      markBootCompleted();
      cleanupResources();
      activeCleanup = null;

      root.classList.remove('geeooh-boot-pending', 'geeooh-boot-refresh');
      root.classList.add('geeooh-boot-done');
      if (document.body) {
        document.body.classList.remove('boot-active');
      }
      if (screen && screen.parentNode) {
        screen.parentNode.removeChild(screen);
      }

      window.__geeoohBootDone = true;
      window.dispatchEvent(new CustomEvent('boot-complete', { detail: { replay: isReplay, mode: bootMode } }));
      scrollToHashIfNeeded();
    }

    function waitForWebsiteReadyThenReveal() {
      if (finished || revealStarted) return;
      if (isDestinationReady(isReplay)) {
        beginRevealAndUnmount(false);
        return;
      }

      var statusEl = document.getElementById('powerupStatus');
      var recoveryEl = document.getElementById('powerupRecovery');
      var retryBtn = document.getElementById('powerupRetryBtn');
      var continueBtn = document.getElementById('powerupContinueBtn');

      if (statusEl) {
        statusEl.textContent = 'Loading portfolio content…';
        statusEl.hidden = false;
        requestAnimationFrame(function () { statusEl.classList.add('is-visible'); });
      }

      contentReadyListener = function () {
        if (isDestinationReady(isReplay)) {
          beginRevealAndUnmount(false);
        }
      };
      window.addEventListener('geeooh:critical-ready', contentReadyListener);
      window.addEventListener('content-loaded', contentReadyListener);
      window.addEventListener('load', contentReadyListener);

      var showRecoveryControls = function () {
        if (finished || revealStarted) return;
        if (isDestinationReady(isReplay)) {
          beginRevealAndUnmount(false);
          return;
        }
        if (statusEl) statusEl.textContent = 'Almost there…';
        if (recoveryEl) recoveryEl.hidden = false;
      };

      if (retryBtn && !retryBtn.dataset.bound) {
        retryBtn.dataset.bound = '1';
        retryBtn.addEventListener('click', function () {
          if (recoveryEl) recoveryEl.hidden = true;
          if (statusEl) statusEl.textContent = 'Retrying content load…';
          if (window.portfolioApp && typeof window.portfolioApp.retryCriticalLoad === 'function') {
            window.portfolioApp.retryCriticalLoad().catch(function () {});
          }
          clearTimeout(readyWaitTimer);
          readyWaitTimer = setTimeout(showRecoveryControls, 3500);
        });
      }

      if (continueBtn && !continueBtn.dataset.bound) {
        continueBtn.dataset.bound = '1';
        continueBtn.addEventListener('click', function () {
          if (window.portfolioApp && typeof window.portfolioApp.ensureCriticalHydrated === 'function') {
            window.portfolioApp.ensureCriticalHydrated();
          }
          beginRevealAndUnmount(false);
        });
      }

      readyWaitTimer = setTimeout(showRecoveryControls, 3200);
    }

    function beginRevealAndUnmount(immediate) {
      if (finished || revealStarted) return;
      revealStarted = true;
      finished = true;

      if (contentReadyListener) {
        window.removeEventListener('geeooh:critical-ready', contentReadyListener);
        window.removeEventListener('content-loaded', contentReadyListener);
        window.removeEventListener('load', contentReadyListener);
        contentReadyListener = null;
      }
      if (readyWaitTimer) {
        clearTimeout(readyWaitTimer);
        readyWaitTimer = null;
      }
      if (fallbackRafId) {
        cancelAnimationFrame(fallbackRafId);
        fallbackRafId = null;
      }
      if (failsafeTimer) {
        clearTimeout(failsafeTimer);
        failsafeTimer = null;
      }

      if (!isReplay && window.portfolioApp && typeof window.portfolioApp.ensureCriticalHydrated === 'function') {
        window.portfolioApp.ensureCriticalHydrated();
      }

      unlockAllSvgClips();
      screen.setAttribute('data-boot-stage', '4');
      screen.setAttribute('data-boot-core', 'ready');
      screen.setAttribute('data-boot-orbit', 'ready');

      if (immediate || reducedMotion) {
        screen.classList.add('stage-reveal');
        if (reducedMotion) {
          root.classList.remove('geeooh-boot-pending', 'geeooh-boot-refresh');
          revealTimer = setTimeout(finalizeDismiss, 180);
        } else {
          finalizeDismiss();
        }
        return;
      }

      root.classList.remove('geeooh-boot-pending');
      if (document.body) {
        document.body.classList.remove('boot-active');
      }

      var dissolveMs = isRefresh ? 300 : 380;
      requestAnimationFrame(function () {
        if (!screen.parentNode) return;
        screen.classList.add('stage-reveal');
        revealTimer = setTimeout(finalizeDismiss, dissolveMs);
      });
    }

    activeCleanup = cleanupResources;

    // Controlled safety ceiling so boot never traps visitors indefinitely; ensures critical fallback is hydrated before reveal
    var safetyMs = reducedMotion ? 800 : (isRefresh ? 2600 : 8800);
    failsafeTimer = setTimeout(function () {
      if (!finished) {
        if (window.portfolioApp && typeof window.portfolioApp.ensureCriticalHydrated === 'function') {
          window.portfolioApp.ensureCriticalHydrated();
        }
        beginRevealAndUnmount(false);
      }
    }, safetyMs);

    if (reducedMotion) {
      unlockAllSvgClips();
      setStage(4);
      screen.setAttribute('data-boot-core', 'ready');
      screen.setAttribute('data-boot-orbit', 'ready');
      revealTimer = setTimeout(function () {
        beginRevealAndUnmount(true);
      }, 220);
      return;
    }

    if (window.GeeoohPowerUpEngine && canvas2d) {
      try {
        engine2d = window.GeeoohPowerUpEngine.create(canvas2d);
      } catch (_) {
        engine2d = null;
      }
    }

    if (engine2d) {
      engine2d.start({
        mode: bootMode,
        reducedMotion: false,
        svgEl: svgEl,
        wordmarkEl: wordmarkEl,
        onMilestone: handleMilestone
      });
      return;
    }

    // Fallback rAF timeline if Canvas 2D context is unavailable
    var fallbackElapsed = 0;
    var fallbackLast = 0;
    var sent = {};
    var tStage2 = isRefresh ? 130 : 180;
    var tCore = isRefresh ? 110 : 150;
    var tOrbit = isRefresh ? 250 : 380;
    var tStage3 = isRefresh ? 480 : 760;
    var tStage4 = isRefresh ? 640 : 980;
    var tReveal = isRefresh ? 760 : 1120;

    handleMilestone('stage:1');
    function fallbackTick(now) {
      if (finished) return;
      if (document.hidden) {
        fallbackLast = now;
        fallbackRafId = requestAnimationFrame(fallbackTick);
        return;
      }
      if (!fallbackLast) fallbackLast = now;
      fallbackElapsed += Math.min(48, Math.max(8, now - fallbackLast));
      fallbackLast = now;

      if (fallbackElapsed >= tStage2 && !sent.s2) { sent.s2 = true; handleMilestone('stage:2'); }
      if (fallbackElapsed >= tCore && !sent.core) { sent.core = true; handleMilestone('phase:core'); }
      if (fallbackElapsed >= tOrbit && !sent.orbit) { sent.orbit = true; handleMilestone('phase:orbit'); }
      if (fallbackElapsed >= tStage3 && !sent.s3) { sent.s3 = true; unlockAllSvgClips(); handleMilestone('stage:3'); }
      if (fallbackElapsed >= tStage4 && !sent.s4) { sent.s4 = true; handleMilestone('stage:4'); }
      if (fallbackElapsed >= tReveal && !sent.rev) {
        sent.rev = true;
        handleMilestone('phase:reveal');
        return;
      }
      fallbackRafId = requestAnimationFrame(fallbackTick);
    }
    fallbackRafId = requestAnimationFrame(fallbackTick);
  }

  window.GeeoohPowerUp = {
    replay: function () {
      runBootSequence({ isReplay: true, mode: 'initial' });
    }
  };

  onReady(function () {
    if (hasBootStarted) return;
    hasBootStarted = true;

    if (isReplayRequested()) {
      stripReplayParamFromUrl();
      runBootSequence({ isReplay: true, mode: 'initial' });
      return;
    }

    var navType = getNavType();
    var reducedMotion = window.matchMedia &&
      window.matchMedia('(prefers-reduced-motion: reduce)').matches;

    if (navType === 'back_forward' || navType === 'reload') {
      markBootCompleted();
      revealImmediatelyWithoutBoot({ navType: navType });
      return;
    }

    // Standard navigation: skip on internal navigation or already-completed session or direct section hash jump
    var isInternal = false;
    try {
      isInternal = Boolean(window.sessionStorage.getItem('geeooh_internal_nav_v1'));
      window.sessionStorage.removeItem('geeooh_internal_nav_v1');
    } catch (_) {}

    if (hasCompletedBoot() || isInternal) {
      markBootCompleted();
      revealImmediatelyWithoutBoot({ skippedBySession: true, internalNav: isInternal });
      return;
    }

    runBootSequence({ isReplay: false, mode: 'initial' });
  });

  window.addEventListener('pageshow', function (ev) {
    var navType = getNavType();
    if ((ev && ev.persisted) || navType === 'back_forward') {
      if (hasCompletedBoot() || window.__geeoohBootDone || navType === 'back_forward') {
        revealImmediatelyWithoutBoot({ persisted: Boolean(ev && ev.persisted), navType: navType });
      }
    }
  });
})(window, document);
