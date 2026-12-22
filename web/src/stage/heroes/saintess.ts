import type { HeroStage } from './types'

export default {
  id: 'saintess',
  body: 'chant',
  trail: { shape: 'petal', width: 1.0, colors: ['#fff6dc', '#ffcf6a', '#6a4210'] },
  signature: { skill: 'saint_heal', shot: 'threeFeathers' },
} satisfies HeroStage
