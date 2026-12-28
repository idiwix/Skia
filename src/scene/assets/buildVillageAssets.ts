/**
 * src/scene/assets/buildVillageAssets.ts
 *
 * Pure Three.js procedural Savoyard / French Alps village building assets:
 * - cafe (16x13, wall 7.5m): terrace deck, café tables & parasols, dormer, stone chimney
 * - rental (18x13, wall 7.2m): mullioned glass storefront, blue sign, A-frame ski rack
 * - lodging (22x16, wall 11.5m): 3-story hotel, 2-tier balconies, twin dormers, portico, lanterns
 * - esf_school (16x12, wall 7.0m): red ESF banner/crest, slalom flags, beginner entry arch
 * - depot (20x15, wall 8.2m): dual ribbed bay doors, safety lintel, parked snowcat, fuel tank, beacon
 * - patrol_hut (12x10, wall 6.4m): red/white cross on gable & roof, toboggan/skis, weather mast + beacon
 *
 * Anchored at (x=0, z=0) with floor at y=0, front facade facing +Z.
 * Plinth geometry occupies y in [-1, 0] so caller can scale Y to foundationH.
 */
import * as THREE from 'three';

export type BuildingAssetType =
  | 'cafe'
  | 'rental'
  | 'lodging'
  | 'esf_school'
  | 'depot'
  | 'patrol_hut';

export interface VillageBuildingResources {
  structureGeometry: THREE.BufferGeometry;
  structureMaterial: THREE.MeshStandardMaterial;
  emissiveGeometry: THREE.BufferGeometry;
  emissiveMaterial: THREE.MeshStandardMaterial;
  glassGeometry: THREE.BufferGeometry;
  glassMaterial: THREE.MeshStandardMaterial;
  plinthGeometry: THREE.BufferGeometry;
  plinthMaterial: THREE.MeshStandardMaterial;
  dispose(): void;
}

interface BuildingDims {
  width: number;
  depth: number;
  wallHeight: number;
  roofPitchH: number;
}

const DIMS: Record<BuildingAssetType, BuildingDims> = {
  cafe: { width: 16, depth: 13, wallHeight: 7.5, roofPitchH: 3.4 },
  rental: { width: 18, depth: 13, wallHeight: 7.2, roofPitchH: 3.3 },
  lodging: { width: 22, depth: 16, wallHeight: 11.5, roofPitchH: 4.5 },
  esf_school: { width: 16, depth: 12, wallHeight: 7.0, roofPitchH: 3.3 },
  depot: { width: 20, depth: 15, wallHeight: 8.2, roofPitchH: 2.9 },
  patrol_hut: { width: 12, depth: 10, wallHeight: 6.4, roofPitchH: 3.1 },
};

type ColorInput = string | number | THREE.Color;

class GeometryCollector {
  private readonly positions: number[] = [];
  private readonly normals: number[] = [];
  private readonly colors: number[] = [];
  private readonly tmpColor = new THREE.Color();

  add(geo: THREE.BufferGeometry, color: ColorInput): void {
    const g = geo.index ? geo.toNonIndexed() : geo;
    if (!g.getAttribute('normal')) {
      g.computeVertexNormals();
    }
    const pos = g.getAttribute('position');
    const norm = g.getAttribute('normal');
    this.tmpColor.set(color);

    for (let i = 0; i < pos.count; i++) {
      this.positions.push(pos.getX(i), pos.getY(i), pos.getZ(i));
      this.normals.push(norm.getX(i), norm.getY(i), norm.getZ(i));
      this.colors.push(this.tmpColor.r, this.tmpColor.g, this.tmpColor.b);
    }

    if (g !== geo) g.dispose();
    geo.dispose();
  }

  addBox(
    w: number,
    h: number,
    d: number,
    x: number,
    y: number,
    z: number,
    color: ColorInput,
    rx = 0,
    ry = 0,
    rz = 0,
  ): void {
    const g = new THREE.BoxGeometry(w, h, d);
    if (rx !== 0) g.rotateX(rx);
    if (ry !== 0) g.rotateY(ry);
    if (rz !== 0) g.rotateZ(rz);
    g.translate(x, y, z);
    this.add(g, color);
  }

  addCylinder(
    rTop: number,
    rBot: number,
    h: number,
    segs: number,
    x: number,
    y: number,
    z: number,
    color: ColorInput,
    rx = 0,
    ry = 0,
    rz = 0,
  ): void {
    const g = new THREE.CylinderGeometry(rTop, rBot, h, segs);
    if (rx !== 0) g.rotateX(rx);
    if (ry !== 0) g.rotateY(ry);
    if (rz !== 0) g.rotateZ(rz);
    g.translate(x, y, z);
    this.add(g, color);
  }

  addCone(
    r: number,
    h: number,
    segs: number,
    x: number,
    y: number,
    z: number,
    color: ColorInput,
  ): void {
    const g = new THREE.ConeGeometry(r, h, segs);
    g.translate(x, y, z);
    this.add(g, color);
  }

  addSphere(
    r: number,
    wSegs: number,
    hSegs: number,
    x: number,
    y: number,
    z: number,
    color: ColorInput,
  ): void {
    const g = new THREE.SphereGeometry(r, wSegs, hSegs);
    g.translate(x, y, z);
    this.add(g, color);
  }

  /** Extrudes a true triangular gable prism along Z centered at centerZ. */
  addGablePrism(
    halfW: number,
    height: number,
    depth: number,
    baseY: number,
    centerZ: number,
    color: ColorInput,
  ): void {
    const shape = new THREE.Shape();
    shape.moveTo(-halfW, 0);
    shape.lineTo(halfW, 0);
    shape.lineTo(0, height);
    shape.closePath();

    const g = new THREE.ExtrudeGeometry(shape, {
      depth,
      bevelEnabled: false,
      curveSegments: 1,
    });
    g.translate(0, baseY, centerZ - depth * 0.5);
    this.add(g, color);
  }

  build(name: string): THREE.BufferGeometry {
    const geo = new THREE.BufferGeometry();
    geo.name = name;
    geo.setAttribute(
      'position',
      new THREE.Float32BufferAttribute(this.positions, 3),
    );
    geo.setAttribute(
      'normal',
      new THREE.Float32BufferAttribute(this.normals, 3),
    );
    geo.setAttribute(
      'color',
      new THREE.Float32BufferAttribute(this.colors, 3),
    );
    geo.computeBoundingBox();
    geo.computeBoundingSphere();
    return geo;
  }
}

// ---------------------------------------------------------------------------
// Shared Savoyard Shell & Architectural Helpers
// ---------------------------------------------------------------------------

function addFramedWindow(
  struct: GeometryCollector,
  emissive: GeometryCollector,
  x: number,
  y: number,
  z: number,
  w: number,
  h: number,
  facing: 'front' | 'back' | 'left' | 'right',
  withShutters = true,
): void {
  const frameCol = '#4a2e18';
  const shutterCol = '#7c2d12';
  const sillCol = '#6b4423';
  const glowCol = '#fef3c7';

  if (facing === 'front' || facing === 'back') {
    const dir = facing === 'front' ? 1 : -1;
    // Recessed glowing pane
    emissive.addBox(w - 0.24, h - 0.24, 0.08, x, y, z + dir * 0.04, glowCol);
    // Wooden frame + cross mullions
    struct.addBox(w + 0.14, 0.14, 0.16, x, y + h * 0.5, z + dir * 0.07, frameCol);
    struct.addBox(w + 0.26, 0.16, 0.22, x, y - h * 0.5, z + dir * 0.09, sillCol);
    struct.addBox(0.14, h, 0.16, x - w * 0.5, y, z + dir * 0.07, frameCol);
    struct.addBox(0.14, h, 0.16, x + w * 0.5, y, z + dir * 0.07, frameCol);
    struct.addBox(0.08, h - 0.18, 0.1, x, y, z + dir * 0.08, frameCol);
    struct.addBox(w - 0.18, 0.08, 0.1, x, y + 0.05, z + dir * 0.08, frameCol);
    if (withShutters) {
      const sw = w * 0.34;
      struct.addBox(sw, h - 0.08, 0.09, x - w * 0.5 - sw * 0.56, y, z + dir * 0.08, shutterCol);
      struct.addBox(sw, h - 0.08, 0.09, x + w * 0.5 + sw * 0.56, y, z + dir * 0.08, shutterCol);
    }
  } else {
    const dir = facing === 'right' ? 1 : -1;
    emissive.addBox(0.08, h - 0.24, w - 0.24, x + dir * 0.04, y, z, glowCol);
    struct.addBox(0.16, 0.14, w + 0.14, x + dir * 0.07, y + h * 0.5, z, frameCol);
    struct.addBox(0.22, 0.16, w + 0.26, x + dir * 0.09, y - h * 0.5, z, sillCol);
    struct.addBox(0.16, h, 0.14, x + dir * 0.07, y, z - w * 0.5, frameCol);
    struct.addBox(0.16, h, 0.14, x + dir * 0.07, y, z + w * 0.5, frameCol);
    struct.addBox(0.1, h - 0.18, 0.08, x + dir * 0.08, y, z, frameCol);
  }
}

function addDormer(
  struct: GeometryCollector,
  emissive: GeometryCollector,
  x: number,
  baseY: number,
  z: number,
  w: number,
  h: number,
  d: number,
  facingSide: -1 | 1,
): void {
  // Dormer box tucked into roof slope
  struct.addBox(w, h, d, x, baseY + h * 0.5, z, '#7c5333');
  // Triangular dormer gable & mini pitched slate+snow roof
  const gH = w * 0.44;
  struct.addGablePrism(w * 0.5, gH, d, baseY + h, z, '#6b4423');
  const sRun = w * 0.5 + 0.35;
  const sLen = Math.hypot(sRun, gH);
  const sAng = Math.atan2(gH, sRun);
  for (const s of [-1, 1]) {
    struct.addBox(
      sLen,
      0.16,
      d + 0.45,
      x + s * (sRun * 0.5 - 0.04),
      baseY + h + gH * 0.5,
      z,
      '#334155',
      0,
      0,
      -s * sAng,
    );
    struct.addBox(
      sLen * 0.96,
      0.14,
      d + 0.35,
      x + s * (sRun * 0.5 - 0.04),
      baseY + h + gH * 0.5 + 0.14,
      z,
      '#eef5fb',
      0,
      0,
      -s * sAng,
    );
  }
  const winZ = z + facingSide * (d * 0.5 + 0.02);
  addFramedWindow(
    struct,
    emissive,
    x,
    baseY + h * 0.52,
    winZ,
    w * 0.56,
    h * 0.56,
    facingSide > 0 ? 'front' : 'back',
    false,
  );
}

function addSavoyardShell(
  plinth: GeometryCollector,
  struct: GeometryCollector,
  type: BuildingAssetType,
  dims: BuildingDims,
): void {
  const { width: w, depth: d, wallHeight: wallH, roofPitchH } = dims;
  const isDepot = type === 'depot';

  // 1. Stone masonry plinth in y in [-1, 0] (scaled vertically in ChaletModel)
  plinth.addBox(w + 0.8, 1.0, d + 0.8, 0, -0.5, 0, '#94a3b8');
  // Subtle corner stone quoins on plinth
  for (const sx of [-1, 1]) {
    for (const sz of [-1, 1]) {
      plinth.addBox(
        0.95,
        1.0,
        0.95,
        sx * (w * 0.5 + 0.04),
        -0.5,
        sz * (d * 0.5 + 0.04),
        '#64748b',
      );
    }
  }

  // 2. Stone ground-floor wainscot (y = 0..2.25)
  const wainscotH = isDepot ? 2.6 : 2.25;
  struct.addBox(w + 0.18, wainscotH, d + 0.18, 0, wainscotH * 0.5, 0, '#8b95a5');
  struct.addBox(w + 0.28, 0.22, d + 0.28, 0, wainscotH, 0, '#64748b');
  for (const sx of [-1, 1]) {
    for (const sz of [-1, 1]) {
      struct.addBox(
        0.65,
        wainscotH,
        0.65,
        sx * (w * 0.5 - 0.1),
        wainscotH * 0.5,
        sz * (d * 0.5 - 0.1),
        '#6e7785',
      );
    }
  }

  // 3. Upper walls: dark Alpine timber cladding (or weathered steel/timber for depot)
  const upperH = wallH - wainscotH;
  const wallColor = isDepot ? '#64748b' : '#855836';
  const trimColor = isDepot ? '#334155' : '#4e311a';
  struct.addBox(w, upperH, d, 0, wainscotH + upperH * 0.5, 0, wallColor);

  // Protruding log corner posts & horizontal timber belt bands
  for (const sx of [-1, 1]) {
    for (const sz of [-1, 1]) {
      struct.addBox(
        0.42,
        upperH + 0.1,
        0.42,
        sx * (w * 0.5 + 0.02),
        wainscotH + upperH * 0.5,
        sz * (d * 0.5 + 0.02),
        trimColor,
      );
    }
  }
  struct.addBox(w + 0.22, 0.22, d + 0.22, 0, wallH - 0.12, 0, trimColor);
  if (type === 'lodging') {
    struct.addBox(w + 0.22, 0.2, d + 0.22, 0, 5.8, 0, trimColor);
    struct.addBox(w + 0.22, 0.2, d + 0.22, 0, 9.2, 0, trimColor);
  }

  // 4. True triangular gable walls (NOT boxes!)
  struct.addGablePrism(w * 0.5, roofPitchH, d, wallH, 0, isDepot ? '#475569' : '#734b2c');

  // 5. Deep overhanging pitched slate roof + exposed timber rafters + sculpted snow cap
  const overhangX = 1.35;
  const overhangZ = 1.25;
  const slopeRun = w * 0.5 + overhangX;
  const slopeLen = Math.hypot(slopeRun, roofPitchH);
  const slopeAngle = Math.atan2(roofPitchH, slopeRun);

  for (const side of [-1, 1]) {
    const sx = side * (slopeRun * 0.5 - 0.04);
    const sy = wallH + roofPitchH * 0.5;
    const rz = -side * slopeAngle;

    // Slate roof deck
    struct.addBox(slopeLen, 0.3, d + overhangZ * 2, sx, sy, 0, '#3b4859', 0, 0, rz);
    // Crisp sculpted snow blanket resting on slope
    struct.addBox(
      slopeLen * 0.97,
      0.26,
      d + overhangZ * 1.88,
      sx,
      sy + 0.24,
      0,
      '#eef5fb',
      0,
      0,
      rz,
    );
    // Timber eave fascia & exposed rafter tails along front/back gables
    for (const gz of [-d * 0.5 - overhangZ * 0.55, d * 0.5 + overhangZ * 0.55]) {
      struct.addBox(slopeLen, 0.22, 0.22, sx, sy - 0.14, gz, trimColor, 0, 0, rz);
    }
    // Under-eave purlins projecting along Z
    struct.addBox(0.24, 0.28, d + overhangZ * 1.7, side * (w * 0.32), wallH + roofPitchH * 0.36 - 0.18, 0, trimColor);
  }

  // Ridge beam & snow crest
  struct.addBox(0.32, 0.32, d + overhangZ * 1.85, 0, wallH + roofPitchH - 0.05, 0, trimColor);
  struct.addBox(0.65, 0.28, d + overhangZ * 1.85, 0, wallH + roofPitchH + 0.26, 0, '#f4f9ff');
}

// ---------------------------------------------------------------------------
// Type-Specific Buildings
// ---------------------------------------------------------------------------

function buildCafe(
  plinth: GeometryCollector,
  struct: GeometryCollector,
  emissive: GeometryCollector,
  glass: GeometryCollector,
): void {
  const dims = DIMS.cafe;
  addSavoyardShell(plinth, struct, 'cafe', dims);
  const { width: w, depth: d, wallHeight: wallH } = dims;
  const fz = d * 0.5;

  // Front windows & glazed café double-door
  glass.addBox(3.4, 2.3, 0.14, 0, 1.35, fz + 0.08, '#1e3a5f');
  struct.addBox(3.7, 2.5, 0.18, 0, 1.35, fz + 0.02, '#4a2e18');
  addFramedWindow(struct, emissive, -4.6, 1.6, fz + 0.08, 2.1, 1.4, 'front');
  addFramedWindow(struct, emissive, 4.6, 1.6, fz + 0.08, 2.1, 1.4, 'front');
  addFramedWindow(struct, emissive, -4.2, 4.8, fz + 0.02, 2.0, 1.4, 'front');
  addFramedWindow(struct, emissive, 0, 4.8, fz + 0.02, 2.0, 1.4, 'front');
  addFramedWindow(struct, emissive, 4.2, 4.8, fz + 0.02, 2.0, 1.4, 'front');
  // Rear & side windows
  addFramedWindow(struct, emissive, -4.0, 4.6, -fz - 0.02, 2.0, 1.4, 'back');
  addFramedWindow(struct, emissive, 4.0, 4.6, -fz - 0.02, 2.0, 1.4, 'back');
  addFramedWindow(struct, emissive, -w * 0.5 - 0.02, 4.6, 0, 2.0, 1.4, 'left');
  addFramedWindow(struct, emissive, w * 0.5 + 0.02, 4.6, 0, 2.0, 1.4, 'right');

  // Wide +Z timber deck terrace (with sunk timber/stone support piers + perimeter railing & steps)
  const terD = 6.2;
  const terZ = fz + terD * 0.5 + 0.1;
  struct.addBox(w + 1.2, 0.44, terD, 0, 0.24, terZ, '#a87648');
  struct.addBox(w + 1.0, 1.4, terD - 0.2, 0, -0.68, terZ, '#7c8594');
  // Steps at front center
  struct.addBox(3.4, 0.22, 0.9, 0, 0.11, fz + terD + 0.45, '#8c6239');
  // Terrace perimeter railings (leaving center entry open)
  for (const sx of [-1, 1]) {
    const rx = sx * (w * 0.5 + 0.45);
    struct.addBox(0.14, 0.95, terD, rx, 0.92, terZ, '#6b4423');
    struct.addBox(w * 0.36, 0.95, 0.14, sx * (w * 0.32 + 0.3), 0.92, fz + terD, '#6b4423');
  }

  // 4 round café tables with colorful striped Alpine parasols
  const tableXs = [-5.4, -2.6, 2.6, 5.4];
  for (let i = 0; i < tableXs.length; i++) {
    const tx = tableXs[i];
    const tz = fz + 3.2 + (i % 2 === 0 ? 0.5 : -0.4);
    struct.addCylinder(0.08, 0.14, 0.78, 8, tx, 0.85, tz, '#334155');
    struct.addCylinder(0.75, 0.75, 0.08, 10, tx, 1.26, tz, '#d97706');
    // Parasol pole + scalloped canopy
    struct.addCylinder(0.05, 0.05, 2.25, 6, tx, 2.38, tz, '#cbd5e1');
    struct.addCone(
      1.35,
      0.72,
      8,
      tx,
      3.48,
      tz,
      i % 2 === 0 ? '#dc2626' : '#d97706',
    );
    struct.addCone(0.7, 0.36, 8, tx, 3.66, tz, '#f8fafc');
  }

  // Overhanging wooden fascia / awning above storefront
  struct.addBox(w - 0.8, 0.22, 2.8, 0, 3.55, fz + 1.35, '#b45309', 0.26, 0, 0);

  // Roof dormer & tall granite stone chimney with snow cap
  addDormer(struct, emissive, -3.4, wallH + 0.65, 1.6, 2.6, 1.5, 2.8, 1);
  struct.addBox(1.5, 5.0, 1.5, w * 0.28, wallH + 2.6, -d * 0.16, '#7c8594');
  struct.addBox(1.8, 0.28, 1.8, w * 0.28, wallH + 5.15, -d * 0.16, '#475569');
  struct.addBox(1.6, 0.22, 1.6, w * 0.28, wallH + 5.38, -d * 0.16, '#eef5fb');
}

function buildRental(
  plinth: GeometryCollector,
  struct: GeometryCollector,
  emissive: GeometryCollector,
  glass: GeometryCollector,
): void {
  const dims = DIMS.rental;
  addSavoyardShell(plinth, struct, 'rental', dims);
  const { width: w, depth: d, wallHeight: wallH } = dims;
  const fz = d * 0.5;

  // Wide mullioned storefront glass bay on +Z
  glass.addBox(w * 0.64, 2.6, 0.14, 0, 1.45, fz + 0.1, '#1e3a5f');
  struct.addBox(w * 0.68, 2.85, 0.18, 0, 1.45, fz + 0.04, '#334155');
  for (let mx = -w * 0.24; mx <= w * 0.25; mx += w * 0.16) {
    struct.addBox(0.14, 2.75, 0.22, mx, 1.45, fz + 0.12, '#475569');
  }
  // Warm interior glow behind glass bay
  emissive.addBox(w * 0.58, 1.9, 0.08, 0, 1.55, fz - 0.12, '#fde68a');

  // Entrance awning & iconic Alpine-blue fascia sign (#0284c7)
  struct.addBox(w * 0.72, 0.22, 2.4, 0, 3.2, fz + 1.15, '#0369a1', 0.22, 0, 0);
  struct.addBox(w * 0.76, 1.15, 0.36, 0, 4.35, fz + 0.22, '#0284c7');
  struct.addBox(w * 0.68, 0.22, 0.4, 0, 4.35, fz + 0.26, '#f8fafc');

  // Upper floor & side windows
  addFramedWindow(struct, emissive, -4.8, 5.6, fz + 0.02, 2.0, 1.35, 'front');
  addFramedWindow(struct, emissive, 4.8, 5.6, fz + 0.02, 2.0, 1.35, 'front');
  addFramedWindow(struct, emissive, -4.4, 4.8, -fz - 0.02, 2.0, 1.4, 'back');
  addFramedWindow(struct, emissive, 4.4, 4.8, -fz - 0.02, 2.0, 1.4, 'back');
  addFramedWindow(struct, emissive, -w * 0.5 - 0.02, 4.8, 0, 2.0, 1.4, 'left');
  addFramedWindow(struct, emissive, w * 0.5 + 0.02, 4.8, 0, 2.0, 1.4, 'right');

  // Outdoor A-frame ski rack packed with colorful angled skis & poles
  const rackZ = fz + 2.4;
  for (const rx of [-5.2, -1.8, 1.8, 5.2]) {
    struct.addBox(0.14, 1.55, 0.14, rx, 0.74, rackZ - 0.32, '#334155', 0.24, 0, 0);
    struct.addBox(0.14, 1.55, 0.14, rx, 0.74, rackZ + 0.32, '#334155', -0.24, 0, 0);
  }
  struct.addBox(11.2, 0.14, 0.18, 0, 1.42, rackZ, '#1e293b');
  struct.addBox(11.2, 0.16, 0.55, 0, 0.12, rackZ, '#475569');

  const skiColors = ['#ef4444', '#38bdf8', '#eab308', '#22c55e', '#f97316', '#f8fafc'];
  for (let i = 0; i < 10; i++) {
    const sx = -4.5 + i * 1.0;
    const col = skiColors[i % skiColors.length];
    struct.addBox(0.16, 1.95, 0.06, sx, 1.12, rackZ + 0.24, col, -0.2, 0, 0);
    struct.addBox(0.16, 1.95, 0.06, sx + 0.2, 1.12, rackZ + 0.24, col, -0.2, 0, 0);
    // Ski pole beside pair
    struct.addCylinder(0.025, 0.025, 1.45, 5, sx - 0.16, 0.85, rackZ - 0.2, '#cbd5e1', 0.18, 0, 0);
  }

  // Small chimney on back slope
  struct.addBox(1.2, 3.4, 1.2, -w * 0.25, wallH + 1.8, -d * 0.18, '#7c8594');
}

function buildLodging(
  plinth: GeometryCollector,
  struct: GeometryCollector,
  emissive: GeometryCollector,
  glass: GeometryCollector,
): void {
  const dims = DIMS.lodging;
  addSavoyardShell(plinth, struct, 'lodging', dims);
  const { width: w, depth: d, wallHeight: wallH } = dims;
  const fz = d * 0.5;

  // Stone-and-timber entrance portico on +Z + glazed hotel lobby doors
  struct.addBox(7.2, 0.48, 4.4, 0, 0.24, fz + 2.2, '#7c8594');
  struct.addBox(6.6, 0.3, 3.8, 0, 3.45, fz + 1.9, '#5c3a21');
  struct.addGablePrism(3.3, 1.4, 3.8, 3.6, fz + 1.9, '#6b4423');
  for (const s of [-1, 1]) {
    struct.addBox(3.75, 0.22, 4.1, s * 1.72, 4.3, fz + 1.9, '#3b4859', 0, 0, -s * 0.4);
    struct.addBox(3.65, 0.18, 4.0, s * 1.72, 4.48, fz + 1.9, '#eef5fb', 0, 0, -s * 0.4);
    // Portico pillars + warm emissive lanterns
    struct.addBox(0.36, 3.1, 0.36, s * 2.85, 1.9, fz + 3.45, '#5c3a21');
    emissive.addBox(0.34, 0.45, 0.34, s * 2.85, 2.75, fz + 3.72, '#fde68a');
  }
  glass.addBox(4.0, 2.4, 0.14, 0, 1.45, fz + 0.1, '#1e3a5f');
  emissive.addBox(3.4, 1.8, 0.08, 0, 1.5, fz - 0.1, '#fef3c7');

  // Two tiers of wrap-around timber balconies (y = 4.2 and y = 7.8) with vertical balustrade railings
  for (const by of [4.2, 7.8]) {
    // Front & back balcony decks
    struct.addBox(w + 2.2, 0.28, 1.65, 0, by, fz + 0.82, '#7c5333');
    struct.addBox(w + 2.2, 0.28, 1.65, 0, by, -fz - 0.82, '#7c5333');
    // Side wrap decks
    for (const sx of [-1, 1]) {
      struct.addBox(1.5, 0.28, d + 1.8, sx * (w * 0.5 + 0.75), by, 0, '#7c5333');
      // Side balustrade top rail
      struct.addBox(0.14, 0.12, d + 2.9, sx * (w * 0.5 + 1.42), by + 0.92, 0, '#4e311a');
      for (let bz = -d * 0.46; bz <= d * 0.46; bz += 1.4) {
        struct.addBox(0.1, 0.86, 0.1, sx * (w * 0.5 + 1.42), by + 0.48, bz, '#6b4423');
      }
    }
    // Front/back top rails & vertical pickets
    for (const dirZ of [-1, 1]) {
      const rz = dirZ * (fz + 1.55);
      struct.addBox(w + 2.8, 0.12, 0.14, 0, by + 0.92, rz, '#4e311a');
      for (let bx = -w * 0.5 - 1.1; bx <= w * 0.5 + 1.1; bx += 1.35) {
        struct.addBox(0.1, 0.86, 0.1, bx, by + 0.48, rz, '#6b4423');
      }
    }
  }

  // Multi-story warm Alpine windows
  for (const fx of [-7.5, -3.8, 3.8, 7.5]) {
    addFramedWindow(struct, emissive, fx, 5.5, fz + 0.02, 1.9, 1.45, 'front');
    addFramedWindow(struct, emissive, fx, 9.1, fz + 0.02, 1.9, 1.45, 'front');
    addFramedWindow(struct, emissive, fx, 5.5, -fz - 0.02, 1.9, 1.45, 'back');
    addFramedWindow(struct, emissive, fx, 9.1, -fz - 0.02, 1.9, 1.45, 'back');
  }
  addFramedWindow(struct, emissive, 0, 5.5, fz + 0.02, 2.1, 1.45, 'front');
  addFramedWindow(struct, emissive, 0, 9.1, fz + 0.02, 2.1, 1.45, 'front');
  for (const fzOff of [-4.0, 0, 4.0]) {
    addFramedWindow(struct, emissive, -w * 0.5 - 0.02, 5.5, fzOff, 1.8, 1.4, 'left');
    addFramedWindow(struct, emissive, w * 0.5 + 0.02, 5.5, fzOff, 1.8, 1.4, 'right');
    addFramedWindow(struct, emissive, -w * 0.5 - 0.02, 9.1, fzOff, 1.8, 1.4, 'left');
    addFramedWindow(struct, emissive, w * 0.5 + 0.02, 9.1, fzOff, 1.8, 1.4, 'right');
  }

  // Twin roof dormers on front roof slope + stone chimney
  addDormer(struct, emissive, -5.2, wallH + 0.9, 2.8, 2.8, 1.6, 3.0, 1);
  addDormer(struct, emissive, 5.2, wallH + 0.9, 2.8, 2.8, 1.6, 3.0, 1);
  struct.addBox(1.8, 5.8, 1.8, 0, wallH + 3.2, -d * 0.22, '#7c8594');
  struct.addBox(2.0, 0.26, 2.0, 0, wallH + 6.15, -d * 0.22, '#eef5fb');
}

function buildEsfSchool(
  plinth: GeometryCollector,
  struct: GeometryCollector,
  emissive: GeometryCollector,
  glass: GeometryCollector,
): void {
  const dims = DIMS.esf_school;
  addSavoyardShell(plinth, struct, 'esf_school', dims);
  const { width: w, depth: d, wallHeight: wallH } = dims;
  const fz = d * 0.5;

  // Front double glass door & windows
  glass.addBox(2.8, 2.2, 0.14, 0, 1.3, fz + 0.08, '#1e3a5f');
  struct.addBox(3.1, 2.4, 0.18, 0, 1.3, fz + 0.02, '#4a2e18');
  addFramedWindow(struct, emissive, -4.4, 1.55, fz + 0.08, 2.0, 1.35, 'front');
  addFramedWindow(struct, emissive, 4.4, 1.55, fz + 0.08, 2.0, 1.35, 'front');
  addFramedWindow(struct, emissive, -4.2, 4.6, fz + 0.02, 2.0, 1.4, 'front');
  addFramedWindow(struct, emissive, 4.2, 4.6, fz + 0.02, 2.0, 1.4, 'front');
  addFramedWindow(struct, emissive, -4.0, 4.6, -fz - 0.02, 2.0, 1.4, 'back');
  addFramedWindow(struct, emissive, 4.0, 4.6, -fz - 0.02, 2.0, 1.4, 'back');

  // Signature red ESF banner/fascia (#dc2626) with white star/crest accent on +Z gable
  struct.addBox(6.8, 1.5, 0.3, 0, wallH + 1.05, fz + 0.16, '#dc2626');
  struct.addCylinder(0.55, 0.55, 0.14, 6, -2.2, wallH + 1.05, fz + 0.32, '#f8fafc', Math.PI / 2, 0, 0);
  struct.addBox(3.4, 0.35, 0.14, 0.65, wallH + 1.05, fz + 0.32, '#f8fafc');
  // Red porch canopy
  struct.addBox(w - 1.4, 0.24, 2.8, 0, 3.6, fz + 1.35, '#dc2626', 0.24, 0, 0);

  // Twin red slalom flags on poles
  for (const sx of [-1, 1]) {
    const fx = sx * (w * 0.46);
    const flZ = fz + 3.6;
    struct.addCylinder(0.07, 0.09, 4.6, 6, fx, 2.3, flZ, '#e2e8f0');
    struct.addBox(0.95, 0.68, 0.08, fx + sx * -0.48, 4.1, flZ, '#dc2626');
    struct.addBox(0.45, 0.24, 0.1, fx + sx * -0.48, 4.1, flZ, '#f8fafc');
  }

  // Gentle gabled red-and-white beginner entry arch in front of the +Z facade
  const archZ = fz + 4.4;
  const archHalfW = 3.2;
  for (const sx of [-1, 1]) {
    struct.addBox(0.32, 3.2, 0.32, sx * archHalfW, 1.6, archZ, '#f8fafc');
    struct.addBox(0.38, 0.7, 0.38, sx * archHalfW, 0.35, archZ, '#dc2626');
    struct.addBox(3.65, 0.34, 0.36, sx * (archHalfW * 0.52), 3.65, archZ, '#dc2626', 0, 0, -sx * 0.28);
  }
  struct.addBox(2.2, 0.55, 0.4, 0, 4.12, archZ, '#f8fafc');
  struct.addBox(1.8, 0.3, 0.44, 0, 4.12, archZ, '#dc2626');
}

function buildDepot(
  plinth: GeometryCollector,
  struct: GeometryCollector,
  emissive: GeometryCollector,
  glass: GeometryCollector,
): void {
  const dims = DIMS.depot;
  addSavoyardShell(plinth, struct, 'depot', dims);
  const { width: w, depth: d, wallHeight: wallH } = dims;
  const fz = d * 0.5;

  // Two wide ribbed steel bay doors on +Z
  const doorW = 6.8;
  const doorH = 4.6;
  for (const dx of [-4.4, 4.4]) {
    struct.addBox(doorW, doorH, 0.16, dx, doorH * 0.5, fz + 0.1, '#334155');
    for (let ry = 0.6; ry < doorH - 0.3; ry += 0.65) {
      struct.addBox(doorW - 0.3, 0.1, 0.22, dx, ry, fz + 0.14, '#475569');
    }
    // High glass clerestory transom strip in bay doors
    glass.addBox(doorW - 0.6, 0.55, 0.2, dx, doorH - 0.75, fz + 0.15, '#1e3a5f');
  }

  // Yellow-and-black hazard safety lintel across both bays
  const lintelY = doorH + 0.35;
  struct.addBox(w * 0.84, 0.58, 0.42, 0, lintelY, fz + 0.22, '#eab308');
  for (let bx = -w * 0.36; bx <= w * 0.37; bx += 1.6) {
    struct.addBox(0.55, 0.59, 0.44, bx, lintelY, fz + 0.22, '#1e293b', 0, 0, 0.35);
  }

  // Upper workshop windows
  addFramedWindow(struct, emissive, -5.2, 6.6, fz + 0.04, 2.2, 1.15, 'front', false);
  addFramedWindow(struct, emissive, 5.2, 6.6, fz + 0.04, 2.2, 1.15, 'front', false);
  addFramedWindow(struct, emissive, -w * 0.5 - 0.02, 5.8, 0, 2.2, 1.3, 'left', false);
  addFramedWindow(struct, emissive, w * 0.5 + 0.02, 5.8, 0, 2.2, 1.3, 'right', false);

  // Cylindrical steel/yellow fuel tank beside the building (-X side)
  const tankX = -w * 0.5 - 2.3;
  struct.addBox(2.2, 0.45, 4.2, tankX, 0.22, -1.0, '#64748b');
  struct.addCylinder(1.05, 1.05, 3.8, 12, tankX, 1.48, -1.0, '#eab308', Math.PI / 2, 0, 0);
  struct.addCylinder(1.08, 1.08, 0.14, 12, tankX, 1.48, -2.1, '#334155', Math.PI / 2, 0, 0);
  struct.addCylinder(1.08, 1.08, 0.14, 12, tankX, 1.48, 0.1, '#334155', Math.PI / 2, 0, 0);

  // Parked compact snowcat (dameuse) silhouette on front apron (+Z)
  const catX = 4.5;
  const catZ = fz + 4.4;
  struct.addBox(0.75, 0.72, 3.4, catX - 1.15, 0.36, catZ, '#1e293b');
  struct.addBox(0.75, 0.72, 3.4, catX + 1.15, 0.36, catZ, '#1e293b');
  struct.addBox(2.0, 0.52, 2.8, catX, 0.65, catZ - 0.1, '#334155');
  struct.addBox(1.85, 1.25, 1.65, catX, 1.48, catZ + 0.2, '#dc2626');
  glass.addBox(1.75, 0.78, 1.25, catX, 1.6, catZ + 0.45, '#111c2d');
  // Front snow plow blade
  struct.addBox(3.4, 0.75, 0.24, catX, 0.42, catZ + 2.15, '#eab308', 0.2, 0, 0);
  // Roof amber beacon on garage
  struct.addCylinder(0.28, 0.28, 0.2, 10, -w * 0.32, wallH + 1.9, 0, '#334155');
  emissive.addCylinder(0.22, 0.24, 0.42, 10, -w * 0.32, wallH + 2.2, 0, '#facc15');
}

function buildPatrolHut(
  plinth: GeometryCollector,
  struct: GeometryCollector,
  emissive: GeometryCollector,
  glass: GeometryCollector,
): void {
  const dims = DIMS.patrol_hut;
  addSavoyardShell(plinth, struct, 'patrol_hut', dims);
  const { width: w, depth: d, wallHeight: wallH, roofPitchH } = dims;
  const fz = d * 0.5;

  // Timber front porch & rescue door
  struct.addBox(w + 0.6, 0.38, 2.2, 0, 0.19, fz + 1.1, '#7c5333');
  struct.addBox(w + 0.6, 1.2, 2.0, 0, -0.58, fz + 1.1, '#7c8594');
  glass.addBox(1.6, 2.0, 0.12, -1.6, 1.25, fz + 0.08, '#1e3a5f');
  struct.addBox(1.85, 2.2, 0.16, -1.6, 1.25, fz + 0.02, '#4a2e18');
  addFramedWindow(struct, emissive, 2.5, 1.5, fz + 0.08, 1.9, 1.3, 'front');
  addFramedWindow(struct, emissive, -2.5, 4.4, fz + 0.02, 1.7, 1.2, 'front');
  addFramedWindow(struct, emissive, 2.5, 4.4, fz + 0.02, 1.7, 1.2, 'front');
  addFramedWindow(struct, emissive, -w * 0.5 - 0.02, 4.2, 0, 1.7, 1.2, 'left');
  addFramedWindow(struct, emissive, w * 0.5 + 0.02, 4.2, 0, 1.7, 1.2, 'right');

  // Raised red/white Alpine cross emblem on +Z gable
  struct.addBox(2.4, 2.4, 0.24, 0, wallH + 1.15, fz + 0.14, '#dc2626');
  struct.addBox(1.55, 0.48, 0.14, 0, wallH + 1.15, fz + 0.29, '#f8fafc');
  struct.addBox(0.48, 1.55, 0.14, 0, wallH + 1.15, fz + 0.29, '#f8fafc');

  // Raised red/white Alpine cross emblem on roof slope (+X side)
  const roofSlopeAngle = Math.atan2(roofPitchH, w * 0.5 + 1.35);
  const rx = w * 0.24;
  const ry = wallH + roofPitchH * 0.55 + 0.42;
  struct.addBox(2.3, 0.18, 2.3, rx, ry, 0.4, '#dc2626', 0, 0, -roofSlopeAngle);
  struct.addBox(1.5, 0.22, 0.46, rx, ry + 0.04, 0.4, '#f8fafc', 0, 0, -roofSlopeAngle);
  struct.addBox(0.46, 0.22, 1.5, rx, ry + 0.04, 0.4, '#f8fafc', 0, 0, -roofSlopeAngle);

  // Leaned rescue skis & rescue toboggan at porch
  for (let i = 0; i < 4; i++) {
    struct.addBox(0.16, 1.9, 0.06, 3.6 + i * 0.28, 1.2, fz + 0.5, i % 2 === 0 ? '#dc2626' : '#f8fafc', -0.24, 0, 0);
  }
  struct.addBox(1.05, 0.24, 2.3, -4.1, 0.5, fz + 1.25, '#dc2626', 0, 0.15, 0);
  struct.addBox(0.9, 0.18, 2.1, -4.1, 0.62, fz + 1.25, '#f8fafc', 0, 0.15, 0);

  // Rooftop wind/weather mast (pole, anemometer cross-arm, wind vane, mini solar panel, red beacon)
  const mastX = -w * 0.28;
  const mastZ = -d * 0.18;
  const mastBaseY = wallH + 1.9;
  const mastH = 6.2;
  struct.addCylinder(0.08, 0.14, mastH, 6, mastX, mastBaseY + mastH * 0.5, mastZ, '#cbd5e1');
  // Anemometer cross-arm & cups
  struct.addBox(1.6, 0.07, 0.07, mastX, mastBaseY + mastH - 1.1, mastZ, '#64748b');
  struct.addSphere(0.12, 6, 6, mastX - 0.8, mastBaseY + mastH - 1.1, mastZ, '#f8fafc');
  struct.addSphere(0.12, 6, 6, mastX + 0.8, mastBaseY + mastH - 1.1, mastZ, '#f8fafc');
  // Wind vane
  struct.addBox(0.06, 0.28, 0.9, mastX, mastBaseY + mastH - 0.5, mastZ, '#eab308');
  // Mini solar panel angled toward south (+Z)
  struct.addBox(1.05, 0.08, 0.85, mastX, mastBaseY + 2.6, mastZ + 0.45, '#1e3a8a', 0.65, 0, 0);
  // Glowing red emissive beacon at mast apex
  emissive.addSphere(0.24, 8, 8, mastX, mastBaseY + mastH + 0.2, mastZ, '#ef4444');
}

// ---------------------------------------------------------------------------
// Public Factory
// ---------------------------------------------------------------------------

export function createVillageBuildingResources(
  type: BuildingAssetType,
): VillageBuildingResources {
  const plinth = new GeometryCollector();
  const struct = new GeometryCollector();
  const emissive = new GeometryCollector();
  const glass = new GeometryCollector();

  switch (type) {
    case 'cafe':
      buildCafe(plinth, struct, emissive, glass);
      break;
    case 'rental':
      buildRental(plinth, struct, emissive, glass);
      break;
    case 'lodging':
      buildLodging(plinth, struct, emissive, glass);
      break;
    case 'esf_school':
      buildEsfSchool(plinth, struct, emissive, glass);
      break;
    case 'depot':
      buildDepot(plinth, struct, emissive, glass);
      break;
    case 'patrol_hut':
      buildPatrolHut(plinth, struct, emissive, glass);
      break;
  }

  const plinthGeometry = plinth.build(`village-${type}-plinth`);
  const plinthMaterial = new THREE.MeshStandardMaterial({
    name: `mat-village-${type}-plinth`,
    vertexColors: true,
    roughness: 0.92,
    metalness: 0.04,
  });

  const structureGeometry = struct.build(`village-${type}-struct`);
  const structureMaterial = new THREE.MeshStandardMaterial({
    name: `mat-village-${type}-struct`,
    vertexColors: true,
    roughness: 0.82,
    metalness: 0.08,
  });

  const emissiveGeometry = emissive.build(`village-${type}-emissive`);
  const emissiveMaterial = new THREE.MeshStandardMaterial({
    name: `mat-village-${type}-emissive`,
    vertexColors: true,
    emissive: '#fbbf24',
    emissiveIntensity: 0.9,
    roughness: 0.25,
  });

  const glassGeometry = glass.build(`village-${type}-glass`);
  const glassMaterial = new THREE.MeshStandardMaterial({
    name: `mat-village-${type}-glass`,
    vertexColors: true,
    roughness: 0.18,
    metalness: 0.5,
    transparent: true,
    opacity: 0.78,
  });

  let disposed = false;
  return {
    structureGeometry,
    structureMaterial,
    emissiveGeometry,
    emissiveMaterial,
    glassGeometry,
    glassMaterial,
    plinthGeometry,
    plinthMaterial,
    dispose() {
      if (disposed) return;
      disposed = true;
      structureGeometry.dispose();
      structureMaterial.dispose();
      emissiveGeometry.dispose();
      emissiveMaterial.dispose();
      glassGeometry.dispose();
      glassMaterial.dispose();
      plinthGeometry.dispose();
      plinthMaterial.dispose();
    },
  };
}
