import { shallowMount } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { beforeEach, describe, expect, it } from 'vitest'
import { characterArtSrc } from '../../constants/characterArt'
import { portraitPalette } from '../../constants/portraitPalette'
import { useSessionStore } from '../../stores/session.store'
import { useSnapshotStore } from '../../stores/snapshot.store'
import { useStageQueueStore, type TabletopCue } from '../../stores/stageQueue.store'
import TabletopPlayFx from '../TabletopPlayFx.vue'
import TabletopPlayLayer from '../TabletopPlayLayer.vue'

const seats = { me: { cx: 140, cy: 330 }, target: { cx: 1090, cy: 260 }, proxy: { cx: 920, cy: 450 } }
const board = { seats, hand: { x: 540, y: 710 }, focus: { x: 630, y: 240 } }

function show(overrides: Partial<TabletopCue> = {}) {
  const queue = useStageQueueStore()
  queue.reset()
  queue.enqueue({ type: 'tabletop-play', action: {
    kind: 'attack', fromPlayerId: 'me', toPlayerId: 'target', targetIds: ['target'],
    label: '暗灭', cardImageUrl: '/image/anMie.png', origin: 'hand', ...overrides,
  } })
  queue.tick(100)
}

describe('TabletopPlayLayer actor and public play binding', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
    const session = useSessionStore()
    session.myPlayerId = 'me'
    session.roomPlayers = [
      { id: 'proxy', name: '三号', camp: 'Red', ready: true, is_online: true, char_role: 'onmyoji' },
    ]
    useSnapshotStore().$patch({
      players: { me: { id: 'me', name: '一号', role: 'berserker' }, target: { id: 'target', name: '二号', role: 'angel' } },
      characters: { berserker: { name: '狂战士' }, onmyoji: { name: '阴阳师' } },
    })
  })

  it('takes even the local attacker from their portrait seat and keeps the printed card independently', () => {
    show()
    const layer = shallowMount(TabletopPlayLayer, { props: board })
    expect(layer.getComponent(TabletopPlayFx).props()).toMatchObject({
      kind: 'attack', from: { x: 140, y: 330 }, to: { x: 1090, y: 260 }, targets: [{ x: 1090, y: 260 }],
      targetMode: 'single', targetName: '天使', targetRole: 'angel', targetPortraitUrl: characterArtSrc('angel'),
      sourceRole: 'berserker', sourceName: '狂战士', sourcePortraitUrl: characterArtSrc('berserker'),
      portraitPalette: portraitPalette('berserker'), label: '暗灭', cardImageUrl: '/image/anMie.png',
    })
  })

  it('uses the current forms for both duel portraits while keeping the actual played card', async () => {
    const snapshot = useSnapshotStore()
    snapshot.$patch({ players: {
      me: { role: 'moon_goddess', form: 'moon_goddess_dark_moon_form' },
      target: { role: 'hero', form: 'hero_exhaustion_form' },
    } })
    show()
    const layer = shallowMount(TabletopPlayLayer, { props: board })
    const play = layer.getComponent(TabletopPlayFx)
    expect(play.props()).toMatchObject({
      sourcePortraitUrl: '/characters/forms/moon_goddess_dark_moon_form.webp',
      targetPortraitUrl: '/characters/forms/hero_exhaustion_form.webp',
      cardImageUrl: '/image/anMie.png',
    })
    snapshot.$patch({ players: { target: { form: '' } } })
    await layer.vm.$nextTick()
    expect(play.props('targetPortraitUrl')).toBe('/characters/art/hero.webp')
  })

  it('waits for the proxy seat, then uses the actual responder and new target even before its snapshot arrives', async () => {
    show({ kind: 'counter', fromPlayerId: 'proxy', toPlayerId: 'me', targetIds: ['me'] })
    const layer = shallowMount(TabletopPlayLayer, { props: { ...board, seats: { me: seats.me } } })
    expect(layer.findComponent(TabletopPlayFx).exists()).toBe(false)
    await layer.setProps({ seats })
    expect(layer.getComponent(TabletopPlayFx).props()).toMatchObject({
      from: { x: 920, y: 450 }, to: { x: 140, y: 330 }, kind: 'counter',
      targetMode: 'single', targetName: '狂战士', targetPortraitUrl: characterArtSrc('berserker'),
      sourceRole: 'onmyoji', sourceName: '阴阳师', sourcePortraitUrl: characterArtSrc('onmyoji'),
      portraitPalette: portraitPalette('onmyoji'), cardImageUrl: '/image/anMie.png',
    })
  })

  it.each(['magic', 'missile', 'status'] as const)('projects a directed %s between the two actual seat portraits', kind => {
    show({ kind })
    const layer = shallowMount(TabletopPlayLayer, { props: board })
    expect(layer.getComponent(TabletopPlayFx).props()).toMatchObject({
      from: { x: 140, y: 330 }, to: { x: 1090, y: 260 }, targetMode: 'single',
      sourcePortraitUrl: characterArtSrc('berserker'), targetRole: 'angel', targetName: '天使',
      targetPortraitUrl: characterArtSrc('angel'), targetPalette: portraitPalette('angel'),
    })
  })

  it('passes the exact physical print and its effective counter type unchanged', () => {
    const publicCards: TabletopCue['publicCards'] = [{
      key:'8:0', reason:'played', actorId:'proxy', effectiveType:'Attack',
      card:{id:'m',name:'魔弹',type:'Magic',element:'Water',damage:2,description:'传递',faction:'幻',exclusive_skill1:'专属'},
    }]
    show({kind:'counter',publicCards})
    const layer = shallowMount(TabletopPlayLayer, {props:board})
    expect(layer.getComponent(TabletopPlayFx).props('publicCards')).toEqual(publicCards)
  })

  it('preserves the lack of a physical card for a virtual strike', async () => {
    const layer = shallowMount(TabletopPlayLayer, { props: board })
    show({ label: '圣屑飓暴', fromPlayerId: 'bow', cardImageUrl: undefined, origin: 'seat' })
    useSnapshotStore().$patch({ players: { bow: { id: 'bow', name: '圣弓', role: 'holy_bow' } } })
    await layer.setProps({ seats: { ...seats, bow: seats.me } })
    expect(layer.getComponent(TabletopPlayFx).props()).toMatchObject({
      kind: 'attack', from: { x: 140, y: 330 }, cardImageUrl: undefined,
      sourcePortraitUrl: characterArtSrc('holy_bow'), label: '圣屑飓暴',
    })
  })
  it('keeps a group release at seats even when this beat reaches one recipient', () => {
    show({ kind: 'skill', skillId: 'sc_hundred_night', skillStage: 'targets', targetMode: 'group' })
    const layer = shallowMount(TabletopPlayLayer, { props: board })
    expect(layer.getComponent(TabletopPlayFx).props()).toMatchObject({
      targetMode: 'group', targets: [{ x: 1090, y: 260 }], targetRole: undefined, targetPortraitUrl: undefined,
    })
  })

  it('does not turn an incoming attack into a self buff target, or invent a target before selection', async () => {
    show({ kind: 'skill', skillId: 'mb_charge', toPlayerId: 'me', targetIds: [] })
    const layer = shallowMount(TabletopPlayLayer, { props: board })
    expect(layer.getComponent(TabletopPlayFx).props()).toMatchObject({ targetMode: 'self', targets: [], targetRole: undefined })
    show({ kind: 'skill', skillId: 'ms_shadow_reject', toPlayerId: 'target', targetIds: ['target'] })
    await layer.vm.$nextTick()
    expect(layer.getComponent(TabletopPlayFx).props()).toMatchObject({ targetMode: 'single', targetRole: 'angel' })
    show({ kind: 'skill', skillId: 'hb_light_burst', toPlayerId: 'me', targetIds: [] })
    await layer.vm.$nextTick()
    expect(layer.getComponent(TabletopPlayFx).props()).toMatchObject({ targetMode: 'pending', targets: [], targetRole: undefined })
  })

})
