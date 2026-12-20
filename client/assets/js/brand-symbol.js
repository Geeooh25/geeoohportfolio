/**
 * brand-symbol.js — Centralized GEEOOH Standalone Brand Symbol Helper
 * Single source of truth: /assets/images/geeooh-symbol.svg
 * Provides reusable DOM creation & safe SVG mask/hydration utilities for dynamic UI surfaces.
 */
(function (window, document) {
  'use strict';

  var SYMBOL_URL = '/assets/images/geeooh-symbol.svg';

  function createSymbol(options) {
    var opts = options || {};
    var el = document.createElement('span');
    el.className = 'geeooh-symbol' + (opts.className ? ' ' + opts.className : '');
    if (opts.label) {
      el.setAttribute('role', 'img');
      el.setAttribute('aria-label', String(opts.label));
    } else {
      el.setAttribute('aria-hidden', 'true');
    }
    if (opts.size) {
      el.style.width = typeof opts.size === 'number' ? opts.size + 'px' : String(opts.size);
      el.style.height = typeof opts.size === 'number' ? opts.size + 'px' : String(opts.size);
    }
    if (opts.color) {
      el.style.color = String(opts.color);
    }
    return el;
  }

  function hydrateBrandPlaceholders(root) {
    var scope = root || document;
    if (!scope || !scope.querySelectorAll) return;
    scope.querySelectorAll('[data-geeooh-symbol]').forEach(function (el) {
      if (!el.classList.contains('geeooh-symbol')) {
        el.classList.add('geeooh-symbol');
      }
      if (!el.hasAttribute('aria-label') && !el.hasAttribute('aria-hidden')) {
        el.setAttribute('aria-hidden', 'true');
      }
    });
  }

  window.GeeoohBrand = {
    SYMBOL_URL: SYMBOL_URL,
    createSymbol: createSymbol,
    hydrateBrandPlaceholders: hydrateBrandPlaceholders
  };

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', function () {
      hydrateBrandPlaceholders(document);
    });
  } else {
    hydrateBrandPlaceholders(document);
  }
})(window, document);
