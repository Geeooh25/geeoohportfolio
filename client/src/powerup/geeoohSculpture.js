import * as THREE from 'three';
import { createWormholeTunnelMaterial } from './shaders.js';

const _dummy = new THREE.Object3D();

/**
 * Architectural geometric vector contours for 'G', 'E', 'O', 'H' (height 1.0, centered on X = 0, Y = 0).
 * Zero external JSON font files or 2D billboard images — pure 3D extruded & beveled metal monoliths.
 */
function buildLetterShape(char) {
  const s = new THREE.Shape();

  if (char === 'G') {
    // Architectural octagonal 'G' with clean horizontal crossbar aperture
    s.moveTo(-0.34, -0.5);
    s.lineTo(0.38, -0.5);
    s.lineTo(0.38, -0.02);
    s.lineTo(0.02, -0.02);
    s.lineTo(0.02, -0.17);
    s.lineTo(0.2, -0.17);
    s.lineTo(0.2, -0.33);
    s.lineTo(-0.2, -0.33);
    s.lineTo(-0.2, 0.33);
    s.lineTo(0.34, 0.33);
    s.lineTo(0.34, 0.5);
    s.lineTo(-0.34, 0.5);
    s.lineTo(-0.38, 0.42);
    s.lineTo(-0.38, -0.42);
    s.closePath();
    return s;
  }

  if (char === 'E') {
    s.moveTo(-0.32, -0.5);
    s.lineTo(0.34, -0.5);
    s.lineTo(0.34, -0.33);
    s.lineTo(-0.14, -0.33);
    s.lineTo(-0.14, -0.08);
    s.lineTo(0.24, -0.08);
    s.lineTo(0.24, 0.08);
    s.lineTo(-0.14, 0.08);
    s.lineTo(-0.14, 0.33);
    s.lineTo(0.34, 0.33);
    s.lineTo(0.34, 0.5);
    s.lineTo(-0.32, 0.5);
    s.closePath();
    return s;
  }

  if (char === 'O') {
    s.moveTo(-0.32, -0.5);
    s.lineTo(0.32, -0.5);
    s.lineTo(0.38, -0.42);
    s.lineTo(0.38, 0.42);
    s.lineTo(0.32, 0.5);
    s.lineTo(-0.32, 0.5);
    s.lineTo(-0.38, 0.42);
    s.lineTo(-0.38, -0.42);
    s.closePath();

    const hole = new THREE.Path();
    hole.moveTo(-0.2, -0.33);
    hole.lineTo(0.2, -0.33);
    hole.lineTo(0.2, 0.33);
    hole.lineTo(-0.2, 0.33);
    hole.closePath();
    s.holes.push(hole);
    return s;
  }

  // 'H'
  s.moveTo(-0.34, -0.5);
  s.lineTo(-0.16, -0.5);
  s.lineTo(-0.16, -0.085);
  s.lineTo(0.16, -0.085);
  s.lineTo(0.16, -0.5);
  s.lineTo(0.34, -0.5);
  s.lineTo(0.34, 0.5);
  s.lineTo(0.16, 0.5);
  s.lineTo(0.16, 0.085);
  s.lineTo(-0.16, 0.085);
  s.lineTo(-0.16, 0.5);
  s.lineTo(-0.34, 0.5);
  s.closePath();
  return s;
}

/**
 * Builds both:
 * 1. Physical 3D Extruded GEEOOH Sculpture assembling out of cosmic convergence inside the Gateway Arch.
 * 2. Deep multi-layered GLSL Wormhole Portal Tunnel extending through the Gateway Arch for the climax fly-through.
 */
export function createGeeoohSculptureAndTunnel(scene, mats, palette, options) {
  const { isMobile } = options;
  const track = mats.track;

  // =========================================================
  // 1. DEEP 3D DIMENSIONAL WORMHOLE PORTAL TUNNEL
  // =========================================================
  const tunnelRoot = new THREE.Group();
  tunnelRoot.name = 'DimensionalWormholeTunnel';
  tunnelRoot.position.set(0, 4.9, -14.3);
  scene.add(tunnelRoot);

  // Outer plasma vortex cylinder extending from z = -14.3 deep back to -52.3
  const tunnelLen = 38;
  const tunnelGeo = track(new THREE.CylinderGeometry(3.95, 1.75, tunnelLen, 40, 12, true));
  tunnelGeo.rotateX(Math.PI / 2);
  tunnelGeo.translate(0, 0, -tunnelLen * 0.5);
  const tunnelMat = track(createWormholeTunnelMaterial(palette));
  const tunnelMesh = new THREE.Mesh(tunnelGeo, tunnelMat);
  tunnelMesh.frustumCulled = false;
  tunnelMesh.visible = false;
  tunnelRoot.add(tunnelMesh);

  // Concentric glowing structural warp rings spaced along the wormhole throat (InstancedMesh)
  const warpRingCount = isMobile ? 8 : 12;
  const warpRingGeo = track(new THREE.TorusGeometry(3.35, 0.062, 8, 48));
  const warpRingMat = track(
    new THREE.MeshBasicMaterial({
      color: palette.secondary.clone(),
      transparent: true,
      opacity: 0,
      blending: palette.isLight ? THREE.NormalBlending : THREE.AdditiveBlending,
      depthWrite: false
    })
  );
  const warpRings = new THREE.InstancedMesh(warpRingGeo, warpRingMat, warpRingCount);
  warpRings.frustumCulled = false;
  warpRings.visible = false;
  tunnelRoot.add(warpRings);

  // =========================================================
  // 2. PHYSICAL 3D EXTRUDED G E E O O H SCULPTURE
  // =========================================================
  const sculptureRoot = new THREE.Group();
  sculptureRoot.name = 'GeeoohSculpture3D';
  sculptureRoot.position.set(0, 3.85, -8.8);
  sculptureRoot.visible = false;
  scene.add(sculptureRoot);

  const extrudeSettings = {
    steps: 1,
    depth: 0.22,
    bevelEnabled: true,
    bevelThickness: 0.045,
    bevelSize: 0.035,
    bevelSegments: 2
  };

  const glyphGeos = {
    G: track(new THREE.ExtrudeGeometry(buildLetterShape('G'), extrudeSettings)),
    E: track(new THREE.ExtrudeGeometry(buildLetterShape('E'), extrudeSettings)),
    O: track(new THREE.ExtrudeGeometry(buildLetterShape('O'), extrudeSettings)),
    H: track(new THREE.ExtrudeGeometry(buildLetterShape('H'), extrudeSettings))
  };
  Object.values(glyphGeos).forEach((g) => g.translate(0, 0, -0.11));

  // Architectural top & bottom energy framing bars flanking the wordmark in 3D space
  const railGeo = track(new THREE.BoxGeometry(6.2, 0.048, 0.08));
  const topRail = new THREE.Mesh(railGeo, mats.veinMat);
  const bottomRail = new THREE.Mesh(railGeo, mats.veinMat);
  topRail.position.set(0, 0.8, -0.05);
  bottomRail.position.set(0, -0.8, -0.05);
  sculptureRoot.add(topRail);
  sculptureRoot.add(bottomRail);

  const word = ['G', 'E', 'E', 'O', 'O', 'H'];
  const spacing = 1.04;
  const startX = -((word.length - 1) * spacing) * 0.5;
  const letterNodes = [];

  for (let i = 0; i < word.length; i++) {
    const ch = word[i];
    const isBookend = i === 0 || i === word.length - 1;
    const holder = new THREE.Group();

    const letterMesh = new THREE.Mesh(glyphGeos[ch], mats.glyphBodyMat);
    holder.add(letterMesh);

    // Subtle inset backing glow silhouette (bold signature accent collar on G & H bookends)
    const auraMesh = new THREE.Mesh(
      glyphGeos[ch],
      isBookend ? mats.glyphAccentMat : mats.veinMat
    );
    auraMesh.position.z = isBookend ? -0.055 : -0.04;
    auraMesh.scale.set(isBookend ? 1.08 : 1.03, isBookend ? 1.07 : 1.03, isBookend ? 0.72 : 0.5);
    holder.add(auraMesh);

    const targetX = startX + i * spacing;
    const scatterSide = i < 3 ? -1 : 1;
    const scatterPos = new THREE.Vector3(
      targetX * 2.4 + scatterSide * (2.6 + i * 0.45),
      (i % 2 === 0 ? 1 : -1) * (1.8 + (i % 3) * 0.8),
      -4.2 - i * 0.85
    );
    const scatterRot = new THREE.Euler(
      (i % 2 === 0 ? 1 : -1) * 0.85,
      scatterSide * 1.4,
      (i - 2.5) * 0.35
    );

    holder.position.copy(scatterPos);
    holder.rotation.copy(scatterRot);
    sculptureRoot.add(holder);

    letterNodes.push({
      holder,
      targetX,
      scatterPos,
      scatterRot,
      phase: i * 0.55,
      splitDir: i < 3 ? -1 : 1
    });
  }

  function updatePalette(nextPalette) {
    tunnelMat.uniforms.uIsLight.value = nextPalette.isLight ? 1.0 : 0.0;
    tunnelMat.uniforms.uAccent.value.copy(nextPalette.accent);
    tunnelMat.uniforms.uSecondary.value.copy(nextPalette.secondary);
    tunnelMat.uniforms.uVoidColor.value.copy(nextPalette.voidColor);
    tunnelMat.blending = nextPalette.isLight ? THREE.NormalBlending : THREE.AdditiveBlending;

    warpRingMat.color.copy(nextPalette.secondary);
    warpRingMat.blending = nextPalette.isLight ? THREE.NormalBlending : THREE.AdditiveBlending;
  }

  function update(elapsed, _dt, state) {
    const { portalOpen, crestReveal, warpProgress, aspect } = state;

    // 1. Wormhole tunnel visibility & rushing warp ring kinematics
    const tunnelVisible = portalOpen > 0.02 || warpProgress > 0.01;
    tunnelMesh.visible = tunnelVisible;
    warpRings.visible = tunnelVisible;

    if (tunnelVisible) {
      tunnelMat.uniforms.uTime.value = elapsed;
      tunnelMat.uniforms.uOpen.value = portalOpen;
      tunnelMat.uniforms.uWarp.value = warpProgress;

      warpRingMat.opacity = Math.min(0.85, portalOpen * (0.38 + warpProgress * 0.58));
      const ringSpeed = 0.25 + warpProgress * 1.45;

      for (let i = 0; i < warpRingCount; i++) {
        const flowT = (i / warpRingCount + elapsed * ringSpeed * 0.28) % 1;
        const rz = -flowT * tunnelLen;
        const radiusScale = 1.0 - flowT * 0.62;
        _dummy.position.set(0, 0, rz);
        _dummy.rotation.set(0, 0, elapsed * (0.4 + (i % 3) * 0.15) * (i % 2 === 0 ? 1 : -1));
        _dummy.scale.setScalar(radiusScale * (0.85 + warpProgress * 0.25));
        _dummy.updateMatrix();
        warpRings.setMatrixAt(i, _dummy.matrix);
      }
      warpRings.instanceMatrix.needsUpdate = true;
    }

    // 2. Physical 3D GEEOOH Sculpture assembly & warp part-through kinematics
    const visibleSculpture = crestReveal > 0.01 || warpProgress > 0.01;
    sculptureRoot.visible = visibleSculpture;
    if (!visibleSculpture) return;

    // Fit cleanly across wide desktop and narrow mobile portrait
    const baseScale = aspect && aspect < 0.78 ? 0.68 : (aspect && aspect < 1.05 ? 0.88 : 1.12);
    const assemble = THREE.MathUtils.clamp(crestReveal, 0, 1);
    const easedAsm = 1 - Math.pow(1 - assemble, 3);

    sculptureRoot.scale.setScalar(baseScale * (1 + warpProgress * 0.22));
    // Slide sculpture smoothly down & forward into the viewer gaze line inside Gateway Arch
    sculptureRoot.position.y = THREE.MathUtils.lerp(4.4, 3.65, easedAsm) + warpProgress * 0.75;
    sculptureRoot.position.z = THREE.MathUtils.lerp(-11.2, -7.8, easedAsm);

    const railScaleX = Math.max(0.001, easedAsm * (1 - warpProgress * 0.65));
    topRail.scale.x = railScaleX;
    bottomRail.scale.x = railScaleX;
    topRail.visible = warpProgress < 0.85;
    bottomRail.visible = warpProgress < 0.85;

    for (let i = 0; i < letterNodes.length; i++) {
      const node = letterNodes[i];
      // Stagger each glyph slightly so G->E->E->O->O->H lock in sequentially with organic rhythm
      const localT = THREE.MathUtils.clamp((assemble - i * 0.055) / 0.68, 0, 1);
      const lockEased = 1 - Math.pow(1 - localT, 3);

      // During portal_warp, letters part left/right smoothly as camera flies straight between them
      const partOffset = warpProgress * warpProgress * node.splitDir * (3.8 + Math.abs(node.targetX) * 1.4);
      const forwardPassZ = warpProgress * 4.5;

      const x = THREE.MathUtils.lerp(node.scatterPos.x, node.targetX, lockEased) + partOffset;
      const y = THREE.MathUtils.lerp(node.scatterPos.y, Math.sin(elapsed * 1.6 + node.phase) * 0.03 * lockEased, lockEased);
      const z = THREE.MathUtils.lerp(node.scatterPos.z, 0, lockEased) + forwardPassZ;

      node.holder.position.set(x, y, z);
      node.holder.rotation.set(
        THREE.MathUtils.lerp(node.scatterRot.x, 0, lockEased),
        THREE.MathUtils.lerp(node.scatterRot.y, 0, lockEased),
        THREE.MathUtils.lerp(node.scatterRot.z, 0, lockEased)
      );
      const s = (0.35 + lockEased * 0.65) * (1 - warpProgress * 0.25);
      node.holder.scale.setScalar(Math.max(0.001, s));
    }
  }

  return {
    sculptureRoot,
    tunnelRoot,
    update,
    updatePalette
  };
}
