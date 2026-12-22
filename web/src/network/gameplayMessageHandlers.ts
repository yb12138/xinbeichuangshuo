import { useBattleRecordStore } from '../stores/battleRecord.store'
import { publicStateChange } from '../constants/publicStateChange'
import { ref, watch } from 'vue'
import type { GameEvent, GameStateUpdate, Prompt } from '../types/game'
import { extractGameplayEventsFromTimeline } from './gameplayTimeline'
import type { ActionResult, RequireActionPayload, SyncStatePayload, TimelineDelta, TimelineNotifyPayload } from './protocol'
import { buildGameStateUpdateFromSyncState } from './syncState'
import { useBattleFxStore } from '../stores/battlefx.store'
import { useBattleReviewStore, type MoraleCamp } from '../stores/battleReview.store'
import { useInterruptStore } from '../stores/interrupt.store'
import { useMatchLifecycleStore } from '../stores/matchLifecycle.store'
import { useSessionStore } from '../stores/session.store'
import { useSnapshotStore } from '../stores/snapshot.store'
import { useTimelineStore } from '../stores/timeline.store'
import { useStageQueueStore } from '../stores/stageQueue.store'
import { createStageQueueBridge, type StageQueue } from './stageQueueBridge'
import { cardArtSrc } from '../constants/cardArt'
import { useUiStore } from '../stores/ui.store'
import { playSfx } from '../audio/sfx'
import { recoverFromRejectedSubmission } from './submissionRecovery'
import { endCueFor } from '../audio/endCue'

type OldQueue = ReturnType<typeof useStageQueueStore>
export type GameplayStageQueue = StageQueue & Pick<OldQueue, 'responseRead' | 'isPlaying' | 'hasCompletedEvent' | 'hasPendingEvent'>

export interface GameplayMessageHandlerDeps {
  interruptStore: ReturnType<typeof useInterruptStore>
  sessionStore: ReturnType<typeof useSessionStore>
  snapshotStore: ReturnType<typeof useSnapshotStore>
  timelineStore: ReturnType<typeof useTimelineStore>
  uiStore: ReturnType<typeof useUiStore>
  battleFxStore: ReturnType<typeof useBattleFxStore>
  battleReviewStore: ReturnType<typeof useBattleReviewStore>
  matchLifecycleStore: ReturnType<typeof useMatchLifecycleStore>
  /** 演出队列；缺省为旧版舞台的队列，彩窗圣殿舞台注入自己的导演。 */
  stageQueue?: GameplayStageQueue
}

export function createGameplayMessageHandlers(deps: GameplayMessageHandlerDeps) {
  const {
    interruptStore,
    sessionStore,
    snapshotStore,
    timelineStore,
    uiStore,
    battleFxStore,
    battleReviewStore,
    matchLifecycleStore,
  } = deps

  const playerNameById = (id?: string) => {
    if (!id) return ''
    return snapshotStore.players[id]?.name || id
  }

  const stageQueue: GameplayStageQueue = deps.stageQueue ?? useStageQueueStore()
  const stageBridge = createStageQueueBridge({
    stageQueue,
    playerName: (id: string) => playerNameById(id),
    roleName: (id: string) => {
      const role = snapshotStore.players[id]?.role || ''
      return snapshotStore.characters[role]?.name || ''
    },
    cardImage: (card) => (card?.name ? cardArtSrc(card) : undefined),
    fieldIndex: turn => useBattleRecordStore().fieldIndex(turn),
    playerCamp: (id: string) => snapshotStore.players[id]?.camp || '',
  })

  const normalizeCamp = (camp?: string): MoraleCamp | undefined => {
    if (camp === 'Red' || camp === 'Blue') return camp
    return undefined
  }

  const campLabel = (camp?: string) => {
    if (camp === 'Red') return '红方'
    if (camp === 'Blue') return '蓝方'
    return camp || ''
  }

  /**
   * 回合徽章内容：主标题"狂战士 的回合"（轮到我时为"你的回合"），
   * 副标题"红阵营 · 全场第 12 回合"；角色未知时退回玩家名。
   */
  const turnBannerContent = (playerId: string) => {
    const player = snapshotStore.players[playerId]
    if (!player) return null
    const roleId = String(player.role || '').trim()
    const roleName = (roleId && snapshotStore.characters[roleId]?.name) || roleId || player.name || playerId
    const isMine = !!sessionStore.myPlayerId && playerId === sessionStore.myPlayerId
    const campName = player.camp === 'Red' ? '红阵营' : player.camp === 'Blue' ? '蓝阵营' : ''
    const turn = snapshotStore.turnNumber
    const subtitle = [campName, turn > 0 ? `全场第 ${turn} 回合` : ''].filter(Boolean).join(' · ')
    return { text: isMine ? '你的回合' : `${roleName} 的回合`, subtitle, roleId, isMine }
  }

  const signed = (value?: number) => {
    const numeric = Number(value || 0)
    if (numeric > 0) return `+${numeric}`
    return String(numeric)
  }

  const playerLabel = (playerId?: string) => {
    if (!playerId) return ''
    return playerNameById(playerId) || playerId
  }

  const fieldCardLabel = (delta: TimelineDelta) => {
    return delta.field_card?.card?.name || delta.after_text || delta.before_text || '场上牌'
  }

  const stateDeltaTitle = (delta: TimelineDelta) => {
    const label = playerLabel(delta.target_user_id)
    const transition = publicStateChange(delta)
    if (transition) return `${label} ${transition}`.trim()
    switch (delta.type) {
      case 'morale':
        return `${campLabel(delta.camp)}士气 ${signed(delta.value)}`
      case 'team_gem':
        return `${campLabel(delta.camp)}阵营宝石 ${signed(delta.value)}`
      case 'team_crystal':
        return `${campLabel(delta.camp)}阵营水晶 ${signed(delta.value)}`
      case 'team_cup':
        return `${campLabel(delta.camp)}星杯 ${signed(delta.value)}`
      case 'player_gem':
        return `${label} 宝石 ${signed(delta.value)}`
      case 'player_crystal':
        return `${label} 水晶 ${signed(delta.value)}`
      case 'heal':
        return `${label} 治疗 ${signed(delta.value)}`
      case 'hand_count':
        return `${label} 手牌数 ${signed(delta.value)}`
      case 'discard_count':
        return `弃牌堆 ${signed(delta.value)}`
      case 'deck_count':
        return `牌库 ${signed(delta.value)}`
      case 'field_card_added':
        return `${label} 放置 ${fieldCardLabel(delta)}`
      case 'field_card_removed':
        return `${label} 移除 ${fieldCardLabel(delta)}`
      case 'field_card_changed':
        return `${label} 场上牌变化`
      case 'form':
        return `${label} 形态：${delta.before_text || '默认'} -> ${delta.after_text || '默认'}`
      case 'orientation':
        return `${label} 朝向：${delta.before_text || 'Normal'} -> ${delta.after_text || 'Normal'}`
      case 'token':
      case 'status':
        return `${label} ${delta.field || delta.type} ${signed(delta.value)}`
      default:
        return `${label || campLabel(delta.camp) || '状态'} ${delta.type} ${signed(delta.value)}`
    }
  }

  const battleFeedTypeForDelta = (delta: TimelineDelta) => {
    if (delta.type === 'morale') return 'damage'
    if (delta.type.includes('gem') || delta.type.includes('crystal') || delta.type.includes('cup') || delta.type.endsWith('_count')) {
      return 'resource'
    }
    return 'system'
  }

  const deriveEndMessageFromState = (state?: GameStateUpdate) => {
    if (!state) return ''
    if (state.red_cups >= 5) return '红方胜利！星杯达到 5'
    if (state.blue_cups >= 5) return '蓝方胜利！星杯达到 5'
    if (state.red_morale <= 0) return '蓝方胜利！红方士气归零'
    if (state.blue_morale <= 0) return '红方胜利！蓝方士气归零'
    return ''
  }

  const authoritativeEndMessage = () => {
    const result = matchLifecycleStore.authoritativeResult
    if (!result) return ''
    const winner = result.winner === 'Red' ? '红方' : result.winner === 'Blue' ? '蓝方' : ''
    if (!winner) return '游戏结束'
    if (result.reason === 'cups') return `${winner}胜利！星杯达到 5`
    if (result.reason === 'morale') return `${winner}胜利！${result.winner === 'Red' ? '蓝方' : '红方'}士气归零`
    return `${winner}胜利！`
  }

  const isResponsePrompt = (prompt?: Prompt | null) => {
    if (!prompt) return false
    if (prompt.attacker_id || prompt.attack_element || (prompt.counter_target_ids?.length ?? 0) > 0) return true
    const responseOptionIds = new Set(['take', 'hit', 'defend', 'counter', 'shield'])
    return (prompt.options || []).some(option => responseOptionIds.has(String(option?.id || '').trim()))
  }

  const focusPromptActor = (prompt?: Prompt | null, fallbackPlayerId?: string) => {
    const playerId = prompt?.player_id || fallbackPlayerId || ''
    if (!playerId) return
    if (isResponsePrompt(prompt)) {
      battleFxStore.startActingPlayerFocus(playerId, 'response')
      return
    }
    if (prompt?.presentation?.kind === 'action_hub') {
      battleFxStore.startActingPlayerFocus(playerId, 'turn')
      return
    }
    battleFxStore.startActingPlayerFocus(playerId, 'skill')
  }

  // A missing packet on recovery gets a short grace period. Once its animation
  // is on the stage, only the stage clock can declare that step finished.
  const MISSING_EVENT_GRACE_MS = 2000
  let gateTimer: ReturnType<typeof setTimeout> | null = null
  let stopGateWatch: (() => void) | null = null

  function clearPromptGate() {
    if (gateTimer !== null) clearTimeout(gateTimer)
    gateTimer = null
    stopGateWatch?.()
    stopGateWatch = null
    interruptStore.setPromptGated(false)
  }

  function presentMyPrompt(prompt: Prompt, awaitsPlay = false) {
    if (uiStore.isGameEnded) return
    const repeated = !!prompt.prompt_id && prompt.prompt_id === interruptStore.currentPrompt?.prompt_id
    const notify = prompt.prompt_id ? !repeated : !interruptStore.currentPrompt
    interruptStore.setPrompt(prompt)
    interruptStore.setWaiting('')
    if (repeated) return
    clearPromptGate()
    const barrier = prompt.after_event_id
    const graceElapsed = ref(false)
    function ready() {
      if (!uiStore.stageOverlayEnabled) return true
      if (awaitsPlay) {
        // The defender reads the held card, which cannot finish until they reply.
        if (stageQueue.responseRead === 'ready') return true
        if (stageQueue.responseRead === 'reading' || !graceElapsed.value) return false
      }
      return !barrier || stageQueue.hasCompletedEvent(barrier) ||
        (graceElapsed.value && !stageQueue.hasPendingEvent(barrier))
    }
    function open() {
      clearPromptGate()
      focusPromptActor(prompt)
      if (notify && document.visibilityState !== 'hidden') playSfx('prompt')
    }
    if (ready()) {
      open()
      return
    }
    interruptStore.setPromptGated(true, awaitsPlay ? 'read' : 'event')
    stopGateWatch = watch(ready, value => { if (value) open() })
    gateTimer = setTimeout(() => {
      graceElapsed.value = true
      if (ready()) open()
    }, MISSING_EVENT_GRACE_MS)
  }

  const seenEvents = new Set<number>()
  const retiredMatches = new Set<string>()
  let currentMatch = sessionStore.matchId
  let endCueCleanup: (() => void) | null = null
  let receivedSnapshot = false
  function resetFormTransitions() {
    receivedSnapshot = false
    snapshotStore.animateFormChanges = false
  }
  watch(() => sessionStore.isConnected, resetFormTransitions, { flush: 'sync' })
  function resetPresentationMemory() {
    resetFormTransitions()
    clearPromptGate()
    endCueCleanup?.()
    endCueCleanup = null
    seenEvents.clear()
    stageBridge.reset()
  }
  watch(() => matchLifecycleStore.presentationEpoch, resetPresentationMemory, { flush: 'sync' })
  watch(() => sessionStore.roomCode, () => {
    currentMatch = ''
    sessionStore.matchId = ''
    retiredMatches.clear()
    resetPresentationMemory()
  }, { flush: 'sync' })
  function acceptMatch(matchId?: string) {
    if (!matchId) return true
    if (retiredMatches.has(matchId)) return false
    if (currentMatch && currentMatch !== matchId) {
      retiredMatches.add(currentMatch)
      matchLifecycleStore.resetPresentation()
      timelineStore.clear()
      interruptStore.reset()
      battleFxStore.reset()
      battleReviewStore.reset()
      uiStore.setGameEnded(false, '', null)
    }
    currentMatch = matchId
    sessionStore.matchId = matchId
    return true
  }
  function handleActionResult(result: ActionResult) {
    if (result.match_id !== sessionStore.matchId) return
    const pending = interruptStore.pendingRequest
    if (!pending || pending.client_request_id !== result.client_request_id) return
    if (result.accepted) {
      interruptStore.endSubmit()
    } else {
      if (interruptStore.currentPrompt?.prompt_id === pending.prompt_id) interruptStore.restoreSubmission()
      else interruptStore.endSubmit()
      // A restored target must never trigger the quick-response watcher.
      interruptStore.setPromptCounterTarget('')
      interruptStore.showError(result.message || '操作未被接受，请重新选择')
    }
  }

  /**
   * 游戏结束有两条入口：game_end 事件，或 state_update 里星杯 / 士气已到终局（可能先到）。
   * 哪条先把游戏标记为结束，就由哪条放结尾音；另一条看到已结束就不会重复。
   */
  function playEndCueFor(message: string) {
    const myCamp = snapshotStore.players[sessionStore.myPlayerId]?.camp || sessionStore.myCamp
    playEndCue(endCueFor(message, myCamp))
  }

  /** 结尾音乐等最后一手演出播完再响，免得盖住决胜的那一下；最多等 END_CUE_MAX_WAIT_MS。 */
  const END_CUE_MAX_WAIT_MS = 2000
  function playEndCue(cue: Parameters<typeof playSfx>[0]) {
    if (!stageQueue.isPlaying) {
      playSfx(cue)
      return
    }
    let done = false
    const fire = () => {
      if (done) return
      done = true
      stop()
      clearTimeout(timer)
      playSfx(cue)
    }
    const stop = watch(
      () => stageQueue.isPlaying,
      (playing) => {
        if (!playing) fire()
      },
    )
    const timer = setTimeout(fire, END_CUE_MAX_WAIT_MS)
    endCueCleanup = () => { done = true; stop(); clearTimeout(timer) }
  }

  function handleSyncState(payload: SyncStatePayload) {
    if (!acceptMatch(payload.match_id)) return
    sessionStore.tutorial = payload.tutorial ?? null
    if (payload.tutorial?.step === 'review' || payload.tutorial?.step === 'complete') {
      clearPromptGate()
      interruptStore.setPrompt(null)
      interruptStore.setWaiting('')
    }
    useBattleRecordStore().archiveAvailable=!!payload.battle_turn_archive
    if (payload.game_result || (!payload.combat_stage && !payload.subflow)) stageBridge.waitForResponse()
    if (payload.game_result) matchLifecycleStore.authoritativeResult = payload.game_result
    if (payload.recent_action_summaries) {
      battleReviewStore.actionSummaryLines = payload.recent_action_summaries.slice(-12)
    }
    const state = buildGameStateUpdateFromSyncState(payload)

    if (!sessionStore.gameStarted && payload.room_state === 'Playing') {
      matchLifecycleStore.setGameStarted()
    }

    handleGameplayEvent({
      event_type: 'state_update',
      state,
    }, { staticRecovery: !!payload.match_id })
  }

  function handleRequireAction(payload: RequireActionPayload) {
    if (!acceptMatch(payload.match_id)) return
    stageBridge.finishOpeningDeal()
    const prompt = payload.prompt && { ...payload.prompt, after_event_id: payload.prompt.after_event_id || payload.after_event_id }
    const ctx = prompt?.response_context
    const awaitsPlay = stageBridge.waitForResponse(payload.response_action_id || prompt?.action_id,
      payload.response_source_id || ctx?.source_id, payload.response_target_id || ctx?.target_id || payload.target_user_id, payload.response_kind || (ctx?.kind === 'attack' || ctx?.kind === 'magic_missile' ? ctx.kind : undefined))
    if (prompt) {
      if (payload.target_user_id === sessionStore.myPlayerId) {
        presentMyPrompt(prompt, awaitsPlay)
      } else {
        focusPromptActor(prompt, payload.target_user_id)
        clearPromptGate()
        interruptStore.setPrompt(null)
        interruptStore.setWaiting(payload.target_user_id || '')
      }
      return
    }

    if (payload.target_user_id === sessionStore.myPlayerId) {
      battleFxStore.startActingPlayerFocus(payload.target_user_id, 'skill')
      interruptStore.endSubmit()
      interruptStore.setWaiting('')
    } else {
      clearPromptGate()
      interruptStore.setPrompt(null)
      interruptStore.setWaiting(payload.target_user_id || '')
      battleFxStore.startActingPlayerFocus(payload.target_user_id || '', 'skill')
    }
  }

  function handleNotifyTimeline(payload: TimelineNotifyPayload) {
    if (!acceptMatch(payload.match_id)) return
    payload = { ...payload, events: (payload.events || []).filter(event => {
      if (event.event_id <= 0) return true
      if (seenEvents.has(event.event_id)) return false
      seenEvents.add(event.event_id)
      return true
    }) }
    for (const event of payload.events) {
      if (event.game_result) {
        stageBridge.waitForResponse()
        matchLifecycleStore.authoritativeResult = event.game_result
      }
    }
    const fieldChanges = useBattleRecordStore().receive(payload)
    timelineStore.push(payload)
    if (uiStore.stageOverlayEnabled) {
      stageBridge.onTimeline(payload, fieldChanges)
    }
    const hasStructuredNarrative = battleFxStore.hasStructuredNarrative(payload.events || [])
    if (hasStructuredNarrative) {
      battleFxStore.applyStructuredTimelineNarrative(payload)
    }
    if (payload.is_replay) {
      const message = authoritativeEndMessage()
      if (message) {
        clearPromptGate()
        matchLifecycleStore.setGameEnded(message)
      }
      return
    }
    for (const event of extractGameplayEventsFromTimeline(payload.events || [])) {
      handleGameplayEvent(event, { suppressNarrative: hasStructuredNarrative })
    }
  }

  function handleGameplayEvent(event: GameEvent, options: { suppressNarrative?: boolean; staticRecovery?: boolean } = {}) {
    console.log('Game event:', event)

    switch (event.event_type) {
      case 'log':
        if (event.message) {
          battleReviewStore.addLog(event.message)
        }
        break

      case 'state_update':
        if (event.state) {
          if (!sessionStore.gameStarted) {
            matchLifecycleStore.setGameStarted()
          }
          const prevTurn = snapshotStore.turnNumber
          const prevCurrent = snapshotStore.currentPlayer
          battleFxStore.prepareForFlowUpdate(event.state.combat_stage, event.state.subflow)
          const playableIds = () => {
            const me = snapshotStore.players[sessionStore.myPlayerId]
            return [...(me?.hand || []).map(card => card.id), ...(me?.field || []).filter(field => field.mode === 'Cover' && field.effect === 'ElfBlessing').map(field => field.card.id)]
          }
          const beforeIds = playableIds()
          snapshotStore.animateFormChanges = receivedSnapshot && typeof document !== 'undefined' && !document.hidden
          receivedSnapshot = true
          snapshotStore.updateGameState(event.state)
          interruptStore.reconcileCards(beforeIds, playableIds())
          if (!interruptStore.currentPrompt?.prompt_id) clearPromptGate()
          interruptStore.syncAfterStateUpdate()
          const me = sessionStore.myPlayerId ? event.state.players[sessionStore.myPlayerId] : undefined
          if (me?.camp || me?.role) {
            sessionStore.setSeat(me.camp || sessionStore.myCamp, me.role || sessionStore.myCharRole)
          }
          battleFxStore.syncInitiatorFocusWithState(event.state.combat_stage, event.state.subflow)
          if (uiStore.isGameEnded) {
            matchLifecycleStore.refreshGameEndSnapshot(authoritativeEndMessage() || uiStore.gameEndMessage || '游戏结束')
          }
          // Identified sessions wait for the engine's terminal result. Legacy
          // clients retain the threshold fallback for their older protocol.
          const fallbackEndMsg = authoritativeEndMessage() || (!sessionStore.matchId ? deriveEndMessageFromState(event.state) : '')
          if (fallbackEndMsg && !uiStore.isGameEnded) {
            clearPromptGate()
            matchLifecycleStore.setGameEnded(fallbackEndMsg)
            if (!options.staticRecovery) playEndCueFor(fallbackEndMsg)
            battleReviewStore.addLog(`游戏结束: ${fallbackEndMsg}`)
          }
          if (uiStore.isGameEnded) break
          const nextCurrent = event.state.current_player
          const newTurn = nextCurrent !== prevCurrent || (prevTurn > 0 && snapshotStore.turnNumber > prevTurn)
          const nextActionPlayerStarted =
            !!nextCurrent && newTurn &&
            event.state.turn_stage === 'ActionExecution'
          if (nextActionPlayerStarted) {
            battleFxStore.clearActionNarrative()
          }
          if (nextCurrent && event.state.turn_stage === 'ActionExecution') {
            battleFxStore.beginActionNarrative(nextCurrent)
            battleFxStore.startActingPlayerFocus(nextCurrent, 'turn')
          }
          if (nextCurrent && newTurn) {
            const banner = turnBannerContent(nextCurrent)
            if (banner) {
              const title = nextCurrent === prevCurrent && snapshotStore.turnNumber === prevTurn + 1 ? `${banner.text} · 额外回合` : banner.text
              battleFxStore.showTurnBanner(title, normalizeCamp(snapshotStore.players[nextCurrent]?.camp) || '', {
                subtitle: banner.subtitle,
                roleId: banner.roleId,
                form: snapshotStore.players[nextCurrent]?.form,
                isMine: banner.isMine,
              })
            }
            if (prevCurrent) {
              const prevName = playerNameById(prevCurrent)
              battleReviewStore.addBattleFeed({
                type: 'turn',
                title: `回合结束：${prevName}`,
                actorId: prevCurrent,
                actorName: prevName,
              })
            }
            const currentName = playerNameById(nextCurrent)
            battleReviewStore.addBattleFeed({
              type: 'turn',
              title: `回合开始：${currentName}`,
              actorId: nextCurrent,
              actorName: currentName,
            })
          }
        }
        break

      case 'prompt':
        if (event.prompt) {
          presentMyPrompt(event.prompt)
        }
        break

      case 'waiting':
        clearPromptGate()
        interruptStore.setPrompt(null)
        interruptStore.setWaiting(event.player_id || '')
        battleFxStore.startActingPlayerFocus(event.player_id || '', 'skill')
        break

      case 'error':
        {
          const msg = event.message || '游戏错误'
          interruptStore.showError(msg)
          if (!interruptStore.pendingRequest?.client_request_id) recoverFromRejectedSubmission(interruptStore, msg)
        }
        break

      case 'game_end':
        {
          const message = authoritativeEndMessage() || event.message || '游戏结束'
          const isFirstEndSignal = !uiStore.isGameEnded
          clearPromptGate()
          matchLifecycleStore.setGameEnded(message)
          if (isFirstEndSignal) {
            playEndCueFor(message)
            battleReviewStore.addBattleFeed({
              type: 'system',
              title: message,
            })
          }
          battleReviewStore.addLog(`游戏结束: ${message}`)
        }
        break

      case 'chat':
        battleReviewStore.addLog(`[${event.player_name}] ${event.message}`)
        break

      case 'card_revealed':
        if (event.cards?.length && event.player_id) {
          if (event.action_type === 'magic') {
            battleFxStore.startSkillInitiatorFocus(event.player_id, 'magic')
          }
          if (!event.hidden && !options.suppressNarrative) {
            for (const card of event.cards) {
              battleFxStore.addNarrativeCard(event.player_id, card, event.action_type || 'discard')
            }
          }
        }
        break

      case 'damage_dealt':
        if (event.target_id && event.damage) {
          battleFxStore.addDamageEffect(
            event.target_id,
            event.target_name || event.target_id,
            event.damage,
            event.damage_type || 'Attack',
          )
          if (!options.suppressNarrative) {
            battleFxStore.addNarrativeDamage(
              event.source_id,
              event.target_id,
              event.damage,
              event.damage_type || 'Attack',
            )
          }
          battleFxStore.settleSkillInitiatorFocus(event.source_id)
        }
        break

      case 'action_step':
        if (event.line) {
          if (event.kind === 'summary') {
            battleReviewStore.addActionStep(event.line)
            battleReviewStore.addBattleFeed({
              type: 'system',
              title: event.line,
            })
          }
        }
        break

      case 'combat_cue':
        if (
          event.attacker_id &&
          event.target_id &&
          (event.phase === 'attack' ||
            event.phase === 'defend' ||
            event.phase === 'take' ||
            event.phase === 'counter' ||
            event.phase === 'shield')
        ) {
          if (!options.suppressNarrative) {
            battleFxStore.addCombatCue(event.attacker_id, event.target_id, event.phase)
          }
        }
        break

      case 'draw_cards':
        if (event.player_id && event.draw_count && event.draw_count > 0) {
          const name = event.player_name || playerNameById(event.player_id) || event.player_id
          battleFxStore.addDrawBurst(event.player_id, name, event.draw_count)
        }
        break

      case 'skill_activated':
        if (event.player_id && event.skill_name) {
          const actorName = event.player_name || playerNameById(event.player_id) || event.player_id
          battleFxStore.startSkillInitiatorFocus(event.player_id, 'skill')
          battleFxStore.addSkillAnnouncement(
            event.player_id,
            actorName,
            event.skill_name,
            event.effect_text || '技能效果生效',
          )
          if (!options.suppressNarrative) {
            battleFxStore.addNarrativeSkill(
              event.player_id,
              event.skill_name,
              event.effect_text || '技能效果生效',
              event.target_ids || [],
            )
          }
          battleReviewStore.addBattleFeed({
            type: 'skill',
            title: `${actorName} 发动「${event.skill_name}」`,
            detail: event.effect_text || '技能效果生效',
            actorId: event.player_id,
            actorName,
          })
        }
        break

      case 'special_action':
        if (event.player_id) {
          const actorName = event.player_name || playerNameById(event.player_id) || event.player_id
          battleReviewStore.addBattleFeed({
            type: 'resource',
            title: event.summary || `${actorName} 执行特殊行动`,
            actorId: event.player_id,
            actorName,
          })
        }
        break

      case 'state_delta':
        for (const delta of event.deltas || []) {
          if (delta.type === 'morale') {
            const camp = normalizeCamp(delta.camp)
            if (camp && delta.before !== undefined && delta.after !== undefined) {
              battleReviewStore.recordMoraleChange(camp, delta.before, delta.after, {
                id: 0,
                timestamp: Date.now(),
                source: delta.reason || '状态变化',
                raw: stateDeltaTitle(delta),
                camp,
                loss: (delta.value || 0) < 0 ? Math.abs(delta.value || 0) : undefined,
              })
            }
          }
          battleReviewStore.addBattleFeed({
            type: battleFeedTypeForDelta(delta),
            title: stateDeltaTitle(delta),
            targetId: delta.target_user_id,
            targetName: playerLabel(delta.target_user_id),
          })
        }
        break
    }
  }

  return {
    handleActionResult,
    handleSyncState,
    handleRequireAction,
    handleNotifyTimeline,
    handleGameplayEvent,
  }
}
