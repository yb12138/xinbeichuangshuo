/** Nominal milliseconds at 1×, shared by the live table and the preview. */
export const TABLETOP_MS = {
  attack: 1000, card: 1600, active: 1800, signature: 2400, trigger: 1800,
  targets: 900, response: 1350, result: 900, reduced: 1050,
} as const

export const CARD_READ_MS = 1400
export const SKILL_IMPACT_MS = 400
const ENTRY_MS = 200

interface TabletopSubject {
  kind: string
  skillStage?: string
  publicCards?: readonly { reason?: string }[]
  effects?: readonly string[]
  targetIds?: readonly string[]
  targetMode?: string
  complexCost?: boolean
  cardImageUrl?: string
}

export function tabletopTiming(action: TabletopSubject, motionMs: number, _reduced = false) {
  const cards = action.publicCards ?? []
  const pages = cards.every(card => card.reason === 'discard') ? Math.min(1, cards.length) : cards.length
  const skill = action.kind === 'skill' && action.skillStage !== 'cards'
  const defense = action.kind === 'light' || action.kind === 'shield'
  const complex = action.complexCost || (action.effects?.length ?? 0) > 1 ||
    (action.targetIds?.length ?? 0) > 1 || action.targetMode === 'group' || cards.length > 1
  const hasFace = skill || defense || pages > 0 || ['attack', 'counter', 'missile', 'magic'].includes(action.kind) ||
    (action.kind === 'status' && !!action.cardImageUrl)
  let durationMs = motionMs
  if (skill) durationMs = complex ? TABLETOP_MS.signature : TABLETOP_MS.active
  else if (defense) durationMs = TABLETOP_MS.response
  else if (!complex && ['attack', 'counter', 'missile'].includes(action.kind)) durationMs = TABLETOP_MS.attack
  else if (hasFace) durationMs = ENTRY_MS + CARD_READ_MS
  const readyMs = hasFace ? ENTRY_MS : 0
  const readMs = hasFace ? durationMs - readyMs : 0
  return { durationMs, motionMs: durationMs, readyMs, readMs, pages, effectMs: skill ? SKILL_IMPACT_MS : 0 }
}

export type TabletopTiming = ReturnType<typeof tabletopTiming>

/** The print stays legible independently of a moving stroke or stationary result. */
export function tabletopFrame(timing: TabletopTiming, elapsedMs: number) {
  const at = Math.max(0, Math.min(elapsedMs, timing.durationMs))
  const progress = at / timing.durationMs
  const cardIndex = Math.min(Math.max(0, timing.pages - 1),
    Math.floor(Math.max(0, at - timing.readyMs) * timing.pages / Math.max(1, timing.readMs)))
  const readable = timing.readMs > 0 && at >= timing.readyMs && at < timing.durationMs
  const impact = readable && timing.effectMs > 0 && at >= timing.durationMs - timing.effectMs
  const hold: 'read' | 'effect' | undefined = impact ? 'effect' : readable ? 'read' : undefined
  return { progress, cardIndex, hold, readable }
}
