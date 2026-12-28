import * as THREE from 'three';

/**
 * Modern fixed-back chairlift chair (2, 4 or 6 seats).
 *
 * Conventions
 * - Origin = cable centre at the grip. The chair hangs below it, down to y ≈ -3.55.
 * - The cable runs along Z and riders face +Z (direction of travel).
 * - The hanger bows out sideways near the grip so it can pass the sheave trains.
 *   With the default `outwardSide: 1`, it bows towards local +X: place chairs
 *   travelling +Z on the +X cable, and rotate returning chairs by PI around Y.
 *   If your lift turns the other way, use `outwardSide: -1`.
 */

export interface ChairliftChairOptions {
  /** Number of seats. Default: 4. */
  seats?: 2 | 4 | 6;
  /** Safety bar position. Default: 'down'. */
  safetyBar?: 'down' | 'up';
  /** Side towards which the hanger bows, away from the towers. Default: 1. */
  outwardSide?: 1 | -1;
  /** Accent colour on the top of the backrests. Default: '#c8402f'. */
  accentColor?: THREE.ColorRepresentation;
}

export interface ChairliftChairResources {
  /** Grip, hanger, frame and safety bar. */
  frameGeometry: THREE.BufferGeometry;
  frameMaterial: THREE.MeshStandardMaterial;
  /** Padded seats and backrests. */
  seatGeometry: THREE.BufferGeometry;
  seatMaterial: THREE.MeshStandardMaterial;
  /** Light snow on the frame and backrests. */
  snowGeometry: THREE.BufferGeometry;
  snowMaterial: THREE.MeshStandardMaterial;
  /** Overall width in metres. */
  width: number;
  /** Total triangles across the three geometries. */
  triangleCount: number;
  dispose(): void;
}

type ColorSource = THREE.Color | ((centroid: THREE.Vector3) => THREE.Color);

const SEAT_PITCH = 0.5;
const SEAT_Y = -3.1;
const FRAME_TOP_Y = -1.8;
const PIVOT_Y = -2.3;
const PIVOT_Z = -0.42;
const BAR_RAISE_ANGLE = THREE.MathUtils.degToRad(85);

const STEEL = new THREE.Color('#b4bdc4');
const DARK_STEEL = new THREE.Color('#3b444b');
const RUBBER = new THREE.Color('#1d2226');
const PADDING = new THREE.Color('#2a3036');
const SNOW = new THREE.Color('#eef4f8');

const v3 = (x: number, y: number, z: number) => new THREE.Vector3(x, y, z);

/** Merges parts into one non-indexed geometry with one flat colour per triangle. */
class PartCollector {
  private readonly positions: number[] = [];
  private readonly normals: number[] = [];
  private readonly colors: number[] = [];

  /** Adds a part and disposes the source geometry. */
  add(source: THREE.BufferGeometry, color: ColorSource): void {
    const geometry = source.index ? source.toNonIndexed() : source;
    const position = geometry.getAttribute('position');
    const normal = geometry.getAttribute('normal');
    const centroid = new THREE.Vector3();
    const vertex = new THREE.Vector3();

    for (let i = 0; i < position.count; i += 3) {
      centroid.set(0, 0, 0);
      for (let j = i; j < i + 3; j++) {
        vertex.fromBufferAttribute(position, j);
        centroid.add(vertex);
        this.positions.push(vertex.x, vertex.y, vertex.z);
        this.normals.push(normal.getX(j), normal.getY(j), normal.getZ(j));
      }
      centroid.divideScalar(3);

      const c = typeof color === 'function' ? color(centroid) : color;
      for (let j = 0; j < 3; j++) this.colors.push(c.r, c.g, c.b);
    }

    if (geometry !== source) geometry.dispose();
    source.dispose();
  }

  build(name: string): THREE.BufferGeometry {
    const geometry = new THREE.BufferGeometry();
    geometry.name = name;
    geometry.setAttribute('position', new THREE.Float32BufferAttribute(this.positions, 3));
    geometry.setAttribute('normal', new THREE.Float32BufferAttribute(this.normals, 3));
    geometry.setAttribute('color', new THREE.Float32BufferAttribute(this.colors, 3));
    geometry.computeBoundingBox();
    geometry.computeBoundingSphere();
    return geometry;
  }
}

function tube(
  points: THREE.Vector3[],
  radius: number,
  segments: number,
  sides: number,
): THREE.BufferGeometry {
  const curve = new THREE.CatmullRomCurve3(points, false, 'centripetal');
  return new THREE.TubeGeometry(curve, segments, radius, sides, false);
}

/** Capped cylinder between two points. */
function rod(
  from: THREE.Vector3,
  to: THREE.Vector3,
  radius: number,
  sides = 6,
): THREE.BufferGeometry {
  const direction = to.clone().sub(from);
  const length = direction.length();
  const rotation = new THREE.Quaternion().setFromUnitVectors(
    v3(0, 1, 0),
    direction.divideScalar(length),
  );
  const middle = from.clone().add(to).multiplyScalar(0.5);
  return new THREE.CylinderGeometry(radius, radius, length, sides, 1)
    .applyQuaternion(rotation)
    .translate(middle.x, middle.y, middle.z);
}

function box(
  width: number,
  height: number,
  depth: number,
  center: THREE.Vector3,
): THREE.BufferGeometry {
  return new THREE.BoxGeometry(width, height, depth).translate(center.x, center.y, center.z);
}

/** Smooths gentle curves on a non-indexed geometry while keeping hard edges. */
function applyCreasedNormals(geometry: THREE.BufferGeometry, creaseDegrees: number): void {
  const position = geometry.getAttribute('position');
  const minDot = Math.cos(THREE.MathUtils.degToRad(creaseDegrees));
  const faces: { unit: THREE.Vector3; weighted: THREE.Vector3 }[] = [];
  const facesByPoint = new Map<string, typeof faces>();
  const key = (i: number) =>
    [position.getX(i), position.getY(i), position.getZ(i)]
      .map((value) => Math.round(value * 1e4))
      .join(',');

  const a = new THREE.Vector3();
  const b = new THREE.Vector3();
  const c = new THREE.Vector3();

  for (let i = 0; i < position.count; i += 3) {
    a.fromBufferAttribute(position, i);
    b.fromBufferAttribute(position, i + 1);
    c.fromBufferAttribute(position, i + 2);
    const weighted = b.clone().sub(a).cross(c.clone().sub(a));
    const face = { unit: weighted.clone().normalize(), weighted };
    faces.push(face);

    for (let j = i; j < i + 3; j++) {
      const k = key(j);
      const shared = facesByPoint.get(k);
      if (shared) shared.push(face);
      else facesByPoint.set(k, [face]);
    }
  }

  const normals = new Float32Array(position.count * 3);
  const sum = new THREE.Vector3();

  faces.forEach((face, faceIndex) => {
    for (let j = 0; j < 3; j++) {
      const vertexIndex = faceIndex * 3 + j;
      sum.set(0, 0, 0);
      for (const other of facesByPoint.get(key(vertexIndex)) ?? []) {
        if (other.unit.dot(face.unit) >= minDot) sum.add(other.weighted);
      }
      if (sum.lengthSq() === 0) sum.copy(face.unit);
      sum.normalize().toArray(normals, vertexIndex * 3);
    }
  });

  geometry.setAttribute('normal', new THREE.BufferAttribute(normals, 3));
}

/** One moulded seat: a curved cushion flowing into the backrest. */
function createSeatPad(centerX: number): THREE.BufferGeometry {
  const halfThickness = 0.035;
  const bevel = 0.016;
  const width = SEAT_PITCH - 0.035;
  const samples = 8;

  // Side profile. Shape X is -Z in the scene because of the rotation below.
  const profile = new THREE.SplineCurve([
    new THREE.Vector2(-0.31, -0.05),
    new THREE.Vector2(-0.24, 0),
    new THREE.Vector2(0, -0.02),
    new THREE.Vector2(0.17, -0.035),
    new THREE.Vector2(0.27, 0.06),
    new THREE.Vector2(0.32, 0.28),
    new THREE.Vector2(0.37, 0.6),
  ]);

  const upper: THREE.Vector2[] = [];
  const lower: THREE.Vector2[] = [];
  for (let i = 0; i <= samples; i++) {
    const t = i / samples;
    const point = profile.getPoint(t);
    const tangent = profile.getTangent(t);
    const offset = new THREE.Vector2(-tangent.y, tangent.x).multiplyScalar(halfThickness);
    upper.push(point.clone().add(offset));
    lower.push(point.clone().sub(offset));
  }

  const depth = width - bevel * 2;
  const geometry = new THREE.ExtrudeGeometry(
    new THREE.Shape([...lower, ...upper.reverse()]),
    {
      depth,
      steps: 1,
      bevelEnabled: true,
      bevelSegments: 1,
      bevelSize: bevel,
      bevelThickness: bevel,
      bevelOffset: -bevel,
    },
  );

  geometry.translate(0, 0, -depth / 2);
  geometry.rotateY(Math.PI / 2);
  geometry.translate(centerX, SEAT_Y, 0);
  applyCreasedNormals(geometry, 50);
  return geometry;
}

/** Low half-dome of snow whose open base sits inside its support. */
function snowCap(
  center: THREE.Vector3,
  radii: THREE.Vector3,
  sides: number,
): THREE.BufferGeometry {
  return new THREE.SphereGeometry(1, sides, 3, 0, Math.PI * 2, 0, Math.PI / 2)
    .scale(radii.x, radii.y, radii.z)
    .translate(center.x, center.y, center.z);
}

function addGripAndHanger(frame: PartCollector, side: 1 | -1): void {
  // Detachable grip clamped around the cable.
  frame.add(box(0.15, 0.17, 0.46, v3(0, -0.01, 0)), DARK_STEEL);
  frame.add(box(0.2, 0.11, 0.24, v3(side * 0.13, -0.05, 0)), STEEL);
  frame.add(
    rod(v3(side * 0.2, 0.02, -0.15), v3(side * 0.2, 0.02, 0.15), 0.045, 8),
    RUBBER,
  );

  // Single curved arm, clear of the sheaves near the cable.
  frame.add(
    tube(
      [
        v3(side * 0.1, -0.05, 0),
        v3(side * 0.31, -0.14, 0),
        v3(side * 0.38, -0.5, 0),
        v3(side * 0.27, -1.05, 0),
        v3(side * 0.06, -1.5, 0),
        v3(0, FRAME_TOP_Y, 0),
      ],
      0.046,
      16,
      7,
    ),
    STEEL,
  );

  // Damped joint between the arm and the frame.
  frame.add(box(0.2, 0.13, 0.13, v3(0, FRAME_TOP_Y + 0.01, 0)), DARK_STEEL);
}

function addBail(frame: PartCollector, halfWidth: number): void {
  // Right half of the hoop, from under the seat to just before the centre.
  const half = [
    v3(halfWidth, SEAT_Y - 0.1, 0.3),
    v3(halfWidth, SEAT_Y - 0.1, -0.1),
    v3(halfWidth, SEAT_Y + 0.03, -0.33),
    v3(halfWidth, SEAT_Y + 0.35, -0.4),
    v3(halfWidth, PIVOT_Y, PIVOT_Z),
    v3(halfWidth - 0.03, -2.0, -0.25),
    v3(halfWidth - 0.25, FRAME_TOP_Y - 0.02, -0.04),
  ];
  const mirrored = half.map((p) => v3(-p.x, p.y, p.z)).reverse();
  frame.add(tube([...half, v3(0, FRAME_TOP_Y, 0), ...mirrored], 0.034, 42, 6), STEEL);

  for (const x of [-halfWidth, halfWidth]) {
    // End plugs close the open tube ends.
    frame.add(rod(v3(x, SEAT_Y - 0.1, 0.285), v3(x, SEAT_Y - 0.1, 0.325), 0.04), RUBBER);
  }

  // Cross tubes carrying the cushions and backrests.
  frame.add(
    rod(v3(-halfWidth, SEAT_Y - 0.085, 0.1), v3(halfWidth, SEAT_Y - 0.085, 0.1), 0.025),
    DARK_STEEL,
  );
  frame.add(
    rod(v3(-halfWidth, SEAT_Y + 0.35, -0.39), v3(halfWidth, SEAT_Y + 0.35, -0.39), 0.025),
    DARK_STEEL,
  );
}

function addSafetyBar(
  frame: PartCollector,
  seats: number,
  halfWidth: number,
  raised: boolean,
): void {
  const angle = raised ? -BAR_RAISE_ANGLE : 0;
  const cos = Math.cos(angle);
  const sin = Math.sin(angle);

  // Points are described with the bar down, then rotated around the pivot axis.
  const place = (x: number, y: number, z: number) => {
    const dy = y - PIVOT_Y;
    const dz = z - PIVOT_Z;
    return v3(x, PIVOT_Y + dy * cos - dz * sin, PIVOT_Z + dy * sin + dz * cos);
  };

  const armX = halfWidth + 0.055;
  const lapY = SEAT_Y + 0.3;
  const lapZ = 0.38;
  const footY = SEAT_Y - 0.42;
  const footZ = 0.52;

  frame.add(
    tube(
      [
        place(-armX, PIVOT_Y, PIVOT_Z),
        place(-armX, PIVOT_Y - 0.14, -0.05),
        place(-armX + 0.02, lapY + 0.05, lapZ - 0.08),
        place(-armX + 0.14, lapY, lapZ),
        place(0, lapY, lapZ),
        place(armX - 0.14, lapY, lapZ),
        place(armX - 0.02, lapY + 0.05, lapZ - 0.08),
        place(armX, PIVOT_Y - 0.14, -0.05),
        place(armX, PIVOT_Y, PIVOT_Z),
      ],
      0.021,
      28,
      5,
    ),
    STEEL,
  );

  // Pivot hubs.
  for (const side of [-1, 1]) {
    frame.add(
      rod(
        v3(side * (halfWidth - 0.01), PIVOT_Y, PIVOT_Z),
        v3(side * (armX + 0.03), PIVOT_Y, PIVOT_Z),
        0.052,
        8,
      ),
      DARK_STEEL,
    );
  }

  // One stem and footrest for each pair of seats.
  const pairs = seats / 2;
  for (let i = 0; i < pairs; i++) {
    const x = (i - (pairs - 1) / 2) * SEAT_PITCH * 2;
    frame.add(rod(place(x, lapY, lapZ), place(x, footY, footZ), 0.02), STEEL);
    frame.add(
      rod(place(x - 0.38, footY, footZ), place(x + 0.38, footY, footZ), 0.028),
      RUBBER,
    );
    for (const side of [-1, 1]) {
      frame.add(
        rod(
          place(x + side * 0.08, lapY, lapZ),
          place(x + side * 0.4, lapY, lapZ),
          0.034,
        ),
        RUBBER,
      );
    }
  }
}

function triangles(geometry: THREE.BufferGeometry): number {
  return geometry.getAttribute('position').count / 3;
}

export function createChairliftChairResources(
  options: ChairliftChairOptions = {},
): ChairliftChairResources {
  const {
    seats = 4,
    safetyBar = 'down',
    outwardSide = 1,
    accentColor = '#c8402f',
  } = options;

  const halfWidth = (seats * SEAT_PITCH) / 2 + 0.06;
  const accent = new THREE.Color(accentColor);

  const frame = new PartCollector();
  addGripAndHanger(frame, outwardSide);
  addBail(frame, halfWidth);
  addSafetyBar(frame, seats, halfWidth, safetyBar === 'up');

  const upholstery = new PartCollector();
  const snow = new PartCollector();

  for (let i = 0; i < seats; i++) {
    const x = (i - (seats - 1) / 2) * SEAT_PITCH;
    upholstery.add(createSeatPad(x), (centroid) =>
      centroid.y > SEAT_Y + 0.49 ? accent : PADDING,
    );

    // Slight variation so the row of caps does not look stamped.
    const variation = 0.5 + 0.5 * Math.sin(i * 2.4 + 0.8);
    snow.add(
      snowCap(
        v3(x + (variation - 0.5) * 0.04, SEAT_Y + 0.592, -0.369),
        v3(0.17 + variation * 0.035, 0.035 + variation * 0.018, 0.036),
        8,
      ),
      SNOW,
    );
  }

  // Snow on top of the hoop, either side of the hanger, and on the grip.
  const hoopSnowLength = Math.min(0.32, halfWidth * 0.3);
  for (const side of [-1, 1]) {
    snow.add(
      snowCap(
        v3(side * (0.13 + hoopSnowLength), FRAME_TOP_Y + 0.015, -0.006),
        v3(hoopSnowLength, 0.05, 0.036),
        8,
      ),
      SNOW,
    );
  }
  snow.add(snowCap(v3(0, 0.07, 0), v3(0.07, 0.04, 0.2), 8), SNOW);

  const frameGeometry = frame.build('chairlift-chair-frame');
  const seatGeometry = upholstery.build('chairlift-chair-seats');
  const snowGeometry = snow.build('chairlift-chair-snow');

  const frameMaterial = new THREE.MeshStandardMaterial({
    name: 'chairlift-chair-frame',
    vertexColors: true,
    metalness: 0.35,
    roughness: 0.48,
  });
  const seatMaterial = new THREE.MeshStandardMaterial({
    name: 'chairlift-chair-seats',
    vertexColors: true,
    metalness: 0,
    roughness: 0.82,
  });
  const snowMaterial = new THREE.MeshStandardMaterial({
    name: 'chairlift-chair-snow',
    vertexColors: true,
    metalness: 0,
    roughness: 0.92,
  });

  return {
    frameGeometry,
    frameMaterial,
    seatGeometry,
    seatMaterial,
    snowGeometry,
    snowMaterial,
    width: (halfWidth + 0.085) * 2,
    triangleCount:
      triangles(frameGeometry) + triangles(seatGeometry) + triangles(snowGeometry),
    dispose() {
      frameGeometry.dispose();
      frameMaterial.dispose();
      seatGeometry.dispose();
      seatMaterial.dispose();
      snowGeometry.dispose();
      snowMaterial.dispose();
    },
  };
}