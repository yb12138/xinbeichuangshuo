<script setup lang="ts">
import { characterArtSrc } from '../constants/characterArt'
import { ROLE_NAME_MAP } from '../constants/roleNameMap'
import { usePresentationSettingsStore } from '../stores/presentationSettings.store'

defineProps<{ busy: boolean; error: string }>()
const playerName = defineModel<string>('playerName', { required: true })
const roomCode = defineModel<string>('roomCode', { required: true })
const emit = defineEmits<{ quick: []; tutorial: []; create: []; join: [] }>()
const presentation = usePresentationSettingsStore()
const coverRoles = ['holy_lancer', 'crimson_knight', 'valkyrie'] as const
</script>

<template>
  <main class="title-screen" aria-labelledby="game-title">
    <header class="mast">
      <img class="mast-star" src="/assets/ui/star-emblem.svg" alt="" />
      <span class="rule" aria-hidden="true"></span>
      <div class="signature">
        <label for="lobby-player-name">玩家名称</label>
        <input id="lobby-player-name" v-model="playerName" maxlength="20" placeholder="输入你的名字"
          autocomplete="nickname" @keyup.enter="!$event.isComposing && emit('create')" />
      </div>
    </header>

    <section class="cover">
      <div class="astrolabe" aria-hidden="true"></div>
      <div class="folio" :class="{ 'folio--arriving': !presentation.effectiveReducedMotion }" aria-hidden="true">
        <div v-for="role in coverRoles" :key="role" class="cover-card" :class="'cover-card--' + role">
          <img class="card-art" :src="characterArtSrc(role)" alt="" draggable="false" />
          <div class="card-foil"></div>
          <div class="card-ribbon"><img src="/assets/ui/star-emblem.svg" alt="" /></div>
          <span class="card-name">{{ ROLE_NAME_MAP[role] }}</span>
        </div>
      </div>

      <div class="title-menu">
        <div class="imprint" lang="en"><span></span>Star Cup Legend</div>
        <h1 id="game-title">星杯传说</h1>
        <p class="format">三对三 <i aria-hidden="true"></i> 阵营卡牌对战</p>
        <nav class="play-menu" aria-label="开始游戏">
          <button type="button" class="play lobby-gilded" data-testid="quick-start-entry" :disabled="busy" @click="emit('quick')">
            <img src="/assets/ui/star-emblem.svg" alt="" /><strong>快速开始</strong><i class="arrow" aria-hidden="true"></i>
          </button>
          <button type="button" class="learn" data-testid="tutorial-entry" :disabled="busy" @click="emit('tutorial')">
            <i class="open-book" aria-hidden="true"></i>新手教学
          </button>
        </nav>
      </div>
    </section>

    <footer class="table-edge">
      <button type="button" class="host" data-testid="create-room-button" :disabled="busy" @click="emit('create')">
        <i class="deck-icon" aria-hidden="true"></i>创建房间
      </button>
      <form class="invite" @submit.prevent="emit('join')">
        <label for="lobby-room-code">房间码</label>
        <input id="lobby-room-code" v-model="roomCode" maxlength="4" placeholder="请输入房间码" autocomplete="off"
          spellcheck="false" autocapitalize="characters" />
        <button type="submit" class="join" :disabled="busy">加入<i class="arrow" aria-hidden="true"></i></button>
      </form>
      <span class="rule edge-rule" aria-hidden="true"></span>
    </footer>
    <div class="feedback">
      <p v-if="error" role="alert">{{ error }}</p>
      <p v-else-if="busy" role="status">正在连接房间…</p>
    </div>
  </main>
</template>

<style scoped>
.title-screen {
  --gold:var(--lobby-gold); --pale:var(--lobby-pale); --line:var(--lobby-line);
  --display:var(--lobby-display);
  position:relative; isolation:isolate; display:grid; grid-template-rows:auto minmax(0,1fr) auto;
  min-height:100%; overflow-x:clip; padding:clamp(16px,3.6cqh,38px) clamp(22px,5.4cqw,96px) clamp(20px,4.4cqh,48px);
  color:var(--pale);
}
.mast, .table-edge { position:relative; z-index:2; display:flex; align-items:center; gap:18px; }
.mast-star { width:35px; height:35px; }
.rule { flex:1; height:1px; background:linear-gradient(90deg,var(--line),rgb(215 185 125 / 12%)); }
.signature { display:flex; align-items:center; gap:14px; background:var(--sc-surface); padding:4px 14px; border-radius:var(--sc-radius); border:1px solid var(--line); box-shadow:var(--sc-frame-shadow); }
.signature label,.invite label { color:var(--sc-muted); font-size:13px; white-space:nowrap; }
.signature input,.invite input { border:0; background:transparent; color:var(--pale); width:9em; min-width:0; height:34px; font-size:15px; }
input::placeholder { color:var(--sc-muted); opacity:1; }
input:focus-visible,button:focus-visible { outline:2px solid var(--sc-focus); outline-offset:3px; }
.cover { position:relative; display:flex; align-items:center; }
.title-menu { position:relative; z-index:1; margin-left:3%; margin-bottom:2%; }
.imprint { display:flex; align-items:center; gap:13px; color:var(--sc-gold); font:600 clamp(12px,1.08cqw,18px)/1.4 Georgia,serif; letter-spacing:.27em; text-transform:uppercase; }
.imprint span { width:38px; height:1px; background:var(--sc-brass); }
h1 { margin:7px 0 15px -.055em; color:var(--sc-gold); font:700 clamp(58px,6.75cqw,110px)/1.22 var(--display); letter-spacing:.045em; text-shadow:0 4px 27px #090a1d; }
.format { display:flex; align-items:center; gap:13px; color:var(--sc-muted); margin:0; font:500 clamp(15px,1.19cqw,21px)/1.55 var(--display); letter-spacing:.18em; }
.format i { width:5px; height:5px; background:var(--sc-brass); transform:rotate(45deg); }
.play-menu { display:flex; align-items:center; gap:clamp(16px,2cqw,32px); margin-top:clamp(28px,5.6cqh,58px); }
button { cursor:pointer; }
button:disabled { opacity:.52; cursor:wait; }
.play {
  display:flex; align-items:center; justify-content:space-between; gap:9px;
  width:clamp(183px,16cqw,266px); height:clamp(55px,7.8cqh,74px); padding:0 16px 0 13px;
  transition:filter var(--sc-motion-fast) ease;
}
.play img { width:30px; height:30px; filter:brightness(.44) sepia(.25); }
.play strong { white-space:nowrap; font:700 clamp(20px,1.6cqw,27px)/1.15 var(--display); letter-spacing:.08em; }
.arrow { display:inline-block; width:9px; height:9px; border:solid currentColor; border-width:1.5px 1.5px 0 0; transform:rotate(45deg); }
.learn,.host,.join { display:inline-flex; align-items:center; justify-content:center; gap:10px; border:0; background:transparent; color:var(--sc-paper); font:600 17px/1.2 var(--display); letter-spacing:.06em; min-height:44px; }
.learn { padding-inline:16px; border:1px solid var(--sc-line); border-radius:var(--sc-radius); background:var(--sc-control); box-shadow:var(--sc-frame-shadow); }
.learn:hover:not(:disabled) { border-color:var(--sc-gold); }
.learn:hover,.host:hover,.join:hover { color:var(--sc-focus); text-decoration:underline; text-underline-offset:5px; }
.open-book,.deck-icon { position:relative; display:inline-block; width:20px; height:17px; color:var(--sc-gold); }
.open-book::before,.open-book::after { position:absolute; content:''; top:3px; width:50%; height:12px; border:1.3px solid currentColor; border-radius:2px 2px 1px 1px; }
.open-book::before { left:0; transform:skewY(13deg); }
.open-book::after { right:0; transform:skewY(-13deg); }
.deck-icon::before,.deck-icon::after { content:''; position:absolute; top:1px; left:5px; width:11px; height:15px; border:1.4px solid currentColor; border-radius:2px; transform:rotate(-18deg); }
.deck-icon::after { left:8px; top:0; transform:rotate(8deg); background:var(--sc-ink); }

.astrolabe {
  position:absolute; pointer-events:none; width:66%; height:108%; right:-6%; top:-4%; opacity:.68;
  background:radial-gradient(ellipse at 53% 50%,rgb(165 145 207 / 21%),transparent 66%),url('/assets/ui/battle-emblem.svg') center / contain no-repeat;
}
.folio {
  --card:min(22cqw,37cqh,352px);
  position:absolute; width:var(--card); aspect-ratio: .68; left:72%; top:48%; transform:translate(-50%,-50%); pointer-events:none;
}
.cover-card {
  position:absolute; inset:0; border-radius:4.2% / 2.8%; padding:4px; isolation:isolate;
  background:var(--sc-foil);
  box-shadow:0 14px 24px #070917a8,0 1px 3px #000a; transform:var(--pose);
}
.cover-card--holy_lancer { --pose:translate(-51%,6%) rotate(-16deg) scale(.89); filter:brightness(.82); }
.cover-card--crimson_knight { --pose:translate(51%,8%) rotate(17deg) scale(.9); filter:brightness(.85); }
.cover-card--valkyrie { --pose:translate(0,-4%) rotate(3deg); }
.card-art { display:block; width:100%; height:100%; object-fit:cover; object-position:center; border-radius:inherit; }
.cover-card--holy_lancer .card-art { object-position:76% center; }
.cover-card--crimson_knight .card-art { object-position:62% center; }
.card-foil { position:absolute; inset:4px; border-radius:inherit; background:linear-gradient(0deg,#090c1d 0%,#0d1025f0 6%,#15172cb8 13%,transparent 32%); }
.card-foil::before { content:''; position:absolute; inset:5px; border-radius:inherit; border:1px solid color-mix(in srgb, var(--sc-paper) 65%, transparent); }
.card-ribbon { position:absolute; top:4px; left:8%; width:12%; aspect-ratio: .68; display:grid; place-items:start center; padding-top:4%;
  clip-path:polygon(0 0,100% 0,100% 100%,50% 81%,0 100%); background:linear-gradient(90deg,var(--sc-brass),var(--sc-panel) 5%,var(--sc-raised) 94%,var(--sc-brass)); }
.card-ribbon img { width:59%; }
.card-name { position:absolute; bottom:6.5%; left:9%; right:9%; display:flex; justify-content:center; align-items:center; gap:11px; color:var(--sc-paper);
  font:700 clamp(15px,1.65cqw,29px)/1.2 var(--display); letter-spacing:.16em; text-shadow:0 2px 6px #130f1c; }
.card-name::before,.card-name::after { content:''; height:1px; flex:1; background:linear-gradient(90deg,transparent,var(--sc-rim)); }
.card-name::after { transform:rotate(180deg); }
.cover-card:not(.cover-card--valkyrie) .card-name {
  inset:auto auto 10% 5%; writing-mode:vertical-rl; padding:9px 4px; gap:0;
  background:var(--sc-panel); border-block:1px solid var(--sc-brass); font-size:clamp(11px,1.1cqw,18px);
}
.cover-card.cover-card--crimson_knight .card-name { left:auto; right:5%; }
.cover-card:not(.cover-card--valkyrie) .card-name::before,.cover-card:not(.cover-card--valkyrie) .card-name::after { display:none; }
@media (prefers-reduced-motion:no-preference) {
  .folio--arriving { animation:deal-in .75s cubic-bezier(.2,.75,.23,1) both; }
  @keyframes deal-in { from { opacity:0; translate:0 12px; } to { opacity:1; translate:0 0; } }
}
.table-edge { gap:clamp(18px,2cqw,36px); min-width:0; padding-top:13px; border-top:1px solid var(--line); }
.invite { display:flex; align-items:center; gap:12px; border-left:1px solid var(--line); padding-left:clamp(18px,2cqw,36px); }
.invite input { width:7.2em; border-bottom:1px solid var(--sc-line); text-transform:uppercase; letter-spacing:.12em; }
.invite input::placeholder { font-size:14px; letter-spacing:.025em; }
.join { font-size:15px; gap:6px; padding-inline:7px; }
.edge-rule { max-width:45px; margin-left:auto; }
.feedback { position:absolute; bottom:calc(clamp(20px,4.4cqh,48px) + 65px); left:clamp(22px,5.4cqw,96px); z-index:3; }
.feedback p { margin:0; border:1px solid var(--sc-line); border-left:3px solid var(--sc-gold); background:var(--sc-surface); box-shadow:var(--sc-frame-shadow); color:var(--pale); padding:7px 12px; font-size:14px; }
.feedback [role="alert"] { border-left-color:var(--sc-red); color:var(--sc-paper); }

@container stage (max-width:900px) {
  .title-menu { margin-left:0; }
  .play-menu { gap:14px; }
  .folio { left:74%; }
}
@container stage (max-height:520px) {
  .title-screen { padding:8px max(20px,var(--safe-right)) max(8px,var(--safe-bottom)) max(20px,var(--safe-left)); }
  .mast-star { width:27px; height:27px; }
  .signature { padding:0 9px; }
  .signature input { height:32px; }
  .title-menu { margin:0 0 0 2%; }
  h1 { font-size:clamp(42px,7cqw,65px); margin:4px 0 6px; }
  .imprint { font-size:11px; }
  .format { font-size:14px; }
  .play-menu { margin-top:18px; }
  .play { height:46px; width:155px; padding-inline:12px; gap:5px; }
  .play img { width:23px; height:23px; }
  .learn,.host { font-size:15px; }
  .folio { --card:min(21cqw,38cqh); }
  .table-edge { padding-top:4px; }
  .feedback { bottom:53px; left:20px; }
}
@container stage (max-width:680px) and (orientation:landscape) {
  .play-menu { gap:10px; }
  .learn { gap:5px; padding-inline:8px; }
  .folio { left:78%; --card:min(18cqw,32cqh); }
  .title-menu { margin-left:0; }
}
@container stage (orientation:portrait) {
  .title-screen { min-height:max(100%,600px); padding:18px; }
  .cover { align-items:flex-end; justify-content:center; padding-bottom:22px; }
  .folio { top:30%; left:50%; --card:min(31cqw,24cqh); }
  .title-menu { margin:0; text-align:center; }
  .imprint,.format,.play-menu { justify-content:center; }
  .imprint span,.edge-rule { display:none; }
  .astrolabe { width:100%; height:65%; inset:0; }
  .play-menu { margin-top:16px; }
  h1 { font-size:clamp(44px,10cqw,70px); }
  .table-edge,.invite { gap:9px; }
  .invite { padding-left:9px; }
  .invite label { position:absolute; clip-path:inset(50%); }
  .feedback { bottom:73px; }
}
</style>
