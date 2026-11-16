import { render } from '@testing-library/vue'
import { describe, expect, it } from 'vitest'
import TabletopPlayFx from '../TabletopPlayFx.vue'
import { MARK_GLYPHS } from '../marks/markGlyphs'
import { SKILL_ANIMATION_MAP } from '../../constants/skillAnimationMap'

const board = {
  from: { x: 80, y: 320 },
  focus: { x: 560, y: 220 },
  to: { x: 990, y: 310 },
}

describe('visible tabletop plays', () => {
  it.each([false, true])('intercepts at a light shield before showing contact, reduced %s', async reducedMotion => {
    const { getByTestId, queryByTestId, container, rerender } = render(TabletopPlayFx, { props: {
      ...board, kind: 'attack', targetMode: 'single', sourceRole: 'sealer', targetRole: 'archer',
      progress: .49, blockedByLight: true, reducedMotion,
    } })
    expect(getByTestId('holy-light-block')).toHaveAttribute('data-contact', 'false')
    expect(queryByTestId('holy-light-contact')).toBeNull()
    await rerender({ progress: .90 })
    expect(getByTestId('holy-light-contact')).toHaveTextContent('圣光抵挡')
    expect(container.querySelector('.tabletop-fx__stamp[data-anchor="duel-target"]')).toBeNull()
    const before = getByTestId('holy-light-block').getAttribute('transform')
    await rerender({ progress: .975 })
    const after = getByTestId('holy-light-block').getAttribute('transform')
    expect(after === before).toBe(reducedMotion)
    await rerender({ blockedByLight: false, blockedByShield: true })
    expect(getByTestId('field-shield-contact')).toHaveTextContent('场上圣盾抵挡')
    expect(container.querySelector('.tabletop-fx__stamp[data-anchor="duel-target"]')).toBeNull()
    await rerender({ blockedByShield: false })
    expect(queryByTestId('holy-light-block')).toBeNull()
  })
  it('pins a resolved verdict to the receiving portrait, or to only the public group seats', async () => {
    const verdict = { outcome: 'hit' as const, title: '应战命中', detail: '2 − 治疗 2 = 0 伤害' }
    const view = render(TabletopPlayFx, {props: {
      ...board, kind: 'hit', sourceRole: 'sealer', targetRole: 'angel', sourcePlayerId:'a', targetPlayerId:'b',
      progress: .55, targetMode:'single', verdict,
    }})
    const mark = view.getByTestId('combat-verdict')
    expect(mark.closest('[data-stage-portrait]')).toHaveAttribute('data-stage-portrait','b')
    expect(mark).toHaveTextContent('2 − 治疗 2 = 0 伤害')
    expect(view.container.querySelector('.tabletop-fx__trail, .tabletop-fx__stamp')).toBeNull()
    await view.rerender({targetMode:'group', targets:[board.from, board.to]})
    expect(view.queryAllByTestId('combat-verdict')).toHaveLength(2)
    expect(view.container.querySelector('[data-stage-portrait]')).toBeNull()
  })

  const missile = { id: 'missile', name: '魔弹', type: 'Magic', element: 'Water', faction: '幻', damage: 2, description: '' } as const
  const fire = { id: 'fire', name: '火焰斩', type: 'Attack', element: 'Fire', faction: '血', damage: 2, description: '' } as const

  it('keeps both duel portraits and shows the actual print separately with its public role in this play', async () => {
    const { container, getByTestId, rerender } = render(TabletopPlayFx, { props: {
      ...board, kind: 'counter', targetMode: 'single', sourceRole: 'magic_swordsman', targetRole: 'archer',
      cardImageUrl: '/image/moDan.png', progress: .4,
      publicCards: [{ key: '42:0', card: missile, reason: 'played', effectiveType: 'Attack' }],
    } })
    expect(container.querySelectorAll('[data-duel-card]')).toHaveLength(2)
    expect(container.querySelector('.tabletop-face__played-art')).toBeNull()
    expect(getByTestId('tabletop-public-cards')).toHaveAttribute('data-public-card-reason', 'played')
    const card = getByTestId('tabletop-public-card')
    expect(card.querySelector('img')).toHaveAttribute('src', '/image/moDan.png')
    expect(card.textContent).toMatch(/法术 · 水系.*幻命格.*威力 2.*视为攻击/)
    await rerender({ kind: 'skill', skillId: 'ms_shadow_reject', cardImageUrl: '/characters/art/magic_swordsman.webp',
      publicCards: [{ key: '42:0', card: missile, reason: 'trigger', effectiveType: 'Attack' }] })
    expect(getByTestId('tabletop-public-cards')).toHaveAttribute('data-public-card-reason', 'trigger')
    expect(getByTestId('tabletop-public-card').querySelector('img')).toHaveAttribute('alt', '魔弹')
  })

  it('shows discarded faces together and masks hidden batches with the exact count', async () => {
    const {container, getByTestId, getAllByTestId, rerender} = render(TabletopPlayFx, {props:{
      ...board, kind:'resource', skillStage:'cards', progress:.22, hold:'read', sourceName:'封印师', label:'明弃 2 张',
      publicCards:[{key:'55:0',card:missile,reason:'discard'}, {key:'55:1',card:fire,reason:'discard'}],
    }})
    expect(getByTestId('tabletop-discard')).toHaveTextContent('封印师 · 明弃 2 张')
    expect(getAllByTestId('discard-card')).toHaveLength(2)
    expect(getAllByTestId('discard-card').map(card => card.getAttribute('data-face'))).toEqual(['front','front'])
    expect(container.querySelector('[data-duel-card]')).toBeNull()
    await rerender({label:'暗弃 2 张', publicCards:[{key:'55:0',card:missile,reason:'discard',hidden:true}, {key:'55:1',card:fire,reason:'discard',hidden:true}]})
    expect(container.querySelectorAll('.tabletop-discard__back')).toHaveLength(2)
    expect(container.textContent).not.toContain('魔弹')
    expect(container.textContent).not.toContain('火焰斩')
    expect(container.querySelector('.card-art-image')).toBeNull()
  })

  it.each(['attack','counter'] as const)('labels each combat side for %s', kind => {
    const view = render(TabletopPlayFx,{props:{...board,kind,sourceRole:'berserker',targetRole:'archer',targetMode:'single',progress:.22}})
    expect(view.getByTestId('combat-source-role')).toHaveTextContent(kind === 'counter' ? '应战方' : '进攻方')
    expect(view.getByTestId('combat-target-role')).toHaveTextContent('防守方')
  })

  it.each([false, true])('holds finished spell ink in place before retreat (reduced motion %s)', async reducedMotion => {
    const { container, rerender } = render(TabletopPlayFx, { props: {
      ...board, kind: 'skill', targetMode: 'single', sourceRole: 'sealer', targetRole: 'archer',
      skillId: 'five_elements_bind', cardImageUrl: '/sealer.webp', targets: [board.to],
      progress: .22, hold: 'read', reducedMotion,
    } })
    const target = container.querySelector<HTMLElement>('[data-duel-card="target"]')!
    const atRest = target.style.transform
    expect(target.style.opacity).toBe('1')
    await rerender({ progress: .83, hold: 'effect' })
    expect(target.style.transform).toBe(atRest)
    expect(container.querySelector('[data-anchor="duel-target"]')).toHaveAttribute('opacity', '1')
    expect(container.querySelector('.tabletop-fx__trail')).toBeNull()

    await rerender({ skillId: 'berserker_tear', targetMode: 'self', cardImageUrl: '/characters/art/berserker.webp', targets: [] })
    expect(container.querySelector('[data-anchor="portrait"]')).toHaveAttribute('opacity', '1')
    expect(container.querySelector('[data-duel-card],.tabletop-fx__trail')).toBeNull()

    await rerender({ skillId: 'saint_heal', label: '圣疗', targetMode: 'group', targets: [board.to, board.from] })
    const marks = container.querySelectorAll('[data-anchor="seat"]')
    expect(marks).toHaveLength(2)
    for (const mark of marks) expect(mark).toHaveAttribute('opacity', '1')
    expect(container.querySelector<HTMLElement>('.tabletop-fx__seat-label')?.style.opacity).toBe('1')
  })

  it('reads a late public card without staging the duel or its hit again', () => {
    const { container, getByTestId } = render(TabletopPlayFx, { props: {
      ...board, kind: 'skill', skillStage: 'cards', targetMode: 'single', skillId: 'ms_shadow_reject',
      label: '暗影抗拒', sourceName: '魔剑士', progress: .6,
      publicCards: [{ key: '65:0', card: missile, reason: 'trigger' }],
    } })
    expect(container.querySelector('.tabletop-face, .tabletop-fx__ink')).toBeNull()
    expect(getByTestId('tabletop-public-cards')).toHaveTextContent('魔剑士 · 暗影抗拒')
  })

  it('paints the actual special action at its actor without exposing a card or inventing a reward count', async () => {
    const { container, rerender } = render(TabletopPlayFx, {
      props: { ...board, kind:'resource', label:'购买', progress:.7 },
    })
    for (const [label, mark] of [['购买','buy'], ['合成','synthesize'], ['提炼','extract']]) {
      await rerender({ label })
      expect(container.querySelector('[data-anchor="seat"] [data-special-ink]')?.getAttribute('data-special-ink')).toBe(mark)
      expect(container.querySelectorAll('[data-anchor="seat"]')).toHaveLength(1)
      expect(container.querySelector('img,.tabletop-face,.tabletop-fx__trail')).toBeNull()
    }
  })

  it('projects a virtual missile from its caster without revealing or inventing a card face', () => {
    const { container } = render(TabletopPlayFx, {
      props: { ...board, kind: 'missile', label: '魔弹', progress: 0.44 },
    })
    expect(container.querySelector('.tabletop-face')).toBeNull()
    expect(container.querySelector('.tabletop-fx__trail')).toBeTruthy()
    expect(container.querySelector('img')).toBeNull()
  })

  it('leaves group members on their seats, even when only one recipient remains in this beat', async () => {
    const second = { x: 990, y: 540 }
    const { container, rerender } = render(TabletopPlayFx, {
      props: {
        ...board, kind: 'skill', skillId: 'angel_blessing', label: '天使祝福', effects: ['resource'],
        targetMode: 'group', cardImageUrl: '/angel.webp', progress: 0.50, targets: [board.to, second],
      },
    })
    expect(container.querySelector('.tabletop-face')).toBeNull()
    expect(container.querySelectorAll('.tabletop-fx__trail')).toHaveLength(2)
    await rerender({ progress: 0.92 })
    const marks = [...container.querySelectorAll('.tabletop-fx__stamp')]
    expect(marks.map(mark => mark.getAttribute('transform'))).toEqual([
      expect.stringContaining('translate(990,310)'), expect.stringContaining('translate(990,540)'),
    ])
    for (const mark of marks) expect(mark.querySelector(`path[d="${MARK_GLYPHS.cards}"]`)).toBeTruthy()
    await rerender({ targets: [second] })
    expect(container.querySelector('[data-anchor="seat"]')?.getAttribute('transform')).toContain('translate(990,540)')
    expect(container.querySelector('[data-duel-card]')).toBeNull()
  })

  it('identifies death touch from its skill ID without projecting a healing droplet for its payment', async () => {
    const { container, rerender } = render(TabletopPlayFx, {
      props: {
        ...board, kind: 'skill', skillId: 'plague_death_touch', label: '死亡之触',
        effects: ['heal', 'resource', 'strike'], cardImageUrl: '/plague.webp', progress: 0.62, targets: [], targetMode: 'pending',
      },
    })
    expect(container.querySelector('.tabletop-face')).toBeNull()
    expect(container.querySelector('.tabletop-fx__seat-label')?.textContent).toBe('死亡之触')
    expect(container.querySelector('.tabletop-fx__trail')).toBeNull()
    expect(container.querySelector('.tabletop-fx__aim')).toBeNull()
    expect(container.querySelector('.tabletop-fx__stamp')).toBeNull()
    expect(container.querySelector('[data-anchor="caster-opening"]')).toBeTruthy()
    await rerender({ skillStage: 'targets', targetMode: 'single', targetRole: 'angel', targets: [board.to], progress: .62 })
    expect(container.querySelectorAll('[data-duel-card]')).toHaveLength(2)
    expect(container.querySelector('.tabletop-fx__trail [data-insignia="death-palm"]')).toBeTruthy()
    await rerender({ progress: 0.85 })
    expect(container.querySelector('[data-anchor="duel-target"] [data-skill-ink="link"]')).toBeTruthy()
  })

  it('paints every registered cast with its own selected ink and a visible emblem', async () => {
    const { container, rerender } = render(TabletopPlayFx, {
      props: { ...board, kind: 'skill', targets: [board.to], progress: 0.93 },
    })
    for (const [id, spec] of Object.entries(SKILL_ANIMATION_MAP)) {
      // Continuous rules never independently declare a cast.
      if (spec.ruleOnly) continue
      await rerender({ skillId: id })
      const ink = container.querySelector(`.tabletop-fx__stamp [data-skill-ink="${spec.motion}"]`)
      const actual = ink?.querySelector('path[paint-order="stroke"]')?.getAttribute('d')
      expect(actual, id).toBeTruthy()
      expect(actual, id).toBe(MARK_GLYPHS[spec.glyph])
    }
  })

  it('keeps a self-cast on the caster when the triggering event names another player', () => {
    const { container } = render(TabletopPlayFx, { props: {
      ...board, kind: 'skill', skillId: 'mb_charge', label: '充能', targetMode: 'self',
      cardImageUrl: '/characters/art/magic_bow.webp', targets: [board.to], progress: .65,
    } })
    expect(container.querySelector('.tabletop-face__art')).toBeTruthy()
    expect(container.querySelector('[data-anchor="portrait"]')).toBeTruthy()
    expect(container.querySelector('[data-duel-card], .tabletop-fx__trail, .tabletop-fx__aim')).toBeNull()
  })

  it('uses the portrait on the skill card while keeping public elements and poison recognizable', async () => {
    const portraitPalette = { accent: '#94c9ab', shadow: '#243647', light: '#f2ffdf' }
    const { container, rerender } = render(TabletopPlayFx, {
      props: { ...board, kind: 'skill', skillId: 'wind_fury', portraitPalette, element: 'Wind', progress: 0.3 },
    })
    const style = () => (container.querySelector('.tabletop-fx') as HTMLElement).style
    const windInk = style().getPropertyValue('--fx-ink')
    expect(style().getPropertyValue('--face-shadow')).toBe(portraitPalette.shadow)
    expect(windInk).not.toBe(portraitPalette.accent)
    await rerender({ kind: 'attack', sourceRole: 'archer' })
    expect(style().getPropertyValue('--fx-ink')).toBe(windInk)
    expect(style().getPropertyValue('--face-ink')).toBe(portraitPalette.accent)
    await rerender({ kind: 'skill', skillId: 'plague_death_touch', element: undefined })
    const poisonInk = style().getPropertyValue('--fx-ink')
    expect(poisonInk).not.toBe(portraitPalette.accent)
    expect(container.querySelector('.tabletop-face__seal')).toBeNull()
    await rerender({ kind: 'status', label: '中毒' })
    expect(style().getPropertyValue('--fx-ink')).toBe(poisonInk)
    await rerender({ kind: 'skill', skillId: 'elementalist_absorb' })
    expect(style().getPropertyValue('--fx-light')).toBe(portraitPalette.light)
  })

  it('sets signature casts apart on the held card in both motion modes', async () => {
    const { container, getAllByText, rerender } = render(TabletopPlayFx, {
      props: { ...board, kind: 'skill', skillId: 'saint_heal', label: '圣疗', progress: 0.3 },
    })
    expect(container.querySelectorAll('.tabletop-face__plumes g')).toHaveLength(2)
    expect(getAllByText('圣疗')).toHaveLength(1)
    await rerender({ reducedMotion: true })
    expect(container.querySelector('.tabletop-face__plumes')).toBeTruthy()
    await rerender({ skillId: 'heal', label: '治疗术' })
    expect(container.querySelector('.tabletop-face__plumes')).toBeNull()
  })

  it('deals the public poison card and plants the seat’s poison symbol', async () => {
    const { container, rerender } = render(TabletopPlayFx, {
      props: { ...board, kind: 'status', label: '中毒', cardImageUrl: '/image/zhongDu.png', progress: 0.34 },
    })
    expect(container.querySelector('.tabletop-face img')?.getAttribute('src')).toBe('/image/zhongDu.png')
    expect(container.querySelector('.tabletop-fx__stamp')).toBeNull()
    await rerender({ progress: 0.9 })
    expect(container.querySelector(`.tabletop-fx__stamp path[d="${MARK_GLYPHS.skull}"]`)).toBeTruthy()
  })

  it('holds the face and the confirmed destination before releasing, then leaves the same landing mark readable', async () => {
    const { container, rerender } = render(TabletopPlayFx, {
      props: { ...board, kind: 'skill', skillId: 'plague_death_touch', label: '死亡之触', targets: [board.to], progress: 0.19 },
    })
    const pose = () => (container.querySelector('.tabletop-face') as HTMLElement).style.transform
    const faceAtRest = pose()
    expect(container.querySelector('.tabletop-fx__aim')).toBeNull()
    await rerender({ progress: 0.40 })
    expect(pose()).toBe(faceAtRest)
    expect(container.querySelector('.tabletop-fx__aim g')?.getAttribute('transform')).toBe('translate(990,310)')
    expect(container.querySelector('.tabletop-fx__trail')).toBeNull()
    expect(container.querySelector('.tabletop-fx__stamp')).toBeNull()
    await rerender({ progress: 0.65 })
    expect(container.querySelector('.tabletop-fx__trail')).toBeTruthy()
    expect(container.querySelector('.tabletop-fx__stamp')).toBeNull()
    await rerender({ progress: 0.82 })
    const settled = container.querySelector('.tabletop-fx__stamp')!.outerHTML
    await rerender({ progress: 0.925 })
    expect(container.querySelector('.tabletop-fx__stamp')!.outerHTML).toBe(settled)
  })

  it('unfolds a cast at its owner from an empty first frame; a damage recipient is not a second attack', async () => {
    const { container, rerender } = render(TabletopPlayFx, {
      props: { ...board, kind: 'skill', skillId: 'berserker_frenzy', cardImageUrl: '/characters/art/berserker.webp', targets: [board.to], progress: 0 },
    })
    const face = () => Number(container.querySelector<HTMLElement>('.tabletop-face')!.style.opacity)
    const mark = () => container.querySelector('.tabletop-fx__stamp')
    expect(face()).toBe(0)
    await rerender({ progress: .05 })
    expect(face()).toBeGreaterThan(0)
    expect(face()).toBeLessThan(.4)
    await rerender({ progress: .31 })
    expect(Number(mark()!.getAttribute('opacity'))).toBe(0)
    await rerender({ progress: .39 })
    expect(Number(mark()!.getAttribute('opacity'))).toBeGreaterThan(.2)
    expect(Number(mark()!.getAttribute('opacity'))).toBeLessThan(.9)
    const growing = mark()!.innerHTML
    await rerender({ progress: .61 })
    expect(mark()!.innerHTML).not.toBe(growing)
    expect(mark()!.closest('.tabletop-face')).toBe(container.querySelector('.tabletop-face'))
    expect(mark()!.getAttribute('data-anchor')).toBe('portrait')
    expect(container.querySelector('.tabletop-fx__ink .tabletop-fx__stamp')).toBeNull()
    await rerender({ progress: .88 })
    expect(face()).toBe(1)
    expect(container.querySelector('.tabletop-fx__trail,.tabletop-fx__aim')).toBeNull()
    await rerender({ progress: 1 })
    expect(Number(mark()!.getAttribute('opacity'))).toBe(0)
  })

  it('keeps a berserker’s public attack or counter and its wielding arm in one frame, then lands at the defender', async () => {
    const { container, rerender } = render(TabletopPlayFx, {
      props: { ...board, kind: 'attack', sourceRole: 'berserker', cardImageUrl: '/image/huoYanZhan.png', progress: .20 },
    })
    const picture = () => container.querySelector('.tabletop-face [data-testid="tabletop-card-art"]')?.getAttribute('src')
    expect(container.querySelector('[data-testid="tabletop-played-card"]')!.getAttribute('src')).toBe('/image/huoYanZhan.png')
    expect(picture()).toBe('/characters/art/berserker.webp')
    await rerender({ progress: .6 })
    expect(picture()).toBe('/characters/art/berserker.webp')
    expect(container.querySelector('.tabletop-face [data-brush="sweeping-steel"]')).toBeTruthy()
    expect(container.querySelector('.tabletop-fx__trail')).toBeNull()
    await rerender({ progress: .72 })
    expect(container.querySelector('.tabletop-fx__trail')).toBeTruthy()
    await rerender({ progress: .9 })
    expect(container.querySelector('[data-anchor="seat"]')?.getAttribute('transform')).toContain('translate(990,310)')
    await rerender({ kind: 'counter', progress: .6 })
    expect(container.querySelector('.tabletop-face [data-brush="sweeping-steel"]')).toBeNull()
    expect(container.querySelector('.tabletop-face__local-ink [data-skill-ink="cut"]')).toBeTruthy()
    await rerender({ sourceRole: 'archer' })
    expect(picture()).toBe('/characters/art/archer.webp')
    await rerender({ sourceRole: 'berserker', cardImageUrl: undefined })
    expect(picture()).toBe('/characters/art/berserker.webp')
    expect(container.querySelector('[data-testid="tabletop-played-card"]')).toBeNull()
  })

  it.each(['attack', 'counter', 'missile', 'magic', 'status'] as const)('stages both participants, lands on the recipient, then returns them for %s', async kind => {
    const from = kind === 'counter' ? board.to : board.from
    const to = kind === 'counter' ? board.from : board.to
    const { container, rerender } = render(TabletopPlayFx, {
      props: { from, to, focus: board.focus, kind, sourceName: '封印师', sourceRole: 'sealer', sourcePortraitUrl: '/sealer.webp',
        targetMode: 'single', targetName: '神官', targetRole: 'priest',
        cardImageUrl: '/image/shuiLianZhan.png', label: '水涟斩', progress: 0 },
    })
    const face = container.querySelector<HTMLElement>('[data-duel-card="source"]')!
    const target = container.querySelector<HTMLElement>('[data-duel-card="target"]')!
    expect(face.style.transform).toContain(`translate(${from.x}px,${from.y}px)`)
    expect(target.style.transform).toContain(`translate(${to.x}px,${to.y}px)`)
    expect(target.querySelector('img')?.getAttribute('src')).toBe('/characters/art/priest.webp')
    expect(target.textContent).toContain('神官')
    expect(face.querySelector('[data-testid="tabletop-card-art"]')?.getAttribute('src')).toBe('/sealer.webp')
    expect(face.querySelector('.tabletop-face__caption [data-testid="tabletop-played-card"]')?.getAttribute('src')).toBe('/image/shuiLianZhan.png')
    expect(face.textContent).toContain(kind === 'counter' ? '封印师 · 应战' : kind === 'attack' ? '封印师 · 攻击' : '封印师 · 法术')
    expect(face.textContent).toContain('水涟斩')
    await rerender({ progress: .09 })
    const midway = face.style.transform
    await rerender({ progress: .4 })
    const sourceX = kind === 'counter' ? 756 : 364
    const targetX = kind === 'counter' ? 364 : 756
    expect(face.style.transform).toContain(`translate(${sourceX}px,220px)`)
    expect(target.style.transform).toContain(`translate(${targetX}px,220px)`)
    expect(face.style.transform).not.toBe(midway)
    await rerender({ progress: .8 })
    expect(face.style.opacity).toBe('1')
    expect(container.querySelector('[data-anchor="duel-target"]')?.getAttribute('transform')).toContain(`translate(${targetX},220)`)
    expect(container.querySelector('[data-anchor="seat"]')).toBeNull()
    await rerender({ progress: 1 })
    expect(face.style.transform).toContain(`translate(${from.x}px,${from.y}px)`)
    expect(target.style.transform).toContain(`translate(${to.x}px,${to.y}px)`)
    await rerender({ progress: .09, reducedMotion: true })
    expect(face.style.transform).toContain(`translate(${sourceX}px,220px)`)
    expect(target.style.transform).toContain(`translate(${targetX}px,220px)`)
    expect(container.querySelector('.tabletop-fx__trail')).toBeNull()
  })

  it('keeps one brush through release and crosses into the arrival mark without a blank frame', async () => {
    const { container, rerender } = render(TabletopPlayFx, {
      props: { ...board, kind: 'skill', skillId: 'plague_death_touch', targets: [board.to], progress: .495 },
    })
    const ready = container.querySelector('.tabletop-fx__charge')
    expect(ready).toBeTruthy()
    await rerender({ progress: .505 })
    expect(container.querySelector('.tabletop-fx__trail')).toBe(ready)
    for (const p of [.72, .73, .75, .77, .79, .805]) {
      await rerender({ progress: p })
      const opacity = (s: string) => Number(container.querySelector(s)?.getAttribute('opacity') || 0)
      expect(opacity('.tabletop-fx__trail') + opacity('.tabletop-fx__stamp'), 'visible energy at ' + p).toBeGreaterThan(.85)
    }
  })

  it('crossfades stationary public poses in order during reduced motion', async () => {
    const { container, rerender } = render(TabletopPlayFx, {
      props: { ...board, kind: 'light', cardImageUrl: '/image/shengGuang.png', reducedMotion: true, progress: 0.12 },
    })
    const pose = () => (container.querySelector('.tabletop-face') as HTMLElement).style.transform
    const stamp = () => container.querySelector('.tabletop-fx__stamp')?.getAttribute('transform')
    const initialPose = pose()
    expect(initialPose).toContain('560px,220px')
    expect(stamp()).toBeUndefined()
    await rerender({ progress: 0.43 })
    expect(container.querySelector('.tabletop-fx__aim')).toBeTruthy()
    expect(pose()).toBe(initialPose)
    await rerender({ progress: 0.65 })
    expect(stamp()).toContain('translate(990,310)')
    const impact = stamp()
    await rerender({ progress: 0.88 })
    expect(stamp()).toBe(impact)
    expect(container.querySelector('.tabletop-fx__trail')).toBeNull()
  })
})
