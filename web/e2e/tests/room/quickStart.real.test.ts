import { expect, test } from '@playwright/test'
import type { RoomEventPayload } from '../../../src/network/protocol'
import { observeRealGame } from '../../helpers/realGameObserver'

for (const entry of ['quick', 'room'] as const) {
  test(`starts a real 3v3 match with five bots from ${entry}`, async ({ page }) => {
    const game = observeRealGame(page)
    await page.goto('/')
    if (entry === 'quick') {
      await expect(page.getByTestId('quick-start-entry')).toHaveText('快速开始')
      await page.getByTestId('quick-start-entry').click()
      await expect(page.getByRole('button', { name: '选定角色' })).toBeDisabled()
    } else {
      await page.getByPlaceholder('输入你的名字').fill('快速对局测试')
      await page.getByTestId('create-room-button').click()
      await page.getByTestId('join-camp-red').click()
    }
    await page.getByTestId('role-search').fill('狂战士')
    await page.getByTestId('role-card-berserker').click()
    await expect(page.getByTestId('game-board')).toHaveCount(0)
    await page.getByTestId('confirm-role-button').click()
    if (entry === 'room') {
      await page.getByRole('button', { name: '快速开始', exact: true }).click()
    }

    const ready = page.getByTestId('room-ready-button')
    await expect(ready).toBeEnabled()
    await expect(page.getByText('已准备 5/6')).toBeVisible()
    expect(game.state).toBeNull()
    expect(game.required).toBeNull()
    expect(game.messages.some(m => m.Cmd === 'NotifyTimeline')).toBe(false)
    const deal = page.getByTestId('opening-deal')
    await expect(deal).toHaveCount(0)
    await ready.click()
    const recipients = deal.locator('[data-recipient]')
    await expect(recipients).toHaveCount(6)
    const hands = await recipients.evaluateAll(nodes => nodes.map(node => ({
      id: node.getAttribute('data-recipient'), count: node.querySelectorAll('i').length,
    })))
    expect(new Set(hands.map(hand => hand.id)).size).toBe(6)
    expect(hands.every(hand => hand.count === 4)).toBe(true)
    await expect(deal).toHaveCount(0)
    await expect(page.getByTestId('game-board')).toBeVisible()
    await expect.poll(() => game.state?.players.length).toBe(6)
    const events = game.messages.filter(m => m.Cmd === 'RoomEvent').map(m => m.Data as RoomEventPayload)
    const seats = events.find(e => e.action === 'player_list' && e.players?.length === 6)?.players ?? []
    expect(seats.filter(p => p.is_bot && p.bot_mode === 'added')).toHaveLength(5)
    expect(seats.filter(p => p.camp === 'Red')).toHaveLength(3)
    expect(seats.filter(p => p.camp === 'Blue')).toHaveLength(3)
    expect(new Set(seats.map(p => p.char_role)).size).toBe(6)
    expect(seats.filter(p => !p.is_bot)).toMatchObject([{ is_host: true, char_role: 'berserker', camp: entry === 'room' ? 'Red' : 'Blue' }])
    expect(events.filter(e => e.action === 'started')).toHaveLength(1)
    await expect.poll(() => game.state?.players.every(p => p.hand_count > 0)).toBe(true)
    await expect.poll(() => game.required?.target_user_id).toBeTruthy()
    expect(game.errors).toEqual([])
  })
}
