import { cardArtSrc, hasPrintedCardArt } from './cardArt'
import type { Card } from '../types/game'
import type { ActionFlowCardDTO } from '../types/generated'

export const PUBLIC_CARD_REASON_LABEL = {
  played: '出牌', trigger: '触发牌', discard: '弃置', reveal: '展示', place: '放置', transfer: '公开交牌',
} as const

export interface TabletopPublicCard {
  key: string
  card: Card
  reason: keyof typeof PUBLIC_CARD_REASON_LABEL
  actorId?: string
  hidden?: boolean
  imageUrl?: string
  effectiveType?: Card['type']
  effectiveElement?: Card['element']
  effectiveDamage?: number
}

export function tabletopPublicCards(entries: readonly ActionFlowCardDTO[] | undefined): TabletopPublicCard[] {
  return (entries || []).filter(entry => entry.card?.name).map(entry => {
    const card = entry.card
    const converted = entry.effective_card
    return {
      key: `${entry.event_id}:${entry.position}`,
      card, reason: Object.prototype.hasOwnProperty.call(PUBLIC_CARD_REASON_LABEL, entry.reason)
        ? entry.reason as TabletopPublicCard['reason'] : 'reveal',
      actorId: entry.actor_user_id,
      imageUrl: hasPrintedCardArt(card) ? cardArtSrc(card) : undefined,
      ...(converted?.element && converted.element !== card.element ? { effectiveElement: converted.element } : {}),
      ...(converted?.type && converted.type !== card.type ? { effectiveType: converted.type } : {}),
      ...(converted && converted.damage !== card.damage ? { effectiveDamage: converted.damage } : {}),
    }
  })
}
