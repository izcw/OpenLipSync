import {createApp,h,ref} from 'vue';
import {OpenLipSync} from 'openlipsync-browser/vue';

createApp({
  setup(){
    const gap=ref(0),quality=ref('balanced'),show=ref(true);
    return ()=>[
      h('h2','Vue 3'),
      show.value&&h(OpenLipSync,{input:{pose:{gap:gap.value}},quality:quality.value,onError:console.error}),
      h('label',['开口',h('input',{type:'range',min:0,max:.32,step:.01,value:gap.value,onInput:e=>gap.value=e.target.valueAsNumber})]),
      h('select',{'aria-label':'画质',value:quality.value,onChange:e=>quality.value=e.target.value},
        ['basic','balanced','detail'].map((value,i)=>h('option',{value},['基础','融合','精细'][i]))),
      h('button',{onClick:()=>show.value=!show.value},show.value?'卸载':'挂载')
    ];
  }
}).mount('#vue');
