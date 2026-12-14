const {chromium}=require('../../tools/tm-digicol-dpm/node_modules/playwright');
const assert=require('node:assert/strict');
(async()=>{
  const browser=await chromium.launch({channel:'chrome',args:['--enable-unsafe-swiftshader']});
  try{
    const p=await browser.newPage({viewport:{width:1850,height:1060}});
    const errors=[];
    p.on('pageerror',e=>errors.push(e.message));
    await p.goto('http://127.0.0.1:18779');
    await p.waitForFunction(()=>document.querySelector('#state').textContent.includes('就绪'));
    for(const key of ['zhStudio','zhFestival','hkStudio','enStudio','longStar','longEn','longZh','longYue','broadcastHK','broadcastHai','broadcastPan']){
      if(key==='longStar')await p.locator('#otherClips summary').click();
      await p.click('#'+key);
      await p.waitForFunction(k=>document.getElementById(k).ariaPressed==='true'&&document.querySelector('#ref').readyState>=2,key);
      await p.click('#play');
      await p.waitForFunction(()=>document.querySelector('#ref').currentTime>.25);
      await p.click('#play');
      const report=await p.evaluate(async()=>{
        const v=document.querySelector('#ref');
        const app=document.querySelector('script[type=module]').src;
        const {stabilizeCapture}=await import(app);
        const {captureShare,portraitContour}=await import(app.replace('app.js','render.js'));
        const data=await (await fetch(v.src.replace('clip.mp4','track.json'))).json();
        stabilizeCapture(data);
        let before=0,after=0,n=0,changed=0;
        const series=data.frames.map(f=>{
          if(!f||Math.max(Math.abs(f.r[2]),Math.abs(f.r[5]))>.24)return null;
          const raw=captureShare(f.p,data.neutral,f.expression).upper;
          const filtered=f.stableShare?.upper??raw;
          if(raw!==filtered){
            changed++;
            const contour=share=>portraitContour(f.p,data.neutral,data.neutral,[{p:data.neutral}],f.expression,share);
            const old=contour(),next=contour(f.stableShare);
            for(let i=21;i<30;i++)for(let k=0;k<3;k++){
              const delta=(next[60-i][k]-next[i][k])-(old[60-i][k]-old[i][k]);
              if(!(Math.abs(delta)<1e-7))throw Error('Aperture changed');
            }
          }
          return [raw,filtered];
        });
        for(let i=1;i<series.length-1;i++){
          const a=series[i-1],b=series[i],c=series[i+1];
          if(!a||!b||!c)continue;
          const reversal=j=>Math.max(0,Math.min(a[j],c[j])-b[j],b[j]-Math.max(a[j],c[j]));
          before+=reversal(0);after+=reversal(1);n++;
        }
        return {seconds:v.duration,frames:series.length,coverage:data.coverage,n,changed,reduction:1-after/before};
      });
      console.log(key,report);
      assert.ok(report.n>0&&report.reduction>0);
    }
    assert.deepEqual(errors,[]);
  }finally{await browser.close()}
})();
