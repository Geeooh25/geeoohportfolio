// ===== SCROLL PROGRESS & REVEAL ANIMATIONS =====
(function () {
  'use strict';

  const REVEAL_SELECTOR = '.reveal, .reveal-left, .reveal-right, .reveal-scale';
  let observer = null;

  function updateScrollProgress() {
    const bar = document.getElementById('scrollProgress');
    if (!bar) return;
    const totalHeight = document.documentElement.scrollHeight - window.innerHeight;
    if (totalHeight > 0) {
      const progress = (window.scrollY / totalHeight) * 100;
      bar.style.width = Math.min(100, Math.max(0, progress)) + '%';
    } else {
      bar.style.width = '0%';
    }
  }

  function isNearViewport(el, thresholdFactor = 0.96) {
    if (!el || !el.getBoundingClientRect) return false;
    const rect = el.getBoundingClientRect();
    const vh = window.innerHeight || document.documentElement.clientHeight || 800;
    return rect.height > 0 && rect.top <= vh * thresholdFactor && rect.bottom >= -120;
  }

  function revealElement(el) {
    if (!el || el.classList.contains('revealed')) return;
    el.classList.add('revealed');
    if (observer) observer.unobserve(el);
  }

  function sweepHorizontalGalleries() {
    const gallery = document.getElementById('projectGallery');
    const projectsSec = document.getElementById('projects');
    if (gallery && projectsSec && isNearViewport(projectsSec, 1.05)) {
      gallery.querySelectorAll('.gallery-card.reveal').forEach(revealElement);
    }

    const ghStats = document.getElementById('githubStats');
    if (ghStats && !ghStats.hidden && isNearViewport(ghStats, 1.05)) {
      ghStats.querySelectorAll('.stat-card.reveal').forEach(revealElement);
    }
  }

  function sweepReveals() {
    const reduced = window.matchMedia &&
      window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    const nodes = document.querySelectorAll(REVEAL_SELECTOR);

    nodes.forEach((el) => {
      if (el.classList.contains('revealed')) return;
      if (reduced || isNearViewport(el, 0.98)) {
        revealElement(el);
      } else if (observer) {
        observer.observe(el);
      }
    });

    sweepHorizontalGalleries();
  }

  function initAnimations() {
    updateScrollProgress();

    if ('IntersectionObserver' in window) {
      observer = new IntersectionObserver(
        (entries) => {
          entries.forEach((entry) => {
            if (entry.isIntersecting) {
              revealElement(entry.target);
            }
          });
          sweepHorizontalGalleries();
        },
        { threshold: 0.05, rootMargin: '0px 0px -20px 0px' }
      );
    }

    sweepReveals();

    if ('MutationObserver' in window) {
      const mainRoot = document.getElementById('main') || document.body;
      if (mainRoot) {
        const mo = new MutationObserver(() => {
          sweepReveals();
        });
        mo.observe(mainRoot, { childList: true, subtree: true });
      }
    }
  }

  window.refreshScrollReveals = sweepReveals;

  window.addEventListener(
    'scroll',
    () => {
      updateScrollProgress();
      sweepReveals();
    },
    { passive: true }
  );

  window.addEventListener('resize', () => {
    updateScrollProgress();
    sweepReveals();
  }, { passive: true });

  window.addEventListener('content-loaded', () => {
    setTimeout(sweepReveals, 30);
    setTimeout(sweepReveals, 350);
  });

  window.addEventListener('boot-complete', () => {
    setTimeout(sweepReveals, 30);
  });

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', initAnimations);
  } else {
    initAnimations();
  }
})();
