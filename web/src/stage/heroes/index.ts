import type { HeroStage } from './types'

export type { Body, HeroStage } from './types'

const modules = import.meta.glob<{ default: HeroStage }>(['./*.ts', '!./index.ts', '!./types.ts'], { eager: true })

export const HERO_STAGES: Record<string, HeroStage> = Object.fromEntries(Object.values(modules).map(m => [m.default.id, m.default]))

const FALLBACK: HeroStage = { id: '', body: 'chant', trail: { shape: 'plain', width: 1 }, signature: { skill: '', shot: '' } }

export function heroStage(role: string): HeroStage {
  return HERO_STAGES[role] ?? { ...FALLBACK, id: role }
}
