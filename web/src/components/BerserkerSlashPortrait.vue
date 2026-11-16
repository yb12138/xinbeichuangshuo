<script setup lang="ts">
import { computed } from 'vue'
import backdrop from '../assets/portrait-motion/berserker-backdrop.webp'
import ribbons from '../assets/portrait-motion/berserker-ribbons.webp'
import body from '../assets/portrait-motion/berserker-body.webp'
import arms from '../assets/portrait-motion/berserker-arms.webp'
import blade from '../assets/portrait-motion/berserker-blade.webp'
import { berserkerFrame, berserkerJoints, berserkerPoseAt, berserkerTransforms, type BerserkerVariant } from '../constants/berserkerPose'
import { smoothInterval } from '../constants/tabletopChoreography'

const props = withDefaults(defineProps<{ src:string; progress:number; reduced?:boolean; variant?:BerserkerVariant }>(), { variant:'attack' })
const clock = computed(() => props.reduced ? 0 : props.progress)
const pose = computed(() => berserkerPoseAt(props.variant,clock.value))
const motion = computed(() => berserkerTransforms(pose.value))
const phase = computed(() => {
  const p = clock.value
  return p < .10 || p >= .98 ? 'ready' : p <= .51 ? 'raise' : p <= .68 ? 'strike' : p <= .77 ? 'follow' : 'recover'
})
const visibility = computed(() => smoothInterval(clock.value,.006,.08)*(1-smoothInterval(clock.value,.92,.98)))
</script>

<template>
  <span class="berserker-slash tabletop-face__art" data-testid="berserker-slash-portrait" :data-pose="phase" :data-variant="variant" aria-hidden="true">
    <img class="berserker-print tabletop-face__art" data-testid="tabletop-card-art" :src="src" alt="" draggable="false">
    <svg v-if="!reduced" class="berserker-joints" viewBox="0 0 265 275" preserveAspectRatio="xMidYMid slice" :opacity="visibility" focusable="false">
      <image :href="backdrop" x="0" y="0" width="265" height="275" preserveAspectRatio="xMidYMid slice" />
      <g :transform="`translate(${berserkerFrame.x} ${berserkerFrame.y}) scale(${berserkerFrame.scale})`">
        <g data-part="hip" :transform="motion.hip">
          <g data-part="torso" :transform="motion.torso">
            <image :href="ribbons" x="288" y="0" width="204" height="130" :transform="`rotate(${-pose.chest*.8} 303 42)`"/>
            <image :href="body" width="492" height="480"/>
            <g data-part="upper-arm" :transform="motion.arms">
              <g data-part="forearm" :transform="motion.forearm">
                <g data-part="weapon" :transform="motion.blade">
                  <image :href="blade" x="0" y="115" width="352" height="164"/>
                  <circle data-part="blade-tip" :cx="berserkerJoints.tip[0]" :cy="berserkerJoints.tip[1]" r="0" />
                </g>
                <image :href="arms" x="0" y="115" width="352" height="164"/>
                <circle data-part="grip" :cx="berserkerJoints.grip[0]" :cy="berserkerJoints.grip[1]" r="0"/>
              </g>
            </g>
          </g>
        </g>
      </g>
    </svg>
  </span>
</template>

<style scoped>
.berserker-slash { position:relative; display:block; overflow:hidden; isolation:isolate; }
.berserker-print,.berserker-joints { position:absolute; inset:0; display:block; width:100%; height:100%; object-fit:cover; object-position:center; }
.berserker-joints { pointer-events:none; }
</style>
