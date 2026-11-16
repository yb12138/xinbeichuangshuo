<script setup lang="ts">
import { DECISION_DOCKED } from '../dockContext'
import { stagePortalTarget } from '../../../composables/useStageScale'
import { computed, inject } from 'vue'

type AllocationRow = {
  id: string
  label: string
  detail?: string
}

const props = withDefaults(defineProps<{
  visible: boolean
  title: string
  rows: AllocationRow[]
  values: number[]
  remaining: number
  total: number
  minValue?: number
  maxValue?: number
  canSubmit: boolean
  submitLabel?: string
  totalLabel?: string
}>(), {
  submitLabel: '确认分配',
  totalLabel: '剩余可分配',
})

const emit = defineEmits<{
  change: [index: number, value: number]
  submit: []
}>()

const selectableValues = computed(() => {
  const total = Math.max(0, Math.floor(props.total || 0))
  return Array.from({ length: total + 1 }, (_, index) => index)
})

function currentValue(index: number): number {
  return props.values[index] || 0
}

function isValueDisabled(index: number, value: number): boolean {
  return value < (props.minValue ?? 0) || value > (props.maxValue ?? props.total) || value > currentValue(index) + props.remaining
}

const docked = inject(DECISION_DOCKED, false)
</script>

<template>
  <Teleport :to="stagePortalTarget()" defer :disabled="docked">
    <Transition name="modal">
      <div
        v-if="visible"
        class="overlay-panel-root overlay-panel-root--decision" :class="{ 'overlay-panel-root--docked': docked }"
        data-testid="allocation-overlay"
      >
        <div class="overlay-panel" @click.stop>
          <div class="overlay-panel-header overlay-panel-header--decision">
            <h2>{{ title }}</h2>
          </div>
          <!-- 停靠模板 7：总量条 + 每行 −/＋ 步进器 + 底部确认 -->
          <div v-if="docked" class="overlay-panel-body alloc-docked">
            <div class="dc-alloc-total alloc-docked__total" data-testid="allocation-summary">
              <span>已分配 {{ total - remaining }}/{{ total }}</span>
              <span class="dc-alloc-bar alloc-docked__bar" aria-hidden="true">
                <i :style="{ width: total > 0 ? `${((total - remaining) / total) * 100}%` : '0%' }" />
              </span>
            </div>
            <div class="alloc-docked__rows">
              <div v-for="(row, index) in rows" :key="row.id" class="alloc-docked__row">
                <span class="alloc-docked__label">{{ row.label }}<small v-if="row.detail" style="display:block;font-size:11px;color:var(--bt-text-sub)">{{ row.detail }}</small></span>
                <span class="dc-stepper alloc-docked__stepper" :class="{ 'dc-stepper--active': currentValue(index) > 0 }">
                  <button
                    type="button"
                    class="dc-step alloc-docked__step"
                    :data-testid="`allocation-dec-${index}`"
                    :disabled="currentValue(index) <= (minValue ?? 0)"
                    :aria-label="`${row.label} 减少`"
                    @click="emit('change', index, currentValue(index) - 1)"
                  >−</button>
                  <span class="dc-step-value alloc-docked__value" :data-testid="`allocation-value-${index}`">{{ currentValue(index) }}</span>
                  <button
                    type="button"
                    class="dc-step alloc-docked__step"
                    :data-testid="`allocation-inc-${index}`"
                    :disabled="remaining <= 0 || currentValue(index) >= (maxValue ?? total)"
                    :aria-label="`${row.label} 增加`"
                    @click="emit('change', index, currentValue(index) + 1)"
                  >+</button>
                </span>
              </div>
            </div>
            <div class="dc-actions dc-actions--end alloc-docked__actions">
              <button type="button" class="dc-pill dc-pill--gold alloc-docked__gold" data-testid="allocation-submit" :disabled="!canSubmit" @click="emit('submit')">
                确认
              </button>
            </div>
          </div>

          <div v-else class="overlay-panel-body overlay-saint-heal">
            <div class="overlay-saint-heal-summary" data-testid="allocation-summary">
              {{ totalLabel }}：{{ remaining }} / {{ total }}
            </div>
            <div
              v-for="(row, index) in rows"
              :key="row.id"
              class="overlay-saint-heal-row"
            >
              <div class="overlay-saint-heal-row-label">{{ row.label }}<small v-if="row.detail" style="display:block;font-size:11px;color:var(--bt-text-sub)">{{ row.detail }}</small></div>
              <div class="overlay-saint-heal-row-grid">
                <button
                  v-for="value in selectableValues"
                  :key="value"
                  type="button"
                  class="dc-num overlay-saint-heal-tile"
                  :class="{ 'dc-num--picked overlay-saint-heal-tile--active': currentValue(index) === value }"
                  :data-testid="`allocation-option-${index}-${value}`"
                  :disabled="isValueDisabled(index, value)"
                  @click="emit('change', index, value)"
                >
                  <span>{{ value }}</span>
                </button>
              </div>
            </div>
            <button
              type="button"
              class="dc-pill dc-pill--gold overlay-confirm-btn"
              data-testid="allocation-submit"
              :disabled="!canSubmit"
              @click="emit('submit')"
            >
              {{ submitLabel }}
            </button>
          </div>
        </div>
      </div>
    </Transition>
  </Teleport>
</template>

<style scoped>
.overlay-panel-root {
  position: fixed;
  inset: 0;
  z-index: 13050;
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 1rem;
  background: rgba(5, 8, 15, 0.85);
}

.overlay-panel-root--decision {
  background:
    radial-gradient(380px 200px at 50% 46%, rgba(180, 140, 60, 0.12), transparent 70%),
    rgba(5, 8, 15, 0.85);
}

.overlay-panel {
  position: relative;
  width: min(480px, calc(100 * var(--vw, 1vw) - 2rem));
  max-height: calc(85 * var(--vh, 1vh));
  overflow: hidden;
  display: flex;
  flex-direction: column;
}

.overlay-panel-header {
  flex-shrink: 0;
  padding: 20px 24px 16px;
  text-align: center;
}

.overlay-panel-header h2 {
  margin: 0;
  font-size: 1.05rem;
  font-weight: 600;
  line-height: 1.5;
}

.overlay-panel-header--decision {
  padding: 18px 24px 14px;
}

.overlay-panel-header--decision h2 {
  font-size: 1rem;
}

.overlay-panel-body {
  flex: 1;
  overflow-y: auto;
  display: flex;
  flex-direction: column;
  gap: 10px;
}

.overlay-saint-heal {
  display: flex;
  flex-direction: column;
  gap: 14px;
  padding: 18px 24px 20px;
}

.overlay-saint-heal-summary {
  text-align: center;
  font-size: 0.9rem;
  color: var(--sc-gold);
}

.overlay-saint-heal-row {
  display: flex;
  flex-direction: column;
  gap: 8px;
  padding: 10px 12px;
  border-radius: var(--sc-radius);
  background: var(--sc-ink);
  border: 1px solid var(--bt-hairline-soft);
}

.overlay-saint-heal-row-label {
  font-size: 0.95rem;
  font-weight: 600;
  color: var(--sc-gold);
}

.overlay-saint-heal-row-grid {
  display: flex;
  gap: 8px;
}

/* 停靠在决策面板内：原地渲染，去掉全屏遮罩与自身外框，由 DecisionDock 提供外壳 */
.overlay-panel-root.overlay-panel-root--docked {
  position: static;
  inset: auto;
  z-index: auto;
  display: block;
  padding: 0;
  background: none;
  pointer-events: auto;
}
.overlay-panel-root.overlay-panel-root--docked .overlay-panel {
  width: 100%;
  max-height: none;
  border: none;
  border-radius: 0;
  box-shadow: none;
  background: transparent;
}
.overlay-panel-root.overlay-panel-root--docked .overlay-panel-header {
  /* 决策面板的来由条已经写明技能与问题，这里不再重复 */
  display: none;
}
.overlay-panel-root.overlay-panel-root--docked .overlay-panel-body {
  padding: 0 4px;
  background: none;
}

/* —— 停靠模板 7：分配数值 —— */
.alloc-docked {
  display: flex;
  flex-direction: column;
  gap: 10px;
  padding: 2px 0 0;
}
.alloc-docked__rows {
  display: flex;
  flex-direction: column;
  gap: 6px;
}
.alloc-docked__row {
  display: flex;
  align-items: center;
  gap: 10px;
  padding: 6px 10px;
  border-radius: var(--sc-radius);
  background: var(--sc-ink);
  box-shadow: 0 0 0 1px var(--bt-hairline-soft, rgba(185, 193, 205, 0.22));
}
.alloc-docked__label {
  flex: 1;
  min-width: 0;
  font-size: 13px;
  color: var(--bt-text, #e8ecf4);
}
</style>
