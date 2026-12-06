// ===== PROJECT DETAIL — CINEMATIC CASE STUDY v3.0 =====
// Architecture: Component-based, XSS-safe, IntersectionObserver-driven

(function () {
  'use strict';

  // ===== UTILITIES =====
  function escapeHTML(str) {
    if (!str && str !== 0) return '';
    const div = document.createElement('div');
    div.textContent = String(str);
    return div.innerHTML;
  }

  function safeHTML(str) {
    return escapeHTML(str);
  }

  function safeUrl(raw) {
    const val = String(raw || '').trim();
    if (!val || val === '#') return '';
    if (val.startsWith('/')) return val;
    try {
      const parsed = new URL(val, window.location.origin);
      if (parsed.protocol === 'http:' || parsed.protocol === 'https:') {
        return parsed.href;
      }
    } catch (_) {}
    return '';
  }

  function resolveSlug() {
    const params = new URLSearchParams(window.location.search);
    if (params.get('slug')) return params.get('slug');
    const pathMatch = window.location.pathname.match(/\/projects\/([^/?#]+)/);
    return pathMatch ? decodeURIComponent(pathMatch[1]) : '';
  }

  function getTimelineInfo(p) {
    if (!p) return { duration: '', status: '' };
    if (p.timeline && typeof p.timeline === 'object') {
      return {
        duration: String(p.timeline.duration || p.duration || '').trim(),
        status: String(p.timeline.status || '').trim()
      };
    }
    return {
      duration: String(p.timeline || p.duration || '').trim(),
      status: ''
    };
  }

  function calculateReadingTime(project) {
    let words = 0;
    const fields = ['description', 'longDescription', 'purpose', 'inspiration', 'personalNote'];
    fields.forEach((f) => {
      if (project[f]) words += String(project[f]).trim().split(/\s+/).filter(Boolean).length;
    });
    if (Array.isArray(project.contributions)) {
      project.contributions.forEach((c) => {
        if (c) words += String(c).split(/\s+/).length;
      });
    }
    if (Array.isArray(project.challenges)) {
      project.challenges.forEach((c) => {
        if (c.problem || c.challenge) words += String(c.problem || c.challenge).split(/\s+/).length;
        if (c.solution) words += String(c.solution).split(/\s+/).length;
      });
    }
    if (Array.isArray(project.timelineSteps)) {
      project.timelineSteps.forEach((s) => {
        if (s.description) words += String(s.description).split(/\s+/).length;
      });
    }
    const impact = project.impact || project.results;
    if (impact && impact.summary) words += String(impact.summary).split(/\s+/).length;
    if (project.clientFeedback && project.clientFeedback.quote) {
      words += String(project.clientFeedback.quote).split(/\s+/).length;
    }
    return Math.max(1, Math.ceil(words / 200));
  }

  function renderFeatureIcon(icon) {
    const val = String(icon || '').trim();
    if (!val) return '✅';
    if (/^[a-z0-9_]+$/.test(val)) {
      return `<span class="material-symbols-outlined">${safeHTML(val)}</span>`;
    }
    return safeHTML(val);
  }

  function showCopyToast(msg) {
    const t = document.getElementById('copyToast');
    if (!t) return;
    t.textContent = msg || '✓ Link copied!';
    t.classList.add('show');
    clearTimeout(t._hideTimer);
    t._hideTimer = setTimeout(() => {
      t.classList.remove('show');
    }, 2200);
  }

  // ===== STATE =====
  let currentLightboxImages = [];
  let currentLightboxIndex = 0;
  let lightboxInitialized = false;
  let revealObserver = null;

  // ===== NAVIGATION =====
  const hb = document.getElementById('hamburgerBtn');
  const nb = document.getElementById('navbar');
  const ol = document.getElementById('overlay');

  function setMobileMenu(open) {
    if (!hb || !nb) return;
    const isOpen = open !== undefined ? open : !nb.classList.contains('open');
    hb.classList.toggle('active', isOpen);
    nb.classList.toggle('open', isOpen);
    hb.setAttribute('aria-expanded', String(isOpen));
    if (ol) ol.classList.toggle('active', isOpen);
  }

  if (hb) {
    hb.addEventListener('click', () => setMobileMenu());
  }
  if (ol) {
    ol.addEventListener('click', () => setMobileMenu(false));
  }
  if (nb) {
    nb.querySelectorAll('.nav-link').forEach((link) => {
      link.addEventListener('click', () => setMobileMenu(false));
    });
  }

  // ===== SCROLL PROGRESS & TOC HIGHLIGHT =====
  function updateTocHighlight() {
    const links = Array.from(document.querySelectorAll('#pdToc .pd-toc-link')).filter(
      (link) => link.style.display !== 'none'
    );
    if (!links.length) return;
    const scrollPos = window.scrollY + 140;
    let activeHref = links[0].getAttribute('href');
    links.forEach((link) => {
      const target = document.querySelector(link.getAttribute('href'));
      if (target) {
        const top = target.offsetTop;
        const bottom = top + target.offsetHeight;
        if (scrollPos >= top && scrollPos < bottom) {
          activeHref = link.getAttribute('href');
        }
      }
    });
    links.forEach((link) => {
      link.classList.toggle('active', link.getAttribute('href') === activeHref);
    });
  }

  function syncScrollIndicators() {
    const docHeight = document.documentElement.scrollHeight - window.innerHeight;
    const pct = docHeight > 0 ? Math.min(100, Math.max(0, (window.scrollY / docHeight) * 100)) : 0;
    const bar = document.getElementById('scrollProgress');
    if (bar) bar.style.width = pct + '%';
    const pdBar = document.getElementById('pdProgress');
    if (pdBar) pdBar.style.width = pct + '%';
    const btt = document.getElementById('backToTop');
    if (btt) btt.classList.toggle('visible', window.scrollY > 500);
    updateTocHighlight();
  }

  window.addEventListener('scroll', syncScrollIndicators, { passive: true });

  const backToTopBtn = document.getElementById('backToTop');
  if (backToTopBtn) {
    backToTopBtn.addEventListener('click', () => {
      window.scrollTo({ top: 0, behavior: 'smooth' });
    });
  }

  // ===== TOC BINDING & MOBILE TOGGLE =====
  function setupToc(project) {
    const tocNav = document.getElementById('pdToc');
    if (!tocNav) return;

    const tocInner = tocNav.querySelector('.pd-toc-inner');
    if (tocInner && !tocNav.querySelector('.pd-toc-mobile-toggle')) {
      const tocToggle = document.createElement('button');
      tocToggle.type = 'button';
      tocToggle.className = 'pd-toc-mobile-toggle';
      tocToggle.setAttribute('aria-label', 'Sections');
      tocToggle.setAttribute('aria-expanded', 'false');
      tocToggle.innerHTML = '☰ Sections';
      tocToggle.addEventListener('click', function () {
        const isOpen = tocInner.classList.toggle('open');
        tocToggle.setAttribute('aria-expanded', String(isOpen));
      });
      tocNav.insertBefore(tocToggle, tocNav.firstChild);
    }

    const links = tocNav.querySelectorAll('.pd-toc-link, .pd-toc-cta');
    links.forEach((link) => {
      const href = link.getAttribute('href') || '';
      if (href.startsWith('#')) {
        const targetExists = Boolean(document.querySelector(href));
        if (link.classList.contains('pd-toc-link')) {
          // Keep #overview visible if hero/overview exists, otherwise match rendered sections
          link.style.display = targetExists ? '' : 'none';
        }
      }
      if (link.dataset.tocBound === 'true') return;
      link.dataset.tocBound = 'true';
      link.addEventListener('click', function (e) {
        const targetHref = this.getAttribute('href') || '';
        const target = targetHref.startsWith('#') ? document.querySelector(targetHref) : null;
        if (target) {
          e.preventDefault();
          window.scrollTo({ top: Math.max(0, target.offsetTop - 120), behavior: 'smooth' });
          if (tocInner) tocInner.classList.remove('open');
          const toggle = tocNav.querySelector('.pd-toc-mobile-toggle');
          if (toggle) toggle.setAttribute('aria-expanded', 'false');
        }
      });
    });

    // If project is missing Overview section (#overview), point Overview link to hero
    const overviewLink = tocNav.querySelector('a[href="#overview"]');
    if (overviewLink && !document.getElementById('overview') && document.querySelector('.pd-hero')) {
      overviewLink.style.display = '';
      overviewLink.setAttribute('href', '#pd-hero-section');
    }

    updateTocHighlight();
  }

  // ===== INTERSECTION OBSERVER =====
  function initRevealObserver() {
    if (revealObserver) revealObserver.disconnect();
    const targets = Array.from(document.querySelectorAll('.pd-reveal, .pd-stat-item'));
    if (!targets.length) return;

    if (!('IntersectionObserver' in window) || window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
      targets.forEach((el) => el.classList.add('visible'));
      return;
    }

    revealObserver = new IntersectionObserver(
      function (entries) {
        entries.forEach(function (entry) {
          if (entry.isIntersecting) {
            entry.target.classList.add('visible');
            revealObserver.unobserve(entry.target);
          }
        });
      },
      { threshold: 0.08, rootMargin: '0px 0px -30px 0px' }
    );

    targets.forEach(function (el) {
      const rect = el.getBoundingClientRect();
      if (rect.top < window.innerHeight * 0.95) {
        el.classList.add('visible');
      } else {
        revealObserver.observe(el);
      }
    });
  }

  // ===== SKELETON LOADING =====
  function showSkeleton() {
    return `
      <div class="pd-skeleton-hero">
        <div class="pd-skeleton-line pd-skeleton-title"></div>
        <div class="pd-skeleton-line pd-skeleton-subtitle"></div>
        <div class="pd-skeleton-line pd-skeleton-btn"></div>
      </div>
      <div class="pd-skeleton-stats">
        ${Array(4).fill('<div class="pd-skeleton-stat"></div>').join('')}
      </div>
      <div class="pd-skeleton-content">
        ${Array(3)
          .fill('<div class="pd-skeleton-block"><div class="pd-skeleton-line w-30"></div><div class="pd-skeleton-line w-100"></div><div class="pd-skeleton-line w-80"></div></div>')
          .join('')}
      </div>
    `;
  }

  // ===== ERROR STATES =====
  function renderError(title, message, showRetry) {
    return `
      <section class="pd-error">
        <div class="pd-error-inner">
          <div class="pd-error-icon">${title === '404' ? '🔍' : '📡'}</div>
          <h2 class="pd-error-title">${safeHTML(title)}</h2>
          <p class="pd-error-message">${safeHTML(message)}</p>
          <div class="pd-error-actions">
            <a href="/projects.html" class="pd-btn pd-btn-primary">← Back to Projects</a>
            ${showRetry ? '<button type="button" class="pd-btn pd-btn-outline" id="pdRetryBtn">🔄 Try Again</button>' : ''}
          </div>
        </div>
      </section>
    `;
  }

  // ===== COMPONENTS =====
  function renderHero(p) {
    const imgs = Array.isArray(p.images) ? p.images.filter((i) => i && safeUrl(i.url)) : [];
    const heroImg = imgs.length > 0 ? imgs.find((i) => i.isHero) || imgs[0] : null;
    const heroUrl = heroImg ? safeUrl(heroImg.url) : `/og-image/project/${encodeURIComponent(p.slug)}.svg`;
    const readingTime = calculateReadingTime(p);
    const tl = getTimelineInfo(p);
    const liveHref = safeUrl(p.links && p.links.live);
    const githubHref = safeUrl(p.links && p.links.github);
    const starsLabel = p.stats && p.stats.stars ? `${p.stats.stars} stars` : 'Featured';

    return `
      <section class="pd-hero" id="pd-hero-section" aria-labelledby="pd-hero-title">
        <div class="pd-hero-ambient" aria-hidden="true">
          <div class="pd-hero-glow orange"></div>
          <div class="pd-hero-glow purple"></div>
          <div class="pd-hero-grid"></div>
        </div>
        <div class="pd-hero-inner">
          <div class="pd-hero-text">
            <a href="/projects.html" class="pd-back">← Back to Projects</a>
            <div class="pd-category-badge">${safeHTML(p.category || 'Project')}</div>
            <div class="pd-tldr">
              <div class="pd-tldr-item"><span class="pd-tldr-icon">📅</span> ${safeHTML(tl.duration || 'Recent')}</div>
              <div class="pd-tldr-item"><span class="pd-tldr-icon">⭐</span> ${safeHTML(starsLabel)}</div>
              <div class="pd-tldr-item"><span class="pd-tldr-icon">🟢</span> ${safeHTML(tl.status || 'Completed')}</div>
              <div class="pd-tldr-item"><span class="pd-tldr-icon">📖</span> ${readingTime} min read</div>
            </div>
            <h1 class="pd-title" id="pd-hero-title">${safeHTML(p.title)}</h1>
            <p class="pd-subtitle">${safeHTML(p.description || '')}</p>
            ${p.personalNote ? `<p class="pd-personal-note">"${safeHTML(p.personalNote)}"</p>` : ''}
            <div class="pd-hero-actions">
              ${liveHref ? `<a href="${safeHTML(liveHref)}" target="_blank" rel="noopener noreferrer" class="pd-btn pd-btn-primary">🚀 Live Demo</a>` : ''}
              ${githubHref ? `<a href="${safeHTML(githubHref)}" target="_blank" rel="noopener noreferrer" class="pd-btn pd-btn-outline">📂 Source Code</a>` : ''}
            </div>
          </div>
          ${
            heroUrl
              ? `
          <div class="pd-hero-image-wrap">
            <div class="pd-hero-image-glow" aria-hidden="true"></div>
            <img src="${safeHTML(heroUrl)}" alt="${safeHTML(p.title)}" class="pd-hero-image" loading="eager" decoding="async" />
          </div>`
              : ''
          }
        </div>
      </section>
    `;
  }

  function renderStats(p) {
    const tl = getTimelineInfo(p);
    return `
      <section class="pd-stats-strip" aria-label="Project statistics">
        <div class="pd-stats-grid">
          <div class="pd-stat-item"><div class="pd-stat-number">${safeHTML(p.stats && p.stats.stars ? p.stats.stars : '—')}</div><div class="pd-stat-label">⭐ Stars</div></div>
          <div class="pd-stat-item"><div class="pd-stat-number">${safeHTML(p.stats && p.stats.forks ? p.stats.forks : '—')}</div><div class="pd-stat-label">⑂ Forks</div></div>
          <div class="pd-stat-item"><div class="pd-stat-number">${safeHTML(p.stats && p.stats.views ? p.stats.views : '—')}</div><div class="pd-stat-label">👁️ Views</div></div>
          ${tl.duration ? `<div class="pd-stat-item"><div class="pd-stat-number">${safeHTML(tl.duration)}</div><div class="pd-stat-label">⏱️ Timeline</div></div>` : ''}
        </div>
      </section>
    `;
  }

  function renderOverview(p) {
    const contributions = Array.isArray(p.contributions) ? p.contributions.filter(Boolean) : [];
    const hasOverviewContent = Boolean(p.longDescription || p.purpose || p.inspiration || p.personalNote || contributions.length);
    if (!hasOverviewContent) return '';
    return `
      <section class="pd-section" id="overview" aria-labelledby="overview-title">
        <div class="pd-section-inner">
          <div class="pd-reveal"><span class="pd-section-label">Overview</span></div>
          <div class="pd-reveal pd-reveal-delay-1"><h2 class="pd-section-title" id="overview-title">The Story</h2></div>
          ${p.purpose ? `<div class="pd-reveal pd-reveal-delay-2"><p class="pd-section-text"><strong>Purpose:</strong> ${safeHTML(p.purpose)}</p></div>` : ''}
          ${p.longDescription ? `<div class="pd-reveal pd-reveal-delay-2"><p class="pd-section-text">${safeHTML(p.longDescription)}</p></div>` : ''}
          ${
            contributions.length
              ? `
          <div class="pd-voice-block pd-reveal pd-reveal-delay-3">
            <div class="pd-voice-label">Key Contributions</div>
            <ul class="pd-contributions-list">
              ${contributions.map((item) => `<li>${safeHTML(item)}</li>`).join('')}
            </ul>
          </div>`
              : ''
          }
          ${
            p.inspiration
              ? `
          <div class="pd-voice-block pd-reveal pd-reveal-delay-3">
            <div class="pd-voice-label">Inspiration</div>
            <p class="pd-voice-text">${safeHTML(p.inspiration)}</p>
          </div>`
              : ''
          }
          ${
            p.personalNote
              ? `
          <div class="pd-voice-block pd-reveal pd-reveal-delay-3">
            <div class="pd-voice-label">My Perspective</div>
            <p class="pd-voice-text">"${safeHTML(p.personalNote)}"</p>
          </div>`
              : ''
          }
        </div>
      </section>
    `;
  }

  function renderTimeline(p) {
    if (!Array.isArray(p.timelineSteps) || p.timelineSteps.length === 0) return '';
    return `
      <section class="pd-section pd-section-alt" aria-labelledby="timeline-title">
        <div class="pd-section-inner">
          <div class="pd-reveal"><span class="pd-section-label">Process</span></div>
          <div class="pd-reveal pd-reveal-delay-1"><h2 class="pd-section-title" id="timeline-title">How It Came Together</h2></div>
          <div class="pd-timeline">
            <div class="pd-timeline-line" aria-hidden="true"></div>
            ${p.timelineSteps
              .map(
                (step, i) => `
              <div class="pd-timeline-step pd-reveal pd-reveal-delay-${Math.min(i + 2, 5)}">
                <div class="pd-timeline-dot" aria-hidden="true"></div>
                <div class="pd-timeline-content">
                  <div class="pd-timeline-phase">${safeHTML(step.phase || '')}</div>
                  ${step.duration ? `<div class="pd-timeline-duration">${safeHTML(step.duration)}</div>` : ''}
                  ${step.description ? `<p class="pd-timeline-desc">${safeHTML(step.description)}</p>` : ''}
                </div>
              </div>
            `
              )
              .join('')}
          </div>
        </div>
      </section>
    `;
  }

  function renderTechStack(p) {
    const techs = Array.isArray(p.technologies) ? p.technologies.filter(Boolean) : [];
    const tags = Array.isArray(p.tags) ? p.tags.filter(Boolean) : [];
    if (techs.length === 0 && tags.length === 0) return '';
    return `
      <section class="pd-section pd-section-alt" id="tech" aria-labelledby="tech-title">
        <div class="pd-section-inner">
          <div class="pd-reveal"><span class="pd-section-label">Technology</span></div>
          <div class="pd-reveal pd-reveal-delay-1"><h2 class="pd-section-title" id="tech-title">Built With</h2></div>
          <div class="pd-reveal pd-reveal-delay-2"><div class="pd-tech-grid">
            ${techs.map((t) => `<span class="pd-tech-tag">${safeHTML(t)}</span>`).join('')}
            ${tags.map((t) => `<span class="pd-tech-tag">#${safeHTML(t)}</span>`).join('')}
          </div></div>
        </div>
      </section>
    `;
  }

  function renderFeatures(p) {
    if (!Array.isArray(p.features) || p.features.length === 0) return '';
    return `
      <section class="pd-section" id="features" aria-labelledby="features-title">
        <div class="pd-section-inner">
          <div class="pd-reveal"><span class="pd-section-label">Features</span></div>
          <div class="pd-reveal pd-reveal-delay-1"><h2 class="pd-section-title" id="features-title">What It Does</h2></div>
          <div class="pd-features-grid">
            ${p.features
              .map(
                (f, i) => `
              <div class="pd-feature-card pd-reveal pd-reveal-delay-${Math.min(i + 2, 5)}">
                <div class="pd-feature-icon">${renderFeatureIcon(f.icon)}</div>
                <h4>${safeHTML(f.title)}</h4>
                <p>${safeHTML(f.description || '')}</p>
              </div>
            `
              )
              .join('')}
          </div>
        </div>
      </section>
    `;
  }

  function renderChallenges(p) {
    if (!Array.isArray(p.challenges) || p.challenges.length === 0) return '';
    return `
      <section class="pd-section pd-section-alt" id="challenges" aria-labelledby="challenges-title">
        <div class="pd-section-inner">
          <div class="pd-reveal"><span class="pd-section-label">Problems Solved</span></div>
          <div class="pd-reveal pd-reveal-delay-1"><h2 class="pd-section-title" id="challenges-title">Challenges &amp; Solutions</h2></div>
          ${p.challenges
            .map(
              (c, i) => `
            <div class="pd-challenge-card pd-reveal pd-reveal-delay-${Math.min(i + 2, 5)}">
              <div class="pd-challenge-header">
                <div class="pd-challenge-icon" aria-hidden="true">🔴</div>
                <h4>${safeHTML(c.title)}</h4>
              </div>
              <div class="pd-challenge-row">
                <div>
                  <div class="pd-challenge-label">Problem</div>
                  <div class="pd-challenge-text">${safeHTML(c.problem || c.challenge || '')}</div>
                </div>
                <div>
                  <div class="pd-challenge-label">Solution</div>
                  <div class="pd-challenge-text">${safeHTML(c.solution || '')}</div>
                </div>
              </div>
            </div>
          `
            )
            .join('')}
        </div>
      </section>
    `;
  }

  function renderResults(p) {
    const impact = p.impact || p.results;
    if (!impact || (!impact.summary && (!Array.isArray(impact.metrics) || impact.metrics.length === 0))) {
      return '';
    }
    return `
      <section class="pd-section" id="results" aria-labelledby="results-title">
        <div class="pd-section-inner">
          <div class="pd-reveal"><span class="pd-section-label">Impact</span></div>
          <div class="pd-reveal pd-reveal-delay-1"><h2 class="pd-section-title" id="results-title">Results That Matter</h2></div>
          ${impact.summary ? `<div class="pd-reveal pd-reveal-delay-2"><p class="pd-section-text">${safeHTML(impact.summary)}</p></div>` : ''}
          ${
            Array.isArray(impact.metrics) && impact.metrics.length > 0
              ? `
          <div class="pd-stats-grid" style="margin-top: 1.5rem;">
            ${impact.metrics
              .map(
                (m, i) => `
              <div class="pd-stat-item pd-reveal pd-reveal-delay-${Math.min(i + 3, 5)}">
                <div class="pd-stat-number" style="font-size:2rem;">${safeHTML(m.value)}</div>
                <div class="pd-stat-label">${safeHTML(m.icon || '📊')} ${safeHTML(m.label)}</div>
              </div>
            `
              )
              .join('')}
          </div>`
              : ''
          }
        </div>
      </section>
    `;
  }

  function renderCredentials(p) {
    if (!p.credentials || (!p.credentials.hasCredentials && !p.credentials.adminUrl && !p.credentials.username && !p.credentials.password)) {
      return '';
    }
    return `
      <section class="pd-section pd-section-alt" aria-labelledby="creds-title">
        <div class="pd-section-inner">
          <div class="pd-reveal"><span class="pd-section-label">Demo Access</span></div>
          <div class="pd-reveal pd-reveal-delay-1"><h2 class="pd-section-title" id="creds-title">Try It Yourself</h2></div>
          <div class="pd-creds-card pd-reveal pd-reveal-delay-2">
            ${p.credentials.adminUrl ? `<div class="pd-creds-row"><span class="pd-creds-label">🔗 Admin URL</span><code>${safeHTML(p.credentials.adminUrl)}</code></div>` : ''}
            ${p.credentials.username ? `<div class="pd-creds-row"><span class="pd-creds-label">👤 Username</span><code>${safeHTML(p.credentials.username)}</code></div>` : ''}
            ${p.credentials.password ? `<div class="pd-creds-row"><span class="pd-creds-label">🔑 Password</span><code>${safeHTML(p.credentials.password)}</code></div>` : ''}
            ${p.credentials.note ? `<p class="pd-creds-note">💡 ${safeHTML(p.credentials.note)}</p>` : ''}
          </div>
        </div>
      </section>
    `;
  }

  function renderClientFeedback(p) {
    if (!p.clientFeedback || !p.clientFeedback.quote) return '';
    const authorName = p.clientFeedback.name || p.clientFeedback.author || '';
    return `
      <section class="pd-section pd-section-alt" aria-labelledby="feedback-title">
        <div class="pd-section-inner">
          <div class="pd-reveal"><span class="pd-section-label">Feedback</span></div>
          <div class="pd-reveal pd-reveal-delay-1"><h2 class="pd-section-title" id="feedback-title">What They Said</h2></div>
          <div class="pd-spotlight pd-reveal pd-reveal-delay-2">
            <p style="font-size:1.2rem;font-style:italic;margin-bottom:16px;position:relative;z-index:1;">"${safeHTML(p.clientFeedback.quote)}"</p>
            ${
              authorName
                ? `<p style="font-weight:600;color:var(--text-primary);position:relative;z-index:1;">— ${safeHTML(authorName)}${
                    p.clientFeedback.role ? ', <span style="color:var(--text-secondary);">' + safeHTML(p.clientFeedback.role) + '</span>' : ''
                  }</p>`
                : ''
            }
          </div>
        </div>
      </section>
    `;
  }

  function renderGallery(p) {
    const imgs = Array.isArray(p.images) ? p.images.filter((i) => i && safeUrl(i.url)) : [];
    if (imgs.length <= 1) return '';
    return `
      <section class="pd-section" id="gallery" aria-labelledby="gallery-title">
        <div class="pd-section-inner">
          <div class="pd-reveal"><span class="pd-section-label">Gallery</span></div>
          <div class="pd-reveal pd-reveal-delay-1"><h2 class="pd-section-title" id="gallery-title">Visual Showcase</h2></div>
          <div class="pd-gallery-grid">
            ${imgs
              .map(
                (img, i) => `
              <div class="pd-gallery-item pd-reveal pd-reveal-delay-${Math.min(i + 2, 5)}" data-gallery-index="${i}" role="button" tabindex="0" aria-label="View image ${i + 1}: ${safeHTML(img.caption || '')}">
                <img src="${safeHTML(safeUrl(img.url))}" alt="${safeHTML(img.caption || p.title + ' screenshot ' + (i + 1))}" loading="lazy" decoding="async" />
              </div>
            `
              )
              .join('')}
          </div>
        </div>
      </section>
    `;
  }

  function renderShare(p) {
    const shareTarget = `${window.location.origin}/projects/${encodeURIComponent(p.slug || p._id)}`;
    const url = encodeURIComponent(shareTarget);
    const title = encodeURIComponent(p.title + ' — Case Study by Ganiyu Usman');
    return `
      <section class="pd-section pd-section-alt" aria-label="Share this case study">
        <div class="pd-section-inner">
          <div class="pd-reveal"><span class="pd-section-label">Share</span></div>
          <div class="pd-reveal pd-reveal-delay-1"><h2 class="pd-section-title">Share This Case Study</h2></div>
          <div class="pd-share-grid pd-reveal pd-reveal-delay-2">
            <a href="https://linkedin.com/sharing/share-offsite/?url=${url}" target="_blank" rel="noopener noreferrer" class="pd-share-btn linkedin" aria-label="Share on LinkedIn">
              <svg viewBox="0 0 24 24" width="20" height="20"><path d="M20.447 20.452h-3.554v-5.569c0-1.328-.027-3.037-1.852-3.037-1.853 0-2.136 1.445-2.136 2.939v5.667H9.351V9h3.414v1.561h.046c.477-.9 1.637-1.85 3.37-1.85 3.601 0 4.267 2.37 4.267 5.455v6.286zM5.337 7.433c-1.144 0-2.063-.926-2.063-2.065 0-1.138.92-2.063 2.063-2.063 1.14 0 2.064.925 2.064 2.063 0 1.139-.925 2.065-2.064 2.065zm1.782 13.019H3.555V9h3.564v11.452zM22.225 0H1.771C.792 0 0 .774 0 1.729v20.542C0 23.227.792 24 1.771 24h20.451C23.2 24 24 23.227 24 22.271V1.729C24 .774 23.2 0 22.222 0h.003z" fill="currentColor"/></svg>
              LinkedIn
            </a>
            <a href="https://twitter.com/intent/tweet?url=${url}&text=${title}" target="_blank" rel="noopener noreferrer" class="pd-share-btn twitter" aria-label="Share on X (Twitter)">
              <svg viewBox="0 0 24 24" width="20" height="20"><path d="M23.953 4.57a10 10 0 01-2.825.775 4.958 4.958 0 002.163-2.723c-.951.555-2.005.959-3.127 1.184a4.92 4.92 0 00-8.384 4.482C7.69 8.095 4.067 6.13 1.64 3.162a4.822 4.822 0 00-.666 2.475c0 1.71.87 3.213 2.188 4.096a4.904 4.904 0 01-2.228-.616v.06a4.923 4.923 0 003.946 4.827 4.996 4.996 0 01-2.212.085 4.936 4.936 0 004.604 3.417 9.867 9.867 0 01-6.102 2.105c-.39 0-.779-.023-1.17-.067a13.995 13.995 0 007.557 2.209c9.053 0 13.998-7.496 13.998-13.985 0-.21 0-.42-.015-.63A9.935 9.935 0 0024 4.59z" fill="currentColor"/></svg>
              X / Twitter
            </a>
            <button type="button" class="pd-share-btn copy" id="pdCopyLinkBtn" aria-label="Copy link">
              <svg viewBox="0 0 24 24" width="20" height="20"><path d="M13.828 10.172a4 4 0 00-5.656 0l-4 4a4 4 0 105.656 5.656l1.102-1.101m-.758-4.899a4 4 0 005.656 0l4-4a4 4 0 00-5.656-5.656l-1.1 1.1" stroke="currentColor" stroke-width="2" fill="none"/></svg>
              Copy Link
            </button>
          </div>
        </div>
      </section>
    `;
  }

  function renderCTA(p) {
    const liveHref = safeUrl(p.links && p.links.live);
    return `
      <section class="pd-cta-section" id="contact-cta" aria-labelledby="cta-title">
        <div class="pd-section-inner">
          <div class="pd-reveal"><span class="pd-section-label">Next Steps</span></div>
          <div class="pd-reveal pd-reveal-delay-1"><h2 class="pd-cta-title" id="cta-title">Want something like this?</h2></div>
          <div class="pd-reveal pd-reveal-delay-2"><p class="pd-cta-subtitle">I build products people remember. Let's build yours.</p></div>
          <div class="pd-cta-actions pd-reveal pd-reveal-delay-3">
            <button type="button" class="pd-btn pd-btn-primary" id="pdStartChatBtn">💬 Start a Conversation</button>
            ${liveHref ? `<a href="${safeHTML(liveHref)}" target="_blank" rel="noopener noreferrer" class="pd-btn pd-btn-outline">🚀 Try Live Demo</a>` : ''}
          </div>
        </div>
      </section>
    `;
  }

  function renderRelatedProjects(d) {
    const list = d.relatedProjects || d.related || [];
    if (!list || list.length === 0) return '';
    return `
      <section class="pd-section pd-section-alt" aria-labelledby="related-title">
        <div class="pd-section-inner">
          <div class="pd-reveal"><span class="pd-section-label">Explore More</span></div>
          <div class="pd-reveal pd-reveal-delay-1"><h2 class="pd-section-title" id="related-title">Related Projects</h2></div>
          <div class="pd-related-grid">
            ${list
              .map((rp, i) => {
                const imgs = Array.isArray(rp.images) ? rp.images.filter((x) => x && safeUrl(x.url)) : [];
                const rImg = imgs.length > 0 ? safeUrl((imgs.find((x) => x.isHero) || imgs[0]).url) : `/og-image/project/${encodeURIComponent(rp.slug)}.svg`;
                return `
                  <a href="/projects/${encodeURIComponent(rp.slug || rp._id)}" class="pd-related-card pd-reveal pd-reveal-delay-${Math.min(i + 2, 5)}">
                    ${rImg ? `<img src="${safeHTML(rImg)}" alt="${safeHTML(rp.title)}" loading="lazy" decoding="async" />` : ''}
                    <div class="pd-related-body"><h5>${safeHTML(rp.title)}</h5><span>${safeHTML(rp.category || '')}</span></div>
                  </a>
                `;
              })
              .join('')}
          </div>
        </div>
      </section>
    `;
  }

  function renderNextProject(d) {
    const list = d.relatedProjects || d.related || [];
    if (!list || list.length === 0) return '';
    const next = list[0];
    return `
      <section class="pd-next-project">
        <div class="pd-section-inner">
          <div class="pd-next-label">Next Project</div>
          <a href="/projects/${encodeURIComponent(next.slug || next._id)}" class="pd-next-title-link"><h3 class="pd-next-title">${safeHTML(next.title)} →</h3></a>
        </div>
      </section>
    `;
  }

  // ===== COMPOSE =====
  function buildProjectHTML(project, data) {
    return `
      ${renderHero(project)}
      ${renderStats(project)}
      ${renderOverview(project)}
      ${renderTimeline(project)}
      ${renderTechStack(project)}
      ${renderFeatures(project)}
      ${renderChallenges(project)}
      ${renderResults(project)}
      ${renderCredentials(project)}
      ${renderClientFeedback(project)}
      ${renderGallery(project)}
      ${renderShare(project)}
      ${renderCTA(project)}
      ${renderRelatedProjects(data)}
      ${renderNextProject(data)}
    `;
  }

  // ===== INTERACTIONS AFTER RENDER =====
  function bindContentActions(project) {
    const shareTarget = window.location.href;
    const copyBtn = document.getElementById('pdCopyLinkBtn');
    if (copyBtn) {
      copyBtn.addEventListener('click', () => {
        if (navigator.clipboard && navigator.clipboard.writeText) {
          navigator.clipboard
            .writeText(shareTarget)
            .then(() => showCopyToast('✓ Link copied!'))
            .catch(() => showCopyToast(shareTarget));
        } else {
          showCopyToast(shareTarget);
        }
      });
    }

    const startChatBtn = document.getElementById('pdStartChatBtn');
    if (startChatBtn) {
      startChatBtn.addEventListener('click', () => {
        if (window.chatWidget && typeof window.chatWidget.openChat === 'function') {
          window.chatWidget.openChat(`Hi! I was just looking at the "${project.title}" case study and would like to discuss a project.`);
          return;
        }
        const chatToggle = document.getElementById('chatToggle');
        if (chatToggle) {
          chatToggle.click();
          return;
        }
        if (typeof window.geeoohMarkInternalNav === 'function') window.geeoohMarkInternalNav();
        window.location.href = '/?openChat=1#contact';
      });
    }

    document.querySelectorAll('.pd-gallery-item').forEach((item) => {
      item.addEventListener('keydown', (e) => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          item.click();
        }
      });
    });
  }

  // ===== LIGHTBOX =====
  function ensureLightbox() {
    let lightbox = document.getElementById('pdLightbox');
    if (!lightbox) {
      lightbox = document.createElement('div');
      lightbox.className = 'pd-lightbox';
      lightbox.id = 'pdLightbox';
      lightbox.setAttribute('role', 'dialog');
      lightbox.setAttribute('aria-modal', 'true');
      lightbox.setAttribute('aria-label', 'Image gallery');
      lightbox.innerHTML = `
        <button type="button" class="pd-lightbox-close" aria-label="Close gallery">×</button>
        <button type="button" class="pd-lightbox-prev" aria-label="Previous image">‹</button>
        <button type="button" class="pd-lightbox-next" aria-label="Next image">›</button>
        <div class="pd-lightbox-content">
          <img src="" alt="" id="pdLightboxImg" />
          <p class="pd-lightbox-caption" id="pdLightboxCaption"></p>
          <div class="pd-lightbox-counter" id="pdLightboxCounter"></div>
        </div>
      `;
      document.body.appendChild(lightbox);
    }

    if (lightboxInitialized) return;
    lightboxInitialized = true;

    function updateLightboxImage() {
      const img = currentLightboxImages[currentLightboxIndex];
      if (!img) return;
      const imgEl = document.getElementById('pdLightboxImg');
      const capEl = document.getElementById('pdLightboxCaption');
      const cntEl = document.getElementById('pdLightboxCounter');
      if (imgEl) {
        imgEl.src = img.url;
        imgEl.alt = img.caption || '';
      }
      if (capEl) capEl.textContent = img.caption || '';
      if (cntEl) cntEl.textContent = `${currentLightboxIndex + 1} / ${currentLightboxImages.length}`;
    }

    function openLightbox(images, index) {
      if (!images || !images.length) return;
      currentLightboxImages = images;
      currentLightboxIndex = ((index % images.length) + images.length) % images.length;
      updateLightboxImage();
      lightbox.classList.add('active');
      document.body.style.overflow = 'hidden';
      const prevBtn = lightbox.querySelector('.pd-lightbox-prev');
      if (prevBtn) prevBtn.focus();
    }

    function closeLightbox() {
      lightbox.classList.remove('active');
      document.body.style.overflow = '';
    }

    function nextImage() {
      if (!currentLightboxImages.length) return;
      currentLightboxIndex = (currentLightboxIndex + 1) % currentLightboxImages.length;
      updateLightboxImage();
    }

    function prevImage() {
      if (!currentLightboxImages.length) return;
      currentLightboxIndex = (currentLightboxIndex - 1 + currentLightboxImages.length) % currentLightboxImages.length;
      updateLightboxImage();
    }

    lightbox.querySelector('.pd-lightbox-close').addEventListener('click', closeLightbox);
    lightbox.querySelector('.pd-lightbox-next').addEventListener('click', nextImage);
    lightbox.querySelector('.pd-lightbox-prev').addEventListener('click', prevImage);
    lightbox.addEventListener('click', (e) => {
      if (e.target === lightbox) closeLightbox();
    });

    document.addEventListener('keydown', (e) => {
      if (!lightbox.classList.contains('active')) return;
      if (e.key === 'Escape') closeLightbox();
      if (e.key === 'ArrowRight') nextImage();
      if (e.key === 'ArrowLeft') prevImage();
    });

    let touchStartX = 0;
    lightbox.addEventListener(
      'touchstart',
      (e) => {
        touchStartX = e.changedTouches && e.changedTouches[0] ? e.changedTouches[0].clientX : 0;
      },
      { passive: true }
    );
    lightbox.addEventListener(
      'touchend',
      (e) => {
        const endX = e.changedTouches && e.changedTouches[0] ? e.changedTouches[0].clientX : 0;
        const diff = touchStartX - endX;
        if (Math.abs(diff) > 45) {
          diff > 0 ? nextImage() : prevImage();
        }
      },
      { passive: true }
    );

    document.addEventListener('click', (e) => {
      const item = e.target.closest('.pd-gallery-item');
      if (!item) return;
      const index = parseInt(item.getAttribute('data-gallery-index'), 10);
      if (Number.isNaN(index)) return;
      const gallerySection = item.closest('.pd-gallery-grid');
      if (!gallerySection) return;
      const images = Array.from(gallerySection.querySelectorAll('.pd-gallery-item')).map((el) => {
        const im = el.querySelector('img');
        return {
          url: im ? im.src : '',
          caption: im ? im.alt || '' : ''
        };
      });
      openLightbox(images, index);
    });
  }

  function setMetaTag(attr, key, val) {
    let el = document.querySelector(`meta[${attr}="${key}"]`);
    if (!el) {
      el = document.createElement('meta');
      el.setAttribute(attr, key);
      document.head.appendChild(el);
    }
    el.setAttribute('content', val);
  }

  function syncDocumentMeta(project) {
    const slug = project.slug || project._id || '';
    const title = `${project.title} · Case Study · Ganiyu Usman`;
    const desc = project.description || project.longDescription || 'Software engineering case study on GEEOOH Portfolio.';
    const url = `${window.location.origin}/projects/${encodeURIComponent(slug)}`;
    const imgs = Array.isArray(project.images) ? project.images.filter((i) => i && safeUrl(i.url)) : [];
    const heroImg = imgs.length > 0 ? imgs.find((i) => i.isHero) || imgs[0] : null;
    const rawCover = heroImg && !String(heroImg.url).includes('/og-image/')
      ? heroImg.url
      : `${window.location.origin}/assets/images/og-preview.jpg`;
    const absImg = /^https?:\/\//i.test(rawCover) ? rawCover : `${window.location.origin}${rawCover.startsWith('/') ? rawCover : '/' + rawCover}`;
    document.title = title;
    setMetaTag('name', 'description', desc);
    setMetaTag('property', 'og:url', url);
    setMetaTag('property', 'og:title', title);
    setMetaTag('property', 'og:description', desc);
    setMetaTag('property', 'og:image', absImg);
    setMetaTag('property', 'twitter:url', url);
    setMetaTag('property', 'twitter:title', title);
    setMetaTag('property', 'twitter:description', desc);
    setMetaTag('property', 'twitter:image', absImg);
    let canon = document.querySelector('link[rel="canonical"]');
    if (!canon) {
      canon = document.createElement('link');
      canon.setAttribute('rel', 'canonical');
      document.head.appendChild(canon);
    }
    canon.setAttribute('href', url);
  }

  // ===== LOAD =====
  async function loadProject() {
    const slug = resolveSlug();
    const container = document.getElementById('projectContent');
    if (!container) return;

    if (!slug) {
      container.innerHTML = renderError('No Project', 'No project was specified in the URL.', false);
      setupToc(null);
      return;
    }

    container.innerHTML = showSkeleton();

    try {
      let data;
      if (window.api && typeof window.api.getPublicProject === 'function') {
        data = await window.api.getPublicProject(encodeURIComponent(slug));
      } else {
        const r = await fetch(`/api/v1/public/projects/${encodeURIComponent(slug)}`);
        if (!r.ok) {
          const err = new Error(r.status === 404 ? 'Not found' : 'Network error');
          err.status = r.status;
          throw err;
        }
        data = await r.json();
      }

      if (!data || !data.success || !data.project) {
        const err = new Error('Not found');
        err.status = 404;
        throw err;
      }

      syncDocumentMeta(data.project);
      container.innerHTML = buildProjectHTML(data.project, data);
      ensureLightbox();
      setupToc(data.project);
      bindContentActions(data.project);
      initRevealObserver();
      syncScrollIndicators();
    } catch (err) {
      if (err && (err.status === 404 || err.message === 'Not found' || /not found/i.test(err.message || ''))) {
        container.innerHTML = renderError(
          '404',
          'This project could not be found. It may have been removed or the link is incorrect.',
          false
        );
      } else {
        container.innerHTML = renderError(
          'Connection Error',
          'Unable to load the case study. Please check your connection and try again.',
          true
        );
        document.getElementById('pdRetryBtn')?.addEventListener('click', () => loadProject());
      }
      setupToc(null);
    }
  }

  function ensureCopyToast() {
    if (document.getElementById('copyToast')) return;
    const toast = document.createElement('div');
    toast.className = 'pd-copy-toast';
    toast.id = 'copyToast';
    toast.textContent = '✓ Link copied!';
    document.body.appendChild(toast);
  }

  function init() {
    ensureCopyToast();
    ensureLightbox();
    if (window.api && typeof window.api.getSettings === 'function') {
      window.api
        .getSettings()
        .then((res) => {
          if (res?.settings && typeof window.geeoohApplyPublicChrome === 'function') {
            window.geeoohApplyPublicChrome(res.settings);
          }
        })
        .catch(() => {});
    }
    loadProject();
  }

  window.addEventListener('popstate', loadProject);

  if (document.readyState !== 'loading') init();
  else document.addEventListener('DOMContentLoaded', init);
})();
