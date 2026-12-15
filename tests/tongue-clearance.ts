// Evaluate the production deformation shader on the scan's actual vertices.
// Transform feedback avoids estimating collisions from the projected image.
export async function tongueClearance() {
  const rig = await import('./anatomy.js');
  const bytes = await (await fetch('./dental/tongue.glb')).arrayBuffer();
  const input = new DataView(bytes);
  const len = input.getUint32(12, true);
  const doc = JSON.parse(new TextDecoder().decode(new Uint8Array(bytes, 20, len)));
  const mesh = doc.meshes.find((m: { name: string }) => m.name === 'tongue');
  const a = doc.accessors[mesh.primitives[0].attributes.POSITION];
  const view = doc.bufferViews[a.bufferView];
  const start = 28 + len + (view.byteOffset ?? 0) + (a.byteOffset ?? 0);
  const points = new Float32Array(3 * a.count);
  for (let i = 0; i < a.count; i++) {
    const p = start + i * (view.byteStride || 12);
    points.set(
      rig.fitTongue(input.getFloat32(p, true), input.getFloat32(p + 4, true), input.getFloat32(p + 8, true)),
      3 * i,
    );
  }
  const gl = document.createElement('canvas').getContext('webgl2')!;
  const program = gl.createProgram()!;
  const compile = (type: number, src: string) => {
    const shader = gl.createShader(type)!;
    gl.shaderSource(shader, '#version 300 es\nprecision highp float;\n' + src);
    gl.compileShader(shader);
    if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS))
      throw Error(gl.getShaderInfoLog(shader) ?? 'Shader failed');
    gl.attachShader(program, shader);
  };
  compile(
    gl.VERTEX_SHADER,
    rig.tongueMotionGLSL +
      'in vec3 point; uniform float angle; uniform vec4 control; out vec3 result; void main(){result=articulate(point,angle,control);gl_Position=vec4(result,1.);}',
  );
  compile(gl.FRAGMENT_SHADER, 'out vec4 color; void main(){color=vec4(1.);}');
  gl.transformFeedbackVaryings(program, ['result'], gl.INTERLEAVED_ATTRIBS);
  gl.linkProgram(program);
  if (!gl.getProgramParameter(program, gl.LINK_STATUS))
    throw Error(gl.getProgramInfoLog(program) ?? 'Shader link failed');
  gl.useProgram(program);
  const attr = gl.getAttribLocation(program, 'point');
  gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
  gl.bufferData(gl.ARRAY_BUFFER, points, gl.STATIC_DRAW);
  gl.vertexAttribPointer(attr, 3, gl.FLOAT, false, 0, 0);
  gl.enableVertexAttribArray(attr);
  const output = gl.createBuffer();
  gl.bindBuffer(gl.TRANSFORM_FEEDBACK_BUFFER, output);
  gl.bufferData(gl.TRANSFORM_FEEDBACK_BUFFER, points.byteLength, gl.STREAM_READ);
  gl.bindBufferBase(gl.TRANSFORM_FEEDBACK_BUFFER, 0, output);
  gl.enable(gl.RASTERIZER_DISCARD);
  const xyz = new Float32Array(points.length);
  const upper = rig.upperIncisalEdge[1];
  let advanced = 0,
    closest = 1,
    closed = 1,
    sibilant = 1;
  for (const place of [0.86, 0.9, 0.935, 0.97]) {
    for (let j = 0; j <= 12; j++) {
      const open = j / 100;
      const lower = 2 * rig.incisalMidpoint(open)[0] - upper;
      gl.uniform1f(gl.getUniformLocation(program, 'angle'), Math.atan(open / 0.68));
      gl.uniform4f(gl.getUniformLocation(program, 'control'), 0.3, 0.32, 0.1, place);
      gl.beginTransformFeedback(gl.POINTS);
      gl.drawArrays(gl.POINTS, 0, a.count);
      gl.endTransformFeedback();
      gl.getBufferSubData(gl.TRANSFORM_FEEDBACK_BUFFER, 0, xyz);
      for (let i = 0; i < xyz.length; i += 3) {
        const y = xyz[i + 1],
          z = xyz[i + 2];
        if (!Number.isFinite(y + z)) throw Error('Invalid vertex');
        if (lower - upper <= 0.017) closed = Math.min(closed, z);
        if (place === 0.86) sibilant = Math.min(sibilant, z);
        if (z < 0.205) {
          advanced++;
          closest = Math.min(closest, lower - y, y - upper);
        }
      }
    }
  }
  const error = gl.getError();
  gl.getExtension('WEBGL_lose_context')?.loseContext();
  return { vertices: a.count, advanced, closest, closed, sibilant, error };
}
