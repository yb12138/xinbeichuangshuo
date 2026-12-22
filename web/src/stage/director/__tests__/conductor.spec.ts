import { existsSync, readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { gunzipSync } from 'node:zlib'
import { createPinia, setActivePinia } from 'pinia'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createGameplayMessageHandlers } from '../../../network/gameplayMessageHandlers'
import { useBattleFxStore } from '../../../stores/battlefx.store'
import { useBattleReviewStore } from '../../../stores/battleReview.store'
import { useInterruptStore } from '../../../stores/interrupt.store'
import { useMatchLifecycleStore } from '../../../stores/matchLifecycle.store'
import { useSessionStore } from '../../../stores/session.store'
import { useSnapshotStore } from '../../../stores/snapshot.store'
import { useTimelineStore } from '../../../stores/timeline.store'
import { useUiStore } from '../../../stores/ui.store'
import { useConductorStore } from '../conductor.store'
import type { Stagehand } from '../director'
import { seating, tableFrom, type TableState } from '../table'

const FIXTURES = join(process.cwd(), 'src/stage/__fixtures__')
const files = existsSync(FIXTURES) ? readdirSync(FIXTURES).filter(f => /^match-\d+\.jsonl(\.gz)?$/.test(f)) : []

interface Line { t: number; msg: { Cmd: string; Data: never } }
function load(file: string): Line[] {
  const raw = readFileSync(join(FIXTURES, file))
  return (file.endsWith('.gz') ? gunzipSync(raw).toString('utf8') : raw.toString('utf8')).split('\n').filter(Boolean).map(line => JSON.parse(line) as Line)
}

/** 只记账的舞台：每个动作立刻完成，手牌落点照常回报。 */
function recordingStage(land: (id: string, change: number) => void) {
  const calls: [string, unknown][] = []
  const log = (name: string) => async (o?: unknown) => { calls.push([name, o]) }
  const each = (count: number, id: string, change: number) => { for (let i = 0; i < count; i++) land(id, change) }
  const held = new Set<string>()
  // 与真舞台一致：已经悬在手边的牌在亮出时就离手了，打出去时不再扣一次。
  const leave = (id: string) => { if (!held.delete(id)) land(id, -1) }
  const hand: Stagehand = {
    present: async o => { calls.push(['present', o]); land(o.by, -1); held.add(o.by) },
    strike: async o => { calls.push(['strike', o]); if (o.card) leave(o.from) },
    hold: () => { calls.push(['hold', undefined]) },
    hit: async o => { calls.push(['hit', { power: o.power(), forced: o.forced }]) },
    miss: log('miss'), ward: async o => { calls.push(['ward', o]); if (o.kind === 'light') leave(o.by) },
    missile: async o => { calls.push(['missile', o]); leave(o.from) }, missileHit: log('missileHit'), missileEnd: log('missileEnd'),
    spell: async o => { calls.push(['spell', o]); leave(o.from) }, bestow: async o => { calls.push(['bestow', o]); leave(o.from) },
    damage: async o => { calls.push(['damage', o]); each(o.amount, o.to, 1) },
    draw: async o => { calls.push(['draw', o]); each(o.count, o.to, 1) },
    reveal: async o => { calls.push(['reveal', o]); each(o.cards.length, o.by, -1) },
    discard: async o => { calls.push(['discard', o]); each(o.count, o.by, -1) },
    cast: log('cast'), empower: log('empower'), heal: log('heal'), morale: log('morale'), stones: log('stones'), energy: log('energy'), forge: log('forge'),
    trigger: log('trigger'), form: log('form'), mark: log('mark'), note: log('note'), turn: log('turn'),
    deal: async o => { calls.push(['deal', o]); for (const h of o.hands) each(h.count, h.playerId, 1) },
    finale: log('finale'), rest: async () => { calls.push(['rest', undefined]); held.clear() }, sync: () => {}, busy: false,
  }
  return { hand, calls }
}

function wire() {
  const conductor = useConductorStore()
  const sessionStore = useSessionStore(), snapshotStore = useSnapshotStore()
  const handlers = createGameplayMessageHandlers({
    interruptStore: useInterruptStore(), sessionStore, snapshotStore, timelineStore: useTimelineStore(), uiStore: useUiStore(),
    battleFxStore: useBattleFxStore(), battleReviewStore: useBattleReviewStore(), matchLifecycleStore: useMatchLifecycleStore(), stageQueue: conductor.queueApi,
  })
  const stage = recordingStage(conductor.land)
  conductor.attach(stage.hand)
  return { conductor, sessionStore, snapshotStore, handlers, ...stage }
}

/** 只比较会显示在台上的东西。 */
function visible(table: TableState) {
  const seats = Object.fromEntries(Object.values(table.seats).map(s => [s.id, {
    hand: s.hand, limit: s.handLimit, heal: s.heal, gem: s.gem, crystal: s.crystal, form: s.form, side: s.side, slot: s.slot,
    field: s.field.map(f => `${f.mode}:${f.effect}`).sort(),
  }]))
  const camps = Object.fromEntries(Object.entries(table.camps).map(([id, c]) => [id, { morale: c.morale, gem: c.gem, crystal: c.crystal, cups: c.cups }]))
  return { seats, camps, deck: table.deck }
}

beforeEach(() => {
  setActivePinia(createPinia())
  vi.useFakeTimers()
  vi.spyOn(console, 'log').mockImplementation(() => {})
})
afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks() })

describe.each(files)('整局回放 %s', file => {
  it('演完每条事件，台面数值与服务器一致，提示不会卡住', async () => {
    const { conductor, sessionStore, snapshotStore, handlers, calls } = wire()
    const errors = vi.spyOn(console, 'error').mockImplementation(() => {})
    const lines = load(file)
    const events = new Set<number>()
    let checks = 0, prompts = 0, last = 0, fresh = false
    for (const { t, msg } of lines) {
      if (msg.Cmd === 'RoomEvent') {
        const data = msg.Data as { action: string; player_id?: string; players?: never[] }
        if (data.player_id && data.action === 'assigned') sessionStore.myPlayerId = data.player_id
        if (data.players) sessionStore.updateRoomPlayers(data.players)
        continue
      }
      // 按录制时的间隔推进。服务器只在两次决策之间停顿；在停顿处、静场对齐之前检查台面，
      // 这样查的是差值算出来的数，而不是从快照抄来的。
      const gap = Math.min(t - last, 900)
      await vi.advanceTimersByTimeAsync(Math.min(gap, 110))
      if (gap > 120 && fresh && !conductor.isPlaying) {
        const expected = tableFrom(snapshotStore, seating(snapshotStore.players, sessionStore.roomPlayers.map(p => p.id), sessionStore.myPlayerId))
        if (Object.keys(expected.seats).length === 6) { expect(visible(conductor.table), `t=${t}`).toEqual(visible(expected)); checks++ }
        const interrupt = useInterruptStore()
        if (interrupt.currentPrompt) { prompts++; expect(interrupt.promptGated, `提示被卡住 t=${t}`).toBe(false) }
      }
      if (gap > 110) await vi.advanceTimersByTimeAsync(gap - 110)
      last = t
      if (msg.Cmd === 'SyncState') { handlers.handleSyncState(msg.Data); fresh = true }
      else if (msg.Cmd === 'RequireAction') handlers.handleRequireAction(msg.Data)
      else if (msg.Cmd === 'NotifyTimeline') {
        const payload = msg.Data as { is_replay?: boolean; events?: { event_id: number; deltas?: unknown[] }[] }
        // 快照落后于差值时没有可比的标准答案。
        if (payload.events?.some(e => e.deltas?.length)) fresh = false
        if (!payload.is_replay) for (const e of payload.events ?? []) events.add(e.event_id)
        handlers.handleNotifyTimeline(msg.Data)
      }
    }
    await vi.advanceTimersByTimeAsync(3000)
    expect(errors.mock.calls).toEqual([])
    expect([...events].filter(id => !conductor.hasCompletedEvent(id))).toEqual([])
    expect(checks).toBeGreaterThan(20)
    expect(prompts).toBeGreaterThan(0)
    const names = calls.map(([name]) => name)
    for (const expected of ['turn', 'strike', 'hit', 'damage', 'draw', 'stones', 'finale']) expect(names, expected).toContain(expected)
    expect(conductor.finished).toBe(true)
    expect(conductor.moments.length).toBeGreaterThan(0)
  }, 180000)
})
