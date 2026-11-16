import { expect, test } from '@playwright/test'
import { setupTestScenario } from '../../../helpers/realTestSetup'
import { attachRealGameDiagnostics, chooseSpecialAction, enterRealGame } from '../../../helpers/realGameObserver'

test.afterEach(async ({ context }, info) => attachRealGameDiagnostics(context, info))

test('magic bow charge: hand <= 4 should show draw X prompt', async ({ page }) => {
  const scenario = await setupTestScenario({
    human_players: [{ name: 'E2E MagicBow', camp: 'Red', char_role: 'magic_bow' }, { name: 'E2E Charge Prelude', camp: 'Blue', char_role: 'archer' }],
    bot_players: [],
    setup: {
      first_turn_player: 'human1',
      bots_paused: true,
      cheats: [
        // Set 1 crystal (required for 充能 skill cost)
        { target: 'human', command: 'set', args: ['crystal', '1'] },
        // Discard all starting cards first
        { target: 'human', command: 'discard', args: ['99'] },
        // Add 4 fire cards (hand size = 4, so no discard prompt should appear)
        { target: 'human', command: 'card_element', args: ['fire', '4'] },
        { target: 'human1', command: 'discard', args: ['99'] },
        { target: 'human1', command: 'card_element', args: ['water', '1'] },
      ],
    },
  })

  // Connect to the room
  await enterRealGame(page, scenario.room_code, 'E2E MagicBow')
  const otherPage = await page.context().newPage()
  await enterRealGame(otherPage, scenario.room_code, 'E2E Charge Prelude')
  await chooseSpecialAction(otherPage, '购买')

  // The real engine has entered mb_charge's startup continuation.
  // Startup skills are not offered in the ordinary action-skill menu.
  await expect(page.getByTestId('skill-choice-docked')).toBeVisible()
  await page.getByTestId('decision-confirm-btn').click()

  // Verify the draw X prompt is displayed (not blocked by any error)
  // This is the key fix: prompt should appear immediately after skill activation
  await expect(page.getByTestId('numeric-option-0')).toBeVisible({ timeout: 5_000 })

  // Check that the prompt contains the expected message
  const promptText = await page.getByRole('dialog').textContent()
  expect(promptText).toContain('摸牌数量')

  // No connection errors should appear
  await expect(page.getByText('连接错误')).toHaveCount(0)
})
