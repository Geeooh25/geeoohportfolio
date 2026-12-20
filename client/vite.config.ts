import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import fs from 'fs';
import {createRequire} from 'module';
import path from 'path';
import {defineConfig, type Plugin} from 'vite';

const ROOT_DIR = import.meta.dirname;
const require = createRequire(import.meta.url);

function copyDirRecursive(srcDir: string, destDir: string) {
  if (!fs.existsSync(srcDir)) return;
  fs.mkdirSync(destDir, {recursive: true});
  for (const entry of fs.readdirSync(srcDir, {withFileTypes: true})) {
    const srcPath = path.join(srcDir, entry.name);
    const destPath = path.join(destDir, entry.name);
    if (entry.isDirectory()) {
      copyDirRecursive(srcPath, destPath);
    } else if (entry.isFile()) {
      fs.copyFileSync(srcPath, destPath);
    }
  }
}

function isSafeSlugSegment(slug: unknown): slug is string {
  const s = String(slug || '').trim();
  return Boolean(s) && /^[a-zA-Z0-9_-]+$/.test(s);
}

function prerenderSocialRoutesAndCards(distDir: string) {
  try {
    const shareCardService = require('./server-backend/services/shareCardService.js');
    const cmsPath = path.resolve(ROOT_DIR, 'data/cms-data.json');
    if (!fs.existsSync(cmsPath)) return;
    const cms = JSON.parse(fs.readFileSync(cmsPath, 'utf8'));
    const s = cms?.settings || {};
    const themes = Array.isArray(cms?.themes) ? cms.themes : [];
    const activeAccent = s.accentColor || 'orange';
    const activeTheme = themes.find((t: any) => t && (t.slug === activeAccent || t.isDefault)) || null;
    const origin = shareCardService.normalizeOrigin(process.env.PUBLIC_SITE_URL || s?.seo?.canonicalBase);

    const ogRoot = path.join(distDir, 'og-image');
    const ogBlogDir = path.join(ogRoot, 'blog');
    const ogProjDir = path.join(ogRoot, 'project');
    fs.mkdirSync(ogBlogDir, {recursive: true});
    fs.mkdirSync(ogProjDir, {recursive: true});

    // 1. Static site OG SVG
    const siteSvg = shareCardService.renderShareCardSvg({
      eyebrow: 'GEEOOH PORTFOLIO',
      title: s?.seo?.metaTitle || `${s?.heroSection?.title || 'Ganiyu Usman'} — ${s?.heroSection?.subtitle || 'Fullstack Developer'}`,
      subtitle: s?.heroSection?.description || s?.siteDescription,
      tags: ['React & TypeScript', 'Node.js', 'Socket.IO', 'Full-Stack'],
      metaLine: `${s?.contactInfo?.location || 'Lagos, Nigeria'} · ${origin.replace(/^https?:\/\//, '')}`,
      accent: activeAccent,
      palette: activeTheme?.tokens || null
    });
    fs.writeFileSync(path.join(ogRoot, 'site.svg'), siteSvg, 'utf8');

    // 2. Refresh top-level HTML metadata consistently
    const distIndex = path.join(distDir, 'index.html');
    if (fs.existsSync(distIndex)) {
      const idxHtml = fs.readFileSync(distIndex, 'utf8');
      fs.writeFileSync(
        distIndex,
        shareCardService.injectHtmlMeta(idxHtml, {
          origin,
          title: s?.seo?.metaTitle || 'Ganiyu Usman · Fullstack Developer Portfolio',
          description: s?.seo?.metaDescription || s?.siteDescription || 'Full-stack developer crafting fast, scalable web apps with premium digital experiences.',
          url: origin,
          image: '/assets/images/og-preview.jpg',
          imageAlt: 'Ganiyu Usman · GEEOOH Fullstack Developer Portfolio',
          type: 'website',
          jsonLd: {
            '@context': 'https://schema.org',
            '@type': 'Person',
            name: 'Ganiyu Usman',
            alternateName: 'GEEOOH',
            url: origin,
            jobTitle: s?.heroSection?.subtitle || 'Fullstack Developer',
            sameAs: [s?.socialLinks?.github, s?.socialLinks?.linkedin, s?.socialLinks?.twitter].filter(Boolean)
          }
        }),
        'utf8'
      );
    }

    const distBlogList = path.join(distDir, 'blog.html');
    if (fs.existsSync(distBlogList)) {
      fs.writeFileSync(
        distBlogList,
        shareCardService.injectHtmlMeta(fs.readFileSync(distBlogList, 'utf8'), {
          origin,
          title: `Journal & Engineering Notes · ${s?.siteName || 'GEEOOH'}`,
          description: 'Engineering notes, architecture deep dives, and thoughts on building resilient real-time software by Ganiyu Usman.',
          url: `${origin}/blog`,
          image: '/assets/images/og-preview.jpg',
          imageAlt: 'GEEOOH Journal & Engineering Notes',
          type: 'website'
        }),
        'utf8'
      );
    }

    const distProjectsList = path.join(distDir, 'projects.html');
    if (fs.existsSync(distProjectsList)) {
      fs.writeFileSync(
        distProjectsList,
        shareCardService.injectHtmlMeta(fs.readFileSync(distProjectsList, 'utf8'), {
          origin,
          title: `Projects · ${s?.siteName || 'GEEOOH'} Portfolio`,
          description: 'Explore full-stack applications, real-time systems, and engineering case studies built by Ganiyu Usman (GEEOOH).',
          url: `${origin}/projects`,
          image: '/assets/images/og-preview.jpg',
          imageAlt: 'GEEOOH Projects & Case Studies',
          type: 'website'
        }),
        'utf8'
      );
    }

    // 3. Prerender published blog article directories + static SVG cards
    const blogTplPath = path.join(distDir, 'blog-detail.html');
    const blogTpl = fs.existsSync(blogTplPath) ? fs.readFileSync(blogTplPath, 'utf8') : '';
    const blogs = Array.isArray(cms?.blogs) ? cms.blogs : [];
    for (const b of blogs) {
      if (!b || b.deletedAt || (b.status && b.status !== 'published')) continue;
      if (!isSafeSlugSegment(b.slug)) continue;

      const blogSvg = shareCardService.renderShareCardSvg({
        eyebrow: `ENGINEERING JOURNAL · ${String(b.category || 'article').toUpperCase()}`,
        title: b.title || 'GEEOOH Journal',
        subtitle: b.excerpt || 'Engineering article on GEEOOH Portfolio.',
        tags: Array.isArray(b.tags) ? b.tags.slice(0, 4) : ['Engineering'],
        metaLine: `${b.readTime || 2} min read · ${origin.replace(/^https?:\/\//, '')}/blog`,
        accent: activeAccent,
        palette: activeTheme?.tokens || null
      });
      fs.writeFileSync(path.join(ogBlogDir, `${b.slug}.svg`), blogSvg, 'utf8');

      if (blogTpl) {
        const postUrl = `${origin}/blog/${encodeURIComponent(b.slug)}`;
        const postImg = b.coverImage && !String(b.coverImage).includes('/og-image/')
          ? b.coverImage
          : `/og-image/blog/${encodeURIComponent(b.slug)}.svg`;
        const postDir = path.join(distDir, 'blog', b.slug);
        fs.mkdirSync(postDir, {recursive: true});
        fs.writeFileSync(
          path.join(postDir, 'index.html'),
          shareCardService.injectHtmlMeta(blogTpl, {
            origin,
            title: `${b.title} · GEEOOH Journal`,
            description: b.excerpt || 'Engineering article on GEEOOH Portfolio.',
            url: postUrl,
            image: postImg,
            imageAlt: b.title,
            type: 'article',
            jsonLd: {
              '@context': 'https://schema.org',
              '@type': 'BlogPosting',
              headline: b.title,
              description: b.excerpt || '',
              url: postUrl,
              image: shareCardService.toAbsoluteUrl(postImg, origin),
              datePublished: b.publishedAt || b.createdAt,
              dateModified: b.updatedAt || b.publishedAt || b.createdAt,
              author: {
                '@type': 'Person',
                name: b.author?.name || 'Ganiyu Usman (GEEOOH)'
              }
            }
          }),
          'utf8'
        );
      }
    }

    // 4. Prerender published project directories + static SVG cards
    const projTplPath = path.join(distDir, 'project-detail.html');
    const projTpl = fs.existsSync(projTplPath) ? fs.readFileSync(projTplPath, 'utf8') : '';
    const projects = Array.isArray(cms?.projects) ? cms.projects : [];
    for (const p of projects) {
      if (!p || p.deletedAt || (p.status && p.status !== 'published')) continue;
      if (!isSafeSlugSegment(p.slug)) continue;

      const projSvg = shareCardService.renderShareCardSvg({
        eyebrow: `PROJECT CASE STUDY · ${String(p.category || 'fullstack').toUpperCase()}`,
        title: p.title || 'Project Case Study',
        subtitle: p.purpose || p.description || 'Full-stack engineering case study by Ganiyu Usman (GEEOOH).',
        tags: Array.isArray(p.technologies) ? p.technologies.slice(0, 4) : ['Full-Stack'],
        metaLine: p.timeline?.duration || p.timeline || `${origin.replace(/^https?:\/\//, '')}/projects`,
        accent: activeAccent,
        palette: activeTheme?.tokens || null
      });
      fs.writeFileSync(path.join(ogProjDir, `${p.slug}.svg`), projSvg, 'utf8');

      if (projTpl) {
        const imgs = Array.isArray(p.images) ? p.images : [];
        const heroObj = imgs.find((i: any) => i && typeof i === 'object' && i.isHero) || imgs[0];
        const heroImg = (typeof heroObj === 'string' ? heroObj : heroObj?.url) || p.heroImage || `/og-image/project/${encodeURIComponent(p.slug)}.svg`;
        const projUrl = `${origin}/projects/${encodeURIComponent(p.slug)}`;
        const projDir = path.join(distDir, 'projects', p.slug);
        fs.mkdirSync(projDir, {recursive: true});
        fs.writeFileSync(
          path.join(projDir, 'index.html'),
          shareCardService.injectHtmlMeta(projTpl, {
            origin,
            title: `${p.title} · GEEOOH Case Study`,
            description: p.purpose || p.description || 'Full-stack project case study by Ganiyu Usman (GEEOOH).',
            url: projUrl,
            image: heroImg,
            imageAlt: p.title,
            type: 'article',
            jsonLd: {
              '@context': 'https://schema.org',
              '@type': 'CreativeWork',
              name: p.title,
              description: p.purpose || p.description || '',
              url: projUrl,
              image: shareCardService.toAbsoluteUrl(heroImg, origin),
              author: {
                '@type': 'Person',
                name: 'Ganiyu Usman (GEEOOH)'
              }
            }
          }),
          'utf8'
        );
      }
    }
  } catch (err) {
    console.warn('[vite] Social route prerender skipped:', err);
  }
}

function buildPowerupBundleIfPossible() {
  const entryFile = path.resolve(ROOT_DIR, 'src/powerup/entry.js');
  const outFile = path.resolve(ROOT_DIR, 'assets/js/powerup-bundle.js');
  if (!fs.existsSync(entryFile)) return false;
  try {
    const esbuild = require('esbuild');
    fs.mkdirSync(path.dirname(outFile), {recursive: true});
    esbuild.buildSync({
      entryPoints: [entryFile],
      bundle: true,
      minify: true,
      format: 'iife',
      outfile: outFile,
      logLevel: 'silent'
    });
    return true;
  } catch (err) {
    console.warn('[vite] PowerUp IIFE fallback bundle skipped:', err);
    return fs.existsSync(outFile);
  }
}

function copyPortfolioStaticAssets(): Plugin {
  return {
    name: 'copy-portfolio-static-assets',
    apply: 'build',
    closeBundle() {
      const distDir = path.resolve(ROOT_DIR, 'dist');
      if (!fs.existsSync(distDir)) return;

      const hasBundle = buildPowerupBundleIfPossible();
      copyDirRecursive(path.resolve(ROOT_DIR, 'assets'), path.join(distDir, 'assets'));
      copyDirRecursive(path.resolve(ROOT_DIR, 'admin'), path.join(distDir, 'admin'));
      copyDirRecursive(path.resolve(ROOT_DIR, 'pages'), path.join(distDir, 'pages'));

      const rootHtmlFiles = [
        'blog.html',
        'blog-detail.html',
        'projects.html',
        'project-detail.html',
        'messages.html',
        '404.html',
        'favicon.ico',
        'site.webmanifest'
      ];
      for (const file of rootHtmlFiles) {
        const src = path.resolve(ROOT_DIR, file);
        const dest = path.join(distDir, file);
        if (fs.existsSync(src)) {
          fs.copyFileSync(src, dest);
        }
      }

      const distIndex = path.join(distDir, 'index.html');
      if (hasBundle && fs.existsSync(distIndex)) {
        const html = fs.readFileSync(distIndex, 'utf8');
        if (html.includes('./src/powerup/entry.js') || html.includes('/src/powerup/entry.js')) {
          fs.writeFileSync(
            distIndex,
            html.replace(
              /<script\s+type=["']module["']\s+src=["']\.?\/src\/powerup\/entry\.js["']\s*><\/script>/gi,
              '<script src="./assets/js/powerup-bundle.js"></script>'
            ),
            'utf8'
          );
        }
      }

      prerenderSocialRoutesAndCards(distDir);
    }
  };
}

export default defineConfig(() => {
  return {
    plugins: [react(), tailwindcss(), copyPortfolioStaticAssets()],
    resolve: {
      alias: {
        '@': path.resolve(ROOT_DIR, '.'),
      },
    },
    optimizeDeps: {
      include: [
        'three',
        'three/addons/postprocessing/EffectComposer.js',
        'three/addons/postprocessing/RenderPass.js',
        'three/addons/postprocessing/UnrealBloomPass.js',
        'three/addons/postprocessing/OutputPass.js',
        'three/addons/environments/RoomEnvironment.js',
        'three/addons/utils/BufferGeometryUtils.js'
      ]
    },
    server: {
      allowedHosts: true as const,
      // HMR is disabled in AI Studio via DISABLE_HMR env var.
      // Do not modify—file watching is disabled to prevent flickering during agent edits.
      hmr: process.env.DISABLE_HMR !== 'true',
      // Disable file watching when DISABLE_HMR is true to save CPU during agent edits.
      watch: process.env.DISABLE_HMR === 'true' ? null : {},
    },
  };
});
