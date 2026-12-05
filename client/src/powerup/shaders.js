import * as THREE from 'three';

/**
 * Procedural Astral Sky Dome Shader (Horizon mist + aurora ribbons + deep starfield).
 * Adapts continuously between Obsidian (dark) and Alabaster (light) themes.
 */
export function createSkyDomeMaterial(palette) {
  return new THREE.ShaderMaterial({
    uniforms: {
      uTime: { value: 0 },
      uEnergy: { value: 0.1 },
      uIsLight: { value: palette.isLight ? 1.0 : 0.0 },
      uVoidColor: { value: palette.voidColor.clone() },
      uHorizonColor: { value: palette.fogColor.clone() },
      uAccent: { value: palette.accent.clone() },
      uSecondary: { value: palette.secondary.clone() }
    },
    vertexShader: `
      varying vec3 vWorldDir;
      void main() {
        vec4 worldPos = modelMatrix * vec4(position, 1.0);
        vWorldDir = normalize(worldPos.xyz);
        gl_Position = projectionMatrix * viewMatrix * worldPos;
      }
    `,
    fragmentShader: `
      uniform float uTime;
      uniform float uEnergy;
      uniform float uIsLight;
      uniform vec3 uVoidColor;
      uniform vec3 uHorizonColor;
      uniform vec3 uAccent;
      uniform vec3 uSecondary;
      varying vec3 vWorldDir;

      float hash21(vec2 p) {
        p = fract(p * vec2(234.34, 435.345));
        p += dot(p, p + 34.23);
        return fract(p.x * p.y);
      }

      float noise2(vec2 p) {
        vec2 i = floor(p);
        vec2 f = fract(p);
        vec2 u = f * f * (3.0 - 2.0 * f);
        float a = hash21(i);
        float b = hash21(i + vec2(1.0, 0.0));
        float c = hash21(i + vec2(0.0, 1.0));
        float d = hash21(i + vec2(1.0, 1.0));
        return mix(mix(a, b, u.x), mix(c, d, u.x), u.y);
      }

      float fbm(vec2 p) {
        float v = 0.0;
        float amp = 0.5;
        for (int i = 0; i < 4; i++) {
          v += amp * noise2(p);
          p = p * 2.05 + vec2(13.1, 7.7);
          amp *= 0.5;
        }
        return v;
      }

      void main() {
        vec3 dir = normalize(vWorldDir);
        float elev = clamp(dir.y, -1.0, 1.0);
        float up = clamp(elev, 0.0, 1.0);

        // Smooth atmospheric horizon band into zenith obsidian/alabaster sky
        vec3 baseSky = mix(uHorizonColor, uVoidColor, smoothstep(0.02, 0.55, up));
        if (elev < 0.0) {
          baseSky = mix(uHorizonColor, uVoidColor * (uIsLight > 0.5 ? 0.92 : 0.6), smoothstep(0.0, -0.35, elev));
        }

        // Celestial azimuth flow for nebula / solar prism veil
        float az = atan(dir.x, -dir.z);
        vec2 nebUv = vec2(az * 1.4, elev * 3.2 - uTime * 0.025);
        float n1 = fbm(nebUv + vec2(uTime * 0.015, 0.0));
        float n2 = fbm(nebUv * 1.9 - vec2(uTime * 0.02, 3.1));

        // Subtle sweeping aurora ribbon concentrated behind the forward horizon (-Z)
        float forwardFocus = smoothstep(-0.2, 0.95, -dir.z);
        float ribbonBand = exp(-pow((elev - 0.16 - (n1 - 0.5) * 0.22) * 5.2, 2.0));
        float ribbonMask = ribbonBand * (0.35 + 0.65 * n2) * (0.45 + 0.55 * forwardFocus);

        vec3 auroraCol = mix(uAccent, uSecondary, smoothstep(0.25, 0.85, n1));
        float auroraStrength = (uIsLight > 0.5 ? 0.22 : 0.34) * (0.65 + uEnergy * 0.95);
        vec3 col = baseSky + auroraCol * ribbonMask * auroraStrength;

        // Soft glowing horizon scattering near the gateway canyon vanishing point
        float horizonGlow = exp(-pow(elev * 6.5, 2.0)) * (0.35 + 0.65 * forwardFocus);
        col += mix(uHorizonColor, uAccent, 0.45) * horizonGlow * (uIsLight > 0.5 ? 0.2 : 0.28) * (0.7 + uEnergy * 0.8);

        // Pinpoint stars in dark mode (or subtle crystalline dust shimmer in light mode)
        if (up > 0.04) {
          vec2 starGrid = vec2(az * 24.0, up * 42.0);
          vec2 cell = floor(starGrid);
          vec2 local = fract(starGrid) - 0.5;
          float rnd = hash21(cell);
          if (rnd > 0.965) {
            float d = length(local);
            float twinkle = 0.55 + 0.45 * sin(uTime * (1.8 + rnd * 3.0) + rnd * 60.0);
            float star = smoothstep(0.28, 0.0, d) * twinkle * smoothstep(0.04, 0.22, up);
            vec3 starTint = mix(vec3(0.95), uSecondary, 0.35);
            col += starTint * star * (uIsLight > 0.5 ? 0.16 : 0.82);
          }
        }

        gl_FragColor = vec4(col, 1.0);
      }
    `,
    side: THREE.BackSide,
    depthWrite: false,
    fog: false
  });
}

/**
 * Custom GLSL Floor Energy Conduit Shader overlay along the canyon causeway & dais.
 * Responds dynamically to pointer proximity on the floor & radial awakening shockwaves.
 */
export function createCanyonEnergyMaterial(palette) {
  return new THREE.ShaderMaterial({
    uniforms: {
      uTime: { value: 0 },
      uEnergy: { value: 0.1 },
      uCharge: { value: 0.0 },
      uShock: { value: 0.0 },
      uIsLight: { value: palette.isLight ? 1.0 : 0.0 },
      uPointerPos: { value: new THREE.Vector3(0, 0, 2) },
      uAccent: { value: palette.accent.clone() },
      uSecondary: { value: palette.secondary.clone() }
    },
    vertexShader: `
      varying vec3 vWorldPos;
      varying vec2 vUv;
      void main() {
        vUv = uv;
        vec4 wp = modelMatrix * vec4(position, 1.0);
        vWorldPos = wp.xyz;
        gl_Position = projectionMatrix * viewMatrix * wp;
      }
    `,
    fragmentShader: `
      uniform float uTime;
      uniform float uEnergy;
      uniform float uCharge;
      uniform float uShock;
      uniform float uIsLight;
      uniform vec3 uPointerPos;
      uniform vec3 uAccent;
      uniform vec3 uSecondary;
      varying vec3 vWorldPos;
      varying vec2 vUv;

      void main() {
        vec2 xz = vWorldPos.xz;
        float distCore = length(xz);

        // Two longitudinal trench rails running along the canyon causeway (X = +/- 1.82 and +/- 2.65)
        float railDist = min(abs(abs(xz.x) - 1.82), abs(abs(xz.x) - 2.65));
        float railMaskZ = smoothstep(-28.0, -14.0, xz.y) * smoothstep(16.0, 7.0, xz.y);
        float railLine = smoothstep(0.085, 0.015, railDist) * railMaskZ;

        // Concentric sanctuary resonance rings beneath the central Artifact
        float ring1 = smoothstep(0.055, 0.01, abs(distCore - 2.55));
        float ring2 = smoothstep(0.055, 0.01, abs(distCore - 4.15));
        float ring3 = smoothstep(0.04, 0.008, abs(distCore - 6.2));

        // Cross chevron ribs along causeway depth
        float ribWave = abs(fract(xz.y * 0.28) - 0.5);
        float chev = smoothstep(0.055, 0.012, ribWave) * smoothstep(3.2, 1.2, abs(xz.x)) * railMaskZ;

        // Flowing energy pulse traveling from foreground & flanks into Artifact & forward Gateway
        float flow = 0.5 + 0.5 * sin(xz.y * 1.15 + uTime * (2.2 + uEnergy * 5.0 + uCharge * 4.0));
        float radialFlow = 0.5 + 0.5 * sin(distCore * 1.8 - uTime * (2.6 + uEnergy * 5.5));

        // Pointer spatial ripple on ground
        float ptrDist = length(xz - uPointerPos.xz);
        float ptrAura = exp(-ptrDist * 0.48) * 0.72;

        // Expanding radial awakening shockwave
        float shockR = uShock * 28.0;
        float shockWave = (uShock > 0.01 && uShock < 0.99)
          ? smoothstep(1.4, 0.0, abs(distCore - shockR)) * (1.0 - uShock) * 1.8
          : 0.0;

        float pattern = max(railLine * (0.35 + 0.65 * flow), max(ring1, max(ring2, ring3 * 0.7)) * (0.45 + 0.55 * radialFlow));
        pattern = max(pattern, chev * 0.35);

        float baseAlpha = pattern * (0.28 + uEnergy * 0.7 + uCharge * 0.45 + ptrAura * 0.55);
        float totalAlpha = clamp(baseAlpha + shockWave * 0.85, 0.0, 0.95);

        // Distance fade cleanly into canyon mist
        totalAlpha *= smoothstep(34.0, 6.0, distCore);
        if (totalAlpha < 0.01) discard;

        vec3 col = mix(uAccent, uSecondary, clamp(flow * 0.55 + ptrAura * 0.45, 0.0, 1.0));
        col *= (uIsLight > 0.5 ? 1.1 : 1.55) + shockWave;

        gl_FragColor = vec4(col, totalAlpha);
      }
    `,
    transparent: true,
    depthWrite: false,
    blending: palette.isLight ? THREE.NormalBlending : THREE.AdditiveBlending,
    polygonOffset: true,
    polygonOffsetFactor: -2,
    polygonOffsetUnits: -2
  });
}

/**
 * Volumetric horizon rift veil inside the distant Gateway Arch.
 * Gives spatial mystery and destination depth ahead along the causeway.
 */
export function createGatewayVeilMaterial(palette) {
  return new THREE.ShaderMaterial({
    uniforms: {
      uTime: { value: 0 },
      uEnergy: { value: 0.1 },
      uWarp: { value: 0.0 },
      uIsLight: { value: palette.isLight ? 1.0 : 0.0 },
      uAccent: { value: palette.accent.clone() },
      uSecondary: { value: palette.secondary.clone() },
      uVoidColor: { value: palette.voidColor.clone() }
    },
    vertexShader: `
      varying vec2 vUv;
      void main() {
        vUv = uv;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }
    `,
    fragmentShader: `
      uniform float uTime;
      uniform float uEnergy;
      uniform float uWarp;
      uniform float uIsLight;
      uniform vec3 uAccent;
      uniform vec3 uSecondary;
      uniform vec3 uVoidColor;
      varying vec2 vUv;

      float hash(vec2 p) {
        return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453);
      }

      float noise(vec2 p) {
        vec2 i = floor(p);
        vec2 f = fract(p);
        vec2 u = f * f * (3.0 - 2.0 * f);
        return mix(
          mix(hash(i), hash(i + vec2(1.0, 0.0)), u.x),
          mix(hash(i + vec2(0.0, 1.0)), hash(i + vec2(1.0, 1.0)), u.x),
          u.y
        );
      }

      void main() {
        vec2 p = vUv * 2.0 - 1.0;
        float r = length(vec2(p.x * 1.1, p.y * 0.85));
        float angle = atan(p.y, p.x);

        float swirl = angle + (1.0 - r) * 3.6 - uTime * (0.8 + uEnergy * 2.2);
        float n = noise(vec2(r * 5.0 - uTime * 1.1, swirl * 2.2));
        float rings = 0.5 + 0.5 * sin(r * 14.0 - uTime * 2.8 + n * 2.5);

        float mask = smoothstep(1.0, 0.22, r);
        float rim = smoothstep(0.35, 0.85, r) * smoothstep(1.02, 0.78, r);

        vec3 base = mix(uVoidColor, uAccent, 0.35 + uEnergy * 0.55);
        vec3 energy = mix(uAccent, uSecondary, rings * 0.65 + n * 0.35);
        vec3 col = mix(base, energy, rim * 0.9 + rings * 0.45 * uEnergy);

        float alpha = mask * (0.18 + uEnergy * 0.72 + rim * 0.28) * (1.0 - smoothstep(0.45, 0.92, uWarp));
        if (uIsLight > 0.5) alpha *= 0.82;

        gl_FragColor = vec4(col, clamp(alpha, 0.0, 0.96));
      }
    `,
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide
  });
}

/**
 * Deep 3D Dimensional Wormhole Plasma Tunnel Shader.
 * Renders multi-layered longitudinal energy streams rushing past the camera
 * during portal_climax and portal_warp fly-through.
 */
export function createWormholeTunnelMaterial(palette) {
  return new THREE.ShaderMaterial({
    uniforms: {
      uTime: { value: 0 },
      uOpen: { value: 0 },
      uWarp: { value: 0 },
      uIsLight: { value: palette.isLight ? 1.0 : 0.0 },
      uAccent: { value: palette.accent.clone() },
      uSecondary: { value: palette.secondary.clone() },
      uVoidColor: { value: palette.voidColor.clone() }
    },
    vertexShader: `
      varying vec2 vUv;
      varying float vDepth;
      void main() {
        vUv = uv;
        vec4 mvPos = modelViewMatrix * vec4(position, 1.0);
        vDepth = -mvPos.z;
        gl_Position = projectionMatrix * mvPos;
      }
    `,
    fragmentShader: `
      uniform float uTime;
      uniform float uOpen;
      uniform float uWarp;
      uniform float uIsLight;
      uniform vec3 uAccent;
      uniform vec3 uSecondary;
      uniform vec3 uVoidColor;
      varying vec2 vUv;
      varying float vDepth;

      float hash(vec2 p) {
        return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453123);
      }

      float noise(vec2 p) {
        vec2 i = floor(p);
        vec2 f = fract(p);
        vec2 u = f * f * (3.0 - 2.0 * f);
        return mix(
          mix(hash(i), hash(i + vec2(1.0, 0.0)), u.x),
          mix(hash(i + vec2(0.0, 1.0)), hash(i + vec2(1.0, 1.0)), u.x),
          u.y
        );
      }

      void main() {
        if (uOpen <= 0.01) discard;

        // vUv.x wraps circumference (0..1), vUv.y runs along tunnel depth (0 far -> 1 mouth)
        float angle = vUv.x * 6.2831853;
        float speed = uTime * (1.8 + uWarp * 4.5);

        // Twisted plasma vortex coordinates
        float twist = angle + (1.0 - vUv.y) * 4.2 - speed * 0.45;
        float streamA = noise(vec2(twist * 2.5, vUv.y * 8.0 + speed * 1.4));
        float streamB = noise(vec2(twist * 5.0 - 1.7, vUv.y * 14.0 + speed * 2.2));

        // Concentric depth rings + longitudinal speed streaks
        float ribWave = 0.5 + 0.5 * sin(vUv.y * 28.0 + speed * 3.8 + streamA * 2.0);
        float streaks = pow(clamp(streamA * 0.55 + streamB * 0.5, 0.0, 1.0), 1.6);

        // Smooth fade at both entrance mouth and deep core throat
        float endFade = smoothstep(0.0, 0.14, vUv.y) * smoothstep(1.0, 0.8, vUv.y);
        float coreBright = smoothstep(0.32, 0.0, vUv.y) * (0.45 + uWarp * 0.9);

        vec3 baseWall = mix(uVoidColor, uAccent, 0.32 + streaks * 0.68);
        vec3 ribbon = mix(uAccent, uSecondary, clamp(streamB * 0.8 + ribWave * 0.35, 0.0, 1.0));
        vec3 col = mix(baseWall, ribbon, clamp(streaks * 0.85 + ribWave * 0.45, 0.0, 1.0));
        col += mix(uSecondary, vec3(1.0), 0.55) * coreBright * (0.65 + uWarp * 0.9);

        float alpha = (0.35 + streaks * 0.5 + ribWave * 0.25) * endFade * uOpen;
        if (uIsLight > 0.5) {
          col = mix(col, vec3(0.98, 0.99, 1.0), uWarp * 0.38);
          alpha *= 0.88;
        }

        gl_FragColor = vec4(col, clamp(alpha, 0.0, 0.96));
      }
    `,
    transparent: true,
    depthWrite: false,
    blending: palette.isLight ? THREE.NormalBlending : THREE.AdditiveBlending,
    side: THREE.BackSide,
    fog: false
  });
}

