(function () {
  'use strict';

  const esc = (v) => (window.Admin ? window.Admin.escapeHTML(v) : String(v || ''));
  let allBlogs = [];
  let currentRole = 'admin';
  let activeCommentsBlogId = null;

  function sanitizePreviewHtml(raw) {
    const str = String(raw || '');
    const looksHtml = /<\/?(?:p|h[1-6]|ul|ol|li|pre|code|blockquote|a|strong|em|br|hr|table|img)\b/i.test(str);
    if (!looksHtml && window.GeeoohMarkdown && typeof window.GeeoohMarkdown.render === 'function') {
      return window.GeeoohMarkdown.render(str);
    }
    if (!looksHtml) {
      return `<p>${esc(str).replace(/\n/g, '<br>')}</p>`;
    }
    const allowedTags = new Set([
      'p', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'ul', 'ol', 'li',
      'pre', 'code', 'blockquote', 'a', 'strong', 'b', 'em', 'i',
      'br', 'hr', 'table', 'thead', 'tbody', 'tr', 'th', 'td', 'img', 'span', 'div'
    ]);
    const doc = new DOMParser().parseFromString(str, 'text/html');
    const cleanNode = (node) => {
      Array.from(node.children).forEach((child) => {
        const tag = child.tagName.toLowerCase();
        if (!allowedTags.has(tag)) {
          child.replaceWith(...Array.from(child.childNodes));
          return;
        }
        Array.from(child.attributes).forEach((attr) => {
          const name = attr.name.toLowerCase();
          if (name.startsWith('on') || name === 'style') {
            child.removeAttribute(attr.name);
            return;
          }
          if ((name === 'href' || name === 'src') && !/^(https?:\/\/|\/|#)/i.test(attr.value.trim())) {
            child.removeAttribute(attr.name);
          }
        });
        if (tag === 'a') {
          child.setAttribute('target', '_blank');
          child.setAttribute('rel', 'noopener noreferrer');
        }
        cleanNode(child);
      });
    };
    cleanNode(doc.body);
    return doc.body.innerHTML;
  }

  function setBlogEditorMode(mode) {
    const writeBtn = document.getElementById('blogModeWriteBtn');
    const prevBtn = document.getElementById('blogModePreviewBtn');
    const textarea = document.getElementById('blogContent');
    const preview = document.getElementById('blogContentPreview');
    if (!textarea || !preview) return;
    const isPreview = mode === 'preview';
    writeBtn?.classList.toggle('active', !isPreview);
    prevBtn?.classList.toggle('active', isPreview);
    textarea.classList.toggle('is-hidden', isPreview);
    preview.classList.toggle('is-hidden', !isPreview);
    if (isPreview) {
      const content = textarea.value.trim();
      preview.innerHTML = content
        ? sanitizePreviewHtml(content)
        : '<div class="activity-empty">Nothing to preview yet.</div>';
      if (window.GeeoohMarkdown && typeof window.GeeoohMarkdown.wireInteractive === 'function') {
        window.GeeoohMarkdown.wireInteractive(preview);
      }
    }
  }

  async function loadBlogs() {
    const res = await window.api.getBlogs({ limit: 100 });
    allBlogs = res?.success && Array.isArray(res.blogs) ? res.blogs : [];
    renderTable();
  }

  function renderTable() {
    const tbody = document.getElementById('blogsTableBody');
    if (!tbody) return;
    const q = (document.getElementById('blogAdminSearch')?.value || '').trim().toLowerCase();
    const st = document.getElementById('blogStatusFilter')?.value || 'all';

    const list = allBlogs.filter((b) => {
      if (st !== 'all' && b.status !== st) return false;
      if (q && !`${b.title} ${b.slug} ${(b.tags || []).join(' ')}`.toLowerCase().includes(q)) return false;
      return true;
    });

    if (!list.length) {
      tbody.innerHTML = '<tr><td colspan="5" class="activity-empty">No articles found.</td></tr>';
      return;
    }

    tbody.innerHTML = list
      .map((b) => {
        const cmts = Array.isArray(b.comments) ? b.comments.length : Number(b.commentsCount || 0);
        return `
          <tr>
            <td>
              <div class="table-title">${esc(b.title)}</div>
              <div class="table-subtitle">/${esc(b.slug)} ${b.featured ? '· ★ Featured' : ''}</div>
            </td>
            <td><span class="table-badge">${esc(b.category)}</span></td>
            <td><span class="table-status ${b.status === 'published' ? 'published' : ''}">${esc(b.status)}</span></td>
            <td class="activity-meta">❤ ${Number(b.likes || 0)} · 👁 ${Number(b.views || 0)} · 💬 ${cmts}</td>
            <td>
              <div class="table-actions-wrap">
                <a href="/blog-detail.html?slug=${encodeURIComponent(b.slug)}" target="_blank" class="btn-admin-sm">Read</a>
                <button type="button" class="btn-admin-sm js-mod-cmt" data-id="${esc(b._id)}">Engage (${cmts})</button>
                ${
                  currentRole !== 'viewer'
                    ? `<button type="button" class="btn-admin-sm js-toggle-blog-status" data-id="${esc(b._id)}" title="Toggle Published / Draft">${b.status === 'published' ? 'Unpublish' : 'Publish'}</button>
                       <button type="button" class="btn-admin-sm js-toggle-blog-feat" data-id="${esc(b._id)}" title="Toggle Featured">${b.featured ? '★' : '☆'}</button>
                       <button type="button" class="btn-admin-sm js-edit-blog" data-id="${esc(b._id)}">Edit</button>`
                    : ''
                }
              </div>
            </td>
          </tr>
        `;
      })
      .join('');

    tbody.querySelectorAll('.js-edit-blog').forEach((btn) => {
      btn.addEventListener('click', () => {
        const b = allBlogs.find((x) => x._id === btn.getAttribute('data-id'));
        if (b) openBlogModal(b);
      });
    });

    tbody.querySelectorAll('.js-toggle-blog-status').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const b = allBlogs.find((x) => x._id === btn.getAttribute('data-id'));
        if (!b) return;
        const nextStatus = b.status === 'published' ? 'draft' : 'published';
        const res = await window.api.updateBlog(b._id, { status: nextStatus });
        if (res?.success) {
          window.Admin.showToast(`Article marked ${nextStatus}`, 'success');
          await loadBlogs();
        }
      });
    });

    tbody.querySelectorAll('.js-toggle-blog-feat').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const b = allBlogs.find((x) => x._id === btn.getAttribute('data-id'));
        if (!b) return;
        const res = await window.api.updateBlog(b._id, { featured: !b.featured });
        if (res?.success) {
          window.Admin.showToast(b.featured ? 'Unfeatured article' : 'Marked as Featured', 'success');
          await loadBlogs();
        }
      });
    });

    tbody.querySelectorAll('.js-mod-cmt').forEach((btn) => {
      btn.addEventListener('click', () => openCommentsModal(btn.getAttribute('data-id')));
    });
  }

  function openBlogModal(b = null) {
    document.getElementById('blogForm')?.reset();
    document.getElementById('blogId').value = b?._id || '';
    document.getElementById('blogTitle').value = b?.title || '';
    document.getElementById('blogSlug').value = b?.slug || '';
    document.getElementById('blogCategory').value = b?.category || 'engineering';
    document.getElementById('blogStatus').value = b?.status || 'draft';
    document.getElementById('blogFeatured').checked = Boolean(b?.featured);
    document.getElementById('blogExcerpt').value = b?.excerpt || '';
    document.getElementById('blogTags').value = (b?.tags || []).join(', ');
    document.getElementById('blogCoverImage').value = b?.coverImage || '';
    document.getElementById('blogContent').value = b?.content || '';
    document.getElementById('blogModalTitle').textContent = b ? `Edit: ${b.title}` : 'Write New Article';
    document.getElementById('deleteBlogModalBtn')?.classList.toggle('is-hidden', !(b && currentRole === 'admin'));
    setBlogEditorMode('write');
    document.getElementById('blogModal')?.classList.add('open');
  }

  async function openCommentsModal(blogId) {
    activeCommentsBlogId = blogId;
    const modal = document.getElementById('commentsModal');
    const listEl = document.getElementById('modCommentsList');
    modal?.classList.add('open');
    listEl.innerHTML = '<div class="activity-empty">Loading...</div>';

    const res = await window.api.getBlog(blogId);
    const blog = res?.blog;
    if (!blog) return;
    document.getElementById('commentsModalTitle').textContent = `Engagement: ${blog.title}`;
    document.getElementById('modLikesCount').textContent = String(blog.likes || 0);
    const comments = Array.isArray(blog.comments) ? blog.comments : [];
    if (!comments.length) {
      listEl.innerHTML = '<div class="activity-empty">No comments on this post yet.</div>';
      return;
    }
    listEl.innerHTML = comments
      .map(
        (c) => `
      <div class="comment-mod-card">
        <div class="comment-mod-head">
          <strong>${esc(c.name)} ${c.email ? `(${esc(c.email)})` : ''}</strong>
          <span class="admin-role-pill">${c.approved !== false ? 'Visible' : 'Hidden'}</span>
        </div>
        <p class="comment-mod-body">${esc(c.content)}</p>
        ${
          currentRole !== 'viewer'
            ? `<div class="table-actions-wrap">
                <button type="button" class="btn-admin-sm js-toggle-cmt" data-cid="${esc(c._id)}" data-approved="${c.approved !== false ? '1' : '0'}">
                  ${c.approved !== false ? 'Hide' : 'Approve'}
                </button>
                <button type="button" class="btn-admin-sm is-danger js-del-cmt" data-cid="${esc(c._id)}">Delete</button>
              </div>`
            : ''
        }
      </div>
    `
      )
      .join('');

    listEl.querySelectorAll('.js-toggle-cmt').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const cid = btn.getAttribute('data-cid');
        const currentlyApproved = btn.getAttribute('data-approved') === '1';
        await window.api.moderateBlogComment(blogId, cid, !currentlyApproved);
        window.Admin.showToast(currentlyApproved ? 'Comment hidden' : 'Comment approved', 'success');
        await openCommentsModal(blogId);
        await loadBlogs();
      });
    });

    listEl.querySelectorAll('.js-del-cmt').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const cid = btn.getAttribute('data-cid');
        if (!cid || !window.confirm('Delete this comment permanently?')) return;
        await window.api.deleteBlogComment(blogId, cid);
        window.Admin.showToast('Comment deleted', 'success');
        await openCommentsModal(blogId);
        await loadBlogs();
      });
    });
  }

  async function init() {
    const user = await window.AdminShell.ready();
    currentRole = user?.role || 'admin';
    await loadBlogs();

    document.getElementById('blogAdminSearch')?.addEventListener('input', renderTable);
    document.getElementById('blogStatusFilter')?.addEventListener('change', renderTable);
    document.getElementById('newBlogBtn')?.addEventListener('click', () => openBlogModal(null));
    document.getElementById('closeBlogModal')?.addEventListener('click', () => document.getElementById('blogModal')?.classList.remove('open'));
    document.getElementById('cancelBlogModal')?.addEventListener('click', () => document.getElementById('blogModal')?.classList.remove('open'));
    document.getElementById('closeCommentsModal')?.addEventListener('click', () => document.getElementById('commentsModal')?.classList.remove('open'));

    document.getElementById('blogModeWriteBtn')?.addEventListener('click', () => setBlogEditorMode('write'));
    document.getElementById('blogModePreviewBtn')?.addEventListener('click', () => setBlogEditorMode('preview'));

    document.getElementById('blogCoverUpload')?.addEventListener('change', async (e) => {
      const file = e.target.files?.[0];
      if (!file) return;
      try {
        const res = await window.api.uploadFile(file, 'blogs');
        if (res?.url) {
          document.getElementById('blogCoverImage').value = res.url;
          window.Admin.showToast('Cover image uploaded!', 'success');
        }
      } catch (err) {
        window.Admin.showToast(err.message || 'Upload failed', 'error');
      }
      e.target.value = '';
    });

    document.getElementById('blogForm')?.addEventListener('submit', async (e) => {
      e.preventDefault();
      const id = document.getElementById('blogId').value.trim();
      const payload = {
        title: document.getElementById('blogTitle').value.trim(),
        slug: document.getElementById('blogSlug').value.trim() || undefined,
        category: document.getElementById('blogCategory').value.trim() || 'engineering',
        status: document.getElementById('blogStatus').value,
        featured: document.getElementById('blogFeatured').checked,
        excerpt: document.getElementById('blogExcerpt').value.trim(),
        tags: document.getElementById('blogTags').value.split(',').map((t) => t.trim()).filter(Boolean),
        coverImage: document.getElementById('blogCoverImage').value.trim(),
        content: document.getElementById('blogContent').value.trim()
      };
      const res = id ? await window.api.updateBlog(id, payload) : await window.api.createBlog(payload);
      if (res?.success) {
        window.Admin.showToast(id ? 'Article updated!' : 'Article saved!', 'success');
        document.getElementById('blogModal')?.classList.remove('open');
        await loadBlogs();
      } else {
        window.Admin.showToast(res?.message || 'Save failed', 'error');
      }
    });

    document.getElementById('deleteBlogModalBtn')?.addEventListener('click', async () => {
      const id = document.getElementById('blogId').value.trim();
      if (!id || !window.confirm('Delete this article permanently?')) return;
      const res = await window.api.deleteBlog(id);
      if (res?.success) {
        window.Admin.showToast('Article deleted', 'success');
        document.getElementById('blogModal')?.classList.remove('open');
        await loadBlogs();
      }
    });

    document.getElementById('resetBlogLikesBtn')?.addEventListener('click', async () => {
      if (!activeCommentsBlogId || !window.confirm('Reset persistent likes on this article to 0?')) return;
      const res = await window.api.resetBlogLikes(activeCommentsBlogId);
      if (res?.success) {
        window.Admin.showToast('Likes reset to 0', 'success');
        await openCommentsModal(activeCommentsBlogId);
        await loadBlogs();
      }
    });
  }

  document.addEventListener('DOMContentLoaded', init);
})();
