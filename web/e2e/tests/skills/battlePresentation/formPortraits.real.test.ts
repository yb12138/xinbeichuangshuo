import { expect, test } from '@playwright/test'
import { attachRealGameDiagnostics, chooseSpecialAction, enterRealGame, playAttack } from '../../../helpers/realGameObserver'
import { setupTestScenario } from '../../../helpers/realTestSetup'

test.afterEach(async ({ context }, info) => attachRealGameDiagnostics(context, info))

test('judgment follows the arbiter onto the table and survives leaving the form in the turn record', async ({ page, context }, info) => {
  test.setTimeout(75_000)
  const room = await setupTestScenario({
    human_players: [
      { name: '仲裁者', char_role: 'arbiter', camp: 'Blue' },
      { name: '对手', char_role: 'elementalist', camp: 'Red' },
    ],
    bot_players: [],
    setup: { first_turn_player: 'human1', bots_paused: true, cheats: [
      { target: 'human0', command: 'set', args: ['gem', '1'] },
      { target: 'human0', command: 'discard', args: ['99'] },
      { target: 'human0', command: 'card_element', args: ['wind', '1'] },
      { target: 'human1', command: 'discard', args: ['99'] },
      { target: 'human1', command: 'card_magic', args: ['圣光', '1'] },
      { target: 'human1', command: 'card_element', args: ['earth', '1'] },
    ] },
  })
  const [arbiter, other] = room.human_player_ids as [string, string]
  const defender = await context.newPage()
  const owner = await enterRealGame(page, room.room_code, '仲裁者')
  await enterRealGame(defender, room.room_code, '对手')
  const seat = page.getByTestId('player-area-' + arbiter)
  const strip = page.getByTestId('my-status-strip')
  const color = (selector: string) => seat.locator(selector).evaluate(el => getComputedStyle(el).color)
  const baseName = await color('.player-overlay-role')
  await chooseSpecialAction(defender, '购买')
  await expect(page.getByTestId('skill-choice-docked')).toContainText('仲裁仪式')
  await page.getByTestId('decision-confirm-btn').click()
  const form = 'arbiter_judgment_form'
  const picture = '/characters/forms/' + form + '.webp'
  await expect(seat.locator('.character-portrait-fill')).toHaveAttribute('src', picture)
  await expect(strip.locator('.form-portrait-glow')).toBeVisible()
  await expect(seat).toHaveClass(/player-area--active/)
  const turn = owner.state!.turn_number!
  const tinted = await strip.evaluate(el => {
    const swatch = document.createElement('span')
    swatch.style.color = 'color-mix(in srgb, #a98bff 58%, white)'
    el.append(swatch)
    const expected = getComputedStyle(swatch).color
    swatch.remove()
    return expected
  })
  await expect(strip.locator('.player-overlay-role')).toHaveCSS('color', tinted)
  expect(tinted).not.toBe(baseName)
  await expect(seat.locator('.player-overlay-role')).toHaveCSS('color', tinted)
  const cast = page.locator('[data-skill-id="arbiter_ritual"] .tabletop-face--skill')
  await expect(cast.getByTestId('tabletop-card-art')).toHaveAttribute('src', picture)
  await expect(cast.locator('.portrait-name')).toHaveCSS('color', tinted)
  await expect(cast.locator('.form-portrait-glow')).toBeVisible()
  expect(await seat.locator('.player-overlay-role').evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true)
  await page.screenshot({ path: info.outputPath('judgment-seat.png') })
  await playAttack(page, 0, other)
  const actor = page.locator('[data-duel-card="source"][data-stage-portrait="' + arbiter + '"]')
  await expect(actor.locator('.form-portrait-glow')).toBeVisible()
  await expect(actor.locator('.portrait-name')).toHaveCSS('color', tinted)
  await expect(actor.getByTestId('tabletop-card-art')).toHaveAttribute('src', picture)
  await expect(page.locator('[data-duel-card="target"] .form-portrait-glow')).toHaveCount(0)
  await page.reload()
  await expect(actor.locator('.portrait-name')).toHaveCSS('color', tinted)
  await expect(seat.locator('.form-rim-enter-active')).toHaveCount(0)
  await expect(defender.getByTestId('response-defend')).toBeVisible()
  await defender.getByTestId('hand-card-0').click()
  await defender.getByTestId('response-defend').click()
  const completed = page.getByTestId('completed-scene').getByTestId('strike-path').locator('[data-scene-person="' + arbiter + '"]')
  await expect(completed.locator('figcaption')).toHaveCSS('color', tinted)
  // After holy light the earth attack is now the first card in the other player's hand.
  await playAttack(defender, 0, arbiter)
  await page.getByTestId('response-take').click()
  await expect(page.getByTestId('skill-choice-docked')).toContainText('仪式中断', { timeout: 15_000 })
  await page.getByTestId('decision-confirm-btn').click()
  await expect(seat.locator('.character-portrait-fill')).toHaveAttribute('src', '/characters/art/arbiter.webp')
  await expect(seat.locator('.player-overlay-role')).toHaveCSS('color', baseName)
  await expect(strip.locator('.form-portrait-glow')).toHaveCount(0)
  await page.reload()
  await page.getByRole('button', { name: '回合记录', exact: true }).click()
  const book = page.getByRole('dialog', { name: '回合记录' })
  await book.getByRole('button', { name: '第 ' + turn + ' 回合', exact: true }).click()
  const ritual = book.getByRole('article', { name: '仲裁仪式', exact: true })
  await expect(ritual.locator('[data-scene-person="' + arbiter + '"] img')).toHaveAttribute('src', picture)
  const recorded = book.getByRole('article', { name: /攻击.*抵挡/ }).locator('[data-scene-person="' + arbiter + '"]')
  await expect(recorded.locator('img')).toHaveAttribute('src', picture)
  await expect(recorded.locator('figcaption')).toHaveCSS('color', tinted)
  await expect(recorded.locator('.form-portrait-glow')).toBeVisible()
  await page.screenshot({ path: info.outputPath('judgment-record.png') })
})
