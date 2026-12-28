/**
 * src/scene/assets/buildLiftAssets.ts
 *
 * Pure Three.js procedural French Alps ski-lift 3D assets:
 * - Carriers: 4-seat fixed chair, 6-seat detachable express chair, 8-seat gondola, 10-seat express gondola
 * - Pylons: Concrete footing, tapered octagonal galvanized mast, cross-arm catwalk, 6-wheel sheave battery
 * - Terminal Stations: Foundation plinth, timber/steel drive house, spoked bullwheel, pitched slate+snow gable roof
 *
 * Zero React, zero sim/store/DOM imports. Every asset factory exports a dispose() helper.
 */
import * as THREE from 'three';

export type LiftAssetType =
  | 'chair_fixed'
  | 'gondola'
  | 'chair_detach'
  | 'gondola_express';

export interface StationDimensions {
  width: number;
  length: number;
  cableHeight: number;
  trackGauge: number;
  accentColor: string;
}

export interface LiftCarrierResources {
  bodyGeometry: THREE.BufferGeometry;
  bodyMaterial: THREE.MeshStandardMaterial;
  glassGeometry?: THREE.BufferGeometry;
  glassMaterial?: THREE.MeshStandardMaterial;
  dispose(): void;
}

export interface LiftPylonResources {
  footingGeometry: THREE.BufferGeometry;
  footingMaterial: THREE.MeshStandardMaterial;
  mastGeometry: THREE.BufferGeometry;
  mastMaterial: THREE.MeshStandardMaterial;
  crossArmGeometry: THREE.BufferGeometry;
  crossArmMaterial: THREE.MeshStandardMaterial;
  sheaveGeometry: THREE.BufferGeometry;
  sheaveMaterial: THREE.MeshStandardMaterial;
  mastRefHeight: number;
  dispose(): void;
}

export interface LiftStationResources {
  structureGeometry: THREE.BufferGeometry;
  structureMaterial: THREE.MeshStandardMaterial;
  glassGeometry: THREE.BufferGeometry;
  glassMaterial: THREE.MeshStandardMaterial;
  emissiveGeometry: THREE.BufferGeometry;
  emissiveMaterial: THREE.MeshStandardMaterial;
  dispose(): void;
}

type ColorInput = string | number | THREE.Color;
type ColorCallback = (
  x: number,
  y: number,
  z: number,
  nx: number,
  ny: number,
  nz: number,
  out: THREE.Color,
) => void;

/**
 * Merges temporary BufferGeometries into a single non-indexed BufferGeometry
 * with guaranteed normals, baked vertex colors, and disposed temporary buffers.
 */
class GeometryCollector {
  private readonly positions: number[] = [];
  private readonly normals: number[] = [];
  private readonly colors: number[] = [];
  private readonly tmpColor = new THREE.Color();

  add(geo: THREE.BufferGeometry, color: ColorInput | ColorCallback): void {
    const g = geo.index ? geo.toNonIndexed() : geo;
    if (!g.getAttribute('normal')) {
      g.computeVertexNormals();
    }
    const pos = g.getAttribute('position');
    const norm = g.getAttribute('normal');
    const isFn = typeof color === 'function';
    if (!isFn) {
      this.tmpColor.set(color);
    }

    for (let i = 0; i < pos.count; i++) {
      const x = pos.getX(i);
      const y = pos.getY(i);
      const z = pos.getZ(i);
      const nx = norm.getX(i);
      const ny = norm.getY(i);
      const nz = norm.getZ(i);
      this.positions.push(x, y, z);
      this.normals.push(nx, ny, nz);
      if (isFn) {
        color(x, y, z, nx, ny, nz, this.tmpColor);
      }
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
    color: ColorInput | ColorCallback,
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
    color: ColorInput | ColorCallback,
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

  addTube(
    points: THREE.Vector3[],
    tubularSegs: number,
    radius: number,
    radialSegs: number,
    color: ColorInput,
  ): void {
    const curve = new THREE.CatmullRomCurve3(points);
    const g = new THREE.TubeGeometry(curve, tubularSegs, radius, radialSegs, false);
    this.add(g, color);
  }

  /** Adds a solid triangular gable prism extruded along Z from -halfD to +halfD. */
  addGablePrism(
    halfW: number,
    height: number,
    depth: number,
    baseY: number,
    centerZ: number,
    color: ColorInput | ColorCallback,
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
    if (this.positions.length > 0) {
      geo.computeBoundingBox();
      geo.computeBoundingSphere();
    } else {
      geo.boundingBox = new THREE.Box3();
      geo.boundingSphere = new THREE.Sphere();
    }
    return geo;
  }
}

// ---------------------------------------------------------------------------
// 1. Lift Carriers (anchored at cable grip (0,0,0), hanging y < 0, facing +Z)
// ---------------------------------------------------------------------------

function buildChairCarrier(isDetachable: boolean): LiftCarrierResources {
  const col = new GeometryCollector();
  const seatWidth = isDetachable ? 3.1 : 2.2;
  const seatCount = isDetachable ? 6 : 4;

  // Cable grip clamp at (0, 0, 0)
  col.addBox(0.28, 0.18, 0.62, 0, 0, 0, '#1e293b');
  if (isDetachable) {
    // Express spring-box & guide roller assembly
    col.addBox(0.38, 0.24, 0.44, -0.08, -0.08, 0, '#475569');
    col.addBox(0.14, 0.14, 0.26, -0.26, -0.04, 0.14, '#f59e0b');
    col.addCylinder(0.1, 0.1, 0.1, 8, -0.24, 0.04, -0.18, '#eab308', 0, 0, Math.PI / 2);
  } else {
    col.addCylinder(0.11, 0.11, 0.28, 8, -0.06, -0.04, 0, '#475569', Math.PI / 2, 0, 0);
  }

  // Curved tubular steel hanger arm bowing slightly outward (-X) and behind backrest (-Z)
  const armRadius = isDetachable ? 0.082 : 0.068;
  col.addTube(
    [
      new THREE.Vector3(0, -0.06, 0),
      new THREE.Vector3(-0.36, -0.45, -0.12),
      new THREE.Vector3(-0.48, -1.12, -0.32),
      new THREE.Vector3(-0.22, -1.78, -0.42),
      new THREE.Vector3(0, -2.14, -0.4),
    ],
    10,
    armRadius,
    5,
    '#64748b',
  );

  // Under-seat suspension spine & cross frame
  col.addBox(seatWidth * 0.88, 0.09, 0.1, 0, -2.42, -0.14, '#334155');
  col.addBox(0.1, 0.34, 0.1, 0, -2.26, -0.36, '#475569');

  // Padded bench seats (segmented cushions for recognizable chair silhouette)
  const benchY = -2.32;
  const padW = (seatWidth - 0.16) / seatCount;
  const seatBaseColor = isDetachable ? '#1d4ed8' : '#1e3a8a';
  const backColor = isDetachable ? '#dc2626' : '#2563eb';
  const frameColor = '#1e293b';

  col.addBox(seatWidth, 0.08, 0.64, 0, benchY - 0.06, -0.04, frameColor);
  for (let i = 0; i < seatCount; i++) {
    const sx = -seatWidth * 0.5 + 0.08 + padW * (i + 0.5);
    col.addBox(padW * 0.9, 0.12, 0.58, sx, benchY + 0.03, -0.02, seatBaseColor);
    // Backrest cushion bolster
    col.addBox(
      padW * 0.9,
      0.58,
      0.13,
      sx,
      benchY + 0.42,
      -0.31,
      isDetachable && (i === 0 || i === seatCount - 1) ? '#f8fafc' : backColor,
      -0.12,
      0,
      0,
    );
  }

  // Backrest rear shell bar
  col.addBox(seatWidth + 0.04, 0.1, 0.08, 0, benchY + 0.68, -0.39, '#334155');

  // Side armrests & guard bars
  for (const side of [-1, 1]) {
    const ax = side * (seatWidth * 0.5 + 0.04);
    col.addBox(0.08, 0.52, 0.08, ax, benchY + 0.24, -0.28, '#475569');
    col.addBox(0.08, 0.08, 0.58, ax, benchY + 0.46, -0.04, '#1e293b');
  }

  // Lowered safety bar (in front of riders at +Z) + footrest struts & footrest bar
  const barY = -1.94;
  const barZ = 0.28;
  col.addBox(seatWidth - 0.08, 0.06, 0.06, 0, barY, barZ, '#e2e8f0');

  const strutOffsets = isDetachable ? [-0.95, 0, 0.95] : [-0.62, 0.62];
  for (const ox of strutOffsets) {
    col.addBox(0.055, 1.15, 0.055, ox, -2.51, barZ - 0.02, '#cbd5e1', 0.04, 0, 0);
  }

  // Footrest bar at y ≈ -3.1
  col.addBox(seatWidth * 0.86, 0.06, 0.16, 0, -3.08, 0.25, '#94a3b8');

  const bodyGeometry = col.build(`carrier-${isDetachable ? 'chair_detach' : 'chair_fixed'}`);
  const bodyMaterial = new THREE.MeshStandardMaterial({
    name: `mat-carrier-${isDetachable ? 'chair_detach' : 'chair_fixed'}`,
    vertexColors: true,
    roughness: 0.44,
    metalness: 0.3,
  });

  let disposed = false;
  return {
    bodyGeometry,
    bodyMaterial,
    dispose() {
      if (disposed) return;
      disposed = true;
      bodyGeometry.dispose();
      bodyMaterial.dispose();
    },
  };
}

function buildGondolaCarrier(isExpress: boolean): LiftCarrierResources {
  const bodyCol = new GeometryCollector();
  const glassCol = new GeometryCollector();

  const radius = isExpress ? 1.32 : 1.14;
  const zStretch = isExpress ? 1.2 : 1.16;
  const roofY = -1.46;
  const beltY = -2.84;
  const bottomY = isExpress ? -3.92 : -3.72;
  const glassH = isExpress ? 1.16 : 1.02;
  const lowerH = beltY - bottomY;

  const hullColor = isExpress ? '#4c1d95' : '#dc2626';
  const accentColor = isExpress ? '#6d28d9' : '#b91c1c';
  const roofColor = '#f1f5f9';
  const trimColor = '#f8fafc';
  const rubberColor = '#1e293b';

  // Detachable roof clamp at (0, 0, 0)
  bodyCol.addBox(0.36, 0.22, 0.78, 0, 0, 0, '#1e293b');
  bodyCol.addBox(0.46, 0.24, 0.44, -0.1, -0.08, 0, '#475569');
  if (isExpress) {
    bodyCol.addBox(0.16, 0.16, 0.56, -0.28, -0.04, 0, '#a78bfa');
  } else {
    bodyCol.addBox(0.14, 0.14, 0.28, -0.26, -0.04, 0, '#ef4444');
  }

  // Curved steel hanger arm bowing slightly outward (-X) then centering on roof
  bodyCol.addTube(
    [
      new THREE.Vector3(0, -0.06, 0),
      new THREE.Vector3(-0.34, -0.45, 0),
      new THREE.Vector3(-0.38, -0.92, 0),
      new THREE.Vector3(-0.14, -1.28, 0),
      new THREE.Vector3(0, roofY + 0.08, 0),
    ],
    8,
    isExpress ? 0.085 : 0.072,
    5,
    '#64748b',
  );

  // Roof spider bracket
  bodyCol.addBox(0.75, 0.12, 0.75, 0, roofY + 0.08, 0, '#334155');

  // Rounded-octagonal cabin roof cap (angled octagons)
  const addOctSection = (
    c: GeometryCollector,
    rTop: number,
    rBot: number,
    h: number,
    yCenter: number,
    color: ColorInput,
  ) => {
    const g = new THREE.CylinderGeometry(rTop, rBot, h, 8, 1);
    g.rotateY(Math.PI / 8);
    g.scale(1, 1, zStretch);
    g.translate(0, yCenter, 0);
    c.add(g, color);
  };

  // Roof crown & eaves
  addOctSection(bodyCol, radius * 0.72, radius * 0.98, 0.24, roofY - 0.1, roofColor);
  addOctSection(bodyCol, radius * 0.98, radius * 1.02, 0.12, roofY - 0.28, trimColor);

  // Upper structural collar & corner pillars surrounding recessed glass windows
  const glassTopY = roofY - 0.34;
  const glassCenterY = glassTopY - glassH * 0.5;
  addOctSection(bodyCol, radius * 0.96, radius * 0.96, 0.1, glassTopY - 0.04, '#1e293b');

  // 8 corner vertical mullions around the octagonal glass band
  for (let i = 0; i < 8; i++) {
    const a = (i / 8) * Math.PI * 2 + Math.PI / 8;
    const px = Math.cos(a) * radius * 0.96;
    const pz = Math.sin(a) * radius * 0.96 * zStretch;
    bodyCol.addBox(0.11, glassH, 0.11, px, glassCenterY, pz, '#1e293b', 0, -a, 0);
  }

  // Recessed tinted glass cylinder (8 sides matching cabin walls)
  addOctSection(glassCol, radius * 0.91, radius * 0.93, glassH - 0.06, glassCenterY, '#162438');

  // White/silver Alpine belt stripe + rubber bumper
  addOctSection(bodyCol, radius * 1.03, radius * 1.03, 0.16, beltY + 0.08, trimColor);
  addOctSection(bodyCol, radius * 1.04, radius * 1.04, 0.09, beltY - 0.04, rubberColor);

  // Lower sculpted octagonal cabin hull
  addOctSection(
    bodyCol,
    radius * 1.01,
    radius * 0.84,
    lowerH * 0.72,
    beltY - lowerH * 0.36,
    hullColor,
  );
  addOctSection(
    bodyCol,
    radius * 0.84,
    radius * 0.68,
    lowerH * 0.28,
    bottomY + lowerH * 0.14,
    accentColor,
  );

  // External ski-rack pockets on left & right flanks (±X)
  for (const side of [-1, 1]) {
    const rx = side * (radius * 0.99);
    bodyCol.addBox(0.18, 0.56, 0.56, rx, bottomY + 0.62, 0, '#334155');
    bodyCol.addBox(0.2, 0.08, 0.58, rx, bottomY + 0.36, 0, trimColor);
  }

  const tag = isExpress ? 'gondola_express' : 'gondola';
  const bodyGeometry = bodyCol.build(`carrier-${tag}-body`);
  const bodyMaterial = new THREE.MeshStandardMaterial({
    name: `mat-carrier-${tag}-body`,
    vertexColors: true,
    roughness: 0.38,
    metalness: 0.28,
  });

  const glassGeometry = glassCol.build(`carrier-${tag}-glass`);
  const glassMaterial = new THREE.MeshStandardMaterial({
    name: `mat-carrier-${tag}-glass`,
    vertexColors: true,
    roughness: 0.16,
    metalness: 0.55,
  });

  let disposed = false;
  return {
    bodyGeometry,
    bodyMaterial,
    glassGeometry,
    glassMaterial,
    dispose() {
      if (disposed) return;
      disposed = true;
      bodyGeometry.dispose();
      bodyMaterial.dispose();
      glassGeometry.dispose();
      glassMaterial.dispose();
    },
  };
}

export function createLiftCarrierResources(type: LiftAssetType): LiftCarrierResources {
  switch (type) {
    case 'chair_fixed':
      return buildChairCarrier(false);
    case 'chair_detach':
      return buildChairCarrier(true);
    case 'gondola':
      return buildGondolaCarrier(false);
    case 'gondola_express':
      return buildGondolaCarrier(true);
  }
}

// ---------------------------------------------------------------------------
// 2. Lift Pylons (Footing, Tapered Mast, Unit Cross-Arm, 6-Wheel Sheave Cluster)
// ---------------------------------------------------------------------------

export function createLiftPylonResources(): LiftPylonResources {
  const mastRefHeight = 10;

  // A. Beveled concrete footing (-3.4 to +0.55) + bolted steel baseplate + snow mound trim
  const footingCol = new GeometryCollector();
  footingCol.addBox(2.45, 3.3, 2.45, 0, -1.75, 0, '#94a3b8');
  footingCol.addCylinder(1.25, 1.55, 0.65, 8, 0, 0.18, 0, '#cbd5e1', 0, Math.PI / 8, 0);
  // Bolted steel anchor plate
  footingCol.addCylinder(0.95, 1.0, 0.14, 6, 0, 0.52, 0, '#475569', 0, Math.PI / 6, 0);
  // Subtle snow mound collar around base
  footingCol.addCylinder(1.55, 2.15, 0.38, 6, 0, -0.05, 0, '#eaf2fb', 0, Math.PI / 6, 0);
  const footingGeometry = footingCol.build('pylon-footing');
  const footingMaterial = new THREE.MeshStandardMaterial({
    name: 'mat-pylon-footing',
    vertexColors: true,
    roughness: 0.9,
    metalness: 0.06,
  });

  // B. Tapered octagonal galvanized steel mast (y = 0..10), gussets, flanges, lattice collar, ladder
  const mastCol = new GeometryCollector();
  mastCol.addCylinder(0.32, 0.58, mastRefHeight, 8, 0, mastRefHeight * 0.5, 0, '#7c8b9e', 0, Math.PI / 8, 0);

  // Base gusset fins
  for (let i = 0; i < 4; i++) {
    const a = (i / 4) * Math.PI * 2 + Math.PI / 4;
    mastCol.addBox(
      0.08,
      1.25,
      0.42,
      Math.cos(a) * 0.54,
      0.62,
      Math.sin(a) * 0.54,
      '#64748b',
      0,
      -a + Math.PI / 2,
      0,
    );
  }

  // Bolted mid-flange rings
  mastCol.addCylinder(0.56, 0.56, 0.14, 8, 0, 3.3, 0, '#475569', 0, Math.PI / 8, 0);
  mastCol.addCylinder(0.47, 0.47, 0.14, 8, 0, 6.6, 0, '#475569', 0, Math.PI / 8, 0);

  // Diagonal lattice collar near top (y = 8.4..9.8)
  mastCol.addBox(0.86, 0.14, 0.86, 0, 8.45, 0, '#475569');
  mastCol.addBox(0.76, 0.14, 0.76, 0, 9.78, 0, '#475569');
  for (const sx of [-1, 1]) {
    mastCol.addBox(0.08, 1.4, 0.08, sx * 0.38, 9.1, -0.34, '#64748b', 0, 0, sx * 0.22);
    mastCol.addBox(0.08, 1.4, 0.08, sx * 0.38, 9.1, 0.34, '#64748b', 0, 0, -sx * 0.22);
  }

  // Vertical maintenance ladder on -Z face (rails + rungs)
  const ladderZ = -0.58;
  mastCol.addBox(0.06, mastRefHeight - 0.5, 0.06, -0.2, mastRefHeight * 0.5, ladderZ, '#334155');
  mastCol.addBox(0.06, mastRefHeight - 0.5, 0.06, 0.2, mastRefHeight * 0.5, ladderZ, '#334155');
  for (let ry = 0.8; ry < mastRefHeight - 0.6; ry += 1.35) {
    mastCol.addBox(0.42, 0.045, 0.045, 0, ry, ladderZ, '#475569');
  }

  const mastGeometry = mastCol.build('pylon-mast');
  const mastMaterial = new THREE.MeshStandardMaterial({
    name: 'mat-pylon-mast',
    vertexColors: true,
    roughness: 0.48,
    metalness: 0.62,
  });

  // C. Normalized unit-width cross-arm (x in [-0.5, 0.5], scaled in X by trackGaugeM + 1.2)
  const armCol = new GeometryCollector();
  // Main heavy steel I-beam / box girder
  armCol.addBox(1.0, 0.42, 0.58, 0, -0.18, 0, '#475569');
  // Upper & lower I-beam flanges
  armCol.addBox(1.0, 0.08, 0.68, 0, 0.03, 0, '#334155');
  armCol.addBox(1.0, 0.08, 0.68, 0, -0.39, 0, '#334155');
  // Diagonal under-truss knee braces
  armCol.addBox(0.46, 0.1, 0.16, -0.24, -0.58, 0, '#64748b', 0, 0, 0.62);
  armCol.addBox(0.46, 0.1, 0.16, 0.24, -0.58, 0, '#64748b', 0, 0, -0.62);
  // Top maintenance catwalk deck + yellow safety handrail
  armCol.addBox(0.96, 0.08, 0.88, 0, 0.24, -0.12, '#64748b');
  armCol.addBox(0.96, 0.07, 0.06, 0, 1.08, -0.54, '#eab308');
  armCol.addBox(0.96, 0.06, 0.05, 0, 0.68, -0.54, '#eab308');
  for (const px of [-0.46, 0, 0.46]) {
    armCol.addBox(0.04, 0.84, 0.05, px, 0.66, -0.54, '#ca8a04');
  }
  const crossArmGeometry = armCol.build('pylon-crossarm');
  const crossArmMaterial = new THREE.MeshStandardMaterial({
    name: 'mat-pylon-crossarm',
    vertexColors: true,
    roughness: 0.48,
    metalness: 0.6,
  });

  // D. Unscaled single-side 6-wheel sheave battery cluster (aligned along Z, centered at cable y=0)
  const sheaveCol = new GeometryCollector();
  // Rocker balance beams (main upper beam + two lower bogie arms)
  sheaveCol.addBox(0.26, 0.24, 3.2, 0, -0.26, 0, '#475569');
  sheaveCol.addBox(0.22, 0.16, 1.65, 0, -0.12, -0.95, '#64748b');
  sheaveCol.addBox(0.22, 0.16, 1.65, 0, -0.12, 0.95, '#64748b');
  // 6 rubber-rimmed grooved roller wheels aligned along Z
  const wheelZs = [-1.45, -0.87, -0.29, 0.29, 0.87, 1.45];
  for (const wz of wheelZs) {
    // 6-sided rubber roller wheel + steel hub cap
    sheaveCol.addCylinder(0.22, 0.22, 0.14, 6, 0, -0.18, wz, '#1e293b', 0, 0, Math.PI / 2);
    sheaveCol.addBox(0.16, 0.16, 0.16, 0, -0.18, wz, '#94a3b8');
  }
  // Cable catcher horns on outer side + snow cap on main balance beam
  for (const hz of [-1.62, 1.62]) {
    sheaveCol.addBox(0.08, 0.34, 0.1, -0.18, -0.05, hz, '#f59e0b', 0, 0, 0.25);
  }
  sheaveCol.addBox(0.3, 0.08, 2.8, 0, -0.1, 0, '#eef5fc');

  const sheaveGeometry = sheaveCol.build('pylon-sheave');
  const sheaveMaterial = new THREE.MeshStandardMaterial({
    name: 'mat-pylon-sheave',
    vertexColors: true,
    roughness: 0.46,
    metalness: 0.5,
  });

  let disposed = false;
  return {
    footingGeometry,
    footingMaterial,
    mastGeometry,
    mastMaterial,
    crossArmGeometry,
    crossArmMaterial,
    sheaveGeometry,
    sheaveMaterial,
    mastRefHeight,
    dispose() {
      if (disposed) return;
      disposed = true;
      footingGeometry.dispose();
      footingMaterial.dispose();
      mastGeometry.dispose();
      mastMaterial.dispose();
      crossArmGeometry.dispose();
      crossArmMaterial.dispose();
      sheaveGeometry.dispose();
      sheaveMaterial.dispose();
    },
  };
}

// ---------------------------------------------------------------------------
// 3. Lift Terminal Stations (Base & Top, local +Z = cable exit mouth)
// ---------------------------------------------------------------------------

export function createLiftStationResources(
  type: LiftAssetType,
  dims: StationDimensions,
  isTop: boolean,
): LiftStationResources {
  const structCol = new GeometryCollector();
  const glassCol = new GeometryCollector();
  const emissiveCol = new GeometryCollector();

  const isCabin = type === 'gondola' || type === 'gondola_express';
  const w = dims.width;
  const l = dims.length;
  const cableY = dims.cableHeight;
  const bullR = dims.trackGauge * 0.52;

  // 1. Deep leveled stone/concrete foundation plinth skirt (y = -6.5 to 0.2)
  structCol.addBox(w + 1.4, 6.7, l + 1.4, 0, -3.15, 0, '#94a3b8');
  structCol.addBox(w + 1.6, 0.35, l + 1.6, 0, 0.02, 0, '#64748b');

  // 2. Boarding platform deck (y = 0..0.34) with non-slip timber/slate surface & steps
  structCol.addBox(w + 0.8, 0.32, l + 0.8, 0, 0.18, 0, '#475569');
  structCol.addBox(w - 0.6, 0.08, l - 0.6, 0, 0.35, 0, '#8c6239');

  // Boarding entry steps & safety guide rails on entry side
  const sideStepX = isTop ? w * 0.5 + 0.75 : -(w * 0.5 + 0.75);
  structCol.addBox(1.1, 0.24, l * 0.48, sideStepX, 0.12, 0.4, '#64748b');
  for (const rz of [-1.2, 1.2]) {
    structCol.addBox(0.08, 0.95, 0.08, -w * 0.42, 0.82, rz, '#eab308');
    structCol.addBox(0.08, 0.95, 0.08, w * 0.42, 0.82, rz, '#eab308');
  }
  structCol.addBox(0.07, 0.07, 2.5, -w * 0.42, 1.25, 0, '#f59e0b');
  structCol.addBox(0.07, 0.07, 2.5, w * 0.42, 1.25, 0, '#f59e0b');

  // 3. Structural steel portal columns & cross beams supporting bullwheel drive head
  const canopyBaseY = cableY + (isCabin ? 0.85 : 0.75);
  const colPositions: [number, number, number][] = [
    [-w * 0.38, -l * 0.32, 0.55],
    [w * 0.38, -l * 0.32, 0.55],
    [-w * 0.38, l * 0.26, 0.48],
    [w * 0.38, l * 0.26, 0.48],
  ];
  for (const [cx, cz, cw] of colPositions) {
    structCol.addBox(cw, canopyBaseY - 0.3, cw, cx, (canopyBaseY + 0.3) * 0.5, cz, '#475569');
    structCol.addBox(cw + 0.22, 0.25, cw + 0.22, cx, 0.45, cz, '#334155');
  }
  // Central main bullwheel pedestal pier
  structCol.addBox(1.25, cableY - 0.4, 1.45, 0, (cableY + 0.2) * 0.5, -l * 0.14, '#334155');

  // 4. Timber-and-glass French Alps operator control booth (side-mounted on base or compact at top)
  const boothW = isTop ? 2.6 : 3.4;
  const boothH = isTop ? 2.8 : 3.3;
  const boothD = isTop ? 3.4 : 4.6;
  const boothX = -w * 0.5 + boothW * 0.35 - 0.9;
  const boothZ = -l * 0.12;
  const boothBaseY = 0.34;
  // Stone wainscot + dark timber upper wall
  structCol.addBox(boothW, 0.95, boothD, boothX, boothBaseY + 0.48, boothZ, '#7c8594');
  structCol.addBox(boothW - 0.06, boothH - 0.95, boothD - 0.06, boothX, boothBaseY + 0.95 + (boothH - 0.95) * 0.5, boothZ, '#6b4423');
  // Booth pitched slate & snow overhang
  structCol.addBox(boothW + 0.7, 0.26, boothD + 0.7, boothX, boothBaseY + boothH + 0.13, boothZ, '#334155');
  structCol.addBox(boothW + 0.78, 0.16, boothD + 0.78, boothX, boothBaseY + boothH + 0.34, boothZ, '#eef5fc');
  // Warm glowing operator window facing boarding lane (+X) and +Z
  emissiveCol.addBox(0.08, 1.15, boothD * 0.58, boothX + boothW * 0.5 + 0.02, boothBaseY + 1.85, boothZ, '#fef3c7');
  emissiveCol.addBox(boothW * 0.56, 1.15, 0.08, boothX, boothBaseY + 1.85, boothZ + boothD * 0.5 + 0.02, '#fef3c7');

  // 5. Panoramic glazed side enclosure for gondola terminals
  if (isCabin) {
    const wallTop = canopyBaseY - 0.2;
    const wallBot = 2.6;
    const wallH = Math.max(2.2, wallTop - wallBot);
    const wallCenterY = wallBot + wallH * 0.5;
    for (const side of [-1, 1]) {
      const gx = side * (w * 0.43);
      glassCol.addBox(0.14, wallH, l * 0.68, gx, wallCenterY, -l * 0.06, '#162438');
      // Timber/steel window mullions
      for (const mz of [-l * 0.34, -l * 0.06, l * 0.22]) {
        structCol.addBox(0.24, wallH + 0.15, 0.22, gx, wallCenterY, mz, '#334155');
      }
      structCol.addBox(0.26, 0.24, l * 0.7, gx, wallBot, -l * 0.06, '#475569');
    }
    // Rear rounded/angled glass shroud at -Z
    glassCol.addBox(w * 0.84, wallH, 0.14, 0, wallCenterY, -l * 0.4, '#162438');
  }

  // 6. Prominent spoked steel bullwheel at (0, cableY, 0) + drive motor housing
  // Outer rim + inner hub
  structCol.addCylinder(bullR, bullR, 0.28, 20, 0, cableY, 0, '#1e293b');
  structCol.addCylinder(bullR * 0.84, bullR * 0.84, 0.18, 16, 0, cableY, 0, '#334155');
  structCol.addCylinder(0.65, 0.65, 0.52, 12, 0, cableY, 0, '#475569');
  // 6 radial spokes across the bullwheel
  for (let i = 0; i < 6; i++) {
    const a = (i / 6) * Math.PI;
    structCol.addBox(bullR * 1.9, 0.14, 0.16, 0, cableY, 0, '#64748b', 0, a, 0);
  }
  // Overhead drive gearbox & motor block (heavier on base drive station)
  const motorLen = isTop ? 2.1 : 3.2;
  structCol.addBox(2.2, 1.15, motorLen, 0, cableY + 0.75, -l * 0.18, '#334155');

  // 7. Accent-colored Alpine fascia band + overhanging pitched slate gable roof + sculpted snow cap
  const roofW = w + (isCabin ? 1.2 : 0.4);
  const roofL = l + (isCabin ? 1.4 : 0.5);
  const fasciaH = isCabin ? 1.05 : 0.68;
  const roofEaveY = canopyBaseY + fasciaH * 0.5;

  // Accent fascia trim around station canopy
  structCol.addBox(roofW - 0.1, fasciaH, roofL - 0.1, 0, canopyBaseY, 0, dims.accentColor);
  structCol.addBox(roofW + 0.1, 0.18, roofL + 0.1, 0, canopyBaseY - fasciaH * 0.5, 0, '#1e293b');

  // Exposed timber eave purlins under the gable roof
  for (const side of [-1, 1]) {
    structCol.addBox(0.24, 0.28, roofL + 0.4, side * (roofW * 0.42), roofEaveY - 0.08, 0, '#5c3a21');
  }

  // True triangular gable attic fills (front & back)
  const gableH = isCabin ? 2.85 : 2.15;
  structCol.addGablePrism(roofW * 0.48, gableH, roofL - 0.35, roofEaveY, 0, '#5c3a21');

  // Overhanging pitched slate roof slopes & snow cap slabs
  const slopeRun = roofW * 0.5 + 0.9;
  const slopeLen = Math.hypot(slopeRun, gableH);
  const slopeAngle = Math.atan2(gableH, slopeRun);
  for (const side of [-1, 1]) {
    const sx = side * (slopeRun * 0.5 - 0.06);
    const sy = roofEaveY + gableH * 0.5;
    const rz = -side * slopeAngle;
    structCol.addBox(slopeLen, 0.26, roofL + 1.1, sx, sy, 0, '#334155', 0, 0, rz);
    structCol.addBox(slopeLen * 0.97, 0.22, roofL + 0.95, sx, sy + 0.22, 0, '#eef5fb', 0, 0, rz);
  }
  // Snow ridge beam cap
  structCol.addBox(0.55, 0.26, roofL + 1.0, 0, roofEaveY + gableH + 0.14, 0, '#f4f9ff');

  // Station warm entryway portal lights
  emissiveCol.addBox(w * 0.42, 0.16, 0.22, 0, canopyBaseY - fasciaH * 0.5 - 0.12, l * 0.42, '#fde68a');

  const structureGeometry = structCol.build(`station-${type}-${isTop ? 'top' : 'base'}-struct`);
  const structureMaterial = new THREE.MeshStandardMaterial({
    name: `mat-station-${type}-struct`,
    vertexColors: true,
    roughness: 0.68,
    metalness: 0.22,
  });

  const glassGeometry = glassCol.build(`station-${type}-${isTop ? 'top' : 'base'}-glass`);
  const glassMaterial = new THREE.MeshStandardMaterial({
    name: `mat-station-${type}-glass`,
    vertexColors: true,
    roughness: 0.18,
    metalness: 0.55,
    transparent: true,
    opacity: 0.72,
  });

  const emissiveGeometry = emissiveCol.build(`station-${type}-${isTop ? 'top' : 'base'}-emissive`);
  const emissiveMaterial = new THREE.MeshStandardMaterial({
    name: `mat-station-${type}-emissive`,
    vertexColors: true,
    emissive: '#fbbf24',
    emissiveIntensity: 0.85,
    roughness: 0.25,
  });

  let disposed = false;
  return {
    structureGeometry,
    structureMaterial,
    glassGeometry,
    glassMaterial,
    emissiveGeometry,
    emissiveMaterial,
    dispose() {
      if (disposed) return;
      disposed = true;
      structureGeometry.dispose();
      structureMaterial.dispose();
      glassGeometry.dispose();
      glassMaterial.dispose();
      emissiveGeometry.dispose();
      emissiveMaterial.dispose();
    },
  };
}
