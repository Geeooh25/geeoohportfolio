const cmsStore = require('./cmsStoreService');

function normalizeEmail(email) {
  return String(email || '').trim().toLowerCase();
}

function normalizeRole(role) {
  const r = String(role || 'viewer').trim().toLowerCase();
  return ['admin', 'editor', 'viewer'].includes(r) ? r : 'viewer';
}

function isOwnerActor(actor) {
  if (!actor) return false;
  if (actor.isTemporary) return false;
  return Boolean(actor.isOwner && normalizeRole(actor.role) === 'admin');
}

function normalizeEmailList(list) {
  if (!Array.isArray(list)) return [];
  return Array.from(new Set(list.map(normalizeEmail).filter((e) => e && e.includes('@'))));
}

function normalizePairKey(emailA, emailB) {
  const a = normalizeEmail(emailA);
  const b = normalizeEmail(emailB);
  if (!a || !b || a === b) return '';
  return [a, b].sort().join('|');
}

function normalizePairList(list) {
  if (!Array.isArray(list)) return [];
  const out = new Set();
  for (const item of list) {
    if (typeof item === 'string' && item.includes('|')) {
      const [a, b] = item.split('|');
      const key = normalizePairKey(a, b);
      if (key) out.add(key);
    } else if (Array.isArray(item) && item.length >= 2) {
      const key = normalizePairKey(item[0], item[1]);
      if (key) out.add(key);
    } else if (item && typeof item === 'object' && ((item.a && item.b) || (item.userA && item.userB))) {
      const key = normalizePairKey(item.a || item.userA, item.b || item.userB);
      if (key) out.add(key);
    }
  }
  return Array.from(out);
}

const DEFAULT_VISITOR_ACCESS_POLICY = {
  assignedOnlyForNonOwners: true,
  editorCanViewUnassigned: false,
  viewerCanViewVisitor: false,
  sharedInboxEmails: [],
  takeoverRoles: ['owner', 'admin', 'editor'],
  takeoverAllowedEmails: [],
  nonOwnerCanReassign: false,
  updatedAt: null,
  updatedBy: null
};

const DEFAULT_TEAM_PERMISSIONS = {
  sharedTeamCommunicationEnabled: false,
  directoryVisibility: false,
  allowDirectMessages: false,
  allowEditorToEditor: false,
  viewerMessagingMode: 'disabled', // 'disabled' | 'reply_only' | 'full'
  allowGroupCreation: false,
  sharedChannelAccessMode: 'designated', // 'all' | 'designated'
  sharedChannelAllowedEmails: [],
  channelParticipantsById: {},
  authorizedPairs: [],
  updatedAt: null,
  updatedBy: null
};

function normalizeVisitorAccessPolicy(raw = {}, current = DEFAULT_VISITOR_ACCESS_POLICY) {
  const base = { ...DEFAULT_VISITOR_ACCESS_POLICY, ...(current && typeof current === 'object' ? current : {}) };
  const src = raw && typeof raw === 'object' ? raw : {};

  const parseBool = (val, fallback) => {
    if (val === true || val === 'true' || val === 1 || val === '1') return true;
    if (val === false || val === 'false' || val === 0 || val === '0') return false;
    return Boolean(fallback);
  };

  let takeoverRoles = Array.isArray(src.takeoverRoles)
    ? Array.from(new Set(src.takeoverRoles.map((r) => String(r || '').trim().toLowerCase()).filter((r) => ['owner', 'admin', 'editor'].includes(r))))
    : Array.isArray(base.takeoverRoles)
      ? base.takeoverRoles.slice()
      : ['owner', 'admin', 'editor'];
  if (!takeoverRoles.includes('owner')) takeoverRoles.unshift('owner');

  return {
    assignedOnlyForNonOwners: parseBool(src.assignedOnlyForNonOwners, base.assignedOnlyForNonOwners),
    editorCanViewUnassigned: parseBool(src.editorCanViewUnassigned, base.editorCanViewUnassigned),
    viewerCanViewVisitor: parseBool(src.viewerCanViewVisitor, base.viewerCanViewVisitor),
    sharedInboxEmails: src.sharedInboxEmails !== undefined ? normalizeEmailList(src.sharedInboxEmails) : normalizeEmailList(base.sharedInboxEmails),
    takeoverRoles,
    takeoverAllowedEmails: src.takeoverAllowedEmails !== undefined ? normalizeEmailList(src.takeoverAllowedEmails) : normalizeEmailList(base.takeoverAllowedEmails),
    nonOwnerCanReassign: parseBool(src.nonOwnerCanReassign, base.nonOwnerCanReassign),
    updatedAt: src.updatedAt || base.updatedAt || null,
    updatedBy: src.updatedBy || base.updatedBy || null
  };
}

function normalizeTeamPermissions(raw = {}, current = DEFAULT_TEAM_PERMISSIONS) {
  const base = { ...DEFAULT_TEAM_PERMISSIONS, ...(current && typeof current === 'object' ? current : {}) };
  const src = raw && typeof raw === 'object' ? raw : {};

  const parseBool = (val, fallback) => {
    if (val === true || val === 'true' || val === 1 || val === '1') return true;
    if (val === false || val === 'false' || val === 0 || val === '0') return false;
    return Boolean(fallback);
  };

  const viewerModeRaw = String(src.viewerMessagingMode ?? base.viewerMessagingMode ?? 'disabled').trim().toLowerCase();
  const viewerMessagingMode = ['disabled', 'reply_only', 'full'].includes(viewerModeRaw) ? viewerModeRaw : 'disabled';

  const sharedModeRaw = String(src.sharedChannelAccessMode ?? base.sharedChannelAccessMode ?? 'designated').trim().toLowerCase();
  const sharedChannelAccessMode = ['all', 'designated'].includes(sharedModeRaw) ? sharedModeRaw : 'designated';

  const rawChanMap = src.channelParticipantsById !== undefined ? src.channelParticipantsById : base.channelParticipantsById;
  const channelParticipantsById = {};
  if (rawChanMap && typeof rawChanMap === 'object') {
    for (const [cid, list] of Object.entries(rawChanMap)) {
      const cleanCid = String(cid || '').trim();
      if (cleanCid) {
        channelParticipantsById[cleanCid] = normalizeEmailList(list);
      }
    }
  }

  return {
    sharedTeamCommunicationEnabled: parseBool(src.sharedTeamCommunicationEnabled, base.sharedTeamCommunicationEnabled),
    directoryVisibility: parseBool(src.directoryVisibility, base.directoryVisibility),
    allowDirectMessages: parseBool(src.allowDirectMessages, base.allowDirectMessages),
    allowEditorToEditor: parseBool(src.allowEditorToEditor, base.allowEditorToEditor),
    viewerMessagingMode,
    allowGroupCreation: parseBool(src.allowGroupCreation, base.allowGroupCreation),
    sharedChannelAccessMode,
    sharedChannelAllowedEmails: src.sharedChannelAllowedEmails !== undefined ? normalizeEmailList(src.sharedChannelAllowedEmails) : normalizeEmailList(base.sharedChannelAllowedEmails),
    channelParticipantsById,
    authorizedPairs: src.authorizedPairs !== undefined ? normalizePairList(src.authorizedPairs) : normalizePairList(base.authorizedPairs),
    updatedAt: src.updatedAt || base.updatedAt || null,
    updatedBy: src.updatedBy || base.updatedBy || null
  };
}

function getEffectivePolicies() {
  const settings = cmsStore.getSettings({ isAdmin: true }) || {};
  const visitorPolicy = normalizeVisitorAccessPolicy(settings.visitorAccessPolicy || {});
  const teamPermissions = normalizeTeamPermissions(settings.teamCommunication || {});
  return { visitorPolicy, teamPermissions };
}

function getConversationAssigneeEmail(conv) {
  if (!conv || !conv.assignedTo) return '';
  if (typeof conv.assignedTo === 'string') return normalizeEmail(conv.assignedTo);
  return normalizeEmail(conv.assignedTo.email || conv.assignedTo.sub || '');
}

function canAccessVisitorConversation(conv, actor, policyOverride = null) {
  if (!actor) return false;
  if (isOwnerActor(actor)) return true;

  const policy = policyOverride ? normalizeVisitorAccessPolicy(policyOverride) : getEffectivePolicies().visitorPolicy;
  const email = normalizeEmail(actor.email || actor.sub || actor.user?.email || actor.user?.sub);
  const role = normalizeRole(actor.role || actor.user?.role);
  const isTemp = Boolean(actor.isTemporary || actor.user?.isTemporary);
  if (!email) return false;

  const assignedEmail = getConversationAssigneeEmail(conv);

  // Explicitly assigned to this team member
  if (assignedEmail && assignedEmail === email) {
    return true;
  }

  // Assigned to a different user: blocked for non-Owners when assignedOnlyForNonOwners is enabled
  if (assignedEmail && assignedEmail !== email) {
    if (policy.assignedOnlyForNonOwners !== false || actor.isTemporary) {
      return false;
    }
    return role === 'admin';
  }

  // Unassigned visitor conversation
  if (role === 'viewer' && !policy.viewerCanViewVisitor) {
    return false;
  }

  if (policy.sharedInboxEmails.includes(email)) {
    return true;
  }

  if (role === 'editor' && policy.editorCanViewUnassigned) {
    return true;
  }

  if (role === 'viewer' && policy.viewerCanViewVisitor && !policy.assignedOnlyForNonOwners) {
    return true;
  }

  if (role === 'admin' && !actor.isTemporary && !policy.assignedOnlyForNonOwners) {
    return true;
  }

  return false;
}

function canTakeoverVisitorConversation(conv, actor, policyOverride = null) {
  if (!actor) return false;
  if (isOwnerActor(actor)) return true;
  const role = normalizeRole(actor.role);
  if (role === 'viewer') return false;
  const policy = policyOverride ? normalizeVisitorAccessPolicy(policyOverride) : getEffectivePolicies().visitorPolicy;
  if (!canAccessVisitorConversation(conv, actor, policy)) return false;

  const email = normalizeEmail(actor.email || actor.sub);
  if (policy.takeoverAllowedEmails.includes(email)) return true;
  return policy.takeoverRoles.includes(role);
}

function canAssignVisitorConversation(conv, actor, policyOverride = null) {
  if (!actor) return false;
  if (isOwnerActor(actor)) return true;
  const role = normalizeRole(actor.role);
  if (role === 'viewer' || actor.isTemporary) return false;
  const policy = policyOverride ? normalizeVisitorAccessPolicy(policyOverride) : getEffectivePolicies().visitorPolicy;
  if (!policy.nonOwnerCanReassign) return false;
  return canAccessVisitorConversation(conv, actor, policy);
}

function buildSocketActorFromData(socket) {
  if (!socket || !socket.data || !socket.data.isAdmin) return null;
  return {
    email: socket.data.adminEmail || socket.data.adminUid || '',
    sub: socket.data.adminEmail || socket.data.adminUid || '',
    name: socket.data.adminName || 'Team Member',
    role: socket.data.adminRole || 'viewer',
    isOwner: Boolean(socket.data.isOwner),
    isTemporary: Boolean(socket.data.isTemporary)
  };
}

/**
 * Emits a visitor-scoped Socket.IO event ONLY to connected admin/staff sockets
 * authorized to view `conv`. Never leaks unassigned/unauthorized visitor activity.
 */
function emitVisitorAuthorized(io, conv, eventName, payload, options = {}) {
  if (!io || !eventName) return;
  try {
    const adminRoom = io.sockets?.adapter?.rooms?.get('admin-room');
    if (!adminRoom || adminRoom.size === 0) return;
    const { visitorPolicy } = getEffectivePolicies();
    const excludeEmails = new Set(normalizeEmailList(options.excludeEmails || []));

    for (const sid of adminRoom) {
      const sock = io.sockets.sockets.get(sid);
      if (!sock || sock.disconnected) continue;
      const actor = buildSocketActorFromData(sock);
      if (!actor) continue;
      const actorEmail = normalizeEmail(actor.email);
      if (excludeEmails.has(actorEmail)) continue;
      if (conv && !canAccessVisitorConversation(conv, actor, visitorPolicy)) continue;
      if (!conv && !isOwnerActor(actor)) continue;
      sock.emit(eventName, payload);
      if (options.includeStatsUpdate !== false && eventName !== 'admin:stats-updated') {
        sock.emit('admin:stats-updated', {
          source: options.source || eventName,
          updatedAt: new Date().toISOString()
        });
      }
    }
  } catch (_) {}
}

/**
 * Emits non-visitor-private system/admin notifications ONLY to Owner/non-restricted sockets,
 * and filters visitor-linked notifications (`conversationId`) by visitor access rules.
 */
function emitNotificationAuthorized(io, notification, eventName = 'comms:notification') {
  if (!io || !notification) return;
  try {
    const adminRoom = io.sockets?.adapter?.rooms?.get('admin-room');
    if (!adminRoom || adminRoom.size === 0) return;
    const chatFallbackStore = require('./chatFallbackStore');
    const { visitorPolicy } = getEffectivePolicies();
    const linkedCid = String(notification.conversationId || '').trim();
    const linkedConv = linkedCid ? chatFallbackStore.getConversation(linkedCid) : null;

    for (const sid of adminRoom) {
      const sock = io.sockets.sockets.get(sid);
      if (!sock || sock.disconnected) continue;
      const actor = buildSocketActorFromData(sock);
      if (!actor) continue;
      if (!canAccessNotification(notification, actor, linkedConv, visitorPolicy)) continue;
      sock.emit(eventName, notification);
      sock.emit('admin:stats-updated', { source: 'comms_notification', updatedAt: new Date().toISOString() });
    }
  } catch (_) {}
}

function canAccessNotification(notification, actor, linkedConv = null, policyOverride = null) {
  if (!actor) return false;
  if (isOwnerActor(actor)) return true;
  const linkedCid = String(notification?.conversationId || '').trim();
  if (linkedCid || notification?.category === 'ai_handover') {
    if (!linkedConv) return false;
    return canAccessVisitorConversation(linkedConv, actor, policyOverride);
  }
  if (notification?.category === 'security' || notification?.category === 'system_error' || notification?.category === 'delivery_failure') {
    return normalizeRole(actor.role) === 'admin' && !actor.isTemporary;
  }
  return true;
}

function isDirectMessageAllowed(actor, targetMember, teamPermsOverride = null, options = {}) {
  const perms = teamPermsOverride ? normalizeTeamPermissions(teamPermsOverride) : getEffectivePolicies().teamPermissions;
  const actorEmail = normalizeEmail(actor?.email || actor?.sub);
  const targetEmail = normalizeEmail(targetMember?.email);
  if (!actorEmail || !targetEmail || actorEmail === targetEmail) return false;

  if (isOwnerActor(actor) || isOwnerActor(targetMember)) {
    // Owner can always initiate/converse with anyone, unless target is viewer in disabled mode and Owner chooses otherwise;
    // Actually Owner explicitly opening/messaging a member is always permitted for Owner!
    if (isOwnerActor(actor)) return true;
    // Non-owner initiating or messaging Owner requires either existing DM or DM permission / authorized pair
  }

  const actorRole = normalizeRole(actor?.role);
  const targetRole = normalizeRole(targetMember?.role);

  if (actorRole === 'viewer' && perms.viewerMessagingMode === 'disabled') {
    return false;
  }
  if (targetRole === 'viewer' && perms.viewerMessagingMode === 'disabled' && !isOwnerActor(actor)) {
    return false;
  }

  const pairKey = normalizePairKey(actorEmail, targetEmail);
  if (perms.authorizedPairs.includes(pairKey)) {
    return true;
  }

  // Existing pre-policy relationship preservation if Owner hasn't explicitly updated policy rules since creation
  if (options.isExistingConversation) {
    if (!perms.updatedAt) return true;
    if (options.conversationCreatedAt && new Date(options.conversationCreatedAt).getTime() <= new Date(perms.updatedAt).getTime()) {
      // Preserved if neither participant is Viewer disabled, or if allowDirectMessages wasn't explicitly revoked for existing pairs
      if (perms.allowDirectMessages) return true;
    }
  }

  if (!perms.allowDirectMessages) {
    return false;
  }

  if (actorRole === 'editor' && targetRole === 'editor' && !perms.allowEditorToEditor) {
    return false;
  }

  return true;
}

function canMemberJoinOrViewSharedChannel(conv, actor, teamPermsOverride = null) {
  if (!actor) return false;
  if (isOwnerActor(actor)) return true;
  const perms = teamPermsOverride ? normalizeTeamPermissions(teamPermsOverride) : getEffectivePolicies().teamPermissions;
  if (!perms.sharedTeamCommunicationEnabled) return false;

  const email = normalizeEmail(actor.email || actor.sub);
  const role = normalizeRole(actor.role);
  if (role === 'viewer' && perms.viewerMessagingMode === 'disabled') return false;

  if (perms.sharedChannelAccessMode === 'all') {
    return true;
  }

  const perChannel = Array.isArray(perms.channelParticipantsById?.[conv?._id])
    ? perms.channelParticipantsById[conv._id]
    : [];
  if (perChannel.length > 0) {
    return perChannel.includes(email);
  }
  if (Array.isArray(conv?.participantEmails) && conv.participantEmails.map(normalizeEmail).includes(email)) {
    return true;
  }
  return perms.sharedChannelAllowedEmails.includes(email);
}

function canCreateGroupConversation(actor, teamPermsOverride = null) {
  if (!actor) return false;
  if (isOwnerActor(actor)) return true;
  const perms = teamPermsOverride ? normalizeTeamPermissions(teamPermsOverride) : getEffectivePolicies().teamPermissions;
  const role = normalizeRole(actor.role);
  if (role === 'viewer') return false;
  return Boolean(perms.allowGroupCreation);
}

function isMemberDiscoverable(actor, candidate, teamPermsOverride = null) {
  if (!actor || !candidate) return false;
  const actorEmail = normalizeEmail(actor.email || actor.sub);
  const candEmail = normalizeEmail(candidate.email);
  if (!actorEmail || !candEmail || actorEmail === candEmail) return false;
  if (isOwnerActor(actor)) return true;

  const perms = teamPermsOverride ? normalizeTeamPermissions(teamPermsOverride) : getEffectivePolicies().teamPermissions;
  const actorRole = normalizeRole(actor.role);
  if (actorRole === 'viewer' && perms.viewerMessagingMode === 'disabled') {
    return false;
  }
  if (perms.directoryVisibility) {
    if (actorRole === 'editor' && normalizeRole(candidate.role) === 'editor' && !perms.allowEditorToEditor && !perms.authorizedPairs.includes(normalizePairKey(actorEmail, candEmail))) {
      return false;
    }
    return true;
  }
  // When directoryVisibility is false, only explicitly authorized DM pairs are discoverable to this user
  const pairKey = normalizePairKey(actorEmail, candEmail);
  return perms.authorizedPairs.includes(pairKey);
}

module.exports = {
  normalizeEmail,
  normalizeRole,
  normalizeEmailList,
  normalizePairKey,
  normalizePairList,
  isOwnerActor,
  DEFAULT_VISITOR_ACCESS_POLICY,
  DEFAULT_TEAM_PERMISSIONS,
  normalizeVisitorAccessPolicy,
  normalizeTeamPermissions,
  getEffectivePolicies,
  getConversationAssigneeEmail,
  canAccessVisitorConversation,
  canTakeoverVisitorConversation,
  canAssignVisitorConversation,
  canAccessNotification,
  emitVisitorAuthorized,
  emitNotificationAuthorized,
  isDirectMessageAllowed,
  canMemberJoinOrViewSharedChannel,
  canCreateGroupConversation,
  isMemberDiscoverable
};
