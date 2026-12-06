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

// ===== API HELPER CLASS =====
class PortfolioAPI {
  constructor() {
    this.user = null;
  }

  // Get auth headers (session relies on HttpOnly cookie; no tokens in localStorage)
  getHeaders() {
    return {
      'Content-Type': 'application/json',
      'X-Requested-With': 'XMLHttpRequest'
    };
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

  // Generic fetch with retry
  async fetchAPI(endpoint, options = {}, retryCount = 0) {
    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), API_CONFIG.TIMEOUT);

    try {
      const response = await fetch(`${API_CONFIG.BASE_URL}${endpoint}`, {
        credentials: 'include',
        ...options,
        headers: {
          ...this.getHeaders(),
          ...options.headers
        },
        signal: controller.signal
      });

      clearTimeout(timeoutId);

      const data = await this.parseResponseJson(response);

      // Handle 401 - Preserve explicit server message for auth endpoints (e.g. bad credentials)
      if (response.status === 401) {
        this.user = null;
        const ep = String(endpoint || '');
        const isAuthAttempt =
          ep.startsWith('/auth/login') || ep.startsWith('/auth/bootstrap') || ep.startsWith('/auth/register');
        const err = new Error(
          data.message || (isAuthAttempt ? 'Invalid admin email or password.' : 'Session expired. Please sign in again.')
        );
        err.status = 401;
        err.data = data;
        throw err;
      }

      if (!response.ok) {
        const err = new Error(data.message || `Request failed (HTTP ${response.status})`);
        err.status = response.status;
        err.data = data;
        throw err;
      }

      return data;
    } catch (error) {
      clearTimeout(timeoutId);

      // Retry logic for network/timeout errors
      if (error.name === 'AbortError' && retryCount < API_CONFIG.RETRY_ATTEMPTS) {
        return this.fetchAPI(endpoint, options, retryCount + 1);
      }

      throw error;
    }
  }

  // Authentication (HttpOnly cookie managed server-side)
  async getMe() {
    try {
      const response = await fetch(`${API_CONFIG.BASE_URL}/auth/me`, {
        method: 'GET',
        credentials: 'include',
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

  async bootstrapAdmin(email, password, name) {
    const data = await this.fetchAPI('/auth/bootstrap', {
      method: 'POST',
      body: JSON.stringify({ email, password, name })
    });
    if (data.success) {
      this.user = data.user || null;
    }
    return data;
  }

  async login(email, password, rememberMe = false) {
    const data = await this.fetchAPI('/auth/login', {
      method: 'POST',
      body: JSON.stringify({ email, password, rememberMe: Boolean(rememberMe) })
    });

    if (data.success) {
      this.user = data.user || null;
    }

    return data;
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
      window.location.href = '/pages/admin/login.html';
    }
  }

  isAuthenticated() {
    return !!this.user;
  }

  getCurrentUser() {
    return this.user;
  }

  // Public API endpoints
  async getPublicProjects() {
    return this.fetchAPI('/public/projects');
  }

  async getPublicProject(slug) {
    return this.fetchAPI(`/public/projects/${slug}`);
  }

  async getFeaturedProjects() {
    return this.fetchAPI('/public/projects/featured');
  }

  async getPublicBlogs(page = 1, limit = 10) {
    return this.fetchAPI(`/public/blogs?page=${page}&limit=${limit}`);
  }

  async getPublicBlog(slug) {
    return this.fetchAPI(`/public/blogs/${encodeURIComponent(slug)}`);
  }

  async getBlogLikeStatus(slug) {
    return this.fetchAPI(`/public/blogs/${encodeURIComponent(slug)}/like`);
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
    return this.fetchAPI('/public/skills');
  }

  async getExperiences() {
    return this.fetchAPI('/public/experiences');
  }

  async getTestimonials() {
    return this.fetchAPI('/public/testimonials');
  }

  async getSettings() {
    return this.fetchAPI('/public/settings');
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
    return this.fetchAPI('/admin/stats');
  }

  async getAdminActivity(limit = 30) {
    return this.fetchAPI(`/admin/activity?limit=${limit}`);
  }

  // Projects CRUD & GitHub Import
  async getProjects(params = {}) {
    const queryString = new URLSearchParams(params).toString();
    return this.fetchAPI(`/projects${queryString ? '?' + queryString : ''}`);
  }

  async getProject(id) {
    return this.fetchAPI(`/projects/${encodeURIComponent(id)}`);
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
    return this.fetchAPI(`/blogs${queryString ? '?' + queryString : ''}`);
  }

  async getBlog(id) {
    return this.fetchAPI(`/blogs/${encodeURIComponent(id)}`);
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
  async getAdminSkills() { return this.fetchAPI('/admin/skills'); }
  async createSkill(data) { return this.fetchAPI('/admin/skills', { method: 'POST', body: JSON.stringify(data) }); }
  async updateSkill(id, data) { return this.fetchAPI(`/admin/skills/${encodeURIComponent(id)}`, { method: 'PUT', body: JSON.stringify(data) }); }
  async deleteSkill(id) { return this.fetchAPI(`/admin/skills/${encodeURIComponent(id)}`, { method: 'DELETE' }); }

  // Experiences CRUD
  async getAdminExperiences() { return this.fetchAPI('/admin/experiences'); }
  async createExperience(data) { return this.fetchAPI('/admin/experiences', { method: 'POST', body: JSON.stringify(data) }); }
  async updateExperience(id, data) { return this.fetchAPI(`/admin/experiences/${encodeURIComponent(id)}`, { method: 'PUT', body: JSON.stringify(data) }); }
  async deleteExperience(id) { return this.fetchAPI(`/admin/experiences/${encodeURIComponent(id)}`, { method: 'DELETE' }); }

  // Testimonials CRUD
  async getAdminTestimonials() { return this.fetchAPI('/admin/testimonials'); }
  async createTestimonial(data) { return this.fetchAPI('/admin/testimonials', { method: 'POST', body: JSON.stringify(data) }); }
  async updateTestimonial(id, data) { return this.fetchAPI(`/admin/testimonials/${encodeURIComponent(id)}`, { method: 'PUT', body: JSON.stringify(data) }); }
  async deleteTestimonial(id) { return this.fetchAPI(`/admin/testimonials/${encodeURIComponent(id)}`, { method: 'DELETE' }); }

  // Newsletter Admin
  async getNewsletterSubscribers(params = {}) {
    const qs = new URLSearchParams(params).toString();
    return this.fetchAPI(`/admin/newsletter${qs ? '?' + qs : ''}`);
  }
  async updateNewsletterSubscriber(id, data) {
    return this.fetchAPI(`/admin/newsletter/${encodeURIComponent(id)}`, { method: 'PATCH', body: JSON.stringify(data) });
  }
  async deleteNewsletterSubscriber(id) {
    return this.fetchAPI(`/admin/newsletter/${encodeURIComponent(id)}`, { method: 'DELETE' });
  }

  // Users / RBAC Admin
  async getAdminUsers() { return this.fetchAPI('/admin/users'); }
  async createAdminUser(data) { return this.fetchAPI('/admin/users', { method: 'POST', body: JSON.stringify(data) }); }
  async updateAdminUser(id, data) { return this.fetchAPI(`/admin/users/${encodeURIComponent(id)}`, { method: 'PUT', body: JSON.stringify(data) }); }
  async deleteAdminUser(id) { return this.fetchAPI(`/admin/users/${encodeURIComponent(id)}`, { method: 'DELETE' }); }

  // Private Admin AI Copilot
  async getAdminAiState() { return this.fetchAPI('/admin/ai/state'); }
  async sendAdminAiMessage(payload) { return this.fetchAPI('/admin/ai/chat', { method: 'POST', body: JSON.stringify(payload) }); }
  async clearAdminAiHistory() { return this.fetchAPI('/admin/ai/history', { method: 'DELETE' }); }
  async createAdminAiInstruction(payload) { return this.fetchAPI('/admin/ai/instructions', { method: 'POST', body: JSON.stringify(payload) }); }
  async updateAdminAiInstruction(id, payload) { return this.fetchAPI(`/admin/ai/instructions/${encodeURIComponent(id)}`, { method: 'PUT', body: JSON.stringify(payload) }); }
  async deleteAdminAiInstruction(id) { return this.fetchAPI(`/admin/ai/instructions/${encodeURIComponent(id)}`, { method: 'DELETE' }); }
  async approveAdminAiProposal(id) { return this.fetchAPI(`/admin/ai/proposals/${encodeURIComponent(id)}/approve`, { method: 'POST' }); }
  async rejectAdminAiProposal(id) { return this.fetchAPI(`/admin/ai/proposals/${encodeURIComponent(id)}/reject`, { method: 'POST' }); }

  // Media Library & Uploads
  async getAdminMedia() { return this.fetchAPI('/admin/media'); }
  async deleteAdminMedia(id) { return this.fetchAPI(`/admin/media/${encodeURIComponent(id)}`, { method: 'DELETE' }); }

  // Messages
  async getMessages(params = {}) {
    const queryString = new URLSearchParams(params).toString();
    return this.fetchAPI(`/messages${queryString ? '?' + queryString : ''}`);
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
  async uploadFile(file, type = 'media') {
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
    return this.fetchAPI('/public/themes');
  }

  async getAdminThemes() {
    return this.fetchAPI('/admin/themes');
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
    return this.fetchAPI('/admin/settings');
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
}

// Create global API instance
const api = new PortfolioAPI();
if (typeof window !== 'undefined') {
  window.api = api;
  window.API_CONFIG = API_CONFIG;
  window.PortfolioAPI = PortfolioAPI;
}
