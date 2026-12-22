export type PoseName = 'idle' | 'strike' | 'cast' | 'hurt'
export const POSES: PoseName[] = ['idle', 'strike', 'cast', 'hurt']

/** 坐标都以图片左上角为原点，宽高归一化到 0..1；人物在原图里一律面向右。 */
export interface PoseRig {
  /** 图片像素尺寸 */
  size: [number, number]
  /** 每像素对应的世界长度，已按头部大小统一，四张姿势身材一致 */
  unit: number
  /** 站立点（双脚中间的落地处） */
  feet: [number, number]
  /** 头部中心与半径 */
  head: [number, number, number]
  chest: [number, number]
  /** 出手点：武器尖端或施法的手 */
  tip: [number, number]
  /** 人物外接框 x0,y0,x1,y1（以下为 0..1，y 向下） */
  box: [number, number, number, number]
  /** 飘动点：x, y, 半径, 幅度。头发、披风、飘带的末端。 */
  flutter: [number, number, number, number][]
}

export interface HeroRig {
  id: string
  poses: Partial<Record<PoseName, PoseRig>>
  /** 形态立绘：form id → 待机与出招 */
  forms?: Record<string, Partial<Record<PoseName, PoseRig>>>
}

export const HERO_HEIGHT = 2.62

/** 没有标注时按整图估一个能用的默认值。 */
export function defaultRig(width = 864, height = 1152): PoseRig {
  return {
    size: [width, height], unit: HERO_HEIGHT / (height * 0.9), feet: [0.5, 0.95], head: [0.5, 0.13, 0.07], chest: [0.5, 0.34],
    tip: [0.85, 0.5], box: [0.12, 0.04, 0.88, 0.96], flutter: [],
  }
}
