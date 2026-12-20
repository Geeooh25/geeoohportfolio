const crypto = require('crypto');

const ALLOWED_BLOCK_TYPES = new Set([
  'heading',
  'paragraph',
  'list',
  'quote',
  'callout',
  'code',
  'image',
  'video',
  'attachment',
  'table',
  'steps',
  'faq',
  'link_card',
  'related_articles',
  'related_projects',
  'project_spotlight',
  'divider'
]);

const ALLOWED_CALLOUT_VARIANTS = new Set(['info', 'tip', 'important', 'warning']);
const ALLOWED_LIST_STYLES = new Set(['unordered', 'ordered', 'checklist']);
const ALLOWED_IMAGE_ALIGNS = new Set(['left', 'center', 'right', 'full']);
const ALLOWED_IMAGE_SIZES = new Set(['small', 'medium', 'large', 'full']);

function makeBlockId(prefix = 'blk') {
  return `${prefix}_${crypto.randomBytes(4).toString('hex')}`;
}

function sanitizeText(val, maxLen = 4000, preserveNewlines = false) {
  let s = String(val == null ? '' : val).replace(/\r\n/g, '\n');
  s = s.replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, '');
  if (!preserveNewlines) {
    s = s.replace(/\s+/g, ' ').trim();
  } else {
    s = s.trim();
  }
  return maxLen > 0 ? s.slice(0, maxLen) : s;
}

function sanitizeCodeText(val, maxLen = 30000) {
  let s = String(val == null ? '' : val).replace(/\r\n/g, '\n');
  s = s.replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, '');
  return maxLen > 0 ? s.slice(0, maxLen) : s;
}

function sanitizeSafeUrl(rawUrl, allowRelative = true, allowMailto = false) {
  const cleaned = String(rawUrl == null ? '' : rawUrl)
    .replace(/[\u0000-\u001F\u007F]/g, '')
    .trim();
  if (!cleaned) return '';
  if (allowRelative && ((cleaned.startsWith('/') && !cleaned.startsWith('//')) || cleaned.startsWith('./') || cleaned.startsWith('#'))) {
    return cleaned.slice(0, 1200);
  }
  try {
    const u = new URL(cleaned);
    const proto = u.protocol.toLowerCase();
    if (proto === 'http:' || proto === 'https:') return u.href.slice(0, 1200);
    if (allowMailto && proto === 'mailto:') return cleaned.slice(0, 400);
  } catch (_) {}
  return '';
}

function extractVideoEmbedInfo(rawUrl) {
  const safe = sanitizeSafeUrl(rawUrl, true, false);
  if (!safe) return null;

  // Allow local/relative uploaded MP4/WebM/OGG/MOV/M4V video files
  if (safe.startsWith('/') && /\.(mp4|webm|ogg|ogv|mov|m4v)(?:$|\?)/i.test(safe)) {
    return { provider: 'file', url: safe, embedUrl: safe };
  }

  try {
    const u = new URL(safe);
    const host = u.hostname.toLowerCase().replace(/^www\./, '');
    if (host === 'youtube.com' || host === 'm.youtube.com' || host === 'youtube-nocookie.com') {
      let vid = u.searchParams.get('v') || '';
      if (!vid && u.pathname.startsWith('/embed/')) vid = u.pathname.split('/embed/')[1]?.split('/')[0] || '';
      if (!vid && u.pathname.startsWith('/shorts/')) vid = u.pathname.split('/shorts/')[1]?.split('/')[0] || '';
      if (/^[a-zA-Z0-9_-]{6,20}$/.test(vid)) {
        return {
          provider: 'youtube',
          url: safe,
          embedUrl: `https://www.youtube-nocookie.com/embed/${vid}`
        };
      }
    }
    if (host === 'youtu.be') {
      const vid = u.pathname.replace(/^\/+/, '').split('/')[0] || '';
      if (/^[a-zA-Z0-9_-]{6,20}$/.test(vid)) {
        return {
          provider: 'youtube',
          url: safe,
          embedUrl: `https://www.youtube-nocookie.com/embed/${vid}`
        };
      }
    }
    if (host === 'vimeo.com' || host === 'player.vimeo.com') {
      const m = u.pathname.match(/(\d{6,14})/);
      if (m && m[1]) {
        return {
          provider: 'vimeo',
          url: safe,
          embedUrl: `https://player.vimeo.com/video/${m[1]}`
        };
      }
    }
    if (/\.(mp4|webm|ogg|ogv|mov|m4v)(?:$|\?)/i.test(u.pathname)) {
      return { provider: 'file', url: safe, embedUrl: safe };
    }
  } catch (_) {}

  return null;
}

function decodeBasicEntities(str) {
  return String(str || '')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;/gi, "'")
    .replace(/&#(\d+);/g, (_, num) => {
      const code = Number(num);
      return Number.isFinite(code) && code >= 32 && code <= 126 ? String.fromCharCode(code) : '';
    });
}

function htmlInlineToMarkdown(rawHtml) {
  let s = String(rawHtml || '');
  // Drop script/style/iframe contents completely
  s = s.replace(/<(script|style|iframe|object|embed|svg|math)[^>]*>[\s\S]*?<\/\1>/gi, '');
  // Convert inline code
  s = s.replace(/<code[^>]*>([\s\S]*?)<\/code>/gi, (_, inner) => {
    const clean = decodeBasicEntities(inner.replace(/<[^>]+>/g, '')).replace(/`/g, "'").trim();
    return clean ? `\`${clean}\`` : '';
  });
  // Convert links
  s = s.replace(/<a\b[^>]*href=["']([^"']+)["'][^>]*>([\s\S]*?)<\/a>/gi, (_, href, label) => {
    const safe = sanitizeSafeUrl(decodeBasicEntities(href), true, true);
    const cleanLabel = decodeBasicEntities(label.replace(/<[^>]+>/g, '')).replace(/\s+/g, ' ').trim();
    if (!cleanLabel) return safe || '';
    return safe ? `[${cleanLabel}](${safe})` : cleanLabel;
  });
  // Convert bold/strong
  s = s.replace(/<(strong|b)\b[^>]*>([\s\S]*?)<\/\1>/gi, (_, _t, inner) => {
    const clean = decodeBasicEntities(inner.replace(/<[^>]+>/g, '')).trim();
    return clean ? `**${clean}**` : '';
  });
  // Convert em/i
  s = s.replace(/<(em|i)\b[^>]*>([\s\S]*?)<\/\1>/gi, (_, _t, inner) => {
    const clean = decodeBasicEntities(inner.replace(/<[^>]+>/g, '')).trim();
    return clean ? `*${clean}*` : '';
  });
  // Line breaks
  s = s.replace(/<br\s*\/?>/gi, '\n');
  // Strip any remaining inline tags
  s = s.replace(/<[^>]+>/g, '');
  return decodeBasicEntities(s).replace(/[ \t]+\n/g, '\n').replace(/\n{3,}/g, '\n\n').trim();
}

function normalizeStringArray(arr, maxItems = 20, maxItemLen = 160) {
  if (!Array.isArray(arr)) {
    if (typeof arr === 'string') {
      return arr
        .split(/[\n,]/)
        .map((x) => sanitizeText(x, maxItemLen))
        .filter(Boolean)
        .slice(0, maxItems);
    }
    return [];
  }
  return arr
    .map((x) => sanitizeText(x, maxItemLen))
    .filter(Boolean)
    .slice(0, maxItems);
}

function normalizeSingleBlock(raw) {
  if (!raw || typeof raw !== 'object') return null;
  const type = String(raw.type || '').trim().toLowerCase();
  if (!ALLOWED_BLOCK_TYPES.has(type)) return null;
  const id = sanitizeText(raw.id || makeBlockId(type.slice(0, 4)), 60).replace(/[^a-zA-Z0-9_-]/g, '') || makeBlockId(type.slice(0, 4));

  switch (type) {
    case 'heading': {
      const level = [1, 2, 3].includes(Number(raw.level)) ? Number(raw.level) : 2;
      const text = sanitizeText(raw.text, 240);
      if (!text) return null;
      return { id, type: 'heading', level, text };
    }
    case 'paragraph': {
      const tone = raw.tone === 'lead' ? 'lead' : 'normal';
      const text = sanitizeText(raw.text, 8000, true);
      if (!text) return null;
      return { id, type: 'paragraph', tone, text };
    }
    case 'list': {
      const style = ALLOWED_LIST_STYLES.has(raw.style) ? raw.style : 'unordered';
      const title = sanitizeText(raw.title, 180);
      const rawItems = Array.isArray(raw.items) ? raw.items : [];
      const items = rawItems
        .map((it) => {
          if (typeof it === 'string') {
            const t = sanitizeText(it, 600);
            return t ? { text: t, checked: false } : null;
          }
          if (it && typeof it === 'object') {
            const t = sanitizeText(it.text || it.label, 600);
            return t ? { text: t, checked: Boolean(it.checked) } : null;
          }
          return null;
        })
        .filter(Boolean)
        .slice(0, 50);
      if (!items.length) return null;
      return { id, type: 'list', style, ...(title ? { title } : {}), items };
    }
    case 'quote': {
      const text = sanitizeText(raw.text, 2000, true);
      if (!text) return null;
      const attribution = sanitizeText(raw.attribution, 140);
      const role = sanitizeText(raw.role, 140);
      return {
        id,
        type: 'quote',
        text,
        ...(attribution ? { attribution } : {}),
        ...(role ? { role } : {})
      };
    }
    case 'callout': {
      const variant = ALLOWED_CALLOUT_VARIANTS.has(raw.variant) ? raw.variant : 'info';
      const title = sanitizeText(raw.title, 160);
      const body = sanitizeText(raw.body || raw.text, 3000, true);
      if (!body && !title) return null;
      return { id, type: 'callout', variant, title, body, text: body };
    }
    case 'code': {
      const code = sanitizeCodeText(raw.code, 30000);
      if (!code.trim()) return null;
      const language = sanitizeText(raw.language || 'javascript', 40).toLowerCase() || 'text';
      const title = sanitizeText(raw.title, 160);
      const explanation = sanitizeText(raw.explanation, 800, true);
      const filename = sanitizeText(raw.filename, 140);
      const highlightedLines = sanitizeText(raw.highlightedLines, 120);
      const noteBefore = sanitizeText(raw.noteBefore, 600, true);
      const noteAfter = sanitizeText(raw.noteAfter, 600, true);
      return {
        id,
        type: 'code',
        ...(title ? { title } : {}),
        ...(explanation ? { explanation } : {}),
        language,
        ...(filename ? { filename } : {}),
        code,
        showLineNumbers: raw.showLineNumbers !== false,
        ...(highlightedLines ? { highlightedLines } : {}),
        ...(noteBefore ? { noteBefore } : {}),
        ...(noteAfter ? { noteAfter } : {})
      };
    }
    case 'image': {
      const url = sanitizeSafeUrl(raw.url, true, false);
      if (!url) return null;
      const alt = sanitizeText(raw.alt, 220);
      const caption = sanitizeText(raw.caption, 300);
      const description = sanitizeText(raw.description, 600, true);
      const attribution = sanitizeText(raw.attribution, 200);
      const alignment = ALLOWED_IMAGE_ALIGNS.has(raw.alignment) ? raw.alignment : 'center';
      const size = ALLOWED_IMAGE_SIZES.has(raw.size) ? raw.size : 'large';
      const linkUrl = sanitizeSafeUrl(raw.linkUrl, true, false);
      return {
        id,
        type: 'image',
        url,
        alt,
        ...(caption ? { caption } : {}),
        ...(description ? { description } : {}),
        ...(attribution ? { attribution } : {}),
        alignment,
        size,
        ...(linkUrl ? { linkUrl } : {})
      };
    }
    case 'video': {
      const embedInfo = extractVideoEmbedInfo(raw.url);
      if (!embedInfo) return null;
      const title = sanitizeText(raw.title, 180);
      const caption = sanitizeText(raw.caption, 300);
      const poster = sanitizeSafeUrl(raw.poster, true, false);
      return {
        id,
        type: 'video',
        url: embedInfo.url,
        embedUrl: embedInfo.embedUrl,
        provider: embedInfo.provider,
        ...(title ? { title } : {}),
        ...(caption ? { caption } : {}),
        ...(poster ? { poster } : {})
      };
    }
    case 'attachment': {
      const url = sanitizeSafeUrl(raw.url, true, false);
      if (!url) return null;
      const label = sanitizeText(raw.label || 'Download Attachment', 180) || 'Download Attachment';
      const fileType = sanitizeText(raw.fileType, 40);
      const fileSize = sanitizeText(raw.fileSize || raw.sizeLabel, 40);
      const description = sanitizeText(raw.description, 400);
      return {
        id,
        type: 'attachment',
        url,
        label,
        ...(fileType ? { fileType } : {}),
        ...(fileSize ? { fileSize, sizeLabel: fileSize } : {}),
        ...(description ? { description } : {})
      };
    }
    case 'table': {
      const caption = sanitizeText(raw.caption, 200);
      const headers = Array.isArray(raw.headers)
        ? raw.headers.map((h) => sanitizeText(h, 160)).slice(0, 12)
        : [];
      const rows = Array.isArray(raw.rows)
        ? raw.rows
            .filter((r) => Array.isArray(r))
            .map((r) => r.map((c) => sanitizeText(c, 500)).slice(0, 12))
            .filter((r) => r.some(Boolean))
            .slice(0, 60)
        : [];
      if (!headers.some(Boolean) && !rows.length) return null;
      const colCount = Math.max(headers.length, ...rows.map((r) => r.length), 1);
      const normHeaders = Array.from({ length: colCount }, (_, i) => headers[i] || `Column ${i + 1}`);
      const normRows = rows.map((r) => Array.from({ length: colCount }, (_, i) => r[i] || ''));
      const alignSingle = typeof raw.alignment === 'string' && ['left', 'center', 'right'].includes(raw.alignment)
        ? raw.alignment
        : Array.isArray(raw.alignment) && ['left', 'center', 'right'].includes(raw.alignment[0])
          ? raw.alignment[0]
          : 'left';
      return {
        id,
        type: 'table',
        ...(caption ? { caption } : {}),
        headers: normHeaders,
        rows: normRows,
        alignment: alignSingle
      };
    }
    case 'steps': {
      const title = sanitizeText(raw.title, 180);
      const items = (Array.isArray(raw.items) ? raw.items : [])
        .map((it) => {
          if (!it || typeof it !== 'object') return null;
          const stepTitle = sanitizeText(it.title, 180);
          const description = sanitizeText(it.description, 1500, true);
          const note = sanitizeText(it.note, 400);
          if (!stepTitle && !description) return null;
          return {
            title: stepTitle || 'Step',
            description,
            ...(note ? { note } : {})
          };
        })
        .filter(Boolean)
        .slice(0, 30);
      if (!items.length) return null;
      return { id, type: 'steps', ...(title ? { title } : {}), items };
    }
    case 'faq': {
      const title = sanitizeText(raw.title, 180);
      const items = (Array.isArray(raw.items) ? raw.items : [])
        .map((it) => {
          if (!it || typeof it !== 'object') return null;
          const question = sanitizeText(it.question, 260);
          const answer = sanitizeText(it.answer, 2000, true);
          if (!question || !answer) return null;
          return { question, answer };
        })
        .filter(Boolean)
        .slice(0, 25);
      if (!items.length) return null;
      return { id, type: 'faq', ...(title ? { title } : {}), items };
    }
    case 'link_card': {
      const url = sanitizeSafeUrl(raw.url, true, false);
      const title = sanitizeText(raw.title, 180);
      if (!url || !title) return null;
      const source = sanitizeText(raw.source, 120);
      const label = sanitizeText(raw.label, 80);
      const description = sanitizeText(raw.description, 400);
      return {
        id,
        type: 'link_card',
        title,
        url,
        ...(source ? { source } : {}),
        ...(label ? { label } : {}),
        ...(description ? { description } : {}),
        openInNewTab: raw.openInNewTab !== false
      };
    }
    case 'related_articles': {
      const title = sanitizeText(raw.title || 'Recommended Articles', 160);
      const articleIds = normalizeStringArray(raw.articleIds, 6, 120);
      if (!articleIds.length) return null;
      return { id, type: 'related_articles', title, articleIds };
    }
    case 'related_projects': {
      const title = sanitizeText(raw.title || 'Related Projects', 160);
      const projectIds = normalizeStringArray(raw.projectIds, 6, 120);
      if (!projectIds.length) return null;
      return { id, type: 'related_projects', title, projectIds };
    }
    case 'project_spotlight': {
      const projectId = sanitizeText(raw.projectId, 120);
      const title = sanitizeText(raw.title, 180);
      const summary = sanitizeText(raw.summary, 1500, true);
      if (!title && !projectId && !summary) return null;
      const purpose = sanitizeText(raw.purpose, 1000, true);
      const inspiration = sanitizeText(raw.inspiration, 1000, true);
      const ctaLabel = sanitizeText(raw.ctaLabel, 80);
      const techStack = normalizeStringArray(raw.techStack, 20, 60);
      const features = normalizeStringArray(raw.features, 15, 220);
      const challenges = (Array.isArray(raw.challenges) ? raw.challenges : [])
        .map((c) => {
          if (!c || typeof c !== 'object') return null;
          const cTitle = sanitizeText(c.title, 160);
          const problem = sanitizeText(c.problem, 600, true);
          const solution = sanitizeText(c.solution, 600, true);
          if (!cTitle && !problem && !solution) return null;
          return { title: cTitle || 'Challenge', problem, solution };
        })
        .filter(Boolean)
        .slice(0, 10);
      const outcome = sanitizeText(raw.outcome, 1000, true);
      const liveUrl = sanitizeSafeUrl(raw.liveUrl, true, false);
      const githubUrl = sanitizeSafeUrl(raw.githubUrl, false, false);
      return {
        id,
        type: 'project_spotlight',
        ...(projectId ? { projectId } : {}),
        ...(title ? { title } : {}),
        ...(summary ? { summary } : {}),
        ...(ctaLabel ? { ctaLabel } : {}),
        ...(purpose ? { purpose } : {}),
        ...(inspiration ? { inspiration } : {}),
        techStack,
        features,
        challenges,
        ...(outcome ? { outcome } : {}),
        ...(liveUrl ? { liveUrl } : {}),
        ...(githubUrl ? { githubUrl } : {})
      };
    }
    case 'divider': {
      const label = sanitizeText(raw.label, 120);
      return { id, type: 'divider', ...(label ? { label } : {}) };
    }
    default:
      return null;
  }
}

function normalizeBlocks(blocks) {
  if (!Array.isArray(blocks)) return [];
  const out = [];
  for (const b of blocks) {
    const clean = normalizeSingleBlock(b);
    if (clean) out.push(clean);
    if (out.length >= 160) break;
  }
  return out;
}

function parseTableLineCells(line) {
  let row = String(line || '').trim();
  if (row.startsWith('|')) row = row.slice(1);
  if (row.endsWith('|')) row = row.slice(0, -1);
  return row.split('|').map((c) => c.trim());
}

function isTableSeparator(line) {
  const cells = parseTableLineCells(line);
  return cells.length >= 1 && cells.every((c) => /^:?-{2,}:?$/.test(c));
}

function parseLegacyHtmlToBlocks(rawHtml) {
  const blocks = [];
  let src = String(rawHtml || '').replace(/\r\n/g, '\n');
  src = src.replace(/<(script|style|iframe|object|embed|svg|math|form)[^>]*>[\s\S]*?<\/\1>/gi, '');
  src = src.replace(/<!--[\s\S]*?-->/g, '');

  // Tokenize top-level HTML constructs cleanly
  const blockPattern =
    /(<pre\b[^>]*>[\s\S]*?<\/pre>|<h[1-6]\b[^>]*>[\s\S]*?<\/h[1-6]>|<blockquote\b[^>]*>[\s\S]*?<\/blockquote>|<(?:ul|ol)\b[^>]*>[\s\S]*?<\/(?:ul|ol)>|<table\b[^>]*>[\s\S]*?<\/table>|<figure\b[^>]*>[\s\S]*?<\/figure>|<img\b[^>]*\/?>|<hr\b[^>]*\/?>|<p\b[^>]*>[\s\S]*?<\/p>)/gi;

  const pushLeftoverText = (chunk) => {
    const cleaned = htmlInlineToMarkdown(chunk);
    if (!cleaned) return;
    cleaned
      .split(/\n{2,}/)
      .map((part) => part.trim())
      .filter(Boolean)
      .forEach((part) => {
        blocks.push({ id: makeBlockId('para'), type: 'paragraph', tone: 'normal', text: part });
      });
  };

  let lastIdx = 0;
  let m;
  while ((m = blockPattern.exec(src)) !== null) {
    if (m.index > lastIdx) {
      pushLeftoverText(src.slice(lastIdx, m.index));
    }
    const token = m[0];
    lastIdx = m.index + token.length;

    if (/^<pre\b/i.test(token)) {
      const langMatch = token.match(/class=["'][^"']*language-([a-zA-Z0-9_+-]+)/i);
      const innerCode = token
        .replace(/^<pre\b[^>]*>/i, '')
        .replace(/<\/pre>$/i, '')
        .replace(/^<code\b[^>]*>/i, '')
        .replace(/<\/code>$/i, '');
      const cleanCode = decodeBasicEntities(innerCode.replace(/<br\s*\/?>/gi, '\n').replace(/<[^>]+>/g, '')).trimEnd();
      if (cleanCode.trim()) {
        blocks.push({
          id: makeBlockId('code'),
          type: 'code',
          language: (langMatch ? langMatch[1] : 'text').toLowerCase(),
          code: cleanCode,
          showLineNumbers: true
        });
      }
      continue;
    }

    const hMatch = token.match(/^<h([1-6])\b[^>]*>([\s\S]*?)<\/h\1>$/i);
    if (hMatch) {
      const level = Math.min(3, Math.max(1, Number(hMatch[1])));
      const text = htmlInlineToMarkdown(hMatch[2]).replace(/\n+/g, ' ').trim();
      if (text) blocks.push({ id: makeBlockId('hdg'), type: 'heading', level, text });
      continue;
    }

    if (/^<blockquote\b/i.test(token)) {
      const inner = htmlInlineToMarkdown(token.replace(/^<blockquote\b[^>]*>/i, '').replace(/<\/blockquote>$/i, ''));
      if (inner) blocks.push({ id: makeBlockId('qte'), type: 'quote', text: inner });
      continue;
    }

    const listMatch = token.match(/^<(ul|ol)\b[^>]*>([\s\S]*?)<\/\1>$/i);
    if (listMatch) {
      const style = listMatch[1].toLowerCase() === 'ol' ? 'ordered' : 'unordered';
      const items = [];
      const liRe = /<li\b[^>]*>([\s\S]*?)<\/li>/gi;
      let li;
      while ((li = liRe.exec(listMatch[2])) !== null) {
        const txt = htmlInlineToMarkdown(li[1]).replace(/\n+/g, ' ').trim();
        if (txt) items.push({ text: txt, checked: false });
      }
      if (items.length) blocks.push({ id: makeBlockId('lst'), type: 'list', style, items });
      continue;
    }

    if (/^<table\b/i.test(token)) {
      const rowMatches = [];
      const trRe = /<tr\b[^>]*>([\s\S]*?)<\/tr>/gi;
      let tr;
      while ((tr = trRe.exec(token)) !== null) {
        const cells = [];
        const cellRe = /<(th|td)\b[^>]*>([\s\S]*?)<\/\1>/gi;
        let cell;
        while ((cell = cellRe.exec(tr[1])) !== null) {
          cells.push(htmlInlineToMarkdown(cell[2]).replace(/\n+/g, ' ').trim());
        }
        if (cells.length) rowMatches.push({ isHeader: /<th\b/i.test(tr[1]), cells });
      }
      if (rowMatches.length) {
        const headers = rowMatches[0].cells;
        const rows = rowMatches.slice(1).map((r) => r.cells);
        blocks.push({ id: makeBlockId('tbl'), type: 'table', headers, rows });
      }
      continue;
    }

    if (/^<figure\b/i.test(token) || /^<img\b/i.test(token)) {
      const srcMatch = token.match(/\bsrc=["']([^"']+)["']/i);
      const altMatch = token.match(/\balt=["']([^"']*)["']/i);
      const capMatch = token.match(/<figcaption\b[^>]*>([\s\S]*?)<\/figcaption>/i);
      const safeImg = srcMatch ? sanitizeSafeUrl(decodeBasicEntities(srcMatch[1]), true, false) : '';
      if (safeImg) {
        blocks.push({
          id: makeBlockId('img'),
          type: 'image',
          url: safeImg,
          alt: sanitizeText(altMatch ? decodeBasicEntities(altMatch[1]) : '', 220),
          caption: capMatch ? sanitizeText(htmlInlineToMarkdown(capMatch[1]), 300) : '',
          alignment: 'center',
          size: 'large'
        });
      }
      continue;
    }

    if (/^<hr\b/i.test(token)) {
      blocks.push({ id: makeBlockId('div'), type: 'divider' });
      continue;
    }

    if (/^<p\b/i.test(token)) {
      const imgInside = token.match(/<img\b[^>]*>/i);
      if (imgInside) {
        const srcMatch = imgInside[0].match(/\bsrc=["']([^"']+)["']/i);
        const altMatch = imgInside[0].match(/\balt=["']([^"']*)["']/i);
        const safeImg = srcMatch ? sanitizeSafeUrl(decodeBasicEntities(srcMatch[1]), true, false) : '';
        if (safeImg) {
          blocks.push({
            id: makeBlockId('img'),
            type: 'image',
            url: safeImg,
            alt: sanitizeText(altMatch ? decodeBasicEntities(altMatch[1]) : '', 220),
            alignment: 'center',
            size: 'large'
          });
        }
      }
      const txt = htmlInlineToMarkdown(token.replace(/^<p\b[^>]*>/i, '').replace(/<\/p>$/i, ''));
      if (txt) blocks.push({ id: makeBlockId('para'), type: 'paragraph', tone: 'normal', text: txt });
    }
  }

  if (lastIdx < src.length) {
    pushLeftoverText(src.slice(lastIdx));
  }
  return normalizeBlocks(blocks);
}

function migrateLegacyContentToBlocks(rawContent) {
  const raw = String(rawContent || '').replace(/\r\n/g, '\n').trim();
  if (!raw) return [];

  // Detect HTML tags outside fenced code blocks
  const withoutFences = raw.replace(/```[\s\S]*?```/g, '');
  if (/<\/?(?:p|h[1-6]|div|section|article|ul|ol|li|pre|blockquote|table|figure|img|hr)\b[^>]*>/i.test(withoutFences)) {
    const htmlBlocks = parseLegacyHtmlToBlocks(raw);
    if (htmlBlocks.length) return htmlBlocks;
  }

  const lines = raw.split('\n');
  const blocks = [];
  let i = 0;

  while (i < lines.length) {
    const line = lines[i];
    const trimmed = line.trim();
    if (!trimmed) {
      i++;
      continue;
    }

    // Fenced code block
    const fenceMatch = trimmed.match(/^(?:```|~~~)([a-zA-Z0-9_+.-]*)/);
    if (fenceMatch) {
      const lang = (fenceMatch[1] || 'text').toLowerCase();
      const closeToken = trimmed.startsWith('~~~') ? '~~~' : '```';
      const codeLines = [];
      i++;
      while (i < lines.length && !lines[i].trim().startsWith(closeToken)) {
        codeLines.push(lines[i]);
        i++;
      }
      if (i < lines.length) i++;
      const codeStr = codeLines.join('\n').trimEnd();
      if (codeStr.trim()) {
        blocks.push({
          id: makeBlockId('code'),
          type: 'code',
          language: lang || 'text',
          code: codeStr,
          showLineNumbers: true
        });
      }
      continue;
    }

    // Divider
    if (/^(?:---|\*\*\*|___)$/.test(trimmed)) {
      blocks.push({ id: makeBlockId('div'), type: 'divider' });
      i++;
      continue;
    }

    // Headings (#, ##, ###)
    const hMatch = trimmed.match(/^(#{1,6})\s+(.+)$/);
    if (hMatch) {
      const level = Math.min(3, Math.max(1, hMatch[1].length));
      blocks.push({
        id: makeBlockId('hdg'),
        type: 'heading',
        level,
        text: sanitizeText(hMatch[2], 240)
      });
      i++;
      continue;
    }

    // Markdown image alone on a line: ![alt](url)
    const imgMatch = trimmed.match(/^!\[([^\]]*)\]\(([^)\s]+)(?:\s+"([^"]*)")?\)$/);
    if (imgMatch) {
      const safeUrl = sanitizeSafeUrl(imgMatch[2], true, false);
      if (safeUrl) {
        blocks.push({
          id: makeBlockId('img'),
          type: 'image',
          url: safeUrl,
          alt: sanitizeText(imgMatch[1], 220),
          caption: sanitizeText(imgMatch[3] || '', 300),
          alignment: 'center',
          size: 'large'
        });
      }
      i++;
      continue;
    }

    // Callout style > [!NOTE] or **Note:**
    const calloutMdMatch = trimmed.match(/^\*\*(Note|Tip|Important|Warning|Caution):\*\*\s*(.+)$/i);
    if (calloutMdMatch) {
      const kw = calloutMdMatch[1].toLowerCase();
      const variant = kw === 'warning' || kw === 'caution' ? 'warning' : kw === 'important' ? 'important' : kw === 'tip' ? 'tip' : 'info';
      blocks.push({
        id: makeBlockId('cal'),
        type: 'callout',
        variant,
        title: calloutMdMatch[1],
        body: calloutMdMatch[2].trim()
      });
      i++;
      continue;
    }

    // Blockquote
    if (trimmed.startsWith('>')) {
      const qLines = [];
      while (i < lines.length && lines[i].trim().startsWith('>')) {
        qLines.push(lines[i].trim().replace(/^>\s?/, ''));
        i++;
      }
      const qText = qLines.join('\n').trim();
      if (qText) {
        blocks.push({ id: makeBlockId('qte'), type: 'quote', text: qText });
      }
      continue;
    }

    // Table
    if (trimmed.includes('|') && i + 1 < lines.length && isTableSeparator(lines[i + 1])) {
      const headers = parseTableLineCells(trimmed);
      const alignments = parseTableLineCells(lines[i + 1]).map((c) => {
        if (c.startsWith(':') && c.endsWith(':')) return 'center';
        if (c.endsWith(':')) return 'right';
        return 'left';
      });
      i += 2;
      const rows = [];
      while (i < lines.length && lines[i].trim().includes('|')) {
        rows.push(parseTableLineCells(lines[i].trim()));
        i++;
      }
      blocks.push({
        id: makeBlockId('tbl'),
        type: 'table',
        headers,
        rows,
        alignment: alignments
      });
      continue;
    }

    // Lists (unordered / ordered / checklist)
    const checklistMatch = trimmed.match(/^[-*]\s+\[([ xX])\]\s+(.+)$/);
    const ulMatch = trimmed.match(/^[-*]\s+(.+)$/);
    const olMatch = trimmed.match(/^\d+\.\s+(.+)$/);
    if (checklistMatch || ulMatch || olMatch) {
      const style = checklistMatch ? 'checklist' : olMatch ? 'ordered' : 'unordered';
      const items = [];
      while (i < lines.length) {
        const cur = lines[i].trim();
        const chk = cur.match(/^[-*]\s+\[([ xX])\]\s+(.+)$/);
        const ul = cur.match(/^[-*]\s+(.+)$/);
        const ol = cur.match(/^\d+\.\s+(.+)$/);
        if (style === 'checklist' && chk) {
          items.push({ text: chk[2].trim(), checked: chk[1].toLowerCase() === 'x' });
          i++;
        } else if (style === 'unordered' && ul && !chk) {
          items.push({ text: ul[1].trim(), checked: false });
          i++;
        } else if (style === 'ordered' && ol) {
          items.push({ text: ol[1].trim(), checked: false });
          i++;
        } else {
          break;
        }
      }
      if (items.length) {
        blocks.push({ id: makeBlockId('lst'), type: 'list', style, items });
      }
      continue;
    }

    // Paragraph (gather contiguous prose lines)
    const paraLines = [];
    while (i < lines.length) {
      const cur = lines[i].trim();
      if (
        !cur ||
        /^(?:```|~~~)/.test(cur) ||
        /^(?:---|\*\*\*|___)$/.test(cur) ||
        /^#{1,6}\s+/.test(cur) ||
        cur.startsWith('>') ||
        /^[-*]\s+/.test(cur) ||
        /^\d+\.\s+/.test(cur) ||
        /^!\[[^\]]*\]\([^)]+\)$/.test(cur) ||
        (cur.includes('|') && i + 1 < lines.length && isTableSeparator(lines[i + 1]))
      ) {
        break;
      }
      paraLines.push(cur);
      i++;
    }
    if (paraLines.length) {
      blocks.push({
        id: makeBlockId('para'),
        type: 'paragraph',
        tone: 'normal',
        text: paraLines.join('\n')
      });
    }
  }

  return normalizeBlocks(blocks);
}

function compileBlocksToMarkdown(blocks) {
  const norm = normalizeBlocks(blocks);
  if (!norm.length) return '';
  const parts = [];

  for (const b of norm) {
    switch (b.type) {
      case 'heading': {
        parts.push(`${'#'.repeat(b.level || 2)} ${b.text}`);
        break;
      }
      case 'paragraph': {
        parts.push(b.text);
        break;
      }
      case 'list': {
        const lines = [];
        if (b.title) lines.push(`**${b.title}**`);
        b.items.forEach((it, idx) => {
          if (b.style === 'ordered') lines.push(`${idx + 1}. ${it.text}`);
          else if (b.style === 'checklist') lines.push(`- [${it.checked ? 'x' : ' '}] ${it.text}`);
          else lines.push(`- ${it.text}`);
        });
        parts.push(lines.join('\n'));
        break;
      }
      case 'quote': {
        const quoteBody = b.text
          .split('\n')
          .map((l) => `> ${l}`)
          .join('\n');
        const attr = b.attribution ? `\n> — ${b.attribution}${b.role ? `, ${b.role}` : ''}` : '';
        parts.push(`${quoteBody}${attr}`);
        break;
      }
      case 'callout': {
        const label = b.title || b.variant.toUpperCase();
        parts.push(`**${label}:** ${b.body}`);
        break;
      }
      case 'code': {
        const header = b.title ? `**${b.title}**${b.filename ? ` (\`${b.filename}\`)` : ''}\n` : '';
        const fence = `\`\`\`${b.language || ''}\n${b.code}\n\`\`\``;
        parts.push(`${header}${fence}`);
        break;
      }
      case 'image': {
        parts.push(`![${b.alt || ''}](${b.url}${b.caption ? ` "${b.caption}"` : ''})`);
        break;
      }
      case 'video': {
        parts.push(`[${b.title || b.caption || 'Video'}](${b.url})`);
        break;
      }
      case 'attachment': {
        parts.push(`[${b.label}](${b.url})${b.description ? ` — ${b.description}` : ''}`);
        break;
      }
      case 'table': {
        const head = `| ${b.headers.join(' | ')} |`;
        const sep = `| ${b.headers.map(() => '---').join(' | ')} |`;
        const rows = b.rows.map((r) => `| ${r.join(' | ')} |`);
        parts.push([head, sep, ...rows].join('\n'));
        break;
      }
      case 'steps': {
        const lines = [];
        if (b.title) lines.push(`### ${b.title}`);
        b.items.forEach((s, idx) => {
          lines.push(`${idx + 1}. **${s.title}**: ${s.description}`);
        });
        parts.push(lines.join('\n'));
        break;
      }
      case 'faq': {
        const lines = [];
        if (b.title) lines.push(`### ${b.title}`);
        b.items.forEach((q) => {
          lines.push(`**Q: ${q.question}**\n${q.answer}`);
        });
        parts.push(lines.join('\n\n'));
        break;
      }
      case 'link_card': {
        parts.push(`[${b.title}](${b.url})${b.description ? ` — ${b.description}` : ''}`);
        break;
      }
      case 'project_spotlight': {
        const lines = [`### ${b.title}`];
        if (b.summary) lines.push(b.summary);
        if (b.outcome) lines.push(`Outcome: ${b.outcome}`);
        parts.push(lines.join('\n\n'));
        break;
      }
      case 'divider':
        parts.push('---');
        break;
      default:
        break;
    }
  }
  return parts.join('\n\n').slice(0, 60000);
}

function extractPlainExcerptFromBlocks(blocks, maxLen = 220) {
  const norm = normalizeBlocks(blocks);
  const chunks = [];
  for (const b of norm) {
    if (b.type === 'paragraph') chunks.push(b.text);
    else if (b.type === 'callout' && b.body) chunks.push(b.body);
    else if (b.type === 'quote' && b.text) chunks.push(b.text);
    else if (b.type === 'project_spotlight' && b.summary) chunks.push(b.summary);
    if (chunks.join(' ').length >= maxLen) break;
  }
  const plain = chunks
    .join(' ')
    .replace(/\[([^\]]+)\]\([^)]+\)/g, '$1')
    .replace(/[*_`>#~]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
  return plain.slice(0, maxLen);
}

function calculateReadTimeFromBlocks(blocks, fallbackText = '') {
  const norm = normalizeBlocks(blocks);
  if (!norm.length) {
    const words = String(fallbackText || '').trim().split(/\s+/).filter(Boolean).length;
    return Math.max(1, Math.ceil(words / 200));
  }
  let words = 0;
  let codeLines = 0;
  let mediaCount = 0;
  for (const b of norm) {
    if (b.type === 'heading' || b.type === 'paragraph' || b.type === 'quote') {
      words += String(b.text || '').trim().split(/\s+/).filter(Boolean).length;
    } else if (b.type === 'callout') {
      words += String(`${b.title || ''} ${b.body || ''}`).trim().split(/\s+/).filter(Boolean).length;
    } else if (b.type === 'list') {
      words += b.items.reduce((acc, it) => acc + String(it.text || '').split(/\s+/).filter(Boolean).length, 0);
    } else if (b.type === 'code') {
      words += String(`${b.title || ''} ${b.explanation || ''} ${b.noteBefore || ''} ${b.noteAfter || ''}`).split(/\s+/).filter(Boolean).length;
      codeLines += String(b.code || '').split('\n').length;
    } else if (b.type === 'table') {
      words += b.headers.join(' ').split(/\s+/).filter(Boolean).length;
      b.rows.forEach((r) => {
        words += r.join(' ').split(/\s+/).filter(Boolean).length;
      });
    } else if (b.type === 'steps') {
      b.items.forEach((s) => {
        words += `${s.title} ${s.description} ${s.note || ''}`.split(/\s+/).filter(Boolean).length;
      });
    } else if (b.type === 'faq') {
      b.items.forEach((q) => {
        words += `${q.question} ${q.answer}`.split(/\s+/).filter(Boolean).length;
      });
    } else if (b.type === 'project_spotlight') {
      words += `${b.title} ${b.summary || ''} ${b.purpose || ''} ${b.outcome || ''}`.split(/\s+/).filter(Boolean).length;
    } else if (b.type === 'image' || b.type === 'video') {
      mediaCount += 1;
    }
  }
  const minutes = words / 200 + codeLines / 45 + mediaCount * 0.25;
  return Math.max(1, Math.ceil(minutes));
}

function extractTocFromBlocks(blocks) {
  const norm = normalizeBlocks(blocks);
  const headings = [];
  for (const b of norm) {
    if (b.type === 'heading' && (b.level === 2 || b.level === 3 || b.level === 1)) {
      const slugBase = String(b.text || '')
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/^-|-$/g, '') || 'section';
      headings.push({
        level: b.level === 1 ? 2 : b.level,
        text: b.text,
        id: `sec-${slugBase}-${headings.length}`
      });
    } else if (b.type === 'steps' && b.title) {
      const slugBase = String(b.title || '')
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/^-|-$/g, '') || 'steps';
      headings.push({
        level: 2,
        text: b.title,
        id: `sec-${slugBase}-${headings.length}`
      });
    } else if (b.type === 'faq' && b.title) {
      const slugBase = String(b.title || '')
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/^-|-$/g, '') || 'faq';
      headings.push({
        level: 2,
        text: b.title,
        id: `sec-${slugBase}-${headings.length}`
      });
    }
  }
  return headings;
}

module.exports = {
  ALLOWED_BLOCK_TYPES,
  sanitizeText,
  sanitizeSafeUrl,
  extractVideoEmbedInfo,
  normalizeSingleBlock,
  normalizeBlocks,
  migrateLegacyContentToBlocks,
  compileBlocksToMarkdown,
  extractPlainExcerptFromBlocks,
  calculateReadTimeFromBlocks,
  extractTocFromBlocks
};
