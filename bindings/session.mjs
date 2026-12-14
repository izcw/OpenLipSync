// One dedicated canvas per mount. A cancelled async load cannot replace a newer player.
export function mount(host,{sdkUrl='/openlipsync/openlipsync.js',profile},events){
  let player,closed=false,input,quality;
  const canvas=document.createElement('canvas');
  canvas.style.cssText='display:block;width:100%;height:auto';
  host.append(canvas);
  function render(){
    if(!player||closed)return;
    try{
      player.setQuality(quality);
      player.draw(input);
    }catch(error){events.error(error)}
  }
  async function init(){
    const sdk=await import(/* @vite-ignore */ new URL(sdkUrl,document.baseURI).href);
    if(closed)return;
    if(sdk.apiVersion!==1)throw Error('Expected OpenLipSync API v1');
    const next=await sdk.createOpenLipSync({canvas,profile});
    if(closed){next.dispose();return}
    player=next;
    player.setQuality(quality);
    player.draw(input);
    events.ready(player);
  }
  init().catch(error=>{if(!closed)events.error(error)});
  return {
    update(value,mode='balanced'){input=value;quality=mode;render()},
    dispose(){closed=true;player?.dispose();canvas.remove()}
  };
}
