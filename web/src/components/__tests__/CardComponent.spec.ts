import { fireEvent, render } from '@testing-library/vue'
import { describe, expect, it } from 'vitest'
import CardComponent from '../CardComponent.vue'
import type { Card } from '../../types/game'

function buildCard(overrides: Partial<Card> = {}): Card {
  return { id: 'c1', name: '火焰斩', type: 'Attack', element: 'Fire', damage: 2, description: '', ...overrides }
}

describe('CardComponent 命格', () => {
  it('shows the faction as a seal at the top of the card instead of in the footer ribbon', () => {
    const { getByTestId, container } = render(CardComponent, { props: { card: buildCard({ faction: '圣' }) } })
    const seal = getByTestId('card-fate-seal')
    expect(seal.textContent?.trim()).toBe('圣')
    expect(seal.getAttribute('title')).toBe('圣命格')
    expect(container.querySelector('.card-ribbon-text')?.textContent).not.toContain('圣')
  })

  it('preserves the printed element, zero power and unique skill when resolving a conversion', async () => {
    const { container, rerender } = render(CardComponent, { props: {
      card: buildCard({ damage: 0, exclusive_skill1: '火之封印' }), presentationOnly: true, effectiveElement: 'Water', effectiveDamage: 3,
    } })
    expect(container.querySelector('.card-element-medal')).toHaveClass('badge-fire')
    expect(container.querySelector('.card-print-values')).toHaveTextContent('威力 0')
    expect(container.querySelector('.card-print-conversion')).toHaveTextContent('视为水系 · 威力3')
    expect(container.querySelector('.card-exclusive-row')).toHaveTextContent('火之封印')
    expect(container.querySelector('button')).toBeNull()
    await rerender({ card: buildCard({ damage: undefined }) })
    expect(container.querySelector('.card-print-values')).toBeNull()
  })

  it('omits the seal for cards without a faction', () => {
    const { queryByTestId } = render(CardComponent, { props: { card: buildCard() } })
    expect(queryByTestId('card-fate-seal')).toBeNull()
  })

  it('selects a playable card with Enter and Space without activating its nested details', async () => {
    const { getByRole, emitted, getByLabelText } = render(CardComponent, { props: { card: buildCard({ description: '卡牌说明' }), selectable: true, index: 2 } })
    const card = getByRole('button', { name: '选择火焰斩' })
    expect(card.getAttribute('tabindex')).toBe('0')
    await fireEvent.keyDown(card, { key: 'Enter' })
    await fireEvent.keyDown(card, { key: ' ' })
    await fireEvent.keyDown(getByLabelText('查看描述'), { key: 'Enter' })
    expect(emitted().click).toEqual([[2], [2]])
  })

  it('prints both hand skills and selects the card directly only while playable', async () => {
    const { getByTestId, queryByRole, getByText, emitted, rerender } = render(CardComponent, { props: {
      card: buildCard({ exclusive_skill1: '火之封印', exclusive_skill2: '灵魂震爆' }), handCard: true, medium: true, index: 2,
    } })
    const card = getByTestId('hand-card-2')
    expect(card).toContainElement(getByText('火之封印'))
    expect(card).toContainElement(getByText('灵魂震爆'))
    expect(queryByRole('button')).toBeNull()
    await fireEvent.click(card)
    expect(emitted().click).toBeUndefined()
    await rerender({ selectable: true })
    await fireEvent.click(getByText('灵魂震爆'))
    expect(emitted().click).toEqual([[2]])
    expect(queryByRole('dialog')).toBeNull()
  })

  it('does not expose the identity of a face-down selectable card to keyboard users', () => {
    const { getByRole, queryByRole } = render(CardComponent, { props: { card: buildCard(), selectable: true, faceDown: true, index: 0 } })
    expect(getByRole('button', { name: '选择盖牌' })).toBeTruthy()
    expect(queryByRole('button', { name: '选择火焰斩' })).toBeNull()
  })
})
