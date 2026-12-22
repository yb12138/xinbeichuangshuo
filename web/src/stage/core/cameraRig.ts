import * as THREE from 'three'
import type { StageClock } from './clock'
import { inOutCubic, lerp, type Ease } from './ease'

export interface Shot {
  pos: [number, number, number]
  look: [number, number, number]
  /** 16:9 下的垂直视角；更窄的屏幕会自动放宽，保证左右两队都在画面里。 */
  fov: number
  roll?: number
}

export const WIDE_SHOT: Shot = { pos: [0, 2.75, 12.6], look: [0, 1.72, 0], fov: 34 }

function mix(a: Shot, b: Shot, t: number): Shot {
  const v = (p: [number, number, number], q: [number, number, number]): [number, number, number] =>
    [lerp(p[0], q[0], t), lerp(p[1], q[1], t), lerp(p[2], q[2], t)]
  return { pos: v(a.pos, b.pos), look: v(a.look, b.look), fov: lerp(a.fov, b.fov, t), roll: lerp(a.roll ?? 0, b.roll ?? 0, t) }
}

/** 三个不同频率的正弦叠加，比随机数更像手持。 */
function sway(t: number, seed: number) {
  return Math.sin(t * 0.61 + seed) * 0.5 + Math.sin(t * 1.13 + seed * 2.7) * 0.32 + Math.sin(t * 2.17 + seed * 5.1) * 0.18
}

export class CameraRig {
  readonly camera = new THREE.PerspectiveCamera(34, 16 / 9, 0.1, 140)
  private clock: StageClock
  private current: Shot = WIDE_SHOT
  private token = 0
  private trauma = 0
  private punchZ = 0
  /** 玩家拖动空白处时的环视角度，松手后回正。 */
  orbit = { yaw: 0, pitch: 0 }
  driftScale = 1
  shakeScale = 1

  constructor(clock: StageClock) {
    this.clock = clock
  }

  get shot() {
    return this.current
  }

  cut(shot: Shot) {
    this.token++
    this.current = shot
  }

  /** 后来的镜头指令接管前一条，两条之间从当前位置平滑衔接。 */
  async move(shot: Shot, seconds: number, ease: Ease = inOutCubic) {
    const token = ++this.token
    const from = this.current
    await this.clock.tween(seconds, t => {
      if (token === this.token) this.current = mix(from, shot, t)
    }, ease)
  }

  shake(amount: number) {
    this.trauma = Math.min(1, this.trauma + amount * this.shakeScale)
  }

  /** 沿视线方向猛推一下再弹回。 */
  punch(distance: number) {
    this.punchZ += distance * this.shakeScale
  }

  update(realDt: number, aspect: number) {
    const { camera } = this
    const t = this.clock.realTime
    this.trauma = Math.max(0, this.trauma - realDt * 1.9)
    this.punchZ *= Math.exp(-realDt * 9)
    const s = this.current
    const shake = this.trauma * this.trauma
    const drift = 0.05 * this.driftScale

    const look = new THREE.Vector3(...s.look)
    const offset = new THREE.Vector3(...s.pos).sub(look)
    const spherical = new THREE.Spherical().setFromVector3(offset)
    spherical.theta += this.orbit.yaw
    spherical.phi = Math.min(1.56, Math.max(0.9, spherical.phi + this.orbit.pitch))
    offset.setFromSpherical(spherical)
    const pos = look.clone().add(offset)
    pos.x += sway(t, 1) * drift + sway(t * 26, 3) * shake * 0.2
    pos.y += sway(t, 8) * drift * 0.7 + sway(t * 29, 5) * shake * 0.17
    if (this.punchZ) pos.addScaledVector(offset.normalize(), -this.punchZ)
    look.x += sway(t * 23, 11) * shake * 0.12
    look.y += sway(t * 27, 13) * shake * 0.1

    camera.position.copy(pos)
    camera.up.set(0, 1, 0)
    camera.lookAt(look)
    camera.rotateZ((s.roll ?? 0) + sway(t * 21, 17) * shake * 0.022)

    // 画面比 16:9 窄时保持横向视野，左右两队不会被裁掉。
    const base = THREE.MathUtils.degToRad(s.fov)
    const reference = 16 / 9
    const fov = aspect >= reference ? base : 2 * Math.atan(Math.tan(base / 2) * reference / aspect)
    camera.fov = THREE.MathUtils.radToDeg(fov)
    camera.aspect = aspect
    camera.updateProjectionMatrix()
    camera.updateMatrixWorld()
  }
}
