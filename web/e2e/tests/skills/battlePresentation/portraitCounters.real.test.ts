import { expect, test, type Page } from '@playwright/test'
import type { TimelineNotifyPayload } from '../../../../src/network/protocol'
import { attachRealGameDiagnostics, enterRealGame, playAttack } from '../../../helpers/realGameObserver'
import { setupTestScenario } from '../../../helpers/realTestSetup'

test.afterEach(async ({ context }, info) => attachRealGameDiagnostics(context, info))

// Sample both painted cards and the actual impact on each player's oriented board.
async function watchPortraits(page: Page) {
  return page.evaluateHandle(() => {
    const plays = new Map<string, {
      leftSeats: boolean; centralPair: boolean; avoided: boolean; impact: boolean; returned: boolean
      wrongPortrait: boolean; printed: boolean; copies: Set<Element>
    }>()
    const center = (r: DOMRect) => ({ x: r.x + r.width / 2, y: r.y + r.height / 2 })
    const contains = (r: DOMRect, p: { x: number; y: number }) =>
      p.x >= r.left && p.x <= r.right && p.y >= r.top && p.y <= r.bottom
    const portraits = new Map<string, Element>()
    const kept = new Set<string>()
    const outcomes = new Set<string>()
    const handoffs = new Set<string>()
    let frame = 0
    function sample() {
      for (const stamp of document.querySelectorAll('[data-stage-portrait] [data-testid="combat-verdict"]')) {
        outcomes.add(stamp.closest('[data-stage-portrait]')!.getAttribute('data-stage-portrait') + '/' + stamp.textContent)
      }
      for (const cue of document.querySelectorAll<HTMLElement>('.tabletop-fx[data-kind="attack"], .tabletop-fx[data-kind="counter"]')) {
        const key = [cue.dataset.kind, cue.dataset.source, cue.dataset.target].join('/')
        const observed = plays.get(key) ?? {
          leftSeats: false, centralPair: false, avoided: false, impact: false, returned: false,
          wrongPortrait: false, printed: false, copies: new Set<Element>(),
        }
        observed.copies.add(cue)
        plays.set(key, observed)
        const [sourceSeat, targetSeat] = [cue.dataset.source, cue.dataset.target].map(id =>
          document.querySelector<HTMLElement>(`[data-player-anchor="${id}"]`))
        const sourceFace = cue.querySelector<HTMLElement>('[data-duel-card="source"]')
        const targetFace = cue.querySelector<HTMLElement>('[data-duel-card="target"]')
        if (!sourceSeat || !targetSeat || !sourceFace || !targetFace || cue.dataset.targetMode !== 'single') continue
        if (cue.dataset.kind === 'counter' && document.querySelectorAll('.strike-handoff').length === 2) handoffs.add(key)
        if (cue.dataset.kind === 'counter' && portraits.get(cue.dataset.source!) === sourceFace) kept.add(key)
        portraits.set(cue.dataset.target!, targetFace)
        if (sourceFace.dataset.stagePortrait !== cue.dataset.source || targetFace.dataset.stagePortrait !== cue.dataset.target) observed.wrongPortrait = true
        const sourceArt = sourceFace.querySelector<HTMLImageElement>('[data-testid="tabletop-card-art"]')
        const targetArt = targetFace.querySelector<HTMLImageElement>('[data-testid="tabletop-target-art"]')
        if (!sourceArt?.naturalWidth || !targetArt?.naturalWidth) continue
        for (const [art, seat] of [[sourceArt, sourceSeat], [targetArt, targetSeat]] as const) {
          if (art.currentSrc !== seat.querySelector<HTMLImageElement>('.character-portrait-fill')?.currentSrc) observed.wrongPortrait = true
        }
        const played = cue.querySelector<HTMLElement>('[data-public-card-reason="played"] [data-testid="tabletop-public-card"]')
        const cardArt = played?.querySelector<HTMLImageElement>('.card-art-image')
        if (played && cardArt?.naturalWidth && cardArt.currentSrc.endsWith('/image/fengShenZhan.png') &&
          played.querySelector('.card-title-text')?.textContent === '风神斩' && played.querySelector('.card-ribbon-text')?.textContent?.replace(/\s/g, '').includes('攻击·风') &&
          played.checkVisibility({ opacityProperty: true }) && played.getBoundingClientRect().width >= 70) observed.printed = true
        const source = sourceFace.getBoundingClientRect(), target = targetFace.getBoundingClientRect()
        const sourceHome = sourceSeat.getBoundingClientRect(), targetHome = targetSeat.getBoundingClientRect()
        const a = center(source), b = center(target), stage = cue.getBoundingClientRect(), mid = center(stage)
        const atHome = contains(sourceHome, a) && contains(targetHome, b)
        const t = Number(cue.dataset.progress)
        if (t < .25 && atHome) observed.leftSeats = true
        if (t > .18 && a.x !== b.x && (a.x - mid.x) * (b.x - mid.x) < 0 &&
          Math.abs(a.x - mid.x) < stage.width * .26 && Math.abs(b.x - mid.x) < stage.width * .26 &&
          Math.abs(a.x - b.x) > Math.min(source.width, target.width) * .6 &&
          !contains(sourceHome, a) && !contains(targetHome, b) &&
          Number(getComputedStyle(sourceFace).opacity) > .6 && Number(getComputedStyle(targetFace).opacity) > .6) {
          observed.centralPair = true
        }
        if (cue.dataset.avoided === 'true' && t > .55 && t < .9) {
          const aim = cue.querySelector<SVGGraphicsElement>('.tabletop-fx__aim > g')?.getScreenCTM()
          if (aim && aim.f < target.top) observed.avoided = true
        }
        const mark = cue.querySelector<SVGGraphicsElement>('.tabletop-fx__stamp[data-anchor="duel-target"]')
        const point = mark?.getScreenCTM()
        if (point && mark && Number(getComputedStyle(mark).opacity) > .1 &&
          contains(target, { x: point.e, y: point.f }) && !contains(targetHome, { x: point.e, y: point.f })) observed.impact = true
        if (observed.centralPair && t > .80 && atHome) observed.returned = true
      }
      frame = requestAnimationFrame(sample)
    }
    sample()
    return {
      read: () => ({ plays: Object.fromEntries(Array.from(plays, ([key, v]) => [key, { ...v, copies: v.copies.size }])), kept: [...kept], handoffs: [...handoffs], outcomes: [...outcomes] }),
      stop: () => cancelAnimationFrame(frame),
    }
  })
}

async function counter(page: Page, state: Awaited<ReturnType<typeof enterRealGame>>, source: string, target: string) {
  await expect.poll(() => state.required?.waiting ? undefined : state.required?.response_source_id, {timeout: 15_000}).toBe(source)
  const promptId = state.required!.prompt_id
  const respond = page.getByTestId('response-counter')
  await expect(respond).toBeEnabled({timeout: 15_000})
  await respond.click()
  const card = page.getByTestId('hand-card-0')
  await expect(card).toHaveClass(/selectable/)
  await card.click()
  await expect(page.getByTestId('counter-flow-hint')).toContainText('风神斩')
  await page.locator(`[data-player-anchor="${target}"]`).click()
  const confirm = page.getByTestId('counter-flow-confirm')
  await expect(confirm).toBeEnabled()
  await confirm.click()
  await expect.poll(() => state.messages.filter(m => m.Cmd === 'ActionResult')
    .map(m => m.Data as {prompt_id?: string; accepted: boolean; code?: string})
    .reverse().find(r => r.prompt_id === promptId), {timeout: 10_000}).toMatchObject({accepted:true})
}

test('two redirects evade the first attacks and the final attack lands on the central recipient', async ({ page, context }, info) => {
  test.setTimeout(60_000)
  const players = [
    { name: '仲裁者', char_role: 'arbiter', camp: 'Blue' },
    { name: '暗杀者', char_role: 'assassin', camp: 'Red' },
    { name: '圣枪骑士', char_role: 'holy_lancer', camp: 'Blue' },
    { name: '瘟疫法师', char_role: 'plague_mage', camp: 'Red' },
  ]
  const scenario = await setupTestScenario({
    human_players: players,
    bot_players: [
      { name: '魔剑士', char_role: 'magic_swordsman', camp: 'Blue' },
      { name: '元素师', char_role: 'elementalist', camp: 'Red' },
    ],
    setup: { first_turn_player: 'human0', bots_paused: true, cheats: players.flatMap((_, i) => [
      { target: 'human' + i, command: 'discard', args: ['99'] },
      ...(i < 3 ? [{ target: 'human' + i, command: 'card_element', args: ['wind', '1'] }] : []),
    ]) },
  })
  const [attacker, firstResponder, secondResponder, defender] = scenario.human_player_ids as [string, string, string, string]
  const pages = [page, await context.newPage(), await context.newPage(), await context.newPage()] as const
  const views = await Promise.all(pages.map((p, i) => enterRealGame(p, scenario.room_code, players[i]!.name)))
  const monitors = await Promise.all(pages.map(watchPortraits))
  try {
    await playAttack(page, 0, firstResponder)
    const waitingArrow = page.locator('.stage-target-pointers[data-waiting="true"]')
    await expect(page.locator('[data-duel-card="target"]')).toBeVisible()
    await expect(waitingArrow, 'the waiting arrow exists but leaves the central duel readable').toHaveCSS('visibility', 'hidden')
    await expect(page.locator('[data-kind="attack"][data-hold="read"] [data-duel-card="target"]')).toBeVisible()
    await expect(pages[1].getByTestId('response-counter')).toBeEnabled()
    await counter(pages[1], views[1]!, attacker, secondResponder)
    await counter(pages[2], views[2]!, firstResponder, defender)
    const trail = page.getByTestId('completed-scene').getByTestId('strike-path')
    await expect(page.locator('[data-duel-card="source"]')).toHaveAttribute('data-stage-portrait', secondResponder)
    await expect(page.locator('[data-duel-card="target"]')).toHaveAttribute('data-stage-portrait', defender)
    await expect(trail.locator('figcaption')).toHaveText(players.slice(0, 2).map(p => p.name))
    await expect(trail.locator('[data-print]')).toHaveCount(2)
    await expect(trail).toContainText('被应战')
    const activePrint = page.getByTestId('tabletop-public-cards')
    const [past, current] = await Promise.all([trail.boundingBox(), activePrint.boundingBox()])
    expect(past && current).toBeTruthy()
    expect(past!.x + past!.width).toBeLessThanOrEqual(current!.x)
    await expect(page.locator('[data-duel-card="source"] [data-testid="combat-verdict"]')).toHaveCount(0)
    await page.screenshot({path: info.outputPath('counter-handoff.png')})
    await expect(trail).not.toContainText('被命中')
    await pages[3].getByTestId('response-take').click()
    await expect.poll(() => views[3]!.player(defender)?.hand_count, {timeout: 12_000}).toBe(2)
    const check = { centralPair: true, impact: false, printed: true, wrongPortrait: false, copies: 1 }
    const first = `counter/${firstResponder}/${secondResponder}`
    const second = `counter/${secondResponder}/${defender}`
    for (const monitor of monitors) {
      await expect.poll(() => monitor.evaluate(reader => reader.read()), { timeout: 16_000 }).toMatchObject({
        plays: {
          [`attack/${attacker}/${firstResponder}`]: check, [first]: check, [second]: check,
        },
        kept: [first, second], handoffs: [first, second],
        outcomes: expect.arrayContaining([
          expect.stringMatching(new RegExp('^' + defender + '/应战命中.*2 伤害')),
        ]),
      })
    }
    for (const view of views) {
      const events = view.messages.filter(m => m.Cmd === 'NotifyTimeline').flatMap(m => (m.Data as TimelineNotifyPayload).events)
      const damage = new Map(events.filter(e => e.settlement?.kind === 'damage').map(e => [e.event_id, e.settlement]))
      expect([...damage.values()]).toEqual([expect.objectContaining({ source_id: secondResponder, target_id: defender, final_damage: 2 })])
      expect(view.errors).toEqual([])
    }
    await expect(trail).toContainText('瘟疫法师被命中')
    await expect(trail).toContainText('摸 2 张', {timeout: 15_000})
    await expect(trail).toContainText('蓝方蓝水晶 0 → 1')
    await info.attach('portrait-relay', {
      contentType: 'application/json', body: JSON.stringify(await Promise.all(monitors.map(m => m.evaluate(r => r.read())))),
    })
    await monitors[2]!.evaluate(reader => reader.stop())
    await pages[2].setViewportSize({ width: 880, height: 440 })
    await pages[2].reload()
    for (const viewer of [page, pages[2]]) {
      await viewer.getByRole('button', { name:'回合记录', exact:true }).click()
      const book = viewer.getByRole('dialog', { name:'回合记录' })
      await book.getByRole('button', { name:'第 1 回合', exact:true }).click()
      const path = book.getByTestId('strike-path')
      await expect(path).toHaveCount(1)
      await expect(path.locator('figcaption')).toHaveText(players.map(p => p.name))
      await expect(path.locator('.strike-verb')).toHaveText(['攻击','应战','应战'])
      await expect(path.locator('.strike-arrow')).toHaveCount(3)
      await expect(path).toContainText('瘟疫法师被命中')
      await expect(path).toContainText('2 点伤害')
      await expect(path).toContainText('摸 2 张')
      await expect(path).toContainText('蓝方蓝水晶 0 → 1')
      const prints = path.getByRole('button', { name:'查看风神斩的公开牌面' })
      await expect(prints).toHaveCount(3)
      await path.scrollIntoViewIfNeeded()
      await expect(path.locator('figcaption').first()).toBeInViewport()
      await expect(path.locator('figcaption').last()).toBeInViewport()
      await expect(path).toContainText('圣击 · 治疗 +1')
      await expect(book.locator('article').filter({hasText:'圣击'})).toHaveCount(1)
      await expect(book.getByRole('heading', {name:'回合记录'})).toBeInViewport()
      if (viewer === page) await path.screenshot({path: info.outputPath('three-wind-strikes.png')})
      await viewer.screenshot({path:info.outputPath(viewer === page ? 'counter-path.png' : 'counter-path-reconnect.png')})
      await prints.nth(1).click()
      await expect(viewer.getByRole('dialog', {name:'公开牌面'})).toContainText('暗杀者 · 应战')
    }
  } finally {
    await Promise.all(monitors.map((m,i) => i === 2 ? Promise.resolve() : m.evaluate(reader => reader.stop())))
  }
})
