import { defineStore } from 'pinia'
import { computed, reactive, ref, shallowReactive, shallowRef, watch } from 'vue'
import type { CombatVerdict } from '../../constants/combatVerdict'
import type { TabletopPublicCard } from '../../constants/tabletopPublicCards'
import type { GameplayStageQueue } from '../../network/gameplayMessageHandlers'
import type { TimelineEvent } from '../../network/protocol'
import type { Card } from '../../types/game'
import { useBattleRecordStore } from '../../stores/battleRecord.store'
import { usePresentationSettingsStore } from '../../stores/presentationSettings.store'
import { useSessionStore } from '../../stores/session.store'
import { useSnapshotStore } from '../../stores/snapshot.store'
import type { AtomicStep, TabletopAction } from '../../stores/stageQueue.store'
import { Director, type Item, type Stagehand } from './director'
import { MomentRecorder, type Moment } from './moments'
import { campOf, emptyTable, nextHidden, seating, tableFrom, type CampId, type TableState } from './table'

/** 同一批服务器消息常分几个包到，稍等一下凑齐，才知道这一击有多重、是不是爆牌。 */
const GATHER_MS = 40
/** 台上静下来这么久才让大家归位，免得两拍之间来回跑。 */
const SETTLE_MS = 420

/**
 * 彩窗圣殿的导演台：实现桥接层的演出队列接口，按顺序把每一步交给舞台演。
 * 界面读的数字全部来自 table，它只随演出推进，不会提前泄底。
 */
export const useConductorStore = defineStore('conductor', () => {
  const snapshot = useSnapshotStore()
  const session = useSessionStore()
  const settings = usePresentationSettingsStore()

  const table = reactive(emptyTable()) as TableState
  /** 我手里已经露面的牌，次序与服务器一致。 */
  const hand = shallowRef<Card[]>([])
  const isPlaying = ref(false)
  const queued = ref(0)
  const completed = shallowReactive(new Set<number>())
  const pending = new Set<number>()
  const responseRead = ref<'unbound' | 'reading' | 'ready'>('unbound')
  const winner = ref<CampId | null>(null)
  /** 终局演出已经演完，可以出结算。 */
  const finished = ref(false)
  const rushing = ref(false)
  const moments = shallowRef<Moment[]>([])

  let queue: Item[] = []
  let stagehand: Stagehand | null = null
  let director: Director | null = null
  let pumping = false
  let generation = 0
  let settleTimer: ReturnType<typeof setTimeout> | undefined
  let responsePlay: TabletopAction | undefined
  let current: Item | null = null
  /** 快照之后又来了新的差值：这时的快照是旧的，不能拿来对齐。 */
  let stale = false
  const verdicts = new Set<string>()
  /** 演过出手的攻击。同一次攻击命中后还可能再问一次（例如用不用治疗），不能重演。 */
  const struck = new Set<string>()
  const recorder = new MomentRecorder()

  const me = () => session.myPlayerId
  const order = () => session.roomPlayers.map(p => p.id)
  const homeCamp = computed<CampId>(() => campOf(snapshot.players[session.myPlayerId]?.camp ?? session.myCamp ?? 'Blue'))
  const sideOf = (camp: CampId) => (camp === homeCamp.value ? 'left' as const : 'right' as const)

  // ── 舞台的挂接 ─────────────────────────

  function attach(next: Stagehand) {
    stagehand = next
    director = new Director(table, next, { me, sideOf, onStand, onFinish: camp => { winner.value = camp } })
    align()
    void pump()
    return () => { if (stagehand === next) { stagehand = null; director = null; void drain() } }
  }

  /** 一张牌真正落到某人手里。轮到我时，把对应的那张牌亮出来。 */
  function land(id: string, change: number) {
    director?.land(id, change)
    if (id !== me()) return
    const mine = snapshot.players[id]?.hand ?? []
    if (change > 0) { const card = nextHidden(mine, hand.value); if (card) hand.value = [...hand.value, card] }
    else hand.value = hand.value.slice(0, Math.max(0, hand.value.length + change))
  }

  /** 我打出的那张立刻离手，不等服务器回声。 */
  function release(cardId: string) {
    hand.value = hand.value.filter(card => card.id !== cardId)
  }

  /** 与快照完全对齐。只在没有演出时调用，否则会泄底。 */
  function align() {
    const places = seating(snapshot.players, order(), me())
    const next = tableFrom(snapshot, places, table)
    if (director) director.adopt(next)
    else Object.assign(table, next)
    hand.value = [...(snapshot.players[me()]?.hand ?? [])]
  }

  /** 座次只改站位，不改手牌和士气，所以演出进行中也可以重排。 */
  function reseat() {
    if (!Object.keys(table.seats).length || !order().length) return
    const places = seating(snapshot.players, order(), me())
    let moved = false
    for (const seat of Object.values(table.seats)) {
      const place = places[seat.id]
      if (!place || (seat.side === place.side && seat.slot === place.slot)) continue
      seat.side = place.side
      seat.slot = place.slot
      moved = true
    }
    if (moved && stagehand && !isPlaying.value && !queue.length && !director?.standing) stagehand.sync(table)
  }

  // ── 队列 ───────────────────────────────

  function enqueue(...steps: AtomicStep[]) {
    for (const step of steps) queue.push({ kind: 'step', step })
    queued.value = queue.length
    void pump()
  }

  function attachEventBarrier(id: number, event?: TimelineEvent) {
    if (!Number.isSafeInteger(id) || id <= 0 || completed.has(id)) return
    pending.add(id)
    if (event?.deltas?.length) stale = true
    queue.push({ kind: 'event', id, event })
    queued.value = queue.length
    void pump()
  }

  function complete(id: number, silent = false) {
    pending.delete(id)
    useBattleRecordStore().finish(id, silent)
    completed.add(id)
  }

  const later = (ms: number) => new Promise<void>(done => setTimeout(done, ms))

  async function pump() {
    if (pumping || !queue.length) return
    if (!stagehand || !director) { void drain(); return }
    pumping = true
    isPlaying.value = true
    clearTimeout(settleTimer)
    const run = generation
    await later(GATHER_MS)
    while (run === generation && queue.length && stagehand && director) {
      const item = queue.shift()!
      current = item
      queued.value = queue.length
      try {
        recorder.see(item, table)
        if (item.kind === 'step' && item.step.type === 'tabletop-play' && item.step.action.responseLink) struck.add(item.step.action.responseLink)
        await director.play(item, queue)
      } catch (error) {
        // 一拍演砸了不能让整局停住：记下来，数值由快照对齐。
        console.error('[stage]', error)
      }
      if (run !== generation) return
      if (item.kind === 'event') complete(item.id)
      if (!queue.length && !director.standing) await later(0)
    }
    current = null
    if (run !== generation) return
    director?.drained()
    pumping = false
    isPlaying.value = false
    if (queue.length) { void pump(); return }
    settle()
  }

  /** 没有舞台（切到后台、还没挂载）时，直接结清。 */
  async function drain() {
    const rest = queue
    queue = []
    queued.value = 0
    for (const item of rest) if (item.kind === 'event') complete(item.id, true)
    stale = false
    align()
    if (responsePlay) responseRead.value = 'ready'
  }

  function settle() {
    clearTimeout(settleTimer)
    if (winner.value) { finished.value = true; moments.value = recorder.best(); return }
    settleTimer = setTimeout(() => {
      if (isPlaying.value || queue.length || !stagehand || director?.standing) return
      if (stagehand.busy) void stagehand.rest()
      if (!stale) align()
    }, SETTLE_MS / settings.speed)
  }

  // 静止时收到新快照（例如重连、测试改数）也要跟上；停在对峙里则等分出胜负。
  watch(() => snapshot.players, () => {
    stale = false
    // 快照是逐项写入的，等它写完再读。
    queueMicrotask(() => { if (!stale && !isPlaying.value && !queue.length && !director?.standing) align() })
  }, { flush: 'sync' })

  // 座次名单晚于第一份快照到达时，只重排站位。整表对齐会把还没演到的数值提前写上台面。
  watch(() => order().join(), () => { reseat() }, { flush: 'sync' })

  // ── 对峙与应对 ─────────────────────────

  function onStand(link: string) {
    if (responsePlay && (responsePlay.responseLink ?? '') === link) responseRead.value = 'ready'
  }

  function plays(item: Item | null, link?: string) {
    return item?.kind === 'step' && item.step.type === 'tabletop-play' && item.step.action.responseLink === link
  }

  function setResponsePlay(action?: TabletopAction) {
    responsePlay = action
    if (!action) { responseRead.value = 'unbound'; return }
    if (director?.standing && director.standing === action.responseLink) { responseRead.value = 'ready'; return }
    if (!stagehand) { responseRead.value = 'ready'; return }
    if (plays(current, action.responseLink)) { responseRead.value = 'reading'; return }
    if (struck.has(action.responseLink ?? '')) { responseRead.value = 'ready'; return }
    responseRead.value = 'reading'
    // 重连时只有局面没有动画：补演一次出手，停在同一格。
    if (!queue.some(item => plays(item, action.responseLink))) enqueue({ type: 'tabletop-play', action })
  }

  function updateCombatResult(link: string, _verdict: CombatVerdict) {
    // 同一次攻击的胜负只演一遍，后到的伤害数由事件带来。
    if (verdicts.has(link)) return true
    verdicts.add(link)
    return false
  }

  function updatePublicCards(cause: string, cards: TabletopPublicCard[]): 'merged' | 'current' | 'history' {
    let merged = false
    for (const item of queue) {
      if (item.kind !== 'step') continue
      const cast = item.step.type === 'skill-bubble' ? item.step : item.step.type === 'tabletop-play' ? item.step.action : undefined
      if (cast?.causeId === cause) { cast.publicCards = cards; merged = true }
    }
    if (merged) return 'merged'
    const live = current?.kind === 'step' && (current.step.type === 'skill-bubble' ? current.step.causeId : current.step.type === 'tabletop-play' ? current.step.action.causeId : undefined)
    return live === cause ? 'current' : 'history'
  }

  // ── 控制 ───────────────────────────────

  /** 按住空白处快进；松开恢复。 */
  function rush(on: boolean) {
    rushing.value = on
  }

  function reset() {
    generation++
    queue = []
    queued.value = 0
    pumping = false
    isPlaying.value = false
    current = null
    completed.clear()
    pending.clear()
    verdicts.clear()
    struck.clear()
    responsePlay = undefined
    responseRead.value = 'unbound'
    winner.value = null
    finished.value = false
    moments.value = []
    recorder.reset()
    director?.reset()
    clearTimeout(settleTimer)
    Object.assign(table, emptyTable())
    hand.value = []
  }

  /** 背压：积压越多演得越快，但不跳过关键的一击。 */
  const pace = computed(() => {
    const backlog = Math.max(0, queued.value - 24) / 40
    return settings.speed * (rushing.value ? 4 : 1) * (1 + Math.min(1.2, backlog))
  })

  const queueApi: GameplayStageQueue = {
    enqueue, reset, attachEventBarrier, flushStatic: () => void drain(), updatePublicCards, setResponsePlay, updateCombatResult,
    updateSkillForms: () => {}, setAttackModifiers: () => {},
    get responseRead() { return responseRead.value },
    get isPlaying() { return isPlaying.value },
    hasCompletedEvent: (id: number) => completed.has(id),
    hasPendingEvent: (id: number) => pending.has(id),
  }

  return {
    table, hand, isPlaying, queued, responseRead, winner, finished, rushing, moments, pace, homeCamp,
    attach, land, release, align, rush, reset, sideOf, drain, enqueue, attachEventBarrier,
    hasCompletedEvent: queueApi.hasCompletedEvent, hasPendingEvent: queueApi.hasPendingEvent,
    queueApi,
  }
})
