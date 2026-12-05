// ===== GEEOOH OS INTERFACE WIDGET & INTERACTIVE KERNEL OVERLAY =====
(function () {
  'use strict';

  function buildModal() {
    let modal = document.getElementById('geeoohOsModal');
    if (modal) return modal;

    modal = document.createElement('div');
    modal.id = 'geeoohOsModal';
    modal.className = 'geeooh-os-overlay';
    modal.setAttribute('role', 'dialog');
    modal.setAttribute('aria-modal', 'true');
    modal.setAttribute('aria-label', 'GEEOOH.OS Runtime Inspector');
    modal.innerHTML = `
      <div class="os-ambient" aria-hidden="true">
        <div class="os-orb os-orb-1"></div>
        <div class="os-orb os-orb-2"></div>
      </div>
      <div class="os-container">
        <div class="os-topbar">
          <div class="os-topbar-left">
            <div class="os-topbar-icon">G</div>
            <div class="os-topbar-info">
              <div class="os-system-name">GEEOOH.OS v2.4</div>
              <div class="os-system-status">Kernel Online · Lagos, NG</div>
            </div>
          </div>
          <div class="os-topbar-right">ESC to close</div>
        </div>

        <div class="os-main">
          <div class="os-code-panel">
            <div class="os-code-line os-delay-1"><span class="os-kw">const</span> <span class="os-var">engineer</span> = {</div>
            <div class="os-code-line os-delay-2">&nbsp;&nbsp;name: <span class="os-str">"Ganiyu Usman (GEEOOH)"</span>,</div>
            <div class="os-code-line os-delay-3">&nbsp;&nbsp;role: <span class="os-str">"Fullstack & Real-Time Engineer"</span>,</div>
            <div class="os-code-line os-delay-4">&nbsp;&nbsp;stack: [<span class="os-str">"React"</span>, <span class="os-str">"TypeScript"</span>, <span class="os-str">"Node.js"</span>, <span class="os-str">"Socket.IO"</span>],</div>
            <div class="os-code-line os-delay-5">&nbsp;&nbsp;craftLatencyBudgetMs: <span class="os-num">200</span>,</div>
            <div class="os-code-line os-delay-6">&nbsp;&nbsp;handoverProtocol: <span class="os-str">"Privacy-First AI → Human"</span>,</div>
            <div class="os-code-line os-delay-7">&nbsp;&nbsp;status: <span class="os-str">"Available for high-impact builds"</span></div>
            <div class="os-code-line os-delay-8">};</div>
          </div>

          <div class="os-modules">
            <div class="os-module os-delay-10">
              <div class="os-module-icon">🚀</div>
              <div class="os-module-value" id="osProjectsCount">3+</div>
              <div class="os-module-label">Featured Builds</div>
            </div>
            <div class="os-module os-delay-11">
              <div class="os-module-icon">⚡</div>
              <div class="os-module-value" id="osSkillsCount">9+</div>
              <div class="os-module-label">Core Stack</div>
            </div>
            <div class="os-module os-delay-12">
              <div class="os-module-icon">✍️</div>
              <div class="os-module-value" id="osBlogsCount">2+</div>
              <div class="os-module-label">Journal Notes</div>
            </div>
            <div class="os-module os-delay-13">
              <div class="os-module-icon">🔒</div>
              <div class="os-module-value">24/7</div>
              <div class="os-module-label">Live Handover</div>
            </div>
          </div>
        </div>

        <div class="os-return" id="osReturnBtn" role="button" tabindex="0">
          ← Return to Portfolio
        </div>
      </div>
    `;
    document.body.appendChild(modal);
    return modal;
  }

  function syncModuleCounts() {
    const app = window.portfolioApp;
    if (!app) return;
    const projEl = document.getElementById('osProjectsCount');
    const skillEl = document.getElementById('osSkillsCount');
    const blogEl = document.getElementById('osBlogsCount');
    if (projEl && Array.isArray(app.projects) && app.projects.length) {
      projEl.textContent = app.projects.length + '+';
    }
    if (skillEl && Array.isArray(app.skills) && app.skills.length) {
      skillEl.textContent = app.skills.length + '+';
    }
    if (blogEl && Array.isArray(app.blogs) && app.blogs.length) {
      blogEl.textContent = app.blogs.length + '+';
    }
  }

  function initGeeoohOs() {
    const el = document.getElementById('geeoohOs');
    if (!el) return;

    el.innerHTML = `
      <div class="os-inline-bar">
        <span class="os-inline-dot" aria-hidden="true"></span>
        <span class="os-inline-ver">GEEOOH_OS v2.4</span>
        <span class="os-inline-sep" aria-hidden="true">|</span>
        <span class="os-inline-status">Socket.io Real-time Active</span>
        <span class="os-inline-sep" aria-hidden="true">|</span>
        <button type="button" class="os-inline-launch" id="osLaunchBtn">
          <span>Inspect OS</span>
        </button>
        <button type="button" class="os-inline-replay" id="osReplayIntroBtn" title="Replay GEEOOH Power-Up Intro">
          <span>↻ Replay Intro</span>
        </button>
      </div>
    `;

    const modal = buildModal();
    const launchBtn = document.getElementById('osLaunchBtn');
    const replayBtn = document.getElementById('osReplayIntroBtn');
    const returnBtn = document.getElementById('osReturnBtn');
    const heroContent = document.querySelector('.hero-content');

    function openOs() {
      syncModuleCounts();
      modal.classList.add('active');
      if (heroContent) heroContent.classList.add('os-dimmed');
      document.body.style.overflow = 'hidden';
    }

    function closeOs() {
      modal.classList.remove('active');
      if (heroContent) heroContent.classList.remove('os-dimmed');
      document.body.style.overflow = '';
    }

    if (launchBtn) launchBtn.addEventListener('click', openOs);
    if (replayBtn) {
      replayBtn.addEventListener('click', () => {
        if (window.GeeoohPowerUp && typeof window.GeeoohPowerUp.replay === 'function') {
          window.GeeoohPowerUp.replay();
        }
      });
    }
    if (returnBtn) {
      returnBtn.addEventListener('click', closeOs);
      returnBtn.addEventListener('keydown', (e) => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          closeOs();
        }
      });
    }
    modal.addEventListener('click', (e) => {
      if (e.target === modal) closeOs();
    });
    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape' && modal.classList.contains('active')) closeOs();
    });

    window.addEventListener('content-loaded', syncModuleCounts);
  }

  if (document.readyState !== 'loading') initGeeoohOs();
  else document.addEventListener('DOMContentLoaded', initGeeoohOs);
})();
