import * as THREE from 'three'

/**
 * 全场共享的光照状态。窗、烛火、地面、铁架和角色都读这一份，
 * 所以熄一支烛、亮一扇窗，整座圣殿会一起变色。
 */
export class Ambience {
  readonly uniforms = {
    uTime: { value: 0 },
    /** 0 正常，1 只剩主角。对峙、暗灭时压暗环境。 */
    uDim: { value: 0 },
    uLeftGlow: { value: new THREE.Color() },
    uRightGlow: { value: new THREE.Color() },
    uLeftCandle: { value: 1 },
    uRightCandle: { value: 1 },
    uRightRed: { value: 1 },
  }
  /** 左右两侧的窗光强度与烛火比例，由场景每帧写入。 */
  leftWindow = 0
  rightWindow = 0
  leftCandle = 1
  rightCandle = 1
  leftIsRed = false

  static readonly BLUE = new THREE.Color('#2c7dff')
  static readonly RED = new THREE.Color('#ff2b48')
  static readonly CANDLE = new THREE.Color('#ff9a3d')
  static readonly MOON = new THREE.Color('#8fb2ff')

  update(time: number) {
    const u = this.uniforms
    u.uTime.value = time
    const flick = 1 + Math.sin(time * 7.3) * 0.02 + Math.sin(time * 11.9 + 2) * 0.02
    u.uLeftGlow.value.copy(this.leftIsRed ? Ambience.RED : Ambience.BLUE).multiplyScalar(0.3 + this.leftWindow * 1.5)
    u.uRightGlow.value.copy(this.leftIsRed ? Ambience.BLUE : Ambience.RED).multiplyScalar(0.3 + this.rightWindow * 1.5)
    u.uLeftCandle.value = this.leftCandle * flick
    u.uRightCandle.value = this.rightCandle * flick
  }
}
