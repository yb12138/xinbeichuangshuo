<script setup lang="ts">
import type { CharacterView } from '../types/generated'
import { characterArtSrc } from '../constants/characterArt'

defineProps<{
  role?: Pick<CharacterView, 'id' | 'name' | 'faction'>
  art: string
  companion?: Pick<CharacterView, 'id' | 'name'>
  selected: boolean
}>()
const emit = defineEmits<{ preview: [id: string]; inspect: [id: string]; artError: [id: string] }>()
</script>

<template>
  <aside class="hero-plate" :class="{ 'hero-plate--selected': selected }" aria-label="英雄立绘">
    <div class="plate-orbit" aria-hidden="true"></div>
    <div v-if="role" class="folio">
      <div v-if="companion" class="folio-card companion" aria-hidden="true">
        <img :src="characterArtSrc(companion.id)" alt="" draggable="false" />
      </div>
      <button type="button" class="folio-card featured" :aria-label="selected ? role.name + '技能详情' : '预览' + role.name"
        @click="selected ? emit('inspect', role.id) : emit('preview', role.id)">
        <img :key="role.id" class="portrait" :src="art" alt="" draggable="false" @error="emit('artError', role.id)" />
        <span class="sash" aria-hidden="true">{{ role.faction }}</span>
        <span class="plate-name">{{ role.name }}</span>
      </button>
    </div>
  </aside>
</template>

<style scoped>
.hero-plate { position:relative; min-width:0; display:grid; place-items:center; isolation:isolate; }
.plate-orbit { position:absolute; inset:-2% -12%; z-index:-1; pointer-events:none;
  background: url('/assets/ui/battle-emblem.svg') center / contain no-repeat, radial-gradient(ellipse, #a89bb040, transparent 67%); }
.folio { position:relative; width:min(68%, 33cqh, 310px); aspect-ratio:.68; }
.folio-card { position:absolute; inset:0; padding:4px; overflow:hidden; isolation:isolate;
  border:1px solid var(--sc-brass); border-radius:4% / 2.8%; background:var(--sc-foil);
  box-shadow:0 16px 28px #0c1020b3,0 2px 6px #000a; }
.folio-card > img { display:block; width:100%; height:100%; border-radius:inherit; object-fit:cover; object-position:center; }
.companion { transform:translate(-20%,1%) rotate(-13deg) scale(.93); filter:brightness(.75); }
.featured { transform:translate(7%,0) rotate(4deg); transition:transform var(--sc-motion-enter, .25s) ease; cursor:pointer; }
.hero-plate--selected .featured { transform:none; }
.featured::before, .featured::after { position:absolute; content:''; pointer-events:none; border-radius:inherit; }
.featured::before { inset:4px; background:linear-gradient(0deg,var(--sc-ink) 1%,#15192bdf 8%,#252a4282 16%,transparent 33%); }
.featured::after { inset:8px; border:1px solid var(--sc-line); }
.sash { position:absolute; top:4px; left:9%; display:grid; justify-items:center; padding-top:.45em; width:13%; height:15%;
  clip-path:polygon(0 0,100% 0,100% 100%,50% 82%,0 100%); background:linear-gradient(90deg,var(--sc-brass),var(--sc-ink) 6%,var(--sc-panel) 94%,var(--sc-brass));
  color:var(--sc-paper); font:700 clamp(11px,1.7cqh,19px)/1.2 var(--lobby-display); }
.plate-name { position:absolute; bottom:7%; left:10%; right:10%; display:flex; align-items:center; justify-content:center; gap:10px;
  font:700 clamp(18px,3.8cqh,40px)/1.2 var(--lobby-display); letter-spacing:.12em; color:var(--sc-paper); text-shadow:0 2px 7px #111321; }
.plate-name::before,.plate-name::after { content:''; flex:1; height:1px; background:linear-gradient(90deg,transparent,var(--sc-brass)); }
.plate-name::after { transform:rotate(180deg); }
.featured:focus-visible { outline:2px solid var(--sc-focus); outline-offset:4px; }
@media (prefers-reduced-motion:reduce) { .featured { transition:none; } }
@container stage (max-height:520px) { .folio { width:min(64%,33cqh); } .plate-name { font-size:16px; } }
@container stage (orientation:portrait) { .hero-plate { display:none; } }
</style>
