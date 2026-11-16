import { render } from '@testing-library/vue'
import { createPinia, setActivePinia } from 'pinia'
import { beforeEach, describe, expect, it } from 'vitest'
import StageOverlay from '../StageOverlay.vue'
import { useStageQueueStore } from '../../stores/stageQueue.store'
describe('StageOverlay morale', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
  })

  it('shows the actual morale change once and clears it on restore', async () => {
    const store = useStageQueueStore()
    store.enqueue({type:'morale-change',camp:'Red',before:15,after:13,cause:'封印师爆牌'})
    store.tick(0)
    const view = render(StageOverlay,{props:{rootEl:null}})
    expect(await view.findByTestId('morale-change')).toHaveTextContent('红方士气-215 → 13封印师爆牌')
    store.flushStatic()
    await view.rerender({rootEl:null})
    expect(view.queryByTestId('morale-change')).toBeNull()
  })

})
