<script setup lang="ts">
import { computed } from 'vue'
import { smoothInterval } from '../constants/tabletopChoreography'

interface Point { x: number; y: number }
const props = defineProps<{
  count: number
  title: string
  zone: string
  recipient: string
  playerId: string
  center: Point
  destination: Point
  progress: number
  reduced: boolean
}>()

// The reading pose and the arrival share the same clock as the decision barrier.
const leave = computed(() => smoothInterval(props.progress, .53, .95))
const opacity = computed(() => smoothInterval(props.progress, 0, .10) * (1 - smoothInterval(props.progress, .93, 1)))
const caption = computed(() => props.zone === '手牌' ? props.count + ' 张手牌' : props.zone + ' × ' + props.count)
const width = computed(() => Math.min(88, props.center.x * .22))
function cardStyle(index: number) {
  const offset = index - (props.count - 1) / 2
  const span = Math.min(width.value * .80, props.center.x * 1.18 / Math.max(1, props.count - 1))
  const stagger = props.count > 1 ? index / (props.count - 1) * .08 : 0
  const t = props.reduced ? 0 : smoothInterval(props.progress, .50 + stagger, .92 + stagger)
  const startX = props.center.x + offset * span
  const startY = props.center.y + 10 + Math.min(12, Math.abs(offset) * 2.5)
  const x = startX + (props.destination.x - startX) * t
  const y = startY + (props.destination.y - startY) * t - Math.sin(t * Math.PI) * 38
  const angle = Math.max(-10, Math.min(10, offset * 4)) * (1 - t)
  return { width: width.value + 'px', left: x + 'px', top: y + 'px',
    transform: `translate(-50%, -50%) rotate(${angle}deg) scale(${1 - .87 * t})` }
}
</script>

<template>
  <div class="back-flight" data-testid="card-back-flight" :data-recipient="playerId" :data-zone="zone"
    :data-phase="leave === 0 ? 'read' : 'arrive'" :style="{ opacity }">
    <div class="back-flight__label" :style="{ left: center.x + 'px', top: center.y - width * .82 + 'px', opacity: 1 - leave }">
      <strong>{{ title }}</strong><small>{{ caption }} · {{ recipient }}</small>
    </div>
    <i v-for="n in count" :key="n" :data-testid="zone === '手牌' ? 'stage-hand-flight' : 'stage-deck-card'"
      class="back-flight__card" :style="cardStyle(n - 1)" />
  </div>
</template>

<style scoped>
.back-flight { position: absolute; inset: 0; z-index: 9; pointer-events: none; }
.back-flight__label { position: absolute; transform: translate(-50%, -100%); display: grid; justify-items: center; gap: 2px;
  padding: 5px 16px; border: 1px solid var(--sc-brass); border-radius: var(--sc-radius); background: var(--sc-surface); color: var(--sc-paper); white-space: nowrap; }
.back-flight__label strong { font: 700 19px/1.25 var(--sc-font-title); }
.back-flight__label small { font-size: 13px; color: var(--sc-muted); }
.back-flight__card { position: absolute; aspect-ratio: 2/3; border: 1px solid var(--sc-brass); border-radius: var(--sc-radius);
  background: var(--sc-ink) url('/assets/card-back.webp') center / cover; box-shadow: 0 4px 9px #0009; }
</style>
