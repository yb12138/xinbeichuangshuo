<script setup lang="ts">
import { computed, useId } from 'vue'
import type { SkillMotion } from '../constants/skillAnimationMap'
import { skillInkAccents, accentStrokes } from '../constants/skillInkAccents'
import { MARK_GLYPHS } from './marks/markGlyphs'

const props = defineProps<{
  motion: SkillMotion
  skillId?: string
  tracedBlade?: boolean
  glyph: string
  element?: string
  progress: number
  reduced: boolean
}>()

// Fractions of local drawing time. The tabletop owns the clock, including seeking.
function ease(value: number, start = 0, end = 1) {
  const p = Math.min(1, Math.max(0, (value - start) / (end - start)))
  return p * p * (3 - 2 * p)
}
const t = computed(() => props.reduced ? 1 : Math.max(0, Math.min(1, props.progress)))
const draw = computed(() => ease(t.value, 0, .82))
const follow = computed(() => ease(t.value, .16, .95))
const settle = computed(() => ease(t.value, .46, .96))
const opening = computed(() => .68 + draw.value * .32)
// The same glyph occurs on other roles' skills. Only a public declaration selects these strokes.
const frenzy = computed(() => props.skillId
  ? props.skillId === 'berserker_frenzy'
  : props.motion === 'pulse' && props.glyph === 'anger')
const rending = computed(() => props.skillId === 'berserker_tear')
const redBlade = computed(() => props.skillId === 'blood_blade')
const roar = computed(() => props.skillId === 'blood_roar')
const counterBlade = computed(() => props.skillId === 'berserker_counter')
const steelBlade = computed(() => props.skillId === 'berserker_attack' || counterBlade.value)
const swing = computed(() => ease(t.value, .12, .68))
const afterSwing = computed(() => ease(t.value, .32, .87))
const rip = computed(() => ease(t.value, .37, .93))

const bladeGuides = {
  tear: 'M-65 29 Q-35 22-5 7 T65-34',
  blade: 'M-67 25 C-22 39 26 10 68-37',
} as const
const bladeGuide = computed(() => rending.value ? bladeGuides.tear : bladeGuides.blade)

// One declaration produces three crests of the same voice. The leading crest moves furthest.
const roarCrests = [
  { delay: 0, distance: 54, height: 1.15 },
  { delay: .14, distance: 29, height: .85 },
  { delay: .29, distance: 9, height: .57 },
]
function voiceFront(crest: typeof roarCrests[number]) {
  const opening = ease(t.value, crest.delay, .64 + crest.delay)
  return `translate(${-25 + crest.distance * opening} 0) scale(${opening} ${crest.height * opening})`
}

// Each broad guide follows the painted silhouette. Two ribbons draw in succession,
// leaving the highlights and the skill insignia to catch up. Geometry stays fixed.
type BrushGuide = readonly [string, string]
const guides: Partial<Record<SkillMotion, BrushGuide>> = {
  cut: ['M-74 21 Q-23 40 15 5 T73-51', 'M-65 32 Q-19 39 25 0 T68-43'],
  shot: ['M-76 1 Q-29-7 5-1 T65 0', 'M-69-13 Q-36-26-13-7 T59 3'],
  storm: ['M-57 22 C-73-23-5-53 34-24', 'M45-30 C77 1 30 51-43 36'],
  ward: ['M1 50 Q-41 18-41-38 Q-12-39 2-51', 'M0 50 Q37 24 37-36 Q14-39 0-50'],
  seal: ['M-20-52 Q-23-11-17 45', 'M4-48 Q17-9 21 42'],
  link: ['M-70 16 C-55-27-28-25-9 1 S39 30 61-15', 'M-64-15 C-47 39-23 16-4 0 S37-36 56 9'],
  fall: ['M47-53 Q19-29-6-1 T-39 39', 'M51-39 Q26-18 5 8 T-29 38'],
  song: ['M-65 23 Q-33-37 3-10 T64-20', 'M-53 26 Q-27-13 1 6 T55-2'],
}
const swordWind: BrushGuide = ['M-72 14 Q-19 60 69-40', 'M-65-3 Q-27 21 4-4 T61-46']
const forkedBolt: BrushGuide = ['M-66-38-21-19 16-12 3-2 70 38', 'M-38 38-20-12 13-8 56-39']
const brushGuide = computed(() => {
  if (rending.value || redBlade.value || roar.value || steelBlade.value) return undefined
  if (props.motion === 'storm' && props.glyph === 'sword-qi') return swordWind
  if (props.motion === 'storm' && props.element === 'Thunder') return forkedBolt
  return guides[props.motion]
})
const sides = [-1, 1] as const
function openAt(x: number, y: number, sx: number, sy: number, rotation = 0) {
  return `translate(${x} ${y}) rotate(${rotation}) scale(${sx} ${sy}) translate(${-x} ${-y})`
}
function risingPlate(index: number, delay = 0) {
  const stagger = .045 * index + delay
  const rise = ease(t.value, stagger, .77 + stagger)
  return openAt(11, 38, .58 + .42 * rise, .48 + .52 * rise, 11 * (1 - rise))
}
function petal(index: number) {
  const unfurl = ease(t.value, index * .055, .68 + index * .055)
  return openAt(0, -9, .24 + .76 * unfurl, unfurl, 20 * (1 - unfurl))
}
function waveStroke(index: number) {
  const ripple = ease(t.value, index * .045, .72 + index * .045)
  return `translate(0 ${(1-ripple)*19}) scale(${ripple})`
}
const glyphPath = computed(() => MARK_GLYPHS[props.glyph])
// The stroke travels on a tilted plane; positive shear lifts its near lip.
const brushPlanes: Record<SkillMotion, [number,number]> = {
  cut: [-13, .69], shot: [4, .78], storm: [-17, .73], ward: [-9, .93],
  seal: [12, .91], link: [8, .78], bloom: [-11, .74], pulse: [0, .82],
  gather: [14, .76], shift: [-17, .74], fall: [7, .89], song: [-6, .76],
}
const surface = computed(() => {
  if (props.tracedBlade) return undefined
  const [angle, thickness] = brushPlanes[props.motion]
  return `skewX(${angle*(1-draw.value*.62)}) scale(1 ${thickness+(1-thickness)*settle.value*.72})`
})
const accent = computed(() => skillInkAccents[props.skillId || ''])
const paintId = useId()
const paint = `url(#${paintId})`
const drawMaskId = `${paintId}-draw`
const furyEdges = [
  'M2 43 Q32 32 36 7 T30-36',
  'M13 37 Q42 25 50 5 T43-51',
] as const
// Keep these small marks with the cut or the throat so the gesture remains legible.
const insignia = computed(() => {
  if (frenzy.value) return { x: 0, y: 20, size: .55 }
  if (rending.value) return { x: -23, y: 21, size: .52 }
  if (redBlade.value) return { x: -34, y: 18, size: .50 }
  if (roar.value) return { x: -24, y: 6, size: .53 }
  return { x: 0, y: 0, size: 1 }
})
const insigniaSize = computed(() => insignia.value.size * (.78 + .22 * settle.value))
</script>

<template>
  <g class="casting-ink" :data-skill-ink="motion" :data-insignia="glyph" :data-accent="accent?.stroke" fill="none" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" :style="{ '--shine-in': follow, '--ink-offset': 1 - follow }">
    <defs>
      <linearGradient :id="paintId" x1="18%" y1="0%" x2="82%" y2="100%">
        <stop class="warm-rim" offset="0"/><stop class="paint-light" offset=".15"/>
        <stop class="paint-color" offset=".32"/><stop class="paint-color" offset=".49"/>
        <stop class="cool-cut" offset=".51"/><stop class="paint-shadow" offset=".72"/>
        <stop class="paint-color" offset=".91"/><stop class="warm-rim" offset="1"/>
      </linearGradient>
      <radialGradient :id="`${paintId}-depth`" cx="37%" cy="26%" r="79%">
        <stop class="warm-rim" offset="0"/><stop class="paint-light" offset=".23"/>
        <stop class="paint-color" offset=".44"/><stop class="cool-cut" offset=".75"/><stop class="paint-shadow" offset="1"/>
      </radialGradient>
      <mask v-if="brushGuide" :id="drawMaskId" maskUnits="userSpaceOnUse" x="-96" y="-85" width="192" height="170">
        <g fill="none" stroke="white" stroke-linecap="butt" stroke-dasharray="1 1">
          <path :d="brushGuide[0]" pathLength="1" stroke-width="35" :stroke-dashoffset="1 - draw" />
          <path :d="brushGuide[1]" pathLength="1" stroke-width="27" :stroke-dashoffset="1 - follow" />
        </g>
        <!-- Glaze the margins after the two main strokes have reached them. -->
        <rect x="-96" y="-85" width="192" height="170" fill="white" :opacity="ease(t,.48,.92)" />
      </mask>
      <template v-if="rending || redBlade || steelBlade">
        <mask v-for="i in 2" :id="`${paintId}-cleave-${i}`" :key="i"
          maskUnits="userSpaceOnUse" x="-92" y="-64" width="184" height="138">
          <path :d="bladeGuide" stroke="white" fill="none" stroke-width="46" stroke-linecap="butt"
            pathLength="1" stroke-dasharray="1 1" :stroke-dashoffset="i === 1 && tracedBlade ? 0 : 1 - (i === 1 ? swing : afterSwing)"/>
        </mask>
      </template>
      <template v-if="frenzy">
        <mask v-for="(edge,i) in furyEdges" :id="`${paintId}-fury-${i}`" :key="edge"
          maskUnits="userSpaceOnUse" x="-6" y="-59" width="79" height="110">
          <path :d="edge" stroke="white" fill="none" stroke-width="28" stroke-linecap="butt"
            pathLength="1" stroke-dasharray="1 1" :stroke-dashoffset="1 - (i === 0 ? draw : follow)" />
          <rect x="-6" y="-59" width="79" height="110" fill="white" :opacity="settle"/>
        </mask>
      </template>
    </defs>
    <g :transform="surface" :mask="brushGuide ? `url(#${drawMaskId})` : undefined">
      <!-- The swordsman's straight, silver-edged blade makes two cuts through a single gust. -->
      <g v-if="motion === 'storm' && glyph === 'sword-qi'" data-brush="wind-blades" :transform="`rotate(${20 - draw * 35})`">
        <path :fill="paint" d="M-62 18C-38 31 18 20 60-28 45 5 10 36-31 35-47 34-58 28-62 18Z"/>
        <path class="shine" d="M-57 25C-28 41 24 15 52-16 28 17-18 44-48 33Z"/>
        <path :fill="paint" d="M-57-4C-31 8-3-2 20-24 6-3-18 14-41 10-48 8-54 3-57-4Z"/>
        <path class="steel" d="M-49 20 54-38 36-20-36 21-53 25Z"/>
        <path class="shade" d="M-53 25 54-38 36-20-36 21Z" opacity=".72"/>
        <path class="shine" d="M-49 20 54-38-41 21Z"/>
        <path class="shine" d="M-28 36C-7 38 14 28 31 14 19 28-6 41-28 36Z"/>
        <g class="leaves" :opacity="follow" :transform="`translate(${8*follow},${-7*follow})`">
          <path d="M30-24Q32-34 44-36 41-25 30-24ZM-49 14Q-53 4-64 2-62 12-49 14ZM33 16Q38 9 47 10 42 17 33 16Z"/>
          <path class="edge" pathLength="1" d="m31-25 8-7m-89 45-8-7"/>
        </g>
      </g>

      <g v-else-if="steelBlade" :data-brush="counterBlade ? 'returning-steel' : 'sweeping-steel'"
        :transform="counterBlade ? 'rotate(-12) scale(.85 .72)' : undefined">
        <g :mask="`url(#${paintId}-cleave-1)`">
          <path class="swing-wash" d="M-61 19C-27 26 17 2 60-33L45-16C8 13-26 29-51 24Z"/>
          <path class="swing-glints" d="M-53 21Q-40 23-28 21M-16 18Q2 12 17 1M31-9Q43-18 54-28"/>
        </g>
        <path class="steel-thread" :opacity="afterSwing" pathLength="1" stroke-dasharray="1 1" :stroke-dashoffset="1 - afterSwing"
          d="M-47 31Q-7 33 29 5"/>
      </g>
      <!-- Tear lengthens the existing cut. The splintering seams start after the edge passes. -->
      <g v-else-if="rending" data-brush="rending-cleft">
        <g :mask="`url(#${paintId}-cleave-1)`">
          <path class="cleft-shadow" d="M-58 31-35 18-25 18-12 4-7 8 14-9 17-6 62-35 35-11 31-11 14 4 8 3-8 17-10 14-31 25-37 24Z"/>
          <path class="cleft-edge" d="m-51 27 27-10 13-12 4 4 21-17 3 2 31-21-33 26-2-3L-8 13l-4-4-13 11Z"/>
        </g>
        <g class="cleft-branches" :opacity="rip" stroke-dasharray="1 1" :stroke-dashoffset="1 - rip">
          <path pathLength="1" d="m-27 19-2-9-10-1-4-7m37 9 1 11-7 7 2 8M17-7l6-11-4-4 6-11"/>
          <path class="cleft-thread" pathLength="1" d="m-25 21-3-11-8-1m29 4 3 8-6 8m28-35 6-13"/>
        </g>
        <g :opacity="rip" :transform="`translate(${rip*3} ${rip*-4})`">
          <path class="cleft-shadow" d="m-40 6-7-6 8 3ZM26-21l2-8 2 4Z"/>
        </g>
      </g>
      <!-- One blade in front, two red impressions progressively thinning behind it. -->
      <g v-else-if="redBlade" data-brush="crimson-afterimage" :transform="tracedBlade ? undefined : `rotate(${8*(1-swing)})`">
        <g :mask="`url(#${paintId}-cleave-2)`" :opacity="afterSwing">
          <path class="fury-under" d="M-63 27C-35 43 12 34 48-4 24 30-21 51-47 40Z"/>
          <path class="blade-echo" d="M-64 21C-31 40 25 17 58-24 41 7 4 40-35 39-51 39-61 30-64 21Z"/>
          <path class="fury-red" d="M-62 29C-42 44 1 33 31 12 14 29-18 42-43 40Z"/>
        </g>
        <g :mask="`url(#${paintId}-cleave-1)`">
          <path class="fury-under" d="M-62 18C-30 28 12 10 63-37L50-14C17 15-17 31-46 28Z"/>
          <path class="blade-echo" d="M-58 19C-21 27 17 5 63-37L45-15C9 14-24 30-47 24Z"/>
          <path class="blade-steel" d="M-59 18C-24 25 20 1 63-37 30-4-12 24-48 22Z"/>
        </g>
      </g>
      <!-- Roar modifies the declared attack. Sound leaves the mouth as open fronts. -->
      <g v-else-if="roar" data-brush="roar-wave">
        <g v-for="crest in roarCrests" :key="crest.delay" :transform="voiceFront(crest)"
          :opacity="ease(t,crest.delay,crest.delay+.22)">
          <path class="fury-under" d="M-11-29Q11-22 19-4l-4 1 6 6Q11 25-11 30 6 16 8 2 8-13-11-29Z"/>
          <path class="blade-echo" d="M-8-27Q7-20 16-5l-4 1 6 7Q10 19-5 26 8 13 11 2 11-11-8-27Z"/>
          <path class="roar-edge" d="M-7-26Q7-16 12-6M12 7Q8 19-4 25"/>
        </g>
        <path class="roar-thread" pathLength="1" stroke-dasharray="1 1" :stroke-dashoffset="1 - afterSwing"
          d="M-17-7Q-1-12 9-19M-15 8Q-3 13 6 20"/>
      </g>
      <g v-else-if="skillId === 'ss_soul_blast'" data-brush="soul-fire" :transform="`scale(${opening})`">
        <path :fill="paint" d="M34 0C26-27 5-31-16-18Q-35-10-60-20Q-44 2-28 3Q-51 13-73 0Q-53 29-20 15Q-30 29-42 30C-8 34 18 22 34 0Z"/>
        <path :fill="`url(#${paintId}-depth)`" d="M28 0C12-22-3-15-21-8Q-13-2-35-1Q-21 8-46 12Q-19 21-5 10Q10 12 28 0Z"/>
        <path class="warm-glint" :opacity="follow" d="M15-8Q7-13-3-9m-40 19q-11 4-20-1"/>
      </g>
      <g v-else-if="motion === 'cut'" :transform="`rotate(${22 - draw * 47})`">
        <path :fill="paint" d="M-63 20C-37 29-4 13 21-10L61-42C42-10 14 15-19 25-40 31-56 28-63 20Z"/>
        <path class="shade" d="M-60 23C-37 33 7 16 41-13 21 8-4 23-27 28-42 31-53 28-60 23Z"/>
        <path class="shine" d="M-56 24C-32 30 3 13 28-7L61-42 38-15C9 10-26 34-56 24Z"/>
        <path class="glint" pathLength="1" d="M-50 34Q-26 38 2 22M0-7 39-34"/>
      </g>

      <g v-else-if="motion === 'shot'" :transform="`translate(${(draw-1)*13},0)`">
        <g v-if="glyph === 'flame' || glyph === 'soul-flame'" data-brush="fireball">
          <path :fill="paint" d="M-61-22C-50-19-44-6-24-9L-37-23C-13-10-8-24 11-21 25-20 40-9 46 0 34 15 21 22 4 19-17 18-29 9-48 16L-37 6C-50 1-56-8-61-22Z"/>
          <path class="shine" d="M-39-11C-22 3-7-7 5-10L1-3Q18-13 34 0 22 12 2 11L12 5C-4 7-20 4-39-11Z"/>
          <path class="edge" pathLength="1" d="M-57 10Q-42 3-33 7M-46-25l9 6"/>
        </g>
        <g v-else data-brush="fletching">
          <path :fill="paint" d="M-63 8Q-42 4-22-6L-43-21Q-21-18-6-8L18-6 13-17 53-1 15 16 20 6-9 5Q-24 13-42 16L-27 6Z"/>
          <path class="shade" d="M-43-21-15-8-6-8ZM-29 9-9 5 17 5 53-1 15 16 20 6-9 5-42 16Z"/>
          <path class="shine" d="M-53 5-4-3 20-3 16-12 50-1 20 1-5 0Z"/>
          <path class="glint" pathLength="1" d="M-51-13l21 5m-11 27 15-6"/>
        </g>
      </g>

      <g v-else-if="motion === 'storm' && element === 'Thunder'" data-brush="lightning" :transform="`rotate(${18 - draw * 15})`">
        <path :fill="paint" d="M-59-34-19-21-25-13 13-10 2-1 59 31 14-3 27-15-12-20-4-28Z"/>
        <path class="shine" d="M-56-32-17-23-21-16 19-13 8-3 55 28-1-2 12-11-27-13-20-21Z"/>
        <path :fill="paint" d="m-19-15-6 16 9-3-17 28 7-18-10 4 12-29Zm33 12 12-17 1 7 23-19-24 29-1-8-5 12Z"/>
        <path class="glint" pathLength="1" d="m-37 27-4 9m82-48 9-8"/>
      </g>
      <g v-else-if="motion === 'storm'" data-brush="vortex" :transform="`rotate(${draw * 28 - 14})`">
        <path :fill="paint" d="M-53 9C-63-16-29-38 8-34 29-31 36-22 36-14 24-31-3-28-19-22-38-14-47-4-45 5-40 18-19 15-6 11-23 25-47 25-53 9Z"/>
        <path :fill="paint" d="M53-8C63 13 35 36-2 37-15 37-30 33-37 26-18 33 12 24 28 12 43 0 47-18 29-22 46-22 51-17 53-8Z"/>
        <path class="shine" d="M-45-7C-37-24-7-36 17-30-8-31-31-19-45-7ZM46 3C38 20 15 33-6 34 15 30 33 18 46 3Z"/>
        <path class="glint" pathLength="1" d="M-55-9q4-11 13-17m84 45-11 10"/>
      </g>

      <g v-else-if="motion === 'ward'" :transform="`scale(${opening})`">
        <path :fill="paint" d="M0-48C9-37 26-32 39-33L34-4C31 18 18 35 0 46-18 36-31 19-34-4l-5-29C-21-33-9-38 0-48Z"/>
        <path class="shade" d="M0-37C10-28 23-25 31-26L27-3C25 13 15 30 0 40Z" opacity=".75"/>
        <path class="shine" d="M0-46C-8-36-21-32-36-31l5 24-1-19C-17-28-5-33 0-39 10-30 22-27 32-27 20-30 8-36 0-46Z"/>
        <path class="glint" pathLength="1" d="M-31-2Q-26 22-8 35m42-52-3 14"/>
      </g>

      <g v-else-if="motion === 'seal'" :transform="`rotate(${(1-draw)*12-6}) scale(${opening})`">
        <path :fill="paint" d="M-22-39Q-3-46 20-40L26 28 11 24 2 41-7 29-19 35Z"/>
        <path class="shade" d="M15-39l5-1 6 68-15-4 10-3Z"/>
        <path class="shine" d="M-20-37q15-5 27-4l-22 8 1 49Z"/>
        <path class="shade-line" pathLength="1" d="m-12-28 24-3m-23 6 19-2m-16 46 15-2"/>
        <path class="glint" pathLength="1" d="M-34-27Q-49-6-36 14m69-31q16 20-2 40M-31 28l6 4"/>
      </g>

      <g v-else-if="motion === 'link'" :transform="`rotate(${draw*14-7})`">
        <g v-if="glyph === 'death-palm'" data-brush="spectral-grasp">
          <path :fill="paint" d="M-57 17C-63 1-52-14-37-12-20-9-22 5-10 7-3 7 5 2 9-3 5 11-6 18-17 14-31 8-28-6-42-5-54-4-56 11-51 19-38 29-19 22-12 18-25 32-51 34-57 17Z"/>
          <path :fill="paint" d="M-1 21C14 10 31 14 35 1 39-9 26-16 36-29 41-34 49-36 55-33 44-33 39-25 43-17 51 0 42 12 28 15 19 16 8 16-1 21Z"/>
          <path class="shine" d="M-53 3Q-51-10-39-8C-24-8-27 10-12 12-28 13-29-5-41-5-46-5-50-1-53 3ZM38-1Q41-9 38-16c4 5 6 11 0 15Z"/>
        </g>
        <g v-else data-brush="braid">
          <path :fill="paint" d="M-59-7C-44-29-26-23-12-9 3 6 11 15 23 12 35 10 40-8 58-11 41-1 43 16 26 20 6 24-2 9-18-8-30-20-44-20-59-7Z"/>
          <path :fill="paint" d="M-58 7C-41 22-31 14-17 2 2-16 13-26 28-19 41-13 44-1 57 2 41 5 34-12 23-13 13-15 3-5-11 7-29 25-45 27-58 7Z"/>
          <path class="glint" pathLength="1" d="M-46-16q11-8 20 0m42 2q10-7 19 3m-58 20q-10 7-18 7"/>
        </g>
      </g>

      <g v-else-if="motion === 'bloom'" :transform="`rotate(${draw*15-5}) scale(${opening})`">
        <g v-for="(angle,i) in [0, 71, 142, 213, 284]" :key="angle" :transform="`rotate(${angle}) ${petal(i)}`">
          <path :fill="paint" d="M-1-10C-17-15-23-29-19-44-2-43 10-30 10-19 9-12 6-9-1-10Z"/>
          <path class="shine" d="M-18-42C-11-36 1-28 4-17-4-29-9-30-16-35Z"/>
          <path class="edge" pathLength="1" d="M-16-38Q-12-24-4-17"/>
        </g>
      </g>

      <!-- The berserker's red plates spread from his waist. The outer edges and
           embers follow the rising red stroke, leaving his face between the shoulders. -->
      <g v-else-if="frenzy" data-brush="rising-fury" transform="scale(.7 .89)">
        <g v-for="(side,i) in sides" :key="side" :transform="`scale(${side} 1)`">
          <g :transform="risingPlate(i)" :mask="`url(#${paintId}-fury-0)`">
            <path class="fury-under" d="M10 39C25 32 29 20 28 10L25 15C35-1 35-16 31-29 43-18 44-1 40 10L48 0C46 20 28 37 10 39Z"/>
            <path class="fury-red" d="M11 39C27 30 31 16 31 8L28 13C34 1 38-12 33-23 43-9 39 7 35 16l8-7C36 24 24 35 11 39Z"/>
            <path class="fury-edge" d="M13 38Q29 30 37 14 33 27 20 36ZM33-23q8 9 6 20 0-10-6-20Z"/>
          </g>
          <g :transform="risingPlate(i,.14)" :mask="`url(#${paintId}-fury-1)`" :opacity="follow">
            <path class="fury-under" d="M22 30C37 24 47 10 49-4L45 0C52-14 49-32 45-44 59-29 59-13 54 1l5-6C56 11 43 25 22 30Z"/>
            <path class="fury-red" d="M31 26Q51 15 54-8l-4 6C55-16 52-32 47-40 57-28 57-14 54-4L52 4l5-6Q51 17 31 26Z"/>
            <path class="fury-edge" d="M49-36Q56-25 55-15 54-26 49-36Z"/>
          </g>
          <path class="fury-thread" d="M7 41C24 36 47 20 48 1M45-4Q57-19 52-36" pathLength="1" stroke-dasharray="1 1" :stroke-dashoffset="1 - follow"/>
          <g :opacity="settle" :transform="`translate(${5*settle} ${-9*settle})`">
            <path class="fury-edge" d="m45-23 2-10 3 5ZM35-33l-1-7 3 4Z"/>
          </g>
        </g>
      </g>
      <g v-else-if="motion === 'pulse' && glyph === 'holy-cross'" data-brush="feather-light" :transform="`scale(${opening})`">
        <g v-for="(side,i) in sides" :key="side" :transform="`scale(${side},1) ${openAt(6,22,.32+.68*draw,draw,17*(1-ease(t,i*.06,.80+i*.06)))}`">
          <path :fill="paint" d="M6 19C20 16 32 3 45-25 45-9 42-1 35 7l9-4C38 17 25 23 17 24l8 1C20 30 12 30 6 27Z"/>
          <path class="shine" d="M10 23Q31 12 42-15 36 7 24 15l10-4Q23 22 10 25Z"/>
        </g>
        <path class="shine" :opacity="settle" d="M0-51 2-34 9-31 2-29 0-17-2-29-9-31-2-34ZM-25-25l1-5 1 5 4 2-4 1-1 5-1-5-4-1Z"/>
        <path class="glint" pathLength="1" d="M-48 3Q-47 24-27 31m74-25q0 15-15 24"/>
      </g>
      <g v-else-if="motion === 'pulse'" :transform="`scale(${.78+draw*.25})`">
        <g v-for="(angle,i) in [8, 96, 189, 275]" :key="angle" :transform="`rotate(${angle}) ${waveStroke(i)}`">
          <path :fill="paint" d="M-7-34C2-37 14-34 22-28L15-33 23-31C16-39 2-43-11-39L-23-32Z"/>
          <path class="shine" d="M-12-37Q0-42 12-37 0-39-12-35Z"/>
          <path class="shine" d="m0-42 2-9 1 9 4 2-4 1-1 4-1-5Z"/>
        </g>
      </g>

      <g v-else-if="motion === 'gather'" :transform="`rotate(${20+draw*32})`">
        <g v-for="(angle,i) in [12, 98, 187, 278]" :key="angle" :transform="`rotate(${angle}) translate(0,${-52+25*draw}) scale(${ease(t,i*.035,.61+i*.035)})`">
          <path :fill="paint" d="M-6-10 2-18 8-4 2 12-6 2Z"/>
          <path class="shine" d="m-6-10 8-8 1 14-9 6Z"/>
          <path class="shade" d="M3-4 8-4 2 12Z"/>
          <path class="edge" pathLength="1" d="M-18-20Q-9-21-4-16"/>
        </g>
      </g>

      <g v-else-if="motion === 'shift'" :transform="`rotate(${12+draw*36})`">
        <g v-for="(angle,i) in [0,180]" :key="angle" :transform="`rotate(${angle}) ${openAt(-13,14,draw,ease(t,i*.09,.74+i*.09),28*(1-draw))}`">
          <path :fill="paint" d="M-48 14C-49-18-25-44 7-41 21-40 29-32 31-27 20-34 6-35-4-30-22-23-30-11-32 4l9-8-11 24-5-9-5 8Z"/>
          <path class="shine" d="M-43 1C-39-20-18-38 3-38-19-33-33-21-43 1Z"/>
          <path class="glint" pathLength="1" d="M-52 0q3-18 14-30"/>
        </g>
      </g>

      <g v-else-if="motion === 'fall'" :transform="`translate(${9-9*draw},${-12+12*draw})`">
        <path :fill="paint" d="m-27 7 59-52-22 33 30-22-29 38-7 16-15 12-18-8Z"/>
        <path class="shade" d="m-27 7 18-4 13 17-15 12-18-8Z"/>
        <path :fill="paint" d="m-27 7 18-4 13 17-16-4-17 8Z"/>
        <path class="shine" d="m-24 6 56-51L-9 3Zm17-5 35-27L3 4Z"/>
        <path class="glint" pathLength="1" d="M-38 4l29-33m13 57 20-22"/>
      </g>

      <g v-else-if="motion === 'song'" :transform="`rotate(${7*draw-4})`">
        <path :fill="paint" d="M-55 10C-39-21-20-25 3-11 27 4 34 4 57-17 41 8 26 13 1-4-21-19-37-18-55 10Z"/>
        <path class="shine" d="M-48 3C-33-23-17-21 2-10 22 3 35 9 51-8 35 13 19 3 0-9-17-20-31-20-48 3Z"/>
        <path class="edge" pathLength="1" d="M-52 16Q-31-16-7-1T51 0m-94 20q17-19 33-13"/>
        <path :fill="paint" d="m24-17-2-17 18-6 3 18c0 6-10 10-12 5-2-4 3-8 8-8l-2-10-11 4 2 12c1 6-8 10-11 6-3-4 3-8 7-7Z"/>
      </g>

    </g>
    <g v-if="accent" class="casting-ink__accent" :data-motif="accent.motif" :opacity="follow"
      :transform="`translate(${-7+draw*7} ${3*(1-settle)})`">
      <path :d="accentStrokes[accent.stroke]" pathLength="1" stroke-dasharray="1 1" :stroke-dashoffset="1-follow"
        stroke="var(--fx-shadow)" stroke-width="3.6" opacity=".8"/>
      <path :d="accentStrokes[accent.stroke]" pathLength="1" stroke-dasharray="1 1" :stroke-dashoffset="1-follow"
        class="warm-glint"/>
      <g :transform="`translate(-37 9) scale(${.45+.2*settle}) translate(-12 -12)`">
        <path :d="MARK_GLYPHS[accent.motif]" fill-rule="evenodd" :fill="paint" stroke="var(--fx-shadow)" stroke-width="1"/>
      </g>
    </g>
    <g v-if="glyphPath && !steelBlade" class="casting-ink__insignia" :class="{ 'casting-ink__insignia--fury': frenzy }" :opacity="settle"
      :transform="`translate(${insignia.x} ${insignia.y + 4*(1-settle)}) scale(${insigniaSize}) translate(-14.4,-14.4) scale(1.2)`">
      <path :d="glyphPath" class="insignia" stroke-width="1.6" paint-order="stroke" fill-rule="evenodd"/>
    </g>
  </g>
</template>

<style scoped>
/* The portrait's shadow and highlight hues travel with every copy of the brush. */
.warm-rim { stop-color: color-mix(in srgb,var(--fx-light,var(--sc-paper)) 58%,var(--sc-gold)); }
.cool-cut { stop-color:color-mix(in srgb,var(--fx-ink,#ab85bb) 28%,#34405a); }
.warm-glint { fill:none; stroke:color-mix(in srgb,var(--fx-light,var(--sc-paper)) 62%,var(--sc-gold)); stroke-width:1.35; }
.paint-light { stop-color: var(--fx-light, #fbf6e9); }
.paint-color { stop-color: var(--fx-ink, currentColor); }
.paint-shadow { stop-color: var(--fx-shadow, #393448); }
.shine { fill: var(--fx-light, #fbf6e9); fill-opacity: var(--shine-in); }
.shade { fill: var(--fx-shadow, #393448); }
.glint { stroke-opacity: var(--shine-in); stroke: var(--fx-light, #fbf6e9); stroke-width: 1.4; }
.edge { stroke-opacity: var(--shine-in); fill: none; stroke: var(--fx-ink, currentColor); stroke-width: 1.35; }
.shade-line { fill: none; stroke: var(--fx-shadow, #393448); stroke-width: 1.1; }
.glint, .edge, .shade-line { stroke-dasharray: 1 1; stroke-dashoffset: var(--ink-offset); stroke-linecap: butt; }
.steel { fill: #c7def1; }
.leaves { fill: var(--fx-ink, #8db580); }
.leaves .edge { stroke: var(--fx-light, #e3efc3); }
.swing-wash { fill: var(--fx-ink); opacity: .28; }
.swing-glints { fill: none; stroke: var(--fx-light); stroke-width: 1.6; opacity: .76; stroke-linecap: round; }
.steel-thread { fill: none; stroke: #9fb0c7; stroke-width: 1.2; stroke-linecap: butt; }
.cleft-shadow { fill: #391e31; }
.cleft-edge { fill: #ffd0a5; }
.cleft-branches { fill: none; stroke: #9e3f4b; stroke-width: 2.7; stroke-linecap: butt; }
.cleft-thread { stroke: #ffd0a5; stroke-width: 1.15; }
.blade-echo { fill: #cb394e; }
.blade-steel { fill: #fff0df; }
.roar-edge { fill: none; stroke: #ffc29f; stroke-width: 1.5; }
.roar-thread { fill: none; stroke: #cb6063; stroke-width: 1.3; stroke-linecap: butt; }
.fury-under { fill: #422437; }
.fury-red { fill: #b93c45; }
.fury-edge { fill: #ffbc95; }
.fury-thread { fill: none; stroke: #ffc2a2; stroke-width: 1.45; stroke-linecap: butt; }
.insignia { fill: var(--fx-light, #fbf6e9); stroke: var(--fx-shadow, #393448); }
.casting-ink__insignia--fury .insignia { fill: #fa9c77; stroke: #602e40; }
</style>
