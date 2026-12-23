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

  function showToast(msg) {
    const c = document.getElementById('blogToastContainer');
    if (!c) return;
    const t = document.createElement('div');
    t.className = 'blog-toast';
    t.textContent = msg;
    c.appendChild(t);
    setTimeout(() => t.remove(), 2900);
  }

  function resolveSlug() {
    const params = new URLSearchParams(window.location.search);
    if (params.get('slug')) return params.get('slug');
    const m = window.location.pathname.match(/\/blog\/([^/?#]+)/);
    return m ? decodeURIComponent(m[1]) : '';
  }

  function fmtDate(iso) {
    if (!iso) return '';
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

  async function copyUrlWithFeedback(url) {
    const ok = window.GeeoohBlogRenderer
      ? await window.GeeoohBlogRenderer.copyText(url)
      : false;
    if (ok) {
      showToast('Article link copied to clipboard!');
      return true;
    }
    showToast('Unable to copy automatically — please copy the URL from your address bar.');
    return false;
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

  function syncDocumentMeta(blog) {
    const title = blog.seoTitle || `${blog.title} · GEEOOH Journal`;
    const desc = blog.seoDescription || blog.excerpt || blog.subtitle || 'Engineering article on GEEOOH Portfolio.';
    const url = `${window.location.origin}/blog/${encodeURIComponent(blog.slug)}`;
    const rawCover =
      (blog.socialImage && String(blog.socialImage).trim()) ||
      (blog.coverImage && !String(blog.coverImage).includes('/og-image/')
        ? blog.coverImage
        : `${window.location.origin}/assets/images/og-preview.jpg?v=202612`);
    const absImg = /^https?:\/\//i.test(rawCover)
      ? rawCover
      : `${window.location.origin}${rawCover.startsWith('/') ? rawCover : '/' + rawCover}`;

    document.title = title;
    setMetaTag('name', 'description', desc);
    setMetaTag('property', 'og:url', url);
    setMetaTag('property', 'og:title', title);
    setMetaTag('property', 'og:description', desc);
    setMetaTag('property', 'og:image', absImg);
    setMetaTag('property', 'og:image:alt', blog.coverImageAlt || blog.title);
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

  function openImageLightbox(src, caption) {
    let modal = document.getElementById('blogImageLightbox');
    if (!modal) {
      modal = document.createElement('div');
      modal.id = 'blogImageLightbox';
      modal.className = 'blog-lightbox';
      modal.setAttribute('role', 'dialog');
      modal.setAttribute('aria-modal', 'true');
      modal.innerHTML = `
        <button type="button" class="blog-lightbox-close" id="blogLightboxClose" aria-label="Close expanded image">
          <span class="material-symbols-outlined">close</span>
        </button>
        <div class="blog-lightbox-inner">
          <img id="blogLightboxImg" src="" alt="" />
          <p id="blogLightboxCap" class="blog-lightbox-cap"></p>
        </div>
      `;
      document.body.appendChild(modal);

      const close = () => {
        modal.classList.remove('open');
        document.body.style.overflow = '';
      };
      modal.addEventListener('click', (e) => {
        if (e.target === modal) close();
      });
      modal.querySelector('#blogLightboxClose')?.addEventListener('click', close);
      document.addEventListener('keydown', (e) => {
        if (e.key === 'Escape' && modal.classList.contains('open')) close();
      });
    }

    const imgEl = modal.querySelector('#blogLightboxImg');
    const capEl = modal.querySelector('#blogLightboxCap');
    if (imgEl) {
      imgEl.src = src;
      imgEl.alt = caption || 'Expanded visual';
    }
    if (capEl) {
      capEl.textContent = caption || '';
      capEl.style.display = caption ? 'block' : 'none';
    }
    modal.classList.add('open');
    document.body.style.overflow = 'hidden';
  }

  function buildShareLinksHtml(blog, shareUrl) {
    const shareMsg = `${blog.title} — ${shareUrl}`;
    const encUrl = encodeURIComponent(shareUrl);
    const encTitle = encodeURIComponent(blog.title || 'Article on GEEOOH');
    const encMsg = encodeURIComponent(shareMsg);
    const mailBody = encodeURIComponent(`${blog.title}\n\n${blog.excerpt || ''}\n\nRead here: ${shareUrl}`);
    return {
      whatsapp: `https://wa.me/?text=${encMsg}`,
      facebook: `https://www.facebook.com/sharer/sharer.php?u=${encUrl}`,
      twitter: `https://twitter.com/intent/tweet?text=${encTitle}&url=${encUrl}`,
      linkedin: `https://www.linkedin.com/sharing/share-offsite/?url=${encUrl}`,
      email: `mailto:?subject=${encTitle}&body=${mailBody}`
    };
  }

  function renderArticle(blog, related, relations) {
    const container = document.getElementById('postContainer');
    if (!container) return;

    syncDocumentMeta(blog);
    const shareUrl = `${window.location.origin}/blog/${encodeURIComponent(blog.slug)}`;
    const shareLinks = buildShareLinksHtml(blog, shareUrl);
    const fallbackSvg = `/og-image/blog/${encodeURIComponent(blog.slug)}.svg`;
    const cover = blog.coverImage || fallbackSvg;
    const coverAlt = blog.coverImageAlt || blog.title;
    const authorName = blog.author?.name || 'Ganiyu Usman (GEEOOH)';
    const authorAvatar = blog.author?.avatar || '/assets/images/ganiyu usman.png';
    const authorBio =
      blog.author?.bio || 'Full-Stack Software Engineer building scalable web applications and real-time systems.';

    const relProjects = relations?.relatedProjectsData || blog.relatedProjectsData || [];
    const relArticles = relations?.relatedArticlesData || blog.relatedArticlesData || [];

    const parsed = window.GeeoohBlogRenderer
      ? window.GeeoohBlogRenderer.renderArticleBody(blog, {
          relatedProjectsData: relProjects,
          relatedArticlesData: relArticles
        })
      : { html: '<p>Renderer unavailable.</p>', headings: [] };

    const hasToc = parsed.headings.length > 0;
    const bookmarks = JSON.parse(localStorage.getItem('geeooh_blog_bookmarks') || '[]');
    let isBookmarked = bookmarks.includes(blog.slug);
    let currentLiked = Boolean(blog.liked);
    let currentLikes = Number(blog.likes || 0);

    const pubMs = blog.publishedAt ? new Date(blog.publishedAt).getTime() : 0;
    const updMs = blog.updatedAt ? new Date(blog.updatedAt).getTime() : 0;
    const showUpdated = pubMs > 0 && updMs - pubMs > 24 * 60 * 60 * 1000;

    // Check if an in-body block already showcases projects
    const hasInlineProjectsBlock =
      Array.isArray(blog.blocks) &&
      blog.blocks.some((b) => b && (b.type === 'related_projects' || b.type === 'project_spotlight'));
    const showFooterProjects = relProjects.length > 0 && !hasInlineProjectsBlock;

    // Merge curated related articles first, then auto related fallback
    const mergedRelated = [];
    const seenIds = new Set([String(blog._id)]);
    for (const item of [...relArticles, ...(related || [])]) {
      if (!item || seenIds.has(String(item._id)) || item.slug === blog.slug) continue;
      seenIds.add(String(item._id));
      mergedRelated.push(item);
      if (mergedRelated.length >= 3) break;
    }

    container.innerHTML = `
      <header class="post-header">
        <div class="post-header-inner">
          <a href="/blog.html" class="post-back-link">← Back to Journal</a>
          <div><span class="post-category">${esc(blog.category || 'engineering')}</span></div>
          <h1 class="post-title">${esc(blog.title)}</h1>
          ${blog.subtitle ? `<p class="post-subtitle">${esc(blog.subtitle)}</p>` : ''}
          <div class="post-meta">
            <div class="post-author">
              <img src="${esc(authorAvatar)}" alt="${esc(authorName)}" class="post-author-avatar" referrerpolicy="no-referrer" />
              <div class="post-author-info">
                <span class="post-author-name">${esc(authorName)}</span>
                <span class="post-meta-separator">·</span>
                <span>${fmtDate(blog.publishedAt || blog.createdAt)}</span>
                ${showUpdated ? `<span class="post-meta-separator">·</span><span>Updated ${fmtDate(blog.updatedAt)}</span>` : ''}
                <span class="post-meta-separator">·</span>
                <span>${Number(blog.readTime || 2)} min read</span>
                <span class="post-meta-separator">·</span>
                <span>${Number(blog.views || 0)} views</span>
              </div>
            </div>
            <div class="post-actions-top">
              <button type="button" class="post-action-btn${currentLiked ? ' liked' : ''}" id="likePostBtn" aria-pressed="${currentLiked}">
                <span class="material-symbols-outlined">favorite</span>
                <span id="likePostCount">${currentLikes}</span>
              </button>
              <button type="button" class="post-action-btn${isBookmarked ? ' bookmarked' : ''}" id="bookmarkPostBtn" aria-pressed="${isBookmarked}" title="Bookmark article">
                <span class="material-symbols-outlined">bookmark</span>
              </button>
              <button type="button" class="post-action-btn js-copy-article-link" title="Copy article link">
                <span class="material-symbols-outlined">content_copy</span>
                <span>Copy</span>
              </button>
              <button type="button" class="post-action-btn" id="sharePostTopBtn" title="Share article">
                <span class="material-symbols-outlined">share</span>
                <span>Share</span>
              </button>
            </div>
          </div>
        </div>
      </header>

      <div class="post-hero-image">
        <button type="button" class="post-hero-zoom-trigger js-hero-lightbox" aria-label="Expand cover image">
          <img src="${esc(cover)}" alt="${esc(coverAlt)}" referrerpolicy="no-referrer" onerror="this.onerror=null;this.src='${esc(fallbackSvg)}'" />
        </button>
      </div>

      <div class="post-layout${hasToc ? '' : ' no-toc'}">
        <aside class="post-toc-sidebar">
          <div class="toc-sticky">
            <div class="toc-reading-progress">
              <div class="toc-progress-bar"><div class="toc-progress-fill" id="tocProgressFill"></div></div>
              <span class="toc-progress-text" id="tocProgressText">0%</span>
            </div>
            ${
              hasToc
                ? `<div>
                    <button type="button" class="toc-mobile-toggle" id="blogTocToggle" aria-expanded="false">Contents ▾</button>
                    <h4 class="toc-heading">Contents</h4>
                    <nav class="toc-nav" id="blogTocNav">
                      ${parsed.headings.map((h) => `<a href="#${esc(h.id)}" class="toc-link toc-h${h.level}">${esc(h.text)}</a>`).join('')}
                    </nav>
                  </div>`
                : ''
            }
            <div class="toc-share">
              <span class="toc-share-label">Share Article</span>
              <div class="toc-share-buttons">
                <button type="button" class="toc-share-btn js-copy-article-link" title="Copy URL" aria-label="Copy link"><span class="material-symbols-outlined" style="font-size:16px;">content_copy</span></button>
                <a class="toc-share-btn" target="_blank" rel="noopener noreferrer" title="Share on WhatsApp" aria-label="Share on WhatsApp" href="${shareLinks.whatsapp}">WA</a>
                <a class="toc-share-btn" target="_blank" rel="noopener noreferrer" title="Share on X" aria-label="Share on X" href="${shareLinks.twitter}">${window.GeeoohSocial ? window.GeeoohSocial.getSvgMarkup('x', 14) : 'X'}</a>
                <a class="toc-share-btn" target="_blank" rel="noopener noreferrer" title="Share on LinkedIn" aria-label="Share on LinkedIn" href="${shareLinks.linkedin}">${window.GeeoohSocial ? window.GeeoohSocial.getSvgMarkup('linkedin', 14) : 'in'}</a>
                <a class="toc-share-btn" target="_blank" rel="noopener noreferrer" title="Share on Facebook" aria-label="Share on Facebook" href="${shareLinks.facebook}">f</a>
                <a class="toc-share-btn" title="Share via Email" aria-label="Share via Email" href="${shareLinks.email}"><span class="material-symbols-outlined" style="font-size:16px;">mail</span></a>
              </div>
            </div>
          </div>
        </aside>

        <div class="post-content-wrapper">
          <div class="post-content">${parsed.html}</div>

          ${
            (blog.tags || []).length
              ? `<div class="post-tags">
                  ${blog.tags.map((t) => `<a href="/blog.html?tag=${encodeURIComponent(t)}" class="post-tag">#${esc(t)}</a>`).join('')}
                </div>`
              : ''
          }

          <div class="post-share-banner" id="postShareBanner">
            <div class="post-share-banner-copy">
              <strong>Found this useful?</strong>
              <span>Share this article or copy its direct permalink.</span>
            </div>
            <div class="post-share-banner-actions">
              <button type="button" class="post-action-btn js-copy-article-link"><span class="material-symbols-outlined">content_copy</span><span>Copy Link</span></button>
              <a class="post-action-btn" target="_blank" rel="noopener noreferrer" href="${shareLinks.whatsapp}">WhatsApp</a>
              <a class="post-action-btn" target="_blank" rel="noopener noreferrer" href="${shareLinks.linkedin}">${window.GeeoohSocial ? window.GeeoohSocial.getSvgMarkup('linkedin', 14) : ''}<span>LinkedIn</span></a>
              <a class="post-action-btn" target="_blank" rel="noopener noreferrer" href="${shareLinks.twitter}">${window.GeeoohSocial ? window.GeeoohSocial.getSvgMarkup('x', 14) : ''}<span>X</span></a>
              <a class="post-action-btn" target="_blank" rel="noopener noreferrer" href="${shareLinks.facebook}">Facebook</a>
              <a class="post-action-btn" href="${shareLinks.email}">Email</a>
            </div>
          </div>

          ${
            showFooterProjects
              ? `<section class="post-linked-projects">
                  <h3 class="related-heading" style="font-size:1.2rem;">Connected Portfolio Projects</h3>
                  <div class="blk-rel-grid">
                    ${relProjects
                      .map((p) => {
                        const ps = p.slug || p._id || '';
                        const pImg = p.heroImage || `/og-image/project/${encodeURIComponent(ps)}.svg`;
                        return `
                          <a href="/projects/${encodeURIComponent(ps)}" class="blk-rel-card">
                            <div class="blk-rel-thumb"><img src="${esc(pImg)}" alt="${esc(p.title)}" loading="lazy" referrerpolicy="no-referrer" /></div>
                            <div class="blk-rel-body">
                              <span class="blk-rel-kicker">${esc(p.category || 'project')}</span>
                              <h5>${esc(p.title)}</h5>
                              <p>${esc((p.description || '').slice(0, 120))}</p>
                            </div>
                          </a>
                        `;
                      })
                      .join('')}
                  </div>
                </section>`
              : ''
          }

          <div class="post-author-card">
            <img src="${esc(authorAvatar)}" alt="${esc(authorName)}" class="author-card-avatar" referrerpolicy="no-referrer" />
            <div class="author-card-info">
              <h4 class="author-card-name">${esc(authorName)}</h4>
              <p class="author-card-bio">${esc(authorBio)}</p>
              <div class="author-card-social">
                <a href="/#contact">Work with Ganiyu</a>
                <a href="/projects.html">View Projects</a>
              </div>
            </div>
          </div>
        </div>
      </div>

      ${
        mergedRelated.length
          ? `<section class="related-posts">
              <h3 class="related-heading">Continue Reading</h3>
              <div class="related-grid">
                ${mergedRelated
                  .map((r) => {
                    const rSlug = r.slug || r._id;
                    const rFallback = `/og-image/blog/${encodeURIComponent(rSlug)}.svg`;
                    const rc = r.coverImage || rFallback;
                    return `
                      <a href="/blog/${encodeURIComponent(rSlug)}" class="related-card">
                        <img src="${esc(rc)}" alt="${esc(r.coverImageAlt || r.title)}" loading="lazy" referrerpolicy="no-referrer" onerror="this.onerror=null;this.src='${esc(rFallback)}'" />
                        <div class="related-card-body">
                          <h5>${esc(r.title)}</h5>
                          <span>${fmtDate(r.publishedAt || r.createdAt)} · ${Number(r.readTime || 2)} min read</span>
                        </div>
                      </a>
                    `;
                  })
                  .join('')}
              </div>
            </section>`
          : ''
      }

      <section class="post-comments" id="comments">
        <div class="post-comments-inner">
          <h3 class="comments-heading">Discussion</h3>
          <div class="giscus-wrapper" id="giscusContainer">
            <div class="giscus-loading" id="giscusLoading" role="status" aria-live="polite">
              <span class="giscus-loading-spinner" aria-hidden="true"></span>
              <span>Loading GitHub Discussions…</span>
            </div>
          </div>
        </div>
      </section>
    `;

    // Wire shared interactive controls (Copy Code, Checklists, Image Lightbox)
    if (window.GeeoohBlogRenderer && typeof window.GeeoohBlogRenderer.wireInteractive === 'function') {
      window.GeeoohBlogRenderer.wireInteractive(container, {
        onToast: showToast,
        onImageClick: openImageLightbox
      });
    }

    container.querySelector('.js-hero-lightbox')?.addEventListener('click', () => {
      openImageLightbox(cover, coverAlt);
    });

    container.querySelectorAll('.js-copy-article-link').forEach((btn) => {
      btn.addEventListener('click', () => copyUrlWithFeedback(shareUrl));
    });

    document.getElementById('sharePostTopBtn')?.addEventListener('click', async () => {
      if (navigator.share) {
        try {
          await navigator.share({ title: blog.title, text: blog.excerpt || blog.subtitle || '', url: shareUrl });
          return;
        } catch (err) {
          if (err && err.name === 'AbortError') return;
        }
      }
      const banner = document.getElementById('postShareBanner');
      if (banner) banner.scrollIntoView({ behavior: 'smooth', block: 'center' });
      await copyUrlWithFeedback(shareUrl);
    });

    // Giscus discussions embed (sole blog discussion system)
    const giscusContainer = document.getElementById('giscusContainer');
    if (giscusContainer) {
      giscusContainer.innerHTML = `
        <div class="giscus-loading" id="giscusLoading" role="status" aria-live="polite">
          <span class="giscus-loading-spinner" aria-hidden="true"></span>
          <span>Loading GitHub Discussions…</span>
        </div>
      `;
      let giscusLoaded = false;
      const clearGiscusLoading = () => {
        giscusLoaded = true;
        document.getElementById('giscusLoading')?.remove();
        document.getElementById('giscusFallback')?.remove();
      };
      const showGiscusFallback = () => {
        if (giscusLoaded) return;
        const iframe = giscusContainer.querySelector('iframe.giscus-frame');
        if (iframe && iframe.offsetHeight > 40) {
          clearGiscusLoading();
          return;
        }
        document.getElementById('giscusLoading')?.remove();
        if (!document.getElementById('giscusFallback')) {
          const fb = document.createElement('div');
          fb.id = 'giscusFallback';
          fb.className = 'giscus-fallback';
          fb.innerHTML = `
            <p>Unable to load embedded GitHub Discussions right now (blocked by a browser extension, offline mode, or network policy).</p>
            <a href="https://github.com/geeooh25/geeoohportfolio/discussions" target="_blank" rel="noopener noreferrer" class="btn btn-outline">Open Discussion on GitHub →</a>
          `;
          giscusContainer.appendChild(fb);
        }
      };

      const syncGiscusTheme = () => {
        const iframe = document.querySelector('iframe.giscus-frame');
        if (!iframe || !iframe.contentWindow) return;
        const nextTheme = document.documentElement.getAttribute('data-theme') === 'light' ? 'light' : 'dark';
        iframe.contentWindow.postMessage({ giscus: { setConfig: { theme: nextTheme } } }, 'https://giscus.app');
      };

      if (!window.__geeoohGiscusMessageBound) {
        window.__geeoohGiscusMessageBound = true;
        window.addEventListener('message', (event) => {
          if (event.origin !== 'https://giscus.app') return;
          if (event.data && typeof event.data === 'object' && 'giscus' in event.data) {
            const loadingEl = document.getElementById('giscusLoading');
            if (loadingEl) loadingEl.remove();
            const fallbackEl = document.getElementById('giscusFallback');
            if (fallbackEl) fallbackEl.remove();
          }
        });
      }

      const activeTheme = document.documentElement.getAttribute('data-theme') === 'light' ? 'light' : 'dark';
      const giscusScript = document.createElement('script');
      giscusScript.src = 'https://giscus.app/client.js';
      giscusScript.setAttribute('data-repo', 'geeooh25/geeoohportfolio');
      giscusScript.setAttribute('data-repo-id', 'R_kgDOTkW2_Q');
      giscusScript.setAttribute('data-category', 'General');
      giscusScript.setAttribute('data-category-id', 'DIC_kwDOTkW2_c4DCB8h');
      giscusScript.setAttribute('data-mapping', 'specific');
      giscusScript.setAttribute('data-term', blog.slug || blog._id || '');
      giscusScript.setAttribute('data-strict', '0');
      giscusScript.setAttribute('data-reactions-enabled', '1');
      giscusScript.setAttribute('data-emit-metadata', '0');
      giscusScript.setAttribute('data-input-position', 'bottom');
      giscusScript.setAttribute('data-theme', activeTheme);
      giscusScript.setAttribute('data-lang', 'en');
      giscusScript.setAttribute('data-loading', 'lazy');
      giscusScript.setAttribute('crossorigin', 'anonymous');
      giscusScript.async = true;
      giscusScript.addEventListener('error', showGiscusFallback);
      giscusContainer.appendChild(giscusScript);

      const fallbackTimer = setTimeout(showGiscusFallback, 9000);
      const frameObserver = new MutationObserver(() => {
        const iframe = giscusContainer.querySelector('iframe.giscus-frame');
        if (iframe) {
          iframe.addEventListener('load', () => {
            clearTimeout(fallbackTimer);
            clearGiscusLoading();
            syncGiscusTheme();
          }, { once: true });
          frameObserver.disconnect();
        }
      });
      frameObserver.observe(giscusContainer, { childList: true, subtree: true });

      if (!window.__geeoohGiscusThemeObserver) {
        window.__geeoohGiscusThemeObserver = new MutationObserver(syncGiscusTheme);
        window.__geeoohGiscusThemeObserver.observe(document.documentElement, {
          attributes: true,
          attributeFilter: ['data-theme']
        });
        window.addEventListener('theme-change', syncGiscusTheme);
      }
    }

    const likeBtn = document.getElementById('likePostBtn');
    const likeCount = document.getElementById('likePostCount');
    likeBtn?.addEventListener('click', async () => {
      likeBtn.disabled = true;
      try {
        const res = await window.api.toggleBlogLike(blog.slug, 'toggle');
        if (res?.success) {
          currentLiked = Boolean(res.liked);
          currentLikes = Number(res.likes || 0);
          likeBtn.classList.toggle('liked', currentLiked);
          likeBtn.setAttribute('aria-pressed', String(currentLiked));
          if (likeCount) likeCount.textContent = String(currentLikes);
          showToast(currentLiked ? 'Thanks for liking this article!' : 'Like removed');
        }
      } catch (_) {
        showToast('Could not update like right now');
      } finally {
        likeBtn.disabled = false;
      }
    });

    const bmBtn = document.getElementById('bookmarkPostBtn');
    bmBtn?.addEventListener('click', () => {
      const saved = JSON.parse(localStorage.getItem('geeooh_blog_bookmarks') || '[]');
      if (saved.includes(blog.slug)) {
        const next = saved.filter((s) => s !== blog.slug);
        localStorage.setItem('geeooh_blog_bookmarks', JSON.stringify(next));
        isBookmarked = false;
      } else {
        saved.push(blog.slug);
        localStorage.setItem('geeooh_blog_bookmarks', JSON.stringify(saved));
        isBookmarked = true;
      }
      bmBtn.classList.toggle('bookmarked', isBookmarked);
      bmBtn.setAttribute('aria-pressed', String(isBookmarked));
      showToast(isBookmarked ? 'Article bookmarked locally' : 'Removed from bookmarks');
    });

    const syncReadingAndToc = () => {
      const docH = document.documentElement.scrollHeight - window.innerHeight;
      const pct = docH > 0 ? Math.min(100, Math.max(0, Math.round((window.scrollY / docH) * 100))) : 0;
      const topBar = document.getElementById('readingProgressBar');
      const sideBar = document.getElementById('tocProgressFill');
      const sideText = document.getElementById('tocProgressText');
      if (topBar) topBar.style.width = `${pct}%`;
      if (sideBar) sideBar.style.width = `${pct}%`;
      if (sideText) sideText.textContent = `${pct}%`;

      const headingEls = container.querySelectorAll('.post-content h2, .post-content h3');
      let currentId = parsed.headings[0]?.id || '';
      headingEls.forEach((h) => {
        if (h.getBoundingClientRect().top <= 140) currentId = h.id;
      });
      container.querySelectorAll('.toc-link').forEach((link) => {
        const hrefId = (link.getAttribute('href') || '').replace(/^#/, '');
        link.classList.toggle('active', hrefId === currentId);
      });
    };

    const tocToggle = document.getElementById('blogTocToggle');
    const tocNav = document.getElementById('blogTocNav');
    if (tocToggle && tocNav) {
      tocToggle.addEventListener('click', () => {
        const isOpen = tocNav.classList.toggle('open');
        tocToggle.setAttribute('aria-expanded', String(isOpen));
      });
    }

    container.querySelectorAll('.toc-link').forEach((link) => {
      link.addEventListener('click', (e) => {
        e.preventDefault();
        const targetId = (link.getAttribute('href') || '').replace(/^#/, '');
        const targetEl = document.getElementById(targetId);
        if (targetEl) {
          targetEl.scrollIntoView({ behavior: 'smooth', block: 'start' });
          if (tocNav && tocToggle) {
            tocNav.classList.remove('open');
            tocToggle.setAttribute('aria-expanded', 'false');
          }
        }
      });
    });

    window.addEventListener('scroll', syncReadingAndToc, { passive: true });
    syncReadingAndToc();
  }

  async function loadArticle() {
    const slug = resolveSlug();
    const loading = document.getElementById('postLoading');
    const errEl = document.getElementById('postError');
    const postContainer = document.getElementById('postContainer');

    if (loading) loading.style.display = 'block';
    if (errEl) errEl.style.display = 'none';
    if (postContainer) postContainer.style.display = 'none';

    if (!slug) {
      if (loading) loading.style.display = 'none';
      if (errEl) errEl.style.display = 'block';
      return;
    }

    try {
      const res = await window.api.getPublicBlog(slug);
      if (loading) loading.style.display = 'none';
      if (!res || !res.success || !res.blog) {
        if (errEl) errEl.style.display = 'block';
        return;
      }
      if (postContainer) postContainer.style.display = 'block';
      renderArticle(res.blog, res.related || [], {
        relatedProjectsData: res.relatedProjectsData || res.blog.relatedProjectsData || [],
        relatedArticlesData: res.relatedArticlesData || res.blog.relatedArticlesData || []
      });
      window.scrollTo({ top: 0, behavior: 'auto' });
    } catch (_) {
      if (loading) loading.style.display = 'none';
      if (errEl) errEl.style.display = 'block';
    }
  }

  function init() {
    setupMobileNav();
    window.api
      .getSettings()
      .then((res) => {
        if (res?.settings && typeof window.geeoohApplyPublicChrome === 'function') {
          window.geeoohApplyPublicChrome(res.settings);
        }
      })
      .catch(() => {});
    loadArticle();
  }

  window.addEventListener('popstate', loadArticle);

  if (document.readyState !== 'loading') init();
  else document.addEventListener('DOMContentLoaded', init);
})();
