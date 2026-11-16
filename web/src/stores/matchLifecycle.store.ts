import { useBattleRecordStore } from './battleRecord.store'
import { ref } from 'vue'
import { useStageQueueStore } from './stageQueue.store'
import { defineStore } from 'pinia'
import { useBattleFxStore } from './battlefx.store'
import { useBattleReviewStore, type MoraleCamp } from './battleReview.store'
import { useInterruptStore } from './interrupt.store'
import { useSessionStore } from './session.store'
import { useSnapshotStore } from './snapshot.store'
import { useTimelineStore } from './timeline.store'
import { useUiStore } from './ui.store'
import type { GameEndSnapshot } from './storeTypes'
import type { GameResult } from '../types/generated'

export const useMatchLifecycleStore = defineStore('matchLifecycle', () => {
  const presentationEpoch = ref(0)
  const authoritativeResult = ref<GameResult | null>(null)
  const sessionStore = useSessionStore()
  const snapshotStore = useSnapshotStore()
  const interruptStore = useInterruptStore()
  const timelineStore = useTimelineStore()
  const uiStore = useUiStore()
  const battleFxStore = useBattleFxStore()
  const battleReviewStore = useBattleReviewStore()

  function buildGameEndSnapshot(message: string): GameEndSnapshot {
    const result = authoritativeResult.value
    const endReasonKind: GameEndSnapshot['endReasonKind'] = result?.reason === 'cups' || result?.reason === 'morale' ? result.reason :
      snapshotStore.redCups >= 5 || snapshotStore.blueCups >= 5
        ? 'cups'
        : snapshotStore.redMorale <= 0 || snapshotStore.blueMorale <= 0
          ? 'morale'
          : 'unknown'

    const endMoraleCamp: MoraleCamp | undefined =
      snapshotStore.redMorale <= 0
        ? 'Red'
        : snapshotStore.blueMorale <= 0
          ? 'Blue'
          : undefined

    const lastMoraleDrop = [...battleReviewStore.moraleChanges]
      .reverse()
      .find(item => (endMoraleCamp ? item.camp === endMoraleCamp : true) && item.delta < 0)

    return {
      winner: result?.winner === 'Red' || result?.winner === 'Blue' ? result.winner : undefined,
      decisiveEventId: result?.event_id,
      decisiveActionId: result?.action_id,
      decisiveCombatId: result?.combat_id,
      decisiveCauseId: result?.cause_id,
      message: message || '游戏结束',
      endReasonKind,
      finalRedMorale: result?.morale_red ?? snapshotStore.redMorale,
      finalBlueMorale: result?.morale_blue ?? snapshotStore.blueMorale,
      finalRedCups: result?.cups_red ?? snapshotStore.redCups,
      finalBlueCups: result?.cups_blue ?? snapshotStore.blueCups,
      endMoraleCamp: lastMoraleDrop?.camp,
      endMoraleLoss: lastMoraleDrop ? Math.abs(lastMoraleDrop.delta) : undefined,
      endCauseSource: lastMoraleDrop?.source,
    }
  }

  function setGameStarted() {
    battleReviewStore.clearMoraleTracking()
    sessionStore.setGameStarted(true)
    uiStore.setGameEnded(false, '', null)
  }

  function refreshGameEndSnapshot(message?: string) {
    const nextMessage = message || uiStore.gameEndMessage || '游戏结束'
    const snapshot = buildGameEndSnapshot(nextMessage)
    if (uiStore.isGameEnded) {
      uiStore.setGameEnded(true, nextMessage, snapshot)
    }
    return snapshot
  }

  function setGameEnded(message: string) {
    useStageQueueStore().setResponsePlay()
    const nextMessage = message || '游戏结束'
    const snapshot = buildGameEndSnapshot(nextMessage)
    battleFxStore.clearForGameEnd()
    uiStore.setGameEnded(true, nextMessage, snapshot)
    interruptStore.reset()
  }

  function clearGameEnded() {
    uiStore.setGameEnded(false, '', null)
    timelineStore.clear()
  }

  function resetPresentation() {
    useBattleRecordStore().reset()
    presentationEpoch.value++
    useStageQueueStore().reset()
    authoritativeResult.value = null
  }

  function resetAll() {
    resetPresentation()
    sessionStore.reset()
    snapshotStore.reset()
    interruptStore.reset()
    timelineStore.clear()
    uiStore.reset()
    battleFxStore.reset()
    battleReviewStore.reset()
  }

  return {
    presentationEpoch,
    authoritativeResult,
    resetPresentation,
    buildGameEndSnapshot,
    setGameStarted,
    refreshGameEndSnapshot,
    setGameEnded,
    clearGameEnded,
    resetAll,
  }
})
