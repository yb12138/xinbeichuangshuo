import * as THREE from 'three'
import type { StageClock } from '../core/clock'
import { inCubic, inOutQuad, outBack } from '../core/ease'
import type { Ambience } from './ambience'
import { SIDES, STONES_PER_CAMP, stonePosition, type Side } from './layout'

export type StoneKind = 'gem' | 'crystal'

const VERT = /* glsl */ `
varying vec3 vW; varying vec3 vL;
void main() { vL = position; vec4 w = modelMatrix * vec4(position, 1.); vW = w.xyz; gl_Position = projectionMatrix * viewMatrix * w; }
`
const FRAG = /* glsl */ `
varying vec3 vW; varying vec3 vL; uniform vec3 uCore, uEdge; uniform float uTime, uDim, uGlow, uMelt;
void main() {
  vec3 n = normalize(cross(dFdx(vW), dFdy(vW)));
  vec3 v = normalize(cameraPosition - vW);
  float facing = abs(dot(n, v));
  // 每个切面是一整块颜色：按法线方向取几档明暗，像切割过的玻璃。
  float key = dot(n, normalize(vec3(.35, .8, .5))) * .5 + .5;
  float band = floor(key * 5.) / 5.;
  vec3 r = reflect(-v, n);
  float inner = pow(abs(dot(r, normalize(vec3(-.4, .3, .8)))), 6.);
  // 内部折射：另一侧切面的明暗，被这一面切成碎块。
  vec3 b = refract(-v, n, .66); float cut = step(.5, fract(dot(b, vec3(2.3, 3.1, 1.7)) + vL.y * 3.4));
  vec3 c = mix(uEdge, uCore, band) * (.16 + band * .55);
  c += uCore * cut * (.26 + .3 * facing) + uCore * inner * .6 + mix(uCore, vec3(1.), .5) * pow(1. - facing, 5.) * .35;
  c += mix(uCore, vec3(1.), .55) * step(.955, dot(r, normalize(vec3(.3, .75, .6)))) * .9;
  c += uCore * (uGlow * 1.7 + .08 + .05 * sin(uTime * 2. + vW.x * 3.));
  c = mix(c, uCore * 3., uMelt);
  gl_FragColor = vec4(c * (1. - uDim * .6), 1.);
}
`

/** 宝石是八面菱体，水晶是六棱柱；颜色沿用红蓝，但轮廓完全不同，色弱也分得开。 */
export function stoneGeometry(kind: StoneKind): THREE.BufferGeometry {
  // 宝石：八面切割，亭部尖长；水晶：六棱柱，两端削尖。
  const profile: [number, number][] = kind === 'gem'
    ? [[0, -0.36], [0.13, -0.16], [0.27, 0.07], [0.2, 0.2], [0.11, 0.25], [0, 0.25]]
    : [[0, -0.4], [0.145, -0.22], [0.15, 0.2], [0.07, 0.36], [0, 0.4]]
  return new THREE.LatheGeometry(profile.map(([x, y]) => new THREE.Vector2(x, y)), kind === 'gem' ? 8 : 6).toNonIndexed()
}

export function stoneMaterial(kind: StoneKind, ambience: Ambience): THREE.ShaderMaterial {
  const { uTime, uDim } = ambience.uniforms
  return new THREE.ShaderMaterial({
    vertexShader: VERT, fragmentShader: FRAG,
    uniforms: {
      uTime, uDim, uGlow: { value: 0 }, uMelt: { value: 0 },
      uCore: { value: new THREE.Color(kind === 'gem' ? '#ff3a55' : '#4fc4ff') },
      uEdge: { value: new THREE.Color(kind === 'gem' ? '#4a0416' : '#0a2a80') },
    },
  })
}

interface Slot { mesh: THREE.Mesh<THREE.BufferGeometry, THREE.ShaderMaterial>; kind: StoneKind | null; home: THREE.Vector3; rise: number }

const SIZE = 0.56

/** 每队奉烛台前沿的五个凹槽。 */
export class Stones {
  readonly group = new THREE.Group()
  private slots: Record<Side, Slot[]> = { left: [], right: [] }
  private reserved: Record<Side, Set<number>> = { left: new Set(), right: new Set() }
  private geometry = { gem: stoneGeometry('gem'), crystal: stoneGeometry('crystal') }
  private ambience: Ambience

  constructor(ambience: Ambience) {
    this.ambience = ambience
    for (const side of SIDES) for (let i = 0; i < STONES_PER_CAMP; i++) {
      const home = stonePosition(side, i)
      const mesh = new THREE.Mesh(this.geometry.gem, stoneMaterial('gem', ambience))
      mesh.position.copy(home)
      mesh.visible = false
      this.group.add(mesh)
      this.slots[side].push({ mesh, kind: null, home, rise: 0 })
    }
  }

  kinds(side: Side): (StoneKind | null)[] {
    return this.slots[side].map(s => s.kind)
  }

  count(side: Side, kind?: StoneKind) {
    return this.slots[side].filter(s => s.kind && (!kind || s.kind === kind)).length
  }

  private paint(slot: Slot, kind: StoneKind | null) {
    slot.kind = kind
    slot.mesh.visible = !!kind
    if (!kind) return
    slot.mesh.geometry = this.geometry[kind]
    const fresh = stoneMaterial(kind, this.ambience)
    slot.mesh.material.dispose()
    slot.mesh.material = fresh
    slot.mesh.scale.setScalar(SIZE)
    slot.mesh.position.copy(slot.home)
  }

  sync(side: Side, gems: number, crystals: number) {
    this.reserved[side].clear()
    if (this.count(side, 'gem') === gems && this.count(side, 'crystal') === crystals) return
    const want: (StoneKind | null)[] = [...Array<StoneKind>(Math.max(0, gems)).fill('gem'), ...Array<StoneKind>(Math.max(0, crystals)).fill('crystal')]
    this.slots[side].forEach((slot, i) => this.paint(slot, want[i] ?? null))
  }

  /** 有星石正飞过来，先占住这一格，同时飞来的两块不会撞进同一格。 */
  reserve(side: Side, index: number) {
    this.reserved[side].add(index)
  }

  /** 下一个空槽的位置；满了返回 null。 */
  freeSlot(side: Side): { index: number; position: THREE.Vector3 } | null {
    const index = this.slots[side].findIndex((s, i) => !s.kind && !this.reserved[side].has(i))
    return index < 0 ? null : { index, position: this.slots[side][index]!.home.clone() }
  }

  /** 飞来的星石嵌进凹槽。 */
  socket(clock: StageClock, side: Side, index: number, kind: StoneKind) {
    const slot = this.slots[side][index]
    this.reserved[side].delete(index)
    if (!slot) return
    this.paint(slot, kind)
    const { uniforms } = slot.mesh.material
    void clock.tween(0.45, t => { slot.mesh.scale.setScalar(SIZE * (0.5 + 0.5 * outBack(t))); uniforms.uGlow!.value = (1 - t) * 1.6 })
  }

  /** 取走一块，返回它的位置；优先取指定种类。 */
  take(side: Side, kind: StoneKind): THREE.Vector3 | null {
    const slots = this.slots[side]
    const slot = [...slots].reverse().find(s => s.kind === kind)
    if (!slot) return null
    const from = slot.mesh.position.clone()
    this.paint(slot, null)
    return from
  }

  /** 三块星石浮起、熔化、流向窗底。返回后凹槽已清空。 */
  async melt(clock: StageClock, side: Side, used: StoneKind[], target: THREE.Vector3) {
    const picked: Slot[] = []
    for (const kind of used) {
      const slot = [...this.slots[side]].reverse().find(s => s.kind === kind && !picked.includes(s))
      if (slot) picked.push(slot)
    }
    await Promise.all(picked.map(async (slot, i) => {
      const { mesh } = slot, u = mesh.material.uniforms
      await clock.wait(i * 0.12)
      await clock.tween(0.55, t => { mesh.position.copy(slot.home).setY(slot.home.y + 0.7 * t); u.uGlow!.value = t * 1.2 }, inOutQuad)
      const from = mesh.position.clone()
      const bend = from.clone().lerp(target, 0.5).add(new THREE.Vector3(0, 0.9, 0.5))
      await clock.tween(0.6, t => {
        const a = from.clone().lerp(bend, t), b = bend.clone().lerp(target, t)
        mesh.position.copy(a.lerp(b, t))
        mesh.scale.set(SIZE * (1 - t * 0.55), SIZE * (1 + t * 0.9), SIZE * (1 - t * 0.55))
        u.uMelt!.value = t
      }, inCubic)
    }))
    for (const slot of picked) this.paint(slot, null)
  }

  update(time: number) {
    for (const side of SIDES) this.slots[side].forEach((slot, i) => {
      if (!slot.kind) return
      slot.mesh.rotation.y = time * 0.5 + i * 1.3
      if (slot.mesh.scale.y <= SIZE + 0.001 && Math.abs(slot.mesh.position.x - slot.home.x) < 0.001) {
        slot.mesh.position.y = slot.home.y + Math.sin(time * 1.1 + i * 1.9) * 0.018
      }
    })
  }
}
