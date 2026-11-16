<script setup lang="ts">
import FormPortraitGlow from './FormPortraitGlow.vue'
import { computed, ref, watch } from 'vue'
import { useScenePerson } from '../composables/useScenePerson'
import { useBattleRecordStore } from '../stores/battleRecord.store'
import type { BattleScene } from '../stores/battleScenes'

const props = defineProps<{ scenes: BattleScene[]; shelf?: boolean; continuingActor?: string }>()
const person = useScenePerson()
const record = useBattleRecordStore()
const rail = ref<HTMLElement>()
const first = computed(() => props.scenes[0]!)
const last = computed(() => props.scenes[props.scenes.length - 1]!)
const people = computed(() => {
  const steps = []
  for (const [index, scene] of props.scenes.entries()) {
    const prior = props.scenes[index - 1]
    if (!prior || prior.targets[0] !== scene.actor)
      steps.push({
        key: scene.id + ':actor',
        who: person(scene.actor, scene.forms),
        play: scene,
        delegated: !!prior,
      })
    const next = props.scenes[index + 1]
    const pass = next?.actor === scene.targets[0] ? next : undefined
    if (!next && props.continuingActor === scene.targets[0]) continue
    steps.push({
      key: scene.id + ':target',
      who: person(scene.targets[0]!, pass?.forms || scene.forms),
      play: pass,
      delegated: false,
    })
  }
  return steps
})
const readings = computed(() =>
  props.scenes.flatMap((scene) =>
    scene.cards.map((entry) => ({
      key: entry.key,
      rowId: scene.order,
      entry,
      actor: person(entry.actorId || scene.actor, scene.forms).name,
      targets: scene.targets.map((id) => person(id, scene.forms).name),
      action: scene.title,
      outcome: [scene.result, ...scene.details].filter(Boolean).join(' · '),
    })),
  ),
)
function inspect(key: string, e: MouseEvent) {
  record.inspect(readings.value, key, e.currentTarget as HTMLElement)
}
function resultText(scene: BattleScene) {
  if (!scene.result) return '等待响应'
  if (scene.result === '被应战') return '被应战'
  const target = person(scene.targets[0]!, scene.forms).name
  return ['命中', '应战命中'].includes(scene.result) ? target + '被命中' : scene.result
}
const effects = computed(() =>
  props.scenes.flatMap((scene) => {
    const items = scene.details.filter(
      (d) => !scene.details.some((other) => other !== d && other.endsWith(' · ' + d)),
    )
    if (scene.damage != null && !items.some((x) => x.includes('伤害') || x.includes('抵御至')))
      items.unshift(scene.damage + ' 点伤害')
    const draws = scene.backs.filter((b) => b.zone === '手牌')
    if (draws.length && !items.some((x) => /^摸 \d+ 张/.test(x)))
      items.push('摸 ' + draws.reduce((n, d) => n + d.count, 0) + ' 张')
    for (const b of scene.backs) if (b.zone !== '手牌') items.push(b.zone + ' ×' + b.count)
    return items.filter(Boolean).map((text, i) => ({ key: scene.id + ':' + i, text }))
  }),
)
watch(
  () => props.scenes.length,
  () => {
    if (props.shelf && rail.value) rail.value.scrollLeft = rail.value.scrollWidth
  },
  { flush: 'post' },
)
</script>

<template>
  <article
    class="scene-frame strike-path"
    :class="{ 'strike-path--shelf': shelf }"
    :data-scene-id="first.id"
    data-testid="strike-path"
    :aria-label="scenes.length > 1 ? '连续应战' : '攻击'"
  >
    <div class="strike-viewport" ref="rail" tabindex="0" aria-label="攻防经过">
      <div class="strike-rail">
        <template v-for="step in people" :key="step.key">
          <small v-if="step.delegated" class="strike-aid">代应战</small>
          <figure class="strike-person" :data-scene-person="step.who.id" :data-camp="step.who.camp" :style="{ '--form-accent': step.who.accent }">
            <FormPortraitGlow :accent="step.who.accent" />
            <img v-if="step.who.portrait" :src="step.who.portrait" alt="" draggable="false" />
            <figcaption>{{ step.who.name }}</figcaption>
          </figure>
          <div v-if="step.play" class="strike-play" :data-play="step.play.id">
            <span class="strike-verb">{{ step.play.strike === 'counter' ? '应战' : '攻击' }}</span>
            <div v-if="step.play.cards.some((c) => c.actorId !== step.play!.targets[0])" class="strike-prints">
              <button
                v-for="c in step.play.cards.filter((c) => c.actorId !== step.play!.targets[0])"
                :key="c.key"
                class="scene-print"
                :data-print="c.key"
                :aria-label="'查看' + c.card.name + '的公开牌面'"
                @click="inspect(c.key, $event)"
              >
                <img v-if="c.imageUrl" :src="c.imageUrl" alt="" /><span>{{ c.card.name }}</span>
              </button>
            </div>
            <i class="strike-arrow" aria-hidden="true"></i>
          </div>
        </template>
      </div>
    </div>
    <div class="strike-outcome">
      <template v-for="s in scenes" :key="s.id">
        <button
          v-for="c in s.cards.filter((c) => c.actorId === s.targets[0])"
          :key="c.key"
          class="strike-defense"
          :data-print="c.key"
          :aria-label="'查看' + c.card.name + '的公开牌面'"
          @click="inspect(c.key, $event)"
        >
          {{ c.card.name }}
        </button>
      </template>
      <strong :class="{ 'strike-hit': ['命中', '应战命中'].includes(last.result) }">{{
        resultText(last)
      }}</strong>
      <span v-for="item in effects" :key="item.key">{{ item.text }}</span>
    </div>
  </article>
</template>

<style scoped>
.strike-path {
  --face: 78px;
  --print: 46px;
  min-width: 0;
  max-width: 100%;
  color: var(--sc-paper);
}
.strike-viewport {
  overflow-x: auto;
  overscroll-behavior-x: contain;
  scrollbar-width: thin;
  scrollbar-color: var(--sc-brass) transparent;
}
.strike-viewport:focus-visible {
  outline: 1px solid var(--sc-focus);
  outline-offset: -1px;
}
.strike-rail {
  display: flex;
  align-items: center;
  justify-content: center;
  width: max-content;
  min-width: 100%;
  padding: 3px 2px;
  box-sizing: border-box;
}
.strike-person {
  position: relative;
  flex: none;
  width: var(--face);
  aspect-ratio: 4 / 4.9;
  margin: 0;
  overflow: hidden;
  background: var(--sc-panel);
  border: 1px solid var(--sc-brass);
  border-radius: 5px;
}
.strike-person[data-camp='Red'] {
  border-color: var(--sc-red);
}
.strike-person[data-camp='Blue'] {
  border-color: var(--sc-blue);
}
.strike-person img,
.scene-print img {
  width: 100%;
  height: 100%;
  object-fit: cover;
  object-position: 50% 28%;
}
.strike-person figcaption,
.scene-print span {
  position: absolute;
  inset: auto 0 0;
  padding: 9px 0 3px;
  background: linear-gradient(transparent, var(--sc-ink) 58%);
  text-align: center;
  font: 700 13px/1.25 var(--sc-font-title);
}
.strike-person figcaption { color: var(--portrait-name-color, var(--sc-paper)); }

.strike-play {
  position: relative;
  display: grid;
  justify-items: center;
  min-width: 32px;
  padding: 0 8px;
  gap: 2px;
  color: var(--sc-gold);
}
.strike-verb,
.strike-aid {
  font-size: 12px;
}
.strike-prints {
  display: flex;
  gap: 2px;
}
.scene-print {
  position: relative;
  flex: none;
  width: var(--print);
  aspect-ratio: 5 / 6.6;
  border: 1px solid var(--sc-brass);
  border-radius: 4px;
  padding: 0;
  overflow: hidden;
  background: var(--sc-panel);
  color: var(--sc-paper);
  cursor: pointer;
}
.scene-print span {
  padding: 6px 0 2px;
  font-size: 11px;
}
.strike-arrow {
  display: block;
  width: 100%;
  height: 1px;
  background: var(--sc-brass);
  position: relative;
  margin: 3px 0;
}
.strike-arrow::after {
  content: '';
  position: absolute;
  right: 0;
  top: -3px;
  border-width: 3.5px 0 3.5px 5px;
  border-style: solid;
  border-color: transparent transparent transparent var(--sc-brass);
}
.strike-outcome {
  display: flex;
  justify-content: center;
  align-items: center;
  flex-wrap: wrap;
  gap: 4px 10px;
  margin: 5px auto 0;
  width: fit-content;
  padding: 4px 10px;
  background: var(--sc-surface);
  border-block: 1px solid var(--sc-line);
  border-radius: 4px;
  line-height: 1.35;
  font-size: 13px;
}
.strike-outcome strong {
  color: var(--sc-gold);
}
.strike-outcome .strike-hit {
  color: var(--bt-danger);
}
.strike-defense {
  border: 1px solid var(--sc-brass);
  border-radius: 3px;
  padding: 1px 4px;
}
.strike-path--shelf {
  --face: 51px;
  --print: 34px;
  pointer-events: auto;
}
.strike-path--shelf .strike-person figcaption {
  font-size: 11px;
}
.strike-path--shelf .strike-verb {
  font-size: 10px;
}
.strike-path--shelf .strike-play {
  padding-inline: 5px;
}
@media (max-height: 540px), (max-width: 980px) {
  .strike-path:not(.strike-path--shelf) {
    --face: 73px;
    --print: 48px;
  }
}
</style>
