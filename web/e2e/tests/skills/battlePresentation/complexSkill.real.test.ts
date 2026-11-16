import { expect, test } from '@playwright/test'
import { setupTestScenario } from '../../../helpers/realTestSetup'
import { attachRealGameDiagnostics, chooseNumericValue, chooseSpecialAction, enterRealGame } from '../../../helpers/realGameObserver'

test.afterEach(async ({ context }, info) => attachRealGameDiagnostics(context, info))

// @battle-skill mb_charge
test('magic bow charge: forced discard → draw X → place covers, with opponent masking', async ({ page }) => {
  const scenario = await setupTestScenario({
    human_players: [{ name: 'Charge Owner', camp: 'Red', char_role: 'magic_bow' }, { name: 'Charge Viewer', camp: 'Blue', char_role: 'archer' }],
    bot_players: [],
    setup: {
      first_turn_player: 'human1', bots_paused: true,
      cheats: [
        { target: 'human0', command: 'set', args: ['crystal', '1'] },
        { target: 'human0', command: 'discard', args: ['99'] },
        { target: 'human0', command: 'card_element', args: ['fire', '5'] },
        { target: 'human1', command: 'discard', args: ['99'] },
        { target: 'human1', command: 'card_element', args: ['water', '1'] },
      ],
    },
  })
  const viewerPage = await page.context().newPage()
  const owner = await enterRealGame(page, scenario.room_code, 'Charge Owner')
  const viewer = await enterRealGame(viewerPage, scenario.room_code, 'Charge Viewer')
  const ownerId = scenario.human_player_ids[0]!
  // Finish another player's real action so the owner's next startup is natural.
  await chooseSpecialAction(viewerPage, '购买')
  await expect.poll(() => owner.state?.turn_player_id).toBe(ownerId)
  await expect(page.getByTestId('skill-choice-docked')).toBeVisible()
  const publicSkill = viewerPage.waitForFunction(id => {
    const cue = document.querySelector(`[data-testid="tabletop-play-fx"][data-kind="skill"][data-source="${id}"]`)
    const art = cue?.querySelector<HTMLImageElement>('.tabletop-face img')
    return art?.complete && art.naturalWidth > 0 && art.currentSrc.endsWith('/magic_bow.webp') &&
      art.getBoundingClientRect().width > 30 && cue?.textContent?.includes('充能')
  }, ownerId)
  await page.getByTestId('decision-confirm-btn').click()

  // This committed step is mandatory; cancel must not skip its payment/effect.
  await expect.poll(() => owner.required?.prompt?.presentation?.discard_reason).toBe('forced_discard')
  await expect(page.getByTestId('hand-card-0')).toHaveClass(/selectable/)
  await page.getByTestId('hand-card-0').click()
  await expect(page.getByTestId('hand-card-0')).toHaveClass(/selected/)
  await page.getByTestId('prompt-confirm-btn').click()
  await expect(page.getByTestId('numeric-option-2')).toBeVisible()
  await chooseNumericValue(page, 2)
  await expect.poll(() => owner.required?.prompt?.presentation?.kind).toBe('card_picker')
  await expect(page.getByTestId('hand-card-0')).toHaveClass(/selectable/)
  await page.getByTestId('hand-card-0').click()
  await page.getByTestId('hand-card-1').click()
  await expect(page.getByTestId('hand-card-1')).toHaveClass(/selected/)
  await page.getByTestId('prompt-confirm-btn').click()

  const covers = () => owner.player(ownerId)?.field?.filter(fc => fc.mode === 'Cover' && fc.effect === 'MagicBowCharge') ?? []
  await expect.poll(() => covers().length).toBe(2)
  await expect.poll(() => owner.player(ownerId)?.hand_count).toBe(4)
  await expect.poll(() => owner.player(ownerId)?.crystal).toBe(0)
  await expect.poll(() => viewer.player(ownerId)?.field?.filter(fc => fc.effect === 'MagicBowCharge').length ?? 0).toBe(2)
  const masked = viewer.player(ownerId)!.field.filter(fc => fc.effect === 'MagicBowCharge')
  expect(masked.every(fc => fc.card.name === '充能' && !fc.card.element)).toBe(true)
  expect(covers().every(fc => !!fc.card.element)).toBe(true)
  const hiddenIds = covers().map(f => f.card.id)
  const publicPackets = viewer.messages.filter(m => m.Cmd === 'NotifyTimeline')
  for (const id of hiddenIds) expect(JSON.stringify(publicPackets)).not.toContain(JSON.stringify(id))
  await publicSkill
  await viewerPage.getByRole('button',{name:'回合记录',exact:true}).click()
  const book=viewerPage.getByRole('dialog',{name:'回合记录'})
  const charge=book.locator('.scene-frame').filter({hasText:'充能 ×2'})
  await expect(charge).toHaveCount(1)
  for (const id of hiddenIds) expect(await charge.innerHTML()).not.toContain(id)
  const archives=viewer.messages.filter(m=>m.Cmd==='BattleTurn')
  for (const id of hiddenIds) expect(JSON.stringify(archives)).not.toContain(JSON.stringify(id))
  expect(owner.errors).toEqual([])
  expect(viewer.errors).toEqual([])
})
