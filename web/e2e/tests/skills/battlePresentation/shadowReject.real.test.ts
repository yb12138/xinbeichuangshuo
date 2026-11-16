import { expect, test, type Page } from '@playwright/test'
import type { TimelineNotifyPayload, WsMessage } from '../../../../src/network/protocol'
import { attachRealGameDiagnostics, enterRealGame, playAttack } from '../../../helpers/realGameObserver'
import { setupTestScenario } from '../../../helpers/realTestSetup'

test.afterEach(async ({ context }, info) => attachRealGameDiagnostics(context, info))

function declarations(messages: WsMessage[]) {
  return messages.flatMap(message => message.Cmd === 'NotifyTimeline' ? (message.Data as TimelineNotifyPayload).events : [])
    .filter(event => event.skill_id === 'ms_shadow_reject' && event.gameplay_type === 'skill_activated')
}

// Check the original art and the landing separately; seeing the face alone isn't a complete cast.
function observeCounterArt(page: Page, caster: string, recipient: string, faction: string) {
  return page.evaluate(({ caster, recipient, faction }) => new Promise<{ portrait: boolean; landed: boolean; printed: boolean }>(resolve => {
    let portrait = false, landed = false, printed = false
    const deadline = performance.now() + 23_000
    function sample() {
      const effect = document.querySelector<HTMLElement>('[data-testid="tabletop-play-fx"][data-skill-id="ms_shadow_reject"]')
      if (effect?.dataset.source === caster && effect?.dataset.target === recipient) {
        const art = effect.querySelector<HTMLImageElement>('.tabletop-face img')
        if (art?.complete && art.naturalWidth > 0 && art.currentSrc.endsWith('/magic_swordsman.webp') &&
            art.getBoundingClientRect().width > 12 && Number(getComputedStyle(art.parentElement!).opacity) > .1) portrait = true
        const publicCard = effect.querySelector<HTMLElement>('[data-public-card-reason="trigger"] [data-testid="tabletop-public-card"]')
        const illustration = publicCard?.querySelector<HTMLImageElement>('.card-art-image')
        if (publicCard && illustration?.naturalWidth && illustration.currentSrc.endsWith('/image/moDan.png') &&
          publicCard.querySelector('.card-title-text')?.textContent === '魔弹' &&
          publicCard.querySelector('.card-ribbon-text')?.textContent?.replace(/\s/g, '').includes('法术·水') &&
          publicCard.querySelector('.card-fate-seal')?.textContent?.trim() === faction &&
          publicCard.textContent?.includes('视为攻击') &&
          publicCard.checkVisibility({ opacityProperty: true }) && publicCard.getBoundingClientRect().width >= 70) printed = true
        const mark = effect.querySelector<SVGGraphicsElement>('.tabletop-fx__stamp[data-anchor="duel-target"] [data-insignia="crescent"]')
        const target = effect.querySelector<HTMLElement>('[data-duel-card="target"]')
        const targetPortrait = target?.querySelector<HTMLImageElement>('[data-testid="tabletop-target-art"]')
        const targetBounds = targetPortrait?.currentSrc.endsWith('/archer.webp') ? target?.getBoundingClientRect() : undefined
        const center = mark?.getBoundingClientRect()
        if (mark && center && center.width > 3 && targetBounds && mark.checkVisibility({ opacityProperty: true })) {
          const x = center.x + center.width / 2, y = center.y + center.height / 2
          if (x >= targetBounds.left && x <= targetBounds.right && y >= targetBounds.top && y <= targetBounds.bottom) landed = true
        }
      }
      if ((portrait && landed && printed) || performance.now() >= deadline) resolve({ portrait, landed, printed })
      else requestAnimationFrame(sample)
    }
    sample()
  }), { caster, recipient, faction })
}

test('shadow reject reveals its crescent only on a committed off-turn magic bullet counter', async ({ page, context }, info) => {
  const room = await setupTestScenario({
    human_players: [
      { name: '封印师', char_role: 'sealer', camp: 'Red' },
      { name: '魔剑士', char_role: 'magic_swordsman', camp: 'Blue' },
      { name: '神箭手', char_role: 'archer', camp: 'Red' },
    ], bot_players: [],
    setup: { first_turn_player: 'human0', bots_paused: true, cheats: [
      { target: 'human0', command: 'discard', args: ['99'] },
      { target: 'human1', command: 'discard', args: ['99'] },
      { target: 'human2', command: 'discard', args: ['99'] },
      { target: 'human0', command: 'card_element', args: ['thunder', '1'] },
      { target: 'human1', command: 'card_magic', args: ['魔弹', '1'] },
      // Keep the final recipient's genuine take/defend decision open during review.
      { target: 'human2', command: 'card_magic', args: ['圣光', '1'] },
    ] },
  })
  const counterPage = await context.newPage()
  const recipientPage = await context.newPage()
  const attacker = await enterRealGame(page, room.room_code, '封印师')
  const counter = await enterRealGame(counterPage, room.room_code, '魔剑士')
  const recipient = await enterRealGame(recipientPage, room.room_code, '神箭手')
  const swordsman = room.human_player_ids[1]!, target = room.human_player_ids[2]!
  const opponents = [attacker, recipient]
  const allPages = [page, counterPage, recipientPage]
  const allViews = [attacker, counter, recipient]
  const start = opponents.map(view => view.messages.length)
  await playAttack(page, 0, swordsman)
  await expect(counterPage.getByTestId('response-counter')).toBeVisible()
  const physical = counter.player(swordsman)!.hand!.find(card => card.name === '魔弹')!
  const candidate = physical.id
  expect(physical).toMatchObject({ type: 'Magic', element: 'Water', faction: '幻' })
  expect(counter.required?.prompt?.counter_card_ids).toEqual([candidate])
  expect(counter.required?.prompt?.counter_target_ids).toContain(target)
  await counterPage.getByTestId('response-counter').click()
  await counterPage.getByTestId('hand-card-0').click()
  await counterPage.getByTestId('player-area-' + target).click()
  // Selecting both a card and a target still leaves all payments and identities private.
  for (const [i, opponent] of opponents.entries()) {
    await expect.poll(() => opponent.required?.waiting && opponent.required.target_user_id === swordsman).toBe(true)
    expect(opponent.required?.prompt).toBeUndefined()
    expect(opponent.player(swordsman)?.hand || []).toHaveLength(0)
    const waitingWire = JSON.stringify(opponent.messages.slice(start[i]))
    expect(waitingWire).not.toContain(JSON.stringify(candidate))
    expect(waitingWire).not.toContain('使用【魔弹】应战')
  }
  for (const view of allViews) expect(declarations(view.messages)).toHaveLength(0)
  for (const view of allPages) {
    await expect(view.locator('[data-skill-id="ms_shadow_reject"]')).toHaveCount(0)
    await expect(view.getByTestId('tabletop-public-card').filter({ hasText: '魔弹' })).toHaveCount(0)
    await expect(view.locator('.scene-print').filter({ hasText: '魔弹' })).toHaveCount(0)
  }
  const painted = Promise.all(allPages.map(view => observeCounterArt(view, swordsman, target, physical.faction!)))
  await counterPage.getByTestId('counter-flow-confirm').click()
  // The declaration, original attack verdict and public counter each have a read window.
  await expect(recipientPage.getByTestId('response-take')).toBeVisible({ timeout: 18_000 })
  expect(recipient.required?.prompt?.attacker_id).toBe(swordsman)
  // Read an already public card while the other seat decides. The receiving
  // player may commit right away; the journal remains pinned to that print.
  const reader = page.getByTestId('stage-public-card-reader')
  await page.getByRole('button',{name:'回合记录',exact:true}).click()
  const book=page.getByRole('dialog',{name:'回合记录'})
  await book.locator('.scene-print').first().click()
  const pinned = await reader.locator('.card-title-text').textContent()
  await recipientPage.getByTestId('response-take').click()
  await expect.poll(() => recipient.player(target)?.hand_count).toBe(3)
  await expect(reader.locator('.card-title-text')).toHaveText(pinned!)
  await reader.getByRole('button', { name: '关闭牌面' }).click()
  const paintedViews = await painted
  expect(paintedViews, 'both opponents and the acting player see the swordsman portrait and a crescent on the new recipient’s center portrait')
    .toEqual(allPages.map(() => ({ portrait: true, landed: true, printed: true })))
  for (const view of allViews) {
    const declared = declarations(view.messages)
    expect(declared).toHaveLength(1)
    expect(declared[0]).toMatchObject({ actor_user_id: swordsman, target_user_ids: [target] })
    const flows = view.messages.flatMap(m => m.Cmd === 'NotifyTimeline' ? (m.Data as TimelineNotifyPayload).action_flows || [] : [])
    const attached = flows.flatMap(flow => flow.nodes || []).filter(node => node.skill_id === 'ms_shadow_reject')
      .flatMap(node => node.public_cards || []).filter(entry => entry.reason === 'trigger')
    expect(attached.length).toBeGreaterThan(0)
    for (const entry of attached) expect(entry.card).toMatchObject({ id: candidate, name: '魔弹', element: 'Water', type: 'Magic', faction: physical.faction })
  }
  await expect.poll(() => counter.player(swordsman)?.hand_count).toBe(0)
  const inspect = book.locator('.scene-frame').filter({hasText:'暗影抗拒'}).getByRole('button',{name:'查看魔弹的公开牌面'})
  await inspect.first().click()
  await expect(reader).toBeVisible()
  const openedCard = reader.getByTestId('stage-public-card-art')
  await expect(openedCard.locator('.card-title-text')).toHaveText('魔弹')
  await expect(openedCard.locator('.card-art-image')).toHaveAttribute('src', '/image/moDan.png')
  await expect(openedCard.locator('.card-ribbon-text')).toContainText(/法术\s*·\s*水/)
  await expect(openedCard.locator('.card-fate-seal')).toHaveText(physical.faction!)
  await expect(reader).toContainText('视为攻击')
  await expect(reader).toContainText('暗影抗拒')
  await page.getByRole('button', { name: '关闭牌面' }).click()
  await expect(reader).toHaveCount(0)
  for (const view of allViews) expect(view.errors).toEqual([])
  await info.attach('live-cast-evidence', { body: JSON.stringify([{
    id: 'ms_shadow_reject', presentation: 'magic_bullet_counter_to_selected_enemy', source: 'live_engine_browser',
    views: ['attacker', 'swordsman', 'recipient'], candidate_private_until_commit: true,
  }]), contentType: 'application/json' })
})
