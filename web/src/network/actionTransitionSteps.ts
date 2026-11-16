import { COVER_MARKS, STATUS_MARKS, TOKEN_MARKS, COVER_COUNT_TOKEN_KEYS } from '../constants/battleMarks'
import { TOKEN_DISPLAY, HIDDEN_TOKEN_KEYS } from '../constants/seatMarks'
import { PERSISTENT_EFFECTS } from '../constants/persistentEffects'
import { tabletopPublicCards } from '../constants/tabletopPublicCards'
import { ELEMENT_NAMES, type Element, type FieldCard } from '../types/game'
import { escapeHtml, type AtomicStep } from '../stores/stageQueue.store'
import type { TimelineDelta, TimelineEvent } from './protocol'

const actionNames: Record<string, string> = { attack: '攻击', magic: '法术', special: '特殊' }

export function hasPublicVisibility(event: TimelineEvent): boolean {
  return !event.visibility || event.visibility === 'public' || event.visibility === 'TimelineVisibilityPublic'
}

export function isStatusAddition(delta: TimelineDelta): delta is TimelineDelta & { field_card: FieldCard } {
  return delta.type === 'field_card_added' && delta.field_card?.mode === 'Effect' && !!STATUS_MARKS[delta.field_card.effect]
}

/** Project confirmed field changes without copying the faces of covered cards. */
export function fieldPlacementSteps(event: TimelineEvent, seatName: (id: string) => string): AtomicStep[] {
  if (event.hidden || !hasPublicVisibility(event)) return []
  const steps: AtomicStep[] = []
  for (const [position, delta] of (event.deltas || []).entries()) {
    if (!isStatusAddition(delta)) continue
    const field = delta.field_card
    const target = delta.target_user_id || field.owner_id
    const label = STATUS_MARKS[field.effect]!.label
    const actor = field.source_id || event.actor_user_id || target
    if (!actor || !target) continue
    const publicCards = tabletopPublicCards([{ event_id: event.event_id, position, reason: 'place', actor_user_id: actor, card: field.card }])
    const beatId = `field-place:${event.event_id}:${position}`
    steps.push({
      type: 'narration-row', beatId, tag: '放置' + label, tagColor: 'magic',
      html: `${escapeHtml(seatName(actor))} 为${escapeHtml(target === actor ? '自己' : seatName(target))}放置${escapeHtml(label)}`,
      effect: { kind: 'placement', label, actorId: actor, targetIds: [target], card: field.card, publicCards },
    }, {
      type: 'tabletop-play', beatId, action: {
        kind: 'status', placedStatus: field.effect, fromPlayerId: actor, toPlayerId: target,
        targetIds: [target], targetMode: actor === target ? 'self' : 'single', label,
        publicCards, cardImageUrl: publicCards[0]?.imageUrl, element: field.card?.element,
      },
    })
  }
  // A field delta represents one physical card, even when its face is masked.
  // Keep only the public zone, recipient and count for every viewpoint.
  const covers = new Map<string, { target: string; zone: string; count: number; added: boolean }>()
  for (const d of event.deltas || []) {
    const target = d.target_user_id || d.field_card?.owner_id
    if (!target) continue
    if (d.field_card?.mode === 'Cover' && (d.type === 'field_card_added' || d.type === 'field_card_removed')) {
      const zone = COVER_MARKS[d.field_card.effect]?.label || '盖牌'
      const added = d.type === 'field_card_added'
      const key = JSON.stringify([target, d.field_card.effect, added])
      const group = covers.get(key) || { target, zone, count: 0, added }
      group.count++
      covers.set(key, group)
    } else if (d.type === 'field_card_removed' && d.field_card?.mode === 'Effect') {
      const label = STATUS_MARKS[d.field_card.effect]?.label
      if (label) steps.push(markRow(target, '移除' + label, seatName(target) + ' · 已移除' + label))
    } else if (d.type === 'status' && d.field?.startsWith('status:') && d.value) {
      const key = d.field.slice(7)
      const label = STATUS_MARKS[key]?.label
      const duplicate = event.deltas?.some(other => other.field_card?.effect === key && other.target_user_id === target)
      if (label && !duplicate) steps.push(markRow(target, label, seatName(target) + (d.value > 0 ? ' · 获得' : ' · 移除') + label))
    } else if (d.type === 'token' && d.value && d.field) {
      const key = d.field.slice(d.field.indexOf(':') + 1)
      const label = TOKEN_MARKS[key]?.label || PERSISTENT_EFFECTS[key]?.label || (!HIDDEN_TOKEN_KEYS.has(key) && TOKEN_DISPLAY[key]?.label)
      if (label && !COVER_COUNT_TOKEN_KEYS.has(key)) {
        const detail = seatName(target) + ' · ' + label + (d.value > 0 ? ' +' : ' ') + d.value
        steps.push(markRow(target, '指示物', detail))
      }
    }
  }
  for (const { target, zone, count, added } of covers.values()) {
    const title = event.cause?.skill_name || event.skill_name || zone
    const detail = [seatName(target), title, (added ? '盖放 ' : '移除 ') + count + ' 张' + (zone === '祝福区' ? '祝福' : zone)].join(' · ')
    steps.push(markRow(target, '盖牌', detail))
    if (added) steps.push({ type: 'tabletop-play', action: {
      kind: 'resource', fromPlayerId: target, toPlayerId: target, label: title, cardBacks: { zone, count },
    } })
  }
  return steps
}

function markRow(playerId: string, label: string, detail: string): AtomicStep {
  return { type: 'narration-row', tagColor: 'skill', tag: label, html: escapeHtml(detail),
    effect: { kind: 'mark_change', label, detail, actorId: playerId, targetIds: [playerId] } }
}

export function actionTransitionSteps(event: TimelineEvent): AtomicStep[] {
  const actor = event.actor_user_id
  if (!actor || !hasPublicVisibility(event)) return []
  if (event.narrative_kind === 'field_effect_triggered' && event.effect_type === 'Poison' && event.field_card?.card) {
    const publicCards = tabletopPublicCards([{card:event.field_card.card, position:0, event_id:event.event_id, actor_user_id:actor, reason:'reveal'}])
    return [{type:'tabletop-play',action:{kind:'resource',skillStage:'cards',targetMode:'self',
      fromPlayerId:actor,toPlayerId:actor,label:'回合开始 · 中毒触发 · 基础法术伤害 1',publicCards}}]
  }
  if (event.gameplay_type === 'card_revealed' && event.action_type === 'discard') {
    const publicCards = event.hidden
      ? Array.from({length: event.card_count || 0}, (_, position) => ({
          key: `${event.event_id}:${position}`, card: {id: '', name: '', type: 'Magic' as const, element: 'Dark' as const, damage: 0, description: ''},
          reason: 'discard' as const, hidden: true,
        }))
      : tabletopPublicCards(event.cards?.map((card, position) => ({
          card, position, event_id: event.event_id, actor_user_id: actor, reason: 'discard',
        })))
    if (!publicCards.length) return []
    return [{ type: 'tabletop-play', action: { kind: 'resource', skillStage: 'cards', targetMode: 'self',
      fromPlayerId: actor, toPlayerId: actor, label: `${event.action_id?.endsWith('-cannot_act') ? '无法行动 · ' : ''}${event.hidden ? '暗弃' : '明弃'} ${publicCards.length} 张`, publicCards,
    } }]
  }
  if (event.hidden) return []
  if (event.narrative_kind === 'cannot_act_empty') {
    return [{ type: 'value-chip', playerId: actor, color: 'neutral', text: '空手 · 结束行动阶段' }]
  }
  if (event.narrative_kind === 'extra_action_skipped') {
    return [{ type: 'value-chip', playerId: actor, color: 'neutral', text: '放弃额外行动' }]
  }
  if (event.narrative_kind === 'extra_action_granted') {
    const action = actionNames[(event.extra_action_type || '').toLowerCase()] || ''
    const element = ELEMENT_NAMES[event.extra_action_element as Element]
    return [{ type: 'value-chip', playerId: actor, color: 'gain', text: `额外${element ? element + '系' : ''}${action}行动 +1` }]
  }
  return []
}
