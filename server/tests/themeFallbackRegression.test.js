const assert = require('assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const http = require('http');

const SERVER_DIR = path.resolve(__dirname, '..');
const CLIENT_JS_DIR = path.resolve(SERVER_DIR, '../client/assets/js');
const DATA_DIR = path.resolve(SERVER_DIR, '../data');
const CMS_FILE = path.join(DATA_DIR, 'cms-data.json');
const originalCmsBackup = fs.existsSync(CMS_FILE) ? fs.readFileSync(CMS_FILE, 'utf8') : null;

// Silence monitoring errors or mongoose side effects during local test
const realMongoose = require('mongoose');
if (realMongoose.connection && realMongoose.connection.readyState === 1) {
  throw new Error('Refusing to run regression test with live Mongo connection.');
}

const cmsStore = require(path.join(SERVER_DIR, 'services/cmsStoreService'));
const express = require('express');

// ===== Lightweight DOM + localStorage sandbox for client/assets/js =====
function createMockLocalStorage(initial = {}) {
  const store = new Map(Object.entries(initial).map(([k, v]) => [String(k), String(v)]));
  return {
    getItem(k) { return store.has(String(k)) ? store.get(String(k)) : null; },
    setItem(k, v) { store.set(String(k), String(v)); },
    removeItem(k) { store.delete(String(k)); },
    clear() { store.clear(); },
    dump() { return Object.fromEntries(store.entries()); }
  };
}

function createClassList() {
  const set = new Set();
  return {
    add(...items) { items.forEach((i) => set.add(i)); },
    remove(...items) { items.forEach((i) => set.delete(i)); },
    contains(item) { return set.has(item); },
    toggle(item, force) {
      if (force === undefined) {
        if (set.has(item)) { set.delete(item); return false; }
        set.add(item); return true;
      }
      if (force) set.add(item); else set.delete(item);
      return Boolean(force);
    },
    forEach(cb) { Array.from(set).forEach(cb); },
    toArray() { return Array.from(set); }
  };
}

function createElementStub(tagName = 'div', id = '') {
  const attrs = new Map();
  const listeners = new Map();
  const children = [];
  const el = {
    tagName: String(tagName).toUpperCase(),
    id,
    value: '',
    checked: false,
    disabled: false,
    textContent: '',
    _innerHTML: '',
    dataset: {},
    style: {
      setProperty() {}
    },
    classList: createClassList(),
    children,
    setAttribute(k, v) { attrs.set(String(k), String(v)); },
    getAttribute(k) { return attrs.has(String(k)) ? attrs.get(String(k)) : null; },
    removeAttribute(k) { attrs.delete(String(k)); },
    appendChild(child) { children.push(child); return child; },
    prepend(child) { children.unshift(child); return child; },
    remove() {},
    addEventListener(type, fn) {
      if (!listeners.has(type)) listeners.set(type, []);
      listeners.get(type).push(fn);
    },
    dispatchEvent(ev) {
      const list = listeners.get(ev.type) || [];
      list.forEach((fn) => fn(ev));
    },
    querySelectorAll() { return []; },
    querySelector() { return null; },
    closest() { return null; },
    focus() {},
    getBoundingClientRect() { return { left: 0, top: 0, width: 20, height: 20 }; }
  };
  Object.defineProperty(el, 'innerHTML', {
    get() { return el._innerHTML; },
    set(val) {
      el._innerHTML = String(val || '');
      if (!val) children.length = 0;
    }
  });
  return el;
}

function createThemeVmEnvironment({ storageInit = {}, publicThemesPayload, publicSettingsPayload } = {}) {
  const localStorage = createMockLocalStorage(storageInit);
  const head = createElementStub('head');
  const html = createElementStub('html');
  const body = createElementStub('body');
  const paletteBar = createElementStub('div', 'accentPaletteBar');
  const dynamicStyles = {};

  function getSwatches() {
    return paletteBar.children;
  }

  const document = {
    readyState: 'loading',
    head,
    documentElement: html,
    body,
    _domListeners: [],
    createElement(tag) {
      const el = createElementStub(tag);
      return el;
    },
    getElementById(id) {
      if (id === 'geeoohDynamicThemeCss') return dynamicStyles.el || null;
      if (id === 'accentPaletteBar') return paletteBar;
      return null;
    },
    querySelectorAll(selector) {
      if (selector.includes('#accentPaletteBar') || selector.includes('data-accent-bar')) return [paletteBar];
      if (selector === '.accent-swatch') return getSwatches();
      return [];
    },
    addEventListener(type, fn) {
      if (type === 'DOMContentLoaded') document._domListeners.push(fn);
    }
  };
  head.appendChild = (child) => {
    if (child && child.id === 'geeoohDynamicThemeCss') dynamicStyles.el = child;
    head.children.push(child);
    return child;
  };

  let resolveThemesFetch;
  let resolveSettingsFetch;
  const fetchCalls = [];
  function fetch(url) {
    fetchCalls.push(url);
    if (String(url).includes('/public/themes')) {
      return new Promise((res) => {
        resolveThemesFetch = () => res({ ok: true, json: async () => publicThemesPayload });
      });
    }
    if (String(url).includes('/public/settings')) {
      return new Promise((res) => {
        resolveSettingsFetch = () => res({ ok: true, json: async () => publicSettingsPayload });
      });
    }
    return Promise.resolve({ ok: false, json: async () => null });
  }

  const windowObj = {
    location: { pathname: '/', port: '3000', href: '' },
    document,
    localStorage,
    fetch,
    matchMedia: () => ({ matches: false }),
    CustomEvent: class CustomEvent {
      constructor(type, init = {}) { this.type = type; this.detail = init.detail; }
    },
    addEventListener() {},
    dispatchEvent() {}
  };
  windowObj.window = windowObj;

  const code = fs.readFileSync(path.join(CLIENT_JS_DIR, 'theme.js'), 'utf8');
  vm.runInNewContext(code, {
    window: windowObj,
    document,
    localStorage,
    fetch,
    CustomEvent: windowObj.CustomEvent,
    Set,
    Array,
    JSON,
    String,
    Boolean,
    setTimeout,
    clearTimeout
  });

  return {
    window: windowObj,
    document,
    localStorage,
    paletteBar,
    async flushSync() {
      if (resolveThemesFetch) resolveThemesFetch();
      await new Promise((r) => setImmediate(r));
      await new Promise((r) => setImmediate(r));
      if (resolveSettingsFetch) resolveSettingsFetch();
      await new Promise((r) => setImmediate(r));
      await new Promise((r) => setImmediate(r));
      document.readyState = 'complete';
      document._domListeners.forEach((fn) => fn());
    }
  };
}

async function runTests() {
  try {
    console.log('1. Testing Scenario 1: Fresh browser with empty localStorage loads server default emerald & light mode...');
    const sampleThemes = [
      { _id: 'thm_blue', slug: 'blue', name: 'Sapphire Blue', isBuiltIn: true, isActive: true, isDefault: false, tokens: { primary: '#3B82F6' } },
      { _id: 'thm_emerald', slug: 'emerald', name: 'Emerald Green', isBuiltIn: true, isActive: true, isDefault: true, tokens: { primary: '#10B981' } }
    ];
    const s1 = createThemeVmEnvironment({
      storageInit: {},
      publicThemesPayload: { success: true, defaultAccent: 'emerald', defaultThemeMode: 'light', themes: sampleThemes },
      publicSettingsPayload: { success: true, settings: { accentColor: 'emerald', defaultTheme: 'light' } }
    });
    // CRITICAL: Before server sync resolves, temporary pre-sync defaults must NOT pollute localStorage!
    assert.strictEqual(s1.localStorage.getItem('portfolio_accent'), null, 'Pre-sync boot must not persist orange to portfolio_accent');
    assert.strictEqual(s1.localStorage.getItem('geeooh_accent'), null, 'Pre-sync boot must not persist orange to geeooh_accent');
    assert.strictEqual(s1.localStorage.getItem('admin_accent'), null, 'Pre-sync boot must not persist orange to admin_accent');
    assert.strictEqual(s1.localStorage.getItem('portfolio_theme'), null, 'Pre-sync boot must not persist dark to portfolio_theme');
    assert.strictEqual(s1.localStorage.getItem('portfolio_accent_user_set'), null);

    await s1.flushSync();
    assert.strictEqual(s1.document.documentElement.getAttribute('data-accent'), 'emerald');
    assert.strictEqual(s1.document.documentElement.getAttribute('data-theme'), 'light');
    assert.ok(s1.document.documentElement.classList.contains('accent-emerald'));
    assert.ok(!s1.document.documentElement.classList.contains('accent-orange'));
    assert.ok(s1.document.documentElement.classList.contains('light-theme'));
    assert.strictEqual(s1.localStorage.getItem('portfolio_accent'), 'emerald');
    assert.strictEqual(s1.localStorage.getItem('portfolio_server_accent'), 'emerald');
    assert.strictEqual(s1.localStorage.getItem('portfolio_theme'), 'light');
    assert.strictEqual(s1.localStorage.getItem('portfolio_server_theme'), 'light');
    assert.strictEqual(s1.localStorage.getItem('portfolio_accent_user_set'), null);
    assert.deepStrictEqual(s1.paletteBar.children.map((c) => c.getAttribute('data-accent')), ['blue', 'emerald']);

    console.log('2. Testing Scenario 2: Removed/deactivated orange stored locally (with user_set flag) switches to emerald, while active user choice (blue) is preserved...');
    const s2 = createThemeVmEnvironment({
      storageInit: {
        portfolio_accent: 'orange',
        geeooh_accent: 'orange',
        admin_accent: 'orange',
        portfolio_accent_user_set: '1',
        portfolio_server_accent: 'emerald',
        portfolio_themes_cache_v1: JSON.stringify([
          { _id: 'thm_orange', slug: 'orange', name: 'Solar Flare', isBuiltIn: true, isActive: true, isDefault: true, tokens: { primary: '#FF6B00' } },
          { _id: 'thm_emerald', slug: 'emerald', name: 'Emerald Green', isBuiltIn: true, isActive: true, isDefault: false, tokens: { primary: '#10B981' } }
        ])
      },
      publicThemesPayload: { success: true, defaultAccent: 'emerald', defaultThemeMode: 'light', themes: sampleThemes },
      publicSettingsPayload: { success: true, settings: { accentColor: 'emerald', defaultTheme: 'light' } }
    });
    await s2.flushSync();
    assert.strictEqual(s2.document.documentElement.getAttribute('data-accent'), 'emerald');
    assert.strictEqual(s2.localStorage.getItem('portfolio_accent'), 'emerald');
    assert.strictEqual(s2.localStorage.getItem('portfolio_accent_user_set'), null, 'Stale user override flag for inactive orange must be cleared');
    assert.ok(!s2.document.documentElement.classList.contains('accent-orange'));

    // Now test user explicitly choosing active 'blue' -> reload preserves 'blue'!
    s2.window.setAccent('blue', true);
    assert.strictEqual(s2.localStorage.getItem('portfolio_accent'), 'blue');
    assert.strictEqual(s2.localStorage.getItem('portfolio_accent_user_set'), '1');
    const s2Reload = createThemeVmEnvironment({
      storageInit: s2.localStorage.dump(),
      publicThemesPayload: { success: true, defaultAccent: 'emerald', defaultThemeMode: 'light', themes: sampleThemes },
      publicSettingsPayload: { success: true, settings: { accentColor: 'emerald', defaultTheme: 'light' } }
    });
    await s2Reload.flushSync();
    assert.strictEqual(s2Reload.document.documentElement.getAttribute('data-accent'), 'blue', 'Deliberate active user choice must remain preserved');
    assert.strictEqual(s2Reload.localStorage.getItem('portfolio_accent_user_set'), '1');

    console.log('3. Testing Scenario 3: Removed custom theme with stale portfolio_active_theme_snapshot_v1 clears snapshot and falls back to emerald...');
    const s3 = createThemeVmEnvironment({
      storageInit: {
        portfolio_accent: 'custom-gold',
        geeooh_accent: 'custom-gold',
        admin_accent: 'custom-gold',
        portfolio_accent_user_set: '1',
        portfolio_server_accent: 'emerald',
        portfolio_active_theme_snapshot_v1: JSON.stringify({ slug: 'custom-gold', name: 'Custom Gold', tokens: { primary: '#D4AF37' } }),
        portfolio_themes_cache_v1: JSON.stringify([
          ...sampleThemes,
          { _id: 'thm_gold', slug: 'custom-gold', name: 'Custom Gold', isBuiltIn: false, isActive: true, isDefault: false, tokens: { primary: '#D4AF37' } }
        ])
      },
      publicThemesPayload: { success: true, defaultAccent: 'emerald', defaultThemeMode: 'light', themes: sampleThemes },
      publicSettingsPayload: { success: true, settings: { accentColor: 'emerald', defaultTheme: 'light' } }
    });
    await s3.flushSync();
    assert.strictEqual(s3.document.documentElement.getAttribute('data-accent'), 'emerald');
    assert.strictEqual(s3.localStorage.getItem('portfolio_accent'), 'emerald');
    const snapAfter = JSON.parse(s3.localStorage.getItem('portfolio_active_theme_snapshot_v1') || 'null');
    assert.ok(!snapAfter || snapAfter.slug === 'emerald', 'Stale custom-gold snapshot must be replaced or cleared');
    assert.strictEqual(s3.localStorage.getItem('portfolio_accent_user_set'), null);
    assert.ok(!s3.document.documentElement.classList.contains('accent-custom-gold'));

    console.log('4. Testing Scenario 4: Backend cmsStoreService & admin-themes.js handle active theme removal & deactivation...');
    cmsStore.resetInMemoryCacheForTests();
    // Prepare deterministic CMS state on disk: orange inactive, emerald active default
    let storeThemes = cmsStore.listThemes({ includeInactive: true });
    const orangeObj = storeThemes.find((t) => t.slug === 'orange');
    const emeraldObj = storeThemes.find((t) => t.slug === 'emerald');
    assert(orangeObj && emeraldObj);
    cmsStore.activateTheme(emeraldObj._id);
    cmsStore.updateTheme(orangeObj._id, { isActive: false });
    cmsStore.updateSettings({ defaultTheme: 'light', forceOverwrite: true });

    // Create custom active default theme and then delete it!
    const customGold = cmsStore.createTheme({
      name: 'Custom Gold',
      slug: 'custom-gold',
      primary: '#D4AF37',
      isActive: true,
      isDefault: true
    });
    assert.strictEqual(cmsStore.getEffectiveDefaultAccent(), 'custom-gold');
    cmsStore.deleteTheme(customGold._id);

    const postDeleteDefault = cmsStore.getEffectiveDefaultAccent();
    assert.notStrictEqual(postDeleteDefault, 'custom-gold');
    assert.notStrictEqual(postDeleteDefault, 'orange', 'Must never fall back to inactive orange');
    const reloadedAfterDelete = (cmsStore.resetInMemoryCacheForTests(), cmsStore.listThemes({ includeInactive: true }));
    const postDeleteThemeObj = reloadedAfterDelete.find((t) => t.slug === postDeleteDefault);
    assert(postDeleteThemeObj && postDeleteThemeObj.isDefault && postDeleteThemeObj.isActive !== false);
    assert.strictEqual(cmsStore.getSettings({ isAdmin: true }).accentColor, postDeleteDefault);
    assert.strictEqual(reloadedAfterDelete.find((t) => t.slug === 'orange').isActive, false, 'Inactive orange must remain inactive');

    // Re-activate emerald and verify deactivating the active default theme promotes next valid active theme cleanly
    cmsStore.activateTheme('emerald');
    cmsStore.updateTheme('emerald', { isActive: false });
    const afterDeactivateDefault = cmsStore.getEffectiveDefaultAccent();
    assert.notStrictEqual(afterDeactivateDefault, 'emerald');
    assert.notStrictEqual(afterDeactivateDefault, 'orange');
    assert.strictEqual(cmsStore.getSettings({ isAdmin: true }).accentColor, afterDeactivateDefault);

    // Verify normalizeThemesList never resurrects inactive orange even when passed defaultSlug='orange'
    const normalizedCheck = cmsStore.normalizeThemesList
      ? cmsStore.normalizeThemesList(reloadedAfterDelete, 'orange')
      : null;
    if (normalizedCheck) {
      assert.strictEqual(normalizedCheck.find((t) => t.slug === 'orange').isActive, false);
    }
    // Verify updateSettings rejects setting inactive orange as accentColor
    cmsStore.activateTheme('emerald');
    cmsStore.updateTheme('orange', { isActive: false });
    cmsStore.updateSettings({ accentColor: 'orange', forceOverwrite: true });
    assert.strictEqual(cmsStore.getSettings({ isAdmin: false }).accentColor, 'emerald', 'updateSettings must not reactivate inactive orange');

    // Admin UI controller test: admin-themes.js deleteThemeById + themeForm deactivation
    {
      const adminEls = new Map();
      const ids = [
        'themesGrid', 'activeThemeDot', 'activeThemeTitle', 'activeThemeSubtitle',
        'siteDefaultModeSelect', 'themePreviewStage', 'previewThemeName', 'previewThemeSlug',
        'previewHexLabel', 'activatePreviewedBtn', 'themeModal', 'themeModalTitle',
        'themeEditId', 'themeName', 'themeSlug', 'themeDesc', 'themePrimaryPicker',
        'themePrimaryHex', 'themeSecondaryPicker', 'themeSecondaryHex', 'themeHoverPicker',
        'themeHoverHex', 'themeDarkBgPicker', 'themeDarkBg', 'themeDarkSurfacePicker',
        'themeDarkSurface', 'themeLightBgPicker', 'themeLightBg', 'themeLightSurfacePicker',
        'themeLightSurface', 'themeIsActive', 'themeMakeDefault', 'deleteThemeModalBtn',
        'newThemeBtn', 'closeThemeModal', 'cancelThemeModal', 'clearSurfaceBtn',
        'previewDarkBtn', 'previewLightBtn', 'resetAllThemesBtn', 'themeForm'
      ];
      ids.forEach((id) => adminEls.set(id, createElementStub('div', id)));
      const adminHtml = createElementStub('html');
      adminHtml.setAttribute('data-accent', 'custom-gold');
      const adminStorage = createMockLocalStorage({
        portfolio_accent: 'custom-gold',
        portfolio_accent_user_set: '1',
        portfolio_active_theme_snapshot_v1: JSON.stringify({ slug: 'custom-gold', tokens: { primary: '#D4AF37' } })
      });
      const setAccentCalls = [];
      let domReadyHandler = null;
      let serverThemesState = [
        { _id: 'thm_orange', slug: 'orange', name: 'Solar Flare', isBuiltIn: true, isActive: false, isDefault: false, tokens: { primary: '#FF6B00' } },
        { _id: 'thm_emerald', slug: 'emerald', name: 'Emerald Green', isBuiltIn: true, isActive: true, isDefault: false, tokens: { primary: '#10B981' } },
        { _id: 'thm_gold', slug: 'custom-gold', name: 'Custom Gold', isBuiltIn: false, isActive: true, isDefault: true, tokens: { primary: '#D4AF37' } }
      ];
      let serverDefaultAccent = 'custom-gold';

      const adminDoc = {
        documentElement: adminHtml,
        getElementById(id) { return adminEls.get(id) || null; },
        querySelectorAll() { return []; },
        addEventListener(t, fn) { if (t === 'DOMContentLoaded') domReadyHandler = fn; }
      };
      const adminWin = {
        document: adminDoc,
        localStorage: adminStorage,
        Admin: {
          escapeHTML: (s) => String(s || ''),
          confirm: async () => true,
          setButtonBusy: () => {},
          showToast: () => {}
        },
        AdminShell: { ready: async () => ({ role: 'admin' }) },
        applyCustomThemeRegistry: () => {},
        setAccent(slug, isUser) {
          setAccentCalls.push({ slug, isUser });
          adminHtml.setAttribute('data-accent', slug);
        },
        api: {
          getAdminThemes: async () => ({
            success: true,
            defaultAccent: serverDefaultAccent,
            defaultThemeMode: 'light',
            themes: serverThemesState
          }),
          deleteAdminTheme: async (id) => {
            serverThemesState = serverThemesState.filter((t) => t._id !== id);
            serverThemesState[1].isDefault = true;
            serverDefaultAccent = 'emerald';
            return { success: true, defaultAccent: 'emerald', defaultThemeMode: 'light' };
          },
          updateAdminTheme: async (id, payload) => {
            serverThemesState = serverThemesState.map((t) => t._id === id ? { ...t, ...payload, isDefault: false } : t);
            serverThemesState[1].isDefault = true;
            serverDefaultAccent = 'emerald';
            return {
              success: true,
              theme: serverThemesState.find((t) => t._id === id),
              defaultAccent: 'emerald',
              defaultThemeMode: 'light'
            };
          }
        }
      };
      adminEls.get('themeForm').querySelector = () => createElementStub('button');

      vm.runInNewContext(fs.readFileSync(path.join(CLIENT_JS_DIR, 'admin-themes.js'), 'utf8'), {
        window: adminWin,
        document: adminDoc,
        localStorage: adminStorage,
        Array,
        Object,
        String,
        Boolean,
        JSON,
        setTimeout,
        clearTimeout
      });
      await domReadyHandler();

      // Click delete modal button for active custom-gold
      adminEls.get('themeEditId').value = 'thm_gold';
      adminEls.get('deleteThemeModalBtn').dispatchEvent({ type: 'click' });
      await new Promise((r) => setTimeout(r, 30));
      assert.strictEqual(adminStorage.getItem('portfolio_accent_user_set'), null);
      assert.strictEqual(adminStorage.getItem('portfolio_active_theme_snapshot_v1'), null);
      assert.strictEqual(adminStorage.getItem('portfolio_server_accent'), 'emerald');
      assert.deepStrictEqual(setAccentCalls[setAccentCalls.length - 1], { slug: 'emerald', isUser: false });

      // Test deactivating a currently active/viewed theme via themeForm
      serverThemesState.push({ _id: 'thm_purple', slug: 'purple', name: 'Royal Purple', isBuiltIn: true, isActive: true, isDefault: false, tokens: { primary: '#8B5CF6' } });
      adminHtml.setAttribute('data-accent', 'purple');
      adminStorage.setItem('portfolio_accent', 'purple');
      adminStorage.setItem('portfolio_accent_user_set', '1');
      adminEls.get('themeEditId').value = 'thm_purple';
      adminEls.get('themeName').value = 'Royal Purple';
      adminEls.get('themeSlug').value = 'purple';
      adminEls.get('themeIsActive').checked = false;
      adminEls.get('themeMakeDefault').checked = false;
      adminEls.get('themeForm').dispatchEvent({ type: 'submit', preventDefault() {}, target: adminEls.get('themeForm') });
      await new Promise((r) => setTimeout(r, 30));
      assert.deepStrictEqual(setAccentCalls[setAccentCalls.length - 1], { slug: 'emerald', isUser: false });
      assert.strictEqual(adminStorage.getItem('portfolio_accent_user_set'), null);
    }

    console.log('5. Testing Scenario 5: /api/v1/public/themes, /api/v1/public/settings, /api/v1/admin/themes & admin-settings.js stay consistent...');
    const brandAssetPath = require.resolve(path.join(SERVER_DIR, 'services/brandAssetService'));
    require.cache[brandAssetPath] = {
      id: brandAssetPath,
      filename: brandAssetPath,
      loaded: true,
      exports: { prewarmBrandAssets: () => {} }
    };
    const authPath = require.resolve(path.join(SERVER_DIR, 'middleware/auth'));
    require.cache[authPath] = {
      id: authPath,
      filename: authPath,
      loaded: true,
      exports: {
        requireRole: () => (req, _res, next) => {
          req.user = { id: 'usr_admin', name: 'Admin', email: 'admin@geeooh.local', role: 'admin', isOwner: true };
          next();
        },
        protect: (req, _res, next) => next()
      }
    };
    const app = express();
    app.use(express.json());
    app.use((req, _res, next) => {
      req.user = { id: 'usr_admin', name: 'Admin', email: 'admin@geeooh.local', role: 'admin', isOwner: true };
      next();
    });
    const publicRouter = require(path.join(SERVER_DIR, 'routes/public'));
    const adminRouter = require(path.join(SERVER_DIR, 'routes/admin'));
    app.use('/api/v1/public', publicRouter);
    app.use('/api/v1/admin', adminRouter);

    const server = http.createServer(app);
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
    const port = server.address().port;
    try {
      const [pubThemes, pubSettings, admThemes] = await Promise.all([
        fetch(`http://127.0.0.1:${port}/api/v1/public/themes`).then((r) => r.json()),
        fetch(`http://127.0.0.1:${port}/api/v1/public/settings`).then((r) => r.json()),
        fetch(`http://127.0.0.1:${port}/api/v1/admin/themes`).then((r) => r.json())
      ]);
      assert.strictEqual(pubThemes.defaultAccent, 'emerald');
      assert.strictEqual(pubSettings.settings.accentColor, 'emerald');
      assert.strictEqual(admThemes.defaultAccent, 'emerald');
      assert.strictEqual(pubThemes.defaultThemeMode, 'light');
      assert.strictEqual(pubSettings.settings.defaultTheme, 'light');
      assert.strictEqual(admThemes.defaultThemeMode, 'light');
      assert.ok(!pubThemes.themes.some((t) => t.slug === 'orange'), 'Public themes must not expose inactive orange');
      // Verify PUT /themes/:id & DELETE /themes/:id return updated defaultAccent when deactivating/deleting active theme
      const created = cmsStore.createTheme({ name: 'Ocean Mint', slug: 'ocean-mint', primary: '#14B8A6', isActive: true, isDefault: true });
      const putRes = await fetch(`http://127.0.0.1:${port}/api/v1/admin/themes/${created._id}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ isActive: false })
      }).then((r) => r.json());
      assert.strictEqual(putRes.success, true);
      assert.notStrictEqual(putRes.defaultAccent, 'ocean-mint');
      assert.notStrictEqual(putRes.defaultAccent, 'orange');
      // Re-activate created as default then DELETE it via HTTP
      cmsStore.activateTheme(created._id);
      const delRes = await fetch(`http://127.0.0.1:${port}/api/v1/admin/themes/${created._id}`, { method: 'DELETE' }).then((r) => r.json());
      assert.strictEqual(delRes.success, true);
      assert.notStrictEqual(delRes.defaultAccent, 'ocean-mint');
      assert.notStrictEqual(delRes.defaultAccent, 'orange');
    } finally {
      await new Promise((resolve) => server.close(resolve));
    }

    // Verify admin-settings.js populateAccentOptions & loadSettings pass defaultAccent + defaultThemeMode and hide inactive orange
    {
      const settingsCode = fs.readFileSync(path.join(CLIENT_JS_DIR, 'admin-settings.js'), 'utf8');
      // Extract populateAccentOptions and populateEmailAccentOptions + loadSettings slice behavior via lightweight DOM test
      const setAccentSelect = createElementStub('select', 'setAccentColor');
      const setEmailSelect = createElementStub('select', 'setEmailAccent');
      const registryCalls = [];
      const docEls = new Map([
        ['setAccentColor', setAccentSelect],
        ['setEmailAccent', setEmailSelect]
      ]);
      const fnMatch = settingsCode.match(/function populateAccentOptions\(themes, selectedSlug\)[\s\S]*?^  \}/m);
      assert(fnMatch, 'populateAccentOptions must exist in admin-settings.js');
      const testSandbox = {
        document: { getElementById: (id) => docEls.get(id) || null },
        esc: (v) => String(v || ''),
        Array,
        String,
        Boolean
      };
      vm.runInNewContext(fnMatch[0], testSandbox);
      testSandbox.populateAccentOptions([
        { slug: 'orange', name: 'Solar Flare', isActive: false, isDefault: false },
        { slug: 'blue', name: 'Sapphire Blue', isActive: true, isDefault: false },
        { slug: 'emerald', name: 'Emerald Green', isActive: true, isDefault: true }
      ], 'orange');
      assert.ok(!setAccentSelect.innerHTML.includes('value="orange"'), 'Inactive orange must not appear in accent dropdown');
      assert.strictEqual(setAccentSelect.value, 'emerald', 'Selected inactive orange must fall back to active default emerald');
      assert.ok(settingsCode.includes('window.applyCustomThemeRegistry(themes, resolvedDefaultAccent, resolvedDefaultMode)'));
      registryCalls.push('verified');
    }

    console.log('6. Testing Scenario 6: Simulated reload preserves resolved emerald/light immediately before & after sync...');
    const reloaded = createThemeVmEnvironment({
      storageInit: s1.localStorage.dump(),
      publicThemesPayload: { success: true, defaultAccent: 'emerald', defaultThemeMode: 'light', themes: sampleThemes },
      publicSettingsPayload: { success: true, settings: { accentColor: 'emerald', defaultTheme: 'light' } }
    });
    // Pre-sync on reload ALREADY resolves from stored preference without orange flash!
    assert.strictEqual(reloaded.document.documentElement.getAttribute('data-accent'), 'emerald');
    assert.strictEqual(reloaded.document.documentElement.getAttribute('data-theme'), 'light');
    await reloaded.flushSync();
    assert.strictEqual(reloaded.document.documentElement.getAttribute('data-accent'), 'emerald');
    assert.strictEqual(reloaded.document.documentElement.getAttribute('data-theme'), 'light');

    console.log('\nALL THEME FALLBACK REGRESSION TESTS PASSED!');
  } finally {
    if (originalCmsBackup !== null) {
      fs.writeFileSync(CMS_FILE, originalCmsBackup, 'utf8');
    }
    cmsStore.resetInMemoryCacheForTests();
  }
}

runTests().catch((err) => {
  console.error(err);
  process.exit(1);
});
