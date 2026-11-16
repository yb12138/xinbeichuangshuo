import { defineStore } from 'pinia'
import { computed, onScopeDispose, ref } from 'vue'

export const PRESENTATION_SPEEDS = [0.75, 1, 1.5, 2] as const
export type PresentationSpeed = typeof PRESENTATION_SPEEDS[number]
function isPresentationSpeed(value: unknown): value is PresentationSpeed {
  return PRESENTATION_SPEEDS.some(speed => speed === value)
}
const STORAGE_KEY = 'starcup.presentation.settings'

function loadSettings(): Record<string, unknown> {
  try {
    if (typeof window === 'undefined') return {}
    return JSON.parse(window.localStorage.getItem(STORAGE_KEY) || '{}') || {}
  } catch {
    return {}
  }
}

/** Presentation preferences never change rules, legal choices or server timing. */
export const usePresentationSettingsStore = defineStore('presentationSettings', () => {
  const saved = loadSettings()
  const speed = ref<PresentationSpeed>(isPresentationSpeed(saved.speed) ? saved.speed : 1)
  const reducedMotion = ref(saved.reducedMotion === true)
  const quickPlay = ref(saved.quickPlay === true)
  const media = typeof window !== 'undefined' && typeof window.matchMedia === 'function'
    ? window.matchMedia('(prefers-reduced-motion: reduce)')
    : null
  const systemReducedMotion = ref(media?.matches ?? false)
  const onMotionChange = (event: MediaQueryListEvent) => { systemReducedMotion.value = event.matches }
  media?.addEventListener?.('change', onMotionChange)
  onScopeDispose(() => media?.removeEventListener?.('change', onMotionChange))
  const effectiveReducedMotion = computed(() => reducedMotion.value || systemReducedMotion.value)

  function persist() {
    try {
      if (typeof window !== 'undefined') {
        window.localStorage.setItem(STORAGE_KEY, JSON.stringify({
          speed: speed.value, reducedMotion: reducedMotion.value, quickPlay: quickPlay.value,
        }))
      }
    } catch { /* Private browsing still keeps preferences for this session. */ }
  }

  function setSpeed(value: number) {
    if (!isPresentationSpeed(value)) return
    speed.value = value
    persist()
  }
  function setReducedMotion(value: boolean) { reducedMotion.value = value; persist() }
  function setQuickPlay(value: boolean) { quickPlay.value = value; persist() }

  return { speed, reducedMotion, quickPlay, effectiveReducedMotion, setSpeed, setReducedMotion, setQuickPlay }
})
