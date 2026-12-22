import * as THREE from 'three'
import type { StageClock } from '../core/clock'
import { elementLight } from '../core/glsl'
import type { Ambience } from '../scene/ambience'

/** 碎片轮廓。元素先靠形状分辨，所以每个元素有自己的一种。 */
export const SHARD_SHAPES = { glass: 0, flame: 1, wave: 2, block: 3, leaf: 4, bolt: 5, ray: 6, void: 7, feather: 8, dust: 9 } as const
export type ShardShape = keyof typeof SHARD_SHAPES

export const ELEMENT_SHAPE: Record<string, ShardShape> = {
  Fire: 'flame', Water: 'wave', Earth: 'block', Wind: 'leaf', Thunder: 'bolt', Light: 'ray', Dark: 'void',
}
export const elementShape = (element?: string): ShardShape => (element && ELEMENT_SHAPE[element]) || 'glass'

const VERT = /* glsl */ `
attribute vec3 aOrigin, aVelocity, aColor; attribute vec4 aLife, aForm;
varying vec2 vUv; varying vec3 vColor; varying float vShape, vGlow, vAge, vSeed; varying float vFacet;
uniform float uTime;
mat3 spin(vec3 a, float r) { float c = cos(r), s = sin(r), k = 1. - c; return mat3(c + a.x * a.x * k, a.y * a.x * k + a.z * s, a.z * a.x * k - a.y * s, a.x * a.y * k - a.z * s, c + a.y * a.y * k, a.z * a.y * k + a.x * s, a.x * a.z * k + a.y * s, a.y * a.z * k - a.x * s, c + a.z * a.z * k); }
void main() {
  float t = uTime - aLife.x; float life = aLife.y; vAge = t / life; vSeed = aLife.w; vUv = position.xy + .5;
  if (t < 0. || t > life) { gl_Position = vec4(2., 2., 2., 1.); return; }
  float drag = aForm.y; float k = drag > .01 ? (1. - exp(-drag * t)) / drag : t;
  vec3 p = aOrigin + aVelocity * k; p.y -= .5 * aForm.x * t * t;
  // 落到地面就停住，躺在玻璃砖上反光。
  float resting = step(p.y, .035) * step(.01, aForm.x); p.y = max(p.y, .035);
  vec3 axis = normalize(vec3(fract(vSeed * 7.13) - .5, fract(vSeed * 3.71) - .5, fract(vSeed * 11.9) - .5) + .001);
  float shape = aForm.z; float turn = t * mix(5., 13., fract(vSeed * 5.3)) * exp(-drag * .4 * t);
  float size = aLife.z * (1. - smoothstep(.62, 1., vAge)) * smoothstep(0., .04, vAge + .02);
  vec3 local = vec3(position.xy, 0.) * size;
  vec3 world;
  if (shape > 5.5 && shape < 6.5 || shape > 8.5) {
    // 光芒与尘埃始终正对镜头；光芒沿飞行方向拉长。
    vec3 right = vec3(viewMatrix[0][0], viewMatrix[1][0], viewMatrix[2][0]), up = vec3(viewMatrix[0][1], viewMatrix[1][1], viewMatrix[2][1]);
    if (shape < 7.) { vec3 dir = normalize(aVelocity); vec3 side = normalize(cross(dir, normalize(cameraPosition - p))); world = p + dir * local.y * 3.2 + side * local.x * .22; }
    else world = p + right * local.x + up * local.y;
    vFacet = 1.;
  } else {
    mat3 r = spin(axis, turn + vSeed * 6.28);
    if (resting > .5) r = spin(vec3(1., 0., 0.), -1.5708);
    vec3 n = r * vec3(0., 0., 1.); vec3 eye = normalize(cameraPosition - p);
    vFacet = pow(abs(dot(reflect(-eye, n), normalize(vec3(.35, .75, .55)))), 5.) * 1.7 + abs(dot(n, eye)) * .5 + .22;
    world = p + r * local;
  }
  vColor = aColor; vShape = shape; vGlow = aForm.w;
  gl_Position = projectionMatrix * viewMatrix * vec4(world, 1.);
}
`

const FRAG = /* glsl */ `
varying vec2 vUv; varying vec3 vColor; varying float vShape, vGlow, vAge, vSeed, vFacet;
float seg(vec2 p, vec2 a, vec2 b) { vec2 d = b - a; return length(p - a - d * clamp(dot(p - a, d) / dot(d, d), 0., 1.)); }
void main() {
  vec2 p = vUv - .5; float d; float s = vShape; float a1 = fract(vSeed * 13.7), a2 = fract(vSeed * 29.3);
  if (s < .5) { vec2 q = p; float l = max(dot(q, normalize(vec2(1., .35 + a1))), max(dot(q, normalize(vec2(-1., .5 - a2))), dot(q, normalize(vec2(a1 - .5, -1.))))); d = .2 - l; }
  else if (s < 1.5) { float w = .19 * sqrt(max(p.y + .5, 0.)) * pow(max(.5 - p.y, 0.), .75) * 2.4; d = w - abs(p.x + sin(p.y * 7. + vSeed * 9.) * .06); }
  else if (s < 2.5) { float r = length(p - vec2(0., -.18)); d = .075 * smoothstep(.46, .1, abs(p.x)) + .012 - abs(r - .42); d = p.y < -.05 ? -1. : d; }
  else if (s < 3.5) { d = .3 - max(abs(p.x) * (1. + a1 * .5), abs(p.y)); }
  else if (s < 4.5) { float w = .12 * (1. - 4. * p.y * p.y); d = w - abs(p.x + .1 * cos(p.y * 3.1)); }
  else if (s < 5.5) { d = .05 - min(seg(p, vec2(-.12, .46), vec2(.1, .1)), min(seg(p, vec2(.1, .1), vec2(-.1, -.04)), seg(p, vec2(-.1, -.04), vec2(.12, -.46)))); }
  else if (s < 6.5) { d = .3 * (1. - abs(p.y) * 2.) - abs(p.x) * .6; }
  else if (s < 7.5) { d = .07 - abs(length(p) - .32); }
  else if (s < 8.5) { float w = .15 * pow(max(1. - pow(p.y * 2., 2.), 0.), .6); float barb = abs(fract((p.y + abs(p.x) * .7) * 9.) - .5) * .05; d = w - abs(p.x) - barb; }
  else { d = .5 - length(p); }
  float soft = fwidth(d) + .002; float alpha = smoothstep(0., soft, d);
  if (alpha < .01) discard;
  // 边上一圈铅条，中间是玻璃。
  float lead = s > 8.5 || s > 5.5 && s < 6.5 ? 0. : 1. - smoothstep(.012, .045, d);
  vec3 c = mix(vColor * vFacet, vColor * .06, lead * .75);
  c += vColor * vGlow * (1. - vAge);
  float fade = 1. - smoothstep(.7, 1., vAge);
  if (s > 8.5) { alpha = pow(smoothstep(0., .5, d), 2.); c = vColor * (1. + vGlow); }
  float body = s > 8.5 || s > 5.5 && s < 6.5 ? 0. : .85;
  gl_FragColor = vec4(c * alpha * fade, alpha * fade * body);
}
`

export interface BurstOptions {
  at: THREE.Vector3
  count: number
  /** 主方向；不给就朝四面八方。 */
  dir?: THREE.Vector3
  /** 0 完全沿主方向，1 任意方向 */
  spread?: number
  speed?: number
  /** 速度的随机幅度 0..1 */
  jitter?: number
  size?: number
  life?: number
  gravity?: number
  drag?: number
  glow?: number
  shape?: ShardShape
  /** 颜色池；默认按元素取。 */
  colors?: THREE.ColorRepresentation[]
  element?: string
  /** 起点散布的范围 */
  box?: [number, number, number]
  /** 在多少秒内陆续飞出 */
  over?: number
  delay?: number
}

const scratch = new THREE.Vector3()

/** 全场共用的碎片池。位置全部在显卡里按出生时间计算，触发一次只写一小段缓冲。 */
export class ShardPool {
  readonly mesh: THREE.InstancedMesh<THREE.PlaneGeometry, THREE.ShaderMaterial>
  private capacity: number
  private head = 0
  private origin: THREE.InstancedBufferAttribute
  private velocity: THREE.InstancedBufferAttribute
  private color: THREE.InstancedBufferAttribute
  private life: THREE.InstancedBufferAttribute
  private form: THREE.InstancedBufferAttribute
  private clock: StageClock
  density = 1

  constructor(clock: StageClock, ambience: Ambience, capacity = 3000) {
    this.clock = clock
    this.capacity = capacity
    const geometry = new THREE.PlaneGeometry(1, 1)
    const attribute = (name: string, size: number) => {
      const a = new THREE.InstancedBufferAttribute(new Float32Array(capacity * size), size).setUsage(THREE.DynamicDrawUsage)
      geometry.setAttribute(name, a)
      return a
    }
    this.origin = attribute('aOrigin', 3)
    this.velocity = attribute('aVelocity', 3)
    this.color = attribute('aColor', 3)
    this.life = attribute('aLife', 4)
    this.form = attribute('aForm', 4)
    for (let i = 0; i < capacity; i++) this.life.setXYZW(i, -100, 0.01, 0, 0)
    this.mesh = new THREE.InstancedMesh(geometry, new THREE.ShaderMaterial({
      vertexShader: VERT, fragmentShader: FRAG, side: THREE.DoubleSide, transparent: true, depthWrite: false,
      blending: THREE.CustomBlending, blendSrc: THREE.OneFactor, blendDst: THREE.OneMinusSrcAlphaFactor,
      uniforms: { uTime: ambience.uniforms.uTime },
    }), capacity)
    this.mesh.frustumCulled = false
    this.mesh.renderOrder = 44
    this.mesh.userData.noReflect = true
  }

  burst(options: BurstOptions) {
    if (this.clock.isSkipping) return
    const { at, dir, spread = dir ? 0.45 : 1, speed = 4, jitter = 0.55, size = 0.16, life = 1, gravity = 5, drag = 1.6, glow = 0.9, over = 0, delay = 0, box } = options
    const count = Math.max(1, Math.round(options.count * this.density))
    const shape = SHARD_SHAPES[options.shape ?? elementShape(options.element)]
    const palette = (options.colors ?? elementLight(options.element).slice(0, 2)).map(c => new THREE.Color(c))
    const axis = dir ? scratch.copy(dir).normalize().clone() : null
    const start = this.head
    for (let n = 0; n < count; n++) {
      const i = this.head
      this.head = (this.head + 1) % this.capacity
      const r = Math.random
      const v = new THREE.Vector3(r() - 0.5, r() - 0.5, r() - 0.5).normalize()
      if (axis) v.multiplyScalar(spread).add(axis).normalize()
      v.multiplyScalar(speed * (1 - jitter * r()))
      this.origin.setXYZ(i, at.x + (box ? (r() - 0.5) * box[0] : 0), at.y + (box ? (r() - 0.5) * box[1] : 0), at.z + (box ? (r() - 0.5) * box[2] : 0))
      this.velocity.setXYZ(i, v.x, v.y, v.z)
      const c = palette[Math.floor(r() * palette.length)]!, k = 0.75 + r() * 0.6
      this.color.setXYZ(i, c.r * k, c.g * k, c.b * k)
      this.life.setXYZW(i, this.clock.time + delay + over * (n / count), life * (0.6 + 0.4 * r()), size * (0.5 + 0.9 * r()), r())
      this.form.setXYZW(i, gravity, drag, shape, glow)
    }
    const wrapped = this.head <= start && count > 0
    for (const a of [this.origin, this.velocity, this.color, this.life, this.form]) {
      if (wrapped) a.addUpdateRange(0, this.capacity * a.itemSize)
      else a.addUpdateRange(start * a.itemSize, (this.head - start) * a.itemSize)
      a.needsUpdate = true
    }
  }
}
