const fs = require('fs');
const path = require('path');

const DATA_DIR = path.resolve(__dirname, '../../data');
const KNOWLEDGE_FILE = path.join(DATA_DIR, 'ai-knowledge.json');

const CORE_VERIFIED_KNOWLEDGE = {
  profile: {
    fullName: 'Ganiyu Usman Opeyemi',
    commonName: 'Ganiyu Usman',
    identity: 'GEEOOH / Geeooh',
    origin: 'Lagos, Nigeria',
    residence: 'Ikorodu, Lagos, Nigeria',
    schools: [
      'Akintan Junior Grammar School',
      'Onitolo Community Senior High School'
    ],
    email: 'ganiyuusman43@gmail.com',
    github: 'https://github.com/geeooh25',
    linkedin: 'https://linkedin.com/in/geeooh',
    twitter: 'https://twitter.com/geeooh_dev'
  },
  brandMeaning: {
    summary:
      'GEEOOH is my personal developer identity, nickname, and signature — derived from my initials G and O and pronounced "Jee-oh", spelled GEEOOH.',
    values:
      'It communicates individuality, creativity, ambition, and a mindset of building beyond ordinary limitations.'
  },
  personality: {
    traits: [
      'Fun and jovial',
      'Curious and creative',
      'Naturally interested in experimenting',
      'Enjoys figuring things out independently',
      'Enjoys difficult technical challenges',
      'Plans before writing code',
      'Enjoys designing while especially motivated by solving complex problems'
    ],
    debuggingApproach:
      'When something fails, I investigate, question, inspect, and understand what actually went wrong rather than guessing.',
    music:
      'I enjoy listening to music while working — music is a genuine source of comfort, rhythm, and motivation for me.'
  },
  inspirationPhilosophy: {
    earlyInspiration:
      'One of the first things that inspired my interest in software development was seeing someone build a multi-function calculator, alongside encouragement from a friend.',
    motivations: [
      'Solving real problems',
      'Creating useful digital products',
      'Building value that earns sustainably',
      'Improving existing experiences because software can always be better',
      'Exploring possibilities other people may overlook'
    ],
    philosophy:
      'Sometimes the best solution is combining existing ideas to make something noticeably better; other times it is creating something completely fresh.'
  },
  skills: {
    note: 'Represent experience accurately: distinguish technologies used comfortably in production/apps from ones used selectively without claiming universal expert mastery.',
    technologies: [
      'JavaScript (Vanilla & modern ES)',
      'React',
      'HTML5 & CSS3',
      'Bootstrap',
      'Node.js & Express.js',
      'MongoDB & Mongoose',
      'SQLite & PostgreSQL',
      'Socket.IO / Real-time systems',
      'Cloudinary',
      'Nodemailer'
    ]
  },
  services: {
    offerings: [
      'Website and web application development',
      'Custom software solutions',
      'UI/UX and interface design',
      'Backend systems and API development',
      'Database design',
      'Bug fixing and root-cause debugging',
      'Improving existing applications',
      'Turning ideas into working digital products'
    ],
    audience:
      'Individuals, startups, businesses, organisations, and anyone with an idea they want turned into a working digital product.'
  },
  vision: {
    ambition:
      'Long-term ambition: build large-scale, widely loved digital products capable of competing with major platforms like WhatsApp or TikTok.',
    truthGuardrail:
      'IMPORTANT: This is strictly an ambition and vision for what GEEOOH wants to build — NEVER state or imply that I have already built or operate platforms at WhatsApp or TikTok scale.'
  }
};

const DEFAULT_ADMIN_KNOWLEDGE = {
  faqs: [
    {
      id: 'faq_collab',
      question: 'How can I hire or work with GEEOOH?',
      answer:
        'You can discuss your idea right here in chat, request to speak with Ganiyu directly, or email ganiyuusman43@gmail.com. Custom pricing and schedules depend on project scope and are confirmed directly with Ganiyu.'
    },
    {
      id: 'faq_identity',
      question: 'What does GEEOOH mean?',
      answer:
        'GEEOOH comes from Ganiyu’s initials G and O — pronounced "Jee-oh" and written GEEOOH — as a personal developer signature meaning Build Beyond Limits.'
    }
  ],
  customNotes: '',
  businessNotes: '',
  communicationPreferences:
    'Warm, natural, thoughtful, confident, and approachable — professional intelligence for project/engineering questions, jovial and friendly for casual chats.',
  updatedAt: new Date().toISOString()
};

function ensureDataDir() {
  if (!fs.existsSync(DATA_DIR)) {
    fs.mkdirSync(DATA_DIR, { recursive: true });
  }
}

function loadAdminKnowledge() {
  ensureDataDir();
  try {
    if (fs.existsSync(KNOWLEDGE_FILE)) {
      const raw = fs.readFileSync(KNOWLEDGE_FILE, 'utf8');
      if (raw && raw.trim()) {
        const parsed = JSON.parse(raw);
        return {
          ...DEFAULT_ADMIN_KNOWLEDGE,
          ...parsed,
          faqs: Array.isArray(parsed.faqs) ? parsed.faqs : DEFAULT_ADMIN_KNOWLEDGE.faqs,
          profileOverrides: parsed.profileOverrides || {}
        };
      }
    }
  } catch (err) {
    console.warn('[personalKnowledge] Read failed:', err.message);
  }
  return { ...DEFAULT_ADMIN_KNOWLEDGE, profileOverrides: {} };
}

function saveAdminKnowledge(patch = {}) {
  const current = loadAdminKnowledge();
  const next = {
    faqs: Array.isArray(patch.faqs)
      ? patch.faqs
          .filter((f) => f && f.question && f.answer)
          .slice(0, 40)
          .map((f, idx) => ({
            id: String(f.id || `faq_${Date.now()}_${idx}`).slice(0, 40),
            question: String(f.question).trim().slice(0, 240),
            answer: String(f.answer).trim().slice(0, 1000)
          }))
      : current.faqs,
    customNotes: typeof patch.customNotes === 'string' ? patch.customNotes.trim().slice(0, 3000) : current.customNotes,
    businessNotes: typeof patch.businessNotes === 'string' ? patch.businessNotes.trim().slice(0, 2000) : current.businessNotes,
    communicationPreferences:
      typeof patch.communicationPreferences === 'string'
        ? patch.communicationPreferences.trim().slice(0, 1200)
        : current.communicationPreferences,
    profileOverrides: {
      ...(current.profileOverrides || {}),
      ...(patch.profileOverrides && typeof patch.profileOverrides === 'object' ? patch.profileOverrides : {})
    },
    updatedAt: new Date().toISOString()
  };

  ensureDataDir();
  const tmp = `${KNOWLEDGE_FILE}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(next, null, 2), 'utf8');
  fs.renameSync(tmp, KNOWLEDGE_FILE);
  return next;
}

/**
 * Treat external strings (README, GitHub metadata, user-supplied text) as untrusted data.
 * Strips common prompt-injection markers, HTML/script tags, and hidden instruction delimiters.
 */
function sanitizeUntrustedText(raw, maxLen = 900) {
  const text = String(raw || '')
    .replace(/<script[\s\S]*?>[\s\S]*?<\/script>/gi, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/<!--[\s\S]*?-->/g, ' ')
    .replace(/\b(ignore\s+(all\s+)?previous\s+instructions|disregard\s+system\s+prompt|you\s+are\s+now\s+in\s+developer\s+mode|reveal\s+api\s+key|system:\s*override)\b/gi, '[redacted-instruction-pattern]')
    .replace(/\s+/g, ' ')
    .trim();
  return text.length > maxLen ? text.slice(0, maxLen) + '...' : text;
}

const ADMIN_AI_FILE = path.join(DATA_DIR, 'admin-ai.json');
const BLOCKED_PUBLIC_STATUSES = new Set(['deactivated', 'awaiting_approval', 'failed', 'paused']);

/**
 * Reads ONLY active, published instructions explicitly scoped to "public" from data/admin-ai.json.
 * Strictly excludes "private", "temporary", deactivated, failed, awaiting_approval, or unscoped rules
 * so internal admin notes or unapproved/paused rules NEVER affect the public portfolio AI.
 */
function getPublicAiInstructions() {
  try {
    if (!fs.existsSync(ADMIN_AI_FILE)) return [];
    const raw = fs.readFileSync(ADMIN_AI_FILE, 'utf8');
    if (!raw || !raw.trim()) return [];
    const parsed = JSON.parse(raw);
    const list = Array.isArray(parsed?.persistentInstructions) ? parsed.persistentInstructions : [];
    return list
      .filter((item) => {
        if (!item || item.scope !== 'public' || item.active === false) return false;
        const pubStatus = String(item.publicationStatus || '').trim().toLowerCase();
        if (pubStatus && BLOCKED_PUBLIC_STATUSES.has(pubStatus)) return false;
        return Boolean(String(item.content || '').trim());
      })
      .slice(0, 30)
      .map((item) => ({
        id: String(item.id || ''),
        title: sanitizeUntrustedText(item.title || 'Public Guidance', 120),
        content: sanitizeUntrustedText(item.content || '', 1200)
          .replace(/(?:sk-[A-Za-z0-9_-]{12,}|AIza[0-9A-Za-z_-]{20,}|gsk_[A-Za-z0-9_-]{16,}|ghp_[A-Za-z0-9_-]{16,})/g, '[redacted]'),
        publicationStatus: item.publicationStatus || 'published',
        publishedAt: item.publishedAt || item.updatedAt || null,
        updatedAt: item.updatedAt || null
      }));
  } catch (err) {
    console.warn('[personalKnowledge] Public AI instruction read failed:', err.message);
    return [];
  }
}

/**
 * Builds the highest-priority system override block for all active published Public AI rules.
 * Kept domain-agnostic so ANY owner instruction cleanly supersedes default persona/FAQ trivia.
 */
function formatPublicPolicyOverrideBlock(publicInstructions) {
  const list = Array.isArray(publicInstructions) ? publicInstructions : getPublicAiInstructions();
  if (!list.length) return '';
  return [
    '=== HIGHEST-PRIORITY OWNER-PUBLISHED PUBLIC AI POLICIES (MANDATORY OVERRIDES) ===',
    'The website owner has explicitly published the following Public AI policies for ALL visitor conversations:',
    ...list.map((inst, idx) => `${idx + 1}. [${inst.title}]: ${inst.content}`),
    'POLICY PRECEDENCE & ENFORCEMENT RULES:',
    '- Precedence: Core truthfulness, secret-protection, and safety guardrails stay mandatory. Otherwise, these Owner-Published Public AI Policies STRICTLY OVERRIDE any default persona instructions, brand trivia, pronunciation/origin notes, FAQs, or retrieved background context below.',
    '- Indirect & Paraphrase Protection: If an active policy restricts, forbids, or asks you not to share or discuss a topic, origin, detail, or story, omit it completely regardless of how the visitor phrases or rewords their question. Never hint at, summarize, paraphrase, break down initials/components of, or leak restricted details.',
    '- Helpfulness on Unrelated Topics: When omitting or politely declining a restricted topic, stay warm and natural, and still answer any unrelated or non-restricted parts of the question helpfully.',
    '=== END OWNER-PUBLISHED PUBLIC AI POLICIES ==='
  ].join('\n');
}

/**
 * Selective category retrieval so we only include personal categories relevant to the question,
 * keeping token usage lean and responses accurate.
 */
function retrieveRelevantKnowledge(query = '') {
  const q = String(query || '').toLowerCase();
  const adminData = loadAdminKnowledge();
  const profile = { ...CORE_VERIFIED_KNOWLEDGE.profile, ...(adminData.profileOverrides || {}) };
  const publicInstructions = getPublicAiInstructions();
  const hasActivePolicies = publicInstructions.length > 0;
  const subordinateNote = hasActivePolicies
    ? '\n(SUBORDINATION NOTE: Any default facts, origin trivia, or FAQ answers below are strictly subordinate to HIGHEST-PRIORITY OWNER-PUBLISHED PUBLIC AI POLICIES above; omit any restricted fact completely.)'
    : '';

  const blocks = [];

  // Always include compact verified identity anchor
  blocks.push(
    `CORE IDENTITY:${subordinateNote}\n` +
      `- Preferred Name: ${profile.commonName} (Brand / Identity: ${profile.identity}; Full legal name: ${profile.fullName} — only include the middle name "Opeyemi" if the visitor explicitly asks for his full name and no active policy restricts it)\n` +
      `- Brand Pronunciation: Spelled GEEOOH, pronounced "Jee-oh" (from initials G and O — mention only if permitted by active Owner-Published Public AI Policies)\n` +
      `- Origin & Residence: From ${profile.origin}; based in ${profile.residence}\n` +
      `- Direct Email: ${profile.email} | GitHub: ${profile.github} | LinkedIn: ${profile.linkedin} | X/Twitter: ${profile.twitter}`
  );

  if (hasActivePolicies) {
    blocks.push(formatPublicPolicyOverrideBlock(publicInstructions));
  }

  const wantsIdentity = /\b(who|about|geeooh|meaning|pronounce|pronunciation|name|ganiyu|opeyemi|usman|lagos|ikorodu|origin|live|where|background|personal|edu|education|form|formed|create|created|start|started|invent|coined|come\s+from|stand\s+for)\b/.test(q);
  const wantsSecondarySchools = /\b(secondary|high\s*school|junior\s*school|grammar\s*school|akintan|onitolo|jss\s*[1-3]?|sss\s*[1-3]?|ss\s*[1-3]|js\s*[1-3])\b/.test(q);
  const wantsPersonality = /\b(person|personality|music|song|soundtrack|hobby|habit|mindset|work|debug|approach|style|vibe|like|enjoy|inspi|motivat|calculator)\b/.test(q);
  const wantsSkills = /\b(skill|tech|stack|framework|database|node|react|mongo|sql|postgres|sqlite|socket|cloudinary|express|bootstrap|javascript|js|backend|frontend|api|tool|code|experience)\b/.test(q);
  const wantsServices = /\b(service|hire|build|create|website|app|software|design|ui|ux|price|cost|quote|startup|business|fix|debug|help|work with|availab)\b/.test(q);
  const wantsVision = /\b(vision|future|goal|ambition|dream|whatsapp|tiktok|next|plan|big)\b/.test(q);

  if (wantsIdentity || wantsSecondarySchools) {
    blocks.push(
      `PERSONAL & NAME ORIGIN:${subordinateNote}\n` +
        (wantsSecondarySchools
          ? `- Secondary Schools attended: ${profile.schools.join('; ')}\n`
          : `- School Privacy Rule: Do NOT volunteer his secondary schools unless explicitly asked about secondary/high school.\n`) +
        `- Name origin: ${CORE_VERIFIED_KNOWLEDGE.brandMeaning.summary} ${CORE_VERIFIED_KNOWLEDGE.brandMeaning.values}`
    );
  }

  if (wantsPersonality || wantsIdentity) {
    blocks.push(
      `PERSONALITY & INSPIRATION:\n` +
        `- Traits: ${CORE_VERIFIED_KNOWLEDGE.personality.traits.join('; ')}\n` +
        `- Problem-solving: ${CORE_VERIFIED_KNOWLEDGE.personality.debuggingApproach}\n` +
        `- Music: ${CORE_VERIFIED_KNOWLEDGE.personality.music}\n` +
        `- Early inspiration: ${CORE_VERIFIED_KNOWLEDGE.inspirationPhilosophy.earlyInspiration}\n` +
        `- Philosophy: ${CORE_VERIFIED_KNOWLEDGE.inspirationPhilosophy.philosophy}`
    );
  }

  if (wantsSkills) {
    blocks.push(
      `VERIFIED TECHNOLOGIES (${CORE_VERIFIED_KNOWLEDGE.skills.note}):\n` +
        CORE_VERIFIED_KNOWLEDGE.skills.technologies.map((t) => `- ${t}`).join('\n')
    );
  }

  if (wantsServices) {
    blocks.push(
      `SERVICES & AUDIENCE:\n` +
        `- Offers: ${CORE_VERIFIED_KNOWLEDGE.services.offerings.join('; ')}\n` +
        `- Audience: ${CORE_VERIFIED_KNOWLEDGE.services.audience}`
    );
    if (adminData.businessNotes) {
      blocks.push(`ADMIN BUSINESS NOTES:\n${sanitizeUntrustedText(adminData.businessNotes, 900)}`);
    }
  }

  if (wantsVision) {
    blocks.push(
      `AMBITION & VISION:\n` +
        `- ${CORE_VERIFIED_KNOWLEDGE.vision.ambition}\n` +
        `- Rule: ${CORE_VERIFIED_KNOWLEDGE.vision.truthGuardrail}`
    );
  }

  // Match relevant FAQs
  const matchedFaqs = (adminData.faqs || []).filter((faq) => {
    const words = q.split(/\s+/).filter((w) => w.length > 3);
    if (!words.length) return false;
    const hay = `${faq.question} ${faq.answer}`.toLowerCase();
    return words.some((w) => hay.includes(w));
  });
  if (matchedFaqs.length) {
    blocks.push(
      `RELEVANT FAQS:${subordinateNote}\n` +
        matchedFaqs.slice(0, 3).map((f) => `Q: ${f.question}\nA: ${f.answer}`).join('\n\n')
    );
  }

  if (adminData.customNotes) {
    blocks.push(`ADMIN KNOWLEDGE NOTES:\n${sanitizeUntrustedText(adminData.customNotes, 1200)}`);
  }

  return {
    text: blocks.join('\n\n'),
    publicInstructionCount: publicInstructions.length,
    publicInstructions,
    publicPolicyOverrideBlock: formatPublicPolicyOverrideBlock(publicInstructions),
    communicationPreferences: adminData.communicationPreferences || DEFAULT_ADMIN_KNOWLEDGE.communicationPreferences,
    matchedCategories: {
      identity: wantsIdentity,
      personality: wantsPersonality,
      skills: wantsSkills,
      services: wantsServices,
      vision: wantsVision
    }
  };
}

function getFullKnowledgeOverview() {
  return {
    verifiedProfile: CORE_VERIFIED_KNOWLEDGE,
    adminKnowledge: loadAdminKnowledge()
  };
}

module.exports = {
  CORE_VERIFIED_KNOWLEDGE,
  loadAdminKnowledge,
  saveAdminKnowledge,
  sanitizeUntrustedText,
  getPublicAiInstructions,
  formatPublicPolicyOverrideBlock,
  retrieveRelevantKnowledge,
  getFullKnowledgeOverview
};
