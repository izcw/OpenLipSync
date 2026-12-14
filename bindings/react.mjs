import {createElement,useEffect,useRef} from 'react';
import {mount} from './session.mjs';

export function OpenLipSync({profile,sdkUrl,input,quality,onReady,onError,...attrs}){
  const host=useRef(null),session=useRef(null),events=useRef({});
  useEffect(()=>{events.current={onReady,onError}},[onReady,onError]);
  useEffect(()=>{
    const current=mount(host.current,{profile,sdkUrl},{
      ready:player=>events.current.onReady?.(player),
      error:error=>(events.current.onError??console.error)(error)
    });
    session.current=current;
    return ()=>{session.current=null;current.dispose()};
  },[profile,sdkUrl]);
  useEffect(()=>{session.current.update(input,quality)},[profile,sdkUrl,input,quality]);
  return createElement('div',{...attrs,ref:host});
}
