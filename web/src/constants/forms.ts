import type { TimelineDelta } from '../types/generated'

/**
 * 角色形态的展示名与座位芯片配色。key = PlayerView.form（引擎 model.Form* 常量）。
 * 座位形态徽章、形态变化动画与技能结果文案（"进入烈焰形态"）共用。
 * accent = 座位常驻形态光环与徽章的描边色。
 */
export const FORM_DISPLAY: Record<string, { role: string; label: string; cls: string; accent: string }> = {
  assassin_stealth_form: { role: 'assassin', label: '潜行', cls: 'bg-slate-900/75 text-violet-100 border-violet-400/50', accent: '#b7a6de' },
  saintess_mercy_form: { role: 'saintess', label: '怜悯', cls: 'bg-amber-900/70 text-amber-100 border-amber-400/50', accent: '#ebd092' },
  heroic_form: { role: 'valkyrie', label: '英灵形态', cls: 'bg-amber-800/70 text-amber-100 border-amber-500/40', accent: '#f0b54a' },
  arbiter_judgment_form: { role: 'arbiter', label: '审判形态', cls: 'bg-violet-800/70 text-violet-100 border-violet-500/40', accent: '#a98bff' },
  elf_archer_ritual_form: { role: 'elf_archer', label: '精灵祝福形态', cls: 'bg-emerald-800/70 text-emerald-100 border-emerald-500/40', accent: '#4fd39a' },
  magic_swordsman_shadow_form: { role: 'magic_swordsman', label: '暗影形态', cls: 'bg-slate-800/80 text-slate-100 border-slate-500/40', accent: '#8fa3c0' },
  war_homunculus_burst_form: { role: 'war_homunculus', label: '蓄势迸发形态', cls: 'bg-purple-900/70 text-purple-100 border-purple-500/40', accent: '#b07cff' },
  prayer_master_prayer_form: { role: 'prayer_master', label: '祈祷形态', cls: 'bg-amber-900/70 text-amber-100 border-amber-500/40', accent: '#f0d27a' },
  crimson_knight_hot_blooded_form: { role: 'crimson_knight', label: '热血沸腾形态', cls: 'bg-orange-900/70 text-orange-100 border-orange-500/40', accent: '#ff7a4d' },
  onmyoji_shikigami_form: { role: 'onmyoji', label: '式神形态', cls: 'bg-sky-900/70 text-sky-100 border-sky-500/40', accent: '#4fb0ff' },
  blaze_witch_flame_form: { role: 'blaze_witch', label: '烈焰形态', cls: 'bg-orange-900/70 text-orange-100 border-orange-500/40', accent: '#ff7a4d' },
  beast_samurai_iaijutsu_form: { role: 'beast_samurai', label: '御魂流居合形态', cls: 'bg-zinc-900/75 text-zinc-100 border-zinc-500/40', accent: '#c8c8d0' },
  holy_bow_holy_glory_form: { role: 'holy_bow', label: '圣煌形态', cls: 'bg-sky-900/70 text-sky-100 border-sky-500/40', accent: '#8fd0ff' },
  magic_lance_phantom_form: { role: 'magic_lancer', label: '幻影形态', cls: 'bg-slate-900/75 text-slate-100 border-slate-500/40', accent: '#8fa3c0' },
  bard_eternal_prisoner_form: { role: 'bard', label: '永恒囚徒形态', cls: 'bg-purple-900/70 text-purple-100 border-purple-500/40', accent: '#b07cff' },
  hero_exhaustion_form: { role: 'hero', label: '精疲力竭', cls: 'bg-amber-900/70 text-amber-100 border-amber-500/40', accent: '#d8a85a' },
  fighter_hundred_dragon_form: { role: 'fighter', label: '百式幻龙拳形态', cls: 'bg-red-900/70 text-red-100 border-red-500/40', accent: '#ff5d5d' },
  moon_goddess_dark_moon_form: { role: 'moon_goddess', label: '暗月形态', cls: 'bg-slate-900/75 text-slate-100 border-slate-500/40', accent: '#a07ce0' },
  blood_witch_bleeding_form: { role: 'blood_priestess', label: '流血形态', cls: 'bg-red-900/70 text-red-100 border-red-500/40', accent: '#e0435a' },
}

export function portraitForm(role?: string | null, form?: string | null) {
  const display = form ? FORM_DISPLAY[form] : undefined
  return display?.role === role ? display : undefined
}

/** 形态展示名；未登记的形态返回空串。 */
export function formLabel(form: string | undefined): string {
  return (form && FORM_DISPLAY[form]?.label) || ''
}

/** A cast is announced before its effects. Apply only the form changes owned by this cast. */
export function skillFormChanges(deltas: TimelineDelta[] | undefined): Record<string, string> | undefined {
  let changes: Record<string, string> | undefined
  for (const delta of deltas || []) {
    if (delta.type !== 'form' || !delta.target_user_id || !(delta.after_text || delta.before_text)) continue
    changes ??= {}
    changes[delta.target_user_id] = delta.after_text || ''
  }
  return changes
}
