import * as THREE from 'three'
import type { StageClock } from '../core/clock'
import { inOutQuad, outBack, type Ease } from '../core/ease'
import { NOISE, SHARDS } from '../core/glsl'
import type { LightRig } from '../core/lights'
import type { Ambience } from '../scene/ambience'
import type { ShardPool } from './shards'

const VERT = /* glsl */ `
varying vec3 vN, vW, vL; void main() { vL = position; vN = normalize(mat3(modelMatrix) * normal); vec4 w = modelMatrix * vec4(position, 1.); vW = w.xyz; gl_Position = projectionMatrix * viewMatrix * w; }
`
const FRAG = /* glsl */ `
varying vec3 vN, vW, vL; uniform float uTime, uHeat, uPower;
${NOISE}
${SHARDS}
void main() {
  vec3 n = normalize(vN), v = normalize(cameraPosition - vW); float f = 1. - max(dot(n, v), 0.);
  vec2 q = vec2(atan(vL.x, vL.z) * 1.6 + uTime * .3, vL.y * 5.); Pane p = pane(q * 1.3);
  float swirl = fbm(vec2(atan(vL.x, vL.z) * 1.4 - uTime * .9, vL.y * 3.4 + uTime * .5) + 3.);
  vec3 deep = vec3(.12, .012, .2), main_ = vec3(.86, .1, .62), core = vec3(1.7, .95, 1.6);
  vec3 c = mix(deep, main_, smoothstep(.25, .7, swirl + p.id * .22)); c = mix(c, core, smoothstep(.62, .92, swirl + uHeat * .3) * .9);
  c += core * pow(max(dot(n, v), 0.), 9.) * (.22 + uHeat * 1.2 + .06 * uPower);
  c = mix(c, vec3(.02, .004, .035), (1. - smoothstep(.02, .06, p.edge)) * .8);
  c += vec3(1.2, .6, 1.1) * pow(f, 2.6) * 1.1; float glint = step(.965, dot(reflect(-v, n), normalize(vec3(-.35, .75, .55)))); c += vec3(2.) * glint;
  gl_FragColor = vec4(c, 1.);
}
`

/** 魔弹：一颗切面玻璃球，每传一次大一圈。 */
export class MissileOrb {
  readonly mesh: THREE.Mesh<THREE.SphereGeometry, THREE.ShaderMaterial>
  private clock: StageClock
  private shards: ShardPool
  private lights: LightRig
  private lamp: ReturnType<LightRig['hold']> | null = null
  private trail = 0
  power = 0

  constructor(deps: { clock: StageClock; ambience: Ambience; lights: LightRig; shards: ShardPool }) {
    this.clock = deps.clock
    this.shards = deps.shards
    this.lights = deps.lights
    this.mesh = new THREE.Mesh(new THREE.SphereGeometry(1, 30, 20), new THREE.ShaderMaterial({
      vertexShader: VERT, fragmentShader: FRAG, uniforms: { uTime: deps.ambience.uniforms.uTime, uHeat: { value: 0 }, uPower: { value: 0 } },
    }))
    this.mesh.visible = false
    this.mesh.renderOrder = 43
  }

  static size(power: number) {
    return 0.19 + Math.min(power, 8) * 0.055
  }

  get active() {
    return this.mesh.visible
  }

  get position() {
    return this.mesh.position
  }

  async appear(at: THREE.Vector3, power: number) {
    this.power = power
    this.mesh.visible = true
    this.mesh.position.copy(at)
    this.mesh.material.uniforms.uPower!.value = power
    this.lamp ??= this.lights.hold(at, '#ff4fc8', 3.2)
    const size = MissileOrb.size(power)
    this.shards.burst({ at, count: 18, speed: 2.4, size: 0.1, life: 0.6, gravity: 0, drag: 4, colors: ['#ffb8f0', '#d13aa0'], shape: 'glass' })
    await this.clock.tween(0.24, t => { this.mesh.scale.setScalar(size * t); this.lamp!.power = 2.4 * t }, outBack)
  }

  async grow(power: number) {
    const from = this.mesh.scale.x, to = MissileOrb.size(power)
    this.power = power
    this.mesh.material.uniforms.uPower!.value = power
    await this.clock.tween(0.2, t => { this.mesh.scale.setScalar(from + (to - from) * t); this.mesh.material.uniforms.uHeat!.value = 1 - t }, outBack)
  }

  async travel(to: THREE.Vector3, seconds: number, arc = 0.8, ease: Ease = inOutQuad) {
    const from = this.mesh.position.clone(), depth = (Math.random() - 0.5) * 0.7
    await this.clock.tween(seconds, t => {
      this.mesh.position.lerpVectors(from, to, t)
      this.mesh.position.y += Math.sin(t * Math.PI) * arc
      this.mesh.position.z += Math.sin(t * Math.PI) * depth
      this.follow()
    }, ease)
  }

  private follow() {
    if (this.lamp) this.lamp.position.copy(this.mesh.position)
  }

  update(dt: number) {
    if (!this.mesh.visible) return
    this.mesh.rotation.y += dt * 1.4
    this.follow()
    this.trail -= dt
    if (this.trail > 0 || this.clock.isSkipping) return
    this.trail = 0.05
    this.shards.burst({ at: this.mesh.position, count: 2, speed: 0.7, size: 0.09 + this.power * 0.008, life: 0.8, gravity: 0.5, colors: ['#ff9fe6', '#b02bd0'], shape: 'glass', box: [0.2, 0.2, 0.1] })
  }

  /** 砸中或被截断时炸开。 */
  async burst(dir?: THREE.Vector3) {
    if (!this.mesh.visible) return
    const at = this.mesh.position.clone()
    this.mesh.visible = false
    if (this.lamp) this.lamp.power = 0
    this.lamp = null
    const n = 40 + this.power * 9
    this.shards.burst({ at, count: n, dir, spread: dir ? 0.85 : 1, speed: 5 + this.power * 0.4, size: 0.2, life: 1, gravity: 5, colors: ['#ffc4f2', '#e0389e', '#7a1fd0', '#ffffff'], shape: 'glass' })
  }

  hide() {
    this.mesh.visible = false
    if (this.lamp) this.lamp.power = 0
    this.lamp = null
  }

  dispose() {
    this.mesh.geometry.dispose()
    this.mesh.material.dispose()
  }
}
