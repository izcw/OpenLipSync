// Run from the static SDK page. Compare the UV-only path with the full
// projection at rest, on the same calibrated 3D points and camera.
export async function checkProjection() {
  const { fillSurface, fillActorUV } = await import('./surface.js');
  const { N, LAYERS, uv } = await import('./geometry.js');
  const { crownLimit } = await import('./anatomy.js');
  const { loadProfile } = await import('./profile.js');
  const { calibration, portrait } = await import('./default-avatar.js');
  const [sample] = await loadProfile(calibration, portrait);
  const count = N * (LAYERS + 1);
  const texture = new Float32Array(count * 2);
  const full = new Float32Array(count * 7);
  const angles = [0, 0.42, -0.21, 0.69];
  for (const yaw of angles) {
    const cos = Math.cos(yaw),
      sin = Math.sin(yaw);
    const pose = { ...sample, r: [cos, 0, sin, 0, 1, 0, -sin, 0, cos] };
    const project = (p: number[]) => [...uv(p, pose), 0];
    fillActorUV(texture, pose);
    fillSurface(full, pose.p, pose.p, project, null, null, null, null, null, false, 0, 0, null, LAYERS + 1);
    for (let i = 0; i < count; i++) {
      for (let c = 0; c < 2; c++) {
        const v = texture[2 * i + c];
        if (!Number.isFinite(v) || v !== full[7 * i + c]) throw Error('Texture projection drift at ' + i);
      }
    }
  }
  // Two players may take turns drawing different jaw angles in the same
  // module. Returning to a pose must restore its exact collision surface.
  const contacts = (theta: number) => {
    const sin = Math.sin(theta),
      cos = Math.cos(theta);
    return Array.from({ length: 64 * 40 }, (_, i) =>
      crownLimit((i % 64) / 112, Math.floor(i / 64) * 0.01 - 0.1, sin, cos),
    );
  };
  const closed = contacts(0);
  const released = contacts(0.19);
  const again = contacts(0);
  if (again.some((v, i) => v !== closed[i])) throw Error('Stale jaw envelope');
  if (!released.some((v, i) => v !== closed[i])) throw Error('Lower crowns never moved');
  return { comparedUV: count * angles.length * 2, contacts: closed.length };
}
