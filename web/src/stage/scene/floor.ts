import * as THREE from 'three'
import { canvasTexture, placeholder } from '../core/assets'
import type { StageClock } from '../core/clock'
import { inOutCubic, lerp } from '../core/ease'
import { NOISE } from '../core/glsl'
import type { Ambience } from './ambience'
import { DIAL_CENTER, DIAL_RADIUS } from './layout'

const FLOOR_RADIUS = 11.5
const FLOOR_CENTER_Z = -2.4

const VERT = /* glsl */ `
varying vec3 vW; varying vec4 vProj; uniform mat4 uMirror;
void main() { vec4 w = modelMatrix * vec4(position, 1.); vW = w.xyz; vProj = uMirror * w; gl_Position = projectionMatrix * viewMatrix * w; }
`
const FRAG = /* glsl */ `
varying vec3 vW; varying vec4 vProj;
uniform sampler2D uReflect, uDial; uniform float uReflectOn, uTime, uDim, uDialGlow, uLeftCandle, uRightCandle, uAngle; uniform vec3 uLeftGlow, uRightGlow, uDialColor; uniform vec2 uDialCenter; uniform float uDialRadius;
${NOISE}
/** 环形铺砖：半径方向一圈圈，圆周方向按圈数分块。返回到铅条的距离与砖的编号。 */
vec3 tiles(vec2 p) {
  float r = length(p); float a = atan(p.y, p.x);
  float ring = floor(r / .92); float n = max(6., floor(6.2831 * (ring + .5) * .92 / 1.05));
  float turn = a / 6.2831 * n + mod(ring, 2.) * .5;
  float dr = min(fract(r / .92), 1. - fract(r / .92)) * .92;
  float da = min(fract(turn), 1. - fract(turn)) / n * 6.2831 * r;
  return vec3(min(dr, da), ring, floor(turn));
}
void main() {
  vec2 p = vW.xz; vec3 v = normalize(cameraPosition - vW);
  vec3 t = tiles(p - vec2(0., ${FLOOR_CENTER_Z.toFixed(1)}));
  float id = hash21(t.yz + 3.1);
  float aa = max(fwidth(t.x), .002);
  float lead = 1. - smoothstep(.012, .012 + aa * 1.6, t.x);
  // 每块地砖微微不平，倒影在砖缝处错开，看起来是一块块手工玻璃。
  vec2 warp = (hash22(t.yz) - .5) * .018 + (vec2(vnoise(p * 3.1), vnoise(p * 3.1 + 9.)) - .5) * .008;
  float fres = .2 + .72 * pow(1. - max(v.y, 0.), 3.2);
  vec3 base = mix(vec3(.006, .008, .026), vec3(.013, .015, .05), id);
  vec3 refl = vec3(0.);
  if (uReflectOn > .5) {
    vec2 q = vProj.xy / vProj.w;
    refl = texture2D(uReflect, q + warp, 1.2).rgb * .6 + texture2D(uReflect, q + warp * 1.6 + vec2(0., .006), 3.).rgb * .4;
    refl = min(refl, vec3(2.4));
  }
  float side = smoothstep(-5., 5., vW.x);
  vec3 wash = mix(uLeftGlow, uRightGlow, side) * smoothstep(1.5, 8., abs(vW.x) + max(-vW.z, 0.) * .35) * .022;
  vec3 c = base + refl * fres * (.86 + .28 * id) + wash;
  c += vec3(1., .5, .2) * (mix(uLeftCandle, uRightCandle, side)) * .0035;
  c = mix(c, vec3(.003, .003, .008), lead * .9);

  vec2 d = (p - uDialCenter) / uDialRadius;
  if (dot(d, d) < 1.21) {
    vec4 plate = texture2D(uDial, d * .4545 + .5);
    float ca = cos(uAngle), sa = sin(uAngle);
    float glow = .55 + uDialGlow * 1.5;
    c = mix(c, c * .55, plate.g * .5);
    c += uDialColor * plate.r * glow;
    // 指针：细长的菱形，指向当前行动的人。
    vec2 h = vec2(d.x * ca + d.y * sa, -d.x * sa + d.y * ca);
    float along = h.x; float half_ = .034 * smoothstep(.93, .2, along) * step(-.2, along) * smoothstep(-.2, .02, along);
    float needle = smoothstep(.004, -.004, abs(h.y) - half_);
    float edge = smoothstep(.0, .012, h.y);
    c = mix(c, uDialColor * mix(1.5, .62, edge) * (1. + uDialGlow * 1.4), needle);
  }
  float rim = smoothstep(${(FLOOR_RADIUS - 0.35).toFixed(2)}, ${FLOOR_RADIUS.toFixed(2)}, length(p - vec2(0., ${FLOOR_CENTER_Z.toFixed(1)})));
  c = mix(c, vec3(.05, .09, .2), rim * .8);
  gl_FragColor = vec4(c * (1. - uDim * .72), 1.);
}
`

/** 刻在地上的星盘：同心圆、刻度、星芒和黄道线。用矢量画，近看也清楚。r=金线，g=压暗。 */
function drawDial(ctx: CanvasRenderingContext2D, size: number) {
  const c = size / 2, R = size / 2 / 1.1
  ctx.fillStyle = '#000'
  ctx.fillRect(0, 0, size, size)
  ctx.globalCompositeOperation = 'lighter'
  const line = (alpha: number, width: number) => { ctx.strokeStyle = `rgba(255,0,0,${alpha})`; ctx.lineWidth = width * size / 2048 }
  ctx.fillStyle = 'rgba(0,150,0,1)'
  ctx.beginPath(); ctx.arc(c, c, R, 0, Math.PI * 2); ctx.arc(c, c, R * 0.86, 0, Math.PI * 2, true); ctx.fill()
  for (const [r, w, a] of [[1, 6, 0.95], [0.975, 2, 0.6], [0.86, 4, 0.85], [0.845, 1.5, 0.5], [0.62, 3, 0.7], [0.4, 2, 0.6], [0.2, 4, 0.8], [0.185, 1.5, 0.5]] as const) {
    line(a, w); ctx.beginPath(); ctx.arc(c, c, R * r, 0, Math.PI * 2); ctx.stroke()
  }
  for (let i = 0; i < 120; i++) {
    const a = i / 120 * Math.PI * 2, long = i % 10 === 0, mid = i % 5 === 0
    line(long ? 0.95 : 0.55, long ? 5 : 2)
    ctx.beginPath(); ctx.moveTo(c + Math.cos(a) * R * 0.975, c + Math.sin(a) * R * 0.975)
    const r = long ? 0.88 : mid ? 0.92 : 0.95
    ctx.lineTo(c + Math.cos(a) * R * r, c + Math.sin(a) * R * r); ctx.stroke()
  }
  // 六角星连着六个座位的方向
  line(0.55, 3)
  for (const phase of [0, Math.PI / 3]) {
    ctx.beginPath()
    for (let i = 0; i <= 3; i++) { const a = phase + i * Math.PI * 2 / 3 + Math.PI / 6; ctx[i ? 'lineTo' : 'moveTo'](c + Math.cos(a) * R * 0.86, c + Math.sin(a) * R * 0.86) }
    ctx.stroke()
  }
  // 八芒星，与牌背同形
  for (let i = 0; i < 8; i++) {
    const a = i / 8 * Math.PI * 2, r = (i % 2 ? 0.44 : 0.6) * R
    const tip = [c + Math.cos(a) * r, c + Math.sin(a) * r] as const
    for (const s of [-1, 1]) {
      const b = a + s * Math.PI / 8, k = 0.17 * R
      ctx.fillStyle = `rgba(${s > 0 ? 150 : 58},0,0,1)`
      ctx.beginPath(); ctx.moveTo(c, c); ctx.lineTo(...tip); ctx.lineTo(c + Math.cos(b) * k, c + Math.sin(b) * k); ctx.closePath(); ctx.fill()
      line(0.9, 2.4); ctx.stroke()
    }
  }
  // 偏心的黄道圈与星座连线
  line(0.4, 2)
  for (const [x, y, r] of [[0.13, -0.08, 0.5], [-0.16, 0.1, 0.46]] as const) { ctx.beginPath(); ctx.arc(c + x * R, c + y * R, r * R, 0, Math.PI * 2); ctx.stroke() }
  const star = (x: number, y: number, r: number) => { ctx.fillStyle = 'rgba(255,0,0,1)'; ctx.beginPath(); ctx.arc(c + x * R, c + y * R, r * size / 2048, 0, Math.PI * 2); ctx.fill() }
  const signs = [[[0.68, 0.18], [0.74, 0.32], [0.66, 0.42], [0.56, 0.5]], [[-0.7, -0.12], [-0.72, -0.3], [-0.6, -0.42], [-0.5, -0.36]], [[0.12, -0.72], [0.28, -0.7], [0.4, -0.6]], [[-0.16, 0.7], [-0.3, 0.72], [-0.42, 0.62], [-0.36, 0.52]]]
  for (const points of signs) {
    line(0.45, 2); ctx.beginPath()
    points.forEach(([x, y], i) => ctx[i ? 'lineTo' : 'moveTo'](c + x! * R, c + y! * R)); ctx.stroke()
    points.forEach(([x, y], i) => star(x!, y!, i % 2 ? 7 : 11))
  }
}

export class Floor {
  readonly mesh: THREE.Mesh<THREE.BufferGeometry, THREE.ShaderMaterial>
  private angle = 0
  private mirrorCamera = new THREE.PerspectiveCamera()
  private mirrorMatrix = new THREE.Matrix4()
  private target: THREE.WebGLRenderTarget | null = null

  constructor(ambience: Ambience) {
    const { uTime, uDim, uLeftGlow, uRightGlow, uLeftCandle, uRightCandle } = ambience.uniforms
    const size = 2048
    const material = new THREE.ShaderMaterial({
      vertexShader: VERT, fragmentShader: FRAG,
      uniforms: {
        uTime, uDim, uLeftGlow, uRightGlow, uLeftCandle, uRightCandle,
        uReflect: { value: placeholder() }, uReflectOn: { value: 0 }, uMirror: { value: this.mirrorMatrix },
        uDial: { value: canvasTexture(size, size, ctx => drawDial(ctx, size), false) },
        uDialCenter: { value: new THREE.Vector2(DIAL_CENTER.x, DIAL_CENTER.z) }, uDialRadius: { value: DIAL_RADIUS },
        uDialGlow: { value: 0 }, uDialColor: { value: new THREE.Color('#ffc56a') }, uAngle: { value: 0 },
      },
    })
    this.mesh = new THREE.Mesh(new THREE.CircleGeometry(FLOOR_RADIUS, 72).rotateX(-Math.PI / 2).translate(0, 0, FLOOR_CENTER_Z), material)
    this.mesh.renderOrder = -40
    this.mesh.userData.noReflect = true
  }

  get uniforms() {
    return this.mesh.material.uniforms
  }

  /** 指针转向某个座位，走较短的一边。 */
  async point(clock: StageClock, to: THREE.Vector3, seconds = 0.7) {
    const target = Math.atan2(to.z - DIAL_CENTER.z, to.x - DIAL_CENTER.x)
    let delta = (target - this.angle) % (Math.PI * 2)
    if (delta > Math.PI) delta -= Math.PI * 2
    if (delta < -Math.PI) delta += Math.PI * 2
    const from = this.angle
    this.angle = from + delta
    await clock.tween(seconds, t => {
      this.uniforms.uAngle!.value = lerp(from, from + delta, t)
      this.uniforms.uDialGlow!.value = Math.sin(t * Math.PI) * 0.8
    }, inOutCubic)
  }

  setReflectionSize(width: number, height: number) {
    this.target?.dispose()
    this.target = null
    this.uniforms.uReflectOn!.value = 0
    if (width < 8) return
    this.target = new THREE.WebGLRenderTarget(width, height, {
      type: THREE.HalfFloatType, generateMipmaps: true, minFilter: THREE.LinearMipmapLinearFilter, magFilter: THREE.LinearFilter, samples: 0,
    })
    this.uniforms.uReflect!.value = this.target.texture
    this.uniforms.uReflectOn!.value = 1
  }

  /** 从地面下方的镜像机位再画一遍场景，作为地面倒影。 */
  renderReflection(renderer: THREE.WebGLRenderer, scene: THREE.Scene, camera: THREE.PerspectiveCamera) {
    if (!this.target) return
    const m = this.mirrorCamera
    const position = camera.position.clone().setY(-camera.position.y)
    const forward = new THREE.Vector3(0, 0, -1).applyQuaternion(camera.quaternion)
    const up = new THREE.Vector3(0, 1, 0).applyQuaternion(camera.quaternion)
    m.position.copy(position)
    m.up.copy(up).setY(-up.y)
    m.lookAt(position.clone().add(forward.setY(-forward.y)))
    m.projectionMatrix.copy(camera.projectionMatrix)
    m.projectionMatrixInverse.copy(camera.projectionMatrixInverse)
    m.updateMatrixWorld()
    this.mirrorMatrix.set(0.5, 0, 0, 0.5, 0, 0.5, 0, 0.5, 0, 0, 0.5, 0.5, 0, 0, 0, 1).multiply(m.projectionMatrix).multiply(m.matrixWorldInverse)
    const hidden: THREE.Object3D[] = []
    scene.traverse(object => {
      if (object.visible && (object.userData.noReflect || object.userData.floorOnly)) { object.visible = false; hidden.push(object) }
    })
    renderer.setRenderTarget(this.target)
    renderer.setClearColor(0x04050f, 1)
    renderer.clear()
    renderer.render(scene, m)
    for (const object of hidden) object.visible = true
  }

  dispose() {
    this.target?.dispose()
    this.mesh.geometry.dispose()
    this.mesh.material.dispose()
  }
}
