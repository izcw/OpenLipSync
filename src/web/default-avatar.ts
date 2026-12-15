// Keep the demonstration portrait out of the initial bundle for hosts
// that provide a custom profile. Both URLs must be statically discoverable.
export const calibration = new URL('./materials/profile.json', import.meta.url);
export const portrait = new URL('./materials/ayang-front.png', import.meta.url);
