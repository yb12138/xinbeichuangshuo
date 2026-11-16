import { test, expect } from '@playwright/test'
import { setupTestScenario } from '../../../helpers/realTestSetup'
import { attachRealGameDiagnostics, enterRealGame } from '../../../helpers/realGameObserver'

test.afterEach(async ({ context }, info) => attachRealGameDiagnostics(context, info))

test('cannot-act publicly shows the discarded hand, then redraws without a morale loss', async ({ page, context }, info) => {
  const room = await setupTestScenario({
    human_players: [
      { name: '魔剑士', camp: 'Red', char_role: 'magic_swordsman' },
      { name: '神箭手', camp: 'Blue', char_role: 'archer' },
    ], bot_players: [], setup: { first_turn_player: 'human0', bots_paused: true, cheats: [
      { target: 'human0', command: 'discard', args: ['99'] },
      { target: 'human0', command: 'card_magic', args: ['圣光', '3'] },
    ] },
  })
  const observerPage = await context.newPage()
  const [active, observer] = await Promise.all([enterRealGame(page, room.room_code, '魔剑士'), enterRealGame(observerPage, room.room_code, '神箭手')])
  const actor = active.state!.players.find(player => player.role === 'magic_swordsman')!.id
  const oldCard = active.player(actor)!.hand![0]!
  const morale = active.state!.morale_red
  await page.getByTestId('action-cannot-act').click()
  const reveal = observerPage.getByTestId('tabletop-discard').filter({ hasText: '无法行动' })
  await expect(reveal).toBeVisible({ timeout: 12_000 })
  await expect(reveal).toContainText('明弃 3 张')
  await expect(reveal.getByTestId('discard-public-card')).toHaveCount(3)
  await expect(reveal).toContainText('圣光')
  await observerPage.waitForFunction(() => {
    const batch = document.querySelector('[data-testid=tabletop-discard]')
    return batch && getComputedStyle(batch).opacity === '1' && [...batch.querySelectorAll('[data-testid=discard-card]')].length === 3 &&
      [...batch.querySelectorAll('[data-testid=discard-card]')].every(card => getComputedStyle(card).opacity === '1')
  })
  await observerPage.screenshot({path:info.outputPath('public-discard-three.png')})
  await expect.poll(() => active.required?.prompt?.presentation?.kind).toBe('action_hub')
  await expect.poll(() => active.player(actor)?.hand?.[0]?.id).not.toBe(oldCard.id)
  expect(observer.player(actor)?.hand || []).toHaveLength(0)
  expect(active.player(actor)?.hand_count).toBe(3)
  expect(active.state?.morale_red).toBe(morale)
})
