import type { ActionFlowEdgeDTO } from '../network/protocol'

export interface CombatVerdict {
  outcome: 'hit' | 'miss' | 'magic'
  title: string
  detail: string
}

export function combatVerdict(edge: ActionFlowEdgeDTO): CombatVerdict | undefined {
  if (edge.phase === 'missile') {
    if (edge.outcome === 'blocked') return {
      outcome: 'magic', title: '魔弹终止', detail: edge.outcome_reason === 'shield' ? '场上圣盾抵挡' : '圣光抵挡',
    }
    if (edge.outcome === 'passed') return { outcome: 'magic', title: '魔弹传递', detail: '威力 +1' }
    if (edge.outcome === 'ended') return { outcome: 'magic', title: '魔弹终止', detail: '传递结束' }
    if (edge.outcome === 'hit') return { outcome: 'magic', title: '承受魔弹', detail: damageDetail(edge) }
    return
  }
  const counter = ['counter', 'respond'].includes(edge.phase)
  if (!counter && edge.phase !== 'attack') return
  const outcome = edge.outcome
  if (outcome !== 'hit' && outcome !== 'miss') return
  const title = (counter ? '应战' : '') + (outcome === 'hit' ? '命中' : '未命中')
  const reasons: Record<string, string> = { light: '圣光抵挡', shield: '场上圣盾抵挡', counter: '被应战', forced: '强制命中' }
  const reason = reasons[edge.outcome_reason || '']
  const detail = [reason, outcome === 'hit' ? damageDetail(edge) : ''].filter(Boolean).join(' · ')
  return { outcome, title, detail }
}

function damageDetail(edge: ActionFlowEdgeDTO): string {
  const s = edge.settlement
  if (s?.status === 'pending') return ''
  const damage = s?.final_damage ?? (edge.damage && edge.damage > 0 ? edge.damage : undefined)
  if (typeof damage !== 'number') return ''
  return s?.heal_used && s.damage_before_heal !== undefined
    ? `${s.damage_before_heal} − 治疗 ${s.heal_used} = ${damage} 伤害` : `${damage} 伤害`
}
