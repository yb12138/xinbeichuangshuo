import * as THREE from 'three'
import { COLOR, NOISE } from '../core/glsl'
import type { Ambience } from './ambience'

const SKY_VERT = /* glsl */ `
varying vec2 vUv;
void main() { vUv = uv; gl_Position = projectionMatrix * viewMatrix * modelMatrix * vec4(position, 1.); }
`
const SKY_FRAG = /* glsl */ `
varying vec2 vUv; uniform sampler2D uMap; uniform float uTime, uDim, uRightRed; uniform vec3 uLeftGlow, uRightGlow;
${NOISE}
${COLOR}
void main() {
  vec2 uv = vec2(vUv.x * 2. - .5, vUv.y);
  vec2 drift = (vec2(vnoise(uv * 5. + uTime * .012), vnoise(uv * 5. - uTime * .01)) - .5) * .008;
  vec3 c = texture2D(uMap, uv + drift).rgb;
  c = pow(c, vec3(1.25)) * .85;
  // 星星另外画，近看也是锐利的点。
  vec2 g = vec2(vUv.x * 2.4, vUv.y) * 74.; vec2 cell = floor(g); vec2 o = hash22(cell);
  float mag = pow(hash21(cell + 7.7), 9.);
  float d = length(fract(g) - (.2 + o * .6));
  float tw = .6 + .4 * sin(uTime * (1. + o.x * 2.5) + o.y * 40.);
  float star = smoothstep(.1 + mag * .1, .0, d) * (.12 + mag * 3.) * tw * step(.42, vUv.y);
  c += mix(vec3(.65, .8, 1.), vec3(1., .85, .7), o.x) * star;
  gl_FragColor = vec4(c * (1. - uDim * .72), 1.);
}
`
const MOON_FRAG = /* glsl */ `
varying vec2 vUv; uniform sampler2D uMap; uniform float uDim;
void main() {
  vec2 p = (vUv - .5) * 1.9; vec4 t = texture2D(uMap, p / 1.02 + .5);
  float inside = step(max(abs(p.x), abs(p.y)), .5);
  float r = length(p);
  vec3 c = t.rgb * t.a * inside * 1.12;
  float halo = exp(-max(r - .47, 0.) * 7.5) * smoothstep(.95, .6, r);
  float a = max(t.a * inside, 0.);
  gl_FragColor = vec4(c + vec3(.2, .34, .62) * halo * .42 * (1. - a), a) * vec4(vec3(1. - uDim * .7), 1.);
}
`

/** 圣殿外的星空：远景画、程序星点与一轮满月。 */
export function buildSky(sky: THREE.Texture, moon: THREE.Texture, ambience: Ambience): THREE.Group {
  const group = new THREE.Group()
  const { uTime, uDim, uLeftGlow, uRightGlow, uRightRed } = ambience.uniforms
  sky.wrapS = THREE.MirroredRepeatWrapping
  sky.generateMipmaps = false
  sky.minFilter = THREE.LinearFilter
  const radius = 74, arc = Math.PI * 1.05
  const dome = new THREE.Mesh(
    new THREE.CylinderGeometry(radius, radius, 82, 48, 1, true, Math.PI - arc / 2, arc),
    new THREE.ShaderMaterial({ vertexShader: SKY_VERT, fragmentShader: SKY_FRAG, uniforms: { uMap: { value: sky }, uTime, uDim, uLeftGlow, uRightGlow, uRightRed }, side: THREE.BackSide, depthWrite: false }),
  )
  dome.position.set(0, 15.5, 6)
  dome.renderOrder = -100
  dome.frustumCulled = false
  const disc = new THREE.Mesh(
    new THREE.PlaneGeometry(27, 27),
    new THREE.ShaderMaterial({
      vertexShader: SKY_VERT, fragmentShader: MOON_FRAG, uniforms: { uMap: { value: moon }, uDim }, transparent: true, depthWrite: false,
      blending: THREE.CustomBlending, blendSrc: THREE.OneFactor, blendDst: THREE.OneMinusSrcAlphaFactor,
    }),
  )
  disc.position.set(8.2, 17.5, -62)
  disc.renderOrder = -90
  group.add(dome, disc)
  return group
}

const MOTE_VERT = /* glsl */ `
attribute vec4 aSeed; uniform float uTime, uSize; varying float vA; varying vec3 vC; uniform vec3 uLeftGlow, uRightGlow;
void main() {
  vec3 p = position; float t = uTime * (.12 + aSeed.x * .2);
  p.y = mod(p.y + t * .55, 6.4); p.x += sin(t * 1.7 + aSeed.y * 40.) * .5; p.z += cos(t * 1.3 + aSeed.z * 40.) * .5;
  vec4 v = viewMatrix * vec4(p, 1.); gl_Position = projectionMatrix * v;
  vA = (.35 + .65 * sin(uTime * (.8 + aSeed.w * 2.) + aSeed.x * 50.)) * smoothstep(0., .5, p.y) * smoothstep(6.4, 5., p.y);
  float side = smoothstep(-3., 3., p.x);
  vC = mix(mix(uLeftGlow, uRightGlow, side), vec3(1., .7, .4), aSeed.y * .55);
  gl_PointSize = uSize * (.5 + aSeed.w) / -v.z;
}
`
const MOTE_FRAG = /* glsl */ `
varying float vA; varying vec3 vC; uniform float uDim;
void main() { float d = length(gl_PointCoord - .5) * 2.; gl_FragColor = vec4(vC * pow(max(1. - d, 0.), 2.) * max(vA, 0.) * .85 * (1. - uDim * .5), 1.); }
`

/** 光束里的浮尘。 */
export function buildMotes(ambience: Ambience, density: number): THREE.Points {
  const n = Math.round(260 * density)
  const position = new Float32Array(n * 3), seed = new Float32Array(n * 4)
  const rand = mulberry(77)
  for (let i = 0; i < n; i++) {
    position.set([(rand() - 0.5) * 14, rand() * 6.4, rand() * 15 - 9], i * 3)
    seed.set([rand(), rand(), rand(), rand()], i * 4)
  }
  const geometry = new THREE.BufferGeometry()
  geometry.setAttribute('position', new THREE.BufferAttribute(position, 3))
  geometry.setAttribute('aSeed', new THREE.BufferAttribute(seed, 4))
  const { uTime, uDim, uLeftGlow, uRightGlow } = ambience.uniforms
  const points = new THREE.Points(geometry, new THREE.ShaderMaterial({
    vertexShader: MOTE_VERT, fragmentShader: MOTE_FRAG, uniforms: { uTime, uDim, uLeftGlow, uRightGlow, uSize: { value: 60 } },
    transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
  }))
  points.frustumCulled = false
  points.renderOrder = 30
  points.userData.noReflect = true
  return points
}

const DEBRIS_VERT = /* glsl */ `
attribute vec4 aSpin; varying vec3 vW; varying vec2 vP; varying float vSeed; uniform float uTime;
mat3 rot(vec3 a, float t) { float c = cos(t), s = sin(t); vec3 k = normalize(a); return mat3(c + k.x*k.x*(1.-c), k.x*k.y*(1.-c)+k.z*s, k.x*k.z*(1.-c)-k.y*s, k.x*k.y*(1.-c)-k.z*s, c+k.y*k.y*(1.-c), k.y*k.z*(1.-c)+k.x*s, k.x*k.z*(1.-c)+k.y*s, k.y*k.z*(1.-c)-k.x*s, c+k.z*k.z*(1.-c)); }
void main() {
  vP = position.xy; vSeed = aSpin.w;
  vec3 p = rot(aSpin.xyz, uTime * (.12 + aSpin.w * .22) + aSpin.w * 30.) * position;
  vec4 w = modelMatrix * instanceMatrix * vec4(p, 1.); w.y += sin(uTime * .4 + aSpin.w * 20.) * .14; vW = w.xyz;
  gl_Position = projectionMatrix * viewMatrix * w;
}
`
const DEBRIS_FRAG = /* glsl */ `
varying vec3 vW; varying vec2 vP; varying float vSeed; uniform float uDim; uniform vec3 uLeftGlow, uRightGlow;
void main() {
  vec3 n = normalize(cross(dFdx(vW), dFdy(vW))); vec3 v = normalize(cameraPosition - vW); if (dot(n, v) < 0.) n = -n;
  vec3 tint = mix(uLeftGlow, uRightGlow, step(0., vW.x));
  float glint = pow(max(dot(reflect(-v, n), normalize(vec3(sign(vW.x) * .8, .4, .2))), 0.), 24.);
  float moon = pow(max(dot(reflect(-v, n), normalize(vec3(.1, .5, -.8))), 0.), 12.);
  float edge = smoothstep(.09, .13, abs(vP.x) + abs(vP.y) * .42);
  vec3 c = tint * .05 + tint * glint * 2.2 + vec3(.5, .7, 1.) * moon * .8 + (tint * .35 + .14) * edge;
  gl_FragColor = vec4(c * (1. - uDim * .75), .28 + glint * .6 + edge * .5);
}
`

/** 穹顶崩裂后悬停在空中的玻璃片。 */
export function buildDebris(ambience: Ambience, density: number): THREE.InstancedMesh {
  const n = Math.round(46 * density)
  const shape = new THREE.BufferGeometry()
  shape.setAttribute('position', new THREE.Float32BufferAttribute([0, 0.3, 0, 0.12, 0.03, 0.015, 0.05, -0.27, 0, -0.11, -0.06, -0.01], 3))
  shape.setIndex([0, 3, 1, 1, 3, 2])
  const { uTime, uDim, uLeftGlow, uRightGlow } = ambience.uniforms
  const mesh = new THREE.InstancedMesh(shape, new THREE.ShaderMaterial({
    vertexShader: DEBRIS_VERT, fragmentShader: DEBRIS_FRAG, uniforms: { uTime, uDim, uLeftGlow, uRightGlow }, side: THREE.DoubleSide, transparent: true, depthWrite: false,
  }), n)
  const spin = new Float32Array(n * 4), rand = mulberry(5), m = new THREE.Matrix4()
  for (let i = 0; i < n; i++) {
    const s = i % 2 ? 1 : -1
    const size = 0.5 + rand() ** 2 * 2
    m.compose(new THREE.Vector3(s * (2.6 + rand() * 3.4), 3.3 + rand() * 5.2, -rand() * 9.5 + 0.8), new THREE.Quaternion(), new THREE.Vector3(size, size, size))
    mesh.setMatrixAt(i, m)
    spin.set([rand() - 0.5, rand() - 0.5, rand() - 0.5, rand()], i * 4)
  }
  shape.setAttribute('aSpin', new THREE.InstancedBufferAttribute(spin, 4))
  mesh.frustumCulled = false
  mesh.renderOrder = 4
  return mesh
}

/** 固定种子的随机数，同一局每次载入的场景完全一致。 */
export function mulberry(seed: number) {
  let a = seed >>> 0
  return () => {
    a = (a + 0x6d2b79f5) >>> 0
    let t = a
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}
