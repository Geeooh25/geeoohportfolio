(function () {
  'use strict';

  function esc(str) {
    if (str === null || str === undefined) return '';
    return String(str)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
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

  function showToast(msg) {
    const toast = document.getElementById('pdCopyToast');
    if (!toast) return;
    toast.textContent = msg;
    toast.classList.add('show');
    setTimeout(() => toast.classList.remove('show'), 2500);
  }

  let allProjects = [];
  let activeCategory = 'all';
  let searchQuery = '';

  function setupMobileNav() {
    const burger = document.getElementById('hamburgerBtn');
    const nav = document.getElementById('navbar');
    const overlay = document.getElementById('overlay');
    if (!burger || !nav) return;
    const toggle = (open) => {
      const state = open !== undefined ? open : !nav.classList.contains('open');
      nav.classList.toggle('open', state);
      burger.classList.toggle('active', state);
      burger.setAttribute('aria-expanded', String(state));
      document.body.classList.toggle('menu-open', Boolean(state));
      if (overlay) overlay.classList.toggle('active', state);
      if (state && window.chatWidget && window.chatWidget.isOpen && typeof window.chatWidget.closeChat === 'function') {
        window.chatWidget.closeChat();
      }
    };
    burger.addEventListener('click', () => toggle());
    if (overlay) overlay.addEventListener('click', () => toggle(false));
  }

  function getFilteredProjects() {
    return allProjects.filter((p) => {
      const matchesCat = activeCategory === 'all' || String(p.category || '').toLowerCase() === activeCategory;
      if (!matchesCat) return false;
      if (!searchQuery) return true;
      const hay = `${p.title || ''} ${p.description || ''} ${p.purpose || ''} ${(p.technologies || []).join(' ')}`.toLowerCase();
      return hay.includes(searchQuery);
    });
  }

  function renderProjects() {
    const grid = document.getElementById('projectsCatalogGrid');
    const empty = document.getElementById('projectsEmpty');
    if (!grid || !empty) return;

    const list = getFilteredProjects();
    if (!list.length) {
      grid.innerHTML = '';
      empty.style.display = 'block';
      return;
    }

    empty.style.display = 'none';
    grid.innerHTML = list
      .map((p) => {
        const projKey = p.slug || p._id || '';
        const imgs = Array.isArray(p.images) ? p.images : [];
        const heroObj = imgs.find((i) => i && typeof i === 'object' && i.isHero) || imgs[0];
        const rawImg = (typeof heroObj === 'string' ? heroObj : heroObj?.url) || p.heroImage || p.coverImage || p.image || '';
        const heroImg = rawImg || `/og-image/project/${encodeURIComponent(projKey)}.svg`;
        const liveHref = safeUrl(p.links?.live);
        const githubHref = safeUrl(p.links?.github);
        const detailHref = `/projects/${encodeURIComponent(projKey)}`;

        return `
          <article class="project-catalog-card">
            <a href="${detailHref}" class="project-catalog-thumb" aria-label="View ${esc(p.title)} case study">
              <img src="${esc(heroImg)}" alt="${esc(p.title)}" loading="lazy" onerror="this.src='/og-image/project/${encodeURIComponent(projKey)}.svg'" />
              <span class="project-catalog-badge">${esc(p.category || 'fullstack')}</span>
              ${p.featured ? '<span class="project-catalog-featured">Featured</span>' : ''}
            </a>
            <div class="project-catalog-body">
              <h2 class="project-catalog-title">${esc(p.title)}</h2>
              <p class="project-catalog-desc">${esc(p.description || p.purpose || 'Engineering build in progress.')}</p>
              <div class="project-catalog-tech">
                ${(p.technologies || []).slice(0, 4).map((t) => `<span>${esc(t)}</span>`).join('')}
              </div>
              <div class="project-catalog-footer">
                <div class="project-catalog-links">
                  ${githubHref ? `<a href="${esc(githubHref)}" target="_blank" rel="noopener noreferrer" class="project-catalog-icon-btn" title="Source Code" aria-label="Source Code on GitHub"><span class="material-symbols-outlined" style="font-size:18px;">code</span></a>` : ''}
                  ${liveHref ? `<a href="${esc(liveHref)}" target="_blank" rel="noopener noreferrer" class="project-catalog-icon-btn" title="Live Demo" aria-label="Open Live Demo"><span class="material-symbols-outlined" style="font-size:18px;">open_in_new</span></a>` : ''}
                  <button type="button" class="project-catalog-icon-btn js-share-proj" data-slug="${esc(projKey)}" data-title="${esc(p.title)}" title="Share Project" aria-label="Share ${esc(p.title)}">
                    <span class="material-symbols-outlined" style="font-size:18px;">share</span>
                  </button>
                </div>
                <a href="${detailHref}" class="project-catalog-case-btn">
                  <span>Case Study</span>
                  <span class="material-symbols-outlined" style="font-size:16px;">arrow_forward</span>
                </a>
              </div>
            </div>
          </article>
        `;
      })
      .join('');

    grid.querySelectorAll('.js-share-proj').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const slug = btn.getAttribute('data-slug');
        const title = btn.getAttribute('data-title');
        const shareUrl = `${window.location.origin}/projects/${encodeURIComponent(slug)}`;
        if (navigator.share) {
          try {
            await navigator.share({ title, text: `Check out ${title} on GEEOOH Portfolio`, url: shareUrl });
            return;
          } catch (_) {}
        }
        try {
          await navigator.clipboard.writeText(shareUrl);
          showToast('Project link copied to clipboard');
        } catch (_) {
          showToast(shareUrl);
        }
      });
    });
  }

  async function init() {
    setupMobileNav();
    window.api.getSettings().then((res) => {
      if (res?.settings && typeof window.geeoohApplyPublicChrome === 'function') {
        window.geeoohApplyPublicChrome(res.settings);
      }
    }).catch(() => {});
    const loading = document.getElementById('projectsLoading');
    const searchInput = document.getElementById('projectSearchInput');
    const filters = document.getElementById('projectCategoryFilters');
    const resetBtn = document.getElementById('resetProjectFiltersBtn');

    try {
      const res = await window.api.getPublicProjects();
      allProjects = res?.success && Array.isArray(res.projects) ? res.projects : [];
    } catch (_) {
      allProjects = [];
    }
    if (loading) loading.style.display = 'none';
    renderProjects();

    if (searchInput) {
      searchInput.addEventListener('input', () => {
        searchQuery = searchInput.value.trim().toLowerCase();
        renderProjects();
      });
    }

    if (filters) {
      filters.addEventListener('click', (e) => {
        const pill = e.target.closest('.filter-pill');
        if (!pill) return;
        filters.querySelectorAll('.filter-pill').forEach((b) => b.classList.remove('active'));
        pill.classList.add('active');
        activeCategory = pill.getAttribute('data-category') || 'all';
        renderProjects();
      });
    }

    if (resetBtn) {
      resetBtn.addEventListener('click', () => {
        activeCategory = 'all';
        searchQuery = '';
        if (searchInput) searchInput.value = '';
        if (filters) {
          filters.querySelectorAll('.filter-pill').forEach((b) => b.classList.toggle('active', b.getAttribute('data-category') === 'all'));
        }
        renderProjects();
      });
    }
  }

  document.addEventListener('DOMContentLoaded', init);
})();
