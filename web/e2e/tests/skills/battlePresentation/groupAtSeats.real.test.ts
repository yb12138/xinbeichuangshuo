import { expect, test, type Page } from '@playwright/test'
import { attachRealGameDiagnostics, enterRealGame } from '../../../helpers/realGameObserver'
import { setupTestScenario } from '../../../helpers/realTestSetup'

test.afterEach(async ({ context }, info) => attachRealGameDiagnostics(context, info))

// Observe everything the spectator could see from activation through both landings,
// including any provisional opening while the real targeting prompt is still active.
function observeGroup(page: Page, targets: string[]) {
  return page.evaluateHandle(ids => {
    const landed = new Set<string>(), groupCues = new Set<Element>()
    let movedCard = false, active = false, frame = 0
    function sample() {
      const casts = document.querySelectorAll<HTMLElement>('.tabletop-fx[data-skill-id="saint_heal"]')
      active = casts.length > 0
      for (const cue of casts) {
        if (cue.querySelector('.tabletop-face, [data-duel-card]')) movedCard = true
        if (cue.dataset.targetMode !== 'group') continue
        groupCues.add(cue)
        for (const mark of cue.querySelectorAll<SVGGraphicsElement>('.tabletop-fx__stamp[data-anchor="seat"]')) {
          const point = mark.getScreenCTM()
          if (!point || Number(getComputedStyle(mark).opacity) < .12) continue
          for (const id of ids) {
            const seat = document.querySelector(`[data-player-anchor="${id}"]`)?.getBoundingClientRect()
            if (seat && point.e >= seat.left && point.e <= seat.right && point.f >= seat.top && point.f <= seat.bottom) landed.add(id)
          }
        }
      }
      frame = requestAnimationFrame(sample)
    }
    sample()
    return {
      read: () => ({ groupCues: groupCues.size, movedCard, active, landed: [...landed].sort() }),
      stop: () => cancelAnimationFrame(frame),
    }
  }, targets)
}

test('Saint Heal keeps both allies and the caster at their seats, lands on both allies, and pays and heals once', async ({ page }, info) => {
  const room = await setupTestScenario({
    human_player: { name: '圣女', char_role: 'saintess', camp: 'Blue' },
    bot_players: [
      { name: '狂战士', char_role: 'berserker', camp: 'Red' },
      { name: '天使', char_role: 'angel', camp: 'Blue' },
      { name: '格斗家', char_role: 'fighter', camp: 'Red' },
      { name: '灵魂术师', char_role: 'soul_sorcerer', camp: 'Blue' },
      { name: '魔枪', char_role: 'magic_lancer', camp: 'Red' },
    ],
    setup: { first_turn_player: 'human', bots_paused: true, cheats: [
      { target: 'human', command: 'set', args: ['crystal', '1'] },
      { target: 'bot1', command: 'set', args: ['heal', '0'] },
      { target: 'bot3', command: 'set', args: ['heal', '0'] },
    ] },
  })
  const view = await enterRealGame(page, room.room_code, '圣女')
  const actor = room.human_player_id, targets = [room.bot_player_ids[1]!, room.bot_player_ids[3]!]
  const observation = await observeGroup(page, targets)
  try {
    expect(view.player(actor)?.crystal).toBe(1)
    expect(targets.map(id => view.player(id)?.heal)).toEqual([0, 0])
    for (const id of ['action-magic', 'action-skill', 'skill-saint_heal']) await page.getByTestId(id).click()
    const confirm = page.getByTestId('skill-activation-confirm')
    if (await confirm.isVisible()) await confirm.click()
    for (const id of targets) await page.locator(`[data-player-anchor="${id}"]`).click()
    await page.getByTestId('skill-target-confirm-btn').click()
    await expect(page.getByTestId('allocation-overlay')).toBeVisible()
    for (const i of [0, 1]) {
      const stepper = page.getByTestId(`allocation-inc-${i}`)
      if (await stepper.isVisible()) await stepper.click()
      else await page.getByTestId(`allocation-option-${i}-1`).click()
    }
    await page.getByTestId('allocation-submit').click()
    await expect.poll(() => targets.map(id => view.player(id)?.heal)).toEqual([1, 1])
    await expect.poll(() => observation.evaluate(o => o.read()), { timeout: 12_000 }).toEqual({
      groupCues: 1, movedCard: false, active: false, landed: targets.slice().sort(),
    })
    expect(view.player(actor)?.crystal).toBe(0)
    expect(targets.map(id => view.player(id)?.heal)).toEqual([1, 1])
    await page.getByRole('button',{name:'回合记录',exact:true}).click()
    await page.getByRole('button',{name:'第 1 回合',exact:true}).click()
    const cast=page.locator('.record-book .scene-frame').filter({hasText:'圣疗'})
    await expect(cast).toHaveCount(1)
    expect(await cast.locator('[data-scene-person]').evaluateAll(els=>els.map(el=>el.getAttribute('data-scene-person')))).toEqual([actor,...targets])
    expect(view.errors).toEqual([])
    await info.attach('two-allies-at-seats', {
      contentType: 'application/json', body: JSON.stringify({ actor, targets, ...await observation.evaluate(o => o.read()) }),
    })
  } finally {
    await observation.evaluate(o => o.stop())
  }
})
