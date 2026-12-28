/**
 * src/scene/assets/buildFirTree.ts
 *
 * Stylized French Alps spruce (épicéa), ~12 m tall, rooted at y = 0.
 * Pure three.js: no textures, no external assets.
 *
 * Triangle budget (1,143 per tree):
 *   trunk     36
 *   foliage 1107 = 44 boughs x (14 needles + 10 snow) + 36 core + 15 leader
 *
 * Usage:
 *   const fir = createFirTreeResources();
 *   const trunks = new InstancedMesh(fir.trunkGeometry, fir.trunkMaterial, count);
 *   const foliage = new InstancedMesh(fir.foliageGeometry, fir.foliageMaterial, count);
 *   // Give both meshes the same instance matrices (random Y rotation + 0.8-1.2 scale).
 */
import {
  BufferGeometry,
  Color,
  DoubleSide,
  Float32BufferAttribute,
  FrontSide,
  MathUtils,
  MeshStandardMaterial,
  Vector3,
} from 'three';

export interface FirTreeResources {
  trunkGeometry: BufferGeometry;
  trunkMaterial: MeshStandardMaterial;
  foliageGeometry: BufferGeometry;
  foliageMaterial: MeshStandardMaterial;
  /** Releases all GPU resources. Call once no mesh uses them any more. */
  dispose(): void;
}

// ---------------------------------------------------------------------------
// Art direction
// ---------------------------------------------------------------------------

const TREE_HEIGHT = 12;
const TAU = Math.PI * 2;

const BARK = 0x4a3525;
const SPRUCE_DEEP = new Color(0x1f3b2c);
const SPRUCE_LIGHT = new Color(0x2d503d);
const SNOW = new Color(0xeef4f8);

/** Occluded interior: the deepest green, darkened to fake ambient occlusion. */
const CORE_COLOR = SPRUCE_DEEP.clone().multiplyScalar(0.7);
/** Thin snow at the border of each cap, with a hint of needles showing. */
const SNOW_EDGE = SNOW.clone().lerp(SPRUCE_LIGHT, 0.1);

interface Whorl {
  /** Attachment height on the trunk (m). */
  y: number;
  /** Average bough length (m). */
  length: number;
  /** Number of boughs. */
  count: number;
  /** Vertical offset between alternating boughs (m). */
  stagger: number;
}

const WHORLS: readonly Whorl[] = [
  { y: 2.45, length: 2.75, count: 8, stagger: 0.24 },
  { y: 4.0, length: 2.4, count: 8, stagger: 0.26 },
  { y: 5.5, length: 2.02, count: 7, stagger: 0.25 },
  { y: 6.9, length: 1.65, count: 6, stagger: 0.23 },
  { y: 8.2, length: 1.3, count: 6, stagger: 0.21 },
  { y: 9.35, length: 0.98, count: 5, stagger: 0.18 },
  { y: 10.35, length: 0.68, count: 4, stagger: 0.12 },
];

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

type Random = () => number;

/** Small deterministic PRNG (mulberry32), so every build gives the same tree. */
function createRandom(seed: number): Random {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Random value in [-amount, amount]. */
const jitter = (random: Random, amount: number): number =>
  (random() * 2 - 1) * amount;

/** Needle colour: 0 = deep interior green, 1 = lighter branch tip. */
const needleColor = (t: number): Color =>
  SPRUCE_DEEP.clone().lerp(SPRUCE_LIGHT, MathUtils.clamp(t, 0, 1));

const mix = (a: Vector3, b: Vector3, t: number): Vector3 =>
  new Vector3().lerpVectors(a, b, t);

const raise = (p: Vector3, dy: number): Vector3 =>
  new Vector3(p.x, p.y + dy, p.z);

interface SurfaceStyle {
  /** Side the front face must point to: skyward or away from the trunk. */
  facing: 'up' | 'out';
  /** 0 = faceted normals, 1 = normals of a smooth overall tree volume. */
  softness: number;
  /** Upward tilt of the smooth volume normal. */
  lift: number;
}

const BARK_STYLE: SurfaceStyle = { facing: 'out', softness: 0.55, lift: 0 };
const NEEDLE_STYLE: SurfaceStyle = { facing: 'up', softness: 0.45, lift: 0.75 };
const SNOW_STYLE: SurfaceStyle = { facing: 'up', softness: 0.55, lift: 2.4 };
const CORE_STYLE: SurfaceStyle = { facing: 'out', softness: 0.7, lift: 0.3 };

/**
 * Collects unshared triangles. Separate vertices keep the snow/needle colour
 * border crisp, while blended normals soften the light across facets.
 */
class TriangleBuilder {
  private readonly positions: number[] = [];
  private readonly normals: number[] = [];
  private readonly colors: number[] = [];

  add(
    a: Vector3,
    b: Vector3,
    c: Vector3,
    colorA: Color,
    colorB: Color,
    colorC: Color,
    style: SurfaceStyle,
  ): void {
    const face = new Vector3()
      .subVectors(b, a)
      .cross(new Vector3().subVectors(c, a))
      .normalize();

    const direction =
      style.facing === 'up'
        ? face.y
        : face.x * (a.x + b.x + c.x) + face.z * (a.z + b.z + c.z);

    if (direction >= 0) {
      this.vertex(a, colorA, face, style);
      this.vertex(b, colorB, face, style);
      this.vertex(c, colorC, face, style);
    } else {
      face.negate();
      this.vertex(a, colorA, face, style);
      this.vertex(c, colorC, face, style);
      this.vertex(b, colorB, face, style);
    }
  }

  build(name: string, withColors: boolean): BufferGeometry {
    const geometry = new BufferGeometry();
    geometry.name = name;
    geometry.setAttribute(
      'position',
      new Float32BufferAttribute(this.positions, 3),
    );
    geometry.setAttribute('normal', new Float32BufferAttribute(this.normals, 3));
    if (withColors) {
      geometry.setAttribute('color', new Float32BufferAttribute(this.colors, 3));
    }
    geometry.computeBoundingBox();
    geometry.computeBoundingSphere();
    return geometry;
  }

  private vertex(
    p: Vector3,
    color: Color,
    face: Vector3,
    style: SurfaceStyle,
  ): void {
    const radius = Math.hypot(p.x, p.z);
    const normal = face.clone();
    if (radius > 1e-4) {
      const volume = new Vector3(
        p.x / radius,
        style.lift,
        p.z / radius,
      ).normalize();
      normal.lerp(volume, style.softness).normalize();
    }
    this.positions.push(p.x, p.y, p.z);
    this.normals.push(normal.x, normal.y, normal.z);
    this.colors.push(color.r, color.g, color.b);
  }
}

/** Irregular horizontal ring of points around the trunk axis. */
function createRing(
  y: number,
  radius: number,
  sides: number,
  random: Random,
  irregularity: number,
): Vector3[] {
  return Array.from({ length: sides }, (_, i) => {
    const angle = (i / sides) * TAU;
    const r = radius * (1 + jitter(random, irregularity));
    return new Vector3(Math.cos(angle) * r, y, Math.sin(angle) * r);
  });
}

/** Joins two rings with the same number of points. */
function stitchRings(
  builder: TriangleBuilder,
  lower: Vector3[],
  upper: Vector3[],
  lowerColor: Color,
  upperColor: Color,
  style: SurfaceStyle,
): void {
  const sides = lower.length;
  for (let i = 0; i < sides; i++) {
    const next = (i + 1) % sides;
    const l0 = lower[i] as Vector3;
    const l1 = lower[next] as Vector3;
    const u0 = upper[i] as Vector3;
    const u1 = upper[next] as Vector3;
    builder.add(l0, u0, l1, lowerColor, upperColor, lowerColor, style);
    builder.add(l1, u0, u1, lowerColor, upperColor, upperColor, style);
  }
}

// ---------------------------------------------------------------------------
// Trunk
// ---------------------------------------------------------------------------

function buildTrunkGeometry(random: Random): BufferGeometry {
  const builder = new TriangleBuilder();
  const sides = 6;
  // The trunk stays white here: the bark colour comes from the material.
  const white = new Color(0xffffff);

  const foot = createRing(0, 0.31, sides, random, 0.12);
  const flare = createRing(0.55, 0.215, sides, random, 0.06);
  const middle = createRing(5.5, 0.145, sides, random, 0.05);
  const top = createRing(11, 0.035, sides, random, 0);

  stitchRings(builder, foot, flare, white, white, BARK_STYLE);
  stitchRings(builder, flare, middle, white, white, BARK_STYLE);
  stitchRings(builder, middle, top, white, white, BARK_STYLE);

  return builder.build('fir-trunk', false);
}

// ---------------------------------------------------------------------------
// Foliage
// ---------------------------------------------------------------------------

interface BoughOptions {
  angle: number;
  y: number;
  length: number;
  /** 0 = lowest whorl, 1 = highest whorl. */
  crown: number;
}

/**
 * One drooping bough: a curved central ridge with two pairs of hanging,
 * forward-swept side twigs, topped by a snow cap that follows the same facets.
 *
 *            T1        T2
 *           /  \      /  \
 *      O --      N1 --    N2 --
 *     R0 ------ R1 ------ R2 ---- tip    (mirrored on the other side)
 */
function addBough(
  builder: TriangleBuilder,
  random: Random,
  { angle, y, length, crown }: BoughOptions,
): void {
  const forwardX = Math.cos(angle);
  const forwardZ = Math.sin(angle);

  // Lower boughs are heavier: they sag more, then flick up at the tip.
  const rise = MathUtils.lerp(0.04, 0.12, crown) + jitter(random, 0.03);
  const sag = MathUtils.lerp(0.98, 0.8, crown) + jitter(random, 0.07);
  const flick = MathUtils.lerp(0.42, 0.3, crown) + jitter(random, 0.04);
  const bend = jitter(random, 0.09);
  const roll = jitter(random, 0.12);
  const spread = MathUtils.lerp(1, 1.3, crown) * (1 + jitter(random, 0.1));
  const tone = jitter(random, 0.16);

  /** Point on the bough; `along` and `across` are fractions of its length. */
  const pointAt = (along: number, across: number): Vector3 => {
    const t2 = along * along;
    const reach = 0.05 + along * length;
    const lateral = (across * spread + bend * t2) * length;
    const height =
      (rise * along -
        sag * t2 +
        flick * t2 * t2 -
        Math.abs(across) * 0.42 +
        across * roll) *
      length;
    return new Vector3(
      forwardX * reach - forwardZ * lateral,
      y + height,
      forwardZ * reach + forwardX * lateral,
    );
  };

  const r0 = pointAt(0, 0);
  const r1 = pointAt(0.36, 0);
  const r2 = pointAt(0.7, 0);
  const tip = pointAt(1, 0);

  const colorRoot = needleColor(tone);
  const colorInner = needleColor(0.3 + tone);
  const colorOuter = needleColor(0.6 + tone);
  const colorTip = needleColor(0.95 + tone);

  // Snow ridge is raised and its border sinks just below the needles, which
  // gives a clean outline without floating edges or z-fighting.
  const snowHeight = 0.035 + 0.018 * length;
  const snowSink = -0.012;
  const snowReach = 0.6 + jitter(random, 0.1);
  const snowR1 = raise(r1, snowHeight);
  const snowR2 = raise(r2, snowHeight);
  const snowStart = raise(mix(r0, r1, 0.4 + jitter(random, 0.15)), snowSink);
  const snowEnd = raise(mix(r2, tip, 0.8 + jitter(random, 0.08)), snowSink);

  for (const side of [-1, 1]) {
    const o = pointAt(0.06, side * 0.1);
    const t1 = pointAt(
      0.5 + jitter(random, 0.03),
      side * (0.34 + jitter(random, 0.03)),
    );
    const n1 = pointAt(0.56, side * 0.19);
    const t2 = pointAt(
      0.82 + jitter(random, 0.025),
      side * (0.25 + jitter(random, 0.025)),
    );
    const n2 = pointAt(0.86, side * 0.09);

    // Needles: 7 triangles per side.
    builder.add(r0, o, t1, colorRoot, colorRoot, colorTip, NEEDLE_STYLE);
    builder.add(r0, t1, r1, colorRoot, colorTip, colorInner, NEEDLE_STYLE);
    builder.add(r1, t1, n1, colorInner, colorTip, colorOuter, NEEDLE_STYLE);
    builder.add(r1, n1, r2, colorInner, colorOuter, colorOuter, NEEDLE_STYLE);
    builder.add(n1, t2, r2, colorOuter, colorTip, colorOuter, NEEDLE_STYLE);
    builder.add(r2, t2, n2, colorOuter, colorTip, colorOuter, NEEDLE_STYLE);
    builder.add(r2, n2, tip, colorOuter, colorOuter, colorTip, NEEDLE_STYLE);

    // Snow: 5 triangles per side, scalloped along the twigs.
    const s1 = raise(mix(r1, t1, snowReach), snowSink);
    const s2 = raise(mix(r2, t2, snowReach), snowSink);
    const notch = raise(mix(mix(r1, r2, 0.5), n1, snowReach), snowSink);

    builder.add(snowStart, s1, snowR1, SNOW_EDGE, SNOW_EDGE, SNOW, SNOW_STYLE);
    builder.add(snowR1, s1, notch, SNOW, SNOW_EDGE, SNOW_EDGE, SNOW_STYLE);
    builder.add(snowR1, notch, snowR2, SNOW, SNOW_EDGE, SNOW, SNOW_STYLE);
    builder.add(notch, s2, snowR2, SNOW_EDGE, SNOW_EDGE, SNOW, SNOW_STYLE);
    builder.add(snowR2, s2, snowEnd, SNOW, SNOW_EDGE, SNOW_EDGE, SNOW_STYLE);
  }
}

/** Slim dark volume that hides see-through gaps between the whorls. */
function addCore(builder: TriangleBuilder, random: Random): void {
  const sides = 6;
  const bottom = createRing(2.0, 0.3, sides, random, 0.1);
  const wide = createRing(2.75, 0.8, sides, random, 0.15);
  const middle = createRing(7, 0.46, sides, random, 0.15);
  const top = createRing(11, 0.09, sides, random, 0.1);

  stitchRings(builder, bottom, wide, CORE_COLOR, CORE_COLOR, CORE_STYLE);
  stitchRings(builder, wide, middle, CORE_COLOR, CORE_COLOR, CORE_STYLE);
  stitchRings(builder, middle, top, CORE_COLOR, SPRUCE_DEEP, CORE_STYLE);
}

/** Slender leader shoot with a snowy tip, ending exactly at TREE_HEIGHT. */
function addLeader(builder: TriangleBuilder, random: Random): void {
  const sides = 5;
  const base = createRing(10.6, 0.19, sides, random, 0.25);
  const neck = createRing(11.5, 0.065, sides, random, 0.15);
  const apex = new Vector3(0, TREE_HEIGHT, 0);

  stitchRings(builder, base, neck, SPRUCE_DEEP, SPRUCE_LIGHT, CORE_STYLE);
  for (let i = 0; i < sides; i++) {
    builder.add(
      neck[i] as Vector3,
      apex,
      neck[(i + 1) % sides] as Vector3,
      SNOW_EDGE,
      SNOW,
      SNOW_EDGE,
      CORE_STYLE,
    );
  }
}

function buildFoliageGeometry(random: Random): BufferGeometry {
  const builder = new TriangleBuilder();

  addCore(builder, random);

  WHORLS.forEach((whorl, tier) => {
    const crown = tier / (WHORLS.length - 1);
    const step = TAU / whorl.count;
    // The golden angle keeps boughs of successive whorls from lining up.
    const phase = tier * 2.39996 + jitter(random, 0.2);

    for (let i = 0; i < whorl.count; i++) {
      const alternate = i % 2 === 0 ? 1 : -1;
      addBough(builder, random, {
        angle: phase + i * step + jitter(random, step * 0.14),
        y:
          whorl.y +
          alternate * whorl.stagger +
          jitter(random, whorl.stagger * 0.4),
        // Higher boughs of a whorl are a little shorter, as on a real spruce.
        length:
          whorl.length * (1 - alternate * 0.05 + jitter(random, 0.08)),
        crown,
      });
    }
  });

  addLeader(builder, random);

  return builder.build('fir-foliage', true);
}

// ---------------------------------------------------------------------------
// Public API
// ---------------------------------------------------------------------------

/**
 * Creates the shared geometries and materials of one spruce.
 * Change `seed` to get another variant with the same triangle count.
 */
export function createFirTreeResources(seed = 1786): FirTreeResources {
  const random = createRandom(seed);

  const trunkGeometry = buildTrunkGeometry(random);
  const foliageGeometry = buildFoliageGeometry(random);

  const trunkMaterial = new MeshStandardMaterial({
    name: 'fir-trunk',
    color: BARK,
    roughness: 0.95,
    metalness: 0,
  });

  // Boughs are single-layer surfaces: DoubleSide renders their undersides with
  // flipped normals, so they stay naturally dark for no extra triangles.
  const foliageMaterial = new MeshStandardMaterial({
    name: 'fir-foliage',
    vertexColors: true,
    roughness: 0.9,
    metalness: 0,
    side: DoubleSide,
    shadowSide: FrontSide,
  });

  let disposed = false;

  return {
    trunkGeometry,
    trunkMaterial,
    foliageGeometry,
    foliageMaterial,
    dispose() {
      if (disposed) return;
      disposed = true;
      trunkGeometry.dispose();
      trunkMaterial.dispose();
      foliageGeometry.dispose();
      foliageMaterial.dispose();
    },
  };
}