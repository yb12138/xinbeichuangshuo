import { SKILL_ANIMATION_MAP } from './skillAnimationMap'

export type TabletopTargetMode = 'single' | 'group' | 'self' | 'pending'

// These casts apply to a group even when the server has reached only its first
// seat. Variable selections (including 天使祝福 and 百鬼夜行) use actual recipients.
const groupSkills = new Set([
  'magic_blast', 'destruction_storm',
  'sc_talisman_thunder', 'sc_talisman_wind', 'holy_lancer_radiance', 'hb_radiant_cannon',
  'ml_fullness', 'plague_outbreak', 'plague_toxic_nova', 'mb_thunder_scatter',
])

// Untargeted branches manipulate the owner’s hand, resources, posture or actions.
// A branch with public recipients always uses the actual seat(s).
const ownerSkills = new Set([
  'mb_charge', 'adventurer_lucky_fortune', 'arbiter_balance', 'arbiter_judgment_tide',
  'arbiter_law', 'arbiter_ritual', 'arbiter_ritual_break', 'bd_forbidden_verse',
  'bp_backflow', 'bp_bleeding', 'bs_beast_soul_will', 'bs_iaijutsu_style',
  'bs_one_strike_no_thought', 'bs_warrior_zanshin', 'bt_chrysalis', 'bt_dance', 'bt_life_fire',
  'bt_pilgrimage', 'bw_rebirth_clock', 'bw_witch_wrath', 'crk_calm_mind', 'crk_crimson_faith',
  'crk_crimson_pact', 'crk_hot_blood', 'css_blood_thorns', 'css_crimson_flash', 'css_dance',
  'elementalist_absorb', 'elf_ritual', 'fighter_psi_field', 'fighter_war_god_drive', 'gale_skill',
  'hb_auto_fill', 'hb_heavenly_bow', 'hb_radiant_descent', 'hero_exhaustion', 'hero_heart',
  'holy_lancer_holy_strike', 'holy_lancer_prayer', 'holy_lancer_revelation', 'hom_battle_pattern',
  'hom_rage_suppress', 'hom_rune_reforge', 'magic_surge', 'mercy', 'ml_dark_barrier',
  'ml_dark_bind', 'ml_dark_release', 'ms_asura_combo', 'ms_shadow_gather', 'ms_shadow_reject',
  'onmyoji_shikigami_descend', 'onmyoji_shikigami_shift', 'plague_blasphemy', 'plague_immortal',
  'prayer_enter_form', 'prayer_mana_tide', 'priest_divine_bless', 'priest_divine_revelation',
  'priest_guardian', 'sage_wisdom_codex', 'sc_incantation', 'se_feint', 'se_indomitable_will',
  'se_sword_soul_guard', 'ss_soul_amp', 'ss_soul_convert', 'ss_soul_devour', 'ss_soul_recall',
  'stealth', 'sword_shadow', 'valkyrie_divine_pursuit', 'valkyrie_order_seal',
  'valkyrie_peace_walker', 'water_shadow', 'wind_fury',
])

export function isGroupSkill(skillId?: string): boolean {
  return !!skillId && groupSkills.has(skillId)
}

export function tabletopTargetMode(sourceId: string, confirmedIds: readonly string[], skillId?: string, group = false): TabletopTargetMode {
  if (group || isGroupSkill(skillId)) return 'group'
  if (skillId && SKILL_ANIMATION_MAP[skillId]?.castAnchor === 'caster') return 'self'
  const distinct = new Set(confirmedIds.filter(Boolean))
  if (distinct.size > 1) return 'group'
  if (distinct.has(sourceId)) return 'self'
  if (distinct.size) return 'single'
  return skillId && ownerSkills.has(skillId) ? 'self' : 'pending'
}
