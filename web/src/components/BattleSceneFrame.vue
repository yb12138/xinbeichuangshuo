<script setup lang="ts">
import FormPortraitGlow from './FormPortraitGlow.vue'
import { computed } from 'vue'
import { useScenePerson } from '../composables/useScenePerson'
import type { BattleScene } from '../stores/battleScenes'
import { useBattleRecordStore } from '../stores/battleRecord.store'

import BattleMarkIcon from './marks/BattleMarkIcon.vue'

const props = defineProps<{ scene: BattleScene; latest?: boolean; live?: boolean; reduced?: boolean; reverse?: boolean; previousTurn?: number }>()
const emit = defineEmits<{ reviewTurn: [turn: number] }>()
const getPerson = useScenePerson()
const person = (id: string) => getPerson(id, props.scene.forms)
const actors = computed(() => [props.scene.actor, ...props.scene.targets].filter(Boolean).map(person))
const record = useBattleRecordStore()
const relatedTurn = computed(() => record.relatedFieldTurn(props.scene))
const reviewTurn = computed(() => relatedTurn.value ?? props.previousTurn)
const target = computed(() => props.scene.fieldTarget)
const visibleDetails = computed(() => props.scene.details.filter((text) => !props.scene.summary?.includes(text) && !(props.live && text === props.scene.fieldReaction)))
const readings = computed(() =>
  props.scene.cards.map((entry) => ({
    key: entry.key,
    rowId: props.scene.order,
    entry,
    actor: person(entry.actorId || props.scene.actor).name,
    targets: props.scene.targets.map((id) => person(id).name),
    action: props.scene.title,
    skillDescription: props.scene.description,
    outcome: [props.scene.result, ...props.scene.details].filter(Boolean).join(' · '),
  })),
)
</script>

<template>
  <article
    class="scene-frame"
    :class="{ 'scene-frame--reverse': record.actorOnRight.get(scene.id) ?? reverse, 'scene-frame--live': live, 'scene-frame--field': target }"
    :data-scene-id="scene.id"
    :aria-label="[scene.title, scene.result].filter(Boolean).join(' · ')"
  >
    <div class="scene-cast">
      <figure
        :data-scene-actor="p.id"
        v-for="(p, i) in actors"
        :key="p.id"
        class="scene-person"
        :class="{ 'scene-person--first': i === 0, 'field-impact': live && target === p.id && (scene.fieldDamage ?? 0) > 0 }"
        :data-scene-person="p.id"
        :data-stage-portrait="live ? p.id : undefined"
        :data-camp="p.camp" :style="{ '--form-accent': p.accent }"
      >
        <FormPortraitGlow :accent="p.accent" />
        <img v-if="p.portrait" :src="p.portrait" alt="" draggable="false" />
        <BattleMarkIcon v-if="target === p.id && scene.status && (live || !scene.fieldRemoved)" class="field-mark"
          :class="{ 'field-mark--removed': scene.fieldRemoved && live }" kind="status" :mark-key="scene.status" />
        <span v-if="live && target === p.id && scene.fieldReaction" class="field-reaction">{{ scene.fieldReaction }}</span>
        <figcaption>{{ p.name }}</figcaption>
      </figure>
      <div class="scene-prints" :data-testid="live ? 'field-public-cards' : undefined">
        <button
          v-for="c in scene.cards"
          :key="c.key"
          type="button"
          class="scene-print"
          :data-print="c.key"
          :data-public-card-key="live ? c.key : undefined"
          :aria-label="'查看' + c.card.name + '的公开牌面'"
          @click.stop="record.inspect(readings, c.key, $event.currentTarget as HTMLElement)"
        >
          <img v-if="c.imageUrl" :src="c.imageUrl" alt="" draggable="false" /><span>{{ c.card.name }}</span>
        </button>
        <div
          v-for="(b, i) in (live && !reduced ? [] : scene.backs)"
          :key="i"
          class="scene-backs"
          :aria-label="b.zone + ' ' + b.count + ' 张'"
        >
          <div><i v-for="n in Math.min(5, b.count)" :key="n" /></div>
          <span>{{ b.zone }} ×{{ b.count }}</span>
        </div>
        <BattleMarkIcon v-if="scene.status && !target" class="scene-status" kind="status" :mark-key="scene.status" />
      </div>
    </div>
    <div class="scene-caption">
      <span v-if="latest" class="scene-turn">{{
        scene.turn ? (latest ? '最近一幕 · ' : '') + '第 ' + scene.turn + ' 回合' : '对局开场'
      }}</span>
      <strong>{{ scene.title }}</strong
      ><span v-if="scene.result" class="scene-result">{{ scene.result }}</span>
      <span v-if="scene.summary" class="scene-summary">{{ scene.summary }}</span>
      <span v-if="visibleDetails.length" class="scene-details"><span v-for="d in visibleDetails" :key="d" class="scene-detail">{{ d }}</span></span>
      <span v-if="live && !scene.summary" class="scene-pending">{{ scene.status === 'Poison' ? '中毒触发 · 基础法术伤害 1' : '等待结算' }}</span>
      <button
        v-if="!live && reviewTurn !== undefined"
        class="scene-review"
        type="button"
        @click="emit('reviewTurn', reviewTurn)"
      >
        {{ '查看第 ' + reviewTurn + ' 回合' + (relatedTurn == null ? '' : scene.placedCardId ? '的触发' : '的放置') }}
      </button>
    </div>
  </article>
</template>

<style scoped>
.scene-frame {
  display: grid;
  justify-content: center;
  justify-items: center;
  gap: 4px;
  isolation: isolate;
  color: var(--sc-paper);
}
.scene-cast,
.scene-prints {
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 6px;
}
.scene-cast {
  max-width: 100%;
}
.scene-person,
.scene-print {
  margin: 0;
  position: relative;
  overflow: hidden;
  border: 1px solid var(--sc-brass);
  border-radius: 5px;
  background: var(--sc-panel);
  box-shadow: 0 2px 7px #070b11a1;
}
.scene-person {
  width: 90px;
  height: 103px;
  order: 3;
}
.scene-person--first {
  order: 1;
}
.scene-frame--reverse .scene-prints {
  flex-direction: row-reverse;
}
.scene-frame--reverse .scene-person {
  order: 1;
}
.scene-frame--reverse .scene-person--first {
  order: 3;
}
.scene-person[data-camp='Blue'] {
  border-color: var(--sc-blue);
}
.scene-person[data-camp='Red'] {
  border-color: var(--sc-red);
}
.scene-person img,
.scene-print img {
  display: block;
  width: 100%;
  height: 100%;
  object-fit: cover;
  object-position: 50% 28%;
}
.scene-person figcaption,
.scene-print span {
  position: absolute;
  inset: auto 0 0;
  text-align: center;
  padding: 8px 1px 2px;
  background: linear-gradient(transparent, var(--sc-ink) 58%);
  font-size: 12px;
  font-family: var(--sc-font-title);
  font-weight: 700;
  line-height: 1.25;
  color: var(--sc-paper);
}
.scene-person figcaption { color: var(--portrait-name-color, var(--sc-paper)); }
.scene-prints {
  order: 2;
  flex-wrap: wrap;
  max-width: min(330px, 35vw);
  gap: 4px;
}
.scene-print {
  pointer-events: auto;
  cursor: pointer;
  width: 59px;
  height: 80px;
  padding: 0;
}
.scene-print:focus-visible {
  outline: 2px solid var(--sc-focus);
}
.scene-backs {
  position: relative;
  display: grid;
  justify-items: center;
  gap: 1px;
  font-size: 11px;
}
.scene-backs div {
  display: flex;
  padding: 0 7px;
}
.scene-backs i {
  width: 28px;
  height: 40px;
  margin: 0 -6px;
  border: 1px solid var(--sc-brass);
  border-radius: 3px;
  background: var(--sc-ink) url('/assets/card-back.webp') center/cover;
}
.scene-prints .scene-status {
  width: 24px;
  height: 24px;
  flex: none;
}
.scene-caption {
  display: flex;
  align-items: baseline;
  justify-content: center;
  flex-wrap: wrap;
  gap: 4px 8px;
  padding: 3px 12px;
  border-radius: 3px;
  background: var(--sc-surface);
  border-block: 1px solid var(--sc-line);
  line-height: 1.25;
  font-size: 12px;
  text-align: center;
}
.scene-turn {
  color: var(--sc-muted);
  font-size: 11px;
}
.scene-result {
  color: var(--sc-gold);
  font-weight: 700;
}
.scene-summary {
  flex-basis: 100%;
  font-size: 14px;
  color: var(--sc-paper);
}
.scene-review {
  pointer-events: auto;
  color: var(--sc-gold);
  text-decoration: underline;
  text-underline-offset: 3px;
  cursor: pointer;
  padding: 3px 6px;
}
.scene-detail {
  color: var(--sc-muted);
}
.scene-details { display: flex; flex-wrap: wrap; gap: 4px 0; justify-content: center; }
.scene-detail + .scene-detail { border-inline-start: 1px solid var(--sc-line); margin-left: 8px; padding-left: 8px; }
.field-mark { position: absolute; width: 25px; height: 25px; right: 5px; top: 5px; }
.scene-frame--field .scene-backs { order: -1; }
.scene-pending { color: var(--sc-muted); }
.scene-frame--live { animation: field-enter .24s ease-out both; }
.scene-frame--live .scene-person { width: 136px; height: 170px; }
.scene-frame--live .scene-print { width: 78px; height: 108px; }
.scene-frame--live .field-mark { width: 32px; height: 32px; filter: drop-shadow(0 0 6px #ea5c83); }
.scene-frame--live .field-mark--removed { animation: field-fade .5s ease-out forwards; }
.field-reaction { position: absolute; inset: auto 0 20px; padding: 4px 1px; background: var(--sc-panel); color: var(--sc-gold); font-size: 13px; font-weight: 700; text-align: center; }
.field-impact { animation: field-impact .4s ease-out; }
@keyframes field-enter { from { opacity: 0; transform: translateY(8px); } to { opacity: 1; transform: none; } }
@keyframes field-fade { from { opacity: 1; } to { opacity: 0; } }
@keyframes field-impact { 35% { filter: brightness(1.38); } }
 :global(.stage-overlay--reduced) .field-mark--removed { opacity: 0; }
:global(.stage-overlay--reduced) .scene-frame--live, :global(.stage-overlay--reduced) .field-impact { animation: none; }
</style>
