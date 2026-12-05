import * as THREE from 'three';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import {
  createDaisSigilTexture,
  createRadialGlowTexture,
  createStoneMicroTextures
} from './themePalette.js';

/**
 * Generates procedural RoomEnvironment IBL + high-contrast PBR material library
 * with strict resource tracking for zero-leak disposal.
 */
export function createMaterialLibrary(renderer, scene, palette, isSoftwareGl, isMobile) {
  const disposables = [];
  const track = (item) => {
    if (item) disposables.push(item);
    return item;
  };

  // Studio environment IBL reflections for crisp brushed alloy & crystal bevels
  try {
    const pmrem = new THREE.PMREMGenerator(renderer);
    const envScene = new RoomEnvironment();
    const envTarget = pmrem.fromScene(envScene, 0.04);
    scene.environment = envTarget.texture;
    envScene.dispose();
    pmrem.dispose();
    track(envTarget);
  } catch (err) {
    console.warn('[PowerUp] Environment IBL unavailable, continuing without envMap:', err);
  }

  const maxAniso = isSoftwareGl ? 1 : Math.min(renderer.capabilities.getMaxAnisotropy(), isMobile ? 4 : 8);
  const { roughnessMap } = createStoneMicroTextures(maxAniso);
  track(roughnessMap);

  const radialGlowTex = track(createRadialGlowTexture(128));
  const sigilTex = track(createDaisSigilTexture(palette, maxAniso));
  const lowCostShader = Boolean(isSoftwareGl);

  // 1. Matte Architectural Basalt / Alabaster Stone
  const stoneMat = track(
    new THREE.MeshStandardMaterial({
      color: palette.stoneBase.clone(),
      roughness: 0.86,
      roughnessMap: lowCostShader ? null : roughnessMap,
      bumpMap: lowCostShader ? null : roughnessMap,
      bumpScale: 0.045,
      metalness: 0.12,
      envMapIntensity: palette.isLight ? 0.35 : 0.8
    })
  );

  // 2. Sculpted Deep Canyon Cliff Rock (faceted flat shading for crisp geological silhouettes)
  const cliffMat = track(
    new THREE.MeshStandardMaterial({
      color: palette.cliffRock.clone(),
      roughness: 0.92,
      metalness: 0.08,
      flatShading: true,
      envMapIntensity: palette.isLight ? 0.25 : 0.55
    })
  );

  // 3. Recessed Sanctuary Foundation / Trench Lining
  const deepStoneMat = track(
    new THREE.MeshStandardMaterial({
      color: palette.stoneDark.clone(),
      roughness: 0.72,
      roughnessMap: lowCostShader ? null : roughnessMap,
      metalness: 0.26,
      envMapIntensity: 0.85
    })
  );

  // 4. Anodized Gunmetal / Dark Titanium Structural Ribs & Frames
  const frameAlloyMat = track(
    lowCostShader
      ? new THREE.MeshStandardMaterial({
          color: palette.metalFrame.clone(),
          metalness: 0.88,
          roughness: 0.28,
          envMapIntensity: palette.isLight ? 1.05 : 1.3
        })
      : new THREE.MeshPhysicalMaterial({
          color: palette.metalFrame.clone(),
          metalness: 0.9,
          roughness: 0.26,
          clearcoat: 0.45,
          clearcoatRoughness: 0.2,
          anisotropy: 0.65,
          envMapIntensity: palette.isLight ? 1.15 : 1.35
        })
  );

  // 5. Brushed Specular Accent Trim (Astrolabe rings, containment latches)
  const trimAlloyMat = track(
    lowCostShader
      ? new THREE.MeshStandardMaterial({
          color: palette.metalBright.clone(),
          metalness: 0.92,
          roughness: 0.16,
          envMapIntensity: 1.4
        })
      : new THREE.MeshPhysicalMaterial({
          color: palette.metalBright.clone(),
          metalness: 0.94,
          roughness: 0.15,
          clearcoat: 0.75,
          clearcoatRoughness: 0.12,
          anisotropy: 0.8,
          envMapIntensity: 1.5
        })
  );

  // 6. Core Refractive Crystal Prism Shell
  const useTransmission = !isSoftwareGl && !isMobile;
  const crystalMat = track(
    lowCostShader
      ? new THREE.MeshStandardMaterial({
          color: palette.secondary.clone().lerp(new THREE.Color('#ffffff'), 0.45),
          metalness: 0.12,
          roughness: 0.12,
          transparent: true,
          opacity: 0.72,
          emissive: palette.accent.clone(),
          emissiveIntensity: 0.22,
          depthWrite: false
        })
      : new THREE.MeshPhysicalMaterial({
          color: palette.secondary.clone().lerp(new THREE.Color('#ffffff'), 0.45),
          metalness: 0.05,
          roughness: 0.07,
          transmission: useTransmission ? 0.84 : 0,
          transparent: true,
          opacity: useTransmission ? 1 : 0.68,
          ior: 1.68,
          thickness: 1.6,
          attenuationColor: palette.accent.clone(),
          attenuationDistance: 2.2,
          clearcoat: 1.0,
          clearcoatRoughness: 0.05,
          emissive: palette.accent.clone(),
          emissiveIntensity: 0.18,
          depthWrite: useTransmission
        })
  );

  // 7. Singularity Core & Conduit Emissive Materials
  const heartMat = track(
    new THREE.MeshStandardMaterial({
      color: palette.secondary.clone(),
      emissive: palette.accent.clone(),
      emissiveIntensity: 1.5,
      roughness: 0.2,
      metalness: 0.1
    })
  );

  const veinMat = track(
    new THREE.MeshStandardMaterial({
      color: palette.accent.clone(),
      emissive: palette.accent.clone(),
      emissiveIntensity: 0.7,
      roughness: 0.22,
      metalness: 0.3
    })
  );

  const beamMat = track(
    new THREE.MeshBasicMaterial({
      color: palette.secondary.clone(),
      transparent: true,
      opacity: 0.0,
      blending: palette.isLight ? THREE.NormalBlending : THREE.AdditiveBlending,
      depthWrite: false
    })
  );

  // 8. Dais Observatory Dial Overlay (polygonOffset prevents coplanar Z-fighting)
  const sigilMat = track(
    new THREE.MeshBasicMaterial({
      map: sigilTex,
      transparent: true,
      opacity: 0.38,
      blending: palette.isLight ? THREE.NormalBlending : THREE.AdditiveBlending,
      depthWrite: false,
      polygonOffset: true,
      polygonOffsetFactor: -1,
      polygonOffsetUnits: -1
    })
  );

  // 9. Pointer-Reactive Crystalline Shard Field Material
  const shardMat = track(
    lowCostShader
      ? new THREE.MeshStandardMaterial({
          color: palette.stoneBase.clone().lerp(palette.accent, 0.28),
          roughness: 0.22,
          metalness: 0.75,
          emissive: palette.accent.clone(),
          emissiveIntensity: 0.16
        })
      : new THREE.MeshPhysicalMaterial({
          color: palette.stoneBase.clone().lerp(palette.accent, 0.28),
          roughness: 0.2,
          metalness: 0.75,
          clearcoat: 0.7,
          emissive: palette.accent.clone(),
          emissiveIntensity: 0.16
        })
  );

  // 10. Distant Fractured Spire Archipelago Material
  const spireMat = track(
    new THREE.MeshStandardMaterial({
      color: palette.stoneDark.clone().lerp(palette.stoneBase, 0.45),
      roughness: 0.84,
      metalness: 0.18,
      flatShading: true,
      envMapIntensity: palette.isLight ? 0.3 : 0.7
    })
  );

  // 11. 3D Extruded GEEOOH Monolith Glyph Materials (high silhouette contrast against glowing portal)
  const glyphBodyMat = track(
    lowCostShader
      ? new THREE.MeshStandardMaterial({
          color: palette.isLight ? new THREE.Color('#0f172a') : new THREE.Color('#e2e8f0'),
          metalness: 0.88,
          roughness: 0.18,
          emissive: palette.isLight ? new THREE.Color('#1e293b') : palette.secondary.clone(),
          emissiveIntensity: palette.isLight ? 0.15 : 0.28,
          envMapIntensity: 1.5
        })
      : new THREE.MeshPhysicalMaterial({
          color: palette.isLight ? new THREE.Color('#0f172a') : new THREE.Color('#eef2ff'),
          metalness: 0.92,
          roughness: 0.14,
          clearcoat: 0.85,
          clearcoatRoughness: 0.1,
          emissive: palette.isLight ? new THREE.Color('#1e293b') : palette.secondary.clone(),
          emissiveIntensity: palette.isLight ? 0.12 : 0.25,
          envMapIntensity: 1.6
        })
  );

  const glyphAccentMat = track(
    lowCostShader
      ? new THREE.MeshStandardMaterial({
          color: palette.accent.clone(),
          metalness: 0.75,
          roughness: 0.18,
          emissive: palette.accent.clone(),
          emissiveIntensity: palette.isLight ? 0.45 : 0.95,
          envMapIntensity: 1.4
        })
      : new THREE.MeshPhysicalMaterial({
          color: palette.accent.clone(),
          metalness: 0.82,
          roughness: 0.14,
          clearcoat: 0.9,
          emissive: palette.accent.clone(),
          emissiveIntensity: palette.isLight ? 0.42 : 0.95,
          envMapIntensity: 1.5
        })
  );

  function updatePalette(nextPalette) {
    stoneMat.color.copy(nextPalette.stoneBase);
    stoneMat.envMapIntensity = nextPalette.isLight ? 0.35 : 0.8;
    cliffMat.color.copy(nextPalette.cliffRock);
    cliffMat.envMapIntensity = nextPalette.isLight ? 0.25 : 0.55;
    deepStoneMat.color.copy(nextPalette.stoneDark);
    frameAlloyMat.color.copy(nextPalette.metalFrame);
    trimAlloyMat.color.copy(nextPalette.metalBright);

    crystalMat.color.copy(nextPalette.secondary).lerp(new THREE.Color('#ffffff'), 0.45);
    if (crystalMat.attenuationColor) crystalMat.attenuationColor.copy(nextPalette.accent);
    crystalMat.emissive.copy(nextPalette.accent);

    heartMat.color.copy(nextPalette.secondary);
    heartMat.emissive.copy(nextPalette.accent);

    veinMat.color.copy(nextPalette.accent);
    veinMat.emissive.copy(nextPalette.accent);
    beamMat.color.copy(nextPalette.secondary);
    beamMat.blending = nextPalette.isLight ? THREE.NormalBlending : THREE.AdditiveBlending;

    shardMat.color.copy(nextPalette.stoneBase).lerp(nextPalette.accent, 0.28);
    shardMat.emissive.copy(nextPalette.accent);
    spireMat.color.copy(nextPalette.stoneDark).lerp(nextPalette.stoneBase, 0.45);

    glyphBodyMat.color.set(nextPalette.isLight ? '#0f172a' : '#eef2ff');
    glyphBodyMat.emissive.copy(nextPalette.isLight ? new THREE.Color('#1e293b') : nextPalette.secondary);
    glyphBodyMat.emissiveIntensity = nextPalette.isLight ? 0.12 : 0.26;
    glyphAccentMat.color.copy(nextPalette.accent);
    glyphAccentMat.emissive.copy(nextPalette.accent);
    glyphAccentMat.emissiveIntensity = nextPalette.isLight ? 0.42 : 0.95;

    const nextSigil = createDaisSigilTexture(nextPalette, maxAniso);
    sigilMat.map?.dispose();
    sigilMat.map = nextSigil;
    sigilMat.blending = nextPalette.isLight ? THREE.NormalBlending : THREE.AdditiveBlending;
    sigilMat.needsUpdate = true;
  }

  function dispose() {
    sigilMat.map?.dispose();
    for (let i = 0; i < disposables.length; i++) {
      try {
        disposables[i].dispose();
      } catch (_) {}
    }
    disposables.length = 0;
  }

  return {
    track,
    radialGlowTex,
    stoneMat,
    cliffMat,
    deepStoneMat,
    frameAlloyMat,
    trimAlloyMat,
    crystalMat,
    heartMat,
    veinMat,
    beamMat,
    sigilMat,
    shardMat,
    spireMat,
    glyphBodyMat,
    glyphAccentMat,
    updatePalette,
    dispose
  };
}
