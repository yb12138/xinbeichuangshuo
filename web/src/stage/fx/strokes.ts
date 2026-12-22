import * as THREE from 'three'
import { COLOR, NOISE, SHARDS } from '../core/glsl'

/** 招式用的几种玻璃面。只管长什么样，何时出现由 effects.ts 安排。 */

const FLAT_VERT = /* glsl */ `
varying vec2 vUv; varying vec3 vW;
void main() { vUv = uv; vec4 w = modelMatrix * vec4(position, 1.); vW = w.xyz; gl_Position = projectionMatrix * viewMatrix * w; }
`

/** 元素的边缘轮廓：u 沿刀路，返回 0..1 的外缘高度。uShape 与碎片形状同一套编号。 */
const EDGE = /* glsl */ `
float edgeOf(float u, float shape, float seed, float t) {
  if (shape < .5) return .86 + .14 * step(.5, fract(u * 11. + seed));
  if (shape < 1.5) { float k = u * 13. - t * 5.; float f = fract(k), h = hash11(floor(k) + seed); return .52 + .48 * (.45 + .55 * h) * pow(1. - abs(f - .28) / max(.28, .72 * step(.28, f) + .28 * step(f, .28)), 1.25); }
  if (shape < 2.5) return .74 + .2 * sin(u * 21. - t * 7.) + .06 * sin(u * 47. + t * 9.);
  if (shape < 3.5) return .55 + .45 * floor(hash11(floor(u * 12.) + seed) * 4.) / 3.;
  if (shape < 4.5) return .6 + .4 * abs(sin(u * 15. + seed)) * abs(cos(u * 6.));
  if (shape < 5.5) return .5 + .5 * abs(fract(u * 8. + seed) * 2. - 1.) * (.6 + .4 * hash11(floor(u * 8. + seed)));
  if (shape < 6.5) return .62 + .38 * step(.55, fract(u * 26.));
  return .8 + .2 * sin(u * 9. + seed);
}
`

/** 刀光：一道由玻璃块拼成的弧，外缘按元素变形；teeth 让外缘带锯齿（狂战士的巨刃）。 */
export const SLASH_FRAG = /* glsl */ `
varying vec2 vUv; uniform sampler2D uArt; uniform vec3 uCore, uMain, uEdge; uniform float uHead, uTail, uFade, uShape, uSeed, uTime, uTeeth, uArtMix, uArtTurn, uLength;
${NOISE}
${SHARDS}
${COLOR}
${EDGE}
void main() {
  float u = vUv.x, v = vUv.y;
  float shown = step(u, uHead) * smoothstep(uTail, uTail + .22, u); if (shown <= 0.) discard;
  float taper = pow(max(sin(3.14159 * clamp(u, 0., 1.)), 0.), .55);
  float outer = edgeOf(u, uShape, uSeed, uTime) * taper;
  if (uTeeth > 0.) outer *= 1. - .3 * uTeeth * smoothstep(.2, .5, abs(fract(u * 9.) - .5));
  float inner = .06 + (1. - taper) * .5;
  if (uShape > 6.5) inner = .3 * taper;
  if (v > outer || v < inner * .6) discard;
  float rel = (v - inner * .6) / max(outer - inner * .6, .01);
  Pane p = pane(vec2(u * uLength, v * 3.4) + uSeed * 13.);
  if (p.id < uFade * 1.2) discard;
  vec2 q = vec2(u * 1.05 - .5, rel * .5 - .25); float c = cos(uArtTurn), s = sin(uArtTurn);
  vec3 art = texture2D(uArt, vec2(q.x * c - q.y * s, q.x * s + q.y * c) * vec2(.78, .9) + .5).rgb;
  float bright = smoothstep(.2, 1., rel) * .8 + smoothstep(uHead - .3, uHead, u) * .7;
  vec3 col = mix(uEdge, uMain, smoothstep(.0, .55, rel + p.id * .3)); col = mix(col, uCore * .95, smoothstep(.8, 1.35, bright * (.7 + .5 * p.id)));
  col = mix(col, art * 1.25 + uMain * .12, uArtMix * .62);
  float lead = 1. - smoothstep(.02, .055, p.edge); col = mix(col, uEdge * .12, lead * .8);
  float rim = smoothstep(outer - .05, outer, v); col += uCore * rim * .8;
  if (uShape > 6.5) col = mix(vec3(.004, 0., .012), col, smoothstep(.25, .85, rel) + rim);
  float a = shown * mix(.55, .96, rel) * (1. - uFade * .5);
  gl_FragColor = vec4(col * a, a * .94);
}
`

/** 用牌面的画作招式：沿 x 方向揭开、再按玻璃块消散。暗底按亮度抠掉。 */
export const PLUME_FRAG = /* glsl */ `
varying vec2 vUv; uniform sampler2D uArt; uniform vec3 uCore, uMain; uniform float uReveal, uFade, uTurn, uTime, uSeed, uKey, uGain, uOpacity, uSoft; uniform vec2 uCrop, uFlow;
${NOISE}
${SHARDS}
${COLOR}
void main() {
  Pane p = pane(vUv * vec2(9., 7.) + uSeed * 7.);
  float front = vUv.x + (p.id - .5) * .22;
  if (front > uReveal || front < uFade * 1.3 - .15) discard;
  vec2 q = vUv - .5; float c = cos(uTurn), s = sin(uTurn); q = vec2(q.x * c - q.y * s, q.x * s + q.y * c) * uCrop;
  q += uFlow * uTime; q += (vec2(vnoise(vUv * 5. + uTime * 1.3), vnoise(vUv * 5. - uTime)) - .5) * .02;
  vec3 art = texture2D(uArt, clamp(q + .5, .02, .98)).rgb; float l = luma(art);
  float key = smoothstep(uKey, uKey + .16, l);
  vec2 e = min(vUv, 1. - vUv); float feather = smoothstep(0., uSoft, e.x) * smoothstep(0., uSoft, e.y);
  float edge = smoothstep(.1, .0, uReveal - front) * step(uReveal, 1.05);
  vec3 col = art * uGain * .8 + uMain * l * .28 + uCore * edge * .8;
  float a = key * feather * uOpacity;
  gl_FragColor = vec4(col * a, a * .92);
}
`

/** 接触点的星形裂痕：对峙时停在双方兵刃之间，命中时炸开。也用作地裂贴花。 */
export const STAR_FRAG = /* glsl */ `
varying vec2 vUv; uniform vec3 uCore, uMain; uniform float uGrow, uHeat, uFade, uTime, uSeed, uSpokes, uCoreSize;
${NOISE}
void main() {
  vec2 p = (vUv - .5) * 2.; float r = length(p); float a = atan(p.y, p.x) / 6.28318 + .5;
  float reach = uGrow; if (r > reach || r > 1.) discard;
  float n = uSpokes; float cell = a * n; float id = floor(cell); float line = 9.;
  for (float k = -1.; k <= 1.; k++) {
    float i = mod(id + k, n); float at = id + k + .5 + (hash21(vec2(i, uSeed)) - .5) * .8;
    float bend = (vnoise(vec2(r * 5. + i * 7., uSeed)) - .5) * .35 * r;
    float len = .45 + .55 * hash21(vec2(i, uSeed + 3.));
    float d = abs(cell - at - bend * n * .16) / n * 6.28318 * r;
    line = min(line, d + step(len * reach, r) * 9.);
  }
  // 放射裂纹之间的横向断口
  float web = 9.; for (float k = 1.; k <= 3.; k++) { float rr = k * .24 + (hash21(vec2(id, k + uSeed)) - .5) * .12; if (rr < reach) web = min(web, abs(r - rr - (fract(cell) - .5) * (hash21(vec2(id, k * 3. + uSeed)) - .5) * .2)); }
  float w = mix(.03, .004, smoothstep(0., 1., r)) * (.7 + uHeat * .5);
  float crack = smoothstep(w, w * .25, line) + smoothstep(w * .6, w * .15, web) * .55 * step(.12, r);
  float glow = exp(-line * 26.) * .5 * (1. - r);
  float star = pow(max(0., 1. - r / max(uCoreSize, .01)), 3.4) * 1.5;
  float spike = pow(max(0., 1. - abs(p.y) * 26. / max(uCoreSize, .05)), 2.) * exp(-abs(p.x) * 3.2) + pow(max(0., 1. - abs(p.x) * 26. / max(uCoreSize, .05)), 2.) * exp(-abs(p.y) * 3.2);
  vec3 col = mix(uCore, uMain, smoothstep(.1, .8, r)) * crack * (.42 + uHeat * .55) + uMain * glow * (.25 + uHeat * .4) + uCore * (star + spike * .42) * uHeat * step(.001, uCoreSize);
  float cover = clamp(crack, 0., 1.) * .5;
  gl_FragColor = vec4(col, cover) * uFade * smoothstep(1., .82, r);
}
`

/** 玫瑰窗：施法时在身后或脚下展开的圆窗，按环错开旋转。 */
export const ROSE_FRAG = /* glsl */ `
varying vec2 vUv; uniform vec3 uCore, uMain, uEdge; uniform float uOpen, uFade, uTime, uFold, uSeed, uGain;
${NOISE}
vec2 sector(float a, float n) { float k = a / 6.28318 * n; return vec2(floor(k), fract(k) - .5); }
void main() {
  vec2 p = (vUv - .5) * 2.; float r = length(p); if (r > 1.) discard; float a = atan(p.y, p.x) + 3.14159;
  float n = uFold; float r0, r1, m, turn; float ring;
  if (r < .16) { r0 = 0.; r1 = .16; m = 1.; turn = 0.; ring = 0.; }
  else if (r < .5) { r0 = .16; r1 = .5; m = n; turn = uTime * .28; ring = 1.; }
  else if (r < .68) { r0 = .5; r1 = .68; m = n * 2.; turn = -uTime * .2; ring = 2.; }
  else if (r < .88) { r0 = .68; r1 = .88; m = n; turn = uTime * .14; ring = 3.; }
  else { r0 = .88; r1 = 1.; m = n * 4.; turn = -uTime * .1; ring = 4.; }
  vec2 s = sector(mod(a + turn + 12.566, 6.28318), m); float h = r1 - r0, t = (r - r0) / h, w = 6.28318 * r / m;
  float lead = min(min(t, 1. - t) * h, m < 1.5 ? 1. : (.5 - abs(s.y)) * w);
  float id = hash21(vec2(s.x, ring + uSeed)); float shape = 0.; float d = 1.;
  if (ring == 1.) { d = .4 * sqrt(max(1. - pow(abs(t - .32) / .68, 2.), 0.)) * smoothstep(0., .22, t) - abs(s.y); d *= w; }
  else if (ring == 2.) d = (.42 - length(vec2(s.y, (t - .5) * h / w))) * w;
  else if (ring == 3.) { d = .4 * pow(max(1. - t, 0.), .6) * step(.06, t) - abs(s.y); d *= w; }
  else if (ring == 0.) d = (.16 - r) - .05;
  shape = step(0., d); lead = min(lead, abs(d));
  // 由内向外逐块亮起，再由内向外熄灭
  float order = r * .8 + id * .25; if (order > uOpen * 1.15) discard; if (order < uFade * 1.15) discard;
  float fresh = smoothstep(.2, 0., uOpen * 1.15 - order);
  vec3 glass = mix(uEdge * 1.4 + uMain * .1, mix(uMain, uCore, .25 + .5 * id), shape) * (.55 + .5 * vnoise(p * 9. + uSeed));
  vec3 col = glass * uGain * .8 + uCore * fresh * .9;
  float line = 1. - smoothstep(.005, .013, lead); col = mix(col, vec3(.01, .011, .02), line);
  col += uMain * smoothstep(.02, .0, abs(r - .995)) * 1.2;
  float al = mix(.5, .8, shape); al = max(al, line * .9);
  gl_FragColor = vec4(col * al, al * .75);
}
`

/** 拉长的弹体：箭、矛、法术飞弹共用。x 从尾到头。 */
export const BOLT_FRAG = /* glsl */ `
varying vec2 vUv; uniform vec3 uCore, uMain, uEdge; uniform float uShape, uTime, uSeed, uFade, uLance;
${NOISE}
${SHARDS}
${EDGE}
void main() {
  float x = vUv.x, y = abs(vUv.y - .5) * 2.;
  float head = smoothstep(1., .8, x) * smoothstep(.7, .8, x); float tip = (1. - x) / .2;
  float body;
  if (x > .8) body = tip * mix(.5, .34, uLance); else body = mix(.13, .3, uLance) * smoothstep(0., .5, x) * edgeOf(x * .6, uShape, uSeed, uTime * 2.) + .05 * smoothstep(.2, .8, x);
  if (y > body) discard;
  Pane p = pane(vec2(x * 11. - uTime * 6., vUv.y * 5.));
  float hot = smoothstep(.2, 1., x) * (1. - y / max(body, .001) * .5);
  vec3 col = mix(uEdge, uMain, hot); col = mix(col, uCore * 1.25, smoothstep(.66, 1., hot)); col = mix(col, uEdge * .2, (1. - smoothstep(.02, .06, p.edge)) * .55 * step(x, .8));
  float a = smoothstep(0., .35, x) * (1. - uFade);
  gl_FragColor = vec4(col * a, a * .8);
}
`

/** 金羽：治疗。身上挂着的和飞行中的共用。 */
export const FEATHER_FRAG = /* glsl */ `
varying vec2 vUv; uniform float uTime, uDim, uSeed;
void main() {
  vec2 p = vUv - .5; p.x += .14 * p.y * p.y * 4. - .06; float y = p.y * 2.;
  float w = .17 * pow(max(1. - y * y, 0.), .62) * (1.05 - .3 * y);
  float barbs = abs(fract((p.y * 1.0 - abs(p.x) * .8) * 9.) - .5); float d = w - abs(p.x) - barbs * .03;
  if (d < 0.) discard;
  float shaft = smoothstep(.012, .003, abs(p.x)); float lead = 1. - smoothstep(.006, .018, d); float cut = 1. - smoothstep(.03, .1, barbs);
  float gleam = pow(max(0., sin(uTime * 1.7 + uSeed * 9. + y * 2.)), 8.);
  vec3 c = mix(vec3(1., .58, .14), vec3(1.6, 1.25, .62), .5 + .5 * y) * (1. + gleam * .9);
  c = mix(c, vec3(.35, .16, .02), max(cut * .55, lead * .8)); c += vec3(1.8, 1.5, .9) * shaft;
  float a = .95; gl_FragColor = vec4(c * (1. - uDim * .4), a);
}
`

/** 圣光：一扇光做的窗，从中线向两侧拉开，被击中处荡开一圈。花格取自场景里的彩窗。 */
export const CURTAIN_FRAG = /* glsl */ `
varying vec2 vUv; uniform sampler2D uMap; uniform float uOpen, uFade, uTime, uHit; uniform vec2 uHitAt;
${NOISE}
${SHARDS}
${COLOR}
void main() {
  vec4 t = texture2D(uMap, vUv); if (t.a < .25) discard;
  vec2 p = vec2((vUv.x - .5) * 2., vUv.y); float reach = abs(p.x); if (reach > uOpen) discard;
  Pane c = pane(vUv * vec2(6., 13.)); if (c.id < uFade * 1.15) discard;
  float l = luma(t.rgb); float lead = 1. - smoothstep(.5, .85, t.a);
  float rays = pow(.5 + .5 * sin(atan(p.x, p.y + .3) * 22. - uTime * .8), 3.);
  vec3 glass = mix(vec3(.42, .17, .02), vec3(1.15, .82, .36), smoothstep(.0, .42, l + c.id * .16)) * (.5 + .55 * rays + .25 * vnoise(vec2(p.x * 7., p.y * 4. - uTime)));
  glass += vec3(1.1, .92, .62) * exp(-reach * 4.) * .3;
  glass = mix(glass, vec3(1.25, .85, .36) * .55, lead);
  glass += vec3(1.3, 1.1, .7) * smoothstep(.12, 0., uOpen - reach) * step(uOpen, .999);
  float d = distance(p * vec2(.6, 1.6), uHitAt * vec2(.6, 1.6)); glass += vec3(1.5, 1.3, .95) * smoothstep(.1, 0., abs(d - uHit)) * (1. - uHit) * step(.001, uHit) * 1.5;
  float a = mix(.34 + .3 * rays, .9, lead);
  gl_FragColor = vec4(glass * a, a * .74);
}
`

/** 两点之间的光带：灵魂链接、抽取、连锁。 */
export const LINK_FRAG = /* glsl */ `
varying vec2 vUv; uniform vec3 uCore, uMain; uniform float uTime, uFade, uSeed, uReveal, uBeads;
${NOISE}
void main() {
  float x = vUv.x; if (x > uReveal) discard;
  float wave = sin(x * 11. - uTime * 2.4 + uSeed) * .16 * sin(x * 3.14159);
  float y = (vUv.y - .5) * 2. - wave; float core = smoothstep(.13, .02, abs(y)); float halo = exp(-abs(y) * 5.) * .45;
  float bead = smoothstep(.32, .1, length(vec2(fract(x * uBeads - uTime * .35) - .5, y * .9))) * step(.5, uBeads);
  vec3 col = uMain * (core * 1.1 + halo) + uCore * (bead * 1.3 + core * .5 + smoothstep(.06, 0., uReveal - x) * 2. * step(uReveal, .999));
  gl_FragColor = vec4(col * uFade, core * .35 * uFade);
}
`

export function strokeMaterial(fragmentShader: string, uniforms: Record<string, THREE.IUniform>): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    vertexShader: FLAT_VERT, fragmentShader, uniforms, side: THREE.DoubleSide, transparent: true, depthWrite: false,
    blending: THREE.CustomBlending, blendSrc: THREE.OneFactor, blendDst: THREE.OneMinusSrcAlphaFactor,
  })
}

/** 弧形条带：uv.x 沿弧，uv.y 从内到外。弧面朝 +z，起点在 -x 方向。 */
export function arcGeometry(inner: number, outer: number, span: number, segments = 48): THREE.BufferGeometry {
  const position: number[] = [], uv: number[] = [], index: number[] = []
  for (let i = 0; i <= segments; i++) {
    const u = i / segments, a = Math.PI / 2 + span / 2 - u * span
    for (const [j, r] of [inner, outer].entries()) {
      position.push(Math.cos(a) * r, Math.sin(a) * r, 0)
      uv.push(u, j)
    }
    if (i < segments) { const k = i * 2; index.push(k, k + 1, k + 2, k + 1, k + 3, k + 2) }
  }
  const geometry = new THREE.BufferGeometry()
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(position, 3))
  geometry.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2))
  geometry.setIndex(index)
  return geometry
}
