import { createPinia, setActivePinia } from 'pinia'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { deltaSteps, edgeResolveSteps, useStageQueueStore } from '../stageQueue.store'
import { usePresentationSettingsStore } from '../presentationSettings.store'
import { playSfx } from '../../audio/sfx'
import { TABLETOP_MS, tabletopTiming } from '../../constants/battlePacing'

vi.mock('../../audio/sfx', () => ({ playSfx: vi.fn() }))

describe('presentation clock and event barriers', () => {
  beforeEach(() => {
    window.localStorage?.clear?.()
    setActivePinia(createPinia())
    vi.clearAllMocks()
  })

  it('starts the attack result tracks together and keeps the value visible for the full result beat', () => {
    const queue = useStageQueueStore()
    queue.enqueue(
      { type: 'link', linkId: 'a', fromPlayerId: 'p1', toPlayerId: 'p2', color: 'attack', label: '攻击' },
      { type: 'link-animate', linkId: 'a', active: true },
      { type: 'narration-row', html: '攻击', tag: '攻击', tagColor: 'attack' },
      { type: 'link-animate', linkId: 'a', active: false },
      { type: 'link-end', linkId: 'a', text: '命中', style: 'hit' },
      { type: 'value-chip', playerId: 'p2', text: '-2', color: 'damage' },
      { type: 'hand-flight', fromPlayerId: '', toPlayerId: 'p2', count: 2 },
    )
    queue.attachEventBarrier(17)
    const resultEnd = 320 + TABLETOP_MS.result
    expect(queue.remainingDurationMs).toBe(resultEnd)
    queue.tick(0)
    queue.tick(140)
    queue.tick(320)
    expect(queue.valueChips).toHaveLength(1)
    expect(queue.handFlights).toHaveLength(1)
    expect(queue.activeLinks.get('a')?.end?.text).toBe('命中')
    expect(queue.hasCompletedEvent(17)).toBe(false)
    queue.tick(resultEnd - 1)
    expect(queue.valueChips).toHaveLength(1)
    expect(queue.hasCompletedEvent(17)).toBe(false)
    queue.tick(resultEnd)
    expect(queue.hasCompletedEvent(17)).toBe(true)
    expect(queue.isPlaying).toBe(false)
    expect(playSfx).toHaveBeenCalledTimes(1)
  })

  it('checks completed IDs by membership, including non-contiguous events', () => {
    const queue = useStageQueueStore()
    queue.attachEventBarrier(4)
    queue.attachEventBarrier(10)
    queue.tick(0)
    expect(queue.hasCompletedEvent(4)).toBe(true)
    expect(queue.hasCompletedEvent(10)).toBe(true)
    expect(queue.hasCompletedEvent(8)).toBe(false)
    expect(queue.lastCompletedEventId).toBe(10)
    queue.reset()
    expect(queue.hasCompletedEvent(4)).toBe(false)
    expect(queue.lastCompletedEventId).toBe(0)
    expect(queue.remainingDurationMs).toBe(0)
  })

  it('co-starts an explicit beat and emits at most one primary cue', () => {
    const queue = useStageQueueStore()
    queue.enqueue(
      { type: 'link', beatId: 'aoe', linkId: 'a', fromPlayerId: 'p1', toPlayerId: 'p2', color: 'magic', label: '全场' },
      { type: 'link', beatId: 'aoe', linkId: 'b', fromPlayerId: 'p1', toPlayerId: 'p3', color: 'magic', label: '全场' },
    )
    queue.tick(0)
    expect(queue.activeLinks.size).toBe(2)
    expect(playSfx).toHaveBeenCalledTimes(1)
    queue.enqueue({ type: 'link', beatId: 'aoe', linkId: 'c', fromPlayerId: 'p1', toPlayerId: 'p4', color: 'magic', label: '晚到的全场目标' })
    queue.tick(200)
    expect(playSfx).toHaveBeenCalledTimes(1)
  })

  it('preserves a late zero-damage settlement without displaying the old positive damage', () => {
    const steps = edgeResolveSteps('f', {
      id: 'take', order: 1, from_user_id: 'p2', to_user_id: 'p2', phase: 'take', damage: 3,
      settlement: { kind: 'damage', status: 'resolved', target_id: 'p2', final_damage: 0, heal_used: 3, actual_draw: 0 },
    })
    expect(steps.filter((step) => step.type === 'value-chip')).toHaveLength(0)
    expect(steps).toContainEqual(expect.objectContaining({ type: 'take-result', damage: 0, settlement: expect.objectContaining({ final_damage: 0 }) }))
  })

  it('catches up on decoration without changing the selected reading speed for back-to-back casts', () => {
    const queue = useStageQueueStore()
    queue.setSpeed(0.75)
    const skill = (n: number) => ({ type: 'skill-bubble' as const, playerId: 'p1', skillName: `技能${n}`, effectText: '', duration: 1000 })
    queue.enqueue({ type: 'link', linkId: 'a', fromPlayerId: 'p1', toPlayerId: 'p2', color: 'attack', label: '攻击' },
      skill(1), skill(2), skill(3), skill(4))
    expect(queue.effectiveSpeed).toBe(2)
    queue.tick(0)
    expect(queue.activeMotionScale).toBe(.5)
    queue.tick(70)
    expect(queue.tabletopCues[0]!.expiresAt - queue.tabletopCues[0]!.startedAt).toBeCloseTo((TABLETOP_MS.active) / .75)
    expect(queue.effectiveSpeed).toBe(.75)
    queue.setSpeed(.8)
    expect(queue.speedMultiplier).toBe(.75)
  })

  it('explicitly settling a prefix consumes only its event, preserving a later cast and read time for the current one', () => {
    const queue = useStageQueueStore()
    const card = { type: 'tabletop-play' as const, action: { kind: 'attack' as const, label: '攻击', fromPlayerId: 'p1', toPlayerId: 'p2' } }
    queue.enqueue(card, { type: 'narration-row', html: '已结算', tag: '结果', tagColor: 'grey' })
    queue.attachEventBarrier(22)
    queue.enqueue({ type: 'skill-bubble', playerId: 'p2', skillName: '反应', effectText: '', duration: TABLETOP_MS.trigger, opening: 'trigger' })
    queue.attachEventBarrier(28)
    queue.tick(0)
    expect(queue.settleThroughEvent(20, 50)).toBe(false)
    expect(queue.stageRows).toHaveLength(0)
    expect(queue.settleThroughEvent(22, 50)).toBe(true)
    expect(queue.stageRows.map(row => row.html)).toEqual(['已结算'])
    expect(queue.tabletopCues.map(cue => cue.label)).toEqual(['攻击'])
    expect(queue.hasCompletedEvent(28)).toBe(false)
    expect(queue.settleThroughEvent(22, 80)).toBe(true)
    const attackEnd = tabletopTiming(card.action, TABLETOP_MS.attack).durationMs
    queue.tick(attackEnd)
    expect(queue.tabletopCues.map(cue => cue.label)).toEqual(['反应'])
    queue.tick(attackEnd + tabletopTiming({ kind: 'skill' }, TABLETOP_MS.trigger).durationMs)
    expect(queue.hasCompletedEvent(28)).toBe(true)
  })

  it('keeps the swing visible after a dropped frame and continues to the next queued beat', () => {
    const queue = useStageQueueStore()
    queue.enqueue({ type: 'tabletop-play', action: { kind: 'attack', label: '火焰斩', fromPlayerId: 'a', toPlayerId: 'b' } },
      { type: 'narration-row', html: '命中', tag: '结果', tagColor: 'grey' })
    queue.tick(0)
    queue.tick(200)
    queue.recoverDroppedFrame(1000)
    queue.tick(1000)
    const [swing] = queue.tabletopCues
    expect(1000 - swing!.startedAt).toBe(250)
    expect(queue.stageRows).toHaveLength(0)
    queue.tick(swing!.expiresAt)
    expect(queue.stageRows[0]?.html).toBe('命中')
  })

  it('lets the next play start while the camp score still shows the morale loss', () => {
    const queue = useStageQueueStore()
    queue.enqueue(
      ...deltaSteps([{ type: 'morale', scope: 'team', camp: 'Red', field: 'morale', before: 15, after: 14, value: -1 }]),
      { type: 'tabletop-play', action: { kind: 'attack', label: '风神斩', fromPlayerId: 'p1', toPlayerId: 'p2' } },
    )
    queue.tick(0)
    expect(queue.moraleChanges).toMatchObject([{ before: 15, after: 14 }])
    expect(queue.tabletopCues[0]?.startedAt).toBe(0)
    queue.tick(2399)
    expect(queue.moraleChanges).toHaveLength(1)
    queue.tick(2400)
    expect(queue.moraleChanges).toHaveLength(0)
  })

  it('restores static results and barriers without leaving flights or playing sound', () => {
    const queue = useStageQueueStore()
    queue.enqueue(
      { type: 'narration-row', html: '结算完成', tag: '结果', tagColor: 'grey' },
      { type: 'hand-flight', fromPlayerId: 'p1', toPlayerId: 'p2', count: 2 },
      { type: 'stone-flight', playerId: 'p1', camp: 'Red', stone: 'gem', count: 1, toCamp: true },
      { type: 'form-change', playerId: 'p1', form: 'test', label: '形态' },
    )
    queue.attachEventBarrier(20)
    queue.flushStatic()
    expect(queue.stageRows[0]?.html).toBe('结算完成')
    expect(queue.hasCompletedEvent(20)).toBe(true)
    expect(queue.handFlights).toHaveLength(0)
    expect(queue.stoneFlights).toHaveLength(0)
    expect(queue.formChanges).toHaveLength(0)
    expect(queue.queue).toHaveLength(0)
    expect(playSfx).not.toHaveBeenCalled()
  })

  it('keeps the live reduced-motion face readable without waiting on input, and clears it on restore', () => {
    usePresentationSettingsStore().setReducedMotion(true)
    const queue = useStageQueueStore()
    queue.enqueue({
      type: 'tabletop-play',
      action: { kind: 'counter', label: '雷光斩', fromPlayerId: 'p2', toPlayerId: 'p1', cardImageUrl: '/image/leiGuangZhan.png' },
    })
    queue.attachEventBarrier(9)
    expect(queue.hasCompletedEvent(9)).toBe(false)
    expect(queue.isPlaying).toBe(false)
    const [face] = queue.tabletopCues
    expect(face?.expiresAt).toBe(face!.startedAt + TABLETOP_MS.attack)
    queue.tick(face!.expiresAt - 10)
    expect(queue.tabletopCues).toHaveLength(1)
    queue.tick(face!.expiresAt)
    expect(queue.hasCompletedEvent(9)).toBe(true)
    expect(queue.tabletopCues).toEqual([])
    queue.enqueue({ type: 'value-chip', playerId: 'p1', color: 'damage', text: '-2' })
    queue.flushStatic()
    expect(queue.tabletopCues).toEqual([])
    expect(playSfx).not.toHaveBeenCalled()
  })

  it('reduced motion applies incoming results statically and keeps user preferences separate from match reset', () => {
    const settings = usePresentationSettingsStore()
    settings.setReducedMotion(true)
    settings.setQuickPlay(true)
    settings.setSpeed(2)
    const queue = useStageQueueStore()
    queue.enqueue({ type: 'narration-row', html: '即时结果', tag: '结果', tagColor: 'grey' })
    queue.attachEventBarrier(21)
    expect(queue.hasCompletedEvent(21)).toBe(true)
    expect(queue.isPlaying).toBe(false)
    queue.reset()
    expect(settings.quickPlay).toBe(true)
    expect(settings.speed).toBe(2)
    expect(playSfx).not.toHaveBeenCalled()
  })

  it('clears the current read and queued skill holds when the tab goes into the background', () => {
    const store = useStageQueueStore()
    store.enqueue({ type: 'tabletop-play', action: {kind:'attack', label:'出牌', fromPlayerId:'p1', toPlayerId:'p2'} },
      { type:'skill-bubble', playerId:'p1', duration:TABLETOP_MS.active, skillName:'技能', effectText:'' },
      { type:'narration-row', html:'已结算', tag:'结果', tagColor:'grey' })
    store.tick(0)
    store.tick(TABLETOP_MS.attack / 2)
    expect(store.tabletopCues[0]?.kind).toBe('attack')
    const visibility = vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('hidden')
    try {
      store.tick(1100)
      expect(store.remainingDurationMs).toBe(0)
      expect(store.tabletopCues).toEqual([])
      expect(store.stageRows.map(row => row.html)).toEqual(['已结算'])
    } finally {
      visibility.mockRestore()
    }
    store.tick(1200)
    expect(store.tabletopCues).toEqual([])
  })

  it('completes each reduced-motion barrier after its own stationary faces', () => {
    usePresentationSettingsStore().setReducedMotion(true)
    const queue = useStageQueueStore()
    const cast = (label: string) => ({ type: 'skill-bubble' as const, playerId: 'p1', skillName: label, effectText: '', duration: TABLETOP_MS.active })
    queue.enqueue(cast('圣疗'), cast('反噬'))
    queue.attachEventBarrier(10)
    queue.enqueue(cast('水影'))
    queue.attachEventBarrier(12)
    expect(queue.tabletopCues.map(c => c.label)).toEqual(['圣疗'])
    expect(queue.hasCompletedEvent(12)).toBe(false)
    const next = queue.tabletopCues[0]!.expiresAt
    queue.tick(next)
    expect(queue.tabletopCues.map(c => c.label)).toEqual(['反噬'])
    queue.tick(next + TABLETOP_MS.active - 1)
    expect(queue.tabletopCues.map(c => c.label)).toEqual(['反噬'])
    queue.tick(next + TABLETOP_MS.active)
    expect(queue.hasCompletedEvent(10)).toBe(true)
    expect(queue.hasCompletedEvent(12)).toBe(false)
    queue.flushStatic()
    expect(queue.hasCompletedEvent(12)).toBe(true)
    queue.tick(next + TABLETOP_MS.active)
    expect(queue.tabletopCues).toEqual([])
    expect(playSfx).not.toHaveBeenCalled()
  })
})
