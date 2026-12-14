// Run against a static deployment or the full workbench, without a TTS key.
const assert = require('node:assert/strict');
const {chromium} = require(require.resolve('playwright', {paths:[__dirname, __dirname+'/../../tools/tm-digicol-dpm']}));
(async()=>{
  const browser=await chromium.launch({channel:'chrome',args:['--enable-unsafe-swiftshader']});
  try{
    const page=await browser.newPage();
    const errors=[];
    page.on('pageerror',e=>errors.push(e.message));
    page.on('request',r=>{
      if(/\/(api|data)\//.test(new URL(r.url()).pathname))errors.push(r.url());
    });
    await page.goto(new URL('embed.html',process.argv[2]||'http://127.0.0.1:18779/').href);
    await page.waitForSelector('input:enabled');
    const result=await page.evaluate(async()=>{
      const slider=document.querySelector('input');
      const image=()=>document.querySelector('canvas').toDataURL();
      const rest=image();
      slider.value='.2';
      slider.dispatchEvent(new Event('input'));
      const moved=image()!==rest;
      document.querySelector('button').click();
      const {apiVersion,createOpenLipSync,qualities}=await import('./openlipsync.js');
      const canvas=document.createElement('canvas');
      const player=await createOpenLipSync({canvas});
      for(const quality of qualities){
        player.setQuality(quality);
        player.draw({pose:{gap:.15,purse:.04}});
      }
      const error=canvas.getContext('webgl').getError();
      let rejected=false,closed=false;
      try{player.draw({pose:{gap:NaN}})}catch(e){rejected=e instanceof RangeError}
      player.dispose();player.dispose();
      try{player.draw()}catch(e){closed=true}
      return {apiVersion,moved,reset:image()===rest,error,rejected,closed};
    });
    assert.deepEqual(result,{apiVersion:1,moved:true,reset:true,error:0,rejected:true,closed:true});
    assert.deepEqual(errors,[]);
    console.log('OpenLipSync static SDK passed',result);
  }finally{await browser.close()}
})().catch(e=>{console.error(e);process.exitCode=1});
