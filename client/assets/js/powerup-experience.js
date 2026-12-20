import * as THREE from 'three';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';
import { readThemeColors } from './themePalette.js';
import { createMaterialLibrary } from './materials.js';
import { createChamberWorld } from './chamberWorld.js';
import { createCoreArtifact } from './coreArtifact.js';
import { createGeeoohSculptureAndTunnel } from './geeoohSculpture.js';

const _lookTarget = new THREE.Vector3(0, 2.05, -2.2);
const _ndc = new THREE.Vector2();
const _floorPlane = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0.18);
const _floorHit = new THREE.Vector3();

const DISCOVERY_FALLBACK_SECONDS = 1.25;

function detectRendererInfo(gl) {
  if (!gl) {
    return { isSoftwareGl: true };
  }
  let rendererStr = '';
  try {
    const ext = gl.getExtension('WEBGL_debug_renderer_info');
    const param = ext ? ext.UNMASKED_RENDERER_WEBGL : gl.RENDERER;
    rendererStr = String(gl.getParameter(param) || '');
  } catch (_) {}

  const isSoftwareGl = /SwiftShader|llvmpipe|softpipe|Software|Basic Render/i.test(rendererStr);
  return { isSoftwareGl };
}

export class PowerUpExperience {
  constructor(hostEl, callbacks = {}) {
    this.hostEl = hostEl;
    this.callbacks = callbacks;
    this.isDisposed = false;
    this.isPulse = false;
    this.frameId = null;
    this.lastTime = 0;
    this.elapsed = 0;
    this.phase = 'dormant'; // 'dormant' | 'awakening' | 'portal_climax' | 'portal_warp' | 'done'
    this.phaseElapsed = 0;
    this.autoTimer = 0;

    // Animated world state scalars (smoothly damped)
    this.state = {
      energy: 0.1,
      charge: 0,
      hoverBoost: 0,
      release: 0,
      shockProgress: 0,
      portalOpen: 0,
      crestReveal: 0,
      warpProgress: 0,
      aspect: 1.5,
      pointerFloorPos: new THREE.Vector3(0, -0.18, 2.2)
    };

    // Spatial exploration, drag-orbit & hold-charge pointer state
    this.pointer = {
      nx: 0,
      ny: 0,
      hoveringCore: false,
      holdingCore: false,
      dragging: false,
      downX: 0,
      downY: 0,
      dragDist: 0,
      baseYaw: 0,
      basePitch: 0,
      yawOffset: 0,
      pitchOffset: 0,
      targetYaw: 0,
      targetPitch: 0,
      zoomOffset: 0,
      targetZoomOffset: 0,
      lastRaycastAt: 0
    };

    this.camPos = { x: 0, y: 5.0, z: 14.8, fov: 50 };
    this.boundHandlers = {};
  }

  init(options = {}) {
    if (!this.hostEl) return false;

    this.isMobile =
      window.innerWidth <= 768 ||
      (window.matchMedia && window.matchMedia('(pointer: coarse)').matches);
    this.isPulse = Boolean(options.pulse);
    this.palette = readThemeColors();

    const width = Math.max(300, this.hostEl.clientWidth || window.innerWidth || 1024);
    const height = Math.max(300, this.hostEl.clientHeight || window.innerHeight || 768);

    // 1. Single-Context Renderer Setup (with conservative WebGL fallback)
    try {
      this.renderer = new THREE.WebGLRenderer({
        antialias: true,
        powerPreference: 'high-performance',
        alpha: false
      });
    } catch (primaryErr) {
      try {
        this.renderer = new THREE.WebGLRenderer({
          antialias: false,
          powerPreference: 'default',
          alpha: false,
          failIfMajorPerformanceCaveat: false
        });
      } catch (err) {
        console.warn('[PowerUp] WebGLRenderer creation failed:', primaryErr, err);
        this.renderer = null;
        return false;
      }
    }

    const gl = this.renderer.getContext();
    if (!gl) {
      return false;
    }
    const { isSoftwareGl } = detectRendererInfo(gl);
    this.isSoftwareGl = isSoftwareGl;

    const maxDpr = this.isSoftwareGl ? 1 : (this.isMobile ? 1.5 : 2);
    this.renderer.setPixelRatio(this.isSoftwareGl ? 1 : Math.min(window.devicePixelRatio || 1, maxDpr));
    this.renderer.setSize(width, height);
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = this.palette.isLight ? 0.96 : 1.14;
    this.renderer.shadowMap.enabled = !this.isSoftwareGl;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    this.renderer.domElement.className = 'powerup-webgl-canvas';
    this.hostEl.innerHTML = '';
    this.hostEl.appendChild(this.renderer.domElement);

    // 2. Scene & Atmospheric Exponential Mist
    this.scene = new THREE.Scene();
    this.scene.background = this.palette.voidColor.clone();
    this.scene.fog = new THREE.FogExp2(this.palette.fogColor.getHex(), this.palette.isLight ? 0.017 : 0.024);

    // 3. Camera Setup (responsive FOV for mobile portrait)
    const aspect = width / height;
    this.baseFov = aspect < 0.85 ? THREE.MathUtils.clamp(50 / Math.max(aspect, 0.68), 56, 72) : 50;
    this.camera = new THREE.PerspectiveCamera(this.baseFov, aspect, 0.1, 180);
    if (this.isPulse) {
      this.camPos = { x: 0, y: 3.1, z: 6.4, fov: this.baseFov };
      this.phase = 'portal_climax';
      this.state.energy = 1;
      this.state.release = 1;
      this.state.portalOpen = 0.85;
      this.state.crestReveal = 0.85;
    } else {
      this.camPos = { x: 0, y: 5.0, z: 14.8, fov: this.baseFov };
      this.phase = 'dormant';
    }
    this.camera.position.set(this.camPos.x, this.camPos.y, this.camPos.z);
    this.camera.lookAt(_lookTarget);

    // 4. Studio Reflection Map, Calibrated Materials, Astral Canyon & 3D GEEOOH Wormhole
    this.mats = createMaterialLibrary(this.renderer, this.scene, this.palette, this.isSoftwareGl, this.isMobile);
    this.world = createChamberWorld(this.scene, this.mats, this.palette, {
      isSoftwareGl: this.isSoftwareGl,
      isMobile: this.isMobile
    });
    this.core = createCoreArtifact(this.scene, this.mats, this.palette, {
      isSoftwareGl: this.isSoftwareGl,
      isMobile: this.isMobile
    });
    this.sculptureAndTunnel = createGeeoohSculptureAndTunnel(this.scene, this.mats, this.palette, {
      isSoftwareGl: this.isSoftwareGl,
      isMobile: this.isMobile
    });

    // 5. Raycaster restricted cleanly to Layer 1 (Artifact hit proxy) + Ground projection raycaster
    this.raycaster = new THREE.Raycaster();
    this.raycaster.layers.set(1);
    this.floorRaycaster = new THREE.Raycaster();

    // 6. Selective Hardware Desktop Bloom Composer
    this.composer = null;
    if (!this.isSoftwareGl && !this.isMobile) {
      try {
        this.composer = new EffectComposer(this.renderer);
        this.composer.addPass(new RenderPass(this.scene, this.camera));
        this.bloomPass = new UnrealBloomPass(
          new THREE.Vector2(width, height),
          this.palette.isLight ? 0.22 : 0.42,
          0.54,
          0.78
        );
        this.composer.addPass(this.bloomPass);
        this.composer.addPass(new OutputPass());
      } catch (err) {
        console.warn('[PowerUp] Bloom composer unavailable, rendering directly:', err);
        this.composer = null;
        this.bloomPass = null;
      }
    }

    if (!this.isSoftwareGl) {
      try {
        this.renderer.compile(this.scene, this.camera);
      } catch (_) {}
    }

    this.attachListeners();
    this.emitState();
    this.lastTime = performance.now();
    this.tick();
    return true;
  }

  attachListeners() {
    const dom = this.renderer.domElement;

    const updateNdcAndFloor = (clientX, clientY) => {
      const rect = dom.getBoundingClientRect();
      if (!rect.width || !rect.height) return;
      _ndc.x = ((clientX - rect.left) / rect.width) * 2 - 1;
      _ndc.y = -((clientY - rect.top) / rect.height) * 2 + 1;
      this.pointer.nx = _ndc.x;
      this.pointer.ny = _ndc.y;

      if (this.camera && this.floorRaycaster) {
        this.floorRaycaster.setFromCamera(_ndc, this.camera);
        if (this.floorRaycaster.ray.intersectPlane(_floorPlane, _floorHit)) {
          _floorHit.x = THREE.MathUtils.clamp(_floorHit.x, -12, 12);
          _floorHit.z = THREE.MathUtils.clamp(_floorHit.z, -24, 14);
          this.state.pointerFloorPos.copy(_floorHit);
        }
      }
    };

    const runCoreHitTest = () => {
      if (this.phase !== 'dormant') {
        this.pointer.hoveringCore = false;
        dom.style.cursor = 'default';
        return false;
      }
      this.raycaster.setFromCamera(_ndc, this.camera);
      const hits = this.raycaster.intersectObject(this.core.hitTarget, false);
      const hit = hits.length > 0;
      this.pointer.hoveringCore = hit;
      dom.style.cursor = hit
        ? (this.pointer.holdingCore ? 'progress' : 'pointer')
        : (this.pointer.dragging ? 'grabbing' : 'grab');
      return hit;
    };

    this.boundHandlers.onPointerDown = (e) => {
      updateNdcAndFloor(e.clientX, e.clientY);
      const hitCore = runCoreHitTest();
      this.pointer.downX = e.clientX;
      this.pointer.downY = e.clientY;
      this.pointer.dragDist = 0;

      if (hitCore && this.phase === 'dormant') {
        this.pointer.holdingCore = true;
        this.pointer.dragging = false;
        dom.style.cursor = 'progress';
      } else {
        this.pointer.dragging = true;
        this.pointer.holdingCore = false;
        this.pointer.baseYaw = this.pointer.targetYaw;
        this.pointer.basePitch = this.pointer.targetPitch;
        dom.style.cursor = 'grabbing';
      }
    };

    this.boundHandlers.onPointerMove = (e) => {
      updateNdcAndFloor(e.clientX, e.clientY);

      if (this.pointer.holdingCore) {
        this.pointer.dragDist = Math.hypot(e.clientX - this.pointer.downX, e.clientY - this.pointer.downY);
        if (this.pointer.dragDist > 28) {
          // User transitioned from touching core into an orbit drag
          this.pointer.holdingCore = false;
          this.pointer.dragging = true;
          this.pointer.baseYaw = this.pointer.targetYaw;
          this.pointer.basePitch = this.pointer.targetPitch;
          this.pointer.downX = e.clientX;
          this.pointer.downY = e.clientY;
        }
        return;
      }

      if (this.pointer.dragging) {
        const dx = e.clientX - this.pointer.downX;
        const dy = e.clientY - this.pointer.downY;
        this.pointer.dragDist = Math.hypot(dx, dy);
        this.pointer.targetYaw = THREE.MathUtils.clamp(this.pointer.baseYaw + dx * -0.0032, -0.68, 0.68);
        this.pointer.targetPitch = THREE.MathUtils.clamp(this.pointer.basePitch + dy * 0.0022, -0.22, 0.36);
        return;
      }

      // Gentle free-hover spatial parallax
      this.pointer.targetYaw = THREE.MathUtils.clamp(this.pointer.nx * 0.28, -0.35, 0.35);
      this.pointer.targetPitch = THREE.MathUtils.clamp(this.pointer.ny * 0.14, -0.15, 0.22);

      const now = performance.now();
      if (now - this.pointer.lastRaycastAt > 34) {
        this.pointer.lastRaycastAt = now;
        runCoreHitTest();
      }
    };

    this.boundHandlers.onPointerUp = (e) => {
      updateNdcAndFloor(e.clientX, e.clientY);
      const wasHolding = this.pointer.holdingCore;
      const wasQuickTap = this.pointer.dragDist < 12;

      this.pointer.holdingCore = false;
      this.pointer.dragging = false;

      if (this.phase === 'dormant') {
        const hit = runCoreHitTest();
        if (wasHolding || (wasQuickTap && (hit || Math.hypot(this.pointer.nx, this.pointer.ny) < 0.28))) {
          this.triggerAwaken(false);
        }
      }
    };

    this.boundHandlers.onWheel = (e) => {
      if (this.phase !== 'dormant') return;
      this.pointer.targetZoomOffset = THREE.MathUtils.clamp(
        this.pointer.targetZoomOffset + Math.sign(e.deltaY) * 0.65,
        -2.6,
        3.2
      );
    };

    this.boundHandlers.onResize = () => {
      if (this.isDisposed || !this.renderer || !this.camera) return;
      const w = Math.max(300, this.hostEl.clientWidth || window.innerWidth);
      const h = Math.max(300, this.hostEl.clientHeight || window.innerHeight);
      const aspect = w / h;
      this.baseFov = aspect < 0.85 ? THREE.MathUtils.clamp(50 / Math.max(aspect, 0.68), 56, 72) : 50;
      this.camera.aspect = aspect;
      this.camera.updateProjectionMatrix();
      this.renderer.setSize(w, h);
      if (this.composer) {
        this.composer.setSize(w, h);
      }
    };

    this.boundHandlers.onThemeChange = () => {
      if (this.isDisposed) return;
      this.palette = readThemeColors();
      this.scene.background.copy(this.palette.voidColor);
      this.scene.fog.color.copy(this.palette.fogColor);
      this.scene.fog.density = this.palette.isLight ? 0.017 : 0.024;
      this.renderer.toneMappingExposure = this.palette.isLight ? 0.96 : 1.14;
      if (this.bloomPass) {
        this.bloomPass.strength = this.palette.isLight ? 0.22 : 0.42;
      }
      this.mats.updatePalette(this.palette);
      this.world.updatePalette(this.palette);
      this.core.updatePalette(this.palette);
      if (this.sculptureAndTunnel) {
        this.sculptureAndTunnel.updatePalette(this.palette);
      }
    };

    this.boundHandlers.onContextLost = (e) => {
      if (e && typeof e.preventDefault === 'function') e.preventDefault();
      console.warn('[PowerUp] WebGL context lost, falling back cleanly');
      const cb = this.callbacks && this.callbacks.onError;
      this.dispose();
      if (typeof cb === 'function') cb(new Error('webglcontextlost'));
    };

    dom.addEventListener('webglcontextlost', this.boundHandlers.onContextLost, false);
    dom.addEventListener('pointerdown', this.boundHandlers.onPointerDown, { passive: true });
    dom.addEventListener('wheel', this.boundHandlers.onWheel, { passive: true });
    window.addEventListener('pointermove', this.boundHandlers.onPointerMove, { passive: true });
    window.addEventListener('pointerup', this.boundHandlers.onPointerUp, { passive: true });
    window.addEventListener('resize', this.boundHandlers.onResize, { passive: true });
    window.addEventListener('theme-change', this.boundHandlers.onThemeChange);
    window.addEventListener('accent-change', this.boundHandlers.onThemeChange);
  }

  triggerAwaken(isAuto = false) {
    if (this.phase !== 'dormant' || this.isDisposed) return;
    this.phase = 'awakening';
    this.phaseElapsed = 0;
    this.pointer.hoveringCore = false;
    this.pointer.holdingCore = false;
    this.pointer.dragging = false;
    if (this.renderer?.domElement) {
      this.renderer.domElement.style.cursor = 'default';
    }
    this.emitState({ autoTriggered: isAuto });
  }

  emitState(extra = {}) {
    if (typeof this.callbacks.onStateChange === 'function') {
      this.callbacks.onStateChange({
        phase: this.phase,
        energy: this.state.energy,
        charge: this.state.charge,
        hoveringCore: this.pointer.hoveringCore,
        holdingCore: this.pointer.holdingCore,
        autoCharge: this.phase === 'dormant' ? Math.min(1, this.autoTimer / DISCOVERY_FALLBACK_SECONDS) : 1,
        ...extra
      });
    }
  }

  advanceSimulation(realDt) {
    const rotDt = Math.min(0.14, realDt);
    const phaseDt = Math.min(0.15, realDt);
    this.elapsed += phaseDt;
    this.phaseElapsed += phaseDt;

    // Frame-rate independent damping
    this.pointer.yawOffset = THREE.MathUtils.damp(this.pointer.yawOffset, this.pointer.targetYaw, 4.2, phaseDt);
    this.pointer.pitchOffset = THREE.MathUtils.damp(this.pointer.pitchOffset, this.pointer.targetPitch, 4.2, phaseDt);
    this.pointer.zoomOffset = THREE.MathUtils.damp(this.pointer.zoomOffset, this.pointer.targetZoomOffset, 4.8, phaseDt);

    const prevHover = this.state.hoverBoost;
    this.state.hoverBoost = THREE.MathUtils.damp(
      this.state.hoverBoost,
      this.pointer.hoveringCore && this.phase === 'dormant' ? 1 : 0,
      6.5,
      phaseDt
    );

    if (this.phase === 'dormant' && this.pointer.holdingCore) {
      this.state.charge = Math.min(1, this.state.charge + phaseDt * 1.35);
      if (this.state.charge >= 1) {
        this.triggerAwaken(false);
      }
    } else if (this.phase === 'dormant') {
      this.state.charge = THREE.MathUtils.damp(this.state.charge, 0, 5.0, phaseDt);
    }

    if (Math.abs(prevHover - this.state.hoverBoost) > 0.05) {
      this.emitState();
    }

    // Responsive camera framing for desktop & portrait mobile
    const aspect = this.camera ? this.camera.aspect : 1.5;
    const distScale = aspect < 0.72 ? 1.24 : (this.baseFov > 55 ? 1.14 : 1.0);

    let targetCamX = Math.sin(this.pointer.yawOffset) * 8.6;
    let targetCamY = 2.85 + this.pointer.pitchOffset * 3.8;
    let targetCamZ = (8.8 + this.pointer.zoomOffset) * distScale;
    let targetFov = this.baseFov;

    if (this.phase === 'dormant') {
      this.autoTimer += phaseDt;
      const ambientCharge = Math.min(0.28, (this.autoTimer / DISCOVERY_FALLBACK_SECONDS) * 0.28);
      this.state.energy = THREE.MathUtils.damp(
        this.state.energy,
        0.1 + ambientCharge + (this.pointer.hoveringCore ? 0.14 : 0) + this.state.charge * 0.45,
        3.2,
        phaseDt
      );

      // Smooth entrance sweep over the first ~1.25s along the overlook causeway
      const introSweep = Math.max(0, 1 - this.elapsed / 1.25);
      targetCamZ += introSweep * 4.2;
      targetCamY += introSweep * 1.45;

      if (this.autoTimer >= DISCOVERY_FALLBACK_SECONDS) {
        this.triggerAwaken(true);
      }
    } else if (this.phase === 'awakening') {
      const p = Math.min(1, this.phaseElapsed / 0.9);
      this.state.energy = THREE.MathUtils.damp(this.state.energy, 1.0, 7.5, phaseDt);
      this.state.release = THREE.MathUtils.damp(this.state.release, 1.0, 7.5, phaseDt);
      this.state.charge = THREE.MathUtils.damp(this.state.charge, 1.0, 8.0, phaseDt);
      this.state.shockProgress = p;
      if (p > 0.32) {
        this.state.portalOpen = THREE.MathUtils.damp(this.state.portalOpen, 0.45, 5.2, phaseDt);
      }
      targetCamX = Math.sin(this.pointer.yawOffset * 0.5) * 3.2;
      targetCamY = 2.85;
      targetCamZ = 8.0 * distScale;

      if (p >= 1) {
        this.phase = 'portal_climax';
        this.phaseElapsed = 0;
        this.emitState();
      }
    } else if (this.phase === 'portal_climax') {
      const climaxDuration = this.isPulse ? 0.85 : 1.55;
      const p = Math.min(1, this.phaseElapsed / climaxDuration);
      this.state.energy = 1.0;
      this.state.release = THREE.MathUtils.damp(this.state.release, 1.0, 5.0, phaseDt);
      this.state.portalOpen = THREE.MathUtils.damp(this.state.portalOpen, 1.0, 4.5, phaseDt);
      this.state.crestReveal = THREE.MathUtils.damp(
        this.state.crestReveal,
        Math.min(1, p * 1.35),
        this.isPulse ? 8.0 : 5.4,
        phaseDt
      );

      targetCamX = Math.sin(this.pointer.yawOffset * 0.25) * 0.95;
      targetCamY = 3.25;
      targetCamZ = THREE.MathUtils.lerp(8.0 * distScale, 6.2 * distScale, p);
      targetFov = this.baseFov + p * 4.5;

      if (p >= 1) {
        this.phase = 'portal_warp';
        this.phaseElapsed = 0;
        this.emitState();
      }
    } else if (this.phase === 'portal_warp') {
      const warpDuration = this.isPulse ? 0.65 : 0.85;
      const p = Math.min(1, this.phaseElapsed / warpDuration);
      const eased = p * p * (3 - 2 * p);
      this.state.portalOpen = 1.0;
      this.state.crestReveal = 1.0;
      this.state.warpProgress = eased;

      targetCamX = 0;
      targetCamY = THREE.MathUtils.lerp(3.25, 4.85, eased);
      targetCamZ = THREE.MathUtils.lerp(6.2 * distScale, -26.5, eased);
      targetFov = THREE.MathUtils.lerp(this.baseFov + 4.5, this.baseFov + 30, eased);

      if (typeof this.callbacks.onWarpProgress === 'function') {
        this.callbacks.onWarpProgress(eased);
      }

      if (p >= 1) {
        this.phase = 'done';
        if (typeof this.callbacks.onComplete === 'function') {
          this.callbacks.onComplete();
        }
        return;
      }
    }

    const camSpeed = this.phase === 'portal_warp' ? 9.5 : 3.4;
    this.camPos.x = THREE.MathUtils.damp(this.camPos.x, targetCamX, camSpeed, phaseDt);
    this.camPos.y = THREE.MathUtils.damp(this.camPos.y, targetCamY, camSpeed, phaseDt);
    this.camPos.z = THREE.MathUtils.damp(this.camPos.z, targetCamZ, camSpeed, phaseDt);
    this.camPos.fov = THREE.MathUtils.damp(this.camPos.fov, targetFov, camSpeed, phaseDt);

    this.camera.position.set(this.camPos.x, this.camPos.y, this.camPos.z);
    if (Math.abs(this.camera.fov - this.camPos.fov) > 0.05) {
      this.camera.fov = this.camPos.fov;
      this.camera.updateProjectionMatrix();
    }
    const lookClimaxBlend = Math.min(1, this.state.crestReveal * 0.85 + this.state.warpProgress);
    _lookTarget.y = THREE.MathUtils.lerp(2.05, 3.65, lookClimaxBlend) + this.state.warpProgress * 1.25;
    _lookTarget.z = THREE.MathUtils.lerp(-2.2, -9.5, lookClimaxBlend) - this.state.warpProgress * 40.0;
    this.camera.lookAt(_lookTarget);

    this.state.aspect = aspect;
    this.world.update(this.elapsed, rotDt, this.state);
    this.core.update(this.elapsed, rotDt, this.state);
    if (this.sculptureAndTunnel) {
      this.sculptureAndTunnel.update(this.elapsed, rotDt, this.state);
    }
  }

  renderFrame() {
    if (this.composer && !this.isSoftwareGl) {
      try {
        this.composer.render();
        return;
      } catch (err) {
        console.warn('[PowerUp] Bloom composer render failed, switching to direct renderer:', err);
        try {
          this.composer.dispose();
        } catch (_) {}
        this.composer = null;
        this.bloomPass = null;
      }
    }
    this.renderer.render(this.scene, this.camera);
  }

  afterDraw(cb) {
    const gl = this.renderer.getContext();
    if (!gl || typeof gl.fenceSync !== 'function') {
      this.frameId = window.setTimeout(cb, 80);
      return;
    }
    const sync = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0);
    gl.flush();
    const poll = () => {
      if (this.isDisposed) {
        if (sync) gl.deleteSync(sync);
        return;
      }
      const state = sync && gl.getSyncParameter(sync, gl.SYNC_STATUS);
      if (state === gl.UNSIGNALED) {
        this.frameId = window.setTimeout(poll, 5);
      } else {
        if (sync) gl.deleteSync(sync);
        this.frameId = window.setTimeout(cb, 80);
      }
    };
    this.frameId = window.setTimeout(poll, 5);
  }

  tick = () => {
    if (this.isDisposed || this.phase === 'done') return;

    try {
      const now = performance.now();
      const realDt = Math.max(0.001, (now - this.lastTime) * 0.001);
      this.lastTime = now;

      this.advanceSimulation(realDt);
      if (this.isDisposed || this.phase === 'done') return;

      this.renderFrame();

      if (this.isSoftwareGl) {
        this.afterDraw(this.tick);
      } else {
        this.frameId = requestAnimationFrame(this.tick);
      }
    } catch (err) {
      console.warn('[PowerUp] Runtime frame error:', err);
      const cb = this.callbacks && this.callbacks.onError;
      this.dispose();
      if (typeof cb === 'function') cb(err);
    }
  };

  dispose() {
    if (this.isDisposed) return;
    this.isDisposed = true;
    this.phase = 'done';

    if (this.frameId) {
      cancelAnimationFrame(this.frameId);
      clearTimeout(this.frameId);
      this.frameId = null;
    }

    const dom = this.renderer?.domElement;
    if (dom) {
      if (this.boundHandlers.onContextLost) dom.removeEventListener('webglcontextlost', this.boundHandlers.onContextLost);
      if (this.boundHandlers.onPointerDown) dom.removeEventListener('pointerdown', this.boundHandlers.onPointerDown);
      if (this.boundHandlers.onWheel) dom.removeEventListener('wheel', this.boundHandlers.onWheel);
    }
    if (this.boundHandlers.onPointerMove) {
      window.removeEventListener('pointermove', this.boundHandlers.onPointerMove);
    }
    if (this.boundHandlers.onPointerUp) {
      window.removeEventListener('pointerup', this.boundHandlers.onPointerUp);
    }
    if (this.boundHandlers.onResize) {
      window.removeEventListener('resize', this.boundHandlers.onResize);
    }
    if (this.boundHandlers.onThemeChange) {
      window.removeEventListener('theme-change', this.boundHandlers.onThemeChange);
      window.removeEventListener('accent-change', this.boundHandlers.onThemeChange);
    }

    if (this.composer) {
      try {
        this.composer.dispose();
      } catch (_) {}
      this.composer = null;
    }

    if (this.mats) {
      this.mats.dispose();
      this.mats = null;
    }

    if (this.renderer) {
      try {
        this.renderer.dispose();
      } catch (_) {}
      if (dom && dom.parentNode) {
        dom.parentNode.removeChild(dom);
      }
      this.renderer = null;
    }

    this.scene = null;
    this.camera = null;
  }
}
