import { expect, test, type Page } from '@playwright/test'
import { observeRealGame } from '../../helpers/realGameObserver'
import type { TimelineNotifyPayload } from '../../../src/network/protocol'

async function pickRole(page: Page, label: string, id: string) {
  await page.getByTestId('role-search').fill(label)
  await page.getByTestId(`role-card-${id}`).click()
  await page.getByTestId('confirm-role-button').click()
}

test('each human readies for the current lineup before anyone sees cards', async ({ page, context }) => {
  const host = observeRealGame(page)
  await page.goto('/')
  await page.getByPlaceholder('输入你的名字').fill('房主')
  await page.getByTestId('create-room-button').click()
  const roomCode = page.getByTestId('room-code')
  await expect(roomCode).toHaveText(/[A-Z0-9]{4}/)

  const guest = await context.newPage()
  const peer = observeRealGame(guest)
  await guest.goto(`/?room=${await roomCode.textContent()}&name=队员`)
  await page.getByTestId('join-camp-red').click()
  await guest.getByTestId('join-camp-blue').click()
  await pickRole(page, '仲裁者', 'arbiter')
  await pickRole(guest, '狂战士', 'berserker')

  const hostReady = page.getByTestId('room-ready-button')
  const guestReady = guest.getByTestId('room-ready-button')
  await hostReady.click()
  await expect(guest.getByText('已准备 1/2')).toBeVisible()
  await expect(hostReady).toBeDisabled()
  await pickRole(guest, '神箭手', 'archer')
  await expect(hostReady).toBeEnabled()
  await guestReady.click()
  await expect(page.getByText('已准备 1/2')).toBeVisible()
  await guest.reload()
  await expect(page.getByText('已准备 0/2')).toBeVisible()
  await expect(guestReady).toBeEnabled()
  await hostReady.click()
  await expect(guest.getByText('已准备 1/2')).toBeVisible()
  for (const client of [host, peer]) {
    expect(client.state).toBeNull()
    expect(client.required).toBeNull()
    expect(client.messages.filter(m => m.Cmd === 'NotifyTimeline')).toHaveLength(0)
  }

  await guestReady.click()
  for (const client of [host, peer]) {
    await expect.poll(() => client.state?.turn_number).toBe(1)
    const deals = client.messages.flatMap(m => m.Cmd === 'NotifyTimeline' ? (m.Data as TimelineNotifyPayload).events : [])
      .filter(event => event.reason === 'initial_deal')
    expect(deals.map(e => e.actor_user_id).sort()).toEqual(['p1', 'p2'])
    expect(deals.every(e => e.draw_count === 4 && e.turn_id === 0 && e.narrative_window_id === 'game.initial')).toBe(true)
    const initial = client.messages.flatMap(m => m.Cmd === 'NotifyTimeline' ? (m.Data as TimelineNotifyPayload).events : [])
      .filter(e => e.skill_id === 'arbiter_law' && e.gameplay_type === 'skill_activated')
    expect(initial).toHaveLength(1)
    expect(initial[0]).toMatchObject({ turn_id: 0, timing: 'game.initial', actor_user_id: 'p1' })
    expect(client.player('p1')?.crystal).toBe(2)
    expect(client.errors).toEqual([])
  }
  await expect(page.getByTestId('game-board')).toBeVisible()
  await expect(guest.getByTestId('game-board')).toBeVisible()
  for (const client of [page,guest]) {
    if (client===guest) await guest.reload()
    await expect(client.getByText('全场第 1 回合', { exact: true })).toBeVisible()
    await client.getByRole('button',{name:'回合记录',exact:true}).click()
    await client.getByRole('button',{name:'对局开场',exact:true}).click()
    const opening=client.locator('.record-book .scene-frame').filter({hasText:'仲裁法则'})
    await expect(opening).toHaveCount(1)
    await expect(opening).toContainText('水晶 +2')
  }
})
