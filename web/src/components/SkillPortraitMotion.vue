<script setup lang="ts">
import { computed } from 'vue'
import type { SkillMotion } from '../constants/skillAnimationMap'
import { PLAY_BEATS, smoothInterval as ease } from '../constants/tabletopChoreography'

const props = defineProps<{
  src: string
  motion?: SkillMotion
  glyph?: string
  progress: number
  reduced?: boolean
}>()

// Frame the face during the wind-up, then follow the painted gesture on release.
type CameraStop = readonly [zoom: number, anchorX: number, anchorY: number]
interface Shot { enter: CameraStop; gather: CameraStop; release: CameraStop; peak: number }
const shots = {
  frenzy: { enter: [.023, .10, .15], gather: [.035, .18, .05], release: [.078, .09, .30], peak: .22 },
  sweep:  { enter: [.016, .16, .16], gather: [.037, .54, .23], release: [.057, .04, .12], peak: .27 },
  rise:   { enter: [.009, .28, .19], gather: [.016, .29, .15], release: [.038, .32, .39], peak: .48 },
  focus:  { enter: [.012, .25, .16], gather: [.025, .26, .12], release: [.041, .24, .23], peak: .39 },
} satisfies Record<string, Shot>
const motionShots: Record<SkillMotion, keyof typeof shots> = {
  storm: 'sweep', cut: 'sweep', shot: 'sweep', fall: 'sweep', bloom: 'rise', ward: 'rise',
  song: 'rise', pulse: 'focus', gather: 'focus', seal: 'focus', link: 'focus', shift: 'focus',
}
const shotName = computed(() => props.motion === 'pulse' && props.glyph === 'anger' ? 'frenzy'
  : props.motion === 'pulse' && props.glyph === 'holy-cross' ? 'rise'
  : props.motion ? motionShots[props.motion] : undefined)

const camera = computed(() => {
  if (props.reduced || !shotName.value) return undefined
  const shot = shots[shotName.value]
  const { faceReady, aim, release, arrival } = PLAY_BEATS.cast
  const p = props.progress
  const peak = release + (arrival - release) * shot.peak
  const shift = ease(p, release - (release - aim) * .15, peak)
  const enter = 1 - ease(p, 0, faceReady)
  const gather = ease(p, aim, release) * (1 - shift)
  const travel = shift * (1 - ease(p, peak, arrival))
  if (!enter && !gather && !travel) return undefined

  // A translation paired with its own zoom anchor keeps every edge covered.
  const a = shot.enter[0] * enter
  const b = shot.gather[0] * gather
  const c = shot.release[0] * travel
  const x = -100 * (a * shot.enter[1] + b * shot.gather[1] + c * shot.release[1])
  const y = -100 * (a * shot.enter[2] + b * shot.gather[2] + c * shot.release[2])
  return { filter: `brightness(${1 + .055*gather + .025*travel}) saturate(${1 + .11*gather + .05*travel})`,
    transformOrigin: '0 0', transform: `translate(${x}%, ${y}%) scale(${1 + a + b + c})` }
})
</script>

<template>
  <img class="tabletop-face__art" data-testid="tabletop-card-art" :data-portrait-motion="shotName"
    :src="src" :style="camera" alt="" draggable="false">
</template>
