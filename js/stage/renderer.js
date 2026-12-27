/**
 * Draws many labelled slabs and the floor under them. Plain WebGL2, no library.
 *
 * Every slab is one instance of the same bevelled box. Its thickness, colour and printed label
 * come from per-instance data, so the whole catalogue is two draw calls: one for the shadow map
 * and one for the picture. createRenderer() returns null where WebGL2 is missing.
 */
import { buildSky, POINT_STRIDE } from './space.js';

export const SLAB_WIDTH = 1.6;
export const SLAB_HEIGHT = 1;
/** Floats per slab: position + scale, rotation, colour + thickness, cell + glow. */
export const STRIDE = 16;

const BEVEL = 0.03;
const CORNER = 0.085;
const SHADOW_SIZE = 2048;
const COLUMNS = 6;
const ROWS = 10;
export const CELLS_PER_LAYER = COLUMNS * ROWS;

function buildSlab() {
  const outline = [];
  const steps = 5;
  [[1, 1], [-1, 1], [-1, -1], [1, -1]].forEach(([sx, sy], corner) => {
    for (let i = 0; i <= steps; i += 1) {
      const angle = (corner + i / steps) * Math.PI / 2;
      const nx = Math.cos(angle);
      const ny = Math.sin(angle);
      outline.push([
        sx * (SLAB_WIDTH / 2 - CORNER) + nx * CORNER,
        sy * (SLAB_HEIGHT / 2 - CORNER) + ny * CORNER,
        nx, ny,
      ]);
    }
  });

  const data = [];
  // inset pulls a point in to the flat face; side is front (1) or back (-1);
  // the last two weigh the outline normal against the face normal.
  const put = (point, inset, side, edge, face) => data.push(...point, inset, side, edge, face);
  const middle = [0, 0, 0, 0];
  outline.forEach((a, index) => {
    const b = outline[(index + 1) % outline.length];
    for (const side of [1, -1]) {
      const [p, q] = side > 0 ? [a, b] : [b, a];
      put(middle, 1, side, 0, side); put(p, 1, side, 0, side); put(q, 1, side, 0, side);
      put(p, 0, side, 0.7, 0.7 * side); put(q, 0, side, 0.7, 0.7 * side); put(q, 1, side, 0.7, 0.7 * side);
      put(p, 0, side, 0.7, 0.7 * side); put(q, 1, side, 0.7, 0.7 * side); put(p, 1, side, 0.7, 0.7 * side);
    }
    put(a, 0, -1, 1, 0); put(b, 0, -1, 1, 0); put(b, 0, 1, 1, 0);
    put(a, 0, -1, 1, 0); put(b, 0, 1, 1, 0); put(a, 0, 1, 1, 0);
  });
  return new Float32Array(data);
}

const PLACE = `
layout(location = 0) in vec4 aPoint;
layout(location = 1) in vec4 aPart;
layout(location = 2) in vec4 aWhere;
layout(location = 3) in vec4 aTurn;
layout(location = 4) in vec4 aLook;
layout(location = 5) in vec4 aCell;
vec3 turn(vec4 q, vec3 v) { return v + 2. * cross(q.xyz, cross(q.xyz, v) + q.w * v); }
vec3 slab() {
  return vec3(aPoint.xy - aPoint.zw * ${BEVEL} * aPart.x, aPart.y * (aLook.w * .5 - ${BEVEL} * (1. - aPart.x)));
}`;

const SLAB_VERTEX = `#version 300 es
precision highp float;
${PLACE}
uniform mat4 uCamera;
out vec3 vWorld; out vec3 vNormal; out vec3 vColor; out vec3 vLabel; out float vFace; out float vGlow;
void main() {
  vec3 local = slab();
  vWorld = aWhere.xyz + turn(aTurn, local * aWhere.w);
  vNormal = turn(aTurn, normalize(vec3(aPoint.zw * aPart.z, aPart.w)));
  vColor = aLook.rgb;
  vec2 uv = vec2(.5 + aPart.y * local.x / ${SLAB_WIDTH.toFixed(2)}, .5 - local.y / ${SLAB_HEIGHT.toFixed(2)});
  vLabel = vec3((aCell.xy + uv) / vec2(${COLUMNS}., ${ROWS}.), aCell.z);
  vFace = aPart.z == 0. ? 1. : 0.;
  vGlow = aCell.w;
  gl_Position = uCamera * vec4(vWorld, 1.);
}`;

const SHADOW_VERTEX = `#version 300 es
precision highp float;
${PLACE}
uniform mat4 uLight;
void main() { gl_Position = uLight * vec4(aWhere.xyz + turn(aTurn, slab() * aWhere.w), 1.); }`;

const SHADOW_FRAGMENT = `#version 300 es
precision mediump float;
void main() {}`;

const SHADE = `
uniform highp sampler2DShadow uShadow;
uniform mat4 uLight; uniform vec3 uEye; uniform vec3 uGround; uniform vec2 uFog;
float lit(vec3 world) {
  vec4 p = uLight * vec4(world, 1.);
  vec3 s = p.xyz * .5 + .5;
  if (any(lessThan(s, vec3(0.))) || any(greaterThan(s, vec3(1.)))) return 1.;
  float sum = 0.;
  for (int x = -1; x <= 1; x++) for (int y = -1; y <= 1; y++)
    sum += texture(uShadow, vec3(s.xy + vec2(x, y) * ${(1.4 / SHADOW_SIZE).toFixed(6)}, s.z - .0012));
  return sum / 9.;
}
float haze(vec3 world) { return smoothstep(uFog.x, uFog.y, distance(world, uEye)); }`;

const SLAB_FRAGMENT = `#version 300 es
precision highp float;
precision highp sampler2DArray;
in vec3 vWorld; in vec3 vNormal; in vec3 vColor; in vec3 vLabel; in float vFace; in float vGlow;
uniform sampler2DArray uLabels; uniform vec3 uSun; uniform float uAmbient;
${SHADE}
out vec4 color;
void main() {
  vec3 n = normalize(vNormal);
  vec3 eye = normalize(uEye - vWorld);
  float ink = vFace * texture(uLabels, vLabel).r;
  vec3 print = mix(vColor, vec3(.075, .075, .085), ink);
  vec3 base = pow(print, vec3(2.2));
  float sun = max(dot(n, uSun), 0.);
  float shade = sun > 0. ? lit(vWorld + n * .05) : 1.;
  vec3 sky = mix(vec3(.62, .60, .66), vec3(1.), n.y * .5 + .5) * uAmbient;
  vec3 light = base * (sky + sun * shade * 1.05);
  float shine = pow(max(dot(n, normalize(uSun + eye)), 0.), 48.) * shade;
  float rim = pow(1. - max(dot(n, eye), 0.), 4.);
  light += shine * .16 * (1. - ink) + rim * base * .35;
  vec3 seen = pow(light, vec3(1. / 2.2));
  seen = mix(seen, print, vGlow);
  color = vec4(mix(seen, uGround, haze(vWorld) * (1. - vGlow)), 1.);
}`;

const FLOOR_VERTEX = `#version 300 es
precision highp float;
uniform mat4 uCamera; uniform float uLevel; uniform vec3 uCenter;
out vec3 vWorld;
void main() {
  vec2 p = vec2(gl_VertexID & 1, gl_VertexID >> 1) * 2. - 1.;
  vWorld = vec3(uCenter.x + p.x * 600., uLevel, uCenter.z - p.y * 600.);
  gl_Position = uCamera * vec4(vWorld, 1.);
}`;

const FLOOR_FRAGMENT = `#version 300 es
precision highp float;
in vec3 vWorld;
uniform vec3 uPool; uniform vec3 uCenter; uniform float uRadius; uniform float uDepth;
${SHADE}
out vec4 color;
void main() {
  float d = distance(vWorld.xz, uCenter.xz) / uRadius;
  float pool = exp(-d * d * 1.6);
  vec3 floorColor = mix(uGround, uPool, pool);
  floorColor *= mix(1. - uDepth, 1., lit(vWorld));
  color = vec4(floorColor, 1.);
}`;

const SKY_VERTEX = `#version 300 es
precision highp float;
layout(location = 0) in vec4 aPoint;
layout(location = 1) in vec4 aTint;
uniform mat4 uCamera; uniform vec3 uEye; uniform float uFocal; uniform float uRatio; uniform float uTime; uniform float uSpace;
out vec3 vTint; out float vSoft;
void main() {
  bool far = aTint.w < .5;
  bool gas = aTint.w > 1.5;
  gl_Position = uCamera * vec4(far ? uEye + aPoint.xyz * 500. : aPoint.xyz, 1.);
  float power = uSpace;
  float size;
  if (far) {
    size = aPoint.w * uRatio * 1.6;
    power *= .8 + .2 * sin(uTime * 1.3 + aPoint.x * 90. + aPoint.z * 57.);
  } else {
    float true_ = aPoint.w * uFocal / max(gl_Position.w, .1);
    if (gas) {
      size = min(true_ * 2., 900.);
      // Gas thins out as you fly into it.
      power *= 1. - smoothstep(uFocal * .35, uFocal * .8, true_);
    } else {
      size = clamp(true_, 1.5 * uRatio, 5. * uRatio);
      power *= clamp(true_ / (1.5 * uRatio), .35, 1.);
    }
  }
  if (power < .004) gl_Position = vec4(2., 2., 2., 1.);
  gl_PointSize = size;
  vTint = aTint.rgb * power;
  vSoft = gas ? 1. : 0.;
}`;

const SKY_FRAGMENT = `#version 300 es
precision mediump float;
in vec3 vTint; in float vSoft;
out vec4 color;
void main() {
  vec2 p = gl_PointCoord * 2. - 1.;
  float d = dot(p, p);
  float fall = max(0., 1. - d);
  color = vec4(vTint * mix(fall, fall * fall * fall, vSoft), 1.);
}`;

function compile(gl, vertex, fragment) {
  const program = gl.createProgram();
  for (const [type, source] of [[gl.VERTEX_SHADER, vertex], [gl.FRAGMENT_SHADER, fragment]]) {
    const shader = gl.createShader(type);
    gl.shaderSource(shader, source);
    gl.compileShader(shader);
    if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS) && !gl.isContextLost()) {
      throw new Error(gl.getShaderInfoLog(shader));
    }
    gl.attachShader(program, shader);
  }
  gl.linkProgram(program);
  if (!gl.getProgramParameter(program, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(program));
  const uniforms = {};
  const count = gl.getProgramParameter(program, gl.ACTIVE_UNIFORMS);
  for (let i = 0; i < count; i += 1) {
    const { name } = gl.getActiveUniform(program, i);
    uniforms[name] = gl.getUniformLocation(program, name);
  }
  return { program, uniforms };
}

export function createRenderer(canvas) {
  const gl = canvas.getContext('webgl2', { alpha: false, antialias: true, powerPreference: 'high-performance' });
  if (!gl) return null;

  let slabs; let shadows; let ground; let sky;
  try {
    slabs = compile(gl, SLAB_VERTEX, SLAB_FRAGMENT);
    shadows = compile(gl, SHADOW_VERTEX, SHADOW_FRAGMENT);
    ground = compile(gl, FLOOR_VERTEX, FLOOR_FRAGMENT);
    sky = compile(gl, SKY_VERTEX, SKY_FRAGMENT);
  } catch (error) {
    console.error('The 3D view could not start:', error);
    return null;
  }

  const mesh = buildSlab();
  const vertexCount = mesh.length / 8;
  const vao = gl.createVertexArray();
  gl.bindVertexArray(vao);
  gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
  gl.bufferData(gl.ARRAY_BUFFER, mesh, gl.STATIC_DRAW);
  for (const [location, offset] of [[0, 0], [1, 16]]) {
    gl.enableVertexAttribArray(location);
    gl.vertexAttribPointer(location, 4, gl.FLOAT, false, 32, offset);
  }
  const instances = gl.createBuffer();
  gl.bindBuffer(gl.ARRAY_BUFFER, instances);
  for (let i = 0; i < 4; i += 1) {
    gl.enableVertexAttribArray(2 + i);
    gl.vertexAttribPointer(2 + i, 4, gl.FLOAT, false, STRIDE * 4, i * 16);
    gl.vertexAttribDivisor(2 + i, 1);
  }
  const bare = gl.createVertexArray();

  // The stars are only made once somebody goes to space.
  let skyArray = null;
  let skyCount = 0;
  function makeSky() {
    const points = buildSky();
    skyCount = points.length / POINT_STRIDE;
    skyArray = gl.createVertexArray();
    gl.bindVertexArray(skyArray);
    gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
    gl.bufferData(gl.ARRAY_BUFFER, points, gl.STATIC_DRAW);
    for (const location of [0, 1]) {
      gl.enableVertexAttribArray(location);
      gl.vertexAttribPointer(location, 4, gl.FLOAT, false, POINT_STRIDE * 4, location * 16);
    }
  }

  const shadowMap = gl.createTexture();
  gl.activeTexture(gl.TEXTURE1);
  gl.bindTexture(gl.TEXTURE_2D, shadowMap);
  gl.texStorage2D(gl.TEXTURE_2D, 1, gl.DEPTH_COMPONENT24, SHADOW_SIZE, SHADOW_SIZE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_COMPARE_MODE, gl.COMPARE_REF_TO_TEXTURE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_COMPARE_FUNC, gl.LEQUAL);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  const shadowBuffer = gl.createFramebuffer();
  gl.bindFramebuffer(gl.FRAMEBUFFER, shadowBuffer);
  gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.TEXTURE_2D, shadowMap, 0);
  gl.drawBuffers([gl.NONE]);
  gl.readBuffer(gl.NONE);
  gl.bindFramebuffer(gl.FRAMEBUFFER, null);

  const labels = gl.createTexture();
  gl.enable(gl.DEPTH_TEST);
  gl.enable(gl.CULL_FACE);

  const shared = (uniforms, scene) => {
    gl.uniform1i(uniforms.uShadow, 1);
    gl.uniformMatrix4fv(uniforms.uCamera, false, scene.camera);
    gl.uniformMatrix4fv(uniforms.uLight, false, scene.light);
    gl.uniform3fv(uniforms.uGround, scene.ground);
    if (uniforms.uEye) gl.uniform3fv(uniforms.uEye, scene.eye);
    if (uniforms.uFog) gl.uniform2fv(uniforms.uFog, scene.fog);
  };

  return {
    resize(width, height) {
      if (canvas.width === width && canvas.height === height) return;
      canvas.width = width;
      canvas.height = height;
    },

    /**
     * Print every label once. `draw(context, index, width, height)` paints white ink on black.
     * One layer is printed per turn of the event loop so the page stays responsive.
     */
    async print(count, draw, sheet = 2048) {
      const layers = Math.max(1, Math.ceil(count / CELLS_PER_LAYER));
      const cellWidth = Math.floor(sheet / COLUMNS);
      const cellHeight = Math.floor(cellWidth * SLAB_HEIGHT / SLAB_WIDTH);
      const width = cellWidth * COLUMNS;
      const height = cellHeight * ROWS;
      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D_ARRAY, labels);
      gl.texStorage3D(gl.TEXTURE_2D_ARRAY, Math.floor(Math.log2(Math.max(width, height))) + 1, gl.R8, width, height, layers);
      gl.texParameteri(gl.TEXTURE_2D_ARRAY, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
      gl.texParameteri(gl.TEXTURE_2D_ARRAY, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D_ARRAY, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
      const sharper = gl.getExtension('EXT_texture_filter_anisotropic');
      if (sharper) gl.texParameteri(gl.TEXTURE_2D_ARRAY, sharper.TEXTURE_MAX_ANISOTROPY_EXT, 8);

      const page = document.createElement('canvas');
      page.width = width;
      page.height = height;
      const context = page.getContext('2d', { willReadFrequently: true });
      for (let layer = 0; layer < layers; layer += 1) {
        context.setTransform(1, 0, 0, 1, 0, 0);
        context.fillStyle = '#000';
        context.fillRect(0, 0, width, height);
        for (let cell = 0; cell < CELLS_PER_LAYER; cell += 1) {
          const index = layer * CELLS_PER_LAYER + cell;
          if (index >= count) break;
          context.setTransform(1, 0, 0, 1, (cell % COLUMNS) * cellWidth, Math.floor(cell / COLUMNS) * cellHeight);
          draw(context, index, cellWidth, cellHeight);
        }
        if (gl.isContextLost()) return;
        gl.activeTexture(gl.TEXTURE0);
        gl.bindTexture(gl.TEXTURE_2D_ARRAY, labels);
        gl.texSubImage3D(gl.TEXTURE_2D_ARRAY, 0, 0, 0, layer, width, height, 1, gl.RED, gl.UNSIGNED_BYTE, page);
        await new Promise(resolve => { setTimeout(resolve, 0); });
      }
      gl.activeTexture(gl.TEXTURE0);
      gl.generateMipmap(gl.TEXTURE_2D_ARRAY);
    },

    /** Where a label sits: column, row and layer. */
    cell: index => [index % COLUMNS, Math.floor((index % CELLS_PER_LAYER) / COLUMNS), Math.floor(index / CELLS_PER_LAYER)],

    draw(data, count, scene) {
      gl.bindBuffer(gl.ARRAY_BUFFER, instances);
      gl.bufferData(gl.ARRAY_BUFFER, data, gl.DYNAMIC_DRAW);

      gl.bindFramebuffer(gl.FRAMEBUFFER, shadowBuffer);
      gl.viewport(0, 0, SHADOW_SIZE, SHADOW_SIZE);
      gl.clear(gl.DEPTH_BUFFER_BIT);
      gl.useProgram(shadows.program);
      gl.uniformMatrix4fv(shadows.uniforms.uLight, false, scene.light);
      gl.bindVertexArray(vao);
      gl.drawArraysInstanced(gl.TRIANGLES, 0, vertexCount, count);

      gl.bindFramebuffer(gl.FRAMEBUFFER, null);
      gl.viewport(0, 0, canvas.width, canvas.height);
      gl.clearColor(...scene.ground, 1);
      gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);

      // On the way to space the floor fades out, and the stars below it have to show through.
      gl.depthMask(scene.space === 0);
      if (scene.space < 1) {
        gl.useProgram(ground.program);
        shared(ground.uniforms, scene);
        gl.uniform3fv(ground.uniforms.uPool, scene.pool);
        gl.uniform3fv(ground.uniforms.uCenter, scene.center);
        gl.uniform1f(ground.uniforms.uLevel, scene.level);
        gl.uniform1f(ground.uniforms.uRadius, scene.radius);
        gl.uniform1f(ground.uniforms.uDepth, scene.shadow);
        gl.bindVertexArray(bare);
        gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
      }

      if (scene.space > 0) {
        if (!skyArray) makeSky();
        gl.useProgram(sky.program);
        gl.uniformMatrix4fv(sky.uniforms.uCamera, false, scene.camera);
        gl.uniform3fv(sky.uniforms.uEye, scene.eye);
        gl.uniform1f(sky.uniforms.uFocal, scene.focal * canvas.height);
        gl.uniform1f(sky.uniforms.uRatio, scene.ratio);
        gl.uniform1f(sky.uniforms.uTime, scene.time);
        gl.uniform1f(sky.uniforms.uSpace, scene.space);
        gl.enable(gl.BLEND);
        gl.blendFunc(gl.ONE, gl.ONE);
        gl.bindVertexArray(skyArray);
        gl.drawArrays(gl.POINTS, 0, skyCount);
        gl.disable(gl.BLEND);
      }
      gl.depthMask(true);

      gl.useProgram(slabs.program);
      shared(slabs.uniforms, scene);
      gl.uniform1i(slabs.uniforms.uLabels, 0);
      gl.uniform3fv(slabs.uniforms.uSun, scene.sun);
      gl.uniform1f(slabs.uniforms.uAmbient, scene.ambient);
      gl.bindVertexArray(vao);
      gl.drawArraysInstanced(gl.TRIANGLES, 0, vertexCount, count);
    },
  };
}
