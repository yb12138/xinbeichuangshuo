import * as THREE from 'three'
import type { Assets } from '../core/assets'
import { placeholder } from '../core/assets'
import type { StageClock } from '../core/clock'
import { inOutQuad, inQuad, lerp, outBack, outCubic, outExpo, outQuad, pulse } from '../core/ease'
import { COLOR, NOISE, SHARDS } from '../core/glsl'
import { MAX_LIGHTS, type LightRig } from '../core/lights'
import type { Regalia } from '../fx/regalia'
import type { Ambience } from '../scene/ambience'
import { sign, type Side } from '../scene/layout'
import { orderAt } from '../fx/effects'
import { HERO_HEIGHT, POSES, defaultRig, type HeroRig, type PoseName, type PoseRig } from './rig'

const MAX_FLUTTER = 6

const VERT = /* glsl */ `
varying vec2 vUv; varying vec3 vWorld;
uniform vec2 uSize, uFeet; uniform vec4 uFlutter[${MAX_FLUTTER}]; uniform vec3 uHead; uniform vec2 uChest;
uniform float uTime, uSeed, uFacing, uBreath, uSway, uLean, uSquash, uFlutterGain, uTurn;
void main() {
  vUv = vec2(uv.x, 1. - uv.y);
  vec2 p = vUv; float t = uTime + uSeed * 6.283;
  // 头发、披风、飘带：以控制点为中心，越靠近末端摆得越大。
  vec2 wind = vec2(0.);
  for (int i = 0; i < ${MAX_FLUTTER}; i++) {
    vec4 f = uFlutter[i]; if (f.z <= 0.) continue;
    float d = distance(p * vec2(1., uSize.y / uSize.x), f.xy * vec2(1., uSize.y / uSize.x)) / f.z;
    float w = 1. - smoothstep(0., 1., d); w *= w;
    float ph = t * (1.5 + float(i) * .23) + float(i) * 1.9 - d * 2.2;
    wind += vec2(sin(ph), cos(ph * .83) * .55) * f.w * w;
  }
  float up = clamp((uFeet.y - p.y) / max(uFeet.y - uHead.y, .01), -.2, 1.3);
  float breath = sin(t * 1.9 * uBreath) * .5 + .5;
  vec2 q = (vec2(p.x, p.y) - uFeet) * uSize; q.y = -q.y;
  q += wind * uSize.y * uFlutterGain * vec2(1., -1.);
  // 呼吸：胸口微微鼓起，胸以上整体抬一点。
  float chest = exp(-pow((p.y - uChest.y) * 7., 2.));
  q.x += (p.x - uChest.x) * uSize.x * chest * breath * .012 * uBreath;
  q.y += smoothstep(.25, .75, up) * breath * uSize.y * .0055 * uBreath;
  q.x += sin(t * .83) * up * up * uSize.y * .0075 * uSway;
  q.x += uLean * max(up, 0.) * uSize.y * .5;
  q.y *= 1. + uSquash; q.x *= 1. - uSquash * .55;
  q.x *= uFacing * uTurn;
  vec4 w = modelMatrix * vec4(q, 0., 1.); vWorld = w.xyz;
  gl_Position = projectionMatrix * viewMatrix * w;
}
`

const FRAG = /* glsl */ `
varying vec2 vUv; varying vec3 vWorld;
uniform sampler2D uMap, uNormal; uniform vec2 uSize;
uniform vec4 uLightPos[${MAX_LIGHTS}]; uniform vec3 uLightColor[${MAX_LIGHTS}]; uniform vec3 uAmbient, uCamp, uFlashColor, uOutlineColor, uTint;
uniform float uFacing, uOpacity, uDim, uSilhouette, uFlash, uGlass, uBurst, uVeil, uOutline, uTime, uSeed, uShade;
${NOISE}
${SHARDS}
${COLOR}
float alphaAt(vec2 uv) { return uv.x < 0. || uv.x > 1. || uv.y < 0. || uv.y > 1. ? 0. : texture2D(uMap, vec2(uv.x, 1. - uv.y)).a; }
void main() {
  vec2 uv = vUv; vec2 suv = vec2(uv.x, 1. - uv.y);
  vec4 tex = texture2D(uMap, suv); float alpha = tex.a; vec3 base = tex.rgb;
  vec2 px = vec2(uSize.y / uSize.x, 1.);
  float glow = 0.;

  Pane pn = Pane(vec2(0.), 1., 0.);
  if (uGlass > 0. || uBurst > 0. || uVeil > 0.) pn = pane(uv * vec2(uSize.x / uSize.y, 1.) * 21. + uSeed * 9.);
  if (uBurst > 0.) {
    // 从胸口向外一块块剥落
    float order = pn.id * .55 + distance(uv, vec2(.5, .42)) * .75;
    if (order < uBurst * 1.25) discard;
    glow += smoothstep(.16, .0, order - uBurst * 1.25) * 2.2;
  }

  vec3 N = texture2D(uNormal, suv).xyz * 2. - 1.; N.x *= uFacing; N = normalize(N);
  vec3 light = uAmbient * uShade; vec3 P = vWorld + vec3(0., 0., .16); vec3 rimSum = vec3(0.);
  for (int i = 0; i < ${MAX_LIGHTS}; i++) {
    vec3 L = uLightPos[i].xyz - P; float d = length(L); L /= d; float r = uLightPos[i].w;
    float att = 1. / (1. + d * d / (r * r) * 1.35);
    float nl = dot(N, L);
    // 三档硬边明暗，与画稿的赛璐珞阴影一致。
    float ramp = smoothstep(-.02, .06, nl) * .22 + smoothstep(.3, .37, nl) * .4 + smoothstep(.62, .68, nl) * .38;
    light += uLightColor[i] * ramp * att;
    // 轮廓光：朝灯的方向挪一小步，若已在人物外面，这里就是受光的边。
    vec2 dir = normalize(vec2(L.x * uFacing, -L.y) + 1e-4) * px;
    float edge = 1. - alphaAt(uv + dir * .0062);
    float behind = smoothstep(.35, -.45, L.z);
    rimSum += uLightColor[i] * edge * att * (.12 + behind * 2.1);
  }
  vec3 color = base * light * uTint + rimSum * (.1 + base * .8) * alpha;

  if (uGlass > 0.) {
    // 玻璃像：每块取中心的颜色，块与块之间是铅条，光从背后透过来。
    vec2 c = (pn.center - uSeed * 9.) / 21. * vec2(uSize.y / uSize.x, 1.);
    vec4 g = texture2D(uMap, vec2(c.x, 1. - c.y), 2.5); vec3 gc = g.a > .02 ? g.rgb / max(g.a, .25) : base;
    float l = luma(gc);
    vec3 pane_ = mix(gc, uCamp * (.25 + l * 2.1) + l * .35, .5) * (.75 + .5 * pn.id) * (.9 + .25 * vnoise(uv * 70.));
    float lead = 1. - smoothstep(.012, .05, pn.edge);
    float sheen = pow(max(0., sin((uv.x * .9 + uv.y * .5 + pn.id * .12) * 9. - uTime * .55)), 22.);
    pane_ = pane_ * 1.18 + vec3(.8, .9, 1.) * sheen * .4;
    pane_ = mix(pane_, vec3(.006, .007, .014) + uCamp * .02, max(lead, smoothstep(.07, .02, luma(base)) * .7));
    color = mix(color, pane_, uGlass);
  }
  if (uVeil > 0.) {
    // 潜行：身体变成几乎透明的玻璃，只剩轮廓和切面反光。
    float rim = 1. - min(min(alphaAt(uv + vec2(.007, 0.) * px), alphaAt(uv - vec2(.007, 0.) * px)), min(alphaAt(uv + vec2(0., .007)), alphaAt(uv - vec2(0., .007))));
    float cut = (1. - smoothstep(.0, .03, pn.edge)) * .4;
    float shimmer = pow(max(0., sin(uv.y * 14. + pn.id * 5. - uTime * 1.3)), 10.);
    vec3 ghost = mix(uCamp, vec3(.8, .95, 1.), .55) * (rim * 1.7 + cut * .55 + shimmer * .35) + base * .12;
    color = mix(color, ghost, uVeil);
    alpha *= mix(1., clamp(rim * .95 + cut * .5 + shimmer * .3 + .13, 0., 1.), uVeil);
  }

  vec3 shadow = vec3(.004, .005, .016) * alpha + rimSum * .32 * alpha;
  color = mix(color, shadow, uSilhouette);
  color *= 1. - uDim * .72;
  color = mix(color, uFlashColor * (.8 + luma(base) * .9), uFlash) + uFlashColor * glow;

  if (uOutline > 0.) {
    float around = 0.;
    for (int i = 0; i < 10; i++) { float a = float(i) * .6283; around = max(around, alphaAt(uv + vec2(cos(a), sin(a)) * px * .0095)); }
    float line = around * (1. - alpha);
    color = mix(color, uOutlineColor * 1.9, line * uOutline); alpha = max(alpha, line * uOutline);
  }
  alpha *= uOpacity;
  if (alpha < .004) discard;
  gl_FragColor = vec4(color, alpha);
}
`

const RING_FRAG = /* glsl */ `
varying vec2 vUv; uniform float uTime, uMode, uHover, uActive; uniform vec3 uColor, uCamp;
void main() {
  vec2 p = (vUv - .5) * 2.; float r = length(p); float a = atan(p.y, p.x);
  float shade = smoothstep(.62, .0, r) * .62;
  float base = smoothstep(.02, .0, abs(r - .6)) * .5 + smoothstep(.06, .0, abs(r - .6)) * .16;
  float dash = step(.35, fract(a * 6. / 6.2831 + uTime * .1));
  float pick = (smoothstep(.022, .0, abs(r - .74)) * dash * 1.5 + smoothstep(.16, .0, abs(r - .74)) * .3) * (.75 + .25 * sin(uTime * 4.));
  float full = smoothstep(.03, .0, abs(r - .74)) * 2. + smoothstep(.76, .3, r) * .28;
  vec3 c = uCamp * base * (.55 + uActive * 1.5);
  c += uColor * (pick * step(.5, uMode) * (1. - uHover) + full * uHover);
  c += uCamp * uActive * smoothstep(.7, .1, r) * .14;
  gl_FragColor = vec4(c, shade * (1. - step(.5, uMode) * .5));
}
`

interface PoseArt { map: THREE.Texture; normal: THREE.Texture; rig: PoseRig }

export type HeroMood = 'rest' | 'ready' | 'guard' | 'strain' | 'watch'

/** 一名站在台上的角色：贴图平面 + 残影平面 + 脚下光圈。 */
export class Hero {
  readonly group = new THREE.Group()
  readonly side: Side
  readonly facing: number
  readonly home: THREE.Vector3
  private body: THREE.Mesh<THREE.PlaneGeometry, THREE.ShaderMaterial>
  private ghost: THREE.Mesh<THREE.PlaneGeometry, THREE.ShaderMaterial>
  readonly ring: THREE.Mesh<THREE.PlaneGeometry, THREE.ShaderMaterial>
  regalia!: Regalia
  private art: Partial<Record<PoseName, PoseArt>> = {}
  private assets: Assets
  private clock: StageClock
  pose: PoseName = 'idle'
  roleId = ''
  form = ''
  mood: HeroMood = 'rest'
  private lean = 0
  private leanTarget = 0
  private loadToken = 0
  /** 角色当前离开原位的距离；镜头与特效都以 group.position 为准。 */
  ready: Promise<void> = Promise.resolve()

  constructor(deps: { assets: Assets; clock: StageClock; ambience: Ambience; lights: LightRig }, side: Side, home: THREE.Vector3, seed: number) {
    this.assets = deps.assets
    this.clock = deps.clock
    this.side = side
    this.facing = -sign(side)
    this.home = home.clone()
    const geometry = new THREE.PlaneGeometry(1, 1, 18, 26)
    const make = () => new THREE.ShaderMaterial({
      vertexShader: VERT, fragmentShader: FRAG, transparent: true, depthWrite: false, side: THREE.DoubleSide,
      uniforms: {
        uTime: deps.ambience.uniforms.uTime, ...deps.lights.uniforms,
        uMap: { value: placeholder() }, uNormal: { value: placeholder(true) }, uSize: { value: new THREE.Vector2(1.9, 2.6) }, uFeet: { value: new THREE.Vector2(0.5, 0.95) },
        uFlutter: { value: Array.from({ length: MAX_FLUTTER }, () => new THREE.Vector4()) }, uHead: { value: new THREE.Vector3(0.5, 0.12, 0.07) }, uChest: { value: new THREE.Vector2(0.5, 0.35) },
        uSeed: { value: seed }, uFacing: { value: this.facing }, uBreath: { value: 1 }, uSway: { value: 1 }, uLean: { value: 0 }, uSquash: { value: 0 }, uFlutterGain: { value: 1 }, uTurn: { value: 1 },
        uCamp: { value: new THREE.Color('#2c7dff') }, uOpacity: { value: 1 }, uDim: { value: 0 }, uSilhouette: { value: 0 }, uFlash: { value: 0 }, uFlashColor: { value: new THREE.Color(1, 1, 1) },
        uGlass: { value: 0 }, uBurst: { value: 0 }, uVeil: { value: 0 }, uOutline: { value: 0 }, uOutlineColor: { value: new THREE.Color('#ffe2a0') }, uTint: { value: new THREE.Color(1, 1, 1) }, uShade: { value: 1 },
      },
    })
    this.body = new THREE.Mesh(geometry, make())
    this.ghost = new THREE.Mesh(geometry, make())
    this.body.frustumCulled = this.ghost.frustumCulled = false
    this.ghost.visible = false
    this.ghost.userData.noReflect = true
    this.body.visible = false
    this.ring = new THREE.Mesh(new THREE.PlaneGeometry(2.5, 2.5).rotateX(-Math.PI / 2), new THREE.ShaderMaterial({
      vertexShader: 'varying vec2 vUv; void main() { vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.); }',
      fragmentShader: RING_FRAG, transparent: true, depthWrite: false, blending: THREE.CustomBlending, blendSrc: THREE.OneFactor, blendDst: THREE.OneMinusSrcAlphaFactor,
      uniforms: { uTime: deps.ambience.uniforms.uTime, uMode: { value: 0 }, uHover: { value: 0 }, uActive: { value: 0 }, uColor: { value: new THREE.Color('#ffd27a') }, uCamp: { value: new THREE.Color('#2c7dff') } },
    }))
    this.ring.position.y = 0.02
    this.ring.renderOrder = -5
    this.ring.userData.floorOnly = true
    this.group.add(this.ring, this.ghost, this.body)
    this.group.position.copy(home)
  }

  get uniforms() {
    return this.body.material.uniforms
  }

  wear(regalia: Regalia) {
    this.regalia = regalia
    this.group.add(regalia.group)
  }

  setCamp(color: THREE.Color) {
    this.uniforms.uCamp!.value.copy(color)
    this.ghost.material.uniforms.uCamp!.value.copy(color)
    this.ring.material.uniforms.uCamp!.value.copy(color)
    this.regalia?.halo.uniforms.uCamp!.value.copy(color)
  }

  /** 载入角色或形态。先用待机图亮相，其余姿势随后到。 */
  load(roleId: string, form = ''): Promise<void> {
    if (this.roleId === roleId && this.form === form) return this.ready
    this.roleId = roleId
    this.form = form
    const token = ++this.loadToken
    this.ready = (async () => {
      const rig = await this.assets.json<HeroRig>(`heroes/${roleId}/rig.json`)
      const poses = { ...(form ? {} : rig?.poses), ...(form ? rig?.forms?.[form] : {}) }
      const usesForm = !!form && !!rig?.forms?.[form]
      const list = usesForm ? poses : rig?.poses ?? {}
      const next: Partial<Record<PoseName, PoseArt>> = {}
      const fetchPose = async (pose: PoseName) => {
        // 形态只画了待机与出招时，其余姿势沿用形态的待机图，不会变回普通形态的样子。
        const source: PoseName = list[pose] ? pose : usesForm && pose === 'cast' && list.strike ? 'strike' : 'idle'
        const path = `heroes/${roleId}/${usesForm ? `${form}-` : ''}${source}`
        const [map, normal] = await Promise.all([this.assets.texture(`${path}.webp`), this.assets.texture(`${path}.n.webp`, { srgb: false })])
        const image = map.image as { width?: number; height?: number } | undefined
        next[pose] = { map, normal, rig: list[source] ?? defaultRig(image?.width, image?.height) }
      }
      await fetchPose('idle')
      if (token !== this.loadToken) return
      this.art = next
      this.apply('idle')
      this.body.visible = true
      await Promise.all(POSES.filter(p => p !== 'idle').map(fetchPose))
      if (token === this.loadToken && this.pose !== 'idle') this.apply(this.pose)
    })()
    return this.ready
  }

  private bind(material: THREE.ShaderMaterial, art: PoseArt) {
    const u = material.uniforms, { rig } = art
    u.uMap!.value = art.map
    u.uNormal!.value = art.normal
    u.uSize!.value.set(rig.size[0] * rig.unit, rig.size[1] * rig.unit)
    u.uFeet!.value.set(...rig.feet)
    u.uHead!.value.set(...rig.head)
    u.uChest!.value.set(...rig.chest)
    const flutter = u.uFlutter!.value as THREE.Vector4[]
    flutter.forEach((v, i) => { const f = rig.flutter[i]; if (f) v.set(...f); else v.set(0, 0, 0, 0) })
  }

  private apply(pose: PoseName) {
    this.pose = pose
    const art = this.art[pose] ?? this.art.idle
    if (art) this.bind(this.body.material, art)
  }

  /** 换姿势：旧姿势留一层残影，新姿势带一点挤压弹开，读起来是一次爆发而不是换图。 */
  setPose(pose: PoseName, options: { smear?: number; snap?: number } = {}) {
    if (pose === this.pose) return
    const old = this.art[this.pose] ?? this.art.idle
    if (old && !this.clock.isSkipping) {
      this.bind(this.ghost.material, old)
      const g = this.ghost.material.uniforms, b = this.uniforms
      for (const key of ['uLean', 'uSquash', 'uGlass', 'uVeil', 'uTurn'] as const) g[key]!.value = b[key]!.value
      this.ghost.visible = true
      g.uFlash!.value = 0.55
      g.uFlashColor!.value.copy(b.uCamp!.value)
      const smear = (options.smear ?? 0.25) * this.facing
      void this.clock.tween(0.16, t => { g.uOpacity!.value = 0.5 * (1 - t); this.ghost.position.x = -smear * t }, outQuad)
        .then(() => { this.ghost.visible = false; this.ghost.position.x = 0 })
    }
    this.apply(pose)
    const snap = options.snap ?? 0.06
    void this.clock.tween(0.26, t => { this.uniforms.uSquash!.value = snap * (1 - outBack(t)) })
  }

  /** 世界坐标里的身体部位，特效与镜头用。 */
  anchor(part: 'head' | 'chest' | 'tip' | 'feet' | 'top'): THREE.Vector3 {
    const rig = (this.art[this.pose] ?? this.art.idle)?.rig ?? defaultRig()
    const [w, h] = [rig.size[0] * rig.unit, rig.size[1] * rig.unit]
    const uv = part === 'head' ? rig.head : part === 'chest' ? rig.chest : part === 'tip' ? rig.tip : part === 'feet' ? rig.feet : [rig.head[0], rig.head[1] - rig.head[2] * 1.3]
    const up = Math.max(0, (rig.feet[1] - uv[1]!) / Math.max(0.01, rig.feet[1] - rig.head[1]))
    return new THREE.Vector3(
      this.group.position.x + ((uv[0]! - rig.feet[0]) * w + (this.uniforms.uLean!.value as number) * up * h * 0.5) * this.facing,
      this.group.position.y + (rig.feet[1] - uv[1]!) * h,
      this.group.position.z + 0.05,
    )
  }

  get height() {
    return HERO_HEIGHT
  }

  /** 某个姿势下，从脚到兵刃尖的水平距离。 */
  reach(pose: PoseName): number {
    const rig = (this.art[pose] ?? this.art.idle)?.rig ?? defaultRig()
    return (rig.tip[0] - rig.feet[0]) * rig.size[0] * rig.unit
  }

  async moveTo(to: THREE.Vector3, seconds: number, ease = outCubic, hop = 0) {
    const from = this.group.position.clone()
    await this.clock.tween(seconds, t => {
      this.group.position.lerpVectors(from, to, t)
      if (hop) this.group.position.y += Math.sin(t * Math.PI) * hop
    }, ease)
  }

  /** 被砸得后仰再站稳。 */
  recoil(strength: number, seconds = 0.42) {
    const back = -this.facing * strength
    const from = this.group.position.clone()
    void this.clock.tween(seconds, t => {
      const k = t < 0.18 ? outExpo(t / 0.18) : 1 - inOutQuad((t - 0.18) / 0.82)
      this.group.position.x = from.x + back * 0.34 * k
      this.uniforms.uLean!.value = this.lean - strength * 0.2 * k
      this.uniforms.uSquash!.value = -0.05 * strength * k
    })
  }

  flash(color: THREE.ColorRepresentation, amount = 0.85, seconds = 0.16) {
    this.uniforms.uFlashColor!.value.set(color)
    void this.clock.tween(seconds, t => { this.uniforms.uFlash!.value = amount * (1 - t) }, inQuad)
  }

  /** 从玻璃像里醒来。 */
  async awaken(seconds = 1.1) {
    const u = this.uniforms
    await this.clock.tween(seconds, t => { u.uGlass!.value = 1 - t; u.uFlash!.value = 0.35 * pulse(t); u.uBreath!.value = t }, inOutQuad)
  }

  /** 旧形态变成玻璃壳剥落，新形态从里面露出来。 */
  async transform(roleId: string, form: string, color: THREE.ColorRepresentation) {
    const old = this.art[this.pose] ?? this.art.idle
    const g = this.ghost.material.uniforms
    if (old) {
      this.bind(this.ghost.material, old)
      g.uGlass!.value = 0; g.uOpacity!.value = 1; g.uFlash!.value = 0; g.uBurst!.value = 0
      this.ghost.visible = true
      this.ghost.renderOrder = this.body.renderOrder + 1
      await this.clock.tween(0.34, t => { g.uGlass!.value = t }, outQuad)
    }
    this.loadToken++
    this.roleId = ''
    await this.load(roleId, form)
    this.flash(color, 0.9, 0.5)
    await this.clock.tween(0.62, t => { g.uBurst!.value = t }, inQuad)
    this.ghost.visible = false
    g.uBurst!.value = 0
    g.uGlass!.value = 0
  }

  setMood(mood: HeroMood) {
    this.mood = mood
    this.leanTarget = mood === 'ready' ? 0.045 : mood === 'guard' ? -0.055 : mood === 'strain' ? 0.075 : mood === 'watch' ? 0.03 : 0
  }

  update(dt: number, camera: THREE.Camera) {
    const u = this.uniforms
    this.lean = lerp(this.lean, this.leanTarget, 1 - Math.exp(-dt * 5))
    if (!this.clock.activeTracks || Math.abs((u.uLean!.value as number) - this.lean) < 0.03) u.uLean!.value = this.lean
    const breath = this.mood === 'strain' ? 1.9 : this.mood === 'ready' ? 1.25 : 1
    if ((u.uGlass!.value as number) < 0.05) u.uBreath!.value = lerp(u.uBreath!.value as number, breath, 1 - Math.exp(-dt * 3))
    // 只绕竖轴转向镜头，脚始终踩在地上。
    const yaw = Math.atan2(camera.position.x - this.group.position.x, camera.position.z - this.group.position.z)
    this.body.rotation.y = this.ghost.rotation.y = yaw * 0.72
    const order = orderAt(this.group.position.z)
    this.body.renderOrder = order
    if (!shelling(this.ghost)) this.ghost.renderOrder = order - 0.02
    this.regalia?.update(dt, order, yaw * 0.72, Math.max(u.uDim!.value as number, (u.uSilhouette!.value as number) * 0.9))
  }

  dispose() {
    this.regalia?.dispose()
    this.body.geometry.dispose()
    this.body.material.dispose()
    this.ghost.material.dispose()
    this.ring.geometry.dispose()
    this.ring.material.dispose()
  }
}

/** 残影正在当变身的玻璃壳用。 */
function shelling(ghost: THREE.Mesh<THREE.PlaneGeometry, THREE.ShaderMaterial>) {
  return (ghost.material.uniforms.uGlass!.value as number) > 0.01 || (ghost.material.uniforms.uBurst!.value as number) > 0
}
