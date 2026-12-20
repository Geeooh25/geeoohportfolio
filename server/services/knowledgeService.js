const fs = require('fs');
const path = require('path');
const cmsStore = require('./cmsStoreService');

const DATA_DIR = path.resolve(__dirname, '../../data');
const WATCHED_FILES = [
  path.join(DATA_DIR, 'cms-data.json'),
  path.join(DATA_DIR, 'ai-knowledge.json'),
  path.join(DATA_DIR, 'admin-ai.json')
];

let cache = {
  data: null,
  expiresAt: 0,
  signature: ''
};

const CACHE_TTL_MS = 15 * 1000;

function getDataFilesSignature() {
  return WATCHED_FILES.map((fp) => {
    try {
      return fs.existsSync(fp) ? String(fs.statSync(fp).mtimeMs) : '0';
    } catch (_) {
      return '0';
    }
  }).join(':');
}

function invalidateKnowledgeCache() {
  cache = {
    data: null,
    expiresAt: 0,
    signature: ''
  };
}

async function getPortfolioKnowledge(forceRefresh = false) {
  const now = Date.now();
  const signature = getDataFilesSignature();
  if (!forceRefresh && cache.data && now < cache.expiresAt && cache.signature === signature) {
    return cache.data;
  }

  let projects = [];
  try {
    const projectSyncService = require('./projectSyncService');
    projects = (await projectSyncService.listPublicProjects({})).slice(0, 20);
  } catch (_) {
    projects = (cmsStore.listProjects({ includeDrafts: false }) || []).slice(0, 20);
  }
  const skills = (cmsStore.listSkills({ includeHidden: false }) || []).slice(0, 40);
  const experiences = (cmsStore.listExperiences({ includeHidden: false }) || []).slice(0, 15);
  const testimonials = (cmsStore.listTestimonials({ includeHidden: false }) || []).slice(0, 10);
  const blogsData = cmsStore.listBlogs({ includeDrafts: false, limit: 10 });
  const blogs = (Array.isArray(blogsData) ? blogsData : blogsData?.blogs || []).slice(0, 10);
  const settings = cmsStore.getSettings({ isAdmin: false });

  const knowledge = {
    owner: {
      name: settings?.heroSection?.title || 'Ganiyu Usman',
      brand: settings?.siteName || 'GEEOOH',
      role: settings?.heroSection?.subtitle || 'Full-Stack Software Engineer',
      bio: settings?.heroSection?.description || 'Building scalable applications, real-time systems, and premium digital experiences.',
      email: settings?.contactInfo?.email || 'ganiyuusman43@gmail.com',
      github: settings?.socialLinks?.github || 'https://github.com/geeooh25'
    },
    projects,
    skills,
    experiences,
    testimonials,
    blogs
  };

  cache = {
    data: knowledge,
    expiresAt: now + CACHE_TTL_MS,
    signature
  };

  return knowledge;
}

function buildKnowledgePromptContext(knowledge) {
  const parts = [];
  parts.push(`OWNER PROFILE:
- Name: ${knowledge.owner.name} (Brand: ${knowledge.owner.brand})
- Role: ${knowledge.owner.role}
- Summary: ${knowledge.owner.bio}
- Contact Email: ${knowledge.owner.email}
- GitHub: ${knowledge.owner.github}`);

  if (knowledge.projects?.length) {
    parts.push('PUBLISHED PROJECTS:\n' + knowledge.projects.map((p, idx) => {
      const tech = (p.technologies || []).join(', ');
      const live = p.links?.live ? ` | Live: ${p.links.live}` : '';
      const repo = p.links?.github ? ` | GitHub: ${p.links.github}` : '';
      return `${idx + 1}. ${p.title} (${p.category || 'project'}) — ${p.description || ''}${tech ? ` [Tech: ${tech}]` : ''}${live}${repo}`;
    }).join('\n'));
  }

  if (knowledge.skills?.length) {
    parts.push('SKILLS:\n' + knowledge.skills.map((s) => `- ${s.name} (${s.category || 'general'}, ${s.level || 0}%)`).join('\n'));
  }

  if (knowledge.experiences?.length) {
    parts.push('EXPERIENCE & EDUCATION:\n' + knowledge.experiences.map((e) => {
      const period = `${e.startDate ? new Date(e.startDate).getFullYear() : ''}–${e.current ? 'Present' : (e.endDate ? new Date(e.endDate).getFullYear() : '')}`;
      return `- [${e.type}] ${e.title} at ${e.organization || ''} (${period}): ${e.description || ''}`;
    }).join('\n'));
  }

  if (knowledge.testimonials?.length) {
    parts.push('TESTIMONIALS:\n' + knowledge.testimonials.map((t) =>
      `- ${t.name} (${t.role || ''}, ${t.company || ''}): "${t.quote}"`
    ).join('\n'));
  }

  if (knowledge.blogs?.length) {
    parts.push('RECENT BLOG POSTS:\n' + knowledge.blogs.map((b) =>
      `- ${b.title} (/blog/${b.slug}): ${b.excerpt || ''}`
    ).join('\n'));
  }

  return parts.join('\n\n');
}

async function searchPortfolioKnowledge(query) {
  const q = String(query || '').toLowerCase().trim();
  const k = await getPortfolioKnowledge();
  if (!q) return k;

  const matchesText = (txt) => String(txt || '').toLowerCase().includes(q);
  return {
    projects: (k.projects || []).filter((p) =>
      matchesText(p.title) || matchesText(p.description) || matchesText(p.category) || (p.technologies || []).some(matchesText)
    ),
    skills: (k.skills || []).filter((s) => matchesText(s.name) || matchesText(s.category)),
    experiences: (k.experiences || []).filter((e) => matchesText(e.title) || matchesText(e.organization) || matchesText(e.description)),
    blogs: (k.blogs || []).filter((b) => matchesText(b.title) || matchesText(b.excerpt) || matchesText(b.category))
  };
}

const { retrieveRelevantKnowledge, sanitizeUntrustedText } = require('./personalKnowledge');
const { getRelevantReposForQuery, formatGitHubPromptBlock } = require('./githubService');
const { getConfig } = require('./runtimeConfigService');

async function buildContextualKnowledgePrompt(knowledge, userQuery = '') {
  const parts = [];
  const personal = retrieveRelevantKnowledge(userQuery);
  parts.push(personal.text);

  const portfolioBlock = buildKnowledgePromptContext(knowledge);
  if (portfolioBlock) {
    parts.push(portfolioBlock);
  }

  const cfg = getConfig();
  if (cfg.features?.githubIntel !== false) {
    const relevantRepos = getRelevantReposForQuery(userQuery, 4);
    const repoBlock = formatGitHubPromptBlock(relevantRepos);
    if (repoBlock) {
      parts.push(repoBlock);
    }
  }

  return {
    knowledgeContext: parts.join('\n\n'),
    communicationPreferences: personal.communicationPreferences
  };
}

module.exports = {
  getPortfolioKnowledge,
  invalidateKnowledgeCache,
  buildKnowledgePromptContext,
  buildContextualKnowledgePrompt,
  searchPortfolioKnowledge,
  sanitizeUntrustedText
};
