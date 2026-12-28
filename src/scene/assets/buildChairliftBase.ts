// src/scene/assets/buildChairliftBase.ts
//
// Modern detachable-chairlift base station (pure three, no external assets).
//
// Conventions
//   - Units are metres, origin at ground level under the station centre.
//   - The lift line runs along Z; the station mouth (uphill side) faces +Z.
//   - The foundation extends slightly below y = 0 to hide uneven terrain.
//   - Use the same matrix for the structure, glass and snow meshes.

import * as THREE from 'three';

export interface ChairliftBaseOptions {
  /** Distance between the uphill and downhill cables. Default 5. */
  gauge?: number;
  /** Cable height above the ground inside the station. Default 4.3. */
  cableHeight?: number;
  /** Colour of the shell stripe and small details. */
  accentColor?: THREE.ColorRepresentation;
  /** Changes the snow outline. */
  seed?: number;
}

export interface ChairliftBaseResources {
  structureGeometry: THREE.BufferGeometry;
  structureMaterial: THREE.MeshStandardMaterial;
  glassGeometry: THREE.BufferGeometry;
  glassMaterial: THREE.MeshStandardMaterial;
  snowGeometry: THREE.BufferGeometry;
  snowMaterial: THREE.MeshStandardMaterial;
  /** Local points where the two cables leave the station. */
  cableAnchors: [THREE.Vector3, THREE.Vector3];
  dispose(): void;
}

// ---------------------------------------------------------------------------
// Dimensions
// ---------------------------------------------------------------------------

const DECK_TOP = 0.25;
const DECK_SNOW = 0.12;
const FOUNDATION_DEPTH = 0.6;
const SHELL_HEIGHT = 2.6;
const MOUTH_Z = 9;
const BULLWHEEL_Z = -5.6;

/** Normalised half profile [x, y], from lower edge to roof ridge. */
const HALF_PROFILE: ReadonlyArray<readonly [number, number]> = [
  [0.9, 0],
  [1, 0.12],
  [1, 0.22],
  [0.97, 0.55],
  [0.86, 0.78],
  [0.62, 0.93],
  [0.32, 0.985],
  [0, 1],
];

/** Full profile: right side, over the roof, then down the left side. */
const PROFILE: ReadonlyArray<readonly [number, number]> = [
  ...HALF_PROFILE,
  ...HALF_PROFILE.slice(0, -1)
    .reverse()
    .map(([x, y]) => [-x, y] as const),
];

/** Shell sections [z, width scale, height scale], rear nose to mouth. */
const STATIONS: ReadonlyArray<readonly [number, number, number]> = [
  [-9, 0.55, 0.42],
  [-8.6, 0.74, 0.62],
  [-7.8, 0.89, 0.81],
  [-6.4, 0.98, 0.94],
  [-4, 1, 1],
  [0, 1, 1],
  [4, 1, 1],
  [7.2, 0.98, 0.97],
  [MOUTH_Z, 0.94, 0.9],
];

// ---------------------------------------------------------------------------
// Geometry helpers
// ---------------------------------------------------------------------------

/** Collects coloured triangles into one non-indexed geometry. */
class GeometryCollector {
  private readonly positions: number[] = [];
  private readonly normals: number[] = [];
  private readonly colors: number[] = [];

  /** Adds a temporary geometry, then disposes it. */
  add(source: THREE.BufferGeometry, color: THREE.Color): void {
    const geometry = source.index ? source.toNonIndexed() : source;
    const position = geometry.getAttribute('position');
    const normal = geometry.getAttribute('normal');

    for (let i = 0; i < position.count; i++) {
      this.positions.push(position.getX(i), position.getY(i), position.getZ(i));
      this.normals.push(normal.getX(i), normal.getY(i), normal.getZ(i));
      this.colors.push(color.r, color.g, color.b);
    }

    if (geometry !== source) geometry.dispose();
    source.dispose();
  }

  build(name: string): THREE.BufferGeometry {
    const geometry = new THREE.BufferGeometry();
    geometry.name = name;
    geometry.setAttribute(
      'position',
      new THREE.Float32BufferAttribute(this.positions, 3),
    );
    geometry.setAttribute(
      'normal',
      new THREE.Float32BufferAttribute(this.normals, 3),
    );
    geometry.setAttribute(
      'color',
      new THREE.Float32BufferAttribute(this.colors, 3),
    );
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
): THREE.BufferGeometry {
  return new THREE.BoxGeometry(width, height, depth).translate(x, y, z);
}

/** Box with different bottom and top footprints, resting at `bottomY`. */
function taperedBox(
  bottom: readonly [number, number],
  top: readonly [number, number],
  height: number,
  x: number,
  bottomY: number,
  z: number,
): THREE.BufferGeometry {
  const geometry = new THREE.BoxGeometry(1, height, 1);
  const position = geometry.getAttribute('position');
  for (let i = 0; i < position.count; i++) {
    const size = position.getY(i) > 0 ? top : bottom;
    position.setX(i, position.getX(i) * size[0]);
    position.setZ(i, position.getZ(i) * size[1]);
  }
  geometry.computeVertexNormals();
  return geometry.translate(x, bottomY + height / 2, z);
}

/** Smooth-shaded grid. Each row runs right to left; rows advance along +Z. */
function gridGeometry(rows: THREE.Vector3[][]): THREE.BufferGeometry {
  const columns = rows[0].length;
  const positions: number[] = [];
  const indices: number[] = [];

  for (const row of rows) {
    for (const point of row) positions.push(point.x, point.y, point.z);
  }
  for (let r = 0; r < rows.length - 1; r++) {
    for (let c = 0; c < columns - 1; c++) {
      const a = r * columns + c;
      const b = a + 1;
      const d = a + columns;
      const e = d + 1;
      indices.push(a, b, d, b, e, d);
    }
  }

  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute(
    'position',
    new THREE.Float32BufferAttribute(positions, 3),
  );
  geometry.setIndex(indices);
  geometry.computeVertexNormals();
  return geometry;
}

/** Extracts one longitudinal strip while keeping the grid's smooth normals. */
function extractGridColumn(
  grid: THREE.BufferGeometry,
  rowCount: number,
  columnCount: number,
  column: number,
): THREE.BufferGeometry {
  const indices: number[] = [];
  for (let r = 0; r < rowCount - 1; r++) {
    const a = r * columnCount + column;
    const d = a + columnCount;
    indices.push(a, a + 1, d, a + 1, d + 1, d);
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', grid.getAttribute('position').clone());
  geometry.setAttribute('normal', grid.getAttribute('normal').clone());
  geometry.setIndex(indices);
  return geometry;
}

/** Flat-shaded geometry from a list of triangle corners. */
function trianglesGeometry(points: THREE.Vector3[]): THREE.BufferGeometry {
  const geometry = new THREE.BufferGeometry().setFromPoints(points);
  geometry.computeVertexNormals();
  return geometry;
}

/** Closed strip between two rings with matching vertex counts. */
function ringStrip(
  outer: THREE.Vector3[],
  inner: THREE.Vector3[],
): THREE.BufferGeometry {
  const points: THREE.Vector3[] = [];
  for (let i = 0; i < outer.length; i++) {
    const next = (i + 1) % outer.length;
    points.push(outer[i], outer[next], inner[i]);
    points.push(outer[next], inner[next], inner[i]);
  }
  return trianglesGeometry(points);
}

/** Closes a ring with a triangle fan facing +Z or -Z. */
function ringCap(
  ring: THREE.Vector3[],
  center: THREE.Vector3,
  facesForward: boolean,
): THREE.BufferGeometry {
  const points: THREE.Vector3[] = [];
  for (let i = 0; i < ring.length; i++) {
    const next = (i + 1) % ring.length;
    if (facesForward) points.push(center, ring[i], ring[next]);
    else points.push(center, ring[next], ring[i]);
  }
  return trianglesGeometry(points);
}

function createRandom(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// ---------------------------------------------------------------------------
// Shell sampling
// ---------------------------------------------------------------------------

function sampleSection(z: number): { width: number; height: number } {
  for (let i = 0; i < STATIONS.length - 1; i++) {
    const [z0, w0, h0] = STATIONS[i];
    const [z1, w1, h1] = STATIONS[i + 1];
    if (z <= z1) {
      const t = THREE.MathUtils.clamp((z - z0) / (z1 - z0), 0, 1);
      return {
        width: THREE.MathUtils.lerp(w0, w1, t),
        height: THREE.MathUtils.lerp(h0, h1, t),
      };
    }
  }
  const last = STATIONS[STATIONS.length - 1];
  return { width: last[1], height: last[2] };
}

function sampleShell(
  z: number,
  profilePosition: number,
  halfWidth: number,
  shellBase: number,
): THREE.Vector3 {
  const index = THREE.MathUtils.clamp(
    Math.floor(profilePosition),
    0,
    PROFILE.length - 2,
  );
  const t = profilePosition - index;
  const from = PROFILE[index];
  const to = PROFILE[index + 1];
  const section = sampleSection(z);
  return new THREE.Vector3(
    THREE.MathUtils.lerp(from[0], to[0], t) * halfWidth * section.width,
    shellBase +
      THREE.MathUtils.lerp(from[1], to[1], t) * SHELL_HEIGHT * section.height,
    z,
  );
}

// ---------------------------------------------------------------------------
// Station parts
// ---------------------------------------------------------------------------

interface Layout {
  halfGauge: number;
  halfWidth: number;
  cableY: number;
  shellBase: number;
  cabinX: number;
}

interface Palette {
  shell: THREE.Color;
  accent: THREE.Color;
  dark: THREE.Color;
  steel: THREE.Color;
  concrete: THREE.Color;
  rubber: THREE.Color;
  glass: THREE.Color;
  snow: THREE.Color;
}

interface Collectors {
  structure: GeometryCollector;
  glass: GeometryCollector;
  snow: GeometryCollector;
}

function addShell(out: Collectors, layout: Layout, palette: Palette): void {
  const { halfWidth, shellBase } = layout;
  const rows = STATIONS.map(([z]) =>
    PROFILE.map((_, i) => sampleShell(z, i, halfWidth, shellBase)),
  );
  const grid = gridGeometry(rows);

  // Dark sill, coloured stripe, wraparound glazing, then pale roof panels.
  for (let column = 0; column < PROFILE.length - 1; column++) {
    const band = Math.min(column, PROFILE.length - 2 - column);
    const strip = extractGridColumn(grid, rows.length, PROFILE.length, column);
    if (band === 2) out.glass.add(strip, palette.glass);
    else if (band === 1) out.structure.add(strip, palette.accent);
    else if (band === 0) out.structure.add(strip, palette.dark);
    else out.structure.add(strip, palette.shell);
  }
  grid.dispose();

  // Rounded rear nose.
  const rear = rows[0];
  out.structure.add(
    ringCap(
      rear,
      new THREE.Vector3(0, shellBase + SHELL_HEIGHT * 0.18, -9.2),
      false,
    ),
    palette.shell,
  );

  // Uphill mouth: pale frame, deep reveal and dark interior.
  const front = rows[rows.length - 1];
  const mouthCenter = new THREE.Vector3(
    0,
    shellBase + SHELL_HEIGHT * 0.42,
    MOUTH_Z,
  );
  const inner = front.map((p) => p.clone().lerp(mouthCenter, 0.13));
  const recessed = inner.map((p) => p.clone().setZ(MOUTH_Z - 0.9));
  out.structure.add(ringStrip(front, inner), palette.shell);
  out.structure.add(ringStrip(inner, recessed), palette.dark);
  out.structure.add(
    ringCap(recessed, mouthCenter.clone().setZ(MOUTH_Z - 0.9), true),
    palette.dark,
  );

  // Downward-facing belly panel.
  const belly: THREE.Vector3[] = [];
  const lastPoint = PROFILE.length - 1;
  for (let i = 0; i < rows.length - 1; i++) {
    const right0 = rows[i][0];
    const left0 = rows[i][lastPoint];
    const right1 = rows[i + 1][0];
    const left1 = rows[i + 1][lastPoint];
    belly.push(right0, right1, left0, left0, right1, left1);
  }
  out.structure.add(trianglesGeometry(belly), palette.dark);

  // Mullions follow the slight inward lean of the glazing.
  const lean = Math.atan2(0.03 * halfWidth, 0.33 * SHELL_HEIGHT);
  for (const side of [-1, 1]) {
    for (const z of [-4, -2, 0, 2, 4]) {
      const mullion = new THREE.BoxGeometry(0.08, SHELL_HEIGHT * 0.33, 0.09)
        .rotateZ(side * lean)
        .translate(
          side * halfWidth * 0.985,
          shellBase + SHELL_HEIGHT * 0.385,
          z,
        );
      out.structure.add(mullion, palette.dark);
    }
  }
}

function addMachinery(
  out: Collectors,
  layout: Layout,
  palette: Palette,
): void {
  const { halfGauge, cableY, shellBase } = layout;

  // Two flared supports stand between the passing chairs.
  for (const z of [-2.2, 4.8]) {
    out.structure.add(
      taperedBox(
        [0.85, 1.15],
        [1.3, 1.9],
        shellBase - DECK_TOP + 0.02,
        0,
        DECK_TOP,
        z,
      ),
      palette.shell,
    );
  }

  // Horizontal return bullwheel and its drive housing.
  out.structure.add(
    new THREE.CylinderGeometry(halfGauge, halfGauge, 0.2, 28).translate(
      0,
      cableY,
      BULLWHEEL_Z,
    ),
    palette.steel,
  );
  out.structure.add(
    new THREE.CylinderGeometry(0.6, 0.48, 0.85, 12).translate(
      0,
      shellBase - 0.4,
      BULLWHEEL_Z,
    ),
    palette.accent,
  );

  for (const side of [-1, 1]) {
    const x = side * halfGauge;

    // Chair guide rail, just outside the drive tyres.
    out.structure.add(
      box(0.1, 0.16, 13.6, x + side * 0.28, shellBase - 0.13, 1.4),
      palette.steel,
    );

    // Tyres that accelerate and slow the detachable chairs.
    for (let i = 0; i < 9; i++) {
      const tyre = new THREE.CylinderGeometry(0.2, 0.2, 0.13, 8)
        .rotateZ(Math.PI / 2)
        .translate(x, cableY + 0.26, -4.4 + i * 1.5);
      out.structure.add(tyre, palette.rubber);
    }

    // Cable between the bullwheel and the station mouth.
    const cableLength = MOUTH_Z - BULLWHEEL_Z;
    const cable = new THREE.CylinderGeometry(0.035, 0.035, cableLength, 6)
      .rotateX(Math.PI / 2)
      .translate(x, cableY, BULLWHEEL_Z + cableLength / 2);
    out.structure.add(cable, palette.rubber);
  }
}

function addDeck(out: Collectors, layout: Layout, palette: Palette): void {
  const { halfWidth, halfGauge, cabinX } = layout;
  const minX = -halfWidth - 1.6;
  const maxX = cabinX + 2.1;
  const width = maxX - minX;
  const centerX = (minX + maxX) / 2;
  const snowTop = DECK_TOP + DECK_SNOW;

  out.structure.add(
    box(
      width,
      DECK_TOP + FOUNDATION_DEPTH,
      21.5,
      centerX,
      (DECK_TOP - FOUNDATION_DEPTH) / 2,
      -0.6,
    ),
    palette.concrete,
  );

  // Groomed snow leaves a clean concrete border.
  out.snow.add(
    taperedBox(
      [width - 0.5, 21],
      [width - 0.75, 20.75],
      DECK_SNOW,
      centerX,
      DECK_TOP,
      -0.6,
    ),
    palette.snow,
  );

  // Boarding and arrival mats.
  for (const side of [-1, 1]) {
    out.structure.add(
      box(2.5, 0.08, 7, side * halfGauge, snowTop, 1),
      palette.rubber,
    );
  }

  // Wait line and boarding line.
  for (const z of [-2, 1.2]) {
    out.structure.add(
      box(2.5, 0.03, 0.16, halfGauge, snowTop + 0.05, z),
      palette.accent,
    );
  }

  // Skier access gates behind the bullwheel.
  for (let i = 0; i < 4; i++) {
    const x = halfGauge - 1.5 + i;
    out.structure.add(
      box(0.2, 1.1, 0.42, x, DECK_TOP + 0.55, -10.4),
      palette.dark,
    );
    if (i < 3) {
      out.structure.add(
        box(0.72, 0.06, 0.06, x + 0.46, DECK_TOP + 0.85, -10.4),
        palette.accent,
      );
    }
  }
}

function addOperatorCabin(
  out: Collectors,
  layout: Layout,
  palette: Palette,
): void {
  const x = layout.cabinX;
  const z = 1;
  const width = 2.5;
  const depth = 3.3;

  out.structure.add(
    box(width, 1.05, depth, x, DECK_TOP + 0.525, z),
    palette.shell,
  );
  out.structure.add(
    box(width + 0.04, 0.12, depth + 0.04, x, DECK_TOP + 1.05, z),
    palette.accent,
  );
  out.glass.add(
    box(width - 0.08, 1.3, depth - 0.08, x, DECK_TOP + 1.7, z),
    palette.glass,
  );

  for (const sx of [-1, 1]) {
    for (const sz of [-1, 1]) {
      out.structure.add(
        box(
          0.12,
          1.3,
          0.12,
          x + sx * (width / 2 - 0.06),
          DECK_TOP + 1.7,
          z + sz * (depth / 2 - 0.06),
        ),
        palette.dark,
      );
    }
  }

  // Door on the side facing away from the chairs.
  out.structure.add(
    box(0.08, 2.05, 0.9, x + width / 2 + 0.01, DECK_TOP + 1.08, z - 0.75),
    palette.dark,
  );

  const roofBottom = DECK_TOP + 2.35;
  out.structure.add(
    box(width + 0.6, 0.2, depth + 0.6, x, roofBottom + 0.1, z),
    palette.dark,
  );
  out.snow.add(
    taperedBox(
      [width + 0.48, depth + 0.48],
      [width + 0.18, depth + 0.18],
      0.24,
      x,
      roofBottom + 0.2,
      z,
    ),
    palette.snow,
  );
}

function addRoofSnow(
  out: Collectors,
  layout: Layout,
  palette: Palette,
  random: () => number,
): void {
  const across = [0, 0.05, 0.2, 0.35, 0.5, 0.65, 0.8, 0.95, 1];
  const along = [
    -7.9, -7.6, -6.4, -5.2, -4, -2.5, -1, 0.5, 2, 4, 5.6, 7.2, 8.3, 8.6,
  ];

  const rows = along.map((z, row) => {
    const start = 4.55 + random() * 0.4;
    const end = PROFILE.length - 1 - (4.55 + random() * 0.4);
    const rowIsEdge = row === 0 || row === along.length - 1;

    return across.map((t, column) => {
      const isEdge =
        rowIsEdge || column === 0 || column === across.length - 1;
      const point = sampleShell(
        z,
        THREE.MathUtils.lerp(start, end, t),
        layout.halfWidth,
        layout.shellBase,
      );
      // Edges tuck into the roof; the next points form a crisp snow lip.
      point.y += isEdge ? -0.03 : 0.2 + random() * 0.05;
      return point;
    });
  });

  out.snow.add(gridGeometry(rows), palette.snow);
}

// ---------------------------------------------------------------------------
// Public API
// ---------------------------------------------------------------------------

export function createChairliftBaseResources(
  options: ChairliftBaseOptions = {},
): ChairliftBaseResources {
  const {
    gauge = 5,
    cableHeight = 4.3,
    accentColor = '#c8322b',
    seed = 7,
  } = options;

  if (!Number.isFinite(gauge) || gauge < 3.5) {
    throw new RangeError('gauge must be at least 3.5 metres');
  }
  if (!Number.isFinite(cableHeight) || cableHeight < 3.5) {
    throw new RangeError('cableHeight must be at least 3.5 metres');
  }

  const halfGauge = gauge / 2;
  const halfWidth = halfGauge + 1.1;
  const layout: Layout = {
    halfGauge,
    halfWidth,
    cableY: cableHeight,
    shellBase: cableHeight + 0.5,
    cabinX: halfWidth + 2.9,
  };

  const palette: Palette = {
    shell: new THREE.Color('#d5dade'),
    accent: new THREE.Color(accentColor),
    dark: new THREE.Color('#2b3238'),
    steel: new THREE.Color('#7f8a92'),
    concrete: new THREE.Color('#92928d'),
    rubber: new THREE.Color('#1d2023'),
    glass: new THREE.Color('#1d3442'),
    snow: new THREE.Color('#eef4f8'),
  };

  const collectors: Collectors = {
    structure: new GeometryCollector(),
    glass: new GeometryCollector(),
    snow: new GeometryCollector(),
  };

  addDeck(collectors, layout, palette);
  addMachinery(collectors, layout, palette);
  addShell(collectors, layout, palette);
  addOperatorCabin(collectors, layout, palette);
  addRoofSnow(collectors, layout, palette, createRandom(seed));

  const structureGeometry = collectors.structure.build(
    'chairlift-base-structure',
  );
  const glassGeometry = collectors.glass.build('chairlift-base-glass');
  const snowGeometry = collectors.snow.build('chairlift-base-snow');

  const structureMaterial = new THREE.MeshStandardMaterial({
    name: 'chairlift-base-structure',
    vertexColors: true,
    roughness: 0.58,
    metalness: 0.12,
  });

  // Opaque tinted glass avoids transparency sorting and needs no interior.
  const glassMaterial = new THREE.MeshStandardMaterial({
    name: 'chairlift-base-glass',
    vertexColors: true,
    roughness: 0.14,
    metalness: 0.25,
  });

  const snowMaterial = new THREE.MeshStandardMaterial({
    name: 'chairlift-base-snow',
    vertexColors: true,
    roughness: 0.92,
    metalness: 0,
  });

  let disposed = false;

  return {
    structureGeometry,
    structureMaterial,
    glassGeometry,
    glassMaterial,
    snowGeometry,
    snowMaterial,
    cableAnchors: [
      new THREE.Vector3(-halfGauge, cableHeight, MOUTH_Z),
      new THREE.Vector3(halfGauge, cableHeight, MOUTH_Z),
    ],
    dispose() {
      if (disposed) return;
      disposed = true;
      structureGeometry.dispose();
      structureMaterial.dispose();
      glassGeometry.dispose();
      glassMaterial.dispose();
      snowGeometry.dispose();
      snowMaterial.dispose();
    },
  };
}