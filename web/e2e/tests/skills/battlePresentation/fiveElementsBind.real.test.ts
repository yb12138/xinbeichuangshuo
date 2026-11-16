import { expect, test } from '@playwright/test'
import { attachRealGameDiagnostics, enterRealGame } from '../../../helpers/realGameObserver'
import { setupTestScenario } from '../../../helpers/realTestSetup'
import type { TimelineNotifyPayload } from '../../../../src/network/protocol'

test.afterEach(async ({ context }, info) => attachRealGameDiagnostics(context, info))

test('five elements bind attaches the exclusive seal to the seat reached by the spell', async ({ page }, info) => {
  const room = await setupTestScenario({
    human_player: { name: '封印师', char_role: 'sealer', camp: 'Blue' },
    bot_players: [
      { name: '神箭手', char_role: 'archer', camp: 'Red' },
      { name: '天使', char_role: 'angel', camp: 'Blue' },
      { name: '剑圣', char_role: 'blade_master', camp: 'Blue' },
      { name: '圣女', char_role: 'saintess', camp: 'Red' },
      { name: '元素师', char_role: 'elementalist', camp: 'Red' },
    ],
    setup: { first_turn_player: 'human', bots_paused: true, cheats: [
      { target: 'human', command: 'discard', args: ['99'] },
      { target: 'human', command: 'card_element', args: ['fire', '1'] },
      { target: 'human', command: 'set', args: ['crystal', '1'] },
    ] },
  })
  const state = await enterRealGame(page, room.room_code, '封印师')
  const target = room.bot_player_ids[0]!
  const starter = state.player(room.human_player_id)?.exclusive_cards?.find(card =>
    [card.exclusive_skill1, card.exclusive_skill2].includes('五系束缚'))
  expect(starter?.id).toBeTruthy()
  await page.getByTestId('action-magic').click()
  await page.getByTestId('action-skill').click()
  await page.getByTestId('skill-five_elements_bind').click()
  await page.locator(`[data-player-anchor="${target}"]`).click()
  const painted = page.waitForFunction(target => {
    const cue = document.querySelector(`[data-skill-id="five_elements_bind"][data-target="${target}"]`)
    const ink = cue?.querySelector<SVGGraphicsElement>('.tabletop-fx__stamp[data-anchor="duel-target"] [data-skill-ink]')
    const bounds = cue?.querySelector('[data-duel-card="target"]')?.getBoundingClientRect()
    const t = ink?.getScreenCTM()
    return !!t && !!bounds && t.e >= bounds.left && t.e <= bounds.right && t.f >= bounds.top && t.f <= bounds.bottom &&
      ink!.getBoundingClientRect().width > 10
  }, target, { timeout: 10_000 }).then(() => true, () => false)
  // This print lives in the exclusive zone before payment, so no hand-card
  // reveal precedes it. Read the actual field placement from the same cast.
  const shownPrint = page.waitForFunction(() => {
    const face = document.querySelector('[data-skill-id="five_elements_bind"] [data-public-card-reason="place"] [data-testid="tabletop-public-card"]')
    return face?.querySelector('.card-title-text')?.textContent === '五系束缚' &&
      face.querySelector('.card-ribbon-text')?.textContent?.includes('光系') &&
      face.getBoundingClientRect().width >= 70 && face.checkVisibility({ opacityProperty: true })
  }, undefined, { timeout: 12_000 }).then(() => true, () => false)
  await page.getByTestId('skill-target-confirm-btn').click()
  expect(await painted, 'public spell seal on the selected target’s center portrait').toBe(true)
  await expect.poll(() => state.player(room.human_player_id)?.crystal).toBe(0)
  await expect.poll(() => state.player(target)?.field?.find(card => card.effect === 'FiveElementsBind')?.card.id).toBe(starter!.id)
  expect(state.player(room.human_player_id)?.exclusive_cards?.some(card => card.id === starter!.id) ?? false).toBe(false)
  expect(await shownPrint, 'actual exclusive print alongside the placement').toBe(true)
  const latestNode = state.messages.filter(m => m.Cmd === 'NotifyTimeline')
    .flatMap(m => (m.Data as TimelineNotifyPayload).action_flows || [])
    .flatMap(flow => flow.nodes || []).filter(node => node.skill_id === 'five_elements_bind').at(-1)
  expect(latestNode?.public_cards?.filter(entry => entry.reason === 'place').map(entry => entry.card.id)).toEqual([starter!.id])
  expect(state.errors).toEqual([])
  await info.attach('live-cast-evidence', { body: JSON.stringify([{
    id: 'five_elements_bind', presentation: 'exclusive_zone_to_selected_opponent', source: 'live_engine_browser',
  }]), contentType: 'application/json' })
})
