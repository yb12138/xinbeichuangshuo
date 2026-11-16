import { expect, test, type Page } from '@playwright/test'
import { setupTestScenario } from '../../../helpers/realTestSetup'
import { chooseSpecialAction, enterRealGame, playAttack } from '../../../helpers/realGameObserver'

function watchFlight(page: Page, recipient: string, zone: string) {
  return page.evaluateHandle(({ recipient, zone }) => {
    const groups = new Set<Element>()
    let read = false, arrival = false, clean = true, frame = 0
    function sample() {
      const group = document.querySelector<HTMLElement>(`[data-testid="card-back-flight"][data-recipient="${recipient}"][data-zone="${zone}"]`)
      const seat = document.querySelector(`[data-player-anchor="${recipient}"]`)?.getBoundingClientRect()
      if (group && seat && Number(getComputedStyle(group).opacity) > .05) {
        groups.add(group)
        const cards = [...group.querySelectorAll<HTMLElement>('.back-flight__card')]
        const face = cards[0]?.getBoundingClientRect()
        clean &&= cards.length === 3 && cards.every(c => getComputedStyle(c).backgroundImage.includes('card-back.webp') && !c.textContent && !c.querySelector('img'))
        if (face && cards.length === 3) {
          const stage = group.getBoundingClientRect()
          const middle = cards[1]!.getBoundingClientRect()
          read ||= group.dataset.phase === 'read' && face.width > 40 && Math.abs(middle.left + middle.width/2 - (stage.left + stage.width/2)) < 6 &&
            group.textContent!.includes(zone === '手牌' ? '摸牌' : '精灵密仪') && group.textContent!.includes('3')
          const x = face.left + face.width/2, y = face.top + face.height/2
          arrival ||= group.dataset.phase === 'arrive' && x >= seat.left && x <= seat.right && y >= seat.top && y <= seat.bottom
        }
      }
      frame = requestAnimationFrame(sample)
    }
    sample()
    return { report: () => ({ count: groups.size, read, arrival, clean }), stop: () => cancelAnimationFrame(frame) }
  }, { recipient, zone })
}

test('purchase and Elf Ritual fan three identical backs in the center, then reach the respective portraits', async ({ page, context }, info) => {
  const room = await setupTestScenario({
    human_players: [{ name: '精灵', camp: 'Blue', char_role: 'elf_archer' }, { name: '买牌人', camp: 'Red', char_role: 'archer' }],
    bot_players: [], setup: { first_turn_player: 'human1', bots_paused: true, cheats: [
      { target: 'human0', command: 'set', args: ['gem', '1'] },
      { target: 'human1', command: 'discard', args: ['99'] },
      { target: 'human1', command: 'card_element', args: ['Fire', '1'] },
    ] },
  })
  const buyer = await context.newPage()
  const pages = [page, buyer]
  const states = await Promise.all(pages.map((p, i) => enterRealGame(p, room.room_code, i ? '买牌人' : '精灵')))
  const elfId = room.human_player_ids[0]!, buyerId = room.human_player_ids[1]!
  const elfSeat = (p: Page) => p.locator(`[data-player-anchor="${elfId}"] .character-portrait-fill`)
  for (const client of pages) await expect(elfSeat(client)).toHaveAttribute('src', '/characters/art/elf_archer.webp')
  const probes = await Promise.all(pages.flatMap(p => [watchFlight(p, buyerId, '手牌'), watchFlight(p, elfId, '祝福区')]))
  await chooseSpecialAction(buyer, '购买')
  await expect(page.getByTestId('skill-choice-docked')).toContainText('精灵密仪')
  await page.getByTestId('decision-confirm-btn').click()
  const cover = buyer.getByTestId('card-back-flight').filter({ hasText: '精灵密仪' })
  await expect(cover).toBeVisible({ timeout: 12000 })
  await expect.poll(() => cover.evaluate(el => Number(getComputedStyle(el).opacity))).toBeGreaterThan(.92)
  await buyer.screenshot({ path: info.outputPath('elf-blessings.png') })
  for (const probe of probes) {
    await expect.poll(() => probe.evaluate(p => p.report())).toEqual({ count: 1, read: true, arrival: true, clean: true })
    await probe.evaluate(p => p.stop())
  }
  for (const client of pages) {
    await expect(elfSeat(client)).toHaveAttribute('src', '/characters/forms/elf_archer_ritual_form.webp')
    await expect.poll(() => elfSeat(client).evaluate(img => (img as HTMLImageElement).naturalWidth)).toBeGreaterThan(0)
  }
  await expect(page.locator('.my-status-strip .my-status-portrait')).toHaveAttribute('src', '/characters/forms/elf_archer_ritual_form.webp')
  for (const state of states) expect(state.player(elfId)?.field?.filter(c => c.effect === 'ElfBlessing')).toHaveLength(3)
  await expect(buyer.getByTestId('completed-scene').filter({ hasText: '祝福区 ×3' })).toHaveCount(1)
  await expect(buyer.getByTestId('completed-scene').locator('[data-scene-person="'+elfId+'"] img')).toHaveAttribute('src','/characters/forms/elf_archer_ritual_form.webp')
  await buyer.reload()
  await expect(elfSeat(buyer)).toHaveAttribute('src', '/characters/forms/elf_archer_ritual_form.webp')
  await expect.poll(() => elfSeat(buyer).evaluate(img => (img as HTMLImageElement).naturalWidth)).toBeGreaterThan(0)
})

for (const seal of [false, true]) {
  test('confirmed public placement on the opposing portrait · ' + (seal ? '火之封印' : '中毒'), async ({ page, context }) => {
    const room = await setupTestScenario({
      human_players: [{ name: '施法者', camp: 'Blue', char_role: 'sealer' }, { name: '被施法者', camp: 'Red', char_role: seal ? 'arbiter' : 'archer' }],
      bot_players: [], setup: { first_turn_player: 'human0', bots_paused: true, cheats: [
        { target: 'human0', command: 'discard', args: ['99'] },
        { target: 'human1', command: 'discard', args: ['99'] },
        { target: 'human1', command: 'card_element', args: ['Fire','1'] },
        seal ? { target: 'human0', command: 'card_exclusive', args: ['sealer', 'fire_seal', '1'] }
          : { target: 'human0', command: 'card_magic', args: ['中毒', '1'] },
      ] },
    })
    const target = await context.newPage()
    const sealObserver = await enterRealGame(page, room.room_code, '施法者')
    await enterRealGame(target, room.room_code, '被施法者')
    await page.getByTestId('action-magic').click()
    if (seal) {
      await page.getByTestId('action-skill').click()
      await page.getByTestId('skill-fire_seal').click()
    } else await page.getByTestId('action-magic-card').click()
    await page.getByTestId('hand-card-0').click()
    if (seal) await page.getByTestId('skill-discard-confirm-btn').click()
    await page.locator(`[data-player-anchor="${room.human_player_ids[1]}"]`).click()
    await page.getByTestId(seal ? 'skill-target-confirm-btn' : 'action-commit-confirm').click()
    const label = seal ? '火之封印' : '中毒'
    await expect(target.locator(`[data-stage-portrait="${room.human_player_ids[1]}"]`).getByTestId('status-on-recipient')).toContainText(label, { timeout: 14000 })
    await expect(target.getByTestId('completed-scene').filter({ hasText: '放置' + label })).toHaveCount(1)
    if (seal) {
      await page.getByRole('button', { name: '不发动响应技能' }).click()
      await playAttack(target, 0, room.human_player_ids[0]!)
      await page.getByTestId('response-take').click({ timeout: 18000 })
      await expect.poll(() => sealObserver.player(room.human_player_ids[0]!)?.hand_count).toBe(2)
      await expect.poll(() => sealObserver.player(room.human_player_ids[1]!)?.field?.length ?? 0).toBe(0)
      await target.getByRole('button', { name: '回合记录' }).click()
      const book = target.getByRole('dialog', { name: '回合记录' })
      await book.getByRole('button', { name: '第 2 回合', exact: true }).click()
      const attack = book.locator('main .scene-frame').filter({ hasText: '攻击' })
      await expect(attack).toContainText('摸 2 张')
      await expect(attack.locator('.scene-backs')).toContainText('手牌 ×2')
      const sealRow = book.locator('.scene-frame').filter({ hasText: '火之封印触发' })
      await expect(sealRow).toHaveCount(1)
      await expect(sealRow).toContainText('受到 3 点法术伤害，摸 3 张牌')
      await expect(sealRow).toContainText('火之封印已移除')
      expect((await sealRow.textContent())?.match(/审判 \+1/g)).toHaveLength(1)
      await expect(sealRow.locator('.scene-backs')).toContainText('手牌 ×3')
      await expect(book.locator('main .scene-frame')).toHaveCount(2)
    }
  })
}

test('taking damage increments the arbiter’s judgment on the recipient and in the chain', async ({ page, context }) => {
  const room = await setupTestScenario({
    human_players: [{ name: '攻击者', camp: 'Blue', char_role: 'sealer' }, { name: '仲裁者', camp: 'Red', char_role: 'arbiter' }],
    bot_players: [], setup: { first_turn_player: 'human0', bots_paused: true, cheats: [
      { target: 'human0', command: 'discard', args: ['99'] },
      { target: 'human0', command: 'card_element', args: ['Fire', '1'] },
      { target: 'human1', command: 'discard', args: ['99'] },
    ] },
  })
  const defender = await context.newPage()
  const state = await enterRealGame(page, room.room_code, '攻击者')
  await enterRealGame(defender, room.room_code, '仲裁者')
  const targetId = room.human_player_ids[1]!
  await playAttack(page, 0, targetId)
  await defender.getByTestId('response-take').click()
  await expect(page.getByTestId('stage-status-fly').filter({ hasText: '审判+1' })).toBeVisible({ timeout: 15000 })
  await expect(page.getByTestId('completed-scene').filter({ hasText: '审判 +1' })).toHaveCount(1)
  expect(state.player(targetId)?.tokens?.judgment).toBe(1)
})
