const crypto = require('crypto');
const cmsStore = require('./cmsStoreService');
const projectSyncService = require('./projectSyncService');
const knowledgeService = require('./knowledgeService');

function isMongoReady() {
  try {
    const mongoose = require('mongoose');
    return Boolean(mongoose.connection && mongoose.connection.readyState === 1);
  } catch (_) {
    return false;
  }
}

function getBlogModel() {
  if (!isMongoReady()) return null;
  try {
    return require('../models/Blog');
  } catch (_) {
    return null;
  }
}

function escapeRegExp(val) {
  return String(val || '').replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function invalidateBlogCaches() {
  try {
    knowledgeService.invalidateKnowledgeCache();
  } catch (_) {}
}

async function findMongoBlogDoc(target, extraSlugs = []) {
  const Blog = getBlogModel();
  if (!Blog || typeof Blog.findOne !== 'function') return null;

  const cleanTarget = String(target || '').trim();
  const slugCandidates = Array.from(
    new Set([cleanTarget, ...(Array.isArray(extraSlugs) ? extraSlugs : [])].map((s) => String(s || '').trim()).filter(Boolean))
  );
  if (!slugCandidates.length && !cleanTarget) return null;

  const orClauses = [];
  if (cleanTarget && /^[a-f0-9]{24}$/i.test(cleanTarget)) {
    orClauses.push({ _id: cleanTarget });
  }
  for (const s of slugCandidates) {
    orClauses.push({ slug: s });
    orClauses.push({ slug: new RegExp(`^${escapeRegExp(s)}$`, 'i') });
    orClauses.push({ previousSlugs: s });
  }
  if (!orClauses.length) return null;

  try {
    return await Blog.findOne({ $or: orClauses }).lean();
  } catch (_) {
    return null;
  }
}

async function upsertMongoBlog(blog, oldSlugs = []) {
  const Blog = getBlogModel();
  if (!Blog || !blog) return null;

  const slugKeys = Array.from(
    new Set(
      [
        blog.slug,
        ...(Array.isArray(blog.previousSlugs) ? blog.previousSlugs : []),
        ...(Array.isArray(oldSlugs) ? oldSlugs : [])
      ]
        .map((s) => String(s || '').trim())
        .filter(Boolean)
    )
  );

  const cleanDoc = { ...blog };
  delete cleanDoc._id;
  delete cleanDoc.__v;
  delete cleanDoc.liked;
  delete cleanDoc.commentsCount;
  delete cleanDoc.createdAt;
  cleanDoc.published = cmsStore.isBlogPublished(cleanDoc);

  try {
    const existing = await findMongoBlogDoc(blog._id, slugKeys);
    if (existing && existing._id && typeof Blog.findByIdAndUpdate === 'function') {
      return await Blog.findByIdAndUpdate(existing._id, { $set: cleanDoc }, { new: true }).lean();
    }
    if (typeof Blog.create === 'function') {
      return await Blog.create(cleanDoc);
    }
  } catch (err) {
    console.warn('[blogSyncService] Mongo upsert skipped:', err?.message || err);
  }
  return null;
}

async function deleteMongoBlog(target, extraSlugs = []) {
  const Blog = getBlogModel();
  if (!Blog || typeof Blog.deleteMany !== 'function') return { deletedCount: 0, doc: null };

  const cleanTarget = String(target || '').trim();
  const slugKeys = Array.from(
    new Set([cleanTarget, ...(Array.isArray(extraSlugs) ? extraSlugs : [])].map((s) => String(s || '').trim()).filter(Boolean))
  );

  const existing = await findMongoBlogDoc(cleanTarget, slugKeys);
  const orClauses = [];
  if (cleanTarget && /^[a-f0-9]{24}$/i.test(cleanTarget)) {
    orClauses.push({ _id: cleanTarget });
  }
  if (existing && existing._id) {
    orClauses.push({ _id: existing._id });
  }
  for (const s of slugKeys) {
    orClauses.push({ slug: s });
    orClauses.push({ slug: new RegExp(`^${escapeRegExp(s)}$`, 'i') });
  }
  if (!orClauses.length) return { deletedCount: 0, doc: null };

  try {
    const res = await Blog.deleteMany({ $or: orClauses });
    return { deletedCount: Number(res?.deletedCount || 0), doc: existing };
  } catch (err) {
    console.warn('[blogSyncService] Mongo delete skipped:', err?.message || err);
    return { deletedCount: 0, doc: existing };
  }
}

async function syncMongoDocsIntoStore() {
  const Blog = getBlogModel();
  if (!Blog || typeof Blog.find !== 'function') return;
  try {
    const mongoDocs = await Blog.find({}).lean();
    if (!Array.isArray(mongoDocs) || !mongoDocs.length) return;
    const existingJson = cmsStore.listBlogs({ includeDrafts: true, page: 1, limit: 1000 }).blogs || [];
    for (const raw of mongoDocs) {
      const norm = cmsStore.normalizeStoredBlog(raw);
      if (!norm) continue;
      const idx = cmsStore.findBlogIndex(existingJson, norm._id);
      const slugIdx = idx === -1 ? cmsStore.findBlogIndex(existingJson, norm.slug) : idx;
      if (slugIdx === -1) {
        const added = cmsStore.upsertSyncedBlog(norm);
        if (added) existingJson.push(added);
      }
    }
  } catch (err) {
    console.warn('[blogSyncService] Mongo sync skipped:', err?.message || err);
  }
}

async function getBlogStats() {
  await syncMongoDocsIntoStore();
  return cmsStore.getBlogStats();
}

async function listAdminBlogs({ status, category, search, page = 1, limit = 50 } = {}) {
  await syncMongoDocsIntoStore();
  const data = cmsStore.listBlogs({
    includeDrafts: true,
    category,
    search,
    page: 1,
    limit: 500
  });
  let items = data.blogs || [];
  if (status && status !== 'all') {
    const sLow = String(status).trim().toLowerCase();
    items = items.filter((b) => String(b.status || '').toLowerCase() === sLow);
  }
  const total = items.length;
  const safeLimit = Math.max(1, Math.min(200, Number(limit) || 50));
  const safePage = Math.max(1, Number(page) || 1);
  const start = (safePage - 1) * safeLimit;
  return {
    blogs: items.slice(start, start + safeLimit),
    total,
    page: safePage,
    pages: Math.max(1, Math.ceil(total / safeLimit))
  };
}

async function listPublicBlogs({ category, tag, search, featured, page = 1, limit = 20, visitorHash = '' } = {}) {
  const store = cmsStore.loadStore();
  const mergedBySlug = new Map();
  (store.blogs || []).forEach((b, idx) => {
    const norm = cmsStore.normalizeStoredBlog(b, idx);
    if (norm) mergedBySlug.set(String(norm.slug || norm._id).toLowerCase(), cmsStore.decorateBlog(store, norm, visitorHash));
  });

  const Blog = getBlogModel();
  if (Blog && typeof Blog.find === 'function') {
    try {
      const mongoDocs = await Blog.find({}).lean();
      if (Array.isArray(mongoDocs)) {
        mongoDocs.forEach((raw, idx) => {
          const norm = cmsStore.normalizeStoredBlog(raw, idx);
          if (!norm) return;
          const key = String(norm.slug || norm._id).toLowerCase();
          if (!mergedBySlug.has(key)) {
            mergedBySlug.set(key, {
              ...norm,
              liked: false,
              commentsCount: (norm.comments || []).filter((c) => c && c.approved !== false).length
            });
          }
        });
      }
    } catch (err) {
      console.warn('[blogSyncService] Public Mongo fallback:', err?.message || err);
    }
  }

  let items = Array.from(mergedBySlug.values()).filter((b) => cmsStore.isBlogPublished(b));
  if (typeof featured === 'boolean') {
    items = items.filter((b) => Boolean(b.featured) === featured);
  }
  if (category && category !== 'all') {
    const cLow = String(category).toLowerCase();
    items = items.filter((b) => String(b.category || '').toLowerCase() === cLow);
  }
  if (tag) {
    const tLow = String(tag).toLowerCase();
    items = items.filter((b) => (Array.isArray(b.tags) ? b.tags : []).some((x) => String(x).toLowerCase() === tLow));
  }
  if (search) {
    const q = String(search).toLowerCase().trim();
    items = items.filter(
      (b) =>
        (b.title || '').toLowerCase().includes(q) ||
        (b.subtitle || '').toLowerCase().includes(q) ||
        (b.excerpt || '').toLowerCase().includes(q) ||
        (b.category || '').toLowerCase().includes(q) ||
        (Array.isArray(b.tags) ? b.tags : []).some((x) => String(x).toLowerCase().includes(q))
    );
  }
  items.sort((a, b) => new Date(b.publishedAt || b.createdAt || 0).getTime() - new Date(a.publishedAt || a.createdAt || 0).getTime());

  const total = items.length;
  const safeLimit = Math.max(1, Math.min(100, Number(limit) || 20));
  const safePage = Math.max(1, Number(page) || 1);
  const start = (safePage - 1) * safeLimit;
  return {
    blogs: items.slice(start, start + safeLimit),
    total,
    page: safePage,
    pages: Math.max(1, Math.ceil(total / safeLimit))
  };
}

async function getAdminBlog(idOrSlug) {
  let blog = cmsStore.getBlogBySlugOrId(idOrSlug, { includeDrafts: true });
  if (!blog && isMongoReady()) {
    const mongoDoc = await findMongoBlogDoc(idOrSlug);
    if (mongoDoc) {
      blog = cmsStore.upsertSyncedBlog(mongoDoc);
    }
  }
  return blog;
}

async function getPublicBlog(slugOrId, { incrementViews = false, visitorHash = '' } = {}) {
  // Check JSON store (including drafts/scheduled) first so unpublished articles are never bypassed by stale Mongo docs
  const jsonAny = cmsStore.getBlogBySlugOrId(slugOrId, { includeDrafts: true, incrementViews: false, visitorHash });
  if (jsonAny) {
    if (!cmsStore.isBlogPublished(jsonAny)) return null;
    const blog = incrementViews
      ? cmsStore.getBlogBySlugOrId(slugOrId, { includeDrafts: false, incrementViews: true, visitorHash })
      : jsonAny;
    if (incrementViews && blog && isMongoReady()) {
      upsertMongoBlog(blog).catch(() => {});
    }
    return blog;
  }

  const Blog = getBlogModel();
  if (!Blog) return null;
  const mongoDoc = await findMongoBlogDoc(slugOrId);
  if (!mongoDoc) return null;
  const norm = cmsStore.normalizeStoredBlog(mongoDoc);
  if (!norm || !cmsStore.isBlogPublished(norm)) return null;
  if (incrementViews) {
    const nextViews = Number(norm.views || 0) + 1;
    norm.views = nextViews;
    if (mongoDoc._id && typeof Blog.findByIdAndUpdate === 'function') {
      Blog.findByIdAndUpdate(mongoDoc._id, { $set: { views: nextViews } }).catch(() => {});
    }
  }
  const comments = Array.isArray(norm.comments) ? norm.comments : [];
  return {
    ...norm,
    liked: false,
    commentsCount: comments.filter((c) => c && c.approved !== false).length
  };
}

async function resolveBlogRelations(blog, { visitorHash = '' } = {}) {
  if (!blog || typeof blog !== 'object') {
    return { relatedProjectsData: [], relatedArticlesData: [] };
  }

  const projectRefs = new Set(Array.isArray(blog.relatedProjects) ? blog.relatedProjects.map(String) : []);
  const articleRefs = new Set(Array.isArray(blog.relatedArticles) ? blog.relatedArticles.map(String) : []);

  if (Array.isArray(blog.blocks)) {
    for (const blk of blog.blocks) {
      if (!blk || typeof blk !== 'object') continue;
      if (blk.type === 'related_projects' && Array.isArray(blk.projectIds)) {
        blk.projectIds.forEach((id) => projectRefs.add(String(id)));
      } else if (blk.type === 'project_spotlight' && blk.projectId) {
        projectRefs.add(String(blk.projectId));
      } else if (blk.type === 'related_articles' && Array.isArray(blk.articleIds)) {
        blk.articleIds.forEach((id) => articleRefs.add(String(id)));
      }
    }
  }

  let relatedProjectsData = [];
  if (projectRefs.size > 0) {
    try {
      const publicProjects = await projectSyncService.listPublicProjects();
      relatedProjectsData = publicProjects
        .filter((p) => projectRefs.has(String(p._id)) || projectRefs.has(String(p.slug)))
        .slice(0, 8)
        .map((p) => {
          const heroImg =
            (Array.isArray(p.images) ? p.images.find((i) => i && i.isHero)?.url || p.images[0]?.url : '') ||
            p.heroImage ||
            `/og-image/project/${encodeURIComponent(p.slug)}.svg`;
          return {
            _id: p._id,
            slug: p.slug,
            title: p.title,
            description: p.purpose || p.description || '',
            category: p.category || 'fullstack',
            technologies: Array.isArray(p.technologies) ? p.technologies.slice(0, 6) : [],
            links: p.links || {},
            heroImage: heroImg,
            timeline: typeof p.timeline === 'object' ? (p.timeline?.duration || '') : (p.timeline || '')
          };
        });
    } catch (_) {}
  }

  let relatedArticlesData = [];
  if (articleRefs.size > 0) {
    try {
      const allPub = (await listPublicBlogs({ limit: 80, visitorHash })).blogs || [];
      relatedArticlesData = allPub
        .filter((b) => String(b._id) !== String(blog._id) && (articleRefs.has(String(b._id)) || articleRefs.has(String(b.slug))))
        .slice(0, 8)
        .map((b) => ({
          _id: b._id,
          slug: b.slug,
          title: b.title,
          subtitle: b.subtitle || '',
          excerpt: b.excerpt || '',
          category: b.category || 'engineering',
          coverImage: b.coverImage || `/og-image/blog/${encodeURIComponent(b.slug)}.svg`,
          coverImageAlt: b.coverImageAlt || b.title,
          readTime: Number(b.readTime || 2),
          publishedAt: b.publishedAt || b.createdAt,
          likes: Number(b.likes || 0),
          views: Number(b.views || 0)
        }));
    } catch (_) {}
  }

  return { relatedProjectsData, relatedArticlesData };
}

async function createBlog(input = {}, actor = null) {
  const created = cmsStore.createBlog(input, actor);
  await upsertMongoBlog(created);
  invalidateBlogCaches();
  return created;
}

async function updateBlog(idOrSlug, patch = {}, actor = null) {
  const existing = cmsStore.getBlogBySlugOrId(idOrSlug, { includeDrafts: true });
  let updated = cmsStore.updateBlog(idOrSlug, patch, actor);

  if (!updated && isMongoReady()) {
    const mongoDoc = await findMongoBlogDoc(idOrSlug);
    if (mongoDoc) {
      const synced = cmsStore.upsertSyncedBlog(mongoDoc);
      if (synced) {
        updated = cmsStore.updateBlog(synced._id, patch, actor);
      }
    }
  }
  if (!updated) return null;

  const oldSlugs = existing?.slug && existing.slug !== updated.slug ? [existing.slug] : [];
  await upsertMongoBlog(updated, oldSlugs);
  invalidateBlogCaches();
  return updated;
}

async function deleteBlog(idOrSlug, actor = null) {
  const existingJson = cmsStore.getBlogBySlugOrId(idOrSlug, { includeDrafts: true });
  const extraSlugs = existingJson
    ? [existingJson.slug, ...(Array.isArray(existingJson.previousSlugs) ? existingJson.previousSlugs : [])].filter(Boolean)
    : [];

  const removed = cmsStore.deleteBlog(idOrSlug, actor);
  const mongoOutcome = await deleteMongoBlog(idOrSlug, extraSlugs);

  if (!removed && mongoOutcome.deletedCount === 0) {
    return null;
  }

  let result = removed;
  if (!result && mongoOutcome.doc) {
    const norm = cmsStore.normalizeStoredBlog(mongoOutcome.doc);
    result = norm || { _id: String(mongoOutcome.doc._id || idOrSlug), title: mongoDocTitle(mongoOutcome.doc), slug: mongoOutcome.doc.slug || String(idOrSlug) };
    cmsStore.recordActivity({
      actor,
      action: 'delete',
      resourceType: 'blog',
      resourceId: result._id,
      summary: `Deleted blog post "${result.title}"`
    });
  }

  invalidateBlogCaches();
  return result;
}

function mongoDocTitle(doc) {
  return doc?.title || 'Blog Post';
}

async function toggleBlogLike(idOrSlug, visitorHash, desiredAction = 'toggle') {
  const result = cmsStore.toggleBlogLike(idOrSlug, visitorHash, desiredAction);
  if (result) {
    const b = cmsStore.getBlogBySlugOrId(idOrSlug, { includeDrafts: true });
    if (b && isMongoReady()) upsertMongoBlog(b).catch(() => {});
    return result;
  }

  const Blog = getBlogModel();
  if (!Blog) return null;
  const mongoDoc = await findMongoBlogDoc(idOrSlug);
  const norm = mongoDoc ? cmsStore.normalizeStoredBlog(mongoDoc) : null;
  if (!norm || !cmsStore.isBlogPublished(norm)) return null;
  const nextLikes = desiredAction === 'unlike' ? Math.max(0, Number(mongoDoc.likes || 0) - 1) : Number(mongoDoc.likes || 0) + 1;
  await Blog.findByIdAndUpdate(mongoDoc._id, { $set: { likes: nextLikes } }).catch(() => {});
  return { blogId: String(mongoDoc._id), slug: norm.slug, likes: nextLikes, liked: desiredAction !== 'unlike' };
}

async function addBlogComment(idOrSlug, body = {}) {
  const comment = cmsStore.addBlogComment(idOrSlug, body);
  if (comment) {
    const b = cmsStore.getBlogBySlugOrId(idOrSlug, { includeDrafts: true });
    if (b && isMongoReady()) upsertMongoBlog(b).catch(() => {});
    return comment;
  }

  const Blog = getBlogModel();
  if (!Blog) return null;
  const mongoDoc = await findMongoBlogDoc(idOrSlug);
  const norm = mongoDoc ? cmsStore.normalizeStoredBlog(mongoDoc) : null;
  if (!norm || !cmsStore.isBlogPublished(norm)) return null;
  const cleanName = String(body.name || '').trim().slice(0, 80);
  const cleanEmail = String(body.email || '').trim().toLowerCase().slice(0, 140);
  const cleanContent = String(body.content || '').trim().slice(0, 2000);
  if (cleanName.length < 2) throw new Error('Please enter your name (at least 2 characters).');
  if (cleanContent.length < 2) throw new Error('Comment content cannot be empty.');
  const mongoComment = {
    _id: 'cmt_' + Date.now() + '_' + crypto.randomBytes(3).toString('hex'),
    name: cleanName,
    email: cleanEmail,
    content: cleanContent,
    approved: true,
    createdAt: new Date().toISOString()
  };
  await Blog.findByIdAndUpdate(mongoDoc._id, { $push: { comments: { $each: [mongoComment], $position: 0 } } }).catch(() => {});
  return mongoComment;
}

async function moderateBlogComment(blogIdOrSlug, commentId, action, actor = null) {
  await syncMongoDocsIntoStore();
  const result = cmsStore.moderateBlogComment(blogIdOrSlug, commentId, action, actor);
  if (!result) return null;
  const b = cmsStore.getBlogBySlugOrId(blogIdOrSlug, { includeDrafts: true });
  if (b && isMongoReady()) upsertMongoBlog(b).catch(() => {});
  return result;
}

async function resetBlogLikes(idOrSlug, actor = null) {
  await syncMongoDocsIntoStore();
  const blog = cmsStore.resetBlogLikes(idOrSlug, actor);
  if (!blog) return null;
  if (isMongoReady()) upsertMongoBlog(blog).catch(() => {});
  return blog;
}

module.exports = {
  isMongoReady,
  getBlogStats,
  listAdminBlogs,
  listPublicBlogs,
  getAdminBlog,
  getPublicBlog,
  resolveBlogRelations,
  createBlog,
  updateBlog,
  deleteBlog,
  toggleBlogLike,
  addBlogComment,
  moderateBlogComment,
  resetBlogLikes,
  syncMongoDocsIntoStore
};
