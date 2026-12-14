// HanziGuru teaching clips are local to the non-commercial lab.
const keys='b p m f d t n l g k h j q x zh ch sh r z c s a o e i u ü er ai ei ao ou ia ie ua uo üe iao iou uai uei an en in ün ang eng ing ong ian uan üan uen iang uang ueng iong -i（前） -i（后）'.split(' ');
const files='ba1 po1 mo1 fa1 da1 ta1 na2 le4 ge1 ke1 he1 ji1 qi1 xi1 zhi1 chi1 shi1 ri4 zi1 ci2 si1 a1 o1 e2 yi1 wu1 yu1 er2 ai4 ei1 ao2 ou1 ya1 ye1 wa1 wo1 yue1 yao1 you1 wai1 wei1 an1 en1 yin1 yun1 ang2 heng1 ying1 dong1 yan1 wan1 yuan1 wen1 yang1 wang1 weng1 yong1 zi1 zhi1'.split(' ');
const us={
  i:'feet',ɪ:'sit',ɛ:'bed',æ:'cat',ɑ:'father',ɔ:'saw',ʊ:'book',u:'boot',ʌ:'cup',ə:'about',ɝ:'bird',ɚ:'teacher',
  eɪ:'day',aɪ:'light',ɔɪ:'boy',aʊ:'now',oʊ:'go',p:'pie',b:'buy',t:'tea',d:'day',k:'key',ɡ:'go',f:'fan',v:'van',
  θ:'thin',ð:'this',s:'sip',z:'zip',ʃ:'she',ʒ:'vision',h:'hat',tʃ:'chip',dʒ:'jaw',m:'map',n:'no',ŋ:'sing',l:'light',ɹ:'red',w:'we',j:'yes'
};
const hk={
  b:'baa1',p:'paa3',m:'maa1',f:'faa1',d:'daa2',t:'taa1',n:'nei5',l:'laa1',g:'gaa1',k:'kaa1',ng:'ngaa4',h:'haa1',
  gw:'gwaa1',kw:'kwaa1',w:'waa1',z:'zaa1',c:'caa1',s:'saa1',j:'ji1',aa:'baa1',i:'ji1',u:'wu1',e:'be1',o:'do1',oe:'hoe1',
  yu:'syu1',ai:'gai1',aai:'gaai1',au:'gau2',aau:'baau1',oi:'hoi1',ou:'gou1',iu:'jiu1',ui:'bui1',eoi:'seoi2',am:'sam1',
  aan:'saan1',aang:'haang1',ing:'sing1',ung:'fung1',ong:'gong1',ap:'zap1',aat:'baat3',ak:'bak1',ik:'sik1',uk:'uk1',
  oek:'goek3',yut:'jyut6','m（自成音节）':'m4','ng（自成音节）':'ng5',si1:'si1',si2:'si2',si3:'si3',si4:'si4',si5:'si5',si6:'si6'
};
const clamp=x=>Math.min(1,Math.max(0,x));
const ease=x=>clamp(x)**2*(3-2*clamp(x));
const hints={
  sh:'双齿接近，保留气流缝隙。舌尖上抬后收，双唇微拢，转入韵母时稍放松。',
  b:'先闭唇蓄气，下颌预备下移。双唇释放后，舌面降低，下牙随下颌打开。'
};
export async function prepareDemo(language,key,demo){
  const mandarin=language==='zh-CN';
  const file=mandarin?files[keys.indexOf(key)]:language==='en-US'?us[key]:hk[key];
  const fallback={...demo,hint:'合成例音 · '+demo.hint};
  if(!file)return fallback;
  try{
    const path='./voices/'+(mandarin?'':language+'/')+file+'.mp3';
    const response=await fetch(path);
    if(!response.ok)return fallback;
    const buffer=await new OfflineAudioContext(1,1,16000).decodeAudioData(await response.arrayBuffer());
    // Find audible onset and decay in 10 ms windows, preserving quiet fricatives.
    const samples=buffer.getChannelData(0),power=[];
    for(let i=0;i<samples.length;i+=160){
      let sum=0;
      for(let j=i;j<Math.min(i+160,samples.length);j++)sum+=samples[j]**2;
      power.push(sum);
    }
    const peak=Math.max(...power),active=x=>x>peak*.001;
    const first=power.findIndex(active),last=power.findLastIndex(active);
    if(last-first<5)return fallback;
    const start=Math.max(0,first-4),end=Math.min(power.length,last+7);
    const remap=(poses,neutral)=>power.map((_,i)=>{
      const u=clamp((i-start)/Math.max(1,end-start));
      const index=u*(poses.length-1),a=Math.floor(index),b=Math.min(a+1,poses.length-1);
      const gain=ease((i-start)/4)*ease((end-i)/6);
      return poses[a].map((v,k)=>neutral[k]+(v+(poses[b][k]-v)*(index-a)-neutral[k])*gain);
    });
    // Anticipate rounded vowels and tongue placements by 20–40 ms.
    // Do not anticipate jaw opening across plosive or lip closures.
    const lead=(rows,channels)=>rows.map((row,i)=>row.map((value,k)=>{
      if(!channels.includes(k)||i<=start||i>=end-4)return value;
      const next=rows[i+2][k],future=rows[i+4][k];
      const weight=Math.min(1,Math.abs(future-value)*6);
      return value+weight*(.24*(next-value)+.12*(future-value));
    }));
    return {audio:path,hint:mandarin?'教学录音 · '+(hints[key]||demo.hint):(language==='en-US'?'美式词典':'粤语女声')+' · '+file+' · '+demo.hint,
      lips:lead(remap(demo.lips,[0,1,0,0]),[1,2]),tongue:lead(remap(demo.tongue,[.08,.12,.13,.10]),[0,1,2])};
  }catch{return fallback;}
}

// Gap is measured between the two central incisal edges in mouth widths.
// A narrow tongue constriction can coexist with parted lips and near occlusion.
export function articulate(language,key,tongue,lips){
  // Keep the narrow palatal opening without pulling the entire rim sideways.
  if(language==='zh-CN'&&['x','j','q','i'].includes(key)){
    const extension=Math.max(0,lips[1]-1);
    lips[1]=Math.min(1,lips[1])+.028*Math.tanh(extension/.08);
    lips[0]*=1-.23*ease(lips[0]/.08);
  }
  const [gap,,purse,contact]=lips;
  const [tip,blade,,place]=tongue;
  const active=ease(gap/.048);
  const retro=language==='zh-CN'&&['sh','zh','ch','r','-i（后）'].includes(key);
  const narrow=ease((Math.max(tip,blade)-.38)/.43)*(1-ease((gap-.07)/.09));
  const constriction=retro?active:narrow;
  if(retro){
    lips[2]+=.014*active;
    lips[1]-=.018*active;
    tongue[0]=Math.min(.97,tip+.045*active);
    tongue[3]=Math.max(-.94,place-.035*active);
  }
  const free=gap*(.54+.22*ease(gap/.28))+.15*Math.max(0,purse);
  const slit=.009+.056*gap;
  const dental=free+(slit-free)*constriction;
  lips[4]=Math.max(0,dental+( .019-dental)*contact);
}
