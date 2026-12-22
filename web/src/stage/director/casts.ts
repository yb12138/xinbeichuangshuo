import * as THREE from 'three'
import type { Hero } from '../actors/hero'
import type { SkillMotion } from '../../constants/skillAnimationMap'
import { inOutQuad, inQuad } from '../core/ease'
import { elementLight } from '../core/glsl'
import type { ShardShape } from '../fx/shards'
import type { SanctumStage } from '../stage'
import type { Sound } from './sound'

export interface CastContext {
  stage: SanctumStage
  sound: Sound
  actor: Hero
  targets: Hero[]
  element?: string
  /** [亮芯, 主色, 暗边]：有元素取元素色，否则取角色自己的颜色。 */
  colors: [string, string, string]
  /** 0.55 是随手触发，1 是主动发动，1.5 是招牌 */
  power: number
}

const V = (x: number, y: number, z: number) => new THREE.Vector3(x, y, z)
const chest = (h: Hero) => h.anchor('chest').add(V(0, 0, 0.35))
const all = (c: CastContext) => (c.targets.length ? c.targets : [c.actor])
const stagger = (c: CastContext, step: number, run: (hero: Hero, i: number) => Promise<unknown> | void) =>
  Promise.all(all(c).map((h, i) => c.stage.clock.wait(i * step).then(() => run(h, i))))

function hitSpark(c: CastContext, at: THREE.Vector3, count = 26, shape?: ShardShape) {
  c.stage.shards.burst({ at, count: Math.round(count * c.power), speed: 3.6, size: 0.15, life: 0.8, gravity: 4, element: c.element, shape, colors: c.colors.slice(0, 2) })
  c.stage.lights.flash(c.stage.clock, at.clone().add(V(0, 0, 0.6)), c.colors[1], 1.8 * c.power, 0.35)
}

/** 十二种动势。只演「这一招怎么过去」，伤害、治疗、状态由后面的步骤接着演。 */
export const MOTIONS: Record<SkillMotion, (c: CastContext) => Promise<void>> = {
  /** 斩：隔空一刀，落在每个目标身上。 */
  async cut(c) {
    await stagger(c, 0.09, h => {
      hitSpark(c, chest(h))
      c.sound.play('swing_fast', { rate: 1.05 })
      return c.stage.fx.slash({ at: chest(h), element: c.element, colors: c.element ? undefined : c.colors, facing: c.actor.facing, radius: 1.05, width: 0.55, span: 2.5, tilt: 0.9, seconds: 0.11, linger: 0.34 })
    })
  },
  /** 射：一道光矢直取。 */
  async shot(c) {
    const from = c.actor.anchor('tip')
    c.sound.play('bow_release', { gain: 0.8 })
    await stagger(c, 0.07, h => c.stage.fx.bolt({ from, to: chest(h), element: c.element, colors: c.element ? undefined : c.colors, seconds: 0.2, length: 1.6, thickness: 0.42, arc: h === c.actor ? 0.9 : 0.15 }).then(() => hitSpark(c, chest(h))))
  },
  /** 暴：漫天碎光倾泻。 */
  async storm(c) {
    c.sound.play(`cast_${(c.element ?? 'wind').toLowerCase()}`)
    const drops = Math.round(5 * c.power)
    await stagger(c, 0.05, h => Promise.all(Array.from({ length: drops }, (_, i) => c.stage.clock.wait(i * 0.045 + Math.random() * 0.03).then(async () => {
      const to = chest(h).add(V((Math.random() - 0.5) * 0.8, (Math.random() - 0.5) * 1, 0))
      await c.stage.fx.bolt({ from: to.clone().add(V(-c.actor.facing * (1.4 + Math.random()), 3.6, 0.3)), to, element: c.element, colors: c.element ? undefined : c.colors, seconds: 0.2, length: 1.1, thickness: 0.3, trail: false })
      hitSpark(c, to, 9)
    }))))
  },
  /** 护：玻璃屏从地面升起围住目标。 */
  async ward(c) {
    c.sound.play('ward_open', { gain: 0.8 })
    await stagger(c, 0.07, async h => {
      const shut = c.stage.fx.rose({ at: h.group.position.clone().add(V(h.facing * 0.5, 1.25, 0.35)), colors: c.colors, size: 2.1, fold: 6, seconds: 0.3 })
      c.stage.shards.burst({ at: h.group.position.clone().add(V(0, 0.1, 0.2)), count: 20, dir: V(0, 1, 0), spread: 0.25, speed: 3.4, size: 0.18, life: 0.9, gravity: 1.5, shape: 'glass', colors: c.colors.slice(0, 2), box: [1.4, 0.1, 0.5] })
      await c.stage.clock.wait(0.42)
      void shut(0.4)
    })
  },
  /** 封：符阵由外向内收拢，在目标脚下合上。 */
  async seal(c) {
    c.sound.play('seal_place', { gain: 0.85 })
    await stagger(c, 0.08, async h => {
      const shut = c.stage.fx.rose({ at: h.group.position.clone(), colors: c.colors, element: c.element, size: 3.1, floor: true, fold: 5, seconds: 0.34 })
      for (let i = 0; i < 6; i++) {
        const a = i / 6 * Math.PI * 2, from = h.group.position.clone().add(V(Math.cos(a) * 1.9, 1.3 + Math.sin(a) * 0.9, 0.4 + Math.sin(a) * 0.5))
        void c.stage.fx.bolt({ from, to: chest(h), element: c.element, colors: c.element ? undefined : c.colors, seconds: 0.3, length: 0.8, thickness: 0.18, ease: inQuad, trail: false })
      }
      await c.stage.clock.wait(0.32)
      hitSpark(c, chest(h), 22)
      void shut(0.42)
    })
  },
  /** 连：一条光带把施法者和目标系在一起。 */
  async link(c) {
    c.sound.play('chain_link')
    await stagger(c, 0.08, async h => {
      const from = h === c.actor ? chest(h).add(V(0, 2.4, 0)) : chest(c.actor)
      const band = c.stage.fx.link(c.colors[0], c.colors[1], 0.42)
      band.place(from, chest(h))
      await band.reveal(0.26)
      hitSpark(c, chest(h), 16)
      await c.stage.clock.wait(0.24)
      void band.fade(0.3)
    })
  },
  /** 绽：光瓣从目标身上层层打开，向上飘散。 */
  async bloom(c) {
    c.sound.play('heal', { rate: 1.06, gain: 0.7 })
    await stagger(c, 0.08, async h => {
      const at = chest(h)
      const shut = c.stage.fx.rose({ at: at.clone().add(V(0, 0.1, -0.7)), colors: c.colors, element: c.element, size: 2.6 * Math.min(1.2, 0.7 + c.power * 0.3), fold: 12, seconds: 0.36 })
      c.stage.shards.burst({ at: h.group.position.clone().add(V(0, 0.3, 0.3)), count: Math.round(26 * c.power), dir: V(0, 1, 0), spread: 0.4, speed: 2.3, size: 0.15, life: 1.4, gravity: -0.4, shape: c.element ? undefined : 'leaf', element: c.element, colors: c.colors.slice(0, 2), box: [1.1, 0.4, 0.4] })
      c.stage.lights.flash(c.stage.clock, at, c.colors[1], 1.8, 0.7)
      await c.stage.clock.wait(0.4)
      void shut(0.5)
    })
  },
  /** 震：一圈冲击从施法者荡开。 */
  async pulse(c) {
    const { actor, stage } = c
    c.sound.play(c.element ? `hit_${c.element.toLowerCase()}` : 'extra_action', { gain: 0.8 })
    stage.fx.floorCrack({ at: actor.group.position, element: c.element, colors: c.element ? undefined : c.colors, size: 3.6 * c.power, linger: 0.9, spokes: 15 })
    void stage.fx.star({ at: actor.anchor('chest').add(V(0, 0, 0.3)), element: c.element, size: 2.4 * c.power, heat: 0.7, spokes: 14 }).release()
    stage.shards.burst({ at: actor.anchor('chest'), count: Math.round(34 * c.power), speed: 5.4, size: 0.15, life: 0.8, gravity: 2, element: c.element, colors: c.colors.slice(0, 2) })
    await stage.clock.wait(0.16)
    if (c.targets.some(t => t !== actor)) await stagger({ ...c, targets: c.targets.filter(t => t !== actor) }, 0.06, h => { hitSpark(c, chest(h), 22) })
    await stage.clock.wait(0.14)
  },
  /** 聚：四散的碎片倒流进施法者手里。 */
  async gather(c) {
    const { actor, stage } = c, hand = actor.anchor('tip')
    c.sound.play('energy_take', { rate: 0.92 })
    const n = Math.round(9 * c.power)
    const sources = c.targets.filter(t => t !== actor)
    await Promise.all(Array.from({ length: n }, (_, i) => stage.clock.wait(i * 0.025).then(() => {
      const a = i / n * Math.PI * 2, from = sources.length ? chest(sources[i % sources.length]!) : hand.clone().add(V(Math.cos(a) * 1.7, Math.sin(a) * 1.3, 0.2))
      return stage.fx.bolt({ from, to: hand, element: c.element, colors: c.element ? undefined : c.colors, seconds: 0.26, length: 0.6, thickness: 0.18, ease: inQuad, arc: sources.length ? 0.5 : 0, trail: false })
    })))
    void stage.fx.star({ at: hand, element: c.element, size: 1.3 * c.power, heat: 0.9, spokes: 8 }).release()
  },
  /** 移：身形错开成几层碎影，再合成一个。 */
  async shift(c) {
    const { stage } = c
    c.sound.play('stealth_out', { rate: 1.1, gain: 0.7 })
    await stagger(c, 0.06, async h => {
      const u = h.uniforms.uTurn!
      stage.shards.burst({ at: chest(h), count: Math.round(28 * c.power), speed: 2.4, size: 0.18, life: 0.7, gravity: 0, drag: 3.4, shape: 'glass', colors: c.colors.slice(0, 2), box: [0.8, 1.9, 0.2] })
      if (h === c.actor) await stage.clock.tween(0.34, t => { u.value = Math.cos(t * Math.PI * 2) }, inOutQuad)
      else await stage.clock.wait(0.24)
      u.value = 1
    })
  },
  /** 坠：天穹落下一块巨大的玻璃。 */
  async fall(c) {
    const { stage } = c
    c.sound.play(`cast_${(c.element ?? 'earth').toLowerCase()}`)
    await stagger(c, 0.1, async h => {
      const to = chest(h)
      await stage.fx.bolt({ from: to.clone().add(V(-c.actor.facing * 2.6, 6.4, -1.6)), to, element: c.element, colors: c.element ? undefined : c.colors, seconds: 0.36, length: 2.6, thickness: 1, lance: true, ease: inQuad, trail: 'block' })
      stage.fx.floorCrack({ at: h.group.position, element: c.element, colors: c.element ? undefined : c.colors, size: 3.2 })
      stage.camera.shake(0.36 * c.power)
      hitSpark(c, to, 40, 'block')
    })
  },
  /** 歌：一圈圈声纹推出去，带着细长的光片。 */
  async song(c) {
    const { actor, stage } = c
    c.sound.play('talisman', { rate: 0.94 })
    for (let i = 0; i < 3; i++) {
      const shut = stage.fx.rose({ at: chest(actor).add(V(actor.facing * i * 0.25, 0.1, 0.1)), colors: c.colors, element: c.element, size: 1.1 + i * 0.8, fold: 8 + i * 4, seconds: 0.2, gain: 0.9 })
      void stage.clock.wait(0.2).then(() => shut(0.3))
      await stage.clock.wait(0.09)
    }
    await stagger(c, 0.06, h => {
      const band = stage.fx.link(c.colors[0], c.colors[1], 0.3)
      band.place(chest(actor), h === actor ? chest(actor).add(V(0, 1.8, 0)) : chest(h))
      return band.reveal(0.24).then(() => { hitSpark(c, chest(h), 14, 'leaf'); void band.fade(0.24) })
    })
  },
}

/** 施法者身后的玫瑰窗与起手光。返回收起的函数。 */
export function aura(c: CastContext, big: boolean) {
  const { stage, actor } = c
  const shut = stage.fx.rose({
    at: big ? actor.group.position.clone().add(V(0, 1.6, -0.35)) : actor.group.position.clone(),
    element: c.element, colors: c.colors, size: big ? 3.7 : 2.3, floor: !big, seconds: big ? 0.42 : 0.26, fold: big ? 10 : 8,
  })
  stage.lights.flash(stage.clock, actor.anchor('head').add(V(actor.facing * 0.5, 0.2, 0.9)), c.colors[1], big ? 2 : 1.2, big ? 0.9 : 0.5)
  stage.shards.burst({
    at: actor.group.position.clone().add(V(0, 0.2, 0.2)), count: big ? 26 : 12, dir: V(0, 1, 0), spread: 0.3, speed: 2.8, size: 0.13, life: 1.1, gravity: -0.2,
    element: c.element, colors: c.colors.slice(0, 2), box: [1.3, 0.2, 0.5],
  })
  return shut
}

export const castColors = (element: string | undefined, fallback: [string, string, string] | undefined): [string, string, string] =>
  (element ? elementLight(element) : fallback ?? elementLight(undefined))
