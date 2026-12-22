import * as THREE from 'three'
import type { Hero } from '../actors/hero'
import { inOutQuad, inQuad, outCubic, outExpo, outQuad } from '../core/ease'
import type { Body, HeroStage } from '../heroes'
import type { SanctumStage } from '../stage'
import type { Sound } from './sound'

export interface Blow {
  stage: SanctumStage
  sound: Sound
  attacker: Hero
  defender: Hero
  look: HeroStage
  element?: string
  /** 兵刃停住的位置：目标身前半步。 */
  contact: THREE.Vector3
  /** 出招姿势下，兵刃尖正好够到接触点的站位。 */
  stand: THREE.Vector3
}

interface Move {
  /** 从起手到兵刃停在目标面前。 */
  strike(b: Blow): Promise<void>
  /** 对峙解除后贯穿过去。 */
  drive(b: Blow): Promise<void>
}

const V = (x: number, y: number, z: number) => new THREE.Vector3(x, y, z)
const at = (hero: Hero, forward: number, up: number, near = 0.4) => hero.group.position.clone().add(V(hero.facing * forward, up, near))
const pan = (x: number) => Math.max(-0.8, Math.min(0.8, x / 4.5))

function lean(b: Blow, hero: Hero, to: number, seconds: number, ease = outQuad) {
  const u = hero.uniforms.uLean!, from = u.value as number
  return b.stage.clock.tween(seconds, t => { u.value = from + (to - from) * t }, ease)
}

function back(b: Blow, distance: number) {
  return b.stand.clone().add(V(-b.attacker.facing * distance, 0, 0))
}

/** 有元素用元素色，没有就用角色自己的刀路色。 */
const tint = (b: Blow) => (b.element ? undefined : b.look.trail.colors)

const swingSound: Record<Body, string> = { cleave: 'swing_heavy', swift: 'swing_fast', thrust: 'thrust', shoot: 'bow_release', close: 'stab', chant: 'chant', dance: 'talisman' }

/** 重劈：腾身后仰，抡满一整圈砸下来，地砖开裂。 */
const cleave: Move = {
  async strike(b) {
    const { attacker: a, stage } = b, f = a.facing
    a.setPose('cast', { snap: 0.08, smear: 0.15 })
    void lean(b, a, -0.16, 0.24)
    b.sound.play(swingSound.cleave, { pan: pan(a.group.position.x), delay: 0.16 })
    await a.moveTo(back(b, 1.15), 0.27, outQuad, 0.42)
    a.setPose('strike', { smear: 0.8, snap: 0.17 })
    void lean(b, a, 0.05, 0.1)
    void a.moveTo(b.stand, 0.12, inQuad, 0.3)
    await stage.fx.slash({
      at: b.stand.clone().add(V(f * 0.75, 1.3, 0.55)), element: b.element, colors: tint(b), facing: f, radius: 1.72, width: 1.12 * b.look.trail.width, span: 2.75, tilt: 0.42,
      seconds: 0.13, linger: 0.42, teeth: b.look.trail.shape === 'sawtooth' ? 1 : 0,
    })
    stage.fx.floorCrack({ at: b.contact.clone().add(V(-f * 0.25, 0, 0)), element: b.element, colors: tint(b), size: 3.4 })
    stage.shards.burst({ at: V(b.contact.x, 0.1, b.contact.z), count: 26, dir: V(0, 1, 0.2), spread: 0.7, speed: 4.4, size: 0.18, life: 1, gravity: 9, shape: 'block', colors: ['#5a6aa8', '#93a7e6', '#2b3566'] })
    stage.camera.shake(0.5)
    stage.camera.punch(0.35)
  },
  async drive(b) {
    const { attacker: a, stage } = b, f = a.facing
    void a.moveTo(b.stand.clone().add(V(f * 0.4, 0, 0)), 0.09, outExpo)
    void stage.fx.slash({ at: at(a, 1.2, 1.15, 0.7), element: b.element, colors: tint(b), facing: f, radius: 1.35, width: 1 * b.look.trail.width, span: 2.1, tilt: 1.5, seconds: 0.09, linger: 0.34, teeth: b.look.trail.shape === 'sawtooth' ? 1 : 0 })
    await stage.clock.wait(0.05)
  },
}

/** 快斩：几乎看不见的贴地冲刺，一道平扫的弧。 */
const swift: Move = {
  async strike(b) {
    const { attacker: a, stage } = b, f = a.facing
    void lean(b, a, -0.1, 0.13)
    await a.moveTo(back(b, 2), 0.15, outQuad)
    await stage.clock.wait(0.07)
    b.sound.play(swingSound.swift, { pan: pan(a.group.position.x) })
    const from = a.group.position.clone()
    a.setPose('strike', { smear: 1.3, snap: 0.05 })
    void lean(b, a, 0.08, 0.08)
    stage.shards.burst({ at: from.clone().add(V(0, 0.7, 0.2)), count: 14, dir: V(-f, 0.25, 0), spread: 0.35, speed: 5, size: 0.12, life: 0.5, gravity: 1, element: b.element, shape: b.element ? undefined : 'ray', colors: tint(b)?.slice(0, 2), box: [0.4, 1.2, 0.2] })
    void a.moveTo(b.stand, 0.09, outExpo)
    void stage.fx.slash({ at: b.stand.clone().add(V(f * 0.55, 1.12, 0.35)), element: b.element, colors: tint(b), facing: f, radius: 1.55, width: 0.56 * b.look.trail.width, span: 2.9, tilt: 0.12, pitch: 1.12, seconds: 0.09, linger: 0.3 })
    await stage.fx.slash({ at: b.stand.clone().add(V(f * 0.7, 1.22, 0.4)), element: b.element, colors: tint(b), facing: f, radius: 1.2, width: 0.22, span: 2.5, tilt: 0.35, pitch: 0.86, seconds: 0.11, linger: 0.4, art: 0 })
    stage.camera.punch(0.2)
  },
  async drive(b) {
    const { attacker: a, stage } = b, f = a.facing
    // 一步穿过去，停在对手身后。
    a.setPose('strike', { smear: 1 })
    void a.moveTo(b.defender.group.position.clone().add(V(f * 0.85, 0, 0.35)), 0.1, outExpo)
    void stage.fx.slash({ at: at(b.defender, 0, 1.2, 0.6), element: b.element, colors: tint(b), facing: f, radius: 1.5, width: 0.42, span: 2.7, tilt: 0.85, pitch: 0.5, seconds: 0.08, linger: 0.34 })
    await stage.clock.wait(0.06)
  },
}

/** 突刺：全身收成弓，再一线贯出。 */
const thrust: Move = {
  async strike(b) {
    const { attacker: a, stage } = b, f = a.facing
    void lean(b, a, -0.2, 0.2)
    await a.moveTo(back(b, 1.5), 0.22, outCubic)
    b.sound.play(swingSound.thrust, { pan: pan(a.group.position.x) })
    a.setPose('strike', { smear: 1, snap: 0.04 })
    void lean(b, a, 0.06, 0.08)
    void a.moveTo(b.stand, 0.1, outExpo)
    const tip = b.contact.clone(), from = tip.clone().add(V(-f * 2.6, -0.05, 0.05))
    void stage.fx.plume({ from: from.clone().add(V(0, 0, -0.1)), to: tip, element: b.element, thickness: 0.95, overshoot: 1.12, seconds: 0.12, linger: 0.34, gain: 1.25 })
    await stage.fx.bolt({ from, to: tip, element: b.element, colors: tint(b), seconds: 0.11, length: 2.4, thickness: 0.52, lance: true, ease: outQuad })
    stage.camera.punch(0.28)
  },
  async drive(b) {
    const { attacker: a, stage } = b, f = a.facing
    void a.moveTo(b.stand.clone().add(V(f * 0.55, 0, 0)), 0.08, outExpo)
    void stage.fx.bolt({ from: b.contact.clone(), to: b.contact.clone().add(V(f * 2.6, 0.05, 0)), element: b.element, colors: tint(b), seconds: 0.12, length: 2.8, thickness: 0.7, lance: true })
    await stage.clock.wait(0.05)
  },
}

/** 射击：拉满弓定住，箭飞到目标眼前才停。 */
const shoot: Move = {
  async strike(b) {
    const { attacker: a, stage } = b, f = a.facing
    const far = V(b.defender.group.position.x - f * 4.1, 0, b.stand.z - 0.35)
    void a.moveTo(far, 0.24, outCubic)
    a.setPose('strike', { smear: 0.2, snap: 0.05 })
    b.sound.play('bow_draw', { pan: pan(far.x) })
    void lean(b, a, -0.07, 0.3)
    await stage.clock.wait(0.24)
    const tip = a.anchor('tip')
    const spark = stage.fx.star({ at: tip, element: b.element, size: 0.9, seconds: 0.16, heat: 0.9, spokes: 6 })
    await stage.clock.wait(0.14)
    void spark.release()
    b.sound.play(swingSound.shoot, { pan: pan(far.x) })
    void lean(b, a, 0.05, 0.08)
    await stage.fx.bolt({ from: tip, to: b.contact, element: b.element, colors: tint(b), seconds: 0.13, length: 1.9, thickness: 0.44, ease: outQuad })
    stage.camera.punch(0.16)
  },
  async drive(b) {
    const { stage } = b, f = b.attacker.facing
    void stage.fx.bolt({ from: b.contact.clone(), to: b.contact.clone().add(V(f * 3.4, 0.1, -0.2)), element: b.element, colors: tint(b), seconds: 0.14, length: 2.3, thickness: 0.6 })
    void stage.fx.plume({ from: b.contact.clone(), to: b.contact.clone().add(V(f * 2.2, 0, 0)), element: b.element, thickness: 1.1, seconds: 0.12, linger: 0.3 })
    await stage.clock.wait(0.05)
  },
}

/** 近身：化成碎影，再在眼前交叉切出。 */
const close: Move = {
  async strike(b) {
    const { attacker: a, stage } = b, f = a.facing
    const u = a.uniforms, veil = u.uVeil!.value as number
    b.sound.play('stealth_out', { gain: 0.5, pan: pan(a.group.position.x) })
    stage.shards.burst({ at: a.anchor('chest'), count: 22, speed: 2.6, size: 0.13, life: 0.5, gravity: 0, drag: 4, colors: b.look.trail.colors?.slice(0, 2), shape: 'glass', box: [0.6, 1.8, 0.2] })
    await stage.clock.tween(0.12, t => { u.uOpacity!.value = 1 - t; u.uVeil!.value = veil + (1 - veil) * t }, inQuad)
    a.group.position.copy(b.stand).add(V(-f * 0.35, 0, 0.1))
    a.setPose('strike', { smear: 0.4, snap: 0.1 })
    b.sound.play(swingSound.close, { pan: pan(a.group.position.x) })
    void stage.clock.tween(0.08, t => { u.uOpacity!.value = t; u.uVeil!.value = 1 + (veil - 1) * t })
    void a.moveTo(b.stand, 0.08, outExpo)
    const middle = b.contact.clone().add(V(-f * 0.25, 0, 0.2))
    void stage.fx.slash({ at: middle, element: b.element, colors: tint(b), facing: f, radius: 0.95, width: 0.46, span: 2.3, tilt: -0.35, seconds: 0.08, linger: 0.34 })
    await stage.clock.wait(0.05)
    await stage.fx.slash({ at: middle, element: b.element, colors: tint(b), facing: f, radius: 0.95, width: 0.46, span: 2.3, tilt: 1.2, seconds: 0.08, linger: 0.34 })
    stage.camera.punch(0.18)
  },
  async drive(b) {
    const { attacker: a, stage } = b, f = a.facing
    void a.moveTo(b.stand.clone().add(V(f * 0.35, 0, 0)), 0.07, outExpo)
    for (const tilt of [0.1, 1.45, 0.75]) {
      void stage.fx.slash({ at: at(b.defender, 0.15, 1.25, 0.6), element: b.element, colors: tint(b), facing: f, radius: 0.85, width: 0.4, span: 2.4, tilt, seconds: 0.06, linger: 0.26 })
      await stage.clock.wait(0.035)
    }
  },
}

/** 咏唱：脚下开一扇圆窗，牌里的画从掌中冲出去。 */
const chant: Move = {
  async strike(b) {
    const { attacker: a, stage } = b
    a.setPose('cast', { snap: 0.05, smear: 0.1 })
    b.sound.play(swingSound.chant, { pan: pan(a.group.position.x) })
    const shut = stage.fx.rose({ at: a.group.position.clone(), element: b.element, colors: tint(b), size: 2.5, floor: true, seconds: 0.26 })
    await a.moveTo(back(b, 0.5), 0.26, outQuad, 0.12)
    a.setPose('strike', { smear: 0.35, snap: 0.06 })
    void a.moveTo(b.stand, 0.12, outCubic)
    const tip = a.anchor('tip')
    stage.lights.flash(stage.clock, tip, '#ffffff', 3, 0.2)
    void stage.fx.bolt({ from: tip, to: b.contact, element: b.element, colors: tint(b), seconds: 0.15, length: 1.3, thickness: 0.6, trail: false })
    await stage.fx.plume({ from: tip, to: b.contact, element: b.element, thickness: 1.5, overshoot: 1.15, seconds: 0.17, linger: 0.4 })
    void shut(0.5)
    stage.camera.punch(0.16)
  },
  async drive(b) {
    const { stage } = b, f = b.attacker.facing
    void stage.fx.plume({ from: b.contact.clone().add(V(-f * 0.7, 0, 0)), to: b.contact.clone().add(V(f * 1.7, 0.1, 0)), element: b.element, thickness: 1.8, seconds: 0.11, linger: 0.36 })
    await stage.clock.wait(0.06)
  },
}

/** 符舞：转一整圈，三道符从不同弧线汇到一点。 */
const dance: Move = {
  async strike(b) {
    const { attacker: a, stage } = b, f = a.facing, u = a.uniforms
    b.sound.play(swingSound.dance, { pan: pan(a.group.position.x) })
    void a.moveTo(b.stand, 0.32, inOutQuad, 0.18)
    let flipped = false
    await stage.clock.tween(0.32, t => {
      u.uTurn!.value = Math.cos(t * Math.PI * 2)
      if (!flipped && t > 0.5) { flipped = true; a.setPose('strike', { smear: 0, snap: 0.04 }) }
    }, inOutQuad)
    u.uTurn!.value = 1
    const tip = a.anchor('tip')
    const flights = [0.75, 0.1, -0.5].map((arc, i) => stage.clock.wait(i * 0.04).then(() => stage.fx.bolt({
      from: tip.clone().add(V(0, (i - 1) * 0.12, 0)), to: b.contact, element: b.element, colors: tint(b), seconds: 0.18, length: 0.9, thickness: 0.3, arc,
    })))
    await Promise.all(flights)
    stage.shards.burst({ at: b.contact, count: 14, dir: V(-f, 0.3, 0), spread: 0.8, speed: 2.4, size: 0.12, life: 0.7, gravity: 2, element: b.element, colors: tint(b)?.slice(0, 2), shape: b.look.trail.shape === 'petal' ? 'leaf' : undefined })
    stage.camera.punch(0.12)
  },
  async drive(b) {
    const { stage } = b, f = b.attacker.facing
    for (const y of [0.35, 0, -0.35]) void stage.fx.bolt({ from: b.contact.clone().add(V(-f * 0.3, y, 0)), to: b.contact.clone().add(V(f * 2, y * 0.3, 0)), element: b.element, colors: tint(b), seconds: 0.12, length: 1.3, thickness: 0.36 })
    void stage.fx.plume({ from: b.contact.clone(), to: b.contact.clone().add(V(f * 1.5, 0, 0)), element: b.element, thickness: 1.3, seconds: 0.11, linger: 0.3 })
    await stage.clock.wait(0.06)
  },
}

export const BODIES: Record<Body, Move> = { cleave, swift, thrust, shoot, close, chant, dance }
