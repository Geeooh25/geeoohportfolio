(function () {
  'use strict';

  const esc = (v) => (window.Admin ? window.Admin.escapeHTML(v) : String(v || ''));

  let allBlogs = [];
  let allProjects = [];
  let currentRole = 'admin';
  let activeCommentsBlogId = null;

  let studioState = {
    id: '',
    blocks: [],
    slugTouched: false,
    dirty: false,
    saving: false,
    previewWidth: 'desktop',
    activeTab: 'compose',
    pendingMediaCallback: null
  };

  const BLOCK_META = {
    heading: {
      label: 'Section Heading',
      icon: 'title',
      purpose: 'Creates scannable article sections and populates the Table of Contents automatically.',
      putHere: 'Keep headings concise (3–9 words). Avoid raw tags or punctuation clutter.',
      looksLike: 'Bold display heading on the page with an automatic jump link in the sidebar.'
    },
    paragraph: {
      label: 'Paragraph',
      icon: 'notes',
      purpose: 'Standard prose or an opening lead summary paragraph.',
      putHere: 'Write natural text. Use Bold, Italic, Code, or Add Link buttons to emphasize phrases.',
      looksLike: 'Readable 68-character-wide typography; Lead tone renders slightly larger as an intro.'
    },
    list: {
      label: 'List / Checklist',
      icon: 'format_list_bulleted',
      purpose: 'Bullets, numbered steps, or interactive checkboxes.',
      putHere: 'Add one clear point per item. Reorder or remove rows effortlessly.',
      looksLike: 'Clean bulleted list, numbered list, or checkable items with tactile hover feedback.'
    },
    quote: {
      label: 'Pull Quote',
      icon: 'format_quote',
      purpose: 'Highlights an engineering principle, insight, or testimonial.',
      putHere: 'Short memorable quote with optional author attribution and role.',
      looksLike: 'Editorial serif italic callout card with soft tinted surface and subtle border.'
    },
    callout: {
      label: 'Callout Box',
      icon: 'campaign',
      purpose: 'Draws attention to notes, tips, best practices, or warnings.',
      putHere: 'Choose Info, Tip, Important, or Warning, add an optional heading and concise message.',
      looksLike: 'Structured notice card with matching icon and subtle semantic highlight.'
    },
    code: {
      label: 'Code Snippet',
      icon: 'code_blocks',
      purpose: 'Displays syntax-highlighted source code with optional filename, line numbers, and copy.',
      putHere: 'Select language, paste raw code cleanly, highlight key lines (e.g. 2, 5-8), and add explanation.',
      looksLike: 'Dark IDE-styled card with language badge, one-click Copy button, and line highlighting.'
    },
    image: {
      label: 'Image / Screenshot',
      icon: 'image',
      purpose: 'Embeds architecture diagrams, UI screenshots, or photos.',
      putHere: 'Upload an image or pick from Media Library, always add clear Alt Text and caption.',
      looksLike: 'Responsive framed figure with expand-to-lightbox support and optional credit link.'
    },
    video: {
      label: 'Video Embed',
      icon: 'smart_display',
      purpose: 'Safely embeds YouTube, Vimeo, or hosted MP4/WebM demo videos.',
      putHere: 'Paste a standard YouTube/Vimeo watch URL or upload/link a direct MP4/WebM file.',
      looksLike: 'Responsive 16:9 widescreen video player with optional title & caption.'
    },
    attachment: {
      label: 'Downloadable File',
      icon: 'attach_file',
      purpose: 'Shares PDF guides, whitepapers, schemas, or starter archives.',
      putHere: 'Upload or link the resource, give it a friendly label, file type (e.g. PDF), and size.',
      looksLike: 'Clean download card showing file badge and instant Download action.'
    },
    table: {
      label: 'Comparison Table',
      icon: 'table_chart',
      purpose: 'Compares benchmarks, options, API endpoints, or trade-offs.',
      putHere: 'Add columns and rows using the visual grid buttons—no pipes or HTML needed.',
      looksLike: 'Responsive styled data table with horizontal scroll on narrow mobile screens.'
    },
    steps: {
      label: 'Step-by-Step Guide',
      icon: 'format_list_numbered',
      purpose: 'Breaks down setup, migration, or deployment sequences.',
      putHere: 'Give each step a clear action title, explanation, and optional hint.',
      looksLike: 'Numbered timeline-style cards that guide readers chronologically.'
    },
    faq: {
      label: 'FAQ Accordion',
      icon: 'quiz',
      purpose: 'Answers common follow-up questions neatly without cluttering the post.',
      putHere: 'Add question and concise answer pairs.',
      looksLike: 'Expandable native accordion cards readers can click open on demand.'
    },
    link_card: {
      label: 'Bookmark Link Card',
      icon: 'link',
      purpose: 'Highlights external docs, RFCs, or repositories as a rich card.',
      putHere: 'Paste URL, title, source name (e.g. MDN / GitHub), and short description.',
      looksLike: 'Clickable card with external arrow and clear source metadata.'
    },
    project_spotlight: {
      label: 'Project Spotlight',
      icon: 'deployed_code',
      purpose: 'Showcases one of your portfolio projects directly inside the article.',
      putHere: 'Pick a published project and add custom commentary tying it to this post.',
      looksLike: 'Featured card with project thumbnail, tech stack tags, and Case Study CTA.'
    },
    related_projects: {
      label: 'Related Projects Row',
      icon: 'workspaces',
      purpose: 'Connects 1–4 portfolio projects discussed or relevant to the topic.',
      putHere: 'Check the projects you want readers to explore next.',
      looksLike: 'Compact visual grid linking directly to each project case study.'
    },
    related_articles: {
      label: 'Related Articles Row',
      icon: 'library_books',
      purpose: 'Creates a curated reading path to your other journal posts.',
      putHere: 'Check published posts from your journal.',
      looksLike: 'Editorial recommendation cards with cover thumbnails and read times.'
    },
    divider: {
      label: 'Section Divider',
      icon: 'horizontal_rule',
      purpose: 'Visually separates major shifts or acts in longer articles.',
      putHere: 'Leave label blank for a clean hairline, or add a short section marker.',
      looksLike: 'Crisp subtle horizontal rule with optional centered caption.'
    }
  };

  function makeUid(prefix = 'blk') {
    return `${prefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`;
  }

  function slugifyClient(text) {
    return String(text || '')
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 100);
  }

  function createDefaultBlock(type) {
    const id = makeUid('blk');
    switch (type) {
      case 'heading':
        return { id, type: 'heading', level: 2, text: '' };
      case 'paragraph':
        return { id, type: 'paragraph', tone: 'normal', text: '' };
      case 'list':
        return { id, type: 'list', style: 'unordered', items: [{ text: '', checked: false }] };
      case 'quote':
        return { id, type: 'quote', text: '', attribution: '', role: '' };
      case 'callout':
        return { id, type: 'callout', variant: 'info', title: 'Note', text: '' };
      case 'code':
        return {
          id,
          type: 'code',
          title: '',
          filename: '',
          language: 'javascript',
          code: '',
          showLineNumbers: true,
          highlightedLines: '',
          explanation: '',
          noteBefore: '',
          noteAfter: ''
        };
      case 'image':
        return {
          id,
          type: 'image',
          url: '',
          alt: '',
          caption: '',
          description: '',
          attribution: '',
          alignment: 'center',
          size: 'large',
          linkUrl: ''
        };
      case 'video':
        return { id, type: 'video', url: '', title: '', caption: '', poster: '' };
      case 'attachment':
        return { id, type: 'attachment', label: '', url: '', fileType: 'PDF', fileSize: '', description: '' };
      case 'table':
        return {
          id,
          type: 'table',
          caption: '',
          alignment: 'left',
          headers: ['Column 1', 'Column 2'],
          rows: [['', '']]
        };
      case 'steps':
        return {
          id,
          type: 'steps',
          title: 'Implementation Steps',
          items: [{ title: 'Step 1', description: '', note: '' }]
        };
      case 'faq':
        return {
          id,
          type: 'faq',
          title: 'Frequently Asked Questions',
          items: [{ question: '', answer: '' }]
        };
      case 'link_card':
        return { id, type: 'link_card', title: '', url: '', source: '', label: 'Open Link', description: '' };
      case 'project_spotlight':
        return { id, type: 'project_spotlight', projectId: '', title: '', summary: '', ctaLabel: 'Explore Case Study' };
      case 'related_projects':
        return { id, type: 'related_projects', title: 'Related Portfolio Projects', projectIds: [] };
      case 'related_articles':
        return { id, type: 'related_articles', title: 'Continue Reading', articleIds: [] };
      case 'divider':
        return { id, type: 'divider', label: '' };
      default:
        return { id, type: 'paragraph', tone: 'normal', text: '' };
    }
  }

  function getStarterTemplateBlocks(key) {
    if (key === 'tutorial') {
      return [
        { ...createDefaultBlock('paragraph'), tone: 'lead', text: 'Summarize what readers will build or learn and why this architecture matters in production.' },
        { ...createDefaultBlock('callout'), variant: 'info', title: 'Prerequisites', text: 'List runtime versions, APIs, or core concepts helpful before diving in.' },
        { ...createDefaultBlock('heading'), level: 2, text: 'Architecture Overview' },
        { ...createDefaultBlock('paragraph'), text: 'Explain the overall data flow and key trade-offs clearly.' },
        { ...createDefaultBlock('steps'), title: 'Step-by-Step Setup', items: [{ title: '1. Configure the foundation', description: 'Describe the initial setup step cleanly.', note: '' }, { title: '2. Wire the core handler', description: 'Explain how messages or requests are validated and handled.', note: '' }] },
        { ...createDefaultBlock('code'), title: 'Core Handler', filename: 'handler.ts', language: 'typescript', code: 'export async function handleSync(payload: unknown) {\n  // Add typed validation and idempotent persistence here\n  return { ok: true };\n}', showLineNumbers: true, explanation: 'Keep handlers idempotent so retries never duplicate state.' },
        { ...createDefaultBlock('heading'), level: 2, text: 'Verification Checklist' },
        { ...createDefaultBlock('list'), style: 'checklist', items: [{ text: 'Verified edge cases & error states', checked: true }, { text: 'Tested mobile & desktop responsiveness', checked: false }] }
      ];
    }
    if (key === 'postmortem') {
      return [
        { ...createDefaultBlock('callout'), variant: 'warning', title: 'Incident Summary', text: 'Briefly state what broke, user impact, detection time, and resolution.' },
        { ...createDefaultBlock('heading'), level: 2, text: 'Timeline & Root Cause' },
        { ...createDefaultBlock('paragraph'), tone: 'lead', text: 'Walk through the sequence of events that surfaced the failure.' },
        { ...createDefaultBlock('code'), title: 'Faulty Pattern vs Fix', filename: 'fix.js', language: 'javascript', code: '// Guard against concurrent mutations cleanly\nif (!lock.acquire()) return;\n', showLineNumbers: true, highlightedLines: '2' },
        { ...createDefaultBlock('heading'), level: 2, text: 'Preventive Actions' },
        { ...createDefaultBlock('table'), caption: 'Remediation Plan', headers: ['Action', 'Owner', 'Status'], rows: [['Add integration regression test', 'Engineering', 'Done'], ['Alert on threshold breach', 'Monitoring', 'Done']] }
      ];
    }
    if (key === 'casestudy') {
      return [
        { ...createDefaultBlock('paragraph'), tone: 'lead', text: 'Introduce the real-world problem this project solved and the measurable outcome.' },
        { ...createDefaultBlock('project_spotlight'), title: 'Featured Build', summary: 'Connect the live project record so readers can explore the architecture and demo directly.', ctaLabel: 'View Project Case Study' },
        { ...createDefaultBlock('heading'), level: 2, text: 'Key Engineering Decisions' },
        { ...createDefaultBlock('quote'), text: 'Simplicity at the protocol boundary pays dividends across every client surface.', attribution: 'Engineering Note', role: 'Architecture Principle' },
        { ...createDefaultBlock('faq'), title: 'Technical Q&A', items: [{ question: 'Why choose this stack?', answer: 'Explain latency, maintainability, and deployment requirements.' }] }
      ];
    }
    return [createDefaultBlock('paragraph')];
  }

  function convertLegacyContentToClientBlocks(rawContent) {
    const raw = String(rawContent || '').trim();
    if (!raw) return [createDefaultBlock('paragraph')];
    const lines = raw.replace(/\r\n/g, '\n').split('\n');
    const blocks = [];
    let inCode = false;
    let codeLang = 'javascript';
    let codeBuf = [];
    let listBuf = [];
    let listStyle = null;

    const flushList = () => {
      if (listStyle && listBuf.length) {
        blocks.push({ id: makeUid('blk'), type: 'list', style: listStyle, items: listBuf.slice() });
      }
      listBuf = [];
      listStyle = null;
    };

    for (const line of lines) {
      const fence = line.trim().match(/^```([a-zA-Z0-9_+-]*)/);
      if (fence && line.trim().startsWith('```')) {
        flushList();
        if (!inCode) {
          inCode = true;
          codeLang = fence[1] || 'javascript';
          codeBuf = [];
        } else {
          blocks.push({
            id: makeUid('blk'),
            type: 'code',
            title: '',
            filename: '',
            language: codeLang,
            code: codeBuf.join('\n'),
            showLineNumbers: true,
            highlightedLines: '',
            explanation: '',
            noteBefore: '',
            noteAfter: ''
          });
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
        flushList();
        continue;
      }
      if (trimmed === '---' || trimmed === '***') {
        flushList();
        blocks.push(createDefaultBlock('divider'));
        continue;
      }
      const hm = trimmed.match(/^(#{1,3})\s+(.*)$/);
      if (hm) {
        flushList();
        blocks.push({ id: makeUid('blk'), type: 'heading', level: hm[1].length, text: hm[2].trim() });
        continue;
      }
      if (trimmed.startsWith('> ')) {
        flushList();
        blocks.push({ id: makeUid('blk'), type: 'quote', text: trimmed.slice(2).trim(), attribution: '', role: '' });
        continue;
      }
      const ulm = trimmed.match(/^[-*]\s+(.*)$/);
      if (ulm) {
        if (listStyle !== 'unordered') flushList();
        listStyle = 'unordered';
        listBuf.push({ text: ulm[1].trim(), checked: false });
        continue;
      }
      const olm = trimmed.match(/^\d+\.\s+(.*)$/);
      if (olm) {
        if (listStyle !== 'ordered') flushList();
        listStyle = 'ordered';
        listBuf.push({ text: olm[1].trim(), checked: false });
        continue;
      }
      flushList();
      blocks.push({ id: makeUid('blk'), type: 'paragraph', tone: 'normal', text: trimmed });
    }
    flushList();
    if (inCode && codeBuf.length) {
      blocks.push({
        id: makeUid('blk'),
        type: 'code',
        title: '',
        filename: '',
        language: codeLang,
        code: codeBuf.join('\n'),
        showLineNumbers: true,
        highlightedLines: '',
        explanation: '',
        noteBefore: '',
        noteAfter: ''
      });
    }
    return blocks.length ? blocks : [createDefaultBlock('paragraph')];
  }

  function estimateReadTime(blocks) {
    let words = 0;
    for (const b of blocks || []) {
      if (!b) continue;
      if (b.text) words += String(b.text).trim().split(/\s+/).filter(Boolean).length;
      if (b.title) words += String(b.title).trim().split(/\s+/).filter(Boolean).length;
      if (b.code) words += Math.ceil(String(b.code).trim().split(/\s+/).filter(Boolean).length * 0.5);
      if (b.explanation) words += String(b.explanation).trim().split(/\s+/).filter(Boolean).length;
      if (Array.isArray(b.items)) {
        b.items.forEach((it) => {
          const t = typeof it === 'string' ? it : [it.text, it.title, it.description, it.question, it.answer].filter(Boolean).join(' ');
          words += t.trim().split(/\s+/).filter(Boolean).length;
        });
      }
      if (Array.isArray(b.rows)) {
        b.rows.forEach((r) => {
          if (Array.isArray(r)) words += r.join(' ').trim().split(/\s+/).filter(Boolean).length;
        });
      }
    }
    return Math.max(1, Math.ceil(words / 200));
  }

  function extractAutoExcerpt(blocks) {
    for (const b of blocks || []) {
      if (b.type === 'paragraph' && String(b.text || '').trim()) {
        return String(b.text).replace(/\*\*([^*]+)\*\*/g, '$1').replace(/\*([^*]+)\*/g, '$1').replace(/`([^`]+)`/g, '$1').slice(0, 220);
      }
    }
    for (const b of blocks || []) {
      if (b.type === 'callout' && String(b.text || '').trim()) return String(b.text).slice(0, 220);
      if (b.type === 'quote' && String(b.text || '').trim()) return String(b.text).slice(0, 220);
    }
    return '';
  }

  function toDatetimeLocalValue(iso) {
    if (!iso) return '';
    const d = new Date(iso);
    if (isNaN(d.getTime())) return '';
    const pad = (n) => String(n).padStart(2, '0');
    return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
  }

  function updateSaveIndicator(state, customText) {
    const el = document.getElementById('blogSaveIndicator');
    if (!el) return;
    el.dataset.state = state;
    const labels = {
      clean: 'Saved',
      dirty: 'Unsaved changes',
      saving: 'Saving...',
      error: 'Save failed — Retry'
    };
    el.textContent = customText || labels[state] || 'Saved';
  }

  function getDraftStorageKey(id) {
    return `geeooh_blog_draft_${id || 'new'}`;
  }

  function persistLocalDraftSnapshot() {
    if (!studioState.dirty || currentRole === 'viewer') return;
    try {
      const snap = collectFormPayload();
      snap._savedAt = Date.now();
      localStorage.setItem(getDraftStorageKey(studioState.id), JSON.stringify(snap));
    } catch (_) {}
  }

  function clearLocalDraftSnapshot(id) {
    try {
      localStorage.removeItem(getDraftStorageKey(id));
    } catch (_) {}
  }

  function markStudioDirty() {
    studioState.dirty = true;
    updateSaveIndicator('dirty');
    syncCountsAndSlug();
    persistLocalDraftSnapshot();
  }

  function syncCountsAndSlug() {
    const titleEl = document.getElementById('blogTitle');
    const slugEl = document.getElementById('blogSlug');
    const slugStatus = document.getElementById('blogSlugStatus');

    if (titleEl && slugEl && !studioState.slugTouched && !studioState.id) {
      slugEl.value = slugifyClient(titleEl.value);
    }

    const currentSlug = slugifyClient(slugEl?.value || '');
    if (slugStatus) {
      if (!currentSlug) {
        slugStatus.textContent = 'Auto';
        slugStatus.className = 'blog-slug-status';
      } else {
        const conflict = allBlogs.some(
          (b) => String(b._id) !== String(studioState.id) && String(b.slug || '').toLowerCase() === currentSlug
        );
        slugStatus.textContent = conflict ? 'Already in use' : 'Available';
        slugStatus.className = `blog-slug-status ${conflict ? 'is-conflict' : 'is-ok'}`;
      }
    }

    const summaryEl = document.getElementById('blogBlocksSummary');
    const estRead = estimateReadTime(studioState.blocks);
    if (summaryEl) {
      summaryEl.textContent = `${studioState.blocks.length} block${studioState.blocks.length === 1 ? '' : 's'} · ~${estRead} min read`;
    }

    const manualBox = document.getElementById('blogReadTimeManual');
    const readInput = document.getElementById('blogReadTime');
    if (readInput && manualBox) {
      readInput.readOnly = !manualBox.checked;
      readInput.disabled = currentRole === 'viewer' || !manualBox.checked;
      if (!manualBox.checked) {
        readInput.value = String(estRead);
      }
    }

    const statusVal = document.getElementById('blogStatus')?.value || 'draft';
    const schedHint = document.getElementById('blogScheduleHint');
    const schedInput = document.getElementById('blogPublishedAt');
    if (schedHint) {
      if (statusVal === 'scheduled') {
        schedHint.textContent = 'Required: choose the future date & time when this post should auto-publish.';
      } else if (statusVal === 'published') {
        schedHint.textContent = 'Optional: leave blank to use now, or set a custom publish date.';
      } else {
        schedHint.textContent = 'Set a future date to publish automatically when Status is set to Scheduled.';
      }
    }
    if (schedInput) {
      schedInput.required = statusVal === 'scheduled';
    }

    updateSeoPreviewCard();
  }

  function updateSeoPreviewCard() {
    const title = document.getElementById('blogTitle')?.value.trim() || 'Article Title';
    const excerpt = document.getElementById('blogExcerpt')?.value.trim() || '';
    const slug = slugifyClient(document.getElementById('blogSlug')?.value || title) || 'article-slug';
    const seoTitle = document.getElementById('blogSeoTitle')?.value.trim() || `${title} · GEEOOH Journal`;
    const seoDesc = document.getElementById('blogSeoDescription')?.value.trim() || excerpt || 'Engineering article on GEEOOH Portfolio.';

    const titleCountEl = document.getElementById('seoTitleCount');
    const descCountEl = document.getElementById('seoDescCount');
    if (titleCountEl) {
      const len = (document.getElementById('blogSeoTitle')?.value || '').length;
      titleCountEl.textContent = `${len} / 60`;
      titleCountEl.classList.toggle('is-warn', len > 60);
    }
    if (descCountEl) {
      const len = (document.getElementById('blogSeoDescription')?.value || '').length;
      descCountEl.textContent = `${len} / 160`;
      descCountEl.classList.toggle('is-warn', len > 160);
    }

    const pUrl = document.getElementById('seoPreviewUrl');
    const pTitle = document.getElementById('seoPreviewTitle');
    const pDesc = document.getElementById('seoPreviewDesc');
    if (pUrl) pUrl.textContent = `geeoohdev.netlify.app/blog/${slug}`;
    if (pTitle) pTitle.textContent = seoTitle;
    if (pDesc) pDesc.textContent = seoDesc;
  }

  function updateCoverPreview() {
    const img = document.getElementById('blogCoverPreviewImg');
    if (!img) return;
    const val = document.getElementById('blogCoverImage')?.value.trim();
    const slug = slugifyClient(document.getElementById('blogSlug')?.value || document.getElementById('blogTitle')?.value) || 'preview';
    img.src = val || `/og-image/blog/${encodeURIComponent(slug)}.svg`;
    img.onerror = () => {
      img.src = '/og-image/site.svg';
    };
  }

  function isGuideHidden(type) {
    try {
      return localStorage.getItem(`geeooh_blog_guide_hidden_${type}`) === '1';
    } catch (_) {
      return false;
    }
  }

  function setGuideHidden(type, hidden) {
    try {
      if (hidden) localStorage.setItem(`geeooh_blog_guide_hidden_${type}`, '1');
      else localStorage.removeItem(`geeooh_blog_guide_hidden_${type}`);
    } catch (_) {}
  }

  function renderBlockBodyFields(blk, idx) {
    const readOnlyAttr = currentRole === 'viewer' ? 'disabled' : '';
    const t = blk.type;

    if (t === 'heading') {
      return `
        <div class="blog-block-row-2">
          <div class="form-group">
            <label>Heading Level</label>
            <select class="js-blk-field" data-field="level" ${readOnlyAttr}>
              <option value="1" ${Number(blk.level) === 1 ? 'selected' : ''}>H1 — Major Section</option>
              <option value="2" ${!blk.level || Number(blk.level) === 2 ? 'selected' : ''}>H2 — Section Heading</option>
              <option value="3" ${Number(blk.level) === 3 ? 'selected' : ''}>H3 — Sub-section</option>
            </select>
          </div>
          <div class="form-group">
            <label>Heading Text</label>
            <input type="text" class="js-blk-field" data-field="text" value="${esc(blk.text || '')}" placeholder="Section heading..." ${readOnlyAttr} />
          </div>
        </div>
      `;
    }

    if (t === 'paragraph') {
      return `
        <div class="blog-para-toolbar">
          <div class="blog-para-fmt-btns">
            <button type="button" class="btn-admin-sm js-fmt-btn" data-fmt="bold" title="Bold selection" ${readOnlyAttr}><strong>B</strong></button>
            <button type="button" class="btn-admin-sm js-fmt-btn" data-fmt="italic" title="Italic selection" ${readOnlyAttr}><em>I</em></button>
            <button type="button" class="btn-admin-sm js-fmt-btn" data-fmt="code" title="Inline code" ${readOnlyAttr}><code>&lt;/&gt;</code></button>
            <button type="button" class="btn-admin-sm js-fmt-btn" data-fmt="link" title="Insert link" ${readOnlyAttr}><span class="material-symbols-outlined" style="font-size:15px;">link</span> Link</button>
          </div>
          <select class="js-blk-field blog-para-tone" data-field="tone" ${readOnlyAttr} aria-label="Paragraph tone">
            <option value="normal" ${blk.tone !== 'lead' ? 'selected' : ''}>Normal Paragraph</option>
            <option value="lead" ${blk.tone === 'lead' ? 'selected' : ''}>Lead Intro Paragraph</option>
          </select>
        </div>
        <div class="blog-link-popover is-hidden">
          <input type="text" class="js-link-label" placeholder="Link text (e.g. Read the RFC)" ${readOnlyAttr} />
          <input type="text" class="js-link-url" placeholder="https://example.com or /projects/..." ${readOnlyAttr} />
          <button type="button" class="btn-admin-sm js-link-insert" ${readOnlyAttr}>Insert</button>
          <button type="button" class="btn-admin-sm js-link-cancel">Cancel</button>
        </div>
        <textarea class="js-blk-field blog-para-textarea" data-field="text" rows="4" placeholder="Write this paragraph cleanly in plain words..." ${readOnlyAttr}>${esc(blk.text || '')}</textarea>
      `;
    }

    if (t === 'list') {
      const items = Array.isArray(blk.items) && blk.items.length ? blk.items : [{ text: '', checked: false }];
      const isChecklist = blk.style === 'checklist';
      return `
        <div class="form-group">
          <label>List Style</label>
          <select class="js-blk-field" data-field="style" ${readOnlyAttr}>
            <option value="unordered" ${!blk.style || blk.style === 'unordered' ? 'selected' : ''}>Bulleted List</option>
            <option value="ordered" ${blk.style === 'ordered' ? 'selected' : ''}>Numbered List</option>
            <option value="checklist" ${isChecklist ? 'selected' : ''}>Interactive Checklist</option>
          </select>
        </div>
        <div class="blog-subitems-list">
          ${items
            .map(
              (it, itemIdx) => `
              <div class="blog-subitem-row">
                ${
                  isChecklist
                    ? `<input type="checkbox" class="js-list-check" data-item-idx="${itemIdx}" ${it.checked ? 'checked' : ''} ${readOnlyAttr} title="Default checked" />`
                    : `<span class="blog-list-marker">${blk.style === 'ordered' ? `${itemIdx + 1}.` : '•'}</span>`
                }
                <input type="text" class="js-list-text form-input-grow" data-item-idx="${itemIdx}" value="${esc(typeof it === 'string' ? it : it.text || '')}" placeholder="List item..." ${readOnlyAttr} />
                <button type="button" class="btn-admin-sm js-list-del" data-item-idx="${itemIdx}" ${readOnlyAttr} title="Remove item">×</button>
              </div>
            `
            )
            .join('')}
        </div>
        <button type="button" class="btn-admin-sm js-list-add" style="margin-top:8px;" ${readOnlyAttr}>+ Add Item</button>
      `;
    }

    if (t === 'quote') {
      return `
        <div class="form-group">
          <label>Quote Text</label>
          <textarea class="js-blk-field" data-field="text" rows="3" placeholder="Enter memorable quote or engineering takeaway..." ${readOnlyAttr}>${esc(blk.text || '')}</textarea>
        </div>
        <div class="blog-block-row-2">
          <div class="form-group"><label>Attribution (Optional)</label><input type="text" class="js-blk-field" data-field="attribution" value="${esc(blk.attribution || '')}" placeholder="e.g. Ganiyu Usman" ${readOnlyAttr} /></div>
          <div class="form-group"><label>Role / Source</label><input type="text" class="js-blk-field" data-field="role" value="${esc(blk.role || '')}" placeholder="e.g. Staff Engineer" ${readOnlyAttr} /></div>
        </div>
      `;
    }

    if (t === 'callout') {
      return `
        <div class="blog-block-row-2">
          <div class="form-group">
            <label>Callout Style</label>
            <select class="js-blk-field" data-field="variant" ${readOnlyAttr}>
              <option value="info" ${!blk.variant || blk.variant === 'info' ? 'selected' : ''}>Info / Context</option>
              <option value="tip" ${blk.variant === 'tip' ? 'selected' : ''}>Pro Tip</option>
              <option value="important" ${blk.variant === 'important' ? 'selected' : ''}>Important Key Point</option>
              <option value="warning" ${blk.variant === 'warning' ? 'selected' : ''}>Warning / Gotcha</option>
            </select>
          </div>
          <div class="form-group"><label>Callout Title</label><input type="text" class="js-blk-field" data-field="title" value="${esc(blk.title || '')}" placeholder="e.g. Production Gotcha" ${readOnlyAttr} /></div>
        </div>
        <div class="form-group">
          <label>Callout Message</label>
          <textarea class="js-blk-field" data-field="text" rows="3" placeholder="Write the callout text..." ${readOnlyAttr}>${esc(blk.text || blk.body || '')}</textarea>
        </div>
      `;
    }

    if (t === 'code') {
      const langs = ['javascript', 'typescript', 'tsx', 'jsx', 'html', 'css', 'json', 'python', 'bash', 'sql', 'yaml', 'markdown', 'text'];
      return `
        <div class="blog-block-row-3">
          <div class="form-group"><label>Title / Purpose</label><input type="text" class="js-blk-field" data-field="title" value="${esc(blk.title || '')}" placeholder="e.g. Retry middleware" ${readOnlyAttr} /></div>
          <div class="form-group"><label>Filename (Optional)</label><input type="text" class="js-blk-field" data-field="filename" value="${esc(blk.filename || '')}" placeholder="src/sync.ts" ${readOnlyAttr} /></div>
          <div class="form-group">
            <label>Language</label>
            <select class="js-blk-field" data-field="language" ${readOnlyAttr}>
              ${langs.map((l) => `<option value="${l}" ${(blk.language || 'javascript') === l ? 'selected' : ''}>${l.toUpperCase()}</option>`).join('')}
            </select>
          </div>
        </div>
        <div class="form-group">
          <label>Note Before Code (Optional)</label>
          <input type="text" class="js-blk-field" data-field="noteBefore" value="${esc(blk.noteBefore || '')}" placeholder="Context sentence shown above code..." ${readOnlyAttr} />
        </div>
        <div class="form-group">
          <label>Source Code</label>
          <textarea class="js-blk-field blog-code-textarea" data-field="code" rows="8" spellcheck="false" placeholder="// Paste or write source code here..." ${readOnlyAttr}>${esc(blk.code || '')}</textarea>
        </div>
        <div class="blog-block-row-2">
          <div class="form-group"><label>Highlight Line Numbers (e.g. 2, 5-8)</label><input type="text" class="js-blk-field" data-field="highlightedLines" value="${esc(blk.highlightedLines || '')}" placeholder="1, 4-6" ${readOnlyAttr} /></div>
          <div class="form-group field-end-check">
            <label class="checkbox-label">
              <input type="checkbox" class="js-blk-field" data-field="showLineNumbers" ${blk.showLineNumbers !== false ? 'checked' : ''} ${readOnlyAttr} />
              <span>Show Line Numbers</span>
            </label>
          </div>
        </div>
        <div class="form-group">
          <label>Code Explanation Footer (Optional)</label>
          <input type="text" class="js-blk-field" data-field="explanation" value="${esc(blk.explanation || '')}" placeholder="Explain why lines 4–6 behave this way..." ${readOnlyAttr} />
        </div>
        <div class="form-group">
          <label>Note After Code (Optional)</label>
          <input type="text" class="js-blk-field" data-field="noteAfter" value="${esc(blk.noteAfter || '')}" placeholder="Follow-up takeaway below code..." ${readOnlyAttr} />
        </div>
      `;
    }

    if (t === 'image') {
      return `
        <div class="blog-block-img-preview-wrap">
          ${blk.url ? `<img src="${esc(blk.url)}" alt="${esc(blk.alt || 'Preview')}" class="blog-block-img-thumb" />` : '<div class="blog-block-img-empty">No image selected yet</div>'}
        </div>
        <div class="form-group">
          <label>Image URL</label>
          <div class="upload-inline-row">
            <input type="text" class="js-blk-field form-input-grow" data-field="url" value="${esc(blk.url || '')}" placeholder="/uploads/blogs/... or https://..." ${readOnlyAttr} />
            <label class="btn-admin-sm blog-file-btn" ${readOnlyAttr}>
              <span>Upload</span>
              <input type="file" class="js-blk-upload-img" accept="image/*" hidden ${readOnlyAttr} />
            </label>
            <button type="button" class="btn-admin-sm js-blk-media-pick" ${readOnlyAttr}>Library</button>
          </div>
        </div>
        <div class="blog-block-row-2">
          <div class="form-group"><label>Alt Text (Accessibility) *</label><input type="text" class="js-blk-field" data-field="alt" value="${esc(blk.alt || '')}" placeholder="Describe what is shown in the visual" ${readOnlyAttr} /></div>
          <div class="form-group"><label>Caption</label><input type="text" class="js-blk-field" data-field="caption" value="${esc(blk.caption || '')}" placeholder="Figure caption..." ${readOnlyAttr} /></div>
        </div>
        <div class="blog-block-row-3">
          <div class="form-group">
            <label>Alignment</label>
            <select class="js-blk-field" data-field="alignment" ${readOnlyAttr}>
              <option value="center" ${!blk.alignment || blk.alignment === 'center' ? 'selected' : ''}>Center</option>
              <option value="full" ${blk.alignment === 'full' ? 'selected' : ''}>Full Width</option>
              <option value="left" ${blk.alignment === 'left' ? 'selected' : ''}>Left</option>
              <option value="right" ${blk.alignment === 'right' ? 'selected' : ''}>Right</option>
            </select>
          </div>
          <div class="form-group">
            <label>Display Size</label>
            <select class="js-blk-field" data-field="size" ${readOnlyAttr}>
              <option value="small" ${blk.size === 'small' ? 'selected' : ''}>Small</option>
              <option value="medium" ${blk.size === 'medium' ? 'selected' : ''}>Medium</option>
              <option value="large" ${!blk.size || blk.size === 'large' ? 'selected' : ''}>Large</option>
              <option value="full" ${blk.size === 'full' ? 'selected' : ''}>Full Bleed</option>
            </select>
          </div>
          <div class="form-group"><label>Attribution / Credit</label><input type="text" class="js-blk-field" data-field="attribution" value="${esc(blk.attribution || '')}" placeholder="Optional credit" ${readOnlyAttr} /></div>
        </div>
        <div class="blog-block-row-2">
          <div class="form-group"><label>Extended Description</label><input type="text" class="js-blk-field" data-field="description" value="${esc(blk.description || '')}" placeholder="Optional detail note" ${readOnlyAttr} /></div>
          <div class="form-group"><label>Click-through Link URL (Optional)</label><input type="text" class="js-blk-field" data-field="linkUrl" value="${esc(blk.linkUrl || '')}" placeholder="https://..." ${readOnlyAttr} /></div>
        </div>
      `;
    }

    if (t === 'video') {
      const isDirectVideo = /\.(mp4|webm|ogg|ogv|mov|m4v)(\?.*)?$/i.test(String(blk.url || ''));
      return `
        <div class="blog-block-video-preview-wrap">
          ${
            isDirectVideo
              ? `<video controls preload="metadata" class="blog-block-video-thumb"${blk.poster ? ` poster="${esc(blk.poster)}"` : ''}><source src="${esc(blk.url)}" /></video>`
              : blk.url
              ? `<div class="blog-block-img-empty">External video embed configured: <strong>${esc(blk.url)}</strong></div>`
              : '<div class="blog-block-img-empty">No video uploaded or URL entered yet</div>'
          }
        </div>
        <div class="blog-block-row-2">
          <div class="form-group">
            <label>Video File Upload or Embed URL (MP4/WebM/MOV or YouTube/Vimeo)</label>
            <div class="upload-inline-row">
              <input type="text" class="js-blk-field form-input-grow" data-field="url" value="${esc(blk.url || '')}" placeholder="/uploads/media/... or https://youtube.com/watch?v=..." ${readOnlyAttr} />
              <label class="btn-admin-sm blog-file-btn" ${readOnlyAttr}>
                <span>Upload Video</span>
                <input type="file" class="js-blk-upload-video" accept="video/mp4,video/webm,video/quicktime,video/ogg,.mp4,.webm,.mov,.m4v,.ogv" hidden ${readOnlyAttr} />
              </label>
              <button type="button" class="btn-admin-sm js-blk-video-pick" ${readOnlyAttr}>Library</button>
            </div>
          </div>
          <div class="form-group"><label>Video Title</label><input type="text" class="js-blk-field" data-field="title" value="${esc(blk.title || '')}" placeholder="Walkthrough Demo" ${readOnlyAttr} /></div>
        </div>
        <div class="blog-block-row-2">
          <div class="form-group"><label>Caption</label><input type="text" class="js-blk-field" data-field="caption" value="${esc(blk.caption || '')}" placeholder="What the demo demonstrates..." ${readOnlyAttr} /></div>
          <div class="form-group">
            <label>Poster Image (Optional for uploaded MP4/WebM)</label>
            <div class="upload-inline-row">
              <input type="text" class="js-blk-field form-input-grow" data-field="poster" value="${esc(blk.poster || '')}" placeholder="/uploads/media/..." ${readOnlyAttr} />
              <label class="btn-admin-sm blog-file-btn" ${readOnlyAttr}>
                <span>Upload</span>
                <input type="file" class="js-blk-upload-poster" accept="image/*" hidden ${readOnlyAttr} />
              </label>
              <button type="button" class="btn-admin-sm js-blk-poster-pick" ${readOnlyAttr}>Library</button>
            </div>
          </div>
        </div>
      `;
    }

    if (t === 'attachment') {
      return `
        <div class="blog-block-row-2">
          <div class="form-group"><label>Display Label *</label><input type="text" class="js-blk-field" data-field="label" value="${esc(blk.label || '')}" placeholder="e.g. Architecture Decision Record (PDF)" ${readOnlyAttr} /></div>
          <div class="form-group">
            <label>File URL or Upload</label>
            <div class="upload-inline-row">
              <input type="text" class="js-blk-field form-input-grow" data-field="url" value="${esc(blk.url || '')}" placeholder="/uploads/... or https://..." ${readOnlyAttr} />
              <label class="btn-admin-sm blog-file-btn" ${readOnlyAttr}>
                <span>Upload</span>
                <input type="file" class="js-blk-upload-file" hidden ${readOnlyAttr} />
              </label>
            </div>
          </div>
        </div>
        <div class="blog-block-row-3">
          <div class="form-group"><label>File Type</label><input type="text" class="js-blk-field" data-field="fileType" value="${esc(blk.fileType || '')}" placeholder="PDF / JSON / ZIP" ${readOnlyAttr} /></div>
          <div class="form-group"><label>File Size</label><input type="text" class="js-blk-field" data-field="fileSize" value="${esc(blk.fileSize || blk.sizeLabel || '')}" placeholder="1.4 MB" ${readOnlyAttr} /></div>
          <div class="form-group"><label>Short Description</label><input type="text" class="js-blk-field" data-field="description" value="${esc(blk.description || '')}" placeholder="What is inside" ${readOnlyAttr} /></div>
        </div>
      `;
    }

    if (t === 'table') {
      const headers = Array.isArray(blk.headers) && blk.headers.length ? blk.headers : ['Column 1', 'Column 2'];
      const rows = Array.isArray(blk.rows) && blk.rows.length ? blk.rows : [headers.map(() => '')];
      const tblAlign = Array.isArray(blk.alignment) ? (blk.alignment[0] || 'left') : (blk.alignment || 'left');
      return `
        <div class="blog-block-row-2">
          <div class="form-group"><label>Table Caption (Optional)</label><input type="text" class="js-blk-field" data-field="caption" value="${esc(blk.caption || '')}" placeholder="Performance comparison..." ${readOnlyAttr} /></div>
          <div class="form-group">
            <label>Text Alignment</label>
            <select class="js-blk-field" data-field="alignment" ${readOnlyAttr}>
              <option value="left" ${tblAlign === 'left' ? 'selected' : ''}>Left</option>
              <option value="center" ${tblAlign === 'center' ? 'selected' : ''}>Center</option>
              <option value="right" ${tblAlign === 'right' ? 'selected' : ''}>Right</option>
            </select>
          </div>
        </div>
        <div class="blog-table-editor-actions">
          <button type="button" class="btn-admin-sm js-tbl-add-col" ${readOnlyAttr}>+ Column</button>
          <button type="button" class="btn-admin-sm js-tbl-del-col" ${readOnlyAttr} ${headers.length <= 1 ? 'disabled' : ''}>− Column</button>
          <button type="button" class="btn-admin-sm js-tbl-add-row" ${readOnlyAttr}>+ Row</button>
        </div>
        <div class="blog-table-grid-wrap">
          <table class="blog-table-editor">
            <thead>
              <tr>
                ${headers.map((h, cIdx) => `<th><input type="text" class="js-tbl-hdr" data-col="${cIdx}" value="${esc(h)}" placeholder="Header ${cIdx + 1}" ${readOnlyAttr} /></th>`).join('')}
                <th style="width:40px;"></th>
              </tr>
            </thead>
            <tbody>
              ${rows
                .map(
                  (r, rIdx) => `
                  <tr>
                    ${headers
                      .map((_, cIdx) => `<td><input type="text" class="js-tbl-cell" data-row="${rIdx}" data-col="${cIdx}" value="${esc((r && r[cIdx]) || '')}" placeholder="..." ${readOnlyAttr} /></td>`)
                      .join('')}
                    <td><button type="button" class="btn-admin-sm js-tbl-del-row" data-row="${rIdx}" ${readOnlyAttr} ${rows.length <= 1 ? 'disabled' : ''}>×</button></td>
                  </tr>
                `
                )
                .join('')}
            </tbody>
          </table>
        </div>
      `;
    }

    if (t === 'steps') {
      const items = Array.isArray(blk.items) && blk.items.length ? blk.items : [{ title: '', description: '', note: '' }];
      return `
        <div class="form-group"><label>Steps Section Heading</label><input type="text" class="js-blk-field" data-field="title" value="${esc(blk.title || '')}" placeholder="Step-by-Step Guide" ${readOnlyAttr} /></div>
        <div class="blog-subitems-stack">
          ${items
            .map(
              (st, sIdx) => `
              <div class="blog-subcard">
                <div class="blog-subcard-head">
                  <strong>Step ${sIdx + 1}</strong>
                  <button type="button" class="btn-admin-sm js-step-del" data-item-idx="${sIdx}" ${readOnlyAttr}>Remove</button>
                </div>
                <input type="text" class="js-step-field" data-item-idx="${sIdx}" data-subfield="title" value="${esc(st.title || '')}" placeholder="Step title..." ${readOnlyAttr} />
                <textarea class="js-step-field" data-item-idx="${sIdx}" data-subfield="description" rows="2" placeholder="Describe what happens in this step..." ${readOnlyAttr}>${esc(st.description || '')}</textarea>
                <input type="text" class="js-step-field" data-item-idx="${sIdx}" data-subfield="note" value="${esc(st.note || '')}" placeholder="Optional hint or verification tip..." ${readOnlyAttr} />
              </div>
            `
            )
            .join('')}
        </div>
        <button type="button" class="btn-admin-sm js-step-add" style="margin-top:8px;" ${readOnlyAttr}>+ Add Step</button>
      `;
    }

    if (t === 'faq') {
      const items = Array.isArray(blk.items) && blk.items.length ? blk.items : [{ question: '', answer: '' }];
      return `
        <div class="form-group"><label>FAQ Section Title</label><input type="text" class="js-blk-field" data-field="title" value="${esc(blk.title || '')}" placeholder="Frequently Asked Questions" ${readOnlyAttr} /></div>
        <div class="blog-subitems-stack">
          ${items
            .map(
              (f, fIdx) => `
              <div class="blog-subcard">
                <div class="blog-subcard-head">
                  <strong>Q&amp;A ${fIdx + 1}</strong>
                  <button type="button" class="btn-admin-sm js-faq-del" data-item-idx="${fIdx}" ${readOnlyAttr}>Remove</button>
                </div>
                <input type="text" class="js-faq-field" data-item-idx="${fIdx}" data-subfield="question" value="${esc(f.question || '')}" placeholder="Question..." ${readOnlyAttr} />
                <textarea class="js-faq-field" data-item-idx="${fIdx}" data-subfield="answer" rows="2" placeholder="Clear answer..." ${readOnlyAttr}>${esc(f.answer || '')}</textarea>
              </div>
            `
            )
            .join('')}
        </div>
        <button type="button" class="btn-admin-sm js-faq-add" style="margin-top:8px;" ${readOnlyAttr}>+ Add Q&amp;A</button>
      `;
    }

    if (t === 'link_card') {
      return `
        <div class="blog-block-row-2">
          <div class="form-group"><label>Card Title *</label><input type="text" class="js-blk-field" data-field="title" value="${esc(blk.title || '')}" placeholder="WebSockets RFC 6455" ${readOnlyAttr} /></div>
          <div class="form-group"><label>Target URL *</label><input type="text" class="js-blk-field" data-field="url" value="${esc(blk.url || '')}" placeholder="https://..." ${readOnlyAttr} /></div>
        </div>
        <div class="blog-block-row-2">
          <div class="form-group"><label>Source / Domain Label</label><input type="text" class="js-blk-field" data-field="source" value="${esc(blk.source || '')}" placeholder="IETF / GitHub" ${readOnlyAttr} /></div>
          <div class="form-group"><label>Action Button Text</label><input type="text" class="js-blk-field" data-field="label" value="${esc(blk.label || 'Open Resource')}" ${readOnlyAttr} /></div>
        </div>
        <div class="form-group"><label>Short Summary</label><input type="text" class="js-blk-field" data-field="description" value="${esc(blk.description || '')}" placeholder="Why this link is worth visiting..." ${readOnlyAttr} /></div>
      `;
    }

    if (t === 'project_spotlight') {
      return `
        <div class="blog-block-row-2">
          <div class="form-group">
            <label>Select Portfolio Project *</label>
            <select class="js-blk-field" data-field="projectId" ${readOnlyAttr}>
              <option value="">— Choose a project —</option>
              ${allProjects
                .map((p) => `<option value="${esc(p._id)}" ${String(blk.projectId) === String(p._id) || String(blk.projectId) === String(p.slug) ? 'selected' : ''}>${esc(p.title)} (${esc(p.status || 'published')})</option>`)
                .join('')}
            </select>
          </div>
          <div class="form-group"><label>Custom Spotlight Heading (Optional)</label><input type="text" class="js-blk-field" data-field="title" value="${esc(blk.title || '')}" placeholder="Defaults to project title" ${readOnlyAttr} /></div>
        </div>
        <div class="blog-block-row-2">
          <div class="form-group"><label>Custom Commentary (Optional)</label><input type="text" class="js-blk-field" data-field="summary" value="${esc(blk.summary || '')}" placeholder="How this project applies these patterns..." ${readOnlyAttr} /></div>
          <div class="form-group"><label>CTA Label</label><input type="text" class="js-blk-field" data-field="ctaLabel" value="${esc(blk.ctaLabel || 'Explore Case Study')}" ${readOnlyAttr} /></div>
        </div>
      `;
    }

    if (t === 'related_projects') {
      const selected = new Set((blk.projectIds || []).map(String));
      return `
        <div class="form-group"><label>Section Heading</label><input type="text" class="js-blk-field" data-field="title" value="${esc(blk.title || 'Related Projects')}" ${readOnlyAttr} /></div>
        <div class="blog-relation-picker-list">
          ${allProjects.length
            ? allProjects
                .map(
                  (p) => `
                  <label class="blog-relation-check">
                    <input type="checkbox" class="js-blk-rel-proj" value="${esc(p._id)}" ${selected.has(String(p._id)) || selected.has(String(p.slug)) ? 'checked' : ''} ${readOnlyAttr} />
                    <span>${esc(p.title)}</span>
                    <small>${esc(p.category || 'project')}</small>
                  </label>
                `
                )
                .join('')
            : '<div class="activity-empty">No projects loaded yet.</div>'}
        </div>
      `;
    }

    if (t === 'related_articles') {
      const selected = new Set((blk.articleIds || []).map(String));
      const others = allBlogs.filter((b) => String(b._id) !== String(studioState.id));
      return `
        <div class="form-group"><label>Section Heading</label><input type="text" class="js-blk-field" data-field="title" value="${esc(blk.title || 'Continue Reading')}" ${readOnlyAttr} /></div>
        <div class="blog-relation-picker-list">
          ${others.length
            ? others
                .map(
                  (b) => `
                  <label class="blog-relation-check">
                    <input type="checkbox" class="js-blk-rel-art" value="${esc(b._id)}" ${selected.has(String(b._id)) || selected.has(String(b.slug)) ? 'checked' : ''} ${readOnlyAttr} />
                    <span>${esc(b.title)}</span>
                    <small>${esc(b.status)}</small>
                  </label>
                `
                )
                .join('')
            : '<div class="activity-empty">No other articles available to link yet.</div>'}
        </div>
      `;
    }

    if (t === 'divider') {
      return `
        <div class="form-group"><label>Optional Section Divider Label</label><input type="text" class="js-blk-field" data-field="label" value="${esc(blk.label || '')}" placeholder="Leave blank for a clean divider line" ${readOnlyAttr} /></div>
      `;
    }

    return '';
  }

  function renderBlocksList() {
    const container = document.getElementById('blogBlocksContainer');
    if (!container) return;

    if (!studioState.blocks.length) {
      container.innerHTML = '<div class="blog-blocks-empty">Start by clicking a block type below or choosing a Starter Template above.</div>';
      syncCountsAndSlug();
      return;
    }

    const total = studioState.blocks.length;
    const isViewer = currentRole === 'viewer';

    container.innerHTML = studioState.blocks
      .map((blk, idx) => {
        const meta = BLOCK_META[blk.type] || BLOCK_META.paragraph;
        const guideHidden = isGuideHidden(blk.type);
        const collapsed = Boolean(blk._collapsed);
        return `
          <div class="blog-block-card${collapsed ? ' is-collapsed' : ''}" data-block-idx="${idx}" data-block-type="${esc(blk.type)}">
            <div class="blog-block-head">
              <div class="blog-block-title-wrap">
                <span class="blog-block-num">${idx + 1}</span>
                <span class="material-symbols-outlined blog-block-icon">${meta.icon}</span>
                <span class="blog-block-label">${esc(meta.label)}</span>
              </div>
              <div class="blog-block-controls">
                <button type="button" class="btn-admin-sm js-blk-guide-toggle${guideHidden ? '' : ' is-active'}" title="Toggle writing guide">?</button>
                <button type="button" class="btn-admin-sm js-blk-collapse" title="${collapsed ? 'Expand block' : 'Collapse block'}">
                  <span class="material-symbols-outlined">${collapsed ? 'unfold_more' : 'unfold_less'}</span>
                </button>
                ${
                  !isViewer
                    ? `<button type="button" class="btn-admin-sm js-blk-up" ${idx === 0 ? 'disabled' : ''} title="Move up"><span class="material-symbols-outlined">arrow_upward</span></button>
                       <button type="button" class="btn-admin-sm js-blk-down" ${idx === total - 1 ? 'disabled' : ''} title="Move down"><span class="material-symbols-outlined">arrow_downward</span></button>
                       <button type="button" class="btn-admin-sm js-blk-dup" title="Duplicate block"><span class="material-symbols-outlined">content_copy</span></button>
                       <button type="button" class="btn-admin-sm is-danger js-blk-del" title="Delete block"><span class="material-symbols-outlined">delete</span></button>`
                    : ''
                }
              </div>
            </div>

            <div class="blog-block-guide${guideHidden ? ' is-hidden' : ''}">
              <div class="blog-block-guide-grid">
                <div><strong>Purpose:</strong> ${esc(meta.purpose)}</div>
                <div><strong>What goes here:</strong> ${esc(meta.putHere)}</div>
                <div><strong>Public render:</strong> ${esc(meta.looksLike)}</div>
              </div>
              <button type="button" class="btn-admin-sm js-blk-guide-dismiss">Got it</button>
            </div>

            <div class="blog-block-body${collapsed ? ' is-hidden' : ''}">
              ${renderBlockBodyFields(blk, idx)}
            </div>
          </div>
        `;
      })
      .join('');

    wireBlockCardEvents(container);
    syncCountsAndSlug();
  }

  function applyInlineFormat(textarea, fmtType, linkData) {
    if (!textarea) return;
    const start = textarea.selectionStart || 0;
    const end = textarea.selectionEnd || 0;
    const val = textarea.value;
    const selected = val.slice(start, end);
    let replacement = '';
    if (fmtType === 'bold') {
      replacement = `**${selected || 'bold text'}**`;
    } else if (fmtType === 'italic') {
      replacement = `*${selected || 'emphasized text'}*`;
    } else if (fmtType === 'code') {
      replacement = `\`${selected || 'code'}\``;
    } else if (fmtType === 'link' && linkData) {
      const label = linkData.label || selected || linkData.url;
      replacement = `[${label}](${linkData.url})`;
    }
    textarea.value = val.slice(0, start) + replacement + val.slice(end);
    textarea.focus();
    const cursorPos = start + replacement.length;
    textarea.setSelectionRange(cursorPos, cursorPos);
    textarea.dispatchEvent(new Event('input', { bubbles: true }));
  }

  function wireBlockCardEvents(container) {
    container.querySelectorAll('.blog-block-card').forEach((card) => {
      const idx = Number(card.getAttribute('data-block-idx'));
      const blk = studioState.blocks[idx];
      if (!blk) return;

      card.querySelector('.js-blk-guide-toggle')?.addEventListener('click', () => {
        const guide = card.querySelector('.blog-block-guide');
        const btn = card.querySelector('.js-blk-guide-toggle');
        const nextHidden = !guide.classList.contains('is-hidden');
        guide.classList.toggle('is-hidden', nextHidden);
        btn?.classList.toggle('is-active', !nextHidden);
        setGuideHidden(blk.type, nextHidden);
      });

      card.querySelector('.js-blk-guide-dismiss')?.addEventListener('click', () => {
        card.querySelector('.blog-block-guide')?.classList.add('is-hidden');
        card.querySelector('.js-blk-guide-toggle')?.classList.remove('is-active');
        setGuideHidden(blk.type, true);
      });

      card.querySelector('.js-blk-collapse')?.addEventListener('click', () => {
        blk._collapsed = !blk._collapsed;
        renderBlocksList();
      });

      card.querySelector('.js-blk-up')?.addEventListener('click', () => {
        if (idx <= 0) return;
        const arr = studioState.blocks;
        [arr[idx - 1], arr[idx]] = [arr[idx], arr[idx - 1]];
        markStudioDirty();
        renderBlocksList();
      });

      card.querySelector('.js-blk-down')?.addEventListener('click', () => {
        const arr = studioState.blocks;
        if (idx >= arr.length - 1) return;
        [arr[idx + 1], arr[idx]] = [arr[idx], arr[idx + 1]];
        markStudioDirty();
        renderBlocksList();
      });

      card.querySelector('.js-blk-dup')?.addEventListener('click', () => {
        const copy = JSON.parse(JSON.stringify(blk));
        copy.id = makeUid('blk');
        studioState.blocks.splice(idx + 1, 0, copy);
        markStudioDirty();
        renderBlocksList();
      });

      card.querySelector('.js-blk-del')?.addEventListener('click', () => {
        studioState.blocks.splice(idx, 1);
        markStudioDirty();
        renderBlocksList();
      });

      card.querySelectorAll('.js-blk-field').forEach((input) => {
        const evt = input.tagName === 'SELECT' || input.type === 'checkbox' ? 'change' : 'input';
        input.addEventListener(evt, () => {
          const field = input.getAttribute('data-field');
          if (!field) return;
          if (input.type === 'checkbox') {
            blk[field] = Boolean(input.checked);
          } else if (field === 'level') {
            blk[field] = Number(input.value) || 2;
          } else {
            blk[field] = input.value;
          }
          markStudioDirty();
          if (field === 'style' || field === 'url') {
            if (blk.type === 'list') renderBlocksList();
            if (blk.type === 'image') {
              const thumbWrap = card.querySelector('.blog-block-img-preview-wrap');
              if (thumbWrap) {
                thumbWrap.innerHTML = blk.url
                  ? `<img src="${esc(blk.url)}" alt="${esc(blk.alt || 'Preview')}" class="blog-block-img-thumb" />`
                  : '<div class="blog-block-img-empty">No image selected yet</div>';
              }
            }
          }
        });
      });

      // Paragraph inline formatting & visual link popover
      const paraTextarea = card.querySelector('.blog-para-textarea');
      const linkPopover = card.querySelector('.blog-link-popover');
      card.querySelectorAll('.js-fmt-btn').forEach((btn) => {
        btn.addEventListener('click', () => {
          const fmt = btn.getAttribute('data-fmt');
          if (fmt === 'link') {
            if (linkPopover) {
              linkPopover.classList.remove('is-hidden');
              const sel = paraTextarea ? paraTextarea.value.slice(paraTextarea.selectionStart, paraTextarea.selectionEnd) : '';
              const lblInput = linkPopover.querySelector('.js-link-label');
              const urlInput = linkPopover.querySelector('.js-link-url');
              if (lblInput) lblInput.value = sel;
              if (urlInput) {
                urlInput.value = '';
                urlInput.focus();
              }
            }
            return;
          }
          applyInlineFormat(paraTextarea, fmt);
        });
      });

      linkPopover?.querySelector('.js-link-cancel')?.addEventListener('click', () => {
        linkPopover.classList.add('is-hidden');
      });

      linkPopover?.querySelector('.js-link-insert')?.addEventListener('click', () => {
        const lbl = linkPopover.querySelector('.js-link-label')?.value.trim() || '';
        const url = linkPopover.querySelector('.js-link-url')?.value.trim() || '';
        if (!url) {
          window.Admin.showToast('Please enter a valid link URL', 'error');
          return;
        }
        applyInlineFormat(paraTextarea, 'link', { label: lbl, url });
        linkPopover.classList.add('is-hidden');
      });

      // List block items
      card.querySelector('.js-list-add')?.addEventListener('click', () => {
        blk.items = Array.isArray(blk.items) ? blk.items : [];
        blk.items.push({ text: '', checked: false });
        markStudioDirty();
        renderBlocksList();
      });
      card.querySelectorAll('.js-list-text').forEach((inp) => {
        inp.addEventListener('input', () => {
          const i = Number(inp.getAttribute('data-item-idx'));
          if (typeof blk.items[i] === 'string') blk.items[i] = { text: inp.value, checked: false };
          else blk.items[i].text = inp.value;
          markStudioDirty();
        });
      });
      card.querySelectorAll('.js-list-check').forEach((chk) => {
        chk.addEventListener('change', () => {
          const i = Number(chk.getAttribute('data-item-idx'));
          if (typeof blk.items[i] === 'string') blk.items[i] = { text: blk.items[i], checked: chk.checked };
          else blk.items[i].checked = chk.checked;
          markStudioDirty();
        });
      });
      card.querySelectorAll('.js-list-del').forEach((btn) => {
        btn.addEventListener('click', () => {
          const i = Number(btn.getAttribute('data-item-idx'));
          blk.items.splice(i, 1);
          if (!blk.items.length) blk.items.push({ text: '', checked: false });
          markStudioDirty();
          renderBlocksList();
        });
      });

      // Image block upload & Media Library picker
      card.querySelector('.js-blk-upload-img')?.addEventListener('change', async (e) => {
        const file = e.target.files?.[0];
        if (!file) return;
        try {
          const res = await window.api.uploadFile(file, 'blogs');
          if (res?.url) {
            blk.url = res.url;
            if (!blk.alt) blk.alt = file.name.replace(/\.[^.]+$/, '').replace(/[-_]+/g, ' ');
            markStudioDirty();
            renderBlocksList();
            window.Admin.showToast('Image uploaded!', 'success');
          }
        } catch (err) {
          window.Admin.showToast(err.message || 'Image upload failed', 'error');
        }
        e.target.value = '';
      });
      card.querySelector('.js-blk-media-pick')?.addEventListener('click', () => {
        openMediaPicker({
          mode: 'image',
          onSelect: (selectedUrl) => {
            blk.url = selectedUrl;
            markStudioDirty();
            renderBlocksList();
          }
        });
      });

      // Video block direct upload, Video Library picker & Poster upload/picker
      card.querySelector('.js-blk-upload-video')?.addEventListener('change', async (e) => {
        const file = e.target.files?.[0];
        if (!file) return;
        if (file.size > 50 * 1024 * 1024) {
          window.Admin.showToast('Video exceeds 50 MB limit.', 'error');
          e.target.value = '';
          return;
        }
        try {
          window.Admin.showToast('Uploading video...', 'info');
          const res = await window.api.uploadFile(file, 'blogs');
          if (res?.url) {
            blk.url = res.url;
            if (!blk.title) blk.title = file.name.replace(/\.[^.]+$/, '').replace(/[-_]+/g, ' ');
            markStudioDirty();
            renderBlocksList();
            window.Admin.showToast('Video uploaded!', 'success');
          }
        } catch (err) {
          window.Admin.showToast(err.message || 'Video upload failed', 'error');
        }
        e.target.value = '';
      });
      card.querySelector('.js-blk-video-pick')?.addEventListener('click', () => {
        openMediaPicker({
          mode: 'video',
          onSelect: (selectedUrl) => {
            blk.url = selectedUrl;
            markStudioDirty();
            renderBlocksList();
          }
        });
      });
      card.querySelector('.js-blk-upload-poster')?.addEventListener('change', async (e) => {
        const file = e.target.files?.[0];
        if (!file) return;
        try {
          const res = await window.api.uploadFile(file, 'blogs');
          if (res?.url) {
            blk.poster = res.url;
            markStudioDirty();
            renderBlocksList();
            window.Admin.showToast('Poster image uploaded!', 'success');
          }
        } catch (err) {
          window.Admin.showToast(err.message || 'Poster upload failed', 'error');
        }
        e.target.value = '';
      });
      card.querySelector('.js-blk-poster-pick')?.addEventListener('click', () => {
        openMediaPicker({
          mode: 'image',
          onSelect: (selectedUrl) => {
            blk.poster = selectedUrl;
            markStudioDirty();
            renderBlocksList();
          }
        });
      });

      // Attachment upload
      card.querySelector('.js-blk-upload-file')?.addEventListener('change', async (e) => {
        const file = e.target.files?.[0];
        if (!file) return;
        try {
          const res = await window.api.uploadFile(file, 'blogs');
          if (res?.url) {
            blk.url = res.url;
            if (!blk.label) blk.label = file.name;
            if (!blk.fileType) blk.fileType = (file.name.split('.').pop() || 'FILE').toUpperCase();
            if (!blk.fileSize && file.size) blk.fileSize = `${Math.max(1, Math.round(file.size / 1024))} KB`;
            markStudioDirty();
            renderBlocksList();
            window.Admin.showToast('Attachment uploaded!', 'success');
          }
        } catch (err) {
          window.Admin.showToast(err.message || 'File upload failed', 'error');
        }
        e.target.value = '';
      });

      // Table grid handlers
      card.querySelector('.js-tbl-add-col')?.addEventListener('click', () => {
        blk.headers = Array.isArray(blk.headers) ? blk.headers : ['Col 1'];
        blk.headers.push(`Col ${blk.headers.length + 1}`);
        blk.rows = (blk.rows || []).map((r) => [...r, '']);
        markStudioDirty();
        renderBlocksList();
      });
      card.querySelector('.js-tbl-del-col')?.addEventListener('click', () => {
        if ((blk.headers || []).length <= 1) return;
        blk.headers.pop();
        blk.rows = (blk.rows || []).map((r) => r.slice(0, blk.headers.length));
        markStudioDirty();
        renderBlocksList();
      });
      card.querySelector('.js-tbl-add-row')?.addEventListener('click', () => {
        const cols = (blk.headers || ['Col 1']).length;
        blk.rows = Array.isArray(blk.rows) ? blk.rows : [];
        blk.rows.push(new Array(cols).fill(''));
        markStudioDirty();
        renderBlocksList();
      });
      card.querySelectorAll('.js-tbl-del-row').forEach((btn) => {
        btn.addEventListener('click', () => {
          if ((blk.rows || []).length <= 1) return;
          const rIdx = Number(btn.getAttribute('data-row'));
          blk.rows.splice(rIdx, 1);
          markStudioDirty();
          renderBlocksList();
        });
      });
      card.querySelectorAll('.js-tbl-hdr').forEach((inp) => {
        inp.addEventListener('input', () => {
          const c = Number(inp.getAttribute('data-col'));
          blk.headers[c] = inp.value;
          markStudioDirty();
        });
      });
      card.querySelectorAll('.js-tbl-cell').forEach((inp) => {
        inp.addEventListener('input', () => {
          const r = Number(inp.getAttribute('data-row'));
          const c = Number(inp.getAttribute('data-col'));
          if (!blk.rows[r]) blk.rows[r] = [];
          blk.rows[r][c] = inp.value;
          markStudioDirty();
        });
      });

      // Steps handlers
      card.querySelector('.js-step-add')?.addEventListener('click', () => {
        blk.items = Array.isArray(blk.items) ? blk.items : [];
        blk.items.push({ title: `Step ${blk.items.length + 1}`, description: '', note: '' });
        markStudioDirty();
        renderBlocksList();
      });
      card.querySelectorAll('.js-step-del').forEach((btn) => {
        btn.addEventListener('click', () => {
          const i = Number(btn.getAttribute('data-item-idx'));
          blk.items.splice(i, 1);
          if (!blk.items.length) blk.items.push({ title: 'Step 1', description: '', note: '' });
          markStudioDirty();
          renderBlocksList();
        });
      });
      card.querySelectorAll('.js-step-field').forEach((inp) => {
        inp.addEventListener('input', () => {
          const i = Number(inp.getAttribute('data-item-idx'));
          const sf = inp.getAttribute('data-subfield');
          blk.items[i][sf] = inp.value;
          markStudioDirty();
        });
      });

      // FAQ handlers
      card.querySelector('.js-faq-add')?.addEventListener('click', () => {
        blk.items = Array.isArray(blk.items) ? blk.items : [];
        blk.items.push({ question: '', answer: '' });
        markStudioDirty();
        renderBlocksList();
      });
      card.querySelectorAll('.js-faq-del').forEach((btn) => {
        btn.addEventListener('click', () => {
          const i = Number(btn.getAttribute('data-item-idx'));
          blk.items.splice(i, 1);
          if (!blk.items.length) blk.items.push({ question: '', answer: '' });
          markStudioDirty();
          renderBlocksList();
        });
      });
      card.querySelectorAll('.js-faq-field').forEach((inp) => {
        inp.addEventListener('input', () => {
          const i = Number(inp.getAttribute('data-item-idx'));
          const sf = inp.getAttribute('data-subfield');
          blk.items[i][sf] = inp.value;
          markStudioDirty();
        });
      });

      // Block-level related pickers
      card.querySelectorAll('.js-blk-rel-proj').forEach((chk) => {
        chk.addEventListener('change', () => {
          blk.projectIds = Array.from(card.querySelectorAll('.js-blk-rel-proj:checked')).map((c) => c.value);
          markStudioDirty();
        });
      });
      card.querySelectorAll('.js-blk-rel-art').forEach((chk) => {
        chk.addEventListener('change', () => {
          blk.articleIds = Array.from(card.querySelectorAll('.js-blk-rel-art:checked')).map((c) => c.value);
          markStudioDirty();
        });
      });
    });
  }

  function renderArticleLevelRelationPickers(selectedProjectIds = [], selectedArticleIds = []) {
    const pSet = new Set((selectedProjectIds || []).map(String));
    const aSet = new Set((selectedArticleIds || []).map(String));
    const readOnlyAttr = currentRole === 'viewer' ? 'disabled' : '';

    const pBox = document.getElementById('linkedProjectsCheckboxes');
    if (pBox) {
      pBox.innerHTML = allProjects.length
        ? allProjects
            .map(
              (p) => `
              <label class="blog-relation-check">
                <input type="checkbox" class="js-article-rel-proj" value="${esc(p._id)}" ${pSet.has(String(p._id)) || pSet.has(String(p.slug)) ? 'checked' : ''} ${readOnlyAttr} />
                <span>${esc(p.title)}</span>
                <small>${esc(p.category || 'project')}</small>
              </label>
            `
            )
            .join('')
        : '<div class="activity-empty">No projects found.</div>';

      pBox.querySelectorAll('.js-article-rel-proj').forEach((c) => c.addEventListener('change', markStudioDirty));
    }

    const aBox = document.getElementById('linkedArticlesCheckboxes');
    if (aBox) {
      const others = allBlogs.filter((b) => String(b._id) !== String(studioState.id));
      aBox.innerHTML = others.length
        ? others
            .map(
              (b) => `
              <label class="blog-relation-check">
                <input type="checkbox" class="js-article-rel-art" value="${esc(b._id)}" ${aSet.has(String(b._id)) || aSet.has(String(b.slug)) ? 'checked' : ''} ${readOnlyAttr} />
                <span>${esc(b.title)}</span>
                <small>${esc(b.status)}</small>
              </label>
            `
            )
            .join('')
        : '<div class="activity-empty">No other articles available yet.</div>';

      aBox.querySelectorAll('.js-article-rel-art').forEach((c) => c.addEventListener('change', markStudioDirty));
    }
  }

  function collectFormPayload(overrideStatus) {
    const status = overrideStatus || document.getElementById('blogStatus')?.value || 'draft';
    const manualRead = document.getElementById('blogReadTimeManual')?.checked;
    const rawBlocks = (studioState.blocks || []).map((b) => {
      const clean = JSON.parse(JSON.stringify(b));
      delete clean._collapsed;
      return clean;
    });
    const pubLocal = document.getElementById('blogPublishedAt')?.value || '';
    const publishedAt = pubLocal ? new Date(pubLocal).toISOString() : null;

    const relatedProjects = Array.from(document.querySelectorAll('.js-article-rel-proj:checked')).map((c) => c.value);
    const relatedArticles = Array.from(document.querySelectorAll('.js-article-rel-art:checked')).map((c) => c.value);

    return {
      title: document.getElementById('blogTitle')?.value.trim() || '',
      slug: document.getElementById('blogSlug')?.value.trim() || undefined,
      subtitle: document.getElementById('blogSubtitle')?.value.trim() || '',
      category: document.getElementById('blogCategory')?.value.trim() || 'engineering',
      status,
      publishedAt,
      featured: Boolean(document.getElementById('blogFeatured')?.checked),
      excerpt: document.getElementById('blogExcerpt')?.value.trim() || '',
      tags: (document.getElementById('blogTags')?.value || '')
        .split(',')
        .map((t) => t.trim())
        .filter(Boolean),
      coverImage: document.getElementById('blogCoverImage')?.value.trim() || '',
      coverImageAlt: document.getElementById('blogCoverAlt')?.value.trim() || '',
      seoTitle: document.getElementById('blogSeoTitle')?.value.trim() || '',
      seoDescription: document.getElementById('blogSeoDescription')?.value.trim() || '',
      socialImage: document.getElementById('blogSocialImage')?.value.trim() || '',
      readTimeManual: Boolean(manualRead),
      readTime: manualRead ? Math.max(1, Number(document.getElementById('blogReadTime')?.value || 2)) : estimateReadTime(rawBlocks),
      author: {
        name: document.getElementById('blogAuthorName')?.value.trim() || 'Ganiyu Usman (GEEOOH)',
        avatar: document.getElementById('blogAuthorAvatar')?.value.trim() || '/assets/images/ganiyu usman.png',
        bio: document.getElementById('blogAuthorBio')?.value.trim() || ''
      },
      relatedProjects,
      relatedArticles,
      blocks: rawBlocks
    };
  }

  function renderLivePreview() {
    const frame = document.getElementById('blogLivePreviewFrame');
    if (!frame || !window.GeeoohBlogRenderer) return;
    const payload = collectFormPayload();
    frame.classList.toggle('is-mobile', studioState.previewWidth === 'mobile');

    const slug = slugifyClient(payload.slug || payload.title) || 'preview';
    const cover = payload.coverImage || `/og-image/blog/${encodeURIComponent(slug)}.svg`;

    const relProjects = allProjects.map((p) => ({
      ...p,
      heroImage: (Array.isArray(p.images) ? p.images.find((i) => i && i.isHero)?.url || p.images[0]?.url : '') || p.heroImage
    }));
    const relArticles = allBlogs.filter((b) => String(b._id) !== String(studioState.id));

    const rendered = window.GeeoohBlogRenderer.renderArticleBody(
      { blocks: payload.blocks },
      {
        relatedProjectsData: relProjects,
        relatedArticlesData: relArticles,
        isPreview: true
      }
    );

    frame.innerHTML = `
      <div class="blog-preview-article">
        <div class="blog-preview-head">
          <span class="post-category">${esc(payload.category || 'engineering')}</span>
          <h1 class="post-title">${esc(payload.title || 'Untitled Article')}</h1>
          ${payload.subtitle ? `<p class="post-subtitle">${esc(payload.subtitle)}</p>` : ''}
          <div class="post-author-info" style="margin-top:8px;">
            <span class="post-author-name">${esc(payload.author?.name || 'Ganiyu Usman')}</span>
            <span class="post-meta-separator">·</span>
            <span>${esc(payload.status.toUpperCase())}</span>
            <span class="post-meta-separator">·</span>
            <span>${Number(payload.readTime || 2)} min read</span>
          </div>
        </div>
        ${cover ? `<div class="post-hero-image" style="padding:0;margin:1.25rem 0 2rem;"><img src="${esc(cover)}" alt="${esc(payload.coverImageAlt || payload.title || 'Cover')}" /></div>` : ''}
        <div class="post-content">${rendered.html}</div>
      </div>
    `;

    window.GeeoohBlogRenderer.wireInteractive(frame, {
      onToast: (msg) => window.Admin.showToast(msg, 'success')
    });
  }

  function setStudioTab(tab) {
    studioState.activeTab = tab;
    document.querySelectorAll('#blogStudioTabBar [data-studio-tab]').forEach((btn) => {
      const active = btn.getAttribute('data-studio-tab') === tab;
      btn.classList.toggle('active', active);
      btn.setAttribute('aria-selected', String(active));
    });
    document.getElementById('studioPanelCompose')?.classList.toggle('is-hidden', tab !== 'compose');
    document.getElementById('studioPanelPreview')?.classList.toggle('is-hidden', tab !== 'preview');
    document.getElementById('studioPanelSeo')?.classList.toggle('is-hidden', tab !== 'seo');
    if (tab === 'preview') renderLivePreview();
  }

  async function openMediaPicker(optionsOrCallback) {
    const opts = typeof optionsOrCallback === 'function'
      ? { mode: 'image', onSelect: optionsOrCallback }
      : (optionsOrCallback || {});
    const mode = opts.mode || 'image';
    studioState.pendingMediaCallback = opts.onSelect;
    const modal = document.getElementById('mediaPickerModal');
    const grid = document.getElementById('mediaPickerGrid');
    const modalTitle = modal?.querySelector('.modal-header h3, .modal-title');
    if (modalTitle) {
      modalTitle.textContent = mode === 'video' ? 'Choose Video from Library' : 'Choose Image from Library';
    }
    modal?.classList.add('open');
    if (grid) grid.innerHTML = '<div class="activity-empty">Loading uploaded media...</div>';

    try {
      const res = await window.api.getAdminMedia();
      const rawAssets = res?.assets || res?.files || res?.media || [];
      const isVideoAsset = (f) => {
        const mime = String(f?.mimeType || '').toLowerCase();
        const url = String(f?.url || f?.name || f?.filename || '');
        return mime.startsWith('video/') || /\.(mp4|webm|ogg|ogv|mov|m4v)(\?.*)?$/i.test(url);
      };
      const isImageAsset = (f) => {
        const mime = String(f?.mimeType || '').toLowerCase();
        const url = String(f?.url || f?.name || f?.filename || '');
        return mime.startsWith('image/') || /\.(png|jpe?g|webp|gif|svg|avif)(\?.*)?$/i.test(url);
      };
      const files = rawAssets.filter((f) => {
        if (!f || !f.url) return false;
        if (mode === 'video') return isVideoAsset(f);
        if (mode === 'all') return isImageAsset(f) || isVideoAsset(f);
        return isImageAsset(f);
      });
      if (!files.length) {
        grid.innerHTML = mode === 'video'
          ? '<div class="activity-empty">No uploaded videos found yet. Upload an MP4/WebM/MOV video directly from your computer.</div>'
          : '<div class="activity-empty">No uploaded images found yet. Upload one directly from your computer.</div>';
        return;
      }
      grid.innerHTML = files
        .slice(0, 60)
        .map((f) => {
          const label = f.originalName || f.name || f.filename || f.url.split('/').pop();
          const videoCard = isVideoAsset(f);
          return `
            <button type="button" class="blog-media-pick-card" data-url="${esc(f.url)}">
              ${
                videoCard
                  ? `<div class="blog-media-pick-video"><video src="${esc(f.url)}" muted preload="metadata"></video><span class="material-symbols-outlined blog-media-pick-play">play_circle</span></div>`
                  : `<img src="${esc(f.url)}" alt="${esc(label || 'Uploaded media')}" loading="lazy" />`
              }
              <span>${esc(label)}</span>
            </button>
          `;
        })
        .join('');
      grid.querySelectorAll('.blog-media-pick-card').forEach((cardBtn) => {
        cardBtn.addEventListener('click', () => {
          const url = cardBtn.getAttribute('data-url');
          if (url && typeof studioState.pendingMediaCallback === 'function') {
            studioState.pendingMediaCallback(url);
          }
          modal?.classList.remove('open');
        });
      });
    } catch (err) {
      if (grid) grid.innerHTML = `<div class="activity-empty">${esc(err.message || 'Unable to load media library.')}</div>`;
    }
  }

  async function openBlogModal(b = null) {
    document.getElementById('blogForm')?.reset();
    studioState.id = b?._id || '';
    studioState.slugTouched = Boolean(b?.slug);
    studioState.dirty = false;
    studioState.saving = false;

    const fullBlog = b && (!Array.isArray(b.blocks) || !b.blocks.length) && b._id
      ? await window.api.getBlog(b._id).then((r) => r?.blog || b).catch(() => b)
      : b;
    const item = fullBlog || b;

    document.getElementById('blogId').value = item?._id || '';
    document.getElementById('blogTitle').value = item?.title || '';
    document.getElementById('blogSlug').value = item?.slug || '';
    document.getElementById('blogSubtitle').value = item?.subtitle || '';
    document.getElementById('blogCategory').value = item?.category || 'engineering';
    document.getElementById('blogStatus').value = item?.status || 'draft';
    document.getElementById('blogPublishedAt').value = toDatetimeLocalValue(item?.publishedAt);
    document.getElementById('blogFeatured').checked = Boolean(item?.featured);
    document.getElementById('blogReadTimeManual').checked = Boolean(item?.readTimeManual);
    document.getElementById('blogReadTime').value = String(item?.readTime || 2);
    document.getElementById('blogExcerpt').value = item?.excerpt || '';
    document.getElementById('blogTags').value = (item?.tags || []).join(', ');
    document.getElementById('blogCoverImage').value = item?.coverImage || '';
    document.getElementById('blogCoverAlt').value = item?.coverImageAlt || '';
    document.getElementById('blogAuthorName').value = item?.author?.name || 'Ganiyu Usman (GEEOOH)';
    document.getElementById('blogAuthorAvatar').value = item?.author?.avatar || '/assets/images/ganiyu usman.png';
    document.getElementById('blogAuthorBio').value =
      item?.author?.bio || 'Full-Stack Software Engineer building scalable web applications and real-time systems.';
    document.getElementById('blogSeoTitle').value = item?.seoTitle || '';
    document.getElementById('blogSeoDescription').value = item?.seoDescription || '';
    document.getElementById('blogSocialImage').value = item?.socialImage || '';

    if (item && Array.isArray(item.blocks) && item.blocks.length > 0) {
      studioState.blocks = JSON.parse(JSON.stringify(item.blocks));
    } else if (item && item.content) {
      studioState.blocks = convertLegacyContentToClientBlocks(item.content);
    } else {
      studioState.blocks = [createDefaultBlock('paragraph')];
    }

    document.getElementById('blogModalTitle').textContent = item ? `Edit: ${item.title}` : 'Write New Article';
    document.getElementById('deleteBlogModalBtn')?.classList.toggle('is-hidden', !(item && currentRole === 'admin'));

    const viewLiveBtn = document.getElementById('studioViewLiveBtn');
    if (viewLiveBtn) {
      if (item && item.status === 'published' && (item.slug || item._id)) {
        viewLiveBtn.href = `/blog/${encodeURIComponent(item.slug || item._id)}`;
        viewLiveBtn.classList.remove('is-hidden');
      } else {
        viewLiveBtn.classList.add('is-hidden');
      }
    }

    // Viewer RBAC input lock
    const isViewer = currentRole === 'viewer';
    document.querySelectorAll('#blogForm input, #blogForm select, #blogForm textarea').forEach((el) => {
      if (el.id !== 'blogReadTime') el.disabled = isViewer;
    });

    renderArticleLevelRelationPickers(item?.relatedProjects || [], item?.relatedArticles || []);
    renderBlocksList();
    updateCoverPreview();
    updateSaveIndicator('clean');
    setStudioTab('compose');

    // Local draft recovery check
    const recoverBanner = document.getElementById('blogDraftRecoverBanner');
    if (recoverBanner) {
      recoverBanner.classList.add('is-hidden');
      if (!isViewer) {
        try {
          const rawDraft = localStorage.getItem(getDraftStorageKey(studioState.id));
          if (rawDraft) {
            const parsedDraft = JSON.parse(rawDraft);
            const serverTs = item?.updatedAt ? new Date(item.updatedAt).getTime() : 0;
            if (parsedDraft && parsedDraft._savedAt && parsedDraft._savedAt > serverTs + 1000) {
              recoverBanner.classList.remove('is-hidden');
              recoverBanner._draftData = parsedDraft;
            }
          }
        } catch (_) {}
      }
    }

    document.getElementById('blogModal')?.classList.add('open');
  }

  async function saveArticleFromStudio(overrideStatus) {
    if (currentRole === 'viewer' || studioState.saving) return;
    const payload = collectFormPayload(overrideStatus);
    if (!payload.title) {
      window.Admin.showToast('Please enter an article title.', 'error');
      document.getElementById('blogTitle')?.focus();
      return;
    }

    if (payload.status === 'scheduled') {
      const t = payload.publishedAt ? Date.parse(payload.publishedAt) : NaN;
      if (!Number.isFinite(t)) {
        window.Admin.showToast('Select a schedule date & time for scheduled articles.', 'error');
        return;
      }
    }

    studioState.saving = true;
    updateSaveIndicator('saving');
    const submitBtn = document.getElementById('saveArticleSubmitBtn');
    const draftBtn = document.getElementById('saveDraftBtn');
    window.Admin.setButtonBusy(submitBtn, true, 'Saving...');
    window.Admin.setButtonBusy(draftBtn, true);

    try {
      const res = studioState.id
        ? await window.api.updateBlog(studioState.id, payload)
        : await window.api.createBlog(payload);

      if (res?.success && res.blog) {
        clearLocalDraftSnapshot(studioState.id);
        studioState.id = res.blog._id;
        studioState.dirty = false;
        studioState.slugTouched = true;
        document.getElementById('blogId').value = res.blog._id;
        document.getElementById('blogSlug').value = res.blog.slug;
        document.getElementById('blogStatus').value = res.blog.status;
        document.getElementById('blogPublishedAt').value = toDatetimeLocalValue(res.blog.publishedAt);
        document.getElementById('blogFeatured').checked = Boolean(res.blog.featured);
        document.getElementById('blogReadTimeManual').checked = Boolean(res.blog.readTimeManual);
        document.getElementById('blogReadTime').value = String(res.blog.readTime || 2);
        document.getElementById('blogCoverImage').value = res.blog.coverImage || '';
        document.getElementById('blogCoverAlt').value = res.blog.coverImageAlt || '';
        if (Array.isArray(res.blog.blocks) && res.blog.blocks.length) {
          studioState.blocks = JSON.parse(JSON.stringify(res.blog.blocks));
        }
        document.getElementById('blogModalTitle').textContent = `Edit: ${res.blog.title || 'Article'}`;
        document.getElementById('deleteBlogModalBtn')?.classList.toggle('is-hidden', currentRole !== 'admin');
        document.getElementById('blogDraftRecoverBanner')?.classList.add('is-hidden');
        updateSaveIndicator('clean', 'Saved just now');
        window.Admin.showToast(
          overrideStatus === 'draft' ? 'Saved as draft' : `Article saved (${res.blog.status})!`,
          'success'
        );
        await loadBlogs();
        updateCoverPreview();
        syncCountsAndSlug();

        const viewLiveBtn = document.getElementById('studioViewLiveBtn');
        if (viewLiveBtn) {
          if (res.blog.status === 'published') {
            viewLiveBtn.href = `/blog/${encodeURIComponent(res.blog.slug)}`;
            viewLiveBtn.classList.remove('is-hidden');
          } else {
            viewLiveBtn.classList.add('is-hidden');
          }
        }
      } else {
        updateSaveIndicator('error');
        window.Admin.showToast(res?.message || 'Save failed', 'error');
      }
    } catch (err) {
      updateSaveIndicator('error');
      window.Admin.showToast(err.message || 'Save failed', 'error');
    } finally {
      studioState.saving = false;
      window.Admin.setButtonBusy(submitBtn, false);
      window.Admin.setButtonBusy(draftBtn, false);
    }
  }

  async function duplicateBlogPost(blog) {
    if (currentRole === 'viewer' || !blog) return;
    try {
      const fullRes = await window.api.getBlog(blog._id);
      const src = fullRes?.blog || blog;
      const copyPayload = {
        title: `${src.title} (Copy)`,
        slug: `${src.slug}-copy-${Date.now().toString(36).slice(-4)}`,
        subtitle: src.subtitle || '',
        category: src.category || 'engineering',
        status: 'draft',
        featured: false,
        excerpt: src.excerpt || '',
        tags: Array.isArray(src.tags) ? src.tags : [],
        coverImage: src.coverImage || '',
        coverImageAlt: src.coverImageAlt || '',
        seoTitle: src.seoTitle || '',
        seoDescription: src.seoDescription || '',
        socialImage: src.socialImage || '',
        author: src.author || undefined,
        relatedProjects: Array.isArray(src.relatedProjects) ? src.relatedProjects : [],
        relatedArticles: Array.isArray(src.relatedArticles) ? src.relatedArticles : [],
        blocks: Array.isArray(src.blocks) && src.blocks.length ? src.blocks : convertLegacyContentToClientBlocks(src.content)
      };
      const created = await window.api.createBlog(copyPayload);
      if (created?.success) {
        window.Admin.showToast('Article duplicated as draft', 'success');
        await loadBlogs();
      }
    } catch (err) {
      window.Admin.showToast(err.message || 'Could not duplicate article', 'error');
    }
  }

  async function loadBlogs() {
    try {
      const res = await window.api.getBlogs({ limit: 150 });
      allBlogs = res?.success && Array.isArray(res.blogs) ? res.blogs : [];
      renderTable();
    } catch (err) {
      allBlogs = [];
      const tbody = document.getElementById('blogsTableBody');
      if (tbody) tbody.innerHTML = `<tr><td colspan="5" class="activity-empty">${esc(err.message || 'Unable to load articles.')}</td></tr>`;
      window.Admin.showToast(err.message || 'Unable to load articles', 'error');
    }
  }

  async function loadProjectsForConnections() {
    try {
      const res = await window.api.getProjects();
      allProjects = res?.success && Array.isArray(res.projects) ? res.projects : [];
    } catch (_) {
      allProjects = [];
    }
  }

  function renderTable() {
    const tbody = document.getElementById('blogsTableBody');
    if (!tbody) return;
    const q = (document.getElementById('blogAdminSearch')?.value || '').trim().toLowerCase();
    const st = document.getElementById('blogStatusFilter')?.value || 'all';

    const list = allBlogs.filter((b) => {
      if (st !== 'all' && b.status !== st) return false;
      if (q && !`${b.title} ${b.slug} ${b.category} ${(b.tags || []).join(' ')}`.toLowerCase().includes(q)) return false;
      return true;
    });

    if (!list.length) {
      tbody.innerHTML = '<tr><td colspan="5" class="activity-empty">No articles found matching filters.</td></tr>';
      return;
    }

    tbody.innerHTML = list
      .map((b) => {
        const cmts = Array.isArray(b.comments) ? b.comments.length : Number(b.commentsCount || 0);
        const schedText =
          b.status === 'scheduled' && b.publishedAt
            ? ` · ${new Date(b.publishedAt).toLocaleDateString('en-US', { month: 'short', day: 'numeric' })}`
            : '';
        const blockCount = Array.isArray(b.blocks) ? b.blocks.length : 0;
        return `
          <tr>
            <td>
              <div class="table-title">${esc(b.title)}</div>
              <div class="table-subtitle">/${esc(b.slug)}${b.featured ? ' · ★ Featured' : ''}${blockCount ? ` · ${blockCount} blocks` : ''}</div>
            </td>
            <td><span class="table-badge">${esc(b.category)}</span></td>
            <td><span class="table-status ${b.status === 'published' ? 'published' : ''}">${esc(b.status)}${esc(schedText)}</span></td>
            <td class="activity-meta">❤ ${Number(b.likes || 0)} · 👁 ${Number(b.views || 0)} · 💬 ${cmts}</td>
            <td>
              <div class="table-actions-wrap">
                <a href="/blog/${encodeURIComponent(b.slug || b._id)}" target="_blank" rel="noopener noreferrer" class="btn-admin-sm">Read</a>
                <button type="button" class="btn-admin-sm js-mod-cmt" data-id="${esc(b._id)}">Engage (${cmts})</button>
                ${
                  currentRole !== 'viewer'
                    ? `<button type="button" class="btn-admin-sm js-toggle-blog-status" data-id="${esc(b._id)}">${b.status === 'published' ? 'Unpublish' : 'Publish'}</button>
                       <button type="button" class="btn-admin-sm js-toggle-blog-feat" data-id="${esc(b._id)}" title="Toggle Featured">${b.featured ? '★' : '☆'}</button>
                       <button type="button" class="btn-admin-sm js-dup-blog" data-id="${esc(b._id)}" title="Duplicate as draft">Duplicate</button>
                       <button type="button" class="btn-admin-sm js-edit-blog" data-id="${esc(b._id)}">Edit</button>`
                    : `<button type="button" class="btn-admin-sm js-edit-blog" data-id="${esc(b._id)}">Inspect</button>`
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

    tbody.querySelectorAll('.js-dup-blog').forEach((btn) => {
      btn.addEventListener('click', () => {
        const b = allBlogs.find((x) => x._id === btn.getAttribute('data-id'));
        if (b) duplicateBlogPost(b);
      });
    });

    tbody.querySelectorAll('.js-toggle-blog-status').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const b = allBlogs.find((x) => x._id === btn.getAttribute('data-id'));
        if (!b) return;
        const nextStatus = b.status === 'published' ? 'draft' : 'published';
        window.Admin.setButtonBusy(btn, true, '...');
        try {
          const res = typeof window.api.updateBlogStatus === 'function'
            ? await window.api.updateBlogStatus(b._id, nextStatus)
            : await window.api.updateBlog(b._id, { status: nextStatus });
          if (res?.success) {
            window.Admin.showToast(`Article marked ${nextStatus}`, 'success');
            await loadBlogs();
          } else {
            window.Admin.showToast(res?.message || 'Status update failed', 'error');
          }
        } catch (err) {
          window.Admin.showToast(err.message || 'Status update failed', 'error');
        } finally {
          window.Admin.setButtonBusy(btn, false);
        }
      });
    });

    tbody.querySelectorAll('.js-toggle-blog-feat').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const b = allBlogs.find((x) => x._id === btn.getAttribute('data-id'));
        if (!b) return;
        window.Admin.setButtonBusy(btn, true);
        try {
          const res = await window.api.updateBlog(b._id, { featured: !b.featured });
          if (res?.success) {
            window.Admin.showToast(b.featured ? 'Unfeatured article' : 'Marked as Featured', 'success');
            await loadBlogs();
          } else {
            window.Admin.showToast(res?.message || 'Update failed', 'error');
          }
        } catch (err) {
          window.Admin.showToast(err.message || 'Update failed', 'error');
        } finally {
          window.Admin.setButtonBusy(btn, false);
        }
      });
    });

    tbody.querySelectorAll('.js-mod-cmt').forEach((btn) => {
      btn.addEventListener('click', () => openCommentsModal(btn.getAttribute('data-id')));
    });
  }

  async function openCommentsModal(blogId) {
    activeCommentsBlogId = blogId;
    const modal = document.getElementById('commentsModal');
    const listEl = document.getElementById('modCommentsList');
    modal?.classList.add('open');
    listEl.innerHTML = '<div class="activity-empty">Loading...</div>';

    let blog = null;
    try {
      const res = await window.api.getBlog(blogId);
      blog = res?.blog;
    } catch (err) {
      listEl.innerHTML = `<div class="activity-empty">${esc(err.message || 'Unable to load engagement data.')}</div>`;
      return;
    }
    if (!blog) {
      listEl.innerHTML = '<div class="activity-empty">Article not found.</div>';
      return;
    }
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
        window.Admin.setButtonBusy(btn, true, '...');
        try {
          await window.api.moderateBlogComment(blogId, cid, !currentlyApproved);
          window.Admin.showToast(currentlyApproved ? 'Comment hidden' : 'Comment approved', 'success');
          await openCommentsModal(blogId);
          await loadBlogs();
        } catch (err) {
          window.Admin.showToast(err.message || 'Moderation failed', 'error');
        } finally {
          window.Admin.setButtonBusy(btn, false);
        }
      });
    });

    listEl.querySelectorAll('.js-del-cmt').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const cid = btn.getAttribute('data-cid');
        if (!cid) return;
        const ok = await window.Admin.confirm({
          title: 'Delete Comment',
          message: 'Delete this comment permanently?',
          confirmLabel: 'Delete Comment',
          dangerous: true
        });
        if (!ok) return;
        window.Admin.setButtonBusy(btn, true, '...');
        try {
          await window.api.deleteBlogComment(blogId, cid);
          window.Admin.showToast('Comment deleted', 'success');
          await openCommentsModal(blogId);
          await loadBlogs();
        } catch (err) {
          window.Admin.showToast(err.message || 'Delete failed', 'error');
        } finally {
          window.Admin.setButtonBusy(btn, false);
        }
      });
    });
  }

  async function requestCloseModal() {
    if (studioState.dirty && currentRole !== 'viewer') {
      const ok = await window.Admin.confirm({
        title: 'Discard Unsaved Changes?',
        message: 'You have unsaved edits in the Blog Studio. Leave without saving?',
        confirmLabel: 'Discard Changes',
        dangerous: true
      });
      if (!ok) return;
    }
    studioState.dirty = false;
    document.getElementById('blogModal')?.classList.remove('open');
  }

  async function init() {
    const user = await window.AdminShell.ready();
    currentRole = user?.role || 'admin';
    await Promise.all([loadBlogs(), loadProjectsForConnections()]);

    document.getElementById('blogAdminSearch')?.addEventListener('input', renderTable);
    document.getElementById('blogStatusFilter')?.addEventListener('change', renderTable);
    document.getElementById('newBlogBtn')?.addEventListener('click', () => openBlogModal(null));
    document.getElementById('closeBlogModal')?.addEventListener('click', requestCloseModal);
    document.getElementById('cancelBlogModal')?.addEventListener('click', requestCloseModal);
    document.getElementById('closeCommentsModal')?.addEventListener('click', () => document.getElementById('commentsModal')?.classList.remove('open'));
    document.getElementById('closeMediaPickerModal')?.addEventListener('click', () => document.getElementById('mediaPickerModal')?.classList.remove('open'));

    window.addEventListener('beforeunload', (e) => {
      if (studioState.dirty && document.getElementById('blogModal')?.classList.contains('open')) {
        e.preventDefault();
        e.returnValue = '';
      }
    });

    // Studio tabs
    document.querySelectorAll('#blogStudioTabBar [data-studio-tab]').forEach((btn) => {
      btn.addEventListener('click', () => setStudioTab(btn.getAttribute('data-studio-tab')));
    });

    // Preview width toggle
    document.querySelectorAll('#previewViewportBar [data-preview-width]').forEach((btn) => {
      btn.addEventListener('click', () => {
        studioState.previewWidth = btn.getAttribute('data-preview-width') || 'desktop';
        document.querySelectorAll('#previewViewportBar [data-preview-width]').forEach((b) =>
          b.classList.toggle('active', b === btn)
        );
        renderLivePreview();
      });
    });

    // Add block palette
    document.querySelectorAll('#blogBlockPalette [data-add-block]').forEach((btn) => {
      btn.addEventListener('click', () => {
        if (currentRole === 'viewer') return;
        const type = btn.getAttribute('data-add-block');
        studioState.blocks.push(createDefaultBlock(type));
        markStudioDirty();
        renderBlocksList();
        const container = document.getElementById('blogBlocksContainer');
        const lastCard = container?.lastElementChild;
        if (lastCard && typeof lastCard.scrollIntoView === 'function') {
          lastCard.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
        }
      });
    });

    // Starter templates
    document.querySelectorAll('#blogTemplateBtns [data-template]').forEach((btn) => {
      btn.addEventListener('click', async () => {
        if (currentRole === 'viewer') return;
        const tpl = btn.getAttribute('data-template');
        const hasContent = studioState.blocks.some((b) => (b.text || b.code || b.url || '').trim().length > 0);
        if (hasContent) {
          const ok = await window.Admin.confirm({
            title: 'Apply Starter Template?',
            message: 'Replacing current blocks will overwrite the blocks currently in the editor.',
            confirmLabel: 'Apply Template',
            dangerous: true
          });
          if (!ok) return;
        }
        studioState.blocks = getStarterTemplateBlocks(tpl);
        markStudioDirty();
        renderBlocksList();
        window.Admin.showToast(`Applied "${tpl}" template blocks`, 'success');
      });
    });

    // Auto excerpt helper
    document.getElementById('autoExcerptBtn')?.addEventListener('click', () => {
      const autoText = extractAutoExcerpt(studioState.blocks);
      const excerptEl = document.getElementById('blogExcerpt');
      if (autoText && excerptEl) {
        excerptEl.value = autoText;
        markStudioDirty();
        window.Admin.showToast('Excerpt filled from article blocks', 'success');
      } else {
        window.Admin.showToast('Add a paragraph block first to extract an excerpt', 'error');
      }
    });

    // Dirty field listeners
    ['blogTitle', 'blogSlug', 'blogSubtitle', 'blogExcerpt', 'blogCategory', 'blogTags', 'blogStatus', 'blogPublishedAt', 'blogFeatured', 'blogReadTimeManual', 'blogReadTime', 'blogCoverImage', 'blogCoverAlt', 'blogAuthorName', 'blogAuthorAvatar', 'blogAuthorBio', 'blogSeoTitle', 'blogSeoDescription', 'blogSocialImage'].forEach((id) => {
      const el = document.getElementById(id);
      if (!el) return;
      const evt = el.tagName === 'SELECT' || el.type === 'checkbox' ? 'change' : 'input';
      el.addEventListener(evt, () => {
        if (id === 'blogSlug') studioState.slugTouched = true;
        if (id === 'blogCoverImage' || id === 'blogTitle' || id === 'blogSlug') updateCoverPreview();
        markStudioDirty();
      });
    });

    // Cover & Social uploads + Media Library pickers
    document.getElementById('blogCoverUpload')?.addEventListener('change', async (e) => {
      const file = e.target.files?.[0];
      if (!file) return;
      try {
        const res = await window.api.uploadFile(file, 'blogs');
        if (res?.url) {
          document.getElementById('blogCoverImage').value = res.url;
          updateCoverPreview();
          markStudioDirty();
          window.Admin.showToast('Cover image uploaded!', 'success');
        }
      } catch (err) {
        window.Admin.showToast(err.message || 'Upload failed', 'error');
      }
      e.target.value = '';
    });

    document.getElementById('clearCoverImageBtn')?.addEventListener('click', () => {
      document.getElementById('blogCoverImage').value = '';
      updateCoverPreview();
      markStudioDirty();
    });

    document.getElementById('blogSocialUpload')?.addEventListener('change', async (e) => {
      const file = e.target.files?.[0];
      if (!file) return;
      try {
        const res = await window.api.uploadFile(file, 'blogs');
        if (res?.url) {
          document.getElementById('blogSocialImage').value = res.url;
          markStudioDirty();
          window.Admin.showToast('Social share image uploaded!', 'success');
        }
      } catch (err) {
        window.Admin.showToast(err.message || 'Upload failed', 'error');
      }
      e.target.value = '';
    });

    document.querySelectorAll('.js-open-media-picker').forEach((btn) => {
      btn.addEventListener('click', () => {
        const target = btn.getAttribute('data-target');
        openMediaPicker((selectedUrl) => {
          if (target === 'cover') {
            document.getElementById('blogCoverImage').value = selectedUrl;
            updateCoverPreview();
          } else if (target === 'social') {
            document.getElementById('blogSocialImage').value = selectedUrl;
          } else if (target === 'avatar') {
            document.getElementById('blogAuthorAvatar').value = selectedUrl;
          }
          markStudioDirty();
        });
      });
    });

    // Draft recovery banner buttons
    document.getElementById('recoverLocalDraftBtn')?.addEventListener('click', () => {
      const banner = document.getElementById('blogDraftRecoverBanner');
      const d = banner?._draftData;
      if (!d) return;
      document.getElementById('blogTitle').value = d.title || '';
      document.getElementById('blogSlug').value = d.slug || '';
      document.getElementById('blogSubtitle').value = d.subtitle || '';
      document.getElementById('blogExcerpt').value = d.excerpt || '';
      document.getElementById('blogCategory').value = d.category || 'engineering';
      document.getElementById('blogStatus').value = d.status || 'draft';
      document.getElementById('blogPublishedAt').value = toDatetimeLocalValue(d.publishedAt);
      document.getElementById('blogFeatured').checked = Boolean(d.featured);
      document.getElementById('blogReadTimeManual').checked = Boolean(d.readTimeManual);
      if (d.readTime) document.getElementById('blogReadTime').value = String(d.readTime);
      document.getElementById('blogTags').value = Array.isArray(d.tags) ? d.tags.join(', ') : '';
      document.getElementById('blogCoverImage').value = d.coverImage || '';
      document.getElementById('blogCoverAlt').value = d.coverImageAlt || '';
      if (d.author && typeof d.author === 'object') {
        document.getElementById('blogAuthorName').value = d.author.name || 'Ganiyu Usman (GEEOOH)';
        document.getElementById('blogAuthorAvatar').value = d.author.avatar || '/assets/images/ganiyu usman.png';
        document.getElementById('blogAuthorBio').value = d.author.bio || '';
      }
      document.getElementById('blogSeoTitle').value = d.seoTitle || '';
      document.getElementById('blogSeoDescription').value = d.seoDescription || '';
      document.getElementById('blogSocialImage').value = d.socialImage || '';
      if (Array.isArray(d.blocks)) studioState.blocks = d.blocks;
      banner.classList.add('is-hidden');
      renderArticleLevelRelationPickers(d.relatedProjects || [], d.relatedArticles || []);
      renderBlocksList();
      updateCoverPreview();
      syncCountsAndSlug();
      markStudioDirty();
      window.Admin.showToast('Recovered unsaved local draft', 'success');
    });

    document.getElementById('dismissLocalDraftBtn')?.addEventListener('click', () => {
      clearLocalDraftSnapshot(studioState.id);
      document.getElementById('blogDraftRecoverBanner')?.classList.add('is-hidden');
    });

    // Save Draft vs Save & Apply Status
    document.getElementById('saveDraftBtn')?.addEventListener('click', (e) => {
      e.preventDefault();
      document.getElementById('blogStatus').value = 'draft';
      saveArticleFromStudio('draft');
    });

    document.getElementById('blogForm')?.addEventListener('submit', (e) => {
      e.preventDefault();
      saveArticleFromStudio();
    });

    document.getElementById('deleteBlogModalBtn')?.addEventListener('click', async function () {
      const id = studioState.id;
      if (!id) return;
      const ok = await window.Admin.confirm({
        title: 'Delete Article',
        message: 'Delete this article permanently?',
        confirmLabel: 'Delete Article',
        dangerous: true
      });
      if (!ok) return;
      window.Admin.setButtonBusy(this, true, 'Deleting...');
      try {
        const res = await window.api.deleteBlog(id);
        if (res?.success) {
          clearLocalDraftSnapshot(id);
          studioState.dirty = false;
          window.Admin.showToast('Article deleted', 'success');
          document.getElementById('blogModal')?.classList.remove('open');
          await loadBlogs();
        } else {
          window.Admin.showToast(res?.message || 'Delete failed', 'error');
        }
      } catch (err) {
        window.Admin.showToast(err.message || 'Delete failed', 'error');
      } finally {
        window.Admin.setButtonBusy(this, false);
      }
    });

    document.getElementById('resetBlogLikesBtn')?.addEventListener('click', async function () {
      if (!activeCommentsBlogId) return;
      const ok = await window.Admin.confirm({
        title: 'Reset Article Likes',
        message: 'Reset persistent likes on this article back to 0?',
        confirmLabel: 'Reset to 0',
        dangerous: true
      });
      if (!ok) return;
      window.Admin.setButtonBusy(this, true, 'Resetting...');
      try {
        const res = await window.api.resetBlogLikes(activeCommentsBlogId);
        if (res?.success) {
          window.Admin.showToast('Likes reset to 0', 'success');
          await openCommentsModal(activeCommentsBlogId);
          await loadBlogs();
        } else {
          window.Admin.showToast(res?.message || 'Reset failed', 'error');
        }
      } catch (err) {
        window.Admin.showToast(err.message || 'Reset failed', 'error');
      } finally {
        window.Admin.setButtonBusy(this, false);
      }
    });
    if (window.AdminShell && typeof window.AdminShell.subscribeRealtime === 'function') {
      let _blogRtTimer = null;
      window.AdminShell.subscribeRealtime((evName, payload) => {
        if (evName !== 'cms:updated') return;
        const dom = String(payload?.domain || '').toLowerCase();
        if (dom && dom !== 'blogs' && dom !== 'projects') return;
        clearTimeout(_blogRtTimer);
        _blogRtTimer = setTimeout(() => {
          const studioOpen = document.getElementById('blogModal')?.classList.contains('open');
          if (!studioOpen) {
            loadBlogs().catch(() => {});
            if (dom === 'projects' || !dom) loadProjectsForConnections().catch(() => {});
          }
          if (activeCommentsBlogId && document.getElementById('commentsModal')?.classList.contains('open')) {
            openCommentsModal(activeCommentsBlogId).catch(() => {});
          }
        }, 250);
      });
    }
  }

  document.addEventListener('DOMContentLoaded', init);
})();
