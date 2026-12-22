import type { HeroStage } from './types'

export default {
  id: 'assassin',
  body: 'close',
  trail: { shape: 'twin', width: 0.9, colors: ['#d8ffe8', '#24c07a', '#06301e'] },
  signature: { skill: 'stealth', shot: 'glassVeil' },
} satisfies HeroStage
