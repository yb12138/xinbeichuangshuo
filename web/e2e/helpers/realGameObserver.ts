import { expect, type BrowserContext, type Page, type TestInfo } from '@playwright/test'
import type { RequireActionPayload, SyncStatePayload, WsMessage } from '../../src/network/protocol'
import type { PlayerView } from '../../src/types/generated'

/** Observe the real wire. This neither replaces WebSocket nor writes Pinia state. */
const diagnostics = new WeakMap<Page, () => unknown>()

export function observeRealGame(page: Page) {
  let state: SyncStatePayload | null = null
  let required: RequireActionPayload | null = null
  const messages: WsMessage[] = []
  const errors: string[] = []
  const sent: unknown[] = []
  page.on('websocket', socket => {
    socket.on('framesent', frame => {
      try {
        const message = JSON.parse(String(frame.payload))
        sent.push(message)
        if (process.env.E2E_WIRE_DEBUG === '1') console.log('REAL SENT', JSON.stringify(message))
      } catch { /* Ignore non-JSON frames. */ }
    })
    socket.on('framereceived', frame => {
      let message: WsMessage
      try { message = JSON.parse(String(frame.payload)) as WsMessage } catch { return }
      messages.push(message)
      if (message.Cmd === 'SyncState') state = message.Data as SyncStatePayload
      if (message.Cmd === 'RequireAction') required = message.Data as RequireActionPayload
      if (message.Cmd === 'ProtocolError') errors.push(JSON.stringify(message.Data))
      if (process.env.E2E_WIRE_DEBUG === '1' && ['RequireAction', 'ProtocolError'].includes(message.Cmd)) console.log('REAL RECEIVED', JSON.stringify(message))
    })
  })
  diagnostics.set(page, () => ({ state, required, errors, sent, recentMessages: messages.slice(-12) }))
  return {
    get state() { return state },
    get required() { return required },
    get messages() { return messages },
    get errors() { return errors },
    player(id: string): PlayerView | undefined { return state?.players.find(p => p.id === id) },
  }
}

export async function attachRealGameDiagnostics(context: BrowserContext, info: TestInfo) {
  if (info.status === info.expectedStatus) return
  for (const [index, page] of context.pages().entries()) {
    const read = diagnostics.get(page)
    if (read) await info.attach(`real-game-${index}.json`, { body: Buffer.from(JSON.stringify(read(), null, 2)), contentType: 'application/json' })
  }
}

export async function enterRealGame(page: Page, room: string, name: string) {
  const observer = observeRealGame(page)
  await page.goto(`/?room=${room}&name=${encodeURIComponent(name)}`)
  await expect(page.getByTestId('game-board')).toBeVisible({ timeout: 20_000 })
  await expect.poll(() => observer.state !== null).toBe(true)
  return observer
}

/** Both deliberate (default) and quick-play settings use the same server path. */
export async function confirmCardCommit(page: Page, counter = false) {
  const button = page.getByTestId(counter ? 'counter-flow-confirm' : 'action-commit-confirm')
  if (await button.isVisible()) await button.click()
}

export async function playAttack(page: Page, handIndex: number, targetId: string) {
  await page.getByTestId('action-attack').click()
  await page.getByTestId(`hand-card-${handIndex}`).click()
  await page.locator(`[data-player-anchor="${targetId}"]`).click()
  await confirmCardCommit(page)
}

export async function playMagic(page: Page, handIndex: number) {
  await page.getByTestId('action-magic').click()
  await page.getByTestId('action-magic-card').click()
  await page.getByTestId(`hand-card-${handIndex}`).click()
  await confirmCardCommit(page)
}

export async function chooseSpecialAction(page: Page, label: string) {
  await page.getByTestId('action-special').click()
  const card = page.locator('.special-action-card').filter({ has: page.locator('.special-action-label', { hasText: label }) })
  await expect(card).toHaveCount(1)
  await card.getByRole('button', { name: '执行', exact: true }).click()
}

export async function chooseNumericValue(page: Page, value: number) {
  await page.getByTestId(`numeric-option-${value}`).click()
  const confirm = page.getByTestId('decision-confirm-btn')
  await expect(confirm).toBeVisible()
  await confirm.click()
}
