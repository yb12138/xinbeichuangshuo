import { fireEvent, render } from '@testing-library/vue'
import { createPinia, setActivePinia } from 'pinia'
import { nextTick } from 'vue'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import ActionCommitControls from '../ActionCommitControls.vue'
import { useInterruptStore } from '../../stores/interrupt.store'
import { useSessionStore } from '../../stores/session.store'
import { useSnapshotStore } from '../../stores/snapshot.store'
import type { Card, PlayerView } from '../../types/game'

const actions = vi.hoisted(() => ({ submitAttack: vi.fn(), submitMagic: vi.fn() }))
vi.mock('../../composables/useSubmitAction', () => ({ useSubmitAction: () => actions }))

const attack: Card = { id: 'fire-uuid', name: '火焰斩', type: 'Attack', element: 'Fire', damage: 2 } as Card
const missile: Card = { id: 'missile-uuid', name: '魔弹', type: 'Magic', element: 'Water' } as Card

function player(id: string, camp: 'Red' | 'Blue', hand: Card[] = []): PlayerView {
  return {
    id, name: id === 'p1' ? '我' : '敌人', camp, role: id === 'p1' ? 'sealer' : 'archer',
    hand, hand_count: hand.length, max_hand: 6, field: [], exclusive_cards: [], exclusive_card_count: 0,
    heal: 0, max_heal: 2, gem: 0, crystal: 0, is_active: id === 'p1', buffs: [], tokens: {}, indicators: {},
  } as PlayerView
}

describe('ActionCommitControls with authoritative selection state', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
    vi.clearAllMocks()
    useSessionStore().setRoomInfo('ROOM', 'p1', 'Red', 'sealer')
    useSessionStore().matchId = 'M'
    const snapshot = useSnapshotStore()
    snapshot.currentPlayer = 'p1'
    snapshot.turnStage = 'ActionExecution'
    snapshot.players = { p1: player('p1', 'Red', [attack, missile]), p2: player('p2', 'Blue') }
    useInterruptStore().setPrompt({
      prompt_id: 'hub-1', match_id: 'M', type: 'confirm', choice_type: 'action_hub', player_id: 'p1',
      message: '请选择行动', min: 1, max: 1,
      options: [{ id: 'attack', label: '攻击', button_label: '攻击' }, { id: 'magic', label: '法术', button_label: '法术' }],
      presentation: { kind: 'action_hub', numeric_base: 0 },
    })
  })

  function selectAttack() {
    const interrupt = useInterruptStore()
    interrupt.setActionMode('attack')
    interrupt.setSelectedHandIndexForAction(0)
    return interrupt
  }

  it('requires the card, then a legal target, then explicit confirmation before submitting', async () => {
    const { queryByTestId, getByTestId, getByText } = render(ActionCommitControls)
    expect(queryByTestId('action-commit')).toBeNull()
    const interrupt = selectAttack()
    await nextTick()
    expect(getByTestId('action-commit-confirm')).toBeDisabled()
    expect(getByText(/火焰斩 → 选择合法目标/)).toBeTruthy()
    expect(actions.submitAttack).not.toHaveBeenCalled()

    interrupt.setSelectedActionTarget('p2')
    await nextTick()
    expect(getByTestId('action-commit-confirm')).toBeEnabled()
    expect(actions.submitAttack).not.toHaveBeenCalled()
    await fireEvent.click(getByTestId('action-commit-confirm'))
    expect(actions.submitAttack).toHaveBeenCalledExactlyOnceWith('p2', 'fire-uuid')
    expect(actions.submitMagic).not.toHaveBeenCalled()
  })

  it('confirms a magic missile without permitting a freely selected destination', async () => {
    const interrupt = useInterruptStore()
    interrupt.setActionMode('magic')
    interrupt.setMagicSubChoice('card')
    interrupt.setSelectedHandIndexForAction(1)
    // An old target from a different action cannot override the missile direction rules.
    interrupt.setSelectedActionTarget('p2')
    const { getByTestId, getByText } = render(ActionCommitControls)
    expect(getByText(/魔弹 → 按方向确定目标/)).toBeTruthy()
    expect(getByTestId('action-commit-confirm')).toBeEnabled()
    expect(actions.submitMagic).not.toHaveBeenCalled()
    await fireEvent.click(getByTestId('action-commit-confirm'))
    expect(actions.submitMagic).toHaveBeenCalledExactlyOnceWith(undefined, 'missile-uuid')
    expect(actions.submitAttack).not.toHaveBeenCalled()
  })

  it.each(['removed', 'no_longer_targetable'] as const)('blocks a selected target invalidated by a new snapshot: %s', async reason => {
    const interrupt = selectAttack()
    interrupt.setSelectedActionTarget('p2')
    const { getByTestId } = render(ActionCommitControls)
    expect(getByTestId('action-commit-confirm')).toBeEnabled()
    const snapshot = useSnapshotStore()
    if (reason === 'removed') snapshot.players = { p1: snapshot.players.p1! }
    else snapshot.players.p2!.not_attack_targetable = true
    await nextTick()
    expect(getByTestId('action-commit-confirm')).toBeDisabled()
    await fireEvent.click(getByTestId('action-commit-confirm'))
    expect(actions.submitAttack).not.toHaveBeenCalled()
  })

  it.each(['submitting', 'pending_request', 'presentation_gate'] as const)('cannot confirm while blocked by %s', async reason => {
    const interrupt = selectAttack()
    interrupt.setSelectedActionTarget('p2')
    const { getByTestId } = render(ActionCommitControls)
    if (reason === 'submitting') interrupt.isSubmitting = true
    if (reason === 'pending_request') interrupt.pendingRequest = { action_type: 'Attack', card_id: attack.id }
    if (reason === 'presentation_gate') interrupt.setPromptGated(true)
    await nextTick()
    expect(getByTestId('action-commit-confirm')).toBeDisabled()
    await fireEvent.click(getByTestId('action-commit-confirm'))
    expect(actions.submitAttack).not.toHaveBeenCalled()
    expect(actions.submitMagic).not.toHaveBeenCalled()
  })

  it('cancels a local selection without sending a server action', async () => {
    const interrupt = selectAttack()
    interrupt.setSelectedActionTarget('p2')
    const { getByRole, queryByTestId } = render(ActionCommitControls)
    await fireEvent.click(getByRole('button', { name: '取消' }))
    expect(interrupt.actionMode).toBe('none')
    expect(interrupt.selectedHandIndexForAction).toBeNull()
    expect(interrupt.selectedActionTarget).toBe('')
    expect(queryByTestId('action-commit')).toBeNull()
    expect(actions.submitAttack).not.toHaveBeenCalled()
    expect(actions.submitMagic).not.toHaveBeenCalled()
  })
})
