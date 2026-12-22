import * as THREE from 'three'
import type { Ambience } from './ambience'
import { DECK_CENTER } from './layout'

const VERT = /* glsl */ `
attribute float aIndex; varying vec2 vUv; varying vec3 vW; varying vec3 vN; varying float vI;
void main() { vUv = uv; vI = aIndex; vN = normalize(mat3(modelMatrix) * mat3(instanceMatrix) * normal); vec4 w = modelMatrix * instanceMatrix * vec4(position, 1.); vW = w.xyz; gl_Position = projectionMatrix * viewMatrix * w; }
`
const FRAG = /* glsl */ `
varying vec2 vUv; varying vec3 vW; varying vec3 vN; varying float vI; uniform sampler2D uMap; uniform float uTime, uDim, uStir, uShown;
void main() {
  if (vI > uShown) discard;
  vec3 v = normalize(cameraPosition - vW); float f = abs(dot(normalize(vN), v));
  vec3 t = texture2D(uMap, vUv).rgb;
  vec2 e = min(vUv, 1. - vUv); float edge = 1. - smoothstep(.0, .035, min(e.x, e.y * 1.33));
  float wave = pow(max(0., sin(vI * .42 - uTime * 1.4)), 18.);
  vec3 c = t * (.42 + wave * .8 + uStir * 1.6) + vec3(.3, .5, 1.) * edge * (.5 + wave + uStir) + vec3(.25, .4, .9) * pow(1. - f, 3.) * .5;
  gl_FragColor = vec4(c * (1. - uDim * .75), 1.);
}
`
const COUNT = 34

/** 牌库悬在殿心上方，缓缓转动。牌越少，环越稀。 */
export class DeckRing {
  readonly group = new THREE.Group()
  private mesh: THREE.InstancedMesh<THREE.PlaneGeometry, THREE.ShaderMaterial>
  private spin = 0
  private stir = 0
  private shown = COUNT

  constructor(back: THREE.Texture, ambience: Ambience) {
    const { uTime, uDim } = ambience.uniforms
    const geometry = new THREE.PlaneGeometry(0.42, 0.56)
    this.mesh = new THREE.InstancedMesh(geometry, new THREE.ShaderMaterial({
      vertexShader: VERT, fragmentShader: FRAG, side: THREE.DoubleSide,
      uniforms: { uTime, uDim, uMap: { value: back }, uStir: { value: 0 }, uShown: { value: COUNT } },
    }), COUNT)
    const index = new Float32Array(COUNT), m = new THREE.Matrix4(), e = new THREE.Euler(), q = new THREE.Quaternion()
    for (let i = 0; i < COUNT; i++) {
      // 按黄金分割打散消失次序，牌变少时环是均匀变稀，不是缺一段。
      index[i] = (i * 13) % COUNT
      const a = i / COUNT * Math.PI * 2
      m.compose(new THREE.Vector3(Math.sin(a) * 1.95, 0, Math.cos(a) * 1.95), q.setFromEuler(e.set(0, a, 0)), new THREE.Vector3(1, 1, 1))
      this.mesh.setMatrixAt(i, m)
    }
    geometry.setAttribute('aIndex', new THREE.InstancedBufferAttribute(index, 1))
    this.mesh.frustumCulled = false
    this.group.position.copy(DECK_CENTER)
    this.group.rotation.set(0.24, 0, 0.05)
    this.group.add(this.mesh)
  }

  setCount(deck: number) {
    this.shown = Math.ceil(COUNT * Math.min(1, deck / 126))
  }

  /** 发牌时环转快一点、亮一下。 */
  nudge(amount = 1) {
    this.stir = Math.min(1.4, this.stir + amount)
  }

  /** 离某个方向最近的牌的世界坐标，作为飞牌的起点。 */
  source(toward: THREE.Vector3): THREE.Vector3 {
    const a = Math.atan2(toward.x - DECK_CENTER.x, toward.z - DECK_CENTER.z)
    return new THREE.Vector3(Math.sin(a) * 1.95, 0, Math.cos(a) * 1.95).applyEuler(this.group.rotation).add(DECK_CENTER)
  }

  update(dt: number) {
    this.stir = Math.max(0, this.stir - dt * 1.6)
    this.spin += dt * (0.085 + this.stir * 1.3)
    this.mesh.rotation.y = this.spin
    const u = this.mesh.material.uniforms
    u.uStir!.value = this.stir
    u.uShown!.value += (this.shown - u.uShown!.value) * Math.min(1, dt * 3)
  }
}
