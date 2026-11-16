import { expect, test, type Page } from '@playwright/test'
import { attachRealGameDiagnostics, confirmCardCommit, enterRealGame, playAttack, playMagic } from '../../../helpers/realGameObserver'
import { setupTestScenario } from '../../../helpers/realTestSetup'

test.afterEach(async ({ context }, info) => attachRealGameDiagnostics(context, info))

// Start sampling before the attack. Checking the buttons only after the card
// arrives would miss an early, clickable prompt during an earlier animation.
async function observeResponseOpening(page: Page, kind: string, source: string, target: string, name: string) {
  return page.evaluateHandle(({ kind, source, target, name }) => {
    const observed = { readAt: 0, controlsAt: 0, premature: false, shifted: false }
    let startBox: DOMRect | undefined
    let frame = 0
    function sample() {
      const at = performance.now()
      const cue = document.querySelector(`[data-kind="${kind}"][data-source="${source}"][data-target="${target}"][data-hold="read"]`)
      const face = cue?.querySelector<HTMLElement>('[data-testid="tabletop-public-card"]')
      if (face && cue?.querySelectorAll('[data-duel-card]').length === 2 &&
          face.querySelector('.card-title-text')?.textContent === name &&
          face.checkVisibility({ opacityProperty: true }) && Number(getComputedStyle(face.parentElement!).opacity) === 1) {
        const box = face.getBoundingClientRect()
        if (!startBox) { startBox = box; observed.readAt = at }
        if (Math.abs(box.x - startBox.x) > 1 || Math.abs(box.y - startBox.y) > 1) observed.shifted = true
      }
      if (!observed.controlsAt) {
        const panel = document.querySelector('[data-testid="response-actions"]')
        if (panel?.checkVisibility({ opacityProperty: true, visibilityProperty: true }) && panel.getBoundingClientRect().width > 0) {
          observed.controlsAt = at
          observed.premature = !observed.readAt
        }
      }
      frame = requestAnimationFrame(sample)
    }
    sample()
    return { read: () => ({ ...observed }), stop: () => cancelAnimationFrame(frame) }
  }, { kind, source, target, name })
}

test('at 0.75× each defender gets the decision after its own centered card, including a queued counter', async ({ page, context }, info) => {
  test.setTimeout(65_000)
  const seats = [
    { name: '封印师', char_role: 'sealer', camp: 'Red' },
    { name: '神官', char_role: 'priest', camp: 'Blue' },
    { name: '神箭手', char_role: 'archer', camp: 'Red' },
  ]
  const room = await setupTestScenario({
    human_players: seats, bot_players: [{ name: '天使', camp: 'Blue', char_role: 'angel' }],
    setup: { first_turn_player: 'human0', bots_paused: true, cheats: seats.flatMap((_, i) => [
      { target: 'human'+i, command: 'discard', args: ['99'] },
      i === 2 ? { target: 'human2', command: 'card_magic', args: ['圣光','1'] }
        : { target: 'human'+i, command: 'card_element', args: ['fire','1'] },
    ]) },
  })
  const [actor, first, second] = room.human_player_ids as [string, string, string]
  const defender = await context.newPage(), recipient = await context.newPage()
  const sent: string[] = []
  recipient.on('websocket', ws => ws.on('framesent', frame => {
    const m = JSON.parse(String(frame.payload))
    if (m.Cmd === 'SubmitAction') sent.push(m.Data.action_type)
  }))
  const pages = [page, defender, recipient]
  const views = await Promise.all(pages.map((p, i) => enterRealGame(p, room.room_code, seats[i]!.name)))
  for (const p of pages) {
    await p.getByLabel('对战表现设置').click()
    await p.getByRole('combobox', { name:'演出速度' }).selectOption('0.75')
    await p.getByLabel('对战表现设置').click()
  }
  const monitors = await Promise.all([
    observeResponseOpening(defender, 'attack', actor, first, '火焰斩'),
    observeResponseOpening(recipient, 'counter', first, second, '火焰斩'),
  ])
  async function verifyOpening(i: number) {
    const monitor = monitors[i]!
    await expect.poll(() => monitor.evaluate(m => m.read().controlsAt), { timeout:20_000 }).toBeGreaterThan(0)
    const timing = await monitor.evaluate(m => m.read())
    expect(timing.premature, 'choices preceded the matching card arrival').toBe(false)
    expect(timing.shifted, 'card moved within its read interval').toBe(false)
    expect(timing.controlsAt - timing.readAt).toBeLessThan(180)
    return timing
  }
  try {
    await playAttack(page, 0, first)
    const opening = await verifyOpening(0)
    await expect(defender.getByTestId('response-take')).toBeEnabled()
    await defender.getByTestId('response-counter').click()
    await defender.getByTestId('hand-card-0').click()
    await defender.getByTestId('player-area-'+second).click()
    await defender.getByTestId('counter-flow-confirm').click()
    const redirect = await verifyOpening(1)
    await expect(recipient.getByTestId('response-take')).toBeEnabled()
    await expect(recipient.getByTestId('response-defend')).toBeEnabled()
    await expect(recipient.getByTestId('completed-scene').getByTestId('strike-path').locator('.strike-verb')).toHaveText(['攻击'])
    await expect(recipient.locator('[data-kind="counter"] [data-testid="combat-source-role"]')).toHaveText('应战方')
    const promptId = views[2]!.required?.prompt_id
    expect(promptId).toBeTruthy()
    await recipient.waitForFunction(start => performance.now() - start >= 2300, redirect.controlsAt)
    expect(views[2]!.required?.prompt_id).toBe(promptId)
    expect(views[2]!.player(second)?.hand_count).toBe(1)
    expect(sent).toEqual([])
    await info.attach('response-display-times', {body:JSON.stringify({opening,redirect}),contentType:'application/json'})

    await recipient.reload({waitUntil:'domcontentloaded'})
    const card = recipient.locator(`[data-kind="counter"][data-source="${first}"][data-target="${second}"][data-hold="read"] [data-testid="tabletop-public-card"]`)
    await expect(recipient.getByTestId('game-board')).toBeVisible()
    await expect(card).toContainText('火焰斩', { timeout: 1800 })
    // A recovered choice is immediately usable once the static card is back.
    await expect(recipient.getByTestId('response-take')).toBeEnabled({timeout:1200})
    await expect(recipient.getByTestId('response-defend')).toBeEnabled()
    await recipient.getByTestId('response-take').click()
    await expect.poll(() => views[0]!.player(second)?.hand_count).toBe(3)
    expect(sent).toHaveLength(1)
    await expect(card).toHaveCount(0)
    await recipient.getByRole('button',{name:'回合记录',exact:true}).click()
    await recipient.getByRole('button',{name:'第 1 回合',exact:true}).click()
    const path=recipient.locator('.record-book').getByTestId('strike-path')
    await expect(path).toHaveCount(1)
    await expect(path).toContainText('被命中')
    await expect(path.getByRole('button',{name:'查看火焰斩的公开牌面'})).toHaveCount(2)
    for (const v of views) expect(v.errors).toEqual([])
  } finally {
    // A reload disposes the old recipient document and its RAF.
    await monitors[0]!.evaluate(m => m.stop())
  }
})

test('both players can read the same attack past three seconds and reconnect to the pending decision', async ({ page, context }) => {
  const room = await setupTestScenario({
    human_players: [
      { name: '进攻', camp: 'Red', char_role: 'sealer' },
      { name: '防守', camp: 'Blue', char_role: 'archer' },
    ],
    bot_players: [
      { name: '圣女', camp: 'Blue', char_role: 'saintess' },
      { name: '天使', camp: 'Red', char_role: 'angel' },
    ],
    setup: { first_turn_player: 'human0', bots_paused: true, cheats: [
      { target: 'human0', command: 'discard', args: ['99'] },
      { target: 'human0', command: 'card_element', args: ['fire', '1'] },
      { target: 'human1', command: 'discard', args: ['99'] },
      { target: 'human1', command: 'card_magic', args: ['圣光', '1'] },
    ] },
  })
  const defender = await context.newPage()
  const atk = await enterRealGame(page, room.room_code, '进攻')
  await enterRealGame(defender, room.room_code, '防守')
  const target = room.human_player_ids[1]!
  await playAttack(page, 0, target)
  const reading = (view: typeof page) => view.locator('[data-kind="attack"][data-hold="read"]')
  await expect(reading(page)).toBeVisible()
  await expect(reading(defender)).toBeVisible()
  expect(atk.required?.prompt).toBeUndefined()
  expect(atk.required?.response_kind).toBe('attack')
  const started = await page.evaluate(() => performance.now())
  // Wait beyond both the minimum read (3s) and the complete unopposed attack.
  await page.waitForFunction(t => performance.now() >= t + 5_100, started)
  for (const view of [page, defender]) {
    await expect(reading(view).getByTestId('tabletop-public-card')).toContainText('火焰斩')
    await expect(reading(view).locator('[data-duel-card]')).toHaveCount(2)
  }
  await page.reload()
  await expect(reading(page).getByTestId('tabletop-public-card')).toContainText('火焰斩')
  await expect(defender.getByTestId('response-take')).toBeEnabled()
  await defender.getByTestId('response-take').click()
  await expect.poll(() => atk.player(target)?.hand_count).toBe(3)
  for (const view of [page, defender]) await expect(reading(view)).toHaveCount(0)
})

test('a passed magic missile holds only its current hop while a real receiver can respond', async ({ page, context }) => {
  test.setTimeout(60_000)
  // Only the blue player can receive the first hop. Either red seat may receive
  // the next one, depending on seating; both have a holy light to decide on.
  const roles = [
    { name: '施放者', camp: 'Red', char_role: 'archer' },
    { name: '传递者', camp: 'Blue', char_role: 'adventurer' },
    { name: '同伴', camp: 'Red', char_role: 'sealer' },
  ]
  const room = await setupTestScenario({
    human_players: roles, bot_players: [], setup: { first_turn_player: 'human0', bots_paused: true, cheats: [
      ...roles.map((_, i) => ({ target: 'human' + i, command: 'discard', args: ['99'] })),
      ...[0, 1].map(i => ({ target: 'human' + i, command: 'card_magic', args: ['魔弹', '1'] })),
      ...[0, 2].map(i => ({ target: 'human' + i, command: 'card_magic', args: ['圣光', '1'] })),
    ] },
  })
  const [caster, relay] = room.human_player_ids as [string, string, string]
  const pages = [page, await context.newPage(), await context.newPage()] as const
  const states = await Promise.all(pages.map((p, i) => enterRealGame(p, room.room_code, roles[i]!.name)))
  const held = (view: typeof page, source: string, target: string) =>
    view.locator(`[data-kind="missile"][data-source="${source}"][data-target="${target}"][data-hold="read"]`)
  async function readHop(source: string, target: string) {
    for (const view of pages) await expect(held(view, source, target).getByTestId('tabletop-public-card')).toContainText('魔弹', { timeout: 12_000 })
    const started = await page.evaluate(() => performance.now())
    await page.waitForFunction(at => performance.now() - at >= 5100, started)
    for (const [i, view] of pages.entries()) {
      await expect(held(view, source, target).locator('[data-duel-card]')).toHaveCount(2)
      const req = states[i]!.required
      expect(req?.response_kind).toBe('magic_missile')
      expect(req?.response_source_id).toBe(source)
      expect(req?.target_user_id).toBe(target)
      if (room.human_player_ids[i] !== target) {
        expect(req?.waiting).toBe(true)
        expect(req?.prompt).toBeUndefined()
      }
    }
  }
  await playMagic(page, 0)
  await readHop(caster, relay)
  const relayDecision = states[1]!.required!.prompt_id
  await pages[1].getByTestId('hand-card-0').click()
  await pages[1].getByTestId('response-counter').click()
  await confirmCardCommit(pages[1], true)
  await expect.poll(() => states[1]!.required?.response_source_id).toBe(relay)
  const second = states[1]!.required!.target_user_id
  expect(room.human_player_ids.filter(id => id !== relay)).toContain(second)
  expect(states[1]!.required!.prompt_id).not.toBe(relayDecision)
  await readHop(relay, second)
  for (const view of pages) await expect(held(view, caster, relay)).toHaveCount(0)
  const index = room.human_player_ids.indexOf(second)
  const receivingPage = pages[index]!
  await receivingPage.getByTestId('hand-card-0').click()
  await receivingPage.getByTestId('response-defend').click()
  await expect.poll(() => states[index]!.player(second)?.hand_count).toBe(0)
  for (const view of pages) await expect(held(view, relay, second)).toHaveCount(0)
  for (const state of states) expect(state.errors).toEqual([])
})
