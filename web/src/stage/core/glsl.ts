/** 各着色器共用的函数片段。 */
export const NOISE = /* glsl */ `
float hash11(float p) { p = fract(p * .1031); p *= p + 33.33; p *= p + p; return fract(p); }
float hash21(vec2 p) { vec3 p3 = fract(vec3(p.xyx) * .1031); p3 += dot(p3, p3.yzx + 33.33); return fract((p3.x + p3.y) * p3.z); }
vec2 hash22(vec2 p) { vec3 p3 = fract(vec3(p.xyx) * vec3(.1031, .1030, .0973)); p3 += dot(p3, p3.yzx + 33.33); return fract((p3.xx + p3.yz) * p3.zy); }
float vnoise(vec2 p) {
  vec2 i = floor(p), f = fract(p); f = f * f * (3. - 2. * f);
  return mix(mix(hash21(i), hash21(i + vec2(1, 0)), f.x), mix(hash21(i + vec2(0, 1)), hash21(i + vec2(1, 1)), f.x), f.y);
}
float fbm(vec2 p) { float a = .5, s = 0.; for (int i = 0; i < 4; i++) { s += a * vnoise(p); p = p * 2.03 + 17.1; a *= .5; } return s; }
`

/**
 * 碎玻璃分格：返回所在玻璃块的中心，以及到铅条的距离（0 在铅条上）。
 * 角色的玻璃化、屏幕碎裂、光幕都用它，保证全场的玻璃是同一种切法。
 */
export const SHARDS = /* glsl */ `
struct Pane { vec2 center; float edge; float id; };
Pane pane(vec2 p) {
  vec2 n = floor(p), f = fract(p); vec2 mg, mr; float md = 8.;
  for (int j = -1; j <= 1; j++) for (int i = -1; i <= 1; i++) {
    vec2 g = vec2(float(i), float(j)); vec2 o = hash22(n + g) * .82 + .09; vec2 r = g + o - f; float d = dot(r, r);
    if (d < md) { md = d; mr = r; mg = g; }
  }
  float e = 8.;
  for (int j = -2; j <= 2; j++) for (int i = -2; i <= 2; i++) {
    vec2 g = mg + vec2(float(i), float(j)); vec2 o = hash22(n + g) * .82 + .09; vec2 r = g + o - f;
    if (dot(mr - r, mr - r) > .00001) e = min(e, dot(.5 * (mr + r), normalize(r - mr)));
  }
  return Pane(n + mg + hash22(n + mg) * .82 + .09, e, hash21(n + mg + 3.7));
}
`

export const COLOR = /* glsl */ `
float luma(vec3 c) { return dot(c, vec3(.2126, .7152, .0722)); }
/** 把蓝窗的颜色换成红阵营的，同时保留每一块玻璃之间的差别。 */
vec3 campGlass(vec3 c, float red) {
  vec3 r = vec3(c.b * 1.02 + c.r * .1, c.r * .75 + c.g * .34 - c.b * .12, c.r * .55 + c.g * .42 - c.b * .08);
  return mix(c, max(r, 0.), red);
}
`

/** 元素色：[亮芯, 主色, 暗边]。线性空间，亮芯超过 1 以触发辉光。 */
export const ELEMENT_LIGHT: Record<string, [string, string, string]> = {
  Fire: ['#fff0b0', '#ff5a14', '#7a0d08'],
  Water: ['#e6fbff', '#1fa8ff', '#0a2a78'],
  Earth: ['#ffe9b0', '#d98a1e', '#4a2408'],
  Wind: ['#e9fff2', '#2ed58a', '#0a4a34'],
  Thunder: ['#fffbe0', '#a05cff', '#2a0f6a'],
  Light: ['#fffdf0', '#ffd76a', '#8a5a14'],
  Dark: ['#c9a0ff', '#6a1fd0', '#07020f'],
}
export const NEUTRAL_LIGHT: [string, string, string] = ['#ffffff', '#b8c8ff', '#26305e']

export function elementLight(element?: string): [string, string, string] {
  return (element && ELEMENT_LIGHT[element]) || NEUTRAL_LIGHT
}
