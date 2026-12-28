import {
  BoxGeometry,
  BufferGeometry,
  Color,
  CylinderGeometry,
  Float32BufferAttribute,
  MeshStandardMaterial,
  Quaternion,
  Vector3,
} from 'three';

/**
 * Stylized French Alps chairlift pole (pylône de télésiège).
 *
 * - Units are metres; ground is y = 0 and the overall height is about 12 m.
 * - The lift line runs along Z and the crossarm spans X.
 * - The concrete footing extends below y = 0 to hide gaps on slopes.
 * - Two draw calls per InstancedMesh pair: structure + snow.
 */

export interface ChairliftPoleResources {
  structureGeometry: BufferGeometry;
  structureMaterial: MeshStandardMaterial;
  snowGeometry: BufferGeometry;
  snowMaterial: MeshStandardMaterial;
  /** Local-space points where the haul rope rests, left (-X) then right (+X). */
  cableAnchors: readonly [Vector3, Vector3];
  dispose(): void;
}

// ---------------------------------------------------------------------------
// Dimensions
// ---------------------------------------------------------------------------

const FOOTING_TOP = 0.35;
const FOOTING_DEPTH = 0.8;

const MAST_BOTTOM = 0.4;
const MAST_JOINT = 5.2;
const MAST_TOP = 9.95;
const MAST_RADIUS_BOTTOM = 0.42;
const MAST_RADIUS_TOP = 0.28;

const ARM_TOP = 10.4;
const ARM_HALF_LENGTH = 2.68;

const CABLE_X = 2.6;
const CABLE_RADIUS = 0.025;
const SHEAVE_RADIUS = 0.25;
const SHEAVE_WIDTH = 0.12;
const SHEAVE_SPACING = 0.58;
const SHEAVES_PER_SIDE = 4;
const SHEAVE_Y = ARM_TOP + 0.35;

const RUNG_COUNT = 18;
const SIDES = [-1, 1] as const;

const COLORS = {
  steel: new Color('#9aa5ad'),
  steelDark: new Color('#66727b'),
  concrete: new Color('#8d8f8e'),
  rubber: new Color('#23282c'),
  safety: new Color('#d9a21b'),
  plate: new Color('#f1f3f2'),
  snow: new Color('#eef4f8'),
  snowShade: new Color('#cbdbe8'),
};

// ---------------------------------------------------------------------------
// Geometry helpers
// ---------------------------------------------------------------------------

type Painter = (position: Vector3, normal: Vector3, target: Color) => void;

const UP = new Vector3(0, 1, 0);

function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

function mastRadiusAt(y: number): number {
  const t = (y - MAST_BOTTOM) / (MAST_TOP - MAST_BOTTOM);
  return lerp(MAST_RADIUS_BOTTOM, MAST_RADIUS_TOP, Math.min(1, Math.max(0, t)));
}

function armHalfWidthAt(x: number): number {
  return lerp(0.24, 0.15, Math.min(1, Math.abs(x) / ARM_HALF_LENGTH));
}

/** Collects parts into one non-indexed geometry with baked vertex colors. */
class GeometryBatch {
  private readonly positions: number[] = [];
  private readonly normals: number[] = [];
  private readonly colors: number[] = [];

  add(source: BufferGeometry, paint: Color | Painter): void {
    const flat = source.index ? source.toNonIndexed() : source;
    const position = flat.getAttribute('position');
    const normal = flat.getAttribute('normal');
    const p = new Vector3();
    const n = new Vector3();
    const c = new Color();

    for (let i = 0; i < position.count; i++) {
      p.set(position.getX(i), position.getY(i), position.getZ(i));
      n.set(normal.getX(i), normal.getY(i), normal.getZ(i));

      if (paint instanceof Color) c.copy(paint);
      else paint(p, n, c);

      this.positions.push(p.x, p.y, p.z);
      this.normals.push(n.x, n.y, n.z);
      this.colors.push(c.r, c.g, c.b);
    }

    if (flat !== source) flat.dispose();
    source.dispose();
  }

  build(): BufferGeometry {
    const geometry = new BufferGeometry();
    geometry.setAttribute('position', new Float32BufferAttribute(this.positions, 3));
    geometry.setAttribute('normal', new Float32BufferAttribute(this.normals, 3));
    geometry.setAttribute('color', new Float32BufferAttribute(this.colors, 3));
    geometry.computeBoundingBox();
    geometry.computeBoundingSphere();
    return geometry;
  }
}

function box(
  width: number,
  height: number,
  depth: number,
  x: number,
  y: number,
  z: number,
): BufferGeometry {
  return new BoxGeometry(width, height, depth).translate(x, y, z);
}

/** Vertical cylinder section between two heights. */
function column(
  bottom: number,
  top: number,
  radiusBottom: number,
  radiusTop: number,
  segments: number,
  openEnded = false,
): BufferGeometry {
  return new CylinderGeometry(
    radiusTop,
    radiusBottom,
    top - bottom,
    segments,
    1,
    openEnded,
  ).translate(0, (top + bottom) / 2, 0);
}

/** Thin open tube between two points, for rails, rungs and braces. */
function strut(from: Vector3, to: Vector3, radius: number, sides = 4): BufferGeometry {
  const direction = to.clone().sub(from);
  const length = direction.length();
  const rotation = new Quaternion().setFromUnitVectors(UP, direction.normalize());
  const middle = from.clone().add(to).multiplyScalar(0.5);

  return new CylinderGeometry(radius, radius, length, sides, 1, true)
    .applyQuaternion(rotation)
    .translate(middle.x, middle.y, middle.z);
}

/** Half crossarm: deep at the mast, slimmer towards the sheaves. */
function crossarmHalf(side: number): BufferGeometry {
  const geometry = new BoxGeometry(ARM_HALF_LENGTH, 1, 1);
  geometry.translate((side * ARM_HALF_LENGTH) / 2, 0, 0);
  const position = geometry.getAttribute('position');

  for (let i = 0; i < position.count; i++) {
    const x = position.getX(i);
    const t = Math.abs(x) / ARM_HALF_LENGTH;
    const bottom = lerp(ARM_TOP - 0.56, ARM_TOP - 0.26, t);
    const y = position.getY(i) > 0 ? ARM_TOP : bottom;
    const z = Math.sign(position.getZ(i)) * armHalfWidthAt(x);
    position.setXYZ(i, x, y, z);
  }

  geometry.computeVertexNormals();
  return geometry;
}

/** Rounded snow ridge running along X, tapering to nothing at both ends. */
function snowRidge(
  xStart: number,
  xEnd: number,
  baseY: number,
  height: number,
  halfWidthAt: (x: number) => number,
  segments: number,
): BufferGeometry {
  const arcSegments = 4;
  const stride = arcSegments + 1;
  const positions: number[] = [];
  const indices: number[] = [];

  for (let i = 0; i <= segments; i++) {
    const t = i / segments;
    const x = lerp(xStart, xEnd, t);
    const isEnd = i === 0 || i === segments;
    const variation = 0.88 + 0.12 * Math.sin(i * 2.3 + xStart);
    const ridgeHeight = isEnd ? 0.012 : height * variation;
    const halfWidth = halfWidthAt(x) * (isEnd ? 0.8 : 1.03);

    for (let j = 0; j <= arcSegments; j++) {
      const angle = (Math.PI * j) / arcSegments;
      positions.push(
        x,
        baseY - 0.008 + Math.sin(angle) * ridgeHeight,
        Math.cos(angle) * halfWidth,
      );
    }
  }

  for (let i = 0; i < segments; i++) {
    for (let j = 0; j < arcSegments; j++) {
      const a = i * stride + j;
      const b = a + stride;
      indices.push(a, b, a + 1, b, b + 1, a + 1);
    }
  }

  const geometry = new BufferGeometry();
  geometry.setAttribute('position', new Float32BufferAttribute(positions, 3));
  geometry.setIndex(indices);
  geometry.computeVertexNormals();
  return geometry;
}

/** Snow collar resting on the footing around the base flange. */
function snowCollar(): BufferGeometry {
  const segments = 12;
  const profile: ReadonlyArray<readonly [number, number]> = [
    [0.55, 0.09],
    [0.7, 0.1],
    [0.86, 0.07],
    [0.97, -0.005],
  ];
  const positions: number[] = [];
  const indices: number[] = [];

  profile.forEach(([radius, height], ring) => {
    for (let i = 0; i < segments; i++) {
      const angle = (i / segments) * Math.PI * 2;
      const isEdge = ring === profile.length - 1;
      const lift = isEdge ? 0 : 0.018 * Math.sin(angle * 3 + ring);
      positions.push(
        Math.cos(angle) * radius,
        FOOTING_TOP + height + lift,
        Math.sin(angle) * radius,
      );
    }
  });

  for (let ring = 0; ring < profile.length - 1; ring++) {
    for (let i = 0; i < segments; i++) {
      const next = (i + 1) % segments;
      const a = ring * segments + i;
      const b = a + segments;
      const c = ring * segments + next;
      const d = c + segments;
      indices.push(a, c, b, b, c, d);
    }
  }

  const geometry = new BufferGeometry();
  geometry.setAttribute('position', new Float32BufferAttribute(positions, 3));
  geometry.setIndex(indices);
  geometry.computeVertexNormals();
  return geometry;
}

// ---------------------------------------------------------------------------
// Vertex painting
// ---------------------------------------------------------------------------

/** Galvanized steel, slightly darker on undersides. */
const paintSteel: Painter = (_position, normal, target) => {
  target.copy(COLORS.steel).lerp(COLORS.steelDark, Math.max(0, -normal.y) * 0.6);
};

/** Gentle weathering towards the bottom of the mast. */
const paintMast: Painter = (position, _normal, target) => {
  const grime = 1 - Math.min(1, position.y / MAST_JOINT);
  target.copy(COLORS.steel).lerp(COLORS.steelDark, grime * 0.4);
};

/** Dark rubber tread with steel side faces. */
const paintSheave: Painter = (_position, normal, target) => {
  target.copy(Math.abs(normal.x) > 0.5 ? COLORS.steelDark : COLORS.rubber);
};

const paintSnow: Painter = (_position, normal, target) => {
  const facingUp = Math.min(1, Math.max(0, normal.y));
  target.copy(COLORS.snowShade).lerp(COLORS.snow, facingUp);
};

// ---------------------------------------------------------------------------
// Assembly
// ---------------------------------------------------------------------------

function addFoundationAndMast(batch: GeometryBatch): void {
  batch.add(column(-FOOTING_DEPTH, FOOTING_TOP, 1.12, 1, 12), COLORS.concrete);
  batch.add(column(FOOTING_TOP, FOOTING_TOP + 0.06, 0.6, 0.6, 12), COLORS.steelDark);

  for (let i = 0; i < 6; i++) {
    const angle = ((i + 0.5) / 6) * Math.PI * 2;
    batch.add(
      box(0.07, 0.12, 0.07, Math.cos(angle) * 0.51, FOOTING_TOP + 0.11, Math.sin(angle) * 0.51),
      COLORS.steel,
    );
  }

  const jointRadius = mastRadiusAt(MAST_JOINT);
  batch.add(
    column(MAST_BOTTOM, MAST_JOINT, MAST_RADIUS_BOTTOM, jointRadius, 14, true),
    paintMast,
  );
  batch.add(
    column(MAST_JOINT, MAST_TOP, jointRadius, MAST_RADIUS_TOP, 14, true),
    paintMast,
  );
  batch.add(
    column(MAST_JOINT - 0.06, MAST_JOINT + 0.06, jointRadius + 0.09, jointRadius + 0.09, 12),
    COLORS.steelDark,
  );

  // Blank number plate, on the face opposite the ladder.
  const plateY = 3.2;
  batch.add(
    box(0.62, 0.46, 0.04, 0, plateY, -(mastRadiusAt(plateY) + 0.02)),
    COLORS.plate,
  );
}

function addLadder(batch: GeometryBatch): void {
  const bottom = 0.9;
  const top = 10.3;
  const halfWidth = 0.2;
  const zAt = (y: number): number =>
    lerp(mastRadiusAt(bottom), mastRadiusAt(top), (y - bottom) / (top - bottom)) + 0.17;

  for (const side of SIDES) {
    batch.add(
      strut(
        new Vector3(side * halfWidth, bottom, zAt(bottom)),
        new Vector3(side * halfWidth, top, zAt(top)),
        0.028,
      ),
      COLORS.steelDark,
    );
  }

  for (let i = 0; i < RUNG_COUNT; i++) {
    const y = lerp(bottom + 0.25, top - 0.25, i / (RUNG_COUNT - 1));
    batch.add(
      strut(new Vector3(-halfWidth, y, zAt(y)), new Vector3(halfWidth, y, zAt(y)), 0.02, 3),
      COLORS.steelDark,
    );
  }

  for (const y of [1.4, 4.4, 8.6]) {
    batch.add(
      strut(new Vector3(0, y, mastRadiusAt(y) - 0.04), new Vector3(0, y, zAt(y)), 0.03),
      COLORS.steelDark,
    );
  }
}

function addCrossarm(batch: GeometryBatch): void {
  for (const side of SIDES) {
    batch.add(crossarmHalf(side), paintSteel);
    batch.add(
      strut(
        new Vector3(side * 0.22, 9.2, 0),
        new Vector3(side * 1.25, ARM_TOP - 0.36, 0),
        0.075,
      ),
      COLORS.steel,
    );
  }
}

function addSheaveAssembly(batch: GeometryBatch, side: number): void {
  // The beam sits inboard so chair hangers can pass on the outside.
  const beamX = side * (CABLE_X - SHEAVE_WIDTH / 2 - 0.035);
  const span = SHEAVE_SPACING * (SHEAVES_PER_SIDE - 1);

  batch.add(box(0.07, 0.3, 0.34, beamX, ARM_TOP + 0.13, 0), COLORS.steelDark);
  batch.add(box(0.07, 0.16, span + 0.3, beamX, SHEAVE_Y - 0.02, 0), paintSteel);

  for (let i = 0; i < SHEAVES_PER_SIDE; i++) {
    const z = i * SHEAVE_SPACING - span / 2;
    const wheel = new CylinderGeometry(SHEAVE_RADIUS, SHEAVE_RADIUS, SHEAVE_WIDTH, 10)
      .rotateZ(Math.PI / 2)
      .translate(side * CABLE_X, SHEAVE_Y, z);
    batch.add(wheel, paintSheave);
  }
}

function addWalkway(batch: GeometryBatch, side: number): void {
  const halfLength = 1.2;
  const floorY = ARM_TOP + 0.03;
  const railX = side * 1.82;
  const railTop = floorY + 1;

  batch.add(box(0.5, 0.05, halfLength * 2 + 0.1, side * 2.05, floorY, 0), COLORS.steelDark);

  for (const z of [-halfLength, 0, halfLength]) {
    batch.add(
      strut(new Vector3(railX, floorY, z), new Vector3(railX, railTop, z), 0.024),
      COLORS.safety,
    );
  }

  for (const y of [floorY + 0.5, railTop]) {
    batch.add(
      strut(new Vector3(railX, y, -halfLength), new Vector3(railX, y, halfLength), 0.024),
      COLORS.safety,
    );
  }
}

/** Maintenance lifting frame above each sheave train. */
function addLiftingFrame(batch: GeometryBatch, side: number): void {
  const postX = side * 1.5;
  const beamY = 11.88;

  batch.add(
    strut(new Vector3(postX, ARM_TOP - 0.05, 0), new Vector3(postX, beamY, 0), 0.065),
    COLORS.steel,
  );
  batch.add(box(1.5, 0.12, 0.12, side * 2.08, beamY, 0), paintSteel);
  batch.add(
    strut(new Vector3(postX, 11.35, 0), new Vector3(side * 2.05, beamY - 0.03, 0), 0.04),
    COLORS.steel,
  );
}

function buildStructureGeometry(): BufferGeometry {
  const batch = new GeometryBatch();
  addFoundationAndMast(batch);
  addLadder(batch);
  addCrossarm(batch);

  for (const side of SIDES) {
    addSheaveAssembly(batch, side);
    addWalkway(batch, side);
    addLiftingFrame(batch, side);
  }

  const geometry = batch.build();
  geometry.name = 'ChairliftPoleStructure';
  return geometry;
}

function buildSnowGeometry(): BufferGeometry {
  const batch = new GeometryBatch();
  batch.add(snowCollar(), paintSnow);
  batch.add(snowRidge(-1.72, 1.72, ARM_TOP, 0.13, armHalfWidthAt, 10), paintSnow);

  for (const side of SIDES) {
    const center = side * 2.08;
    batch.add(
      snowRidge(center - 0.73, center + 0.73, 11.94, 0.07, () => 0.062, 3),
      paintSnow,
    );
  }

  const geometry = batch.build();
  geometry.name = 'ChairliftPoleSnow';
  return geometry;
}

// ---------------------------------------------------------------------------
// Public API
// ---------------------------------------------------------------------------

/**
 * Creates shared GPU resources for the pole. Use the same instance matrices
 * for the structure and snow meshes, and call `dispose()` once when finished.
 */
export function createChairliftPoleResources(): ChairliftPoleResources {
  const structureGeometry = buildStructureGeometry();
  const snowGeometry = buildSnowGeometry();

  // Low metalness keeps the steel readable without an environment map.
  const structureMaterial = new MeshStandardMaterial({
    name: 'ChairliftPoleStructure',
    vertexColors: true,
    roughness: 0.62,
    metalness: 0.15,
  });

  const snowMaterial = new MeshStandardMaterial({
    name: 'ChairliftPoleSnow',
    vertexColors: true,
    roughness: 0.9,
    metalness: 0,
  });

  const cableY = SHEAVE_Y + SHEAVE_RADIUS + CABLE_RADIUS;

  return {
    structureGeometry,
    structureMaterial,
    snowGeometry,
    snowMaterial,
    cableAnchors: [
      new Vector3(-CABLE_X, cableY, 0),
      new Vector3(CABLE_X, cableY, 0),
    ],
    dispose() {
      structureGeometry.dispose();
      structureMaterial.dispose();
      snowGeometry.dispose();
      snowMaterial.dispose();
    },
  };
}