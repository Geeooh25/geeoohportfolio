import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import {
  createCanyonEnergyMaterial,
  createGatewayVeilMaterial,
  createSkyDomeMaterial
} from './shaders.js';

const _dummy = new THREE.Object3D();
const _color = new THREE.Color();
const _toPtr = new THREE.Vector3();

function prepForMerge(geo) {
  const nonIndexed = geo.index ? geo.toNonIndexed() : geo.clone();
  if (!nonIndexed.getAttribute('normal')) {
    nonIndexed.computeVertexNormals();
  }
  if (!nonIndexed.getAttribute('uv')) {
    const count = nonIndexed.getAttribute('position').count;
    nonIndexed.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(count * 2), 2));
  }
  geo.dispose();
  return nonIndexed;
}

/**
 * Deterministic 2D canyon ridge height function for asymmetric, rocky chasm walls.
 */
function canyonTerrainHeight(x, z) {
  const absX = Math.abs(x);
  // Central chasm trough along causeway corridor (|x| < 5.5 drops into deep misty gorge)
  const corridorDrop = absX < 5.2 ? -5.8 - (1.0 - absX / 5.2) * 3.5 : 0;
  if (absX < 5.2) {
    return corridorDrop + Math.sin(x * 0.7 + z * 0.35) * 0.45;
  }

  // Stepped geological strata rising into outer canyon ridges
  const wallT = Math.min(1, (absX - 5.2) / 18.0);
  const rawRidge =
    Math.sin(x * 0.23 + z * 0.14) * 2.4 +
    Math.cos(x * 0.47 - z * 0.29) * 1.35 +
    Math.sin(z * 0.11 + absX * 0.19) * 3.1;

  // Quantize slightly into basalt terrace steps mixed with jagged crags
  const terrace = Math.floor((rawRidge + 4.5) * 0.85) * 0.85 + rawRidge * 0.35;
  const heightBias = wallT * wallT * 8.2 - 3.6;
  // Dip slightly near immediate dais camera foreground so view is never blocked
  const camClear = z > 5.0 && absX < 10.5 ? (1.0 - Math.min(1, (absX - 5.2) / 5.3)) * 5.2 : 0;
  return heightBias + terrace * (0.4 + wallT * 0.6) - camClear;
}

/**
 * Builds the monumental 3D Astral Observatory / Dimensional Canyon environment:
 * - Procedural GLSL sky dome with drifting horizon aurora & depth starfield
 * - Sculpted canyon chasm terrain ridges fading seamlessly into horizon fog
 * - Ceremonial stepped stone causeway, dais, merged alloy bridge ribs & glowing GLSL trench veins
 * - Asymmetric foreground framing monoliths, twin-blade canyon spires & Gateway Pylon Arch
 * - Overhead rotating orbital astrolabe rings & distant fractured horizon spire archipelago
 * - Pointer-reactive instanced crystal shard field + rising starlight motes
 */
export function createChamberWorld(scene, mats, palette, options) {
  const { isSoftwareGl, isMobile } = options;
  const track = mats.track;
  const root = new THREE.Group();
  root.name = 'AstralObservatoryWorld';
  scene.add(root);

  // =========================================================
  // 1. PROCEDURAL GLSL ATMOSPHERIC SKY DOME
  // =========================================================
  const skyGeo = track(new THREE.SphereGeometry(95, 32, 24));
  const skyMat = track(createSkyDomeMaterial(palette));
  const skyDome = new THREE.Mesh(skyGeo, skyMat);
  skyDome.frustumCulled = false;
  root.add(skyDome);

  // =========================================================
  // 2. SCULPTED DIMENSIONAL CANYON TERRAIN (ZERO VOID FLOOR)
  // =========================================================
  const terrainGeo = track(new THREE.PlaneGeometry(88, 108, isMobile ? 44 : 64, isMobile ? 52 : 76));
  terrainGeo.rotateX(-Math.PI / 2);
  const tPos = terrainGeo.getAttribute('position');
  for (let i = 0; i < tPos.count; i++) {
    const vx = tPos.getX(i);
    const vz = tPos.getZ(i) - 18; // span z from +36 forward down to -72 horizon
    tPos.setZ(i, vz);
    tPos.setY(i, canyonTerrainHeight(vx, vz));
  }
  terrainGeo.computeVertexNormals();
  const terrainMesh = new THREE.Mesh(terrainGeo, mats.cliffMat);
  terrainMesh.receiveShadow = !isSoftwareGl;
  root.add(terrainMesh);

  // =========================================================
  // 3. STEPPED OBSERVATORY DAIS & CAUSEWAY (MERGED STATIC GEOMETRY)
  // =========================================================
  // Sculpted central octagonal sanctum dais
  const daisProfile = [
    new THREE.Vector2(0.0, -1.6),
    new THREE.Vector2(4.9, -1.6),
    new THREE.Vector2(5.45, -0.78),
    new THREE.Vector2(5.15, -0.22),
    new THREE.Vector2(2.25, -0.22),
    new THREE.Vector2(1.82, -0.44),
    new THREE.Vector2(0.0, -0.44)
  ];
  const daisGeo = track(new THREE.LatheGeometry(daisProfile, 24));
  const daisMesh = new THREE.Mesh(daisGeo, mats.stoneMat);
  daisMesh.receiveShadow = !isSoftwareGl;
  daisMesh.castShadow = !isSoftwareGl;
  root.add(daisMesh);

  // Under-dais architectural stabilizer cone so canyon elevation reads deeply
  const underConeGeo = track(new THREE.CylinderGeometry(3.8, 0.9, 4.4, 8));
  const underCone = new THREE.Mesh(underConeGeo, mats.deepStoneMat);
  underCone.position.y = -3.6;
  root.add(underCone);

  // Merged static causeway decks + bridge ribs + alloy rails
  const stoneDeckParts = [];
  const alloyTrimParts = [];

  // Approach promenade (+18 to +4.8) & forward Gateway bridge (-4.6 to -14)
  const nearBridge = new THREE.BoxGeometry(4.4, 0.52, 13.5);
  nearBridge.translate(0, -0.52, 11.4);
  stoneDeckParts.push(prepForMerge(nearBridge));

  const farBridge = new THREE.BoxGeometry(5.2, 0.58, 12.2);
  farBridge.translate(0, -0.5, -10.2);
  stoneDeckParts.push(prepForMerge(farBridge));

  // Beveled stone curb ribs spaced along both causeway segments
  const ribZs = [15.5, 11.5, 7.6, -6.2, -9.8, -13.4];
  for (let i = 0; i < ribZs.length; i++) {
    const rz = ribZs[i];
    const halfSpan = rz < 0 ? 2.65 : 2.25;
    for (const side of [-1, 1]) {
      const curb = new THREE.BoxGeometry(0.42, 0.34, 2.2);
      curb.translate(side * halfSpan, -0.18, rz);
      stoneDeckParts.push(prepForMerge(curb));

      const alloyCap = new THREE.BoxGeometry(0.16, 0.42, 1.65);
      alloyCap.translate(side * (halfSpan - 0.14 * side), -0.1, rz);
      alloyTrimParts.push(prepForMerge(alloyCap));
    }
  }

  // Dais precision alloy collar
  const wellCollar = new THREE.TorusGeometry(2.04, 0.08, 12, 48);
  wellCollar.rotateX(Math.PI / 2);
  wellCollar.translate(0, -0.21, 0);
  alloyTrimParts.push(prepForMerge(wellCollar));

  const outerDaisCollar = new THREE.TorusGeometry(4.92, 0.075, 10, 48);
  outerDaisCollar.rotateX(Math.PI / 2);
  outerDaisCollar.translate(0, -0.25, 0);
  alloyTrimParts.push(prepForMerge(outerDaisCollar));

  const mergedDeckGeo = track(mergeGeometries(stoneDeckParts, false));
  stoneDeckParts.forEach((g) => g.dispose());
  const deckMesh = new THREE.Mesh(mergedDeckGeo, mats.stoneMat);
  deckMesh.receiveShadow = !isSoftwareGl;
  deckMesh.castShadow = !isSoftwareGl;
  root.add(deckMesh);

  const mergedTrimGeo = track(mergeGeometries(alloyTrimParts, false));
  alloyTrimParts.forEach((g) => g.dispose());
  const trimDeckMesh = new THREE.Mesh(mergedTrimGeo, mats.frameAlloyMat);
  root.add(trimDeckMesh);

  // Dais astronomical sigil disc (inscribed cleanly inside outer stone collar)
  const sigilGeo = track(new THREE.PlaneGeometry(8.6, 8.6));
  sigilGeo.rotateX(-Math.PI / 2);
  const sigilPlane = new THREE.Mesh(sigilGeo, mats.sigilMat);
  sigilPlane.position.y = -0.2;
  root.add(sigilPlane);

  // Flowing GLSL canyon energy conduit network spanning the entire causeway & dais
  const energyOverlayGeo = track(new THREE.PlaneGeometry(10.5, 36));
  energyOverlayGeo.rotateX(-Math.PI / 2);
  const canyonEnergyMat = track(createCanyonEnergyMaterial(palette));
  const canyonEnergyMesh = new THREE.Mesh(energyOverlayGeo, canyonEnergyMat);
  canyonEnergyMesh.position.set(0, -0.19, 1.5);
  root.add(canyonEnergyMesh);

  // Soft well light pool beneath the Artifact
  const wellGlowMat = track(
    new THREE.SpriteMaterial({
      map: mats.radialGlowTex,
      color: palette.accent.clone(),
      transparent: true,
      opacity: palette.isLight ? 0.26 : 0.62,
      blending: palette.isLight ? THREE.NormalBlending : THREE.AdditiveBlending,
      depthWrite: false
    })
  );
  const wellGlow = new THREE.Sprite(wellGlowMat);
  wellGlow.position.set(0, -0.14, 0);
  wellGlow.scale.set(5.2, 5.2, 1);
  root.add(wellGlow);

  // =========================================================
  // 4. VARIED ARCHITECTURAL CANYON PYLONS & GATEWAY ARCH
  // (Three distinct archetypes — non-repetitive monumental silhouette)
  // =========================================================
  const monoliths = [];
  const coreCenter = new THREE.Vector3(0, 2.08, 0);

  // Archetype A geometry: Tall sloped foreground & flank observatory buttress
  const buttressShape = new THREE.Shape();
  buttressShape.moveTo(-0.78, 0);
  buttressShape.lineTo(0.65, 0);
  buttressShape.lineTo(0.32, 6.2);
  buttressShape.lineTo(-0.18, 7.1);
  buttressShape.lineTo(-0.56, 5.6);
  buttressShape.closePath();

  const buttressGeo = track(
    new THREE.ExtrudeGeometry(buttressShape, {
      steps: 1,
      depth: 0.92,
      bevelEnabled: true,
      bevelThickness: 0.09,
      bevelSize: 0.08,
      bevelSegments: 2
    })
  );
  buttressGeo.translate(0, 0, -0.46);

  // Archetype B geometry: Slender twin-blade resonant canyon spire
  const bladeShape = new THREE.Shape();
  bladeShape.moveTo(-0.34, 0);
  bladeShape.lineTo(0.36, 0);
  bladeShape.lineTo(0.2, 5.1);
  bladeShape.lineTo(0, 5.85);
  bladeShape.lineTo(-0.24, 4.9);
  bladeShape.closePath();

  const bladeGeo = track(
    new THREE.ExtrudeGeometry(bladeShape, {
      steps: 1,
      depth: 0.44,
      bevelEnabled: true,
      bevelThickness: 0.06,
      bevelSize: 0.05,
      bevelSegments: 2
    })
  );
  bladeGeo.translate(0, 0, -0.22);

  const spireVeinGeo = track(new THREE.BoxGeometry(0.11, 4.2, 0.56));
  const spireBracketGeo = track(new THREE.BoxGeometry(1.05, 0.24, 0.95));
  const crownCrystalGeo = track(new THREE.OctahedronGeometry(0.38, 0));

  const towerSpecs = [
    // Foreground left/right overlook buttresses framing entrance
    { type: 'buttress', x: -7.2, y: -1.4, z: 6.4, scale: 1.05, tilt: 0.09, phase: 0.2 },
    { type: 'buttress', x: 7.4, y: -1.6, z: 6.8, scale: 1.12, tilt: -0.08, phase: 1.1 },
    // Mid-canyon asymmetrical twin-blade resonance towers
    { type: 'twin', x: -7.8, y: -0.9, z: -2.2, scale: 1.08, tilt: 0.07, phase: 2.0 },
    { type: 'twin', x: 8.1, y: -1.1, z: -1.6, scale: 1.0, tilt: -0.07, phase: 2.8 },
    // Deep canyon sentinel spires flanking the Gateway approach
    { type: 'twin', x: -6.6, y: -1.2, z: -11.4, scale: 1.24, tilt: 0.06, phase: 3.7 },
    { type: 'twin', x: 6.8, y: -1.0, z: -11.8, scale: 1.28, tilt: -0.06, phase: 4.5 }
  ];

  for (let i = 0; i < towerSpecs.length; i++) {
    const spec = towerSpecs[i];
    const grp = new THREE.Group();
    grp.position.set(spec.x, spec.y, spec.z);
    grp.scale.setScalar(spec.scale);
    grp.lookAt(0, spec.y, spec.z * 0.35);

    if (spec.type === 'buttress') {
      const mainBody = new THREE.Mesh(buttressGeo, mats.stoneMat);
      mainBody.castShadow = !isSoftwareGl;
      mainBody.receiveShadow = !isSoftwareGl;
      grp.add(mainBody);

      const brace = new THREE.Mesh(spireBracketGeo, mats.frameAlloyMat);
      brace.position.set(0, 2.2, 0);
      brace.scale.set(1.3, 1.15, 1.15);
      grp.add(brace);

      const vein = new THREE.Mesh(spireVeinGeo, mats.veinMat);
      vein.position.set(0.14, 3.1, 0);
      vein.scale.set(0.9, 1.15, 1.65);
      grp.add(vein);
    } else {
      const leftBlade = new THREE.Mesh(bladeGeo, mats.stoneMat);
      leftBlade.position.x = -0.34;
      leftBlade.castShadow = !isSoftwareGl;
      grp.add(leftBlade);

      const rightBlade = new THREE.Mesh(bladeGeo, mats.deepStoneMat);
      rightBlade.position.set(0.36, -0.3, 0.14);
      rightBlade.scale.set(0.84, 0.92, 0.95);
      rightBlade.castShadow = !isSoftwareGl;
      grp.add(rightBlade);

      const clamp = new THREE.Mesh(spireBracketGeo, mats.trimAlloyMat);
      clamp.position.set(0, 1.9, 0.05);
      grp.add(clamp);

      const innerVein = new THREE.Mesh(spireVeinGeo, mats.veinMat);
      innerVein.position.set(0.02, 2.8, 0.04);
      grp.add(innerVein);
    }

    const crown = new THREE.Mesh(crownCrystalGeo, mats.crystalMat);
    crown.position.set(0, spec.type === 'buttress' ? 7.65 : 6.45, 0);
    grp.add(crown);
    root.add(grp);

    // Energy conduit beam arcing from tower crown toward central Resonance Artifact
    const crownWorld = new THREE.Vector3(
      spec.x,
      spec.y + (spec.type === 'buttress' ? 7.65 : 6.45) * spec.scale,
      spec.z
    );
    const midWorld = crownWorld.clone().lerp(coreCenter, 0.5);
    midWorld.y += 0.35;
    const curve = new THREE.QuadraticBezierCurve3(crownWorld, midWorld, coreCenter);
    const beamGeo = track(new THREE.TubeGeometry(curve, 20, 0.055, 6, false));
    const beamMesh = new THREE.Mesh(beamGeo, mats.beamMat);
    root.add(beamMesh);

    monoliths.push({
      group: grp,
      crown,
      beamMesh,
      baseY: spec.y,
      dormantTilt: spec.tilt,
      phase: spec.phase
    });
  }

  // =========================================================
  // 5. MONUMENTAL GATEWAY PYLON ARCH (DESTINATION HORIZON ANCHOR)
  // =========================================================
  const gatewayGroup = new THREE.Group();
  gatewayGroup.position.set(0, 0, -14.2);
  root.add(gatewayGroup);

  const archLegParts = [];
  const archAlloyParts = [];
  for (const side of [-1, 1]) {
    const leg = new THREE.BoxGeometry(1.45, 10.6, 1.85);
    leg.rotateZ(side * 0.1);
    leg.translate(side * 4.4, 4.6, 0);
    archLegParts.push(prepForMerge(leg));

    const cap = new THREE.BoxGeometry(1.9, 0.65, 2.25);
    cap.rotateZ(side * 0.1);
    cap.translate(side * 4.05, 9.7, 0);
    archAlloyParts.push(prepForMerge(cap));

    const shoulder = new THREE.BoxGeometry(2.6, 1.3, 1.4);
    shoulder.rotateZ(side * -0.42);
    shoulder.translate(side * 2.55, 10.2, 0);
    archLegParts.push(prepForMerge(shoulder));
  }
  const keystone = new THREE.OctahedronGeometry(0.95, 0);
  keystone.scale(1.3, 0.85, 0.7);
  keystone.translate(0, 10.95, 0);
  archAlloyParts.push(prepForMerge(keystone));

  const mergedArchStone = track(mergeGeometries(archLegParts, false));
  archLegParts.forEach((g) => g.dispose());
  const archStoneMesh = new THREE.Mesh(mergedArchStone, mats.stoneMat);
  archStoneMesh.castShadow = !isSoftwareGl;
  archStoneMesh.receiveShadow = !isSoftwareGl;
  gatewayGroup.add(archStoneMesh);

  const mergedArchAlloy = track(mergeGeometries(archAlloyParts, false));
  archAlloyParts.forEach((g) => g.dispose());
  const archAlloyMesh = new THREE.Mesh(mergedArchAlloy, mats.frameAlloyMat);
  gatewayGroup.add(archAlloyMesh);

  // Subtle monumental horizon veil shimmering inside the distant Gateway Arch
  const veilGeo = track(new THREE.CircleGeometry(4.35, 48));
  const veilMat = track(createGatewayVeilMaterial(palette));
  const gatewayVeil = new THREE.Mesh(veilGeo, veilMat);
  gatewayVeil.position.set(0, 5.1, -0.2);
  gatewayGroup.add(gatewayVeil);

  // =========================================================
  // 6. OVERHEAD ORBITAL OBSERVATORY ASTROLABE RINGS
  // =========================================================
  const astroGroup = new THREE.Group();
  astroGroup.position.set(0, 15.8, -14.0);
  root.add(astroGroup);

  const astroOuterGeo = track(new THREE.TorusGeometry(17.5, 0.24, 10, 88, Math.PI * 1.48));
  const astroOuter = new THREE.Mesh(astroOuterGeo, mats.frameAlloyMat);
  astroOuter.rotation.set(Math.PI * 0.46, 0.12, -0.35);
  astroGroup.add(astroOuter);

  const astroMidGeo = track(new THREE.TorusGeometry(13.4, 0.13, 8, 72, Math.PI * 1.28));
  const astroMid = new THREE.Mesh(astroMidGeo, mats.veinMat);
  astroMid.rotation.set(Math.PI * 0.48, -0.2, 0.75);
  astroGroup.add(astroMid);

  const astroInnerGeo = track(new THREE.TorusGeometry(9.8, 0.16, 8, 64, Math.PI * 1.15));
  const astroInner = new THREE.Mesh(astroInnerGeo, mats.trimAlloyMat);
  astroInner.rotation.set(-Math.PI * 0.42, 0.28, -0.5);
  astroGroup.add(astroInner);

  // =========================================================
  // 7. DISTANT HORIZON SPIRE ARCHIPELAGO (INSTANCED NON-REPETITIVE SILHOUETTES)
  // =========================================================
  const spireCount = isMobile ? 22 : 38;
  const spireGeo = track(new THREE.ConeGeometry(1.1, 14, 5));
  const horizonSpires = new THREE.InstancedMesh(spireGeo, mats.spireMat, spireCount);
  horizonSpires.frustumCulled = false;

  for (let i = 0; i < spireCount; i++) {
    const side = i % 2 === 0 ? -1 : 1;
    const zDist = -18 - Math.random() * 44;
    const xSpread = side * (8.5 + Math.random() * 26);
    const sx = 0.7 + Math.random() * 1.8;
    const sy = 0.65 + Math.random() * 1.7;
    const sz = 0.7 + Math.random() * 1.8;
    const baseTerrainY = canyonTerrainHeight(xSpread, zDist);

    _dummy.position.set(xSpread, baseTerrainY + (7 * sy) * 0.55, zDist);
    _dummy.rotation.set(
      (Math.random() - 0.5) * 0.16,
      Math.random() * Math.PI * 2,
      (Math.random() - 0.5) * 0.22
    );
    _dummy.scale.set(sx, sy, sz);
    _dummy.updateMatrix();
    horizonSpires.setMatrixAt(i, _dummy.matrix);

    _color.copy(palette.cliffRock).lerp(palette.stoneBase, Math.random() * 0.55);
    horizonSpires.setColorAt(i, _color);
  }
  horizonSpires.instanceMatrix.needsUpdate = true;
  if (horizonSpires.instanceColor) horizonSpires.instanceColor.needsUpdate = true;
  root.add(horizonSpires);

  // =========================================================
  // 8. POINTER-REACTIVE CRYSTALLINE SHARD FIELD & STARLIGHT MOTES
  // =========================================================
  const shardCount = isMobile ? 68 : 144;
  const shardGeo = track(new THREE.OctahedronGeometry(0.15, 0));
  shardGeo.scale(0.54, 1.95, 0.54);
  const shardsMesh = new THREE.InstancedMesh(shardGeo, mats.shardMat, shardCount);
  shardsMesh.frustumCulled = false;

  const shardData = [];
  for (let i = 0; i < shardCount; i++) {
    const r = 4.6 + Math.random() * 17.5;
    // Keep camera corridor ahead of lens mostly clear so shards frame the Artifact cleanly
    const ang = Math.random() * Math.PI * 2;
    const zOffset = -7.5 - Math.random() * 8.5;
    const baseY = 0.35 + Math.random() * 8.2;
    const scale = 0.42 + Math.random() * 0.88;
    shardData.push({
      radius: r,
      angle: ang,
      zOffset,
      baseY,
      speed: (0.03 + Math.random() * 0.09) * (i % 2 === 0 ? 1 : -1),
      spin: 0.4 + Math.random() * 1.05,
      scale,
      phase: Math.random() * Math.PI * 2
    });
    _color.copy(palette.stoneDark).lerp(
      i % 5 === 0 ? palette.accent : palette.metalBright,
      i % 5 === 0 ? 0.38 : 0.26
    );
    shardsMesh.setColorAt(i, _color);
  }
  shardsMesh.instanceMatrix.needsUpdate = true;
  if (shardsMesh.instanceColor) shardsMesh.instanceColor.needsUpdate = true;
  root.add(shardsMesh);

  // Atmospheric rising light motes
  const moteCount = isMobile ? 96 : 210;
  const motePos = new Float32Array(moteCount * 3);
  for (let i = 0; i < moteCount; i++) {
    const r = 1.8 + Math.random() * 18;
    const a = Math.random() * Math.PI * 2;
    motePos[i * 3] = Math.cos(a) * r;
    motePos[i * 3 + 1] = -1.2 + Math.random() * 11.5;
    motePos[i * 3 + 2] = Math.sin(a) * r - 4.0;
  }
  const moteGeo = track(new THREE.BufferGeometry());
  moteGeo.setAttribute('position', new THREE.BufferAttribute(motePos, 3));
  const moteMat = track(
    new THREE.PointsMaterial({
      color: palette.secondary.clone(),
      map: mats.radialGlowTex,
      size: isMobile ? 0.26 : 0.22,
      transparent: true,
      opacity: palette.isLight ? 0.5 : 0.82,
      blending: palette.isLight ? THREE.NormalBlending : THREE.AdditiveBlending,
      depthWrite: false
    })
  );
  const motes = new THREE.Points(moteGeo, moteMat);
  root.add(motes);

  // =========================================================
  // 9. CALIBRATED STUDIO + DIMENSIONAL LIGHTING RIG
  // =========================================================
  const hemiLight = new THREE.HemisphereLight(
    palette.hemiSky.clone(),
    palette.hemiGround.clone(),
    palette.isLight ? 0.58 : 0.62
  );
  hemiLight.position.set(0, 22, 0);
  scene.add(hemiLight);

  const keyLight = new THREE.DirectionalLight(
    palette.keyLight.clone(),
    palette.isLight ? 1.32 : 1.72
  );
  keyLight.position.set(8.5, 16.0, 10.5);
  keyLight.castShadow = !isSoftwareGl;
  if (!isSoftwareGl) {
    const shadowRes = isMobile ? 512 : 1024;
    keyLight.shadow.mapSize.set(shadowRes, shadowRes);
    keyLight.shadow.camera.near = 2;
    keyLight.shadow.camera.far = 48;
    keyLight.shadow.camera.left = -16;
    keyLight.shadow.camera.right = 16;
    keyLight.shadow.camera.top = 16;
    keyLight.shadow.camera.bottom = -16;
    keyLight.shadow.bias = -0.0005;
    keyLight.shadow.normalBias = 0.02;
  }
  scene.add(keyLight);

  const rimLight = new THREE.DirectionalLight(
    palette.rimDormant.clone(),
    palette.isLight ? 0.88 : 1.42
  );
  rimLight.position.set(-10, 7, -18);
  scene.add(rimLight);

  // Central Artifact surge light illuminating surrounding canyon & dais
  const coreLight = new THREE.PointLight(palette.accent.clone(), 3.6, 32, 1.45);
  coreLight.position.set(0, 2.2, 0.4);
  scene.add(coreLight);

  // Distant canyon horizon accent glow inside Gateway Arch
  const horizonLight = new THREE.PointLight(palette.secondary.clone(), 2.4, 28, 1.5);
  horizonLight.position.set(0, 5.2, -13.5);
  scene.add(horizonLight);

  function updatePalette(nextPalette) {
    skyMat.uniforms.uIsLight.value = nextPalette.isLight ? 1.0 : 0.0;
    skyMat.uniforms.uVoidColor.value.copy(nextPalette.voidColor);
    skyMat.uniforms.uHorizonColor.value.copy(nextPalette.fogColor);
    skyMat.uniforms.uAccent.value.copy(nextPalette.accent);
    skyMat.uniforms.uSecondary.value.copy(nextPalette.secondary);

    canyonEnergyMat.uniforms.uIsLight.value = nextPalette.isLight ? 1.0 : 0.0;
    canyonEnergyMat.uniforms.uAccent.value.copy(nextPalette.accent);
    canyonEnergyMat.uniforms.uSecondary.value.copy(nextPalette.secondary);
    canyonEnergyMat.blending = nextPalette.isLight ? THREE.NormalBlending : THREE.AdditiveBlending;

    veilMat.uniforms.uIsLight.value = nextPalette.isLight ? 1.0 : 0.0;
    veilMat.uniforms.uAccent.value.copy(nextPalette.accent);
    veilMat.uniforms.uSecondary.value.copy(nextPalette.secondary);
    veilMat.uniforms.uVoidColor.value.copy(nextPalette.voidColor);

    hemiLight.color.copy(nextPalette.hemiSky);
    hemiLight.groundColor.copy(nextPalette.hemiGround);
    hemiLight.intensity = nextPalette.isLight ? 0.58 : 0.62;

    keyLight.color.copy(nextPalette.keyLight);
    keyLight.intensity = nextPalette.isLight ? 1.32 : 1.72;
    rimLight.color.copy(nextPalette.rimDormant);
    coreLight.color.copy(nextPalette.accent);
    horizonLight.color.copy(nextPalette.secondary);

    wellGlowMat.color.copy(nextPalette.accent);
    wellGlowMat.blending = nextPalette.isLight ? THREE.NormalBlending : THREE.AdditiveBlending;

    moteMat.color.copy(nextPalette.secondary);
    moteMat.blending = nextPalette.isLight ? THREE.NormalBlending : THREE.AdditiveBlending;
    moteMat.opacity = nextPalette.isLight ? 0.5 : 0.82;

    for (let i = 0; i < spireCount; i++) {
      _color.copy(nextPalette.cliffRock).lerp(nextPalette.stoneBase, (i % 4) * 0.16);
      horizonSpires.setColorAt(i, _color);
    }
    if (horizonSpires.instanceColor) horizonSpires.instanceColor.needsUpdate = true;

    for (let i = 0; i < shardCount; i++) {
      _color.copy(nextPalette.stoneDark).lerp(
        i % 5 === 0 ? nextPalette.accent : nextPalette.metalBright,
        i % 5 === 0 ? 0.38 : 0.26
      );
      shardsMesh.setColorAt(i, _color);
    }
    if (shardsMesh.instanceColor) shardsMesh.instanceColor.needsUpdate = true;
  }

  function update(elapsed, dt, state) {
    const {
      energy,
      charge,
      hoverBoost,
      shockProgress,
      pointerFloorPos,
      portalOpen = 0,
      crestReveal = 0,
      warpProgress = 0
    } = state;

    // 1. Update atmospheric sky dome, canyon conduits & gateway veil uniforms
    skyMat.uniforms.uTime.value = elapsed;
    skyMat.uniforms.uEnergy.value = energy + charge * 0.45;

    canyonEnergyMat.uniforms.uTime.value = elapsed;
    canyonEnergyMat.uniforms.uEnergy.value = energy;
    canyonEnergyMat.uniforms.uCharge.value = charge;
    canyonEnergyMat.uniforms.uShock.value = shockProgress;
    canyonEnergyMat.uniforms.uPointerPos.value.copy(pointerFloorPos);

    veilMat.uniforms.uTime.value = elapsed;
    veilMat.uniforms.uEnergy.value = Math.min(1, energy + charge * 0.35 + portalOpen * 0.3);
    veilMat.uniforms.uWarp.value = warpProgress;
    gatewayVeil.visible = warpProgress < 0.94;

    // 2. Dynamic lighting intensity & conduit materials
    coreLight.intensity = 3.2 + energy * 18.0 + charge * 6.5 + hoverBoost * 2.5;
    horizonLight.intensity = 2.2 + energy * 10.5 + portalOpen * 8.0;
    mats.veinMat.emissiveIntensity = 0.55 + energy * 2.6 + charge * 1.4 + hoverBoost * 0.55;
    mats.sigilMat.opacity = 0.28 + energy * 0.62 + charge * 0.2 + hoverBoost * 0.12;
    mats.beamMat.opacity = Math.max(0, (energy - 0.18) * 0.85 * (1 - crestReveal * 0.88));

    wellGlowMat.opacity = (palette.isLight ? 0.28 : 0.54) + energy * 0.4 + Math.sin(elapsed * 2.2) * 0.06;
    const glowScale = 5.2 + energy * 3.8 + charge * 1.4;
    wellGlow.scale.set(glowScale, glowScale, 1);

    // 3. Monoliths elevate gently and unlock vertical poise on resonance
    for (let i = 0; i < monoliths.length; i++) {
      const m = monoliths[i];
      const lift = energy * 1.05 + Math.sin(elapsed * 0.9 + m.phase) * (0.12 + energy * 0.08);
      m.group.position.y = m.baseY + lift;
      m.group.rotation.z = m.dormantTilt * (1 - energy * 0.85);
      m.crown.rotation.y += dt * (0.55 + energy * 2.8 + charge * 1.5);
    }

    // 4. Overhead observatory astrolabe sweeps cleanly
    astroOuter.rotation.z = -0.35 + elapsed * (0.03 + energy * 0.08);
    astroMid.rotation.y = -0.28 - elapsed * (0.045 + energy * 0.12);
    astroInner.rotation.z = -0.5 + elapsed * (0.06 + energy * 0.15);

    // 5. Pointer-reactive instanced crystal shards incline & rise near pointer ray field
    for (let i = 0; i < shardCount; i++) {
      const s = shardData[i];
      s.angle += s.speed * dt * (1 + energy * 2.2 + charge * 1.6);
      const pull = s.radius * (1 - energy * 0.12 - charge * 0.08);
      const sx = Math.cos(s.angle) * pull;
      const sz = Math.sin(s.angle) * pull * 0.85 + s.zOffset;
      let sy = s.baseY + Math.sin(elapsed * 1.2 + s.phase) * 0.32 + energy * 0.45;

      // Tactile environmental reaction: shards near pointer world focus rise & tilt toward beam
      _toPtr.set(pointerFloorPos.x - sx, 0, pointerFloorPos.z - sz);
      const distSq = _toPtr.x * _toPtr.x + _toPtr.z * _toPtr.z;
      let prox = 0;
      if (distSq < 28) {
        prox = Math.max(0, 1 - Math.sqrt(distSq) / 5.3);
        sy += prox * 0.95;
      }

      _dummy.position.set(sx, sy, sz);
      _dummy.rotation.set(
        elapsed * s.spin * 0.3 + s.phase + prox * 0.6,
        elapsed * s.spin + s.phase,
        prox * 0.45 * Math.sign(_toPtr.x || 1)
      );
      const sc = s.scale * (1 + energy * 0.22 + prox * 0.35);
      _dummy.scale.set(sc, sc, sc);
      _dummy.updateMatrix();
      shardsMesh.setMatrixAt(i, _dummy.matrix);
    }
    shardsMesh.instanceMatrix.needsUpdate = true;

    // 6. Rising starlight motes
    const posAttr = moteGeo.getAttribute('position');
    const arr = posAttr.array;
    const climb = dt * (0.28 + energy * 1.9 + charge * 0.9);
    for (let i = 0; i < moteCount; i++) {
      const idx = i * 3 + 1;
      arr[idx] += climb;
      if (arr[idx] > 10.8) arr[idx] = -1.2;
    }
    posAttr.needsUpdate = true;
  }

  return {
    root,
    update,
    updatePalette
  };
}
