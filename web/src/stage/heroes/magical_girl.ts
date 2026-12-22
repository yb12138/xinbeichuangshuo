import type { HeroStage } from './types'

export default {
  id: 'magical_girl',
  body: 'chant',
  trail: { shape: 'petal', width: 1.0, colors: ['#ffe8fb', '#ff5fb4', '#5a0a4a'] },
  signature: { skill: 'destruction_storm', shot: 'twinMeteors' },
} satisfies HeroStage
