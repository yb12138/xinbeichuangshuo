import * as THREE from 'three'
import { Hero } from './actors/hero'
import { Assets } from './core/assets'
import { CameraRig } from './core/cameraRig'
import { StageClock } from './core/clock'
import { LightRig } from './core/lights'
import { Pipeline, TIERS, type QualityTier } from './core/pipeline'
import { CardPool } from './fx/cards'
import { Effects } from './fx/effects'
import { MissileOrb } from './fx/orb'
import { Regalia } from './fx/regalia'
import { ShardPool } from './fx/shards'
import { Ambience } from './scene/ambience'
import { buildArchitecture } from './scene/architecture'
import { Candles } from './scene/candles'
import { DeckRing } from './scene/deckRing'
import { Floor } from './scene/floor'
import { seatPosition, type Side } from './scene/layout'
import { buildDebris, buildMotes, buildSky } from './scene/sky'
import { Stones } from './scene/stones'
import { Windows } from './scene/windows'

export interface StageOptions {
  tier?: QualityTier
  /** 自动录制与测试时由外部逐帧推进。 */
  manual?: boolean
}

/** 圣殿舞台：场景、镜头、角色与时钟的总装。只负责画，不认识规则。 */
export class SanctumStage {
  readonly renderer: THREE.WebGLRenderer
  readonly pipeline: Pipeline
  readonly clock = new StageClock()
  readonly camera: CameraRig
  readonly scene = new THREE.Scene()
  readonly assets = new Assets()
  readonly ambience = new Ambience()
  readonly lights = new LightRig()
  readonly floor: Floor
  readonly candles: Candles
  readonly stones: Stones
  readonly shards: ShardPool
  readonly fx: Effects
  readonly orb: MissileOrb
  windows!: Windows
  deck!: DeckRing
  cards!: CardPool
  private back!: THREE.Texture
  readonly heroes = new Map<string, Hero>()
  private canvas: HTMLCanvasElement
  private raf = 0
  private last = 0
  private disposed = false
  private updaters = new Set<(dt: number, time: number) => void>()

  constructor(canvas: HTMLCanvasElement, options: StageOptions = {}) {
    this.canvas = canvas
    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: false, alpha: false, powerPreference: 'high-performance', stencil: false })
    this.renderer.info.autoReset = false
    this.pipeline = new Pipeline(this.renderer, options.tier ?? 'high')
    this.camera = new CameraRig(this.clock)
    this.floor = new Floor(this.ambience)
    this.candles = new Candles(this.ambience)
    this.stones = new Stones(this.ambience)
    this.shards = new ShardPool(this.clock, this.ambience)
    this.fx = new Effects({ clock: this.clock, assets: this.assets, ambience: this.ambience, lights: this.lights, shards: this.shards, camera: this.camera.camera })
    this.orb = new MissileOrb({ clock: this.clock, ambience: this.ambience, lights: this.lights, shards: this.shards })
    this.scene.add(this.floor.mesh, buildArchitecture(this.ambience), this.candles.group, this.stones.group, this.fx.group, this.shards.mesh, this.orb.mesh)
    if (!options.manual) this.start()
  }

  async load() {
    const [sky, moon, window, back] = await Promise.all([
      this.assets.texture('env/sky.webp'), this.assets.texture('env/moon.webp'), this.assets.texture('env/window.webp'), this.assets.texture('cards/back.webp'),
    ])
    if (this.disposed) return
    const density = TIERS[this.pipeline.tier].density
    this.back = back
    this.shards.density = density
    this.cards = new CardPool(this.assets, this.clock, this.ambience, back)
    this.scene.add(this.cards.group)
    this.windows = new Windows(window, this.ambience, this.assets)
    this.deck = new DeckRing(back, this.ambience)
    this.scene.add(buildSky(sky, moon, this.ambience), this.windows.group, this.deck.group, buildMotes(this.ambience, density), buildDebris(this.ambience, density))
    this.windows.setCampColors(this.ambience.leftIsRed)
    await this.fx.preload()
  }

  /** 我方在左。红蓝颜色跟着阵营走，不跟着左右走。 */
  setLeftCamp(red: boolean) {
    this.ambience.leftIsRed = red
    this.windows?.setCampColors(red)
    for (const hero of this.heroes.values()) hero.setCamp(this.campColor(hero.side))
  }

  campColor(side: Side) {
    return (side === 'left') === this.ambience.leftIsRed ? Ambience.RED : Ambience.BLUE
  }

  addHero(id: string, side: Side, slot: number): Hero {
    const hero = new Hero(this, side, seatPosition(side, slot), (slot * 0.37 + (side === 'left' ? 0.1 : 0.55)) % 1)
    hero.wear(new Regalia({ hero, clock: this.clock, ambience: this.ambience, assets: this.assets, shards: this.shards, back: this.back }))
    hero.setCamp(this.campColor(side))
    this.heroes.set(id, hero)
    this.scene.add(hero.group)
    return hero
  }

  removeHero(id: string) {
    const hero = this.heroes.get(id)
    if (!hero) return
    this.heroes.delete(id)
    this.scene.remove(hero.group)
    hero.dispose()
  }

  onUpdate(fn: (dt: number, time: number) => void) {
    this.updaters.add(fn)
    return () => this.updaters.delete(fn)
  }

  resize(width: number, height: number) {
    this.pipeline.resize(width, height)
    const k = TIERS[this.pipeline.tier].reflection * this.pipeline.pixelRatio
    this.floor.setReflectionSize(Math.round(width * k), Math.round(height * k))
  }

  setTier(tier: QualityTier) {
    this.pipeline.setTier(tier)
    this.resize(this.pipeline.width, this.pipeline.height)
  }

  start() {
    this.last = performance.now()
    const loop = (now: number) => {
      if (this.disposed) return
      this.raf = requestAnimationFrame(loop)
      const dt = (now - this.last) / 1000
      this.last = now
      this.frame(dt)
    }
    this.raf = requestAnimationFrame(loop)
  }

  stop() {
    cancelAnimationFrame(this.raf)
  }

  /** 推进并画出一帧。 */
  frame(dt: number) {
    this.advance(dt)
    this.draw()
  }

  advance(dt: number) {
    const { clock, ambience } = this
    clock.update(dt)
    ambience.leftCandle = this.candles.brightness('left')
    ambience.rightCandle = this.candles.brightness('right')
    if (this.windows) {
      ambience.leftWindow = this.windows.brightness('left')
      ambience.rightWindow = this.windows.brightness('right')
    }
    ambience.update(clock.time)
    this.lights.update(ambience)
    this.stones.update(clock.time)
    this.orb.update(dt * clock.speed)
    this.deck?.update(dt * clock.speed)
    this.camera.update(dt, this.pipeline.width / this.pipeline.height)
    for (const hero of this.heroes.values()) hero.update(dt, this.camera.camera)
    for (const fn of this.updaters) fn(dt, clock.time)
  }

  draw() {
    this.renderer.info.reset()
    this.floor.renderReflection(this.renderer, this.scene, this.camera.camera)
    this.pipeline.render(this.scene, this.camera.camera, this.clock.realTime)
  }

  /** 世界坐标 → 画布 CSS 像素。 */
  project(position: THREE.Vector3): { x: number; y: number; depth: number } {
    const v = position.clone().project(this.camera.camera)
    return { x: (v.x * 0.5 + 0.5) * this.pipeline.width, y: (-v.y * 0.5 + 0.5) * this.pipeline.height, depth: v.z }
  }

  dispose() {
    this.disposed = true
    this.stop()
    this.clock.clear()
    for (const id of [...this.heroes.keys()]) this.removeHero(id)
    this.scene.traverse(object => {
      const mesh = object as THREE.Mesh
      mesh.geometry?.dispose?.()
      const material = mesh.material as THREE.Material | THREE.Material[] | undefined
      if (Array.isArray(material)) material.forEach(m => m.dispose())
      else material?.dispose?.()
    })
    this.assets.dispose()
    this.floor.dispose()
    this.fx.dispose()
    this.orb.dispose()
    this.cards?.dispose()
    this.pipeline.dispose()
    this.renderer.dispose()
    this.canvas.width = this.canvas.height = 1
  }
}
