import { expect, test } from '@playwright/test'
import { enterRealGame, playMagic } from '../../../helpers/realGameObserver'
import { setupTestScenario } from '../../../helpers/realTestSetup'
import type { BattleTurnPage } from '../../../../src/types/generated'

test.use({ viewport: { width: 880, height: 440 }, hasTouch: true })

test('six seats recover opening portraits and an answered missile beyond 200 public events', async ({
  page,
  context,
}) => {
  test.setTimeout(45000)
  const roles = ['bard', 'assassin', 'arbiter', 'berserker', 'archer', 'saintess']
  const seats = roles.map((role, i) => ({ name: role, camp: i % 2 ? 'Red' : 'Blue', char_role: role }))
  const scenario = await setupTestScenario({
    human_players: seats,
    bot_players: [],
    setup: {
      first_turn_player: 'human0',
      bots_paused: true,
      cheats: [
        ...Array.from({ length: 205 }, (_, i) => ({
          target: 'human2',
          command: 'set',
          args: ['heal', String(i % 2)],
        })),
        ...roles.map((_, i) => i).map((i) => ({ target: 'human' + i, command: 'discard', args: ['99'] })),
        { target: 'human0', command: 'card_magic', args: ['魔弹', '1'] },
        ...seats.flatMap((s, i) =>
          s.camp === 'Red' ? [{ target: 'human' + i, command: 'card_magic', args: ['圣光', '1'] }] : [],
        ),
      ],
    },
  })
  const views = [page, ...(await Promise.all(roles.slice(1).map(() => context.newPage())))]
  const states = await Promise.all(views.map((p, i) => enterRealGame(p, scenario.room_code, roles[i]!)))
  const witness = views[2]!
  await witness.getByRole('button', { name: '回合记录', exact: true }).click()
  const book = witness.getByRole('dialog', { name: '回合记录' })
  await book.getByRole('button', { name: '对局开场', exact: true }).click()
  await expect(book.locator('main')).toContainText('仲裁法则')
  await playMagic(page, 0)
  // Seating is randomized. Respond at the actual receiving seat for this direction.
  let defenderIndex = -1
  await expect
    .poll(async () => {
      const visible = await Promise.all(views.map((p) => p.getByTestId('response-defend').isVisible()))
      defenderIndex = visible.indexOf(true)
      return defenderIndex
    })
    .toBeGreaterThanOrEqual(0)
  const defense = views[defenderIndex]!
  const respond = defense.getByTestId('response-defend')
  await expect(respond).toBeInViewport()
  await defense.getByTestId('hand-card-0').click()
  await respond.click()
  await expect(page.getByTestId('completed-scene')).toContainText('圣光抵挡')
  await expect(book.getByRole('button', { name: '对局开场', exact: true })).toHaveAttribute('aria-current', 'page')
  await witness.reload()
  const shelf = witness.getByTestId('completed-scene')
  await expect(shelf).toContainText('圣光抵挡')
  await expect(shelf.getByRole('button', { name: '查看魔弹的公开牌面' })).toBeInViewport()
  await expect(shelf.getByRole('button', { name: '查看圣光的公开牌面' })).toBeInViewport()
  for (const player of scenario.human_player_ids)
    await expect(witness.getByTestId('player-area-' + player)).toBeInViewport()
  await witness.getByRole('button', { name: '回合记录', exact: true }).click()
  await book.getByRole('button', { name: '对局开场', exact: true }).click()
  await expect(book.locator('main')).toContainText('仲裁法则')
  await book.getByRole('button', { name: '第 1 回合', exact: true }).click()
  await expect(book.locator('main')).toContainText('圣光抵挡')
  for (const state of states) {
    const pages = state.messages.filter((m) => m.Cmd === 'BattleTurn').map((m) => m.Data as BattleTurnPage)
    expect(Math.max(...pages.flatMap((p) => p.events.map((e) => e.event_id)))).toBeGreaterThan(200)
    for (const p of pages)
      for (const e of p.events)
        if (e.hidden) {
          expect(e.card_ids || []).toHaveLength(0)
          expect(e.cards || []).toHaveLength(0)
        }
    expect(state.errors).toEqual([])
  }
})
