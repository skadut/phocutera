// Radial and zoom motion blur on the GPU: one WebGL2 context per colour space, two 32-sample passes (1024 samples).
const VS = `#version 300 es
void main() { gl_Position = vec4(gl_VertexID == 1 ? 3. : -1., gl_VertexID == 2 ? 3. : -1., 0., 1.); }`;
const FS = `#version 300 es
precision highp float;
uniform sampler2D uSrc;
uniform vec2 uSize, uCentre;
uniform float uR, uKind, uAmt, uTScale, uFinal, uTop;
out vec4 o;
vec3 enc(vec3 c) { c = clamp(c, 0., 1.); return mix(c * 12.92, 1.055 * pow(c, vec3(1. / 2.4)) - .055, step(.0031308, c)); }
void main() {
  // Textures and pass 1 are top-down; only the default framebuffer is bottom-up.
  vec2 p = vec2(gl_FragCoord.x, uFinal > .5 ? uTop - gl_FragCoord.y : gl_FragCoord.y), d = p - uCentre;
  float r = length(d), s = uR > 0. ? smoothstep(uR * .6, uR * 1.4 + 1e-4, r) : 1.;
  vec3 c = vec3(0.); float A = 0., W = 0.;
  for (int i = 0; i < 32; i++) {
    float k = ((float(i) + .5) / 32. - .5) * uTScale * s * uAmt, a = k * .6981317;
    vec2 q = uKind < .5 ? uCentre + mat2(cos(a), sin(a), -sin(a), cos(a)) * d : uCentre + d * exp(k * .5);
    float w = all(greaterThanEqual(q, vec2(0.))) && all(lessThan(q, uSize)) ? 1. : 0.;
    vec4 t = texture(uSrc, q / uSize);
    c += w * t.a * t.rgb; A += w * t.a; W += w;
  }
  c = A > 0. ? c / A : vec3(0.);
  float al = W > 0. ? A / W : 0.;
  o = uFinal > .5 ? vec4(enc(c) * al, al) : vec4(c, al);
}`;
const MSG = 'The graphics card could not draw the motion blur';
const STRIP = 16e6; // pixels drawn at once. A drawing surface holds at most 33 million, and Windows resets a card that is busy for two seconds
const ctxs = {}; // a drawing buffer keeps the colour space it started with, so each space has its own
const lost = (space, cause) => { ctxs[space] = null; throw new Error(MSG, { cause }); };
const mk = gl => {
  const tex = gl.createTexture(); gl.bindTexture(gl.TEXTURE_2D, tex);
  for (const [p, v] of [[gl.TEXTURE_MIN_FILTER, gl.LINEAR], [gl.TEXTURE_MAG_FILTER, gl.LINEAR], [gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE], [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE]]) gl.texParameteri(gl.TEXTURE_2D, p, v);
  return { tex, w: 0, h: 0 };
};
function init(space) {
  const cv = document.createElement('canvas'), gl = cv.getContext('webgl2', { alpha: true, premultipliedAlpha: true, antialias: false, preserveDrawingBuffer: false });
  if (!gl) return null; gl.drawingBufferColorSpace = gl.unpackColorSpace = space;
  const sh = (type, code) => { const s = gl.createShader(type); gl.shaderSource(s, code); gl.compileShader(s); return s; }, prog = gl.createProgram();
  gl.attachShader(prog, sh(gl.VERTEX_SHADER, VS)); gl.attachShader(prog, sh(gl.FRAGMENT_SHADER, FS)); gl.linkProgram(prog);
  if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) return null;
  gl.useProgram(prog); gl.bindVertexArray(gl.createVertexArray());
  const U = Object.fromEntries(['uSrc', 'uSize', 'uCentre', 'uR', 'uKind', 'uAmt', 'uTScale', 'uFinal', 'uTop'].map(n => [n, gl.getUniformLocation(prog, n)]));
  gl.uniform1i(U.uSrc, 0);
  return { cv, gl, U, fb: gl.createFramebuffer() };
}

// long: work and answer at no more than this long edge, for pictures that change all the time.
export function motionBlur(px, { kind, amount, sharp, x, y }, space, long = 1e9) {
  if (!(amount > 0)) return px;
  const W = px.videoWidth || px.width, H = px.videoHeight || px.height;
  if (ctxs[space]?.gl.isContextLost()) ctxs[space] = null; // after sleep or a driver update
  const ctx = ctxs[space] ??= init(space);
  if (!ctx) lost(space, 'no WebGL2');
  const { cv, gl, U, fb } = ctx, cap = gl.getParameter(gl.MAX_TEXTURE_SIZE);
  const k = Math.min(1, cap / W, cap / H, long / Math.max(W, H)), w = Math.round(W * k), h = Math.round(H * k);
  let src = px;
  if (k < 1) { src = document.createElement('canvas'); src.width = w; src.height = h; src.getContext('2d', { colorSpace: space }).drawImage(px, 0, 0, w, h); }
  const [S, M] = ctx.t ??= [mk(gl), mk(gl)];
  const sh = Math.min(h, Math.max(1, Math.floor(STRIP / w))); if (cv.width !== w || cv.height !== sh) { cv.width = w; cv.height = sh; }
  gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false); gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
  gl.bindTexture(gl.TEXTURE_2D, S.tex);
  if (S.w === w && S.h === h) gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, gl.RGBA, gl.UNSIGNED_BYTE, src);
  else { S.w = w; S.h = h; gl.texImage2D(gl.TEXTURE_2D, 0, gl.SRGB8_ALPHA8, gl.RGBA, gl.UNSIGNED_BYTE, src); }
  if (M.w !== w || M.h !== h) { M.w = w; M.h = h; gl.bindTexture(gl.TEXTURE_2D, M.tex); gl.texImage2D(gl.TEXTURE_2D, 0, gl.SRGB8_ALPHA8, w, h, 0, gl.RGBA, gl.UNSIGNED_BYTE, null); }
  const out = document.createElement('canvas'), small = long < 1e9; out.width = small ? w : W; out.height = small ? h : H; const o = out.getContext('2d', { colorSpace: space }), z = out.height / h;
  gl.uniform2f(U.uSize, w, h); gl.uniform2f(U.uCentre, x * w, y * h); gl.uniform1f(U.uR, sharp > 0 ? sharp / 100 * .6 * Math.max(w, h) : 0); gl.uniform1f(U.uKind, kind === 'zoom' ? 1 : 0); gl.uniform1f(U.uAmt, amount / 100);
  const tops = []; for (let t = 0; t < h; t += sh) tops.push(Math.min(t, h - sh)); // the last strip may cover part of the one before
  gl.bindFramebuffer(gl.FRAMEBUFFER, fb); gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, M.tex, 0); gl.bindTexture(gl.TEXTURE_2D, S.tex); gl.viewport(0, 0, w, h); gl.uniform1f(U.uTScale, 1); gl.uniform1f(U.uFinal, 0);
  gl.enable(gl.SCISSOR_TEST); for (const t of tops) { gl.scissor(0, t, w, sh); gl.drawArrays(gl.TRIANGLES, 0, 3); gl.flush(); } gl.disable(gl.SCISSOR_TEST);
  gl.bindFramebuffer(gl.FRAMEBUFFER, null); gl.bindTexture(gl.TEXTURE_2D, M.tex); gl.viewport(0, 0, w, sh); gl.uniform1f(U.uTScale, 1 / 32); gl.uniform1f(U.uFinal, 1);
  for (const t of tops) { gl.uniform1f(U.uTop, t + sh); gl.drawArrays(gl.TRIANGLES, 0, 3); o.drawImage(cv, 0, 0, w, sh, 0, t * z, out.width, sh * z); }
  const err = gl.getError(); if (gl.isContextLost() || err || gl.drawingBufferWidth !== w || gl.drawingBufferHeight !== sh) lost(space, `${w}x${h}, surface ${gl.drawingBufferWidth}x${gl.drawingBufferHeight}, error ${err}, lost ${gl.isContextLost()}`);
  if (W * H > 12e6) { ctx.t.forEach(o => gl.deleteTexture(o.tex)); ctx.t = null; }
  return out;
}
