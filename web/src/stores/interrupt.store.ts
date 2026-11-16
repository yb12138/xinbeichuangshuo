import { defineStore } from 'pinia'
import { computed, ref } from 'vue'
import type { AvailableSkill, Prompt } from '../types/game'
import type { ClientActionRequest } from '../network/protocol'

type SkillMode = 'none' | 'confirming_skill' | 'choosing_skill' | 'choosing_exclusive' | 'choosing_discard' | 'choosing_target'

/** 提交前的选择快照：后端报错时恢复，玩家不用从头再来。 */
type SubmissionSnapshot = {
  actionMode: 'none' | 'attack' | 'magic'
  magicSubChoice: 'none' | 'card' | 'skill'
  selectedHandIndexForAction: number | null
  skillMode: SkillMode
  selectedSkill: AvailableSkill | null
  skillTargetIds: string[]
  skillDiscardHandIndexes: number[]
  selectedHandIndexes: number[]
  selectedTargets: string[]
  promptCounterTarget: string
  selectedActionTarget: string
  counterFlowStage: 'none' | 'card' | 'target'
}

/** 发出后迟迟没有回包（断线等）时，自动解除"提交中"，避免界面一直卡住。 */
export const SUBMIT_RESPONSE_TIMEOUT_MS = 12000

export const useInterruptStore = defineStore('interrupt', () => {
  const currentPrompt = ref<Prompt | null>(null)
  const waitingFor = ref('')
  const selectedHandIndexes = ref<number[]>([])
  const selectedFieldOptionIndexes = ref<number[]>([])
  const selectedTargets = ref<string[]>([])
  const promptCounterTarget = ref('')
  // 应战两步流程：none = 还在选响应方式；card = ① 选应战牌；target = ② 选应战目标
  const counterFlowStage = ref<'none' | 'card' | 'target'>('none')
  const errorMessage = ref('')
  const skillEffectToast = ref('')
  let errorTimer: ReturnType<typeof setTimeout> | null = null
  let skillEffectToastTimer: ReturnType<typeof setTimeout> | null = null
  const actionMode = ref<'none' | 'attack' | 'magic'>('none')
  const magicSubChoice = ref<'none' | 'card' | 'skill'>('none')
  const selectedHandIndexForAction = ref<number | null>(null)
  const skillMode = ref<SkillMode>('none')
  const selectedSkill = ref<AvailableSkill | null>(null)
  const skillTargetIds = ref<string[]>([])
  const skillDiscardHandIndexes = ref<number[]>([])
  // 已发出操作、还没等到 state_update / prompt / error 回包；期间不重新显示行动枢纽
  const isSubmitting = ref(false)
  // 我的提示被战斗链播放压住（gameplayMessageHandlers 的 prompt gate）；期间同样压住行动枢纽
  const promptGate = ref<'event' | 'read' | null>(null)
  const promptGated = computed(() => promptGate.value !== null)
  const presentedPrompt = computed(() => promptGated.value ? null : currentPrompt.value)
  const readingBeforeResponse = computed(() => promptGate.value === 'read')
  const pendingRequest = ref<ClientActionRequest | null>(null)
  const submissionTimedOut = ref(false)
  const selectedActionTarget = ref('')
  let pendingSubmission: SubmissionSnapshot | null = null
  let submitTimer: ReturnType<typeof setTimeout> | null = null

  function clearErrorTimer() {
    if (!errorTimer) return
    clearTimeout(errorTimer)
    errorTimer = null
  }

  function clearSkillEffectToastTimer() {
    if (!skillEffectToastTimer) return
    clearTimeout(skillEffectToastTimer)
    skillEffectToastTimer = null
  }

  function clearSelections() {
    selectedHandIndexes.value = []
    selectedFieldOptionIndexes.value = []
    selectedTargets.value = []
    promptCounterTarget.value = ''
    counterFlowStage.value = 'none'
  }

  function clearActionState() {
    actionMode.value = 'none'
    magicSubChoice.value = 'none'
    selectedHandIndexForAction.value = null
    selectedActionTarget.value = ''
    skillMode.value = 'none'
    selectedSkill.value = null
    skillTargetIds.value = []
    skillDiscardHandIndexes.value = []
  }

  function setActionMode(mode: 'none' | 'attack' | 'magic') {
    actionMode.value = mode
    if (mode === 'none') {
      selectedHandIndexForAction.value = null
    }
  }

  function setMagicSubChoice(choice: 'none' | 'card' | 'skill') {
    magicSubChoice.value = choice
  }

  function setSelectedHandIndexForAction(cardIndex: number | null) {
    if (selectedHandIndexForAction.value !== cardIndex) selectedActionTarget.value = ''
    selectedHandIndexForAction.value = cardIndex
  }

  function clearActionMode() {
    actionMode.value = 'none'
    magicSubChoice.value = 'none'
    selectedHandIndexForAction.value = null
    selectedActionTarget.value = ''
  }

  function setSkillMode(mode: SkillMode) {
    skillMode.value = mode
    if (mode === 'none') {
      selectedSkill.value = null
      skillTargetIds.value = []
      skillDiscardHandIndexes.value = []
    }
  }

  function setSelectedSkill(skill: AvailableSkill | null) {
    selectedSkill.value = skill
    skillTargetIds.value = []
    skillDiscardHandIndexes.value = []
  }

  function setSkillTargetIds(targets: string[]) {
    skillTargetIds.value = [...targets]
  }

  function setSkillDiscardHandIndexes(indices: number[]) {
    skillDiscardHandIndexes.value = [...indices]
  }

  function toggleSkillTarget(playerId: string) {
    const idx = skillTargetIds.value.indexOf(playerId)
    if (idx === -1) {
      skillTargetIds.value = [...skillTargetIds.value, playerId]
      return
    }
    skillTargetIds.value = skillTargetIds.value.filter(id => id !== playerId)
  }

  function toggleSkillDiscardHandIndex(cardIndex: number) {
    const idx = skillDiscardHandIndexes.value.indexOf(cardIndex)
    if (idx === -1) {
      skillDiscardHandIndexes.value = [...skillDiscardHandIndexes.value, cardIndex]
      return
    }
    skillDiscardHandIndexes.value = skillDiscardHandIndexes.value.filter(i => i !== cardIndex)
  }

  function clearSkillMode() {
    setSkillMode('none')
  }

  function setPrompt(prompt: Prompt | null) {
    const same = !!prompt?.prompt_id && prompt.prompt_id === currentPrompt.value?.prompt_id
    currentPrompt.value = prompt
    if (same) return
    const acknowledged = isSubmitting.value
    clearSelections()
    if (prompt || acknowledged) clearActionState()
    endSubmit()
  }

  function setSelectedActionTarget(playerId: string) {
    selectedActionTarget.value = playerId
  }

  /** Keep UUID identity while the public UI continues to use display indexes. */
  function reconcileCards(before: string[], after: string[]) {
    const remap = (index: number) => after.indexOf(before[index] || '')
    const remapMany = (indices: number[]) => indices.map(remap).filter(index => index >= 0)
    if (selectedHandIndexForAction.value !== null) {
      const next = remap(selectedHandIndexForAction.value)
      selectedHandIndexForAction.value = next >= 0 ? next : null
      if (next < 0) selectedActionTarget.value = ''
    }
    selectedHandIndexes.value = remapMany(selectedHandIndexes.value)
    skillDiscardHandIndexes.value = remapMany(skillDiscardHandIndexes.value)
    if (pendingSubmission) {
      pendingSubmission.selectedHandIndexes = remapMany(pendingSubmission.selectedHandIndexes)
      pendingSubmission.skillDiscardHandIndexes = remapMany(pendingSubmission.skillDiscardHandIndexes)
      const index = pendingSubmission.selectedHandIndexForAction
      pendingSubmission.selectedHandIndexForAction = index === null ? null : (remap(index) >= 0 ? remap(index) : null)
    }
  }

  function setWaiting(playerId: string) {
    waitingFor.value = playerId
  }

  function setCounterFlowStage(stage: 'none' | 'card' | 'target') {
    counterFlowStage.value = stage
  }

  function setPromptCounterTarget(playerId: string) {
    promptCounterTarget.value = playerId
  }

  function setSelectedHandIndexes(cards: number[]) {
    selectedHandIndexes.value = [...cards]
  }

  function setSelectedFieldOptionIndexes(options: number[]) {
    selectedFieldOptionIndexes.value = [...options]
  }

  function setSelectedTargets(targets: string[]) {
    selectedTargets.value = [...targets]
  }

  function clearSubmitTimer() {
    if (!submitTimer) return
    clearTimeout(submitTimer)
    submitTimer = null
  }

  function markSubmissionUncertain(message: string) {
    clearSubmitTimer()
    isSubmitting.value = false
    submissionTimedOut.value = true
    showError(message, 0)
  }

  /** 发出操作前调用：记下当前选择并进入"提交中"。 */
  function beginSubmit() {
    if (promptGated.value || isSubmitting.value || pendingRequest.value) return false
    submissionTimedOut.value = false
    pendingSubmission = {
      selectedActionTarget: selectedActionTarget.value,
      actionMode: actionMode.value,
      magicSubChoice: magicSubChoice.value,
      selectedHandIndexForAction: selectedHandIndexForAction.value,
      skillMode: skillMode.value,
      selectedSkill: selectedSkill.value,
      skillTargetIds: [...skillTargetIds.value],
      skillDiscardHandIndexes: [...skillDiscardHandIndexes.value],
      selectedHandIndexes: [...selectedHandIndexes.value],
      selectedTargets: [...selectedTargets.value],
      promptCounterTarget: promptCounterTarget.value,
      counterFlowStage: counterFlowStage.value,
    }
    isSubmitting.value = true
    clearSubmitTimer()
    // 兜底：迟迟没有回包（断线、服务器静默受理）时只解除"提交中"，不改动当前选择
    submitTimer = setTimeout(() => {
      markSubmissionUncertain('尚未收到操作回执，请检查连接；可安全重试同一操作。')
    }, SUBMIT_RESPONSE_TIMEOUT_MS)
    return true
  }

  function resumeSubmission() {
    if (!pendingRequest.value) return
    clearSubmitTimer()
    isSubmitting.value = true
    submissionTimedOut.value = false
    clearError()
    submitTimer = setTimeout(() => {
      markSubmissionUncertain('尚未收到操作回执，可安全重试同一操作。')
    }, SUBMIT_RESPONSE_TIMEOUT_MS)
  }

  /** 收到回包（state_update / prompt / waiting）：提交已被受理，丢弃快照。 */
  function endSubmit() {
    clearSubmitTimer()
    isSubmitting.value = false
    pendingRequest.value = null
    submissionTimedOut.value = false
    pendingSubmission = null
  }

  /** 提交被拒绝：恢复提交前的选择。返回是否有可恢复的快照。 */
  function restoreSubmission(): boolean {
    const snap = pendingSubmission
    endSubmit()
    if (!snap) return false
    selectedActionTarget.value = snap.selectedActionTarget
    actionMode.value = snap.actionMode
    magicSubChoice.value = snap.magicSubChoice
    selectedHandIndexForAction.value = snap.selectedHandIndexForAction
    skillMode.value = snap.skillMode
    selectedSkill.value = snap.selectedSkill
    skillTargetIds.value = snap.skillTargetIds
    skillDiscardHandIndexes.value = snap.skillDiscardHandIndexes
    selectedHandIndexes.value = snap.selectedHandIndexes
    selectedTargets.value = snap.selectedTargets
    promptCounterTarget.value = snap.promptCounterTarget
    counterFlowStage.value = snap.counterFlowStage
    return true
  }

  function hasPendingSubmission() {
    return pendingSubmission !== null
  }

  function setPromptGated(gated: boolean, reason: 'event' | 'read' = 'event') {
    promptGate.value = gated ? reason : null
  }

  function syncAfterStateUpdate() {
    // Identified prompts are revoked/replaced explicitly; a broadcast snapshot is not an acknowledgement.
    if (currentPrompt.value?.prompt_id || pendingRequest.value?.client_request_id) return
    // state_update means the previous prompt was accepted or superseded.
    // If a new prompt is needed, the server sends RequireAction right after
    // the fresh SyncState, so clearing here prevents stale controls sticking.
    currentPrompt.value = null
    waitingFor.value = ''
    clearSelections()
    clearActionState()
    endSubmit()
  }

  function setError(message: string) {
    clearErrorTimer()
    errorMessage.value = message
  }

  function showError(message: string, durationMs = 3000) {
    setError(message)
    if (durationMs <= 0) return
    errorTimer = setTimeout(() => {
      clearError()
    }, durationMs)
  }

  function clearError() {
    clearErrorTimer()
    errorMessage.value = ''
  }

  function setSkillEffectToast(message: string) {
    clearSkillEffectToastTimer()
    skillEffectToast.value = message
  }

  function showSkillEffectToast(message: string, durationMs = 2500) {
    setSkillEffectToast(message)
    if (durationMs <= 0) return
    skillEffectToastTimer = setTimeout(() => {
      clearSkillEffectToast()
    }, durationMs)
  }

  function clearSkillEffectToast() {
    clearSkillEffectToastTimer()
    skillEffectToast.value = ''
  }

  function reset() {
    currentPrompt.value = null
    waitingFor.value = ''
    clearSelections()
    clearActionState()
    clearError()
    clearSkillEffectToast()
    endSubmit()
    promptGate.value = null
  }

  return {
    currentPrompt,
    waitingFor,
    selectedHandIndexes,
    selectedFieldOptionIndexes,
    selectedTargets,
    promptCounterTarget,
    counterFlowStage,
    errorMessage,
    skillEffectToast,
    actionMode,
    magicSubChoice,
    selectedHandIndexForAction,
    skillMode,
    selectedSkill,
    skillTargetIds,
    skillDiscardHandIndexes,
    isSubmitting,
    promptGated,
    presentedPrompt,
    readingBeforeResponse,
    pendingRequest,
    submissionTimedOut,
    selectedActionTarget,
    setSelectedActionTarget,
    reconcileCards,
    beginSubmit,
    resumeSubmission,
    markSubmissionUncertain,
    endSubmit,
    restoreSubmission,
    hasPendingSubmission,
    setPromptGated,
    clearSelections,
    clearActionState,
    setActionMode,
    setMagicSubChoice,
    setSelectedHandIndexForAction,
    clearActionMode,
    setSkillMode,
    setSelectedSkill,
    setSkillTargetIds,
    setSkillDiscardHandIndexes,
    toggleSkillTarget,
    toggleSkillDiscardHandIndex,
    clearSkillMode,
    setPrompt,
    setWaiting,
    setPromptCounterTarget,
    setCounterFlowStage,
    setSelectedHandIndexes,
    setSelectedFieldOptionIndexes,
    setSelectedTargets,
    syncAfterStateUpdate,
    setError,
    showError,
    clearError,
    setSkillEffectToast,
    showSkillEffectToast,
    clearSkillEffectToast,
    reset,
  }
})
