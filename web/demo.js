// HanziGuru teaching clips are local to the non-commercial lab.
const keys='b p m f d t n l g k h j q x zh ch sh r z c s a o e i u ü er ai ei ao ou ia ie ua uo üe iao iou uai uei an en in ün ang eng ing ong ian uan üan uen iang uang ueng iong -i（前） -i（后）'.split(' ');
const files='ba1 po1 mo1 fa1 da1 ta1 na2 le4 ge1 ke1 he1 ji1 qi1 xi1 zhi1 chi1 shi1 ri4 zi1 ci2 si1 a1 o1 e2 yi1 wu1 yu1 er2 ai4 ei1 ao2 ou1 ya1 ye1 wa1 wo1 yue1 yao1 you1 wai1 wei1 an1 en1 yin1 yun1 ang2 heng1 ying1 dong1 yan1 wan1 yuan1 wen1 yang1 wang1 weng1 yong1 zi1 zhi1'.split(' ');
const clamp=x=>Math.min(1,Math.max(0,x));
const ease=x=>clamp(x)**2*(3-2*clamp(x));
const hints={
  sh:'双齿接近，保留气流缝隙。舌尖上抬后收，双唇微拢，转入韵母时稍放松。',
  b:'先闭唇蓄气，下颌预备下移。双唇释放后，舌面降低，下牙随下颌打开。'
};
export async function prepareDemo(language,key,demo){
  const file=language==='zh-CN'&&files[keys.indexOf(key)];
  const fallback={...demo,hint:'合成例音 · '+demo.hint};
  if(!file)return fallback;
  try{
    const path='./voices/'+file+'.mp3';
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
    return {audio:path,hint:'教学录音 · '+(hints[key]||demo.hint),
      lips:remap(demo.lips,[0,1,0,0]),tongue:remap(demo.tongue,[.08,.12,.13,.10])};
  }catch{return fallback;}
}

// Gap is measured between the two central incisal edges in mouth widths.
// A narrow tongue constriction can coexist with parted lips and near occlusion.
export function articulate(language,key,tongue,lips){
  const [gap,width,purse,contact]=lips;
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
