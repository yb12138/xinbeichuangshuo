import * as THREE from 'three'
import type { StageClock } from './clock'
import { Ambience } from '../scene/ambience'
import { pulse, type Ease } from './ease'

export const MAX_LIGHTS = 8

interface Slot { position: THREE.Vector3; color: THREE.Color; radius: number; power: number }

/**
 * 照在角色身上的灯。前五盏是场景灯（左右窗、左右烛、月光），后三盏留给招式：
 * 火刃挥过去时，双方的脸都会被它照亮。
 */
export class LightRig {
  readonly uniforms = {
    uLightPos: { value: Array.from({ length: MAX_LIGHTS }, () => new THREE.Vector4(0, 0, 0, 1)) },
    uLightColor: { value: Array.from({ length: MAX_LIGHTS }, () => new THREE.Vector3()) },
    uAmbient: { value: new THREE.Color(0.56, 0.57, 0.68) },
  }
  private slots: Slot[] = Array.from({ length: MAX_LIGHTS }, () => ({ position: new THREE.Vector3(), color: new THREE.Color(), radius: 4, power: 0 }))
  private nextFx = 0
  /** 对峙时压低环境光，只留招式的光。 */
  drama = 0

  constructor() {
    this.set(0, new THREE.Vector3(-7.4, 4.2, -3.2), Ambience.BLUE, 7)
    this.set(1, new THREE.Vector3(7.4, 4.2, -3.2), Ambience.RED, 7)
    this.set(2, new THREE.Vector3(-5.6, 1.35, 1.5), Ambience.CANDLE, 3.6)
    this.set(3, new THREE.Vector3(5.6, 1.35, 1.5), Ambience.CANDLE, 3.6)
    this.set(4, new THREE.Vector3(3, 11, -9), Ambience.MOON, 14)
  }

  private set(i: number, position: THREE.Vector3, color: THREE.Color, radius: number) {
    const slot = this.slots[i]!
    slot.position.copy(position)
    slot.color.copy(color)
    slot.radius = radius
  }

  /** 招式的瞬时光。返回句柄，可跟着弹体移动。 */
  flash(clock: StageClock, position: THREE.Vector3, color: THREE.ColorRepresentation, power: number, seconds: number, radius = 3.4, ease: Ease = pulse) {
    const slot = this.slots[5 + (this.nextFx++ % 3)]!
    slot.position.copy(position)
    slot.color.set(color)
    slot.radius = radius
    void clock.tween(seconds, t => { slot.power = power * ease(t) }).then(() => { slot.power = 0 })
    return slot.position
  }

  /** 持续光，由调用方控制强度，用完把 power 归零。 */
  hold(position: THREE.Vector3, color: THREE.ColorRepresentation, radius = 3.4) {
    const slot = this.slots[5 + (this.nextFx++ % 3)]!
    slot.position.copy(position)
    slot.color.set(color)
    slot.radius = radius
    return slot
  }

  update(ambience: Ambience) {
    const [left, right, candleL, candleR, moon] = this.slots
    left!.color.copy(ambience.leftIsRed ? Ambience.RED : Ambience.BLUE)
    right!.color.copy(ambience.leftIsRed ? Ambience.BLUE : Ambience.RED)
    left!.power = 0.75 + ambience.leftWindow * 2.6
    right!.power = 0.75 + ambience.rightWindow * 2.6
    candleL!.power = ambience.leftCandle * 1.5
    candleR!.power = ambience.rightCandle * 1.5
    moon!.power = 0.8
    const calm = 1 - this.drama * 0.62
    this.slots.forEach((slot, i) => {
      const k = slot.power * (i < 5 ? calm : 1)
      this.uniforms.uLightPos.value[i]!.set(slot.position.x, slot.position.y, slot.position.z, slot.radius)
      this.uniforms.uLightColor.value[i]!.set(slot.color.r * k, slot.color.g * k, slot.color.b * k)
    })
    this.uniforms.uAmbient.value.setRGB(0.56, 0.57, 0.68).multiplyScalar(1 - this.drama * 0.34)
  }
}
