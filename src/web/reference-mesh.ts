// Inspection layer only. Neither the image samples nor the full face mesh
// enter the portrait renderer or the exported motion track.
import type { Frame } from './openlipsync.js';
import { uv } from './geometry.js';
import { drawTeeth, toothProbe } from './tooth-trace.js';

const vertices = 468;
const coordinateScale = 16384;
const missing = -32768;

// Compact little-endian file written by backend/face_mesh.py. Validate the
// timebase as well as the dimensions so an old clip can never drift over a new one.
export function decodeFaceMesh(buffer: ArrayBuffer, times: readonly number[]) {
  const header = new DataView(buffer);
  const error = '面部网格与当前视频不匹配';
  if (buffer.byteLength < 12 || header.getUint32(0) !== 0x4f4c5331 || header.getUint16(4, true) !== vertices)
    throw Error(error);
  const edges = header.getUint16(6, true);
  const count = header.getUint32(8, true);
  const offset = 12 + 4 * edges;
  if (!edges || count !== times.length || buffer.byteLength !== offset + 4 * count * (1 + vertices))
    throw Error(error);
  const links = new Uint16Array(buffer, 12, 2 * edges);
  const stamps = new Uint32Array(buffer, offset, count);
  if (links.some((index) => index >= vertices) || stamps.some((t, i) => t !== times[i])) throw Error(error);
  const xy = new Int16Array(buffer, offset + count * 4);
  const points = new Float32Array(vertices * 2);
  return (ctx: CanvasRenderingContext2D, index: number, w: number, h: number, fit: number) => {
    const start = 2 * vertices * index;
    if (index < 0 || index >= count || xy[start] === missing) return;
    for (let j = 0; j < points.length; j += 2) {
      points[j] = (xy[start + j] * w) / coordinateScale;
      points[j + 1] = (xy[start + j + 1] * h) / coordinateScale;
    }
    ctx.beginPath();
    for (let j = 0; j < links.length; j += 2) {
      const a = links[j] * 2,
        b = links[j + 1] * 2;
      ctx.moveTo(points[a], points[a + 1]);
      ctx.lineTo(points[b], points[b + 1]);
    }
    // Keep the fine lines translucent when the face only occupies a few pixels.
    const span = Math.hypot(points[66] - points[526], points[67] - points[527]) * fit;
    ctx.lineWidth = Math.max(0.48, Math.min(0.9, span / 190)) / fit;
    ctx.strokeStyle = 'rgba(149,207,255,.76)';
    ctx.stroke();
  };
}

type Camera = { scale: number; dx: number; dy: number };
type Options = { face: boolean; lips: boolean; teeth: boolean };

export function referenceMesh(
  video: HTMLVideoElement,
  canvas: HTMLCanvasElement,
  notice: HTMLElement,
  invalidate: () => void,
) {
  const ctx = canvas.getContext('2d')!;
  const probe = toothProbe();
  let render: ReturnType<typeof decodeFaceMesh> | undefined;
  let active: AbortController | undefined;
  let source = '';
  let painted = false;

  function notify(message: string) {
    notice.textContent = message;
    notice.hidden = !message;
  }

  // Fetch only on demand. A slow response must not overwrite a newly selected clip.
  async function load(id: string, times: readonly number[], enabled: boolean) {
    if (id !== source || !enabled) {
      active?.abort();
      active = undefined;
      notify('');
      if (source !== id) render = undefined;
      source = id;
    }
    if (!id || !enabled || active || render) return;
    const request = (active = new AbortController());
    const timer = window.setTimeout(() => {
      if (active === request) notify('正在提取面部网格…');
    }, 240);
    try {
      const res = await fetch('/data/' + encodeURIComponent(id) + '/face-mesh.bin', {
        signal: request.signal,
      });
      if (!res.ok) throw Error('面部网格暂不可用，重新勾选可重试');
      const bytes = await res.arrayBuffer();
      if (request.signal.aborted) return;
      render = decodeFaceMesh(bytes, times);
      notify('');
      invalidate();
    } catch {
      if (!request.signal.aborted) notify('面部网格暂不可用，重新勾选可重试');
    } finally {
      clearTimeout(timer);
      if (active === request) active = undefined;
    }
  }

  function draw(frame: Frame | null, index: number, options: Options, camera?: Camera) {
    if (!options.face && !options.lips && !options.teeth) {
      if (painted) ctx.clearRect(0, 0, canvas.width, canvas.height);
      painted = false;
      return;
    }
    const cssWidth = canvas.clientWidth,
      cssHeight = canvas.clientHeight;
    const cw = Math.round(cssWidth * devicePixelRatio),
      ch = Math.round(cssHeight * devicePixelRatio);
    if (canvas.width !== cw) canvas.width = cw;
    if (canvas.height !== ch) canvas.height = ch;
    ctx.clearRect(0, 0, cw, ch);
    const w = video.videoWidth,
      h = video.videoHeight;
    if (!cw || !ch || !frame || frame.occluded || !w || !h || video.readyState < 2 || video.seeking) return;
    const { scale, dx, dy } = camera ?? { scale: 1, dx: 0, dy: 0 };
    const fit = Math.min(cssWidth / w, cssHeight / h) * scale;
    const unit = fit * devicePixelRatio;
    ctx.save();
    // Apply the close-up here instead of scaling a low-resolution overlay bitmap.
    ctx.setTransform(
      unit,
      0,
      0,
      unit,
      (cw - w * unit) / 2 - dx * scale * devicePixelRatio,
      (ch - h * unit) / 2 - dy * scale * devicePixelRatio,
    );
    ctx.beginPath();
    ctx.rect(0, 0, w, h);
    ctx.clip();
    ctx.lineJoin = 'round';
    const pose = { ...frame, width: w, height: h };
    const lips = frame.p.map((p) => {
      const [u, v] = uv(p, pose);
      return [u * w, v * h];
    });
    function contour(start: number) {
      ctx.moveTo(lips[start][0], lips[start][1]);
      for (let i = start + 1; i < start + 20; i++) ctx.lineTo(lips[i][0], lips[i][1]);
      ctx.closePath();
    }
    if (options.face && render) {
      ctx.save();
      ctx.beginPath();
      ctx.rect(0, 0, w, h);
      contour(0);
      ctx.clip('evenodd');
      render(ctx, index, w, h, fit);
      ctx.restore();
    }
    if (options.teeth) {
      ctx.save();
      ctx.beginPath();
      contour(20);
      ctx.clip();
      drawTeeth(ctx, probe(video, frame, lips), fit);
      ctx.restore();
    }
    if (options.lips) {
      ctx.beginPath();
      contour(0);
      contour(20);
      ctx.strokeStyle = '#01c2c3';
      ctx.lineWidth = 1.2 / fit;
      ctx.stroke();
    }
    ctx.restore();
    painted = true;
  }
  return { load, draw };
}
