import { beforeEach, describe, expect, it, vi } from 'vitest'
import { createPinia, setActivePinia } from 'pinia'
import { createStageQueueBridge } from '../stageQueueBridge'
import { cardArtSrc } from '../../constants/cardArt'
import { TABLETOP_MS } from '../../constants/battlePacing'
import { useStageQueueStore, type AtomicStep } from '../../stores/stageQueue.store'
import type { ActionFlowDTO, ActionFlowEdgeDTO, TimelineNotifyPayload } from '../protocol'
import type { FieldCard } from '../../types/game'

const NAMES: Record<string, string> = { p1: '测试玩家1', p5: '测试玩家5' }
const ROLES: Record<string, string> = { p1: '圣女', p5: '封印师' }
const CAMPS: Record<string, string> = { p1: 'Red', p5: 'Blue' }

function attackEdge(overrides: Partial<ActionFlowEdgeDTO> = {}): ActionFlowEdgeDTO {
  return { id: 'e1', order: 1, from_user_id: 'p5', to_user_id: 'p1', phase: 'attack', label: '攻击·暗灭', ...overrides }
}

function flow(flowId: string, edges: ActionFlowEdgeDTO[], extra: Partial<ActionFlowDTO> = {}): ActionFlowDTO {
  return { flow_id: flowId, action_id: flowId, action_type: 'attack', actors: [], edges, ...extra }
}

function payload(flows: ActionFlowDTO[], isReplay = false): TimelineNotifyPayload {
  return { room_id: 'r1', seq_start: 1, seq_end: 1, is_replay: isReplay, events: [], action_flows: flows }
}

describe('createStageQueueBridge', () => {
  let store: ReturnType<typeof useStageQueueStore>
  let bridge: ReturnType<typeof createStageQueueBridge>

  const queued = (): AtomicStep[] => [...store.queue]
  const types = (steps: AtomicStep[]) => steps.map((step) => step.type)

  beforeEach(() => {
    setActivePinia(createPinia())
    store = useStageQueueStore()
    bridge = createStageQueueBridge({
      stageQueue: store,
      playerName: (id) => NAMES[id] || id,
      roleName: (id) => ROLES[id] || '',
      playerCamp: (id) => CAMPS[id] || '',
    })
  })

  it('enqueues the first flow with mark-previous first and role-first labels', () => {
    bridge.onTimeline(payload([flow('f1', [attackEdge()])]))
    const steps = queued()
    expect(steps[0]).toEqual({ type: 'mark-previous' })
    expect(types(steps)).toEqual(['mark-previous', 'link', 'link-animate', 'narration-row'])
    const row = steps.find((step) => step.type === 'narration-row')
    expect(row && row.type === 'narration-row' && row.html).toContain('封印师（测试玩家5）')
  })

  it('does not replay a late old flow after more than sixteen independent actions in the same match', () => {
    const messages = Array.from({ length: 20 }, (_, index): TimelineNotifyPayload => ({
      ...payload([flow(`action-${index + 1}`, [attackEdge({ damage: 2, outcome: 'hit' })])]),
      match_id: 'M',
    }))
    for (const message of messages) {
      bridge.onTimeline(message)
      store.flushStatic()
    }
    const rows = JSON.parse(JSON.stringify(store.stageRows))
    const enqueue = vi.spyOn(store, 'enqueue')

    bridge.onTimeline(JSON.parse(JSON.stringify(messages[0])))

    expect(enqueue).not.toHaveBeenCalled()
    expect(queued()).toEqual([])
    expect(store.stageRows).toEqual(rows)
    expect(store.valueChips).toEqual([])
    enqueue.mockRestore()
  })

  it('keeps every move of the same turn on one chain and archives it when the turn changes', () => {
    // 圣弓第 1 回合：攻击，然后回合结束的自动填充（另一手）——同一回合窗口，接在链后面
    bridge.onTimeline(payload([flow('nw-t1-p1-a1-attack', [attackEdge()], { narrative_window_id: 'nw-t1-p1' })]))
    bridge.onTimeline(
      payload([
        flow('nw-t1-p1-a2-turn_end', [], {
          narrative_window_id: 'nw-t1-p1',
          action_type: 'unknown',
          nodes: [{ id: 'n1', order: 1, kind: 'skill', actor_user_id: 'p1', skill_id: 'hb_auto_fill', skill_name: '自动填充' }],
        }),
      ]),
    )
    expect(queued().filter((step) => step.type === 'mark-previous')).toHaveLength(1)

    // 下一名玩家的回合：新窗口，才收起上一回合
    bridge.onTimeline(payload([flow('nw-t2-p5-a1-attack', [attackEdge({ id: 'e9' })], { narrative_window_id: 'nw-t2-p5' })]))
    expect(queued().filter((step) => step.type === 'mark-previous')).toHaveLength(2)
  })

  it('archives the opening grants together before the first play in live and recovered chains', () => {
    const initial = ['arbiter_law', 'hero_heart'].map((skill, index) => flow('skill-cause:' + skill, [], {
      action_id: '', action_type: 'unknown', narrative_window_id: 'game.initial',
      nodes: [{ id: skill, order: 1, kind: 'skill', cause_id: skill, skill_id: skill, actor_user_id: 'p' + (index + 1), timing: 'game.initial' }],
    }))
    const first = flow('nw-t1-p5-a1-magic', [attackEdge({ phase: 'magic', label: '中毒' })], { narrative_window_id: 'nw-t1-p5' })
    for (const replay of [false, true]) {
      bridge.reset()
      store.reset()
      if (replay) bridge.onTimeline(payload([...initial, first], true))
      else for (const f of [...initial, first]) bridge.onTimeline(payload([f]))
      store.flushStatic()
      expect(store.previousAction?.rows.map(row => row.skill?.skillId)).toEqual(['arbiter_law', 'hero_heart'])
      expect(store.previousAction?.rows.every(row => row.skill?.gameInitial)).toBe(true)
      expect(store.stageRows).toHaveLength(1)
      expect(store.stageRows[0]?.chain?.verb).toBe('法术')
    }
  })

  it('falls back to the action id prefix when a flow has no window id', () => {
    bridge.onTimeline(payload([flow('nw-t3-p1-a1-attack', [attackEdge()])]))
    bridge.onTimeline(payload([flow('nw-t3-p1-a2-magic', [attackEdge({ id: 'e2' })])]))
    expect(queued().filter((step) => step.type === 'mark-previous')).toHaveLength(1)
  })

  it('attaches structured chain data and the card element to edge steps', () => {
    const card = { id: 'c1', name: '雷光斩', type: 'Attack', element: 'Thunder', damage: 2 } as NonNullable<ActionFlowEdgeDTO['cards']>[number]
    bridge.onTimeline(payload([flow('f1', [attackEdge({ cards: [card] })])]))
    const steps = queued()
    const link = steps.find((step) => step.type === 'link')
    expect(link && link.type === 'link' && link.element).toBe('Thunder')
    const row = steps.find((step) => step.type === 'narration-row')
    expect(row && row.type === 'narration-row' && row.chain).toMatchObject({
      linkId: 'f1:e1',
      fromPlayerId: 'p5',
      toPlayerId: 'p1',
      verb: '攻击',
      card: { name: '雷光斩', element: 'Thunder' },
    })
  })

  it('restores only the pending response when its public graph arrives after the prompt', () => {
    const card = { id: 'c1', name: '雷光斩', type: 'Attack', element: 'Thunder', damage: 2, description: '' } as const
    const replay = payload([flow('f1', [attackEdge({ cards: [card], public_cards: [{ event_id: 15, position: 0, reason: 'played', card }] })])], true)
    bridge.waitForResponse('f1', 'p5', 'p1', 'attack')
    expect(store.tabletopCues).toHaveLength(0)
    bridge.onTimeline(replay)
    const at = store.tabletopCues[0]!.expiresAt + 9000
    store.tick(at)
    expect(store.tabletopCues).toMatchObject([{ kind: 'attack', publicCards: [{ card }] }])
    bridge.waitForResponse()
    store.tick(at + 9000)
    bridge.onTimeline(replay)
    expect(store.tabletopCues).toHaveLength(0)
  })

  it('shows a late public card once for all its targets and preserves its real hand origin', () => {
    const card = { id: 'c1', type: 'Attack', name: '雷光斩', element: 'Thunder' } as NonNullable<ActionFlowEdgeDTO['cards']>[number]
    const first = attackEdge()
    bridge.onTimeline(payload([flow('f1', [first])]))
    store.flushStatic(0)
    const face = { cards: [card], card_event_id: 17 }
    const later = payload([flow('f1', [
      { ...first, ...face },
      { ...first, ...face, id: 'e2', to_user_id: 'p2' },
    ], { nodes: [{ id: 'card', kind: 'card', order: 1, anchor_edge_id: 'e1', event_id: 17 }] })])
    bridge.onTimeline(later)
    bridge.onTimeline(later)
    store.tick(1)
    expect(store.tabletopCues).toHaveLength(1)
    expect(store.tabletopCues[0]).toMatchObject({
      kind: 'attack', origin: 'hand', label: '雷光斩', element: 'Thunder',
      targetIds: ['p1', 'p2'], startedAt: 1, expiresAt: 1 + TABLETOP_MS.card,
    })
    store.tick(1 + TABLETOP_MS.card)
    expect(store.tabletopCues).toEqual([])
  })

  it('resolves old protocol faces from the same public reveal, never an unrelated or hidden card', () => {
    const card = { id:'m', name:'魔弹', type:'Magic' as const, element:'Water' as const, damage:2, description:'印刷说明', exclusive_skill1:'专属', faction:'幻' }
    const msg = (id: number, hidden: boolean, source = 'p5') => ({
      ...payload([flow(`f${id}`,[attackEdge({phase:'counter', card_event_id:id, cards:[card]})])]),
      events:[{ event_id:id, gameplay_type:'card_revealed', hidden, actor_user_id:source, cards:[card] }] as TimelineNotifyPayload['events'],
    })
    bridge.onTimeline(msg(30,false))
    bridge.onTimeline(msg(31,true))
    bridge.onTimeline(msg(32,false,'p1'))
    expect(queued().filter(s=>s.type==='tabletop-play').map(s=>s.action.publicCards?.map(c=>c.card))).toEqual([[card],undefined,undefined])
  })

  it('restores an old attack silently and projects each live counter from its actual card player', () => {
    bridge = createStageQueueBridge({ stageQueue: store, playerName: id => id, roleName: () => '', cardImage: cardArtSrc })
    const face = (id: string, name: string, element: string) =>
      ({ id, name, element, type: 'Attack', damage: 2 } as NonNullable<ActionFlowEdgeDTO['cards']>[number])
    const first = attackEdge({ card_event_id: 11, cards: [face('a', '雷光斩', 'Thunder')] })
    const proxy = attackEdge({ id: 'e2', order: 2, phase: 'counter', from_user_id: 'p3', to_user_id: 'p2',
      card_event_id: 18, cards: [face('b', '火焰斩', 'Fire')] })
    const reflected = attackEdge({ id: 'e3', order: 3, from_user_id: 'p3', to_user_id: 'p2' })
    const reply = attackEdge({ id: 'e4', order: 4, phase: 'counter', from_user_id: 'p2', to_user_id: 'p4',
      card_event_id: 24, cards: [face('c', '火焰斩', 'Fire')] })
    const message = (edges: ActionFlowEdgeDTO[], replay = false) => payload([flow('turn-1', edges, {
      actor_user_id: 'p5',
      nodes: edges.filter(edge => edge.cards).map(edge => ({ id: `n-${edge.id}`, order: edge.order, kind: 'card',
        actor_user_id: edge.from_user_id, anchor_edge_id: edge.id, event_id: edge.card_event_id })),
    })], replay)
    bridge.onTimeline(message([first], true))
    bridge.onTimeline(message([first]))
    expect(store.tabletopCues).toEqual([])
    expect(queued()).toEqual([])
    bridge.onTimeline(message([first, proxy]))
    bridge.onTimeline(message([first, proxy, reflected, reply]))
    bridge.onTimeline(message([first, proxy, reflected, reply]))
    const plays = queued().filter(step => step.type === 'tabletop-play').map(step => step.action)
    expect(plays).toMatchObject([
      { kind: 'counter', fromPlayerId: 'p3', toPlayerId: 'p2', targetIds: ['p2'], label: '火焰斩', origin: 'hand', cardImageUrl: '/image/huoYanZhan.png' },
      { kind: 'counter', fromPlayerId: 'p2', toPlayerId: 'p4', targetIds: ['p4'], label: '火焰斩', origin: 'hand', cardImageUrl: '/image/huoYanZhan.png' },
    ])
  })

  it('uses the declared name and element of a virtual strike without borrowing another printed face', () => {
    bridge = createStageQueueBridge({ stageQueue: store, playerName: id => id, roleName: () => '', cardImage: cardArtSrc })
    bridge.onTimeline(payload([flow('f', [attackEdge({ card_event_id: 9,
      cards: [{ id: 'v', type: 'Attack', name: '多重射击', element: 'Dark', damage: 1, description: '' }],
    })])]))
    const plays = queued().filter(step => step.type === 'tabletop-play').map(step => step.action)
    expect(plays).toMatchObject([{ kind: 'attack', origin: 'seat', label: '多重射击', element: 'Dark' }])
    expect(plays[0]).not.toHaveProperty('cardImageUrl')
  })

  it('puts holy light and a field shield on the defending seat and preserves a hidden fusion payment', () => {
    const card = { type: 'Magic', name: '圣光', element: 'Light' } as NonNullable<ActionFlowEdgeDTO['cards']>[number]
    bridge.onTimeline(payload([flow('f1', [
      attackEdge({ phase: 'defend', cards: [card] }),
      attackEdge({ id: 'ward', phase: 'shield' }),
      attackEdge({ id: 'fusion', phase: 'missile' }),
    ])]))
    const plays = queued().filter(s => s.type === 'tabletop-play').map(s => s.action)
    expect(plays).toMatchObject([
      { kind: 'light', fromPlayerId: 'p5', toPlayerId: 'p5', label: '圣光' },
      { kind: 'shield', fromPlayerId: 'p5', toPlayerId: 'p5' },
      { kind: 'missile', fromPlayerId: 'p5', toPlayerId: 'p1', origin: 'seat' },
    ])
    expect(plays[2]).not.toHaveProperty('cardImageUrl')
    expect(plays[2]).not.toHaveProperty('element')
  })

  it('keeps the form snapshots of different casts in one packet and updates only the cast that changed form', () => {
    const ritual = { id: 'n1', event_id: 5, order: 1, kind: 'skill', actor_user_id: 'p1',
      skill_id: 'arbiter_ritual', skill_name: '仲裁仪式', cause_id: 'first' }
    const next = { ...ritual, id: 'n2', event_id: 6, order: 2, cause_id: 'second' }
    const timeline = { turn_id: 1, chain_id: 'c', type: 'TimelineEffectResolved', outcome: 'resolved', visibility: 'TimelineVisibilityPublic' }
    const message = {
      ...payload([flow('f', [], { nodes: [ritual, next] })]), match_id: 'm', seq_end: 6,
      events: [{ ...timeline, event_id: 5, forms: { p5: 'assassin_stealth_form' } }, { ...timeline, event_id: 6 }],
    }
    bridge.onTimeline(message)
    const casts = () => queued().filter(s => s.type === 'skill-bubble').map(s => s.forms)
    expect(casts()).toEqual([{ p5: 'assassin_stealth_form' }, {}])
    const changed = { ...ritual, deltas: [{ type: 'form', target_user_id: 'p1', after_text: 'arbiter_judgment_form' }] }
    bridge.onTimeline({ ...message, seq_end: 7, events: [], action_flows: [flow('f', [], { nodes: [changed, next] })] })
    expect(casts()).toEqual([{ p1: 'arbiter_judgment_form', p5: 'assassin_stealth_form' }, {}])
  })

  it('uses the skill animation map for the skill opening', () => {
    bridge.onTimeline(
      payload([
        flow('f1', [{ id: 'e1', order: 1, from_user_id: 'p1', to_user_id: 'p1', phase: 'skill' } as ActionFlowEdgeDTO], {
          action_type: 'skill',
          nodes: [
            { id: 'n1', order: 1, kind: 'skill', actor_user_id: 'p1', skill_id: 'healing_light', skill_name: '治愈之光', target_user_ids: ['p1', 'p5'], anchor_edge_id: 'e1' },
            { id: 'n2', order: 2, kind: 'skill', actor_user_id: 'p1', skill_id: 'frost_prayer', skill_name: '冰霜祷言', target_user_ids: ['p1'], anchor_edge_id: 'e1' },
          ],
        }),
      ]),
    )
    const steps = queued()
    // A self skill edge is only an anchor: no "圣女 → 圣女" row and no link.
    expect(steps.some((step) => step.type === 'link')).toBe(false)
    const bubbles = steps.filter((step) => step.type === 'skill-bubble')
    expect(bubbles).toMatchObject([
      { skillName: '治愈之光', opening: 'active', effects: ['heal'], targetIds: ['p1', 'p5'] },
      { skillName: '冰霜祷言', opening: 'trigger' },
    ])
    const rows = steps.filter((step) => step.type === 'narration-row')
    expect(rows.map((row) => row.type === 'narration-row' && row.skill?.opening)).toEqual(['active', 'trigger'])
  })

  it('shows a skill that arrives after the pending placeholder as a chain node, not a text log', () => {
    // 回合结束的自动填充：先只有占位"行动"节点（玩家还在选），选完后才出现技能节点。
    bridge.onTimeline(
      payload([
        flow('f-te', [], {
          action_type: 'unknown',
          actor_user_id: 'p1',
          nodes: [{ id: 'f-te-node-pending', order: 1, kind: 'action', actor_user_id: 'p1', label: '行动', outcome: 'pending' }],
        }),
      ]),
    )
    bridge.onTimeline(
      payload([
        flow('f-te', [], {
          action_type: 'unknown',
          actor_user_id: 'p1',
          nodes: [{ id: 'f-te-node-1', order: 1, kind: 'skill', actor_user_id: 'p1', skill_id: 'hb_auto_fill', skill_name: '自动填充' }],
          logs: [{ order: 1, text: '技能 圣女：自动填充' }],
        }),
      ]),
    )
    const rows = queued().filter((step) => step.type === 'narration-row')
    expect(rows).toHaveLength(1)
    expect(rows[0]).toMatchObject({ skill: { skillId: 'hb_auto_fill', skillName: '自动填充' } })
  })

  it('turns heal and status state deltas into heal numbers and flying status icons', () => {
    bridge.onTimeline(payload([flow('f1', [attackEdge()], { actor_user_id: 'p5' })]))
    const before = queued().length
    bridge.onTimeline({
      ...payload([flow('f1', [attackEdge()], { actor_user_id: 'p5' })]),
      events: [
        {
          event_id: 9,
          turn_id: 1,
          chain_id: 'c',
          type: 'TimelineEffectResolved',
          outcome: '',
          visibility: '',
          action_id: 'f1',
          deltas: [
            { type: 'heal', target_user_id: 'p1', value: 1 },
            { type: 'hand_count', target_user_id: 'p1', value: -1 },
            { type: 'status', field: 'status:Poison', target_user_id: 'p1', value: 1 },
          ],
        },
      ],
    })
    expect(queued().slice(before)).toEqual([
      { type: 'value-chip', playerId: 'p1', text: '+1', color: 'heal' },
      { type: 'status-change', playerId: 'p1', statusKey: 'Poison', added: true, fromPlayerId: 'p5' },
      { type: 'event-barrier', eventId: 9 },
    ])
  })

  it.each(['p1', 'p5'])('shows a confirmed Shield placement on %s once, including static recovery', target => {
    const card: FieldCard['card'] = { id: 'print', name: '圣盾', type: 'Magic', element: 'Earth', damage: 0, description: '' }
    const field: FieldCard = { owner_id: target, source_id: 'p1', mode: 'Effect', effect: 'Shield', card,
      field_hook: 'OnDamaged', duration: 0, locked: false }
    const action = 'nw-t1-p1-a1-magic'
    const event = { event_id: 48, turn_id: 1, chain_id: 'c', type: 'TimelineEffectResolved', outcome: 'resolved',
      visibility: 'TimelineVisibilityPublic', action_id: action, actor_user_id: 'p1', gameplay_type: 'state_delta',
      deltas: [{ type: 'field_card_added', target_user_id: target, field_card: field, value: 1 }] }
    const graph = flow(action, target === 'p1' ? [] : [attackEdge({ phase: 'magic', label: '圣盾', from_user_id: 'p1',
      to_user_id: target, cards: [card], public_cards: [{ event_id: 46, position: 0, reason: 'played', card }] })])
    const declaration = { ...payload([graph]), match_id: 'm' }
    const placed = { ...declaration, events: [event, event] }

    bridge.onTimeline(declaration)
    expect(queued().filter(s => s.type === 'tabletop-play' || s.type === 'narration-row')).toEqual([])
    bridge.onTimeline(placed)
    bridge.onTimeline(placed)
    expect(queued().filter(s => s.type === 'tabletop-play')).toMatchObject([{ action: {
      placedStatus: 'Shield', fromPlayerId: 'p1', toPlayerId: target, publicCards: [{ reason: 'place', card }],
    } }])
    expect(queued().filter(s => s.type === 'status-change')).toEqual([])
    store.flushStatic()
    const row = { effect: { kind: 'placement', actorId: 'p1', targetIds: [target], card } }
    expect(store.stageRows).toMatchObject([row])

    bridge.reset()
    const enqueue = vi.spyOn(store, 'enqueue')
    bridge.onTimeline({ ...placed, is_replay: true })
    bridge.onTimeline(placed)
    expect(enqueue.mock.calls.flat().some(s => s.type === 'tabletop-play')).toBe(false)
    expect(store.stageRows).toMatchObject([row])
    enqueue.mockRestore()
  })

  it('animates token and cover-card deltas as marks, skipping unknown keys', () => {
    bridge.onTimeline(payload([flow('f1', [attackEdge()], { actor_user_id: 'p5' })]))
    const before = queued().length
    bridge.onTimeline({
      ...payload([flow('f1', [attackEdge()], { actor_user_id: 'p5' })]),
      events: [
        {
          event_id: 9,
          turn_id: 1,
          chain_id: 'c',
          type: 'TimelineEffectResolved',
          outcome: '',
          visibility: '',
          action_id: 'f1',
          deltas: [
            { type: 'token', field: 'token:se_sword_qi', target_user_id: 'p5', value: 1 },
            { type: 'token', field: 'token:internal_flag', target_user_id: 'p5', value: 1 },
            {
              type: 'field_card_added',
              target_user_id: 'p5',
              value: 1,
              field_card: {
                card: { id: 'x', name: '剑魂', type: 'Attack', element: 'Fire', damage: 0 } as FieldCard['card'],
                owner_id: 'p5',
                source_id: 'p5',
                mode: 'Cover',
                effect: 'SwordSoul',
                field_hook: '',
                locked: false,
                duration: 0,
              },
            },
          ],
        },
      ],
    })
    expect(queued().slice(before)).toEqual([
      { type: 'status-change', playerId: 'p5', statusKey: 'se_sword_qi', added: true, markKind: 'token', amount: 1 },
      { type: 'status-change', playerId: 'p5', statusKey: 'SwordSoul', added: true, markKind: 'cover' },
      { type: 'event-barrier', eventId: 9 },
    ])
  })

  it('does not replay an event’s deltas when it is re-sent before or after playback completes', () => {
    const message: TimelineNotifyPayload = {
      ...payload([flow('f1', [attackEdge()], { actor_user_id: 'p5' })]),
      events: [{
        event_id: 9,
        turn_id: 1,
        chain_id: 'c',
        type: 'TimelineEffectResolved',
        outcome: '',
        visibility: '',
        action_id: 'f1',
        deltas: [
          { type: 'heal', target_user_id: 'p1', value: 1 },
          { type: 'status', field: 'status:Poison', target_user_id: 'p1', value: 1 },
        ],
      }],
    }
    bridge.onTimeline(message)
    const semanticSteps = () => queued().filter((step) => step.type !== 'event-barrier')
    const firstSteps = semanticSteps()
    expect(firstSteps.filter((step) => step.type === 'value-chip')).toEqual([
      { type: 'value-chip', playerId: 'p1', text: '+1', color: 'heal' },
    ])
    expect(firstSteps.filter((step) => step.type === 'status-change')).toEqual([
      { type: 'status-change', playerId: 'p1', statusKey: 'Poison', added: true, fromPlayerId: 'p5' },
    ])

    bridge.onTimeline(JSON.parse(JSON.stringify(message)))
    expect(semanticSteps()).toEqual(firstSteps)

    store.flushStatic()
    expect(store.hasCompletedEvent(9)).toBe(true)
    bridge.onTimeline(JSON.parse(JSON.stringify(message)))
    expect(queued()).toEqual([])
    expect(store.valueChips).toEqual([])
    expect(store.statusChanges).toEqual([])
  })

  it('deals the opening hands in one beat across packets, then plays normal draws separately', () => {
    const draws = [4, 4, 3, 4, 2, 4].map((count, i): TimelineNotifyPayload => ({
      ...payload([]), match_id: 'M',
      events: [{ event_id: i + 1, turn_id: 0, chain_id: '', type: 'TimelineEffectResolved', outcome: '', visibility: 'public',
        gameplay_type: 'draw_cards', reason: 'initial_deal', actor_user_id: 'p' + i, draw_count: count }],
    }))
    for (const draw of draws) {
      bridge.onTimeline(draw)
      bridge.onTimeline(draw)
      store.tick(100)
      expect(store.tabletopCues).toHaveLength(0)
    }
    const normal = { ...draws[0]!, events: [{ ...draws[0]!.events[0]!, event_id: 7, turn_id: 1, reason: 'buy', draw_count: 3 }] }
    bridge.onTimeline(normal)
    store.tick(200)
    expect(store.tabletopCues).toHaveLength(1)
    expect(store.tabletopCues[0]!.openingDeal).toEqual(draws.map(({ events: [event] }) =>
      ({ playerId: event!.actor_user_id, count: event!.draw_count })))
    expect(store.hasCompletedEvent(6)).toBe(false)
    store.tick(1201)
    expect(store.hasCompletedEvent(6)).toBe(true)
    expect(store.tabletopCues).toHaveLength(1)
    expect(store.tabletopCues[0]).toMatchObject({ label: '摸牌', cardBacks: { count: 3 } })

    bridge.reset()
    bridge.onTimeline(draws[0]!)
    bridge.onTimeline({ ...draws[1]!, is_replay: true })
    bridge.finishOpeningDeal()
    store.tick(1800)
    expect(store.tabletopCues).toHaveLength(0)
  })

  it('flies actual draws once when a different event later reports the same draw settlement', () => {
    const draw: TimelineNotifyPayload = {
      ...payload([]),
      match_id: 'M',
      events: [{
        event_id: 31, match_id: 'M', turn_id: 1, chain_id: 'draw-chain',
        type: 'TimelineEffectResolved', outcome: '', visibility: 'public',
        gameplay_type: 'draw_cards', actor_user_id: 'p1', draw_count: 1,
      }],
    }
    const settlement: TimelineNotifyPayload = {
      ...payload([]),
      match_id: 'M',
      events: [{
        event_id: 32, match_id: 'M', turn_id: 1, chain_id: 'draw-chain',
        type: 'TimelineEffectResolved', outcome: '', visibility: 'public',
        gameplay_type: 'settlement', actor_user_id: 'p1',
        settlement: { kind: 'draw', status: 'resolved', target_id: 'p1', actual_draw: 1 },
      }],
    }
    const flights = () => queued().flatMap(step => step.type === 'tabletop-play' && step.action.cardBacks ? [step.action] : [])

    bridge.onTimeline(draw)
    expect(flights()).toMatchObject([
      { toPlayerId: 'p1', cardBacks: { zone: '手牌', count: 1 } },
    ])
    bridge.onTimeline(settlement)
    expect(flights()).toHaveLength(1)
    expect(flights()[0]).toMatchObject({ toPlayerId: 'p1', cardBacks: { count: 1 } })

    bridge.onTimeline(JSON.parse(JSON.stringify(draw)))
    bridge.onTimeline(JSON.parse(JSON.stringify(settlement)))
    expect(flights()).toHaveLength(1)
  })

  it('updates a damage settlement with its later actual draw count without replaying the damage chip', () => {
    const result: NonNullable<ActionFlowEdgeDTO['settlement']> = {
      kind: 'damage', status: 'resolved', source_id: 'p5', target_id: 'p1',
      damage_before_heal: 2, heal_used: 0, final_damage: 2,
    }
    const message = (eventId: number, settlement: typeof result): TimelineNotifyPayload => ({
      ...payload([flow('f-damage', [{
        id: 'take', order: 1, from_user_id: 'p1', to_user_id: 'p1',
        phase: 'take', damage: 2, settlement,
      }])]),
      match_id: 'M',
      events: [{
        event_id: eventId, match_id: 'M', turn_id: 1, chain_id: 'damage-chain',
        action_id: 'f-damage', type: 'TimelineEffectResolved', outcome: 'resolved',
        visibility: 'public', gameplay_type: 'settlement', settlement,
      }],
    })
    const first = message(41, result)
    const withActualDraw = message(42, { ...result, actual_draw: 2 })
    const chips = () => queued().filter((step) => step.type === 'value-chip')

    bridge.onTimeline(first)
    expect(chips()).toEqual([
      { type: 'value-chip', playerId: 'p1', text: '-2', color: 'damage' },
    ])
    bridge.onTimeline(withActualDraw)
    expect(chips()).toHaveLength(1)
    expect(queued().filter((step) => step.type === 'take-result').slice(-1)[0]).toMatchObject({
      damage: 2, settlement: { final_damage: 2, actual_draw: 2 },
    })
    bridge.onTimeline(JSON.parse(JSON.stringify(first)))
    bridge.onTimeline(JSON.parse(JSON.stringify(withActualDraw)))
    expect(chips()).toHaveLength(1)

    store.flushStatic()
    expect(store.stageRows).toHaveLength(1)
    expect(store.stageRows[0]?.take?.settlement).toMatchObject({ final_damage: 2, actual_draw: 2 })
  })

  it('uses each target edge’s authoritative damage without duplicating a multi-target skill node’s damage', () => {
    const settlement = (target: string, damage: number): NonNullable<ActionFlowEdgeDTO['settlement']> => ({
      kind: 'damage', status: 'resolved', source_id: 'p1', target_id: target,
      damage_before_heal: 2, heal_used: 2 - damage, final_damage: damage,
    })
    const message = (nodeDamage: number): TimelineNotifyPayload => ({
      ...payload([flow('f-multi', [
        { id: 'target-1', order: 2, from_user_id: 'p1', to_user_id: 'p2', phase: 'skill', damage: 2, settlement: settlement('p2', 2) },
        { id: 'target-2', order: 3, from_user_id: 'p1', to_user_id: 'p5', phase: 'skill', damage: 1, settlement: settlement('p5', 1) },
      ], {
        action_type: 'skill', actor_user_id: 'p1',
        nodes: [{
          id: 'storm', order: 1, kind: 'skill', actor_user_id: 'p1',
          skill_id: 'destruction_storm', skill_name: '毁灭风暴',
          target_user_ids: ['p2', 'p5'], damage: nodeDamage, damage_type: 'magic',
        }],
      })]),
      match_id: 'M',
    })
    const chips = () => queued().filter((step) => step.type === 'value-chip')

    bridge.onTimeline(message(2))
    expect(chips()).toEqual([
      { type: 'value-chip', playerId: 'p2', text: '-2', color: 'damage' },
      { type: 'value-chip', playerId: 'p5', text: '-1', color: 'damage' },
    ])
    // The shared skill node can change while each target retains its own resolved result.
    bridge.onTimeline(message(1))
    bridge.onTimeline(JSON.parse(JSON.stringify(message(1))))
    expect(chips()).toHaveLength(2)
  })

  it('enqueues nothing new when identical action_flows are re-sent', () => {
    const flows = [flow('f1', [attackEdge()])]
    bridge.onTimeline(payload(flows))
    const before = queued().length
    bridge.onTimeline(payload(flows))
    bridge.onTimeline(payload(JSON.parse(JSON.stringify(flows))))
    expect(queued().length).toBe(before)
  })

  it('enqueues only the new edge (and resolution of the updated one) when a flow is re-sent', () => {
    bridge.onTimeline(payload([flow('f1', [attackEdge()])]))
    const before = queued().length

    const defend = attackEdge({ id: 'e2', order: 2, from_user_id: 'p1', to_user_id: 'p5', phase: 'defend', label: '圣光' })
    bridge.onTimeline(payload([flow('f1', [attackEdge(), defend])]))
    const added = queued().slice(before)

    expect(added.some((step) => step.type === 'mark-previous')).toBe(false)
    const links = added.filter((step) => step.type === 'link')
    expect(links).toHaveLength(1)
    expect(links[0]).toMatchObject({ linkId: 'f1:e2' })
    expect(added.every((step) => !('linkId' in step) || step.linkId === 'f1:e2')).toBe(true)

    // Outcome set later on the original edge: end mark, then the impact number on the target.
    const before2 = queued().length
    bridge.onTimeline(payload([flow('f1', [attackEdge({ outcome: 'hit', damage: 2 }), defend])]))
    const added2 = queued().slice(before2)
    expect(types(added2)).toEqual(['link-animate', 'link-end'])
    expect(added2[1]).toMatchObject({ linkId: 'f1:e1', style: 'hit', text: '2伤害' })
    expect(added2[1]).toMatchObject({ verdictPlay: { toPlayerId: 'p1', verdict: { title: '命中', detail: '2 伤害' } } })
  })

  it('folds a "take" self-resolve edge into a narration row and a damage chip, without a link', () => {
    const take = { id: 'e3', order: 3, from_user_id: 'p1', to_user_id: 'p1', phase: 'take' } as ActionFlowEdgeDTO
    bridge.onTimeline(payload([flow('f1', [attackEdge(), take])]))
    const before = queued().length
    bridge.onTimeline(payload([flow('f1', [attackEdge(), { ...take, damage: 2 }])]))
    const added = queued().slice(before)
    const all = queued()
    expect(all.filter((step) => step.type === 'link')).toHaveLength(1)
    expect(all.some((step) => step.type === 'narration-row' && step.html.includes('承受'))).toBe(true)
    // 伤害后到：数字落在座位上，同时就地补到承受行（战斗链行尾的最终伤害）
    expect(added).toEqual([
      { type: 'value-chip', playerId: 'p1', text: '-2', color: 'damage' },
      { type: 'take-result', linkId: 'f1:e3', damage: 2, heal: false },
    ])
  })

  it('updates an already rendered take row when a late settlement resolves its damage to zero', () => {
    const take: ActionFlowEdgeDTO = {
      id: 'take', order: 1, from_user_id: 'p1', to_user_id: 'p1', phase: 'take', damage: 3,
    }
    bridge.onTimeline(payload([flow('f1', [take])]))
    store.flushStatic()
    expect(store.stageRows).toHaveLength(1)
    expect(store.stageRows[0]?.take?.damage).toBe(3)

    const settlement: NonNullable<ActionFlowEdgeDTO['settlement']> = {
      kind: 'damage', status: 'resolved', target_id: 'p1', damage_before_heal: 3,
      heal_used: 3, final_damage: 0, actual_draw: 0,
    }
    // The legacy damage remains positive: the explicit authoritative zero must take precedence.
    const resolved = payload([flow('f1', [{ ...take, settlement }])])
    bridge.onTimeline(resolved)
    expect(queued()).toEqual([
      { type: 'take-result', linkId: 'f1:take', damage: 0, heal: false, settlement },
    ])
    expect(queued().some((step) => step.type === 'value-chip')).toBe(false)

    store.flushStatic()
    expect(store.stageRows).toHaveLength(1)
    expect(store.stageRows[0]?.take).toMatchObject({ damage: 0, settlement })
    bridge.onTimeline(resolved)
    expect(queued()).toEqual([])
  })

  it('replaces a resolved link’s legacy damage with a late zero settlement without replaying the strike', () => {
    bridge.onTimeline(payload([flow('f1', [attackEdge({ outcome: 'hit', damage: 3 })])]))
    store.flushStatic()
    expect(store.activeLinks.get('f1:e1')?.end?.text).toBe('3伤害')

    const settlement: NonNullable<ActionFlowEdgeDTO['settlement']> = {
      kind: 'damage', status: 'resolved', target_id: 'p1', damage_before_heal: 3,
      heal_used: 3, final_damage: 0, actual_draw: 0,
    }
    const resolved = payload([flow('f1', [attackEdge({ outcome: 'hit', damage: 3, settlement })])])
    bridge.onTimeline(resolved)
    expect(queued()).toMatchObject([
      { type: 'link-end', linkId: 'f1:e1', text: '命中', style: 'hit', settlement, verdictPlay: { verdict: { title: '命中', detail: '3 − 治疗 3 = 0 伤害' } } },
    ])

    store.flushStatic()
    expect(store.activeLinks.size).toBe(1)
    expect(store.activeLinks.get('f1:e1')).toMatchObject({
      animating: false, end: { text: '命中', style: 'hit' }, settlement,
    })
    bridge.onTimeline(resolved)
    expect(queued()).toEqual([])
  })

  it('enqueues mark-previous before the first step of a new flow_id', () => {
    const first = flow('f1', [attackEdge()])
    bridge.onTimeline(payload([first]))
    const before = queued().length
    bridge.onTimeline(payload([first, flow('f2', [attackEdge({ id: 'e9', from_user_id: 'p1', to_user_id: 'p5' })])]))
    const added = queued().slice(before)
    expect(added[0]).toEqual({ type: 'mark-previous' })
    expect(added[1]).toMatchObject({ type: 'link', linkId: 'f2:e9' })
    expect(added.filter((step) => step.type === 'mark-previous')).toHaveLength(1)
  })

  it('restores a replay directly to its final narrative state without queued or transient playback', () => {
    bridge.onTimeline(
      payload(
        [
          flow('f1', [attackEdge({ outcome: 'hit', damage: 2 })], {
            nodes: [{ id: 'n1', order: 1, kind: 'skill', actor_user_id: 'p1', skill_name: '冰霜祷言', anchor_edge_id: 'e1' }],
          }),
        ],
        true,
      ),
    )
    expect(store.queue).toHaveLength(0)
    expect(store.isPlaying).toBe(false)
    expect(store.activeLinks.get('f1:e1')).toMatchObject({
      animating: false, end: { style: 'hit', text: '2伤害' },
    })
    expect(store.stageRows.filter((row) => row.chain)).toHaveLength(1)
    expect(store.stageRows.filter((row) => row.skill)).toHaveLength(1)
    expect(store.stageRows.find((row) => row.skill)?.skill?.skillName).toBe('冰霜祷言')
    expect(store.activeSkillBubble).toBeNull()
    expect(store.tabletopCues).toEqual([])
    expect(store.valueChips).toEqual([])
    expect(store.statusChanges).toEqual([])
    expect(store.handFlights).toEqual([])
    expect(store.deckFlights).toEqual([])
    expect(store.stoneFlights).toEqual([])
    expect(store.formChanges).toEqual([])
  })

  it('reset forgets flows so the same flow plays again', () => {
    const flows = [flow('f1', [attackEdge()])]
    bridge.onTimeline(payload(flows))
    bridge.reset()
    expect(store.queue).toHaveLength(0)
    bridge.onTimeline(payload(flows))
    expect(queued()[0]).toEqual({ type: 'mark-previous' })
  })

  it('projects newly chosen skill targets once, even when the rebuilt graph renumbers the cast', () => {
    const send = (nodeId: string, targets: string[], replay = false) => bridge.onTimeline(payload([
      flow('choice', [], { nodes: [{
        id: nodeId, order: 1, kind: 'skill', skill_id: 'angel_blessing', skill_name: '天使祝福',
        cause_id: 'cast1', actor_user_id: 'p1', target_user_ids: targets,
      }] }),
    ], replay))
    send('n1', [])
    send('n3', ['p5'])
    send('n3', ['p5', 'p4'])
    send('n1', [])
    send('n3', ['p4', 'p5'])
    expect(queued().filter(s => s.type === 'skill-bubble')).toHaveLength(1)
    const flights = queued().filter(s => s.type === 'tabletop-play').map(s => s.action)
    expect(flights.map(a => [a.skillStage, a.fromPlayerId, a.targetIds, a.targetMode])).toEqual([
      ['targets', 'p1', ['p5'], 'single'], ['targets', 'p1', ['p4'], 'group'],
    ])
    store.flushStatic()
    expect(store.stageRows.filter(r => r.skill)).toHaveLength(1)
    expect(store.stageRows.find(r => r.skill)?.skill?.targetIds).toEqual(['p5', 'p4'])
    send('n4', ['p5', 'p4', 'p2'], true)
    expect(store.tabletopCues).toEqual([])
    expect(store.stageRows.find(r => r.skill)?.skill?.targetIds).toEqual(['p5', 'p4', 'p2'])
  })

  it('uses confirmed targets rather than an earlier self payment or a late stale packet', () => {
    const send = (ids: string[], confirmed = false) => bridge.onTimeline(payload([flow('choice', [], { nodes: [{
      id: 'n9', order: 1, kind: 'skill', skill_id: 'sage_arcane_codex', actor_user_id: 'p1', cause_id: 'codex',
      target_user_ids: ids, targets_confirmed: confirmed,
    }] })]))
    send(['p1'])
    send(['p5'], true)
    send(['p1', 'p4'])
    send(['p5'], true)
    const cues = queued().filter(s => s.type === 'tabletop-play').map(s => s.action)
    expect(cues).toMatchObject([{ kind: 'skill', targetIds: ['p5'], targetMode: 'single' }])
    store.flushStatic()
    expect(store.stageRows.find(r => r.skill)?.skill?.targetIds).toEqual(['p5'])
  })

  it('keeps a branch-declared area at seats even if only one recipient remains', () => {
    const send = (ids: string[], group = false) => bridge.onTimeline(payload([flow('choice', [], { nodes: [{
      id: 'n9', order: 1, kind: 'skill', skill_id: 'sc_hundred_night', actor_user_id: 'p1', cause_id: 'night',
      target_user_ids: ids, group_targets: group,
    }] })]))
    send([])
    send(['p5'], true)
    send(['p5'], true)
    const cues = queued().filter(s => s.type === 'tabletop-play').map(s => s.action)
    expect(cues).toMatchObject([{ kind: 'skill', skillStage: 'targets', targetIds: ['p5'], targetMode: 'group' }])
  })

  it('keeps the in-flight motion clock and shows only new late pages once, including in history', () => {
    const card = { id: 'first', name: '雷光斩', type: 'Attack' as const, element: 'Thunder' as const, damage: 2, description: '印刷', exclusive_skill1: '精准射击' }
    const entries = [card, { ...card, id: 'second' }].map((face, position) => ({
      event_id: 11, position, actor_user_id: 'p1', reason: 'discard', card: face,
    }))
    const cast = (count: number, seq: number) => bridge.onTimeline({ ...payload([flow('a', [], {nodes: [{
      id: 'n', order: 1, kind: 'skill', skill_id: 'hb_holy_shard_storm', skill_name: '圣屑飓暴', cause_id: 'c1',
      actor_user_id: 'p1', target_user_ids: ['p5'], public_cards: entries.slice(0, count),
    }]})]), seq_end: seq })
    const at = performance.now()
    cast(0, 10)
    store.tick(at)
    const original = store.tabletopCues[0]!
    const originalEnd = original.expiresAt
    cast(2, 11)
    cast(1, 10)
    cast(2, 11)
    expect(original.expiresAt).toBe(originalEnd)
    expect(original.publicCards || []).toHaveLength(0)
    const only = queued().filter(s => s.type === 'tabletop-play' && s.action.skillStage === 'cards')
    expect(only).toHaveLength(1)
    store.tick(originalEnd)
    const reading = store.tabletopCues.find(c => c.skillStage === 'cards')!
    expect(reading.publicCards?.map(c => [c.key, c.card.id, c.card.exclusive_skill1])).toEqual([['11:0', 'first', '精准射击'], ['11:1', 'second', '精准射击']])
    expect(reading.expiresAt - reading.startedAt).toBeCloseTo(TABLETOP_MS.card)
    store.flushStatic()
    expect(store.stageRows.find(r => r.skill)?.skill?.publicCards).toHaveLength(2)
    store.enqueue({type: 'mark-previous'})
    store.flushStatic()
    entries.push({...entries[0]!, event_id: 12, position: 0})
    cast(3, 12)
    expect(queued().filter(s => s.type === 'tabletop-play')).toHaveLength(0)
    store.flushStatic()
    expect(store.previousAction?.rows.find(r => r.skill)?.skill?.publicCards).toHaveLength(3)
  })

  it('shows a late physical cause for a rule-only skill without emitting a skill opening', () => {
    const send = (known: boolean) => bridge.onTimeline(payload([flow('a', [], {nodes: [{
      id: 'n', order: 1, kind: 'skill', skill_id: 'bt_life_fire', actor_user_id: 'p1', cause_id: 'rules',
      public_cards: known ? [{event_id: 42, position: 0, reason:'trigger', card: {
        id: 'a', name: '圣光', type: 'Magic', element: 'Light', damage: 0, description: '抵挡',
      }}] : [],
    }]})]))
    send(false)
    store.tick(performance.now())
    send(true)
    send(true)
    expect(queued().filter(s => s.type === 'skill-bubble')).toHaveLength(0)
    expect(queued().filter(s => s.type === 'tabletop-play').map(s => s.action)).toMatchObject([
      {kind: 'skill', skillStage: 'cards', publicCards: [{key:'42:0',reason:'trigger',card:{description:'抵挡'}}]},
    ])
  })

  it('updates a cause-backed skill node in place when its result arrives later', () => {
    const skillNode = (deltas: NonNullable<ActionFlowDTO['nodes']>[number]['deltas']) => ({
      id: 'n1',
      order: 1,
      kind: 'skill',
      actor_user_id: 'p1',
      skill_id: 'bt_chrysalis',
      skill_name: '蛹化',
      cause_id: 'c1',
      deltas,
    })
    bridge.onTimeline(
      payload([flow('f2', [], { action_type: 'skill', nodes: [skillNode([{ type: 'player_gem', target_user_id: 'p1', field: 'gem', value: -1 }])] })]),
    )
    const first = queued().find((step) => step.type === 'narration-row')
    expect(first && first.type === 'narration-row' && first.skill?.cost).toBe('宝石 1')
    expect(first && first.type === 'narration-row' && first.skill?.outcome).toBe('')

    bridge.onTimeline(
      payload([
        flow('f2', [], {
          action_type: 'skill',
          nodes: [
            skillNode([
              { type: 'player_gem', target_user_id: 'p1', field: 'gem', value: -1 },
              { type: 'token', target_user_id: 'p1', field: 'token:bt_pupa', value: 1 },
            ]),
          ],
        }),
      ]),
    )
    const update = queued().filter((step) => step.type === 'skill-result')
    expect(update).toEqual([{ type: 'skill-result', causeId: 'c1', outcome: '蛹 +1', cost: '宝石 1' }])
    // Only one skill row: the second notify must not add another node.
    expect(queued().filter((step) => step.type === 'narration-row')).toHaveLength(1)
  })

  // 真实顺序（来自 8081 抓包）：摸牌差值 → 战绩区星石差值 → special_action，每条单独一个时间线消息，
  // 流图里只有一个空的 "action" 节点。
  it('narrates a 购买 special action with the actor outcome and the camp stones', () => {
    const actionId = 'nw-t2-p1-a1-buy'
    const buyFlow = flow(actionId, [], { action_type: 'unknown', actor_user_id: 'p1', nodes: [{ id: 'n1', order: 1, kind: 'action', label: '行动' }] })
    const msg = (event: NonNullable<TimelineNotifyPayload['events']>[number]): TimelineNotifyPayload => ({
      ...payload([buyFlow]),
      events: [event],
    })
    bridge.onTimeline(
      msg({
        event_id: 22,
        action_id: actionId,
        gameplay_type: 'state_delta',
        deltas: [
          { type: 'deck_count', scope: 'global', field: 'deck_count', before: 134, after: 131, value: -3 },
          { type: 'hand_count', scope: 'player', target_user_id: 'p1', camp: 'Blue', field: 'hand_count', before: 1, after: 4, value: 3 },
        ],
      } as never),
    )
    bridge.onTimeline(
      msg({
        event_id: 25,
        action_id: actionId,
        gameplay_type: 'state_delta',
        deltas: [
          { type: 'team_gem', scope: 'team', camp: 'Blue', field: 'gem', before: 0, after: 1, value: 1 },
          { type: 'team_crystal', scope: 'team', camp: 'Blue', field: 'crystal', before: 0, after: 1, value: 1 },
        ],
      } as never),
    )
    bridge.onTimeline(msg({ event_id: 26, action_id: actionId, gameplay_type: 'special_action', actor_user_id: 'p1', action_type: 'Buy' } as never))
    // 同一事件随后续消息重复下发也只画一次
    bridge.onTimeline(msg({ event_id: 26, action_id: actionId, gameplay_type: 'special_action', actor_user_id: 'p1', action_type: 'Buy' } as never))

    const steps = queued()
    expect(steps[0]).toEqual({ type: 'mark-previous' })
    const rows = steps.filter((step) => step.type === 'narration-row')
    expect(rows.map((row) => row.type === 'narration-row' && row.tag)).toEqual(['资源', '特殊'])
    const special = rows.find((row) => row.type === 'narration-row' && row.special)
    expect(special && special.type === 'narration-row' && special.special).toEqual({ actorId: 'p1', action: '购买', outcome: '手牌 +3' })
    const resource = rows.find((row) => row.type === 'narration-row' && row.tag === '资源')
    expect(resource && resource.type === 'narration-row' && resource.html).toBe('蓝方战绩区 红宝石 +1 · 蓝水晶 +1')
  })

  // 真实顺序（8081 抓包）：morale_loss 标记（说明谁爆牌、来源技能）先到，紧接着士气差值。
  it('writes the cause into the morale line (爆牌者 · 来源技能)', () => {
    const msg = (event: NonNullable<TimelineNotifyPayload['events']>[number]): TimelineNotifyPayload => ({ ...payload([]), events: [event] })
    bridge.onTimeline(
      msg({ event_id: 55, action_id: 'a1', narrative_kind: 'morale_loss', actor_user_id: 'p1', target_user_ids: ['p1', 'p5'], skill_name: '凋零' } as never),
    )
    bridge.onTimeline(
      msg({
        event_id: 56,
        action_id: 'a1',
        gameplay_type: 'state_delta',
        deltas: [{ type: 'morale', scope: 'team', camp: 'Red', field: 'morale', before: 15, after: 14, value: -1 }],
      } as never),
    )
    const row = queued().find((step) => step.type === 'narration-row' && step.tag === '士气')
    expect(row && row.type === 'narration-row' && row.html).toBe('红方士气 15 → 14（圣女爆牌 · 凋零）')
  })

  it('does not reuse a stale cause for a later morale drop', () => {
    const msg = (event: NonNullable<TimelineNotifyPayload['events']>[number]): TimelineNotifyPayload => ({ ...payload([]), events: [event] })
    bridge.onTimeline(msg({ event_id: 1, action_id: 'a1', narrative_kind: 'morale_loss', actor_user_id: 'p1' } as never))
    const drop = (id: number, before: number, after: number) =>
      msg({ event_id: id, action_id: 'a1', gameplay_type: 'state_delta', deltas: [{ type: 'morale', scope: 'team', camp: 'Red', field: 'morale', before, after, value: after - before }] } as never)
    bridge.onTimeline(drop(2, 15, 14))
    // 第二次士气下降没有对应的原因标记（例如合成星杯），不能沿用上一条原因
    bridge.onTimeline(drop(3, 14, 13))
    const rows = queued().filter((step) => step.type === 'narration-row' && step.tag === '士气')
    expect(rows.map((row) => row.type === 'narration-row' && row.html)).toEqual(['红方士气 15 → 14（圣女爆牌）', '红方士气 14 → 13'])
  })

  it('天使祝福：每名交牌人确认时只飞新增的牌，结果随后落到同一技能节点', () => {
    const hand = (id: string, before: number, after: number) => ({ type: 'hand_count', target_user_id: id, field: 'hand_count', before, after, value: after - before })
    const skillNode = (deltas: unknown[]) => ({
      id: 'n1', order: 1, kind: 'skill', actor_user_id: 'p3', target_user_ids: ['p1', 'p5'],
      skill_id: 'angel_blessing', skill_name: '天使祝福', cause_id: 'c1', deltas,
    })
    const angelFlow = (deltas: unknown[]) => flow('f9', [], { action_type: 'skill', nodes: [skillNode(deltas) as never] })

    bridge.onTimeline(payload([angelFlow([])]))
    expect(queued().filter((step) => step.type === 'hand-flight')).toEqual([])

    bridge.onTimeline(payload([angelFlow([hand('p5', 4, 3), hand('p3', 4, 5)])]))
    bridge.onTimeline(payload([angelFlow([hand('p5', 4, 3), hand('p3', 4, 5), hand('p1', 4, 3), hand('p3', 5, 6)])]))

    const flights = queued().filter((step) => step.type === 'hand-flight')
    expect(flights).toEqual([
      { type: 'hand-flight', fromPlayerId: 'p5', toPlayerId: 'p3', count: 1 },
      { type: 'hand-flight', fromPlayerId: 'p1', toPlayerId: 'p3', count: 1 },
    ])
    const results = queued().filter((step) => step.type === 'skill-result')
    expect(results[results.length - 1]).toMatchObject({ causeId: 'c1', outcome: '', transfers: [
      { from: 'p5', to: 'p3', count: 1 },
      { from: 'p1', to: 'p3', count: 1 },
    ] })
  })

  it.each([
    { timing: 'at activation', initialTargets: ['p5'] },
    { timing: 'after activation', initialTargets: [] },
  ])('keeps Frenzy on the attacker when the damage recipient is reported $timing', ({ initialTargets }) => {
    const edge = attackEdge({ from_user_id: 'p1', to_user_id: 'p5', cards: [{ name: '火焰斩', type: 'Attack' } as never] })
    const attack = (targets: string[], resolved = false) => payload([flow('attack', [
      resolved ? { ...edge, outcome: 'hit', damage: 4 } : edge,
    ], {
      nodes: [{
        id: resolved ? 'n3' : 'n1', order: 2, kind: 'skill', skill_id: 'berserker_frenzy', skill_name: '狂化',
        effects: resolved ? [{ kind: 'damage_modified', summary: '伤害 +1' }] : [],
        cause_id: 'frenzy', actor_user_id: 'p1', target_user_ids: targets, anchor_edge_id: edge.id,
      }],
    })])
    bridge.onTimeline(payload([flow('attack', [edge])]))
    store.flushStatic(0)
    bridge.onTimeline(attack(initialTargets))
    store.tick(1)
    expect(store.tabletopCues).toHaveLength(0)

    bridge.onTimeline(attack(['p5'], true))
    bridge.onTimeline(attack(['p5'], true))
    expect(store.attackModifiers['attack:e1']).toEqual(['狂化 · 伤害 +1'])
    expect(queued().filter(s => s.type === 'tabletop-play' || s.type === 'skill-bubble')).toHaveLength(0)
    expect(queued().filter(s => s.type === 'value-chip')).toHaveLength(0)
    expect(queued().filter(s => s.type === 'link-end')).toMatchObject([
      { verdictPlay: { toPlayerId: 'p5', verdict: { title: '命中', detail: '4 伤害' } } },
    ])
    store.flushStatic()
    expect(store.stageRows.filter(r => r.skill).map(r => r.skill)).toMatchObject([
      { causeId: 'frenzy', targetIds: ['p5'], actorId: 'p1', anchorLinkId: 'attack:e1' },
    ])
  })
  it('merges the authoritative take into the counter verdict without replaying on draw, reset or an older packet', () => {
    const counter = attackEdge({ id: 'counter', phase: 'counter', outcome: 'hit', outcome_reason: 'forced' })
    const take: ActionFlowEdgeDTO = {
      id: 'take', phase: 'take', from_user_id: counter.from_user_id, to_user_id: counter.to_user_id,
      order: 2, verdict_edge_id: counter.id, outcome: 'hit',
      settlement: { kind: 'damage', status: 'resolved', target_id: counter.to_user_id, damage_before_heal: 2, heal_used: 2, final_damage: 0 },
    }
    const send = (seq: number, edges: ActionFlowEdgeDTO[], replay = false) =>
      bridge.onTimeline({ ...payload([flow('f', edges)], replay), seq_end: seq })
    send(2, [counter])
    send(5, [counter, take])
    send(6, [counter, { ...take, settlement: { ...take.settlement!, actual_draw: 0 } }])
    const verdicts = () => queued().flatMap(step => step.type === 'link-end' && step.verdictPlay ? [step.verdictPlay] : [])
    expect(verdicts()).toMatchObject([{ verdict: { title: '应战命中', detail: '强制命中 · 2 − 治疗 2 = 0 伤害' } }])
    const n = queued().length
    send(3, [{ ...counter, outcome: 'pending' }])
    send(6, [counter, { ...take, settlement: { ...take.settlement!, actual_draw: 0 } }])
    expect(queued()).toHaveLength(n)
    store.flushStatic()
    expect(store.tabletopCues).toEqual([])
    const chain = store.stageRows.find(row => row.chain)?.chain
    expect(chain).toMatchObject({ end: { style: 'hit' }, settlement: { final_damage: 0, actual_draw: 0 } })
    bridge.reset()
    send(6, [counter, take], true)
    expect(store.tabletopCues).toEqual([])
  })

})
