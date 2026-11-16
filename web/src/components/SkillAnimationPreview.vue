<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { TABLETOP_MS, tabletopTiming, tabletopFrame } from '../constants/battlePacing'
import { castPhase, PLAY_BEATS } from '../constants/tabletopChoreography'
import { PRESENTATION_SPEEDS, usePresentationSettingsStore } from '../stores/presentationSettings.store'
import { characterArtSrc } from '../constants/characterArt'
import type { TabletopPublicCard } from '../constants/tabletopPublicCards'
import { cardArtSrc } from '../constants/cardArt'
import { portraitPalette } from '../constants/portraitPalette'
import { tabletopTargetMode } from '../constants/tabletopTargets'
import { SKILL_ANIMATION_MAP } from '../constants/skillAnimationMap'
import { MARK_GLYPHS } from './marks/markGlyphs'
import TabletopPlayFx from './TabletopPlayFx.vue'

// This component is loaded only on the development preview URL. Read the registry
// export so titles, rules and roles stay aligned even when skill IDs lack a role prefix.
import registrySource from '../../../docs/battle-presentation-coverage.json?raw'
import sampleSource from '../../../docs/design/battle-presentation/skill-engine-samples.json?raw'

interface EngineExample { actor: string; targets: string[]; lineup: string[]; kind: string }
const sampleBook = JSON.parse(sampleSource) as { skills: Record<string, EngineExample>; other_public_results?: Record<string, EngineExample> }
const examples = { ...sampleBook.other_public_results, ...sampleBook.skills }
interface Skill {
  role_id: string
  role_name: string
  skill_id: string
  name: string
  definition: { description: string; target_type: number; max_targets: number }
}
interface Role { role_id: string; role_name: string; skill_ids: string[] }
const registry = JSON.parse(registrySource) as { roles: Role[]; skills: Skill[] }
const byId = new Map(registry.skills.map(skill => [skill.skill_id, skill]))
const roles = registry.roles.slice().sort((a, b) => a.role_name.localeCompare(b.role_name, 'zh-CN'))
const roleById = new Map(roles.map(role => [role.role_id, role]))
const chooseFromURL = () => {
  const id = new URL(location.href).searchParams.get('skill-preview') || ''
  return byId.get(id) || byId.get('plague_death_touch')!
}
const skill = ref(chooseFromURL())
type WeaponMove = 'attack' | 'counter'
const selectedMove = new URL(location.href).searchParams.get('move')
const weaponMove = ref<WeaponMove | undefined>(selectedMove === 'attack' || selectedMove === 'counter' ? selectedMove : undefined)
const techniques = [
  { id: 'attack', name: '普通攻击' }, { id: 'counter', name: '应战' },
] as const
const weaponName = computed(() => techniques.find(move => move.id === weaponMove.value)?.name)
// Blood-fate 火焰斩 and illusion-fate 魔弹 are distinct prints from rules.InitDeck.
const printedCard = { id: 'preview-fire', name: '火焰斩', type: 'Attack', element: 'Fire', damage: 2, faction: '血',
  exclusive_skill1: '血腥咆哮', exclusive_skill2: '血之悲鸣', description: '基础攻击，持有者可使用独有技' } as const
const shadowCard = { id: 'preview-shadow', name: '魔弹', type: 'Magic', element: 'Water', damage: 2, faction: '幻', description: '造成2点法术伤害' } as const
const previewPrints = computed<TabletopPublicCard[] | undefined>(() => {
  if (weaponMove.value) return [{ key: printedCard.id, card: printedCard, reason: 'played' }]
  if (skill.value.skill_id === 'ms_shadow_reject') return [{ key: shadowCard.id, card: shadowCard, reason: 'trigger', effectiveType: 'Attack' }]
})
const profile = computed(() => SKILL_ANIMATION_MAP[skill.value.skill_id]!)
const currentRole = computed(() => roles.find(role => role.role_id === skill.value.role_id)!)
const opponent = computed(() => roles.find(role => role.role_id === (skill.value.role_id === 'archer' ? 'berserker' : 'archer'))!)
const ruleOnly = computed(() => !weaponMove.value && !!profile.value.ruleOnly)
const skills = computed(() => currentRole.value.skill_ids.map(id => byId.get(id)!))
const portrait = computed(() => characterArtSrc(skill.value.role_id))
const colors = computed(() => portraitPalette(skill.value.role_id))
const settings = usePresentationSettingsStore()
const timing = computed(() => tabletopTiming({
  kind: weaponMove.value || 'skill', targetMode: targetMode.value, effects: profile.value.effects, targetIds: recipientIds.value, publicCards: previewPrints.value,
}, weaponMove.value ? TABLETOP_MS.attack : TABLETOP_MS.active, settings.effectiveReducedMotion))
const stage = ref<HTMLElement>()
const casterSeat = ref<HTMLElement>()
const size = ref({ width: 0, height: 0 })
const from = ref({ x: 0, y: 0 })
const targets = ref<{ x: number; y: number }[]>([])
const to = computed(() => targets.value[0] || from.value)
const focus = computed(() => ({ x: size.value.width * .50, y: size.value.height * .44 }))

// Use the public declaration's seats when recorded. For automatic area effects,
// the declaration can precede its recipients; show a resolved example of its rule.
const recipientIds = computed<string[]>(() => {
  const { role_id: source, skill_id: id, definition } = skill.value
  if (weaponMove.value || id === 'ms_shadow_reject') return [opponent.value.role_id]
  if (ruleOnly.value || profile.value.castAnchor === 'caster') return [source]
  const record = examples[id]
  const sample = record && ['skill_activated','skill_declared'].includes(record.kind) ? record : undefined
  const lineup = sample?.lineup || [...new Set([source, 'saintess', 'sealer', 'archer', 'angel', 'berserker', 'hero'])].slice(0, 6)
  const camp = (index: number) => index < 3
  const actor = lineup.indexOf(source)
  const others = lineup.filter(role => role !== source)
  const allies = lineup.filter((role, i) => role !== source && camp(i) === camp(actor))
  const enemies = lineup.filter((_, i) => camp(i) !== camp(actor))
  if (['holy_lancer_radiance', 'hb_radiant_cannon', 'ml_fullness'].includes(id)) return lineup
  if (id === 'plague_outbreak' || id === 'plague_toxic_nova') return others
  if (id === 'mb_thunder_scatter') return enemies
  const declared = sample?.targets.map(seat => lineup[Number(seat.slice(1)) - 1]).filter((role): role is string => !!role)
  if (declared?.length) return [...new Set(declared)]
  if (definition.target_type === 1 || tabletopTargetMode(source, [], id) === 'self') return [source]
  if (sample || !definition.max_targets) return []
  // Illustrate legal choices for generic enemy/ally/any targeting. A special
  // target without a recorded choice remains at the source until confirmed.
  const candidates = definition.target_type === 2 ? enemies : [3, 4].includes(definition.target_type) ? allies :
    definition.target_type === 5 ? others : []
  return candidates.slice(0, Math.min(3, definition.max_targets))
})
const targetMode = computed(() => tabletopTargetMode(skill.value.role_id, recipientIds.value, weaponMove.value ? undefined : skill.value.skill_id))
const externalRoles = computed(() => recipientIds.value.filter(id => id !== skill.value.role_id)
  .map(id => roleById.get(id)).filter((role): role is Role => !!role))
const singleTarget = computed(() => targetMode.value === 'single' ? externalRoles.value[0] : undefined)
const showTarget = computed(() => externalRoles.value.length > 0)
function groupSlot(index: number) {
  if (targetMode.value !== 'group') return
  const rightCount = Math.min(3, externalRoles.value.length)
  const top = index < rightCount ? (index + 1) * 100 / (rightCount + 1) - 4 : index === 3 ? 17 : 77
  return { left: index < rightCount ? '81%' : '20%', top: top + '%' }
}
function measureSeats() {
  const board = stage.value
  const actor = casterSeat.value
  if (!board || !actor) return
  const b = board.getBoundingClientRect()
  const center = (seat: HTMLElement) => {
    const r = seat.getBoundingClientRect()
    return { x: r.left - b.left - board.clientLeft + r.width/2, y: r.top - b.top - board.clientTop + r.height/2 }
  }
  size.value = { width: board.clientWidth, height: board.clientHeight }
  from.value = center(actor)
  const anchors = new Map(Array.from(board.querySelectorAll<HTMLElement>('[data-player-anchor]'),
    seat => [seat.dataset.playerAnchor, center(seat)] as const))
  targets.value = recipientIds.value.flatMap(id => anchors.get(id) || [])
}
const playheadMs = ref(0)
const pose = computed(() => tabletopFrame(timing.value, playheadMs.value))
const progress = computed(() => pose.value.progress)
const playing = ref(false)
const phaseLabel = computed(() => {
  if (progress.value === 1) return '播完'
  if (pose.value.hold === 'read') return '读牌'
  if (pose.value.hold === 'effect') return '效果停留'
  if (weaponMove.value && skill.value.role_id === 'berserker' && !settings.effectiveReducedMotion) {
    const p = progress.value
    return p < .25 ? '亮牌' : p < .51 ? '举刃' : p < PLAY_BEATS.slash.release ? '挥斩' : p < PLAY_BEATS.slash.arrival ? '刀光飞行' : '落点'
  }
  const beats = settings.effectiveReducedMotion ? PLAY_BEATS.reduced : weaponMove.value ? PLAY_BEATS.attack : PLAY_BEATS.cast
  const phase = castPhase(progress.value, beats, showTarget.value)
  return { reveal: '亮牌', charge: '蓄势', aim: '目标亮起', release: '出手', arrival: showTarget.value ? '落点' : '展开' }[phase]
})
let raf = 0
let previousTime = 0

let resize: ResizeObserver | undefined

function stop() {
  playing.value = false
  cancelAnimationFrame(raf)
}
function frame(now: number) {
  if (!playing.value) return
  if (previousTime) playheadMs.value += (now - previousTime) * settings.speed
  previousTime = now
  // Keep a quiet gap between loops long enough to see the bare table.
  playheadMs.value %= timing.value.durationMs + 800
  raf = requestAnimationFrame(frame)
}
function play(restart = false) {
  stop()
  if (restart || progress.value >= 1) playheadMs.value = 0
  previousTime = 0
  if (ruleOnly.value) return
  playing.value = true
  raf = requestAnimationFrame(frame)
}
function select(id: string, move?: WeaponMove) {
  const chosen = byId.get(id)
  if (!chosen) return
  skill.value = chosen
  weaponMove.value = move
  const url = new URL(location.href)
  url.searchParams.set('skill-preview', id)
  if (move) url.searchParams.set('move', move)
  else url.searchParams.delete('move')
  history.replaceState(null, '', url)
  play(true)
}
function selectRole(event: Event) {
  const role = roles.find(item => item.role_id === (event.target as HTMLSelectElement).value)
  if (role?.skill_ids[0]) select(role.skill_ids[0], weaponMove.value)
}
function scrub(event: Event) {
  stop()
  // Scrub the same clock used by live play.
  const p = Number((event.target as HTMLInputElement).value) / 100
  const t = timing.value
  playheadMs.value = p * t.durationMs
}
watch([weaponMove, recipientIds, ruleOnly], measureSeats, {flush:'post'})
onMounted(() => {
  measureSeats()
  if (stage.value) {
    resize = new ResizeObserver(measureSeats)
    resize.observe(stage.value)
  }
  play()
})
onBeforeUnmount(() => { stop(); resize?.disconnect() })
</script>

<template>
  <main class="gallery" :style="{ '--portrait-accent': colors.accent, '--portrait-shadow': colors.shadow, '--portrait-light': colors.light }">
    <div class="folio">
      <header class="masthead">
        <div><span class="series">星杯传说</span><h1>技能演出预览</h1></div>
        <a href="/">返回大厅 <span aria-hidden="true">↗</span></a>
      </header>
      <div class="layout">
        <aside class="index">
          <label for="preview-role">角色</label>
          <select id="preview-role" :value="skill.role_id" @change="selectRole">
            <option v-for="role in roles" :key="role.role_id" :value="role.role_id">{{ role.role_name }}</option>
          </select>
          <nav aria-label="角色技能">
            <button v-for="move in techniques" :key="move.id" :aria-pressed="weaponMove === move.id"
              :data-preview-move="move.id" @click="select(skill.skill_id, move.id)">
              <svg viewBox="0 0 24 24" aria-hidden="true"><path :d="MARK_GLYPHS.sword"/></svg>
              <span>{{ move.name }}</span>
            </button>
            <button v-for="item in skills" :key="item.skill_id" :aria-pressed="!weaponMove && item.skill_id === skill.skill_id"
              :data-preview-skill="item.skill_id" :title="item.definition.description" @click="select(item.skill_id)">
              <svg viewBox="0 0 24 24" aria-hidden="true"><path :d="MARK_GLYPHS[SKILL_ANIMATION_MAP[item.skill_id]!.glyph]" fill-rule="evenodd"/></svg>
              <span>{{ item.name }}</span>
              <small>{{ SKILL_ANIMATION_MAP[item.skill_id]!.ruleOnly ? '常驻' : SKILL_ANIMATION_MAP[item.skill_id]!.opening === 'trigger' ? '触发' : '主动' }}</small>
            </button>
          </nav>
        </aside>
        <article>
          <div class="paper">
            <p class="role-caption">{{ skill.role_name }}</p>
            <h2>{{ weaponName || skill.name }}</h2>
            <p class="rule">{{ weaponMove ? (weaponMove === 'counter' ? skill.role_name + '打出火焰斩应战，转攻' + opponent.role_name + '。' : skill.role_name + '打出火焰斩，攻击' + opponent.role_name + '。') : skill.definition.description }}</p>
            <svg class="paper-crest" viewBox="0 0 24 24" aria-hidden="true"><path :d="MARK_GLYPHS[weaponMove ? 'sword' : profile.glyph]" fill-rule="evenodd"/></svg>
          </div>
          <div ref="stage" class="board" :class="{ 'board--counter': weaponMove === 'counter', 'board--group': targetMode === 'group' }" data-testid="preview-board">
            <div ref="casterSeat" class="seat" :class="{ 'seat--rule': ruleOnly }" :data-player-anchor="skill.role_id">
              <img :src="portrait" :alt="skill.role_name" draggable="false">
              <span>{{ skill.role_name }}{{ weaponMove === 'counter' ? ' · 应战者' : weaponMove ? ' · 攻击者' : '' }}</span>
            </div>
            <div v-for="(target, i) in externalRoles" :key="target.role_id" class="landing" :style="groupSlot(i)" :data-player-anchor="target.role_id">
              <img :src="characterArtSrc(target.role_id)" :alt="target.role_name" draggable="false">
              <span>{{ target.role_name }} · {{ weaponMove === 'counter' ? '应战目标' : '目标' }}</span>
            </div>
            <div v-if="ruleOnly" class="standing" data-testid="continuous-skill">
              <svg viewBox="0 0 24 24" aria-hidden="true"><path :d="MARK_GLYPHS[profile.glyph]" fill-rule="evenodd"/></svg>
              <span>持续生效</span>
            </div>
            <TabletopPlayFx v-else-if="size.width" :kind="weaponMove || 'skill'" :skill-id="weaponMove ? undefined : skill.skill_id" :data-skill-id="weaponMove ? undefined : skill.skill_id"
              :label="weaponMove ? printedCard.name : skill.name" :source-role="skill.role_id" :source-name="skill.role_name"
              :data-source="skill.role_id" :data-target="singleTarget?.role_id" :source-portrait-url="portrait"
              :target-mode="targetMode" :target-role="singleTarget?.role_id" :target-name="singleTarget?.role_name"
              :target-portrait-url="singleTarget && characterArtSrc(singleTarget.role_id)" :target-palette="singleTarget && portraitPalette(singleTarget.role_id)"
              :effects="weaponMove ? undefined : profile.effects" :element="weaponMove ? printedCard.element : profile.element" :card-image-url="weaponMove ? cardArtSrc(printedCard) : portrait" :portrait-palette="colors"
              :from="from" :focus="focus" :to="to" :targets="targets" :public-cards="previewPrints"
              :progress="progress" :hold="pose.hold" :public-card-index="pose.cardIndex" :reduced-motion="settings.effectiveReducedMotion" />
          </div>
          <div v-if="!ruleOnly" class="controls">
            <button class="play" @click="playing ? stop() : play()">{{ playing ? '暂停' : progress >= 1 ? '重播' : '继续' }}</button>
            <input type="range" min="0" max="100" step="1" :value="progress * 100" aria-label="演出进度" :aria-valuetext="phaseLabel" @input="scrub">
            <span class="beat" data-testid="preview-phase">{{ phaseLabel }}</span>
            <div class="tempo" aria-label="演出倍速">
              <button v-for="speed in PRESENTATION_SPEEDS" :key="speed" :aria-pressed="settings.speed === speed" @click="settings.setSpeed(speed)">{{ speed }}×</button>
            </div>
            <label class="motion"><input type="checkbox" :checked="settings.effectiveReducedMotion"
              @change="settings.setReducedMotion(($event.target as HTMLInputElement).checked)">减弱动态</label>
          </div>
          <p class="caption">{{ ruleOnly ? '此规则随角色持续生效。' : '可暂停或拖动进度逐帧查看。' }}预览使用示例牌桌。实战中的目标、支付和结算由引擎决定。</p>
        </article>
      </div>
    </div>
  </main>
</template>

<style scoped>
.gallery {
  height: 100%; overflow: auto; color: #e9edf6;
  background: radial-gradient(ellipse at 55% -20%,color-mix(in srgb,var(--portrait-shadow) 65%,#405574),transparent 65%), #141a29;
  --mist: #c6d1e2;
  --line: #556379;
}
.folio { width: min(1120px, 100%); margin: auto; padding: clamp(18px,4vw,55px); box-sizing: border-box; }
.masthead { display: flex; justify-content: space-between; align-items: center; margin-bottom: 24px; padding-bottom: 18px; border-bottom: 1px solid var(--line); }
.series, .index label, .role-caption { font-size: 12px; letter-spacing: .15em; }
.series { color: var(--portrait-accent); }
h1, h2 { font-family: var(--font-ui-title); line-height: 1.22; margin: 3px 0 0; letter-spacing: .06em; }
h1 { font-size: clamp(25px,3vw,35px); }
h2 { font-size: clamp(25px,3vw,34px); }
a { color: var(--mist); font-size: 14px; text-decoration: underline; text-underline-offset: 4px; }
.layout { display: grid; grid-template-columns: 195px minmax(0,1fr); align-items: start; gap: clamp(20px,3vw,42px); }
.index label { display: block; color: var(--mist); margin-bottom: 7px; }
select { width: 100%; border: 1px solid var(--line); border-radius: 4px; padding: 9px; background: #222d40; color: #eff4fd; font-size: 17px; }
nav { margin: 14px 0; display: grid; gap: 3px; }
nav button { width: 100%; display: flex; align-items: center; gap: 9px; padding: 9px; border: 1px solid transparent; border-bottom-color: #344056; text-align: left; color: #cad3e2; }
nav svg { width: 19px; height: 19px; fill: currentColor; flex-shrink: 0; }
nav small { margin-left: auto; color: #b5c2d5; font-size: 11px; letter-spacing: .05em; }
nav button:hover, nav button[aria-pressed="true"] { background: linear-gradient(95deg,color-mix(in srgb,var(--portrait-shadow) 72%,#40475e),#20293a); color: var(--portrait-light); border-color: color-mix(in srgb,var(--portrait-accent) 65%,#435169); border-radius: 3px; }
nav button[aria-pressed="true"] svg { fill: var(--portrait-accent); }
button, select, input { cursor: pointer; }
button:focus-visible, a:focus-visible, select:focus-visible, input:focus-visible { outline: 2px solid var(--portrait-light); outline-offset: 3px; }
.paper { position: relative; isolation: isolate; overflow: hidden; color: #232839; background: linear-gradient(110deg,#f4f4ee 35%,var(--portrait-light)); padding: 16px clamp(15px,3vw,30px); border-radius: 8px 8px 0 0; border-left: 3px solid var(--portrait-accent); }
.paper-crest { position:absolute; right: .7em; top:50%; transform:translateY(-50%) rotate(-12deg); width: 105px; height: 105px; fill:var(--portrait-shadow); opacity:.065; z-index:-1; pointer-events:none; }
.role-caption { color: var(--portrait-shadow); margin: 0 0 3px; }
.rule { font-size: 15px; line-height: 1.65; margin: 8px 0 0; }
.board { position: relative; isolation: isolate; height: clamp(245px,38vh,405px); overflow: hidden; background: #172238; border: 1px solid var(--line); border-top: 0; border-radius:0 0 8px 8px; }
.board::before { content: ''; position: absolute; inset: 0; background: var(--battle-painted-arena); }
.seat, .landing { position: absolute; top: 60%; transform: translate(-50%,-50%); width: clamp(48px,7vw,72px); height: clamp(64px,9vw,92px); border: 1px solid var(--portrait-light); border-radius: 4px; box-shadow: 0 0 0 1px #253047, 0 4px 9px #0e1529a3; }
.seat { left: 20%; }
.board--counter .seat { left:81%; top:59%; }
.board--counter .landing { left:20%; top:60%; }
.landing { left: 81%; top: 59%; border-color:#becfe5; }
.seat img, .landing img { width: 100%; height: 100%; object-fit: cover; object-position: 50% 30%; border-radius: 3px; }
.seat span, .landing span { position: absolute; left: 50%; top: calc(100% + 7px); transform: translateX(-50%); white-space: nowrap; color: #fff; text-shadow:0 1px 2px #0d1022; font-size: 12px; border-radius:2px; background:#172037dc; padding:1px 5px; }
.board--group .seat, .board--group .landing { height: clamp(34px, 5.7vh, 55px); width: clamp(30px, 5vh, 48px); }
.board--group .seat { top: 47%; }
.board--group .seat span, .board--group .landing span { top: 100%; }
.seat--rule { left: 40%; top: 50%; }
.beat { min-width: 4em; color: var(--portrait-light); text-align: center; font-size: 13px; }
.standing { position: absolute; left: 60%; top: 50%; transform: translate(-50%,-50%); display: grid; justify-items: center; color: var(--portrait-light); text-shadow:0 1px 2px #151c2a; font-size: 13px; }
.standing svg { width: 40px; height: 40px; fill: var(--portrait-accent); stroke:var(--portrait-shadow); stroke-width:.6; paint-order:stroke; margin-bottom: 8px; }
.controls, .tempo, .motion { display: flex; align-items: center; }
.controls { gap: 12px; padding-top: 14px; flex-wrap: wrap; }
.play, .tempo button { border: 1px solid var(--line); padding: 4px 10px; color: var(--mist); }
.play { background: var(--portrait-light); color: #212a3a; font-weight:600; border-radius:4px; min-width: 62px; }
.controls input[type="range"] { flex: 1 1 80px; min-width: 50px; accent-color: var(--portrait-accent); }
.tempo button { padding: 4px 7px; }
.tempo button + button { border-left-width: 0; }
.tempo button:first-child { border-radius: 4px 0 0 4px; }
.tempo button:last-child { border-radius: 0 4px 4px 0; }
.tempo button[aria-pressed="true"] { background: var(--portrait-shadow); color: var(--portrait-light); box-shadow:inset 0 -2px var(--portrait-accent); }
.motion { gap: 5px; font-size: 13px; color: var(--mist); }
.motion input { accent-color: var(--portrait-accent); }
.caption { color: #b7c4d7; font-size: 13px; line-height: 1.65; margin: 12px 0 0; }
@media (max-width:740px) {
  .folio { padding: 16px; }
  .masthead { margin-bottom: 13px; padding-bottom: 10px; }
  .layout { grid-template-columns: minmax(0,1fr); gap: 10px; }
  .index label { display: inline; margin-right: 8px; }
  select { width: auto; padding: 5px 12px; font-size: 14px; }
  nav { display: flex; overflow-x: auto; margin: 9px 0 0; padding: 2px 0 6px; }
  nav button { width: auto; padding: 4px 8px; white-space: nowrap; }
  nav small { display: none; }
  nav svg { width: 14px; height: 14px; }
  .controls { gap: 8px; }
}
@media (max-height:540px) and (min-width:741px) { .folio { padding: 14px 30px; } .masthead { margin-bottom: 12px; } .board { height: 190px; } }
</style>
