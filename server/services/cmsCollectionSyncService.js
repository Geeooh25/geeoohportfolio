const cmsStore = require('./cmsStoreService');
const knowledgeService = require('./knowledgeService');

function isMongoReady() {
  try {
    const mongoose = require('mongoose');
    return Boolean(mongoose.connection && mongoose.connection.readyState === 1);
  } catch (_) {
    return false;
  }
}

function getModel(name) {
  if (!isMongoReady()) return null;
  try {
    return require(`../models/${name}`);
  } catch (_) {
    return null;
  }
}

function escapeRegExp(val) {
  return String(val || '').replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function invalidateCaches() {
  try {
    knowledgeService.invalidateKnowledgeCache();
  } catch (_) {}
}

function isObjectIdLike(val) {
  return /^[a-f0-9]{24}$/i.test(String(val || '').trim());
}

// =========================================================================
// NATURAL KEYS
// =========================================================================
function skillKey(s) {
  return String(s?.name || s?.title || s?._id || '').trim().toLowerCase();
}

function experienceKey(e) {
  return `${String(e?.type || 'work').trim().toLowerCase()}::${String(e?.title || '').trim().toLowerCase()}::${String(e?.organization || '').trim().toLowerCase()}`;
}

function testimonialKey(t) {
  return `${String(t?.name || '').trim().toLowerCase()}::${String(t?.company || t?._id || '').trim().toLowerCase()}`;
}

// =========================================================================
// MONGO FIND HELPERS
// =========================================================================
async function findMongoSkillDoc(target, extraNames = []) {
  const Skill = getModel('Skill');
  if (!Skill || typeof Skill.findOne !== 'function') return null;
  const cleanTarget = String(target || '').trim();
  const names = Array.from(new Set([...(Array.isArray(extraNames) ? extraNames : [extraNames])].map((x) => String(x || '').trim()).filter(Boolean)));
  const orClauses = [];
  if (isObjectIdLike(cleanTarget)) orClauses.push({ _id: cleanTarget });
  if (cleanTarget) {
    orClauses.push({ cmsId: cleanTarget });
    orClauses.push({ name: new RegExp(`^${escapeRegExp(cleanTarget)}$`, 'i') });
  }
  for (const n of names) {
    orClauses.push({ name: n });
    orClauses.push({ name: new RegExp(`^${escapeRegExp(n)}$`, 'i') });
    orClauses.push({ title: new RegExp(`^${escapeRegExp(n)}$`, 'i') });
  }
  if (!orClauses.length) return null;
  try {
    return await Skill.findOne({ $or: orClauses }).lean();
  } catch (_) {
    return null;
  }
}

async function findMongoExperienceDoc(target, extraInfo = {}) {
  const Experience = getModel('Experience');
  if (!Experience || typeof Experience.findOne !== 'function') return null;
  const cleanTarget = String(target || '').trim();
  const orClauses = [];
  if (isObjectIdLike(cleanTarget)) orClauses.push({ _id: cleanTarget });
  if (cleanTarget) {
    orClauses.push({ cmsId: cleanTarget });
  }
  const title = String(extraInfo?.title || '').trim();
  const org = String(extraInfo?.organization || '').trim();
  if (title && org) {
    orClauses.push({
      title: new RegExp(`^${escapeRegExp(title)}$`, 'i'),
      organization: new RegExp(`^${escapeRegExp(org)}$`, 'i')
    });
    orClauses.push({
      role: new RegExp(`^${escapeRegExp(title)}$`, 'i'),
      company: new RegExp(`^${escapeRegExp(org)}$`, 'i')
    });
  } else if (title) {
    orClauses.push({ title: new RegExp(`^${escapeRegExp(title)}$`, 'i') });
  }
  if (!orClauses.length) return null;
  try {
    return await Experience.findOne({ $or: orClauses }).lean();
  } catch (_) {
    return null;
  }
}

async function findMongoTestimonialDoc(target, extraInfo = {}) {
  const Testimonial = getModel('Testimonial');
  if (!Testimonial || typeof Testimonial.findOne !== 'function') return null;
  const cleanTarget = String(target || '').trim();
  const orClauses = [];
  if (isObjectIdLike(cleanTarget)) orClauses.push({ _id: cleanTarget });
  if (cleanTarget) {
    orClauses.push({ cmsId: cleanTarget });
  }
  const name = String(extraInfo?.name || '').trim();
  const company = String(extraInfo?.company || '').trim();
  const quote = String(extraInfo?.quote || '').trim();
  if (name && company) {
    orClauses.push({
      name: new RegExp(`^${escapeRegExp(name)}$`, 'i'),
      company: new RegExp(`^${escapeRegExp(company)}$`, 'i')
    });
  } else if (name && quote) {
    orClauses.push({
      name: new RegExp(`^${escapeRegExp(name)}$`, 'i'),
      quote
    });
  } else if (name) {
    orClauses.push({ name: new RegExp(`^${escapeRegExp(name)}$`, 'i') });
  }
  if (!orClauses.length) return null;
  try {
    return await Testimonial.findOne({ $or: orClauses }).lean();
  } catch (_) {
    return null;
  }
}

// =========================================================================
// MONGO UPSERT & DELETE HELPERS
// =========================================================================
async function upsertMongoSkill(skill, previousName = '') {
  const Skill = getModel('Skill');
  if (!Skill || !skill) return null;
  const cleanDoc = { ...skill, cmsId: String(skill._id || '') };
  delete cleanDoc._id;
  delete cleanDoc.__v;
  delete cleanDoc.createdAt;
  try {
    const existing = await findMongoSkillDoc(skill._id, [skill.name, previousName].filter(Boolean));
    if (existing && existing._id && typeof Skill.findByIdAndUpdate === 'function') {
      return await Skill.findByIdAndUpdate(existing._id, { $set: cleanDoc }, { new: true }).lean();
    }
    if (typeof Skill.create === 'function') {
      return await Skill.create(cleanDoc);
    }
  } catch (err) {
    console.warn('[cmsCollectionSyncService] Mongo skill upsert skipped:', err?.message || err);
  }
  return null;
}

async function deleteMongoSkill(target, existingItem = null) {
  const Skill = getModel('Skill');
  if (!Skill || typeof Skill.deleteMany !== 'function') return { deletedCount: 0, doc: null };
  const extraNames = existingItem?.name ? [existingItem.name] : [];
  const mongoExisting = await findMongoSkillDoc(target, extraNames);
  const orClauses = [];
  if (isObjectIdLike(target)) orClauses.push({ _id: target });
  if (mongoExisting?._id) orClauses.push({ _id: mongoExisting._id });
  if (target) orClauses.push({ cmsId: String(target) });
  if (existingItem?.name) {
    orClauses.push({ name: existingItem.name });
    orClauses.push({ name: new RegExp(`^${escapeRegExp(existingItem.name)}$`, 'i') });
  }
  if (!orClauses.length) return { deletedCount: 0, doc: null };
  try {
    const res = await Skill.deleteMany({ $or: orClauses });
    return { deletedCount: Number(res?.deletedCount || 0), doc: mongoExisting };
  } catch (err) {
    console.warn('[cmsCollectionSyncService] Mongo skill delete skipped:', err?.message || err);
    return { deletedCount: 0, doc: mongoExisting };
  }
}

async function upsertMongoExperience(exp, previousInfo = null) {
  const Experience = getModel('Experience');
  if (!Experience || !exp) return null;
  const cleanDoc = { ...exp, cmsId: String(exp._id || '') };
  delete cleanDoc._id;
  delete cleanDoc.__v;
  delete cleanDoc.createdAt;
  try {
    let existing = await findMongoExperienceDoc(exp._id, exp);
    if (!existing && previousInfo) {
      existing = await findMongoExperienceDoc(exp._id, previousInfo);
    }
    if (existing && existing._id && typeof Experience.findByIdAndUpdate === 'function') {
      return await Experience.findByIdAndUpdate(existing._id, { $set: cleanDoc }, { new: true }).lean();
    }
    if (typeof Experience.create === 'function') {
      return await Experience.create(cleanDoc);
    }
  } catch (err) {
    console.warn('[cmsCollectionSyncService] Mongo experience upsert skipped:', err?.message || err);
  }
  return null;
}

async function deleteMongoExperience(target, existingItem = null) {
  const Experience = getModel('Experience');
  if (!Experience || typeof Experience.deleteMany !== 'function') return { deletedCount: 0, doc: null };
  const mongoExisting = await findMongoExperienceDoc(target, existingItem || {});
  const orClauses = [];
  if (isObjectIdLike(target)) orClauses.push({ _id: target });
  if (mongoExisting?._id) orClauses.push({ _id: mongoExisting._id });
  if (target) orClauses.push({ cmsId: String(target) });
  if (existingItem?.title && existingItem?.organization) {
    orClauses.push({ title: existingItem.title, organization: existingItem.organization });
  }
  if (!orClauses.length) return { deletedCount: 0, doc: null };
  try {
    const res = await Experience.deleteMany({ $or: orClauses });
    return { deletedCount: Number(res?.deletedCount || 0), doc: mongoExisting };
  } catch (err) {
    console.warn('[cmsCollectionSyncService] Mongo experience delete skipped:', err?.message || err);
    return { deletedCount: 0, doc: mongoExisting };
  }
}

async function upsertMongoTestimonial(tm, previousInfo = null) {
  const Testimonial = getModel('Testimonial');
  if (!Testimonial || !tm) return null;
  const cleanDoc = { ...tm, cmsId: String(tm._id || '') };
  delete cleanDoc._id;
  delete cleanDoc.__v;
  delete cleanDoc.createdAt;
  try {
    let existing = await findMongoTestimonialDoc(tm._id, tm);
    if (!existing && previousInfo) {
      existing = await findMongoTestimonialDoc(tm._id, previousInfo);
    }
    if (existing && existing._id && typeof Testimonial.findByIdAndUpdate === 'function') {
      return await Testimonial.findByIdAndUpdate(existing._id, { $set: cleanDoc }, { new: true }).lean();
    }
    if (typeof Testimonial.create === 'function') {
      return await Testimonial.create(cleanDoc);
    }
  } catch (err) {
    console.warn('[cmsCollectionSyncService] Mongo testimonial upsert skipped:', err?.message || err);
  }
  return null;
}

async function deleteMongoTestimonial(target, existingItem = null) {
  const Testimonial = getModel('Testimonial');
  if (!Testimonial || typeof Testimonial.deleteMany !== 'function') return { deletedCount: 0, doc: null };
  const mongoExisting = await findMongoTestimonialDoc(target, existingItem || {});
  const orClauses = [];
  if (isObjectIdLike(target)) orClauses.push({ _id: target });
  if (mongoExisting?._id) orClauses.push({ _id: mongoExisting._id });
  if (target) {
    orClauses.push({ cmsId: String(target) });
    orClauses.push({ id: String(target) });
  }
  if (existingItem?.name && existingItem?.company) {
    orClauses.push({
      name: new RegExp(`^${escapeRegExp(existingItem.name)}$`, 'i'),
      company: new RegExp(`^${escapeRegExp(existingItem.company)}$`, 'i')
    });
  }
  if (existingItem?.name && existingItem?.quote) {
    orClauses.push({
      name: new RegExp(`^${escapeRegExp(existingItem.name)}$`, 'i'),
      quote: existingItem.quote
    });
  }
  if (!orClauses.length) return { deletedCount: 0, doc: null };
  try {
    const res = await Testimonial.deleteMany({ $or: orClauses });
    return { deletedCount: Number(res?.deletedCount || 0), doc: mongoExisting };
  } catch (err) {
    console.warn('[cmsCollectionSyncService] Mongo testimonial delete skipped:', err?.message || err);
    return { deletedCount: 0, doc: mongoExisting };
  }
}

// =========================================================================
// ADMIN HYDRATION (Pull Mongo-only docs into JSON store safely)
// =========================================================================
async function syncMongoSkillsIntoStore() {
  const Skill = getModel('Skill');
  if (!Skill || typeof Skill.find !== 'function') return;
  try {
    const mongoDocs = await Skill.find({}).lean();
    if (!Array.isArray(mongoDocs) || !mongoDocs.length) return;
    const existingJson = cmsStore.listSkills({ includeHidden: true });
    for (const raw of mongoDocs) {
      const norm = cmsStore.normalizeStoredSkill(raw);
      if (!norm) continue;
      const idx = cmsStore.findSkillIndex(existingJson, norm._id);
      const nameIdx = idx === -1 ? cmsStore.findSkillIndex(existingJson, norm.name) : idx;
      if (nameIdx === -1) {
        const added = cmsStore.upsertSyncedSkill(norm);
        if (added) existingJson.push(added);
      }
    }
  } catch (err) {
    console.warn('[cmsCollectionSyncService] Skill sync skipped:', err?.message || err);
  }
}

async function syncMongoExperiencesIntoStore() {
  const Experience = getModel('Experience');
  if (!Experience || typeof Experience.find !== 'function') return;
  try {
    const mongoDocs = await Experience.find({}).lean();
    if (!Array.isArray(mongoDocs) || !mongoDocs.length) return;
    const existingJson = cmsStore.listExperiences({ includeHidden: true });
    for (const raw of mongoDocs) {
      const norm = cmsStore.normalizeStoredExperience(raw);
      if (!norm) continue;
      let idx = cmsStore.findExperienceIndex(existingJson, norm._id);
      if (idx === -1) {
        const nk = experienceKey(norm);
        idx = existingJson.findIndex((e) => experienceKey(e) === nk);
      }
      if (idx === -1) {
        const added = cmsStore.upsertSyncedExperience(norm);
        if (added) existingJson.push(added);
      }
    }
  } catch (err) {
    console.warn('[cmsCollectionSyncService] Experience sync skipped:', err?.message || err);
  }
}

async function syncMongoTestimonialsIntoStore() {
  const Testimonial = getModel('Testimonial');
  if (!Testimonial || typeof Testimonial.find !== 'function') return;
  try {
    const mongoDocs = await Testimonial.find({}).lean();
    if (!Array.isArray(mongoDocs) || !mongoDocs.length) return;
    const existingJson = cmsStore.listTestimonials({ includeHidden: true });
    for (const raw of mongoDocs) {
      const norm = cmsStore.normalizeStoredTestimonial(raw);
      if (!norm) continue;
      if (cmsStore.isTestimonialDeleted(norm, raw)) continue;
      let idx = cmsStore.findTestimonialIndex(existingJson, norm._id);
      if (idx === -1) {
        const nk = testimonialKey(norm);
        idx = existingJson.findIndex((t) => testimonialKey(t) === nk);
      }
      if (idx === -1) {
        const added = cmsStore.upsertSyncedTestimonial(norm);
        if (added) existingJson.push(added);
      }
    }
  } catch (err) {
    console.warn('[cmsCollectionSyncService] Testimonial sync skipped:', err?.message || err);
  }
}

// =========================================================================
// PUBLIC + ADMIN READS (JSON Store Authoritative on Conflicts)
// =========================================================================
async function listAdminSkills() {
  await syncMongoSkillsIntoStore();
  return cmsStore.listSkills({ includeHidden: true });
}

async function listPublicSkills() {
  const jsonAll = cmsStore.listSkills({ includeHidden: true });
  const merged = new Map();
  const seenIds = new Set();
  jsonAll.forEach((s) => {
    merged.set(skillKey(s), s);
    seenIds.add(String(s._id || ''));
  });

  const Skill = getModel('Skill');
  if (Skill && typeof Skill.find === 'function') {
    try {
      const mongoDocs = await Skill.find({}).lean();
      if (Array.isArray(mongoDocs)) {
        mongoDocs.forEach((raw, idx) => {
          const norm = cmsStore.normalizeStoredSkill(raw, idx);
          if (!norm) return;
          const k = skillKey(norm);
          const idMatch = seenIds.has(String(norm._id)) || (raw.cmsId && seenIds.has(String(raw.cmsId)));
          if (!merged.has(k) && !idMatch) {
            merged.set(k, norm);
          }
        });
      }
    } catch (err) {
      console.warn('[cmsCollectionSyncService] Public skill Mongo read fallback:', err?.message || err);
    }
  }

  return Array.from(merged.values())
    .filter((s) => cmsStore.isSkillVisible(s))
    .sort((a, b) => (a.order ?? 999) - (b.order ?? 999) || b.level - a.level);
}

async function createSkill(input = {}, actor = null) {
  const created = cmsStore.createSkill(input, actor);
  await upsertMongoSkill(created);
  invalidateCaches();
  return created;
}

async function updateSkill(id, patch = {}, actor = null) {
  const existing = cmsStore.getSkillById(id);
  let updated = cmsStore.updateSkill(id, patch, actor);
  if (!updated && isMongoReady()) {
    const mongoDoc = await findMongoSkillDoc(id);
    if (mongoDoc) {
      const synced = cmsStore.upsertSyncedSkill(mongoDoc);
      if (synced) updated = cmsStore.updateSkill(synced._id, patch, actor);
    }
  }
  if (!updated) return null;
  await upsertMongoSkill(updated, existing?.name || '');
  invalidateCaches();
  return updated;
}

async function deleteSkill(id, actor = null) {
  const existing = cmsStore.getSkillById(id);
  const removed = cmsStore.deleteSkill(id, actor);
  const mongoOutcome = await deleteMongoSkill(id, existing || removed);
  if (!removed && mongoOutcome.deletedCount === 0) return null;
  let result = removed;
  if (!result && mongoOutcome.doc) {
    result = cmsStore.normalizeStoredSkill(mongoOutcome.doc) || { _id: String(mongoOutcome.doc._id || id), name: mongoOutcome.doc.name || 'Skill' };
    cmsStore.recordActivity({ actor, action: 'delete', resourceType: 'skill', resourceId: result._id, summary: `Deleted skill "${result.name}"` });
  }
  invalidateCaches();
  return result;
}

async function reorderSkills(orderedIds = [], actor = null) {
  await syncMongoSkillsIntoStore();
  const reordered = cmsStore.reorderSkills(orderedIds, actor);
  const Skill = getModel('Skill');
  if (Skill && typeof Skill.findByIdAndUpdate === 'function') {
    for (const sk of reordered) {
      try {
        const existing = await findMongoSkillDoc(sk._id, [sk.name]);
        if (existing?._id) {
          await Skill.findByIdAndUpdate(existing._id, { $set: { order: sk.order } });
        }
      } catch (_) {}
    }
  }
  invalidateCaches();
  return reordered;
}

async function listAdminExperiences() {
  await syncMongoExperiencesIntoStore();
  return cmsStore.listExperiences({ includeHidden: true });
}

async function listPublicExperiences() {
  const jsonAll = cmsStore.listExperiences({ includeHidden: true });
  const merged = new Map();
  const seenIds = new Set();
  jsonAll.forEach((e) => {
    merged.set(experienceKey(e), e);
    seenIds.add(String(e._id || ''));
  });

  const Experience = getModel('Experience');
  if (Experience && typeof Experience.find === 'function') {
    try {
      const mongoDocs = await Experience.find({}).lean();
      if (Array.isArray(mongoDocs)) {
        mongoDocs.forEach((raw, idx) => {
          const norm = cmsStore.normalizeStoredExperience(raw, idx);
          if (!norm) return;
          const k = experienceKey(norm);
          const idMatch = seenIds.has(String(norm._id)) || (raw.cmsId && seenIds.has(String(raw.cmsId)));
          if (!merged.has(k) && !idMatch) {
            merged.set(k, norm);
          }
        });
      }
    } catch (err) {
      console.warn('[cmsCollectionSyncService] Public experience Mongo read fallback:', err?.message || err);
    }
  }

  return Array.from(merged.values())
    .filter((e) => cmsStore.isExperienceVisible(e))
    .sort((a, b) => (a.order ?? 999) - (b.order ?? 999) || new Date(b.startDate || 0).getTime() - new Date(a.startDate || 0).getTime());
}

async function createExperience(input = {}, actor = null) {
  const created = cmsStore.createExperience(input, actor);
  await upsertMongoExperience(created);
  invalidateCaches();
  return created;
}

async function updateExperience(id, patch = {}, actor = null) {
  const existing = cmsStore.getExperienceById(id);
  let updated = cmsStore.updateExperience(id, patch, actor);
  if (!updated && isMongoReady()) {
    const mongoDoc = await findMongoExperienceDoc(id);
    if (mongoDoc) {
      const synced = cmsStore.upsertSyncedExperience(mongoDoc);
      if (synced) updated = cmsStore.updateExperience(synced._id, patch, actor);
    }
  }
  if (!updated) return null;
  await upsertMongoExperience(updated, existing);
  invalidateCaches();
  return updated;
}

async function deleteExperience(id, actor = null) {
  const existing = cmsStore.getExperienceById(id);
  const removed = cmsStore.deleteExperience(id, actor);
  const mongoOutcome = await deleteMongoExperience(id, existing || removed);
  if (!removed && mongoOutcome.deletedCount === 0) return null;
  let result = removed;
  if (!result && mongoOutcome.doc) {
    result = cmsStore.normalizeStoredExperience(mongoOutcome.doc) || { _id: String(mongoOutcome.doc._id || id), title: mongoOutcome.doc.title || 'Experience' };
    cmsStore.recordActivity({ actor, action: 'delete', resourceType: 'experience', resourceId: result._id, summary: `Deleted experience "${result.title}"` });
  }
  invalidateCaches();
  return result;
}

async function reorderExperiences(orderedIds = [], actor = null) {
  await syncMongoExperiencesIntoStore();
  const reordered = cmsStore.reorderExperiences(orderedIds, actor);
  const Experience = getModel('Experience');
  if (Experience && typeof Experience.findByIdAndUpdate === 'function') {
    for (const exp of reordered) {
      try {
        const existing = await findMongoExperienceDoc(exp._id, exp);
        if (existing?._id) {
          await Experience.findByIdAndUpdate(existing._id, { $set: { order: exp.order } });
        }
      } catch (_) {}
    }
  }
  invalidateCaches();
  return reordered;
}

async function listAdminTestimonials() {
  await syncMongoTestimonialsIntoStore();
  return cmsStore.listTestimonials({ includeHidden: true });
}

async function listPublicTestimonials() {
  const jsonAll = cmsStore.listTestimonials({ includeHidden: true });
  const merged = new Map();
  const seenIds = new Set();
  jsonAll.forEach((t) => {
    merged.set(testimonialKey(t), t);
    seenIds.add(String(t._id || ''));
  });

  const Testimonial = getModel('Testimonial');
  if (Testimonial && typeof Testimonial.find === 'function') {
    try {
      const mongoDocs = await Testimonial.find({}).lean();
      if (Array.isArray(mongoDocs)) {
        mongoDocs.forEach((raw, idx) => {
          const norm = cmsStore.normalizeStoredTestimonial(raw, idx);
          if (!norm) return;
          if (cmsStore.isTestimonialDeleted(norm, raw)) return;
          const k = testimonialKey(norm);
          const idMatch = seenIds.has(String(norm._id)) || (raw.cmsId && seenIds.has(String(raw.cmsId)));
          if (!merged.has(k) && !idMatch) {
            merged.set(k, norm);
          }
        });
      }
    } catch (err) {
      console.warn('[cmsCollectionSyncService] Public testimonial Mongo read fallback:', err?.message || err);
    }
  }

  return Array.from(merged.values())
    .filter((t) => !cmsStore.isTestimonialDeleted(t) && cmsStore.isTestimonialVisible(t))
    .sort((a, b) => (a.order ?? 999) - (b.order ?? 999) || new Date(b.createdAt || 0).getTime() - new Date(a.createdAt || 0).getTime());
}

async function createTestimonial(input = {}, actor = null) {
  const created = cmsStore.createTestimonial(input, actor);
  await upsertMongoTestimonial(created);
  invalidateCaches();
  return created;
}

async function updateTestimonial(id, patch = {}, actor = null) {
  const existing = cmsStore.getTestimonialById(id);
  let updated = cmsStore.updateTestimonial(id, patch, actor);
  if (!updated && isMongoReady()) {
    const mongoDoc = await findMongoTestimonialDoc(id);
    if (mongoDoc) {
      const synced = cmsStore.upsertSyncedTestimonial(mongoDoc);
      if (synced) updated = cmsStore.updateTestimonial(synced._id, patch, actor);
    }
  }
  if (!updated) return null;
  await upsertMongoTestimonial(updated, existing);
  invalidateCaches();
  return updated;
}

async function deleteTestimonial(id, actor = null) {
  const existing = cmsStore.getTestimonialById(id);
  const removed = cmsStore.deleteTestimonial(id, actor);
  const mongoOutcome = await deleteMongoTestimonial(id, existing || removed);
  if (removed || existing || mongoOutcome.doc || mongoOutcome.deletedCount > 0) {
    cmsStore.markTestimonialDeleted(id, existing || removed || mongoOutcome.doc);
  }
  if (!removed && mongoOutcome.deletedCount === 0) return null;
  let result = removed;
  if (!result && mongoOutcome.doc) {
    result = cmsStore.normalizeStoredTestimonial(mongoOutcome.doc) || { _id: String(mongoOutcome.doc._id || id), name: mongoOutcome.doc.name || 'Testimonial' };
    cmsStore.recordActivity({ actor, action: 'delete', resourceType: 'testimonial', resourceId: result._id, summary: `Deleted testimonial from ${result.name}` });
  }
  invalidateCaches();
  return result;
}

async function reorderTestimonials(orderedIds = [], actor = null) {
  await syncMongoTestimonialsIntoStore();
  const reordered = cmsStore.reorderTestimonials(orderedIds, actor);
  const Testimonial = getModel('Testimonial');
  if (Testimonial && typeof Testimonial.findByIdAndUpdate === 'function') {
    for (const tm of reordered) {
      try {
        const existing = await findMongoTestimonialDoc(tm._id, tm);
        if (existing?._id) {
          await Testimonial.findByIdAndUpdate(existing._id, { $set: { order: tm.order } });
        }
      } catch (_) {}
    }
  }
  invalidateCaches();
  return reordered;
}

module.exports = {
  isMongoReady,
  listAdminSkills,
  listPublicSkills,
  createSkill,
  updateSkill,
  deleteSkill,
  reorderSkills,
  listAdminExperiences,
  listPublicExperiences,
  createExperience,
  updateExperience,
  deleteExperience,
  reorderExperiences,
  listAdminTestimonials,
  listPublicTestimonials,
  createTestimonial,
  updateTestimonial,
  deleteTestimonial,
  reorderTestimonials,
  syncMongoSkillsIntoStore,
  syncMongoExperiencesIntoStore,
  syncMongoTestimonialsIntoStore
};
