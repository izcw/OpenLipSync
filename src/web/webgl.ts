// GPU resources live for exactly one WebGL context. No player or audio state here.
import type { TextureImage, Portrait } from './types.js';
import { oralRenderer } from './anatomy.js';
import { lipMaterialUV } from './surface.js';
import { portraitResolve } from './portrait-resolve.js';

export type Renderer = ReturnType<typeof webgl>;
export const quad = [0, 1, 2, 2, 1, 3];
export function webgl(canvas: HTMLCanvasElement, frontFill = false) {
  const context = canvas.getContext('webgl', {
    alpha: !frontFill,
    premultipliedAlpha: false,
    // The portrait uses local supersampling. Avoid a multisampled full video.
    antialias: frontFill,
    stencil: true,
    depth: true,
    preserveDrawingBuffer: true,
  });
  if (!context) throw Error('当前浏览器不支持 WebGL。');
  const gl = context;
  const program = gl.createProgram();
  for (const [type, src] of [
    [
      gl.VERTEX_SHADER,
      `
    attribute vec3 pos,lipMap; attribute vec2 uvA,uvB; varying vec2 a,b; varying float depth,feather,lipWeight; uniform mediump float perimeter;uniform float lineOpacity;uniform mediump float pointSize;varying float tone;
    varying float liningMix;
    void main(){
      gl_Position=vec4(pos,1.);
      gl_PointSize=pointSize;
      tone=uvB.y;
      a=uvA;
      b=lipMap.x>0.?lipMap.xy:uvB;
      lipWeight=lipMap.z;
      depth=pos.z;
      feather=lineOpacity*(perimeter>.5?uvB.x:1.);
      liningMix=perimeter>.5?0.:1.-uvB.x;
    }`,
    ],
    [
      gl.FRAGMENT_SHADER,
      `#ifdef GL_FRAGMENT_PRECISION_HIGH
    precision highp float;
    #else
    precision mediump float;
    #endif
    varying vec2 a,b; varying float depth,feather,lipWeight; uniform vec3 color;
    varying float tone;uniform float sculpt;uniform mediump float pointSize;uniform float textured,blend,fineLip;uniform sampler2D texA,texB;
    uniform mediump float perimeter;
    varying float liningMix;
    void main(){
    vec4 texel=textured>.5?texture2D(texA,a):vec4(1.);
    vec3 c=textured>.5?texel.rgb:color*(.95-.36*depth);
    if(blend>0.)c=mix(c,texture2D(texB,b).rgb,blend);
    if(lipWeight>.0){
      vec3 pigment=texture2D(texB,b).rgb;
      // Keep the live frame's illumination and attenuate outlier highlights.
      if(perimeter>.5){
        vec3 delta=clamp(pigment-c,vec3(-.15),vec3(.15));
        if(fineLip>.5){
          // Keep the actor's colour along the outer border and shade the wet rim.
          float coverage=smoothstep(.04,.96,lipWeight);
          float rim=1.-smoothstep(.02,.26,b.y);
          float crest=smoothstep(.04,.21,b.y)*(1.-smoothstep(.22,.42,b.y));
          c+=delta*coverage*.61;
          c*=1.-vec3(.13,.17,.18)*rim*coverage;
          // Only return a little wet sheen where the source has a highlight.
          c+=vec3(.020,.015,.013)*crest*coverage*smoothstep(.24,.52,c.g);
        }else{
          float toneShift=dot(delta,vec3(.30,.59,.11));
          c+=(delta-.24*toneShift)*lipWeight*.52;
          c*=1.-.067*(1.-smoothstep(.015,.20,b.y))*lipWeight;
        }
      }else c=mix(c,pigment,lipWeight*.86);
    }
    if(pointSize>1.&&distance(gl_PointCoord,vec2(.5))>.5)discard;
    c*=mix(1.,tone,sculpt*(1.-.78*lipWeight*(1.-min(perimeter,1.))));
    if(textured>.5 && sculpt>.5 && liningMix>0.)
      c=mix(c,vec3(.33,.137,.145)*(.95-.36*depth)*.81,liningMix);
    float coverage=feather*texel.a;
    // Premultiply before the first bilinear read. With closed lips the
    // skin mesh has an empty centre, so edge samples straddle clear texels.
    if(perimeter>1.5){
      c*=coverage;
      // Store coverage in codes 0..128. Only opaque material can carry
      // the detail tag above 128. The stencilled cavity uses 255.
      coverage=coverage*(128./255.)+.065*lipWeight*step(.999,coverage);
    }
    gl_FragColor=vec4(c,coverage);}`,
    ],
  ] as const) {
    const sh = gl.createShader(type);
    if (!sh) throw Error('WebGL shader allocation failed');
    gl.shaderSource(sh, src);
    gl.compileShader(sh);
    if (!gl.getShaderParameter(sh, gl.COMPILE_STATUS))
      throw Error(gl.getShaderInfoLog(sh) ?? 'Shader compile failed');
    gl.attachShader(program, sh);
  }
  gl.linkProgram(program);
  if (!gl.getProgramParameter(program, gl.LINK_STATUS))
    throw Error(gl.getProgramInfoLog(program) ?? 'Program link failed');
  gl.useProgram(program);
  const data = gl.createBuffer();
  const lipAttribute = gl.getAttribLocation(program, 'lipMap');
  let lipBuffer: WebGLBuffer | undefined, activeMap: Float32Array | undefined;
  const meshMap = lipMaterialUV();
  const input = (
    [
      ['pos', 3, 0],
      ['uvA', 2, 12],
      ['uvB', 2, 20],
    ] as const
  ).map(([name, n, offset]) => [gl.getAttribLocation(program, name), n, offset]);
  function bind() {
    gl.useProgram(program);
    gl.bindBuffer(gl.ARRAY_BUFFER, data);
    for (const [loc, n, offset] of input) {
      gl.enableVertexAttribArray(loc);
      gl.vertexAttribPointer(loc, n, gl.FLOAT, false, 28, offset);
    }
  }
  const oral = oralRenderer(gl, frontFill);
  let uploadedVideo: TextureImage | null = null;
  const un = (name: string) => gl.getUniformLocation(program, name);
  const uniforms = Object.fromEntries(
    [
      'texA',
      'texB',
      'fineLip',
      'textured',
      'blend',
      'color',
      'perimeter',
      'lineOpacity',
      'sculpt',
      'pointSize',
    ].map((k) => [k, un(k)]),
  );
  gl.uniform1i(uniforms.texA, 0);
  gl.uniform1i(uniforms.texB, 1);
  const indices = new Map<number[] | Uint16Array, WebGLBuffer>(),
    textures = new WeakMap<
      TextureImage,
      { tex: WebGLTexture; width: number; height: number; revision?: number }
    >();
  const resolve = frontFill ? null : portraitResolve(gl);
  let inLayer = false;
  const blank = gl.createTexture();
  gl.bindTexture(gl.TEXTURE_2D, blank);
  gl.texImage2D(
    gl.TEXTURE_2D,
    0,
    gl.RGBA,
    1,
    1,
    0,
    gl.RGBA,
    gl.UNSIGNED_BYTE,
    new Uint8Array([255, 255, 255, 255]),
  );
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
  function texture(image: TextureImage | null, unit: number) {
    gl.activeTexture(gl.TEXTURE0 + unit);
    if (!image) {
      gl.bindTexture(gl.TEXTURE_2D, blank);
      return;
    }
    const width = image instanceof HTMLVideoElement ? image.videoWidth : image.width,
      height = image instanceof HTMLVideoElement ? image.videoHeight : image.height;
    const previous = textures.get(image);
    if (!previous || previous.width !== width || previous.height !== height) {
      if (previous) gl.deleteTexture(previous.tex);
      const tex = gl.createTexture();
      textures.set(image, { tex, width, height, revision: image.revision });
      gl.bindTexture(gl.TEXTURE_2D, tex);
      for (const [p, v] of [
        [gl.TEXTURE_MIN_FILTER, gl.LINEAR],
        [gl.TEXTURE_MAG_FILTER, gl.LINEAR],
        [gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE],
        [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE],
      ])
        gl.texParameteri(gl.TEXTURE_2D, p, v);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, image);
    } else {
      gl.bindTexture(gl.TEXTURE_2D, previous.tex);
      if (
        image !== uploadedVideo &&
        (image instanceof HTMLCanvasElement ||
          (image instanceof HTMLVideoElement && image.readyState >= 2)) &&
        (image.revision === undefined || previous.revision !== image.revision)
      ) {
        gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, gl.RGBA, gl.UNSIGNED_BYTE, image);
        previous.revision = image.revision;
      }
    }
    if (image instanceof HTMLVideoElement || image instanceof HTMLCanvasElement) uploadedVideo = image;
  }
  return {
    oral,
    lost: () => gl.isContextLost(),
    release() {
      if (!gl.isContextLost()) gl.getExtension('WEBGL_lose_context')?.loseContext();
    },
    colorWrite(on: boolean) {
      gl.colorMask(on, on, on, on);
    },
    depthWrite(on: boolean) {
      gl.depthMask(on);
    },
    clearDepth() {
      gl.clear(gl.DEPTH_BUFFER_BIT);
    },
    offset(on: boolean) {
      if (on) {
        gl.enable(gl.POLYGON_OFFSET_FILL);
        gl.polygonOffset(1, 1);
      } else gl.disable(gl.POLYGON_OFFSET_FILL);
    },
    depth(on: boolean) {
      if (on) {
        gl.enable(gl.DEPTH_TEST);
        gl.depthFunc(gl.LEQUAL);
      } else gl.disable(gl.DEPTH_TEST);
    },
    mask(mode: number) {
      // Only the camera-facing lip can exclude samples from the oral pass.
      if (mode === 3) gl.enable(gl.CULL_FACE);
      else gl.disable(gl.CULL_FACE);
      if (mode === 0) {
        gl.disable(gl.STENCIL_TEST);
        return;
      }
      gl.enable(gl.STENCIL_TEST);
      gl.stencilFunc(mode === 1 ? gl.ALWAYS : gl.EQUAL, 1, 255);
      gl.stencilOp(gl.KEEP, gl.KEEP, mode === 1 ? gl.REPLACE : mode === 3 ? gl.ZERO : gl.KEEP);
    },
    clear(color: [number, number, number], source: Pick<Portrait, 'width' | 'height'> | null = null) {
      uploadedVideo = null;
      bind();
      const size = source?.width && source?.height ? source : canvas.getBoundingClientRect(),
        d = Math.min(devicePixelRatio, 2);
      const w = source?.width || Math.max(1, Math.round(size.width * d)),
        h = source?.height || Math.max(1, Math.round(size.height * d));
      if (canvas.width !== w || canvas.height !== h) {
        canvas.width = w;
        canvas.height = h;
      }
      gl.viewport(0, 0, w, h);
      gl.clearColor(...color, 1);
      gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT | gl.STENCIL_BUFFER_BIT);
    },
    vertices(array: Float32Array<ArrayBuffer> | number[]) {
      bind();
      gl.bufferData(
        gl.ARRAY_BUFFER,
        array instanceof Float32Array ? array : new Float32Array(array),
        gl.DYNAMIC_DRAW,
      );
    },
    beginPortrait(surface: Float32Array, span: number) {
      inLayer = resolve?.begin(surface, span) ?? false;
      // Direct rendering on constrained GPUs must keep the original WebM alpha too.
      if (!inLayer) gl.colorMask(true, true, true, false);
    },
    finishPortrait(sigma: number, source: TextureImage) {
      if (inLayer) resolve!.finish(sigma, textures.get(source)!.tex);
      else gl.colorMask(true, true, true, true);
      inLayer = false;
    },
    draw(
      ids: number[] | Uint16Array,
      color: number[],
      imA: TextureImage | null = null,
      imB = imA,
      blend = 0,
      wire = false,
      feather = false,
      sculpt = false,
      pointSize = 1,
      lipImage: TextureImage | null = null,
      map = meshMap,
      fineLip = false,
    ) {
      if (!indices.has(ids)) {
        const buf = gl.createBuffer();
        indices.set(ids, buf);
        gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, buf);
        gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, new Uint16Array(ids), gl.STATIC_DRAW);
      }
      gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, indices.get(ids)!);
      texture(imA, 0);
      texture(lipImage || imB, 1);
      if (lipImage) {
        if (!lipBuffer) {
          lipBuffer = gl.createBuffer();
          gl.bindBuffer(gl.ARRAY_BUFFER, lipBuffer);
        } else gl.bindBuffer(gl.ARRAY_BUFFER, lipBuffer);
        if (activeMap !== map) {
          gl.bufferData(gl.ARRAY_BUFFER, map, gl.STATIC_DRAW);
          activeMap = map;
        }
        gl.enableVertexAttribArray(lipAttribute);
        gl.vertexAttribPointer(lipAttribute, 3, gl.FLOAT, false, 0, 0);
      } else {
        gl.disableVertexAttribArray(lipAttribute);
        gl.vertexAttrib3f(lipAttribute, 0, 0, 0);
      }
      gl.uniform1f(uniforms.lineOpacity, wire ? 0.7 : 1);
      gl.uniform1f(uniforms.perimeter, feather ? (inLayer ? 2 : 1) : 0);
      if ((feather && !inLayer) || wire) {
        gl.enable(gl.BLEND);
        gl.blendFuncSeparate(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA, gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
      }
      gl.uniform1f(uniforms.fineLip, Number(fineLip));
      gl.uniform3fv(uniforms.color, color);
      gl.uniform1f(uniforms.textured, imA ? 1 : 0);
      gl.uniform1f(uniforms.blend, blend);
      gl.uniform1f(uniforms.sculpt, Number(sculpt));
      gl.uniform1f(uniforms.pointSize, pointSize);
      gl.drawElements(
        pointSize > 1 ? gl.POINTS : wire ? gl.LINES : gl.TRIANGLES,
        ids.length,
        gl.UNSIGNED_SHORT,
        0,
      );
      if ((feather && !inLayer) || wire) gl.disable(gl.BLEND);
    },
  };
}
