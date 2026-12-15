// All movement, shading and occlusion are solved before this pass. The
// portrait, never the selected material or the CSS preview, owns the pixel grid.
import { LAYERS, LIP, N } from './geometry.js';

interface Crop {
  x: number;
  y: number;
  w: number;
  h: number;
}

function portraitCrop(surface: Float32Array, width: number, height: number): Crop {
  let left = width,
    bottom = height,
    right = 0,
    top = 0;
  // The outer ring includes the feathered cheek deformation. Include both
  // lip contours too, in case the face is clipped or strongly foreshortened.
  for (const ring of [0, LIP, LAYERS]) {
    for (let i = 0; i < N; i += 4) {
      const k = (ring * N + i) * 7;
      const x = (surface[k] + 1) * width * 0.5;
      const y = (surface[k + 1] + 1) * height * 0.5;
      left = Math.min(left, x);
      right = Math.max(right, x);
      bottom = Math.min(bottom, y);
      top = Math.max(top, y);
    }
  }
  const x = Math.max(0, Math.floor(left) - 2);
  const y = Math.max(0, Math.floor(bottom) - 2);
  return { x, y, w: Math.min(width, Math.ceil(right) + 2) - x, h: Math.min(height, Math.ceil(top) + 2) - y };
}

// Pack pairs of adjacent Gaussian taps into single bilinear reads. Keep
// sampling every portrait pixel even for wide kernels on soft upscales.
const PAIRS = 6;
export function opticalKernel(sigma: number, out = new Float32Array(PAIRS * 2)) {
  const radius = Math.min(PAIRS * 2, Math.ceil(3 * sigma));
  const weight = (i: number) => Math.exp(-0.5 * (i / Math.max(sigma, 0.25)) ** 2);
  let total = 1;
  out.fill(0);
  for (let i = 1; i <= radius; i += 2) {
    const a = weight(i),
      b = weight(i + 1);
    out[i - 1] = i + b / (a + b);
    out[i] = a + b;
    total += 2 * (a + b);
  }
  for (let i = 1; i <= radius; i += 2) out[i] /= total;
  return out;
}

const vertex = `
  attribute vec2 corner;
  varying vec2 local;
  void main() {
    gl_Position=vec4(2.*corner-1.,0.,1.);
    local=corner;
  }`;

const fragment = `
  #ifdef GL_FRAGMENT_PRECISION_HIGH
  precision highp float;
  #else
  precision mediump float;
  #endif
  varying vec2 local;
  uniform sampler2D layerTex, unfiltered, portrait;
  uniform vec2 frame, pixel, extent, nativeExtent;
  const int pairs=${PAIRS};
  uniform vec2 kernel[pairs];
  uniform bool reduce, horizontal;

  // Filter in approximate linear light, retaining the coverage tag.
  vec4 radiance(vec2 p){
    vec4 c=texture2D(layerTex,clamp(p,.5*pixel,extent-.5*pixel));
    return vec4(c.rgb*c.rgb,c.a);
  }
  vec4 filterLine(vec2 p,vec2 axis){
    vec4 base=radiance(p);
    vec4 avg=base;
    for(int i=0;i<pairs;i++){
      float weight=kernel[i].y;
      if(weight>0.){
        vec2 offset=axis*kernel[i].x;
        avg+=weight*(radiance(p+offset)+radiance(p-offset)-2.*base);
      }
    }
    return avg;
  }
  void main() {
    vec2 uv=local*extent;
    if(reduce){
      // Four bilinear taps integrate a 4x4 patch (or the four exact texel
      // centres at 2x). Teeth thinner than one output pixel keep coverage.
      vec2 d=pixel*.25;
      gl_FragColor=.25*(texture2D(layerTex,uv+d)+texture2D(layerTex,uv-d)
        +texture2D(layerTex,uv+vec2(d.x,-d.y))+texture2D(layerTex,uv+vec2(-d.x,d.y)));
      return;
    }
    if(horizontal){
      vec4 line=filterLine(uv,vec2(pixel.x,0.));
      gl_FragColor=vec4(sqrt(max(line.rgb,vec3(0.))),line.a);
      return;
    }
    // RGB already includes the skin mesh's fractional coverage. Scale
    // it only by portrait opacity, never by that same coverage again.
    // The detail tag never escapes to the alpha channel of the actor.
    vec4 center=texture2D(unfiltered,local*nativeExtent);
    vec2 sourceUV=gl_FragCoord.xy/frame;
    float opacity=texture2D(portrait,vec2(sourceUV.x,1.-sourceUV.y)).a;
    float coverage=opacity*min(center.a*(255./128.),1.);
    if(center.a<.5){
      gl_FragColor=vec4(center.rgb*opacity,coverage);
      return;
    }
    vec4 avg=filterLine(uv,vec2(0.,pixel.y));
    // Use the filtered tag on both sides of the wet line, including
    // corners. Keep the photographed skin outside this transition intact.
    float amount=smoothstep(.503,.60,avg.a);
    vec3 result=mix(center.rgb*center.rgb,avg.rgb,amount);
    gl_FragColor=vec4(sqrt(max(result,vec3(0.)))*opacity,coverage);
  }`;

function resolveProgram(gl: WebGLRenderingContext) {
  const program = gl.createProgram();
  for (const [type, source] of [
    [gl.VERTEX_SHADER, vertex],
    [gl.FRAGMENT_SHADER, fragment],
  ] as const) {
    const shader = gl.createShader(type);
    if (!shader) throw Error('Cannot allocate portrait shader');
    gl.shaderSource(shader, source);
    gl.compileShader(shader);
    if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS))
      throw Error(gl.getShaderInfoLog(shader) ?? 'Cannot compile portrait shader');
    gl.attachShader(program, shader);
    gl.deleteShader(shader);
  }
  gl.linkProgram(program);
  if (!gl.getProgramParameter(program, gl.LINK_STATUS))
    throw Error(gl.getProgramInfoLog(program) ?? 'Cannot link portrait program');
  return program;
}

// A pair of reusable, mouth-sized render targets. Growing in small blocks
// avoids allocating or copying the full frame as the head moves.
function target(gl: WebGLRenderingContext, depth: boolean) {
  const texture = gl.createTexture();
  const framebuffer = gl.createFramebuffer();
  const buffer = depth ? gl.createRenderbuffer() : null;
  let width = 0,
    height = 0;
  function ensure(w: number, h: number) {
    if (!texture || !framebuffer || (depth && !buffer)) return false;
    if (w <= width && h <= height) return true;
    const nextW = Math.max(width, Math.ceil(w / 64) * 64);
    const nextH = Math.max(height, Math.ceil(h / 64) * 64);
    gl.bindFramebuffer(gl.FRAMEBUFFER, framebuffer);
    gl.bindTexture(gl.TEXTURE_2D, texture);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, nextW, nextH, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, texture, 0);
    if (buffer) {
      gl.bindRenderbuffer(gl.RENDERBUFFER, buffer);
      gl.renderbufferStorage(gl.RENDERBUFFER, gl.DEPTH_STENCIL, nextW, nextH);
      gl.framebufferRenderbuffer(gl.FRAMEBUFFER, gl.DEPTH_STENCIL_ATTACHMENT, gl.RENDERBUFFER, buffer);
      gl.bindRenderbuffer(gl.RENDERBUFFER, null);
    }
    if (gl.checkFramebufferStatus(gl.FRAMEBUFFER) !== gl.FRAMEBUFFER_COMPLETE) return false;
    width = nextW;
    height = nextH;
    return true;
  }
  return {
    framebuffer,
    texture,
    ensure,
    get width() {
      return width;
    },
    get height() {
      return height;
    },
  };
}

export function portraitResolve(gl: WebGLRenderingContext) {
  const program = resolveProgram(gl);
  const corner = gl.getAttribLocation(program, 'corner');
  const extent = gl.getUniformLocation(program, 'extent');
  const pixel = gl.getUniformLocation(program, 'pixel');
  const reduce = gl.getUniformLocation(program, 'reduce');
  const horizontal = gl.getUniformLocation(program, 'horizontal');
  const nativeExtent = gl.getUniformLocation(program, 'nativeExtent');
  const unfiltered = gl.getUniformLocation(program, 'unfiltered');
  const kernel = gl.getUniformLocation(program, 'kernel[0]');
  const weights = opticalKernel(1);
  let previousSigma = -1;
  const frame = gl.getUniformLocation(program, 'frame');
  const portrait = gl.getUniformLocation(program, 'portrait');
  const quad = gl.createBuffer();
  gl.bindBuffer(gl.ARRAY_BUFFER, quad);
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([0, 0, 1, 0, 0, 1, 1, 1]), gl.STATIC_DRAW);
  const layer = target(gl, true);
  const native = target(gl, false);
  const limit = Math.min(
    2048,
    gl.getParameter(gl.MAX_TEXTURE_SIZE),
    gl.getParameter(gl.MAX_RENDERBUFFER_SIZE),
  );
  const viewport: Int32Array = gl.getParameter(gl.MAX_VIEWPORT_DIMS);
  let crop: Crop,
    scale = 1;
  let supported = true;

  function draw(source: typeof layer, factor: number) {
    gl.bindTexture(gl.TEXTURE_2D, source.texture);
    gl.uniform2f(extent, (crop.w * factor) / source.width, (crop.h * factor) / source.height);
    gl.uniform2f(pixel, factor / source.width, factor / source.height);
    gl.uniform1i(reduce, Number(factor > 1));
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
  }
  return {
    begin(surface: Float32Array, span: number) {
      if (!supported) return false;
      const w = gl.drawingBufferWidth,
        h = gl.drawingBufferHeight;
      crop = portraitCrop(surface, w, h);
      const side = Math.max(crop.w, crop.h);
      if (!(crop.w > 0 && crop.h > 0 && side <= limit)) return false;
      const allowed = Math.min(limit / side, viewport[0] / w, viewport[1] / h);
      scale = span < 96 && allowed >= 4 ? 4 : allowed >= 2 ? 2 : 1;
      gl.activeTexture(gl.TEXTURE0);
      if (!layer.ensure(crop.w * scale, crop.h * scale) || !native.ensure(crop.w, crop.h)) {
        gl.bindFramebuffer(gl.FRAMEBUFFER, null);
        supported = false;
        return false;
      }
      gl.bindFramebuffer(gl.FRAMEBUFFER, layer.framebuffer);
      // Translation by whole source pixels keeps both geometry programs
      // on the same subpixel lattice, including the depth/stencil passes.
      gl.viewport(-crop.x * scale, -crop.y * scale, w * scale, h * scale);
      gl.clearColor(0, 0, 0, 0);
      gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT | gl.STENCIL_BUFFER_BIT);
      return true;
    },
    finish(sigma: number, source: WebGLTexture) {
      gl.useProgram(program);
      gl.bindBuffer(gl.ARRAY_BUFFER, quad);
      gl.enableVertexAttribArray(corner);
      gl.vertexAttribPointer(corner, 2, gl.FLOAT, false, 0, 0);
      gl.uniform2f(frame, gl.drawingBufferWidth, gl.drawingBufferHeight);
      gl.uniform1i(portrait, 2);
      gl.activeTexture(gl.TEXTURE2);
      gl.bindTexture(gl.TEXTURE_2D, source);
      gl.uniform1i(unfiltered, 1);
      gl.activeTexture(gl.TEXTURE1);
      gl.bindTexture(gl.TEXTURE_2D, layer.texture);
      gl.activeTexture(gl.TEXTURE0);
      if (sigma !== previousSigma) {
        gl.uniform2fv(kernel, opticalKernel(sigma, weights));
        previousSigma = sigma;
      }
      const raw = scale > 1 ? native : layer;
      const scratch = scale > 1 ? layer : native;
      gl.viewport(0, 0, crop.w, crop.h);
      if (scale > 1) {
        gl.bindFramebuffer(gl.FRAMEBUFFER, native.framebuffer);
        draw(layer, scale);
        gl.activeTexture(gl.TEXTURE1);
        gl.bindTexture(gl.TEXTURE_2D, raw.texture);
        gl.activeTexture(gl.TEXTURE0);
      }
      // Reuse the resolved layer's storage as the horizontal scratchpad.
      gl.bindFramebuffer(gl.FRAMEBUFFER, scratch.framebuffer);
      gl.uniform1i(horizontal, 1);
      draw(raw, 1);
      gl.bindFramebuffer(gl.FRAMEBUFFER, null);
      gl.viewport(crop.x, crop.y, crop.w, crop.h);
      gl.uniform1i(horizontal, 0);
      gl.uniform2f(nativeExtent, crop.w / raw.width, crop.h / raw.height);
      gl.enable(gl.BLEND);
      // Premultiplied RGB over the original portrait. Preserve its WebM alpha.
      gl.blendFuncSeparate(gl.ONE, gl.ONE_MINUS_SRC_ALPHA, gl.ZERO, gl.ONE);
      draw(scratch, 1);
      gl.disable(gl.BLEND);
      gl.disableVertexAttribArray(corner);
      gl.viewport(0, 0, gl.drawingBufferWidth, gl.drawingBufferHeight);
    },
  };
}
