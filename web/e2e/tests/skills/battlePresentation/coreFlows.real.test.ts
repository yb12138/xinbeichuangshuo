import { expect, test, type Page } from '@playwright/test'
import { setupTestScenario, type ScenarioCheat } from '../../../helpers/realTestSetup'
import { attachRealGameDiagnostics, chooseNumericValue, chooseSpecialAction, confirmCardCommit, enterRealGame, playAttack, playMagic } from '../../../helpers/realGameObserver'

test.afterEach(async ({ context }, info) => attachRealGameDiagnostics(context, info))

const clearHand = (target: string): ScenarioCheat => ({ target, command: 'discard', args: ['99'] })
const cards = (target: string, element: string, count: number): ScenarioCheat => ({ target, command: 'card_element', args: [element, String(count)] })
const magic = (target: string, name: string, count = 1): ScenarioCheat => ({ target, command: 'card_magic', args: [name, String(count)] })
const set = (target: string, field: string, value: number): ScenarioCheat => ({ target, command: 'set', args: [field, String(value)] })

async function twoPlayers(page: Page, cheats: ScenarioCheat[]) {
  const scenario = await setupTestScenario({
    human_players: [
      { name: 'Flow Attacker', camp: 'Red', char_role: 'sealer' },
      { name: 'Flow Defender', camp: 'Blue', char_role: 'archer' },
    ], bot_players: [],
    setup: { first_turn_player: 'human0', bots_paused: true, cheats: [clearHand('human0'), clearHand('human1'), ...cheats] },
  })
  const defender = await page.context().newPage()
  const attackerState = await enterRealGame(page, scenario.room_code, 'Flow Attacker')
  const defenderState = await enterRealGame(defender, scenario.room_code, 'Flow Defender')
  return { scenario, defender, attackerState, defenderState, attackerId: scenario.human_player_ids[0]!, defenderId: scenario.human_player_ids[1]! }
}

test('attack → take → forced draw → overflow discard → morale loss against real engine', async ({ page }, info) => {
  const game = await twoPlayers(page, [cards('human0', 'fire', 1), cards('human1', 'water', 5)])
  const before = game.defenderState.state!.morale_blue
  await page.getByTestId('action-attack').click()
  const attackCard = page.getByTestId('hand-card-0')
  await expect(attackCard).toHaveAttribute('tabindex', '0')
  await attackCard.focus()
  await attackCard.press('Enter')
  const targetSeat = page.getByTestId(`player-area-${game.defenderId}`)
  await expect(targetSeat).toHaveAttribute('tabindex', '0')
  await targetSeat.focus()
  await targetSeat.press('Space')
  await page.getByTestId('action-commit-confirm').focus()
  await page.getByTestId('action-commit-confirm').press('Enter')
  await expect(game.defender.getByTestId('response-take')).toBeEnabled()
  const pending = game.defenderState.required?.prompt_id
  await game.defender.waitForTimeout(4_000)
  expect(game.defenderState.required?.prompt_id).toBe(pending)
  expect(game.defenderState.player(game.defenderId)?.hand_count).toBe(5)
  await game.defender.getByTestId('response-take').click()
  await expect.poll(() => game.defenderState.player(game.defenderId)?.hand_count).toBe(7)
  await expect(game.defender.getByTestId('prompt-confirm-btn')).toBeVisible()
  await game.defender.getByTestId('hand-card-0').click()
  await game.defender.getByTestId('prompt-confirm-btn').click()
  await expect.poll(() => game.defenderState.player(game.defenderId)?.hand_count).toBe(6)
  await expect.poll(() => game.defenderState.state?.morale_blue).toBe(before - 1)
  const discard = page.getByTestId('tabletop-discard')
  await expect(discard).toBeVisible({timeout:15_000})
  await expect(discard).toContainText('1 张')
  await expect(discard.getByTestId('discard-card')).toHaveCount(1)
  await expect(discard.getByTestId('discard-card')).toHaveAttribute('data-face', 'back')
  await page.screenshot({path:info.outputPath('hidden-discard.png')})
  await expect(page.getByTestId('morale-change')).toContainText(`${before} → ${before - 1}`,{timeout:12_000})
  const score = await page.locator('[data-camp-anchor="Blue:morale"]').boundingBox()
  const badge = await page.getByTestId('morale-change').boundingBox()
  expect(score && badge).toBeTruthy()
  expect(Math.abs((badge!.x + badge!.width / 2) - (score!.x + score!.width / 2))).toBeLessThan(8)
  expect(Math.abs(badge!.y - score!.y - score!.height)).toBeLessThan(14)
  await page.screenshot({path:info.outputPath('morale-loss.png')})
  await page.getByRole('button',{name:'回合记录',exact:true}).click()
  await page.getByRole('button',{name:'第 1 回合',exact:true}).click()
  const hit=page.locator('.record-book .scene-frame').filter({hasText:'火焰斩'}).filter({hasText:'命中'})
  await expect(hit).toContainText('暗弃 ×1')
  await expect(hit).toContainText('手牌 ×2')
  await expect(hit).toContainText('蓝方士气 15 → 14')
  expect(game.defenderState.errors).toEqual([])
})

test('healing resistance selects one point, preserves hit and draws only remaining damage', async ({ page }) => {
  const game = await twoPlayers(page, [cards('human0', 'fire', 1), cards('human1', 'water', 3), set('human1', 'heal', 2)])
  await playAttack(page, 0, game.defenderId)
  await game.defender.getByTestId('response-take').click()
  await expect(game.defender.getByTestId('numeric-option-1')).toBeVisible()
  await chooseNumericValue(game.defender, 1)
  await expect.poll(() => game.defenderState.player(game.defenderId)?.heal).toBe(1)
  await expect.poll(() => game.defenderState.player(game.defenderId)?.hand_count).toBe(4)
  await expect.poll(() => game.attackerState.state?.stones_red[0]).toBe(1)
  expect(game.defenderState.errors).toEqual([])
})

test('healing to zero preserves the hit and the reward on the same portrait scene', async ({page}) => {
  const game=await twoPlayers(page,[cards('human0','fire',1),cards('human1','water',1),set('human1','heal',2)])
  await playAttack(page,0,game.defenderId)
  await game.defender.getByTestId('response-take').click()
  await chooseNumericValue(game.defender,2)
  await expect.poll(()=>game.attackerState.state?.stones_red[0]).toBe(1)
  await page.getByRole('button',{name:'回合记录',exact:true}).click()
  await page.getByRole('button',{name:'第 1 回合',exact:true}).click()
  const hit=page.locator('.record-book .scene-frame').filter({hasText:'治疗抵御至 0'})
  await expect(hit).toHaveCount(1)
  await expect(hit).toContainText('命中')
  await expect(hit.getByRole('button',{name:'查看火焰斩的公开牌面'})).toHaveCount(1)
  expect(game.defenderState.player(game.defenderId)?.hand_count).toBe(1)
})

test('reload restores the same healing decision and private cards without replaying effects', async ({ page }) => {
  const game = await twoPlayers(page, [cards('human0', 'fire', 1), cards('human1', 'water', 3), set('human1', 'heal', 2)])
  await playAttack(page, 0, game.defenderId)
  await game.defender.getByTestId('response-take').click()
  await expect(game.defender.getByTestId('numeric-option-1')).toBeVisible()
  const promptId = game.defenderState.required!.prompt_id
  const cardIds = game.defenderState.player(game.defenderId)!.hand!.map(card => card.id)
  const oldMessageCount = game.defenderState.messages.length

  await game.defender.reload()
  await expect(game.defender.getByTestId('game-board')).toBeVisible()
  await expect.poll(() => game.defenderState.messages.slice(oldMessageCount).some(message =>
    message.Cmd === 'NotifyTimeline' && (message.Data as { is_replay?: boolean }).is_replay === true,
  )).toBe(true)
  await expect.poll(() => game.defenderState.required?.prompt_id).toBe(promptId)
  await expect(game.defender.getByTestId('numeric-option-1')).toBeVisible()
  expect(game.defenderState.player(game.defenderId)!.hand!.map(card => card.id)).toEqual(cardIds)
  expect(game.defenderState.player(game.attackerId)!.hand ?? []).toEqual([])
  expect(game.defenderState.player(game.defenderId)!.heal).toBe(2)
  // Replay reconstructs static history; transient results must not restart.
  await expect(game.defender.locator('.stage-chip')).toHaveCount(0)
  await expect(game.defender.getByTestId('stage-hand-flight')).toHaveCount(0)
  await expect(game.defender.getByTestId('stage-impact')).toHaveCount(0)
  // After explicitly accepting the hit, the remaining choice is healing.
  // Both views should keep the source
  // card in its reading pose, including on the freshly reconnected defender.
  const read = (view: Page) => view.locator('[data-kind="attack"][data-hold="read"]').getByTestId('tabletop-public-card')
  await expect(read(game.defender)).toContainText('火焰斩')
  const start = await page.evaluate(() => performance.now())
  await page.waitForFunction(t => performance.now() >= t + 5_000, start)
  await expect(read(page)).toContainText('火焰斩')
  await expect(read(game.defender)).toContainText('火焰斩')

  await chooseNumericValue(game.defender, 1)
  await expect.poll(() => game.defenderState.player(game.defenderId)?.heal).toBe(1)
  await expect.poll(() => game.defenderState.player(game.defenderId)?.hand_count).toBe(4)
  await expect(read(game.defender)).toHaveCount(0)
  expect(game.defenderState.errors).toEqual([])
})

test('two consecutive action-hub reloads restore the same prompt and allow a purchase', async ({ page }) => {
  const game = await twoPlayers(page, [cards('human0', 'fire', 1), cards('human1', 'water', 1)])
  await expect(page.getByTestId('action-special')).toBeVisible()
  const promptId = game.attackerState.required!.prompt_id
  const cardIds = game.attackerState.player(game.attackerId)!.hand!.map(card => card.id)
  for (let reload = 0; reload < 2; reload++) {
    const marker = game.attackerState.messages.length
    await page.reload()
    await expect(page.getByTestId('game-board')).toBeVisible()
    // Require a fresh server prompt each time, not the observer's prior value.
    await expect.poll(() => game.attackerState.messages.slice(marker).some(message => {
      if (message.Cmd !== 'RequireAction') return false
      const data = message.Data as { prompt_id?: string; waiting?: boolean }
      return data.prompt_id === promptId && !data.waiting
    })).toBe(true)
    await expect(page.getByTestId('action-special')).toBeVisible()
    expect(game.attackerState.player(game.attackerId)!.hand!.map(card => card.id)).toEqual(cardIds)
    expect(game.attackerState.player(game.defenderId)!.hand ?? []).toEqual([])
  }
  await chooseSpecialAction(page, '购买')
  await expect.poll(() => game.attackerState.player(game.attackerId)?.hand_count).toBe(4)
  await expect.poll(() => game.attackerState.state?.stones_red.reduce((sum, value) => sum + value, 0)).toBe(2)
  await expect.poll(() => game.attackerState.state?.turn_player_id !== game.attackerId).toBe(true)
  await page.getByText('回合记录', { exact: true }).click()
  await page.getByRole('button',{name:'第 1 回合',exact:true}).click()
  const record = page.locator('.record-book .scene-frame').filter({ hasText: '购买' })
  await expect(record).toHaveCount(1)
  const summary = await record.innerText()
  expect(summary).toContain('手牌 ×3')
  await page.reload()
  await page.getByRole('button',{name:'回合记录',exact:true}).click()
  await page.getByRole('button',{name:'第 1 回合',exact:true}).click()
  await expect(record).toHaveCount(1)
  await expect.poll(()=>record.innerText()).toBe(summary)
  expect(game.attackerState.errors).toEqual([])
})

test('holy light defense consumes the actual response card and causes no damage draw', async ({ page }) => {
  const game = await twoPlayers(page, [cards('human0', 'fire', 1), magic('human1', '圣光'), cards('human1', 'water', 2)])
  await playAttack(page, 0, game.defenderId)
  await expect(game.defender.getByTestId('response-defend')).toBeVisible()
  await expect(game.defender.getByTestId('hand-card-0')).toHaveClass(/selectable/)
  await game.defender.getByTestId('hand-card-0').click()
  await expect(game.defender.getByTestId('hand-card-0')).toHaveClass(/selected/)
  await game.defender.getByTestId('response-defend').click()
  await expect.poll(() => game.defenderState.player(game.defenderId)?.hand_count).toBe(2)
  expect(game.attackerState.state!.stones_red[0]).toBe(0)
  expect(game.defenderState.errors).toEqual([])
})

test('magic missile relays 2→3 to the next enemy and enters healing resistance', async ({ page }) => {
  const scenario = await setupTestScenario({
    human_players: [{ name: 'Missile Caster', camp: 'Red', char_role: 'archer' }, { name: 'Missile Relay', camp: 'Blue', char_role: 'adventurer' }, { name: 'Missile Witness', camp: 'Red', char_role: 'sealer' }], bot_players: [],
    setup: { first_turn_player: 'human0', bots_paused: true, cheats: [clearHand('human0'), clearHand('human1'), clearHand('human2'), magic('human0', '魔弹'), cards('human0', 'water', 1), magic('human1', '魔弹'), cards('human1', 'water', 1), cards('human2', 'water', 1), set('human0', 'heal', 1), set('human2', 'heal', 1)] },
  })
  const relay = await page.context().newPage()
  const witnessPage = await page.context().newPage()
  const caster = await enterRealGame(page, scenario.room_code, 'Missile Caster')
  const relayer = await enterRealGame(relay, scenario.room_code, 'Missile Relay')
  const witness = await enterRealGame(witnessPage, scenario.room_code, 'Missile Witness')
  // Observe both legs from the same seat. A drawn SVG trail must travel on
  // each leg, including when another player supplies the relay card.
  const travellingMissile = (from: string) => page.waitForFunction(source => {
    for (const cue of document.querySelectorAll<HTMLElement>('[data-testid="tabletop-play-fx"][data-kind="missile"]')) {
      if (cue.dataset.source !== source || !cue.querySelector('.tabletop-fx__trail')) continue
      return cue.dataset.target
    }
    return null
  }, from, { timeout: 10_000 }).then(handle => handle.jsonValue())
  const firstFlight = travellingMissile(scenario.human_player_ids[0]!)
  await playMagic(page, 0)
  await expect(relay.getByTestId('response-counter')).toBeVisible()
  await expect(relay.getByTestId('hand-card-0')).toHaveClass(/selectable/)
  await relay.getByTestId('hand-card-0').click()
  await expect(relay.getByTestId('hand-card-0')).toHaveClass(/selected/)
  await relay.getByTestId('response-counter').click()
  await confirmCardCommit(relay, true)
  expect(await firstFlight).toBe(scenario.human_player_ids[1])
  await expect(page.locator(`[data-stage-portrait="${scenario.human_player_ids[1]}"]`).getByTestId('combat-verdict')).toContainText('魔弹传递威力 +1', { timeout: 10_000 })
  // The server selects the next receiver; the relay does not choose an arbitrary seat.
  // Real room seating interleaves teams; either Red seat can be the next enemy.
  const recipients = [{ page, observer: caster, id: scenario.human_player_ids[0]! }, { page: witnessPage, observer: witness, id: scenario.human_player_ids[2]! }]
  const receiver = () => recipients.find(r => r.observer.required?.target_user_id === r.id && !r.observer.required?.waiting)
  await expect.poll(() => receiver()?.id).toBeTruthy()
  const target = receiver()!
  await target.page.getByTestId('response-take').click()
  await expect(target.page.getByTestId('numeric-option-1')).toBeVisible({ timeout: 12_000 })
  const source = scenario.human_player_ids[1]!
  const held = page.locator(`[data-kind="missile"][data-source="${source}"][data-target="${target.id}"][data-hold="read"]`)
  await expect(held.getByTestId('tabletop-public-card')).toContainText('魔弹', { timeout: 10_000 })
  // The receiver confirmed take and can now spend a heal. Expect the
  // second flight only after answering this choice.
  const nextFlight = travellingMissile(source)
  await chooseNumericValue(target.page, 1)
  expect(await nextFlight).toBe(target.id)
  await expect(page.locator(`[data-stage-portrait="${target.id}"]`).getByTestId('combat-verdict')).toContainText('承受魔弹3 − 治疗 1 = 2 伤害', { timeout: 10_000 })
  await expect.poll(() => target.observer.player(target.id)?.hand_count).toBe(3)
  await expect.poll(() => target.observer.player(target.id)?.heal).toBe(0)
  await page.getByRole('button',{name:'回合记录',exact:true}).click()
  await page.getByRole('button',{name:'第 1 回合',exact:true}).click()
  const hops=page.locator('.record-book .scene-frame').filter({has:page.getByRole('button',{name:'查看魔弹的公开牌面'})})
  await expect(hops).toHaveCount(2)
  for (const [i,expected] of [[scenario.human_player_ids[0]!,source],[source,target.id]].entries()) {
    const hop=hops.nth(i)
    expect(await hop.locator('[data-scene-person]').evaluateAll(els=>els.map(el=>el.getAttribute('data-scene-person')))).toEqual(expected)
    await expect(hop).toContainText('威力 '+(2+i))
  }
  await expect(hops.nth(0)).toContainText('魔弹传递')
  await expect(hops.nth(1)).toContainText('承受魔弹')
  expect(caster.errors).toEqual([])
  expect(relayer.errors).toEqual([])
  expect(witness.errors).toEqual([])
})

test('two purchases fund synthesis: public stones pay for cup and enemy morale loss', async ({ page }) => {
  const roles = ['sealer', 'archer', 'berserker', 'adventurer']
  const names = roles.map((_, i) => `Economy ${i}`)
  const scenario = await setupTestScenario({
    human_players: roles.map((role, i) => ({ name: names[i]!, camp: i < 3 ? 'Red' : 'Blue', char_role: role })), bot_players: [],
    setup: { first_turn_player: 'human0', bots_paused: true, cheats: roles.flatMap((_, i) => [clearHand(`human${i}`), cards(`human${i}`, 'fire', 1)]) },
  })
  const pages = [page, ...await Promise.all(roles.slice(1).map(() => page.context().newPage()))]
  const observers = await Promise.all(pages.map((p, i) => enterRealGame(p, scenario.room_code, names[i]!)))
  const purchased = new Set<string>()
  let synthesized = false
  // Room seating is derived by the real server, including team interleaving.
  for (let step = 0; step < roles.length + 1 && !synthesized; step++) {
    const current = observers[0]!.state!.turn_player_id
    const index = scenario.human_player_ids.indexOf(current)
    expect(index).toBeGreaterThanOrEqual(0)
    const red = index < 3
    if (red && purchased.size >= 2) {
      await chooseSpecialAction(pages[index]!, '合成')
      await expect.poll(() => observers[index]!.state?.cups_red).toBe(1)
      await expect.poll(() => observers[index]!.state?.morale_blue).toBe(14)
      await expect.poll(() => observers[index]!.state?.stones_red.reduce((a, b) => a + b, 0)).toBe(1)
      await expect.poll(() => observers[index]!.player(current)?.hand_count).toBe(4)
      synthesized = true
    } else {
      await chooseSpecialAction(pages[index]!, '购买')
      await expect.poll(() => observers[index]!.player(current)?.hand_count).toBe(4)
      if (red) purchased.add(current)
      await expect.poll(() => observers[0]!.state?.turn_player_id !== current).toBe(true)
    }
  }
  expect(synthesized).toBe(true)
  observers.forEach(observer => expect(observer.errors).toEqual([]))
})

test('extraction moves chosen team stones to personal energy without drawing cards', async ({ page }) => {
  const scenario = await setupTestScenario({
    human_players: [{ name: 'Buy First', camp: 'Red', char_role: 'sealer' }, { name: 'Extract Next', camp: 'Red', char_role: 'archer' }, { name: 'Blue Observer', camp: 'Blue', char_role: 'adventurer' }], bot_players: [],
    setup: { first_turn_player: 'human0', bots_paused: true, cheats: [clearHand('human0'), cards('human0', 'fire', 1), clearHand('human1'), cards('human1', 'fire', 1), clearHand('human2'), cards('human2', 'water', 1)] },
  })
  const second = await page.context().newPage()
  const blue = await page.context().newPage()
  await enterRealGame(page, scenario.room_code, 'Buy First')
  const observer = await enterRealGame(second, scenario.room_code, 'Extract Next')
  await enterRealGame(blue, scenario.room_code, 'Blue Observer')
  await chooseSpecialAction(page, '购买')
  await expect.poll(() => observer.state?.turn_player_id !== scenario.human_player_ids[0]).toBe(true)
  if (observer.state!.turn_player_id === scenario.human_player_ids[2]) {
    await chooseSpecialAction(blue, '购买')
  }
  await expect.poll(() => observer.state?.turn_player_id).toBe(scenario.human_player_ids[1])
  await chooseSpecialAction(second, '提炼')
  await expect(second.getByTestId('extract-option-0')).toBeVisible()
  await second.getByTestId('extract-option-0').click()
  await second.getByTestId('prompt-confirm-btn').click()
  await expect.poll(() => { const p = observer.player(scenario.human_player_ids[1]!); return (p?.gem ?? 0) + (p?.crystal ?? 0) }).toBe(1)
  expect(observer.player(scenario.human_player_ids[1]!)?.hand_count).toBe(1)
  await expect.poll(() => observer.state?.stones_red.reduce((a, b) => a + b, 0)).toBe(1)
  expect(observer.errors).toEqual([])
})
