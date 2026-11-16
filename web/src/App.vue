<script setup lang="ts">
import { computed } from 'vue'
import { useSessionStore } from './stores/session.store'
import { usePresentationSettingsStore } from './stores/presentationSettings.store'
import RoomLobby from './components/RoomLobby.vue'
import GameBoard from './components/GameBoard.vue'
import { useMobileLandscapeGuard } from './composables/useMobileLandscapeGuard'
import { useStageScale } from './composables/useStageScale'

const sessionStore = useSessionStore()
const presentation = usePresentationSettingsStore()

const showGame = computed(() => sessionStore.gameStarted)
const { needsLandscapeGuard, requestLandscapeLock } = useMobileLandscapeGuard()
// 六个座位从准备到出战共用逻辑舞台。标题页单独适应窄屏。
const { stageStyle } = useStageScale(computed(() => (sessionStore.isInRoom || showGame.value ? 'full' : 'upscale-only')))
</script>

<template>
  <div class="app-root w-full h-full" :data-reduced-motion="presentation.effectiveReducedMotion">
    <div class="app-stage" :style="stageStyle">
      <!-- 游戏界面 -->
      <GameBoard v-if="showGame" />

      <!-- 房间大厅 -->
      <RoomLobby v-else />

      <!-- 弹层传送目标：放在舞台内才能跟着一起缩放 -->
      <div id="stage-portal"></div>
    </div>

    <div v-if="needsLandscapeGuard" class="mobile-orientation-guard">
      <div class="mobile-orientation-card">
        <div class="mobile-orientation-title">请横屏体验</div>
        <div class="mobile-orientation-text">
          检测到当前为手机竖屏。为保证战场布局完整，请将手机旋转为横屏后继续。
        </div>
        <button class="mobile-orientation-btn" @click="requestLandscapeLock">
          尝试切换横屏
        </button>
      </div>
    </div>
  </div>
</template>

<style scoped>
.app-root {
  min-height: var(--app-vh);
  height: var(--app-vh);
  width: var(--app-vw);
  position: relative;
  overflow: hidden;
}

.app-stage {
  position: absolute;
  left: 0;
  top: 0;
  transform-origin: 0 0;
  container: stage / size;
  overflow: hidden;
}

/* 舞台带 transform，fixed 弹层以舞台为包含块。
   这一层本身不占位、不拦截指针，弹层各自的 pointer-events 照旧生效。 */
#stage-portal {
  position: absolute;
  left: 0;
  top: 0;
  width: 0;
  height: 0;
  z-index: 10000;
}

.mobile-orientation-guard {
  position: fixed;
  inset: 0;
  z-index: 10000;
  display: flex;
  align-items: center;
  justify-content: center;
  padding: calc(16px + var(--safe-top)) calc(16px + var(--safe-right)) calc(16px + var(--safe-bottom)) calc(16px + var(--safe-left));
  background: var(--sc-scrim);
}

.mobile-orientation-card {
  width: min(92vw, 420px);
  padding: 22px;
  border: 1px solid var(--sc-brass);
  border-radius: var(--sc-radius);
  background: var(--sc-surface);
  box-shadow: var(--sc-frame-shadow);
  text-align: center;
}
.mobile-orientation-title {
  font: 700 22px/1.35 var(--sc-font-title);
  color: var(--sc-paper);
}
.mobile-orientation-text {
  margin-top: 8px;
  font-size: 14px;
  line-height: 1.55;
  color: var(--sc-muted);
}
.mobile-orientation-btn {
  margin-top: 16px;
  min-height: 42px;
  padding-inline: 20px;
  border: 1px solid var(--sc-brass);
  border-radius: var(--sc-radius);
  background: var(--sc-primary);
  color: var(--sc-on-primary);
  font: 700 15px/1.25 var(--sc-font-title);
  cursor: pointer;
}
</style>
