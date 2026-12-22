import { createApp } from 'vue'
import { createPinia } from 'pinia'
import './style.css'
import './styles/battle-theme.css'
import './styles/decision-controls.css'
import App from './App.vue'
import { installAudioUnlock } from './audio/sfx'

if (import.meta.env.DEV && new URLSearchParams(location.search).has('proto')) {
  import('./stage/lab/proto').then(({ mountProto }) => mountProto(document.getElementById('app')!))
} else if (import.meta.env.DEV && new URLSearchParams(location.search).has('skill-preview')) {
  import('./components/SkillAnimationPreview.vue').then(({ default: preview }) => {
    createApp(preview).use(createPinia()).mount('#app')
  })
} else {
  createApp(App).use(createPinia()).mount('#app')
  // 浏览器要求用户交互后才能出声，首次点击 / 按键时解锁音频
  installAudioUnlock()
}
