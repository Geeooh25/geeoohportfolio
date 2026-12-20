const cmsStore = require('./cmsStoreService');
const knowledgeService = require('./knowledgeService');
const { parseBooleanFlag } = require('../utils/maintenanceUtils');

function isMongoReady() {
  try {
    const mongoose = require('mongoose');
    return Boolean(mongoose.connection && mongoose.connection.readyState === 1);
  } catch (_) {
    return false;
  }
}

function getProjectModel() {
  if (!isMongoReady()) return null;
  try {
    return require('../models/Project');
  } catch (_) {
    return null;
  }
}

function escapeRegExp(val) {
  return String(val || '').replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function invalidateProjectCaches() {
  try {
    knowledgeService.invalidateKnowledgeCache();
  } catch (_) {}
}

async function findMongoProjectDoc(target, extraSlugs = []) {
  const Project = getProjectModel();
  if (!Project || typeof Project.findOne !== 'function') return null;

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
    return await Project.findOne({ $or: orClauses }).lean();
  } catch (_) {
    return null;
  }
}

async function upsertMongoProject(project, oldSlugs = []) {
  const Project = getProjectModel();
  if (!Project || !project) return null;

  const slugKeys = Array.from(
    new Set(
      [
        project.slug,
        ...(Array.isArray(project.previousSlugs) ? project.previousSlugs : []),
        ...(Array.isArray(oldSlugs) ? oldSlugs : [])
      ]
        .map((s) => String(s || '').trim())
        .filter(Boolean)
    )
  );

  const cleanDoc = { ...project };
  delete cleanDoc._id;
  delete cleanDoc.__v;
  delete cleanDoc.missingFields;
  delete cleanDoc.completenessScore;
  delete cleanDoc.createdAt;
  cleanDoc.published = cleanDoc.status === 'published';
  cleanDoc.featured = parseBooleanFlag(cleanDoc.featured, false);

  try {
    const existing = await findMongoProjectDoc(project._id, slugKeys);
    if (existing && existing._id && typeof Project.findByIdAndUpdate === 'function') {
      return await Project.findByIdAndUpdate(existing._id, { $set: cleanDoc }, { new: true }).lean();
    }
    if (typeof Project.create === 'function') {
      return await Project.create(cleanDoc);
    }
  } catch (err) {
    console.warn('[projectSyncService] Mongo upsert skipped:', err?.message || err);
  }
  return null;
}

async function deleteMongoProject(target, extraSlugs = []) {
  const Project = getProjectModel();
  if (!Project || typeof Project.deleteMany !== 'function') return { deletedCount: 0, doc: null };

  const cleanTarget = String(target || '').trim();
  const slugKeys = Array.from(
    new Set([cleanTarget, ...(Array.isArray(extraSlugs) ? extraSlugs : [])].map((s) => String(s || '').trim()).filter(Boolean))
  );

  const existing = await findMongoProjectDoc(cleanTarget, slugKeys);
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
    const res = await Project.deleteMany({ $or: orClauses });
    return { deletedCount: Number(res?.deletedCount || 0), doc: existing };
  } catch (err) {
    console.warn('[projectSyncService] Mongo delete skipped:', err?.message || err);
    return { deletedCount: 0, doc: existing };
  }
}

async function syncMongoDocsIntoStore() {
  const Project = getProjectModel();
  if (!Project || typeof Project.find !== 'function') return;
  try {
    const mongoDocs = await Project.find({}).lean();
    if (!Array.isArray(mongoDocs) || !mongoDocs.length) return;
    const existingJson = cmsStore.listProjects({ includeDrafts: true });
    for (const raw of mongoDocs) {
      const norm = cmsStore.normalizeStoredProject(raw);
      if (!norm) continue;
      const existsIdx = cmsStore.findProjectIndex(existingJson, norm._id);
      const slugIdx = existsIdx === -1 ? cmsStore.findProjectIndex(existingJson, norm.slug) : existsIdx;
      if (slugIdx === -1) {
        const added = cmsStore.upsertSyncedProject(norm);
        if (added) existingJson.push(added);
      }
    }
  } catch (err) {
    console.warn('[projectSyncService] Mongo sync skipped:', err?.message || err);
  }
}

async function listAdminProjects({ category } = {}) {
  await syncMongoDocsIntoStore();
  return cmsStore.listProjects({ includeDrafts: true, category });
}

async function listPublicProjects({ category, featured } = {}) {
  const jsonAll = cmsStore.listProjects({ includeDrafts: true });
  const mergedBySlug = new Map();
  jsonAll.forEach((p) => {
    mergedBySlug.set(String(p.slug || p._id).toLowerCase(), p);
  });

  const Project = getProjectModel();
  if (Project && typeof Project.find === 'function') {
    try {
      const mongoDocs = await Project.find({}).lean();
      if (Array.isArray(mongoDocs)) {
        mongoDocs.forEach((raw, idx) => {
          const norm = cmsStore.normalizeStoredProject(raw, idx);
          if (!norm) return;
          const key = String(norm.slug || norm._id).toLowerCase();
          // JSON store is always kept authoritative on conflicts so edits/unpublishes/unfeatures never revert
          if (!mergedBySlug.has(key)) {
            mergedBySlug.set(key, cmsStore.decorateProject(norm));
          }
        });
      }
    } catch (err) {
      console.warn('[projectSyncService] Public Mongo read fallback:', err?.message || err);
    }
  }

  let items = Array.from(mergedBySlug.values()).filter((p) => cmsStore.isProjectPublished(p));
  if (category && category !== 'all') {
    const cLow = String(category).toLowerCase();
    items = items.filter((p) => String(p.category || '').toLowerCase() === cLow);
  }
  if (typeof featured === 'boolean') {
    items = items.filter((p) => parseBooleanFlag(p.featured, false) === featured);
  }
  items.sort(
    (a, b) =>
      (a.order ?? 999) - (b.order ?? 999) ||
      new Date(b.createdAt || 0).getTime() - new Date(a.createdAt || 0).getTime()
  );
  return items;
}

async function getAdminProject(idOrSlug) {
  let project = cmsStore.getProjectBySlugOrId(idOrSlug, { includeDrafts: true });
  if (!project && isMongoReady()) {
    const mongoDoc = await findMongoProjectDoc(idOrSlug);
    if (mongoDoc) {
      project = cmsStore.upsertSyncedProject(mongoDoc);
    }
  }
  return project;
}

async function getPublicProject(slugOrId, { incrementViews = false } = {}) {
  // Check JSON store (including drafts) first so unpublished/archived status is never bypassed by stale Mongo data
  const jsonAny = cmsStore.getProjectBySlugOrId(slugOrId, { includeDrafts: true });
  if (jsonAny) {
    if (!cmsStore.isProjectPublished(jsonAny)) return null;
    const project = incrementViews
      ? cmsStore.getProjectBySlugOrId(slugOrId, { includeDrafts: false, incrementViews: true })
      : jsonAny;
    if (incrementViews && project && isMongoReady()) {
      upsertMongoProject(project).catch(() => {});
    }
    return project;
  }

  const Project = getProjectModel();
  if (!Project) return null;
  const mongoDoc = await findMongoProjectDoc(slugOrId);
  if (!mongoDoc) return null;
  const norm = cmsStore.normalizeStoredProject(mongoDoc);
  if (!norm || !cmsStore.isProjectPublished(norm)) return null;
  if (incrementViews) {
    const nextViews = Number(norm.stats?.views || 0) + 1;
    norm.stats = { ...(norm.stats || { stars: 0, forks: 0, views: 0 }), views: nextViews };
    if (mongoDoc._id && typeof Project.findByIdAndUpdate === 'function') {
      Project.findByIdAndUpdate(mongoDoc._id, { $set: { 'stats.views': nextViews } }).catch(() => {});
    }
  }
  return cmsStore.decorateProject(norm);
}

async function createProject(input = {}, actor = null) {
  const created = cmsStore.createProject(input, actor);
  await upsertMongoProject(created);
  invalidateProjectCaches();
  return created;
}

async function updateProject(idOrSlug, patch = {}, actor = null) {
  const existing = cmsStore.getProjectBySlugOrId(idOrSlug, { includeDrafts: true });
  let updated = cmsStore.updateProject(idOrSlug, patch, actor);

  if (!updated && isMongoReady()) {
    const mongoDoc = await findMongoProjectDoc(idOrSlug);
    if (mongoDoc) {
      const synced = cmsStore.upsertSyncedProject(mongoDoc);
      if (synced) {
        updated = cmsStore.updateProject(synced._id, patch, actor);
      }
    }
  }
  if (!updated) return null;

  const oldSlugs = existing?.slug && existing.slug !== updated.slug ? [existing.slug] : [];
  await upsertMongoProject(updated, oldSlugs);
  invalidateProjectCaches();
  return updated;
}

async function deleteProject(idOrSlug, actor = null) {
  const existingJson = cmsStore.getProjectBySlugOrId(idOrSlug, { includeDrafts: true });
  const extraSlugs = existingJson
    ? [existingJson.slug, ...(Array.isArray(existingJson.previousSlugs) ? existingJson.previousSlugs : [])].filter(Boolean)
    : [];

  const removed = cmsStore.deleteProject(idOrSlug, actor);
  const mongoOutcome = await deleteMongoProject(idOrSlug, extraSlugs);

  if (!removed && mongoOutcome.deletedCount === 0) {
    return null;
  }

  let result = removed;
  if (!result && mongoOutcome.doc) {
    const norm = cmsStore.normalizeStoredProject(mongoOutcome.doc);
    result = norm || { _id: String(mongoOutcome.doc._id || idOrSlug), title: mongoOutcome.doc.title || 'Project', slug: mongoOutcome.doc.slug || String(idOrSlug) };
    cmsStore.recordActivity({
      actor,
      action: 'delete',
      resourceType: 'project',
      resourceId: result._id,
      summary: `Deleted project "${result.title}"`
    });
  }

  invalidateProjectCaches();
  return result;
}

async function reorderProjects(orderedIds = [], actor = null) {
  await syncMongoDocsIntoStore();
  const reordered = cmsStore.reorderProjects(orderedIds, actor);

  const Project = getProjectModel();
  if (Project && typeof Project.findOneAndUpdate === 'function') {
    for (const proj of reordered) {
      try {
        const slugList = [proj.slug, ...(Array.isArray(proj.previousSlugs) ? proj.previousSlugs : [])].filter(Boolean);
        const existing = await findMongoProjectDoc(proj._id, slugList);
        if (existing && existing._id) {
          await Project.findByIdAndUpdate(existing._id, { $set: { order: proj.order } });
        }
      } catch (_) {}
    }
  }

  invalidateProjectCaches();
  return reordered;
}

module.exports = {
  isMongoReady,
  listAdminProjects,
  listPublicProjects,
  getAdminProject,
  getPublicProject,
  createProject,
  updateProject,
  deleteProject,
  reorderProjects,
  syncMongoDocsIntoStore
};
