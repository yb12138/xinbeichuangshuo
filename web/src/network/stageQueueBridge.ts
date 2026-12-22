import { visibleFieldDeltas, type fieldScenes } from '../stores/fieldScenes'
import type { BattleScene } from '../stores/battleScenes'
import { skillFormChanges } from '../constants/forms'
import { combatVerdict } from '../constants/combatVerdict'
import { actionTransitionSteps, hasPublicVisibility, isStatusAddition, fieldPlacementSteps } from './actionTransitionSteps'
import { tabletopPublicCards, type TabletopPublicCard } from '../constants/tabletopPublicCards'
import { SKILL_ANIMATION_MAP } from '../constants/skillAnimationMap'
import { TABLETOP_MS } from '../constants/battlePacing'
import { isGroupSkill, tabletopTargetMode } from '../constants/tabletopTargets'
import { hasPrintedCardArt } from '../constants/cardArt'
import type { ActionFlowCardDTO } from '../types/generated'
import type { Card } from '../types/game'
import type { ActionFlowDTO, ActionFlowEdgeDTO, ActionFlowNodeDTO, TimelineEvent, TimelineNotifyPayload } from './protocol'
import {
  deltaSteps,
  edgeEnd,
  edgeResolveSteps,
  edgeStartSteps,
  escapeHtml,
  flowLinkId,
  isSelfResolveEdge,
  flowLogSteps,
  handFlightSteps,
  linkColorForPhase,
  nodeDamageSteps,
  nodeSkillResult,
  nodeSteps,
  type AtomicStep,
  type MoraleCauses,
  type TabletopCue,
  type TabletopAction,
  type useStageQueueStore,
} from '../stores/stageQueue.store'

/**
 * Bridges NotifyTimeline payloads into the stage queue.
 *
 * The backend re-sends the FULL rebuilt `action_flows` graph on every timeline message,
 * so this bridge is incremental: per flow_id it remembers which edges / nodes / outcomes
 * were already enqueued and only enqueues the delta.
 */

export type StageQueue = Pick<ReturnType<typeof useStageQueueStore>, 'enqueue' | 'reset'> & {
  /** 该事件之前的步骤都已入队。附上原始事件，让导演按它的差值推进台面数值。 */
  attachEventBarrier?: (eventId: number, event?: TimelineEvent) => void
} & Partial<Pick<ReturnType<typeof useStageQueueStore>, 'flushStatic' | 'updatePublicCards' | 'updateSkillForms' | 'setResponsePlay' | 'updateCombatResult' | 'setAttackModifiers'>>

export interface StageQueueBridgeDeps {
  stageQueue: StageQueue
  playerName: (id: string) => string
  roleName: (id: string) => string
  cardImage?: (card: Card) => string | undefined
  fieldIndex?: (turn: number) => ReturnType<typeof fieldScenes> | undefined
  /** 玩家所属阵营（"Red" / "Blue"），用于把士气下降的原因对到正确的阵营。 */
  playerCamp?: (id: string) => string
}

interface EdgeMemory {
  /** Serialized edgeEnd() already shown ('' = none yet). */
  endKey: string
  /** Damage value already shown as a chip (0 = none yet). */
  damage: number
  /** Whether the "flowing" animation has been stopped for this link. */
  settled: boolean
  modifierKey?: string
  publicCardsKey?: string
  latestSeq?: number
  settlementKey?: string
  verdictKey?: string
  resolvedSeq?: number
}

interface FlowMemory {
  edges: Map<string, EdgeMemory>
  playedCards: Set<string>
  /** node id -> damage already shown as chips. */
  nodes: Map<string, number>
  /** node id -> skill result text already shown (cause-backed skill nodes). */
  results: Map<string, string>
  /** Every explicitly announced target of this cast, including ones chosen after payment. */
  cardSeq: Map<string, number>
  skillCards: Map<string, TabletopPublicCard[]>
  skillTargets: Map<string, Set<string>>
  confirmedTargets: Map<string, string[]>
  /** node id -> 已经飞过的手牌流动张数（from>to → count）。 */
  handFlights: Map<string, Map<string, number>>
  logOrders: Set<number>
  /** Acting player of the flow; state deltas carry no actor, so status icons fly from here. */
  actorId: string
  narrated: boolean
  /** True once the flow produced its first step (and its mark-previous was enqueued). */
  started: boolean
  /** 本行动里各玩家已到达的状态差值（每条时间线只带一个事件，特殊行动的后果要跨消息累计）。 */
  playerDeltas: Map<string, Map<string, number>>
  /** 本行动里已经出现过的阵营资源差值事件 id（特殊行动节点要排在它们前面）。 */
  campResourceEventIds: Set<number>
}

const SPECIAL_ACTION_LABEL: Record<string, string> = { buy: '购买', synthesize: '合成', extract: '提炼' }

/** 引擎给特殊行动的 action_id 加了类型后缀（"nw-t2-p1-a1-buy"）。 */
function isSpecialActionId(actionId: string): boolean {
  return /-(buy|synthesize|extract)$/i.test(actionId)
}

/** 特殊行动后果里只统计这几项（按服务端状态差值类型）。 */
const PLAYER_OUTCOME_LABEL: Record<string, string> = { hand_count: '手牌', player_gem: '宝石', player_crystal: '水晶' }

/** Edges that wait for a response keep flowing until an outcome arrives. */
function awaitsResponse(edge: ActionFlowEdgeDTO): boolean {
  if (isSelfResolveEdge(edge)) return false
  const color = linkColorForPhase(edge.phase, edge.damage_type)
  return (color === 'attack' || color === 'magic') && !edgeEnd(edge) && !(edge.damage && edge.damage > 0)
}

function endKeyOf(edge: ActionFlowEdgeDTO): string {
  const end = edgeEnd(edge)
  return end ? `${end.style}|${end.text}` : ''
}

/** On replay, drop transient beats and zero every hold so the final state applies immediately. */
const REPLAY_DROPPED: ReadonlySet<AtomicStep['type']> = new Set(['tabletop-play', 'skill-bubble', 'value-chip', 'status-change', 'turn-banner', 'morale-change', 'hand-flight', 'deck-to-seat', 'stone-flight', 'form-change'])

function toReplaySteps(steps: AtomicStep[]): AtomicStep[] {
  return steps
    .filter((step) => !REPLAY_DROPPED.has(step.type) && !(step.type === 'link-animate' && step.active))
    .map((step) => ({ ...step, holdMs: 0 }))
}

export function createStageQueueBridge(deps: StageQueueBridgeDeps) {
  const { stageQueue, playerName, roleName, cardImage, playerCamp } = deps
  const flows = new Map<string, FlowMemory>()
  let fieldIndex: ReturnType<typeof fieldScenes> | undefined
  // Several counter or missile hops can share one action. Only the most recent
  // public play for this pair may be kept on the table for its real prompt.
  const responsePlays = new Map<string, TabletopAction>()
  let waitingKey: string | undefined
  let boundPlay: TabletopAction | undefined
  const responseKey = (actionId: string, source: string, target: string, kind: string) =>
    JSON.stringify([actionId, source, target, kind])
  function waitForResponse(actionId?: string, source?: string, target?: string, kind?: string) {
    waitingKey = actionId && source && target && kind ? responseKey(actionId, source, target, kind) : undefined
    bindPendingPlay()
    return !!waitingKey
  }
  function bindPendingPlay(restore = false) {
    const play = waitingKey ? responsePlays.get(waitingKey) : undefined
    if (boundPlay !== play || (restore && play)) {
      boundPlay = play
      stageQueue.setResponsePlay?.(play)
    }
  }
  // An omitted map in an identified match is a snapshot of everyone in base form.
  const formsByEvent = new Map<number, Record<string, string>>()
  function eventForms(id?: number) {
    return (id && formsByEvent.get(id)) || (hasAuthoritativeEvents ? {} : undefined)
  }
  function withForms(steps: AtomicStep[], forms: TabletopAction['forms']) {
    if (forms) for (const step of steps) {
      if (step.type === 'skill-bubble') step.forms = forms
      if (step.type === 'tabletop-play') step.action.forms = forms
    }
    return steps
  }
  const seenEvents = new Set<number>()
  const publicReveals = new Map<number, NonNullable<TimelineNotifyPayload['events']>[number]>()
  let hasAuthoritativeEvents = false
  let packetSeq = 0
  let currentFlowId: string | null = null
  /**
   * 当前战斗链所属的回合窗口（nw-t{回合}-{玩家}）。同一名玩家这一回合里的每一手（攻击、应战、
   * 回合结束的自动填充…）都接在同一条链上；换到下一名玩家的回合才把整条链收进"上一回合"。
   */
  let currentWindowId: string | null = null

  /** 从 flow / action id 取回合窗口：flow 带了就用，没带时按 "nw-t1-p1-a2-xxx" 截出前缀。 */
  function windowOf(windowId: string | undefined, actionId: string): string {
    if (windowId) return windowId
    const m = /^(nw-t\d+-[^-]+)-a\d+/.exec(actionId)
    return m ? m[1]! : actionId
  }

  /** 新的一手开始：同一回合窗口内继续累积，换了窗口才收起上一回合。 */
  function startAction(flowId: string, windowId: string, batch: AtomicStep[]) {
    if (flowId !== currentFlowId && windowId !== currentWindowId) batch.push({ type: 'mark-previous' })
    currentFlowId = flowId
    currentWindowId = windowId
  }
  /** 引擎在士气差值之前先发 morale_loss 标记说明原因；按阵营暂存，等差值到达时写进士气行。 */
  const pendingMoraleCauses: MoraleCauses = {}

  function memoryFor(flowId: string): FlowMemory {
    const existing = flows.get(flowId)
    if (existing) return existing
    const memory: FlowMemory = {
      edges: new Map(),
      playedCards: new Set(),
      nodes: new Map(),
      results: new Map(),
      skillCards: new Map(),
      cardSeq: new Map(),
      skillTargets: new Map(),
      confirmedTargets: new Map(),
      handFlights: new Map(),
      logOrders: new Set(),
      actorId: '',
      narrated: false,
      started: false,
      playerDeltas: new Map(),
      campResourceEventIds: new Set(),
    }
    flows.set(flowId, memory)
    // Keep deduplication for the whole match: a late result or retransmitted
    // graph must not replay a flow merely because it left the visible history.
    // The match lifecycle calls reset() to release all of this memory.
    return memory
  }

  function nodeHandFlights(node: ActionFlowNodeDTO, shown: Map<string, number>) {
    const steps = handFlightSteps(node, shown)
    // New protocol has actual draw events. Hand-count deltas alone cannot prove a deck draw.
    return hasAuthoritativeEvents ? steps.filter(step => step.type !== 'hand-flight' || !!step.fromPlayerId) : steps
  }

  function nodeDelta(flowId: string, node: ActionFlowNodeDTO, memory: FlowMemory): AtomicStep[] {
    // The rebuilt graph can renumber its nodes when an earlier edge gains a
    // card. A skill's cause still denotes the same activation.
    if (fieldIndex?.ownsNode(node) || node.event_id && fieldIndex?.byEvent.has(node.event_id)) return []
    const key = node.kind === 'skill' && node.cause_id ? `skill:${node.cause_id}` : `${node.kind}:${node.id}`
    const shownDamage = memory.nodes.get(key)
    const damage = node.settlement?.final_damage ?? node.damage ?? 0
    const result = node.cause_id ? nodeSkillResult(node, playerName, roleName) : null
    const previousCards = memory.skillCards.get(key) || []
    const staleCards = packetSeq < (memory.cardSeq.get(key) || 0)
    const changes = node.kind === 'skill' ? skillFormChanges(node.deltas) : undefined
    const forms = changes ? { ...eventForms(node.event_id), ...changes } : eventForms(node.event_id)
    if (changes && node.cause_id && shownDamage !== undefined && !staleCards) {
      stageQueue.updateSkillForms?.(node.cause_id, changes)
    }
    if (!staleCards) memory.cardSeq.set(key, packetSeq)
    const incomingCards = node.kind === 'skill' ? tabletopPublicCards(node.public_cards?.filter(card => !hasAuthoritativeEvents || card.reason !== 'discard')) : []
    const byKey = new Map(previousCards.map(item => [item.key, item]))
    const freshCards = incomingCards.filter(item => !byKey.has(item.key))
    for (const item of incomingCards) {
      const previous = byKey.get(item.key)
      if (previous && staleCards) continue
      byKey.set(item.key, previous ? { ...previous, ...item } : item)
    }
    const publicCards = [...byKey.values()].sort((a, b) => {
      const [ae, ai] = a.key.split(':').map(Number), [be, bi] = b.key.split(':').map(Number)
      return ae! - be! || ai! - bi!
    })
    const cardsChanged = JSON.stringify(publicCards) !== JSON.stringify(previousCards)
    if (cardsChanged) memory.skillCards.set(key, publicCards)
    const resultKey = result ? JSON.stringify([result, publicCards]) : ''
    let shownFlights = memory.handFlights.get(key)
    if (!shownFlights) {
      shownFlights = new Map()
      memory.handFlights.set(key, shownFlights)
    }
    const previousConfirmation = memory.confirmedTargets.get(key)
    const currentIds = [...new Set((node.target_user_ids || []).filter(Boolean))]
    if (node.targets_confirmed) memory.confirmedTargets.set(key, currentIds)
    const confirmedIds = memory.confirmedTargets.get(key)
    if (shownDamage === undefined) {
      memory.nodes.set(key, damage)
      if (resultKey) memory.results.set(key, resultKey)
      if (node.kind === 'skill') memory.skillTargets.set(key, new Set(currentIds))
      return withForms([...withAnchor(flowId, node, nodeSteps(node, playerName, roleName)), ...nodeHandFlights(node, shownFlights)]
        .filter(step => !hasAuthoritativeEvents || step.type !== 'value-chip')
        .map(step => ({ ...step, beatId: `node:${flowId}:${key}` })), forms)
    }
    const steps: AtomicStep[] = []
    const announced = memory.skillTargets.get(key)
    const newTargets = announced ? (confirmedIds || currentIds).filter(id => !announced.has(id)) : []
    for (const id of newTargets) announced?.add(id)
    const spec = node.skill_id ? SKILL_ANIMATION_MAP[node.skill_id] : undefined
    const castTargets = confirmedIds || [...(announced || [])]
    const targetMode = tabletopTargetMode(node.actor_user_id || '', castTargets, node.skill_id, node.group_targets)
    const update = cardsChanged && node.cause_id ? stageQueue.updatePublicCards?.(node.cause_id, publicCards) : undefined
    if (freshCards.length && update === 'current' && (!newTargets.length || spec?.ruleOnly) && node.skill_id && node.actor_user_id) {
      steps.push({ type: 'tabletop-play', holdMs: TABLETOP_MS.card, action: {
        kind: 'skill', skillStage: 'cards', skillId: node.skill_id, causeId: node.cause_id,
        fromPlayerId: node.actor_user_id, toPlayerId: node.actor_user_id,
        targetIds: [], targetMode: 'self', label: node.skill_name || node.label || '', publicCards: freshCards,
      } })
    }
    if (newTargets.length && node.actor_user_id && node.skill_id && !spec?.ruleOnly && !spec?.attackModifier && targetMode !== 'self') {
      steps.push({
        type: 'tabletop-play', holdMs: TABLETOP_MS.targets,
        action: {
          kind: 'skill', skillStage: 'targets', skillId: node.skill_id, causeId: node.cause_id,
          ...(freshCards.length && update !== 'merged' ? { publicCards: freshCards } : {}),
          fromPlayerId: node.actor_user_id, toPlayerId: newTargets[0]!, targetIds: newTargets,
          targetMode,
          label: node.skill_name || node.label || '', effects: spec?.effects, element: spec?.element,
        },
      })
    }
    const confirmationChanged = node.targets_confirmed && (!previousConfirmation
      || currentIds.length !== previousConfirmation.length || currentIds.some((id, i) => id !== previousConfirmation[i]))
    if (result && (newTargets.length || confirmationChanged || resultKey !== memory.results.get(key))) {
      memory.results.set(key, resultKey)
      // 牌先飞、结果文案随后落定
      steps.push(...nodeHandFlights(node, shownFlights))
      steps.push({ type: 'skill-result', causeId: node.cause_id!, ...result, ...(publicCards.length ? { publicCards } : {}), ...(newTargets.length || confirmedIds ? { targetIds: castTargets } : {}) })
    }
    if (!hasAuthoritativeEvents && damage > 0 && damage !== shownDamage) {
      memory.nodes.set(key, damage)
      steps.push(...nodeDamageSteps(node))
    }
    return withForms(steps, forms)
  }

  /** 技能节点记下它挂靠的边：战斗链据此把被动技能挂到正确的那一步（结果后到也不会挂错）。 */
  function withAnchor(flowId: string, node: ActionFlowNodeDTO, steps: AtomicStep[]): AtomicStep[] {
    if (!node.anchor_edge_id) return steps
    const anchorLinkId = flowLinkId(flowId, node.anchor_edge_id)
    return steps.map((step) => (step.type === 'narration-row' && step.skill ? { ...step, skill: { ...step.skill, anchorLinkId } } : step))
  }

  function edgeResolveDelta(flowId: string, edge: ActionFlowEdgeDTO, edgeMemory: EdgeMemory, targetMode: TabletopAction['targetMode']): AtomicStep[] {
    if (packetSeq && packetSeq < (edgeMemory.resolvedSeq || 0)) return []
    edgeMemory.resolvedSeq = packetSeq || edgeMemory.resolvedSeq
    const steps: AtomicStep[] = []
    const linkId = flowLinkId(flowId, edge.id)
    const endKey = endKeyOf(edge)
    const damage = edge.settlement?.final_damage ?? edge.damage ?? 0
    const resolve = edgeResolveSteps(flowId, edge)
    const settlementKey = JSON.stringify(edge.settlement || null)
    const verdict = combatVerdict(edge)
    const verdictKey = verdict && JSON.stringify(verdict)
    const verdictChanged = !!verdict && verdictKey !== edgeMemory.verdictKey
    const settlementChanged = !!edge.settlement && settlementKey !== edgeMemory.settlementKey

    if (!edgeMemory.settled && !awaitsResponse(edge)) {
      steps.push({ type: 'link-animate', linkId, active: false })
      edgeMemory.settled = true
    }
    if (endKey && (endKey !== edgeMemory.endKey || settlementChanged || verdictChanged)) {
      for (const step of resolve) {
        if (step.type !== 'link-end') continue
        // The response card carries this outcome at contact. Its graph edge can
        // arrive before the public defense card in a different packet.
        const carried = edge.outcome === 'passed' ||
          edge.outcome === 'blocked' && ['defend', 'shield'].includes(edge.outcome_reason || '') ||
          edge.outcome === 'miss' && ['counter', 'light', 'shield'].includes(edge.outcome_reason || '')
        if (carried || ['defend', 'defense', 'shield'].includes(edge.phase)) step.holdMs = 0
        if (!carried && verdictChanged && verdict && !stageQueue.updateCombatResult?.(linkId, verdict)) {
          step.verdictPlay = {
            kind: verdict.outcome === 'miss' ? 'miss' : 'hit', fromPlayerId: edge.from_user_id, toPlayerId: edge.to_user_id,
            label: edge.cards?.[0]?.name || (edge.phase === 'missile' ? '魔弹' : edge.phase === 'counter' ? '应战' : '攻击'),
            forms: eventForms(edge.event_id || edge.card_event_id),
            targetMode, element: edge.cards?.[0]?.element, verdictLink: linkId, verdict,
          }
        }
        steps.push(step)
      }
      if (verdictChanged) edgeMemory.verdictKey = verdictKey
      edgeMemory.endKey = endKey
    }
    if (damage > 0 && damage !== edgeMemory.damage && !verdict && !edge.verdict_edge_id) {
      steps.push(...resolve.filter(step => step.type === 'value-chip'))
    }
    if (damage !== edgeMemory.damage || settlementChanged) {
      steps.push(...resolve.filter(step => step.type === 'take-result'))
      edgeMemory.damage = damage
      edgeMemory.settlementKey = settlementKey
    }
    return steps
  }

  // A defense edge points back at the attacker. Its ward belongs in front of
  // the defending seat. A public card may arrive after the edge declaration;
  // keep checking until it is available, independently of the edge's history.
  function cardPlay(edge: ActionFlowEdgeDTO, edges: ActionFlowEdgeDTO[], nodes: ActionFlowNodeDTO[], memory: FlowMemory): AtomicStep | null {
    const phase = edge.phase.toLowerCase()
    const card = edge.cards?.find(c => c?.name && (c.type === 'Attack' || c.type === 'Magic'))
    let kind: TabletopCue['kind']
    switch (phase) {
      case 'attack': kind = 'attack'; break
      case 'counter': case 'respond': kind = 'counter'; break
      case 'defend': case 'defense': kind = 'light'; break
      case 'shield': kind = 'shield'; break
      case 'magic':
        if (card?.name === '魔弹') kind = 'missile'
        else if (card && ['中毒', '虚弱', '圣盾'].includes(card.name)) kind = 'status'
        else kind = 'magic'
        break
      case 'missile': kind = 'missile'; break
      case 'missile_end': if (!card) return null; kind = 'missile'; break
      default: return null
    }
    // Bare declarations can precede the public reveal. Never invent a card.
    if (!card && kind !== 'shield' && kind !== 'missile') return null
    const key = edge.card_event_id ? `card:${edge.card_event_id}` : `edge:${edge.id}`
    if (memory.playedCards.has(key)) return null
    memory.playedCards.add(key)
    const defensive = kind === 'light' || kind === 'shield'
    const target = defensive ? edge.from_user_id : edge.to_user_id
    const siblingEdges = edge.card_event_id && !defensive
      ? edges.filter(e => e.card_event_id === edge.card_event_id && e.from_user_id === edge.from_user_id && e.phase === edge.phase)
      : [edge]
    const targetIds = defensive ? [target] : [...new Set(siblingEdges.map(e => e.to_user_id))]
    const fromHand = !!card && (kind === 'missile' || nodes.some(n => n.kind === 'card'
      && (!n.actor_user_id || n.actor_user_id === edge.from_user_id)
      && siblingEdges.some(e => e.id === n.anchor_edge_id)))
    // A virtual attack carries its public name/element but has no printed face.
    const virtualStrike = edge.virtual_card || (card && !fromHand && (kind === 'attack' || kind === 'counter') && !hasPrintedCardArt(card))
    return {
      type: 'tabletop-play', ...(card ? {} : { holdMs: TABLETOP_MS.response }),
      action: {
        forms: eventForms(edge.event_id || edge.card_event_id),
        kind, fromPlayerId: edge.from_user_id, toPlayerId: target, targetIds,
        label: card?.name || (kind === 'shield' ? '圣盾' : '魔弹'),
        origin: fromHand ? 'hand' : 'seat',
        ...(edge.public_cards?.length ? { publicCards: tabletopPublicCards(edge.public_cards) } : {}),
        ...(card && !virtualStrike ? { cardImageUrl: cardImage?.(card) } : {}),
        ...(card ? { element: card.element } : {}),
      },
    }
  }

  /** Compute steps not yet enqueued for this flow, updating memory as a side effect. */
  function flowDelta(flow: ActionFlowDTO, memory: FlowMemory): AtomicStep[] {
    const steps: AtomicStep[] = []
    const edges = [...(flow.edges || [])].sort((a, b) => a.order - b.order)
    const nodes = [...(flow.nodes || [])].map(node => {
      if (node.kind !== 'skill' || node.public_cards?.length || !node.cards?.length) return node
      // Older skill nodes contained only public reveals under this exact cause.
      // They did not distinguish costs from other kinds of reveal.
      const entries = node.cards.map((card, position): ActionFlowCardDTO => ({
        event_id: node.event_id || 0, position, reason: 'reveal', card, actor_user_id: node.actor_user_id,
      }))
      return { ...node, public_cards: entries }
    }).sort((a, b) => a.order - b.order)
    // Legacy physical cards need a corroborating public reveal (not a combat
    // declaration). Missile edges carry their physical reveal's event id.
    for (const [i, edge] of edges.entries()) {
      if (edge.public_cards?.length || edge.virtual_card || !edge.cards?.length) continue
      const raw = edge.card_event_id ? publicReveals.get(edge.card_event_id) : undefined
      const publicEvent = raw?.actor_user_id === edge.from_user_id ? raw : undefined
      const reveal = nodes.find(node => node.kind === 'card' && node.anchor_edge_id === edge.id
        && (!node.actor_user_id || node.actor_user_id === edge.from_user_id)
        && (!edge.card_event_id || node.event_id === edge.card_event_id))
      if (!publicEvent && !reveal && !(edge.card_event_id && edge.phase.startsWith('missile'))) continue
      edges[i] = { ...edge, public_cards: (publicEvent?.cards || reveal?.cards || edge.cards).map((card, position) => ({
        event_id: edge.card_event_id || reveal?.event_id || 0, position, reason: 'played', card, actor_user_id: edge.from_user_id,
      })) }
    }
    // A hit may precede healing, replacement or drawing. Only the server's
    // explicitly linked take step can supply this attack's later settlement.
    const results = new Map(edges.filter(edge => edge.verdict_edge_id && edge.settlement)
      .map(edge => [edge.verdict_edge_id!, edge.settlement!]))
    const edgeIds = new Set(edges.map((edge) => edge.id))
    const anchored = new Map<string, ActionFlowNodeDTO[]>()
    const free: ActionFlowNodeDTO[] = []
    for (const node of nodes) {
      if (node.anchor_edge_id && edgeIds.has(node.anchor_edge_id)) {
        const list = anchored.get(node.anchor_edge_id) || []
        list.push(node)
        anchored.set(node.anchor_edge_id, list)
      } else {
        free.push(node)
      }
    }

    const strikes = edges.filter(e => ['attack', 'counter', 'respond'].includes(e.phase) && e.cards?.length)
    const modifiers = new Map<string, Map<string, string>>()
    for (const node of nodes) {
      if (!node.skill_id || !SKILL_ANIMATION_MAP[node.skill_id]?.attackModifier) continue
      const anchor = edges.find(e => e.id === node.anchor_edge_id)
      const candidates = strikes.filter(e => e.from_user_id === node.actor_user_id &&
        (!anchor || e.to_user_id === anchor.to_user_id))
      const strike = candidates.find(e => e.id === anchor?.id)
        || candidates.find(e => e.order >= node.order) || candidates[candidates.length - 1]
      if (!strike) continue
      const effects = modifiers.get(strike.id) || new Map<string, string>()
      const outcome = nodeSkillResult(node, playerName, roleName).outcome
      effects.set(node.cause_id || node.id, [node.skill_name || node.label, outcome].filter(Boolean).join(' · '))
      modifiers.set(strike.id, effects)
    }

    // A counter can have a second, cardless attack edge for declaration. It
    // updates the chain but introduces neither a new flight nor a reading beat.
    const mirrorOf = new Map<string, ActionFlowEdgeDTO>()
    for (let i = 1; i < edges.length; i++) {
      const edge = edges[i]!, previous = edges[i - 1]!
      if (edge.phase === 'attack' && !edge.cards?.length && ['counter', 'respond'].includes(previous.phase)
        && edge.from_user_id === previous.from_user_id && edge.to_user_id === previous.to_user_id) mirrorOf.set(edge.id, previous)
    }
    for (const edge of edges) {
      // Basic ongoing spells are rendered once the public field change supplies
      // the actual recipient. The declaration may have no edge for a self-cast.
      if (hasAuthoritativeEvents && edge.phase === 'magic' && ['圣盾', '中毒', '虚弱'].includes(edge.cards?.[0]?.name || '')) {
        memory.narrated = true
        for (const node of anchored.get(edge.id) || []) steps.push(...nodeDelta(flow.flow_id, node, memory))
        continue
      }
      if (edge.phase === 'take' && edge.event_id && fieldIndex?.takeEvents.has(edge.event_id)) {
        for (const node of anchored.get(edge.id) || []) steps.push(...nodeDelta(flow.flow_id, node, memory))
        continue
      }
      const play = cardPlay(edge, edges, nodes, memory)
      if (play?.type === 'tabletop-play') {
        const action = play.action
        const defense = action.kind === 'light' || action.kind === 'shield'
        if (defense || action.kind === 'counter' || action.kind === 'missile') {
          const trigger = edges.slice(0, edges.indexOf(edge)).reverse().find(candidate =>
            candidate.to_user_id === edge.from_user_id &&
            (!defense || candidate.from_user_id === edge.to_user_id) &&
            ['attack', 'counter', 'respond', 'missile', 'magic'].includes(candidate.phase))
          const incoming = trigger && (mirrorOf.get(trigger.id) || trigger)
          if (incoming && defense) {
            action.defenseOf = {
              linkId: flowLinkId(flow.flow_id, incoming.id), sourceId: incoming.from_user_id,
              kind: incoming.phase, label: incoming.cards?.[0]?.name || (incoming.phase === 'missile' ? '魔弹' : '攻击'),
              element: incoming.cards?.[0]?.element, card: tabletopPublicCards(incoming.public_cards)[0],
            }
            action.replyVerdict = incoming.phase === 'missile'
              ? { outcome: 'magic', title: action.label + '抵挡', detail: '魔弹终止' }
              : { outcome: 'miss', title: '未命中', detail: action.kind === 'shield' ? '场上圣盾抵挡' : '圣光抵挡' }
          } else if (incoming && (action.kind === 'counter' || incoming.phase === 'missile' && action.kind === 'missile')) {
            action.continuationLink = flowLinkId(flow.flow_id, incoming.id)
            action.replyVerdict = combatVerdict(incoming) || (action.kind === 'counter'
              ? { outcome: 'miss', title: '未命中', detail: '被应战' }
              : { outcome: 'magic', title: '魔弹传递', detail: '威力 +1' })
          }
        }
      }
      if (play?.type === 'tabletop-play' && ['attack', 'counter', 'missile'].includes(play.action.kind)) {
        const action = play.action
        action.responseLink = flowLinkId(flow.flow_id, edge.id)
        const kind = action.kind === 'missile' ? 'magic_missile' : 'attack'
        for (const target of action.targetIds || [action.toPlayerId]) {
          responsePlays.set(responseKey(flow.action_id || flow.flow_id, action.fromPlayerId, target, kind), action)
        }
      }
      const publicCards = tabletopPublicCards(edge.public_cards)
      const publicCardsKey = JSON.stringify(publicCards)
      let edgeMemory = memory.edges.get(edge.id)
      if (!edgeMemory) {
        edgeMemory = { endKey: '', damage: 0, settled: false, publicCardsKey, latestSeq: packetSeq }
        memory.edges.set(edge.id, edgeMemory)
        const opening = edgeStartSteps(flow.flow_id, edge, playerName, roleName, cardImage)
        if (play) {
          const beatId = `play:${flow.flow_id}:${edge.id}`
          steps.push(...[...opening, play].map(step => ({ ...step, beatId })))
        } else {
          steps.push(...(mirrorOf.has(edge.id) ? opening.map(step => ({ ...step, holdMs: 0 })) : opening))
        }
      } else {
        if (play) steps.push(play)
        if (publicCards.length && packetSeq >= (edgeMemory.latestSeq || 0) && edgeMemory.publicCardsKey !== publicCardsKey) {
          edgeMemory.latestSeq = packetSeq
          edgeMemory.publicCardsKey = publicCardsKey
          steps.push({ type: 'chain-cards', linkId: flowLinkId(flow.flow_id, edge.id), publicCards })
        }
      }
      const labels = [...new Set(modifiers.get(edge.id)?.values())]
      const modifierKey = JSON.stringify(labels)
      if (labels.length && edgeMemory.modifierKey !== modifierKey && packetSeq >= (edgeMemory.resolvedSeq || 0)) {
        stageQueue.setAttackModifiers?.(flowLinkId(flow.flow_id, edge.id), labels)
        edgeMemory.modifierKey = modifierKey
      }
      for (const node of anchored.get(edge.id) || []) {
        steps.push(...nodeDelta(flow.flow_id, node, memory))
      }
      const linked = results.get(edge.id)
      const grouped = !!edge.card_event_id && edges.some(other => other.id !== edge.id && other.card_event_id === edge.card_event_id && other.to_user_id !== edge.to_user_id)
        || nodes.some(node => node.anchor_edge_id === edge.id && (node.group_targets || isGroupSkill(node.skill_id)))
      const resolvedEdge = linked ? { ...edge, settlement: linked } : edge
      steps.push(...edgeResolveDelta(flow.flow_id, resolvedEdge, edgeMemory, grouped ? 'group' : 'single'))
    }
    for (const node of free) {
      steps.push(...nodeDelta(flow.flow_id, node, memory))
    }

    if (steps.some((step) => step.type === 'narration-row')) memory.narrated = true
    if (!memory.narrated) {
      const freshLogs = (flow.logs || []).filter((log) => !memory.logOrders.has(log.order))
      for (const log of freshLogs) memory.logOrders.add(log.order)
      steps.push(...flowLogSteps(flow, freshLogs))
    }
    return steps
  }

  // The engine publishes one draw per occupied seat, sometimes in separate packets
  // with hand-count deltas between them. Its first opening skill / turn ends the deal.
  const openingDraws = new Map<number, { playerId: string; count: number }>()
  function finishOpeningDeal(animate = true) {
    if (!openingDraws.size) return
    const recipients = [...openingDraws.values()]
    const first = recipients[0]!
    if (animate) stageQueue.enqueue({ type: 'tabletop-play', beatId: 'opening-deal', holdMs: 1000, action: {
      kind: 'resource', fromPlayerId: first.playerId, toPlayerId: first.playerId,
      label: '起始发牌', openingDeal: recipients,
    } })
    for (const eventId of openingDraws.keys()) stageQueue.attachEventBarrier?.(eventId)
    openingDraws.clear()
  }

  function onTimeline(payload: TimelineNotifyPayload, fieldChanges: BattleScene[] = []) {
    const indexFor = (turn: number) => deps.fieldIndex?.(turn)
    hasAuthoritativeEvents = !!payload.match_id
    for (const event of payload.events || []) {
      if (event.forms) formsByEvent.set(event.event_id, event.forms)
    }
    // Use confirmed public field and mark changes for both the live chain and recovery.
    const dealBarriers = new Set<number>()
    if (payload.is_replay) finishOpeningDeal(false)
    else if (hasAuthoritativeEvents) {
      for (const event of payload.events || []) {
        if (seenEvents.has(event.event_id)) continue
        if (event.gameplay_type === 'draw_cards' && event.reason === 'initial_deal') {
          const playerId = event.settlement?.target_id || event.actor_user_id || event.target_user_ids?.[0]
          const count = event.settlement?.actual_draw ?? event.draw_count ?? 0
          if (playerId && count > 0 && hasPublicVisibility(event)) {
            openingDraws.set(event.event_id, { playerId, count })
            dealBarriers.add(event.event_id)
          }
        } else if (event.turn_id > 0 || event.gameplay_type === 'skill_activated' || event.gameplay_type === 'draw_cards') {
          finishOpeningDeal()
        }
      }
    }
    const placements = new Map<string, AtomicStep[]>()
    const placementEventIds = new Set<number>()
    for (const event of hasAuthoritativeEvents ? payload.events || [] : []) {
      if (seenEvents.has(event.event_id) || placementEventIds.has(event.event_id)) continue
      const fields = indexFor(event.turn_id)
      const deltas = visibleFieldDeltas(event)?.filter(d => !fields?.removals.has(d))
      const steps = withForms(fieldPlacementSteps({ ...event, deltas }, id => roleName(id) || playerName(id)), eventForms(event.event_id))
      if (!steps.length) continue
      placementEventIds.add(event.event_id)
      const key = event.action_id || ''
      placements.set(key, [...(placements.get(key) || []), ...steps])
    }
    for (const event of payload.events || []) {
      if (event.gameplay_type === 'card_revealed' && !event.hidden && event.cards?.length && event.event_id > 0
        && hasPublicVisibility(event)) publicReveals.set(event.event_id, event)
    }
    packetSeq = payload.seq_end || 0
    const batch: AtomicStep[] = []
    for (const flow of payload.action_flows || []) {
      if (!flow?.flow_id) continue
      const event = payload.events?.find(e => e.action_id === (flow.action_id || flow.flow_id)) || payload.events?.[0]
      fieldIndex = event && indexFor(event.turn_id)
      const memory = memoryFor(flow.flow_id)
      if (flow.actor_user_id) memory.actorId = flow.actor_user_id
      const delta = flowDelta(flow, memory)
      const key = flow.action_id || flow.flow_id
      const placed = placements.get(key)
      if (placed) { delta.push(...placed); placements.delete(key) }
      if (delta.length === 0) continue
      // 新的一手：同一回合内接在链后面；换了回合才把这一条链收进"上一回合"
      if (!memory.started) {
        memory.started = true
        startAction(flow.flow_id, windowOf(flow.narrative_window_id, flow.action_id || flow.flow_id), batch)
      }
      batch.push(...delta)
    }
    for (const [actionId, remaining] of placements) {
      if (actionId && !memoryFor(actionId).started) {
        memoryFor(actionId).started = true
        startAction(actionId, windowOf(undefined, actionId), batch)
      }
      batch.push(...remaining)
    }
    // Heal / status changes only arrive as state deltas; play them after the flow beats they follow.
    if (!payload.is_replay) {
      for (const event of payload.events || []) {
        if (event.event_id > 0 && seenEvents.has(event.event_id)) continue
        if (event.event_id > 0) seenEvents.add(event.event_id)
        // 特殊行动（购买 / 合成 / 提炼）没有攻击连线，流图里只有一个空的行动节点。
        // 它的摸牌、战绩区星石差值先于 special_action 事件到达，所以从该行动的第一个事件起
        // 就开新的一手，避免这些差值落进上一手。
        const actionId = event.action_id || ''
        if (isSpecialActionId(actionId)) {
          const memory = memoryFor(actionId)
          if (!memory.started) {
            memory.started = true
            startAction(actionId, windowOf(event.narrative_window_id, actionId), batch)
          }
        }
        const fields = indexFor(event.turn_id)
        if (hasAuthoritativeEvents && event.gameplay_type === 'draw_cards' && event.reason !== 'initial_deal' && !fields?.damageDraws.has(event.event_id)) {
          const result = event.settlement
          const target = result?.target_id || event.actor_user_id || event.target_user_ids?.[0]
          const count = result?.actual_draw ?? event.draw_count ?? 0
          if (target && count > 0 && hasPublicVisibility(event)) {
            batch.push({ type: 'tabletop-play', beatId: `draw:${event.event_id}`, action: {
              kind: 'resource', fromPlayerId: target, toPlayerId: target,
              label: event.cause?.skill_name || '摸牌', cardBacks: { zone: '手牌', count },
            } })
          }
        }
        if (!fields?.byEvent.has(event.event_id)) batch.push(...withForms(actionTransitionSteps(event), eventForms(event.event_id)))
        const special = specialActionStep(event)
        if (special) {
          const memory = actionId ? memoryFor(actionId) : null
          if (!memory || !memory.narrated) {
            batch.push(special)
            if (memory) memory.narrated = true
          }
        }
        if (event.narrative_kind === 'morale_loss') rememberMoraleCause(event)
        if (!event.deltas?.length || event.hidden || !hasPublicVisibility(event)) continue
        const flowId = event.action_id || event.source_event_id || ''
        if (flowId && event.action_id) rememberPlayerDeltas(memoryFor(flowId), event)
        // 状态差值事件本身没有行动者：优先用技能因果的持有者（地下法则 +2 宝石 → 从冒险者飞出）。
        const actorId = event.actor_user_id || event.cause?.owner_id || (flowId ? flows.get(flowId)?.actorId : '') || ''
        const skillId = event.cause?.skill_id || ''
        const deltas = (visibleFieldDeltas(event) || []).filter(d => {
          if (fields?.removals.has(d) || (d.type === 'token' && event.cause?.id && fields?.foldedCauses.has(event.cause.id))) return false
          if (!isStatusAddition(d) && !(d.field_card?.mode === 'Cover' && d.type === 'field_card_added')) return true
          return !event.hidden && hasPublicVisibility(event) && !placementEventIds.has(event.event_id)
        })
        batch.push(...deltaSteps(deltas, actorId, skillId ? SKILL_ANIMATION_MAP[skillId]?.element : undefined, pendingMoraleCauses))
        for (const delta of event.deltas) {
          if (delta.type === 'morale' && delta.camp) delete pendingMoraleCauses[delta.camp]
        }
      }
    }
    if (!payload.is_replay) {
      for (const scene of fieldChanges) {
        const holdMs = scene.settled ? TABLETOP_MS.result : scene.summary ? 0 : 240
        batch.push({ type: 'field-scene', scene, holdMs })
      }
    }
    if (batch.length > 0) stageQueue.enqueue(...(payload.is_replay ? toReplaySteps(batch) : batch))
    for (const event of payload.events || []) {
      if (event.event_id > 0 && !dealBarriers.has(event.event_id) && !openingDraws.has(event.event_id)) {
        stageQueue.attachEventBarrier?.(event.event_id, event)
      }
    }
    if (payload.is_replay) {
      for (const event of payload.events || []) if (event.event_id > 0) seenEvents.add(event.event_id)
      stageQueue.flushStatic?.()
    }
    // The prompt and the public reveal can arrive in either order during a
    // reconnect. Never fabricate a face or restart the same play on an update.
    bindPendingPlay(!!payload.is_replay)
  }

  /** special_action 事件 → 战斗链节点。同一事件随整张时间线反复下发，靠 flow 的 narrated 标记去重。 */
  function specialActionStep(event: NonNullable<TimelineNotifyPayload['events']>[number]): AtomicStep | null {
    if (event.gameplay_type !== 'special_action') return null
    const actorId = event.actor_user_id || ''
    const action = SPECIAL_ACTION_LABEL[String(event.action_type || '').toLowerCase()]
    if (!actorId || !action) return null
    const who = roleName(actorId) || playerName(actorId)
    return {
      type: 'narration-row',
      html: `${escapeHtml(who)} 执行特殊行动【${action}】`,
      tag: '特殊',
      tagColor: 'grey',
      special: { actorId, action, outcome: specialActionOutcome(event.action_id || '', actorId) },
    }
  }

  /** "吟游诗人爆牌" / "吟游诗人爆牌 · 凋零"：爆牌者 + 造成伤害的技能（若有）。 */
  function rememberMoraleCause(event: NonNullable<TimelineNotifyPayload['events']>[number]) {
    const victimId = event.actor_user_id || ''
    const camp = victimId && playerCamp ? playerCamp(victimId) : ''
    if (!victimId || !camp) return
    const who = roleName(victimId) || playerName(victimId)
    const skill = String(event.skill_name || '').trim()
    pendingMoraleCauses[camp] = skill ? `${who}爆牌 · ${skill}` : `${who}爆牌`
  }

  function rememberPlayerDeltas(memory: FlowMemory, event: NonNullable<TimelineNotifyPayload['events']>[number]) {
    for (const delta of event.deltas || []) {
      const label = PLAYER_OUTCOME_LABEL[delta.type]
      if (!label || !delta.target_user_id) continue
      const value = delta.value ?? (delta.after ?? 0) - (delta.before ?? 0)
      const perPlayer = memory.playerDeltas.get(delta.target_user_id) || new Map<string, number>()
      perPlayer.set(label, (perPlayer.get(label) ?? 0) + value)
      memory.playerDeltas.set(delta.target_user_id, perPlayer)
    }
  }

  /**
   * 行动者自身的后果（"手牌 +3" / "宝石 +1 · 水晶 +1"）：取同一行动里该玩家已到达的状态差值，
   * 不按行动名猜。阵营战绩区的变化由 campResourceSteps 另起一行。
   */
  function specialActionOutcome(actionId: string, actorId: string): string {
    const totals = actionId ? flows.get(actionId)?.playerDeltas.get(actorId) : undefined
    if (!totals) return ''
    return [...totals]
      .filter(([, value]) => value !== 0)
      .map(([label, value]) => `${label} ${value > 0 ? '+' : ''}${value}`)
      .join(' · ')
  }

  function reset() {
    for (const camp of Object.keys(pendingMoraleCauses)) delete pendingMoraleCauses[camp]
    flows.clear()
    responsePlays.clear()
    waitingKey = undefined
    boundPlay = undefined
    openingDraws.clear()
    seenEvents.clear()
    publicReveals.clear()
    formsByEvent.clear()
    currentFlowId = null
    currentWindowId = null
    stageQueue.reset()
  }

  return { onTimeline, finishOpeningDeal, waitForResponse, reset }
}
