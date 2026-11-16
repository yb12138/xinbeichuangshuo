<script setup lang="ts">
import FormPortraitGlow from './FormPortraitGlow.vue'
import { computed, ref, useId } from 'vue'
import { useElementSize } from '@vueuse/core'
import BattleMarkIcon from './marks/BattleMarkIcon.vue'
import ElementGlyph from './card/ElementGlyph.vue'
import CardComponent from './CardComponent.vue'
import CombatVerdictStamp from './CombatVerdictStamp.vue'
import { PUBLIC_CARD_REASON_LABEL, type TabletopPublicCard } from '../constants/tabletopPublicCards'
import SkillCastingInk from './SkillCastingInk.vue'
import SkillPortraitMotion from './SkillPortraitMotion.vue'
import BerserkerSlashPortrait from './BerserkerSlashPortrait.vue'
import { characterArtSrc } from '../constants/characterArt'
import { bladeTipAt } from '../constants/berserkerPose'
import { SKILL_ANIMATION_MAP, type SkillEffectTemplate, type SkillMotion } from '../constants/skillAnimationMap'
import type { PortraitPalette } from '../constants/portraitPalette'
import { STATUS_MARKS } from '../constants/battleMarks'
import { PLAY_BEATS, castPhase, smoothInterval } from '../constants/tabletopChoreography'
import type { TabletopTargetMode } from '../constants/tabletopTargets'
import { MARK_GLYPHS } from './marks/markGlyphs'
import type { TabletopCue } from '../stores/stageQueue.store'

type Point = { x: number; y: number }
const props = defineProps<{
  kind: TabletopCue['kind']
  blockedByLight?: boolean
  blockedByShield?: boolean
  avoided?: boolean
  side?: number
  retainPortraits?: boolean
  keepSource?: boolean
  keepTarget?: boolean
  modifiers?: string[]
  placedStatus?: string
  approaching?: boolean
  defenseOf?: TabletopCue['defenseOf']
  replyVerdict?: TabletopCue['verdict']
  verdict?: TabletopCue['verdict']
  sourcePlayerId?: string
  targetPlayerId?: string
  from: Point
  to: Point
  focus: Point
  targets?: Point[]
  // The printed page and the continuous gesture are sampled from the same stage clock.
  progress: number
  publicCardIndex?: number
  hold?: 'read' | 'effect'
  reducedMotion?: boolean
  cardImageUrl?: string
  publicCards?: TabletopPublicCard[]
  portraitPalette?: PortraitPalette
  label?: string
  sourceName?: string
  sourceAccent?: string
  targetAccent?: string
  sourceRole?: string
  sourcePortraitUrl?: string
  targetMode?: TabletopTargetMode
  targetRole?: string
  targetName?: string
  targetPortraitUrl?: string
  targetPalette?: PortraitPalette
  element?: string
  effects?: SkillEffectTemplate[]
  skillId?: string
  skillStage?: TabletopCue['skillStage']
}>()

// Gradients use instance-local IDs because several public cues can overlap.
const inkId = useId()
const finish = (brush: 'edge'|'orb'|'soft') => `url(#${inkId}-${brush})`
const clamp = (v: number) => Math.max(0, Math.min(1, v))
const easeOut = (v: number) => 1 - (1 - v) ** 3
const smooth = (v: number) => v * v * (3 - 2 * v)
const mix = (a: number, b: number, v: number) => a + (b - a) * v
const p = computed(() => clamp(props.progress))
const discardCards = computed(() => props.publicCards?.length && props.publicCards.every(card => card.reason === 'discard') ? props.publicCards : [])
const combatSides = computed(() => !!props.defenseOf || attackPlay.value || props.kind === 'missile' || !!props.verdict)
const cardCount = computed(() => props.publicCards?.length ?? 0)
const cardIndex = computed(() => Math.min(cardCount.value - 1, Math.max(0, props.publicCardIndex ?? 0)))
const publicCard = computed(() => props.publicCards?.[cardIndex.value])
const blocked = computed(() => !!props.defenseOf || props.blockedByLight || props.blockedByShield)
const attackPlay = computed(() => props.kind === 'attack' || props.kind === 'counter')
const cast = computed(() => props.kind === 'skill' && props.skillId ? SKILL_ANIMATION_MAP[props.skillId] : undefined)
const cardsOnly = computed(() => props.skillStage === 'cards' || !!cast.value?.ruleOnly)
const targetMode = computed(() => props.targetMode ||
  (new Set(props.targets?.map(point => `${point.x},${point.y}`)).size > 1 ? 'group' : undefined))
const duel = computed(() => targetMode.value === 'single' && cast.value?.castAnchor !== 'caster' &&
  (props.from.x !== props.to.x || props.from.y !== props.to.y))
const onSeats = computed(() => targetMode.value === 'group' || targetMode.value === 'pending')
const combatPortrait = computed(() => props.placedStatus || attackPlay.value || (duel.value && props.kind !== 'skill')
  ? props.sourcePortraitUrl || characterArtSrc(props.sourceRole) : '')
const targetArt = computed(() => props.targetPortraitUrl || characterArtSrc(props.targetRole))
const actionName = computed(() => props.defenseOf ? (props.defenseOf.kind === 'missile' ? '法术' : props.defenseOf.kind === 'counter' ? '应战' : '攻击') : props.verdict ? '结算' : attackPlay.value ? (props.kind === 'counter' ? '应战' : '攻击') : '法术')
const releaseOnly = computed(() => props.skillStage === 'targets')
const trigger = computed(() => cast.value?.opening === 'trigger')
const berserkerArt = characterArtSrc('berserker')
const berserkerMoves = { berserker_frenzy: 'frenzy', berserker_tear: 'tear', blood_roar: 'roar', blood_blade: 'blood-blade' } as const
const slashVariant = computed(() => {
  if (props.kind === 'skill' && props.cardImageUrl === berserkerArt)
    return berserkerMoves[props.skillId as keyof typeof berserkerMoves]
  if (props.sourceRole === 'berserker' && (props.kind === 'attack' || props.kind === 'counter'))
    return props.kind
})
const weaponPlay = computed(() => slashVariant.value === 'attack' || slashVariant.value === 'counter')
const articulatedCut = computed(() => !onSeats.value && !props.reducedMotion && (weaponPlay.value || slashVariant.value === 'tear' || slashVariant.value === 'blood-blade'))
const faceElement = ref<HTMLElement>()
function setSourceFace(el: unknown) {
  faceElement.value = el instanceof HTMLElement ? el : undefined
}
const faceSize = useElementSize(faceElement)
// focus is the midpoint in both the live board's logical pixels and the rehearsal.
// Scale the two frames with the available stage, including narrow preview panes.
const duelWidth = computed(() => Math.min(158, props.focus.x * .51, props.focus.y * 1.38))
const inkScale = computed(() => duel.value ? Math.min(1, duelWidth.value / 144) : 1)
const printWidth = computed(() => Math.min(156, props.focus.x * .54, props.focus.y * 1.14))
const gapFromCenter = computed(() => {
  const gap = Math.min(196, props.focus.x * .39)
  if (!cardCount.value && !props.defenseOf && !props.approaching) return gap
  const room = props.focus.x - duelWidth.value / 2 - 5
  return Math.min(room, Math.max(gap, duelWidth.value / 2 + printWidth.value * (props.retainPortraits ? 1.02 : .5) + 10))
})
const sourceSide = computed(() => props.side ?? (props.from.x === props.to.x
  ? (props.from.x <= props.focus.x ? -1 : 1) : Math.sign(props.from.x - props.to.x)))
function duelSlot(side: number): Point {
  return { x: Math.round(props.focus.x + side * gapFromCenter.value), y: Math.round(props.focus.y) }
}
const targetSlot = computed(() => duelSlot(-sourceSide.value))
const displayPoint = computed(() => {
  if (duel.value || props.placedStatus) return duelSlot(sourceSide.value)
  if (!trigger.value) return props.focus
  const { from, focus } = props
  // Open alongside the caster, leaving their silhouette visible as the effect grows.
  const distance = Math.hypot(focus.x - from.x, focus.y - from.y)
  const step = Math.min(.58, 122 / Math.max(1, distance))
  return { x: mix(from.x, focus.x, step), y: mix(from.y, focus.y, step) }
})
const released = computed(() => props.placedStatus || !!props.defenseOf || ['attack', 'counter', 'magic', 'missile', 'light', 'skill'].includes(props.kind) ||
  (props.kind === 'status' && !!props.cardImageUrl))
const showFace = computed(() => !cardsOnly.value && !onSeats.value &&
  !(publicCard.value && !duel.value && !combatPortrait.value && props.kind !== 'skill') && (duel.value || (released.value && !releaseOnly.value &&
  (!!props.cardImageUrl || !!combatPortrait.value || props.kind === 'skill'))))
const printStyle = computed(() => {
  const width = printWidth.value
  let x = props.focus.x
  if (props.retainPortraits && duel.value) x += sourceSide.value * (props.defenseOf ? -1 : 1) * width * .52
  if (showFace.value && !duel.value && !props.placedStatus) {
    const actor = displayPoint.value.x
    const clearance = (width + (trigger.value ? 118 : 158)) / 2 + 12
    x = actor <= x ? Math.max(x, actor + clearance) : Math.min(x, actor - clearance)
    x = Math.max(width / 2 + 4, Math.min(props.focus.x * 2 - width / 2 - 4, x))
  }
  const enter = smoothInterval(p.value, 0, .08)
  const lift = duel.value ? width * .36 : 0
  const y = props.placedStatus ? props.focus.y : Math.max(width * .70 + 16, props.focus.y - width * .22 - lift)
  const rise = props.reducedMotion ? 0 : (1 - enter) * 12
  return {
    width: width + 'px',
    transform: `translate(${x}px, ${y + rise}px) translate(-50%, -50%)`,
    opacity: enter * (props.approaching || props.retainPortraits ? 1 : 1 - smoothInterval(p.value, .98, 1)),
  }
})
// Preserve the printed card itself across declaration and defense.
const tablePrints = computed(() => {
  const prints = []
  const incoming = props.retainPortraits && props.defenseOf?.card
  if (incoming) {
    const width = printWidth.value
    const x = props.focus.x + sourceSide.value * width * .52
    const y = Math.max(width * .70 + 16, props.focus.y - width * .58)
    prints.push({ entry: incoming, incoming: true, style: {
      width: width + 'px', transform: `translate(${x}px, ${y}px) translate(-50%, -50%)`,
    } })
  }
  if (publicCard.value && !discardCards.value.length) prints.push({ entry: publicCard.value, incoming: false, style: printStyle.value })
  return prints
})
const specialAction = computed(() => {
  if (props.kind !== 'resource') return
  return ({ '购买':'buy', '合成':'synthesize', '提炼':'extract' } as Record<string,string>)[props.label || '']
})
const printedStatus = computed(() => {
  if (props.kind !== 'magic' && props.kind !== 'status') return undefined
  return Object.values(STATUS_MARKS).find(mark => mark.label === props.label)
})
const family = computed(() => {
  if (cast.value) return 'skill'
  if (props.kind === 'skill') return props.effects?.[0] || 'global'
  if (props.kind === 'attack' || props.kind === 'counter') return 'strike'
  if (props.kind === 'light' || props.kind === 'shield') return 'ward'
  if (printedStatus.value) return 'status'
  return props.kind
})
// Light, local colour and ink shadow mimic the three painted values of a cel.
const pigments: Record<string, PortraitPalette> = {
  fire:    { accent: '#ff845c', shadow: '#803245', light: '#fff2cb' },
  water:   { accent: '#62caff', shadow: '#285282', light: '#e1fcff' },
  wind:    { accent: '#73dfbd', shadow: '#215768', light: '#efffd5' },
  earth:   { accent: '#efb866', shadow: '#74503b', light: '#fff2c4' },
  thunder: { accent: '#c197ff', shadow: '#52427e', light: '#fff3ff' },
  light:   { accent: '#ffdb79', shadow: '#926052', light: '#ffffe5' },
  dark:    { accent: '#b397ec', shadow: '#49345e', light: '#f8eaff' },
  heal:    { accent: '#77e5b5', shadow: '#24635d', light: '#efffe7' },
  poison:  { accent: '#addb65', shadow: '#405c48', light: '#f4ffd1' },
  blood:   { accent: '#fa8095', shadow: '#7b324e', light: '#ffe9ee' },
  mist:    { accent: '#b4d1e2', shadow: '#425775', light: '#f2fcff' },
}
const familyPigments: Record<string, string> = {
  strike: 'fire', hit: 'fire', ward: 'light', missile: 'thunder', magic: 'dark', heal: 'heal',
  status: 'dark', resource: 'earth', form: 'thunder', global: 'light', miss: 'mist',
}
const motionPigments: Record<SkillMotion, string> = {
  cut: 'fire', shot: 'wind', storm: 'thunder', ward: 'light', seal: 'earth', link: 'dark',
  bloom: 'heal', pulse: 'light', gather: 'water', shift: 'thunder', fall: 'earth', song: 'thunder',
}
const emblemPigments: Record<string, string> = {
  'death-palm': 'poison', skull: 'poison', 'blood-mark': 'blood', rose: 'blood',
  'twin-heart': 'blood', drop: 'blood', palm: 'heal',
}
const paint = computed(() => {
  const skill = cast.value
  const role = props.kind === 'skill' ? props.portraitPalette : undefined
  const glyph = skill?.glyph || printedStatus.value?.glyph || ''
  const effect = (props.skillId === 'ss_soul_blast' && {accent:'#c795fa', shadow:'#49345f', light:'#ffedc9'}) || pigments[(props.element || skill?.element)?.toLowerCase() || ''] || pigments[emblemPigments[glyph] || ''] ||
    role || pigments[(skill ? motionPigments[skill.motion] : familyPigments[family.value]) || 'mist']!
  const face = (combatPortrait.value && props.portraitPalette) || role || effect
  return {
    '--fx-ink': effect.accent, '--fx-shadow': effect.shadow, '--fx-light': effect.light,
    '--face-ink': face.accent, '--face-shadow': face.shadow, '--face-light': face.light,
    '--duel-width': `${duelWidth.value}px`,
  }
})
// Use the same die-cut silhouettes as the seat where the status or resource lands.
const spellGlyph = computed(() => {
  const byFamily: Record<string, string> = {
    status: 'talisman', heal: 'palm', form: 'phoenix', resource: 'crystal', global: 'sigil',
  }
  return MARK_GLYPHS[printedStatus.value?.glyph || byFamily[family.value] || '']
})
// In the projectile's local coordinates +x points toward the recipient.
const slashes: Record<string, { ink: string; edge: string }> = {
  Thunder: {
    ink: 'M-84 14-49-4-51 4-24-15-29-3 19-18-21 10-17 0-53 18-47 7Z',
    edge: 'M-54 7-26-9-27-2 13-14-25 4-23-4Z',
  },
  Fire: {
    ink: 'M-76 18Q-61 6-66-7Q-46 7-38-11Q-40 2-28-4Q-15-15 18-10Q1-7-9 5Q-26 23-44 15Q-55 15-57 22L-55 14Z',
    edge: 'M-47 10Q-29 13-19 0Q-11-9 11-9Q-9-2-20 9Q-32 18-47 10Z',
  },
  Water: {
    ink: 'M-80 13Q-65-11-44-5Q-16 6 15-14Q-3 16-42 14Q-63 5-80 13Z',
    edge: 'M-67 0Q-51-14-32-4Q-9 1 19-17Q-3 5-26 2Q-50-7-67 0Z',
  },
  Earth: {
    ink: 'M-75 8-61-4-54 0-64 10ZM-56-5-44-15-34-12-45-4ZM-42 11-20-9 14-13 4-1-23 14Z',
    edge: 'M-27 7-17-7 9-11-8-4Z',
  },
  Wind: {
    ink: 'M-80 10Q-71-18-39-7Q-6 3 19-13Q-5 15-41 2Q-65-8-80 10ZM-66 20Q-51 8-32 14Q-12 19-4 12Q-11 25-35 20Q-55 16-66 20Z',
    edge: 'M-62-12Q-46-21-24-12Q-1-4 13-13Q0-1-27-8Q-48-17-62-12Z',
  },
  Dark: {
    ink: 'M-65 15Q-14 11 9-24Q26 3-7 20Q-20 26-45 23Q-19 15-13 7Z',
    edge: 'M-17 21Q10 10 11-15Q23 10-17 21Z',
  },
}
const slash = computed(() => slashes[props.element || ''] || {
  ink: 'M-75 19Q-30 13 9-6L17-4Q-20 24-75 19Z',
  edge: 'M-63 12Q-16 2 14-11L9-5Q-22 9-63 12Z',
})
const routes = computed(() => {
  if (props.placedStatus || !released.value || cast.value?.castAnchor === 'caster' || (props.kind === 'skill' && targetMode.value === 'self')) return []
  if (duel.value) {
    if (blocked.value || props.approaching) return [{ x: targetSlot.value.x + sourceSide.value * duelWidth.value * .46, y: targetSlot.value.y }]
    if (props.avoided) return [{ x: targetSlot.value.x, y: targetSlot.value.y - duelWidth.value * .78 }]
    return [targetSlot.value]
  }
  if (targetMode.value === 'pending') return []
  if (targetMode.value === 'group') return props.targets || []
  if (props.kind !== 'skill') return [props.to]
  // Opening with no confirmed targets can identify the actor without projecting
  // a spell at an opponent or putting a target reticle on the actor.
  const unique = new Map<string, Point>()
  for (const target of props.targets || []) unique.set(`${target.x},${target.y}`, target)
  // An explicitly self-targeted cast unfolds at the same seat as a targetless
  // reaction. Keep the caster when it is part of a genuine multi-target spell.
  if (unique.size === 1 && unique.has(`${props.from.x},${props.from.y}`)) return []
  return [...unique.values()]
})
const beats = computed(() => {
  if (props.reducedMotion) return showFace.value ? PLAY_BEATS.reduced : PLAY_BEATS.reducedTarget
  if (props.approaching && props.kind === 'missile') return PLAY_BEATS.missile
  if (attackPlay.value) return weaponPlay.value && !onSeats.value ? PLAY_BEATS.slash : PLAY_BEATS.attack
  return showFace.value ? PLAY_BEATS.cast : PLAY_BEATS.target
})
const phase = computed(() => released.value ? castPhase(p.value, beats.value, routes.value.length > 0) : 'result')
const aimOpacity = computed(() => {
  if (!routes.value.length) return 0
  const { aim, release, arrival } = beats.value
  // Let the target read at full contrast before the projectile leaves.
  const fadeIn = Math.min(.055, (release - aim) * .45)
  return smoothInterval(p.value, aim, aim + fadeIn) * (1 - smoothInterval(p.value, arrival, arrival + .065))
})

// Both roles share one keyed list. When a defender counters, Vue moves the
// existing player element to its new role and mounts only the new recipient.
const faces = computed(() => [
  ...(showFace.value ? [{ id: props.sourcePlayerId || 'source', source: true, accent: props.sourceAccent }] : []),
  ...(duel.value && !cardsOnly.value ? [{ id: props.targetPlayerId || 'target', source: false, accent: props.targetAccent }] : []),
])
// Hold an upright, fully opaque face while the name and receiving seats are read.
const retreat = computed(() => {
  if (props.retainPortraits || !duel.value || props.reducedMotion || props.verdict || props.approaching) return 0
  // Keep a landed spell aligned with the still central recipient through the hold.
  const start = props.defenseOf ? .86 : blocked.value ? .95 : props.kind === 'skill' ? .89 : Math.max(.81, beats.value.arrival + .035)
  return smoothInterval(p.value, start, 1)
})
function cardPosition(origin: Point, slot: Point, alreadyPresent?: boolean) {
  const v = p.value
  const reduced = props.reducedMotion
  const lift = (alreadyPresent || reduced || props.verdict || props.defenseOf ? 1 : smoothInterval(v, 0, props.approaching ? .12 : PLAY_BEATS.cast.faceReady)) * (1 - retreat.value)
  const side = origin.x <= props.focus.x ? -1 : 1
  const x = mix(origin.x, slot.x, lift)
  const y = mix(origin.y, slot.y, lift) - 12 * Math.sin(Math.PI * lift)
  const scale = reduced ? 1 : 0.72 + 0.28 * lift
  const roll = reduced ? 0 : side * 6 * (1 - lift)
  return { x, y, transform: lift === 1
      ? `translate(${Math.round(x)}px,${Math.round(y)}px) translate(-50%,-50%)`
      : `translate(${x}px,${y}px) translate(-50%,-50%) rotate(${roll}deg) scale(${scale})` }
}
const targetPosition = computed(() => cardPosition(props.to, targetSlot.value, props.keepTarget))
const faceOpacity = computed(() => {
  const v = p.value
  if (props.retainPortraits) return props.defenseOf ? 1 : smoothInterval(v, 0, .09)
  if (props.defenseOf) return 1 - smoothInterval(v, .94, 1)
  if (props.approaching) return smoothInterval(v, 0, .1)
  const reveal = smoothInterval(v, 0, props.reducedMotion || duel.value || combatPortrait.value ? .09 : .15)
  return reveal * (1 - (duel.value || selfCast.value || slashVariant.value || combatPortrait.value
      ? smoothInterval(v, blocked.value ? .97 : .91, 1) : smoothInterval(v, beats.value.release + .075, beats.value.arrival + .105)))
})
const faceStyle = computed(() => ({ transform: cardPosition(props.from, displayPoint.value, props.keepSource).transform, opacity: props.keepSource ? 1 - retreat.value : faceOpacity.value }))
const targetStyle = computed(() => ({
  transform: targetPosition.value.transform, opacity: props.keepTarget ? 1 - retreat.value : faceOpacity.value,
  '--face-ink': props.targetPalette?.accent || '#9aafb9',
  '--face-shadow': props.targetPalette?.shadow || '#313f51',
  '--face-light': props.targetPalette?.light || '#e8e8df',
}))

function pointOnFlight(start: Point, end: Point, t: number): Point {
  const u = 1 - t
  const lift = Math.min(80, 0.17 * Math.hypot(end.x - start.x, end.y - start.y))
  const midY = Math.max(20, Math.min(start.y, end.y) - lift)
  const point = {
    x: mix(start.x, end.x, t),
    y: u * u * start.y + 2 * u * t * midY + t * t * end.y,
  }
  const motion = cast.value?.motion
  if (motion === 'shot' || motion === 'cut') point.y = mix(start.y, end.y, t)
  if (motion === 'fall') point.y -= Math.sin(Math.PI * t) * 55
  if (motion === 'song' || motion === 'link') point.y += Math.sin(t * Math.PI * 4) * 12
  if (motion === 'storm') {
    const lightning = (props.element || cast.value?.element) === 'Thunder'
    point.y += Math.sin(t * Math.PI * (lightning ? 6 : 2)) * Math.sin(t * Math.PI) * (lightning ? 11 : 19)
  }
  return point
}

function flightPose(start: Point, end: Point, t: number) {
  const before = pointOnFlight(start, end, clamp(t - .004))
  const after = pointOnFlight(start, end, clamp(t + .004))
  const angle = Math.atan2(after.y - before.y, after.x - before.x) * 180 / Math.PI
  return { ...pointOnFlight(start, end, t), angle }
}

const afterimageLayers = [
  { lag: .081, opacity: .21, width: .79, height: .42 },
  { lag: .038, opacity: .39, width: .92, height: .66 },
]
function attackWake(start: Point, end: Point, at: number, launch: number, land: number) {
  // Freeze the last strip of paint where it was laid. The two imprints fade on
  // the route after the edge arrives instead of flying into the impact again.
  const now = Math.min(at, land)
  const atTime = (time: number) => smoothInterval(time, launch, land)
  const echoes = afterimageLayers.flatMap(layer => {
    const time = now - layer.lag
    if (time <= launch) return []
    const { x, y, angle } = flightPose(start, end, atTime(time))
    return [{
      lag: layer.lag,
      transform: `translate(${x} ${y}) rotate(${angle}) scale(${layer.width} ${layer.height})`,
      opacity: layer.opacity * smoothInterval(time, launch, launch + .025),
    }]
  })
  // Join the imprints to the blade with a tapered stroke along its curved path.
  const upper: string[] = [], lower: string[] = []
  const oldest = Math.max(launch, now - .11)
  for (let i = 0; i <= 10; i++) {
    const fraction = i / 10
    const { x, y, angle } = flightPose(start, end, atTime(mix(oldest, now, fraction)))
    const radians = angle * Math.PI / 180
    const width = 4 * fraction
    const nx = -Math.sin(radians) * width, ny = Math.cos(radians) * width
    upper.push(`${(x + nx).toFixed(1)},${(y + ny).toFixed(1)}`)
    lower.push(`${(x - nx).toFixed(1)},${(y - ny).toFixed(1)}`)
  }
  return {
    echoes,
    path: `M${upper.join(' L')} L${lower.reverse().join(' L')} Z`,
    opacity: smoothInterval(now, launch, launch + .035) * (1 - smoothInterval(at, land, land + .105)),
  }
}

const openingSeal = computed(() => !cardsOnly.value && !!cast.value && onSeats.value && !routes.value.length)
const selfCast = computed(() => !onSeats.value && !!cast.value && !routes.value.length && !releaseOnly.value)
const landings = computed(() => duel.value ? [targetPosition.value] : selfCast.value ? [] :
  routes.value.length || onSeats.value ? routes.value : [props.kind === 'skill' ? props.from : props.to])
// Stagger the flight and landing by the same amount, so the mark never precedes its projectile.
function targetOffset(i: number) {
  return props.reducedMotion || routes.value.length < 2 ? 0 : 0.035 * i / (routes.value.length - 1)
}
// One continuous emitter: the same brush first gathers beside the picture, travels
// along the public route, then yields to the seat mark. Never launch from an unknown target.
const flights = computed(() => {
  if (props.reducedMotion || props.defenseOf || !routes.value.length) return []
  const { release, arrival } = beats.value
  const base = showFace.value ? displayPoint.value : props.from
  const first = routes.value[0]!
  const d = Math.hypot(first.x - base.x, first.y - base.y)
  let start = showFace.value && (cast.value || combatPortrait.value) && d > 1
    ? { x: base.x + (first.x - base.x) / d * Math.min(51, d * .26), y: base.y + 15 } : base
  if (showFace.value && weaponPlay.value && slashVariant.value && faceSize.width.value) {
    const tip = bladeTipAt(slashVariant.value, release)
    const cropped = duel.value && faceSize.width.value <= 128 ? faceSize.width.value * .24 : 35
    const artHeight = faceSize.height.value - cropped
    const fit = Math.max(faceSize.width.value / 265, artHeight / 275)
    start = { x: base.x + (tip.x - 132.5) * fit, y: base.y - cropped / 2 + (tip.y - 137.5) * fit }
  }
  return routes.value.flatMap((end, i) => {
    const offset = targetOffset(i)
    const launch = release + offset, land = arrival + offset
    const v = props.approaching ? Math.min(p.value, land) : p.value
    const preparing = v <= launch, canGather = !!cast.value && i === 0
    const begin = showFace.value ? .275 : 0
    const fade = attackPlay.value ? .105 : .061
    if ((preparing && (!canGather || v <= begin)) || v >= land + fade || Math.hypot(end.x - start.x, end.y - start.y) < 10) return []
    const gathered = smoothInterval(v, begin, launch)
    const t = smoothInterval(v, launch, land)
    const head = flightPose(start, end, t)
    // Sample a short *time* behind the head; the tail catches up after arrival.
    const samples = Array.from({ length: 8 }, (_, j) => pointOnFlight(start, end,
      smoothInterval(v - (1 - j / 7) * .052, launch, land)))
    const path = samples.map((s, j) => `${j ? 'L' : 'M'}${s.x.toFixed(1)},${s.y.toFixed(1)}`).join(' ')
    // At the crest the brush projects closer to the lens. Preserve the
    // sampled arrival coordinates, including staggered and redirected casts.
    const depth = Math.sin(Math.PI*t)*Math.min(1,Math.hypot(end.x-start.x,end.y-start.y)/225)
    const depthScale = inkScale.value * mix(.91,.81,t)/(1-depth*.30)
    const ribbon = samples.map((sample,j) => {
      const u = j/(samples.length-1)
      const a = samples[Math.max(0,j-1)]!, b = samples[Math.min(samples.length-1,j+1)]!
      const angle = Math.atan2(b.y-a.y,b.x-a.x) + Math.PI/2
      const width = Math.sin(u*Math.PI*.86) * u * (attackPlay.value ? 10 : 8) * depthScale
      return { upper:`${sample.x+Math.cos(angle)*width},${sample.y+Math.sin(angle)*width}`,
        lower:`${sample.x-Math.cos(angle)*width*.52},${sample.y-Math.sin(angle)*width*.52}` }
    })
    const silhouette = 'M'+ribbon.map(s => s.upper).join(' L')+' L'+ribbon.reverse().map(s => s.lower).join(' L')+' Z'
    const opacity = (canGather ? gathered : smoothInterval(v, launch, launch + .031))
      * (1 - smoothInterval(v, land, land + .061))
    return [{ slot: i, preparing, ...head, path, silhouette, depthScale, travel:t, opacity,
      wake: attackPlay.value || props.kind === 'missile' ? attackWake(start, end, v, launch, land) : undefined,
      scale: (canGather ? mix(.26, .68, gathered) : .68) * depthScale,
      pose: (canGather ? gathered * .48 : 0) + (canGather ? .52 : 1) * t }]
  })
})

// These coordinates belong to the illustration window, including its lift and rotation.
// Shoulder, voice and blade strokes have different origins in the original painting.
const portraitStamp = computed(() => {
  if (!selfCast.value && !weaponPlay.value) return undefined
  const move = slashVariant.value
  const blade = weaponPlay.value || move === 'tear' || move === 'blood-blade'
  const start = props.reducedMotion ? .43 : blade ? .495 : .31
  if (p.value < start) return undefined
  const pose = props.reducedMotion ? 1 : smoothInterval(p.value, start, blade ? .76 : .78)
  const handoff = weaponPlay.value && !props.reducedMotion
    ? 1 - .8 * smoothInterval(p.value, beats.value.release, beats.value.release + .115) : 1
  // An attack's blade hands off to the projectile. A self-cast's stroke is
  // the final effect itself and remains fully inked at the held result pose.
  const fadeBlade = weaponPlay.value && !props.reducedMotion
  const opacity = smoothInterval(p.value, start, start + (blade ? .09 : .13)) *
    (1 - smoothInterval(p.value, fadeBlade ? .78 : .89, fadeBlade ? .94 : 1)) * handoff
  if (articulatedCut.value && move) {
    // Stretch the two painted ends of the swish between sampled positions of the real blade.
    // On contact the tail catches the tip, leaving a shorter red afterimage or a steel glint.
    const headTime = Math.min(p.value, .755)
    const tailTime = Math.max(start, headTime - (move === 'counter' ? .105 : .15) + .085 * smoothInterval(p.value, .77, .92))
    const tail = bladeTipAt(move, tailTime), head = bladeTipAt(move, headTime)
    const counter = move === 'counter', tear = move === 'tear'
    const a = counter ? { x: -47, y: 25 } : tear ? { x: -58, y: 31 } : { x: -61, y: 19 }
    const b = counter ? { x: 45, y: -34 } : tear ? { x: 62, y: -35 } : move === 'blood-blade' ? { x: 63, y: -37 } : { x: 60, y: -33 }
    const dx = head.x - tail.x, dy = head.y - tail.y
    const angle = (Math.atan2(dy, dx) - Math.atan2(b.y - a.y, b.x - a.x)) * 180 / Math.PI
    const scale = Math.hypot(dx, dy) / Math.hypot(b.x - a.x, b.y - a.y)
    return { pose, opacity, transform: `translate(${tail.x} ${tail.y}) rotate(${angle}) scale(${scale}) translate(${-a.x} ${-a.y})` }
  }
  const scale = (move === 'roar' ? .64 : blade ? .92 : .88) * (props.reducedMotion ? 1 : mix(.86, 1, pose))
  if (move === 'roar') return { pose, opacity, transform: `translate(69 35) scale(${-scale} ${scale})` }
  const anchor = blade ? '70 83' : '70 89'
  return { pose, opacity, transform: `translate(${anchor}) ${blade ? 'rotate(52) ' : ''}scale(${scale})` }
})
function markStart(i: number) {
  if (!released.value) return 0
  return routes.value.length ? beats.value.arrival + targetOffset(i) : beats.value.release
}
function markPose(i: number) {
  const start = markStart(i)
  if (props.reducedMotion) return 1
  return smoothInterval(p.value, start, start + (released.value ? .088 : .29))
}
const localProgress = computed(() => markPose(0))
const spendingHeal = computed(() => props.kind === 'heal' && /^[-−]/.test(props.label || ''))
const dropletTransform = computed(() => {
  if (props.reducedMotion) return undefined
  const t = smooth(localProgress.value)
  return spendingHeal.value
    ? `translate(0,${-18 * (1 - t)}) scale(${1 - 0.72 * t})`
    : `translate(0,${20 - 32 * t})`
})
const stamps = computed(() => {
  if (props.placedStatus || props.approaching || blocked.value || props.avoided || props.verdict) return []
  return landings.value.flatMap(({ x, y }, i) => {
    const start = markStart(i)
    if (p.value < start) return []
    const pose = markPose(i)
    const scale = inkScale.value * (props.reducedMotion ? .96 : mix(.86, 1.04, pose))
    const opacity = smoothInterval(p.value, start, start + .058)
      * (1 - smoothInterval(p.value, .93, 1))
    return [{ transform: `translate(${x},${y}) scale(${scale})`, opacity, pose }]
  })
})
const lightBlock = computed(() => {
  if (!blocked.value) return undefined
  const slot = routes.value[0]
  if (!slot) return undefined
  const point = duel.value
    ? { x: targetPosition.value.x + sourceSide.value * duelWidth.value * .46 * (1 - .28 * retreat.value), y: targetPosition.value.y }
    : slot
  const arrival = props.defenseOf ? .27 : beats.value.arrival
  const impact = smoothInterval(p.value, arrival, Math.min(.97, arrival + .10))
  const opacity = smoothInterval(p.value, props.defenseOf ? .06 : .29, props.defenseOf ? .19 : .45) * (1 - smoothInterval(p.value, .96, 1))
  const scale = props.reducedMotion ? 1 : mix(.55, 1, smoothInterval(p.value, props.defenseOf ? .06 : .29, props.defenseOf ? .19 : .47))
  return { point, impact, opacity, scale, arrived: p.value >= arrival }
})
const burst = computed(() => {
  const v = props.reducedMotion ? 0.38 : easeOut(localProgress.value)
  return Array.from({ length: 9 }, (_, i) => {
    const r = 24 + (i % 3) * 4 + v * (13 + (i % 4) * 5)
    const a = (i * 40 + 16) * Math.PI / 180
    return { x: Math.cos(a) * r, y: Math.sin(a) * r, deg: i * 40 + 16 }
  })
})
</script>

<template>
  <div v-if="!cast?.ruleOnly || publicCard"
    class="tabletop-fx" data-testid="tabletop-play-fx" aria-hidden="true"
    :data-reduced-motion="reducedMotion || undefined" :data-target-mode="targetMode" :data-hold="hold"
    :data-placed-status="placedStatus" :data-shield-placement="placedStatus === 'Shield' || undefined" :data-kind="kind" :data-avoided="avoided || undefined" :data-phase="phase" :data-motion="cast?.motion" :data-glyph="cast?.glyph"
    :data-opening="cast?.opening" :data-skill-stage="skillStage" :data-progress="p.toFixed(3)" :style="paint"
  >
    <div v-for="face in faces" :key="face.id" :ref="face.source ? setSourceFace : undefined" class="tabletop-face"
      :class="face.source ? { 'tabletop-face--skill': kind === 'skill', 'tabletop-face--trigger': trigger, 'tabletop-face--signature': cast?.signature, 'tabletop-face--combat': combatPortrait, 'tabletop-face--swordsman': slashVariant } : 'tabletop-face--target'"
      :data-stage-portrait="!face.source || combatPortrait || (cast && cardImageUrl) ? face.id : undefined"
      :data-duel-card="duel ? (face.source ? 'source' : 'target') : undefined"
      :data-role="face.source ? undefined : targetRole"
      :data-combat-actor="face.source && combatPortrait ? sourceRole : undefined" :data-in-form="face.accent ? '' : undefined"
      :style="[face.source ? faceStyle : targetStyle, { '--form-accent': face.accent }]">
      <FormPortraitGlow :accent="face.accent" :animate="!reducedMotion" />
      <template v-if="face.source">
      <CombatVerdictStamp v-if="replyVerdict && !defenseOf && p >= .12" :verdict="replyVerdict" />
      <small v-if="combatSides" class="tabletop-side tabletop-side--attacker" data-testid="combat-source-role">{{ kind === 'counter' || defenseOf?.kind === 'counter' || verdict?.title.includes('应战') ? '应战方' : '进攻方' }}</small>
      <BerserkerSlashPortrait v-if="slashVariant" class="tabletop-face__actor" :src="combatPortrait || berserkerArt"
        :progress="p" :variant="slashVariant" :reduced="reducedMotion" />
      <img v-else-if="verdict && combatPortrait" class="tabletop-face__art" data-testid="tabletop-card-art" :src="combatPortrait" alt="" draggable="false">
      <SkillPortraitMotion v-else-if="combatPortrait" class="tabletop-face__actor" :src="combatPortrait" :motion="placedStatus ? 'ward' : 'cut'"
        :progress="p" :reduced="reducedMotion" />
      <SkillPortraitMotion v-else-if="cardImageUrl" :src="cardImageUrl" :motion="cast?.motion" :glyph="cast?.glyph"
        :progress="p" :reduced="reducedMotion" />
      <div v-else class="tabletop-face__crest"><ElementGlyph :element="element || ''" /></div>
      <svg v-if="portraitStamp" class="tabletop-face__local-ink" :viewBox="articulatedCut ? '0 0 265 275' : '0 0 140 150'"
        :preserveAspectRatio="articulatedCut ? 'xMidYMid slice' : 'xMidYMid meet'" fill="none" aria-hidden="true">
        <g class="tabletop-fx__stamp" data-anchor="portrait" :transform="portraitStamp.transform" :opacity="portraitStamp.opacity">
          <SkillCastingInk :motion="cast?.motion || 'cut'" :glyph="cast?.glyph || ''"
            :skill-id="weaponPlay ? 'berserker_' + kind : skillId" :element="element || cast?.element"
            :progress="portraitStamp.pose" :traced-blade="articulatedCut" :reduced="!!reducedMotion" />
        </g>
      </svg>
      <svg class="tabletop-face__edge" viewBox="0 0 140 178" preserveAspectRatio="none" fill="none">
        <path d="M1 53V10Q1 1 10 1h76M139 109v59q0 9-9 9H81" stroke="var(--face-light)" stroke-width="2"/>
        <path d="M2 66V12Q2 3 11 3h45M138 129v38q0 8-9 8h-23" stroke="var(--face-ink)" stroke-width="1.2"/>
        <g v-if="cast?.signature" class="tabletop-face__plumes" transform="translate(0,-15)">
          <g v-for="side in ['left', 'right']" :key="side" :transform="side === 'right' ? 'translate(140 0) scale(-1 1)' : undefined">
            <path d="M1 97Q5 117 16 129L9 126Q16 137 31 141L17 139Q23 145 35 148Q11 146 2 134Z"
              fill="var(--face-ink)" stroke="var(--face-shadow)" stroke-width="1.3" stroke-linejoin="round"/>
            <path d="M2 105Q4 126 20 138Q8 132 4 123ZM7 132Q16 142 28 145Q13 143 7 132Z" fill="var(--face-light)"/>
          </g>
        </g>
      </svg>
      <span v-if="element" class="tabletop-face__seal"><ElementGlyph :element="element" /></span>
      <div v-if="label || combatPortrait" class="tabletop-face__caption">
        <img v-if="combatPortrait && cardImageUrl && !publicCard" class="tabletop-face__played-art" data-testid="tabletop-played-card" :src="cardImageUrl" alt="" draggable="false">
        <small v-if="combatPortrait" class="tabletop-face__action"><span v-if="sourceName" class="portrait-name">{{ sourceName }}</span><i v-if="sourceName"> · </i>{{ actionName }}</small>
        <small v-else-if="skillStage === 'game-initial'"><span class="portrait-name">{{ sourceName }}</span> · 开局被动</small>
        <small v-else-if="sourceName" class="portrait-name">{{ sourceName }}</small>
        <strong v-if="label">{{ defenseOf?.label || label }}</strong>
        <template v-if="!publicCard && !defenseOf?.card">
          <span v-for="modifier in modifiers" :key="modifier" class="tabletop-face__modifier">{{ modifier }}</span>
        </template>
        <svg v-if="cast" class="tabletop-face__insignia" viewBox="0 0 24 24" aria-hidden="true">
          <path :d="MARK_GLYPHS[cast.glyph]" fill="currentColor" fill-rule="evenodd"/>
        </svg>
      </div>
      </template>
      <template v-else>
      <img v-if="targetArt" class="tabletop-face__art" data-testid="tabletop-target-art" :src="targetArt" alt="" draggable="false">
      <small v-if="combatSides" class="tabletop-side tabletop-side--defender" data-testid="combat-target-role">防守方</small>
      <CombatVerdictStamp v-if="defenseOf && replyVerdict && lightBlock?.arrived" :verdict="replyVerdict" />
      <CombatVerdictStamp v-else-if="verdict" :verdict="verdict" />
      <div class="tabletop-face__caption"><small v-if="!combatSides">目标</small><strong v-if="targetName" class="portrait-name">{{ targetName }}</strong></div>
      </template>
      <div v-if="placedStatus && face.id === targetPlayerId && p >= .18" class="placed-ward" :data-testid="placedStatus === 'Shield' ? 'shield-on-recipient' : 'status-on-recipient'"
        :style="{opacity: smoothInterval(p, .18, .38)}">
        <svg v-if="placedStatus === 'Shield'" viewBox="0 0 56 64" fill="none" aria-hidden="true"
          :style="{ transform: reducedMotion ? undefined : 'scale(' + (.72 + .28 * smoothInterval(p,.18,.42)) + ')' }">
          <path d="M28 3Q40 11 51 12V30Q50 48 28 60Q6 48 5 30V12Q17 11 28 3Z" fill="#204764dc" stroke="#ead196" stroke-width="2.5"/>
          <path d="M28 10Q37 16 44 17V30Q43 44 28 53Q13 44 12 30V17Q21 15 28 10Z" stroke="#adddec"/>
          <path d="m28 17 3 10 10 3-10 3-3 13-3-13-10-3 10-3Z" fill="#fcdfa8"/>
        </svg>
        <BattleMarkIcon v-else class="placed-status-glyph" kind="status" :mark-key="placedStatus" />
        <span class="placed-status-label">{{ label === '中毒' || label === '虚弱' ? '陷入' : '获得' }}{{ label }}</span>
      </div>
    </div>

    <template v-if="verdict && !duel">
      <div v-for="(point, i) in (onSeats ? targets : [to])" :key="i" class="tabletop-fx__seat-verdict"
        :style="{ left: point.x + 'px', top: point.y + 'px' }">
        <CombatVerdictStamp :verdict="verdict" />
      </div>
    </template>

    <div v-if="onSeats && label && !cardsOnly && !verdict" class="tabletop-fx__seat-label"
      :style="{ left: from.x + 'px', top: from.y + 'px', opacity: smoothInterval(p, 0, .12) * (1 - smoothInterval(p, .89, 1)) }">{{ label }}</div>

    <figure v-if="discardCards.length" class="tabletop-discard" data-testid="tabletop-discard" :style="{...printStyle, width: Math.min(focus.x * 1.65, Math.max(200, discardCards.length * 145)) + 'px'}">
      <figcaption>{{ sourceName }} · {{ label }}</figcaption>
      <div class="tabletop-discard__cards" :style="{'--discard-count': Math.min(discardCards.length, 7)}">
        <div v-for="(entry, index) in discardCards" :key="entry.key" class="tabletop-discard__card"
          :style="{'--discard-index': index}" :data-face="entry.hidden ? 'back' : 'front'" data-testid="discard-card">
          <div v-if="entry.hidden" class="tabletop-discard__back" aria-label="暗弃牌背" />
          <CardComponent v-else :card="entry.card" :art-url="entry.imageUrl" presentation-only test-id="discard-public-card" />
        </div>
      </div>
    </figure>
    <figure v-for="print in tablePrints" :key="print.entry.key" class="tabletop-public-cards"
      :class="{ 'prior-print': print.incoming }" :data-testid="print.incoming ? 'incoming-public-card' : 'tabletop-public-cards'"
      :data-public-card-reason="print.entry.reason" :data-public-card-key="print.entry.key" :style="print.style">
      <figcaption class="public-card-tab" :class="{'public-card-tab--detail': cardsOnly}">
        <span>{{ print.incoming ? '出牌' : placedStatus ? '放置' + label : defenseOf ? targetName + ' · 防御' : PUBLIC_CARD_REASON_LABEL[print.entry.reason] }}</span>
        <small v-if="cardsOnly && (sourceName || label)">{{ [sourceName, label].filter(Boolean).join(' · ') }}</small>
        <template v-if="print.incoming || !defenseOf">
          <small v-for="modifier in modifiers" :key="modifier" class="attack-card-modifier">{{ modifier }}</small>
        </template>
        <small v-if="!print.incoming && cardCount > 1">{{ cardIndex + 1 }} / {{ cardCount }}</small>
      </figcaption>
      <CardComponent :test-id="print.incoming ? undefined : 'tabletop-public-card'" :card="print.entry.card"
        :art-url="print.entry.imageUrl" :effective-type="print.entry.effectiveType" :effective-element="print.entry.effectiveElement"
        :effective-damage="print.entry.effectiveDamage" presentation-only />
    </figure>

    <svg v-if="!cardsOnly" class="tabletop-fx__ink" width="100%" height="100%" fill="none" aria-hidden="true">
      <defs>
        <g :id="inkId+'-projectile'">
          <ellipse rx="35" ry="26" fill="currentColor" opacity=".18" />
          <path d="M-72-11Q-50 4-33-8T0-5Q-16-3-31 0T-72-11ZM-54 14Q-38 9-24 12T3 1Q-6 16-23 17T-54 14Z" fill="currentColor" opacity=".85" />
          <circle r="12" fill="currentColor" stroke="#fff1be" stroke-width="1.8" />
          <ellipse rx="20" ry="7" transform="rotate(-34)" stroke="#ffe0aa" stroke-width="1.7" />
          <path d="m-8 0 8-5 9 5-9 5z" fill="#fff6df" />
        </g>
        <linearGradient :id="inkId+'-edge'" x1="15%" y1="0" x2="73%" y2="100%">
          <stop stop-color="#ffe0a8"/><stop offset=".27" stop-color="var(--fx-light)"/>
          <stop offset=".46" stop-color="var(--fx-ink)"/><stop offset=".54" stop-color="var(--fx-shadow)"/>
          <stop offset=".85" stop-color="var(--fx-ink)"/><stop offset="1" stop-color="var(--fx-light)"/>
        </linearGradient>
        <radialGradient :id="inkId+'-orb'" cx="35%" cy="25%" r="80%">
          <stop stop-color="#fffbe8"/><stop offset=".22" stop-color="#ffe0aa"/><stop offset=".43" stop-color="var(--fx-light)"/>
          <stop offset=".65" stop-color="var(--fx-ink)"/><stop offset="1" stop-color="var(--fx-shadow)"/>
        </radialGradient>
        <radialGradient :id="inkId+'-soft'">
          <stop stop-color="var(--fx-light)" stop-opacity=".72"/><stop offset=".4" stop-color="var(--fx-ink)" stop-opacity=".39"/>
          <stop offset="1" stop-color="var(--fx-ink)" stop-opacity="0"/>
        </radialGradient>
      </defs>
      <g v-if="openingSeal && cast" data-anchor="caster-opening" :transform="`translate(${from.x},${from.y - 10})`"
        :opacity="smoothInterval(p, 0, .13) * (1 - smoothInterval(p, .91, 1))">
        <g :transform="`scale(${reducedMotion ? .53 : .4 + .14 * smoothInterval(p, 0, .48)})`">
          <circle r="36" fill="var(--fx-shadow)" fill-opacity=".72" stroke="var(--fx-light)" stroke-width="2"/>
          <path d="M-40 0a40 40 0 0 1 24-37M40 0a40 40 0 0 1-24 37" stroke="var(--fx-ink)"
            stroke-width="4" stroke-linecap="round" :transform="reducedMotion ? undefined : `rotate(${smoothInterval(p, .08, .75) * 115})`"/>
          <path :d="MARK_GLYPHS[cast.glyph]" transform="translate(-23,-23) scale(1.9)" fill="var(--fx-light)" fill-rule="evenodd"/>
        </g>
      </g>
      <!-- Open brushstrokes leave the recipient's portrait visible throughout the flight. -->
      <g v-if="aimOpacity > 0" class="tabletop-fx__aim" :opacity="aimOpacity">
        <g v-for="(seat, i) in routes" :key="i" :transform="`translate(${seat.x},${seat.y})` + (inkScale === 1 ? '' : ` scale(${inkScale})`)">
          <path d="M-28-38Q-50-26-46-7Q-53-16-51-21Q-56 1-42 11Q-47-14-28-38ZM22 38Q47 26 46 7Q53 17 50 23Q57 1 42-10Q47 16 22 38Z"
            fill="currentColor" stroke="var(--fx-shadow)" stroke-width="2" paint-order="stroke" />
          <path d="M-37-28Q-51-13-44 2M34 28Q46 17 46 9" stroke="var(--fx-light)" stroke-width="1.7" stroke-linecap="round"/>
        </g>
      </g>
      <template v-for="flight in flights" :key="flight.slot">
        <g v-if="flight.wake" class="tabletop-fx__afterimages" :opacity="flight.wake.opacity">
          <path class="tabletop-fx__wake" :d="flight.wake.path" fill="currentColor" opacity=".30"/>
          <g v-for="echo in flight.wake.echoes" :key="echo.lag" class="tabletop-fx__afterimage"
            :transform="echo.transform" :opacity="echo.opacity">
            <path :d="slash.ink" fill="currentColor"/>
            <path :d="slash.edge" fill="var(--fx-light)" opacity=".64"/>
          </g>
        </g>
        <g v-if="flight.opacity > 0" :class="flight.preparing ? 'tabletop-fx__charge' : 'tabletop-fx__trail'" :opacity="flight.opacity">
          <g v-if="!flight.preparing">
            <path class="tabletop-fx__ribbon" :d="flight.silhouette" :fill="finish('edge')" opacity=".86"/>
            <path :d="flight.path" stroke="var(--fx-light)" :stroke-width="1.25*flight.depthScale" stroke-linecap="round" />
          </g>
          <g :class="{ 'tabletop-fx__slash-head': attackPlay }" :transform="`translate(${flight.x},${flight.y}) rotate(${flight.angle})`">
            <SkillCastingInk v-if="cast" :skill-id="skillId" :motion="cast.motion" :glyph="cast.glyph" :element="element || cast.element" :progress="flight.pose" :reduced="!!reducedMotion" :transform="`scale(${flight.scale})`" />
            <g v-else-if="family === 'strike'" :transform="`scale(${flight.depthScale},${flight.depthScale*(.75+.22*Math.sin(Math.PI*flight.travel))})`">
              <path :d="slash.ink" :fill="finish('edge')" stroke="var(--fx-shadow)" stroke-width="2" paint-order="stroke" />
              <path :d="slash.edge" fill="var(--fx-light)" />
            </g>
            <use v-else-if="family === 'missile' || family === 'magic'" :href="'#'+inkId+'-projectile'" :transform="`scale(${flight.depthScale})`" />
            <g v-else-if="family === 'heal'">
              <path d="M-22 0Q-1-17 6-7C17 5 5 15-4 9Z" fill="currentColor" stroke="var(--fx-light)" stroke-width="1.8" />
            </g>
            <g v-else-if="family === 'resource' || family === 'form'">
              <path d="m-16 0 11-10h10L16 0 4 10h-9z" fill="currentColor" stroke="var(--fx-light)" stroke-width="2" />
              <path d="m-5-10 4 10-4 10M5-10 0 0l4 10" stroke="var(--fx-shadow)" />
            </g>
            <g v-else>
              <path d="M-22 0-5-4 0-16 4-4 18 0 4 4 0 16-5 4Z" fill="currentColor" />
              <path d="m-7 0 7-7 7 7-7 7z" fill="var(--fx-light)" />
            </g>
          </g>
        </g>
      </template>

      <!-- The same projectile has reached the near edge. Only the contact
           glint fades here; no second flight leaves either player. -->
      <g v-if="defenseOf && lightBlock && !reducedMotion && p < .34"
        :transform="`translate(${lightBlock.point.x},${lightBlock.point.y})`"
        :opacity="1 - smoothInterval(p, .27, .34)" data-testid="incoming-contact">
        <use v-if="defenseOf.kind === 'missile'" :href="'#'+inkId+'-projectile'"
          :color="pigments[defenseOf.element?.toLowerCase() || 'thunder']?.accent"
          :transform="`rotate(${sourceSide < 0 ? 22 : 158}) scale(${inkScale * (1 - lightBlock.impact * .68)})`" />
        <path v-else d="m-16 4 23-10-10 11z" fill="#fff0cf" />
      </g>
      <g v-if="lightBlock" :data-testid="(blockedByShield || kind === 'shield') ? 'field-shield-block' : 'holy-light-block'" :data-contact="lightBlock.arrived"
        :opacity="lightBlock.opacity" :transform="`translate(${lightBlock.point.x},${lightBlock.point.y})`">
        <g :transform="`scale(${lightBlock.scale * inkScale})`">
          <path d="M0-85Q32-64 55-62L49 9Q39 54 0 78Q-39 54-49 9L-55-62Q-32-64 0-85Z"
            :fill="(blockedByShield || kind === 'shield') ? '#8cdcff38' : '#ffdf9438'" :stroke="(blockedByShield || kind === 'shield') ? '#a9e6ff' : '#ffe6a1'" stroke-width="3.5"/>
          <path d="M0-72Q29-54 44-53L39 7Q30 43 0 63Q-30 43-39 7L-44-53Q-29-54 0-72Z"
            fill="#fff2bc18" stroke="#fff8d5" stroke-width="1.5"/>
          <path v-if="!blockedByShield && kind !== 'shield'" d="M-43 16Q-79-5-80-43L-61-24-69-47Q-44-29-43 16ZM43 16Q79-5 80-43L61-24 69-47Q44-29 43 16Z"
            fill="#ffefb1" opacity=".8"/>
          <path v-else d="M0-59 29-38 22 4 0 32-22 4-29-38Z M0-59V32M-29-38 0-19 29-38" fill="#89d7f033" stroke="#dbf7ff" stroke-width="3"/>
          <path v-if="!blockedByShield && kind !== 'shield'" d="m0-45 7 26 22 2-18 14 5 26-16 19-16-19 5-26-18-14 22-2z" fill="#fff8dd"/>
          <g v-if="lightBlock.arrived" :data-testid="(blockedByShield || kind === 'shield') ? 'field-shield-contact' : 'holy-light-contact'">
            <ellipse :rx="12 + lightBlock.impact * 42" :ry="18 + lightBlock.impact * 51"
              fill="none" stroke="#fff8df" :stroke-width="5 - lightBlock.impact * 3"
              :opacity="1 - lightBlock.impact * .85"/>
            <path v-for="i in 8" :key="i" d="M15 0 29-4 24 3Z" fill="var(--fx-light)"
              :opacity="1 - lightBlock.impact"
              :transform="`rotate(${i * 45}) translate(${lightBlock.impact * (reducedMotion ? 0 : 45)},0)`"/>
            <text v-if="!defenseOf" y="109" text-anchor="middle" fill="var(--sc-paper)" stroke="var(--sc-ink)" stroke-width="3"
              paint-order="stroke" font-size="18" font-weight="700">{{ (blockedByShield || kind === 'shield') ? '场上圣盾抵挡' : '圣光抵挡' }}</text>
          </g>
        </g>
      </g>
      <g v-for="(stamp, i) in stamps" :key="`s${i}`" class="tabletop-fx__stamp" :data-anchor="duel ? 'duel-target' : 'seat'" :transform="stamp.transform" :opacity="stamp.opacity">
        <ellipse v-if="!reducedMotion && kind !== 'miss'" :rx="26+stamp.pose*17" :ry="19+stamp.pose*12" :fill="finish('soft')" opacity=".76"/>
        <SkillCastingInk v-if="cast" :skill-id="skillId" :motion="cast.motion" :glyph="cast.glyph" :element="element || cast.element" :progress="stamp.pose" :reduced="!!reducedMotion" />
        <template v-else-if="family === 'ward'">
          <path d="M0-48Q19-35 37-36L32 2Q25 30 0 44Q-26 30-32 2L-37-36Q-19-35 0-48Z" :fill="finish('edge')" fill-opacity=".84" stroke="currentColor" stroke-width="4" />
          <path d="M0-42Q19-31 32-32L29-4 0 24ZM0-42V24L-27 4-32-31Q-13-33 0-42Z" fill="currentColor" fill-opacity=".35" />
          <path d="M0-39Q16-30 29-30L25 0Q21 21 0 35Q-19 22-25 0L-29-30Q-16-30 0-39Z" stroke="var(--fx-light)" stroke-width="1.6" />
          <path d="m0-28 5 18 15-1-12 8 1 12-9 14-8-14 1-12-13-8 15 1z" fill="var(--fx-light)" />
          <path v-if="kind === 'light'" d="M-27 11Q-55-1-57-28Q-46-16-38-16L-47-30Q-29-19-27 11ZM27 11Q55-1 57-28Q46-16 38-16L47-30Q29-19 27 11Z" fill="var(--fx-light)" stroke="var(--fx-shadow)" paint-order="stroke" stroke-width="2"/>
        </template>
        <template v-else-if="kind === 'hit'">
          <path d="m-54 33 24-23-20 3 35-21-6-16 18 9 38-31-18 30 19-4-23 16 12 13-21-7-31 26 10-24Z" fill="var(--fx-shadow)" stroke="currentColor" stroke-width="2.5" />
          <path d="M-53 39Q-4 7 47-44 17 0-22 26L-9 11Z" fill="var(--fx-light)" />
          <path d="m-22-37 7 8m39 50 9 6m-77-13 11-4" stroke="currentColor" stroke-width="3" />
        </template>
        <template v-else-if="kind === 'heal'">
          <g :transform="dropletTransform">
            <path d="M0-38C-5-23-24-4-24 10a24 24 0 0 0 48 0C24-4 5-23 0-38Z" :fill="finish('orb')" stroke="var(--fx-shadow)" stroke-width="2.6" />
            <path d="M17-3Q28 24 4 30Q-13 34-21 17Q2 28 12 11Q15 6 17-3Z" fill="var(--fx-shadow)" opacity=".68" />
            <path d="M-16 5Q-15-2-8-11" stroke="var(--fx-light)" stroke-width="3" stroke-linecap="round" />
          </g>
          <path v-if="spendingHeal" d="M-34-22Q-30 17 0 39Q31 16 35-22M-26-16Q-21 11 0 29" stroke="currentColor" stroke-width="3" />
          <path v-else d="M-43 10q1 28 31 34M44 8Q42 34 16 43" stroke="currentColor" stroke-width="2" />
        </template>
        <template v-else-if="kind === 'miss'">
          <path d="M-40-19q34-13 67-4M-47-2q28-11 54-7M-33 15q35-13 56-10" stroke="currentColor" stroke-linecap="round" stroke-width="3.5" />
          <path d="m17-29 16 4-12 9M11 0l16 4-13 10" stroke="var(--fx-light)" stroke-width="2" />
        </template>
        <g v-else-if="specialAction" :data-special-ink="specialAction" :transform="`scale(${.85+stamp.pose*.15})`">
          <g v-if="specialAction === 'buy'" :transform="`rotate(${12-17*stamp.pose})`">
            <rect x="-26" y="-27" width="45" height="57" rx="4" fill="var(--fx-shadow)" stroke="var(--fx-ink)" stroke-width="1.6"/>
            <rect x="-17" y="-32" width="42" height="57" rx="4" :fill="finish('edge')"/>
            <path d="M4-21 15-4 4 12-7-4Z" fill="var(--fx-shadow)"/>
            <path d="M4-13 10-4 4 5-2-4Z" fill="var(--fx-light)"/>
          </g>
          <g v-else-if="specialAction === 'synthesize'">
            <path d="M-23-22H23L18 2Q14 15 3 16V26L16 31H-16L-3 26V16Q-18 13-20-2ZM-21-17H-36Q-36 3-18 7M21-17H36Q36 3 18 7"
              :fill="finish('edge')" stroke="var(--fx-shadow)" stroke-width="2.3"/>
            <path d="M-16-16Q0-20 16-16L14-12Q0-16-15-12Z" fill="var(--fx-light)"/>
          </g>
          <g v-else :transform="`translate(0,${8-8*stamp.pose})`">
            <path d="M0-33 19-11 16 10 0 24-16 10-19-11Z" :fill="finish('edge')"/>
            <path d="M0-33-5-11 0 24 6-10Z" fill="var(--fx-light)" opacity=".80"/>
            <path d="M-28 10Q-22 25 0 31Q22 25 28 10" stroke="var(--fx-ink)" stroke-width="2.4"/>
          </g>
        </g>
        <template v-else-if="spellGlyph">
          <path d="M-31 21Q-52-12-19-29Q-40-9-31 21ZM28-22Q50 9 19 29Q39 8 28-22Z" fill="currentColor" stroke="var(--fx-shadow)" stroke-width="2" paint-order="stroke"/>
          <path :d="spellGlyph" transform="translate(-27,-27) scale(2.25)" fill="currentColor" stroke="var(--fx-shadow)" stroke-width="2" paint-order="stroke" fill-rule="evenodd"/>
          <path d="m19-27 2-8 3 6 7 2-6 3-3 7-2-7-6-2Z" fill="var(--fx-light)"/>
        </template>
        <template v-else-if="family === 'missile' || family === 'magic'">
          <circle r="15" fill="currentColor" stroke="var(--fx-shadow)" stroke-width="2.4" />
          <path d="M-33 19C-48 5 6-29 29-22C10-25-17-8-28 6C-36 17-29 18-17 15Q-28 22-33 19ZM30-14Q41-6 16 12Q34 3 37-7Z" fill="var(--fx-light)" stroke="var(--fx-shadow)" stroke-width="1.7" paint-order="stroke" />
          <path d="m-8 1 5-3 3-8 3 7 6 2-7 3-3 8-2-7Z" fill="var(--fx-light)" />
        </template>
        <template v-else>
          <path d="M-44 22Q-35 1 7-11Q-22-7-44 22ZM-24 29Q0 6 42-9Q24 6-24 29Z" fill="currentColor" stroke="var(--fx-shadow)" stroke-width="2" paint-order="stroke" />
          <path d="M-32 13Q-16-5 10-12Q-9-3-32 13ZM19 9Q33-4 48-10Q39-1 19 9Z" fill="var(--fx-light)" />
        </template>
        <g v-if="!reducedMotion && kind !== 'miss' && !(released && family === 'strike')">
          <path v-for="(spark, j) in burst" :key="j" d="m-4 0 4-1.6L7 0 0 1.6Z" :transform="`translate(${spark.x} ${spark.y}) rotate(${spark.deg})`" fill="currentColor" />
        </g>
      </g>
    </svg>
  </div>
</template>

<style scoped>
.prior-print {pointer-events:none;}
.placed-ward { position: absolute; inset: 25% 0 auto; display: grid; justify-items: center; gap: 3px; z-index: 4; pointer-events: none; }
.placed-ward svg { width: 36%; filter: drop-shadow(0 2px 5px #1c283e); }
.placed-ward .placed-status-glyph { width: 36%; height: auto; aspect-ratio: 1; }
.placed-ward .placed-status-label { background: var(--sc-surface); color: var(--sc-paper); border: 1px solid var(--sc-brass); border-radius: 3px; padding: 2px 8px; font-size: 13px; font-weight: 700; }

.tabletop-face__modifier { display: block; font-size: 11px; line-height: 1.25; color: var(--sc-ink); }

.tabletop-fx {
  position: absolute;
  inset: 0;
  z-index: 6;
  overflow: hidden;
  pointer-events: none;
  user-select: none;
  color: var(--fx-ink);
}
.tabletop-fx__ink { position: absolute; inset: 0; overflow: visible; }
.tabletop-public-cards {
  position: absolute; top: 0; left: 0; margin: 0;
  display: grid; justify-items: center;
  filter: drop-shadow(0 3px 5px #0b141c88);
}
.tabletop-public-cards :deep(.card-public-print) { width: 100%; height: auto; aspect-ratio: 1 / 1.40; }
.public-card-tab {
  display: flex; align-items: baseline; justify-content: center; gap: 6px;
  max-width: 100%; padding: 1px 12px 2px;
  border: 1px solid var(--sc-brass); border-bottom: 0; border-radius: 5px 5px 0 0;
  background: var(--sc-surface); color: var(--sc-paper);
  font: 700 12px/1.35 var(--sc-font-title);
}
.public-card-tab small { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; color: var(--sc-muted); font: 500 11px/1.2 var(--font-ui-body, sans-serif); }
.tabletop-fx__seat-verdict { position: absolute; width: 140px; height: 80px; transform: translate(-50%, -50%); }
.tabletop-fx__seat-label {
  position: absolute;
  transform: translate(-50%, 22px);
  max-width: 15em;
  padding: 3px 9px;
  border: 1px solid var(--fx-ink);
  border-radius: 3px;
  background: var(--sc-panel);
  color: var(--fx-light);
  font: 650 13px/1.3 var(--sc-font-title);
  text-align: center;
}
.tabletop-fx__charge, .tabletop-fx__trail, .tabletop-fx__stamp { filter: drop-shadow(0 1.5px 1px #17233885); }
.tabletop-face {
  position: absolute;
  top: 0;
  left: 0;
  width: 140px;
  height: 178px;
  overflow: hidden;
  isolation: isolate;
  border: 1px solid var(--sc-brass);
  border-radius: var(--sc-radius);
  background: linear-gradient(145deg, var(--face-light) 5%, var(--face-ink) 70%, var(--face-light));
  box-shadow: 0 0 0 1px var(--sc-ink), 0 5px 12px rgb(8 10 24 / 47%);
  transform-origin: center;
}
.tabletop-face--trigger { width: 118px; height: 150px; }
.tabletop-face--swordsman, .tabletop-face--combat { width: 158px; height: 192px; }
@media (max-height: 540px) {
  .tabletop-face--swordsman, .tabletop-face--combat { width: 134px; height: 162px; }
}
.tabletop-face[data-duel-card] {
  width: var(--duel-width);
  height: calc(var(--duel-width) * 1.22);
  container-type: inline-size;
}
.tabletop-face > .tabletop-face__actor, .tabletop-face__local-ink {
  position: absolute; top: 0; left: 0; width: 100%; height: calc(100% - 35px);
}
.tabletop-face__local-ink { z-index: 1; overflow: hidden; pointer-events: none; }
.tabletop-face--signature { box-shadow: 0 0 0 1px var(--sc-ink), 0 0 0 2px var(--face-ink), 0 5px 12px rgb(8 10 24 / 47%); }
.tabletop-face__art {
  position: absolute;
  inset: 0 0 auto;
  width: 100%;
  height: calc(100% - 27px);
  object-fit: cover;
  object-position: 50% 35%;
}
.tabletop-face__edge { position: absolute; inset: 0; z-index: 2; width: 100%; height: 100%; }
.tabletop-face__crest { position: absolute; inset: 21% 24% 37%; color: var(--face-shadow); opacity: .74; }
.tabletop-face__seal {
  position: absolute;
  z-index: 2;
  top: 0;
  right: 7px;
  display: grid;
  place-items: center;
  width: 23px;
  height: 29px;
  padding: 4px 3px 8px;
  color: var(--fx-light);
  background: var(--fx-shadow);
  clip-path: polygon(0 0, 100% 0, 100% 78%, 50% 100%, 0 78%);
}
.tabletop-face__seal::before {
  content: '';
  position: absolute;
  inset: 0 2px 3px;
  background: linear-gradient(163deg, var(--fx-ink) 8%, var(--fx-shadow) 75%);
  clip-path: inherit;
}
.tabletop-face__seal :deep(svg) { position: relative; filter: drop-shadow(0 1px .5px var(--fx-shadow)); }
.tabletop-face__caption {
  position: absolute;
  inset: auto 0 0;
  z-index: 3;
  display: flex;
  flex-direction: column;
  justify-content: center;
  align-items: flex-start;
  min-height: 40px;
  padding: 8px 8px 6px 9px;
  color: var(--sc-ink);
  background: var(--sc-page);
  clip-path: polygon(0 6px, 72% 3px, 100% 0, 100% 100%, 0 100%);
  text-align: left;
}
.tabletop-face[data-in-form] .tabletop-face__caption {
  background: var(--sc-panel);
  color: var(--sc-paper);
}
.tabletop-face[data-in-form] .tabletop-face__caption strong { text-shadow: none; }
.tabletop-face[data-in-form] .portrait-name { color: var(--portrait-name-color); }
.tabletop-face[data-in-form] .tabletop-face__modifier { color: var(--sc-gold); }
.tabletop-face__caption::before {
  content: '';
  position: absolute;
  inset: 0 0 auto;
  height: 8px;
  background: var(--sc-brass);
  clip-path: polygon(0 5px, 72% 2px, 100% 0, 100% 2px, 72% 4px, 0 7px);
}
.tabletop-face__caption:has(.tabletop-face__played-art) {
  min-height: 45px;
  padding-left: 58px;
}
.tabletop-face__played-art {
  position: absolute;
  left: 6px;
  bottom: 4px;
  width: 46px;
  height: 34px;
  object-fit: cover;
  object-position: center;
  border: 1px solid var(--face-shadow);
  border-radius: 3px;
}
.tabletop-face__caption small {
  position: relative;
  z-index: 1;
  margin-bottom: 2px;
  font: 650 11px/1.15 var(--font-ui-body, sans-serif);
  letter-spacing: .07em;
}
.tabletop-face__caption strong {
  position: relative;
  z-index: 1;
  font: 700 18px/1.12 var(--sc-font-title);
  text-shadow: none;
  overflow-wrap: anywhere;
}
.tabletop-face__action { display: flex; align-items: baseline; max-width: 100%; white-space: pre; }
.tabletop-face__action span { min-width: 0; overflow: hidden; text-overflow: ellipsis; }
.tabletop-face__action i { font-style: normal; }
.tabletop-face__insignia {
  position: absolute;
  right: -3px;
  bottom: -4px;
  width: 42px;
  height: 42px;
  transform: rotate(-12deg);
  color: var(--face-shadow);
  opacity: .13;
}
.tabletop-face--trigger .tabletop-face__caption { min-height: 35px; padding: 8px 6px 5px; }
.tabletop-face--trigger .tabletop-face__caption strong { font-size: 16px; }
.tabletop-face--trigger .tabletop-face__insignia { width: 34px; height: 34px; }
@container (max-width: 128px) {
  .tabletop-face__caption, .tabletop-face__caption:has(.tabletop-face__played-art) {
    min-height: 25cqw;
    padding: 5cqw 4cqw 3cqw;
  }
  .tabletop-face__caption:has(.tabletop-face__played-art) { padding-left: 30cqw; }
  .tabletop-face__played-art {
    width: 24cqw;
    height: 18cqw;
    left: 3cqw;
    bottom: 3cqw;
  }
  .tabletop-face__caption small { font-size: clamp(9px, 8cqw, 11px); letter-spacing: 0; }
  .tabletop-face__action { column-gap: 2px; }
  .tabletop-face__action i { display: none; }
  .tabletop-face__caption strong { font-size: clamp(12px, 12cqw, 16px); }
  .tabletop-face > .tabletop-face__actor,
  .tabletop-face > .tabletop-face__art,
  .tabletop-face__local-ink { height: calc(100% - 24cqw); }
  .tabletop-face__seal { width: 16cqw; height: 20cqw; right: 4cqw; padding: 0 1px 3px; }
}
</style>

<style scoped>
.tabletop-side { position: absolute; top: 8px; left: 8px; z-index: 12; display: block; padding: 3px 10px; font: 700 13px/1.45 var(--sc-font-title); letter-spacing: .08em; border: 1px solid var(--sc-line); border-radius: 2px; }
.tabletop-side--attacker { color: var(--sc-paper); background: color-mix(in srgb, var(--sc-red) 48%, var(--sc-ink)); border-left: 3px solid var(--bt-danger); }
.tabletop-side--defender { color: var(--sc-paper); background: color-mix(in srgb, var(--sc-blue) 48%, var(--sc-ink)); border-left: 3px solid color-mix(in srgb, var(--sc-blue) 65%, var(--sc-paper)); }
.tabletop-discard { position: absolute; margin: 0; z-index: 8; }
.tabletop-discard figcaption { width: fit-content; margin: 0 auto 16px; padding: 9px 22px; color: var(--sc-paper); background: var(--sc-surface); border: 1px solid var(--sc-brass); border-radius: var(--sc-radius); font: 700 16px/1.4 var(--sc-font-title); }
.tabletop-discard__cards { display: grid; grid-template-columns: repeat(var(--discard-count), minmax(0, 1fr)); justify-content: center; gap: 8px; }
.tabletop-discard__card { min-width: 0; aspect-ratio: 2 / 3; animation: discard-arrive calc(500ms * var(--stage-motion-scale, 1)) ease-out both; animation-delay: calc(min(var(--discard-index), 6) * 65ms * var(--stage-motion-scale, 1)); }
.tabletop-discard__card :deep(.game-card) { width: 100%; height: 100%; }
.tabletop-discard__back { width: 100%; height: 100%; background: url('/assets/card-back.webp') center / cover; border: 1px solid var(--sc-brass); border-radius: var(--sc-radius); box-shadow: 0 9px 20px #0008; }
@keyframes discard-arrive { from { opacity: 0; transform: translateY(55px) rotate(-8deg); } to { opacity: 1; transform: translateY(0) rotate(0); } }
@media (prefers-reduced-motion: reduce) { .tabletop-discard__card { animation: none; } }
.tabletop-fx[data-reduced-motion] .tabletop-discard__card { animation: none; }
</style>

<style scoped>
.public-card-tab--detail { order: 1; display: block; width: 100%; padding: 9px 12px; border: 1px solid var(--sc-brass); border-radius: 0 0 5px 5px; text-align: center; }
.public-card-tab--detail > span { display: none; }
.public-card-tab--detail small { display: block; white-space: normal; overflow: visible; text-overflow: clip; font-size: 14px; line-height: 1.5; }
</style>
