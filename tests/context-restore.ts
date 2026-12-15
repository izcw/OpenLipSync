// Force a real browser context loss, including on a paused frame with no RAF.
export async function verifyContextRestore() {
  const { createOpenLipSync } = await import('./openlipsync.js');
  const { stage } = await import('./render.js');
  const { loadProfile } = await import('./profile.js');
  const { calibration, portrait } = await import('./default-avatar.js');
  const canvas = document.createElement('canvas');
  const player = await createOpenLipSync({ canvas, quality: 'detail' });
  const before = canvas.toDataURL();
  const pose = { gap: 0.24, purse: 0.06, spread: 0.92 };
  player.draw({ pose });
  const open = canvas.toDataURL();
  if (open === before) throw Error('Test frame did not move');

  async function cycle(target: HTMLCanvasElement, during: () => void) {
    const gl = target.getContext('webgl')!;
    const extension = gl.getExtension('WEBGL_lose_context');
    if (!extension) throw Error('Context loss extension unavailable');
    function once(type: string) {
      return new Promise<Event>((resolve, reject) => {
        const timer = setTimeout(() => reject(Error('Timed out: ' + type)), 8000);
        target.addEventListener(
          type,
          (e) => {
            clearTimeout(timer);
            resolve(e);
          },
          { once: true },
        );
      });
    }
    const loss = once('webglcontextlost');
    extension.loseContext();
    const event = await loss;
    if (!event.defaultPrevented) throw Error('Renderer did not opt into context restoration');
    during();
    // The browser must finish dispatching loss before it can restore.
    await new Promise(requestAnimationFrame);
    const restored = once('webglcontextrestored');
    extension.restoreContext();
    await restored;
    if (gl.isContextLost() || gl.getError() !== gl.NO_ERROR) throw Error('Invalid state after restoration');
  }
  await cycle(canvas, () => {});
  if (canvas.toDataURL() !== open) throw Error('Paused pose was lost');
  await cycle(canvas, () => {
    if (player.draw()) throw Error('Lost context reported a successful submission');
  });
  if (canvas.toDataURL() !== before) throw Error('Reset while lost was ignored');
  if (!player.draw({ pose }) || canvas.toDataURL() !== open) throw Error('Playback did not resume');
  player.dispose();

  const samples = await loadProfile(calibration, portrait);
  const mesh = document.createElement('canvas');
  mesh.style.cssText = 'position:fixed;left:-2000px;width:360px;height:300px';
  document.body.append(mesh);
  const actor = document.createElement('canvas');
  const scene = stage(mesh, actor, redraw);
  function redraw() {
    scene.draw({ frame: null, neutral: samples[0].p, samples, inspectLips: [0.2, 1, 0.03, 0], wire: true });
  }
  redraw();
  const wire = mesh.toDataURL();
  const front = actor.toDataURL();
  await cycle(mesh, redraw);
  await cycle(actor, redraw);
  if (mesh.toDataURL() !== wire || actor.toDataURL() !== front)
    throw Error('Paired canvases lost their state');
  scene.dispose();
  mesh.remove();
  return { paused: true, interrupted: true, paired: true };
}
