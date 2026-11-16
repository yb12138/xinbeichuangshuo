import type { Card } from '../types/game'

export function cardRulesText(card: Card): string {
  if (card.type === 'Attack') {
    return `主动攻击或应战其他攻击时打出，命中时造成${card.damage}点攻击伤害。`
  }
  if (card.name === '圣盾') {
    return '（将此牌放置于目标角色前，他遭受攻击或【魔弹】时，移除此牌）视为未命中'
  }
  if (card.name === '魔弹') {
    return '（使用此牌）你右手边最近的一名对手选择以下一项发动：\n受到2点法术伤害③\n（打出1张【魔弹】【展示】）视为由你使用1张【魔弹】继续结算,且造成的法术伤害③额外+1\n（使用1张【圣光】【展示】或移除面前的【圣盾】）抵挡此次伤害'
  }
  if (card.name === '虚弱') {
    return '（将此牌放置于目标角色前，他的行动阶段开始前）他选择以下一项发动：\n1.跳过他的行动阶段\n2.（摸3张牌【强制】）继续他的行动阶段'
  }
  if (card.name === '中毒') {
    return '（将此牌放置于目标角色前，他的行动阶段开始前）对他造成1点法术伤害③'
  }
  if (card.name === '圣光') {
    return '抵挡一次攻击或【魔弹】。'
  }
  return card.description
}
