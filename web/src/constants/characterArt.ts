import { portraitForm } from './forms'
import type { PlayerView } from '../types/game'

/**
 * 角色立绘路径。
 * - full：完整卡牌扫描图（含原卡框与技能文字），用作插画缺失时的原卡后备。
 * - art：无印刷文字的角色原画，在选角、座位、技能弹窗和演出中共用。
 */
export function characterFullCardSrc(roleId?: string | null): string {
  const role = String(roleId || '').trim()
  return role ? `/characters/${role}.png` : ''
}

export function characterArtSrc(roleId?: string | null, form?: string | null): string {
  const role = String(roleId || '').trim()
  if (portraitForm(role, form)) return `/characters/forms/${form}.webp`
  return role ? `/characters/art/${role}.webp` : ''
}

export function playerArtSrc(player?: Pick<PlayerView, 'role' | 'form'> | null): string {
  return characterArtSrc(player?.role, player?.form)
}
