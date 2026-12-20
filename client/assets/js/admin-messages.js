/**
 * admin-messages.js - GEEOOH Admin Messaging Controller (Phase 5)
 * - Persistent conversation state (ai_active, requested, waiting, human_active, resolved, returned_to_ai)
 * - Persisted Mark Read / Mark Unread / Resolve / Return to AI / Take Over / Delete Conversation
 * - Distinct Visitor, GEEOOH Assistant (AI), Ganiyu (Human / Telegram / WhatsApp), and System rendering
 * - Deep-link support (?cid=...) + Search in thread + Categorized Emoji Picker + Voice Notes + Quick Peek
 */
(function () {
  'use strict';
  if (window.__adminMessagesLoaded) return;
  window.__adminMessagesLoaded = true;
  if (!window.Admin || !Admin.checkAuth()) return;

  function autoResizeTextarea(el, minHeight, maxHeight) {
    if (!el) return;
    minHeight = minHeight || 32;
    maxHeight = maxHeight || 120;
    el.style.height = 'auto';
    var newHeight = Math.min(Math.max(el.scrollHeight, minHeight), maxHeight);
    el.style.height = newHeight + 'px';
    el.style.overflowY = el.scrollHeight > maxHeight ? 'auto' : 'hidden';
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

  function formatStatusLabel(status, conv) {
    switch (status) {
      case 'waiting': return 'Waiting for you';
      case 'requested': return 'New request';
      case 'human_active':
        return (conv && conv.lastMessageSender === 'admin') ? 'Waiting for visitor' : "You're replying";
      case 'resolved':
      case 'closed': return 'Resolved';
      case 'returned_to_ai': return 'AI Resumed';
      default: return 'AI Active';
    }
  }

  var conversations = {};
  var activeConversationId = null;
  var socket = null;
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
  var currentUserRole = 'admin';
  var baseDocTitle = document.title || 'Messages · GEEOOH Admin';

  function isImportantConv(c) {
    return Boolean(c && !c.resolved && (c.status === 'waiting' || c.status === 'requested' || c.importantPriority));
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

  function currentUserMe() {
    return { role: currentUserRole };
  }

  var DOM = {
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
    messageBadge: document.getElementById('messageBadge'),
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
    openAiConsoleBtn: document.getElementById('openAiConsoleBtn'),
    aiConsoleModal: document.getElementById('aiConsoleModal'),
    closeAiConsoleBtn: document.getElementById('closeAiConsoleBtn'),
    aiConsoleBody: document.getElementById('aiConsoleBody'),
    quickRepliesBar: document.getElementById('quickRepliesBar'),
    emojiBtn: document.getElementById('emojiBtn'),
    chatSendBtn: document.getElementById('chatSendBtn'),
    chatFilterBtn: document.getElementById('chatFilterBtn'),
    onlineCountText: document.getElementById('onlineCountText'),
    onlineCountDeskText: document.getElementById('onlineCountDeskText'),
    onlineCount: document.getElementById('onlineCount'),
    onlineCountDesk: document.getElementById('onlineCountDesk'),
    socketStatusBadge: document.getElementById('socketStatusBadge'),
    socketStatusDot: document.getElementById('socketStatusDot'),
    socketStatusText: document.getElementById('socketStatusText')
  };

  if (DOM.chatMessageInput && DOM.chatMessageInput.tagName === 'INPUT') {
    var ta = document.createElement('textarea');
    ta.id = 'chatMessageInput';
    ta.rows = 1;
    ta.placeholder = DOM.chatMessageInput.placeholder || 'Type your reply...';
    ta.autocomplete = 'off';
    DOM.chatMessageInput.parentNode.replaceChild(ta, DOM.chatMessageInput);
    DOM.chatMessageInput = ta;
  }

  async function apiMessagesRequest(pathSuffix, options) {
    return Admin.request(pathSuffix, options);
  }

  async function loadConversations() {
    try {
      var d = await apiMessagesRequest('/messages');
      if (d && d.success) {
        hydrateConversations(d.messages || [], d.conversations || []);
        renderContactList();
        updateBadge();
        updateConversationCount();

        var deepCid = new URLSearchParams(window.location.search).get('cid');
        if (deepCid && conversations[deepCid] && !activeConversationId) {
          openConversation(deepCid);
        } else if (activeConversationId && conversations[activeConversationId]) {
          syncActiveHeader(conversations[activeConversationId]);
          renderMessages(conversations[activeConversationId]);
        }
      } else {
        if (DOM.chatContacts) DOM.chatContacts.innerHTML = '<div class="activity-empty">No conversations found</div>';
      }
    } catch (e) {
      if (DOM.chatContacts) DOM.chatContacts.innerHTML = '<div class="activity-empty">Failed to load conversations</div>';
    }
  }

  function hydrateConversations(msgs, convMetaList) {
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
          handoverState: meta.handoverState || 'none',
          consentMode: meta.consentMode || 'none',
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

    // Also include conversations with metadata that don't have messages yet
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
          handoverState: meta.handoverState || 'none',
          consentMode: meta.consentMode || 'none',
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

    Object.values(conversations).forEach(function (c) {
      c.messages.sort(function (a, b) {
        return new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime();
      });
      if (!c.name || c.name === 'Visitor' || c.name === 'Website Visitor') {
        c.name = resolveVisitorName(c);
      }
    });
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

  function renderContactList() {
    if (!DOM.chatContacts) return;
    var convs = Object.values(conversations);
    var q = DOM.chatSearch ? DOM.chatSearch.value.toLowerCase().trim() : '';

    if (q) {
      convs = convs.filter(function (c) {
        var matchBasic =
          (c.name || '').toLowerCase().includes(q) ||
          (c.email || '').toLowerCase().includes(q) ||
          (c.shortRef || '').toLowerCase().includes(q);
        var matchMsg = c.messages.some(function (m) {
          return (m.content || '').toLowerCase().includes(q);
        });
        return matchBasic || matchMsg;
      });
    }

    if (currentFilter === 'unread') {
      convs = convs.filter(function (c) { return c.unread > 0; });
    } else if (currentFilter === 'human_needed' || currentFilter === 'active') {
      convs = convs.filter(function (c) {
        return !c.resolved && ['requested', 'waiting', 'human_active'].indexOf(c.status) !== -1;
      });
    } else if (currentFilter === 'contact') {
      convs = convs.filter(function (c) {
        return c.isContactForm || c.source === 'contact_form' || c.source === 'contact';
      });
    } else if (currentFilter === 'ai_active') {
      convs = convs.filter(function (c) {
        return !c.resolved && (c.status === 'ai_active' || c.status === 'returned_to_ai' || !c.status);
      });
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
      DOM.chatContacts.innerHTML = '<div class="activity-empty">No conversations found</div>';
      return;
    }

    DOM.chatContacts.innerHTML = convs.map(function (c) {
      var last = c.messages[c.messages.length - 1];
      var rawContent = last ? (last.content || (last.fileUrl ? '📎 ' + (last.fileName || 'Attachment') : '')) : 'No messages yet';
      var isLong = rawContent.length > 50;
      var isExpanded = !!expandedPreviewIds[c.id];
      var isActive = c.id === activeConversationId;
      var isImp = isImportantConv(c);
      var avatarInitial = (c.name[0] || '?').toUpperCase();
      var stateLabel = formatStatusLabel(c.status, c);
      var stateClass = 'is-' + (c.status || 'ai_active');

      var affordancesHTML = '';
      if (isLong) {
        affordancesHTML =
          '<div class="preview-affordances">' +
            '<button type="button" class="preview-expand-toggle" data-expand-id="' + c.id + '">' +
              (isExpanded ? '▲ Collapse' : '▼ Expand preview') +
            '</button>' +
            '<button type="button" class="preview-peek-btn" data-peek-id="' + c.id + '">' +
              '<span class="material-symbols-outlined" style="font-size:12px;">visibility</span> Peek' +
            '</button>' +
          '</div>';
      }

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
    var last = c.messages[c.messages.length - 1];
    var fullContent = last ? (last.content || (last.fileUrl ? '📎 ' + (last.fileName || 'Attachment') : '')) : '';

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
          '<div style="font-size:11px;color:var(--admin-text-tertiary);margin-bottom:6px;">Full Message Body:</div>' +
          '<p style="font-size:13px;line-height:1.55;color:var(--admin-text);white-space:pre-wrap;">' + Admin.escapeHTML(fullContent) + '</p>' +
        '</div>' +
        '<div style="display:flex;align-items:center;justify-content:flex-end;gap:8px;">' +
          '<button type="button" id="dismissPeekBtn" class="filter-tab" style="padding:8px 16px;">Close Peek</button>' +
          '<button type="button" id="openChatFromPeek" class="admin-action-chip">Open & Reply</button>' +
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
    if (DOM.chatStateBadge) {
      DOM.chatStateBadge.textContent = formatStatusLabel(c.status, c);
      DOM.chatStateBadge.className = 'admin-state-pill is-' + (c.status || 'ai_active');
    }
    var detailParts = [];
    if (c.email) detailParts.push(c.email);
    if (c.phone) detailParts.push(c.phone);
    detailParts.push((c.source || 'website').toUpperCase());
    if (c.shortRef) detailParts.push('#' + c.shortRef);
    if (DOM.chatActiveDetails) DOM.chatActiveDetails.textContent = detailParts.join(' · ');
    if (DOM.chatActiveStatus) DOM.chatActiveStatus.textContent = onlineUsers[c.id] ? 'Online' : '';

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
      if (['requested', 'waiting', 'human_active'].indexOf(c.status) !== -1 && (c.consentMode || c.handoverSummary || c.ownerChannelStatus)) {
        var privacyTxt = c.consentMode === 'declined'
          ? (c.consentRevokedAt ? 'Privacy: Visitor withdrew shared context' : 'Privacy: Visitor chose notification-only (no history shared)')
          : (c.consentMode === 'selected_or_summary' || c.consentMode === 'summary_plus_latest')
            ? 'Privacy: Visitor selected context / summary'
            : 'Privacy: Full conversation shared';

        var chHTML = '';
        if (c.ownerChannelStatus) {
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
          (c.handoverSummary ? ' — ' + Admin.escapeHTML(c.handoverSummary.slice(0, 160)) : '') +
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
    updateBadge();
    scrollToBottom();
    setTimeout(scrollToBottom, 120);

    if (DOM.chatMessageInput) {
      DOM.chatMessageInput.focus();
      autoResizeTextarea(DOM.chatMessageInput, 32, 120);
    }

    if (socket && socket.connected) {
      socket.emit('admin-mark-read', { conversationId: cid });
    }
    apiMessagesRequest('/messages/conversation/' + encodeURIComponent(cid) + '/read-all', { method: 'PUT' }).catch(function () {});

    if (window.innerWidth <= 900) {
      if (DOM.chatSidebar) DOM.chatSidebar.classList.add('hidden');
      if (DOM.chatMain) DOM.chatMain.classList.add('active');
    }
  }

  function renderMessages(c) {
    if (!DOM.chatMessages) return;
    var html = '';
    var lastDate = '';
    var q = inThreadQuery ? inThreadQuery.toLowerCase().trim() : '';
    var sorted = c.messages.slice().sort(function (a, b) {
      return new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime();
    });

    sorted.forEach(function (m) {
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
        var via = m.source && m.source !== 'website' && m.source !== 'dashboard' ? ' via ' + m.source : '';
        senderLabelHTML =
          '<div class="chat-sender-label">Ganiyu Usman' + Admin.escapeHTML(via) + '</div>';
      } else {
        var visitorLabel = (m.sender && m.sender.name) || c.name || 'Visitor';
        senderLabelHTML =
          '<div class="chat-sender-label">' + Admin.escapeHTML(visitorLabel) + '</div>';
      }

      var status = '';
      if (isAdmin && !isAi) {
        if (m.pending) status = '<span class="msg-status pending">🕐</span>';
        else if (m.failed) status = '<span class="msg-status failed" style="color:#ef4444;">❌</span>';
        else if (m.read) status = '<span class="msg-status read" style="color:#3b82f6;font-weight:bold;">✓✓</span>';
        else if (m.delivered) status = '<span class="msg-status delivered">✓✓</span>';
        else status = '<span class="msg-status sent">✓</span>';
      }

      html +=
        '<div class="chat-bubble ' + (isAdmin ? 'admin' : 'visitor') + (isAi ? ' ai-msg' : '') + '" id="bubble-' + Admin.escapeHTML(m._id) + '">' +
          '<div class="chat-bubble-avatar">' + (isAi ? 'AI' : isAdmin ? 'G' : Admin.escapeHTML((c.name[0] || '?').toUpperCase())) + '</div>' +
          '<div class="chat-bubble-stack">' +
            senderLabelHTML +
            '<div class="message-bubble"><div class="message-content chat-bubble-content">' + renderBubble(m, isAdmin) + '</div></div>' +
            '<div class="message-time chat-bubble-time"><span>' + formatTime(m.createdAt) + '</span>' + status + '</div>' +
          '</div>' +
        '</div>';
    });

    DOM.chatMessages.innerHTML = html || '<div class="activity-empty">No matching messages</div>';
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
      }, 50);
    }
  }

  async function sendMessage(e) {
    if (e && e.preventDefault) e.preventDefault();
    if (isSending || !DOM.chatMessageInput) return;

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

    for (var i = 0; i < messagesToSend.length; i++) {
      var fdata = messagesToSend[i];
      var clientMessageId = 'adm_' + Date.now() + '_' + Math.random().toString(36).slice(2, 7);
      var msg = {
        _id: clientMessageId,
        clientMessageId: clientMessageId,
        conversationId: activeConversationId,
        content: fdata.content,
        sender: { name: 'Ganiyu Usman', email: 'admin@geeooh.dev' },
        senderType: 'admin',
        type: 'admin',
        read: false,
        delivered: false,
        replied: true,
        createdAt: new Date().toISOString(),
        pending: true
      };
      if (fdata.fileUrl) {
        msg.fileUrl = fdata.fileUrl;
        msg.fileName = fdata.fileName;
      }

      c.messages.push(msg);
      c.lastActivity = msg.createdAt;
      c.lastMessageSender = 'admin';
      c.status = 'human_active';
      c.resolved = false;
      syncActiveHeader(c);
      renderMessages(c);

      try {
        var res = await apiMessagesRequest('/messages', { method: 'POST', body: JSON.stringify(msg) });
        var existing = c.messages.find(function (m) { return m._id === clientMessageId; });
        if (res && res.success && res.message) {
          if (existing) {
            existing._id = res.message._id;
            existing.pending = false;
            existing.delivered = true;
          }
        } else if (existing) {
          existing.pending = false;
          existing.failed = true;
        }
      } catch (err) {
        var fail = c.messages.find(function (m) { return m._id === clientMessageId; });
        if (fail) { fail.pending = false; fail.failed = true; }
      }
    }

    renderMessages(c);
    renderContactList();
    scrollToBottom();

    DOM.chatMessageInput.value = '';
    DOM.chatMessageInput.style.height = '32px';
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
        c.handoverState = res.conversation.handoverState;
        c.resolved = c.status === 'resolved' || c.status === 'closed';
        if (res.systemMessage) {
          var dup = c.messages.some(function (x) { return x._id === res.systemMessage._id; });
          if (!dup) c.messages.push(res.systemMessage);
        }
        syncActiveHeader(c);
        renderMessages(c);
        renderContactList();
        Admin.showToast('Updated status: ' + formatStatusLabel(c.status), 'success');
      }
    } catch (e) {
      Admin.showToast('Could not update conversation status', 'error');
    }
    if (DOM.conversationMenu) DOM.conversationMenu.style.display = 'none';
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
        autoResizeTextarea(DOM.chatMessageInput, 32, 120);
        DOM.chatMessageInput.focus();
        picker.remove();
      }
    });

    document.querySelector('.chat-input-bar').appendChild(picker);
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
    } catch (e) { return null; }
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
    } catch (err) {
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

  function connectSocket() {
    if (typeof io === 'undefined') {
      setSocketStatusBadge('HTTP Mode', 'warn');
      return;
    }
    if (socket) {
      try {
        socket.removeAllListeners();
        socket.disconnect();
      } catch (_) {}
      socket = null;
    }

    var socketUrl = (window.API_CONFIG && window.API_CONFIG.SOCKET_URL)
      ? window.API_CONFIG.SOCKET_URL.replace(/\/$/, '')
      : (((window.location.hostname === 'localhost' || window.location.hostname === '127.0.0.1') && window.location.port === '5500')
          ? 'http://localhost:5000'
          : window.location.origin);

    var isNetlifyProxy = false;
    try {
      var parsedSocketUrl = new URL(socketUrl, window.location.origin);
      isNetlifyProxy = parsedSocketUrl.origin === window.location.origin && /(?:^|\.)netlify\.app$/i.test(parsedSocketUrl.hostname);
    } catch (_) {}

    var hasConnectedOnce = false;
    setSocketStatusBadge('Connecting…', 'warn');

    socket = io(socketUrl, {
      withCredentials: true,
      transports: isNetlifyProxy ? ['polling'] : ['polling', 'websocket'],
      upgrade: !isNetlifyProxy,
      reconnection: true,
      reconnectionAttempts: 10,
      reconnectionDelay: 1500,
      reconnectionDelayMax: 10000
    });
    socket.on('connect_error', function (err) {
      if (err && /websocket/i.test(String(err.message || err.description || ''))) {
        try {
          socket.io.opts.transports = ['polling'];
          socket.io.opts.upgrade = false;
          setSocketStatusBadge('Polling Fallback', 'warn');
        } catch (_) {}
      } else {
        setSocketStatusBadge('Reconnecting…', 'warn');
      }
    });
    socket.on('disconnect', function () {
      setSocketStatusBadge(navigator.onLine ? 'Reconnecting…' : 'Offline', 'err');
    });
    socket.on('admin-session-expired', function (payload) {
      try {
        if (socket.io && socket.io.opts) socket.io.opts.reconnection = false;
      } catch (_) {}
      setSocketStatusBadge('Expired', 'err');
      var reason = (payload && payload.reason) ? String(payload.reason) : 'expired';
      var msg = (payload && payload.message) ? String(payload.message) : 'Your workspace access has expired or been revoked.';
      if (window.Admin && typeof window.Admin.showToast === 'function') {
        window.Admin.showToast(msg, 'error');
      }
      setTimeout(function () {
        window.location.replace('/pages/admin/login?reason=' + encodeURIComponent(reason));
      }, 900);
    });
    socket.on('connect', function () {
      setSocketStatusBadge('Live', 'ok');
      socket.emit('user-join', { role: 'admin' });
      if (hasConnectedOnce) {
        loadConversations().catch(function () {});
      }
      hasConnectedOnce = true;
    });

    socket.on('admin-notification', function (data) {
      if (!data) return;
      var isImportantAlert = data.importance === 'high' || data.priority === 'important' || data.type === 'handover-requested';
      if (data.type === 'new-message' && data.message) {
        var incomingCid = data.message.conversationId;
        if (isImportantAlert && incomingCid && conversations[incomingCid]) {
          conversations[incomingCid].importantPriority = true;
        }
        handleIncoming(data.message, isImportantAlert);
      } else if (data.type === 'handover-requested' && data.conversationId) {
        if (conversations[data.conversationId]) {
          conversations[data.conversationId].status = 'waiting';
          conversations[data.conversationId].handoverState = 'waiting';
          conversations[data.conversationId].importantPriority = true;
          conversations[data.conversationId].consentMode = data.consentMode;
          conversations[data.conversationId].handoverSummary = data.summary || '';
          conversations[data.conversationId].ownerChannelStatus = data.channels || conversations[data.conversationId].ownerChannelStatus;
          conversations[data.conversationId].shortRef = data.shortRef || conversations[data.conversationId].shortRef;
          if (data.visitorName) conversations[data.conversationId].name = data.visitorName;
          if (activeConversationId === data.conversationId) syncActiveHeader(conversations[data.conversationId]);
          renderContactList();
          updateBadge();
        } else {
          loadConversations();
        }
        var hoTitle = 'IMPORTANT: ' + (data.visitorName || 'Website Visitor') + ' wants to connect live (#' + (data.shortRef || '') + ')';
        var hoDetail = data.summary || 'Direct live chat handover requested.';
        playImportantAlertSound();
        showImportantBanner(hoTitle, hoDetail, data.conversationId);
        triggerImportantDesktopAlert(hoTitle, hoDetail, data.conversationId);
        Admin.showToast('🚨 ' + hoTitle, 'warning');
      } else if (data.type === 'handover-withdrawn' && data.conversationId) {
        if (conversations[data.conversationId]) {
          conversations[data.conversationId].consentMode = 'declined';
          conversations[data.conversationId].consentRevokedAt = data.timestamp || new Date().toISOString();
          conversations[data.conversationId].handoverSummary = '';
          loadConversations();
        }
        Admin.showToast('Visitor withdrew shared AI context for #' + (data.shortRef || ''), 'info');
      }
    });

    socket.on('conversation-updated', function (conv) {
      if (!conv || !conv.conversationId) return;
      var c = conversations[conv.conversationId];
      if (c) {
        c.status = conv.status;
        c.handoverState = conv.handoverState;
        if (conv.consentMode) c.consentMode = conv.consentMode;
        if (conv.ownerChannelStatus) c.ownerChannelStatus = conv.ownerChannelStatus;
        if (conv.approvedSummary !== undefined) c.handoverSummary = conv.approvedSummary;
        c.resolved = conv.status === 'resolved' || conv.status === 'closed';
        if (conv.visitorName) c.name = conv.visitorName;
        if (activeConversationId === conv.conversationId) syncActiveHeader(c);
        renderContactList();
      }
    });

    socket.on('conversation-deleted', function (data) {
      if (!data || !data.conversationId) return;
      delete conversations[data.conversationId];
      if (activeConversationId === data.conversationId) {
        activeConversationId = null;
        if (DOM.chatActive) DOM.chatActive.style.display = 'none';
        if (DOM.chatEmpty) DOM.chatEmpty.style.display = 'flex';
      }
      renderContactList();
      updateBadge();
      updateConversationCount();
    });

    socket.on('typing', function (data) {
      if (data.conversationId === activeConversationId && DOM.typingIndicator) {
        DOM.typingIndicator.style.display = 'flex';
        if (DOM.typingText) DOM.typingText.textContent = (data.name || 'Someone') + ' is typing...';
        clearTimeout(window._tt);
        window._tt = setTimeout(function () {
          if (DOM.typingIndicator) DOM.typingIndicator.style.display = 'none';
        }, 2200);
      }
    });

    socket.on('messages-delivered', function (data) {
      var c = conversations[data.conversationId];
      if (c) {
        c.messages.forEach(function (m) { if (m.type === 'admin' && !m.read) m.delivered = true; });
        if (activeConversationId === data.conversationId) renderMessages(c);
      }
    });

    socket.on('messages-read', function (data) {
      var c = conversations[data.conversationId];
      if (c) {
        c.messages.forEach(function (m) { if (m.type === 'admin') m.read = true; });
        if (activeConversationId === data.conversationId) renderMessages(c);
      }
    });

    socket.on('user-online', function (data) {
      onlineUsers[data.conversationId] = true;
      updateOnlineCount();
      renderContactList();
      if (activeConversationId === data.conversationId && DOM.chatActiveStatus) DOM.chatActiveStatus.textContent = 'Online';
    });

    socket.on('user-offline', function (data) {
      delete onlineUsers[data.conversationId];
      updateOnlineCount();
      renderContactList();
      if (activeConversationId === data.conversationId && DOM.chatActiveStatus) DOM.chatActiveStatus.textContent = '';
    });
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
    var exists = c.messages.some(function (x) {
      return (x._id && m._id && x._id === m._id) || (x.clientMessageId && m.clientMessageId && x.clientMessageId === m.clientMessageId);
    });
    if (exists) return;

    c.messages.push(m);
    if (m.senderType === 'admin' && m.type === 'admin') {
      c.status = 'human_active';
      c.resolved = false;
    }

    var isVisitorMsg = m.senderType === 'visitor' || (m.type !== 'admin' && m.senderType !== 'system' && m.senderType !== 'ai');
    if (activeConversationId === cid) {
      c.unread = 0;
      m.read = true;
    } else if (isVisitorMsg) {
      c.unread++;
    }

    c.lastActivity = m.createdAt;
    renderContactList();
    updateBadge();
    updateConversationCount();

    if (activeConversationId === cid) {
      syncActiveHeader(c);
      renderMessages(c);
      if (socket && socket.connected && isVisitorMsg) {
        socket.emit('admin-mark-read', { conversationId: cid });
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
        Admin.showToast('New message from ' + senderLabel, 'info');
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

  function updateBadge() {
    var t = Object.values(conversations).reduce(function (s, c) { return s + (c.unread || 0); }, 0);
    updateAlertTitle();
    if (window.AdminShell && typeof window.AdminShell.syncUnreadIndicators === 'function') {
      window.AdminShell.syncUnreadIndicators(t);
      return;
    }
    if (DOM.messageBadge) {
      DOM.messageBadge.classList.toggle('is-hidden', t <= 0);
      DOM.messageBadge.textContent = t;
    }
  }

  function updateConversationCount() {
    if (DOM.conversationCount) {
      DOM.conversationCount.textContent = Object.values(conversations).length + ' conversations';
    }
  }

  function formatTime(d) {
    return new Date(d).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  }

  function bindEvents() {
    document.addEventListener('click', requestDesktopNotificationOnGesture, { once: true });
    if (DOM.chatSearch) DOM.chatSearch.addEventListener('input', renderContactList);
    if (DOM.chatFilterBtn) {
      DOM.chatFilterBtn.addEventListener('click', function () {
        DOM.chatSearch.value = '';
        DOM.chatSearch.focus();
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

    if (DOM.chatSendForm) DOM.chatSendForm.addEventListener('submit', sendMessage);
    if (DOM.chatMessageInput) {
      DOM.chatMessageInput.addEventListener('input', function () { autoResizeTextarea(this, 32, 120); });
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
          autoResizeTextarea(DOM.chatMessageInput, 32, 120);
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
        updateBadge();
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
        updateBadge();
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

    // ===== AI & GOVERNANCE CONSOLE WIRING =====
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

  // ===== 5-TAB AI, GITHUB & GOVERNANCE CONSOLE =====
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
        '<label style="font-size:0.8rem;font-weight:600;display:block;margin-bottom:4px;">Availability & Business Notes</label>' +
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
          '<div>Waiting for you: <strong>' + (st.waiting || 0) + '</strong></div>' +
          '<div>You\'re replying: <strong>' + (st.human_active || 0) + '</strong></div>' +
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
          '<button type="button" class="admin-action-chip" id="pruneRetentionBtn" data-requires-role="admin">Save & Prune</button>' +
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

  function showAdminAuthOverlay(needsBootstrap) {
    var existing = document.getElementById('adminAuthOverlay');
    if (existing) existing.remove();
    var ov = document.createElement('div');
    ov.id = 'adminAuthOverlay';
    ov.className = 'admin-console-backdrop open';
    ov.innerHTML =
      '<div class="admin-console-card" style="width:min(440px,100%);">' +
        '<div class="admin-console-head">' +
          '<h3 style="margin:0;font-size:1rem;">' + (needsBootstrap ? 'First-Run Admin Setup' : 'Admin Sign In Required') + '</h3>' +
        '</div>' +
        '<form id="inlineAdminAuthForm" class="admin-console-body">' +
          '<p style="font-size:0.82rem;opacity:0.8;margin:0;">' +
            (needsBootstrap
              ? 'Create your admin credentials to protect inbox threads, knowledge controls, and settings.'
              : 'Sign in with your admin email and password to access inbox threads and controls.') +
          '</p>' +
          (needsBootstrap ? '<input type="text" class="console-input" id="inlineAuthName" placeholder="Full Name" autocomplete="name" />' : '') +
          '<input type="email" class="console-input" id="inlineAuthEmail" placeholder="Enter your email address" autocomplete="email" required />' +
          '<input type="password" class="console-input" id="inlineAuthPass" placeholder="' + (needsBootstrap ? 'Create password (min 8 chars)' : 'Enter password') + '" required />' +
          '<div id="inlineAuthErr" class="is-hidden" style="color:#ef4444;font-size:0.8rem;"></div>' +
          '<div style="display:flex;justify-content:space-between;align-items:center;gap:8px;">' +
            '<a href="/pages/admin/login?returnTo=/admin/messages.html" style="font-size:0.8rem;color:var(--admin-accent,#FF6B00);">Full login page →</a>' +
            '<button type="submit" class="admin-action-chip" id="inlineAuthSubmit">' + (needsBootstrap ? 'Create Admin' : 'Sign In') + '</button>' +
          '</div>' +
        '</form>' +
      '</div>';
    document.body.appendChild(ov);

    ov.querySelector('#inlineAdminAuthForm').addEventListener('submit', async function (e) {
      e.preventDefault();
      var email = ov.querySelector('#inlineAuthEmail').value.trim();
      var password = ov.querySelector('#inlineAuthPass').value;
      var nameEl = ov.querySelector('#inlineAuthName');
      var errEl = ov.querySelector('#inlineAuthErr');
      errEl.classList.add('is-hidden');
      var endpoint = needsBootstrap ? '/auth/bootstrap' : '/auth/login';
      var res = await Admin.request(endpoint, {
        method: 'POST',
        body: { email: email, password: password, name: nameEl ? nameEl.value.trim() : undefined }
      });
      if (res && res.success && (res.requiresTwoFactor || res.requiresTwoFactorSetup)) {
        window.location.href = '/pages/admin/login?returnTo=' + encodeURIComponent('/admin/messages.html');
        return;
      }
      if (res && res.success && res.authenticated) {
        currentUserRole = String(res.user?.role || 'admin').toLowerCase();
        if (window.AdminShell && typeof window.AdminShell.applyRbacHints === 'function') {
          window.AdminShell.applyRbacHints(res.user || currentUserMe());
        }
        ov.remove();
        loadConversations();
        connectSocket();
        bindEvents();
      } else {
        errEl.textContent = (res && res.message) || 'Authentication failed';
        errEl.classList.remove('is-hidden');
      }
    });
  }

  document.addEventListener('DOMContentLoaded', async function () {
    var user = null;
    if (window.AdminShell && typeof window.AdminShell.ready === 'function') {
      user = await window.AdminShell.ready();
    } else {
      var auth = await Admin.verifyAuth();
      if (!auth || !auth.authenticated) {
        showAdminAuthOverlay(Boolean(auth && auth.needsBootstrap));
        return;
      }
      user = auth.user;
    }
    if (!user) return;
    currentUserRole = String(user.role || 'admin').toLowerCase();
    loadConversations();
    connectSocket();
    bindEvents();
  });
})();
