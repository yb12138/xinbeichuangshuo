import { expect, test } from '@playwright/test'
import { attachRealGameDiagnostics, enterRealGame, playAttack } from '../../../helpers/realGameObserver'
import { setupTestScenario } from '../../../helpers/realTestSetup'

test.afterEach(async ({ context }, info) => attachRealGameDiagnostics(context, info))

test('神圣追击 waits for the on-table 冰霜祷言 before offering its decision', async ({ page, context }) => {
  test.setTimeout(90_000)
  const room = await setupTestScenario({
    human_players: [
      { name: '追击方', camp: 'Blue', char_role: 'valkyrie' },
      { name: '祷言方', camp: 'Red', char_role: 'saintess' },
    ],
    bot_players: [],
    setup: { first_turn_player: 'human0', bots_paused: true, cheats: [
      { target: 'human0', command: 'discard', args: ['99'] },
      { target: 'human0', command: 'card_element', args: ['Fire', '1'] },
      { target: 'human1', command: 'discard', args: ['99'] },
      { target: 'human1', command: 'card_magic', args: ['圣光', '1'] },
    ] },
  })
  const [attacker, defender] = room.human_player_ids as [string, string]
  const saint = await context.newPage()
  // The deciding player reads the chain more slowly than the other seat.
  await page.addInitScript(() => localStorage.setItem('starcup.presentation.settings', JSON.stringify({ speed: 0.75 })))
  const game = await enterRealGame(page, room.room_code, '追击方')
  await enterRealGame(saint, room.room_code, '祷言方')
  await playAttack(page, 0, defender)
  await expect(saint.getByTestId('response-defend')).toBeVisible({ timeout: 15_000 })
  await saint.getByTestId('hand-card-0').click()
  await saint.getByTestId('response-defend').click()
  await expect(saint.getByTestId('decision-dock-title')).toHaveText('冰霜祷言', { timeout: 30_000 })
  await saint.locator(`[data-player-anchor="${attacker}"]`).click()
  const confirm = saint.getByTestId('prompt-confirm-btn')
  if (await confirm.isVisible()) await confirm.click()

  await expect.poll(() => game.required?.prompt?.options.some(option => option.id === 'valkyrie_divine_pursuit'),
    { timeout: 10_000 }).toBe(true)
  const pursuit = page.getByTestId('decision-dock-title').filter({ hasText: '神圣追击' })
  const prayer = page.getByTestId('tabletop-play-fx').filter({ hasText: '冰霜祷言' })
  await expect(prayer).toBeVisible({ timeout: 30_000 })
  await expect(pursuit).toHaveCount(0)
  // The old two-second deadline fired inside this stationary reading interval.
  await page.waitForFunction(() => !![...document.querySelectorAll('[data-testid="tabletop-play-fx"][data-hold="effect"]')]
    .find(cue => cue.textContent?.includes('冰霜祷言')), undefined, { timeout: 20_000 })
  await expect(pursuit).toHaveCount(0)
  await expect(pursuit).toBeVisible({ timeout: 30_000 })
  await expect(prayer).toHaveCount(0)
  await expect(page.getByTestId('decision-dock-wait')).toHaveCount(0)
  expect(game.player(attacker)?.heal).toBe(1)
  await page.getByRole('button', { name: '不发动响应技能' }).click()
  await expect.poll(() => game.state?.turn_player_id).toBe(defender)
  expect(game.player(attacker)?.heal).toBe(1)
  expect(game.errors).toEqual([])
})
