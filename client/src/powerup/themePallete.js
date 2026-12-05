import * as THREE from 'three';

/**
 * Reads active theme mode and CSS custom properties from theme.css / theme.js
 * and synthesizes calibrated 3D colors and procedural textures with zero external files.
 */
export function readThemeColors() {
  const root = document.documentElement;
  const styles = getComputedStyle(root);
  const modeAttr = root.getAttribute('data-theme');
  const isLight =
    modeAttr === 'light' ||
    (!modeAttr && document.body && document.body.classList.contains('light-theme'));

  const accentHex = styles.getPropertyValue('--accent-primary').trim() || '#FF6B00';
  const secondaryHex = styles.getPropertyValue('--accent-secondary').trim() || accentHex;
  const bgCssHex = styles.getPropertyValue('--bg-primary').trim() || (isLight ? '#f8fafc' : '#0B0F19');

  const accent = new THREE.Color(accentHex);
  const secondary = new THREE.Color(secondaryHex);

  if (isLight) {
    return {
      isLight: true,
      accent,
      secondary,
      voidColor: new THREE.Color('#eef3f9'),
      fogColor: new THREE.Color('#e6edf6'),
      heroBg: new THREE.Color(bgCssHex),
      stoneBase: new THREE.Color('#5b6b80'),
      stoneDark: new THREE.Color('#1e293b'),
      metalFrame: new THREE.Color('#1e293b'),
      metalBright: new THREE.Color('#64748b'),
      hemiSky: new THREE.Color('#ffffff'),
      hemiGround: new THREE.Color('#64748b'),
      keyLight: new THREE.Color('#fffaf0'),
      rimDormant: new THREE.Color('#0284c7'),
      crestText: '#0f172a',
      crestSub: '#334155'
    };
  }

  return {
    isLight: false,
    accent,
    secondary,
    voidColor: new THREE.Color('#03050c'),
    fogColor: new THREE.Color('#050814'),
    heroBg: new THREE.Color(bgCssHex),
    stoneBase: new THREE.Color('#121826'),
    stoneDark: new THREE.Color('#090d16'),
    metalFrame: new THREE.Color('#232c3d'),
    metalBright: new THREE.Color('#78879c'),
    hemiSky: new THREE.Color('#6b8cff'),
    hemiGround: new THREE.Color('#090c14'),
    keyLight: new THREE.Color('#f4f7ff'),
    rimDormant: new THREE.Color('#38bdf8'),
    crestText: '#f8fafc',
    crestSub: '#cbd5e1'
  };
}

/**
 * Generates radial glow sprite texture for lightweight halo layers & particles.
 */
export function createRadialGlowTexture(size = 128) {
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  const half = size * 0.5;
  const grad = ctx.createRadialGradient(half, half, 0, half, half, half);
  grad.addColorStop(0, 'rgba(255, 255, 255, 1)');
  grad.addColorStop(0.25, 'rgba(255, 255, 255, 0.72)');
  grad.addColorStop(0.6, 'rgba(255, 255, 255, 0.16)');
  grad.addColorStop(1, 'rgba(255, 255, 255, 0)');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, size, size);

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}

/**
 * Generates procedural micro-grain roughness + normal texture for stone monoliths & dais.
 */
export function createStoneMicroTextures(maxAnisotropy = 4) {
  const size = 256;
  const roughCanvas = document.createElement('canvas');
  roughCanvas.width = size;
  roughCanvas.height = size;
  const rCtx = roughCanvas.getContext('2d');
  rCtx.fillStyle = '#9c9c9c';
  rCtx.fillRect(0, 0, size, size);

  // Subtle architectural stone strata + micro-grain
  for (let y = 0; y < size; y += 2) {
    const band = 135 + Math.sin(y * 0.11) * 18 + (Math.random() - 0.5) * 28;
    rCtx.fillStyle = `rgb(${band | 0}, ${band | 0}, ${band | 0})`;
    rCtx.fillRect(0, y, size, 2);
  }
  for (let i = 0; i < 1600; i++) {
    const x = Math.random() * size;
    const y = Math.random() * size;
    const v = 90 + Math.random() * 120;
    rCtx.fillStyle = `rgba(${v | 0}, ${v | 0}, ${v | 0}, 0.35)`;
    rCtx.fillRect(x, y, 2, 2);
  }

  // Subtle carved architectural grid seams
  rCtx.strokeStyle = 'rgba(40, 40, 40, 0.35)';
  rCtx.lineWidth = 1.5;
  for (let p = 64; p < size; p += 64) {
    rCtx.beginPath();
    rCtx.moveTo(0, p);
    rCtx.lineTo(size, p);
    rCtx.stroke();
    rCtx.beginPath();
    rCtx.moveTo(p, 0);
    rCtx.lineTo(p, size);
    rCtx.stroke();
  }

  const roughnessMap = new THREE.CanvasTexture(roughCanvas);
  roughnessMap.wrapS = THREE.RepeatWrapping;
  roughnessMap.wrapT = THREE.RepeatWrapping;
  roughnessMap.repeat.set(3, 3);
  roughnessMap.anisotropy = maxAnisotropy;
  roughnessMap.needsUpdate = true;

  return { roughnessMap };
}

/**
 * Generates radial sanctum rune/circuit floor engraving map (albedo + emissive mask).
 */
export function createDaisSigilTexture(palette, maxAnisotropy = 4) {
  const size = 1024;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  const cx = size * 0.5;
  const cy = size * 0.5;

  ctx.clearRect(0, 0, size, size);

  const accentStr = `#${palette.accent.getHexString()}`;
  const secStr = `#${palette.secondary.getHexString()}`;

  // Concentric technical rings
  const radii = [120, 175, 250, 340, 425, 470];
  radii.forEach((r, idx) => {
    ctx.beginPath();
    ctx.arc(cx, cy, r, 0, Math.PI * 2);
    ctx.strokeStyle = idx % 2 === 0 ? accentStr : secStr;
    ctx.lineWidth = idx === 2 || idx === 4 ? 3 : 1.5;
    ctx.globalAlpha = idx === 4 ? 0.7 : 0.45;
    if (idx === 1 || idx === 3) ctx.setLineDash([16, 12]);
    else ctx.setLineDash([]);
    ctx.stroke();
  });

  ctx.setLineDash([]);

  // 6 directional energy conduit tracks radiating to monoliths
  for (let i = 0; i < 6; i++) {
    const ang = (i / 6) * Math.PI * 2 - Math.PI / 6;
    ctx.save();
    ctx.translate(cx, cy);
    ctx.rotate(ang);

    const grad = ctx.createLinearGradient(110, 0, 490, 0);
    grad.addColorStop(0, accentStr);
    grad.addColorStop(0.6, secStr);
    grad.addColorStop(1, 'rgba(255,255,255,0)');

    ctx.strokeStyle = grad;
    ctx.lineWidth = 4;
    ctx.globalAlpha = 0.85;
    ctx.beginPath();
    ctx.moveTo(118, 0);
    ctx.lineTo(485, 0);
    ctx.stroke();

    // Parallel secondary trace
    ctx.lineWidth = 1.4;
    ctx.globalAlpha = 0.45;
    ctx.beginPath();
    ctx.moveTo(160, -10);
    ctx.lineTo(410, -10);
    ctx.moveTo(160, 10);
    ctx.lineTo(410, 10);
    ctx.stroke();

    ctx.restore();
  }

  // Degree tick marks on outer calibration ring
  ctx.save();
  ctx.translate(cx, cy);
  ctx.strokeStyle = accentStr;
  for (let i = 0; i < 72; i++) {
    const a = (i / 72) * Math.PI * 2;
    const inner = i % 6 === 0 ? 408 : 416;
    ctx.globalAlpha = i % 6 === 0 ? 0.85 : 0.35;
    ctx.lineWidth = i % 6 === 0 ? 2.5 : 1;
    ctx.beginPath();
    ctx.moveTo(Math.cos(a) * inner, Math.sin(a) * inner);
    ctx.lineTo(Math.cos(a) * 425, Math.sin(a) * 425);
    ctx.stroke();
  }
  ctx.restore();

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = maxAnisotropy;
  tex.needsUpdate = true;
  return tex;
}

/**
 * Generates crisp architectural GEEOOH crest texture that emerges within the 3D Portal.
 */
export function createArchitecturalCrestTexture(palette, maxAnisotropy = 4) {
  const width = 1024;
  const height = 384;
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');

  ctx.clearRect(0, 0, width, height);

  const accentHex = `#${palette.accent.getHexString()}`;
  const secHex = `#${palette.secondary.getHexString()}`;

  // Subtle horizontal framing hairlines
  const lineGrad = ctx.createLinearGradient(120, 0, width - 120, 0);
  lineGrad.addColorStop(0, 'rgba(255,255,255,0)');
  lineGrad.addColorStop(0.25, accentHex);
  lineGrad.addColorStop(0.5, secHex);
  lineGrad.addColorStop(0.75, accentHex);
  lineGrad.addColorStop(1, 'rgba(255,255,255,0)');

  ctx.strokeStyle = lineGrad;
  ctx.lineWidth = 2;
  ctx.globalAlpha = 0.72;
  ctx.beginPath();
  ctx.moveTo(150, 74);
  ctx.lineTo(width - 150, 74);
  ctx.moveTo(190, 294);
  ctx.lineTo(width - 190, 294);
  ctx.stroke();

  // Glow halo behind GEEOOH text
  ctx.globalAlpha = 1;
  ctx.save();
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.font = '800 132px "Space Grotesk", "Inter", system-ui, sans-serif';

  ctx.shadowColor = accentHex;
  ctx.shadowBlur = palette.isLight ? 18 : 34;

  const word = 'G E E O O H';
  // Backdrop glow behind letters for razor legibility across bright vortex & light portals
  ctx.shadowColor = palette.isLight ? 'rgba(255, 255, 255, 0.92)' : 'rgba(3, 5, 12, 0.94)';
  ctx.shadowBlur = 26;
  ctx.fillStyle = palette.isLight ? 'rgba(255, 255, 255, 0.72)' : 'rgba(3, 5, 12, 0.72)';
  ctx.fillText(word, width / 2, 176);

  ctx.shadowColor = accentHex;
  ctx.shadowBlur = palette.isLight ? 16 : 36;

  const textGrad = ctx.createLinearGradient(220, 120, width - 220, 240);
  if (palette.isLight) {
    textGrad.addColorStop(0, '#0f172a');
    textGrad.addColorStop(0.5, accentHex);
    textGrad.addColorStop(1, '#0f172a');
  } else {
    textGrad.addColorStop(0, accentHex);
    textGrad.addColorStop(0.22, '#ffffff');
    textGrad.addColorStop(0.78, '#ffffff');
    textGrad.addColorStop(1, secHex);
  }

  ctx.fillStyle = textGrad;
  ctx.fillText(word, width / 2, 176);

  // Crisp edge highlight
  ctx.shadowBlur = 0;
  ctx.lineWidth = 2;
  ctx.strokeStyle = palette.isLight ? 'rgba(15, 23, 42, 0.55)' : 'rgba(255, 255, 255, 0.45)';
  ctx.strokeText(word, width / 2, 176);
  ctx.restore();

  // Editorial serif subtitle anchored beneath
  ctx.save();
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.font = 'italic 600 34px "Fraunces", Georgia, serif';
  ctx.fillStyle = palette.isLight ? '#0f172a' : '#f1f5f9';
  ctx.shadowColor = palette.isLight ? 'rgba(255,255,255,0.85)' : 'rgba(0,0,0,0.9)';
  ctx.shadowBlur = 14;
  ctx.fillText('Enter Another Reality', width / 2, 256);
  ctx.restore();

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = maxAnisotropy;
  tex.needsUpdate = true;
  return tex;
}
