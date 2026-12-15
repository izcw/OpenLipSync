import { lightIntervals, type PortraitLight } from './portrait-light.js';
import type { DentalProfile, Projection } from './types.js';
type Surface = (u: number, v: number) => number[];
type Weight = (u: number, v: number) => number;
type ProfilePoint = [number, number];
interface TongueMesh {
  meshes: {
    name: string;
    primitives: { attributes: { POSITION: number; NORMAL: number }; indices: number }[];
  }[];
  accessors: {
    bufferView: number;
    byteOffset?: number;
    type: string;
    componentType: number;
    count: number;
  }[];
  bufferViews: { byteOffset?: number; byteStride?: number }[];
}
// Local units are resting mouth widths. Positive y points down, z into the face.
// A common dental arch can be fitted to each avatar without changing topology.
const vertices: number[] = [],
  faces: number[] = [],
  tongueEdges: number[] = [],
  tonguePoints: number[] = [];
function surface(
  cols: number,
  rows: number,
  point: Surface,
  color: Surface,
  jaw: number | Weight,
  normalSign = 1,
  kind = 0,
) {
  const start = vertices.length / 11;
  for (let j = 0; j <= rows; j++)
    for (let i = 0; i <= cols; i++) {
      const u = i / cols,
        v = j / rows,
        p = point(u, v);
      const a = point(u + 0.0001, Math.min(0.9999, Math.max(0.0001, v))),
        b = point(u - 0.0001, Math.min(0.9999, Math.max(0.0001, v)));
      const c = point(u, Math.min(1, v + 0.0001)),
        d = point(u, Math.max(0, v - 0.0001));
      const dx = a.map((n, k) => n - b[k]),
        dy = c.map((n, k) => n - d[k]);
      const normal = [
        dx[1] * dy[2] - dx[2] * dy[1],
        dx[2] * dy[0] - dx[0] * dy[2],
        dx[0] * dy[1] - dx[1] * dy[0],
      ];
      const length = Math.hypot(...normal) || 1;
      vertices.push(
        ...p,
        ...normal.map((n) => (normalSign * n) / length),
        ...color(u, v),
        typeof jaw === 'function' ? jaw(u, v) : jaw,
        kind,
      );
      if (i < cols && j < rows) {
        const h = start + j * (cols + 1) + i,
          k = h + cols + 1;
        faces.push(h, h + 1, k, k, h + 1, k + 1);
      }
    }
}
// Symmetric presentation dentition. Use arc distance so the contact width of
// each crown carries across the bend from the incisors to the molars.
const shapePower = (x: number, p: number) => Math.sign(x) * Math.abs(x) ** p;
// Same surface in the oral mesh and in the tongue contact solver.
function archHollow(x: number, z: number) {
  return Math.max(0, 1 - (x / 0.43) ** 2) * Math.min(1, Math.max(0, (z - 0.18) / 0.19));
}
// The vault rises across the midline and falls again into the soft palate.
function palateRise(x: number, z: number) {
  const arch = Math.max(0, 1 - (x / 0.47) ** 2);
  return arch * 0.098 * Math.exp(-(((z - 0.68) / 0.35) ** 2));
}
export function tongueCeiling(x: number, z: number) {
  const rear = smooth(Math.max(0, Math.min(1, (z - 0.82) / 0.36)));
  return -0.128 - 0.062 * archHollow(x, z) - palateRise(x, z) + 0.026 * rear;
}
// Continuous palate, floor and buccal lining. All boundaries are evaluated
// from the same surfaces, including the posterior closure and the cut faces.
const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
const blendPoint = (a: number[], b: number[], t: number) => a.map((c, k) => lerp(c, b[k], t));
const smooth = (t: number) => t * t * (3 - 2 * t);
const mucosa = () => [0.63, 0.33, 0.36],
  muscle = () => [0.62, 0.31, 0.33];
const cutTissue = (_u: number, v: number) => [0.77, 0.5 - 0.045 * Math.sin(v * Math.PI), 0.47];
function plate(lower: boolean, side: number, along: number, outer: number) {
  const front = (lower ? 0.219 : 0.189) + 0.53 * (1 - Math.sqrt(Math.max(0, 1 - side * side)));
  const end = 1.28 - 0.14 * side * side;
  const z = lerp(front, end, along),
    rear = smooth(Math.max(0, (along - 0.61) / 0.39));
  const extent = 0.48 + 0.019 * Math.sin(along * Math.PI) - 0.073 * rear;
  const x = side * (extent + outer * 0.027);
  const h = archHollow(x, z),
    mid = 1 - side * side;
  const rugae =
    0.0035 * (1 + Math.cos(65 * z - 5 * side * side)) * Math.exp(-((z - 0.37) ** 2) / 0.01) * mid * mid;
  const retromolar = smooth(Math.min(1, Math.max(0, (z - 0.9) / 0.38)));
  const inner = lower ? 0.218 + 0.062 * h + 0.038 * retromolar : tongueCeiling(x, z) - rugae;
  // The anterior end lies inside the gingival ridge. Build thickness
  // progressively behind it to avoid a second shelf below the gum.
  const thickness = lerp(0.013, 0.053 + 0.024 * mid + 0.028 * rear, smooth(Math.min(1, along / 0.24)));
  return [x, inner + (lower ? 1 : -1) * outer * thickness, z + outer * 0.032 * rear];
}
for (const lower of [false, true]) {
  const w = Number(lower),
    sign = lower ? 1 : -1;
  for (const outside of [0, 1]) {
    surface(
      outside ? 36 : 56,
      outside ? 24 : 42,
      (u, v) => plate(lower, 2 * u - 1, v, outside),
      outside ? muscle : mucosa,
      w,
      sign * (outside ? -1 : 1),
    );
  }
  // Round the anterior edge into the gingiva. No free sheet edges remain.
  surface(
    56,
    10,
    (u, v) => {
      const side = 2 * u - 1,
        t = (1 - Math.cos(v * Math.PI)) / 2,
        p = plate(lower, side, 0, t);
      p[2] -= 0.01 * Math.sin(v * Math.PI);
      return p;
    },
    mucosa,
    w,
  );
  surface(
    64,
    12,
    (u, v) => plate(lower, 0, u, v),
    (u, v) => {
      // Mucosa on both sides of the hard palate; its posterior continuation
      // and the floor of the mouth contain soft tissue.
      const tissue = cutTissue(u, v);
      const core = Math.sin(Math.PI * v) ** 1.4 * (1 - smooth(Math.min(1, Math.max(0, (u - 0.48) / 0.23))));
      return lower ? tissue : blendPoint(tissue, [0.86, 0.73, 0.63], core);
    },
    w,
    1,
    2,
  );
}
const wallWeight = (_u: number, v: number) => (1 - Math.cos(Math.PI * v)) * 0.5;
function cheek(side: number, along: number, height: number, outside: number) {
  const angle = Math.PI * height,
    t = (1 - Math.cos(angle)) * 0.5;
  const p = blendPoint(plate(false, side, along, outside), plate(true, side, along, outside), t);
  const curve = Math.sin(angle);
  p[0] += side * (0.025 + 0.017 * outside) * curve;
  // The cheek turns around the retromolar region; the front edge leaves
  // the anterior teeth exposed in the dissection view.
  p[2] += lerp(0.082, 0.075, smooth(along)) * curve;
  if (!outside) {
    // The tonsil is embedded in the lateral wall between the two pillars.
    const fossa = Math.exp(-(((p[2] - 1.105) / 0.052) ** 2) - ((p[1] + 0.012) / 0.074) ** 2);
    p[0] -= side * 0.031 * fossa * curve;
  }
  return p;
}
for (const side of [-1, 1]) {
  for (const outside of [0, 1]) {
    surface(
      40,
      24,
      (u, v) => cheek(side, u, v, outside),
      outside ? muscle : mucosa,
      wallWeight,
      side * (outside ? -1 : 1),
      outside ? 4 : 0,
    );
  }
  surface(
    12,
    24,
    (u, v) => {
      const p = cheek(side, 0, v, (1 - Math.cos(Math.PI * u)) * 0.5);
      p[2] -= 0.01 * Math.sin(Math.PI * u);
      return p;
    },
    mucosa,
    wallWeight,
  );
}
function posterior(side: number, height: number, outside: number) {
  const angle = Math.PI * height,
    t = (1 - Math.cos(angle)) * 0.5;
  const p = blendPoint(plate(false, side, 1, outside), plate(true, side, 1, outside), t);
  const arch = Math.sin(angle);
  p[0] += side * (0.025 + 0.017 * outside) * arch;
  p[2] += (0.075 + 0.075 * (1 - side * side)) * arch;
  return p;
}
for (const outside of [0, 1])
  surface(
    56,
    20,
    (u, v) => posterior(2 * u - 1, v, outside),
    outside
      ? muscle
      : (u, v) => {
          const recess = Math.sin(Math.PI * u) ** 2 * Math.sin(Math.PI * v);
          return [0.53 - 0.18 * recess, 0.265 - 0.13 * recess, 0.29 - 0.13 * recess];
        },
    wallWeight,
    outside ? 1 : -1,
  );
surface(18, 20, (u, v) => posterior(0, v, u), cutTissue, wallWeight, 1, 2);

// The uvula grows out of the posterior midline of the soft palate.
// Share the same longitudinal profile with its sagittal cut face.
function uvularProfile(v: number) {
  const z = 1.165 + 0.019 * smooth(v);
  const y = tongueCeiling(0, 1.165) - 0.021 + 0.151 * v;
  // A broad palatal attachment flows into a fleshy, rounded free end.
  const base = 0.052 * Math.exp(-((v / 0.29) ** 2));
  const bulb = 0.029 + 0.006 * smooth(v);
  const radius = (base + bulb) * Math.sqrt(Math.max(0, 1 - v ** 6));
  return { z, y, radius };
}
surface(
  32,
  28,
  (u, v) => {
    const { z, y, radius } = uvularProfile(v),
      angle = 2 * Math.PI * u;
    return [radius * Math.cos(angle), y, z + 0.79 * radius * Math.sin(angle)];
  },
  mucosa,
  0,
);
surface(
  2,
  28,
  (u, v) => {
    const { z, y, radius } = uvularProfile(v);
    return [0, y, z + (2 * u - 1) * 0.79 * radius];
  },
  cutTissue,
  0,
  1,
  2,
);
for (const side of [-1, 1]) {
  // Attach both folds to the buccal mucosa with the wall's own jaw weights.
  for (const along of [0.6, 0.79]) {
    surface(
      12,
      26,
      (u, v) => {
        const p = cheek(side, along + 0.045 * (2 * u - 1) + 0.034 * v, v, 0);
        p[0] -= side * 0.017 * Math.sin(Math.PI * u) ** 2 * Math.sin(Math.PI * v);
        return p;
      },
      mucosa,
      wallWeight,
      side,
    );
  }
}

const centralEdges: number[][] = [];
// Conservative front envelope of the actual crowns across the dental arch.
// Include adjacent samples so the contact surface covers triangle interiors.
const crownBins = Array.from({ length: 2 }, () =>
  Array.from({ length: 64 }, () => [Infinity, -Infinity, Infinity]),
);
const crownBin = (x: number) => Math.min(63, Math.floor(Math.abs(x) * 112));
// For a single jaw angle thousands of lip vertices touch the same 64
// sections. Keep one envelope per loaded anatomy, not one per pose or frame.
// Doubles preserve the precision of the original collision calculation.
const crownEnvelope = new Float64Array(64 * 6);
let lastSin = NaN,
  lastCos = NaN;
function updateCrownEnvelope(sin: number, cos: number) {
  lastSin = sin;
  lastCos = cos;
  for (let i = 0; i < 64; i++) {
    const base = i * 6;
    const [upperLo, upperHi, upperZ] = crownBins[0][i];
    const [top, bottom, front] = crownBins[1][i];
    crownEnvelope[base] = upperLo;
    crownEnvelope[base + 1] = upperHi;
    crownEnvelope[base + 2] = upperZ;
    if (!Number.isFinite(front)) {
      crownEnvelope[base + 3] = Infinity;
      crownEnvelope[base + 4] = -Infinity;
      crownEnvelope[base + 5] = Infinity;
      continue;
    }
    crownEnvelope[base + 3] = (top + 0.05) * cos - (front - 0.78) * sin - 0.05;
    crownEnvelope[base + 4] = (bottom + 0.05) * cos - (front - 0.78) * sin - 0.05;
    crownEnvelope[base + 5] = (top + 0.05) * sin + (front - 0.78) * cos + 0.78;
  }
}
function archLimit(base: number, y: number) {
  const outside = Math.max(crownEnvelope[base] - y, y - crownEnvelope[base + 1], 0);
  return outside < 0.05 ? crownEnvelope[base + 2] - 0.003 + outside * outside * 75 : Infinity;
}
export function crownLimit(x: number, y: number, sin: number, cos: number) {
  if (sin !== lastSin || cos !== lastCos) updateCrownEnvelope(sin, cos);
  const base = crownBin(x) * 6;
  return Math.min(archLimit(base, y), archLimit(base + 3, y));
}
// Landmarks on the actual rigid central incisor, in resting mouth widths.
export let upperLabialFace: number[];
// Per-crown coordinates are independent of the hinge and camera.
const crowns: { start: number; cols: number; rows: number; index: number }[] = [];
function buildArch(lower: boolean) {
  const widths = lower
    ? [0.092, 0.099, 0.105, 0.103, 0.105, 0.136, 0.13]
    : [0.124, 0.104, 0.108, 0.098, 0.098, 0.135, 0.126];
  const total = widths.reduce((sum, w) => sum + w, 0);
  const radius = lower ? 0.423 : 0.443,
    depth = 0.67;
  const arc = (angle: number) => [
    radius * Math.sin(angle),
    0.158 + (lower ? 0.033 : 0) + depth * (1 - Math.cos(angle)),
  ];
  const lengths = [0],
    steps = 128;
  for (let i = 1; i <= steps; i++) {
    const [x, z] = arc((i * Math.PI * 0.53) / steps),
      [px, pz] = arc(((i - 1) * Math.PI * 0.53) / steps);
    lengths.push(lengths[i - 1] + Math.hypot(x - px, z - pz));
  }
  function arch(distance: number, radial: number) {
    const length = Math.min(lengths[steps], (Math.abs(distance) * lengths[steps]) / total);
    let lo = 0,
      hi = steps;
    while (hi - lo > 1) {
      const m = (lo + hi) >> 1;
      if (lengths[m] < length) lo = m;
      else hi = m;
    }
    const angle = ((lo + (length - lengths[lo]) / (lengths[hi] - lengths[lo])) * Math.PI * 0.53) / steps;
    const [x, z] = arc(angle);
    const tx = radius * Math.cos(angle),
      tz = depth * Math.sin(angle),
      norm = Math.hypot(tx, tz);
    return [Math.sign(distance) * (x + (radial * tz) / norm), z - (radial * tx) / norm];
  }
  const direction = lower ? -1 : 1;
  const gumBase = lower ? 0.2 : -0.11;
  const edges = [0];
  widths.forEach((w) => edges.push(edges.at(-1)! + w));
  surface(
    144,
    32,
    (u, v) => {
      const dist = (2 * u - 1) * total,
        angle = 2 * Math.PI * v;
      const index = Math.min(
        6,
        edges.findIndex((_value, i) => i === 6 || Math.abs(dist) < edges[i + 1]),
      );
      const phase = (Math.abs(dist) - edges[index]) / widths[index];
      const papilla = (0.5 + 0.5 * Math.cos(2 * Math.PI * phase)) * 0.018;
      const cap = Math.min(1, Math.sqrt(Math.max(0, (1 - Math.abs(2 * u - 1)) * 32)));
      const [x, z] = arch(dist, 0.05 * cap * Math.cos(angle) - 0.016);
      return [x, gumBase + direction * (0.049 * cap * Math.sin(angle) + papilla * 0.62), z];
    },
    (_u, v) => [0.72 + 0.035 * Math.sin(v * 2 * Math.PI), 0.41, 0.43],
    Number(lower),
    -direction,
  );
  if (!lower) {
    // Join the palatal side of the gingival arch to the vault. At every
    // tooth the inner end terminates inside the palate's actual thickness.
    surface(
      96,
      8,
      (u, v) => {
        const dist = (2 * u - 1) * total,
          [x, z] = arch(dist, -0.035);
        const side = x / 0.5;
        const front = plate(false, side, 0, 0)[2],
          end = plate(false, side, 1, 0)[2];
        const along = Math.max(0, Math.min(1, (z - front) / (end - front)));
        const roof = plate(false, side, along, 0.55);
        return blendPoint([x, gumBase - 0.023, z], roof, v);
      },
      mucosa,
      0,
    );
  }
  // Midline through the central gingival rail in the sagittal view.
  surface(
    40,
    4,
    (u, v) => {
      const a = u * 2 * Math.PI;
      const [, z] = arch(0, 0.05 * v * Math.cos(a) - 0.016);
      return [0, gumBase + direction * (0.049 * v * Math.sin(a) + 0.018 * 0.62), z];
    },
    mucosa,
    Number(lower),
    1,
    2,
  );
  widths.forEach((w, index) => {
    for (const side of [-1, 1]) {
      const center = edges[index] + w / 2;
      const height = (lower ? 0.118 : 0.157) * (1 - 0.045 * Math.min(index, 4));
      const edge = (lower ? 0.066 : 0.038) - 0.014 * (center / total) ** 1.4;
      // Incisors overlap vertically, with the upper incisors ahead of
      // the lowers. Blend to near contact at the posterior teeth.
      const anterior = 1 - smooth(Math.min(1, index / 3));
      const extension = lower ? lerp(0.008, 0.019, anterior) : lerp(0.009, 0.034, anterior);
      const crownStart = vertices.length;
      const cols = 36,
        rows = 26;
      crowns.push({ start: crownStart / 11, cols, rows, index });
      surface(
        cols,
        rows,
        (u, v) => {
          const angle = 2 * Math.PI * u,
            lat = (v - 0.5) * Math.PI;
          // Preserve proximal contact across the visible crown. A broad incisal
          // table with rounded shoulders avoids a pointed silhouette.
          const profile = Math.max(0, Math.cos(lat)) ** (index < 3 ? 0.155 : 0.19);
          const h = 0.5 + 0.5 * shapePower(Math.sin(lat), 0.82);
          const lateral = shapePower(Math.cos(angle), 0.68);
          const radial = shapePower(Math.sin(angle), 0.71);
          const halfWidth = 0.514 * w * profile * (0.976 + 0.024 * h);
          const dist = side * (center + halfWidth * lateral);
          // Incisal edges taper towards the cutting edge. Preserve the labial
          // face and reduce palatal bulk without changing interdental contacts.
          const thickness = index < 2 ? 0.033 - 0.018 * h : index === 2 ? 0.041 : 0.061;
          const crownFace = radial * profile * thickness;
          const [x, z] = arch(
            dist,
            crownFace + 0.007 * h + 0.004 * (1 - lateral * lateral) * Math.sin(Math.PI * h),
          );
          const relief = (index === 2 ? 0.004 : 0.0018) * (1 - lateral * lateral);
          const cusp =
            index >= 3 ? 0.0065 * Math.cos(2 * Math.PI * lateral) * Math.cos(2.8 * radial) * h ** 4 : 0;
          const y =
            edge + direction * (-((1 - h) ** 1.26) * height + (relief - 0.0028 * lateral * lateral) * h * h);
          return [x, y + direction * (extension * h + cusp), z - direction * 0.012 * anterior * h];
        },
        (u, v) => {
          const warmth = (1 - v) * 0.039 + 0.012 * Math.abs(Math.cos(2 * Math.PI * u)) ** 4;
          return [0.925 - warmth, 0.899 - 1.15 * warmth, 0.851 - 1.3 * warmth];
        },
        Number(lower),
        side * direction,
      );
      for (let k = crownStart; k < vertices.length; k += 11) {
        const bin = crownBin(vertices[k]);
        for (let i = Math.max(0, bin - 1); i <= Math.min(63, bin + 1); i++) {
          const col = crownBins[Number(lower)][i];
          col[0] = Math.min(col[0], vertices[k + 1]);
          col[1] = Math.max(col[1], vertices[k + 1]);
          col[2] = Math.min(col[2], vertices[k + 2]);
        }
      }
      if (!index && side === 1) {
        let tip = crownStart,
          front = crownStart;
        for (let k = crownStart + 11; k < vertices.length; k += 11) {
          if (direction * (vertices[k + 1] - vertices[tip + 1]) > 0) tip = k;
          if (vertices[k + 2] < vertices[front + 2]) front = k;
        }
        if (!lower) upperLabialFace = vertices.slice(front, front + 3);
        centralEdges.push(vertices.slice(tip, tip + 3));
      }
    }
  });
}
buildArch(false);
buildArch(true);
export const upperIncisalEdge = centralEdges[0];
// Anchor the inspection camera to the midpoint of the two modelled incisal
// edges, including their actual overbite and front-to-back separation.
export function incisalMidpoint(opening: number) {
  const [upper, lower] = centralEdges;
  const a = Math.atan(opening / 0.68),
    y = lower[1] + 0.05,
    z = lower[2] - 0.78;
  return [
    (upper[1] + y * Math.cos(a) - z * Math.sin(a) - 0.05) * 0.5,
    (upper[2] + y * Math.sin(a) + z * Math.cos(a) + 0.78) * 0.5,
  ];
}
export const restingBite = {
  overbite: centralEdges[0][1] - centralEdges[1][1],
  overjet: centralEdges[1][2] - centralEdges[0][2],
};

// BodyParts3D 4.3 tongue, in the resting coordinates of the dental arch.
export function fitTongue(x: number, y: number, z: number) {
  return [0.62 * x, 0.038 + (-0.52 - y) * 0.38, 0.253 + (0.8201 - z) * 0.62];
}
async function loadTongue() {
  const response = await fetch(new URL('./dental/tongue.glb', import.meta.url));
  if (!response.ok) throw Error('舌体模型加载失败。');
  const bytes = await response.arrayBuffer(),
    data = new DataView(bytes);
  const jsonBytes = data.getUint32(12, true);
  const model: TongueMesh = JSON.parse(new TextDecoder().decode(new Uint8Array(bytes, 20, jsonBytes)));
  const payload = 28 + jsonBytes;
  function accessor(id: number) {
    const a = model.accessors[id],
      view = model.bufferViews[a.bufferView];
    const start = payload + (view.byteOffset || 0) + (a.byteOffset || 0);
    if (a.type === 'SCALAR') {
      if (a.componentType === 5125) return new Uint32Array(bytes, start, a.count);
      if (a.componentType !== 5123) throw Error('未知的舌体索引格式。');
      return new Uint16Array(bytes, start, a.count);
    }
    if (a.componentType !== 5126 || a.type !== 'VEC3') throw Error('未知的舌体坐标格式。');
    return Array.from({ length: a.count }, (_, i) =>
      [0, 4, 8].map((k) => data.getFloat32(start + i * (view.byteStride || 12) + k, true)),
    );
  }
  for (const mesh of model.meshes) {
    if (mesh.name !== 'tongue') continue;
    const primitive = mesh.primitives[0],
      points = accessor(primitive.attributes.POSITION);
    const normals = accessor(primitive.attributes.NORMAL),
      indices = accessor(primitive.indices);
    if (!Array.isArray(points) || !Array.isArray(normals) || Array.isArray(indices))
      throw Error('舌体顶点或索引不匹配。');
    const offset = vertices.length / 11;
    const occupied = new Set();
    for (const [i, [x, y, z]] of points.entries()) {
      const [nx, ny, nz] = normals[i];

      const pigment = [0.65, 0.33, 0.35];
      // The scan includes the inferior root. Fit the entire organ between the
      // palate and mobile floor instead of scaling all three axes equally.
      vertices.push(...fitTongue(x, y, z), nx / 0.62, -ny / 0.38, -nz / 0.62, ...pigment, 1, 1);
      const cell = [x, y, z].map((coord) => Math.floor(coord / 0.066)).join(',');
      if (!occupied.has(cell)) {
        occupied.add(cell);
        tonguePoints.push(offset + i);
      }
    }
    // The scan has eight small open loops on its inferior surface. One
    // crosses the midsagittal plane. Close each loop before extracting the
    // section, using only adjacent scan positions, normals and binding.
    const triangles = Array.from(indices, (i) => offset + i),
      boundary = new Map<number, [number, number]>();
    function register(a: number, b: number) {
      const key = Math.min(a, b) * 65536 + Math.max(a, b);
      if (boundary.has(key)) boundary.delete(key);
      else boundary.set(key, [a, b]);
    }
    for (let i = 0; i < triangles.length; i += 3) {
      const [a, b, c] = [triangles[i], triangles[i + 1], triangles[i + 2]];
      register(a, b);
      register(b, c);
      register(c, a);
    }
    const next = new Map(boundary.values());
    while (next.size) {
      const first = next.keys().next().value!,
        ring: number[] = [];
      let p = first;
      do {
        if (!next.has(p)) throw Error('舌体边界不能闭合');
        ring.push(p);
        const q = next.get(p)!;
        next.delete(p);
        p = q;
      } while (p !== first);
      const hub = vertices.length / 11;
      for (let k = 0; k < 11; k++)
        vertices.push(ring.reduce((sum, i) => sum + vertices[i * 11 + k], 0) / ring.length);
      for (let i = 0; i < ring.length; i++) triangles.push(ring[(i + 1) % ring.length], ring[i], hub);
    }
    const sectionEdges = [];
    for (let i = 0; i < triangles.length; i += 3) {
      const a = triangles[i],
        b = triangles[i + 1],
        c = triangles[i + 2];
      const hits = [];
      for (const [from, to] of [
        [a, b],
        [b, c],
        [c, a],
      ]) {
        const x = vertices[from * 11],
          other = vertices[to * 11];
        if (x < 0 === other < 0) continue;
        hits.push([1, 2].map((k) => lerp(vertices[from * 11 + k], vertices[to * 11 + k], x / (x - other))));
      }
      if (hits.length === 2) sectionEdges.push(hits);
      faces.push(a, b, c);
      tongueEdges.push(a, b, b, c, c, a);
    }
    // Use the scan's own plane intersections, including changes in contour
    // count at the root. Adjacent scanlines join within each depth interval.
    const depths = [...new Set(sectionEdges.flat(1).map((p) => p[1]))].sort((a, b) => a - b);
    const strands = Array.from({ length: 9 }, (): ProfilePoint[][] => []);
    const gridPoint = (y: number, z: number) => {
      const id = vertices.length / 11;
      vertices.push(0, y, z, 1, 0, 0, 0.74, 0.4, 0.43, 1, 3);
      return id;
    };
    let lastDepth = -Infinity;
    for (let k = 1; k < depths.length; k++) {
      const near = depths[k - 1],
        far = depths[k],
        mid = (near + far) / 2;
      if (far - near < 1e-7) continue;
      const at = (edge: number[][], z: number) =>
        lerp(edge[0][0], edge[1][0], (z - edge[0][1]) / (edge[1][1] - edge[0][1]));
      const active = sectionEdges
        .filter(([a, b]) => a[1] > mid !== b[1] > mid)
        .sort((a, b) => at(a, mid) - at(b, mid));
      if (active.length % 2) throw Error('Incomplete sagittal tongue contour');
      for (let i = 1; i < active.length; i += 2) {
        const start = vertices.length / 11;
        for (const z of [near, far])
          for (const edge of [active[i - 1], active[i]]) {
            vertices.push(0, at(edge, z), z, 1, 0, 0, 0.74, 0.4, 0.43, 1, 3);
          }
        faces.push(start, start + 1, start + 2, start + 2, start + 1, start + 3);
      }
      // Place actual section markers between the two scan intersections.
      // Both dots and connecting curves use the tongue's GPU skinning.
      // Trace each longitudinal line through the occupied intervals only.
      // A small extra contour must not interrupt every line in the slice.
      const gridY = (j: number, z: number) => lerp(at(active[0], z), at(active.at(-1)!, z), j / 8);
      for (let j = 0; j <= 8 && active.length; j++) {
        for (let i = 1; i < active.length; i += 2) {
          let lo = 0,
            hi = 1;
          for (const [edge, sign] of [
            [active[i - 1], 1],
            [active[i], -1],
          ] as const) {
            const a = sign * (gridY(j, near) - at(edge, near)),
              b = sign * (gridY(j, far) - at(edge, far));
            if (a < 0 && b < 0) {
              hi = -1;
              break;
            }
            if (a < 0) lo = Math.max(lo, a / (a - b));
            if (b < 0) hi = Math.min(hi, a / (a - b));
          }
          if (hi <= lo) continue;
          const z0 = lerp(near, far, lo),
            z1 = lerp(near, far, hi);
          const start: ProfilePoint = [gridY(j, z0), z0],
            end: ProfilePoint = [gridY(j, z1), z1];
          const strand = strands[j].at(-1),
            last = strand?.at(-1);
          if (strand && last && Math.hypot(last[0] - start[0], last[1] - z0) < 1e-6) strand.push(end);
          else strands[j].push([start, end]);
        }
      }
      if (mid - lastDepth >= 0.025) {
        for (let i = 1; i < active.length; i += 2) {
          const low = at(active[i - 1], mid),
            high = at(active[i], mid);
          tongueEdges.push(gridPoint(low, mid), gridPoint(high, mid));
          for (let j = 0; j <= 8; j += 2) {
            const y = gridY(j, mid);
            if (y >= low && y <= high) tonguePoints.push(gridPoint(y, mid));
          }
        }
        lastDepth = mid;
      }
    }
    // Coalesce nearly collinear scan edges while retaining enough samples
    // for the same GPU tongue bend used by the underlying surface.
    for (const rows of strands)
      for (const strand of rows) {
        let first = 0,
          id = gridPoint(...strand[0]);
        while (first < strand.length - 1) {
          let end = first + 1;
          const [y0, z0] = strand[first];
          while (end + 1 < strand.length) {
            const [y1, z1] = strand[end + 1];
            if (
              z1 - z0 > 0.018 ||
              strand
                .slice(first + 1, end + 1)
                .some(([y, z]) => Math.abs(y - lerp(y0, y1, (z - z0) / (z1 - z0))) > 0.0006)
            )
              break;
            end++;
          }
          const next = gridPoint(...strand[end]);
          tongueEdges.push(id, next);
          first = end;
          id = next;
        }
      }
  }
}
export let oralVertices = 0;
let pendingModel: Promise<void> | undefined;
let crownCoords: Uint8Array<ArrayBuffer> | undefined;

/** Share one load per page. A failed fetch or parse must allow a clean retry. */
export function loadOralModel(): Promise<void> {
  if (!pendingModel) {
    const oldVertices = vertices.length;
    const oldFaces = faces.length;
    pendingModel = loadTongue()
      .then(() => {
        if (vertices.length / 11 > 65536) throw Error('口腔网格超出 16 位索引范围。');
        // All attributes must span the same vertex count, including tongue
        // vertices, even though the extra attributes only shade enamel.
        crownCoords = crownAttributes(vertices.length / 11);
        oralVertices = vertices.length / 11;
      })
      .catch((error: unknown) => {
        vertices.length = oldVertices;
        faces.length = oldFaces;
        tongueEdges.length = tonguePoints.length = 0;
        pendingModel = undefined;
        throw error;
      });
  }
  return pendingModel;
}

// Coordinates are in mouth widths. Solve in both maxillary and mandibular
// space; the lower floor and dental arch rotate about the jaw hinge.
export const tongueMotionGLSL = `
  vec2 hinge(vec2 yz,float a){
    yz-=vec2(-.05,.78);
    return mat2(cos(a),sin(a),-sin(a),cos(a))*yz+vec2(-.05,.78);
  }
  float hollow(vec3 p){
    return max(0.,1.-p.x*p.x/(.43*.43))*clamp((p.z-.18)/.19,0.,1.);
  }
  float innerArch(float x,float front){
    return front+.68*(1.-sqrt(max(.005,1.-x*x/(.36*.36))));
  }
  float tongueRoof(vec3 p){
    float axial=(p.z-.68)/.35;
    float dome=.098*max(0.,1.-p.x*p.x/(.47*.47))*exp(-axial*axial);
    return -.128-.062*hollow(p)-dome+.026*smoothstep(.82,1.18,p.z);
  }
  // The retromolar floor spans from the last rotating molar to a fixed
  // posterior attachment. Its depth stays monotone as the jaw opens.
  const float floorStart=.90;
  const float floorEnd=1.28;
  vec2 posteriorFloor(vec2 rim,float endHeight,float t,float angle){
    // Cubic Hermite profile matches the jaw tangent and levels at the back.
    float span=floorEnd-rim.y;
    float y=mix(rim.x,endHeight,smoothstep(0.,1.,t))
      -span*tan(angle)*t*(1.-t)*(1.-t);
    return vec2(y,rim.y+span*t);
  }
  vec2 tongueAxis(float z,float angle,vec4 g){
    float tip=1.-smoothstep(.27,.65,z);
    float intoBlade=smoothstep(.24,.61,z),intoBody=smoothstep(.48,.84,z);
    float support=(1.-smoothstep(.77,1.12,z));
    float apex=g.x+.21*g.y*(1.-g.x);
    float blade=max(g.y,.36*apex);
    float lift=mix(mix(apex,blade,intoBlade),.73*g.z,intoBody)*support;
    float mobile=1.-smoothstep(.67,1.14,z);
    vec2 axis=hinge(vec2(.075,z),angle*mobile);
    float dorsum=.04+.065*smoothstep(.29,.59,z);
    float roof=tongueRoof(vec3(0.,0.,z));
    axis.x+=lift*(roof+dorsum+.006-axis.x);
    axis.y+=tip*(.059*max(0.,-g.w)-.024*max(0.,g.w));
    // Keep the root supported as jaw rotation shortens the projected span.
    axis.y+=.012*smoothstep(.83,1.16,z)*smoothstep(.18,.70,angle);
    return axis;
  }
  vec3 bendTongue(vec3 rest,float angle,vec4 gesture,out vec2 direction){
    vec4 g=vec4(clamp((gesture.xyz-vec3(.08,.12,.13))/vec3(.92,.88,.87),0.,1.),gesture.w);
    vec2 axis=tongueAxis(rest.z,angle,g);
    // Average the tangent over adjacent sections so the blade cannot
    // pivot abruptly at the end of the tip gesture.
    direction=normalize(tongueAxis(rest.z+.066,angle,g)-tongueAxis(rest.z-.066,angle,g));
    // A raised blade compresses the underside. Limit cross-section
    // rotation there so adjacent slices stay in longitudinal order.
    float rotation=mix(.52,.15,max(g.y,.6*g.x))*(1.-.18*smoothstep(.64,.92,rest.z));
    direction=normalize(vec2(rotation*direction.x,direction.y));
    // Rotate each cross-section with the bent centreline, preserving its
    // thickness. Lateral release is distributed over the front half.
    vec2 yz=axis+(rest.y-.075)*vec2(direction.y,-direction.x);
    float dorsal=1.-smoothstep(.03,.13,rest.y);
    yz.x+=.009*exp(-rest.x*rest.x/.002)*dorsal*smoothstep(.26,.43,rest.z)*(1.-smoothstep(.82,1.09,rest.z));
    float edge=smoothstep(.045,.205,abs(rest.x));
    yz.x+=.041*edge*g.x*(1.-smoothstep(.36,.62,rest.z));
    vec3 p=vec3(rest.x,yz);
    float base=.218+.062*hollow(vec3(p.x,0.,floorStart));
    vec2 rim=hinge(vec2(base,floorStart),angle);
    if(p.z>=rim.y){
      float t=clamp((p.z-rim.y)/(floorEnd-rim.y),0.,1.);
      p.y=min(p.y,posteriorFloor(rim,base+.038,t,angle).x-.004);
    }else{
      vec2 local=hinge(p.yz,-angle);
      local.x=min(local.x,.218+.062*hollow(vec3(p.x,local))-.004);
      local.y=max(local.y,innerArch(p.x,.250));
      p.yz=hinge(local,angle);
    }
    p.z=max(p.z,innerArch(p.x,.223));
    p.y=max(p.y,tongueRoof(p)+.003);
    // A very forward, low tip (English th) passes between the incisal
    // edges. All other constrictions stay behind the inner arch.
    if(g.w>.88 && rest.z<.415){
      float upper=${upperIncisalEdge[1].toFixed(8)};
      vec2 lower=hinge(vec2(${centralEdges[1][1].toFixed(8)},${centralEdges[1][2].toFixed(8)}),angle);
      float space=lower.x-upper;
      float dental=smoothstep(.88,.956,g.w)*(1.-smoothstep(.39,.68,g.x))
                  *smoothstep(.017,.043,space);
      float core=(1.-smoothstep(.045,.167,abs(rest.x)))
                *(1.-smoothstep(.267,.415,rest.z));
      float advance=dental*core;
      // Thin the tip before it reaches either crown. Keep a small margin
      // from both cutting edges, even on the return to a sibilant.
      float height=.5+.39*clamp((rest.y-.05)/.036,-1.,1.);
      float slot=upper+.005+max(0.,space-.010)*height;
      p.y=mix(p.y,slot,smoothstep(0.,.145,advance));
      p.z-=.137*advance;
    }
    return p;
  }
  vec3 articulate(vec3 rest,float angle,vec4 g){
    vec2 direction;
    return bendTongue(rest,angle,g,direction);
  }`;

// Compact normalized attributes: root-to-edge, shoulder distance, tooth class.
function crownAttributes(count: number) {
  const coords = new Uint8Array(count * 3);
  for (const { start, cols, rows, index } of crowns) {
    for (let j = 0; j <= rows; j++)
      for (let i = 0; i <= cols; i++) {
        const k = 3 * (start + j * (cols + 1) + i);
        coords[k] = Math.round((255 * j) / rows);
        coords[k + 1] = Math.round(255 * Math.abs(Math.cos((2 * Math.PI * i) / cols)));
        coords[k + 2] = Math.min(index, 3) * 85;
      }
  }

  return coords;
}

export function oralRenderer(gl: WebGLRenderingContext, frontFill = false) {
  if (!crownCoords || crownCoords.length !== oralVertices * 3) throw Error('口腔模型尚未就绪。');
  const program = gl.createProgram();
  const sources: [number, string][] = [
    [
      gl.VERTEX_SHADER,
      `attribute vec3 position,normal,pigment,crown;
    attribute vec2 joint; uniform mat4 projection; uniform float opening,lipAperture,fine; uniform vec4 tongue; uniform vec2 enamelGain,archCurve; uniform vec4 upperSample,lowerSample,lipLight,lipAxis;
    const int intervals=${lightIntervals};
    uniform vec2 lipArc[intervals+1];
    varying vec3 shade;varying mediump vec3 cheekCoord;varying mediump float section;uniform float sectionSide,inspection,showAnatomy; ${tongueMotionGLSL}
    void main(){vec3 p=position;
      // Recess lateral upper incisors slightly without moving the bite anchor.
      float lateral=1.-smoothstep(.01,.24,abs(crown.z-.33333));
      if(fine>.5 && pigment.g>.65){
        float taper=smoothstep(.45,.95,crown.x);
        float curve=mix(archCurve.x,archCurve.y,joint.x);
        float offset=(1.-joint.x)*(.008*lateral+.002*crown.y*crown.y);
        if(curve>-.5){
          // Refit the visible cutting line, keeping the central bite fixed.
          float across=smoothstep(.045,.16,abs(position.x));
          float weight=.78*(1.-smoothstep(.18,.32,abs(position.x)));
          offset=mix(offset,across*curve*(1.-2.*joint.x),weight);
        }
        p.y-=taper*offset;
      }
      float angle=atan(opening/.68)*joint.x;
      vec2 yz=p.yz-vec2(-.05,.78);
      p.yz=vec2(cos(angle)*yz.x-sin(angle)*yz.y,sin(angle)*yz.x+cos(angle)*yz.y)+vec2(-.05,.78);
      if(position.z>floorStart && joint.y!=1. && joint.y!=3.){
        // Ease both sides of the section into the stationary rear wall.
        float t=clamp((position.z-floorStart)/(floorEnd-floorStart),0.,1.);
        float base=position.y-.038*smoothstep(0.,1.,t);
        vec2 rim=hinge(vec2(base,floorStart),angle);
        p.yz=posteriorFloor(rim,base+.038,t,angle);
        p.z+=max(0.,position.z-floorEnd);
      }
      vec2 direction=vec2(-sin(angle),cos(angle));
      if(joint.y==1. || joint.y==3.)p=bendTongue(position,angle,tongue,direction);
      section=(joint.y==2. || joint.y==3.)?(sectionSide==0.?1.:-1.):sectionSide*p.x;
      gl_Position=projection*vec4(p,1.);gl_PointSize=3.5;
      vec3 n=normalize(vec3(normal.x,normal.y*direction.y+normal.z*direction.x,-normal.y*direction.x+normal.z*direction.y));
      vec3 lamp=normalize(vec3(-.28,-.52,-.81));
      float enamel=smoothstep(.45,.65,pigment.g);
      float diffuse=max(dot(n,lamp),0.);
      float light=.63+.34*diffuse+.08*max(-n.y,0.);
      float glaze=pow(max(dot(n,normalize(vec3(.30,-.75,-.68))),0.),12.)*.042;
      float sheen=pow(max(dot(n,normalize(lamp+vec3(0.,0.,-1.))),0.),20.);
      float ambient=mix(clamp(1.-.55*p.z,.48,1.),.94,inspection);
      // The lips occlude frontal light first at closure and the lower arch
      // sits in the lower lip's shadow. Keep the dissection evenly lit.
      float apertureLight=mix(.22,.79,smoothstep(.012,.148,lipAperture))
                         +.069*smoothstep(.12,.25,lipAperture);
      ambient*=mix(apertureLight*(1.-(.16+.29*smoothstep(.09,.34,abs(position.x)))*enamel*joint.x),1.,inspection);
      // Buccal enamel receives progressively less light behind the canines.
      float posterior=smoothstep(.18,.49,position.z)*smoothstep(.18,.37,abs(position.x));
      ambient*=1.-(1.-inspection)*enamel*posterior*mix(.58,.82,joint.x);
      ambient*=mix(1.,mix(enamelGain.x,enamelGain.y,joint.x),enamel*(1.-inspection));
      if(joint.y==2. || joint.y==3.)light=.91;
      vec3 albedo=pigment;
      cheekCoord=vec3(position.zy,joint.y==4.?showAnatomy:0.);
      if(joint.y==1. || joint.y==3.){
        float groove=exp(-position.x*position.x/.0018)*smoothstep(.31,.47,position.z)*(1.-smoothstep(.8,1.07,position.z));
        albedo*=1.-.10*groove;
        albedo+=vec3(.044,.024,.022)*(1.-smoothstep(.32,.70,position.z));
        float shelter=smoothstep(.24,.88,p.z)*.35+.10*smoothstep(.16,.36,abs(p.x));
        ambient*=1.-shelter*(1.-inspection);
      }
      // Broad frontal bounce on the inspection model only.
      float fill=${frontFill ? '1.0' : '0.0'}*(1.-.70*inspection)*smoothstep(.005,.09,lipAperture);
      float wrap=clamp((.65-n.z)/1.65,0.,1.);
      ambient+=fill*(1.-ambient)*mix(.06,.49+.09*joint.x,enamel)
               *(.55+.45*wrap)*(1.-.84*smoothstep(.23,.58,position.z));
      shade=(albedo*light+vec3(.045+.065*enamel)*sheen+vec3(glaze)*enamel)*ambient;
      if(fine>.5){
        // Soft frontal source, screened by the lips and the dental arch.
        float entry=smoothstep(.015,.15,lipAperture);
        float front=1.-smoothstep(.13,.51,abs(p.x));
        float reach=entry*front*(1.-smoothstep(.11,.65,p.z));
        if(enamel>.5){
          float face=max(-n.z,0.);
          float tip=smoothstep(.70,.97,crown.x);
          float shoulder=smoothstep(.52,1.,crown.y);
          float canine=smoothstep(.34,.67,crown.z);
          float lower=joint.x;
          // Wrap diffuse light around contacts, with less exposure below.
          float soft=reach*(1.-.34*lower);
          float body=smoothstep(.28,.68,crown.x);
          vec3 ivory=mix(vec3(.96,.87,.76),vec3(.98,.955,.89),body);
          ivory-=vec3(.015,.035,.055)*canine;
          vec3 diffuseShade=ivory*ambient*(.72+.25*diffuse);
          shade=mix(shade,diffuseShade,.72);
          shade=mix(shade,ivory,soft*(.09+.14*face+.09*shoulder));
          // Thin enamel admits some of the darker mouth colour at the edge.
          // The cutting edge and contacts transmit a little of the dark cavity.
          float edge=tip*(.78+.22*shoulder);
          shade*=1.-edge*vec3(.145,.112,.072)-.048*shoulder;
          shade+=vec3(.019,.006,.001)*body*(1.-tip)*reach;
          // Lower lip and corners shelter the arch, especially on small vowels.
          float sideShadow=smoothstep(.06,.34,abs(p.x));
          float shelter=.08+.14*(1.-smoothstep(.06,.27,lipAperture));
          shade*=1.-shelter*lower-.037*canine-sideShadow*(.10+.14*lower);
          shade+=vec3(.027,.009,.004)*lower*reach;
          float spec=pow(max(dot(n,normalize(vec3(-.20,-.28,-1.))),0.),10.);
          shade+=soft*.11*spec*(1.-tip)*(1.-shade);
          vec4 sampleTone=mix(upperSample,lowerSample,lower);
          if(sampleTone.a>0.){
            // Retain the current lighting and specular variation. The measured
            // rim contrast is an appearance proxy, not optical transmission.
            vec3 tint=clamp(sampleTone.rgb/vec3(.79,.77,.73),vec3(.72),vec3(1.13));
            float influence=.78*(1.-.45*canine);
            shade*=mix(vec3(1.),tint,influence);
            shade*=1.+influence*tip*(.11-sampleTone.a);
          }
        }else{
          // Warm secondary light on the tongue tip, fading into the throat.
          shade*=.76+.24*reach;
          shade+=reach*vec3(.077,.034,.030)*wrap;
          if(joint.y==1.){
            // Soft reflection on either side of the midline of the tongue.
            float wet=exp(-92.*pow(abs(abs(p.x)-.108),2.));
            shade+=vec3(.034,.024,.022)*wet*reach*wrap;
          }
        }
      }
      // The inspector has its own lights. In the portrait, sample the
      // projected opening above and below this point on the rotating arch.
      if(dot(lipAxis.xy,lipAxis.xy)>0.){
        vec2 delta=gl_Position.xy-lipLight.xy;
        float u=clamp(dot(delta,lipAxis.xy),0.,1.);
        float v=dot(delta,lipAxis.zw);
        float column=u*float(intervals);
        int i=int(min(column,float(intervals-1)));
        vec2 rim=mix(lipArc[i],lipArc[i+1],column-float(i));
        float clearance=max(0.,rim.y-rim.x);
        float edge=smoothstep(.135,.45,abs(u-.5));
        float shadeWidth=.033+.035*smoothstep(.08,.27,lipAperture);
        float shelter=1.-smoothstep(.012,.14,clearance);
        float side=clamp(p.x*4.,-1.,1.);
        float warmth=lipLight.w;
        shade*=vec3(1.+warmth,1.,1.-warmth)*(1.+lipLight.z*side);
        if(enamel>.5){
          float distanceToLip=mix(v-rim.x,rim.y-v,joint.x);
          float occlusion=1.-smoothstep(-.009,shadeWidth,distanceToLip);
          // The back of the lower arch recedes behind the lower lip.
          // Avoid a bright continuous U around the tongue on open vowels.
          float recess=smoothstep(.105,.30,abs(p.x));
          float corner=max(edge,recess*.7);
          float strength=mix(.15,.225,fine);
          float retreat=smoothstep(.05,.225,abs(p.x))*smoothstep(.17,.37,lipAperture);
          float loss=occlusion*strength+corner*(.205+.23*joint.x)+.16*shelter+.23*retreat*joint.x;
          shade*=1.-min(.78,loss)*vec3(.91,1.,1.04);
          shade+=vec3(.038,.014,.008)*occlusion*(1.-.55*corner);
          // Warm bounce on the lingual-facing edge. Keep the centre readable
          // where the lip opens, without whitening the entire lower arch.
          shade+=vec3(.022,.010,.006)*joint.x*(1.-corner)*(1.-shelter);
          if(fine>.5){
            float tip=smoothstep(.73,.96,crown.x);
            float bodyLight=1.-.35*corner-.19*joint.x;
            float glint=pow(max(dot(n,normalize(vec3(lipLight.z*2.8,-.24,-1.))),0.),16.);
            shade+=.091*bodyLight*glint*(1.-tip)*(1.-occlusion)*(1.-shade);
          }
        }else{
          float nearRim=1.-smoothstep(.0,shadeWidth*1.6,min(v-rim.x,rim.y-v));
          shade*=1.-.12*nearRim-.10*edge-.08*shelter;
          if(joint.y==1.){
            // Roll the anterior tongue into contact shadow below the teeth.
            // A protruding tip clears the shadow as it approaches the camera.
            float behind=smoothstep(.125,.32,p.z);
            float falloff=smoothstep(.07,.27,abs(p.x));
            float overhang=1.-smoothstep(.01,.105,v-rim.x);
            float rolled=.25*falloff+.18*overhang+.12*nearRim;
            shade*=1.-behind*rolled;
          }
        }
      }
    }`,
    ],
    [
      gl.FRAGMENT_SHADER,
      `precision mediump float; varying vec3 shade;varying mediump vec3 cheekCoord;varying mediump float section;uniform float opacity,wire;
      void main(){if(section>0.)discard;
      if(wire>1.5 && distance(gl_PointCoord,vec2(.5))>.5)discard;
      vec3 c=wire>1.5?vec3(1.,.76,.89):wire>.5?vec3(.96,.44,.71):shade;
      // Illustrate the superficial motor branches on the exposed cheek.
      // These local tissue coordinates follow the jaw with the cheek itself.
      if(cheekCoord.z>.5){
        float anterior=clamp((1.17-cheekCoord.x)/.47,0.,1.);
        float split=smoothstep(.18,.91,anterior);
        float trunk=.046+.013*sin(11.*cheekCoord.x);
        float dist=min(abs(cheekCoord.y-trunk-.081*split),abs(cheekCoord.y-trunk+.067*split));
        float extent=smoothstep(.70,.76,cheekCoord.x)*(1.-smoothstep(1.13,1.18,cheekCoord.x));
        float nerve=(1.-smoothstep(.002,.009,dist))*extent;
        float fiber=.5+.5*cos(164.*(cheekCoord.y-.045*anterior)+2.*sin(6.*cheekCoord.x));
        c=mix(c*(1.+.045*fiber),vec3(.90,.74,.46),nerve);
      }
      gl_FragColor=vec4(c,opacity);}`,
    ],
  ];
  for (const [type, src] of sources) {
    const shader = gl.createShader(type);
    if (!shader) throw Error('WebGL shader allocation failed');
    gl.shaderSource(shader, src);
    gl.compileShader(shader);
    if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS))
      throw Error(gl.getShaderInfoLog(shader) ?? 'Shader compilation failed');
    gl.attachShader(program, shader);
  }
  gl.linkProgram(program);
  if (!gl.getProgramParameter(program, gl.LINK_STATUS))
    throw Error(gl.getProgramInfoLog(program) ?? 'Program link failed');
  const attrs = ['position', 'normal', 'pigment', 'joint'].map((name) => gl.getAttribLocation(program, name));
  const uniforms = Object.fromEntries(
    [
      'projection',
      'opening',
      'lipAperture',
      'lipLight',
      'lipAxis',
      'lipArc[0]',
      'tongue',
      'opacity',
      'wire',
      'sectionSide',
      'inspection',
      'showAnatomy',
      'enamelGain',
      'fine',
      'upperSample',
      'lowerSample',
      'archCurve',
    ].map((n) => [n, gl.getUniformLocation(program, n)]),
  );
  function buffer(target: number, data: ArrayBufferView<ArrayBuffer>) {
    const b = gl.createBuffer();
    gl.bindBuffer(target, b);
    gl.bufferData(target, data, gl.STATIC_DRAW);
    return b;
  }
  const crownLoc = gl.getAttribLocation(program, 'crown');
  const crownBuffer = buffer(gl.ARRAY_BUFFER, crownCoords);
  const vbo = buffer(gl.ARRAY_BUFFER, new Float32Array(vertices));
  const solid = buffer(gl.ELEMENT_ARRAY_BUFFER, new Uint16Array(faces)),
    grid = buffer(gl.ELEMENT_ARRAY_BUFFER, new Uint16Array(tongueEdges));
  const points = buffer(gl.ELEMENT_ARRAY_BUFFER, new Uint16Array(tonguePoints));
  return (
    project: Projection,
    open: number,
    tongue: number[],
    opacity: number,
    showGrid: boolean,
    cutaway = false,
    sectioned = false,
    tissues = false,
    exposure: number[] | null = null,
    lipAperture = open,
    fine = false,
    dental: DentalProfile | null = null,
    environment: { aperture: PortraitLight; lateral: number; warmth: number } | null = null,
  ) => {
    const first = 0;
    const origin = project([0, 0, 0]);
    const mat = [];
    for (const p of [
      [1, 0, 0],
      [0, 1, 0],
      [0, 0, 1],
    ]) {
      mat.push(...project(p).map((n, i) => n - origin[i]), 0);
    }
    mat.push(...origin, 1);
    gl.useProgram(program);
    gl.bindBuffer(gl.ARRAY_BUFFER, vbo);
    attrs.forEach((loc, i) => {
      gl.enableVertexAttribArray(loc);
      gl.vertexAttribPointer(loc, i === 3 ? 2 : 3, gl.FLOAT, false, 44, i * 12);
    });
    gl.bindBuffer(gl.ARRAY_BUFFER, crownBuffer);
    gl.enableVertexAttribArray(crownLoc);
    gl.vertexAttribPointer(crownLoc, 3, gl.UNSIGNED_BYTE, true, 0, 0);
    gl.uniformMatrix4fv(uniforms.projection, false, mat);
    gl.uniform1f(uniforms.sectionSide, sectioned ? (mat[2] <= 0 ? 1 : -1) : 0);
    gl.uniform1f(uniforms.inspection, Number(cutaway));
    gl.uniform1f(uniforms.fine, Number(fine));
    if (environment) {
      const { aperture, lateral, warmth } = environment;
      gl.uniform4f(uniforms.lipLight, aperture.x, aperture.y, lateral, warmth);
      gl.uniform4fv(uniforms.lipAxis, aperture.axis);
      gl.uniform2fv(uniforms['lipArc[0]'], aperture.arc);
    } else gl.uniform4f(uniforms.lipAxis, 0, 0, 0, 0);
    if (fine) {
      const upper = dental?.[0],
        lower = dental?.[1];
      gl.uniform2f(uniforms.archCurve, upper?.curve ?? -1, lower?.curve ?? -1);
      if (upper) gl.uniform4fv(uniforms.upperSample, upper.color);
      else gl.uniform4f(uniforms.upperSample, 0, 0, 0, 0);
      if (lower) gl.uniform4fv(uniforms.lowerSample, lower.color);
      else gl.uniform4f(uniforms.lowerSample, 0, 0, 0, 0);
    }
    gl.uniform2f(uniforms.enamelGain, exposure?.[0] ?? 1, exposure?.[1] ?? 1);
    gl.uniform1f(uniforms.showAnatomy, Number(cutaway && tissues));
    gl.uniform1f(uniforms.lipAperture, lipAperture);
    gl.uniform1f(uniforms.opening, open);
    gl.uniform4fv(uniforms.tongue, tongue);
    // Write depth first so translucent compositing sees only the nearest surface.
    gl.enable(gl.DEPTH_TEST);
    gl.depthFunc(gl.LEQUAL);
    if (showGrid) {
      gl.enable(gl.POLYGON_OFFSET_FILL);
      gl.polygonOffset(1, 1);
    }
    gl.uniform1f(uniforms.wire, 0);
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, solid);
    gl.colorMask(false, false, false, false);
    gl.drawElements(gl.TRIANGLES, faces.length - first, gl.UNSIGNED_SHORT, first * 2);
    gl.colorMask(true, true, true, true);
    gl.uniform1f(uniforms.opacity, opacity);
    gl.uniform1f(uniforms.wire, 0);
    gl.enable(gl.BLEND);
    // The stencilled cavity owns the coverage tag. In direct mode the
    // destination is the original portrait, whose alpha is immutable.
    gl.blendFuncSeparate(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA, gl.ZERO, gl.ONE);
    gl.drawElements(gl.TRIANGLES, faces.length - first, gl.UNSIGNED_SHORT, first * 2);
    if (showGrid) {
      gl.disable(gl.POLYGON_OFFSET_FILL);
      gl.uniform1f(uniforms.wire, 1);
      gl.uniform1f(uniforms.opacity, 0.7);
      gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, grid);
      gl.drawElements(gl.LINES, tongueEdges.length, gl.UNSIGNED_SHORT, 0);
      gl.uniform1f(uniforms.opacity, 0.95);
      gl.uniform1f(uniforms.wire, 2);
      gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, points);
      gl.drawElements(gl.POINTS, tonguePoints.length, gl.UNSIGNED_SHORT, 0);
    }
    gl.disable(gl.BLEND);
    gl.disable(gl.DEPTH_TEST);
    gl.disableVertexAttribArray(crownLoc);
    attrs.forEach((loc) => gl.disableVertexAttribArray(loc));
  };
}
