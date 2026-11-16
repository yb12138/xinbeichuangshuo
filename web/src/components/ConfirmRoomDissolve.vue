<script setup lang="ts">
import { onBeforeUnmount, onMounted, ref } from 'vue'

const emit = defineEmits<{ confirm: []; cancel: [] }>()
const dialog = ref<HTMLDialogElement | null>(null)
let opener: HTMLElement | null = null

onMounted(() => {
  opener = document.activeElement instanceof HTMLElement ? document.activeElement : null
  dialog.value?.showModal()
})
onBeforeUnmount(() => {
  dialog.value?.close()
  if (opener?.isConnected) opener.focus({ preventScroll: true })
})
</script>

<template>
  <dialog ref="dialog" aria-labelledby="room-dissolve-heading" aria-describedby="room-dissolve-description"
    @cancel.prevent="emit('cancel')" @keydown.stop>
    <h2 id="room-dissolve-heading">解散房间？</h2>
    <p id="room-dissolve-description">所有玩家都将返回大厅。</p>
    <footer>
      <button type="button" class="keep" autofocus @click="emit('cancel')">留在房间</button>
      <button type="button" class="dissolve" @click="emit('confirm')">确认解散</button>
    </footer>
  </dialog>
</template>

<style scoped>
dialog {
  position: fixed; inset: 0; margin: auto; width: min(360px, 90vw); height: fit-content; padding: 21px;
  background: var(--sc-surface); border: 1px solid var(--sc-brass); border-radius: var(--sc-radius);
  box-shadow: var(--sc-frame-shadow); color: var(--sc-paper);
}
dialog::backdrop { background: var(--sc-scrim); }
h2 { margin: 0; font: 700 23px/1.3 var(--sc-font-title); }
p { margin: 8px 0 19px; color: var(--sc-muted); font-size: 15px; }
footer { display: flex; justify-content: flex-end; gap: 8px; border-top: 1px solid var(--sc-line); padding-top: 13px; }
button { padding: 6px 14px; border: 1px solid var(--sc-brass); border-radius: var(--sc-radius); cursor: pointer; background: var(--sc-control); }
button:hover { border-color: var(--sc-focus); }
.keep { color: var(--sc-paper); }
.dissolve { color: #f7d4c9; border-color: var(--sc-red); background: #442f29; }
</style>
