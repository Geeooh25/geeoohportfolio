// ===== API CONFIGURATION =====
const _readMetaContent = (name) => {
  try {
    const el = typeof document !== 'undefined' && document.querySelector(`meta[name="${name}"]`);
    return el && el.getAttribute('content') ? el.getAttribute('content').trim() : '';
  } catch (_) {
    return '';
  }
};
const _preCfg = (typeof window !== 'undefined' && window.API_CONFIG) || {};
const _explicitBackend =
  (typeof window !== 'undefined' && (window.GEEOOH_BACKEND_URL || window.GEEOOH_API_URL)) ||
  _readMetaContent('geeooh-backend-url') ||
  _readMetaContent('geeooh-api-url') ||
  '';
const _explicitSocket =
  _preCfg.SOCKET_URL ||
  (typeof window !== 'undefined' && window.GEEOOH_SOCKET_URL) ||
  _readMetaContent('geeooh-socket-url') ||
  (_explicitBackend ? _explicitBackend.replace(/\/api\/v1\/?$/, '').replace(/\/$/, '') : '');

const API_CONFIG = {
  // Use same-origin /api/v1 on all server-backed origins (3000, 5000, 127.0.0.1, production); fall back to 5000 only for static Live Server
  BASE_URL: _preCfg.BASE_URL || (
    _explicitBackend
      ? (_explicitBackend.endsWith('/api/v1') ? _explicitBackend : `${_explicitBackend.replace(/\/$/, '')}/api/v1`)
      : ((typeof window !== 'undefined' && window.location && /^https?:/i.test(window.location.origin) && !['5500', '5501', '59606'].includes(window.location.port))
          ? `${window.location.origin}/api/v1`
          : 'http://localhost:5000/api/v1')
  ),
  SOCKET_URL: _explicitSocket,
  TIMEOUT: _preCfg.TIMEOUT || 10000,
  RETRY_ATTEMPTS: _preCfg.RETRY_ATTEMPTS || 3
};
if (typeof window !== 'undefined') {
  window.API_CONFIG = API_CONFIG;
}

const PUBLIC_SETTINGS_CACHE_KEY = 'geeooh_public_settings_cache_v1';
const PUBLIC_SETTINGS_MAX_AGE_MS = 7 * 24 * 60 * 60 * 1000;

// ===== API HELPER CLASS =====
class PortfolioAPI {
  constructor() {
    this.user = null;
    this._inFlightGets = new Map();
    this._backendWaking = false;
  }

  // Get auth headers (session relies on HttpOnly cookie; no tokens in localStorage)
  getHeaders() {
    return {
      'Content-Type': 'application/json',
      'X-Requested-With': 'XMLHttpRequest'
    };
  }

  readSettingsCache() {
    try {
      if (typeof localStorage === 'undefined') return null;
      const raw = localStorage.getItem(PUBLIC_SETTINGS_CACHE_KEY);
      if (!raw) return null;
      const parsed = JSON.parse(raw);
      if (!parsed || typeof parsed !== 'object' || !parsed.settings || typeof parsed.settings !== 'object') {
        return null;
      }
      if (parsed.cachedAt && Date.now() - Number(parsed.cachedAt) > PUBLIC_SETTINGS_MAX_AGE_MS) {
        return null;
      }
      return parsed;
    } catch (_) {
      return null;
    }
  }

  writeSettingsCache(settings) {
    try {
      if (typeof localStorage === 'undefined' || !settings || typeof settings !== 'object') return;
      localStorage.setItem(
        PUBLIC_SETTINGS_CACHE_KEY,
        JSON.stringify({ settings, cachedAt: Date.now() })
      );
    } catch (_) {}
  }

  async parseResponseJson(response) {
    try {
      const text = await response.text();
      if (!text || !text.trim()) return {};
      try {
        return JSON.parse(text);
      } catch (_) {
        return {
          success: false,
          nonJson: true,
          message:
            response.status >= 500
              ? 'Backend service is temporarily unavailable or waking up. Please try again in a moment.'
              : `Unexpected server response (HTTP ${response.status}).`
        };
      }
    } catch (_) {
      return {};
    }
  }

  isTransientWakeStatus(status) {
    return status === 502 || status === 503 || status === 504;
  }

  isTransientNetworkError(error) {
    if (!error) return false;
    if (error.name === 'AbortError') return true;
    if (error.status && this.isTransientWakeStatus(Number(error.status))) return true;
    return !error.status && (error.name === 'TypeError' || /network|failed to fetch|load failed|timeout|waking/i.test(String(error.message || '')));
  }

  computeBackoffMs(retryCount) {
    const base = Math.min(4000, 550 * Math.pow(2, retryCount));
    const jitter = Math.floor(Math.random() * 260);
    return base + jitter;
  }

  // Generic fetch with single-flight GET dedupe + bounded exponential backoff on transient failures only
  async fetchAPI(endpoint, options = {}, retryCount = 0) {
    const method = String(options.method || 'GET').toUpperCase();
    const canDedupe = method === 'GET' && retryCount === 0 && !options.noDedupe;
    if (canDedupe && this._inFlightGets.has(endpoint)) {
      return this._inFlightGets.get(endpoint);
    }

    const run = async (attempt) => {
      const controller = new AbortController();
      const timeoutMs = Number(options.timeoutMs) > 0 ? Number(options.timeoutMs) : API_CONFIG.TIMEOUT;
      const timeoutId = setTimeout(() => controller.abort(), timeoutMs);
      const { timeoutMs: _tm, noRetry, noDedupe: _nd, suppressWakeReport, ...fetchOpts } = options;
      const maxRetries = Number.isFinite(Number(options.maxRetries)) ? Number(options.maxRetries) : API_CONFIG.RETRY_ATTEMPTS;

      try {
        const response = await fetch(`${API_CONFIG.BASE_URL}${endpoint}`, {
          credentials: 'include',
          ...fetchOpts,
          headers: {
            ...this.getHeaders(),
            ...fetchOpts.headers
          },
          signal: controller.signal
        });

        clearTimeout(timeoutId);

        const data = await this.parseResponseJson(response);

        // Handle 401 - Preserve explicit server message for auth endpoints (never retry 4xx)
        if (response.status === 401) {
          this.user = null;
          const ep = String(endpoint || '');
          const isAuthAttempt =
            ep.startsWith('/auth/login') ||
            ep.startsWith('/auth/bootstrap') ||
            ep.startsWith('/auth/register') ||
            ep.startsWith('/auth/2fa/') ||
            ep.startsWith('/auth/reset-password');
          const err = new Error(
            data.message || (isAuthAttempt ? 'Invalid credentials or verification code.' : 'Session expired. Please sign in again.')
          );
          err.status = 401;
          err.data = data;
          throw err;
        }

        if (!response.ok) {
          const err = new Error(data.message || `Request failed (HTTP ${response.status})`);
          err.status = response.status;
          err.data = data;
          err.aiFailed = Boolean(data.aiFailed);
          err.errorCategory = data.errorCategory || null;
          err.retryable = data.retryable !== undefined ? data.retryable : true;
          err.modelStatusSummary = Array.isArray(data.modelStatusSummary) ? data.modelStatusSummary : null;

          // Retry ONLY transient gateway/wake 502/503/504 responses on safe idempotent GETs unless disabled; NEVER retry 4xx
          const isSafeMethod = method === 'GET' || method === 'HEAD';
          if (!noRetry && isSafeMethod && this.isTransientWakeStatus(response.status) && attempt < maxRetries) {
            this._backendWaking = true;
            await new Promise((r) => setTimeout(r, this.computeBackoffMs(attempt)));
            return run(attempt + 1);
          }

          const backendCaptured = response.headers.get('x-monitoring-captured') === '1';
          if (
            response.status >= 500 &&
            !backendCaptured &&
            !(suppressWakeReport && this.isTransientWakeStatus(response.status)) &&
            typeof window !== 'undefined' &&
            window.GeeoohClientMonitor &&
            !String(endpoint || '').includes('/public/monitoring/')
          ) {
            window.GeeoohClientMonitor.reportError({
              category: 'api',
              severity: this.isTransientWakeStatus(response.status) ? 'warning' : 'error',
              module: 'client-api',
              errorType: `Http${response.status}`,
              message: err.message,
              route: `${fetchOpts.method || 'GET'} ${endpoint}`,
              statusCode: response.status,
              requestId: response.headers.get('x-request-id') || ''
            });
          }
          throw err;
        }

        if (this._backendWaking && String(endpoint || '').startsWith('/public/settings')) {
          this._backendWaking = false;
          if (typeof window !== 'undefined' && window.GeeoohClientMonitor && typeof window.GeeoohClientMonitor.reportRecovery === 'function') {
            window.GeeoohClientMonitor.reportRecovery(endpoint);
          }
        }
        return data;
      } catch (error) {
        clearTimeout(timeoutId);

        const isSafeMethod = method === 'GET' || method === 'HEAD';
        if (!noRetry && isSafeMethod && !error.status && this.isTransientNetworkError(error) && attempt < maxRetries) {
          this._backendWaking = true;
          await new Promise((r) => setTimeout(r, this.computeBackoffMs(attempt)));
          return run(attempt + 1);
        }

        if (
          !(suppressWakeReport && this.isTransientNetworkError(error)) &&
          typeof window !== 'undefined' &&
          window.GeeoohClientMonitor &&
          !String(endpoint || '').includes('/public/monitoring/') &&
          (!error.status || error.status >= 500)
        ) {
          window.GeeoohClientMonitor.reportError({
            category: 'api',
            severity: this.isTransientNetworkError(error) ? 'warning' : 'error',
            module: 'client-api',
            errorType: error.name || 'NetworkError',
            message: error.message || `API failure on ${endpoint}`,
            route: `${fetchOpts.method || 'GET'} ${endpoint}`,
            statusCode: error.status || 0
          });
        }

        throw error;
      }
    };

    const promise = run(retryCount);
    if (canDedupe) {
      this._inFlightGets.set(endpoint, promise);
      promise.finally(() => {
        if (this._inFlightGets.get(endpoint) === promise) {
          this._inFlightGets.delete(endpoint);
        }
      });
    }
    return promise;
  }

  // Authentication (HttpOnly cookie managed server-side)
  async getMe() {
    try {
      const response = await fetch(`${API_CONFIG.BASE_URL}/auth/me`, {
        method: 'GET',
        credentials: 'include',
        cache: 'no-store',
        headers: { 'X-Requested-With': 'XMLHttpRequest' }
      });
      const data = await this.parseResponseJson(response);
      if (data && data.authenticated) {
        this.user = data.user || null;
      } else {
        this.user = null;
      }
      return data;
    } catch (_) {
      return { success: false, authenticated: false, needsBootstrap: false, user: null };
    }
  }

  async bootstrapAdmin(email, password, name, rememberMe = true, returnTo = '') {
    const data = await this.fetchAPI('/auth/bootstrap', {
      method: 'POST',
      noRetry: true,
      body: JSON.stringify({ email, password, name, rememberMe: Boolean(rememberMe), returnTo })
    });
    if (data.success && data.authenticated) {
      this.user = data.user || null;
    }
    return data;
  }

  async login(email, password, rememberMe = false, returnTo = '') {
    const data = await this.fetchAPI('/auth/login', {
      method: 'POST',
      noRetry: true,
      body: JSON.stringify({ email, password, rememberMe: Boolean(rememberMe), returnTo })
    });

    if (data.success && data.authenticated) {
      this.user = data.user || null;
    }

    return data;
  }

  async verifyTwoFactor({ code, useRecoveryCode = false, trustDevice = false, returnTo = '' }) {
    const data = await this.fetchAPI('/auth/2fa/verify', {
      method: 'POST',
      noRetry: true,
      body: JSON.stringify({ code, useRecoveryCode: Boolean(useRecoveryCode), trustDevice: Boolean(trustDevice), returnTo })
    });
    if (data.success && data.authenticated) {
      this.user = data.user || null;
    }
    return data;
  }

  async getTwoFactorSetup(reconfigure = false) {
    return this.fetchAPI('/auth/2fa/setup', {
      method: 'POST',
      noRetry: true,
      body: JSON.stringify({ reconfigure: Boolean(reconfigure) })
    });
  }

  async verifyTwoFactorSetup({ code, trustDevice = false, returnTo = '' }) {
    const data = await this.fetchAPI('/auth/2fa/verify-setup', {
      method: 'POST',
      noRetry: true,
      body: JSON.stringify({ code, trustDevice: Boolean(trustDevice), returnTo })
    });
    if (data.success && data.authenticated && data.user) {
      this.user = data.user;
    }
    return data;
  }

  async disableTwoFactor({ password, code, confirmReenroll = false }) {
    return this.fetchAPI('/auth/2fa/disable', {
      method: 'POST',
      noRetry: true,
      body: JSON.stringify({ password, code, confirmReenroll: Boolean(confirmReenroll) })
    });
  }

  async regenerateRecoveryCodes({ password, code }) {
    return this.fetchAPI('/auth/2fa/recovery-codes/regenerate', {
      method: 'POST',
      noRetry: true,
      body: JSON.stringify({ password, code })
    });
  }

  async getAuthSessions() {
    return this.fetchAPI('/auth/sessions', { cache: 'no-store' });
  }

  async revokeAuthSession(sid) {
    return this.fetchAPI(`/auth/sessions/${encodeURIComponent(sid)}`, { method: 'DELETE' });
  }

  async revokeOtherAuthSessions() {
    return this.fetchAPI('/auth/sessions', { method: 'DELETE' });
  }

  async revokeTrustedDevice(tid) {
    return this.fetchAPI(`/auth/trusted-devices/${encodeURIComponent(tid)}`, { method: 'DELETE' });
  }

  async getAuthPolicy() {
    return this.fetchAPI('/auth/policy', { cache: 'no-store' });
  }

  async updateAuthPolicy(policy) {
    return this.fetchAPI('/auth/policy', {
      method: 'PUT',
      body: JSON.stringify(policy || {})
    });
  }

  async forgotPassword(email) {
    return this.fetchAPI('/auth/forgot-password', {
      method: 'POST',
      noRetry: true,
      timeoutMs: 25000,
      body: JSON.stringify({ email })
    });
  }

  async validateResetToken(token) {
    return this.fetchAPI(`/auth/reset-password/validate?token=${encodeURIComponent(token)}`, {
      cache: 'no-store',
      noRetry: true
    });
  }

  async resetPassword({ token, password, confirmPassword }) {
    return this.fetchAPI('/auth/reset-password', {
      method: 'POST',
      noRetry: true,
      body: JSON.stringify({ token, password, confirmPassword })
    });
  }

  async register(formData) {
    return this.fetchAPI('/auth/register', {
      method: 'POST',
      body: JSON.stringify(formData)
    });
  }

  async logout() {
    this.user = null;
    try {
      await fetch(`${API_CONFIG.BASE_URL}/auth/logout`, {
        method: 'POST',
        credentials: 'include',
        headers: { 'X-Requested-With': 'XMLHttpRequest' }
      });
    } catch (_) {}
    if (typeof localStorage !== 'undefined') {
      localStorage.removeItem('auth_token');
      localStorage.removeItem('auth_user');
    }
    if (typeof window !== 'undefined') {
      window.location.href = '/pages/admin/login';
    }
  }

  isAuthenticated() {
    return !!this.user;
  }

  getCurrentUser() {
    return this.user;
  }

  // Public API endpoints
  async getPublicBootstrap() {
    return this.fetchAPI('/public/bootstrap', { cache: 'no-store' });
  }

  async getPublicProjects() {
    return this.fetchAPI('/public/projects', { cache: 'no-store' });
  }

  async getPublicProject(slug) {
    return this.fetchAPI(`/public/projects/${encodeURIComponent(slug)}`, { cache: 'no-store' });
  }

  async getFeaturedProjects() {
    return this.fetchAPI('/public/projects/featured', { cache: 'no-store' });
  }

  async getPublicBlogs(page = 1, limit = 10, options = {}) {
    const params = new URLSearchParams({ page: String(page), limit: String(limit) });
    if (options && typeof options.featured === 'boolean') {
      params.set('featured', options.featured ? 'true' : 'false');
    }
    return this.fetchAPI(`/public/blogs?${params.toString()}`, { cache: 'no-store' });
  }

  async getFeaturedBlogs(limit = 3) {
    return this.fetchAPI(`/public/blogs/featured?limit=${encodeURIComponent(String(limit))}`, { cache: 'no-store' });
  }

  async getPublicBlog(slug) {
    return this.fetchAPI(`/public/blogs/${encodeURIComponent(slug)}`, { cache: 'no-store' });
  }

  async getBlogLikeStatus(slug) {
    return this.fetchAPI(`/public/blogs/${encodeURIComponent(slug)}/like`, { cache: 'no-store' });
  }

  async toggleBlogLike(slug, action = 'toggle') {
    return this.fetchAPI(`/public/blogs/${encodeURIComponent(slug)}/like`, {
      method: 'POST',
      body: JSON.stringify({ action })
    });
  }

  async postBlogComment(slug, payload) {
    return this.fetchAPI(`/public/blogs/${encodeURIComponent(slug)}/comments`, {
      method: 'POST',
      body: JSON.stringify(payload)
    });
  }

  async getSkills() {
    return this.fetchAPI('/public/skills', { cache: 'no-store' });
  }

  async getExperiences() {
    return this.fetchAPI('/public/experiences', { cache: 'no-store' });
  }

  async getTestimonials() {
    return this.fetchAPI('/public/testimonials', { cache: 'no-store' });
  }

  async getSettings() {
    try {
      const data = await this.fetchAPI('/public/settings', {
        cache: 'no-store',
        timeoutMs: 14000,
        maxRetries: 2,
        suppressWakeReport: true
      });
      if (data && data.success && data.settings) {
        this.writeSettingsCache(data.settings);
      }
      return data;
    } catch (err) {
      const cached = this.readSettingsCache();
      if (cached && cached.settings && this.isTransientNetworkError(err)) {
        return {
          success: true,
          settings: cached.settings,
          cached: true,
          cachedAt: cached.cachedAt,
          backendWaking: true
        };
      }
      if (typeof window !== 'undefined' && window.GeeoohClientMonitor) {
        window.GeeoohClientMonitor.reportError({
          category: 'api',
          severity: this.isTransientNetworkError(err) ? 'warning' : 'error',
          module: 'client-api',
          errorType: err.name || 'SettingsUnavailable',
          message: err.message || 'Unable to load /public/settings',
          route: 'GET /public/settings',
          statusCode: err.status || 0
        });
      }
      throw err;
    }
  }

  async sendContactMessage(formData) {
    return this.fetchAPI('/public/contact', {
      method: 'POST',
      body: JSON.stringify(formData)
    });
  }

  async subscribeNewsletter(payload) {
    return this.fetchAPI('/public/newsletter/subscribe', {
      method: 'POST',
      body: JSON.stringify(payload)
    });
  }

  async unsubscribeNewsletter(email, token) {
    return this.fetchAPI('/public/newsletter/unsubscribe', {
      method: 'POST',
      body: JSON.stringify({ email, token })
    });
  }

  async searchSite(query) {
    return this.fetchAPI(`/public/search?q=${encodeURIComponent(query)}`);
  }

  // Admin API endpoints
  async getAdminStats() {
    return this.fetchAPI('/admin/stats', { cache: 'no-store' });
  }

  async getAdminActivity(limit = 30) {
    return this.fetchAPI(`/admin/activity?limit=${limit}`, { cache: 'no-store' });
  }

  // Projects CRUD & GitHub Import
  async getProjects(params = {}) {
    const queryString = new URLSearchParams(params).toString();
    return this.fetchAPI(`/projects${queryString ? '?' + queryString : ''}`, { cache: 'no-store' });
  }

  async getProject(id) {
    return this.fetchAPI(`/projects/${encodeURIComponent(id)}`, { cache: 'no-store' });
  }

  async createProject(projectData) {
    return this.fetchAPI('/projects', {
      method: 'POST',
      body: JSON.stringify(projectData)
    });
  }

  async updateProject(id, projectData) {
    return this.fetchAPI(`/projects/${encodeURIComponent(id)}`, {
      method: 'PUT',
      body: JSON.stringify(projectData)
    });
  }

  async reorderProjects(orderedIds) {
    return this.fetchAPI('/projects/reorder', {
      method: 'PATCH',
      body: JSON.stringify({ orderedIds })
    });
  }

  async deleteProject(id) {
    return this.fetchAPI(`/projects/${encodeURIComponent(id)}`, {
      method: 'DELETE'
    });
  }

  async importGithubProject(repoName) {
    return this.fetchAPI('/admin/projects/import-github', {
      method: 'POST',
      body: JSON.stringify({ repoName })
    });
  }

  // Blog CRUD & Moderation
  async getBlogs(params = {}) {
    const queryString = new URLSearchParams(params).toString();
    return this.fetchAPI(`/blogs${queryString ? '?' + queryString : ''}`, { cache: 'no-store' });
  }

  async getBlog(id) {
    return this.fetchAPI(`/blogs/${encodeURIComponent(id)}`, { cache: 'no-store' });
  }

  async createBlog(blogData) {
    return this.fetchAPI('/blogs', {
      method: 'POST',
      body: JSON.stringify(blogData)
    });
  }

  async updateBlog(id, blogData) {
    return this.fetchAPI(`/blogs/${encodeURIComponent(id)}`, {
      method: 'PUT',
      body: JSON.stringify(blogData)
    });
  }

  async updateBlogStatus(id, status, publishedAt) {
    const body = { status };
    if (publishedAt !== undefined) body.publishedAt = publishedAt;
    return this.fetchAPI(`/blogs/${encodeURIComponent(id)}/status`, {
      method: 'PATCH',
      body: JSON.stringify(body)
    });
  }

  async deleteBlog(id) {
    return this.fetchAPI(`/blogs/${encodeURIComponent(id)}`, {
      method: 'DELETE'
    });
  }

  async resetBlogLikes(id) {
    return this.fetchAPI(`/blogs/${encodeURIComponent(id)}/likes`, { method: 'DELETE' });
  }

  async getBlogComments(id) {
    const res = await this.getBlog(id);
    return { success: Boolean(res?.success), comments: res?.blog?.comments || [] };
  }

  async moderateBlogComment(blogId, commentId, approved) {
    return this.fetchAPI(`/blogs/${encodeURIComponent(blogId)}/comments/${encodeURIComponent(commentId)}`, {
      method: 'PATCH',
      body: JSON.stringify({ approved: approved !== false && approved !== 'hide' })
    });
  }

  async deleteBlogComment(blogId, commentId) {
    return this.fetchAPI(`/blogs/${encodeURIComponent(blogId)}/comments/${encodeURIComponent(commentId)}`, {
      method: 'DELETE'
    });
  }

  // Skills CRUD
  async getAdminSkills() { return this.fetchAPI('/admin/skills', { cache: 'no-store' }); }
  async createSkill(data) { return this.fetchAPI('/admin/skills', { method: 'POST', body: JSON.stringify(data) }); }
  async updateSkill(id, data) { return this.fetchAPI(`/admin/skills/${encodeURIComponent(id)}`, { method: 'PUT', body: JSON.stringify(data) }); }
  async reorderSkills(orderedIds) { return this.fetchAPI('/admin/skills/reorder', { method: 'PATCH', body: JSON.stringify({ orderedIds }) }); }
  async deleteSkill(id) { return this.fetchAPI(`/admin/skills/${encodeURIComponent(id)}`, { method: 'DELETE' }); }

  // Experiences CRUD
  async getAdminExperiences() { return this.fetchAPI('/admin/experiences', { cache: 'no-store' }); }
  async createExperience(data) { return this.fetchAPI('/admin/experiences', { method: 'POST', body: JSON.stringify(data) }); }
  async updateExperience(id, data) { return this.fetchAPI(`/admin/experiences/${encodeURIComponent(id)}`, { method: 'PUT', body: JSON.stringify(data) }); }
  async reorderExperiences(orderedIds) { return this.fetchAPI('/admin/experiences/reorder', { method: 'PATCH', body: JSON.stringify({ orderedIds }) }); }
  async deleteExperience(id) { return this.fetchAPI(`/admin/experiences/${encodeURIComponent(id)}`, { method: 'DELETE' }); }

  // Testimonials CRUD
  async getAdminTestimonials() { return this.fetchAPI('/admin/testimonials', { cache: 'no-store' }); }
  async createTestimonial(data) { return this.fetchAPI('/admin/testimonials', { method: 'POST', body: JSON.stringify(data) }); }
  async updateTestimonial(id, data) { return this.fetchAPI(`/admin/testimonials/${encodeURIComponent(id)}`, { method: 'PUT', body: JSON.stringify(data) }); }
  async reorderTestimonials(orderedIds) { return this.fetchAPI('/admin/testimonials/reorder', { method: 'PATCH', body: JSON.stringify({ orderedIds }) }); }
  async deleteTestimonial(id) { return this.fetchAPI(`/admin/testimonials/${encodeURIComponent(id)}`, { method: 'DELETE' }); }

  // Newsletter Admin
  async getNewsletterSubscribers(params = {}) {
    const qs = new URLSearchParams(params).toString();
    return this.fetchAPI(`/admin/newsletter${qs ? '?' + qs : ''}`, { cache: 'no-store' });
  }
  async updateNewsletterSubscriber(id, data) {
    return this.fetchAPI(`/admin/newsletter/${encodeURIComponent(id)}`, { method: 'PATCH', body: JSON.stringify(data) });
  }
  async deleteNewsletterSubscriber(id) {
    return this.fetchAPI(`/admin/newsletter/${encodeURIComponent(id)}`, { method: 'DELETE' });
  }
  async getMyNewsletterStatus() {
    return this.fetchAPI('/admin/newsletter/my-status', { cache: 'no-store' });
  }
  async getNewsletterCampaigns() {
    return this.fetchAPI('/admin/newsletter/campaigns', { cache: 'no-store' });
  }
  async createNewsletterCampaign(data) {
    return this.fetchAPI('/admin/newsletter/campaigns', { method: 'POST', body: JSON.stringify(data || {}) });
  }
  async updateNewsletterCampaign(id, data) {
    return this.fetchAPI(`/admin/newsletter/campaigns/${encodeURIComponent(id)}`, { method: 'PUT', body: JSON.stringify(data || {}) });
  }
  async deleteNewsletterCampaign(id) {
    return this.fetchAPI(`/admin/newsletter/campaigns/${encodeURIComponent(id)}`, { method: 'DELETE' });
  }
  async previewNewsletterCampaign(payload = {}) {
    return this.fetchAPI('/admin/newsletter/campaigns/preview', { method: 'POST', body: JSON.stringify(payload || {}), noRetry: true });
  }
  async sendTestNewsletterCampaign(payload = {}) {
    return this.fetchAPI('/admin/newsletter/campaigns/test', { method: 'POST', body: JSON.stringify(payload || {}), timeoutMs: 25000, noRetry: true });
  }
  async sendNewsletterCampaign(id) {
    return this.fetchAPI(`/admin/newsletter/campaigns/${encodeURIComponent(id)}/send`, { method: 'POST', timeoutMs: 60000, noRetry: true });
  }
  async subscribeNewsletter(payload = {}) {
    return this.fetchAPI('/public/newsletter/subscribe', { method: 'POST', body: JSON.stringify(payload || {}), noRetry: true });
  }
  async unsubscribeNewsletter(payload = {}) {
    return this.fetchAPI('/public/newsletter/unsubscribe', { method: 'POST', body: JSON.stringify(payload || {}), noRetry: true });
  }

  // Users / RBAC Admin
  async getAdminUsers() { return this.fetchAPI('/admin/users', { cache: 'no-store' }); }
  async createAdminUser(data) { return this.fetchAPI('/admin/users', { method: 'POST', body: JSON.stringify(data) }); }
  async inviteAdminUser(id) { return this.fetchAPI(`/admin/users/${encodeURIComponent(id)}/invite`, { method: 'POST', timeoutMs: 25000, noRetry: true }); }
  async revokeAdminUserInvite(id) { return this.fetchAPI(`/admin/users/${encodeURIComponent(id)}/invite`, { method: 'DELETE', noRetry: true }); }
  async updateAdminUser(id, data) { return this.fetchAPI(`/admin/users/${encodeURIComponent(id)}`, { method: 'PUT', body: JSON.stringify(data) }); }
  async resetUserTwoFactor(id) { return this.fetchAPI(`/admin/users/${encodeURIComponent(id)}/reset-2fa`, { method: 'POST', noRetry: true }); }
  async extendAdminUser(id, data = {}) { return this.fetchAPI(`/admin/users/${encodeURIComponent(id)}/extend`, { method: 'POST', body: JSON.stringify(data), noRetry: true }); }
  async revokeAdminUser(id, reason = '') { return this.fetchAPI(`/admin/users/${encodeURIComponent(id)}/revoke`, { method: 'POST', body: JSON.stringify({ reason }), noRetry: true }); }
  async deleteAdminUser(id) { return this.fetchAPI(`/admin/users/${encodeURIComponent(id)}`, { method: 'DELETE' }); }

  // Private Admin AI Copilot
  async getAdminAiState() { return this.fetchAPI('/admin/ai/state', { cache: 'no-store' }); }
  async sendAdminAiMessage(payload) { return this.fetchAPI('/admin/ai/chat', { method: 'POST', body: JSON.stringify(payload), timeoutMs: 30000, noRetry: true }); }
  async clearAdminAiHistory() { return this.fetchAPI('/admin/ai/history', { method: 'DELETE' }); }
  async createAdminAiInstruction(payload) { return this.fetchAPI('/admin/ai/instructions', { method: 'POST', body: JSON.stringify(payload) }); }
  async updateAdminAiInstruction(id, payload) { return this.fetchAPI(`/admin/ai/instructions/${encodeURIComponent(id)}`, { method: 'PUT', body: JSON.stringify(payload) }); }
  async deleteAdminAiInstruction(id) { return this.fetchAPI(`/admin/ai/instructions/${encodeURIComponent(id)}`, { method: 'DELETE' }); }
  async testAdminAiInstruction(payload = {}) { return this.fetchAPI('/admin/ai/instructions/test', { method: 'POST', body: JSON.stringify(payload), timeoutMs: 30000, noRetry: true }); }
  async approveAdminAiProposal(id) { return this.fetchAPI(`/admin/ai/proposals/${encodeURIComponent(id)}/approve`, { method: 'POST' }); }
  async rejectAdminAiProposal(id, reason = '') { return this.fetchAPI(`/admin/ai/proposals/${encodeURIComponent(id)}/reject`, { method: 'POST', body: JSON.stringify({ reason }) }); }
  async cancelAdminAiProposal(id, reason = '') { return this.fetchAPI(`/admin/ai/proposals/${encodeURIComponent(id)}/cancel`, { method: 'POST', body: JSON.stringify({ reason }) }); }
  async approveAdminAiBatch(batchId) { return this.fetchAPI(`/admin/ai/proposals/batch/${encodeURIComponent(batchId)}/approve`, { method: 'POST' }); }
  async rejectAdminAiBatch(batchId, reason = '') { return this.fetchAPI(`/admin/ai/proposals/batch/${encodeURIComponent(batchId)}/reject`, { method: 'POST', body: JSON.stringify({ reason }) }); }

  // AI Model Control Centre
  async getAdminAiModelsOverview() { return this.fetchAPI('/admin/ai/models/overview', { cache: 'no-store', timeoutMs: 20000 }); }
  async discoverAdminAiModels(provider = 'all') { return this.fetchAPI('/admin/ai/models/discover', { method: 'POST', body: JSON.stringify({ provider }), timeoutMs: 25000, noRetry: true }); }
  async testAdminAiModel(payload) { return this.fetchAPI('/admin/ai/models/test', { method: 'POST', body: JSON.stringify(payload || {}), timeoutMs: 35000, noRetry: true }); }
  async updateAdminAiModelsConfig(payload) { return this.fetchAPI('/admin/ai/models/config', { method: 'PUT', body: JSON.stringify(payload || {}), noRetry: true }); }
  async verifyAdminAiCredentials() { return this.fetchAPI('/admin/ai/models/verify-credentials', { method: 'POST', timeoutMs: 20000, noRetry: true }); }

  // Media Library & Uploads
  async getAdminMedia() { return this.fetchAPI('/admin/media', { cache: 'no-store' }); }
  async deleteAdminMedia(id, force = false) {
    const qs = force ? '?force=1' : '';
    return this.fetchAPI(`/admin/media/${encodeURIComponent(id)}${qs}`, { method: 'DELETE' });
  }
  async deleteResume() {
    return this.fetchAPI('/admin/resume', { method: 'DELETE' });
  }

  // Messages & Communications Centre
  async getMessages(params = {}) {
    const queryString = new URLSearchParams(params).toString();
    return this.fetchAPI(`/messages${queryString ? '?' + queryString : ''}`, { cache: 'no-store' });
  }

  async assignConversation(conversationId, assigneeEmail) {
    return this.fetchAPI(`/messages/conversations/${encodeURIComponent(conversationId)}/assign`, {
      method: 'PATCH',
      body: JSON.stringify({ assigneeEmail: assigneeEmail || '' }),
      noRetry: true
    });
  }

  async updateConversationStatus(conversationId, action) {
    return this.fetchAPI(`/messages/conversations/${encodeURIComponent(conversationId)}/status`, {
      method: 'PATCH',
      body: JSON.stringify({ action }),
      noRetry: true
    });
  }

  async getCommsConfig() {
    return this.fetchAPI('/comms/config', { cache: 'no-store' });
  }

  async getCommsPermissions() {
    return this.fetchAPI('/comms/permissions', { cache: 'no-store' });
  }

  async updateCommsPermissions(payload = {}) {
    return this.fetchAPI('/comms/permissions', {
      method: 'PUT',
      body: JSON.stringify(payload || {}),
      noRetry: true
    });
  }

  async getCommsMembers(scope = 'directory') {
    const cleanScope = scope ? `?scope=${encodeURIComponent(String(scope))}` : '';
    return this.fetchAPI(`/comms/members${cleanScope}`, { cache: 'no-store' });
  }

  async editVisitorMessage(messageId, content) {
    return this.fetchAPI(`/messages/${encodeURIComponent(messageId)}`, {
      method: 'PATCH',
      body: JSON.stringify({ content }),
      noRetry: true
    });
  }

  async deleteVisitorMessage(messageId, mode = 'me') {
    const cleanMode = mode === 'everyone' ? 'everyone' : 'me';
    return this.fetchAPI(`/messages/${encodeURIComponent(messageId)}?mode=${encodeURIComponent(cleanMode)}`, {
      method: 'DELETE',
      noRetry: true
    });
  }

  async getTeamConversations() {
    return this.fetchAPI('/comms/team/conversations', { cache: 'no-store' });
  }

  async createTeamConversation(payload = {}) {
    return this.fetchAPI('/comms/team/conversations', {
      method: 'POST',
      body: JSON.stringify(payload || {}),
      noRetry: true
    });
  }

  async updateTeamConversation(id, payload = {}) {
    return this.fetchAPI(`/comms/team/conversations/${encodeURIComponent(id)}`, {
      method: 'PATCH',
      body: JSON.stringify(payload || {}),
      noRetry: true
    });
  }

  async getTeamMessages(conversationId, after = '') {
    const qs = after ? `?after=${encodeURIComponent(String(after))}` : '';
    return this.fetchAPI(`/comms/team/conversations/${encodeURIComponent(conversationId)}/messages${qs}`, { cache: 'no-store' });
  }

  // Web Push notifications
  async getPushPublicKey() {
    return this.fetchAPI('/push/vapid-public-key', { cache: 'no-store' });
  }

  async getPushPreferences() {
    return this.fetchAPI('/push/preferences', { cache: 'no-store' });
  }

  async subscribePush(subscription, prefs = {}) {
    return this.fetchAPI('/push/subscribe', {
      method: 'POST',
      body: JSON.stringify({ subscription, prefs }),
      noRetry: true
    });
  }

  async unsubscribePush(endpoint = '') {
    return this.fetchAPI('/push/unsubscribe', {
      method: 'POST',
      body: JSON.stringify({ endpoint }),
      noRetry: true
    });
  }

  async updatePushPreferences(prefs = {}) {
    return this.fetchAPI('/push/preferences', {
      method: 'PUT',
      body: JSON.stringify(prefs || {}),
      noRetry: true
    });
  }

  async sendTestPush() {
    return this.fetchAPI('/push/test', {
      method: 'POST',
      body: JSON.stringify({}),
      noRetry: true
    });
  }

  async sendTeamMessage(conversationId, payload = {}) {
    return this.fetchAPI(`/comms/team/conversations/${encodeURIComponent(conversationId)}/messages`, {
      method: 'POST',
      body: JSON.stringify(payload || {}),
      noRetry: true
    });
  }

  async editTeamMessage(conversationId, messageId, content) {
    return this.fetchAPI(`/comms/team/conversations/${encodeURIComponent(conversationId)}/messages/${encodeURIComponent(messageId)}`, {
      method: 'PATCH',
      body: JSON.stringify({ content }),
      noRetry: true
    });
  }

  async deleteTeamMessage(conversationId, messageId, mode = 'me') {
    const cleanMode = mode === 'everyone' ? 'everyone' : 'me';
    return this.fetchAPI(`/comms/team/conversations/${encodeURIComponent(conversationId)}/messages/${encodeURIComponent(messageId)}?mode=${encodeURIComponent(cleanMode)}`, {
      method: 'DELETE',
      noRetry: true
    });
  }

  async markTeamReceipt(conversationId, payload = {}) {
    return this.fetchAPI(`/comms/team/conversations/${encodeURIComponent(conversationId)}/receipt`, {
      method: 'PUT',
      body: JSON.stringify(payload || {}),
      noRetry: true
    });
  }

  uploadWithProgress(endpoint, file, onProgress = null) {
    return new Promise((resolve, reject) => {
      const xhr = new XMLHttpRequest();
      const formData = new FormData();
      formData.append('file', file);
      xhr.open('POST', `${API_CONFIG.BASE_URL}${endpoint}`, true);
      xhr.withCredentials = true;
      xhr.setRequestHeader('X-Requested-With', 'XMLHttpRequest');

      if (xhr.upload && typeof onProgress === 'function') {
        xhr.upload.addEventListener('progress', (ev) => {
          if (ev.lengthComputable && ev.total > 0) {
            onProgress(Math.min(100, Math.round((ev.loaded / ev.total) * 100)));
          }
        });
      }

      xhr.addEventListener('load', () => {
        let data = {};
        try {
          data = xhr.responseText ? JSON.parse(xhr.responseText) : {};
        } catch (_) {
          data = { success: false, message: `Unexpected server response (HTTP ${xhr.status})` };
        }
        if (xhr.status >= 200 && xhr.status < 300 && data && data.success !== false) {
          if (typeof onProgress === 'function') onProgress(100);
          resolve(data);
        } else {
          const err = new Error(data?.message || `Upload failed (HTTP ${xhr.status})`);
          err.status = xhr.status;
          err.data = data;
          reject(err);
        }
      });

      xhr.addEventListener('error', () => {
        reject(new Error('Network error while uploading attachment. Please retry.'));
      });
      xhr.addEventListener('abort', () => {
        reject(new Error('Attachment upload cancelled.'));
      });

      xhr.send(formData);
    });
  }

  async uploadTeamAttachment(file, onProgress = null) {
    if (typeof onProgress === 'function') {
      return this.uploadWithProgress('/comms/team/upload', file, onProgress);
    }
    const formData = new FormData();
    formData.append('file', file);
    const response = await fetch(`${API_CONFIG.BASE_URL}/comms/team/upload`, {
      method: 'POST',
      credentials: 'include',
      headers: { 'X-Requested-With': 'XMLHttpRequest' },
      body: formData
    });
    const data = await this.parseResponseJson(response);
    if (!response.ok) {
      const err = new Error(data.message || `Upload failed (HTTP ${response.status})`);
      err.status = response.status;
      err.data = data;
      throw err;
    }
    return data;
  }

  async getCommsNotifications(params = {}) {
    const clean = {};
    Object.keys(params || {}).forEach((k) => {
      if (params[k] !== undefined && params[k] !== null && params[k] !== '') {
        clean[k] = String(params[k]);
      }
    });
    const qs = new URLSearchParams(clean).toString();
    return this.fetchAPI(`/comms/notifications${qs ? '?' + qs : ''}`, { cache: 'no-store' });
  }

  async updateCommsNotificationStatus(id, status) {
    return this.fetchAPI(`/comms/notifications/${encodeURIComponent(id)}/status`, {
      method: 'PATCH',
      body: JSON.stringify({ status }),
      noRetry: true
    });
  }

  async bulkUpdateCommsNotifications(payload = {}) {
    return this.fetchAPI('/comms/notifications/bulk-status', {
      method: 'POST',
      body: JSON.stringify(payload || {}),
      noRetry: true
    });
  }

  async replyToMessage(id, replyContent) {
    return this.fetchAPI(`/messages/${id}/reply`, {
      method: 'PUT',
      body: JSON.stringify({ replyContent })
    });
  }

  async markMessageAsRead(id) {
    return this.fetchAPI(`/messages/${id}/read`, {
      method: 'PUT'
    });
  }

  // Upload (HttpOnly cookie authenticated)
  async uploadFile(file, type = 'media', onProgress = null) {
    if (typeof onProgress === 'function') {
      return this.uploadWithProgress(`/upload/${encodeURIComponent(type)}`, file, onProgress);
    }
    const formData = new FormData();
    formData.append('file', file);

    const response = await fetch(`${API_CONFIG.BASE_URL}/upload/${encodeURIComponent(type)}`, {
      method: 'POST',
      credentials: 'include',
      headers: { 'X-Requested-With': 'XMLHttpRequest' },
      body: formData
    });

    const data = await this.parseResponseJson(response);
    if (!response.ok) {
      throw new Error(data.message || `Upload failed (HTTP ${response.status})`);
    }
    return data;
  }

  async uploadResume(file) {
    return this.uploadFile(file, 'resume');
  }

  // Themes & Settings
  async getPublicThemes() {
    return this.fetchAPI('/public/themes', { cache: 'no-store' });
  }

  async getAdminThemes() {
    return this.fetchAPI('/admin/themes', { cache: 'no-store' });
  }

  async createAdminTheme(data) {
    return this.fetchAPI('/admin/themes', {
      method: 'POST',
      body: JSON.stringify(data)
    });
  }

  async updateAdminTheme(id, data) {
    return this.fetchAPI(`/admin/themes/${encodeURIComponent(id)}`, {
      method: 'PUT',
      body: JSON.stringify(data)
    });
  }

  async activateAdminTheme(id, data = {}) {
    return this.fetchAPI(`/admin/themes/${encodeURIComponent(id)}/activate`, {
      method: 'PATCH',
      body: JSON.stringify(data)
    });
  }

  async deleteAdminTheme(id) {
    return this.fetchAPI(`/admin/themes/${encodeURIComponent(id)}`, {
      method: 'DELETE'
    });
  }

  async resetAdminTheme(id = 'all') {
    const endpoint = id && id !== 'all'
      ? `/admin/themes/${encodeURIComponent(id)}/reset`
      : '/admin/themes/reset';
    return this.fetchAPI(endpoint, { method: 'POST' });
  }

  // Settings
  async getAdminSettings() {
    return this.fetchAPI('/admin/settings', { cache: 'no-store' });
  }

  async updateSettings(settingsData) {
    return this.fetchAPI('/admin/settings', {
      method: 'PUT',
      body: JSON.stringify(settingsData)
    });
  }

  async resetAdminSettings(section = 'all') {
    return this.fetchAPI('/admin/settings/reset', {
      method: 'POST',
      body: JSON.stringify({ section })
    });
  }

  async previewMaintenancePage(draftPayload = {}) {
    return this.fetchAPI('/admin/maintenance/preview', {
      method: 'POST',
      body: JSON.stringify(draftPayload),
      noRetry: true
    });
  }

  async previewEmailBranding(payload = {}) {
    return this.fetchAPI('/admin/email-branding/preview', {
      method: 'POST',
      body: JSON.stringify(payload || {}),
      noRetry: true
    });
  }

  async sendTestEmailBranding(payload = {}) {
    return this.fetchAPI('/admin/email-branding/test', {
      method: 'POST',
      body: JSON.stringify(payload || {}),
      timeoutMs: 25000,
      noRetry: true
    });
  }

  // System & Monitoring
  async getMonitoringOverview() {
    return this.fetchAPI('/admin/monitoring/overview', { cache: 'no-store' });
  }

  async getMonitoringErrors(params = {}) {
    const clean = {};
    Object.keys(params || {}).forEach((k) => {
      if (params[k] !== undefined && params[k] !== null && params[k] !== '') {
        clean[k] = String(params[k]);
      }
    });
    const qs = new URLSearchParams(clean).toString();
    return this.fetchAPI(`/admin/monitoring/errors${qs ? '?' + qs : ''}`, { cache: 'no-store' });
  }

  async getMonitoringError(id) {
    return this.fetchAPI(`/admin/monitoring/errors/${encodeURIComponent(id)}`, { cache: 'no-store' });
  }

  async updateMonitoringErrorStatus(id, status) {
    return this.fetchAPI(`/admin/monitoring/errors/${encodeURIComponent(id)}/status`, {
      method: 'PATCH',
      body: JSON.stringify({ status }),
      noRetry: true
    });
  }

  async bulkResolveMonitoringErrors(payload = {}) {
    return this.fetchAPI('/admin/monitoring/errors/bulk-resolve', {
      method: 'POST',
      body: JSON.stringify(payload || {}),
      noRetry: true
    });
  }

  async addMonitoringErrorNote(id, note) {
    return this.fetchAPI(`/admin/monitoring/errors/${encodeURIComponent(id)}/notes`, {
      method: 'POST',
      body: JSON.stringify({ note }),
      noRetry: true
    });
  }

  async investigateMonitoringError(id) {
    return this.fetchAPI(`/admin/monitoring/errors/${encodeURIComponent(id)}/investigate`, {
      method: 'POST',
      timeoutMs: 30000,
      noRetry: true
    });
  }

  async runMonitoringCleanup() {
    return this.fetchAPI('/admin/monitoring/cleanup', { method: 'POST', noRetry: true });
  }

  async getMonitoringEvents(params = {}) {
    const clean = {};
    Object.keys(params || {}).forEach((k) => {
      if (params[k] !== undefined && params[k] !== null && params[k] !== '') {
        clean[k] = String(params[k]);
      }
    });
    const qs = new URLSearchParams(clean).toString();
    return this.fetchAPI(`/admin/monitoring/events${qs ? '?' + qs : ''}`, { cache: 'no-store' });
  }

  async getMonitoringHealth() {
    return this.fetchAPI('/admin/monitoring/health', { cache: 'no-store' });
  }

  async runMonitoringHealthCheck() {
    return this.fetchAPI('/admin/monitoring/health/check', { method: 'POST', timeoutMs: 18000, noRetry: true });
  }

  async getMonitoringPerformance() {
    return this.fetchAPI('/admin/monitoring/performance', { cache: 'no-store' });
  }

  async getMonitoringNotifications() {
    return this.fetchAPI('/admin/monitoring/notifications', { cache: 'no-store' });
  }

  async updateMonitoringNotifications(config) {
    return this.fetchAPI('/admin/monitoring/notifications', {
      method: 'PUT',
      body: JSON.stringify(config),
      noRetry: true
    });
  }

  async testMonitoringNotifications(channel = 'all') {
    return this.fetchAPI('/admin/monitoring/notifications/test', {
      method: 'POST',
      body: JSON.stringify({ channel }),
      noRetry: true
    });
  }
}

// Create global API instance
const api = new PortfolioAPI();
if (typeof window !== 'undefined') {
  window.api = api;
  window.API_CONFIG = API_CONFIG;
  window.PortfolioAPI = PortfolioAPI;

  // Lightweight privacy-safe frontend error & Web Vitals reporter
  if (!window.GeeoohClientMonitor) {
    window.GeeoohClientMonitor = (function () {
      const recentHashes = new Map();
      let fcpMs = null;

      try {
        if (typeof PerformanceObserver === 'function') {
          const po = new PerformanceObserver((list) => {
            for (const entry of list.getEntries()) {
              if (entry.name === 'first-contentful-paint') {
                fcpMs = Math.round(entry.startTime);
              }
            }
          });
          po.observe({ type: 'paint', buffered: true });
        }
      } catch (_) {}

      function postSafe(path, bodyObj) {
        try {
          const url = `${API_CONFIG.BASE_URL}${path}`;
          const payload = JSON.stringify(bodyObj);
          if (typeof navigator !== 'undefined' && typeof navigator.sendBeacon === 'function') {
            const blob = new Blob([payload], { type: 'application/json' });
            if (navigator.sendBeacon(url, blob)) return;
          }
          fetch(url, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'XMLHttpRequest' },
            body: payload,
            keepalive: true,
            credentials: 'same-origin'
          }).catch(() => {});
        } catch (_) {}
      }

      function reportError(info = {}) {
        try {
          const msg = String(info.message || 'Unknown client error').slice(0, 600);
          const type = String(info.errorType || 'ClientError').slice(0, 80);
          const route = String(info.route || (window.location.pathname + window.location.search)).slice(0, 200);
          const dedupeKey = `${type}|${msg.slice(0, 140)}|${route}`;
          const now = Date.now();
          const last = recentHashes.get(dedupeKey) || 0;
          if (now - last < 8000) return;
          recentHashes.set(dedupeKey, now);
          if (recentHashes.size > 60) {
            const firstKey = recentHashes.keys().next().value;
            recentHashes.delete(firstKey);
          }

          postSafe('/public/monitoring/client-error', {
            category: info.category || 'frontend',
            severity: info.severity || 'error',
            module: info.module || 'browser',
            errorType: type,
            message: msg,
            stackTrace: String(info.stackTrace || info.stack || '').slice(0, 2400),
            route,
            pagePath: (window.location.pathname || '/').slice(0, 140),
            statusCode: Number(info.statusCode || 0) || 0,
            requestId: String(info.requestId || ''),
            context: info.context || {}
          });
        } catch (_) {}
      }

      function sendVitals() {
        try {
          const nav = performance.getEntriesByType && performance.getEntriesByType('navigation')[0];
          if (!nav) return;
          const loadEventMs = Math.round(nav.loadEventEnd > 0 ? nav.loadEventEnd : nav.domComplete);
          const ttfbMs = Math.round(nav.responseStart || 0);
          const domContentLoadedMs = Math.round(nav.domContentLoadedEventEnd || nav.domInteractive || 0);
          if (loadEventMs <= 0 && ttfbMs <= 0) return;
          postSafe('/public/monitoring/vitals', {
            path: (window.location.pathname || '/').slice(0, 140),
            ttfbMs: Math.max(0, ttfbMs),
            domContentLoadedMs: Math.max(0, domContentLoadedMs),
            loadEventMs: Math.max(0, loadEventMs),
            fcpMs: fcpMs !== null ? Math.max(0, fcpMs) : null
          });
        } catch (_) {}
      }

      window.addEventListener('error', (event) => {
        if (event && event.target && event.target !== window && (event.target.tagName === 'IMG' || event.target.tagName === 'SCRIPT' || event.target.tagName === 'LINK')) {
          return;
        }
        const err = event?.error;
        reportError({
          category: 'frontend',
          severity: 'error',
          module: 'window-error',
          errorType: err?.name || 'UncaughtError',
          message: err?.message || event?.message || 'Uncaught script error',
          stackTrace: err?.stack || `${event?.filename || ''}:${event?.lineno || 0}:${event?.colno || 0}`,
          context: { lineno: event?.lineno || 0, colno: event?.colno || 0 }
        });
      });

      window.addEventListener('unhandledrejection', (event) => {
        const reason = event?.reason;
        const msg = reason?.message || (typeof reason === 'string' ? reason : 'Unhandled promise rejection');
        const stack = String(reason?.stack || '');
        if (stack.includes('/@vite/client') && /WebSocket closed without opened/i.test(String(msg))) {
          return;
        }
        reportError({
          category: 'frontend',
          severity: 'error',
          module: 'promise-rejection',
          errorType: reason?.name || 'UnhandledPromiseRejection',
          message: msg,
          stackTrace: stack
        });
      });

      if (document.readyState === 'complete') {
        setTimeout(sendVitals, 200);
      } else {
        window.addEventListener('load', () => setTimeout(sendVitals, 250), { once: true });
      }

      function reportRecovery(routePath) {
        try {
          postSafe('/public/monitoring/client-error', {
            category: 'system',
            severity: 'info',
            module: 'client-api',
            errorType: 'ServiceRecovered',
            message: `Backend recovered and responded on ${routePath || '/public/settings'}`,
            route: `GET ${routePath || '/public/settings'}`,
            pagePath: (window.location.pathname || '/').slice(0, 140),
            statusCode: 200,
            context: { recovered: true }
          });
        } catch (_) {}
      }

      return { reportError, reportRecovery, sendVitals };
    })();
  }
}
