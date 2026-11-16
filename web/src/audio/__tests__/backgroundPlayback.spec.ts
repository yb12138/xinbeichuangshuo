import { afterEach, describe, expect, it, vi } from 'vitest'

const originalAudioContext = Object.getOwnPropertyDescriptor(window, 'AudioContext')
const originalHidden = Object.getOwnPropertyDescriptor(document, 'hidden')

afterEach(() => {
  if (originalAudioContext) Object.defineProperty(window, 'AudioContext', originalAudioContext)
  else Reflect.deleteProperty(window, 'AudioContext')
  if (originalHidden) Object.defineProperty(document, 'hidden', originalHidden)
  else Reflect.deleteProperty(document, 'hidden')
  vi.unstubAllGlobals()
})

describe('unlocked sound playback across background visibility', () => {
  it('starts no prompt or end audio in the background and leaves each cue available immediately on return', async () => {
    vi.resetModules()
    let hidden = false
    Object.defineProperty(document, 'hidden', { configurable: true, get: () => hidden })
    const start = vi.fn()
    const connect = (destination: unknown) => destination
    const sample = {
      numberOfChannels: 1, length: 4, sampleRate: 1000,
      getChannelData: () => new Float32Array([0.1, 0.2, 0.2, 0.1]),
    }
    let context: TestAudioContext | undefined
    class TestAudioContext {
      state: AudioContextState = 'suspended'
      currentTime = 10
      destination = {}
      resume = vi.fn(async () => { this.state = 'running' })
      decodeAudioData = vi.fn(async () => sample)
      createGain = vi.fn(() => ({
        gain: { value: 1, setValueAtTime: vi.fn(), exponentialRampToValueAtTime: vi.fn() }, connect,
      }))
      createBufferSource = vi.fn(() => ({ buffer: null, connect, start }))
      createOscillator = vi.fn(() => ({
        frequency: { setValueAtTime: vi.fn(), exponentialRampToValueAtTime: vi.fn() },
        connect, start, stop: vi.fn(),
      }))
      constructor() { context = this }
    }
    Object.defineProperty(window, 'AudioContext', { configurable: true, value: TestAudioContext })
    vi.stubGlobal('fetch', vi.fn(async () => ({ ok: true, arrayBuffer: async () => new ArrayBuffer(8) })))

    const { installAudioUnlock, playSfx } = await import('../sfx')
    installAudioUnlock()
    window.dispatchEvent(new Event('pointerdown'))
    await vi.waitFor(() => expect(context?.decodeAudioData).toHaveBeenCalledTimes(5))
    expect(context?.resume).toHaveBeenCalledOnce()
    expect(context?.state).toBe('running')
    const cues = ['prompt', 'victory', 'defeat', 'game-end'] as const

    hidden = true
    for (const cue of cues) playSfx(cue)
    expect(start).not.toHaveBeenCalled()
    expect(context?.createBufferSource).not.toHaveBeenCalled()
    expect(context?.createOscillator).not.toHaveBeenCalled()

    // Audio time does not advance: a hidden call must not consume its 70 ms repeat window.
    hidden = false
    for (const cue of cues) {
      const before = start.mock.calls.length
      playSfx(cue)
      expect(start.mock.calls.length).toBeGreaterThan(before)
    }
    expect(context?.createBufferSource).toHaveBeenCalledTimes(3)
    expect(context?.createOscillator).toHaveBeenCalled()
    const played = start.mock.calls.length
    for (const cue of cues) playSfx(cue)
    expect(start).toHaveBeenCalledTimes(played)
  })
})
