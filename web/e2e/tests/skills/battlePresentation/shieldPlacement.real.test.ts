import { expect, test, type Page } from '@playwright/test'
import { enterRealGame } from '../../../helpers/realGameObserver'
import { setupTestScenario } from '../../../helpers/realTestSetup'

async function observePlacement(page: Page, target: string) {
  return page.evaluateHandle(id => {
    const cues = new Set<Element>()
    let painted = false
    let blocked = false
    let lastPrint = ''
    let frame = 0
    function sample() {
      for (const cue of document.querySelectorAll('[data-shield-placement]')) {
        cues.add(cue)
        lastPrint = cue.querySelector('.card-title-text')?.textContent || lastPrint
        const mark = cue.querySelector<HTMLElement>('[data-testid="shield-on-recipient"]')
        if (mark?.closest('[data-stage-portrait]')?.getAttribute('data-stage-portrait') === id &&
            mark.checkVisibility({ opacityProperty: true }) && Number(getComputedStyle(mark).opacity) > .8) painted = true
      }
      blocked ||= !!document.querySelector('[data-testid="field-shield-contact"], [data-testid="combat-verdict"]')
      frame = requestAnimationFrame(sample)
    }
    sample()
    return { read: () => ({ count: cues.size, painted, blocked, lastPrint }), stop: () => cancelAnimationFrame(frame) }
  }, target)
}

for (const targetType of ['self', 'ally', 'angel-wall']) {
  test(`public shield placement reaches its recipient and remains inspectable · ${targetType}`, async ({ page, context }, info) => {
    const wall = targetType === 'angel-wall'
    const seats = [
      { name: '施放者', char_role: wall ? 'angel' : 'sealer', camp: 'Blue' },
      { name: '对手', char_role: 'archer', camp: 'Red' },
      { name: '队友', char_role: 'priest', camp: 'Blue' },
    ]
    const room = await setupTestScenario({
      human_players: seats, bot_players: [],
      setup: {
        first_turn_player: 'human0', bots_paused: true,
        cheats: [
          { target: 'human0', command: 'discard', args: ['99'] },
          wall ? { target: 'human0', command: 'card_exclusive', args: ['angel', 'angel_wall', '1'] }
            : { target: 'human0', command: 'card_magic', args: ['圣盾', '1'] },
        ],
      },
    })
    const pages = [page, await context.newPage(), await context.newPage()]
    const states = await Promise.all(pages.map((p, i) => enterRealGame(p, room.room_code, seats[i]!.name)))
    const target = room.human_player_ids[targetType === 'self' ? 0 : 2]!
    const probes = await Promise.all(pages.map(p => observePlacement(p, target)))
    await page.getByTestId('action-magic').click()
    if (wall) {
      await page.getByTestId('action-skill').click()
      await page.getByTestId('skill-angel_wall').click()
      await page.getByTestId('hand-card-0').click()
      await page.getByTestId('skill-discard-confirm-btn').click()
    } else {
      await page.getByTestId('action-magic-card').click()
      await page.getByTestId('hand-card-0').click()
    }
    await page.locator(`[data-player-anchor="${target}"]`).click()
    await page.getByTestId(wall ? 'skill-target-confirm-btn' : 'action-commit-confirm').click()
    const opponent = pages[1]!
    const ward = opponent.getByTestId('shield-on-recipient')
    await expect(ward).toBeVisible({ timeout: 12_000 })
    await opponent.waitForFunction(() => {
      const mark = document.querySelector('[data-testid="shield-on-recipient"]')
      return mark && Number(getComputedStyle(mark).opacity) > .9
    })
    await opponent.screenshot({ path: info.outputPath('placed-shield.png') })
    await expect(ward).toHaveCount(0)
    const printed = states[0]!.player(target)?.field?.find(field => field.effect === 'Shield')?.card?.name
    expect(printed).toBeTruthy()
    for (const [i, p] of pages.entries()) {
      expect(await probes[i]!.evaluate(probe => probe.read())).toEqual({ count: 1, painted: true, blocked: false, lastPrint: printed })
      const row = p.getByTestId('completed-scene').filter({hasText:'放置圣盾'})
      await expect(row).toHaveCount(1)
      await expect(row.locator('[data-scene-person]')).toHaveCount(targetType === 'self' ? 1 : 2)
      await expect(row.locator(`[data-scene-person="${target}"]`)).toBeVisible()
      expect(states[i]!.errors).toEqual([])
      await probes[i]!.evaluate(probe => probe.stop())
    }
    await opponent.getByTestId('completed-scene').filter({ hasText: '放置圣盾' })
      .getByRole('button', { name: `查看${printed}的公开牌面` }).click()
    await expect(opponent.getByRole('dialog')).toContainText('放置')
    await expect(opponent.getByRole('dialog')).toContainText(printed!)
  })
}
