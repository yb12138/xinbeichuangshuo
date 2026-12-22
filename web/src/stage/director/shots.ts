import type { Hero } from '../actors/hero'
import { WIDE_SHOT, type Shot } from '../core/cameraRig'
import { WINDOW_HEIGHT, SILL_Y, sign, wallSpot, type Side } from '../scene/layout'

/** 双人对峙：低机位平视，两人都要全身入画。towards 让镜头偏向更该看的一侧。 */
export function duelShot(leftX: number, rightX: number, towards: Side, depth = 0): Shot {
  const middle = (leftX + rightX) / 2, width = Math.max(2.9, rightX - leftX)
  const distance = 4.1 + width * 0.52 - depth
  const lean = sign(towards)
  return { pos: [middle - lean * 0.75, 1.12, 4.1 + distance], look: [middle + lean * 0.12, 1.42, 4.1], fov: 33, roll: lean * -0.018 }
}

/** 推向挨打的人。 */
export function impactShot(hero: Hero, close = 0): Shot {
  const p = hero.group.position, s = sign(hero.side)
  return { pos: [p.x - s * (1.15 - close * 0.2), 1.5 - close * 0.15, p.z + 4.7 - close], look: [p.x - s * 0.25, 1.62, p.z], fov: 32, roll: s * 0.02 }
}

/** 施法者半身仰拍。 */
export function casterShot(hero: Hero): Shot {
  const p = hero.group.position, s = sign(hero.side)
  return { pos: [p.x - s * 1.5, 1.05, p.z + 4.5], look: [p.x - s * 0.35, 1.66, p.z], fov: 33, roll: s * -0.03 }
}

/** 从施法者一侧看向对方全队。 */
export function sweepShot(side: Side): Shot {
  const s = sign(side)
  return { pos: [-s * 1.7, 2.05, 10.6], look: [s * 1.35, 1.6, 0.6], fov: 33 }
}

/** 法术与魔弹：比全景近一点，六个人都还在画面里。 */
export const ARENA_SHOT: Shot = { pos: [0, 2.25, 11.7], look: [0, 1.6, 0.4], fov: 33 }

/** 仰望某扇窗。 */
export function windowShot(side: Side, index: number): Shot {
  const spot = wallSpot(side, index), s = sign(side)
  const y = SILL_Y + WINDOW_HEIGHT * 0.48
  return { pos: [spot.position.x * 0.16 - s * 1.1, 1.25, spot.position.z + 9.6], look: [spot.position.x * 0.86, y * 0.92, spot.position.z], fov: 36 }
}

/** 爆牌的人和本队奉烛台同框，看得见碎片飞过去、烛火熄灭。 */
export function altarShot(side: Side): Shot {
  const s = sign(side)
  return { pos: [s * 3.1, 1.95, 10], look: [s * 3.75, 1.45, 1.6], fov: 31 }
}

/** 轮到某人行动：全景里向他偏一点。 */
export function turnShot(side: Side, mine: boolean): Shot {
  const s = sign(side)
  if (mine) return { pos: [-0.55, 2.55, 12.35], look: [0.15, 1.68, 0], fov: 33.5 }
  return { pos: [s * 0.5, 2.7, 12.5], look: [s * 0.35, 1.7, 0], fov: 33.7 }
}

export { WIDE_SHOT }
