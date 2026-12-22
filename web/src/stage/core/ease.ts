export type Ease = (t: number) => number

export const clamp01 = (t: number) => Math.max(0, Math.min(1, t))
export const lerp = (a: number, b: number, t: number) => a + (b - a) * t
export const remap = (v: number, a: number, b: number) => clamp01((v - a) / (b - a))
export const smooth = (t: number) => t * t * (3 - 2 * t)

export const linear: Ease = t => t
export const inQuad: Ease = t => t * t
export const outQuad: Ease = t => 1 - (1 - t) * (1 - t)
export const inOutQuad: Ease = t => (t < 0.5 ? 2 * t * t : 1 - 2 * (1 - t) * (1 - t))
export const inCubic: Ease = t => t * t * t
export const outCubic: Ease = t => 1 - (1 - t) ** 3
export const inOutCubic: Ease = t => (t < 0.5 ? 4 * t * t * t : 1 - 4 * (1 - t) ** 3)
export const outQuint: Ease = t => 1 - (1 - t) ** 5
export const inQuint: Ease = t => t ** 5
export const outExpo: Ease = t => (t >= 1 ? 1 : 1 - 2 ** (-10 * t))
export const inExpo: Ease = t => (t <= 0 ? 0 : 2 ** (10 * t - 10))
export const outBack: Ease = t => 1 + 2.7 * (t - 1) ** 3 + 1.7 * (t - 1) ** 2
export const inBack: Ease = t => 2.7 * t * t * t - 1.7 * t * t
/** 起来再落回去，用于一次性的冲击。 */
export const pulse: Ease = t => Math.sin(clamp01(t) * Math.PI)
/** 猛地到位，然后慢慢松开。 */
export const kick: Ease = t => (t < 0.12 ? outQuad(t / 0.12) : 1 - inOutQuad((t - 0.12) / 0.88))
/** 带余震的回弹，落点为 1。 */
export const spring: Ease = t => 1 - Math.cos(t * Math.PI * 3.2) * Math.exp(-5.5 * t) * (1 - t)
