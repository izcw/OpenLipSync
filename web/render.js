// Two observed contours, with smooth interpolation between the measured anchors.
import {oralRenderer,oralVertices,incisalMidpoint,restingBite} from './anatomy.js';
const N=288, LIP=20, LAYERS=44, BACK=19;
const totalRings=LAYERS+1+BACK;
const mix = (a,b,t) => a.map((v,k)=>v+(b[k]-v)*t);
const diff = (a,b) => a.map((v,k)=>v-b[k]);
const len = a=>Math.hypot(...a);
const smoothStep=t=>t*t*(3-2*t);
const clip=(v,a,b)=>Math.max(a,Math.min(b,v));
const width=p=>len(diff(p[10],p[0]));
const opening=p=>len(diff(p[25],p[35]))/width(p);
function apertureProfile(p){
  const scale=width(p);
  return [2,3,4,5,6,7,8].map(i=>(p[40-i][1]-p[20+i][1])/scale);
}
// Put corresponding points on a common 3-D contact line. Carry the outer
// border with its own lip so contact preserves the original lip thickness.
export function closedContour(points){
  const result=points.map(p=>p.slice());
  for(let i=1;i<10;i++){
    const upper=20+i,lower=40-i,seam=mix(points[upper],points[lower],.32);
    for(const row of [upper,lower]){
      result[row]=seam.slice();
      result[row-20]=points[row-20].map((v,k)=>v+seam[k]-points[row][k]);
    }
  }
  return result;
}
const mid=p=>mix(p[0],p[10],.5);
const rotate=(p,m)=>[0,3,6].map(i=>m[i]*p[0]+m[i+1]*p[1]+m[i+2]*p[2]);
export const topology = {anchors:40, vertices:N*totalRings, oralVertices};

function curve(points,index,offset) {
  const f=index*20/N, i=Math.floor(f), t=f-i;
  const [a,b,c,d]=[-1,0,1,2].map(k=>points[offset+(i+k+20)%20]);
  return b.map((v,j)=>0.5*(2*v+(-a[j]+c[j])*t+
    (2*a[j]-5*v+4*c[j]-d[j])*t*t+(-a[j]+3*v-3*c[j]+d[j])*t*t*t));
}
const triangles=[],lines=[],nodes=[],backShell=[];
function connectRings(indices,ring,next){
  for(let i=0;i<N;i++){
    const j=(i+1)%N,a=ring*N+i,b=ring*N+j,c=next*N+i,d=next*N+j;
    indices.push(a,b,c,c,b,d);
  }
}
for(let j=0;j<LAYERS;j++)connectRings(triangles,j,j+1);
const innerWall=[LIP,...Array.from({length:BACK},(_,j)=>LAYERS+1+j),0];
for(let j=1;j<innerWall.length;j++)connectRings(backShell,innerWall[j-1],innerWall[j]);
for(const rings of [Array.from({length:LIP+1},(_,j)=>j),innerWall]){
  for(let j=0;j<rings.length;j++){
    for(let i=0;i<N;i++){
      const a=rings[j]*N+i;
      lines.push(a,rings[j]*N+(i+1)%N);
      if(i%3===0&&j+1<rings.length)lines.push(a,rings[j+1]*N+i);
      if(i%3===0&&j%2===0)nodes.push(a);
    }
  }
}
const cavity=[];
const lipSurface=triangles.slice(0,LIP*N*6);
// Registered contours of the generated 1536 × 1024 albedo, left to right.
// Each lip samples its own side of the closed seam as the aperture opens.
function lipMaterialUV(){
  const seam=[453,470,470,464,460,467,462,460,462,460,448];
  const upper=[453,390,329,272,207,235,205,261,323,389,448];
  const lower=[453,582,665,719,758,774,761,727,676,597,448];
  const uv=new Float32Array(topology.vertices*3);
  for(let i=0;i<N;i++){
    const u=(1-Math.cos(2*Math.PI*i/N))/2,top=i<=N/2;
    const key=Math.min(9,Math.floor(u*10)),f=u*10-key;
    const at=row=>row[key]*(1-f)+row[key+1]*f;
    for(let j=0;j<totalRings;j++){
      if(j>LIP&&j<=LAYERS)continue;
      const t=j<=LIP?j/LIP:1-(j-LAYERS)/(BACK+1);
      const edge=at(top?upper:lower),y=at(seam);
      const offset=(j*N+i)*3;
      uv[offset]=(148+1234*u)/1536;
      uv[offset+1]=(y+(edge-y)*(.025+.96*t))/1024;
      const fade=clip((1-t)/.42,0,1)*smoothStep(clip(t/.24,0,1));
      uv[offset+2]=fade*fade*(3-2*fade)*Math.sin(Math.PI*u)**.7;
    }
  }
  return uv;
}
const skinSurface=triangles.slice(LIP*N*6);
// Circumoral bands, plus oblique paths from the commissures into the cheeks
// and from the lower lip into the chin. All indices share the driven skin.
const muscleLines=[],muscleNodes=[];
for(let ring=LIP+1;ring<=LAYERS;ring++){
  for(let i=0;i<N;i++)muscleLines.push(ring*N+i,ring*N+(i+1)%N);
  if(ring%2===0)for(let i=0;i<N;i+=3)muscleNodes.push(ring*N+i);
}
for(let start=0;start<N;start+=3){

  let prev=LIP*N+start;
  for(let j=1;j<=LAYERS-LIP;j++){
    const i=start;
    const next=(LIP+j)*N+i;
    muscleLines.push(prev,next);prev=next;
  }
}
// Pair upper and lower inner-lip arcs so a narrow or closed mouth cannot
// be filled by a triangle fan protruding past its sides.
for(let i=0;i<N/2;i++){
  const a=i,b=i+1,c=(N-i)%N,d=N-i-1;
  cavity.push(a,b,c,c,b,d);
}
function lipAxes(points){
  const span=diff(points[10],points[0]),size=len(span);
  if(size<1e-5)return null;
  const x=span.map(v=>v/size),flat=Math.hypot(x[0],x[1]);
  if(flat<1e-4)return null;
  const y=[-x[1]/flat,x[0]/flat,0];
  const z=[-x[2]*y[1],x[2]*y[0],flat];
  return {axis:[x,y,z],center:mid(points),size};
}
const dot=(a,b)=>a[0]*b[0]+a[1]*b[1]+a[2]*b[2];
// Transport expression in the current actor's lip axes. Source head motion,
// absolute size and commissure tilt are already present in the target video.
export function retarget(frame,neutral,actor,samples){
  const rest=lipAxes(neutral),source=lipAxes(frame),target=lipAxes(actor);
  if(!rest||!source||!target)return actor;
  const relative=source.size/rest.size-1;
  const identity=samples[0].p,neutralWidth=Math.max(.001,width(identity));
  const widths=samples.map(s=>width(s.p)/neutralWidth);
  const limit=relative>0?clip(Math.max(...widths)-1,.05,.14):clip(1-Math.min(...widths),.10,.29);
  const stretch=limit*Math.tanh(relative/limit);
  const driven=actor.map((p,i)=>{
    const from=diff(neutral[i],rest.center),to=diff(frame[i],source.center);
    const x=dot(diff(p,target.center),target.axis[0]);
    const lateral=dot(to,source.axis[0])/source.size-dot(from,rest.axis[0])/rest.size;
    const delta=[x*stretch+target.size*clip(lateral,-.06,.06),
      target.size*clip((dot(to,source.axis[1])-dot(from,rest.axis[1]))/rest.size,-.4,.4),
      target.size*.4*clip((dot(to,source.axis[2])-dot(from,rest.axis[2]))/rest.size,-.09,.09)];
    return p.map((v,k)=>v+delta.reduce((sum,d,j)=>sum+d*target.axis[j][k],0));
  });
  // Centre the extra aperture on each character's resting lip seam.
  // Translate both borders with their inner lip to retain its thickness.
  const vertical=target.axis[1];
  for(let i=1;i<10;i++){
    const upper=20+i,lower=40-i;
    const up=dot(diff(driven[upper],actor[upper]),vertical);
    const down=dot(diff(driven[lower],actor[lower]),vertical);
    const gain=smoothStep(clip((down-up)/(target.size*.022),0,1));
    const common=.5*(up+down)*gain;
    for(const index of [upper,lower,i,20-i])
      for(let k=0;k<3;k++)driven[index][k]-=vertical[k]*common;
  }
  return driven;
}
// The speech retargeter centres each frame on its commissures. Recover the
// lost corner elevation, asymmetry and depth from the head-stabilised track.
export function expressionContour(driven,frame,neutral,base){
  const span=width(neutral),target=width(base),scores=frame.expression;
  if(span<.001)return driven;
  const offsets=[0,10].map((index,side)=>{
    const observed=diff(frame.p[index],neutral[index]).map(v=>v/span);
    const transferred=diff(driven[index],base[index]).map(v=>v/target);
    const smile=scores?.[side]||0,frown=scores?.[side+2]||0,dimple=scores?.[side+4]||0;
    // Use measured displacement as the main signal. Local blendshapes
    // support small dimples and lip rolls that the contour alone misses.
    return [clip(observed[1]-transferred[1],-.105,.105)-.014*smile+.014*frown,
      clip(observed[2]-transferred[2],-.07,.07)+.018*dimple];
  });
  return driven.map((p,i)=>{
    const phase=Math.PI*(i%20)/10,c=Math.cos(phase),side=c>=0?0:1;
    const corner=Math.abs(c)**2,press=scores?.[6+side]||0;
    return [p[0],p[1]+target*(offsets[side][0]*corner+
      (i<20?.012*press*Math.sin(phase):0)),
      p[2]+target*(offsets[side][1]*corner-.027*(scores?.[8]||0)*(1-corner))];
  });
}
// The reference video supplies an absolute aperture and seam curvature.
// Carry the target's outer lip together with each corrected inner landmark.
export function referenceContour(frame,neutral,base,samples){
  const driven=retarget(frame,neutral,base,samples);
  const source=lipAxes(frame),rest=lipAxes(neutral),target=lipAxes(driven);
  if(!source||!rest||!target)return driven;
  // A unilateral smile tilts the commissures even after head roll is
  // removed. Rotate the complete contour once instead of lifting its ends.
  const angle=a=>Math.atan2(a.axis[0][1],a.axis[0][0]);
  const roll=angle(source)-angle(rest),cos=Math.cos(roll),sin=Math.sin(roll);
  return driven.map((p,i)=>{
    const inner=20+i%20,offset=diff(frame[inner],source.center);
    const coords=source.axis.map(axis=>dot(offset,axis)*target.size/source.size);
    const q=i===0||i===10?p:p.map((v,k)=>v-driven[inner][k]+target.center[k]+
      coords.reduce((sum,d,j)=>sum+d*target.axis[j][k],0));
    const [x,y]=diff(q,target.center);
    return [target.center[0]+cos*x-sin*y,target.center[1]+sin*x+cos*y,q[2]];
  });
}
function uv(p,s){
  const q=rotate(p,s.r);
  return [s.origin[0]+s.scale*q[0],s.origin[1]+s.scale*s.width/s.height*q[1]];
}
// Sample the inside of the lips at native resolution. A narrow bright,
// low-chroma band helps distinguish visible enamel from an equally open vowel.
const probe=document.createElement('canvas');
probe.width=40;probe.height=20;
const probeContext=probe.getContext('2d',{willReadFrequently:true});
export function enamelCue(image,pose){
  if(!pose||!image||opening(pose.p)<.025)return 0;
  const w=image.videoWidth||image.naturalWidth,h=image.videoHeight||image.naturalHeight;
  if(!w||!h)return undefined;
  const source={...pose,width:w,height:h};
  const points=pose.p.slice(20).map(p=>uv(p,source)).map(([x,y])=>[x*w,y*h]);
  const left=Math.min(...points.map(p=>p[0])),top=Math.min(...points.map(p=>p[1]));
  const width=Math.max(1,...points.map(p=>p[0]-left)),height=Math.max(1,...points.map(p=>p[1]-top));
  probeContext.drawImage(image,left,top,width,height,0,0,40,20);
  const {data}=probeContext.getImageData(0,0,40,20);
  const bands=[[],[],[]],lip=[];
  const sample=(x,y)=>{
    const k=4*(clip(Math.floor((y-top)*20/height),0,19)*40+clip(Math.floor((x-left)*40/width),0,39));
    return [data[k],data[k+1],data[k+2]];
  };
  for(let i=2;i<=8;i++){
    const upper=points[i],lower=points[20-i];
    lip.push(sample(upper[0],top)[0]);
    for(const [band,t] of [.18,.5,.82].entries()){
      const [x,y]=mix(upper,lower,t);
      bands[band].push(sample(x,y));
    }
  }
  const exposure=Math.max(48,lip.sort((a,b)=>a-b)[3]);
  pose.oralBands=bands.flatMap(row=>[0,1,2].map(k=>row.map(c=>c[k]).sort((a,b)=>a-b)[3]/exposure));
  // A bright band above a darker cavity is evidence of enamel even in warm
  // lighting. A uniformly pink interior should not select a toothy sample.
  const [r,g,b,,centreG]=pose.oralBands;
  const chroma=Math.min(g,b)/Math.max(.06,r);
  const band=smoothStep(clip((g-centreG-.022)/.25,0,1))*clip((chroma-.43)/.21,0,1);
  return Math.max(band,smoothStep(clip((chroma-.62)/.25,0,1))*smoothStep(clip((g-.35)/.35,0,1)));
}
function webgl(canvas) {
  const gl=canvas.getContext('webgl',{alpha:false,antialias:true,stencil:true,depth:true,preserveDrawingBuffer:true});
  if(!gl) throw Error('当前浏览器不支持 WebGL。');
  const program=gl.createProgram();
  for(const [type,src] of [[gl.VERTEX_SHADER,`
    attribute vec3 pos,lipMap; attribute vec2 uvA,uvB; varying vec2 a,b; varying float depth,feather,lipWeight; uniform float perimeter;uniform mediump float pointSize;varying float tone;
    varying float cavityRow;
    void main(){gl_Position=vec4(pos,1.);gl_PointSize=pointSize;tone=uvB.y;a=uvA;b=lipMap.x>0.?lipMap.xy:uvB;lipWeight=lipMap.z;depth=pos.z;feather=perimeter>.5?uvB.x:1.;cavityRow=lipMap.x<0.?lipMap.y:-1.;}`],
    [gl.FRAGMENT_SHADER,`precision mediump float;
    varying vec2 a,b; varying float depth,feather,lipWeight; uniform vec3 color;
    varying float tone,cavityRow;uniform vec3 oralGain[3];uniform float sculpt;uniform mediump float pointSize;uniform float textured,blend;uniform sampler2D texA,texB;
    void main(){vec3 c=textured>.5?texture2D(texA,a).rgb:color*(.95-.36*depth);
    if(blend>0.)c=mix(c,texture2D(texB,b).rgb,blend);
    if(cavityRow>=0.)c*=mix(mix(oralGain[0],oralGain[1],smoothstep(.18,.50,cavityRow)),
                                oralGain[2],smoothstep(.50,.82,cavityRow));
    if(lipWeight>.0){
      vec3 fine=texture2D(texB,b).rgb-texture2D(texB,b,3.).rgb;
      c+=clamp(dot(fine,vec3(.299,.587,.114)),-.035,.035)*.55*lipWeight;
    }
    if(pointSize>1.&&distance(gl_PointCoord,vec2(.5))>.5)discard;
    gl_FragColor=vec4(c*mix(1.,tone,sculpt),feather);}`]]){
    const sh=gl.createShader(type); gl.shaderSource(sh,src); gl.compileShader(sh);
    if(!gl.getShaderParameter(sh,gl.COMPILE_STATUS))throw Error(gl.getShaderInfoLog(sh));
    gl.attachShader(program,sh);
  }
  gl.linkProgram(program);
  if(!gl.getProgramParameter(program,gl.LINK_STATUS))throw Error(gl.getProgramInfoLog(program));
  gl.useProgram(program);
  const data=gl.createBuffer();
  const lipAttribute=gl.getAttribLocation(program,'lipMap');
  let lipBuffer,oralRowBuffer;
  const input=[['pos',3,0],['uvA',2,12],['uvB',2,20]].map(([name,n,offset])=>[gl.getAttribLocation(program,name),n,offset]);
  function bind(){
    gl.useProgram(program);gl.bindBuffer(gl.ARRAY_BUFFER,data);
    for(const [loc,n,offset] of input){
      gl.enableVertexAttribArray(loc);gl.vertexAttribPointer(loc,n,gl.FLOAT,false,28,offset);
    }
  }
  const oral=oralRenderer(gl);
  let uploadedVideo=null;
  const un=name=>gl.getUniformLocation(program,name);
  const uniforms=Object.fromEntries(['texA','texB','textured','blend','color','perimeter','sculpt','pointSize'].map(k=>[k,un(k)]));
  gl.uniform1i(uniforms.texA,0);gl.uniform1i(uniforms.texB,1);
  const indices=new Map(),textures=new WeakMap();
  const blank=gl.createTexture();gl.bindTexture(gl.TEXTURE_2D,blank);
  gl.texImage2D(gl.TEXTURE_2D,0,gl.RGBA,1,1,0,gl.RGBA,gl.UNSIGNED_BYTE,new Uint8Array([255,255,255,255]));
  gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MIN_FILTER,gl.LINEAR);
  function texture(image,unit,mipmap=false){
    gl.activeTexture(gl.TEXTURE0+unit);
    if(!image){gl.bindTexture(gl.TEXTURE_2D,blank);return;}
    if(!textures.has(image)){
      const tex=gl.createTexture();textures.set(image,tex);gl.bindTexture(gl.TEXTURE_2D,tex);
      for(const [p,v] of [[gl.TEXTURE_MIN_FILTER,gl.LINEAR],[gl.TEXTURE_MAG_FILTER,gl.LINEAR],[gl.TEXTURE_WRAP_S,gl.CLAMP_TO_EDGE],[gl.TEXTURE_WRAP_T,gl.CLAMP_TO_EDGE]])
        gl.texParameteri(gl.TEXTURE_2D,p,v);
      gl.texImage2D(gl.TEXTURE_2D,0,gl.RGB,gl.RGB,gl.UNSIGNED_BYTE,image);
      if(mipmap){
        gl.generateMipmap(gl.TEXTURE_2D);
        gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MIN_FILTER,gl.LINEAR_MIPMAP_LINEAR);
      }
    }else {
      gl.bindTexture(gl.TEXTURE_2D,textures.get(image));
      if(image!==uploadedVideo&&(image instanceof HTMLCanvasElement||image instanceof HTMLVideoElement&&image.readyState>=2))
        gl.texSubImage2D(gl.TEXTURE_2D,0,0,0,gl.RGB,gl.UNSIGNED_BYTE,image);
    }
    if(image instanceof HTMLVideoElement||image instanceof HTMLCanvasElement)uploadedVideo=image;
  }
  return {
    oral,
    colorWrite(on){gl.colorMask(on,on,on,on);},
    depthWrite(on){gl.depthMask(on);},
    clearDepth(){gl.clear(gl.DEPTH_BUFFER_BIT);},
    offset(on){if(on){gl.enable(gl.POLYGON_OFFSET_FILL);gl.polygonOffset(1,1);}else gl.disable(gl.POLYGON_OFFSET_FILL);},
    depth(on){if(on){gl.enable(gl.DEPTH_TEST);gl.depthFunc(gl.LEQUAL);}else gl.disable(gl.DEPTH_TEST);},
    mask(mode){
      if(mode===0){gl.disable(gl.STENCIL_TEST);return;}
      gl.enable(gl.STENCIL_TEST);gl.stencilFunc(mode===1?gl.ALWAYS:gl.EQUAL,1,255);
      gl.stencilOp(gl.KEEP,gl.KEEP,mode===1?gl.REPLACE:gl.KEEP);
    },
    clear(color){
      uploadedVideo=null;bind();
      const size=canvas.getBoundingClientRect(),d=Math.min(devicePixelRatio,2);
      const w=Math.max(1,Math.round(size.width*d)),h=Math.max(1,Math.round(size.height*d));
      if(canvas.width!==w||canvas.height!==h){canvas.width=w;canvas.height=h;}
      gl.viewport(0,0,w,h);gl.clearColor(...color,1);gl.clear(gl.COLOR_BUFFER_BIT|gl.DEPTH_BUFFER_BIT|gl.STENCIL_BUFFER_BIT);
    },
    vertices(array){bind();gl.bufferData(gl.ARRAY_BUFFER,array instanceof Float32Array?array:new Float32Array(array),gl.DYNAMIC_DRAW);},
    draw(ids,color,imA=null,imB=imA,blend=0,wire=false,feather=false,sculpt=false,pointSize=1,lipImage=null,oralGain=null){
      if(!indices.has(ids)){const buf=gl.createBuffer();indices.set(ids,buf);gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER,buf);
        gl.bufferData(gl.ELEMENT_ARRAY_BUFFER,new Uint16Array(ids),gl.STATIC_DRAW);}
      gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER,indices.get(ids));
      texture(imA,0);texture(lipImage||imB,1,!!lipImage);
      if(lipImage){
        if(!lipBuffer){
          lipBuffer=gl.createBuffer();gl.bindBuffer(gl.ARRAY_BUFFER,lipBuffer);
          gl.bufferData(gl.ARRAY_BUFFER,lipMaterialUV(),gl.STATIC_DRAW);
        }else gl.bindBuffer(gl.ARRAY_BUFFER,lipBuffer);
        gl.enableVertexAttribArray(lipAttribute);gl.vertexAttribPointer(lipAttribute,3,gl.FLOAT,false,0,0);
      }else if(oralGain){
        if(!oralRowBuffer){
          // Opposite aperture vertices are paired by the cavity triangles.
          const rows=new Float32Array(N*3);
          for(let i=0;i<N;i++){rows[i*3]=-1;rows[i*3+1]=i===0||i===N/2?.5:Number(i>N/2);}
          oralRowBuffer=gl.createBuffer();gl.bindBuffer(gl.ARRAY_BUFFER,oralRowBuffer);
          gl.bufferData(gl.ARRAY_BUFFER,rows,gl.STATIC_DRAW);
        }else gl.bindBuffer(gl.ARRAY_BUFFER,oralRowBuffer);
        gl.enableVertexAttribArray(lipAttribute);gl.vertexAttribPointer(lipAttribute,3,gl.FLOAT,false,0,0);
        gl.uniform3fv(un('oralGain[0]'),oralGain);
      }else{
        gl.disableVertexAttribArray(lipAttribute);gl.vertexAttrib3f(lipAttribute,0,0,0);
      }
      gl.uniform1f(uniforms.perimeter,feather?1:0);if(feather){gl.enable(gl.BLEND);gl.blendFunc(gl.SRC_ALPHA,gl.ONE_MINUS_SRC_ALPHA);}
      gl.uniform3fv(uniforms.color,color);gl.uniform1f(uniforms.textured,imA?1:0);gl.uniform1f(uniforms.blend,blend);
      gl.uniform1f(uniforms.sculpt,Number(sculpt));gl.uniform1f(uniforms.pointSize,pointSize);
      gl.drawElements(pointSize>1?gl.POINTS:wire?gl.LINES:gl.TRIANGLES,ids.length,gl.UNSIGNED_SHORT,0);if(feather)gl.disable(gl.BLEND);
    }
  };
}
const quad=[0,1,2,2,1,3];
const neutralBite=incisalMidpoint(0);
// Recess the maxillary incisal edge behind the resting upper lip. With
// equal lip travel this exposes enamel gradually instead of the whole gum.
const dentalSeam=neutralBite[0]+restingBite.overbite*.5+.028;
// Side wall and closed posterior cut face of the lip specimen.
const specimenBands=[[],[],[]];
const sectionRings=4;
for(let j=0;j<sectionRings-1;j++)
  connectRings(specimenBands[j<1?0:1],j,j+1);
for(let i=0;i<N;i++)specimenBands[2].push(3*N+i,3*N+(i+1)%N,4*N);
const liningBands=[],liningSteps=12;
for(let j=0;j<liningSteps;j++)connectRings(liningBands,j,j+1);
const liningArc=Array.from({length:N},(_,i)=>[-Math.cos(i*2*Math.PI/N),-Math.sin(i*2*Math.PI/N)]);
// Include the Cupid's bow when measuring the upper edge. The highest point
// is usually displaced from the centre of the upper lip.
function specimenRim(points,size){
  let left=Infinity,right=-Infinity,top=Infinity,bottom=-Infinity;
  for(let i=0;i<N;i++){
    const [x,y]=curve(points,i,0);
    left=Math.min(left,x);right=Math.max(right,x);top=Math.min(top,y);bottom=Math.max(bottom,y);
  }
  const pad=.46*size;
  return {x:(right+left)/2,y:(bottom+top)/2,rx:(right-left)/2+pad,ry:(bottom-top)/2+pad};
}
function skinMargin(side,vertical,size,specimen){
  const horizontal=specimen ? .46 : .44, height=(specimen||vertical>0) ? .46 : .23;
  return [size*horizontal*side,size*height*vertical,size*(.09*side*side+.045*Math.abs(vertical))];
}
function nasalDepth(nose,x,y){
  const u=clip((x+1)*.5,0,1)*(nose.cols-1),v=clip(1+y/nose.top,0,1)*(nose.rows-1);
  const col=Math.min(Math.floor(u),nose.cols-2),row=Math.min(Math.floor(v),nose.rows-2);
  const k=row*nose.cols+col,dx=u-col,dy=v-row,d=nose.depth;
  return (1-dy)*(d[k]*(1-dx)+d[k+1]*dx)+dy*(d[k+nose.cols]*(1-dx)+d[k+nose.cols+1]*dx);
}
function orbitRadius(lips,rest,local,cutaway,oralOrigin){
  const pivot=cutaway?[oralOrigin[0],oralOrigin[1]+.07,oralOrigin[2]+.63]:[0,0,.095];
  let radius=1.05;
  for(let i=0;i<20;i++){
    const theta=i*Math.PI/10,margin=skinMargin(-Math.cos(theta),-Math.sin(theta),1,true);
    const edge=local(rest[i]).map((v,k)=>v+margin[k]);
    for(const p of [edge,local(lips[i]),local(lips[i+20])]){
      radius=Math.max(radius,len(diff(p,pivot))+.10);
      if(!cutaway)radius=Math.max(radius,len(diff([p[0],p[1],p[2]+.21],pivot))+.07);
    }
  }
  if(cutaway)radius=Math.max(1.24,radius);
  return radius;
}
// Sample the cubic contours once per angular column. Project directly into the reusable GPU upload.
// Front and rear surfaces share their boundary vertices. The outer skin patch
// follows cheek pull, perioral compression and jaw descent, with a fixed border.
function fillSurface(out,points,rest,project,material,tissueMotion,expression=null,nose=null,rim=null,textureUV=false){
  const c=mid(rest),size=width(rest),o=project([0,0,0]);
  const axes=[[1,0,0],[0,1,0],[0,0,1]].map(p=>diff(project(p),o));
  const jaw=diff(points[35],rest[35]),upper=diff(points[5],rest[5]);
  const corners=[diff(points[0],rest[0]),diff(points[10],rest[10])];
  const purse=clip(1-width(points)/size,-.30,.32);
  for(let i=0;i<N;i++){
    const inner=curve(points,i,20),outer=curve(points,i,0),base=points===rest?outer:curve(rest,i,0);
    const theta=2*Math.PI*i/N,side=-Math.cos(theta),vertical=-Math.sin(theta);
    const lobe=Math.abs(vertical),lower=vertical>0;
    const tissue=clip(len(diff(inner,outer))/size,.045,.26)*size;
    const fullness=Math.min(tissue*(lower?.24:.21),.024*size)*lobe;
    const rearDepth=size*(.032+.095*lobe);
    const corner=corners[side<0?0:1], cheek=side*side, jawWeight=Math.max(0,vertical);
    const margin=skinMargin(side,vertical,size,Boolean(rim));
    if(rim){
      margin[0]=rim.x+side*rim.rx-outer[0];margin[1]=rim.y+vertical*rim.ry-outer[1];
    }
    const muscle=[
      corner[0]*cheek*.68+side*jaw[1]*.12-purse*size*side*.15,
      corner[1]*cheek*.62+jaw[1]*jawWeight*.78+upper[1]*Math.max(-vertical,0)*.45,
      corner[2]*cheek*.42+jaw[2]*jawWeight*.44-purse*size*.14
    ];
    if(tissueMotion){
      const lateral=tissueMotion[side<0?0:1],medial=tissueMotion[lower?3:2];
      for(let k=0;k<3;k++){
        const measured=size*(lateral[k]*cheek+medial[k]*(1-cheek));
        muscle[k]=.28*muscle[k]+.72*measured;
      }
    }
    if(expression){
      const sideIndex=side<0?0:1;
      muscle[1]+=size*cheek*.10*(expression[2+sideIndex]-expression[sideIndex]);
      muscle[2]+=size*cheek*(.09*expression[4+sideIndex]-.13*expression[9]);
    }
    for(let j=0;j<totalRings;j++){
      const back=j>LAYERS,skin=j>LIP&&!back;
      const ringT=back?1-(j-LAYERS)/(BACK+1):skin?(j-LIP)/(LAYERS-LIP):j/LIP;
      const t=skin?ringT:ringT*ringT*(3-2*ringT);
      const section=skin?0:Math.sin(Math.PI*ringT);
      const envelope=skin?(1-t)*(1-t):1;
      // Interpolate between the moving vermilion and fixed skin border.
      // A second large displacement here can turn the annulus inside out
      // when the lower lip approaches the chin in an open vowel.
      const spread=skin?t*(1-t)*(1-t):0;
      const fixedY=((rim?outer:base)[1]+margin[1]*t-c[1])/size;
      const fixedX=((rim?outer:base)[0]+margin[0]*t-c[0])/size;
      // End the sample at the nasal base, then close it with the existing
      // perimeter wall. Absorb the extra display margin in the surrounding
      // skin; slope at the cut is one, retaining the native underside profile.
      const nasalMask=skin&&nose?smoothStep(clip((.81-Math.abs(fixedX))/.26,0,1)):0;
      const edgeY=((rim?outer:base)[1]+margin[1]-c[1])/size;
      const crop=nasalMask*Math.max(0,-.305-edgeY)*(1-(1-t)**1.5);
      const sampleY=fixedY+crop;
      const nasalWeight=nasalMask*smoothStep(clip((-sampleY-.12)/.14,0,1));
      const nasalZ=nasalWeight?nasalDepth(nose,fixedX,sampleY):0;
      const offset=(j*N+i)*7;
      out[offset]=o[0];out[offset+1]=o[1];out[offset+2]=o[2];
      for(let k=0;k<3;k++){
        const border=rim&&k<2?outer[k]:base[k];
        let v=skin?outer[k]+(border+margin[k]-outer[k])*t+clip(muscle[k],-.12*size,.12*size)*spread:
          inner[k]+(outer[k]-inner[k])*t;
        if(k===2&&!skin)v+=section*(back?rearDepth:-fullness);
        if(nasalWeight){
          const fixed=base[k]+margin[k]*t+(border-base[k])*t;
          const target=k===2?c[2]+size*nasalZ:fixed;
          v+=(target-v)*nasalWeight;
        }
        if(textureUV&&k===1)v+=size*crop;
        for(let d=0;d<3;d++)out[offset+d]+=v*axes[k][d];
      }
      if(material){
        out[offset+3]=material[(j*N+i)*2];out[offset+4]=material[(j*N+i)*2+1];
        out[offset+5]=envelope;
        // Both surfaces meet at the same value and tangent at the wet line.
        const rimLight=.85+.15*smoothStep(clip(ringT/.45,0,1));
        out[offset+6]=skin?1:back?rimLight-.20*section:rimLight-.035*section;
      }
    }
  }
}
function selectOralSample(dst,base,samples,frame){
  const normalizedWidth=width(dst)/width(base);
  // Match the distribution of the aperture. Rounded vowels and a wide
  // smile can have the same central gap but reveal very different teeth.
  const targetShape=apertureProfile(dst);
  const rank=samples.map(a=>{
    if(!a.aperture)a.aperture=apertureProfile(a.p);
    if(a.enamel===undefined)a.enamel=enamelCue(a.image,a);
    const shapeError=targetShape.reduce((sum,v,i)=>sum+Math.abs(v-a.aperture[i]),0)/targetShape.length;
    const exposureError=frame.enamel===undefined?0:Math.abs(frame.enamel-a.enamel);
    const bandError=frame.oralBands&&a.oralBands?
      frame.oralBands.reduce((sum,x,i)=>sum+Math.abs(x-a.oralBands[i]),0)/9:0;
    const closedPhoto=frame.oralBands&&targetShape[3]>.045&&a.aperture[3]<.022?.30:0;
    return {a,d:shapeError+.16*Math.abs(normalizedWidth-width(a.p)/width(base))+.40*exposureError+.20*bandError+closedPhoto};
  }).sort((a,b)=>a.d-b.d);
  const [first,second=first]=rank;
  for(const {a} of [first,second])if(!a.inner)a.inner=Array.from({length:N},(_,i)=>uv(curve(a.p,i,20),a));
  const weight=first.d**2/(first.d**2+second.d**2+1e-8);
  const gain=frame.oralBands&&first.a.oralBands&&second.a.oralBands?frame.oralBands.map((v,i)=>{
    const observed=first.a.oralBands[i]*(1-weight)+second.a.oralBands[i]*weight;
    return clip(v/Math.max(.06,observed),.47,1.15);
  }):null;
  return {first:first.a,second:second.a,weight,gain};
}
function paintOralSample(renderer,inside,boundary,{first,second,weight,gain}){
  for(let i=0;i<N;i++){
    const j=i*7;
    inside[j]=boundary[j];inside[j+1]=boundary[j+1];inside[j+2]=boundary[j+2];
    inside.set(first.inner[i],j+3);inside.set(second.inner[i],j+5);
  }
  renderer.vertices(inside);
  renderer.draw(cavity,[1,1,1],first.image,second.image,weight,false,false,false,1,null,gain);
}
export function stage(meshCanvas,actorCanvas,invalidate){
  const mesh=webgl(meshCanvas),actor=webgl(actorCanvas);
  let yaw=0,pitch=0,zoom=1,drag=null;
  const cachedUV=new WeakMap(),specimenUV=new WeakMap();
  const surface=new Float32Array(topology.vertices*7),view=new Float32Array(surface.length);
  const inside=new Float32Array(N*7);
  const cover=new Float32Array((sectionRings*N+1)*7);
  const lining=new Float32Array((liningSteps+1)*N*7);
  function nativeCoordinates(sample,specimen=false){
    const cache=specimen?specimenUV:cachedUV;
    if(!cache.has(sample.p)){
      const rim=specimen?specimenRim(sample.p,width(sample.p)):null;
      fillSurface(surface,sample.p,sample.p,p=>[...uv(p,sample),0],null,null,null,specimen?sample.nasalSurface:null,rim,true);
      const mat=new Float32Array(topology.vertices*2);
      for(let j=0;j<topology.vertices;j++){mat[j*2]=surface[j*7];mat[j*2+1]=surface[j*7+1];}
      cache.set(sample.p,mat);
    }
    return cache.get(sample.p);
  }
  meshCanvas.onpointerdown=e=>{drag=[e.clientX,e.clientY];meshCanvas.setPointerCapture(e.pointerId);};
  meshCanvas.onpointerup=meshCanvas.onpointercancel=()=>{drag=null;};
  meshCanvas.onpointermove=e=>{
    if(!drag)return;
    yaw+=(e.clientX-drag[0])*.012;pitch=clip(pitch+(e.clientY-drag[1])*.012,-1.5,1.5);
    drag=[e.clientX,e.clientY];invalidate();
  };
  meshCanvas.addEventListener('wheel',e=>{e.preventDefault();zoom=clip(zoom*Math.exp(-e.deltaY*.001),.45,3);invalidate();},{passive:false});
  return {
    reset(){yaw=pitch=0;zoom=1;invalidate();},
    draw(frame,neutral,samples,follow,action,cutaway=false,wire=false,inspectTongue=null,showSkin=true,sectioned=false,inspectLips=null,resting=false,tissues=false,tongueGrid=true,referenceVideo=false){
      mesh.clear([.041,.085,.10]);actor.clear([.91,.93,.92]);
      const s=action||samples[0], ar=actorCanvas.width/actorCanvas.height;
      const h=Math.min(1,ar*s.height/s.width),w=h*s.width/s.height/ar;
      const pos=uv=>[(uv[0]*2-1)*w,(1-uv[1]*2)*h,0];
      actor.vertices([[0,0],[1,0],[0,1],[1,1]].flatMap(u=>[...pos(u),...u,...u]));
      actor.draw(quad,[1,1,1],s.image);
      if(!frame)return;
      const pts=frame.p, aspect=meshCanvas.width/meshCanvas.height;
      const base=s.p?s:samples[0];
      let dst;
      if(resting)dst=closedContour(base.p);
      else if(referenceVideo)dst=referenceContour(pts,neutral,base.p,samples);
      else{
        dst=retarget(pts,neutral,base.p,samples);
        if(frame.tissue||frame.expression)dst=expressionContour(dst,frame,neutral,base.p);
      }
      const native=nativeCoordinates(base),identity=samples[0];
      const mouthWidth=width(base.p), centerTarget=mid(base.p);
      const aperture=clip((dst[35][1]-dst[25][1])/mouthWidth,0,.55);
      // The upper arch remains attached to the maxilla throughout each syllable.
      const mouthOrigin=mid(base.p);
      mouthOrigin[1]=base.p[25][1]+.32*(base.p[35][1]-base.p[25][1])-dentalSeam*mouthWidth;
      mouthOrigin[2]=(base.p[25][2]+base.p[35][2])*.5;
      const local=p=>diff(p,centerTarget).map(v=>v/mouthWidth);
      const origin=local(mouthOrigin);
      const lipSpread=clip((width(dst)/mouthWidth-.93)*2,0,1);
      const tongue=frame.tongue||[.08,.12+.34*lipSpread,.13,.10-.65*aperture];
      // In a rounded vowel the commissures meet before the central aperture
      // closes. Moving both entire lip rows vertically produces a smile.
      let meshLips=dst;
      if(inspectLips){
        const [gap,spread,purse,labiodental]=inspectLips;
        const sealed=closedContour(base.p);
        const rounded=clip(purse/.115,0,1);
        meshLips=sealed.map((p,i)=>{
          const s=Math.sin(Math.PI*(i%20)/10),inside=i>=20;
          const spreadAtRim=spread*(1-rounded*(inside?.49:.12));
          // The aperture of a pursed vowel is an oval centred on the resting
          // seam, with raised commissures released. Carry the outer lip along
          // by the same displacement to preserve its vermilion thickness.
          const inner=sealed[20+i%20];
          const unrounded=p[1]-.5*s*gap*mouthWidth;
          const oval=p[1]-inner[1]+sealed[25][1]-.5*s*gap*mouthWidth;
          return [mouthOrigin[0]+(p[0]-mouthOrigin[0])*spreadAtRim,
            unrounded+(oval-unrounded)*rounded,
            p[2]+mouthWidth*(.13*labiodental*Math.max(0,-s)-purse*(.45+.55*Math.abs(s)))];
        });
      }
      if(inspectLips&&inspectLips[0]<=.001)meshLips=closedContour(meshLips);
      const nose=showSkin&&!cutaway?identity.nasalSurface:null;
      const fit=zoom*.88/orbitRadius(meshLips,base.p,local,cutaway,origin);
      const projectMesh=point=>{
        const centered=cutaway?point:[point[0],point[1],point[2]-.095];
        const v=follow?rotate(centered,frame.r):centered;
        const x=v[0]*Math.cos(yaw)+v[2]*Math.sin(yaw), z=v[2]*Math.cos(yaw)-v[0]*Math.sin(yaw);
        const y=v[1]*Math.cos(pitch)-z*Math.sin(pitch);
        // Fit a rotation-invariant envelope (in resting mouth widths) into
        // the shorter viewport axis, including cheeks, jaw and posterior wall.
        return [x*fit/Math.max(1,aspect),-y*fit*Math.min(aspect,1),(z*Math.cos(pitch)+v[1]*Math.sin(pitch))*.50];
      };
      const projectLocal=p=>projectMesh(local(p));
      const frontVisible=projectMesh([0,0,1])[2]>projectMesh([0,0,0])[2];
      const inspectionGap=inspectLips?inspectLips[0]*.84:aperture*.84;
      const rim=showSkin&&(!cutaway||wire)?specimenRim(meshLips,mouthWidth):null;
      // Observed enamel retains the actor's exposure and optical softness.
      // Increase the anatomical contribution when the photo set lacks an open mouth.
      const missing=clip((opening(dst)-Math.max(...samples.map(a=>opening(a.p))))*5,0,1);
      const enamelVisibility=referenceVideo&&frame.enamel!==undefined?.12+.88*frame.enamel:1;
      const anatomicalMix=clip((aperture-.025)*4,0,1)*(.12+.72*missing)*enamelVisibility;
      let oralSample=null;
      let meshOralOpacity=1;
      if(!cutaway){
        fillSurface(view,meshLips,base.p,projectLocal,nativeCoordinates(identity,true),inspectLips?null:frame.tissue,inspectLips||resting?null:frame.expression,nose,rim);
        const last=showSkin?LAYERS:LIP;
        // Extrude the displayed perimeter to one continuous posterior disk.
        // The cut face shares every boundary vertex with the side wall.
        const rearZ=Math.max(...meshLips.map(p=>local(p)[2]))+.20;
        const hub=projectMesh([0,0,rearZ]);
        cover.set(hub,sectionRings*N*7);
        for(let i=0;i<N;i++){
          const [x,y]=liningArc[i];
          const outer=rim?local([rim.x+x*rim.rx,rim.y+y*rim.ry,0]):local(curve(meshLips,i,0));
          const back=projectMesh([outer[0],outer[1],rearZ]);
          const edge=(last*N+i)*7;
          for(let j=0;j<sectionRings;j++)for(let k=0;k<3;k++){
            cover[(j*N+i)*7+k]=view[edge+k]+(back[k]-view[edge+k])*j/(sectionRings-1);
          }
        }
        mesh.vertices(cover);mesh.depth(true);
        mesh.draw(specimenBands[0],[.67,.45,.39]);
        mesh.draw(specimenBands[1],[.55,.30,.29]);
        mesh.draw(specimenBands[2],[.59,.34,.35]);
        mesh.vertices(view);mesh.depth(true);mesh.offset(wire);
        const lipImage=identity.meshLipImage;
        if(!showSkin)mesh.draw(backShell,[1,1,1],identity.image,identity.image,0,false,false,true,1,lipImage);
        mesh.draw(lipSurface,[1,1,1],identity.image,identity.image,0,false,false,true,1,lipImage);
        if(showSkin)mesh.draw(skinSurface,[1,1,1],identity.image);
        mesh.offset(false);
        if(wire&&frontVisible){
          if(showSkin){
            mesh.draw(muscleLines,[.65,.46,.28],null,null,0,true);
            mesh.draw(muscleNodes,[.87,.67,.44],null,null,0,false,false,false,2.4);
          }
          mesh.draw(lines,[.25,.68,.67],null,null,0,true);
          mesh.draw(nodes,[.75,1,.91],null,null,0,false,false,false,2.6);
        }
        mesh.mask(1);mesh.depthWrite(false);mesh.colorWrite(false);mesh.draw(cavity,[0,0,0]);
        mesh.colorWrite(true);mesh.depthWrite(true);mesh.mask(2);
        if(frontVisible){
          // The stencil already excludes the side and the solid back face.
          // Draw the oral contents inside this visible anterior opening.
          mesh.clearDepth();
          // Join the wet line to the vestibule. Round the far end behind the
          // pharynx so an oblique ray cannot escape between the lips and gums.
          for(let j=0;j<=liningSteps;j++){
            const t=j/liningSteps,flare=smoothStep(Math.min(1,t*5));
            const radius=Math.cos(Math.max(0,(t-.72)/.28)*Math.PI*.5);
            for(let i=0;i<N;i++){
              const [x,y]=liningArc[i],offset=(j*N+i)*7;
              const end=projectMesh([origin[0]+.54*x*radius,
                origin[1]+.045+((y<0?.31:.30+inspectionGap*(1-t))*y*radius),origin[2]+1.46*t]);
              for(let k=0;k<3;k++)lining[offset+k]=view[i*7+k]*(1-flare)+end[k]*flare;
              lining[offset+6]=.94-.46*Math.sqrt(t);
            }
          }
          mesh.vertices(lining);mesh.draw(liningBands,[.46,.205,.215],null,null,0,false,false,true);
          if(referenceVideo&&!inspectLips&&!resting){
            // The reference view and portrait share the actor's oral appearance.
            // Reveal the deep anatomy progressively when orbiting to profile.
            oralSample=selectOralSample(dst,base.p,samples,frame);
            const forward=2*(projectMesh([0,0,1])[2]-projectMesh([0,0,0])[2]);
            meshOralOpacity=1-(1-anatomicalMix)*smoothStep(clip((forward-.35)/.55,0,1));
            mesh.depth(false);mesh.depthWrite(false);
            paintOralSample(mesh,inside,view,oralSample);
            mesh.depthWrite(true);
          }
        }
      }
      // Inspection uses the selected articulation even when the reference
      // video is paused on a completely different vowel.
      const anatomical=p=>projectMesh([p[0],p[1]-.07,p[2]-.63]);
      // Keep the midpoint of the two incisal edges stationary in the
      // isolated dissection. The maxilla stays fixed in head coordinates.
      const bite=incisalMidpoint(inspectionGap);
      const centeredDental=p=>anatomical([p[0],p[1]-bite[0]+neutralBite[0],p[2]-bite[1]+neutralBite[1]]);
      if(cutaway||frontVisible)mesh.oral(cutaway?centeredDental:p=>projectMesh(p.map((v,j)=>v+origin[j])),inspectionGap,
        inspectTongue||tongue,meshOralOpacity,tongueGrid,cutaway,cutaway&&sectioned,tissues);
      mesh.mask(0);
      if(cutaway&&wire){
        fillSurface(view,meshLips,base.p,p=>anatomical(p.map((v,k)=>(v-mouthOrigin[k])/mouthWidth)),native,inspectLips?null:frame.tissue,inspectLips||resting?null:frame.expression,null,rim);
        mesh.vertices(view);mesh.depth(true);
        if(showSkin)mesh.draw(muscleLines,[.46,.36,.26],null,null,0,true);
        mesh.draw(lines,[.24,.58,.57],null,null,0,true);
        mesh.draw(nodes,[.64,.83,.77],null,null,0,false,false,false,1.8);
        mesh.depth(false);
      }
      if(!s.p)return;
      // Preserve a photographed closed lip at rest. A visibly open action
      // frame needs the same contact warp as the 3-D lip.
      if(resting){
        if(apertureProfile(s.p).every(gap=>gap<.025))return;
        fillSurface(surface,dst,s.p,p=>pos(uv(p,s)),native,null);
        actor.vertices(surface);actor.draw(triangles,[1,1,1],s.image,s.image,0,false,true);
        return;
      }
      const lipsAtRest=!referenceVideo&&pts.every((p,i)=>p.every((v,k)=>Math.abs(v-neutral[i][k])<1e-6));
      if(lipsAtRest&&!frame.tissue?.some(p=>p.some(v=>Math.abs(v)>.0001)))return;
      fillSurface(surface,dst,s.p,p=>pos(uv(p,s)),native,frame.tissue,frame.expression);
      actor.vertices(surface);
      if(lipsAtRest){
        actor.draw(skinSurface,[1,1,1],s.image,s.image,0,false,true);
        return;
      }
      actor.draw(triangles,[1,1,1],s.image,s.image,0,false,true);
      actor.mask(1);
      paintOralSample(actor,inside,surface,oralSample||selectOralSample(dst,s.p,samples,frame));
      actor.mask(2);
      const gap=aperture;
      if(gap>.018){
        actor.oral(p=>{
          const point=p.map((v,k)=>v*mouthWidth+mouthOrigin[k]);
          const v=pos(uv(point,s));v[2]=rotate(p,s.r)[2]*.55;return v;
        },gap*.84,tongue,anatomicalMix,false);
      }
      actor.mask(0);
      // Measure the visible gap perpendicular to the projected mouth, including head roll.
      const dx=(surface[N/2*7]-surface[0])*actorCanvas.clientWidth*.5;
      const dy=(surface[N/2*7+1]-surface[1])*actorCanvas.clientHeight*.5;
      const lx=(surface[3*N/4*7]-surface[N/4*7])*actorCanvas.clientWidth*.5;
      const ly=(surface[3*N/4*7+1]-surface[N/4*7+1])*actorCanvas.clientHeight*.5;
      const span=Math.hypot(dx,dy);
      return Math.abs(dx*ly-dy*lx)>Math.max(span,span*span*.035);
    }
  };
}
