<script setup lang="ts">
import { computed, nextTick, ref, watch } from 'vue'
import { useBattleRecordStore } from '../stores/battleRecord.store'
import { useSnapshotStore } from '../stores/snapshot.store'
import { useSessionStore } from '../stores/session.store'
import { useInterruptStore } from '../stores/interrupt.store'
import { stagePortalTarget } from '../composables/useStageScale'
import { turnPaths } from '../stores/battleScenes'
import BattleStrikePath from './BattleStrikePath.vue'
import BattleSceneFrame from './BattleSceneFrame.vue'
const records = useBattleRecordStore(),
  snapshot = useSnapshotStore(),
  session = useSessionStore(),
  interrupt = useInterruptStore()
const emit = defineEmits<{ readTurn: [turn: number] }>()
const open = ref(false),
  turn = ref(0),
  launcher = ref<HTMLButtonElement>(),
  closer = ref<HTMLButtonElement>()
const rows = computed(() => records.pages.get(turn.value) || [])
const paths = computed(() => turnPaths(rows.value))
const response = computed(() => !!session.myPlayerId && interrupt.presentedPrompt?.player_id === session.myPlayerId)
function pick(id: number) {
  turn.value = id
  if (records.archiveAvailable && (!records.loaded.has(id) || id === snapshot.turnNumber)) emit('readTurn', id)
}
function show(id = snapshot.turnNumber) {
  open.value = true
  pick(id)
  nextTick(() => closer.value?.focus())
}
defineExpose({ show })
function close() {
  open.value = false
  nextTick(() => launcher.value?.focus())
}
function cycleFocus(e: KeyboardEvent) {
  const buttons = (e.currentTarget as HTMLElement).querySelectorAll<HTMLButtonElement>('button:not(:disabled)')
  const first = buttons[0],
    last = buttons[buttons.length - 1]
  if (e.shiftKey && document.activeElement === first) {
    e.preventDefault()
    last?.focus()
  }
  if (!e.shiftKey && document.activeElement === last) {
    e.preventDefault()
    first?.focus()
  }
}
watch(
  () => session.matchId,
  () => {
    open.value = false
  },
)
</script>

<template>
  <button ref="launcher" class="record-button" type="button" aria-haspopup="dialog" @click="show()">
    回合记录
  </button>
  <Teleport v-if="open" :to="stagePortalTarget()">
    <div class="record-backdrop" @click.self="close" @keydown.esc.stop.prevent="close">
      <section
        class="record-book"
        role="dialog"
        aria-modal="true"
        aria-label="回合记录"
        @keydown.esc.stop.prevent="close"
        @keydown.tab="cycleFocus"
        @keydown.stop
      >
        <header>
          <h2>回合记录</h2>
          <button ref="closer" type="button" @click="close" @keydown.esc.stop="close">
            {{ response ? '返回当前交锋' : '返回对局' }}
          </button>
        </header>
        <nav aria-label="选择回合">
          <button
            v-for="id in records.turnIds"
            :key="id"
            type="button"
            :aria-current="turn === id ? 'page' : undefined"
            @click="pick(id)"
            @keydown.esc.stop="close"
          >
            {{ id ? '第 ' + id + ' 回合' : '对局开场' }}
          </button>
        </nav>
        <main
          :key="turn"
          @keydown.esc.stop="close"
          :aria-label="turn ? '第 ' + turn + ' 回合记录' : '对局开场记录'"
        >
          <h3>{{ turn ? '第 ' + turn + ' 回合' : '对局开场' }}</h3>
          <template v-for="path in paths" :key="path[0]!.id">
            <BattleStrikePath v-if="path.length > 1" :scenes="path" />
            <BattleSceneFrame v-else :scene="path[0]!" @review-turn="pick" />
          </template>
          <p v-if="!rows.length">
            {{
              records.loaded.has(turn)
                ? '本回合还没有公开行动。'
                : records.archiveAvailable
                  ? '正在读取本回合…'
                  : '这个旧房间只能查看本次连接收到的公开记录。'
            }}
          </p>
        </main>
      </section>
    </div>
  </Teleport>
</template>

<style scoped>
.record-button,
.record-book button {
  pointer-events: auto;
  padding: 6px 12px;
  color: var(--sc-paper);
  background: var(--sc-control);
  border: 1px solid var(--sc-line);
  border-radius: var(--sc-radius);
  font-size: 13px;
  font-weight: 650;
  cursor: pointer;
}
.record-backdrop {
  position: fixed;
  inset: 0;
  z-index: 1500;
  display: grid;
  place-items: center;
  grid-template: minmax(0, 1fr) / minmax(0, 1fr);
  background: var(--sc-scrim);
  pointer-events: auto;
}
.record-book {
  display: grid;
  grid-template-columns: minmax(105px, 15%) minmax(0, 1fr);
  grid-template-rows: auto minmax(0, 1fr);
  width: min(800px, 80%);
  height: calc(76 * var(--vh, 1vh));
  min-height: 0;
  overflow: hidden;
  background: var(--sc-surface);
  color: var(--sc-paper);
  border: 1px solid var(--sc-line);
  box-shadow: var(--sc-frame-shadow);
  border-radius: var(--sc-radius);
}
.record-book header {
  grid-column: 1/-1;
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 12px 20px;
  border-bottom: 1px solid var(--bt-hairline-soft);
  background: var(--sc-raised);
}
.record-book h2 {
  font:
    700 20px var(--sc-font-title);
}
.record-book nav,
.record-book main {
  min-height: 0;
  min-width: 0;
  overflow: auto;
  overscroll-behavior: contain;
  padding: 12px;
}
.record-book nav {
  border-right: 1px solid var(--bt-hairline-soft);
  display: flex;
  flex-direction: column;
  align-items: stretch;
  gap: 6px;
  background: var(--sc-ink);
}
.record-book nav button[aria-current] {
  border-color: var(--sc-gold);
  background: var(--sc-primary);
  color: var(--sc-on-primary);
}
.record-book main h3 {
  margin: 0;
  padding-bottom: 8px;
  font-size: 17px;
  border-bottom: 1px solid var(--bt-hairline-soft);
  font-family: var(--sc-font-title);
  color: var(--sc-paper);
}
.record-book main .scene-frame {
  padding: 14px 0;
  border-bottom: 1px solid var(--bt-hairline-soft);
}
@media (max-height: 540px), (max-width: 980px) {
  .record-book main :deep(.scene-frame--field .scene-caption) {
    width: 100%;
    padding: 6px 8px;
    gap: 3px 10px;
    font-size: 16px;
  }
  .record-book main :deep(.scene-frame--field .scene-summary) { font-size: 17px; }
  .record-book main :deep(.scene-frame--field .scene-details) { flex-basis: 100%; }
  .record-book main :deep(.scene-frame--field .scene-person figcaption),
  .record-book main :deep(.scene-frame--field .scene-print span) { font-size: 15px; }
}
</style>
