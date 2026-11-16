import { expect, test, type Page } from '@playwright/test'
import type { TimelineNotifyPayload } from '../../../../src/network/protocol'
import { attachRealGameDiagnostics, enterRealGame, playAttack } from '../../../helpers/realGameObserver'
import { setupTestScenario } from '../../../helpers/realTestSetup'

test.afterEach(async ({ context }, info) => attachRealGameDiagnostics(context, info))

// Watch the defender's real board, including any extra cues that would fly after
// the original attack. A causal target in the wire is not a visual destination.
function observeCasts(page: Page, actor: string, victim: string, attackArt: string) {
  return page.evaluateHandle(({ actor, victim, attackArt }) => {
    const attacks = new Set<Element>(), casts = new Set<Element>()
    let frame = 0, active = false, aimedOrFlew = false, detachedFury = false
    let portrait = false, gathering = false, formed = false, attackToVictim = false, printedCard = false
    let visibleEcho = false, modifier = false
    const attackPoses = new Set<string>()
    function sample() {
      active = false
      for (const cue of document.querySelectorAll<HTMLElement>('[data-testid="tabletop-play-fx"]')) {
        modifier ||= !!cue.querySelector('[data-public-card-reason="played"] .attack-card-modifier')?.textContent?.includes('狂化')
        if (cue.dataset.kind === 'attack') {
          attacks.add(cue)
          const printed = cue.querySelector<HTMLElement>('[data-testid="tabletop-public-card"]')
          const card = printed?.querySelector<HTMLImageElement>('.card-art-image')
          if (printed && card?.naturalWidth && card.currentSrc === attackArt && printed.checkVisibility({ opacityProperty: true }) &&
            printed.getBoundingClientRect().width >= 70) printedCard = true
          const slash = cue.querySelector<HTMLElement>('.tabletop-face [data-testid="berserker-slash-portrait"]')
          if (slash?.dataset.pose && slash.checkVisibility({ opacityProperty: true }) && slash.getBoundingClientRect().height > 20) attackPoses.add(slash.dataset.pose)
          if (cue.dataset.source === actor && cue.dataset.target === victim && cue.querySelector('.tabletop-fx__trail')) {
            attackToVictim = true
            if (cue.dataset.phase === 'release' && [...cue.querySelectorAll('.tabletop-fx__afterimage')].some(echo =>
              echo.checkVisibility({ opacityProperty: true }) && echo.getBoundingClientRect().width > 2)) visibleEcho = true
          }
        }
        if (cue.dataset.skillId !== 'berserker_frenzy') continue
        casts.add(cue)
        active = true
        if (cue.dataset.source !== actor || cue.dataset.target !== actor) detachedFury = true
        if (cue.querySelector('.tabletop-fx__trail, .tabletop-fx__aim')) aimedOrFlew = true
        const face = cue.querySelector<HTMLImageElement>('img[data-testid="tabletop-card-art"]')
        if (face?.naturalWidth && face.currentSrc.endsWith('/berserker.webp') &&
          Number(getComputedStyle(face.closest('.tabletop-face')!).opacity) > .5) portrait = true
        if (cue.querySelector('.tabletop-fx__stamp[data-anchor="seat"]')) detachedFury = true
        const stamp = cue.querySelector<SVGGElement>('.tabletop-face .tabletop-face__local-ink .tabletop-fx__stamp[data-anchor="portrait"]')
        const thread = stamp?.querySelector('[data-brush="rising-fury"] .fury-thread')
        const point = stamp?.getScreenCTM()
        const bounds = face?.closest('.tabletop-face')?.getBoundingClientRect()
        if (!stamp || !thread || !point || !bounds || Number(getComputedStyle(stamp).opacity) < .05) continue
        if (point.e < bounds.left || point.e > bounds.right || point.f < bounds.top || point.f > bounds.bottom) detachedFury = true
        const offset = Number(thread.getAttribute('stroke-dashoffset'))
        if (cue.dataset.phase === 'charge' && offset > .1) gathering = true
        if (gathering && offset < .03 && cue.dataset.phase === 'arrival') formed = true
      }
      frame = requestAnimationFrame(sample)
    }
    sample()
    return {
      read: () => ({ modifier, attacks: attacks.size, casts: casts.size, attackToVictim, visibleEcho, attackPoses: [...attackPoses], printedCard, active, aimedOrFlew, detachedFury, portrait, gathering, formed }),
      stop: () => cancelAnimationFrame(frame),
    }
  }, { actor, victim, attackArt })
}

test('Frenzy shares the attack animation and chain row while preserving its boosted damage', async ({ page, context }, info) => {
  const room = await setupTestScenario({
    human_players: [{ name: '狂战士', camp: 'Red', char_role: 'berserker' }, { name: '神箭手', camp: 'Blue', char_role: 'archer' }],
    bot_players: [
      { name: '剑圣', camp: 'Red', char_role: 'blade_master' }, { name: '圣女', camp: 'Blue', char_role: 'saintess' },
      { name: '天使', camp: 'Blue', char_role: 'angel' }, { name: '魔法少女', camp: 'Red', char_role: 'magical_girl' },
    ],
    setup: { first_turn_player: 'human0', bots_paused: true, cheats: [
      { target: 'human0', command: 'discard', args: ['99'] }, { target: 'human0', command: 'card_element', args: ['Fire', '1'] },
      { target: 'human1', command: 'discard', args: ['99'] }, { target: 'human1', command: 'set', args: ['heal', '0'] },
    ] },
  })
  const actor = room.human_player_ids[0]!, victim = room.human_player_ids[1]!
  const defenderPage = await context.newPage()
  const attacker = await enterRealGame(page, room.room_code, '狂战士')
  const defender = await enterRealGame(defenderPage, room.room_code, '神箭手')
  const printed = attacker.player(actor)!.hand![0]!.damage
  expect(printed).toBeGreaterThan(0)
  const attackArt = await page.getByTestId('hand-card-0').locator('img').first().evaluate((img: HTMLImageElement) => img.currentSrc)
  const observed = await observeCasts(defenderPage, actor, victim, attackArt)
  await playAttack(page, 0, victim)
  await defenderPage.getByTestId('response-take').click()
  // Only one card was held, so the conditional second point of Fury cannot apply.
  await expect.poll(() => defender.player(victim)?.hand_count).toBe(printed + 1)
  const timeline = defender.messages.filter(m => m.Cmd === 'NotifyTimeline').map(m => m.Data as TimelineNotifyPayload)
  const flows = timeline.flatMap(packet => packet.action_flows || [])
  const nodes = flows.flatMap(flow => flow.nodes || []).filter(node => node.skill_id === 'berserker_frenzy')
  expect(nodes.some(node => node.actor_user_id === actor && node.target_user_ids?.includes(victim))).toBe(true)
  const causes = new Set(nodes.map(node => node.cause_id || node.id))
  const resolutions = timeline.flatMap(packet => packet.events).map(event => event.settlement).filter(Boolean)
  expect(resolutions).toContainEqual(expect.objectContaining({ target_id: victim, final_damage: printed + 1 }))
  await expect.poll(() => observed.evaluate(o => o.read()), { timeout: 23_000 }).toMatchObject({
    modifier: true, attacks: 1, casts: 0, active: false, aimedOrFlew: false, detachedFury: false,
    attackToVictim: true, visibleEcho: true, printedCard: true, attackPoses: expect.arrayContaining(['raise', 'strike', 'follow', 'recover']), portrait: false, gathering: false, formed: false,
  })
  await defenderPage.getByRole('button',{name:'回合记录',exact:true}).click()
  await defenderPage.getByRole('button',{name:'第 1 回合',exact:true}).click()
  const frenzyScene=defenderPage.locator('.record-book .scene-frame').filter({hasText:'狂化'})
  await expect(frenzyScene).toHaveCount(1)
  await expect(frenzyScene).toContainText('攻击')
  await observed.evaluate(o => o.stop())
  expect(attacker.errors).toEqual([])
  expect(defender.errors).toEqual([])
  await info.attach('live-cast-evidence', { contentType: 'application/json', body: JSON.stringify([{
    id: 'berserker_frenzy', source: 'live_engine_browser', views: ['defender'],
    actor, damageRecipient: victim, visualAnchor: 'enlarged_actor_portrait', printedDamage: printed, finalDamage: printed + 1,
    ...await observed.evaluate(o => o.read()),
  }]) })
})
