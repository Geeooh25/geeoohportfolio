/**
 * social-links.js — Single Source of Truth for Public GEEOOH Social Icons
 * Zero external icon library dependencies; clean theme-aware SVGs using currentColor.
 */
(function (window, document) {
  'use strict';

  var PLATFORMS = {
    github: {
      key: 'github',
      label: 'GitHub',
      ariaLabel: 'GitHub profile (opens in new tab)',
      href: 'https://github.com/geeooh25',
      viewBox: '0 0 24 24',
      path: 'M12 .297c-6.63 0-12 5.373-12 12 0 5.303 3.438 9.8 8.205 11.385.6.113.82-.258.82-.577 0-.285-.01-1.04-.015-2.04-3.338.724-4.042-1.61-4.042-1.61C4.422 18.07 3.633 17.7 3.633 17.7c-1.087-.744.084-.729.084-.729 1.205.084 1.838 1.236 1.838 1.236 1.07 1.835 2.809 1.305 3.495.998.108-.776.417-1.305.76-1.605-2.665-.3-5.466-1.332-5.466-5.93 0-1.31.465-2.38 1.235-3.22-.135-.303-.54-1.523.105-3.176 0 0 1.005-.322 3.3 1.23.96-.267 1.98-.399 3-.405 1.02.006 2.04.138 3 .405 2.28-1.552 3.285-1.23 3.285-1.23.645 1.653.24 2.873.12 3.176.765.84 1.23 1.91 1.23 3.22 0 4.61-2.805 5.625-5.475 5.92.42.36.81 1.096.81 2.22 0 1.606-.015 2.896-.015 3.286 0 .315.21.69.825.57C20.565 22.092 24 17.592 24 12.297c0-6.627-5.373-12-12-12'
    },
    linkedin: {
      key: 'linkedin',
      label: 'LinkedIn',
      ariaLabel: 'LinkedIn profile (opens in new tab)',
      href: 'https://linkedin.com/in/geeooh',
      viewBox: '0 0 24 24',
      path: 'M20.447 20.452h-3.554v-5.569c0-1.328-.027-3.037-1.852-3.037-1.853 0-2.136 1.445-2.136 2.939v5.667H9.351V9h3.414v1.561h.046c.477-.9 1.637-1.85 3.37-1.85 3.601 0 4.267 2.37 4.267 5.455v6.286zM5.337 7.433c-1.144 0-2.063-.926-2.063-2.065 0-1.138.92-2.063 2.063-2.063 1.14 0 2.064.925 2.064 2.063 0 1.139-.925 2.065-2.064 2.065zm1.782 13.019H3.555V9h3.564v11.452zM22.225 0H1.771C.792 0 0 .774 0 1.729v20.542C0 23.227.792 24 1.771 24h20.451C23.2 24 24 23.227 24 22.271V1.729C24 .774 23.2 0 22.222 0h.003z'
    },
    x: {
      key: 'x',
      label: 'X',
      ariaLabel: 'X profile (opens in new tab)',
      href: 'https://twitter.com/geeooh_dev',
      viewBox: '0 0 24 24',
      path: 'M18.244 2.25h3.308l-7.227 8.26 8.502 11.24H16.17l-5.214-6.817L4.99 21.75H1.68l7.73-8.835L1.254 2.25H8.08l4.713 6.231zm-1.161 17.52h1.833L7.084 4.126H5.117z'
    }
  };

  function detectPlatform(anchor) {
    if (!anchor) return null;
    var explicit = String(anchor.getAttribute('data-social') || '').trim().toLowerCase();
    if (explicit === 'twitter') explicit = 'x';
    if (PLATFORMS[explicit]) return PLATFORMS[explicit];
    var href = String(anchor.getAttribute('href') || '').toLowerCase();
    if (href.indexOf('github.com') !== -1) return PLATFORMS.github;
    if (href.indexOf('linkedin.com') !== -1) return PLATFORMS.linkedin;
    if (href.indexOf('twitter.com') !== -1 || href.indexOf('x.com') !== -1) return PLATFORMS.x;
    return null;
  }

  function createSvgNode(platform, size) {
    var ns = 'http://www.w3.org/2000/svg';
    var px = Number(size) || 20;
    var svg = document.createElementNS(ns, 'svg');
    svg.setAttribute('viewBox', platform.viewBox);
    svg.setAttribute('width', String(px));
    svg.setAttribute('height', String(px));
    svg.setAttribute('fill', 'currentColor');
    svg.setAttribute('aria-hidden', 'true');
    svg.setAttribute('focusable', 'false');
    svg.setAttribute('class', 'social-icon-svg social-icon-' + platform.key);
    var path = document.createElementNS(ns, 'path');
    path.setAttribute('d', platform.path);
    svg.appendChild(path);
    return svg;
  }

  function getSvgMarkup(key, size) {
    var k = String(key || '').toLowerCase() === 'twitter' ? 'x' : String(key || '').toLowerCase();
    var p = PLATFORMS[k];
    if (!p) return '';
    var px = Number(size) || 20;
    return (
      '<svg viewBox="' + p.viewBox + '" width="' + px + '" height="' + px + '" fill="currentColor" ' +
      'aria-hidden="true" focusable="false" class="social-icon-svg social-icon-' + p.key + '">' +
      '<path d="' + p.path + '"></path></svg>'
    );
  }

  function hydrateAnchor(anchor, options) {
    if (!anchor) return;
    var p = detectPlatform(anchor);
    if (!p) return;
    var opts = options || {};
    var size = Number(opts.size) || (anchor.classList.contains('social-link') ? 21 : anchor.classList.contains('contact-social-link') ? 16 : 19);
    var includeLabel = Boolean(opts.includeLabel || anchor.classList.contains('contact-social-link'));

    if (!anchor.getAttribute('href')) {
      anchor.setAttribute('href', p.href);
    }
    anchor.setAttribute('target', '_blank');
    anchor.setAttribute('rel', 'noopener noreferrer');
    anchor.setAttribute('data-social', p.key);
    anchor.setAttribute('aria-label', p.ariaLabel);
    if (!anchor.getAttribute('title')) {
      anchor.setAttribute('title', p.label);
    }
    if (anchor.hasAttribute('data-tooltip')) {
      anchor.setAttribute('data-tooltip', p.label);
    }

    anchor.textContent = '';
    anchor.appendChild(createSvgNode(p, size));
    if (includeLabel && p.key !== 'x') {
      var span = document.createElement('span');
      span.textContent = p.label;
      anchor.appendChild(span);
    }
  }

  function hydrateSocialLinks(root) {
    var scope = root || document;
    if (!scope || !scope.querySelectorAll) return;

    scope.querySelectorAll('.social-links a, .footer-social-icons a').forEach(function (a) {
      hydrateAnchor(a, { includeLabel: false });
    });

    scope.querySelectorAll('.contact-social-row a').forEach(function (a) {
      hydrateAnchor(a, { includeLabel: true, size: 16 });
    });
  }

  window.GeeoohSocial = {
    PLATFORMS: PLATFORMS,
    getSvgMarkup: getSvgMarkup,
    createSvgNode: createSvgNode,
    hydrateAnchor: hydrateAnchor,
    hydrate: hydrateSocialLinks
  };

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', function () {
      hydrateSocialLinks(document);
    });
  } else {
    hydrateSocialLinks(document);
  }
})(window, document);
