import { fireEvent, render } from '@testing-library/vue'
import { createPinia, disposePinia, setActivePinia, type Pinia } from 'pinia'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { defineComponent } from 'vue'
import SkillAnimationPreview from '../SkillAnimationPreview.vue'
import registrySource from '../../../../docs/battle-presentation-coverage.json?raw'

const roleIds: string[] = JSON.parse(registrySource).roles.map((role: { role_id: string }) => role.role_id)

// Test the preview's routing into the shared effect. Real browser coverage of
// the effect itself exercises poses, trails and reduced-motion arrival.
const effect = defineComponent({
  props: ['kind','from','to','targets','sourceRole','sourcePortraitUrl','targetRole','targetName','targetPortraitUrl','targetMode','cardImageUrl'],
  template: '<output data-testid="fx" :data-kind="kind" :data-from="from.x" :data-to="to.x" :data-portrait="sourceRole" :data-card="cardImageUrl" :data-source-art="sourcePortraitUrl" :data-target-art="targetPortraitUrl" :data-mode="targetMode" :data-target-role="targetRole" :data-target-name="targetName" :data-count="targets.length" />',
})
const open = () => render(SkillAnimationPreview, { global:{ stubs:{ TabletopPlayFx:effect } } })

describe('character attack and counter previews', () => {
  let pinia: Pinia
  beforeEach(() => {
    pinia = createPinia()
    setActivePinia(pinia)
    vi.spyOn(HTMLElement.prototype,'clientWidth','get').mockReturnValue(600)
    vi.spyOn(HTMLElement.prototype,'clientHeight','get').mockReturnValue(300)
    vi.spyOn(HTMLElement.prototype,'getBoundingClientRect').mockImplementation(function (this: HTMLElement) {
      const board = this.closest('.board')
      const counter = board?.classList.contains('board--counter') ?? false
      if (this.classList.contains('seat')) return new DOMRect(counter ? 480 : 80,160,40,60)
      if (this.classList.contains('landing')) return new DOMRect(counter ? 80 : 480,160,40,60)
      return new DOMRect(0,0,600,300)
    })
    window.history.replaceState(null,'','/?skill-preview=plague_blasphemy')
  })
  afterEach(() => {
    disposePinia(pinia)
    vi.restoreAllMocks()
    window.history.replaceState(null,'','/')
  })

  it('lists all 37 playable roles', () => {
    const select = open().getByLabelText('角色') as HTMLSelectElement
    expect(roleIds).toHaveLength(37)
    expect([...select.options].map(option => option.value).sort()).toEqual([...roleIds].sort())
  })

  it.each(roleIds)('routes attack and counter from the %s portrait to a different seat', async role => {
    const view = open()
    expect(view.getByTestId('continuous-skill')).toBeVisible()
    await fireEvent.update(view.getByLabelText('角色'),role)
    for (const [name,kind] of [['普通攻击','attack'],['应战','counter']]) {
      await fireEvent.click(view.getByRole('button',{name}))
      const fx = view.getByTestId('fx')
      expect(fx).toHaveAttribute('data-kind',kind)
      expect(fx).toHaveAttribute('data-portrait',role)
      const recipient = role === 'archer' ? 'berserker' : 'archer'
      expect(fx).toHaveAttribute('data-mode','single')
      expect(fx).toHaveAttribute('data-source-art','/characters/art/'+role+'.webp')
      expect(fx).toHaveAttribute('data-target-art','/characters/art/'+recipient+'.webp')
      expect(fx).toHaveAttribute('data-target-role',recipient)
      expect(fx.getAttribute('data-target-name')).toBeTruthy()
      expect(fx).toHaveAttribute('data-card','/image/huoYanZhan.png')
      expect(fx).toHaveAttribute('data-from',kind === 'attack' ? '100' : '500')
      expect(fx).toHaveAttribute('data-to',kind === 'attack' ? '500' : '100')
      const source = view.container.querySelector('.seat img')
      const target = view.container.querySelector('.landing img')
      expect(source).toHaveAttribute('src','/characters/art/'+role+'.webp')
      expect(target).toHaveAttribute('src','/characters/art/'+(role === 'archer' ? 'berserker' : 'archer')+'.webp')
      expect(view.queryByTestId('continuous-skill')).toBeNull()
    }
  })

  it.each([
    ['ss_soul_blast','single',['saintess']],
    ['crk_crimson_pact','self',['crimson_knight']],
    ['holy_lancer_holy_strike','self',['holy_lancer']],
    ['adventurer_lucky_fortune','self',['adventurer']],
    ['arbiter_judgment_tide','self',['arbiter']],
    ['css_blood_thorns','self',['crimson_sword_spirit']],
    ['gale_skill','self',['blade_master']],
    ['elf_animal_companion','self',['elf_archer']],
    ['ss_soul_devour','self',['soul_sorcerer']],
    ['ml_dark_barrier','self',['magic_lancer']],
    ['valkyrie_peace_walker','self',['valkyrie']],
    ['hero_dead_duel','self',['hero']],
    ['hero_forbidden_power','self',['hero']],
    ['mb_charge','self',['magic_bow']],
    ['saint_heal','group',['angel','sealer','adventurer']],
    ['plague_outbreak','group',['moon_goddess','onmyoji','prayer_master','priest','sage']],
    ['ml_fullness','group',['holy_lancer','magic_bow','magic_lancer','magic_swordsman','magical_girl','moon_goddess']],
    ['berserker_frenzy','self',['berserker']],
    ['crk_bloody_prayer','pending',[]],
  ] as const)('routes %s to the declared example seats', async (id, mode, recipientIds) => {
    window.history.replaceState(null,'','/?skill-preview='+id)
    const view = open()
    const fx = await view.findByTestId('fx')
    expect(fx).toHaveAttribute('data-mode', mode)
    expect(fx).toHaveAttribute('data-count', String(recipientIds.length))
    const source = view.container.querySelector('.seat')!.getAttribute('data-player-anchor')
    const external = [...view.container.querySelectorAll('.landing')].map(seat => seat.getAttribute('data-player-anchor'))
    expect(external).toEqual(recipientIds.filter(id => id !== source))
    if (mode === 'single') expect(fx).toHaveAttribute('data-target-role', recipientIds[0])
    else expect(fx).not.toHaveAttribute('data-target-role')
  })

  it('shares the selected move, preserves it on role changes, and restores skill-only URLs', async () => {
    window.history.replaceState(null,'','/?skill-preview=berserker_frenzy&move=counter')
    const view = open()
    expect(view.getByRole('heading',{name:'应战'})).toBeVisible()
    expect(await view.findByTestId('fx')).toHaveAttribute('data-portrait','berserker')
    await fireEvent.update(view.getByLabelText('角色'),'plague_mage')
    const share = new URL(window.location.href)
    expect(share.searchParams.get('move')).toBe('counter')
    expect(view.getByTestId('fx')).toHaveAttribute('data-portrait','plague_mage')
    view.unmount()
    const reopened = open()
    expect(await reopened.findByTestId('fx')).toHaveAttribute('data-kind','counter')
    await fireEvent.click(reopened.getByRole('button',{name:'圣渎 常驻'}))
    expect(window.location.search).toBe('?skill-preview=plague_blasphemy')
    expect(reopened.getByTestId('continuous-skill')).toBeVisible()
    expect(reopened.queryByRole('slider')).toBeNull()
  })
})
