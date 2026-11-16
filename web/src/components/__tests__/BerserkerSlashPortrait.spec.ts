import { render } from '@testing-library/vue'
import { describe, expect, it } from 'vitest'
import { berserkerPoseAt, bladeTipAt, type BerserkerVariant } from '../../constants/berserkerPose'
import BerserkerSlashPortrait from '../BerserkerSlashPortrait.vue'

const src = '/characters/art/berserker.webp'
const variants: BerserkerVariant[] = ['attack', 'counter', 'frenzy', 'tear', 'roar', 'blood-blade']

describe('berserker illustration layers', () => {
  it('moves the arm, grip and axe and can be scrubbed back to the same drawing', async () => {
    const { getByTestId, rerender } = render(BerserkerSlashPortrait, { props: { src, progress: .51 } })
    const panel = getByTestId('berserker-slash-portrait')
    const pose = () => ['hip', 'upper-arm', 'forearm', 'weapon'].map(part =>
      panel.querySelector(`[data-part="${part}"]`)!.getAttribute('transform'))
    const raised = pose()
    expect(panel.dataset.pose).toBe('raise')
    expect(getByTestId('tabletop-card-art').getAttribute('src')).toBe(src)
    expect(panel.querySelector('[data-part="grip"]')).toBeTruthy()
    await rerender({ progress: .68 })
    expect(panel.dataset.pose).toBe('strike')
    for (const [i, transform] of pose().entries()) expect(transform).not.toBe(raised[i])
    await rerender({ progress: .51 })
    expect(pose()).toEqual(raised)
    await rerender({ progress: 1 })
    expect(panel.dataset.pose).toBe('ready')
    expect(panel.querySelector('.berserker-joints')?.getAttribute('opacity')).toBe('0')
  })

  it('forms a full diagonal cut and distinguishes it from a chambered self-buff', () => {
    const up = bladeTipAt('attack', .51), impact = bladeTipAt('attack', .68)
    expect(impact.x - up.x).toBeGreaterThan(80)
    expect(impact.y - up.y).toBeGreaterThan(120)
    expect(bladeTipAt('frenzy', .68).x).toBeLessThan(impact.x - 60)
    expect(berserkerPoseAt('roar', .51).chest).toBeLessThan(berserkerPoseAt('frenzy', .51).chest)
    for (const variant of variants) {
      const resting = bladeTipAt(variant, 0), sheathed = bladeTipAt(variant, 1)
      expect(sheathed.x).toBeCloseTo(resting.x, 5)
      expect(sheathed.y).toBeCloseTo(resting.y, 5)
      for (const t of [.40, .51, .61, .68, .77]) {
        const before = bladeTipAt(variant, t - .00001), after = bladeTipAt(variant, t + .00001)
        expect(Math.hypot(after.x - before.x, after.y - before.y)).toBeLessThan(.07)
      }
    }
  })

  it('preserves the original print in reduced motion at every phase', async () => {
    const { getByTestId, rerender } = render(BerserkerSlashPortrait, { props: { src, variant: 'roar', progress: .51, reduced: true } })
    const panel = getByTestId('berserker-slash-portrait')
    expect(panel.querySelector('svg')).toBeNull()
    await rerender({ progress: .68 })
    expect(panel.dataset.pose).toBe('ready')
    expect(getByTestId('tabletop-card-art').tagName).toBe('IMG')
    expect(panel.querySelector('[data-part="weapon"]')).toBeNull()
  })
})
