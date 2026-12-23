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

  function fmtDate(iso) {
    if (!iso) return 'Draft';
    const d = new Date(iso);
    return isNaN(d.getTime()) ? '' : d.toLocaleDateString('en-US', { year: 'numeric', month: 'short', day: 'numeric' });
  }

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

  let currentPage = 1;
  let currentCategory = 'all';
  let currentTag = '';
  let currentSearch = '';
  let loadedPosts = [];
  let hasMore = false;

  function syncUrlFilters() {
    try {
      const next = new URL(window.location.href);
      if (currentCategory && currentCategory !== 'all') next.searchParams.set('category', currentCategory);
      else next.searchParams.delete('category');
      if (currentTag) next.searchParams.set('tag', currentTag);
      else next.searchParams.delete('tag');
      if (currentSearch) next.searchParams.set('search', currentSearch);
      else next.searchParams.delete('search');
      window.history.replaceState({}, '', next.pathname + next.search);
    } catch (_) {}
  }

  function renderActiveTagBanner() {
    let banner = document.getElementById('blogActiveTagBanner');
    const controls = document.querySelector('.blog-controls');
    if (!controls) return;
    if (!currentTag) {
      if (banner) banner.remove();
      return;
    }
    if (!banner) {
      banner = document.createElement('div');
      banner.id = 'blogActiveTagBanner';
      banner.style.cssText = 'display:flex;align-items:center;justify-content:center;gap:8px;margin-top:12px;flex-wrap:wrap;';
      controls.appendChild(banner);
    }
    banner.innerHTML =
      `<span class="filter-pill active" style="display:inline-flex;align-items:center;gap:6px;">` +
      `<span>Topic: #${esc(currentTag)}</span>` +
      `<button type="button" id="clearTagFilterBtn" aria-label="Clear topic filter" style="background:none;border:none;color:inherit;cursor:pointer;font-size:1rem;line-height:1;padding:0 2px;">×</button>` +
      `</span>`;
    document.getElementById('clearTagFilterBtn')?.addEventListener('click', () => {
      currentTag = '';
      currentPage = 1;
      renderActiveTagBanner();
      syncUrlFilters();
      fetchBlogs(false);
    });
  }

  async function hydrateNewsletterCopy() {
    try {
      const res = await window.api.getSettings();
      if (!res?.settings) return;
      if (typeof window.geeoohApplyPublicChrome === 'function') {
        window.geeoohApplyPublicChrome(res.settings);
      }
      const ns = res.settings.newsletterSection;
      if (!ns) return;
      const section = document.getElementById('newsletter');
      if (section && ns.enabled === false) {
        section.style.display = 'none';
        return;
      }
      const t = document.getElementById('blogNewsletterTitle');
      const d = document.getElementById('blogNewsletterText');
      const b = document.getElementById('blogNewsletterBtnLabel');
      if (t && ns.heading) t.textContent = ns.heading;
      if (d && ns.subtitle) d.textContent = ns.subtitle;
      if (b && ns.buttonText) b.textContent = ns.buttonText;
    } catch (_) {}
  }

  async function fetchBlogs(append = false) {
    const loading = document.getElementById('blogLoading');
    const empty = document.getElementById('blogEmpty');
    if (!append && loading) loading.style.display = 'grid';

    const params = new URLSearchParams({ page: String(currentPage), limit: '9' });
    if (currentCategory !== 'all') params.set('category', currentCategory);
    if (currentTag) params.set('tag', currentTag);
    if (currentSearch) params.set('search', currentSearch);

    try {
      const res = await window.api.fetchAPI(`/public/blogs?${params.toString()}`);
      const batch = res?.success && Array.isArray(res.blogs) ? res.blogs : [];
      loadedPosts = append ? [...loadedPosts, ...batch] : batch;
      const pPage = res?.pagination?.page ?? res?.page ?? 1;
      const pPages = res?.pagination?.pages ?? res?.pages ?? 1;
      hasMore = Boolean(res?.success && pPage < pPages);
    } catch (_) {
      if (!append) loadedPosts = [];
      hasMore = false;
    }

    if (loading) loading.style.display = 'none';
    renderBlogs();
    if (empty) empty.style.display = loadedPosts.length === 0 ? 'block' : 'none';
  }

  function renderBlogs() {
    const featSec = document.getElementById('blogFeaturedSection');
    const grid = document.getElementById('blogGrid');
    const loadMoreWrap = document.getElementById('blogLoadMoreWrap');
    if (!featSec || !grid) return;

    if (!loadedPosts.length) {
      featSec.style.display = 'none';
      grid.innerHTML = '';
      if (loadMoreWrap) loadMoreWrap.style.display = 'none';
      return;
    }

    const showFeatured = currentCategory === 'all' && !currentTag && !currentSearch;
    const featured = showFeatured ? (loadedPosts.find((b) => Boolean(b.featured)) || null) : null;
    const rest = featured ? loadedPosts.filter((b) => b._id !== featured._id) : loadedPosts;

    if (featured) {
      const fSlug = featured.slug || featured._id || '';
      const fallbackSvg = `/og-image/blog/${encodeURIComponent(fSlug)}.svg`;
      const cover = featured.coverImage || fallbackSvg;
      featSec.style.display = 'block';
      featSec.innerHTML = `
        <a href="/blog/${encodeURIComponent(fSlug)}" class="featured-card">
          <div class="featured-image">
            <img src="${esc(cover)}" alt="${esc(featured.coverImageAlt || featured.title)}" loading="lazy" referrerpolicy="no-referrer" onerror="this.onerror=null;this.src='${esc(fallbackSvg)}'" />
            <span class="featured-badge"><span class="material-symbols-outlined" style="font-size:14px;">auto_awesome</span> Featured</span>
          </div>
          <div class="featured-body">
            <span class="featured-category">${esc(featured.category || 'engineering')}</span>
            <h2 class="featured-title">${esc(featured.title)}</h2>
            <p class="featured-excerpt">${esc(featured.subtitle || featured.excerpt || '')}</p>
            <div class="featured-meta">
              <span>${fmtDate(featured.publishedAt || featured.createdAt)}</span>
              <span>· ${Number(featured.readTime || 2)} min read</span>
              <span>· ❤ ${Number(featured.likes || 0)}</span>
              <span>· 💬 ${Number(featured.commentsCount || (featured.comments || []).length || 0)}</span>
            </div>
            <span class="featured-read">Read Article →</span>
          </div>
        </a>
      `;
    } else {
      featSec.style.display = 'none';
    }

    grid.innerHTML = rest
      .map((b) => {
        const bSlug = b.slug || b._id || '';
        const fallbackSvg = `/og-image/blog/${encodeURIComponent(bSlug)}.svg`;
        const cover = b.coverImage || fallbackSvg;
        return `
          <a href="/blog/${encodeURIComponent(bSlug)}" class="blog-card">
            <div class="blog-card-image">
              <img src="${esc(cover)}" alt="${esc(b.coverImageAlt || b.title)}" loading="lazy" referrerpolicy="no-referrer" onerror="this.onerror=null;this.src='${esc(fallbackSvg)}'" />
              <span class="blog-card-category">${esc(b.category || 'article')}</span>
            </div>
            <div class="blog-card-body">
              <h3 class="blog-card-title">${esc(b.title)}</h3>
              <p class="blog-card-excerpt">${esc(b.excerpt || b.subtitle || '')}</p>
              <div class="blog-card-meta">
                <span>${fmtDate(b.publishedAt || b.createdAt)} · ${Number(b.readTime || 2)}m</span>
                <span>❤ ${Number(b.likes || 0)} · 👁 ${Number(b.views || 0)}</span>
              </div>
            </div>
          </a>
        `;
      })
      .join('');

    if (loadMoreWrap) {
      loadMoreWrap.style.display = hasMore ? 'block' : 'none';
    }
  }

  function initNewsletter() {
    const form = document.getElementById('blogNewsletterForm');
    const emailInput = document.getElementById('blogNewsletterEmail');
    const hpInput = document.getElementById('blogNewsletterWebsite');
    const statusEl = document.getElementById('blogNewsletterStatus');
    const btn = document.getElementById('blogNewsletterBtn');
    if (!form || !emailInput) return;

    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      const email = emailInput.value.trim();
      if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
        if (statusEl) {
          statusEl.hidden = false;
          statusEl.className = 'contact-form-status error';
          statusEl.textContent = 'Please enter a valid email address.';
        }
        return;
      }
      if (btn) btn.disabled = true;
      try {
        const res = await window.api.subscribeNewsletter({
          email,
          source: 'blog_page',
          website: hpInput ? hpInput.value : ''
        });
        if (statusEl) {
          statusEl.hidden = false;
          statusEl.className = 'contact-form-status ' + (res?.success ? 'success' : 'error');
          statusEl.textContent = res?.message || 'Subscribed!';
        }
        if (res?.success) form.reset();
      } catch (err) {
        if (statusEl) {
          statusEl.hidden = false;
          statusEl.className = 'contact-form-status error';
          statusEl.textContent = err?.message || 'Subscription failed.';
        }
      } finally {
        if (btn) btn.disabled = false;
      }
    });
  }

  document.addEventListener('DOMContentLoaded', () => {
    setupMobileNav();
    hydrateNewsletterCopy();
    initNewsletter();

    const searchInput = document.getElementById('blogSearchInput');
    const filters = document.getElementById('blogCategoryFilters');
    const resetBtn = document.getElementById('resetBlogFiltersBtn');
    const loadMoreBtn = document.getElementById('blogLoadMoreBtn');

    const initParams = new URLSearchParams(window.location.search);
    const paramCat = (initParams.get('category') || '').trim().toLowerCase();
    const paramTag = (initParams.get('tag') || '').trim();
    const paramSearch = (initParams.get('search') || '').trim();

    if (paramCat) {
      currentCategory = paramCat;
      filters?.querySelectorAll('.filter-pill').forEach((b) => {
        b.classList.toggle('active', b.getAttribute('data-category') === currentCategory);
      });
    }
    if (paramTag) {
      currentTag = paramTag;
      renderActiveTagBanner();
    }
    if (paramSearch) {
      currentSearch = paramSearch;
      if (searchInput) searchInput.value = paramSearch;
    }

    fetchBlogs(false);

    let timer = null;
    searchInput?.addEventListener('input', () => {
      clearTimeout(timer);
      timer = setTimeout(() => {
        currentSearch = searchInput.value.trim();
        currentPage = 1;
        syncUrlFilters();
        fetchBlogs(false);
      }, 240);
    });

    filters?.addEventListener('click', (e) => {
      const pill = e.target.closest('.filter-pill');
      if (!pill) return;
      filters.querySelectorAll('.filter-pill').forEach((b) => b.classList.remove('active'));
      pill.classList.add('active');
      currentCategory = pill.getAttribute('data-category') || 'all';
      currentPage = 1;
      syncUrlFilters();
      fetchBlogs(false);
    });

    resetBtn?.addEventListener('click', () => {
      currentCategory = 'all';
      currentTag = '';
      currentSearch = '';
      currentPage = 1;
      if (searchInput) searchInput.value = '';
      filters?.querySelectorAll('.filter-pill').forEach((b) => b.classList.toggle('active', b.getAttribute('data-category') === 'all'));
      renderActiveTagBanner();
      syncUrlFilters();
      fetchBlogs(false);
    });

    loadMoreBtn?.addEventListener('click', () => {
      currentPage += 1;
      fetchBlogs(true);
    });
  });
})();
