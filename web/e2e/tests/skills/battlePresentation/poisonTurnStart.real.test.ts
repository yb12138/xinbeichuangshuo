import { expect, test } from '@playwright/test'
import { setupTestScenario } from '../../../helpers/realTestSetup'
import { attachRealGameDiagnostics, chooseNumericValue, enterRealGame } from '../../../helpers/realGameObserver'

test.afterEach(async ({ context }, info) => attachRealGameDiagnostics(context, info))

for (const [healUsed, capped] of [
  [0, false],
  [1, false],
  [0, true],
] as const)
  test(`poison triggers on its owners turn and settles ${healUsed} healing before drawing${capped ? ' with full judgment' : ''}`, async ({
    page,
  }, info) => {
    const scenario = await setupTestScenario({
      human_players: [
        { name: '施毒者', camp: 'Red', char_role: 'archer' },
        { name: '中毒者', camp: 'Blue', char_role: capped ? 'arbiter' : 'sealer' },
      ],
      bot_players: [],
      setup: {
        first_turn_player: 'human0',
        bots_paused: true,
        cheats: [
          { target: 'human0', command: 'discard', args: ['99'] },
          { target: 'human0', command: 'card_magic', args: ['中毒', '1'] },
          { target: 'human1', command: 'discard', args: ['99'] },
          { target: 'human1', command: 'card_element', args: ['water', '1'] },
          { target: 'human1', command: 'set', args: ['heal', '1'] },
          ...(capped ? [{ target: 'human1', command: 'token', args: ['judgment', '4'] }] : []),
        ],
      },
    })
    const defender = await page.context().newPage()
    const actor = await enterRealGame(page, scenario.room_code, '施毒者')
    const victim = await enterRealGame(defender, scenario.room_code, '中毒者')
    const target = scenario.human_player_ids[1]!
    expect(victim.player(target)?.hand_count).toBe(1)
    await page.getByTestId('action-magic').click()
    await page.getByTestId('action-magic-card').click()
    await page.getByTestId('hand-card-0').click()
    await page.locator(`[data-player-anchor="${target}"]`).click()
    await page.getByTestId('action-commit-confirm').click()
    await expect.poll(() => victim.state?.turn_player_id).toBe(target)
    expect(victim.player(target)?.hand_count).toBe(1)
    expect(victim.player(target)?.field?.some((card) => card.effect === 'Poison') ?? false).toBe(false)
    const cue = page.getByTestId('field-stage')
    await expect(cue).toBeVisible({ timeout: 15000 })
    await expect(cue).toContainText('基础法术伤害 1')
    await expect(cue.getByRole('button', { name: '查看中毒的公开牌面' })).toContainText('中毒')
    await page.screenshot({ path: info.outputPath('poison-turn-start.png') })
    await expect(defender.getByTestId('numeric-option-0')).toBeVisible({ timeout: 15000 })
    const held = await cue.elementHandle()
    await expect.poll(() => held!.evaluate((el) => el.isConnected), { intervals: [250] }).toBe(true)
    await defender.waitForTimeout(1900)
    expect(await held!.evaluate((el) => el.isConnected)).toBe(true)
    await expect(cue).not.toContainText(/受到 \d 点|摸 \d 张牌/)
    if (healUsed === 1) {
      await defender.reload()
      await expect(defender.getByTestId('field-stage')).toBeVisible()
      await expect(defender.getByTestId('field-stage')).not.toContainText(/受到 \d 点|摸 \d 张牌/)
    }
    await chooseNumericValue(defender, healUsed)
    await expect.poll(() => victim.player(target)?.hand_count).toBe(2 - healUsed)
    const shelf = page.getByTestId('completed-scene')
    await expect(shelf).toContainText(healUsed ? '治疗抵御至 0 点伤害' : '受到 1 点法术伤害，摸 1 张牌')
    await expect(shelf.locator('.scene-backs')).toHaveCount(1 - healUsed)
    if (capped) {
      expect(victim.player(target)?.tokens?.judgment).toBe(4)
      await page.getByRole('button', { name: '回合记录' }).click()
      const row = page.getByRole('dialog', { name: '回合记录' }).locator('main .scene-frame')
      await expect(row).toHaveCount(1)
      await expect(row).toContainText('中毒已移除')
      await expect(row).not.toContainText('审判 +1')
    }
    expect(actor.errors).toEqual([])
    expect(victim.errors).toEqual([])
  })
