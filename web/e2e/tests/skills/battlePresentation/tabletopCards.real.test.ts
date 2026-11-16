import { expect, test, type Page } from '@playwright/test'
import { attachRealGameDiagnostics, enterRealGame, playAttack } from '../../../helpers/realGameObserver'
import { setupTestScenario } from '../../../helpers/realTestSetup'

test.afterEach(async ({ context }, info) => attachRealGameDiagnostics(context, info))

/** Sample painted positions each frame. The store and its clock run untouched. */
function observeCardFlight(page: Page, artUrl: string) {
  type Frame = { x: number; y: number; width: number; portrait: string; time: number; face: number; aim: number; flight: number; mark: number }
  return page.evaluate(expectedArt => new Promise<Frame[]>(resolve => {
    const frames: Frame[] = []
    let playing: HTMLElement | null = null
    const opacity = (el: Element | null | undefined) => el ? Number(getComputedStyle(el).opacity) : 0
    const deadline = performance.now() + 14_000
    function readFrame() {
      const images = document.querySelectorAll<HTMLImageElement>('[data-testid="tabletop-play-fx"] [data-testid="tabletop-public-card"] .card-art-image, [data-testid="tabletop-play-fx"][data-kind="light"] .tabletop-face img')
      const image = Array.from(images).find(img => img.currentSrc === expectedArt && img.complete && img.naturalWidth > 0)
      if (image && !playing) playing = image.closest<HTMLElement>('[data-testid="tabletop-play-fx"]')
      const card = playing?.isConnected
        ? playing.querySelector<HTMLElement>('.tabletop-face') || playing.querySelector<HTMLElement>('[data-testid="tabletop-public-card"]')
        : null
      if (card && playing) {
        const rect = card.getBoundingClientRect()
        if (rect.width > 0 && rect.height > 0 && rect.right > 0 && rect.left < innerWidth && rect.bottom > 0 && rect.top < innerHeight) {
          const cue = playing
          frames.push({
            x: rect.left + rect.width / 2, y: rect.top + rect.height / 2, width: rect.width, time: performance.now(),
            portrait: card.querySelector<HTMLImageElement>('[data-testid="tabletop-card-art"]')?.currentSrc || '',
            face: opacity(card), aim: opacity(cue?.querySelector('.tabletop-fx__aim')),
            flight: opacity(cue?.querySelector('.tabletop-fx__trail')), mark: opacity(cue?.querySelector('[data-testid="holy-light-contact"]') || cue?.querySelector('.tabletop-fx__stamp')),
          })
        }
      }
      if ((playing && !playing.isConnected) || performance.now() > deadline) resolve(frames)
      else requestAnimationFrame(readFrame)
    }
    readFrame()
  }), artUrl)
}

test('a played attack crosses the tabletop and a public holy light card wards its seat', async ({ page }, info) => {
  const scenario = await setupTestScenario({
    human_players: [
      { name: '出牌方', camp: 'Blue', char_role: 'sealer' },
      { name: '抵挡方', camp: 'Red', char_role: 'archer' },
    ],
    bot_players: [
      { name: '天使', camp: 'Blue', char_role: 'angel' },
      { name: '剑圣', camp: 'Blue', char_role: 'blade_master' },
      { name: '圣女', camp: 'Red', char_role: 'saintess' },
      { name: '元素师', camp: 'Red', char_role: 'elementalist' },
    ],
    setup: { first_turn_player: 'human0', bots_paused: true, cheats: [
      { target: 'human0', command: 'discard', args: ['99'] },
      { target: 'human0', command: 'card_element', args: ['Fire', '1'] },
      { target: 'human1', command: 'discard', args: ['99'] },
      { target: 'human1', command: 'card_magic', args: ['圣光', '1'] },
      { target: 'human1', command: 'card_element', args: ['Water', '2'] },
    ] },
  })
  const defender = await page.context().newPage()
  const defenderId = scenario.human_player_ids[1]!
  const state = await enterRealGame(page, scenario.room_code, '出牌方')
  await enterRealGame(defender, scenario.room_code, '抵挡方')
  const artUrl = (p: Page) => p.getByTestId('hand-card-0').locator('img').first()
    .evaluate((img: HTMLImageElement) => img.currentSrc)
  const flight = observeCardFlight(page, await artUrl(page))
  await playAttack(page, 0, defenderId)
  // A real choice keeps the attack upright until the defender confirms. Sample
  // the ward before clicking so the same observation covers both lifetimes.
  await expect(page.locator('[data-kind="attack"][data-hold="read"]')).toBeVisible()
  await expect(defender.getByTestId('hand-card-0')).toHaveClass(/selectable/)
  await defender.getByTestId('hand-card-0').click()
  await expect(defender.getByTestId('hand-card-0')).toHaveClass(/selected/)
  const response = observeCardFlight(page, await artUrl(defender))
  const contactFollows = page.waitForFunction(id => {
    const cue = document.querySelector<HTMLElement>('[data-kind="light"]')
    if (!cue || Number(cue.dataset.progress) < .966) return false
    const card = cue.querySelector(`[data-stage-portrait="${id}"]`)?.getBoundingClientRect()
    const shield = cue.querySelector<SVGGraphicsElement>('[data-testid="holy-light-block"]')?.getScreenCTM()
    if (!shield || !card) return false
    // At the near edge rather than the retreat's old, stationary impact point.
    return Math.abs(shield.f - (card.top + card.height / 2)) < card.height * .05 &&
      Math.abs(Math.abs(shield.e - (card.left + card.width / 2)) - card.width / 2) < card.width * .12
  }, defenderId, {timeout: 10_000}).then(() => true, () => false)
  await defender.getByTestId('response-defend').click()
  await expect(page.getByTestId('holy-light-block')).toHaveAttribute('data-contact', 'true')
  await expect(page.getByTestId('combat-verdict')).toContainText('圣光抵挡')
  await info.attach('圣光挡住攻击', { body: await page.screenshot(), contentType: 'image/png' })
  const frames = await flight
  expect(frames.length).toBeGreaterThan(2)
  expect(Math.max(...frames.map(frame => frame.width))).toBeGreaterThan(40)
  expect(Math.max(...frames.map(frame => Math.hypot(frame.x - frames[0]!.x, frame.y - frames[0]!.y)))).toBeGreaterThan(50)
  // The recipient is visible while the revealed card holds still. The impact
  // has its own readable interval once the projectile has left the table.
  const startOfFlight = frames.find(frame => frame.flight > 0.1)!.time
  const aiming = frames.filter(frame => frame.time < startOfFlight && frame.face > 0.85 && frame.aim > 0.75)
  expect(aiming.length).toBeGreaterThan(2)
  expect(aiming.every(frame => frame.portrait.endsWith('/characters/art/sealer.webp'))).toBe(true)
  expect(aiming.at(-1)!.time - aiming[0]!.time).toBeGreaterThan(140)
  expect(Math.max(...aiming.map(f => Math.hypot(f.x - aiming[0]!.x, f.y - aiming[0]!.y)))).toBeLessThan(2)
  const landed = frames.filter(frame => frame.mark > 0.75 && frame.flight === 0)
  expect(landed.length).toBeGreaterThan(2)
  expect(landed.at(-1)!.time - landed[0]!.time).toBeGreaterThan(170)

  expect(await contactFollows, 'shield follows the defender during retreat').toBe(true)
  expect((await response).length).toBeGreaterThan(1)
  await expect.poll(() => state.player(defenderId)?.hand_count).toBe(2)
  expect(state.errors).toEqual([])
})

test('a field shield intercepts the slash on the enlarged defender and is then removed', async ({ page }) => {
  const room = await setupTestScenario({
    human_players: [
      { name: '封印师', camp: 'Blue', char_role: 'sealer' },
      { name: '神箭手', camp: 'Red', char_role: 'archer' },
    ],
    bot_players: [],
    setup: { first_turn_player: 'human0', bots_paused: true, cheats: [
      { target: 'human0', command: 'discard', args: ['99'] },
      { target: 'human0', command: 'card_element', args: ['Fire', '1'] },
      { target: 'human1', command: 'discard', args: ['99'] },
      { target: 'human1', command: 'effect', args: ['Shield', '1'] },
    ] },
  })
  const defender = await page.context().newPage()
  const state = await enterRealGame(page, room.room_code, '封印师')
  await enterRealGame(defender, room.room_code, '神箭手')
  const target = room.human_player_ids[1]!
  expect(state.player(target)?.field?.some(f => f.effect === 'Shield')).toBe(true)
  // Confirmed take + shield can move through contact in fewer frames than a
  // Playwright locator poll. Sample actual rendered frames, starting before play.
  const frames = page.evaluate(targetId => new Promise(resolve => {
    let fieldContact = false, holyLight = false, hitInk = false, missedByShield = false
    const deadline = performance.now() + 20_000
    const sample = () => {
      const attack = document.querySelector(`[data-kind="shield"][data-target="${targetId}"]`)
      const shield = attack?.querySelector<SVGGraphicsElement>('[data-testid="field-shield-block"]')
      const contact = shield?.querySelector('[data-testid="field-shield-contact"]')
      const target = attack?.querySelector(`[data-stage-portrait="${targetId}"]`)?.getBoundingClientRect()
      const point = shield?.getScreenCTM()
      if (point && target && contact && Number(shield?.getAttribute('opacity')) > .1) {
        fieldContact ||= Math.abs(point.f - (target.top + target.height / 2)) < target.height * .1 &&
          Math.abs(Math.abs(point.e - (target.left + target.width / 2)) - target.width / 2) < target.width * .12
      }
      holyLight ||= !!attack?.querySelector('[data-testid="holy-light-contact"]')
      hitInk ||= !!attack?.querySelector('.tabletop-fx__stamp[data-anchor="duel-target"]')
      const result = document.querySelector(`[data-stage-portrait="${targetId}"] [data-testid="combat-verdict"][data-outcome="miss"]`)
      if (result?.textContent?.includes('场上圣盾抵挡') && result.checkVisibility({opacityProperty:true})) missedByShield = true
      if (missedByShield || performance.now() > deadline) resolve({fieldContact, holyLight, hitInk, missedByShield})
      else requestAnimationFrame(sample)
    }
    sample()
  }), target)
  await playAttack(page, 0, target)
  await expect(defender.getByTestId('response-take')).toBeEnabled()
  expect(state.player(target)?.field?.some(f => f.effect === 'Shield')).toBe(true)
  await defender.getByTestId('response-take').click()
  expect(await frames).toEqual({fieldContact: true, holyLight: false, hitInk: false, missedByShield: true})
  expect(state.player(target)?.field?.some(f => f.effect === 'Shield') ?? false).toBe(false)
  expect(state.player(target)?.hand_count).toBe(0)
  await page.getByRole('button', { name: '回合记录' }).click()
  const book = page.getByRole('dialog', { name: '回合记录' })
  await book.getByRole('button', { name: '第 1 回合', exact: true }).click()
  const blocked = book.locator('.scene-frame').filter({ hasText: '场上圣盾抵挡' })
  await expect(blocked).toContainText('圣盾已移除')
  await expect(book.locator('main strong', { hasText: '移除圣盾' })).toHaveCount(0)
  expect(state.errors).toEqual([])
})
