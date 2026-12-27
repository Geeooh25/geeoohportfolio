/**
 * chat-widget.js — GEEOOH Upgraded Visitor Chat Widget (Phase 2)
 * - Persistent anonymous guest session (guestId + guestToken + conversationId)
 * - Immediate conversation without name gate
 * - GEEOOH Assistant header, AI mode badge, live connection status & reconnect banner
 * - Suggested quick-action chips & "+ New chat" reset
 * - Idempotent clientMessageId delivery with Socket.IO + HTTP fallback + offline retry queue
 * - Mobile visualViewport keyboard-safe sizing + 16px touch input guard
 */
(function (window) {
  'use strict';

  var DEFAULT_WELCOME =
    "Hey! Welcome to GEEOOH. Curious about something I've built, exploring an idea, or just want to talk? I'm here to help you find your way around.";

  var DEFAULT_QUICK_ACTIONS = [
    'Explore my projects',
    'What can you build?',
    'Tell me about your skills',
    "Let's discuss an idea",
    'Talk to a human'
  ];

  var EMOJI_CATEGORIES = {
    Smileys: ['😄', '😂', '🤣', '😊', '😇', '🙂', '😉', '😍', '🥰', '😘', '😋', '😎', '🤔', '🤗', '🤩', '🥳', '🔥', '✨'],
    Gestures: ['👍', '👎', '👏', '🙌', '🙏', '🤝', '👊', '✌️', '🤞', '🤙', '👋', '🫡', '✍️', '💪', '🧑‍💻'],
    Work: ['💻', '📱', '📈', '📊', '📁', '📄', '📎', '📌', '✉️', '🛠️', '🔑', '🔒', '📦', '💡', '🚀'],
    Reactions: ['❤️', '🔥', '⭐', '💯', '✅', '❌', '⚠️', '❓', '❗', '⏳', '⚡', '🎯', '🎉', '🏆']
  };

  function resolveApiBase() {
    if (window.API_CONFIG && window.API_CONFIG.BASE_URL) {
      return window.API_CONFIG.BASE_URL.replace(/\/$/, '');
    }
    var host = window.location.hostname;
    var port = window.location.port;
    if ((host === 'localhost' || host === '127.0.0.1') && port === '5500') {
      return 'http://localhost:5000/api/v1';
    }
    return '/api/v1';
  }

  function resolveSocketOrigin() {
    if (window.API_CONFIG && window.API_CONFIG.SOCKET_URL) {
      return window.API_CONFIG.SOCKET_URL.replace(/\/$/, '');
    }
    var host = window.location.hostname;
    var port = window.location.port;
    if ((host === 'localhost' || host === '127.0.0.1') && port === '5500') {
      return 'http://localhost:5000';
    }
    return window.location.origin;
  }

  function escapeHTML(str) {
    return String(str || '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function autoResizeTextarea(el, minHeight, maxHeight) {
    if (!el || el.tagName !== 'TEXTAREA') return;
    minHeight = minHeight || 40;
    maxHeight = maxHeight || 110;
    el.style.height = 'auto';
    var next = Math.min(Math.max(el.scrollHeight, minHeight), maxHeight);
    el.style.height = next + 'px';
    el.style.overflowY = el.scrollHeight > maxHeight ? 'auto' : 'hidden';
  }

  function renderTickSVG(state) {
    if (state === 'pending') {
      return '<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' +
        '<circle cx="8" cy="8" r="5.8"></circle><polyline points="8 4.8 8 8 10.2 9.4"></polyline></svg>';
    }
    if (state === 'failed') {
      return '<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' +
        '<circle cx="8" cy="8" r="5.8"></circle><line x1="8" y1="5" x2="8" y2="8.5"></line><circle cx="8" cy="11" r="0.6" fill="currentColor"></circle></svg>';
    }
    if (state === 'delivered' || state === 'read') {
      return '<svg viewBox="0 0 20 14" fill="none" stroke="currentColor" stroke-width="1.85" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' +
        '<polyline points="1.5 7.5 5.2 11.2 12.2 3.2"></polyline>' +
        '<polyline points="6.8 7.5 10.5 11.2 17.5 3.2"></polyline></svg>';
    }
    return '<svg viewBox="0 0 16 14" fill="none" stroke="currentColor" stroke-width="1.85" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' +
      '<polyline points="2.2 7.5 5.8 11.2 13.4 3.2"></polyline></svg>';
  }

  function buildVoiceNoteHTML(fileUrl, isOwnBubble) {
    var uid = 'v_' + Math.random().toString(36).slice(2, 10);
    var textColor = isOwnBubble ? '#ffffff' : 'var(--chat-text, #f8fafc)';
    var waveBase = isOwnBubble ? 'rgba(255,255,255,0.32)' : 'rgba(148,163,184,0.38)';
    var waveActive = isOwnBubble ? '#ffffff' : 'var(--chat-accent, var(--accent-primary, #FF6B00))';
    var btnBg = isOwnBubble ? 'rgba(255,255,255,0.2)' : 'var(--accent-soft, rgba(255,107,0,0.15))';
    var btnBorder = isOwnBubble ? 'rgba(255,255,255,0.32)' : 'var(--accent-border, rgba(255,107,0,0.3))';

    var waves = '';
    for (var i = 0; i < 12; i++) {
      var h = Math.floor(Math.random() * 16) + 8;
      waves +=
        '<div class="vn-wave" data-wave="' + i + '" style="' +
        'width:3px;height:' + h + 'px;background:' + waveBase + ' !important;' +
        'border-radius:2px;flex-shrink:0;transition:background .1s;"></div>';
    }

    return (
      '<div class="vn" data-uid="' + uid + '" data-wave-base="' + waveBase + '" data-wave-active="' + waveActive + '" style="display:flex;align-items:center;gap:8px;min-width:155px;padding:2px 0;">' +
        '<button type="button" class="vn-play" data-uid="' + uid + '" ' +
          'style="width:32px;height:32px;border-radius:50%;border:1px solid ' + btnBorder + ' !important;background:' + btnBg + ' !important;color:' + textColor + ' !important;cursor:pointer;font-size:12px;flex-shrink:0;display:flex;align-items:center;justify-content:center;">▶</button>' +
        '<div style="flex:1;min-width:55px;">' +
          '<div style="display:flex;align-items:flex-end;gap:2px;height:26px;">' + waves + '</div>' +
          '<div style="display:flex;justify-content:space-between;font-size:0.6rem;opacity:0.75;margin-top:2px;">' +
            '<span class="vn-cur" style="color:' + textColor + ' !important;">0:00</span>' +
            '<span class="vn-dur" style="color:' + textColor + ' !important;">0:00</span>' +
          '</div>' +
        '</div>' +
        '<audio class="vn-audio" data-uid="' + uid + '" src="' + escapeHTML(fileUrl) + '" preload="metadata" style="display:none;"></audio>' +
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

  class ChatWidget {
    constructor() {
      this.widget = document.getElementById('chatWidget');
      if (!this.widget) return;

      this.apiBase = resolveApiBase();
      this.socketOrigin = resolveSocketOrigin();

      this.guestId = localStorage.getItem('geeooh_guest_id') || '';
      this.guestToken = localStorage.getItem('geeooh_guest_token') || '';
      this.conversationId = localStorage.getItem('chat_conversation_id') || '';
      this.userName = localStorage.getItem('chat_user_name') || '';
      this.keepChat = localStorage.getItem('chat_keep') !== 'false';
      this.preferredLanguage = localStorage.getItem('geeooh_chat_lang') || 'auto';
      this.publicConfig = {
        features: { textAi: true, voiceStt: true, voiceTts: true, autoDetectLanguage: true, githubIntel: true },
        enabledLanguages: ['auto', 'en', 'pcm', 'yo', 'ha', 'ig', 'fr', 'es'],
        languages: { auto: 'Auto-detect', en: 'English', pcm: 'Nigerian Pidgin', yo: 'Yoruba', ha: 'Hausa', ig: 'Igbo', fr: 'French', es: 'Spanish' }
      };

      this.isOpen = false;
      this.isMaximized = false;
      this.socket = null;
      this.unreadCount = 0;
      this.uploadedFiles = [];
      this.mediaRecorder = null;
      this.audioChunks = [];
      this.recordingStart = 0;
      this.recordingTimer = null;
      this.cancelledRecording = false;
      this.voicePreview = { blob: null, mimeType: 'audio/webm', ext: 'webm', durationSec: 0, objectUrl: null, audio: null, sending: false };
      this.voiceAiRecorder = null;
      this.voiceAiChunks = [];
      this.voiceAiRecording = false;
      this.ttsActive = { msgId: null, audio: null, btn: null };
      this.renderedIds = new Set();
      this.renderedClientIds = new Set();
      this.sessionMessages = [];
      this.offlineQueue = [];
      this._uploadTasks = [];
      this.conversationStatus = 'ai_active';
      this.consentMode = 'none';
      this.quickActions = DEFAULT_QUICK_ACTIONS.slice();
      this._typingTimer = null;
      this._lastTypingEmitAt = 0;
      this._sessionReadyPromise = null;
      this._backendReachable = false;
      this._lastSyncedAt = '';
      this._readObserver = null;

      this.buildUI();
      this.init();
    }

    buildUI() {
      this.widget.innerHTML = '';
      var h = '';
      h += '<button type="button" class="chat-toggle" id="chatToggle" aria-label="Open GEEOOH Assistant">';
      h += '  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M21 15a2 2 0 01-2 2H7l-4 4V5a2 2 0 012-2h14a2 2 0 012 2z"/></svg>';
      h += '  <span class="chat-badge" id="chatBadge" style="display:none">0</span>';
      h += '</button>';

      h += '<div class="chat-window" id="chatWindow" role="dialog" aria-label="GEEOOH Assistant Chat">';
      h += '  <div class="chat-header">';
      h += '    <div class="chat-header-info">';
      h += '      <div class="chat-avatar"><span class="geeooh-symbol chat-avatar-symbol" aria-hidden="true"></span></div>';
      h += '      <div class="chat-header-meta">';
      h += '        <div class="chat-title-row"><h4>GEEOOH Assistant</h4><span class="chat-ai-pill" id="chatModeBadge">AI</span></div>';
      h += '        <span class="chat-status is-connecting" id="chatStatus">Connecting...</span>';
      h += '      </div>';
      h += '    </div>';
      h += '    <div class="chat-header-actions" role="toolbar" aria-label="Chat controls">';
      h += '      <button type="button" class="chat-header-btn" id="talkHumanBtn" title="Talk to Ganiyu (human support)" aria-label="Talk to Ganiyu"><span class="material-symbols-outlined" aria-hidden="true">support_agent</span></button>';
      h += '      <button type="button" class="chat-header-btn" id="newChatBtn" title="Start a new chat" aria-label="Start a new chat"><span class="material-symbols-outlined" aria-hidden="true">add_comment</span></button>';
      h += '      <label class="chat-header-btn chat-keep-toggle' + (this.keepChat ? ' is-active' : '') + '" id="keepChatLabel" title="Remember this conversation across reloads" aria-label="Remember this conversation"><input type="checkbox" id="keepChatToggle" ' + (this.keepChat ? 'checked' : '') + ' /><span class="material-symbols-outlined" aria-hidden="true">' + (this.keepChat ? 'bookmark_added' : 'bookmark') + '</span><span class="chat-keep-label">Keep</span></label>';
      h += '      <button type="button" class="chat-header-btn" id="maximizeBtn" title="Expand chat" aria-label="Expand chat" aria-pressed="false"><span class="material-symbols-outlined" aria-hidden="true">open_in_full</span></button>';
      h += '      <button type="button" class="chat-header-btn chat-close-btn" id="chatClose" title="Close chat" aria-label="Close chat"><span class="material-symbols-outlined" aria-hidden="true">close</span></button>';
      h += '    </div>';
      h += '  </div>';

      h += '  <div class="chat-conn-banner" id="chatConnBanner" aria-live="polite"></div>';

      h += '  <div class="chat-toolbar-strip" id="chatToolbarStrip">';
      h += '    <label class="chat-lang-select-wrap" for="chatLangSelect">';
      h += '      <span class="material-symbols-outlined" aria-hidden="true">translate</span>';
      h += '      <select class="chat-lang-select" id="chatLangSelect" aria-label="Assistant language">';
      h += '        <option value="auto">Auto-detect</option><option value="en">English</option><option value="pcm">Nigerian Pidgin</option>';
      h += '        <option value="yo">Yoruba</option><option value="ha">Hausa</option><option value="ig">Igbo</option>';
      h += '        <option value="fr">French</option><option value="es">Spanish</option>';
      h += '      </select>';
      h += '    </label>';
      h += '    <div class="chat-mode-pills">';
      h += '      <button type="button" class="chat-mode-btn" id="voiceAiToggleBtn" title="Speak to AI (Voice-to-Text)"><span class="material-symbols-outlined" aria-hidden="true">graphic_eq</span><span>Voice AI</span></button>';
      h += '    </div>';
      h += '  </div>';

      h += '  <div class="chat-privacy-strip" id="chatPrivacyStrip"><span class="material-symbols-outlined" aria-hidden="true">lock</span><span id="chatPrivacyText">Private AI session · Hidden from GEEOOH unless you choose to share</span></div>';
      h += '  <div class="chat-handover-status-bar" id="chatHandoverStatusBar" style="display:none">';
      h += '    <span id="chatHandoverStatusText">Shared selected context with Ganiyu</span>';
      h += '    <div class="chat-handover-actions">';
      h += '      <button type="button" class="chat-withdraw-btn" id="withdrawContextBtn">Withdraw shared context</button>';
      h += '      <button type="button" class="chat-return-ai-btn" id="returnToAiBtn" style="display:none">Return to AI Assistant</button>';
      h += '    </div>';
      h += '  </div>';

      h += '  <div class="chat-messages" id="chatMessages"><div class="chat-date-divider"><span>Starting session...</span></div></div>';
      h += '  <div class="chat-typing" id="chatTyping" style="display:none"><div class="chat-typing-dots"><span></span><span></span><span></span></div><span class="chat-typing-text" id="chatTypingText">GEEOOH Assistant is thinking...</span></div>';
      h += '  <div class="chat-quick-replies" id="chatQuickReplies" aria-label="Suggested quick actions"></div>';

      h += '  <div class="chat-input-bar">';
      h += '    <div class="chat-voice-ai-panel" id="voiceAiPanel" style="display:none">';
      h += '      <div class="chat-panel-row">';
      h += '        <span class="chat-panel-title"><span class="material-symbols-outlined">graphic_eq</span> Speak to GEEOOH AI</span>';
      h += '        <div style="display:flex;gap:6px;align-items:center;">';
      h += '          <button type="button" class="chat-mode-btn" id="voiceAiRecordBtn">Record</button>';
      h += '          <button type="button" class="vn-preview-btn" id="voiceAiCloseBtn" aria-label="Close Voice AI" style="width:26px;height:26px;"><span class="material-symbols-outlined" style="font-size:15px;">close</span></button>';
      h += '        </div>';
      h += '      </div>';
      h += '      <textarea class="chat-ai-transcript" id="voiceAiTranscript" placeholder="Your spoken words will appear here so you can review or edit before sending..."></textarea>';
      h += '      <div class="chat-panel-row">';
      h += '        <span id="voiceAiNotice" style="font-size:0.68rem;opacity:0.78;flex:1;"></span>';
      h += '        <button type="button" class="chat-mode-btn is-active" id="voiceAiSendBtn">Send to AI</button>';
      h += '      </div>';
      h += '    </div>';

      h += '    <div class="chat-upload-preview" id="uploadPreviewBar" style="display:none"><div class="chat-upload-list" id="uploadPreviewList"></div><button type="button" class="chat-upload-clear" id="clearUploads" aria-label="Clear attachments">✕</button></div>';
      h += '    <form class="chat-input-form" id="chatSendForm">';
      h += '      <input type="file" id="chatFileInput" accept="image/*,.pdf,.doc,.docx,.txt" multiple style="display:none" />';
      h += '      <button type="button" class="chat-input-action" id="attachBtn" title="Attach file" aria-label="Attach file"><span class="material-symbols-outlined" aria-hidden="true">attach_file</span></button>';
      h += '      <button type="button" class="chat-input-action" id="emojiBtn" title="Emoji" aria-label="Insert emoji"><span class="material-symbols-outlined" aria-hidden="true">mood</span></button>';
      h += '      <div class="chat-input-wrapper"><textarea id="chatInput" rows="1" placeholder="Message GEEOOH..." autocomplete="off"></textarea></div>';
      h += '      <button type="button" class="chat-input-action" id="voiceBtn" title="Record voice note" aria-label="Record voice note"><span class="material-symbols-outlined" aria-hidden="true">mic</span></button>';
      h += '      <button type="submit" class="chat-send-btn" id="chatSend" aria-label="Send message"><span class="material-symbols-outlined" aria-hidden="true">send</span></button>';
      h += '    </form>';
      h += '    <div class="chat-voice-bar" id="voiceRecordingBar" style="display:none"><button type="button" class="chat-voice-cancel" id="voiceCancelBtn" aria-label="Cancel voice recording">✕</button><div class="chat-voice-indicator"><span class="chat-voice-dot"></span><span class="chat-voice-time" id="voiceRecordingTime">00:00</span></div><button type="button" class="chat-voice-send" id="voiceSendBtn" aria-label="Stop and preview voice recording"><span class="material-symbols-outlined" aria-hidden="true">stop</span></button></div>';
      h += '    <div class="chat-voice-preview-bar" id="voicePreviewBar" style="display:none">';
      h += '      <button type="button" class="vn-preview-btn is-danger" id="voicePreviewDeleteBtn" title="Delete recording" aria-label="Delete recording"><span class="material-symbols-outlined">delete</span></button>';
      h += '      <button type="button" class="vn-preview-btn" id="voicePreviewRerecordBtn" title="Record again" aria-label="Record again"><span class="material-symbols-outlined">replay</span></button>';
      h += '      <button type="button" class="vn-preview-btn" id="voicePreviewPlayBtn" title="Play preview" aria-label="Play preview"><span class="material-symbols-outlined">play_arrow</span></button>';
      h += '      <div class="vn-preview-track"><input type="range" class="vn-preview-range" id="voicePreviewRange" min="0" max="100" value="0" aria-label="Voice preview seek" /><div class="vn-preview-times"><span id="voicePreviewCurrent">0:00</span><span id="voicePreviewDuration">0:00</span></div></div>';
      h += '      <button type="button" class="vn-preview-btn is-send" id="voicePreviewSendBtn" title="Send voice note" aria-label="Send voice note"><span class="material-symbols-outlined">send</span></button>';
      h += '    </div>';
      h += '  </div>';
      h += '</div>';

      this.widget.innerHTML = h;
    }

    init() {
      this.toggleBtn = document.getElementById('chatToggle');
      this.window = document.getElementById('chatWindow');
      this.messagesContainer = document.getElementById('chatMessages');
      this.quickRepliesEl = document.getElementById('chatQuickReplies');
      this.input = document.getElementById('chatInput');
      this.badge = document.getElementById('chatBadge');
      this.statusEl = document.getElementById('chatStatus');
      this.modeBadgeEl = document.getElementById('chatModeBadge');
      this.connBanner = document.getElementById('chatConnBanner');

      this.toggleBtn.addEventListener('click', () => this.toggleChat());
      document.getElementById('chatClose').addEventListener('click', () => this.closeChat());
      document.getElementById('maximizeBtn').addEventListener('click', () => this.toggleMaximize());
      document.getElementById('newChatBtn').addEventListener('click', () => this.startNewChat());
      var talkHumanBtn = document.getElementById('talkHumanBtn');
      if (talkHumanBtn) {
        talkHumanBtn.addEventListener('click', () => this.requestHumanHandover('Visitor clicked Talk to Ganiyu', 'visitor'));
      }
      var withdrawBtn = document.getElementById('withdrawContextBtn');
      if (withdrawBtn) {
        withdrawBtn.addEventListener('click', () => this.withdrawSharedContext());
      }
      var returnAiBtn = document.getElementById('returnToAiBtn');
      if (returnAiBtn) {
        returnAiBtn.addEventListener('click', () => this.returnToAi());
      }

      var keepToggle = document.getElementById('keepChatToggle');
      var keepLabel = document.getElementById('keepChatLabel');
      if (keepToggle) {
        keepToggle.addEventListener('change', (e) => {
          this.keepChat = !!e.target.checked;
          if (keepLabel) {
            keepLabel.classList.toggle('is-active', this.keepChat);
            var keepIcon = keepLabel.querySelector('.material-symbols-outlined');
            if (keepIcon) keepIcon.textContent = this.keepChat ? 'bookmark_added' : 'bookmark';
          }
          localStorage.setItem('chat_keep', String(this.keepChat));
          if (!this.keepChat) {
            localStorage.removeItem('chat_conversation_id');
          } else if (this.conversationId) {
            localStorage.setItem('chat_conversation_id', this.conversationId);
          }
        });
      }

      this.input.addEventListener('input', () => {
        autoResizeTextarea(this.input, 40, 110);
        if (this.isOpen && this.socket && this.socket.connected && this.conversationId) {
          var hasText = Boolean(this.input.value && this.input.value.trim());
          clearTimeout(this._typingTimer);
          if (!hasText) {
            this.emitVisitorTyping(false);
            return;
          }
          var now = Date.now();
          if (now - this._lastTypingEmitAt > 1100) {
            this._lastTypingEmitAt = now;
            this.emitVisitorTyping(true);
          }
          this._typingTimer = setTimeout(() => {
            this.emitVisitorTyping(false);
          }, 1800);
        }
      });

      this.input.addEventListener('blur', () => {
        clearTimeout(this._typingTimer);
        this.emitVisitorTyping(false);
      });

      this.input.addEventListener('keydown', (e) => {
        if (e.key === 'Enter' && !e.shiftKey) {
          e.preventDefault();
          this.sendMessage();
        }
      });

      document.getElementById('chatSendForm').addEventListener('submit', (e) => {
        e.preventDefault();
        this.sendMessage();
      });

      document.getElementById('attachBtn').addEventListener('click', () => document.getElementById('chatFileInput').click());
      document.getElementById('chatFileInput').addEventListener('change', (e) => this.handleFiles(e.target.files));
      document.getElementById('clearUploads').addEventListener('click', () => this.clearUploads());
      document.getElementById('emojiBtn').addEventListener('click', (e) => {
        e.stopPropagation();
        this.showProperEmojiPicker();
      });

      document.getElementById('voiceBtn').addEventListener('click', () => this.startRecording());
      document.getElementById('voiceCancelBtn').addEventListener('click', () => this.cancelRecording());
      document.getElementById('voiceSendBtn').addEventListener('click', () => this.stopRecording());

      this.bindVoicePreviewControls();
      this.bindToolbarAndPanels();
      this.setupViewportSizing();

      if (window.GeeoohMarkdown && this.messagesContainer) {
        window.GeeoohMarkdown.wireInteractive(this.messagesContainer);
      }

      this.setupReadObserver();
      if (this.messagesContainer) {
        this.messagesContainer.addEventListener('scroll', () => {
          this.scanVisibleMessagesForRead();
        }, { passive: true });
      }
      document.addEventListener('click', (e) => {
        if (!e.target.closest('.chat-msg-actions-wrap')) {
          this.closeAllMessageMenus();
        }
      });

      window.addEventListener('online', () => {
        this.setConnectionState('connecting');
        var needsBootstrap = !this.conversationId || !this.guestToken || !this._backendReachable;
        if (needsBootstrap) {
          this._sessionReadyPromise = Promise.allSettled([
            this.loadPublicConfig(),
            this.bootstrapSession()
          ]).then(() => {
            this.initSocket();
            this.flushOfflineQueue();
          });
          return;
        }
        this.flushOfflineQueue();
        if (this.socket && !this.socket.connected) {
          this.socket.connect();
        } else {
          this.initSocket();
          this.syncMissedMessages();
        }
      });
      window.addEventListener('offline', () => {
        this.setConnectionState('offline');
      });

      document.addEventListener('visibilitychange', () => {
        this.emitVisitorFocus();
        if (this.canMarkVisibleRead()) {
          this.scanVisibleMessagesForRead();
          if (!this.socket || !this.socket.connected) {
            this.syncMissedMessages();
          }
        }
      });
      window.addEventListener('focus', () => {
        this.emitVisitorFocus();
        this.scanVisibleMessagesForRead();
      });
      window.addEventListener('blur', () => this.emitVisitorFocus());

      // Offline / degraded socket fallback poll: inactive whenever Socket.IO is connected
      setInterval(() => {
        if ((this.socket && this.socket.connected) || !navigator.onLine) return;
        this.syncMissedMessages();
      }, 15000);

      this.renderQuickActions();
      this._sessionReadyPromise = Promise.allSettled([
        this.loadPublicConfig(),
        this.bootstrapSession()
      ]).then(() => {
        this.initSocket();
      });
    }

    setupViewportSizing() {
      var self = this;
      function updateViewportHeight() {
        if (!self.window || !self.widget) return;
        var vv = window.visualViewport;
        var vvH = Math.round(vv ? vv.height : window.innerHeight);
        var vvTop = Math.max(0, Math.round(vv ? vv.offsetTop : 0));
        var layoutH = Math.round(window.innerHeight || document.documentElement.clientHeight || vvH);
        var vvBottom = Math.max(0, Math.round(layoutH - (vvTop + vvH)));
        var isMobile = window.innerWidth <= 768;
        var focusedInChat = Boolean(
          document.activeElement &&
          self.window.contains(document.activeElement) &&
          /^(INPUT|TEXTAREA|SELECT)$/i.test(document.activeElement.tagName || '')
        );
        var kbOpen = Boolean(self.isOpen && isMobile && ((layoutH - vvH > 120) || (focusedInChat && vvH < layoutH - 80)));
        var wasKb = self.window.classList.contains('chat-keyboard-open');

        self.window.style.setProperty('--chat-vvh', vvH + 'px');
        self.window.style.setProperty('--chat-vv-top', vvTop + 'px');
        self.window.style.setProperty('--chat-vv-bottom', vvBottom + 'px');
        self.widget.style.setProperty('--chat-vvh', vvH + 'px');
        self.widget.style.setProperty('--chat-vv-top', vvTop + 'px');
        self.widget.style.setProperty('--chat-vv-bottom', vvBottom + 'px');

        self.window.classList.toggle('chat-keyboard-open', kbOpen);
        self.widget.classList.toggle('has-chat-open', Boolean(self.isOpen));
        self.widget.classList.toggle('has-chat-keyboard', kbOpen);
        self.widget.classList.toggle('has-chat-maximized', Boolean(self.isOpen && self.isMaximized));

        if (kbOpen && !wasKb) {
          self.scrollToBottom();
        }
      }
      this._updateViewportSizing = updateViewportHeight;
      updateViewportHeight();
      if (window.visualViewport) {
        window.visualViewport.addEventListener('resize', updateViewportHeight);
        window.visualViewport.addEventListener('scroll', updateViewportHeight);
      }
      window.addEventListener('resize', updateViewportHeight);
      if (this.window) {
        this.window.addEventListener('focusin', () => setTimeout(updateViewportHeight, 60));
        this.window.addEventListener('focusout', () => setTimeout(updateViewportHeight, 120));
      }
    }

    setConnectionState(state) {
      if (!this.statusEl) return;
      this.statusEl.classList.remove('is-connecting', 'is-offline');

      if (state === 'ready') {
        var aiDisabled = this.publicConfig && this.publicConfig.features && this.publicConfig.features.textAi === false;
        this.statusEl.textContent = this.conversationStatus === 'human_active'
          ? 'Ganiyu Connected'
          : (aiDisabled ? 'Direct Chat Only' : 'AI Ready');
        if (this.connBanner) {
          this.connBanner.className = 'chat-conn-banner';
          this.connBanner.textContent = '';
        }
      } else if (state === 'unavailable') {
        this.statusEl.classList.add('is-offline');
        this.statusEl.textContent = 'AI Not Connected';
        if (this.connBanner) {
          this.connBanner.className = 'chat-conn-banner visible offline';
          this.connBanner.textContent = 'Could not reach the chat backend. Ensure the server is running and refresh.';
        }
      } else if (state === 'reconnecting' || state === 'connecting') {
        this.statusEl.classList.add('is-connecting');
        this.statusEl.textContent = state === 'reconnecting' ? 'Reconnecting...' : 'Connecting...';
        if (this.connBanner && state === 'reconnecting') {
          this.connBanner.className = 'chat-conn-banner visible';
          this.connBanner.textContent = 'Reconnecting to real-time chat... messages still send safely.';
        }
      } else if (state === 'offline') {
        this.statusEl.classList.add('is-offline');
        this.statusEl.textContent = 'Offline — will retry';
        if (this.connBanner) {
          this.connBanner.className = 'chat-conn-banner visible offline';
          this.connBanner.textContent = 'You appear offline. Sent messages will queue and retry when back online.';
        }
      }
    }

    updateModeBadge(status, consentMode) {
      this.conversationStatus = status || 'ai_active';
      if (typeof consentMode === 'string') {
        this.consentMode = consentMode;
      }
      if (this.modeBadgeEl) {
        if (this.conversationStatus === 'human_active') {
          this.modeBadgeEl.textContent = 'Human';
        } else if (this.conversationStatus === 'waiting' || this.conversationStatus === 'requested') {
          this.modeBadgeEl.textContent = 'Handoff';
        } else {
          this.modeBadgeEl.textContent = 'AI';
        }
      }
      this.syncPrivacyBars();
    }

    syncPrivacyBars() {
      var privText = document.getElementById('chatPrivacyText');
      var hoBar = document.getElementById('chatHandoverStatusBar');
      var hoText = document.getElementById('chatHandoverStatusText');
      var withdrawBtn = document.getElementById('withdrawContextBtn');
      var returnAiBtn = document.getElementById('returnToAiBtn');
      var isHandover = this.conversationStatus === 'waiting' || this.conversationStatus === 'human_active';
      var isSharedConsent = this.consentMode === 'full_history' || this.consentMode === 'selected_or_summary' || this.consentMode === 'summary_plus_latest';

      if (privText) {
        if (this.conversationStatus === 'human_active') {
          privText.textContent = 'Live two-way session with Ganiyu Usman (TLS encrypted in transit)';
        } else if (this.conversationStatus === 'waiting') {
          privText.textContent = this.consentMode === 'declined'
            ? 'Direct ping sent to Ganiyu · No AI history shared'
            : 'Direct handover active · Messages here go straight to Ganiyu';
        } else if (this.conversationStatus === 'returned_to_ai') {
          privText.textContent = 'Back with GEEOOH AI Assistant · Switch to Ganiyu anytime';
        } else {
          privText.textContent = 'Private AI session · Hidden from GEEOOH unless you choose to share';
        }
      }

      if (hoBar && hoText && withdrawBtn && returnAiBtn) {
        if (isHandover) {
          hoBar.style.display = 'flex';
          if (isSharedConsent) {
            hoText.textContent = this.consentMode === 'full_history'
              ? 'Full AI context shared with Ganiyu'
              : 'Selected context / summary shared with Ganiyu';
            withdrawBtn.style.display = '';
            withdrawBtn.disabled = false;
            withdrawBtn.textContent = 'Withdraw shared context';
          } else {
            hoText.textContent = this.conversationStatus === 'human_active'
              ? 'Connected directly with Ganiyu'
              : 'Direct handover active (no AI history shared)';
            withdrawBtn.style.display = 'none';
          }
          returnAiBtn.style.display = '';
          returnAiBtn.disabled = false;
          returnAiBtn.textContent = 'Return to AI Assistant';
          returnAiBtn.onclick = null;
        } else if (this.conversationStatus === 'returned_to_ai') {
          hoBar.style.display = 'flex';
          hoText.textContent = 'AI Assistant is active again.';
          withdrawBtn.style.display = isSharedConsent ? '' : 'none';
          withdrawBtn.disabled = false;
          returnAiBtn.style.display = '';
          returnAiBtn.disabled = false;
          returnAiBtn.textContent = 'Connect directly with Ganiyu';
          returnAiBtn.onclick = (e) => {
            e.preventDefault();
            e.stopImmediatePropagation();
            this.requestHumanHandover('Resumed direct support', 'visitor');
          };
        } else {
          hoBar.style.display = 'none';
        }
      }
    }

    getGuestHeaders() {
      var headers = { 'Content-Type': 'application/json' };
      if (this.guestToken) headers['x-guest-token'] = this.guestToken;
      if (this.guestId) headers['x-guest-id'] = this.guestId;
      return headers;
    }

    async bootstrapSession() {
      this.setConnectionState('connecting');
      var payload = {
        guestId: this.guestId || undefined,
        guestToken: this.guestToken || undefined,
        conversationId: this.keepChat ? (this.conversationId || undefined) : undefined,
        name: this.userName || undefined,
        pageUrl: window.location.href
      };

      try {
        var r = await fetch(this.apiBase + '/public/chat/session', {
          method: 'POST',
          headers: this.getGuestHeaders(),
          body: JSON.stringify(payload)
        });
        var d = await r.json();
        if (r.ok && d && d.success && d.conversationId) {
          this._backendReachable = true;
          this.guestId = d.guestId || this.guestId;
          this.guestToken = d.guestToken || this.guestToken;
          this.conversationId = d.conversationId;
          if (this.guestId) localStorage.setItem('geeooh_guest_id', this.guestId);
          if (this.guestToken) localStorage.setItem('geeooh_guest_token', this.guestToken);
          if (this.keepChat) {
            localStorage.setItem('chat_conversation_id', this.conversationId);
          }

          if (d.conversation) {
            this.updateModeBadge(d.conversation.status || 'ai_active', d.conversation.consentMode || 'none');
          }
          if (Array.isArray(d.quickActions) && d.quickActions.length) {
            this.quickActions = d.quickActions;
            this.renderQuickActions();
          }

          this.renderHistoryList(d.messages || []);
          this.setConnectionState(navigator.onLine ? 'ready' : 'offline');
          return;
        }
      } catch (e) {
        // Offline / backend unavailable fallback
      }

      this._backendReachable = false;
      if (!this.conversationId) {
        this.conversationId = 'conv_' + Date.now() + '_' + Math.random().toString(36).slice(2, 8);
        if (this.keepChat) localStorage.setItem('chat_conversation_id', this.conversationId);
      }
      this.renderHistoryList([]);
      this.setConnectionState(navigator.onLine ? 'unavailable' : 'offline');
    }

    async startNewChat() {
      this.renderedIds.clear();
      this.renderedClientIds.clear();
      this.sessionMessages = [];
      this.consentMode = 'none';
      this.messagesContainer.innerHTML = '<div class="chat-date-divider"><span>Starting fresh conversation...</span></div>';

      try {
        var r = await fetch(this.apiBase + '/public/chat/new', {
          method: 'POST',
          headers: this.getGuestHeaders(),
          body: JSON.stringify({
            guestId: this.guestId || undefined,
            guestToken: this.guestToken || undefined,
            name: this.userName || undefined,
            pageUrl: window.location.href
          })
        });
        var d = await r.json();
        if (d.success && d.conversationId) {
          this.guestId = d.guestId || this.guestId;
          this.guestToken = d.guestToken || this.guestToken;
          this.conversationId = d.conversationId;
          if (this.guestId) localStorage.setItem('geeooh_guest_id', this.guestId);
          if (this.guestToken) localStorage.setItem('geeooh_guest_token', this.guestToken);
          if (this.keepChat) localStorage.setItem('chat_conversation_id', this.conversationId);
          this.updateModeBadge(d.conversation?.status || 'ai_active', d.conversation?.consentMode || 'none');
          this.renderHistoryList(d.messages || []);
          this.renderQuickActions();
          if (this.socket && this.socket.connected) {
            this.socket.emit('user-join', {
              conversationId: this.conversationId,
              guestToken: this.guestToken,
              name: this.userName || 'Website Visitor'
            });
          }
          return;
        }
      } catch (e) {}

      this.conversationId = 'conv_' + Date.now() + '_' + Math.random().toString(36).slice(2, 8);
      if (this.keepChat) localStorage.setItem('chat_conversation_id', this.conversationId);
      this.updateModeBadge('ai_active', 'none');
      this.renderHistoryList([]);
      this.renderQuickActions();
    }

    renderHistoryList(messages) {
      this.renderedIds.clear();
      this.renderedClientIds.clear();
      this.sessionMessages = [];
      this.messagesContainer.innerHTML = '';

      if (!messages || !messages.length) {
        this.showWelcome();
        return;
      }

      var hasVisitorMessage = false;
      messages.forEach((m) => {
        var side = m.senderType === 'visitor' || m.type === 'visitor' ? 'user' : 'admin';
        if (side === 'user') hasVisitorMessage = true;
        this.renderMessage(m, side);
      });

      if (hasVisitorMessage && this.quickRepliesEl) {
        this.quickRepliesEl.style.display = 'none';
      }
      this.scrollToBottom();
    }

    showWelcome() {
      this.renderMessage({
        _id: 'welcome_local_' + this.conversationId,
        content: DEFAULT_WELCOME,
        sender: { name: 'GEEOOH Assistant' },
        senderType: 'ai',
        type: 'admin',
        createdAt: new Date().toISOString()
      }, 'admin');
    }

    renderQuickActions() {
      if (!this.quickRepliesEl) return;
      this.quickRepliesEl.style.display = 'flex';
      this.quickRepliesEl.innerHTML = this.quickActions
        .map((label) => '<button type="button" class="quick-reply-btn" data-quick="' + escapeHTML(label) + '">' + escapeHTML(label) + '</button>')
        .join('');

      var self = this;
      this.quickRepliesEl.querySelectorAll('.quick-reply-btn').forEach((btn) => {
        btn.addEventListener('click', function () {
          var text = this.getAttribute('data-quick');
          if (!text) return;
          if (text.toLowerCase() === 'talk to a human') {
            self.requestHumanHandover('Talk to a human quick action', 'visitor');
          } else {
            self.sendMessage(text);
          }
        });
      });
    }

    isProxiedStaticHost(originUrl) {
      try {
        var parsed = new URL(originUrl || window.location.origin, window.location.origin);
        return parsed.origin === window.location.origin && /(?:^|\.)netlify\.app$/i.test(parsed.hostname);
      } catch (_) {
        return false;
      }
    }

    async syncMissedMessages() {
      if (!this._backendReachable || !this.conversationId || !this.guestToken) return;
      if (/^conv_/.test(String(this.conversationId)) && !this.guestToken) return;
      try {
        var qs = 'conversationId=' + encodeURIComponent(this.conversationId);
        if (this._lastSyncedAt) {
          qs += '&after=' + encodeURIComponent(this._lastSyncedAt);
        }
        var r = await fetch(this.apiBase + '/public/chat/history?' + qs, {
          headers: this.getGuestHeaders(),
          cache: 'no-store'
        });
        if (r.status === 404 || r.status === 401) {
          try { localStorage.removeItem('chat_conversation_id'); } catch (_) {}
          this.conversationId = '';
          this._lastSyncedAt = null;
          if (!this._rebootstrappingSession) {
            this._rebootstrappingSession = true;
            await this.bootstrapSession().catch(() => {});
            this._rebootstrappingSession = false;
            if (this._backendReachable && (!this.socket || !this.socket.connected)) {
              this.initSocket();
            }
          }
          return;
        }
        if (!r.ok) return;
        var d = await r.json();
        if (!d || !d.success || !Array.isArray(d.messages)) return;
        if (d.conversation && d.conversation.status) {
          this.updateModeBadge(d.conversation.status, d.conversation.consentMode || 'none');
        }
        var added = 0;
        var deliveredBatch = [];
        d.messages.forEach((m) => {
          if (m.createdAt && (!this._lastSyncedAt || new Date(m.createdAt) > new Date(this._lastSyncedAt))) {
            this._lastSyncedAt = m.createdAt;
          }
          if (this.hasAlreadyRendered(m)) {
            this.syncExistingMessageDOM(m);
            return;
          }
          var side = (m.senderType === 'visitor' || m.type === 'visitor') ? 'user' : 'admin';
          this.renderMessage(m, side);
          added++;
          if (side === 'admin' && m._id && !m.delivered && String(m._id).indexOf('welcome_local_') !== 0) {
            deliveredBatch.push(String(m._id));
          }
          if (side === 'admin' && !this.canMarkVisibleRead()) {
            this.unreadCount++;
          }
        });
        if (deliveredBatch.length && this.socket && this.socket.connected) {
          this.socket.emit('message-delivered', {
            conversationId: this.conversationId,
            guestToken: this.guestToken,
            messageIds: deliveredBatch
          });
        }
        if (added > 0) {
          this.updateBadge();
          this.scrollToBottom();
          this.scanVisibleMessagesForRead();
        }
      } catch (_) {}
    }

    emitVisitorFocus() {
      if (!this.socket || !this.socket.connected || !this.conversationId) return;
      var tabVisible = typeof document === 'undefined' || document.visibilityState === 'visible';
      this.socket.emit('visitor:focus', {
        conversationId: this.conversationId,
        open: Boolean(this.isOpen),
        visible: Boolean(this.isOpen && tabVisible)
      });
    }

    initSocket() {
      if (typeof io === 'undefined') {
        if (!navigator.onLine) {
          this.setConnectionState('offline');
        } else {
          this.setConnectionState(this._backendReachable ? 'ready' : 'unavailable');
        }
        return;
      }

      if (!this._backendReachable && this.socketOrigin === window.location.origin) {
        this.setConnectionState(navigator.onLine ? 'unavailable' : 'offline');
        return;
      }

      if (this.socket) {
        try {
          this.socket.removeAllListeners();
          this.socket.disconnect();
        } catch (_) {}
        this.socket = null;
      }

      var hasConnectedOnce = false;
      var pollingOnly = this.isProxiedStaticHost(this.socketOrigin);
      this.socket = io(this.socketOrigin, {
        transports: pollingOnly ? ['polling'] : ['polling', 'websocket'],
        upgrade: !pollingOnly,
        reconnection: true,
        reconnectionAttempts: 12,
        reconnectionDelay: 1200,
        reconnectionDelayMax: 12000,
        randomizationFactor: 0.45
      });

      this.socket.on('connect', () => {
        this._backendReachable = true;
        this.setConnectionState('ready');
        this.socket.emit('user-join', {
          conversationId: this.conversationId,
          guestToken: this.guestToken,
          name: this.userName || 'Website Visitor'
        });
        this.emitVisitorFocus();
        this.flushOfflineQueue();
        if (hasConnectedOnce) {
          this.syncMissedMessages();
        }
        hasConnectedOnce = true;
      });

      this.socket.on('disconnect', () => {
        this.setConnectionState(navigator.onLine ? 'reconnecting' : 'offline');
      });

      this.socket.on('connect_error', (err) => {
        if (err && /websocket/i.test(String(err.message || err.description || ''))) {
          try {
            this.socket.io.opts.transports = ['polling'];
            this.socket.io.opts.upgrade = false;
          } catch (_) {}
        }
        this.setConnectionState(navigator.onLine ? (this._backendReachable ? 'reconnecting' : 'unavailable') : 'offline');
      });

      if (this.socket.io && typeof this.socket.io.on === 'function') {
        this.socket.io.on('reconnect_failed', () => {
          if (!navigator.onLine) {
            this.setConnectionState('offline');
          } else {
            this.setConnectionState(this._backendReachable ? 'ready' : 'unavailable');
          }
        });
      }

      this.socket.on('chat:session', (data) => {
        if (data && data.conversation && data.conversation.status) {
          this.updateModeBadge(data.conversation.status, data.conversation.consentMode);
          this.setConnectionState('ready');
        }
      });

      this.socket.on('typing', (data) => {
        if (!data || data.conversationId !== this.conversationId) return;
        if (data.senderType !== 'admin' && data.senderType !== 'ai') return;
        if (data.isTyping === false) {
          this.hideTyping();
        } else {
          var label = data.senderType === 'ai'
            ? (data.name || 'GEEOOH Assistant') + ' is thinking...'
            : (data.name || 'Ganiyu Usman') + ' is typing...';
          this.showTyping(label);
        }
      });

      this.socket.on('chat:ai-error', (data) => {
        if (data && data.conversationId && data.conversationId !== this.conversationId) return;
        this.hideTyping();
        this.renderSystemNotice(
          (data && data.message) || "GEEOOH Assistant couldn't reach the AI service right now. You can try again or talk to a human."
        );
        if (this.conversationStatus === 'ai_active' || this.conversationStatus === 'returned_to_ai') {
          this.renderHandoverInlineCTA();
        }
      });

      this.socket.on('chat:ai-stream', (data) => {
        if (!data || (data.conversationId && data.conversationId !== this.conversationId)) return;
        this.handleAiStreamEvent(data);
      });

      this.socket.on('chat:suggest-handover', (data) => {
        if (data && data.conversationId && data.conversationId !== this.conversationId) return;
        if (this.conversationStatus === 'ai_active' || this.conversationStatus === 'returned_to_ai') {
          this.renderHandoverInlineCTA();
        }
      });

      this.socket.on('new-message', (msg) => {
        if (!msg || msg.conversationId !== this.conversationId) return;
        if (msg.createdAt && (!this._lastSyncedAt || new Date(msg.createdAt) > new Date(this._lastSyncedAt))) {
          this._lastSyncedAt = msg.createdAt;
        }
        var side = (msg.senderType === 'visitor' || msg.type === 'visitor') ? 'user' : 'admin';
        if (side === 'admin') {
          this.hideTyping();
        }
        var streamId = msg.metadata && msg.metadata.streamId;
        if (streamId && this.finalizeStreamBubble(streamId, msg)) {
          if (side === 'admin' && this.socket && this.socket.connected && msg._id) {
            this.socket.emit('message-delivered', {
              conversationId: this.conversationId,
              guestToken: this.guestToken,
              messageIds: [msg._id]
            });
          }
          this.scanVisibleMessagesForRead();
          return;
        }
        if (this.hasAlreadyRendered(msg)) {
          this.syncExistingMessageDOM(msg);
          return;
        }
        this.renderMessage(msg, side);
        if (side === 'admin') {
          if (this.socket && this.socket.connected && msg._id && String(msg._id).indexOf('welcome_local_') !== 0) {
            this.socket.emit('message-delivered', {
              conversationId: this.conversationId,
              guestToken: this.guestToken,
              messageId: msg._id,
              messageIds: [msg._id],
              clientMessageId: msg.clientMessageId
            });
          }
          if (!this.canMarkVisibleRead()) {
            this.unreadCount++;
            this.updateBadge();
          } else {
            this.scanVisibleMessagesForRead();
          }
        }
      });

      this.socket.on('admin-reply', (msg) => {
        if (!msg || msg.conversationId !== this.conversationId) return;
        if (msg.createdAt && (!this._lastSyncedAt || new Date(msg.createdAt) > new Date(this._lastSyncedAt))) {
          this._lastSyncedAt = msg.createdAt;
        }
        this.hideTyping();
        if (this.hasAlreadyRendered(msg)) {
          this.syncExistingMessageDOM(msg);
          return;
        }
        this.renderMessage(msg, 'admin');
        if (this.socket && this.socket.connected && msg._id) {
          this.socket.emit('message-delivered', {
            conversationId: this.conversationId,
            guestToken: this.guestToken,
            messageId: msg._id,
            messageIds: [msg._id],
            clientMessageId: msg.clientMessageId
          });
        }
        if (!this.canMarkVisibleRead()) {
          this.unreadCount++;
          this.updateBadge();
        } else {
          this.scanVisibleMessagesForRead();
        }
      });

      this.socket.on('message-status', (data) => {
        if (!data) return;
        var ids = Array.isArray(data.messageIds) ? data.messageIds : [];
        if (data.messageId && ids.indexOf(data.messageId) === -1) ids.push(data.messageId);
        if (data.clientMessageId && ids.indexOf(data.clientMessageId) === -1) ids.push(data.clientMessageId);

        if (ids.length) {
          ids.forEach((id) => {
            var el = document.getElementById('msg-' + id);
            if (!el) return;
            if (data.status === 'read' || data.status === 'read-all') this.markNodeRead(el);
            else if (data.status === 'delivered' || data.status === 'delivered-all') this.markNodeDelivered(el);
            else if (data.status === 'sent') this.markNodeSent(el);
          });
          return;
        }
        if (data.status === 'delivered-all') {
          this.messagesContainer.querySelectorAll('.chat-message.user').forEach((node) => {
            var s = node.querySelector('.msg-status');
            if (s && !s.classList.contains('read') && !s.classList.contains('pending') && !s.classList.contains('failed')) {
              this.markNodeDelivered(node);
            }
          });
        }
        if (data.status === 'read-all') {
          this.messagesContainer.querySelectorAll('.chat-message.user').forEach((node) => {
            var s = node.querySelector('.msg-status');
            if (s && !s.classList.contains('pending') && !s.classList.contains('failed')) {
              this.markNodeRead(node);
            }
          });
        }
      });

      this.socket.on('message-updated', (payload) => {
        if (!payload || payload.conversationId !== this.conversationId || !payload.message) return;
        this.applyRemoteMessageUpdate(payload.message);
      });

      this.socket.on('message-deleted', (payload) => {
        if (!payload || payload.conversationId !== this.conversationId) return;
        this.applyRemoteMessageDelete(payload);
      });
    }

    hasAlreadyRendered(msg) {
      if (!msg) return false;
      if (msg._id && this.renderedIds.has(String(msg._id))) return true;
      if (msg.clientMessageId && this.renderedClientIds.has(String(msg.clientMessageId))) return true;
      return false;
    }

    syncExistingMessageDOM(msg) {
      if (!msg) return;
      var existing = this.sessionMessages.find((x) => {
        return (x._id && msg._id && String(x._id) === String(msg._id)) ||
          (x.clientMessageId && msg.clientMessageId && String(x.clientMessageId) === String(msg.clientMessageId));
      });
      if (existing) Object.assign(existing, msg, { pending: false, failed: false });
      var node = (msg.clientMessageId && document.getElementById('msg-' + msg.clientMessageId)) ||
        (msg._id && document.getElementById('msg-' + msg._id));
      if (node) {
        if (msg._id) {
          node.id = 'msg-' + msg._id;
          node.dataset.msgId = String(msg._id);
          this.renderedIds.add(String(msg._id));
        }
        if (msg.deletedForEveryone) {
          this.applyRemoteMessageDelete({ messageId: msg._id, message: msg });
        } else if (msg.editedAt) {
          this.applyRemoteMessageUpdate(msg);
        } else if (msg.type === 'visitor' || msg.senderType === 'visitor') {
          this.ensureVisitorMessageActions(node, existing || msg);
        }
        if (msg.read) this.markNodeRead(node);
        else if (msg.delivered) this.markNodeDelivered(node);
        else this.markNodeSent(node);
      }
    }

    toggleChat() {
      this.isOpen ? this.closeChat() : this.openChat();
    }

    openChat(prefillText) {
      if (window.innerWidth <= 768) {
        var nav = document.getElementById('navbar');
        var burger = document.getElementById('hamburgerBtn');
        var overlay = document.getElementById('overlay');
        if (nav && nav.classList.contains('open')) nav.classList.remove('open');
        if (burger && burger.classList.contains('active')) {
          burger.classList.remove('active');
          burger.setAttribute('aria-expanded', 'false');
        }
        if (overlay && overlay.classList.contains('active')) overlay.classList.remove('active');
        document.body.classList.remove('menu-open');
      }
      this.window.classList.add('open');
      this.isOpen = true;
      this.unreadCount = 0;
      this.updateBadge();
      if (typeof this._updateViewportSizing === 'function') this._updateViewportSizing();
      if (typeof prefillText === 'string' && prefillText.trim()) {
        this.input.value = prefillText;
        autoResizeTextarea(this.input, 40, 110);
      }
      if (window.innerWidth > 768) {
        setTimeout(() => this.input && this.input.focus(), 250);
      }
      this.scrollToBottom();
      this.emitVisitorFocus();
      setTimeout(() => this.scanVisibleMessagesForRead(), 100);
    }

    closeChat() {
      this.window.classList.remove('open', 'chat-keyboard-open');
      this.isOpen = false;
      this.emitVisitorFocus();
      if (this.isMaximized) this.toggleMaximize();
      if (typeof this._updateViewportSizing === 'function') this._updateViewportSizing();
    }

    toggleMaximize() {
      this.isMaximized = !this.isMaximized;
      this.window.classList.toggle('maximized', this.isMaximized);
      if (typeof this._updateViewportSizing === 'function') this._updateViewportSizing();
      var maxBtn = document.getElementById('maximizeBtn');
      if (maxBtn) {
        var icon = maxBtn.querySelector('.material-symbols-outlined');
        if (icon) icon.textContent = this.isMaximized ? 'close_fullscreen' : 'open_in_full';
        maxBtn.setAttribute('title', this.isMaximized ? 'Restore size' : 'Expand chat');
        maxBtn.setAttribute('aria-label', this.isMaximized ? 'Restore chat size' : 'Expand chat');
        maxBtn.setAttribute('aria-pressed', String(this.isMaximized));
      }
      this.scrollToBottom();
    }

    async sendMessage(forcedContent) {
      var content = typeof forcedContent === 'string' ? forcedContent.trim() : this.input.value.trim();
      if (!content && !this.uploadedFiles.length) return;

      if (this._sessionReadyPromise) {
        try { await this._sessionReadyPromise; } catch (e) {}
      }

      if (this.quickRepliesEl) {
        this.quickRepliesEl.style.display = 'none';
      }

      clearTimeout(this._typingTimer);
      this.emitVisitorTyping(false);

      var payloads = [];
      if (this.uploadedFiles.length > 0 && typeof forcedContent !== 'string') {
        this.uploadedFiles.forEach((f, idx) => payloads.push({
          fileUrl: f.url,
          fileName: f.name,
          mimeType: f.type || f.mimeType || '',
          content: idx === 0 ? content : ''
        }));
      } else {
        payloads.push({ content: content });
      }

      if (typeof forcedContent !== 'string') {
        this.input.value = '';
        this.input.style.height = '40px';
        this.clearUploads();
      }

      payloads.forEach((item) => {
        var clientMessageId = 'cmsg_' + Date.now() + '_' + Math.random().toString(36).slice(2, 8);
        var msg = {
          _id: clientMessageId,
          clientMessageId: clientMessageId,
          conversationId: this.conversationId,
          guestToken: this.guestToken,
          sender: { name: this.userName || 'Website Visitor' },
          senderType: 'visitor',
          content: item.content,
          fileUrl: item.fileUrl,
          fileName: item.fileName,
          mimeType: item.mimeType || '',
          preferredLanguage: this.preferredLanguage || 'auto',
          type: 'visitor',
          createdAt: new Date().toISOString(),
          pending: true
        };

        this.renderMessage(msg, 'user');
        if (this.conversationStatus === 'ai_active' || this.conversationStatus === 'returned_to_ai') {
          this.showTyping('GEEOOH Assistant is thinking...');
        }
        this.transmitMessage(msg);
      });

      this.scrollToBottom();
    }

    transmitMessage(msg) {
      var self = this;
      var clientMessageId = msg.clientMessageId || msg._id;
      var settled = false;

      function onSuccess(serverMessage, serverId) {
        if (settled) return;
        settled = true;
        var resolvedId = serverId || (serverMessage && serverMessage._id);
        var localEntry = self.sessionMessages.find((x) => {
          return (x.clientMessageId && x.clientMessageId === clientMessageId) ||
            (resolvedId && x._id && String(x._id) === String(resolvedId));
        });
        if (localEntry && serverMessage) {
          Object.assign(localEntry, serverMessage, { pending: false, failed: false });
        } else if (localEntry && resolvedId) {
          localEntry._id = resolvedId;
          localEntry.pending = false;
        }
        var node = document.getElementById('msg-' + clientMessageId);
        if (node) {
          if (resolvedId) {
            node.id = 'msg-' + resolvedId;
            node.dataset.msgId = String(resolvedId);
            self.renderedIds.add(String(resolvedId));
          }
          self.ensureVisitorMessageActions(node, localEntry || Object.assign({}, msg, serverMessage || {}, { _id: resolvedId, pending: false }));
          if (serverMessage && serverMessage.read) {
            self.markNodeRead(node);
          } else if (serverMessage && serverMessage.delivered) {
            self.markNodeDelivered(node);
          } else {
            self.markNodeSent(node);
          }
        }
      }

      function onFailure() {
        if (settled) return;
        settled = true;
        var node = document.getElementById('msg-' + clientMessageId);
        if (node) {
          self.markNodeFailed(node, msg);
        }
        if (!navigator.onLine) {
          self.offlineQueue.push(msg);
        }
      }

      if (this.socket && this.socket.connected) {
        this.socket.emit('send-message', msg, (response) => {
          if (response && (response.ok || response.success)) {
            onSuccess(response.message, response.messageId);
          } else {
            self.sendViaRest(msg).then(onSuccess).catch(onFailure);
          }
        });

        setTimeout(() => {
          if (!settled) {
            self.sendViaRest(msg).then(onSuccess).catch(onFailure);
          }
        }, 2500);
      } else {
        this.sendViaRest(msg).then(onSuccess).catch(onFailure);
      }
    }

    async sendViaRest(msg) {
      var r = await fetch(this.apiBase + '/public/chat/messages', {
        method: 'POST',
        headers: this.getGuestHeaders(),
        body: JSON.stringify({
          conversationId: msg.conversationId,
          clientMessageId: msg.clientMessageId,
          sender: msg.sender,
          content: msg.content,
          fileUrl: msg.fileUrl,
          fileName: msg.fileName,
          mimeType: msg.mimeType || undefined,
          preferredLanguage: msg.preferredLanguage || this.preferredLanguage || 'auto'
        })
      });
      if (!r.ok) {
        throw new Error('HTTP ' + r.status);
      }
      var d = await r.json();
      if (!d.success || !d.message) {
        throw new Error(d.message || 'Send failed');
      }
      if (d.aiMessage && !this.hasAlreadyRendered(d.aiMessage)) {
        this.hideTyping();
        this.renderMessage(d.aiMessage, 'admin');
      } else if (d.aiError && (!this.socket || !this.socket.connected)) {
        this.hideTyping();
        this.renderSystemNotice("GEEOOH Assistant couldn't reach the AI service right now. Please try again or reach out to Ganiyu directly.");
      }
      if (d.suggestHandover && (this.conversationStatus === 'ai_active' || this.conversationStatus === 'returned_to_ai')) {
        this.renderHandoverInlineCTA();
      }
      return d.message;
    }

    async requestHumanHandover(reason, requestedBy) {
      if (this._sessionReadyPromise) {
        try { await this._sessionReadyPromise; } catch (e) {}
      }
      if (!this.isOpen) this.openChat();

      if (this.conversationStatus === 'human_active') {
        this.renderSystemNotice('Ganiyu is already connected to this chat. Feel free to send your message below.');
        return;
      }
      if (this.conversationStatus === 'waiting') {
        this.renderSystemNotice('Ganiyu has already been notified and will reply here shortly.');
        return;
      }

      try {
        var r = await fetch(this.apiBase + '/public/chat/handover', {
          method: 'POST',
          headers: this.getGuestHeaders(),
          body: JSON.stringify({
            conversationId: this.conversationId,
            reason: reason || '',
            requestedBy: requestedBy || 'visitor'
          })
        });
        var d = await r.json();
        if (d.conversation && d.conversation.status) {
          this.updateModeBadge(d.conversation.status);
        }
      } catch (e) {}

      this.renderHandoverConsentCard(reason || '');
    }

    renderHandoverInlineCTA() {
      if (!this.messagesContainer || document.getElementById('__handoverConsentCard')) return;
      var lastEl = this.messagesContainer.lastElementChild;
      if (lastEl && lastEl.classList && lastEl.classList.contains('chat-handover-inline-cta')) {
        return;
      }
      this.messagesContainer.querySelectorAll('.chat-handover-inline-cta').forEach((oldBtn) => oldBtn.remove());
      var btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'chat-handover-inline-cta';
      btn.innerHTML = '<span class="material-symbols-outlined" style="font-size:15px;">support_agent</span> Connect directly with Ganiyu';
      btn.addEventListener('click', () => {
        btn.remove();
        this.requestHumanHandover('Visitor clicked Connect directly with Ganiyu', 'ai_suggestion');
      });
      this.messagesContainer.appendChild(btn);
      this.scrollToBottom();
    }

    renderHandoverConsentCard(reason) {
      var existing = document.getElementById('__handoverConsentCard');
      if (existing) existing.remove();
      if (!this.messagesContainer) return;
      if (this.quickRepliesEl) this.quickRepliesEl.style.display = 'none';

      var selectable = (this.sessionMessages || []).filter((m) => {
        return m && m.senderType !== 'system' && String(m._id || '').indexOf('welcome_local_') !== 0 && (m.content || m.fileUrl);
      });
      var defaultSummary = selectable.length
        ? selectable.filter((m) => m.senderType === 'visitor' || m.type === 'visitor').slice(-2).map((m) => m.content || m.fileName || '').filter(Boolean).join(' · ').slice(0, 260)
        : '';

      var pickerItemsHTML = selectable.slice(-14).map((m, idx) => {
        var idVal = String(m._id || m.clientMessageId || ('idx_' + idx));
        var label = (m.senderType === 'visitor' || m.type === 'visitor') ? 'You' : (m.senderType === 'ai' ? 'AI' : 'Ganiyu');
        var preview = String(m.content || (m.fileName ? 'Attachment: ' + m.fileName : '')).replace(/\s+/g, ' ').slice(0, 90);
        return (
          '<label class="chat-msg-pick-item">' +
            '<input type="checkbox" class="__hoMsgCb" value="' + escapeHTML(idVal) + '" checked />' +
            '<span><strong>' + escapeHTML(label) + ':</strong> ' + escapeHTML(preview) + '</span>' +
          '</label>'
        );
      }).join('');

      var card = document.createElement('div');
      card.className = 'chat-handover-card';
      card.id = '__handoverConsentCard';
      card.innerHTML =
        '<div class="chat-handover-head">' +
          '<div>' +
            '<h5 class="chat-handover-title">Connect directly with Ganiyu on live chat</h5>' +
            '<p class="chat-handover-sub">Ganiyu receives an important priority alert right away. Choose how much context to share so you don\'t have to repeat yourself:</p>' +
          '</div>' +
          '<button type="button" class="chat-handover-close" aria-label="Cancel handover">✕</button>' +
        '</div>' +
        '<div class="chat-handover-fields">' +
          '<input type="text" class="chat-handover-input" id="__hoName" placeholder="Your name (optional)" value="' + escapeHTML(this.userName || '') + '" />' +
          '<input type="text" class="chat-handover-input" id="__hoContact" placeholder="Email or WhatsApp (optional)" />' +
        '</div>' +
        '<div class="chat-consent-options" id="__hoOptionsBox">' +
          '<button type="button" class="chat-consent-btn is-primary" data-consent="full_history">' +
            '<strong>Share full conversation</strong>' +
            '<small>Ganiyu sees your messages so you do not have to repeat yourself.</small>' +
          '</button>' +
          '<button type="button" class="chat-consent-btn" id="__hoSelectModeBtn">' +
            '<strong>Select messages or edit summary</strong>' +
            '<small>Choose specific messages and/or write your own short summary before sending.</small>' +
          '</button>' +
          '<button type="button" class="chat-consent-btn" data-consent="declined">' +
            '<strong>Don\'t share anything</strong>' +
            '<small>Notify Ganiyu that you want to talk live, without sharing any AI chat history.</small>' +
          '</button>' +
        '</div>' +
        '<div class="chat-msg-picker" id="__hoPickerPanel" style="display:none;">' +
          '<div style="font-size:0.74rem;font-weight:700;color:var(--chat-text);">Select messages to include:</div>' +
          '<div class="chat-msg-picker-list">' + (pickerItemsHTML || '<div style="font-size:0.72rem;opacity:0.75;">No prior messages yet — write a summary below.</div>') + '</div>' +
          '<label style="font-size:0.72rem;font-weight:600;color:var(--chat-text-secondary);" for="__hoCustomSummary">Editable summary for GEEOOH:</label>' +
          '<textarea class="chat-ai-transcript" id="__hoCustomSummary" rows="2" placeholder="Optional short summary of what you\'d like help with...">' + escapeHTML(defaultSummary) + '</textarea>' +
          '<div class="chat-msg-picker-actions">' +
            '<button type="button" class="chat-withdraw-btn" id="__hoPickerBack">Back</button>' +
            '<button type="button" class="chat-handover-inline-cta" id="__hoPickerSend">Share selected & notify GEEOOH</button>' +
          '</div>' +
        '</div>';

      card.querySelector('.chat-handover-close').addEventListener('click', () => {
        card.remove();
      });

      var self = this;
      async function submitConsentChoice(mode, triggerBtn, selectedMessageIds, customSummary) {
        var nameVal = (card.querySelector('#__hoName').value || '').trim();
        var contactVal = (card.querySelector('#__hoContact').value || '').trim();
        card.querySelectorAll('button').forEach((b) => { b.disabled = true; });
        if (triggerBtn && triggerBtn.querySelector('strong')) {
          triggerBtn.querySelector('strong').textContent = 'Notifying Ganiyu...';
        } else if (triggerBtn) {
          triggerBtn.textContent = 'Notifying Ganiyu...';
        }

        var visitorContact = {};
        if (contactVal) {
          if (contactVal.indexOf('@') !== -1) {
            visitorContact.email = contactVal;
            visitorContact.preferredMethod = 'email';
          } else {
            visitorContact.phone = contactVal;
            visitorContact.preferredMethod = 'whatsapp';
          }
        }
        if (nameVal) {
          self.userName = nameVal;
          localStorage.setItem('chat_user_name', nameVal);
        }

        try {
          var r = await fetch(self.apiBase + '/public/chat/handover/consent', {
            method: 'POST',
            headers: self.getGuestHeaders(),
            body: JSON.stringify({
              conversationId: self.conversationId,
              consentMode: mode,
              visitorName: nameVal || undefined,
              visitorContact,
              reason: reason || undefined,
              selectedMessageIds: Array.isArray(selectedMessageIds) ? selectedMessageIds : undefined,
              customSummary: customSummary || undefined
            })
          });
          var d = await r.json();
          if (!r.ok || !d.success) throw new Error(d.message || 'Handover failed');

          card.remove();
          if (d.conversation) {
            self.updateModeBadge(d.conversation.status || 'waiting', d.conversation.consentMode || mode);
          }
          if (d.systemMessage && !self.hasAlreadyRendered(d.systemMessage)) {
            self.renderMessage(d.systemMessage, 'system');
          }
          if (mode !== 'declined') {
            self.renderWhatsappContinuationOffer();
          }
        } catch (err) {
          card.querySelectorAll('button').forEach((b) => { b.disabled = false; });
          self.showError('Could not complete handover request. Please try again.');
        }
      }

      card.querySelectorAll('[data-consent]').forEach((btn) => {
        btn.addEventListener('click', function () {
          var mode = this.getAttribute('data-consent');
          submitConsentChoice(mode, this);
        });
      });

      var optionsBox = card.querySelector('#__hoOptionsBox');
      var pickerPanel = card.querySelector('#__hoPickerPanel');
      var selectModeBtn = card.querySelector('#__hoSelectModeBtn');
      var pickerBackBtn = card.querySelector('#__hoPickerBack');
      var pickerSendBtn = card.querySelector('#__hoPickerSend');

      if (selectModeBtn && optionsBox && pickerPanel) {
        selectModeBtn.addEventListener('click', () => {
          optionsBox.style.display = 'none';
          pickerPanel.style.display = 'flex';
        });
      }
      if (pickerBackBtn && optionsBox && pickerPanel) {
        pickerBackBtn.addEventListener('click', () => {
          pickerPanel.style.display = 'none';
          optionsBox.style.display = 'flex';
        });
      }
      if (pickerSendBtn) {
        pickerSendBtn.addEventListener('click', () => {
          var pickedIds = Array.from(card.querySelectorAll('.__hoMsgCb:checked')).map((cb) => cb.value);
          var summaryVal = (card.querySelector('#__hoCustomSummary').value || '').trim();
          submitConsentChoice('selected_or_summary', pickerSendBtn, pickedIds, summaryVal);
        });
      }

      this.messagesContainer.appendChild(card);
      this.scrollToBottom();
    }

    async withdrawSharedContext() {
      var btn = document.getElementById('withdrawContextBtn');
      if (btn) {
        btn.disabled = true;
        btn.textContent = 'Withdrawing...';
      }
      try {
        var r = await fetch(this.apiBase + '/public/chat/handover/withdraw', {
          method: 'POST',
          headers: this.getGuestHeaders(),
          body: JSON.stringify({ conversationId: this.conversationId })
        });
        var d = await r.json();
        if (!r.ok || !d.success) throw new Error(d.message || 'Withdraw failed');
        this.updateModeBadge(this.conversationStatus, 'declined');
        if (d.systemMessage && !this.hasAlreadyRendered(d.systemMessage)) {
          this.renderMessage(d.systemMessage, 'system');
        }
        this.showInfo('Shared AI context withdrawn from GEEOOH.');
      } catch (err) {
        if (btn) {
          btn.disabled = false;
          btn.textContent = 'Withdraw shared context';
        }
        this.showError(err.message || 'Could not withdraw shared context.');
      }
    }

    async returnToAi() {
      var btn = document.getElementById('returnToAiBtn');
      if (btn) {
        btn.disabled = true;
        btn.textContent = 'Switching to AI...';
      }
      try {
        var r = await fetch(this.apiBase + '/public/chat/return-to-ai', {
          method: 'POST',
          headers: this.getGuestHeaders(),
          body: JSON.stringify({ conversationId: this.conversationId })
        });
        var d = await r.json();
        if (!r.ok || !d.success) throw new Error(d.message || 'Could not switch back to AI');
        this.updateModeBadge((d.conversation && d.conversation.status) || 'returned_to_ai', d.conversation && d.conversation.consentMode);
        if (d.systemMessage && !this.hasAlreadyRendered(d.systemMessage)) {
          this.renderMessage(d.systemMessage, 'system');
        }
        this.showInfo('Switched back to GEEOOH AI Assistant.');
      } catch (err) {
        if (btn) {
          btn.disabled = false;
          btn.textContent = 'Return to AI Assistant';
        }
        this.showError(err.message || 'Could not switch back to AI.');
      }
    }

    renderWhatsappContinuationOffer() {
      if (!this.messagesContainer || document.getElementById('__waContinueOffer')) return;
      var wrap = document.createElement('div');
      wrap.id = '__waContinueOffer';
      wrap.className = 'chat-handover-card';
      wrap.innerHTML =
        '<div class="chat-handover-head">' +
          '<div>' +
            '<h5 class="chat-handover-title">Prefer continuing on WhatsApp?</h5>' +
            '<p class="chat-handover-sub">Optional: generate a 15-minute verification code to link your WhatsApp to this exact thread.</p>' +
          '</div>' +
          '<button type="button" class="chat-handover-close" aria-label="Dismiss">✕</button>' +
        '</div>' +
        '<div id="__waOfferBody">' +
          '<button type="button" class="chat-handover-inline-cta" id="__waGenerateLinkBtn">' +
            '<span class="material-symbols-outlined" style="font-size:15px;">chat</span> Continue on WhatsApp' +
          '</button>' +
        '</div>';

      wrap.querySelector('.chat-handover-close').addEventListener('click', () => wrap.remove());
      var genBtn = wrap.querySelector('#__waGenerateLinkBtn');
      var offerBody = wrap.querySelector('#__waOfferBody');

      genBtn.addEventListener('click', async () => {
        genBtn.disabled = true;
        genBtn.textContent = 'Generating verification link...';
        try {
          var r = await fetch(this.apiBase + '/public/chat/whatsapp/link', {
            method: 'POST',
            headers: this.getGuestHeaders(),
            body: JSON.stringify({ conversationId: this.conversationId })
          });
          var d = await r.json();
          if (!r.ok || !d.success || !d.linkCode) throw new Error(d.message || 'Unable to generate link');

          var linkHtml = '<p class="chat-handover-sub" style="margin-bottom:8px;">Verification code: <strong>' + escapeHTML(d.linkCode) + '</strong> (valid 15 min).</p>';
          if (d.waUrl) {
            linkHtml += '<a href="' + escapeHTML(d.waUrl) + '" target="_blank" rel="noopener noreferrer" class="chat-handover-inline-cta" style="text-decoration:none;">Open WhatsApp with Code ↗</a>';
          }
          offerBody.innerHTML = linkHtml;
        } catch (err) {
          genBtn.disabled = false;
          genBtn.textContent = 'Continue on WhatsApp';
          this.showError('Could not generate WhatsApp link right now.');
        }
      });

      this.messagesContainer.appendChild(wrap);
      this.scrollToBottom();
    }

    showTyping(label) {
      var box = document.getElementById('chatTyping');
      var txt = document.getElementById('chatTypingText');
      if (!box) return;
      if (txt && label) txt.textContent = label;
      box.style.display = 'flex';
      this.scrollToBottom();
      clearTimeout(this._aiTypingTimeout);
      this._aiTypingTimeout = setTimeout(() => this.hideTyping(), 25000);
    }

    hideTyping() {
      var box = document.getElementById('chatTyping');
      if (box) box.style.display = 'none';
      clearTimeout(this._aiTypingTimeout);
    }

    renderSystemNotice(text) {
      if (!text || !this.messagesContainer) return;
      var cleanText = (window.GeeoohMarkdown && typeof window.GeeoohMarkdown.stripStrayHtmlOutsideCode === 'function')
        ? window.GeeoohMarkdown.stripStrayHtmlOutsideCode(text)
        : String(text);
      var sysEl = document.createElement('div');
      sysEl.className = 'chat-system-notice';
      sysEl.textContent = cleanText;
      this.messagesContainer.appendChild(sysEl);
      this.scrollToBottom();
    }

    flushOfflineQueue() {
      if (!this.offlineQueue.length) return;
      var pending = this.offlineQueue.splice(0, this.offlineQueue.length);
      pending.forEach((msg) => {
        var node = document.getElementById('msg-' + msg.clientMessageId);
        if (node) {
          var s = node.querySelector('.msg-status');
          if (s) {
            s.className = 'msg-status pending';
            s.innerHTML = renderTickSVG('pending');
          }
          var retryBtn = node.querySelector('.chat-msg-retry');
          if (retryBtn) retryBtn.remove();
        }
        this.transmitMessage(msg);
      });
    }

    markNodeSent(node) {
      var s = node.querySelector('.msg-status');
      if (s && !s.classList.contains('read') && !s.classList.contains('delivered')) {
        s.className = 'msg-status sent';
        s.title = 'Sent';
        s.innerHTML = renderTickSVG('sent');
        s.style.color = '';
        s.style.opacity = '';
      }
      var retryBtn = node.querySelector('.chat-msg-retry');
      if (retryBtn) retryBtn.remove();
    }

    markNodeDelivered(node) {
      var s = node.querySelector('.msg-status');
      if (s && !s.classList.contains('read')) {
        s.className = 'msg-status delivered';
        s.title = 'Delivered';
        s.innerHTML = renderTickSVG('delivered');
        s.style.color = '';
        s.style.opacity = '';
      }
      var retryBtn = node.querySelector('.chat-msg-retry');
      if (retryBtn) retryBtn.remove();
    }

    markNodeRead(node) {
      var s = node.querySelector('.msg-status');
      if (s) {
        s.className = 'msg-status read';
        s.title = 'Read';
        s.innerHTML = renderTickSVG('read');
        s.style.color = '';
        s.style.opacity = '';
      }
      var retryBtn = node.querySelector('.chat-msg-retry');
      if (retryBtn) retryBtn.remove();
    }

    markNodeFailed(node, msg) {
      var s = node.querySelector('.msg-status');
      if (s) {
        s.className = 'msg-status failed';
        s.title = 'Failed to send';
        s.innerHTML = renderTickSVG('failed');
        s.style.color = '#ef4444';
        s.style.opacity = '1';
      }
      var timeEl = node.querySelector('.message-time');
      if (timeEl && !timeEl.querySelector('.chat-msg-retry')) {
        var retry = document.createElement('button');
        retry.type = 'button';
        retry.className = 'chat-msg-retry';
        retry.textContent = 'Retry';
        retry.addEventListener('click', () => {
          retry.remove();
          if (s) {
            s.className = 'msg-status pending';
            s.title = 'Sending…';
            s.innerHTML = renderTickSVG('pending');
            s.style.color = '';
          }
          this.transmitMessage(msg);
        });
        timeEl.appendChild(retry);
      }
    }

    showProperEmojiPicker() {
      var existing = document.querySelector('.proper-emoji-picker');
      if (existing) {
        existing.remove();
        return;
      }

      var picker = document.createElement('div');
      picker.className = 'proper-emoji-picker';

      var categoriesHTML = Object.keys(EMOJI_CATEGORIES)
        .map((cat, i) => '<button type="button" class="emoji-category-btn' + (i === 0 ? ' active' : '') + '" data-cat="' + cat + '">' + cat + '</button>')
        .join('');

      picker.innerHTML =
        '<div class="emoji-picker-search">' +
          '<input type="text" class="emoji-search-input" placeholder="Search emojis..." autocomplete="off" />' +
        '</div>' +
        '<div class="emoji-picker-categories">' + categoriesHTML + '</div>' +
        '<div class="emoji-picker-grid" id="__widgetEmojiGrid"></div>';

      var grid = picker.querySelector('#__widgetEmojiGrid');
      var currentCat = 'Smileys';

      function renderGrid(emojis) {
        grid.innerHTML = emojis.map((e) => '<button type="button" class="emoji-btn">' + e + '</button>').join('');
      }

      renderGrid(EMOJI_CATEGORIES[currentCat]);

      var self = this;
      picker.querySelectorAll('.emoji-category-btn').forEach((btn) => {
        btn.addEventListener('click', function (e) {
          e.stopPropagation();
          picker.querySelectorAll('.emoji-category-btn').forEach((b) => b.classList.remove('active'));
          btn.classList.add('active');
          currentCat = btn.dataset.cat;
          renderGrid(EMOJI_CATEGORIES[currentCat]);
        });
      });

      var searchInput = picker.querySelector('.emoji-search-input');
      searchInput.addEventListener('input', function () {
        var q = this.value.toLowerCase().trim();
        if (!q) {
          renderGrid(EMOJI_CATEGORIES[currentCat]);
          return;
        }
        var all = [];
        Object.values(EMOJI_CATEGORIES).forEach((arr) => { all = all.concat(arr); });
        renderGrid(Array.from(new Set(all)));
      });

      grid.addEventListener('click', (e) => {
        var btn = e.target.closest('.emoji-btn');
        if (btn) {
          var start = self.input.selectionStart || 0;
          var end = self.input.selectionEnd || 0;
          var val = self.input.value;
          self.input.value = val.substring(0, start) + btn.textContent + val.substring(end);
          self.input.selectionStart = self.input.selectionEnd = start + btn.textContent.length;
          autoResizeTextarea(self.input, 40, 110);
          self.input.focus();
          picker.remove();
        }
      });

      document.querySelector('.chat-input-bar').appendChild(picker);

      setTimeout(() => {
        document.addEventListener('click', function close(e) {
          if (!picker.contains(e.target) && e.target !== document.getElementById('emojiBtn') && !document.getElementById('emojiBtn').contains(e.target)) {
            picker.remove();
            document.removeEventListener('click', close);
          }
        });
      }, 50);
    }

    isAllowedAttachmentFile(file) {
      if (!file) return { ok: false, error: 'Empty file' };
      var maxSize = 10 * 1024 * 1024;
      if (file.size > maxSize) {
        return { ok: false, error: 'File "' + file.name + '" exceeds the 10MB limit.' };
      }
      var ext = (file.name || '').split('.').pop().toLowerCase();
      var mime = String(file.type || '').toLowerCase();
      var okMime = /^image\//.test(mime) || /^audio\//.test(mime) ||
        ['application/pdf', 'application/msword', 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', 'text/plain'].indexOf(mime) !== -1;
      var okExt = ['jpg', 'jpeg', 'png', 'gif', 'webp', 'avif', 'svg', 'pdf', 'doc', 'docx', 'txt', 'mp3', 'wav', 'ogg', 'webm', 'm4a'].indexOf(ext) !== -1;
      if (!okMime && !okExt) {
        return { ok: false, error: 'Unsupported file type "' + (ext || mime || file.name) + '".' };
      }
      return { ok: true };
    }

    async handleFiles(files) {
      var list = Array.from(files || []);
      for (var i = 0; i < list.length; i++) {
        var file = list[i];
        var check = this.isAllowedAttachmentFile(file);
        if (!check.ok) {
          this.showError(check.error);
          continue;
        }
        var task = {
          id: 'up_' + Date.now() + '_' + Math.random().toString(36).slice(2, 6),
          file: file,
          name: file.name,
          progress: 0,
          status: 'uploading',
          error: ''
        };
        this._uploadTasks.push(task);
        this.renderUploadPreviews();
        await this.runUploadTask(task);
      }
    }

    async runUploadTask(task) {
      if (!task || !task.file) return;
      task.status = 'uploading';
      task.progress = 0;
      task.error = '';
      this.renderUploadPreviews();

      var uploaded = await this.uploadFile(task.file, (pct) => {
        task.progress = pct;
        this.renderUploadPreviews();
      });

      if (uploaded && uploaded.url) {
        this._uploadTasks = this._uploadTasks.filter((t) => t.id !== task.id);
        this.uploadedFiles.push({
          url: uploaded.url,
          name: task.file.name,
          type: uploaded.mimeType || task.file.type || ''
        });
      } else {
        task.status = 'error';
        task.error = 'Upload failed';
        this.showError('Failed to upload "' + task.name + '". Tap Retry to try again.');
      }
      this.renderUploadPreviews();
    }

    uploadFile(file, onProgress) {
      return new Promise((resolve) => {
        var fd = new FormData();
        fd.append('file', file);
        var xhr = new XMLHttpRequest();
        xhr.open('POST', this.apiBase + '/upload/public', true);
        if (xhr.upload && typeof onProgress === 'function') {
          xhr.upload.addEventListener('progress', (ev) => {
            if (ev.lengthComputable && ev.total > 0) {
              onProgress(Math.min(100, Math.round((ev.loaded / ev.total) * 100)));
            }
          });
        }
        xhr.addEventListener('load', () => {
          try {
            var d = xhr.responseText ? JSON.parse(xhr.responseText) : {};
            if (xhr.status >= 200 && xhr.status < 300 && d && d.success && d.url) {
              if (typeof onProgress === 'function') onProgress(100);
              resolve({
                url: d.url,
                mimeType: d.mimeType || file.type || '',
                name: d.filename || file.name
              });
              return;
            }
          } catch (_) {}
          resolve(null);
        });
        xhr.addEventListener('error', () => resolve(null));
        xhr.addEventListener('abort', () => resolve(null));
        xhr.send(fd);
      });
    }

    renderUploadPreviews() {
      var bar = document.getElementById('uploadPreviewBar');
      var list = document.getElementById('uploadPreviewList');
      if (!bar || !list) return;
      if (!this.uploadedFiles.length && !this._uploadTasks.length) {
        bar.style.display = 'none';
        list.innerHTML = '';
        return;
      }
      bar.style.display = 'flex';
      var uploadedHtml = this.uploadedFiles
        .map((f, i) => {
          var isImg = f.type && f.type.startsWith('image/');
          if (isImg) {
            return '<div class="chat-upload-item"><img src="' + escapeHTML(f.url) + '" alt="' + escapeHTML(f.name) + '" /><button type="button" class="chat-upload-remove" data-idx="' + i + '">×</button></div>';
          }
          return '<div class="chat-upload-item"><div class="file-icon">' + escapeHTML((f.name || 'File').substring(0, 12)) + '</div><button type="button" class="chat-upload-remove" data-idx="' + i + '">×</button></div>';
        })
        .join('');

      var tasksHtml = this._uploadTasks
        .map((t) => {
          if (t.status === 'error') {
            return (
              '<div class="chat-upload-progress-item is-error" data-task-id="' + escapeHTML(t.id) + '">' +
                '<span class="chat-upload-progress-name">' + escapeHTML(t.name) + '</span>' +
                '<button type="button" class="chat-upload-retry-btn" data-retry-task="' + escapeHTML(t.id) + '">Retry</button>' +
                '<button type="button" class="chat-upload-remove" data-dismiss-task="' + escapeHTML(t.id) + '">×</button>' +
              '</div>'
            );
          }
          return (
            '<div class="chat-upload-progress-item" data-task-id="' + escapeHTML(t.id) + '">' +
              '<div class="chat-upload-progress-meta">' +
                '<span class="chat-upload-progress-name">' + escapeHTML(t.name) + ' (' + t.progress + '%)</span>' +
                '<div class="chat-upload-progress-track"><div class="chat-upload-progress-fill" style="width:' + t.progress + '%;"></div></div>' +
              '</div>' +
            '</div>'
          );
        })
        .join('');

      list.innerHTML = uploadedHtml + tasksHtml;

      var self = this;
      list.querySelectorAll('.chat-upload-remove[data-idx]').forEach((b) => {
        b.addEventListener('click', function (e) {
          e.stopPropagation();
          self.uploadedFiles.splice(parseInt(this.dataset.idx, 10), 1);
          self.renderUploadPreviews();
        });
      });
      list.querySelectorAll('[data-retry-task]').forEach((b) => {
        b.addEventListener('click', function (e) {
          e.stopPropagation();
          var task = self._uploadTasks.find((x) => x.id === this.dataset.retryTask);
          if (task) self.runUploadTask(task);
        });
      });
      list.querySelectorAll('[data-dismiss-task]').forEach((b) => {
        b.addEventListener('click', function (e) {
          e.stopPropagation();
          var tid = this.dataset.dismissTask;
          self._uploadTasks = self._uploadTasks.filter((x) => x.id !== tid);
          self.renderUploadPreviews();
        });
      });
    }

    clearUploads() {
      this.uploadedFiles = [];
      this._uploadTasks = [];
      this.renderUploadPreviews();
      var fi = document.getElementById('chatFileInput');
      if (fi) fi.value = '';
    }

    async loadPublicConfig() {
      try {
        var r = await fetch(this.apiBase + '/public/chat/config');
        var d = await r.json();
        if (d && d.success && d.config) {
          this.publicConfig = d.config;
          if (d.config.socketUrl && !(window.API_CONFIG && window.API_CONFIG.SOCKET_URL)) {
            this.socketOrigin = String(d.config.socketUrl).replace(/\/$/, '');
          }
          this.applyConfigToUI();
        }
      } catch (_) {}
    }

    applyConfigToUI() {
      var f = (this.publicConfig && this.publicConfig.features) || {};
      var langSelect = document.getElementById('chatLangSelect');
      var enabled = this.publicConfig.enabledLanguages || ['auto', 'en'];
      var labels = this.publicConfig.languages || { auto: 'Auto-detect', en: 'English' };
      if (langSelect) {
        langSelect.innerHTML = enabled.map(function (code) {
          return '<option value="' + escapeHTML(code) + '">' + escapeHTML(labels[code] || code) + '</option>';
        }).join('');
        if (enabled.indexOf(this.preferredLanguage) === -1) {
          this.preferredLanguage = enabled[0] || 'auto';
        }
        langSelect.value = this.preferredLanguage;
      }
      var voiceAiBtn = document.getElementById('voiceAiToggleBtn');
      if (voiceAiBtn) voiceAiBtn.style.display = f.voiceStt === false ? 'none' : 'inline-flex';
      if (this._backendReachable) {
        this.setConnectionState('ready');
      }
    }

    bindToolbarAndPanels() {
      var langSelect = document.getElementById('chatLangSelect');
      if (langSelect) {
        langSelect.value = this.preferredLanguage;
        langSelect.addEventListener('change', () => {
          this.preferredLanguage = langSelect.value;
          localStorage.setItem('geeooh_chat_lang', this.preferredLanguage);
        });
      }

      var voicePanel = document.getElementById('voiceAiPanel');
      var voiceBtn = document.getElementById('voiceAiToggleBtn');

      if (voiceBtn && voicePanel) {
        voiceBtn.addEventListener('click', () => {
          var show = voicePanel.style.display === 'none';
          voicePanel.style.display = show ? 'flex' : 'none';
          voiceBtn.classList.toggle('is-active', show);
        });
      }
      var voiceClose = document.getElementById('voiceAiCloseBtn');
      if (voiceClose && voicePanel) {
        voiceClose.addEventListener('click', () => {
          voicePanel.style.display = 'none';
          if (voiceBtn) voiceBtn.classList.remove('is-active');
        });
      }

      var voiceRecBtn = document.getElementById('voiceAiRecordBtn');
      if (voiceRecBtn) {
        voiceRecBtn.addEventListener('click', () => this.toggleVoiceAiRecording());
      }
      var voiceSendBtn = document.getElementById('voiceAiSendBtn');
      if (voiceSendBtn) {
        voiceSendBtn.addEventListener('click', () => {
          var ta = document.getElementById('voiceAiTranscript');
          var text = ta ? ta.value.trim() : '';
          if (!text) {
            this.showError('Record or type a message first.');
            return;
          }
          ta.value = '';
          if (voicePanel) voicePanel.style.display = 'none';
          if (voiceBtn) voiceBtn.classList.remove('is-active');
          this.sendMessage(text);
        });
      }
    }

    async toggleVoiceAiRecording() {
      var btn = document.getElementById('voiceAiRecordBtn');
      var noticeEl = document.getElementById('voiceAiNotice');
      var transcriptEl = document.getElementById('voiceAiTranscript');

      if (this.voiceAiRecording && this.voiceAiRecorder && this.voiceAiRecorder.state === 'recording') {
        this.voiceAiRecorder.stop();
        return;
      }
      if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
        this.showError('Voice input is not supported in this browser.');
        return;
      }
      try {
        var stream = await navigator.mediaDevices.getUserMedia({ audio: true });
        var chosen = this.pickAudioMime();
        var opts = chosen.mimeType && MediaRecorder.isTypeSupported && MediaRecorder.isTypeSupported(chosen.mimeType)
          ? { mimeType: chosen.mimeType }
          : undefined;
        this.voiceAiRecorder = opts ? new MediaRecorder(stream, opts) : new MediaRecorder(stream);
        this.voiceAiChunks = [];
        this.voiceAiRecording = true;
        if (btn) { btn.textContent = 'Stop'; btn.classList.add('is-active'); }
        if (noticeEl) noticeEl.textContent = 'Listening... speak naturally.';

        this.voiceAiRecorder.ondataavailable = (e) => {
          if (e.data && e.data.size > 0) this.voiceAiChunks.push(e.data);
        };
        this.voiceAiRecorder.onstop = async () => {
          this.voiceAiRecording = false;
          stream.getTracks().forEach((t) => t.stop());
          if (btn) { btn.textContent = 'Transmitting...'; btn.disabled = true; btn.classList.remove('is-active'); }
          var mime = this.voiceAiRecorder.mimeType || chosen.mimeType || 'audio/webm';
          var ext = mime.indexOf('mp4') !== -1 || mime.indexOf('m4a') !== -1 ? 'm4a' : mime.indexOf('ogg') !== -1 ? 'ogg' : 'webm';
          var blob = new Blob(this.voiceAiChunks, { type: mime });
          if (!blob || blob.size < 64) {
            if (noticeEl) noticeEl.textContent = 'Recording was too short — please hold or speak for at least 1 second.';
            if (btn) { btn.textContent = 'Record'; btn.disabled = false; }
            return;
          }
          try {
            if (this._sessionReadyPromise) await this._sessionReadyPromise;
            var fd = new FormData();
            fd.append('audio', blob, 'speech.' + ext);
            fd.append('conversationId', this.conversationId);
            fd.append('preferredLanguage', this.preferredLanguage || 'auto');
            var headers = {};
            if (this.guestToken) headers['x-guest-token'] = this.guestToken;
            if (this.guestId) headers['x-guest-id'] = this.guestId;
            var r = await fetch(this.apiBase + '/public/chat/voice/transcribe', { method: 'POST', headers: headers, body: fd });
            var d = await r.json();
            if (!r.ok || !d.success) throw new Error(d.message || 'Transcription failed');
            if (transcriptEl) transcriptEl.value = (transcriptEl.value ? transcriptEl.value + ' ' : '') + (d.transcript || '');
            if (noticeEl) noticeEl.textContent = d.notice || (d.transcript ? 'Review or edit above, then send.' : 'No speech detected.');
          } catch (err) {
            if (noticeEl) noticeEl.textContent = '';
            this.showError(err.message || 'Could not transcribe voice.');
          } finally {
            if (btn) { btn.textContent = 'Record'; btn.disabled = false; }
          }
        };
        this.voiceAiRecorder.start(250);
      } catch (_) {
        this.showError('Microphone permission denied.');
      }
    }

    async toggleTtsForMessage(btn, rawText, msgId) {
      if (!btn || !rawText) return;
      if (this.ttsActive.msgId === msgId && this.ttsActive.audio) {
        if (this.ttsActive.audio.paused) {
          this.ttsActive.audio.play().catch(() => {});
          btn.innerHTML = '<span class="material-symbols-outlined">pause</span><span>Pause</span>';
        } else {
          this.ttsActive.audio.pause();
          btn.innerHTML = '<span class="material-symbols-outlined">play_arrow</span><span>Resume</span>';
        }
        return;
      }

      if (this.ttsActive.audio) {
        try { this.ttsActive.audio.pause(); } catch (_) {}
        if (this.ttsActive.btn) {
          this.ttsActive.btn.innerHTML = '<span class="material-symbols-outlined">volume_up</span><span>Listen</span>';
        }
      }

      btn.disabled = true;
      btn.innerHTML = '<span class="material-symbols-outlined">hourglass_top</span><span>Loading...</span>';
      try {
        var r = await fetch(this.apiBase + '/public/chat/voice/speak', {
          method: 'POST',
          headers: this.getGuestHeaders(),
          body: JSON.stringify({
            conversationId: this.conversationId,
            text: rawText,
            language: this.preferredLanguage || 'auto'
          })
        });
        var d = await r.json();
        if (!r.ok || !d.success || !d.audioBase64) throw new Error(d.message || 'TTS unavailable');
        var audio = new Audio('data:' + (d.mimeType || 'audio/wav') + ';base64,' + d.audioBase64);
        this.ttsActive = { msgId: msgId, audio: audio, btn: btn };
        if (d.notice) this.showInfo(d.notice);
        audio.addEventListener('ended', () => {
          btn.innerHTML = '<span class="material-symbols-outlined">replay</span><span>Replay</span>';
          this.ttsActive = { msgId: null, audio: null, btn: null };
        });
        btn.disabled = false;
        btn.innerHTML = '<span class="material-symbols-outlined">pause</span><span>Pause</span>';
        await audio.play();
      } catch (err) {
        btn.disabled = false;
        btn.innerHTML = '<span class="material-symbols-outlined">volume_up</span><span>Listen</span>';
        this.showError(err.message || 'Voice playback unavailable.');
      }
    }

    pickAudioMime() {
      if (typeof MediaRecorder === 'undefined' || !MediaRecorder.isTypeSupported) {
        return { mimeType: 'audio/webm', ext: 'webm' };
      }
      var list = [
        { mimeType: 'audio/webm;codecs=opus', ext: 'webm' },
        { mimeType: 'audio/webm', ext: 'webm' },
        { mimeType: 'audio/mp4', ext: 'm4a' },
        { mimeType: 'audio/ogg;codecs=opus', ext: 'ogg' },
        { mimeType: 'audio/ogg', ext: 'ogg' }
      ];
      for (var i = 0; i < list.length; i++) {
        if (MediaRecorder.isTypeSupported(list[i].mimeType)) return list[i];
      }
      return { mimeType: 'audio/webm', ext: 'webm' };
    }

    formatSec(sec) {
      if (!isFinite(sec) || sec < 0) sec = 0;
      var m = Math.floor(sec / 60);
      var s = Math.floor(sec % 60);
      return m + ':' + (s < 10 ? '0' : '') + s;
    }

    bindVoicePreviewControls() {
      var playBtn = document.getElementById('voicePreviewPlayBtn');
      var range = document.getElementById('voicePreviewRange');
      var delBtn = document.getElementById('voicePreviewDeleteBtn');
      var reBtn = document.getElementById('voicePreviewRerecordBtn');
      var sendBtn = document.getElementById('voicePreviewSendBtn');

      if (playBtn) {
        playBtn.addEventListener('click', () => {
          if (!this.voicePreview.audio) return;
          if (this.voicePreview.audio.paused) this.voicePreview.audio.play().catch(() => {});
          else this.voicePreview.audio.pause();
        });
      }
      if (range) {
        range.addEventListener('input', () => {
          if (!this.voicePreview.audio) return;
          var dur = (isFinite(this.voicePreview.audio.duration) && this.voicePreview.audio.duration > 0)
            ? this.voicePreview.audio.duration
            : (this.voicePreview.durationSec || 1);
          this.voicePreview.audio.currentTime = (parseFloat(range.value) / 100) * dur;
        });
      }
      if (delBtn) delBtn.addEventListener('click', () => this.clearVoicePreview());
      if (reBtn) reBtn.addEventListener('click', () => { this.clearVoicePreview(); this.startRecording(); });
      if (sendBtn) sendBtn.addEventListener('click', () => this.sendVoicePreview());
    }

    clearVoicePreview() {
      if (this.voicePreview.audio) {
        try { this.voicePreview.audio.pause(); } catch (_) {}
        this.voicePreview.audio = null;
      }
      if (this.voicePreview.objectUrl) {
        try { URL.revokeObjectURL(this.voicePreview.objectUrl); } catch (_) {}
        this.voicePreview.objectUrl = null;
      }
      this.voicePreview.blob = null;
      this.voicePreview.sending = false;
      var pBar = document.getElementById('voicePreviewBar');
      var form = document.getElementById('chatSendForm');
      var playBtn = document.getElementById('voicePreviewPlayBtn');
      var range = document.getElementById('voicePreviewRange');
      var curEl = document.getElementById('voicePreviewCurrent');
      var durEl = document.getElementById('voicePreviewDuration');
      var sendBtn = document.getElementById('voicePreviewSendBtn');
      if (pBar) pBar.style.display = 'none';
      if (form) form.style.display = 'flex';
      if (playBtn) playBtn.innerHTML = '<span class="material-symbols-outlined">play_arrow</span>';
      if (range) range.value = '0';
      if (curEl) curEl.textContent = '0:00';
      if (durEl) durEl.textContent = '0:00';
      if (sendBtn) sendBtn.disabled = false;
    }

    showVoicePreview(blob, mimeType, ext, fallbackDur) {
      this.clearVoicePreview();
      var url = URL.createObjectURL(blob);
      var audio = new Audio(url);
      this.voicePreview = { blob: blob, mimeType: mimeType, ext: ext, durationSec: fallbackDur, objectUrl: url, audio: audio, sending: false };

      var pBar = document.getElementById('voicePreviewBar');
      var rBar = document.getElementById('voiceRecordingBar');
      var form = document.getElementById('chatSendForm');
      var playBtn = document.getElementById('voicePreviewPlayBtn');
      var range = document.getElementById('voicePreviewRange');
      var curEl = document.getElementById('voicePreviewCurrent');
      var durEl = document.getElementById('voicePreviewDuration');

      if (durEl) durEl.textContent = this.formatSec(fallbackDur);
      if (rBar) rBar.style.display = 'none';
      if (form) form.style.display = 'none';
      if (pBar) pBar.style.display = 'flex';

      audio.addEventListener('loadedmetadata', () => {
        if (isFinite(audio.duration) && audio.duration > 0) {
          this.voicePreview.durationSec = audio.duration;
          if (durEl) durEl.textContent = this.formatSec(audio.duration);
        }
      });
      audio.addEventListener('timeupdate', () => {
        var dur = (isFinite(audio.duration) && audio.duration > 0) ? audio.duration : (this.voicePreview.durationSec || 1);
        if (curEl) curEl.textContent = this.formatSec(audio.currentTime);
        if (range) range.value = String(Math.min(100, Math.round((audio.currentTime / dur) * 100)));
      });
      audio.addEventListener('play', () => {
        if (playBtn) playBtn.innerHTML = '<span class="material-symbols-outlined">pause</span>';
      });
      audio.addEventListener('pause', () => {
        if (playBtn) playBtn.innerHTML = '<span class="material-symbols-outlined">play_arrow</span>';
      });
      audio.addEventListener('ended', () => {
        if (playBtn) playBtn.innerHTML = '<span class="material-symbols-outlined">play_arrow</span>';
        if (range) range.value = '0';
        if (curEl) curEl.textContent = '0:00';
      });
    }

    async sendVoicePreview() {
      if (!this.voicePreview.blob || this.voicePreview.sending) return;
      this.voicePreview.sending = true;
      var sendBtn = document.getElementById('voicePreviewSendBtn');
      if (sendBtn) sendBtn.disabled = true;

      var filename = 'voice-note.' + (this.voicePreview.ext || 'webm');
      var file = new File([this.voicePreview.blob], filename, { type: this.voicePreview.mimeType });
      var uploaded = await this.uploadFile(file);
      if (!uploaded || !uploaded.url) {
        this.voicePreview.sending = false;
        if (sendBtn) sendBtn.disabled = false;
        this.showError('Voice upload failed — recording preserved so you can retry.');
        return;
      }
      var dur = Math.max(1, Math.round(this.voicePreview.durationSec || 1));
      this.uploadedFiles.push({
        url: uploaded.url,
        name: 'Voice Note (' + dur + 's)',
        type: uploaded.mimeType || this.voicePreview.mimeType
      });
      this.clearVoicePreview();
      await this.sendMessage();
    }

    async startRecording() {
      try {
        if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
          this.showError('Voice recording is not supported in this browser.');
          return;
        }
        this.clearVoicePreview();
        var stream = await navigator.mediaDevices.getUserMedia({ audio: true });
        var chosen = this.pickAudioMime();
        var opts = chosen.mimeType && MediaRecorder.isTypeSupported && MediaRecorder.isTypeSupported(chosen.mimeType)
          ? { mimeType: chosen.mimeType }
          : undefined;
        this.mediaRecorder = opts ? new MediaRecorder(stream, opts) : new MediaRecorder(stream);
        this.audioChunks = [];
        this.cancelledRecording = false;

        this.mediaRecorder.ondataavailable = (e) => {
          if (e.data && e.data.size > 0) this.audioChunks.push(e.data);
        };
        this.mediaRecorder.onstop = () => {
          stream.getTracks().forEach((t) => t.stop());
          if (this.cancelledRecording || !this.audioChunks.length) return;
          var mime = this.mediaRecorder.mimeType || chosen.mimeType || 'audio/webm';
          var ext = mime.indexOf('mp4') !== -1 || mime.indexOf('m4a') !== -1 ? 'm4a' : mime.indexOf('ogg') !== -1 ? 'ogg' : 'webm';
          var durationSec = Math.max(1, Math.round((Date.now() - this.recordingStart) / 1000));
          var blob = new Blob(this.audioChunks, { type: mime });
          this.showVoicePreview(blob, mime, ext, durationSec);
        };

        this.mediaRecorder.start(250);
        document.getElementById('voiceRecordingBar').style.display = 'flex';
        document.getElementById('chatSendForm').style.display = 'none';
        document.getElementById('voiceRecordingTime').textContent = '00:00';
        this.recordingStart = Date.now();
        this.recordingTimer = setInterval(() => {
          var e = Math.floor((Date.now() - this.recordingStart) / 1000);
          document.getElementById('voiceRecordingTime').textContent =
            String(Math.floor(e / 60)).padStart(2, '0') + ':' + String(e % 60).padStart(2, '0');
        }, 1000);
      } catch (err) {
        this.showError('Microphone permission denied.');
      }
    }

    stopRecording() {
      this.cancelledRecording = false;
      clearInterval(this.recordingTimer);
      if (this.mediaRecorder && this.mediaRecorder.state === 'recording') {
        this.mediaRecorder.stop();
      } else {
        document.getElementById('voiceRecordingBar').style.display = 'none';
        document.getElementById('chatSendForm').style.display = 'flex';
      }
    }

    cancelRecording() {
      this.cancelledRecording = true;
      clearInterval(this.recordingTimer);
      if (this.mediaRecorder && this.mediaRecorder.state === 'recording') {
        this.mediaRecorder.stop();
      }
      this.audioChunks = [];
      this.clearVoicePreview();
      document.getElementById('voiceRecordingBar').style.display = 'none';
      document.getElementById('chatSendForm').style.display = 'flex';
    }

    showInfo(message) {
      var win = document.querySelector('.chat-window');
      if (!win || !message) return;
      var el = document.createElement('div');
      el.className = 'chat-error-toast';
      el.textContent = message;
      el.style.cssText =
        'position:absolute;bottom:72px;left:50%;transform:translateX(-50%);background:var(--chat-card,#1e293b);color:var(--chat-text,#f8fafc);border:1px solid var(--chat-border-strong);padding:8px 14px;border-radius:14px;font-size:0.74rem;z-index:260;max-width:90%;text-align:center;';
      win.appendChild(el);
      setTimeout(() => el.remove(), 4500);
    }

    showError(message) {
      var win = document.querySelector('.chat-window');
      if (!win) return;
      var el = document.createElement('div');
      el.className = 'chat-error-toast';
      el.textContent = message;
      el.style.cssText =
        'position:absolute;bottom:72px;left:50%;transform:translateX(-50%);background:#ef4444;color:#fff;padding:8px 16px;border-radius:20px;font-size:0.78rem;font-weight:500;z-index:260;white-space:nowrap;animation:fadeInOut 3s ease forwards;';
      win.appendChild(el);
      setTimeout(() => el.remove(), 3000);
    }

    formatMsg(c, opts) {
      if (window.GeeoohMarkdown && typeof window.GeeoohMarkdown.render === 'function') {
        return window.GeeoohMarkdown.render(c, opts);
      }
      var clean = String(c || '').replace(/<\/?[a-zA-Z][^>]*>/g, '');
      return escapeHTML(clean).replace(/\n/g, '<br>');
    }

    handleAiStreamEvent(data) {
      var streamId = String(data.streamId || '');
      if (!streamId || !this.messagesContainer) return;

      this.hideTyping();
      var nodeId = 'msg-stream-' + streamId;
      var node = document.getElementById(nodeId);
      var shouldStick =
        this.messagesContainer.scrollHeight - this.messagesContainer.scrollTop - this.messagesContainer.clientHeight < 90;

      if (!node) {
        node = document.createElement('div');
        node.id = nodeId;
        node.className = 'chat-message admin is-streaming';
        var nowTime = new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
        node.innerHTML =
          '<div class="chat-sender-label">GEEOOH Assistant</div>' +
          '<div class="message-bubble"><div class="message-content"></div></div>' +
          '<div class="message-time"><span>' + escapeHTML(nowTime) + '</span></div>';
        this.messagesContainer.appendChild(node);
      }

      var contentEl = node.querySelector('.message-content');
      if (contentEl && typeof data.content === 'string') {
        contentEl.innerHTML = this.formatMsg(data.content, { streaming: !data.done });
      }

      if (data.done) {
        node.classList.remove('is-streaming');
        if (data.message) {
          this.finalizeStreamBubble(streamId, data.message);
        }
        if (data.suggestHandover && (this.conversationStatus === 'ai_active' || this.conversationStatus === 'returned_to_ai')) {
          this.renderHandoverInlineCTA();
        }
      }

      if (shouldStick) {
        this.scrollToBottom();
      }
    }

    finalizeStreamBubble(streamId, msg) {
      if (!streamId) return false;
      var node = document.getElementById('msg-stream-' + streamId);
      if (!node) return false;

      if (msg._id) {
        node.id = 'msg-' + msg._id;
        this.renderedIds.add(String(msg._id));
      }
      if (msg.clientMessageId) {
        this.renderedClientIds.add(String(msg.clientMessageId));
      }
      node.classList.remove('is-streaming');
      var contentEl = node.querySelector('.message-content');
      if (contentEl) {
        contentEl.innerHTML = this.formatMsg(msg.content || '', { streaming: false });
      }
      var timeEl = node.querySelector('.message-time span');
      if (timeEl && msg.createdAt) {
        timeEl.textContent = new Date(msg.createdAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
      }
      this.attachAiMessageTools(node, msg);
      return true;
    }

    attachAiMessageTools(node, msg) {
      if (!node || !msg || !msg.content || msg.fileUrl) return;
      if (node.querySelector('.chat-msg-tools')) return;
      var f = (this.publicConfig && this.publicConfig.features) || {};
      if (f.voiceTts === false) return;
      var bubble = node.querySelector('.message-bubble');
      if (!bubble) return;
      var tools = document.createElement('div');
      tools.className = 'chat-msg-tools';
      var listenBtn = document.createElement('button');
      listenBtn.type = 'button';
      listenBtn.className = 'chat-tts-btn';
      listenBtn.innerHTML = '<span class="material-symbols-outlined">volume_up</span><span>Listen</span>';
      listenBtn.addEventListener('click', () => this.toggleTtsForMessage(listenBtn, msg.content, msg._id || ('t_' + Date.now())));
      tools.appendChild(listenBtn);
      bubble.parentNode.insertBefore(tools, bubble.nextSibling);
    }

    canMarkVisibleRead() {
      var tabVis = typeof document === 'undefined' || document.visibilityState === 'visible';
      if (!this.isOpen || !tabVis || !this.conversationId || !this.messagesContainer) return false;
      var rect = this.messagesContainer.getBoundingClientRect ? this.messagesContainer.getBoundingClientRect() : null;
      return Boolean(!rect || (rect.width > 0 && rect.height > 0));
    }

    setupReadObserver() {
      if (typeof IntersectionObserver !== 'function' || !this.messagesContainer) return;
      if (this._readObserver) this._readObserver.disconnect();
      this._readObserver = new IntersectionObserver((entries) => {
        if (!this.canMarkVisibleRead()) return;
        var visibleIds = [];
        entries.forEach((entry) => {
          if (!entry.isIntersecting || entry.intersectionRatio < 0.35) return;
          var el = entry.target;
          var mid = el && el.dataset ? el.dataset.msgId : '';
          if (mid && el.dataset.read !== '1' && mid.indexOf('welcome_local_') !== 0) {
            visibleIds.push(mid);
          }
        });
        if (visibleIds.length) {
          this.emitReadAckIds(visibleIds);
        }
      }, { root: this.messagesContainer, threshold: 0.35 });
    }

    scanVisibleMessagesForRead() {
      if (!this.canMarkVisibleRead() || !this.messagesContainer) return;
      var rootRect = this.messagesContainer.getBoundingClientRect();
      if (!rootRect || rootRect.height <= 0) return;
      var visibleIds = [];
      this.messagesContainer.querySelectorAll('.chat-message.admin[data-msg-id]:not([data-read="1"])').forEach((el) => {
        var mid = el.dataset.msgId || '';
        if (!mid || mid.indexOf('welcome_local_') === 0) return;
        var r = el.getBoundingClientRect();
        if (r.height > 0 && r.bottom >= rootRect.top + 8 && r.top <= rootRect.bottom - 8) {
          visibleIds.push(mid);
        }
      });
      if (visibleIds.length) {
        this.emitReadAckIds(visibleIds);
      }
    }

    emitReadAckIds(messageIds) {
      if (!Array.isArray(messageIds) || !messageIds.length || !this.canMarkVisibleRead()) return;
      var cleanIds = [];
      messageIds.forEach((id) => {
        var sid = String(id || '').trim();
        if (!sid || sid.indexOf('welcome_local_') === 0) return;
        var node = document.getElementById('msg-' + sid);
        if (node) {
          if (node.dataset.read === '1') return;
          node.dataset.read = '1';
        }
        cleanIds.push(sid);
      });
      if (!cleanIds.length) return;
      this.unreadCount = Math.max(0, this.unreadCount - cleanIds.length);
      this.updateBadge();
      if (this.socket && this.socket.connected && this.conversationId) {
        this.socket.emit('mark-read', {
          conversationId: this.conversationId,
          guestToken: this.guestToken,
          messageIds: cleanIds
        });
      }
    }

    canEditOrDeleteForEveryone(msg) {
      if (!msg || msg.deletedForEveryone || msg.pending || msg.failed) return false;
      var id = String(msg._id || '');
      if (!id || id.indexOf('cmsg_') === 0 || id.indexOf('welcome_local_') === 0) return false;
      var created = msg.createdAt ? new Date(msg.createdAt).getTime() : 0;
      if (!created) return false;
      return (Date.now() - created) <= 15 * 60 * 1000;
    }

    closeAllMessageMenus() {
      if (!this.messagesContainer) return;
      this.messagesContainer.querySelectorAll('.chat-msg-actions-wrap.is-open').forEach((wrap) => {
        wrap.classList.remove('is-open');
        var menu = wrap.querySelector('.chat-msg-context-menu');
        if (menu) menu.remove();
      });
    }

    ensureVisitorMessageActions(node, msg) {
      if (!node || !msg) return;
      var row = node.querySelector('.chat-msg-body-row');
      if (!row) return;
      var existing = row.querySelector('.chat-msg-actions-wrap');
      var isEligible = !msg.pending && !msg.failed && !msg.deletedForEveryone &&
        msg._id && String(msg._id).indexOf('cmsg_') !== 0 && String(msg._id).indexOf('welcome_local_') !== 0;
      if (!isEligible) {
        if (existing) existing.remove();
        return;
      }
      if (existing) return;

      var wrap = document.createElement('div');
      wrap.className = 'chat-msg-actions-wrap';
      var btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'chat-msg-more-btn';
      btn.title = 'Message actions';
      btn.setAttribute('aria-label', 'Message actions');
      btn.innerHTML = '<span class="material-symbols-outlined">more_vert</span>';
      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        var wasOpen = wrap.classList.contains('is-open');
        this.closeAllMessageMenus();
        if (wasOpen) return;
        wrap.classList.add('is-open');
        var menu = document.createElement('div');
        menu.className = 'chat-msg-context-menu';
        var canWindow = this.canEditOrDeleteForEveryone(msg);
        if (canWindow && !msg.fileUrl) {
          var editBtn = document.createElement('button');
          editBtn.type = 'button';
          editBtn.className = 'chat-msg-context-item';
          editBtn.innerHTML = '<span class="material-symbols-outlined">edit</span><span>Edit</span>';
          editBtn.addEventListener('click', () => {
            this.closeAllMessageMenus();
            this.startInlineEdit(node, msg);
          });
          menu.appendChild(editBtn);
        }
        var delMeBtn = document.createElement('button');
        delMeBtn.type = 'button';
        delMeBtn.className = 'chat-msg-context-item';
        delMeBtn.innerHTML = '<span class="material-symbols-outlined">visibility_off</span><span>Delete for me</span>';
        delMeBtn.addEventListener('click', () => {
          this.closeAllMessageMenus();
          this.deleteVisitorMessageAction(node, msg, 'me');
        });
        menu.appendChild(delMeBtn);

        if (canWindow) {
          var delAllBtn = document.createElement('button');
          delAllBtn.type = 'button';
          delAllBtn.className = 'chat-msg-context-item is-danger';
          delAllBtn.innerHTML = '<span class="material-symbols-outlined">delete_forever</span><span>Delete for everyone</span>';
          delAllBtn.addEventListener('click', () => {
            this.closeAllMessageMenus();
            this.deleteVisitorMessageAction(node, msg, 'everyone');
          });
          menu.appendChild(delAllBtn);
        }
        wrap.appendChild(menu);
      });
      wrap.appendChild(btn);
      row.appendChild(wrap);
    }

    startInlineEdit(node, msg) {
      if (!node || !msg || !msg._id) return;
      var contentEl = node.querySelector('.message-content');
      if (!contentEl) return;
      var originalContent = String(msg.content || '');
      contentEl.innerHTML = '';
      var box = document.createElement('div');
      box.className = 'chat-msg-edit-box';
      var ta = document.createElement('textarea');
      ta.className = 'chat-msg-edit-input';
      ta.value = originalContent;
      var actions = document.createElement('div');
      actions.className = 'chat-msg-edit-actions';
      var cancelBtn = document.createElement('button');
      cancelBtn.type = 'button';
      cancelBtn.className = 'chat-msg-edit-btn';
      cancelBtn.textContent = 'Cancel';
      var saveBtn = document.createElement('button');
      saveBtn.type = 'button';
      saveBtn.className = 'chat-msg-edit-btn is-save';
      saveBtn.textContent = 'Save';
      actions.appendChild(cancelBtn);
      actions.appendChild(saveBtn);
      box.appendChild(ta);
      box.appendChild(actions);
      contentEl.appendChild(box);
      ta.focus();

      cancelBtn.addEventListener('click', () => {
        contentEl.innerHTML = this.formatMsg(originalContent);
      });
      saveBtn.addEventListener('click', async () => {
        var nextText = ta.value.trim();
        if (!nextText) {
          this.showError('Message cannot be empty.');
          return;
        }
        saveBtn.disabled = true;
        saveBtn.textContent = 'Saving...';
        try {
          var r = await fetch(this.apiBase + '/public/chat/messages/' + encodeURIComponent(msg._id), {
            method: 'PATCH',
            headers: this.getGuestHeaders(),
            body: JSON.stringify({ conversationId: this.conversationId, guestToken: this.guestToken, content: nextText })
          });
          var d = await r.json();
          if (!r.ok || !d.success || !d.message) {
            throw new Error((d && d.message) || 'Could not edit message.');
          }
          this.applyRemoteMessageUpdate(d.message);
        } catch (err) {
          saveBtn.disabled = false;
          saveBtn.textContent = 'Save';
          this.showError(err.message || 'Could not edit message.');
        }
      });
    }

    async deleteVisitorMessageAction(node, msg, mode) {
      if (!msg || !msg._id) return;
      try {
        var url = this.apiBase + '/public/chat/messages/' + encodeURIComponent(msg._id) +
          '?mode=' + encodeURIComponent(mode) + '&conversationId=' + encodeURIComponent(this.conversationId);
        var r = await fetch(url, {
          method: 'DELETE',
          headers: this.getGuestHeaders(),
          body: JSON.stringify({ conversationId: this.conversationId, guestToken: this.guestToken, mode: mode })
        });
        var d = await r.json();
        if (!r.ok || !d.success) {
          throw new Error((d && d.message) || 'Could not delete message.');
        }
        if (mode === 'me') {
          this.sessionMessages = this.sessionMessages.filter((x) => String(x._id) !== String(msg._id));
          if (node) node.remove();
        } else {
          this.applyRemoteMessageDelete({ messageId: msg._id, message: d.message });
        }
      } catch (err) {
        this.showError(err.message || 'Could not delete message.');
      }
    }

    applyRemoteMessageUpdate(updated) {
      if (!updated || !updated._id) return;
      var entry = this.sessionMessages.find((x) => String(x._id) === String(updated._id));
      if (entry) Object.assign(entry, updated);
      var node = document.getElementById('msg-' + updated._id);
      if (!node) return;
      var contentEl = node.querySelector('.message-content');
      if (contentEl && !updated.deletedForEveryone) {
        contentEl.innerHTML = this.formatMsg(updated.content || '');
      }
      var timeEl = node.querySelector('.message-time');
      if (timeEl && updated.editedAt) {
        var edTag = timeEl.querySelector('.chat-msg-edited-tag');
        if (!edTag) {
          edTag = document.createElement('span');
          edTag.className = 'chat-msg-edited-tag';
          timeEl.insertBefore(edTag, timeEl.querySelector('.msg-status'));
        }
        edTag.textContent = 'Edited';
        edTag.title = 'Edited at ' + new Date(updated.editedAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
      }
    }

    applyRemoteMessageDelete(payload) {
      var id = (payload && (payload.messageId || payload.message?._id)) || '';
      if (!id) return;
      var entry = this.sessionMessages.find((x) => String(x._id) === String(id));
      if (entry) {
        entry.deletedForEveryone = true;
        entry.content = 'This message was deleted';
        entry.fileUrl = null;
        entry.fileName = null;
        entry.mimeType = null;
      }
      var node = document.getElementById('msg-' + id);
      if (!node) return;
      node.classList.remove('is-image-only');
      node.classList.add('is-deleted-msg');
      var contentEl = node.querySelector('.message-content');
      if (contentEl) {
        contentEl.innerHTML = '<span class="chat-msg-deleted">This message was deleted</span>';
      }
      var actWrap = node.querySelector('.chat-msg-actions-wrap');
      if (actWrap) actWrap.remove();
      var ttsTools = node.querySelector('.chat-msg-tools');
      if (ttsTools) ttsTools.remove();
    }

    renderMessage(msg, type) {
      if (msg._id) this.renderedIds.add(String(msg._id));
      if (msg.clientMessageId) this.renderedClientIds.add(String(msg.clientMessageId));
      if (msg.senderType !== 'system' && msg.type !== 'system') {
        var existingIdx = this.sessionMessages.findIndex((x) => {
          return (x._id && msg._id && String(x._id) === String(msg._id)) ||
            (x.clientMessageId && msg.clientMessageId && String(x.clientMessageId) === String(msg.clientMessageId));
        });
        if (existingIdx === -1) this.sessionMessages.push(msg);
      }

      if (msg.senderType === 'system' || msg.type === 'system') {
        var sysEl = document.createElement('div');
        sysEl.className = 'chat-system-notice';
        if (msg._id) sysEl.id = 'msg-' + msg._id;
        var cleanSys = (window.GeeoohMarkdown && typeof window.GeeoohMarkdown.stripStrayHtmlOutsideCode === 'function')
          ? window.GeeoohMarkdown.stripStrayHtmlOutsideCode(msg.content || '')
          : String(msg.content || '');
        sysEl.textContent = cleanSys;
        this.messagesContainer.appendChild(sysEl);
        this.scrollToBottom();
        return sysEl;
      }

      var el = document.createElement('div');
      var isImageOnly = false;
      var content = '';

      if (msg.deletedForEveryone) {
        content = '<span class="chat-msg-deleted">This message was deleted</span>';
      } else {
        var hasSafeFile = msg.fileUrl && /^(https?:\/\/|\/|\.?\/|blob:)/i.test(String(msg.fileUrl).trim());
        if (hasSafeFile) {
          var ext = (msg.fileUrl || '').split('?')[0].split('.').pop().toLowerCase();
          var mime = String(msg.mimeType || '').toLowerCase();
          var isImageFile = /^image\//.test(mime) || ['jpg', 'jpeg', 'png', 'gif', 'webp', 'avif', 'svg'].indexOf(ext) !== -1;
          var isAudioFile = /^audio\//.test(mime) || ['mp3', 'wav', 'ogg', 'webm', 'mp4', 'm4a'].indexOf(ext) !== -1 || (msg.fileName && msg.fileName.indexOf('Voice Note') !== -1);
          var rawCaption = String(msg.content || '').trim();
          var fName = String(msg.fileName || '').trim();
          var syntheticLabel = fName ? ('📎 ' + fName) : '';
          var hasCaption = Boolean(rawCaption && rawCaption !== syntheticLabel && !/^📎\s*Voice Note/i.test(rawCaption));
          if (isImageFile) {
            isImageOnly = !hasCaption;
            content = '<img class="chat-bubble-image" src="' + escapeHTML(msg.fileUrl) + '" alt="' + escapeHTML(msg.fileName || 'Image attachment') + '" loading="lazy" />';
          } else if (isAudioFile) {
            content = buildVoiceNoteHTML(msg.fileUrl, type === 'user');
          } else {
            content = '<a href="' + escapeHTML(msg.fileUrl) + '" target="_blank" rel="noopener noreferrer" style="text-decoration:underline;">📎 ' + escapeHTML(msg.fileName || 'Download') + '</a>';
          }
          if (hasCaption) {
            content += '<div class="chat-bubble-caption">' + this.formatMsg(rawCaption) + '</div>';
          }
        } else {
          content = this.formatMsg(msg.content || '');
        }
      }

      el.className = 'chat-message ' + type + (isImageOnly ? ' is-image-only' : '') + (msg.deletedForEveryone ? ' is-deleted-msg' : '');
      if (msg._id) {
        el.id = 'msg-' + msg._id;
        el.dataset.msgId = String(msg._id);
      } else if (msg.clientMessageId) {
        el.id = 'msg-' + msg.clientMessageId;
      }
      if (msg.read) el.dataset.read = '1';

      var time = msg.createdAt
        ? new Date(msg.createdAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
        : '';

      var senderLabelHTML = '';
      if (type === 'admin') {
        var label = (msg.sender && msg.sender.name) || (msg.senderType === 'ai' ? 'GEEOOH Assistant' : 'Ganiyu Usman');
        senderLabelHTML = '<div class="chat-sender-label">' + escapeHTML(label) + '</div>';
      }

      if (msg.createdAt && (!this._lastSyncedAt || new Date(msg.createdAt) > new Date(this._lastSyncedAt))) {
        this._lastSyncedAt = msg.createdAt;
      }

      var statusHTML = '';
      if (type === 'user') {
        if (msg.pending) {
          statusHTML = '<span class="msg-status pending" title="Sending…">' + renderTickSVG('pending') + '</span>';
        } else if (msg.failed) {
          statusHTML = '<span class="msg-status failed" style="color:#ef4444;" title="Failed">' + renderTickSVG('failed') + '</span>';
        } else if (msg.read) {
          statusHTML = '<span class="msg-status read" title="Read">' + renderTickSVG('read') + '</span>';
        } else if (msg.delivered) {
          statusHTML = '<span class="msg-status delivered" title="Delivered">' + renderTickSVG('delivered') + '</span>';
        } else {
          statusHTML = '<span class="msg-status sent" title="Sent">' + renderTickSVG('sent') + '</span>';
        }
      }

      var editedHTML = msg.editedAt
        ? '<span class="chat-msg-edited-tag" title="Edited at ' + escapeHTML(new Date(msg.editedAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })) + '">Edited</span>'
        : '';

      el.innerHTML =
        senderLabelHTML +
        '<div class="chat-msg-body-row">' +
          '<div class="message-bubble"><div class="message-content">' + content + '</div></div>' +
        '</div>' +
        '<div class="message-time"><span>' + escapeHTML(time) + '</span>' + editedHTML + statusHTML + '</div>';

      var previewImg = el.querySelector('.chat-bubble-image');
      if (previewImg) {
        previewImg.addEventListener('click', () => this.openImageLightbox(msg.fileUrl, msg.fileName || 'Image attachment'));
        previewImg.addEventListener('error', () => {
          el.classList.remove('is-image-only');
          var fallback = document.createElement('div');
          fallback.className = 'chat-image-unavailable';
          fallback.textContent = 'Attachment unavailable or removed';
          previewImg.replaceWith(fallback);
        });
      }

      if (type === 'user') {
        this.ensureVisitorMessageActions(el, msg);
      }

      if (msg.failed) {
        this.markNodeFailed(el, msg);
      }

      this.messagesContainer.appendChild(el);
      if (type === 'admin' && msg.senderType === 'ai' && !msg.deletedForEveryone) {
        this.attachAiMessageTools(el, msg);
      }
      if (type === 'admin' && this._readObserver && msg._id && String(msg._id).indexOf('welcome_local_') !== 0 && !msg.read) {
        this._readObserver.observe(el);
      }
      wireVoiceNotes(this.messagesContainer);
      this.scrollToBottom();
      if (type === 'admin' && !msg.read && this.canMarkVisibleRead()) {
        if (typeof requestAnimationFrame === 'function') {
          requestAnimationFrame(() => this.scanVisibleMessagesForRead());
        } else {
          setTimeout(() => this.scanVisibleMessagesForRead(), 16);
        }
      }
      return el;
    }

    emitVisitorTyping(isTyping) {
      if (!this.socket || !this.socket.connected || !this.conversationId) return;
      this.socket.emit('typing', {
        conversationId: this.conversationId,
        name: this.userName || 'Website Visitor',
        isTyping: isTyping !== false
      });
    }

    openImageLightbox(url, altText) {
      if (!url) return;
      var existing = document.querySelector('.chat-lightbox');
      if (existing) existing.remove();
      var label = altText || 'Image preview';
      var box = document.createElement('div');
      box.className = 'chat-lightbox';
      box.setAttribute('role', 'dialog');
      box.setAttribute('aria-modal', 'true');
      box.setAttribute('aria-label', label);

      box.innerHTML =
        '<div class="chat-lightbox-toolbar">' +
          '<span class="chat-lightbox-caption">' + escapeHTML(label) + '</span>' +
          '<div class="chat-lightbox-actions">' +
            '<button type="button" class="chat-lightbox-btn is-primary" data-lb-download="1"><span class="material-symbols-outlined">download</span><span>Save</span></button>' +
            '<button type="button" class="chat-lightbox-btn" data-lb-close="1" aria-label="Close"><span class="material-symbols-outlined">close</span><span>Close</span></button>' +
          '</div>' +
        '</div>' +
        '<div class="chat-lightbox-stage"><img src="' + escapeHTML(url) + '" alt="' + escapeHTML(label) + '" /></div>';

      var closeBox = () => {
        document.removeEventListener('keydown', onKeyDown);
        box.remove();
      };
      var onKeyDown = (e) => {
        if (e.key === 'Escape') closeBox();
      };
      document.addEventListener('keydown', onKeyDown);
      box.addEventListener('click', (e) => {
        if (e.target === box) closeBox();
      });
      var closeBtn = box.querySelector('[data-lb-close]');
      if (closeBtn) closeBtn.addEventListener('click', closeBox);
      var dlBtn = box.querySelector('[data-lb-download]');
      if (dlBtn) {
        dlBtn.addEventListener('click', async () => {
          try {
            var res = await fetch(url, { credentials: 'include' });
            var blob = await res.blob();
            var objUrl = URL.createObjectURL(blob);
            var a = document.createElement('a');
            a.href = objUrl;
            a.download = label.replace(/[^a-zA-Z0-9._-]+/g, '_') || 'attachment.png';
            document.body.appendChild(a);
            a.click();
            a.remove();
            setTimeout(() => URL.revokeObjectURL(objUrl), 2500);
          } catch (_) {
            var fallbackA = document.createElement('a');
            fallbackA.href = url;
            fallbackA.download = label || 'attachment';
            document.body.appendChild(fallbackA);
            fallbackA.click();
            fallbackA.remove();
          }
        });
      }
      document.body.appendChild(box);
    }

    updateBadge() {
      if (this.unreadCount > 0) {
        this.badge.textContent = this.unreadCount > 99 ? '99+' : String(this.unreadCount);
        this.badge.style.display = 'flex';
      } else {
        this.badge.style.display = 'none';
      }
    }

    scrollToBottom() {
      setTimeout(() => {
        if (this.messagesContainer) {
          this.messagesContainer.scrollTop = this.messagesContainer.scrollHeight;
        }
      }, 60);
    }
  }

  window.openGeeoohChat = function (prefillText) {
    if (!window.chatWidget || typeof window.chatWidget.openChat !== 'function') {
      initChatWidget();
    }
    if (window.chatWidget && typeof window.chatWidget.openChat === 'function') {
      window.chatWidget.openChat(prefillText);
    }
  };

  document.addEventListener('click', function (e) {
    var trigger = e.target.closest('[data-open-chat], a[href$="#open-chat"], a[href*="openChat=1"]');
    if (trigger) {
      e.preventDefault();
      window.openGeeoohChat(trigger.getAttribute('data-chat-prefill') || '');
    }
  });

  function initChatWidget() {
    if (window.chatWidget && typeof window.chatWidget.openChat === 'function') return;
    window.chatWidget = new ChatWidget();
    var params = new URLSearchParams(window.location.search);
    if (params.get('openChat') === '1' || window.location.hash === '#open-chat') {
      setTimeout(() => window.chatWidget && typeof window.chatWidget.openChat === 'function' && window.chatWidget.openChat(), 300);
    }
  }

  if (document.readyState !== 'loading') initChatWidget();
  else document.addEventListener('DOMContentLoaded', initChatWidget);
})(window);
