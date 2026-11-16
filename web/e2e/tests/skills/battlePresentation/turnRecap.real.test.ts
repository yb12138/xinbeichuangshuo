import { expect, test } from '@playwright/test'
import { setupTestScenario } from '../../../helpers/realTestSetup'
import { enterRealGame } from '../../../helpers/realGameObserver'

for (const compact of [false, true])
  test(
    'read the previous turn after poison resolves on the arbiter · ' + (compact ? 'compact' : 'desktop'),
    async ({ page, context }, info) => {
      const room = await setupTestScenario({
        human_players: [
          { name: '神官', camp: 'Red', char_role: 'priest' },
          { name: '仲裁者', camp: 'Blue', char_role: 'arbiter' },
        ],
        bot_players: [],
        setup: {
          bots_paused: true,
          first_turn_player: 'human0',
          cheats: [
            { target: 'human0', command: 'discard', args: ['99'] },
            { target: 'human0', command: 'card_magic', args: ['中毒', '1'] },
          ],
        },
      })
      const victim = await context.newPage()
      if (compact) await victim.setViewportSize({ width: 880, height: 440 })
      await enterRealGame(page, room.room_code, '神官')
      const state = await enterRealGame(victim, room.room_code, '仲裁者')
      await page.getByTestId('action-magic').click()
      await page.getByTestId('action-magic-card').click()
      await page.getByTestId('hand-card-0').click()
      await page.locator('[data-player-anchor="' + room.human_player_ids[1] + '"]').click()
      await page.getByTestId('action-commit-confirm').click()
      await expect.poll(() => state.player(room.human_player_ids[1]!)?.tokens?.judgment).toBe(1)
      const result = '仲裁者受到 1 点法术伤害，摸 1 张牌'
      const stage = victim.getByTestId('field-stage')
      await expect(stage).toBeVisible({ timeout: 15000 })
      await expect(stage.locator('[data-stage-portrait]')).toHaveCount(2)
      const sceneId = await stage.getAttribute('data-battle-scene')
      await expect(stage).toContainText(result)
      await expect(victim.getByTestId('stage-hand-flight')).toBeVisible()
      await expect(victim.getByTestId('completed-scene')).toContainText(result)
      await expect(victim.getByTestId('completed-scene').locator('article')).toHaveAttribute('data-scene-id', sceneId!)
      await victim.reload()
      await victim.getByRole('button', { name: '回合记录', exact: true }).click()
      const book = victim.getByRole('dialog', { name: '回合记录' })
      await book.getByRole('button', { name: '第 1 回合', exact: true }).click()
      await expect(book.locator('main')).toContainText('放置中毒')
      await expect(book.locator('main').getByRole('heading', { name: '第 1 回合' })).toBeVisible()
      await expect(book.locator('main')).toContainText('神官为仲裁者放置【中毒】')
      await book.getByRole('button', { name: '第 2 回合', exact: true }).click()
      await expect(book.locator('main').getByRole('heading', { name: '第 2 回合' })).toBeVisible()
      const shelf = victim.getByTestId('completed-scene')
      const row = book.locator('main .scene-frame')
      await expect(row).toHaveCount(1)
      await expect(row).toHaveAttribute('data-scene-id', sceneId!)
      await expect(row).toContainText('回合开始 · 仲裁者中毒')
      await expect(row).toContainText('中毒已移除')
      await expect(row.getByText(/审判 \+1/).last()).toBeVisible()
      expect((await row.innerText()).match(/审判 \+1/g)).toHaveLength(1)
      await expect(row.locator('.scene-turn')).toHaveCount(0)
      if (compact) {
        for (const selector of ['figcaption', '.scene-summary', '.scene-details']) {
          const text = row.locator(selector).first()
          await expect(text).toBeInViewport()
          expect((await text.boundingBox())!.height).toBeGreaterThan(13)
        }
      }
      await victim.screenshot({ path: info.outputPath('poison-recap.png') })
      await row.getByRole('button', { name: '查看第 1 回合的放置' }).click()
      await book.locator('main').getByRole('button', { name: '查看第 2 回合的触发' }).click()
      await expect(book.locator('main')).toContainText(result)
      await expect(shelf).toContainText('审判浪潮 · 审判 +1')
      await expect(shelf).toContainText(result)
      const box = await book.boundingBox()
      expect(box!.width).toBeGreaterThan(victim.viewportSize()!.width * 0.4)
      expect(box!.height).toBeGreaterThan(victim.viewportSize()!.height * 0.4)
      await book.getByRole('button', { name: /返回/ }).click()
      await shelf.getByRole('button', { name: '查看第 1 回合的放置' }).click()
      const placement = book.locator('main .scene-frame').filter({ hasText: '神官为仲裁者放置【中毒】' })
      await expect(placement).toBeInViewport()
      await expect(placement.locator('.scene-summary')).toBeInViewport()
      const status = await placement.getByRole('img', { name: '中毒' }).boundingBox()
      expect(status!.width).toBeLessThan(32)
      await victim.screenshot({ path: info.outputPath('previous-turn.png') })
      await placement.getByRole('button', { name: '查看中毒的公开牌面' }).click()
      await expect(victim.getByRole('dialog', { name: '公开牌面' })).toBeInViewport()
    },
  )

test('active wind cleanse removes poison in its own scene', async ({ page }) => {
  const room = await setupTestScenario({
    human_players: [
      { name: '天使', camp: 'Blue', char_role: 'angel' },
      { name: '仲裁者', camp: 'Red', char_role: 'arbiter' },
    ],
    bot_players: [],
    setup: { first_turn_player: 'human0', bots_paused: true, cheats: [
      { target: 'human0', command: 'discard', args: ['99'] },
      { target: 'human0', command: 'card_element', args: ['Wind','1'] },
      { target: 'human1', command: 'effect', args: ['Poison','1'] },
    ] },
  })
  const state = await enterRealGame(page, room.room_code, '天使')
  const target = room.human_player_ids[1]!
  expect(state.player(target)?.field?.some(f => f.effect === 'Poison')).toBe(true)
  await page.getByTestId('action-magic').click()
  await page.getByTestId('action-skill').click()
  await page.getByTestId('skill-angel_cleanse').click()
  await page.getByTestId('hand-card-0').click()
  await page.getByTestId('skill-discard-confirm-btn').click()
  const picker = page.getByRole('dialog', { name: '风之洁净' })
  await picker.getByRole('button', { name: /中毒/ }).click()
  await picker.getByRole('button', { name: '确认', exact: true }).click()
  await expect.poll(() => state.player(target)?.field?.some(f => f.effect === 'Poison') ?? false).toBe(false)
  await page.getByRole('button', { name: '回合记录' }).click()
  const book = page.getByRole('dialog', { name: '回合记录' })
  await book.getByRole('button', { name: '第 1 回合', exact: true }).click()
  const cleanse = book.locator('main .scene-frame').filter({ hasText: '风之洁净' })
  await expect(cleanse).toHaveCount(1)
  await expect(cleanse).toContainText('移除中毒')
  await expect(book.locator('main')).not.toContainText('回合开始 · 仲裁者中毒')
})
