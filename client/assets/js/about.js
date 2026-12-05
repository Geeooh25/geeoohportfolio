// ===== ABOUT NARRATIVE CONTROLLER =====
(function () {
  'use strict';

  function initAbout() {
    const wrapper = document.getElementById('aboutImageWrapper');
    const reveal = document.getElementById('aboutImageReveal');
    const phases = Array.from(document.querySelectorAll('.about-phase'));
    const signatureLine = document.getElementById('aboutSignatureLine');

    if (wrapper && reveal) {
      const showHoverQuote = () => {
        reveal.textContent =
          reveal.dataset.hoverQuote ||
          'Crafting high-fidelity real-time interfaces & resilient systems.';
        reveal.style.color = 'var(--accent-primary)';
        reveal.classList.add('show');
      };

      const hideHoverQuote = () => {
        reveal.textContent =
          reveal.dataset.workspaceCaption || "Geeooh's workspace.";
        reveal.style.color = '';
        reveal.classList.remove('show');
      };

      wrapper.addEventListener('mouseenter', showHoverQuote);
      wrapper.addEventListener('mouseleave', hideHoverQuote);
      wrapper.addEventListener('click', () => {
        if (reveal.classList.contains('show')) hideHoverQuote();
        else showHoverQuote();
      });
    }

    if (!phases.length && !signatureLine) return;

    function updateAboutNarrative() {
      const vh = window.innerHeight || document.documentElement.clientHeight || 800;
      const focusLine = vh * 0.45;
      let activePhase = 1;
      let bestDistance = Infinity;

      phases.forEach((phaseEl, idx) => {
        const rect = phaseEl.getBoundingClientRect();
        if (rect.top <= vh * 0.92) {
          phaseEl.classList.add('visible');
        }
        const center = rect.top + rect.height / 2;
        const dist = Math.abs(center - focusLine);
        if (rect.top < vh * 0.85 && rect.bottom > 0 && dist < bestDistance) {
          bestDistance = dist;
          const parsed = parseInt(phaseEl.getAttribute('data-phase') || String(idx + 1), 10);
          activePhase = isNaN(parsed) ? idx + 1 : parsed;
        }
      });

      let signatureVisible = false;
      if (signatureLine) {
        const sigRect = signatureLine.getBoundingClientRect();
        if (sigRect.top <= vh * 0.95) {
          signatureLine.classList.add('visible');
          signatureVisible = true;
        }
      }

      if (wrapper) {
        wrapper.setAttribute('data-phase', String(activePhase));
        wrapper.classList.toggle('phase-4-active', activePhase >= 4 || signatureVisible);
      }
    }

    if ('IntersectionObserver' in window) {
      const io = new IntersectionObserver(
        (entries) => {
          entries.forEach((entry) => {
            if (entry.isIntersecting) {
              entry.target.classList.add('visible');
            }
          });
          updateAboutNarrative();
        },
        { threshold: 0.12, rootMargin: '0px 0px -40px 0px' }
      );

      phases.forEach((p) => io.observe(p));
      if (signatureLine) io.observe(signatureLine);
    } else {
      phases.forEach((p) => p.classList.add('visible'));
      if (signatureLine) signatureLine.classList.add('visible');
    }

    let ticking = false;
    const onScroll = () => {
      if (ticking) return;
      ticking = true;
      requestAnimationFrame(() => {
        updateAboutNarrative();
        ticking = false;
      });
    };

    window.addEventListener('scroll', onScroll, { passive: true });
    window.addEventListener('resize', updateAboutNarrative, { passive: true });
    window.addEventListener('boot-complete', updateAboutNarrative);
    updateAboutNarrative();
  }

  if (document.readyState !== 'loading') initAbout();
  else document.addEventListener('DOMContentLoaded', initAbout);
})();
