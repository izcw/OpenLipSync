// Run from the static SDK page. Compare the UV-only path with the full
// projection at rest, on the same calibrated 3D points and camera.
export async function checkProjection() {
  const { fillSurface, fillActorUV } = await import('./surface.js');
  const { N, LAYERS, LIP, uv, mid, width } = await import('./geometry.js');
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
  // Exercise a left-only lift and a right-only lift in head space. The
  // cheek beside that nasal wing should follow, not the centre of the nose.
  const center = mid(sample.p),
    span = width(sample.p);
  const local = (p: number[]) => p.map((v, k) => (v - center[k]) / span);
  const projectSurface = (points: number[][]) => {
    const result = new Float32Array(count * 7);
    fillSurface(result, points, sample.p, local, null, null, null, null, null, false, 0, 0, null, LAYERS + 1);
    return result;
  };
  const rest = projectSurface(sample.p);
  for (const side of [-1, 1]) {
    const moved = projectSurface(
      sample.p.map((p) => {
        const pull = Math.max(0, 2 * side * (p[0] - center[0]));
        return [p[0] + side * 0.05 * pull, p[1] - 0.07 * pull, p[2]];
      }),
    );
    let cheek = 0,
      nose = 0;
    for (let i = (LIP + 1) * N; i < count; i++) {
      const k = i * 7,
        x = rest[k] * side,
        y = rest[k + 1];
      const dx = (moved[k] - rest[k]) * side,
        dy = moved[k + 1] - rest[k + 1];
      if (i >= LAYERS * N && Math.hypot(dx, dy) > 1e-6) throw Error('Portrait border moved');
      if (y > -0.4 && y < -0.32 && x > 0.39 && x < 0.51) {
        if (dx < 0.002 || dy > -0.003 || Math.hypot(dx, dy) > 0.055) throw Error('Nasal wing pull lost');
        cheek++;
      }
      if (y < -0.37 && Math.abs(x) < 0.12) {
        if (Math.hypot(dx, dy) > 1e-6) throw Error('Nose follows the moving corner');
        nose++;
      }
    }
    if (!cheek || !nose) throw Error('Missing nasal or cheek coverage');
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
