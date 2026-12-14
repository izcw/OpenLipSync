import {stage,topology,enamelExposure,captureShare} from './render.js?v=1214.24';
import {startStream} from './stream.js?v=1214.24';
const $=id=>document.getElementById(id);
const ref=$('ref'), audio=$('audio'), notice=$('state');
let track,reference,referenceId,profile,media=ref,speech=false,dirty=true,previous=-1,busy=false;
const scene=stage($('mesh'),$('result'),()=>{dirty=true;});
const baselines=new Map();
const action=$('action');
let actionTrack,profileId;
let liveClock=null,actionPTS=null,paint=0,inputCount=0,intervalStart=0,lastStats=0;
let openingStart=null;
function durationLabel(ms){
  return ms<=1000?Math.round(ms)+' ms':(ms/1000).toFixed(2)+' s';
}
function resetMetrics(start=false){
  openingStart=start?performance.now():null;
  intervalStart=paint=inputCount=0;
  $('firstOpen').textContent=start?'等待中':'—';
  delete $('firstOpen').dataset.ms;
  $('renderRate').textContent=$('sampleRate').textContent='—';
  delete $('rates').dataset.renderFps;delete $('rates').dataset.inputFps;
}
const actionFrame=document.createElement('canvas'),actionPixels=actionFrame.getContext('2d',{alpha:false});
let referencePTS=null;
let referenceIdle=true;
ref.addEventListener('play',()=>{referenceIdle=false;dirty=true;});
ref.addEventListener('seeking',()=>{if(ref.currentTime>0){referenceIdle=false;dirty=true;}});
if(ref.requestVideoFrameCallback){
  const presented=(_,meta)=>{
    referencePTS=meta.mediaTime;dirty=true;
    ref.requestVideoFrameCallback(presented);
  };
  ref.requestVideoFrameCallback(presented);
}
if(action.requestVideoFrameCallback){
  const presented=(_,meta)=>{
    if(action.readyState>=2){
      if(actionFrame.width!==action.videoWidth||actionFrame.height!==action.videoHeight){
        actionFrame.width=action.videoWidth;actionFrame.height=action.videoHeight;
      }
      actionPixels.drawImage(action,0,0);
      actionPTS=meta.mediaTime;dirty=true;
    }
    action.requestVideoFrameCallback(presented);
  };
  action.requestVideoFrameCallback(presented);
}
const names={'dh-mini':'DH_live_mini 2.0',gan:'Wav2Lip + GAN',wav:'Wav2Lip',muse:'MuseTalk 1.5',latent:'LatentSync 1.5',xingyun:'星云 Test3'};
function message(s,error=false){notice.textContent=s;notice.classList.toggle('error',error);}
async function json(url,options){
  const res=await fetch(url,options);
  if(!res.ok){let data;try{data=await res.json();}catch{} throw Error(typeof data?.detail==='string'?data.detail:'请求失败（'+res.status+'）');}
  return res.json();
}
async function operation(status,fn){
  if(busy)return;busy=true;stopDemo();media.pause();resetMetrics();message(status);
  document.querySelectorAll('aside button,.library button,.library input,.library select,#play,#step,#prevStep').forEach(el=>el.disabled=true);
  try{await fn();}catch(e){resetMetrics();message(e.message,true);}
  finally{busy=false;document.querySelectorAll('aside button,.library button,.library input,.library select,#play,#step,#prevStep').forEach(el=>el.disabled=false);}
}
function lastFrame(times,t){
  let lo=0,hi=times.length;
  while(lo<hi){const mid=(lo+hi)>>>1;if(times[mid]<=t)lo=mid+1;else hi=mid;}
  return Math.max(0,lo-1);
}
const people=new Map([['ayang',{name:'阿央',labels:'自然闭口 自然微张 AH-啊 EE-衣 OO-乌 OH-哦 F-唇齿 M-闭合 S-咝音露齿 L-舌尖上抬'.split(' ')}]]);
const actions=new Map();
const longClips={
  zhStudio:['b755025252840bf4453ec281fcc3f22a','普通话 · 央视郑丽 · 主播说联播 · 01:30'],
  zhFestival:['31e063ce61f04570df4655469cda04e3','普通话 · 央视郑丽 · 主播说联播 · 国庆 · 01:55'],
  hkStudio:['9fb44add38366175eeed519ed9d52c8a','粤语 · 香港政府新闻网 · 女性发言合辑 · 01:02'],
  enStudio:['8abb53191f30c1fff53f0157bf59da76','美式英语 · VOA English in a Minute · 女主持合辑 · 01:16'],
  longStar:['ad7d1f22af0cd7bc33568c9b46aacf9b','星云 · 金融理财专家 · 两轮问答 · 无声 01:12'],
  broadcastHK:['4208228b60636b0d12cee4afc6151b36','香港政府新闻网 · 粤语发言 · 00:37'],
  broadcastHai:['302cfe1a8d7c3f7687f64f4f89d211f1','新闻联播 · 海霞 · 含听播停顿 · 无声 01:03'],
  broadcastPan:['0d565b31635a17dafdf40971228a38f7','新闻联播 · 潘涛 · 含听播停顿 · 无声 01:03'],
  longEn:['7949843b4316e57cf90c1eeac91502ca','美式英语 · VOA 主持人六段合辑 · 00:51'],
  longZh:['06ce0f1b6bd0a6d6fbf3187f12573f75','普通话 · 同一讲者五段合辑 · 00:56'],
  longYue:['90597a5b2fcb8f2ab1c59a01dc97dde4','粤语 · 连续发言 · 01:56']
};
for(const [key,[id,label]] of Object.entries(longClips)){
  const button=$(key);
  button.title=label;
  button.onclick=()=>operation('载入长视频…',()=>setReference(id,label));
  fetch('/data/'+id+'/clip.mp4',{headers:{Range:'bytes=0-0'}}).then(response=>{
    button.hidden=!response.ok;
    return response.body?.cancel();
  }).catch(()=>{button.hidden=true});
}
for(const [key,map] of [['rigPeople',people],['rigActions',actions]]){
  try{
    for(const [id,entry] of JSON.parse(localStorage.getItem(key)||'[]')){
      if(/^[0-9a-f]{32}$/.test(id)&&typeof entry.name==='string')map.set(id,entry);
    }
  }catch{}
}
function remember(key,map){
  try{localStorage.setItem(key,JSON.stringify([...map]))}catch{}
}
function refreshActions(){
  const list=$('referenceList');
  const presets={demo:'demo',star:'xingyun',presenter:$('presenter').dataset.source,...Object.fromEntries(Object.entries(longClips).map(([key,[id]])=>[key,id]))};
  const uploaded=!!referenceId&&!Object.values(presets).includes(referenceId);
  for(const [button,id] of Object.entries(presets))$(button).setAttribute('aria-pressed',String(!!id&&id===referenceId));
  if($('otherClips').querySelector('[aria-pressed=true]'))$('otherClips').open=true;
  $('upload').parentElement.classList.toggle('current',uploaded);
  list.classList.toggle('current',uploaded);
  list.replaceChildren(new Option('已上传动作',''),...[...actions].filter(([id])=>!Object.values(presets).includes(id)).map(([id,a])=>new Option(a.name,id)));
  list.hidden=list.options.length<2;list.value=uploaded?referenceId:'';
}
$('referenceList').onchange=e=>{
  const id=e.target.value;
  if(!id)return refreshActions();
  operation('切换动作…',()=>setReference(id,actions.get(id).name).finally(refreshActions));
};
$('personList').onchange=e=>{
  const id=e.target.value;
  operation('切换人物…',async()=>{
    try{await character(id);message('人物已就绪')}finally{$('personList').value=profileId}
  });
};
$('openAssets').onclick=()=>$('assets').showModal();
$('closeAssets').onclick=()=>$('assets').close();
function showAssets(person){
  $('personList').replaceChildren(...[...people].map(([id,p])=>new Option(p.name,id)));
  $('personList').value=profileId;
  $('assetTitle').textContent=person.name+' · 口型素材';
  $('assetCards').replaceChildren(...profile.map((sample,i)=>{
    const card=document.createElement('div'),view=document.createElement('button'),image=new Image();
    const title=String(i+1).padStart(2,'0')+' · '+(person.labels?.[i]||sample.file);
    image.src=sample.image.src;image.alt=title;view.title='查看大图';view.append(image,document.createTextNode(title));
    view.onclick=()=>{$('lightbox').querySelector('img').src=image.src;$('lightbox').showModal()};
    const label=document.createElement('label'),input=document.createElement('input');
    label.className='upload';label.textContent='更换照片';input.type='file';input.accept='image/*';
    input.onchange=()=>{
      const file=input.files[0];input.value='';if(!file)return;
      $('assets').close();
      operation('正在重新拟合口型…',async()=>{
        const files=await Promise.all(profile.map(async(p,j)=>{
          if(i===j)return file;
          const r=await fetch(p.image.src);if(!r.ok)throw Error('无法读取原照片');
          return new File([await r.blob()],p.file,{type:'image/jpeg'});
        }));
        const id=await upload('/api/profile',files,'files');
        const labels=profile.map((p,j)=>j===i?file.name:person.labels?.[j]||p.file);
        await character(id,{name:person.name.replace(/ · 修订\d+$/,'')+' · 修订'+people.size,labels});
        message('口型照片已更新');$('assets').showModal();
      });
    };
    label.append(input);card.append(view,label);return card;
  }));
}
async function character(id,details){
  const data=await json('/data/'+id+'/profile.json');
  const loaded=await Promise.all(data.map(async s=>{
    const image=new Image();image.src='/data/'+id+'/'+s.file;await image.decode();return {...s,image};
  }));
  if(id==='ayang'){
    // Profile silhouette from the side reference, sampled every two image
    // pixels above the nasal base. The frontal mouth is about 29 px wide.
    if(loaded[0].nasalSurface)loaded[0].nasalSurface.profile={
      step:2/29,baseBehindLip:1/29,relief:[0,3,6,7,7,6,4,3,1,0,0].map(px=>px/29)
    };
    const lips=new Image();lips.src=new URL('./materials/ayang-front.png?v=1214.24',import.meta.url);
    await lips.decode();loaded[0].meshLipImage=lips;
  }
  profile=loaded;profileId=id;localStorage.setItem('rigProfile',id);dirty=true;
  if(!people.has(id))people.set(id,details||{name:'人物 '+people.size});
  remember('rigPeople',people);
  showAssets(people.get(id));
  $('ayang').hidden=id==='ayang';
  $('samples').textContent=loaded.length+' 张';
  $('personLabel').textContent=id==='ayang'?'阿央 · 抬手讲解原动作':people.get(id).name+' · 固定头姿';
}
async function setReference(id,label){
  stopDemo();
  if(liveClock){liveClock.pause();liveClock=null;}
  const data=await json('/data/'+id+'/track.json');audio.pause();ref.pause();
  stabilizeCapture(data);
  reference=track=data;referenceId=id;speech=false;media=ref;
  $('transcript').value=data.transcript||'';
  referenceIdle=true;referencePTS=null;ref.src='/data/'+id+'/clip.mp4';ref.load();dirty=true;previous=-1;
  $('sourceLabel').textContent=label;$('back').hidden=true;
  localStorage.setItem('rigReference',JSON.stringify([id,label]));
  if(/^[0-9a-f]{32}$/.test(id)){actions.set(id,{name:label});remember('rigActions',actions)}
  refreshActions();
  const cues={visual:'原声播放 · 舌位按嘴型估算',asr:'按原声识别的普通话驱动舌位',transcript:'按校对台词驱动舌位',
    unavailable:'原声识别未完成，可填写台词对齐舌位','no-speech':'未识别到语音'};
  syncMode();message('视频轨迹已就绪 · '+(cues[data.tongueSource]||'无原声，舌位仅按口形估算'));
}
export function stabilizeCapture(data){
  // Only bridge a single missed detection with closely spaced neighbours.
  // Filter isolated reversals in muscle signals without delaying the lips.
  const {frames,times}=data;
  data.frames=frames.map((frame,i)=>{
    const a=frames[i-1],b=frames[i+1];
    if(!a||!b||times[i+1]-times[i-1]>100)return frame;
    const t=(times[i]-times[i-1])/(times[i+1]-times[i-1]);
    if(!frame){
      if(Math.abs(a.r[2]-b.r[2])>.12||Math.abs(a.scale/b.scale-1)>.1)return frame;
      return interpolate(a,b,t);
    }
    const damp=(v,x,y)=>v+.55*(Math.max(Math.min(x,y),Math.min(Math.max(x,y),v))-v);
    const result={...frame};
    if(a.expression&&b.expression&&frame.expression)
      result.expression=frame.expression.map((v,k)=>damp(v,a.expression[k],b.expression[k]));
    if(a.tissue&&b.tissue&&frame.tissue)
      result.tissue=frame.tissue.map((p,j)=>p.map((v,k)=>damp(v,a.tissue[j][k],b.tissue[j][k])));
    return result;
  });
  // Only correct one-frame reversals in the split, never the aperture or timing.
  const shares=data.frames.map(f=>f&&captureShare(f.p,data.neutral,f.expression));
  shares.forEach((s,i)=>{
    const a=shares[i-1],b=shares[i+1];
    if(!s||!a||!b||times[i+1]-times[i-1]>100||Math.min(a.confidence,s.confidence,b.confidence)<.35)return;
    const f=data.frames[i];
    if([i-1,i+1].some(j=>Math.abs(data.frames[j].r[2]-f.r[2])>.1||Math.abs(data.frames[j].scale/f.scale-1)>.08))return;
    const nearest=Math.max(Math.min(a.upper,b.upper),Math.min(Math.max(a.upper,b.upper),s.upper));
    f.stableShare={...s,upper:s.upper+Math.max(-.065,Math.min(.065,.55*(nearest-s.upper)))};
  });
}
function syncMode(){
  for(const [key,v] of baselines)v.controls=key==='xingyun'||referenceId!=='demo'||speech;
  const status=$('benchNote');if(status)status.textContent=referenceId==='demo'&&!speech?
    '五种驱动使用示例台词，跟随主时间轴。星云为独立采样，可单独播放。':
    '以下为已有样片，当前输入不同，可单独播放作外观参考。';
}
async function upload(url,list,field){
  const form=new FormData();for(const file of list)form.append(field,file);
  return (await json(url,{method:'POST',body:form})).id;
}
$('upload').onchange=e=>{
  const f=e.target.files[0];e.target.value='';if(f)operation('正在逐帧提取头姿和唇缘…',async()=>{
    await setReference(await upload('/api/reference',[f],'file'),f.name);});
};
$('photos').onchange=e=>{
  const files=Array.from(e.target.files).sort((a,b)=>a.name.localeCompare(b.name,undefined,{numeric:true}));
  e.target.value='';if(files.length)operation('正在拟合形象并建立口腔样本库…',async()=>{
    const name=files[0].name.replace(/\.[^.]+$/,'').replace(/[-_ ]?0?1[-_ ]?.*$/,'')||'自定义人物';
    await character(await upload('/api/profile',files,'files'),{name:name+' · '+people.size,labels:files.map(f=>f.name)});message('角色校准完成');});
};
$('demo').onclick=()=>operation('载入示例…',()=>setReference('demo','阿央 · 有声参考样片'));
json('/api/presenter-reference').then(sample=>{
  if(!sample.reference)return;
  $('presenter').hidden=false;$('presenter').dataset.source=sample.reference;refreshActions();
  $('presenter').onclick=()=>operation('载入主持人说话样本…',()=>setReference(sample.reference,'董卿 · 央视访谈近景'));
}).catch(e=>message(e.message,true));
$('alignTongue').onclick=()=>operation('正在对齐原声与所选语言的舌位…',async()=>{
  const text=$('transcript').value.trim();
  if(!text)throw Error('请填写与参考视频一致的原声台词。');
  const {poses,stepMs}=await json('/api/reference-tongue',{method:'POST',
    headers:{'Content-Type':'application/json'},body:JSON.stringify({text,reference:referenceId,language})});
  for(const [i,f] of reference.frames.entries()){
    if(f)f.tongue=poses[Math.min(poses.length-1,Math.max(0,Math.round(reference.times[i]/stepMs)))];
  }
  if(liveClock){liveClock.pause();liveClock=null;}
  media=ref;track=reference;speech=false;$('back').hidden=true;ref.currentTime=0;
  $('sourceLabel').textContent='参考视频 · 原声驱动舌位';syncMode();dirty=true;
  message('原声舌位已对齐，播放可检查发音');
});
$('star').onclick=()=>operation('载入星云实测轨迹…',()=>setReference('xingyun','星云 Test3 · 无声采样'));
$('ayang').onclick=()=>operation('载入形象…',async()=>{await character('ayang');message('阿央素材已就绪');});
$('speak').onclick=()=>operation('正在合成语音并预测唇形…',async()=>{
  const text=$('text').value.trim();if(!text)throw Error('请输入试读内容。');
  resetMetrics(true);
  const {id}=await json('/api/speech',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({text,reference:referenceId,language})});
  const newTrack=await json('/data/'+id+'/track.json');
  ref.pause();audio.src='/data/'+id+'/speech.mp3';media=audio;track=newTrack;speech=true;dirty=true;
  $('sourceLabel').textContent='参考视频已暂停 · 当前由合成音频驱动';$('back').hidden=false;
  syncMode();message('语音已就绪');await audio.play();
});
$('back').onclick=()=>operation('恢复视频轨迹…',async()=>setReference(referenceId,JSON.parse(localStorage.getItem('rigReference'))[1]));
$('live').onclick=async()=>{
  if(busy)return;
  const text=$('text').value.trim();if(!text){message('请输入试读内容。',true);return;}
  stopDemo();media.pause();resetMetrics(true);busy=true;message('正在连接实时语音…');
  let active;
  try{
    active=await startStream(text,referenceId,neutral=>{
      if(media!==active.clock)return;
      track={neutral,frames:[],times:[],coverage:1};
    },(sample,frames,stepMs)=>{
      if(media!==active.clock)return;
      for(const [i,frame] of frames.entries()){
        track.times.push(sample/16+i*stepMs);track.frames.push(frame);
      }
      dirty=true;
    },language);
    liveClock=media=active.clock;speech=true;
    track={neutral:reference.neutral,frames:[],times:[],coverage:1};previous=-1;
    $('sourceLabel').textContent='MiniMax · 边合成边播放';$('back').hidden=false;syncMode();
    busy=false;
    const result=await active.read();
    if(media===active.clock){
      $('live').dataset.measurement=JSON.stringify(result);
      dirty=true;
      message('首包排定播放 '+durationLabel(result.firstAudio)+' · 缓冲中断 '+result.underruns+' 次');
    }
  }catch(e){if(e.name!=='AbortError'&&(!active||media===active.clock)){resetMetrics();message(e.message,true);}}
  finally{busy=false;}
};
$('reset').onclick=()=>scene.reset();
const followMode=$('follow');
try{
  const mode=localStorage.getItem('rigHeadPose');
  if(['none','reference','actor'].includes(mode))followMode.value=mode;
}catch{}
followMode.onchange=()=>{
  try{localStorage.setItem('rigHeadPose',followMode.value)}catch{}
  dirty=true;
};
const examples=new Map(), phoneGroups=new Map();
const voice=$('demoVoice');
import {prepareDemo,articulate} from './demo.js?v=1214.24';
const slow=$('slowDemo');
slow.onchange=()=>{
  voice.playbackRate=slow.checked?.65:1;
  try{localStorage.setItem('rigSlowDemo',String(slow.checked))}catch{}
  if(activeExample()&&voice.paused)playExample(selected);
};
try{slow.checked=localStorage.getItem('rigSlowDemo')==='true'}catch{}
let language='zh-CN', group='', selected='', releaseStart=null, requestNumber=0;
function setPhase(percent){$('phase').value=Math.min(100,Math.max(0,percent));}
function stopDemo(){
  requestNumber++;voice.pause();releaseStart=null;selected='';dirty=true;
  $('syllable').hidden=true;$('articulationHint').textContent='';setPhase(0);
  $('followVideo').setAttribute('aria-pressed','true');
  for(const b of $('phoneCards').children)b.setAttribute('aria-pressed','false');
}
function renderCards(){
  const groups=phoneGroups.get(language)||{};
  $('phoneGroups').replaceChildren(...Object.keys(groups).map(name=>{
    const b=document.createElement('button');b.textContent=language==='en-US'?({'元音':'Vowels · 元音','双元音':'Diphthongs · 双元音','辅音':'Consonants · 辅音'}[name]||name):name;b.setAttribute('aria-pressed',String(name===group));
    b.onclick=()=>{group=name;renderCards();};return b;
  }));
  $('phoneCards').replaceChildren(...Object.entries(groups[group]||{}).map(([key,word])=>{
    const b=document.createElement('button'),symbol=document.createElement('strong'),label=document.createElement('span');
    b.dataset.phone=key;b.lang=language;symbol.textContent=language==='en-US'?'/'+key+'/':key;label.textContent=word;
    b.append(symbol,label);b.setAttribute('aria-pressed',String(selected===key));
    b.onclick=()=>playExample(key);return b;
  }));
}
async function switchLanguage(tab){
  stopDemo();language=tab.dataset.lang;group='';
  for(const b of document.querySelectorAll('[data-lang]')){
    b.setAttribute('aria-selected',String(b===tab));b.tabIndex=b===tab?0:-1;
  }
  $('phonePanel').setAttribute('aria-labelledby',tab.id);renderCards();
  const lang=language;
  try{
    if(!phoneGroups.has(lang)){
      const groups=await json('/api/articulation?language='+lang);
      if(lang==='en-US'&&!Object.values(groups).some(items=>'θ' in items))
        throw Error('当前服务尚未加载美式音标，请更新口型实验服务。');
      phoneGroups.set(lang,groups);
    }
    if(language!==lang)return;
    group=Object.keys(phoneGroups.get(lang))[0];renderCards();
  }catch(e){if(lang===language)message(e.message,true);}
}
for(const b of document.querySelectorAll('[data-lang]')){
  b.onclick=()=>switchLanguage(b);
  b.onkeydown=e=>{
    if(!['ArrowLeft','ArrowRight','Home','End'].includes(e.key))return;
    e.preventDefault();const tabs=[...document.querySelectorAll('[data-lang]')],index=tabs.indexOf(b);
    const other=e.key==='Home'?tabs[0]:e.key==='End'?tabs.at(-1):tabs[(index+(e.key==='ArrowRight'?1:-1)+tabs.length)%tabs.length];
    other.focus();other.click();
  };
}
function activeExample(){return examples.get(language+'/'+selected);}
async function playExample(key){
  stopDemo();media.pause();selected=key;const ticket=requestNumber,id=language+'/'+key;
  $('followVideo').setAttribute('aria-pressed','false');renderCards();
  try{
    if(!examples.has(id))examples.set(id,await prepareDemo(language,key,await json('/api/articulation/'+encodeURIComponent(key)+'?language='+language)));
    if(ticket!==requestNumber)return;
    const demo=activeExample();voice.src=demo.audio;
    $('articulationHint').textContent=demo.hint;$('syllable').hidden=false;dirty=true;
    voice.playbackRate=slow.checked?.65:1;
    await voice.play();
  }catch(e){if(ticket===requestNumber&&e.name!=="AbortError"){stopDemo();message(e.message,true);}}
}
function inspectedGesture(now){
  const example=activeExample();if(!example)return {};
  if(!voice.paused)setPhase(100*voice.currentTime/(voice.duration||example.tongue.length*.02));
  const sample=Number($('phase').value)/100*(example.tongue.length-1),i=Math.floor(sample);
  const interpolate=poses=>poses[i].map((v,k)=>{
    const next=poses[Math.min(i+1,poses.length-1)][k],t=sample-i;
    const slope=(a,b)=>a*b>0?2*a*b/(a+b):0;
    const left=slope(v-(poses[i-1]?.[k]??v),next-v);
    const right=slope(next-v,(poses[i+2]?.[k]??next)-next);
    return v+(next-v)*t*t*(3-2*t)+t*(1-t)*((1-t)*left-t*right);
  });
  const tongue=interpolate(example.tongue),lips=interpolate(example.lips);
  articulate(language,selected,tongue,lips);
  // The recording can end on a vowel. Ease into a sealed resting pose,
  // keeping the selected card available for replay and scrubbing.
  if(sample===example.tongue.length-1){
    const t=releaseStart===null?1:Math.max(0,Math.min(1,(now-releaseStart)/110));
    if(t===1)releaseStart=null;
    const rest=t*t*(3-2*t);
    return {tongue:tongue.map((v,k)=>v*(1-rest)+([.08,.12,.13,.10][k]??0)*rest),
      lips:lips.map((v,k)=>v*(1-rest)+(k===1?rest:0))};
  }
  return {tongue,lips};
}

voice.onended=()=>{if(!voice.ended||!selected)return;setPhase(100);releaseStart=performance.now();dirty=true;};
$('phase').oninput=()=>{voice.pause();releaseStart=null;dirty=true;};
$('followVideo').onclick=stopDemo;
function syncViewCards(){
  const anatomy=$('cutaway').checked;
  $('sectioned').closest('label').hidden=!anatomy;
  $('sectioned').disabled=!anatomy;
  $('tissues').disabled=!anatomy;
  $('tissues').closest('label').title=(anatomy?'':'打开口腔解剖后可查看。')+'红色为颊肌，浅黄色为面神经颊支的示意走向。';
  dirty=true;
}
const viewIds=['trace','cutaway','wire','skin','sectioned','tongueGrid','tissues'];
const viewKey='mouthRig.view.v1';
let savedView;
try{savedView=JSON.parse(localStorage.getItem(viewKey));}catch{}
for(const id of viewIds){
  if(typeof savedView?.[id]==='boolean')$(id).checked=savedView[id];
  $(id).onchange=()=>{
    syncViewCards();
    try{localStorage.setItem(viewKey,JSON.stringify(Object.fromEntries(viewIds.map(k=>[k,$(k).checked]))));}catch{}
  };
}
syncViewCards();

const zoomPanels=[ref.parentElement,$('result').parentElement];
let closeup=false;
$('closeup').onclick=()=>{
  closeup=!closeup;
  $('closeup').setAttribute('aria-pressed',String(closeup));
  for(const panel of zoomPanels)panel.classList.toggle('closeup',closeup);
  dirty=true;
};
function focusMouth(panel,pose,w,h){
  if(!pose?.p||!w||!h){panel.style.removeProperty('--crop');return;}
  const boxW=panel.clientWidth,boxH=panel.clientHeight,fit=Math.min(boxW/w,boxH/h);
  if(!fit)return;
  const corners=[0,10].map(i=>{
    const p=pose.p[i],r=pose.r;
    return [0,3].map((k,j)=>(pose.origin[j]*(j?h:w)+
      w*pose.scale*(p[0]*r[k]+p[1]*r[k+1]+p[2]*r[k+2]))*fit);
  });
  const dx=(corners[0][0]+corners[1][0]-w*fit)/2;
  const dy=(corners[0][1]+corners[1][1]-h*fit)/2;
  const span=Math.hypot(corners[1][0]-corners[0][0],corners[1][1]-corners[0][1]);
  const scale=Math.max(1,Math.min(12,boxW*.46/Math.max(1,span)));
  panel.style.setProperty('--crop',`scale(${scale}) translate(${-dx}px,${-dy}px)`);
}
action.onseeked=action.onloadeddata=()=>dirty=true;
function trace(f){
  const c=$('traceCanvas');
  c.width=Math.round(c.clientWidth*devicePixelRatio);c.height=Math.round(c.clientHeight*devicePixelRatio);
  const ctx=c.getContext('2d');
  if(!$('trace').checked||!f||!ref.videoWidth||speech)return;
  const s=Math.min(c.width/ref.videoWidth,c.height/ref.videoHeight);
  const w=s*ref.videoWidth,h=s*ref.videoHeight;
  ctx.strokeStyle='#2cffe0';ctx.lineWidth=1.2*devicePixelRatio;
  for(const offset of [0,20]){
    ctx.beginPath();
    for(let i=0;i<20;i++){
      const p=f.p[offset+i],x=p.reduce((sum,v,k)=>sum+v*f.r[k],0);
      const y=p.reduce((sum,v,k)=>sum+v*f.r[3+k],0);
      const px=(c.width-w)/2+w*(f.origin[0]+f.scale*x),py=(c.height-h)/2+h*f.origin[1]+w*f.scale*y;
      i?ctx.lineTo(px,py):ctx.moveTo(px,py);
    }
    ctx.closePath();ctx.stroke();
  }
}
$('full').onclick=async()=>{try{document.fullscreenElement?await document.exitFullscreen():await document.documentElement.requestFullscreen();}catch(e){message(e.message,true);}};
document.onfullscreenchange=()=>{$('full').textContent=document.fullscreenElement?'退出全屏':'全屏';dirty=true;};
$('play').onclick=()=>{if(!track)return;if(media.paused){stopDemo();resetMetrics(true);media.play().catch(e=>{resetMetrics();message(e.message,true);});}else media.pause();};
function stepFrame(direction){
  if(!track?.times.length||liveClock===media)return;
  stopDemo();media.pause();if(openingStart!==null)resetMetrics();
  if(media===ref)referenceIdle=false;
  const times=track.times,i=lastFrame(times,media.currentTime*1000+.5);
  media.currentTime=times[Math.max(0,Math.min(times.length-1,i+direction))]/1000;
  dirty=true;
}
$('prevStep').onclick=()=>stepFrame(-1);$('step').onclick=()=>stepFrame(1);
$('time').oninput=e=>{if(track&&Number.isFinite(media.duration)){if(media===ref)referenceIdle=false;media.currentTime=Number(e.target.value)*media.duration;dirty=true;}};
function compare(){
  $('comparison').hidden=!$('comparison').hidden;
  $('compare').setAttribute('aria-expanded',String(!$('comparison').hidden));
  $('compare').textContent=$('comparison').hidden?'显示对照':'收起对照';
  if(!$('comparison').hidden&&!baselines.size){
    const note=document.createElement('p');note.id='benchNote';$('comparison').append(note);
    for(const [key,name] of Object.entries(names)){
      const box=document.createElement('figure'),frame=document.createElement('div'),v=document.createElement('video'),label=document.createElement('figcaption');
      label.textContent=name;v.src='/baseline/'+key;v.preload='metadata';v.muted=true;v.playsInline=true;
      frame.append(v);box.append(frame,label);$('comparison').append(box);baselines.set(key,v);
      if(key==='xingyun'){label.textContent+=' · 独立采样';}
    }
  }
  if($('comparison').hidden)for(const v of baselines.values())v.pause();
  syncMode();
}
$('compare').onclick=compare;
new ResizeObserver(()=>dirty=true).observe($('mesh'));
function interpolate(a,b,weight){
  if(!a||!b||weight<=0)return a;
  const blend=(p,q)=>p.map((v,j)=>v+(q[j]-v)*weight);
  return {...a,guideGap:Number.isFinite(a.guideGap)&&Number.isFinite(b.guideGap)?a.guideGap+(b.guideGap-a.guideGap)*weight:a.guideGap,
    guideLips:a.guideLips&&b.guideLips?blend(a.guideLips,b.guideLips):a.guideLips,
    expression:a.expression&&b.expression?blend(a.expression,b.expression):a.expression,tissue:a.tissue&&b.tissue?a.tissue.map((p,i)=>blend(p,b.tissue[i])):a.tissue,
    tongue:a.tongue&&b.tongue?blend(a.tongue,b.tongue):a.tongue,p:a.p.map((p,i)=>blend(p,b.p[i])),r:blend(a.r,b.r),
    origin:blend(a.origin,b.origin),scale:a.scale+(b.scale-a.scale)*weight};
}
for(const player of [ref,audio])player.addEventListener('ended',()=>{dirty=true;});
let lastResting=false;
function update(now=0){
  requestAnimationFrame(update);
  const live=liveClock!==null&&media===liveClock;
  for(const id of ['prevStep','step','time','play'])$(id).disabled=busy||live;
  if(!track?.frames.length||!profile)return;
  const t=media.currentTime||0,videoFrame=!speech&&media===ref;
  const presentedTime=videoFrame?(referencePTS??t):t;
  const i=lastFrame(track.times,presentedTime*1000+.5);
  $('prevStep').disabled=busy||live||i===0;
  $('step').disabled=busy||live||i===track.times.length-1;
  let target=null;
  if(actionTrack&&profileId==='ayang'&&action.readyState>=2){
    const when=presentedTime%action.duration;
    if(media.paused){
      const times=actionTrack.times,index=lastFrame(times,when*1000+.5);
      // Seeking to an exact frame boundary can decode the preceding frame.
      const seek=(times[index]+(times[index+1]??action.duration*1000))/2000;
      if(!action.seeking&&lastFrame(times,(actionPTS??action.currentTime)*1000+.5)!==index&&
        Math.abs(action.currentTime-seek)>.0001)action.currentTime=seek;
    }else if(!action.seeking&&Math.abs(action.currentTime-when)>.12)action.currentTime=when;
    if(media.paused||busy)action.pause();else if(action.paused)action.play().catch(()=>{});
    // Sample the landmarks and the portrait pixels from the same presented
    // frame, including seeks, pauses and wraparound at the end of the clip.
    const stamp=actionPTS??action.currentTime;
    const pose=actionTrack.frames[lastFrame(actionTrack.times,stamp*1000+.5)];
    target={...pose,width:action.videoWidth,height:action.videoHeight,image:actionPTS===null?action:actionFrame};
  }else action.pause();
  const resting=Boolean(media.ended || (media.paused && (videoFrame?referenceIdle:live||t<.001)));
  if(i!==previous||dirty||!media.paused||releaseStart!==null||!voice.paused||resting!==lastResting){
    lastResting=resting;
    const span=track.times[i+1]-track.times[i],frac=span>0&&span<=100?Math.max(0,Math.min(1,(t*1000-track.times[i])/span)):0;
    const sourceFrame=track.frames[i];
    const f=videoFrame?sourceFrame:interpolate(sourceFrame,track.frames[i+1],frac);
    const demo=inspectedGesture(now);
    const silent=speech&&f?.p.every((point,j)=>point.every((v,k)=>Math.abs(v-track.neutral[j][k])<1e-6));
    const referencePose=videoFrame?f:reference?.frames[lastFrame(reference.times,(referencePTS??ref.currentTime)*1000+.5)];
    const viewRotation=followMode.value==='actor'?(target||profile[0]).r:
      followMode.value==='reference'?referencePose?.r:null;
    const visibleOpening=scene.draw(f,track.neutral,profile,viewRotation,target,$('cutaway').checked,$('wire').checked,
      demo.tongue,$('skin').checked,$('sectioned').checked,demo.lips,
      resting||silent,$('tissues').checked,$('tongueGrid').checked,videoFrame,language,
      videoFrame&&!resting&&!ref.seeking?enamelExposure(ref,f):null);
    if(closeup){
      focusMouth(zoomPanels[0],referencePose,ref.videoWidth,ref.videoHeight);
      const actorPose=target||profile[0];
      focusMouth(zoomPanels[1],actorPose,actorPose.width,actorPose.height);
    }
    if($('trace').checked||dirty)trace(f);
    if(!media.paused&&openingStart!==null&&visibleOpening){
      const elapsed=performance.now()-openingStart;
      $('firstOpen').dataset.ms=Math.round(elapsed);
      $('firstOpen').textContent=durationLabel(elapsed);openingStart=null;
    }else if(media.ended&&openingStart!==null&&!busy){
      $('firstOpen').textContent='未检测到';openingStart=null;
    }
    if(!media.paused){if(!intervalStart){intervalStart=now;}else{paint++;if(f&&i!==previous)inputCount++;}
      if(now-intervalStart>=1000){
        const scale=1000/(now-intervalStart);
        $('renderRate').textContent=(paint*scale).toFixed(1);$('sampleRate').textContent=(inputCount*scale).toFixed(1);
        $('rates').dataset.renderFps=(paint*scale).toFixed(1);$('rates').dataset.inputFps=(inputCount*scale).toFixed(1);
        intervalStart=now;paint=inputCount=0;
      }
    }else{intervalStart=0;paint=inputCount=0;}
    previous=i;dirty=false;
    if(media.paused||now-lastStats>250){
    lastStats=now;
    const actorRotation=viewRotation;
    const stats=[['有效跟踪',(track.coverage*100).toFixed(1)+'%'],['当前帧',(i+1)+' / '+track.frames.length],
      ['唇面 / 口腔顶点',topology.vertices+' / '+topology.oralVertices],['网格跟随偏航',followMode.value==='none'?'不跟随':actorRotation?(Math.atan2(actorRotation[2],actorRotation[8])*180/Math.PI).toFixed(1)+'°':'跟踪丢失']];
    $('stats').replaceChildren(...stats.flatMap(([k,v])=>{const dt=document.createElement('dt'),dd=document.createElement('dd');dt.textContent=k;dd.textContent=v;return [dt,dd];}));
    }
  }
  const duration=Number.isFinite(media.duration)?media.duration:track.times.at(-1)/1000;
  $('clock').textContent=durationLabel(t*1000)+' / '+durationLabel(duration*1000);
  $('clock').dataset.seconds=t;$('time').value=duration?t/duration:0;
  $('play').textContent=media.paused?'播放':'暂停';
  if(!speech&&referenceId==='demo'&&!$('comparison').hidden){
    for(const [key,v] of baselines){
      if(key==='xingyun'||v.readyState<1)continue;
      if(Math.abs(v.currentTime-t)>(media.paused?.025:.14))v.currentTime=Math.min(t,v.duration);
      if(media.paused)v.pause();else if(v.paused&&!v.ended)v.play().catch(()=>{});
    }
  }
}
update();
switchLanguage($('zhTab'));
operation('正在载入实验…',async()=>{
  const actionReady=json('/data/action/track.json').then(data=>{
    actionTrack=data;action.src='/data/action/clip.mp4';action.loop=true;
  });
  const person=character(localStorage.getItem('rigProfile')||'ayang').catch(()=>character('ayang'));
  await Promise.all([actionReady,person]);
  try{const saved=JSON.parse(localStorage.getItem('rigReference'));await setReference(...saved);}
  catch{await setReference('demo','阿央 · 有声参考样片');}
});
