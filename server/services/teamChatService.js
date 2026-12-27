const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const cmsStore = require('./cmsStoreService');
const adminAuthService = require('./adminAuthService');
const commsPolicy = require('./commsPolicyService');

const TEAM_MESSAGE_EDIT_WINDOW_MS = 15 * 60 * 1000;

const DATA_DIR = path.resolve(__dirname, '../../data');
const TEAM_CHAT_FILE = path.join(DATA_DIR, 'team-chat.json');

const { writeAtomicSync } = require('./atomicJsonStore');

function ensureDir(dir) {
  if (!fs.existsSync(dir)) {
    fs.mkdirSync(dir, { recursive: true });
  }
}

function writeJsonAtomic(filePath, data) {
  return writeAtomicSync(filePath, data, {
    publicErrorMessage: 'Unable to save team messaging state right now. Please try again.'
  });
}

function getDefaultState() {
  return {
    version: 1,
    conversations: [],
    messages: [],
    attachmentOwners: {},
    revokedTeamFiles: [],
    updatedAt: new Date().toISOString()
  };
}

function loadState() {
  ensureDir(DATA_DIR);
  try {
    if (fs.existsSync(TEAM_CHAT_FILE)) {
      const raw = fs.readFileSync(TEAM_CHAT_FILE, 'utf8');
      if (raw && raw.trim()) {
        const parsed = JSON.parse(raw);
        return {
          version: Number(parsed.version || 1),
          conversations: Array.isArray(parsed.conversations) ? parsed.conversations : [],
          messages: Array.isArray(parsed.messages) ? parsed.messages : [],
          attachmentOwners: parsed.attachmentOwners && typeof parsed.attachmentOwners === 'object' ? parsed.attachmentOwners : {},
          revokedTeamFiles: Array.isArray(parsed.revokedTeamFiles) ? parsed.revokedTeamFiles : [],
          updatedAt: parsed.updatedAt || new Date().toISOString()
        };
      }
    }
  } catch (_) {}
  const def = getDefaultState();
  writeJsonAtomic(TEAM_CHAT_FILE, def);
  return def;
}

let mongoHydrated = false;

function isMongoReady() {
  try {
    const mongoose = require('mongoose');
    return Boolean(mongoose.connection && mongoose.connection.readyState === 1);
  } catch (_) {
    return false;
  }
}

function getTeamModels() {
  try {
    return {
      TeamConversation: require('../models/TeamConversation'),
      TeamMessage: require('../models/TeamMessage')
    };
  } catch (_) {
    return { TeamConversation: null, TeamMessage: null };
  }
}

function syncTeamConversationToMongoAsync(conv) {
  const { TeamConversation } = getTeamModels();
  if (!TeamConversation || !isMongoReady() || !conv?._id) return;
  TeamConversation.findOneAndUpdate(
    { _id: conv._id },
    { $set: conv },
    { upsert: true, new: true }
  ).catch(() => {});
}

function syncTeamMessageToMongoAsync(msg) {
  const { TeamMessage } = getTeamModels();
  if (!TeamMessage || !isMongoReady() || !msg?._id) return;
  TeamMessage.findOneAndUpdate(
    { _id: msg._id },
    { $set: msg },
    { upsert: true, new: true }
  ).catch(() => {});
}

async function hydrateFromMongoIfAvailable() {
  if (mongoHydrated || !isMongoReady()) return false;
  mongoHydrated = true;
  try {
    const { TeamConversation, TeamMessage } = getTeamModels();
    if (!TeamConversation || !TeamMessage) return false;
    const st = loadState();
    const [remoteConvs, remoteMsgs] = await Promise.all([
      TeamConversation.find({}).sort({ lastMessageAt: -1 }).limit(300).lean(),
      TeamMessage.find({}).sort({ createdAt: -1 }).limit(2000).lean()
    ]);

    let dirty = false;
    if (Array.isArray(remoteConvs) && remoteConvs.length) {
      const convMap = new Map(st.conversations.map((c) => [String(c._id), c]));
      for (const rc of remoteConvs) {
        const id = String(rc._id);
        const lc = convMap.get(id);
        if (!lc || new Date(rc.updatedAt || rc.lastMessageAt || 0).getTime() > new Date(lc.updatedAt || lc.lastMessageAt || 0).getTime()) {
          convMap.set(id, { ...rc, _id: id });
          dirty = true;
        }
      }
      st.conversations = Array.from(convMap.values());
    } else if (st.conversations.length) {
      st.conversations.forEach(syncTeamConversationToMongoAsync);
    }

    if (Array.isArray(remoteMsgs) && remoteMsgs.length) {
      const msgMap = new Map(st.messages.map((m) => [String(m._id), m]));
      for (const rm of remoteMsgs) {
        const id = String(rm._id);
        if (!msgMap.has(id)) {
          msgMap.set(id, { ...rm, _id: id });
          dirty = true;
        }
      }
      st.messages = Array.from(msgMap.values()).sort((a, b) => new Date(a.createdAt || 0) - new Date(b.createdAt || 0));
    } else if (st.messages.length) {
      st.messages.forEach(syncTeamMessageToMongoAsync);
    }

    if (dirty) {
      saveState(st);
    }
    return true;
  } catch (_) {
    return false;
  }
}

function saveState(state, { changedConversations = [], changedMessages = [] } = {}) {
  state.updatedAt = new Date().toISOString();
  writeJsonAtomic(TEAM_CHAT_FILE, state);
  changedConversations.forEach(syncTeamConversationToMongoAsync);
  changedMessages.forEach(syncTeamMessageToMongoAsync);
  return state;
}

function normalizeEmail(email) {
  return String(email || '').trim().toLowerCase();
}

function resolveUserEmail(user) {
  if (!user) return '';
  if (typeof user === 'string') return normalizeEmail(user);
  return normalizeEmail(user.email || user.sub || '');
}

function getTeamPermissions() {
  return commsPolicy.getEffectivePolicies().teamPermissions;
}

function isSharedCommunicationEnabled() {
  return Boolean(getTeamPermissions().sharedTeamCommunicationEnabled);
}

function isActiveMemberAccount(acc) {
  if (!acc) return false;
  if (acc.active === false) return false;
  if (String(acc.accessStatus || '').toLowerCase() === 'revoked') return false;
  if (acc.expiresAt && new Date(acc.expiresAt).getTime() <= Date.now()) return false;
  return true;
}

function listAllActiveMembers() {
  const users = typeof cmsStore.listUsers === 'function' ? cmsStore.listUsers({ includeExpired: false }) : [];
  const byEmail = new Map();

  for (const u of users) {
    if (!isActiveMemberAccount(u)) continue;
    const email = normalizeEmail(u.email);
    if (!email) continue;
    byEmail.set(email, {
      id: u.id || u._id || email,
      email,
      name: u.name || email,
      role: u.role || 'viewer',
      isOwner: Boolean(u.isOwner),
      isTemporary: Boolean(u.isTemporary),
      expiresAt: u.expiresAt || null,
      active: true
    });
  }

  // Ensure owner/bootstrap admin configured in auth service is included
  try {
    const primaryEmail = normalizeEmail(
      adminAuthService.getPrimaryOwnerEmail?.() || adminAuthService.getPrimaryAdminEmail?.() || ''
    );
    if (primaryEmail && !byEmail.has(primaryEmail)) {
      const owner = adminAuthService.findAccountByEmail(primaryEmail);
      if (owner && isActiveMemberAccount(owner)) {
        byEmail.set(primaryEmail, {
          id: owner.id || primaryEmail,
          email: primaryEmail,
          name: owner.name || 'Ganiyu Usman',
          role: owner.role || 'admin',
          isOwner: Boolean(owner.isOwner ?? true),
          isTemporary: false,
          expiresAt: null,
          active: true
        });
      }
    }
  } catch (_) {}

  return Array.from(byEmail.values()).sort((a, b) => {
    if (a.isOwner !== b.isOwner) return a.isOwner ? -1 : 1;
    const rank = { admin: 0, editor: 1, viewer: 2 };
    const rDiff = (rank[a.role] ?? 9) - (rank[b.role] ?? 9);
    if (rDiff !== 0) return rDiff;
    return String(a.name || a.email).localeCompare(String(b.name || b.email));
  });
}

function listDirectoryMembers(viewerActor = null) {
  const all = listAllActiveMembers();
  if (!viewerActor) return all;
  const perms = getTeamPermissions();
  return all.filter((m) => commsPolicy.isMemberDiscoverable(viewerActor, m, perms));
}

function findMemberByEmail(email) {
  const clean = normalizeEmail(email);
  if (!clean) return null;
  const members = listAllActiveMembers();
  const fromList = members.find((m) => m.email === clean);
  if (fromList) return fromList;
  const live = adminAuthService.findAccountByEmail(clean);
  if (!live || !isActiveMemberAccount(live)) return null;
  return {
    id: live.id || clean,
    email: clean,
    name: live.name || clean,
    role: live.role || 'viewer',
    isOwner: Boolean(live.isOwner),
    isTemporary: Boolean(live.isTemporary),
    expiresAt: live.expiresAt || null,
    active: true
  };
}

function resolveTeamPermsArg(permsOrShared) {
  if (permsOrShared && typeof permsOrShared === 'object') return permsOrShared;
  const perms = getTeamPermissions();
  if (typeof permsOrShared === 'boolean') {
    return { ...perms, sharedTeamCommunicationEnabled: permsOrShared };
  }
  return perms;
}

function canAccessConversation(conv, user, permsOrShared = null) {
  if (!conv || !user) return false;
  const email = resolveUserEmail(user);
  if (!email) return false;
  const perms = resolveTeamPermsArg(permsOrShared);
  const type = conv.type || 'direct';

  if (type === 'shared' || type === 'announcement') {
    return commsPolicy.canMemberJoinOrViewSharedChannel(conv, user, perms);
  }

  const participants = Array.isArray(conv.participantEmails) ? conv.participantEmails.map(normalizeEmail) : [];
  if (!participants.includes(email)) return false;

  if (type === 'direct') {
    if (commsPolicy.isOwnerActor(user)) return true;
    const otherEmail = participants.find((e) => e !== email) || '';
    const peerMember = findMemberByEmail(otherEmail) || { email: otherEmail, role: 'viewer' };
    if (commsPolicy.isOwnerActor(peerMember)) {
      if (commsPolicy.normalizeRole(user.role) === 'viewer' && perms.viewerMessagingMode === 'disabled') {
        return false;
      }
      return true;
    }
    return commsPolicy.isDirectMessageAllowed(user, peerMember, perms, {
      isExistingConversation: true,
      conversationCreatedAt: conv.createdAt
    });
  }

  if (type === 'group') {
    if (commsPolicy.normalizeRole(user.role) === 'viewer' && perms.viewerMessagingMode === 'disabled') {
      return false;
    }
    return true;
  }

  return true;
}

function canPostInConversation(conv, user, permsOrShared = null) {
  const perms = resolveTeamPermsArg(permsOrShared);
  if (!canAccessConversation(conv, user, perms)) return false;
  const role = commsPolicy.normalizeRole(user.role);
  if (role === 'viewer' && perms.viewerMessagingMode === 'disabled') {
    return false;
  }
  if (conv.type === 'announcement') {
    return role === 'admin' || role === 'editor' || Boolean(user.isOwner);
  }
  return true;
}

function ensureDefaultSharedChannels(st) {
  let changed = false;
  const now = new Date().toISOString();
  const defaults = [
    {
      _id: 'team_shared_general',
      type: 'shared',
      name: 'General Team',
      description: 'Workspace-wide collaboration channel for active GEEOOH team members.',
      isPrivate: false,
      participantEmails: [],
      createdByEmail: 'system@geeooh.local',
      createdByName: 'Workspace System',
      lastMessageText: '',
      lastMessageSenderName: '',
      lastMessageSenderEmail: '',
      lastMessageAt: now,
      createdAt: now,
      updatedAt: now
    },
    {
      _id: 'team_shared_announcements',
      type: 'announcement',
      name: 'Team Announcements',
      description: 'Important updates and operational notices from Workspace Owners and Editors.',
      isPrivate: false,
      participantEmails: [],
      createdByEmail: 'system@geeooh.local',
      createdByName: 'Workspace System',
      lastMessageText: '',
      lastMessageSenderName: '',
      lastMessageSenderEmail: '',
      lastMessageAt: now,
      createdAt: now,
      updatedAt: now
    }
  ];

  for (const ch of defaults) {
    if (!st.conversations.some((c) => c._id === ch._id)) {
      st.conversations.push(ch);
      changed = true;
    }
  }
  return changed;
}

function computeMessageStatusForSender(msg, conv, allMembers = []) {
  const senderEmail = normalizeEmail(msg.sender?.email);
  let targetEmails = [];
  if (conv.type === 'direct' || conv.type === 'group') {
    targetEmails = (conv.participantEmails || []).map(normalizeEmail).filter((e) => e && e !== senderEmail);
  } else {
    targetEmails = allMembers.map((m) => m.email).filter((e) => e && e !== senderEmail);
  }

  const readBy = Array.isArray(msg.readBy) ? msg.readBy.map((r) => normalizeEmail(r.email)) : [];
  const deliveredTo = Array.isArray(msg.deliveredTo) ? msg.deliveredTo.map((d) => normalizeEmail(d.email)) : [];

  if (targetEmails.length > 0 && targetEmails.some((e) => readBy.includes(e))) {
    return 'read';
  }
  if (targetEmails.length > 0 && targetEmails.some((e) => deliveredTo.includes(e))) {
    return 'delivered';
  }
  if (msg.deliveryStatus === 'failed') return 'failed';
  return 'sent';
}

function buildConversationView(conv, viewerEmail, messages = [], membersMap = new Map()) {
  const convMsgs = messages.filter((m) => m.conversationId === conv._id);
  const unreadCount = convMsgs.filter((m) => {
    const senderEmail = normalizeEmail(m.sender?.email);
    if (senderEmail === viewerEmail) return false;
    const readBy = Array.isArray(m.readBy) ? m.readBy : [];
    return !readBy.some((r) => normalizeEmail(r.email) === viewerEmail);
  }).length;

  const participantEmails = Array.isArray(conv.participantEmails)
    ? Array.from(new Set(conv.participantEmails.map(normalizeEmail).filter(Boolean)))
    : [];

  const participants = participantEmails.map((email) => {
    const m = membersMap.get(email);
    return m || { id: email, email, name: email, role: 'viewer', isOwner: false, active: false };
  });

  let displayName = conv.name || '';
  let peer = null;
  if (conv.type === 'direct') {
    const otherEmail = participantEmails.find((e) => e !== viewerEmail) || viewerEmail;
    peer = participants.find((p) => p.email === otherEmail) || { id: otherEmail, email: otherEmail, name: otherEmail, role: 'viewer', active: false };
    displayName = peer.name || peer.email || 'Direct Message';
  }

  return {
    _id: conv._id,
    conversationId: conv._id,
    type: conv.type,
    name: displayName || 'Team Channel',
    description: conv.description || '',
    isPrivate: conv.type === 'direct' || conv.type === 'group',
    participantEmails,
    participants,
    peer,
    createdByEmail: conv.createdByEmail || '',
    createdByName: conv.createdByName || '',
    unreadCount,
    totalMessages: convMsgs.length,
    lastMessageText: conv.lastMessageText || '',
    lastMessageSenderName: conv.lastMessageSenderName || '',
    lastMessageSenderEmail: conv.lastMessageSenderEmail || '',
    lastMessageAt: conv.lastMessageAt || conv.updatedAt || conv.createdAt,
    createdAt: conv.createdAt,
    updatedAt: conv.updatedAt
  };
}

function listConversationsForUser(user) {
  const st = loadState();
  const sharedEnabled = isSharedCommunicationEnabled();
  if (sharedEnabled) {
    const added = ensureDefaultSharedChannels(st);
    if (added) saveState(st);
  }

  const viewerEmail = resolveUserEmail(user);
  const members = listAllActiveMembers();
  const membersMap = new Map(members.map((m) => [m.email, m]));
  const perms = getTeamPermissions();

  const accessible = st.conversations
    .filter((c) => canAccessConversation(c, user, perms))
    .map((c) => buildConversationView(c, viewerEmail, st.messages, membersMap))
    .sort((a, b) => new Date(b.lastMessageAt || 0) - new Date(a.lastMessageAt || 0));

  const unreadTotal = accessible.reduce((sum, c) => sum + Number(c.unreadCount || 0), 0);

  return {
    sharedEnabled,
    teamPermissions: perms,
    conversations: accessible,
    unreadTotal
  };
}

function getConversationForUser(conversationId, user) {
  const st = loadState();
  const perms = getTeamPermissions();
  const sharedEnabled = Boolean(perms.sharedTeamCommunicationEnabled);
  if (sharedEnabled || commsPolicy.isOwnerActor(user)) {
    const added = ensureDefaultSharedChannels(st);
    if (added) saveState(st);
  }
  const conv = st.conversations.find((c) => c._id === conversationId);
  if (!conv) return { status: 404, message: 'Team conversation not found.' };
  if (!canAccessConversation(conv, user, perms)) {
    return {
      status: 403,
      message: (conv.type === 'shared' || conv.type === 'announcement') && !sharedEnabled
        ? 'Shared team communication is currently disabled by the Workspace Owner.'
        : 'You do not have permission to access this conversation.'
    };
  }
  const viewerEmail = resolveUserEmail(user);
  const members = listAllActiveMembers();
  const membersMap = new Map(members.map((m) => [m.email, m]));
  return {
    status: 200,
    sharedEnabled,
    teamPermissions: perms,
    conversation: buildConversationView(conv, viewerEmail, st.messages, membersMap),
    rawConversation: conv
  };
}

function createOrOpenConversation({ type = 'direct', name = '', description = '', participantEmails = [], targetEmail = '' } = {}, actor) {
  const actorEmail = resolveUserEmail(actor);
  if (!actorEmail) return { status: 401, message: 'Authentication required.' };
  const cleanType = ['direct', 'group', 'shared', 'announcement'].includes(type) ? type : 'direct';
  const perms = getTeamPermissions();
  const sharedEnabled = Boolean(perms.sharedTeamCommunicationEnabled);
  const actorRole = commsPolicy.normalizeRole(actor.role);

  if (cleanType === 'shared' || cleanType === 'announcement') {
    if (!commsPolicy.isOwnerActor(actor) && !sharedEnabled) {
      return { status: 403, message: 'Shared team communication is currently disabled by the Workspace Owner.' };
    }
    if (!commsPolicy.isOwnerActor(actor) && actorRole === 'viewer') {
      return { status: 403, message: 'Viewers cannot create shared spaces.' };
    }
    if (cleanType === 'announcement' && actorRole === 'viewer') {
      return { status: 403, message: 'Only Admins or Editors can create announcement spaces.' };
    }
  }

  const st = loadState();
  const now = new Date().toISOString();
  const members = listAllActiveMembers();
  const membersMap = new Map(members.map((m) => [m.email, m]));

  if (cleanType === 'direct') {
    const peerEmail = normalizeEmail(targetEmail || participantEmails[0]);
    if (!peerEmail || peerEmail === actorEmail) {
      return { status: 400, message: 'Please select another team member for direct message.' };
    }
    const peerMember = findMemberByEmail(peerEmail);
    if (!peerMember) return { status: 404, message: 'Selected team member was not found or is inactive.' };

    const pair = Array.from(new Set([actorEmail, peerEmail])).sort();
    const existing = st.conversations.find((c) => {
      if (c.type !== 'direct') return false;
      const p = Array.from(new Set((c.participantEmails || []).map(normalizeEmail))).sort();
      return p.length === pair.length && p.every((e, i) => e === pair[i]);
    });
    if (existing) {
      if (!canAccessConversation(existing, actor, perms)) {
        return { status: 403, message: 'Direct messaging between these team members is disabled by the Workspace Owner.' };
      }
      return {
        status: 200,
        existing: true,
        conversation: buildConversationView(existing, actorEmail, st.messages, membersMap)
      };
    }

    if (!commsPolicy.isOwnerActor(actor) && actorRole === 'viewer' && perms.viewerMessagingMode === 'reply_only') {
      return { status: 403, message: 'Viewer accounts can reply in existing threads but cannot initiate new direct messages.' };
    }
    if (!commsPolicy.isDirectMessageAllowed(actor, peerMember, perms, { isExistingConversation: false })) {
      return { status: 403, message: 'Direct messaging is restricted by Workspace Owner policy.' };
    }

    const conv = {
      _id: 'team_dm_' + Date.now() + '_' + crypto.randomBytes(3).toString('hex'),
      type: 'direct',
      name: '',
      description: '',
      isPrivate: true,
      participantEmails: pair,
      createdByEmail: actorEmail,
      createdByName: actor.name || actorEmail,
      lastMessageText: '',
      lastMessageSenderName: '',
      lastMessageSenderEmail: '',
      lastMessageAt: now,
      createdAt: now,
      updatedAt: now
    };
    st.conversations.push(conv);
    saveState(st, { changedConversations: [conv] });
    return {
      status: 201,
      existing: false,
      conversation: buildConversationView(conv, actorEmail, st.messages, membersMap)
    };
  }

  if (cleanType === 'group') {
    if (!commsPolicy.canCreateGroupConversation(actor, perms)) {
      return { status: 403, message: 'Group chat creation is restricted by the Workspace Owner.' };
    }
    const cleanName = String(name || '').trim().slice(0, 80);
    if (!cleanName) return { status: 400, message: 'Group name is required.' };
    const list = Array.from(
      new Set([actorEmail, ...(Array.isArray(participantEmails) ? participantEmails.map(normalizeEmail) : [])].filter(Boolean))
    );
    const validMembers = list.filter((e) => {
      if (e === actorEmail) return true;
      const m = findMemberByEmail(e);
      if (!m) return false;
      if (commsPolicy.normalizeRole(m.role) === 'viewer' && perms.viewerMessagingMode === 'disabled' && !commsPolicy.isOwnerActor(actor)) {
        return false;
      }
      return true;
    });
    if (validMembers.length < 2) {
      return { status: 400, message: 'Please select at least one other authorized active team member for the private group.' };
    }
    const conv = {
      _id: 'team_grp_' + Date.now() + '_' + crypto.randomBytes(3).toString('hex'),
      type: 'group',
      name: cleanName,
      description: String(description || '').trim().slice(0, 240),
      isPrivate: true,
      participantEmails: validMembers,
      createdByEmail: actorEmail,
      createdByName: actor.name || actorEmail,
      lastMessageText: '',
      lastMessageSenderName: '',
      lastMessageSenderEmail: '',
      lastMessageAt: now,
      createdAt: now,
      updatedAt: now
    };
    st.conversations.push(conv);
    saveState(st, { changedConversations: [conv] });
    return {
      status: 201,
      existing: false,
      conversation: buildConversationView(conv, actorEmail, st.messages, membersMap)
    };
  }

  // shared or announcement
  const cleanChannelName = String(name || '').trim().slice(0, 80);
  if (!cleanChannelName) return { status: 400, message: 'Space name is required.' };
  const conv = {
    _id: `team_${cleanType}_` + Date.now() + '_' + crypto.randomBytes(3).toString('hex'),
    type: cleanType,
    name: cleanChannelName,
    description: String(description || '').trim().slice(0, 240),
    isPrivate: false,
    participantEmails: [],
    createdByEmail: actorEmail,
    createdByName: actor.name || actorEmail,
    lastMessageText: '',
    lastMessageSenderName: '',
    lastMessageSenderEmail: '',
    lastMessageAt: now,
    createdAt: now,
    updatedAt: now
  };
  st.conversations.push(conv);
  saveState(st, { changedConversations: [conv] });
  return {
    status: 201,
    existing: false,
    conversation: buildConversationView(conv, actorEmail, st.messages, membersMap)
  };
}

function updateGroupConversation(conversationId, { name, addEmail, removeEmail } = {}, actor) {
  const actorEmail = resolveUserEmail(actor);
  const st = loadState();
  const conv = st.conversations.find((c) => c._id === conversationId);
  if (!conv) return { status: 404, message: 'Conversation not found.' };
  if (conv.type !== 'group') return { status: 400, message: 'Only private groups support member updates.' };
  if (!canAccessConversation(conv, actor, false)) {
    return { status: 403, message: 'You are not a member of this private group.' };
  }

  const now = new Date().toISOString();
  if (typeof name === 'string' && name.trim()) {
    conv.name = name.trim().slice(0, 80);
  }
  const participants = Array.isArray(conv.participantEmails)
    ? conv.participantEmails.map(normalizeEmail).filter(Boolean)
    : [];

  if (addEmail) {
    const cleanAdd = normalizeEmail(addEmail);
    const member = findMemberByEmail(cleanAdd);
    if (!member) return { status: 404, message: 'Team member not found.' };
    if (!participants.includes(cleanAdd)) participants.push(cleanAdd);
  }

  if (removeEmail) {
    const cleanRemove = normalizeEmail(removeEmail);
    const isCreatorOrAdmin = conv.createdByEmail === actorEmail || actor.role === 'admin' || actor.isOwner;
    if (cleanRemove !== actorEmail && !isCreatorOrAdmin) {
      return { status: 403, message: 'Only the group creator or an Admin can remove another member.' };
    }
    conv.participantEmails = participants.filter((e) => e !== cleanRemove);
  } else {
    conv.participantEmails = participants;
  }

  conv.updatedAt = now;
  saveState(st, { changedConversations: [conv] });

  const members = listDirectoryMembers();
  const membersMap = new Map(members.map((m) => [m.email, m]));
  return {
    status: 200,
    conversation: buildConversationView(conv, actorEmail, st.messages, membersMap)
  };
}

function sanitizeTeamMessageForViewer(msg, conv, members) {
  if (!msg) return null;
  const { editHistory, deletedForEmails, deletedAudit, ...rest } = msg;
  const deliveryStatus = computeMessageStatusForSender(msg, conv, members);
  if (rest.deletedForEveryone) {
    return {
      ...rest,
      content: 'This message was deleted',
      attachments: [],
      deletedForEveryone: true,
      deliveryStatus
    };
  }
  return { ...rest, deliveryStatus };
}

function getMessagesForUser(conversationId, user, { after = '' } = {}) {
  const access = getConversationForUser(conversationId, user);
  if (access.status !== 200) return access;

  const st = loadState();
  const viewerEmail = resolveUserEmail(user);
  const members = listAllActiveMembers();
  const rawConv = access.rawConversation;
  const parsedAfter = after ? Date.parse(String(after)) : NaN;
  const hasAfter = Number.isFinite(parsedAfter) && parsedAfter > 0;
  const msgs = st.messages
    .filter((m) => {
      if (m.conversationId !== conversationId) return false;
      if (viewerEmail && Array.isArray(m.deletedForEmails) && m.deletedForEmails.includes(viewerEmail)) return false;
      if (!hasAfter) return true;
      return new Date(m.createdAt || 0).getTime() > parsedAfter;
    })
    .sort((a, b) => new Date(a.createdAt || 0) - new Date(b.createdAt || 0))
    .map((m) => sanitizeTeamMessageForViewer(m, rawConv, members))
    .filter(Boolean);

  return {
    status: 200,
    sharedEnabled: access.sharedEnabled,
    conversation: access.conversation,
    messages: msgs
  };
}

function postMessage({ conversationId, content = '', attachments = [], clientMessageId = '' } = {}, actor) {
  const st = loadState();
  const sharedEnabled = isSharedCommunicationEnabled();
  if (sharedEnabled) {
    const added = ensureDefaultSharedChannels(st);
    if (added) saveState(st);
  }

  const conv = st.conversations.find((c) => c._id === conversationId);
  if (!conv) return { status: 404, message: 'Team conversation not found.' };
  if (!canAccessConversation(conv, actor, sharedEnabled)) {
    return {
      status: 403,
      message: (conv.type === 'shared' || conv.type === 'announcement') && !sharedEnabled
        ? 'Shared team communication is disabled by the Workspace Owner.'
        : 'You do not have permission to access this private conversation.'
    };
  }
  if (!canPostInConversation(conv, actor, sharedEnabled)) {
    return { status: 403, message: 'Only Admins or Editors can post in Team Announcements.' };
  }

  const actorEmail = resolveUserEmail(actor);
  const cleanContent = String(content || '').trim().slice(0, 5000);
  const safeAttachments = Array.isArray(attachments)
    ? attachments
        .filter((a) => a && typeof a.url === 'string' && (a.url.startsWith('/uploads/') || a.url.startsWith('/api/v1/comms/team/uploads/')))
        .slice(0, 6)
        .map((a) => ({
          url: String(a.url),
          name: String(a.name || a.filename || 'attachment').slice(0, 140),
          mimeType: String(a.mimeType || 'application/octet-stream').slice(0, 80),
          size: Number(a.size || 0)
        }))
    : [];

  if (!cleanContent && safeAttachments.length === 0) {
    return { status: 400, message: 'Message content or attachment is required.' };
  }

  const cleanClientMsgId = String(clientMessageId || '').trim().slice(0, 120);
  if (cleanClientMsgId) {
    const existing = st.messages.find(
      (m) => m.conversationId === conversationId && m.clientMessageId === cleanClientMsgId
    );
    if (existing) {
      const members = listDirectoryMembers();
      const membersMap = new Map(members.map((m) => [m.email, m]));
      return {
        status: 200,
        duplicate: true,
        message: { ...existing, deliveryStatus: computeMessageStatusForSender(existing, conv, members) },
        conversation: buildConversationView(conv, actorEmail, st.messages, membersMap),
        recipientEmails: getAuthorizedRecipientEmails(conv, members)
      };
    }
  }

  const now = new Date().toISOString();
  const msg = {
    _id: 'tmsg_' + Date.now() + '_' + crypto.randomBytes(3).toString('hex'),
    conversationId,
    sender: {
      id: actor.id || actorEmail,
      email: actorEmail,
      name: actor.name || actorEmail,
      role: actor.role || 'viewer'
    },
    content: cleanContent,
    attachments: safeAttachments,
    clientMessageId: cleanClientMsgId || undefined,
    deliveredTo: [{ email: actorEmail, at: now }],
    readBy: [{ email: actorEmail, at: now }],
    deliveryStatus: 'sent',
    createdAt: now
  };
  st.messages.push(msg);

  const previewText = (cleanContent ? cleanContent.replace(/\s+/g, ' ').trim().slice(0, 220) : '') || (safeAttachments[0] ? `📎 ${safeAttachments[0].name}` : '');
  conv.lastMessageText = previewText;
  conv.lastMessageSenderName = actor.name || actorEmail;
  conv.lastMessageSenderEmail = actorEmail;
  conv.lastMessageAt = now;
  conv.updatedAt = now;

  saveState(st, { changedConversations: [conv], changedMessages: [msg] });

  const members = listDirectoryMembers();
  const membersMap = new Map(members.map((m) => [m.email, m]));
  return {
    status: 201,
    duplicate: false,
    message: { ...msg, deliveryStatus: computeMessageStatusForSender(msg, conv, members) },
    conversation: buildConversationView(conv, actorEmail, st.messages, membersMap),
    recipientEmails: getAuthorizedRecipientEmails(conv, members)
  };
}

function getAuthorizedRecipientEmails(conv, members = listAllActiveMembers()) {
  if (!conv) return [];
  const perms = getTeamPermissions();
  if (conv.type === 'direct' || conv.type === 'group') {
    return Array.from(new Set((conv.participantEmails || []).map(normalizeEmail).filter(Boolean)));
  }
  return Array.from(
    new Set(
      members
        .filter((m) => commsPolicy.canMemberJoinOrViewSharedChannel(conv, m, perms))
        .map((m) => m.email)
        .filter(Boolean)
    )
  );
}

function unlinkLocalTeamAttachment(urlStr) {
  if (!urlStr || typeof urlStr !== 'string') return '';
  const cleanUrl = urlStr.split('?')[0];
  const m = cleanUrl.match(/\/(?:api\/v1\/comms\/team\/uploads|uploads\/team)\/([^/?#]+)$/);
  if (!m) return '';
  const filename = path.basename(decodeURIComponent(m[1]));
  if (!filename) return '';
  const roots = [
    path.resolve(__dirname, '../../uploads/team'),
    path.resolve(__dirname, '../uploads/team')
  ];
  for (const root of roots) {
    const candidate = path.resolve(root, filename);
    if (candidate.startsWith(root + path.sep) && fs.existsSync(candidate)) {
      try { fs.unlinkSync(candidate); } catch (_) {}
    }
  }
  return filename;
}

function editMessage({ conversationId, messageId, content = '' } = {}, actor) {
  const actorEmail = resolveUserEmail(actor);
  if (!actorEmail) return { status: 401, message: 'Authentication required.' };
  const cleanContent = String(content || '').trim().slice(0, 5000);
  if (!cleanContent) return { status: 400, message: 'Message content cannot be empty.' };

  const st = loadState();
  const conv = st.conversations.find((c) => c._id === conversationId);
  if (!conv) return { status: 404, message: 'Team conversation not found.' };
  if (!canAccessConversation(conv, actor)) {
    return { status: 403, message: 'You do not have permission to access this conversation.' };
  }
  const msg = st.messages.find((m) => m.conversationId === conversationId && String(m._id) === String(messageId));
  if (!msg) return { status: 404, message: 'Message not found.' };
  if (msg.deletedForEveryone) return { status: 400, message: 'Deleted messages cannot be edited.' };
  if (normalizeEmail(msg.sender?.email) !== actorEmail) {
    return { status: 403, message: 'Only the original sender can edit this message.' };
  }
  const createdMs = new Date(msg.createdAt || 0).getTime();
  if (!Number.isFinite(createdMs) || Date.now() - createdMs > TEAM_MESSAGE_EDIT_WINDOW_MS) {
    return { status: 403, message: 'Messages can only be edited within 15 minutes of sending.' };
  }

  const nowIso = new Date().toISOString();
  if (!Array.isArray(msg.editHistory)) msg.editHistory = [];
  msg.editHistory.push({
    previousContent: msg.content || '',
    editedAt: nowIso,
    editedBy: actorEmail
  });
  msg.content = cleanContent;
  msg.edited = true;
  msg.editedAt = nowIso;

  const latest = st.messages
    .filter((m) => m.conversationId === conversationId)
    .sort((a, b) => new Date(b.createdAt || 0) - new Date(a.createdAt || 0))[0];
  if (latest && String(latest._id) === String(msg._id)) {
    conv.lastMessageText = cleanContent.replace(/\s+/g, ' ').trim().slice(0, 220);
  }
  conv.updatedAt = nowIso;
  saveState(st, { changedConversations: [conv], changedMessages: [msg] });

  const members = listAllActiveMembers();
  const membersMap = new Map(members.map((m) => [m.email, m]));
  return {
    status: 200,
    message: sanitizeTeamMessageForViewer(msg, conv, members),
    conversation: buildConversationView(conv, actorEmail, st.messages, membersMap),
    recipientEmails: getAuthorizedRecipientEmails(conv, members)
  };
}

function deleteMessage({ conversationId, messageId, mode = 'me' } = {}, actor) {
  const actorEmail = resolveUserEmail(actor);
  if (!actorEmail) return { status: 401, message: 'Authentication required.' };
  const cleanMode = mode === 'everyone' ? 'everyone' : 'me';

  const st = loadState();
  const conv = st.conversations.find((c) => c._id === conversationId);
  if (!conv) return { status: 404, message: 'Team conversation not found.' };
  if (!canAccessConversation(conv, actor)) {
    return { status: 403, message: 'You do not have permission to access this conversation.' };
  }
  const msg = st.messages.find((m) => m.conversationId === conversationId && String(m._id) === String(messageId));
  if (!msg) return { status: 404, message: 'Message not found.' };

  if (cleanMode === 'me') {
    if (!Array.isArray(msg.deletedForEmails)) msg.deletedForEmails = [];
    if (!msg.deletedForEmails.includes(actorEmail)) {
      msg.deletedForEmails.push(actorEmail);
      saveState(st, { changedMessages: [msg] });
    }
    return {
      status: 200,
      mode: 'me',
      conversationId,
      messageId: String(msg._id),
      actorEmail
    };
  }

  if (normalizeEmail(msg.sender?.email) !== actorEmail) {
    return { status: 403, message: 'Only the original sender can delete a message for everyone.' };
  }
  const createdMs = new Date(msg.createdAt || 0).getTime();
  if (!Number.isFinite(createdMs) || Date.now() - createdMs > TEAM_MESSAGE_EDIT_WINDOW_MS) {
    return { status: 403, message: 'Messages can only be deleted for everyone within 15 minutes of sending.' };
  }

  const nowIso = new Date().toISOString();
  const revokedFiles = [];
  if (Array.isArray(msg.attachments)) {
    for (const att of msg.attachments) {
      if (att?.url) {
        const f = unlinkLocalTeamAttachment(att.url);
        if (f) revokedFiles.push(f);
      }
    }
  }
  if (revokedFiles.length) {
    if (!Array.isArray(st.revokedTeamFiles)) st.revokedTeamFiles = [];
    for (const rf of revokedFiles) {
      if (!st.revokedTeamFiles.includes(rf)) st.revokedTeamFiles.push(rf);
    }
  }

  msg.deletedAudit = {
    previousContent: msg.content || '',
    previousAttachments: Array.isArray(msg.attachments) ? msg.attachments : [],
    deletedAt: nowIso,
    deletedBy: actorEmail
  };
  msg.deletedForEveryone = true;
  msg.deletedAt = nowIso;
  msg.deletedBy = actorEmail;
  msg.content = 'This message was deleted';
  msg.attachments = [];

  const latest = st.messages
    .filter((m) => m.conversationId === conversationId)
    .sort((a, b) => new Date(b.createdAt || 0) - new Date(a.createdAt || 0))[0];
  if (latest && String(latest._id) === String(msg._id)) {
    conv.lastMessageText = 'This message was deleted';
  }
  conv.updatedAt = nowIso;
  saveState(st, { changedConversations: [conv], changedMessages: [msg] });

  const members = listAllActiveMembers();
  const membersMap = new Map(members.map((m) => [m.email, m]));
  return {
    status: 200,
    mode: 'everyone',
    conversationId,
    messageId: String(msg._id),
    message: sanitizeTeamMessageForViewer(msg, conv, members),
    conversation: buildConversationView(conv, actorEmail, st.messages, membersMap),
    recipientEmails: getAuthorizedRecipientEmails(conv, members)
  };
}

function markReceipt({ conversationId, mode = 'delivered', messageIds = [] } = {}, actor) {
  const actorEmail = resolveUserEmail(actor);
  if (!actorEmail) return { status: 401, message: 'Authentication required.' };
  const st = loadState();
  const perms = getTeamPermissions();
  const conv = st.conversations.find((c) => c._id === conversationId);
  if (!conv) return { status: 404, message: 'Team conversation not found.' };
  if (!canAccessConversation(conv, actor, perms)) {
    return { status: 403, message: 'Access denied.' };
  }

  const now = new Date().toISOString();
  const filterSet = Array.isArray(messageIds) && messageIds.length ? new Set(messageIds.map(String)) : null;
  const updatedIds = [];

  for (const m of st.messages) {
    if (m.conversationId !== conversationId) continue;
    if (filterSet && !filterSet.has(String(m._id))) continue;
    const senderEmail = normalizeEmail(m.sender?.email);
    if (senderEmail === actorEmail) continue;

    if (!Array.isArray(m.deliveredTo)) m.deliveredTo = [];
    if (!m.deliveredTo.some((d) => normalizeEmail(d.email) === actorEmail)) {
      m.deliveredTo.push({ email: actorEmail, at: now });
      updatedIds.push(m._id);
    }

    if (mode === 'read') {
      if (!Array.isArray(m.readBy)) m.readBy = [];
      if (!m.readBy.some((r) => normalizeEmail(r.email) === actorEmail)) {
        m.readBy.push({ email: actorEmail, at: now });
        if (!updatedIds.includes(m._id)) updatedIds.push(m._id);
      }
    }
  }

  if (updatedIds.length > 0) {
    const idSet = new Set(updatedIds.map(String));
    const changedMessages = st.messages.filter((m) => idSet.has(String(m._id)));
    saveState(st, { changedMessages });
  }

  const members = listAllActiveMembers();
  const updatedMessages = st.messages
    .filter((m) => updatedIds.includes(m._id))
    .map((m) => ({
      _id: m._id,
      deliveryStatus: computeMessageStatusForSender(m, conv, members),
      deliveredTo: m.deliveredTo,
      readBy: m.readBy
    }));

  return {
    status: 200,
    conversationId,
    mode,
    actorEmail,
    updatedIds,
    updatedMessages,
    recipientEmails: getAuthorizedRecipientEmails(conv, members)
  };
}

function getTotalUnreadForUser(user) {
  if (!user) return 0;
  const data = listConversationsForUser(user);
  return Number(data.unreadTotal || 0);
}

function registerTeamAttachment(filename, user) {
  const cleanName = path.basename(String(filename || ''));
  const email = resolveUserEmail(user);
  if (!cleanName || !email) return false;
  const st = loadState();
  st.attachmentOwners = st.attachmentOwners && typeof st.attachmentOwners === 'object' ? st.attachmentOwners : {};
  st.attachmentOwners[cleanName] = {
    uploaderEmail: email,
    createdAt: new Date().toISOString()
  };
  saveState(st);
  return true;
}

function isTeamAttachmentRevoked(filename) {
  if (!filename) return false;
  const cleanName = path.basename(String(filename));
  const st = loadState();
  return Array.isArray(st.revokedTeamFiles) && st.revokedTeamFiles.includes(cleanName);
}

function canAccessTeamAttachment(filename, user) {
  if (!filename || !user) return false;
  const cleanName = path.basename(String(filename));
  const actorEmail = resolveUserEmail(user);
  if (!actorEmail) return false;
  const st = loadState();
  if (Array.isArray(st.revokedTeamFiles) && st.revokedTeamFiles.includes(cleanName)) {
    return false;
  }
  const perms = getTeamPermissions();
  const matchingMsgs = st.messages.filter((m) =>
    !m.deletedForEveryone &&
    Array.isArray(m.attachments) &&
    m.attachments.some((a) => String(a.url || '').endsWith('/' + cleanName))
  );
  if (matchingMsgs.length > 0) {
    return matchingMsgs.some((m) => {
      const conv = st.conversations.find((c) => c._id === m.conversationId);
      return conv && canAccessConversation(conv, user, perms);
    });
  }
  const ownerMeta = st.attachmentOwners && st.attachmentOwners[cleanName];
  if (ownerMeta && normalizeEmail(ownerMeta.uploaderEmail) === actorEmail) {
    return true;
  }
  return false;
}

module.exports = {
  getTeamPermissions,
  isSharedCommunicationEnabled,
  listAllActiveMembers,
  listDirectoryMembers,
  findMemberByEmail,
  canAccessConversation,
  canPostInConversation,
  listConversationsForUser,
  getConversationForUser,
  createOrOpenConversation,
  updateGroupConversation,
  getMessagesForUser,
  postMessage,
  editMessage,
  deleteMessage,
  markReceipt,
  getAuthorizedRecipientEmails,
  getTotalUnreadForUser,
  registerTeamAttachment,
  isTeamAttachmentRevoked,
  canAccessTeamAttachment,
  hydrateFromMongoIfAvailable
};
