import { expect, test } from '@playwright/test'
import { setupTestScenario } from '../../../helpers/realTestSetup'
import { attachRealGameDiagnostics, enterRealGame } from '../../../helpers/realGameObserver'

test.afterEach(async ({ context }, info) => attachRealGameDiagnostics(context, info))

for (const [suffix, damage] of [['fireball', 2], ['thunder_strike', 1], ['wind_blade', 1], ['meteor', 1]] as const) {
  test(suffix + ' highlights its card and requires a target before submitting', async ({ page }, info) => {
    const skillId = 'elementalist_' + suffix
    const scenario = await setupTestScenario({
      human_players: [{ name: '元素师', camp: 'Red', char_role: 'elementalist' }, { name: '目标', camp: 'Blue', char_role: 'sealer' }],
      bot_players: [],
      setup: { first_turn_player: 'human0', bots_paused: true, cheats: [
        { target: 'human0', command: 'discard', args: ['99'] },
        { target: 'human0', command: 'card_exclusive', args: ['elementalist', skillId, '1'] },
        { target: 'human0', command: 'card_magic', args: ['圣光', '1'] },
        { target: 'human1', command: 'discard', args: ['99'] },
      ] },
    })
    const receiverPage = await page.context().newPage()
    const actor = await enterRealGame(page, scenario.room_code, '元素师')
    const receiver = await enterRealGame(receiverPage, scenario.room_code, '目标')
    const ownId = scenario.human_player_ids[0]!
    const targetId = scenario.human_player_ids[1]!
    const initial = actor.player(ownId)!.hand!
    const card = initial[0]!
    const index = initial.findIndex(c => c.id === card.id)
    await page.getByTestId('action-magic').click()
    await page.getByTestId('action-skill').click()
    await page.getByTestId('skill-' + skillId).click()
    const selectedCard = page.getByTestId('hand-card-' + index)
    await expect(selectedCard.locator('xpath=..')).toHaveClass(/hand-fan-slot--available/)
    await expect(page.locator('.hand-choice-label')).toContainText('可选')
    const unavailable = page.locator('.hand-fan-slot--unavailable .card-shell')
    await expect(unavailable).toHaveCount(1)
    await expect(unavailable).toHaveCSS('filter', 'brightness(0.55) saturate(0.5)')
    await expect(selectedCard).toHaveCSS('box-shadow', /14px/)
    await page.screenshot({ path: info.outputPath(suffix + '-highlight.png') })
    await selectedCard.click()
    await page.getByTestId('skill-exclusive-confirm-btn').click()
    await expect(page.getByTestId('skill-target-confirm-btn')).toBeDisabled()
    expect(actor.player(ownId)!.hand!.some(c => c.id === card.id)).toBe(true)
    await page.locator('[data-player-anchor="' + targetId + '"]').click()
    await expect(page.getByTestId('skill-target-confirm-btn')).toBeEnabled()
    await page.screenshot({ path: info.outputPath(suffix + '-target.png') })
    await page.getByTestId('skill-target-confirm-btn').click()
    await expect.poll(() => receiver.player(targetId)?.hand_count).toBe(damage)
    await expect.poll(() => actor.player(ownId)?.hand?.some(c => c.id === card.id)).toBe(false)
    expect(actor.errors).toEqual([])
    expect(receiver.errors).toEqual([])
  })
}
