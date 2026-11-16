import { fieldScenes } from './fieldScenes'
import { computed, nextTick, reactive, ref, shallowReactive, shallowRef } from 'vue'
import { defineStore } from 'pinia'
import type { BattleTurnPage } from '../types/generated'
import type { ActionFlowDTO, TimelineEvent, TimelineNotifyPayload } from '../network/protocol'
import { projectBattleTurn, type BattleScene } from './battleScenes'
import { ROLE_NAME_MAP } from '../constants/roleNameMap'
import { useSnapshotStore } from './snapshot.store'

import type { PublicCardReading } from '../components/PublicCardReader.vue'

interface Turn {
  events: Map<number, TimelineEvent>
  flows: Map<string, { seq: number; flow: ActionFlowDTO }>
}
export const useBattleRecordStore = defineStore('battleRecord', () => {
  const snapshot = useSnapshotStore()
  const turns = new Map<number, Turn>()
  const pages = shallowReactive(new Map<number, BattleScene[]>())
  const fieldIndexes = new Map<number, ReturnType<typeof fieldScenes>>()
  const loaded = reactive(new Set<number>())
  const latest = ref<BattleScene>()
  const shown = shallowReactive(new Map<string, BattleScene>())
  const shownTurn = ref(-1)
  const shownScenes = computed(() => (pages.get(shownTurn.value) || []).flatMap(s => {
    const painted = shown.get(s.id)
    return painted ? [painted] : []
  }))
  function showScene(scene: BattleScene) {
    if (scene.turn < shownTurn.value) return
    if (scene.turn > shownTurn.value) {
      shown.clear()
      shownTurn.value = scene.turn
    }
    shown.set(scene.id, scene)
  }
  // Add the pair when its actual card is on stage. A later server snapshot can
  // already know the verdict while the spectator is still reading this play.
  function showStrike(id: string, cards: BattleScene['cards']) {
    if (shown.has(id)) return
    for (const page of [...pages.values()].reverse()) {
      const scene = page.find(s => s.strike && s.id === id)
      if (scene) {
        showScene({ ...scene, cards, damage: undefined, summary: undefined, result: '', details: [], backs: [], settled: false })
        return
      }
    }
  }
  const restored = ref(false)
  const archiveAvailable = ref(false)
  const pending = new Map<number, BattleScene[]>()
  const reader = shallowRef<{ readings: PublicCardReading[]; key: string; opener: HTMLElement }>()
  const actorOnRight = reactive(new Map<string, boolean>())
  function inspect(readings: PublicCardReading[], key: string, opener: HTMLElement) {
    reader.value = { readings, key, opener }
  }
  function closeReader() {
    const opener = reader.value?.opener
    reader.value = undefined
    nextTick(() => {
      if (opener?.isConnected) opener.focus()
    })
  }
  let match = ''
  function reset() {
    reader.value = undefined
    archiveAvailable.value = false
    actorOnRight.clear()
    match = ''
    turns.clear()
    fieldIndexes.clear()
    pages.clear()
    loaded.clear()
    pending.clear()
    shown.clear()
    shownTurn.value = -1
    latest.value = undefined
    restored.value = false
  }
  function merge(turn: number, events: TimelineEvent[], flows: ActionFlowDTO[], seq: number, live = false) {
    let bucket = turns.get(turn)
    if (!bucket) {
      bucket = { events: new Map(), flows: new Map() }
      turns.set(turn, bucket)
    }
    for (const e of events) bucket.events.set(e.event_id, e)
    for (const flow of flows)
      if ((bucket.flows.get(flow.flow_id)?.seq ?? -1) <= seq) bucket.flows.set(flow.flow_id, { seq, flow })
    const name = (id: string) => {
      const player = snapshot.players[id]
      return (
        snapshot.characters[player?.role || '']?.name || ROLE_NAME_MAP[player?.role || ''] || player?.name || id
      )
    }
    const ordered = [...bucket.events.values()].sort((a, b) => a.event_id - b.event_id)
    const graphs = [...bucket.flows.values()].map(item => item.flow)
    const fields = fieldScenes(turn, ordered, graphs, name, live)
    fieldIndexes.set(turn, fields)
    const records = projectBattleTurn(turn, ordered, graphs, name, fields)
    const previous = pages.get(turn) || []
    pages.set(turn, records)
    const known = new Map(previous.map((s) => [s.id, s]))
    return records.filter((scene) => JSON.stringify(known.get(scene.id)) !== JSON.stringify(scene))
  }
  function publish(scenes: BattleScene[], recovery = false) {
    if (recovery) restored.value = true
    for (const scene of scenes) {
      if (!scene.settled || !pages.get(scene.turn)?.some(item => item.id === scene.id)) continue
      showScene(scene)
      if (
        !latest.value ||
        latest.value.turn < scene.turn ||
        (latest.value.turn === scene.turn && (latest.value.order <= scene.order ||
          !pages.get(scene.turn)?.some(item => item.id === latest.value!.id)))
      )
        latest.value = scene
    }
  }
  function receive(payload: TimelineNotifyPayload) {
    const changedFields: BattleScene[] = []
    if (!payload.match_id) return changedFields
    if (match && match !== payload.match_id) {
      reset()
    }
    match = payload.match_id
    const events = payload.events || []
    const ids = [...new Set(events.map((e) => e.turn_id))]
    for (const id of ids) {
      const part = events.filter((e) => e.turn_id === id)
      const flows = (payload.action_flows || []).filter(
        (f) =>
          ids.length === 1 ||
          part.some(
            (e) =>
              e.action_id === f.action_id ||
              (f.narrative_window_id && e.narrative_window_id === f.narrative_window_id),
          ),
      )
      const changes = merge(id, part, flows, payload.seq_end, !payload.is_replay)
      changedFields.push(...changes.filter(s => s.fieldTarget))
      if (payload.is_replay) publish(changes, true)
      else if (changes.length) pending.set(payload.seq_end, [...(pending.get(payload.seq_end) || []), ...changes])
    }
    return changedFields
  }
  // A new counter or missile hop declares the result of the preceding pair.
  // Its own response can stay open indefinitely, so the previous frame cannot
  // wait for the event barrier behind that second decision.
  function retirePreceding(id: string, kind: 'counter' | 'missile') {
    for (const scenes of [...pages.values()].reverse()) {
      const scene = scenes.find((s) => s.id === id)
      if (!scene) continue
      restored.value = false
      publish([
        scene.settled ? scene : { ...scene, settled: true, result: kind === 'counter' ? '被应战' : '魔弹传递' },
      ])
      return
    }
  }
  function relatedFieldTurn(scene: BattleScene) {
    const placing = !!scene.placedCardId
    if (!placing && !scene.triggerCardId) return
    const ordered = [...pages.keys()].sort((a, b) => placing ? a - b : b - a)
    for (const turn of ordered) {
      if (pages.get(turn)?.some(other => other.actor === scene.actor && other.targets[0] === scene.targets[0] &&
        (placing ? other.order > scene.order && other.triggerCardId === scene.placedCardId :
          other.order < scene.order && other.placedCardId === scene.triggerCardId))) return turn
    }
  }
  function finish(eventId: number, silent: boolean) {
    const scenes = pending.get(eventId)
    pending.delete(eventId)
    if (scenes) {
      restored.value = silent
      publish(scenes)
    }
  }
  function receivePage(page: BattleTurnPage, restore: boolean) {
    if (match && page.match_id !== match) return
    match = page.match_id
    merge(page.turn_id, page.events, page.action_flows || [], page.events[page.events.length - 1]?.event_id || 0)
    loaded.add(page.turn_id)
    if (restore) publish(pages.get(page.turn_id) || [], true)
  }
  const pendingField = computed(() => {
    const page = pages.get(snapshot.turnNumber)
    const last = page?.[page.length - 1]
    return last?.fieldTarget && !last.settled ? last : undefined
  })
  const turnIds = computed(() =>
    Array.from({ length: Math.max(0, snapshot.turnNumber, ...pages.keys()) + 1 }, (_, i) => i),
  )
  return {
    archiveAvailable,
    shownTurn, shownScenes, showStrike,
    retirePreceding,
    relatedFieldTurn,
    pendingField,
    fieldIndex: (turn: number) => fieldIndexes.get(turn),
    reader,
    inspect,
    closeReader,
    actorOnRight,
    pages,
    loaded,
    latest,
    restored,
    turnIds,
    receive,
    receivePage,
    finish,
    reset,
  }
})
