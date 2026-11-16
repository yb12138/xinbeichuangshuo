<script setup lang="ts">
defineOptions({ inheritAttrs: false })
defineProps<{
  accent?: string
  animate?: boolean
}>()
</script>

<template>
  <Transition name="form-rim" :css="!!animate">
    <i v-if="accent" :key="accent" v-bind="$attrs" class="form-portrait-glow" aria-hidden="true"
      :style="{ '--form-accent': accent }" />
  </Transition>
</template>

<style scoped>
.form-portrait-glow {
  pointer-events: none;
  position: absolute;
  z-index: 8;
  inset: 3px;
  border-radius: inherit;
  color: color-mix(in srgb, var(--form-accent) 62%, white);
  filter: drop-shadow(0 0 2px var(--form-accent));
}
.form-portrait-glow::before,
.form-portrait-glow::after {
  content: '';
  position: absolute;
  inset: 0;
  border: 1.5px solid currentColor;
  border-radius: inherit;
  box-shadow: inset 0 0 3px var(--form-accent);
}
.form-portrait-glow::before {
  --corner: #000 4%, #000e 35%, #0002 96%, transparent;
  mask-image: radial-gradient(ellipse 23% 20% at 0 0, var(--corner)),
    radial-gradient(ellipse 23% 20% at 100% 0, var(--corner)),
    radial-gradient(ellipse 23% 20% at 0 100%, var(--corner)),
    radial-gradient(ellipse 23% 20% at 100% 100%, var(--corner)),
    linear-gradient(#0002, #0002);
}
.form-portrait-glow::after { opacity: 0; }
.form-rim-enter-active { animation: form-appear calc(500ms * var(--form-motion-scale, 1)) ease-out; }
.form-rim-enter-active::after { animation: form-illuminate calc(500ms * var(--form-motion-scale, 1)) ease-out; }
.form-rim-leave-active { transition: opacity calc(180ms * var(--form-motion-scale, 1)) ease-out; }
.form-rim-leave-to { opacity: 0; }
@keyframes form-appear { from { opacity: 0; } 30%, to { opacity: 1; } }
@keyframes form-illuminate { 0%, 30% { opacity: 1; } to { opacity: 0; } }
</style>
