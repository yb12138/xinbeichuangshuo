import type { HeroStage } from './types'

export default {
  id: 'berserker',
  body: 'cleave',
  trail: { shape: 'sawtooth', width: 1.4, colors: ['#ffd0a0', '#e0202c', '#3a0408'] },
  signature: { skill: 'berserker_tear', shot: 'overheadSplit' },
} satisfies HeroStage
