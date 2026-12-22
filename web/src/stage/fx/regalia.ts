import * as THREE from 'three'
import type { Assets } from '../core/assets'
import { placeholder } from '../core/assets'
import type { StageClock } from '../core/clock'
import { inQuad, outBack, outCubic, outQuad } from '../core/ease'
import { COLOR, NOISE, SHARDS, elementLight } from '../core/glsl'
import type { Hero } from '../actors/hero'
import type { Ambience } from '../scene/ambience'
import { Halo } from './halo'
import type { ShardPool } from './shards'
import { FEATHER_FRAG } from './strokes'

const PLAIN_VERT = /* glsl */ `
varying vec2 vUv; varying vec3 vW;
void main() { vUv = uv; vec4 w = modelMatrix * vec4(position, 1.); vW = w.xyz; gl_Position = projectionMatrix * viewMatrix * w; }
`

const FEATHER_VERT = /* glsl */ `
varying vec2 vUv;
void main() { vUv = uv; gl_Position = projectionMatrix * viewMatrix * modelMatrix * instanceMatrix * vec4(position, 1.); }
`
const WARD_FRAG = /* glsl */ `
varying vec2 vUv; varying vec3 vW; uniform sampler2D uArt; uniform vec3 uCamp; uniform float uBuild, uHit, uBreak, uTime, uDim;
${NOISE}
${SHARDS}
${COLOR}
void main() {
  Pane p = pane(vUv * vec2(6.5, 9.)); vec2 e = min(vUv, 1. - vUv) * vec2(.75, 1.); float edge = min(e.x, e.y);
  float order = distance(vUv, vec2(.5)) * .9 + p.id * .3; if (order > uBuild * 1.3 || p.id < uBreak * 1.1) discard;
  vec3 art = texture2D(uArt, vUv).rgb; float l = luma(art); float key = smoothstep(.1, .5, l);
  float glint = pow(max(0., sin((vUv.x + vUv.y * .7) * 5. - uTime * .9 + p.id * .6)), 26.);
  vec3 c = art * (.55 + key * .75) + vec3(.35, .6, 1.) * (.05 + glint * .7) + uCamp * .03;
  float lead = max(1. - smoothstep(.012, .03, p.edge * .5), 1. - smoothstep(.008, .02, edge));
  c = mix(c, vec3(.02, .03, .06) + vec3(.5, .75, 1.) * .12, lead * .8);
  c += vec3(.7, .88, 1.3) * (uHit * 2.4 + smoothstep(.12, 0., uBuild * 1.3 - order) * 1.4 * step(uBuild, .999));
  float a = mix(.2, .74, key); a = max(a, lead * .7); a = max(a, uHit * .8);
  gl_FragColor = vec4(c * (1. - uDim * .5) * a, a * .9);
}
`

const MIST_FRAG = /* glsl */ `
varying vec2 vUv; uniform float uTime, uAmount, uFlat, uSeed;
${NOISE}
void main() {
  vec2 p = vUv - .5; float r = length(p * vec2(1., mix(1.25, 1., uFlat))) * 2.; if (r > 1.) discard;
  vec2 q = p * vec2(3.4, 3.); q.y -= uTime * mix(.22, .0, uFlat); q.x += uTime * .1;
  float n = fbm(q + uSeed + fbm(q * 1.7 - uTime * .16) * 1.5); float body = smoothstep(.34, .74, n) * pow(1. - r, 1.1);
  body *= mix(smoothstep(.5, -.28, p.y), 1., uFlat);
  float bands = floor(n * 6.) / 6.;
  vec3 c = mix(vec3(.05, .012, .1), vec3(.24, .72, .12), smoothstep(.35, .8, bands)); c = mix(c, vec3(.75, 1.2, .3), smoothstep(.72, .86, n));
  float a = body * uAmount * .78; gl_FragColor = vec4(c * a * 1.15, a * .6);
}
`

const CHAIN_VERT = /* glsl */ `
varying vec3 vN, vW; varying float vZ; uniform float uSqueeze;
void main() { vec4 local = instanceMatrix * vec4(position, 1.); vZ = local.z; local.xz *= 1. - uSqueeze * .42; vN = normalize(mat3(modelMatrix) * mat3(instanceMatrix) * normal); vec4 w = modelMatrix * local; vW = w.xyz; gl_Position = projectionMatrix * viewMatrix * w; }
`
const CHAIN_FRAG = /* glsl */ `
varying vec3 vN, vW; varying float vZ; uniform vec3 uCore, uMain; uniform float uHalf, uGlow, uOpacity, uTime;
void main() {
  if (vZ * uHalf < 0.) discard;
  vec3 v = normalize(cameraPosition - vW); vec3 n = normalize(vN); float f = 1. - abs(dot(n, v));
  float key = step(.35, dot(n, normalize(vec3(.3, .7, .6))));
  float pulse = .5 + .5 * sin(uTime * 2.6 + vW.y * 5. + vW.x * 7.);
  vec3 c = mix(uMain * .22, uMain * .75, key) + uCore * pow(f, 2.2) * .7 + uMain * (uGlow * 2.6 + pulse * .22);
  gl_FragColor = vec4(c * uOpacity, uOpacity);
}
`

const MAX_FEATHERS = 10
const LINKS = 26

interface Chain { element: string; front: THREE.InstancedMesh; back: THREE.InstancedMesh; material: THREE.ShaderMaterial[]; spin: number }

/** 挂在角色身上、随人移动的持续物：牌圈、金羽、圣盾、毒雾、锁链、虚弱。 */
export class Regalia {
  readonly halo: Halo
  readonly group = new THREE.Group()
  private hero: Hero
  private clock: StageClock
  private ambience: Ambience
  private assets: Assets
  private shards: ShardPool
  private feathers: THREE.InstancedMesh<THREE.PlaneGeometry, THREE.ShaderMaterial>
  private featherCount = 0
  private featherScale = new Float32Array(MAX_FEATHERS)
  private ward: THREE.Mesh<THREE.PlaneGeometry, THREE.ShaderMaterial> | null = null
  private mist: THREE.Mesh<THREE.PlaneGeometry, THREE.ShaderMaterial>[] = []
  private chains = new Map<string, Chain>()
  private wilted = false
  private wiltTimer = 0

  constructor(deps: { hero: Hero; clock: StageClock; ambience: Ambience; assets: Assets; shards: ShardPool; back: THREE.Texture }) {
    this.hero = deps.hero
    this.clock = deps.clock
    this.ambience = deps.ambience
    this.assets = deps.assets
    this.shards = deps.shards
    this.halo = new Halo(deps.clock, deps.ambience, deps.back)
    const geometry = new THREE.PlaneGeometry(0.2, 0.46)
    this.feathers = new THREE.InstancedMesh(geometry, new THREE.ShaderMaterial({
      vertexShader: FEATHER_VERT, fragmentShader: FEATHER_FRAG, side: THREE.DoubleSide, transparent: true, depthWrite: false,
      uniforms: { uTime: deps.ambience.uniforms.uTime, uDim: { value: 0 }, uSeed: { value: 0 } },
    }), MAX_FEATHERS)
    this.feathers.frustumCulled = false
    this.group.add(this.halo.group, this.feathers)
  }

  // ── 金羽 ───────────────────────────────

  syncFeathers(count: number) {
    this.featherCount = Math.max(0, Math.min(MAX_FEATHERS, count))
    for (let i = 0; i < MAX_FEATHERS; i++) this.featherScale[i] = i < this.featherCount ? 1 : 0
  }

  get feathersHeld() {
    return this.featherCount
  }

  private featherAt(i: number, count: number, target = new THREE.Vector3()) {
    const a = this.ambience.uniforms.uTime.value * 0.55 + i / Math.max(1, count) * Math.PI * 2
    return target.set(Math.cos(a) * 0.86, 1.08 + Math.sin(a * 2 + i) * 0.1 + (i % 2) * 0.22, Math.sin(a) * 0.5)
  }

  gainFeather(): THREE.Vector3 {
    const i = Math.min(this.featherCount, MAX_FEATHERS - 1)
    this.featherCount = Math.min(MAX_FEATHERS, this.featherCount + 1)
    void this.clock.tween(0.4, t => { this.featherScale[i] = t }, outBack)
    return this.featherAt(i, this.featherCount).add(this.hero.group.position)
  }

  /** 消耗一片，返回它离开时的位置，由调用方让它飞去接牌。 */
  spendFeather(): THREE.Vector3 {
    const i = Math.max(0, this.featherCount - 1)
    const at = this.featherAt(i, Math.max(1, this.featherCount)).add(this.hero.group.position)
    this.featherCount = Math.max(0, this.featherCount - 1)
    this.featherScale[i] = 0
    return at
  }

  // ── 圣盾 ───────────────────────────────

  get warded() {
    return !!this.ward
  }

  private wardPosition() {
    return new THREE.Vector3(this.hero.facing * 0.74, 1.16, 0.34)
  }

  async raiseWard(animate = true) {
    if (this.ward) return
    const mesh = new THREE.Mesh(new THREE.PlaneGeometry(1.32, 1.76), new THREE.ShaderMaterial({
      vertexShader: PLAIN_VERT, fragmentShader: WARD_FRAG, side: THREE.DoubleSide, transparent: true, depthWrite: false,
      blending: THREE.CustomBlending, blendSrc: THREE.OneFactor, blendDst: THREE.OneMinusSrcAlphaFactor,
      uniforms: {
        uArt: { value: placeholder() }, uCamp: this.halo.uniforms.uCamp!, uBuild: { value: animate ? 0 : 1 }, uHit: { value: 0 }, uBreak: { value: 0 },
        uTime: this.ambience.uniforms.uTime, uDim: { value: 0 },
      },
    }))
    this.ward = mesh
    mesh.position.copy(this.wardPosition())
    mesh.rotation.y = this.hero.facing * 0.42
    this.group.add(mesh)
    const u = mesh.material.uniforms
    u.uArt!.value = await this.assets.texture('cards/shield.webp')
    if (!animate) return
    const at = mesh.getWorldPosition(new THREE.Vector3())
    this.shards.burst({ at, count: 26, speed: 2, size: 0.12, life: 0.6, gravity: 0, drag: 4, colors: ['#dff0ff', '#7fc0ff'], shape: 'glass', box: [1.6, 2, 0.2] })
    await this.clock.tween(0.5, t => { u.uBuild!.value = t }, outCubic)
  }

  /** 被打碎。返回碎裂的位置。 */
  async breakWard(dir?: THREE.Vector3) {
    const mesh = this.ward
    if (!mesh) return
    this.ward = null
    const u = mesh.material.uniforms, at = mesh.getWorldPosition(new THREE.Vector3())
    u.uBuild!.value = 1
    await this.clock.tween(0.07, t => { u.uHit!.value = t }, outQuad)
    this.shards.burst({ at, count: 64, dir, spread: dir ? 0.8 : 1, speed: 5.4, size: 0.24, life: 1.15, gravity: 6.5, colors: ['#e8f5ff', '#8ccaff', '#ffffff', '#ffd98a'], shape: 'glass', box: [1.2, 1.6, 0.1] })
    void this.clock.tween(0.2, t => { u.uBreak!.value = t; u.uHit!.value = 1 - t }).then(() => { this.group.remove(mesh); mesh.geometry.dispose(); mesh.material.dispose() })
  }

  removeWard() {
    if (!this.ward) return
    this.group.remove(this.ward)
    this.ward.geometry.dispose()
    this.ward.material.dispose()
    this.ward = null
  }

  // ── 中毒 ───────────────────────────────

  setPoison(stacks: number) {
    if (stacks > 0 && !this.mist.length) {
      for (const flat of [1, 0]) {
        const mesh = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), new THREE.ShaderMaterial({
          vertexShader: PLAIN_VERT, fragmentShader: MIST_FRAG, transparent: true, depthWrite: false, side: THREE.DoubleSide,
          blending: THREE.CustomBlending, blendSrc: THREE.OneFactor, blendDst: THREE.OneMinusSrcAlphaFactor,
          uniforms: { uTime: this.ambience.uniforms.uTime, uAmount: { value: 0 }, uFlat: { value: flat }, uSeed: { value: Math.random() * 20 } },
        }))
        if (flat) { mesh.rotation.x = -Math.PI / 2; mesh.position.set(0, 0.05, 0.2); mesh.scale.set(2.9, 2.1, 1); mesh.userData.noReflect = true }
        else { mesh.position.set(0, 0.5, 0.36); mesh.scale.set(2.5, 1.35, 1) }
        this.group.add(mesh)
        this.mist.push(mesh)
      }
    }
    const target = Math.min(1.25, stacks > 0 ? 0.72 + stacks * 0.22 : 0)
    for (const mesh of [...this.mist]) {
      const u = mesh.material.uniforms.uAmount!, from = u.value as number
      void this.clock.tween(0.6, t => { u.value = from + (target - from) * t }).then(() => {
        if (target > 0 || (u.value as number) > 0.01) return
        this.group.remove(mesh)
        this.mist = this.mist.filter(m => m !== mesh)
        mesh.geometry.dispose()
        mesh.material.dispose()
      })
    }
  }

  // ── 封印锁链 ───────────────────────────

  /** 每种元素一条锁链，倾角各不相同，几条同时缠着也数得清。 */
  async bindChain(element: string, animate = true) {
    if (this.chains.has(element)) return
    const [core, main] = elementLight(element)
    const link = new THREE.TorusGeometry(0.062, 0.02, 5, 9).scale(1.55, 1, 1)
    const tilt = [0.32, -0.28, 0.12, -0.42, 0.46, 0, -0.14][this.chains.size % 7]!
    const height = 0.92 + (this.chains.size % 4) * 0.25
    const make = (half: number) => {
      const material = new THREE.ShaderMaterial({
        vertexShader: CHAIN_VERT, fragmentShader: CHAIN_FRAG, transparent: true, depthWrite: true,
        uniforms: { uCore: { value: new THREE.Color(core) }, uMain: { value: new THREE.Color(main) }, uHalf: { value: half }, uGlow: { value: 0 }, uOpacity: { value: 1 }, uSqueeze: { value: 0 }, uTime: this.ambience.uniforms.uTime },
      })
      const mesh = new THREE.InstancedMesh(link, material, LINKS)
      mesh.frustumCulled = false
      this.group.add(mesh)
      return mesh
    }
    const chain: Chain = { element, front: make(1), back: make(-1), material: [], spin: Math.random() * 6 }
    chain.material = [chain.front.material as THREE.ShaderMaterial, chain.back.material as THREE.ShaderMaterial]
    this.chains.set(element, chain)
    const lay = (grow: number, radius: number) => {
      const m = new THREE.Matrix4(), q = new THREE.Quaternion(), e = new THREE.Euler(), s = new THREE.Vector3()
      for (let i = 0; i < LINKS; i++) {
        const a = i / LINKS * Math.PI * 2, x = Math.cos(a) * 0.56 * radius, z = Math.sin(a) * 0.38 * radius
        const y = height + Math.sin(a * 1) * tilt * 0.7 + Math.cos(a * 3) * 0.02
        q.setFromEuler(e.set(i % 2 ? Math.PI / 2 : 0, -a + Math.PI / 2, Math.cos(a) * tilt * 0.7, 'YXZ'))
        const k = i / LINKS < grow ? 1 : 0
        m.compose(new THREE.Vector3(x, y, z), q, s.set(k, k, k))
        chain.front.setMatrixAt(i, m)
        chain.back.setMatrixAt(i, m)
      }
      chain.front.instanceMatrix.needsUpdate = chain.back.instanceMatrix.needsUpdate = true
    }
    lay(1, 1)
    if (!animate) return
    await this.clock.tween(0.55, t => { lay(t * 1.02, 1.9 - 0.9 * t); for (const u of chain.material) u.uniforms.uGlow!.value = 1 - t }, outCubic)
  }

  chained(element?: string) {
    return element ? this.chains.has(element) : this.chains.size > 0
  }

  get chainElements() {
    return [...this.chains.keys()]
  }

  /** 触发：先勒紧，再炸开。 */
  async burstChain(element: string) {
    const chain = this.chains.get(element)
    if (!chain) return
    this.chains.delete(element)
    await this.clock.tween(0.26, t => { for (const m of chain.material) { m.uniforms.uSqueeze!.value = t; m.uniforms.uGlow!.value = t * 1.4 } }, inQuad)
    const at = this.hero.anchor('chest')
    this.shards.burst({ at, count: 46, speed: 5, size: 0.17, life: 1, gravity: 6, element, box: [0.7, 0.9, 0.4] })
    this.shards.burst({ at, count: 22, speed: 4.4, size: 0.13, life: 1.1, gravity: 8, shape: 'void', colors: ['#aab4cc', '#5b647e'], box: [0.8, 0.9, 0.4] })
    this.dropChain(chain)
  }

  loosenChain(element: string) {
    const chain = this.chains.get(element)
    if (!chain) return
    this.chains.delete(element)
    void this.clock.tween(0.4, t => { for (const m of chain.material) m.uniforms.uOpacity!.value = 1 - t }).then(() => this.dropChain(chain))
  }

  private dropChain(chain: Chain) {
    this.group.remove(chain.front, chain.back)
    chain.front.geometry.dispose()
    for (const m of chain.material) m.dispose()
    chain.front.dispose()
    chain.back.dispose()
  }

  // ── 虚弱 ───────────────────────────────

  setWeak(on: boolean) {
    if (this.wilted === on) return
    this.wilted = on
    const tint = this.hero.uniforms.uTint!.value as THREE.Color, from = tint.clone(), to = new THREE.Color(on ? '#b9a6c4' : '#ffffff')
    void this.clock.tween(0.5, t => tint.lerpColors(from, to, t))
  }

  get weak() {
    return this.wilted
  }

  // ── 每帧 ───────────────────────────────

  update(dt: number, order: number, yaw: number, dim: number) {
    this.halo.group.rotation.y = yaw
    this.halo.renderOrder = order - 0.04
    this.halo.uniforms.uDim!.value = dim
    this.halo.update(dt)
    const m = new THREE.Matrix4(), q = new THREE.Quaternion(), p = new THREE.Vector3(), s = new THREE.Vector3(), e = new THREE.Euler()
    for (let i = 0; i < MAX_FEATHERS; i++) {
      this.featherAt(i, Math.max(1, this.featherCount), p)
      const k = this.featherScale[i]!
      this.feathers.setMatrixAt(i, m.compose(p, q.setFromEuler(e.set(0, yaw, Math.sin(p.x * 1.4) * -0.7)), s.set(k, k, k)))
    }
    this.feathers.instanceMatrix.needsUpdate = true
    this.feathers.visible = this.featherCount > 0
    this.feathers.renderOrder = order + 0.05
    this.feathers.material.uniforms.uDim!.value = dim
    if (this.ward) { this.ward.renderOrder = order + 0.06; this.ward.material.uniforms.uDim!.value = dim; this.ward.position.y = 1.16 + Math.sin(this.ambience.uniforms.uTime.value * 1.1) * 0.02 }
    this.mist.forEach((mesh, i) => { mesh.renderOrder = i ? order + 0.03 : -3; if (i) mesh.rotation.y = yaw })
    for (const chain of this.chains.values()) { chain.back.renderOrder = order - 0.03; chain.front.renderOrder = order + 0.04 }
    if (this.wilted && !this.clock.isSkipping) {
      this.wiltTimer -= dt
      if (this.wiltTimer <= 0) {
        this.wiltTimer = 0.55
        this.shards.burst({ at: this.hero.anchor('head').add(new THREE.Vector3(0, 0.3, 0.1)), count: 2, speed: 0.5, size: 0.13, life: 2.4, gravity: 0.5, drag: 1.4, glow: 0.05, shape: 'leaf', colors: ['#a58bb8', '#6f5f86', '#cbb7c9'], box: [0.9, 0.3, 0.3] })
      }
    }
  }

  dispose() {
    this.halo.dispose()
    this.feathers.geometry.dispose()
    this.feathers.material.dispose()
    this.feathers.dispose()
    this.removeWard()
    for (const mesh of this.mist) { mesh.geometry.dispose(); mesh.material.dispose() }
    for (const chain of this.chains.values()) this.dropChain(chain)
    this.chains.clear()
  }
}
