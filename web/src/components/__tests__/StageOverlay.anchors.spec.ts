import { render } from '@testing-library/vue'
import { createPinia, setActivePinia } from 'pinia'
import { nextTick } from 'vue'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import StageOverlay from '../StageOverlay.vue'
import { useSessionStore } from '../../stores/session.store'
import { useStageQueueStore } from '../../stores/stageQueue.store'

let frame: FrameRequestCallback
beforeEach(() => {
  setActivePinia(createPinia())
  vi.stubGlobal('requestAnimationFrame', (cb: FrameRequestCallback) => { frame = cb; return 1 })
  vi.stubGlobal('cancelAnimationFrame', () => {})
})
afterEach(() => vi.unstubAllGlobals())

it('attaches personal changes to the visible portrait and still transfers stones into the actual pool', async () => {
  const root = document.createElement('div')
  Object.defineProperty(root, 'clientWidth', {value: 1000})
  Object.defineProperty(root, 'clientHeight', {value: 600})
  const anchor = (attr: string, value: string, rect: DOMRect, parent = root) => {
    const el = document.createElement('div')
    el.setAttribute(attr, value)
    el.getBoundingClientRect = () => rect
    parent.append(el)
    return el
  }
  anchor('data-player-anchor', 'p1', new DOMRect(30, 80, 100, 140))
  const seat = anchor('data-player-anchor', 'p2', new DOMRect(860, 80, 100, 140))
  anchor('class', 'seat-chip-gem-mark', new DOMRect(880, 90, 10, 10), seat)
  anchor('data-hand-anchor', '', new DOMRect(400, 530, 200, 40))
  const count = anchor('class', 'player-overlay-stat--hand', new DOMRect(885, 196, 62, 22), seat)
  anchor('class', 'seat-stat-icon', new DOMRect(888, 198, 12, 14), count)
  anchor('data-camp-anchor', 'Blue:gem', new DOMRect(940, 4, 10, 10))
  const face = anchor('data-stage-portrait', 'p2', new DOMRect(570, 100, 140, 180))
  face.style.opacity = '1'
  useSessionStore().myPlayerId = 'p1'
  const store = useStageQueueStore()
  store.enqueue({type:'tabletop-play', action: {kind: 'attack', fromPlayerId:'p1', toPlayerId:'p2', label:'火焰斩'}})
  store.tick(0)
  const duration = {expiresAt: 6000}
  store.valueChips.push({id: 61, playerId: 'p2', text: '治疗上限 2 → 3', color: 'neutral', ...duration})
  store.statusChanges.push({id: 62, playerId:'p2', added: true, markKind: 'status', statusKey: 'Poison', ...duration})
  store.formChanges.push({id: 63, playerId:'p2', form:'example', label:'形态', ...duration})
  store.stoneFlights.push({id: 64, playerId:'p2', camp:'Blue', stone:'gem', count:1, toCamp:false, ...duration})
  store.handFlights.push({id: 65, fromPlayerId:'p1', toPlayerId:'p2', count: 1, ...duration})
  const view = render(StageOverlay, { props:{rootEl:root} })
  frame(200)
  await nextTick()
  await nextTick()
  const chip = view.getByText('治疗上限 2 → 3')
  expect(chip.style.left).toBe('640px')
  expect(view.queryByTestId('stage-impact')).toBeNull()
  expect(view.getByTestId('stage-form-banner').style.left).toBe('640px')
  expect(view.getByTestId('stage-status-fly').style.offsetPath).toContain('592.0,258.0')
  expect(view.getByTestId('stage-stone-flight').style.offsetPath).toContain('885.0,95.0')
  expect(view.getByTestId('stage-hand-flight').style.offsetPath).toContain('M500.0,550.0')
  expect(view.getByTestId('stage-hand-flight').style.offsetPath).toContain('894.0,205.0')
  face.remove()
  frame(400)
  await nextTick()
  await nextTick()
  expect(chip.style.left).not.toBe('640px')
  expect(view.getByTestId('stage-form-banner').style.right).toBe('154px')
  expect(view.getByTestId('stage-status-fly').style.offsetPath).toContain('882.0,198.0')
})
