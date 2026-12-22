import * as THREE from 'three'
import type { Assets } from '../core/assets'
import type { StageClock } from '../core/clock'
import { inQuad, outCubic, type Ease } from '../core/ease'
import { SHARDS, NOISE, elementLight } from '../core/glsl'
import type { Ambience } from '../scene/ambience'

export const CARD_ASPECT = 3 / 4

/** 牌面图与牌名的对应。独有技仍用所属元素的牌面。 */
const FACE_BY_NAME: Record<string, string> = {
  魔弹: 'missile', 中毒: 'poison', 虚弱: 'weak', 圣盾: 'shield', 圣光: 'light', 暗灭: 'dark',
  五系束缚: 'bind', 挑衅: 'taunt', 永恒乐章: 'music', 灵魂链接: 'soul', 同生共死: 'twin', 血蔷薇庭院: 'rose', 血蔷薇: 'rose',
}
const FACE_BY_ELEMENT: Record<string, string> = { Fire: 'fire', Water: 'water', Earth: 'earth', Wind: 'wind', Thunder: 'thunder', Light: 'light', Dark: 'dark' }

export function cardFace(card?: { name?: string; element?: string } | null): string {
  if (!card) return 'back'
  return (card.name && FACE_BY_NAME[card.name]) || (card.element && FACE_BY_ELEMENT[card.element]) || 'back'
}

const VERT = /* glsl */ `
varying vec2 vUv; varying vec3 vW, vN;
void main() { vUv = uv; vN = normalize(mat3(modelMatrix) * normal); vec4 w = modelMatrix * vec4(position, 1.); vW = w.xyz; gl_Position = projectionMatrix * viewMatrix * w; }
`
const FRAG = /* glsl */ `
varying vec2 vUv; varying vec3 vW, vN; uniform sampler2D uFace, uBack; uniform vec3 uGlowColor; uniform float uGlow, uOpacity, uTime, uBreak, uLit;
${NOISE}
${SHARDS}
void main() {
  vec3 n = normalize(vN); vec3 v = normalize(cameraPosition - vW); bool front = gl_FrontFacing; if (!front) n = -n;
  vec2 uv = front ? vUv : vec2(1. - vUv.x, vUv.y);
  vec2 e = min(vUv, 1. - vUv) * vec2(.75, 1.); float edge = min(e.x, e.y);
  float round_ = length(max(vec2(.035) - e, 0.)); if (round_ > .035) discard;
  if (uBreak > 0.) { Pane p = pane(vUv * vec2(6., 8.)); if (p.id < uBreak * 1.15) discard; }
  vec3 c = front ? texture2D(uFace, uv).rgb : texture2D(uBack, uv).rgb;
  float sheen = pow(max(0., dot(reflect(-v, n), normalize(vec3(.25, .7, .6)))), 14.);
  float sweep = pow(max(0., sin((uv.x + uv.y * .6) * 3.2 - uTime * .8 + vW.x)), 40.);
  c = c * uLit + vec3(.7, .85, 1.) * (sheen * .7 + sweep * .16);
  float lead = 1. - smoothstep(.016, .024, edge);
  c = mix(c, vec3(.012, .013, .02) + uGlowColor * (.12 + uGlow * 1.4), lead);
  c += uGlowColor * uGlow * smoothstep(.14, 0., edge) * .55;
  gl_FragColor = vec4(c, uOpacity);
}
`

export type CardMesh = THREE.Mesh<THREE.PlaneGeometry, THREE.ShaderMaterial>

/** 飞牌、展示牌共用的一组卡牌网格。用完归还，不反复创建。 */
export class CardPool {
  readonly group = new THREE.Group()
  readonly geometry = new THREE.PlaneGeometry(CARD_ASPECT, 1)
  private free: CardMesh[] = []
  private assets: Assets
  private clock: StageClock
  private ambience: Ambience
  private back: THREE.Texture

  constructor(assets: Assets, clock: StageClock, ambience: Ambience, back: THREE.Texture) {
    this.assets = assets
    this.clock = clock
    this.ambience = ambience
    this.back = back
  }

  make(): CardMesh {
    const mesh = new THREE.Mesh(this.geometry, new THREE.ShaderMaterial({
      vertexShader: VERT, fragmentShader: FRAG, side: THREE.DoubleSide, transparent: true, depthWrite: false,
      uniforms: {
        uFace: { value: this.back }, uBack: { value: this.back }, uGlowColor: { value: new THREE.Color('#5a8cff') }, uGlow: { value: 0 },
        uOpacity: { value: 1 }, uTime: this.ambience.uniforms.uTime, uBreak: { value: 0 }, uLit: { value: 1.12 },
      },
    }))
    mesh.renderOrder = 42
    mesh.userData.noReflect = true
    return mesh
  }

  /** 取一张牌。face 省略时是牌背朝外。 */
  take(face?: string, element?: string): CardMesh {
    const mesh = this.free.pop() ?? this.make()
    const u = mesh.material.uniforms
    u.uFace!.value = this.back
    if (face && face !== 'back') void this.assets.texture(`cards/${face}.webp`).then(t => { u.uFace!.value = t })
    u.uGlowColor!.value.set(elementLight(element)[1])
    u.uGlow!.value = 0.35
    u.uOpacity!.value = 1
    u.uBreak!.value = 0
    u.uLit!.value = 1.12
    mesh.scale.setScalar(0.5)
    mesh.rotation.set(0, face ? 0 : Math.PI, 0)
    mesh.renderOrder = 42
    mesh.visible = true
    this.group.add(mesh)
    return mesh
  }

  release(mesh: CardMesh) {
    mesh.visible = false
    this.group.remove(mesh)
    this.free.push(mesh)
  }

  /** 沿弧线飞行。bend 是中点抬起的方向与高度。 */
  async fly(mesh: CardMesh, to: THREE.Vector3, seconds: number, options: { bend?: THREE.Vector3; ease?: Ease; spin?: number; scale?: number; /** 途中先变大再落到终点大小 */ swell?: number; rotation?: THREE.Euler } = {}) {
    const from = mesh.position.clone(), scale = mesh.scale.x, target = options.scale ?? scale
    const mid = from.clone().lerp(to, 0.5).add(options.bend ?? new THREE.Vector3(0, 0.6, 0))
    const a = new THREE.Vector3(), b = new THREE.Vector3()
    const q0 = mesh.quaternion.clone(), q1 = new THREE.Quaternion().setFromEuler(options.rotation ?? mesh.rotation)
    await this.clock.tween(seconds, t => {
      a.lerpVectors(from, mid, t)
      b.lerpVectors(mid, to, t)
      mesh.position.lerpVectors(a, b, t)
      mesh.scale.setScalar(scale + (target - scale) * t + (options.swell ?? 0) * Math.sin(t * Math.PI))
      mesh.quaternion.slerpQuaternions(q0, q1, t)
      if (options.spin) mesh.rotateY(options.spin * Math.PI * 2 * t)
    }, options.ease ?? outCubic)
  }

  /** 碎成玻璃块消失。 */
  async shatter(mesh: CardMesh, seconds = 0.28) {
    const u = mesh.material.uniforms
    await this.clock.tween(seconds, t => { u.uBreak!.value = t; u.uGlow!.value = 0.4 + 1.8 * (1 - t) }, inQuad)
    this.release(mesh)
  }

  dispose() {
    this.geometry.dispose()
    for (const mesh of [...this.free, ...this.group.children as CardMesh[]]) mesh.material.dispose()
  }
}
