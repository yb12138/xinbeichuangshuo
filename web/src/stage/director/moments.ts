import type { Item } from './director'
import type { TableState } from './table'

export type MomentKind = 'chain' | 'burst' | 'final'

/** 一段可以重演的戏：开场时的局面，加上当时的全部步骤与事件。 */
export interface Moment {
  kind: MomentKind
  /** 应战段数、爆牌张数或造成的伤害，写在标题里。 */
  value: number
  before: TableState
  items: Item[]
  turn: number
}

const clone = <T>(value: T): T => JSON.parse(JSON.stringify(value)) as T

/** 边演边记，终局时选出最长的应战链、最大的一次爆牌和决胜一击。 */
export class MomentRecorder {
  private before: TableState | null = null
  private items: Item[] = []
  private hops = 0
  private lost = 0
  private chain: Moment | null = null
  private burst: Moment | null = null
  private last: Moment | null = null

  see(item: Item, table: TableState) {
    if (!this.before || (item.kind === 'step' && item.step.type === 'mark-previous')) {
      this.close()
      this.before = clone(table)
      this.items = []
      this.hops = this.lost = 0
    }
    // 事件里大段的日志文字对重演没有用处。
    if (item.kind === 'event' && item.event?.gameplay_type === 'log') return
    this.items.push(item)
    if (item.kind === 'step' && item.step.type === 'tabletop-play' && ['counter', 'missile'].includes(item.step.action.kind)) this.hops++
    if (item.kind === 'event') for (const d of item.event?.deltas ?? []) if (d.type === 'morale' && (d.value ?? 0) < 0) this.lost -= d.value!
    if (item.kind === 'event' && item.event?.game_result) this.close(true)
  }

  private close(final = false) {
    if (!this.before || !this.items.length) return
    const make = (kind: MomentKind, value: number): Moment => ({ kind, value, before: this.before!, items: [...this.items], turn: this.before!.turn })
    if (this.hops > (this.chain?.value ?? 0)) this.chain = make('chain', this.hops)
    if (this.lost > (this.burst?.value ?? 0)) this.burst = make('burst', this.lost)
    if (final) this.last = make('final', this.lost)
  }

  best(): Moment[] {
    const picked = [this.chain, this.burst, this.last].filter((m): m is Moment => !!m)
    return picked.filter((m, i) => picked.findIndex(o => o.items[0] === m.items[0]) === i || m.kind === 'final')
  }

  reset() {
    this.before = null
    this.items = []
    this.hops = this.lost = 0
    this.chain = this.burst = this.last = null
  }
}
