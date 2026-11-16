<script setup lang="ts">
import { stageScale, toStagePx } from '../composables/useStageScale'
/**
 * Battle "stage" drawn directly between player seats.
 *
 * Renders the state of useStageQueueStore (links, skill bubble, value chips, turn banner,
 * combat chain) on top of the board and runs the store clock via rAF.
 * Visual reference: public/mockups/battle-readability.html.
 */
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { COVER_MARKS, STATUS_MARKS, TOKEN_MARKS } from '../constants/battleMarks'
import { FORM_DISPLAY } from '../constants/forms'
import BattleMarkIcon from './marks/BattleMarkIcon.vue'
import TabletopPlayLayer from './TabletopPlayLayer.vue'
import BattleStrikePath from './BattleStrikePath.vue'
import { turnPaths } from '../stores/battleScenes'
import BattleSceneFrame from './BattleSceneFrame.vue'
import { useBattleRecordStore } from '../stores/battleRecord.store'
import { useSnapshotStore } from '../stores/snapshot.store'
import { useInterruptStore } from '../stores/interrupt.store'
import { useSessionStore } from '../stores/session.store'
import { usePresentationSettingsStore } from '../stores/presentationSettings.store'
import {
  useStageQueueStore,
  type LinkColor,
  type LinkState,
  type MarkKind,
  type ValueChipColor,
} from '../stores/stageQueue.store'

const props = defineProps<{
  rootEl: HTMLElement | null
}>()

const emit = defineEmits<{ reviewTurn: [turn: number] }>()
const record = useBattleRecordStore()
const store = useStageQueueStore()
const snapshotStore = useSnapshotStore()
const interruptStore = useInterruptStore()
const sessionStore = useSessionStore()
const presentationSettings = usePresentationSettingsStore()

/** The waiting-for id is empty for the player holding the prompt, so fall back to "me". */
function isAwaiting(playerId: string): boolean {
  const prompt = interruptStore.currentPrompt
  // A new action-hub prompt for the former defender is a new turn, not an old attack response.
  if (prompt?.presentation?.kind === 'action_hub') return false
  if (snapshotStore.currentPlayer === playerId && snapshotStore.turnStage === 'ActionExecution' && !snapshotStore.subflow && !snapshotStore.combatStage) return false
  if (interruptStore.waitingFor) return interruptStore.waitingFor === playerId
  return !!prompt && sessionStore.myPlayerId === playerId
}

/** Arc colour by card element, so the current strike reads as "雷 / 火 / 水…" at a glance. */
const ELEMENT_STROKE: Record<string, string> = {
  Fire: '#cf805d',
  Water: '#76a7b6',
  Wind: '#94b68c',
  Earth: '#bfa26c',
  Thunder: '#a99aba',
  Light: '#d0bc84',
  Dark: '#8e7b9e',
}

const LINK_COLORS: Record<LinkColor, string> = {
  attack: '#ce7963',
  magic: '#ab95bc',
  skill: 'var(--sc-gold)',
  heal: '#8eb692',
  grey: 'var(--sc-muted)',
}
const CHIP_ACCENT: Record<ValueChipColor, string> = {
  damage: 'var(--bt-danger)',
  heal: 'var(--bt-heal)',
  gain: 'var(--bt-heal)',
  neutral: 'var(--sc-brass)',
}

const MEASURE_INTERVAL_MS = 250

interface SeatBox {
  left: number
  top: number
  right: number
  bottom: number
  cx: number
  cy: number
  /** Seat sits on the left half of the board (faces right toward the centre). */
  leftSide: boolean
}

const size = ref({ width: 0, height: 0 })
const seats = ref<Record<string, SeatBox>>({})
const portraits = ref<Record<string, SeatBox>>({})
const personalStones = ref<Record<string, Point>>({})
const seatHands = ref<Record<string, Point>>({})
const liveField = computed(() => store.fieldScene || (record.restored ? record.pendingField : undefined))
const handAnchor = ref<Point | null>(null)
function actorBox(id: string) { return portraits.value[id] || seats.value[id] }
const playFocus = computed(() => ({
  x: size.value.width / 2,
  // Leave space for the dock from the start. Opening a prompt mid-flight must
  // not move the launch point of a spell already crossing the board.
  y: size.value.height * 0.40,
}))
/** Centre of a cover/token mark on a seat ("playerId|markKey"), so flying marks land on it. */
const markAnchors = ref<Record<string, Point>>({})
/** 中央公共牌堆计数器的中心：资源型动画（牌背飞入座位）的起点。 */
const deckAnchor = ref<Point | null>(null)
/** 阵营栏星石图标中心（"Red:gem" 等）：星石飞行的端点。 */
const campAnchors = ref<Record<string, Point>>({})

const moraleGroups = computed(() => ['Blue', 'Red'].flatMap(camp => {
  const changes = store.moraleChanges.filter(change => change.camp === camp)
  if (!changes.length) return []
  const point = campAnchors.value[camp + ':morale']
  const position = point ? { left: point.x + 'px', top: point.y + 'px' }
    : { left: camp === 'Blue' ? '25%' : '75%', top: '8%' }
  return [{ camp, changes, position }]
}))

function involvedPlayerIds(): string[] {
  const ids = new Set<string>()
  if (liveField.value?.fieldTarget) ids.add(liveField.value.fieldTarget)
  for (const cue of store.tabletopCues) {
    ids.add(cue.fromPlayerId)
    ids.add(cue.toPlayerId)
    for (const target of cue.targetIds || []) ids.add(target)
  }
  for (const id of selectedTargetIds.value) ids.add(id)
  for (const link of store.activeLinks.values()) {
    ids.add(link.fromPlayerId)
    ids.add(link.toPlayerId)
  }
  if (store.activeSkillBubble) {
    ids.add(store.activeSkillBubble.playerId)
    for (const id of store.activeSkillBubble.targetIds) ids.add(id)
  }
  for (const chip of store.valueChips) ids.add(chip.playerId)
  for (const change of store.statusChanges) {
    ids.add(change.playerId)
    if (change.fromPlayerId) ids.add(change.fromPlayerId)
  }
  for (const change of store.formChanges) ids.add(change.playerId)
  for (const flight of store.deckFlights) ids.add(flight.playerId)
  for (const flight of store.handFlights) {
    ids.add(flight.fromPlayerId)
    ids.add(flight.toPlayerId)
  }
  for (const flight of store.stoneFlights) ids.add(flight.playerId)
  ids.delete('')
  return [...ids]
}

/** 元素中心点：视觉坐标 → 相对根元素的舞台布局坐标。 */
function centerOf(r: DOMRect, originX: number, originY: number): Point {
  return { x: toStagePx(r.left - originX + r.width / 2), y: toStagePx(r.top - originY + r.height / 2) }
}

function stageBox(r: DOMRect, originX: number, originY: number, width: number): SeatBox {
  const left = toStagePx(r.left - originX), top = toStagePx(r.top - originY)
  const w = toStagePx(r.width), h = toStagePx(r.height)
  const cx = left + w / 2, cy = top + h / 2
  return { left, top, right: left + w, bottom: top + h, cx, cy, leftSide: cx < width / 2 }
}

// Keep launch/home coordinates fixed. Only effects attached to a character follow
// its moving illustration. Read after Vue paints its pose on the same stage clock.
function measurePortraits() {
  const root = props.rootEl
  const next: Record<string, SeatBox> = {}
  const attachedEffects = store.statusChanges.length || store.formChanges.length || store.valueChips.length || store.stoneFlights.length ||
    store.tabletopCues.some(cue => !cue.verdict && ['heal', 'hit', 'miss', 'light', 'shield', 'status', 'resource'].includes(cue.kind))
  if (root && (liveField.value || attachedEffects && store.tabletopCues.length)) {
    const rect = root.getBoundingClientRect()
    for (const face of root.querySelectorAll<HTMLElement>('[data-stage-portrait]')) {
      if (face.style.opacity && Number(face.style.opacity) <= .04) continue
      const r = face.getBoundingClientRect()
      if (r.width && r.height) next[face.dataset.stagePortrait!] = stageBox(r, rect.left + root.clientLeft, rect.top + root.clientTop, root.clientWidth)
    }
  }
  if (!sameSeats(portraits.value, next)) portraits.value = next
}

function measure() {
  const root = props.rootEl
  if (!root) {
    seats.value = {}
    portraits.value = {}
    personalStones.value = {}
    seatHands.value = {}
    handAnchor.value = null
    return
  }
  const rootRect = root.getBoundingClientRect()
  const originX = rootRect.left + root.clientLeft
  const originY = rootRect.top + root.clientTop
  const width = root.clientWidth
  const height = root.clientHeight
  if (size.value.width !== width || size.value.height !== height) size.value = { width, height }

  const hand = root.querySelector<HTMLElement>('[data-hand-anchor]')
  if (hand) {
    const point = centerOf(hand.getBoundingClientRect(), originX, originY)
    if (!handAnchor.value || Math.abs(handAnchor.value.x - point.x) > 0.5 || Math.abs(handAnchor.value.y - point.y) > 0.5) {
      handAnchor.value = point
    }
  } else handAnchor.value = null

  const next: Record<string, SeatBox> = {}
  const hands: Record<string, Point> = {}
  // Cache all six seats before a relay changes recipients. Measuring only the
  // currently involved seats unmounts the retained portrait for one render.
  for (const el of root.querySelectorAll<HTMLElement>('[data-player-anchor]')) {
    const id = el.dataset.playerAnchor
    if (!id || next[id]) continue
    next[id] = stageBox(el.getBoundingClientRect(), originX, originY, width)
    if (store.handFlights.length) {
      const count = el.querySelector<HTMLElement>('.player-overlay-stat--hand .seat-stat-icon')
      if (count) hands[id] = centerOf(count.getBoundingClientRect(), originX, originY)
    }
  }
  seatHands.value = hands
  if (!sameSeats(seats.value, next)) seats.value = next

  const nextCamp: Record<string, Point> = {}
  for (const el of root.querySelectorAll<HTMLElement>('[data-camp-anchor]')) {
    const icon = el.querySelector<SVGElement>('.camp-icon') ?? el
    const r = icon.getBoundingClientRect()
    const key = el.dataset.campAnchor || ''
    const point = centerOf(r, originX, originY)
    if (key.endsWith(':morale')) point.y = toStagePx(r.bottom - originY) + 6
    nextCamp[key] = point
  }
  const prevCamp = campAnchors.value
  if (
    Object.keys(nextCamp).length !== Object.keys(prevCamp).length ||
    Object.entries(nextCamp).some(([k, p]) => !prevCamp[k] || Math.abs(prevCamp[k]!.x - p.x) > 0.5 || Math.abs(prevCamp[k]!.y - p.y) > 0.5)
  ) {
    campAnchors.value = nextCamp
  }

  const deckEl = root.querySelector<HTMLElement>('[data-deck-anchor]')
  if (deckEl) {
    const r = deckEl.getBoundingClientRect()
    const point = centerOf(r, originX, originY)
    if (!deckAnchor.value || Math.abs(deckAnchor.value.x - point.x) > 0.5 || Math.abs(deckAnchor.value.y - point.y) > 0.5) {
      deckAnchor.value = point
    }
  }

  const anchors: Record<string, Point> = {}
  const stones: Record<string, Point> = {}
  for (const flight of store.stoneFlights) {
    const seat = root.querySelector<HTMLElement>(`[data-player-anchor="${CSS.escape(flight.playerId)}"]`)
    const icon = seat?.querySelector<HTMLElement>(`.seat-chip-${flight.stone}-mark`)
    if (icon) stones[`${flight.playerId}|${flight.stone}`] = centerOf(icon.getBoundingClientRect(), originX, originY)
  }
  personalStones.value = stones
  const marks = [...store.statusChanges, ...store.deckFlights.map(f => ({playerId: f.playerId, statusKey: f.coverKey, markKind: 'cover'}))]
  for (const change of marks) {
    const seat = root.querySelector<HTMLElement>(`[data-player-anchor="${CSS.escape(change.playerId)}"]`)
    const key = CSS.escape(change.statusKey)
    const mark = seat?.querySelector<HTMLElement>(change.markKind === 'status'
      ? `.player-anchor-status-icon--${key}` : `[data-mark-key="${key}"] .seat-mark-icon`)
    if (!mark) continue
    const r = mark.getBoundingClientRect()
    anchors[`${change.playerId}|${change.statusKey}`] = centerOf(r, originX, originY)
  }
  const prev = markAnchors.value
  const changed =
    Object.keys(anchors).length !== Object.keys(prev).length ||
    Object.entries(anchors).some(([k, p]) => !prev[k] || Math.abs(prev[k]!.x - p.x) > 0.5 || Math.abs(prev[k]!.y - p.y) > 0.5)
  if (changed) markAnchors.value = anchors
}

function sameSeats(a: Record<string, SeatBox>, b: Record<string, SeatBox>): boolean {
  const ak = Object.keys(a)
  if (ak.length !== Object.keys(b).length) return false
  return ak.every((k) => {
    const x = a[k]
    const y = b[k]
    return !!y && Math.abs(x!.left - y.left) < 0.5 && Math.abs(x!.top - y.top) < 0.5 && Math.abs(x!.right - y.right) < 0.5 && Math.abs(x!.bottom - y.bottom) < 0.5
  })
}

interface Point {
  x: number
  y: number
}

/** Seat edge facing the board centre; dominant axis decides side vs top/bottom edge. */
function anchorPoint(box: SeatBox): Point {
  const { width, height } = size.value
  const dx = width / 2 - box.cx
  const dy = height / 2 - box.cy
  if (Math.abs(dx) / Math.max(width, 1) >= Math.abs(dy) / Math.max(height, 1)) {
    return { x: dx > 0 ? box.right : box.left, y: box.cy }
  }
  return { x: box.cx, y: dy > 0 ? box.bottom : box.top }
}

/** Newest link that is not part of the "上一手" layer. */
const currentLinkId = computed(() => {
  let latest: LinkState | null = null
  for (const link of store.activeLinks.values()) {
    if (link.previous) continue
    if (!latest || link.createdAt >= latest.createdAt) latest = link
  }
  return latest?.id ?? ''
})

/** A short inward pointer names the current decision without drawing a line across six seats. */
const selectedTargetIds = computed(() => [...new Set([
  interruptStore.selectedActionTarget,
  interruptStore.promptCounterTarget,
  ...interruptStore.skillTargetIds,
  ...interruptStore.selectedTargets,
].filter(Boolean))])

const targetPointers = computed(() => {
  const selected = selectedTargetIds.value
  const pending = currentLinkId.value ? store.activeLinks.get(currentLinkId.value) : null
  const ids = selected.length ? selected : pending && !pending.end && isAwaiting(pending.toPlayerId) ? [pending.toPlayerId] : []
  return ids.flatMap((id) => {
    const box = seats.value[id]
    if (!box) return []
    const x = box.leftSide ? box.right + 7 : box.left - 7
    const direction = box.leftSide ? 1 : -1
    const startX = x + direction * 62
    const y = box.cy
    return [{
      id,
      path: `M ${startX} ${y - 16} Q ${x + direction * 28} ${y - 23} ${x} ${y}`,
      labelX: startX + direction * 5,
      labelY: y - 18,
      anchor: box.leftSide ? 'start' : 'end',
      label: selected.length ? '待确认目标' : '等待响应',
    }]
  })
})

const linkElements = computed(() => new Map(store.stageRows.flatMap(row =>
  row.chain?.card?.element ? [[row.chain.linkId, row.chain.card.element] as const] : [])))

/** Only the live response keeps a seat outline after the one-shot play finishes. */
const responseSeats = computed(() => {
  const link = store.activeLinks.get(currentLinkId.value)
  if (!link || link.end || !isAwaiting(link.toPlayerId)) return []
  const element = link.element || linkElements.value.get(link.id)
  const accent = (element && ELEMENT_STROKE[element]) || LINK_COLORS[link.color]
  return [link.fromPlayerId, link.toPlayerId].flatMap((id, index) => {
    const box = seats.value[id]
    if (!box) return []
    return [{
      id: index === 0 ? 'source' : 'target',
      style: {
        left: `${box.left - 3}px`, top: `${box.top - 3}px`,
        width: `${box.right - box.left + 6}px`, height: `${box.bottom - box.top + 6}px`,
        '--fly-color': accent,
      },
    }]
  })
})

const FORM_ACCENT = '#ffb15c'

/**
 * Mark changes (status / cover card / token): fly from the caster along a short arc and land on
 * the target's lower edge; removals fade out in place. Tokens also show "+N" / "-N".
 */
const statusViews = computed(() => {
  const views: {
    id: number
    key: string
    kind: MarkKind
    added: boolean
    amount: string
    label: string
    style: Record<string, string>
  }[] = []
  const perPlayer = new Map<string, number>()
  for (const change of store.statusChanges) {
    const box = actorBox(change.playerId)
    if (!box) continue
    const index = perPlayer.get(change.playerId) ?? 0
    perPlayer.set(change.playerId, index + 1)
    const portrait = portraits.value[change.playerId]
    const end = (!portrait && markAnchors.value[`${change.playerId}|${change.statusKey}`]) || { x: box.left + 22 + index * 30, y: box.bottom - 22 }
    const source = change.fromPlayerId ? actorBox(change.fromPlayerId) : undefined
    const start = source ? { x: source.cx, y: source.cy } : { x: end.x, y: end.y - 40 }
    const lift = source ? Math.max(50, Math.abs(end.x - start.x) * 0.25) : 0
    const c = { x: (start.x + end.x) / 2, y: Math.min(start.y, end.y) - lift }
    const amount = change.amount ? (change.amount > 0 ? `+${change.amount}` : `${change.amount}`) : ''
    views.push({
      id: change.id,
      key: change.statusKey,
      kind: change.markKind,
      label: (change.markKind === 'token' ? TOKEN_MARKS : change.markKind === 'cover' ? COVER_MARKS : STATUS_MARKS)[change.statusKey]?.label || '',
      added: change.added,
      amount,
      style: {
        '--stage-motion-scale': String(change.motionScale ?? 1),
        offsetPath: `path('M${start.x.toFixed(1)},${start.y.toFixed(1)} Q${c.x.toFixed(1)},${c.y.toFixed(1)} ${end.x.toFixed(1)},${end.y.toFixed(1)}')`,
        '--status-fly': source ? `${.22 * (change.motionScale ?? 1)}s` : '0s',
      },
    })
  }
  return views
})

// Portraits own the rim. The queued event only positions the form announcement.
const formViews = computed(() => {
  const views = []
  for (const change of store.formChanges) {
    const box = actorBox(change.playerId)
    if (!box) continue
    const accent = FORM_DISPLAY[change.form || change.previousForm || '']?.accent || FORM_ACCENT
    const bannerStyle: Record<string, string> = { top: `${box.cy - 16}px`, '--form-accent': accent, '--stage-motion-scale': String(change.motionScale ?? 1) }
    if (portraits.value[change.playerId]) {
      bannerStyle.left = `${box.cx}px`
      bannerStyle.top = `${box.bottom - 28}px`
      bannerStyle.translate = '-50% 0'
    } else if (box.leftSide) bannerStyle.left = `${box.right + 14}px`
    else bannerStyle.right = `${size.value.width - box.left + 14}px`
    const leaving = !change.form
    views.push({ id: change.id, label: leaving ? `脱离${change.label}` : change.label, leaving, bannerStyle })
  }
  return views
})

/**
 * 模板 4 资源型：牌背从中央牌堆沿弧线依次飞入座位（茧、充能等盖牌放置），落点为该座位的盖牌徽章。
 */
const deckFlightViews = computed(() => {
  const views: { id: string; coverKey: string; style: Record<string, string> }[] = []
  const from = deckAnchor.value
  if (!from) return views
  for (const flight of store.deckFlights) {
    const box = seats.value[flight.playerId]
    if (!box) continue
    const end = markAnchors.value[`${flight.playerId}|${flight.coverKey}`] ?? { x: box.cx, y: box.bottom - 22 }
    const lift = Math.max(70, Math.abs(end.x - from.x) * 0.18)
    for (let i = 0; i < flight.count; i++) {
      // 每张牌落点稍错开，像一叠牌依次落下。
      const to = { x: end.x + (i - (flight.count - 1) / 2) * 6, y: end.y }
      const c = { x: (from.x + to.x) / 2, y: Math.min(from.y, to.y) + lift }
      views.push({
        id: `${flight.id}-${i}`,
        coverKey: flight.coverKey,
        style: {
          '--stage-motion-scale': String(flight.motionScale ?? 1),
          offsetPath: `path('M${from.x.toFixed(1)},${from.y.toFixed(1)} Q${c.x.toFixed(1)},${c.y.toFixed(1)} ${to.x.toFixed(1)},${to.y.toFixed(1)}')`,
          animationDelay: `${(i * .045 * (flight.motionScale ?? 1)).toFixed(3)}s`,
        },
      })
    }
  }
  return views
})

/**
 * 手牌流动：牌背从交出方座位沿弧线飞到接收方座位（天使祝福交牌、水之神力给牌）。
 * 一端为空时用牌堆位置：弃牌 = 座位 → 牌堆方向后淡出，替他人摸牌 = 牌堆 → 座位。
 */
const handFlightViews = computed(() => {
  const views: { id: string; style: Record<string, string> }[] = []
  const pointOf = (playerId: string): Point | null => {
    if (!playerId) return deckAnchor.value
    if (playerId === sessionStore.myPlayerId && handAnchor.value) return handAnchor.value
    if (seatHands.value[playerId]) return seatHands.value[playerId]!
    const box = seats.value[playerId]
    return box ? { x: box.cx, y: box.cy } : null
  }
  for (const flight of store.handFlights) {
    const from = flight.fromField ? playFocus.value : pointOf(flight.fromPlayerId)
    const to = pointOf(flight.toPlayerId)
    if (!from || !to) continue
    // 同侧（同一列座位）之间的弧线向棋盘中央鼓出，避免贴着座位边飞
    const sameColumn = Math.abs(to.x - from.x) < 40
    const lift = Math.max(70, Math.abs(to.x - from.x) * 0.2)
    for (let i = 0; i < flight.count; i++) {
      const end = { x: to.x + (i - (flight.count - 1) / 2) * 8, y: to.y }
      const c = sameColumn
        ? { x: from.x + (from.x < size.value.width / 2 ? 120 : -120), y: (from.y + end.y) / 2 }
        : { x: (from.x + end.x) / 2, y: Math.min(from.y, end.y) - lift }
      views.push({
        id: `${flight.id}-${i}`,
        style: {
          '--stage-motion-scale': String(flight.motionScale ?? 1),
          offsetPath: `path('M${from.x.toFixed(1)},${from.y.toFixed(1)} Q${c.x.toFixed(1)},${c.y.toFixed(1)} ${end.x.toFixed(1)},${end.y.toFixed(1)}')`,
          animationDelay: `${(i * .045 * (flight.motionScale ?? 1)).toFixed(3)}s`,
        },
      })
    }
  }
  return views
})

/** 模板 4 资源型：宝石 / 水晶在座位与阵营栏之间沿弧线飞行，多颗依次错开。 */
const stoneFlightViews = computed(() => {
  const views: { id: string; stone: 'gem' | 'crystal'; style: Record<string, string> }[] = []
  for (const flight of store.stoneFlights) {
    const box = seats.value[flight.playerId]
    const campPoint = campAnchors.value[`${flight.camp}:${flight.stone}`]
    if (!box || !campPoint) continue
    const origin = actorBox(flight.playerId) || box
    const seat = flight.toCamp ? { x: origin.cx, y: origin.cy } : personalStones.value[`${flight.playerId}|${flight.stone}`] || { x: box.cx, y: box.top + 24 }
    const [from, to] = flight.toCamp ? [seat, campPoint] : [campPoint, seat]
    const lift = Math.max(60, Math.abs(to.x - from.x) * 0.2)
    for (let i = 0; i < flight.count; i++) {
      const c = { x: (from.x + to.x) / 2, y: Math.max(from.y, to.y) + lift * (flight.toCamp ? 0.6 : 1) }
      views.push({
        id: `${flight.id}-${i}`,
        stone: flight.stone,
        style: {
          '--stage-motion-scale': String(flight.motionScale ?? 1),
          offsetPath: `path('M${from.x.toFixed(1)},${from.y.toFixed(1)} Q${c.x.toFixed(1)},${c.y.toFixed(1)} ${to.x.toFixed(1)},${to.y.toFixed(1)}')`,
          animationDelay: `${(i * .045 * (flight.motionScale ?? 1)).toFixed(3)}s`,
        },
      })
    }
  }
  return views
})

interface ChipView {
  id: number
  text: string
  style: Record<string, string>
}

interface ImpactView {
  id: number
  /** Sign stripped: rendered as a separate glyph so the digits stay large. */
  sign: string
  amount: string
  heal: boolean
  /** Number position: centre of the target seat, stacked upward for repeated hits. */
  numberStyle: Record<string, string>
  /** Full seat rectangle for the impact flash. */
  flashStyle: Record<string, string>
  sparks: { id: number; style: Record<string, string> }[]
}

/** Element colour of the newest link landing on this player, so the impact glows like the strike. */
function impactColor(playerId: string, heal: boolean): string {
  if (heal) return 'var(--bt-heal)'
  let latest: LinkState | null = null
  for (const link of store.activeLinks.values()) {
    if (link.toPlayerId !== playerId) continue
    if (!latest || link.createdAt >= latest.createdAt) latest = link
  }
  const element = latest?.element || (latest ? linkElements.value.get(latest.id) : undefined)
  return (element && ELEMENT_STROKE[element]) || 'var(--bt-danger)'
}

const SPARK_COUNT = 8

/** Damage / heal become large impact numbers on the seat; other chips stay small badges. */
const chipLayers = computed(() => {
  const perPlayer = new Map<string, number>()
  const chips: ChipView[] = []
  const impacts: ImpactView[] = []
  for (const chip of store.valueChips) {
    const box = actorBox(chip.playerId)
    if (!box) continue
    const index = perPlayer.get(chip.playerId) ?? 0
    perPlayer.set(chip.playerId, index + 1)
    const isImpact = chip.color === 'damage' || chip.color === 'heal'
    if (!isImpact) {
      const anchor = anchorPoint(box)
      const x = portraits.value[chip.playerId] ? box.cx : anchor.x + (box.leftSide ? 36 : -36)
      const y = box.cy - 18 - index * 34
      chips.push({ id: chip.id, text: chip.text, style: { left: `${x}px`, top: `${y}px`, '--chip-accent': CHIP_ACCENT[chip.color], '--stage-motion-scale': String(chip.motionScale ?? 1) } })
      continue
    }
    const heal = chip.color === 'heal'
    const match = chip.text.match(/^([+-]?)(.*)$/)
    const color = impactColor(chip.playerId, heal)
    const sparks = heal
      ? []
      : Array.from({ length: SPARK_COUNT }, (_, i) => {
          const angle = (i / SPARK_COUNT) * Math.PI * 2 + (chip.id % 7) * 0.3
          const dist = 46 + ((chip.id + i * 13) % 5) * 9
          return {
            id: i,
            style: {
              '--spark-x': `${(Math.cos(angle) * dist).toFixed(1)}px`,
              '--spark-y': `${(Math.sin(angle) * dist).toFixed(1)}px`,
              '--spark-rot': `${((angle * 180) / Math.PI).toFixed(0)}deg`,
            },
          }
        })
    impacts.push({
      id: chip.id,
      sign: match?.[1] || '',
      amount: match?.[2] || chip.text,
      heal,
      numberStyle: {
        '--stage-motion-scale': String(chip.motionScale ?? 1),
        left: `${box.cx}px`,
        top: `${box.cy - index * 44}px`,
        '--impact-color': color,
      },
      flashStyle: {
        '--stage-motion-scale': String(chip.motionScale ?? 1),
        left: `${box.left}px`,
        top: `${box.top}px`,
        width: `${box.right - box.left}px`,
        height: `${box.bottom - box.top}px`,
        '--impact-color': color,
      },
      sparks,
    })
  }
  return { chips, impacts }
})

// Carry the last painted geometry into the shelf. Only the static frame moves;
// no second projectile, impact or sound is created during this handoff.
const lastPose = new Map<string,Map<string,DOMRect>>()
function capturePose() {
  const root = props.rootEl
  if (!root || !(store.tabletopCues.length || liveField.value)) return
  for (const cue of root.querySelectorAll<HTMLElement>('[data-battle-scene]')) {
    const id=cue.dataset.battleScene
    if (!id) continue
    if (cue.dataset.actorOnRight !== undefined) record.actorOnRight.set(id,cue.dataset.actorOnRight === 'true')
    const parts = new Map<string,DOMRect>()
    for (const el of cue.querySelectorAll<HTMLElement>('[data-stage-portrait], [data-public-card-key]')) {
      const key=el.dataset.stagePortrait || el.dataset.publicCardKey
      if (key) parts.set(key,el.getBoundingClientRect())
    }
    if (parts.size) lastPose.set(id,parts)
  }
  while (lastPose.size > 8) lastPose.delete(lastPose.keys().next().value!)
}
const currentStrike = computed(() => store.tabletopCues.find(cue =>
  (cue.kind === 'attack' || cue.kind === 'counter') && cue.responseLink))
watch(() => currentStrike.value?.id, () => {
  const cue = currentStrike.value
  if (!cue?.responseLink) return
  if (cue.kind === 'counter' && cue.continuationLink) record.retirePreceding(cue.continuationLink, 'counter')
  record.showStrike(cue.responseLink, cue.publicCards || [])
})
watch(() => store.tabletopCues.find(c => c.kind === 'missile' && c.continuationLink && c.startedAt <= store.clockAt)?.id, id => {
  const cue = store.tabletopCues.find(c => c.id === id)
  if (cue?.continuationLink) record.retirePreceding(cue.continuationLink, 'missile')
})
// The live pair already occupies the table. Only the completed prefix goes upstairs.
const livePair = computed(() => {
  const cue = currentStrike.value || store.tabletopCues.find(c => c.defenseOf || c.verdictLink)
  const id = cue?.responseLink || cue?.defenseOf?.linkId || cue?.verdictLink
  return id ? record.shownScenes.find(scene => scene.strike && scene.id === id) : undefined
})
const shelfPaths = computed(() => turnPaths(record.shownScenes.filter(scene => scene.id !== livePair.value?.id)))
const retiredStrike = computed(() => {
  const prior = livePair.value?.follows
  return prior && shelfPaths.value.some(path => path[path.length - 1]?.id === prior) ? prior : undefined
})
const turnShelf = computed(() => shelfPaths.value.some(path => path[0]?.strike) ||
  new Set(shelfPaths.value.flat().map(scene => scene.action).filter(Boolean)).size > 1)
const shelfScroll = ref<HTMLElement>()
// Paint the retiring pieces above the scroll viewport until they reach their thumbnails.
const handoffs = new Set<Animation>()
function liftToShelf(target: HTMLElement, from: DOMRect, overlay: HTMLElement) {
  const art = target.querySelector('img')
  const to = target.getBoundingClientRect()
  if (!art || !from.width || !to.width || !to.height) return
  const image = art.cloneNode(false) as HTMLImageElement
  image.alt = ''
  image.className = 'strike-handoff'
  image.setAttribute('aria-hidden', 'true')
  const root = overlay.getBoundingClientRect()
  Object.assign(image.style, {
    position: 'absolute', pointerEvents: 'none', zIndex: '6', borderRadius: '4px',
    left: toStagePx(to.left - root.left) + 'px', top: toStagePx(to.top - root.top) + 'px',
    width: toStagePx(to.width) + 'px', height: toStagePx(to.height) + 'px',
    objectFit: 'cover', objectPosition: getComputedStyle(art).objectPosition, transformOrigin: 'top left',
  })
  overlay.appendChild(image)
  target.style.opacity = '0'
  const animation = image.animate([
    { transform: `translate(${toStagePx(from.left - to.left)}px,${toStagePx(from.top - to.top)}px) scale(${from.width / to.width},${from.height / to.height})` },
    { transform: 'none' },
  ], { duration: 250 * store.activeMotionScale, easing: 'cubic-bezier(.2,.75,.24,1)' })
  handoffs.add(animation)
  const cleanup = () => { image.remove(); target.style.removeProperty('opacity'); handoffs.delete(animation) }
  animation.onfinish = animation.oncancel = cleanup
}
watch(() => currentStrike.value?.id, () => {
  const cue = currentStrike.value
  const id = cue?.continuationLink
  const rail = shelfScroll.value
  const overlay = rail?.closest<HTMLElement>('.stage-overlay')
  const poses = id && lastPose.get(id)
  if (!cue || !poses || !rail || !overlay?.animate || presentationSettings.effectiveReducedMotion || record.restored) return
  const play = Array.from(rail.querySelectorAll<HTMLElement>('[data-play]')).find(el => el.dataset.play === id)
  if (!play) return
  const actor = play.previousElementSibling
  if (actor instanceof HTMLElement && actor.dataset.scenePerson && ![cue.fromPlayerId, cue.toPlayerId].includes(actor.dataset.scenePerson)) {
    const from = poses.get(actor.dataset.scenePerson)
    if (from) liftToShelf(actor, from, overlay)
  }
  for (const print of play.querySelectorAll<HTMLElement>('[data-print]')) {
    const from = poses.get(print.dataset.print!)
    if (from) liftToShelf(print, from, overlay)
  }
}, { flush: 'post' })
watch(() => [record.shownTurn, record.shownScenes[record.shownScenes.length - 1]?.id, turnShelf.value], () => {
  if (shelfScroll.value) shelfScroll.value.scrollTop = shelfScroll.value.scrollHeight
}, { flush: 'post' })
watch(()=>record.latest?.id === liveField.value?.id ? undefined : record.latest?.id, id=>{
  const shelf=props.rootEl?.querySelector<HTMLElement>('.scene-shelf')
  const poses=id && lastPose.get(id)
  if (!poses || !shelf || record.restored || presentationSettings.effectiveReducedMotion || !shelf.animate) return
  shelf.classList.add('scene-shelf--measured')
  const scale=stageScale.value || 1
  const duration=250 * store.activeMotionScale
  for (const el of shelf.querySelectorAll<HTMLElement>('[data-scene-person],[data-print]')) {
    const from=poses.get(el.dataset.scenePerson || el.dataset.print || '')
    if (!from) continue
    const to=el.getBoundingClientRect()
    if (!to.width || !to.height) continue
    const dx=(from.left+from.width/2-to.left-to.width/2)/scale, dy=(from.top+from.height/2-to.top-to.height/2)/scale
    el.animate([{transform:`translate(${dx}px,${dy}px) scale(${from.width/to.width},${from.height/to.height})`},{transform:'none'}],
      {duration,easing:'cubic-bezier(.2,.75,.24,1)'})
  }
}, {flush:'post'})
let capturedField = ''
let capturedCue = 0
let rafId = 0
let lastMeasure = 0
let observer: ResizeObserver | null = null

function frame(timestamp: number) {
  store.recoverDroppedFrame(timestamp)
  // Capture before tick removes a cue, even when a slow frame skips over its expiry.
  const expiring = store.tabletopCues.find(cue => timestamp >= cue.expiresAt - 35)
  if (expiring && expiring.id !== capturedCue) {
    capturePose()
    capturedCue = expiring.id
  }
  if (liveField.value?.settled && !record.restored && capturedField !== liveField.value.id) {
    capturePose()
    capturedField = liveField.value.id
  }
  store.tick(timestamp)
  if (liveField.value || store.tabletopCues.length || Object.keys(portraits.value).length) nextTick(measurePortraits)
  // Seats can shift without a root resize (layout changes, hover scale); re-measure periodically
  // while there is something anchored to them.
  if (timestamp - lastMeasure >= MEASURE_INTERVAL_MS) {
    lastMeasure = timestamp
    if (
      store.activeLinks.size > 0 ||
      store.tabletopCues.length > 0 ||
      store.activeSkillBubble ||
      store.valueChips.length > 0 ||
      store.statusChanges.length > 0
    )
      measure()
  }
  rafId = requestAnimationFrame(frame)
}

function observe(root: HTMLElement | null) {
  observer?.disconnect()
  observer = null
  if (root && typeof ResizeObserver !== 'undefined') {
    observer = new ResizeObserver(() => measure())
    observer.observe(root)
  }
  measure()
}

watch(() => props.rootEl, (root) => observe(root))
watch(
  () => [involvedPlayerIds().join('|'), ...[store.statusChanges, store.deckFlights, store.handFlights, store.stoneFlights].map(list => list.map(c => c.id).join(','))].join('#'),
  () => measure(),
  { flush: 'post' },
)

// 后台标签页 rAF 暂停、消息照常入队；切回来只播最近一个动作，之前的直接结算进"上一手"/历史。
function onVisibilityChange() {
  if (document.visibilityState === 'visible') store.fastForward()
  else store.flushStatic()
}

onMounted(() => {
  observe(props.rootEl)
  window.addEventListener('resize', measure)
  document.addEventListener('visibilitychange', onVisibilityChange)
  rafId = requestAnimationFrame(frame)
})

onBeforeUnmount(() => {
  document.removeEventListener('visibilitychange', onVisibilityChange)
  for (const animation of handoffs) animation.cancel()
  cancelAnimationFrame(rafId)
  observer?.disconnect()
  observer = null
  window.removeEventListener('resize', measure)
})
</script>

<template>
  <div
    class="stage-overlay"
    :class="{ 'stage-overlay--reduced': presentationSettings.effectiveReducedMotion }"
    :style="{ '--stage-motion-scale': store.activeMotionScale }"
    data-testid="stage-overlay"
  >
    <div v-if="turnShelf" class="turn-shelf" data-testid="completed-scene">
      <button class="turn-shelf-heading" :aria-label="'查看第 ' + record.shownTurn + ' 回合'" @click="emit('reviewTurn', record.shownTurn)">第 {{ record.shownTurn }} 回合记录</button>
      <div ref="shelfScroll" class="turn-shelf-scroll">
        <template v-for="path in shelfPaths" :key="path[0]!.id">
          <BattleStrikePath v-if="path[0]!.strike" shelf :scenes="path"
            :continuing-actor="livePair?.follows === path[path.length - 1]!.id ? livePair.actor : undefined" />
          <BattleSceneFrame v-else-if="path[0]!.id !== liveField?.id" :scene="path[0]!" @review-turn="emit('reviewTurn', $event)" />
        </template>
      </div>
    </div>
    <div v-else-if="record.latest && record.latest.id !== liveField?.id && record.latest.id !== livePair?.id" :key="record.latest.id" class="scene-shelf" data-testid="completed-scene"
      :class="{'scene-shelf--static':record.restored}" :style="{ '--scene-rise': (playFocus.y - 99) + 'px' }">
      <BattleSceneFrame latest :scene="record.latest" :previous-turn="snapshotStore.turnNumber > 1 ? snapshotStore.turnNumber - 1 : undefined" @review-turn="emit('reviewTurn', $event)" :reverse="(seats[record.latest.actor]?.cx || 0) > playFocus.x" />
    </div>
    <div v-if="liveField" class="field-stage" :key="liveField.id" data-testid="field-stage" :data-battle-scene="liveField.id"
      :data-actor-on-right="(seats[liveField.actor]?.cx || 0) > playFocus.x" :style="{ left: playFocus.x + 'px', top: playFocus.y + 'px' }">
      <BattleSceneFrame live :reduced="presentationSettings.effectiveReducedMotion" :scene="liveField" :reverse="(seats[liveField.actor]?.cx || 0) > playFocus.x" />
    </div>
    <TabletopPlayLayer :retired-strike="retiredStrike" :seats="seats" :portraits="portraits" :hand="handAnchor" :focus="playFocus" />
    <svg v-if="targetPointers.length" class="stage-target-pointers" :data-waiting="selectedTargetIds.length === 0" :width="size.width" :height="size.height" aria-hidden="true" data-testid="stage-target-pointers">
      <defs><marker id="stage-decision-arrow" viewBox="0 0 8 8" refX="6" refY="4" markerWidth="6" markerHeight="6" orient="auto"><path d="M0 0L8 4L0 8Z" fill="currentColor" /></marker></defs>
      <g v-for="pointer in targetPointers" :key="pointer.id">
        <path :d="pointer.path" fill="none" stroke="currentColor" stroke-width="2" marker-end="url(#stage-decision-arrow)" />
        <text :x="pointer.labelX" :y="pointer.labelY" :text-anchor="pointer.anchor">{{ pointer.label }}</text>
      </g>
    </svg>
    <div
      v-for="seat in responseSeats"
      :key="seat.id"
      :class="seat.id === 'source' ? 'stage-source' : 'stage-reticle'"
      :style="seat.style"
    />

    <div
      v-for="status in statusViews"
      :key="`status-${status.id}`"
      class="stage-status"
      :class="status.added ? 'stage-status--added' : 'stage-status--removed'"
      :style="status.style"
      data-testid="stage-status-fly"
    >
      <span class="stage-status__icon" :class="`stage-status__icon--${status.kind}`">
        <BattleMarkIcon :kind="status.kind" :mark-key="status.key" />
      </span>
      <span v-if="status.label" class="stage-status__amount">{{ status.label }}{{ status.amount || (status.added ? '' : '移除') }}</span>
    </div>

    <template v-for="form in formViews" :key="`form-${form.id}`">
      <div class="stage-form-banner" :class="{ 'stage-form-banner--leaving': form.leaving }" :style="form.bannerStyle" data-testid="stage-form-banner">
        <span class="stage-form-banner__text">{{ form.label }}</span>
      </div>
    </template>

    <div
      v-for="card in deckFlightViews"
      :key="`deck-${card.id}`"
      class="stage-deck-card"
      :style="card.style"
      data-testid="stage-deck-card"
    >
      <BattleMarkIcon kind="cover" :mark-key="card.coverKey" />
    </div>

    <div
      v-for="card in handFlightViews"
      :key="`hand-${card.id}`"
      class="stage-hand-card"
      :style="card.style"
      data-testid="stage-hand-flight"
    />

    <div
      v-for="stone in stoneFlightViews"
      :key="`stone-${stone.id}`"
      class="stage-stone"
      :class="`stage-stone--${stone.stone}`"
      :style="stone.style"
      data-testid="stage-stone-flight"
    >
      <svg viewBox="0 0 16 16" aria-hidden="true"><use :href="stone.stone === 'gem' ? '#bt-hud-icon-gem' : '#bt-hud-icon-crystal'" /></svg>
    </div>

    <div v-for="chip in chipLayers.chips" :key="chip.id" class="stage-chip" :style="chip.style">{{ chip.text }}</div>

    <template v-for="impact in chipLayers.impacts" :key="`impact-${impact.id}`">
      <div class="stage-impact-flash" :class="{ 'stage-impact-flash--heal': impact.heal }" :style="impact.flashStyle" />
      <div
        class="stage-impact"
        :class="{ 'stage-impact--heal': impact.heal }"
        :style="impact.numberStyle"
        data-testid="stage-impact"
      >
        <span class="stage-impact__halo" />
        <span class="stage-impact__ring" />
        <span v-for="spark in impact.sparks" :key="spark.id" class="stage-impact__spark" :style="spark.style" />
        <span class="stage-impact__num"><small>{{ impact.sign }}</small>{{ impact.amount }}<span v-if="impact.heal" class="stage-impact__caption">{{ impact.sign === '-' ? '消耗治疗' : '获得治疗' }}</span></span>
      </div>
    </template>

    <div v-for="group in moraleGroups" :key="group.camp" class="morale-feedback" :style="group.position">
      <div v-for="change in group.changes" :key="change.id" class="stage-morale-change"
        :class="{'stage-morale-change--loss': change.after < change.before}"
        :style="{'--stage-motion-scale': change.motionScale}" role="status" data-testid="morale-change">
        <span>{{ group.camp === 'Blue' ? '蓝方' : '红方' }}士气</span>
        <strong>{{ change.after > change.before ? '+' : '' }}{{ change.after - change.before }}</strong>
        <span>{{ change.before }} → {{ change.after }}</span><small v-if="change.cause">{{ change.cause }}</small>
      </div>
    </div>
    <div v-if="store.turnBanner" :key="store.turnBanner.text" class="stage-banner">{{ store.turnBanner.text }}</div>


  </div>
</template>

<style scoped>
.turn-shelf { position: absolute; z-index: 5; top: clamp(64px, 8%, 78px); left: 50%; translate: -50% 0; max-width: 59%; width: max-content; text-align: center; }
.turn-shelf-heading { pointer-events: auto; background: var(--sc-panel); color: var(--sc-gold); border-radius: 3px; font-size: 11px; padding: 2px 8px; margin-bottom: 2px; }
.turn-shelf-scroll { max-height: clamp(116px, calc(16 * var(--vh, 1vh)), 150px); overflow: auto; overscroll-behavior: contain; pointer-events: auto; scrollbar-width: thin; }
.turn-shelf-scroll > * + * { border-top: 1px solid var(--sc-line); padding-top: 5px; margin-top: 5px; }
.field-stage { position:absolute; translate:-50% -50%; width:max-content; max-width:54%; z-index:5; }
.scene-shelf { position:absolute; top:clamp(67px,9%,85px); left:50%; translate:-50% 0; width:max-content; max-width:53%; z-index:5; transform-origin:50% 40%; animation:scene-to-shelf calc(250ms * var(--stage-motion-scale,1)) cubic-bezier(.18,.76,.26,1) both; }
/* Public prints occupy the middle. Leave the retired plays above the left duelist. */
.stage-overlay:has([data-duel-card]) :is(.turn-shelf, .scene-shelf) {
  left: calc(50% - 166px);
  translate: -100% 0;
  max-width: calc(50% - 166px - clamp(135px, 14%, 202px));
}
@keyframes scene-to-shelf { from {transform:translateY(var(--scene-rise)) scale(1.85)} to {transform:none} }
.scene-shelf--static,.scene-shelf--measured { animation:none; }
.stage-overlay--reduced .scene-shelf:not(.scene-shelf--static) { animation: scene-align 100ms linear !important; }
@keyframes scene-align { from { opacity:.35 } }
@container stage (max-height:620px) {
 .scene-shelf {top:48px}
 .scene-shelf :deep(.scene-person){width:46px;height:52px}
 .scene-shelf :deep(.scene-print){width:31px;height:43px}
 .scene-shelf :deep(.scene-details){font-size:11px}
}

.stage-overlay {
  position: absolute;
  inset: 0;
  pointer-events: none;
  z-index: 30;
  overflow: hidden;
  color: #e8ecf4;
  font-family: 'PingFang SC', 'Microsoft YaHei', system-ui, sans-serif;
}

/* The enlarged face is at layer 6. Its local state changes must remain legible. */
.stage-status, .stage-chip, .stage-impact-flash, .stage-form-banner,
.stage-deck-card, .stage-hand-card, .stage-stone { z-index: 7; }
.stage-status {
  position: absolute;
  left: 0;
  top: 0;
  width: 26px;
  height: 26px;
  margin: -13px 0 0 -13px;
  offset-rotate: 0deg;
  pointer-events: none;
}
.stage-status__icon {
  display: block;
  width: 100%;
  height: 100%;
}
.stage-status__icon--cover {
  width: 20px;
  height: 26px;
  margin: -1px 0 0 3px;
}
.stage-status__amount {
  position: absolute;
  left: 100%;
  top: -6px;
  margin-left: 2px;
  font-size: 12px;
  font-weight: 800;
  color: var(--sc-paper);
  text-shadow: 0 1px 3px var(--sc-ink), 0 0 3px var(--sc-ink);
  white-space: nowrap;
}
.stage-status--removed .stage-status__amount {
  color: var(--bt-text-sub, #9aa4b5);
}
.stage-status--added {
  animation: stage-status-fly var(--status-fly) cubic-bezier(0.45, 0.05, 0.4, 1) both, stage-status-land calc(0.65s * var(--stage-motion-scale, 1)) var(--status-fly) ease-out both;
}
.stage-status--removed {
  offset-distance: 100%;
  animation: stage-status-out calc(0.9s * var(--stage-motion-scale, 1)) ease-in both;
}

/* —— 模板 5：自身形态型 —— */
.stage-form-banner {
  position: absolute;
  pointer-events: none;
  padding: 6px 22px 6px 18px;
  clip-path: polygon(0 0, calc(100% - 12px) 0, 100% 50%, calc(100% - 12px) 100%, 0 100%);
  background: var(--sc-surface);
  border-left: 3px solid var(--form-accent);
  animation: stage-form-banner-in calc(0.4s * var(--stage-motion-scale, 1)) calc(0.15s * var(--stage-motion-scale, 1)) cubic-bezier(0.2, 0.9, 0.3, 1) both;
}
.stage-form-banner__text {
  font-size: 18px;
  font-weight: 800;
  letter-spacing: 2px;
  font-family: var(--sc-font-title);
  color: color-mix(in srgb, var(--sc-paper) 75%, var(--form-accent));
  text-shadow: 0 1px 2px var(--sc-ink);
  white-space: nowrap;
}
.stage-form-banner--leaving {
  filter: saturate(0.4);
  opacity: 0.85;
}
@keyframes stage-form-banner-in {
  0% { transform: translateX(-12px); opacity: 0; }
  100% { transform: none; opacity: 1; }
}

/* —— 模板 4：资源型（牌背从牌堆飞入） —— */
.stage-deck-card {
  position: absolute;
  left: 0;
  top: 0;
  width: 22px;
  height: 30px;
  margin: -15px 0 0 -11px;
  offset-rotate: 0deg;
  pointer-events: none;
  filter: drop-shadow(0 4px 8px rgba(0, 0, 0, 0.6));
  animation: stage-deck-fly calc(0.75s * var(--stage-motion-scale, 1)) cubic-bezier(0.45, 0.05, 0.35, 1) both;
}
@keyframes stage-deck-fly {
  0% { offset-distance: 0%; transform: scale(0.6) rotate(-12deg); opacity: 0; }
  15% { opacity: 1; }
  85% { offset-distance: 100%; transform: scale(1.1) rotate(4deg); opacity: 1; }
  100% { offset-distance: 100%; transform: scale(1) rotate(0); opacity: 0; }
}

.stage-hand-card {
  position: absolute;
  left: 0;
  top: 0;
  width: 30px;
  height: 42px;
  margin: -21px 0 0 -15px;
  border-radius: 3px;
  background: url('/assets/card-back.webp') center / cover no-repeat, var(--sc-panel);
  box-shadow: 0 0 0 1px var(--sc-brass), 0 6px 14px rgba(0, 0, 0, 0.55);
  offset-rotate: 0deg;
  pointer-events: none;
  animation: stage-hand-fly calc(0.85s * var(--stage-motion-scale, 1)) cubic-bezier(0.45, 0.05, 0.35, 1) both;
}
@keyframes stage-hand-fly {
  0% { offset-distance: 0%; transform: scale(0.7) rotate(-10deg); opacity: 0; }
  12% { opacity: 1; }
  85% { offset-distance: 100%; transform: scale(1.08) rotate(6deg); opacity: 1; }
  100% { offset-distance: 100%; transform: scale(0.9) rotate(0); opacity: 0; }
}
@media (prefers-reduced-motion: reduce) {
  .stage-hand-card {
    animation-duration: calc(0.01s * var(--stage-motion-scale, 1));
  }
}

.stage-stone {
  position: absolute;
  left: 0;
  top: 0;
  width: 20px;
  height: 20px;
  margin: -10px 0 0 -10px;
  offset-rotate: 0deg;
  pointer-events: none;
  animation: stage-stone-fly calc(0.8s * var(--stage-motion-scale, 1)) cubic-bezier(0.45, 0.05, 0.35, 1) both;
}
.stage-stone svg {
  width: 100%;
  height: 100%;
}
.stage-stone--gem {
  filter: drop-shadow(0 2px 2px var(--sc-ink)) drop-shadow(0 0 2px var(--sc-red));
}
.stage-stone--crystal {
  filter: drop-shadow(0 2px 2px var(--sc-ink)) drop-shadow(0 0 2px var(--sc-blue));
}
@keyframes stage-stone-fly {
  0% { offset-distance: 0%; transform: scale(0.5); opacity: 0; }
  12% { opacity: 1; }
  85% { offset-distance: 100%; transform: scale(1.25); opacity: 1; }
  100% { offset-distance: 100%; transform: scale(0.9); opacity: 0; }
}

@media (prefers-reduced-motion: reduce) {
  .stage-stone,
  .stage-form-banner,
  .stage-deck-card {
    animation-duration: calc(0.01s * var(--stage-motion-scale, 1)) !important;
    animation-iteration-count: 1 !important;
  }
}

.stage-chip {
  position: absolute;
  transform: translate(-50%, -50%);
  font-weight: 700;
  font-size: 16px;
  padding: 4px 12px;
  border-radius: var(--sc-radius);
  border: 1px solid var(--sc-brass);
  border-inline-start: 3px solid var(--chip-accent);
  white-space: nowrap;
  background: var(--sc-surface);
  color: var(--sc-paper);
  box-shadow: 0 4px 14px rgba(0, 0, 0, 0.5);
  animation: stage-pop calc(0.3s * var(--stage-motion-scale, 1)) ease both;
}

.stage-banner {
  position: absolute;
  left: 50%;
  top: 26%;
  transform: translateX(-50%);
  padding: 10px 40px;
  font-size: 24px;
  font-weight: 800;
  letter-spacing: 3px;
  border-radius: 8px;
  white-space: nowrap;
  background: linear-gradient(90deg, transparent, rgba(120, 20, 30, 0.9) 20%, rgba(120, 20, 30, 0.9) 80%, transparent);
  animation: stage-banner-in calc(0.35s * var(--stage-motion-scale, 1)) ease both;
}

/* 决策面板打开时上移，避免与面板上下贴在一起 */
.stage-row__text {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.stage-row__text :deep(b) {
  color: #fff;
  font-weight: 700;
}

@keyframes stage-fade-in {
  from {
    opacity: 0;
    transform: scale(0.6);
  }
}
@keyframes stage-pop {
  from {
    opacity: 0;
    transform: translate(-50%, -50%) scale(1.5);
  }
}
@keyframes stage-banner-in {
  from {
    opacity: 0;
    transform: translateX(-50%) scaleX(0.6);
  }
}


.stage-reticle,
.stage-source {
  position: absolute;
  border-radius: 12px;
  pointer-events: none;
}
.stage-reticle {
  border: 2px solid var(--fly-color);
  box-shadow: 0 0 18px var(--fly-color), inset 0 0 16px color-mix(in srgb, var(--fly-color) 35%, transparent);
  animation: stage-reticle-in calc(0.45s * var(--stage-motion-scale, 1)) calc(0.6s * var(--stage-motion-scale, 1)) ease both, stage-reticle-pulse calc(1.6s * var(--stage-motion-scale, 1)) calc(1.05s * var(--stage-motion-scale, 1)) ease-in-out infinite;
}
.stage-source {
  border: 1px solid color-mix(in srgb, var(--fly-color) 70%, white);
  box-shadow: 0 0 12px color-mix(in srgb, var(--fly-color) 60%, transparent);
  opacity: 0.8;
  animation: stage-fade-in calc(0.3s * var(--stage-motion-scale, 1)) ease both;
}

/* ===== 伤害 / 治疗冲击数字 ===== */
.stage-impact-flash {
  position: absolute;
  border-radius: 10px;
  pointer-events: none;
  background: radial-gradient(circle at 50% 50%, rgba(255, 255, 255, 0.85) 0%, color-mix(in srgb, var(--impact-color) 70%, transparent) 30%, transparent 75%);
  box-shadow: inset 0 0 0 3px var(--impact-color), 0 0 34px var(--impact-color);
  mix-blend-mode: screen;
  animation: stage-impact-flash calc(0.7s * var(--stage-motion-scale, 1)) ease-out both;
}
.stage-impact-flash--heal {
  animation-duration: calc(1s * var(--stage-motion-scale, 1));
}
.stage-impact {
  position: absolute;
  width: 0;
  height: 0;
  pointer-events: none;
  z-index: 8;
  animation: stage-impact-life calc(0.85s * var(--stage-motion-scale, 1)) ease both;
}
.stage-impact__num {
  position: absolute;
  left: 0;
  top: 0;
  transform: translate(-50%, -50%);
  font-family: var(--bt-font-num), var(--sc-font-title);
  font-weight: 900;
  line-height: 1;
  white-space: nowrap;
  color: #fff;
  font-size: 72px;
  background: linear-gradient(180deg, #fff 0%, #fff2ee 30%, #ff6a5a 58%, #c0182a 100%);
  -webkit-background-clip: text;
  background-clip: text;
  -webkit-text-fill-color: transparent;
  -webkit-text-stroke: 2.5px #2a0006;
  paint-order: stroke fill;
  filter: drop-shadow(0 0 2px #000) drop-shadow(0 0 12px var(--impact-color)) drop-shadow(0 4px 3px rgba(0, 0, 0, 0.9));
  animation: stage-impact-num calc(0.85s * var(--stage-motion-scale, 1)) cubic-bezier(0.2, 0.9, 0.3, 1.2) both;
  animation-delay: inherit;
}
.stage-impact__num:has(.stage-impact__caption) { font-size: 34px; }
.stage-impact__caption { display: block; color: var(--sc-paper); font: 700 13px/1.3 var(--sc-font-title); text-align: center; -webkit-text-fill-color: currentColor; -webkit-text-stroke: 0; }
.stage-impact__num small {
  font-size: 0.62em;
  margin-right: 2px;
  vertical-align: 0.2em;
}
.stage-impact--heal .stage-impact__num {
  background: linear-gradient(180deg, #fff 0%, #d6ffe6 40%, #3ed27f 70%, #11663a 100%);
  -webkit-background-clip: text;
  background-clip: text;
  -webkit-text-stroke-color: rgba(0, 30, 12, 0.9);
  font-size: 52px;
}
.stage-impact__halo {
  position: absolute;
  left: 0;
  top: 0;
  width: 150px;
  height: 110px;
  margin: -55px 0 0 -75px;
  border-radius: 999px;
  background: radial-gradient(ellipse at center, rgba(4, 6, 14, 0.78) 0%, rgba(4, 6, 14, 0.5) 45%, transparent 72%);
  animation: stage-impact-halo calc(0.85s * var(--stage-motion-scale, 1)) ease both;
  animation-delay: inherit;
}
.stage-impact__ring {
  position: absolute;
  left: 0;
  top: 0;
  width: 130px;
  height: 130px;
  margin: -65px 0 0 -65px;
  border-radius: 999px;
  border: 4px solid #fff;
  box-shadow: 0 0 0 3px var(--impact-color), 0 0 26px var(--impact-color), inset 0 0 18px var(--impact-color);
  opacity: 0;
  animation: stage-impact-ring calc(0.6s * var(--stage-motion-scale, 1)) ease-out both;
  animation-delay: inherit;
}
.stage-impact__spark {
  position: absolute;
  left: 0;
  top: 0;
  width: 30px;
  height: 4px;
  margin: -2px 0 0 -15px;
  border-radius: 2px;
  background: linear-gradient(90deg, transparent, #fff 35%, var(--impact-color));
  box-shadow: 0 0 8px var(--impact-color), 0 0 2px #fff;
  opacity: 0;
  transform: rotate(var(--spark-rot));
  animation: stage-impact-spark calc(0.6s * var(--stage-motion-scale, 1)) cubic-bezier(0.1, 0.7, 0.3, 1) both;
  animation-delay: inherit;
}

@keyframes stage-impact-life {
  0%,
  92% {
    opacity: 1;
  }
  100% {
    opacity: 0;
  }
}
@keyframes stage-impact-num {
  0% {
    opacity: 0;
    transform: translate(-50%, -50%) scale(2.4);
  }
  14% {
    opacity: 1;
    transform: translate(-50%, -50%) scale(0.9);
  }
  22% {
    transform: translate(-50%, -50%) scale(1.08);
  }
  30% {
    transform: translate(-50%, -50%) scale(1);
  }
  78% {
    opacity: 1;
    transform: translate(-50%, -62%) scale(1);
  }
  100% {
    opacity: 0;
    transform: translate(-50%, -95%) scale(0.92);
  }
}
@keyframes stage-impact-halo {
  0% {
    opacity: 0;
    transform: scale(0.4);
  }
  12%,
  80% {
    opacity: 1;
    transform: scale(1);
  }
  100% {
    opacity: 0;
    transform: scale(1);
  }
}
@keyframes stage-impact-ring {
  0% {
    opacity: 0.95;
    transform: scale(0.2);
  }
  100% {
    opacity: 0;
    transform: scale(1.5);
  }
}
@keyframes stage-impact-spark {
  0% {
    opacity: 1;
    transform: translate(0, 0) rotate(var(--spark-rot)) scaleX(0.4);
  }
  100% {
    opacity: 0;
    transform: translate(calc(var(--spark-x) * 1.4), calc(var(--spark-y) * 1.4)) rotate(var(--spark-rot)) scaleX(1);
  }
}
@keyframes stage-impact-flash {
  0% {
    opacity: 0;
    transform: translateX(0);
  }
  12% {
    opacity: 1;
    transform: translateX(-5px);
  }
  24% {
    transform: translateX(5px);
  }
  36% {
    transform: translateX(-3px);
  }
  48% {
    transform: translateX(2px);
  }
  100% {
    opacity: 0;
    transform: translateX(0);
  }
}

/* Effect surfaces follow the table palette; only rule-specific accents vary. */
.stage-overlay { color: var(--bt-text); }
.stage-target-pointers { position: absolute; inset: 0; color: var(--bt-active); overflow: visible; }
/* Restore the waiting-seat cues as soon as both combatants return. */
.stage-overlay:has([data-duel-card="target"]) :is(.stage-target-pointers[data-waiting="true"], .stage-reticle, .stage-source) {
  visibility: hidden;
}
.stage-target-pointers text { font-size: 12px; font-weight: 700; paint-order: stroke fill; stroke: var(--bt-bg-0); stroke-width: 4px; stroke-linejoin: round; fill: currentColor; }
.stage-deck-card { animation-duration: calc(.5s * var(--stage-motion-scale, 1)); }
.stage-hand-card { animation-duration: calc(.55s * var(--stage-motion-scale, 1)); }
.stage-stone { animation-duration: calc(.5s * var(--stage-motion-scale, 1)); }
.stage-status { animation-duration: calc(.22s * var(--stage-motion-scale, 1)), calc(.4s * var(--stage-motion-scale, 1)); }
.stage-status--removed { animation-duration: calc(.4s * var(--stage-motion-scale, 1)); }
.stage-source { box-shadow: inset 0 0 0 1px var(--fly-color); }
.stage-reticle { box-shadow: inset 0 0 0 2px var(--fly-color); border-radius: 5px; }
.stage-form-banner {
  border-radius: var(--sc-radius);
  color: var(--sc-paper);
  box-shadow: var(--sc-frame-shadow);
}
.stage-impact-flash { mix-blend-mode: normal; background: color-mix(in srgb, var(--impact-color) 12%, transparent); box-shadow: inset 0 0 0 2px var(--impact-color); }
.stage-impact__num {
  font-size: 48px;
  color: var(--bt-paper-light);
  background: none;
  -webkit-text-fill-color: currentColor;
  -webkit-text-stroke: 1.5px var(--sc-ink);
  filter: drop-shadow(0 3px 2px rgba(0, 0, 0, .75));
}
.stage-impact--heal .stage-impact__num { color: var(--bt-heal); background: none; -webkit-text-fill-color: currentColor; }
.stage-impact__halo { opacity: .25; }
.stage-impact__spark { opacity: .6; }
.stage-overlay--reduced *, .stage-overlay--reduced *::after { animation: none !important; transition: none !important; }
@media (prefers-reduced-motion: reduce) {
  .stage-overlay *, .stage-overlay *::after { animation: none !important; transition: none !important; }
}
</style>

<style scoped>
.morale-feedback { position: absolute; z-index: 35; transform: translateX(-50%); display: grid; justify-items: center; gap: 3px; pointer-events: none; }
.stage-morale-change { display: flex; align-items: baseline; gap: 5px; width: max-content; padding: 3px 8px; border: 1px solid var(--sc-brass); border-inline-start: 3px solid var(--morale-accent, var(--bt-heal)); border-radius: var(--sc-radius); background: var(--sc-surface); color: var(--sc-paper); font-size: 12px; line-height: 1.35; animation: morale-feedback calc(2400ms * var(--stage-motion-scale, 1)) ease-out both; }
.stage-morale-change strong { color: var(--morale-accent, var(--bt-heal)); font: 700 17px/1 var(--bt-font-num), var(--sc-font-title); }
.stage-morale-change small { color: var(--sc-muted); }
.stage-morale-change--loss { --morale-accent: var(--bt-danger); }
@keyframes morale-feedback { from { opacity: 0; transform: translateY(-4px); } 8%, 85% { opacity: 1; transform: none; } to { opacity: 0; } }
.stage-overlay--reduced .stage-morale-change { animation: none; }
@media (prefers-reduced-motion: reduce) { .stage-morale-change { animation: none; } }
</style>
