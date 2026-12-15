import { defineComponent, h, onMounted, onBeforeUnmount, ref, watch } from 'vue';
import { mount } from './session.js';
import type { PropType } from 'vue';
import type { Input, Quality, Player } from './props.js';
export type * from './props.js';

export const OpenLipSync = defineComponent({
  name: 'OpenLipSync',
  props: {
    profile: [String, URL],
    sdkUrl: String,
    input: Object as PropType<Input>,
    quality: String as PropType<Quality>,
  },
  emits: { ready: (_player: Player) => true, error: (_error: Error) => true },
  setup(props, { emit }) {
    const host = ref<HTMLDivElement | null>(null);
    let session: ReturnType<typeof mount> | undefined;
    const update = () => session?.update(props.input, props.quality);
    function start() {
      session?.dispose();
      if (!host.value) return;
      session = mount(host.value, props, {
        ready: (player) => emit('ready', player),
        error: (error) => emit('error', error),
      });
      update();
    }
    onMounted(start);
    watch(
      () => [props.profile, props.sdkUrl],
      () => {
        if (host.value) start();
      },
    );
    watch(() => [props.input, props.quality], update);
    onBeforeUnmount(() => session?.dispose());
    return () => h('div', { ref: host });
  },
});
