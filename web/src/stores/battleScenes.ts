import { fieldScenes, visibleFieldDeltas } from './fieldScenes'
import type { ActionFlowDTO, ActionFlowEdgeDTO, TimelineEvent } from '../network/protocol'
import { skillFormChanges } from '../constants/forms'
import { combatVerdict } from '../constants/combatVerdict'
import { SKILL_ANIMATION_MAP } from '../constants/skillAnimationMap'
import { publicStateChange } from '../constants/publicStateChange'
import { tabletopPublicCards, type TabletopPublicCard } from '../constants/tabletopPublicCards'
import { actionTransitionSteps, fieldPlacementSteps, hasPublicVisibility } from '../network/actionTransitionSteps'
import { skillResult, skillResultSummary } from './skillResult'

export interface BattleScene {
  id: string
  order: number
  turn: number
  action: string
  cause?: string
  combat?: string
  strike?: 'attack' | 'counter'
  follows?: string
  damage?: number
  actor: string
  targets: string[]
  forms: Record<string, string>
  title: string
  status?: string
  /** Player-facing sentence assembled from this public occurrence. */
  summary?: string
  placedCardId?: string
  fieldTarget?: string
  fieldRemoved?: boolean
  fieldDamage?: number
  fieldReaction?: string
  triggerCardId?: string
  cards: TabletopPublicCard[]
  backs: { zone: string; count: number }[]
  details: string[]
  result: string
  settled: boolean
  description?: string
}

// The animation still addresses individual plays. The journal and the tabletop
// share the same ordered path through them, including a return to an earlier seat.
export function turnPaths(scenes: BattleScene[]): BattleScene[][] {
  const paths: BattleScene[][] = []
  const byLast = new Map<string, BattleScene[]>()
  for (const scene of scenes) {
    const path = scene.follows && byLast.get(scene.follows)
    if (path && path[0]!.turn === scene.turn && path[0]!.action === scene.action) {
      path.push(scene)
      byLast.delete(scene.follows!)
      byLast.set(scene.id, path)
    } else {
      const next = [scene]
      paths.push(next)
      if (scene.strike) byLast.set(scene.id, next)
    }
  }
  return paths
}

const phaseTitle: Record<string, string> = {
  attack: '攻击',
  counter: '应战',
  respond: '应战',
  magic: '法术',
  missile: '魔弹',
  take: '承受伤害',
}
const specials: Record<string, string> = { buy: '购买', synthesize: '合成', extract: '提炼' }
const resources: Record<string, string> = {
  team_gem: '红宝石',
  team_crystal: '蓝水晶',
  team_cup: '星杯',
  morale: '士气',
}
const ongoing = ['圣盾', '中毒', '虚弱']

function addCards(scene: BattleScene, cards: TabletopPublicCard[]) {
  for (const c of cards) if (!c.hidden && !scene.cards.some((other) => other.key === c.key)) scene.cards.push(c)
}
function note(scene: BattleScene, text?: string) {
  if (text && !scene.details.includes(text)) scene.details.push(text)
}
function settlement(scene: BattleScene, result: ActionFlowEdgeDTO['settlement']) {
  if (scene.strike && result?.status === 'resolved' && result.final_damage != null) scene.damage = result.final_damage
  if (result?.final_damage === 0 && result.heal_used) note(scene, '治疗抵御至 0')
  if (result?.actual_draw != null) note(scene, '摸 ' + result.actual_draw + ' 张')
}

// Project both a live graph and a requested turn page through the same public identities.
// Each edge is one pair. Responses point back to that edge, while a counter starts a new pair.
export function projectBattleTurn(
  turn: number,
  events: TimelineEvent[],
  flows: ActionFlowDTO[],
  name: (id: string) => string,
  fields = fieldScenes(turn, events, flows, name),
) {
  const byEvent = new Map(events.map((e) => [e.event_id, e]))
  const scenes: BattleScene[] = []
  const byCause = new Map<string, BattleScene>()
  const attacksByCombat = new Map<string, BattleScene>()
  const combatKey = (action: string, combat: string) => JSON.stringify([action, combat])
  const shieldScenes = new Map<string, BattleScene>()
  const shieldKey = (action: string, combat: string, target: string) => JSON.stringify([action, combat, target])
  const newScene = (id: string, order: number, title: string, actor: string, targets: string[], action: string) => {
    const event = byEvent.get(order)
    const scene: BattleScene = {
      id,
      order,
      turn,
      title,
      actor,
      targets: [...new Set(targets.filter((id) => id && id !== actor))],
      forms: event?.forms || {},
      action,
      cause: event?.cause?.id,
      combat: event?.combat_id,
      cards: [],
      backs: [],
      details: [],
      result: '',
      settled: true,
    }
    scenes.push(scene)
    return scene
  }

  for (const flow of flows) {
    const action = flow.action_id || flow.flow_id
    const edges = [...(flow.edges || [])].sort((a, b) => a.order - b.order)
    const byEdge = new Map<string, BattleScene>()
    const nodes = flow.nodes || []
    for (const node of nodes) {
      if (node.kind !== 'skill' || fields.ownsNode(node) || SKILL_ANIMATION_MAP[node.skill_id || '']?.attackModifier) continue
      const scene = newScene(
        node.cause_id || flow.flow_id + ':' + node.id,
        node.event_id || 0,
        node.skill_name || node.label || '技能',
        node.actor_user_id || '',
        node.target_user_ids || [],
        action,
      )
      const changes = skillFormChanges(node.deltas)
      if (changes) scene.forms = { ...scene.forms, ...changes }
      scene.description = node.effect_text
      scene.cause = node.cause_id
      if (scene.cause) byCause.set(scene.cause, scene)
      const outcome = skillResult(node, name)
      note(scene, outcome.costs.map((c) => c.text).join(' · '))
      note(scene, skillResultSummary(outcome))
      addCards(scene, tabletopPublicCards(node.public_cards))
      settlement(scene, node.settlement)
    }
    for (const [index, edge] of edges.entries()) {
      const phase = edge.phase
      const prior = (test: (e: ActionFlowEdgeDTO) => boolean) =>
        edges
          .slice(0, index)
          .reverse()
          .find((e) => byEdge.has(e.id) && test(e))
      const source = edge.from_user_id,
        target = edge.to_user_id
      const card = edge.cards?.[0]
      const order =
        edge.event_id || edge.card_event_id || nodes.find((n) => n.anchor_edge_id === edge.id)?.event_id || 0
      const event = byEvent.get(order)
      if (phase === 'take' && fields.takeEvents.has(order)) continue
      if (['defend', 'defense', 'shield', 'missile_end'].includes(phase)) {
        const incoming = prior(
          (e) => e.to_user_id === source && (phase === 'missile_end' || e.from_user_id === target),
        )
        const scene = incoming && byEdge.get(incoming.id)
        if (scene) {
          addCards(scene, tabletopPublicCards(edge.public_cards))
          scene.result = phase === 'missile_end' ? '传递结束' : phase === 'shield' ? '场上圣盾抵挡' : '圣光抵挡'
          scene.settled = (phase !== 'defend' && phase !== 'defense') || !!edge.public_cards?.length
          if (phase === 'shield' && edge.combat_id) shieldScenes.set(shieldKey(action, edge.combat_id, source), scene)
          byEdge.set(edge.id, scene)
        }
        continue
      }
      if (phase === 'take') {
        const linked = edge.verdict_edge_id && byEdge.get(edge.verdict_edge_id)
        const skill = event?.cause?.id && byCause.get(event.cause.id)
        const hop = prior((e) => e.phase === 'missile' && e.from_user_id === source && e.to_user_id === target)
        const owner = linked || skill || (edge.damage_type?.toLowerCase() !== 'poison' && hop && byEdge.get(hop.id))
        if (owner) {
          byEdge.set(edge.id, owner)
          if (linked && edge.combat_id) owner.combat = edge.combat_id
          else owner.combat ||= edge.combat_id
          if (linked && edge.combat_id) attacksByCombat.set(combatKey(action, edge.combat_id), owner)
          settlement(owner, edge.settlement)
          if (!linked && edge.settlement?.final_damage != null)
            note(owner, name(target) + ' · ' + edge.settlement.final_damage + ' 伤害')
          continue
        }
      }
      if (
        !phaseTitle[phase] ||
        (phase === 'magic' && (ongoing.includes(card?.name || '') || card?.name === '魔弹'))
      )
        continue
      if (phase === 'attack' && !card) {
        const previous = prior(
          (e) => ['counter', 'respond'].includes(e.phase) && e.from_user_id === source && e.to_user_id === target,
        )
        if (previous && edges.slice(edges.indexOf(previous) + 1, index).every(e => !['attack', 'respond', 'counter'].includes(e.phase))) {
          const counter = byEdge.get(previous.id)!
          byEdge.set(edge.id, counter)
          if (edge.combat_id) {
            counter.combat = edge.combat_id
            attacksByCombat.set(combatKey(action, edge.combat_id), counter)
          }
          continue
        }
      }
      const scene = newScene(flow.flow_id + ':' + edge.id, order, phaseTitle[phase]!, source, [target], action)
      if (phase === 'attack') {
        scene.strike = 'attack'
        if (edge.combat_id) attacksByCombat.set(combatKey(action, edge.combat_id), scene)
      } else if (phase === 'counter' || phase === 'respond') {
        scene.strike = 'counter'
        // The counter card belongs to the combat it answers. Its subsequent
        // cardless declaration supplies the new combat ID for the next defender.
        const incoming = edge.combat_id && attacksByCombat.get(combatKey(action, edge.combat_id))
        const fallback = !incoming && prior(e => !!byEdge.get(e.id)?.strike && e.to_user_id === source &&
          (!edge.combat_id || !e.combat_id) && e.outcome_reason === 'counter')
        scene.follows = incoming ? incoming.id : fallback ? byEdge.get(fallback.id)?.id : undefined
      }
      if (phase === 'take') {
        const resolved = edge.settlement
        const damageType = resolved?.damage_type || edge.damage_type
        const subject = name(target)
        const amount = resolved?.final_damage
        const kind = damageType === 'poison' || damageType?.toLowerCase() === 'magic' ? '法术' : ''
        const damage =
          amount == null
            ? ''
            : amount === 0 && resolved?.heal_used
              ? '伤害被治疗抵御至 0'
              : subject + '受到 ' + amount + ' 点' + kind + '伤害'
        scene.summary = [source && source !== target ? '伤害来自' + name(source) : '', damage]
          .filter(Boolean)
          .join('，')
        if (resolved?.actual_draw && scene.summary) scene.summary += '，摸 ' + resolved.actual_draw + ' 张牌'
      }
      scene.combat = edge.combat_id || scene.combat
      byEdge.set(edge.id, scene)
      addCards(scene, tabletopPublicCards(edge.public_cards))
      if (!scene.cards.length && card?.name && edge.virtual_card) note(scene, card.name)
      if (edge.missile_power) note(scene, '威力 ' + edge.missile_power)
      scene.settled = !['attack', 'counter', 'respond', 'missile'].includes(phase)
    }
    for (const edge of edges) {
      const scene = byEdge.get(edge.id)
      if (!scene) continue
      const verdict = combatVerdict(edge)
      if (verdict && !scene.result) {
        const carried = ['light', 'defend', 'shield'].includes(edge.outcome_reason || '')
        scene.settled = !carried
        scene.result = verdict.detail === '被应战' ? '被应战' : verdict.title
        if (verdict.detail !== scene.result) note(scene, verdict.detail)
      }
      settlement(scene, edge.settlement)
    }
    // Holy Strike awards healing to the knight on this hit (including a counter).
    // Keep the actual effect with that strike, even when the graph anchors the
    // passive to its cardless declaration or take edge.
    for (const node of nodes) {
      if (node.skill_id !== 'holy_lancer_holy_strike' || !node.cause_id) continue
      const passive = byCause.get(node.cause_id)
      const event = byEvent.get(node.event_id || 0)
      const strike = (event?.combat_id && attacksByCombat.get(combatKey(action, event.combat_id))) ||
        (node.anchor_edge_id && byEdge.get(node.anchor_edge_id))
      if (!passive || !strike || !strike.strike || strike.actor !== passive.actor) continue
      const outcome = skillResultSummary(skillResult(node, name))
      if (outcome) note(strike, passive.title + ' · ' + outcome)
      byCause.set(node.cause_id, strike)
      const index = scenes.indexOf(passive)
      if (index >= 0) scenes.splice(index, 1)
    }
    // Some passives describe the recipient's reaction to this exact damage edge.
    // Keep the named skill in the journal and show its observed change with the damage.
    for (const node of nodes) {
      if (node.kind !== 'skill' || !node.anchor_edge_id || !node.cause_id) continue
      const owner = byEdge.get(node.anchor_edge_id)
      const reaction = byCause.get(node.cause_id)
      if (!owner?.summary || !reaction || !owner.targets.includes(reaction.actor)) continue
      const delta = skillResultSummary(skillResult(node, name))
      if (delta) note(owner, [reaction.title, delta].join(' · '))
    }
    for (const node of nodes) {
      if (!['effect', 'extra_action'].includes(node.kind)) continue
      const event = byEvent.get(node.event_id || 0)
      if (event && (fields.byEvent.has(event.event_id) || (event.narrative_kind === 'field_effect_removed' && event.deltas?.some(d => d.type === 'field_card_removed')) ||
          event.cause?.id && fields.foldedCauses.has(event.cause.id))) continue
      if (event?.cause?.id && byCause.has(event.cause.id)) continue
      const anchor = node.anchor_edge_id && byEdge.get(node.anchor_edge_id)
      const label = node.label || node.effect_text
      if (!label) continue
      if (anchor) note(anchor, label)
      else {
        const s = newScene(
          flow.flow_id + ':' + node.id,
          node.event_id || 0,
          label,
          node.actor_user_id || '',
          node.target_user_ids || [],
          action,
        )
        addCards(s, tabletopPublicCards(node.public_cards))
      }
    }
    for (const node of nodes) {
      if (!SKILL_ANIMATION_MAP[node.skill_id || '']?.attackModifier) continue
      const strike =
        edges.find((e) => e.id === node.anchor_edge_id && ['attack', 'counter', 'respond'].includes(e.phase)) ||
        edges.find(
          (e) => e.from_user_id === node.actor_user_id && ['attack', 'counter', 'respond'].includes(e.phase),
        )
      const scene = strike && byEdge.get(strike.id)
      if (scene) {
        note(
          scene,
          [node.skill_name || node.label, skillResultSummary(skillResult(node, name))].filter(Boolean).join(' · '),
        )
        addCards(scene, tabletopPublicCards(node.public_cards))
      }
    }
  }
  // Attach downstream changes to their identified cause/encounter. No proximity across turns or actions.
  function ownerOf(e: TimelineEvent, recipient?: string) {
    const caused = e.cause?.id && byCause.get(e.cause.id)
    if (caused) return caused
    return scenes
      .filter(
        (s) =>
          s.order <= e.event_id &&
          (e.combat_id ? s.combat === e.combat_id : !!e.action_id && s.action === e.action_id) &&
          (!recipient || s.actor === recipient || s.targets.includes(recipient)),
      )
      .sort((a, b) => b.order - a.order)[0]
  }
  for (const e of events) {
    if (!hasPublicVisibility(e)) continue
    const actor = e.actor_user_id || e.cause?.owner_id || ''
    const standalone = (suffix: string, title: string, id: string, targets: string[] = []) =>
      newScene('event:' + e.event_id + ':' + suffix, e.event_id, title, id, targets, e.action_id || '')
    const isTransition =
      e.gameplay_type === 'special_action' ||
      e.gameplay_type === 'draw_cards' ||
      !!e.deltas?.length ||
      e.gameplay_type === 'card_revealed' ||
      e.narrative_kind === 'field_effect_triggered' ||
      e.narrative_kind === 'cannot_act_empty' ||
      e.narrative_kind?.startsWith('extra_action_')
    if (!isTransition) continue
    let owned = ownerOf(e)
    if (e.gameplay_type === 'special_action') {
      const title = specials[(e.action_type || '').toLowerCase()]
      if (title) {
        const draw = scenes.find(
          (s) => s.action && s.action === e.action_id && s.title === '摸牌' && s.actor === actor,
        )
        if (draw) draw.title = title
        else owned = standalone('special', title, actor)
      }
    }
    const deltas = (visibleFieldDeltas(e) || []).filter(d => {
      if (fields.removals.has(d)) return false
      if (d.type === 'field_card_removed' && d.field_card?.effect === 'Shield' && e.action_id && e.combat_id && !e.cause) {
        const blocked = shieldScenes.get(shieldKey(e.action_id, e.combat_id, d.field_card.owner_id))
        if (blocked) {
          note(blocked, '圣盾已移除')
          return false
        }
      }
      if (e.cause && fields.foldedCauses.has(e.cause.id) && d.type === 'token') return false
      return true
    })
    const visibleEvent = { ...e, deltas }
    for (const step of [...fieldPlacementSteps(visibleEvent, name), ...actionTransitionSteps(e)]) {
      if (step.type === 'tabletop-play') {
        const a = step.action
        // The trigger and its resolved damage share one printed field card.
        if (fields.byEvent.has(e.event_id)) continue
        const s =
          (a.placedStatus ? undefined : owned) ||
          standalone(a.kind, a.placedStatus ? '放置' + a.label : a.label, a.fromPlayerId, a.targetIds || [])
        if (a.cardBacks) s.backs.push(a.cardBacks)
        addCards(
          s,
          (a.publicCards || []).filter((c) => !c.hidden),
        )
        const hidden = a.publicCards?.filter((c) => c.hidden).length || 0
        if (hidden) s.backs.push({ zone: '暗弃', count: hidden })
        if (owned === s && a.publicCards?.length && a.kind === 'resource') note(s, a.label)
        if (a.placedStatus) {
          s.status = a.placedStatus
          s.placedCardId = a.publicCards?.[0]?.card.id
          s.summary =
            name(a.fromPlayerId) +
            '为' +
            (a.fromPlayerId === a.toPlayerId ? '自己' : name(a.toPlayerId)) +
            '放置【' +
            a.label +
            '】'
          owned = s
        }
        if (e.narrative_kind === 'field_effect_triggered') s.status = e.effect_type
      } else if (step.type === 'narration-row' && step.effect?.kind === 'mark_change') {
        const effect = step.effect
        const removal = deltas.some(d => d.type === 'field_card_removed' && d.field_card?.mode === 'Effect' &&
          (d.target_user_id || d.field_card.owner_id) === effect.actorId)
        const attributed = removal ? e.cause?.id && byCause.get(e.cause.id) : owned
        const s =
          attributed ||
          (step.tag === '盖牌' && e.deltas?.some((d) => d.type === 'field_card_added')
            ? undefined
            : standalone(step.tag, step.tag, effect.actorId))
        if (s) note(s, effect.detail)
      } else if (step.type === 'value-chip') {
        note(owned || standalone('extra', '额外行动', step.playerId), step.text)
      }
    }
    if (e.gameplay_type === 'draw_cards' && !fields.damageDraws.has(e.event_id)) {
      const count = e.settlement?.actual_draw ?? e.draw_count ?? 0
      const id = e.settlement?.target_id || actor || e.target_user_ids?.[0]
      if (id && count > 0) {
        const s = ownerOf(e, id) || standalone('draw', e.reason === 'initial_deal' ? '起始发牌' : '摸牌', id)
        s.backs.push({ zone: '手牌', count })
      }
    }
    for (const d of deltas) {
      const camp = d.camp === 'Red' ? '红方' : '蓝方'
      const detail = resources[d.type]
        ? camp + resources[d.type] + ' ' + (d.before ?? 0) + ' → ' + (d.after ?? 0)
        : publicStateChange(d)
      if (detail) {
        owned ||= standalone('delta', resources[d.type] || '状态变化', d.target_user_id || actor)
        note(owned, detail)
      }
    }
  }
  return [...scenes, ...fields.scenes].sort((a, b) => a.order - b.order)
}
