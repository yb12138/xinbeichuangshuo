import * as THREE from 'three'
import { NOISE, SHARDS } from './glsl'

export type QualityTier = 'high' | 'medium' | 'low'

interface TierSpec {
  maxPixels: number
  dpr: number
  samples: number
  bloomLevels: number
  reflection: number
  /** 粒子与碎片的数量系数 */
  density: number
}

export const TIERS: Record<QualityTier, TierSpec> = {
  high: { maxPixels: 3_800_000, dpr: 2, samples: 4, bloomLevels: 5, reflection: 0.5, density: 1 },
  medium: { maxPixels: 1_700_000, dpr: 1.5, samples: 2, bloomLevels: 4, reflection: 0.35, density: 0.65 },
  low: { maxPixels: 820_000, dpr: 1, samples: 0, bloomLevels: 3, reflection: 0, density: 0.35 },
}

const QUAD_VERT = /* glsl */ `
varying vec2 vUv;
void main() { vUv = uv; gl_Position = vec4(position.xy, 0., 1.); }
`

const DOWN_FRAG = /* glsl */ `
varying vec2 vUv; uniform sampler2D tMap; uniform vec2 uTexel; uniform float uPrefilter;
vec3 grab(vec2 o) { return min(texture2D(tMap, vUv + o * uTexel).rgb, vec3(24.)); }
void main() {
  vec3 a = grab(vec2(-1., -1.)) + grab(vec2(1., -1.)) + grab(vec2(-1., 1.)) + grab(vec2(1., 1.));
  vec3 b = grab(vec2(-2., 0.)) + grab(vec2(2., 0.)) + grab(vec2(0., -2.)) + grab(vec2(0., 2.));
  vec3 c = grab(vec2(0.)) * .25 + a * .125 + b * .0625;
  if (uPrefilter > 0.) {
    float l = max(c.r, max(c.g, c.b));
    c *= smoothstep(uPrefilter * .75, uPrefilter * 1.9, l);
  }
  gl_FragColor = vec4(c, 1.);
}
`

const UP_FRAG = /* glsl */ `
varying vec2 vUv; uniform sampler2D tMap; uniform vec2 uTexel; uniform float uGain;
void main() {
  vec3 c = texture2D(tMap, vUv).rgb * 4.;
  c += (texture2D(tMap, vUv + vec2(uTexel.x, 0.)).rgb + texture2D(tMap, vUv - vec2(uTexel.x, 0.)).rgb
     + texture2D(tMap, vUv + vec2(0., uTexel.y)).rgb + texture2D(tMap, vUv - vec2(0., uTexel.y)).rgb) * 2.;
  c += texture2D(tMap, vUv + uTexel).rgb + texture2D(tMap, vUv - uTexel).rgb
     + texture2D(tMap, vUv + vec2(uTexel.x, -uTexel.y)).rgb + texture2D(tMap, vUv + vec2(-uTexel.x, uTexel.y)).rgb;
  gl_FragColor = vec4(c / 16. * uGain, 1.);
}
`

const FINAL_FRAG = /* glsl */ `
varying vec2 vUv;
uniform sampler2D tScene, tBloom;
uniform float uBloom, uTime, uAspect, uVignette, uAberration, uSaturation, uBlackout, uFlash, uShatter, uSplit, uSplitAngle, uContrast;
uniform vec3 uFlashColor, uTint;
uniform vec2 uSplitCenter;
${NOISE}
${SHARDS}
vec3 toSrgb(vec3 c) { return mix(12.92 * c, 1.055 * pow(max(c, 0.), vec3(1. / 2.4)) - .055, step(.0031308, c)); }
/** 只压高光，中间调保持画稿原色。 */
vec3 shoulder(vec3 c) { vec3 x = max(c - .72, 0.); return min(c, .72) + .28 * (1. - exp(-x / .36)); }
void main() {
  vec2 uv = vUv; float seam = 0.;
  if (uSplit > 0.) {
    vec2 n = vec2(-sin(uSplitAngle), cos(uSplitAngle)); vec2 d = vec2(n.y, -n.x);
    float side = dot((uv - uSplitCenter) * vec2(uAspect, 1.), n);
    float s = side > 0. ? 1. : -1.;
    uv += (d * s * .055 * uSplit + n * -s * .012 * uSplit) / vec2(uAspect, 1.);
    seam = exp(-abs(side) * 160.) * uSplit * 3.2 + exp(-abs(side) * 24.) * uSplit * .5;
  }
  if (uShatter > 0.) {
    Pane p = pane(vec2(uv.x * uAspect, uv.y) * 5.2);
    vec2 toward = (hash22(p.center * 7.1) - .5) * uShatter * .09;
    uv += toward / vec2(uAspect, 1.);
    seam += smoothstep(.022, .0, p.edge) * uShatter * .8;
  }
  vec2 c = vUv - .5; vec3 col;
  if (uAberration > 0.) {
    vec2 o = c * uAberration * .03;
    col = vec3(texture2D(tScene, uv + o).r, texture2D(tScene, uv).g, texture2D(tScene, uv - o).b);
  } else col = texture2D(tScene, uv).rgb;
  col += texture2D(tBloom, uv).rgb * uBloom;
  col += vec3(.75, .88, 1.) * seam;
  float l = dot(col, vec3(.2126, .7152, .0722));
  col = mix(vec3(l), col, uSaturation) * uTint;
  col = mix(col, col * (1. + uContrast * (l - .18)), step(.001, uContrast));
  float v = dot(c * vec2(uAspect / 1.78, 1.), c * vec2(uAspect / 1.78, 1.));
  col *= mix(1., smoothstep(.78, .08, v), uVignette);
  col = mix(col, uFlashColor, uFlash);
  col *= 1. - uBlackout;
  col = toSrgb(shoulder(col));
  // 抖动，避免暗部渐变出现色带。
  col += (hash21(gl_FragCoord.xy + fract(uTime) * 61.) - .5) / 255. * 1.6;
  gl_FragColor = vec4(col, 1.);
}
`

function quadMaterial(fragmentShader: string, uniforms: Record<string, THREE.IUniform>) {
  return new THREE.ShaderMaterial({ vertexShader: QUAD_VERT, fragmentShader, uniforms, depthTest: false, depthWrite: false, toneMapped: false })
}

/** 场景先画进 HDR 缓冲，再做辉光与成片调色。不依赖第三方后期库，移动端可逐档关闭。 */
export class Pipeline {
  readonly renderer: THREE.WebGLRenderer
  tier: QualityTier
  private scene: THREE.WebGLRenderTarget
  private chain: THREE.WebGLRenderTarget[] = []
  private quad: THREE.Mesh<THREE.BufferGeometry, THREE.ShaderMaterial>
  private quadScene = new THREE.Scene()
  private quadCamera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1)
  private down = quadMaterial(DOWN_FRAG, { tMap: { value: null }, uTexel: { value: new THREE.Vector2() }, uPrefilter: { value: 0 } })
  private up = quadMaterial(UP_FRAG, { tMap: { value: null }, uTexel: { value: new THREE.Vector2() }, uGain: { value: 1 } })
  readonly final = quadMaterial(FINAL_FRAG, {
    tScene: { value: null }, tBloom: { value: null }, uBloom: { value: 0.62 }, uTime: { value: 0 }, uAspect: { value: 1.78 },
    uVignette: { value: 0.55 }, uAberration: { value: 0 }, uSaturation: { value: 1.06 }, uBlackout: { value: 0 },
    uFlash: { value: 0 }, uFlashColor: { value: new THREE.Color(1, 1, 1) }, uTint: { value: new THREE.Color(1, 1, 1) }, uShatter: { value: 0 },
    uSplit: { value: 0 }, uSplitAngle: { value: 0 }, uSplitCenter: { value: new THREE.Vector2(0.5, 0.5) }, uContrast: { value: 0.12 },
  })
  width = 1
  height = 1
  pixelRatio = 1

  constructor(renderer: THREE.WebGLRenderer, tier: QualityTier) {
    this.renderer = renderer
    this.tier = tier
    renderer.autoClear = false
    renderer.outputColorSpace = THREE.LinearSRGBColorSpace
    renderer.toneMapping = THREE.NoToneMapping
    this.scene = this.makeSceneTarget(4, 4)
    const geometry = new THREE.BufferGeometry()
    geometry.setAttribute('position', new THREE.BufferAttribute(new Float32Array([-1, -1, 0, 3, -1, 0, -1, 3, 0]), 3))
    geometry.setAttribute('uv', new THREE.BufferAttribute(new Float32Array([0, 0, 2, 0, 0, 2]), 2))
    this.quad = new THREE.Mesh(geometry, this.down)
    this.quad.frustumCulled = false
    this.quadScene.add(this.quad)
  }

  private makeSceneTarget(w: number, h: number) {
    return new THREE.WebGLRenderTarget(w, h, {
      type: THREE.HalfFloatType, format: THREE.RGBAFormat, colorSpace: THREE.NoColorSpace,
      minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter, samples: TIERS[this.tier].samples, stencilBuffer: false,
    })
  }

  setTier(tier: QualityTier) {
    if (tier === this.tier) return
    this.tier = tier
    this.resize(this.width, this.height)
  }

  resize(width: number, height: number) {
    this.width = Math.max(1, width)
    this.height = Math.max(1, height)
    const spec = TIERS[this.tier]
    const device = typeof window === 'undefined' ? 1 : window.devicePixelRatio || 1
    this.pixelRatio = Math.min(device, spec.dpr, Math.sqrt(spec.maxPixels / (this.width * this.height)))
    this.renderer.setPixelRatio(this.pixelRatio)
    this.renderer.setSize(this.width, this.height, false)
    const w = Math.max(2, Math.round(this.width * this.pixelRatio))
    const h = Math.max(2, Math.round(this.height * this.pixelRatio))
    this.scene.dispose()
    this.scene = this.makeSceneTarget(w, h)
    for (const target of this.chain) target.dispose()
    this.chain = []
    let bw = w, bh = h
    for (let i = 0; i < spec.bloomLevels; i++) {
      bw = Math.max(2, bw >> 1)
      bh = Math.max(2, bh >> 1)
      this.chain.push(new THREE.WebGLRenderTarget(bw, bh, {
        type: THREE.HalfFloatType, minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter, depthBuffer: false,
      }))
    }
    this.final.uniforms.uAspect!.value = this.width / this.height
  }

  private blit(material: THREE.ShaderMaterial, target: THREE.WebGLRenderTarget | null, additive = false) {
    this.quad.material = material
    material.blending = additive ? THREE.AdditiveBlending : THREE.NoBlending
    this.renderer.setRenderTarget(target)
    this.renderer.render(this.quadScene, this.quadCamera)
  }

  render(scene: THREE.Scene, camera: THREE.Camera, time: number) {
    const { renderer } = this
    renderer.setRenderTarget(this.scene)
    renderer.setClearColor(0x03040c, 1)
    renderer.clear()
    renderer.render(scene, camera)

    let source: THREE.WebGLRenderTarget = this.scene
    this.chain.forEach((target, i) => {
      this.down.uniforms.tMap!.value = source.texture
      this.down.uniforms.uTexel!.value.set(1 / source.width, 1 / source.height)
      this.down.uniforms.uPrefilter!.value = i === 0 ? 0.92 : 0
      this.blit(this.down, target)
      source = target
    })
    for (let i = this.chain.length - 1; i > 0; i--) {
      const from = this.chain[i]!, to = this.chain[i - 1]!
      this.up.uniforms.tMap!.value = from.texture
      this.up.uniforms.uTexel!.value.set(1 / from.width, 1 / from.height)
      this.up.uniforms.uGain!.value = 0.85
      this.blit(this.up, to, true)
    }
    this.final.uniforms.tScene!.value = this.scene.texture
    this.final.uniforms.tBloom!.value = this.chain[0]!.texture
    this.final.uniforms.uTime!.value = time
    this.blit(this.final, null)
  }

  dispose() {
    this.scene.dispose()
    for (const target of this.chain) target.dispose()
    this.quad.geometry.dispose()
    for (const m of [this.down, this.up, this.final]) m.dispose()
  }
}
