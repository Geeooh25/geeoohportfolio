/**
 * admin-messages.js - GEEOOH Communications Centre Controller
 * Area A: Visitor Conversations (Privacy-Enforced Handover, Assignment, Workflow Status, Reliable Outbox)
 * Area B: Team Messages (1:1 DMs, Private Groups, Owner-Gated Shared Spaces & Announcements, Receipts)
 * Area C: AI & System Notifications (Categorized Alert Inbox with Acknowledge/Dismiss & Deep Links)
 */
(function () {
  'use strict';
  if (window.__adminMessagesLoaded) return;
  window.__adminMessagesLoaded = true;
  if (!window.Admin || !Admin.checkAuth()) return;

  var VISITOR_OUTBOX_KEY = 'geeooh_visitor_outbox_v1';
  var TEAM_OUTBOX_KEY = 'geeooh_team_outbox_v1';

  function autoResizeTextarea(el, minHeight, maxHeight) {
    if (!el) return;
    minHeight = minHeight || 36;
    maxHeight = maxHeight || 120;
    el.style.height = 'auto';
    var newHeight = Math.min(Math.max(el.scrollHeight, minHeight), maxHeight);
    el.style.height = newHeight + 'px';
    el.style.overflowY = el.scrollHeight > maxHeight ? 'auto' : 'hidden';
  }

  function loadOutbox(key) {
    try {
      var raw = localStorage.getItem(key);
      var parsed = raw ? JSON.parse(raw) : [];
      return Array.isArray(parsed) ? parsed : [];
    } catch (_) {
      return [];
    }
  }

  function saveOutbox(key, list) {
    try {
      localStorage.setItem(key, JSON.stringify((list || []).slice(-60)));
    } catch (_) {}
  }

  function upsertOutboxItem(key, item) {
    var list = loadOutbox(key);
    var idx = list.findIndex(function (x) { return x.clientMessageId === item.clientMessageId; });
    if (idx !== -1) list[idx] = Object.assign({}, list[idx], item);
    else list.push(item);
    saveOutbox(key, list);
    return list;
  }

  function removeOutboxItem(key, clientMessageId) {
    if (!clientMessageId) return;
    var list = loadOutbox(key).filter(function (x) { return x.clientMessageId !== clientMessageId; });
    saveOutbox(key, list);
  }

  function buildVoiceNoteHTML(fileUrl, isOwnBubble) {
    var uid = 'v_' + Math.random().toString(36).slice(2, 10);
    var textColor = isOwnBubble ? '#ffffff' : 'var(--admin-text, #f8fafc)';
    var waveBase = isOwnBubble ? 'rgba(255,255,255,0.3)' : 'rgba(148,163,184,0.35)';
    var waveActive = isOwnBubble ? '#ffffff' : 'var(--admin-accent, #FF6B00)';
    var btnBg = isOwnBubble ? 'rgba(255,255,255,0.2)' : 'var(--accent-soft, rgba(255,107,0,0.12))';
    var btnBorder = isOwnBubble ? 'rgba(255,255,255,0.3)' : 'var(--accent-border, rgba(255,107,0,0.3))';

    var waves = '';
    for (var i = 0; i < 12; i++) {
      var h = Math.floor(Math.random() * 18) + 8;
      waves +=
        '<div class="vn-wave" data-wave="' + i + '" style="' +
        'width:3px;height:' + h + 'px;background:' + waveBase + ' !important;' +
        'border-radius:2px;flex-shrink:0;transition:background .1s;"></div>';
    }

    return (
      '<div class="vn" data-uid="' + uid + '" data-own="' + (isOwnBubble ? '1' : '0') + '" ' +
        'data-wave-base="' + waveBase + '" data-wave-active="' + waveActive + '">' +
        '<button type="button" class="vn-play" data-uid="' + uid + '" ' +
          'style="border:1px solid ' + btnBorder + ' !important;background:' + btnBg + ' !important;color:' + textColor + ' !important;">▶</button>' +
        '<div style="flex:1;min-width:60px;">' +
          '<div style="display:flex;align-items:flex-end;gap:2px;height:26px;">' + waves + '</div>' +
          '<div style="display:flex;justify-content:space-between;font-size:0.6rem;opacity:0.7;margin-top:2px;">' +
            '<span class="vn-cur" style="color:' + textColor + ' !important;">0:00</span>' +
            '<span class="vn-dur" style="color:' + textColor + ' !important;">0:00</span>' +
          '</div>' +
        '</div>' +
        '<audio class="vn-audio" data-uid="' + uid + '" src="' + Admin.escapeHTML(fileUrl) + '" preload="metadata" style="display:none;"></audio>' +
      '</div>'
    );
  }

  function wireVoiceNotes(root) {
    (root || document).querySelectorAll('.vn[data-uid]').forEach(function (vn) {
      if (vn.dataset.wired === '1') return;
      vn.dataset.wired = '1';

      var audio = vn.querySelector('.vn-audio');
      var btn = vn.querySelector('.vn-play');
      var cur = vn.querySelector('.vn-cur');
      var dur = vn.querySelector('.vn-dur');
      var waves = vn.querySelectorAll('[data-wave]');
      var WAVE_BASE = vn.dataset.waveBase;
      var WAVE_ACTIVE = vn.dataset.waveActive;

      function fmt(s) {
        if (!isFinite(s)) s = 0;
        var m = Math.floor(s / 60);
        var sec = Math.floor(s % 60);
        return m + ':' + (sec < 10 ? '0' : '') + sec;
      }

      function paint(p) {
        waves.forEach(function (w, i) {
          w.style.setProperty('background', (i / waves.length) <= p ? WAVE_ACTIVE : WAVE_BASE, 'important');
        });
      }

      btn.addEventListener('click', function () {
        if (audio.paused) {
          (root || document).querySelectorAll('.vn-audio').forEach(function (a) {
            if (a !== audio && !a.paused) a.pause();
          });
          audio.play().catch(function () { btn.textContent = '▶'; });
        } else {
          audio.pause();
        }
      });

      audio.addEventListener('loadedmetadata', function () { dur.textContent = fmt(audio.duration); });
      audio.addEventListener('timeupdate', function () {
        cur.textContent = fmt(audio.currentTime);
        paint(audio.currentTime / (audio.duration || 1));
      });
      audio.addEventListener('ended', function () {
        btn.textContent = '▶';
        cur.textContent = '0:00';
        waves.forEach(function (w) { w.style.setProperty('background', WAVE_BASE, 'important'); });
      });
      audio.addEventListener('pause', function () { btn.textContent = '▶'; });
      audio.addEventListener('play', function () { btn.textContent = '⏸'; });
    });
  }

  function deriveWorkflowStatus(c) {
    if (!c) return 'active';
    if (c.resolved || c.status === 'resolved' || c.status === 'closed' || c.workflowStatus === 'resolved') return 'resolved';
    if (c.workflowStatus && ['active', 'waiting_visitor', 'waiting_team', 'resolved'].indexOf(c.workflowStatus) !== -1) {
      return c.workflowStatus;
    }
    if (c.status === 'waiting' || c.status === 'requested') return 'waiting_team';
    if (c.status === 'human_active') {
      return c.lastMessageSender === 'visitor' ? 'waiting_team' : 'waiting_visitor';
    }
    return 'active';
  }

  function formatStatusLabel(status, conv) {
    var wf = deriveWorkflowStatus(Object.assign({}, conv || {}, { status: status || conv?.status }));
    if (wf === 'resolved') return 'Resolved';
    if (wf === 'waiting_team') return 'Waiting for team';
    if (wf === 'waiting_visitor') return 'Waiting for visitor';
    if (status === 'returned_to_ai') return 'AI Resumed';
    if (status === 'human_active') return 'Active';
    return status === 'ai_active' ? 'AI Active' : 'Active';
  }

  function isPrivacyDeclinedConv(c) {
    return Boolean(c && (c.consentMode === 'declined' || c.isPrivacyDeclined || c.consentRevokedAt));
  }

  // ===== SHARED MODULE STATE =====
  var activeArea = 'visitor'; // 'visitor' | 'team' | 'notifications'
  var currentUser = null;
  var currentUserRole = 'admin';
  var currentUserEmail = '';
  var isOwnerUser = false;

  var conversations = {};
  var activeConversationId = null;
  var currentFilter = 'all';
  var inThreadQuery = '';
  var isSending = false;
  var mediaRecorder = null;
  var audioChunks = [];
  var recordingStart = 0;
  var recordingTimer = null;
  var cancelledRecording = false;
  var voicePreviewState = {
    blob: null,
    mimeType: 'audio/webm',
    ext: 'webm',
    durationSec: 0,
    objectUrl: null,
    audio: null,
    sending: false
  };
  var uploadedFiles = [];
  var onlineUsers = {};
  var expandedPreviewIds = {};
  var activeConsoleTab = 'knowledge';
  var baseDocTitle = document.title || 'Communications Centre · GEEOOH Admin';

  var teamState = {
    sharedEnabled: false,
    members: [],
    conversations: [],
    unreadTotal: 0,
    activeId: null,
    messagesById: {},
    pendingFiles: [],
    search: '',
    isSending: false,
    typingTimer: null
  };

  var notifState = {
    category: 'all',
    status: 'all',
    search: '',
    items: [],
    counts: { total: 0, new: 0, acknowledged: 0, dismissed: 0, byCategory: {} }
  };

  function currentUserMe() {
    return currentUser || { role: currentUserRole, email: currentUserEmail, isOwner: isOwnerUser };
  }

  function getLiveSocket() {
    return (window.AdminShell && typeof window.AdminShell.getSocket === 'function')
      ? window.AdminShell.getSocket()
      : null;
  }

  function isImportantConv(c) {
    return Boolean(c && !c.resolved && (c.status === 'waiting' || c.status === 'requested' || c.importantPriority || deriveWorkflowStatus(c) === 'waiting_team'));
  }

  function playImportantAlertSound() {
    try {
      var AudioCtx = window.AudioContext || window.webkitAudioContext;
      if (!AudioCtx) return;
      var ctx = new AudioCtx();
      var now = ctx.currentTime;
      [880, 1174.66].forEach(function (freq, idx) {
        var osc = ctx.createOscillator();
        var gain = ctx.createGain();
        osc.type = 'triangle';
        osc.frequency.setValueAtTime(freq, now + idx * 0.14);
        gain.gain.setValueAtTime(0.001, now + idx * 0.14);
        gain.gain.exponentialRampToValueAtTime(0.14, now + idx * 0.14 + 0.02);
        gain.gain.exponentialRampToValueAtTime(0.001, now + idx * 0.14 + 0.22);
        osc.connect(gain);
        gain.connect(ctx.destination);
        osc.start(now + idx * 0.14);
        osc.stop(now + idx * 0.14 + 0.24);
      });
      setTimeout(function () { try { ctx.close(); } catch (_) {} }, 900);
    } catch (_) {}
  }

  function requestDesktopNotificationOnGesture() {
    try {
      if ('Notification' in window && Notification.permission === 'default') {
        Notification.requestPermission().catch(function () {});
      }
    } catch (_) {}
  }

  function triggerImportantDesktopAlert(title, body, cid) {
    try {
      if ('Notification' in window && Notification.permission === 'granted') {
        var n = new Notification(title, { body: body, tag: 'geeooh_important_' + (cid || 'inbox') });
        n.onclick = function () {
          try { window.focus(); } catch (_) {}
          switchArea('visitor');
          if (cid && conversations[cid]) openConversation(cid);
          n.close();
        };
      }
    } catch (_) {}
  }

  function updateAlertTitle() {
    var importantCount = Object.values(conversations).filter(function (c) {
      return isImportantConv(c) && (c.unread > 0 || c.status === 'waiting' || c.status === 'requested');
    }).length;
    document.title = importantCount > 0
      ? '(IMPORTANT · ' + importantCount + ') ' + baseDocTitle
      : baseDocTitle;
  }

  function showImportantBanner(headline, detail, cid) {
    if (!DOM.chatMain) return;
    var existing = document.getElementById('__adminImportantBanner');
    if (existing) existing.remove();

    var banner = document.createElement('div');
    banner.id = '__adminImportantBanner';
    banner.className = 'admin-important-banner';
    banner.innerHTML =
      '<div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap;min-width:0;">' +
        '<span class="admin-important-badge">IMPORTANT</span>' +
        '<div>' +
          '<strong>' + Admin.escapeHTML(headline || 'Visitor wants to connect live') + '</strong>' +
          (detail ? '<div style="font-size:0.74rem;opacity:0.86;margin-top:2px;">' + Admin.escapeHTML(detail) + '</div>' : '') +
        '</div>' +
      '</div>' +
      '<div style="display:flex;align-items:center;gap:8px;flex-shrink:0;">' +
        (cid ? '<button type="button" class="admin-action-chip" id="__openImpChatBtn">Open Chat</button>' : '') +
        '<button type="button" class="filter-tab" id="__dismissImpBannerBtn" aria-label="Dismiss alert">✕</button>' +
      '</div>';

    DOM.chatMain.insertBefore(banner, DOM.chatMain.firstChild);
    var openBtn = banner.querySelector('#__openImpChatBtn');
    if (openBtn && cid) {
      openBtn.addEventListener('click', function () {
        banner.remove();
        switchArea('visitor');
        if (conversations[cid]) openConversation(cid);
        else loadConversations().then(function () { if (conversations[cid]) openConversation(cid); });
      });
    }
    var dismissBtn = banner.querySelector('#__dismissImpBannerBtn');
    if (dismissBtn) {
      dismissBtn.addEventListener('click', function () {
        banner.remove();
      });
    }
  }

  var DOM = {
    // Area tabs & panels
    commsAreaTabs: document.getElementById('commsAreaTabs'),
    areaBadgeVisitor: document.getElementById('areaBadgeVisitor'),
    areaBadgeTeam: document.getElementById('areaBadgeTeam'),
    areaBadgeNotif: document.getElementById('areaBadgeNotif'),
    visitorCommsPanel: document.getElementById('visitorCommsPanel'),
    teamCommsPanel: document.getElementById('teamCommsPanel'),
    notifCommsPanel: document.getElementById('notifCommsPanel'),

    // Visitor Area A
    chatContacts: document.getElementById('chatContacts'),
    chatSearch: document.getElementById('chatSearch'),
    chatFilterTabs: document.getElementById('chatFilterTabs'),
    chatSidebar: document.getElementById('chatSidebar'),
    chatMain: document.getElementById('chatMain'),
    chatEmpty: document.getElementById('chatEmpty'),
    chatActive: document.getElementById('chatActive'),
    chatBackBtn: document.getElementById('chatBackBtn'),
    chatActiveAvatar: document.getElementById('chatActiveAvatar'),
    chatActiveName: document.getElementById('chatActiveName'),
    chatActiveStatus: document.getElementById('chatActiveStatus'),
    chatStateBadge: document.getElementById('chatStateBadge'),
    chatActiveDetails: document.getElementById('chatActiveDetails'),
    visitorAssignSelect: document.getElementById('visitorAssignSelect'),
    visitorWorkflowSelect: document.getElementById('visitorWorkflowSelect'),
    handoverContextBanner: document.getElementById('handoverContextBanner'),
    quickTakeoverBtn: document.getElementById('quickTakeoverBtn'),
    quickReturnAiBtn: document.getElementById('quickReturnAiBtn'),
    searchMessagesBtn: document.getElementById('searchMessagesBtn'),
    inThreadSearchBar: document.getElementById('inThreadSearchBar'),
    inThreadSearchInput: document.getElementById('inThreadSearchInput'),
    inThreadSearchClose: document.getElementById('inThreadSearchClose'),
    chatMessages: document.getElementById('chatMessages'),
    chatSendForm: document.getElementById('chatSendForm'),
    chatMessageInput: document.getElementById('chatMessageInput'),
    typingIndicator: document.getElementById('typingIndicator'),
    typingText: document.getElementById('typingText'),
    conversationMenu: document.getElementById('conversationMenu'),
    conversationMenuBtn: document.getElementById('conversationMenuBtn'),
    markResolvedBtn: document.getElementById('markResolvedBtn'),
    returnToAiBtn: document.getElementById('returnToAiBtn'),
    markUnreadBtn: document.getElementById('markUnreadBtn'),
    deleteConversationBtn: document.getElementById('deleteConversationBtn'),
    conversationCount: document.getElementById('conversationCount'),
    attachBtn: document.getElementById('attachBtn'),
    fileInput: document.getElementById('fileInput'),
    uploadPreviewBar: document.getElementById('uploadPreviewBar'),
    uploadPreviewList: document.getElementById('uploadPreviewList'),
    clearUploads: document.getElementById('clearUploads'),
    voiceBtn: document.getElementById('voiceBtn'),
    voiceRecordingBar: document.getElementById('voiceRecordingBar'),
    voiceCancelBtn: document.getElementById('voiceCancelBtn'),
    voiceSendBtn: document.getElementById('voiceSendBtn'),
    voiceRecordingTime: document.getElementById('voiceRecordingTime'),
    voicePreviewBar: document.getElementById('voicePreviewBar'),
    voicePreviewDeleteBtn: document.getElementById('voicePreviewDeleteBtn'),
    voicePreviewRerecordBtn: document.getElementById('voicePreviewRerecordBtn'),
    voicePreviewPlayBtn: document.getElementById('voicePreviewPlayBtn'),
    voicePreviewRange: document.getElementById('voicePreviewRange'),
    voicePreviewCurrent: document.getElementById('voicePreviewCurrent'),
    voicePreviewDuration: document.getElementById('voicePreviewDuration'),
    voicePreviewSendBtn: document.getElementById('voicePreviewSendBtn'),
    quickRepliesBar: document.getElementById('quickRepliesBar'),
    emojiBtn: document.getElementById('emojiBtn'),
    chatSendBtn: document.getElementById('chatSendBtn'),
    chatFilterBtn: document.getElementById('chatFilterBtn'),

    // Team Area B
    teamSidebar: document.getElementById('teamSidebar'),
    teamMain: document.getElementById('teamMain'),
    teamVisibilityPill: document.getElementById('teamVisibilityPill'),
    newTeamChatBtn: document.getElementById('newTeamChatBtn'),
    teamEmptyNewBtn: document.getElementById('teamEmptyNewBtn'),
    teamSearchInput: document.getElementById('teamSearchInput'),
    teamConversationList: document.getElementById('teamConversationList'),
    teamConversationCount: document.getElementById('teamConversationCount'),
    teamEmptyState: document.getElementById('teamEmptyState'),
    teamActiveThread: document.getElementById('teamActiveThread'),
    teamBackBtn: document.getElementById('teamBackBtn'),
    teamThreadAvatar: document.getElementById('teamThreadAvatar'),
    teamThreadName: document.getElementById('teamThreadName'),
    teamThreadBadge: document.getElementById('teamThreadBadge'),
    teamThreadMeta: document.getElementById('teamThreadMeta'),
    teamManageMembersBtn: document.getElementById('teamManageMembersBtn'),
    teamMessagesList: document.getElementById('teamMessagesList'),
    teamTypingIndicator: document.getElementById('teamTypingIndicator'),
    teamTypingText: document.getElementById('teamTypingText'),
    teamReadOnlyBanner: document.getElementById('teamReadOnlyBanner'),
    teamInputBar: document.getElementById('teamInputBar'),
    teamPendingFiles: document.getElementById('teamPendingFiles'),
    teamPendingFilesList: document.getElementById('teamPendingFilesList'),
    teamClearUploadsBtn: document.getElementById('teamClearUploadsBtn'),
    teamMessageForm: document.getElementById('teamMessageForm'),
    teamFileInput: document.getElementById('teamFileInput'),
    teamAttachBtn: document.getElementById('teamAttachBtn'),
    teamMessageInput: document.getElementById('teamMessageInput'),
    teamSendBtn: document.getElementById('teamSendBtn'),

    // Team Modals
    teamNewChatModal: document.getElementById('teamNewChatModal'),
    closeTeamNewChatModal: document.getElementById('closeTeamNewChatModal'),
    cancelTeamNewChatBtn: document.getElementById('cancelTeamNewChatBtn'),
    teamNewChatForm: document.getElementById('teamNewChatForm'),
    teamNewChatType: document.getElementById('teamNewChatType'),
    teamNewChatNameGroup: document.getElementById('teamNewChatNameGroup'),
    teamNewChatName: document.getElementById('teamNewChatName'),
    teamNewChatMembersGroup: document.getElementById('teamNewChatMembersGroup'),
    teamMemberSearchInput: document.getElementById('teamMemberSearchInput'),
    teamNewChatMembers: document.getElementById('teamNewChatMembers'),
    teamNewChatError: document.getElementById('teamNewChatError'),
    submitTeamNewChatBtn: document.getElementById('submitTeamNewChatBtn'),

    teamMembersModal: document.getElementById('teamMembersModal'),
    closeTeamMembersModal: document.getElementById('closeTeamMembersModal'),
    doneTeamMembersBtn: document.getElementById('doneTeamMembersBtn'),
    teamGroupRenameInput: document.getElementById('teamGroupRenameInput'),
    teamGroupRenameBtn: document.getElementById('teamGroupRenameBtn'),
    teamCurrentMembersList: document.getElementById('teamCurrentMembersList'),
    teamAddMemberSelect: document.getElementById('teamAddMemberSelect'),
    teamAddMemberBtn: document.getElementById('teamAddMemberBtn'),

    // Notifications Area C
    notifCategoryTabs: document.getElementById('notifCategoryTabs'),
    notifStatusFilter: document.getElementById('notifStatusFilter'),
    notifSearchInput: document.getElementById('notifSearchInput'),
    notifAckAllBtn: document.getElementById('notifAckAllBtn'),
    notifFeedList: document.getElementById('notifFeedList'),

    // Shared Header / Console
    openAiConsoleBtn: document.getElementById('openAiConsoleBtn'),
    aiConsoleModal: document.getElementById('aiConsoleModal'),
    closeAiConsoleBtn: document.getElementById('closeAiConsoleBtn'),
    aiConsoleBody: document.getElementById('aiConsoleBody'),
    onlineCountText: document.getElementById('onlineCountText'),
    onlineCountDeskText: document.getElementById('onlineCountDeskText'),
    onlineCount: document.getElementById('onlineCount'),
    onlineCountDesk: document.getElementById('onlineCountDesk'),
    socketStatusBadge: document.getElementById('socketStatusBadge'),
    socketStatusDot: document.getElementById('socketStatusDot'),
    socketStatusText: document.getElementById('socketStatusText')
  };

  function setSocketStatusBadge(stateLabel, tone) {
    if (DOM.socketStatusText) DOM.socketStatusText.textContent = stateLabel;
    if (DOM.socketStatusDot) {
      DOM.socketStatusDot.style.background =
        tone === 'ok' ? '#10b981' : tone === 'warn' ? '#f59e0b' : '#ef4444';
    }
    if (DOM.socketStatusBadge) {
      DOM.socketStatusBadge.style.display = 'inline-flex';
    }
  }

  function updateAllAreaBadges() {
    var visitorUnread = Object.values(conversations).reduce(function (s, c) { return s + (c.unread || 0); }, 0);
    var teamUnread = Number(teamState.unreadTotal || 0);
    var notifNew = Number(notifState.counts?.new || 0);

    if (DOM.areaBadgeVisitor) {
      DOM.areaBadgeVisitor.textContent = String(visitorUnread);
      DOM.areaBadgeVisitor.classList.toggle('is-hidden', visitorUnread <= 0);
    }
    if (DOM.areaBadgeTeam) {
      DOM.areaBadgeTeam.textContent = String(teamUnread);
      DOM.areaBadgeTeam.classList.toggle('is-hidden', teamUnread <= 0);
    }
    if (DOM.areaBadgeNotif) {
      DOM.areaBadgeNotif.textContent = String(notifNew);
      DOM.areaBadgeNotif.classList.toggle('is-hidden', notifNew <= 0);
    }

    updateAlertTitle();
    var total = visitorUnread + teamUnread + notifNew;
    if (window.AdminShell && typeof window.AdminShell.syncUnreadIndicators === 'function') {
      window.AdminShell.syncUnreadIndicators(total);
    }
  }

  function switchArea(area) {
    var target = ['visitor', 'team', 'notifications'].indexOf(area) !== -1 ? area : 'visitor';
    activeArea = target;
    if (DOM.commsAreaTabs) {
      DOM.commsAreaTabs.querySelectorAll('.comms-area-tab').forEach(function (tab) {
        var matched = tab.dataset.commsArea === target;
        tab.classList.toggle('active', matched);
        tab.setAttribute('aria-selected', String(matched));
      });
    }
    if (DOM.visitorCommsPanel) DOM.visitorCommsPanel.classList.toggle('is-hidden', target !== 'visitor');
    if (DOM.teamCommsPanel) DOM.teamCommsPanel.classList.toggle('is-hidden', target !== 'team');
    if (DOM.notifCommsPanel) DOM.notifCommsPanel.classList.toggle('is-hidden', target !== 'notifications');

    if (target === 'team') {
      loadTeamData().catch(function () {});
    } else if (target === 'notifications') {
      loadNotifications().catch(function () {});
    }
  }

  async function apiMessagesRequest(pathSuffix, options) {
    return Admin.request(pathSuffix, options);
  }

  // ==========================================================
  // AREA A: VISITOR CONVERSATIONS
  // ==========================================================
  async function loadConversations() {
    try {
      var d = await apiMessagesRequest('/messages');
      if (d && d.success) {
        hydrateConversations(d.messages || [], d.conversations || []);
        mergeVisitorOutbox();
        renderContactList();
        updateAllAreaBadges();
        updateConversationCount();
        populateVisitorAssignSelect();

        var deepCid = new URLSearchParams(window.location.search).get('cid');
        if (deepCid && conversations[deepCid] && !activeConversationId) {
          openConversation(deepCid);
        } else if (activeConversationId && conversations[activeConversationId]) {
          syncActiveHeader(conversations[activeConversationId]);
          renderMessages(conversations[activeConversationId]);
        }
      } else if (DOM.chatContacts) {
        DOM.chatContacts.innerHTML = '<div class="activity-empty">No conversations found</div>';
      }
    } catch (_) {
      if (DOM.chatContacts) DOM.chatContacts.innerHTML = '<div class="activity-empty">Failed to load conversations</div>';
    }
  }

  function hydrateConversations(msgs, convMetaList) {
    var prevConvs = conversations || {};
    conversations = {};
    var metaById = {};
    (convMetaList || []).forEach(function (meta) {
      var id = meta.conversationId || meta._id;
      if (id) metaById[id] = meta;
    });

    msgs.forEach(function (m) {
      var cid = m.conversationId || m.sender?.email || 'unknown';
      if (!conversations[cid]) {
        var meta = metaById[cid] || {};
        conversations[cid] = {
          id: cid,
          name: meta.visitorName || '',
          email: meta.visitorEmail || m.sender?.email || '',
          phone: meta.visitorPhone || '',
          source: meta.channel || m.source || 'website',
          isContactForm: Boolean(meta.isContactForm || meta.channel === 'contact_form' || meta.channel === 'contact' || m.source === 'contact_form' || m.source === 'contact'),
          status: meta.status || 'ai_active',
          workflowStatus: meta.workflowStatus || '',
          handoverState: meta.handoverState || 'none',
          consentMode: meta.consentMode || 'none',
          isPrivacyDeclined: Boolean(meta.isPrivacyDeclined || meta.consentMode === 'declined' || meta.consentRevokedAt),
          assignedTo: meta.assignedTo || null,
          shortRef: meta.shortRef || cid.slice(-5).toUpperCase(),
          handoverSummary: meta.approvedSummary || meta.handoverSummary || '',
          ownerChannelStatus: meta.ownerChannelStatus || null,
          lastMessageSender: meta.lastMessageSender || '',
          consentRevokedAt: meta.consentRevokedAt || '',
          resolved: meta.status === 'resolved' || meta.status === 'closed',
          unread: typeof meta.unreadCount === 'number' ? meta.unreadCount : 0,
          messages: [],
          lastActivity: meta.lastMessageAt || m.createdAt
        };
      }
      conversations[cid].messages.push(m);
      if (typeof metaById[cid]?.unreadCount !== 'number') {
        if (!m.read && m.type !== 'admin' && m.senderType !== 'system' && m.senderType !== 'ai') {
          conversations[cid].unread++;
        }
      }
      if (!conversations[cid].lastActivity || new Date(m.createdAt) > new Date(conversations[cid].lastActivity)) {
        conversations[cid].lastActivity = m.createdAt;
      }
    });

    Object.keys(metaById).forEach(function (cid) {
      if (!conversations[cid]) {
        var meta = metaById[cid];
        conversations[cid] = {
          id: cid,
          name: meta.visitorName || 'Visitor #' + cid.slice(-4),
          email: meta.visitorEmail || '',
          phone: meta.visitorPhone || '',
          source: meta.channel || 'website',
          isContactForm: Boolean(meta.isContactForm || meta.channel === 'contact_form' || meta.channel === 'contact'),
          status: meta.status || 'ai_active',
          workflowStatus: meta.workflowStatus || '',
          handoverState: meta.handoverState || 'none',
          consentMode: meta.consentMode || 'none',
          isPrivacyDeclined: Boolean(meta.isPrivacyDeclined || meta.consentMode === 'declined' || meta.consentRevokedAt),
          assignedTo: meta.assignedTo || null,
          shortRef: meta.shortRef || cid.slice(-5).toUpperCase(),
          handoverSummary: meta.approvedSummary || meta.handoverSummary || '',
          ownerChannelStatus: meta.ownerChannelStatus || null,
          lastMessageSender: meta.lastMessageSender || '',
          consentRevokedAt: meta.consentRevokedAt || '',
          resolved: meta.status === 'resolved' || meta.status === 'closed',
          unread: meta.unreadCount || 0,
          messages: [],
          lastActivity: meta.lastMessageAt || new Date().toISOString()
        };
      }
    });

    // Preserve any locally just-confirmed or in-flight messages during overlapping socket:connect refetches
    var nowMs = Date.now();
    Object.keys(prevConvs).forEach(function (cid) {
      var prev = prevConvs[cid];
      if (!prev || !Array.isArray(prev.messages)) return;
      var target = conversations[cid];
      if (!target) return;
      prev.messages.forEach(function (pm) {
        if (!pm || (!pm.pending && !pm.failed && (!pm._localConfirmedAt || (nowMs - pm._localConfirmedAt) > 15000))) return;
        var existsOnServer = target.messages.some(function (sm) {
          return (sm._id && pm._id && String(sm._id) === String(pm._id)) ||
            (sm.clientMessageId && pm.clientMessageId && sm.clientMessageId === pm.clientMessageId);
        });
        if (!existsOnServer) {
          target.messages.push(pm);
        }
      });
    });

    Object.values(conversations).forEach(function (c) {
      c.messages.sort(function (a, b) {
        return new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime();
      });
      if (!c.name || c.name === 'Visitor' || c.name === 'Website Visitor') {
        c.name = resolveVisitorName(c);
      }
      c.workflowStatus = deriveWorkflowStatus(c);
    });
  }

  function mergeVisitorOutbox() {
    var items = loadOutbox(VISITOR_OUTBOX_KEY);
    var changed = false;
    items.forEach(function (item) {
      if (!item || !item.conversationId) return;
      var c = conversations[item.conversationId];
      if (!c) {
        conversations[item.conversationId] = {
          id: item.conversationId,
          name: 'Visitor #' + String(item.conversationId).slice(-4),
          email: '',
          phone: '',
          source: 'website',
          isContactForm: false,
          status: 'human_active',
          workflowStatus: 'waiting_visitor',
          handoverState: 'active',
          consentMode: 'none',
          isPrivacyDeclined: false,
          assignedTo: null,
          shortRef: String(item.conversationId).slice(-5).toUpperCase(),
          handoverSummary: '',
          ownerChannelStatus: null,
          lastMessageSender: 'admin',
          consentRevokedAt: '',
          resolved: false,
          unread: 0,
          messages: [],
          lastActivity: item.createdAt || new Date().toISOString()
        };
        c = conversations[item.conversationId];
      }
      var serverHas = c.messages.some(function (m) {
        return (m.clientMessageId && item.clientMessageId && m.clientMessageId === item.clientMessageId) ||
          (m._id && item._id && String(m._id) === String(item._id) && !m.pending && !m.failed);
      });
      if (serverHas) {
        changed = true;
      } else {
        c.messages.push(Object.assign({}, item, {
          _id: item._id || item.clientMessageId,
          pending: Boolean(item.pending && !item.failed),
          failed: Boolean(item.failed || !item.pending)
        }));
        c.messages.sort(function (a, b) {
          return new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime();
        });
      }
    });
    if (changed) {
      var remaining = items.filter(function (item) {
        var c = conversations[item.conversationId];
        return !(c && c.messages.some(function (m) {
          return m.clientMessageId && item.clientMessageId && m.clientMessageId === item.clientMessageId && !m.failed && !m.pending;
        }));
      });
      saveOutbox(VISITOR_OUTBOX_KEY, remaining);
    }
  }

  function resolveVisitorName(c) {
    if (!c || !c.messages || !c.messages.length) {
      return 'Visitor #' + String(c?.id || '0000').slice(-4);
    }
    var sorted = c.messages.slice().sort(function (a, b) {
      return new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime();
    });
    for (var i = 0; i < sorted.length; i++) {
      var m = sorted[i];
      if (m.type === 'admin' || m.senderType === 'admin' || m.senderType === 'ai' || m.senderType === 'system') continue;
      var n = m.sender && m.sender.name;
      if (n && String(n).trim() && n !== 'Visitor' && n !== 'Website Visitor') return n;
    }
    return 'Visitor #' + String(c.id || '0000').slice(-4);
  }

  function populateVisitorAssignSelect() {
    if (!DOM.visitorAssignSelect) return;
    var activeConv = activeConversationId ? conversations[activeConversationId] : null;
    var assignedEmail = activeConv?.assignedTo?.email ? String(activeConv.assignedTo.email).toLowerCase() : '';
    var opts = '<option value="">Unassigned</option>';
    teamState.members.forEach(function (m) {
      if (String(m.role || '').toLowerCase() === 'viewer') return;
      var label = (m.name || m.email) + ' (' + (m.isOwner ? 'Owner' : m.role) + ')';
      var selected = assignedEmail && assignedEmail === String(m.email).toLowerCase() ? ' selected' : '';
      opts += '<option value="' + Admin.escapeHTML(m.email) + '"' + selected + '>' + Admin.escapeHTML(label) + '</option>';
    });
    if (assignedEmail && !teamState.members.some(function (m) { return String(m.email).toLowerCase() === assignedEmail; })) {
      opts += '<option value="' + Admin.escapeHTML(assignedEmail) + '" selected>' + Admin.escapeHTML(activeConv.assignedTo.name || assignedEmail) + '</option>';
    }
    DOM.visitorAssignSelect.innerHTML = opts;
  }

  function renderContactList() {
    if (!DOM.chatContacts) return;
    var convs = Object.values(conversations);
    var q = DOM.chatSearch ? DOM.chatSearch.value.toLowerCase().trim() : '';

    if (q) {
      convs = convs.filter(function (c) {
        var matchBasic =
          (c.name || '').toLowerCase().includes(q) ||
          (c.email || '').toLowerCase().includes(q) ||
          (c.shortRef || '').toLowerCase().includes(q) ||
          (c.assignedTo?.name || '').toLowerCase().includes(q);
        var matchMsg = c.messages.some(function (m) {
          if (isPrivacyDeclinedConv(c) && m.senderType === 'ai') return false;
          return (m.content || '').toLowerCase().includes(q);
        });
        return matchBasic || matchMsg;
      });
    }

    if (currentFilter === 'unread') {
      convs = convs.filter(function (c) { return c.unread > 0; });
    } else if (currentFilter === 'waiting_team' || currentFilter === 'human_needed') {
      convs = convs.filter(function (c) { return !c.resolved && deriveWorkflowStatus(c) === 'waiting_team'; });
    } else if (currentFilter === 'waiting_visitor') {
      convs = convs.filter(function (c) { return !c.resolved && deriveWorkflowStatus(c) === 'waiting_visitor'; });
    } else if (currentFilter === 'active') {
      convs = convs.filter(function (c) { return !c.resolved && ['requested', 'waiting', 'human_active', 'ai_active', 'returned_to_ai'].indexOf(c.status) !== -1; });
    } else if (currentFilter === 'contact') {
      convs = convs.filter(function (c) { return c.isContactForm || c.source === 'contact_form' || c.source === 'contact' || c.source === 'email'; });
    } else if (currentFilter === 'ai_active') {
      convs = convs.filter(function (c) { return !c.resolved && (c.status === 'ai_active' || c.status === 'returned_to_ai' || !c.status); });
    } else if (currentFilter === 'resolved') {
      convs = convs.filter(function (c) { return c.resolved || c.status === 'resolved' || c.status === 'closed'; });
    }

    convs.sort(function (a, b) {
      var aImp = isImportantConv(a) ? 1 : 0;
      var bImp = isImportantConv(b) ? 1 : 0;
      if (aImp !== bImp) return bImp - aImp;
      return new Date(b.lastActivity).getTime() - new Date(a.lastActivity).getTime();
    });

    if (!convs.length) {
      DOM.chatContacts.innerHTML = '<div class="activity-empty">No matching visitor conversations</div>';
      return;
    }

    DOM.chatContacts.innerHTML = convs.map(function (c) {
      var isDeclined = isPrivacyDeclinedConv(c);
      var visibleMsgs = isDeclined
        ? c.messages.filter(function (m) { return m.senderType !== 'ai' && m.source !== 'ai'; })
        : c.messages;
      var last = visibleMsgs[visibleMsgs.length - 1];
      var rawContent = '';
      if (isDeclined && (!last || last.senderType === 'system')) {
        rawContent = 'Visitor requested assistance. Conversation history was not shared.';
      } else if (last) {
        rawContent = last.content || (last.fileUrl ? '📎 ' + (last.fileName || 'Attachment') : '');
      } else {
        rawContent = 'No messages yet';
      }

      var isLong = rawContent.length > 52;
      var isExpanded = !!expandedPreviewIds[c.id];
      var isActive = c.id === activeConversationId;
      var isImp = isImportantConv(c);
      var avatarInitial = (c.name[0] || '?').toUpperCase();
      var wf = deriveWorkflowStatus(c);
      var stateLabel = formatStatusLabel(c.status, c);
      var stateClass = 'is-' + (wf === 'waiting_team' ? 'waiting' : wf === 'resolved' ? 'resolved' : wf === 'waiting_visitor' ? 'human_active' : (c.status || 'ai_active'));

      var affordancesHTML = '';
      if (isLong) {
        affordancesHTML =
          '<div class="preview-affordances">' +
            '<button type="button" class="preview-expand-toggle" data-expand-id="' + Admin.escapeHTML(c.id) + '">' +
              (isExpanded ? '▲ Collapse' : '▼ Expand preview') +
            '</button>' +
            '<button type="button" class="preview-peek-btn" data-peek-id="' + Admin.escapeHTML(c.id) + '">' +
              '<span class="material-symbols-outlined" style="font-size:12px;">visibility</span> Peek' +
            '</button>' +
          '</div>';
      }

      var assigneeTag = c.assignedTo?.name
        ? '<span class="chat-assignee-chip">Assigned: ' + Admin.escapeHTML(c.assignedTo.name) + '</span>'
        : '';

      return (
        '<div class="chat-contact' + (c.unread > 0 ? ' unread' : '') + (isImp ? ' is-important-priority' : '') + (c.resolved ? ' resolved' : '') + (isActive ? ' active' : '') + '" data-id="' + Admin.escapeHTML(c.id) + '">' +
          '<div class="chat-contact-avatar">' +
            Admin.escapeHTML(avatarInitial) +
            (onlineUsers[c.id] ? '<span class="online-dot-contact"></span>' : '') +
          '</div>' +
          '<div class="chat-contact-info">' +
            '<div class="chat-contact-top-row">' +
              '<span class="chat-contact-name">' + Admin.escapeHTML(c.name) + '</span>' +
              (isImp ? '<span class="admin-important-badge">IMPORTANT</span>' : '') +
              '<span class="chat-contact-state-pill ' + stateClass + '">' + Admin.escapeHTML(stateLabel) + '</span>' +
            '</div>' +
            (assigneeTag ? '<div class="chat-contact-submeta">' + assigneeTag + '</div>' : '') +
            '<span class="chat-contact-preview' + (isExpanded ? ' expanded' : '') + '" title="' + Admin.escapeHTML(rawContent) + '">' +
              Admin.escapeHTML(rawContent) +
            '</span>' +
            affordancesHTML +
          '</div>' +
          '<div class="chat-contact-meta">' +
            '<span class="chat-contact-time">' + (c.lastActivity ? formatTime(c.lastActivity) : '') + '</span>' +
            (c.unread > 0 ? '<span class="chat-contact-badge">' + c.unread + '</span>' : '') +
          '</div>' +
        '</div>'
      );
    }).join('');

    DOM.chatContacts.querySelectorAll('.chat-contact').forEach(function (el) {
      el.addEventListener('click', function () {
        openConversation(this.dataset.id);
      });
    });

    DOM.chatContacts.querySelectorAll('.preview-expand-toggle').forEach(function (btn) {
      btn.addEventListener('click', function (e) {
        e.stopPropagation();
        var id = this.dataset.expandId;
        expandedPreviewIds[id] = !expandedPreviewIds[id];
        renderContactList();
      });
    });

    DOM.chatContacts.querySelectorAll('.preview-peek-btn').forEach(function (btn) {
      btn.addEventListener('click', function (e) {
        e.stopPropagation();
        showQuickPeekModal(this.dataset.peekId);
      });
    });
  }

  function showQuickPeekModal(cid) {
    var c = conversations[cid];
    if (!c) return;
    var isDeclined = isPrivacyDeclinedConv(c);
    var visibleMsgs = isDeclined
      ? c.messages.filter(function (m) { return m.senderType !== 'ai' && m.source !== 'ai'; })
      : c.messages;
    var last = visibleMsgs[visibleMsgs.length - 1];
    var fullContent = (isDeclined && (!last || last.senderType === 'system'))
      ? 'Visitor requested assistance. Conversation history was not shared.'
      : (last ? (last.content || (last.fileUrl ? '📎 ' + (last.fileName || 'Attachment') : '')) : '');

    var existing = document.getElementById('__quickPeekOverlay');
    if (existing) existing.remove();

    var overlay = document.createElement('div');
    overlay.id = '__quickPeekOverlay';
    overlay.className = 'peek-modal-overlay';
    overlay.innerHTML =
      '<div class="peek-modal-card">' +
        '<div style="display:flex;align-items:center;justify-content:space-between;border-bottom:1px solid var(--admin-border);padding-bottom:12px;">' +
          '<div>' +
            '<span style="font-size:11px;color:var(--admin-accent,#FF6B00);text-transform:uppercase;font-weight:700;">Quick Message Peek · #' + Admin.escapeHTML(c.shortRef || '') + '</span>' +
            '<h3 style="font-size:16px;font-weight:700;color:var(--admin-text);margin-top:2px;">' + Admin.escapeHTML(c.name) + '</h3>' +
            '<span style="font-size:11px;color:var(--admin-text-tertiary);">' + Admin.escapeHTML(c.email || c.source) + '</span>' +
          '</div>' +
          '<button type="button" id="closePeekBtn" style="background:transparent;border:none;color:var(--admin-text-tertiary);cursor:pointer;font-size:18px;">✕</button>' +
        '</div>' +
        '<div style="background:var(--admin-surface);padding:14px;border-radius:10px;border:1px solid var(--admin-border);max-height:260px;overflow-y:auto;">' +
          '<div style="font-size:11px;color:var(--admin-text-tertiary);margin-bottom:6px;">Latest Permitted Content:</div>' +
          '<p style="font-size:13px;line-height:1.55;color:var(--admin-text);white-space:pre-wrap;">' + Admin.escapeHTML(fullContent) + '</p>' +
        '</div>' +
        '<div style="display:flex;align-items:center;justify-content:flex-end;gap:8px;">' +
          '<button type="button" id="dismissPeekBtn" class="filter-tab" style="padding:8px 16px;">Close Peek</button>' +
          '<button type="button" id="openChatFromPeek" class="admin-action-chip">Open &amp; Reply</button>' +
        '</div>' +
      '</div>';

    document.body.appendChild(overlay);
    function close() { overlay.remove(); }
    overlay.addEventListener('click', function (e) { if (e.target === overlay) close(); });
    overlay.querySelector('#closePeekBtn').addEventListener('click', close);
    overlay.querySelector('#dismissPeekBtn').addEventListener('click', close);
    overlay.querySelector('#openChatFromPeek').addEventListener('click', function () {
      close();
      openConversation(cid);
    });
  }

  function syncActiveHeader(c) {
    if (!c) return;
    if (DOM.chatActiveAvatar) DOM.chatActiveAvatar.textContent = (c.name[0] || '?').toUpperCase();
    if (DOM.chatActiveName) DOM.chatActiveName.textContent = c.name;
    var wf = deriveWorkflowStatus(c);
    if (DOM.chatStateBadge) {
      DOM.chatStateBadge.textContent = formatStatusLabel(c.status, c);
      DOM.chatStateBadge.className = 'admin-state-pill is-' + (wf === 'waiting_team' ? 'waiting' : wf === 'resolved' ? 'resolved' : wf === 'waiting_visitor' ? 'human_active' : (c.status || 'ai_active'));
    }
    var detailParts = [];
    if (c.email) detailParts.push(c.email);
    if (c.phone) detailParts.push(c.phone);
    detailParts.push((c.source || 'website').toUpperCase());
    if (c.shortRef) detailParts.push('#' + c.shortRef);
    if (c.assignedTo?.name) detailParts.push('Responder: ' + c.assignedTo.name);
    if (DOM.chatActiveDetails) DOM.chatActiveDetails.textContent = detailParts.join(' · ');
    if (DOM.chatActiveStatus) DOM.chatActiveStatus.textContent = onlineUsers[c.id] ? 'Online' : '';

    if (DOM.visitorAssignSelect) {
      populateVisitorAssignSelect();
    }
    if (DOM.visitorWorkflowSelect) {
      DOM.visitorWorkflowSelect.value = wf;
    }

    if (DOM.quickTakeoverBtn) {
      DOM.quickTakeoverBtn.style.display = (c.status === 'human_active') ? 'none' : 'inline-flex';
    }
    if (DOM.quickReturnAiBtn) {
      DOM.quickReturnAiBtn.style.display = (c.status === 'human_active' || c.status === 'waiting' || c.status === 'requested') ? 'inline-flex' : 'none';
    }
    if (DOM.markResolvedBtn) {
      DOM.markResolvedBtn.innerHTML = c.resolved
        ? '<span class="material-symbols-outlined">replay</span> Reopen Conversation'
        : '<span class="material-symbols-outlined">check_circle</span> Mark Resolved';
    }

    if (DOM.handoverContextBanner) {
      var isDeclined = isPrivacyDeclinedConv(c);
      if (['requested', 'waiting', 'human_active', 'resolved'].indexOf(c.status) !== -1 && (isDeclined || c.consentMode || c.handoverSummary || c.ownerChannelStatus)) {
        var privacyTxt = isDeclined
          ? (c.consentRevokedAt ? 'Privacy: Visitor withdrew shared context' : 'Privacy: Visitor requested assistance (no AI history shared)')
          : (c.consentMode === 'selected_or_summary' || c.consentMode === 'summary_plus_latest')
            ? 'Privacy: Visitor selected context / summary'
            : 'Privacy: Full conversation shared';

        var chHTML = '';
        if (c.ownerChannelStatus && Object.keys(c.ownerChannelStatus).length) {
          var chList = [
            { key: 'email', label: 'Email' },
            { key: 'telegram', label: 'Telegram' },
            { key: 'whatsapp', label: 'WhatsApp' }
          ];
          chHTML = ' <span style="display:inline-flex;gap:6px;flex-wrap:wrap;margin-left:8px;">' +
            chList.map(function (ch) {
              var st = c.ownerChannelStatus[ch.key] || 'skipped';
              var badgeLabel = ch.label + ': ' + st;
              return '<span class="admin-state-pill ' + (st === 'sent' ? 'is-ai_active' : 'is-paused') + '" style="font-size:0.65rem;padding:2px 6px;">' + Admin.escapeHTML(badgeLabel) + '</span>';
            }).join('') +
            '</span>';
        }

        DOM.handoverContextBanner.style.display = 'flex';
        DOM.handoverContextBanner.innerHTML =
          '<span style="display:flex;flex-wrap:wrap;align-items:center;gap:4px;"><strong>Handover #' + Admin.escapeHTML(c.shortRef || '') + '</strong> · ' + Admin.escapeHTML(privacyTxt) +
          (!isDeclined && c.handoverSummary ? ' — ' + Admin.escapeHTML(c.handoverSummary.slice(0, 160)) : '') +
          chHTML +
          '</span>';
      } else {
        DOM.handoverContextBanner.style.display = 'none';
      }
    }
  }

  async function openConversation(cid) {
    activeConversationId = cid;
    var c = conversations[cid];
    if (!c) return;

    c.unread = 0;
    c.messages.forEach(function (m) { m.read = true; });

    if (DOM.chatEmpty) DOM.chatEmpty.style.display = 'none';
    if (DOM.chatActive) DOM.chatActive.style.display = 'flex';

    syncActiveHeader(c);
    renderMessages(c);
    renderContactList();
    updateAllAreaBadges();
    scrollToBottom();
    setTimeout(scrollToBottom, 120);

    if (DOM.chatMessageInput) {
      DOM.chatMessageInput.focus();
      autoResizeTextarea(DOM.chatMessageInput, 36, 120);
    }

    if (currentUserRole !== 'viewer') {
      var sock = getLiveSocket();
      if (sock && sock.connected) {
        sock.emit('admin-mark-read', { conversationId: cid });
      }
      apiMessagesRequest('/messages/conversation/' + encodeURIComponent(cid) + '/read-all', { method: 'PUT' }).catch(function () {});
    }

    if (window.innerWidth <= 900) {
      if (DOM.chatSidebar) DOM.chatSidebar.classList.add('hidden');
      if (DOM.chatMain) DOM.chatMain.classList.add('active');
    }
  }

  function renderMessages(c) {
    if (!DOM.chatMessages) return;
    var isDeclined = isPrivacyDeclinedConv(c);
    var html = '';
    if (isDeclined) {
      html +=
        '<div class="visitor-privacy-notice">' +
          '<span class="material-symbols-outlined">lock</span>' +
          '<span>Visitor requested assistance. Conversation history was not shared.</span>' +
        '</div>';
    }

    var lastDate = '';
    var q = inThreadQuery ? inThreadQuery.toLowerCase().trim() : '';
    var sorted = c.messages.slice().sort(function (a, b) {
      return new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime();
    });

    sorted.forEach(function (m) {
      if (isDeclined && (m.senderType === 'ai' || m.source === 'ai')) return;
      if (q && (m.content || '').toLowerCase().indexOf(q) === -1) return;

      if (m.senderType === 'system' || m.type === 'system') {
        var sysText = (window.GeeoohMarkdown && typeof window.GeeoohMarkdown.stripStrayHtmlOutsideCode === 'function')
          ? window.GeeoohMarkdown.stripStrayHtmlOutsideCode(m.content || '')
          : String(m.content || '');
        html += '<div class="admin-system-line">' + Admin.escapeHTML(sysText) + '</div>';
        return;
      }

      var d = new Date(m.createdAt).toDateString();
      var today = new Date().toDateString();
      var yesterday = new Date(Date.now() - 86400000).toDateString();
      if (d !== lastDate) {
        html +=
          '<div class="chat-date-divider"><span>' +
          (d === today ? 'Today' : d === yesterday ? 'Yesterday' : new Date(m.createdAt).toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric' })) +
          '</span></div>';
        lastDate = d;
      }

      var isAi = m.senderType === 'ai' || m.source === 'ai';
      var isAdmin = m.type === 'admin' || m.senderType === 'admin' || isAi;
      var senderLabelHTML = '';
      if (isAi) {
        senderLabelHTML =
          '<div class="chat-sender-label">GEEOOH Assistant <span class="chat-ai-pill is-inline">AI</span></div>';
      } else if (isAdmin) {
        var adminName = (m.sender && m.sender.name) || 'Ganiyu Usman';
        var via = m.source && m.source !== 'website' && m.source !== 'dashboard' ? ' via ' + m.source : '';
        senderLabelHTML =
          '<div class="chat-sender-label">' + Admin.escapeHTML(adminName + via) + '</div>';
      } else {
        var visitorLabel = (m.sender && m.sender.name) || c.name || 'Visitor';
        senderLabelHTML =
          '<div class="chat-sender-label">' + Admin.escapeHTML(visitorLabel) + '</div>';
      }

      var status = '';
      if (isAdmin && !isAi) {
        if (m.pending) status = '<span class="msg-status pending">Sending…</span>';
        else if (m.failed) {
          status =
            '<span class="msg-status failed">Failed</span>' +
            '<button type="button" class="msg-retry-btn" data-visitor-retry="' + Admin.escapeHTML(m.clientMessageId || m._id) + '">Retry</button>';
        } else if (m.read) status = '<span class="msg-status read" title="Read">✓✓ Read</span>';
        else if (m.delivered) status = '<span class="msg-status delivered" title="Delivered">✓✓</span>';
        else status = '<span class="msg-status sent" title="Sent">✓</span>';
      }

      html +=
        '<div class="chat-bubble ' + (isAdmin ? 'admin' : 'visitor') + (isAi ? ' ai-msg' : '') + (m.failed ? ' is-failed' : '') + '" id="bubble-' + Admin.escapeHTML(m._id) + '">' +
          '<div class="chat-bubble-avatar">' + (isAi ? 'AI' : isAdmin ? Admin.escapeHTML(((m.sender?.name || 'G')[0] || 'G').toUpperCase()) : Admin.escapeHTML((c.name[0] || '?').toUpperCase())) + '</div>' +
          '<div class="chat-bubble-stack">' +
            senderLabelHTML +
            '<div class="message-bubble"><div class="message-content chat-bubble-content">' + renderBubble(m, isAdmin) + '</div></div>' +
            '<div class="message-time chat-bubble-time"><span>' + formatTime(m.createdAt) + '</span>' + status + '</div>' +
          '</div>' +
        '</div>';
    });

    DOM.chatMessages.innerHTML = html || '<div class="activity-empty">No matching messages</div>';
    DOM.chatMessages.querySelectorAll('[data-visitor-retry]').forEach(function (btn) {
      btn.addEventListener('click', function () {
        retryVisitorOutbox(this.dataset.visitorRetry);
      });
    });

    if (window.GeeoohMarkdown && typeof window.GeeoohMarkdown.wireInteractive === 'function') {
      window.GeeoohMarkdown.wireInteractive(DOM.chatMessages);
    }
    wireVoiceNotes(DOM.chatMessages);
    scrollToBottom();
  }

  function formatRichText(text) {
    if (window.GeeoohMarkdown && typeof window.GeeoohMarkdown.render === 'function') {
      return window.GeeoohMarkdown.render(text || '', { streaming: false });
    }
    var clean = String(text || '').replace(/<\/?[a-zA-Z][^>]*>/g, '');
    return Admin.escapeHTML(clean).replace(/\n/g, '<br>');
  }

  function renderBubble(m, isAdmin) {
    var hasSafeFile = m.fileUrl && /^(https?:\/\/|\/|\.?\/|blob:)/i.test(String(m.fileUrl).trim());
    if (hasSafeFile) {
      var ext = (m.fileUrl || '').split('?')[0].split('.').pop().toLowerCase();
      if (['jpg', 'jpeg', 'png', 'gif', 'webp'].indexOf(ext) !== -1) {
        return '<img src="' + Admin.escapeHTML(m.fileUrl) + '" class="chat-bubble-image" onclick="window.open(this.src)" loading="lazy" />';
      }
      if (['mp3', 'wav', 'ogg', 'webm', 'mp4', 'm4a'].indexOf(ext) !== -1 || (m.fileName && m.fileName.indexOf('Voice Note') !== -1)) {
        return buildVoiceNoteHTML(m.fileUrl, isAdmin);
      }
      return '<a href="' + Admin.escapeHTML(m.fileUrl) + '" target="_blank" rel="noopener noreferrer" class="chat-bubble-file"><span class="material-symbols-outlined">description</span>' + Admin.escapeHTML(m.fileName || 'Download') + '</a>';
    }
    return formatRichText(m.content || '');
  }

  function scrollToBottom() {
    if (DOM.chatMessages) {
      setTimeout(function () {
        DOM.chatMessages.scrollTop = DOM.chatMessages.scrollHeight;
      }, 45);
    }
  }

  async function dispatchVisitorReply(msg) {
    var c = conversations[msg.conversationId];
    try {
      var res = await apiMessagesRequest('/messages', {
        method: 'POST',
        body: JSON.stringify({
          conversationId: msg.conversationId,
          senderType: 'admin',
          type: 'admin',
          content: msg.content,
          fileUrl: msg.fileUrl,
          fileName: msg.fileName,
          sender: msg.sender,
          source: 'dashboard',
          clientMessageId: msg.clientMessageId
        })
      });
      if (res && res.success && res.message && (res.message._id || res.message.id)) {
        var confirmed = Object.assign({}, res.message, {
          clientMessageId: res.message.clientMessageId || msg.clientMessageId,
          pending: false,
          failed: false,
          delivered: true,
          _localConfirmedAt: Date.now()
        });
        removeOutboxItem(VISITOR_OUTBOX_KEY, msg.clientMessageId);
        if (c) {
          var existing = c.messages.find(function (m) {
            return (m.clientMessageId && m.clientMessageId === msg.clientMessageId) ||
              (m._id && (m._id === msg._id || m._id === confirmed._id));
          });
          if (existing) {
            Object.assign(existing, confirmed);
          } else {
            c.messages.push(confirmed);
          }
          c.messages.sort(function (a, b) {
            return new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime();
          });
          if (res.conversation) {
            c.status = res.conversation.status || 'human_active';
            c.workflowStatus = res.conversation.workflowStatus || 'waiting_visitor';
            if (res.conversation.assignedTo) c.assignedTo = res.conversation.assignedTo;
            c.resolved = c.status === 'resolved' || c.status === 'closed';
          }
        }
        return true;
      }
      var errText = (res && res.message) || 'Message could not be confirmed by server.';
      upsertOutboxItem(VISITOR_OUTBOX_KEY, Object.assign({}, msg, { pending: false, failed: true, errorReason: errText }));
      if (c) {
        var fail = c.messages.find(function (m) { return m.clientMessageId === msg.clientMessageId; });
        if (fail) { fail.pending = false; fail.failed = true; fail.errorReason = errText; }
      }
      Admin.showToast(errText, 'error');
      return false;
    } catch (err) {
      var errMsg = (err && err.message) || 'Network error while sending reply.';
      upsertOutboxItem(VISITOR_OUTBOX_KEY, Object.assign({}, msg, { pending: false, failed: true, errorReason: errMsg }));
      if (c) {
        var failLocal = c.messages.find(function (m) { return m.clientMessageId === msg.clientMessageId; });
        if (failLocal) { failLocal.pending = false; failLocal.failed = true; failLocal.errorReason = errMsg; }
      }
      Admin.showToast(errMsg, 'error');
      return false;
    }
  }

  async function retryVisitorOutbox(clientMessageId) {
    if (!activeConversationId) return;
    var c = conversations[activeConversationId];
    if (!c) return;
    var target = c.messages.find(function (m) {
      return m.clientMessageId === clientMessageId || m._id === clientMessageId;
    });
    if (!target) return;
    target.pending = true;
    target.failed = false;
    upsertOutboxItem(VISITOR_OUTBOX_KEY, Object.assign({}, target, { pending: true, failed: false }));
    renderMessages(c);
    await dispatchVisitorReply(target);
    syncActiveHeader(c);
    renderMessages(c);
    renderContactList();
  }

  async function sendMessage(e) {
    if (e && e.preventDefault) e.preventDefault();
    if (isSending || !DOM.chatMessageInput) return;
    if (currentUserRole === 'viewer') {
      Admin.showToast('Viewer accounts have read-only access to visitor conversations.', 'warning');
      return;
    }

    var content = DOM.chatMessageInput.value.trim();
    if (!content && !uploadedFiles.length) return;
    if (!activeConversationId) return;
    var c = conversations[activeConversationId];
    if (!c) return;

    isSending = true;
    if (DOM.chatSendBtn) {
      DOM.chatSendBtn.disabled = true;
      DOM.chatSendBtn.style.opacity = '0.5';
    }

    var messagesToSend = [];
    if (uploadedFiles.length > 0) {
      uploadedFiles.forEach(function (f) {
        messagesToSend.push({ fileUrl: f.url, fileName: f.name, content: content || '📎 ' + f.name });
      });
    } else {
      messagesToSend.push({ content: content });
    }

    var senderObj = {
      name: currentUser?.name || 'Ganiyu Usman',
      email: currentUserEmail || 'admin@geeooh.dev'
    };

    for (var i = 0; i < messagesToSend.length; i++) {
      var fdata = messagesToSend[i];
      var clientMessageId = 'adm_' + Date.now() + '_' + Math.random().toString(36).slice(2, 7);
      var msg = {
        _id: clientMessageId,
        clientMessageId: clientMessageId,
        conversationId: activeConversationId,
        content: fdata.content,
        sender: senderObj,
        senderType: 'admin',
        type: 'admin',
        read: false,
        delivered: false,
        replied: true,
        createdAt: new Date().toISOString(),
        pending: true,
        failed: false
      };
      if (fdata.fileUrl) {
        msg.fileUrl = fdata.fileUrl;
        msg.fileName = fdata.fileName;
      }

      upsertOutboxItem(VISITOR_OUTBOX_KEY, msg);
      c.messages.push(msg);
      c.lastActivity = msg.createdAt;
      c.lastMessageSender = 'admin';
      c.status = 'human_active';
      c.workflowStatus = 'waiting_visitor';
      c.resolved = false;
      syncActiveHeader(c);
      renderMessages(c);

      await dispatchVisitorReply(msg);
    }

    if (activeConversationId && conversations[activeConversationId]) {
      syncActiveHeader(conversations[activeConversationId]);
      renderMessages(conversations[activeConversationId]);
    }
    renderContactList();
    scrollToBottom();

    DOM.chatMessageInput.value = '';
    DOM.chatMessageInput.style.height = '36px';
    clearUploads();

    isSending = false;
    if (DOM.chatSendBtn) {
      DOM.chatSendBtn.disabled = false;
      DOM.chatSendBtn.style.opacity = '1';
    }
  }

  async function changeConversationStatus(action) {
    if (!activeConversationId) return;
    var c = conversations[activeConversationId];
    if (!c) return;
    try {
      var res = await apiMessagesRequest('/messages/conversations/' + encodeURIComponent(activeConversationId) + '/status', {
        method: 'PATCH',
        body: JSON.stringify({ action: action })
      });
      if (res && res.success && res.conversation) {
        c.status = res.conversation.status;
        c.workflowStatus = res.conversation.workflowStatus || deriveWorkflowStatus(res.conversation);
        c.handoverState = res.conversation.handoverState;
        c.resolved = c.status === 'resolved' || c.status === 'closed';
        if (res.systemMessage) {
          var dup = c.messages.some(function (x) { return x._id === res.systemMessage._id; });
          if (!dup) c.messages.push(res.systemMessage);
        }
        syncActiveHeader(c);
        renderMessages(c);
        renderContactList();
        Admin.showToast('Updated status: ' + formatStatusLabel(c.status, c), 'success');
      }
    } catch (_) {
      Admin.showToast('Could not update conversation status', 'error');
    }
    if (DOM.conversationMenu) DOM.conversationMenu.style.display = 'none';
  }

  async function assignActiveConversation(assigneeEmail) {
    if (!activeConversationId) return;
    var c = conversations[activeConversationId];
    if (!c) return;
    try {
      var res = await window.api.assignConversation(activeConversationId, assigneeEmail);
      if (res && res.success && res.conversation) {
        c.assignedTo = res.conversation.assignedTo || null;
        syncActiveHeader(c);
        renderContactList();
        Admin.showToast(c.assignedTo ? ('Assigned to ' + c.assignedTo.name) : 'Unassigned conversation', 'success');
      } else {
        Admin.showToast((res && res.message) || 'Failed to update responder', 'error');
      }
    } catch (err) {
      Admin.showToast((err && err.message) || 'Failed to update responder', 'error');
    }
  }

  var EMOJI_CATEGORIES = {
    Smileys: ['😄','😂','🤣','😊','😇','🙂','😉','😍','🥰','😘','😋','😎','🤔','🤫','🤗','🤩','🥳','🥺','😱','🔥'],
    Gestures: ['👍','👎','👏','🙌','🙏','🤝','👊','✌️','🤞','🤙','👋','🫡','✍️','💪','🧑‍💻'],
    Work: ['💻','📱','📈','📊','📁','📄','📎','📌','✉️','📧','🛠️','⚙️','🔑','🔒','📦','💡','🚀'],
    Reactions: ['❤️','🔥','⭐','✨','💯','✅','❌','⚠️','❓','❗','⏳','⏰','⚡','🎯','🎉','🏆','🔔','💬']
  };

  function showProperEmojiPicker() {
    var existing = document.querySelector('.proper-emoji-picker');
    if (existing) { existing.remove(); return; }

    var picker = document.createElement('div');
    picker.className = 'proper-emoji-picker';
    var categoriesHTML = Object.keys(EMOJI_CATEGORIES).map(function (cat, i) {
      return '<button type="button" class="emoji-category-btn' + (i === 0 ? ' active' : '') + '" data-cat="' + cat + '">' + cat + '</button>';
    }).join('');

    picker.innerHTML =
      '<div class="emoji-picker-search"><input type="text" class="emoji-search-input" placeholder="Search emojis..." autocomplete="off" /></div>' +
      '<div class="emoji-picker-categories">' + categoriesHTML + '</div>' +
      '<div class="emoji-picker-grid" id="__emojiGrid"></div>';

    var grid = picker.querySelector('#__emojiGrid');
    var currentCat = 'Smileys';
    function renderGrid(emojis) {
      grid.innerHTML = emojis.map(function (e) { return '<button type="button" class="emoji-btn">' + e + '</button>'; }).join('');
    }
    renderGrid(EMOJI_CATEGORIES[currentCat]);

    picker.querySelectorAll('.emoji-category-btn').forEach(function (btn) {
      btn.addEventListener('click', function (e) {
        e.stopPropagation();
        picker.querySelectorAll('.emoji-category-btn').forEach(function (b) { b.classList.remove('active'); });
        btn.classList.add('active');
        currentCat = btn.dataset.cat;
        renderGrid(EMOJI_CATEGORIES[currentCat]);
      });
    });

    picker.querySelector('.emoji-search-input').addEventListener('input', function () {
      var q = this.value.toLowerCase().trim();
      if (!q) { renderGrid(EMOJI_CATEGORIES[currentCat]); return; }
      var all = [];
      Object.values(EMOJI_CATEGORIES).forEach(function (arr) { all = all.concat(arr); });
      renderGrid(Array.from(new Set(all)));
    });

    grid.addEventListener('click', function (e) {
      var btn = e.target.closest('.emoji-btn');
      if (btn && DOM.chatMessageInput) {
        var start = DOM.chatMessageInput.selectionStart || 0;
        var end = DOM.chatMessageInput.selectionEnd || 0;
        var val = DOM.chatMessageInput.value;
        DOM.chatMessageInput.value = val.substring(0, start) + btn.textContent + val.substring(end);
        DOM.chatMessageInput.selectionStart = DOM.chatMessageInput.selectionEnd = start + btn.textContent.length;
        autoResizeTextarea(DOM.chatMessageInput, 36, 120);
        DOM.chatMessageInput.focus();
        picker.remove();
      }
    });

    DOM.visitorCommsPanel.querySelector('.chat-input-bar').appendChild(picker);
    setTimeout(function () {
      document.addEventListener('click', function close(e) {
        if (!picker.contains(e.target) && e.target !== DOM.emojiBtn) {
          picker.remove();
          document.removeEventListener('click', close);
        }
      });
    }, 80);
  }

  async function uploadFile(file) {
    var fd = new FormData();
    fd.append('file', file);
    var base = (Admin && typeof Admin.API_BASE === 'string' && Admin.API_BASE) ? Admin.API_BASE : '/api/v1';
    try {
      var r = await fetch(base + '/upload/public', {
        method: 'POST',
        credentials: 'include',
        headers: { 'X-Requested-With': 'XMLHttpRequest' },
        body: fd
      });
      var d = await r.json();
      return d.success ? d.url : null;
    } catch (_) { return null; }
  }

  async function handleFiles(files) {
    for (var i = 0; i < files.length; i++) {
      var url = await uploadFile(files[i]);
      if (url) uploadedFiles.push({ url: url, name: files[i].name, type: files[i].type });
    }
    renderUploadPreviews();
  }

  function renderUploadPreviews() {
    if (!DOM.uploadPreviewBar) return;
    if (!uploadedFiles.length) { DOM.uploadPreviewBar.style.display = 'none'; return; }
    DOM.uploadPreviewBar.style.display = 'flex';
    DOM.uploadPreviewList.innerHTML = uploadedFiles.map(function (f, i) {
      return '<div class="upload-preview-item"><div style="font-size:11px;padding:3px 8px;">' + Admin.escapeHTML(f.name) + '</div><button type="button" class="upload-preview-remove" data-idx="' + i + '">×</button></div>';
    }).join('');
    DOM.uploadPreviewList.querySelectorAll('.upload-preview-remove').forEach(function (b) {
      b.addEventListener('click', function (e) {
        e.stopPropagation();
        uploadedFiles.splice(parseInt(this.dataset.idx, 10), 1);
        renderUploadPreviews();
      });
    });
  }

  function clearUploads() {
    uploadedFiles = [];
    if (DOM.uploadPreviewBar) DOM.uploadPreviewBar.style.display = 'none';
    if (DOM.fileInput) DOM.fileInput.value = '';
  }

  function formatSec(sec) {
    if (!isFinite(sec) || sec < 0) sec = 0;
    var m = Math.floor(sec / 60);
    var s = Math.floor(sec % 60);
    return m + ':' + (s < 10 ? '0' : '') + s;
  }

  function pickAudioMime() {
    if (typeof MediaRecorder === 'undefined' || !MediaRecorder.isTypeSupported) {
      return { mimeType: 'audio/webm', ext: 'webm' };
    }
    var candidates = [
      { mimeType: 'audio/webm;codecs=opus', ext: 'webm' },
      { mimeType: 'audio/webm', ext: 'webm' },
      { mimeType: 'audio/mp4', ext: 'm4a' },
      { mimeType: 'audio/ogg;codecs=opus', ext: 'ogg' },
      { mimeType: 'audio/ogg', ext: 'ogg' }
    ];
    for (var i = 0; i < candidates.length; i++) {
      if (MediaRecorder.isTypeSupported(candidates[i].mimeType)) return candidates[i];
    }
    return { mimeType: 'audio/webm', ext: 'webm' };
  }

  function clearVoicePreview() {
    if (voicePreviewState.audio) {
      try { voicePreviewState.audio.pause(); } catch (_) {}
      voicePreviewState.audio = null;
    }
    if (voicePreviewState.objectUrl) {
      try { URL.revokeObjectURL(voicePreviewState.objectUrl); } catch (_) {}
      voicePreviewState.objectUrl = null;
    }
    voicePreviewState.blob = null;
    voicePreviewState.sending = false;
    if (DOM.voicePreviewBar) DOM.voicePreviewBar.style.display = 'none';
    if (DOM.chatSendForm) DOM.chatSendForm.style.display = 'flex';
    if (DOM.voicePreviewPlayBtn) {
      DOM.voicePreviewPlayBtn.innerHTML = '<span class="material-symbols-outlined">play_arrow</span>';
    }
    if (DOM.voicePreviewRange) DOM.voicePreviewRange.value = '0';
    if (DOM.voicePreviewCurrent) DOM.voicePreviewCurrent.textContent = '0:00';
    if (DOM.voicePreviewDuration) DOM.voicePreviewDuration.textContent = '0:00';
    if (DOM.voicePreviewSendBtn) DOM.voicePreviewSendBtn.disabled = false;
  }

  function showVoicePreview(blob, mimeType, ext, fallbackDur) {
    clearVoicePreview();
    var url = URL.createObjectURL(blob);
    var audio = new Audio(url);
    voicePreviewState.blob = blob;
    voicePreviewState.mimeType = mimeType;
    voicePreviewState.ext = ext;
    voicePreviewState.durationSec = fallbackDur;
    voicePreviewState.objectUrl = url;
    voicePreviewState.audio = audio;

    if (DOM.voicePreviewDuration) DOM.voicePreviewDuration.textContent = formatSec(fallbackDur);
    if (DOM.voiceRecordingBar) DOM.voiceRecordingBar.style.display = 'none';
    if (DOM.chatSendForm) DOM.chatSendForm.style.display = 'none';
    if (DOM.voicePreviewBar) DOM.voicePreviewBar.style.display = 'flex';

    audio.addEventListener('loadedmetadata', function () {
      if (isFinite(audio.duration) && audio.duration > 0) {
        voicePreviewState.durationSec = audio.duration;
        if (DOM.voicePreviewDuration) DOM.voicePreviewDuration.textContent = formatSec(audio.duration);
      }
    });
    audio.addEventListener('timeupdate', function () {
      var dur = (isFinite(audio.duration) && audio.duration > 0) ? audio.duration : (voicePreviewState.durationSec || 1);
      if (DOM.voicePreviewCurrent) DOM.voicePreviewCurrent.textContent = formatSec(audio.currentTime);
      if (DOM.voicePreviewRange) DOM.voicePreviewRange.value = String(Math.min(100, Math.round((audio.currentTime / dur) * 100)));
    });
    audio.addEventListener('play', function () {
      if (DOM.voicePreviewPlayBtn) DOM.voicePreviewPlayBtn.innerHTML = '<span class="material-symbols-outlined">pause</span>';
    });
    audio.addEventListener('pause', function () {
      if (DOM.voicePreviewPlayBtn) DOM.voicePreviewPlayBtn.innerHTML = '<span class="material-symbols-outlined">play_arrow</span>';
    });
    audio.addEventListener('ended', function () {
      if (DOM.voicePreviewPlayBtn) DOM.voicePreviewPlayBtn.innerHTML = '<span class="material-symbols-outlined">play_arrow</span>';
      if (DOM.voicePreviewRange) DOM.voicePreviewRange.value = '0';
      if (DOM.voicePreviewCurrent) DOM.voicePreviewCurrent.textContent = '0:00';
    });
  }

  async function sendVoicePreview() {
    if (!voicePreviewState.blob || voicePreviewState.sending) return;
    if (!activeConversationId) {
      Admin.showToast('Open a conversation before sending a voice note.', 'error');
      return;
    }
    voicePreviewState.sending = true;
    if (DOM.voicePreviewSendBtn) DOM.voicePreviewSendBtn.disabled = true;
    var filename = 'voice-note.' + (voicePreviewState.ext || 'webm');
    var file = new File([voicePreviewState.blob], filename, { type: voicePreviewState.mimeType });
    var url = await uploadFile(file);
    if (!url) {
      voicePreviewState.sending = false;
      if (DOM.voicePreviewSendBtn) DOM.voicePreviewSendBtn.disabled = false;
      Admin.showToast('Voice upload failed — recording preserved so you can retry.', 'error');
      return;
    }
    var dur = Math.max(1, Math.round(voicePreviewState.durationSec || 1));
    uploadedFiles.push({ url: url, name: 'Voice Note (' + dur + 's)', type: voicePreviewState.mimeType });
    clearVoicePreview();
    await sendMessage();
  }

  async function startRecording() {
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
      Admin.showToast('Voice recording is not supported in this browser.', 'error');
      return;
    }
    clearVoicePreview();
    try {
      var s = await navigator.mediaDevices.getUserMedia({ audio: true });
      var chosen = pickAudioMime();
      var recorderOpts = chosen.mimeType && MediaRecorder.isTypeSupported && MediaRecorder.isTypeSupported(chosen.mimeType)
        ? { mimeType: chosen.mimeType }
        : undefined;
      mediaRecorder = recorderOpts ? new MediaRecorder(s, recorderOpts) : new MediaRecorder(s);
      audioChunks = [];
      cancelledRecording = false;

      mediaRecorder.ondataavailable = function (e) { if (e.data && e.data.size > 0) audioChunks.push(e.data); };
      mediaRecorder.onstop = function () {
        s.getTracks().forEach(function (t) { t.stop(); });
        if (cancelledRecording || !audioChunks.length) return;
        var mime = mediaRecorder.mimeType || chosen.mimeType || 'audio/webm';
        var ext = mime.indexOf('mp4') !== -1 || mime.indexOf('m4a') !== -1 ? 'm4a' : mime.indexOf('ogg') !== -1 ? 'ogg' : 'webm';
        var dur = Math.max(1, Math.round((Date.now() - recordingStart) / 1000));
        var blob = new Blob(audioChunks, { type: mime });
        showVoicePreview(blob, mime, ext, dur);
      };

      mediaRecorder.start(250);
      if (DOM.voiceRecordingBar) DOM.voiceRecordingBar.style.display = 'flex';
      if (DOM.chatSendForm) DOM.chatSendForm.style.display = 'none';
      if (DOM.voiceRecordingTime) DOM.voiceRecordingTime.textContent = '00:00';
      recordingStart = Date.now();
      recordingTimer = setInterval(function () {
        var e = Math.floor((Date.now() - recordingStart) / 1000);
        if (DOM.voiceRecordingTime) {
          DOM.voiceRecordingTime.textContent = String(Math.floor(e / 60)).padStart(2, '0') + ':' + String(e % 60).padStart(2, '0');
        }
      }, 1000);
    } catch (_) {
      Admin.showToast('Microphone permission denied', 'error');
    }
  }

  function stopRecording() {
    cancelledRecording = false;
    clearInterval(recordingTimer);
    if (mediaRecorder && mediaRecorder.state === 'recording') {
      mediaRecorder.stop();
    } else {
      if (DOM.voiceRecordingBar) DOM.voiceRecordingBar.style.display = 'none';
      if (DOM.chatSendForm) DOM.chatSendForm.style.display = 'flex';
    }
  }

  function cancelRecording() {
    cancelledRecording = true;
    clearInterval(recordingTimer);
    if (mediaRecorder && mediaRecorder.state === 'recording') mediaRecorder.stop();
    audioChunks = [];
    clearVoicePreview();
    if (DOM.voiceRecordingBar) DOM.voiceRecordingBar.style.display = 'none';
    if (DOM.chatSendForm) DOM.chatSendForm.style.display = 'flex';
  }

  function handleIncoming(m, isImportantAlert) {
    var cid = m.conversationId || m.sender?.email || 'unknown';
    if (!conversations[cid]) {
      conversations[cid] = {
        id: cid,
        name: m.sender?.name || 'Visitor #' + cid.slice(-4),
        email: m.sender?.email || '',
        source: m.source || 'website',
        status: m.senderType === 'admin' ? 'human_active' : 'ai_active',
        workflowStatus: m.senderType === 'admin' ? 'waiting_visitor' : 'active',
        importantPriority: Boolean(isImportantAlert),
        resolved: false,
        shortRef: cid.slice(-5).toUpperCase(),
        messages: [],
        unread: 0,
        lastActivity: m.createdAt
      };
    }

    var c = conversations[cid];
    if (isImportantAlert) c.importantPriority = true;
    if (isPrivacyDeclinedConv(c) && (m.senderType === 'ai' || m.source === 'ai')) return;

    var idx = c.messages.findIndex(function (x) {
      return (x._id && m._id && x._id === m._id) || (x.clientMessageId && m.clientMessageId && x.clientMessageId === m.clientMessageId);
    });
    if (idx !== -1) {
      c.messages[idx] = Object.assign({}, c.messages[idx], m, { pending: false, failed: false });
      if (activeConversationId === cid) renderMessages(c);
      return;
    }

    c.messages.push(m);
    if (m.senderType === 'admin' && m.type === 'admin') {
      c.status = 'human_active';
      c.workflowStatus = 'waiting_visitor';
      c.resolved = false;
    }

    var isVisitorMsg = m.senderType === 'visitor' || (m.type !== 'admin' && m.senderType !== 'system' && m.senderType !== 'ai');
    if (isVisitorMsg && ['waiting', 'human_active', 'requested'].indexOf(c.status) !== -1) {
      c.workflowStatus = 'waiting_team';
    }

    if (activeConversationId === cid) {
      c.unread = 0;
      m.read = true;
    } else if (isVisitorMsg) {
      c.unread++;
    }

    c.lastActivity = m.createdAt;
    renderContactList();
    updateAllAreaBadges();
    updateConversationCount();

    if (activeConversationId === cid) {
      syncActiveHeader(c);
      renderMessages(c);
      var sock = getLiveSocket();
      if (sock && sock.connected && isVisitorMsg && currentUserRole !== 'viewer') {
        sock.emit('admin-mark-read', { conversationId: cid });
      }
    } else if (isVisitorMsg) {
      var senderLabel = m.sender?.name || c.name;
      if (isImportantAlert || isImportantConv(c)) {
        playImportantAlertSound();
        showImportantBanner(
          'IMPORTANT: Live message from ' + senderLabel,
          String(m.content || '').slice(0, 140),
          cid
        );
        triggerImportantDesktopAlert('IMPORTANT: ' + senderLabel, String(m.content || '').slice(0, 140), cid);
        Admin.showToast('🚨 [IMPORTANT] New message from ' + senderLabel, 'warning');
      } else {
        Admin.showToast('New visitor message from ' + senderLabel, 'info');
      }
    }
  }

  function updateOnlineCount() {
    var count = Math.max(1, Object.keys(onlineUsers).length + 1);
    if (DOM.onlineCountText) DOM.onlineCountText.textContent = count;
    if (DOM.onlineCountDeskText) DOM.onlineCountDeskText.textContent = count;
    if (DOM.onlineCount) DOM.onlineCount.style.display = 'inline-flex';
    if (DOM.onlineCountDesk) DOM.onlineCountDesk.style.display = 'inline-flex';
  }

  function updateConversationCount() {
    if (DOM.conversationCount) {
      DOM.conversationCount.textContent = Object.values(conversations).length + ' conversations';
    }
  }

  function formatTime(d) {
    if (!d) return '';
    return new Date(d).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  }

  // ==========================================================
  // AREA B: TEAM MESSAGES (PRIVATE DMs, GROUPS & OWNER-GATED SPACES)
  // ==========================================================
  async function loadTeamData() {
    try {
      var results = await Promise.all([
        window.api.getCommsConfig().catch(function () { return null; }),
        window.api.getCommsMembers().catch(function () { return null; }),
        window.api.getTeamConversations().catch(function () { return null; })
      ]);
      var cfgRes = results[0];
      var memRes = results[1];
      var convRes = results[2];

      if (cfgRes && cfgRes.success) {
        teamState.sharedEnabled = Boolean(cfgRes.sharedTeamCommunicationEnabled);
      }
      if (memRes && memRes.success && Array.isArray(memRes.members)) {
        teamState.members = memRes.members;
        populateVisitorAssignSelect();
      }
      if (convRes && convRes.success) {
        if (typeof convRes.sharedEnabled === 'boolean') teamState.sharedEnabled = convRes.sharedEnabled;
        teamState.conversations = Array.isArray(convRes.conversations) ? convRes.conversations : [];
        teamState.unreadTotal = Number(convRes.unreadTotal || 0);
      }
      syncTeamVisibilityUi();
      renderTeamConversationList();
      updateAllAreaBadges();

      var deepTid = new URLSearchParams(window.location.search).get('tid');
      if (deepTid && !teamState.activeId && teamState.conversations.some(function (c) { return c._id === deepTid; })) {
        openTeamConversation(deepTid);
      } else if (teamState.activeId) {
        var active = findTeamConv(teamState.activeId);
        if (active) {
          syncTeamActiveHeader(active);
          await loadTeamMessages(active._id, false);
        } else {
          teamState.activeId = null;
          if (DOM.teamActiveThread) DOM.teamActiveThread.style.display = 'none';
          if (DOM.teamEmptyState) DOM.teamEmptyState.style.display = 'flex';
        }
      }
    } catch (_) {}
  }

  function findTeamConv(id) {
    return teamState.conversations.find(function (c) { return c._id === id || c.conversationId === id; }) || null;
  }

  function syncTeamVisibilityUi() {
    if (DOM.teamVisibilityPill) {
      DOM.teamVisibilityPill.textContent = teamState.sharedEnabled
        ? 'Shared Spaces & Private Chats'
        : 'Private DMs & Groups Only';
      DOM.teamVisibilityPill.classList.toggle('is-shared', teamState.sharedEnabled);
    }
    if (DOM.teamNewChatType) {
      var canShared = Boolean(teamState.sharedEnabled);
      var opts =
        '<option value="direct">Private Direct Message (1-to-1)</option>' +
        '<option value="group">Private Group Chat</option>';
      if (canShared) {
        opts += '<option value="shared">Shared Team Space</option>';
        if (currentUserRole === 'admin' || currentUserRole === 'editor' || isOwnerUser) {
          opts += '<option value="announcement">Team Announcement Space</option>';
        }
      }
      var prev = DOM.teamNewChatType.value;
      DOM.teamNewChatType.innerHTML = opts;
      if (DOM.teamNewChatType.querySelector('option[value="' + prev + '"]')) {
        DOM.teamNewChatType.value = prev;
      }
    }
  }

  function renderTeamConversationList() {
    if (!DOM.teamConversationList) return;
    var q = (teamState.search || '').toLowerCase().trim();
    var filtered = teamState.conversations.filter(function (c) {
      if (!teamState.sharedEnabled && (c.type === 'shared' || c.type === 'announcement')) return false;
      if (!q) return true;
      var membersText = (c.participants || []).map(function (p) { return (p.name || '') + ' ' + (p.email || ''); }).join(' ').toLowerCase();
      return (c.name || '').toLowerCase().indexOf(q) !== -1 ||
        (c.lastMessageText || '').toLowerCase().indexOf(q) !== -1 ||
        membersText.indexOf(q) !== -1;
    });

    if (DOM.teamConversationCount) {
      DOM.teamConversationCount.textContent = filtered.length + ' team thread' + (filtered.length === 1 ? '' : 's');
    }

    if (!filtered.length) {
      DOM.teamConversationList.innerHTML = '<div class="activity-empty">No matching team threads. Click <strong>New Chat</strong> to message a teammate.</div>';
      return;
    }

    var dms = filtered.filter(function (c) { return c.type === 'direct'; });
    var groups = filtered.filter(function (c) { return c.type === 'group'; });
    var shared = teamState.sharedEnabled ? filtered.filter(function (c) { return c.type === 'shared' || c.type === 'announcement'; }) : [];

    function renderGroupSection(title, items) {
      if (!items.length) return '';
      return '<div class="team-group-heading">' + Admin.escapeHTML(title) + '</div>' +
        items.map(function (c) {
          var isActive = c._id === teamState.activeId;
          var initials = c.type === 'announcement' ? '📣' : c.type === 'shared' ? '#' : ((c.name || 'T')[0] || 'T').toUpperCase();
          var preview = c.lastMessageText
            ? ((c.lastMessageSenderName ? c.lastMessageSenderName.split(' ')[0] + ': ' : '') + c.lastMessageText)
            : 'No messages yet';
          var rolePill = c.type === 'direct' && c.peer
            ? '<span class="team-role-pill">' + Admin.escapeHTML(c.peer.isOwner ? 'Owner' : c.peer.role) + '</span>'
            : c.type === 'group'
              ? '<span class="team-role-pill">' + ((c.participants || []).length) + ' members</span>'
              : '<span class="team-role-pill">' + (c.type === 'announcement' ? 'Announcement' : 'Shared') + '</span>';

          return (
            '<div class="chat-contact team-thread-item' + (c.unreadCount > 0 ? ' unread' : '') + (isActive ? ' active' : '') + '" data-tid="' + Admin.escapeHTML(c._id) + '">' +
              '<div class="chat-contact-avatar team-avatar-' + Admin.escapeHTML(c.type) + '">' + Admin.escapeHTML(initials) + '</div>' +
              '<div class="chat-contact-info">' +
                '<div class="chat-contact-top-row">' +
                  '<span class="chat-contact-name">' + Admin.escapeHTML(c.name) + '</span>' +
                  rolePill +
                '</div>' +
                '<span class="chat-contact-preview">' + Admin.escapeHTML(preview) + '</span>' +
              '</div>' +
              '<div class="chat-contact-meta">' +
                '<span class="chat-contact-time">' + (c.lastMessageAt ? formatTime(c.lastMessageAt) : '') + '</span>' +
                (c.unreadCount > 0 ? '<span class="chat-contact-badge">' + c.unreadCount + '</span>' : '') +
              '</div>' +
            '</div>'
          );
        }).join('');
    }

    var html =
      renderGroupSection('Direct Messages', dms) +
      renderGroupSection('Private Groups', groups) +
      renderGroupSection('Shared Spaces & Announcements', shared);

    DOM.teamConversationList.innerHTML = html;
    DOM.teamConversationList.querySelectorAll('.team-thread-item').forEach(function (el) {
      el.addEventListener('click', function () {
        openTeamConversation(this.dataset.tid);
      });
    });
  }

  function syncTeamActiveHeader(c) {
    if (!c) return;
    if (DOM.teamThreadAvatar) {
      DOM.teamThreadAvatar.textContent = c.type === 'announcement' ? '📣' : c.type === 'shared' ? '#' : ((c.name || 'T')[0] || 'T').toUpperCase();
    }
    if (DOM.teamThreadName) DOM.teamThreadName.textContent = c.name || 'Team Thread';
    if (DOM.teamThreadBadge) {
      DOM.teamThreadBadge.textContent = c.type === 'direct' ? 'Direct Private' : c.type === 'group' ? 'Private Group' : c.type === 'announcement' ? 'Announcement' : 'Shared Space';
    }
    if (DOM.teamThreadMeta) {
      if (c.type === 'direct' && c.peer) {
        DOM.teamThreadMeta.textContent = (c.peer.email || '') + ' · ' + (c.peer.isOwner ? 'Owner' : (c.peer.role || 'member'));
      } else if (c.type === 'group') {
        DOM.teamThreadMeta.textContent = (c.participants || []).map(function (p) { return p.name || p.email; }).join(', ');
      } else {
        DOM.teamThreadMeta.textContent = c.description || 'Workspace shared channel';
      }
    }
    if (DOM.teamManageMembersBtn) {
      DOM.teamManageMembersBtn.classList.toggle('is-hidden', c.type !== 'group');
    }

    var isReadOnlyAnnouncement = c.type === 'announcement' && currentUserRole === 'viewer' && !isOwnerUser;
    if (DOM.teamReadOnlyBanner) DOM.teamReadOnlyBanner.classList.toggle('is-hidden', !isReadOnlyAnnouncement);
    if (DOM.teamInputBar) DOM.teamInputBar.classList.toggle('is-hidden', isReadOnlyAnnouncement);
  }

  async function openTeamConversation(tid) {
    teamState.activeId = tid;
    var c = findTeamConv(tid);
    if (!c) return;

    if (DOM.teamEmptyState) DOM.teamEmptyState.style.display = 'none';
    if (DOM.teamActiveThread) DOM.teamActiveThread.style.display = 'flex';
    syncTeamActiveHeader(c);

    var sock = getLiveSocket();
    if (sock && sock.connected) {
      sock.emit('comms:join-team', { conversationId: tid });
    }

    await loadTeamMessages(tid, true);
    renderTeamConversationList();
    updateAllAreaBadges();

    if (window.innerWidth <= 900) {
      if (DOM.teamSidebar) DOM.teamSidebar.classList.add('hidden');
      if (DOM.teamMain) DOM.teamMain.classList.add('active');
    }
    if (DOM.teamMessageInput && !(c.type === 'announcement' && currentUserRole === 'viewer')) {
      DOM.teamMessageInput.focus();
      autoResizeTextarea(DOM.teamMessageInput, 36, 120);
    }
  }

  async function loadTeamMessages(tid, markReadNow) {
    try {
      var res = await window.api.getTeamMessages(tid);
      if (res && res.success) {
        var msgs = Array.isArray(res.messages) ? res.messages.slice() : [];
        // Merge persisted outbox items for this team thread
        var outbox = loadOutbox(TEAM_OUTBOX_KEY).filter(function (x) { return x.conversationId === tid; });
        var remainingGlobal = loadOutbox(TEAM_OUTBOX_KEY).filter(function (item) {
          if (item.conversationId !== tid) return true;
          return !msgs.some(function (m) { return m.clientMessageId && m.clientMessageId === item.clientMessageId; });
        });
        saveOutbox(TEAM_OUTBOX_KEY, remainingGlobal);

        outbox.forEach(function (item) {
          if (!msgs.some(function (m) { return m.clientMessageId === item.clientMessageId; })) {
            msgs.push(Object.assign({}, item, { failed: true, pending: false }));
          }
        });

        msgs.sort(function (a, b) { return new Date(a.createdAt || 0) - new Date(b.createdAt || 0); });
        teamState.messagesById[tid] = msgs;

        var c = findTeamConv(tid);
        if (c && res.conversation) {
          Object.assign(c, res.conversation);
        }
        renderTeamMessages(tid);

        if (markReadNow) {
          await markTeamThreadRead(tid);
        }
      }
    } catch (err) {
      Admin.showToast((err && err.message) || 'Could not load team thread.', 'error');
    }
  }

  async function markTeamThreadRead(tid) {
    var c = findTeamConv(tid);
    var msgs = teamState.messagesById[tid] || [];
    var hasUnread = (c && c.unreadCount > 0) || msgs.some(function (m) {
      return String(m.sender?.email || '').toLowerCase() !== currentUserEmail &&
        !(m.readBy || []).some(function (r) { return String(r.email || '').toLowerCase() === currentUserEmail; });
    });
    if (!hasUnread) return;
    if (c) {
      teamState.unreadTotal = Math.max(0, Number(teamState.unreadTotal || 0) - Number(c.unreadCount || 0));
      c.unreadCount = 0;
    }
    try {
      await window.api.markTeamReceipt(tid, { mode: 'read' });
    } catch (_) {}
    renderTeamConversationList();
    updateAllAreaBadges();
  }

  function renderTeamMessages(tid) {
    if (!DOM.teamMessagesList || teamState.activeId !== tid) return;
    var msgs = teamState.messagesById[tid] || [];
    if (!msgs.length) {
      DOM.teamMessagesList.innerHTML = '<div class="activity-empty">No messages in this thread yet. Say hello to your team!</div>';
      return;
    }

    var html = '';
    var lastDate = '';
    msgs.forEach(function (m) {
      var senderEmail = String(m.sender?.email || '').toLowerCase();
      var isOwn = senderEmail === currentUserEmail;
      var d = new Date(m.createdAt || Date.now()).toDateString();
      var today = new Date().toDateString();
      var yesterday = new Date(Date.now() - 86400000).toDateString();
      if (d !== lastDate) {
        html +=
          '<div class="chat-date-divider"><span>' +
          (d === today ? 'Today' : d === yesterday ? 'Yesterday' : new Date(m.createdAt).toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric' })) +
          '</span></div>';
        lastDate = d;
      }

      var statusHtml = '';
      if (isOwn) {
        var st = m.deliveryStatus || 'sent';
        if (m.pending || st === 'sending') statusHtml = '<span class="msg-status pending">Sending…</span>';
        else if (m.failed || st === 'failed') {
          statusHtml =
            '<span class="msg-status failed">Failed</span>' +
            '<button type="button" class="msg-retry-btn" data-team-retry="' + Admin.escapeHTML(m.clientMessageId || m._id) + '">Retry</button>';
        } else if (st === 'read') statusHtml = '<span class="msg-status read">✓✓ Read</span>';
        else if (st === 'delivered') statusHtml = '<span class="msg-status delivered">✓✓ Delivered</span>';
        else statusHtml = '<span class="msg-status sent">✓ Sent</span>';
      }

      var attHtml = '';
      if (Array.isArray(m.attachments) && m.attachments.length) {
        attHtml = '<div class="team-msg-attachments">' + m.attachments.map(function (att) {
          var isImg = /^image\//i.test(att.mimeType || '') || /\.(png|jpe?g|gif|webp)$/i.test(att.name || att.url || '');
          if (isImg) {
            return '<a href="' + Admin.escapeHTML(att.url) + '" target="_blank" rel="noopener noreferrer" class="team-att-img-link"><img src="' + Admin.escapeHTML(att.url) + '" alt="' + Admin.escapeHTML(att.name || 'Attachment') + '" class="chat-bubble-image" loading="lazy" /></a>';
          }
          return '<a href="' + Admin.escapeHTML(att.url) + '" target="_blank" rel="noopener noreferrer" class="chat-bubble-file"><span class="material-symbols-outlined">attach_file</span>' + Admin.escapeHTML(att.name || 'Attachment') + '</a>';
        }).join('') + '</div>';
      }

      var senderLabel = Admin.escapeHTML((m.sender?.name || senderEmail) + (m.sender?.role ? ' · ' + m.sender.role : ''));
      html +=
        '<div class="chat-bubble ' + (isOwn ? 'admin' : 'visitor') + (m.failed ? ' is-failed' : '') + '" id="tmsg-' + Admin.escapeHTML(m._id) + '">' +
          '<div class="chat-bubble-avatar">' + Admin.escapeHTML(((m.sender?.name || '?')[0] || '?').toUpperCase()) + '</div>' +
          '<div class="chat-bubble-stack">' +
            '<div class="chat-sender-label">' + senderLabel + '</div>' +
            '<div class="message-bubble"><div class="message-content chat-bubble-content">' +
              (m.content ? formatRichText(m.content) : '') +
              attHtml +
            '</div></div>' +
            '<div class="message-time chat-bubble-time"><span>' + formatTime(m.createdAt) + '</span>' + statusHtml + '</div>' +
          '</div>' +
        '</div>';
    });

    DOM.teamMessagesList.innerHTML = html;
    DOM.teamMessagesList.querySelectorAll('[data-team-retry]').forEach(function (btn) {
      btn.addEventListener('click', function () {
        retryTeamOutbox(this.dataset.teamRetry);
      });
    });

    if (window.GeeoohMarkdown && typeof window.GeeoohMarkdown.wireInteractive === 'function') {
      window.GeeoohMarkdown.wireInteractive(DOM.teamMessagesList);
    }
    setTimeout(function () {
      if (DOM.teamMessagesList) DOM.teamMessagesList.scrollTop = DOM.teamMessagesList.scrollHeight;
    }, 40);
  }

  async function dispatchTeamMessage(msg) {
    var tid = msg.conversationId;
    var list = teamState.messagesById[tid] || [];
    try {
      var res = await window.api.sendTeamMessage(tid, {
        content: msg.content,
        attachments: msg.attachments || [],
        clientMessageId: msg.clientMessageId
      });
      if (res && res.success && res.message) {
        removeOutboxItem(TEAM_OUTBOX_KEY, msg.clientMessageId);
        var idx = list.findIndex(function (x) { return x.clientMessageId === msg.clientMessageId || x._id === msg._id; });
        if (idx !== -1) list[idx] = res.message;
        else list.push(res.message);
        if (res.conversation) {
          var existingConv = findTeamConv(tid);
          if (existingConv) Object.assign(existingConv, res.conversation);
        }
        return true;
      }
      throw new Error((res && res.message) || 'Team message failed to send');
    } catch (err) {
      var errMsg = (err && err.message) || 'Could not deliver team message';
      upsertOutboxItem(TEAM_OUTBOX_KEY, Object.assign({}, msg, { pending: false, failed: true, deliveryStatus: 'failed', errorReason: errMsg }));
      var target = list.find(function (x) { return x.clientMessageId === msg.clientMessageId; });
      if (target) {
        target.pending = false;
        target.failed = true;
        target.deliveryStatus = 'failed';
      }
      Admin.showToast(errMsg, 'error');
      return false;
    }
  }

  async function retryTeamOutbox(clientMessageId) {
    if (!teamState.activeId) return;
    var list = teamState.messagesById[teamState.activeId] || [];
    var target = list.find(function (x) { return x.clientMessageId === clientMessageId || x._id === clientMessageId; });
    if (!target) return;
    target.pending = true;
    target.failed = false;
    target.deliveryStatus = 'sending';
    upsertOutboxItem(TEAM_OUTBOX_KEY, target);
    renderTeamMessages(teamState.activeId);
    await dispatchTeamMessage(target);
    renderTeamMessages(teamState.activeId);
    renderTeamConversationList();
  }

  async function sendTeamMessageForm(e) {
    if (e && e.preventDefault) e.preventDefault();
    if (teamState.isSending || !teamState.activeId || !DOM.teamMessageInput) return;
    var text = DOM.teamMessageInput.value.trim();
    var atts = teamState.pendingFiles.slice();
    if (!text && !atts.length) return;

    teamState.isSending = true;
    if (DOM.teamSendBtn) DOM.teamSendBtn.disabled = true;

    var clientMessageId = 'team_' + Date.now() + '_' + Math.random().toString(36).slice(2, 7);
    var msg = {
      _id: clientMessageId,
      clientMessageId: clientMessageId,
      conversationId: teamState.activeId,
      sender: {
        id: currentUser?.uid || currentUserEmail,
        email: currentUserEmail,
        name: currentUser?.name || currentUserEmail,
        role: currentUserRole
      },
      content: text,
      attachments: atts,
      deliveryStatus: 'sending',
      pending: true,
      failed: false,
      createdAt: new Date().toISOString()
    };

    upsertOutboxItem(TEAM_OUTBOX_KEY, msg);
    if (!teamState.messagesById[teamState.activeId]) teamState.messagesById[teamState.activeId] = [];
    teamState.messagesById[teamState.activeId].push(msg);
    renderTeamMessages(teamState.activeId);

    DOM.teamMessageInput.value = '';
    DOM.teamMessageInput.style.height = '36px';
    teamState.pendingFiles = [];
    renderTeamPendingFiles();

    await dispatchTeamMessage(msg);
    renderTeamMessages(teamState.activeId);
    renderTeamConversationList();

    teamState.isSending = false;
    if (DOM.teamSendBtn) DOM.teamSendBtn.disabled = false;
  }

  function renderTeamPendingFiles() {
    if (!DOM.teamPendingFiles || !DOM.teamPendingFilesList) return;
    if (!teamState.pendingFiles.length) {
      DOM.teamPendingFiles.style.display = 'none';
      DOM.teamPendingFilesList.innerHTML = '';
      if (DOM.teamFileInput) DOM.teamFileInput.value = '';
      return;
    }
    DOM.teamPendingFiles.style.display = 'flex';
    DOM.teamPendingFilesList.innerHTML = teamState.pendingFiles.map(function (f, i) {
      return '<div class="upload-preview-item"><div style="font-size:11px;padding:3px 8px;">' + Admin.escapeHTML(f.name) + '</div><button type="button" class="upload-preview-remove" data-tfile-idx="' + i + '">×</button></div>';
    }).join('');
    DOM.teamPendingFilesList.querySelectorAll('[data-tfile-idx]').forEach(function (b) {
      b.addEventListener('click', function () {
        teamState.pendingFiles.splice(parseInt(this.dataset.tfileIdx, 10), 1);
        renderTeamPendingFiles();
      });
    });
  }

  function openNewTeamChatModal() {
    if (!DOM.teamNewChatModal) return;
    syncTeamVisibilityUi();
    if (DOM.teamNewChatName) DOM.teamNewChatName.value = '';
    if (DOM.teamMemberSearchInput) DOM.teamMemberSearchInput.value = '';
    if (DOM.teamNewChatError) {
      DOM.teamNewChatError.classList.add('is-hidden');
      DOM.teamNewChatError.textContent = '';
    }
    syncNewTeamChatTypeUi();
    renderNewTeamChatMembers();
    DOM.teamNewChatModal.classList.add('open');
  }

  function syncNewTeamChatTypeUi() {
    if (!DOM.teamNewChatType) return;
    var val = DOM.teamNewChatType.value;
    if (DOM.teamNewChatNameGroup) {
      DOM.teamNewChatNameGroup.classList.toggle('is-hidden', val === 'direct');
    }
    if (DOM.teamNewChatMembersGroup) {
      DOM.teamNewChatMembersGroup.classList.toggle('is-hidden', val === 'shared' || val === 'announcement');
    }
    renderNewTeamChatMembers();
  }

  function renderNewTeamChatMembers() {
    if (!DOM.teamNewChatMembers) return;
    var mode = DOM.teamNewChatType ? DOM.teamNewChatType.value : 'direct';
    var q = (DOM.teamMemberSearchInput ? DOM.teamMemberSearchInput.value : '').toLowerCase().trim();
    var others = teamState.members.filter(function (m) {
      if (String(m.email).toLowerCase() === currentUserEmail) return false;
      if (!q) return true;
      return (m.name || '').toLowerCase().indexOf(q) !== -1 ||
        (m.email || '').toLowerCase().indexOf(q) !== -1 ||
        (m.role || '').toLowerCase().indexOf(q) !== -1;
    });

    if (!others.length) {
      DOM.teamNewChatMembers.innerHTML = '<div class="activity-empty" style="padding:14px;">No active teammates match your search. Invite teammates under Users &amp; RBAC.</div>';
      return;
    }

    var inputType = mode === 'direct' ? 'radio' : 'checkbox';
    DOM.teamNewChatMembers.innerHTML = others.map(function (m) {
      return (
        '<label class="team-member-row">' +
          '<input type="' + inputType + '" name="teamMemberPick" value="' + Admin.escapeHTML(m.email) + '" />' +
          '<div class="team-member-row-info">' +
            '<strong>' + Admin.escapeHTML(m.name || m.email) + '</strong>' +
            '<span>' + Admin.escapeHTML(m.email) + ' · ' + Admin.escapeHTML(m.isOwner ? 'Owner' : m.role) + '</span>' +
          '</div>' +
        '</label>'
      );
    }).join('');
  }

  async function openManageMembersModal() {
    var c = findTeamConv(teamState.activeId);
    if (!c || c.type !== 'group' || !DOM.teamMembersModal) return;
    if (DOM.teamGroupRenameInput) DOM.teamGroupRenameInput.value = c.name || '';
    renderGroupModalMembers(c);
    DOM.teamMembersModal.classList.add('open');
  }

  function renderGroupModalMembers(c) {
    if (!DOM.teamCurrentMembersList || !DOM.teamAddMemberSelect) return;
    var participantEmails = (c.participantEmails || []).map(function (e) { return String(e).toLowerCase(); });
    var isCreatorOrAdmin = String(c.createdByEmail || '').toLowerCase() === currentUserEmail || currentUserRole === 'admin' || isOwnerUser;

    DOM.teamCurrentMembersList.innerHTML = (c.participants || []).map(function (p) {
      var pEmail = String(p.email).toLowerCase();
      var canRemove = isCreatorOrAdmin || pEmail === currentUserEmail;
      return (
        '<div class="team-current-member-item">' +
          '<div><strong>' + Admin.escapeHTML(p.name || p.email) + '</strong> <small>(' + Admin.escapeHTML(p.isOwner ? 'Owner' : p.role) + ')</small></div>' +
          (canRemove ? '<button type="button" class="filter-tab" data-remove-member="' + Admin.escapeHTML(pEmail) + '">' + (pEmail === currentUserEmail ? 'Leave' : 'Remove') + '</button>' : '') +
        '</div>'
      );
    }).join('');

    DOM.teamCurrentMembersList.querySelectorAll('[data-remove-member]').forEach(function (btn) {
      btn.addEventListener('click', async function () {
        var targetEmail = this.dataset.removeMember;
        try {
          var res = await window.api.updateTeamConversation(c._id, { removeEmail: targetEmail });
          if (res && res.success && res.conversation) {
            if (targetEmail === currentUserEmail) {
              teamState.conversations = teamState.conversations.filter(function (x) { return x._id !== c._id; });
              teamState.activeId = null;
              DOM.teamMembersModal.classList.remove('open');
              DOM.teamActiveThread.style.display = 'none';
              DOM.teamEmptyState.style.display = 'flex';
              renderTeamConversationList();
              return;
            }
            Object.assign(c, res.conversation);
            syncTeamActiveHeader(c);
            renderGroupModalMembers(c);
            renderTeamConversationList();
          }
        } catch (err) {
          Admin.showToast((err && err.message) || 'Could not remove participant', 'error');
        }
      });
    });

    var available = teamState.members.filter(function (m) {
      return participantEmails.indexOf(String(m.email).toLowerCase()) === -1;
    });
    DOM.teamAddMemberSelect.innerHTML = available.length
      ? available.map(function (m) {
          return '<option value="' + Admin.escapeHTML(m.email) + '">' + Admin.escapeHTML((m.name || m.email) + ' (' + m.role + ')') + '</option>';
        }).join('')
      : '<option value="">All active members included</option>';
    if (DOM.teamAddMemberBtn) DOM.teamAddMemberBtn.disabled = !available.length;
  }

  // ==========================================================
  // AREA C: AI & SYSTEM NOTIFICATIONS
  // ==========================================================
  async function loadNotifications() {
    try {
      var res = await window.api.getCommsNotifications({
        category: notifState.category,
        status: notifState.status,
        search: notifState.search,
        limit: 150
      });
      if (res && res.success) {
        notifState.items = Array.isArray(res.notifications) ? res.notifications : [];
        notifState.counts = res.counts || notifState.counts;
        renderNotifications();
        updateAllAreaBadges();
      }
    } catch (_) {
      if (DOM.notifFeedList) DOM.notifFeedList.innerHTML = '<div class="activity-empty">Failed to load notifications.</div>';
    }
  }

  function formatNotifCategory(cat) {
    switch (cat) {
      case 'ai_handover': return 'AI Handover';
      case 'security': return 'Security';
      case 'system_error': return 'System Error';
      case 'delivery_failure': return 'Delivery Failure';
      default: return 'Admin Event';
    }
  }

  function renderNotifications() {
    if (!DOM.notifFeedList) return;
    if (!notifState.items.length) {
      DOM.notifFeedList.innerHTML = '<div class="activity-empty">No notifications match the current filters.</div>';
      return;
    }

    DOM.notifFeedList.innerHTML = notifState.items.map(function (n) {
      var sevClass = 'sev-' + (n.severity || 'info');
      var statusClass = 'status-' + (n.status || 'new');
      var deepLinkBtn = n.conversationId
        ? '<button type="button" class="admin-action-chip" data-notif-open-cid="' + Admin.escapeHTML(n.conversationId) + '">Open Thread</button>'
        : '';
      var ackBtn = n.status === 'new'
        ? '<button type="button" class="filter-tab" data-requires-role="editor" data-notif-action="acknowledged" data-notif-id="' + Admin.escapeHTML(n._id) + '">Acknowledge</button>'
        : '';
      var dismissBtn = n.status !== 'dismissed'
        ? '<button type="button" class="filter-tab" data-requires-role="editor" data-notif-action="dismissed" data-notif-id="' + Admin.escapeHTML(n._id) + '">Dismiss</button>'
        : '';

      return (
        '<article class="notif-card ' + sevClass + ' ' + statusClass + '" data-notif-card="' + Admin.escapeHTML(n._id) + '">' +
          '<div class="notif-card-head">' +
            '<div class="notif-card-badges">' +
              '<span class="notif-cat-pill">' + Admin.escapeHTML(formatNotifCategory(n.category)) + '</span>' +
              '<span class="notif-sev-pill ' + sevClass + '">' + Admin.escapeHTML(String(n.severity || 'info').toUpperCase()) + '</span>' +
              '<span class="notif-status-pill ' + statusClass + '">' + Admin.escapeHTML(n.status || 'new') + '</span>' +
              (n.shortRef ? '<span class="notif-ref-pill">#' + Admin.escapeHTML(n.shortRef) + '</span>' : '') +
            '</div>' +
            '<span class="notif-card-time">' + Admin.escapeHTML(new Date(n.createdAt).toLocaleString()) + '</span>' +
          '</div>' +
          '<h3 class="notif-card-title">' + Admin.escapeHTML(n.title || 'Workspace Notification') + '</h3>' +
          (n.message ? '<p class="notif-card-body">' + Admin.escapeHTML(n.message) + '</p>' : '') +
          '<div class="notif-card-foot">' +
            '<span class="notif-card-meta">' + Admin.escapeHTML([n.sourceModule, n.actorEmail].filter(Boolean).join(' · ')) + '</span>' +
            '<div class="notif-card-actions">' + deepLinkBtn + ackBtn + dismissBtn + '</div>' +
          '</div>' +
        '</article>'
      );
    }).join('');

    if (window.AdminShell && typeof window.AdminShell.applyRbacHints === 'function') {
      window.AdminShell.applyRbacHints(currentUserMe());
    }

    DOM.notifFeedList.querySelectorAll('[data-notif-action]').forEach(function (btn) {
      btn.addEventListener('click', async function () {
        var id = this.dataset.notifId;
        var st = this.dataset.notifAction;
        try {
          var res = await window.api.updateCommsNotificationStatus(id, st);
          if (res && res.success) {
            if (res.counts) notifState.counts = res.counts;
            await loadNotifications();
          }
        } catch (err) {
          Admin.showToast((err && err.message) || 'Could not update notification', 'error');
        }
      });
    });

    DOM.notifFeedList.querySelectorAll('[data-notif-open-cid]').forEach(function (btn) {
      btn.addEventListener('click', function () {
        var cid = this.dataset.notifOpenCid;
        if (String(cid).startsWith('team_')) {
          switchArea('team');
          if (findTeamConv(cid)) openTeamConversation(cid);
          else loadTeamData().then(function () { if (findTeamConv(cid)) openTeamConversation(cid); });
        } else {
          switchArea('visitor');
          if (conversations[cid]) openConversation(cid);
          else loadConversations().then(function () { if (conversations[cid]) openConversation(cid); });
        }
      });
    });
  }

  // ==========================================================
  // REAL-TIME WIRING (Singleton AdminShell Socket)
  // ==========================================================
  function bindRealtimeSubscription() {
    if (!window.AdminShell || typeof window.AdminShell.subscribeRealtime !== 'function') {
      setSocketStatusBadge('HTTP Mode', 'warn');
      return;
    }
    var sock = getLiveSocket();
    if (sock && sock.connected) setSocketStatusBadge('Live', 'ok');
    else setSocketStatusBadge('Connecting…', 'warn');

    window.AdminShell.subscribeRealtime(function (evName, payload) {
      if (evName === 'socket:connect') {
        setSocketStatusBadge('Live', 'ok');
        var liveSock = getLiveSocket();
        if (liveSock && teamState.activeId) {
          liveSock.emit('comms:join-team', { conversationId: teamState.activeId });
        }
        loadConversations().catch(function () {});
        loadTeamData().catch(function () {});
        loadNotifications().catch(function () {});
        return;
      }
      if (evName === 'socket:disconnect') {
        setSocketStatusBadge(navigator.onLine ? 'Reconnecting…' : 'Offline', 'err');
        return;
      }
      if (evName === 'socket:error') {
        setSocketStatusBadge('Reconnecting…', 'warn');
        return;
      }

      // Visitor real-time events
      if (evName === 'admin-notification' && payload) {
        var isImp = payload.importance === 'high' || payload.priority === 'important' || payload.type === 'handover-requested';
        if (payload.type === 'new-message' && payload.message) {
          handleIncoming(payload.message, isImp);
        } else if (payload.type === 'handover-requested' && payload.conversationId) {
          if (conversations[payload.conversationId]) {
            conversations[payload.conversationId].status = 'waiting';
            conversations[payload.conversationId].workflowStatus = 'waiting_team';
            conversations[payload.conversationId].handoverState = 'waiting';
            conversations[payload.conversationId].importantPriority = true;
            conversations[payload.conversationId].consentMode = payload.consentMode;
            conversations[payload.conversationId].isPrivacyDeclined = payload.consentMode === 'declined';
            conversations[payload.conversationId].handoverSummary = payload.consentMode === 'declined' ? '' : (payload.summary || '');
            conversations[payload.conversationId].ownerChannelStatus = payload.channels || conversations[payload.conversationId].ownerChannelStatus;
            conversations[payload.conversationId].shortRef = payload.shortRef || conversations[payload.conversationId].shortRef;
            if (payload.visitorName) conversations[payload.conversationId].name = payload.visitorName;
            if (activeConversationId === payload.conversationId) syncActiveHeader(conversations[payload.conversationId]);
            renderContactList();
            updateAllAreaBadges();
          } else {
            loadConversations();
          }
          var hoTitle = 'IMPORTANT: ' + (payload.visitorName || 'Website Visitor') + ' wants to connect live (#' + (payload.shortRef || '') + ')';
          var hoDetail = payload.consentMode === 'declined'
            ? 'Visitor requested assistance. Conversation history was not shared.'
            : (payload.summary || 'Direct live chat handover requested.');
          playImportantAlertSound();
          showImportantBanner(hoTitle, hoDetail, payload.conversationId);
          triggerImportantDesktopAlert(hoTitle, hoDetail, payload.conversationId);
          Admin.showToast('🚨 ' + hoTitle, 'warning');
        } else if (payload.type === 'handover-withdrawn' && payload.conversationId) {
          if (conversations[payload.conversationId]) {
            conversations[payload.conversationId].consentMode = 'declined';
            conversations[payload.conversationId].isPrivacyDeclined = true;
            conversations[payload.conversationId].consentRevokedAt = payload.timestamp || new Date().toISOString();
            conversations[payload.conversationId].handoverSummary = '';
          }
          loadConversations();
          Admin.showToast('Visitor withdrew shared AI context for #' + (payload.shortRef || ''), 'info');
        }
        return;
      }

      if (evName === 'conversation-updated' && payload && payload.conversationId) {
        var c = conversations[payload.conversationId];
        if (c) {
          c.status = payload.status;
          c.workflowStatus = payload.workflowStatus || deriveWorkflowStatus(payload);
          c.handoverState = payload.handoverState;
          if (payload.consentMode) {
            c.consentMode = payload.consentMode;
            c.isPrivacyDeclined = Boolean(payload.isPrivacyDeclined || payload.consentMode === 'declined' || payload.consentRevokedAt);
          }
          if (payload.assignedTo !== undefined) c.assignedTo = payload.assignedTo;
          if (payload.ownerChannelStatus) c.ownerChannelStatus = payload.ownerChannelStatus;
          if (payload.approvedSummary !== undefined) c.handoverSummary = payload.approvedSummary;
          c.resolved = payload.status === 'resolved' || payload.status === 'closed';
          if (payload.visitorName) c.name = payload.visitorName;
          if (activeConversationId === payload.conversationId) syncActiveHeader(c);
          renderContactList();
        } else {
          loadConversations();
        }
        return;
      }

      if (evName === 'conversation-deleted' && payload && payload.conversationId) {
        delete conversations[payload.conversationId];
        if (activeConversationId === payload.conversationId) {
          activeConversationId = null;
          if (DOM.chatActive) DOM.chatActive.style.display = 'none';
          if (DOM.chatEmpty) DOM.chatEmpty.style.display = 'flex';
        }
        renderContactList();
        updateAllAreaBadges();
        updateConversationCount();
        return;
      }

      if (evName === 'typing' && payload && payload.conversationId === activeConversationId && DOM.typingIndicator) {
        DOM.typingIndicator.style.display = 'flex';
        if (DOM.typingText) DOM.typingText.textContent = (payload.name || 'Visitor') + ' is typing...';
        clearTimeout(window._tt);
        window._tt = setTimeout(function () {
          if (DOM.typingIndicator) DOM.typingIndicator.style.display = 'none';
        }, 2200);
        return;
      }

      if (evName === 'messages-delivered' && payload) {
        var cDel = conversations[payload.conversationId];
        if (cDel) {
          cDel.messages.forEach(function (m) { if (m.type === 'admin' && !m.read) m.delivered = true; });
          if (activeConversationId === payload.conversationId) renderMessages(cDel);
        }
        return;
      }

      if (evName === 'messages-read' && payload) {
        var cRead = conversations[payload.conversationId];
        if (cRead) {
          cRead.messages.forEach(function (m) { if (m.type === 'admin') m.read = true; });
          if (activeConversationId === payload.conversationId) renderMessages(cRead);
        }
        return;
      }

      if (evName === 'user-online' && payload) {
        onlineUsers[payload.conversationId] = true;
        updateOnlineCount();
        renderContactList();
        if (activeConversationId === payload.conversationId && DOM.chatActiveStatus) DOM.chatActiveStatus.textContent = 'Online';
        return;
      }

      if (evName === 'user-offline' && payload) {
        delete onlineUsers[payload.conversationId];
        updateOnlineCount();
        renderContactList();
        if (activeConversationId === payload.conversationId && DOM.chatActiveStatus) DOM.chatActiveStatus.textContent = '';
        return;
      }

      // Team messaging events
      if (evName === 'comms:config-updated') {
        teamState.sharedEnabled = Boolean(payload?.sharedTeamCommunicationEnabled);
        syncTeamVisibilityUi();
        loadTeamData().catch(function () {});
        return;
      }

      if (evName === 'comms:team-conversation-updated' && payload && payload._id) {
        var idx = teamState.conversations.findIndex(function (x) { return x._id === payload._id; });
        if (idx !== -1) teamState.conversations[idx] = Object.assign({}, teamState.conversations[idx], payload);
        else teamState.conversations.unshift(payload);
        teamState.unreadTotal = teamState.conversations.reduce(function (s, c) { return s + Number(c.unreadCount || 0); }, 0);
        renderTeamConversationList();
        updateAllAreaBadges();
        if (teamState.activeId === payload._id) syncTeamActiveHeader(findTeamConv(payload._id));
        return;
      }

      if (evName === 'comms:team-message' && payload && payload.message) {
        var tid = payload.conversationId || payload.message.conversationId;
        var msg = payload.message;
        if (payload.conversation) {
          var tcIdx = teamState.conversations.findIndex(function (x) { return x._id === tid; });
          if (tcIdx !== -1) teamState.conversations[tcIdx] = Object.assign({}, teamState.conversations[tcIdx], payload.conversation);
          else teamState.conversations.unshift(payload.conversation);
        }
        var list = teamState.messagesById[tid] || (teamState.messagesById[tid] = []);
        var mIdx = list.findIndex(function (x) {
          return (x._id && msg._id && x._id === msg._id) || (x.clientMessageId && msg.clientMessageId && x.clientMessageId === msg.clientMessageId);
        });
        if (mIdx !== -1) list[mIdx] = Object.assign({}, list[mIdx], msg, { pending: false, failed: false });
        else list.push(msg);
        if (msg.clientMessageId) removeOutboxItem(TEAM_OUTBOX_KEY, msg.clientMessageId);

        var isOwn = String(msg.sender?.email || '').toLowerCase() === currentUserEmail;
        if (activeArea === 'team' && teamState.activeId === tid) {
          renderTeamMessages(tid);
          if (!isOwn) markTeamThreadRead(tid);
        } else if (!isOwn) {
          var tc = findTeamConv(tid);
          if (tc) {
            tc.unreadCount = Number(tc.unreadCount || 0) + 1;
            teamState.unreadTotal = teamState.conversations.reduce(function (s, c) { return s + Number(c.unreadCount || 0); }, 0);
          }
          window.api.markTeamReceipt(tid, { mode: 'delivered', messageIds: [msg._id] }).catch(function () {});
          Admin.showToast('Team message from ' + (msg.sender?.name || 'Teammate'), 'info');
        }
        renderTeamConversationList();
        updateAllAreaBadges();
        return;
      }

      if (evName === 'comms:team-receipt' && payload && payload.conversationId) {
        var rList = teamState.messagesById[payload.conversationId] || [];
        (payload.updatedMessages || []).forEach(function (upd) {
          var target = rList.find(function (m) { return m._id === upd._id; });
          if (target) {
            target.deliveryStatus = upd.deliveryStatus;
            target.deliveredTo = upd.deliveredTo;
            target.readBy = upd.readBy;
          }
        });
        if (activeArea === 'team' && teamState.activeId === payload.conversationId) {
          renderTeamMessages(payload.conversationId);
        }
        return;
      }

      if (evName === 'comms:team-typing' && payload && payload.conversationId === teamState.activeId && DOM.teamTypingIndicator) {
        if (payload.isTyping) {
          DOM.teamTypingIndicator.style.display = 'flex';
          if (DOM.teamTypingText) DOM.teamTypingText.textContent = (payload.actorName || 'Teammate') + ' is typing...';
          clearTimeout(teamState.typingTimer);
          teamState.typingTimer = setTimeout(function () {
            if (DOM.teamTypingIndicator) DOM.teamTypingIndicator.style.display = 'none';
          }, 2200);
        } else {
          DOM.teamTypingIndicator.style.display = 'none';
        }
        return;
      }

      // Notification real-time events
      if (evName === 'comms:notification' || evName === 'comms:notification-updated' || evName === 'comms:notifications-bulk-updated') {
        loadNotifications().catch(function () {});
        if (evName === 'comms:notification' && payload && payload.title) {
          var sev = payload.severity === 'critical' || payload.severity === 'security' || payload.severity === 'error' ? 'warning' : 'info';
          Admin.showToast(payload.title, sev);
        }
      }
    });
  }

  // ==========================================================
  // EVENT BINDINGS
  // ==========================================================
  function bindEvents() {
    document.addEventListener('click', requestDesktopNotificationOnGesture, { once: true });

    if (DOM.commsAreaTabs) {
      DOM.commsAreaTabs.addEventListener('click', function (e) {
        var tab = e.target.closest('.comms-area-tab');
        if (!tab) return;
        switchArea(tab.dataset.commsArea);
      });
    }

    // Area A Visitor events
    if (DOM.chatSearch) DOM.chatSearch.addEventListener('input', renderContactList);
    if (DOM.chatFilterBtn) {
      DOM.chatFilterBtn.addEventListener('click', function () {
        if (DOM.chatSearch) {
          DOM.chatSearch.value = '';
          DOM.chatSearch.focus();
        }
        renderContactList();
      });
    }
    if (DOM.chatFilterTabs) {
      DOM.chatFilterTabs.addEventListener('click', function (e) {
        var t = e.target.closest('.filter-tab');
        if (!t) return;
        DOM.chatFilterTabs.querySelectorAll('.filter-tab').forEach(function (x) { x.classList.remove('active'); });
        t.classList.add('active');
        currentFilter = t.dataset.filter;
        renderContactList();
      });
    }
    if (DOM.chatBackBtn) {
      DOM.chatBackBtn.addEventListener('click', function () {
        if (DOM.chatSidebar) DOM.chatSidebar.classList.remove('hidden');
        if (DOM.chatMain) DOM.chatMain.classList.remove('active');
        activeConversationId = null;
        if (DOM.chatEmpty) DOM.chatEmpty.style.display = 'flex';
        if (DOM.chatActive) DOM.chatActive.style.display = 'none';
      });
    }
    if (DOM.visitorAssignSelect) {
      DOM.visitorAssignSelect.addEventListener('change', function () {
        assignActiveConversation(this.value);
      });
    }
    if (DOM.visitorWorkflowSelect) {
      DOM.visitorWorkflowSelect.addEventListener('change', function () {
        var actionMap = {
          active: 'active',
          waiting_visitor: 'waiting_visitor',
          waiting_team: 'waiting_team',
          resolved: 'resolve'
        };
        var act = actionMap[this.value] || 'active';
        changeConversationStatus(act);
      });
    }
    if (DOM.chatSendForm) DOM.chatSendForm.addEventListener('submit', sendMessage);
    if (DOM.chatMessageInput) {
      DOM.chatMessageInput.addEventListener('input', function () { autoResizeTextarea(this, 36, 120); });
      DOM.chatMessageInput.addEventListener('keydown', function (e) {
        if (e.key === 'Enter' && !e.shiftKey) {
          e.preventDefault();
          sendMessage();
        }
      });
    }
    if (DOM.emojiBtn) DOM.emojiBtn.addEventListener('click', function (e) { e.stopPropagation(); showProperEmojiPicker(); });
    if (DOM.quickRepliesBar) {
      DOM.quickRepliesBar.addEventListener('click', function (e) {
        var btn = e.target.closest('.quick-reply-btn');
        if (btn && DOM.chatMessageInput) {
          DOM.chatMessageInput.value = btn.dataset.reply || btn.textContent;
          autoResizeTextarea(DOM.chatMessageInput, 36, 120);
          DOM.chatMessageInput.focus();
        }
      });
    }
    if (DOM.quickTakeoverBtn) DOM.quickTakeoverBtn.addEventListener('click', function () { changeConversationStatus('takeover'); });
    if (DOM.quickReturnAiBtn) DOM.quickReturnAiBtn.addEventListener('click', function () { changeConversationStatus('return_to_ai'); });
    if (DOM.returnToAiBtn) DOM.returnToAiBtn.addEventListener('click', function () { changeConversationStatus('return_to_ai'); });

    if (DOM.searchMessagesBtn && DOM.inThreadSearchBar) {
      DOM.searchMessagesBtn.addEventListener('click', function () {
        var isHidden = DOM.inThreadSearchBar.style.display === 'none';
        DOM.inThreadSearchBar.style.display = isHidden ? 'flex' : 'none';
        if (isHidden && DOM.inThreadSearchInput) DOM.inThreadSearchInput.focus();
      });
    }
    if (DOM.inThreadSearchInput) {
      DOM.inThreadSearchInput.addEventListener('input', function () {
        inThreadQuery = this.value;
        if (activeConversationId && conversations[activeConversationId]) renderMessages(conversations[activeConversationId]);
      });
    }
    if (DOM.inThreadSearchClose) {
      DOM.inThreadSearchClose.addEventListener('click', function () {
        inThreadQuery = '';
        if (DOM.inThreadSearchInput) DOM.inThreadSearchInput.value = '';
        if (DOM.inThreadSearchBar) DOM.inThreadSearchBar.style.display = 'none';
        if (activeConversationId && conversations[activeConversationId]) renderMessages(conversations[activeConversationId]);
      });
    }
    if (DOM.conversationMenuBtn) {
      DOM.conversationMenuBtn.addEventListener('click', function (e) {
        e.stopPropagation();
        if (DOM.conversationMenu) {
          DOM.conversationMenu.style.display = DOM.conversationMenu.style.display === 'none' ? 'block' : 'none';
        }
      });
    }
    if (DOM.markResolvedBtn) {
      DOM.markResolvedBtn.addEventListener('click', function () {
        if (!activeConversationId) return;
        var isRes = conversations[activeConversationId]?.resolved;
        changeConversationStatus(isRes ? 'reopen' : 'resolve');
      });
    }
    if (DOM.markUnreadBtn) {
      DOM.markUnreadBtn.addEventListener('click', async function () {
        if (!activeConversationId) return;
        var cid = activeConversationId;
        conversations[cid].unread = 1;
        renderContactList();
        updateAllAreaBadges();
        if (DOM.conversationMenu) DOM.conversationMenu.style.display = 'none';
        await apiMessagesRequest('/messages/conversation/' + encodeURIComponent(cid) + '/unread', { method: 'PUT' }).catch(function () {});
      });
    }
    if (DOM.deleteConversationBtn) {
      DOM.deleteConversationBtn.addEventListener('click', async function () {
        if (!activeConversationId) return;
        var ok = await Admin.confirm({
          title: 'Delete Conversation',
          message: 'Permanently delete this conversation and its messages?',
          confirmLabel: 'Delete Conversation',
          dangerous: true
        });
        if (!ok) return;
        var cid = activeConversationId;
        var res = await apiMessagesRequest('/messages/conversations/' + encodeURIComponent(cid), { method: 'DELETE' });
        if (!res || res.success === false) {
          Admin.showToast((res && res.message) || 'Failed to delete conversation', 'error');
          return;
        }
        delete conversations[cid];
        activeConversationId = null;
        if (DOM.chatActive) DOM.chatActive.style.display = 'none';
        if (DOM.chatEmpty) DOM.chatEmpty.style.display = 'flex';
        renderContactList();
        updateAllAreaBadges();
        updateConversationCount();
        if (DOM.conversationMenu) DOM.conversationMenu.style.display = 'none';
        Admin.showToast('Conversation deleted', 'success');
      });
    }
    document.addEventListener('click', function () {
      if (DOM.conversationMenu) DOM.conversationMenu.style.display = 'none';
    });

    if (DOM.attachBtn && DOM.fileInput) {
      DOM.attachBtn.addEventListener('click', function () { DOM.fileInput.click(); });
      DOM.fileInput.addEventListener('change', function () { handleFiles(this.files); });
    }
    if (DOM.clearUploads) DOM.clearUploads.addEventListener('click', clearUploads);
    if (DOM.voiceBtn) DOM.voiceBtn.addEventListener('click', startRecording);
    if (DOM.voiceSendBtn) DOM.voiceSendBtn.addEventListener('click', stopRecording);
    if (DOM.voiceCancelBtn) DOM.voiceCancelBtn.addEventListener('click', cancelRecording);
    if (DOM.voicePreviewPlayBtn) {
      DOM.voicePreviewPlayBtn.addEventListener('click', function () {
        if (!voicePreviewState.audio) return;
        if (voicePreviewState.audio.paused) voicePreviewState.audio.play().catch(function () {});
        else voicePreviewState.audio.pause();
      });
    }
    if (DOM.voicePreviewRange) {
      DOM.voicePreviewRange.addEventListener('input', function () {
        if (!voicePreviewState.audio) return;
        var dur = (isFinite(voicePreviewState.audio.duration) && voicePreviewState.audio.duration > 0)
          ? voicePreviewState.audio.duration
          : (voicePreviewState.durationSec || 1);
        voicePreviewState.audio.currentTime = (parseFloat(this.value) / 100) * dur;
      });
    }
    if (DOM.voicePreviewDeleteBtn) DOM.voicePreviewDeleteBtn.addEventListener('click', clearVoicePreview);
    if (DOM.voicePreviewRerecordBtn) DOM.voicePreviewRerecordBtn.addEventListener('click', function () {
      clearVoicePreview();
      startRecording();
    });
    if (DOM.voicePreviewSendBtn) DOM.voicePreviewSendBtn.addEventListener('click', sendVoicePreview);

    // Area B Team events
    if (DOM.teamSearchInput) {
      DOM.teamSearchInput.addEventListener('input', function () {
        teamState.search = this.value;
        renderTeamConversationList();
      });
    }
    if (DOM.teamBackBtn) {
      DOM.teamBackBtn.addEventListener('click', function () {
        if (DOM.teamSidebar) DOM.teamSidebar.classList.remove('hidden');
        if (DOM.teamMain) DOM.teamMain.classList.remove('active');
        teamState.activeId = null;
        if (DOM.teamActiveThread) DOM.teamActiveThread.style.display = 'none';
        if (DOM.teamEmptyState) DOM.teamEmptyState.style.display = 'flex';
      });
    }
    if (DOM.newTeamChatBtn) DOM.newTeamChatBtn.addEventListener('click', openNewTeamChatModal);
    if (DOM.teamEmptyNewBtn) DOM.teamEmptyNewBtn.addEventListener('click', openNewTeamChatModal);
    if (DOM.closeTeamNewChatModal) DOM.closeTeamNewChatModal.addEventListener('click', function () { DOM.teamNewChatModal.classList.remove('open'); });
    if (DOM.cancelTeamNewChatBtn) DOM.cancelTeamNewChatBtn.addEventListener('click', function () { DOM.teamNewChatModal.classList.remove('open'); });
    if (DOM.teamNewChatModal) {
      DOM.teamNewChatModal.addEventListener('click', function (e) {
        if (e.target === DOM.teamNewChatModal) DOM.teamNewChatModal.classList.remove('open');
      });
    }
    if (DOM.teamNewChatType) DOM.teamNewChatType.addEventListener('change', syncNewTeamChatTypeUi);
    if (DOM.teamMemberSearchInput) DOM.teamMemberSearchInput.addEventListener('input', renderNewTeamChatMembers);

    if (DOM.teamNewChatForm) {
      DOM.teamNewChatForm.addEventListener('submit', async function (e) {
        e.preventDefault();
        if (DOM.teamNewChatError) {
          DOM.teamNewChatError.classList.add('is-hidden');
          DOM.teamNewChatError.textContent = '';
        }
        var type = DOM.teamNewChatType ? DOM.teamNewChatType.value : 'direct';
        var name = DOM.teamNewChatName ? DOM.teamNewChatName.value.trim() : '';
        var selectedEmails = Array.from(DOM.teamNewChatMembers.querySelectorAll('input[name="teamMemberPick"]:checked')).map(function (cb) {
          return cb.value;
        });

        Admin.setButtonBusy(DOM.submitTeamNewChatBtn, true, 'Creating...');
        try {
          var payload = { type: type, name: name, participantEmails: selectedEmails, targetEmail: selectedEmails[0] || '' };
          var res = await window.api.createTeamConversation(payload);
          if (res && res.success && res.conversation) {
            DOM.teamNewChatModal.classList.remove('open');
            var exists = findTeamConv(res.conversation._id);
            if (!exists) teamState.conversations.unshift(res.conversation);
            renderTeamConversationList();
            await openTeamConversation(res.conversation._id);
          }
        } catch (err) {
          if (DOM.teamNewChatError) {
            DOM.teamNewChatError.textContent = (err && err.message) || 'Could not create conversation.';
            DOM.teamNewChatError.classList.remove('is-hidden');
          }
        } finally {
          Admin.setButtonBusy(DOM.submitTeamNewChatBtn, false);
        }
      });
    }

    if (DOM.teamManageMembersBtn) DOM.teamManageMembersBtn.addEventListener('click', openManageMembersModal);
    if (DOM.closeTeamMembersModal) DOM.closeTeamMembersModal.addEventListener('click', function () { DOM.teamMembersModal.classList.remove('open'); });
    if (DOM.doneTeamMembersBtn) DOM.doneTeamMembersBtn.addEventListener('click', function () { DOM.teamMembersModal.classList.remove('open'); });
    if (DOM.teamMembersModal) {
      DOM.teamMembersModal.addEventListener('click', function (e) {
        if (e.target === DOM.teamMembersModal) DOM.teamMembersModal.classList.remove('open');
      });
    }
    if (DOM.teamGroupRenameBtn) {
      DOM.teamGroupRenameBtn.addEventListener('click', async function () {
        var c = findTeamConv(teamState.activeId);
        var nextName = DOM.teamGroupRenameInput ? DOM.teamGroupRenameInput.value.trim() : '';
        if (!c || !nextName) return;
        try {
          var res = await window.api.updateTeamConversation(c._id, { name: nextName });
          if (res && res.success && res.conversation) {
            Object.assign(c, res.conversation);
            syncTeamActiveHeader(c);
            renderTeamConversationList();
            Admin.showToast('Group renamed', 'success');
          }
        } catch (err) {
          Admin.showToast((err && err.message) || 'Rename failed', 'error');
        }
      });
    }
    if (DOM.teamAddMemberBtn) {
      DOM.teamAddMemberBtn.addEventListener('click', async function () {
        var c = findTeamConv(teamState.activeId);
        var addEmail = DOM.teamAddMemberSelect ? DOM.teamAddMemberSelect.value : '';
        if (!c || !addEmail) return;
        try {
          var res = await window.api.updateTeamConversation(c._id, { addEmail: addEmail });
          if (res && res.success && res.conversation) {
            Object.assign(c, res.conversation);
            syncTeamActiveHeader(c);
            renderGroupModalMembers(c);
            renderTeamConversationList();
            Admin.showToast('Added member to group', 'success');
          }
        } catch (err) {
          Admin.showToast((err && err.message) || 'Could not add member', 'error');
        }
      });
    }

    if (DOM.teamMessageForm) DOM.teamMessageForm.addEventListener('submit', sendTeamMessageForm);
    if (DOM.teamMessageInput) {
      var _lastTeamTypingEmit = 0;
      DOM.teamMessageInput.addEventListener('input', function () {
        autoResizeTextarea(this, 36, 120);
        var sock = getLiveSocket();
        if (sock && sock.connected && teamState.activeId && Date.now() - _lastTeamTypingEmit > 1200) {
          _lastTeamTypingEmit = Date.now();
          sock.emit('comms:team-typing', { conversationId: teamState.activeId, isTyping: true });
        }
      });
      DOM.teamMessageInput.addEventListener('keydown', function (e) {
        if (e.key === 'Enter' && !e.shiftKey) {
          e.preventDefault();
          sendTeamMessageForm();
        }
      });
    }
    if (DOM.teamAttachBtn && DOM.teamFileInput) {
      DOM.teamAttachBtn.addEventListener('click', function () { DOM.teamFileInput.click(); });
      DOM.teamFileInput.addEventListener('change', async function () {
        var files = Array.from(this.files || []);
        for (var i = 0; i < files.length; i++) {
          try {
            var up = await window.api.uploadTeamAttachment(files[i]);
            if (up && up.success && up.url) {
              teamState.pendingFiles.push({
                url: up.url,
                name: up.filename || files[i].name,
                mimeType: up.mimeType || files[i].type,
                size: up.size || files[i].size
              });
            }
          } catch (err) {
            Admin.showToast((err && err.message) || ('Failed to upload ' + files[i].name), 'error');
          }
        }
        renderTeamPendingFiles();
      });
    }
    if (DOM.teamClearUploadsBtn) {
      DOM.teamClearUploadsBtn.addEventListener('click', function () {
        teamState.pendingFiles = [];
        renderTeamPendingFiles();
      });
    }

    // Area C Notifications events
    if (DOM.notifCategoryTabs) {
      DOM.notifCategoryTabs.addEventListener('click', function (e) {
        var btn = e.target.closest('.filter-tab');
        if (!btn) return;
        DOM.notifCategoryTabs.querySelectorAll('.filter-tab').forEach(function (x) { x.classList.remove('active'); });
        btn.classList.add('active');
        notifState.category = btn.dataset.notifCat || 'all';
        loadNotifications();
      });
    }
    if (DOM.notifStatusFilter) {
      DOM.notifStatusFilter.addEventListener('change', function () {
        notifState.status = this.value || 'all';
        loadNotifications();
      });
    }
    if (DOM.notifSearchInput) {
      var _notifSearchTimer = null;
      DOM.notifSearchInput.addEventListener('input', function () {
        notifState.search = this.value;
        clearTimeout(_notifSearchTimer);
        _notifSearchTimer = setTimeout(loadNotifications, 180);
      });
    }
    if (DOM.notifAckAllBtn) {
      DOM.notifAckAllBtn.addEventListener('click', async function () {
        try {
          var res = await window.api.bulkUpdateCommsNotifications({
            category: notifState.category,
            nextStatus: 'acknowledged'
          });
          if (res && res.success) {
            Admin.showToast('Acknowledged ' + (res.changed || 0) + ' notifications', 'success');
            await loadNotifications();
          }
        } catch (err) {
          Admin.showToast((err && err.message) || 'Bulk acknowledge failed', 'error');
        }
      });
    }

    // AI & Governance Console modal
    if (DOM.openAiConsoleBtn && DOM.aiConsoleModal) {
      DOM.openAiConsoleBtn.addEventListener('click', function () {
        DOM.aiConsoleModal.classList.add('open');
        loadConsoleTab(activeConsoleTab);
      });
    }
    if (DOM.closeAiConsoleBtn && DOM.aiConsoleModal) {
      DOM.closeAiConsoleBtn.addEventListener('click', function () {
        DOM.aiConsoleModal.classList.remove('open');
      });
    }
    if (DOM.aiConsoleModal) {
      DOM.aiConsoleModal.addEventListener('click', function (e) {
        if (e.target === DOM.aiConsoleModal) DOM.aiConsoleModal.classList.remove('open');
      });
      DOM.aiConsoleModal.querySelectorAll('.admin-console-tab').forEach(function (tabBtn) {
        tabBtn.addEventListener('click', function () {
          DOM.aiConsoleModal.querySelectorAll('.admin-console-tab').forEach(function (b) { b.classList.remove('active'); });
          tabBtn.classList.add('active');
          activeConsoleTab = tabBtn.dataset.consoleTab || 'knowledge';
          loadConsoleTab(activeConsoleTab);
        });
      });
    }
  }

  // ==========================================================
  // 5-TAB AI, GITHUB & GOVERNANCE CONSOLE
  // ==========================================================
  var STATUS_LABELS = [
    { val: 'shipped_live', label: 'Shipped & Live' },
    { val: 'actively_building', label: 'Actively Building' },
    { val: 'beta_experimental', label: 'Beta / Experimental' },
    { val: 'paused', label: 'Paused' },
    { val: 'private_nda', label: 'Private / NDA' },
    { val: 'learning_sandbox', label: 'Learning / Sandbox' },
    { val: 'archived', label: 'Archived' },
    { val: 'planned', label: 'Planned Idea' }
  ];

  async function loadConsoleTab(tab) {
    if (!DOM.aiConsoleBody) return;
    DOM.aiConsoleBody.innerHTML = '<div class="activity-empty">Loading ' + Admin.escapeHTML(tab) + '...</div>';
    if (tab === 'knowledge') await renderKnowledgeTab();
    else if (tab === 'github') await renderGitHubTab();
    else if (tab === 'features') await renderFeaturesTab();
    else if (tab === 'analytics') await renderAnalyticsTab();
    else if (tab === 'health') await renderHealthTab();
    else if (tab === 'usage') await renderUsageTab();
    if (window.AdminShell && typeof window.AdminShell.applyRbacHints === 'function') {
      window.AdminShell.applyRbacHints(currentUserMe());
    }
  }

  async function renderKnowledgeTab() {
    var d = await Admin.request('/admin/knowledge');
    if (!d || !d.success) {
      DOM.aiConsoleBody.innerHTML = '<div class="activity-empty">Could not load knowledge base.</div>';
      return;
    }
    var ak = d.adminKnowledge || {};
    var v = d.verified || {};
    var faqs = Array.isArray(ak.faqs) ? ak.faqs : [];
    var faqText = faqs.map(function (f) { return (f.question || '') + ' | ' + (f.answer || ''); }).join('\n');

    DOM.aiConsoleBody.innerHTML =
      '<div class="console-box">' +
        '<strong>Verified Owner Identity (Read-Only Core)</strong>' +
        '<p style="font-size:0.8rem;opacity:0.8;margin-top:6px;">' +
          Admin.escapeHTML(v.identity?.fullName || 'Ganiyu Usman Opeyemi') + ' · ' +
          Admin.escapeHTML(v.identity?.role || '') + ' · ' +
          Admin.escapeHTML(v.identity?.location || '') +
        '</p>' +
      '</div>' +
      '<div>' +
        '<label style="font-size:0.8rem;font-weight:600;display:block;margin-bottom:4px;">Custom FAQs (one per line: Question | Answer)</label>' +
        '<textarea class="console-textarea" id="cKbFaqs" rows="4" placeholder="What are your typical timelines? | Most MVP projects ship in 2-4 weeks...">' + Admin.escapeHTML(faqText) + '</textarea>' +
      '</div>' +
      '<div>' +
        '<label style="font-size:0.8rem;font-weight:600;display:block;margin-bottom:4px;">Custom Knowledge Notes</label>' +
        '<textarea class="console-textarea" id="cKbCustom" rows="3" placeholder="Add recent wins, speaking engagements, or specific stack notes...">' + Admin.escapeHTML(ak.customNotes || '') + '</textarea>' +
      '</div>' +
      '<div>' +
        '<label style="font-size:0.8rem;font-weight:600;display:block;margin-bottom:4px;">Availability &amp; Business Notes</label>' +
        '<textarea class="console-textarea" id="cKbBusiness" rows="2" placeholder="Open to full-stack freelance contracts and remote roles...">' + Admin.escapeHTML(ak.businessNotes || '') + '</textarea>' +
      '</div>' +
      '<div>' +
        '<label style="font-size:0.8rem;font-weight:600;display:block;margin-bottom:4px;">AI Communication Style Override</label>' +
        '<input type="text" class="console-input" id="cKbComm" value="' + Admin.escapeHTML(ak.communicationPreferences || '') + '" placeholder="e.g., Keep technical breakdowns practical and friendly." />' +
      '</div>' +
      '<div style="display:flex;justify-content:flex-end;">' +
        '<button type="button" class="admin-action-chip" id="saveKnowledgeBtn" data-requires-role="editor">Save Knowledge Base</button>' +
      '</div>';

    document.getElementById('saveKnowledgeBtn').addEventListener('click', async function () {
      var lines = document.getElementById('cKbFaqs').value.split('\n').map(function (l) { return l.trim(); }).filter(Boolean);
      var parsedFaqs = lines.map(function (l) {
        var idx = l.indexOf('|');
        if (idx === -1) return { question: l, answer: '' };
        return { question: l.slice(0, idx).trim(), answer: l.slice(idx + 1).trim() };
      }).filter(function (f) { return f.question && f.answer; });

      var res = await Admin.request('/admin/knowledge', {
        method: 'PUT',
        body: {
          faqs: parsedFaqs,
          customNotes: document.getElementById('cKbCustom').value,
          businessNotes: document.getElementById('cKbBusiness').value,
          communicationPreferences: document.getElementById('cKbComm').value
        }
      });
      if (res && res.success) Admin.showToast('Knowledge base updated', 'success');
      else Admin.showToast((res && res.message) || 'Failed to save knowledge base', 'error');
    });
  }

  function formatRepoLanguages(langs, primary) {
    if (Array.isArray(langs)) {
      var arrText = langs.filter(Boolean).slice(0, 5).join(', ');
      if (arrText) return arrText;
    } else if (langs && typeof langs === 'object') {
      var objText = Object.entries(langs)
        .sort(function (a, b) { return Number(b[1] || 0) - Number(a[1] || 0); })
        .map(function (pair) { return pair[0]; })
        .filter(Boolean)
        .slice(0, 5)
        .join(', ');
      if (objText) return objText;
    } else if (typeof langs === 'string' && langs.trim()) {
      return langs.trim();
    }
    return primary || 'Mixed';
  }

  async function renderGitHubTab() {
    var d = await Admin.request('/admin/github');
    if (!d || !d.success || !d.snapshot) {
      DOM.aiConsoleBody.innerHTML = '<div class="activity-empty">Could not load GitHub snapshot.</div>';
      return;
    }
    var snap = d.snapshot;
    var repos = snap.repos || [];
    var rows = repos.map(function (r) {
      var opts = STATUS_LABELS.map(function (s) {
        return '<option value="' + s.val + '"' + (r.status === s.val ? ' selected' : '') + '>' + s.label + '</option>';
      }).join('');
      return (
        '<div class="console-repo-row" data-repo="' + Admin.escapeHTML(r.name) + '">' +
          '<div style="display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap;">' +
            '<div>' +
              '<strong>' + Admin.escapeHTML(r.name) + '</strong>' +
              ' <span style="font-size:0.75rem;opacity:0.75;">★' + (r.stars || 0) + ' · ' + Admin.escapeHTML(formatRepoLanguages(r.languages, r.primaryLanguage)) + '</span>' +
            '</div>' +
            '<label style="font-size:0.76rem;display:inline-flex;align-items:center;gap:5px;cursor:pointer;">' +
              '<input type="checkbox" class="repo-include-cb"' + (r.includedInAI !== false ? ' checked' : '') + ' /> Include in AI' +
            '</label>' +
          '</div>' +
          '<div class="console-field-grid">' +
            '<select class="console-select repo-status-sel">' + opts + '</select>' +
            '<input type="text" class="console-input repo-desc-in" placeholder="Custom summary override..." value="' + Admin.escapeHTML(r.customDescription || r.description || '') + '" />' +
          '</div>' +
          '<div style="display:flex;gap:8px;align-items:center;">' +
            '<input type="text" class="console-input repo-notes-in" placeholder="Admin notes / caveats for AI..." value="' + Admin.escapeHTML(r.adminNotes || '') + '" />' +
            '<button type="button" class="filter-tab save-repo-btn" data-requires-role="editor">Save</button>' +
          '</div>' +
        '</div>'
      );
    }).join('') || '<div class="activity-empty">No repositories cached yet. Click Sync Now below.</div>';

    DOM.aiConsoleBody.innerHTML =
      '<div class="console-box" style="display:flex;justify-content:space-between;align-items:center;gap:10px;flex-wrap:wrap;">' +
        '<div>' +
          '<strong>GitHub: @' + Admin.escapeHTML(snap.username || 'Geeooh25') + '</strong>' +
          '<div style="font-size:0.76rem;opacity:0.78;">Status: ' + Admin.escapeHTML(snap.syncStatus || 'idle') +
          (snap.lastSyncAt ? ' · Last sync: ' + new Date(snap.lastSyncAt).toLocaleString() : '') +
          (snap.lastError ? ' · Warning: ' + Admin.escapeHTML(snap.lastError) : '') + '</div>' +
        '</div>' +
        '<button type="button" class="admin-action-chip" id="syncGithubNowBtn" data-requires-role="editor">Sync Now</button>' +
      '</div>' +
      rows;

    document.getElementById('syncGithubNowBtn').addEventListener('click', async function () {
      Admin.setButtonBusy(this, true, 'Syncing...');
      var res = await Admin.request('/admin/github/sync', { method: 'POST' });
      Admin.setButtonBusy(this, false);
      Admin.showToast(res && res.success ? 'GitHub synced (' + (res.snapshot?.repos?.length || 0) + ' repos)' : ((res && res.message) || 'GitHub sync failed — kept last good snapshot'), res && res.success ? 'success' : 'error');
      renderGitHubTab();
    });

    DOM.aiConsoleBody.querySelectorAll('.save-repo-btn').forEach(function (btn) {
      btn.addEventListener('click', async function () {
        var row = this.closest('.console-repo-row');
        var name = row.dataset.repo;
        var payload = {
          includedInAI: row.querySelector('.repo-include-cb').checked,
          status: row.querySelector('.repo-status-sel').value,
          customDescription: row.querySelector('.repo-desc-in').value,
          adminNotes: row.querySelector('.repo-notes-in').value
        };
        Admin.setButtonBusy(this, true, 'Saving...');
        var res = await Admin.request('/admin/github/repos/' + encodeURIComponent(name), { method: 'PATCH', body: payload });
        Admin.setButtonBusy(this, false);
        Admin.showToast(res && res.success ? 'Saved ' + name : ((res && res.message) || 'Failed to save repo override'), res && res.success ? 'success' : 'error');
      });
    });
  }

  async function renderFeaturesTab() {
    var d = await Admin.request('/admin/ai-config');
    if (!d || !d.success || !d.config) {
      DOM.aiConsoleBody.innerHTML = '<div class="activity-empty">Could not load AI config.</div>';
      return;
    }
    var c = d.config;
    var f = c.features || {};
    var l = c.limits || {};
    var textAiChecked = (f.textAi !== undefined ? f.textAi : f.textChat) !== false;
    var githubChecked = (f.githubIntel !== undefined ? f.githubIntel : f.githubIntelligence) !== false;

    var langs = [
      { code: 'auto', label: 'Auto-detect' },
      { code: 'en', label: 'English' },
      { code: 'pcm', label: 'Nigerian Pidgin' },
      { code: 'yo', label: 'Yoruba' },
      { code: 'ha', label: 'Hausa' },
      { code: 'ig', label: 'Igbo' },
      { code: 'fr', label: 'French' },
      { code: 'es', label: 'Spanish' }
    ];
    var enabledSet = Array.isArray(c.enabledLanguages) ? c.enabledLanguages : langs.map(function (x) { return x.code; });

    DOM.aiConsoleBody.innerHTML =
      '<div class="console-box console-field-grid">' +
        '<label><input type="checkbox" id="fTextChat"' + (textAiChecked ? ' checked' : '') + ' /> Text Chat AI</label>' +
        '<label><input type="checkbox" id="fVoiceStt"' + (f.voiceStt !== false ? ' checked' : '') + ' /> Voice Input (STT)</label>' +
        '<label><input type="checkbox" id="fVoiceTts"' + (f.voiceTts !== false ? ' checked' : '') + ' /> Voice Playback (TTS)</label>' +
        '<label><input type="checkbox" id="fAutoLang"' + (f.autoDetectLanguage !== false ? ' checked' : '') + ' /> Auto-Detect Language</label>' +
        '<label><input type="checkbox" id="fGhIntel"' + (githubChecked ? ' checked' : '') + ' /> GitHub Intelligence</label>' +
      '</div>' +
      '<div class="console-box">' +
        '<label style="font-size:0.8rem;font-weight:600;display:block;margin-bottom:6px;">Enabled Visitor Languages</label>' +
        '<div class="console-field-grid">' +
          langs.map(function (x) {
            return '<label><input type="checkbox" class="cfg-lang-cb" value="' + x.code + '"' + (enabledSet.indexOf(x.code) !== -1 ? ' checked' : '') + ' /> ' + x.label + '</label>';
          }).join('') +
        '</div>' +
      '</div>' +
      '<div class="console-box console-field-grid">' +
        '<div><label style="font-size:0.75rem;">Chat req/min limit</label><input type="number" class="console-input" id="lChatMin" value="' + (l.chatPerMinute || 25) + '" /></div>' +
        '<div><label style="font-size:0.75rem;">Voice req/min limit</label><input type="number" class="console-input" id="lVoiceMin" value="' + (l.voicePerMinute || 12) + '" /></div>' +
      '</div>' +
      '<div style="display:flex;justify-content:flex-end;">' +
        '<button type="button" class="admin-action-chip" id="saveAiConfigBtn" data-requires-role="admin">Save AI Settings</button>' +
      '</div>';

    document.getElementById('saveAiConfigBtn').addEventListener('click', async function () {
      var selectedLangs = Array.from(DOM.aiConsoleBody.querySelectorAll('.cfg-lang-cb:checked')).map(function (cb) { return cb.value; });
      if (!selectedLangs.length) selectedLangs = ['auto', 'en'];
      Admin.setButtonBusy(this, true, 'Saving...');
      var res = await Admin.request('/admin/ai-config', {
        method: 'PUT',
        body: {
          features: {
            textAi: document.getElementById('fTextChat').checked,
            voiceStt: document.getElementById('fVoiceStt').checked,
            voiceTts: document.getElementById('fVoiceTts').checked,
            autoDetectLanguage: document.getElementById('fAutoLang').checked,
            githubIntel: document.getElementById('fGhIntel').checked
          },
          enabledLanguages: selectedLangs,
          limits: {
            chatPerMinute: parseInt(document.getElementById('lChatMin').value, 10) || 25,
            voicePerMinute: parseInt(document.getElementById('lVoiceMin').value, 10) || 12
          }
        }
      });
      Admin.setButtonBusy(this, false);
      Admin.showToast(res && res.success ? 'AI settings saved' : ((res && res.message) || 'Failed to save AI settings'), res && res.success ? 'success' : 'error');
    });
  }

  async function renderAnalyticsTab() {
    var d = await Admin.request('/admin/analytics');
    if (!d || !d.success || !d.analytics) {
      DOM.aiConsoleBody.innerHTML = '<div class="activity-empty">Could not load visitor analytics.</div>';
      return;
    }
    var a = d.analytics;
    var st = a.statusCounts || {};
    var cm = a.consentCounts || {};
    var topicsHTML = (a.topics && a.topics.length)
      ? a.topics.map(function (t) {
          return '<div class="console-box" style="display:flex;justify-content:space-between;align-items:center;">' +
            '<strong>' + Admin.escapeHTML(t.label) + '</strong>' +
            '<span style="font-size:0.8rem;opacity:0.8;">' + t.distinctVisitors + ' visitors · ' + t.messageCount + ' msgs</span>' +
          '</div>';
        }).join('')
      : '<div style="font-size:0.8rem;opacity:0.75;padding:6px 0;">Not enough distinct visitors yet (requires at least ' + (a.kThreshold || 3) + ' unique visitors per topic to preserve privacy).</div>';

    DOM.aiConsoleBody.innerHTML =
      '<div class="console-box" style="border-color:var(--admin-accent-soft,rgba(255,107,0,0.3));">' +
        '<strong>Privacy Guarantee</strong>' +
        '<div style="font-size:0.78rem;opacity:0.82;margin-top:4px;">' + Admin.escapeHTML(d.privacyNote || 'Aggregate counts only. Private AI transcripts remain invisible.') + '</div>' +
      '</div>' +
      '<div class="console-field-grid">' +
        '<div class="console-box"><strong>Total Chat Sessions</strong><div style="font-size:1.3rem;font-weight:700;">' + (a.totalSessions || 0) + '</div></div>' +
        '<div class="console-box"><strong>Private AI Sessions</strong><div style="font-size:1.3rem;font-weight:700;">' + (a.privateAiSessions || 0) + '</div></div>' +
        '<div class="console-box"><strong>Human Handovers</strong><div style="font-size:1.3rem;font-weight:700;">' + (a.handoverTotal || 0) + '</div></div>' +
        '<div class="console-box"><strong>Contact Form Inquiries</strong><div style="font-size:1.3rem;font-weight:700;">' + (a.contactFormSubmissions || 0) + '</div></div>' +
      '</div>' +
      '<div class="console-box">' +
        '<strong>Handover Consent Choices</strong>' +
        '<div class="console-field-grid" style="margin-top:8px;">' +
          '<div>Full conversation: <strong>' + (cm.full_history || 0) + '</strong></div>' +
          '<div>Selected / summary: <strong>' + (cm.selected_or_summary || 0) + '</strong></div>' +
          '<div>No history shared: <strong>' + (cm.declined || 0) + '</strong></div>' +
        '</div>' +
      '</div>' +
      '<div class="console-box">' +
        '<strong>Conversation States</strong>' +
        '<div class="console-field-grid" style="margin-top:8px;">' +
          '<div>Waiting for team: <strong>' + (st.waiting || 0) + '</strong></div>' +
          '<div>Active: <strong>' + (st.human_active || 0) + '</strong></div>' +
          '<div>Resolved: <strong>' + (st.resolved || 0) + '</strong></div>' +
          '<div>AI Active / Resumed: <strong>' + ((st.ai_active || 0) + (st.returned_to_ai || 0)) + '</strong></div>' +
        '</div>' +
      '</div>' +
      '<div class="console-box"><strong>Anonymous Topic Trends (k ≥ ' + (a.kThreshold || 3) + ')</strong><div style="margin-top:8px;display:flex;flex-direction:column;gap:8px;">' + topicsHTML + '</div></div>';
  }

  async function renderHealthTab() {
    var d = await Admin.request('/admin/health');
    if (!d || !d.success || !d.integrations) {
      DOM.aiConsoleBody.innerHTML = '<div class="activity-empty">Could not load health status.</div>';
      return;
    }
    var i = d.integrations;
    function row(title, ok, detail) {
      return '<div class="console-box" style="display:flex;justify-content:space-between;align-items:center;">' +
        '<div><strong>' + Admin.escapeHTML(title) + '</strong><div style="font-size:0.75rem;opacity:0.75;">' + Admin.escapeHTML(detail) + '</div></div>' +
        '<span class="admin-state-pill ' + (ok ? 'is-ai_active' : 'is-paused') + '">' + (ok ? 'Ready' : 'Optional / Unconfigured') + '</span>' +
      '</div>';
    }
    DOM.aiConsoleBody.innerHTML =
      row('Gemini AI (Text + Voice)', !!i.gemini?.configured, i.gemini?.configured ? 'GEMINI_API_KEY configured on server' : 'Missing GEMINI_API_KEY') +
      row('Groq AI (Backup Text)', !!i.groq?.configured, i.groq?.configured ? 'GROQ_API_KEY configured on server' : 'Backup inactive (optional)') +
      row('GitHub Sync (@' + (i.github?.username || 'Geeooh25') + ')', i.github?.syncStatus === 'ok', 'Repos: ' + (i.github?.repoCount || 0) + (i.github?.tokenConfigured ? ' · Token configured' : ' · Public REST mode')) +
      row('Cloudinary Media CDN', !!i.cloudinary?.configured, i.cloudinary?.configured ? 'Signed server upload active' : 'Using confined local /uploads storage') +
      row('Telegram Alerts', !!i.telegram?.configured, i.telegram?.configured ? 'Bot + owner configured' : 'In-app inbox alerts active') +
      row('WhatsApp Cloud API', !!i.whatsapp?.configured, i.whatsapp?.configured ? 'Cloud webhook active' : 'Manual wa.me continuation available') +
      row('Email SMTP', !!i.emailSmtp?.configured, i.emailSmtp?.configured ? 'SMTP relay ready' : 'Email handover optional');
  }

  async function renderUsageTab() {
    var d = await Admin.request('/admin/usage');
    if (!d || !d.success || !d.usage) {
      DOM.aiConsoleBody.innerHTML = '<div class="activity-empty">Could not load usage metrics.</div>';
      return;
    }
    var u = d.usage;
    var totalText = u.totals?.textRequests ?? u.totals?.text ?? 0;
    var totalVoice = (u.totals?.sttRequests ?? u.totals?.stt ?? 0) + (u.totals?.ttsRequests ?? u.totals?.tts ?? 0);
    var totalHandovers = u.totals?.handoverCount ?? 0;
    var todayTotal = (u.daily?.textRequests ?? u.today?.text ?? 0) + (u.daily?.sttRequests ?? u.today?.stt ?? 0) + (u.daily?.ttsRequests ?? u.today?.tts ?? 0);
    var todayLabel = u.daily?.date || u.todayKey || '';
    var retDays = d.config?.retention?.retentionDays || d.config?.retentionDays || 90;

    var errs = (u.recentErrors || []).map(function (e) {
      return '<div style="font-size:0.76rem;padding:6px 0;border-bottom:1px solid var(--admin-border);">' +
        '<strong>[' + Admin.escapeHTML(e.category) + ']</strong> ' + Admin.escapeHTML(e.message) +
        ' <span style="opacity:0.6;">(' + new Date(e.at).toLocaleString() + ')</span></div>';
    }).join('') || '<div style="font-size:0.8rem;opacity:0.7;">No recent errors recorded.</div>';

    DOM.aiConsoleBody.innerHTML =
      '<div class="console-field-grid">' +
        '<div class="console-box"><strong>Total Text AI</strong><div style="font-size:1.3rem;font-weight:700;">' + totalText + '</div></div>' +
        '<div class="console-box"><strong>Total Voice (STT / TTS)</strong><div style="font-size:1.3rem;font-weight:700;">' + totalVoice + '</div></div>' +
        '<div class="console-box"><strong>Total Handovers</strong><div style="font-size:1.3rem;font-weight:700;">' + totalHandovers + '</div></div>' +
        '<div class="console-box"><strong>Today (' + Admin.escapeHTML(todayLabel) + ')</strong><div style="font-size:1.3rem;font-weight:700;">' + todayTotal + ' reqs</div></div>' +
      '</div>' +
      '<div class="console-box" style="display:flex;align-items:center;justify-content:space-between;gap:10px;flex-wrap:wrap;">' +
        '<div><strong>Message Retention (Days)</strong><div style="font-size:0.75rem;opacity:0.75;">Remove visitor messages older than N days</div></div>' +
        '<div style="display:flex;gap:8px;align-items:center;">' +
          '<input type="number" class="console-input" id="retentionDaysIn" style="width:90px;" min="7" max="365" value="' + retDays + '" />' +
          '<button type="button" class="admin-action-chip" id="pruneRetentionBtn" data-requires-role="admin">Save &amp; Prune</button>' +
        '</div>' +
      '</div>' +
      '<div class="console-box"><strong>Recent Sanitized Diagnostics</strong>' + errs + '</div>';

    document.getElementById('pruneRetentionBtn').addEventListener('click', async function () {
      var days = parseInt(document.getElementById('retentionDaysIn').value, 10) || 90;
      Admin.setButtonBusy(this, true, 'Pruning...');
      var res = await Admin.request('/admin/maintenance/prune', { method: 'POST', body: { retentionDays: days } });
      Admin.setButtonBusy(this, false);
      Admin.showToast(res && res.success ? 'Retention updated (' + (res.deletedMessages || 0) + ' archived removed)' : ((res && res.message) || 'Prune failed'), res && res.success ? 'success' : 'error');
    });
  }

  document.addEventListener('DOMContentLoaded', async function () {
    var user = null;
    if (window.AdminShell && typeof window.AdminShell.ready === 'function') {
      user = await window.AdminShell.ready();
    } else {
      var auth = await Admin.verifyAuth();
      if (!auth || !auth.authenticated) {
        window.location.replace('/pages/admin/login?returnTo=' + encodeURIComponent(window.location.pathname + window.location.search));
        return;
      }
      user = auth.user;
    }
    if (!user) return;

    currentUser = user;
    currentUserRole = String(user.role || 'admin').toLowerCase();
    currentUserEmail = String(user.email || '').trim().toLowerCase();
    isOwnerUser = Boolean(user.isOwner);

    bindEvents();
    bindRealtimeSubscription();

    var urlArea = new URLSearchParams(window.location.search).get('area');
    if (urlArea && ['visitor', 'team', 'notifications'].indexOf(urlArea) !== -1) {
      switchArea(urlArea);
    }

    await Promise.all([
      loadTeamData(),
      loadConversations(),
      loadNotifications()
    ]);

    updateAllAreaBadges();
  });
})();
