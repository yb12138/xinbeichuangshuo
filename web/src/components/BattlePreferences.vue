<script setup lang="ts">
import { PRESENTATION_SPEEDS, usePresentationSettingsStore } from '../stores/presentationSettings.store'
const settings = usePresentationSettingsStore()
const speeds = { 0.75: '慢速', 1: '标准', 1.5: '快速', 2: '极速' } as const
</script>
<template>
  <details class="battle-preferences">
    <summary aria-label="对战表现设置">演出设置</summary>
    <div class="battle-preferences__body">
      <label>演出速度
        <select :value="settings.speed" aria-label="演出速度" @change="settings.setSpeed(Number(($event.target as HTMLSelectElement).value))">
          <option v-for="speed in PRESENTATION_SPEEDS" :key="speed" :value="speed">{{ speeds[speed] }} · {{ speed }}×</option>
        </select>
      </label>
      <label><input type="checkbox" :checked="settings.quickPlay" @change="settings.setQuickPlay(($event.target as HTMLInputElement).checked)"> 快捷出牌</label>
      <small>普通单目标牌和应战可点目标或拖放提交；技能与分配仍需确认。</small>
      <label><input type="checkbox" :checked="settings.reducedMotion" @change="settings.setReducedMotion(($event.target as HTMLInputElement).checked)"> 减弱动态</label>
    </div>
  </details>
</template>
<style scoped>
.battle-preferences {
  position: relative;
  font-size: 13px;
  color: var(--sc-paper);
}
summary {
  padding: 5px 10px;
  min-height: 30px;
  cursor: pointer;
  white-space: nowrap;
  background: var(--sc-control);
  border: 1px solid var(--sc-line);
  border-radius: var(--sc-radius);
}
details[open] > summary { border-color: var(--sc-gold); }
.battle-preferences__body {
  position: absolute;
  right: 0;
  top: calc(100% + 4px);
  z-index: 100;
  width: 250px;
  padding: 14px;
  display: grid;
  gap: 12px;
  background: var(--sc-surface);
  border: 1px solid var(--sc-line);
  border-radius: var(--sc-radius);
  box-shadow: var(--sc-frame-shadow);
}
label { display: flex; align-items: center; gap: 8px; }
select {
  margin-left: auto;
  padding: 4px 8px;
  background: var(--sc-panel);
  color: var(--sc-paper);
  border: 1px solid var(--sc-line);
  border-radius: var(--sc-radius);
}
input { accent-color: var(--sc-gold); }
small { font-size: 11px; line-height: 1.5; color: var(--sc-muted); }
</style>
