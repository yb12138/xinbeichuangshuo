import type { ActionFlowDTO, ActionFlowNodeDTO, TimelineDelta, TimelineEvent } from '../network/protocol'
import type { FieldCard } from '../types/game'
import { SKILL_ANIMATION_MAP } from '../constants/skillAnimationMap'
import { STATUS_MARKS } from '../constants/battleMarks'
import { tabletopPublicCards } from '../constants/tabletopPublicCards'
import { hasPublicVisibility } from '../network/actionTransitionSteps'
import type { BattleScene } from './battleScenes'
import { skillResult, skillResultSummary } from './skillResult'

function sameCard(a?: FieldCard, b?: FieldCard) {
  return (
    !!a?.card.id &&
    a.mode === 'Effect' &&
    b?.mode === 'Effect' &&
    a.card.id === b.card.id &&
    a.owner_id === b.owner_id &&
    a.source_id === b.source_id &&
    a.effect === b.effect
  )
}

interface Occurrence {
  scene: BattleScene
  field: FieldCard
  cause?: string
  skillId?: string
  damageEvent?: number
  draw?: number
  drawConfirmed?: boolean
  removed: boolean
}

// A seal's internal flag change is sent as a removal and addition of the same physical card.
export function visibleFieldDeltas(event: TimelineEvent) {
  return event.deltas?.filter(
    (delta) =>
      !event.deltas?.some(
        (other) =>
          ((delta.type === 'field_card_removed' && other.type === 'field_card_added') ||
            (delta.type === 'field_card_added' && other.type === 'field_card_removed')) &&
          sameCard(delta.field_card, other.field_card),
      ),
  )
}

const elementalSeals: Record<string, string> = {
  fire_seal: 'SealFire',
  water_seal: 'SealWater',
  earth_seal: 'SealEarth',
  wind_seal: 'SealWind',
  thunder_seal: 'SealThunder',
}

export function fieldScenes(
  turn: number,
  events: TimelineEvent[],
  flows: ActionFlowDTO[],
  name: (id: string) => string,
  awaitingAnchors = false,
) {
  const occurrences: Occurrence[] = []
  const byCause = new Map<string, Occurrence>()
  const byEvent = new Map<number, Occurrence>()
  const removals = new Map<TimelineDelta, Occurrence>()
  const takeEvents = new Set<number>()
  const damageDraws = new Set<number>()
  const publicEvents = events.filter((e) => hasPublicVisibility(e) && !e.hidden)
  const scopes = new Map<string, Occurrence>()
  const scope = (action: string, target: string) => JSON.stringify([action, target])
  for (const e of publicEvents) {
    const field = e.field_card
    const action = e.action_id
    if (!action) continue
    const poison =
      e.narrative_kind === 'field_effect_triggered' &&
      field?.effect === 'Poison' &&
      e.effect_type === field.effect
    const seal =
      field &&
      elementalSeals[e.cause?.skill_id || ''] === field.effect &&
      e.cause?.origin_id &&
      e.deltas?.some((d) => d.type === 'field_card_removed' && sameCard(field, d.field_card)) &&
      e.deltas.some((d) => d.type === 'field_card_added' && sameCard(field, d.field_card))
    if ((poison || seal) && field?.mode === 'Effect' && field.card.id && field.owner_id) {
      const label = STATUS_MARKS[field.effect]!.label
      const actor = field.source_id || field.owner_id
      const o: Occurrence = {
        field,
        cause: e.cause?.id,
        skillId: e.cause?.skill_id,
        removed: false,
        scene: {
          id: 'field:' + e.event_id,
          action,
          order: e.event_id,
          turn,
          actor,
          targets: actor === field.owner_id ? [] : [field.owner_id],
          forms: e.forms || {},
          title: poison ? '回合开始 · ' + name(field.owner_id) + '中毒' : label + '触发',
          status: field.effect,
          triggerCardId: field.card.id,
          fieldTarget: field.owner_id,
          cards: tabletopPublicCards([
            { event_id: e.event_id, position: 0, actor_user_id: actor, reason: 'trigger', card: field.card },
          ]),
          details: [],
          backs: [],
          result: '',
          settled: false,
        },
      }
      occurrences.push(o)
      byEvent.set(e.event_id, o)
      if (o.cause) byCause.set(o.cause, o)
    }
    for (const d of visibleFieldDeltas(e) || []) {
      if (d.type !== 'field_card_removed') continue
      const candidates = occurrences.filter(
        (o) =>
          !o.removed && o.scene.action === action && sameCard(o.field, d.field_card) && o.cause === e.cause?.id,
      )
      const o = candidates.length === 1 ? candidates[0] : undefined
      if (o) {
        o.removed = true
        removals.set(d, o)
      }
    }
    const result = e.settlement
    if (result?.status === 'resolved' && result.target_id) {
      const key = scope(action, result.target_id)
      const matches = occurrences.filter(
        (o) =>
          o.scene.action === action &&
          o.field.owner_id === result.target_id &&
          o.scene.actor === result.source_id &&
          (o.cause ? o.cause === e.cause?.id : !e.cause?.id && result.damage_type === 'poison'),
      )
      if (result.kind === 'damage') {
        scopes.delete(key)
        const pending = matches.filter((o) => o.damageEvent === undefined)
        const o = pending.length === 1 ? pending[0] : undefined
        if (o && result.final_damage != null) {
          takeEvents.add(e.event_id)
          o.damageEvent = e.event_id
          o.scene.fieldDamage = result.final_damage
          o.scene.summary =
            result.final_damage === 0 && result.heal_used
              ? '治疗抵御至 0 点伤害'
              : name(result.target_id) + '受到 ' + result.final_damage + ' 点法术伤害'
          o.draw = result.actual_draw
          o.drawConfirmed = o.draw != null
          if (o.draw == null) scopes.set(key, o)
        }
      } else if (result.kind === 'draw' && result.reason === 'damage_draw') {
        const o = scopes.get(key)
        if (o && matches.includes(o) && result.actual_draw != null) {
          o.draw = result.actual_draw
          o.drawConfirmed = true
        }
        scopes.delete(key)
      }
    }
    if (e.gameplay_type === 'draw_cards' && e.reason === 'damage_draw' && e.actor_user_id) {
      const owner = scopes.get(scope(action, e.actor_user_id))
      if (owner && owner.cause === e.cause?.id) {
        damageDraws.add(e.event_id)
        if (e.draw_count != null) owner.draw = (owner.draw ?? 0) + e.draw_count
      }
    }
  }
  const foldedCauses = new Set<string>()
  for (const flow of flows) {
    const action = flow.action_id || flow.flow_id
    const fields = occurrences.filter((o) => o.scene.action === action)
    for (const n of flow.nodes || []) {
      if (n.kind !== 'skill' || !n.cause_id) continue
      let owner = byCause.get(n.cause_id)
      const parent = n.parent_cause_id && byCause.get(n.parent_cause_id)
      if (!owner && parent && n.skill_id === parent.skillId) owner = parent
      const recipientToken =
        n.deltas?.length &&
        SKILL_ANIMATION_MAP[n.skill_id || '']?.opening === 'trigger' &&
        n.deltas.every((d) => d.type === 'token' && d.target_user_id === n.actor_user_id)
      if (!owner && (n.skill_id === 'arbiter_judgment_tide' || recipientToken)) {
        const edge = flow.edges?.find((e) => e.id === n.anchor_edge_id && e.phase === 'take')
        owner =
          parent && parent.field.owner_id === n.actor_user_id
            ? parent
            : fields.find(
                (o) =>
                  !!edge?.event_id && o.damageEvent === edge.event_id && n.actor_user_id === o.field.owner_id,
              )
        // A damage passive is announced before its take edge. Defer its stand-alone
        // opening until the graph can anchor it; do not assign its result by proximity.
        if (
          awaitingAnchors &&
          n.skill_id === 'arbiter_judgment_tide' &&
          !edge &&
          !n.anchor_edge_id &&
          fields.some((o) => !o.damageEvent && o.field.owner_id === n.actor_user_id)
        ) {
          foldedCauses.add(n.cause_id)
        }
        if (owner) {
          const change = skillResultSummary(skillResult(n, name))
          if (change) {
            const detail = (n.skill_name || n.label) + ' · ' + change
            owner.scene.fieldReaction = detail
            if (!owner.scene.details.includes(detail)) owner.scene.details.push(detail)
          }
        }
      }
      if (owner) foldedCauses.add(n.cause_id)
    }
  }
  for (const o of occurrences) {
    if (o.removed) o.scene.details.push(STATUS_MARKS[o.field.effect]!.label + '已移除')
    o.scene.fieldRemoved = o.removed
    if (o.draw != null && o.scene.summary) {
      o.scene.settled = !!o.drawConfirmed
      if (o.draw > 0) {
        o.scene.backs.push({ zone: '手牌', count: o.draw })
        o.scene.summary += '，摸 ' + o.draw + ' 张牌'
      }
    }
  }
  return {
    scenes: occurrences.map((o) => o.scene),
    byEvent,
    removals,
    takeEvents,
    damageDraws,
    foldedCauses,
    ownsNode: (n: ActionFlowNodeDTO) => !!n.cause_id && foldedCauses.has(n.cause_id),
  }
}
