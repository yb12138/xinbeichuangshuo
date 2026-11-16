import { expect, test } from '../../../fixtures/protocolHarness.fixture'
import { availableSkill, characterView, playerInfo, playerView, syncState, syncStateMessage } from '../../../scenarios/builders'
import { FORM_DISPLAY } from '../../../../src/constants/forms'
import { ROLE_NAME_MAP } from '../../../../src/constants/roleNameMap'

for (const compact of [false, true]) {
  test('form art and name contrast on six seats · ' + (compact ? 'compact reduced motion' : 'desktop'), async ({ page, protocolHarness }, info) => {
    await page.setViewportSize(compact ? { width: 880, height: 440 } : { width: 1512, height: 830 })
    if (compact) await page.emulateMedia({ reducedMotion: 'reduce' })
    const forms = Object.entries(FORM_DISPLAY)
    for (let start = 0; start < forms.length; start += 6) {
      const group = Array.from({ length: 6 }, (_, i) => forms[(start + i) % forms.length]!)
      const seats = group.map(([, cfg], i) => playerView({
        id: 'p' + i, role: cfg.role, name: '座位' + i, camp: i % 2 ? 'Blue' : 'Red', is_active: i === 0,
      }))
      const characters = seats.map(s => characterView({ id: s.role, name: ROLE_NAME_MAP[s.role]!, skills: [{ ...availableSkill(), type: 0 }] }))
      const state = syncState({ turn_player_id: 'p0', players: seats, characters })
      await protocolHarness.bootGame({
        roomCode: 'FORMS', myPlayerId: 'p0', myPlayerName: seats[0]!.name,
        players: seats.map(s => playerInfo({ id: s.id, camp: s.camp, name: s.name, char_role: s.role })),
        initialState: state, characters,
      })
      const active = page.getByTestId('player-area-p0')
      const gold = await active.evaluate(el => getComputedStyle(el).borderTopColor)
      const baseColor = await active.locator('.player-overlay-role').evaluate(el => getComputedStyle(el).color)
      await protocolHarness.pushServerMessage(syncStateMessage({
        ...state, players: seats.map((s, i) => ({ ...s, form: group[i]![0] })),
      }))
      for (const [i, [form, cfg]] of group.entries()) {
        const seat = page.getByTestId('player-area-p' + i)
        const art = seat.locator('.character-portrait-fill')
        await expect(art).toHaveAttribute('src', '/characters/forms/' + form + '.webp')
        await expect.poll(() => art.evaluate(img => (img as HTMLImageElement).naturalWidth)).toBeGreaterThan(0)
        const rim = seat.locator('.form-portrait-glow')
        await expect(rim).toBeInViewport()
        expect(await rim.evaluate(el => getComputedStyle(el).getPropertyValue('--form-accent').trim())).toBe(cfg.accent)
        const name = seat.locator('.player-overlay-role')
        await expect(name).toBeInViewport()
        const expectedColor = await name.evaluate((el, accent) => {
          const swatch = document.createElement('span')
          swatch.style.color = 'color-mix(in srgb, ' + accent + ' 58%, white)'
          el.append(swatch)
          const color = getComputedStyle(swatch).color
          swatch.remove()
          return color
        }, cfg.accent)
        expect(expectedColor).not.toBe(baseColor)
        await expect(name).toHaveCSS('color', expectedColor)
        expect(await name.evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true)
        if (compact) await expect(rim).not.toHaveClass(/enter-active/)
      }
      await expect(active).toHaveCSS('border-top-color', gold)
      await expect(page.getByTestId('my-status-strip').locator('.form-portrait-glow')).toBeInViewport()
      if (start === 0) await page.screenshot({ path: info.outputPath('six-form-seats.png') })
    }
  })
}
