import { expect, test } from '@playwright/test'
import { setupTestScenario } from '../../helpers/realTestSetup'
import { attachRealGameDiagnostics, chooseNumericValue, enterRealGame } from '../../helpers/realGameObserver'

test.afterEach(async ({ context }, info) => attachRealGameDiagnostics(context, info))

const PLAGUE_DEATH_TOUCH_SKILL_ID = 'plague_death_touch'

test('plague mage death touch: full skill flow against real engine', async ({ page }) => {
  const scenario = await setupTestScenario({
    human_player: { name: 'E2E Plague', camp: 'Red', char_role: 'plague_mage' },
    bot_players: [{ name: 'Bot Hero', camp: 'Blue', char_role: 'hero' }],
    setup: {
      first_turn_player: 'human',
      bots_paused: true,
      cheats: [
        { target: 'human', command: 'set', args: ['heal', '4'] },
        { target: 'human', command: 'discard', args: ['99'] },
        { target: 'human', command: 'card_element', args: ['fire', '4'] },
      ],
    },
  })

  const observer = await enterRealGame(page, scenario.room_code, 'E2E Plague')
  const targetId = scenario.bot_player_ids[0]!

  await page.getByTestId('action-magic').click()
  await page.getByTestId('action-skill').click()
  await page.getByTestId(`skill-${PLAGUE_DEATH_TOUCH_SKILL_ID}`).click()
  // Initial target selection is a local draft, committed before paying X/Y.
  await page.locator(`[data-player-anchor="${targetId}"]`).click()
  // Watch from before declaration through payment. The server owns both the
  // public skill declaration and the target, so no hand card is played here.
  const projectedSkill = page.waitForFunction(({ skillId, target }) => {
    const cue = document.querySelector<HTMLElement>(`[data-skill-id="${skillId}"][data-target="${target}"]`)
    const portrait = cue?.querySelector<HTMLImageElement>('img')
    return !!portrait?.naturalWidth && portrait.currentSrc.endsWith('/characters/art/plague_mage.webp') &&
      !!cue?.querySelector('.tabletop-fx__trail')
  }, { skillId: PLAGUE_DEATH_TOUCH_SKILL_ID, target: targetId }, { timeout: 15_000 })
  // Register a rejection handler now in case a different UI assertion fails first.
  const wasProjected = projectedSkill.then(() => true, () => false)
  await page.getByTestId('skill-target-confirm-btn').click()

  // X value prompt: choose X=2.
  await expect(page.getByTestId('numeric-option-2')).toBeVisible({ timeout: 5_000 })
  await chooseNumericValue(page, 2)

  // Card selection prompt: pick 2 fire cards.
  await expect.poll(() => observer.required?.prompt?.choice_type).toBe('plague_death_touch_cards')
  for (const index of [0, 1]) {
    const card = page.getByTestId(`hand-card-${index}`)
    await expect(card).toHaveClass(/selectable/)
    await card.click()
    await expect(card).toHaveAttribute('aria-pressed', 'true')
  }
  await page.getByTestId('prompt-confirm-btn').click()

  // The selected cards determine the element; the initial target is retained.
  await expect.poll(() => observer.player(scenario.human_player_id)?.heal).toBe(2)
  await expect.poll(() => observer.player(scenario.bot_player_ids[0]!)?.hand_count).toBe(5)
  expect(await wasProjected, 'the caster portrait and targeted spell must appear on the table').toBe(true)
  expect(observer.errors).toEqual([])

  // Verify no errors and board still visible.
  await expect(page.getByText('连接错误')).toHaveCount(0)
  await expect(page.getByTestId('game-board')).toBeVisible()
})
