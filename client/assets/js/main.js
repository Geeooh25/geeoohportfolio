// ===== MAIN APPLICATION =====
class PortfolioApp {
  constructor() {
    this.projects = [];
    this.skills = [];
    this.experiences = [];
    this.blogs = [];
    this.testimonials = [];
    this._testimonialsLoadedFromApi = false;
    this.settings = [];
    this._tmTimer = null;
    this.init();
  }

  async init() {
    this.hideLoadingScreen();
    this.initNavigation();
    this.initExperienceVisibility();
    await this.loadContent();
    this.initComponents();
    this.initExpandClose();
    this.bindGlobalDismiss();
  }

  hideLoadingScreen() {
    const loadingScreen = document.getElementById('loadingScreen');
    if (!loadingScreen) return;

    // boot.js handles staged formation + readiness gating + recovery controls
    if (window.GeeoohBoot) return;

    setTimeout(() => {
      document.documentElement.classList.remove('geeooh-boot-pending');
      document.documentElement.classList.add('geeooh-boot-done');
      document.body.classList.remove('boot-active');
      loadingScreen.classList.add('hidden');
    }, 500);
  }

  initNavigation() {
    const hamburger = document.getElementById('hamburgerBtn');
    const navbar = document.getElementById('navbar');
    const overlay = document.getElementById('overlay');
    const navLinks = document.querySelectorAll('.nav-link');
    const header = document.querySelector('.header');
    const sections = Array.from(document.querySelectorAll('section[id]'));

    const closeMobileNav = () => {
      hamburger?.classList.remove('active');
      navbar?.classList.remove('open');
      overlay?.classList.remove('active');
      document.body.classList.remove('menu-open');
      if (hamburger) hamburger.setAttribute('aria-expanded', 'false');
    };

    if (hamburger) {
      hamburger.addEventListener('click', () => {
        const isOpen = navbar?.classList.toggle('open');
        hamburger.classList.toggle('active', Boolean(isOpen));
        overlay?.classList.toggle('active', Boolean(isOpen));
        document.body.classList.toggle('menu-open', Boolean(isOpen));
        hamburger.setAttribute('aria-expanded', String(Boolean(isOpen)));
        if (isOpen && window.chatWidget && window.chatWidget.isOpen && typeof window.chatWidget.closeChat === 'function') {
          window.chatWidget.closeChat();
        }
      });
    }

    if (overlay) {
      overlay.addEventListener('click', closeMobileNav);
    }

    navLinks.forEach(link => {
      link.addEventListener('click', () => {
        if (navbar?.classList.contains('open')) {
          closeMobileNav();
        }
      });
    });

    const updateActiveNav = () => {
      let current = sections[0]?.getAttribute('id') || 'home';
      const atBottom = window.innerHeight + window.scrollY >= document.documentElement.scrollHeight - 40;

      if (atBottom && sections.length) {
        current = sections[sections.length - 1].getAttribute('id') || current;
      } else {
        sections.forEach(section => {
          const sectionTop = section.offsetTop - 130;
          if (window.scrollY >= sectionTop) current = section.getAttribute('id');
        });
      }

      navLinks.forEach(link => {
        const href = link.getAttribute('href') || '';
        const isMatch = href === `#${current}` || href === `/index.html#${current}` || href === `/#${current}`;
        link.classList.toggle('active', isMatch);
      });
      if (window.scrollY > 50) header?.classList.add('scrolled');
      else header?.classList.remove('scrolled');
    };

    window.addEventListener('scroll', updateActiveNav, { passive: true });
    updateActiveNav();
  }

  signalCriticalReady() {
    if (!window.__geeoohCriticalContentLoaded) {
      window.__geeoohCriticalContentLoaded = true;
      window.dispatchEvent(new CustomEvent('geeooh:critical-ready'));
    }
  }

  ensureCriticalHydrated() {
    if (!this._projectsLoadedFromApi && !this.projects.length) {
      this.projects = FALLBACK_CONTENT.projects.filter(p => p.featured === true && p.status !== 'draft');
      this.renderProjects(this.projects);
      this.renderProjectFilters(this.projects);
    }
    if (!this.skills.length) {
      this.skills = FALLBACK_CONTENT.skills;
      this.renderSkills(this.skills);
    }
    if (!this.experiences.length) {
      this.experiences = FALLBACK_CONTENT.experiences;
      this.buildLuxuryExperience(this.experiences);
    }
    this.updateExperienceMetrics();
    this.initExperienceVisibility();
    this.signalCriticalReady();
  }

  async retryCriticalLoad() {
    this._bootstrapApplied = false;
    return this.loadContent();
  }

  async loadContent() {
    try {
      let boot = null;
      if (typeof api.getPublicBootstrap === 'function') {
        try {
          boot = await api.getPublicBootstrap();
        } catch (err) {
          console.warn('[loadContent] /public/bootstrap unavailable, falling back to individual loaders:', err?.message || err);
        }
      }

      if (boot && boot.success) {
        this._bootstrapApplied = true;
        if (boot.settings) {
          this.settings = boot.settings;
          this.applySettings(boot.settings);
        }
        if (Array.isArray(boot.projects)) {
          this._projectsLoadedFromApi = true;
          this.projects = boot.projects;
          this.renderProjects(boot.projects);
          this.renderProjectFilters(boot.projects);
        }
        if (Array.isArray(boot.skills) && boot.skills.length > 0) {
          this.skills = boot.skills;
          this.renderSkills(boot.skills);
        }
        if (Array.isArray(boot.experiences) && boot.experiences.length > 0) {
          this.experiences = boot.experiences;
          this.buildLuxuryExperience(boot.experiences);
        }
        this.ensureCriticalHydrated();
      } else {
        const criticalResults = await Promise.allSettled([
          this.loadSettings(),
          this.loadProjects(),
          this.loadSkills(),
          this.loadExperiences()
        ]);
        criticalResults.forEach((r, i) => {
          if (r.status === 'rejected') {
            console.warn(`[loadContent] critical loader #${i} failed:`, r.reason);
          }
        });
        this.ensureCriticalHydrated();
      }

      // Deferred non-blocking loads (below-the-fold blog/testimonials + third-party GitHub stats)
      const runDeferred = async () => {
        try {
          if (boot && boot.success) {
            if (Array.isArray(boot.blogs)) {
              this._blogsLoadedFromApi = true;
              const featuredBlogs = boot.blogs.filter((b) => b && b.featured === true && b.status !== 'draft');
              this.blogs = featuredBlogs;
              this.renderHomeBlogs(featuredBlogs);
            } else {
              await this.loadBlogs();
            }
            if (Array.isArray(boot.testimonials)) {
              this._testimonialsLoadedFromApi = true;
              this.testimonials = boot.testimonials;
              this.setTestimonialsSectionVisible(this.testimonials.length > 0);
              this.buildTestimonials(this.testimonials);
            } else {
              await this.loadTestimonials();
            }
            await this.loadGitHubStats().catch(() => {});
          } else {
            await Promise.allSettled([
              this.loadBlogs(),
              this.loadTestimonials(),
              this.loadGitHubStats()
            ]);
          }
        } finally {
          window.__geeoohContentLoaded = true;
          window.dispatchEvent(new CustomEvent('content-loaded'));
          if (typeof window.refreshScrollReveals === 'function') {
            window.refreshScrollReveals();
          }
        }
      };

      if (typeof window.requestIdleCallback === 'function') {
        window.requestIdleCallback(() => { runDeferred(); }, { timeout: 600 });
      } else {
        setTimeout(() => { runDeferred(); }, 16);
      }
    } catch (error) {
      console.error('Failed to load content:', error);
      this.useFallbackContent();
    }
  }

  // ===== PROJECTS =====
  async loadProjects() {
    try {
      const data = await api.getFeaturedProjects();
      if (data && data.success && Array.isArray(data.projects)) {
        this._projectsLoadedFromApi = true;
        this.projects = data.projects;
        this.renderProjects(data.projects);
        this.renderProjectFilters(data.projects);
        return;
      }
    } catch (error) {
      console.log('Using static projects data');
    }
    this.projects = FALLBACK_CONTENT.projects.filter(p => p.featured === true && p.status !== 'draft');
    this.renderProjects(this.projects);
    this.renderProjectFilters(this.projects);
  }

  escapeHtml(str) {
    if (str === null || str === undefined) return '';
    return String(str)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  renderProjects(projects) {
    const gallery = document.getElementById('projectGallery');
    const dotsContainer = document.getElementById('galleryDots');
    const leftArrow = document.getElementById('galleryArrowLeft');
    const rightArrow = document.getElementById('galleryArrowRight');
    if (!gallery) return;

    gallery.innerHTML = '';
    if (dotsContainer) dotsContainer.innerHTML = '';

    if (!Array.isArray(projects) || projects.length === 0) {
      gallery.innerHTML = `
        <div class="gallery-empty-state" style="width:100%;max-width:560px;margin:0 auto;padding:2.25rem 1.5rem;text-align:center;background:var(--bg-card);border:1px dashed var(--border-color);border-radius:var(--radius-xl);">
          <p style="font-size:1rem;font-weight:600;color:var(--text-primary);margin:0 0 0.5rem;">No featured projects selected for the homepage yet</p>
          <p style="font-size:0.88rem;color:var(--text-secondary);margin:0 0 1.1rem;">Browse the full portfolio catalog to view all published engineering case studies.</p>
          <a href="/projects.html" class="btn btn-primary" style="display:inline-flex;align-items:center;gap:6px;text-decoration:none;">Explore All Projects →</a>
        </div>
      `;
      if (dotsContainer) dotsContainer.style.display = 'none';
      if (leftArrow) { leftArrow.disabled = true; leftArrow.style.display = 'none'; }
      if (rightArrow) { rightArrow.disabled = true; rightArrow.style.display = 'none'; }
      return;
    }

    if (dotsContainer) dotsContainer.style.display = projects.length > 1 ? 'flex' : 'none';
    if (leftArrow) leftArrow.style.display = '';
    if (rightArrow) rightArrow.style.display = '';

    const getFullImageUrl = (url) => {
      if (!url) return '';
      if (url.startsWith('http')) return url;
      if (url.startsWith('/')) return url;
      return url;
    };

    const escape = this.escapeHtml.bind(this);

    projects.forEach((project, index) => {
      const imgs = Array.isArray(project.images) ? project.images : [];
      const heroObj = imgs.find(img => img && typeof img === 'object' && img.isHero) || imgs[0];
      const rawImgUrl = (typeof heroObj === 'string' ? heroObj : heroObj?.url) || project.heroImage || project.coverImage || project.image || '';
      const fallbackCardUrl = `/og-image/project/${encodeURIComponent(project.slug || project._id)}.svg`;
      const imgUrl = rawImgUrl ? getFullImageUrl(rawImgUrl) : fallbackCardUrl;

      const card = document.createElement('div');
      card.className = 'gallery-card reveal';
      card.style.transitionDelay = `${Math.min(index, 4) * 0.08}s`;
      card.setAttribute('data-index', index);
      card.setAttribute('data-project-id', project.slug || project._id);
      card.setAttribute('data-category', String(project.category || 'fullstack').toLowerCase());

      const safeTitle = escape(project.title);
      const safeDesc = escape(project.description || '');
      const safeCategory = escape(project.category || 'fullstack');
      const liveLink = project.links?.live && /^https?:\/\//i.test(project.links.live) ? escape(project.links.live) : '';
      const ghLink = project.links?.github && /^https?:\/\//i.test(project.links.github) ? escape(project.links.github) : '';

      card.innerHTML = `
        <div class="gallery-card-image">
          <img src="${escape(imgUrl)}" alt="${safeTitle}" loading="lazy" onerror="this.src='${escape(fallbackCardUrl)}'" />
          <div class="gallery-card-overlay">
            ${liveLink ? `<a href="${liveLink}" target="_blank" rel="noopener noreferrer" class="gallery-overlay-btn live">Live Demo</a>` : ''}
            ${ghLink ? `<a href="${ghLink}" target="_blank" rel="noopener noreferrer" class="gallery-overlay-btn github">GitHub</a>` : ''}
          </div>
        </div>
        <div class="gallery-card-body">
          <span class="gallery-card-category ${safeCategory}">${safeCategory}</span>
          <h3 class="gallery-card-title" data-id="${escape(project._id)}" data-slug="${escape(project.slug)}">${safeTitle}</h3>
          <p class="gallery-card-desc">${safeDesc}</p>
          <div class="gallery-card-tech">
            ${(project.technologies || []).slice(0, 4).map(tech => `<span class="gallery-tech-tag">${escape(tech)}</span>`).join('')}
            ${(project.technologies || []).length > 4 ? `<span class="gallery-tech-tag">+${project.technologies.length - 4}</span>` : ''}
          </div>
          <div class="gallery-card-stats">
            <span class="gallery-stat">⭐ ${Number(project.stats?.stars) || 0}</span>
            <span class="gallery-stat">⑂ ${Number(project.stats?.forks) || 0}</span>
          </div>
        </div>
      `;

      card.addEventListener('click', (e) => {
        if (e.target.closest('.gallery-card-overlay') || e.target.closest('a')) return;
        if (typeof window.geeoohMarkInternalNav === 'function') window.geeoohMarkInternalNav();
        window.location.href = '/projects/' + encodeURIComponent(project.slug || project._id);
      });

      gallery.appendChild(card);

      if (dotsContainer) {
        const dot = document.createElement('div');
        dot.className = `gallery-dot ${index === 0 ? 'active' : ''}`;
        dot.addEventListener('click', () => this.scrollToCard(index));
        dotsContainer.appendChild(dot);
      }
    });

    this.initGallery();
    this.syncGalleryNavState();
    if (typeof window.refreshScrollReveals === 'function') {
      window.refreshScrollReveals();
    }
  }

  syncGalleryNavState() {
    const gallery = document.getElementById('projectGallery');
    const leftArrow = document.getElementById('galleryArrowLeft');
    const rightArrow = document.getElementById('galleryArrowRight');
    if (!gallery) return;
    const maxScroll = Math.max(0, gallery.scrollWidth - gallery.offsetWidth);
    if (leftArrow) leftArrow.disabled = gallery.scrollLeft <= 10;
    if (rightArrow) rightArrow.disabled = maxScroll <= 10 || gallery.scrollLeft >= maxScroll - 10;
  }

  initGallery() {
    const gallery = document.getElementById('projectGallery');
    const leftArrow = document.getElementById('galleryArrowLeft');
    const rightArrow = document.getElementById('galleryArrowRight');
    if (!gallery) return;
    if (gallery.dataset.galleryBound === '1') {
      setTimeout(() => this.syncGalleryNavState(), 60);
      return;
    }
    gallery.dataset.galleryBound = '1';

    if (leftArrow) leftArrow.addEventListener('click', () => gallery.scrollBy({ left: -380, behavior: 'smooth' }));
    if (rightArrow) rightArrow.addEventListener('click', () => gallery.scrollBy({ left: 380, behavior: 'smooth' }));

    gallery.addEventListener('scroll', () => {
      const cards = Array.from(gallery.querySelectorAll('.gallery-card')).filter(c => c.style.display !== 'none');
      const dots = document.querySelectorAll('.gallery-dot');
      const galleryCenter = gallery.scrollLeft + gallery.offsetWidth / 2;
      let activeIndex = 0;
      cards.forEach((card, index) => {
        const cardLeft = card.offsetLeft;
        const cardRight = cardLeft + card.offsetWidth;
        if (galleryCenter >= cardLeft && galleryCenter <= cardRight) activeIndex = index;
      });
      dots.forEach((dot, i) => dot.classList.toggle('active', i === activeIndex));
      this.syncGalleryNavState();
    }, { passive: true });

    let isDown = false, startX, scrollLeftVal;
    gallery.addEventListener('mousedown', (e) => {
      isDown = true; gallery.classList.add('dragging');
      startX = e.pageX - gallery.offsetLeft;
      scrollLeftVal = gallery.scrollLeft;
    });
    gallery.addEventListener('mouseleave', () => { isDown = false; gallery.classList.remove('dragging'); });
    gallery.addEventListener('mouseup', () => { isDown = false; gallery.classList.remove('dragging'); });
    gallery.addEventListener('mousemove', (e) => {
      if (!isDown) return;
      e.preventDefault();
      const x = e.pageX - gallery.offsetLeft;
      gallery.scrollLeft = scrollLeftVal - (x - startX) * 2;
    });

    window.addEventListener('resize', () => this.syncGalleryNavState(), { passive: true });
    setTimeout(() => this.syncGalleryNavState(), 100);
  }

  scrollToCard(index) {
    const gallery = document.getElementById('projectGallery');
    if (!gallery) return;
    const cards = gallery.querySelectorAll('.gallery-card');
    if (cards[index]) {
      const cardLeft = cards[index].offsetLeft;
      const galleryWidth = gallery.offsetWidth;
      const cardWidth = cards[index].offsetWidth;
      const scrollTo = cardLeft - (galleryWidth / 2) + (cardWidth / 2);
      gallery.scrollTo({ left: scrollTo, behavior: 'smooth' });
    }
  }

  renderProjectFilters(projects) {
    const filterContainer = document.getElementById('projectFilters');
    if (!filterContainer) return;
    filterContainer.innerHTML = '';
    if (!Array.isArray(projects) || projects.length === 0) {
      filterContainer.style.display = 'none';
      return;
    }
    filterContainer.style.display = '';
    const categories = ['all', ...new Set(projects.map(p => String(p.category || '').toLowerCase()).filter(Boolean))];
    categories.forEach(category => {
      const count = category === 'all' ? projects.length : projects.filter(p => String(p.category || '').toLowerCase() === category).length;
      const btn = document.createElement('button');
      btn.className = `filter-btn ${category === 'all' ? 'active' : ''}`;
      btn.setAttribute('data-filter', category);
      btn.innerHTML = `${this.escapeHtml(category.charAt(0).toUpperCase() + category.slice(1))} <span class="filter-count">${count}</span>`;
      btn.addEventListener('click', () => this.filterProjects(category, btn));
      filterContainer.appendChild(btn);
    });
  }

  filterProjects(category, clickedBtn) {
    document.querySelectorAll('.filter-btn').forEach(btn => btn.classList.remove('active'));
    clickedBtn.classList.add('active');
    const target = String(category || 'all').toLowerCase();
    document.querySelectorAll('.gallery-card').forEach(card => {
      const cat = String(card.getAttribute('data-category') || card.querySelector('.gallery-card-category')?.textContent || '').toLowerCase();
      card.style.display = (target === 'all' || cat === target) ? '' : 'none';
    });
    const gallery = document.getElementById('projectGallery');
    if (gallery) gallery.scrollTo({ left: 0, behavior: 'smooth' });
    setTimeout(() => this.syncGalleryNavState(), 120);
  }

  // ===== TESTIMONIALS =====
  setTestimonialsSectionVisible(isVisible) {
    const visible = Boolean(isVisible);
    const sectionEl = document.getElementById('testimonials');
    const heroContainer = document.getElementById('tmHero');
    const sliderContainer = document.getElementById('tmFloating');
    if (!visible) {
      if (this._tmActions && typeof this._tmActions.stopAutoplay === 'function') {
        this._tmActions.stopAutoplay();
      }
      if (this._tmTimer) {
        clearInterval(this._tmTimer);
        this._tmTimer = null;
      }
      if (heroContainer) heroContainer.innerHTML = '';
      if (sliderContainer) sliderContainer.innerHTML = '';
    }
    if (sectionEl) {
      sectionEl.hidden = !visible;
      sectionEl.style.display = visible ? '' : 'none';
      if (visible) sectionEl.removeAttribute('aria-hidden');
      else sectionEl.setAttribute('aria-hidden', 'true');
    }
    document.querySelectorAll('a[href="#testimonials"]').forEach((link) => {
      const targetEl = link.closest('li') || link;
      targetEl.hidden = !visible;
      targetEl.style.display = visible ? '' : 'none';
    });
    window.__geeoohHasTestimonials = visible;
  }

  async loadTestimonials() {
    try {
      const data = await api.getTestimonials();
      if (data && data.success && Array.isArray(data.testimonials)) {
        this._testimonialsLoadedFromApi = true;
        this.testimonials = data.testimonials;
        if (data.testimonials.length > 0) {
          this.setTestimonialsSectionVisible(true);
          this.buildTestimonials(data.testimonials);
        } else {
          this.setTestimonialsSectionVisible(false);
        }
        return;
      }
    } catch (error) { console.log('Using static testimonials data'); }
    this.testimonials = FALLBACK_CONTENT.testimonials;
    this.setTestimonialsSectionVisible(this.testimonials.length > 0);
    this.buildTestimonials(this.testimonials);
  }

  buildTestimonials(testimonials) {
    if (!testimonials || testimonials.length === 0) {
      this.setTestimonialsSectionVisible(false);
      return;
    }

    this.setTestimonialsSectionVisible(true);
    let currentSlide = 0;
    const sectionEl = document.getElementById('testimonials');
    const heroContainer = document.getElementById('tmHero');
    const sliderContainer = document.getElementById('tmFloating');
    if (!heroContainer) return;

    const escape = this.escapeHtml.bind(this);
    const total = testimonials.length;
    const self = this;

    const syncActiveIndicator = () => {
      const dots = document.querySelectorAll('.tm-slider-dot');
      let activeDot = null;
      dots.forEach((dot, i) => {
        const isActive = i === currentSlide;
        dot.classList.toggle('active', isActive);
        dot.setAttribute('aria-selected', isActive ? 'true' : 'false');
        if (isActive) activeDot = dot;
      });

      const viewport = document.getElementById('tmDotsViewport');
      if (viewport && activeDot && viewport.scrollWidth > viewport.clientWidth + 2) {
        const targetLeft = activeDot.offsetLeft - (viewport.clientWidth / 2) + (activeDot.offsetWidth / 2);
        viewport.scrollTo({ left: Math.max(0, targetLeft), behavior: 'smooth' });
      }

      const counter = document.getElementById('tmCounter');
      if (counter) counter.textContent = `${currentSlide + 1} / ${total}`;
    };

    function renderSlide() {
      const t = testimonials[currentSlide];
      const companyName = escape(t.company || '');
      const roleName = escape(t.role || '');
      const fullTitle = [roleName, companyName].filter(Boolean).join(', ');
      const quoteSafe = escape(t.quote || '').replace(/(\d+%)/g, '<em>$1</em>');
      const ratingNum = Math.min(5, Math.max(1, Math.round(Number(t.rating || 5))));
      const starsHtml = Array.from({ length: 5 }, (_, i) =>
        `<span class="tm-star ${i < ratingNum ? 'filled' : ''}" aria-hidden="true">★</span>`
      ).join('');

      heroContainer.innerHTML = `
        <div class="tm-hero-card">
          <div class="tm-hero-quote-mark" aria-hidden="true">"</div>
          <div class="tm-hero-stars" aria-label="Rated ${ratingNum} out of 5 stars">${starsHtml}</div>
          <p class="tm-hero-quote">${quoteSafe}</p>
          <div class="tm-hero-author">
            <div class="tm-hero-avatar" aria-hidden="true">${escape((t.name || '?').charAt(0).toUpperCase())}</div>
            <div class="tm-hero-name">${escape(t.name || 'Anonymous')}</div>
            <div class="tm-hero-role">${fullTitle || 'Client'}</div>
          </div>
          ${t.impact && t.impact.metrics && t.impact.metrics.length > 0 ? `
            <div class="tm-hero-metrics">
              ${t.impact.metrics.map(m => `
                <div>
                  <div class="tm-hero-metric-value">${escape(m.value)}</div>
                  <div class="tm-hero-metric-label">${escape(m.label)}</div>
                </div>
              `).join('')}
            </div>
          ` : ''}
        </div>
      `;

      syncActiveIndicator();
    }

    if (sliderContainer) {
      sliderContainer.innerHTML = `
        <div class="tm-controls" role="region" aria-label="Client stories navigation">
          <div class="tm-controls-bar">
            <button type="button" class="tm-slider-arrow tm-prev" id="tmPrev" aria-label="Previous client story">
              <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M15 18l-6-6 6-6"/></svg>
            </button>
            <div class="tm-slider-dots-viewport" id="tmDotsViewport">
              <div class="tm-slider-dots" id="tmDots" role="tablist" aria-label="Select client story">
                ${testimonials.map((_, i) => `<button type="button" class="tm-slider-dot ${i === 0 ? 'active' : ''}" data-index="${i}" role="tab" aria-selected="${i === 0 ? 'true' : 'false'}" aria-label="View story ${i + 1} of ${total}"></button>`).join('')}
              </div>
            </div>
            <button type="button" class="tm-slider-arrow tm-next" id="tmNext" aria-label="Next client story">
              <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M9 18l6-6-6-6"/></svg>
            </button>
          </div>
          <div class="tm-counter" id="tmCounter" aria-live="polite">1 / ${total}</div>
        </div>
      `;
    }

    const startAutoplay = () => {
      if (self._tmTimer) clearInterval(self._tmTimer);
      if (total <= 1) return;
      if (window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
      self._tmTimer = setInterval(() => goToSlide(currentSlide + 1, false), 5000);
    };

    const stopAutoplay = () => {
      if (self._tmTimer) {
        clearInterval(self._tmTimer);
        self._tmTimer = null;
      }
    };

    function goToSlide(index, resetTimer) {
      currentSlide = ((index % total) + total) % total;
      renderSlide();
      if (resetTimer !== false) startAutoplay();
    }

    function nextSlide() { goToSlide(currentSlide + 1, true); }
    function prevSlide() { goToSlide(currentSlide - 1, true); }

    document.getElementById('tmNext')?.addEventListener('click', nextSlide);
    document.getElementById('tmPrev')?.addEventListener('click', prevSlide);
    document.querySelectorAll('.tm-slider-dot').forEach(dot => {
      dot.addEventListener('click', () => {
        const idx = parseInt(dot.getAttribute('data-index') || '0', 10);
        if (!Number.isNaN(idx)) goToSlide(idx, true);
      });
    });

    self._tmActions = {
      prevSlide,
      nextSlide,
      startAutoplay,
      stopAutoplay,
      syncActiveIndicator
    };

    if (heroContainer.dataset.swipeBound !== '1') {
      heroContainer.dataset.swipeBound = '1';
      let touchStartX = 0;
      let touchStartY = 0;
      heroContainer.addEventListener('touchstart', (e) => {
        const touch = e.changedTouches && e.changedTouches[0];
        if (!touch) return;
        touchStartX = touch.clientX;
        touchStartY = touch.clientY;
      }, { passive: true });
      heroContainer.addEventListener('touchend', (e) => {
        const touch = e.changedTouches && e.changedTouches[0];
        if (!touch || !self._tmActions) return;
        const dx = touch.clientX - touchStartX;
        const dy = touch.clientY - touchStartY;
        if (Math.abs(dx) > 40 && Math.abs(dx) > Math.abs(dy)) {
          if (dx < 0) self._tmActions.nextSlide();
          else self._tmActions.prevSlide();
        }
      }, { passive: true });
    }

    if (sectionEl && sectionEl.dataset.tmNavBound !== '1') {
      sectionEl.dataset.tmNavBound = '1';
      sectionEl.addEventListener('mouseenter', () => self._tmActions && self._tmActions.stopAutoplay());
      sectionEl.addEventListener('mouseleave', () => self._tmActions && self._tmActions.startAutoplay());
      sectionEl.addEventListener('focusin', () => self._tmActions && self._tmActions.stopAutoplay());
      sectionEl.addEventListener('focusout', (e) => {
        if (!sectionEl.contains(e.relatedTarget) && self._tmActions) self._tmActions.startAutoplay();
      });
      sectionEl.addEventListener('keydown', (e) => {
        if (!self._tmActions) return;
        if (e.key === 'ArrowLeft') { e.preventDefault(); self._tmActions.prevSlide(); }
        else if (e.key === 'ArrowRight') { e.preventDefault(); self._tmActions.nextSlide(); }
      });
      window.addEventListener('resize', () => {
        if (self._tmActions) self._tmActions.syncActiveIndicator();
      }, { passive: true });
    }

    renderSlide();
    startAutoplay();
  }

  // ===== SKILLS =====
  async loadSkills() {
    try {
      const data = await api.getSkills();
      if (data.success && Array.isArray(data.skills) && data.skills.length > 0) {
        this.skills = data.skills;
        this.renderSkills(data.skills);
        return;
      }
    } catch (error) { console.log('Using static skills data'); }
    this.skills = FALLBACK_CONTENT.skills;
    this.renderSkills(this.skills);
  }

  renderSkills(skills) {
    const cloud = document.getElementById('skillsCloud');
    if (!cloud) return;

    cloud.innerHTML = '';

    skills.forEach((skill, index) => {
      const bubble = document.createElement('button');
      bubble.type = 'button';
      bubble.setAttribute('role', 'listitem');
      bubble.setAttribute('aria-label', skill.name + ' — ' + this.getLevelText(skill.level) + ', ' + (skill.category || 'frontend'));
      bubble.setAttribute('tabindex', '0');

      let sizeClass = 'intermediate';
      if (skill.level >= 90) sizeClass = 'expert';
      else if (skill.level >= 75) sizeClass = 'advanced';
      else if (skill.level >= 50) sizeClass = 'intermediate';
      else sizeClass = 'beginner';

      const safeIcon = String(skill.icon || 'code')
        .replace(/<[^>]*>/g, ' ')
        .trim()
        .toLowerCase()
        .replace(/[\s-]+/g, '_')
        .replace(/[^a-z0-9_]/g, '')
        .slice(0, 48) || 'code';

      bubble.className = `skill-bubble ${skill.category || 'frontend'} ${sizeClass}`;
      const iconSpan = document.createElement('span');
      iconSpan.className = 'material-symbols-outlined skill-bubble-icon';
      iconSpan.setAttribute('aria-hidden', 'true');
      iconSpan.textContent = safeIcon;
      const labelSpan = document.createElement('span');
      labelSpan.className = 'skill-bubble-label';
      labelSpan.textContent = skill.name;
      bubble.appendChild(iconSpan);
      bubble.appendChild(labelSpan);

      bubble.setAttribute('data-category', skill.category || 'frontend');
      bubble.setAttribute('data-level', skill.level || 80);
      bubble.setAttribute('data-name', skill.name);
      bubble.style.animationDelay = `${index * 0.15}s`;

      bubble.addEventListener('mouseenter', (e) => {
        if (window.matchMedia('(pointer: fine)').matches) this.showSkillTooltip(e, bubble);
      });
      bubble.addEventListener('mouseleave', () => { this.hideSkillTooltip(); });
      bubble.addEventListener('mousemove', (e) => {
        if (window.matchMedia('(pointer: fine)').matches) this.moveTooltip(e);
      });
      bubble.addEventListener('click', (e) => {
        e.stopPropagation();
        const isActive = bubble.classList.contains('active-bubble');
        document.querySelectorAll('.skill-bubble').forEach(b => b.classList.remove('active-bubble'));
        this.hideSkillTooltip();
        if (!isActive) {
          bubble.classList.add('active-bubble');
          this.showSkillTooltip(e, bubble);
        }
      });
      bubble.addEventListener('keydown', (e) => {
        if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); bubble.click(); }
      });

      cloud.appendChild(bubble);
    });

    const filterBtns = document.querySelectorAll('.skills-filter-btn');
    filterBtns.forEach(btn => {
      btn.addEventListener('click', () => {
        filterBtns.forEach(b => { b.classList.remove('active'); b.setAttribute('aria-selected', 'false'); });
        btn.classList.add('active');
        btn.setAttribute('aria-selected', 'true');
        const filter = btn.getAttribute('data-filter');
        cloud.querySelectorAll('.skill-bubble').forEach(bubble => {
          if (filter === 'all' || bubble.getAttribute('data-category') === filter) {
            bubble.classList.remove('filtered-out');
            bubble.setAttribute('tabindex', '0');
          } else {
            bubble.classList.add('filtered-out');
            bubble.setAttribute('tabindex', '-1');
          }
        });
      });
    });
  }

  // Bound once in init() — dismisses active skill bubble / tooltip on outside click
  bindGlobalDismiss() {
    document.addEventListener('click', () => {
      document.querySelectorAll('.skill-bubble').forEach(b => b.classList.remove('active-bubble'));
      this.hideSkillTooltip();
    });
  }

  getLevelText(level) {
    if (level >= 90) return 'Expert';
    if (level >= 75) return 'Advanced';
    if (level >= 50) return 'Intermediate';
    return 'Beginner';
  }

  showSkillTooltip(e, bubble) {
    const tooltip = document.getElementById('skillTooltip');
    if (!tooltip) return;
    const name = bubble.getAttribute('data-name');
    const level = parseInt(bubble.getAttribute('data-level'));
    const category = bubble.getAttribute('data-category');
    const levelText = this.getLevelText(level);

    const nameEl = document.getElementById('tooltipName');
    const levelEl = document.getElementById('tooltipLevel');
    const catEl = document.getElementById('tooltipCategory');
    const fill = document.getElementById('tooltipFill');

    if (nameEl) nameEl.textContent = name;
    if (levelEl) levelEl.textContent = `${levelText} • ${level}%`;
    if (catEl) catEl.textContent = category;
    if (fill) {
      fill.style.width = '0%';
      requestAnimationFrame(() => {
        requestAnimationFrame(() => { fill.style.width = level + '%'; });
      });
    }

    tooltip.classList.add('show');
    this.moveTooltip(e);
  }

  moveTooltip(e) {
    const tooltip = document.getElementById('skillTooltip');
    if (!tooltip) return;
    const rect = tooltip.getBoundingClientRect();
    let x = e.clientX + 16;
    let y = e.clientY - rect.height - 12;
    if (x + rect.width > window.innerWidth - 10) x = e.clientX - rect.width - 16;
    if (y < 10) y = e.clientY + 24;
    tooltip.style.left = x + 'px';
    tooltip.style.top = y + 'px';
  }

  hideSkillTooltip() {
    const tooltip = document.getElementById('skillTooltip');
    if (tooltip) tooltip.classList.remove('show');
  }

  // ===== EXPERIENCE =====
  async loadExperiences() {
    try {
      const data = await api.fetchAPI('/public/experiences');
      if (data.success && Array.isArray(data.experiences) && data.experiences.length > 0) {
        this.experiences = data.experiences;
        this.buildLuxuryExperience(data.experiences);
        return;
      }
    } catch (error) {
      console.log('Using static experience data');
    }
    this.experiences = FALLBACK_CONTENT.experiences;
    this.buildLuxuryExperience(this.experiences);
  }

  initExperienceVisibility() {
    const expSection = document.getElementById('experience');
    if (!expSection) return;
    const targets = expSection.querySelectorAll(
      '.exp-intro-eyebrow, .exp-intro-headline, .exp-intro-line, .exp-intro-sub, .exp-impact-headline, .exp-prestige-headline, .exp-showcase-item, .exp-impact-card, .exp-prestige-card'
    );
    const markAll = () => targets.forEach(el => el.classList.add('visible'));
    if ('IntersectionObserver' in window) {
      const io = new IntersectionObserver((entries) => {
        if (entries.some(e => e.isIntersecting)) {
          markAll();
          io.disconnect();
        }
      }, { threshold: 0.02 });
      io.observe(expSection);
    } else {
      markAll();
    }
  }

  updateExperienceMetrics() {
    if (!this.experiences || !this.experiences.length) return;
    const impactGrid = document.getElementById('expImpactGrid');
    if (!impactGrid) return;
    const workExp = this.experiences.filter(e => e && e.type === 'work');
    let totalYears = '3+';
    if (workExp.length > 0) {
      const firstExp = workExp[workExp.length - 1];
      if (firstExp && firstExp.startDate) {
        const startYear = new Date(firstExp.startDate).getFullYear();
        if (!isNaN(startYear)) totalYears = Math.max(1, new Date().getFullYear() - startYear) + '+';
      }
    }
    const certsCount = this.experiences.filter(e => e && e.type === 'certification').length || 2;
    const projectCount = (this.projects && this.projects.length ? this.projects.length : 3) + '+';
    const techCount = (this.skills && this.skills.length ? Math.max(this.skills.length, 9) : 15) + '+';
    const metrics = [
      { icon: '📅', value: totalYears, label: 'Years Experience' },
      { icon: '🚀', value: projectCount, label: 'Projects Built' },
      { icon: '⚡', value: techCount, label: 'Technologies' },
      { icon: '📜', value: String(certsCount), label: 'Certifications' }
    ];
    const escape = this.escapeHtml.bind(this);
    impactGrid.innerHTML = metrics.map((m, i) => `
      <div class="exp-impact-card visible" style="transition-delay:${i * 0.08}s">
        <div class="exp-impact-icon">${m.icon}</div>
        <div class="exp-impact-value">${escape(m.value)}</div>
        <div class="exp-impact-label">${escape(m.label)}</div>
      </div>
    `).join('');
  }

  buildLuxuryExperience(experiences) {
    if (!experiences || experiences.length === 0) return;

    const workExp = experiences.filter(e => e && e.type === 'work');
    const eduExp = experiences.filter(e => e && (e.type === 'education' || e.type === 'certification'));
    const showcase = document.getElementById('expShowcase');
    const prestigeGrid = document.getElementById('expPrestigeGrid');

    const escape = this.escapeHtml.bind(this);
    if (showcase) {
      showcase.innerHTML = workExp.map((exp, i) => {
        const endDate = exp.current ? 'Present' : (exp.endDate ? new Date(exp.endDate).toLocaleDateString('en-US', { month: 'short', year: 'numeric' }) : '');
        const startDate = exp.startDate ? new Date(exp.startDate).toLocaleDateString('en-US', { month: 'short', year: 'numeric' }) : '';
        const borderColor = 'var(--accent-primary)';
        const iconBg = 'var(--accent-soft)';
        return `
          <div class="exp-showcase-item visible" style="transition-delay:${i * 0.08}s">
            <div class="exp-showcase-visual">
              <div class="exp-showcase-frame" style="border-left: 4px solid ${borderColor};">
                <div class="exp-showcase-icon" style="background:${iconBg};color:${borderColor};">💼</div>
                <div class="exp-showcase-org">${escape(startDate)}${endDate ? ' — ' + escape(endDate) : ''}</div>
                <h3 class="exp-showcase-role">${escape(exp.title || '')}</h3>
                ${exp.organization ? '<p class="exp-showcase-company">' + escape(exp.organization) + '</p>' : ''}
                ${exp.description ? '<p class="exp-showcase-desc">' + escape(exp.description) + '</p>' : ''}
                ${exp.skills && exp.skills.length ? '<div class="exp-showcase-skills">' + exp.skills.map(s => '<span class="exp-showcase-skill">' + escape(s) + '</span>').join('') + '</div>' : ''}
              </div>
            </div>
            <div class="exp-showcase-text">
              ${exp.achievements && exp.achievements.length ? '<div class="exp-showcase-label">Achievements</div><ul class="exp-showcase-achievements">' + exp.achievements.map(a => '<li>' + escape(a) + '</li>').join('') + '</ul>' : ''}
            </div>
          </div>
        `;
      }).join('');
    }

    this.updateExperienceMetrics();

    if (prestigeGrid && eduExp.length) {
      prestigeGrid.innerHTML = eduExp.map((exp, i) => `
        <div class="exp-prestige-card visible" style="transition-delay:${i * 0.1}s">
          <div class="exp-prestige-icon">${exp.type === 'certification' ? '📜' : '🎓'}</div>
          <h4 class="exp-prestige-degree">${escape(exp.title || '')}</h4>
          ${exp.organization ? '<p class="exp-prestige-school">' + escape(exp.organization) + '</p>' : ''}
          ${exp.description ? '<p class="exp-prestige-desc">' + escape(exp.description) + '</p>' : ''}
        </div>
      `).join('');
    }

    document.querySelectorAll('.exp-intro-eyebrow, .exp-intro-headline, .exp-intro-line, .exp-intro-sub').forEach(el => el.classList.add('visible'));
    document.querySelectorAll('.exp-impact-headline, .exp-prestige-headline').forEach(el => el.classList.add('visible'));
  }

  // ===== BLOG PREVIEW =====
  async loadBlogs() {
    try {
      const data = typeof api.getFeaturedBlogs === 'function'
        ? await api.getFeaturedBlogs(3)
        : await api.getPublicBlogs(1, 3, { featured: true });
      if (data && data.success && Array.isArray(data.blogs)) {
        this._blogsLoadedFromApi = true;
        const featuredBlogs = data.blogs.filter((b) => b && b.featured === true && b.status !== 'draft');
        this.blogs = featuredBlogs;
        this.renderHomeBlogs(featuredBlogs);
        return;
      }
    } catch (error) {
      console.log('Using static featured blog data');
    }
    this.blogs = FALLBACK_CONTENT.blogs.filter((b) => b && b.featured === true && b.status !== 'draft');
    this.renderHomeBlogs(this.blogs);
  }

  renderHomeBlogs(blogs) {
    const grid = document.getElementById('homeBlogGrid');
    if (!grid) return;

    const featuredList = Array.isArray(blogs)
      ? blogs.filter((b) => b && b.featured === true && b.status !== 'draft').slice(0, 3)
      : [];

    if (featuredList.length === 0) {
      grid.innerHTML = `
        <div class="blog-empty-state" style="grid-column:1 / -1;width:100%;max-width:560px;margin:0 auto;padding:2.25rem 1.5rem;text-align:center;background:var(--bg-card);border:1px dashed var(--border-color);border-radius:var(--radius-xl);">
          <p style="font-size:1rem;font-weight:600;color:var(--text-primary);margin:0 0 0.5rem;">No featured articles selected for the homepage yet</p>
          <p style="font-size:0.88rem;color:var(--text-secondary);margin:0 0 1.1rem;">Browse the full journal to read all published engineering notes and articles.</p>
          <a href="/blog.html" class="btn btn-primary" style="display:inline-flex;align-items:center;gap:6px;text-decoration:none;">Browse All Articles →</a>
        </div>
      `;
      if (typeof window.refreshScrollReveals === 'function') {
        window.refreshScrollReveals();
      }
      return;
    }

    const escape = this.escapeHtml.bind(this);
    grid.innerHTML = featuredList.map((post, idx) => {
      const slug = post.slug || post._id || '';
      const fallbackSvg = `/og-image/blog/${encodeURIComponent(slug)}.svg`;
      const cover = post.coverImage || fallbackSvg;
      const dateStr = post.publishedAt
        ? new Date(post.publishedAt).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' })
        : '';
      const readTime = Number(post.readTime) || 3;

      return `
        <a href="/blog/${encodeURIComponent(slug)}" class="blog-card reveal" style="transition-delay:${Math.min(idx, 3) * 0.08}s">
          <div class="blog-card-image">
            <img src="${escape(cover)}" alt="${escape(post.coverImageAlt || post.title || 'Article')}" loading="lazy" referrerpolicy="no-referrer" onerror="this.onerror=null;this.src='${escape(fallbackSvg)}'" />
            <span class="blog-card-category">${escape(post.category || 'engineering')}</span>
          </div>
          <div class="blog-card-body">
            <h3 class="blog-card-title">${escape(post.title || '')}</h3>
            <p class="blog-card-excerpt">${escape(post.excerpt || post.subtitle || '')}</p>
            <div class="blog-card-meta">
              <span>${escape(dateStr)}</span>
              <span>${readTime} min read · ♥ ${Number(post.likes) || 0}</span>
            </div>
          </div>
        </a>
      `;
    }).join('');

    if (typeof window.refreshScrollReveals === 'function') {
      window.refreshScrollReveals();
    }
  }
  extractGithubUsername(url) {
    const raw = String(url || '').trim();
    if (!raw) return 'geeooh25';
    const m = raw.match(/github\.com\/([a-zA-Z0-9-]+)/i);
    if (m && m[1]) return m[1];
    if (/^[a-zA-Z0-9-]+$/.test(raw)) return raw;
    return 'geeooh25';
  }

  // ===== GITHUB STATS =====
  async loadGitHubStats(usernameOverride) {
    const GITHUB_USERNAME = usernameOverride || this.extractGithubUsername(this.settings?.socialLinks?.github);
    this._loadedGithubUser = GITHUB_USERNAME;
    const GITHUB_API_BASE = 'https://api.github.com';
    const REQUEST_TIMEOUT_MS = 8000;
    const githubStatsEl = document.getElementById('githubStats');
    if (!githubStatsEl) return;

    const loadingEl = document.getElementById('githubLoading');
    const errorEl   = document.getElementById('githubError');
    const retryBtn  = document.getElementById('githubRetry');
    const updatedEl = document.getElementById('githubUpdated');
    const subtitleEl = document.getElementById('githubSubtitle');

    // --- state helpers (belt-and-suspenders: hidden attr + inline display) ---
    const showLoading = () => {
      if (loadingEl) { loadingEl.hidden = false; loadingEl.style.display = ''; }
      if (errorEl)   { errorEl.hidden = true;   errorEl.style.display = 'none'; }
      githubStatsEl.hidden = true;
      githubStatsEl.style.display = 'none';
    };
    const showStats = () => {
      if (loadingEl) { loadingEl.hidden = true; loadingEl.style.display = 'none'; }
      if (errorEl)   { errorEl.hidden = true;   errorEl.style.display = 'none'; }
      githubStatsEl.hidden = false;
      githubStatsEl.style.display = '';   // defer to your .github-stats CSS
    };
    const showError = () => {
      if (loadingEl) { loadingEl.hidden = true; loadingEl.style.display = 'none'; }
      if (errorEl)   { errorEl.hidden = false; errorEl.style.display = ''; }
      githubStatsEl.hidden = true;
      githubStatsEl.style.display = 'none';
    };

    const fetchWithTimeout = async (url, options = {}) => {
      const controller = new AbortController();
      const timeoutId = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
      try {
        return await fetch(url, { ...options, signal: controller.signal });
      } catch (error) {
        if (error.name === 'AbortError') throw new Error('Request timed out');
        throw error;
      } finally {
        clearTimeout(timeoutId);
      }
    };

    const fallbackMetrics = [
      { icon: '📦', value: '25', label: 'Repositories' },
      { icon: '⭐', value: '12', label: 'Stars Earned' },
      { icon: '⑂', value: '2',  label: 'Forks' },
      { icon: '👥', value: '8',  label: 'Followers' }
    ];

    // wire retry button ONCE (guard against duplicate binding on re-runs)
    if (retryBtn && !retryBtn.dataset.bound) {
      retryBtn.dataset.bound = '1';
      retryBtn.addEventListener('click', () => {
        try { sessionStorage.removeItem(`gh-stats-${GITHUB_USERNAME}`); } catch {}
        this.loadGitHubStats();
      });
    }

    // reset UI to loading state
    showLoading();

    // --- cache check (1h TTL, sessionStorage) ---
    const CACHE_KEY = `gh-stats-${GITHUB_USERNAME}`;
    const CACHE_TTL = 1000 * 60 * 60;
    try {
      const cached = sessionStorage.getItem(CACHE_KEY);
      if (cached) {
        const { t, data } = JSON.parse(cached);
        if (Date.now() - t < CACHE_TTL && data && data.metrics) {
          this.renderGitHubMetrics(data.metrics);
         // this._applyGitHubExtras(data);
          showStats();
          if (updatedEl) updatedEl.textContent =
            `Last updated ${new Date(data.fetchedAt).toLocaleTimeString()} · Data from public GitHub API (cached)`;
          return;
        }
      }
    } catch { /* ignore cache errors */ }

    try {
      const [profileRes, reposRes] = await Promise.all([
        fetchWithTimeout(`${GITHUB_API_BASE}/users/${GITHUB_USERNAME}`),
        fetchWithTimeout(`${GITHUB_API_BASE}/users/${GITHUB_USERNAME}/repos?per_page=100&sort=updated&type=owner`)
      ]);
      if (!profileRes.ok || !reposRes.ok) throw new Error('GitHub API request failed');

      const profile = await profileRes.json();
      const repos   = await reposRes.json();

      const myForks    = repos.filter(r => r.fork);
      const originals  = repos.filter(r => !r.fork);
      const totalStars = originals.reduce((s, r) => s + (r.stargazers_count || 0), 0);

      const metrics = [
        { icon: '📦', value: String(profile.public_repos || repos.length), label: 'Repositories' },
        { icon: '⭐', value: String(totalStars),                          label: 'Stars Earned' },
        { icon: '⑂',  value: String(myForks.length),                      label: 'Forks' },
        { icon: '👥', value: String(profile.followers || 0),              label: 'Followers' }
      ];

      const payload = {
        metrics,
        forks: myForks.map(f => ({ name: f.name, url: f.html_url })),
        fetchedAt: Date.now()
      };

      try { sessionStorage.setItem(CACHE_KEY, JSON.stringify({ t: payload.fetchedAt, data: payload })); } catch {}

      this.renderGitHubMetrics(metrics);
      // this._applyGitHubExtras(payload);
      showStats();
      if (updatedEl) updatedEl.textContent =
        `Last updated ${new Date(payload.fetchedAt).toLocaleTimeString()} · Data from public GitHub API`;
    } catch (error) {
      console.warn('GitHub fetch failed:', error.message);
      // show fallback numbers + error note (keeps section populated, not blank)
      this.renderGitHubMetrics(fallbackMetrics);
      showStats();
      if (subtitleEl) subtitleEl.textContent = 'Live stats unavailable — showing cached fallback';
      if (updatedEl) updatedEl.textContent = `Could not load live data (${error.message})`;
    }
  }

  // Applies the non-grid extras: subtitle "Forked: …" line
  /*applyGitHubExtras(payload) {
    const subtitleEl = document.getElementById('githubSubtitle');
    if (!subtitleEl) return;
    const forks = payload && payload.forks ? payload.forks : [];
    if (forks.length) {
      subtitleEl.innerHTML = 'Forked: ' + forks
        .map(f => `<a href="${f.url}" target="_blank" rel="noopener">${f.name}</a>`)
        .join(', ');
    } else {
      subtitleEl.textContent = '';
    }
  } */

  renderGitHubMetrics(metrics) {
    const container = document.getElementById('githubStats');
    if (!container) return;

    // Ensure loader/error are hidden whenever metrics render (defensive; harmless if already hidden)
    const loading = document.getElementById('githubLoading');
    const error   = document.getElementById('githubError');
    if (loading) { loading.hidden = true; loading.style.display = 'none'; }
    if (error)   { error.hidden = true;   error.style.display = 'none'; }
    container.hidden = false;
    container.style.display = '';

    container.innerHTML = metrics.map((m, i) => `
      <div class="stat-card reveal" style="transition-delay:${i * 0.1}s">
        <div class="stat-icon">${m.icon}</div>
        <div class="stat-number">${m.value}</div>
        <div class="stat-label">${m.label}</div>
      </div>
    `).join('');

    if (typeof window.refreshScrollReveals === 'function') {
      window.refreshScrollReveals();
    }
  }

  // ===== SETTINGS =====
  async loadSettings() {
    try {
      const data = await api.getSettings();
      if (data.success && data.settings) {
        this.settings = data.settings;
        this.applySettings(data.settings);
      }
    } catch (error) { console.log('Using default settings'); }
  }

  applySettings(settings) {
    if (!settings) return;
    if (typeof window.geeoohApplyPublicChrome === 'function') {
      window.geeoohApplyPublicChrome(settings);
    }

    const seoTitle = settings.seo?.metaTitle || settings.seoTitle;
    const seoDesc = settings.seo?.metaDescription || settings.siteDescription;
    if (seoTitle) {
      document.title = seoTitle;
    }
    if (seoDesc) {
      const metaDesc = document.querySelector('meta[name="description"]');
      if (metaDesc) metaDesc.setAttribute('content', seoDesc);
    }

    if (settings.heroSection) {
      const h = settings.heroSection;
      const title = document.querySelector('.title-line');
      const subtitle = document.querySelector('.title-highlight');
      const desc = document.getElementById('heroDescription');
      const badge = document.querySelector('.hero-badge');
      const heroPhoto = document.querySelector('#idPhoto img');
      const primaryCta = document.querySelector('.hero-cta .btn-primary span');
      const secondaryCta = document.querySelector('.hero-cta .btn-outline span');
      if (title && h.title) title.textContent = h.title;
      if (subtitle && h.subtitle) subtitle.textContent = h.subtitle;
      if (desc && h.description) desc.textContent = h.description;
      const badgeLabel = h.badge || h.badgeText;
      if (badge && badgeLabel) {
        const dot = badge.querySelector('.badge-dot');
        badge.textContent = '';
        if (dot) badge.appendChild(dot);
        badge.append(' ' + badgeLabel);
      }
      const priLabel = h.primaryCtaLabel || h.ctaPrimaryText;
      const secLabel = h.secondaryCtaLabel || h.ctaSecondaryText;
      if (primaryCta && priLabel) primaryCta.textContent = priLabel;
      if (secondaryCta && secLabel) secondaryCta.textContent = secLabel;
      if (heroPhoto && h.profileImage) heroPhoto.src = h.profileImage;
    }

    if (settings.socialLinks?.github) {
      const ghUser = this.extractGithubUsername(settings.socialLinks.github);
      if (ghUser && this._loadedGithubUser && ghUser !== this._loadedGithubUser) {
        this.loadGitHubStats(ghUser);
      }
    }

    if (settings.aboutSection) {
      const ab = settings.aboutSection;
      const aboutTitle = document.querySelector('.about-section-title');
      const aboutSub = document.getElementById('aboutSubheading');
      const aboutBio = document.getElementById('aboutBio');
      const aboutSig = document.getElementById('aboutSignatureLine');
      const aboutCaption = document.getElementById('aboutImageReveal');
      const headingVal = ab.heading || ab.headline;
      const captionVal = ab.workspaceCaption || ab.caption;
      if (aboutTitle && headingVal) aboutTitle.textContent = headingVal;
      if (aboutSub) {
        const subVal = String(ab.subheading || '').trim();
        aboutSub.textContent = subVal;
        aboutSub.hidden = !subVal;
      }
      if (aboutBio) {
        const bioVal = String(ab.bio || '').trim();
        aboutBio.textContent = bioVal;
        aboutBio.hidden = !bioVal;
      }
      if (aboutSig && ab.signatureLine) aboutSig.textContent = ab.signatureLine;
      if (aboutCaption) {
        if (captionVal) {
          aboutCaption.dataset.workspaceCaption = captionVal;
          aboutCaption.textContent = captionVal;
        }
        if (ab.hoverQuote) {
          aboutCaption.dataset.hoverQuote = ab.hoverQuote;
        }
      }
    }

    const nlSection = document.getElementById('newsletter');
    const nl = settings.newsletterSection || settings.newsletter;
    if (nl) {
      if (nlSection) {
        nlSection.style.display = nl.enabled === false ? 'none' : '';
      }
      const nlEyebrow = document.querySelector('#newsletter .section-eyebrow, #newsletter .newsletter-eyebrow');
      const nlTitle = document.getElementById('homeNewsletterTitle');
      const nlText = document.getElementById('homeNewsletterText');
      const nlBtnLabel = document.getElementById('homeNewsletterBtnLabel');
      const nlHeading = nl.heading || nl.title;
      if (nlEyebrow && nl.eyebrow) nlEyebrow.textContent = nl.eyebrow;
      if (nlTitle && nlHeading) nlTitle.textContent = nlHeading;
      if (nlText && nl.subtitle) nlText.textContent = nl.subtitle;
      if (nlBtnLabel && nl.buttonText) nlBtnLabel.textContent = nl.buttonText;
    }

    if (settings.contactInfo) {
      const c = settings.contactInfo;
      const cHeading = document.querySelector('.contact-heading');
      const cLead = document.querySelector('.contact-lead');
      if (cHeading && c.heading) cHeading.textContent = c.heading;
      if (cLead && c.lead) cLead.textContent = c.lead;
      if (c.email) {
        document.querySelectorAll('.email-badge a, .contact-detail a[href^="mailto:"]').forEach((a) => {
          a.href = 'mailto:' + c.email;
          a.textContent = c.email;
        });
        document.querySelectorAll('.contact-copy-btn[data-copy*="@"]').forEach((btn) => {
          btn.setAttribute('data-copy', c.email);
        });
      }
      if (c.phone) {
        document.querySelectorAll('.contact-detail a[href^="tel:"]').forEach((a) => {
          a.href = 'tel:' + c.phone.replace(/\s+/g, '');
          a.textContent = c.phone;
        });
        document.querySelectorAll('.contact-copy-btn[data-copy^="+"]').forEach((btn) => {
          btn.setAttribute('data-copy', c.phone);
        });
      }
    }

    if (settings.discoveryRing) {
      const ring = settings.discoveryRing;
      const ringSub = document.querySelector('.id-space-subtitle');
      const hintEl = document.getElementById('idHintText');
      const idHint = document.getElementById('idHint');
      const idReveal = document.getElementById('idReveal');
      const idOverlay = document.querySelector('.id-photo-overlay');
      const idPhoto = document.getElementById('idPhoto');
      if (ringSub && ring.title) ringSub.textContent = ring.title;
      if (hintEl && ring.hintText) hintEl.textContent = ring.hintText;
      const enabled = ring.enabled !== false;
      if (idHint) idHint.style.display = enabled ? '' : 'none';
      if (idReveal) idReveal.style.display = enabled ? '' : 'none';
      if (idOverlay) idOverlay.style.display = enabled ? '' : 'none';
      if (idPhoto) {
        idPhoto.style.pointerEvents = enabled ? '' : 'none';
        idPhoto.setAttribute('aria-disabled', String(!enabled));
      }
    }
  }

  // ===== COMPONENTS =====
  initComponents() {
    this.initContactForm();
    this.initContactEnhancements();
    this.initNewsletterForm();
    this.initTiltEffect();
  }

  initNewsletterForm() {
    const form = document.getElementById('newsletterForm');
    if (!form || form.dataset.bound === '1') return;
    form.dataset.bound = '1';

    const statusEl = document.getElementById('newsletterStatus');
    const setStatus = (msg, kind) => {
      if (!statusEl) return;
      if (!msg) {
        statusEl.hidden = true;
        statusEl.textContent = '';
        statusEl.className = 'contact-form-status';
        return;
      }
      statusEl.hidden = false;
      statusEl.textContent = msg;
      statusEl.className = 'contact-form-status ' + (kind || 'is-success');
    };

    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      if (form.dataset.submitting === '1') return;

      const emailInput = form.querySelector('#newsletterEmail');
      const hpInput = form.querySelector('#newsletterWebsite');
      const btn = form.querySelector('button[type="submit"]');
      const email = (emailInput?.value || '').trim();

      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
        setStatus('Please enter a valid email address.', 'is-error');
        emailInput?.focus();
        return;
      }

      form.dataset.submitting = '1';
      setStatus('', '');
      const prevBtnHTML = btn ? btn.innerHTML : '';
      if (btn) {
        btn.disabled = true;
        btn.textContent = 'Subscribing...';
      }

      try {
        const res = await api.subscribeNewsletter({
          email,
          source: 'homepage',
          website: hpInput ? hpInput.value : ''
        });
        if (res && res.success) {
          setStatus(res.message || "You're subscribed!", res.alreadySubscribed ? 'is-warning' : 'is-success');
          toast(res.alreadySubscribed ? 'Already subscribed!' : 'Welcome aboard! Subscribed.', res.alreadySubscribed ? 'info' : 'success');
          if (!res.alreadySubscribed) form.reset();
        } else {
          setStatus((res && res.message) || 'Could not subscribe right now.', 'is-error');
        }
      } catch (err) {
        const msg = (err && err.message) || 'Could not subscribe right now.';
        setStatus(msg, 'is-error');
        toast(msg, 'error');
      } finally {
        form.dataset.submitting = '0';
        if (btn) {
          btn.disabled = false;
          btn.innerHTML = prevBtnHTML;
        }
      }
    });
  }

  initContactForm() {
    const form = document.getElementById('contactForm');
    if (!form) return;

    const statusEl = document.getElementById('contactFormStatus');
    const setStatus = (msg, kind) => {
      if (!statusEl) return;
      if (!msg) {
        statusEl.hidden = true;
        statusEl.textContent = '';
        statusEl.className = 'contact-form-status';
        return;
      }
      statusEl.hidden = false;
      statusEl.textContent = msg;
      statusEl.className = 'contact-form-status ' + (kind || 'is-warning');
    };

    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      if (form.dataset.submitting === '1') return;

      const nameVal = (form.querySelector('#name')?.value || '').trim();
      const emailVal = (form.querySelector('#email')?.value || '').trim();
      const subjectVal = (form.querySelector('#subject')?.value || '').trim();
      const contentVal = (form.querySelector('#message')?.value || '').trim();
      const hpVal = (form.querySelector('#contactWebsite')?.value || '').trim();

      if (nameVal.length < 2) {
        setStatus('Please enter your name (at least 2 characters).', 'is-error');
        form.querySelector('#name')?.focus();
        return;
      }
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(emailVal)) {
        setStatus('Please enter a valid email address.', 'is-error');
        form.querySelector('#email')?.focus();
        return;
      }
      if (contentVal.length < 5) {
        setStatus('Please write a short description of your project or inquiry.', 'is-error');
        form.querySelector('#message')?.focus();
        return;
      }

      const submitBtn = form.querySelector('.submit-btn');
      const originalHTML = submitBtn ? submitBtn.innerHTML : '';
      form.dataset.submitting = '1';
      setStatus('', '');
      if (submitBtn) {
        submitBtn.disabled = true;
        submitBtn.textContent = 'Sending...';
      }

      try {
        const result = await api.sendContactMessage({
          name: nameVal,
          email: emailVal,
          subject: subjectVal,
          content: contentVal,
          website: hpVal
        });
        if (result.success) {
          if (result.emailSent) {
            setStatus(result.message || "Inquiry saved and emailed to Ganiyu Usman. Thank you!", 'is-success');
            toast('Inquiry sent and emailed!', 'success');
          } else {
            setStatus(
              result.message ||
              "Your message has been saved to GEEOOH's inbox for follow-up. Direct email relay is not configured on this server yet.",
              'is-warning'
            );
            toast("Saved to GEEOOH's inbox!", 'info');
          }
          form.reset();
        } else {
          const errMsg = result.message || 'Could not submit inquiry. Please try again.';
          setStatus(errMsg, 'is-error');
          toast(errMsg, 'error');
        }
      } catch (error) {
        const errMsg = (error && error.message) ? error.message : 'Failed to send. Please try again.';
        setStatus(errMsg, 'is-error');
        toast(errMsg, 'error');
      } finally {
        form.dataset.submitting = '0';
        if (submitBtn) {
          submitBtn.disabled = false;
          submitBtn.innerHTML = originalHTML;
        }
      }
    });
  }

  initContactEnhancements() {
    document.querySelectorAll('.contact-copy-btn[data-copy]').forEach((btn) => {
      if (btn.dataset.bound === '1') return;
      btn.dataset.bound = '1';
      btn.addEventListener('click', async () => {
        const val = btn.getAttribute('data-copy') || '';
        if (!val) return;
        let copied = false;
        try {
          if (navigator.clipboard && navigator.clipboard.writeText) {
            await navigator.clipboard.writeText(val);
            copied = true;
          }
        } catch (_) {}
        if (!copied) {
          try {
            const ta = document.createElement('textarea');
            ta.value = val;
            ta.style.cssText = 'position:fixed;opacity:0;';
            document.body.appendChild(ta);
            ta.select();
            copied = document.execCommand('copy');
            ta.remove();
          } catch (_) {}
        }
        if (copied) {
          btn.classList.add('copied');
          const label = btn.querySelector('span:last-child');
          const prev = label ? label.textContent : 'Copy';
          if (label) label.textContent = 'Copied';
          toast(`Copied ${val}`, 'success', 2000);
          setTimeout(() => {
            btn.classList.remove('copied');
            if (label) label.textContent = prev;
          }, 2000);
        } else {
          toast('Copy failed — please select and copy manually.', 'error');
        }
      });
    });

    const resumeBtn = document.getElementById('resumeDownloadBtn');
    const resumeNote = document.getElementById('resumeStatusNote');
    if (resumeBtn && !resumeBtn.dataset.bound) {
      resumeBtn.dataset.bound = '1';
      resumeBtn.addEventListener('click', async () => {
        const apiBase = (window.API_CONFIG && window.API_CONFIG.BASE_URL)
          ? window.API_CONFIG.BASE_URL.replace(/\/$/, '')
          : '/api/v1';
        const prevDisabled = resumeBtn.disabled;
        resumeBtn.disabled = true;
        try {
          const resp = await fetch(`${apiBase}/public/resume`, { method: 'GET' });
          const ct = (resp.headers.get('content-type') || '').toLowerCase();
          if (!resp.ok || ct.indexOf('application/json') !== -1) {
            let msg = 'Résumé PDF has not been uploaded to the site yet.';
            try {
              const json = await resp.json();
              if (json && json.message) msg = json.message;
            } catch (_) {}
            if (resumeNote) {
              resumeNote.hidden = false;
              resumeNote.textContent = msg;
            }
            toast(msg, 'info');
            return;
          }
          const blob = await resp.blob();
          const blobUrl = URL.createObjectURL(blob);
          const a = document.createElement('a');
          a.href = blobUrl;
          a.download = 'Ganiyu-Usman-GEEOOH-Resume.pdf';
          document.body.appendChild(a);
          a.click();
          a.remove();
          setTimeout(() => URL.revokeObjectURL(blobUrl), 1500);
          if (resumeNote) {
            resumeNote.hidden = true;
            resumeNote.textContent = '';
          }
          toast('Downloading Résumé PDF...', 'success');
        } catch (_) {
          const msg = 'Could not check résumé file right now.';
          if (resumeNote) {
            resumeNote.hidden = false;
            resumeNote.textContent = msg;
          }
          toast(msg, 'error');
        } finally {
          resumeBtn.disabled = prevDisabled;
        }
      });
    }
  }

  initTiltEffect() {
    document.querySelectorAll('[data-tilt]').forEach(el => {
      el.addEventListener('mousemove', (e) => {
        const rect = el.getBoundingClientRect();
        const x = e.clientX - rect.left;
        const y = e.clientY - rect.top;
        const rotateX = ((y - rect.height/2) / (rect.height/2)) * -10;
        const rotateY = ((x - rect.width/2) / (rect.width/2)) * 10;
        el.style.transform = `perspective(1000px) rotateX(${rotateX}deg) rotateY(${rotateY}deg)`;
      });
      el.addEventListener('mouseleave', () => { el.style.transform = 'perspective(1000px) rotateX(0) rotateY(0)'; });
    });
  }

  initExpandClose() {
    const overlay = document.getElementById('projectExpandOverlay');
    const closeBtn = document.getElementById('projectExpandClose');
    if (!overlay) return;
    if (closeBtn) {
      closeBtn.addEventListener('click', () => {
        overlay.classList.remove('active');
        document.body.style.overflow = '';
      });
    }
    overlay.addEventListener('click', (e) => {
      if (e.target === overlay) {
        overlay.classList.remove('active');
        document.body.style.overflow = '';
      }
    });
    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape' && overlay.classList.contains('active')) {
        overlay.classList.remove('active');
        document.body.style.overflow = '';
      }
    });
  }

  useFallbackContent() {
    if (!this._projectsLoadedFromApi && !this.projects.length) {
      this.projects = FALLBACK_CONTENT.projects.filter(p => p.featured === true && p.status !== 'draft');
      this.renderProjects(this.projects);
      this.renderProjectFilters(this.projects);
    }
    if (!this.skills.length) {
      this.skills = FALLBACK_CONTENT.skills;
      this.renderSkills(this.skills);
    }
    if (!this.experiences.length) {
      this.experiences = FALLBACK_CONTENT.experiences;
      this.buildLuxuryExperience(this.experiences);
    }
    if (!this._blogsLoadedFromApi && !this.blogs.length) {
      this.blogs = FALLBACK_CONTENT.blogs.filter((b) => b && b.featured === true && b.status !== 'draft');
      this.renderHomeBlogs(this.blogs);
    }
    if (!this._testimonialsLoadedFromApi && !this.testimonials.length) {
      this.testimonials = FALLBACK_CONTENT.testimonials;
      this.setTestimonialsSectionVisible(this.testimonials.length > 0);
      this.buildTestimonials(this.testimonials);
    } else if (this._testimonialsLoadedFromApi && !this.testimonials.length) {
      this.setTestimonialsSectionVisible(false);
    }
    if (typeof window.refreshScrollReveals === 'function') {
      window.refreshScrollReveals();
    }
    window.__geeoohContentLoaded = true;
    window.dispatchEvent(new CustomEvent('content-loaded'));
  }
}

const FALLBACK_CONTENT = {
  projects: [
    {
      _id: 'p1',
      title: 'Institutional Crypto & Stock Analytics Engine',
      slug: 'fintech-analytics-engine',
      category: 'fullstack',
      featured: true,
      description: 'Ultra-low-latency financial dashboard with streaming order book, real-time depth charts, and automated portfolio rebalancing.',
      technologies: ['React 19', 'TypeScript', 'Node.js', 'Socket.IO', 'Tailwind CSS'],
      images: [],
      stats: { stars: 142, forks: 28 },
      links: { live: '#', github: 'https://github.com/geeooh25' }
    },
    {
      _id: 'p2',
      title: 'Collaborative Real-time Canvas & Whiteboard',
      slug: 'collab-canvas-whiteboard',
      category: 'frontend',
      featured: true,
      description: 'Multi-user infinite vector workspace with CRDT-based shape syncing, peer cursor tracking, and instant export.',
      technologies: ['TypeScript', 'Konva', 'WebSockets', 'Tailwind CSS'],
      images: [],
      stats: { stars: 98, forks: 19 },
      links: { live: '#', github: 'https://github.com/geeooh25' }
    },
    {
      _id: 'p3',
      title: 'AI Code Intelligence & Telemetry Platform',
      slug: 'ai-telemetry-platform',
      category: 'backend',
      featured: false,
      description: 'Distributed event processing system analyzing AST telemetry, crash logs, and developer productivity metrics.',
      technologies: ['Node.js', 'Express', 'PostgreSQL', 'Docker'],
      images: [],
      stats: { stars: 215, forks: 44 },
      links: { live: '#', github: 'https://github.com/geeooh25' }
    }
  ],
  blogs: [
    {
      _id: 'blog_realtime_handover',
      title: 'Designing Privacy-First AI to Human Chat Handover',
      slug: 'privacy-first-ai-human-handover',
      excerpt: 'How I structured visitor consent, selective transcript sharing, and multi-channel WebSocket sync so visitors stay in control before speaking with a real human.',
      category: 'architecture',
      coverImage: '/og-image/blog/privacy-first-ai-human-handover.svg',
      readTime: 3,
      likes: 4,
      featured: true,
      status: 'published',
      publishedAt: '2026-11-25T09:09:29.910Z'
    },
    {
      _id: 'blog_details_feel',
      title: 'Why the 200ms Details Shape How Software Feels',
      slug: 'why-200ms-details-shape-software',
      excerpt: 'Notes on debugging root causes instead of guessing, tightening theme consistency, and caring about the tiny interaction edges users feel.',
      category: 'engineering',
      coverImage: '/og-image/blog/why-200ms-details-shape-software.svg',
      readTime: 2,
      likes: 2,
      featured: false,
      status: 'published',
      publishedAt: '2026-11-25T09:09:29.910Z'
    }
  ],
  skills: [
    { _id: 'sk1', name: 'React / Next.js', level: 95, category: 'frontend' },
    { _id: 'sk2', name: 'TypeScript', level: 92, category: 'frontend' },
    { _id: 'sk3', name: 'Tailwind CSS', level: 96, category: 'frontend' },
    { _id: 'sk4', name: 'Node.js & Express', level: 90, category: 'backend' },
    { _id: 'sk5', name: 'Socket.IO / WebSockets', level: 94, category: 'backend' },
    { _id: 'sk6', name: 'PostgreSQL / SQL', level: 85, category: 'database' },
    { _id: 'sk7', name: 'REST & GraphQL APIs', level: 88, category: 'backend' },
    { _id: 'sk8', name: 'System Architecture', level: 86, category: 'tools' },
    { _id: 'sk9', name: 'Docker & CI/CD', level: 80, category: 'tools' }
  ],
  experiences: [
    {
      _id: 'exp1',
      type: 'work',
      title: 'Lead Full-Stack Engineer',
      organization: 'Apex Digital Labs',
      startDate: '2023-01-15',
      current: true,
      description: 'Architecting high-scale web platforms, real-time messaging subsystems, and design systems for enterprise clients.',
      skills: ['React', 'Node.js', 'Socket.IO', 'TypeScript', 'System Architecture'],
      achievements: [
        'Engineered real-time notification engine processing 50k+ events/sec with zero packet loss.',
        'Reduced web app interaction latency by 45% through predictive state updates.'
      ]
    },
    {
      _id: 'exp2',
      type: 'work',
      title: 'Senior Frontend Developer',
      organization: 'Nova Cloud Systems',
      startDate: '2021-06-01',
      endDate: '2022-12-30',
      current: false,
      description: 'Developed responsive client dashboards, interactive data visualizers, and offline PWA workflows.',
      skills: ['TypeScript', 'React', 'Tailwind CSS', 'WebSockets'],
      achievements: [
        'Led migration of monolithic frontend to modular micro-frontends with zero downtime.'
      ]
    },
    {
      _id: 'exp3',
      type: 'education',
      title: 'B.Sc. in Computer Science',
      organization: 'Federal University of Technology',
      description: 'Specialized in Software Engineering, Distributed Systems, and Human-Computer Interaction.'
    }
  ],
  testimonials: [
    {
      _id: 'tm1',
      name: 'Elena Rostova',
      role: 'VP of Product',
      company: 'FintechStream Global',
      quote: 'Ganiyu transformed our dashboard performance. Message synchronization and real-time updates are flawlessly responsive, delivering a 40% boost in user retention.',
      impact: { metrics: [{ value: '40%', label: 'Retention Boost' }, { value: '<30ms', label: 'Message Latency' }] }
    },
    {
      _id: 'tm2',
      name: 'Marcus Vance',
      role: 'Chief Technology Officer',
      company: 'CloudPulse Technologies',
      quote: 'Working with Ganiyu is a breath of fresh air. High engineering standards, meticulous UI detail, and deep understanding of real-time multi-user synchronization.',
      impact: { metrics: [{ value: '99.99%', label: 'Uptime' }, { value: '3x', label: 'Dev Velocity' }] }
    }
  ]
};

// ===== TOAST HELPER (self-contained, no CSS dependency) =====
function toast(message, type = 'info', duration = 3200) {
  let container = document.getElementById('__toastContainer');
  if (!container) {
    container = document.createElement('div');
    container.id = '__toastContainer';
    container.style.cssText = [
      'position:fixed', 'right:20px', 'bottom:20px', 'z-index:99999',
      'display:flex', 'flex-direction:column', 'gap:10px',
      'pointer-events:none', 'max-width:min(360px, 90vw)'
    ].join(';');
    document.body.appendChild(container);
  }

  const colors = {
    success: { bg: '#16a34a', fg: '#ffffff' },
    error:   { bg: '#dc2626', fg: '#ffffff' },
    info:    { bg: '#1f2937', fg: '#ffffff' }
  }[type] || { bg: '#1f2937', fg: '#ffffff' };

  const el = document.createElement('div');
  el.setAttribute('role', 'status');
  el.textContent = message;
  el.style.cssText = [
    `background:${colors.bg}`, `color:${colors.fg}`,
    'padding:12px 16px', 'border-radius:10px',
    'font:14px/1.4 system-ui, -apple-system, Segoe UI, Roboto, sans-serif',
    'box-shadow:0 8px 24px rgba(0,0,0,.25)',
    'transform:translateY(12px)', 'opacity:0',
    'transition:transform .25s ease, opacity .25s ease',
    'pointer-events:auto'
  ].join(';');

  container.appendChild(el);
  requestAnimationFrame(() => {
    el.style.transform = 'translateY(0)';
    el.style.opacity = '1';
  });

  setTimeout(() => {
    el.style.transform = 'translateY(12px)';
    el.style.opacity = '0';
    setTimeout(() => el.remove(), 300);
  }, duration);
}

// ===== EVENT DELEGATION =====
document.addEventListener('mousemove', function(e) {
  const frame = e.target.closest('.exp-showcase-frame');
  if (!frame) return;
  const rect = frame.getBoundingClientRect();
  frame.style.setProperty('--mouse-x', (e.clientX - rect.left) + 'px');
  frame.style.setProperty('--mouse-y', (e.clientY - rect.top) + 'px');
}, { passive: true });

// ===== INITIALIZE =====
function initPortfolioApp() {
  if (!window.portfolioApp) {
    window.portfolioApp = new PortfolioApp();
  }
}
if (document.readyState !== 'loading') initPortfolioApp();
else document.addEventListener('DOMContentLoaded', initPortfolioApp);