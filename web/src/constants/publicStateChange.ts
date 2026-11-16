import type { TimelineDelta } from '../types/generated'
import { formLabel } from './forms'
import { PERSISTENT_EFFECTS } from './persistentEffects'

export const LIMIT_LABELS: Record<string, string> = {
  max_hand: '手牌上限', max_heal: '治疗上限', energy_cap: '能量上限',
}

/** Public transitions shared by the portrait, timeline and review. Go omits numeric zero. */
export function publicStateChange(delta: TimelineDelta): string | undefined {
  const limit = LIMIT_LABELS[delta.type]
  if (limit && (delta.before != null || delta.after != null)) {
    return `${limit} ${delta.before ?? 0} → ${delta.after ?? 0}`
  }
  if (delta.type === 'orientation') {
    if (delta.after_text === 'Tapped') return '横置'
    if (delta.after_text === 'Normal') return '转正'
  }
  if (delta.type === 'form') {
    const current = formLabel(delta.after_text)
    const previous = formLabel(delta.before_text)
    if (previous && current) return `${previous} → ${current}`
    if (current) return `进入${current}`
    if (previous) return `脱离${previous}`
  }
  if (delta.type === 'token' && delta.field?.startsWith('indicator:')) {
    const effect = PERSISTENT_EFFECTS[delta.field.slice('indicator:'.length)]
    if (!effect || !delta.value) return
    const current = delta.after ?? Math.max(0, (delta.before ?? 0) + delta.value)
    if (!current) return `${effect.label}结束`
    if (effect.showValue) {
      return effect.valueFormat === 'bonus' ? `${effect.label} +${current}` : `${effect.label} ×${current}`
    }
    return `${effect.label}生效`
  }
}
