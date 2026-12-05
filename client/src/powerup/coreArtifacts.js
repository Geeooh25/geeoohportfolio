import * as THREE from 'three';

/**
 * Builds the centerpiece Resonance Artifact suspended above the Sanctuary Dais:
 * - Hierarchical 10+ part composite assembly (Singularity seed, geodesic cage,
 *   refractive crystal prism shell, 3 precision gyroscopic gimbal rings,
 *   6 articulated iris containment petals, energy anchor beam & Layer-1 raycast proxy).
 * Zero 2D logo overlays — pure physical 3D sculptural mechanics.
 */
export function createCoreArtifact(scene, mats, palette, options) {
  const { isSoftwareGl } = options;
  const track = mats.track;

  const artifactRoot = new THREE.Group();
  artifactRoot.name = 'ResonanceArtifact';
  artifactRoot.position.set(0, 2.1, 0);
  scene.add(artifactRoot);

  // Invisible Layer-1 raycast proxy for responsive hover, hold-charge & click
  const hitGeo = track(new THREE.SphereGeometry(2.35, 16, 12));
  const hitMat = track(new THREE.MeshBasicMaterial({ visible: false }));
  const hitTarget = new THREE.Mesh(hitGeo, hitMat);
  hitTarget.layers.set(1);
  hitTarget.name = 'ResonanceArtifactHit';
  artifactRoot.add(hitTarget);

  // 1. Inner pulsing Singularity Heart
  const heartGeo = track(new THREE.IcosahedronGeometry(0.46, 1));
  const heartMesh = new THREE.Mesh(heartGeo, mats.heartMat);
  artifactRoot.add(heartMesh);

  // 2. Geodesic harmonic lattice cage
  const cageGeo = track(new THREE.IcosahedronGeometry(0.68, 0));
  const cageMat = track(
    new THREE.MeshBasicMaterial({
      color: palette.secondary.clone(),
      wireframe: true,
      transparent: true,
      opacity: 0.45
    })
  );
  const cageMesh = new THREE.Mesh(cageGeo, cageMat);
  artifactRoot.add(cageMesh);

  // 3. Faceted Refractive Crystal Prism Core
  const shellGeo = track(new THREE.OctahedronGeometry(1.02, 0));
  shellGeo.scale(0.92, 1.18, 0.92);
  const shellMesh = new THREE.Mesh(shellGeo, mats.crystalMat);
  shellMesh.castShadow = !isSoftwareGl;
  artifactRoot.add(shellMesh);

  // 4. Vertical Energy Anchor Tether connecting floating Artifact to Dais well
  const tetherGeo = track(new THREE.CylinderGeometry(0.06, 0.34, 2.35, 16, 1, true));
  const tetherMat = track(
    new THREE.MeshBasicMaterial({
      color: palette.accent.clone(),
      transparent: true,
      opacity: palette.isLight ? 0.16 : 0.28,
      blending: palette.isLight ? THREE.NormalBlending : THREE.AdditiveBlending,
      depthWrite: false,
      side: THREE.DoubleSide
    })
  );
  const tetherMesh = new THREE.Mesh(tetherGeo, tetherMat);
  tetherMesh.position.y = -1.18;
  artifactRoot.add(tetherMesh);

  // 5. Radiant Halo Aura behind Artifact
  const haloMat = track(
    new THREE.SpriteMaterial({
      map: mats.radialGlowTex,
      color: palette.accent.clone(),
      transparent: true,
      opacity: palette.isLight ? 0.32 : 0.58,
      blending: palette.isLight ? THREE.NormalBlending : THREE.AdditiveBlending,
      depthWrite: false
    })
  );
  const haloSprite = new THREE.Sprite(haloMat);
  haloSprite.scale.set(4.5, 4.5, 1);
  artifactRoot.add(haloSprite);

  // 6. Three Precision Interlocking Gyroscopic Gimbal Rings
  const gimbals = [];
  const gimbalSpecs = [
    { r: 1.32, tube: 0.045, rot: [0.45, 0.2, 0.1], speed: [0.35, 0.48, 0.14] },
    { r: 1.66, tube: 0.038, rot: [-0.55, 0.65, -0.25], speed: [-0.28, 0.42, -0.26] },
    { r: 2.02, tube: 0.032, rot: [0.18, -0.45, 0.58], speed: [0.2, -0.34, 0.38] }
  ];

  const ringTubularSegs = 68;
  const nodeCapGeo = track(new THREE.CylinderGeometry(0.07, 0.07, 0.2, 10));
  gimbalSpecs.forEach((spec, idx) => {
    const grp = new THREE.Group();
    grp.rotation.set(spec.rot[0], spec.rot[1], spec.rot[2]);

    const ringGeo = track(new THREE.TorusGeometry(spec.r, spec.tube, 12, ringTubularSegs));
    const ringMesh = new THREE.Mesh(ringGeo, idx === 1 ? mats.trimAlloyMat : mats.frameAlloyMat);
    grp.add(ringMesh);

    const traceGeo = track(new THREE.TorusGeometry(spec.r, spec.tube * 0.35, 8, ringTubularSegs));
    const traceMesh = new THREE.Mesh(traceGeo, mats.veinMat);
    grp.add(traceMesh);

    for (let n = 0; n < 4; n++) {
      const a = (n / 4) * Math.PI * 2;
      const cap = new THREE.Mesh(nodeCapGeo, mats.trimAlloyMat);
      cap.position.set(Math.cos(a) * spec.r, Math.sin(a) * spec.r, 0);
      cap.rotation.z = a + Math.PI / 2;
      grp.add(cap);
    }

    artifactRoot.add(grp);
    gimbals.push({ grp, spec });
  });

  // 7. Six Sculpted Articulated Containment Petals (bloom open smoothly with charge & awakening)
  const petalShape = new THREE.Shape();
  petalShape.moveTo(0, -0.46);
  petalShape.lineTo(0.28, -0.08);
  petalShape.lineTo(0.14, 0.68);
  petalShape.lineTo(-0.14, 0.36);
  petalShape.lineTo(-0.18, -0.14);
  petalShape.closePath();

  const petalGeo = track(
    new THREE.ExtrudeGeometry(petalShape, {
      steps: 1,
      depth: 0.14,
      bevelEnabled: true,
      bevelThickness: 0.035,
      bevelSize: 0.03,
      bevelSegments: 2
    })
  );
  petalGeo.translate(0, 0, -0.07);

  const petalInlayGeo = track(new THREE.BoxGeometry(0.055, 0.56, 0.18));
  const petals = [];
  for (let i = 0; i < 6; i++) {
    const ang = (i / 6) * Math.PI * 2;
    const petalGrp = new THREE.Group();
    const housing = new THREE.Mesh(petalGeo, mats.frameAlloyMat);
    const inlay = new THREE.Mesh(petalInlayGeo, mats.veinMat);
    inlay.position.set(0.05, 0.12, 0);
    petalGrp.add(housing);
    petalGrp.add(inlay);
    artifactRoot.add(petalGrp);
    petals.push({ group: petalGrp, angle: ang });
  }

  function updatePalette(nextPalette) {
    cageMat.color.copy(nextPalette.secondary);
    tetherMat.color.copy(nextPalette.accent);
    tetherMat.blending = nextPalette.isLight ? THREE.NormalBlending : THREE.AdditiveBlending;
    tetherMat.opacity = nextPalette.isLight ? 0.16 : 0.28;

    haloMat.color.copy(nextPalette.accent);
    haloMat.blending = nextPalette.isLight ? THREE.NormalBlending : THREE.AdditiveBlending;
  }

  function update(elapsed, dt, state) {
    const { energy, charge, hoverBoost, release, warpProgress, crestReveal = 0 } = state;
    const activeGlow = Math.min(1, energy + charge * 0.65);

    // 1. Artifact levitation, harmonic surge & graceful descent into dais resonance core during climax
    artifactRoot.position.y =
      2.08 +
      Math.sin(elapsed * 1.45) * (0.12 - activeGlow * 0.05) +
      release * 0.25 -
      crestReveal * 2.05 -
      warpProgress * 1.15;
    const scaleDown = Math.max(0.001, (1 - crestReveal * 0.62) * (1 - warpProgress * 0.92));
    artifactRoot.scale.setScalar(scaleDown);

    const heartPulse = 1 + Math.sin(elapsed * (2.6 + activeGlow * 7.0)) * 0.09 + hoverBoost * 0.08 + charge * 0.16;
    heartMesh.scale.setScalar(heartPulse);
    heartMesh.rotation.y += dt * (0.65 + activeGlow * 3.8);
    heartMesh.rotation.x += dt * 0.35;
    mats.heartMat.emissiveIntensity = 1.4 + activeGlow * 3.8 + hoverBoost * 0.9;

    cageMesh.rotation.y -= dt * (0.45 + activeGlow * 2.4);
    cageMesh.rotation.z += dt * (0.28 + activeGlow * 1.6);
    cageMat.opacity = 0.4 + activeGlow * 0.48 + hoverBoost * 0.18;

    shellMesh.rotation.y += dt * (0.32 + activeGlow * 1.8 + hoverBoost * 0.75);
    shellMesh.rotation.z = Math.sin(elapsed * 0.8) * 0.12;
    shellMesh.scale.setScalar(1 + release * 0.22 + charge * 0.08);

    const haloScale = (4.2 + activeGlow * 3.6 + hoverBoost * 0.9) * (1 - warpProgress * 0.7);
    haloSprite.scale.set(haloScale, haloScale, 1);
    haloMat.opacity = ((palette.isLight ? 0.28 : 0.54) + activeGlow * 0.4 + hoverBoost * 0.12) * (1 - warpProgress);
    tetherMat.opacity = ((palette.isLight ? 0.14 : 0.26) + activeGlow * 0.36) * (1 - warpProgress);

    // 2. Precision gimbals accelerate & expand outward during charge/awakening
    for (let i = 0; i < gimbals.length; i++) {
      const { grp, spec } = gimbals[i];
      const mult = 1 + activeGlow * 4.2 + hoverBoost * 1.5;
      grp.rotation.x += spec.speed[0] * dt * mult;
      grp.rotation.y += spec.speed[1] * dt * mult;
      grp.rotation.z += spec.speed[2] * dt * mult;
      grp.scale.setScalar(1 + release * (0.24 + i * 0.15) + charge * 0.08);
    }

    // 3. Articulated containment petals breathe with hover/charge and bloom open on release
    const petalRadius = 1.18 + hoverBoost * 0.14 + charge * 0.36 + release * 1.52;
    const petalTilt = -0.18 - hoverBoost * 0.1 - charge * 0.28 - release * 0.62;
    for (let i = 0; i < petals.length; i++) {
      const p = petals[i];
      const ang = p.angle + elapsed * (0.18 + activeGlow * 0.78);
      p.group.position.set(
        Math.cos(ang) * petalRadius,
        Math.sin(elapsed * 1.8 + i) * 0.09,
        Math.sin(ang) * petalRadius
      );
      p.group.rotation.y = -ang + Math.PI / 2;
      p.group.rotation.z = petalTilt;
    }
  }

  return {
    hitTarget,
    artifactRoot,
    update,
    updatePalette
  };
}
