<script setup lang="ts">
import { computed } from 'vue'
import { useStageQueueStore } from '../stores/stageQueue.store'
import { usePresentationSettingsStore } from '../stores/presentationSettings.store'
import { useSessionStore } from '../stores/session.store'
import { useSnapshotStore } from '../stores/snapshot.store'
import { portraitForm } from '../constants/forms'
import { characterArtSrc } from '../constants/characterArt'
import { ROLE_NAME_MAP } from '../constants/roleNameMap'
import { tabletopTargetMode } from '../constants/tabletopTargets'
import { portraitPalette } from '../constants/portraitPalette'
import { tabletopFrame } from '../constants/battlePacing'
import OpeningDealFlight from './OpeningDealFlight.vue'
import TabletopCardBackFlight from './TabletopCardBackFlight.vue'
import TabletopPlayFx from './TabletopPlayFx.vue'

interface Point { x: number; y: number }

const props = defineProps<{
  retiredStrike?: string
  seats: Record<string, { cx: number; cy: number }>
  portraits?: Record<string, { cx: number; cy: number }>
  hand: Point | null
  focus: Point
}>()
const queue = useStageQueueStore()
const settings = usePresentationSettingsStore()
const session = useSessionStore()
const snapshot = useSnapshotStore()

function seatPoint(id: string): Point | undefined {
  const seat = props.seats[id]
  return seat && { x: seat.cx, y: seat.cy }
}

function participant(id: string, forms?: Record<string, string>) {
  const player = snapshot.players[id]
  const seat = player?.role ? undefined : session.roomPlayers.find(p => p.id === id)
  const role = player?.role || seat?.char_role
  const form = forms ? forms[id] : player?.form
  return {
    role,
    accent: portraitForm(role, form)?.accent,
    name: (role && (snapshot.characters[role]?.name || ROLE_NAME_MAP[role])) || player?.name || seat?.name,
    portrait: characterArtSrc(role, form) || undefined,
    palette: role ? portraitPalette(role) : undefined,
  }
}

// All character movement starts at a measured seat. Unknown recipients keep
// their empty target list; the caster is only a layout anchor for that opening.
const plays = computed(() => queue.tabletopCues.flatMap(cue => {
  // A defense is played by the receiver. Keep the previous pair in their
  // original slots, with the response print between them.
  const sourceId = cue.defenseOf?.sourceId ?? cue.fromPlayerId
  const actor = seatPoint(sourceId)
  if (!actor) return []
  const cast = cue.kind === 'skill'
  const cardPlay = cue.kind === 'attack' || cue.kind === 'counter' || cue.kind === 'missile' || cue.kind === 'magic'
    || cue.kind === 'status' && (!!cue.cardImageUrl || !!cue.placedStatus)
  const ids = cue.targetIds ?? (cast ? [] : [cue.toPlayerId])
  const mode = cue.defenseOf ? 'single' : cue.targetMode || tabletopTargetMode(cue.fromPlayerId, ids, cue.skillId)
  const targets = (mode === 'self' || mode === 'pending' ? [] : ids).flatMap(id => {
    const point = seatPoint(id)
    return point ? [point] : []
  })
  const target = seatPoint(cue.toPlayerId)
  if (mode === 'single' && !target) return []
  const fromHand = !cue.defenseOf && !cardPlay && !cast && cue.origin === 'hand' && cue.fromPlayerId === session.myPlayerId
  const active = props.portraits?.[cue.toPlayerId]
  const local = !cue.defenseOf && !cue.verdict && !cast && !cardPlay && active ? { x: active.cx, y: active.cy } : undefined
  const from = (fromHand && props.hand) || actor
  const to = mode === 'pending' || mode === 'self' ? actor : target || targets[0] || actor
  const source = participant(sourceId, cue.forms)
  const receiver = mode === 'single' ? participant(cue.toPlayerId, cue.forms) : undefined
  const portrait = cast || cardPlay || cue.verdict || cue.defenseOf ? source.portrait : undefined
  const art = cue.cardImageUrl || (cast ? portrait : undefined)
  return [{ cue, from, to: local || to, targets, mode, art, source, portrait, receiver }]
}))
// Carry only portraits that were on the table in the immediately preceding
// beat of this exchange. Each client chooses sides from its own seat layout.
interface DuelLayout {
  scene: string | number
  sourceId: string
  targetId: string
  side: number
  keepSource: boolean
  keepTarget: boolean
  link?: string
}
const layouts = computed<Map<number, DuelLayout>>((previous) => {
  const next = new Map<number, DuelLayout>()
  for (const { cue, from, to, mode } of plays.value) {
    if (mode !== 'single') continue
    const current = previous?.get(cue.id)
    if (current) { next.set(cue.id, current); continue }
    const link = cue.defenseOf?.linkId || cue.continuationLink || cue.verdictLink
    const preceding = link && previous && [...previous.values()].find(layout => layout.link === link)
    const sourceId = cue.defenseOf?.sourceId || cue.fromPlayerId
    const targetId = cue.toPlayerId
    let side = Math.sign(from.x - to.x) || (from.x <= props.focus.x ? -1 : 1)
    if (preceding) {
      if (sourceId === preceding.sourceId || targetId === preceding.targetId) side = preceding.side
      else if (sourceId === preceding.targetId || targetId === preceding.sourceId) side = -preceding.side
    }
    const onTable = preceding ? [preceding.sourceId, preceding.targetId] : []
    next.set(cue.id, {
      scene: preceding ? preceding.scene : cue.responseLink || cue.id, side, sourceId, targetId,
      keepSource: onTable.includes(sourceId), keepTarget: onTable.includes(targetId),
      link: cue.responseLink || cue.defenseOf?.linkId || cue.verdictLink,
    })
  }
  return next
})
const frames = computed(() => plays.value.map(play => {
  const { cue } = play
  const elapsed = (queue.clockAt - cue.startedAt) * cue.timing.durationMs / Math.max(1, cue.expiresAt - cue.startedAt)
  const link = cue.responseLink || cue.verdictLink || cue.defenseOf?.linkId
  return { ...play, layout: layouts.value.get(cue.id), modifiers: link ? queue.attackModifiers[link] : undefined, frame: tabletopFrame(cue.timing, elapsed) }
}))
</script>

<template>
  <template v-for="{ cue, frame, layout, modifiers, from, to, targets, mode, art, source, portrait, receiver } in frames" :key="layout?.scene ?? cue.id">
  <OpeningDealFlight v-if="cue.openingDeal" :recipients="cue.openingDeal" :seats="seats" :center="focus"
    :progress="frame.progress" :reduced="settings.effectiveReducedMotion" />
  <TabletopCardBackFlight v-else-if="cue.cardBacks" :count="cue.cardBacks.count" :zone="cue.cardBacks.zone" :title="cue.label"
    :center="focus" :destination="to" :recipient="source.name || cue.toPlayerId" :player-id="cue.toPlayerId"
    :progress="frame.progress" :reduced="settings.effectiveReducedMotion" />
  <TabletopPlayFx v-else
    :retain-portraits="true"
    :side="layout?.side"
    :keep-source="layout?.keepSource" :keep-target="layout?.keepTarget"
    :modifiers="modifiers"
    :kind="cue.kind" :placed-status="cue.placedStatus"
    :defense-of="cue.defenseOf"
    :approaching="!!cue.responseLink"
    :reply-verdict="retiredStrike && cue.kind === 'counter' && cue.continuationLink === retiredStrike ? undefined : cue.replyVerdict"
    :data-readable="frame.readable || undefined"
    :blocked-by-light="cue.blockedByLight"
    :blocked-by-shield="cue.blockedByShield"
    :avoided="cue.avoided"
    :verdict="cue.verdict"
    :source-player-id="cue.defenseOf?.sourceId || cue.fromPlayerId"
    :target-player-id="cue.toPlayerId"
    :skill-id="cue.skillId"
    :skill-stage="cue.skillStage"
    :from="from"
    :to="to"
    :targets="targets"
    :focus="focus"
    :label="cue.label"
    :source-name="source.name"
    :source-role="source.role"
    :source-portrait-url="portrait"
    :source-accent="portrait ? source.accent : undefined"
    :element="cue.element"
    :effects="cue.effects"
    :card-image-url="art"
    :public-cards="cue.publicCards"
    :portrait-palette="portrait ? source.palette : undefined"
    :target-mode="mode"
    :target-role="receiver?.role"
    :target-name="receiver?.name"
    :target-accent="receiver?.accent"
    :target-portrait-url="receiver?.portrait"
    :target-palette="receiver?.palette"
    :progress="frame.progress"
    :hold="frame.hold"
    :public-card-index="frame.cardIndex"
    :reduced-motion="settings.effectiveReducedMotion"
    :data-actor-on-right="layout ? layout.side > 0 : undefined"
    :data-battle-scene="cue.defenseOf?.linkId || cue.responseLink || cue.verdictLink || cue.causeId"
    :data-source="cue.fromPlayerId"
    :data-target="mode === 'pending' ? undefined : mode === 'self' ? cue.fromPlayerId : cue.toPlayerId"
    :data-skill-id="cue.skillId"
  />
  </template>
</template>
