// Coordinate the specimen and portrait views of one solved speech pose.
import { openingShare, speechExposure, guideMovement } from './speech.js';
import { PortraitLight } from './portrait-light.js';
import { upperIncisalEdge, incisalMidpoint } from './anatomy.js';
import type { Language, Quality } from './openlipsync.js';
import type { Contour, RigFrame, Portrait, MaterialSample, Projection } from './types.js';
import { LAYERS, N, diff, curve, width, uv, smoothStep, clip, rotate, mix, mid, LIP } from './geometry.js';
import {
  apertureProfile,
  frameShare,
  closedContour,
  portraitContour,
  retarget,
  lipAxes,
  dot,
  expressionContour,
  matchCornerLift,
} from './retarget.js';
import {
  type Rim,
  type Jaw,
  specimenRim,
  topology,
  sectionRings,
  liningSteps,
  throatRing,
  liningArc,
  liningRings,
  liningBands,
  fillActorUV,
  fillSurface,
  triangles,
  skinSurface,
  cavity,
  oralAnchor,
  orbitRadius,
  rimSide,
  specimenBands,
  lipReturn,
  backShell,
  lipSurface,
  muscleLines,
  faceWireColor,
  muscleNodes,
  lines,
  lipWireColor,
  nodes,
  innerOpening,
} from './surface.js';
import { portraitMaterial, portraitOptics } from './material.js';
import { webgl, quad, type Renderer } from './webgl.js';

// Keep the original entry points used by the workbench and analysis tools.
export { openingShare, speechExposure } from './speech.js';
export {
  closedContour,
  retarget,
  expressionContour,
  referenceContour,
  captureShare,
  matchCornerLift,
  portraitContour,
} from './retarget.js';
export { topology, oralAnchor } from './surface.js';
export { materialWeights, portraitMaterial, enamelExposure } from './material.js';

// The inspector and the portrait share one solved pose. Keep camera-only
// options separate from numeric observations and never pass reference pixels.
export interface StageInput {
  frame: RigFrame | null;
  neutral: Contour;
  samples: MaterialSample[];
  action?: Portrait | null;
  /** Preserve the live pixels without a mouth overlay while a face is hidden. */
  untracked?: Pick<Portrait, 'width' | 'height' | 'image'> | null;
  resting?: boolean;
  referenceVideo?: boolean;
  language?: Language;
  exposure?: number[] | null;
  quality?: Quality;
  inspectLips?: number[] | null;
  inspectTongue?: number[] | null;
  /** 3x3 rotation applied only to the specimen, or null for front view. */
  follow?: number[] | null;
  cutaway?: boolean;
  wire?: boolean;
  showSkin?: boolean;
  sectioned?: boolean;
  tissues?: boolean;
  tongueGrid?: boolean;
}
interface SolvedRig {
  fine: boolean;
  material: ReturnType<typeof portraitMaterial> | null;
  lips: Contour;
  resting: boolean;
  lipsAtRest: boolean;
  tissue: Contour | null | undefined;
  expression: number[] | null | undefined;
  aperture: number;
  rounding: number;
  dental: Jaw;
  mouthOrigin: number[];
  mouthWidth: number;
  jaw: number;
  tongue: number[];
  lipAperture: number;
}
export function stage(
  meshCanvas: HTMLCanvasElement | null,
  actorCanvas: HTMLCanvasElement,
  invalidate?: () => void,
) {
  let mesh = meshCanvas && webgl(meshCanvas, true);
  let actor: Renderer | null = webgl(actorCanvas);
  const events = new AbortController();
  const { signal } = events;
  // Restored contexts keep their canvas, but none of their old shaders,
  // textures or buffers. Rebuild just that view, preserving orbit and pose.
  function observe(canvas: HTMLCanvasElement, model: boolean) {
    canvas.addEventListener(
      'webglcontextlost',
      (event) => {
        event.preventDefault();
        if (model) mesh = null;
        else actor = null;
      },
      { signal },
    );
    canvas.addEventListener(
      'webglcontextrestored',
      () => {
        if (model) mesh = webgl(canvas, true);
        else actor = webgl(canvas);
        invalidate?.();
      },
      { signal },
    );
  }
  observe(actorCanvas, false);
  if (meshCanvas) observe(meshCanvas, true);
  let yaw = 0,
    pitch = 0,
    zoom = 1,
    drag: number[] | null = null;
  // Playback retains every contour in the track. Keep a single projected
  // UV grid for the current actor, independent of video length.
  const portraitLight = new PortraitLight();
  const actorUV = new Float32Array((LAYERS + 1) * N * 2);
  let currentProjection: Portrait | undefined;
  const specimenUV = new WeakMap<Contour, Float32Array>();
  const specimens = new WeakMap<Contour, { anchor: number[]; rim: Rim; rear: number; radius: number[] }>();
  const surface = new Float32Array(topology.vertices * 7),
    frontSurface = surface.subarray(0, (LAYERS + 1) * N * 7),
    view = new Float32Array(surface.length);
  const cover = new Float32Array((sectionRings * N + 1) * 7);
  const lining = new Float32Array((liningSteps + 1) * N * 7);
  function drawLining(
    renderer: Renderer,
    boundary: Float32Array,
    lips: number[][],
    origin: number[],
    span: number,
    project: Projection,
    gap: number,
  ) {
    // The vestibule extends inward from the actual wet line. Its side walls
    // narrow behind the commissures before joining the buccal mucosa.
    const center = project([0, 0, 0]);
    const [ax, ay, az] = [
      [1, 0, 0],
      [0, 1, 0],
      [0, 0, 1],
    ].map((p) => diff(project(p), center));
    const attachment = renderer === mesh ? throatRing * N : 0;
    for (let i = 0; i < N; i++) {
      const [x, y] = liningArc[i];
      const edge = curve(lips, i, 20);
      const ex = (edge[0] - origin[0]) / span,
        ey = (edge[1] - origin[1]) / span,
        ez = (edge[2] - origin[2]) / span;
      // Ring zero shares the boundary. The front view keeps the projected
      // depth while the section view follows the inner throat ring exactly.
      const base = (attachment + i) * 7;
      const start = i * 7;
      lining[start] = boundary[base];
      lining[start + 1] = boundary[base + 1];
      lining[start + 2] = attachment ? boundary[base + 2] : center[2] + ax[2] * ex + ay[2] * ey + az[2] * ez;
      lining[start + 6] = liningRings[0].tone;
      for (let j = 1; j <= liningSteps; j++) {
        const { t, z, flare, radius, cheekWidth, tone } = liningRings[j];
        const lx = ex + (cheekWidth * x * radius - ex) * flare;
        const ly = ey + (0.045 + (y < 0 ? 0.31 : 0.3 + gap * (1 - t)) * y * radius - ey) * flare;
        const lz = ez + z;
        const k = (j * N + i) * 7;
        lining[k] = center[0] + ax[0] * lx + ay[0] * ly + az[0] * lz;
        lining[k + 1] = center[1] + ax[1] * lx + ay[1] * ly + az[1] * lz;
        lining[k + 2] = center[2] + ax[2] * lx + ay[2] * ly + az[2] * lz;
        lining[k + 6] = tone;
      }
      // The first nominal depth can lie in front of a pursed lip. Ease
      // from the shared ring into the cheek instead of folding back on it.
      if (attachment) {
        const stride = N * 7;
        for (let d = 0; d < 3; d++) {
          const a = lining[start + d],
            b = lining[start + 2 * stride + d];
          const tangent = a - boundary[(attachment + N + i) * 7 + d];
          lining[start + stride + d] = 0.6 * a + 0.4 * b + 1.5 * tangent;
        }
      }
    }
    renderer.depth(true);
    renderer.vertices(lining);
    renderer.draw(liningBands, [0.33, 0.137, 0.145], null, null, 0, false, false, true);
  }
  function actorCoordinates(sample: Portrait) {
    if (
      !currentProjection ||
      sample.p !== currentProjection.p ||
      sample.r !== currentProjection.r ||
      sample.origin !== currentProjection.origin ||
      sample.scale !== currentProjection.scale ||
      sample.width !== currentProjection.width ||
      sample.height !== currentProjection.height
    ) {
      fillActorUV(actorUV, sample);
      currentProjection = sample;
    }
    return actorUV;
  }
  function specimenCoordinates(sample: Portrait) {
    const cached = specimenUV.get(sample.p);
    if (cached) return cached;
    const rim = specimenRim(sample.p, width(sample.p));
    fillSurface(
      surface,
      sample.p,
      sample.p,
      (p) => [...uv(p, sample), 0],
      null,
      null,
      null,
      sample.nasalSurface,
      rim,
      true,
    );
    const mat = new Float32Array(topology.vertices * 2);
    for (let j = 0; j < mat.length / 2; j++) {
      mat[j * 2] = surface[j * 7];
      mat[j * 2 + 1] = surface[j * 7 + 1];
    }
    specimenUV.set(sample.p, mat);
    return mat;
  }
  const pos = (uv: number[]) => [uv[0] * 2 - 1, 1 - uv[1] * 2, 0];
  const background = new Float32Array(
    [
      [0, 0],
      [1, 0],
      [0, 1],
      [1, 1],
    ].flatMap((u) => [...pos(u), ...u, ...u]),
  );
  // A stationary perspective floor, independent of the rig's head pose.
  const floorLines = Uint16Array.from({ length: (49 + 18) * 2 }, (_, i) => i);
  const floorVertices = new Float32Array(floorLines.length * 7);
  let floorAspect = 0;
  function drawFloor() {
    if (!mesh || !meshCanvas) return;
    const aspect = meshCanvas.width / meshCanvas.height;
    if (aspect !== floorAspect) {
      floorAspect = aspect;
      let offset = 0;
      const point = (x: number, z: number) => {
        const d = 1 / (1 + 0.17 * z);
        floorVertices.set(
          [
            (x * d) / Math.max(1, aspect),
            -0.18 - 0.83 * d,
            0,
            0,
            0,
            0.42 * smoothStep(clip((d - 0.25) / 0.75, 0, 1)),
            1,
          ],
          offset,
        );
        offset += 7;
      };
      for (let i = -24; i <= 24; i++) {
        point(i * 0.25, 0);
        point(i * 0.25, 18);
      }
      for (let z = 1; z <= 18; z++) {
        point(-6, z);
        point(6, z);
      }
    }
    mesh.depthWrite(false);
    mesh.vertices(floorVertices);
    mesh.draw(floorLines, [0.34, 0.43, 0.43], null, null, 0, true, true);
    mesh.depthWrite(true);
  }
  // Composition accepts only an actor and the solved rig, never a reference
  // frame, reference pixels or detector scores. Orbit controls stay local.
  function compose(s: Portrait, rig: SolvedRig) {
    if (!actor || !s.p) return;
    const {
      lips,
      resting,
      lipsAtRest,
      tissue,
      expression,
      aperture,
      rounding,
      dental,
      mouthOrigin,
      mouthWidth,
      jaw,
      tongue,
      lipAperture,
    } = rig;
    // Warm the optical estimate before playback. A truly closed resting
    // portrait needs no warp. Closing a talking actor still uses its pixel grid.
    const optics = portraitOptics(s);
    if (resting) {
      if (apertureProfile(s.p).every((gap) => gap < 0.005)) return;
    } else if (lipsAtRest && !tissue?.some((p) => p.some((v) => Math.abs(v) > 0.0001))) return;
    const lipRoll = resting ? 0 : smoothStep(clip(aperture / 0.13, 0, 1));
    fillSurface(
      surface,
      lips,
      s.p,
      (p) => pos(uv(p, s)),
      actorCoordinates(s),
      resting ? null : tissue,
      resting ? null : expression,
      null,
      null,
      false,
      lipRoll,
      resting ? 0 : rounding,
      resting ? null : dental,
      LAYERS + 1,
    );
    actor.vertices(frontSurface);
    actor.beginPortrait(surface, optics.span);
    if (resting || lipsAtRest) {
      actor.draw(resting ? triangles : skinSurface, [1, 1, 1], s.image, s.image, 0, false, true);
      actor.finishPortrait(optics.sigma, s.image);
      return;
    }
    const mat = rig.material;
    actor.draw(
      triangles,
      [1, 1, 1],
      s.image,
      s.image,
      0,
      false,
      true,
      lipRoll > 0,
      1,
      mat?.canvas,
      mat?.atlasUV,
      rig.fine,
    );
    actor.mask(1);
    actor.draw(cavity, [0.2, 0.065, 0.075]);
    actor.mask(2);
    const gap = aperture;
    if (gap > 0) {
      const projectOral = (p: number[]) => {
        const point = p.map((v, k) => v * mouthWidth + mouthOrigin[k]);
        const v = pos(uv(point, s));
        v[2] = rotate(p, s.r)[2] * 0.55;
        return v;
      };
      actor.clearDepth();
      drawLining(actor, surface, lips, mouthOrigin, mouthWidth, projectOral, jaw);
      portraitLight.update(surface, N, s.width, s.height, s.scale * mouthWidth * s.width);
      const illumination = optics.light;
      const smile = clip(((expression?.[0] || 0) + (expression?.[1] || 0)) * 0.5, 0, 1);
      const bounce = illumination * (1 + 0.12 * smile) * (1 - 0.05 * Math.max(0, rounding));
      const light = [bounce * (1 + 0.06 * lipRoll), bounce * (1 + 0.16 * lipRoll)];
      actor.oral(
        projectOral,
        jaw,
        tongue,
        1,
        false,
        false,
        false,
        false,
        light,
        lipAperture,
        rig.fine,
        rig.fine ? mat?.dental : null,
        {
          aperture: portraitLight,
          lateral: optics.lateral,
          warmth: optics.warmth,
        },
      );
    }
    actor.mask(0);
    actor.finishPortrait(optics.sigma, s.image);
    // Measure the visible gap perpendicular to the projected mouth, including head roll.
    const dx = (surface[(N / 2) * 7] - surface[0]) * actorCanvas.width * 0.5;
    const dy = (surface[(N / 2) * 7 + 1] - surface[1]) * actorCanvas.height * 0.5;
    const lx = (surface[((3 * N) / 4) * 7] - surface[(N / 4) * 7]) * actorCanvas.width * 0.5;
    const ly = (surface[((3 * N) / 4) * 7 + 1] - surface[(N / 4) * 7 + 1]) * actorCanvas.height * 0.5;
    const span = Math.hypot(dx, dy);
    return Math.abs(dx * ly - dy * lx) > Math.max(span, span * span * 0.035);
  }
  if (meshCanvas) {
    meshCanvas.addEventListener(
      'pointerdown',
      (e) => {
        drag = [e.clientX, e.clientY];
        meshCanvas.setPointerCapture(e.pointerId);
      },
      { signal },
    );
    const release = () => {
      drag = null;
    };
    meshCanvas.addEventListener('pointerup', release, { signal });
    meshCanvas.addEventListener('pointercancel', release, { signal });
    meshCanvas.addEventListener('lostpointercapture', release, { signal });
    meshCanvas.addEventListener(
      'pointermove',
      (e) => {
        if (!drag) return;
        yaw -= (e.clientX - drag[0]) * 0.012;
        pitch = clip(pitch + (e.clientY - drag[1]) * 0.012, -1.5, 1.5);
        drag = [e.clientX, e.clientY];
        invalidate?.();
      },
      { signal },
    );
    meshCanvas.addEventListener(
      'wheel',
      (e) => {
        e.preventDefault();
        zoom = clip(zoom * Math.exp(-e.deltaY * 0.001), 0.45, 3);
        invalidate?.();
      },
      { passive: false, signal },
    );
  }
  return {
    get lost() {
      return !actor || actor.lost();
    },
    dispose() {
      events.abort();
      mesh?.release();
      actor?.release();
      mesh = actor = null;
    },
    reset() {
      yaw = pitch = 0;
      zoom = 1;
      invalidate?.();
    },
    draw({
      frame,
      neutral,
      samples,
      follow = null,
      action = null,
      untracked = null,
      cutaway = false,
      wire = false,
      inspectTongue = null,
      showSkin = true,
      sectioned = false,
      inspectLips = null,
      resting = false,
      tissues = false,
      tongueGrid = true,
      referenceVideo = false,
      language = 'zh-CN',
      exposure = null,
      quality = 'balanced',
    }: StageInput) {
      const s = action || samples[0];
      if (mesh) {
        mesh.clear([0.067, 0.067, 0.067]);
        drawFloor();
      }
      if (actor) {
        const backgroundFrame = untracked ?? s;
        actor.clear([0.93, 0.93, 0.93], backgroundFrame);
        actor.vertices(background);
        actor.draw(quad, [1, 1, 1], backgroundFrame.image);
        if (untracked && !mesh) return false;
      } else if (!mesh) return false;
      if (inspectLips) {
        // An isolated sound owns both views even when the source is paused.
        frame = { p: neutral, tongue: inspectTongue ?? undefined };
        referenceVideo = false;
        exposure = null;
        resting = inspectLips[0] <= 0.001;
      }
      if (!frame) return;
      const lowerShare = 1 - frameShare(frame.p, neutral, frame);
      const pts = frame.p,
        aspect = mesh && meshCanvas ? meshCanvas.width / meshCanvas.height : 1;
      const base = s.p ? s : samples[0];
      const movement = !resting && !referenceVideo && !inspectLips ? guideMovement(frame, language) : null;
      let dst: Contour;
      if (resting) dst = closedContour(base.p);
      else if (referenceVideo)
        dst = portraitContour(pts, neutral, base.p, samples, frame.expression, frame.stableShare);
      else {
        // A moving portrait may already be talking. Drive from its sealed
        // contour so the recorded aperture is not added to the speech pose.
        const speechBase = action ? closedContour(base.p) : base.p;
        dst = retarget(pts, neutral, speechBase, samples, true, lowerShare);
        if (frame.guideGap !== undefined && Number.isFinite(frame.guideGap)) {
          const span = width(base.p),
            current = (dst[35][1] - dst[25][1]) / span;
          // Preserve the actor's measured asymmetry. Only blend the central
          // opening; clip the correction near contact before moving both rims.
          const goal = movement?.gap ?? frame.guideGap;
          const gain = movement?.gain ?? 0.32;
          const change = clip((goal - current) * gain, -0.105, 0.065) * span;
          for (let j = 1; j < 10; j++) {
            const up = 20 + j,
              down = 40 - j;
            const dy = Math.max(
              -Math.max(0, dst[down][1] - dst[up][1]),
              change * Math.sin((j * Math.PI) / 10),
            );
            for (const index of [up, up - 20]) dst[index][1] -= (1 - lowerShare) * dy;
            for (const index of [down, down - 20]) dst[index][1] += lowerShare * dy;
          }
        }
        if (movement) {
          // Roll the wet rim inward more than the dry lip. The two contours
          // still meet at both corners, in the actor's own lip coordinate system.
          const axes = lipAxes(base.p);
          if (axes) {
            const {
              center,
              size,
              axis: [lateral, vertical, depth],
            } = axes;
            const seam = dot(diff(mix(dst[25], dst[35], 0.5), center), vertical);
            const closure = dst.slice(20).map((point, i) => {
              const opposite = dst[20 + ((20 - i) % 20)];
              return 0.5 * dot(diff(opposite, point), vertical);
            });
            dst = dst.map((point, i) => {
              const t = Math.abs(Math.sin((Math.PI * (i % 20)) / 10));
              const delta = diff(point, center);
              const x = dot(delta, lateral);
              const dx = x * (movement.stretch - (i >= 20 ? 0.25 : 0.035) * movement.round * t);
              const dy = movement.round * (1 - t) * (0.7 * seam + closure[i % 20] * 0.86);
              const dz = -size * movement.round * (0.014 + 0.043 * t);
              return point.map((v, k) => v + dx * lateral[k] + dy * vertical[k] + dz * depth[k]);
            });
          }
        }
        if (frame.tissue || frame.expression) dst = expressionContour(dst, frame, neutral, base.p);
      }
      const identity = samples[0];
      const mouthWidth = width(base.p),
        centerTarget = mid(base.p);
      const aperture = clip((dst[35][1] - dst[25][1]) / mouthWidth, 0, 0.55);
      // The upper arch remains attached to the maxilla throughout each syllable.
      if (!specimens.has(identity.p)) {
        const size = width(identity.p),
          center = mid(identity.p);
        const fixed = (p: number[]) => diff(p, center).map((v) => v / size);
        const rest = identity.p.map(fixed),
          anchor = fixed(oralAnchor(identity.p));
        specimens.set(identity.p, {
          anchor,
          rim: specimenRim(rest, 1),
          rear: Math.max(...rest.map((p) => p[2])) + 0.2,
          radius: [false, true].map((c) => orbitRadius(identity.p, fixed, c, anchor)),
        });
      }
      const specimen = specimens.get(identity.p)!;
      const mouthOrigin = specimen.anchor.map((v, k) => centerTarget[k] + v * mouthWidth);
      const local = (p: number[]) => diff(p, centerTarget).map((v) => v / mouthWidth);
      const origin = local(mouthOrigin);
      // Measure exposure in the portrait camera, perpendicular to the
      // projected corners. Correct the lip contours while keeping the upper arch fixed.
      const speaking = !inspectLips && !resting;
      const speech = speaking && !referenceVideo ? speechExposure(frame, neutral, aperture) : null;
      if (speaking && aperture > 0.015) {
        const span = rotate(diff(base.p[10], base.p[0]), s.r);
        const norm = Math.max(0.001, Math.hypot(span[0], span[1]));
        const normal = s.r.slice(3, 6).map((v, k) => (v * span[0] - s.r[k] * span[1]) / norm);
        const tip = upperIncisalEdge.map((v, k) => mouthOrigin[k] + (k ? v : 0) * mouthWidth);
        const visible = dot(diff(tip, dst[25]), normal) / mouthWidth;
        // Shift both rims down together to rebalance incisor visibility
        // without changing the speech aperture or the recorded head pose.
        const desired = speech?.upper ?? Math.min(0.052, 0.19 * aperture);
        const strength = smoothStep(clip((aperture - 0.015) / 0.06, 0, 1));
        const correction =
          clip(desired - visible, -0.12, referenceVideo ? 0.03 : 0.052) *
          (visible > desired ? 1 : referenceVideo ? Math.sqrt(exposure?.[2] ?? 0) : 0.85) *
          strength;
        const axis = lipAxes(base.p)?.axis[1] ?? [0, 1, 0];
        const travel = (mouthWidth * correction) / Math.max(0.7, dot(axis, normal));
        const shift = mouthWidth * (speech?.shift ?? 0);
        const upperTravel = travel;
        const lowerTravel = speech ? Math.min(0, travel) * 0.55 - shift : travel;
        dst = dst.map((p, i) => {
          const lower = i % 20 > 10;
          const weight = Math.abs(Math.sin((Math.PI * (i % 20)) / 10));
          return p.map((v, k) => v - axis[k] * (lower ? lowerTravel : upperTravel) * weight);
        });
      }
      if (movement && movement.contact > 0 && aperture > 0.015) {
        // The lower wet line approaches the upper incisors during /f, v/.
        // Leave the corners mobile and retain a slit for airflow.
        const contact = movement.contact * smoothStep(clip((aperture - 0.015) / 0.06, 0, 1));
        const incisal = mouthOrigin[1] + mouthWidth * upperIncisalEdge[1];
        const lowerGoal = Math.max(dst[25][1] + 0.028 * mouthWidth, incisal + 0.02 * mouthWidth);
        const lift = clip(dst[35][1] - lowerGoal, 0, mouthWidth * 0.13) * contact * 0.78;
        for (let i = 11; i < 20; i++) {
          const weight = Math.abs(Math.sin((Math.PI * i) / 10)) ** 2;
          dst[i + 20][1] -= lift * weight;
          dst[i][1] -= lift * weight * 0.82;
          dst[i + 20][2] +=
            weight * contact * (mouthOrigin[2] + mouthWidth * upperIncisalEdge[2] - dst[i + 20][2]) * 0.52;
        }
      }
      const phase = frame.speechEnvelope ?? 1;
      if (speech && phase < 1) {
        const envelope = 0.8 * phase + 0.2 * smoothStep(phase);
        const sealed = closedContour(base.p);
        // With a low resting seam the lower teeth would flash into view
        // alone on release. Centre the slit near the fixed incisal edge
        // while both rims are moving. Keep the corners and the gap intact.
        const seam = (mouthOrigin[1] - sealed[25][1]) / mouthWidth + upperIncisalEdge[1];
        const offset =
          0.8 *
          mouthWidth *
          clip(seam, -0.024, 0.024) *
          (1 - envelope) *
          smoothStep(clip(phase / 0.32, 0, 1));
        dst = dst.map((p, i) => {
          const point = mix(sealed[i], p, envelope);
          point[1] += offset * Math.abs(Math.sin((Math.PI * i) / 10));
          return point;
        });
      }
      if (referenceVideo && !resting) dst = matchCornerLift(dst, pts, frame.expression);
      const lipSpread = clip((width(dst) / mouthWidth - 0.93) * 2, 0, 1);
      const tongue = frame.tongue || [0.08, 0.12 + 0.34 * lipSpread, 0.13, 0.1 - 0.65 * aperture];
      const rounding = inspectLips
        ? clip(inspectLips[2] / 0.115, 0, 1)
        : frame.guideLips
          ? (movement?.round ?? clip(frame.guideLips[2] / 0.115, 0, 1))
          : clip(
              (1 - width(pts) / Math.max(0.001, width(neutral))) * 4 + (frame.expression?.[8] || 0) * 0.7,
              -1,
              1,
            );
      // In a rounded vowel the commissures meet before the central aperture
      // closes. Moving both entire lip rows vertically produces a smile.
      // Both views use the same actor-local landmarks. Only the inspection
      // camera and explicitly selected articulation may override this view.
      let meshLips = dst,
        demoMuscle = null;
      if (inspectLips) {
        const [gap, spread, purse, labiodental] = inspectLips;
        const stretch = clip((spread - 1) / 0.14, 0, 1),
          compress = clip(purse / 0.12, 0, 1);
        const lift = 0.13 * stretch + 0.035 * labiodental;
        demoMuscle = [lift, lift, 0, 0, 0.1 * stretch, 0.1 * stretch, 0, 0, 0.24 * compress, 0.19 * compress];
        // Open vowels lower the bottom rim more as the tongue blade releases.
        const release = smoothStep(clip((gap - 0.1) / 0.15, 0, 1)) * (1 - clip(purse / 0.115, 0, 1));
        const upperTravel =
          openingShare(inspectLips, demoMuscle, inspectTongue || []) - 0.046 * release * (1 - labiodental);
        const sealed = closedContour(base.p);
        const rounded = clip(purse / 0.115, 0, 1);
        meshLips = sealed.map((p, i) => {
          const s = Math.sin((Math.PI * (i % 20)) / 10),
            inside = i >= 20;
          const spreadAtRim = spread * (1 - rounded * (inside ? 0.49 : 0.12));
          // The aperture of a pursed vowel is an oval centred on the resting
          // seam, with raised commissures released. Carry the outer lip along
          // by the same displacement to preserve its vermilion thickness.
          const inner = sealed[20 + (i % 20)];
          const travel = (s > 0 ? upperTravel : 1 - upperTravel) * s * gap * mouthWidth;
          const unrounded = p[1] - travel;
          const oval = p[1] - inner[1] + sealed[25][1] - travel;
          const y =
            unrounded + (oval - unrounded) * rounded - 0.04 * mouthWidth * labiodental * Math.max(0, s) ** 2;
          const z = p[2] - mouthWidth * purse * (0.45 + 0.55 * Math.abs(s));
          const contact = labiodental * Math.max(0, -s) ** 3 * (inside ? 1 : 0.55);
          // The lower wet line rises to the fixed upper incisal edge for /f,v/.
          const edgeY = mouthOrigin[1] + mouthWidth * upperIncisalEdge[1];
          const edgeZ = mouthOrigin[2] + mouthWidth * upperIncisalEdge[2];
          return [
            mouthOrigin[0] + (p[0] - mouthOrigin[0]) * spreadAtRim,
            y + contact * (edgeY - (inner[1] - travel)),
            z + contact * (edgeZ - inner[2]),
          ];
        });
      }
      if (inspectLips) {
        if (resting) meshLips = closedContour(meshLips);
      }
      const nose = showSkin && !cutaway ? identity.nasalSurface : null;
      const fit = (zoom * 0.88) / specimen.radius[Number(cutaway)];
      const projectMesh = (point: number[]) => {
        const centered = cutaway ? point : [point[0], point[1], point[2] - 0.095];
        const v = follow ? rotate(centered, follow) : centered;
        const x = v[0] * Math.cos(yaw) + v[2] * Math.sin(yaw),
          z = v[2] * Math.cos(yaw) - v[0] * Math.sin(yaw);
        const y = v[1] * Math.cos(pitch) - z * Math.sin(pitch);
        // Fit a rotation-invariant envelope (in resting mouth widths) into
        // the shorter viewport axis, including cheeks, jaw and posterior wall.
        return [
          (x * fit) / Math.max(1, aspect),
          -y * fit * Math.min(aspect, 1),
          (z * Math.cos(pitch) + v[1] * Math.sin(pitch)) * 0.5,
        ];
      };
      const projectLocal = (p: number[]) => projectMesh(local(p));
      const forward = 2 * (projectMesh([0, 0, 1])[2] - projectMesh([0, 0, 0])[2]);
      const frontVisible = forward > 0;
      const material =
        resting || quality === 'basic'
          ? null
          : portraitMaterial(samples, meshLips, base.p, rounding, quality);
      if (material && samples.length > 1) {
        const openness = clip((meshLips[35][1] - meshLips[25][1]) / mouthWidth / 0.12, 0, 1);
        const factor = material.stretch * smoothStep(openness);
        meshLips = meshLips.map(([x, y, z]) => [x + (x - centerTarget[0]) * factor, y, z]);
      }
      const meshGap = inspectLips
        ? inspectLips[0]
        : clip((meshLips[35][1] - meshLips[25][1]) / mouthWidth, 0, 0.55);
      // Teaching gestures set an inter-incisor gap independently of lip spread.
      const jawTravel = 1.18;
      // Lips can part while the incisors stay close. Fit the rigid mandible
      // to the detected lower tooth band, using the same hinge as the shader.
      // Project the moving lower edge along the screen-space lip normal.
      // Weak reference highlights are common at portrait resolution.
      const jawFor = (lips: number[][], gap: number, travel: number) => {
        const threshold = speech ? 0.024 : 0.055;
        if (gap <= threshold) return travel;
        const span = rotate(diff(base.p[10], base.p[0]), s.r);
        const length = Math.max(0.001, Math.hypot(span[0], span[1]));
        const normal = s.r.slice(3, 6).map((v, k) => (v * span[0] - s.r[k] * span[1]) / length);
        const frontal = smoothStep(clip((Math.abs(s.r[8]) - 0.67) / 0.29, 0, 1));
        const signal = exposure?.[3] || 0;
        const reveal =
          frontal * (1 - 0.87 * Math.max(0, rounding)) * (1 - smoothStep(clip((gap - 0.32) / 0.18, 0, 1)));
        const freeLip = inspectLips ? 1 - inspectLips[3] : 1;
        const weight =
          smoothStep(clip((gap - threshold) / (speech ? 0.07 : 0.082), 0, 1)) *
          (speech ? frontal : (signal + (1 - signal) * reveal) * freeLip);
        const edge = dot(diff(lips[35], mouthOrigin), normal) / mouthWidth;
        // Leave the incisal edge above the projected lower wet line.
        // Do not widen a narrow consonant or force teeth through rounded lips.
        const band = inspectLips
          ? 0.2 + 0.035 * smoothStep(clip((gap - 0.13) / 0.14, 0, 1))
          : (speech?.lower ?? 0.155 + 0.024 * signal);
        const target = edge - Math.min(inspectLips ? 0.06 : referenceVideo ? 0.043 : 0.051, gap * band);
        // Allow the jaw to descend when repositioning both lips uncovers
        // too much lower enamel. Preserve explicit phoneme clearances.
        let lo = Math.min(speech ? 0.018 : 0.04, travel),
          hi = inspectLips ? travel : Math.min(0.69, travel + 0.15);
        for (let i = 0; i < 9; i++) {
          const mid = (lo + hi) * 0.5,
            [y, z] = incisalMidpoint(mid);
          const projected =
            (2 * y - upperIncisalEdge[1]) * normal[1] + (2 * z - upperIncisalEdge[2]) * normal[2];
          if (projected < target) lo = mid;
          else hi = mid;
        }
        return travel + (hi - travel) * weight;
      };
      let inspectionGap = meshGap * jawTravel;
      if (inspectLips) {
        const clearance = inspectLips[4] ?? meshGap * 0.62;
        let lo = 0,
          hi = 0.48;
        for (let i = 0; i < 12; i++) {
          const a = (lo + hi) / 2;
          if (2 * (incisalMidpoint(a)[0] - upperIncisalEdge[1]) < clearance) lo = a;
          else hi = a;
        }
        inspectionGap = resting && clearance === 0 ? 0 : hi;
      }
      // Keep the prescribed gap for an interdental tip even if fitting the
      // lower enamel band to a narrow lip opening would close it.
      const forwardTip = smoothStep(clip((tongue[3] - 0.88) / 0.076, 0, 1));
      const fittedJaw = jawFor(meshLips, meshGap, inspectionGap);
      inspectionGap = fittedJaw + (inspectionGap - fittedJaw) * forwardTip;
      const contactAt = (gap: number) => {
        const angle = Math.atan(gap / 0.68);
        return { origin: mouthOrigin, sin: Math.sin(angle), cos: Math.cos(angle) };
      };
      // Light enters between the lips even when the two arches nearly touch.
      const lipAperture = inspectLips ? Math.max(inspectionGap, 1.35 * meshGap) : meshGap;
      const dental = contactAt(inspectionGap);
      // The incisal edges remain visible past profile. Let the specimen
      // walls and the depth buffer occlude them as the camera turns.
      const tissue =
        resting || inspectLips
          ? null
          : frame.tissue?.map((row, i) =>
              row.map((v, k) => clip(v - (referenceVideo ? s.tissue?.[i]?.[k] || 0 : 0), -0.1, 0.1)),
            );
      const expression =
        demoMuscle ||
        (resting ? null : frame.expression?.map((v, i) => v - (referenceVideo ? s.expression?.[i] || 0 : 0)));
      const lipsAtRest =
        meshLips === s.p ||
        (!inspectLips &&
          !referenceVideo &&
          pts.every((p, i) => p.every((v, k) => Math.abs(v - neutral[i][k]) < 1e-6)));
      const rig = {
        fine: quality === 'detail',
        material,
        lips: meshLips,
        resting,
        lipsAtRest,
        tissue,
        expression,
        aperture: meshGap,
        rounding,
        dental,
        mouthOrigin,
        mouthWidth,
        jaw: inspectionGap,
        tongue,
        lipAperture,
      };
      // Compress wide openings in portrait space around the same anchor
      // for lips, lining and teeth. Keep the resting texture at native scale.
      if (referenceVideo && !resting) {
        const weight = smoothStep(clip((meshGap - 0.1) / 0.24, 0, 1));
        const scale = 1 - weight * (0.075 + 0.045 * clip(rounding, 0, 1));
        rig.lips = meshLips.map((p) => p.map((v, k) => mouthOrigin[k] + (v - mouthOrigin[k]) * scale));
        rig.mouthWidth *= scale;
      }
      if (!mesh) return compose(s, rig);
      const visibleInterior = inspectLips ? inspectLips[0] > 0.001 : !resting;
      const bounds = specimen.rim;
      const rim =
        showSkin && (!cutaway || wire)
          ? {
              x: centerTarget[0] + bounds.x * mouthWidth,
              y: centerTarget[1] + bounds.y * mouthWidth,
              rx: bounds.rx * mouthWidth,
              ry: bounds.ry * mouthWidth,
            }
          : null;
      if (!cutaway) {
        const meshRoll = smoothStep(clip(meshGap / 0.13, 0, 1));
        fillSurface(
          view,
          meshLips,
          base.p,
          projectLocal,
          specimenCoordinates(identity),
          rig.tissue,
          rig.expression,
          nose,
          rim,
          false,
          meshRoll,
          inspectLips ? clip(inspectLips[2] / 0.12, 0, 1) : rounding,
          dental,
        );
        const last = showSkin ? LAYERS : LIP;
        // Extrude the displayed perimeter to one continuous posterior disk.
        // The cut face shares every boundary vertex with the side wall.
        const rearZ = specimen.rear;
        const hub = projectMesh([0, 0, rearZ]);
        cover.set(hub, sectionRings * N * 7);
        for (let i = 0; i < N; i++) {
          const [x, y] = liningArc[i];
          const outer = rim
            ? local([rim.x + rimSide(x, y) * rim.rx, rim.y + y * rim.ry, 0])
            : local(curve(meshLips, i, 0));
          const back = projectMesh([outer[0], outer[1], rearZ]);
          const edge = (last * N + i) * 7;
          for (let j = 0; j < sectionRings; j++)
            for (let k = 0; k < 3; k++) {
              cover[(j * N + i) * 7 + k] =
                view[edge + k] + ((back[k] - view[edge + k]) * j) / (sectionRings - 1);
            }
        }
        mesh.vertices(cover);
        mesh.depth(true);
        mesh.draw(specimenBands[0], [0.67, 0.45, 0.39]);
        mesh.draw(specimenBands[1], [0.55, 0.3, 0.29]);
        mesh.draw(specimenBands[2], [0.59, 0.34, 0.35]);
        mesh.vertices(view);
        mesh.depth(true);
        mesh.offset(wire);
        const lipImage = identity.meshLipImage;
        const wall = visibleInterior ? lipReturn : backShell;
        if (!visibleInterior)
          mesh.draw(wall, [1, 1, 1], identity.image, identity.image, 0, false, false, true, 1, lipImage);
        mesh.draw(lipSurface, [1, 1, 1], identity.image, identity.image, 0, false, false, true, 1, lipImage);
        if (showSkin)
          mesh.draw(
            skinSurface,
            [1, 1, 1],
            identity.image,
            identity.image,
            0,
            false,
            false,
            false,
            1,
            lipImage,
          );
        mesh.offset(false);
        if (wire && frontVisible) {
          if (showSkin) {
            mesh.draw(muscleLines, faceWireColor, null, null, 0, true);
            mesh.draw(muscleNodes, [1, 0.84, 0.57], null, null, 0, false, false, false, 2.4);
          }
          mesh.draw(lines, lipWireColor, null, null, 0, true);
          mesh.draw(nodes, [0.75, 1, 0.91], null, null, 0, false, false, false, 2.6);
        }
        mesh.mask(1);
        mesh.depthWrite(false);
        mesh.colorWrite(false);
        mesh.draw(innerOpening, [0, 0, 0]);
        mesh.draw(lipReturn, [0, 0, 0]);
        mesh.draw(cavity, [0, 0, 0]);
        mesh.mask(3);
        mesh.draw(lipSurface, [0, 0, 0]);
        mesh.depthWrite(true);
        mesh.mask(2);
        if (visibleInterior) {
          // Drop the specimen backing, then restore lip depth so teeth can
          // occlude the far lip without showing through the near lip.
          mesh.clearDepth();
          mesh.draw(lipSurface, [0, 0, 0]);
          mesh.colorWrite(true);
          // Keep the rounded return of the lip in front of the vestibule.
          mesh.draw(wall, [1, 1, 1], identity.image, identity.image, 0, false, false, true, 1, lipImage);
          drawLining(
            mesh,
            view,
            meshLips,
            mouthOrigin,
            mouthWidth,
            (p) => projectMesh(p.map((v, k) => v + origin[k])),
            inspectionGap,
          );
        } else mesh.colorWrite(true);
      }
      // Inspection uses the selected articulation even when the reference
      // video is paused on a completely different vowel.
      // Show the bite in a shared moving frame. The shader already rotates
      // the mandible; counter-rotate the entire specimen about that same
      // hinge so arches, palate, tongue and lip wire retain their contacts.
      const upperShare =
        0.38 - 0.1 * smoothStep(clip(inspectionGap / 0.32, 0, 1)) - 0.035 * Math.max(0, rounding);
      const tilt = -upperShare * Math.atan(inspectionGap / 0.68);
      const cs = Math.cos(tilt),
        sn = Math.sin(tilt);
      const anatomical = ([x, y, z]: number[]) =>
        projectMesh([x, cs * (y + 0.05) - sn * (z - 0.78) - 0.12, sn * (y + 0.05) + cs * (z - 0.78) + 0.15]);
      if (cutaway || visibleInterior)
        mesh.oral(
          cutaway ? anatomical : (p) => projectMesh(p.map((v, j) => v + origin[j])),
          inspectionGap,
          rig.tongue,
          1,
          tongueGrid,
          cutaway,
          cutaway && sectioned,
          tissues,
          null,
          lipAperture,
        );
      mesh.mask(0);
      if (cutaway && wire) {
        fillSurface(
          view,
          meshLips,
          base.p,
          (p) => anatomical(p.map((v, k) => (v - mouthOrigin[k]) / mouthWidth)),
          null,
          rig.tissue,
          rig.expression,
          null,
          rim,
          false,
          0,
          0,
          dental,
        );
        mesh.vertices(view);
        mesh.depth(true);
        if (showSkin) mesh.draw(muscleLines, faceWireColor, null, null, 0, true);
        mesh.draw(lines, lipWireColor, null, null, 0, true);
        mesh.draw(nodes, [0.64, 0.83, 0.77], null, null, 0, false, false, false, 1.8);
        mesh.depth(false);
      }
      return !untracked && compose(s, rig);
    },
  };
}
