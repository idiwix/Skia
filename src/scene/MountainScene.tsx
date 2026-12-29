import { Canvas, useFrame, useThree } from '@react-three/fiber';
import { useEffect, useMemo, useRef } from 'react';
import * as THREE from 'three';
import {
  TERRAIN_HALF,
  TERRAIN_SIZE,
  VILLAGE_CENTER_X,
  VILLAGE_CENTER_Z,
  VILLAGE_HALF_D,
  VILLAGE_HALF_W,
  getHeight,
  getTerrainSeed,
} from '../sim/terrain';
import { useUiStore } from '../store/uiStore';
import { AgentsLayer } from './AgentsLayer';
import { BuildController } from './BuildController';
import { InstancedTrees } from './InstancedTrees';
import { PistesAndLifts } from './PistesAndLifts';
import { VillageBuildings } from './VillageBuildings';
import { scenePerf } from './perf';
import {
  createSnowWearTexture,
  sampleTerrainGrid,
  type TerrainGridData,
} from './textures';
import { createOffPisteSnowTextures } from './textures/snowTextures';

const TERRAIN_SEGMENTS = 256;
const WEAR_OVERLAY_SEGMENTS = 192;
const SUN_POSITION = new THREE.Vector3(620, 740, 480);
const FOG_COLOR = '#cfe3f6';

function buildTerrainGeometry(grid: TerrainGridData): THREE.BufferGeometry {
  const res = grid.resolution;
  const side = res + 1;
  const vertCount = side * side;
  const positions = new Float32Array(vertCount * 3);
  const uvs = new Float32Array(vertCount * 2);
  const colors = new Float32Array(vertCount * 3);

  for (let iz = 0; iz <= res; iz++) {
    const v = iz / res;
    const z = -TERRAIN_HALF + v * TERRAIN_SIZE;
    for (let ix = 0; ix <= res; ix++) {
      const u = ix / res;
      const x = -TERRAIN_HALF + u * TERRAIN_SIZE;
      const i = iz * side + ix;

      positions[i * 3] = x;
      positions[i * 3 + 1] = grid.heights[i];
      positions[i * 3 + 2] = z;

      uvs[i * 2] = u;
      uvs[i * 2 + 1] = v;

      // Subtle cool concavity AO + north-slope shade + Alpine scree/granite cliff coloring.
      const ao = grid.ao[i];
      const slope = grid.slopes[i];
      const h = grid.heights[i];
      const nx = grid.normals[i * 3];
      const nz = grid.normals[i * 3 + 2];
      const isVillage = grid.village[i];

      const coolFactor = Math.max(0, 1 - ao) * 0.45;
      const northShade = THREE.MathUtils.smoothstep(-nz, -0.1, 0.7) * 0.08;
      let r = THREE.MathUtils.clamp(ao - coolFactor * 0.12 - northShade * 0.9, 0.74, 1.01);
      let g = THREE.MathUtils.clamp(ao - coolFactor * 0.04 - northShade * 0.4, 0.79, 1.01);
      let b = THREE.MathUtils.clamp(ao + coolFactor * 0.06 + northShade * 0.2, 0.85, 1.03);

      const breakup =
        Math.sin(x * 0.023 + z * 0.019) * 4.5 +
        Math.cos(x * 0.051 - z * 0.043) * 2.5;
      const elevMask = THREE.MathUtils.smoothstep(h, 195, 385);
      const rockStart = THREE.MathUtils.lerp(52, 36, elevMask);
      const adjSlope = slope + breakup * 0.65;
      const sunExpose = THREE.MathUtils.clamp(nx * 0.55 + nz * 0.65, -1, 1);

      const screeMask =
        THREE.MathUtils.smoothstep(adjSlope, rockStart - 16, rockStart + 1) *
        (1 - isVillage * 0.9);
      const cliffMask =
        THREE.MathUtils.smoothstep(
          adjSlope + sunExpose * 4.5,
          rockStart - 1,
          rockStart + 15,
        ) *
        (1 - isVillage * 0.9);

      if (screeMask > 0.005) {
        const sWeight = screeMask * (0.48 + 0.52 * elevMask);
        r = THREE.MathUtils.lerp(r, 0.38, sWeight);
        g = THREE.MathUtils.lerp(g, 0.4, sWeight);
        b = THREE.MathUtils.lerp(b, 0.44, sWeight);
      }
      if (cliffMask > 0.005) {
        r = THREE.MathUtils.lerp(r, 0.16, cliffMask);
        g = THREE.MathUtils.lerp(g, 0.18, cliffMask);
        b = THREE.MathUtils.lerp(b, 0.21, cliffMask);
      }

      colors[i * 3] = r;
      colors[i * 3 + 1] = g;
      colors[i * 3 + 2] = b;
    }
  }

  const indices = new Uint32Array(res * res * 6);
  let ptr = 0;
  for (let iz = 0; iz < res; iz++) {
    for (let ix = 0; ix < res; ix++) {
      const a = iz * side + ix;
      const b = (iz + 1) * side + ix;
      const c = (iz + 1) * side + (ix + 1);
      const d = iz * side + (ix + 1);

      // CCW upward-facing (+Y) winding.
      indices[ptr++] = a;
      indices[ptr++] = b;
      indices[ptr++] = d;

      indices[ptr++] = b;
      indices[ptr++] = c;
      indices[ptr++] = d;
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geo.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
  geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  geo.setIndex(new THREE.BufferAttribute(indices, 1));
  geo.computeVertexNormals();
  return geo;
}

function buildWearOverlayGeometry(segments: number): THREE.BufferGeometry {
  const side = segments + 1;
  const vertCount = side * side;
  const positions = new Float32Array(vertCount * 3);
  const uvs = new Float32Array(vertCount * 2);

  for (let iz = 0; iz <= segments; iz++) {
    const v = iz / segments;
    const z = -TERRAIN_HALF + v * TERRAIN_SIZE;
    for (let ix = 0; ix <= segments; ix++) {
      const u = ix / segments;
      const x = -TERRAIN_HALF + u * TERRAIN_SIZE;
      const i = iz * side + ix;

      positions[i * 3] = x;
      positions[i * 3 + 1] = getHeight(x, z) + 0.25;
      positions[i * 3 + 2] = z;

      uvs[i * 2] = u;
      uvs[i * 2 + 1] = v;
    }
  }

  const indices = new Uint32Array(segments * segments * 6);
  let ptr = 0;
  for (let iz = 0; iz < segments; iz++) {
    for (let ix = 0; ix < segments; ix++) {
      const a = iz * side + ix;
      const b = (iz + 1) * side + ix;
      const c = (iz + 1) * side + (ix + 1);
      const d = iz * side + (ix + 1);

      indices[ptr++] = a;
      indices[ptr++] = b;
      indices[ptr++] = d;

      indices[ptr++] = b;
      indices[ptr++] = c;
      indices[ptr++] = d;
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geo.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
  geo.setIndex(new THREE.BufferAttribute(indices, 1));
  geo.computeVertexNormals();
  return geo;
}

/** Cosmetic outer Alpine mountain range ring so the 1.8km massif sits inside a vast valley. */
function buildHorizonSkirtGeometry(): THREE.BufferGeometry {
  const segs = 112;
  const rings = 6;
  const positions: number[] = [];
  const colors: number[] = [];
  const indices: number[] = [];

  const innerCol = new THREE.Color('#dbe8f5');
  const midRidgeCol = new THREE.Color('#95adc6');
  const rockRidgeCol = new THREE.Color('#5a6b80');
  const valleyCol = new THREE.Color('#c8dcf0');
  const tmp = new THREE.Color();

  const innerHalf = TERRAIN_HALF - 2;

  for (let r = 0; r <= rings; r++) {
    const t = r / rings;
    // Match the 900m square boundary smoothly on ring 0, then expand outward to 3400m.
    const outerRadius = TERRAIN_HALF + t * t * 2500;
    for (let i = 0; i <= segs; i++) {
      const a = (i / segs) * Math.PI * 2;
      const cosA = Math.cos(a);
      const sinA = Math.sin(a);
      const squareScale = 1 / Math.max(Math.abs(cosA), Math.abs(sinA), 1e-4);
      const edgeX = cosA * squareScale * innerHalf;
      const edgeZ = sinA * squareScale * innerHalf;

      const x = THREE.MathUtils.lerp(edgeX, cosA * outerRadius, Math.pow(t, 0.85));
      const z = THREE.MathUtils.lerp(edgeZ, sinA * outerRadius, Math.pow(t, 0.85));

      let y: number;
      if (r === 0) {
        y = getHeight(edgeX, edgeZ) - 1.2;
        tmp.copy(innerCol);
      } else {
        const edgeH = getHeight(edgeX, edgeZ);
        const northBias = THREE.MathUtils.clamp((-sinA + 0.35) / 1.35, 0, 1);
        const wave =
          Math.sin(a * 7 + r * 0.95) * 0.44 +
          Math.cos(a * 13 - r * 1.45) * 0.31 +
          Math.sin(a * 21 + 0.6) * 0.25;
        const distantPeaks =
          (northBias * 380 + 95) * Math.pow(t, 0.9) +
          Math.max(0, wave) * 235 * t;
        y = THREE.MathUtils.lerp(edgeH - 8, 12 + distantPeaks, Math.pow(t, 0.72));

        // South valley opens softly into hazy alpine blue.
        if (sinA > 0.38) {
          const vMask = THREE.MathUtils.smoothstep(sinA, 0.38, 0.92) * t;
          y = THREE.MathUtils.lerp(y, -8 + wave * 32, vMask * 0.78);
          tmp.copy(midRidgeCol).lerp(valleyCol, vMask * 0.82);
        } else {
          const crag = THREE.MathUtils.clamp((y - 210) / 260, 0, 1);
          tmp.copy(midRidgeCol).lerp(rockRidgeCol, crag * 0.62);
          if (y > 380) tmp.lerp(innerCol, THREE.MathUtils.clamp((y - 380) / 160, 0, 0.65));
        }
      }

      positions.push(x, y, z);
      colors.push(tmp.r, tmp.g, tmp.b);
    }
  }

  const stride = segs + 1;
  for (let r = 0; r < rings; r++) {
    for (let i = 0; i < segs; i++) {
      const a = r * stride + i;
      const b = a + stride;
      const c = b + 1;
      const d = a + 1;
      // Upward-facing winding matching right-handed Y-up radial ring.
      indices.push(a, d, b);
      indices.push(d, c, b);
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  return geo;
}

function AlpineSkyDome() {
  const material = useMemo(() => {
    const sunDir = SUN_POSITION.clone().normalize();
    return new THREE.ShaderMaterial({
      side: THREE.BackSide,
      depthWrite: false,
      fog: false,
      uniforms: {
        uSunDir: { value: sunDir },
        uZenith: { value: new THREE.Color('#1d4d8b') },
        uMidSky: { value: new THREE.Color('#5c99d6') },
        uHorizon: { value: new THREE.Color(FOG_COLOR) },
        uSunColor: { value: new THREE.Color('#fff5dd') },
      },
      vertexShader: /* glsl */ `
        varying vec3 vWorldDir;
        void main() {
          vec4 worldPos = modelMatrix * vec4(position, 1.0);
          vWorldDir = normalize(worldPos.xyz);
          gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
        }
      `,
      fragmentShader: /* glsl */ `
        uniform vec3 uSunDir;
        uniform vec3 uZenith;
        uniform vec3 uMidSky;
        uniform vec3 uHorizon;
        uniform vec3 uSunColor;
        varying vec3 vWorldDir;

        void main() {
          vec3 dir = normalize(vWorldDir);
          float h = clamp(dir.y, 0.0, 1.0);

          vec3 col = mix(uHorizon, uMidSky, smoothstep(0.0, 0.34, h));
          col = mix(col, uZenith, smoothstep(0.28, 0.92, h));

          float sunDot = max(dot(dir, normalize(uSunDir)), 0.0);
          float glow = pow(sunDot, 12.0) * 0.24;
          float halo = pow(sunDot, 180.0) * 0.55;
          float disc = smoothstep(0.9991, 0.9997, sunDot) * 1.1;

          col += uSunColor * (glow + halo + disc);

          // Slightly deeper crisp blue below horizon to avoid harsh seam when zooming out.
          if (dir.y < 0.0) {
            col = mix(uHorizon, vec3(0.72, 0.81, 0.9), clamp(-dir.y * 2.5, 0.0, 1.0));
          }

          gl_FragColor = vec4(col, 1.0);
        }
      `,
    });
  }, []);

  useEffect(() => {
    return () => material.dispose();
  }, [material]);

  return (
    <mesh name="alpine-sky-dome" renderOrder={-10}>
      <sphereGeometry args={[4200, 32, 20]} />
      <primitive object={material} attach="material" />
    </mesh>
  );
}

/** Subtle perimeter ribbon highlighting the leveled front de neige plateau when Village tool is active. */
function VillageZoneHighlight() {
  const activeTool = useUiStore((s) => s.activeTool);

  const lineObj = useMemo(() => {
    const pts: THREE.Vector3[] = [];
    const cornerR = 36;
    const hw = VILLAGE_HALF_W - cornerR;
    const hd = VILLAGE_HALF_D - cornerR;
    const corners = [
      { cx: VILLAGE_CENTER_X + hw, cz: VILLAGE_CENTER_Z + hd, a0: 0, a1: Math.PI * 0.5 },
      { cx: VILLAGE_CENTER_X - hw, cz: VILLAGE_CENTER_Z + hd, a0: Math.PI * 0.5, a1: Math.PI },
      { cx: VILLAGE_CENTER_X - hw, cz: VILLAGE_CENTER_Z - hd, a0: Math.PI, a1: Math.PI * 1.5 },
      { cx: VILLAGE_CENTER_X + hw, cz: VILLAGE_CENTER_Z - hd, a0: Math.PI * 1.5, a1: Math.PI * 2 },
    ];

    for (const c of corners) {
      const steps = 8;
      for (let i = 0; i <= steps; i++) {
        const a = THREE.MathUtils.lerp(c.a0, c.a1, i / steps);
        const x = c.cx + Math.cos(a) * cornerR;
        const z = c.cz + Math.sin(a) * cornerR;
        pts.push(new THREE.Vector3(x, getHeight(x, z) + 0.85, z));
      }
    }
    pts.push(pts[0].clone());

    const geo = new THREE.BufferGeometry().setFromPoints(pts);
    const mat = new THREE.LineBasicMaterial({
      color: '#38bdf8',
      transparent: true,
      opacity: 0.9,
      depthTest: true,
    });
    return new THREE.Line(geo, mat);
  }, []);

  useEffect(() => {
    return () => {
      lineObj.geometry.dispose();
      (lineObj.material as THREE.Material).dispose();
    };
  }, [lineObj]);

  if (activeTool !== 'village') return null;

  return <primitive object={lineObj} />;
}

/** Updates mutable scenePerf telemetry strictly inside useFrame with zero React/Zustand updates. */
function PerfMonitor() {
  const { gl } = useThree();
  const emaMsRef = useRef(16.6);

  useFrame((_, rawDelta) => {
    const ms = Math.min(250, Math.max(1, rawDelta * 1000));
    emaMsRef.current = emaMsRef.current * 0.9 + ms * 0.1;
    scenePerf.frameMs = emaMsRef.current;
    scenePerf.fps = 1000 / emaMsRef.current;
    scenePerf.drawCalls = gl.info.render.calls;
    scenePerf.triangles = gl.info.render.triangles;
  });

  return null;
}

function TerrainWorld() {
  const gl = useThree((s) => s.gl);
  const grid = useMemo(() => sampleTerrainGrid(TERRAIN_SEGMENTS), []);
  const terrainGeo = useMemo(() => buildTerrainGeometry(grid), [grid]);
  const offPisteSnow = useMemo(
    () =>
      createOffPisteSnowTextures({
        seed: getTerrainSeed(),
        maxAnisotropy: gl.capabilities.getMaxAnisotropy(),
        repeat: 32,
      }),
    [gl],
  );
  const wearGeo = useMemo(() => buildWearOverlayGeometry(WEAR_OVERLAY_SEGMENTS), []);
  const wearTex = useMemo(() => createSnowWearTexture(), []);
  const skirtGeo = useMemo(() => buildHorizonSkirtGeometry(), []);

  useEffect(() => {
    return () => {
      terrainGeo.dispose();
      offPisteSnow.dispose();
      wearGeo.dispose();
      wearTex.dispose();
      skirtGeo.dispose();
    };
  }, [terrainGeo, offPisteSnow, wearGeo, wearTex, skirtGeo]);

  return (
    <group name="alpine-world">
      <mesh
        name="main-terrain"
        geometry={terrainGeo}
        castShadow
        receiveShadow
      >
        <meshStandardMaterial
          map={offPisteSnow.map}
          bumpMap={offPisteSnow.bumpMap}
          bumpScale={1.25}
          roughnessMap={offPisteSnow.roughnessMap}
          roughness={1.0}
          metalness={0.0}
          vertexColors
        />
      </mesh>

      {/* Dedicated UV overlay mesh reserved for Phase 3 skier wear & Dameuse corduroy */}
      <mesh
        name="snow-wear-overlay"
        geometry={wearGeo}
        receiveShadow
        renderOrder={1}
      >
        <meshStandardMaterial
          map={wearTex}
          transparent
          opacity={1.0}
          depthWrite={false}
          roughness={0.72}
          metalness={0.0}
          polygonOffset
          polygonOffsetFactor={-1}
          polygonOffsetUnits={-1}
        />
      </mesh>

      {/* Distant cosmetic mountain ring */}
      <mesh
        name="horizon-skirt"
        geometry={skirtGeo}
        castShadow={false}
        receiveShadow={false}
      >
        <meshStandardMaterial
          vertexColors
          roughness={0.92}
          metalness={0.0}
        />
      </mesh>

      <VillageZoneHighlight />
    </group>
  );
}

export function MountainScene() {
  return (
    <Canvas
      dpr={[1, 1.75]}
      shadows
      camera={{ position: [560, 560, 1080], fov: 45, near: 2.5, far: 6500 }}
      gl={{
        antialias: true,
        powerPreference: 'high-performance',
        toneMapping: THREE.ACESFilmicToneMapping,
        toneMappingExposure: 1.02,
      }}
    >
      <color attach="background" args={[FOG_COLOR]} />
      <fogExp2 attach="fog" args={[FOG_COLOR, 0.00028]} />

      <AlpineSkyDome />

      {/* Crisp Alpine illumination: hemisphere bounce + single shadow-casting winter sun + cool rim fill */}
      <hemisphereLight args={['#c2e0ff', '#5c728c', 0.85]} />
      <directionalLight
        position={[SUN_POSITION.x, SUN_POSITION.y, SUN_POSITION.z]}
        intensity={2.25}
        color="#fff6e8"
        castShadow
        shadow-mapSize={[2048, 2048]}
        shadow-camera-left={-980}
        shadow-camera-right={980}
        shadow-camera-top={980}
        shadow-camera-bottom={-980}
        shadow-camera-near={120}
        shadow-camera-far={2800}
        shadow-bias={-0.0004}
        shadow-normalBias={0.85}
      />
      <directionalLight
        position={[-580, 360, -440]}
        intensity={0.38}
        color="#9bc2ef"
        castShadow={false}
      />

      <TerrainWorld />
      <InstancedTrees />
      <PistesAndLifts />
      <VillageBuildings />
      <AgentsLayer />
      <BuildController />
      <PerfMonitor />
    </Canvas>
  );
}
