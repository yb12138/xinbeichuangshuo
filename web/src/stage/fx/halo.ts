import * as THREE from 'three'
import type { StageClock } from '../core/clock'
import { outBack, pulse } from '../core/ease'
import { NOISE } from '../core/glsl'
import type { Ambience } from '../scene/ambience'

const MAX = 16
const RADIUS = 1.06
const CENTER_Y = 1.72

const VERT = /* glsl */ `
attribute vec4 aState; varying vec2 vUv; varying vec4 vState; varying vec3 vW, vN; uniform float uShake, uTime;
void main() {
  vUv = uv; vState = aState; mat4 m = modelMatrix * instanceMatrix; vN = normalize(mat3(m) * normal);
  vec3 p = position; p.xy += vec2(sin(uTime * 61. + aState.w * 40.), cos(uTime * 53. + aState.w * 23.)) * uShake * .05;
  vec4 w = m * vec4(p, 1.); vW = w.xyz; gl_Position = projectionMatrix * viewMatrix * w;
}
`
const FRAG = /* glsl */ `
varying vec2 vUv; varying vec4 vState; varying vec3 vW, vN; uniform sampler2D uMap; uniform vec3 uCamp; uniform float uTime, uDim, uStrain, uOpacity, uGlass;
${NOISE}
void main() {
  // x 填充 0..1，y 刚被砸中的亮度，z 是否超出上限，w 随机
  float fill = vState.x, hot = vState.y, over = vState.z;
  if (fill <= 0. && vState.w < 0.) discard;
  vec2 e = min(vUv, 1. - vUv) * vec2(.75, 1.); float edge = min(e.x, e.y);
  if (length(max(vec2(.05) - e, 0.)) > .05) discard;
  float lead = 1. - smoothstep(.028, .042, edge);
  vec3 warn = vec3(1., .16, .12);
  vec3 tint = mix(uCamp, warn, max(over, uStrain * (.55 + .45 * sin(uTime * 7.))));
  vec3 v = normalize(cameraPosition - vW); float sheen = pow(max(0., sin(vUv.x * 2. + vUv.y * 3. + vW.x * 2. - uTime * .7)), 30.);
  vec3 art = texture2D(uMap, vUv).rgb;
  vec3 full = art * (.95 + uGlass * .4) + tint * (.05 + smoothstep(.22, 0., edge) * .3) + vec3(.8, .9, 1.) * sheen * .22;
  // 空槽只剩铅框，透出后面的窗光：一眼看出还能装几张。
  vec3 c = full * fill; float a = mix(.0, .96, fill);
  c = mix(c, mix(vec3(.02, .025, .05), tint * 1.15, .55 + .45 * fill), lead); a = max(a, lead * mix(.62, 1., fill));
  c += mix(tint, vec3(1.), .5) * hot * 2.4 * (.35 + lead);
  gl_FragColor = vec4(c * (1. - uDim * .6), a * uOpacity);
}
`

/**
 * 角色背后的牌圈：格数等于手牌上限，填满的格数等于手牌数。
 * 挨打就是牌一张张砸进来，塞爆时多出来的几张在两端发红。
 */
export class Halo {
  readonly group = new THREE.Group()
  private mesh: THREE.InstancedMesh<THREE.PlaneGeometry, THREE.ShaderMaterial>
  private state: THREE.InstancedBufferAttribute
  private clock: StageClock
  private hot = new Float32Array(MAX)
  private fill = new Float32Array(MAX)
  limit = 6
  count = 0
  private jolt = 0

  constructor(clock: StageClock, ambience: Ambience, back: THREE.Texture) {
    this.clock = clock
    const geometry = new THREE.PlaneGeometry(0.3, 0.4)
    this.state = new THREE.InstancedBufferAttribute(new Float32Array(MAX * 4), 4).setUsage(THREE.DynamicDrawUsage)
    geometry.setAttribute('aState', this.state)
    this.mesh = new THREE.InstancedMesh(geometry, new THREE.ShaderMaterial({
      vertexShader: VERT, fragmentShader: FRAG, side: THREE.DoubleSide, transparent: true, depthWrite: false,
      uniforms: {
        uMap: { value: back }, uTime: ambience.uniforms.uTime, uDim: { value: 0 }, uShake: { value: 0 }, uStrain: { value: 0 },
        uCamp: { value: new THREE.Color('#2c7dff') }, uOpacity: { value: 1 }, uGlass: { value: 0 },
      },
    }), MAX)
    this.mesh.frustumCulled = false
    this.group.add(this.mesh)
    this.group.position.set(0, 0, -0.16)
    this.layout()
  }

  get uniforms() {
    return this.mesh.material.uniforms
  }

  set renderOrder(order: number) {
    this.mesh.renderOrder = order
  }

  private get slots() {
    return Math.min(MAX, Math.max(this.limit, this.count, 1))
  }

  private place(i: number, slots: number, target = new THREE.Vector3()) {
    const step = Math.min(0.33, 2.7 / Math.max(slots, 1))
    const a = (i - (slots - 1) / 2) * step
    return { angle: a, position: target.set(Math.sin(a) * RADIUS, CENTER_Y + Math.cos(a) * RADIUS, 0) }
  }

  private layout() {
    const m = new THREE.Matrix4(), q = new THREE.Quaternion(), s = new THREE.Vector3(), axis = new THREE.Vector3(0, 0, 1), p = new THREE.Vector3()
    const slots = this.slots
    for (let i = 0; i < MAX; i++) {
      const { angle, position } = this.place(i, slots, p)
      const k = i < slots ? 1 + this.hot[i]! * 0.35 : 0
      this.mesh.setMatrixAt(i, m.compose(position, q.setFromAxisAngle(axis, -angle), s.set(k, k, k)))
      this.state.setXYZW(i, i < slots ? this.fill[i]! : 0, this.hot[i]!, i >= this.limit ? 1 : 0, i < slots ? (i * 0.37) % 1 : -1)
    }
    this.mesh.instanceMatrix.needsUpdate = true
    this.state.needsUpdate = true
  }

  /** 直接同步到某个状态，不带动画。 */
  sync(count: number, limit: number) {
    this.count = Math.max(0, Math.min(MAX, count))
    this.limit = Math.max(0, Math.min(MAX, limit))
    for (let i = 0; i < MAX; i++) this.fill[i] = i < this.count ? 1 : 0
    this.layout()
  }

  /** 第 index 格相对角色脚底的位置。 */
  slot(index: number) {
    return this.place(Math.min(index, MAX - 1), Math.max(this.slots, index + 1)).position.clone().add(this.group.position)
  }

  /** 一张牌砸进下一个空格。 */
  slam() {
    if (this.count >= MAX) return
    const i = this.count
    this.count = i + 1
    this.fill[i] = 1
    this.jolt = 1
    void this.clock.tween(0.32, t => { this.hot[i] = 1 - t; this.layout() })
  }

  /** 从最末一格取走一张，返回它的位置。 */
  pull() {
    if (this.count <= 0) return this.slot(0)
    const at = this.slot(this.count - 1)
    this.count -= 1
    this.fill[this.count] = 0
    this.layout()
    return at
  }

  /** 上限变化时重新排布。 */
  setLimit(limit: number) {
    if (limit === this.limit) return
    this.limit = Math.max(0, Math.min(MAX, limit))
    this.layout()
    void this.clock.tween(0.4, t => this.group.scale.setScalar(1 + 0.12 * pulse(outBack(t))))
  }

  get overflowing() {
    return this.count > this.limit
  }

  update(dt: number) {
    this.jolt = Math.max(0, this.jolt - dt * 5)
    const u = this.uniforms
    u.uShake!.value = this.jolt + (this.overflowing ? 0.35 : 0)
    const strain = this.limit > 0 && this.count >= this.limit && !this.overflowing ? 0.35 : 0
    u.uStrain!.value += (strain - (u.uStrain!.value as number)) * Math.min(1, dt * 5)
  }

  dispose() {
    this.mesh.geometry.dispose()
    this.mesh.material.dispose()
    this.mesh.dispose()
  }
}
