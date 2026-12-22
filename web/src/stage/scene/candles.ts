import * as THREE from 'three'
import type { StageClock } from '../core/clock'
import { outBack, outQuad } from '../core/ease'
import { NOISE } from '../core/glsl'
import type { Ambience } from './ambience'
import { CANDLES_PER_CAMP, SIDES, candlePosition, type Side } from './layout'

const WAX_VERT = /* glsl */ `
attribute float aLit; varying float vLit; varying vec3 vN; varying float vH; varying vec3 vW;
void main() { vLit = aLit; vN = normalize(mat3(modelMatrix) * mat3(instanceMatrix) * normal); vH = position.y; vec4 w = modelMatrix * instanceMatrix * vec4(position, 1.); vW = w.xyz; gl_Position = projectionMatrix * viewMatrix * w; }
`
const WAX_FRAG = /* glsl */ `
varying float vLit; varying vec3 vN; varying float vH; varying vec3 vW; uniform float uDim; uniform vec3 uLeftGlow, uRightGlow;
void main() {
  float top = smoothstep(.15, 1., vH);
  float side = .5 + .5 * dot(normalize(vN), normalize(vec3(-sign(vW.x) * .7, .2, .7)));
  vec3 wax = vec3(.36, .34, .4) * (.16 + side * .22) + mix(uLeftGlow, uRightGlow, step(0., vW.x)) * .03;
  wax += vec3(1., .5, .16) * (pow(top, 2.4) * 1.15 + .1) * vLit;
  gl_FragColor = vec4(wax * (1. - uDim * .55), 1.);
}
`
const FLAME_VERT = /* glsl */ `
attribute float aLit; attribute float aSeed; varying vec2 vUv; varying float vLit; varying float vSeed; uniform float uScale;
void main() {
  vUv = uv; vLit = aLit; vSeed = aSeed;
  vec4 c = viewMatrix * modelMatrix * instanceMatrix * vec4(0., 0., 0., 1.);
  c.xy += position.xy * uScale * (.55 + .45 * aLit);
  gl_Position = projectionMatrix * c;
}
`
const FLAME_FRAG = /* glsl */ `
varying vec2 vUv; varying float vLit; varying float vSeed; uniform float uTime, uDim;
${NOISE}
void main() {
  if (vLit < .01) discard;
  vec2 p = (vUv - vec2(.5, .3)) * vec2(3.4, 3.4);
  float t = uTime * 2.3 + vSeed * 20.;
  float lean = (vnoise(vec2(t * .8, vSeed * 9.)) - .5) * .55 + (vnoise(vec2(t * 2.7, vSeed)) - .5) * .25;
  p.x -= lean * max(p.y + .35, 0.) * .9;
  float tall = .92 + .22 * vnoise(vec2(t * 1.6, 4.));
  float y = (p.y + .42) / (1.55 * tall);
  float width = .36 * sqrt(max(y, 0.)) * pow(max(1. - y, 0.), .8) * 1.9;
  float d = width - abs(p.x);
  float body = smoothstep(0., .07, d) * step(0., y) * step(y, 1.);
  float core = smoothstep(.06, .26, d) * smoothstep(.95, .2, y);
  vec3 c = mix(vec3(1.8, .5, .06), vec3(3.2, 1.9, .7), core) * body;
  c += vec3(.12, .3, 1.) * smoothstep(.22, .0, y) * body * .8;
  float glow = exp(-dot(p - vec2(0., .1), p - vec2(0., .1)) * 1.15);
  c += vec3(1., .42, .1) * glow * .34;
  float edge = smoothstep(.5, .36, length(vUv - .5));
  gl_FragColor = vec4(c * vLit * edge * (1. - uDim * .45), 1.);
}
`
const POOL_FRAG = /* glsl */ `
varying vec2 vUv; varying float vLit; varying float vSeed; uniform float uTime, uDim;
void main() {
  float d = length(vUv - .5) * 2.;
  float f = .93 + .07 * sin(uTime * 8. + vSeed * 40.);
  gl_FragColor = vec4(vec3(1., .45, .13) * pow(max(1. - d, 0.), 2.4) * .2 * vLit * f * (1. - uDim * .7), 1.);
}
`
const POOL_VERT = /* glsl */ `
attribute float aLit; attribute float aSeed; varying vec2 vUv; varying float vLit; varying float vSeed;
void main() { vUv = uv; vLit = aLit; vSeed = aSeed; gl_Position = projectionMatrix * viewMatrix * modelMatrix * instanceMatrix * vec4(position, 1.); }
`

/** 每队十五支烛。烛火就是士气，从最后一排开始熄灭，最前排留到最后。 */
export class Candles {
  readonly group = new THREE.Group()
  private lit = new Float32Array(CANDLES_PER_CAMP * 2)
  private attributes: THREE.InstancedBufferAttribute[] = []
  private tips: THREE.Vector3[] = []
  private count: Record<Side, number> = { left: 0, right: 0 }
  private flame: THREE.ShaderMaterial

  constructor(ambience: Ambience) {
    const n = CANDLES_PER_CAMP * 2
    const seeds = new Float32Array(n)
    const matrix = new THREE.Matrix4(), q = new THREE.Quaternion(), s = new THREE.Vector3()
    const waxGeo = new THREE.CylinderGeometry(0.045, 0.052, 1, 9, 1).translate(0, 0.5, 0)
    const flameGeo = new THREE.PlaneGeometry(1, 1)
    const poolGeo = new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2)
    const { uTime, uDim, uLeftGlow, uRightGlow } = ambience.uniforms
    const wax = new THREE.ShaderMaterial({ vertexShader: WAX_VERT, fragmentShader: WAX_FRAG, uniforms: { uDim, uLeftGlow, uRightGlow } })
    this.flame = new THREE.ShaderMaterial({ vertexShader: FLAME_VERT, fragmentShader: FLAME_FRAG, uniforms: { uTime, uDim, uScale: { value: 0.5 } }, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false })
    const pool = new THREE.ShaderMaterial({ vertexShader: POOL_VERT, fragmentShader: POOL_FRAG, uniforms: { uTime, uDim }, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false })
    const meshes = {
      wax: new THREE.InstancedMesh(waxGeo, wax, n),
      flame: new THREE.InstancedMesh(flameGeo, this.flame, n),
      pool: new THREE.InstancedMesh(poolGeo, pool, n),
    }
    for (const side of SIDES) for (let i = 0; i < CANDLES_PER_CAMP; i++) {
      const id = this.id(side, i)
      const { position, height } = candlePosition(side, i)
      seeds[id] = (id * 0.618) % 1
      meshes.wax.setMatrixAt(id, matrix.compose(position, q, s.set(1, height, 1)))
      const tip = position.clone().setY(position.y + height + 0.1)
      this.tips[id] = tip
      meshes.flame.setMatrixAt(id, matrix.makeTranslation(tip.x, tip.y, tip.z))
      meshes.pool.setMatrixAt(id, matrix.compose(position.clone().setY(0.02 + (id % 7) * 0.0006).setZ(position.z + 0.7), q, s.set(2.2, 1, 2.2)))
    }
    for (const mesh of Object.values(meshes)) {
      const attribute = new THREE.InstancedBufferAttribute(this.lit, 1)
      mesh.geometry.setAttribute('aLit', attribute)
      mesh.geometry.setAttribute('aSeed', new THREE.InstancedBufferAttribute(seeds, 1))
      this.attributes.push(attribute)
      mesh.frustumCulled = false
      this.group.add(mesh)
    }
    meshes.flame.renderOrder = 8
    meshes.pool.renderOrder = -7
    meshes.pool.userData.floorOnly = true
  }

  private id(side: Side, index: number) {
    return (side === 'left' ? 0 : CANDLES_PER_CAMP) + index
  }

  private set(id: number, value: number) {
    this.lit[id] = value
    for (const a of this.attributes) a.needsUpdate = true
  }

  value(side: Side) {
    return this.count[side]
  }

  /** 该侧烛光总量 0..1，驱动半边场景的暖光。 */
  brightness(side: Side) {
    let sum = 0
    for (let i = 0; i < CANDLES_PER_CAMP; i++) sum += this.lit[this.id(side, i)]!
    return sum / CANDLES_PER_CAMP
  }

  tip(side: Side, index: number) {
    return this.tips[this.id(side, Math.max(0, Math.min(CANDLES_PER_CAMP - 1, index)))]!
  }

  sync(side: Side, morale: number) {
    const n = Math.max(0, Math.min(CANDLES_PER_CAMP, morale))
    this.count[side] = n
    for (let i = 0; i < CANDLES_PER_CAMP; i++) this.set(this.id(side, i), i < n ? 1 : 0)
  }

  /** 熄灭下一支，返回它的位置，供烟与碎片使用。 */
  snuff(clock: StageClock, side: Side): THREE.Vector3 | null {
    const n = this.count[side]
    if (n <= 0) return null
    const index = n - 1, id = this.id(side, index)
    this.count[side] = index
    void clock.tween(0.22, t => this.set(id, 1 - t), outQuad)
    return this.tip(side, index)
  }

  relight(clock: StageClock, side: Side): THREE.Vector3 | null {
    const n = this.count[side]
    if (n >= CANDLES_PER_CAMP) return null
    const id = this.id(side, n)
    this.count[side] = n + 1
    void clock.tween(0.5, t => this.set(id, t), outBack)
    return this.tip(side, n)
  }
}
