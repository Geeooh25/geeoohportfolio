(function () {
  'use strict';

  const esc = (v) => (window.Admin ? window.Admin.escapeHTML(v) : String(v || ''));
  let aiState = {
    persistentInstructions: [],
    temporaryInstructions: [],
    awaitingApprovalPublicRules: [],
    messages: [],
    pendingProposals: [],
    proposalHistory: [],
    incompleteProjects: [],
    conflicts: [],
    siteHealthSummary: {}
  };
  let lastRuleTestPrompt = 'How was GEEOOH formed?';
  let allProjects = [];
  let currentUser = null;
  let currentRole = 'admin';
  let actorCapabilities = null;
  let editingRuleId = null;
  let activeScopeFilter = 'all';
  let ruleSearchQuery = '';
  let activeProposalTab = 'pending';
  let rejectingProposalId = null;
  let rejectingBatchId = null;

  let modelOverview = null;
  let activeMcTab = 'models';
  let modelFilterProvider = 'all';
  let modelSearchQuery = '';
  let modelTestResults = {};
  let lastCredentialReport = null;
  let lastChatError = null;
  let selectedQuickModel = '';
  let lastActiveModelUsed = null;
  let _cooldownRefreshTimer = null;

  function formatMissingField(item) {
    if (!item) return '';
    if (typeof item === 'string') return item;
    return item.label || item.field || '';
  }

  function formatRelativeTime(iso) {
    if (!iso) return '';
    try {
      const d = new Date(iso);
      return d.toLocaleString([], { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' });
    } catch (_) {
      return '';
    }
  }

  function scopeBadgeMeta(scope) {
    if (scope === 'public') return { label: 'Public AI', cls: 'scope-public' };
    if (scope === 'temporary') return { label: 'Temporary', cls: 'scope-temp' };
    return { label: 'Private Admin', cls: 'scope-private' };
  }

  function publicationBadgeMeta(rule) {
    const scope = rule?.scope || 'private';
    const active = rule?.active !== false;
    const pub = String(rule?.publicationStatus || '').toLowerCase();
    if (pub === 'failed') return { label: 'Failed', cls: 'is-danger' };
    if (pub === 'awaiting_approval') return { label: 'Awaiting Approval', cls: 'is-warn' };
    if (scope === 'public') {
      return active && pub !== 'deactivated'
        ? { label: 'Published', cls: 'is-active' }
        : { label: 'Deactivated', cls: 'is-paused' };
    }
    return active ? { label: 'Active', cls: 'is-active' } : { label: 'Paused', cls: 'is-paused' };
  }

  function autoResizeTextarea(el, minHeight = 40, maxHeight = 240) {
    if (!el || el.tagName !== 'TEXTAREA') return;
    const winX = window.scrollX;
    const winY = window.scrollY;
    const mainEl = el.closest('.admin-main');
    const mainY = mainEl ? mainEl.scrollTop : 0;

    el.style.height = 'auto';
    const nextHeight = Math.min(Math.max(el.scrollHeight, minHeight), maxHeight);
    el.style.height = nextHeight + 'px';
    el.style.overflowY = el.scrollHeight > maxHeight ? 'auto' : 'hidden';

    if (mainEl && mainEl.scrollTop !== mainY) mainEl.scrollTop = mainY;
    if (window.scrollY !== winY || window.scrollX !== winX) window.scrollTo(winX, winY);
  }

  function bindAutoResizeTextarea(el, minHeight = 40, maxHeight = 240) {
    if (!el) return;
    const run = () => autoResizeTextarea(el, minHeight, maxHeight);
    if (el.dataset.autoResizeBound !== '1') {
      el.dataset.autoResizeBound = '1';
      el.addEventListener('input', run);
      el.addEventListener('change', run);
      el.addEventListener('paste', () => window.requestAnimationFrame(run));
    }
    run();
  }

  function setPromptValue(text) {
    const input = document.getElementById('aiPromptInput');
    if (!input) return;
    input.value = text || '';
    autoResizeTextarea(input, 40, 220);
    input.focus();
  }

  function getDiscoveredAllModels() {
    if (!modelOverview || !modelOverview.config || !modelOverview.config.discovery) return [];
    const gem = Array.isArray(modelOverview.config.discovery.gemini?.models)
      ? modelOverview.config.discovery.gemini.models
      : [];
    const groq = Array.isArray(modelOverview.config.discovery.groq?.models)
      ? modelOverview.config.discovery.groq.models
      : [];
    return [...gem, ...groq];
  }

  function parseProviderModelValue(val) {
    const raw = String(val || '').trim();
    if (!raw || !raw.includes('::')) return null;
    const idx = raw.indexOf('::');
    return {
      provider: raw.slice(0, idx),
      model: raw.slice(idx + 2)
    };
  }

  const DEPRECATED_UI_MODEL_RE = /^(?:gemini-1\.0|gemini-1\.5|gemini-2\.0|gemini-2\.5|gemini-pro(?:-\d+)?$)/i;

  function formatProviderLabel(provider) {
    return provider === 'groq' ? 'Groq' : 'Gemini';
  }

  function formatCapsSummary(caps = {}) {
    const labels = [];
    if (caps.text !== false) labels.push('Text');
    if (caps.reasoning) labels.push('Reasoning');
    if (caps.structuredOutput) labels.push('JSON');
    if (caps.multimodal) labels.push('Multimodal');
    if (caps.toolCalling) labels.push('Tools');
    return labels.slice(0, 3).join(', ') || 'Text';
  }

  function formatModelAvailabilityLabel(status, cooldownSec = 0) {
    const st = String(status || 'available').toLowerCase();
    if (st === 'permanently_unsupported') return 'Unsupported';
    if (st === 'temporarily_unavailable') {
      return cooldownSec > 0 ? `Cooldown ${cooldownSec}s` : 'Temporarily Unavailable';
    }
    if (st === 'degraded') return 'Degraded';
    return 'Available';
  }

  function modelAvailabilityRank(status) {
    const st = String(status || 'available').toLowerCase();
    if (st === 'available') return 0;
    if (st === 'degraded') return 1;
    if (st === 'temporarily_unavailable') return 2;
    return 3;
  }

  function getSelectableModelsList() {
    let raw = [];
    if (Array.isArray(modelOverview?.selectableModels) && modelOverview.selectableModels.length) {
      raw = modelOverview.selectableModels;
    } else if (Array.isArray(aiState?.selectableModels) && aiState.selectableModels.length) {
      raw = aiState.selectableModels;
    } else {
      const cfg = modelOverview?.config || {};
      const healthMap = cfg.modelHealth || {};
      raw = getDiscoveredAllModels()
        .filter((m) => m && m.usableForCopilot && !m.isDeprecated)
        .map((m) => {
          const hk = `${m.provider}:${m.id}`;
          const h = healthMap[hk] || {};
          const status = h.status || 'available';
          const untilMs = h.cooldownUntil ? Date.parse(h.cooldownUntil) : 0;
          const cooldownRemainingSec = status === 'temporarily_unavailable' && untilMs > Date.now()
            ? Math.max(1, Math.ceil((untilMs - Date.now()) / 1000))
            : 0;
          return {
            provider: m.provider,
            id: m.id,
            displayName: m.displayName || m.id,
            capabilities: m.capabilities || { text: true },
            status: status === 'temporarily_unavailable' && !cooldownRemainingSec ? 'available' : status,
            inCooldown: Boolean(cooldownRemainingSec),
            cooldownRemainingSec
          };
        });
    }
    return raw
      .filter((m) => m && m.id && !DEPRECATED_UI_MODEL_RE.test(m.id) && m.status !== 'permanently_unsupported')
      .slice()
      .sort((a, b) => modelAvailabilityRank(a.status) - modelAvailabilityRank(b.status));
  }

  function scheduleCooldownAutoRefresh() {
    if (_cooldownRefreshTimer) {
      clearTimeout(_cooldownRefreshTimer);
      _cooldownRefreshTimer = null;
    }
    const selectable = getSelectableModelsList();
    let minSec = Infinity;
    for (const m of selectable) {
      if (m && m.status === 'temporarily_unavailable' && Number(m.cooldownRemainingSec) > 0) {
        minSec = Math.min(minSec, Number(m.cooldownRemainingSec));
      }
    }
    if (!Number.isFinite(minSec)) return;
    const delayMs = Math.min(310000, Math.max(1500, (minSec + 1) * 1000));
    _cooldownRefreshTimer = setTimeout(() => {
      _cooldownRefreshTimer = null;
      loadModelOverview();
    }, delayMs);
  }

  function syncQuickModelSelectorAndIndicator() {
    const indicator = document.getElementById('aiActiveModelIndicator');
    const quickSel = document.getElementById('aiQuickModelSelect');
    const cfg = modelOverview?.config || {};

    if (quickSel) {
      const selectable = getSelectableModelsList();
      const usableGem = selectable.filter((m) => m.provider === 'gemini');
      const usableGroq = selectable.filter((m) => m.provider === 'groq');
      const prevVal = selectedQuickModel || quickSel.value || '';

      const renderOpt = (m) => {
        const val = `${m.provider}::${m.id}`;
        const capsText = formatCapsSummary(m.capabilities);
        const statusText = formatModelAvailabilityLabel(m.status, m.cooldownRemainingSec);
        const label = `${m.id} · ${formatProviderLabel(m.provider)} · ${capsText} · ${statusText}`;
        return `<option value="${esc(val)}">${esc(label)}</option>`;
      };

      let opts = '<option value="">Model: Auto (Compatible Default)</option>';
      if (usableGem.length) {
        opts += '<optgroup label="Gemini">' + usableGem.map(renderOpt).join('') + '</optgroup>';
      }
      if (usableGroq.length) {
        opts += '<optgroup label="Groq">' + usableGroq.map(renderOpt).join('') + '</optgroup>';
      }
      quickSel.innerHTML = opts;
      const validValues = new Set(Array.from(quickSel.options).map((o) => o.value));
      selectedQuickModel = validValues.has(prevVal) ? prevVal : '';
      quickSel.value = selectedQuickModel;
    }

    scheduleCooldownAutoRefresh();

    if (indicator) {
      const explicit = parseProviderModelValue(selectedQuickModel);
      if (explicit) {
        indicator.textContent = `Using ${formatProviderLabel(explicit.provider)} — ${explicit.model} (selected)`;
        indicator.dataset.provider = explicit.provider;
        return;
      }
      const msgs = aiState.messages || [];
      const lastAssistant = [...msgs].reverse().find((m) => m.role === 'assistant' && (m.modelUsed?.model || m.model));
      const activeInfo = lastActiveModelUsed || lastAssistant?.modelUsed || (lastAssistant?.model ? { provider: lastAssistant.provider || 'gemini', model: lastAssistant.model } : null) || cfg.lastUsed;
      if (activeInfo && activeInfo.model) {
        indicator.textContent = `Using ${formatProviderLabel(activeInfo.provider)} — ${activeInfo.model}${activeInfo.usedFallback ? ' (fallback)' : ''}`;
        indicator.dataset.provider = activeInfo.provider || 'gemini';
      } else if (cfg.defaultModel && !DEPRECATED_UI_MODEL_RE.test(cfg.defaultModel)) {
        indicator.textContent = `Configured: ${formatProviderLabel(cfg.defaultProvider)} — ${cfg.defaultModel}`;
        indicator.dataset.provider = cfg.defaultProvider || 'gemini';
      } else {
        indicator.textContent = 'Model: Auto';
      }
    }
  }

  async function loadModelOverview() {
    try {
      const res = await window.api.getAdminAiModelsOverview();
      if (res?.success) {
        modelOverview = res;
        aiState.selectableModels = res.selectableModels || aiState.selectableModels;
        syncQuickModelSelectorAndIndicator();
        renderModelControlCentre();
      }
    } catch (err) {
      const credEl = document.getElementById('aiCredsSummaryRow');
      if (credEl) {
        credEl.innerHTML = `<div class="ai-proposal-error">Unable to load AI Model Control Centre.</div>`;
      }
    }
  }

  function canActOnProposal(p) {
    if (currentRole === 'admin') return true;
    if (currentRole !== 'editor') return false;
    const allowed = actorCapabilities?.allowedProposalActions || [
      'update_project',
      'create_project',
      'update_blog',
      'create_blog',
      'create_skill',
      'update_skill',
      'create_experience',
      'update_experience',
      'create_testimonial',
      'update_testimonial'
    ];
    return allowed.includes(String(p?.actionType || ''));
  }

  function applyCopilotRbacUi() {
    const isAdmin = currentRole === 'admin';
    const isEditor = currentRole === 'editor';
    const isViewer = currentRole === 'viewer';

    const ruleForm = document.getElementById('aiRuleForm');
    const ruleTitle = document.getElementById('aiRuleTitle');
    const ruleScopeRow = document.querySelector('.ai-rule-scope-row');
    const ruleContent = document.getElementById('aiRuleContent');
    const saveRuleBtn = document.getElementById('saveRuleBtn');
    const ruleNotice = document.getElementById('aiRuleRbacNotice');
    const pubNotice = document.getElementById('aiPublicScopeNotice');
    const ruleScopeSel = document.getElementById('aiRuleScope');
    const promptRuleScope = document.getElementById('aiPromptRuleScope');

    if (ruleTitle) ruleTitle.classList.toggle('is-hidden', isViewer);
    if (ruleScopeRow) ruleScopeRow.classList.toggle('is-hidden', isViewer);
    if (ruleContent) ruleContent.classList.toggle('is-hidden', isViewer);
    if (saveRuleBtn) saveRuleBtn.classList.toggle('is-hidden', isViewer);
    if (isViewer && pubNotice) pubNotice.classList.add('is-hidden');

    if (ruleNotice) {
      if (isViewer) {
        ruleNotice.classList.remove('is-hidden');
        ruleNotice.innerHTML = '<strong>Read-Only Role:</strong> You can inspect published Public AI rules and run live Public AI verification checks.';
      } else if (isEditor) {
        ruleNotice.classList.remove('is-hidden');
        ruleNotice.innerHTML = '<strong>Editor Scope:</strong> You can save <strong>Temporary</strong> chat rules for your own session. Private &amp; Public AI rules require an Administrator.';
      } else {
        ruleNotice.classList.add('is-hidden');
        ruleNotice.innerHTML = '';
      }
    }

    [ruleScopeSel, promptRuleScope].forEach((sel) => {
      if (!sel) return;
      Array.from(sel.options).forEach((opt) => {
        const isAdminOnly = opt.value === 'private' || opt.value === 'public';
        opt.hidden = !isAdmin && isAdminOnly;
        opt.disabled = !isAdmin && isAdminOnly;
      });
      if (!isAdmin && sel.value !== 'temporary') {
        sel.value = 'temporary';
      }
    });

    // Scope filter pills: hide Private Admin pill for non-Admins, Temp pill for Viewers
    const privPill = document.querySelector('#aiScopeFilterBar [data-scope="private"]');
    const tempPill = document.querySelector('#aiScopeFilterBar [data-scope="temporary"]');
    if (privPill) privPill.classList.toggle('is-hidden', !isAdmin);
    if (tempPill) tempPill.classList.toggle('is-hidden', isViewer);
    if (!isAdmin && activeScopeFilter === 'private') {
      activeScopeFilter = 'all';
      document.querySelectorAll('#aiScopeFilterBar .ai-scope-pill').forEach((b) => {
        b.classList.toggle('active', b.getAttribute('data-scope') === 'all');
      });
    }

    // Composer controls
    const ruleToggleRow = document.getElementById('aiRuleToggleRow');
    if (ruleToggleRow) ruleToggleRow.classList.toggle('is-hidden', isViewer);
    const chatModeSel = document.getElementById('aiChatMode');
    if (chatModeSel) {
      const planOpt = chatModeSel.querySelector('option[value="plan"]');
      if (planOpt) {
        planOpt.hidden = isViewer;
        planOpt.disabled = isViewer;
      }
      if (isViewer && chatModeSel.value === 'plan') {
        chatModeSel.value = 'auto';
      }
    }
    const promptInput = document.getElementById('aiPromptInput');
    if (promptInput) {
      promptInput.placeholder = isViewer
        ? 'Ask a read-only question about the portfolio, projects, routes, or architecture...'
        : isEditor
          ? 'Ask about the portfolio, inspect code/routes, generate a prompt, or stage content updates (projects, blogs, skills, experience, testimonials)...'
          : 'Ask about the portfolio, investigate code/routes, generate a prompt, or stage coordinated updates...';
    }

    // Hide Teach Public AI starter chip for non-Admins
    document.querySelectorAll('#aiStarterChips .ai-starter-chip[data-mode="plan"]').forEach((chip) => {
      chip.classList.toggle('is-hidden', !isAdmin);
    });
    if (ruleForm) ruleForm.dataset.rbacApplied = currentRole;
  }

  async function loadAll() {
    try {
      const [stateRes, projRes, overviewRes] = await Promise.all([
        window.api.getAdminAiState(),
        window.api.getProjects(),
        window.api.getAdminAiModelsOverview().catch(() => null)
      ]);
      if (stateRes?.success) {
        if (stateRes.actor) currentUser = stateRes.actor;
        if (stateRes.actor?.role) currentRole = stateRes.actor.role;
        if (stateRes.actorCapabilities) actorCapabilities = stateRes.actorCapabilities;
        aiState = {
          persistentInstructions: stateRes.persistentInstructions || [],
          temporaryInstructions: stateRes.temporaryInstructions || [],
          awaitingApprovalPublicRules: stateRes.awaitingApprovalPublicRules || [],
          messages: stateRes.messages || [],
          pendingProposals: stateRes.pendingProposals || [],
          proposalHistory: stateRes.proposalHistory || [],
          incompleteProjects: stateRes.incompleteProjects || [],
          conflicts: stateRes.conflicts || [],
          siteHealthSummary: stateRes.siteHealthSummary || {},
          selectableModels: Array.isArray(stateRes.selectableModels) ? stateRes.selectableModels : []
        };
      }
      if (projRes?.success && Array.isArray(projRes.projects)) {
        allProjects = projRes.projects;
      }
      if (overviewRes?.success) {
        modelOverview = overviewRes;
      } else if (modelOverview && Array.isArray(aiState.selectableModels) && aiState.selectableModels.length) {
        modelOverview.selectableModels = aiState.selectableModels;
      }
      applyCopilotRbacUi();
      renderProjectSelect();
      syncQuickModelSelectorAndIndicator();
      renderConflicts();
      renderInstructions();
      renderSiteHealthAndIncomplete();
      renderMessages();
      renderProposals();
      renderModelControlCentre();
    } catch (err) {
      window.Admin.showToast(err.message || 'Unable to load AI Copilot state', 'error');
    }
  }

  function renderProjectSelect() {
    const sel = document.getElementById('aiFocusProject');
    if (!sel) return;
    const prev = sel.value || new URLSearchParams(window.location.search).get('project') || '';
    sel.innerHTML =
      '<option value="">General Website Context</option>' +
      allProjects
        .map((p) => {
          const stLabel = p.status === 'published' ? 'Published' : (p.status === 'archived' ? 'Archived' : 'Draft');
          const featMark = p.featured ? ' · ★' : '';
          return `<option value="${esc(p._id)}">${esc(p.title)} (${stLabel}${featMark})</option>`;
        })
        .join('');
    if (prev && allProjects.some((p) => p._id === prev || p.slug === prev)) {
      const match = allProjects.find((p) => p._id === prev || p.slug === prev);
      if (match) sel.value = match._id;
    }
  }

  function renderConflicts() {
    const pill = document.getElementById('aiConflictCountPill');
    const banner = document.getElementById('aiConflictBanner');
    const conflicts = aiState.conflicts || [];
    if (pill) {
      pill.textContent = conflicts.length ? `${conflicts.length} conflict${conflicts.length === 1 ? '' : 's'}` : 'No conflicts';
      pill.classList.toggle('is-warn', conflicts.length > 0);
    }
    if (!banner) return;
    if (!conflicts.length) {
      banner.classList.add('is-hidden');
      banner.innerHTML = '';
      return;
    }
    banner.classList.remove('is-hidden');
    banner.innerHTML =
      '<strong><span class="material-symbols-outlined">warning</span> Conflicting active rules detected:</strong>' +
      '<ul>' +
      conflicts
        .slice(0, 4)
        .map(
          (c) =>
            `<li><strong>${esc(c.instructionATitle)}</strong> (${esc(c.scopeA)}) vs <strong>${esc(c.instructionBTitle)}</strong> (${esc(c.scopeB)}): ${esc(c.reason)}</li>`
        )
        .join('') +
      '</ul>';
  }

  function renderInstructions() {
    const wrap = document.getElementById('aiInstructionsList');
    if (!wrap) return;

    const awaitingList = (aiState.awaitingApprovalPublicRules || []).map((r) => ({ ...r, _awaiting: true }));
    const combined = [
      ...awaitingList,
      ...(aiState.persistentInstructions || []),
      ...(aiState.temporaryInstructions || [])
    ];

    const filtered = combined.filter((r) => {
      if (activeScopeFilter !== 'all' && (r.scope || 'private') !== activeScopeFilter) return false;
      if (ruleSearchQuery) {
        const hay = `${r.title || ''} ${r.content || ''} ${r.scope || ''} ${r.publicationStatus || ''}`.toLowerCase();
        if (!hay.includes(ruleSearchQuery)) return false;
      }
      return true;
    });

    if (!filtered.length) {
      wrap.innerHTML = `<div class="activity-empty ai-empty-compact">${
        combined.length ? 'No rules match the current filter.' : 'No AI instructions saved yet.'
      }</div>`;
      return;
    }

    const conflictedIds = new Set();
    (aiState.conflicts || []).forEach((c) => {
      conflictedIds.add(c.instructionAId);
      conflictedIds.add(c.instructionBId);
    });

    wrap.innerHTML = filtered
      .map((r) => {
        const scope = r.scope || 'private';
        const badge = scopeBadgeMeta(scope);
        const pubMeta = publicationBadgeMeta(r);
        const hasConflict = conflictedIds.has(r.id);

        if (r._awaiting) {
          return `
          <div class="rule-card rule-card-awaiting">
            <div class="rule-card-head">
              <div class="rule-title-group">
                <strong class="rule-card-title">${esc(r.title || 'Staged Public AI Rule')}</strong>
                <div class="rule-badges-row">
                  <span class="ai-scope-badge ${badge.cls}">${esc(badge.label)}</span>
                  <span class="ai-status-dot ${pubMeta.cls}">${esc(pubMeta.label)}</span>
                </div>
              </div>
            </div>
            <div class="rule-card-body">${esc(r.content)}</div>
            <div class="rule-card-meta">Staged from Copilot — approve in Proposals &amp; Change Log to publish live.</div>
          </div>
          `;
        }

        if (editingRuleId === r.id) {
          const canChooseAllScopes = currentRole === 'admin';
          return `
          <div class="ai-rule-edit-box">
            <input type="text" class="js-edit-rule-title ai-field-input" value="${esc(r.title || '')}" placeholder="Rule title" />
            <select class="js-edit-rule-scope ai-field-input" aria-label="Rule scope">
              ${canChooseAllScopes ? `<option value="private" ${scope === 'private' ? 'selected' : ''}>Private Admin Only</option><option value="public" ${scope === 'public' ? 'selected' : ''}>Public AI (Live Visitors)</option>` : ''}
              <option value="temporary" ${scope === 'temporary' || !canChooseAllScopes ? 'selected' : ''}>Temporary Chat Only</option>
            </select>
            <textarea class="js-edit-rule-content ai-field-input auto-expand-textarea" rows="3">${esc(r.content || '')}</textarea>
            <div class="ai-rule-edit-actions">
              <button type="button" class="js-cancel-edit-rule btn-admin-secondary btn-admin-sm">Cancel</button>
              <button type="button" class="js-save-edit-rule btn-admin-primary btn-admin-sm" data-id="${esc(r.id)}">Save Changes</button>
            </div>
          </div>
          `;
        }

        const canEditRule = currentRole === 'admin' || (currentRole === 'editor' && scope === 'temporary');

        return `
      <div class="rule-card ${hasConflict ? 'rule-card-conflict' : ''}">
        <div class="rule-card-head">
          <div class="rule-title-group">
            <strong class="rule-card-title">${esc(r.title || 'Rule')}</strong>
            <div class="rule-badges-row">
              <span class="ai-scope-badge ${badge.cls}">${esc(badge.label)}</span>
              <span class="ai-status-dot ${pubMeta.cls}">${esc(pubMeta.label)}</span>
              ${hasConflict ? '<span class="admin-badge-warn">Conflict</span>' : ''}
            </div>
          </div>
          <div class="ai-rule-actions">
            ${
              canEditRule
                ? `<button type="button" class="js-edit-rule btn-admin-secondary btn-admin-sm" data-id="${esc(r.id)}">Edit</button>
                   <button type="button" class="js-toggle-rule btn-admin-secondary btn-admin-sm" data-id="${esc(r.id)}">${r.active !== false ? 'Pause' : 'Enable'}</button>
                   <button type="button" class="js-del-rule btn-admin-danger btn-admin-sm" data-id="${esc(r.id)}" title="Delete rule">×</button>`
                : ''
            }
          </div>
        </div>
        <div class="rule-card-body">${esc(r.content)}</div>
        ${r.publicationError ? `<div class="ai-proposal-error">${esc(r.publicationError)}</div>` : ''}
        ${r.updatedAt ? `<div class="rule-card-meta">${r.scope === 'public' && r.publishedAt && pubMeta.label === 'Published' ? `Published ${esc(formatRelativeTime(r.publishedAt))} · ` : ''}Updated ${esc(formatRelativeTime(r.updatedAt))}</div>` : ''}
      </div>
    `;
      })
      .join('');

    wrap.querySelectorAll('.js-edit-rule-content').forEach((ta) => {
      bindAutoResizeTextarea(ta, 84, 300);
    });

    wrap.querySelectorAll('.js-edit-rule').forEach((btn) => {
      btn.addEventListener('click', () => {
        editingRuleId = btn.getAttribute('data-id');
        renderInstructions();
      });
    });

    wrap.querySelectorAll('.js-cancel-edit-rule').forEach((btn) => {
      btn.addEventListener('click', () => {
        editingRuleId = null;
        renderInstructions();
      });
    });

    wrap.querySelectorAll('.js-save-edit-rule').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const id = btn.getAttribute('data-id');
        const box = btn.closest('.ai-rule-edit-box');
        const title = box?.querySelector('.js-edit-rule-title')?.value.trim() || '';
        const scope = box?.querySelector('.js-edit-rule-scope')?.value || 'private';
        const content = box?.querySelector('.js-edit-rule-content')?.value.trim() || '';
        if (!content) {
          window.Admin.showToast('Instruction content cannot be empty', 'error');
          return;
        }
        window.Admin.setButtonBusy(btn, true, 'Saving...');
        try {
          const res = await window.api.updateAdminAiInstruction(id, {
            title: title || content.slice(0, 48),
            scope,
            content
          });
          editingRuleId = null;
          if (res?.instruction?.publicationStatus === 'failed') {
            window.Admin.showToast(res.instruction.publicationError || 'Rule saved locally, but publication verification failed.', 'error');
          } else if (res?.conflicts?.length) {
            window.Admin.showToast(`Updated rule — ${res.conflicts.length} conflict warning(s) flagged.`, 'info');
          } else {
            window.Admin.showToast('Instruction updated', 'success');
          }
          await loadAll();
        } catch (err) {
          window.Admin.showToast(err.message || 'Update failed', 'error');
        } finally {
          window.Admin.setButtonBusy(btn, false);
        }
      });
    });

    wrap.querySelectorAll('.js-toggle-rule').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const id = btn.getAttribute('data-id');
        const rule = combined.find((x) => x.id === id);
        if (!rule) return;
        window.Admin.setButtonBusy(btn, true);
        try {
          const res = await window.api.updateAdminAiInstruction(rule.id, { active: rule.active === false });
          if (res?.instruction?.publicationStatus === 'failed') {
            window.Admin.showToast(res.instruction.publicationError || 'Publication state check failed', 'error');
          } else {
            window.Admin.showToast(rule.active === false ? 'Instruction enabled' : 'Instruction paused', 'info');
          }
          await loadAll();
        } catch (err) {
          window.Admin.showToast(err.message || 'Update failed', 'error');
        } finally {
          window.Admin.setButtonBusy(btn, false);
        }
      });
    });

    wrap.querySelectorAll('.js-del-rule').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const id = btn.getAttribute('data-id');
        if (!id) return;
        const ok = await window.Admin.confirm({
          title: 'Delete Instruction',
          message: 'Delete this instruction? If it is a Public AI rule, it will immediately stop applying on the public site.',
          confirmLabel: 'Delete Rule',
          dangerous: true
        });
        if (!ok) return;
        window.Admin.setButtonBusy(btn, true);
        try {
          await window.api.deleteAdminAiInstruction(id);
          window.Admin.showToast('Instruction removed', 'success');
          await loadAll();
        } catch (err) {
          window.Admin.showToast(err.message || 'Delete failed', 'error');
        } finally {
          window.Admin.setButtonBusy(btn, false);
        }
      });
    });
  }

  function renderSiteHealthAndIncomplete() {
    const healthWrap = document.getElementById('aiHealthGrid');
    const h = aiState.siteHealthSummary || {};
    if (healthWrap) {
      const pills = [
        { label: 'Projects', value: `${h.publishedProjects || 0} pub / ${h.draftProjects || 0} draft`, prompt: 'Inspect all published and draft projects and summarize their completeness.' },
        { label: 'Blogs', value: `${h.publishedBlogs || 0} pub / ${h.draftBlogs || 0} draft`, prompt: 'Inspect all blog posts, comments, and suggest any content improvements.' },
        { label: 'About & Hero', value: h.aboutReady && h.heroReady ? 'Ready' : 'Needs Check', prompt: 'Inspect my Hero, About section, and Discovery Ring copy and suggest improvements.' },
        { label: 'Public AI', value: `${h.publicInstructions || 0} active rule(s)`, prompt: 'Audit what my Public AI currently knows and how active Public AI instructions guide visitors.' }
      ];
      healthWrap.innerHTML = pills
        .map(
          (item) => `
          <button type="button" class="ai-health-pill js-health-inspect" data-prompt="${esc(item.prompt)}">
            <span class="ai-health-label">${esc(item.label)}</span>
            <strong class="ai-health-val">${esc(item.value)}</strong>
          </button>`
        )
        .join('');

      healthWrap.querySelectorAll('.js-health-inspect').forEach((btn) => {
        btn.addEventListener('click', () => {
          const modeSel = document.getElementById('aiChatMode');
          if (modeSel) modeSel.value = 'inspect';
          setPromptValue(btn.getAttribute('data-prompt') || '');
        });
      });
    }

    const wrap = document.getElementById('aiIncompleteList');
    const badge = document.getElementById('aiGapBadge');
    const list = aiState.incompleteProjects || [];
    if (badge) badge.textContent = String(list.length);
    if (!wrap) return;
    if (!list.length) {
      wrap.innerHTML = '<div class="activity-empty ai-empty-compact">All projects have complete records.</div>';
      return;
    }
    wrap.innerHTML = list
      .map((p) => {
        const labels = (p.missingFields || []).map(formatMissingField).filter(Boolean);
        return `
      <button type="button" class="gap-btn js-focus-gap" data-id="${esc(p._id)}">
        <div class="rule-card-head">
          <strong class="gap-btn-title">${esc(p.title)}</strong>
          <span class="admin-badge-warn">${labels.length} missing</span>
        </div>
        <div class="gap-btn-missing">Missing: ${esc(labels.join(', '))}</div>
      </button>
    `;
      })
      .join('');

    wrap.querySelectorAll('.js-focus-gap').forEach((btn) => {
      btn.addEventListener('click', () => {
        const sel = document.getElementById('aiFocusProject');
        if (sel) sel.value = btn.getAttribute('data-id') || '';
        setPromptValue('What information is missing from this project and what details do you need from me to fill it in cleanly?');
      });
    });
  }

  function sanitizeSafeErrorText(msg, category = '') {
    const raw = String(msg || '').trim();
    const looksRaw =
      /[{<>}\n]|quotaMetric|quotaViolations|RESOURCE_EXHAUSTED|free_tier|stack|exception|at\s+[a-z0-9_]+\s*\(|generativelanguage|googleapis|api\.groq/i.test(raw) ||
      raw.length > 160;
    if (raw && !looksRaw) return raw;
    const cat = String(category || '').toLowerCase();
    if (cat === 'rate_limit' || /429|resource[_\s-]?exhausted|quota/i.test(raw)) return 'Provider quota reached. Temporary cooldown active.';
    if (cat === 'model_not_found' || cat === 'permanently_unsupported' || /404|not supported/i.test(raw)) return 'Model no longer supported.';
    if (cat === 'timeout' || cat === 'network_error') return 'Connection problem.';
    if (cat === 'provider_error' || cat === 'degraded') return 'Model temporarily unavailable.';
    return 'AI service temporarily unavailable.';
  }

  function renderChatErrorBannerHtml() {
    if (!lastChatError) return '';
    const safeMsg = sanitizeSafeErrorText(lastChatError.message, lastChatError.errorCategory);
    return `
      <div class="ai-chat-error-banner" id="aiChatErrorBanner" role="alert">
        <div class="ai-chat-error-main">
          <span class="material-symbols-outlined ai-chat-error-icon" aria-hidden="true">info</span>
          <span class="ai-chat-error-msg">${esc(safeMsg)}</span>
        </div>
        <div class="ai-chat-error-actions">
          ${lastChatError.retryable !== false ? '<button type="button" class="btn-admin-secondary btn-admin-sm js-retry-ai-prompt">Retry</button>' : ''}
          <button type="button" class="btn-admin-secondary btn-admin-sm js-dismiss-ai-error">Dismiss</button>
        </div>
      </div>
    `;
  }

  function renderMessages() {
    const feed = document.getElementById('aiChatFeed');
    if (!feed) return;
    const msgs = aiState.messages || [];
    const md = window.GeeoohMarkdown;

    if (!msgs.length) {
      const callerFirst = esc((currentUser?.name || '').trim().split(/\s+/)[0] || '');
      const greetingPrefix = callerFirst ? `Hello ${callerFirst}!` : 'Hello!';
      const welcomeCopy =
        currentRole === 'viewer'
          ? `${greetingPrefix} You're signed in with <strong>Viewer (Read-Only)</strong> access. Ask questions across the portfolio, inspect projects or routes, or use <strong>Prompt Studio</strong> to draft structured prompts.`
          : currentRole === 'editor'
            ? `${greetingPrefix} You're signed in as <strong>Editor</strong> on Ganiyu Usman's portfolio. Ask questions, inspect projects or blogs, use <strong>Prompt Studio</strong>, or stage content updates for review.`
            : `${greetingPrefix} Ask anything across your portfolio, codebase, strategy, or bugs — switch to <strong>Prompt Studio</strong> to craft structured prompts, or ask me to stage coordinated multi-step updates for your approval.`;
      feed.innerHTML =
        '<div class="chat-message admin admin-ai-bubble assistant">' +
          '<div class="chat-sender-label">GEEOOH Copilot</div>' +
          `<div class="message-bubble"><div class="message-content">${welcomeCopy}</div></div>` +
        '</div>' +
        renderChatErrorBannerHtml();
    } else {
      feed.innerHTML =
        msgs
          .map((m) => {
            const isUser = m.role === 'user' || m.role === 'admin';
            const rawContent = String(m.content || '');
            const safeDisplayContent = (!isUser && /RESOURCE_EXHAUSTED|quotaMetric|quotaViolations|"status"\s*:\s*"RESOURCE_EXHAUSTED"|"code"\s*:\s*429/i.test(rawContent))
              ? sanitizeSafeErrorText(rawContent, 'rate_limit')
              : rawContent;
            const bodyHtml = !isUser && md && typeof md.render === 'function'
              ? `<div class="ai-md-body">${md.render(safeDisplayContent)}</div>`
              : `<div class="ai-md-prewrap">${esc(safeDisplayContent)}</div>`;
            const senderLabel = isUser
              ? (m.actorName
                  ? (m.actorRole ? `${m.actorName} (${m.actorRole})` : m.actorName)
                  : (currentUser?.name || 'Admin Team'))
              : 'GEEOOH Copilot';
            const timeStr = m.createdAt
              ? new Date(m.createdAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
              : '';
            const modeTag = !isUser && m.mode && m.mode !== 'auto'
              ? `<span class="ai-msg-mode-pill">${esc(m.mode)}</span>`
              : '';
            const modelInfo = !isUser ? (m.modelUsed || (m.model ? { provider: m.provider || 'gemini', model: m.model, apiMethod: m.apiMethod } : null)) : null;
            const fb = !isUser ? (m.fallbackInfo || (modelInfo?.usedFallback ? { usedFallback: true, originalModel: modelInfo.originalModel, activeModel: modelInfo.model } : null)) : null;
            const fallbackNotice = fb && fb.usedFallback && fb.activeModel
              ? `<div class="ai-fallback-notice">${fb.originalModel ? `Switched automatically from ${esc(fb.originalModel)} to ${esc(fb.activeModel)}.` : `Handled automatically by compatible model ${esc(fb.activeModel)}.`}</div>`
              : '';
            const modelTag = modelInfo && modelInfo.model
              ? `<span class="ai-msg-model-meta">${esc(formatProviderLabel(modelInfo.provider))} · ${esc(modelInfo.model)}${modelInfo.apiMethod ? ` · ${esc(modelInfo.apiMethod)}` : ''}${modelInfo.usedFallback ? ' · fallback' : ''}</span>`
              : '';
            const refineBtn = !isUser && m.promptArtifact
              ? `<button type="button" class="btn-admin-secondary btn-admin-sm js-refine-prompt" data-msg="${esc(m.id)}">Refine Prompt</button>`
              : '';

            return `
          <div class="chat-message ${isUser ? 'user' : 'admin'} admin-ai-bubble ${isUser ? 'user' : 'assistant'}">
            <div class="chat-sender-label">${esc(senderLabel)} ${modeTag}</div>
            <div class="message-bubble">${fallbackNotice}<div class="message-content">${bodyHtml}</div></div>
            <div class="ai-msg-footer">
              <div class="ai-msg-footer-meta">
                ${timeStr ? `<span class="message-time ai-bubble-time">${esc(timeStr)}</span>` : ''}
                ${modelTag}
              </div>
              ${refineBtn}
            </div>
          </div>
        `;
          })
          .join('') +
        renderChatErrorBannerHtml();
    }

    if (md && typeof md.wireInteractive === 'function') {
      md.wireInteractive(feed);
    }

    feed.querySelectorAll('.js-refine-prompt').forEach((btn) => {
      btn.addEventListener('click', () => {
        const modeSel = document.getElementById('aiChatMode');
        if (modeSel) modeSel.value = 'prompt';
        setPromptValue('Refine the prompt above to tighten constraints, file references, and acceptance checks for: ');
      });
    });

    feed.querySelector('.js-retry-ai-prompt')?.addEventListener('click', () => {
      const form = document.getElementById('aiChatForm');
      if (form) form.requestSubmit();
    });

    feed.querySelector('.js-dismiss-ai-error')?.addEventListener('click', () => {
      lastChatError = null;
      renderMessages();
    });

    feed.scrollTop = feed.scrollHeight;
  }

  function renderProposalCard(p, isHistory = false) {
    const status = p.status || 'pending';
    const isPending = status === 'pending' || status === 'draft';
    const statusCls =
      status === 'applied'
        ? 'admin-badge-ok'
        : status === 'failed'
          ? 'admin-badge-danger'
          : isPending
            ? 'admin-badge-warn'
            : 'admin-role-pill';

    const showRejectBox = isPending && rejectingProposalId === p.id;
    const entityLabel = p.entityType ? String(p.entityType).replace(/_/g, ' ') : '';
    const hasCurrentVal = p.currentValue !== null && p.currentValue !== undefined;
    const proposedObj = p.proposedValue || p.patch || {};
    const validBadge = p.validationStatus === 'valid'
      ? '<span class="ai-valid-pill">Validated</span>'
      : '';

    return `
      <div class="ai-proposal-card">
        <div class="ai-proposal-head">
          <div class="ai-proposal-title-wrap">
            <strong>${esc(p.targetLabel || p.actionType)}</strong>
            ${entityLabel ? `<span class="ai-entity-pill">${esc(entityLabel)}</span>` : ''}
            <span class="table-badge featured-inline-pill">${esc(p.actionType)}</span>
            ${validBadge}
            ${p.batchTitle ? `<span class="ai-batch-step-pill">Step ${Number(p.stepIndex || 1)}</span>` : ''}
          </div>
          <span class="${statusCls}">${esc(status)}</span>
        </div>
        <p class="ai-proposal-meta">${esc(p.summary)}</p>
        ${p.reason ? `<div class="ai-proposal-reason"><strong>Rationale:</strong> ${esc(p.reason)}</div>` : ''}
        ${p.resolutionNote ? `<div class="ai-proposal-reason"><strong>Resolution Note:</strong> ${esc(p.resolutionNote)}</div>` : ''}
        ${p.error ? `<div class="ai-proposal-error">Error: ${esc(p.error)}</div>` : ''}
        <div class="ai-proposal-diff-grid">
          <div class="ai-proposal-diff-col">
            <div class="ai-diff-label">Current Value</div>
            <pre>${esc(hasCurrentVal ? JSON.stringify(p.currentValue, null, 2) : 'New item / not yet set')}</pre>
          </div>
          <div class="ai-proposal-diff-col">
            <div class="ai-diff-label">Proposed Change</div>
            <pre>${esc(JSON.stringify(proposedObj, null, 2))}</pre>
          </div>
        </div>
        ${
          (p.requestedByName || p.requestedByEmail)
            ? `<div class="rule-card-meta">Requested by ${esc(p.requestedByName || p.requestedByEmail)}${p.requestedByRole ? ` (${esc(p.requestedByRole)})` : ''}</div>`
            : ''
        }
        ${
          isHistory && p.resolvedAt
            ? `<div class="rule-card-meta">${p.status === 'applied' ? 'Approved &amp; applied' : 'Resolved'} ${esc(formatRelativeTime(p.resolvedAt))}${p.approvedByName || p.resolvedByName || p.resolvedBy ? ` by ${esc(p.approvedByName || p.resolvedByName || p.resolvedBy)}` : ''}${p.resolvedByRole ? ` (${esc(p.resolvedByRole)})` : ''}</div>`
            : ''
        }
        ${
          showRejectBox
            ? `<div class="ai-reject-reason-box">
                 <input type="text" class="ai-field-input js-reject-reason-input" placeholder="Optional rejection reason..." />
                 <div class="ai-proposal-actions">
                   <button type="button" class="btn-admin-secondary btn-admin-sm js-cancel-reject-box">Back</button>
                   <button type="button" class="btn-admin-danger btn-admin-sm js-confirm-reject-prop" data-id="${esc(p.id)}">Confirm Reject</button>
                 </div>
               </div>`
            : isPending && canActOnProposal(p)
              ? `<div class="ai-proposal-actions">
                   <button type="button" class="btn-admin-secondary btn-admin-sm js-cancel-prop" data-id="${esc(p.id)}">Cancel</button>
                   <button type="button" class="btn-admin-secondary btn-admin-sm js-open-reject-prop" data-id="${esc(p.id)}">Reject</button>
                   <button type="button" class="btn-admin-primary btn-admin-sm js-approve-prop" data-id="${esc(p.id)}">Approve &amp; Apply</button>
                 </div>`
              : isPending && currentRole === 'editor'
                ? `<div class="rule-card-meta">Administrator approval required for this action type.</div>`
                : ''
        }
      </div>
    `;
  }

  function renderProposals() {
    const pendingWrap = document.getElementById('aiProposalsList');
    const historyWrap = document.getElementById('aiProposalHistoryList');
    const pendingBadge = document.getElementById('aiProposalsBadge');
    const historyBadge = document.getElementById('aiHistoryBadge');
    const tabPending = document.getElementById('tabPendingProps');
    const tabHistory = document.getElementById('tabHistoryProps');

    const pending = aiState.pendingProposals || [];
    const history = aiState.proposalHistory || [];

    if (pendingBadge) pendingBadge.textContent = String(pending.length);
    if (historyBadge) historyBadge.textContent = String(history.length);

    if (tabPending) tabPending.classList.toggle('active', activeProposalTab === 'pending');
    if (tabHistory) tabHistory.classList.toggle('active', activeProposalTab === 'history');
    if (pendingWrap) pendingWrap.classList.toggle('is-hidden', activeProposalTab !== 'pending');
    if (historyWrap) historyWrap.classList.toggle('is-hidden', activeProposalTab !== 'history');

    if (pendingWrap) {
      if (!pending.length) {
        pendingWrap.innerHTML =
          '<div class="activity-empty">No pending proposals awaiting approval. Resolved proposals live in History.</div>';
      } else {
        // Group multi-step batches cleanly
        const batches = new Map();
        const standalone = [];
        pending.forEach((p) => {
          if (p.batchId) {
            if (!batches.has(p.batchId)) batches.set(p.batchId, []);
            batches.get(p.batchId).push(p);
          } else {
            standalone.push(p);
          }
        });

        let html = '';
        batches.forEach((items, batchId) => {
          const sorted = [...items].sort((a, b) => (a.stepIndex || 0) - (b.stepIndex || 0));
          const title = sorted[0]?.batchTitle || 'Coordinated Multi-Step Plan';
          const showBatchReject = rejectingBatchId === batchId;
          const canActBatch = sorted.some((item) => canActOnProposal(item));
          html += `<div class="ai-batch-group">
            <div class="ai-batch-head">
              <div>
                <strong>${esc(title)}</strong>
                <span class="ai-batch-count">${sorted.length} step${sorted.length === 1 ? '' : 's'}</span>
              </div>
              ${
                canActBatch && sorted.length > 1
                  ? `<div class="ai-batch-actions">
                       <button type="button" class="btn-admin-secondary btn-admin-sm js-open-reject-batch" data-batch="${esc(batchId)}">Reject All</button>
                       <button type="button" class="btn-admin-primary btn-admin-sm js-approve-batch" data-batch="${esc(batchId)}">Approve All &amp; Apply</button>
                     </div>`
                  : ''
              }
            </div>
            ${
              showBatchReject
                ? `<div class="ai-reject-reason-box">
                     <input type="text" class="ai-field-input js-reject-batch-reason" placeholder="Optional reason for rejecting this batch..." />
                     <div class="ai-proposal-actions">
                       <button type="button" class="btn-admin-secondary btn-admin-sm js-cancel-reject-batch">Back</button>
                       <button type="button" class="btn-admin-danger btn-admin-sm js-confirm-reject-batch" data-batch="${esc(batchId)}">Confirm Reject Batch</button>
                     </div>
                   </div>`
                : ''
            }
            <div class="ai-batch-items">${sorted.map((p) => renderProposalCard(p, false)).join('')}</div>
          </div>`;
        });

        html += standalone.map((p) => renderProposalCard(p, false)).join('');
        pendingWrap.innerHTML = html;
        wireProposalEvents(pendingWrap);
      }
    }

    if (historyWrap) {
      if (!history.length) {
        historyWrap.innerHTML = '<div class="activity-empty">No resolved proposals yet.</div>';
      } else {
        historyWrap.innerHTML = history.slice(0, 30).map((p) => renderProposalCard(p, true)).join('');
      }
    }
  }

  function wireProposalEvents(wrap) {
    wrap.querySelectorAll('.js-approve-prop').forEach((btn) => {
      btn.addEventListener('click', async () => {
        window.Admin.setButtonBusy(btn, true, 'Applying...');
        try {
          const res = await window.api.approveAdminAiProposal(btn.getAttribute('data-id'));
          if (res?.success) {
            window.Admin.showToast('Proposal approved and applied!', 'success');
            await loadAll();
          } else {
            window.Admin.showToast(res?.message || 'Approval failed', 'error');
            await loadAll();
          }
        } catch (err) {
          window.Admin.showToast(err.message || 'Approval failed', 'error');
          await loadAll();
        } finally {
          window.Admin.setButtonBusy(btn, false);
        }
      });
    });

    wrap.querySelectorAll('.js-open-reject-prop').forEach((btn) => {
      btn.addEventListener('click', () => {
        rejectingProposalId = btn.getAttribute('data-id');
        rejectingBatchId = null;
        renderProposals();
      });
    });

    wrap.querySelectorAll('.js-cancel-reject-box').forEach((btn) => {
      btn.addEventListener('click', () => {
        rejectingProposalId = null;
        renderProposals();
      });
    });

    wrap.querySelectorAll('.js-confirm-reject-prop').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const box = btn.closest('.ai-reject-reason-box');
        const reason = box?.querySelector('.js-reject-reason-input')?.value.trim() || '';
        window.Admin.setButtonBusy(btn, true, 'Rejecting...');
        try {
          const res = await window.api.rejectAdminAiProposal(btn.getAttribute('data-id'), reason);
          rejectingProposalId = null;
          if (res?.success) {
            window.Admin.showToast('Proposal rejected and moved to History', 'info');
            await loadAll();
          }
        } catch (err) {
          window.Admin.showToast(err.message || 'Reject failed', 'error');
        } finally {
          window.Admin.setButtonBusy(btn, false);
        }
      });
    });

    wrap.querySelectorAll('.js-cancel-prop').forEach((btn) => {
      btn.addEventListener('click', async () => {
        window.Admin.setButtonBusy(btn, true, 'Cancelling...');
        try {
          const res = await window.api.cancelAdminAiProposal(btn.getAttribute('data-id'), 'Cancelled by owner');
          if (res?.success) {
            window.Admin.showToast('Proposal cancelled', 'info');
            await loadAll();
          }
        } catch (err) {
          window.Admin.showToast(err.message || 'Cancel failed', 'error');
        } finally {
          window.Admin.setButtonBusy(btn, false);
        }
      });
    });

    wrap.querySelectorAll('.js-approve-batch').forEach((btn) => {
      btn.addEventListener('click', async () => {
        window.Admin.setButtonBusy(btn, true, 'Applying batch...');
        try {
          const res = await window.api.approveAdminAiBatch(btn.getAttribute('data-batch'));
          if (res?.success) {
            window.Admin.showToast(`Applied ${res.appliedCount || 0} batch step(s)${res.failedCount ? ` (${res.failedCount} failed)` : ''}`, res.failedCount ? 'info' : 'success');
            await loadAll();
          } else {
            window.Admin.showToast(res?.message || 'Batch apply failed', 'error');
            await loadAll();
          }
        } catch (err) {
          window.Admin.showToast(err.message || 'Batch apply failed', 'error');
          await loadAll();
        } finally {
          window.Admin.setButtonBusy(btn, false);
        }
      });
    });

    wrap.querySelectorAll('.js-open-reject-batch').forEach((btn) => {
      btn.addEventListener('click', () => {
        rejectingBatchId = btn.getAttribute('data-batch');
        rejectingProposalId = null;
        renderProposals();
      });
    });

    wrap.querySelectorAll('.js-cancel-reject-batch').forEach((btn) => {
      btn.addEventListener('click', () => {
        rejectingBatchId = null;
        renderProposals();
      });
    });

    wrap.querySelectorAll('.js-confirm-reject-batch').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const box = btn.closest('.ai-reject-reason-box');
        const reason = box?.querySelector('.js-reject-batch-reason')?.value.trim() || '';
        window.Admin.setButtonBusy(btn, true, 'Rejecting batch...');
        try {
          const res = await window.api.rejectAdminAiBatch(btn.getAttribute('data-batch'), reason);
          rejectingBatchId = null;
          if (res?.success) {
            window.Admin.showToast(`Rejected ${res.rejectedCount || 0} proposal(s)`, 'info');
            await loadAll();
          }
        } catch (err) {
          window.Admin.showToast(err.message || 'Batch reject failed', 'error');
        } finally {
          window.Admin.setButtonBusy(btn, false);
        }
      });
    });
  }

  async function runLivePublicRuleTest(customPrompt) {
    const panel = document.getElementById('aiRuleTestPanel');
    if (!panel) return;
    const testPrompt = String(customPrompt || lastRuleTestPrompt || 'How was GEEOOH formed?').trim();
    lastRuleTestPrompt = testPrompt;

    panel.classList.remove('is-hidden');
    panel.dataset.loaded = '1';
    panel.innerHTML = `
      <div class="ai-test-panel-head">
        <strong>Live Public AI Rule Check</strong>
        <button type="button" class="btn-admin-secondary btn-admin-sm js-close-test-panel">Close</button>
      </div>
      <div class="ai-test-query-row">
        <input type="text" id="aiLiveTestPromptInput" class="ai-field-input" value="${esc(testPrompt)}" placeholder="Ask a test visitor question..." aria-label="Visitor test question" />
        <button type="button" id="runLiveRuleTestBtn" class="btn-admin-primary btn-admin-sm" disabled>Testing...</button>
      </div>
      <div class="activity-empty ai-empty-compact">Evaluating active Public AI policies against live visitor AI...</div>
    `;
    panel.querySelector('.js-close-test-panel')?.addEventListener('click', () => panel.classList.add('is-hidden'));

    try {
      const res = await window.api.testAdminAiInstruction({ testPrompt, runLivePublicAi: true });
      const pv = res?.preview;
      if (!pv) throw new Error('No preview returned');

      const md = window.GeeoohMarkdown;
      const replyHtml = pv.actualPublicReply
        ? (md && typeof md.render === 'function' ? md.render(pv.actualPublicReply) : `<div class="ai-md-prewrap">${esc(pv.actualPublicReply)}</div>`)
        : `<div class="ai-proposal-error">${esc(pv.publicTestError || 'Live Public AI provider unavailable right now.')}</div>`;

      const appliedListHtml = (pv.publicRulesApplied || []).length
        ? `<ul class="ai-test-rule-list">${pv.publicRulesApplied.map((r) => `<li><strong>${esc(r.title)}</strong>: ${esc(r.content)}</li>`).join('')}</ul>`
        : '<div class="ai-card-sub">No active published Public AI rules currently enforced.</div>';

      const excludedList = [
        ...(pv.privateRulesExcludedFromPublic || []),
        ...(pv.temporaryRulesExcludedFromPublic || [])
      ];

      panel.innerHTML = `
        <div class="ai-test-panel-head">
          <strong>Live Public AI Verification</strong>
          <button type="button" class="btn-admin-secondary btn-admin-sm js-close-test-panel">Close</button>
        </div>
        <div class="ai-test-query-row">
          <input type="text" id="aiLiveTestPromptInput" class="ai-field-input" value="${esc(pv.testPrompt || testPrompt)}" placeholder="Ask a test visitor question..." aria-label="Visitor test question" />
          <button type="button" id="runLiveRuleTestBtn" class="btn-admin-primary btn-admin-sm">Run Live Check</button>
        </div>
        <p class="ai-card-sub">
          Public AI enforces <strong>${pv.publicVisibleCount}</strong> published Public rule(s).
          <strong>${pv.privateHiddenFromPublicCount}</strong> Private and <strong>${pv.temporaryHiddenFromPublicCount}</strong> Temporary rule(s) remain isolated from visitors.
        </p>
        <div class="ai-test-snippet">
          <strong>Actual Public AI Reply ${pv.publicProvider ? `(${esc(pv.publicProvider)}${pv.publicModel ? ' · ' + esc(pv.publicModel) : ''})` : ''}:</strong>
          <div class="ai-test-live-reply">${replyHtml}</div>
        </div>
        <div class="ai-test-snippet">
          <strong>Published Public Rules Enforced:</strong>
          ${appliedListHtml}
        </div>
        ${
          excludedList.length
            ? `<div class="ai-test-snippet"><strong>Excluded Private/Temp Rules (${excludedList.length}):</strong> ${excludedList.map((r) => `<span class="ai-batch-step-pill">${esc(r.title)} (${esc(r.scope)})</span>`).join(' ')}</div>`
            : ''
        }
      `;

      panel.querySelector('.js-close-test-panel')?.addEventListener('click', () => panel.classList.add('is-hidden'));
      panel.querySelector('#runLiveRuleTestBtn')?.addEventListener('click', () => {
        const val = panel.querySelector('#aiLiveTestPromptInput')?.value.trim();
        runLivePublicRuleTest(val || 'How was GEEOOH formed?');
      });
      panel.querySelector('#aiLiveTestPromptInput')?.addEventListener('keydown', (ev) => {
        if (ev.key === 'Enter') {
          ev.preventDefault();
          const val = ev.target.value.trim();
          runLivePublicRuleTest(val || 'How was GEEOOH formed?');
        }
      });
    } catch (err) {
      window.Admin.showToast(err.message || 'Rule preview failed', 'error');
      panel.innerHTML = `
        <div class="ai-test-panel-head">
          <strong>Live Public AI Verification</strong>
          <button type="button" class="btn-admin-secondary btn-admin-sm js-close-test-panel">Close</button>
        </div>
        <div class="ai-test-query-row">
          <input type="text" id="aiLiveTestPromptInput" class="ai-field-input" value="${esc(testPrompt)}" placeholder="Ask a test visitor question..." aria-label="Visitor test question" />
          <button type="button" id="runLiveRuleTestBtn" class="btn-admin-primary btn-admin-sm">Retry Check</button>
        </div>
        <div class="ai-proposal-error">${esc(err.message || 'Rule preview failed.')}</div>
      `;
      panel.querySelector('.js-close-test-panel')?.addEventListener('click', () => panel.classList.add('is-hidden'));
      panel.querySelector('#runLiveRuleTestBtn')?.addEventListener('click', () => {
        const val = panel.querySelector('#aiLiveTestPromptInput')?.value.trim();
        runLivePublicRuleTest(val || 'How was GEEOOH formed?');
      });
    }
  }

  // ===== AI MODEL CONTROL CENTRE RENDERERS & HANDLERS =====
  function renderModelControlCentre() {
    if (!modelOverview) return;
    renderCredsSummary();
    renderDiscoveredModelsPanel();
    renderTaskRoutingPanel();
    renderUsageAndErrorsPanel();
    renderSecurityApiPanel();
    syncMcTabsUi();
  }

  function syncMcTabsUi() {
    document.querySelectorAll('#aiModelCentreTabs [data-mc-tab]').forEach((btn) => {
      const isCur = btn.getAttribute('data-mc-tab') === activeMcTab;
      btn.classList.toggle('active', isCur);
      btn.setAttribute('aria-selected', isCur ? 'true' : 'false');
    });
    document.querySelectorAll('.ai-mc-panel[data-mc-panel]').forEach((panel) => {
      panel.classList.toggle('is-hidden', panel.getAttribute('data-mc-panel') !== activeMcTab);
    });
  }

  function renderCredsSummary() {
    const wrap = document.getElementById('aiCredsSummaryRow');
    if (!wrap || !modelOverview) return;
    const creds = modelOverview.credentials || {};
    const cfg = modelOverview.config || {};

    const card = (key) => {
      const c = creds[key] || {};
      const disc = cfg.discovery?.[key] || {};
      const report = lastCredentialReport?.[key];
      const count = Array.isArray(disc.models) ? disc.models.filter((m) => m.usableForCopilot).length : 0;
      const total = Array.isArray(disc.models) ? disc.models.length : 0;
      const badgeCls = report
        ? (report.valid ? 'admin-badge-ok' : 'admin-badge-danger')
        : (c.configured ? 'admin-badge-ok' : 'admin-badge-warn');
      const badgeText = report
        ? (report.valid ? 'Verified' : 'Verification Failed')
        : (c.configured ? 'Secret Configured' : 'Not Configured');

      return `
        <div class="ai-cred-chip-card">
          <div class="ai-cred-chip-top">
            <strong>${esc(c.label || key)}</strong>
            <span class="${badgeCls}">${esc(badgeText)}</span>
          </div>
          <div class="rule-card-meta">
            ${count}/${total} usable models discovered${disc.lastDiscoveredAt ? ` · Refreshed ${esc(formatRelativeTime(disc.lastDiscoveredAt))}` : ''}
          </div>
          ${report?.message ? `<div class="ai-cred-msg">${esc(report.message)}</div>` : ''}
          ${disc.lastError && !report ? `<div class="ai-proposal-error">${esc(disc.lastError)}</div>` : ''}
        </div>
      `;
    };

    wrap.innerHTML = card('gemini') + card('groq');
  }

  function renderDiscoveredModelsPanel() {
    const grid = document.getElementById('aiModelsGrid');
    const badge = document.getElementById('aiDiscoveredCountBadge');
    const all = getDiscoveredAllModels();
    const cfg = modelOverview?.config || {};
    const healthMap = cfg.modelHealth || {};
    const isAdmin = currentRole === 'admin';

    if (badge) badge.textContent = String(all.length);
    if (!grid) return;

    const filtered = all.filter((m) => {
      if (modelFilterProvider === 'gemini' && m.provider !== 'gemini') return false;
      if (modelFilterProvider === 'groq' && m.provider !== 'groq') return false;
      if (modelFilterProvider === 'usable' && !m.usableForCopilot) return false;
      if (modelSearchQuery) {
        const capsText = Object.entries(m.capabilities || {})
          .filter(([, v]) => Boolean(v))
          .map(([k]) => k)
          .join(' ');
        const hay = `${m.provider} ${m.id} ${m.displayName || ''} ${m.modalityCategory || ''} ${capsText}`.toLowerCase();
        if (!hay.includes(modelSearchQuery)) return false;
      }
      return true;
    });

    if (!filtered.length) {
      grid.innerHTML = `<div class="activity-empty ai-empty-compact">${all.length ? 'No models match your filter.' : 'No models discovered yet. Click Discover Models to query provider APIs.'}</div>`;
      return;
    }

    grid.innerHTML = filtered
      .map((m) => {
        const hk = `${m.provider}:${m.id}`;
        const h = healthMap[hk] || {};
        const isDefault = cfg.defaultProvider === m.provider && cfg.defaultModel === m.id;
        const isFallback = cfg.fallbackProvider === m.provider && cfg.fallbackModel === m.id;
        const testRes = modelTestResults[hk] || null;

        const effStatus = (m.isDeprecated || DEPRECATED_UI_MODEL_RE.test(m.id) || h.status === 'permanently_unsupported')
          ? 'permanently_unsupported'
          : (h.status || 'available');
        const cooldownMs = effStatus === 'temporarily_unavailable' && h.cooldownUntil ? Math.max(0, Date.parse(h.cooldownUntil) - Date.now()) : 0;
        const cooldownSec = Math.ceil(cooldownMs / 1000);

        let healthBadge = '<span class="admin-role-pill">Untested</span>';
        if (effStatus === 'permanently_unsupported') {
          healthBadge = '<span class="admin-badge-danger">Unsupported</span>';
        } else if (effStatus === 'temporarily_unavailable' && cooldownSec > 0) {
          healthBadge = `<span class="admin-badge-warn">Cooldown ${cooldownSec}s</span>`;
        } else if (effStatus === 'degraded') {
          healthBadge = `<span class="admin-badge-warn">Degraded</span>`;
        } else if (effStatus === 'available' && h.lastSuccessAt) {
          healthBadge = `<span class="admin-badge-ok">Available${h.lastLatencyMs ? ` · ${h.lastLatencyMs}ms` : ''}</span>`;
        } else if (effStatus === 'unavailable') {
          healthBadge = `<span class="admin-badge-warn">Degraded</span>`;
        }

        const capLabels = [
          m.capabilities?.text ? 'Text' : null,
          m.capabilities?.structuredOutput ? 'JSON' : null,
          m.capabilities?.toolCalling ? 'Tools' : null,
          m.capabilities?.multimodal ? 'Multimodal' : null,
          m.capabilities?.streaming ? 'Stream' : null,
          m.capabilities?.reasoning ? 'Reasoning' : null,
          m.capabilities?.interactionsApi ? 'Interactions' : null
        ].filter(Boolean);

        const checksHtml = testRes
          ? `
            <div class="ai-test-checks-box">
              <div class="ai-test-check-row">
                <span>Connectivity &amp; Auth</span>
                <strong class="${testRes.checks?.connectivityAndAuth?.ok ? 'nl-active-val' : 'ai-err-txt'}">${testRes.checks?.connectivityAndAuth?.ok ? 'PASS' : 'FAIL'}</strong>
              </div>
              <div class="ai-test-check-row">
                <span>Basic Text Generation</span>
                <strong class="${testRes.checks?.basicTextGeneration?.ok ? 'nl-active-val' : 'ai-err-txt'}">${testRes.checks?.basicTextGeneration?.ok ? `PASS (${testRes.checks?.basicTextGeneration?.latencyMs || 0}ms)` : 'FAIL'}</strong>
              </div>
              <div class="ai-test-check-row">
                <span>Structured JSON Output</span>
                <strong class="${testRes.checks?.structuredJsonOutput?.ok ? 'nl-active-val' : 'ai-err-txt'}">${testRes.checks?.structuredJsonOutput?.ok ? 'PASS' : 'FAIL'}</strong>
              </div>
              ${
                m.provider === 'gemini'
                  ? `<div class="ai-test-check-row">
                       <span>Interactions API</span>
                       <strong class="${testRes.checks?.interactionsApiCheck?.ok ? 'nl-active-val' : 'nl-muted-val'}">${testRes.checks?.interactionsApiCheck?.ok ? 'SUPPORTED' : 'NOT SUPPORTED'}</strong>
                     </div>`
                  : ''
              }
              <div class="rule-card-meta">${esc(sanitizeSafeErrorText(testRes.checks?.basicTextGeneration?.detail || testRes.checks?.connectivityAndAuth?.detail || '', testRes.checks?.basicTextGeneration?.errorCategory || ''))}</div>
            </div>
          `
          : '';

        return `
          <article class="ai-model-card ${isDefault ? 'is-default-model' : ''} ${!m.usableForCopilot ? 'is-specialized-model' : ''}">
            <div class="ai-model-card-head">
              <div class="ai-model-id-block">
                <div class="ai-model-badges-top">
                  <span class="ai-provider-pill is-${esc(m.provider)}">${esc(formatProviderLabel(m.provider))}</span>
                  <span class="ai-entity-pill">${esc(m.modalityCategory || 'text')}</span>
                  ${isDefault ? '<span class="admin-badge-ok">Global Default</span>' : ''}
                  ${isFallback ? '<span class="ai-batch-step-pill">Global Fallback</span>' : ''}
                </div>
                <strong class="ai-model-id">${esc(m.id)}</strong>
                ${m.displayName && m.displayName !== m.id ? `<span class="rule-card-meta">${esc(m.displayName)}</span>` : ''}
              </div>
              <div class="ai-model-health-col">${healthBadge}</div>
            </div>

            <div class="ai-cap-badges">
              ${capLabels.map((c) => `<span class="ai-cap-chip">${esc(c)}</span>`).join('')}
              ${!capLabels.length ? '<span class="rule-card-meta">Specialized modality</span>' : ''}
            </div>

            <div class="rule-card-meta">
              APIs: ${esc((m.apiMethodsSupported || []).join(', ') || 'specialized')}
              ${m.inputTokenLimit ? ` · Context: ${Number(m.inputTokenLimit).toLocaleString()} tok` : ''}
            </div>
            ${h.lastSuccessAt ? `<div class="rule-card-meta">Last OK: ${esc(formatRelativeTime(h.lastSuccessAt))} (${esc(h.lastApiMethod || '')})</div>` : ''}
            ${h.lastErrorMessage && effStatus !== 'available' ? `<div class="ai-proposal-error">${esc(sanitizeSafeErrorText(h.lastErrorMessage, h.lastErrorCategory))}</div>` : ''}
            ${checksHtml}

            <div class="ai-model-card-actions">
              <button type="button" class="btn-admin-secondary btn-admin-sm js-test-model" data-provider="${esc(m.provider)}" data-model="${esc(m.id)}" ${!isAdmin ? 'disabled' : ''}>Test Model</button>
              ${
                m.usableForCopilot && isAdmin
                  ? `<button type="button" class="btn-admin-primary btn-admin-sm js-set-default-model" data-provider="${esc(m.provider)}" data-model="${esc(m.id)}" ${isDefault ? 'disabled' : ''}>${isDefault ? 'Default' : 'Set Default'}</button>
                     <button type="button" class="btn-admin-secondary btn-admin-sm js-set-fallback-model" data-provider="${esc(m.provider)}" data-model="${esc(m.id)}" ${isFallback ? 'disabled' : ''}>${isFallback ? 'Fallback' : 'Set Fallback'}</button>`
                  : ''
              }
            </div>
          </article>
        `;
      })
      .join('');

    grid.querySelectorAll('.js-test-model').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const provider = btn.getAttribute('data-provider');
        const model = btn.getAttribute('data-model');
        window.Admin.setButtonBusy(btn, true, 'Testing...');
        try {
          const res = await window.api.testAdminAiModel({ provider, model });
          if (res?.testResult) {
            modelTestResults[`${provider}:${model}`] = res.testResult;
            window.Admin.showToast(
              res.testResult.ok ? `${model} passed connectivity & generation checks` : `${model} test reported issues`,
              res.testResult.ok ? 'success' : 'error'
            );
            await loadModelOverview();
          }
        } catch (err) {
          window.Admin.showToast(err.message || 'Model test failed', 'error');
        } finally {
          window.Admin.setButtonBusy(btn, false);
        }
      });
    });

    grid.querySelectorAll('.js-set-default-model').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const provider = btn.getAttribute('data-provider');
        const model = btn.getAttribute('data-model');
        window.Admin.setButtonBusy(btn, true, 'Saving...');
        try {
          const res = await window.api.updateAdminAiModelsConfig({ defaultProvider: provider, defaultModel: model });
          if (res?.success) {
            window.Admin.showToast(`Global default set to ${formatProviderLabel(provider)} / ${model}`, 'success');
            await loadModelOverview();
          }
        } catch (err) {
          window.Admin.showToast(err.message || 'Could not update default model', 'error');
        } finally {
          window.Admin.setButtonBusy(btn, false);
        }
      });
    });

    grid.querySelectorAll('.js-set-fallback-model').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const provider = btn.getAttribute('data-provider');
        const model = btn.getAttribute('data-model');
        window.Admin.setButtonBusy(btn, true, 'Saving...');
        try {
          const res = await window.api.updateAdminAiModelsConfig({ fallbackProvider: provider, fallbackModel: model });
          if (res?.success) {
            window.Admin.showToast(`Global fallback set to ${formatProviderLabel(provider)} / ${model}`, 'success');
            await loadModelOverview();
          }
        } catch (err) {
          window.Admin.showToast(err.message || 'Could not update fallback model', 'error');
        } finally {
          window.Admin.setButtonBusy(btn, false);
        }
      });
    });
  }

  function buildUsableModelOptionsHtml(selectedProvider, selectedModel, includeAuto = false, autoLabel = 'Use Global Default') {
    const usable = getSelectableModelsList();
    const currentVal = selectedProvider && selectedModel ? `${selectedProvider}::${selectedModel}` : '';
    let html = includeAuto ? `<option value="">${esc(autoLabel)}</option>` : '';
    const gem = usable.filter((m) => m.provider === 'gemini');
    const groq = usable.filter((m) => m.provider === 'groq');

    const renderOpt = (m) => {
      const v = `${m.provider}::${m.id}`;
      const statusText = formatModelAvailabilityLabel(m.status, m.cooldownRemainingSec);
      return `<option value="${esc(v)}" ${v === currentVal ? 'selected' : ''}>${esc(m.id)} · ${esc(formatProviderLabel(m.provider))} · ${esc(formatCapsSummary(m.capabilities))} · ${esc(statusText)}</option>`;
    };

    if (gem.length) {
      html += '<optgroup label="Gemini">' + gem.map(renderOpt).join('') + '</optgroup>';
    }
    if (groq.length) {
      html += '<optgroup label="Groq">' + groq.map(renderOpt).join('') + '</optgroup>';
    }
    if (currentVal && !usable.some((m) => `${m.provider}::${m.id}` === currentVal) && !DEPRECATED_UI_MODEL_RE.test(selectedModel)) {
      html += `<option value="${esc(currentVal)}" selected>${esc(formatProviderLabel(selectedProvider))} — ${esc(selectedModel)} (custom)</option>`;
    }
    return html;
  }

  function renderTaskRoutingPanel() {
    const globalWrap = document.getElementById('aiGlobalRoutingFields');
    const listWrap = document.getElementById('aiTaskRoutingList');
    const metaEl = document.getElementById('aiRoutingConfigMeta');
    if (!globalWrap || !listWrap || !modelOverview) return;

    const cfg = modelOverview.config || {};
    const tasks = modelOverview.tasks || [];
    const thresholds = cfg.budgetThresholds || {};
    const isAdmin = currentRole === 'admin';
    const disabledAttr = isAdmin ? '' : 'disabled';

    globalWrap.innerHTML = `
      <div class="ai-routing-box">
        <label class="ai-field-label-inline" for="cfgDefaultModel">Global Default Model</label>
        <select id="cfgDefaultModel" class="ai-field-input" ${disabledAttr}>
          ${buildUsableModelOptionsHtml(cfg.defaultProvider, cfg.defaultModel, false)}
        </select>
      </div>
      <div class="ai-routing-box">
        <label class="ai-field-label-inline" for="cfgDefaultApiMethod">Global Gemini API Mode</label>
        <select id="cfgDefaultApiMethod" class="ai-field-input" ${disabledAttr}>
          <option value="auto" ${cfg.defaultApiMethod === 'auto' ? 'selected' : ''}>Auto (Recommended)</option>
          <option value="generateContent" ${cfg.defaultApiMethod === 'generateContent' ? 'selected' : ''}>Standard generateContent</option>
          <option value="interactions" ${cfg.defaultApiMethod === 'interactions' ? 'selected' : ''}>Gemini Interactions API (Experimental/Supported)</option>
        </select>
      </div>
      <div class="ai-routing-box">
        <label class="ai-field-label-inline" for="cfgFallbackModel">Global Fallback Model</label>
        <select id="cfgFallbackModel" class="ai-field-input" ${disabledAttr}>
          ${buildUsableModelOptionsHtml(cfg.fallbackProvider, cfg.fallbackModel, true, 'Auto Compatible Fallback')}
        </select>
      </div>
      <div class="ai-routing-box">
        <label class="ai-field-label-inline" for="cfgCrossFallbackModel">Cross-Provider Fallback</label>
        <select id="cfgCrossFallbackModel" class="ai-field-input" ${disabledAttr}>
          ${buildUsableModelOptionsHtml(cfg.crossProviderFallbackProvider, cfg.crossProviderFallbackModel, true, 'Auto Cross-Provider')}
        </select>
        <label class="checkbox-label ai-cross-check">
          <input type="checkbox" id="cfgEnableCrossFallback" ${cfg.enableCrossProviderFallback !== false ? 'checked' : ''} ${disabledAttr} />
          <span>Enable automatic cross-provider fallback</span>
        </label>
      </div>
      <div class="ai-routing-box ai-thresholds-box">
        <span class="ai-field-label-inline">Usage Budget Warning Thresholds</span>
        <div class="ai-thresholds-row">
          <div>
            <label class="rule-card-meta" for="cfgDailyReqWarn">Daily Req</label>
            <input type="number" id="cfgDailyReqWarn" class="ai-field-input" min="10" value="${Number(thresholds.dailyRequestsWarn || 500)}" ${disabledAttr} />
          </div>
          <div>
            <label class="rule-card-meta" for="cfgMonthlyReqWarn">Monthly Req</label>
            <input type="number" id="cfgMonthlyReqWarn" class="ai-field-input" min="50" value="${Number(thresholds.monthlyRequestsWarn || 10000)}" ${disabledAttr} />
          </div>
          <div>
            <label class="rule-card-meta" for="cfgDailyTokWarn">Daily Tokens</label>
            <input type="number" id="cfgDailyTokWarn" class="ai-field-input" min="5000" step="5000" value="${Number(thresholds.dailyTokensWarn || 500000)}" ${disabledAttr} />
          </div>
        </div>
      </div>
    `;

    listWrap.innerHTML = tasks
      .map((def) => {
        const t = cfg.tasks?.[def.key] || { useDefault: true, provider: '', model: '', apiMethod: 'auto', fallbackProvider: '', fallbackModel: '' };
        const useDef = t.useDefault !== false || !t.model;
        return `
          <div class="ai-task-row" data-task-key="${esc(def.key)}">
            <div class="ai-task-info">
              <div class="ai-task-title-line">
                <strong>${esc(def.label)}</strong>
                <div class="ai-cap-badges">
                  ${(def.requires || []).map((r) => `<span class="ai-cap-chip">Requires: ${esc(r)}</span>`).join('')}
                </div>
              </div>
              <p class="rule-card-meta">${esc(def.description)}</p>
            </div>
            <div class="ai-task-controls">
              <select class="ai-field-input js-task-model" data-task="${esc(def.key)}" ${disabledAttr}>
                ${buildUsableModelOptionsHtml(useDef ? '' : t.provider, useDef ? '' : t.model, true, `Use Global Default (${cfg.defaultModel || 'auto'})`)}
              </select>
              <select class="ai-field-input js-task-apimethod" data-task="${esc(def.key)}" ${disabledAttr}>
                <option value="auto" ${t.apiMethod === 'auto' ? 'selected' : ''}>API: Auto</option>
                <option value="generateContent" ${t.apiMethod === 'generateContent' ? 'selected' : ''}>API: generateContent</option>
                <option value="interactions" ${t.apiMethod === 'interactions' ? 'selected' : ''}>API: Interactions</option>
              </select>
              <select class="ai-field-input js-task-fallback" data-task="${esc(def.key)}" ${disabledAttr}>
                ${buildUsableModelOptionsHtml(t.fallbackProvider, t.fallbackModel, true, 'Fallback: Global')}
              </select>
            </div>
          </div>
        `;
      })
      .join('');

    if (metaEl) {
      metaEl.textContent = `Config v${cfg.version || 1}${cfg.updatedAt ? ` · Saved ${formatRelativeTime(cfg.updatedAt)}` : ''}${!isAdmin ? ' (Read-only — Admin role required to edit)' : ''}`;
    }
  }

  function renderUsageAndErrorsPanel() {
    const warnWrap = document.getElementById('aiUsageWarningsWrap');
    const kpiWrap = document.getElementById('aiUsageKpiGrid');
    const rateWrap = document.getElementById('aiRateLimitsWrap');
    const tablesWrap = document.getElementById('aiUsageTablesWrap');
    if (!kpiWrap || !tablesWrap || !modelOverview) return;

    const u = modelOverview.usage || {};
    const warnings = Array.isArray(u.warnings) ? u.warnings : [];

    if (warnWrap) {
      if (warnings.length) {
        warnWrap.classList.remove('is-hidden');
        warnWrap.innerHTML = '<strong><span class="material-symbols-outlined">warning</span> Usage Threshold Notice</strong><ul>' +
          warnings.map((w) => `<li>${esc(w)}</li>`).join('') + '</ul>';
      } else {
        warnWrap.classList.add('is-hidden');
        warnWrap.innerHTML = '';
      }
    }

    kpiWrap.innerHTML = `
      <div class="ai-usage-kpi"><span class="rule-card-meta">Today Requests</span><strong>${Number(u.daily?.textRequests || 0).toLocaleString()}</strong></div>
      <div class="ai-usage-kpi"><span class="rule-card-meta">Today Tokens</span><strong>${Number(u.daily?.totalTokens || 0).toLocaleString()}</strong></div>
      <div class="ai-usage-kpi"><span class="rule-card-meta">Month Requests</span><strong>${Number(u.monthly?.textRequests || 0).toLocaleString()}</strong></div>
      <div class="ai-usage-kpi"><span class="rule-card-meta">Month Tokens</span><strong>${Number(u.monthly?.totalTokens || 0).toLocaleString()}</strong></div>
      <div class="ai-usage-kpi"><span class="rule-card-meta">All-Time Requests</span><strong>${Number(u.totals?.textRequests || 0).toLocaleString()}</strong></div>
      <div class="ai-usage-kpi"><span class="rule-card-meta">Total Provider Errors</span><strong>${Number(u.totals?.errors || 0).toLocaleString()}</strong></div>
    `;

    if (rateWrap) {
      const rl = u.latestRateLimits || {};
      const entries = Object.entries(rl);
      rateWrap.innerHTML = entries.length
        ? '<strong>Live Provider Rate-Limit Headers:</strong> ' + entries.map(([prov, info]) =>
            `<span class="ai-batch-step-pill">${esc(formatProviderLabel(prov))}: ${info.remainingRequests ?? '?'} / ${info.limitRequests ?? '?'} req · ${info.remainingTokens ?? '?'} / ${info.limitTokens ?? '?'} tok</span>`
          ).join(' ')
        : '<span class="rule-card-meta">Rate-limit headers appear automatically after live Groq API requests.</span>';
    }

    const byModelRows = Object.entries(u.byModel || {});
    const recentErrors = Array.isArray(u.recentErrors) ? u.recentErrors.slice(0, 10) : [];

    tablesWrap.innerHTML = `
      <div class="ai-usage-subblock">
        <h4>Per-Model Usage &amp; Latency</h4>
        ${
          byModelRows.length
            ? `<div class="ai-usage-table-scroll"><table class="ai-usage-table">
                 <thead><tr><th>Model</th><th>Requests</th><th>Errors</th><th>Input / Output Tokens</th><th>Avg Latency</th></tr></thead>
                 <tbody>
                   ${byModelRows.map(([k, s]) => `
                     <tr>
                       <td><code>${esc(k)}</code></td>
                       <td>${Number(s.requests || 0)}</td>
                       <td>${Number(s.errors || 0)}</td>
                       <td>${Number(s.inputTokens || 0).toLocaleString()} / ${Number(s.outputTokens || 0).toLocaleString()}</td>
                       <td>${s.avgLatencyMs ? `${s.avgLatencyMs}ms` : '—'}</td>
                     </tr>
                   `).join('')}
                 </tbody>
               </table></div>`
            : '<div class="activity-empty ai-empty-compact">No per-model metrics recorded yet.</div>'
        }
      </div>
      <div class="ai-usage-subblock">
        <h4>Recent Provider Errors</h4>
        ${
          recentErrors.length
            ? `<ul class="ai-error-log-list">${recentErrors.map((e) => `<li><strong>${esc(e.source)}</strong> · ${esc(formatRelativeTime(e.at))}: ${esc(sanitizeSafeErrorText(e.message, ''))}</li>`).join('')}</ul>`
            : '<div class="activity-empty ai-empty-compact">No recent AI errors logged.</div>'
        }
      </div>
      <p class="rule-card-meta">${esc(u.costDisclosure || '')}</p>
    `;
  }

  function renderSecurityApiPanel() {
    const wrap = document.getElementById('aiSecurityOverviewWrap');
    if (!wrap || !modelOverview) return;
    const creds = modelOverview.credentials || {};
    wrap.innerHTML = `
      <div class="ai-security-grid">
        <div class="rule-card">
          <div class="rule-card-head"><strong>Google Gemini Credentials</strong><span class="${creds.gemini?.configured ? 'admin-badge-ok' : 'admin-badge-warn'}">${creds.gemini?.configured ? 'Configured on Server' : 'Missing'}</span></div>
          <div class="rule-card-body">${esc(creds.gemini?.keyManagementNote || '')}</div>
          <div class="rule-card-meta">SDK Ready: ${creds.gemini?.sdkAvailable ? 'Yes (@google/genai)' : 'No'} · Methods: generateContent &amp; interactions.create</div>
        </div>
        <div class="rule-card">
          <div class="rule-card-head"><strong>Groq Cloud Credentials</strong><span class="${creds.groq?.configured ? 'admin-badge-ok' : 'admin-badge-warn'}">${creds.groq?.configured ? 'Configured on Server' : 'Missing'}</span></div>
          <div class="rule-card-body">${esc(creds.groq?.keyManagementNote || '')}</div>
          <div class="rule-card-meta">Endpoint: https://api.groq.com/openai/v1/chat/completions</div>
        </div>
      </div>
      <div class="ai-public-warning">
        <span class="material-symbols-outlined">lock</span>
        <span><strong>Security Boundary:</strong> API keys are stored strictly in server environment secrets (Settings &gt; Secrets) and are never sent to browser scripts or rendered in Admin forms. Changing models, triggering discovery, or verifying credentials requires the <strong>Admin</strong> role.</span>
      </div>
    `;
  }

  async function init() {
    const user = await window.AdminShell.ready();
    currentUser = user || null;
    currentRole = String(user?.role || 'admin').toLowerCase();
    applyCopilotRbacUi();

    const ruleContentEl = document.getElementById('aiRuleContent');
    const promptInputEl = document.getElementById('aiPromptInput');
    bindAutoResizeTextarea(ruleContentEl, 84, 300);
    bindAutoResizeTextarea(promptInputEl, 40, 220);

    window.addEventListener('resize', () => {
      autoResizeTextarea(ruleContentEl, 84, 300);
      autoResizeTextarea(promptInputEl, 40, 220);
      document.querySelectorAll('.js-edit-rule-content').forEach((ta) => autoResizeTextarea(ta, 84, 300));
    });

    await loadAll();

    // Quick mid-conversation model switcher & scroll-to-centre button
    document.getElementById('aiQuickModelSelect')?.addEventListener('change', (e) => {
      selectedQuickModel = String(e.target.value || '');
      syncQuickModelSelectorAndIndicator();
      const parsed = parseProviderModelValue(selectedQuickModel);
      window.Admin.showToast(
        parsed ? `Copilot switched to ${formatProviderLabel(parsed.provider)} — ${parsed.model} for upcoming messages` : 'Copilot returned to Auto task routing',
        'info'
      );
    });

    document.getElementById('openModelControlBtn')?.addEventListener('click', () => {
      document.getElementById('aiModelControlSection')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    });

    // Model Control Centre tabs & filters
    document.getElementById('aiModelCentreTabs')?.addEventListener('click', (e) => {
      const btn = e.target.closest('[data-mc-tab]');
      if (!btn) return;
      activeMcTab = btn.getAttribute('data-mc-tab') || 'models';
      syncMcTabsUi();
    });

    document.getElementById('aiModelProviderFilter')?.addEventListener('click', (e) => {
      const btn = e.target.closest('[data-provider]');
      if (!btn) return;
      modelFilterProvider = btn.getAttribute('data-provider') || 'all';
      document.querySelectorAll('#aiModelProviderFilter [data-provider]').forEach((b) => b.classList.toggle('active', b === btn));
      renderDiscoveredModelsPanel();
    });

    document.getElementById('aiModelSearchInput')?.addEventListener('input', (e) => {
      modelSearchQuery = String(e.target.value || '').trim().toLowerCase();
      renderDiscoveredModelsPanel();
    });

    document.getElementById('discoverAiModelsBtn')?.addEventListener('click', async function () {
      window.Admin.setButtonBusy(this, true, 'Discovering...');
      try {
        const res = await window.api.discoverAdminAiModels('all');
        if (res?.success) {
          const gCount = res.results?.gemini?.usableCount ?? 0;
          const qCount = res.results?.groq?.usableCount ?? 0;
          window.Admin.showToast(`Discovered ${gCount} Gemini & ${qCount} Groq usable models`, 'success');
          await loadModelOverview();
        }
      } catch (err) {
        window.Admin.showToast(err.message || 'Model discovery failed', 'error');
      } finally {
        window.Admin.setButtonBusy(this, false);
      }
    });

    document.getElementById('verifyAiCredsBtn')?.addEventListener('click', async function () {
      window.Admin.setButtonBusy(this, true, 'Verifying...');
      try {
        const res = await window.api.verifyAdminAiCredentials();
        if (res?.success && res.report) {
          lastCredentialReport = res.report;
          renderCredsSummary();
          const gOk = res.report.gemini?.valid;
          const qOk = res.report.groq?.valid;
          window.Admin.showToast(
            `Credentials checked — Gemini: ${gOk ? 'OK' : 'Issue'}, Groq: ${qOk ? 'OK' : 'Issue'}`,
            gOk || qOk ? 'success' : 'error'
          );
        }
      } catch (err) {
        window.Admin.showToast(err.message || 'Credential verification failed', 'error');
      } finally {
        window.Admin.setButtonBusy(this, false);
      }
    });

    document.getElementById('aiModelRoutingForm')?.addEventListener('submit', async (e) => {
      e.preventDefault();
      const saveBtn = document.getElementById('saveModelConfigBtn');
      const defPair = parseProviderModelValue(document.getElementById('cfgDefaultModel')?.value);
      const fbPair = parseProviderModelValue(document.getElementById('cfgFallbackModel')?.value);
      const crossPair = parseProviderModelValue(document.getElementById('cfgCrossFallbackModel')?.value);

      const tasksPayload = {};
      document.querySelectorAll('#aiTaskRoutingList .ai-task-row').forEach((row) => {
        const key = row.getAttribute('data-task-key');
        if (!key) return;
        const modPair = parseProviderModelValue(row.querySelector('.js-task-model')?.value);
        const taskFbPair = parseProviderModelValue(row.querySelector('.js-task-fallback')?.value);
        const apiMethod = row.querySelector('.js-task-apimethod')?.value || 'auto';
        tasksPayload[key] = {
          useDefault: !modPair,
          provider: modPair ? modPair.provider : '',
          model: modPair ? modPair.model : '',
          apiMethod,
          fallbackProvider: taskFbPair ? taskFbPair.provider : '',
          fallbackModel: taskFbPair ? taskFbPair.model : ''
        };
      });

      const payload = {
        defaultProvider: defPair ? defPair.provider : modelOverview?.config?.defaultProvider || 'gemini',
        defaultModel: defPair ? defPair.model : '',
        defaultApiMethod: document.getElementById('cfgDefaultApiMethod')?.value || 'auto',
        fallbackProvider: fbPair ? fbPair.provider : modelOverview?.config?.fallbackProvider || 'gemini',
        fallbackModel: fbPair ? fbPair.model : '',
        enableCrossProviderFallback: Boolean(document.getElementById('cfgEnableCrossFallback')?.checked),
        crossProviderFallbackProvider: crossPair ? crossPair.provider : 'groq',
        crossProviderFallbackModel: crossPair ? crossPair.model : '',
        budgetThresholds: {
          dailyRequestsWarn: Number(document.getElementById('cfgDailyReqWarn')?.value || 500),
          monthlyRequestsWarn: Number(document.getElementById('cfgMonthlyReqWarn')?.value || 10000),
          dailyTokensWarn: Number(document.getElementById('cfgDailyTokWarn')?.value || 500000)
        },
        tasks: tasksPayload
      };

      if (saveBtn) window.Admin.setButtonBusy(saveBtn, true, 'Saving...');
      try {
        const res = await window.api.updateAdminAiModelsConfig(payload);
        if (res?.success) {
          window.Admin.showToast('AI Model routing configuration saved', 'success');
          await loadModelOverview();
        }
      } catch (err) {
        window.Admin.showToast(err.message || 'Configuration rejected', 'error');
        await loadModelOverview();
      } finally {
        if (saveBtn) window.Admin.setButtonBusy(saveBtn, false);
      }
    });

    // Public AI warning notice toggle
    const ruleScopeSel = document.getElementById('aiRuleScope');
    const pubNotice = document.getElementById('aiPublicScopeNotice');
    const updatePubNotice = () => {
      if (pubNotice && ruleScopeSel) {
        pubNotice.classList.toggle('is-hidden', ruleScopeSel.value !== 'public');
      }
    };
    ruleScopeSel?.addEventListener('change', updatePubNotice);
    updatePubNotice();

    // Scope filter & search
    document.getElementById('aiScopeFilterBar')?.addEventListener('click', (e) => {
      const btn = e.target.closest('.ai-scope-pill');
      if (!btn) return;
      activeScopeFilter = btn.getAttribute('data-scope') || 'all';
      document.querySelectorAll('#aiScopeFilterBar .ai-scope-pill').forEach((b) => b.classList.toggle('active', b === btn));
      renderInstructions();
    });

    document.getElementById('aiRuleSearch')?.addEventListener('input', (e) => {
      ruleSearchQuery = String(e.target.value || '').trim().toLowerCase();
      renderInstructions();
    });

    // Test Public vs Private Rule isolation button
    document.getElementById('testRulesBtn')?.addEventListener('click', async () => {
      const panel = document.getElementById('aiRuleTestPanel');
      if (!panel) return;
      if (!panel.classList.contains('is-hidden') && panel.dataset.loaded === '1') {
        panel.classList.add('is-hidden');
        return;
      }
      await runLivePublicRuleTest(lastRuleTestPrompt);
    });

    // Save-as-rule inline controls
    document.getElementById('aiSaveAsRule')?.addEventListener('change', (e) => {
      document.getElementById('aiPromptRuleTitle')?.classList.toggle('is-hidden', !e.target.checked);
      document.getElementById('aiPromptRuleScope')?.classList.toggle('is-hidden', !e.target.checked);
    });

    // Starter chips + mobile overflow scroll navigation + keyboard navigation
    const starterChipsEl = document.getElementById('aiStarterChips');
    const tabsBarEl = document.getElementById('aiStarterTabsBar');
    const tabsPrevBtn = document.getElementById('aiTabsPrevBtn');
    const tabsNextBtn = document.getElementById('aiTabsNextBtn');

    function syncStarterTabsScrollState() {
      if (!starterChipsEl || !tabsBarEl) return;
      const maxScroll = Math.max(0, starterChipsEl.scrollWidth - starterChipsEl.clientWidth);
      const hasOverflow = maxScroll > 6;
      tabsBarEl.classList.toggle('is-overflowing', hasOverflow);
      if (tabsPrevBtn) {
        tabsPrevBtn.classList.toggle('is-hidden', !hasOverflow || starterChipsEl.scrollLeft <= 4);
      }
      if (tabsNextBtn) {
        tabsNextBtn.classList.toggle('is-hidden', !hasOverflow || starterChipsEl.scrollLeft >= maxScroll - 4);
      }
    }

    function setActiveStarterChip(activeChip) {
      if (!starterChipsEl) return;
      starterChipsEl.querySelectorAll('.ai-starter-chip').forEach((btn) => {
        const isCurrent = Boolean(activeChip && btn === activeChip);
        btn.classList.toggle('is-active', isCurrent);
        btn.setAttribute('aria-pressed', isCurrent ? 'true' : 'false');
      });
    }

    starterChipsEl?.addEventListener('click', (e) => {
      const chip = e.target.closest('.ai-starter-chip');
      if (!chip) return;
      setActiveStarterChip(chip);
      if (typeof chip.scrollIntoView === 'function') {
        chip.scrollIntoView({ behavior: 'smooth', inline: 'nearest', block: 'nearest' });
      }
      const modeSel = document.getElementById('aiChatMode');
      if (modeSel && chip.getAttribute('data-mode')) modeSel.value = chip.getAttribute('data-mode');
      setPromptValue(chip.getAttribute('data-prompt') || '');
    });

    starterChipsEl?.addEventListener('keydown', (e) => {
      const chips = Array.from(starterChipsEl.querySelectorAll('.ai-starter-chip'));
      if (!chips.length) return;
      const idx = chips.indexOf(document.activeElement);
      if (idx === -1) return;
      let nextIdx = -1;
      if (e.key === 'ArrowRight') nextIdx = (idx + 1) % chips.length;
      else if (e.key === 'ArrowLeft') nextIdx = (idx - 1 + chips.length) % chips.length;
      else if (e.key === 'Home') nextIdx = 0;
      else if (e.key === 'End') nextIdx = chips.length - 1;
      if (nextIdx !== -1) {
        e.preventDefault();
        chips[nextIdx].focus();
        if (typeof chips[nextIdx].scrollIntoView === 'function') {
          chips[nextIdx].scrollIntoView({ behavior: 'smooth', inline: 'nearest', block: 'nearest' });
        }
      }
    });

    tabsPrevBtn?.addEventListener('click', () => {
      if (!starterChipsEl) return;
      starterChipsEl.scrollBy({ left: -Math.max(150, Math.round(starterChipsEl.clientWidth * 0.6)), behavior: 'smooth' });
    });

    tabsNextBtn?.addEventListener('click', () => {
      if (!starterChipsEl) return;
      starterChipsEl.scrollBy({ left: Math.max(150, Math.round(starterChipsEl.clientWidth * 0.6)), behavior: 'smooth' });
    });

    starterChipsEl?.addEventListener('scroll', syncStarterTabsScrollState, { passive: true });
    window.addEventListener('resize', syncStarterTabsScrollState);
    if (typeof ResizeObserver === 'function' && starterChipsEl) {
      new ResizeObserver(syncStarterTabsScrollState).observe(starterChipsEl);
    }
    window.requestAnimationFrame(syncStarterTabsScrollState);

    document.getElementById('auditFocusBtn')?.addEventListener('click', () => {
      setActiveStarterChip(null);
      const modeSel = document.getElementById('aiChatMode');
      if (modeSel) modeSel.value = 'inspect';
      const focusId = document.getElementById('aiFocusProject')?.value;
      setPromptValue(
        focusId
          ? 'Audit the selected project and list the exact missing fields I should confirm.'
          : 'Inspect my entire website content (About, Hero, Projects, Blogs, Skills, Themes) and codebase health.'
      );
    });

    // Proposal tabs
    document.getElementById('tabPendingProps')?.addEventListener('click', () => {
      activeProposalTab = 'pending';
      renderProposals();
    });
    document.getElementById('tabHistoryProps')?.addEventListener('click', () => {
      activeProposalTab = 'history';
      renderProposals();
    });

    // Create rule form
    document.getElementById('aiRuleForm')?.addEventListener('submit', async (e) => {
      e.preventDefault();
      const submitBtn = e.target.querySelector('button[type="submit"]');
      const title = document.getElementById('aiRuleTitle').value.trim();
      const content = document.getElementById('aiRuleContent').value.trim();
      const scope = document.getElementById('aiRuleScope')?.value || 'private';
      if (!content) return;
      if (submitBtn) window.Admin.setButtonBusy(submitBtn, true, 'Saving...');
      try {
        const res = await window.api.createAdminAiInstruction({
          title: title || content.slice(0, 48),
          content,
          scope,
          active: true
        });
        if (res?.success) {
          document.getElementById('aiRuleForm').reset();
          autoResizeTextarea(document.getElementById('aiRuleContent'), 84, 300);
          updatePubNotice();
          if (res.instruction?.publicationStatus === 'failed') {
            window.Admin.showToast(res.instruction.publicationError || 'Rule saved, but live Public AI verification failed.', 'error');
          } else if (res.conflicts?.length) {
            window.Admin.showToast(`Saved ${scope} rule — ${res.conflicts.length} conflict warning(s) flagged.`, 'info');
          } else {
            window.Admin.showToast(`Saved ${scope === 'public' ? 'Public AI' : scope === 'temporary' ? 'Temporary' : 'Private'} rule`, 'success');
          }
          await loadAll();
        }
      } catch (err) {
        window.Admin.showToast(err.message || 'Save rule failed', 'error');
      } finally {
        if (submitBtn) window.Admin.setButtonBusy(submitBtn, false);
      }
    });

    // Desktop Enter-to-send (Shift+Enter inserts newline); mobile keyboards keep newline on Enter
    promptInputEl?.addEventListener('keydown', (e) => {
      if (
        e.key === 'Enter' &&
        !e.shiftKey &&
        !e.metaKey &&
        !e.ctrlKey &&
        !e.isComposing &&
        window.matchMedia &&
        window.matchMedia('(pointer: fine)').matches
      ) {
        e.preventDefault();
        document.getElementById('aiChatForm')?.requestSubmit();
      }
    });

    // Chat send (non-destructive failure handling preserving prompt + Retry)
    document.getElementById('aiChatForm')?.addEventListener('submit', async (e) => {
      e.preventDefault();
      const input = document.getElementById('aiPromptInput');
      const prompt = input?.value.trim();
      if (!prompt) return;
      const sendBtn = document.getElementById('aiSendBtn');
      const saveAsInstruction = document.getElementById('aiSaveAsRule')?.checked || false;
      const instructionTitle = document.getElementById('aiPromptRuleTitle')?.value.trim() || '';
      const instructionScope = document.getElementById('aiPromptRuleScope')?.value || 'private';
      const focusProjectId = document.getElementById('aiFocusProject')?.value || '';
      const mode = document.getElementById('aiChatMode')?.value || 'auto';
      const modelOverride = parseProviderModelValue(selectedQuickModel);

      lastChatError = null;
      renderMessages();

      try {
        if (sendBtn) sendBtn.disabled = true;
        const res = await window.api.sendAdminAiMessage({
          prompt,
          focusProjectId,
          mode,
          saveAsInstruction,
          instructionTitle,
          instructionScope,
          ...(modelOverride ? { modelOverride } : {})
        });
        if (input) {
          input.value = '';
          autoResizeTextarea(input, 40, 220);
        }
        setActiveStarterChip(null);
        if (document.getElementById('aiSaveAsRule')) document.getElementById('aiSaveAsRule').checked = false;
        if (document.getElementById('aiPromptRuleTitle')) {
          document.getElementById('aiPromptRuleTitle').value = '';
          document.getElementById('aiPromptRuleTitle').classList.add('is-hidden');
        }
        document.getElementById('aiPromptRuleScope')?.classList.add('is-hidden');
        if (res?.modelUsed) {
          lastActiveModelUsed = res.modelUsed;
        }
        if (Array.isArray(res?.selectableModels)) {
          aiState.selectableModels = res.selectableModels;
          if (modelOverview) modelOverview.selectableModels = res.selectableModels;
          if (selectedQuickModel) {
            const exp = parseProviderModelValue(selectedQuickModel);
            const curEntry = exp
              ? res.selectableModels.find((m) => m && m.provider === exp.provider && m.id === exp.model)
              : null;
            if (!curEntry || curEntry.status === 'permanently_unsupported' || curEntry.status === 'temporarily_unavailable') {
              selectedQuickModel = '';
            }
          }
          syncQuickModelSelectorAndIndicator();
        }
        const modeSel = document.getElementById('aiChatMode');
        if (res?.blocked) {
          window.Admin.showToast('Prompt blocked by security filter', 'error');
        } else if (res?.fallbackInfo?.usedFallback && res?.fallbackInfo?.activeModel) {
          const orig = res.fallbackInfo.originalModel || 'selected model';
          window.Admin.showToast(`Switched automatically from ${orig} to ${res.fallbackInfo.activeModel}`, 'info');
        } else if (res?.proposals?.length) {
          activeProposalTab = 'pending';
          if (modeSel && modeSel.value === 'prompt') {
            modeSel.value = 'auto';
          }
          window.Admin.showToast(`Staged ${res.proposals.length} proposal(s) for approval`, 'info');
        } else if (modeSel && modeSel.value === 'prompt' && res?.intent && res.intent !== 'prompt_generation') {
          modeSel.value = 'auto';
        }
        await loadAll();
      } catch (err) {
        const summary = err.data?.modelStatusSummary || err.modelStatusSummary;
        if (Array.isArray(summary)) {
          aiState.selectableModels = summary;
          if (modelOverview) modelOverview.selectableModels = summary;
          syncQuickModelSelectorAndIndicator();
        }
        const safeErr = sanitizeSafeErrorText(err.message, err.data?.errorCategory || err.errorCategory);
        lastChatError = {
          message: safeErr,
          errorCategory: err.data?.errorCategory || err.errorCategory || 'provider_error',
          retryable: err.data?.retryable !== false && err.retryable !== false
        };
        renderMessages();
        window.Admin.showToast(safeErr, 'error');
        loadModelOverview().catch(() => {});
      } finally {
        if (sendBtn) sendBtn.disabled = false;
      }
    });

    // Clear chat + temporary session instructions
    document.getElementById('clearHistoryBtn')?.addEventListener('click', async function () {
      const ok = await window.Admin.confirm({
        title: 'Clear AI Conversation',
        message: 'Clear chat history and Temporary session instructions? Persistent Private and Public AI rules stay intact.',
        confirmLabel: 'Clear Chat',
        dangerous: true
      });
      if (!ok) return;
      window.Admin.setButtonBusy(this, true, 'Clearing...');
      try {
        await window.api.clearAdminAiHistory();
        lastChatError = null;
        window.Admin.showToast('Chat & temporary rules cleared', 'info');
        await loadAll();
      } catch (err) {
        window.Admin.showToast(err.message || 'Clear failed', 'error');
      } finally {
        window.Admin.setButtonBusy(this, false);
      }
    });
    if (window.AdminShell && typeof window.AdminShell.subscribeRealtime === 'function') {
      let _aiRtTimer = null;
      let _modelsRtTimer = null;
      window.AdminShell.subscribeRealtime((evName, payload) => {
        if (evName === 'ai:models-updated') {
          if (Array.isArray(payload?.selectableModels)) {
            aiState.selectableModels = payload.selectableModels;
            if (modelOverview) modelOverview.selectableModels = payload.selectableModels;
            syncQuickModelSelectorAndIndicator();
            renderDiscoveredModelsPanel();
            const routingForm = document.getElementById('aiModelRoutingForm');
            if (!routingForm || !routingForm.contains(document.activeElement)) {
              renderTaskRoutingPanel();
            }
          }
          clearTimeout(_modelsRtTimer);
          _modelsRtTimer = setTimeout(() => {
            const routingForm = document.getElementById('aiModelRoutingForm');
            if (routingForm && routingForm.contains(document.activeElement)) return;
            loadModelOverview().catch(() => {});
          }, 200);
          return;
        }
        if (evName !== 'cms:updated') return;
        const dom = String(payload?.domain || '').toLowerCase();
        if (dom && !['ai', 'proposals', 'projects', 'blogs', 'settings', 'knowledge'].includes(dom)) return;
        clearTimeout(_aiRtTimer);
        _aiRtTimer = setTimeout(() => {
          const active = document.activeElement;
          const typing = active && ['TEXTAREA', 'INPUT'].includes(active.tagName);
          if (typing || document.querySelector('.modal-overlay.open, .modal-overlay.active')) return;
          loadAll().catch(() => {});
        }, 300);
      });
    }
  }

  document.addEventListener('DOMContentLoaded', init);
})();
