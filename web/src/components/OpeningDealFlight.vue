<script setup lang="ts">
import { computed } from 'vue'
import { smoothInterval } from '../constants/tabletopChoreography'

const props = defineProps<{
  recipients: { playerId: string; count: number }[]
  seats: Record<string, { cx: number; cy: number }>
  center: { x: number; y: number }
  progress: number
  reduced: boolean
}>()

const hands = computed(() => props.recipients.flatMap(({ playerId, count }) => {
  const seat = props.seats[playerId]
  if (!seat) return []
  const dx = seat.cx - props.center.x
  const dy = seat.cy - props.center.y
  // Leave the arrival count on the table-facing edge of the portrait.
  const distance = Math.max(1, Math.hypot(dx, dy))
  const inset = Math.min(76, distance * .3) / distance
  return [{ playerId, count, x: seat.cx - dx * inset, y: seat.cy - dy * inset }]
}))
const opacity = computed(() => smoothInterval(props.progress, 0, .08) * (1 - smoothInterval(props.progress, .87, 1)))

function cardStyle(hand: { count: number; x: number; y: number }, index: number) {
  const delay = index / Math.max(1, hand.count - 1) * .1
  const t = props.reduced ? 1 : smoothInterval(props.progress, .1 + delay, .68 + delay)
  const spread = (index - (hand.count - 1) / 2) * Math.min(8, 40 / Math.max(1, hand.count - 1))
  const x = props.center.x + (hand.x - props.center.x) * t + spread
  const y = props.center.y + (hand.y - props.center.y) * t - Math.sin(t * Math.PI) * 16
  return { left: x + 'px', top: y + 'px', transform: `translate(-50%, -50%) rotate(${spread * .43}deg) scale(${1 - .24 * t})` }
}
</script>

<template>
  <div class="opening-deal" data-testid="opening-deal" :style="{ opacity }">
    <strong class="opening-deal__title" :style="{ left: center.x + 'px', top: center.y - 48 + 'px' }">起始发牌</strong>
    <div v-for="hand in hands" :key="hand.playerId" :data-recipient="hand.playerId" :data-count="hand.count">
      <i v-for="n in hand.count" :key="n" class="opening-deal__card" :style="cardStyle(hand, n - 1)" />
      <span class="opening-deal__count" :style="{ left: hand.x + 'px', top: hand.y + 25 + 'px', opacity: reduced ? 1 : smoothInterval(progress, .48, .73) }">
        {{ hand.count }} 张
      </span>
    </div>
  </div>
</template>

<style scoped>
.opening-deal { position: absolute; inset: 0; pointer-events: none; z-index: 9; }
.opening-deal__title, .opening-deal__count { position: absolute; transform: translate(-50%, -50%); white-space: nowrap;
  border: 1px solid var(--sc-brass); border-radius: var(--sc-radius); color: var(--sc-paper); background: var(--sc-surface); }
.opening-deal__title { padding: 4px 14px; font: 700 18px/1.3 var(--sc-font-title); }
.opening-deal__count { padding: 1px 7px; font-size: 13px; }
.opening-deal__card { position: absolute; width: 40px; aspect-ratio: 2/3; border: 1px solid var(--sc-brass); border-radius: 4px;
  background: var(--sc-ink) url('/assets/card-back.webp') center / cover; box-shadow: 0 2px 5px #0008; }
</style>
