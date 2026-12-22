import * as THREE from 'three'
import type { Assets } from '../core/assets'
import { placeholder } from '../core/assets'
import type { StageClock } from '../core/clock'
import { inOutQuad, kick, lerp, outCubic } from '../core/ease'
import { COLOR, NOISE, SHARDS } from '../core/glsl'
import type { Ambience } from './ambience'
import { SIDES, SILL_Y, WINDOWS_PER_CAMP, WINDOW_HEIGHT, WINDOW_WIDTH, wallSpot, type Side } from './layout'

const GLASS_VERT = /* glsl */ `
varying vec2 vUv; varying vec3 vWorld;
void main() { vUv = uv; vec4 w = modelMatrix * vec4(position, 1.); vWorld = w.xyz; gl_Position = projectionMatrix * viewMatrix * w; }
`

/** 窗内人像：把合成者的立绘按双色调画进玻璃，粗轮廓正好充当铅条。 */
const FIGURE = /* glsl */ `
uniform sampler2D uFigure; uniform vec4 uFigureBox; uniform float uFigureOn;
vec4 figureAt(vec2 uv, float bias) {
  vec2 f = (uv - uFigureBox.xy) / uFigureBox.zw;
  if (uFigureOn < .5 || f.x < 0. || f.x > 1. || f.y < 0. || f.y > 1.) return vec4(0.);
  return texture2D(uFigure, f, bias);
}
`

const GLASS_FRAG = /* glsl */ `
varying vec2 vUv; varying vec3 vWorld;
uniform sampler2D uMap; uniform float uLit, uFill, uRed, uTime, uDim, uSurge, uSeed;
${NOISE}
${SHARDS}
${COLOR}
${FIGURE}
void main() {
  vec4 t = texture2D(uMap, vUv);
  if (t.a < .22) discard;
  float glass = smoothstep(.62, .95, t.a);
  vec3 sheet = campGlass(t.rgb, uRed);
  vec4 fig = figureAt(vUv, 0.);
  float l = luma(fig.rgb);
  // 人像区域：暗线保持为铅条，其余染成阵营色，留一点原色让人认得出是谁。
  // 人像也切成一块块玻璃：同一块里明暗一致，块与块之间有细铅条。
  Pane pn = pane(vUv * vec2(10.5, 28.6)); vec4 cell = figureAt(pn.center / vec2(10.5, 28.6), 2.);
  float lc = mix(l, luma(cell.rgb / max(cell.a, .3)), .45);
  vec3 cool = mix(vec3(.008, .035, .24), vec3(.2, .58, .98), smoothstep(.01, .5, lc)); cool = mix(cool, vec3(.62, .86, 1.), smoothstep(.5, .95, lc));
  vec3 warm = mix(vec3(.2, .006, .02), vec3(.95, .2, .2), smoothstep(.01, .5, lc)); warm = mix(warm, vec3(1., .74, .58), smoothstep(.5, .95, lc));
  vec3 person = mix(mix(cool, warm, uRed), fig.rgb * .8, .26) * (.72 + .42 * pn.id);
  person *= mix(.35, 1., smoothstep(.008, .03, pn.edge));
  float halo = smoothstep(.012, .0, abs(length((vUv - vec2(.5, uFigureBox.y + uFigureBox.w * .905)) * vec2(1., 2.72)) - .2)) * uFigureOn;
  float inkLine = smoothstep(.055, .012, l) * fig.a;
  sheet = mix(sheet, person, fig.a);
  sheet = mix(sheet, mix(vec3(.6, .85, 1.1), vec3(1.2, .72, .42), uRed), halo * (1. - fig.a));
  glass = mix(glass, 1. - inkLine * .92, fig.a * .9);

  // 熔融玻璃从窗底往上涨，液面有起伏和最亮的一线。
  float level = uFill * 1.12 - .04 + (vnoise(vec2(vUv.x * 7., uTime * 1.7 + uSeed)) - .5) * .05 * step(uFill, .999);
  float filled = smoothstep(level + .006, level - .006, vUv.y);
  float front = exp(-abs(vUv.y - level) * 55.) * step(.001, uFill) * step(uFill, .999);

  float breathe = .94 + .06 * sin(uTime * .7 + uSeed * 3.) + .05 * vnoise(vec2(vUv.x * 3. + uSeed, uTime * .25));
  float up = mix(.82, 1.12, vUv.y);
  vec3 lit = sheet * (1.42 * breathe * up + uSurge * 2.2);
  // 未点亮时玻璃是暗的，能透出后面的星空。
  vec3 unlit = campGlass(t.rgb, uRed) * .055 + vec3(.006, .009, .024);
  float on = filled * uLit;
  vec3 color = mix(unlit, lit, on) + mix(vec3(.5, .9, 1.4), vec3(1.6, .7, .35), uRed) * front * 2.6;
  vec3 lead = vec3(.007, .008, .016) + mix(vec3(.05, .13, .34), vec3(.34, .04, .08), uRed) * on * .16;
  color = mix(lead, color, glass);
  float alpha = mix(1., mix(.5, 1., max(on, front)), glass);
  gl_FragColor = vec4(color * (1. - uDim * .8), alpha);
}
`

/** 投在地上的窗影：同一张窗按光线方向拉长。 */
const SPILL_FRAG = /* glsl */ `
varying vec2 vUv; varying vec3 vWorld;
uniform sampler2D uMap; uniform float uLit, uFill, uRed, uTime, uDim, uSurge;
${COLOR}
${FIGURE}
void main() {
  vec4 t = texture2D(uMap, vUv, 1.6);
  vec3 pane = campGlass(t.rgb, uRed) * smoothstep(.45, .95, t.a);
  vec4 fig = figureAt(vUv, 1.6);
  float l = luma(fig.rgb);
  pane = mix(pane, mix(vec3(.45, .8, 1.2), vec3(1.2, .55, .45), uRed) * smoothstep(.02, .5, l), fig.a * .85);
  float fade = smoothstep(1., .55, vUv.y) * smoothstep(0., .06, vUv.y) * smoothstep(.0, .1, vUv.x) * smoothstep(1., .9, vUv.x);
  float on = uLit * smoothstep(vUv.y - .02, vUv.y + .02, uFill * 1.05);
  gl_FragColor = vec4(pane * fade * on * (1.05 + uSurge * 1.4) * (1. - uDim * .85), 1.);
}
`

const BEAM_FRAG = /* glsl */ `
varying vec2 vUv; varying vec3 vWorld;
uniform float uLit, uRed, uTime, uDim, uSurge, uSeed;
${NOISE}
void main() {
  float streak = .45 + .55 * vnoise(vec2(vUv.x * 9. + uSeed * 5., uTime * .08));
  float body = smoothstep(0., .22, vUv.x) * smoothstep(1., .78, vUv.x);
  float fall = pow(1. - vUv.y, 1.3) * smoothstep(0., .04, vUv.y);
  float dust = .75 + .5 * vnoise(vWorld.xy * 1.7 + vec2(uTime * .05, -uTime * .07));
  vec3 color = mix(vec3(.16, .46, 1.), vec3(1., .16, .24), uRed);
  gl_FragColor = vec4(color * streak * body * fall * dust * uLit * (.115 + uSurge * .5) * (1. - uDim * .9), 1.);
}
`

export interface WindowState {
  lit: boolean
  /** 合成者的角色 id，窗里会出现他的像 */
  maker?: string
}

class CampWindow {
  readonly group = new THREE.Group()
  readonly material: THREE.ShaderMaterial
  private spill: THREE.ShaderMaterial
  private beam: THREE.ShaderMaterial
  readonly center: THREE.Vector3
  lit = false
  maker?: string
  private mirror: boolean

  constructor(side: Side, index: number, map: THREE.Texture, ambience: Ambience) {
    this.mirror = side === 'right'
    const spot = wallSpot(side, index)
    const { uTime, uDim } = ambience.uniforms
    const shared = {
      uMap: { value: map }, uTime, uDim, uLit: { value: 0 }, uFill: { value: 0 }, uSurge: { value: 0 }, uRed: { value: 0 },
      uSeed: { value: index * 1.37 + (side === 'left' ? 0 : 9) },
      uFigure: { value: placeholder() }, uFigureBox: { value: new THREE.Vector4(0.1, 0.13, 0.8, 0.6) }, uFigureOn: { value: 0 },
    }
    this.material = new THREE.ShaderMaterial({ vertexShader: GLASS_VERT, fragmentShader: GLASS_FRAG, uniforms: shared, transparent: true, side: THREE.DoubleSide })
    this.spill = new THREE.ShaderMaterial({ vertexShader: GLASS_VERT, fragmentShader: SPILL_FRAG, uniforms: shared, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide })
    this.beam = new THREE.ShaderMaterial({ vertexShader: GLASS_VERT, fragmentShader: BEAM_FRAG, uniforms: shared, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide })

    const pane = new THREE.Mesh(new THREE.PlaneGeometry(WINDOW_WIDTH, WINDOW_HEIGHT), this.material)
    pane.position.copy(spot.position)
    pane.position.y = SILL_Y + WINDOW_HEIGHT / 2
    pane.rotation.y = spot.yaw
    pane.renderOrder = -20
    this.center = pane.position.clone()
    this.group.add(pane)

    // 光线方向：朝殿内斜向下。地上的窗影是窗沿这个方向的投影。
    const right = new THREE.Vector3().crossVectors(new THREE.Vector3(0, 1, 0), spot.normal).normalize()
    const run = spot.normal.clone().multiplyScalar(0.74).addScaledVector(spot.along, -0.16)
    const base = spot.position.clone()
    const at = (u: number, y: number, k: number) => base.clone().addScaledVector(right, (u - 0.5) * WINDOW_WIDTH).addScaledVector(run, y * k).setY(y * (1 - k))
    const quad = (a: THREE.Vector3, b: THREE.Vector3, c: THREE.Vector3, d: THREE.Vector3, material: THREE.ShaderMaterial, order: number) => {
      const geometry = new THREE.BufferGeometry()
      geometry.setAttribute('position', new THREE.Float32BufferAttribute([a, b, c, d].flatMap(p => [p.x, p.y, p.z]), 3))
      geometry.setAttribute('uv', new THREE.Float32BufferAttribute([0, 0, 1, 0, 0, 1, 1, 1], 2))
      geometry.setIndex([0, 1, 2, 1, 3, 2])
      const mesh = new THREE.Mesh(geometry, material)
      mesh.renderOrder = order
      mesh.frustumCulled = false
      this.group.add(mesh)
      return mesh
    }
    const top = SILL_Y + WINDOW_HEIGHT * 0.92
    const floor = quad(at(0, SILL_Y, 1), at(1, SILL_Y, 1), at(0, top, 1), at(1, top, 1), this.spill, -8)
    floor.position.y = 0.012 + index * 0.001
    floor.userData.floorOnly = true
    for (const y of [SILL_Y + WINDOW_HEIGHT * 0.86, SILL_Y + WINDOW_HEIGHT * 0.52]) {
      const beam = quad(at(0.02, y, 0), at(0.98, y, 0), at(0.02, y, 1), at(0.98, y, 1), this.beam, 6)
      beam.userData.noReflect = true
    }
  }

  setRed(red: boolean) {
    this.material.uniforms.uRed!.value = red ? 1 : 0
  }

  setFigure(texture: THREE.Texture | null, bounds?: [number, number, number, number]) {
    const u = this.material.uniforms
    u.uFigureOn!.value = texture ? 1 : 0
    if (!texture) return
    u.uFigure!.value = texture
    const image = texture.image as { width?: number; height?: number } | undefined
    const aspect = image?.width && image.height ? image.width / image.height : 0.75
    // 人像高度固定占窗的六成多，宽度按原图比例换算到窗的坐标。
    const h = 0.66, w = h * aspect / (WINDOW_WIDTH / WINDOW_HEIGHT)
    const shift = bounds ? (0.5 - (bounds[0] + bounds[2]) / 2) * w : 0
    // 右墙的人像朝左，与场上的站位一致。
    if (this.mirror) u.uFigureBox!.value.set(0.5 + w / 2 - shift, 0.115, -w, h)
    else u.uFigureBox!.value.set(0.5 - w / 2 + shift, 0.115, w, h)
  }

  set lamp(v: number) { this.material.uniforms.uLit!.value = v }
  set fill(v: number) { this.material.uniforms.uFill!.value = v }
  get fill() { return this.material.uniforms.uFill!.value as number }
  set surge(v: number) { this.material.uniforms.uSurge!.value = v }
}

export class Windows {
  readonly group = new THREE.Group()
  private camps: Record<Side, CampWindow[]>
  private assets: Assets

  constructor(map: THREE.Texture, ambience: Ambience, assets: Assets) {
    this.assets = assets
    map.wrapS = map.wrapT = THREE.ClampToEdgeWrapping
    this.camps = { left: [], right: [] }
    for (const side of SIDES) for (let i = 0; i < WINDOWS_PER_CAMP; i++) {
      const w = new CampWindow(side, i, map, ambience)
      this.camps[side].push(w)
      this.group.add(w.group)
    }
  }

  setCampColors(leftIsRed: boolean) {
    for (const side of SIDES) for (const w of this.camps[side]) w.setRed((side === 'left') === leftIsRed)
  }

  litCount(side: Side) {
    return this.camps[side].filter(w => w.lit).length
  }

  center(side: Side, index: number) {
    return this.camps[side][Math.max(0, Math.min(WINDOWS_PER_CAMP - 1, index))]!.center
  }

  /** 静态对齐，用于重连与跳过。 */
  sync(side: Side, count: number, makers: (string | undefined)[] = []) {
    this.camps[side].forEach((w, i) => {
      const lit = i < count
      if (w.lit === lit && (!lit || !makers[i] || makers[i] === w.maker)) return
      w.lit = lit
      w.lamp = lit ? 1 : 0
      w.fill = lit ? 1 : 0
      w.surge = 0
      if (lit && makers[i] && makers[i] !== w.maker) void this.paint(w, makers[i]!)
      if (!lit) { w.maker = undefined; w.setFigure(null) }
    })
  }

  private async paint(w: CampWindow, role: string) {
    w.maker = role
    const [texture, rig] = await Promise.all([
      this.assets.texture(`heroes/${role}/idle.webp`),
      this.assets.json<{ poses?: { idle?: { box?: [number, number, number, number] } } }>(`heroes/${role}/rig.json`),
    ])
    if (w.maker === role) w.setFigure(texture, rig?.poses?.idle?.box)
  }

  /** 三块星石熔进窗里，液面从窗底涨到窗顶，再整扇亮起。 */
  async light(clock: StageClock, side: Side, index: number, maker?: string) {
    const w = this.camps[side][index]
    if (!w) return
    w.lit = true
    w.lamp = 1
    if (maker) void this.paint(w, maker)
    await clock.tween(1.5, t => { w.fill = lerp(0, 0.999, t) }, inOutQuad)
    w.fill = 1
    void clock.tween(1.4, t => { w.surge = kick(t) })
  }

  async extinguish(clock: StageClock, side: Side, index: number) {
    const w = this.camps[side][index]
    if (!w) return
    w.lit = false
    await clock.tween(0.8, t => { w.lamp = 1 - t }, outCubic)
    w.fill = 0
  }

  /** 全队窗户一起涨亮，用于胜利。 */
  async surgeAll(clock: StageClock, side: Side, amount: number, seconds: number) {
    const camp = this.camps[side]
    await clock.tween(seconds, t => { for (const w of camp) if (w.lit) w.surge = amount * t }, outCubic)
  }

  /** 供环境光使用：该侧窗的平均亮度。 */
  brightness(side: Side) {
    const camp = this.camps[side]
    return camp.reduce((sum, w) => sum + (w.material.uniforms.uLit!.value as number) * w.fill * (1 + (w.material.uniforms.uSurge!.value as number)), 0) / camp.length
  }
}
