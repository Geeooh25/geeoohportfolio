
(function (root, factory) {
  if (typeof module === 'object' && module.exports) {
    module.exports = factory();
  } else {
    root.GeeoohMarkdown = factory();
  }
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  function escapeHTML(str) {
    return String(str == null ? '' : str)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function sanitizeUrl(rawUrl) {
    if (!rawUrl || typeof rawUrl !== 'string') return null;
    var cleaned = rawUrl.replace(/[\u0000-\u001F\u007F]/g, '').trim();
    if (!cleaned) return null;

    if (cleaned.charAt(0) === '/' && cleaned.charAt(1) !== '/') {
      return cleaned;
    }
    if (cleaned.charAt(0) === '#') {
      return cleaned;
    }

    var schemeMatch = cleaned.match(/^([a-zA-Z][a-zA-Z0-9+.-]*):/);
    if (!schemeMatch) return null;
    var scheme = schemeMatch[1].toLowerCase();
    if (scheme !== 'http' && scheme !== 'https' && scheme !== 'mailto') {
      return null;
    }
    if ((scheme === 'http' || scheme === 'https') && !/^https?:\/\/[^\s<>"']+$/i.test(cleaned)) {
      return null;
    }
    if (scheme === 'mailto' && !/^mailto:[^\s<>"']+@[^\s<>"']+$/i.test(cleaned)) {
      return null;
    }
    return cleaned;
  }

  /**
   * Strip or convert stray HTML tags outside fenced/inline code blocks and math blocks
   * so raw HTML tags never appear in chat prose, headings, lists, or tables.
   */
  var HTML_TAG_NAMES =
    'a|abbr|address|article|aside|audio|b|bdi|bdo|blockquote|body|br|button|caption|cite|code|col|colgroup|' +
    'data|dd|del|details|dfn|div|dl|dt|em|fieldset|figcaption|figure|footer|form|h[1-6]|head|header|hr|html|' +
    'i|iframe|img|input|ins|kbd|label|legend|li|link|main|mark|meta|nav|noscript|ol|optgroup|option|p|pre|' +
    'progress|q|rp|rt|ruby|s|samp|script|section|select|small|source|span|strong|strike|style|sub|summary|sup|svg|' +
    'table|tbody|td|template|textarea|tfoot|th|thead|time|title|tr|track|u|ul|var|video|wbr';

  var RE_KNOWN_HTML_TAG = new RegExp('<\\/?(?:' + HTML_TAG_NAMES + ')\\b(?:\\s+[^<>]*)?\\/?>', 'gi');
  var RE_CLOSING_ANY_TAG = /<\/[a-zA-Z][a-zA-Z0-9:-]*\s*>/g;
  var RE_SELF_ANY_TAG = /<[a-zA-Z][a-zA-Z0-9:-]*(?:\s*\/|\s+[a-zA-Z_:][a-zA-Z0-9_.:-]*(?:=[^\s<>]+)?)*\s*\/?>/g;

  function isLikelyInlineMathInner(inner) {
    if (!inner || !inner.trim()) return false;
    if (/^\s|\s$/.test(inner)) return false;
    if (inner.indexOf('\n') !== -1) return false;
    if (/^\d+(?:[.,]\d+)?(?:\s*(?:k|m|b|t|usd|eur|gbp|ngn))?$/i.test(inner)) return false;
    return true;
  }

  function stripStrayHtmlOutsideCode(rawInput, streaming) {
    var text = String(rawInput == null ? '' : rawInput).replace(/\r\n/g, '\n');
    if (!text || text.indexOf('<') === -1) return text;

    var held = [];
    function holdSegment(seg) {
      var k = '\u0000HTMLHOLD_' + held.length + '\u0000';
      held.push(seg);
      return k;
    }

    // 1. Protect fenced code blocks (closed and optionally unclosed at EOF during streaming)
    var lines = text.split('\n');
    var maskedLines = [];
    var i = 0;
    while (i < lines.length) {
      var fenceM = lines[i].match(/^\s{0,3}(`{3,}|~{3,})([^\s`~]*)\s*$/);
      if (fenceM) {
        var fChar = fenceM[1].charAt(0);
        var fLen = fenceM[1].length;
        var closeRe = new RegExp('^\\s{0,3}' + fChar + '{' + fLen + ',}\\s*$');
        var blockLines = [lines[i]];
        i++;
        while (i < lines.length) {
          blockLines.push(lines[i]);
          if (closeRe.test(lines[i])) {
            i++;
            break;
          }
          i++;
        }
        maskedLines.push(holdSegment(blockLines.join('\n')));
        continue;
      }
      maskedLines.push(lines[i]);
      i++;
    }
    text = maskedLines.join('\n');

    // 2. Protect inline code
    text = text.replace(/`([^`\n]+)`/g, function (m) {
      return holdSegment(m);
    });

    // 3. Protect explicit math delimiters (preserving < and > math inequalities)
    text = text.replace(/\$\$([\s\S]*?)\$\$/g, function (m) {
      return holdSegment(m.replace(/<br\s*\/?>/gi, ' '));
    });
    text = text.replace(/\\\[([\s\S]*?)\\\]/g, function (m) {
      return holdSegment(m.replace(/<br\s*\/?>/gi, ' '));
    });
    text = text.replace(/\\\(([\s\S]*?)\\\)/g, function (m) {
      return holdSegment(m.replace(/<br\s*\/?>/gi, ' '));
    });
    text = text.replace(/(^|[^\\])\$([^$\n]+?)\$(?!\d)/g, function (m, pre, inner) {
      if (!isLikelyInlineMathInner(inner)) return m;
      return pre + holdSegment('$' + inner.replace(/<br\s*\/?>/gi, ' ') + '$');
    });

    // 4. Convert common HTML formatting tags into clean Markdown
    text = text
      .replace(/<!--[\s\S]*?-->/g, '')
      .replace(/<sup\b[^>]*>([\s\S]*?)<\/sup>/gi, '^{$1}')
      .replace(/<sub\b[^>]*>([\s\S]*?)<\/sub>/gi, '_{$1}')
      .replace(/<h([1-6])\b[^>]*>([\s\S]*?)<\/h\1>/gi, function (_m, lvl, inner) {
        return '\n' + '#'.repeat(parseInt(lvl, 10) || 3) + ' ' + inner.trim() + '\n';
      })
      .replace(/<(?:strong|b)\b[^>]*>([\s\S]*?)<\/(?:strong|b)>/gi, '**$1**')
      .replace(/<(?:em|i)\b[^>]*>([\s\S]*?)<\/(?:em|i)>/gi, '*$1*')
      .replace(/<(?:del|s|strike)\b[^>]*>([\s\S]*?)<\/(?:del|s|strike)>/gi, '~~$1~~')
      .replace(/<code\b[^>]*>([\s\S]*?)<\/code>/gi, '`$1`')
      .replace(/<a\b[^>]*href=["']([^"']+)["'][^>]*>([\s\S]*?)<\/a>/gi, '[$2]($1)')
      .replace(/<li\b[^>]*>([\s\S]*?)<\/li>/gi, '\n- $1')
      .replace(/<hr\s*\/?>/gi, '\n---\n');

    // Handle <br> cleanly per-line: inside Markdown tables use '; ', elsewhere '\n'
    text = text
      .split('\n')
      .map(function (ln) {
        if (/<br\s*\/?>/i.test(ln)) {
          var trimmed = ln.trim();
          if (trimmed.charAt(0) === '|' || (/\|/.test(trimmed) && trimmed.split('|').length >= 3)) {
            return ln.replace(/\s*<br\s*\/?>\s*/gi, '; ');
          }
          return ln.replace(/<br\s*\/?>/gi, '\n');
        }
        return ln;
      })
      .join('\n');

    text = text
      .replace(/<\/(?:p|div|tr|blockquote|section|article|ul|ol|table|thead|tbody|h[1-6])>/gi, '\n')
      .replace(/<\/(?:td|th)>/gi, ' | ')
      .replace(RE_KNOWN_HTML_TAG, '')
      .replace(RE_CLOSING_ANY_TAG, '');

    // Strip tight non-math wrapper tags like <tag> or <tag/> without touching math like `a < b` or `0 < x < 10`
    text = text.replace(RE_SELF_ANY_TAG, function (m) {
      // If it looks like `<tag attr=...>` or simple `<word>` that is an HTML tag, remove;
      // leave things alone only if not matched by tag structure (RE_SELF_ANY_TAG only matches tag-syntax)
      return m.indexOf('=') !== -1 || /^<[a-zA-Z]{1,16}\/?>$/.test(m) ? '' : m;
    });

    if (streaming) {
      text = text.replace(/<\/?(?:br|strong|em|p|div|span|ul|ol|li|table|tr|td|th|b|i|a)\b[^>]*$/i, '');
    }

    text = text.replace(/\n{3,}/g, '\n\n');

    text = text.replace(/\u0000HTMLHOLD_(\d+)\u0000/g, function (_m, idx) {
      return held[parseInt(idx, 10)] || '';
    });

    return text;
  }

  /* =========================================================
   * SAFE LATEX / MATHEMATICAL FUNCTION & EQUATION RENDERER
   * ========================================================= */
  var MATH_SYMBOLS = {
    alpha: 'α', beta: 'β', gamma: 'γ', delta: 'δ', epsilon: 'ε', varepsilon: 'ε',
    zeta: 'ζ', eta: 'η', theta: 'θ', vartheta: 'ϑ', iota: 'ι', kappa: 'κ',
    lambda: 'λ', mu: 'μ', nu: 'ν', xi: 'ξ', pi: 'π', varpi: 'ϖ', rho: 'ρ',
    varrho: 'ϱ', sigma: 'σ', varsigma: 'ς', tau: 'τ', upsilon: 'υ', phi: 'φ',
    varphi: 'ϕ', chi: 'χ', psi: 'ψ', omega: 'ω',
    Gamma: 'Γ', Delta: 'Δ', Theta: 'Θ', Lambda: 'Λ', Xi: 'Ξ', Pi: 'Π',
    Sigma: 'Σ', Upsilon: 'Υ', Phi: 'Φ', Psi: 'Ψ', Omega: 'Ω',
    sum: '∑', prod: '∏', coprod: '∐', int: '∫', iint: '∬', iiint: '∭', oint: '∮',
    partial: '∂', nabla: '∇', infty: '∞', pm: '±', mp: '∓', times: '×', div: '÷',
    cdot: '·', ast: '∗', star: '⋆', circ: '∘', bullet: '•',
    leq: '≤', le: '≤', geq: '≥', ge: '≥', neq: '≠', ne: '≠',
    approx: '≈', equiv: '≡', cong: '≅', sim: '∼', simeq: '≃', propto: '∝',
    ll: '≪', gg: '≫', perp: '⊥', parallel: '∥',
    to: '→', rightarrow: '→', leftarrow: '←', leftrightarrow: '↔',
    Rightarrow: '⇒', Leftarrow: '⇐', Leftrightarrow: '⇔', iff: '⟺', implies: '⟹',
    mapsto: '↦', longmapsto: '⟼', uparrow: '↑', downarrow: '↓',
    forall: '∀', exists: '∃', nexists: '∄', in: '∈', notin: '∉', ni: '∋',
    subset: '⊂', subseteq: '⊆', supset: '⊃', supseteq: '⊇', nsubset: '⊄',
    cup: '∪', cap: '∩', bigcup: '⋃', bigcap: '⋂', setminus: '∖',
    emptyset: '∅', varnothing: '∅',
    land: '∧', wedge: '∧', lor: '∨', vee: '∨', lnot: '¬', neg: '¬',
    therefore: '∴', because: '∵', angle: '∠', triangle: '△', degree: '°',
    prime: '′', dprime: '″', ell: 'ℓ', hbar: 'ℏ', Re: 'ℜ', Im: 'ℑ', aleph: 'ℵ',
    dots: '…', ldots: '…', cdots: '⋯', vdots: '⋮', ddots: '⋱',
    langle: '⟨', rangle: '⟩', lceil: '⌈', rceil: '⌉', lfloor: '⌊', rfloor: '⌋',
    mid: '|', '|' : '‖'
  };

  var MATH_OPERATORS = {
    sin: 1, cos: 1, tan: 1, cot: 1, sec: 1, csc: 1,
    arcsin: 1, arccos: 1, arctan: 1, sinh: 1, cosh: 1, tanh: 1, coth: 1,
    log: 1, ln: 1, lg: 1, exp: 1, lim: 1, limsup: 1, liminf: 1,
    max: 1, min: 1, sup: 1, inf: 1, det: 1, dim: 1, deg: 1, gcd: 1, lcm: 1,
    mod: 1, bmod: 1, pmod: 1, arg: 1, ker: 1, Pr: 1
  };

  var BLACKBOARD_MAP = {
    R: 'ℝ', N: 'ℕ', Z: 'ℤ', Q: 'ℚ', C: 'ℂ', P: 'ℙ', E: '𝔼', F: '𝔽', H: 'ℍ'
  };

  function skipWs(src, pos) {
    while (pos < src.length && /\s/.test(src.charAt(pos))) pos++;
    return pos;
  }

  function readBracedRaw(src, startPos) {
    var pos = skipWs(src, startPos);
    if (pos >= src.length) return { content: '', next: pos };
    if (src.charAt(pos) === '{') {
      var depth = 1;
      var i = pos + 1;
      while (i < src.length && depth > 0) {
        if (src.charAt(i) === '\\' && i + 1 < src.length) {
          i += 2;
          continue;
        }
        if (src.charAt(i) === '{') depth++;
        else if (src.charAt(i) === '}') depth--;
        i++;
      }
      var end = depth === 0 ? i - 1 : i;
      return { content: src.slice(pos + 1, end), next: i };
    }
    if (src.charAt(pos) === '\\') {
      var mCmd = src.slice(pos).match(/^\\(?:[a-zA-Z]+|[^a-zA-Z\s])/);
      if (mCmd) {
        return { content: mCmd[0], next: pos + mCmd[0].length };
      }
    }
    return { content: src.charAt(pos), next: pos + 1 };
  }

  function readBracketOptRaw(src, startPos) {
    var pos = skipWs(src, startPos);
    if (pos < src.length && src.charAt(pos) === '[') {
      var close = src.indexOf(']', pos + 1);
      if (close !== -1) {
        return { content: src.slice(pos + 1, close), next: close + 1 };
      }
    }
    return null;
  }

  function renderLatexInner(rawExpr) {
    var src = String(rawExpr || '').trim();
    if (!src) return '';
    var out = [];
    var i = 0;
    var n = src.length;

    while (i < n) {
      var ch = src.charAt(i);

      if (ch === '{') {
        var grp = readBracedRaw(src, i);
        out.push(renderLatexInner(grp.content));
        i = grp.next;
        continue;
      }

      if (ch === '}') {
        i++;
        continue;
      }

      if (ch === '^' || ch === '_') {
        var tag = ch === '^' ? 'sup' : 'sub';
        var arg = readBracedRaw(src, i + 1);
        out.push('<' + tag + '>' + renderLatexInner(arg.content) + '</' + tag + '>');
        i = arg.next;
        continue;
      }

      if (ch === '\\') {
        if (i + 1 < n && src.charAt(i + 1) === '\\') {
          out.push('<br />');
          i += 2;
          continue;
        }
        if (i + 1 < n && src.charAt(i + 1) === ' ') {
          out.push('&nbsp;');
          i += 2;
          continue;
        }
        var escChar = src.charAt(i + 1);
        if (escChar === ',' || escChar === ':' || escChar === ';') {
          out.push('&thinsp;');
          i += 2;
          continue;
        }
        if (escChar === '!') {
          i += 2;
          continue;
        }
        if (/^[%${}&#_]$/.test(escChar)) {
          out.push(escapeHTML(escChar));
          i += 2;
          continue;
        }
        if (escChar === '|') {
          out.push('‖');
          i += 2;
          continue;
        }

        var cmdMatch = src.slice(i + 1).match(/^([a-zA-Z]+)/);
        if (!cmdMatch) {
          out.push(escapeHTML(escChar || '\\'));
          i += escChar ? 2 : 1;
          continue;
        }
        var cmd = cmdMatch[1];
        i += 1 + cmd.length;

        if (cmd === 'left' || cmd === 'right' || cmd === 'big' || cmd === 'Big' || cmd === 'bigg' || cmd === 'Bigg') {
          var p = skipWs(src, i);
          if (p < n) {
            var dCh = src.charAt(p);
            if (dCh === '.') {
              i = p + 1;
            } else if (dCh === '\\') {
              var dCmd = src.slice(p + 1).match(/^([a-zA-Z]+|[{|}])/);
              if (dCmd) {
                var tok = dCmd[1];
                if (tok === '{' || tok === '}' || tok === '|') out.push(escapeHTML(tok));
                else if (MATH_SYMBOLS[tok]) out.push(escapeHTML(MATH_SYMBOLS[tok]));
                i = p + 1 + tok.length;
              }
            } else {
              out.push(escapeHTML(dCh));
              i = p + 1;
            }
          }
          continue;
        }

        if (cmd === 'frac' || cmd === 'dfrac' || cmd === 'tfrac' || cmd === 'cfrac') {
          var num = readBracedRaw(src, i);
          var den = readBracedRaw(src, num.next);
          out.push(
            '<span class="chat-md-frac">' +
              '<span class="chat-md-frac-num">' + renderLatexInner(num.content) + '</span>' +
              '<span class="chat-md-frac-den">' + renderLatexInner(den.content) + '</span>' +
            '</span>'
          );
          i = den.next;
          continue;
        }

        if (cmd === 'sqrt') {
          var opt = readBracketOptRaw(src, i);
          var radStart = opt ? opt.next : i;
          var rad = readBracedRaw(src, radStart);
          var idxHtml = opt ? '<sup class="chat-md-sqrt-idx">' + renderLatexInner(opt.content) + '</sup>' : '';
          out.push(
            '<span class="chat-md-sqrt">' +
              idxHtml +
              '<span class="chat-md-sqrt-sign">√</span>' +
              '<span class="chat-md-radicand">' + renderLatexInner(rad.content) + '</span>' +
            '</span>'
          );
          i = rad.next;
          continue;
        }

        if (cmd === 'overline' || cmd === 'bar') {
          var ov = readBracedRaw(src, i);
          out.push('<span class="chat-md-overline">' + renderLatexInner(ov.content) + '</span>');
          i = ov.next;
          continue;
        }

        if (cmd === 'hat') {
          var hv = readBracedRaw(src, i);
          out.push(renderLatexInner(hv.content) + '&#770;');
          i = hv.next;
          continue;
        }

        if (cmd === 'vec') {
          var vv = readBracedRaw(src, i);
          out.push(renderLatexInner(vv.content) + '&#8407;');
          i = vv.next;
          continue;
        }

        if (cmd === 'text' || cmd === 'textrm' || cmd === 'mathrm' || cmd === 'operatorname' || cmd === 'mbox') {
          var tv = readBracedRaw(src, i);
          out.push('<span class="chat-md-op">' + escapeHTML(tv.content) + '</span>');
          i = tv.next;
          continue;
        }

        if (cmd === 'mathbf' || cmd === 'boldsymbol' || cmd === 'bf') {
          var bv = readBracedRaw(src, i);
          out.push('<strong class="chat-md-bf">' + renderLatexInner(bv.content) + '</strong>');
          i = bv.next;
          continue;
        }

        if (cmd === 'mathbb') {
          var bbv = readBracedRaw(src, i);
          var trimmedBb = bbv.content.trim();
          if (trimmedBb.length === 1 && BLACKBOARD_MAP[trimmedBb]) {
            out.push('<span class="chat-md-op">' + BLACKBOARD_MAP[trimmedBb] + '</span>');
          } else {
            out.push('<strong class="chat-md-bf">' + escapeHTML(trimmedBb) + '</strong>');
          }
          i = bbv.next;
          continue;
        }

        if (cmd === 'begin') {
          var env = readBracedRaw(src, i);
          var envName = env.content.trim();
          var endTag = '\\end{' + envName + '}';
          var endPos = src.indexOf(endTag, env.next);
          var bodyRaw = endPos === -1 ? src.slice(env.next) : src.slice(env.next, endPos);
          var rows = bodyRaw.split(/\\\\/).map(function (r) {
            return r.split('&').map(function (cell) {
              return '<span class="chat-md-matrix-cell">' + renderLatexInner(cell) + '</span>';
            }).join(' ');
          });
          out.push('<span class="chat-md-cases">' + rows.join('<br />') + '</span>');
          i = endPos === -1 ? n : endPos + endTag.length;
          continue;
        }

        if (cmd === 'quad') {
          out.push('&emsp;');
          continue;
        }
        if (cmd === 'qquad') {
          out.push('&emsp;&emsp;');
          continue;
        }
        if (cmd === 'not') {
          var nextPos = skipWs(src, i);
          var nextCmd = src.slice(nextPos).match(/^\\([a-zA-Z]+)/);
          if (nextCmd && nextCmd[1] === 'in') {
            out.push('∉');
            i = nextPos + 3;
            continue;
          }
          if (src.charAt(nextPos) === '=') {
            out.push('≠');
            i = nextPos + 1;
            continue;
          }
          out.push('¬');
          continue;
        }

        if (MATH_OPERATORS[cmd]) {
          out.push('<span class="chat-md-op">' + escapeHTML(cmd) + '</span>');
          continue;
        }

        if (MATH_SYMBOLS[cmd]) {
          out.push(escapeHTML(MATH_SYMBOLS[cmd]));
          continue;
        }

        // Unrecognized TeX command fallback: strip backslash gracefully
        out.push('<span class="chat-md-op">' + escapeHTML(cmd) + '</span>');
        continue;
      }

      if (ch === '~') {
        out.push('&nbsp;');
        i++;
        continue;
      }

      if (ch === '&') {
        out.push('&ensp;');
        i++;
        continue;
      }

      out.push(escapeHTML(ch));
      i++;
    }

    return out.join('');
  }

  function renderMathExpression(rawExpr, isDisplay) {
    var cleanRaw = String(rawExpr || '').trim();
    var rendered = renderLatexInner(cleanRaw);
    if (isDisplay) {
      return '<div class="chat-md-math-block" role="math" aria-label="' + escapeHTML(cleanRaw) + '">' + rendered + '</div>';
    }
    return '<span class="chat-md-math" role="math" aria-label="' + escapeHTML(cleanRaw) + '">' + rendered + '</span>';
  }

  var LANG_LABELS = {
    js: 'JavaScript',
    javascript: 'JavaScript',
    mjs: 'JavaScript',
    cjs: 'JavaScript',
    jsx: 'JSX',
    ts: 'TypeScript',
    typescript: 'TypeScript',
    tsx: 'TSX',
    html: 'HTML',
    htm: 'HTML',
    xml: 'XML',
    svg: 'SVG',
    css: 'CSS',
    scss: 'SCSS',
    sass: 'Sass',
    json: 'JSON',
    py: 'Python',
    python: 'Python',
    sh: 'Bash',
    bash: 'Bash',
    zsh: 'Zsh',
    shell: 'Shell',
    sql: 'SQL',
    md: 'Markdown',
    markdown: 'Markdown',
    yml: 'YAML',
    yaml: 'YAML',
    env: 'Env',
    txt: 'Text',
    text: 'Text'
  };

  function normalizeLang(lang) {
    var key = String(lang || '').trim().toLowerCase().replace(/[^a-z0-9_+-]/g, '');
    return {
      key: key || 'text',
      label: LANG_LABELS[key] || (key ? key.toUpperCase() : 'Code')
    };
  }

  /**
   * Single-pass syntax highlighter that emits ONLY HTML-escaped spans.
   */
  function highlightCode(rawCode, langKey) {
    var code = String(rawCode || '');
    if (!code) return '';

    var lang = String(langKey || 'text').toLowerCase();
    var isMarkup = lang === 'html' || lang === 'htm' || lang === 'xml' || lang === 'svg';
    var isCss = lang === 'css' || lang === 'scss' || lang === 'sass';
    var isJson = lang === 'json';
    var isPython = lang === 'py' || lang === 'python';
    var isShell = lang === 'sh' || lang === 'bash' || lang === 'zsh' || lang === 'shell';
    var isSql = lang === 'sql';

    var kwSet;
    if (isPython) {
      kwSet = /^(?:and|as|assert|async|await|break|class|continue|def|del|elif|else|except|finally|for|from|global|if|import|in|is|lambda|nonlocal|not|or|pass|raise|return|try|while|with|yield|True|False|None|self)$/;
    } else if (isSql) {
      kwSet = /^(?:SELECT|FROM|WHERE|INSERT|INTO|VALUES|UPDATE|SET|DELETE|CREATE|TABLE|ALTER|DROP|JOIN|LEFT|RIGHT|INNER|OUTER|ON|AS|AND|OR|NOT|NULL|IS|IN|ORDER|BY|GROUP|HAVING|LIMIT|OFFSET|PRIMARY|KEY|DEFAULT|DISTINCT|UNION|ALL|CASE|WHEN|THEN|ELSE|END)$/i;
    } else if (isShell) {
      kwSet = /^(?:if|then|else|elif|fi|for|while|do|done|case|esac|function|return|export|local|echo|cd|ls|npm|npx|node|git|curl|mkdir|rm|cp|mv|sudo|true|false)$/;
    } else if (isJson) {
      kwSet = /^(?:true|false|null)$/;
    } else {
      kwSet = /^(?:async|await|break|case|catch|class|const|continue|debugger|default|delete|do|else|enum|export|extends|false|finally|for|from|function|if|implements|import|in|instanceof|interface|let|new|null|of|package|private|protected|public|return|static|super|switch|this|throw|true|try|type|typeof|undefined|var|void|while|with|yield)$/;
    }

    function wrap(cls, text) {
      return '<span class="tok ' + cls + '">' + escapeHTML(text) + '</span>';
    }

    if (isMarkup) {
      var out = [];
      var i = 0;
      var n = code.length;
      while (i < n) {
        if (code.slice(i, i + 4) === '<!--') {
          var endCom = code.indexOf('-->', i + 4);
          var sliceEnd = endCom === -1 ? n : endCom + 3;
          out.push(wrap('tok-com', code.slice(i, sliceEnd)));
          i = sliceEnd;
          continue;
        }
        if (code[i] === '<') {
          var gt = code.indexOf('>', i);
          if (gt === -1) {
            out.push(escapeHTML(code.slice(i)));
            break;
          }
          var tagBody = code.slice(i + 1, gt);
          var mTag = tagBody.match(/^(\/?)([a-zA-Z][a-zA-Z0-9:-]*)([\s\S]*)$/);
          if (!mTag) {
            out.push(escapeHTML(code.slice(i, gt + 1)));
            i = gt + 1;
            continue;
          }
          var htmlParts = [wrap('tok-punct', '<' + mTag[1]) + wrap('tok-tag', mTag[2])];
          var attrs = mTag[3];
          var j = 0;
          while (j < attrs.length) {
            if (attrs[j] === '"' || attrs[j] === "'") {
              var q = attrs[j];
              var k = j + 1;
              while (k < attrs.length && attrs[k] !== q) k++;
              htmlParts.push(wrap('tok-str', attrs.slice(j, Math.min(attrs.length, k + 1))));
              j = k + 1;
            } else {
              var attrMatch = attrs.slice(j).match(/^([a-zA-Z_:][a-zA-Z0-9_.:-]*)(?=\s*=|\s|\/?$)/);
              if (attrMatch && (j === 0 || /\s/.test(attrs[j - 1]))) {
                htmlParts.push(wrap('tok-attr', attrMatch[1]));
                j += attrMatch[1].length;
              } else {
                htmlParts.push(escapeHTML(attrs[j]));
                j++;
              }
            }
          }
          htmlParts.push(wrap('tok-punct', '>'));
          out.push(htmlParts.join(''));
          i = gt + 1;
          continue;
        }
        var nextLt = code.indexOf('<', i);
        var plainEnd = nextLt === -1 ? n : nextLt;
        out.push(escapeHTML(code.slice(i, plainEnd)));
        i = plainEnd;
      }
      return out.join('');
    }

    var outParts = [];
    var idx = 0;
    var len = code.length;

    while (idx < len) {
      var ch = code[idx];

      if (ch === '/' && code[idx + 1] === '*') {
        var endBlock = code.indexOf('*/', idx + 2);
        var endPos = endBlock === -1 ? len : endBlock + 2;
        outParts.push(wrap('tok-com', code.slice(idx, endPos)));
        idx = endPos;
        continue;
      }

      if (
        (ch === '/' && code[idx + 1] === '/' && !isCss) ||
        (ch === '#' && (isPython || isShell)) ||
        (ch === '-' && code[idx + 1] === '-' && isSql)
      ) {
        var nl = code.indexOf('\n', idx);
        var lineEnd = nl === -1 ? len : nl;
        outParts.push(wrap('tok-com', code.slice(idx, lineEnd)));
        idx = lineEnd;
        continue;
      }

      if (ch === '"' || ch === "'" || (ch === '`' && !isCss && !isJson)) {
        var quote = ch;
        var pos = idx + 1;
        while (pos < len) {
          if (code[pos] === '\\') {
            pos += 2;
            continue;
          }
          if (code[pos] === quote) {
            pos++;
            break;
          }
          if (quote !== '`' && code[pos] === '\n') {
            break;
          }
          pos++;
        }
        var strLit = code.slice(idx, pos);
        if (isJson && quote === '"' && /^\s*:/.test(code.slice(pos))) {
          outParts.push(wrap('tok-prop', strLit));
        } else {
          outParts.push(wrap('tok-str', strLit));
        }
        idx = pos;
        continue;
      }

      if (isCss && ch === '@') {
        var atMatch = code.slice(idx).match(/^@[a-zA-Z-]+/);
        if (atMatch) {
          outParts.push(wrap('tok-kw', atMatch[0]));
          idx += atMatch[0].length;
          continue;
        }
      }
      if (isCss && ch === '#') {
        var hexMatch = code.slice(idx).match(/^#[0-9a-fA-F]{3,8}\b/);
        if (hexMatch) {
          outParts.push(wrap('tok-num', hexMatch[0]));
          idx += hexMatch[0].length;
          continue;
        }
      }

      if (/[0-9]/.test(ch) && (idx === 0 || !/[a-zA-Z_$]/.test(code[idx - 1]))) {
        var numMatch = code.slice(idx).match(/^(?:0x[0-9a-fA-F]+|\d+(?:\.\d+)?(?:px|rem|em|vh|vw|ms|s|%)?)/);
        if (numMatch) {
          outParts.push(wrap('tok-num', numMatch[0]));
          idx += numMatch[0].length;
          continue;
        }
      }

      if (/[a-zA-Z_$]/.test(ch)) {
        var idMatch = code.slice(idx).match(/^[a-zA-Z_$][a-zA-Z0-9_$-]*/);
        if (idMatch) {
          var word = idMatch[0];
          var after = code.slice(idx + word.length);
          if (isCss && /^\s*:/.test(after)) {
            outParts.push(wrap('tok-prop', word));
          } else if (kwSet.test(word)) {
            outParts.push(wrap('tok-kw', word));
          } else if (/^\s*\(/.test(after)) {
            outParts.push(wrap('tok-fn', word));
          } else if (/^[A-Z][a-zA-Z0-9_]*$/.test(word) && word.length > 1) {
            outParts.push(wrap('tok-type', word));
          } else {
            outParts.push(escapeHTML(word));
          }
          idx += word.length;
          continue;
        }
      }

      outParts.push(escapeHTML(ch));
      idx++;
    }

    return outParts.join('');
  }

  function renderCodeBlock(rawCode, langRaw, isStreamingUnclosed) {
    var info = normalizeLang(langRaw);
    var highlighted = highlightCode(rawCode, info.key);
    var streamingCls = isStreamingUnclosed ? ' is-streaming-block' : '';
    return (
      '<div class="chat-md-codeblock' + streamingCls + '" data-lang="' + escapeHTML(info.key) + '">' +
        '<div class="chat-md-code-header">' +
          '<span class="chat-md-code-lang">' + escapeHTML(info.label) + '</span>' +
          '<button type="button" class="chat-md-copy-btn" aria-label="Copy code">' +
            '<span class="material-symbols-outlined">content_copy</span>' +
            '<span class="chat-md-copy-label">Copy</span>' +
          '</button>' +
        '</div>' +
        '<pre class="chat-md-pre"><code class="chat-md-pre-code">' + highlighted + '</code></pre>' +
      '</div>'
    );
  }

  /**
   * Inline Markdown + Math formatter with strict XSS protection & streaming fallback.
   */
  function formatInline(rawText, opts) {
    var streaming = !!(opts && opts.streaming);
    var text = String(rawText || '');
    var tokens = [];

    function hold(html) {
      var key = '\u0000TOKN_' + tokens.length + '\u0000';
      tokens.push(html);
      return key;
    }

    // 1. Inline code (protected before math & markdown rules)
    text = text.replace(/`([^`\n]+)`/g, function (_m, inner) {
      return hold('<code class="chat-md-code">' + escapeHTML(inner) + '</code>');
    });
    if (streaming) {
      text = text.replace(/`([^`\n]+)$/, function (_m, partialCode) {
        return hold('<code class="chat-md-code">' + escapeHTML(partialCode) + '</code>');
      });
    }

    // 2. Inline Math: $$...$$, \[...\], \(...\), and strict non-currency $...$
    text = text.replace(/\$\$([^$\n]+?)\$\$/g, function (_m, inner) {
      return hold(renderMathExpression(inner, true));
    });
    text = text.replace(/\\\[([^\]\n]+?)\\\]/g, function (_m, inner) {
      return hold(renderMathExpression(inner, true));
    });
    text = text.replace(/\\\((.+?)\\\)/g, function (_m, inner) {
      return hold(renderMathExpression(inner, false));
    });
    text = text.replace(/(^|[^\\])\$([^$\n]+?)\$(?!\d)/g, function (match, pre, inner) {
      if (!isLikelyInlineMathInner(inner)) return match;
      return pre + hold(renderMathExpression(inner, false));
    });
    if (streaming) {
      text = text.replace(/\\\(([^\n]+)$/, function (_m, partialMath) {
        return hold(renderMathExpression(partialMath, false));
      });
      text = text.replace(/(^|[^\\])\$([^$\s\n][^$\n]{1,})$/, function (match, pre, partialMath) {
        if (/^\d+(?:[.,]\d+)?$/.test(partialMath.trim())) return match;
        return pre + hold(renderMathExpression(partialMath, false));
      });
    }

    // 3. Markdown links [label](url) — validate scheme strictly!
    text = text.replace(/\[([^\]]+)\]\(([^)\s]+(?:\s+"[^"]*")?)\)/g, function (_m, label, target) {
      var rawHref = String(target).replace(/\s+"[^"]*"$/, '');
      var safeHref = sanitizeUrl(rawHref);
      if (!safeHref) {
        return escapeHTML(label);
      }
      return hold(
        '<a href="' + escapeHTML(safeHref) + '" target="_blank" rel="noopener noreferrer" class="chat-md-link">' +
          escapeHTML(label) +
        '</a>'
      );
    });

    if (streaming) {
      text = text.replace(/\[([^\]]+)\]\([^)\n]*$/, function (_m, label) {
        return hold('<span class="chat-md-link-pending">' + escapeHTML(label) + '</span>');
      });
    }

    // 4. Bare http(s) URLs
    text = text.replace(/(https?:\/\/[^\s<>"']+)/g, function (match) {
      var trailing = '';
      var url = match;
      while (/[.,;:!?)}\]]$/.test(url)) {
        trailing = url.slice(-1) + trailing;
        url = url.slice(0, -1);
      }
      var safeHref = sanitizeUrl(url);
      if (!safeHref) return escapeHTML(match);
      return (
        hold(
          '<a href="' + escapeHTML(safeHref) + '" target="_blank" rel="noopener noreferrer" class="chat-md-link">' +
            escapeHTML(safeHref) +
          '</a>'
        ) + escapeHTML(trailing)
      );
    });

    // 5. Bare TeX commands / math powers & indices written without $...$ (e.g., f(x) = x^2 + 3*x_1, \frac{a}{b})
    text = text.replace(/\\(?:frac|dfrac|tfrac)\s*\{([^{}]+)\}\s*\{([^{}]+)\}/g, function (m) {
      return hold(renderMathExpression(m, false));
    });
    text = text.replace(/\\sqrt(?:\[[^\]]+\])?\s*\{[^{}]+\}/g, function (m) {
      return hold(renderMathExpression(m, false));
    });
    text = text.replace(/([a-zA-Z0-9)\]])\^\{([^}\n]+)\}/g, function (_m, base, exp) {
      return escapeHTML(base) + hold('<sup class="chat-md-sup">' + renderLatexInner(exp) + '</sup>');
    });
    text = text.replace(/([a-zA-Z0-9)\]])\^(-?[a-zA-Z0-9]+)(?![a-zA-Z0-9_])/g, function (_m, base, exp) {
      return escapeHTML(base) + hold('<sup class="chat-md-sup">' + escapeHTML(exp) + '</sup>');
    });
    text = text.replace(/(^|[^a-zA-Z0-9_])([a-zA-Z])_\{([^}\n]+)\}/g, function (_m, pre, base, sub) {
      return pre + escapeHTML(base) + hold('<sub class="chat-md-sub">' + renderLatexInner(sub) + '</sub>');
    });
    text = text.replace(/(^|[^a-zA-Z0-9_])([a-zA-Z])_(\d{1,3}|[ijkmn])(?![a-zA-Z0-9_])/g, function (_m, pre, base, sub) {
      return pre + escapeHTML(base) + hold('<sub class="chat-md-sub">' + escapeHTML(sub) + '</sub>');
    });

    // Escape remaining plain text once!
    var out = escapeHTML(text);

    // 6. Strikethrough, Bold+Italic, Bold, Italic (preserving math multiplication like a*x or a * b * c)
    out = out
      .replace(/~~([^~\n]+)~~/g, '<del>$1</del>')
      .replace(/\*\*\*([^\s*](?:[^*\n]*?[^\s*])?)\*\*\*/g, '<strong><em>$1</em></strong>')
      .replace(/\*\*([^\s*](?:[^*\n]*?[^\s*])?)\*\*/g, '<strong>$1</strong>')
      .replace(/(^|[^a-zA-Z0-9_])__([^\s_](?:[^_\n]*?[^\s_])?)__(?=[^a-zA-Z0-9_]|$)/g, '$1<strong>$2</strong>');

    out = out.replace(/\*([^\s*](?:[^*\n]*?[^\s*])?)\*/g, function (full, inner, offset, str) {
      var prevCh = offset > 0 ? str.charAt(offset - 1) : '';
      var nextCh = offset + full.length < str.length ? str.charAt(offset + full.length) : '';
      if ((prevCh && /[a-zA-Z0-9)]/.test(prevCh)) || (nextCh && /[a-zA-Z0-9(]/.test(nextCh))) {
        return full;
      }
      return '<em>' + inner + '</em>';
    });

    out = out.replace(/(^|[^a-zA-Z0-9_])_([^\s_](?:[^_\n]*?[^\s_])?)_(?=[^a-zA-Z0-9_]|$)/g, '$1<em>$2</em>');

    if (streaming) {
      out = out.replace(/\*\*([^\s*][^*\n]+)$/, '<strong>$1</strong>');
    }

    // Restore protected tokens
    out = out.replace(/\u0000TOKN_(\d+)\u0000/g, function (_m, idx) {
      return tokens[parseInt(idx, 10)] || '';
    });

    return out;
  }

  function splitTableRow(row) {
    var trimmed = String(row || '').trim();
    if (trimmed.charAt(0) === '|') trimmed = trimmed.slice(1);
    if (trimmed.charAt(trimmed.length - 1) === '|') trimmed = trimmed.slice(0, -1);
    return trimmed.split('|').map(function (cell) { return cell.trim(); });
  }

  function parseTableAlignments(sepRow) {
    return splitTableRow(sepRow).map(function (cell) {
      var left = cell.charAt(0) === ':';
      var right = cell.charAt(cell.length - 1) === ':';
      if (left && right) return 'center';
      if (right) return 'right';
      return 'left';
    });
  }

  function isTableSeparatorRow(line) {
    return /^\s*\|?\s*:?-{2,}:?\s*(?:\|\s*:?-{2,}:?\s*)+\|?\s*$/.test(String(line || ''));
  }

  function parseListLine(line) {
    var m = String(line || '').match(/^([ \t]*)([-*+•]|\d+[.)])[ \t]+(.*)$/);
    if (!m) return null;
    var indentStr = m[1].replace(/\t/g, '  ');
    var ordered = /^\d/.test(m[2]);
    return {
      indent: indentStr.length,
      ordered: ordered,
      text: m[3]
    };
  }

  function buildNestedListHTML(listLines, opts) {
    var rootItems = [];
    var stack = [{ indent: -1, ordered: null, children: rootItems }];

    for (var idx = 0; idx < listLines.length; idx++) {
      var parsed = parseListLine(listLines[idx]);
      if (!parsed) {
        var topFrame = stack[stack.length - 1];
        if (topFrame && topFrame.children.length) {
          var lastItem = topFrame.children[topFrame.children.length - 1];
          lastItem.text += '\n' + String(listLines[idx]).trim();
        }
        continue;
      }

      while (stack.length > 1 && parsed.indent < stack[stack.length - 1].indent) {
        stack.pop();
      }

      var current = stack[stack.length - 1];
      if (parsed.indent > current.indent && current.children.length > 0) {
        var parentItem = current.children[current.children.length - 1];
        var subList = { indent: parsed.indent, ordered: parsed.ordered, items: [] };
        parentItem.subLists.push(subList);
        stack.push({ indent: parsed.indent, ordered: parsed.ordered, children: subList.items });
        current = stack[stack.length - 1];
      }

      if (current.ordered === null) current.ordered = parsed.ordered;
      current.children.push({ text: parsed.text, ordered: parsed.ordered, subLists: [] });
    }

    function renderListNodes(items, ordered) {
      if (!items.length) return '';
      var tag = ordered ? 'ol' : 'ul';
      var cls = 'chat-md-list' + (ordered ? ' is-ordered' : '');
      var liHTML = items.map(function (item) {
        var body = item.text.split('\n').map(function (part) {
          return formatInline(part, opts);
        }).join('<br>');
        var nested = item.subLists.map(function (sub) {
          return renderListNodes(sub.items, sub.ordered);
        }).join('');
        return '<li>' + body + nested + '</li>';
      }).join('');
      return '<' + tag + ' class="' + cls + '">' + liHTML + '</' + tag + '>';
    }

    var firstOrdered = rootItems.length ? rootItems[0].ordered : false;
    return renderListNodes(rootItems, firstOrdered);
  }

  function buildBlockquoteHTML(quoteLines, opts) {
    var cleanedLines = quoteLines.map(function (l) {
      return String(l || '').replace(/^\s{0,3}>\s?/, '');
    });

    var calloutType = '';
    var calloutTitle = '';
    var first = cleanedLines[0] ? cleanedLines[0].trim() : '';

    var ghCallout = first.match(/^\[!(NOTE|TIP|IMPORTANT|WARNING|CAUTION)\]$/i);
    if (ghCallout) {
      var tag = ghCallout[1].toUpperCase();
      cleanedLines.shift();
      if (tag === 'WARNING' || tag === 'CAUTION') {
        calloutType = 'warning';
        calloutTitle = tag === 'CAUTION' ? 'Caution' : 'Warning';
      } else {
        calloutType = 'note';
        calloutTitle = tag === 'TIP' ? 'Tip' : tag === 'IMPORTANT' ? 'Important' : 'Note';
      }
    } else {
      var labelMatch = first.match(/^(?:\*\*)?(Note|Tip|Important|Warning|Caution)(?:\*\*)?\s*:\s*(.*)$/i);
      if (labelMatch) {
        var word = labelMatch[1].toLowerCase();
        calloutType = (word === 'warning' || word === 'caution') ? 'warning' : 'note';
        calloutTitle = labelMatch[1].charAt(0).toUpperCase() + labelMatch[1].slice(1).toLowerCase();
        cleanedLines[0] = labelMatch[2];
      }
    }

    var innerText = cleanedLines.join('\n').trim();
    var innerHTML = renderMarkdown(innerText, opts);
    if (calloutType) {
      var iconName = calloutType === 'warning' ? 'warning' : 'info';
      return (
        '<div class="chat-md-callout is-' + calloutType + '">' +
          '<div class="chat-md-callout-head">' +
            '<span class="material-symbols-outlined">' + iconName + '</span>' +
            '<span>' + escapeHTML(calloutTitle) + '</span>' +
          '</div>' +
          '<div class="chat-md-callout-body">' + innerHTML + '</div>' +
        '</div>'
      );
    }

    return '<blockquote class="chat-md-quote">' + innerHTML + '</blockquote>';
  }

  function renderMarkdown(rawInput, opts) {
    var streaming = !!(opts && opts.streaming);
    var raw = stripStrayHtmlOutsideCode(rawInput, streaming);
    if (!raw.trim()) return '';

    var blocks = [];
    var lines = raw.split('\n');
    var i = 0;

    while (i < lines.length) {
      var line = lines[i];
      var trimmed = line.trim();

      if (!trimmed) {
        i++;
        continue;
      }

      // 1. Fenced Code Blocks (```lang or ~~~lang)
      var fenceMatch = line.match(/^\s{0,3}(`{3,}|~{3,})([^\s`~]*)\s*$/);
      if (fenceMatch) {
        var fenceChar = fenceMatch[1].charAt(0);
        var fenceMinLen = fenceMatch[1].length;
        var langRaw = fenceMatch[2] || '';
        i++;
        var codeLines = [];
        var closed = false;
        var closeRe = new RegExp('^\\s{0,3}' + fenceChar + '{' + fenceMinLen + ',}\\s*$');
        while (i < lines.length) {
          if (closeRe.test(lines[i])) {
            closed = true;
            i++;
            break;
          }
          codeLines.push(lines[i]);
          i++;
        }
        blocks.push(renderCodeBlock(codeLines.join('\n'), langRaw, !closed && streaming));
        continue;
      }

      // 1b. Block-level Display Math ($$ ... $$ or \[ ... \])
      if (trimmed.indexOf('$$') === 0 || trimmed.indexOf('\\[') === 0) {
        var isBracketMath = trimmed.indexOf('\\[') === 0;
        var closeSeq = isBracketMath ? '\\]' : '$$';
        var firstRest = trimmed.slice(2);
        var sameLineEnd = firstRest.indexOf(closeSeq);
        if (sameLineEnd !== -1 && sameLineEnd === firstRest.length - 2) {
          blocks.push(renderMathExpression(firstRest.slice(0, sameLineEnd), true));
          i++;
          continue;
        }
        if (firstRest === '' || (!isBracketMath && trimmed === '$$') || (isBracketMath && trimmed === '\\[')) {
          var mathLines = [];
          i++;
          while (i < lines.length) {
            var mTrim = lines[i].trim();
            if (mTrim === closeSeq) {
              i++;
              break;
            }
            var endIdx = lines[i].indexOf(closeSeq);
            if (endIdx !== -1) {
              mathLines.push(lines[i].slice(0, endIdx));
              i++;
              break;
            }
            mathLines.push(lines[i]);
            i++;
          }
          blocks.push(renderMathExpression(mathLines.join('\n'), true));
          continue;
        }
      }

      // 2. Horizontal Rules (---, ***, ___)
      if (/^\s{0,3}(?:-\s*-\s*-+|_\s*_\s*_+|\*\s*\*\s*\*+)\s*$/.test(line)) {
        blocks.push('<hr class="chat-md-hr" />');
        i++;
        continue;
      }

      // 3. Headings H1–H6
      var hMatch = line.match(/^\s{0,3}(#{1,6})[ \t]+(.+?)(?:[ \t]+#*)?$/);
      if (hMatch) {
        var level = hMatch[1].length;
        blocks.push(
          '<div class="chat-md-heading chat-md-h' + level + '" role="heading" aria-level="' + level + '">' +
            formatInline(hMatch[2], opts) +
          '</div>'
        );
        i++;
        continue;
      }

      // 4. Tables (Header + |---| separator + body rows)
      if (trimmed.indexOf('|') !== -1 && i + 1 < lines.length && isTableSeparatorRow(lines[i + 1])) {
        var headers = splitTableRow(lines[i]);
        var aligns = parseTableAlignments(lines[i + 1]);
        i += 2;
        var rows = [];
        while (i < lines.length && lines[i].trim() && lines[i].indexOf('|') !== -1) {
          rows.push(splitTableRow(lines[i]));
          i++;
        }
        var thead = '<thead><tr>' + headers.map(function (h, colIdx) {
          var align = aligns[colIdx] || 'left';
          return '<th style="text-align:' + align + ';">' + formatInline(h, opts) + '</th>';
        }).join('') + '</tr></thead>';
        var tbody = rows.length
          ? '<tbody>' + rows.map(function (r) {
              return '<tr>' + headers.map(function (_h, colIdx) {
                var align = aligns[colIdx] || 'left';
                return '<td style="text-align:' + align + ';">' + formatInline(r[colIdx] || '', opts) + '</td>';
              }).join('') + '</tr>';
            }).join('') + '</tbody>'
          : '';
        blocks.push('<div class="chat-md-table-wrap"><table class="chat-md-table">' + thead + tbody + '</table></div>');
        continue;
      }

      // 5. Blockquotes & Callouts
      if (/^\s{0,3}>\s?/.test(line)) {
        var qLines = [];
        while (i < lines.length && /^\s{0,3}>\s?/.test(lines[i])) {
          qLines.push(lines[i]);
          i++;
        }
        blocks.push(buildBlockquoteHTML(qLines, opts));
        continue;
      }

      // 6. Ordered & Unordered Nested Lists
      if (parseListLine(line)) {
        var listLines = [];
        while (i < lines.length) {
          var curL = lines[i];
          if (!curL.trim()) break;
          if (parseListLine(curL) || (/^[ \t]{2,}/.test(curL) && !/^\s{0,3}(?:`{3,}|~{3,}|#{1,6}\s|>)/.test(curL))) {
            listLines.push(curL);
            i++;
          } else {
            break;
          }
        }
        blocks.push(buildNestedListHTML(listLines, opts));
        continue;
      }

      // 7. Standalone Note / Important / Warning paragraph callout
      var standCallout = trimmed.match(/^\*\*(Note|Warning|Important|Caution|Tip):\*\*\s*(.+)$/i);
      if (standCallout) {
        var cWord = standCallout[1].toLowerCase();
        var cType = (cWord === 'warning' || cWord === 'caution') ? 'warning' : 'note';
        var cTitle = standCallout[1].charAt(0).toUpperCase() + standCallout[1].slice(1).toLowerCase();
        var cIcon = cType === 'warning' ? 'warning' : 'info';
        var restLines = [standCallout[2]];
        i++;
        while (
          i < lines.length &&
          lines[i].trim() &&
          !/^\s{0,3}(?:`{3,}|~{3,}|#{1,6}[ \t]|>)/.test(lines[i]) &&
          !parseListLine(lines[i])
        ) {
          restLines.push(lines[i].trim());
          i++;
        }
        blocks.push(
          '<div class="chat-md-callout is-' + cType + '">' +
            '<div class="chat-md-callout-head">' +
              '<span class="material-symbols-outlined">' + cIcon + '</span>' +
              '<span>' + escapeHTML(cTitle) + '</span>' +
            '</div>' +
            '<div class="chat-md-callout-body"><p class="chat-md-p">' +
              restLines.map(function (l) { return formatInline(l, opts); }).join('<br>') +
            '</p></div>' +
          '</div>'
        );
        continue;
      }

      // 8. Standard Paragraph (groups consecutive plain lines)
      var paraLines = [];
      while (i < lines.length) {
        var cur = lines[i];
        var curTrim = cur.trim();
        if (
          !curTrim ||
          /^\s{0,3}(`{3,}|~{3,})/.test(cur) ||
          curTrim.indexOf('$$') === 0 ||
          curTrim.indexOf('\\[') === 0 ||
          /^\s{0,3}(?:-\s*-\s*-+|_\s*_\s*_+|\*\s*\*\s*\*+)\s*$/.test(cur) ||
          /^\s{0,3}#{1,6}[ \t]+/.test(cur) ||
          /^\s{0,3}>\s?/.test(cur) ||
          /^\*\*(Note|Warning|Important|Caution|Tip):\*\*/i.test(curTrim) ||
          parseListLine(cur) ||
          (curTrim.indexOf('|') !== -1 && i + 1 < lines.length && isTableSeparatorRow(lines[i + 1]))
        ) {
          break;
        }
        paraLines.push(formatInline(cur, opts));
        i++;
      }
      if (paraLines.length) {
        blocks.push('<p class="chat-md-p">' + paraLines.join('<br>') + '</p>');
      }
    }

    return blocks.join('');
  }

  function copyTextToClipboard(text) {
    if (typeof navigator !== 'undefined' && navigator.clipboard && navigator.clipboard.writeText) {
      return navigator.clipboard.writeText(text).catch(function () {
        return legacyCopy(text);
      });
    }
    return legacyCopy(text);
  }

  function legacyCopy(text) {
    return new Promise(function (resolve, reject) {
      try {
        var ta = document.createElement('textarea');
        ta.value = text;
        ta.setAttribute('readonly', '');
        ta.style.position = 'fixed';
        ta.style.top = '-9999px';
        document.body.appendChild(ta);
        ta.select();
        var ok = document.execCommand('copy');
        document.body.removeChild(ta);
        if (ok) resolve();
        else reject(new Error('Copy failed'));
      } catch (err) {
        reject(err);
      }
    });
  }

  function wireInteractive(container) {
    if (!container || container.dataset.mdCopyWired === '1') return;
    container.dataset.mdCopyWired = '1';

    container.addEventListener('click', function (e) {
      var btn = e.target.closest('.chat-md-copy-btn');
      if (!btn) return;
      var block = btn.closest('.chat-md-codeblock');
      if (!block) return;
      var codeEl = block.querySelector('.chat-md-pre-code');
      if (!codeEl) return;

      var rawCode = codeEl.textContent || '';
      copyTextToClipboard(rawCode).then(function () {
        var icon = btn.querySelector('.material-symbols-outlined');
        var label = btn.querySelector('.chat-md-copy-label');
        btn.classList.add('is-copied');
        if (icon) icon.textContent = 'check';
        if (label) label.textContent = 'Copied';
        clearTimeout(btn._copyResetTimer);
        btn._copyResetTimer = setTimeout(function () {
          btn.classList.remove('is-copied');
          if (icon) icon.textContent = 'content_copy';
          if (label) label.textContent = 'Copy';
        }, 1800);
      }).catch(function () {});
    });
  }

  return {
    escapeHTML: escapeHTML,
    sanitizeUrl: sanitizeUrl,
    stripStrayHtmlOutsideCode: stripStrayHtmlOutsideCode,
    highlightCode: highlightCode,
    renderMath: renderMathExpression,
    render: renderMarkdown,
    wireInteractive: wireInteractive
  };
});
