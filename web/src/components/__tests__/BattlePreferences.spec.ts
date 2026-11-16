import { fireEvent, render } from '@testing-library/vue'
import { createPinia, disposePinia, setActivePinia, type Pinia } from 'pinia'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import BattlePreferences from '../BattlePreferences.vue'
import { usePresentationSettingsStore } from '../../stores/presentationSettings.store'

const STORAGE_KEY = 'starcup.presentation.settings'
const originalStorage = Object.getOwnPropertyDescriptor(window, 'localStorage')
const originalMatchMedia = Object.getOwnPropertyDescriptor(window, 'matchMedia')

function memoryStorage(): Storage {
  const entries = new Map<string, string>()
  return {
    get length() { return entries.size },
    clear: () => entries.clear(),
    getItem: key => entries.get(key) ?? null,
    key: index => Array.from(entries.keys())[index] ?? null,
    removeItem: key => { entries.delete(key) },
    setItem: (key, value) => { entries.set(key, value) },
  }
}

function installMotionPreference(initial: boolean) {
  let listener: ((event: MediaQueryListEvent) => void) | undefined
  const media = {
    matches: initial,
    media: '(prefers-reduced-motion: reduce)',
    addEventListener: vi.fn((_type: string, callback: (event: MediaQueryListEvent) => void) => { listener = callback }),
    removeEventListener: vi.fn(),
  }
  Object.defineProperty(window, 'matchMedia', { configurable: true, value: vi.fn(() => media) })
  return {
    media,
    change(matches: boolean) {
      media.matches = matches
      listener?.({ matches } as MediaQueryListEvent)
    },
  }
}

describe('BattlePreferences', () => {
  let pinia: Pinia
  let storage: Storage

  beforeEach(() => {
    storage = memoryStorage()
    Object.defineProperty(window, 'localStorage', { configurable: true, value: storage })
    installMotionPreference(false)
    pinia = createPinia()
    setActivePinia(pinia)
  })

  afterEach(() => {
    disposePinia(pinia)
    if (originalStorage) Object.defineProperty(window, 'localStorage', originalStorage)
    else Reflect.deleteProperty(window, 'localStorage')
    if (originalMatchMedia) Object.defineProperty(window, 'matchMedia', originalMatchMedia)
    else Reflect.deleteProperty(window, 'matchMedia')
  })

  it('persists speed, quick play and reduced motion from the settings controls across sessions', async () => {
    const view = render(BattlePreferences)
    const settings = usePresentationSettingsStore()
    expect(view.getByRole('combobox', { name: '演出速度', hidden: true })).toHaveValue('1')
    expect(settings.quickPlay).toBe(false)
    expect(settings.reducedMotion).toBe(false)

    await fireEvent.update(view.getByRole('combobox', { name: '演出速度', hidden: true }), '0.75')
    await fireEvent.click(view.getByLabelText('快捷出牌'))
    await fireEvent.click(view.getByLabelText('减弱动态'))
    expect(settings.speed).toBe(0.75)
    expect(settings.quickPlay).toBe(true)
    expect(settings.effectiveReducedMotion).toBe(true)
    expect(JSON.parse(storage.getItem(STORAGE_KEY)!)).toEqual({ speed: 0.75, quickPlay: true, reducedMotion: true })

    view.unmount()
    disposePinia(pinia)
    pinia = createPinia()
    setActivePinia(pinia)
    const reopened = render(BattlePreferences)
    expect(reopened.getByRole('combobox', { name: '演出速度', hidden: true })).toHaveValue('0.75')
    expect(reopened.getByLabelText('快捷出牌')).toBeChecked()
    expect(reopened.getByLabelText('减弱动态')).toBeChecked()
  })

  it('honors system reduced motion even when the user preference is off and reacts to OS changes', async () => {
    const motion = installMotionPreference(true)
    const { getByLabelText } = render(BattlePreferences)
    const settings = usePresentationSettingsStore()
    expect(getByLabelText('减弱动态')).not.toBeChecked()
    expect(settings.effectiveReducedMotion).toBe(true)

    await fireEvent.click(getByLabelText('减弱动态'))
    await fireEvent.click(getByLabelText('减弱动态'))
    expect(settings.reducedMotion).toBe(false)
    expect(settings.effectiveReducedMotion).toBe(true)
    motion.change(false)
    expect(settings.effectiveReducedMotion).toBe(false)
    await fireEvent.click(getByLabelText('减弱动态'))
    motion.change(true)
    motion.change(false)
    expect(settings.effectiveReducedMotion).toBe(true)

    settings.$dispose()
    expect(motion.media.removeEventListener).toHaveBeenCalledWith('change', expect.any(Function))
  })

  it('keeps the controls usable when browser storage and media queries are unavailable', async () => {
    Object.defineProperty(window, 'localStorage', { configurable: true, get() { throw new Error('storage unavailable') } })
    Object.defineProperty(window, 'matchMedia', { configurable: true, value: undefined })
    const { getByLabelText, getByRole } = render(BattlePreferences)
    const settings = usePresentationSettingsStore()
    expect(settings.speed).toBe(1)
    expect(settings.effectiveReducedMotion).toBe(false)
    await fireEvent.update(getByRole('combobox', { name: '演出速度', hidden: true }), '2')
    await fireEvent.click(getByLabelText('快捷出牌'))
    await fireEvent.click(getByLabelText('减弱动态'))
    expect(settings.speed).toBe(2)
    expect(settings.quickPlay).toBe(true)
    expect(settings.effectiveReducedMotion).toBe(true)
  })
})
