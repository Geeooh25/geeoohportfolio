// ===== TERMINAL BOOT LOG CONTROLLER =====
(function () {
  'use strict';

  function createEl(tag, className, text) {
    const el = document.createElement(tag);
    if (className) el.className = className;
    if (text !== undefined && text !== null) el.textContent = text;
    return el;
  }

  function getBody() {
    return document.getElementById('terminalBody');
  }

  function scrollBottom(body) {
    if (body) body.scrollTop = body.scrollHeight;
  }

  const GeeoohTerminal = {
    clear() {
      const body = getBody();
      if (body) body.innerHTML = '';
    },

    addPhase(label) {
      const body = getBody();
      if (!body) return;
      const span = createEl('span', 'phase-label', label);
      body.appendChild(span);
      scrollBottom(body);
    },

    addCommand(cmd) {
      const body = getBody();
      if (!body) return;
      const line = createEl('div', 'terminal-line');
      line.appendChild(createEl('span', 'terminal-prompt', 'geeooh@os:~$'));
      line.appendChild(createEl('span', 'terminal-command', cmd));
      body.appendChild(line);
      scrollBottom(body);
    },

    addLine(text, statusText, statusClass, highlight) {
      const body = getBody();
      if (!body) return;
      const line = createEl('div', 'terminal-line');
      const out = createEl(
        'span',
        'terminal-output' + (highlight ? ' highlight' : ''),
        text + (statusText ? ' ' : '')
      );
      line.appendChild(out);
      if (statusText) {
        line.appendChild(createEl('span', statusClass || 'status-ok', statusText));
      }
      body.appendChild(line);
      scrollBottom(body);
    },

    addSignature(name, tagline) {
      const body = getBody();
      if (!body) return;
      if (body.querySelector('.signature-reveal')) return;
      const wrap = createEl('div', 'signature-reveal');
      wrap.appendChild(createEl('div', 'signature-name', name || 'GEEOOH'));
      wrap.appendChild(
        createEl(
          'div',
          'signature-tagline',
          tagline || "The details you don't notice are the ones that matter most."
        )
      );
      body.appendChild(wrap);
      scrollBottom(body);
    }
  };

  window.GeeoohTerminal = GeeoohTerminal;

  // Standalone fallback if boot.js is not loaded on a page
  function initTerminalFallback() {
    if (window.GeeoohBoot) return;
    const body = getBody();
    if (!body || body.children.length > 0) return;
    GeeoohTerminal.addPhase('PHASE 01 // KERNEL INIT');
    GeeoohTerminal.addCommand('./boot --geeooh-os');
    GeeoohTerminal.addLine('Mounted /dev/geeooh-core in read-write mode', '[OK]', 'status-ok');
    GeeoohTerminal.addLine('Socket.IO real-time bridge connected', '[OK]', 'status-ok');
    GeeoohTerminal.addLine('GEEOOH Portfolio Engine awakened.', '[READY]', 'status-ready', true);
  }
  if (document.readyState !== 'loading') initTerminalFallback();
  else document.addEventListener('DOMContentLoaded', initTerminalFallback);
})();
