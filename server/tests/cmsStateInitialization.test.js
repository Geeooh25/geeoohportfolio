const assert = require('assert');
const fs = require('fs');
const path = require('path');
const EventEmitter = require('events');

const SERVER_DIR = path.resolve(__dirname, '..');
const DATA_DIR = path.resolve(SERVER_DIR, '../data');
const CMS_FILE = path.join(DATA_DIR, 'cms-data.json');
const originalCmsBackup = fs.existsSync(CMS_FILE) ? fs.readFileSync(CMS_FILE, 'utf8') : null;

const CMS_INIT_ENV_KEY = 'CMS_FORCE_JSON_INIT';
const CMS_INIT_ENV_VALUE = 'replace_cms_state_from_json_once';

const mongoDocs = new Map();
const capturedMonitoringErrors = [];
let txMode = 'unsupported'; // 'replica_set' | 'unsupported'
let failOnDocId = null;
let failOnAttemptCount = null;
let writeAttemptCounter = 0;

const realMongoose = require('mongoose');
const CmsStateSchemaModule = require(path.join(SERVER_DIR, 'models/CmsState.js'));
assert(CmsStateSchemaModule, 'CmsState Mongoose model must load cleanly');
assert.strictEqual(CmsStateSchemaModule.collection.collectionName, 'cms_state');

const mockConnection = new EventEmitter();
mockConnection.readyState = 1;

function clone(obj) {
  return JSON.parse(JSON.stringify(obj));
}

function createMockSession() {
  let txSnapshot = null;
  return {
    async withTransaction(fn) {
      if (txMode === 'unsupported') {
        const err = new Error('Transaction numbers are only allowed on a replica set member or mongos');
        err.code = 20;
        err.codeName = 'IllegalOperation';
        throw err;
      }
      txSnapshot = new Map(Array.from(mongoDocs.entries()).map(([k, v]) => [k, clone(v)]));
      try {
        await fn();
      } catch (err) {
        mongoDocs.clear();
        for (const [k, v] of txSnapshot.entries()) mongoDocs.set(k, v);
        throw err;
      }
    },
    async endSession() {}
  };
}

const mockOtherModel = {
  find() {
    return {
      sort: () => ({ limit: () => ({ lean: async () => [] }) }),
      lean: async () => []
    };
  },
  findOneAndUpdate() {
    const p = Promise.resolve(null);
    p.lean = () => p;
    return p;
  },
  async replaceOne() {
    return { matchedCount: 0, modifiedCount: 0 };
  },
  async deleteOne() {
    return { deletedCount: 0 };
  }
};

const mockCmsStateModel = {
  find(query = {}) {
    const ids = query?._id?.$in;
    const rows = Array.from(mongoDocs.values())
      .filter((doc) => !ids || ids.includes(doc._id))
      .map((doc) => clone(doc));
    return { lean: async () => rows };
  },
  findOneAndUpdate(filter, update, options = {}) {
    const run = async () => {
      writeAttemptCounter += 1;
      const id = filter._id;
      if (failOnDocId && id === failOnDocId) {
        throw new Error(`Simulated Mongo write error on ${id}`);
      }
      if (failOnAttemptCount && writeAttemptCounter === failOnAttemptCount) {
        throw new Error(`Simulated Mongo write failure at attempt #${writeAttemptCounter}`);
      }
      let doc = mongoDocs.has(id) ? clone(mongoDocs.get(id)) : null;
      const isNew = !doc;
      if (!doc && !options.upsert) return null;
      if (!doc) doc = { _id: id };

      if (isNew && update.$setOnInsert) {
        Object.assign(doc, clone(update.$setOnInsert));
      }
      if (update.$set) {
        Object.assign(doc, clone(update.$set));
      }
      mongoDocs.set(id, clone(doc));
      return clone(doc);
    };
    const p = run();
    p.lean = () => p;
    return p;
  },
  async replaceOne(filter, replacement, options = {}) {
    const id = filter._id;
    if (!mongoDocs.has(id) && !options.upsert) return { matchedCount: 0, modifiedCount: 0 };
    mongoDocs.set(id, clone(replacement));
    return { matchedCount: 1, modifiedCount: 1 };
  },
  async deleteOne(filter) {
    const existed = mongoDocs.delete(filter._id);
    return { deletedCount: existed ? 1 : 0 };
  }
};

const mongoosePath = require.resolve('mongoose');
require.cache[mongoosePath] = {
  id: mongoosePath,
  filename: mongoosePath,
  loaded: true,
  exports: {
    Schema: realMongoose.Schema,
    models: { CmsState: mockCmsStateModel },
    model: (name) => (name === 'CmsState' ? mockCmsStateModel : mockOtherModel),
    connection: mockConnection,
    startSession: async () => createMockSession()
  }
};

const cmsStatePath = require.resolve(path.join(SERVER_DIR, 'models/CmsState.js'));
require.cache[cmsStatePath] = {
  id: cmsStatePath,
  filename: cmsStatePath,
  loaded: true,
  exports: mockCmsStateModel
};

// Stub monitoringService so initialization-failure captures are recorded in memory without writing data/monitoring-data.json
const monitoringPath = require.resolve(path.join(SERVER_DIR, 'services/monitoringService.js'));
require.cache[monitoringPath] = {
  id: monitoringPath,
  filename: monitoringPath,
  loaded: true,
  exports: {
    captureError: (input = {}) => {
      capturedMonitoringErrors.push(clone(input));
      return input;
    }
  }
};

const cmsStore = require(path.join(SERVER_DIR, 'services/cmsStoreService.js'));

const SEVEN_DOC_IDS = [
  'cms_settings_v1',
  'cms_themes_v1',
  'cms_users_v1',
  'cms_newsletter_v1',
  'cms_media_catalog_v1',
  'cms_activity_v1',
  'cms_markers_likes_v1'
];

function seedRemotePreExistingDocs(label = 'EXISTING_REMOTE') {
  mongoDocs.clear();
  mongoDocs.set('cms_settings_v1', {
    _id: 'cms_settings_v1',
    domain: 'settings',
    version: 1,
    revision: 4,
    data: { settings: { siteName: `${label}_SITE`, accentColor: 'blue', defaultTheme: 'light', maintenance: { enabled: true } } },
    updatedAt: '2026-12-28T00:00:00.000Z'
  });
  mongoDocs.set('cms_themes_v1', {
    _id: 'cms_themes_v1',
    domain: 'themes',
    version: 1,
    revision: 2,
    data: { themes: [{ _id: 'thm_blue', slug: 'blue', name: 'Ocean Blue', isBuiltIn: true, isDefault: true, isActive: true, tokens: { primary: '#3B82F6' } }] },
    updatedAt: '2026-12-28T00:00:00.000Z'
  });
  mongoDocs.set('cms_users_v1', {
    _id: 'cms_users_v1',
    domain: 'users',
    version: 1,
    revision: 3,
    data: { users: [{ _id: 'usr_old', email: 'old-prod@example.com', name: 'Old Prod', role: 'editor', active: true }], deletedUsersHistory: [] },
    updatedAt: '2026-12-28T00:00:00.000Z'
  });
  mongoDocs.set('cms_newsletter_v1', {
    _id: 'cms_newsletter_v1',
    domain: 'newsletter',
    version: 1,
    revision: 2,
    data: { newsletterSubscribers: [{ _id: 'sub_old', email: 'old-sub@example.com', status: 'active' }], newsletterCampaigns: [] },
    updatedAt: '2026-12-28T00:00:00.000Z'
  });
  mongoDocs.set('cms_media_catalog_v1', {
    _id: 'cms_media_catalog_v1',
    domain: 'media_catalog',
    version: 1,
    revision: 2,
    data: { mediaAssets: [{ _id: 'med_old', filename: 'old.png', url: '/uploads/old.png', category: 'general' }] },
    updatedAt: '2026-12-28T00:00:00.000Z'
  });
  mongoDocs.set('cms_activity_v1', {
    _id: 'cms_activity_v1',
    domain: 'activity',
    version: 1,
    revision: 5,
    data: { activityLogs: [{ _id: 'act_old', action: 'legacy', summary: 'Legacy log' }] },
    updatedAt: '2026-12-28T00:00:00.000Z'
  });
  mongoDocs.set('cms_markers_likes_v1', {
    _id: 'cms_markers_likes_v1',
    domain: 'markers_likes',
    version: 1,
    revision: 2,
    data: { deletedTestimonialMarkers: { ids: ['tm_old'], keys: [] }, blogLikes: { blog_old: { v1: { createdAt: '2026-12-28T00:00:00.000Z' } } } },
    updatedAt: '2026-12-28T00:00:00.000Z'
  });
}

async function runTests() {
  assert(originalCmsBackup, 'Test requires repository data/cms-data.json fixture');
  const localJson = JSON.parse(originalCmsBackup);

  try {
    // 1. Without opt-in (or with wrong opt-in value), existing MongoDB documents remain untouched
    delete process.env[CMS_INIT_ENV_KEY];
    seedRemotePreExistingDocs('PROTECTED');
    cmsStore.resetInMemoryCacheForTests();
    const resNoOptIn = await cmsStore.hydrateFromMongoIfAvailable();
    assert.strictEqual(resNoOptIn.hydrated, true);
    assert.strictEqual(resNoOptIn.initialized, false);
    assert.strictEqual(mongoDocs.get('cms_settings_v1').data.settings.siteName, 'PROTECTED_SITE');
    assert.strictEqual(mongoDocs.get('cms_users_v1').data.users[0].email, 'old-prod@example.com');
    assert.strictEqual(cmsStore.getSettings({ isAdmin: true }).siteName, 'PROTECTED_SITE');

    // Wrong opt-in value ('true') must NOT replace MongoDB
    process.env[CMS_INIT_ENV_KEY] = 'true';
    cmsStore.resetInMemoryCacheForTests();
    const resWrongOptIn = await cmsStore.hydrateFromMongoIfAvailable();
    assert.strictEqual(resWrongOptIn.initialized, false);
    assert.strictEqual(mongoDocs.get('cms_settings_v1').data.settings.siteName, 'PROTECTED_SITE');
    delete process.env[CMS_INIT_ENV_KEY];
    console.log('PASS [1] Existing MongoDB documents remain untouched without exact opt-in');

    // Restore authoritative local JSON fixture before validation/init failure tests
    fs.writeFileSync(CMS_FILE, originalCmsBackup, 'utf8');

    // 2. Invalid / missing JSON or invalid slice aborts without partial replacement
    seedRemotePreExistingDocs('VALIDATED');
    const beforeSnapshot = clone(Object.fromEntries(mongoDocs.entries()));
    capturedMonitoringErrors.length = 0;

    // 2a. Invalid JSON syntax
    fs.writeFileSync(CMS_FILE, '{ not valid json', 'utf8');
    process.env[CMS_INIT_ENV_KEY] = CMS_INIT_ENV_VALUE;
    cmsStore.resetInMemoryCacheForTests();
    await assert.rejects(
      () => cmsStore.hydrateFromMongoIfAvailable(),
      (err) => err && err.isCmsInitFailure === true && /invalid JSON/i.test(err.message)
    );
    assert.deepStrictEqual(Object.fromEntries(mongoDocs.entries()), beforeSnapshot, 'No partial DB writes on invalid JSON');
    assert(capturedMonitoringErrors.length >= 1, 'Init validation failure should report error to monitoringService');

    // 2b. Invalid domain slice (empty themes array)
    const badSliceJson = JSON.parse(originalCmsBackup);
    badSliceJson.themes = [];
    fs.writeFileSync(CMS_FILE, JSON.stringify(badSliceJson), 'utf8');
    cmsStore.resetInMemoryCacheForTests();
    await assert.rejects(
      () => cmsStore.hydrateFromMongoIfAvailable(),
      (err) => err && err.isCmsInitFailure === true && /themes/i.test(err.message)
    );
    assert.deepStrictEqual(Object.fromEntries(mongoDocs.entries()), beforeSnapshot, 'No partial DB writes on invalid domain slice');

    // 2c. Missing file
    fs.unlinkSync(CMS_FILE);
    cmsStore.resetInMemoryCacheForTests();
    await assert.rejects(
      () => cmsStore.hydrateFromMongoIfAvailable(),
      (err) => err && err.isCmsInitFailure === true && /not found/i.test(err.message)
    );
    assert.deepStrictEqual(Object.fromEntries(mongoDocs.entries()), beforeSnapshot, 'No partial DB writes when cms-data.json missing');

    // Restore valid local JSON
    fs.writeFileSync(CMS_FILE, originalCmsBackup, 'utf8');
    delete process.env[CMS_INIT_ENV_KEY];
    console.log('PASS [2] Missing/invalid JSON and invalid domain slices abort with zero DB writes');

    // 3. Failure mid-initialization leaves NO mixed seven-domain state (both staged rollback AND transaction paths)
    // 3a. Staged fallback rollback when transactions unsupported
    txMode = 'unsupported';
    seedRemotePreExistingDocs('ROLLBACK_STAGED');
    mongoDocs.delete('cms_markers_likes_v1'); // Also verify deleting a newly inserted doc vs restoring existing ones
    const preStagedState = clone(Object.fromEntries(mongoDocs.entries()));
    failOnDocId = 'cms_media_catalog_v1'; // Fail on 5th domain after 1..4 already wrote
    process.env[CMS_INIT_ENV_KEY] = CMS_INIT_ENV_VALUE;
    cmsStore.resetInMemoryCacheForTests();
    await assert.rejects(
      () => cmsStore.hydrateFromMongoIfAvailable(),
      (err) => err && err.isCmsInitFailure === true && /rolled back/i.test(err.message)
    );
    failOnDocId = null;
    assert.deepStrictEqual(Object.fromEntries(mongoDocs.entries()), preStagedState, 'Staged rollback must restore all pre-existing docs identically');

    // 3b. Replica-set transaction abort path
    txMode = 'replica_set';
    seedRemotePreExistingDocs('ROLLBACK_TX');
    const preTxState = clone(Object.fromEntries(mongoDocs.entries()));
    failOnDocId = 'cms_newsletter_v1';
    cmsStore.resetInMemoryCacheForTests();
    await assert.rejects(
      () => cmsStore.hydrateFromMongoIfAvailable(),
      (err) => err && err.isCmsInitFailure === true && /transaction failed/i.test(err.message)
    );
    failOnDocId = null;
    assert.deepStrictEqual(Object.fromEntries(mongoDocs.entries()), preTxState, 'Transaction failure must roll back atomically');
    delete process.env[CMS_INIT_ENV_KEY];
    console.log('PASS [3] Mid-initialization failures (staged rollback & transaction) leave zero mixed state');

    // 4. Disconnected MongoDB with explicit opt-in fails fast (both startup and ensureHydratedForRequest)
    mockConnection.readyState = 0;
    process.env[CMS_INIT_ENV_KEY] = CMS_INIT_ENV_VALUE;
    cmsStore.resetInMemoryCacheForTests();
    await assert.rejects(
      () => cmsStore.hydrateFromMongoIfAvailable(),
      (err) => err && err.isCmsInitFailure === true && /not connected/i.test(err.message)
    );
    await assert.rejects(
      () => cmsStore.ensureHydratedForRequest(),
      (err) => err && err.isCmsInitFailure === true && /not connected/i.test(err.message)
    );
    mockConnection.readyState = 1;
    delete process.env[CMS_INIT_ENV_KEY];
    console.log('PASS [4] Explicit init fails fast if MongoDB is disconnected (no silent JSON fallback)');

    // 5. Explicit initialization replaces all 7 documents, clears opt-in, syncs clean state, and prevents concurrent runs
    txMode = 'replica_set';
    seedRemotePreExistingDocs('PRE_INIT');
    writeAttemptCounter = 0;
    process.env[CMS_INIT_ENV_KEY] = CMS_INIT_ENV_VALUE;
    cmsStore.resetInMemoryCacheForTests();

    const [initResA, initResB] = await Promise.all([
      cmsStore.hydrateFromMongoIfAvailable(),
      cmsStore.hydrateFromMongoIfAvailable()
    ]);
    assert.strictEqual(initResA.hydrated, true);
    assert.strictEqual(initResA.initialized, true);
    assert.strictEqual(initResA.method, 'transaction');
    assert.strictEqual(initResB.initialized, true);
    assert.strictEqual(writeAttemptCounter, 7, 'Concurrent startup calls must execute exactly 7 writes total');
    assert.strictEqual(process.env[CMS_INIT_ENV_KEY], undefined, 'Opt-in env var must be cleared after completion');

    for (const id of SEVEN_DOC_IDS) {
      assert(mongoDocs.has(id), `Expected ${id} to exist in MongoDB`);
      assert(mongoDocs.get(id).initSourceHash, `Expected ${id} to record initSourceHash`);
      assert(mongoDocs.get(id).initializedAt, `Expected ${id} to record initializedAt`);
    }
    assert.strictEqual(mongoDocs.get('cms_settings_v1').data.settings.siteName, localJson.settings.siteName);
    assert.strictEqual(mongoDocs.get('cms_users_v1').data.users.length, localJson.users.length);
    assert.strictEqual(mongoDocs.get('cms_newsletter_v1').data.newsletterSubscribers.length, localJson.newsletterSubscribers.length);
    assert.strictEqual(mongoDocs.get('cms_activity_v1').data.activityLogs.length, localJson.activityLogs.length);

    const statusAfterInit = cmsStore.getMongoPersistenceStatus();
    assert.strictEqual(statusAfterInit.hydrated, true);
    assert.strictEqual(statusAfterInit.pendingDirtyDomains.length, 0, 'All 7 domains must be clean after init');

    // 5b. Staged replacement success path when transactions are unsupported
    txMode = 'unsupported';
    seedRemotePreExistingDocs('PRE_STAGED_OK');
    fs.writeFileSync(CMS_FILE, originalCmsBackup, 'utf8');
    process.env[CMS_INIT_ENV_KEY] = CMS_INIT_ENV_VALUE;
    cmsStore.resetInMemoryCacheForTests();
    const stagedOkRes = await cmsStore.hydrateFromMongoIfAvailable();
    assert.strictEqual(stagedOkRes.initialized, true);
    assert.strictEqual(stagedOkRes.method, 'staged_with_rollback');
    assert.strictEqual(process.env[CMS_INIT_ENV_KEY], undefined);

    // 5c. Immediate persistent-disk restart (where Boot #1 wrote finalInitStore to CMS_FILE) with lingering env var is ALSO idempotent
    process.env[CMS_INIT_ENV_KEY] = CMS_INIT_ENV_VALUE;
    cmsStore.resetInMemoryCacheForTests();
    const persistentRestartRes = await cmsStore.hydrateFromMongoIfAvailable();
    assert.strictEqual(persistentRestartRes.initialized, false);
    assert.strictEqual(process.env[CMS_INIT_ENV_KEY], undefined);
    console.log('PASS [5] Concurrent-safe initialization replaced all 7 docs (tx & staged), synced clean state & cleared opt-in');

    // 6. Post-initialization writes across all 7 domains persist, preserve initSourceHash, and subsequent restarts NEVER repeat replacement
    const initialSourceHash = mongoDocs.get('cms_settings_v1').initSourceHash;
    cmsStore.updateSettings({ siteName: 'POST_INIT_LIVE_UPDATE' }, { email: 'owner@test.local', isOwner: true });
    const createdTheme = cmsStore.createTheme({ name: 'Emerald Test', slug: 'emerald-test', primary: '#10B981' }, { email: 'owner@test.local', isOwner: true });
    cmsStore.upsertUser({ email: 'new-editor@test.local', name: 'New Editor', role: 'editor', active: true, passwordHash: '$2b$10$testhashvalueforunitonly1234567890' }, { email: 'owner@test.local', isOwner: true });
    cmsStore.subscribeNewsletter({ email: 'fresh-sub@test.local', name: 'Fresh Sub' });
    const addedMedia = cmsStore.recordMediaAsset({ filename: 'hero-new.webp', url: 'https://cdn.example/hero-new.webp', category: 'portfolio', mimeType: 'image/webp' });
    cmsStore.markTestimonialDeleted('tm_post_init_deleted');
    cmsStore.toggleBlogLike('post_1', 'visitor_test_1');
    await cmsStore.flushPendingMongoWrites();

    assert.strictEqual(mongoDocs.get('cms_settings_v1').data.settings.siteName, 'POST_INIT_LIVE_UPDATE');
    assert.strictEqual(mongoDocs.get('cms_settings_v1').initSourceHash, initialSourceHash, 'Live edits must preserve initSourceHash');
    assert(mongoDocs.get('cms_themes_v1').data.themes.some((t) => t.slug === createdTheme.slug));
    assert(mongoDocs.get('cms_users_v1').data.users.some((u) => u.email === 'new-editor@test.local'));
    assert(mongoDocs.get('cms_newsletter_v1').data.newsletterSubscribers.some((s) => s.email === 'fresh-sub@test.local'));
    assert(mongoDocs.get('cms_media_catalog_v1').data.mediaAssets.some((m) => m._id === addedMedia._id));
    assert(mongoDocs.get('cms_markers_likes_v1').data.deletedTestimonialMarkers.ids.includes('tm_post_init_deleted'));
    assert(mongoDocs.get('cms_activity_v1').data.activityLogs.length > localJson.activityLogs.length);

    // 6a. Ordinary restart (opt-in cleared) preserves post-init MongoDB edits even if disk JSON is reverted
    fs.writeFileSync(CMS_FILE, originalCmsBackup, 'utf8');
    cmsStore.resetInMemoryCacheForTests();
    const restartNormal = await cmsStore.hydrateFromMongoIfAvailable();
    assert.strictEqual(restartNormal.initialized, false);
    assert.strictEqual(cmsStore.getSettings({ isAdmin: true }).siteName, 'POST_INIT_LIVE_UPDATE');
    assert(cmsStore.listUsers().some((u) => u.email === 'new-editor@test.local'));

    // 6b. Even if host env var was not yet deleted before Render container restart/redeploy for the same git JSON snapshot, replacement does NOT repeat
    fs.writeFileSync(CMS_FILE, originalCmsBackup, 'utf8');
    process.env[CMS_INIT_ENV_KEY] = CMS_INIT_ENV_VALUE;
    cmsStore.resetInMemoryCacheForTests();
    const restartLingeringEnv = await cmsStore.hydrateFromMongoIfAvailable();
    assert.strictEqual(restartLingeringEnv.initialized, false);
    assert.strictEqual(process.env[CMS_INIT_ENV_KEY], undefined);
    assert.strictEqual(cmsStore.getSettings({ isAdmin: true }).siteName, 'POST_INIT_LIVE_UPDATE');
    assert.strictEqual(mongoDocs.get('cms_settings_v1').data.settings.siteName, 'POST_INIT_LIVE_UPDATE');
    console.log('PASS [6] Initialization is idempotent across restarts and preserves post-init MongoDB persistence');

    console.log('\nALL 6 INITIALIZATION & PERSISTENCE TEST SUITES PASSED');
  } finally {
    failOnDocId = null;
    failOnAttemptCount = null;
    mockConnection.readyState = 1;
    delete process.env[CMS_INIT_ENV_KEY];
    cmsStore.resetInMemoryCacheForTests();
    if (originalCmsBackup !== null) {
      fs.writeFileSync(CMS_FILE, originalCmsBackup, 'utf8');
    }
  }
}

runTests().catch((err) => {
  console.error('TEST FAILURE:', err);
  process.exit(1);
});
