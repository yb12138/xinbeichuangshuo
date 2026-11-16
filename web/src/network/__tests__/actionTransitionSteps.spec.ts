import { COVER_COUNT_TOKEN_KEYS, COVER_MARKS, STATUS_MARKS, TOKEN_MARKS } from '../../constants/battleMarks'
import { expect, it } from 'vitest'
import type { TimelineEvent } from '../protocol'
import { actionTransitionSteps, fieldPlacementSteps } from '../actionTransitionSteps'

const reveal = {
  event_id: 17, gameplay_type: 'card_revealed', action_id: 'nw-t1-p1-a1-cannot_act',
  actor_user_id: 'p1', action_type: 'discard', visibility: 'TimelineVisibilityPublic',
  cards: [{ id: '17', name: '魔弹' }],
} as TimelineEvent

it('shows public discards for ordinary actions, skills and cannot-act', () => {
  expect(actionTransitionSteps(reveal)).toMatchObject([{ type: 'tabletop-play', action: {
    fromPlayerId: 'p1', targetMode: 'self', publicCards: [{ key: '17:0', card: { name: '魔弹' }, reason: 'discard' }],
  } }])
  for (const patch of [{ hidden: true }, { visibility: 'self' }, { gameplay_type: 'draw_cards' }]) {
    expect(actionTransitionSteps({ ...reveal, ...patch } as TimelineEvent)).toEqual([])
  }
})

it('distinguishes taking an extra action, waiving it and ending the phase empty-handed', () => {
  const action = { actor_user_id: 'p2', extra_action_type: 'Attack', extra_action_element: 'Fire' } as TimelineEvent
  for (const [kind, text] of [['extra_action_granted', '额外火系攻击行动 +1'], ['extra_action_skipped', '放弃额外行动'], ['cannot_act_empty', '空手 · 结束行动阶段']]) {
    expect(actionTransitionSteps({ ...action, narrative_kind: kind })).toMatchObject([{ type: 'value-chip', playerId: 'p2', text }])
  }
})

it('uses only the public count to render hidden discards, even if faces were supplied', () => {
  const steps = actionTransitionSteps({...reveal, action_id:'ordinary', hidden:true, card_count:3})
  const action = steps[0]
  expect(action?.type).toBe('tabletop-play')
  if (action?.type !== 'tabletop-play') throw new Error('missing discard')
  expect(action.action.label).toBe('暗弃 3 张')
  expect(action.action.publicCards).toHaveLength(3)
  expect(action.action.publicCards?.every(card => card.hidden && card.card.name === '' && card.card.id === '')).toBe(true)
  expect(JSON.stringify(steps)).not.toContain('魔弹')
  expect(actionTransitionSteps({...reveal, cause:{skill_id:'s'}, action_id:'normal'} as TimelineEvent)).toHaveLength(1)
})

const fieldEvent = (mode: 'Effect' | 'Cover', effect: string): TimelineEvent => ({
  ...reveal, cause: { id: 'skill-1', skill_name: '发动技能' },
  deltas: [{ type: 'field_card_added', target_user_id: 'p2', field_card: {
    mode, effect, source_id: 'p1', owner_id: 'p2', locked: false, field_hook: '', duration: 0,
    card: { id: 'secret-id', name: '真实牌名', type: 'Magic', element: 'Wind', damage: 0, description: '' },
  } }],
})

it.each(Object.keys(STATUS_MARKS))('places public %s once on its recipient and distinguishes removal', key => {
  const event = fieldEvent('Effect', key)
  const label = STATUS_MARKS[key]!.label
  expect(fieldPlacementSteps(event, id => id)).toMatchObject([
    { type: 'narration-row', effect: { kind: 'placement', label, card: { name: '真实牌名' } } },
    { type: 'tabletop-play', action: { placedStatus: key, fromPlayerId: 'p1', toPlayerId: 'p2', label } },
  ])
  event.deltas![0]!.type = 'field_card_removed'
  expect(fieldPlacementSteps(event, id => id)).toMatchObject([{ type: 'narration-row', tag: '移除' + label }])
})

it.each(Object.keys(COVER_MARKS))('groups seven %s backs without retaining their faces, elements or IDs', key => {
  const event = fieldEvent('Cover', key)
  event.deltas = Array(7).fill(event.deltas![0])
  const steps = fieldPlacementSteps(event, id => id)
  expect(steps).toMatchObject([{ type: 'narration-row' }, { type: 'tabletop-play', action: {
    label: '发动技能', toPlayerId: 'p2', cardBacks: { count: 7, zone: COVER_MARKS[key]!.label },
  } }])
  expect(JSON.stringify(steps)).not.toMatch(/secret-id|真实牌名|Wind/)
  for (const patch of [{ hidden: true }, { visibility: 'private' }]) {
    expect(fieldPlacementSteps({ ...event, ...patch }, id => id)).toEqual([])
  }
})

it.each(Object.keys(TOKEN_MARKS).filter(key => !COVER_COUNT_TOKEN_KEYS.has(key)))('records signed changes for %s', key => {
  for (const value of [2, -1]) {
    const event = { ...reveal, deltas: [{ type: 'token', field: 'token:' + key, value, target_user_id: 'p2' }] }
    expect(fieldPlacementSteps(event, id => id)).toMatchObject([{ type: 'narration-row', effect: {
      detail: 'p2 · ' + TOKEN_MARKS[key]!.label + (value > 0 ? ' +' : ' ') + value,
    } }])
  }
})
