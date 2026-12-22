import * as THREE from 'three'
import type { Hero } from '../actors/hero'
import { inQuad, outCubic, outExpo, outQuad } from '../core/ease'
import { ELEMENT_LIGHT } from '../core/glsl'
import { MOTIONS, type CastContext } from './casts'
import type { Performer } from './performer'

/**
 * 招牌技镜头脚本。
 * finisher：打出去的攻击命中时，用它代替普通的贯穿；cast：发动技能时，用它代替通用动势。
 */
export interface Signature {
  finisher?(p: Performer, attacker: Hero, defender: Hero, element?: string): Promise<void>
  cast?(p: Performer, c: CastContext): Promise<void>
}

const V = (x: number, y: number, z: number) => new THREE.Vector3(x, y, z)
const chest = (h: Hero) => h.anchor('chest').add(V(0, 0, 0.35))
const RED: [string, string, string] = ['#ffd2b8', '#ff2436', '#33040a']

export const SIGNATURES: Record<string, Signature> = {
  /** 狂战士·撕裂：跳到最高处再劈下来，整片地砖从中间裂开。 */
  overheadSplit: {
    async finisher(p, a, d, element) {
      const { stage } = p, f = a.facing
      p.sound.duck(-9, 0.5)
      a.setPose('cast', { smear: 0.3, snap: 0.14 })
      const ground = a.group.position.clone()
      p.push({ pos: [d.group.position.x - f * 1.5, 0.75, 9.1], look: [d.group.position.x - f * 0.5, 2.05, 4.1], fov: 37, roll: f * 0.03 }, 0.26)
      await a.moveTo(ground.clone().add(V(f * 0.35, 1.35, 0.1)), 0.26, outQuad)
      p.sound.play('swing_heavy', { rate: 0.82, gain: 1.15 })
      await stage.clock.wait(0.09)
      a.setPose('strike', { smear: 1, snap: 0.24 })
      void a.moveTo(d.group.position.clone().add(V(-f * 1.45, 0, 0.12)), 0.1, inQuad)
      void stage.fx.slash({ at: d.group.position.clone().add(V(-f * 0.35, 1.55, 0.7)), element, colors: element ? undefined : RED, facing: f, radius: 2.25, width: 1.7, span: 2.6, tilt: 0.12, seconds: 0.11, linger: 0.55, teeth: 1 })
      await stage.fx.slash({ at: d.group.position.clone().add(V(-f * 0.35, 1.45, 0.85)), colors: RED, facing: f, radius: 1.9, width: 0.7, span: 2.7, tilt: 0.2, seconds: 0.12, linger: 0.5, teeth: 1, art: 0 })
      stage.fx.floorCrack({ at: d.group.position, colors: RED, size: 7.5, linger: 2.4, spokes: 19 })
      stage.shards.burst({ at: d.group.position.clone().add(V(0, 0.1, 0.3)), count: 70, dir: V(0, 1, 0.15), spread: 0.75, speed: 7, size: 0.28, life: 1.3, gravity: 11, shape: 'block', colors: ['#6d7fc4', '#a9bcff', '#2b3566', '#ff4a4a'], box: [2.4, 0.1, 0.8] })
      p.jolt(1)
    },
  },
  /** 圣女·圣疗：三片金羽升到穹顶下，停一拍，再各自落到人身上。 */
  threeFeathers: {
    async cast(p, c) {
      const { stage, actor } = c
      p.sound.play('heal', { rate: 0.9 })
      const crown = [-0.9, 0, 0.9].map(x => actor.group.position.clone().add(V(x, 3.35 + (x ? 0 : 0.35), 0.3)))
      await Promise.all(crown.map((to, i) => stage.clock.wait(i * 0.09).then(() => p.feather(actor.anchor('chest'), to, 0.4, 0.5))))
      stage.lights.flash(stage.clock, crown[1]!, '#ffdc8a', 2.6, 1)
      const targets = c.targets.length ? c.targets : [actor]
      await Promise.all(crown.map(async (from, i) => {
        stage.shards.burst({ at: from, count: 16, speed: 1.6, size: 0.13, life: 1.1, gravity: 0.4, shape: 'feather', colors: ['#fff0c0', '#ffc75a'] })
        await stage.clock.wait(0.12 + i * 0.1)
        await p.feather(from, chest(targets[i % targets.length]!), 0.36, 0.2)
      }))
    },
  },
  /** 风之剑圣·圣剑：没有对峙，一刀把画面切成两半。 */
  splitScreen: {
    async finisher(p, a, d, element) {
      const { stage } = p, f = a.facing, u = stage.pipeline.final.uniforms
      p.sound.tension(false)
      p.sound.duck(-16, 0.7)
      p.push({ pos: [d.group.position.x - f * 0.7, 1.2, 8], look: [d.group.position.x - f * 0.35, 1.5, 4.1], fov: 31, roll: -f * 0.05 }, 0.12)
      a.setPose('cast', { smear: 0.1 })
      await stage.clock.wait(0.2)
      a.setPose('strike', { smear: 1.8 })
      void a.moveTo(d.group.position.clone().add(V(f * 1.25, 0, 0.35)), 0.07, outExpo)
      p.sound.play('slash_split')
      if (!p.reduced) {
        u.uSplitAngle!.value = f * 0.42
        u.uSplitCenter!.value.set(0.5 + f * 0.04, 0.5)
        await stage.clock.tween(0.08, t => { u.uSplit!.value = t; u.uSaturation!.value = 1.06 - 0.75 * t }, outExpo)
      }
      await stage.fx.slash({ at: chest(d), element, colors: element ? undefined : ['#ffffff', '#a8ffe0', '#0c4a3c'], facing: f, radius: 2.4, width: 0.5, span: 2.4, tilt: 0.62, seconds: 0.07, linger: 0.5, art: 0 })
      await stage.clock.wait(0.24)
      if (!p.reduced) void stage.clock.tween(0.2, t => { u.uSplit!.value = 1 - t; u.uSaturation!.value = 0.31 + 0.75 * t }, inQuad)
      p.jolt(0.7)
    },
  },
  /** 封印师·五系束缚：五色锁链从五个方向射来，同时收紧。 */
  fiveChains: {
    async cast(p, c) {
      const { stage } = c
      p.sound.play('seal_place')
      await Promise.all((c.targets.length ? c.targets : [c.actor]).map(async h => {
        const shut = stage.fx.rose({ at: h.group.position.clone(), colors: ['#fff4d0', '#e8c060', '#2a1c08'], size: 4, floor: true, fold: 5, seconds: 0.4 })
        const elements = ['Fire', 'Water', 'Earth', 'Wind', 'Thunder']
        const bands = elements.map((e, i) => {
          const a = -0.35 + i / 4 * (Math.PI + 0.7), from = h.group.position.clone().add(V(Math.cos(a) * 3.4, 0.4 + Math.sin(a) * 3.4, 0.2))
          const band = stage.fx.link(ELEMENT_LIGHT[e]![0], ELEMENT_LIGHT[e]![1], 0.4)
          band.place(from, chest(h))
          return band
        })
        for (const [i, band] of bands.entries()) { void band.reveal(0.22); p.sound.play('chain_link', { rate: 0.9 + i * 0.06 }); await stage.clock.wait(0.07) }
        await stage.clock.wait(0.2)
        p.jolt(0.5)
        for (const e of elements) stage.shards.burst({ at: chest(h), count: 9, speed: 4, size: 0.15, life: 0.8, gravity: 4, element: e })
        for (const band of bands) void band.fade(0.28)
        void shut(0.5)
      }))
    },
  },
  /** 魔法少女·毁灭风暴：两颗流星砸穿天窗。 */
  twinMeteors: {
    async cast(p, c) {
      const { stage, actor } = c, targets = c.targets.length ? c.targets : [actor]
      p.sound.duck(-8, 0.9)
      p.sound.play('missile_launch', { rate: 0.7 })
      p.push({ pos: [0, 1.5, 12.4], look: [targets[0]!.group.position.x * 0.4, 2.6, 0], fov: 40 }, 0.42)
      await stage.clock.wait(0.34)
      const pink: [string, string, string] = ['#ffe6fb', '#ff4fb4', '#4a0a5a']
      await Promise.all(targets.slice(0, 2).map(async (h, i) => {
        await stage.clock.wait(i * 0.16)
        const to = chest(h)
        const roof = V(to.x * 0.4 - actor.facing * 1.4, 7.6, -2.4)
        stage.shards.burst({ at: roof, count: 46, dir: V(0, -1, 0.5), spread: 0.8, speed: 4, size: 0.3, life: 1.6, gravity: 5, shape: 'glass', colors: ['#7f9dff', '#dfe8ff', '#ff8ad6'] })
        await stage.fx.bolt({ from: roof, to, colors: pink, seconds: 0.36, length: 3.6, thickness: 1.5, lance: true, ease: inQuad, trail: 'glass' })
        stage.fx.floorCrack({ at: h.group.position, colors: pink, size: 4.6, linger: 1.8, spokes: 17 })
        stage.fx.impact({ at: to, dir: V(actor.facing, 0.6, 0.2), power: 2 })
        p.sound.play('missile_hit', { rate: 0.85, pan: to.x / 5 })
        p.jolt(0.9)
      }))
    },
  },
  /** 暗杀者·潜行：一声轻响，人碎成玻璃，只剩一圈轮廓。 */
  glassVeil: {
    async cast(p, c) {
      const { stage, actor } = c
      p.sound.play('stealth_in')
      p.sound.duck(-7, 0.8)
      stage.shards.burst({ at: chest(actor), count: 54, speed: 1.8, size: 0.24, life: 1.2, gravity: 0.3, drag: 2.6, shape: 'glass', colors: ['#d8ffe8', '#3fd89a', '#7f94c8'], box: [0.7, 2, 0.2] })
      const veil = actor.uniforms.uVeil!
      await stage.clock.tween(0.45, t => { veil.value = Math.max(veil.value as number, t * 0.92) }, outCubic)
      if (c.targets.some(t => t !== actor)) await MOTIONS.shift(c)
    },
  },
}
