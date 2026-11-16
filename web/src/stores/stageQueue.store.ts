import type { BattleScene } from './battleScenes'
import { useBattleRecordStore } from './battleRecord.store'
import type { CombatVerdict } from '../constants/combatVerdict'
import { tabletopPublicCards, type TabletopPublicCard } from '../constants/tabletopPublicCards'
import { handTransfers, skillResult, skillResultSummary, type HandTransfer } from './skillResult'
import { defineStore } from 'pinia'
import { computed, ref, toRaw } from 'vue'
import type { Card } from '../types/game'
import type { ActionFlowDTO, ActionFlowEdgeDTO, ActionFlowNodeDTO, TimelineDelta } from '../network/protocol'
import { SKILL_ANIMATION_MAP, type SkillEffectTemplate, type SkillOpening } from '../constants/skillAnimationMap'
import { tabletopTargetMode, type TabletopTargetMode } from '../constants/tabletopTargets'
import { TABLETOP_MS, tabletopTiming, type TabletopTiming } from '../constants/battlePacing'
import { publicStateChange } from '../constants/publicStateChange'
import { TOKEN_DISPLAY, HIDDEN_TOKEN_KEYS } from '../constants/seatMarks'
import { COVER_COUNT_TOKEN_KEYS, COVER_MARKS, STATUS_MARKS, TOKEN_MARKS } from '../constants/battleMarks'
import { formLabel } from '../constants/forms'
import { playSfx } from '../audio/sfx'
import { cueForStep } from '../audio/stepCues'
import { usePresentationSettingsStore } from './presentationSettings.store'

/**
 * Unified battle-stage playback queue.
 *
 * Every visual beat (links, bubbles, chips, banners, narration rows) is an AtomicStep
 * pushed through one FIFO queue and paced by a single clock (`tick`, driven by the
 * caller's requestAnimationFrame loop). New arrivals are appended, never replacing
 * steps that have not been played yet.
 */

export type LinkColor = 'attack' | 'magic' | 'skill' | 'heal' | 'grey'
export type LinkEndStyle = 'blocked' | 'hit' | 'miss' | 'heal'
export type ValueChipColor = 'damage' | 'heal' | 'gain' | 'neutral'

export interface TabletopCue {
  id: number
  kind: 'attack' | 'counter' | 'missile' | 'magic' | 'light' | 'shield' | 'hit' | 'miss' | 'heal' | 'skill' | 'status' | 'resource'
  fromPlayerId: string
  toPlayerId: string
  label: string
  openingDeal?: { playerId: string; count: number }[]
  cardBacks?: { count: number; zone: string }
  forms?: Record<string, string>
  placedStatus?: string
  continuationLink?: string
  responseLink?: string
  defenseOf?: { linkId: string; sourceId: string; kind: string; label: string; element?: string; card?: TabletopPublicCard }
  replyVerdict?: CombatVerdict
  complexCost?: boolean
  blockedByLight?: boolean
  blockedByShield?: boolean
  avoided?: boolean
  verdict?: CombatVerdict
  verdictLink?: string
  origin?: 'seat' | 'hand'
  cardImageUrl?: string
  element?: string
  skillId?: string
  /** A later declaration supplied its recipients after the skill opening. */
  causeId?: string
  publicCards?: TabletopPublicCard[]
  skillStage?: 'opening' | 'targets' | 'cards' | 'game-initial'
  effects?: SkillEffectTemplate[]
  targetIds?: string[]
  /** Scope of the entire cast, even when this cue releases only one new target. */
  targetMode?: TabletopTargetMode
  timing: TabletopTiming
  startedAt: number
  expiresAt: number
}

export type TabletopAction = Omit<TabletopCue, 'id' | 'timing' | 'startedAt' | 'expiresAt'>

/** Public server result. Missing numbers stay unknown; zero is an explicit resolved value. */
export interface PresentationSettlement {
  kind: string
  status?: string
  source_id?: string
  target_id?: string
  damage_before_heal?: number
  heal_used?: number
  final_damage?: number
  actual_draw?: number
  damage_type?: string
  reason?: string
}

function settlementOf(value: object): PresentationSettlement | undefined {
  return (value as { settlement?: PresentationSettlement }).settlement
}

/** Optional per-step pacing override: how long the queue waits before the next step (ms, at 1x). */
interface StepTiming {
  holdMs?: number
  /** Adjacent steps sharing a beat start together and wait only for the longest track. */
  beatId?: string
}

export type AtomicStep = StepTiming &
  (
    | {
        type: 'link'
        linkId: string
        fromPlayerId: string
        toPlayerId: string
        color: LinkColor
        label: string
        cardImageUrl?: string
        /** Element of the played card; drives the arc colour on the stage. */
        element?: string
      }
    | { type: 'tabletop-play'; action: TabletopAction }
    | { type: 'field-scene'; scene: BattleScene }
    | { type: 'link-animate'; linkId: string; active: boolean }
    | { type: 'link-end'; linkId: string; text: string; style: LinkEndStyle; settlement?: PresentationSettlement; verdictPlay?: TabletopAction }
    | {
        type: 'skill-bubble'
        forms?: TabletopAction['forms']
        playerId: string
        skillName: string
        complexCost?: boolean
        gameInitial?: boolean
        effectText: string
        duration: number
        /** 'active' raises the portrait centrally; 'trigger' opens beside the caster. */
        opening?: SkillOpening
        skillId?: string
        element?: string
        effects?: SkillEffectTemplate[]
        targetIds?: string[]
        groupTargets?: boolean
        publicCards?: TabletopPublicCard[]
        outcome?: string
        causeId?: string
        /** 招牌大招：在同一张技能牌加边饰，并使用招牌时长。 */
        signature?: boolean
      }
    | { type: 'morale-change'; camp: string; before: number; after: number; cause?: string }
    | { type: 'value-chip'; playerId: string; text: string; color: ValueChipColor }
    | {
        type: 'status-change'
        playerId: string
        statusKey: string
        added: boolean
        fromPlayerId?: string
        /** 'status' = 场上状态（默认）；'cover' = 盖牌；'token' = 指示物。 */
        markKind?: MarkKind
        /** 指示物增减量（显示为 +N / -N）。 */
        amount?: number
      }
    | { type: 'turn-banner'; text: string; duration: number }
    | { type: 'mark-previous' }
    | { type: 'clear-stage'; summary?: string }
    | { type: 'event-barrier'; eventId: number }
    | {
        type: 'narration-row'
        html: string
        tag: string
        tagColor: LinkColor
        chain?: NarrationChain
        skill?: NarrationSkill
        special?: NarrationSpecial
        effect?: NarrationEffect
        take?: NarrationTake
      }
    /** 承受结算的伤害后到：就地更新对应的承受行。 */
    | { type: 'chain-cards'; linkId: string; publicCards: TabletopPublicCard[] }
    | { type: 'take-result'; linkId: string; damage: number; heal: boolean; settlement?: PresentationSettlement }
    /** 同一技能因果的结果后到（如茧在结算后才放置）：就地更新已有技能行。 */
    | { type: 'skill-result'; causeId: string; outcome: string; cost: string; publicCards?: TabletopPublicCard[]; targetIds?: string[]; revealed?: NarrationSkill['revealed']; transfers?: HandTransfer[]; settlement?: PresentationSettlement }
    /** 自身形态型（模板 5）：座位包裹光焰 + 形态名横幅。form 为空 = 脱离形态。 */
    | { type: 'form-change'; playerId: string; form: string; previousForm?: string; label: string; element?: string }
    /** 资源型（模板 4）：count 张牌背从中央牌堆飞入座位（盖牌放置：茧、充能……）。 */
    | { type: 'deck-to-seat'; playerId: string; count: number; coverKey: string }
    /**
     * 资源型（模板 4）：宝石 / 水晶在座位与阵营战绩区之间飞行。
     * toCamp = 座位 → 阵营栏（阵营获得星石）；否则阵营栏 → 座位（提炼等）。
     */
    | { type: 'stone-flight'; playerId: string; camp: string; stone: 'gem' | 'crystal'; count: number; toCamp: boolean }
    /**
     * 手牌流动：count 张牌背沿弧线飞行。fromPlayerId / toPlayerId 为空表示牌库 / 弃牌堆端
     * （天使祝福：交牌人 → 天使；被迫弃牌：座位 → 弃牌堆；替他人摸牌：牌库 → 座位）。
     */
    | { type: 'hand-flight'; fromField?: boolean; fromPlayerId: string; toPlayerId: string; count: number }
  )

/** Structured form of a skill row, rendered as a skill node of the combat chain. */
export interface NarrationSkill {
  gameInitial?: boolean
  publicCards?: TabletopPublicCard[]
  settlement?: PresentationSettlement
  skillId: string
  skillName: string
  actorId: string
  targetIds: string[]
  opening: SkillOpening
  element?: string
  effects: SkillEffectTemplate[]
  /** Link drawn for this skill (actor → first target), whose result the node shows. */
  linkId?: string
  /** 服务端把技能节点挂靠在哪条边上（被动技能据此挂到正确的那一步下）。 */
  anchorLinkId?: string
  /** 结算结果短语（"蛹 +1 · 茧 ×4"、"伤害 +1"、"代为应战 → X"）；空串 = 尚无可见结果。 */
  outcome?: string
  /** 发动代价（"宝石 1"），与结果分开展示。 */
  cost?: string
  /** 完整技能描述，仅用于悬停提示。 */
  effectText?: string
  /** 同一因果的节点 ID：后续结果到达时就地更新同一节点。 */
  causeId?: string
  /** 技能公开展示的牌（圣屑飓暴弃置并展示的同系牌等）；暗弃不包含。 */
  revealed?: Pick<Card, 'name' | 'element' | 'type' | 'faction'>[]
  /** 手牌流动（天使祝福：每名交牌人 → 天使一条），战斗链节点里画成头像行。 */
  transfers?: HandTransfer[]
}

/** 特殊行动（购买 / 合成 / 提炼）：战斗链里画成一个以行动者为主的节点。 */
/** 场上效果结算（回合开始的虚弱 / 中毒、封印触发等）：在战斗链里画成一张卡。 */
export interface NarrationEffect {
  publicCards?: TabletopPublicCard[]
  /** 放置者（虚弱的施放者）；无归属时为空。 */
  actorId: string
  targetIds: string[]
  /** 效果名："虚弱" / "中毒"…… */
  label: string
  /** 效果对应的牌（取牌面图），可能为空。 */
  card?: Pick<Card, 'name' | 'element' | 'type' | 'faction'>
  /** 'effect' 场上效果；'extra_action' 额外行动。 */
  detail?: string
  kind: 'effect' | 'extra_action' | 'placement' | 'mark_change'
}

export interface NarrationSpecial {
  actorId: string
  /** 行动名："购买" / "合成" / "提炼"。 */
  action: string
  /** 行动者自身的后果，如 "摸 3 张牌"；阵营资源变化另起一行。 */
  outcome: string
}

/** Structured form of an edge row, rendered as one node of the combat chain. */
export interface NarrationChain {
  end?: LinkState['end']
  publicCards?: TabletopPublicCard[]
  settlement?: PresentationSettlement
  linkId: string
  fromPlayerId: string
  toPlayerId: string
  verb: string
  /** damage = 牌面基础伤害，战斗链用来写"2 +1 = 3"的伤害算式。 */
  card?: Pick<Card, 'name' | 'element' | 'type' | 'faction'> & { damage?: number }
}

export type AtomicStepType = AtomicStep['type']

export interface LinkState {
  settlement?: PresentationSettlement
  id: string
  fromPlayerId: string
  toPlayerId: string
  color: LinkColor
  label: string
  cardImageUrl?: string
  element?: string
  animating: boolean
  end: { text: string; style: LinkEndStyle } | null
  /** True once the link belongs to the "上一手" layer (rendered dimmed + dashed). */
  previous: boolean
  createdAt: number
}

export interface SkillBubbleState {
  motionScale?: number
  id: number
  playerId: string
  skillName: string
  effectText: string
  startedAt: number
  expiresAt: number
  skillId: string
  element?: string
  effects: SkillEffectTemplate[]
  targetIds: string[]
  /** 技能因果名下的结算结果（"蛹 +1 · 茧 ×4"）；结果后到时由 skill-result 更新。 */
  outcome: string
  causeId: string
  signature: boolean
}

export interface ValueChipState {
  motionScale?: number
  id: number
  playerId: string
  text: string
  color: ValueChipColor
  expiresAt: number
}

export type MarkKind = 'status' | 'cover' | 'token'

export interface StatusChangeState {
  motionScale?: number
  id: number
  playerId: string
  statusKey: string
  added: boolean
  markKind: MarkKind
  amount?: number
  /** Caster the status flies from; absent = the icon just pops on the target. */
  fromPlayerId?: string
  expiresAt: number
}

export interface FormChangeState {
  motionScale?: number
  id: number
  playerId: string
  form: string
  previousForm?: string
  label: string
  element?: string
  expiresAt: number
}

export interface DeckFlightState {
  motionScale?: number
  id: number
  playerId: string
  count: number
  coverKey: string
  expiresAt: number
}

export interface HandFlightState {
  fromField?: boolean
  motionScale?: number
  id: number
  fromPlayerId: string
  toPlayerId: string
  count: number
  expiresAt: number
}

export interface StoneFlightState {
  motionScale?: number
  id: number
  playerId: string
  camp: string
  stone: 'gem' | 'crystal'
  count: number
  toCamp: boolean
  expiresAt: number
}

export interface NarrationRow {
  id: number
  /** Pre-escaped HTML. Builders must escape any user-controlled text (see escapeHtml). */
  html: string
  tag: string
  tagColor: LinkColor
  chain?: NarrationChain
  skill?: NarrationSkill
  special?: NarrationSpecial
  effect?: NarrationEffect
  take?: NarrationTake
}

/** "X 承受"：承受结算，战斗链把最终伤害标在这次攻击那一行的行尾。 */
export interface NarrationTake {
  settlement?: PresentationSettlement
  playerId: string
  sourceId: string
  /** 承受边的 link id，伤害后到时据此就地更新。 */
  linkId: string
  damage: number
  heal: boolean
}

export interface PreviousActionState {
  rows: NarrationRow[]
  label: string
}

const PREVIOUS_LABEL = '上一手'
const MAX_HISTORY_CHIPS = 20
/** 战斗链回放：保留最近几条已结束的战斗链。 */
const MAX_CHAIN_ARCHIVE = 5
/** Queue duration, rather than implementation-step count, determines catch-up speed. */
const AUTO_ACCELERATE_MS = 3000
/** 切回标签页时，入队超过这么久的积压视为已过时，直接结算不再播放。 */
const STALE_BACKLOG_MS = 3000
const DEFAULT_TURN_BANNER_MS = 650
const FORM_CHANGE_LIFETIME_MS = 900
const DECK_FLIGHT_LIFETIME_MS = 700
/** 一次最多飞几张牌背（茧 ×4 全飞，更多则截断，避免刷屏）。 */
const MAX_DECK_FLIGHT_CARDS = 5
const HAND_FLIGHT_LIFETIME_MS = 750

/** Default time the queue waits after applying a step, at 1x speed. */
const DEFAULT_HOLD_MS: Record<AtomicStepType, number> = {
  link: 140,
  'tabletop-play': TABLETOP_MS.card,
  'field-scene': 0,
  'link-animate': 180,
  'link-end': 440,
  'skill-bubble': TABLETOP_MS.active,
  'morale-change': 0,
  'value-chip': TABLETOP_MS.result,
  'status-change': TABLETOP_MS.result,
  'turn-banner': DEFAULT_TURN_BANNER_MS,
  'skill-result': 0,
  'chain-cards': 0,
  'take-result': 0,
  'form-change': 650,
  'deck-to-seat': 440,
  'hand-flight': 440,
  'stone-flight': 440,
  'mark-previous': 0,
  'clear-stage': 0,
  'narration-row': 0,
  'event-barrier': 0,
}

function playMotionMs(step: Extract<AtomicStep, { type: 'tabletop-play' }>): number {
  const { kind } = step.action
  return step.holdMs ?? (kind === 'attack' || kind === 'counter' ? TABLETOP_MS.attack : TABLETOP_MS.card)
}

function skillMotionMs(step: Extract<AtomicStep, { type: 'skill-bubble' }>): number {
  return step.duration > 0 ? step.duration : TABLETOP_MS.active
}

const VERDICT_MS = 1200

function stepHoldMs(step: AtomicStep): number {
  if (step.holdMs === 0) return 0
  if (step.type === 'tabletop-play') return tabletopTiming(step.action, playMotionMs(step)).durationMs
  if (typeof step.holdMs === 'number') return Math.max(0, step.holdMs)
  if (step.type === 'turn-banner') return Math.max(0, step.duration)
  if (step.type === 'link-animate' && !step.active) return 0
  if (step.type === 'skill-bubble') return tabletopTiming({ ...step, kind: 'skill', targetMode: tabletopTargetMode(step.playerId, step.targetIds || [], step.skillId, step.groupTargets) }, skillMotionMs(step)).durationMs
  if (step.type === 'link-end' && step.verdictPlay) return VERDICT_MS
  if (step.type === 'link-end' && step.style === 'miss' || step.type === 'narration-row' && step.special) return TABLETOP_MS.result
  return DEFAULT_HOLD_MS[step.type]
}

/** Result tracks share the same impact; they must not each charge another wait. */
function isFeedback(step: AtomicStep): boolean {
  return ['link-end', 'value-chip', 'status-change', 'take-result', 'skill-result', 'hand-flight', 'deck-to-seat', 'stone-flight', 'form-change'].includes(step.type)
    || step.type === 'link-animate' && !step.active
}

function beatLength(steps: AtomicStep[], start: number): number {
  const first = steps[start]
  if (!first) return 0
  let count = 1
  while (start + count < steps.length) {
    const next = steps[start + count]!
    if (first.beatId ? next.beatId === first.beatId : !next.beatId && isFeedback(first) && isFeedback(next)) count += 1
    else break
  }
  return count
}

/** Only ancillary motion may catch up. Cast names, recipients and results retain reading time. */
function canCatchUp(step: AtomicStep): boolean {
  switch (step.type) {
    case 'link': case 'link-animate': case 'hand-flight': case 'deck-to-seat':
    case 'stone-flight': case 'mark-previous': case 'clear-stage': case 'event-barrier':
      return true
    case 'narration-row':
      return !step.special
    default:
      return false
  }
}

function stripHtml(html: string): string {
  return html.replace(/<[^>]*>/g, '').replace(/\s+/g, ' ').trim()
}

export function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;')
}

export const useStageQueueStore = defineStore('stageQueue', () => {
  const settings = usePresentationSettingsStore()
  const queue = ref<AtomicStep[]>([])
  const tabletopCues = ref<TabletopCue[]>([])
  const fieldScene = ref<BattleScene>()
  let fieldExpiresAt = Infinity
  let fieldDraws = 0
  const retiredFields = new Set<string>()
  function retireField() {
    if (fieldScene.value) retiredFields.add(fieldScene.value.id)
    fieldScene.value = undefined
    fieldDraws = 0
    fieldExpiresAt = Infinity
  }
  const attackModifiers = ref<Record<string, string[]>>({})
  function setAttackModifiers(link: string, labels: string[]) {
    attackModifiers.value[link] = labels
  }
  const activeLinks = ref<Map<string, LinkState>>(new Map())
  const activeSkillBubble = ref<SkillBubbleState | null>(null)
  const valueChips = ref<ValueChipState[]>([])
  const statusChanges = ref<StatusChangeState[]>([])
  const formChanges = ref<FormChangeState[]>([])
  const deckFlights = ref<DeckFlightState[]>([])
  const handFlights = ref<HandFlightState[]>([])
  const stoneFlights = ref<StoneFlightState[]>([])
  const stageRows = ref<NarrationRow[]>([])
  const previousAction = ref<PreviousActionState | null>(null)
  const historyChips = ref<string[]>([])
  /** 已退出"上一手"的战斗链（旧 → 新），供回放向前翻看。 */
  const chainArchive = ref<NarrationRow[][]>([])
  const moraleChanges = ref<(Extract<AtomicStep, {type: 'morale-change'}> & { id: number; expiresAt: number; motionScale: number })[]>([])
  const turnBanner = ref<{ text: string } | null>(null)
  const isPlaying = ref(false)
  const speedMultiplier = computed(() => settings.speed)
  const activeMotionScale = ref(1)
  const completedEventIds = ref(new Set<number>())
  // Reduced motion commits state immediately, but its stationary cards still
  // take turns on the table. A marker waits only for faces created before it.
  const visibleBeforeEvent = new Map<number, number>()
  const lastCompletedEventId = ref(0)
  const clockAt = ref(0)
  const visibleTabletopCues = computed<TabletopCue[]>((previous) => {
    const visible = tabletopCues.value.filter(cue => cue.startedAt <= clockAt.value)
    if (previous && visible.length === previous.length && visible.every((cue, i) => cue === previous[i])) return previous
    return visible
  })

  function updateCombatResult(linkId: string, verdict: CombatVerdict): boolean {
    const queued = queue.value.find(step => step.type === 'link-end' && step.linkId === linkId && step.verdictPlay)
    if (queued?.type === 'link-end' && queued.verdictPlay) {
      queued.verdictPlay.verdict = verdict
      return true
    }
    const active = tabletopCues.value.find(cue => cue.verdictLink === linkId)
    if (!active) return false
    active.verdict = verdict
    return true
  }
  let responsePlay: TabletopAction | undefined
  const responseRead = ref<'unbound' | 'reading' | 'ready'>('unbound')
  let nextReadyAt = 0
  // Extend only the read pose of the exact public play the server has opened for
  // response. Shifting both ends preserves flight speed once the answer arrives.
  function holdResponseAt(at: number) {
    if (!responsePlay) return
    const cue = tabletopCues.value.find(item => item.responseLink === responsePlay!.responseLink)
    if (!cue || !cue.timing.readMs) return
    const scale = (cue.expiresAt - cue.startedAt) / cue.timing.durationMs
    if (at < cue.startedAt + cue.timing.readyMs * scale) return
    responseRead.value = 'ready'
    const lastReadFrame = cue.expiresAt - .01 * scale
    if (at < lastReadFrame) return
    const extra = at - lastReadFrame
    for (const item of tabletopCues.value) {
      if (item.id < cue.id) continue
      item.startedAt += extra
      item.expiresAt += extra
    }
    nextReadyAt = Math.max(nextReadyAt, cue.expiresAt)
  }
  // A cold paint can stall rAF through an entire swing. Preserve its next pose
  // on a visible table, with at most one nominal play of recovery per exchange.
  let recoveringCue = 0
  let recoveredMs = 0
  function recoverDroppedFrame(at: number) {
    const elapsed = at - clockAt.value
    if (elapsed < 100 || settings.effectiveReducedMotion || document.visibilityState !== 'visible') return
    const cue = tabletopCues.value.find(item => item.startedAt <= clockAt.value &&
      (item.kind === 'attack' || item.kind === 'counter' || item.kind === 'missile' || item.defenseOf) &&
      item.expiresAt > clockAt.value)
    if (!cue) return
    const lifetime = cue.expiresAt - cue.startedAt
    if (clockAt.value >= cue.expiresAt - lifetime * .05) return
    if (recoveringCue !== cue.id) { recoveringCue = cue.id; recoveredMs = 0 }
    const shift = Math.min(elapsed - lifetime * .05, lifetime - recoveredMs)
    if (shift <= 0) return
    recoveredMs += shift
    for (const item of tabletopCues.value) {
      if (item.id < cue.id) continue
      item.startedAt += shift
      item.expiresAt += shift
    }
    nextReadyAt += shift
  }
  function setResponsePlay(action?: TabletopAction) {
    const at = Math.max(clockAt.value, now())
    holdResponseAt(at)
    if (!action) responseRead.value = 'unbound'
    else if (action.responseLink !== responsePlay?.responseLink) responseRead.value = 'reading'
    responsePlay = action
    if (!action || (typeof document !== 'undefined' && document.visibilityState === 'hidden')) return
    if (tabletopCues.value.some(c => c.responseLink === action.responseLink) ||
      queue.value.some(step => step.type === 'tabletop-play' && step.action.responseLink === action.responseLink)) return
    // Reconnection/background recovery has the public graph but no animation.
    // Restore just the stationary reading pose while this decision is live.
    const timing = tabletopTiming(action, action.kind === 'missile' ? TABLETOP_MS.card : TABLETOP_MS.attack, settings.effectiveReducedMotion)
    const scale = 1 / settings.speed
    const startedAt = at - (timing.durationMs - .01) * scale
    const expiresAt = startedAt + timing.durationMs * scale
    tabletopCues.value.push({ ...action, id: ++seq, timing, startedAt, expiresAt })
    responseRead.value = 'ready'
    nextReadyAt = Math.max(nextReadyAt, expiresAt)
  }
  let turnBannerExpiresAt = 0
  let previousSummary = ''
  let seq = 0
  const soundedBeats = new Set<string>()

  const pendingCount = computed(() => queue.value.length)
  const queueTiming = computed(() => {
    const beats: { duration: number; decorative: boolean }[] = []
    for (let i = 0; i < queue.value.length;) {
      const count = beatLength(queue.value, i)
      const beat = queue.value.slice(i, i + count)
      beats.push({ duration: Math.max(...beat.map(stepHoldMs)), decorative: beat.every(canCatchUp) })
      i += count
    }
    let nominal = 0
    let remaining = 0
    let speed: number = settings.speed
    // Work from the back so each beat sees the backlog it will have when it starts.
    for (let i = beats.length - 1; i >= 0; i--) {
      const beat = beats[i]!
      nominal += beat.duration
      speed = beat.decorative && nominal > AUTO_ACCELERATE_MS ? 2 : settings.speed
      remaining += beat.duration / speed
    }
    return { speed, remaining }
  })
  const effectiveSpeed = computed(() => queueTiming.value.speed)
  const remainingDurationMs = computed(() => Math.max(0, nextReadyAt - clockAt.value) + queueTiming.value.remaining)

  function now(): number {
    return typeof performance !== 'undefined' ? performance.now() : Date.now()
  }

  function pushHistoryChip(text: string) {
    const chip = text.trim()
    if (!chip) return
    historyChips.value = [...historyChips.value, chip].slice(-MAX_HISTORY_CHIPS)
  }

  function archiveChain(rows: NarrationRow[]) {
    if (rows.length === 0) return
    chainArchive.value = [...chainArchive.value, rows].slice(-MAX_CHAIN_ARCHIVE)
  }

  function summarizeRows(rows: NarrationRow[]): string {
    const first = rows[0]
    return first ? stripHtml(first.html) : ''
  }

  /** 每个步骤的入队时间（按原始对象记录，出队后自动回收），用于判断切回标签页时哪些已过时。 */
  const arrivedAt = new WeakMap<AtomicStep, number>()

  function enqueue(...steps: AtomicStep[]) {
    if (steps.length === 0) return
    const t = now()
    for (const step of steps) arrivedAt.set(toRaw(step), t)
    queue.value.push(...steps)
    isPlaying.value = true
    if (typeof document !== 'undefined' && document.visibilityState === 'hidden') flushStatic(t)
    else if (settings.effectiveReducedMotion) settleImmediate(t, true)
  }

  function updateSkillForms(causeId: string, changes: Record<string, string>) {
    const apply = (cast: { causeId?: string; forms?: TabletopAction['forms'] }) => {
      if (cast.causeId === causeId && Object.entries(changes).some(([id, form]) => cast.forms?.[id] !== form)) {
        cast.forms = { ...cast.forms, ...changes }
      }
    }
    for (const step of queue.value) {
      if (step.type === 'skill-bubble') apply(step)
      else if (step.type === 'tabletop-play' && step.action.kind === 'skill') apply(step.action)
    }
    for (const cue of tabletopCues.value) if (cue.kind === 'skill') apply(cue)
  }

  // A reveal can arrive during selection, before playback, or while the cast is
  // already visible. Enrich that same performance without replaying an attack.
  function updatePublicCards(causeId: string, cards: TabletopPublicCard[]): 'merged' | 'current' | 'history' {
    let merged = false
    for (const step of queue.value) {
      const cast = step.type === 'skill-bubble' ? step : step.type === 'tabletop-play' ? step.action : undefined
      if (cast && cast.causeId === causeId) { cast.publicCards = cards; merged = true }
    }
    const at = Math.max(now(), clockAt.value)
    let active = false
    for (const cue of tabletopCues.value) {
      if (cue.causeId !== causeId || cue.expiresAt <= at) continue
      if (cue.startedAt <= at) {
        // Changing the end of an in-flight attack rewinds normalized motion.
        // Keep its existing pages and update only their known effective fields.
        active = true
        const latest = new Map(cards.map(card => [card.key, card]))
        cue.publicCards = cue.publicCards?.map(card => latest.get(card.key) || card)
      } else {
        // Reduced motion queues future stationary cards on a separate schedule.
        const timing = tabletopTiming({ ...cue, publicCards: cards }, cue.timing.motionMs)
        const scale = (cue.expiresAt - cue.startedAt) / cue.timing.durationMs
        const extra = (timing.durationMs - cue.timing.durationMs) * scale
        cue.timing = timing
        const oldEnd = cue.expiresAt
        cue.publicCards = cards
        cue.expiresAt += extra
        for (const later of tabletopCues.value) {
          if (later !== cue && later.startedAt >= oldEnd) { later.startedAt += extra; later.expiresAt += extra }
        }
        merged = true
      }
    }
    if (merged) return 'merged'
    return active || stageRows.value.some(row => row.skill?.causeId === causeId) ? 'current' : 'history'
  }

  function rowsFor(match: (row: NarrationRow) => boolean): NarrationRow[] | undefined {
    return [stageRows.value, previousAction.value?.rows, ...chainArchive.value]
      .find(rows => rows?.some(match))
  }

  function attachEventBarrier(eventId: number) {
    if (Number.isSafeInteger(eventId) && eventId > 0 && !completedEventIds.value.has(eventId)) {
      enqueue({ type: 'event-barrier', eventId })
    }
  }

  function hasPendingEvent(eventId: number): boolean {
    return visibleBeforeEvent.has(eventId) || queue.value.some(step => step.type === 'event-barrier' && step.eventId === eventId)
  }

  let staticSettlement = false
  function completeEvent(eventId: number) {
    useBattleRecordStore().finish(eventId, staticSettlement)
    completedEventIds.value.add(eventId)
    lastCompletedEventId.value = eventId
  }

  function finishReadBarriers() {
    const oldestFace = tabletopCues.value[0]?.id ?? Infinity
    for (const [eventId, lastFace] of visibleBeforeEvent) {
      if (lastFace >= oldestFace) break
      visibleBeforeEvent.delete(eventId)
      completeEvent(eventId)
    }
  }

  function hasCompletedEvent(eventId: number): boolean {
    return completedEventIds.value.has(eventId)
  }

  /** Demote the existing previous action to a history chip, then move the current stage into "上一手". */
  function archiveCurrentAction(summaryText: string) {
    if (previousAction.value) {
      pushHistoryChip(previousSummary || summarizeRows(previousAction.value.rows))
      archiveChain(previousAction.value.rows)
      previousAction.value = null
      previousSummary = ''
    }
    // Links from the already-demoted layer leave the stage.
    for (const [id, link] of activeLinks.value) {
      if (link.previous) activeLinks.value.delete(id)
    }
    if (stageRows.value.length === 0 && activeLinks.value.size === 0) return
    previousAction.value = { rows: stageRows.value, label: PREVIOUS_LABEL }
    previousSummary = summaryText.trim() || summarizeRows(stageRows.value)
    stageRows.value = []
    for (const link of activeLinks.value.values()) {
      link.previous = true
      link.animating = false
    }
  }

  function clearStage(summary?: string) {
    if (previousAction.value) {
      pushHistoryChip(previousSummary || summarizeRows(previousAction.value.rows))
      archiveChain(previousAction.value.rows)
    }
    if (stageRows.value.length > 0) {
      pushHistoryChip(summary || summarizeRows(stageRows.value))
      archiveChain(stageRows.value)
    }
    previousAction.value = null
    previousSummary = ''
    stageRows.value = []
    activeLinks.value.clear()
    activeSkillBubble.value = null
    tabletopCues.value = []
    valueChips.value = []
    statusChanges.value = []
    formChanges.value = []
    deckFlights.value = []
    handFlights.value = []
    stoneFlights.value = []
    moraleChanges.value = []
  }

  function applyStep(step: AtomicStep, at: number, scale: number, reducedLive = false) {
    function showOnTable(action: TabletopAction, motionMs: number) {
      if ((!scale && !reducedLive) || !action.fromPlayerId || !action.toPlayerId) return
      if (fieldScene.value) retireField()
      const timing = tabletopTiming(action, motionMs, reducedLive)
      const lifetime = timing.durationMs * (reducedLive ? 1 / settings.speed : scale)
      // Reduced motion applies all game state now. Give each stationary face its
      // own reading interval on the same clock, including back-to-back packets.
      const startedAt = reducedLive ? Math.max(at, tabletopCues.value[tabletopCues.value.length - 1]?.expiresAt ?? at) : at
      tabletopCues.value.push({ ...action, id: ++seq, timing, startedAt, expiresAt: startedAt + lifetime })
    }

    switch (step.type) {
      case 'event-barrier': {
        const lastFace = tabletopCues.value[tabletopCues.value.length - 1]
        if ((reducedLive || scale > 0) && lastFace && lastFace.expiresAt > at) visibleBeforeEvent.set(step.eventId, lastFace.id)
        else completeEvent(step.eventId)
        break
      }
      case 'field-scene': {
        if (!scale && !reducedLive) break
        const scene = step.scene
        if (retiredFields.has(scene.id)) break
        if (fieldScene.value?.id !== scene.id) {
          retireField()
          if (reducedLive) {
            tabletopCues.value = []
            finishReadBarriers()
          }
        }
        fieldScene.value = scene
        const count = scene.backs.find(b => b.zone === '手牌')?.count || 0
        if (count > fieldDraws && !reducedLive)
          applyStep({ type: 'hand-flight', fromField: true, fromPlayerId: '', toPlayerId: scene.fieldTarget!, count: count - fieldDraws }, at, scale)
        fieldDraws = count
        fieldExpiresAt = scene.settled ? at + TABLETOP_MS.result * (scale || 1 / settings.speed) : Infinity
        break
      }
      case 'tabletop-play':
        showOnTable(step.action, playMotionMs(step))
        break
      case 'link':
        activeLinks.value.set(step.linkId, {
          id: step.linkId,
          fromPlayerId: step.fromPlayerId,
          toPlayerId: step.toPlayerId,
          color: step.color,
          label: step.label,
          cardImageUrl: step.cardImageUrl,
          element: step.element,
          animating: false,
          end: null,
          previous: false,
          createdAt: at,
        })
        break
      case 'link-animate': {
        const link = activeLinks.value.get(step.linkId)
        if (link) link.animating = step.active
        break
      }
      case 'link-end': {
        const end = { text: step.text, style: step.style }
        const chain = rowsFor(row => row.chain?.linkId === step.linkId)?.find(row => row.chain?.linkId === step.linkId)?.chain
        if (chain) {
          chain.end = end
          if (step.settlement) chain.settlement = step.settlement
        }
        const link = activeLinks.value.get(step.linkId)
        if (link) {
          if (step.verdictPlay) showOnTable(step.verdictPlay, VERDICT_MS)
          else if (step.holdMs !== 0 && step.style === 'miss' && link.end?.style !== 'miss') {
            showOnTable({ kind: 'miss', fromPlayerId: link.toPlayerId, toPlayerId: link.toPlayerId, label: step.text }, TABLETOP_MS.result)
          }
          link.end = end
          if (step.settlement) link.settlement = step.settlement
          link.animating = false
        }
        break
      }
      case 'skill-bubble': {
        const motionMs = skillMotionMs(step)
        const castTargets = SKILL_ANIMATION_MAP[step.skillId || '']?.castAnchor === 'caster' ? [] : step.targetIds
        showOnTable({
          kind: 'skill', fromPlayerId: step.playerId, toPlayerId: castTargets?.[0] || step.playerId,
          targetIds: castTargets, targetMode: tabletopTargetMode(step.playerId, castTargets || [], step.skillId, step.groupTargets),
          label: step.skillName, element: step.element, forms: step.forms,
          ...(step.gameInitial ? { skillStage: 'game-initial' as const } : {}),
          skillId: step.skillId, complexCost: step.complexCost || (step.targetIds?.length ?? 0) > 1, effects: step.effects, causeId: step.causeId, publicCards: step.publicCards,
        }, motionMs)
        if (step.opening === 'trigger') break
        activeSkillBubble.value = {
          id: ++seq,
          motionScale: scale,
          playerId: step.playerId,
          skillName: step.skillName,
          effectText: step.effectText,
          startedAt: at,
          expiresAt: at + stepHoldMs(step) * scale,
          skillId: step.skillId || '',
          element: step.element,
          effects: step.effects || [],
          targetIds: step.targetIds || [],
          outcome: step.outcome || '',
          causeId: step.causeId || '',
          signature: !!step.signature,
        }
        break
      }
      case 'morale-change': {
        if (scale || reducedLive) {
          const motionScale = scale || 1 / settings.speed
          moraleChanges.value.push({ ...step, id: ++seq, motionScale, expiresAt: at + 2400 * motionScale })
        }
        break
      }
      case 'value-chip':
        if (step.color === 'damage' || step.color === 'heal') {
          showOnTable({
            kind: step.color === 'damage' ? 'hit' : 'heal', fromPlayerId: step.playerId,
            toPlayerId: step.playerId, label: step.text,
          }, TABLETOP_MS.result)
        }
        valueChips.value = [
          ...valueChips.value,
          { id: ++seq, motionScale: scale, playerId: step.playerId, text: step.text, color: step.color, expiresAt: at + TABLETOP_MS.result * scale },
        ]
        break
      case 'status-change':
        if ((!step.markKind || step.markKind === 'status') && step.added) {
          showOnTable({
            kind: 'status', fromPlayerId: step.playerId, toPlayerId: step.playerId,
            label: STATUS_MARKS[step.statusKey]?.label || step.statusKey,
          }, TABLETOP_MS.result)
        }
        statusChanges.value = [
          ...statusChanges.value,
          {
            id: ++seq,
            motionScale: scale,
            playerId: step.playerId,
            statusKey: step.statusKey,
            added: step.added,
            markKind: step.markKind ?? 'status',
            amount: step.amount,
            fromPlayerId: step.fromPlayerId,
            expiresAt: at + TABLETOP_MS.result * scale,
          },
        ]
        break
      case 'turn-banner':
        turnBanner.value = { text: step.text }
        turnBannerExpiresAt = at + (step.duration > 0 ? step.duration : DEFAULT_TURN_BANNER_MS) * scale
        break
      case 'mark-previous':
        archiveCurrentAction('')
        break
      case 'clear-stage':
        clearStage(step.summary)
        break
      case 'chain-cards': {
        const chain = rowsFor(row => row.chain?.linkId === step.linkId)?.find(row => row.chain?.linkId === step.linkId)?.chain
        if (chain) { chain.publicCards = step.publicCards; chain.card = step.publicCards[0]?.card }
        break
      }
      case 'skill-result': {
        if (activeSkillBubble.value?.causeId === step.causeId) {
          activeSkillBubble.value = { ...activeSkillBubble.value, outcome: step.outcome }
        }
        const rows = rowsFor(row => row.skill?.causeId === step.causeId)
        if (!rows) break
        const index = rows.findIndex(row => row.skill?.causeId === step.causeId)
        const row = rows[index]!
        rows[index] = {
          ...row,
          skill: {
            ...row.skill!,
            outcome: step.outcome,
            cost: step.cost,
            ...(step.targetIds ? { targetIds: step.targetIds } : {}),
            ...(step.settlement ? { settlement: step.settlement } : {}),
            ...(step.publicCards?.length ? { publicCards: step.publicCards } : {}),
            ...(step.revealed?.length ? { revealed: step.revealed } : {}),
            ...(step.transfers?.length ? { transfers: step.transfers } : {}),
          },
        }
        break
      }
      case 'form-change':
        formChanges.value = [
          ...formChanges.value.filter((change) => change.playerId !== step.playerId),
          {
            id: ++seq,
            motionScale: scale,
            playerId: step.playerId,
            form: step.form,
            previousForm: step.previousForm,
            label: step.label,
            element: step.element,
            expiresAt: at + FORM_CHANGE_LIFETIME_MS * scale,
          },
        ]
        break
      case 'deck-to-seat':
        deckFlights.value = [
          ...deckFlights.value,
          {
            id: ++seq,
            motionScale: scale,
            playerId: step.playerId,
            count: Math.max(1, Math.min(step.count, MAX_DECK_FLIGHT_CARDS)),
            coverKey: step.coverKey,
            expiresAt: at + DECK_FLIGHT_LIFETIME_MS * scale,
          },
        ]
        break
      case 'hand-flight':
        handFlights.value = [
          ...handFlights.value,
          {
            id: ++seq,
            motionScale: scale,
            fromPlayerId: step.fromPlayerId,
            toPlayerId: step.toPlayerId,
            fromField: step.fromField,
            count: Math.max(1, Math.min(step.count, MAX_DECK_FLIGHT_CARDS)),
            expiresAt: at + HAND_FLIGHT_LIFETIME_MS * scale,
          },
        ]
        break
      case 'stone-flight':
        stoneFlights.value = [
          ...stoneFlights.value,
          {
            id: ++seq,
            motionScale: scale,
            playerId: step.playerId,
            camp: step.camp,
            stone: step.stone,
            count: Math.max(1, Math.min(step.count, MAX_DECK_FLIGHT_CARDS)),
            toCamp: step.toCamp,
            expiresAt: at + DECK_FLIGHT_LIFETIME_MS * scale,
          },
        ]
        break
      case 'narration-row':
        if (step.special) {
          const { actorId, action } = step.special
          showOnTable({ kind: 'resource', fromPlayerId: actorId, toPlayerId: actorId, label: action }, TABLETOP_MS.result)
        }
        stageRows.value = [
          ...stageRows.value,
          {
            id: ++seq,
            html: step.html,
            tag: step.tag,
            tagColor: step.tagColor,
            chain: step.chain,
            skill: step.skill,
            special: step.special,
            effect: step.effect,
            take: step.take,
          },
        ]
        break
      case 'take-result': {
        const rows = rowsFor(row => row.take?.linkId === step.linkId)
        const take = rows?.find(row => row.take?.linkId === step.linkId)?.take
        if (take) {
          take.damage = step.damage
          take.heal = step.heal
          if (step.settlement) take.settlement = step.settlement
        }
        break
      }
    }
  }

  function expireTransient(at: number) {
    if (fieldScene.value && at >= fieldExpiresAt) retireField()
    if (moraleChanges.value.some(change => at >= change.expiresAt)) moraleChanges.value = moraleChanges.value.filter(change => at < change.expiresAt)
    if (tabletopCues.value.some(cue => at >= cue.expiresAt)) {
      tabletopCues.value = tabletopCues.value.filter(cue => at < cue.expiresAt)
    }
    finishReadBarriers()
    if (activeSkillBubble.value && at >= activeSkillBubble.value.expiresAt) {
      activeSkillBubble.value = null
    }
    if (turnBanner.value && at >= turnBannerExpiresAt) {
      turnBanner.value = null
    }
    if (valueChips.value.some((chip) => at >= chip.expiresAt)) {
      valueChips.value = valueChips.value.filter((chip) => at < chip.expiresAt)
    }
    if (statusChanges.value.some((change) => at >= change.expiresAt)) {
      statusChanges.value = statusChanges.value.filter((change) => at < change.expiresAt)
    }
    if (formChanges.value.some((change) => at >= change.expiresAt)) {
      formChanges.value = formChanges.value.filter((change) => at < change.expiresAt)
    }
    if (handFlights.value.some((flight) => at >= flight.expiresAt)) {
      handFlights.value = handFlights.value.filter((flight) => at < flight.expiresAt)
    }
    if (deckFlights.value.some((flight) => at >= flight.expiresAt)) {
      deckFlights.value = deckFlights.value.filter((flight) => at < flight.expiresAt)
    }
    if (stoneFlights.value.some((flight) => at >= flight.expiresAt)) {
      stoneFlights.value = stoneFlights.value.filter((flight) => at < flight.expiresAt)
    }
  }

  /** One clock starts all tracks in a semantic beat, then waits once for their longest hold. */
  function tick(timestamp?: number) {
    const at = timestamp ?? now()
    clockAt.value = at
    if (typeof document !== 'undefined' && document.visibilityState === 'hidden') {
      flushStatic(at)
      return
    }
    holdResponseAt(at)
    if (settings.effectiveReducedMotion) {
      if (queue.value.length || isPlaying.value) settleImmediate(at, true)
      expireTransient(at)
      return
    }
    expireTransient(at)
    if (at < nextReadyAt) return
    // Zero-duration bookkeeping is applied in this same frame, including event barriers.
    while (queue.value.length > 0) {
      const scale = 1 / effectiveSpeed.value
      activeMotionScale.value = scale
      const count = beatLength(queue.value, 0)
      const beat = queue.value.splice(0, count)
      for (const step of beat) applyStep(step, at, scale)
      const cueStep = beat.find((step) => cueForStep(step))
      if (cueStep) {
        const cue = cueForStep(cueStep)
        const key = cueStep.beatId ? `beat:${cueStep.beatId}` : cueStep.type === 'link' ? `link:${cueStep.linkId}` : ''
        if (cue && !soundedBeats.has(key)) {
          soundedBeats.add(key)
          playSfx(cue)
        }
      }
      const hold = Math.max(...beat.map(stepHoldMs)) * scale
      nextReadyAt = at + hold
      if (hold > 0) {
        isPlaying.value = true
        return
      }
    }
    isPlaying.value = false
  }

  /** Static restore/skip: preserve narrative results, discard every decorative transient and sound. */
  function flushStatic(at: number = now()) {
    staticSettlement = true
    try { settleImmediate(at, false) } finally { staticSettlement = false }
  }

  /** Commit only the prefix the server explicitly placed before this decision.
   * Later beats keep their FIFO positions and an already visible face can finish. */
  function settleThroughEvent(eventId: number, at: number = now()): boolean {
    if (hasCompletedEvent(eventId)) return true
    const index = queue.value.findIndex(step => step.type === 'event-barrier' && step.eventId === eventId)
    if (index < 0) return false
    clockAt.value = at
    for (const step of queue.value.splice(0, index + 1)) {
      applyStep(step, at, 0)
      if (step.type === 'link') soundedBeats.add(step.beatId ? `beat:${step.beatId}` : `link:${step.linkId}`)
    }
    expireTransient(at)
    // Leave the current hold intact so skipping a barrier cannot stack a later
    // card on top of one already in flight.
    isPlaying.value = queue.value.length > 0 || nextReadyAt > at
    return true
  }

  function settleImmediate(at: number, reducedLive: boolean) {
    clockAt.value = at
    const pending = queue.value.splice(0)
    for (const step of pending) {
      applyStep(step, at, 0, reducedLive)
      if (step.type === 'link') soundedBeats.add(step.beatId ? `beat:${step.beatId}` : `link:${step.linkId}`)
    }
    for (const link of activeLinks.value.values()) link.animating = false
    activeSkillBubble.value = null
    if (!reducedLive) {
      fieldScene.value = undefined
      tabletopCues.value = []
      finishReadBarriers()
    }
    valueChips.value = []
    statusChanges.value = []
    formChanges.value = []
    deckFlights.value = []
    handFlights.value = []
    stoneFlights.value = []
    if (!reducedLive) moraleChanges.value = []
    turnBanner.value = null
    nextReadyAt = at
    isPlaying.value = false
  }

  /**
   * 跳过积压：标签页在后台时 rAF 暂停而 WebSocket 照常入队，切回来会把离开期间的动作逐个补播。
   * 已过时（入队超过 staleMs）的步骤与最近一个动作之前的步骤立即结算：留场 / 连线 / 历史照常更新，
   * 瞬时特效不播放。只有刚到达的最近一个动作留在队列里正常播放。
   */
  function fastForward(at: number = now(), staleMs: number = STALE_BACKLOG_MS) {
    const items = queue.value
    let lastMark = -1
    for (let i = items.length - 1; i >= 0; i -= 1) {
      if (items[i]!.type === 'mark-previous') {
        lastMark = i
        break
      }
    }
    let firstFresh = items.length
    for (let i = 0; i < items.length; i += 1) {
      const arrived = arrivedAt.get(toRaw(items[i]!))
      if (arrived === undefined || at - arrived < staleMs) {
        firstFresh = i
        break
      }
    }
    const keepFrom = Math.max(lastMark, firstFresh)
    if (keepFrom <= 0) {
      if (responsePlay) setResponsePlay(responsePlay)
      return
    }
    const skipped = items.slice(0, keepFrom)
    queue.value = items.slice(keepFrom)
    // scale = 0：瞬时特效的过期时间就是 at，下面立即清掉，不会闪出来
    for (const step of skipped) applyStep(step, at, 0)
    expireTransient(at)
    nextReadyAt = at
    if (queue.value.length === 0) isPlaying.value = false
    if (responsePlay) setResponsePlay(responsePlay)
  }

  function setSpeed(multiplier: number) {
    settings.setSpeed(multiplier)
  }

  function reset() {
    retireField()
    retiredFields.clear()
    attackModifiers.value = {}
    recoveringCue = 0
    recoveredMs = 0
    responsePlay = undefined
    responseRead.value = 'unbound'
    queue.value = []
    activeLinks.value.clear()
    activeSkillBubble.value = null
    tabletopCues.value = []
    valueChips.value = []
    statusChanges.value = []
    formChanges.value = []
    deckFlights.value = []
    handFlights.value = []
    stoneFlights.value = []
    moraleChanges.value = []
    stageRows.value = []
    previousAction.value = null
    historyChips.value = []
    chainArchive.value = []
    turnBanner.value = null
    isPlaying.value = false
    nextReadyAt = 0
    turnBannerExpiresAt = 0
    previousSummary = ''
    seq = 0
    visibleBeforeEvent.clear()
    completedEventIds.value = new Set()
    lastCompletedEventId.value = 0
    clockAt.value = 0
    activeMotionScale.value = 1
    soundedBeats.clear()
  }

  return {
    queue,
    activeLinks,
    attackModifiers,
    setAttackModifiers,
    tabletopCues: visibleTabletopCues,
    fieldScene,
    clockAt,
    activeSkillBubble,
    valueChips,
    statusChanges,
    formChanges,
    deckFlights,
    handFlights,
    stoneFlights,
    stageRows,
    previousAction,
    historyChips,
    chainArchive,
    turnBanner,
    moraleChanges,
    isPlaying,
    speedMultiplier,
    effectiveSpeed,
    activeMotionScale,
    remainingDurationMs,
    lastCompletedEventId,
    pendingCount,
    enqueue,
    updatePublicCards,
    updateSkillForms,
    setResponsePlay,
    recoverDroppedFrame,
    updateCombatResult,
    responseRead,
    attachEventBarrier,
    hasCompletedEvent,
    hasPendingEvent,
    settleThroughEvent,
    tick,
    fastForward,
    flushStatic,
    archiveCurrentAction,
    reset,
    setSpeed,
  }
})

// ---------------------------------------------------------------------------
// ActionFlowDTO -> AtomicStep[]
// ---------------------------------------------------------------------------

const PHASE_VERB: Record<string, string> = {
  attack: '攻击',
  counter: '应战',
  defend: '防御',
  shield: '圣盾',
  magic: '法术',
  missile: '魔弹传递',
  missile_end: '魔弹终止',
  skill: '技能',
  effect: '效果',
  take: '承受',
  extra_action: '额外行动',
  special: '特殊',
}

function normalizePhase(phase: string | undefined): string {
  const value = (phase || '').trim().toLowerCase()
  if (value === 'respond') return 'counter'
  if (value === 'defense') return 'defend'
  if (value === 'damage') return 'take'
  if (value === 'field_effect') return 'effect'
  return value
}

export function linkColorForPhase(phase: string | undefined, damageType?: string): LinkColor {
  if ((damageType || '').toLowerCase() === 'heal') return 'heal'
  switch (normalizePhase(phase)) {
    case 'attack':
    case 'counter':
    case 'defend':
    case 'shield':
    case 'take':
      return 'attack'
    case 'missile':
    case 'missile_end':
    case 'magic':
      return 'magic'
    case 'skill':
    case 'effect':
      return 'skill'
    default:
      return 'grey'
  }
}

function phaseVerb(phase: string | undefined): string {
  return PHASE_VERB[normalizePhase(phase)] || '行动'
}

/** Role name is the primary label; player name is secondary: "封印师（测试玩家5）". */
export function playerLabel(id: string | undefined, playerNameFn: (id: string) => string, roleNameFn: (id: string) => string): string {
  if (!id) return ''
  const name = playerNameFn(id) || id
  const role = roleNameFn(id)
  if (!role || role === name) return name
  return `${role}（${name}）`
}

function playerHtml(id: string | undefined, playerNameFn: (id: string) => string, roleNameFn: (id: string) => string): string {
  const label = playerLabel(id, playerNameFn, roleNameFn)
  return label ? `<b>${escapeHtml(label)}</b>` : ''
}

function firstCardName(cards: Card[] | undefined): string {
  return cards?.find((card) => card?.name)?.name || ''
}

export function edgeEnd(edge: ActionFlowEdgeDTO): { text: string; style: LinkEndStyle } | null {
  const settlement = settlementOf(edge)
  const outcome = (edge.outcome || '').toLowerCase()
  const phase = normalizePhase(edge.phase)
  const damage = settlement?.status === 'pending' ? 0 : settlement?.final_damage ?? edge.damage ?? 0
  if (phase === 'missile') {
    if (outcome === 'passed') return { text: '已传递', style: 'blocked' }
    if (outcome === 'ended') return { text: '传递终止', style: 'blocked' }
    if (outcome === 'blocked') return { text: edge.outcome_reason === 'shield' ? '圣盾截断魔弹' : '圣光截断魔弹', style: 'blocked' }
    if (outcome === 'hit') return { text: '承受魔弹', style: 'hit' }
  }
  if (outcome === 'miss' || edge.label === '未命中') return { text: '未命中', style: 'miss' }
  if ((edge.damage_type || '').toLowerCase() === 'heal') return { text: damage > 0 ? `+${damage}` : '治疗', style: 'heal' }
  if (phase === 'defend' || phase === 'shield') return { text: phase === 'shield' ? '圣盾抵挡' : '抵挡', style: 'blocked' }
  if (outcome === 'hit' || damage > 0 || settlement?.kind === 'damage' && typeof settlement.final_damage === 'number') {
    return { text: damage > 0 ? `${damage}伤害` : '命中', style: 'hit' }
  }
  return null
}

/** 技能节点上公开展示的牌（服务端只挂非隐藏的展示牌），只保留战斗链需要的字段。 */
function revealedCards(node: ActionFlowNodeDTO): Pick<Card, 'name' | 'element' | 'type' | 'faction'>[] {
  return (node.cards || [])
    .filter((c) => c?.name)
    .map((c) => ({ name: c.name, element: c.element, type: c.type, faction: c.faction }))
}

export function nodeSteps(
  node: ActionFlowNodeDTO,
  playerNameFn: (id: string) => string,
  roleNameFn: (id: string) => string,
): AtomicStep[] {
  const kind = (node.kind || '').toLowerCase()
  const label = node.skill_name || node.label || node.effect_text || ''
  const publicCards = tabletopPublicCards(node.public_cards)
  const actor = playerHtml(node.actor_user_id, playerNameFn, roleNameFn)
  const targets = (node.target_user_ids || [])
    .map((id) => playerHtml(id, playerNameFn, roleNameFn))
    .filter(Boolean)
    .join('、')
  const steps: AtomicStep[] = []

  if (kind === 'skill') {
    const skillName = node.skill_name || node.label || '技能'
    const gameInitial = node.timing === 'game.initial'
    const skillId = node.skill_id || ''
    const spec = skillId ? SKILL_ANIMATION_MAP[skillId] : undefined
    const opening: SkillOpening = spec?.opening ?? 'active'
    const targetIds = (node.target_user_ids || []).filter(Boolean)
    const result = skillResult(node, (id) => playerLabel(id, playerNameFn, roleNameFn))
    if (node.actor_user_id && spec?.ruleOnly && publicCards.length) {
      steps.push({ type: 'tabletop-play', action: {
        kind: 'skill', skillStage: 'cards', skillId, causeId: node.cause_id, label: skillName, targetMode: 'self',
        fromPlayerId: node.actor_user_id, toPlayerId: node.actor_user_id, publicCards,
      } })
    } else if (node.actor_user_id && !spec?.ruleOnly && !spec?.attackModifier) {
      steps.push({
        type: 'skill-bubble',
        playerId: node.actor_user_id,
        skillName,
        effectText: node.effect_text || '',
        gameInitial,
        complexCost: result.costs.length > 1,
        duration: TABLETOP_MS.active,
        opening,
        skillId,
        element: spec?.element,
        effects: spec?.effects ?? [],
        targetIds,
        ...(publicCards.some(card => card.reason !== 'discard') ? { publicCards: publicCards.filter(card => card.reason !== 'discard') } : {}),
        ...(node.group_targets ? { groupTargets: true } : {}),
        outcome: nodeSkillResult(node, playerNameFn, roleNameFn).outcome,
        causeId: node.cause_id || '',
        ...(spec?.signature ? { signature: true } : {}),
      })
    }
    const outcome = skillResultSummary(result, { skipTransfers: true })
    const cost = result.costs.map((item) => item.text).join(' · ')
    // 叙事行文字仍写全（含“暗杀者 交来 1 张”），节点上的流动另画头像行
    const narrated = skillResultSummary(result)
    const toward = targets ? ` → ${targets}` : ''
    const detail = narrated ? `：${escapeHtml(narrated)}` : node.effect_text ? `：${escapeHtml(node.effect_text)}` : ''
    steps.push({
      type: 'narration-row',
      html: `${actor} 发动【${escapeHtml(skillName)}】${toward}${detail}`.trim(),
      tag: gameInitial ? '开局被动' : '技能',
      tagColor: 'skill',
      skill: {
        gameInitial,
        settlement: settlementOf(node),
        skillId,
        skillName,
        actorId: node.actor_user_id || '',
        targetIds,
        opening,
        element: spec?.element,
        effects: spec?.effects ?? [],
        outcome,
        cost,
        effectText: node.effect_text || '',
        causeId: node.cause_id || '',
        ...(publicCards.length ? { publicCards } : {}),
        ...(result.transfers.length ? { transfers: result.transfers } : {}),
        ...(revealedCards(node).length ? { revealed: revealedCards(node) } : {}),
      },
    })
  } else if ((kind === 'effect' || kind === 'extra_action') && label) {
    const tag = kind === 'extra_action' ? '额外行动' : '效果'
    const toward = targets ? ` → ${targets}` : ''
    const card = node.cards?.find((c) => c?.name)
    steps.push({
      type: 'narration-row',
      html: `${actor ? `${actor} ` : ''}${escapeHtml(label)}${toward}`,
      tag,
      tagColor: kind === 'extra_action' ? 'grey' : 'skill',
      effect: {
        actorId: node.actor_user_id || '',
        targetIds: (node.target_user_ids || []).filter(Boolean),
        label,
        ...(publicCards.length ? { publicCards } : {}),
        ...(card ? { card: { name: card.name, element: card.element, type: card.type, faction: card.faction } } : {}),
        kind: kind === 'extra_action' ? 'extra_action' : 'effect',
      },
    })
  }
  // 'card' / 'action' nodes are represented by their edges; nothing extra to show.

  steps.push(...nodeDamageSteps(node))
  return steps
}

/** 技能节点的结果文案（供结果后到时就地更新）。 */
/**
 * 技能节点上新出现的手牌流动 → 飞牌步骤。shown 记录每条流动已经飞过的张数
 * （交牌人逐个确认，同一节点的结果分几次到达），只飞增量。
 */
export function handFlightSteps(node: ActionFlowNodeDTO, shown: Map<string, number>): AtomicStep[] {
  const steps: AtomicStep[] = []
  for (const transfer of handTransfers(node)) {
    const key = `${transfer.from}>${transfer.to}`
    const already = shown.get(key) ?? 0
    if (transfer.count <= already) continue
    shown.set(key, transfer.count)
    steps.push({ type: 'hand-flight', fromPlayerId: transfer.from, toPlayerId: transfer.to, count: transfer.count - already })
  }
  return steps
}

export function nodeSkillResult(
  node: ActionFlowNodeDTO,
  playerNameFn: (id: string) => string,
  roleNameFn: (id: string) => string,
): { outcome: string; cost: string; revealed?: NarrationSkill['revealed']; transfers?: HandTransfer[]; settlement?: PresentationSettlement } {
  const result = skillResult(node, (id) => playerLabel(id, playerNameFn, roleNameFn))
  const revealed = revealedCards(node)
  return {
    settlement: settlementOf(node),
    outcome: skillResultSummary(result, { skipTransfers: true }),
    ...(result.transfers.length ? { transfers: result.transfers } : {}),
    cost: result.costs.map((item) => item.text).join(' · '),
    // 展示的牌常晚于技能宣言到达（先宣言、后弃牌展示），随结果一起就地更新到技能节点上
    ...(revealed.length ? { revealed } : {}),
  }
}

/** Damage / heal chips for a node's targets (empty when the node carries no damage). */
export function nodeDamageSteps(node: ActionFlowNodeDTO): AtomicStep[] {
  const settlement = settlementOf(node)
  const damage = settlement?.status === 'pending' ? 0 : settlement?.final_damage ?? node.damage ?? 0
  if (damage <= 0) return []
  const heal = (node.damage_type || '').toLowerCase() === 'heal'
  return (node.target_user_ids || []).map(
    (targetId): AtomicStep => ({
      type: 'value-chip',
      playerId: targetId,
      text: heal ? `+${damage}` : `-${damage}`,
      color: heal ? 'heal' : 'damage',
    }),
  )
}

export function flowLinkId(flowId: string, edgeId: string): string {
  return `${flowId}:${edgeId}`
}

/** Steps that introduce an edge: link + flowing animation + narration row. */
/**
 * Public state deltas → stage beats: +N 治疗 lands as a heal number; a status, cover card or
 * token change becomes a mark that flies from the acting player into the target's seat
 * (or fades out of it when removed). Gems, hand counts etc. are left to the board itself.
 */
const TEAM_STONE: Record<string, 'gem' | 'crystal'> = { team_gem: 'gem', team_crystal: 'crystal' }
const PLAYER_STONE: Record<string, 'gem' | 'crystal'> = { player_gem: 'gem', player_crystal: 'crystal' }

/**
 * 阵营战绩区的宝石 / 水晶变化 → 飞行动画。
 *   - 阵营增加：从行动者座位飞向该阵营栏（攻击命中、地下法则……）。
 *   - 阵营减少且同批有玩家同种星石增加：从阵营栏飞向该玩家（提炼）。
 * 只是阵营减少（技能消耗阵营星石）不飞，避免和座位上的消耗提示重复。
 */
function stoneFlightSteps(deltas: TimelineDelta[], actorId?: string): AtomicStep[] {
  const steps: AtomicStep[] = []
  for (const delta of deltas) {
    const stone = TEAM_STONE[delta.type]
    const value = delta.value ?? 0
    if (!stone || !delta.camp || value === 0) continue
    if (value > 0) {
      if (actorId) steps.push({ type: 'stone-flight', playerId: actorId, camp: delta.camp, stone, count: value, toCamp: true })
      continue
    }
    const receiver = deltas.find((d) => PLAYER_STONE[d.type] === stone && (d.value ?? 0) > 0 && d.camp === delta.camp && d.target_user_id)
    if (receiver?.target_user_id) {
      steps.push({ type: 'stone-flight', playerId: receiver.target_user_id, camp: delta.camp, stone, count: -value, toCamp: false })
    }
  }
  return steps
}

/** @param element 引起这批变化的技能元素（来自因果技能的动画映射），给形态光焰着色。 */
const CAMP_LABEL: Record<string, string> = { Red: '红方', Blue: '蓝方' }

const CAMP_RESOURCE_LABEL: Record<string, string> = { team_gem: '红宝石', team_crystal: '蓝水晶', team_cup: '星杯' }

/**
 * 阵营战绩区资源变化（红宝石 / 蓝水晶 / 星杯）：同一阵营同一批合成一行，写进叙述 / 战斗链。
 * 例："蓝方战绩区 红宝石 +1 · 蓝水晶 +1"。合成星杯时宝石 / 水晶减少也照实写出。
 */
function campResourceSteps(deltas: TimelineDelta[]): AtomicStep[] {
  // 固定顺序：红宝石 → 蓝水晶 → 星杯（服务端差值顺序不稳定）
  const byCamp = new Map<string, Map<string, number>>()
  for (const delta of deltas) {
    if (!CAMP_RESOURCE_LABEL[delta.type] || !delta.camp) continue
    const value = delta.value ?? (delta.after ?? 0) - (delta.before ?? 0)
    if (value === 0) continue
    const totals = byCamp.get(delta.camp) || new Map<string, number>()
    totals.set(delta.type, (totals.get(delta.type) ?? 0) + value)
    byCamp.set(delta.camp, totals)
  }
  const steps: AtomicStep[] = []
  for (const [campKey, totals] of byCamp) {
    const parts = Object.keys(CAMP_RESOURCE_LABEL)
      .filter((type) => totals.has(type))
      .map((type) => {
        const value = totals.get(type)!
        return `${CAMP_RESOURCE_LABEL[type]} ${value > 0 ? '+' : ''}${value}`
      })
    const camp = CAMP_LABEL[campKey] || escapeHtml(campKey)
    steps.push({ type: 'narration-row', html: `${camp}战绩区 ${parts.join(' · ')}`, tag: '资源', tagColor: 'heal' })
  }
  return steps
}

/** 士气下降的原因（来自引擎 morale_loss 标记）；camp → "吟游诗人爆牌 · 凋零"。 */
export type MoraleCauses = Partial<Record<string, string>>

/** 阵营士气下降：写进叙述 / 战斗链（"红方士气 15 → 13（吟游诗人爆牌）"），士气上升（极少见）同样记录。 */
function moraleSteps(deltas: TimelineDelta[], causes: MoraleCauses = {}): AtomicStep[] {
  const steps: AtomicStep[] = []
  for (const delta of deltas) {
    // 阵营级差值（服务端 scope 为 "team"），按 camp 区分红 / 蓝
    if (delta.type !== 'morale' || !delta.camp) continue
    const before = delta.before ?? 0
    const after = delta.after ?? 0
    if (before === after) continue
    const camp = CAMP_LABEL[delta.camp || ''] || escapeHtml(delta.camp || '')
    const cause = after < before ? causes[delta.camp] : ''
    steps.push({ type: 'morale-change', camp: delta.camp, before, after, cause, beatId: `morale:${delta.camp}:${before}:${after}` })
    steps.push({
      type: 'narration-row',
      html: `${camp}士气 ${before} → ${after}${cause ? `（${escapeHtml(cause)}）` : ''}`,
      tag: '士气',
      tagColor: after < before ? 'attack' : 'heal',
    })
  }
  return steps
}

export function deltaSteps(deltas: TimelineDelta[], actorId?: string, element?: string, moraleCauses?: MoraleCauses): AtomicStep[] {
  const steps: AtomicStep[] = []
  // 模板 4（资源型）：同一批里从牌库放到某座位的盖牌（牌库数量同时减少）合成一次“牌背飞入”。
  const deckDrawn = deltas.some((delta) => delta.type === 'deck_count' && (delta.value ?? 0) < 0)
  const coverPlaced = new Map<string, { count: number; coverKey: string }>()
  const changingForm = new Set(deltas.filter(delta => delta.type === 'form').map(delta => delta.target_user_id))
  steps.push(...stoneFlightSteps(deltas, actorId))
  steps.push(...moraleSteps(deltas, moraleCauses))
  steps.push(...campResourceSteps(deltas))
  for (const delta of deltas) {
    const target = delta.target_user_id || ''
    if (!target) continue
    const value = delta.value ?? 0
    if (delta.type === 'heal' && value !== 0) {
      steps.push({ type: 'value-chip', playerId: target, text: value > 0 ? `+${value}` : `治疗 ${value}`, color: value > 0 ? 'heal' : 'neutral' })
      continue
    }
    // 模板 5（自身形态型）：进入 / 脱离形态。
    if (delta.type === 'form') {
      const form = delta.after_text || ''
      steps.push({ type: 'form-change', playerId: target, form, ...(delta.before_text ? { previousForm: delta.before_text } : {}), label: form ? formLabel(form) || '新形态' : formLabel(delta.before_text) || '形态', ...(element ? { element } : {}) })
      continue
    }
    // Named forms already include the change of posture.
    if (delta.type === 'orientation' && changingForm.has(target)) continue
    const stateText = publicStateChange(delta)
    if (stateText) {
      steps.push({ type: 'value-chip', playerId: target, text: stateText, color: 'neutral' })
      continue
    }
    if (delta.type === 'player_gem' || delta.type === 'player_crystal') {
      if (value) {
        const stone = delta.type === 'player_gem' ? '宝石' : '水晶'
        steps.push({ type: 'value-chip', playerId: target, text: `${stone} ${value > 0 ? '+' : ''}${value}`, color: value > 0 ? 'gain' : 'neutral' })
      }
      continue
    }
    if (deckDrawn && delta.type === 'field_card_added' && delta.field_card?.mode === 'Cover' && COVER_MARKS[delta.field_card.effect || '']) {
      const entry = coverPlaced.get(target) ?? { count: 0, coverKey: delta.field_card.effect || '' }
      entry.count += 1
      coverPlaced.set(target, entry)
    }
    let statusKey = ''
    let added = false
    let markKind: MarkKind = 'status'
    let amount: number | undefined
    if (delta.type === 'field_card_added' || delta.type === 'field_card_removed') {
      const card = delta.field_card
      statusKey = card?.effect || ''
      added = delta.type === 'field_card_added'
      markKind = card?.mode === 'Cover' ? 'cover' : 'status'
      if (markKind === 'status' && !STATUS_MARKS[statusKey]) continue
      if (markKind === 'cover' && !COVER_MARKS[statusKey]) continue
    } else if (delta.type === 'status' && delta.field?.startsWith('status:')) {
      statusKey = delta.field.slice('status:'.length)
      added = value > 0
      if (!STATUS_MARKS[statusKey]) continue
    } else if (delta.type === 'token' && delta.field && value !== 0) {
      // field = "token:<key>" or "indicator:<key>"
      statusKey = delta.field.slice(delta.field.indexOf(':') + 1)
      if (COVER_COUNT_TOKEN_KEYS.has(statusKey)) continue
      if (!TOKEN_MARKS[statusKey]) {
        const label = !HIDDEN_TOKEN_KEYS.has(statusKey) && TOKEN_DISPLAY[statusKey]?.label
        if (label) steps.push({ type: 'value-chip', playerId: target, color: 'neutral', text: label + (value > 0 ? ' +' : ' ') + value })
        continue
      }
      markKind = 'token'
      added = value > 0
      amount = value
    }
    if (!statusKey) continue
    steps.push({
      type: 'status-change',
      playerId: target,
      statusKey,
      added,
      ...(markKind !== 'status' ? { markKind } : {}),
      ...(amount !== undefined ? { amount } : {}),
      ...(added && actorId && actorId !== target ? { fromPlayerId: actorId } : {}),
    })
  }
  // 牌背先飞入、徽章随后落定：把 deck-to-seat 放在同座位第一个盖牌徽章之前。
  for (const [playerId, { count, coverKey }] of coverPlaced) {
    const flight: AtomicStep = { type: 'deck-to-seat', playerId, count, coverKey }
    const index = steps.findIndex((step) => step.type === 'status-change' && step.playerId === playerId && step.markKind === 'cover')
    if (index < 0) steps.push(flight)
    else steps.splice(index, 0, flight)
  }
  return steps
}

export function edgeStartSteps(
  flowId: string,
  edge: ActionFlowEdgeDTO,
  playerNameFn: (id: string) => string,
  roleNameFn: (id: string) => string,
  cardImageFn?: (card: Card) => string | undefined,
): AtomicStep[] {
  if (isSelfResolveEdge(edge)) {
    // A self skill edge is only the anchor of the skill node, which narrates itself.
    if (normalizePhase(edge.phase) === 'skill') return []
    // 承受结算只记一行叙事，不画线；结果（伤害数值）由 edgeResolveSteps 标到目标身上
    const victim = edge.to_user_id || edge.from_user_id
    const who = playerHtml(victim, playerNameFn, roleNameFn)
    if (!who) return []
    const take: NarrationTake | undefined =
      normalizePhase(edge.phase) === 'take'
        ? {
            settlement: settlementOf(edge),
            playerId: victim,
            sourceId: edge.from_user_id || '',
            linkId: flowLinkId(flowId, edge.id),
            damage: edge.damage ?? 0,
            heal: (edge.damage_type || '').toLowerCase() === 'heal',
          }
        : undefined
    return [{ type: 'narration-row', html: `${who} ${phaseVerb(edge.phase)}`, tag: phaseVerb(edge.phase), tagColor: 'grey', ...(take ? { take } : {}) }]
  }
  const linkId = flowLinkId(flowId, edge.id)
  const color = linkColorForPhase(edge.phase, edge.damage_type)
  const verb = phaseVerb(edge.phase)
  const cardName = firstCardName(edge.cards)
  const firstCard = edge.cards?.[0]
  const label = edge.label || (cardName ? `${verb}·${cardName}` : verb)

  const link: AtomicStep = {
    type: 'link',
    linkId,
    fromPlayerId: edge.from_user_id,
    toPlayerId: edge.to_user_id,
    color,
    label,
  }
  const imageUrl = firstCard && cardImageFn ? cardImageFn(firstCard) : undefined
  if (imageUrl) link.cardImageUrl = imageUrl
  if (firstCard?.element) link.element = firstCard.element

  const from = playerHtml(edge.from_user_id, playerNameFn, roleNameFn)
  const to = playerHtml(edge.to_user_id, playerNameFn, roleNameFn)
  const cardHtml = cardName ? ` 【${escapeHtml(cardName)}】` : ''
  // 技能连线只是技能节点的锚点：画线，但不在战斗链里另起一张“技能”牌（技能节点自己会叙述）。
  if (normalizePhase(edge.phase) === 'skill' && !firstCard) {
    return [link, { type: 'link-animate', linkId, active: true }]
  }
  return [
    link,
    { type: 'link-animate', linkId, active: true },
    {
      type: 'narration-row',
      html: `${from} → ${to}${cardHtml}`,
      tag: verb,
      tagColor: color,
      chain: {
        settlement: settlementOf(edge),
        linkId,
        ...(edge.public_cards?.length ? { publicCards: tabletopPublicCards(edge.public_cards) } : {}),
        fromPlayerId: edge.from_user_id,
        toPlayerId: edge.to_user_id,
        verb,
        card: firstCard
          ? {
              name: firstCard.name,
              element: firstCard.element,
              type: firstCard.type,
              faction: firstCard.faction,
              ...(typeof firstCard.damage === 'number' ? { damage: firstCard.damage } : {}),
            }
          : undefined,
      },
    },
  ]
}

/** Steps that resolve an edge: stop flowing, result marker, damage/heal chip. */
/** 承受/自身结算类边（from === to 或 phase=take）：不单独画线，结果标到目标身上。 */
export function isSelfResolveEdge(edge: ActionFlowEdgeDTO): boolean {
  return normalizePhase(edge.phase) === 'take' || (!!edge.from_user_id && edge.from_user_id === edge.to_user_id)
}

/**
 * Steps that resolve an edge: stop flowing + result marker at the link end, then the
 * damage/heal impact number on the target seat.
 */
export function edgeResolveSteps(flowId: string, edge: ActionFlowEdgeDTO): AtomicStep[] {
  const settlement = settlementOf(edge)
  const damage = settlement?.status === 'pending' ? 0 : settlement?.final_damage ?? edge.damage ?? 0
  const heal = (edge.damage_type || '').toLowerCase() === 'heal'
  if (isSelfResolveEdge(edge)) {
    if (damage > 0 && edge.to_user_id) {
      const steps: AtomicStep[] = [{ type: 'value-chip', playerId: edge.to_user_id, text: heal ? `+${damage}` : `-${damage}`, color: heal ? 'heal' : 'damage' }]
      if (normalizePhase(edge.phase) === 'take') steps.push({ type: 'take-result', linkId: flowLinkId(flowId, edge.id), damage, heal, settlement })
      return steps
    }
    if (settlement && normalizePhase(edge.phase) === 'take') {
      return [{ type: 'take-result', linkId: flowLinkId(flowId, edge.id), damage: settlement.final_damage ?? 0, heal, settlement }]
    }
    return []
  }
  const linkId = flowLinkId(flowId, edge.id)
  const steps: AtomicStep[] = [{ type: 'link-animate', linkId, active: false }]
  const end = edgeEnd(edge)
  if (end) steps.push({ type: 'link-end', linkId, text: end.text, style: end.style, settlement })
  // The impact number lands on the target seat right after the strike resolves.
  if (damage > 0 && edge.to_user_id && end && (end.style === 'hit' || end.style === 'heal')) {
    steps.push({ type: 'value-chip', playerId: edge.to_user_id, text: heal ? `+${damage}` : `-${damage}`, color: heal ? 'heal' : 'damage' })
  }
  return steps
}

/** Narration rows from flow logs; used only when edges/nodes produce no narration. */
export function flowLogSteps(flow: ActionFlowDTO, logs: ActionFlowDTO['logs'] = flow.logs): AtomicStep[] {
  const steps: AtomicStep[] = []
  for (const log of [...(logs || [])].sort((a, b) => a.order - b.order)) {
    if (!log.text?.trim()) continue
    steps.push({ type: 'narration-row', html: escapeHtml(log.text), tag: phaseVerb(flow.action_type), tagColor: linkColorForPhase(flow.action_type) })
  }
  return steps
}

/**
 * Convert one ActionFlowDTO into ordered stage steps.
 *
 * Order: mark the previous action, then for each edge (by `order`):
 * link -> flowing animation -> anchored node beats -> result marker -> damage chip.
 * Unanchored nodes play after all edges. Flow logs are only used as a fallback when
 * edges/nodes produce no narration (the backend builds logs from the same edges/nodes).
 *
 * `cardImageFn` is optional: links get `cardImageUrl` only when the caller supplies one.
 * For incremental playback of re-sent flows see network/stageQueueBridge.ts.
 */
export function actionFlowToSteps(
  flow: ActionFlowDTO,
  playerNameFn: (id: string) => string,
  roleNameFn: (id: string) => string,
  cardImageFn?: (card: Card) => string | undefined,
): AtomicStep[] {
  const steps: AtomicStep[] = [{ type: 'mark-previous' }]
  const edges = [...(flow.edges || [])].sort((a, b) => a.order - b.order)
  const nodes = [...(flow.nodes || [])].sort((a, b) => a.order - b.order)
  const edgeIds = new Set(edges.map((edge) => edge.id))
  const anchoredNodes = new Map<string, ActionFlowNodeDTO[]>()
  const freeNodes: ActionFlowNodeDTO[] = []
  for (const node of nodes) {
    if (node.anchor_edge_id && edgeIds.has(node.anchor_edge_id)) {
      const list = anchoredNodes.get(node.anchor_edge_id) || []
      list.push(node)
      anchoredNodes.set(node.anchor_edge_id, list)
    } else {
      freeNodes.push(node)
    }
  }

  for (const edge of edges) {
    steps.push(...edgeStartSteps(flow.flow_id, edge, playerNameFn, roleNameFn, cardImageFn))
    for (const node of anchoredNodes.get(edge.id) || []) {
      steps.push(...nodeSteps(node, playerNameFn, roleNameFn))
    }
    steps.push(...edgeResolveSteps(flow.flow_id, edge))
  }
  for (const node of freeNodes) {
    steps.push(...nodeSteps(node, playerNameFn, roleNameFn))
  }
  if (!steps.some((step) => step.type === 'narration-row')) {
    steps.push(...flowLogSteps(flow))
  }

  // Only the leading mark-previous: nothing to play.
  return steps.length > 1 ? steps : []
}
