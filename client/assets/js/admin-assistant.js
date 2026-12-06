(function () {
  'use strict';

  const esc = (v) => (window.Admin ? window.Admin.escapeHTML(v) : String(v || ''));
  let aiState = { persistentInstructions: [], messages: [], pendingProposals: [], incompleteProjects: [] };
  let allProjects = [];
  let currentRole = 'admin';
  let editingRuleId = null;

  function formatMissingField(item) {
    if (!item) return '';
    if (typeof item === 'string') return item;
    return item.label || item.field || '';
  }

  async function loadAll() {
    if (currentRole === 'viewer') {
      try {
        const projRes = await window.api.getProjects();
        if (projRes?.success && Array.isArray(projRes.projects)) {
          allProjects = projRes.projects;
        }
      } catch (_) {
        allProjects = [];
      }
      renderProjectSelect();
      const readOnlyNotice = '<div class="activity-empty ai-empty-compact">Viewers have read-only access. Sign in as Editor or Admin to view or manage Private AI Copilot workflows.</div>';
      const instEl = document.getElementById('aiInstructionsList');
      const gapEl = document.getElementById('aiIncompleteList');
      const feedEl = document.getElementById('aiChatFeed');
      const propEl = document.getElementById('aiProposalsList');
      if (instEl) instEl.innerHTML = readOnlyNotice;
      if (gapEl) gapEl.innerHTML = '<div class="activity-empty ai-empty-compact">Read-only mode.</div>';
      if (feedEl) feedEl.innerHTML = readOnlyNotice;
      if (propEl) propEl.innerHTML = '<div class="activity-empty">Private AI proposals require Editor or Admin permissions.</div>';
      return;
    }

    try {
      const [stateRes, projRes] = await Promise.all([
        window.api.getAdminAiState(),
        window.api.getProjects()
      ]);
      if (stateRes?.success) {
        aiState = {
          persistentInstructions: stateRes.persistentInstructions || [],
          messages: stateRes.messages || [],
          pendingProposals: stateRes.pendingProposals || [],
          incompleteProjects: stateRes.incompleteProjects || []
        };
      }
      if (projRes?.success && Array.isArray(projRes.projects)) {
        allProjects = projRes.projects;
      }
      renderProjectSelect();
      renderInstructions();
      renderIncomplete();
      renderMessages();
      renderProposals();
    } catch (err) {
      window.Admin.showToast(err.message || 'Unable to load AI Copilot state', 'error');
    }
  }

  function renderProjectSelect() {
    const sel = document.getElementById('aiFocusProject');
    if (!sel) return;
    const prev = sel.value || new URLSearchParams(window.location.search).get('project') || '';
    sel.innerHTML =
      '<option value="">General Portfolio Context (All CMS Data)</option>' +
      allProjects
        .map((p) => `<option value="${esc(p._id)}">${esc(p.title)} (${p.status === 'published' ? 'Published' : 'Draft'})</option>`)
        .join('');
    if (prev && allProjects.some((p) => p._id === prev || p.slug === prev)) {
      const match = allProjects.find((p) => p._id === prev || p.slug === prev);
      if (match) sel.value = match._id;
    }
  }

  function renderInstructions() {
    const wrap = document.getElementById('aiInstructionsList');
    if (!wrap) return;
    const rules = aiState.persistentInstructions || [];
    if (!rules.length) {
      wrap.innerHTML = '<div class="activity-empty ai-empty-compact">No persistent instructions saved yet.</div>';
      return;
    }
    wrap.innerHTML = rules
      .map((r) => {
        if (editingRuleId === r.id) {
          return `
          <div class="ai-rule-edit-box">
            <input type="text" class="js-edit-rule-title ai-field-input" value="${esc(r.title || '')}" placeholder="Rule title" />
            <textarea class="js-edit-rule-content ai-field-input" rows="2">${esc(r.content || '')}</textarea>
            <div class="ai-rule-edit-actions">
              <button type="button" class="js-cancel-edit-rule btn-admin-secondary btn-admin-sm">Cancel</button>
              <button type="button" class="js-save-edit-rule btn-admin-primary btn-admin-sm" data-id="${esc(r.id)}">Save</button>
            </div>
          </div>
          `;
        }
        return `
      <div class="rule-card">
        <div class="rule-card-head">
          <strong class="rule-card-title">${esc(r.title || 'Rule')}</strong>
          <div class="ai-rule-actions">
            ${
              currentRole !== 'viewer'
                ? `<button type="button" class="js-edit-rule btn-admin-secondary btn-admin-sm" data-id="${esc(r.id)}">Edit</button>
                   <button type="button" class="js-toggle-rule btn-admin-secondary btn-admin-sm" data-id="${esc(r.id)}">${r.active !== false ? 'Active' : 'Paused'}</button>
                   <button type="button" class="js-del-rule btn-admin-danger btn-admin-sm" data-id="${esc(r.id)}" title="Delete rule">×</button>`
                : `<span class="admin-role-pill">${r.active !== false ? 'Active' : 'Paused'}</span>`
            }
          </div>
        </div>
        <div class="rule-card-body">${esc(r.content)}</div>
      </div>
    `;
      })
      .join('');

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
        const content = box?.querySelector('.js-edit-rule-content')?.value.trim() || '';
        if (!content) {
          window.Admin.showToast('Instruction content cannot be empty', 'error');
          return;
        }
        try {
          await window.api.updateAdminAiInstruction(id, { title: title || content.slice(0, 48), content });
          editingRuleId = null;
          window.Admin.showToast('Instruction updated', 'success');
          await loadAll();
        } catch (err) {
          window.Admin.showToast(err.message || 'Update failed', 'error');
        }
      });
    });

    wrap.querySelectorAll('.js-toggle-rule').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const rule = rules.find((x) => x.id === btn.getAttribute('data-id'));
        if (!rule) return;
        try {
          await window.api.updateAdminAiInstruction(rule.id, { active: rule.active === false });
          await loadAll();
        } catch (err) {
          window.Admin.showToast(err.message || 'Update failed', 'error');
        }
      });
    });

    wrap.querySelectorAll('.js-del-rule').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const id = btn.getAttribute('data-id');
        if (!id) return;
        const ok = await window.Admin.confirm({
          title: 'Delete Persistent Rule',
          message: 'Delete this persistent instruction?',
          confirmLabel: 'Delete Rule',
          dangerous: true
        });
        if (!ok) return;
        window.Admin.setButtonBusy(btn, true);
        try {
          await window.api.deleteAdminAiInstruction(id);
          window.Admin.showToast('Rule removed', 'success');
          await loadAll();
        } catch (err) {
          window.Admin.showToast(err.message || 'Delete failed', 'error');
        } finally {
          window.Admin.setButtonBusy(btn, false);
        }
      });
    });
  }

  function renderIncomplete() {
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
        const input = document.getElementById('aiPromptInput');
        if (input) {
          input.value = 'What information is missing from this project and what details do you need from me to fill it in cleanly?';
          input.focus();
        }
      });
    });
  }

  function renderMessages() {
    const feed = document.getElementById('aiChatFeed');
    if (!feed) return;
    const msgs = aiState.messages || [];
    if (!msgs.length) {
      feed.innerHTML =
        '<div class="chat-message admin admin-ai-bubble assistant">' +
          '<div class="chat-sender-label">GEEOOH Copilot</div>' +
          '<div class="message-bubble"><div class="message-content">Hello Ganiyu! I have full context across your published and draft CMS records. Select a project to fill missing details, teach me persistent instructions, or ask me to stage draft CMS updates for approval.</div></div>' +
        '</div>';
      return;
    }
    const md = window.GeeoohMarkdown;
    feed.innerHTML = msgs
      .map((m) => {
        const isUser = m.role === 'user' || m.role === 'admin';
        const bodyHtml = !isUser && md && typeof md.render === 'function'
          ? `<div class="ai-md-body">${md.render(m.content || '')}</div>`
          : `<div class="ai-md-prewrap">${esc(m.content)}</div>`;
        const senderLabel = isUser ? 'Ganiyu Usman' : 'GEEOOH Copilot';
        const timeStr = m.createdAt
          ? new Date(m.createdAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
          : '';
        return `
      <div class="chat-message ${isUser ? 'user' : 'admin'} admin-ai-bubble ${isUser ? 'user' : 'assistant'}">
        <div class="chat-sender-label">${esc(senderLabel)}</div>
        <div class="message-bubble"><div class="message-content">${bodyHtml}</div></div>
        ${timeStr ? `<div class="message-time ai-bubble-time"><span>${esc(timeStr)}</span></div>` : ''}
      </div>
    `;
      })
      .join('');
    if (md && typeof md.wireInteractive === 'function') {
      md.wireInteractive(feed);
    }
    feed.scrollTop = feed.scrollHeight;
  }

  function renderProposals() {
    const wrap = document.getElementById('aiProposalsList');
    const badge = document.getElementById('aiProposalsBadge');
    const proposals = aiState.pendingProposals || [];
    const pendingCount = proposals.filter((p) => p.status === 'pending').length;
    if (badge) badge.textContent = String(pendingCount);
    if (!wrap) return;

    if (!proposals.length) {
      wrap.innerHTML = '<div class="activity-empty">No proposals staged yet. Ask the AI to draft or update a project, blog post, skill, or setting.</div>';
      return;
    }

    wrap.innerHTML = proposals
      .slice(0, 12)
      .map((p) => {
        const isPending = p.status === 'pending';
        const statusCls = p.status === 'approved' ? 'admin-badge-ok' : isPending ? 'admin-badge-warn' : 'admin-role-pill';
        return `
        <div class="ai-proposal-card">
          <div class="ai-proposal-head">
            <div>
              <strong>${esc(p.targetLabel || p.actionType)}</strong>
              <span class="table-badge featured-inline-pill">${esc(p.actionType)}</span>
            </div>
            <span class="${statusCls}">${esc(p.status)}</span>
          </div>
          <p class="ai-proposal-meta">${esc(p.summary)}</p>
          <pre>${esc(JSON.stringify(p.patch || {}, null, 2))}</pre>
          ${
            isPending && currentRole !== 'viewer'
              ? `<div class="ai-proposal-actions">
                   <button type="button" class="btn-admin-secondary btn-admin-sm js-reject-prop" data-id="${esc(p.id)}">Reject</button>
                   <button type="button" class="btn-admin-primary btn-admin-sm js-approve-prop" data-id="${esc(p.id)}">Approve &amp; Apply</button>
                 </div>`
              : ''
          }
        </div>
      `;
      })
      .join('');

    wrap.querySelectorAll('.js-approve-prop').forEach((btn) => {
      btn.addEventListener('click', async () => {
        window.Admin.setButtonBusy(btn, true, 'Applying...');
        try {
          const res = await window.api.approveAdminAiProposal(btn.getAttribute('data-id'));
          if (res?.success) {
            window.Admin.showToast(res.message || 'Proposal approved and applied!', 'success');
            await loadAll();
          } else {
            window.Admin.showToast(res?.message || 'Approval failed', 'error');
          }
        } catch (err) {
          window.Admin.showToast(err.message || 'Approval failed', 'error');
        } finally {
          window.Admin.setButtonBusy(btn, false);
        }
      });
    });

    wrap.querySelectorAll('.js-reject-prop').forEach((btn) => {
      btn.addEventListener('click', async () => {
        window.Admin.setButtonBusy(btn, true, 'Rejecting...');
        try {
          const res = await window.api.rejectAdminAiProposal(btn.getAttribute('data-id'));
          if (res?.success) {
            window.Admin.showToast('Proposal rejected', 'info');
            await loadAll();
          } else {
            window.Admin.showToast(res?.message || 'Reject failed', 'error');
          }
        } catch (err) {
          window.Admin.showToast(err.message || 'Reject failed', 'error');
        } finally {
          window.Admin.setButtonBusy(btn, false);
        }
      });
    });
  }

  async function init() {
    const user = await window.AdminShell.ready();
    currentRole = user?.role || 'admin';
    await loadAll();

    document.getElementById('aiSaveAsRule')?.addEventListener('change', (e) => {
      document.getElementById('aiPromptRuleTitle')?.classList.toggle('is-hidden', !e.target.checked);
    });

    document.getElementById('auditFocusBtn')?.addEventListener('click', () => {
      const input = document.getElementById('aiPromptInput');
      if (!input) return;
      input.value = 'Audit the selected project (or incomplete portfolio projects) and list the exact missing fields I should provide.';
      input.focus();
    });

    document.getElementById('aiRuleForm')?.addEventListener('submit', async (e) => {
      e.preventDefault();
      const title = document.getElementById('aiRuleTitle').value.trim();
      const content = document.getElementById('aiRuleContent').value.trim();
      if (!content) return;
      try {
        const res = await window.api.createAdminAiInstruction({ title: title || content.slice(0, 48), content, active: true });
        if (res?.success) {
          document.getElementById('aiRuleForm').reset();
          window.Admin.showToast('Persistent rule saved', 'success');
          await loadAll();
        }
      } catch (err) {
        window.Admin.showToast(err.message || 'Save rule failed', 'error');
      }
    });

    document.getElementById('aiChatForm')?.addEventListener('submit', async (e) => {
      e.preventDefault();
      const input = document.getElementById('aiPromptInput');
      const prompt = input?.value.trim();
      if (!prompt) return;
      const sendBtn = document.getElementById('aiSendBtn');
      const saveAsInstruction = document.getElementById('aiSaveAsRule')?.checked || false;
      const instructionTitle = document.getElementById('aiPromptRuleTitle')?.value.trim() || '';
      const focusProjectId = document.getElementById('aiFocusProject')?.value || '';

      try {
        if (sendBtn) sendBtn.disabled = true;
        const res = await window.api.sendAdminAiMessage({
          prompt,
          focusProjectId,
          saveAsInstruction,
          instructionTitle
        });
        if (input) input.value = '';
        if (document.getElementById('aiSaveAsRule')) document.getElementById('aiSaveAsRule').checked = false;
        if (document.getElementById('aiPromptRuleTitle')) {
          document.getElementById('aiPromptRuleTitle').value = '';
          document.getElementById('aiPromptRuleTitle').classList.add('is-hidden');
        }
        if (res?.blocked) {
          window.Admin.showToast('Prompt blocked by security filter', 'error');
        } else if (res?.proposals?.length) {
          window.Admin.showToast(`Staged ${res.proposals.length} proposal(s) for approval`, 'info');
        }
        await loadAll();
      } catch (err) {
        window.Admin.showToast(err.message || 'AI request failed', 'error');
      } finally {
        if (sendBtn) sendBtn.disabled = false;
      }
    });

    document.getElementById('clearHistoryBtn')?.addEventListener('click', async function () {
      const ok = await window.Admin.confirm({
        title: 'Clear AI Chat History',
        message: 'Clear Private AI chat history? Saved persistent instructions will stay intact.',
        confirmLabel: 'Clear Chat',
        dangerous: true
      });
      if (!ok) return;
      window.Admin.setButtonBusy(this, true, 'Clearing...');
      try {
        await window.api.clearAdminAiHistory();
        window.Admin.showToast('AI history cleared', 'info');
        await loadAll();
      } catch (err) {
        window.Admin.showToast(err.message || 'Clear failed', 'error');
      } finally {
        window.Admin.setButtonBusy(this, false);
      }
    });
  }

  document.addEventListener('DOMContentLoaded', init);
})();
