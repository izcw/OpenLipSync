import type { Input, Quality, Player, Props } from './props.js';
type Callbacks = { ready: (player: Player) => void; error: (error: Error) => void };
function asError(value: unknown) {
  return value instanceof Error ? value : new Error(String(value));
}
// One dedicated canvas per mount. A cancelled async load cannot replace a newer player.
export function mount(
  host: HTMLElement,
  { sdkUrl, profile }: Pick<Props, 'sdkUrl' | 'profile'>,
  events: Callbacks,
) {
  let player: Player | undefined,
    closed = false,
    input: Input | undefined,
    quality: Quality = 'balanced';
  const canvas = document.createElement('canvas');
  canvas.style.cssText = 'display:block;width:100%;height:auto';
  host.append(canvas);
  function render() {
    if (!player || closed) return;
    try {
      player.setQuality(quality);
      player.draw(input);
    } catch (error) {
      events.error(asError(error));
    }
  }
  async function init() {
    const sdk: typeof import('../web/openlipsync.js') = sdkUrl
      ? await import(/* @vite-ignore */ new URL(sdkUrl, document.baseURI).href)
      : await import('openlipsync-browser');
    if (closed) return;
    if (sdk.apiVersion !== 1) throw Error('Expected OpenLipSync API v1');
    const next = await sdk.createOpenLipSync({ canvas, profile });
    if (closed) {
      next.dispose();
      return;
    }
    player = next;
    player.setQuality(quality);
    player.draw(input);
    events.ready(player);
  }
  init().catch((error) => {
    if (!closed) events.error(asError(error));
  });
  return {
    update(value: Input | undefined, mode: Quality = 'balanced') {
      input = value;
      quality = mode;
      render();
    },
    dispose() {
      closed = true;
      player?.dispose();
      canvas.remove();
    },
  };
}
