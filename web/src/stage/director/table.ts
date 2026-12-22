import type { Card, FieldCard, PlayerView } from '../../types/game'
import type { TimelineDelta } from '../../network/protocol'
import type { Side } from '../scene/layout'

export type CampId = 'Red' | 'Blue'

export interface SeatState {
  id: string
  name: string
  role: string
  camp: CampId
  side: Side
  /** 队内站位，0 离镜头最近。 */
  slot: number
  form: string
  tapped: boolean
  hand: number
  handLimit: number
  heal: number
  healLimit: number
  gem: number
  crystal: number
  energyLimit: number
  field: FieldCard[]
  tokens: Record<string, number>
}

export interface CampState {
  morale: number
  gem: number
  crystal: number
  cups: number
  /** 每座星杯由谁合成，窗里画的就是他。 */
  makers: (string | undefined)[]
}

/** 台上此刻应该显示的局面。演到哪一步，它就停在哪一步；快照可能已经领先好几拍。 */
export interface TableState {
  seats: Record<string, SeatState>
  camps: Record<CampId, CampState>
  deck: number
  discard: number
  turnPlayer: string
  turn: number
}

export interface SnapshotLike {
  players: Record<string, PlayerView>
  redMorale: number; blueMorale: number
  redCups: number; blueCups: number
  redGems: number; blueGems: number
  redCrystals: number; blueCrystals: number
  deckCount: number; discardCount: number
  currentPlayer: string; turnNumber: number
}

export const emptyTable = (): TableState => ({
  seats: {}, camps: { Red: { morale: 15, gem: 0, crystal: 0, cups: 0, makers: [] }, Blue: { morale: 15, gem: 0, crystal: 0, cups: 0, makers: [] } },
  deck: 126, discard: 0, turnPlayer: '', turn: 0,
})

export const campOf = (camp: string | undefined): CampId => (camp === 'Red' ? 'Red' : 'Blue')
export const rival = (camp: CampId): CampId => (camp === 'Red' ? 'Blue' : 'Red')

/**
 * 站位：我方永远在左，我站最前。其余人按行动顺序从我往后排，
 * 所以「下一个轮到谁」总是从前往后读。旁观时以蓝方为左。
 */
export function seating(players: Record<string, Pick<PlayerView, 'id' | 'camp'>>, order: string[], me: string): Record<string, { side: Side; slot: number }> {
  const ids = [...order.filter(id => players[id]), ...Object.keys(players).filter(id => !order.includes(id)).sort()]
  const at = Math.max(0, ids.indexOf(me))
  const cycle = [...ids.slice(at), ...ids.slice(0, at)]
  const home = players[me] ? campOf(players[me]!.camp) : 'Blue'
  const next = { left: 0, right: 0 }
  const seats: Record<string, { side: Side; slot: number }> = {}
  for (const id of cycle) {
    const side: Side = campOf(players[id]!.camp) === home ? 'left' : 'right'
    seats[id] = { side, slot: next[side]++ }
  }
  return seats
}

export function seatFrom(player: PlayerView, place: { side: Side; slot: number }): SeatState {
  return {
    id: player.id, name: player.name, role: player.role, camp: campOf(player.camp), ...place,
    form: player.form ?? '', tapped: player.orientation === 'Tapped',
    hand: player.hand_count, handLimit: player.max_hand, heal: player.heal, healLimit: player.max_heal, gem: player.gem, crystal: player.crystal,
    energyLimit: player.energy_cap ?? 3, field: [...(player.field ?? [])], tokens: { ...(player.tokens ?? {}), ...(player.indicators ?? {}) },
  }
}

/** 用快照整体覆盖。已有的合成者名单保留，快照里没有这项信息。 */
export function tableFrom(snapshot: SnapshotLike, places: Record<string, { side: Side; slot: number }>, previous?: TableState): TableState {
  const seats: Record<string, SeatState> = {}
  for (const player of Object.values(snapshot.players)) if (player.role) seats[player.id] = seatFrom(player, places[player.id] ?? { side: 'left', slot: 0 })
  const camp = (id: CampId, morale: number, gem: number, crystal: number, cups: number): CampState => ({
    morale, gem, crystal, cups, makers: Array.from({ length: cups }, (_, i) => previous?.camps[id].makers[i]),
  })
  return {
    seats,
    camps: {
      Red: camp('Red', snapshot.redMorale, snapshot.redGems, snapshot.redCrystals, snapshot.redCups),
      Blue: camp('Blue', snapshot.blueMorale, snapshot.blueGems, snapshot.blueCrystals, snapshot.blueCups),
    },
    deck: snapshot.deckCount, discard: snapshot.discardCount, turnPlayer: snapshot.currentPlayer, turn: snapshot.turnNumber,
  }
}

const sameField = (a: FieldCard, b: FieldCard) => a.effect === b.effect && a.mode === b.mode && (!a.card?.id || !b.card?.id || a.card.id === b.card.id)

/** 服务端省略零值：没有 after 就是变成 0。 */
const landed = (delta: TimelineDelta) => delta.after ?? 0

/** 把一条差值落到台面上。未知类型忽略，最终由快照对齐。 */
export function applyDelta(table: TableState, delta: TimelineDelta): void {
  const seat = delta.target_user_id ? table.seats[delta.target_user_id] : undefined
  const camp = delta.camp ? table.camps[campOf(delta.camp)] : undefined
  switch (delta.type) {
    case 'morale': if (camp) camp.morale = landed(delta); break
    case 'team_gem': if (camp) camp.gem = landed(delta); break
    case 'team_crystal': if (camp) camp.crystal = landed(delta); break
    case 'team_cup': if (camp) camp.cups = landed(delta); break
    case 'player_gem': if (seat) seat.gem = landed(delta); break
    case 'player_crystal': if (seat) seat.crystal = landed(delta); break
    case 'heal': if (seat) seat.heal = landed(delta); break
    case 'hand_count': if (seat) seat.hand = landed(delta); break
    case 'max_hand': if (seat) seat.handLimit = landed(delta); break
    case 'deck_count': table.deck = landed(delta); break
    case 'discard_count': table.discard = landed(delta); break
    case 'form': if (seat) seat.form = delta.after_text ?? ''; break
    case 'orientation': if (seat) seat.tapped = delta.after_text === 'Tapped'; break
    case 'field_card_added': if (seat && delta.field_card) seat.field.push(delta.field_card); break
    case 'field_card_removed':
      if (seat && delta.field_card) {
        const at = seat.field.findIndex(f => sameField(f, delta.field_card!))
        if (at >= 0) seat.field.splice(at, 1)
      }
      break
    case 'token':
      if (seat && delta.field) {
        const key = delta.field.slice(delta.field.indexOf(':') + 1)
        const value = delta.after ?? (seat.tokens[key] ?? 0) + (delta.value ?? 0)
        if (value > 0) seat.tokens[key] = value
        else delete seat.tokens[key]
      }
      break
  }
}

export const effects = (seat: SeatState) => seat.field.filter(f => f.mode === 'Effect')
export const covers = (seat: SeatState) => seat.field.filter(f => f.mode === 'Cover')
export const stacks = (seat: SeatState, effect: string) => seat.field.filter(f => f.mode === 'Effect' && f.effect === effect).length

const SEALS: Record<string, string> = { SealFire: 'Fire', SealWater: 'Water', SealEarth: 'Earth', SealWind: 'Wind', SealThunder: 'Thunder' }
export const sealElement = (effect: string): string | undefined => SEALS[effect]

/** 手牌按快照的次序显示；还没演到的牌先不露面。 */
export function nextHidden(hand: Card[], shown: Card[]): Card | undefined {
  const seen = new Set(shown.map(c => c.id))
  return hand.find(card => !seen.has(card.id))
}
