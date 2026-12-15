import { createApp, h, ref } from 'vue';
import { OpenLipSync, type Quality } from 'openlipsync-browser/vue';

createApp({
  setup() {
    const gap = ref(0),
      quality = ref<Quality>('balanced'),
      show = ref(true);
    return () => [
      h('h2', 'Vue 3'),
      show.value &&
        h(OpenLipSync, {
          // Exercise the optional separately hosted SDK. React uses the default package.
          sdkUrl: '/openlipsync/openlipsync.js',
          input: { pose: { gap: gap.value } },
          quality: quality.value,
          onError: console.error,
        }),
      h('label', [
        '开口',
        h('input', {
          type: 'range',
          min: 0,
          max: 0.32,
          step: 0.01,
          value: gap.value,
          onInput: (e: Event) => (gap.value = (e.target as HTMLInputElement).valueAsNumber),
        }),
      ]),
      h(
        'select',
        {
          'aria-label': '合成方案',
          value: quality.value,
          onChange: (e: Event) => (quality.value = (e.target as HTMLSelectElement).value as Quality),
        },
        ['basic', 'balanced', 'detail'].map((value, i) =>
          h('option', { value }, ['唇部形变', '素材融合', '精细渲染'][i]),
        ),
      ),
      h('button', { onClick: () => (show.value = !show.value) }, show.value ? '卸载' : '挂载'),
    ];
  },
}).mount('#vue');
