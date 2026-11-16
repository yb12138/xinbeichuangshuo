<script setup lang="ts">
import { computed } from 'vue'
import { useInterruptStore } from '../stores/interrupt.store'
import { useSessionStore } from '../stores/session.store'
import { useSnapshotStore } from '../stores/snapshot.store'
import { useBattleInteractionState } from '../composables/useBattleInteractionState'
import { useSubmitAction } from '../composables/useSubmitAction'

defineProps<{ compact?: boolean }>()
const interrupt = useInterruptStore()
const snapshot = useSnapshotStore()
const session = useSessionStore()
const actions = useSubmitAction()
const { selectedActionCard, targetablePlayers, isMyTurn } = useBattleInteractionState()
const actionWindow = computed(() => isMyTurn.value && snapshot.turnStage === 'ActionExecution' && !snapshot.combatStage && !snapshot.subflow && (!session.matchId || (interrupt.currentPrompt?.player_id === session.myPlayerId && interrupt.currentPrompt?.presentation?.kind === 'action_hub')))
const visible = computed(() => actionWindow.value && interrupt.actionMode !== 'none' && !!selectedActionCard.value &&
  (!interrupt.currentPrompt || interrupt.currentPrompt.presentation?.kind === 'action_hub'))
const missile = computed(() => interrupt.actionMode === 'magic' && selectedActionCard.value?.name === '魔弹')
const target = computed(() => targetablePlayers.value.find(p => p.id === interrupt.selectedActionTarget))
const ready = computed(() => actionWindow.value && !!selectedActionCard.value && (missile.value || !!target.value) && !interrupt.isSubmitting && !interrupt.pendingRequest && !interrupt.promptGated)
const targetName = computed(() => {
  if (missile.value) return '按方向确定目标'
  if (!target.value) return '选择合法目标'
  return snapshot.characters[target.value.role || '']?.name || target.value.name || target.value.id
})
function confirm() {
  if (!ready.value || !selectedActionCard.value) return
  if (interrupt.actionMode === 'attack' && target.value) actions.submitAttack(target.value.id, selectedActionCard.value.id)
  else if (interrupt.actionMode === 'magic') actions.submitMagic(missile.value ? undefined : target.value?.id, selectedActionCard.value.id)
}
</script>

<template>
  <section v-if="visible" class="action-commit" :class="{ 'action-commit--compact': compact }" aria-label="出牌确认" data-testid="action-commit">
    <div class="action-commit__summary" aria-live="polite">{{ selectedActionCard?.name }} → {{ targetName }}</div>
    <div v-if="!compact" class="action-commit__hint">{{ missile ? '魔弹进入传递流程，方向与后续响应依规则处理。' : '伤害及后果以响应和实际结算为准。' }}</div>
    <div class="action-commit__buttons">
      <button type="button" class="dc-pill" :disabled="interrupt.isSubmitting || !!interrupt.pendingRequest" @click="interrupt.clearActionMode()">取消</button>
      <button type="button" class="dc-pill dc-pill--gold" data-testid="action-commit-confirm" :disabled="!ready" @click="confirm">{{ interrupt.isSubmitting ? '提交中…' : '确认出牌' }}</button>
    </div>
  </section>
</template>

<style scoped>
.action-commit--compact{margin:0;padding:6px 10px!important;border-radius:0!important}.action-commit--compact .action-commit__buttons{margin-top:5px}.action-commit--compact .action-commit__summary{font-size:12px}

.action-commit{padding:10px 12px;background:var(--bt-panel);border-top:1px solid var(--bt-hairline);color:var(--bt-text);border-radius:var(--bt-radius-sm)}
.action-commit__summary{font-size:13px;color:var(--bt-active)}
.action-commit__hint{font-size:11px;color:var(--bt-text-sub);margin-top:4px}
.action-commit__buttons{display:flex;justify-content:space-between;gap:10px;margin-top:9px}
</style>
