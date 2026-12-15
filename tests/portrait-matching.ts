// In-browser readback on the bundled portrait, without the lab or a TTS key.
import type { Quality } from '../src/web/openlipsync.ts';
import type { Portrait } from '../src/web/types.ts';

export async function verifyPortraitMatching() {
  const { stage } = await import('./render.js');
  const { loadOralModel } = await import('./anatomy.js');
  const { calibration, portrait } = await import('./default-avatar.js');
  const { loadProfile } = await import('./profile.js');
  const { projectedMouthWidth, uv, mid } = await import('./geometry.js');
  const { portraitOptics, portraitMaterial } = await import('./material.js');
  const { opticalKernel } = await import('./portrait-resolve.js');
  const { qualities } = await import('./openlipsync.js');
  const [samples] = await Promise.all([loadProfile(calibration, portrait), loadOralModel()]);
  const base = samples[0];
  const create = (width: number, height: number) =>
    Object.assign(document.createElement('canvas'), { width, height });
  function actor(width: number, blur = 0) {
    const height = Math.round((width * base.height) / base.width);
    const image = create(width, height);
    const ctx = image.getContext('2d', { willReadFrequently: true })!;
    ctx.imageSmoothingQuality = 'high';
    if (blur) ctx.filter = 'blur(' + blur + 'px)';
    ctx.drawImage(base.image, 0, 0, width, height);
    return { ...base, image, width, height };
  }
  const small = actor(182),
    normal = actor(910),
    soft = actor(910, 2.4),
    upscale = actor(1820);
  const [scaled] = await loadProfile(calibration, new URL(small.image.toDataURL()));
  if (scaled.width !== small.width || scaled.height !== small.height)
    throw Error('Ignored decoded asset dimensions');
  const atlas = (set: typeof samples) => portraitMaterial(set, set[0].p, set[0].p, 0, 'detail').canvas;
  if (atlas([scaled]).width >= atlas(samples).width) throw Error('Lip atlas discarded source detail');
  const profiles = [small, normal, soft, upscale].map(portraitOptics);
  if (
    profiles.some((p) => !(p.sigma > 0 && Number.isFinite(p.light))) ||
    profiles[2].sigma <= profiles[1].sigma + 0.3 ||
    profiles[3].sigma <= profiles[1].sigma * 1.25
  )
    throw Error('Missing native and effective resolution response ' + JSON.stringify(profiles));
  // Drive optical sampling with the decoded frame clock, not wall time.
  // A held frame may be redrawn much later by zoom or method selection.
  const motion = actor(910);
  const current = Object.assign(motion.image, { revision: 1, mediaTime: 0 });
  const first = portraitOptics(motion);
  current.getContext('2d')!.drawImage(soft.image, 0, 0);
  current.revision++;
  current.mediaTime = 0.18;
  if (portraitOptics(motion) !== first) throw Error('Recalibrated adjacent video frames');
  current.revision++;
  current.mediaTime = 0.42;
  const adapted = portraitOptics(motion);
  if (!(adapted.sigma > first.sigma && adapted.sigma < profiles[2].sigma))
    throw Error('Did not smooth at the next video sample');
  current.mediaTime = 0.14;
  if (Math.abs(portraitOptics(motion).sigma - profiles[2].sigma) > 0.01)
    throw Error('Reused a future optical estimate after rewinding');
  // Same face on a wider canvas. A change in framing alone must not
  // increase the spatial bandwidth of a small, distant mouth.
  const padded = {
    ...small,
    width: normal.width,
    image: create(normal.width, small.height),
    scale: (small.scale * small.width) / normal.width,
    origin: [(small.origin[0] * small.width) / normal.width, small.origin[1]] as [number, number],
  };
  padded.image.getContext('2d')!.drawImage(small.image, 0, 0);
  if (
    Math.abs(portraitOptics(padded).sigma - profiles[0].sigma) > 0.02 ||
    Math.abs(projectedMouthWidth(padded) - profiles[0].span) > 0.01
  )
    throw Error('Frame width overrode mouth pixels');
  for (const sigma of [0.3, 0.65, 1, 1.8, 2.6, 4]) {
    const taps = opticalKernel(sigma);
    let center = 1,
      variance = 0;
    for (let i = 0; i < taps.length; i += 2) {
      const p = taps[i],
        w = taps[i + 1];
      if (w === 0) continue;
      if (p < i + 1 || p > i + 2 || !Number.isFinite(p + w)) throw Error('Invalid optical taps');
      center -= 2 * w;
      const f = p - Math.floor(p);
      variance += 2 * w * (p * p + f * (1 - f));
    }
    if (!(center > 0 && Math.abs(Math.sqrt(variance) - sigma) < 0.23))
      throw Error('Unstable optical footprint');
  }

  const canvas = create(1, 1);
  const scene = stage(null, canvas);
  const gl = canvas.getContext('webgl')!;
  function draw(action: Portrait, quality: Quality, gap = 0.21) {
    scene.draw({ frame: null, neutral: base.p, samples, action, quality, inspectLips: [gap, 1, 0, 0] });
    if (canvas.width !== action.width || canvas.height !== action.height)
      throw Error('Scaled the output canvas');
    const view: Int32Array = gl.getParameter(gl.VIEWPORT);
    if (
      gl.getParameter(gl.FRAMEBUFFER_BINDING) !== null ||
      view[0] ||
      view[1] ||
      view[2] !== canvas.width ||
      view[3] !== canvas.height
    )
      throw Error('Leaked offscreen state');
  }
  function read(x: number, y: number, w: number, h: number) {
    const pixels = new Uint8Array(w * h * 4);
    gl.readPixels(x, canvas.height - y - h, w, h, gl.RGBA, gl.UNSIGNED_BYTE, pixels);
    if (gl.getError() !== gl.NO_ERROR) throw Error('Invalid portrait resolve');
    return pixels;
  }
  // Compare the same oral region at equal dimensions. The absolute
  // Laplacian should fall when the camera loses focus, on every method.
  function measure(action: Portrait, quality: Quality) {
    draw(action, quality);
    const [x, y] = uv(action.p[25], action);
    const span = projectedMouthWidth(action);
    const w = Math.round(span * 0.58),
      h = Math.round(span * 0.31);
    const pixels = read(
      Math.round(x * action.width) - Math.floor(w * 0.5),
      Math.round(y * action.height) - Math.floor(h * 0.45),
      w,
      h,
    );
    const luma = (i: number) => 0.3 * pixels[i] + 0.6 * pixels[i + 1] + 0.1 * pixels[i + 2];
    let energy = 0,
      light = 0;
    for (let j = 1; j < h - 1; j++)
      for (let k = 1; k < w - 1; k++) {
        const i = 4 * (w * j + k);
        const level = luma(i);
        if (level > 110 && pixels[i] - pixels[i + 1] < 32) light++;
        energy += Math.abs(4 * level - luma(i - 4) - luma(i + 4) - luma(i - 4 * w) - luma(i + 4 * w));
      }
    if (light < 0.012 * w * h) throw Error('Lost enamel on ' + quality + ' ' + w);
    return { pixels, energy: energy / ((w - 2) * (h - 2)) };
  }
  // A wide vowel must retain both front incisors while the lower teeth
  // recede into shade at the sides. Probe bands of the bundled portrait,
  // not individual pixels, to tolerate filtering and GPU rounding.
  function checkArchLight(quality: Quality) {
    scene.draw({
      frame: null,
      neutral: base.p,
      samples,
      action: normal,
      quality,
      inspectLips: [0.35, 1.025, 0, 0, 0.28],
    });
    const [x, y] = uv(mid(normal.p), normal);
    const span = projectedMouthWidth(normal);
    const radius = Math.ceil(0.28 * span),
      above = Math.ceil(0.09 * span),
      below = Math.ceil(0.36 * span);
    const w = radius * 2 + 1;
    const data = read(
      Math.round(x * normal.width) - radius,
      Math.round(y * normal.height) - above,
      w,
      above + below,
    );
    const peak = (from: number, to: number, top: number, bottom: number) => {
      let sum = 0,
        count = 0;
      for (let col = 0; col < w; col++) {
        const u = Math.abs(col - radius) / span;
        if (u < from || u > to) continue;
        let brightest = 0;
        for (let row = Math.round(top * span); row < Math.round(bottom * span); row++) {
          const k = 4 * ((below - row - 1) * w + col);
          if (data[k] - data[k + 1] < 40) brightest = Math.max(brightest, data[k + 1]);
        }
        sum += brightest;
        count++;
      }
      return sum / count;
    };
    const upper = peak(0, 0.08, -0.08, 0.09);
    const lower = peak(0, 0.08, 0.12, 0.34);
    const sides = peak(0.2, 0.25, 0.12, 0.34);
    if (!(upper > 120 && lower > 100 && sides < lower * 0.65))
      throw Error('Unbalanced tooth lighting on ' + quality + ' ' + [upper, lower, sides].join('/'));
  }
  // At lip closure the moving skin surrounds an unrendered opening.
  // The green stripes must move, but uniform red must stay uniform even
  // at partially covered pixels along the rim and on translucent actors.
  function checkClosedRim(width: number, opacity: number) {
    const action = actor(width);
    const { image, height } = action;
    const ctx = image.getContext('2d')!;
    ctx.clearRect(0, 0, width, height);
    ctx.globalAlpha = opacity;
    for (let x = 0; x < width; x += 2) {
      ctx.fillStyle = x % 4 ? '#dfb96c' : '#df7a6c';
      ctx.fillRect(x, 0, 2, height);
    }
    const input = { samples, action, neutral: action.p };
    scene.draw({ ...input, frame: null });
    const source = read(0, 0, width, height);
    const tissue = [
      [0.1, 0.04, 0],
      [-0.09, 0.04, 0],
      [0, 0.03, 0],
      [0, 0.07, 0],
    ];
    for (const quality of qualities) {
      scene.draw({ ...input, quality, frame: { p: action.p, tissue } });
      const warped = read(0, 0, width, height);
      let moved = 0;
      for (let i = 0; i < source.length; i += 4) {
        if (warped[i + 3] !== source[i + 3]) throw Error('Closed rim changed actor alpha');
        if (Math.abs(warped[i] - source[i]) > 3) throw Error('Closed lip contour halo on ' + quality);
        if (Math.abs(warped[i + 1] - source[i + 1]) > 4) moved++;
      }
      if (!moved) throw Error('Closing lips disabled cheek motion');
    }
  }
  const results = [];
  try {
    checkClosedRim(364, 1);
    checkClosedRim(910, 0.68);
    for (const quality of qualities) {
      checkArchLight(quality);
      const near = measure(normal, quality),
        defocused = measure(soft, quality);
      if (defocused.energy >= near.energy * 0.85)
        throw Error('Synthetic edges did not match the source on ' + quality);
      const distant = measure(small, quality),
        framed = measure(padded, quality);
      const delta =
        distant.pixels.reduce((a, v, i) => a + Math.abs(v - framed.pixels[i]), 0) / distant.pixels.length;
      if (delta > 1) throw Error('Canvas padding changed the mouth: ' + delta);
      canvas.style.cssText = 'width:220px;transform:scale(4)';
      const repeated = measure(normal, quality);
      if (repeated.pixels.some((v, i) => Math.abs(v - near.pixels[i]) > 1))
        throw Error('Preview zoom changed the mouth');
      results.push([quality, near.energy, defocused.energy]);
    }

    // Transparent and fractional coverage inside and outside the moving
    // lips must survive even when a tooth moves under the transparent area.
    const cutout = actor(455);
    const ctx = cutout.image.getContext('2d')!;
    ctx.clearRect(0, 0, 40, cutout.height);
    ctx.clearRect(234, 306, 7, 38);
    ctx.globalCompositeOperation = 'destination-out';
    ctx.fillStyle = 'rgba(0,0,0,.45)';
    ctx.fillRect(250, 291, 12, 55);
    scene.draw({ frame: null, neutral: base.p, samples, action: cutout });
    const bg = read(0, 0, cutout.width, cutout.height);
    let changed = 0;
    for (const quality of qualities) {
      draw(cutout, quality);
      const frame = read(0, 0, cutout.width, cutout.height);
      for (let i = 0; i < frame.length; i += 4) {
        if (frame[i + 3] !== bg[i + 3]) throw Error('Actor alpha changed');
        if (frame[i] === bg[i] && frame[i + 1] === bg[i + 1] && frame[i + 2] === bg[i + 2]) continue;
        if (!bg[i + 3] || i > frame.length * 0.6) throw Error('Changed a transparent or distant pixel');
        changed++;
      }
    }
    if (!changed) throw Error('Missing covered mouth');
    return { results, changed, spread: profiles.map((p) => p.sigma) };
  } finally {
    scene.dispose();
  }
}
