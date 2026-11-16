import { expect, test } from '@playwright/test';
import { observeRealGame } from '../../helpers/realGameObserver';
import type { TimelineNotifyPayload } from '../../../src/network/protocol';

test.describe('real room smoke', () => {
  test('creates a room, fills a 1v1 lineup, and enters the game board', async ({ page }) => {
    const observer = observeRealGame(page);
    await page.goto('/');

    await page.getByPlaceholder('输入你的名字').fill('E2E Host');
    await page.getByTestId('create-room-button').click();

    await expect(page.getByTestId('room-code')).toHaveText(/[A-Z0-9]{4}/, { timeout: 10_000 });

    const dissolve = page.getByRole('button', { name: '解散房间', exact: true });
    const confirmation = page.getByRole('dialog', { name: '解散房间？' });
    await dissolve.click();
    await expect(confirmation.getByRole('button', { name: '留在房间' })).toBeFocused();
    await page.keyboard.press('Escape');
    await expect(confirmation).toHaveCount(0);
    await expect(dissolve).toBeFocused();

    await page.getByTestId('join-camp-red').click();
    await page.getByTestId('role-search').fill('瘟疫');
    await page.getByTestId('role-card-plague_mage').click();
    await page.getByTestId('confirm-role-button').click();

    await page.getByTestId('add-bot-button').click();
    await page.getByTestId('bot-camp-blue-p2').click();
    await page.getByTestId('bot-role-p2').selectOption('hero');
    const gameBoard = page.getByTestId('game-board');
    const ready = page.getByTestId('room-ready-button');
    await expect(ready).toBeEnabled();
    await expect(gameBoard).toHaveCount(0);
    await ready.click();
    await expect(page.getByTestId('opening-deal').locator('[data-recipient]')).toHaveCount(2);
    await expect(gameBoard).toBeVisible({ timeout: 20_000 });

    const deals = observer.messages.flatMap(message => message.Cmd === 'NotifyTimeline' ? (message.Data as TimelineNotifyPayload).events : [])
      .filter(event => event.reason === 'initial_deal');
    expect(deals.map(event => event.actor_user_id).sort()).toEqual(['p1', 'p2']);
    expect(deals.every(event => event.draw_count === 4 && !event.cards?.length)).toBe(true);

    await expect(page.getByText('连接错误')).toHaveCount(0);
    await expect(page.getByText('游戏尚未开始')).toHaveCount(0);
    await dissolve.click();
    await confirmation.getByRole('button', { name: '确认解散' }).click();
    await expect(page.getByTestId('create-room-button')).toBeVisible();
  });
});
