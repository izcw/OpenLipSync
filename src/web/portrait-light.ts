// Sample the solved wet line in the portrait camera, after head rotation,
// lip roll and dental contact. Lighting follows the same aperture as the
// stencil, independently of the inspection camera and reference video.
export const lightIntervals = 8;

export class PortraitLight {
  readonly axis = new Float32Array(4);
  readonly arc = new Float32Array((lightIntervals + 1) * 2);
  x = 0;
  y = 0;

  // The first ring runs from the left corner along the upper lip and
  // returns along the lower lip. Surface positions are in WebGL clip space.
  update(surface: Float32Array, columns: number, width: number, height: number, restPixels: number) {
    const half = columns / 2;
    this.x = surface[0];
    this.y = surface[1];
    const dx = (surface[7 * half] - this.x) * width * 0.5;
    const dy = (surface[7 * half + 1] - this.y) * height * 0.5;
    const span = Math.hypot(dx, dy);
    // A collapsed opening has no stable screen-space basis.
    if (!(span >= 1 && restPixels >= 1)) {
      this.axis.fill(0);
      this.arc.fill(0);
      return;
    }
    // Along the current chord in fractions of its length, downwards in
    // resting mouth widths. A pucker must not amplify the vertical light.
    const along = 0.5 / (span * span);
    const down = 0.5 / (span * restPixels);
    const ax = (this.axis[0] = dx * width * along);
    const ay = (this.axis[1] = dy * height * along);
    const bx = (this.axis[2] = dy * width * down);
    const by = (this.axis[3] = -dx * height * down);
    // Projected columns need not be uniformly spaced. Walk each side once,
    // skipping backwards-facing segments near a turned or pursed corner.
    for (let row = 0; row < 2; row++) {
      let sample = 1,
        u = 0,
        v = 0;
      for (let i = 1; i <= half && sample < lightIntervals; i++) {
        const k = (row ? columns - i : i) * 7;
        const x = surface[k] - this.x,
          y = surface[k + 1] - this.y;
        const next = x * ax + y * ay;
        if (next <= u) continue;
        const value = x * bx + y * by;
        while (sample < lightIntervals && sample <= next * lightIntervals) {
          const t = (sample / lightIntervals - u) / (next - u);
          this.arc[sample * 2 + row] = v + t * (value - v);
          sample++;
        }
        u = next;
        v = value;
      }
    }
  }
}
