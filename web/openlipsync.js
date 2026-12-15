// Public browser API. Only the host owns playback, clocks and animation scheduling.
import {stage} from './render.js?v=1215.9';
import {loadProfile,lastFrame,sampleSpeech} from './profile.js?v=1215.9';

export const version='1.0.0';
export const apiVersion=1;
export const qualities=Object.freeze(['basic','balanced','detail']);
const vector=(a,n)=>Array.isArray(a)&&a.length===n&&a.every(Number.isFinite);
const contour=a=>Array.isArray(a)&&a.length===40&&a.every(p=>vector(p,3));
function number(value,min,max){
  if(!Number.isFinite(value)||value<min||value>max)throw new RangeError('Expected '+min+' … '+max);
  return value;
}

// Validate the time axis once when loading, never scan a long clip per draw.
export async function loadTrack(url){
  const response=await fetch(url);
  if(!response.ok)throw Error('Track HTTP '+response.status);
  const track=await response.json();
  const {times,frames}=track;
  if(!Array.isArray(times)||!times.length||!Array.isArray(frames)||times.length!==frames.length||
    times.some((v,i)=>!Number.isFinite(v)||v<0||i>0&&v<times[i-1]))throw Error('Invalid track timeline');
  return track;
}

export async function createOpenLipSync({canvas,profile=new URL('./materials/profile.json',import.meta.url),quality='balanced'}){
  if(!(canvas instanceof HTMLCanvasElement))throw TypeError('Expected a dedicated canvas');
  function setQuality(value){
    if(!qualities.includes(value))throw RangeError('Unknown quality: '+value);
    quality=value;
  }
  setQuality(quality);
  let samples=await loadProfile(profile);
  let renderer=stage(null,canvas);
  function draw({pose,track,timeMs=0,actor,source='speech'}={}){
    if(!renderer)throw Error('Renderer disposed');
    if(pose&&track)throw TypeError('Choose pose or track');
    let target=null;
    if(actor){
      const {video,track:motion,timeMs:stamp}=actor;
      if(!Number.isFinite(stamp)||stamp<0)throw TypeError('Missing actor timeMs');
      if(video.readyState<2||video.seeking)return false;
      const frame=motion.frames[lastFrame(motion.times,stamp+.5)];
      if(!frame?.p)return false;
      target={...frame,image:video,width:video.videoWidth,height:video.videoHeight};
    }
    let neutral=samples[0].p,frame={p:neutral},rest=true,lips=null,tongue=null,reference=false;
    if(track){
      number(timeMs,0,Infinity);
      if(!contour(track.neutral))throw TypeError('Invalid neutral contour');
      neutral=track.neutral;
      const i=lastFrame(track.times,timeMs),a=track.frames[i];
      if(!['speech','video'].includes(source))throw RangeError('Unknown track source');
      reference=source==='video';
      frame=reference?a:sampleSpeech(track,i,timeMs);
      rest=!frame||!!frame.atRest||!!frame.occluded||timeMs<track.times[0]||
        (!reference&&contour(frame.p)&&frame.p.every((p,j)=>p.every((v,k)=>Math.abs(v-neutral[j][k])<1e-6)));
      if(rest)frame={p:neutral};
      if(!contour(frame.p))throw TypeError('Invalid frame contour');
    }else if(pose){
      const {gap=0,spread=1,purse=0,contact=0,teeth,tongue:shape}=pose;
      lips=[number(gap,0,.55),number(spread,.65,1.4),number(purse,0,.15),number(contact,0,1)];
      if(teeth!==undefined)lips.push(number(teeth,0,.48));
      if(shape!==undefined&&!vector(shape,4))throw TypeError('Expected four tongue controls');
      tongue=shape||null;rest=gap<=.001;
    }
    renderer.draw(frame,neutral,samples,false,target,false,false,tongue,true,false,lips,rest,false,false,reference,'zh-CN',null,quality);
    return true;
  }
  draw();
  return {draw,setQuality,dispose(){
    if(!renderer)return;
    renderer=samples=null;
    canvas.getContext('webgl')?.getExtension('WEBGL_lose_context')?.loseContext();
  }};
}
