import { createPinia, setActivePinia } from 'pinia'
import { beforeEach, describe, expect, it } from 'vitest'
import type {
  ActionFlowDTO,
  ActionFlowEdgeDTO,
  TimelineEvent,
  Card,
  FieldCard,
  ActionFlowNodeDTO,
} from '../../types/generated'
import { projectBattleTurn, turnPaths } from '../battleScenes'
import { useBattleRecordStore } from '../battleRecord.store'

const event = (event_id: number, extra: Partial<TimelineEvent> = {}): TimelineEvent => ({
  event_id,
  turn_id: 1,
  chain_id: 'a',
  action_id: 'a',
  visibility: 'public',
  outcome: '',
  type: 'action',
  ...extra,
})
const card = (name: string): Card => ({
  id: name,
  name,
  type: 'Attack',
  element: 'Fire',
  description: '印刷说明',
  damage: 2,
})
const swing = (
  order: number,
  phase: string,
  from: string,
  to: string,
  face: string,
  extra: Partial<ActionFlowEdgeDTO> = {},
): ActionFlowEdgeDTO => ({
  id: String(order),
  event_id: order,
  order,
  phase,
  from_user_id: from,
  to_user_id: to,
  cards: [card(face)],
  public_cards: [{ event_id: order, position: 0, card: card(face), actor_user_id: from, reason: 'played' }],
  ...extra,
})
const graph = (edges: ActionFlowEdgeDTO[], nodes: ActionFlowNodeDTO[] = []): ActionFlowDTO => ({
  flow_id: 'a',
  action_id: 'a',
  action_type: 'attack',
  actors: [],
  edges,
  nodes,
})
const scenes = (events: TimelineEvent[], flow?: ActionFlowDTO) =>
  projectBattleTurn(1, events, flow ? [flow] : [], (id) => id)
const attack = swing(1, 'attack', 'A', 'B', '火焰斩', { combat_id: 'one' })
describe('public portrait scenes', () => {
  beforeEach(() => setActivePinia(createPinia()))
  it('gives each counter its own pair and attaches the light print to the defender of that pair', () => {
    const list = scenes(
      [event(1, { forms: { A: 'hero_exhaustion_form' } }), event(2), event(3)],
      graph([
        { ...attack, outcome: 'miss', outcome_reason: 'counter' },
        swing(2, 'counter', 'B', 'C', '水涟斩'),
        swing(3, 'defend', 'C', 'B', '圣光'),
      ]),
    )
    expect(list.map((s) => [s.actor, s.targets, s.cards.map((c) => c.card.name), s.result])).toEqual([
      ['A', ['B'], ['火焰斩'], '被应战'],
      ['B', ['C'], ['水涟斩', '圣光'], '圣光抵挡'],
    ])
    expect(list[0]!.forms).toEqual({ A: 'hero_exhaustion_form' })
    expect(list[1]!.forms).toEqual({})
  })
  it('keeps the declared counter combats in one path when a seat is revisited and starts a new path on a fresh attack', () => {
    const edges = [
      { ...attack, outcome: 'miss', outcome_reason: 'counter' },
      swing(2, 'counter', 'B', 'C', '水涟斩', { combat_id: 'one' }),
      { ...swing(3, 'attack', 'B', 'C', ''), cards: [], public_cards: [], combat_id: 'two' },
      swing(4, 'counter', 'C', 'A', '风神斩', { combat_id: 'two' }),
      swing(5, 'attack', 'A', 'B', '地裂斩', { combat_id: 'extra' }),
    ]
    const paths = turnPaths(scenes(edges.map(e => event(e.order)), graph(edges)))
    expect(paths.map(path => path.map(s => [s.actor, s.targets[0]]))).toEqual([
      [['A','B'],['B','C'],['C','A']], [['A','B']],
    ])
    expect(paths[0]!.flatMap(s => s.cards)).toHaveLength(3)
  })
  it('uses the answered combat for a delegated counter even when its actor is a third player', () => {
    const list = scenes([event(1),event(2)], graph([attack, swing(2,'counter','C','D','风神斩',{combat_id:'one'})]))
    expect(turnPaths(list)).toEqual([list])
    expect(list[1]!.follows).toBe(list[0]!.id)
    expect(list[1]!.actor).toBe('C')
  })
  it('keeps attack modifiers and their public trigger occurrences on the attack', () => {
    const modifier: ActionFlowNodeDTO = {
      id: 'f',
      order: 2,
      kind: 'skill',
      skill_id: 'berserker_frenzy',
      skill_name: '狂化',
      actor_user_id: 'A',
      anchor_edge_id: '1',
      public_cards: [{ event_id: 2, position: 0, reason: 'trigger', card: card('地裂斩') }],
    }
    const list = scenes([event(1), event(2)], graph([attack], [modifier, modifier]))
    expect(list).toHaveLength(1)
    expect(list[0]!.cards.map((c) => c.card.name)).toEqual(['火焰斩', '地裂斩'])
    expect(list[0]!.details).toEqual(['狂化'])
  })
  it('keeps the real group recipients and occurrences of identical publicly revealed prints', () => {
    const list = scenes(
      [event(1)],
      graph(
        [],
        [
          {
            id: 'n',
            order: 1,
            event_id: 1,
            kind: 'skill',
            actor_user_id: 'A',
            skill_name: '圣屑飓暴',
            target_user_ids: ['C', 'B'],
            group_targets: true,
            public_cards: [0, 1].map((position) => ({
              event_id: 1,
              position,
              reason: 'reveal',
              card: card('地裂斩'),
            })),
          },
        ],
      ),
    )
    expect(list).toHaveLength(1)
    expect(list[0]!.targets).toEqual(['C', 'B'])
    expect(list[0]!.cards.map((c) => c.key)).toEqual(['1:0', '1:1'])
    expect(list[0]!.details).toEqual([])
  })
  it('merges only downstream damage and draw for the identified combat, including an actual zero', () => {
    const s = scenes(
      [
        event(1),
        event(3, { combat_id: 'one', gameplay_type: 'draw_cards', actor_user_id: 'B', draw_count: 2 }),
        event(4, { combat_id: 'one', deltas: [{ type: 'morale', camp: 'Blue', before: 15, after: 14 }] }),
      ],
      graph([
        {
          ...attack,
          outcome: 'hit',
          settlement: {
            kind: 'damage',
            status: 'resolved',
            target_id: 'B',
            final_damage: 0,
            heal_used: 2,
            damage_before_heal: 2,
          },
        },
      ]),
    )[0]!
    expect(s.result).toBe('命中')
    expect(s.details).toContain('治疗抵御至 0')
    expect(s.details).toContain('蓝方士气 15 → 14')
    expect(s.backs).toEqual([{ zone: '手牌', count: 2 }])
    const unknown = scenes(
      [event(1)],
      graph([{ ...attack, outcome: 'hit', settlement: { kind: 'damage', status: 'pending', target_id: 'B' } }]),
    )[0]!
    expect(unknown.details).toEqual([])
  })
  it('keeps unrelated damage, draw and active removal separate even for the same two players and action', () => {
    const field: FieldCard = {
      owner_id: 'B',
      source_id: 'A',
      mode: 'Effect',
      effect: 'Poison',
      card: card('中毒'),
      field_hook: 'OnBeforeAction',
      locked: false,
      duration: 0,
    }
    const zero = {
      kind: 'damage',
      status: 'resolved',
      source_id: 'A',
      target_id: 'B',
      damage_type: 'poison',
      final_damage: 0,
      actual_draw: 0,
      heal_used: 1,
    }
    const second = { ...zero, damage_type: 'magic', final_damage: 2, actual_draw: 2, heal_used: 0 }
    const cleanse = { id: 'cleanse', skill_id: 'angel_cleanse', owner_id: 'A' }
    const list = scenes(
      [
        event(1, {
          narrative_kind: 'field_effect_triggered',
          actor_user_id: 'B',
          field_card: field,
          effect_type: 'Poison',
        }),
        event(2, { settlement: zero }),
        event(3, {
          cause: cleanse,
          field_card: field,
          narrative_kind: 'field_effect_removed',
          deltas: [{ type: 'field_card_removed', target_user_id: 'B', field_card: field }],
        }),
        event(4, { settlement: second }),
        event(5, { gameplay_type: 'draw_cards', reason: 'damage_draw', actor_user_id: 'B', draw_count: 2 }),
      ],
      graph(
        [
          swing(2, 'take', 'A', 'B', '', { settlement: zero }),
          swing(4, 'take', 'A', 'B', '', { settlement: second }),
        ],
        [
          {
            id: 'skill',
            order: 3,
            kind: 'skill',
            skill_name: '风之洁净',
            cause_id: cleanse.id,
            event_id: 3,
            actor_user_id: 'A',
          },
        ],
      ),
    )
    expect(list.map((s) => s.title)).toEqual(['回合开始 · B中毒', '风之洁净', '承受伤害'])
    expect(list[0]).toMatchObject({ fieldRemoved: false, fieldDamage: 0, backs: [], details: [] })
    expect(list[1]!.details.join(' ')).toContain('移除中毒')
    expect(list[2]!.backs).toEqual([{ zone: '手牌', count: 2 }])
  })
  it('does not assign a legacy poison settlement to either of two unidentifiable occurrences', () => {
    const field: FieldCard = {
      owner_id: 'B',
      source_id: 'A',
      mode: 'Effect',
      effect: 'Poison',
      card: card('中毒'),
      field_hook: '',
      locked: false,
      duration: 0,
    }
    const trigger = { narrative_kind: 'field_effect_triggered', field_card: field, effect_type: 'Poison' }
    const result = {
      kind: 'damage',
      status: 'resolved',
      source_id: 'A',
      target_id: 'B',
      damage_type: 'poison',
      final_damage: 1,
    }
    const list = scenes(
      [event(1, trigger), event(2, trigger), event(3, { settlement: result })],
      graph([swing(3, 'take', 'A', 'B', '', { settlement: result })]),
    )
    expect(list.map((s) => s.fieldDamage)).toEqual([undefined, undefined, undefined])
    expect(list[2]!.summary).toContain('B受到 1 点法术伤害')
  })
  it('keeps one packet of hidden discards as backs and reads only publicly discarded faces', () => {
    const discard = {
      gameplay_type: 'card_revealed',
      action_type: 'discard',
      actor_user_id: 'B',
      cards: [card('秘密牌')],
    }
    const [hidden, shown] = scenes([
      event(3, { ...discard, hidden: true, card_count: 3, action_id: 'x' }),
      event(4, { ...discard, cards: [card('水涟斩')], action_id: 'y' }),
      event(5, { ...discard, visibility: 'owner' }),
    ])
    expect(JSON.stringify([hidden, shown])).not.toContain('秘密牌')
    expect(hidden!.backs).toEqual([{ zone: '暗弃', count: 3 }])
    expect(shown!.cards.map((c) => c.card.name)).toEqual(['水涟斩'])
  })
  it('releases a scene on its playback barrier and ignores duplicate or older pages and other matches', () => {
    const store = useBattleRecordStore()
    const live = graph([{ ...attack, outcome: 'hit' }])
    const packet = {
      match_id: 'm',
      room_id: 'r',
      is_replay: false,
      events: [event(2)],
      seq_start: 2,
      seq_end: 2,
      action_flows: [live],
    }
    store.receive(packet)
    store.receive(packet)
    expect(store.latest).toBeUndefined()
    store.finish(2, false)
    expect(store.latest?.result).toBe('命中')
    store.receivePage({ match_id: 'm', turn_id: 1, events: [event(1)], action_flows: [graph([attack])] }, false)
    expect(store.pages.get(1)?.[0]?.result).toBe('命中')
    store.receivePage({ match_id: 'retired', turn_id: 9, events: [] }, true)
    expect(store.pages.has(9)).toBe(false)
    store.reset()
    expect(store.latest).toBeUndefined()
  })
})
