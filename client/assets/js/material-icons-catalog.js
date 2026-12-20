(function (global) {
  'use strict';

  const CATEGORIES = [
    { id: 'all', label: 'All' },
    { id: 'code', label: 'Code & Web' },
    { id: 'backend', label: 'APIs & Network' },
    { id: 'database', label: 'Data & Storage' },
    { id: 'cloud', label: 'Cloud & DevOps' },
    { id: 'design', label: 'UI & Mobile' },
    { id: 'security', label: 'Security & QA' },
    { id: 'ai', label: 'AI & Workflow' }
  ];

  const ICONS = [
    { name: 'code', label: 'Code', category: 'code', keywords: 'programming syntax developer' },
    { name: 'code_blocks', label: 'Code Blocks', category: 'code', keywords: 'snippet editor component' },
    { name: 'terminal', label: 'Terminal', category: 'code', keywords: 'cli bash shell console' },
    { name: 'html', label: 'HTML5', category: 'code', keywords: 'markup web dom frontend' },
    { name: 'css', label: 'CSS3', category: 'code', keywords: 'styles tailwind design frontend' },
    { name: 'javascript', label: 'JavaScript', category: 'code', keywords: 'js ts typescript ecma' },
    { name: 'php', label: 'PHP', category: 'code', keywords: 'server script web' },
    { name: 'data_object', label: 'JSON / Object', category: 'code', keywords: 'json schema typescript struct' },
    { name: 'data_array', label: 'Arrays / Lists', category: 'code', keywords: 'algorithm collection python' },
    { name: 'integration_instructions', label: 'SDK / Docs', category: 'code', keywords: 'library package framework' },
    { name: 'web', label: 'Web App', category: 'code', keywords: 'browser react nextjs vue svelte' },
    { name: 'http', label: 'HTTP', category: 'code', keywords: 'rest fetch protocol' },
    { name: 'sdk', label: 'SDK Module', category: 'code', keywords: 'module npm build' },

    { name: 'api', label: 'REST / API', category: 'backend', keywords: 'endpoint backend express fastapi' },
    { name: 'webhook', label: 'Webhook / Events', category: 'backend', keywords: 'realtime socket webhook stream' },
    { name: 'hub', label: 'Graph / Hub', category: 'backend', keywords: 'graphql microservices network' },
    { name: 'lan', label: 'Network / LAN', category: 'backend', keywords: 'websocket cluster server' },
    { name: 'dns', label: 'Server / DNS', category: 'backend', keywords: 'node server host backend' },
    { name: 'router', label: 'Routing', category: 'backend', keywords: 'gateway proxy nginx express' },
    { name: 'swap_horiz', label: 'Sync / I/O', category: 'backend', keywords: 'queue worker messaging' },
    { name: 'sync', label: 'Realtime Sync', category: 'backend', keywords: 'socket stream pubsub' },
    { name: 'schema', label: 'Architecture', category: 'backend', keywords: 'system design pipeline' },
    { name: 'settings_ethernet', label: 'Protocol / TCP', category: 'backend', keywords: 'grpc socket port' },
    { name: 'bolt', label: 'Fast Runtime', category: 'backend', keywords: 'redis cache vite bun performance' },

    { name: 'database', label: 'Database', category: 'database', keywords: 'sql mongo postgres mysql prisma' },
    { name: 'storage', label: 'Storage', category: 'database', keywords: 'disk volume s3 bucket' },
    { name: 'table_chart', label: 'Tables / SQL', category: 'database', keywords: 'postgres relational schema' },
    { name: 'dataset', label: 'Dataset', category: 'database', keywords: 'json collection nosql' },
    { name: 'memory', label: 'Memory / CPU', category: 'database', keywords: 'redis cache hardware performance' },
    { name: 'analytics', label: 'Analytics', category: 'database', keywords: 'metrics bi telemetry' },
    { name: 'query_stats', label: 'Query Stats', category: 'database', keywords: 'indexing optimization' },
    { name: 'backup', label: 'Backup / Snapshot', category: 'database', keywords: 'replication recovery' },

    { name: 'cloud', label: 'Cloud', category: 'cloud', keywords: 'aws gcp azure vercel netlify' },
    { name: 'cloud_upload', label: 'Deploy', category: 'cloud', keywords: 'ci cd release publish' },
    { name: 'cloud_done', label: 'Cloud Sync', category: 'cloud', keywords: 'production uptime managed' },
    { name: 'deployed_code', label: 'Container', category: 'cloud', keywords: 'docker kubernetes artifact' },
    { name: 'layers', label: 'Stack Layers', category: 'cloud', keywords: 'fullstack infrastructure' },
    { name: 'stacks', label: 'Tech Stack', category: 'cloud', keywords: 'containers modules' },
    { name: 'fork_right', label: 'Git Branch', category: 'cloud', keywords: 'git github gitlab version control' },
    { name: 'commit', label: 'Git Commit', category: 'cloud', keywords: 'git pipeline repo' },
    { name: 'rocket_launch', label: 'Launch / CI', category: 'cloud', keywords: 'deploy ci cd vite' },
    { name: 'monitoring', label: 'Monitoring', category: 'cloud', keywords: 'health logs observability' },

    { name: 'palette', label: 'UI Design', category: 'design', keywords: 'theme colors figma css' },
    { name: 'brush', label: 'Styling', category: 'design', keywords: 'design illustration tailwind' },
    { name: 'design_services', label: 'Design Tools', category: 'design', keywords: 'figma prototyping wireframe' },
    { name: 'devices', label: 'Responsive', category: 'design', keywords: 'mobile desktop tablet css' },
    { name: 'smartphone', label: 'Mobile', category: 'design', keywords: 'ios android react native flutter' },
    { name: 'widgets', label: 'UI Components', category: 'design', keywords: 'design system library' },
    { name: 'grid_view', label: 'Grid / Layout', category: 'design', keywords: 'css grid flexbox dashboard' },
    { name: 'view_quilt', label: 'Layout System', category: 'design', keywords: 'interface bento' },
    { name: 'animation', label: 'Motion', category: 'design', keywords: 'gsap framer animations' },
    { name: 'accessibility_new', label: 'Accessibility', category: 'design', keywords: 'a11y aria wcag' },

    { name: 'security', label: 'Security', category: 'security', keywords: 'auth jwt oauth rbac firewall' },
    { name: 'shield', label: 'Shield / Guard', category: 'security', keywords: 'protection cors helmet' },
    { name: 'lock', label: 'Encryption', category: 'security', keywords: 'tls ssl scrypt password' },
    { name: 'key', label: 'Auth Keys', category: 'security', keywords: 'jwt token oauth 2fa' },
    { name: 'verified_user', label: 'RBAC / Trust', category: 'security', keywords: 'identity audit validation' },
    { name: 'bug_report', label: 'Testing / QA', category: 'security', keywords: 'jest vitest playwright debug' },
    { name: 'speed', label: 'Performance', category: 'security', keywords: 'lighthouse core web vitals' },
    { name: 'troubleshoot', label: 'Diagnostics', category: 'security', keywords: 'debugging profiling' },

    { name: 'auto_awesome', label: 'AI / Spark', category: 'ai', keywords: 'gemini llm prompt automation' },
    { name: 'psychology', label: 'Intelligence', category: 'ai', keywords: 'ml ai neural model' },
    { name: 'smart_toy', label: 'AI Agent', category: 'ai', keywords: 'bot copilot assistant' },
    { name: 'build', label: 'Build Tools', category: 'ai', keywords: 'webpack vite rollup tooling' },
    { name: 'construction', label: 'Architecture', category: 'ai', keywords: 'engineering refactor' },
    { name: 'tune', label: 'Config', category: 'ai', keywords: 'env settings tuning' },
    { name: 'handyman', label: 'Utilities', category: 'ai', keywords: 'cli helper workflow' },
    { name: 'extension', label: 'Plugins', category: 'ai', keywords: 'middleware integrations' },
    { name: 'work', label: 'Engineering', category: 'ai', keywords: 'career delivery project' },
    { name: 'star', label: 'Featured', category: 'ai', keywords: 'highlight core skill' }
  ];

  function sanitize(raw, fallback) {
    const clean = String(raw || '')
      .replace(/<[^>]*>/g, ' ')
      .trim()
      .toLowerCase()
      .replace(/[\s-]+/g, '_')
      .replace(/[^a-z0-9_]/g, '')
      .slice(0, 48);
    return clean || fallback || 'code';
  }

  function findByName(name) {
    const key = sanitize(name, '');
    return ICONS.find((item) => item.name === key) || null;
  }

  global.GeeoohMaterialIcons = {
    CATEGORIES,
    ICONS,
    sanitize,
    findByName
  };
})(window);
