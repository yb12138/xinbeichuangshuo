<script setup lang="ts">
import type { CombatVerdict } from '../constants/combatVerdict'
defineProps<{ verdict: CombatVerdict }>()
</script>

<template>
  <div class="combat-verdict" :data-outcome="verdict.outcome" data-testid="combat-verdict">
    <strong>{{ verdict.title }}</strong>
    <small v-if="verdict.detail">{{ verdict.detail }}</small>
  </div>
</template>

<style scoped>
.combat-verdict {
  --verdict-accent: var(--bt-danger);
  position: absolute;
  z-index: 5;
  inset: auto 2% 19%;
  box-sizing: border-box;
  padding: 5px 3px 6px;
  color: var(--sc-paper);
  text-align: center;
  background: linear-gradient(90deg, transparent, var(--sc-ink) 10% 90%, transparent);
  border-block: 1px solid color-mix(in srgb, var(--verdict-accent) 60%, var(--sc-brass));
  text-shadow: 0 1px 2px var(--sc-ink);
  pointer-events: none;
}
.combat-verdict[data-outcome="miss"] {
  --verdict-accent: color-mix(in srgb, var(--sc-blue) 55%, var(--sc-paper));
}
.combat-verdict[data-outcome="magic"] { --verdict-accent: color-mix(in srgb, var(--bt-violet) 64%, var(--sc-paper)); }
.combat-verdict strong { display: block; color: var(--verdict-accent); font: 700 21px/1.2 var(--sc-font-title); letter-spacing: .1em; }
.combat-verdict small { display: block; margin-top: 2px; font: 600 12px/1.3 var(--font-ui-body, sans-serif); }
</style>
