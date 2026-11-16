import { render } from '@testing-library/vue'
import { describe, expect, it } from 'vitest'
import { PLAY_BEATS } from '../../constants/tabletopChoreography'
import SkillPortraitMotion from '../SkillPortraitMotion.vue'

const { faceReady, aim, release, arrival } = PLAY_BEATS.cast

function camera(image: HTMLElement) {
  const transform = image.style.transform
  if (!transform) return { x: 0, y: 0, scale: 1 }
  const values = transform.match(/^translate\(([^%]+)%,\s*([^%]+)%\) scale\(([^)]+)\)$/)!
  return { x: Number(values[1]), y: Number(values[2]), scale: Number(values[3]) }
}

describe('skill illustration camera', () => {
  it('holds the unaltered print while reading and restores that pose after release', async () => {
    const { getByTestId, rerender } = render(SkillPortraitMotion, { props: {
      src: '/berserker.webp', motion: 'pulse', glyph: 'anger', progress: 0,
    } })
    const img = getByTestId('tabletop-card-art') as HTMLImageElement
    expect(img.tagName).toBe('IMG')
    expect(img.getAttribute('draggable')).toBe('false')
    expect(img.alt).toBe('')
    expect(img.dataset.portraitMotion).toBe('frenzy')
    expect(camera(img).scale).toBeGreaterThan(1)
    for (const progress of [faceReady, (faceReady + aim) / 2, aim]) {
      await rerender({ progress })
      expect(img.style.transform).toBe('')
    }
    const apex = release + (arrival - release) * .22
    await rerender({ progress: apex })
    const pushed = camera(img)
    expect(pushed.scale).toBeGreaterThan(1.07)
    await rerender({ progress: apex + .0001 })
    expect(camera(img).scale).toBeCloseTo(pushed.scale, 5)
    await rerender({ progress: arrival })
    expect(img.style.transform).toBe('')
    await rerender({ progress: apex })
    expect(camera(img)).toEqual(pushed)
  })

  it('uses a gentler rise for healing and a directional sweep for blades, with no exposed edges', async () => {
    const { getByTestId, rerender } = render(SkillPortraitMotion, { props: {
      src: '/saintess.webp', motion: 'pulse', glyph: 'holy-cross', progress: release,
    } })
    const img = getByTestId('tabletop-card-art')
    expect(img.dataset.portraitMotion).toBe('rise')
    const healingScale = camera(img).scale
    await rerender({ motion: 'storm', glyph: 'sword-qi' })
    expect(img.dataset.portraitMotion).toBe('sweep')
    expect(camera(img).scale).toBeGreaterThan(healingScale)
    for (let frame = 0; frame <= 100; frame += 2) {
      await rerender({ progress: frame / 100 })
      const { x, y, scale } = camera(img)
      expect(scale).toBeLessThan(1.08)
      const surplus = (scale - 1) * 100
      for (const translation of [x, y]) {
        expect(translation).toBeLessThanOrEqual(0)
        expect(translation + surplus).toBeGreaterThanOrEqual(-1e-8)
      }
    }
  })

  it('keeps reduced-motion illustrations and ordinary card art stationary', async () => {
    const { getByTestId, rerender } = render(SkillPortraitMotion, { props: {
      src: '/berserker.webp', motion: 'pulse', glyph: 'anger', progress: release,
      reduced: true,
    } })
    const img = getByTestId('tabletop-card-art')
    expect(img.style.transform).toBe('')
    await rerender({ progress: release + .04, reduced: true })
    expect(img.style.filter).toBe('')
    expect(img.style.transform).toBe('')
    await rerender({ src: '/cards/slash.png', motion: undefined, reduced: false })
    expect(img.getAttribute('src')).toBe('/cards/slash.png')
    expect(img.style.transform).toBe('')
    expect(img.style.filter).toBe('')
  })
})
