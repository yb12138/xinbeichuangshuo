<script setup lang="ts">
import { computed, inject, ref, watch } from 'vue'
import { DECISION_DOCKED } from '../dockContext'
import { stagePortalTarget } from '../../../composables/useStageScale'
import { optionPreview, sharedConsequence } from '../optionPreview'
import { MARK_GLYPHS } from '../../marks/markGlyphs'
type DecisionOverlayMode = 'numeric' | 'text' | 'activation-cost' | 'yes-no'

type DecisionOverlayOption = {
  id: string
  label: string
  buttonLabel: string
  hint?: string
  disabled?: boolean
  disabledReason?: string
}

const props = defineProps<{
  visible: boolean
  blocked?: boolean
  damageBeforeHeal?: number
  numericBase?: number
  title: string
  context?: string
  mode: DecisionOverlayMode
  options: DecisionOverlayOption[]
  activationHint?: string
  activationOptionId?: string
  activationDisabled?: boolean
  canCancel: boolean
  cancelLabel: string
  cancelOptionId: string
  /** 停靠时用于后果预览（"手牌 4→5"）。 */
  handCount?: number | null
  /** 技能完整描述，用于在选项卡下方显示共同后果（"然后…"）。 */
  skillDescription?: string
}>()

const emit = defineEmits<{
  select: [optionId: string]
  cancel: [optionId: string]
}>()

function overlayDecisionOptionTitle(option: DecisionOverlayOption): string {
  const label = String(option.label || '').trim()
  const buttonLabel = String(option.buttonLabel || '').trim()
  if (!label) return buttonLabel
  if (!buttonLabel || buttonLabel === label) return label
  if (/^\d+$/.test(buttonLabel)) return label
  return buttonLabel
}

const docked = inject(DECISION_DOCKED, false)

// —— 是 / 否：肯定项（是 / 发动 / id 0）放右边用金色，否定项放左边 ——
function isAffirmative(option: DecisionOverlayOption): boolean {
  const label = String(option.label || '').trim()
  if (label === '否' || /不发动|放弃|跳过/.test(label)) return false
  return label === '是' || /发动/.test(label) || option.id === '0' || option.id === 'yes'
}
const yesNoOptions = computed(() => [...props.options].sort((a, b) => Number(isAffirmative(a)) - Number(isAffirmative(b))))
/** "是"被置灰时（如法术反弹同系牌不足）把原因写在按钮下方。 */
const yesNoDisabledReason = computed(() => {
  const yes = props.options.find((o) => isAffirmative(o))
  return yes?.disabled ? yes.disabledReason || '' : ''
})

// —— 停靠模式（决策面板规范图模板 1）：选项卡先点选、再在底部操作条确认 ——
const picked = ref('')
watch(
  () => props.options.map((o) => o.id).join('|'),
  () => {
    picked.value = ''
  },
)
watch(() => props.options.map(option => `${option.id}:${!!option.disabled}`).join('|'), () => {
  if (!props.options.some(option => option.id === picked.value && !option.disabled)) picked.value = ''
})
const canConfirmPicked = computed(() => !props.blocked && props.options.some(option => option.id === picked.value && !option.disabled))

/** 文字分支在停靠时画成选项卡；其余模式沿用原有按钮。 */
const dockedCards = computed(() => docked && props.mode === 'text')

const cards = computed(() =>
  props.options.map((option) => {
    const preview = optionPreview(overlayDecisionOptionTitle(option), option.hint, props.handCount ?? null)
    return { option, ...preview, path: MARK_GLYPHS[preview.glyph] || '', stones: stonesOf(preview.title) }
  }),
)

/** 选项文案里的宝石 / 水晶按星石颜色着色（纯文本切段，不走 v-html）。 */
type TitleSegment = { text: string; stone: '' | 'gem' | 'crystal' }
function titleSegments(title: string): TitleSegment[] {
  return title
    .split(/((?:红|蓝)?(?:宝石|水晶))/)
    .filter(Boolean)
    .map((text) => ({ text, stone: /宝石/.test(text) ? 'gem' : /水晶/.test(text) ? 'crystal' : '' }))
}

/** 选项涉及的星石（按出现顺序去重），用作卡面徽记：宝石 = 红菱形，水晶 = 蓝六棱。 */
function stonesOf(title: string): Array<'gem' | 'crystal'> {
  const out: Array<'gem' | 'crystal'> = []
  for (const m of title.matchAll(/宝石|水晶/g)) {
    const kind = m[0] === '宝石' ? 'gem' : 'crystal'
    if (out[out.length - 1] !== kind) out.push(kind)
  }
  return out.slice(0, 2)
}

const shared = computed(() => (dockedCards.value ? sharedConsequence(props.skillDescription) : ''))

function pick(optionId: string) {
  picked.value = picked.value === optionId ? '' : optionId
}

function confirmPicked() {
  if (canConfirmPicked.value) emit('select', picked.value)
}

const pickedNumericHint = computed(() => {
  if (!picked.value) return ''
  const index = props.options.findIndex(o => o.id === picked.value)
  const opt = props.options[index]
  if (props.damageBeforeHeal !== undefined && index >= 0) {
    const use = index + (props.numericBase ?? 0)
    return `${props.damageBeforeHeal} 伤害 − ${use} 治疗 = ${Math.max(0, props.damageBeforeHeal - use)} 抵御后伤害；实际摸牌以随后结算为准`
  }
  return opt?.hint || opt?.label || ''
})
</script>

<template>
  <Teleport :to="stagePortalTarget()" defer :disabled="docked">
    <Transition name="modal">
      <div
        v-if="visible"
        class="overlay-panel-root overlay-panel-root--decision" :class="{ 'overlay-panel-root--docked': docked }"
        data-testid="decision-overlay"
      >
        <div class="overlay-panel" @click.stop>
          <div class="overlay-panel-header overlay-panel-header--decision">
            <div v-if="context" class="overlay-panel-context" data-testid="prompt-context">{{ context }}</div>
            <h2>{{ title }}</h2>
          </div>

          <!-- ══════ DOCKED: activation-cost → effect preview + 放弃/发动 footer ══════ -->
          <template v-if="docked && mode === 'activation-cost'">
            <div class="overlay-panel-body decision-effect-preview">
              <div class="decision-effect-card">{{ activationHint }}</div>
            </div>
            <div class="decision-actions">
              <button :disabled="blocked" v-if="canCancel" type="button" class="dc-pill decision-actions__ghost" data-testid="prompt-cancel-btn" @click="emit('cancel', cancelOptionId)">{{ cancelLabel || '放弃' }}</button>
              <span v-else />
              <button type="button" class="dc-pill dc-pill--gold decision-actions__gold" data-testid="prompt-option-confirm" :disabled="blocked || (!!activationDisabled)" @click="emit('select', activationOptionId || '')">发动</button>
            </div>
          </template>

          <!-- ══════ DOCKED: yes-no → 放弃/发动 footer (no cards needed) ══════ -->
          <template v-else-if="docked && mode === 'yes-no'">
            <!-- 是 / 否：一行两个小按钮，居中；"否"在左、"是"在右（与"放弃 / 发动"同序） -->
            <div class="decision-actions decision-actions--yesno" data-testid="decision-yesno">
              <button
                v-for="option in yesNoOptions"
                :key="option.id"
                type="button"
                :class="isAffirmative(option) ? 'dc-pill dc-pill--gold decision-actions__gold' : 'dc-pill decision-actions__ghost'"
                :data-testid="`prompt-option-${option.id}`"
                :disabled="blocked || (!!option.disabled)"
                :title="option.disabled && option.disabledReason ? option.disabledReason : undefined"
                @click="emit('select', option.id)"
              >
                {{ String(option.label || '').trim() }}
              </button>
            </div>
            <p v-if="yesNoDisabledReason" class="decision-yesno__reason" data-testid="decision-yesno-reason">{{ yesNoDisabledReason }}</p>
          </template>

          <!-- ══════ DOCKED: numeric → tiles + consequence line ══════ -->
          <template v-else-if="mode === 'numeric'">
            <div class="overlay-panel-body decision-numeric">
              <div class="dc-nums decision-numeric__grid">
                <button
                  v-for="option in options"
                  :key="option.id"
                  type="button"
                  class="dc-num decision-numeric__tile"
                  :class="{ 'dc-num--picked decision-numeric__tile--picked': picked === option.id }"
                  :data-testid="`numeric-option-${option.buttonLabel}`"
                  :aria-pressed="picked === option.id"
                  :disabled="blocked || (!!option.disabled)"
                  @click="pick(option.id)"
                >
                  <span>{{ option.buttonLabel }}</span>
                </button>
              </div>
              <div v-if="pickedNumericHint" class="dc-note decision-numeric__hint">
                <span class="dc-note__label">代价</span>{{ pickedNumericHint }}
              </div>
            </div>
            <div class="decision-actions">
              <button :disabled="blocked" v-if="canCancel" type="button" class="dc-pill decision-actions__ghost" data-testid="prompt-cancel-btn" @click="emit('cancel', cancelOptionId)">{{ cancelLabel || '放弃' }}</button>
              <span v-else />
              <button type="button" class="dc-pill dc-pill--gold decision-actions__gold" data-testid="decision-confirm-btn" :disabled="!canConfirmPicked" @click="confirmPicked">确认</button>
            </div>
          </template>

          <div v-else-if="mode === 'activation-cost'" class="overlay-panel-body overlay-panel-body--cost">
            <div class="overlay-cost-card">
              <span class="overlay-cost-text">{{ activationHint }}</span>
            </div>
            <button
              class="dc-pill dc-pill--gold overlay-confirm-btn"
              :disabled="blocked || (!!activationDisabled)"
              @click="emit('select', activationOptionId || '')"
            >
              确认发动
            </button>
          </div>

          <div v-else-if="mode === 'yes-no'" class="overlay-panel-body overlay-panel-body--yesno">
            <div class="overlay-yesno-row">
              <button
                v-for="option in options"
                :key="option.id"
                class="dc-pill overlay-yesno-btn"
                :class="option.id === '0' || option.id === 'yes' ? 'dc-pill--gold overlay-yesno-btn--yes' : 'overlay-yesno-btn--no'"
                :data-testid="`prompt-option-${option.id}`"
                :disabled="blocked || (!!option.disabled)"
                @click="emit('select', option.id)"
              >
                {{ String(option.label || '').trim() }}
              </button>
            </div>
          </div>

          <div v-else-if="dockedCards" class="overlay-panel-body">
            <div class="dc-tiles decision-cards" :class="{ 'dc-tiles--list decision-cards--many': cards.length > 2 }">
              <button
                v-for="(card, idx) in cards"
                :key="card.option.id"
                type="button"
                class="dc-tile decision-card"
                :class="[`dc-tile--${card.tone} decision-card--${card.tone}`, { 'dc-tile--wide': cards.length <= 2, 'dc-tile--picked decision-card--picked': picked === card.option.id }]"
                :data-testid="`branch-option-${idx}`"
                :disabled="blocked || (!!card.option.disabled)"
                :aria-pressed="picked === card.option.id"
                @click="pick(card.option.id)"
              >
                <span class="decision-card__emblem" aria-hidden="true">
                  <template v-if="card.stones.length">
                    <template v-for="(stone, si) in card.stones" :key="si">
                      <span v-if="si > 0" class="decision-card__emblem-arrow">›</span>
                      <svg class="decision-card__stone-ico" viewBox="0 0 16 16">
                        <polygon v-if="stone === 'gem'" class="decision-card__gem" points="8,1 13.4,5.6 8,15 2.6,5.6" />
                        <polygon v-else class="decision-card__crystal" points="8,0.8 12.6,4.6 12.6,10.8 8,15.2 3.4,10.8 3.4,4.6" />
                      </svg>
                    </template>
                  </template>
                  <svg v-else class="decision-card__glyph" viewBox="0 0 24 24"><path :d="card.path" /></svg>
                </span>
                <span class="decision-card__body">
                  <span class="dc-tile__title decision-card__title" :data-testid="`prompt-option-${card.option.id}`"
                    ><span
                      v-for="(seg, si) in titleSegments(card.title)"
                      :key="si"
                      :class="seg.stone ? `decision-card__stone decision-card__stone--${seg.stone}` : undefined"
                    >{{ seg.text }}</span
                  ></span>
                  <span
                    v-if="card.option.disabled && card.option.disabledReason"
                    class="dc-tile__desc dc-tile__reason decision-card__reason"
                    :data-testid="`decision-card-reason-${idx}`"
                  >{{ card.option.disabledReason }}</span>
                  <span v-else-if="card.desc" class="dc-tile__desc decision-card__desc">{{ card.desc }}</span>
                </span>
              </button>
            </div>
          </div>

          <div v-else class="overlay-panel-body overlay-panel-body--text">
            <button
              v-for="(option, idx) in options"
              :key="option.id"
              class="overlay-panel-item overlay-panel-item--text"
              :data-testid="`branch-option-${idx}`"
              :disabled="blocked || (!!option.disabled)"
              @click="emit('select', option.id)"
            >
              <div class="overlay-panel-item-title" :data-testid="`prompt-option-${option.id}`">{{ overlayDecisionOptionTitle(option) }}</div>
              <div
                v-if="option.hint && option.hint !== overlayDecisionOptionTitle(option)"
                class="overlay-panel-item-desc"
              >{{ option.hint }}</div>
            </button>
          </div>

          <div v-if="dockedCards && shared" class="decision-shared" data-testid="decision-shared">{{ shared }}</div>
          <div v-if="dockedCards" class="decision-actions">
            <button :disabled="blocked"
              v-if="canCancel"
              type="button"
              class="dc-pill decision-actions__ghost"
              data-testid="prompt-cancel-btn"
              @click="emit('cancel', cancelOptionId)"
            >
              {{ cancelLabel || '放弃' }}
            </button>
            <span v-else />
            <button
              type="button"
              class="dc-pill dc-pill--gold decision-actions__gold"
              data-testid="decision-confirm-btn"
              :disabled="!canConfirmPicked"
              @click="confirmPicked"
            >
              确认
            </button>
          </div>
          <div v-else-if="canCancel && mode !== 'yes-no' && !docked" class="overlay-panel-footer">
            <button :disabled="blocked" class="dc-pill overlay-panel-cancel" data-testid="prompt-cancel-btn" @click="emit('cancel', cancelOptionId)">
              {{ cancelLabel || '取消' }}
            </button>
          </div>
        </div>
      </div>
    </Transition>
  </Teleport>
</template>

<style scoped>
.overlay-panel-root {
  /* 停靠在右下角行动区，不遮挡、不模糊棋盘：能看清"谁 → 我，用什么" */
  position: fixed;
  right: max(12px, calc(var(--safe-right, 0px) + 8px));
  bottom: max(12px, calc(var(--safe-bottom, 0px) + 8px));
  z-index: 13050;
  display: flex;
  align-items: flex-end;
  justify-content: flex-end;
  pointer-events: none;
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
  padding: 18px 24px 14px;
  text-align: center;
}

.overlay-panel-header h2 {
  margin: 0;
  font-size: 1rem;
  font-weight: 600;
  line-height: 1.5;
}

.overlay-panel-body {
  flex: 1;
  overflow-y: auto;
  padding: 16px 20px;
  display: flex;
  flex-direction: column;
  gap: 10px;
}

.overlay-panel-item {
  position: relative;
  width: 100%;
  text-align: left;
  padding: 14px 18px;
  cursor: pointer;
  transition: all 0.18s ease;
  font-family: inherit;
  font-size: inherit;
  line-height: inherit;
}

.overlay-panel-item:active:not(:disabled) {
  transform: scale(0.98);
}

.overlay-panel-item:disabled {
  opacity: 0.4;
  cursor: not-allowed;
}

.overlay-panel-item-title {
  margin-bottom: 4px;
  font-size: 0.95rem;
  font-weight: 600;
}

.overlay-panel-item-desc {
  font-size: 0.8rem;
  line-height: 1.5;
  white-space: pre-wrap;
  word-break: break-word;
}

.overlay-panel-footer {
  flex-shrink: 0;
  padding: 12px 20px 16px;
  text-align: center;
}

.overlay-panel-body--numeric {
  padding: 20px 16px;
}

.overlay-numeric-grid {
  display: flex;
  flex-wrap: wrap;
  justify-content: center;
  gap: 10px;
}

.overlay-panel-body--yesno {
  align-items: center;
  padding: 24px 20px;
}

.overlay-yesno-row {
  display: grid;
  grid-template-columns: repeat(2, 1fr);
  gap: 16px;
  width: 100%;
  max-width: 320px;
}

.overlay-panel-body--cost {
  align-items: center;
  gap: 16px;
  padding: 24px 20px;
}

.overlay-cost-card {
  padding: 16px 24px;
  border-radius: var(--sc-radius);
  border: 1px solid var(--bt-hairline-soft);
  background: var(--sc-ink);
  text-align: center;
}

.overlay-cost-text {
  color: var(--sc-paper);
  font-size: 0.9rem;
  line-height: 1.5;
}

.modal-enter-active,
.modal-leave-active {
  transition: opacity 0.24s ease;
}

.modal-enter-from,
.modal-leave-to {
  opacity: 0;
}

.modal-enter-active .overlay-panel,
.modal-leave-active .overlay-panel {
  transition: transform 0.24s ease;
}

.modal-enter-from .overlay-panel,
.modal-leave-to .overlay-panel {
  transform: scale(0.95) translateY(8px);
}

@container stage (max-width: 640px) {
  .overlay-panel {
    width: calc(100 * var(--vw, 1vw) - 1.5rem);
    max-height: calc(88 * var(--vh, 1vh));
  }

  .overlay-panel-body {
    padding: 14px 16px;
  }

}

/* 停靠面板：紧凑尺寸，金色强调当前待决策 */
.overlay-panel-root .overlay-panel {
  width: min(300px, calc(100 * var(--vw, 1vw) - 24px));
  max-height: min(calc(62 * var(--vh, 1vh)), 520px);
  pointer-events: auto;
}

.overlay-panel-root .overlay-panel-header {
  padding: 10px 14px 9px;
}

.overlay-panel-root .overlay-panel-body {
  padding: 10px 12px;
  gap: 8px;
}

.overlay-panel-root .overlay-panel-item {
  padding: 10px 12px;
}

.overlay-panel-context {
  margin-bottom: 3px;
  font-size: 0.75rem;
  font-weight: 600;
  line-height: 1.4;
  letter-spacing: 0.02em;
  word-break: break-word;
}

@container stage (max-width: 640px) {
  .overlay-panel-root {
    left: max(8px, calc(var(--safe-left, 0px) + 6px));
    right: max(8px, calc(var(--safe-right, 0px) + 6px));
    bottom: max(8px, calc(var(--safe-bottom, 0px) + 6px));
    justify-content: center;
  }

  .overlay-panel-root .overlay-panel {
    width: 100%;
    max-height: calc(55 * var(--vh, 1vh));
  }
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

/* —— 停靠模板 1：文字分支 → 横排选项卡 + 底部操作条 —— */
.decision-actions {
  display: flex;
  justify-content: space-between;
  align-items: center;
  gap: 12px;
  padding: 12px 0 0;
}
/* 是 / 否：两个普通尺寸按钮居中并排 */
.decision-actions--yesno {
  justify-content: center;
  gap: 16px;
  padding: 14px 0 4px;
}
.decision-yesno__reason {
  margin: 6px 0 0;
  font-size: 12px;
  text-align: center;
  color: #f07c72;
}
.decision-shared {
  margin-top: 10px;
  padding: 8px 12px;
  border-radius: var(--sc-radius);
  font-size: 12px;
  line-height: 1.5;
  color: var(--bt-text-sub, #9aa4b5);
  background: var(--sc-ink);
}

/*
 * 文字分支卡：做成"技能牌"的质感——深色牌面、单道金线描边、顶部一抹光；
 * 左侧是星石徽记（宝石红菱 / 水晶蓝六棱），不再是圆形图标 + 双层边框的网页按钮。
 * 这里整体覆盖 .dc-tile 的多层内描边，只留一道线。
 */
.decision-cards:not(.decision-cards--many) {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(0, 1fr));
  gap: 12px;
}
/* 外层是滚动容器，会裁掉发光；留出一圈余量 */
.decision-cards {
  padding: 6px 2px;
}
.decision-card.dc-tile {
  flex-direction: row;
  align-items: center;
  gap: 14px;
  max-width: none;
  min-height: 0;
  padding: 16px 16px 16px 14px;
  border-radius: var(--sc-radius);
  text-align: left;
  overflow: hidden;
  background: var(--sc-control);
  box-shadow:
    inset 0 0 0 1px var(--bt-hairline);
}
.decision-cards--many .decision-card.dc-tile {
  padding: 11px 16px 11px 14px;
}
.decision-card.dc-tile:hover:not(:disabled) {
  transform: none;
  box-shadow:
    0 0 0 1px rgba(240, 195, 90, 0.55),
    0 0 6px rgba(240, 195, 90, 0.18);
}
.decision-card.dc-tile--picked,
.decision-card.dc-tile--picked:hover:not(:disabled) {
  transform: none;
  background:
    linear-gradient(180deg, rgba(255, 231, 166, 0.16), transparent 45%),
    linear-gradient(160deg, rgba(58, 46, 22, 0.96), rgba(20, 16, 10, 0.98));
  box-shadow:
    0 0 0 1.5px var(--dc-gold),
    0 0 8px rgba(240, 195, 90, 0.35),
    inset 0 0 18px rgba(240, 195, 90, 0.12);
}
/* 选中：右上角金色折角 + ✓ */
.decision-card.dc-tile--picked::after {
  content: '✓';
  position: absolute;
  top: 0;
  right: 0;
  width: 26px;
  height: 22px;
  padding-left: 8px;
  font-size: 12px;
  font-weight: 900;
  line-height: 20px;
  text-align: center;
  color: #2a1d00;
  background: linear-gradient(135deg, var(--dc-gold-hi), var(--dc-gold));
  border-bottom-left-radius: 12px;
}

.decision-card__emblem {
  flex: none;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 2px;
  min-width: 34px;
  height: 34px;
}
.decision-card__stone-ico {
  width: 22px;
  height: 22px;
  filter: drop-shadow(0 0 5px rgba(0, 0, 0, 0.6));
}
.decision-card__gem {
  fill: #e0414f;
  stroke: #ffd0d4;
  stroke-width: 0.8;
}
.decision-card__crystal {
  fill: #3f7fe6;
  stroke: #d2e4ff;
  stroke-width: 0.8;
}
.decision-card__emblem-arrow {
  font-size: 16px;
  font-weight: 800;
  color: var(--dc-gold);
}
.decision-card__glyph {
  width: 24px;
  height: 24px;
  fill: color-mix(in srgb, var(--dc-tone) 70%, #fff);
  filter: drop-shadow(0 0 5px color-mix(in srgb, var(--dc-tone) 60%, transparent));
}
.decision-card:disabled .decision-card__emblem {
  filter: grayscale(1);
  opacity: 0.5;
}

.decision-card__body {
  display: flex;
  flex-direction: column;
  gap: 4px;
  min-width: 0;
}
.decision-card .dc-tile__title {
  font-size: 15px;
  font-weight: 700;
  letter-spacing: 0.02em;
  line-height: 1.5;
  color: var(--bt-text, #e8ecf4);
}
.decision-card--picked .dc-tile__title {
  color: #fff;
}
.decision-card .dc-tile__desc {
  margin: 0;
  padding: 0;
  border: 0;
  width: auto;
  text-align: left;
  color: var(--bt-text-sub, #9aa4b5);
}
.decision-card__stone {
  font-weight: 800;
  white-space: nowrap;
}
.decision-card__stone--gem {
  color: #ff7d86;
}
.decision-card__stone--crystal {
  color: #7fc1ff;
}
.decision-card:disabled .decision-card__stone {
  color: inherit;
}

/* —— 停靠模板 2：是否发动 / 效果预览 —— */
.decision-effect-preview {
  padding: 4px 0 0;
}
.decision-effect-card {
  padding: 12px 16px;
  border-radius: var(--sc-radius);
  background: var(--sc-ink);
  box-shadow: 0 0 0 1px var(--bt-chrome-mid, #7d8796);
  font-size: 14px;
  line-height: 1.5;
  color: var(--bt-text, #e8ecf4);
  text-align: center;
}

/* —— 停靠模板 6：选数字 —— */
.decision-numeric {
  padding: 4px 0 0;
}
</style>
