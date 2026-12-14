import {defineComponent,h,onMounted,onBeforeUnmount,ref,watch} from 'vue';
import {mount} from './session.mjs';

export const OpenLipSync=defineComponent({
  name:'OpenLipSync',
  props:{profile:[String,URL],sdkUrl:String,input:Object,quality:String},
  emits:['ready','error'],
  setup(props,{emit}){
    const host=ref(null);
    let session;
    const update=()=>session?.update(props.input,props.quality);
    function start(){
      session?.dispose();
      session=mount(host.value,props,{
        ready:player=>emit('ready',player),error:error=>emit('error',error)
      });
      update();
    }
    onMounted(start);
    watch(()=>[props.profile,props.sdkUrl],()=>{if(host.value)start()});
    watch(()=>[props.input,props.quality],update);
    onBeforeUnmount(()=>session?.dispose());
    return ()=>h('div',{ref:host});
  }
});
