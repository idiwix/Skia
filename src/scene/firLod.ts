import {
  BufferGeometry,
  Color,
  Float32BufferAttribute,
  MeshStandardMaterial,
  Vector3,
} from 'three';

export interface FirLodResources {
  geometry: BufferGeometry;
  material: MeshStandardMaterial;
  triangleCount: number;
  dispose: () => void;
}

const TREE_HEIGHT = 12;
const TAU = Math.PI * 2;

const BARK = new Color(0x4a3525);
const SPRUCE_DEEP = new Color(0x1f3b2c);
const SPRUCE_LIGHT = new Color(0x2d503d);
const SNOW = new Color(0xeef4f8);
const SNOW_EDGE = SNOW.clone().lerp(SPRUCE_LIGHT, 0.14);
const SKIRT_DARK = SPRUCE_DEEP.clone().multiplyScalar(0.76);

type FacingMode = 'up' | 'down' | 'out';

class LodGeometryBuilder {
  private readonly positions: number[] = [];
  private readonly normals: number[] = [];
  private readonly colors: number[] = [];

  addTri(
    a: Vector3,
    b: Vector3,
    c: Vector3,
    colA: Color,
    colB: Color,
    colC: Color,
    facing: FacingMode,
    softness = 0.45,
    lift = 0.65,
  ): void {
    const face = new Vector3()
      .subVectors(b, a)
      .cross(new Vector3().subVectors(c, a))
      .normalize();

    let dir: number;
    if (facing === 'up') {
      dir = face.y;
    } else if (facing === 'down') {
      dir = -face.y;
    } else {
      dir = face.x * (a.x + b.x + c.x) + face.z * (a.z + b.z + c.z);
    }

    if (dir >= 0) {
      this.pushVert(a, colA, face, softness, lift);
      this.pushVert(b, colB, face, softness, lift);
      this.pushVert(c, colC, face, softness, lift);
    } else {
      face.negate();
      this.pushVert(a, colA, face, softness, lift);
      this.pushVert(c, colC, face, softness, lift);
      this.pushVert(b, colB, face, softness, lift);
    }
  }

  private pushVert(
    p: Vector3,
    col: Color,
    face: Vector3,
    softness: number,
    lift: number,
  ): void {
    const r = Math.hypot(p.x, p.z);
    const n = face.clone();
    if (r > 1e-4 && softness > 0) {
      const vol = new Vector3(p.x / r, lift, p.z / r).normalize();
      n.lerp(vol, softness).normalize();
    }
    this.positions.push(p.x, p.y, p.z);
    this.normals.push(n.x, n.y, n.z);
    this.colors.push(col.r, col.g, col.b);
  }

  build(name: string): { geometry: BufferGeometry; triangleCount: number } {
    const geo = new BufferGeometry();
    geo.name = name;
    geo.setAttribute(
      'position',
      new Float32BufferAttribute(this.positions, 3),
    );
    geo.setAttribute('normal', new Float32BufferAttribute(this.normals, 3));
    geo.setAttribute('color', new Float32BufferAttribute(this.colors, 3));
    geo.computeBoundingBox();
    geo.computeBoundingSphere();
    return { geometry: geo, triangleCount: this.positions.length / 9 };
  }
}

function makeRing(
  sides: number,
  y: number,
  radius: number,
  phase = 0,
): Vector3[] {
  const pts: Vector3[] = [];
  for (let i = 0; i < sides; i++) {
    const a = phase + (i / sides) * TAU;
    pts.push(new Vector3(Math.cos(a) * radius, y, Math.sin(a) * radius));
  }
  return pts;
}

/**
 * Mid-range (180-450 m) fir tree LOD (~154 tris):
 * 5-sided tapered trunk (10 tris) + 3 stacked 12-point scalloped bough tiers (144 tris).
 */
export function createMidFirLodResources(): FirLodResources {
  const builder = new LodGeometryBuilder();

  // 5-sided tapered trunk (y = 0..3.6, 10 tris)
  const trunkSides = 5;
  const tBot = makeRing(trunkSides, 0, 0.3);
  const tTop = makeRing(trunkSides, 3.6, 0.13);
  for (let i = 0; i < trunkSides; i++) {
    const next = (i + 1) % trunkSides;
    builder.addTri(
      tBot[i],
      tTop[i],
      tBot[next],
      BARK,
      BARK,
      BARK,
      'out',
      0.55,
      0,
    );
    builder.addTri(
      tBot[next],
      tTop[i],
      tTop[next],
      BARK,
      BARK,
      BARK,
      'out',
      0.55,
      0,
    );
  }

  // 3 stacked 12-point scalloped fir tiers (6 outer drooping tips + 6 inner notches)
  const tiers = [
    {
      yTip: 1.9,
      yNotch: 2.45,
      ySnow: 4.35,
      yApex: 6.2,
      rOuter: 2.85,
      rNotch: 1.72,
      rSnowOuter: 1.38,
      rSnowNotch: 0.94,
      phase: 0.0,
    },
    {
      yTip: 5.0,
      yNotch: 5.45,
      ySnow: 7.35,
      yApex: 9.2,
      rOuter: 2.12,
      rNotch: 1.28,
      rSnowOuter: 1.02,
      rSnowNotch: 0.68,
      phase: 0.52,
    },
    {
      yTip: 8.0,
      yNotch: 8.35,
      ySnow: 10.15,
      yApex: TREE_HEIGHT,
      rOuter: 1.34,
      rNotch: 0.8,
      rSnowOuter: 0.62,
      rSnowNotch: 0.42,
      phase: 1.04,
    },
  ];

  const rimPoints = 12;
  for (const tier of tiers) {
    const rim: Vector3[] = [];
    const rimCols: Color[] = [];
    const snowRing: Vector3[] = [];
    const snowCols: Color[] = [];

    for (let i = 0; i < rimPoints; i++) {
      const isTip = i % 2 === 0;
      const a = tier.phase + (i / rimPoints) * TAU;
      const cosA = Math.cos(a);
      const sinA = Math.sin(a);
      const r = isTip ? tier.rOuter : tier.rNotch;
      const y = isTip ? tier.yTip : tier.yNotch;
      rim.push(new Vector3(cosA * r, y, sinA * r));
      rimCols.push(isTip ? SPRUCE_LIGHT : SPRUCE_DEEP);

      const sr = isTip ? tier.rSnowOuter : tier.rSnowNotch;
      const sy = isTip ? tier.ySnow - 0.14 : tier.ySnow + 0.06;
      snowRing.push(new Vector3(cosA * sr, sy, sinA * sr));
      snowCols.push(isTip ? SNOW_EDGE : SPRUCE_LIGHT);
    }

    const skirtHub = new Vector3(0, tier.yTip + 0.72, 0);
    const apex = new Vector3(0, tier.yApex, 0);

    for (let i = 0; i < rimPoints; i++) {
      const next = (i + 1) % rimPoints;
      // Dark occluded underside skirt (12 tris)
      builder.addTri(
        rim[i],
        skirtHub,
        rim[next],
        SKIRT_DARK,
        SKIRT_DARK,
        SKIRT_DARK,
        'down',
        0.2,
        -0.5,
      );
      // Scalloped spruce slope to snow border (24 tris)
      builder.addTri(
        rim[i],
        snowRing[i],
        rim[next],
        rimCols[i],
        snowCols[i],
        rimCols[next],
        'up',
        0.45,
        0.75,
      );
      builder.addTri(
        rim[next],
        snowRing[i],
        snowRing[next],
        rimCols[next],
        snowCols[i],
        snowCols[next],
        'up',
        0.45,
        0.75,
      );
      // Bright snow cap cone (12 tris)
      builder.addTri(
        snowRing[i],
        apex,
        snowRing[next],
        SNOW,
        SNOW,
        SNOW,
        'up',
        0.55,
        1.6,
      );
    }
  }

  const { geometry, triangleCount } = builder.build('fir-mid-lod');
  const material = new MeshStandardMaterial({
    name: 'fir-mid-lod',
    vertexColors: true,
    roughness: 0.9,
    metalness: 0,
  });

  let disposed = false;
  return {
    geometry,
    material,
    triangleCount,
    dispose: () => {
      if (disposed) return;
      disposed = true;
      geometry.dispose();
      material.dispose();
    },
  };
}

/**
 * Far-range (450-2100 m) fir tree LOD (22 tris):
 * 4-sided trunk stub (4 tris) + 6-sided lower frustum (12 tris) + 6-sided snowy cone (6 tris).
 */
export function createFarFirLodResources(): FirLodResources {
  const builder = new LodGeometryBuilder();

  // 4-sided trunk stub (y = 0..2.5, 4 tris)
  const trunkBase = makeRing(4, 0, 0.34, Math.PI * 0.25);
  const trunkTip = new Vector3(0, 2.5, 0);
  for (let i = 0; i < 4; i++) {
    const next = (i + 1) % 4;
    builder.addTri(
      trunkBase[i],
      trunkTip,
      trunkBase[next],
      BARK,
      BARK,
      BARK,
      'out',
      0.5,
      0,
    );
  }

  // 6-sided lower green/snow frustum (y = 1.8..7.2, 12 tris)
  const sides = 6;
  const lowBot = makeRing(sides, 1.8, 2.65);
  const lowTop = makeRing(sides, 7.2, 1.15);
  for (let i = 0; i < sides; i++) {
    const next = (i + 1) % sides;
    builder.addTri(
      lowBot[i],
      lowTop[i],
      lowBot[next],
      SPRUCE_DEEP,
      SNOW_EDGE,
      SPRUCE_DEEP,
      'out',
      0.55,
      0.6,
    );
    builder.addTri(
      lowBot[next],
      lowTop[i],
      lowTop[next],
      SPRUCE_DEEP,
      SNOW_EDGE,
      SNOW_EDGE,
      'out',
      0.55,
      0.6,
    );
  }

  // 6-sided upper snow-tipped cone (y = 6.4..12.0, 6 tris)
  const upBase = makeRing(sides, 6.4, 1.68, Math.PI / 6);
  const apex = new Vector3(0, TREE_HEIGHT, 0);
  for (let i = 0; i < sides; i++) {
    const next = (i + 1) % sides;
    builder.addTri(
      upBase[i],
      apex,
      upBase[next],
      SPRUCE_LIGHT,
      SNOW,
      SPRUCE_LIGHT,
      'up',
      0.55,
      1.2,
    );
  }

  const { geometry, triangleCount } = builder.build('fir-far-lod');
  const material = new MeshStandardMaterial({
    name: 'fir-far-lod',
    vertexColors: true,
    roughness: 0.92,
    metalness: 0,
  });

  let disposed = false;
  return {
    geometry,
    material,
    triangleCount,
    dispose: () => {
      if (disposed) return;
      disposed = true;
      geometry.dispose();
      material.dispose();
    },
  };
}
