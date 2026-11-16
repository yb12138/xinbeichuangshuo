import { expect, test, type Page } from '@playwright/test'
import { enterRealGame, playMagic } from '../../../helpers/realGameObserver'
import { setupTestScenario } from '../../../helpers/realTestSetup'

// Observe the painted board from before declaration through retirement. No clock
// overrides: the interval includes normal browser rendering and WS delivery.
function observeExchange(page: Page, defender: string) {
  return page.evaluateHandle(target => {
    const kinds: string[] = [], cards: string[] = []
    const times = { start:0, ready:0, controls:0, defense:0, contact:0, verdict:0, end:0 }
    let flightStarts = 0, flying = false, priorFace: Element | null = null
    let priorPrint: Element | null = null, samePrint = false
    let sameFace = false, early = false, targetMarked = false, hovered = false
    function sample() {
      const at = performance.now()
      const cue = document.querySelector<HTMLElement>('[data-testid="tabletop-play-fx"]')
      if (cue && (times.start || cue.dataset.kind === 'missile')) {
        const kind = cue.dataset.kind!
        if (kind !== kinds[kinds.length-1]) kinds.push(kind)
        const name = cue.querySelector('[data-testid="tabletop-public-cards"] .card-title-text')?.textContent?.trim()
        if (name && name !== cards[cards.length-1]) cards.push(name)
        const face = cue.querySelector('[data-duel-card="target"]')
        const visibleCard = cue.querySelector<HTMLElement>('[data-testid="tabletop-public-cards"]')
        if (kind === 'missile') {
          times.start ||= at
          if (visibleCard && face && Number(getComputedStyle(visibleCard).opacity) >= .99) times.ready ||= at
          priorPrint = visibleCard
          priorFace = face
          const flight = cue.querySelector('.tabletop-fx__trail')
          if (flight && !flying) flightStarts++
          flying = !!flight
          if (flight && Number(cue.dataset.progress) > .98) hovered = true
        }
        if (kind === 'light') {
          times.defense ||= at
          samePrint ||= !!priorPrint && priorPrint === cue.querySelector('[data-testid="incoming-public-card"]') && !!visibleCard
          sameFace ||= !!priorFace && face === priorFace
          const contact = cue.querySelector('[data-testid="holy-light-contact"]')
          const verdict = face?.querySelector('[data-testid="combat-verdict"]')
          if (contact) times.contact ||= at
          if (verdict) times.verdict ||= at
          targetMarked ||= !!verdict?.textContent?.includes('魔弹终止') && face?.getAttribute('data-stage-portrait') === target
          early ||= !!verdict && !contact
        } else if (cue.querySelector('[data-testid="combat-verdict"],[data-testid="holy-light-contact"]')) early = true
      } else if (times.defense) { times.end ||= at; return }
      if (document.querySelector('[data-testid="response-defend"]')) times.controls ||= at
      requestAnimationFrame(sample)
    }
    sample()
    return { read: () => ({ kinds, cards, times, flightStarts, sameFace, samePrint, early, targetMarked, hovered }) }
  }, defender)
}

for (const { speed, delay, reduced } of [
  { speed: 1, delay: 0, reduced: false }, { speed: 1, delay: 10_000, reduced: false },
  { speed: 1.5, delay: 0, reduced: false }, { speed: 2, delay: 0, reduced: false },
  { speed: 1, delay: 0, reduced: true },
]) {
  test(`bard missile meets assassin holy light on all three seats at ${speed}x, wait ${delay}, reduced ${reduced}`, async ({page, context}, info) => {
    test.setTimeout(45_000)
    await context.addInitScript(settings => localStorage.setItem('starcup.presentation.settings', JSON.stringify(settings)), { speed, reducedMotion: reduced })
    const roles = [{name:'诗人',camp:'Blue',char_role:'bard'}, {name:'暗杀者',camp:'Red',char_role:'assassin'},
      {name:'旁观席',camp:'Blue',char_role:'angel'}]
    const room = await setupTestScenario({human_players:roles, bot_players:[], setup:{first_turn_player:'human0',bots_paused:true,
      cheats:[...roles.map((_, i) => ({target:'human'+i, command:'discard', args:['99']})),
        {target:'human0',command:'card_magic',args:['魔弹','1']},{target:'human1',command:'card_magic',args:['圣光','1']}],
    }})
    const defender = room.human_player_ids[1]!
    const views = [page, await context.newPage(), await context.newPage()]
    const states = await Promise.all(views.map((p,i) => enterRealGame(p,room.room_code,roles[i]!.name)))
    const monitors = await Promise.all(views.map(p => observeExchange(p, defender)))
    await playMagic(page,0)
    const defense = views[1]!
    await expect(defense.getByTestId('response-defend')).toBeEnabled()
    if (delay) {
      await defense.waitForTimeout(delay)
      expect(states[1]!.player(defender)?.hand_count).toBe(1)
      for (const m of monitors) {
        const result = await m.evaluate(v => v.read())
        expect(result.kinds).toEqual(['missile'])
        expect(result.hovered).toBe(true)
      }
    }
    await defense.getByTestId('hand-card-0').click()
    await defense.getByTestId('response-defend').click()
    await expect.poll(() => states[1]!.player(defender)?.hand_count).toBe(0)
    for (const [i,m] of monitors.entries()) {
      await expect.poll(() => m.evaluate(v => v.read().times.end), {timeout:9000}).toBeGreaterThan(0)
      const result = await m.evaluate(v => v.read())
      const t = result.times
      const ms = Math.round(t.end - t.start)
      console.log('missile/holy-light', roles[i]!.name, ms, 'ms', JSON.stringify(t))
      await info.attach('timing-'+i,{body:JSON.stringify(result),contentType:'application/json'})
      expect(result.kinds).toEqual(['missile','light'])
      expect(result.cards).toEqual(['魔弹','圣光'])
      expect(result.flightStarts).toBe(reduced ? 0 : 1)
      expect(result.sameFace && result.samePrint && result.targetMarked && !result.early).toBe(true)
      expect(t.contact - t.defense).toBeGreaterThan(220 / speed)
      expect(t.end - t.verdict).toBeGreaterThan(760 / speed)
      if (!delay) {
        expect(t.defense - t.start).toBeGreaterThanOrEqual(900 / speed)
        expect(t.defense - t.start).toBeLessThanOrEqual(1100 / speed)
        expect(ms).toBeGreaterThanOrEqual(2200 / speed)
        expect(ms).toBeLessThanOrEqual(2500 / speed)
      }
      if (i === 1) { expect(t.controls).toBeGreaterThanOrEqual(t.ready); expect(t.controls - t.start).toBeLessThan(500) }
      expect(states[i]!.errors).toEqual([])
    }
    const row = page.getByTestId('completed-scene').filter({hasText:'圣光抵挡'})
    await expect(page.getByTestId('stage-chain')).toHaveCount(0)
    await expect(row.getByRole('button', {name:'查看魔弹的公开牌面'})).toHaveCount(1)
    await expect(row.getByRole('button', {name:'查看圣光的公开牌面'})).toHaveCount(1)
    if (speed===1 && !delay && !reduced) {
      await expect(row).toHaveClass(/scene-shelf--measured/)
      await page.waitForTimeout(260)
      await page.screenshot({path:info.outputPath('settled-missile.png')})
      await page.getByRole('button',{name:'回合记录',exact:true}).click()
      await page.getByRole('button',{name:'第 1 回合',exact:true}).click()
      await page.getByRole('dialog',{name:'回合记录'}).getByRole('button',{name:'查看圣光的公开牌面'}).click()
      await expect(page.getByRole('heading',{name:'圣光'})).toBeVisible()
      await views[2]!.reload()
      await expect(views[2]!.getByTestId('completed-scene')).toContainText('圣光抵挡')
    }
  })
}
