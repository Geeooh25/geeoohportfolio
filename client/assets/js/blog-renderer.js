/**
 * blog-renderer.js — Shared Structured Block & Safe Fallback Renderer for GEEOOH Blog
 * Renders all 17 structured editorial/technical blocks cleanly in Admin Preview and Public Blog Detail.
 * Zero raw HTML execution: all text is escaped first; only safe inline formatting and allowlisted URLs render.
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) {
    module.exports = factory();
  } else {
    root.GeeoohBlogRenderer = factory();
  }
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  function escapeHTML(str) {
    return String(str == null ? '' : str)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function sanitizeUrl(rawUrl, allowMailto) {
    var s = String(rawUrl || '').replace(/[\u0000-\u001F\u007F]/g, '').trim();
    if (!s) return '';
    if (s.charAt(0) === '/' && s.charAt(1) !== '/') return s;
    if (s.indexOf('./') === 0 || s.charAt(0) === '#') return s;
    if (/^https?:\/\/[^\s<>"']+$/i.test(s)) return s;
    if (allowMailto && /^mailto:[^\s<>"']+@[^\s<>"']+$/i.test(s)) return s;
    return '';
  }

  function toVideoEmbedUrl(rawUrl) {
    var safe = sanitizeUrl(rawUrl, false);
    if (!safe) return null;
    try {
      if (safe.charAt(0) === '/') {
        if (/\.(mp4|webm|ogg|ogv|mov|m4v)(\?.*)?$/i.test(safe)) {
          return { provider: 'file', url: safe };
        }
        return null;
      }
      var u = new URL(safe);
      var host = u.hostname.replace(/^www\./i, '').toLowerCase();
      if (host === 'youtube.com' || host === 'm.youtube.com' || host === 'youtu.be' || host === 'youtube-nocookie.com') {
        var vid = '';
        if (host === 'youtu.be') {
          vid = u.pathname.replace(/^\/+/, '').split('/')[0];
        } else if (u.pathname.indexOf('/embed/') === 0) {
          vid = u.pathname.split('/embed/')[1].split('/')[0];
        } else if (u.pathname.indexOf('/shorts/') === 0) {
          vid = u.pathname.split('/shorts/')[1].split('/')[0];
        } else {
          vid = u.searchParams.get('v') || '';
        }
        vid = vid.replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 32);
        if (vid) return { provider: 'youtube', url: 'https://www.youtube-nocookie.com/embed/' + vid };
      }
      if (host === 'vimeo.com' || host === 'player.vimeo.com') {
        var m = u.pathname.match(/(\d{5,15})/);
        if (m) return { provider: 'vimeo', url: 'https://player.vimeo.com/video/' + m[1] };
      }
      if (/\.(mp4|webm|ogg|ogv|mov|m4v)(\?.*)?$/i.test(u.pathname)) {
        return { provider: 'file', url: safe };
      }
    } catch (_) {}
    return null;
  }

  /**
   * Formats inline Markdown-like styling (**bold**, *italic*, `code`, [label](url)) safely on escaped text.
   */
  function formatInline(raw) {
    var input = String(raw == null ? '' : raw);
    if (!input) return '';

    var codeTokens = [];
    var masked = input.replace(/`([^`\n]+)`/g, function (_m, inner) {
      var idx = codeTokens.length;
      codeTokens.push('<code>' + escapeHTML(inner) + '</code>');
      return '\u0000CODE_' + idx + '\u0000';
    });

    var linkTokens = [];
    masked = masked.replace(/\[([^\]]+)\]\(([^)\s]+)\)/g, function (_m, label, url) {
      var safe = sanitizeUrl(url, true);
      if (!safe) return label;
      var idx = linkTokens.length;
      var isExt = /^https?:\/\//i.test(safe);
      var attrs = isExt ? ' target="_blank" rel="noopener noreferrer"' : '';
      linkTokens.push('<a href="' + escapeHTML(safe) + '"' + attrs + '>' + escapeHTML(label) + '</a>');
      return '\u0000LINK_' + idx + '\u0000';
    });

    var html = escapeHTML(masked);
    html = html.replace(/\*\*([^*]+?)\*\*/g, '<strong>$1</strong>');
    html = html.replace(/\*([^*\n]+?)\*/g, '<em>$1</em>');
    html = html.replace(/\n/g, '<br />');

    html = html.replace(/\u0000LINK_(\d+)\u0000/g, function (_m, i) {
      return linkTokens[Number(i)] || '';
    });
    html = html.replace(/\u0000CODE_(\d+)\u0000/g, function (_m, i) {
      return codeTokens[Number(i)] || '';
    });
    return html;
  }

  function parseHighlightedLines(spec) {
    var set = new Set();
    var parts = String(spec || '').split(',');
    for (var i = 0; i < parts.length; i++) {
      var part = parts[i].trim();
      if (!part) continue;
      var rangeMatch = part.match(/^(\d+)\s*-\s*(\d+)$/);
      if (rangeMatch) {
        var start = Math.max(1, parseInt(rangeMatch[1], 10));
        var end = Math.min(start + 200, parseInt(rangeMatch[2], 10));
        for (var n = start; n <= end; n++) set.add(n);
      } else if (/^\d+$/.test(part)) {
        var single = parseInt(part, 10);
        if (single >= 1) set.add(single);
      }
    }
    return set;
  }

  function splitHighlightedLines(highlightedHtml) {
    var rawLines = String(highlightedHtml || '').split('\n');
    var result = [];
    var openSpan = '';
    for (var i = 0; i < rawLines.length; i++) {
      var line = rawLines[i];
      var prefix = openSpan;
      // Track unclosed <span class="..."> from GeeoohMarkdown.highlightCode
      var temp = prefix + line;
      var openCount = (temp.match(/<span\b[^>]*>/g) || []).length;
      var closeCount = (temp.match(/<\/span>/g) || []).length;
      var suffix = '';
      if (openCount > closeCount) {
        var matches = temp.match(/<span\b[^>]*>/g);
        openSpan = matches ? matches[matches.length - 1] : '';
        suffix = '</span>';
      } else {
        openSpan = '';
      }
      result.push(prefix + (line || ' ') + suffix);
    }
    return result;
  }

  function highlightCodeLines(rawCode, lang) {
    var codeStr = String(rawCode || '').replace(/\r\n/g, '\n');
    if (
      typeof window !== 'undefined' &&
      window.GeeoohMarkdown &&
      typeof window.GeeoohMarkdown.highlightCode === 'function'
    ) {
      return splitHighlightedLines(window.GeeoohMarkdown.highlightCode(codeStr, lang));
    }
    return codeStr.split('\n').map(function (ln) {
      return escapeHTML(ln || ' ');
    });
  }

  function normalizeLangLabel(lang) {
    var map = {
      js: 'JavaScript',
      javascript: 'JavaScript',
      ts: 'TypeScript',
      typescript: 'TypeScript',
      jsx: 'JSX',
      tsx: 'TSX',
      html: 'HTML',
      css: 'CSS',
      json: 'JSON',
      py: 'Python',
      python: 'Python',
      sh: 'Shell',
      bash: 'Bash',
      sql: 'SQL',
      yaml: 'YAML',
      yml: 'YAML',
      md: 'Markdown',
      text: 'Plain Text',
      txt: 'Plain Text'
    };
    var key = String(lang || 'text').trim().toLowerCase();
    return map[key] || (key ? key.toUpperCase() : 'Code');
  }

  function renderCodeBlock(b) {
    var rawCode = String(b.code || '');
    var lang = String(b.language || 'javascript').toLowerCase();
    var lines = highlightCodeLines(rawCode, lang);
    var hlSet = parseHighlightedLines(b.highlightedLines);
    var showNums = Boolean(b.showLineNumbers);
    var headerLabel = b.title || b.filename || normalizeLangLabel(lang);

    var noteBefore = b.noteBefore
      ? '<p class="blk-code-note is-before">' + formatInline(b.noteBefore) + '</p>'
      : '';
    var noteAfter = b.noteAfter
      ? '<p class="blk-code-note is-after">' + formatInline(b.noteAfter) + '</p>'
      : '';
    var explanation = b.explanation
      ? '<div class="blk-code-explain">' + formatInline(b.explanation) + '</div>'
      : '';

    var linesHtml = lines
      .map(function (lnHtml, idx) {
        var lnNum = idx + 1;
        var isHl = hlSet.has(lnNum);
        return (
          '<div class="blk-code-line' + (isHl ? ' is-highlighted' : '') + '">' +
          (showNums ? '<span class="blk-code-ln" aria-hidden="true">' + lnNum + '</span>' : '') +
          '<span class="blk-code-text">' + lnHtml + '</span>' +
          '</div>'
        );
      })
      .join('');

    return (
      '<div class="blk-code-wrap">' +
      noteBefore +
      '<div class="blk-code-card' + (showNums ? ' has-line-numbers' : '') + '">' +
      '<div class="blk-code-header">' +
      '<div class="blk-code-meta">' +
      '<span class="blk-code-lang">' + escapeHTML(normalizeLangLabel(lang)) + '</span>' +
      (b.filename ? '<span class="blk-code-file">' + escapeHTML(b.filename) + '</span>' : '') +
      (b.title && b.title !== b.filename ? '<span class="blk-code-title">' + escapeHTML(b.title) + '</span>' : '') +
      '</div>' +
      '<button type="button" class="blk-code-copy js-blog-copy-code" aria-label="Copy ' + escapeHTML(headerLabel) + ' code">' +
      '<span class="material-symbols-outlined" aria-hidden="true">content_copy</span>' +
      '<span class="js-copy-label">Copy</span>' +
      '</button>' +
      '</div>' +
      '<pre class="blk-code-pre" data-raw-code="' + escapeHTML(rawCode) + '"><code>' + linesHtml + '</code></pre>' +
      explanation +
      '</div>' +
      noteAfter +
      '</div>'
    );
  }

  function renderProjectMiniCard(p) {
    var slug = p.slug || p._id || '';
    var href = '/projects/' + encodeURIComponent(slug);
    var img = p.heroImage || '/og-image/project/' + encodeURIComponent(slug) + '.svg';
    var techs = Array.isArray(p.technologies) ? p.technologies.slice(0, 4) : [];
    return (
      '<a href="' + escapeHTML(href) + '" class="blk-rel-card">' +
      '<div class="blk-rel-thumb">' +
      '<img src="' + escapeHTML(img) + '" alt="' + escapeHTML(p.title || 'Project') + '" loading="lazy" referrerpolicy="no-referrer" />' +
      '</div>' +
      '<div class="blk-rel-body">' +
      '<span class="blk-rel-kicker">' + escapeHTML(p.category || 'project') + '</span>' +
      '<h5>' + escapeHTML(p.title || '') + '</h5>' +
      '<p>' + escapeHTML((p.description || '').slice(0, 120)) + '</p>' +
      (techs.length
        ? '<div class="blk-rel-tech">' + techs.map(function (t) { return '<span>' + escapeHTML(t) + '</span>'; }).join('') + '</div>'
        : '') +
      '</div>' +
      '</a>'
    );
  }

  function renderArticleMiniCard(a) {
    var slug = a.slug || a._id || '';
    var href = '/blog/' + encodeURIComponent(slug);
    var img = a.coverImage || '/og-image/blog/' + encodeURIComponent(slug) + '.svg';
    return (
      '<a href="' + escapeHTML(href) + '" class="blk-rel-card">' +
      '<div class="blk-rel-thumb">' +
      '<img src="' + escapeHTML(img) + '" alt="' + escapeHTML(a.coverImageAlt || a.title || 'Article') + '" loading="lazy" referrerpolicy="no-referrer" />' +
      '</div>' +
      '<div class="blk-rel-body">' +
      '<span class="blk-rel-kicker">' + escapeHTML(a.category || 'article') + ' · ' + Number(a.readTime || 2) + ' min read</span>' +
      '<h5>' + escapeHTML(a.title || '') + '</h5>' +
      '<p>' + escapeHTML((a.excerpt || a.subtitle || '').slice(0, 120)) + '</p>' +
      '</div>' +
      '</a>'
    );
  }

  function renderBlocks(blocks, options) {
    var opts = options || {};
    var relProjects = Array.isArray(opts.relatedProjectsData) ? opts.relatedProjectsData : [];
    var relArticles = Array.isArray(opts.relatedArticlesData) ? opts.relatedArticlesData : [];
    var isPreview = Boolean(opts.isPreview);

    var headings = [];
    var htmlParts = [];

    for (var i = 0; i < (Array.isArray(blocks) ? blocks.length : 0); i++) {
      var b = blocks[i];
      if (!b || typeof b !== 'object') continue;
      var type = String(b.type || '').toLowerCase();

      if (type === 'heading') {
        var text = String(b.text || '').trim();
        if (!text) continue;
        var rawLvl = Number(b.level) || 2;
        var tagLevel = rawLvl <= 2 ? 2 : 3;
        var cleanIdSlug = text.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'section';
        var id = 'sec-' + cleanIdSlug + '-' + headings.length;
        headings.push({ level: tagLevel, text: text, id: id });
        htmlParts.push('<h' + tagLevel + ' id="' + escapeHTML(id) + '" class="blk-heading blk-h' + rawLvl + '">' + formatInline(text) + '</h' + tagLevel + '>');
      } else if (type === 'paragraph') {
        var pText = String(b.text || '').trim();
        if (!pText) continue;
        var isLead = b.tone === 'lead';
        htmlParts.push('<p class="blk-paragraph' + (isLead ? ' is-lead' : '') + '">' + formatInline(pText) + '</p>');
      } else if (type === 'list') {
        var items = Array.isArray(b.items) ? b.items : [];
        if (!items.length) continue;
        var style = b.style || 'unordered';
        if (style === 'checklist') {
          htmlParts.push(
            '<ul class="blk-checklist">' +
            items
              .map(function (it) {
                var itemText = typeof it === 'string' ? it : it.text;
                var checked = Boolean(typeof it === 'object' && it.checked);
                return (
                  '<li class="blk-check-item' + (checked ? ' is-checked' : '') + '">' +
                  '<label class="blk-check-label">' +
                  '<input type="checkbox" class="js-blk-checklist-box"' + (checked ? ' checked' : '') + ' />' +
                  '<span>' + formatInline(itemText || '') + '</span>' +
                  '</label>' +
                  '</li>'
                );
              })
              .join('') +
            '</ul>'
          );
        } else {
          var tag = style === 'ordered' ? 'ol' : 'ul';
          htmlParts.push(
            '<' + tag + ' class="blk-list">' +
            items
              .map(function (it) {
                var itemText = typeof it === 'string' ? it : it.text;
                return '<li>' + formatInline(itemText || '') + '</li>';
              })
              .join('') +
            '</' + tag + '>'
          );
        }
      } else if (type === 'quote') {
        var qText = String(b.text || '').trim();
        if (!qText) continue;
        var qMeta = [b.attribution, b.role].filter(Boolean).map(escapeHTML).join(' · ');
        htmlParts.push(
          '<figure class="blk-quote">' +
          '<blockquote><p>' + formatInline(qText) + '</p></blockquote>' +
          (qMeta ? '<figcaption class="blk-quote-cite">— ' + qMeta + '</figcaption>' : '') +
          '</figure>'
        );
      } else if (type === 'callout') {
        var cText = String(b.text || b.body || '').trim();
        var cTitle = String(b.title || '').trim();
        if (!cText && !cTitle) continue;
        var variant = ['info', 'tip', 'important', 'warning'].indexOf(b.variant) !== -1 ? b.variant : 'info';
        var icons = { info: 'info', tip: 'lightbulb', important: 'bolt', warning: 'warning' };
        htmlParts.push(
          '<aside class="blk-callout is-' + variant + '" role="note">' +
          '<div class="blk-callout-icon" aria-hidden="true"><span class="material-symbols-outlined">' + icons[variant] + '</span></div>' +
          '<div class="blk-callout-body">' +
          (cTitle ? '<strong class="blk-callout-title">' + escapeHTML(cTitle) + '</strong>' : '') +
          (cText ? '<p class="blk-callout-text">' + formatInline(cText) + '</p>' : '') +
          '</div>' +
          '</aside>'
        );
      } else if (type === 'code') {
        if (!String(b.code || '').trim()) continue;
        htmlParts.push(renderCodeBlock(b));
      } else if (type === 'image') {
        var imgUrl = sanitizeUrl(b.url, false);
        if (!imgUrl) {
          if (isPreview) {
            htmlParts.push('<div class="blk-empty-note">Image block: add an uploaded file or valid URL.</div>');
          }
          continue;
        }
        var align = ['left', 'center', 'right', 'full'].indexOf(b.alignment) !== -1 ? b.alignment : 'center';
        var size = ['small', 'medium', 'large', 'full'].indexOf(b.size) !== -1 ? b.size : 'large';
        var alt = String(b.alt || b.caption || 'Article visual').trim();
        var linkUrl = sanitizeUrl(b.linkUrl, false);
        htmlParts.push(
          '<figure class="blk-image align-' + align + ' size-' + size + '">' +
          '<div class="blk-image-frame">' +
          '<img src="' + escapeHTML(imgUrl) + '" alt="' + escapeHTML(alt) + '" loading="lazy" referrerpolicy="no-referrer" class="js-blog-lightbox" data-caption="' + escapeHTML(b.caption || alt) + '" />' +
          '<button type="button" class="blk-image-zoom js-blog-lightbox" data-src="' + escapeHTML(imgUrl) + '" data-caption="' + escapeHTML(b.caption || alt) + '" aria-label="Expand image">' +
          '<span class="material-symbols-outlined">zoom_in</span>' +
          '</button>' +
          '</div>' +
          ((b.caption || b.description || b.attribution || linkUrl)
            ? '<figcaption class="blk-image-cap">' +
              (b.caption ? '<span class="blk-image-cap-title">' + formatInline(b.caption) + '</span>' : '') +
              (b.description ? '<span class="blk-image-cap-desc">' + formatInline(b.description) + '</span>' : '') +
              (b.attribution ? '<span class="blk-image-cap-credit">Credit: ' + escapeHTML(b.attribution) + '</span>' : '') +
              (linkUrl ? ' <a href="' + escapeHTML(linkUrl) + '" target="_blank" rel="noopener noreferrer" class="blk-image-cap-link">View source ↗</a>' : '') +
              '</figcaption>'
            : '') +
          '</figure>'
        );
      } else if (type === 'video') {
        var embed = toVideoEmbedUrl(b.url);
        if (!embed) {
          if (isPreview) {
            htmlParts.push('<div class="blk-empty-note">Video block: add a valid YouTube, Vimeo, or MP4/WebM URL.</div>');
          }
          continue;
        }
        var mediaHtml =
          embed.provider === 'file'
            ? '<video controls preload="metadata"' + (b.poster && sanitizeUrl(b.poster, false) ? ' poster="' + escapeHTML(sanitizeUrl(b.poster, false)) + '"' : '') + '><source src="' + escapeHTML(embed.url) + '" /></video>'
            : '<iframe src="' + escapeHTML(embed.url) + '" title="' + escapeHTML(b.title || 'Embedded video') + '" loading="lazy" allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture" allowfullscreen referrerpolicy="strict-origin-when-cross-origin"></iframe>';
        htmlParts.push(
          '<figure class="blk-video">' +
          '<div class="blk-video-aspect">' + mediaHtml + '</div>' +
          ((b.title || b.caption)
            ? '<figcaption class="blk-video-cap">' +
              (b.title ? '<strong>' + escapeHTML(b.title) + '</strong> ' : '') +
              (b.caption ? '<span>' + formatInline(b.caption) + '</span>' : '') +
              '</figcaption>'
            : '') +
          '</figure>'
        );
      } else if (type === 'attachment') {
        var fileUrl = sanitizeUrl(b.url, false);
        if (!fileUrl) continue;
        var fSize = b.fileSize || b.sizeLabel || '';
        htmlParts.push(
          '<div class="blk-attachment">' +
          '<div class="blk-attachment-icon"><span class="material-symbols-outlined">attach_file</span></div>' +
          '<div class="blk-attachment-info">' +
          '<div class="blk-attachment-title">' + escapeHTML(b.label || 'Download Resource') + '</div>' +
          ((b.fileType || fSize || b.description)
            ? '<div class="blk-attachment-meta">' +
              [b.fileType, fSize].filter(Boolean).map(escapeHTML).join(' · ') +
              (b.description ? (b.fileType || fSize ? ' — ' : '') + escapeHTML(b.description) : '') +
              '</div>'
            : '') +
          '</div>' +
          '<a href="' + escapeHTML(fileUrl) + '" target="_blank" rel="noopener noreferrer" download class="blk-attachment-btn">' +
          '<span class="material-symbols-outlined">download</span><span>Download</span>' +
          '</a>' +
          '</div>'
        );
      } else if (type === 'table') {
        var headers = Array.isArray(b.headers) ? b.headers : [];
        var rows = Array.isArray(b.rows) ? b.rows : [];
        if (!headers.length && !rows.length) continue;
        var rawAlign = Array.isArray(b.alignment) ? b.alignment[0] : b.alignment;
        var alignTbl = ['left', 'center', 'right'].indexOf(rawAlign) !== -1 ? rawAlign : 'left';
        htmlParts.push(
          '<div class="blk-table-wrap">' +
          '<table class="blk-table align-' + alignTbl + '">' +
          (b.caption ? '<caption>' + formatInline(b.caption) + '</caption>' : '') +
          (headers.length
            ? '<thead><tr>' + headers.map(function (h) { return '<th>' + formatInline(h) + '</th>'; }).join('') + '</tr></thead>'
            : '') +
          '<tbody>' +
          rows
            .map(function (r) {
              var cells = Array.isArray(r) ? r : [];
              return '<tr>' + cells.map(function (c) { return '<td>' + formatInline(c) + '</td>'; }).join('') + '</tr>';
            })
            .join('') +
          '</tbody>' +
          '</table>' +
          '</div>'
        );
      } else if (type === 'steps') {
        var steps = Array.isArray(b.items) ? b.items : [];
        if (!steps.length) continue;
        htmlParts.push(
          '<section class="blk-steps">' +
          (b.title ? '<h3 class="blk-section-title">' + escapeHTML(b.title) + '</h3>' : '') +
          '<ol class="blk-steps-list">' +
          steps
            .map(function (st, idx) {
              return (
                '<li class="blk-step-item">' +
                '<div class="blk-step-num">' + (idx + 1) + '</div>' +
                '<div class="blk-step-body">' +
                (st.title ? '<strong class="blk-step-title">' + formatInline(st.title) + '</strong>' : '') +
                (st.description ? '<p class="blk-step-desc">' + formatInline(st.description) + '</p>' : '') +
                (st.note ? '<div class="blk-step-note">' + formatInline(st.note) + '</div>' : '') +
                '</div>' +
                '</li>'
              );
            })
            .join('') +
          '</ol>' +
          '</section>'
        );
      } else if (type === 'faq') {
        var faqs = Array.isArray(b.items) ? b.items : [];
        if (!faqs.length) continue;
        htmlParts.push(
          '<section class="blk-faq">' +
          (b.title ? '<h3 class="blk-section-title">' + escapeHTML(b.title) + '</h3>' : '') +
          '<div class="blk-faq-list">' +
          faqs
            .map(function (f) {
              return (
                '<details class="blk-faq-item">' +
                '<summary class="blk-faq-q"><span>' + formatInline(f.question || '') + '</span><span class="material-symbols-outlined">expand_more</span></summary>' +
                '<div class="blk-faq-a">' + formatInline(f.answer || '') + '</div>' +
                '</details>'
              );
            })
            .join('') +
          '</div>' +
          '</section>'
        );
      } else if (type === 'link_card') {
        var lUrl = sanitizeUrl(b.url, false);
        if (!lUrl) continue;
        var ext = /^https?:\/\//i.test(lUrl);
        htmlParts.push(
          '<a href="' + escapeHTML(lUrl) + '"' + (ext ? ' target="_blank" rel="noopener noreferrer"' : '') + ' class="blk-link-card">' +
          '<div class="blk-link-card-main">' +
          (b.source ? '<span class="blk-link-source">' + escapeHTML(b.source) + '</span>' : '') +
          '<strong class="blk-link-title">' + escapeHTML(b.title || lUrl) + '</strong>' +
          (b.description ? '<p class="blk-link-desc">' + escapeHTML(b.description) + '</p>' : '') +
          '</div>' +
          '<span class="blk-link-cta">' + escapeHTML(b.label || 'Open Resource') + ' <span class="material-symbols-outlined">arrow_outward</span></span>' +
          '</a>'
        );
      } else if (type === 'related_projects') {
        var pIds = Array.isArray(b.projectIds) ? b.projectIds.map(String) : [];
        var matchedProjects = relProjects.filter(function (p) {
          return !pIds.length || pIds.indexOf(String(p._id)) !== -1 || pIds.indexOf(String(p.slug)) !== -1;
        });
        if (!matchedProjects.length) {
          if (isPreview) htmlParts.push('<div class="blk-empty-note">Related Projects block (' + pIds.length + ' selected).</div>');
          continue;
        }
        htmlParts.push(
          '<section class="blk-rel-group">' +
          '<h3 class="blk-section-title">' + escapeHTML(b.title || 'Related Projects') + '</h3>' +
          '<div class="blk-rel-grid">' + matchedProjects.map(renderProjectMiniCard).join('') + '</div>' +
          '</section>'
        );
      } else if (type === 'related_articles') {
        var aIds = Array.isArray(b.articleIds) ? b.articleIds.map(String) : [];
        var matchedArticles = relArticles.filter(function (a) {
          return !aIds.length || aIds.indexOf(String(a._id)) !== -1 || aIds.indexOf(String(a.slug)) !== -1;
        });
        if (!matchedArticles.length) {
          if (isPreview) htmlParts.push('<div class="blk-empty-note">Related Articles block (' + aIds.length + ' selected).</div>');
          continue;
        }
        htmlParts.push(
          '<section class="blk-rel-group">' +
          '<h3 class="blk-section-title">' + escapeHTML(b.title || 'Further Reading') + '</h3>' +
          '<div class="blk-rel-grid">' + matchedArticles.map(renderArticleMiniCard).join('') + '</div>' +
          '</section>'
        );
      } else if (type === 'project_spotlight') {
        var spProj = relProjects.find(function (p) {
          return String(p._id) === String(b.projectId) || String(p.slug) === String(b.projectId);
        });
        if (!spProj) {
          if (isPreview) htmlParts.push('<div class="blk-empty-note">Project Spotlight: select a published project.</div>');
          continue;
        }
        var spHref = '/projects/' + encodeURIComponent(spProj.slug || spProj._id);
        var spImg = spProj.heroImage || '/og-image/project/' + encodeURIComponent(spProj.slug) + '.svg';
        var spTech = Array.isArray(spProj.technologies) ? spProj.technologies.slice(0, 5) : [];
        htmlParts.push(
          '<section class="blk-spotlight">' +
          '<div class="blk-spotlight-media">' +
          '<img src="' + escapeHTML(spImg) + '" alt="' + escapeHTML(spProj.title) + '" loading="lazy" referrerpolicy="no-referrer" />' +
          '</div>' +
          '<div class="blk-spotlight-body">' +
          '<span class="blk-spotlight-kicker">Project Spotlight · ' + escapeHTML(spProj.category || 'Full-Stack') + '</span>' +
          '<h4>' + escapeHTML(b.title || spProj.title) + '</h4>' +
          '<p>' + escapeHTML(b.summary || spProj.description || '') + '</p>' +
          (spTech.length
            ? '<div class="blk-rel-tech">' + spTech.map(function (t) { return '<span>' + escapeHTML(t) + '</span>'; }).join('') + '</div>'
            : '') +
          '<div class="blk-spotlight-actions">' +
          '<a href="' + escapeHTML(spHref) + '" class="blk-spotlight-cta">' + escapeHTML(b.ctaLabel || 'Explore Case Study') + ' →</a>' +
          (spProj.links && sanitizeUrl(spProj.links.live, false)
            ? '<a href="' + escapeHTML(sanitizeUrl(spProj.links.live, false)) + '" target="_blank" rel="noopener noreferrer" class="blk-spotlight-sec">Live Demo ↗</a>'
            : '') +
          '</div>' +
          '</div>' +
          '</section>'
        );
      } else if (type === 'divider') {
        htmlParts.push(
          b.label
            ? '<div class="blk-divider"><span>' + escapeHTML(b.label) + '</span></div>'
            : '<hr class="blk-hr" />'
        );
      }
    }

    return {
      html: htmlParts.join('\n') || '<p class="blk-paragraph">No article content available yet.</p>',
      headings: headings
    };
  }

  function renderLegacyMarkdown(rawContent) {
    var raw = String(rawContent || '').trim();
    if (!raw) return { html: '<p class="blk-paragraph">No article content available yet.</p>', headings: [] };

    var lines = raw.replace(/\r\n/g, '\n').split('\n');
    var blocks = [];
    var inCode = false;
    var codeLang = 'javascript';
    var codeBuf = [];
    var listBuf = [];
    var listStyle = null;

    var flushList = function () {
      if (listStyle && listBuf.length) {
        blocks.push({ type: 'list', style: listStyle, items: listBuf.slice() });
      }
      listBuf = [];
      listStyle = null;
    };

    for (var i = 0; i < lines.length; i++) {
      var line = lines[i];
      var fence = line.trim().match(/^```([a-zA-Z0-9_+-]*)/);
      if (fence && line.trim().indexOf('```') === 0) {
        flushList();
        if (!inCode) {
          inCode = true;
          codeLang = fence[1] || 'javascript';
          codeBuf = [];
        } else {
          blocks.push({ type: 'code', language: codeLang, code: codeBuf.join('\n'), showLineNumbers: true });
          inCode = false;
        }
        continue;
      }
      if (inCode) {
        codeBuf.push(line);
        continue;
      }
      var trimmed = line.trim();
      if (!trimmed) {
        flushList();
        continue;
      }
      if (trimmed === '---' || trimmed === '***') {
        flushList();
        blocks.push({ type: 'divider' });
        continue;
      }
      var hm = trimmed.match(/^(#{1,3})\s+(.*)$/);
      if (hm) {
        flushList();
        blocks.push({ type: 'heading', level: hm[1].length, text: hm[2].trim() });
        continue;
      }
      if (trimmed.indexOf('> ') === 0) {
        flushList();
        blocks.push({ type: 'quote', text: trimmed.slice(2).trim() });
        continue;
      }
      var ulm = trimmed.match(/^[-*]\s+(.*)$/);
      if (ulm) {
        if (listStyle !== 'unordered') flushList();
        listStyle = 'unordered';
        listBuf.push({ text: ulm[1].trim() });
        continue;
      }
      var olm = trimmed.match(/^\d+\.\s+(.*)$/);
      if (olm) {
        if (listStyle !== 'ordered') flushList();
        listStyle = 'ordered';
        listBuf.push({ text: olm[1].trim() });
        continue;
      }
      flushList();
      blocks.push({ type: 'paragraph', text: trimmed });
    }
    flushList();
    if (inCode && codeBuf.length) {
      blocks.push({ type: 'code', language: codeLang, code: codeBuf.join('\n'), showLineNumbers: true });
    }
    return renderBlocks(blocks, {});
  }

  function renderArticleBody(blog, options) {
    if (blog && Array.isArray(blog.blocks) && blog.blocks.length > 0) {
      return renderBlocks(blog.blocks, options);
    }
    return renderLegacyMarkdown(blog ? blog.content : '');
  }

  async function copyText(text) {
    var val = String(text || '');
    if (!val) return false;
    if (typeof navigator !== 'undefined' && navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
      try {
        await navigator.clipboard.writeText(val);
        return true;
      } catch (_) {}
    }
    if (typeof document !== 'undefined') {
      try {
        var ta = document.createElement('textarea');
        ta.value = val;
        ta.setAttribute('readonly', '');
        ta.style.cssText = 'position:fixed;left:-9999px;top:0;opacity:0;';
        document.body.appendChild(ta);
        ta.focus();
        ta.select();
        var ok = document.execCommand('copy');
        document.body.removeChild(ta);
        return Boolean(ok);
      } catch (_) {
        return false;
      }
    }
    return false;
  }

  function wireInteractive(rootEl, opts) {
    if (!rootEl) return;
    var options = opts || {};
    var notify = typeof options.onToast === 'function' ? options.onToast : function () {};

    rootEl.querySelectorAll('.js-blog-copy-code').forEach(function (btn) {
      if (btn.dataset.wired) return;
      btn.dataset.wired = '1';
      btn.addEventListener('click', async function () {
        var card = btn.closest('.blk-code-card');
        var pre = card ? card.querySelector('pre.blk-code-pre') : null;
        var raw = pre ? pre.getAttribute('data-raw-code') || pre.textContent || '' : '';
        var ok = await copyText(raw);
        var label = btn.querySelector('.js-copy-label');
        if (ok) {
          btn.classList.add('is-copied');
          if (label) label.textContent = 'Copied';
          notify('Code snippet copied to clipboard!');
          setTimeout(function () {
            btn.classList.remove('is-copied');
            if (label) label.textContent = 'Copy';
          }, 1800);
        } else {
          notify('Unable to access clipboard — select code manually.');
        }
      });
    });

    rootEl.querySelectorAll('.js-blk-checklist-box').forEach(function (box) {
      if (box.dataset.wired) return;
      box.dataset.wired = '1';
      box.addEventListener('change', function () {
        var li = box.closest('.blk-check-item');
        if (li) li.classList.toggle('is-checked', box.checked);
      });
    });

    if (typeof options.onImageClick === 'function') {
      rootEl.querySelectorAll('.js-blog-lightbox').forEach(function (trigger) {
        if (trigger.dataset.wired) return;
        trigger.dataset.wired = '1';
        trigger.addEventListener('click', function (e) {
          e.preventDefault();
          var src = trigger.getAttribute('data-src') || trigger.getAttribute('src') || '';
          var caption = trigger.getAttribute('data-caption') || trigger.getAttribute('alt') || '';
          if (src) options.onImageClick(src, caption);
        });
      });
    }
  }

  return {
    escapeHTML: escapeHTML,
    sanitizeUrl: sanitizeUrl,
    toVideoEmbedUrl: toVideoEmbedUrl,
    formatInline: formatInline,
    parseHighlightedLines: parseHighlightedLines,
    renderBlocks: renderBlocks,
    renderLegacyMarkdown: renderLegacyMarkdown,
    renderArticleBody: renderArticleBody,
    copyText: copyText,
    wireInteractive: wireInteractive
  };
});
