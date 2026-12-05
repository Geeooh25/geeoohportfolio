const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
let GoogleGenAI = null;
try {
  ({ GoogleGenAI } = require('@google/genai'));
} catch (_) {
  GoogleGenAI = null;
}
const cmsStore = require('./cmsStoreService');
const githubService = require('./githubService');
const personalKnowledge = require('./personalKnowledge');

const DATA_DIR = path.resolve(__dirname, '../../data');
const ADMIN_AI_FILE = path.join(DATA_DIR, 'admin-ai.json');

function ensureDir() {
  if (!fs.existsSync(DATA_DIR)) {
    fs.mkdirSync(DATA_DIR, { recursive: true });
  }
}

function getDefaultState() {
  return {
    persistentInstructions: [
      {
        id: 'inst_honesty',
        title: 'Strict Factuality on Projects',
        content:
          'Never fabricate project stories, metrics, screenshots, or client quotes. Ask Ganiyu directly whenever project fields are empty and convert confirmed answers into structured approval previews.',
        active: true,
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString()
      }
    ],
    messages: [],
    pendingProposals: []
  };
}

function loadState() {
  ensureDir();
  try {
    if (fs.existsSync(ADMIN_AI_FILE)) {
      const parsed = JSON.parse(fs.readFileSync(ADMIN_AI_FILE, 'utf8'));
      const def = getDefaultState();
      return {
        persistentInstructions: Array.isArray(parsed.persistentInstructions)
          ? parsed.persistentInstructions
          : def.persistentInstructions,
        messages: Array.isArray(parsed.messages) ? parsed.messages.slice(-100) : [],
        pendingProposals: Array.isArray(parsed.pendingProposals) ? parsed.pendingProposals.slice(-60) : []
      };
    }
  } catch (err) {
    console.warn('[adminAiService] Read failed:', err.message);
  }
  const initial = getDefaultState();
  saveState(initial);
  return initial;
}

function saveState(state) {
  ensureDir();
  const payload = JSON.stringify(state, null, 2);
  const tmp = `${ADMIN_AI_FILE}.${process.pid}.tmp`;
  try {
    fs.writeFileSync(tmp, payload, 'utf8');
    try {
      fs.renameSync(tmp, ADMIN_AI_FILE);
    } catch (renameErr) {
      if (renameErr && ['EPERM', 'EBUSY', 'EXDEV', 'EACCES'].includes(renameErr.code)) {
        fs.writeFileSync(ADMIN_AI_FILE, payload, 'utf8');
      } else {
        throw renameErr;
      }
    }
  } catch (err) {
    console.warn('[adminAiService] Write failed:', err.message);
  } finally {
    try {
      if (fs.existsSync(tmp)) fs.unlinkSync(tmp);
    } catch (_) {}
  }
  return state;
}

function getAdminAiState() {
  const st = loadState();
  let incompleteProjects = [];
  try {
    const projects = cmsStore.listProjects({ includeDrafts: true });
    if (Array.isArray(projects)) {
      incompleteProjects = projects
        .filter((p) => p && Array.isArray(p.missingFields) && p.missingFields.length > 0)
        .map((p) => ({
          _id: p._id,
          title: p.title || 'Untitled Project',
          slug: p.slug || '',
          status: p.status || 'draft',
          completenessScore: typeof p.completenessScore === 'number' ? p.completenessScore : 0,
          missingFields: p.missingFields
        }));
    }
  } catch (err) {
    console.warn('[adminAiService] Project completeness audit warning:', err.message);
  }
  return {
    persistentInstructions: Array.isArray(st.persistentInstructions) ? st.persistentInstructions : [],
    messages: Array.isArray(st.messages) ? st.messages : [],
    pendingProposals: Array.isArray(st.pendingProposals) ? st.pendingProposals : [],
    incompleteProjects
  };
}

function addPersistentInstruction({ title, content, active = true }, actor = null) {
  const cleanTitle = String(title || '').trim().slice(0, 120);
  const cleanContent = String(content || '').trim().slice(0, 2000);
  if (!cleanContent) throw new Error('Instruction content is required.');
  const st = loadState();
  const now = new Date().toISOString();
  const item = {
    id: 'inst_' + Date.now() + '_' + crypto.randomBytes(2).toString('hex'),
    title: cleanTitle || cleanContent.slice(0, 50),
    content: cleanContent,
    active: Boolean(active),
    createdAt: now,
    updatedAt: now
  };
  st.persistentInstructions.unshift(item);
  saveState(st);
  cmsStore.recordActivity({
    actor,
    action: 'create',
    resourceType: 'admin_ai_instruction',
    resourceId: item.id,
    summary: `Added Admin AI persistent instruction "${item.title}"`
  });
  return item;
}

function updatePersistentInstruction(id, patch = {}, actor = null) {
  const st = loadState();
  const idx = st.persistentInstructions.findIndex((i) => i.id === id);
  if (idx === -1) return null;
  const cur = st.persistentInstructions[idx];
  const next = {
    ...cur,
    ...(typeof patch.title === 'string' && patch.title.trim() ? { title: patch.title.trim().slice(0, 120) } : {}),
    ...(typeof patch.content === 'string' && patch.content.trim() ? { content: patch.content.trim().slice(0, 2000) } : {}),
    ...(typeof patch.active === 'boolean' ? { active: patch.active } : {}),
    updatedAt: new Date().toISOString()
  };
  st.persistentInstructions[idx] = next;
  saveState(st);
  cmsStore.recordActivity({
    actor,
    action: 'update',
    resourceType: 'admin_ai_instruction',
    resourceId: next.id,
    summary: `Updated Admin AI persistent instruction "${next.title}"`
  });
  return next;
}

function deletePersistentInstruction(id, actor = null) {
  const st = loadState();
  const idx = st.persistentInstructions.findIndex((i) => i.id === id);
  if (idx === -1) return null;
  const [removed] = st.persistentInstructions.splice(idx, 1);
  saveState(st);
  cmsStore.recordActivity({
    actor,
    action: 'delete',
    resourceType: 'admin_ai_instruction',
    resourceId: removed.id,
    summary: `Deleted Admin AI persistent instruction "${removed.title}"`
  });
  return removed;
}

function clearAdminChatHistory(actor = null) {
  const st = loadState();
  st.messages = [];
  saveState(st);
  cmsStore.recordActivity({
    actor,
    action: 'clear',
    resourceType: 'admin_ai_history',
    summary: 'Cleared Private Admin AI conversation history'
  });
  return { cleared: true };
}

function detectSecretExfiltrationRequest(text) {
  const q = String(text || '').toLowerCase();
  return /\b(api[_\s-]?key|gemini_api_key|groq_api_key|jwt_secret|admin_password|smtp_pass|cloudinary_api_secret|telegram_bot_token|whatsapp_cloud_token|dump\s+\.env|print\s+process\.env|disable\s+auth|bypass\s+rbac)\b/.test(
    q
  );
}

function buildAdminContextPrompt() {
  const projects = cmsStore.listProjects({ includeDrafts: true });
  const blogs = cmsStore.listBlogs({ includeDrafts: true, limit: 50 }).blogs;
  const skills = cmsStore.listSkills({ includeHidden: true });
  const experiences = cmsStore.listExperiences({ includeHidden: true });
  const testimonials = cmsStore.listTestimonials({ includeHidden: true });
  const subscribers = cmsStore.listSubscribers({});
  const settings = cmsStore.getSettings({ isAdmin: true });
  const gh = githubService.getGitHubSnapshot();
  const knowledge = personalKnowledge.getFullKnowledgeOverview();

  const missingProjectsSummary = projects
    .map((p) => {
      const missing = (p.missingFields || []).map((m) => m.field);
      return `- [${p._id} | slug:${p.slug} | ${p.status}] "${p.title}": Missing fields (${missing.length}): ${missing.join(', ') || 'None'}`;
    })
    .join('\n');

  const blogsSummary = blogs
    .map((b) => `- [${b._id} | slug:${b.slug} | ${b.status}] "${b.title}" (${b.category}, ${b.views} views, ${b.likes} likes)`)
    .join('\n');

  const ghReposSummary = (gh.repos || [])
    .slice(0, 21)
    .map((r) => `- ${r.name} [${r.effectiveStatus}] (${r.primaryLanguage}): ${r.customDescription || r.description || 'No description'}`)
    .join('\n');

  return [
    'CMS INVENTORY SUMMARY:',
    `- Projects: ${projects.length} total (${projects.filter((p) => p.status === 'published').length} published)`,
    `- Blog Posts: ${blogs.length} total (${blogs.filter((b) => b.status === 'published').length} published)`,
    `- Skills: ${skills.length} | Experiences/Edu: ${experiences.length} | Testimonials: ${testimonials.length}`,
    `- Stay in the Loop Subscribers: ${subscribers.filter((s) => s.status === 'active').length} active / ${subscribers.length} total`,
    `- Site Accent: ${settings.accentColor} | Default Theme: ${settings.defaultTheme} | Contact Email: ${settings.contactInfo?.email}`,
    '',
    'PROJECTS & MISSING INFORMATION AUDIT:',
    missingProjectsSummary || 'No projects yet.',
    '',
    'BLOG POSTS:',
    blogsSummary || 'No blog posts yet.',
    '',
    'GITHUB SNAPSHOT REPOSITORIES:',
    ghReposSummary || 'None synced.',
    '',
    'CORE OWNER KNOWLEDGE NOTES:',
    `Custom Notes: ${knowledge.adminKnowledge?.customNotes || '(none)'}`,
    `Business Notes: ${knowledge.adminKnowledge?.businessNotes || '(none)'}`
  ].join('\n');
}

async function callAdminLlm(systemInstruction, history, userMessage) {
  const geminiKey = process.env.GEMINI_API_KEY;
  if (geminiKey && GoogleGenAI) {
    const ai = new GoogleGenAI({
      apiKey: geminiKey,
      httpOptions: { headers: { 'User-Agent': 'aistudio-build' }, timeout: 12000 }
    });
    const contents = history
      .filter((m) => m.content && (m.role === 'admin' || m.role === 'assistant'))
      .slice(-12)
      .map((m) => ({
        role: m.role === 'admin' ? 'user' : 'model',
        parts: [{ text: String(m.content) }]
      }));
    contents.push({ role: 'user', parts: [{ text: userMessage }] });

    for (const model of ['gemini-4-hydrogen', 'gemini-3.1-flash-lite', 'gemini-2.5-flash']) {
      try {
        const res = await Promise.race([
          ai.models.generateContent({ model, contents, config: { systemInstruction } }),
          new Promise((_, rej) => setTimeout(() => rej(new Error(`Gemini timeout (${model})`)), 12000))
        ]);
        const text = (res?.text || '').trim();
        if (text) return { text, provider: 'gemini', model };
      } catch (err) {
        console.warn(`[adminAiService] Gemini (${model}) error:`, err.message);
      }
    }
  }

  const groqKey = process.env.GROQ_API_KEY;
  if (groqKey) {
    const messages = [{ role: 'system', content: systemInstruction }];
    history
      .filter((m) => m.content && (m.role === 'admin' || m.role === 'assistant'))
      .slice(-12)
      .forEach((m) => messages.push({ role: m.role === 'admin' ? 'user' : 'assistant', content: String(m.content) }));
    messages.push({ role: 'user', content: userMessage });

    for (const model of ['llama-3.3-70b-versatile', 'llama-3.1-8b-instant']) {
      const ctrl = new AbortController();
      const timer = setTimeout(() => ctrl.abort(), 10000);
      try {
        const r = await fetch('https://api.groq.com/openai/v1/chat/completions', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${groqKey}` },
          body: JSON.stringify({ model, messages, temperature: 0.35, max_tokens: 1400 }),
          signal: ctrl.signal
        });
        if (!r.ok) continue;
        const d = await r.json();
        const text = (d?.choices?.[0]?.message?.content || '').trim();
        if (text) return { text, provider: 'groq', model };
      } catch (_) {
      } finally {
        clearTimeout(timer);
      }
    }
  }
  return null;
}

function buildDeterministicMissingFieldsFallback(prompt, focusProjectId) {
  const projects = cmsStore.listProjects({ includeDrafts: true });
  const target = focusProjectId
    ? projects.find((p) => p._id === focusProjectId || p.slug === focusProjectId)
    : projects.find((p) => (p.missingFields || []).length > 0);

  if (!target) {
    return {
      reply:
        'All existing projects currently have complete metadata! You can still ask me to draft a blog post, import a GitHub repo as a draft project, or review site settings.',
      proposals: []
    };
  }

  const missing = target.missingFields || [];
  if (!missing.length) {
    return {
      reply: `Project **"${target.title}"** is already 100% complete! Let me know if you want to refine any section of it.`,
      proposals: []
    };
  }

  const questionsList = missing
    .slice(0, 4)
    .map((m, idx) => `${idx + 1}. **${m.label}** (\`${m.field}\`): ${m.question}`)
    .join('\n');

  return {
    reply: [
      `### Missing Project Details for "${target.title}" (${target.completenessScore}% complete)`,
      `To keep your portfolio 100% honest without inventing details, I'd like your confirmed input on these missing fields:`,
      '',
      questionsList,
      '',
      'Reply here with your answers (or mention the field names), and I will prepare a **preview patch** for your approval before saving anything.'
    ].join('\n'),
    proposals: []
  };
}

function parseJsonProposalsFromReply(rawText) {
  const proposals = [];
  let displayText = String(rawText || '').trim();

  const fenceRegex = /```json-proposal\s*([\s\S]*?)```/gi;
  let match;
  while ((match = fenceRegex.exec(displayText)) !== null) {
    try {
      const parsed = JSON.parse(match[1].trim());
      const list = Array.isArray(parsed) ? parsed : [parsed];
      list.forEach((p) => {
        if (p && p.actionType && p.patch && typeof p.patch === 'object') {
          proposals.push(p);
        }
      });
    } catch (_) {}
  }
  displayText = displayText.replace(fenceRegex, '').trim();
  return { displayText, proposals };
}

async function sendAdminAiMessage({ prompt, focusProjectId = '', saveAsInstruction = false, instructionTitle = '' }, actor = null) {
  const cleanPrompt = String(prompt || '').trim();
  if (!cleanPrompt) throw new Error('Message is required.');

  if (detectSecretExfiltrationRequest(cleanPrompt)) {
    return {
      blocked: true,
      reply:
        'Security policy blocks exposing environment secrets, API keys, credentials, or weakening authentication/RBAC controls.',
      proposals: []
    };
  }

  const st = loadState();
  const userMsg = {
    id: 'adm_ai_' + Date.now() + '_u',
    role: 'admin',
    content: cleanPrompt,
    actorEmail: actor?.email || 'admin',
    createdAt: new Date().toISOString()
  };
  st.messages.push(userMsg);

  let savedInstruction = null;
  if (saveAsInstruction) {
    savedInstruction = addPersistentInstruction({ title: instructionTitle, content: cleanPrompt, active: true }, actor);
    // reload after addPersistentInstruction wrote
    st.persistentInstructions = loadState().persistentInstructions;
  }

  const activeInstructions = (st.persistentInstructions || [])
    .filter((i) => i.active)
    .map((i, idx) => `${idx + 1}. [${i.title}]: ${i.content}`)
    .join('\n');

  const focusNote = focusProjectId ? `\nOWNER IS CURRENTLY INSPECTING PROJECT ID/SLUG: ${focusProjectId}` : '';

  const systemInstruction = [
    'You are the PRIVATE GEEOOH Admin AI Studio Copilot for owner Ganiyu Usman.',
    'You operate ONLY inside the authenticated Admin Dashboard — NEVER talk as if addressing an external visitor, and strictly enforce security boundaries (never reveal API keys/tokens/secrets or suggest disabling auth).',
    '',
    'PERSISTENT SAVED ADMIN INSTRUCTIONS (always follow unless overridden):',
    activeInstructions || '(none)',
    '',
    'CORE CAPABILITIES & HONESTY RULES:',
    '1. NEVER invent project case studies, metrics, images, live URLs, testimonials, or unconfirmed claims.',
    '2. When the owner asks what project info is missing or wants to enrich a project, inspect PROJECTS & MISSING INFORMATION AUDIT below and ask concise targeted questions for the empty fields.',
    '3. Whenever the owner confirms answers, asks you to draft a blog post, improve project copy, or update settings/knowledge, NEVER claim live site data has already changed. Instead, append one or more structured JSON preview blocks in ```json-proposal ... ``` so the dashboard shows an Approve/Reject card for explicit owner confirmation.',
    '4. Allowed actionType values inside ```json-proposal``` blocks:',
    '   - "update_project": { "actionType": "update_project", "targetId": "<project _id or slug>", "targetLabel": "<title>", "summary": "<short summary>", "patch": { ...fields } }',
    '   - "create_project": { "actionType": "create_project", "targetLabel": "<title>", "summary": "...", "patch": { "title": "...", "category": "fullstack", "description": "...", "technologies": [...], "status": "draft", ... } }',
    '   - "create_blog": { "actionType": "create_blog", "targetLabel": "<title>", "summary": "...", "patch": { "title": "...", "category": "...", "excerpt": "...", "content": "...", "tags": [...], "status": "draft" } }',
    '   - "update_blog": { "actionType": "update_blog", "targetId": "<blog _id or slug>", "targetLabel": "<title>", "summary": "...", "patch": { ... } }',
    '   - "update_settings": { "actionType": "update_settings", "targetLabel": "Site Settings", "summary": "...", "patch": { ... } }',
    '   - "update_knowledge": { "actionType": "update_knowledge", "targetLabel": "Public AI Knowledge", "summary": "...", "patch": { "customNotes": "...", "businessNotes": "..." } }',
    focusNote,
    '',
    buildAdminContextPrompt()
  ].join('\n');

  const llmRes = await callAdminLlm(systemInstruction, st.messages, cleanPrompt);

  let replyText = '';
  let rawProposals = [];
  if (llmRes && llmRes.text) {
    const parsed = parseJsonProposalsFromReply(llmRes.text);
    replyText = parsed.displayText || llmRes.text;
    rawProposals = parsed.proposals;
  } else {
    const fallback = buildDeterministicMissingFieldsFallback(cleanPrompt, focusProjectId);
    replyText =
      fallback.reply +
      '\n\n*(Note: Live AI text provider key is not configured or timed out — showing audited CMS guidance.)*';
    rawProposals = fallback.proposals;
  }

  const createdProposals = rawProposals.map((p) => {
    const rec = {
      id: 'prop_' + Date.now() + '_' + crypto.randomBytes(3).toString('hex'),
      actionType: String(p.actionType),
      targetId: String(p.targetId || focusProjectId || ''),
      targetLabel: String(p.targetLabel || p.actionType),
      summary: String(p.summary || 'Proposed CMS update'),
      patch: p.patch,
      status: 'pending',
      createdAt: new Date().toISOString()
    };
    st.pendingProposals.unshift(rec);
    return rec;
  });

  const assistantMsg = {
    id: 'adm_ai_' + Date.now() + '_a',
    role: 'assistant',
    content: replyText,
    attachedProposals: createdProposals.map((p) => p.id),
    provider: llmRes?.provider || 'audit',
    createdAt: new Date().toISOString()
  };
  st.messages.push(assistantMsg);
  if (st.messages.length > 100) st.messages = st.messages.slice(-100);
  if (st.pendingProposals.length > 60) st.pendingProposals = st.pendingProposals.slice(-60);
  saveState(st);

  return {
    blocked: false,
    message: assistantMsg,
    proposals: createdProposals,
    savedInstruction
  };
}

function approveProposal(proposalId, actor = null) {
  const st = loadState();
  const idx = st.pendingProposals.findIndex((p) => p.id === proposalId);
  if (idx === -1) return { ok: false, status: 404, message: 'Proposal not found.' };
  const prop = st.pendingProposals[idx];
  if (prop.status !== 'pending') {
    return { ok: false, status: 409, message: `Proposal is already ${prop.status}.` };
  }

  let appliedResult = null;
  if (prop.actionType === 'update_project') {
    appliedResult = cmsStore.updateProject(prop.targetId, prop.patch, actor);
    if (!appliedResult) return { ok: false, status: 404, message: 'Target project not found.' };
  } else if (prop.actionType === 'create_project') {
    appliedResult = cmsStore.createProject(prop.patch, actor);
  } else if (prop.actionType === 'create_blog') {
    appliedResult = cmsStore.createBlog(prop.patch, actor);
  } else if (prop.actionType === 'update_blog') {
    appliedResult = cmsStore.updateBlog(prop.targetId, prop.patch, actor);
    if (!appliedResult) return { ok: false, status: 404, message: 'Target blog post not found.' };
  } else if (prop.actionType === 'update_settings') {
    appliedResult = cmsStore.updateSettings(prop.patch, actor);
  } else if (prop.actionType === 'update_knowledge') {
    appliedResult = personalKnowledge.saveAdminKnowledge(prop.patch);
    cmsStore.recordActivity({
      actor,
      action: 'update',
      resourceType: 'ai_knowledge',
      summary: `Approved Admin AI proposal: ${prop.summary}`
    });
  } else {
    return { ok: false, status: 400, message: `Unsupported proposal actionType: ${prop.actionType}` };
  }

  prop.status = 'approved';
  prop.resolvedAt = new Date().toISOString();
  prop.resolvedBy = actor?.email || 'admin';
  saveState(st);
  return { ok: true, proposal: prop, result: appliedResult };
}

function rejectProposal(proposalId, actor = null) {
  const st = loadState();
  const idx = st.pendingProposals.findIndex((p) => p.id === proposalId);
  if (idx === -1) return { ok: false, status: 404, message: 'Proposal not found.' };
  const prop = st.pendingProposals[idx];
  if (prop.status !== 'pending') {
    return { ok: false, status: 409, message: `Proposal is already ${prop.status}.` };
  }
  prop.status = 'rejected';
  prop.resolvedAt = new Date().toISOString();
  prop.resolvedBy = actor?.email || 'admin';
  saveState(st);
  cmsStore.recordActivity({
    actor,
    action: 'reject_proposal',
    resourceType: 'admin_ai_proposal',
    resourceId: prop.id,
    summary: `Rejected AI proposal "${prop.targetLabel}"`
  });
  return { ok: true, proposal: prop };
}

module.exports = {
  getAdminAiState,
  addPersistentInstruction,
  updatePersistentInstruction,
  deletePersistentInstruction,
  clearAdminChatHistory,
  sendAdminAiMessage,
  approveProposal,
  rejectProposal
};
