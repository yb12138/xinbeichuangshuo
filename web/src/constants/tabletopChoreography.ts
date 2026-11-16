// Fractions of one cue on the stage clock. The durations come from battlePacing.
export const PLAY_BEATS = {
  cast: { faceReady: 0.18, aim: 0.30, release: 0.50, arrival: 0.73 },
  missile: { faceReady: 0.12, aim: 0.10, release: 0.14, arrival: 0.94 },
  attack: { faceReady: 0.18, aim: 0.30, release: 0.50, arrival: 0.75 },
  // Leave the painted blade during the downswing.
  slash: { faceReady: 0.18, aim: 0.57, release: 0.64, arrival: 0.89 },
  // A confirmed target or cardless spell has no additional portrait to read.
  target: { faceReady: 0, aim: 0, release: 0.25, arrival: 0.65 },
  // Reduced motion uses stationary poses and an earlier crossfade to the mark.
  reduced: { faceReady: 0, aim: 0.30, release: 0.48, arrival: 0.54 },
  reducedTarget: { faceReady: 0, aim: 0, release: 0.25, arrival: 0.38 },
} as const

export type TabletopBeats = (typeof PLAY_BEATS)[keyof typeof PLAY_BEATS]

/** Zero velocity at both ends, sampled by the stage clock in live play or when scrubbing. */
export function smoothInterval(progress: number, start: number, end: number): number {
  const t = Math.max(0, Math.min(1, (progress - start) / (end - start)))
  return t * t * (3 - 2 * t)
}

export function castPhase(progress: number, beats: TabletopBeats, hasDestination: boolean) {
  if (!hasDestination && progress >= beats.faceReady && progress < beats.release) return 'charge'
  if (progress >= (hasDestination ? beats.arrival : beats.release)) return 'arrival'
  if (!hasDestination || progress < beats.aim) return 'reveal'
  return progress < beats.release ? 'aim' : 'release'
}
