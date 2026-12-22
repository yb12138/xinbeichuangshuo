import * as THREE from 'three'
import type { Hero } from '../actors/hero'
import { inOutQuad, inQuad, outCubic, outQuad } from '../core/ease'
import { elementLight } from '../core/glsl'
import type { CardMesh } from '../fx/cards'
import { Letters } from '../fx/letters'
import { MissileOrb } from '../fx/orb'
import { heroStage } from '../heroes'
import { WINDOWS_PER_CAMP, altarPoint, seatPosition, sign, type Side } from '../scene/layout'
import { stoneGeometry, stoneMaterial, type StoneKind } from '../scene/stones'
import type { SanctumStage } from '../stage'
import type { SkillMotion } from '../../constants/skillAnimationMap'
import { BODIES, type Blow } from './bodies'
import { MOTIONS, aura, castColors, type CastContext } from './casts'
import { SIGNATURES } from './signatures'
import type { Stagehand } from './director'
import { ARENA_SHOT, WIDE_SHOT, altarShot, casterShot, duelShot, impactShot, turnShot, windowShot } from './shots'
import { SILENT, type Sound } from './sound'
import { sealElement, stacks, type TableState } from './table'

export interface CardInfo { name: string; element?: string; face: string }

export interface CastCue {
  actor: string
  targets: string[]
  name: string
  skillId?: string
  element?: string
  motion?: SkillMotion
  opening: 'active' | 'trigger'
  cards?: CardInfo[]
}

interface Exchange {
  attacker: string
  defender: string
  element?: string
  star: ReturnType<SanctumStage['fx']['star']>
  blow: Blow
  caption: (seconds?: number) => Promise<void>
}

const V = (x: number, y: number, z: number) => new THREE.Vector3(x, y, z)
const pan = (x: number) => Math.max(-0.8, Math.min(0.8, x / 5))
const elementCue = (element?: string) => (element ?? 'light').toLowerCase()

/**
 * 把「谁对谁做了什么」演成镜头和动作。不认识协议，也不保存对局状态；
 * 每个方法演完关键动作就返回，收尾动作在后台继续，下一拍可以接上。
 */
export class Performer implements Stagehand {
  readonly stage: SanctumStage
  readonly letters: Letters
  sound: Sound
  /** 我的座位 id；挨打、摸牌时镜头与路径不同。 */
  me = ''
  /** 减弱动态：不推拉镜头、不震屏，动作照演。 */
  reduced = false
  /** 当前连续应战的次数，从第三段起加速。 */
  hops = 0
  exchange: Exchange | null = null
  /** 每张牌真正落进牌圈时回调，用来推进界面上的数字。 */
  onLand?: (playerId: string, delta: number) => void
  onCandle?: (side: Side, value: number) => void
  onStone?: (side: Side) => void
  private stepped = new Set<string>()
  private focusTarget = { dim: 0, drama: 0 }
  /** 已发动、等着在下一次命中时演出来的招牌技。 */
  private finisher = ''
  private silhouettes = new Map<string, number>()
  private feathers: THREE.Mesh[] = []
  /** 悬在某人手边、等着打出去的牌。 */
  private held = new Map<string, CardMesh>()

  constructor(stage: SanctumStage, sound: Sound = SILENT) {
    this.stage = stage
    this.sound = sound
    this.letters = new Letters(stage.clock, stage.camera.camera)
    stage.scene.add(this.letters.group)
    stage.onUpdate(dt => this.breathe(dt))
  }

  hero(id: string): Hero | undefined {
    return this.stage.heroes.get(id)
  }

  /** 灯光与剪影都朝目标值渐变，动作被打断或跳过也不会卡在半暗的状态。 */
  private breathe(dt: number) {
    const k = this.stage.clock.isSkipping ? 1 : 1 - Math.exp(-dt * 9)
    const { ambience, lights } = this.stage
    const dim = ambience.uniforms.uDim
    dim.value += (this.focusTarget.dim - dim.value) * k
    lights.drama += (this.focusTarget.drama - lights.drama) * k
    for (const { a, b, band } of this.links.values()) {
      const from = this.hero(a), to = this.hero(b)
      if (from && to) band.place(from.anchor('chest'), to.anchor('chest'))
    }
    for (const [id, hero] of this.stage.heroes) {
      const u = hero.uniforms.uSilhouette!, to = this.silhouettes.get(id) ?? 0
      u.value += (to - (u.value as number)) * k
    }
  }

  private focus(ids: string[], amount: number, dim = amount * 0.62) {
    this.silhouettes.clear()
    if (amount > 0) for (const id of this.stage.heroes.keys()) if (!ids.includes(id)) this.silhouettes.set(id, amount)
    this.focusTarget = { dim, drama: amount }
  }

  private shoot(shot: Parameters<SanctumStage['camera']['move']>[0], seconds: number, ease = inOutQuad) {
    if (this.reduced) return Promise.resolve()
    return this.stage.camera.move(shot, seconds, ease)
  }

  private shake(amount: number) {
    if (!this.reduced) this.stage.camera.shake(amount)
  }

  /** 招牌技脚本用的镜头与冲击，同样遵守减弱动态。 */
  push(shot: Parameters<SanctumStage['camera']['move']>[0], seconds: number) {
    void this.shoot(shot, seconds, outCubic)
  }

  jolt(power: number) {
    this.stage.clock.hitStop(0.05 + power * 0.05)
    this.shake(0.3 + power * 0.4)
    if (!this.reduced) this.stage.camera.punch(0.2 + power * 0.3)
    if (power >= 0.7) this.fracture(power * 0.6)
  }

  // ── 进出场 ─────────────────────────────

  /** 所有人回到自己的站位，镜头拉开。 */
  async rest(seconds = 0.42) {
    this.dropExchange()
    this.hops = 0
    this.focus([], 0)
    this.sound.tension(false)
    for (const id of [...this.held.keys()]) this.drop(id)
    const moves: Promise<void>[] = []
    for (const [id, hero] of this.stage.heroes) {
      hero.setMood('rest')
      if (this.stepped.has(id) || hero.group.position.distanceToSquared(hero.home) > 1e-4) moves.push(hero.moveTo(hero.home, seconds, inOutQuad))
      if (hero.pose !== 'idle') hero.setPose('idle', { smear: 0.1, snap: 0.03 })
    }
    this.stepped.clear()
    if (this.stage.orb.active) this.stage.orb.hide()
    moves.push(this.shoot(WIDE_SHOT, seconds + 0.12))
    await Promise.all(moves)
  }

  get busy() {
    return !!this.exchange || this.stage.orb.active || this.stepped.size > 0
  }

  private dropExchange() {
    if (!this.exchange) return
    void this.exchange.star.fade()
    void this.exchange.caption()
    this.exchange = null
  }

  private step(id: string, to: THREE.Vector3, seconds: number, hop = 0) {
    this.stepped.add(id)
    return this.hero(id)!.moveTo(to, seconds, outCubic, hop)
  }

  /** 从牌圈里抽出一张；已经悬在手边的那张优先。 */
  private lift(hero: Hero, card: CardInfo): CardMesh {
    const id = this.idOf(hero), held = this.held.get(id)
    if (held) { this.held.delete(id); return held }
    const mesh = this.stage.cards.take(card.face, card.element)
    mesh.position.copy(hero.regalia.halo.pull().add(hero.group.position))
    this.onLand?.(id, -1)
    return mesh
  }

  private idOf(hero: Hero) {
    for (const [id, h] of this.stage.heroes) if (h === hero) return id
    return ''
  }

  async present(o: { by: string; card: CardInfo }) {
    const hero = this.hero(o.by)
    if (!hero || this.held.has(o.by)) return
    const mesh = this.lift(hero, o.card)
    this.held.set(o.by, mesh)
    this.sound.play('card_reveal', { pan: pan(hero.group.position.x) })
    if (hero.pose === 'idle') hero.setPose('cast', { smear: 0.1, snap: 0.05 })
    await this.stage.cards.fly(mesh, hero.group.position.clone().add(V(hero.facing * 0.85, 1.95, 0.9)), 0.3, { bend: V(0, 0.5, 0.5), scale: 0.9, rotation: new THREE.Euler(0, 0, hero.facing * -0.06) })
  }

  /** 接住玩家拖过来的那张牌，之后的出牌动作从它当前的位置接着演。 */
  give(id: string, mesh: CardMesh) {
    this.drop(id)
    this.held.set(id, mesh)
  }

  private drop(id: string) {
    const mesh = this.held.get(id)
    if (!mesh) return
    this.held.delete(id)
    void this.stage.cards.shatter(mesh, 0.2)
  }

  /** 牌从牌圈里抽出来，正面亮一下，再炸成元素裹上兵刃。 */
  private async flourish(hero: Hero, card: CardInfo | undefined) {
    if (!card) return
    const { stage } = this, mesh = this.lift(hero, card)
    const to = hero.group.position.clone().add(V(hero.facing * 0.72, 2.12, 0.9))
    this.sound.play('card_throw', { pan: pan(hero.group.position.x) })
    await stage.cards.fly(mesh, to, 0.24, { bend: V(0, 0.5, 0.5), scale: 1.02, rotation: new THREE.Euler(0, 0, hero.facing * -0.08) })
    await stage.clock.wait(0.16)
    stage.shards.burst({ at: to, count: 30, dir: V(hero.facing, -0.35, 0), spread: 0.7, speed: 4.2, size: 0.14, life: 0.55, gravity: 1, element: card.element })
    void stage.cards.shatter(mesh, 0.2)
  }

  // ── 攻击与应战 ─────────────────────────

  private compose(from: string, to: string, element?: string): Blow | null {
    const attacker = this.hero(from), defender = this.hero(to)
    if (!attacker || !defender) return null
    const f = attacker.facing
    const spot = V(f * 1.32, 0, 4.05)
    const contact = V(spot.x - f * 0.62, 1.3, 4.45)
    const reach = Math.max(0.75, Math.min(2.5, attacker.reach('strike')))
    return { stage: this.stage, sound: this.sound, attacker, defender, look: heroStage(attacker.roleId), element, contact, stand: V(contact.x - f * reach, 0, 4.2) }
  }

  /** 出手：双方走到台前，兵刃停在目标眼前。 */
  async strike(o: { from: string; to: string; card?: CardInfo; element?: string; kind: 'attack' | 'counter' }) {
    const blow = this.compose(o.from, o.to, o.element)
    if (!blow) return
    const { stage } = this, { attacker, defender } = blow
    if (o.kind === 'counter' && this.exchange) await this.parry(o.from)
    else if (this.exchange || this.busy) await this.rest(0.22)
    this.hops = o.kind === 'counter' ? this.hops + 1 : 0
    const seconds = this.hops > 1 ? 0.22 : 0.32
    const spot = V(attacker.facing * 1.32, 0, 4.05)
    this.focus([o.from, o.to], 0.94)
    const [near, far] = [Math.min(blow.stand.x, spot.x, -1.3), Math.max(blow.stand.x, spot.x, 1.3)]
    void this.shoot(duelShot(near, far, defender.side, -0.75), seconds + 0.12)
    defender.setMood('guard')
    defender.setPose('idle')
    void this.step(o.to, spot, seconds)
    const waiting = V(-attacker.facing * 1.85, 0, 4.2)
    const already = this.stepped.has(o.from) && Math.abs(attacker.group.position.z - 4.1) < 0.4
    await Promise.all([already ? Promise.resolve() : this.step(o.from, waiting, seconds), this.flourish(attacker, o.card)])
    this.stepped.add(o.from)
    if (o.element === 'Dark') await this.eclipse()
    this.sound.play(`cast_${elementCue(o.element)}`, { pan: pan(attacker.group.position.x) })
    await BODIES[blow.look.body].strike(blow)
    this.sound.play('standoff_in')
    void this.shoot(duelShot(near, far, defender.side), 0.3, outCubic)
    const star = stage.fx.star({ at: blow.contact, element: o.element, size: 1.9, heat: 0.8, spokes: 11 })
    const caption = this.letters.show({ at: V(blow.contact.x, 2.72, 4.2), text: o.card?.name ?? '', element: o.element, size: 0.34, hold: 0 })
    this.exchange = { attacker: o.from, defender: o.to, element: o.element, star, blow, caption }
  }

  /** 对峙：镜头缓缓推近，时间像冻住。返回后仍停在这一格，直到分出胜负。 */
  hold() {
    const x = this.exchange
    if (!x) return
    this.sound.tension(true)
    const { attacker, defender } = x.blow
    const a = attacker.group.position.x, d = defender.group.position.x
    void this.shoot(duelShot(Math.min(a, d), Math.max(a, d), defender.side, 0.75), 2.6, outQuad)
    attacker.setMood('ready')
  }

  /** 全场的光灭掉一拍。 */
  private async eclipse() {
    const u = this.stage.pipeline.final.uniforms.uBlackout!
    this.sound.duck(-14, 0.5)
    await this.stage.clock.tween(0.1, t => { u.value = 0.93 * t })
    await this.stage.clock.wait(0.12)
    void this.stage.clock.tween(0.3, t => { u.value = 0.93 * (1 - t) }, outQuad)
  }

  /** 应战：防守者把攻击磕开，原攻击者被震回本位。 */
  private async parry(by: string) {
    const x = this.exchange
    if (!x) return
    const { stage } = this, loser = x.attacker, hero = this.hero(by), thrown = this.hero(loser)
    this.sound.tension(false)
    this.sound.play('parry')
    if (hero) {
      hero.setPose('strike', { smear: 0.5, snap: 0.1 })
      hero.setMood('ready')
      void hero.moveTo(hero.group.position.clone().add(V(hero.facing * 0.3, 0, 0)), 0.1, outQuad)
    }
    stage.clock.hitStop(0.05)
    stage.shards.burst({ at: x.blow.contact, count: 40, dir: V(hero?.facing ?? 1, 0.5, 0.2), spread: 0.9, speed: 6, size: 0.15, life: 0.8, gravity: 6, shape: 'glass', colors: ['#ffffff', '#cfe4ff', elementLight(x.element)[1]] })
    stage.lights.flash(stage.clock, x.blow.contact, '#ffffff', 2.4, 0.24)
    this.shake(0.32)
    void x.star.release()
    void x.caption(0.12)
    this.exchange = null
    if (thrown) {
      thrown.setPose('hurt', { smear: 0.4 })
      this.sound.play('knockback', { pan: pan(thrown.group.position.x), delay: 0.04 })
      void thrown.moveTo(thrown.home, 0.38, outCubic, 0.5).then(() => { if (this.exchange?.attacker !== loser && this.exchange?.defender !== loser) thrown.setPose('idle') })
      this.stepped.delete(loser)
    }
    await stage.clock.wait(0.16)
  }

  /** 命中：顿一下，碎，人被砸退。伤害牌由 damage 接着演。 */
  async hit(o: { power?: () => number; forced?: boolean } = {}) {
    const x = this.exchange
    if (!x) return
    const { stage } = this, { attacker, defender, look } = x.blow, f = attacker.facing
    this.sound.tension(false)
    this.sound.play('standoff_out')
    void x.caption(0.14)
    const finisher = SIGNATURES[this.finisher]?.finisher
    this.finisher = ''
    if (finisher) await finisher(this, attacker, defender, x.element)
    else await BODIES[look.body].drive(x.blow)
    void x.star.release()
    this.exchange = null
    const power = Math.min(3, o.power?.() ?? 1)
    this.sound.play(`hit_${elementCue(x.element)}`, { pan: pan(defender.group.position.x), gain: 0.85 + power * 0.1 })
    this.wound(defender, V(f, 0.28, 0.12), x.element, power)
    if (o.forced) this.sound.play('forced_hit')
    await stage.clock.wait(0.1)
  }

  /** 挨打的共同反应：闪白、顿帧、后仰、碎屑、震屏。 */
  wound(hero: Hero, dir: THREE.Vector3, element: string | undefined, power: number) {
    const { stage } = this
    const chest = hero.anchor('chest').add(V(0, 0, 0.35))
    stage.fx.impact({ at: chest, element, dir, power })
    hero.setPose('hurt', { smear: 0.35, snap: 0.15 })
    hero.flash(elementLight(element)[0], 0.7, 0.1)
    hero.recoil(0.5 + power * 0.25)
    stage.clock.hitStop(0.06 + Math.min(power, 3) * 0.02)
    this.shake(0.34 + power * 0.13)
    if (!this.reduced) stage.camera.punch(0.24 + power * 0.1)
    if (power >= 1.8) this.fracture(Math.min(0.9, power / 3.4))
  }

  /** 镜头玻璃裂开一瞬，只给重击。 */
  private fracture(amount: number) {
    if (this.reduced) return
    const u = this.stage.pipeline.final.uniforms
    void this.stage.clock.tween(0.34, t => { u.uShatter!.value = amount * (1 - t) ** 2; u.uAberration!.value = amount * 0.9 * (1 - t) })
  }

  /**
   * 伤害：牌从头顶的牌库飞下，一张张砸进牌圈。金羽先出去，一片接住一张。
   * red 是被技能加出来的那几张，染成血红。
   */
  async damage(o: { to: string; amount: number; healed?: number; red?: number }) {
    const hero = this.hero(o.to)
    if (!hero || o.amount + (o.healed ?? 0) <= 0) return
    const { stage } = this, healed = o.healed ?? 0, total = o.amount + healed
    const mine = o.to === this.me
    void this.shoot(impactShot(hero, total > 3 ? 0.4 : 0), 0.24)
    hero.setMood('strain')
    const gap = total > 5 ? 0.062 : 0.09, base = hero.regalia.halo.count
    const flights: Promise<void>[] = []
    for (let i = 0; i < total; i++) {
      flights.push(stage.clock.wait(i * gap).then(() => (i < healed ? this.caught(hero) : this.slam(hero, o.to, base + i - healed, i - healed, i >= total - (o.red ?? 0), mine))))
    }
    await Promise.all(flights)
    if (hero.pose === 'hurt') void stage.clock.wait(0.18).then(() => { if (hero.pose === 'hurt') hero.setPose('idle', { smear: 0.05 }) })
  }

  private async caught(hero: Hero) {
    const { stage } = this, top = hero.anchor('head')
    const mesh = stage.cards.take()
    mesh.position.copy(stage.deck.source(hero.group.position))
    mesh.scale.setScalar(0.42)
    stage.deck.nudge(0.3)
    const meet = top.clone().add(V((Math.random() - 0.5) * 0.7, 0.62, 0.45))
    void this.feather(hero.regalia.spendFeather(), meet, 0.17)
    await stage.cards.fly(mesh, meet, 0.19, { ease: inQuad, spin: 0.5, bend: V(0, 0.2, 0.7) })
    this.sound.play('feather_catch', { pan: pan(hero.group.position.x), rate: 0.95 + Math.random() * 0.15 })
    stage.shards.burst({ at: meet, count: 22, speed: 3, size: 0.15, life: 0.9, gravity: 2, glow: 0.35, shape: 'feather', colors: ['#ffe2a0', '#ffb84a', '#e88a20'] })
    stage.lights.flash(stage.clock, meet, '#ffc860', 1.5, 0.25)
    void stage.cards.shatter(mesh, 0.12)
  }

  private async slam(hero: Hero, id: string, slot: number, order: number, red: boolean, mine: boolean) {
    const { stage } = this
    const mesh = stage.cards.take()
    if (red) { mesh.material.uniforms.uGlowColor!.value.set('#ff2a3a'); mesh.material.uniforms.uGlow!.value = 1.6 }
    mesh.position.copy(stage.deck.source(hero.group.position))
    mesh.scale.setScalar(0.42)
    stage.deck.nudge(0.35)
    const to = hero.regalia.halo.slot(slot).add(hero.group.position).add(V(0, 0, 0.12))
    // 砸在自己人身上时，牌先冲到镜头前再落下。
    const bend = mine ? V(-to.x * 0.35, 0.1, 3.6) : V(-hero.facing * -0.5, 0.35, 1.9)
    const trail = red ? ['#ff5a5a', '#ff2438'] : ['#a9c8ff', '#5f93ff']
    void stage.clock.wait(0.12).then(() => stage.shards.burst({ at: mesh.position, count: 8, dir: to.clone().sub(mesh.position).negate(), spread: 0.35, speed: 2.2, size: 0.16, life: 0.32, gravity: 0, shape: 'ray', colors: trail, box: [0.3, 0.3, 0.1] }))
    await stage.cards.fly(mesh, to, 0.27, { ease: inQuad, spin: 1, bend, scale: 0.4, swell: 0.42 })
    stage.cards.release(mesh)
    hero.regalia.halo.slam()
    this.onLand?.(id, 1)
    this.sound.play('card_slam', { pan: pan(to.x), rate: 0.92 + Math.min(order, 7) * 0.035 })
    stage.shards.burst({ at: to, count: 9, dir: V(-hero.facing, 0.4, 0.4), spread: 1, speed: 3.6, size: 0.11, life: 0.6, gravity: 7, shape: 'glass', colors: red ? ['#ff6a6a', '#ff1f33', '#ffd0c8'] : ['#dfeaff', '#86b4ff'] })
    hero.recoil(0.3, 0.26)
    this.shake(0.14)
  }

  /** 圣光：当场从手里拉开的光幕。圣盾：早就立在身前的玻璃。 */
  async ward(o: { by: string; kind: 'light' | 'shield'; card?: CardInfo }) {
    const hero = this.hero(o.by)
    if (!hero) return
    const { stage } = this, x = this.exchange, missile = stage.orb.active
    this.sound.tension(false)
    const front = hero.group.position.clone().add(V(hero.facing * 0.72, 1.25, 0.42))
    if (o.kind === 'light') {
      hero.setPose('cast', { smear: 0.2, snap: 0.08 })
      const mesh = this.lift(hero, o.card ?? { name: '圣光', element: 'Light', face: 'light' })
      await stage.cards.fly(mesh, front, 0.15, { scale: 0.9, rotation: new THREE.Euler(0, 0, 0) })
      this.sound.play('ward_open', { pan: pan(front.x) })
      void stage.cards.shatter(mesh, 0.14)
      stage.lights.flash(stage.clock, front, '#fff0c0', 2.6, 0.7)
      const curtain = stage.fx.curtain({ at: front, facing: hero.facing })
      stage.shards.burst({ at: front, count: 24, speed: 2.4, size: 0.2, life: 0.8, gravity: 0, drag: 3, element: 'Light', box: [0.4, 2.2, 0.1] })
      await stage.clock.wait(0.16)
      this.sound.play('ward_block', { pan: pan(front.x) })
      void curtain.hit(1.3)
      this.repel(x, missile, 'Light')
      void stage.clock.wait(0.4).then(() => curtain.close())
    } else {
      hero.setMood('guard')
      this.sound.play('shield_shatter', { pan: pan(front.x) })
      await hero.regalia.breakWard(V(hero.facing, 0.3, 0.2))
      this.repel(x, missile, undefined)
    }
    await stage.clock.wait(0.34)
  }

  /** 攻击被挡下：裂光熄灭，攻击者被弹开。 */
  private repel(x: Exchange | null, missile: boolean, element?: string) {
    const { stage } = this
    if (missile) void stage.orb.burst()
    if (!x) return
    void x.star.fade()
    void x.caption(0.12)
    this.exchange = null
    const { attacker, contact } = x.blow
    stage.shards.burst({ at: contact, count: 34, dir: V(-attacker.facing, 0.5, 0.2), spread: 0.9, speed: 4.8, size: 0.16, life: 0.9, gravity: 6, element: x.element ?? element })
    stage.clock.hitStop(0.05)
    this.shake(0.26)
    attacker.setPose('idle', { smear: 0.3 })
    attacker.recoil(0.75)
  }

  /** 没打中，也没有人挡：攻击擦身而过。 */
  async miss() {
    const x = this.exchange
    if (!x) return
    const { stage } = this, { defender, contact, attacker } = x.blow
    this.sound.tension(false)
    this.sound.play('standoff_out', { rate: 1.2 })
    void x.star.fade()
    void x.caption(0.14)
    this.exchange = null
    void defender.moveTo(defender.group.position.clone().add(V(-defender.facing * 0.55, 0, -0.35)), 0.2, outCubic)
    stage.shards.burst({ at: contact, count: 18, dir: V(attacker.facing, 0.2, 0), spread: 0.4, speed: 5, size: 0.12, life: 0.6, gravity: 3, element: x.element })
    await stage.clock.wait(0.36)
  }

  // ── 技能 ───────────────────────────────

  /** 攻击途中的加伤技：不打断对峙，只在出招的人身上亮一下；招牌技留到命中时演。 */
  async empower(o: { actor: string; name: string; skillId?: string; element?: string }) {
    const hero = this.hero(o.actor)
    if (!hero) return
    const look = heroStage(hero.roleId), colors = castColors(o.element, look.trail.colors)
    if (o.skillId && o.skillId === look.signature.skill && SIGNATURES[look.signature.shot]?.finisher) this.finisher = look.signature.shot
    this.sound.play('extra_action', { pan: pan(hero.group.position.x), gain: 0.8 })
    void this.letters.show({ at: hero.anchor('head').add(V(-hero.facing * 0.55, 0.62, 0.3)), text: o.name, colors: [colors[0], colors[1]], size: 0.26, hold: 0.5 })
    this.stage.shards.burst({ at: hero.group.position.clone().add(V(0, 0.4, 0.3)), count: 26, dir: V(0, 1, 0), spread: 0.35, speed: 3.6, size: 0.14, life: 0.7, gravity: 0, shape: 'flame', colors: colors.slice(0, 2), box: [1, 0.6, 0.3] })
    hero.flash(colors[1], 0.45, 0.3)
    await this.stage.clock.wait(0.16)
  }

  async cast(o: CastCue) {
    const actor = this.hero(o.actor)
    if (!actor) return
    const { stage } = this, look = heroStage(actor.roleId)
    const signature = o.skillId && o.skillId === look.signature.skill ? SIGNATURES[look.signature.shot] : undefined
    const big = !!signature || o.opening === 'active'
    const colors = castColors(o.element, look.trail.colors)
    const targets = o.targets.flatMap(id => this.hero(id) ?? [])
    const context: CastContext = { stage, sound: this.sound, actor, targets, element: o.element, colors, power: signature ? 1.5 : big ? 1 : 0.6 }
    if (signature?.finisher && !signature.cast) this.finisher = look.signature.shot
    if (big && this.exchange) await this.rest(0.22)
    // 对峙途中触发的小技能不挪镜头，免得把那一击的悬念打断。
    const during = !!this.exchange || stage.orb.active
    if (big) {
      this.focus([o.actor, ...o.targets], signature ? 0.8 : 0.55, signature ? 0.5 : 0.28)
      void this.shoot(casterShot(actor), 0.34)
      this.sound.play('chant', { pan: pan(actor.group.position.x) })
    }
    const pose = actor.pose
    if (!during) actor.setPose('cast', { smear: 0.18, snap: 0.07 })
    const shut = aura(context, big)
    const side = -actor.facing
    const caption = this.letters.show({
      at: actor.anchor('head').add(V(side * (big ? 0.95 : 0.5), big ? 0.55 : 0.62, big ? 0.9 : 0.4)), text: o.name, colors: [colors[0], colors[1]],
      size: signature ? 0.62 : big ? 0.46 : 0.27, hold: 0, from: big ? 'slide' : 'pop', side,
    })
    await stage.clock.wait(big ? 0.42 : 0.2)
    if (o.cards?.length) await this.reveal({ by: o.actor, cards: o.cards })
    if (big && targets.some(t => t !== actor)) { void this.shoot(ARENA_SHOT, 0.3); await stage.clock.wait(0.14) }
    if (!during) actor.setPose('strike', { smear: 0.3, snap: 0.06 })
    if (signature?.cast) await signature.cast(this, context)
    else await MOTIONS[o.motion ?? 'pulse'](context)
    void shut(0.4)
    void caption(0.24)
    if (big) this.focus([], 0)
    if (!during) void stage.clock.wait(0.16).then(() => { if (actor.pose === 'strike') actor.setPose(pose === 'hurt' ? 'idle' : pose, { smear: 0.08 }) })
    await stage.clock.wait(big ? 0.16 : 0.04)
  }

  // ── 魔弹 ───────────────────────────────

  /** 魔弹：凝出一颗玻璃球，飞到目标面前悬住；传递时接住、变大、再甩出去。 */
  async missile(o: { from: string; to: string; power: number; card?: CardInfo }) {
    const from = this.hero(o.from), to = this.hero(o.to)
    if (!from || !to) return
    const { stage } = this, { orb } = stage
    if (this.exchange) await this.rest(0.2)
    this.focus([o.from, o.to], 0.5, 0.3)
    void this.shoot(ARENA_SHOT, 0.4)
    const passing = orb.active
    from.setPose('cast', { smear: 0.15, snap: 0.07 })
    if (passing) {
      this.hops += 1
      if (o.card) void this.flourish(from, o.card)
      await orb.travel(from.anchor('chest').add(V(from.facing * 0.55, 0.35, 0.5)), 0.13, 0.1, outQuad)
      this.sound.play('missile_pass', { pan: pan(from.group.position.x), rate: 1 + Math.min(this.hops, 6) * 0.07 })
      await orb.grow(o.power)
    } else {
      this.hops = 0
      await this.flourish(from, o.card)
      this.sound.play('missile_launch', { pan: pan(from.group.position.x) })
      await orb.appear(from.anchor('chest').add(V(from.facing * 0.6, 0.4, 0.5)), o.power)
      await stage.clock.wait(0.08)
    }
    from.setPose('strike', { smear: 0.3, snap: 0.06 })
    to.setMood('guard')
    await orb.travel(to.anchor('chest').add(V(to.facing * (0.75 + MissileOrb.size(o.power)), 0.2, 0.45)), 0.36, 0.95)
    from.setPose('idle')
    from.setMood('rest')
    this.sound.play('standoff_in', { rate: 1.15, gain: 0.7 })
  }

  async missileHit(o: { to: string; power: number }) {
    const hero = this.hero(o.to)
    if (!hero) return
    const { orb } = this.stage
    this.sound.tension(false)
    if (orb.active) await orb.travel(hero.anchor('chest').add(V(0, 0, 0.3)), 0.09, 0, inQuad)
    const dir = V(-hero.facing, 0.3, 0.1)
    void orb.burst(dir)
    this.sound.play('missile_hit', { pan: pan(hero.group.position.x) })
    this.wound(hero, dir, undefined, Math.min(3, o.power * 0.6))
    this.focus([o.to], 0.4, 0.25)
    await this.stage.clock.wait(0.1)
  }

  /** 传递到头，没有人接：玻璃球自己散掉。 */
  async missileEnd() {
    if (!this.stage.orb.active) return
    this.sound.tension(false)
    void this.stage.orb.burst()
    this.sound.play('ward_block', { gain: 0.6 })
    await this.stage.clock.wait(0.24)
  }

  /** 一张法术牌：亮牌，牌里的画化成动势冲向目标。 */
  async spell(o: { from: string; targets: string[]; card: CardInfo }) {
    const actor = this.hero(o.from)
    if (!actor) return
    if (this.exchange) await this.rest(0.22)
    const targets = o.targets.flatMap(id => this.hero(id) ?? [])
    this.focus([o.from, ...o.targets], 0.5, 0.28)
    void this.shoot(ARENA_SHOT, 0.36)
    actor.setPose('cast', { smear: 0.15 })
    await this.flourish(actor, o.card)
    actor.setPose('strike', { smear: 0.3 })
    this.sound.play(`cast_${elementCue(o.card.element)}`, { pan: pan(actor.group.position.x) })
    await MOTIONS.shot({ stage: this.stage, sound: this.sound, actor, targets, element: o.card.element, colors: castColors(o.card.element, heroStage(actor.roleId).trail.colors), power: 1 })
    actor.setPose('idle')
    this.focus([], 0)
  }

  // ── 牌的流动 ───────────────────────────

  /** 摸牌：从牌库滑进牌圈，不带冲击。 */
  async draw(o: { to: string; count: number; from?: string }) {
    const hero = this.hero(o.to)
    if (!hero || o.count <= 0) return
    const { stage } = this, giver = o.from ? this.hero(o.from) : undefined
    const base = hero.regalia.halo.count, gap = o.count > 4 ? 0.05 : 0.075
    await Promise.all(Array.from({ length: o.count }, (_, i) => stage.clock.wait(i * gap).then(async () => {
      const mesh = stage.cards.take()
      if (giver) { mesh.position.copy(giver.regalia.halo.pull().add(giver.group.position)); this.onLand?.(o.from!, -1) }
      else { mesh.position.copy(stage.deck.source(hero.group.position)); stage.deck.nudge(0.25) }
      mesh.scale.setScalar(0.42)
      this.sound.play('card_draw', { pan: pan(hero.group.position.x), rate: 0.95 + i * 0.03 })
      const to = hero.regalia.halo.slot(base + i).add(hero.group.position).add(V(0, 0, 0.1))
      await stage.cards.fly(mesh, to, 0.32, { bend: V(0, 0.5, 1.1), scale: 0.4, spin: 1 })
      stage.cards.release(mesh)
      hero.regalia.halo.slam()
      this.onLand?.(o.to, 1)
      this.sound.play('card_slot', { pan: pan(to.x), gain: 0.7 })
    })))
  }

  /** 公开的牌在角色身前亮一下，再化掉。 */
  async reveal(o: { by: string; cards: CardInfo[]; burn?: boolean }) {
    const hero = this.hero(o.by)
    if (!hero || !o.cards.length) return
    const { stage } = this, cards = o.cards.slice(0, 5), n = cards.length
    const centre = hero.group.position.clone().add(V(hero.facing * 0.85, 2.05, 1))
    this.sound.play('card_reveal', { pan: pan(centre.x) })
    const meshes = await Promise.all(cards.map(async (card, i) => {
      const mesh = stage.cards.take(card.face, card.element)
      mesh.position.copy(hero.regalia.halo.pull().add(hero.group.position))
      this.onLand?.(o.by, -1)
      const k = i - (n - 1) / 2
      await stage.cards.fly(mesh, centre.clone().add(V(k * 0.62, -Math.abs(k) * 0.08, 0)), 0.24, { bend: V(0, 0.4, 0.4), scale: n > 3 ? 0.78 : 0.95, rotation: new THREE.Euler(0, 0, -k * 0.09) })
      return { mesh, card }
    }))
    await stage.clock.wait(0.42)
    if (o.burn !== false) this.sound.play('discard', { pan: pan(centre.x) })
    for (const { mesh, card } of meshes) {
      stage.shards.burst({ at: mesh.position, count: 18, speed: 2.6, size: 0.13, life: 0.8, gravity: 3, element: card.element })
      void stage.cards.shatter(mesh, 0.24)
    }
    await stage.clock.wait(0.12)
  }

  /** 弃掉牌背朝外的牌。overflow 时是塞爆：在牌圈里直接崩碎。 */
  async discard(o: { by: string; count: number; overflow?: boolean }) {
    const hero = this.hero(o.by)
    if (!hero || o.count <= 0) return
    const { stage } = this
    if (o.overflow) { hero.setMood('strain'); hero.setPose('hurt', { smear: 0.1 }) }
    for (let i = 0; i < o.count; i++) {
      const at = hero.regalia.halo.pull().add(hero.group.position).add(V(0, 0, 0.2))
      this.onLand?.(o.by, -1)
      const mesh = stage.cards.take()
      mesh.position.copy(at)
      mesh.scale.setScalar(0.4)
      if (o.overflow) {
        mesh.material.uniforms.uGlowColor!.value.set('#ff3020')
        this.sound.play('card_burst', { pan: pan(at.x), rate: 1 - i * 0.03 })
        stage.shards.burst({ at, count: 30, speed: 4.6, size: 0.19, life: 1, gravity: 6, shape: 'glass', colors: ['#ff8a70', '#ff3020', '#cfe0ff', '#7fa4ff'] })
        stage.lights.flash(stage.clock, at, '#ff5030', 2, 0.24)
        this.shake(0.2)
        void stage.cards.shatter(mesh, 0.12)
        await stage.clock.wait(o.count > 3 ? 0.08 : 0.13)
      } else {
        this.sound.play('discard', { pan: pan(at.x), gain: 0.7 })
        void stage.cards.fly(mesh, at.clone().add(V(hero.facing * 0.6, 0.35, 0.8)), 0.24, { scale: 0.62, spin: 1 }).then(() => stage.cards.shatter(mesh, 0.2))
        await stage.clock.wait(0.07)
      }
    }
    if (o.overflow) void stage.clock.wait(0.25).then(() => { if (hero.pose === 'hurt') hero.setPose('idle') })
  }

  /** 士气：碎片飞向奉烛台，一支支把烛火吹灭。 */
  async morale(o: { side: Side; from: number; to: number; victim?: string }) {
    const { stage } = this, { candles } = stage
    if (o.to >= o.from) {
      for (let i = o.from; i < o.to; i++) { const at = candles.relight(stage.clock, o.side); if (at) this.sound.play('candle_light', { pan: pan(at.x) }); await stage.clock.wait(0.12) }
      this.onCandle?.(o.side, o.to)
      return
    }
    const victim = o.victim ? this.hero(o.victim) : undefined
    const loss = o.from - o.to
    if (loss > 1 || o.to <= 5) void this.shoot(altarShot(o.side), 0.42)
    for (let i = 0; i < loss; i++) {
      const tip = candles.tip(o.side, o.from - 1 - i)
      if (victim) {
        const from = victim.anchor('head').add(V(0, 0.35, 0))
        void stage.fx.bolt({ from, to: tip, element: undefined, colors: ['#ffffff', '#ff5a48', '#3a0a10'], seconds: 0.24, length: 0.7, thickness: 0.2, arc: 0.5, trail: 'glass' })
        await stage.clock.wait(0.2)
      }
      candles.snuff(stage.clock, o.side)
      this.onCandle?.(o.side, o.from - 1 - i)
      this.sound.play('candle_snuff', { pan: pan(tip.x) })
      stage.shards.burst({ at: tip, count: 9, dir: V(0, 1, 0), spread: 0.35, speed: 0.9, size: 0.26, life: 1.7, gravity: -0.35, drag: 1.2, glow: 0, shape: 'dust', colors: ['#3a3f58', '#23273c'] })
      stage.shards.burst({ at: tip, count: 8, speed: 2, size: 0.08, life: 0.7, gravity: 5, shape: 'glass', colors: ['#ff9a5a', '#ff4a30'] })
      await stage.clock.wait(loss > 3 ? 0.1 : 0.17)
    }
    if (o.to <= 5) { this.sound.play('morale_low'); await stage.clock.wait(0.3) }
  }

  // ── 星石与星杯 ─────────────────────────

  private stone(kind: StoneKind, at: THREE.Vector3) {
    const mesh = new THREE.Mesh(stoneGeometry(kind), stoneMaterial(kind, this.stage.ambience))
    mesh.position.copy(at)
    mesh.scale.setScalar(0.5)
    mesh.userData.noReflect = true
    this.stage.scene.add(mesh)
    return { mesh, done: () => { this.stage.scene.remove(mesh); mesh.geometry.dispose(); mesh.material.dispose() } }
  }

  private async flight(kind: StoneKind, from: THREE.Vector3, to: THREE.Vector3, seconds: number, lift = 1.1) {
    const { mesh, done } = this.stone(kind, from)
    mesh.material.uniforms.uGlow!.value = 0.5
    const mid = from.clone().lerp(to, 0.45).add(V(0, lift, 0.9)), a = V(0, 0, 0), b = V(0, 0, 0)
    await this.stage.clock.tween(seconds, t => {
      a.lerpVectors(from, mid, t); b.lerpVectors(mid, to, t)
      mesh.position.lerpVectors(a, b, t)
      mesh.rotation.set(t * 5, t * 7, 0)
      mesh.scale.setScalar(0.5 + 0.25 * Math.sin(t * Math.PI))
    }, inOutQuad)
    done()
  }

  /** 星石从人身上崩出，嵌进奉烛台；或从台上取走，化进人身。 */
  async stones(o: { side: Side; player?: string; kind: StoneKind; count: number; toCamp: boolean }) {
    const { stage } = this, hero = o.player ? this.hero(o.player) : undefined
    const colour = o.kind === 'gem' ? ['#ffb0bc', '#ff2f50'] : ['#c8f0ff', '#2fa8ff']
    for (let i = 0; i < o.count; i++) {
      const last = i === o.count - 1
      const run = async () => {
        if (o.toCamp) {
          const slot = stage.stones.freeSlot(o.side)
          if (!slot) return
          const from = hero ? hero.anchor('chest').add(V(0, 0.1, 0.4)) : altarPoint(o.side, 0, 1.2, 2.4)
          stage.stones.reserve(o.side, slot.index)
          this.sound.play(o.kind === 'gem' ? 'gem_pop' : 'crystal_pop', { pan: pan(from.x) })
          stage.shards.burst({ at: from, count: 16, speed: 3.2, size: 0.12, life: 0.7, gravity: 5, shape: 'glass', colors: colour })
          await this.flight(o.kind, from, slot.position, 0.5)
          stage.stones.socket(stage.clock, o.side, slot.index, o.kind)
          this.sound.play('stone_socket', { pan: pan(slot.position.x) })
        } else {
          const from = stage.stones.take(o.side, o.kind) ?? altarPoint(o.side, 0, 0.7, 0.6)
          const to = hero ? hero.anchor('chest').add(V(0, 0, 0.3)) : from.clone().add(V(0, 2, 0))
          this.sound.play('energy_take', { pan: pan(from.x) })
          await this.flight(o.kind, from, to, 0.42, 0.7)
          hero?.flash(colour[1]!, 0.5, 0.3)
          stage.shards.burst({ at: to, count: 14, speed: 2.2, size: 0.1, life: 0.6, gravity: 0.5, shape: 'glass', colors: colour })
        }
        this.onStone?.(o.side)
      }
      if (last) await run()
      else { void run(); await stage.clock.wait(0.1) }
    }
  }

  /** 合成星杯：三块星石熔成光流，涨满一扇窗，窗里是合成者的样子。 */
  async forge(o: { side: Side; index: number; used: StoneKind[]; maker?: string }) {
    const { stage } = this, { windows } = stage, hero = o.maker ? this.hero(o.maker) : undefined
    const index = Math.min(WINDOWS_PER_CAMP - 1, o.index)
    this.focus([], 0)
    hero?.setPose('cast', { smear: 0.1 })
    for (const other of stage.heroes.values()) if (other.side === o.side) other.setMood('watch')
    this.focusTarget = { dim: 0.45, drama: 0.35 }
    this.sound.duck(-8, 2.6)
    this.sound.play('stone_melt', { pan: pan(sign(o.side) * 5) })
    void this.shoot(windowShot(o.side, index), 1)
    const base = windows.center(o.side, index).clone()
    base.y = 1.3
    await stage.stones.melt(stage.clock, o.side, o.used, base)
    this.onStone?.(o.side)
    this.sound.play('window_fill', { pan: pan(base.x) })
    await windows.light(stage.clock, o.side, index, hero?.roleId)
    this.sound.play('window_lit', { pan: pan(base.x) })
    stage.shards.burst({ at: windows.center(o.side, index), count: 60, dir: V(-sign(o.side), 0, 0.6), spread: 0.9, speed: 2.6, size: 0.16, life: 2, gravity: 0.6, drag: 0.7, shape: 'glass', colors: [`#${this.stage.campColor(o.side).getHexString()}`, '#ffffff', '#ffe0a0'], box: [0.6, 4, 1.4] })
    this.focusTarget = { dim: 0, drama: 0 }
    await stage.clock.wait(0.55)
    hero?.setPose('idle')
    await this.shoot(WIDE_SHOT, 0.7)
    for (const other of stage.heroes.values()) if (other.side === o.side) other.setMood('rest')
  }

  // ── 治疗 ───────────────────────────────

  /** 一片金羽的飞行。 */
  async feather(from: THREE.Vector3, to: THREE.Vector3, seconds: number, arc = 0.3) {
    if (this.stage.clock.isSkipping) return
    const mesh = this.stage.fx.featherMesh()
    this.stage.scene.add(mesh)
    this.feathers.push(mesh)
    await this.stage.clock.tween(seconds, t => {
      mesh.position.lerpVectors(from, to, t)
      mesh.position.y += Math.sin(t * Math.PI) * arc
      mesh.quaternion.copy(this.stage.camera.camera.quaternion)
      mesh.rotateZ(Math.atan2(to.y - from.y, to.x - from.x) - Math.PI / 2 + Math.sin(t * 8) * 0.2)
    }, outCubic)
    this.stage.scene.remove(mesh)
    this.feathers = this.feathers.filter(m => m !== mesh)
  }

  async heal(o: { from?: string; to: string; count: number }) {
    const target = this.hero(o.to)
    if (!target || o.count <= 0) return
    const { stage } = this, source = o.from && o.from !== o.to ? this.hero(o.from) : undefined
    this.sound.play('heal', { pan: pan(target.group.position.x) })
    stage.lights.flash(stage.clock, target.anchor('chest').add(V(0, 0, 0.8)), '#ffd27a', 1.9, 0.8)
    await Promise.all(Array.from({ length: Math.min(o.count, 6) }, (_, i) => stage.clock.wait(i * 0.1).then(async () => {
      const at = source ? source.anchor('tip') : target.group.position.clone().add(V((i - 1) * 0.5, 3.6, 0.4))
      await this.feather(at, target.anchor('chest').add(V(0, 0.1, 0.5)), source ? 0.42 : 0.5, 0.8)
      target.regalia.gainFeather()
      stage.shards.burst({ at: target.anchor('chest').add(V(0, 0, 0.4)), count: 12, dir: V(0, 1, 0), spread: 0.8, speed: 1.6, size: 0.11, life: 1, gravity: -0.6, shape: 'feather', colors: ['#fff2c8', '#ffcf6a'] })
    })))
  }

  // ── 回合 ───────────────────────────────

  /** 星盘指针转过去，行动的人上前一步。 */
  async turn(o: { player: string; mine: boolean; extra?: boolean }) {
    const hero = this.hero(o.player)
    if (!hero) return
    const { stage } = this
    if (this.busy) await this.rest(0.3)
    for (const [id, other] of stage.heroes) {
      const active = id === o.player
      const u = other.ring.material.uniforms.uActive!
      if ((u.value as number) !== (active ? 1 : 0)) void stage.clock.tween(0.3, t => { u.value = active ? t : 1 - t })
      other.setMood(active ? 'ready' : 'rest')
      if (!active && other.group.position.distanceToSquared(other.home) > 1e-4) void other.moveTo(other.home, 0.35, inOutQuad)
    }
    this.sound.play(o.mine ? 'turn_mine' : 'turn_other', { pan: pan(hero.home.x) })
    void stage.floor.point(stage.clock, hero.home, 0.5)
    void hero.moveTo(hero.home.clone().add(V(hero.facing * 0.28, 0, 0.3)), 0.36, outCubic)
    void this.shoot(turnShot(hero.side, o.mine), 0.55)
    if (o.extra) this.sound.play('extra_action')
    await stage.clock.wait(o.mine ? 0.34 : 0.2)
  }

  // ── 状态与形态 ─────────────────────────

  async form(o: { player: string; role: string; form: string; color: string }) {
    const hero = this.hero(o.player)
    if (!hero) return
    const { stage } = this
    void this.shoot(casterShot(hero), 0.3)
    this.sound.play('form_break', { pan: pan(hero.group.position.x), delay: 0.24 })
    const shut = stage.fx.rose({ at: hero.group.position.clone().add(V(0, 1.45, -0.3)), size: 3.6, seconds: 0.4, fold: 10, colors: ['#ffffff', o.color, '#0c0a24'] })
    await stage.clock.wait(0.1)
    const change = hero.transform(o.role, o.form, o.color)
    await stage.clock.wait(0.36)
    stage.shards.burst({ at: hero.anchor('chest'), count: 70, speed: 4.6, size: 0.24, life: 1.2, gravity: 5, shape: 'glass', colors: [o.color, '#ffffff', '#9fb8ff'], box: [0.9, 1.9, 0.3] })
    stage.lights.flash(stage.clock, hero.anchor('chest').add(V(0, 0, 1)), o.color, 2.8, 0.5)
    this.shake(0.3)
    await change
    void shut(0.4)
    const veil = hero.uniforms.uVeil!, to = o.form === 'assassin_stealth_form' ? 0.92 : 0
    if ((veil.value as number) !== to) { const from = veil.value as number; this.sound.play(to ? 'stealth_in' : 'stealth_out'); await stage.clock.tween(0.35, t => { veil.value = from + (to - from) * t }, outQuad) }
  }

  /** 选角与开局用：直接摆好，不演。 */
  place(id: string) {
    const hero = this.hero(id)
    if (!hero) return
    hero.group.position.copy(hero.home)
    hero.setMood('rest')
    this.stepped.delete(id)
  }

  /** 状态牌放下：牌飞到目标身前，化成身上的东西。 */
  async bestow(o: { from: string; to: string; card: CardInfo; effect: string }) {
    const caster = this.hero(o.from), target = this.hero(o.to)
    if (!caster || !target) return
    const { stage } = this
    if (this.exchange) await this.rest(0.22)
    void this.shoot(ARENA_SHOT, 0.36)
    this.focus([o.from, o.to], 0.45, 0.25)
    caster.setPose('cast', { smear: 0.15 })
    const mesh = this.lift(caster, o.card)
    this.sound.play('card_throw', { pan: pan(caster.group.position.x) })
    await stage.cards.fly(mesh, caster.group.position.clone().add(V(caster.facing * 0.7, 2.1, 0.9)), 0.24, { scale: 1, rotation: new THREE.Euler(0, 0, 0) })
    await stage.clock.wait(0.3)
    caster.setPose('strike', { smear: 0.3 })
    const to = target.anchor('chest').add(V(target.facing * 0.4, 0, 0.6))
    await stage.cards.fly(mesh, to, o.from === o.to ? 0.16 : 0.3, { bend: V(0, 0.6, 0.6), scale: 0.8, ease: inQuad })
    stage.shards.burst({ at: to, count: 32, speed: 3, size: 0.15, life: 0.8, gravity: 2.4, element: o.card.element })
    void stage.cards.shatter(mesh, 0.18)
    this.don(target, o.effect)
    await stage.clock.wait(0.35)
    caster.setPose('idle')
    this.focus([], 0)
  }

  /** 效果刚落到身上的样子。随后的差值会用 sync 再对齐一次，重复调用无害。 */
  private don(hero: Hero, effect: string) {
    const { regalia } = hero, at = pan(hero.group.position.x), seal = sealElement(effect)
    if (effect === 'Shield') { this.sound.play('shield_place', { pan: at }); void regalia.raiseWard() }
    else if (effect === 'Poison') { this.sound.play('poison', { pan: at }); regalia.setPoison(1) }
    else if (effect === 'Weak') { this.sound.play('poison', { pan: at, rate: 0.8 }); regalia.setWeak(true); hero.flash('#8f7aa6', 0.6, 0.5) }
    else if (seal) { this.sound.play('seal_place', { pan: at }); void regalia.bindChain(seal) }
    else if (effect === 'FiveElementsBind') { this.sound.play('seal_place', { pan: at }); void regalia.bindChain('Light') }
    else { this.sound.play('token_up', { pan: at }); hero.flash('#ffe2a0', 0.5, 0.4) }
  }

  /** 已经挂在身上的效果发作。 */
  async trigger(o: { player: string; effect: string }) {
    const hero = this.hero(o.player)
    if (!hero) return
    const { stage } = this, at = pan(hero.group.position.x), seal = sealElement(o.effect) ?? (o.effect === 'FiveElementsBind' ? 'Light' : undefined)
    if (!this.exchange && !stage.orb.active) void this.shoot(casterShot(hero), 0.34)
    if (seal) {
      this.sound.play('seal_trigger', { pan: at })
      this.jolt(0.5)
      await hero.regalia.burstChain(seal)
      hero.setPose('hurt', { smear: 0.2 })
      stage.fx.impact({ at: hero.anchor('chest').add(V(0, 0, 0.35)), element: seal, power: 1.4 })
    } else if (o.effect === 'Poison') {
      this.sound.play('poison', { pan: at })
      hero.setMood('strain')
      stage.shards.burst({ at: hero.group.position.clone().add(V(0, 0.3, 0.3)), count: 34, dir: V(0, 1, 0), spread: 0.4, speed: 2.8, size: 0.16, life: 1.1, gravity: 0.4, shape: 'void', colors: ['#b8f060', '#4aa020', '#7a2a9a'], box: [1.2, 0.3, 0.5] })
      hero.flash('#7ad040', 0.6, 0.45)
    } else if (o.effect === 'Weak') {
      hero.setMood('strain')
      stage.shards.burst({ at: hero.anchor('head').add(V(0, 0.5, 0.2)), count: 26, dir: V(0, -1, 0), spread: 0.6, speed: 1.4, size: 0.16, life: 1.6, gravity: 1, shape: 'leaf', glow: 0.1, colors: ['#a58bb8', '#6f5f86', '#cbb7c9'], box: [1.1, 0.3, 0.4] })
    } else {
      this.sound.play('seal_trigger', { pan: at, gain: 0.7 })
      hero.flash('#ffe2a0', 0.6, 0.4)
    }
    await stage.clock.wait(0.42)
  }

  /** 能量变化：化进身体，或从身上碎出去付掉。 */
  async energy(o: { player: string; kind: StoneKind; change: number }) {
    const hero = this.hero(o.player)
    if (!hero || !o.change) return
    const { stage } = this, colours = o.kind === 'gem' ? ['#ffb0bc', '#ff2f50'] : ['#c8f0ff', '#2fa8ff']
    const heart = hero.anchor('chest').add(V(0, 0, 0.4))
    for (let i = 0; i < Math.min(3, Math.abs(o.change)); i++) {
      if (o.change > 0) { await this.flight(o.kind, heart.clone().add(V((i - 1) * 0.4, 2.2, 0.2)), heart, 0.34, 0.1); hero.flash(colours[1]!, 0.4, 0.25) }
      else {
        this.sound.play(o.kind === 'gem' ? 'gem_pop' : 'crystal_pop', { pan: pan(heart.x), rate: 1.1 })
        const over = hero.anchor('top').add(V((i - (Math.abs(o.change) - 1) / 2) * 0.5, 0.45, 0.4))
        await this.flight(o.kind, heart, over, 0.24, 0.2)
        stage.shards.burst({ at: over, count: 24, speed: 3.4, size: 0.13, life: 0.7, gravity: 3, shape: 'glass', colors: colours })
      }
    }
  }

  /** 指示物、盖牌的增减：身侧蹦出一粒光。 */
  async mark(o: { player: string; label: string; change: number }) {
    const hero = this.hero(o.player)
    if (!hero) return
    const up = o.change > 0
    this.sound.play(up ? 'token_up' : 'token_down', { pan: pan(hero.group.position.x) })
    this.stage.shards.burst({ at: hero.anchor('chest').add(V(-hero.facing * 0.5, 0.2, 0.4)), count: 10, dir: V(0, up ? 1 : -1, 0), spread: 0.6, speed: 1.8, size: 0.1, life: 0.7, gravity: 0, shape: 'ray', colors: up ? ['#fff0b8', '#ffd060'] : ['#8a94b8', '#5a6284'] })
    void this.letters.show({ at: hero.anchor('head').add(V(-hero.facing * 0.7, 0.2, 0.4)), text: `${o.label} ${up ? '+' : '−'}${Math.abs(o.change)}`, colors: up ? ['#fff2cc', '#ffcf6a'] : ['#c4ccea', '#8a94b8'], size: 0.19, hold: 0.7 })
    await this.stage.clock.wait(0.1)
  }

  async note(o: { player: string; text: string }) {
    const hero = this.hero(o.player)
    if (!hero) return
    this.sound.play('extra_action', { pan: pan(hero.group.position.x) })
    void this.letters.show({ at: hero.anchor('top').add(V(0, 0.42, 0.4)), text: o.text, colors: ['#fff6dc', '#ffcf6a'], size: 0.24, hold: 1 })
    hero.flash('#ffe2a0', 0.45, 0.35)
    await this.stage.clock.wait(0.22)
  }

  /** 开局：牌库转起来，每人发到自己的牌圈里。 */
  async deal(o: { hands: { playerId: string; count: number }[] }) {
    this.sound.play('deck_shuffle')
    this.stage.deck.nudge(1.4)
    await this.stage.clock.wait(0.3)
    await Promise.all(o.hands.map((h, i) => this.stage.clock.wait(i * 0.07).then(() => this.draw({ to: h.playerId, count: h.count }))))
  }

  /** 三十支烛从远到近逐支点亮，星盘醒来。 */
  async overture() {
    const { stage } = this
    stage.candles.sync('left', 0)
    stage.candles.sync('right', 0)
    this.focusTarget = { dim: 0.85, drama: 0.6 }
    stage.ambience.uniforms.uDim.value = 0.85
    stage.camera.cut({ pos: [0, 1.4, 15.5], look: [0, 2.4, 0], fov: 36 })
    void this.shoot(WIDE_SHOT, 2.6)
    this.sound.play('match_start')
    for (let i = 0; i < 15; i++) {
      for (const side of ['left', 'right'] as const) stage.candles.relight(stage.clock, side)
      this.focusTarget.dim = 0.85 * (1 - (i + 1) / 15)
      this.focusTarget.drama = 0.6 * (1 - (i + 1) / 15)
      await stage.clock.wait(0.12)
    }
    await stage.clock.wait(0.4)
  }

  /** 终局。星杯胜：五扇窗齐亮；士气胜：最后一支烛熄灭，全黑一拍，胜方亮起。 */
  async finale(o: { winner: Side; reason: 'cups' | 'morale' }) {
    const { stage } = this, loser: Side = o.winner === 'left' ? 'right' : 'left'
    await this.rest(0.4)
    const blackout = stage.pipeline.final.uniforms.uBlackout!
    if (o.reason === 'morale') {
      this.sound.duck(-30, 1.2)
      stage.candles.sync(loser, 0)
      await stage.clock.tween(0.5, t => { blackout.value = t })
      await stage.clock.wait(0.6)
      void stage.clock.tween(1, t => { blackout.value = 1 - t }, outQuad)
    }
    this.sound.play(o.winner === 'left' ? 'victory' : 'defeat')
    for (const hero of stage.heroes.values()) {
      if (hero.side === o.winner) { hero.setPose('cast', { smear: 0.1 }); hero.setMood('ready') }
      else { hero.setMood('strain'); hero.setPose('hurt', { smear: 0.05 }); this.silhouettes.set([...stage.heroes].find(([, h]) => h === hero)![0], 0.72) }
    }
    void this.shoot({ pos: [sign(o.winner) * 1.6, 1.3, 11.6], look: [sign(o.winner) * 2.6, 2.7, 0], fov: 38 }, 2.2)
    void stage.windows.surgeAll(stage.clock, o.winner, 1, 1.6)
    for (let i = 0; i < 5; i++) {
      stage.shards.burst({ at: stage.windows.center(o.winner, i), count: 34, dir: V(-sign(o.winner), 0.2, 0.8), spread: 0.9, speed: 3, size: 0.2, life: 2.8, gravity: 0.5, drag: 0.6, shape: 'glass', colors: [`#${stage.campColor(o.winner).getHexString()}`, '#ffffff', '#ffe0a0'], box: [0.6, 4, 1.2] })
      await stage.clock.wait(0.22)
    }
    await stage.clock.wait(1.4)
  }

  // ── 对齐局面 ───────────────────────────

  private links = new Map<string, { a: string; b: string; band: ReturnType<SanctumStage['fx']['link']> }>()

  /** 让台上每样东西与局面一致。一致的不动，所以每条事件之后都可以调用。 */
  sync(table: TableState) {
    const { stage } = this, wanted = new Set(Object.keys(table.seats))
    for (const id of [...stage.heroes.keys()]) if (!wanted.has(id)) stage.removeHero(id)
    for (const seat of Object.values(table.seats)) {
      let hero = stage.heroes.get(seat.id)
      if (hero && (hero.side !== seat.side || hero.home.distanceToSquared(seatPosition(seat.side, seat.slot)) > 1e-6)) {
        stage.removeHero(seat.id)
        hero = undefined
      }
      hero ??= stage.addHero(seat.id, seat.side, seat.slot)
      if (hero.roleId !== seat.role || hero.form !== seat.form) void hero.load(seat.role, seat.form)
      const { regalia } = hero
      if (regalia.halo.count !== seat.hand || regalia.halo.limit !== seat.handLimit) {
        if (regalia.halo.count === seat.hand) regalia.halo.setLimit(seat.handLimit)
        else regalia.halo.sync(seat.hand, seat.handLimit)
      }
      if (regalia.feathersHeld !== seat.heal) regalia.syncFeathers(seat.heal)
      const shield = stacks(seat, 'Shield') > 0
      if (shield && !regalia.warded) void regalia.raiseWard(false)
      // 圣盾正要去挡这一击时先别撤，由 ward 把它打碎。
      else if (!shield && regalia.warded && this.exchange?.defender !== seat.id && !stage.orb.active) void regalia.breakWard()
      regalia.setPoison(stacks(seat, 'Poison'))
      regalia.setWeak(stacks(seat, 'Weak') > 0)
      const seals = seat.field.filter(f => f.mode === 'Effect').flatMap(f => sealElement(f.effect) ?? (f.effect === 'FiveElementsBind' ? 'Light' : []))
      for (const element of seals) if (!regalia.chained(element)) void regalia.bindChain(element, false)
      for (const element of regalia.chainElements) if (!seals.includes(element)) regalia.loosenChain(element)
      const veil = seat.form === 'assassin_stealth_form' ? 0.92 : 0
      if (Math.abs((hero.uniforms.uVeil!.value as number) - veil) > 0.02 && !stage.clock.activeTracks) hero.uniforms.uVeil!.value = veil
    }
    const sides = new Map(Object.values(table.seats).map(s => [s.side, s.camp]))
    for (const [side, camp] of sides) {
      const state = table.camps[camp]
      if (stage.candles.value(side) !== state.morale) stage.candles.sync(side, state.morale)
      stage.stones.sync(side, state.gem, state.crystal)
      stage.windows.sync(side, state.cups, state.makers.map(id => (id ? table.seats[id]?.role : undefined)))
    }
    stage.deck.setCount(table.deck)
    this.syncLinks(table)
  }

  private syncLinks(table: TableState) {
    const wanted = new Map<string, [string, string, string, string]>()
    for (const seat of Object.values(table.seats)) for (const f of seat.field) {
      if (f.mode !== 'Effect' || !f.source_id || f.source_id === seat.id || !table.seats[f.source_id]) continue
      if (f.effect === 'SoulLink') wanted.set(`soul|${[seat.id, f.source_id].sort().join('|')}`, [f.source_id, seat.id, '#fff0c0', '#4f9fff'])
      if (f.effect === 'BloodSharedLife') wanted.set(`blood|${[seat.id, f.source_id].sort().join('|')}`, [f.source_id, seat.id, '#ffd0d0', '#e02848'])
    }
    for (const [key, link] of this.links) if (!wanted.has(key)) { this.links.delete(key); void link.band.fade(0.4) }
    for (const [key, [a, b, core, main]] of wanted) {
      if (this.links.has(key)) continue
      const band = this.stage.fx.link(core, main, 0.26)
      this.links.set(key, { a, b, band })
      this.sound.play('chain_link', { gain: 0.6 })
      void band.reveal(0.5)
    }
  }

  dispose() {
    this.stage.scene.remove(this.letters.group)
    this.letters.dispose()
  }

}
