<script setup lang="ts">
import { computed, inject, ref, watch } from 'vue'
import { usePresentationSettingsStore } from '../stores/presentationSettings.store'
import { useInterruptStore } from '../stores/interrupt.store'
import { useInteractionController } from '../composables/useInteractionController'
import { useSnapshotStore } from '../stores/snapshot.store'
import AllocationOverlayRenderer from './prompt/renderers/AllocationOverlayRenderer.vue'
import CardPickerPromptRenderer from './prompt/renderers/CardPickerPromptRenderer.vue'
import DecisionOverlayRenderer from './prompt/renderers/DecisionOverlayRenderer.vue'
import DirectionPromptRenderer from './prompt/renderers/DirectionPromptRenderer.vue'
import ExtractPromptRenderer from './prompt/renderers/ExtractPromptRenderer.vue'
import FraudElementRenderer from './prompt/renderers/FraudElementRenderer.vue'
import ResponsePromptRenderer from './prompt/renderers/ResponsePromptRenderer.vue'
import CounterFlowRenderer from './prompt/renderers/CounterFlowRenderer.vue'
import { useBattleInteractionState } from '../composables/useBattleInteractionState'
import { cardArtSrc } from '../constants/cardArt'
import SkillChoicePromptRenderer from './prompt/renderers/SkillChoicePromptRenderer.vue'
import TargetPickerPromptRenderer from './prompt/renderers/TargetPickerPromptRenderer.vue'
import DockStripActions from './prompt/renderers/DockStripActions.vue'
import { DECISION_DOCKED } from './prompt/dockContext'
import { optionPreview } from './prompt/optionPreview'
import { promptRendererUsesInlineSurface, selectPromptRenderer } from './prompt/rendererRegistry'
import type { PromptOption } from '../types/game'

const interruptStore = useInterruptStore()
const presentationSettings = usePresentationSettingsStore()
const inputBlocked = computed(() => interruptStore.isSubmitting || !!interruptStore.pendingRequest || interruptStore.promptGated)
const snapshotStore = useSnapshotStore()
const interaction = useInteractionController()

const {
  prompt,
  myPlayerId,
  playerViews,
  selectedExtractIndices,
  selectedInlineCardIDs,
  playerOptionEntries,
  selectedPromptTargetOptionIndexes,
  nonPlayerOptions,
  canCancelPrompt,
  showPromptError,
  cancelPrompt,
  submitConfirm,
  submitOptionIndex,
  submitOptionIndexes,
  submitTargetSelection,
  submitSelectedCardIDs,
  submitRespondTake,
  submitRespondCounter,
  submitRespondDefend,
} = interaction
// Renderers own small local drafts (numeric/branch picks). A new decision can
// reuse exactly the same option IDs, so option identity cannot identify it.
// Repeated synchronization of an identified decision still keeps its draft.
const promptRendererEpoch = ref(0)
watch(
  () => prompt.value?.prompt_id ? `${prompt.value.match_id || ''}/${prompt.value.prompt_id}` : prompt.value,
  () => { promptRendererEpoch.value++ },
  { flush: 'sync' },
)
const myHand = computed(() => playerViews.value[myPlayerId.value]?.hand || [])
const myPromptSelectableCards = computed(() => {
  const player = playerViews.value[myPlayerId.value]
  const handCards = (player?.hand || []).map((card, index) => ({ card, index }))
  const blessingCards = (player?.field || [])
    .filter((fieldCard) => fieldCard?.mode === 'Cover' && fieldCard.effect === 'ElfBlessing' && !!fieldCard.card)
    .map((fieldCard, offset) => ({
      card: fieldCard.card!,
      index: handCards.length + offset,
    }))
  return [...handCards, ...blessingCards]
})

// 行动选择（攻击/法术/购买/提取/合成）不在这里显示，由 ActionPanel 承载
const isActionSelectionPrompt = computed(() => {
  if (!prompt.value) return false
  return prompt.value.presentation?.kind === 'action_hub'
})

const isVisible = computed(() =>
  prompt.value !== null && prompt.value.player_id === myPlayerId.value && !isActionSelectionPrompt.value
)

const autoResolvedPromptKey = ref('')

watch(() => prompt.value, () => {
  if (!prompt.value) {
    autoResolvedPromptKey.value = ''
  }
})

const hasCounterOption = computed(() => {
  if (!prompt.value?.options?.length) return false
  return prompt.value.options.some((option) => promptOptionResponseKind(option) === 'counter')
})

const hasDefendOption = computed(() => {
  if (!prompt.value?.options?.length) return false
  return prompt.value.options.some((option) => promptOptionResponseKind(option) === 'defend')
})

/**
 * 战斗响应弹框（被攻击 / 魔弹传递）：以引擎声明的 presentation 为准，而不是"有没有应战/防御按钮"。
 * 引擎只在有可用牌时才给出应战/防御，"只能承受"的提示也必须仍按响应弹框渲染（停靠在行动区内），
 * 否则会掉进通用决策浮层，和行动区叠成两层。
 */
const isCombatResponsePrompt = computed(() => {
  if (!prompt.value?.options?.length) return false
  if (prompt.value.presentation?.kind !== 'response') return false
  return prompt.value.options.some((option) => promptOptionResponseKind(option) !== null)
})

const hasCounterOrDefend = computed(() => {
  if (!prompt.value?.options?.length) return false
  return hasCounterOption.value || hasDefendOption.value || isCombatResponsePrompt.value
})

type ResponseActionKind = 'take' | 'counter' | 'defend' | null

const isResponsePrompt = computed(() => prompt.value?.presentation?.kind === 'response')

function responseOptionKindByID(optionId: string): ResponseActionKind {
  const id = String(optionId || '').trim().toLowerCase()
  if (id === 'take' || id === 'take_damage') return 'take'
  if (id === 'counter') return 'counter'
  if (id === 'defend') return 'defend'
  return null
}

function promptOptionResponseKind(option: { id?: string }): ResponseActionKind {
  if (!isResponsePrompt.value) return null
  return responseOptionKindByID(option.id || '')
}

function promptAttackElementName(raw: string): string {
  const lower = String(raw || '').trim().toLowerCase()
  if (lower === 'water') return '水系'
  if (lower === 'fire') return '火系'
  if (lower === 'earth') return '地系'
  if (lower === 'wind') return '风系'
  if (lower === 'thunder') return '雷系'
  if (lower === 'light') return '光系'
  if (lower === 'dark') return '暗灭'
  return String(raw || '').trim()
}

const isAttackResponsePrompt = computed(() =>
  !!prompt.value && prompt.value.presentation?.kind === 'response' &&
  (prompt.value.options || []).some((option) => promptOptionResponseKind(option) === 'take') &&
  !!String(prompt.value.attack_element || '').trim()
)

const responseAttackElementHintText = computed(() => {
  const ctx = prompt.value?.response_context
  if (ctx?.kind === 'magic_missile') {
    const next = ctx.next_target_id ? playerViews.value[ctx.next_target_id] : null
    const direction = ctx.direction === 'left' || ctx.direction === 'reverse' ? '逆向' : '默认方向'
    return `魔弹 · 当前威力 ${ctx.current_damage ?? ctx.damage ?? '待结算'} · ${direction}${next ? ` · 传递至 ${next.name || next.id}` : ''}`
  }
  if (ctx?.kind === 'attack') return `此次攻击：${promptAttackElementName(ctx.attack_element || '')} · ${ctx.damage_status === 'declared' ? '宣告伤害' : '当前伤害'} ${ctx.damage ?? '待结算'}${ctx.cannot_counter ? ' · 禁止应战' : ' · 可用牌已高亮'}`
  if (!prompt.value || !isAttackResponsePrompt.value) return ''
  const attackElement = String(prompt.value.attack_element || '').trim()
  const displayName = promptAttackElementName(attackElement)
  if (!displayName) return ''
  const faction = String(prompt.value.attack_faction || '').trim()
  if (hasCounterOption.value) {
    return faction
      ? `此次攻击：${displayName} · ${faction}命格（应战需同系、${faction}命格或暗灭）`
      : `此次攻击系别：${displayName}（应战需同系或暗灭）`
  }
  // 没有应战选项有两种原因：攻击本身不可应战（引擎在 effect_hints 里写明），或手里没有能应战的牌。
  // 后者不能写"无法应战"，否则像是规则不允许（如被应战反弹回来的攻击照样能再应战）。
  const unrespondable = (prompt.value.effect_hints || []).some((hint) => hint.includes('无法应战'))
  const counterRule = faction ? `同系、${faction}命格或暗灭` : '同系或暗灭'
  if (unrespondable) {
    return hasDefendOption.value
      ? `此次攻击系别：${displayName}（本次攻击无法应战）`
      : `此次攻击系别：${displayName} · 本次攻击无法应战，只能承受`
  }
  if (!hasDefendOption.value) return `此次攻击系别：${displayName} · 没有可应战（${counterRule}）或防御的牌，只能承受`
  return `此次攻击系别：${displayName}（没有可应战的${counterRule}牌）`
})

const isMagicMissilePrompt = computed(() => {
  const p = prompt.value?.presentation
  return p?.kind === 'response' && p?.layout === 'magic_missile'
})

const isPlagueDeathTouchElementPrompt = computed(() =>
  prompt.value?.presentation?.kind === 'card_picker' && prompt.value?.presentation?.card_filter === 'plague_death_touch_element'
)

const isElfElementalShotPickPrompt = computed(() =>
  prompt.value?.presentation?.kind === 'card_picker' && prompt.value?.presentation?.card_filter === 'magic_or_elf_blessing'
)

const promptEffectHints = computed(() =>
  Array.isArray(prompt.value?.effect_hints)
    ? prompt.value.effect_hints.map((hint) => String(hint || '').trim()).filter((hint) => hint.length > 0)
    : []
)

const promptInteraction = computed(() => prompt.value?.interaction ?? null)

/** 当前提示所属技能的完整描述：优先 skill_id，否则按文案里的【技能名】在角色数据中查找。 */
const promptSkillDescription = computed(() => {
  const p = prompt.value
  if (!p) return ''
  const skillId = String(p.skill_id || '').trim()
  const title = (String(p.message || '').match(/【([^】]+)】/) || [])[1] || ''
  for (const character of Object.values(snapshotStore.characters)) {
    const skill = character.skills?.find((s) => (skillId && s.id === skillId) || (!skillId && title && s.title === title))
    if (skill) return skill.description || ''
  }
  return ''
})

// —— 停靠窄条（规范图模板 3/4/5）：选目标 / 选手牌 / 选扩展区盖牌在棋盘上作答 ——
const docked = inject(DECISION_DOCKED, false)

/** 当前提示用到的选择数量（目标 / 手牌 / 扩展区）。 */
const stripSelectedCount = computed(() => {
  const p = prompt.value?.presentation
  if (p?.kind === 'target_picker') return interruptStore.selectedTargets.length
  if (p?.card_source === 'field') return interruptStore.selectedFieldOptionIndexes.length
  return isNonHandChooseCardsMultiMode.value ? selectedInlineCardIDs.value.length : interruptStore.selectedHandIndexes.length
})

const dockStripVisible = computed(() => {
  if (!docked || !isVisible.value || !prompt.value) return false
  if (showDecisionOverlay.value || isSkillChoicePrompt.value || isExtractPrompt.value) return false
  return promptRendererKey.value === 'target_picker' || promptRendererKey.value === 'card_picker' || isFieldCoverSelectionPrompt()
})

/** 窄条那一行优先用后端的原话（"请选择要弃置的1张手牌"），去掉已在来由条里的【技能名】。 */
const dockStripMessage = computed(() => {
  const own = String(prompt.value?.message || '').replace(/^【[^】]+】\s*[:：]?\s*/, '').trim()
  if (own) return own
  return promptRendererKey.value === 'target_picker' ? targetSelectionPromptMessage.value : cardPickerPromptMessage.value
})

/** 目标选择一般点一下就提交；只有多目标或需要手动确认时才显示确认按钮。 */
const dockStripShowConfirm = computed(() =>
  promptRendererKey.value === 'target_picker' ? promptRequiresManualTargetConfirm.value : true,
)

function promptSelectedCountForContract(): number {
  const contract = promptInteraction.value
  if (!contract || contract.submit_action !== 'select') return 0
  if (contract.selection_source === 'field' && contract.selection_value === 'option_index') {
    return interruptStore.selectedFieldOptionIndexes.length
  }
  if (contract.selection_source === 'hand' && contract.selection_value === 'card_id') {
    return isNonHandChooseCardsMultiMode.value
      ? selectedInlineCardIDs.value.length
      : interruptStore.selectedHandIndexes.length
  }
  if (contract.selection_source === 'target') {
    return interruptStore.selectedTargets.length
  }
  return 0
}

function canConfirmManualSelectContract(): boolean | null {
  const contract = promptInteraction.value
  if (!prompt.value || !contract || contract.submit_action !== 'select' || contract.confirm_mode !== 'manual') return null
  if (contract.selection_source === 'field' && contract.selection_value === 'option_index') {
    const cCount = promptSelectedCountForContract()
    return cCount >= prompt.value.min && cCount <= prompt.value.max
  }
  if (contract.selection_source === 'hand' && contract.selection_value === 'card_id') {
    if (isPlagueDeathTouchElementPrompt.value) {
      return resolvePlagueDeathTouchElementOptionIndex() !== null
    }
    const cCount = promptSelectedCountForContract()
    return cCount >= prompt.value.min && cCount <= prompt.value.max
  }
  if (contract.selection_source === 'target') {
    const tCount = promptSelectedCountForContract()
    if (contract.selection_value === 'option_index') {
      return (
        tCount >= prompt.value.min &&
        tCount <= prompt.value.max &&
        selectedPromptTargetOptionIndexes.value.length === tCount
      )
    }
    return tCount >= prompt.value.min && tCount <= prompt.value.max
  }
  if (contract.selection_source === 'option' && contract.selection_value === 'option_index') {
    const cCount = selectedExtractIndices.value.length
    return cCount >= prompt.value.min && cCount <= prompt.value.max
  }
  return null
}

const needsCardSelection = computed(() => {
  if (!prompt.value) return false
  if (isSystemBranchPromptChoice()) return false
  const p = prompt.value.presentation
  // card_picker prompts require card selection
  if (p?.kind === 'card_picker') return true
  if (promptHasHandCardOptions.value) return true
  if (hasCounterOrDefend.value) return true
  return false
})

const needsTargetSelection = computed(() => {
  if (!prompt.value) return false
  return prompt.value.presentation?.kind === 'target_picker'
})

const promptRequiresManualTargetConfirm = computed(() => {
  if (!prompt.value || prompt.value.presentation?.kind !== 'target_picker') return false
  // Multi-target pickers require a manual confirm step
  return true
})

const needsCounterTargetSelection = computed(() => {
  if (!prompt.value) return false
  const ids = prompt.value.counter_target_ids
  return hasCounterOrDefend.value && !!ids && ids.length > 0
})

const isConfirmType = computed(() => {
  if (!prompt.value) return false
  const kind = prompt.value.presentation?.kind
  return !!kind && kind !== 'card_picker' && kind !== 'target_picker' && kind !== 'action_hub'
})

const isExtractPrompt = computed(() => prompt.value?.presentation?.layout === 'extract')

// 圣疗 3 点治疗分配：每个目标独立 0..3 数字选择，当前前端允许总和不超过 3。
const isSaintHealAllocatePrompt = computed(() => prompt.value?.presentation?.layout === 'heal_allocate')
const saintHealAllocations = ref<number[]>([])
const saintHealTotal = computed(() => prompt.value?.response_context?.allocation_total ?? 3)

// 符文改造分配：战纹/魔纹 0..3 数字选择，要求总和=3。
const isRuneReforgeAllocatePrompt = computed(() => prompt.value?.presentation?.layout === 'rune_allocate')
const runeReforgeAllocations = ref<number[]>([])
const runeReforgeTotal = computed(() => prompt.value?.response_context?.allocation_total ?? 3)

// 血腥祷言分配：两名队友逐行分配，要求总和等于本次 X。
const isBloodPrayerAllocatePrompt = computed(() => prompt.value?.presentation?.layout === 'blood_prayer_allocate')
const bloodPrayerAllocations = ref<number[]>([])

watch(
  () => prompt.value?.prompt_id || prompt.value,
  () => {
    if (isSaintHealAllocatePrompt.value && prompt.value) {
      saintHealAllocations.value = prompt.value.options.map(() => prompt.value?.response_context?.allocation_min ?? 0)
    } else {
      saintHealAllocations.value = []
    }
    if (isRuneReforgeAllocatePrompt.value && prompt.value) {
      runeReforgeAllocations.value = prompt.value.options.map(() => prompt.value?.response_context?.allocation_min ?? 0)
    } else {
      runeReforgeAllocations.value = []
    }
    if (isBloodPrayerAllocatePrompt.value && prompt.value) {
      bloodPrayerAllocations.value = prompt.value.options.map(() => prompt.value?.response_context?.allocation_min ?? 0)
    } else {
      bloodPrayerAllocations.value = []
    }
  },
  { immediate: true }
)

const allocationRows = computed(() => (prompt.value?.options || []).map(option => {
  const target = playerViews.value[option.target_id || option.id]
  return { ...option, detail: target ? `当前治疗 ${target.heal}/${target.max_heal}` : '' }
}))
const allocationMin = computed(() => prompt.value?.response_context?.allocation_min ?? 0)
const allocationMax = computed(() => prompt.value?.response_context?.allocation_max)
function allocationIsValid(values: number[], total: number, defaultExact: boolean) {
  if (inputBlocked.value || !values.length) return false
  const ctx = prompt.value?.response_context
  if (values.some(value => !Number.isInteger(value) || value < allocationMin.value || value > (allocationMax.value ?? total))) return false
  const sum = values.reduce((a, b) => a + b, 0)
  return (ctx?.allocation_exact ?? defaultExact) ? sum === total : sum <= total
}

const saintHealRemaining = computed(() => {
  const used = saintHealAllocations.value.reduce((s, v) => s + (v || 0), 0)
  return saintHealTotal.value - used
})

const runeReforgeRemaining = computed(() => {
  const used = runeReforgeAllocations.value.reduce((s, v) => s + (v || 0), 0)
  return runeReforgeTotal.value - used
})

const bloodPrayerTotal = computed(() => prompt.value?.response_context?.allocation_total ?? 0)

const bloodPrayerRemaining = computed(() => {
  const used = bloodPrayerAllocations.value.reduce((s, v) => s + (v || 0), 0)
  return bloodPrayerTotal.value - used
})

function setSaintHealAllocation(index: number, value: number) {
  if (!isSaintHealAllocatePrompt.value) return
  const current = saintHealAllocations.value[index] || 0
  const otherSum = saintHealAllocations.value.reduce((s, v, i) => s + (i === index ? 0 : (v || 0)), 0)
  const maxAllowed = Math.max(0, saintHealTotal.value - otherSum)
  const clamped = Math.max(allocationMin.value, Math.min(value, Math.min(allocationMax.value ?? saintHealTotal.value, maxAllowed)))
  if (clamped === current) return
  const next = saintHealAllocations.value.slice()
  next[index] = clamped
  saintHealAllocations.value = next
}

function setRuneReforgeAllocation(index: number, value: number) {
  if (!isRuneReforgeAllocatePrompt.value) return
  const current = runeReforgeAllocations.value[index] || 0
  const otherSum = runeReforgeAllocations.value.reduce((s, v, i) => s + (i === index ? 0 : (v || 0)), 0)
  const maxAllowed = Math.max(0, runeReforgeTotal.value - otherSum)
  const clamped = Math.max(allocationMin.value, Math.min(value, Math.min(allocationMax.value ?? runeReforgeTotal.value, maxAllowed)))
  if (clamped === current) return
  const next = runeReforgeAllocations.value.slice()
  next[index] = clamped
  runeReforgeAllocations.value = next
}

function setBloodPrayerAllocation(index: number, value: number) {
  if (!isBloodPrayerAllocatePrompt.value) return
  const current = bloodPrayerAllocations.value[index] || 0
  const otherSum = bloodPrayerAllocations.value.reduce((s, v, i) => s + (i === index ? 0 : (v || 0)), 0)
  const maxAllowed = Math.max(0, bloodPrayerTotal.value - otherSum)
  const clamped = Math.max(allocationMin.value, Math.min(value, Math.min(allocationMax.value ?? bloodPrayerTotal.value, maxAllowed)))
  if (clamped === current) return
  const next = bloodPrayerAllocations.value.slice()
  next[index] = clamped
  bloodPrayerAllocations.value = next
}

const canSubmitSaintHeal = computed(() => {
  if (!isSaintHealAllocatePrompt.value) return false
  if (saintHealAllocations.value.length === 0) return false
  // 允许总和 <= 3（不强制等于 3）
  return allocationIsValid(saintHealAllocations.value, saintHealTotal.value, false)
})

const canSubmitRuneReforge = computed(() => {
  if (!isRuneReforgeAllocatePrompt.value) return false
  if (runeReforgeAllocations.value.length === 0) return false
  // 符文改造强制总和 = 3
  return allocationIsValid(runeReforgeAllocations.value, runeReforgeTotal.value, true)
})

const canSubmitBloodPrayer = computed(() => {
  if (!isBloodPrayerAllocatePrompt.value) return false
  if (bloodPrayerAllocations.value.length !== 2) return false
  return allocationIsValid(bloodPrayerAllocations.value, bloodPrayerTotal.value, true)
})

function submitSaintHealAllocation() {
  if (!canSubmitSaintHeal.value) {
    showPromptError(`治疗分配无效（总和不能超过 ${saintHealTotal.value}）`)
    return
  }
  submitOptionIndexes([...saintHealAllocations.value])
}

function submitRuneReforgeAllocation() {
  if (!canSubmitRuneReforge.value) {
    showPromptError(`分配无效（战纹+魔纹之和必须等于 ${runeReforgeTotal.value}）`)
    return
  }
  submitOptionIndexes([...runeReforgeAllocations.value])
}

function submitBloodPrayerAllocation() {
  if (!canSubmitBloodPrayer.value) {
    showPromptError(`分配无效（治疗点数之和必须等于 ${bloodPrayerTotal.value}）`)
    return
  }
  submitOptionIndexes([...bloodPrayerAllocations.value])
}









function toggleExtractOption(index: number) {
  interaction.toggleExtractOption(index, prompt.value?.max ?? 2)
}

function confirmExtractSelection() {
  const min = prompt.value?.min ?? 1
  const max = prompt.value?.max ?? 2
  const sel = selectedExtractIndices.value
  if (sel.length < min || sel.length > max) return
  interaction.submitOptionIndexes(sel)
}

const isSpiritCasterPowerPickPrompt = computed(() => {
  const p = prompt.value?.presentation
  return p?.kind === 'card_picker' && p?.card_source === 'field'
})

const showConfirmButtonSection = computed(() => {
  return (
    isConfirmType.value &&
    !!prompt.value?.options?.length &&
    !needsCardSelection.value &&
    !needsTargetSelection.value &&
    !isSpiritCasterPowerPickPrompt.value
  )
})

const isResponseSkillConfirmPrompt = computed(() => {
  return prompt.value?.presentation?.kind === 'skill_choice'
})

function handleOptionClick(optionId: string) {
  if (inputBlocked.value) return
  if (optionId === 'counter_disabled') {
    showPromptError('此攻击无法应战')
    return
  }
  if (prompt.value?.presentation?.kind === 'skill_choice') {
    const idx = prompt.value.options.findIndex((o: { id: string }) => o.id === optionId)
    if (idx >= 0) {
      submitOptionIndex(idx)
    } else {
      cancelPrompt()
    }
    return
  }
  const structuredOptionKind = prompt.value?.presentation?.kind
  if (structuredOptionKind === 'branch_select' || structuredOptionKind === 'numeric') {
    const optionIndex = prompt.value?.options?.findIndex((o: { id: string }) => o.id === optionId) ?? -1
    if (optionIndex >= 0) {
      if (structuredOptionKind !== 'branch_select' && prompt.value?.presentation?.has_decline && optionIndex === (prompt.value.presentation.decline_index ?? 0)) {
        cancelPrompt()
        return
      }
      submitOptionIndex(optionIndex)
      return
    }
    if (optionId === 'skip' || optionId === 'cancel') {
      cancelPrompt()
      return
    }
  }
  if (optionId === 'skip' || optionId === 'cancel') {
    cancelPrompt()
    return
  }
  if (optionId === 'refuse') {
    // 魔爆冲击“不弃牌”是规则内显式选项，直接走 Cancel 语义。
    cancelPrompt()
    return
  }
  if (optionId === 'confirm') {
    submitConfirm()
    return
  }
  const optionIndex = prompt.value?.options?.findIndex((o: { id: string }) => o.id === optionId) ?? -1
  if (prompt.value?.presentation?.kind !== 'branch_select' && prompt.value?.presentation?.has_decline && optionIndex === (prompt.value.presentation.decline_index ?? 0)) {
    cancelPrompt()
    return
  }
  // 魔弹融合等确认选项：yes=0, no=1
  if (optionId === 'yes' || optionId === 'no') {
    submitOptionIndex(optionId === 'yes' ? 0 : 1)
    return
  }
  // 魔弹掌控方向选择：normal=0, reverse=1
  if (optionId === 'normal' || optionId === 'reverse') {
    submitOptionIndex(optionId === 'normal' ? 0 : 1)
    return
  }
  const responseKind = promptOptionResponseKind({ id: optionId })
  if (responseKind === 'take') {
    submitRespondTake()
    return
  }
  if (responseKind === 'counter') {
    // 应战改为两步：① 选应战牌 → ② 选目标（与攻击行动一致），这里只进入流程
    if (needsCounterTargetSelection.value) {
      startCounterFlow()
      return
    }
    if (interruptStore.selectedHandIndexes.length === 0) {
      showPromptError(isMagicMissilePrompt.value ? '请先选择一张【魔弹】进行传递' : '请先选择一张攻击牌进行应战')
      return
    }
    if (needsCounterTargetSelection.value && !interruptStore.promptCounterTarget) {
      showPromptError('请先选择反弹目标（攻击方的队友）')
      return
    }
    if (!submitRespondCounter(isMagicMissilePrompt.value)) return
    return
  }
  if (responseKind === 'defend') {
    if (interruptStore.selectedHandIndexes.length === 0) {
      showPromptError('请先选择一张【圣光】进行防御（圣盾需提前放置）')
      return
    }
    if (!submitRespondDefend()) return
    return
  }
  if (isNonHandChooseCardsMultiMode.value && isNonHandChooseCardOption(optionId)) {
    toggleInlineCardOption(optionId)
    return
  }
  {
    const optionIndex = prompt.value?.options?.findIndex((o: { id: string }) => o.id === optionId) ?? -1
    if (optionIndex >= 0) {
      submitOptionIndex(optionIndex)
    } else {
      const index = parseInt(optionId, 10)
      if (!Number.isNaN(index)) {
        submitOptionIndex(index)
      } else {
        showPromptError('当前选项缺少可提交的 option index，请刷新后重试')
      }
    }
  }
}

function normalizeElementToken(raw: string): string {
  const text = String(raw || '').trim().toLowerCase()
  if (!text) return ''
  if (text.includes('water') || text.includes('水')) return 'Water'
  if (text.includes('fire') || text.includes('火')) return 'Fire'
  if (text.includes('earth') || text.includes('地')) return 'Earth'
  if (text.includes('wind') || text.includes('风')) return 'Wind'
  if (text.includes('thunder') || text.includes('雷')) return 'Thunder'
  if (text.includes('light') || text.includes('光')) return 'Light'
  if (text.includes('dark') || text.includes('暗')) return 'Dark'
  return ''
}

function resolvePlagueDeathTouchElementOptionIndex(): number | null {
  if (!isPlagueDeathTouchElementPrompt.value || !prompt.value) return null
  if (interruptStore.selectedHandIndexes.length <= 0) return null
  const selectedIndex = interruptStore.selectedHandIndexes[0]
  if (selectedIndex == null || selectedIndex < 0 || selectedIndex >= myHand.value.length) return null
  const selectedCard = myHand.value[selectedIndex]
  if (!selectedCard?.element) return null

  const targetElement = selectedCard.element
  for (let i = 0; i < prompt.value.options.length; i++) {
    const option = prompt.value.options[i]
    if (!option) continue
    const optionElement = normalizeElementToken(`${option.label || ''} ${option.button_label || ''}`) || normalizeElementToken(option.id || '')
    if (optionElement && optionElement === targetElement) return i
  }
  return null
}

const canConfirmPrompt = computed(() => {
  if (inputBlocked.value) return false
  if (!prompt.value) return false
  const contractResult = canConfirmManualSelectContract()
  if (contractResult !== null) return contractResult
  if (isPlagueDeathTouchElementPrompt.value) {
    return resolvePlagueDeathTouchElementOptionIndex() !== null
  }
  if (promptRequiresManualTargetConfirm.value) {
    const tCount = interruptStore.selectedTargets.length
    return (
      tCount >= prompt.value.min &&
      tCount <= prompt.value.max &&
      selectedPromptTargetOptionIndexes.value.length === tCount
    )
  }
  if (promptHasHandCardOptions.value) {
    const cCount = interruptStore.selectedHandIndexes.length
    return cCount >= prompt.value.min && cCount <= prompt.value.max
  }
  if (prompt.value.presentation?.kind === 'target_picker') {
    const tCount = interruptStore.selectedTargets.length
    return tCount >= prompt.value.min && tCount <= prompt.value.max
  }
  if (prompt.value.presentation?.kind === 'card_picker') {
    const cCount = isNonHandChooseCardsMultiMode.value
      ? selectedInlineCardIDs.value.length
      : isFieldCoverSelectionPrompt()
        ? interruptStore.selectedFieldOptionIndexes.length
      : interruptStore.selectedHandIndexes.length
    return cCount >= prompt.value.min && cCount <= prompt.value.max
  }
  return true
})

function confirmPromptAction() {
  if (inputBlocked.value || !canConfirmPrompt.value) return
  const interactionContract = promptInteraction.value

  if (interactionContract?.submit_action === 'select' && interactionContract.confirm_mode === 'manual') {
    if (interactionContract.selection_source === 'field' && interactionContract.selection_value === 'option_index') {
      const indexes = interruptStore.selectedFieldOptionIndexes
      if (indexes.length > 0) {
        submitOptionIndexes(indexes)
      }
      return
    }
    if (interactionContract.selection_source === 'hand' && interactionContract.selection_value === 'card_id') {
      if (isPlagueDeathTouchElementPrompt.value) {
        const optionIndex = resolvePlagueDeathTouchElementOptionIndex()
        if (optionIndex === null) {
          showPromptError('请先在手牌区选择可用于死亡之触的同系牌')
          return
        }
        submitOptionIndex(optionIndex)
        return
      }
      if (isNonHandChooseCardsMultiMode.value) {
        submitSelectedCardIDs(selectedInlineCardIDs.value)
        return
      }
      const cardIDs = selectedPromptHandCardIDs(interruptStore.selectedHandIndexes)
      if (cardIDs.length === interruptStore.selectedHandIndexes.length) {
        submitSelectedCardIDs(cardIDs)
        return
      }
      showPromptError('当前卡牌选择缺少 card_id，请刷新后重试')
      return
    }
    if (interactionContract.selection_source === 'target') {
      if (interactionContract.selection_value === 'option_index') {
        const targetOptionIndexes = selectedPromptTargetOptionIndexes.value
        if (targetOptionIndexes.length !== interruptStore.selectedTargets.length) {
          showPromptError('请选择有效目标')
          return
        }
        submitOptionIndexes(targetOptionIndexes)
        return
      }
      submitTargetSelection()
      return
    }
  }

  if (isFieldCoverSelectionPrompt()) {
    const indexes = interruptStore.selectedFieldOptionIndexes
    if (indexes.length > 0) {
      submitOptionIndexes(indexes)
    }
    return
  }

  if (isPlagueDeathTouchElementPrompt.value) {
    const optionIndex = resolvePlagueDeathTouchElementOptionIndex()
    if (optionIndex === null) {
      showPromptError('请先在手牌区选择可用于死亡之触的同系牌')
      return
    }
    submitOptionIndex(optionIndex)
    return
  }

  if (promptRequiresManualTargetConfirm.value) {
    const targetOptionIndexes = selectedPromptTargetOptionIndexes.value
    if (targetOptionIndexes.length !== interruptStore.selectedTargets.length) {
      showPromptError('请选择有效的治疗目标')
      return
    }
    submitOptionIndexes(targetOptionIndexes)
    return
  }

  if (prompt.value?.presentation?.kind === 'target_picker' && interruptStore.selectedTargets.length > 0) {
    if (interruptStore.selectedTargets.length === 1) {
      const targetId = interruptStore.selectedTargets[0]
      if (!targetId) return
      submitTargetSelection()
    } else {
      submitTargetSelection()
    }
    return
  }

  if (isNonHandChooseCardsMultiMode.value) {
    if (selectedInlineCardIDs.value.length > 0 || prompt.value?.min === 0) {
      submitSelectedCardIDs(selectedInlineCardIDs.value)
    }
    return
  }

  const indices = interruptStore.selectedHandIndexes
  if (prompt.value?.presentation?.kind === 'card_picker' && indices.length === 0 && prompt.value.min === 0) {
    submitSelectedCardIDs([])
    return
  }
  if (indices.length > 0) {
    const cardIDs = selectedPromptHandCardIDs(indices)
    if (cardIDs.length === indices.length) {
      submitSelectedCardIDs(cardIDs)
      return
    }
    showPromptError('当前卡牌选择缺少 card_id，请刷新后重试')
  }
}

function parseCocoonFieldIndexFromOptionLabel(label: string): number | null {
  const matched = String(label || '').match(/茧\[(\d+)\]/)
  if (!matched) return null
  const parsed = Number.parseInt(matched[1] || '', 10)
  if (!Number.isFinite(parsed) || parsed < 0) return null
  return parsed
}

function parseCocoonFieldIndexFromOption(option: { label?: string; field_index?: number | string | null }): number | null {
  const rawFieldIndex = option.field_index
  if (rawFieldIndex !== undefined && rawFieldIndex !== null && rawFieldIndex !== '') {
    const parsed = Number.parseInt(String(rawFieldIndex), 10)
    if (Number.isFinite(parsed) && parsed >= 0) return parsed
  }
  return parseCocoonFieldIndexFromOptionLabel(String(option.label || ''))
}

function isIndexedCocoonOption(option: { label?: string; field_index?: number | string | null }): boolean {
  return parseCocoonFieldIndexFromOption(option) !== null
}

function optionCardID(option: { card_id?: string | null }): string {
  return String(option.card_id || '').trim()
}

function handIndexForPromptOption(option: { card_id?: string | null }): number | null {
  const cardID = optionCardID(option)
  if (!cardID) return null
  const entry = myPromptSelectableCards.value.find(({ card }) => String(card.id || '').trim() === cardID)
  return entry ? entry.index : null
}

function promptOptionForHandIndex(handIndex: number): PromptOption | null {
  if (!prompt.value?.options?.length) return null
  const selectedEntry = myPromptSelectableCards.value.find((entry) => entry.index === handIndex)
  const selectedCardID = String(selectedEntry?.card?.id || '').trim()
  if (!selectedCardID) return null
  for (const option of prompt.value.options) {
    const cardID = optionCardID(option)
    if (cardID && cardID === selectedCardID) return option
  }
  return null
}

function selectedPromptHandCardIDs(indices: number[]): string[] {
  if (!prompt.value || prompt.value.presentation?.kind !== 'card_picker') return []
  const cardSource = prompt.value.presentation?.card_source
  if (cardSource !== 'hand' && cardSource !== 'proxy') return []
  const ids: string[] = []
  for (const idx of indices) {
    const option = promptOptionForHandIndex(idx)
    const cardID = option ? optionCardID(option) : ''
    if (!cardID) return []
    ids.push(cardID)
  }
  return ids
}

function isPromptHandCardOption(option: { id: string; label: string; card_id?: string | null }): boolean {
  const p = prompt.value?.presentation
  if (!p) return false
  if (p.kind === 'numeric') return false
  if (p.kind === 'target_picker') return false
  if (p.kind === 'branch_select') return false
  if (p.kind === 'skill_choice') return false
  // card_picker with card_source=hand/proxy: selectable cards are matched by card_id in hand-like playable zones.
  if (p.kind === 'card_picker' && (p.card_source === 'hand' || p.card_source === 'proxy')) {
    return handIndexForPromptOption(option) !== null
  }
  if (p.kind === 'card_picker') return false
  return false
}

const promptCardOptionIndexSet = computed(() => {
  const set = new Set<number>()
  if (!prompt.value?.options?.length) return set
  for (const option of prompt.value.options) {
    if (!isPromptHandCardOption(option)) continue
    const idx = handIndexForPromptOption(option)
    if (idx !== null) set.add(idx)
  }
  return set
})

const promptHasHandCardOptions = computed(() => promptCardOptionIndexSet.value.size > 0)

const hasIndexedCocoonOptions = computed(() => {
  if (!prompt.value?.options?.length) return false
  return prompt.value.options.some((option) => isIndexedCocoonOption(option))
})

const isNonHandChooseCardsMultiMode = computed(() => {
  if (!prompt.value) return false
  if (prompt.value.presentation?.kind !== 'card_picker') return false
  if (hasCounterOrDefend.value) return false
  if (promptCardOptionIndexSet.value.size > 0) return false
  if (!prompt.value.options?.length) return false
  if ((prompt.value.max ?? 1) <= 1) return false
  return prompt.value.options.every((option) => !!optionCardID(option))
})

function isNonHandChooseCardOption(optionId: string): boolean {
  if (!isNonHandChooseCardsMultiMode.value || !prompt.value?.options?.length) return false
  return prompt.value.options.some((option) => option.id === optionId && !!optionCardID(option))
}

function inlineCardIDForOption(optionId: string): string {
  if (!prompt.value?.options?.length) return ''
  const option = prompt.value.options.find((candidate) => candidate.id === optionId)
  return option ? optionCardID(option) : ''
}

function toggleInlineCardOption(optionId: string) {
  if (!isNonHandChooseCardOption(optionId)) return
  const cardID = inlineCardIDForOption(optionId)
  if (!cardID) return
  const pos = selectedInlineCardIDs.value.indexOf(cardID)
  if (pos >= 0) {
    selectedInlineCardIDs.value.splice(pos, 1)
    return
  }
  const max = prompt.value?.max ?? 1
  if (selectedInlineCardIDs.value.length >= max) return
  selectedInlineCardIDs.value.push(cardID)
}

function isInlineCardOptionSelected(optionId: string): boolean {
  if (!isNonHandChooseCardOption(optionId)) return false
  const cardID = inlineCardIDForOption(optionId)
  return !!cardID && selectedInlineCardIDs.value.includes(cardID)
}

type RawDockOption = {
  id: string
  label: string
  button_label: string
  hint?: string
  field_index?: number
  disabled?: boolean
  disabled_reason?: string
  optionIndex?: number
}

type DockButtonOption = {
  id: string
  label: string
  buttonLabel: string
  hint: string
  disabled?: boolean
  /** 后端给出的不可选原因（如"需要至少1个蛹"），灰掉的选项上显示。 */
  disabledReason?: string
  numeric: boolean
  optionIndex?: number
}

type SkillPromptEntry = {
  id: string
  promptText: string
  buttonLabel: string
  disabled: boolean
}

type SkillPromptButton = {
  id: string
  label: string
  disabled: boolean
  cancel: boolean
}

type SkillChoiceRendererButton = {
  id: string
  label: string
  disabled: boolean
  cancel: boolean
}

type FraudElementCardOption = {
  id: string
  title: string
  glyph: string
  tone: string
}

type ResponsePromptOption = {
  title?: string
  id: string
  buttonLabel: string
  disabled: boolean
  kind: Exclude<ResponseActionKind, null>
  consequence: string
  disabledReason: string
}

function isBranchPromptChoice(): boolean {
  return prompt.value?.presentation?.kind === 'branch_select'
}

function isSystemBranchPromptChoice(): boolean {
  return isBranchPromptChoice()
}

function isFieldCoverSelectionPrompt(): boolean {
  const p = prompt.value?.presentation
  return p?.kind === 'card_picker' && p?.card_source === 'field'
}

function isCocoonFieldSelectionPrompt(): boolean {
  return isFieldCoverSelectionPrompt()
}

function normalizeDockOption(option: RawDockOption): DockButtonOption {
  const id = String(option.id || '').trim()
  const label = String(option.label || '').trim()
  const buttonLabel = String(option.button_label || '').trim()
  let hint = String(option.hint || '').trim()

  if (promptOptionResponseKind({ id }) !== null) {
    hint = ''
  }

  if (!hint && label && label !== buttonLabel) {
    hint = label
  }

  return {
    id,
    label,
    buttonLabel,
    hint,
    disabled: option.disabled,
    disabledReason: String(option.disabled_reason || '').trim() || undefined,
    numeric: /^\d+$/.test(buttonLabel),
    optionIndex: option.optionIndex,
  }
}

function buildDockButtons(options: RawDockOption[]): DockButtonOption[] {
  if (options.length === 0) return []
  return options.map((option) => normalizeDockOption(option))
}

const fraudElementCardMetaById: Record<string, Omit<FraudElementCardOption, 'id' | 'title'>> = {
  water: { glyph: '水', tone: 'prompt-fraud-card--water' },
  fire: { glyph: '火', tone: 'prompt-fraud-card--fire' },
  earth: { glyph: '地', tone: 'prompt-fraud-card--earth' },
  wind: { glyph: '风', tone: 'prompt-fraud-card--wind' },
  thunder: { glyph: '雷', tone: 'prompt-fraud-card--thunder' },
}

function fraudAttackCardName(optionId: string, fallback: string): string {
  const lower = String(optionId || '').trim().toLowerCase()
  if (lower === 'water') return '水涟斩'
  if (lower === 'fire') return '火焰斩'
  if (lower === 'earth') return '地裂斩'
  if (lower === 'wind') return '风神斩'
  if (lower === 'thunder') return '雷光斩'
  const normalizedFallback = String(fallback || '').trim()
  if (normalizedFallback) return normalizedFallback
  return String(optionId || '').trim() || '系别'
}

const isFraudElementCardPickerPrompt = computed(() =>
  prompt.value?.presentation?.kind === 'branch_select' && prompt.value?.presentation?.layout === 'fraud_attack_element'
)

const isDirectionPrompt = computed(() => {
  const p = prompt.value
  if (!p || !p.options?.length) return false
  const choiceType = String(p.choice_type || '').trim()
  if (choiceType === 'mg_magic_bullet_direction' || choiceType === 'hb_radiant_cannon_side' || choiceType === 'ss_convert_color') return true
  if (choiceType) return false
  if (p.presentation?.kind !== 'branch_select') return false
  const optionIds = new Set(p.options.map((option) => String(option.id || '').trim().toLowerCase()))
  return optionIds.has('normal') && optionIds.has('reverse')
})

type DirectionPromptOption = {
  id: string
  label: string
  hint?: string
  description?: string
  disabled?: boolean
  tone?: string
  icon?: string
}

const directionPromptOptions = computed<DirectionPromptOption[]>(() => {
  if (!isDirectionPrompt.value || !prompt.value?.options?.length) return []
  return prompt.value.options.map((option, index) => {
    const label = String(option.label || option.button_label || '').trim()
    const hint = String(option.hint || '').trim()
    const disabled = !!(option as { disabled?: boolean }).disabled
    return {
      id: option.id,
      label: label || `选项 ${index + 1}`,
      hint: hint || undefined,
      description: hint || undefined,
      disabled,
      tone: option.id === 'reverse' ? 'prompt-direction--reverse' : 'prompt-direction--normal',
      icon: option.id === 'reverse' ? 'arrow-left' : 'arrow-right',
    }
  })
})

const fraudElementCardOptions = computed<FraudElementCardOption[]>(() => {
  if (!isFraudElementCardPickerPrompt.value || !prompt.value?.options?.length) return []
  return prompt.value.options.map((option) => {
    const lower = String(option.id || '').trim().toLowerCase()
    const meta = fraudElementCardMetaById[lower] ?? {
      glyph: '系',
      tone: 'prompt-fraud-card--generic',
    }
    return {
      id: option.id,
      title: fraudAttackCardName(option.id, option.label),
      glyph: meta.glyph,
      tone: meta.tone,
    }
  })
})

const cardFooterOptions = computed<RawDockOption[]>(() => {
  if (!prompt.value?.options || !needsCardSelection.value) return []
  if (hasCounterOrDefend.value) {
    const responseOrder: Record<Exclude<ResponseActionKind, null>, number> = {
      take: 0,
      defend: 1,
      counter: 2,
    }
    const responseRank = (kind: ResponseActionKind): number => {
      if (!kind) return 99
      return responseOrder[kind]
    }
    return prompt.value.options
      .filter((option) => promptOptionResponseKind(option) !== null)
      .sort((a, b) => {
        const rankA = responseRank(promptOptionResponseKind(a))
        const rankB = responseRank(promptOptionResponseKind(b))
        return rankA - rankB
      })
      .map((option) => ({
        id: option.id,
        label: option.label,
        button_label: option.button_label,
        hint: option.hint,
        optionIndex: prompt.value?.options.indexOf(option),
        disabled: false
      }))
  }
  if (prompt.value.presentation?.kind !== 'card_picker') return []
  // 选牌类提示统一在手牌区完成，行动区不再展示“选哪张牌”的按钮。
  return []
})

const promptNeedsHandCardConfirm = computed(() => {
  if (!prompt.value || !needsCardSelection.value || hasCounterOrDefend.value) return false
  if (isFieldCoverSelectionPrompt()) return true
  if (isElfElementalShotPickPrompt.value) return true
  if (isPlagueDeathTouchElementPrompt.value) return true
  if (isNonHandChooseCardsMultiMode.value) return false
  if (promptCardOptionIndexSet.value.size > 0) return true
  return !prompt.value.options?.length
})

const promptNeedsInlineCardOptionConfirm = computed(() =>
  isNonHandChooseCardsMultiMode.value && !hasIndexedCocoonOptions.value
)

const promptNeedsCardConfirm = computed(() =>
  promptNeedsHandCardConfirm.value || promptNeedsInlineCardOptionConfirm.value
)

const promptRendererKey = computed(() =>
  selectPromptRenderer({
    visible: isVisible.value,
    isActionHub: isActionSelectionPrompt.value,
    isExtractPrompt: isExtractPrompt.value,
    extractOptionCount: extractPromptOptions.value.length,
    isSkillChoicePrompt: isSkillChoicePrompt.value,
    isMultiSkillNameChoiceMode: isMultiSkillNameChoiceMode.value,
    skillPromptButtonCount: skillPromptButtons.value.length,
    skillBranchCount: skillBranchOptions.value.length,
    showTargetSelectionHintRow: showTargetSelectionHintRow.value,
    hasCounterOrDefend: hasCounterOrDefend.value,
    responseOptionCount: responsePromptOptions.value.length,
    inlinePrimaryButtonCount: inlinePrimaryButtons.value.length,
    promptNeedsCardConfirm: promptNeedsCardConfirm.value,
    canCancelPrompt: canCancelPrompt.value,
    showDecisionOverlay: showDecisionOverlay.value,
    isDirectionPrompt: isDirectionPrompt.value,
    directionOptionCount: directionPromptOptions.value.length,
    isFraudElementCardPickerPrompt: isFraudElementCardPickerPrompt.value,
    fraudElementOptionCount: fraudElementCardOptions.value.length,
    isSaintHealAllocatePrompt: isSaintHealAllocatePrompt.value,
    isRuneReforgeAllocatePrompt: isRuneReforgeAllocatePrompt.value,
    isBloodPrayerAllocatePrompt: isBloodPrayerAllocatePrompt.value,
  })
)

const useInlineSurface = computed(() => promptRendererUsesInlineSurface(promptRendererKey.value))

const cardConfirmHintText = computed(() => {
  if (isElfElementalShotPickPrompt.value) return '请从手牌区或扩展区选择法术牌/祝福牌并点击发动'
  if (isPlagueDeathTouchElementPrompt.value) return '请选择同系手牌并点击确认'
  if (isFieldCoverSelectionPrompt()) return '请选择扩展区盖牌并点击确认'
  if (prompt.value?.presentation?.card_filter === 'same_element_combo') return '请选择2~3张同系牌，3张将自动转为暗灭攻击'
  if (prompt.value?.presentation?.card_filter === 'same_element') return '请选择要弃置的同系手牌并点击确认'
  if (promptNeedsInlineCardOptionConfirm.value) return '完成选择后点击发动'
  return '完成选牌后点击发动'
})

const cardConfirmPromptMessage = computed(() => {
  const message = String(prompt.value?.message || '').trim()
  if (message) return message
  return cardConfirmHintText.value
})

const showCardConfirmCancelRow = computed(() =>
  promptNeedsCardConfirm.value && canCancelPrompt.value && !isSkillChoicePrompt.value
)

const cardPickerPromptMessage = computed(() =>
  showCardConfirmCancelRow.value ? cardConfirmPromptMessage.value : cardConfirmHintText.value
)

const targetSelectionPromptMessage = computed(() => {
  if (!prompt.value) return ''
  const message = String(prompt.value.message || '').trim()
  if (message) return message
  if (needsCounterTargetSelection.value) return '请选择反弹目标角色'
  if (needsTargetSelection.value) return '请选择目标角色'
  return ''
})

const showTargetSelectionHintRow = computed(() =>
  !isSkillChoicePrompt.value &&
  !promptNeedsCardConfirm.value &&
  inlinePrimaryButtons.value.length === 0 &&
  (!!needsTargetSelection.value || !!needsCounterTargetSelection.value)
)

const singleActivationCostConfirmOption = computed<DockButtonOption | null>(() => {
  if (!prompt.value) return null
  if (promptNeedsCardConfirm.value || isSkillChoicePrompt.value) return null
  if (!canCancelPrompt.value) return null
  if (inlinePrimaryButtons.value.length !== 1) return null
  const option = inlinePrimaryButtons.value[0]
  if (!option || option.numeric || option.disabled) return null
  if (promptOptionResponseKind({ id: option.id }) !== null) return null
  if (prompt.value.presentation?.layout !== 'activation_cost') return null
  return option
})

const singleActivationCostConfirmHintText = computed(() => {
  if (!singleActivationCostConfirmOption.value) return ''
  const hint = String(singleActivationCostConfirmOption.value.hint || '').trim()
  if (hint) return hint
  const label = String(singleActivationCostConfirmOption.value.label || '').trim()
  if (label) return label
  return String(prompt.value?.message || '').trim()
})

const inlinePrimaryPromptMessage = computed(() => {
  if (!showConfirmButtonSection.value) return ''
  return String(prompt.value?.message || '').trim()
})

const inlinePrimaryButtons = computed<DockButtonOption[]>(() => {
  if (isExtractPrompt.value) return []
  if (isFraudElementCardPickerPrompt.value) return []
  if (isSaintHealAllocatePrompt.value) return []
  if (isRuneReforgeAllocatePrompt.value) return []
  if (isBloodPrayerAllocatePrompt.value) return []
  if (needsCardSelection.value) return buildDockButtons(cardFooterOptions.value)
  // 响应技能选择（choose_skill）：直接从 prompt.options 构建按钮
  if (prompt.value?.presentation?.kind === 'skill_choice') {
    const options = (prompt.value.options || [])
      .map((option) => ({
        id: option.id,
        label: option.label,
        button_label: option.button_label,
        hint: option.hint,
        optionIndex: prompt.value?.options.indexOf(option),
        disabled: !!option.disabled || inputBlocked.value,
        disabled_reason: option.disabled_reason
      }))
    return buildDockButtons(options)
  }
  if (showConfirmButtonSection.value) {
    const shouldExposeIndexedCocoonOptions =
      isSystemBranchPromptChoice()
    const shouldHideIndexedCocoonOptions = isCocoonFieldSelectionPrompt()
    const optionSource = shouldExposeIndexedCocoonOptions
      ? (prompt.value?.options || [])
      : nonPlayerOptions.value
    const shouldFilterDeclineOption =
      prompt.value?.presentation?.kind !== 'branch_select' &&
      prompt.value?.presentation?.has_decline
    const declineIndex = shouldFilterDeclineOption ? (prompt.value?.presentation?.decline_index ?? 0) : -1
    const options = optionSource
      .filter((option, index) => {
        if (declineIndex >= 0 && index === declineIndex) return false
        if (shouldExposeIndexedCocoonOptions && (option.id === 'decline' || option.id === '-1')) return true
        if (prompt.value?.presentation?.kind === 'branch_select' || prompt.value?.presentation?.kind === 'numeric') return true
        return option.id !== 'cancel' && option.id !== 'skip'
      })
      .filter((option) => !shouldHideIndexedCocoonOptions || !isIndexedCocoonOption(option))
      .filter((option) => shouldExposeIndexedCocoonOptions || !isIndexedCocoonOption(option))
      .map((option) => ({
        id: option.id,
        label: option.label,
        button_label: option.button_label,
        hint: option.hint,
        field_index: option.field_index,
        optionIndex: prompt.value?.options.indexOf(option),
        // 后端可以把选项标为禁用（展示但不可选，并给出原因）
        disabled: !!option.disabled || inputBlocked.value,
        disabled_reason: option.disabled_reason
      }))
    return buildDockButtons(options)
  }
  return []
})

const isSkillChoicePrompt = computed(() => {
  if (!prompt.value) return false
  return prompt.value.presentation?.kind === 'skill_choice' || isResponseSkillConfirmPrompt.value
})

function parseSkillTitle(option: DockButtonOption, index: number): string {
  const rawLabel = String(option.label || option.buttonLabel || '').trim()
  let title = rawLabel || `技能 ${index + 1}`

  // 去掉前缀序号与尾部消耗标记，按钮中尽量只保留技能名。
  title = title.replace(/^\d+\s*[.)、]\s*/, '').trim()
  title = title.replace(/\s*\[[^\]]+\]\s*$/, '').trim()

  // 若 title 仍为英文 ID 格式（如 wind_fury），尝试从角色数据中查找真实名称
  if (/^[a-z][a-z0-9_]*$/.test(title)) {
    const resolved = resolveSkillTitleById(title)
    if (resolved) title = resolved
  }

  return title
}

const skillTitleMap = computed(() => {
  const map = new Map<string, string>()
  const chars = snapshotStore.characters
  for (const charId in chars) {
    const skills = chars[charId]?.skills
    if (!skills) continue
    for (const sk of skills) {
      if (sk.id && sk.title) map.set(sk.id, sk.title)
    }
  }
  return map
})

function resolveSkillTitleById(skillId: string): string | null {
  return skillTitleMap.value.get(skillId) ?? null
}

// 决策面板头部上下文："谁 → 你，用什么"（攻击者 / 攻击系别 / 触发技能）
const promptContextText = computed(() => {
  const current = prompt.value
  if (!current) return ''
  const attackerId = String(current.attacker_id || '').trim()
  const attacker = attackerId && attackerId !== myPlayerId.value ? playerViews.value[attackerId] : undefined
  let actorName = ''
  if (attacker) {
    const roleId = String(attacker.role || '').trim()
    const roleName = roleId ? (snapshotStore.characters[roleId]?.name || '') : ''
    const playerName = String(attacker.name || '').trim()
    actorName = roleName && playerName && roleName !== playerName ? `${playerName}（${roleName}）` : (roleName || playerName || attackerId)
  }
  const element = promptAttackElementName(String(current.attack_element || ''))
  const skillId = String(current.skill_id || '').trim()
  const skillTitle = skillId ? resolveSkillTitleById(skillId) : null

  const parts: string[] = []
  if (actorName) parts.push(element ? `${actorName} 以${element}攻击 → 你` : `${actorName} → 你`)
  else if (element) parts.push(`${element}攻击 → 你`)
  if (skillTitle) parts.push(`【${skillTitle}】`)
  return parts.join(' ')
})

const skillPromptEntries = computed<SkillPromptEntry[]>(() => {
  if (!isSkillChoicePrompt.value || inlinePrimaryButtons.value.length === 0) return []
  return inlinePrimaryButtons.value.map((option, index) => {
    const title = parseSkillTitle(option, index)
    return {
      id: option.id,
      promptText: `是否发动【${title}】`,
      buttonLabel: option.buttonLabel,
      disabled: !!option.disabled
    }
  })
})

const skillPromptTitle = computed(() => {
  if (!isSkillChoicePrompt.value || skillPromptEntries.value.length === 0) return ''
  if (skillPromptEntries.value.length === 1) return skillPromptEntries.value[0]?.promptText || ''
  const message = String(prompt.value?.message || '').trim()
  return message || '请选择要发动的技能'
})

const skillPromptButtons = computed<SkillPromptButton[]>(() => {
  if (!isSkillChoicePrompt.value || skillPromptEntries.value.length === 0) return []
  const skillCount = skillPromptEntries.value.length
  const buttons: SkillPromptButton[] = skillPromptEntries.value.map((entry, index) => {
    let label = entry.buttonLabel
    if (prompt.value?.presentation?.kind === 'skill_choice' && skillCount > 1) {
      const option = inlinePrimaryButtons.value[index]
      label = option ? parseSkillTitle(option, index) : `技能 ${index + 1}`
    } else if (skillCount > 1 && (label === '发动' || label === '确认')) {
      label = String(index + 1)
    }
    return {
      id: entry.id,
      label,
      disabled: !!entry.disabled,
      cancel: entry.id === 'skip' || entry.id === 'cancel'
    }
  })

  const hasCancelLike = buttons.some((btn) => btn.id === 'cancel' || btn.id === 'skip' || btn.cancel)
  if (canCancelPrompt.value && !hasCancelLike) {
    buttons.push({
      id: 'cancel',
      label: prompt.value?.presentation?.cancel_label || '取消',
      disabled: false,
      cancel: true
    })
  }
  return buttons
})

const skillChoiceRendererButtons = computed<SkillChoiceRendererButton[]>(() =>
  skillPromptButtons.value.map((button) => ({
    id: button.id,
    label: button.label,
    disabled: button.disabled,
    cancel: button.cancel,
  }))
)

const isMultiSkillNameChoiceMode = computed(() =>
  prompt.value?.presentation?.kind === 'skill_choice' &&
  skillBranchOptions.value.length > 0 &&
  skillPromptButtons.value.length > 1
)

interface SkillBranchOption {
  id: string
  title: string
  description?: string
  cost?: string
  disabled: boolean
}

const skillBranchOptions = computed<SkillBranchOption[]>(() => {
  if (prompt.value?.presentation?.kind !== 'skill_choice') return []
  return inlinePrimaryButtons.value
    .map((option, index) => {
      const rawLabel = String(option.label || '').trim()
      const isCancelLike = option.id === 'skip' || option.id === 'cancel'
      const title = isCancelLike ? '' : parseSkillTitle(option, index)
      const costMatch = rawLabel.match(/\[[^\]]+\]/)
      return {
        id: option.id,
        title,
        description: option.hint || (isCancelLike ? String(option.label || option.buttonLabel || '跳过').trim() : undefined),
        cost: costMatch ? costMatch[0] : undefined,
        disabled: !!option.disabled || inputBlocked.value,
      }
    })
})

/** 全部是数字选项时画成菱形数字格（按钮组件规范图 ④）。 */
const inlineNumericButtons = computed(() =>
  inlinePrimaryButtons.value.length > 0 && inlinePrimaryButtons.value.every((option) => option.numeric)
)

/** 胶囊按钮文案：后端给的短标签优先；只有 id 级别的英文标识时用默认文案。 */
function pillLabel(option: DockButtonOption, fallback: string): string {
  const text = String(option.buttonLabel || '').trim()
  if (!text || /^[a-z_-]+$/i.test(text) || text === '-1') return fallback
  return text
}

/** 选项卡色调（规范图 ②③）：响应三态按后果着色，其余按文案推断增益 / 损失。 */
function inlineOptionTone(option: DockButtonOption): string {
  const kind = promptOptionResponseKind({ id: option.id })
  if (kind) return kind
  if (/取消|放弃|跳过|不发动/.test(option.buttonLabel)) return 'neutral'
  return optionPreview(option.label || option.buttonLabel, '', null).tone
}

function inlineOptionDesc(option: DockButtonOption): string {
  if (shouldHideOptionHint(option)) return ''
  const hint = String(option.hint || '').trim()
  if (hint) return hint
  const label = String(option.label || '').trim()
  return label && label !== option.buttonLabel ? label : ''
}

function buildPromptAutoResolveKey(p: NonNullable<typeof prompt.value>): string {
  const options = (p.options || [])
    .map((option) => `${option.id}|${option.label}|${option.button_label || ''}|${option.hint || ''}`)
    .join('||')
  return `${p.type}::${p.player_id}::${p.message}::${options}`
}

const autoResolveOptionId = computed(() => {
  if (!isVisible.value || !prompt.value) return ''
  if (['response', 'numeric'].includes(prompt.value.presentation?.kind || '')) return ''
  if (isExtractPrompt.value || isSkillChoicePrompt.value) return ''
  if (hasIndexedCocoonOptions.value) return ''
  // 存在角色目标选项时禁止自动确认，避免“完成选择”类按钮被误触发。
  if (playerOptionEntries.value.length > 0) return ''
  if (needsCardSelection.value || needsTargetSelection.value || needsCounterTargetSelection.value) return ''
  // 有取消/跳过时表示存在真实分支，不做自动确认。
  if (canCancelPrompt.value) return ''
  const candidates = inlinePrimaryButtons.value.filter((option) => !option.disabled)
  if (candidates.length !== 1) return ''
  const onlyOption = candidates[0]
  if (!onlyOption) return ''
  return onlyOption.id
})

// 是否显示通用决策弹窗（X值选择、分支选择、模式选择、发动确认）
// 排除条件：每种有专属 UI 的 prompt 类型都不走通用弹窗。
const showDecisionOverlay = computed(() => {
  if (!isVisible.value || !prompt.value) return false
  // 专属 UI 模式排除
  if (prompt.value.presentation?.kind === 'action_hub') return false
  if (isCocoonFieldSelectionPrompt()) return false      // → 扩展区点击茧，弹框只保留内联取消
  if (isSkillChoicePrompt.value) return false        // → skill-branch-overlay
  if (isFraudElementCardPickerPrompt.value) return false  // → 欺诈选牌弹窗
  if (isExtractPrompt.value) return false              // → 提取选择网格
  if (isSaintHealAllocatePrompt.value) return false    // → 圣疗分配专属弹窗
  if (isRuneReforgeAllocatePrompt.value) return false  // → 符文改造分配专属弹窗
  if (isBloodPrayerAllocatePrompt.value) return false  // → 血腥祷言分配专属弹窗
  if (needsCardSelection.value) return false           // → 卡牌选择流程（命中/防御/应战按钮留内联）
  // 简单确认弹框（是/否两个按钮）→ 也走 overlay 决策弹框，便于统一展示
  // 注意：已删除旧的 return false 逻辑，让 是/否 弹框也进入 overlay
  // 符合通用弹窗条件
  if (singleActivationCostConfirmOption.value) return true
  if (isDirectionPrompt.value) return false
  if (inlinePrimaryButtons.value.length > 0 && showConfirmButtonSection.value) return true
  return false
})

const isYesNoDecision = computed(() => {
  if (!prompt.value) return false
  if (singleActivationCostConfirmOption.value) return false
  if (inlinePrimaryButtons.value.some(opt => opt.numeric)) return false
  const options = prompt.value.options || []
  if (options.length !== 2) return false
  // 检测原始 label 是否为简短的是/否式文本
  const labels = options.map(o => String(o.label || '').trim())
  return labels.every(l => l.length > 0 && l.length <= 3)
})

/** 选项正好是"是 / 否"（阴阳转换、法术反弹等"是否发动"）：用一行两个小按钮，不画成大分支卡。 */
const isPlainYesNo = computed(() => {
  const options = prompt.value?.options || []
  if (options.length !== 2) return false
  const labels = options.map((o) => String(o.label || '').trim())
  return labels[0] === '是' && labels[1] === '否'
})

const decisionOverlayMode = computed<'numeric' | 'text' | 'activation-cost' | 'yes-no'>(() => {
  if (singleActivationCostConfirmOption.value) return 'activation-cost'
  if (isPlainYesNo.value) return 'yes-no'
  if (isSystemBranchPromptChoice()) return 'text'
  if (inlinePrimaryButtons.value.some(opt => opt.numeric)) return 'numeric'
  if (isYesNoDecision.value) return 'yes-no'
  return 'text'
})

const decisionOverlayCanCancel = computed(() =>
  canCancelPrompt.value && prompt.value?.presentation?.kind !== 'branch_select'
)

const decisionOverlayTitle = computed(() => {
  if (singleActivationCostConfirmOption.value) {
    return String(prompt.value?.message || '确认发动').trim()
  }
  return inlinePrimaryPromptMessage.value || '请选择'
})

const decisionOverlayOptions = computed(() => {
  if (decisionOverlayMode.value === 'yes-no') {
    return (prompt.value?.options || []).map((option) => ({
      id: option.id,
      label: option.label,
      buttonLabel: option.button_label,
      hint: option.hint,
      disabled: !!inlinePrimaryButtons.value.find((btn) => btn.id === option.id)?.disabled,
    }))
  }
  return inlinePrimaryButtons.value.map((option) => ({
    id: option.id,
    label: option.label,
    buttonLabel: option.buttonLabel,
    hint: option.hint,
    disabled: !!option.disabled || inputBlocked.value,
    disabledReason: option.disabledReason,
  }))
})

const hasAnyInlineButton = computed(() => useInlineSurface.value)

const cancelDockButton = computed<DockButtonOption>(() => {
  const promptOptions = prompt.value?.options ?? []
  const declineIndex = prompt.value?.presentation?.has_decline ? (prompt.value.presentation.decline_index ?? 0) : -1
  const declineOption = declineIndex >= 0 ? promptOptions[declineIndex] : undefined
  const cancelLabel = prompt.value?.presentation?.cancel_label || ''
  const option = declineOption ?? {
    id: 'cancel',
    label: canCancelPrompt.value ? cancelLabel : '',
    button_label: canCancelPrompt.value ? cancelLabel : ''
  }
  return normalizeDockOption(
    {
      id: option.id,
      label: option.label,
      button_label: option.button_label,
      hint: option.hint,
      optionIndex: declineOption ? declineIndex : undefined,
    }
  )
})

function shouldHideOptionHint(option: DockButtonOption): boolean {
  return promptOptionResponseKind({ id: option.id }) !== null
}

// —— 应战两步流程 ——
const { myPlayableCards } = useBattleInteractionState()
const counterFlowActive = computed(() =>
  interruptStore.counterFlowStage !== 'none' && hasCounterOption.value && needsCounterTargetSelection.value
)
const counterFlowStage = computed<'card' | 'target'>(() =>
  interruptStore.counterFlowStage === 'target' ? 'target' : 'card'
)
const counterFlowCard = computed(() => {
  const idx = interruptStore.selectedHandIndexes[0]
  if (idx === undefined) return null
  return myPlayableCards.value.find((item) => item.index === idx)?.card ?? null
})
const counterFlowRule = computed(() => {
  const option = inlinePrimaryButtons.value.find((o) => promptOptionResponseKind({ id: o.id }) === 'counter')
  return option ? responseConsequence('counter', option) : ''
})

function startCounterFlow() {
  interruptStore.setPromptCounterTarget('')
  // 已经先点了一张可应战的牌：直接进入第二步；否则清掉残留选牌（例如为防御点过的圣光）从第一步开始
  const counterIDs = new Set(prompt.value?.counter_card_ids || [])
  const preselected = counterFlowCard.value
  if (preselected && counterIDs.has(String(preselected.id || '').trim())) {
    interruptStore.setSelectedHandIndexes([interruptStore.selectedHandIndexes[0]!])
    interruptStore.setCounterFlowStage('target')
    return
  }
  interruptStore.setSelectedHandIndexes([])
  interruptStore.setCounterFlowStage('card')
}

function backFromCounterFlow() {
  if (interruptStore.counterFlowStage === 'target') {
    interruptStore.setSelectedHandIndexes([])
    interruptStore.setPromptCounterTarget('')
    interruptStore.setCounterFlowStage('card')
    return
  }
  interruptStore.setSelectedHandIndexes([])
  interruptStore.setCounterFlowStage('none')
}

// 第一步选中牌 → 自动进入第二步；第二步取消选牌 → 回到第一步
watch(
  () => [interruptStore.counterFlowStage, interruptStore.selectedHandIndexes.length] as const,
  ([stage, count]) => {
    if (stage === 'card' && count > 0) interruptStore.setCounterFlowStage('target')
    else if (stage === 'target' && count === 0) interruptStore.setCounterFlowStage('card')
  }
)

// 第二步选中目标 → 直接提交应战
watch(
  () => interruptStore.promptCounterTarget,
  (targetId) => {
    if (!targetId || interruptStore.counterFlowStage !== 'target' || !presentationSettings.quickPlay || inputBlocked.value) return
    if (!submitRespondCounter(isMagicMissilePrompt.value)) {
      interruptStore.setPromptCounterTarget('')
    }
  }
)

const responsePromptOptions = computed<ResponsePromptOption[]>(() => {
  if (!hasCounterOrDefend.value) return []
  return inlinePrimaryButtons.value
    .map((option): ResponsePromptOption | null => {
      const kind = promptOptionResponseKind({ id: option.id })
      if (!kind) return null
      return {
        id: option.id,
        buttonLabel: option.buttonLabel,
        disabled: !!option.disabled || inputBlocked.value,
        kind,
        title: kind === 'take' ? '承受伤害' : kind === 'counter' ? (isMagicMissilePrompt.value ? '传递魔弹' : '应战') : '圣光抵挡',
        consequence: responseConsequence(kind, option),
        disabledReason: option.disabledReason || '',
      }
    })
    .filter((option): option is ResponsePromptOption => option !== null)
})

/** 响应卡上的后果一句话。引擎提示里没有伤害数值，只按系别与选项文案说明。 */
function responseConsequence(kind: Exclude<ResponseActionKind, null>, option: DockButtonOption): string {
  const ctx = prompt.value?.response_context
  if (ctx) {
    if (kind === 'take') {
      if (ctx.has_shield && !ctx.ignore_shield) return '移除场上圣盾 · 本次未命中'
      const damage = ctx.current_damage ?? ctx.damage
      const healing = ctx.heal_disabled_reason || (ctx.heal_max === undefined ? '治疗额度待结算' : ctx.heal_max > 0 ? '随后可选择治疗' : '无法使用治疗')
      return damage === undefined ? '进入伤害结算 · 摸牌数待定' : `当前 ${damage} 伤害 · ${healing}`
    }
    if (kind === 'counter') return isMagicMissilePrompt.value ? `选择高亮牌传递 · 威力 ${(ctx.current_damage ?? ctx.damage ?? 1) + 1}` : '选择高亮应战牌 → 攻击者的队友'
    return isMagicMissilePrompt.value ? '打出圣光 · 未命中；魔弹在此终止' : '打出圣光 · 本次未命中'
  }
  const label = String(option.label || '')
  const element = promptAttackElementName(String(prompt.value?.attack_element || '').trim())
  if (kind === 'take') {
    if (/圣盾/.test(label)) return '将触发圣盾抵挡'
    if (isMagicMissilePrompt.value) return '承受魔弹伤害'
    return element && element !== '暗灭' ? `承受${element}攻击伤害` : '承受本次攻击伤害'
  }
  if (kind === 'counter') {
    if (isMagicMissilePrompt.value) return '打出【魔弹】传递'
    const faction = String(prompt.value?.attack_faction || '').trim()
    if (faction) return `打出${element && element !== '暗灭' ? element : '同系'}、${faction}命格攻击或暗灭`
    return element && element !== '暗灭' ? `打出${element}攻击或暗灭` : '打出同系攻击或暗灭'
  }
  return '抵挡本次攻击'
}

type ExtractPromptOption = {
  id: string
  label: string
}

const extractPromptOptions = computed<ExtractPromptOption[]>(() => {
  if (!isExtractPrompt.value || !prompt.value?.options?.length) return []
  return prompt.value.options.map((option) => ({
    id: option.id,
    label: option.label,
  }))
})

watch(autoResolveOptionId, (optionId) => {
  if (!optionId || !prompt.value) return
  const key = buildPromptAutoResolveKey(prompt.value)
  if (autoResolvedPromptKey.value === key) return
  autoResolvedPromptKey.value = key
  handleOptionClick(optionId)
})
</script>

<template>
  <Transition name="prompt-inline-pop">
    <div v-if="hasAnyInlineButton" class="prompt-inline-root" data-testid="prompt-dialog">
      <div class="prompt-inline-surface">
        <div v-if="promptContextText" class="prompt-inline-context" data-testid="prompt-context">{{ promptContextText }}</div>
        <template v-if="isExtractPrompt && prompt?.options?.length">
          <ExtractPromptRenderer
            :visible="isExtractPrompt && extractPromptOptions.length > 0"
            :options="extractPromptOptions"
            :selected-indexes="selectedExtractIndices"
            :submit-blocked="inputBlocked"
            :min="prompt?.min ?? 1"
            :max="prompt?.max ?? 2"
            @toggle="toggleExtractOption"
            @confirm="confirmExtractSelection"
          />
        </template>

        <template v-else>
          <SkillChoicePromptRenderer
            :key="`inline-skill:${promptRendererEpoch}`"
            v-if="isSkillChoicePrompt && skillPromptButtons.length > 0 && !isMultiSkillNameChoiceMode"
            :inline-visible="true"
            :overlay-visible="false"
            :title="skillPromptTitle"
            :can-cancel="canCancelPrompt"
            :blocked="inputBlocked"
            :buttons="skillChoiceRendererButtons"
            :branches="[]"
            @select="handleOptionClick"
          />

          <DockStripActions
            v-else-if="dockStripVisible"
            :message="dockStripMessage"
            :rules="promptEffectHints"
            :selected="stripSelectedCount"
            :max="prompt?.max ?? 0"
            :can-confirm="canConfirmPrompt"
            :show-confirm="dockStripShowConfirm"
            :show-cancel="canCancelPrompt"
            :cancel-label="cancelDockButton.buttonLabel"
            @confirm="confirmPromptAction"
            @cancel="handleOptionClick(cancelDockButton.id)"
          />

          <TargetPickerPromptRenderer
            v-else-if="promptRendererKey === 'target_picker'"
            :visible="showTargetSelectionHintRow"
            :message="targetSelectionPromptMessage"
            :show-confirm="promptRequiresManualTargetConfirm"
            :can-confirm="canConfirmPrompt"
            @confirm="confirmPromptAction"
          />

          <CounterFlowRenderer
            v-else-if="promptRendererKey === 'response' && counterFlowActive"
            :stage="counterFlowStage"
            :is-magic-missile="isMagicMissilePrompt"
            :card-art="counterFlowCard ? cardArtSrc(counterFlowCard) : ''"
            :card-name="counterFlowCard?.name || ''"
            :rule="counterFlowRule"
            :manual-confirm="!presentationSettings.quickPlay"
            :can-confirm="!!interruptStore.promptCounterTarget && !inputBlocked"
            @confirm="submitRespondCounter(isMagicMissilePrompt)"
            @back="backFromCounterFlow"
          />

          <ResponsePromptRenderer
            v-else-if="promptRendererKey === 'response'"
            :visible="hasCounterOrDefend"
            :hint="responseAttackElementHintText"
            :options="responsePromptOptions"
            @select="handleOptionClick"
          />

          <div v-else-if="promptRendererKey === 'inline_buttons'">
            <div v-if="inlinePrimaryPromptMessage" class="prompt-inline-hint">
              {{ inlinePrimaryPromptMessage }}
            </div>
            <div v-if="responseAttackElementHintText" class="prompt-inline-hint prompt-inline-hint--attack-element">
              {{ responseAttackElementHintText }}
            </div>
            <div
              v-if="inlineNumericButtons"
              class="dc-nums prompt-inline-grid"
            >
              <button
                v-for="option in inlinePrimaryButtons"
                :key="option.id"
                type="button"
                class="dc-num prompt-inline-btn prompt-inline-btn--numeric"
                :class="{ 'dc-num--picked prompt-inline-btn--selected': isInlineCardOptionSelected(option.id) }"
                :data-testid="`prompt-option-${option.id}`"
                :disabled="!!option.disabled"
                :aria-label="option.hint ? `${option.buttonLabel}：${option.hint}` : option.buttonLabel"
                :title="option.hint || undefined"
                @click="handleOptionClick(option.id)"
              >
                <span>{{ option.buttonLabel }}</span>
              </button>
            </div>
            <div
              v-else
              class="dc-tiles prompt-inline-grid"
              :class="{ 'dc-tiles--list': inlinePrimaryButtons.length > 3 }"
            >
              <button
                v-for="option in inlinePrimaryButtons"
                :key="option.id"
                type="button"
                class="dc-tile prompt-inline-btn"
                :class="[
                  `dc-tile--${inlineOptionTone(option)}`,
                  isInlineCardOptionSelected(option.id) ? 'dc-tile--picked prompt-inline-btn--selected' : '',
                  option.disabled ? 'prompt-inline-btn--disabled' : ''
                ]"
                :data-testid="`prompt-option-${option.id}`"
                :disabled="!!option.disabled"
                @click="handleOptionClick(option.id)"
              >
                <span class="dc-tile__body">
                  <span class="dc-tile__title">{{ option.buttonLabel }}</span>
                  <span v-if="option.disabled && option.disabledReason" class="dc-tile__desc dc-tile__reason">{{ option.disabledReason }}</span>
                  <span v-else-if="inlineOptionDesc(option)" class="dc-tile__desc">{{ inlineOptionDesc(option) }}</span>
                </span>
              </button>
            </div>
          </div>

          <div v-if="singleActivationCostConfirmOption && !showDecisionOverlay" class="prompt-inline-entry">
            <div class="dc-note">{{ singleActivationCostConfirmHintText }}</div>
            <div class="dc-actions">
              <button
                type="button"
                class="dc-pill prompt-inline-btn--cancel"
                data-testid="prompt-cancel-btn"
                @click="handleOptionClick(cancelDockButton.id)"
              >
                {{ pillLabel(cancelDockButton, '放弃') }}
              </button>
              <button
                type="button"
                class="dc-pill dc-pill--gold prompt-inline-btn--success"
                :disabled="!!singleActivationCostConfirmOption.disabled"
                data-testid="prompt-confirm-btn"
                @click="handleOptionClick(singleActivationCostConfirmOption.id)"
              >
                发动
              </button>
            </div>
          </div>

          <CardPickerPromptRenderer
            v-else-if="promptRendererKey === 'card_picker' && !dockStripVisible"
            :visible="promptNeedsCardConfirm"
            :message="cardPickerPromptMessage"
            :effect-hints="promptEffectHints"
            :can-confirm="canConfirmPrompt"
            :show-cancel="showCardConfirmCancelRow"
            :cancel-label="pillLabel(cancelDockButton, '放弃')"
            @confirm="confirmPromptAction"
            @cancel="handleOptionClick(cancelDockButton.id)"
          />
        </template>

        <div
          v-if="canCancelPrompt && !isSkillChoicePrompt && !showCardConfirmCancelRow && !singleActivationCostConfirmOption && !showDecisionOverlay && !dockStripVisible"
          class="dc-actions dc-actions--center prompt-inline-entry"
        >
          <span v-if="cancelDockButton.hint" class="dc-tile__desc">{{ cancelDockButton.hint }}</span>
          <button
            type="button"
            class="dc-pill prompt-inline-btn prompt-inline-btn--cancel"
            @click="handleOptionClick(cancelDockButton.id)"
          >
            {{ pillLabel(cancelDockButton, '放弃') }}
          </button>
        </div>
      </div>
    </div>
  </Transition>

  <DirectionPromptRenderer
    :visible="isVisible && isDirectionPrompt && directionPromptOptions.length > 0"
    :title="prompt?.message || '请选择方向'"
    :context="promptContextText"
    :options="directionPromptOptions"
    @select="handleOptionClick"
  />

  <FraudElementRenderer
    :visible="isFraudElementCardPickerPrompt && fraudElementCardOptions.length > 0"
    :title="prompt?.message || '请选择本次攻击系别'"
    :options="fraudElementCardOptions"
    @select="handleOptionClick"
  />

  <SkillChoicePromptRenderer
    :key="`overlay-skill:${promptRendererEpoch}`"
    :inline-visible="false"
    :overlay-visible="isMultiSkillNameChoiceMode && skillBranchOptions.length > 0"
    :title="skillPromptTitle"
    :context="promptContextText"
    :buttons="[]"
    :branches="skillBranchOptions"
    :can-cancel="canCancelPrompt"
    :blocked="inputBlocked"
    @select="handleOptionClick"
  />

  <DecisionOverlayRenderer
    :key="`decision:${promptRendererEpoch}`"
    :visible="showDecisionOverlay"
    :blocked="inputBlocked"
    :title="decisionOverlayTitle"
    :context="promptContextText"
    :mode="decisionOverlayMode"
    :damage-before-heal="prompt?.response_context?.kind === 'heal' ? prompt.response_context.damage : undefined"
    :numeric-base="prompt?.presentation?.numeric_base ?? 0"
    :options="decisionOverlayOptions"
    :activation-hint="singleActivationCostConfirmHintText"
    :activation-option-id="singleActivationCostConfirmOption?.id || ''"
    :activation-disabled="!!singleActivationCostConfirmOption?.disabled"
    :can-cancel="decisionOverlayCanCancel"
    :cancel-label="cancelDockButton.buttonLabel || '取消'"
    :cancel-option-id="cancelDockButton.id"
    :hand-count="myHand.length"
    :skill-description="promptSkillDescription"
    @select="handleOptionClick"
    @cancel="handleOptionClick"
  />

  <AllocationOverlayRenderer
    :visible="isVisible && isSaintHealAllocatePrompt"
    :title="prompt?.message || '请分配治疗'"
    :rows="allocationRows"
    :min-value="allocationMin"
    :max-value="allocationMax"
    :values="saintHealAllocations"
    :remaining="saintHealRemaining"
    :total="saintHealTotal"
    :can-submit="canSubmitSaintHeal"
    submit-label="确认分配"
    @change="setSaintHealAllocation"
    @submit="submitSaintHealAllocation"
  />

  <AllocationOverlayRenderer
    :visible="isVisible && isRuneReforgeAllocatePrompt"
    :title="prompt?.message || '请分配战纹/魔纹'"
    :rows="allocationRows"
    :min-value="allocationMin"
    :max-value="allocationMax"
    :values="runeReforgeAllocations"
    :remaining="runeReforgeRemaining"
    :total="runeReforgeTotal"
    :can-submit="canSubmitRuneReforge"
    submit-label="确认分配"
    @change="setRuneReforgeAllocation"
    @submit="submitRuneReforgeAllocation"
  />

  <AllocationOverlayRenderer
    :visible="isVisible && isBloodPrayerAllocatePrompt"
    :title="prompt?.message || '请分配治疗'"
    :rows="allocationRows"
    :min-value="allocationMin"
    :max-value="allocationMax"
    :values="bloodPrayerAllocations"
    :remaining="bloodPrayerRemaining"
    :total="bloodPrayerTotal"
    :can-submit="canSubmitBloodPrayer"
    submit-label="确认分配"
    total-label="剩余待分配"
    @change="setBloodPrayerAllocation"
    @submit="submitBloodPrayerAllocation"
  />
</template>

<style scoped>
.prompt-inline-root {
  width: 100%;
  display: flex;
  justify-content: center;
  pointer-events: auto;
}

.prompt-inline-surface {
  width: min(760px, 100%);
  border-radius: var(--sc-radius);
  border: 1px solid var(--sc-line);
  background:
    var(--sc-surface);
  box-shadow:
    var(--sc-frame-shadow);
  padding: 10px;
  display: flex;
  flex-direction: column;
  gap: 8px;
}

/* 决策上下文："谁 → 你，用什么" */
.prompt-inline-context {
  padding: 4px 8px;
  border-radius: var(--sc-radius);
  border: 1px solid var(--bt-hairline-soft);
  background: var(--sc-ink);
  color: var(--sc-gold);
  font-size: 12px;
  font-weight: 600;
  line-height: 1.4;
  text-align: center;
  word-break: break-word;
}

.prompt-inline-entry {
  display: flex;
  flex-direction: column;
  gap: 4px;
  align-items: center;
}

.prompt-inline-hint {
  min-height: 18px;
  padding: 0 4px;
  text-align: center;
  color: var(--sc-muted);
  font-size: 11px;
  line-height: 1.35;
  letter-spacing: 0.01em;
}

.prompt-inline-hint--attack-element {
  min-height: 0;
  margin: 0 0 6px;
  padding: 4px 8px;
  border-radius: var(--sc-radius);
  border: 1px solid var(--bt-hairline-soft);
  background: var(--sc-raised);
  color: var(--sc-paper);
  font-size: 12px;
  font-weight: 640;
  letter-spacing: 0.01em;
}

.prompt-inline-pop-enter-active,
.prompt-inline-pop-leave-active {
  transition: opacity 0.22s ease, transform 0.22s ease;
}

.prompt-inline-pop-enter-from,
.prompt-inline-pop-leave-to {
  opacity: 0;
  transform: translateY(10px) scale(0.98);
}

@container stage (max-width: 900px) {
  .prompt-inline-surface {
    width: min(calc(92 * var(--vw, 1vw)), 680px);
    padding: 8px;
    gap: 7px;
  }

  .prompt-inline-hint {
    min-height: 16px;
    font-size: 10px;
  }

}

@container stage (max-width: 560px) {
  .prompt-inline-surface {
    width: 100%;
    padding: 7px;
    border-radius: 12px;
  }

}

/* ── Overlay Panel (shared: skill-branch & decision) ── */
.overlay-panel-root {
  position: fixed;
  inset: 0;
  z-index: 13050;
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 1rem;
}
.overlay-panel-root--skill {
  background:
    radial-gradient(420px 220px at 50% 44%, rgba(136, 188, 195, 0.18), transparent 70%),
    rgba(0, 0, 0, 0.72);
}
.overlay-panel-root--decision {
  background:
    radial-gradient(380px 200px at 50% 46%, rgba(180, 140, 60, 0.12), transparent 70%),
    rgba(0, 0, 0, 0.74);
}

.overlay-panel {
  position: relative;
  width: min(480px, calc(calc(100 * var(--vw, 1vw)) - 2rem));
  max-height: calc(85 * var(--vh, 1vh));
  overflow: hidden;
  display: flex;
  flex-direction: column;
}

.overlay-panel-header {
  flex-shrink: 0;
  padding: 20px 24px 16px;
  text-align: center;
}
.overlay-panel-header h2 {
  font-size: 1.05rem;
  font-weight: 600;
  margin: 0;
  line-height: 1.5;
}
.overlay-panel-header--decision {
  padding: 18px 24px 14px;
}
.overlay-panel-header--decision h2 {
  font-size: 1rem;
}

.overlay-panel-body {
  flex: 1;
  overflow-y: auto;
  padding: 16px 20px;
  display: flex;
  flex-direction: column;
  gap: 10px;
}

.overlay-panel-item {
  position: relative;
  width: 100%;
  text-align: left;
  padding: 14px 18px;
  cursor: pointer;
  transition: all 0.18s ease;
  font-family: inherit;
  font-size: inherit;
  line-height: inherit;
}
.overlay-panel-item:active:not(:disabled) {
  transform: scale(0.98);
}
.overlay-panel-item:disabled {
  opacity: 0.4;
  cursor: not-allowed;
}

.overlay-panel-item-title {
  font-size: 0.95rem;
  font-weight: 600;
  margin-bottom: 4px;
}

.overlay-panel-item-desc {
  font-size: 0.8rem;
  line-height: 1.5;
  white-space: pre-wrap;
  word-break: break-word;
}

.overlay-panel-item-cost {
  margin-top: 6px;
  font-size: 0.75rem;
}

.overlay-panel-footer {
  flex-shrink: 0;
  padding: 12px 20px 16px;
  text-align: center;
}

/* ── Decision-specific body variants ── */
.overlay-panel-body--numeric {
  padding: 20px 16px;
}
.overlay-numeric-grid {
  display: flex;
  flex-wrap: wrap;
  justify-content: center;
  gap: 10px;
}

.overlay-panel-body--text {
  display: flex;
  flex-direction: column;
  gap: 10px;
}

.overlay-panel-body--yesno {
  display: flex;
  flex-direction: column;
  align-items: center;
  padding: 24px 20px;
}

.overlay-yesno-row {
  display: grid;
  grid-template-columns: repeat(2, 1fr);
  gap: 16px;
  width: 100%;
  max-width: 320px;
}

.overlay-panel-body--cost {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 16px;
  padding: 24px 20px;
}
.overlay-cost-card {
  padding: 16px 24px;
  border-radius: var(--sc-radius);
  border: 1px solid var(--bt-hairline-soft);
  background: var(--sc-ink);
  text-align: center;
}
.overlay-cost-text {
  font-size: 0.9rem;
  color: var(--sc-paper);
  line-height: 1.5;
}

</style>

<style>
/* Overlay panel transitions (unscoped for Vue Transition compatibility) */
.overlay-panel-root.modal-enter-active,
.overlay-panel-root.modal-leave-active {
  transition: opacity 0.24s ease;
}
.overlay-panel-root.modal-enter-from,
.overlay-panel-root.modal-leave-to {
  opacity: 0;
}
.overlay-panel-root.modal-enter-active .overlay-panel,
.overlay-panel-root.modal-leave-active .overlay-panel {
  transition: transform 0.24s ease;
}
.overlay-panel-root.modal-enter-from .overlay-panel,
.overlay-panel-root.modal-leave-to .overlay-panel {
  transform: scale(0.95) translateY(8px);
}
</style>
