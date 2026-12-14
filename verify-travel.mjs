import fs from 'node:fs';
import assert from 'node:assert/strict';
// Load the same mesh and contour routines in Node without creating a GPU context.
globalThis.document={createElement:()=>({getContext:()=>null})};
globalThis.fetch=async url=>new Response(fs.readFileSync(url));
const {portraitContour,closedContour,openingShare}=await import('./web/render.js');
const root='../../output/口型网格实验/',dir=root+'验收/真人开口/';
const samples=JSON.parse(fs.readFileSync(root+'ayang/profile.json')),base=closedContour(samples[0].p);
const width=p=>Math.hypot(...p[10].map((v,k)=>v-p[0][k]));
const rows=['clip,ms,upperObserved,upperRendered,lowerObserved,lowerRendered'];
for(const file of fs.readdirSync(dir).filter(f=>f.endsWith('.json'))){
 const {frames,times,neutral}=JSON.parse(fs.readFileSync(dir+file));
 let sum=0,count=0,lift=0;
 for(const [i,f] of frames.entries()){
  if(!f||Math.abs(f.r[2])>.45||Math.abs(f.r[5])>.45)continue;
  const out=portraitContour(f.p,neutral,base,samples,f.expression);
  const values=[];
  for(const j of [25,35]){
    const measure=(p,n)=>(p[j][1]-n[j][1])/width(n);
    values.push(measure(f.p,neutral),measure(out,base));
  }
  const [u,a,d,b]=values;
  rows.push([file,times[i],...values].join(','));
  if(d-u>.065&&d-u<.6){
    sum+=(Math.abs(u-a)+Math.abs(d-b))/2;
    lift-=a;count++;
  }
 }
 console.log(file,count,(100*sum/count).toFixed(3),(100*lift/count).toFixed(3));
}
fs.writeFileSync(dir+'travel.csv',rows.join('\n'));
assert.ok(openingShare([.1,1])>openingShare([.35,1]));
assert.ok(openingShare([.1,1.1])>openingShare([.1,.8,.1]));
assert.ok(openingShare([.1,1],[.5,.5])>openingShare([.1,1],[0,0,.5,.5]));
assert.ok(openingShare([.1,1,0,1])<openingShare([.1,1]));
assert.ok(rows.length>1);
