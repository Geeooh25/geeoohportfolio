/**
 * portfolio.js - Portfolio Application Controller (Pure JS)
 */
class PortfolioApp {
  constructor() {
    this.projects = [];
    this.skills = [];
    this.settings = [];
    this._tmTimer = null;
    this.init();
  }

  async init() {
    this.hideLoadingScreen();
    await this.loadContent();
    this.initContactForm();
  }

  hideLoadingScreen() {
    const loadingScreen = document.getElementById('loadingScreen');
    if (loadingScreen) {
      setTimeout(() => { loadingScreen.classList.add('hidden'); }, 300);
    }
  }

  async loadContent() {
    try {
      await Promise.allSettled([
        this.loadProjects(),
        this.loadSkills(),
        this.loadTestimonials()
      ]);
    } catch (error) {
      console.warn('Failed to load portfolio content:', error);
    }
  }

  async loadProjects() {
    try {
      const data = await window.api.getPublicProjects();
      if (data.success && data.projects.length > 0) {
        this.projects = data.projects;
        this.renderProjects(data.projects);
      }
    } catch (e) {}
  }

  escapeHtml(str) {
    if (str === null || str === undefined) return '';
    return String(str)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  renderProjects(projects) {
    const gallery = document.getElementById('projectGallery');
    if (!gallery) return;

    gallery.innerHTML = projects.map(p => `
      <div class="gallery-card" style="background:var(--bg-card);border:1px solid var(--border-color);border-radius:16px;padding:20px;display:flex;flex-direction:column;justify-content:space-between;">
        <div>
          <div style="display:flex;align-items:center;justify-content:space-between;margin-bottom:10px;">
            <span style="font-size:11px;font-family:monospace;color:var(--accent-primary);text-transform:uppercase;background:var(--accent-soft);padding:2px 8px;border-radius:4px;">${this.escapeHtml(p.category)}</span>
            <span style="font-size:12px;color:var(--text-tertiary);">⭐ ${p.stats?.stars || 0}</span>
          </div>
          <h3 style="font-size:17px;font-weight:700;color:var(--text-primary);margin-bottom:8px;">${this.escapeHtml(p.title)}</h3>
          <p style="font-size:13px;color:var(--text-secondary);line-height:1.45;">${this.escapeHtml(p.description)}</p>
        </div>
        <div style="margin-top:18px;padding-top:14px;border-top:1px solid var(--border-color);display:flex;justify-content:space-between;align-items:center;">
          <div style="display:flex;gap:6px;flex-wrap:wrap;">
            ${(p.technologies || []).slice(0, 3).map(t => `<span style="font-size:11px;padding:2px 6px;background:var(--bg-tertiary);border-radius:4px;color:var(--text-secondary);">${this.escapeHtml(t)}</span>`).join('')}
          </div>
          <a href="/projects/${encodeURIComponent(p.slug || p._id)}" style="font-size:12px;color:var(--accent-primary);text-decoration:none;font-weight:600;">Case Study →</a>
        </div>
      </div>
    `).join('');
  }

  async loadSkills() {
    try {
      const data = await window.api.getSkills();
      if (data.success && data.skills) {
        this.skills = data.skills;
        this.renderSkills(data.skills);
      }
    } catch (e) {}
  }

  renderSkills(skills) {
    const cloud = document.getElementById('skillsCloud');
    if (!cloud) return;

    cloud.innerHTML = skills.map(s => `
      <div style="padding:10px 18px;border-radius:12px;background:var(--bg-card);border:1px solid var(--border-color);font-size:13px;font-weight:600;display:flex;align-items:center;gap:10px;">
        <span>${this.escapeHtml(s.name)}</span>
        <span style="font-size:11px;color:var(--accent-primary);font-family:monospace;">${Number(s.level) || 0}%</span>
      </div>
    `).join('');
  }

  async loadTestimonials() {
    try {
      const data = await window.api.fetchAPI('/public/testimonials');
      if (data.success && data.testimonials) {
        const tEl = document.getElementById('testimonialsContainer');
        if (tEl && data.testimonials.length > 0) {
          const t = data.testimonials[0];
          tEl.innerHTML = `
            <div style="padding:24px;border-radius:16px;background:var(--bg-card);border:1px solid var(--border-color);max-width:600px;margin:0 auto;text-align:center;">
              <p style="font-size:16px;font-style:italic;color:var(--text-primary);line-height:1.6;margin-bottom:16px;">“${this.escapeHtml(t.quote)}”</p>
              <h4 style="font-size:14px;font-weight:700;color:var(--accent-primary);">${this.escapeHtml(t.name)}</h4>
              <p style="font-size:12px;color:var(--text-tertiary);">${this.escapeHtml(t.role)}${t.company ? ' · ' + this.escapeHtml(t.company) : ''}</p>
            </div>
          `;
        }
      }
    } catch (e) {}
  }

  initContactForm() {
    const form = document.getElementById('contactForm');
    if (!form) return;
    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      const submitBtn = form.querySelector('.submit-btn');
      if (submitBtn) { submitBtn.disabled = true; submitBtn.innerHTML = 'Sending...'; }
      try {
        const result = await window.api.sendContactMessage({
          name: form.querySelector('#name').value,
          email: form.querySelector('#email').value,
          content: form.querySelector('#message').value
        });
        if (result.success) {
          window.Admin?.showToast('Message sent! Ganiyu will reply shortly. 🎉', 'success');
          form.reset();
        } else {
          window.Admin?.showToast('Failed to send. Try again.', 'error');
        }
      } catch (error) {
        window.Admin?.showToast('Failed to send. Try again.', 'error');
      }
      if (submitBtn) { submitBtn.disabled = false; submitBtn.innerHTML = 'Send Message'; }
    });
  }
}

document.addEventListener('DOMContentLoaded', () => {
  window.portfolioApp = new PortfolioApp();
});
