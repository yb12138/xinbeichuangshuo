import * as THREE from 'three'
import type { StageClock } from '../core/clock'
import { inQuad, outBack, outCubic } from '../core/ease'
import { elementLight } from '../core/glsl'

export const SERIF = '"Noto Serif SC", "Source Han Serif SC", "Songti SC", serif'

interface LettersOptions {
  at: THREE.Vector3
  text: string
  /** 世界单位的字高 */
  size?: number
  element?: string
  colors?: [string, string]
  /** 停留时间；0 表示由调用方收起 */
  hold?: number
  rise?: number
  weight?: number
  from?: 'pop' | 'slide'
  side?: number
}

/** 立在场上的字：切面玻璃做的招式名与伤害数字，和人物受同一套辉光。 */
export class Letters {
  readonly group = new THREE.Group()
  private clock: StageClock
  private camera: THREE.Camera
  private cache = new Map<string, { texture: THREE.CanvasTexture; aspect: number }>()
  private geometry = new THREE.PlaneGeometry(1, 1)
  /** 关掉后画面仍要讲得清楚；遮字盲测用。 */
  enabled = true

  constructor(clock: StageClock, camera: THREE.Camera) {
    this.clock = clock
    this.camera = camera
    this.group.userData.noReflect = true
  }

  private draw(text: string, light: string, main: string, weight: number) {
    const key = `${text}|${light}|${main}|${weight}`
    const hit = this.cache.get(key)
    if (hit) return hit
    const px = 128, pad = 34
    const canvas = document.createElement('canvas')
    const ctx = canvas.getContext('2d')!
    const font = `${weight} ${px}px ${SERIF}`
    ctx.font = font
    const width = Math.ceil(ctx.measureText(text).width) + pad * 2
    canvas.width = Math.min(2048, width)
    canvas.height = px + pad * 2
    ctx.font = font
    ctx.textBaseline = 'middle'
    ctx.textAlign = 'center'
    ctx.lineJoin = 'round'
    const cx = canvas.width / 2, cy = canvas.height / 2 + px * 0.04
    ctx.strokeStyle = 'rgba(4,5,14,.96)'
    ctx.lineWidth = 22
    ctx.strokeText(text, cx, cy)
    const fill = ctx.createLinearGradient(0, cy - px / 2, 0, cy + px / 2)
    fill.addColorStop(0, light)
    fill.addColorStop(0.52, light)
    fill.addColorStop(0.54, main)
    fill.addColorStop(1, main)
    ctx.fillStyle = fill
    ctx.fillText(text, cx, cy)
    // 字面上切出几道铅线，像拼起来的彩窗。
    const cut = document.createElement('canvas')
    cut.width = canvas.width
    cut.height = canvas.height
    const c = cut.getContext('2d')!
    c.font = font
    c.textBaseline = 'middle'
    c.textAlign = 'center'
    c.fillText(text, cx, cy)
    c.globalCompositeOperation = 'source-in'
    c.fillStyle = 'rgba(255,255,255,0)'
    c.fillRect(0, 0, cut.width, cut.height)
    c.globalCompositeOperation = 'source-over'
    let seed = [...text].reduce((s, ch) => s * 31 + ch.charCodeAt(0) | 0, 7)
    const random = () => { seed = seed * 1664525 + 1013904223 | 0; return (seed >>> 8 & 0xffff) / 0xffff }
    c.strokeStyle = 'rgba(8,10,24,.5)'
    c.lineWidth = 2.2
    for (let i = 0; i < canvas.width / 26; i++) {
      const x = random() * canvas.width, lean = (random() - 0.5) * 120
      c.beginPath(); c.moveTo(x, 0); c.lineTo(x + lean, canvas.height); c.stroke()
    }
    c.globalCompositeOperation = 'destination-in'
    c.font = font
    c.fillStyle = '#000'
    c.fillText(text, cx, cy)
    ctx.drawImage(cut, 0, 0)
    const texture = new THREE.CanvasTexture(canvas)
    texture.colorSpace = THREE.SRGBColorSpace
    texture.anisotropy = 4
    const made = { texture, aspect: canvas.width / canvas.height }
    this.cache.set(key, made)
    if (this.cache.size > 60) {
      const [oldest, value] = this.cache.entries().next().value!
      this.cache.delete(oldest)
      value.texture.dispose()
    }
    return made
  }

  show(o: LettersOptions): (seconds?: number) => Promise<void> {
    if (!this.enabled || !o.text || this.clock.isSkipping) return () => Promise.resolve()
    const [core, main] = o.colors ?? elementLight(o.element)
    const { texture, aspect } = this.draw(o.text, core, main, o.weight ?? 900)
    const material = new THREE.MeshBasicMaterial({ map: texture, transparent: true, depthTest: false, depthWrite: false, toneMapped: false })
    material.color.setScalar(1.35)
    const mesh = new THREE.Mesh(this.geometry, material)
    mesh.renderOrder = 60
    const h = (o.size ?? 0.42) * 1.53
    this.group.add(mesh)
    const place = (k: number, dx: number, dy: number, alpha: number) => {
      mesh.quaternion.copy(this.camera.quaternion)
      mesh.position.copy(o.at)
      mesh.position.x += dx
      mesh.position.y += dy
      mesh.scale.set(h * aspect * k, h * k, 1)
      material.opacity = alpha
    }
    const slide = o.from === 'slide' ? (o.side ?? 1) * -0.7 : 0
    void this.clock.tween(0.2, t => place(slide ? 1 : 0.55 + 0.45 * outBack(t), slide * (1 - outCubic(t)), 0, Math.min(1, t * 2.4)))
    let live = true
    const close = async (seconds = 0.26) => {
      if (!live) return
      live = false
      await this.clock.tween(seconds, t => place(1 + t * 0.08, 0, (o.rise ?? 0.16) * t, 1 - t), inQuad)
      this.group.remove(mesh)
      material.dispose()
    }
    if (o.hold !== 0) void this.clock.wait(0.2 + (o.hold ?? 0.7)).then(() => close())
    return close
  }

  dispose() {
    for (const { texture } of this.cache.values()) texture.dispose()
    this.geometry.dispose()
  }
}
