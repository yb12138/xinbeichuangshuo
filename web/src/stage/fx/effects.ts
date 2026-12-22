import * as THREE from 'three'
import type { Assets } from '../core/assets'
import { placeholder } from '../core/assets'
import type { StageClock } from '../core/clock'
import { inQuad, linear, outBack, outCubic, outExpo, outQuad, type Ease } from '../core/ease'
import { elementLight } from '../core/glsl'
import type { LightRig } from '../core/lights'
import type { Ambience } from '../scene/ambience'
import { SHARD_SHAPES, elementShape, type ShardPool, type ShardShape } from './shards'
import { BOLT_FRAG, CURTAIN_FRAG, FEATHER_FRAG, LINK_FRAG, PLUME_FRAG, ROSE_FRAG, SLASH_FRAG, STAR_FRAG, arcGeometry, strokeMaterial } from './strokes'

/** 牌面图里主体的走向：斜着画的（火、风、雷）要先转平，才能顺着刀路铺开。 */
const ART: Record<string, { face: string; turn: number; crop: [number, number]; key: number }> = {
  Fire: { face: 'fire', turn: 0.86, crop: [1.05, 0.62], key: 0.09 },
  Wind: { face: 'wind', turn: 0.8, crop: [1.05, 0.62], key: 0.07 },
  Thunder: { face: 'thunder', turn: 0.88, crop: [1.05, 0.55], key: 0.1 },
  Water: { face: 'water', turn: 0.12, crop: [0.92, 0.86], key: 0.06 },
  Earth: { face: 'earth', turn: 1.45, crop: [0.92, 0.7], key: 0.12 },
  Light: { face: 'light', turn: 1.57, crop: [0.95, 0.8], key: 0.22 },
  Dark: { face: 'dark', turn: 0, crop: [0.9, 0.9], key: 0.05 },
}
const PLAIN_ART = { face: 'back', turn: 0, crop: [0.9, 0.9] as [number, number], key: 0.12 }

export const orderAt = (z: number) => 30 + z * 0.12

export interface SlashOptions {
  at: THREE.Vector3
  element?: string
  /** 1 朝右挥，-1 朝左挥 */
  facing: number
  radius?: number
  width?: number
  /** 弧度；π 是半圆 */
  span?: number
  /** 绕视线方向旋转：0 是从上往前劈，正值更平 */
  tilt?: number
  /** 向镜头或背离镜头倾斜，制造透视 */
  pitch?: number
  yaw?: number
  seconds?: number
  linger?: number
  teeth?: number
  art?: number
  colors?: [string, string, string]
}

type Quad = THREE.Mesh<THREE.BufferGeometry, THREE.ShaderMaterial>

/** 招式特效的总入口。每个方法演完自己收拾，返回的 Promise 在主要动作结束时完成。 */
export class Effects {
  readonly group = new THREE.Group()
  readonly shards: ShardPool
  private clock: StageClock
  private assets: Assets
  private time: THREE.IUniform
  private lights: LightRig
  private camera: THREE.Camera
  private unit = new THREE.PlaneGeometry(1, 1)
  private art = new Map<string, THREE.Texture>()
  private keep: THREE.Material[] = []

  constructor(deps: { clock: StageClock; assets: Assets; ambience: Ambience; lights: LightRig; shards: ShardPool; camera: THREE.Camera }) {
    this.clock = deps.clock
    this.assets = deps.assets
    this.time = deps.ambience.uniforms.uTime
    this.lights = deps.lights
    this.shards = deps.shards
    this.camera = deps.camera
    this.group.userData.noReflect = false
  }

  /** 牌面贴图常驻：招式一出手就要用，不能等下载。 */
  async preload() {
    await Promise.all([...Object.values(ART), PLAIN_ART].map(async ({ face }) => { this.art.set(face, await this.assets.texture(`cards/${face}.webp`)) }))
    this.art.set('window', await this.assets.texture('env/window.webp'))
    // 留一份各着色器的样本，材质随用随丢时程序不会被回收重编。
    const probe = this.group
    for (const make of [() => this.slashMaterial({ at: new THREE.Vector3(), facing: 1 }), () => this.plumeMaterial('Fire'), () => this.starMaterial('Fire'), () => this.roseMaterial('Fire'), () => this.boltMaterial('Fire'), () => this.linkMaterial('#fff', '#fff')]) {
      const material = make()
      this.keep.push(material)
      const mesh = new THREE.Mesh(this.unit, material)
      mesh.scale.setScalar(0.0001)
      mesh.frustumCulled = false
      probe.add(mesh)
      mesh.userData.warm = true
    }
  }

  /** 首帧之后撤掉预热用的网格。 */
  settleWarmup() {
    for (const child of [...this.group.children]) if (child.userData.warm) this.group.remove(child)
  }

  private palette(element?: string, colors?: [string, string, string]) {
    const [core, main, edge] = colors ?? elementLight(element)
    return { uCore: { value: new THREE.Color(core) }, uMain: { value: new THREE.Color(main) }, uEdge: { value: new THREE.Color(edge) } }
  }

  private artOf(element?: string) {
    const spec = (element && ART[element]) || PLAIN_ART
    return { ...spec, texture: this.art.get(spec.face) ?? placeholder() }
  }

  private add(geometry: THREE.BufferGeometry, material: THREE.ShaderMaterial, order: number): Quad {
    const mesh = new THREE.Mesh(geometry, material)
    mesh.renderOrder = order
    mesh.frustumCulled = false
    this.group.add(mesh)
    return mesh
  }

  private drop(mesh: Quad, ownGeometry = false) {
    this.group.remove(mesh)
    mesh.material.dispose()
    if (ownGeometry) mesh.geometry.dispose()
  }

  /** 让一个平面正对镜头。 */
  private face(mesh: THREE.Object3D, roll = 0) {
    mesh.quaternion.copy(this.camera.quaternion)
    if (roll) mesh.rotateZ(roll)
  }

  // ── 刀光 ───────────────────────────────

  private slashMaterial(o: SlashOptions) {
    const art = this.artOf(o.element)
    return strokeMaterial(SLASH_FRAG, {
      ...this.palette(o.element, o.colors), uArt: { value: art.texture }, uArtTurn: { value: art.turn }, uArtMix: { value: o.art ?? (o.element ? 1 : 0) },
      uHead: { value: 0 }, uTail: { value: -0.4 }, uFade: { value: 0 }, uShape: { value: SHARD_SHAPES[elementShape(o.element)] }, uSeed: { value: Math.random() * 10 },
      uTime: this.time, uTeeth: { value: o.teeth ?? 0 }, uLength: { value: 12 },
    })
  }

  async slash(o: SlashOptions) {
    if (this.clock.isSkipping) return
    const radius = o.radius ?? 1.5, width = o.width ?? 0.85, span = o.span ?? 2.5
    const material = this.slashMaterial(o), u = material.uniforms
    const mesh = this.add(arcGeometry(radius - width * 0.62, radius + width * 0.38, span), material, 46)
    mesh.position.copy(o.at)
    mesh.rotation.set(o.pitch ?? 0, (o.facing < 0 ? Math.PI : 0) + (o.yaw ?? 0) * o.facing, -(o.tilt ?? 0.5), 'YXZ')
    const seconds = o.seconds ?? 0.16
    const [, main] = o.colors ?? elementLight(o.element)
    this.lights.flash(this.clock, o.at.clone().add(new THREE.Vector3(0, 0.4, 0.9)), main, 1.9, seconds + 0.25)
    await this.clock.tween(seconds, t => { u.uHead!.value = t * 1.15; u.uTail!.value = -0.4 + t * 0.35 }, outCubic)
    void this.clock.tween(o.linger ?? 0.3, t => { u.uFade!.value = t; u.uTail!.value = -0.05 + t * 0.9; mesh.scale.setScalar(1 + t * 0.06) }, inQuad).then(() => this.drop(mesh, true))
  }

  // ── 牌面的画顺势冲出 ───────────────────

  private plumeMaterial(element?: string) {
    const art = this.artOf(element)
    return strokeMaterial(PLUME_FRAG, {
      ...this.palette(element), uArt: { value: art.texture }, uTurn: { value: art.turn }, uCrop: { value: new THREE.Vector2(...art.crop) }, uKey: { value: art.key },
      uReveal: { value: 0 }, uFade: { value: 0 }, uTime: this.time, uSeed: { value: Math.random() * 10 }, uGain: { value: 1.5 }, uOpacity: { value: 1 }, uFlow: { value: new THREE.Vector2() }, uSoft: { value: 0.12 },
    })
  }

  async plume(o: { from: THREE.Vector3; to: THREE.Vector3; element?: string; thickness?: number; overshoot?: number; seconds?: number; linger?: number; gain?: number }) {
    if (this.clock.isSkipping) return
    const material = this.plumeMaterial(o.element), u = material.uniforms
    u.uGain!.value = o.gain ?? 1.5
    const mesh = this.add(this.unit, material, 45)
    const dir = o.to.clone().sub(o.from), length = dir.length() * (o.overshoot ?? 1.25)
    mesh.position.copy(o.from).addScaledVector(dir, 0.5 * (o.overshoot ?? 1.25))
    this.align(mesh, dir)
    mesh.scale.set(length, o.thickness ?? length * 0.62, 1)
    await this.clock.tween(o.seconds ?? 0.18, t => { u.uReveal!.value = t * 1.3 }, outQuad)
    void this.clock.tween(o.linger ?? 0.34, t => { u.uFade!.value = t }, inQuad).then(() => this.drop(mesh))
  }

  /** 平面的 x 轴沿给定方向，面尽量朝向镜头。 */
  private align(mesh: THREE.Object3D, dir: THREE.Vector3) {
    const x = dir.clone().normalize()
    const eye = this.camera.position.clone().sub(mesh.position).normalize()
    const y = eye.clone().cross(x).normalize()
    const z = x.clone().cross(y).normalize()
    mesh.quaternion.setFromRotationMatrix(new THREE.Matrix4().makeBasis(x, y, z))
  }

  /** 牌面的画原地绽开，法术命中与爆发用。 */
  async bloom(o: { at: THREE.Vector3; element?: string; face?: string; size?: number; seconds?: number; linger?: number; roll?: number; gain?: number; behind?: boolean }) {
    if (this.clock.isSkipping) return
    const material = this.plumeMaterial(o.element), u = material.uniforms
    if (o.face) { u.uArt!.value = await this.assets.texture(`cards/${o.face}.webp`); u.uTurn!.value = 0; u.uCrop!.value.set(0.9, 0.9); u.uKey!.value = 0.09; u.uSoft!.value = 0.2 }
    u.uTurn!.value = o.face ? 0 : (o.roll ?? 0)
    u.uReveal!.value = 1.4
    u.uGain!.value = o.gain ?? 1.7
    const mesh = this.add(this.unit, material, o.behind ? orderAt(o.at.z) - 0.05 : 45)
    mesh.position.copy(o.at)
    this.face(mesh)
    const size = o.size ?? 2.2
    await this.clock.tween(o.seconds ?? 0.16, t => { mesh.scale.set(size * 0.86 * t, size * t, 1); u.uOpacity!.value = Math.min(1, t * 1.6) }, outBack)
    void this.clock.tween(o.linger ?? 0.42, t => { u.uFade!.value = t; mesh.scale.set(size * 0.86 * (1 + t * 0.2), size * (1 + t * 0.2), 1) }, inQuad).then(() => this.drop(mesh))
  }

  // ── 裂痕 ───────────────────────────────

  private starMaterial(element?: string, colors?: [string, string, string]) {
    const { uCore, uMain } = this.palette(element, colors)
    return strokeMaterial(STAR_FRAG, {
      uCore, uMain, uGrow: { value: 0 }, uHeat: { value: 1 }, uFade: { value: 1 }, uTime: this.time, uSeed: { value: Math.floor(Math.random() * 90) }, uSpokes: { value: 9 }, uCoreSize: { value: 0.3 },
    })
  }

  /** 空中的星裂。hold 住就是对峙，release 就是分出胜负。 */
  star(o: { at: THREE.Vector3; element?: string; size?: number; seconds?: number; heat?: number; spokes?: number }) {
    const material = this.starMaterial(o.element), u = material.uniforms
    const mesh = this.add(this.unit, material, 47)
    mesh.position.copy(o.at)
    this.face(mesh, Math.random() * 6)
    mesh.scale.setScalar(o.size ?? 1.8)
    u.uSpokes!.value = o.spokes ?? 9
    const [, main] = elementLight(o.element)
    const lamp = this.lights.hold(o.at.clone().add(new THREE.Vector3(0, 0, 0.8)), main, 3.2)
    let alive = true
    void this.clock.tween(o.seconds ?? 0.14, t => { u.uGrow!.value = t; u.uHeat!.value = (o.heat ?? 1) * (1.5 - 0.5 * t); lamp.power = 1.7 * t }, outExpo)
    const end = (seconds: number, grow: number) => {
      if (!alive) return Promise.resolve()
      alive = false
      return this.clock.tween(seconds, t => { u.uFade!.value = 1 - t; mesh.scale.setScalar((o.size ?? 1.8) * (1 + grow * outCubic(t))); lamp.power = 1.7 * (1 - t) }, linear)
        .then(() => { lamp.power = 0; this.drop(mesh) })
    }
    return {
      position: o.at,
      heat: (value: number) => { if (alive) u.uHeat!.value = value },
      release: () => end(0.3, 1.1),
      fade: () => end(0.22, 0),
    }
  }

  /** 地砖开裂，先亮后冷，慢慢合上。 */
  floorCrack(o: { at: THREE.Vector3; element?: string; size?: number; linger?: number; spokes?: number; colors?: [string, string, string] }) {
    if (this.clock.isSkipping) return
    const material = this.starMaterial(o.element, o.colors), u = material.uniforms
    u.uCoreSize!.value = 0
    u.uSpokes!.value = o.spokes ?? 13
    const mesh = this.add(this.unit, material, -4)
    mesh.userData.noReflect = true
    mesh.position.set(o.at.x, 0.03, o.at.z)
    mesh.rotation.set(-Math.PI / 2, 0, Math.random() * 6)
    mesh.scale.setScalar(o.size ?? 3)
    void this.clock.tween(0.2, t => { u.uGrow!.value = t; u.uHeat!.value = 1.9 - 0.7 * t }, outExpo)
      .then(() => this.clock.tween(o.linger ?? 1.5, t => { u.uHeat!.value = 1.2 * (1 - t); u.uFade!.value = 1 - t * t }))
      .then(() => this.drop(mesh))
  }

  // ── 玫瑰窗 ─────────────────────────────

  private roseMaterial(element?: string, colors?: [string, string, string]) {
    return strokeMaterial(ROSE_FRAG, {
      ...this.palette(element, colors), uOpen: { value: 0 }, uFade: { value: 0 }, uTime: this.time, uFold: { value: 8 }, uSeed: { value: Math.floor(Math.random() * 40) }, uGain: { value: 1.25 },
    })
  }

  /** 身后（floor=false）或脚下的圆窗。返回的函数用来收起。 */
  rose(o: { at: THREE.Vector3; element?: string; size?: number; floor?: boolean; seconds?: number; fold?: number; colors?: [string, string, string]; gain?: number }) {
    const material = this.roseMaterial(o.element, o.colors), u = material.uniforms
    u.uFold!.value = o.fold ?? 8
    u.uGain!.value = o.gain ?? 1.25
    const mesh = this.add(this.unit, material, o.floor ? -4 : orderAt(o.at.z) - 0.06)
    mesh.position.copy(o.at)
    if (o.floor) { mesh.position.y = 0.032; mesh.rotation.x = -Math.PI / 2; mesh.userData.noReflect = true }
    else this.face(mesh)
    const size = o.size ?? 2.6
    mesh.scale.setScalar(size)
    void this.clock.tween(o.seconds ?? 0.42, t => { u.uOpen!.value = t }, outCubic)
    let alive = true
    return (seconds = 0.45) => {
      if (!alive) return Promise.resolve()
      alive = false
      return this.clock.tween(seconds, t => { u.uFade!.value = t; mesh.scale.setScalar(size * (1 + t * 0.15)) }, inQuad).then(() => this.drop(mesh))
    }
  }

  /** 圣光的光幕。facing 是它朝向的一侧。 */
  curtain(o: { at: THREE.Vector3; facing: number; width?: number; height?: number; seconds?: number }) {
    const u = { uMap: { value: this.art.get('window') ?? placeholder() }, uOpen: { value: 0 }, uFade: { value: 0 }, uTime: this.time, uHit: { value: 0 }, uHitAt: { value: new THREE.Vector2(0, 0.5) } }
    const width = o.width ?? 1.5, height = o.height ?? 3.1
    const mesh = this.add(this.unit, strokeMaterial(CURTAIN_FRAG, u), orderAt(o.at.z) + 0.2)
    mesh.position.copy(o.at).setY(height / 2)
    mesh.rotation.y = o.facing * 0.5
    mesh.scale.set(width, height, 1)
    void this.clock.tween(o.seconds ?? 0.18, t => { u.uOpen.value = t }, outCubic)
    return {
      hit: (y: number) => { u.uHitAt.value.set(o.facing * 0.2, y / height); return this.clock.tween(0.42, t => { u.uHit.value = t }, outQuad) },
      close: (seconds = 0.4) => this.clock.tween(seconds, t => { u.uFade.value = t }, inQuad).then(() => this.drop(mesh)),
    }
  }

  // ── 飞弹与连线 ─────────────────────────

  private boltMaterial(element?: string, colors?: [string, string, string]) {
    return strokeMaterial(BOLT_FRAG, {
      ...this.palette(element, colors), uShape: { value: SHARD_SHAPES[elementShape(element)] }, uTime: this.time, uSeed: { value: Math.random() * 10 }, uFade: { value: 0 }, uLance: { value: 0 },
    })
  }

  async bolt(o: { from: THREE.Vector3; to: THREE.Vector3; element?: string; seconds?: number; length?: number; thickness?: number; arc?: number; lance?: boolean; ease?: Ease; trail?: ShardShape | false; colors?: [string, string, string] }) {
    if (this.clock.isSkipping) return
    const material = this.boltMaterial(o.element, o.colors), u = material.uniforms
    u.uLance!.value = o.lance ? 1 : 0
    const mesh = this.add(this.unit, material, 46)
    const length = o.length ?? 1.7, arc = o.arc ?? 0
    mesh.scale.set(length, o.thickness ?? 0.5, 1)
    const [, main] = o.colors ?? elementLight(o.element)
    const lamp = this.lights.hold(o.from, main, 3)
    const at = new THREE.Vector3(), last = o.from.clone(), dir = o.to.clone().sub(o.from)
    let spawned = 0
    await this.clock.tween(o.seconds ?? 0.22, t => {
      at.lerpVectors(o.from, o.to, t)
      at.y += Math.sin(t * Math.PI) * arc
      if (at.distanceToSquared(last) > 1e-6) dir.copy(at).sub(last)
      mesh.position.copy(at).addScaledVector(dir.clone().normalize(), -length * 0.5)
      this.align(mesh, dir)
      last.copy(at)
      lamp.position.copy(at)
      lamp.power = 1.8
      if (o.trail !== false && t - spawned > 0.12) {
        spawned = t
        this.shards.burst({ at, count: 5, dir: dir.clone().negate(), spread: 0.7, speed: 1.6, size: 0.1, life: 0.6, gravity: 0.6, element: o.element, shape: o.trail })
      }
    }, o.ease ?? inQuad)
    lamp.power = 0
    this.drop(mesh)
  }

  private linkMaterial(core: THREE.ColorRepresentation, main: THREE.ColorRepresentation) {
    return strokeMaterial(LINK_FRAG, { uCore: { value: new THREE.Color(core) }, uMain: { value: new THREE.Color(main) }, uTime: this.time, uFade: { value: 1 }, uSeed: { value: Math.random() * 6 }, uReveal: { value: 0 }, uBeads: { value: 6 } })
  }

  /** 两点间的光带。每帧调用 place 跟随两端。 */
  link(core: THREE.ColorRepresentation, main: THREE.ColorRepresentation, thickness = 0.32) {
    const mesh = this.add(this.unit, this.linkMaterial(core, main), 26)
    const u = mesh.material.uniforms
    return {
      place: (a: THREE.Vector3, b: THREE.Vector3) => {
        const dir = b.clone().sub(a)
        mesh.position.copy(a).addScaledVector(dir, 0.5)
        this.align(mesh, dir)
        mesh.scale.set(dir.length(), thickness, 1)
      },
      reveal: (seconds: number) => this.clock.tween(seconds, t => { u.uReveal!.value = t }, outCubic),
      fade: (seconds: number) => this.clock.tween(seconds, t => { u.uFade!.value = 1 - t }).then(() => this.drop(mesh)),
    }
  }

  private quill = new THREE.PlaneGeometry(0.26, 0.6)
  private featherLook: THREE.ShaderMaterial | null = null

  /** 飞行中的金羽。材质共用，用完只需移出场景。 */
  featherMesh() {
    this.featherLook ??= strokeMaterial(FEATHER_FRAG, { uTime: this.time, uDim: { value: 0 }, uSeed: { value: 0.3 } })
    const mesh = new THREE.Mesh(this.quill, this.featherLook)
    mesh.renderOrder = 45
    mesh.userData.noReflect = true
    return mesh
  }

  // ── 复合 ───────────────────────────────

  /** 命中的爆点：星裂 + 元素碎片 + 牌面残像。 */
  impact(o: { at: THREE.Vector3; element?: string; dir?: THREE.Vector3; power?: number }) {
    const power = o.power ?? 1
    void this.star({ at: o.at, element: o.element, size: 1.9 + power * 0.7, heat: 0.7 }).release()
    this.shards.burst({ at: o.at, count: Math.round(26 + power * 26), dir: o.dir, spread: 0.75, speed: 4.6 + power * 1.6, size: 0.17, life: 0.95, gravity: 6, element: o.element })
    this.shards.burst({ at: o.at, count: Math.round(14 + power * 10), dir: o.dir, spread: 0.9, speed: 6 + power, size: 0.1, life: 0.7, gravity: 7, shape: 'glass', colors: ['#eaf4ff', '#9cc4ff', '#ffffff'] })
    void this.bloom({ at: o.at, element: o.element, size: 1.2 + power * 0.6, roll: Math.random() * 6, linger: 0.3, gain: 1 })
  }

  dispose() {
    for (const m of this.keep) m.dispose()
    this.quill.dispose()
    this.featherLook?.dispose()
    this.unit.dispose()
  }
}
