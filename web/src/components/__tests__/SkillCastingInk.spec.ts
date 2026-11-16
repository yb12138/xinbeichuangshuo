import { render } from '@testing-library/vue'
import { describe, expect, it } from 'vitest'
import { skillInkAccents } from '../../constants/skillInkAccents'
import SkillCastingInk from '../SkillCastingInk.vue'
import { MARK_GLYPHS } from '../marks/markGlyphs'
import { SKILL_ANIMATION_MAP } from '../../constants/skillAnimationMap'

describe('illustrated casting strokes', () => {
  it('renders a distinct secondary brush when two skills share a gesture, emblem and element', async () => {
    const { container, rerender } = render(SkillCastingInk, {
      props: { skillId:'mb_multi_shot', motion:'shot', glyph:'wing-arrow', progress:.8, reduced:false },
    })
    const signatures = new Set<string>()
    for (const [id, spec] of Object.entries(SKILL_ANIMATION_MAP)) {
      if (spec.ruleOnly) continue
      await rerender({ skillId:id, motion:spec.motion, glyph:spec.glyph, element:spec.element })
      const ink = container.querySelector('.casting-ink')!
      const stroke = ink.querySelector('.casting-ink__accent')
      if (skillInkAccents[id]) {
        expect(stroke?.querySelector('path[fill-rule]')?.getAttribute('d'), id).toBeTruthy()
        expect(stroke?.querySelector('path[stroke-dasharray]')?.getAttribute('d'), id).toBeTruthy()
      }
      const signature = [spec.motion, spec.glyph, spec.element, ink.getAttribute('data-accent'), stroke?.getAttribute('data-motif')].join('|')
      expect(signatures.has(signature), id).toBe(false)
      signatures.add(signature)
    }
  })

  it('distinguishes the wind and lightning casts that both use a wing arrow', async () => {
    const { container, rerender } = render(SkillCastingInk, {
      props: { motion: 'storm', glyph: 'wing-arrow', element: 'Wind', progress: .62, reduced: false },
    })
    const wind = container.querySelector('[data-brush="vortex"] path')!.getAttribute('d')
    await rerender({ element: 'Thunder' })
    const thunder = container.querySelector('[data-brush="lightning"] path')!.getAttribute('d')
    expect(thunder).not.toBe(wind)
    expect(container.querySelector('path[paint-order="stroke"]')?.getAttribute('d')).toBe(MARK_GLYPHS['wing-arrow'])
    await rerender({ glyph: 'sword-qi', element: 'Wind' })
    expect(container.querySelector('[data-brush="wind-blades"] .steel')).toBeTruthy()
  })

  it('keeps the four berserker modifiers distinct from each other and from other roles sharing their glyphs', async () => {
    const { container, rerender } = render(SkillCastingInk, {
      props: { skillId: 'berserker_tear', motion: 'cut', glyph: 'fang', progress: .25, reduced: false },
    })
    const fissures = container.querySelector('[data-brush="rending-cleft"] .cleft-branches')!
    expect(fissures.getAttribute('opacity')).toBe('0')
    await rerender({ progress: .72 })
    expect(Number(fissures.getAttribute('opacity'))).toBeGreaterThan(0)
    await rerender({ skillId: 'backlash' })
    expect(container.querySelector('.cleft-branches')).toBeNull()

    await rerender({ skillId: 'blood_blade', glyph: 'blood-mark', progress: .26 })
    const echoes = container.querySelector('[data-brush="crimson-afterimage"] > g')!
    expect(echoes.getAttribute('opacity')).toBe('0')
    await rerender({ progress: .75 })
    expect(Number(echoes.getAttribute('opacity'))).toBeGreaterThan(0)

    await rerender({ skillId: 'blood_roar', motion: 'song', glyph: 'fang', progress: .24 })
    const crests = container.querySelectorAll('[data-brush="roar-wave"] > g')
    expect(crests).toHaveLength(3)
    expect(Number(crests[0]!.getAttribute('opacity'))).toBeGreaterThan(0)
    expect(crests[2]!.getAttribute('opacity')).toBe('0')
    await rerender({ progress: 1 })
    expect(crests[2]!.getAttribute('opacity')).toBe('1')

    await rerender({ skillId: 'berserker_frenzy', motion: 'pulse', glyph: 'anger' })
    expect(container.querySelector('[data-brush="rising-fury"]')).toBeTruthy()
    expect(container.querySelector('.blade-echo,.cleft-branches,.roar-thread')).toBeNull()
  })

  it('leaves a broken glint behind the painted blade and shortens its arc for counters', async () => {
    const { container, rerender } = render(SkillCastingInk, {
      props: { skillId: 'berserker_attack', motion: 'cut', glyph: 'sword', progress: .87, reduced: false },
    })
    const leadingEdge = container.querySelector('[data-brush="sweeping-steel"] .swing-glints')!.getAttribute('d')
    expect(container.querySelector('.steel,.blade-echo,.casting-ink__insignia')).toBeNull()
    await rerender({ skillId: 'berserker_counter' })
    const counter = container.querySelector('[data-brush="returning-steel"]')!
    expect(counter.getAttribute('transform')).toContain('scale')
    expect(counter.querySelector('.swing-glints')!.getAttribute('d')).toBe(leadingEdge)
  })

  it('draws the inner armor flare before its outer flare and the anger mark', async () => {
    const { container, rerender } = render(SkillCastingInk, {
      props: { motion: 'pulse', glyph: 'anger', progress: 0, reduced: false },
    })
    const arm = container.querySelector('[data-brush="rising-fury"] > g')!
    const inner = arm.children[0]!
    const outer = arm.children[1]!
    const insignia = container.querySelector('.casting-ink__insignia')!
    const firstPose = inner.getAttribute('transform')
    const innerGuide = container.querySelector('mask[id$="-fury-0"] path')!
    const outerGuide = container.querySelector('mask[id$="-fury-1"] path')!
    expect(innerGuide.getAttribute('stroke-dashoffset')).toBe('1')
    expect(insignia.getAttribute('opacity')).toBe('0')
    await rerender({ progress: .12 })
    expect(inner.getAttribute('transform')).not.toBe(firstPose)
    expect(Number(innerGuide.getAttribute('stroke-dashoffset'))).toBeLessThan(1)
    expect(outerGuide.getAttribute('stroke-dashoffset')).toBe('1')
    expect(outer.getAttribute('opacity')).toBe('0')
    await rerender({ progress: .36 })
    expect(Number(outer.getAttribute('opacity'))).toBeGreaterThan(0)
    expect(Number(outerGuide.getAttribute('stroke-dashoffset'))).toBeLessThan(1)
    expect(insignia.getAttribute('opacity')).toBe('0')
    await rerender({ progress: .68 })
    expect(Number(insignia.getAttribute('opacity'))).toBeGreaterThan(0)
    expect(Number(insignia.getAttribute('opacity'))).toBeLessThan(1)
    expect(container.querySelector('[data-brush="rising-fury"] > g')!.children[0]).toBe(inner)
  })

  it('advances every motion without replacing its painted paths and holds its completed pose', async () => {
    const { container, rerender } = render(SkillCastingInk, {
      props: { motion: 'cut', glyph: 'sword', progress: 0, reduced: false },
    })
    const motions = [...new Set(Object.values(SKILL_ANIMATION_MAP).map(spec => spec.motion))]
    for (const motion of motions) {
      await rerender({ motion, progress: .18, reduced: false })
      const art = container.querySelector('.casting-ink > g')!
      const start = art.innerHTML
      const node = art.querySelector('path')!
      const outline = node.getAttribute('d')
      await rerender({ progress: .61 })
      expect(art.innerHTML, motion).not.toBe(start)
      expect(art.querySelector('path'), motion).toBe(node)
      expect(node.getAttribute('d'), motion).toBe(outline)
      await rerender({ progress: .98 })
      const settled = container.innerHTML
      await rerender({ progress: 1 })
      expect(container.innerHTML, motion).toBe(settled)
      await rerender({ reduced: true, progress: .01 })
      expect(container.innerHTML, motion).toBe(settled)
    }
  })

  it('holds the same spectral silhouette over time in reduced motion', async () => {
    const { container, rerender } = render(SkillCastingInk, {
      props: { motion: 'link', glyph: 'death-palm', progress: .1, reduced: true },
    })
    const firstPose = container.querySelector('[data-skill-ink]')!.innerHTML
    expect(container.querySelector('[data-brush="spectral-grasp"]')).toBeTruthy()
    await rerender({ progress: .95 })
    expect(container.querySelector('[data-skill-ink]')!.innerHTML).toBe(firstPose)
    await rerender({ reduced: false })
    expect(container.querySelector('[data-skill-ink]')!.innerHTML).not.toBe(firstPose)
  })
})
