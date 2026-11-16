import { expect, test } from '@playwright/test'
import { attachRealGameDiagnostics, chooseNumericValue, enterRealGame, playAttack } from '../../../helpers/realGameObserver'
import { setupTestScenario } from '../../../helpers/realTestSetup'

test.afterEach(async ({ context }, info) => attachRealGameDiagnostics(context, info))

for (const defense of ['圣光抵挡', '治疗抵御'] as const) {
  test(`the target portrait shows the real attack verdict after ${defense}`, async ({ page }, info) => {
    const light = defense === '圣光抵挡'
    const scenario = await setupTestScenario({
      human_players: [
        { name: '判定进攻方', camp: 'Red', char_role: 'sealer' },
        { name: '判定防守方', camp: 'Blue', char_role: 'archer' },
      ], bot_players: [],
      setup: { first_turn_player: 'human0', bots_paused: true, cheats: [
        { target: 'human0', command: 'discard', args: ['99'] },
        { target: 'human1', command: 'discard', args: ['99'] },
        { target: 'human0', command: 'card_element', args: ['fire', '1'] },
        ...(light ? [{ target: 'human1', command: 'card_magic', args: ['圣光', '1'] }]
          : [{ target: 'human1', command: 'set', args: ['heal', '2'] }]),
        { target: 'human1', command: 'card_element', args: ['water', '1'] },
      ] },
    })
    const target = scenario.human_player_ids[1]!
    const defender = await page.context().newPage()
    const state = await enterRealGame(page, scenario.room_code, '判定进攻方')
    await enterRealGame(defender, scenario.room_code, '判定防守方')
    await playAttack(page, 0, target)
    if (light) {
      await expect(defender.getByTestId('hand-card-0')).toHaveClass(/selectable/)
      await defender.getByTestId('hand-card-0').click()
      await expect(defender.getByTestId('hand-card-0')).toHaveClass(/selected/)
      await defender.getByTestId('response-defend').click()
      await expect.poll(() => state.player(target)?.hand_count).toBe(1)
    } else {
      await defender.getByTestId('response-take').click()
      await chooseNumericValue(defender, 2)
    }
    const stamp = page.locator(`[data-duel-card="target"][data-stage-portrait="${target}"]`).getByTestId('combat-verdict')
    await expect(stamp).toContainText(light ? '未命中' : '命中', { timeout: 20_000 })
    await expect(stamp).toContainText(light ? '圣光抵挡' : '2 − 治疗 2 = 0 伤害')
    await expect(stamp).toHaveAttribute('data-outcome', light ? 'miss' : 'hit')
    await page.screenshot({ path: info.outputPath(light ? 'holy-light-miss.png' : 'resisted-hit.png') })
    expect(state.errors).toEqual([])
  })
}
