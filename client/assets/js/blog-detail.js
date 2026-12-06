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
      if (overlay) overlay.classList.toggle('active', state);
    };
    burger.addEventListener('click', () => toggle());
    if (overlay) overlay.addEventListener('click', () => toggle(false));
  }

  function safeHref(url, allowImage = false) {
    const u = String(url || '').trim();
    if (!u) return '#';
    if (u.startsWith('/') || u.startsWith('./') || u.startsWith('#')) return u;
    if (/^https?:\/\//i.test(u)) return u;
    if (!allowImage && /^mailto:/i.test(u)) return u;
    return '#';
  }

  function sanitizeHtmlContent(rawHtml) {
    const doc = new DOMParser().parseFromString(String(rawHtml || ''), 'text/html');
    const allowedTags = new Set([
      'P', 'H1', 'H2', 'H3', 'H4', 'H5', 'H6',
      'UL', 'OL', 'LI', 'BLOCKQUOTE', 'PRE', 'CODE',
      'STRONG', 'EM', 'B', 'I', 'U', 'S', 'DEL',
      'A', 'IMG', 'HR', 'BR', 'TABLE', 'THEAD', 'TBODY', 'TR', 'TH', 'TD',
      'FIGURE', 'FIGCAPTION', 'SPAN', 'DIV'
    ]);
    const dropEntirely = new Set(['SCRIPT', 'STYLE', 'IFRAME', 'OBJECT', 'EMBED', 'FORM', 'SVG', 'MATH', 'LINK', 'META']);
    const headings = [];

    function cleanNode(node) {
      const children = Array.from(node.childNodes);
      for (const child of children) {
        if (child.nodeType === Node.COMMENT_NODE) {
          child.remove();
          continue;
        }
        if (child.nodeType !== Node.ELEMENT_NODE) continue;
        const tag = child.tagName.toUpperCase();
        if (dropEntirely.has(tag)) {
          child.remove();
          continue;
        }
        if (!allowedTags.has(tag)) {
          cleanNode(child);
          const frag = document.createDocumentFragment();
          while (child.firstChild) frag.appendChild(child.firstChild);
          child.replaceWith(frag);
          continue;
        }
        for (const attr of Array.from(child.attributes)) {
          const name = attr.name.toLowerCase();
          if (name.startsWith('on') || name === 'style' || name === 'srcdoc') {
            child.removeAttribute(attr.name);
            continue;
          }
          if (tag === 'A' && ['href', 'title', 'target', 'rel'].includes(name)) continue;
          if (tag === 'IMG' && ['src', 'alt', 'title', 'loading'].includes(name)) continue;
          if ((tag === 'CODE' || tag === 'PRE') && name === 'class') continue;
          if ((tag === 'TH' || tag === 'TD') && ['colspan', 'rowspan'].includes(name)) continue;
          child.removeAttribute(attr.name);
        }
        if (tag === 'A') {
          const href = safeHref(child.getAttribute('href'), false);
          child.setAttribute('href', href);
          if (/^https?:\/\//i.test(href)) {
            child.setAttribute('target', '_blank');
            child.setAttribute('rel', 'noopener noreferrer');
          }
        }
        if (tag === 'IMG') {
          const src = safeHref(child.getAttribute('src'), true);
          if (!src || src === '#') {
            child.remove();
            continue;
          }
          child.setAttribute('src', src);
          child.setAttribute('loading', 'lazy');
        }
        cleanNode(child);
        if (tag === 'H2' || tag === 'H3') {
          const text = (child.textContent || '').trim();
          if (text) {
            const id = 'sec-' + text.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') + '-' + headings.length;
            child.setAttribute('id', id);
            headings.push({ level: tag === 'H2' ? 2 : 3, text, id });
          }
        }
      }
    }

    cleanNode(doc.body);
    return { html: doc.body.innerHTML, headings };
  }

  function formatInline(raw) {
    let s = esc(raw);
    s = s.replace(/`([^`]+)`/g, '<code>$1</code>');
    s = s.replace(/\[([^\]]+)\]\(([^)]+)\)/g, (_, label, url) => `<a href="${esc(safeHref(url))}" target="_blank" rel="noopener noreferrer">${label}</a>`);
    s = s.replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>');
    s = s.replace(/\*([^*]+)\*/g, '<em>$1</em>');
    return s;
  }

  function renderMarkdownSafe(md) {
    const raw = String(md || '').trim();
    if (!raw) return { html: '<p>No content available.</p>', headings: [] };
    if (/^\s*<(p|h[1-6]|div|section|article|ul|ol|blockquote|pre|table|figure)\b/i.test(raw)) {
      return sanitizeHtmlContent(raw);
    }

    const lines = raw.replace(/\r\n/g, '\n').split('\n');
    const out = [];
    const headings = [];
    let inCode = false;
    let codeBuf = [];
    let listType = null;

    const closeList = () => {
      if (listType) {
        out.push(`</${listType}>`);
        listType = null;
      }
    };

    for (let i = 0; i < lines.length; i++) {
      const line = lines[i];
      if (line.trim().startsWith('```')) {
        closeList();
        if (!inCode) {
          inCode = true;
          codeBuf = [];
        } else {
          out.push(`<pre><code>${esc(codeBuf.join('\n'))}</code></pre>`);
          inCode = false;
        }
        continue;
      }
      if (inCode) {
        codeBuf.push(line);
        continue;
      }

      const trimmed = line.trim();
      if (!trimmed) {
        closeList();
        continue;
      }
      if (trimmed === '---' || trimmed === '***') {
        closeList();
        out.push('<hr />');
        continue;
      }

      const hMatch = trimmed.match(/^(#{2,3})\s+(.*)$/);
      if (hMatch) {
        closeList();
        const level = hMatch[1].length;
        const text = hMatch[2].trim();
        const id = 'sec-' + text.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') + '-' + headings.length;
        headings.push({ level, text, id });
        out.push(`<h${level} id="${id}">${formatInline(text)}</h${level}>`);
        continue;
      }

      if (trimmed.startsWith('> ')) {
        closeList();
        out.push(`<blockquote><p>${formatInline(trimmed.slice(2))}</p></blockquote>`);
        continue;
      }

      const ulMatch = trimmed.match(/^[-*]\s+(.*)$/);
      if (ulMatch) {
        if (listType !== 'ul') {
          closeList();
          listType = 'ul';
          out.push('<ul>');
        }
        out.push(`<li>${formatInline(ulMatch[1])}</li>`);
        continue;
      }

      const olMatch = trimmed.match(/^\d+\.\s+(.*)$/);
      if (olMatch) {
        if (listType !== 'ol') {
          closeList();
          listType = 'ol';
          out.push('<ol>');
        }
        out.push(`<li>${formatInline(olMatch[1])}</li>`);
        continue;
      }

      closeList();
      out.push(`<p>${formatInline(trimmed)}</p>`);
    }
    closeList();
    if (inCode && codeBuf.length) {
      out.push(`<pre><code>${esc(codeBuf.join('\n'))}</code></pre>`);
    }
    return { html: out.join('\n'), headings };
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
    const title = `${blog.title} · GEEOOH Journal`;
    const desc = blog.excerpt || 'Engineering article on GEEOOH Portfolio.';
    const url = `${window.location.origin}/blog/${encodeURIComponent(blog.slug)}`;
    const rawCover = blog.coverImage && !String(blog.coverImage).includes('/og-image/')
      ? blog.coverImage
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

  function renderArticle(blog, related) {
    const container = document.getElementById('postContainer');
    if (!container) return;

    syncDocumentMeta(blog);
    const shareUrl = `${window.location.origin}/blog/${encodeURIComponent(blog.slug)}`;
    const cover = blog.coverImage || `/og-image/blog/${encodeURIComponent(blog.slug)}.svg`;
    const authorName = blog.author?.name || 'Ganiyu Usman (GEEOOH)';
    const authorAvatar = blog.author?.avatar || '/assets/images/ganiyu usman.png';
    const authorBio = blog.author?.bio || 'Full-Stack Software Engineer building scalable web applications and real-time systems.';

    const parsed = renderMarkdownSafe(blog.content);
    const hasToc = parsed.headings.length > 0;
    const bookmarks = JSON.parse(localStorage.getItem('geeooh_blog_bookmarks') || '[]');
    let isBookmarked = bookmarks.includes(blog.slug);
    let currentLiked = Boolean(blog.liked);
    let currentLikes = Number(blog.likes || 0);

    container.innerHTML = `
      <header class="post-header">
        <div class="post-header-inner">
          <a href="/blog.html" class="post-back-link">← Back to Journal</a>
          <div><span class="post-category">${esc(blog.category || 'engineering')}</span></div>
          <h1 class="post-title">${esc(blog.title)}</h1>
          <div class="post-meta">
            <div class="post-author">
              <img src="${esc(authorAvatar)}" alt="${esc(authorName)}" class="post-author-avatar" />
              <div class="post-author-info">
                <span class="post-author-name">${esc(authorName)}</span>
                <span class="post-meta-separator">·</span>
                <span>${fmtDate(blog.publishedAt || blog.createdAt)}</span>
                <span class="post-meta-separator">·</span>
                <span>${Number(blog.readTime || 2)} min read</span>
                <span class="post-meta-separator">·</span>
                <span>👁 ${Number(blog.views || 0)} views</span>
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
              <button type="button" class="post-action-btn" id="sharePostTopBtn" title="Share article">
                <span class="material-symbols-outlined">share</span>
                <span>Share</span>
              </button>
            </div>
          </div>
        </div>
      </header>

      <div class="post-hero-image">
        <img src="${esc(cover)}" alt="${esc(blog.title)}" />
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
                      ${parsed.headings.map((h) => `<a href="#${h.id}" class="toc-link toc-h${h.level}">${esc(h.text)}</a>`).join('')}
                    </nav>
                  </div>`
                : ''
            }
            <div class="toc-share">
              <span class="toc-share-label">Share Article</span>
              <div class="toc-share-buttons">
                <a class="toc-share-btn" target="_blank" rel="noopener noreferrer" title="Share on X" href="https://twitter.com/intent/tweet?text=${encodeURIComponent(blog.title)}&url=${encodeURIComponent(shareUrl)}">𝕏</a>
                <a class="toc-share-btn" target="_blank" rel="noopener noreferrer" title="Share on LinkedIn" href="https://www.linkedin.com/sharing/share-offsite/?url=${encodeURIComponent(shareUrl)}">in</a>
                <button type="button" class="toc-share-btn" id="tocCopyShareBtn" title="Copy URL"><span class="material-symbols-outlined" style="font-size:16px;">content_copy</span></button>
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

          <div class="post-author-card">
            <img src="${esc(authorAvatar)}" alt="${esc(authorName)}" class="author-card-avatar" />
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
        related && related.length
          ? `<section class="related-posts">
              <h3 class="related-heading">Continue Reading</h3>
              <div class="related-grid">
                ${related
                  .map((r) => {
                    const rc = r.coverImage || `/og-image/blog/${encodeURIComponent(r.slug)}.svg`;
                    return `
                      <a href="/blog/${encodeURIComponent(r.slug)}" class="related-card">
                        <img src="${esc(rc)}" alt="${esc(r.title)}" loading="lazy" />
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
          <h3 class="comments-heading">Join the Discussion</h3>
          <div class="giscus-wrapper" id="giscusContainer"></div>
        </div>
      </section>
    `;

    const giscusContainer = document.getElementById('giscusContainer');
    if (giscusContainer) {
      giscusContainer.innerHTML = '';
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
      giscusContainer.appendChild(giscusScript);

      if (!window.__geeoohGiscusThemeObserver) {
        window.__geeoohGiscusThemeObserver = new MutationObserver(() => {
          const iframe = document.querySelector('iframe.giscus-frame');
          if (!iframe || !iframe.contentWindow) return;
          const nextTheme = document.documentElement.getAttribute('data-theme') === 'light' ? 'light' : 'dark';
          iframe.contentWindow.postMessage(
            { giscus: { setConfig: { theme: nextTheme } } },
            'https://giscus.app'
          );
        });
        window.__geeoohGiscusThemeObserver.observe(document.documentElement, {
          attributes: true,
          attributeFilter: ['data-theme']
        });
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

    const doShare = async () => {
      if (navigator.share) {
        try {
          await navigator.share({ title: blog.title, text: blog.excerpt, url: shareUrl });
          return;
        } catch (_) {}
      }
      try {
        await navigator.clipboard.writeText(shareUrl);
        showToast('Article link copied to clipboard!');
      } catch (_) {}
    };
    document.getElementById('sharePostTopBtn')?.addEventListener('click', doShare);
    document.getElementById('tocCopyShareBtn')?.addEventListener('click', async () => {
      try {
        await navigator.clipboard.writeText(shareUrl);
        showToast('Article link copied to clipboard!');
      } catch (_) {}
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

  function setupBackToTop() {
    const btn = document.getElementById('backToTop');
    if (!btn) return;
    const sync = () => btn.classList.toggle('visible', window.scrollY > 400);
    window.addEventListener('scroll', sync, { passive: true });
    btn.addEventListener('click', () => window.scrollTo({ top: 0, behavior: 'smooth' }));
    sync();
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
      renderArticle(res.blog, res.related || []);
      window.scrollTo({ top: 0, behavior: 'auto' });
    } catch (_) {
      if (loading) loading.style.display = 'none';
      if (errEl) errEl.style.display = 'block';
    }
  }

  function init() {
    setupMobileNav();
    setupBackToTop();
    window.api.getSettings().then((res) => {
      if (res?.settings && typeof window.geeoohApplyPublicChrome === 'function') {
        window.geeoohApplyPublicChrome(res.settings);
      }
    }).catch(() => {});
    loadArticle();
  }

  window.addEventListener('popstate', loadArticle);

  if (document.readyState !== 'loading') init();
  else document.addEventListener('DOMContentLoaded', init);
})();
