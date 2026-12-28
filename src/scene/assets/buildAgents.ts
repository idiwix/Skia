/**
 * src/scene/assets/buildAgents.ts
 *
 * Pure Three.js procedural Alpine agent models:
 * - Skier (~1.75 m tall, y=0 bottom, facing +Z, separate tintable jacketGeometry)
 * - Dameuse / Snowcat (~4.6 m wide x 6.2 m long x 2.85 m tall, y=0 bottom, facing +Z)
 * - Pisteur / Ski Patrol (~1.8 m tall, y=0 bottom, facing +Z, red jacket + chest/back white cross + radio antenna)
 *
 * Zero React, zero sim/store/DOM imports.
 */
import * as THREE from 'three';

export interface SkierResources {
  bodyGeometry: THREE.BufferGeometry;
  bodyMaterial: THREE.MeshStandardMaterial;
  jacketGeometry: THREE.BufferGeometry;
  jacketMaterial: THREE.MeshStandardMaterial;
  dispose(): void;
}

export interface DameuseResources {
  bodyGeometry: THREE.BufferGeometry;
  bodyMaterial: THREE.MeshStandardMaterial;
  glassGeometry: THREE.BufferGeometry;
  glassMaterial: THREE.MeshStandardMaterial;
  emissiveGeometry: THREE.BufferGeometry;
  emissiveMaterial: THREE.MeshStandardMaterial;
  dispose(): void;
}

export interface PisteurResources {
  geometry: THREE.BufferGeometry;
  material: THREE.MeshStandardMaterial;
  dispose(): void;
}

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

  build(name: string, withColors = true): THREE.BufferGeometry {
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
    if (withColors) {
      geo.setAttribute(
        'color',
        new THREE.Float32BufferAttribute(this.colors, 3),
      );
    }
    geo.computeBoundingBox();
    geo.computeBoundingSphere();
    return geo;
  }
}

function addHumanSkierBase(
  col: GeometryCollector,
  jacketCol: GeometryCollector | null,
  opts: {
    pantsColor: string;
    helmetColor: string;
    gogglesColor: string;
    skiColor: string;
    jacketColor: string;
    heightScale: number;
  },
): void {
  const s = opts.heightScale;

  // 1. Two carving skis with upturned front tips resting at y = 0
  for (const side of [-1, 1]) {
    const sx = side * 0.15;
    col.addBox(0.11, 0.03, 1.5, sx, 0.015, 0.0, opts.skiColor);
    // Upturned front ski tip (+Z)
    col.addBox(0.1, 0.025, 0.22, sx, 0.065, 0.82, opts.skiColor, -0.45, 0, 0);
    // Bindings & boots
    col.addBox(0.1, 0.05, 0.28, sx, 0.05, -0.02, '#1e293b');
    col.addBox(0.11, 0.22, 0.26, sx, 0.17, -0.02, '#334155', 0.12, 0, 0);
    // Lower leg (shin angled forward in skiing stance)
    col.addCylinder(0.068, 0.058, 0.42 * s, 6, sx, 0.44 * s, 0.03, opts.pantsColor, 0.24, 0, 0);
    // Upper leg (thigh angled back to hip)
    col.addCylinder(0.082, 0.068, 0.42 * s, 6, sx, 0.78 * s, 0.01, opts.pantsColor, -0.28, 0, 0);

    // Ski pole & snow basket
    col.addCylinder(0.014, 0.011, 1.15 * s, 5, side * 0.36, 0.56 * s, -0.08, '#cbd5e1', -0.28, 0, side * 0.08);
    col.addCylinder(0.048, 0.048, 0.02, 6, side * 0.4, 0.08, -0.24, '#1e293b', -0.28, 0, side * 0.08);
    // Gloves
    col.addSphere(0.058, 6, 5, side * 0.31, 0.98 * s, 0.18, '#1e293b');
  }

  // Pelvis / waist
  col.addBox(0.36, 0.16 * s, 0.22, 0, 0.94 * s, -0.05, opts.pantsColor);

  // 2. Sculpted insulated ski jacket torso + collar + upper sleeves
  const jc = jacketCol ?? col;
  jc.addBox(0.42, 0.5 * s, 0.25, 0, 1.2 * s, 0.01, opts.jacketColor, 0.18, 0, 0);
  // Collar
  jc.addCylinder(0.11, 0.14, 0.1 * s, 8, 0, 1.46 * s, 0.06, opts.jacketColor);
  // Upper & lower sleeves angled forward holding poles
  for (const side of [-1, 1]) {
    jc.addCylinder(
      0.065,
      0.055,
      0.34 * s,
      6,
      side * 0.27,
      1.26 * s,
      0.06,
      opts.jacketColor,
      0.52,
      0,
      -side * 0.22,
    );
    jc.addCylinder(
      0.052,
      0.045,
      0.28 * s,
      6,
      side * 0.3,
      1.08 * s,
      0.16,
      opts.jacketColor,
      1.1,
      0,
      0,
    );
  }

  // 3. Head, face, helmet & goggles
  col.addSphere(0.115, 8, 6, 0, 1.59 * s, 0.08, '#fed7aa');
  // Helmet dome
  col.addSphere(0.135, 8, 6, 0, 1.63 * s, 0.07, opts.helmetColor);
  // Goggles across front of helmet
  col.addBox(0.19, 0.07, 0.08, 0, 1.61 * s, 0.18, opts.gogglesColor);
}

// ---------------------------------------------------------------------------
// 1. Skier (~1.75 m tall)
// ---------------------------------------------------------------------------

export function createSkierResources(): SkierResources {
  const bodyCol = new GeometryCollector();
  const jacketCol = new GeometryCollector();

  addHumanSkierBase(bodyCol, jacketCol, {
    pantsColor: '#1e293b',
    helmetColor: '#f8fafc',
    gogglesColor: '#f97316',
    skiColor: '#ef4444',
    jacketColor: '#ffffff',
    heightScale: 1.0,
  });

  const bodyGeometry = bodyCol.build('agent-skier-body', true);
  const bodyMaterial = new THREE.MeshStandardMaterial({
    name: 'mat-agent-skier-body',
    vertexColors: true,
    roughness: 0.65,
    metalness: 0.1,
  });

  // Neutral white jacketGeometry without vertexColors so instanceColor tints cleanly
  const jacketGeometry = jacketCol.build('agent-skier-jacket', false);
  const jacketMaterial = new THREE.MeshStandardMaterial({
    name: 'mat-agent-skier-jacket',
    color: '#ffffff',
    vertexColors: false,
    roughness: 0.58,
    metalness: 0.05,
  });

  let disposed = false;
  return {
    bodyGeometry,
    bodyMaterial,
    jacketGeometry,
    jacketMaterial,
    dispose() {
      if (disposed) return;
      disposed = true;
      bodyGeometry.dispose();
      bodyMaterial.dispose();
      jacketGeometry.dispose();
      jacketMaterial.dispose();
    },
  };
}

// ---------------------------------------------------------------------------
// 2. Dameuse / Groomer (~4.6 m wide x 6.2 m long x 2.85 m tall)
// ---------------------------------------------------------------------------

export function createDameuseResources(): DameuseResources {
  const bodyCol = new GeometryCollector();
  const glassCol = new GeometryCollector();
  const emissiveCol = new GeometryCollector();

  // 1. Wide ribbed rubber tracks (left & right track pods at x = +/- 1.38, y = 0..0.88)
  for (const side of [-1, 1]) {
    const tx = side * 1.38;
    // Main rubber track belt loop
    bodyCol.addBox(1.12, 0.72, 3.65, tx, 0.4, 0, '#1e293b');
    // Front & rear sprockets rounding the tracks
    bodyCol.addCylinder(0.38, 0.38, 1.08, 10, tx, 0.4, 1.82, '#334155', 0, 0, Math.PI / 2);
    bodyCol.addCylinder(0.38, 0.38, 1.08, 10, tx, 0.4, -1.82, '#334155', 0, 0, Math.PI / 2);
    // Inner bogie wheels
    for (const bz of [-1.05, -0.35, 0.35, 1.05]) {
      bodyCol.addCylinder(0.28, 0.28, 1.16, 8, tx, 0.34, bz, '#475569', 0, 0, Math.PI / 2);
    }
    // Raised steel grouser ribs along top & front of tracks
    for (let gz = -1.6; gz <= 1.65; gz += 0.45) {
      bodyCol.addBox(1.16, 0.06, 0.1, tx, 0.78, gz, '#64748b');
    }
  }

  // 2. Central chassis & engine bay
  bodyCol.addBox(1.75, 0.56, 3.9, 0, 0.68, -0.1, '#334155');
  // Rear sloped red/orange Alpine engine deck & exhaust stack
  bodyCol.addBox(1.9, 0.92, 1.95, 0, 1.32, -1.02, '#dc2626');
  bodyCol.addBox(1.94, 0.14, 1.98, 0, 1.76, -1.02, '#ea580c');
  bodyCol.addCylinder(0.09, 0.11, 0.95, 8, -0.68, 2.15, -1.45, '#1e293b');
  // Winch / crane arm detail on rear deck
  bodyCol.addBox(0.32, 0.42, 0.85, 0, 1.95, -1.25, '#475569', 0.25, 0, 0);

  // 3. Sloped red Alpine operator cab (y = 0.96..2.65)
  bodyCol.addBox(2.25, 0.52, 2.05, 0, 1.22, 0.62, '#dc2626');
  // Cab roof & corner pillars framing panoramic windshield
  bodyCol.addBox(2.18, 0.2, 1.92, 0, 2.52, 0.52, '#f8fafc');
  bodyCol.addBox(2.24, 0.12, 1.98, 0, 2.4, 0.52, '#dc2626');
  for (const sx of [-1, 1]) {
    bodyCol.addBox(0.14, 1.05, 0.14, sx * 1.02, 1.94, 1.48, '#1e293b', -0.18, 0, 0);
    bodyCol.addBox(0.14, 1.05, 0.14, sx * 1.02, 1.94, -0.34, '#dc2626');
  }
  // Cab windshield & side windows (in glassGeometry)
  glassCol.addBox(1.92, 0.96, 0.14, 0, 1.96, 1.46, '#111c2d', -0.18, 0, 0);
  for (const sx of [-1, 1]) {
    glassCol.addBox(0.12, 0.92, 1.62, sx * 1.01, 1.96, 0.56, '#111c2d');
  }

  // 4. Articulated curved front snow-plow blade (~4.55 m wide at z ≈ +2.75)
  // Hydraulic push-frame & arms
  for (const sx of [-0.62, 0.62]) {
    bodyCol.addBox(0.16, 0.16, 1.35, sx, 0.45, 2.05, '#334155', 0.12, 0, 0);
  }
  bodyCol.addBox(1.65, 0.22, 0.25, 0, 0.56, 2.48, '#475569');
  // Main curved steel plow moldboard + angled side wings
  bodyCol.addBox(3.5, 0.95, 0.22, 0, 0.52, 2.75, '#f59e0b', 0.22, 0, 0);
  bodyCol.addBox(3.54, 0.18, 0.26, 0, 0.12, 2.86, '#1e293b', 0.22, 0, 0);
  for (const side of [-1, 1]) {
    bodyCol.addBox(0.68, 0.95, 0.22, side * 1.98, 0.52, 2.88, '#eab308', 0.22, side * -0.42, 0);
  }

  // 5. Rear cylindrical snow-tiller & grooved finisher comb roller bar (z ≈ -2.55 to -3.08)
  bodyCol.addBox(1.4, 0.16, 0.9, 0, 0.52, -2.18, '#334155', -0.15, 0, 0);
  bodyCol.addBox(4.35, 0.36, 0.52, 0, 0.38, -2.62, '#dc2626');
  bodyCol.addCylinder(0.22, 0.22, 4.3, 10, 0, 0.24, -2.62, '#334155', 0, 0, Math.PI / 2);
  // Grooved finisher comb flap
  bodyCol.addBox(4.45, 0.1, 0.42, 0, 0.14, -2.92, '#1e293b', -0.25, 0, 0);

  // 6. Roof amber beacon light bar + front headlight lenses (emissiveGeometry)
  emissiveCol.addBox(1.25, 0.22, 0.28, 0, 2.74, 0.72, '#f59e0b');
  for (const sx of [-0.72, 0.72]) {
    emissiveCol.addBox(0.28, 0.18, 0.12, sx, 1.24, 1.66, '#fef9c3');
    emissiveCol.addBox(0.22, 0.16, 0.12, sx, 2.42, 1.48, '#fef9c3');
  }

  const bodyGeometry = bodyCol.build('agent-dameuse-body', true);
  const bodyMaterial = new THREE.MeshStandardMaterial({
    name: 'mat-agent-dameuse-body',
    vertexColors: true,
    roughness: 0.52,
    metalness: 0.36,
  });

  const glassGeometry = glassCol.build('agent-dameuse-glass', true);
  const glassMaterial = new THREE.MeshStandardMaterial({
    name: 'mat-agent-dameuse-glass',
    vertexColors: true,
    roughness: 0.14,
    metalness: 0.6,
  });

  const emissiveGeometry = emissiveCol.build('agent-dameuse-emissive', true);
  const emissiveMaterial = new THREE.MeshStandardMaterial({
    name: 'mat-agent-dameuse-emissive',
    vertexColors: true,
    emissive: '#fbbf24',
    emissiveIntensity: 1.0,
    roughness: 0.2,
  });

  let disposed = false;
  return {
    bodyGeometry,
    bodyMaterial,
    glassGeometry,
    glassMaterial,
    emissiveGeometry,
    emissiveMaterial,
    dispose() {
      if (disposed) return;
      disposed = true;
      bodyGeometry.dispose();
      bodyMaterial.dispose();
      glassGeometry.dispose();
      glassMaterial.dispose();
      emissiveGeometry.dispose();
      emissiveMaterial.dispose();
    },
  };
}

// ---------------------------------------------------------------------------
// 3. Pisteur / Ski Patrol (~1.8 m tall, bright red jacket + chest/back white cross)
// ---------------------------------------------------------------------------

export function createPisteurResources(): PisteurResources {
  const col = new GeometryCollector();
  const s = 1.03; // ~1.80 m tall

  addHumanSkierBase(col, null, {
    pantsColor: '#0f172a',
    helmetColor: '#dc2626',
    gogglesColor: '#111c2d',
    skiColor: '#1e293b',
    jacketColor: '#dc2626',
    heightScale: s,
  });

  // Raised white Swiss/Alpine cross emblem on chest (+Z)
  col.addBox(0.22, 0.065, 0.04, 0, 1.24 * s, 0.15, '#f8fafc', 0.18, 0, 0);
  col.addBox(0.065, 0.22, 0.04, 0, 1.24 * s, 0.15, '#f8fafc', 0.18, 0, 0);

  // Small dark rescue/radio backpack on back (-Z) with white cross on rear & angled whip antenna
  col.addBox(0.32, 0.42 * s, 0.16, 0, 1.18 * s, -0.17, '#1e293b', 0.18, 0, 0);
  col.addBox(0.2, 0.06, 0.03, 0, 1.22 * s, -0.26, '#f8fafc', 0.18, 0, 0);
  col.addBox(0.06, 0.2, 0.03, 0, 1.22 * s, -0.26, '#f8fafc', 0.18, 0, 0);
  // Angled radio whip antenna
  col.addCylinder(0.01, 0.016, 0.58, 5, -0.11, 1.56 * s, -0.19, '#cbd5e1', -0.22, 0, 0.14);

  const geometry = col.build('agent-pisteur', true);
  const material = new THREE.MeshStandardMaterial({
    name: 'mat-agent-pisteur',
    vertexColors: true,
    roughness: 0.6,
    metalness: 0.08,
  });

  let disposed = false;
  return {
    geometry,
    material,
    dispose() {
      if (disposed) return;
      disposed = true;
      geometry.dispose();
      material.dispose();
    },
  };
}
