import type { PlayerAction } from '../types/game'
import { useBattleFxStore } from '../stores/battlefx.store'
import { useBattleReviewStore } from '../stores/battleReview.store'
import { useInterruptStore } from '../stores/interrupt.store'
import { useSnapshotStore } from '../stores/snapshot.store'
import { useSessionStore } from '../stores/session.store'
import { buildClientActionRequest } from './actionRequestAdapter'
import type { RoomActionRequest, RoomActionType, WsOutboundMessage } from './protocol'

export interface WsCommandClientDeps {
  interruptStore: ReturnType<typeof useInterruptStore>
  sessionStore: ReturnType<typeof useSessionStore>
  battleFxStore: ReturnType<typeof useBattleFxStore>
  battleReviewStore: ReturnType<typeof useBattleReviewStore>
  isTransportOpen: () => boolean
  sendEnvelope: (msg: WsOutboundMessage) => void
  safeStringify: (data: unknown) => string
}

export function createWsCommandClient(deps: WsCommandClientDeps) {
  const {
    interruptStore,
    sessionStore,
    battleFxStore,
    battleReviewStore,
    isTransportOpen,
    sendEnvelope,
    safeStringify,
  } = deps

  function sendAction(action: PlayerAction) {
    if (!isTransportOpen()) {
      // 没发出去：恢复提交前的选择，别让界面停在"提交中"
      interruptStore.restoreSubmission()
      interruptStore.showError('未连接到服务器')
      return
    }

    if (sessionStore.matchId && ['Attack','Magic','Buy','Synthesize','Extract'].includes(action.type)) {
      const state = useSnapshotStore()
      const prompt = interruptStore.currentPrompt
      if (state.currentPlayer !== sessionStore.myPlayerId || state.turnStage !== 'ActionExecution' || state.combatStage || state.subflow || prompt?.presentation?.kind !== 'action_hub' || prompt.player_id !== sessionStore.myPlayerId) {
        interruptStore.restoreSubmission()
        interruptStore.showError('当前不在你的行动选择阶段，请等待当前提示')
        return
      }
    }
    if (interruptStore.pendingRequest) return
    if (!interruptStore.isSubmitting && !interruptStore.beginSubmit()) return
    const payload = buildClientActionRequest(action)
    if (sessionStore.matchId) {
      payload.match_id = sessionStore.matchId
      payload.prompt_id = interruptStore.currentPrompt?.prompt_id
      payload.client_request_id = globalThis.crypto?.randomUUID?.() || `request-${Date.now()}-${Math.random().toString(36).slice(2)}`
      interruptStore.pendingRequest = structuredClone(payload)
    }
    const msg: WsOutboundMessage = {
      Cmd: 'SubmitAction',
      Data: payload,
    }

    if (action.type === 'Skill' && action.player_id) {
      battleFxStore.startSkillInitiatorFocus(action.player_id, 'skill')
    }
    if (action.type === 'Magic' && action.player_id) {
      battleFxStore.startSkillInitiatorFocus(action.player_id, 'magic')
    }

    battleReviewStore.addLog(`[WS][TX] SubmitAction: ${safeStringify(payload)}`)
    try { sendEnvelope(msg) } catch {
      interruptStore.restoreSubmission()
      interruptStore.showError('发送失败，请检查连接后重试')
    }
  }

  function retryPendingAction() {
    const payload = interruptStore.pendingRequest
    if (!payload || interruptStore.isSubmitting) return false
    if (!isTransportOpen()) {
      interruptStore.showError('未连接到服务器，连接恢复后可重试同一操作', 0)
      return false
    }
    if (payload.match_id !== sessionStore.matchId) {
      interruptStore.endSubmit()
      return false
    }
    interruptStore.resumeSubmission()
    try {
      sendEnvelope({ Cmd: 'SubmitAction', Data: payload })
      return true
    } catch {
      // The original request may already have executed. Preserve its identity
      // and draft until a receipt or a new authoritative prompt resolves it.
      interruptStore.markSubmissionUncertain('重试发送失败，连接恢复后可安全重试同一操作。')
      return false
    }
  }

  function sendRoomEnvelope(payload: RoomActionRequest) {
    if (!isTransportOpen()) {
      interruptStore.showError('未连接到服务器')
      return
    }

    const msg: WsOutboundMessage = {
      Cmd: 'RoomAction',
      Data: payload,
    }

    battleReviewStore.addLog(`[WS][TX] RoomAction: ${safeStringify(payload)}`)
    sendEnvelope(msg)
  }

  function sendRoomAction(action: RoomActionType, data?: Omit<RoomActionRequest, 'action'>) {
    sendRoomEnvelope({
      action,
      ...(data || {}),
    })
  }

  function changeCamp(camp: string, targetId?: string) {
    sendRoomAction('change_camp', { camp, ...(targetId ? { target_id: targetId } : {}) })
  }

  function changeRole(charRole: string, targetId?: string) {
    sendRoomAction('change_role', { char_role: charRole, ...(targetId ? { target_id: targetId } : {}) })
  }

  function addBot(botName?: string) {
    sendRoomAction('add_bot', botName ? { bot_name: botName } : undefined)
  }

  function removeBot(targetId: string) {
    sendRoomAction('remove_bot', { target_id: targetId })
  }

  function takeoverPlayer(targetId: string) {
    sendRoomAction('takeover_player', { target_id: targetId })
  }

  function quickStart(charRole: string) {
    sendRoomAction('quick_start', { char_role: charRole })
  }

  function readyForGame() {
    sendRoomAction('ready')
  }

  function startRoom() {
    sendRoomAction('start')
  }

  function dissolveRoom() {
    sendRoomAction('dissolve_room')
  }

  function sendChat(message: string) {
    if (!isTransportOpen()) {
      return
    }

    const msg: WsOutboundMessage = {
      Cmd: 'ChatMessage',
      Data: { message },
    }

    battleReviewStore.addLog(`[WS][TX] ChatMessage: ${safeStringify(msg.Data)}`)
    sendEnvelope(msg)
  }

  function attack(targetId: string, cardID: string) {
    const action: PlayerAction = {
      player_id: sessionStore.myPlayerId,
      type: 'Attack',
      target_id: targetId,
      card_id: cardID,
    }
    sendAction(action)
  }

  function magic(targetId: string | undefined, cardID: string) {
    const action: PlayerAction = {
      player_id: sessionStore.myPlayerId,
      type: 'Magic',
      card_id: cardID,
    }
    if (targetId) action.target_id = targetId
    sendAction(action)
  }

  function useSkill(skillId: string, targetIds: string[] = [], selections?: number[]) {
    const action: PlayerAction = {
      player_id: sessionStore.myPlayerId,
      type: 'Skill',
      skill_id: skillId,
    }
    if (targetIds.length > 0) action.target_ids = targetIds
    if (selections && selections.length > 0) action.selections = selections
    sendAction(action)
  }

  function pass() {
    sendAction({
      player_id: sessionStore.myPlayerId,
      type: 'Pass',
    })
  }

  function confirm() {
    sendAction({
      player_id: sessionStore.myPlayerId,
      type: 'Confirm',
    })
  }

  function cancel() {
    sendAction({
      player_id: sessionStore.myPlayerId,
      type: 'Cancel',
    })
  }

  function select(selections: number[]) {
    sendAction({
      player_id: sessionStore.myPlayerId,
      type: 'Select',
      selections,
    })
  }

  function respond(action: string, cardID?: string, targetId?: string) {
    const payload: PlayerAction = {
      player_id: sessionStore.myPlayerId,
      type: 'Respond',
      extra_args: [action],
    }
    if (cardID) payload.card_id = cardID
    if (targetId) payload.target_id = targetId
    sendAction(payload)
  }

  function buy() {
    sendAction({
      player_id: sessionStore.myPlayerId,
      type: 'Buy',
    })
  }

  function extract() {
    sendAction({
      player_id: sessionStore.myPlayerId,
      type: 'Extract',
    })
  }

  function cheatSkill(playerId: string, roleId: string, skillId: string) {
    const pid = playerId || sessionStore.myPlayerId
    const args = roleId ? [pid, roleId, skillId] : [pid, skillId]
    sendAction({
      player_id: sessionStore.myPlayerId,
      type: 'Cheat',
      target_id: 'skill',
      extra_args: args,
    })
  }

  function cheatToken(playerId: string, tokenKey: string, value: number) {
    const pid = playerId || sessionStore.myPlayerId
    sendAction({
      player_id: sessionStore.myPlayerId,
      type: 'Cheat',
      target_id: 'token',
      extra_args: [pid, tokenKey, String(value)],
    })
  }

  function cheatSet(playerId: string, field: string, value: number) {
    const pid = playerId || sessionStore.myPlayerId
    sendAction({
      player_id: sessionStore.myPlayerId,
      type: 'Cheat',
      target_id: 'set',
      extra_args: [pid, field, String(value)],
    })
  }

  function cheatEffect(playerId: string, effect: string, count: number) {
    const pid = playerId || sessionStore.myPlayerId
    sendAction({
      player_id: sessionStore.myPlayerId,
      type: 'Cheat',
      target_id: 'effect',
      extra_args: [pid, effect, String(count)],
    })
  }

  function cheatGiveExclusive(playerId: string, roleId: string, skillId: string, count: number) {
    const pid = playerId || sessionStore.myPlayerId
    sendAction({
      player_id: sessionStore.myPlayerId,
      type: 'Cheat',
      target_id: 'card_exclusive',
      extra_args: [pid, roleId, skillId, String(count)],
    })
  }

  function cheatGiveByElement(playerId: string, element: string, count: number) {
    const pid = playerId || sessionStore.myPlayerId
    sendAction({
      player_id: sessionStore.myPlayerId,
      type: 'Cheat',
      target_id: 'card_element',
      extra_args: [pid, element, String(count)],
    })
  }

  function cheatGiveByFaction(playerId: string, faction: string, count: number) {
    const pid = playerId || sessionStore.myPlayerId
    sendAction({
      player_id: sessionStore.myPlayerId,
      type: 'Cheat',
      target_id: 'card_faction',
      extra_args: [pid, faction, String(count)],
    })
  }

  function cheatGiveMagicByName(playerId: string, cardName: string, count: number) {
    const pid = playerId || sessionStore.myPlayerId
    sendAction({
      player_id: sessionStore.myPlayerId,
      type: 'Cheat',
      target_id: 'card_magic',
      extra_args: [pid, cardName, String(count)],
    })
  }

  function cheatDiscard(playerId: string, count: number) {
    const pid = playerId || sessionStore.myPlayerId
    sendAction({
      player_id: sessionStore.myPlayerId,
      type: 'Cheat',
      target_id: 'discard',
      extra_args: [pid, String(count)],
    })
  }

  return {
    sendAction,
    retryPendingAction,
    changeCamp,
    changeRole,
    addBot,
    removeBot,
    takeoverPlayer,
    startRoom,
    quickStart,
    continueTutorial: (promptId: string) => sendRoomAction('tutorial_continue', {match_id: sessionStore.matchId, prompt_id: promptId}),
    startTutorial: () => sendRoomAction('tutorial', { lesson: 'basic' }),
    readyForGame,
    dissolveRoom,
    sendChat,
    attack,
    magic,
    useSkill,
    pass,
    confirm,
    cancel,
    select,
    respond,
    buy,
    extract,
    cheatSkill,
    cheatToken,
    cheatSet,
    cheatEffect,
    cheatGiveExclusive,
    cheatGiveByElement,
    cheatGiveByFaction,
    cheatGiveMagicByName,
    cheatDiscard,
  }
}
