import * as THREE from 'three'

export type Side = 'left' | 'right'
export const SIDES: Side[] = ['left', 'right']
export const sign = (side: Side) => (side === 'left' ? -1 : 1)
export const other = (side: Side): Side => (side === 'left' ? 'right' : 'left')

/** 左队从前到后三个站位，右队镜像。0 号永远是最靠近镜头的位置。 */
const SEAT_LEFT: [number, number, number][] = [
  [-3.12, 0, 3.05],
  [-2.72, 0, 0.7],
  [-1.85, 0, -1.65],
]

export function seatPosition(side: Side, slot: number): THREE.Vector3 {
  const [x, y, z] = SEAT_LEFT[slot] ?? SEAT_LEFT[SEAT_LEFT.length - 1]!
  return new THREE.Vector3(side === 'left' ? x : -x, y, z)
}

/** 交手时双方走到台前的位置。 */
export function duelPosition(side: Side): THREE.Vector3 {
  return new THREE.Vector3(sign(side) * 1.42, 0, 4.15)
}

export const DIAL_CENTER = new THREE.Vector3(0, 0, 2.1)
export const DIAL_RADIUS = 2.75
export const DECK_CENTER = new THREE.Vector3(0, 5.05, -0.6)

export const WINDOW_ASPECT = 512 / 1392
export const WINDOW_HEIGHT = 5.7
export const WINDOW_WIDTH = WINDOW_HEIGHT * WINDOW_ASPECT
export const SILL_Y = 1.02

export interface WallSpot {
  position: THREE.Vector3
  /** 朝向殿内的法线 */
  normal: THREE.Vector3
  /** 沿墙向远处的方向 */
  along: THREE.Vector3
  yaw: number
}

const WALL_NEAR = new THREE.Vector2(-6.75, -0.9)
const WALL_FAR = new THREE.Vector2(-3.55, -10.4)

/** t 从 0（最近的窗）到 4（最远的窗）；半整数是窗间的立柱。 */
export function wallSpot(side: Side, t: number): WallSpot {
  const k = t / 4
  // 向外微微弓起，像张开的两翼。
  const bow = Math.sin(Math.max(0, Math.min(1, k)) * Math.PI) * 0.42
  const x = THREE.MathUtils.lerp(WALL_NEAR.x, WALL_FAR.x, k) - bow
  const z = THREE.MathUtils.lerp(WALL_NEAR.y, WALL_FAR.y, k)
  const dx = WALL_FAR.x - WALL_NEAR.x - Math.cos(k * Math.PI) * Math.PI * 0.42
  const dz = WALL_FAR.y - WALL_NEAR.y
  const s = side === 'left' ? 1 : -1
  const along = new THREE.Vector3(dx * s, 0, dz).normalize()
  const normal = new THREE.Vector3(-along.z * s, 0, along.x * s)
  return { position: new THREE.Vector3(x * s, 0, z), normal, along, yaw: Math.atan2(normal.x, normal.z) }
}

export const CANDLES_PER_CAMP = 15
export const WINDOWS_PER_CAMP = 5
export const STONES_PER_CAMP = 5
export const ALTAR_PITCH = 0.335
export const ALTAR_ROWS = 3

/**
 * 每队一座铁制奉烛台，立在第一扇窗前，不会被角色挡住：三排烛每排五支，
 * 最前沿是五个星石凹槽。士气剩一排就是告急，一眼能数。
 */
const ALTAR_CENTER = new THREE.Vector3(-5.52, 0, 0.62)
const ALTAR_FRONT = new THREE.Vector3(0.42, 0, 1).normalize()
const ALTAR_RIGHT = new THREE.Vector3(ALTAR_FRONT.z, 0, -ALTAR_FRONT.x)

/** 台面坐标：u 从左到右，v 朝前，y 高度。右队是左队的镜像。 */
export function altarPoint(side: Side, u: number, v: number, y: number): THREE.Vector3 {
  const p = ALTAR_CENTER.clone().addScaledVector(ALTAR_RIGHT, u).addScaledVector(ALTAR_FRONT, v)
  return new THREE.Vector3(side === 'left' ? p.x : -p.x, y, p.z)
}

export function altarYaw(side: Side) {
  const yaw = Math.atan2(ALTAR_FRONT.x, ALTAR_FRONT.z)
  return side === 'left' ? yaw : -yaw
}

export const altarRow = (row: number) => ({ v: 0.3 - row * 0.32, y: 0.5 + row * 0.26 })

/** 0 号在最前排，最后熄灭。 */
export function candlePosition(side: Side, index: number): { position: THREE.Vector3; height: number } {
  const row = Math.floor(index / 5), column = index % 5
  const { v, y } = altarRow(row)
  const height = 0.2 + ((index * 37) % 11) / 11 * 0.12
  return { position: altarPoint(side, (column - 2) * ALTAR_PITCH, v, y), height }
}

export function stonePosition(side: Side, slot: number): THREE.Vector3 {
  return altarPoint(side, (slot - 2) * ALTAR_PITCH, 0.64, 0.46)
}
