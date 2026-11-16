import { describe, expect, it } from 'vitest'
import { TABLETOP_MS, tabletopFrame, tabletopTiming } from '../battlePacing'

describe('tabletop pacing', () => {
  it.each([false, true])('advances the spell during the readable window (reduced=%s)', reduced => {
    const spell = tabletopTiming({ kind:'missile' }, TABLETOP_MS.card, reduced)
    const defense = tabletopTiming({ kind:'light' }, TABLETOP_MS.card, reduced)
    expect(spell.readyMs).toBe(200)
    expect(spell.readMs).toBe(800)
    expect(defense.readMs).toBe(1150)
    expect(spell.durationMs + defense.durationMs).toBe(2350)
    const start = tabletopFrame(spell, 200)
    const end = tabletopFrame(spell, 900)
    expect(start.readable && end.readable).toBe(true)
    expect(end.progress).toBeGreaterThan(start.progress)
  })
  it('budgets multiple effects, recipients and payments in one cast', () => {
    const simple = tabletopTiming({ kind:'skill', effects:['heal'] }, TABLETOP_MS.active)
    expect(simple.durationMs).toBe(1800)
    for (const detail of [{effects:['heal','resource']}, {targetIds:['a','b']}, {complexCost:true}]) {
      expect(tabletopTiming({ kind:'skill', ...detail }, TABLETOP_MS.active).durationMs).toBe(2400)
    }
    const pages = tabletopTiming({ kind:'skill', publicCards:[{}, {}, {}] }, TABLETOP_MS.active)
    expect([250,1100,2000].map(at => tabletopFrame(pages, at).cardIndex)).toEqual([0,1,2])
    expect(tabletopFrame(pages, 2200).hold).toBe('effect')
    expect(tabletopFrame(pages, 2400).readable).toBe(false)
    expect(tabletopTiming({kind:'heal'}, TABLETOP_MS.result).durationMs).toBe(TABLETOP_MS.result)
  })
})
