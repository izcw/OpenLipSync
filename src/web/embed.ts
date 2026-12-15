export {};

const status = document.querySelector('#status')!,
  slider = document.querySelector('input')!,
  reset = document.querySelector('button')!;
try {
  const { createOpenLipSync } = await import('./openlipsync.js');
  const player = await createOpenLipSync({ canvas: document.querySelector('canvas')! });
  slider.oninput = () => player.draw({ pose: { gap: slider.valueAsNumber } });
  reset.onclick = () => {
    slider.value = '0';
    player.draw();
  };
  slider.disabled = reset.disabled = false;
  status.textContent = '拖动滑块，直接驱动阿央的三维口型。';
  window.addEventListener('pagehide', (e) => {
    if (!e.persisted) player.dispose();
  });
} catch (e) {
  status.textContent = '初始化失败 · ' + (e instanceof Error ? e.message : String(e));
}
