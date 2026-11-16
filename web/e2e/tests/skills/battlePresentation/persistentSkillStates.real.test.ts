import { expect, test } from '@playwright/test'
import { attachRealGameDiagnostics, enterRealGame } from '../../../helpers/realGameObserver'
import { setupTestScenario } from '../../../helpers/realTestSetup'

test.afterEach(async ({ context }, info) => attachRealGameDiagnostics(context, info))

// Five skills only apply continuous rules. Shadow Reject also has a publicly declared
// counterattack branch. Exercise the lasting restrictions and limits on the live board.
for (const [caster, restriction, otherRole] of [
  ['magic_lancer', 'ml_dark_bind', 'magic_swordsman'],
  ['magic_swordsman', 'ms_shadow_reject', 'magic_lancer'],
] as const) {
  test(`persistent skill UI · ${restriction}`, async ({ page }, info) => {
    const roles = [caster, 'butterfly_dancer', 'priest', 'crimson_knight', 'plague_mage', otherRole]
    const players = roles.map((role, i) => ({ name: role, char_role: role, camp: i % 2 ? 'Red' : 'Blue' }))
    const room = await setupTestScenario({
      human_player: players[0], bot_players: players.slice(1),
      setup: {
        first_turn_player: 'human', bots_paused: true, cheats: [
          { target: 'bot0', command: 'token', args: ['bt_pupa', '2'] },
          { target: 'human', command: 'card_magic', args: ['魔弹', '1'] },
        ],
      },
    })
    const state = await enterRealGame(page, room.room_code, caster)
    const player = state.player(room.human_player_id)!
    expect(player.hand?.some(c => c.name === '魔弹')).toBe(true)
    expect(player.cannot_cast_magic).toBe(true)
    await expect.poll(() => state.required?.prompt?.presentation?.kind).toBe('action_hub')
    const magic = page.getByTestId('action-magic')
    const magicOffered = state.required!.prompt!.options.some(option => option.id === 'magic')
    if (magicOffered) {
      await magic.click()
      await expect(page.getByTestId('action-magic-card')).toBeDisabled()
      await expect(page.getByTestId('action-magic-card')).toHaveAttribute('title', '你的行动阶段不能使用法术牌')
    } else {
      await expect(magic).toHaveCount(0)
    }
    const evidence: { id: string; presentation: string; source: string }[] = [{ id: restriction, presentation: magicOffered ? 'disabled_spell_card' : 'no_spell_action', source: 'live_engine_browser' }]

    if (caster === 'magic_lancer') {
      for (const [role, skill, cap] of [
        ['priest', 'priest_guardian', 6], ['plague_mage', 'plague_blasphemy', 5], ['crimson_knight', 'crk_crimson_faith', 4],
      ] as const) {
        const seat = state.state!.players.find(p => p.role === role)!
        expect(seat.max_heal).toBe(cap)
        await expect(page.getByTestId('player-area-' + seat.id).getByLabel(`治疗 ${seat.heal}/${cap}`)).toBeVisible()
        evidence.push({ id: skill, presentation: 'heal_cap_' + cap, source: 'live_engine_browser' })
      }
      const butterfly = state.state!.players.find(p => p.role === 'butterfly_dancer')!
      expect(butterfly.max_hand).toBe(4)
      const seat = page.getByTestId('player-area-' + butterfly.id)
      await expect(seat.locator('.player-overlay-stat--hand')).toHaveAttribute('title', `手牌 ${butterfly.hand_count}/4`)
      await expect(seat.locator('[data-mark-key="bt_pupa"]')).toBeVisible()
      evidence.push({ id: 'bt_life_fire', presentation: 'hand_cap_4_with_2_pupae', source: 'live_engine_browser' })
    }
    await info.attach('persistent-skill-evidence', { body: JSON.stringify(evidence), contentType: 'application/json' })
  })
}
