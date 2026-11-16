<script lang="ts">
import type { TabletopPublicCard } from '../constants/tabletopPublicCards'

export interface PublicCardReading {
  key: string
  rowId: number
  entry: TabletopPublicCard
  actor: string
  cardOwner?: string
  action: string
  targets: string[]
  skillDescription?: string
  outcome?: string
  cost?: string
}
</script>

<script setup lang="ts">
import { computed, onMounted, ref, watch } from 'vue'
import { PUBLIC_CARD_REASON_LABEL } from '../constants/tabletopPublicCards'
import { stagePortalTarget } from '../composables/useStageScale'
import CardComponent from './CardComponent.vue'

const props = defineProps<{ readings: PublicCardReading[]; startKey: string }>()
const emit = defineEmits<{ close: [] }>()
const selected = ref(props.startKey)
const index = computed(() => props.readings.findIndex(r => r.key === selected.value))
const current = computed(() => props.readings[index.value])
const closeButton = ref<HTMLButtonElement>()
const panel = ref<HTMLElement>()

onMounted(() => closeButton.value?.focus())
watch(() => props.readings, readings => {
  if (!readings.length) emit('close')
  else if (!readings.some(reading => reading.key === selected.value)) selected.value = readings[0]!.key
})
function move(by: number) {
  const next = props.readings[index.value + by]
  if (next) selected.value = next.key
}
function onKey(event: KeyboardEvent) {
  // Keep game shortcuts (especially Esc on a cancellable prompt) outside review.
  event.stopPropagation()
  if (event.key === 'Escape') { event.preventDefault(); emit('close'); return }
  if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') {
    event.preventDefault()
    move(event.key === 'ArrowLeft' ? -1 : 1)
    return
  }
  if (event.key !== 'Tab') return
  const buttons = panel.value?.querySelectorAll<HTMLButtonElement>('button:not(:disabled)')
  if (!buttons?.length) return
  const first = buttons[0]!, last = buttons[buttons.length - 1]!
  if ((event.shiftKey && document.activeElement === first) || (!event.shiftKey && document.activeElement === last)) {
    event.preventDefault()
    const next = event.shiftKey ? last : first
    next.focus()
  }
}
</script>

<template>
  <Teleport :to="stagePortalTarget()" defer>
    <div v-if="current" class="public-reader-backdrop" @click.self="$emit('close')">
      <section ref="panel" role="dialog" aria-modal="true" aria-label="公开牌面" data-testid="stage-public-card-reader" class="public-reader" @keydown="onKey">
        <header>
          <span>战斗记录 · 公开牌面</span>
          <button ref="closeButton" class="reader-close" type="button" aria-label="关闭牌面" @click="$emit('close')">关闭</button>
        </header>
        <div class="reader-body" aria-live="polite" aria-atomic="true">
          <div class="reader-art" data-testid="stage-public-card-art">
            <CardComponent :key="current.key" :card="current.entry.card" :effective-element="current.entry.effectiveElement" :effective-type="current.entry.effectiveType"
              :effective-damage="current.entry.effectiveDamage" :art-url="current.entry.imageUrl" presentation-only />
          </div>
          <div class="reader-copy">
            <p class="reader-source">{{ current.actor }} · {{ current.action }}</p>
            <h2>{{ current.entry.card.name }}</h2>
            <div class="reader-reason">{{ PUBLIC_CARD_REASON_LABEL[current.entry.reason] }}</div>
            <p v-if="current.entry.card.description" class="reader-field"><b>牌面说明</b>{{ current.entry.card.description }}</p>
            <p v-if="current.cardOwner" class="reader-field"><b>公开此牌</b>{{ current.cardOwner }}</p>
            <p v-if="current.targets.length" class="reader-field"><b>目标</b>{{ current.targets.join('、') }}</p>
            <p v-if="current.skillDescription" class="reader-field"><b>技能说明</b>{{ current.skillDescription }}</p>
            <p v-if="current.cost" class="reader-field"><b>消耗</b>{{ current.cost }}</p>
            <p v-if="current.outcome" class="reader-field"><b>结算</b>{{ current.outcome }}</p>
          </div>
        </div>
        <nav v-if="readings.length > 1" class="reader-nav" aria-label="选择公开牌">
          <div class="reader-page">
            <button type="button" aria-label="上一张公开牌" :disabled="index === 0" @click="move(-1)">‹</button>
            <span>{{ index + 1 }} / {{ readings.length }}</span>
            <button type="button" aria-label="下一张公开牌" :disabled="index === readings.length - 1" @click="move(1)">›</button>
          </div>
          <div class="reader-choices">
            <button v-for="(reading, i) in readings" :key="reading.key" type="button" :aria-pressed="reading.key === selected"
              :aria-label="`第${i + 1}项，${reading.action}，${PUBLIC_CARD_REASON_LABEL[reading.entry.reason]}，${reading.entry.card.name}`" @click="selected = reading.key">
              {{ PUBLIC_CARD_REASON_LABEL[reading.entry.reason] }} · {{ reading.entry.card.name }}
            </button>
          </div>
        </nav>
      </section>
    </div>
  </Teleport>
</template>

<style scoped>
.public-reader-backdrop { position: fixed; inset: 0; z-index: 1600; display: grid; place-items: center; background: var(--sc-scrim); pointer-events: auto; }
.public-reader { display: flex; flex-direction: column; width: min(540px, 94%); max-height: 88%; overflow: auto; overscroll-behavior: contain; border: 1px solid var(--sc-line); border-radius: var(--sc-radius); color: var(--sc-paper); background: var(--sc-surface); box-shadow: var(--sc-frame-shadow); }
.public-reader header { display: flex; align-items: center; justify-content: space-between; padding: 8px 16px; border-bottom: 1px solid var(--bt-hairline-soft); color: var(--sc-muted); font-size: 13px; background: var(--sc-raised); }
.public-reader button { cursor: pointer; min-height: 32px; padding: 4px 9px; border-radius: var(--sc-radius); color: var(--sc-paper); background: var(--sc-control); border: 1px solid var(--sc-line); }
.public-reader button:focus-visible { outline: 2px solid var(--sc-focus); outline-offset: 2px; }
.reader-close { border: 1px solid var(--sc-line); }
.reader-body { display: grid; grid-template-columns: auto minmax(0,1fr); align-items: start; gap: 20px; padding: 20px; }
.reader-art .game-card { width: 156px; height: 228px; }
.reader-copy { overflow-wrap: anywhere; }
.reader-copy p { font-size: 14px; line-height: 1.55; white-space: pre-line; margin: 8px 0 0; }
.reader-copy .reader-source { font-size: 13px; color: var(--sc-gold); margin: 0 0 4px; }
.reader-copy h2 { margin: 0; font: bold 28px/1.22 var(--sc-font-title); }
.reader-reason { color: var(--sc-gold); font-size: 13px; margin-top: 5px; }
.reader-field b { margin-right: .6em; color: var(--sc-muted); }
.reader-nav { padding: 8px 16px 14px; border-top: 1px solid var(--bt-hairline-soft); }
.reader-page, .reader-choices { display: flex; gap: 6px; align-items: center; }
.reader-page { justify-content: center; font-variant-numeric: tabular-nums; }
.reader-page button { min-width: 36px; font-size: 23px; }
.reader-page button:disabled { opacity: .3; cursor: default; }
.reader-choices { flex-wrap: wrap; gap: 4px; }
.reader-choices button { border: 1px solid var(--sc-line); font-size: 13px; }
.reader-choices button[aria-pressed=true] { background: var(--sc-primary); color: var(--sc-on-primary); border-color: var(--sc-gold); }
</style>
