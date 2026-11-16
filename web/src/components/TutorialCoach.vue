<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { useSessionStore } from '../stores/session.store'
import { useSnapshotStore } from '../stores/snapshot.store'
import { useStageQueueStore } from '../stores/stageQueue.store'
import { useInterruptStore } from '../stores/interrupt.store'
import { useWebSocket } from '../composables/useWebSocket'
import { useTutorialCallout } from '../composables/useTutorialCallout'
import TutorialRules from './TutorialRules.vue'
import { finishTutorial } from '../constants/tutorial'

const props = defineProps<{ canAct: boolean }>()
const session = useSessionStore()
const snapshot = useSnapshotStore()
const queue = useStageQueueStore()
const interrupt = useInterruptStore()
const ws = useWebSocket()
const guide = computed(() => session.tutorial)
const sheet = ref<HTMLElement | null>(null)
const rulebook = ref<HTMLDialogElement | null>(null)
const reading = computed(() => guide.value?.step === 'review' && !queue.isPlaying)
const complete = computed(() => guide.value?.step === 'complete' && !queue.isPlaying)
watch(complete, done => { if (done) finishTutorial() }, { immediate: true })

const testId = (id: string) => `[data-testid="${id}"]`
const cue = computed(() => {
  const g = guide.value
  const step = (title: string, text = g?.instruction ?? '', anchor = '') => ({ title, text, anchor })
  if (complete.value) return step('新手教学完成')
  if (reading.value) return g?.skill_id
    ? step('认识角色技能', g.instruction, testId('my-status-skill-btn'))
    : step('命中后的收获', g?.instruction, '[data-camp-anchor="Blue:gem"]')
  if (!g || !props.canAct) {
    const feedback = g?.step === 'watch' && !queue.isPlaying ? g.instruction : ''
    return step('观看交锋', feedback || '留意出牌者、目标和结算结果。')
  }

  const hand = snapshot.players[session.myPlayerId]?.hand ?? []
  const cards = hand.flatMap((c, i) => g.card_ids?.includes(c.id) ? [testId('hand-card-' + i)] : []).join(', ')
  const targets = g.target_ids?.map(id => `[data-player-anchor="${CSS.escape(id)}"] .player-area`).join(', ') || ''
  switch (g.step) {
    case 'attack': {
      if (interrupt.actionMode !== 'attack') return step('发起攻击', '点击「攻击」，开始选牌。', testId('action-attack') + ' .dock-medal-ring')
      const picked = interrupt.selectedHandIndexForAction
      if (picked === null || !g.card_ids?.includes(hand[picked]?.id ?? '')) {
        const name = hand.find(c => g.card_ids?.includes(c.id))?.name
        return step('选择攻击牌', name ? `选【${name}】，这张牌可触发「精准射击」。` : g.instruction, cards)
      }
      if (!g.target_ids?.includes(interrupt.selectedActionTarget)) return step('选择攻击目标', '点击封印师的立绘。', targets)
      return step('打出攻击牌', '牌和目标已选好，点击「确认出牌」。', testId('action-commit-confirm'))
    }
    case 'defend':
      if (!interrupt.selectedHandIndexes.some(i => g.card_ids?.includes(hand[i]?.id ?? '')))
        return step('用圣光防守', '从手牌中选出【圣光】。', cards)
      return step('挡住魔弹', '点击「圣光抵挡」，看盾如何截住魔弹。', testId('response-defend'))
    case 'counter':
      if (interrupt.counterFlowStage === 'none') return step('应战', '打出同系攻击牌，使这次攻击未命中，然后攻击原攻击者的一名队友。先点击「应战」。', testId('response-counter'))
      if (interrupt.counterFlowStage === 'card') return step('选择应战牌', '来袭的是火系攻击。选手中高亮的火系攻击牌。', cards)
      if (!interrupt.promptCounterTarget) return step('选择应战目标', '点击原攻击者的一名亮起的队友，作为你的新攻击目标。', targets)
      return step('打出应战牌', '确认应战，观察新的交锋。', testId('counter-flow-confirm'))
    case 'take': return step('承受伤害', g.instruction, testId('response-take'))
    case 'precise': return step('决定是否发动技能', g.instruction, '.decision-dock__title')
    case 'heal': {
      const tile = testId('numeric-option-' + g.control?.replace('number-', ''))
      return step('用治疗抵伤', g.instruction, `${tile}:not([aria-pressed="true"]), .decision-dock:has(${tile}[aria-pressed="true"]) ${testId('decision-confirm-btn')}`)
    }
    case 'buy': return step('购买补牌', g.instruction, `.app-stage:not(:has(.special-modal-card)) ${testId('action-special')} .dock-medal-ring, ${testId('special-buy')}`)
    case 'overflow':
      if (interrupt.selectedHandIndexes.length >= (interrupt.currentPrompt?.min ?? 1))
        return step('确认弃牌', '确认所选的牌，观察己方士气的变化。', testId('prompt-confirm-btn'))
      return step('弃掉超限手牌', g.instruction, '[data-hand-anchor] .game-card.selectable')
    default: return step('轮到你选择', g.instruction, '.decision-dock__title')
  }
})
useTutorialCallout(sheet, computed(() => cue.value.anchor))
</script>

<template>
  <aside v-if="guide" ref="sheet" class="tutorial-coach" aria-label="教学指导" data-testid="tutorial-coach" :data-step="guide.step" :data-reading-control="reading ? guide.control : undefined" :data-interactive="canAct">
    <div class="coach-note">
      <header>
        <h2>{{ cue.title }}</h2>
        <button v-if="!complete" type="button" class="rules-link" aria-label="基本规则" aria-haspopup="dialog" @click="rulebook?.showModal()">
          <span class="book-icon" aria-hidden="true"></span>规则
        </button>
      </header>
      <p aria-live="polite" aria-atomic="true">{{ cue.text }}</p>
      <div v-if="complete" class="coach-actions">
        <button @click="ws.leaveTutorial('quick')">快速开始</button>
        <button @click="ws.leaveTutorial('lobby')">返回大厅</button>
      </div>
      <div v-else-if="reading && !guide.skill_id" class="coach-actions">
        <button data-testid="tutorial-continue" :disabled="!session.isConnected" @click="ws.continueTutorial(guide.prompt_id!)">继续</button>
      </div>
    </div>
    <dialog ref="rulebook" class="rules-book" aria-labelledby="tutorial-rulebook-title" @keydown.stop>
      <div class="rules-book-head">
        <h2 id="tutorial-rulebook-title">基本规则</h2>
        <button type="button" @click="rulebook?.close()">返回对局</button>
      </div>
      <TutorialRules />
    </dialog>
  </aside>
</template>

<style scoped>
.tutorial-coach {
  position:absolute; z-index:48; left:17%; top:12%; width:238px; pointer-events:none;
  --paper:var(--sc-paper); color:var(--sc-ink); isolation:isolate;
  filter:drop-shadow(0 3px 2px #0b10154a) drop-shadow(0 7px 10px #0b101560);
}
.tutorial-coach[data-side] { left:var(--coach-x); top:var(--coach-y); }
.coach-note {
  position:relative; padding:11px 14px 13px 22px; border:1px solid var(--sc-brass); border-radius:var(--sc-radius);
  background:var(--sc-page);
  box-shadow:inset 0 0 0 2px var(--sc-paper);
}
.coach-note::before {
  content:''; position:absolute; top:-1px; left:7px; width:6px; height:26px;
  background:linear-gradient(90deg,#574c72,#8b799d 48%,#65577e); clip-path:polygon(0 0,100% 0,100% 100%,50% 86%,0 100%);
}
.coach-note header, .rules-book-head { display:flex; align-items:center; justify-content:space-between; gap:9px; }
.coach-note h2 { margin:0; font:700 18px/1.35 var(--sc-font-title); letter-spacing:.04em; }
.coach-note p { margin:5px 0 0; font-size:15px; font-weight:500; line-height:1.5; color:var(--sc-ink); }
.tutorial-coach button { pointer-events:auto; cursor:pointer; }
.tutorial-coach button:focus-visible { outline:2px solid #56436e; outline-offset:2px; }
.rules-link {
  display:inline-flex; align-items:center; gap:5px; flex:none; margin:-3px -3px -3px 0; padding:5px 3px;
  background:transparent; border:0; color:#58485f; font-size:12px; font-weight:600; line-height:1.2; min-height:28px;
}
.rules-link:hover { color:#513665; }
.book-icon { position:relative; display:inline-block; width:14px; height:11px; }
.book-icon::before, .book-icon::after { content:''; position:absolute; top:1px; width:50%; height:9px; border:1.3px solid currentColor; border-radius:1px; }
.book-icon::before { left:0; transform:skewY(12deg); }
.book-icon::after { right:0; transform:skewY(-12deg); }
.coach-actions { display:flex; gap:8px; margin-top:9px; }
.coach-actions button, .rules-book-head button { border:1px solid var(--sc-brass); border-radius:var(--sc-radius); background:var(--sc-control); color:var(--sc-paper); padding:4px 12px; font-size:14px; }
.tutorial-coach[data-side]::before {
  content:''; position:absolute; width:12px; height:12px; background:var(--paper); border:solid var(--sc-brass); border-width:1px 1px 0 0;
}
.tutorial-coach[data-side="left"]::before { right:0; top:var(--coach-tip); transform:translate(44%,-50%) rotate(45deg); }
.tutorial-coach[data-side="right"]::before { left:0; top:var(--coach-tip); transform:translate(-44%,-50%) rotate(225deg); }
.tutorial-coach[data-side="above"]::before { bottom:0; left:var(--coach-tip); transform:translate(-50%,44%) rotate(135deg); }
.tutorial-coach[data-side="below"]::before { top:0; left:var(--coach-tip); transform:translate(-50%,-44%) rotate(-45deg); }
.rules-book { position:fixed; inset:0; margin:auto; padding:16px 20px; width:min(570px, 94vw); max-height:90dvh; overflow:auto; pointer-events:auto; border:1px solid var(--sc-brass); border-radius:var(--sc-radius); background:var(--sc-surface); color:var(--sc-paper); box-shadow:var(--sc-frame-shadow); }
.rules-book::backdrop { background:var(--sc-scrim); }
.rules-book-head { margin-bottom:12px; }
.rules-book-head h2 { font:700 21px/1.35 var(--sc-font-title); }
@container stage (max-height:620px) {
  .tutorial-coach { width:214px; }
  .coach-note { padding:8px 11px 9px 19px; }
  .coach-note p { font-size:15px; margin-top:3px; }
  .coach-note h2 { font-size:17px; }
}
</style>

<style>
/* Illuminate the actual piece, preserving the board's focus and selection states. */
.app-stage [data-coach-light]:is(.game-card,.player-area,button,.camp-gem) {
  box-shadow:0 0 0 2px var(--sc-focus), 0 0 11px 2px #edbe7975;
}
.dock-medal .dock-medal-ring[data-coach-light]::after {
  content:''; position:absolute; inset:-5px; border:1px solid var(--sc-focus); border-radius:50%;
  box-shadow:0 0 6px 2px #edbd6b7a, inset 0 0 6px #fff2b580; pointer-events:none;
}
@media (prefers-reduced-motion:no-preference) {
  .board-shell:not(.board-shell--reduced-motion) .dock-medal-ring[data-coach-light]::after { animation:coach-ring 2.6s ease-in-out infinite alternate; }
}
@keyframes coach-ring { from { opacity:.76; } to { opacity:1; } }
</style>
