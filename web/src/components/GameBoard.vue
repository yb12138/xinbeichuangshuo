<script setup lang="ts">
import { onClickOutside } from '@vueuse/core'
import FormPortraitGlow from './FormPortraitGlow.vue'
import { toStagePx } from '../composables/useStageScale'
import { campPersistentEffects, seatPersistentEffects } from '../constants/persistentEffects'
import { FORM_DISPLAY, portraitForm } from '../constants/forms'
import { storeToRefs } from 'pinia'
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { useBattleFxStore } from '../stores/battlefx.store'
import { useBattleReviewStore } from '../stores/battleReview.store'
import { useInterruptStore } from '../stores/interrupt.store'
import { useSessionStore } from '../stores/session.store'
import { useSnapshotStore } from '../stores/snapshot.store'
import { useUiStore } from '../stores/ui.store'
import type { FieldCard, PlayerView, Prompt } from '../types/game'
import PlayerArea from './PlayerArea.vue'
import ActionPanel from './ActionPanel.vue'
import CardComponent from './CardComponent.vue'
import CoverCard from './card/CoverCard.vue'
import ExpansionTypeTile from './card/ExpansionTypeTile.vue'
import { EXCLUSIVE_GROUP_KEY, expansionGroupView } from '../constants/expansionZone'
import SkillDetailModal from './SkillDetailModal.vue'
import BattleZone from './BattleZone.vue'
import StatusEffectIcon from './StatusIcons/StatusEffectIcon.vue'
import BattleMarkIcon from './marks/BattleMarkIcon.vue'
import { seatCoverMarks, seatStatusMarks, seatTokenMarks } from '../constants/seatMarks'
import { COVER_MARKS } from '../constants/battleMarks'
import { useSubmitAction } from '../composables/useSubmitAction'
import { canPlayAsActiveMagic, useBattleInteractionState } from '../composables/useBattleInteractionState'
import StageOverlay from './StageOverlay.vue'
import DecisionDock from './DecisionDock.vue'
import SoundToggle from './SoundToggle.vue'
import PublicCardReader from './PublicCardReader.vue'
import { useBattleRecordStore } from '../stores/battleRecord.store'
import BattleTurnRecord from './BattleTurnRecord.vue'
import BattlePreferences from './BattlePreferences.vue'
import ConfirmRoomDissolve from './ConfirmRoomDissolve.vue'
import { usePresentationSettingsStore } from '../stores/presentationSettings.store'
import TutorialCoach from './TutorialCoach.vue'
import { useStageQueueStore } from '../stores/stageQueue.store'
import { characterArtSrc, playerArtSrc } from '../constants/characterArt'
import { useInteractionController } from '../composables/useInteractionController'
import {
  nextSkillTargets,
  requiredSkillDiscardCount,
  requiresExclusiveCardSelectionBeforeTarget,
  skillTargetBounds,
} from '../constants/skillFlowRules'
import {
  hasBlazeWitchFlameElementOverride,
  skillDiscardEffectiveElement,
} from '../constants/skillDisplayRules'

const turnBook = ref<InstanceType<typeof BattleTurnRecord>>()
const toolsNav = ref<HTMLElement>()
const toolsToggle = ref<HTMLButtonElement>()
const toolsOpen = ref(false)
onClickOutside(toolsNav, () => { toolsOpen.value = false }, { ignore: ['#stage-portal'] })
function closeBoardTools() {
  if (!toolsOpen.value) return
  toolsOpen.value = false
  toolsToggle.value?.focus()
}
const dissolveConfirmOpen = ref(false)
const sceneRecord = useBattleRecordStore()
const battleFxStore = useBattleFxStore()
const battleReviewStore = useBattleReviewStore()
const sessionStore = useSessionStore()
const snapshotStore = useSnapshotStore()
const interruptStore = useInterruptStore()
const uiStore = useUiStore()
const actions = useSubmitAction()
const presentation = usePresentationSettingsStore()
const stageQueue = useStageQueueStore()
const interaction = useInteractionController()
const {
  myPlayer: myAreaPlayer,
  myHand,
  myExclusiveCards,
  myPlayableCards,
  extraActionElementConstraint,
  isMyTurn,
  isPromptForMe,
  targetablePlayers,
  targetablePlayersForSkill,
  canTargetOpponent,
  cardMatchesExclusive,
} = useBattleInteractionState()

const {
  moraleChanges,
  moraleBurstRanking: rawMoraleBurstRanking,
} = storeToRefs(battleReviewStore)
const { drawBursts, initiatorFocus, turnBannerRequest } = storeToRefs(battleFxStore)

// 回合徽章（方案A，outimage/暗黑奇幻卡牌回合提示方案板.png）：行动者切换时从顶部牌堆下方滑出，
// 头像 + "狂战士 的回合" + "红阵营 · 全场第 12 回合"；只占顶部一窄条，不遮挡中央战斗链。
const TURN_BANNER_DURATION_MS = 800
const turnBanner = ref<{
  text: string
  subtitle: string
  portrait: string
  isMine: boolean
  visible: boolean
  camp: 'Red' | 'Blue' | ''
  id: number
}>({
  text: '',
  subtitle: '',
  portrait: '',
  isMine: false,
  visible: false,
  camp: '',
  id: 0,
})
const turnBannerPortraitFailed = ref(false)

let turnBannerTimer: ReturnType<typeof setTimeout> | null = null
const turnBannerTrigger = computed(() => turnBannerRequest.value)
watch(turnBannerTrigger, (request) => {
  if (turnBannerTimer) {
    clearTimeout(turnBannerTimer)
    turnBannerTimer = null
  }
  if (!request) {
    turnBanner.value = { ...turnBanner.value, visible: false }
    return
  }
  turnBannerPortraitFailed.value = false
  turnBanner.value = {
    text: request.text,
    subtitle: request.subtitle || '',
    portrait: characterArtSrc(request.roleId, request.form),
    isMine: !!request.isMine,
    visible: true,
    camp: request.camp,
    id: request.id,
  }
  turnBannerTimer = setTimeout(() => {
    turnBanner.value = { ...turnBanner.value, visible: false }
    turnBannerTimer = null
  }, TURN_BANNER_DURATION_MS)
})
const { roomPlayers, myPlayerId, myCamp } = storeToRefs(sessionStore)
const {
  currentPlayer: turnPlayerId,
  turnNumber,
  players,
  redMorale,
  blueMorale,
  redCups,
  blueCups,
  redGems,
  blueGems,
  redCrystals,
  blueCrystals,
  deckCount,
  characters,
} = storeToRefs(snapshotStore)
/**
 * 常驻停靠徽章：大徽章收起后，缩成紧凑款停在当前行动方的阵营条内侧，直到下次换人。
 * 由快照计算（不依赖换回合事件），刷新 / 重连后也能显示。
 */
const dockedTurnBadge = computed(() => {
  const pid = turnPlayerId.value
  const player = pid ? players.value[pid] : undefined
  if (!player || (player.camp !== 'Red' && player.camp !== 'Blue')) return null
  const roleId = String(player.role || '').trim()
  const roleName = (roleId && characters.value[roleId]?.name) || player.name || pid
  const isMine = !!myPlayerId.value && pid === myPlayerId.value
  return {
    camp: player.camp as 'Red' | 'Blue',
    text: isMine ? '你的回合' : roleName,
    sub: turnNumber.value > 0 ? `全场第 ${turnNumber.value} 回合` : '',
    portrait: playerArtSrc(player),
    isMine,
  }
})
const dockedTurnBadgePortraitFailed = ref(false)
watch(() => dockedTurnBadge.value?.portrait, () => {
  dockedTurnBadgePortraitFailed.value = false
})
const {
  presentedPrompt: currentPrompt,
  selectedHandIndexes,
  selectedFieldOptionIndexes,
  selectedTargets,
  promptCounterTarget,
  errorMessage,
  actionMode,
  magicSubChoice,
  selectedHandIndexForAction,
  skillMode,
  selectedSkill,
  skillTargetIds,
  skillDiscardHandIndexes,
  counterFlowStage,
} = storeToRefs(interruptStore)
/** 作用于整个阵营的持续效果（凋零：士气最低为 1），显示在该阵营士气旁。 */
const blueCampEffects = computed(() => campPersistentEffects(players.value, 'Blue'))
const redCampEffects = computed(() => campPersistentEffects(players.value, 'Red'))
function campEffectTitle(effect: { hint: string; sourceId: string }): string {
  const source = players.value[effect.sourceId]
  const who = source ? characters.value[source.role || '']?.name || source.name : ''
  return who ? `${effect.hint}（来源：${who}）` : effect.hint
}
const {
  skillModalCharacterId,
  skillModalAnchor,
  isGameEnded,
  gameEndMessage,
  gameEndSnapshot: uiGameEndSnapshot,
} = storeToRefs(uiStore)

// 我的手牌
const myHandEntries = computed(() => myPlayableCards.value.filter(item => item.source === 'hand'))
function isHandSelected(index: number) {
  return selectedHandIndexes.value.includes(index) || selectedHandIndexForAction.value === index || skillDiscardHandIndexes.value.includes(index)
}
const skillModalCharacter = computed(() => {
  const id = skillModalCharacterId.value
  return id ? (characters.value[id] ?? null) : null
})
type CoverCardEntry = {
  fieldIndex: number
  fieldCard: FieldCard
}

const myCoverCards = computed<CoverCardEntry[]>(() =>
  (myAreaPlayer.value?.field || [])
    .map((fc, fieldIndex) => ({ fc, fieldIndex }))
    .filter((entry): entry is { fc: FieldCard; fieldIndex: number } =>
      !!entry.fc && entry.fc.mode === 'Cover' && !!entry.fc.card
    )
    .map((entry) => ({
      fieldIndex: entry.fieldIndex,
      fieldCard: entry.fc
    }))
)

type CoverGroup = { key: string; label: string; entries: CoverCardEntry[] }

/** 盖牌按种类（effect）分组，保持首次出现的顺序。 */
const myCoverGroups = computed<CoverGroup[]>(() => {
  const groups = new Map<string, CoverGroup>()
  for (const entry of myCoverCards.value) {
    const key = entry.fieldCard.effect || 'Cover'
    let group = groups.get(key)
    if (!group) {
      group = { key, label: COVER_MARKS[key]?.label ?? coverEffectLabel(entry.fieldCard.effect), entries: [] }
      groups.set(key, group)
    }
    group.entries.push(entry)
  }
  return [...groups.values()]
})
const activeTeaching = computed(() => {
  const guide = sessionStore.tutorial
  if (!guide?.prompt_id || guide.prompt_id !== interruptStore.currentPrompt?.prompt_id ||
      interruptStore.promptGated || interruptStore.isSubmitting || !sessionStore.isConnected) return null
  return guide
})
const boardRootRef = ref<HTMLElement | null>(null)
const stageOverlayEnabled = computed(() => uiStore.stageOverlayEnabled)

const deckCounterRef = ref<HTMLElement | null>(null)
const showExpansionCards = ref(false)
const ELF_BLESSING_EFFECT = 'ElfBlessing'

const COVER_EFFECT_LABEL: Record<string, string> = {
  MagicBowCharge: '充能',
  SpiritCasterPower: '妖力',
  MoonDarkMoon: '暗月',
  ButterflyCocoon: '茧',
}

/**
 * 扩展区：立绘旁按种类列出「图标 + 数量」，悬停某一种时向右展开该种的牌。
 * 悬停为临时展开；点击图标固定；进入扩展区选牌时自动固定到可选的那一种。
 */
type ExpansionGroup = { key: string; label: string; count: number }

const expansionGroups = computed<ExpansionGroup[]>(() => {
  const groups: ExpansionGroup[] = []
  if (myExclusiveCards.value.length > 0) {
    groups.push({ key: EXCLUSIVE_GROUP_KEY, label: '专属牌', count: myExclusiveCards.value.length })
  }
  for (const group of myCoverGroups.value) {
    groups.push({ key: group.key, label: group.label, count: group.entries.length })
  }
  return groups
})

const expansionHoverGroup = ref<string | null>(null)
const expansionPinnedGroup = ref<string | null>(null)
let expansionHoverCloseTimer: ReturnType<typeof setTimeout> | null = null

/** 当前有可选盖牌的那一种（选牌时自动展开它）。 */
const expansionChoosingGroupKey = computed(() =>
  myCoverGroups.value.find((group) =>
    group.entries.some((entry) => isCoverSelectable(entry.fieldIndex) || isCoverSelected(entry.fieldIndex))
  )?.key ?? null
)

const expansionActiveGroupKey = computed<string | null>(() => {
  const keys = new Set(expansionGroups.value.map((group) => group.key))
  const pick = (key: string | null) => (key && keys.has(key) ? key : null)
  return (
    pick(expansionHoverGroup.value) ??
    pick(expansionPinnedGroup.value) ??
    (showExpansionCards.value ? pick(expansionChoosingGroupKey.value) ?? expansionGroups.value[0]?.key ?? null : null)
  )
})

const expansionActiveGroup = computed(
  () => expansionGroups.value.find((group) => group.key === expansionActiveGroupKey.value) ?? null
)
const expansionActiveCovers = computed(
  () => myCoverGroups.value.find((group) => group.key === expansionActiveGroupKey.value)?.entries ?? []
)
const expansionOpen = computed(() => expansionActiveGroupKey.value !== null)
const expansionIsPinned = computed(() => expansionPinnedGroup.value !== null || showExpansionCards.value)

function clearExpansionHoverTimer() {
  if (expansionHoverCloseTimer) {
    clearTimeout(expansionHoverCloseTimer)
    expansionHoverCloseTimer = null
  }
}

function onExpansionChipPointerEnter(event: PointerEvent, key: string) {
  // 触屏没有悬停，交给点击
  if (event.pointerType !== 'mouse') return
  clearExpansionHoverTimer()
  expansionHoverGroup.value = key
}

function onExpansionPointerLeave(event: PointerEvent) {
  if (event.pointerType !== 'mouse') return
  clearExpansionHoverTimer()
  // 稍作延迟：鼠标从图标移向展开的牌时会掠过一小段空隙
  expansionHoverCloseTimer = setTimeout(() => {
    expansionHoverGroup.value = null
    expansionHoverCloseTimer = null
  }, 220)
}

function onExpansionChipClick(key: string) {
  if (expansionPinnedGroup.value === key || (showExpansionCards.value && expansionActiveGroupKey.value === key)) {
    collapseExpansion()
    return
  }
  expansionPinnedGroup.value = key
}

function collapseExpansion() {
  clearExpansionHoverTimer()
  showExpansionCards.value = false
  expansionPinnedGroup.value = null
  expansionHoverGroup.value = null
}

/** 专属牌可打出：当前可用技能里有需要该专属牌的技能。 */
function isExclusivePlayable(card: { exclusive_skill1?: string; exclusive_skill2?: string }): boolean {
  const titles = [card.exclusive_skill1, card.exclusive_skill2].filter(Boolean)
  if (!titles.length) return false
  return snapshotStore.availableSkills.some((skill) => !skill.disabled && skill.require_exclusive && titles.includes(skill.title))
}

function coverEffectLabel(effect?: string): string {
  if (!effect) return '盖牌'
  return COVER_EFFECT_LABEL[effect] || '盖牌'
}

function playableIndexForBlessingCover(fieldIndex: number): number | null {
  const cover = myCoverCards.value.find((entry) => entry.fieldIndex === fieldIndex)
  if (!cover) return null
  if (cover.fieldCard.effect !== ELF_BLESSING_EFFECT) return null

  const blessingPlayableCards = myPlayableCards.value.filter((item) => item.source === 'blessing')
  if (blessingPlayableCards.length <= 0) return null

  const coverCardID = String(cover.fieldCard.card?.id || '').trim()
  if (!coverCardID) return null
  const playable = blessingPlayableCards.find((item) => String(item.card?.id || '').trim() === coverCardID)
  return playable?.index ?? null
}

const orderedPlayerIds = computed(() => {
  const ids: string[] = []
  const seen = new Set<string>()
  for (const p of roomPlayers.value) {
    if (players.value[p.id] && !seen.has(p.id)) {
      ids.push(p.id)
      seen.add(p.id)
    }
  }
  for (const id of Object.keys(players.value).sort()) {
    if (!seen.has(id)) {
      ids.push(id)
      seen.add(id)
    }
  }
  return ids
})

const turnOrderMap = computed(() => {
  const map: Record<string, number> = {}
  orderedPlayerIds.value.forEach((id, idx) => {
    map[id] = idx + 1
  })
  return map
})

const orderedBoardPlayers = computed(() =>
  orderedPlayerIds.value
    .map((id) => players.value[id])
    .filter((p): p is PlayerView => !!p)
)

const battleSeatPlayers = computed(() => orderedBoardPlayers.value.slice(0, 6))
// Prepare only the skins of seated roles so the first transformation can swap immediately.
const seatedFormArt = computed(() => {
  const roles = new Set(battleSeatPlayers.value.map(player => player.role))
  return Object.entries(FORM_DISPLAY)
    .filter(([, display]) => roles.has(display.role))
    .map(([form, display]) => characterArtSrc(display.role, form))
})
const battleSeatPositionByPlayerId = computed<Record<string, number>>(() => {
  const positions: Record<string, number> = {}
  battleSeatPlayers.value.forEach((player, index) => {
    positions[player.id] = index
  })
  return positions
})
const isHostInRoom = computed(() =>
  roomPlayers.value.some(p => p.id === myPlayerId.value && p.is_host)
)
const offlinePlayers = computed(() =>
  roomPlayers.value.filter(p => !p.is_bot && p.is_online === false)
)
const canHostTakeover = computed(() => isHostInRoom.value && offlinePlayers.value.length > 0)

type SoulLinkBindingDisplay = {
  text: string
  title: string
}

const soulLinkBindingDisplayByPlayer = computed(() => {
  const allPlayers = players.value ?? {}
  const bindings: Record<string, SoulLinkBindingDisplay> = {}
  const seen = new Set<string>()

  for (const player of Object.values(allPlayers) as PlayerView[]) {
    if (!player.field?.length) continue
    for (const fc of player.field) {
      if (fc.mode !== 'Effect' || fc.effect !== 'SoulLink') continue

      const sourceId = fc.source_id
      const ownerId = player.id
      if (!sourceId || !ownerId || sourceId === ownerId) continue

      const pairKey = [sourceId, ownerId].sort().join('|')
      if (seen.has(pairKey)) continue
      seen.add(pairKey)

      const sourceName = allPlayers[sourceId]?.name || sourceId
      const targetName = allPlayers[ownerId]?.name || ownerId
      const title = `灵魂链接：${sourceName} ↔ ${targetName}`
      bindings[sourceId] = {
        text: `灵链 ${compactSoulLinkTargetLabel(targetName)}`,
        title,
      }
      bindings[ownerId] = {
        text: `灵链 ${compactSoulLinkTargetLabel(sourceName)}`,
        title,
      }
    }
  }

  return bindings
})

function compactSoulLinkTargetLabel(name: string): string {
  const trimmed = String(name || '').trim()
  if (!trimmed) return '未知目标'
  return trimmed.length > 8 ? `${trimmed.slice(0, 8)}…` : trimmed
}

// === 双人关联连线（保留挑衅等需要可视化连线的关系效果）===
const LINK_EFFECT_COLORS: Record<string, string> = {
  HeroTaunt: 'rgba(220, 38, 38, 1)',
}

const LINK_EFFECT_STROKE: Record<string, { opacity: number; strokeWidth: number }> = {
  HeroTaunt: { opacity: 0.58, strokeWidth: 2 },
}

const LINK_EFFECT_INFO: Record<string, { label: string; description: string }> = {
  HeroTaunt: { label: '挑衅', description: '该玩家在下回合必须且只能主动攻击勇者，否则跳过该阶段' },
}

type LinkLine = {
  id: string
  path: string
  color: string
  strokeOpacity: number
  strokeWidth: number
  effect: string
  midX: number
  midY: number
  label: string
  description: string
}

const linkLines = ref<LinkLine[]>([])

function buildLinkPath(x1: number, y1: number, x2: number, y2: number): string {
  const mx = (x1 + x2) / 2
  const my = (y1 + y2) / 2
  const dist = Math.hypot(x2 - x1, y2 - y1)
  const offset = Math.min(dist * 0.3, 60)
  return `M ${x1} ${y1} Q ${mx} ${my - offset} ${x2} ${y2}`
}

function rebuildLinkLines() {
  const root = boardRootRef.value
  if (!root) { linkLines.value = []; return }

  const allPlayers = players.value
  if (!allPlayers) { linkLines.value = []; return }

  const rootRect = root.getBoundingClientRect()
  const seen = new Set<string>()
  const lines: LinkLine[] = []

  for (const player of Object.values(allPlayers) as PlayerView[]) {
    if (!player.field?.length) continue
    for (const fc of player.field) {
      if (fc.mode !== 'Effect' || !LINK_EFFECT_COLORS[fc.effect]) continue
      const sourceId = fc.source_id
      const ownerId = player.id
      if (!sourceId || sourceId === ownerId) continue

      const pairKey = [sourceId, ownerId].sort().join('|') + '|' + fc.effect
      if (seen.has(pairKey)) continue
      seen.add(pairKey)

      const srcEl = root.querySelector<HTMLElement>(`[data-player-anchor="${sourceId}"]`)
      const tgtEl = root.querySelector<HTMLElement>(`[data-player-anchor="${ownerId}"]`)
      if (!srcEl || !tgtEl) continue

      const srcRect = srcEl.getBoundingClientRect()
      const tgtRect = tgtEl.getBoundingClientRect()
      const x1 = toStagePx(srcRect.left + srcRect.width / 2 - rootRect.left)
      const y1 = toStagePx(srcRect.top + srcRect.height / 2 - rootRect.top)
      const x2 = toStagePx(tgtRect.left + tgtRect.width / 2 - rootRect.left)
      const y2 = toStagePx(tgtRect.top + tgtRect.height / 2 - rootRect.top)

      const info = LINK_EFFECT_INFO[fc.effect]
      const stroke = LINK_EFFECT_STROKE[fc.effect] ?? { opacity: 0.22, strokeWidth: 1.5 }
      lines.push({
        id: pairKey,
        path: buildLinkPath(x1, y1, x2, y2),
        color: LINK_EFFECT_COLORS[fc.effect]!,
        strokeOpacity: stroke.opacity,
        strokeWidth: stroke.strokeWidth,
        effect: fc.effect,
        midX: (x1 + x2) / 2,
        midY: (y1 + y2) / 2,
        label: info?.label ?? fc.effect,
        description: info?.description ?? '',
      })
    }
  }

  linkLines.value = lines
}

function refreshLinkLinesSoon() {
  nextTick(() => rebuildLinkLines())
}

watch(
  () => {
    const allPlayers = players.value
    if (!allPlayers) return ''
    return Object.values(allPlayers)
      .map((p: PlayerView) => (p.field || []).filter(fc => fc.mode === 'Effect' && LINK_EFFECT_COLORS[fc.effect]).map(fc => `${p.id}:${fc.effect}:${fc.source_id}`).join(','))
      .join('|')
  },
  () => refreshLinkLinesSoon(),
  { immediate: true }
)

type PlayerAnchorSlot = 'left' | 'right' | 'table'

function playerAnchorClasses(playerId: string, slot: PlayerAnchorSlot) {
  const focus = initiatorFocus.value
  const active = !!focus && focus.playerId === playerId
  return {
    'player-anchor-wrap--focus-active': active,
    [`player-anchor-wrap--focus-slot-${slot}`]: active,
    [`player-anchor-wrap--focus-side-${focus?.side || 'right'}`]: active,
    [`player-anchor-wrap--focus-mode-${focus?.mode || 'attack'}`]: active
  }
}

const PLAYER_STATUS_EFFECT_LABEL: Record<string, string> = {
  Shield: '圣盾',
  Poison: '中毒',
  Weak: '虚弱',
  SealFire: '火封印',
  SealWater: '水封印',
  SealEarth: '地封印',
  SealWind: '风封印',
  SealThunder: '雷封印',
  FiveElementsBind: '五系束缚',
  Stealth: '潜行',
  PowerBlessing: '威力赐福',
  SwiftBlessing: '迅捷赐福',
  BardEternalMovement: '永恒乐章',
  RoseCourtyard: '血蔷薇庭院',
  HeroTaunt: '挑衅',
  SoulLink: '灵魂链接',
  BloodSharedLife: '同生共死',
}

const ROSE_COURTYARD_EFFECT = 'RoseCourtyard'

const HIDDEN_MY_FIELD_EFFECTS = new Set<string>([
  'FighterHundredDragonLock',
])

const SEAL_FIELD_EFFECTS = new Set<string>([
  'SealFire',
  'SealWater',
  'SealEarth',
  'SealWind',
  'SealThunder',
])

const SEAL_FIELD_EFFECT_PROMPT_LABELS: Record<string, string> = {
  SealFire: '火之封印',
  SealWater: '水之封印',
  SealEarth: '地之封印',
  SealWind: '风之封印',
  SealThunder: '雷之封印',
}

const BATTLE_STATUS_ICON_EFFECTS = new Set<string>([
  'Shield',
  'Poison',
  'Weak',
  'SealFire',
  'SealWater',
  'SealEarth',
  'SealWind',
  'SealThunder',
  'FiveElementsBind',
  'Stealth',
  'PowerBlessing',
  'SwiftBlessing',
  'BardEternalMovement',
  'RoseCourtyard',
  'HeroTaunt',
  'SoulLink',
  'BloodSharedLife',
])

const myStatusMaxHand = computed(() => {
  const maxHand = myAreaPlayer.value?.max_hand
  return typeof maxHand === 'number' && maxHand >= 0 ? maxHand : 0
})

const myStatusHandCount = computed(() => {
  const player = myAreaPlayer.value
  if (!player) return 0
  return player.hand?.length ?? player.hand_count ?? 0
})

const myStatusRoleName = computed(() => {
  const roleId = String(myAreaPlayer.value?.role || sessionStore.myCharRole || '').trim()
  if (!roleId) return ''
  return characters.value[roleId]?.name || roleId
})

const myStatusPortraitSrc = computed(() => characterArtSrc(myAreaPlayer.value?.role || sessionStore.myCharRole, myAreaPlayer.value?.form))

/** 自己的形态 / 持续效果 / 指示物：与座位卡同源，放在自己的立绘区里（盖牌由旁边的扩展区展示）。 */
const myStatusForm = computed(() => portraitForm(myAreaPlayer.value?.role, myAreaPlayer.value?.form))
const myStatusPersistentEffects = computed(() => (myAreaPlayer.value ? seatPersistentEffects(myAreaPlayer.value) : []))
const myStatusTokens = computed(() => (myAreaPlayer.value ? seatTokenMarks(myAreaPlayer.value) : []))
const myStatusRoleId = computed(() => String(myAreaPlayer.value?.role || sessionStore.myCharRole || '').trim())
const myStatusHasSkills = computed(() => !!characters.value[myStatusRoleId.value]?.skills?.length)

const skillIntro = computed(() => {
  const guide = sessionStore.tutorial
  return guide?.step === 'review' && guide.skill_id && guide.prompt_id ? guide : null
})

// Dismissing one's own details (including toggling the portrait button) finishes
// the reading pause. Looking up another player leaves the same decision pending.
watch(skillModalCharacterId, (role, previous) => {
  const guide = skillIntro.value
  if (!role && previous === myStatusRoleId.value && guide?.prompt_id && sessionStore.isConnected) {
    actions.continueTutorial(guide.prompt_id)
  }
})

function openMySkillModal(event: MouseEvent) {
  const roleId = myStatusRoleId.value
  if (!roleId) return
  if (skillModalCharacterId.value === roleId) {
    uiStore.openSkillModal(null)
    return
  }
  const rect = (event.currentTarget as HTMLElement).getBoundingClientRect()
  uiStore.openSkillModal(roleId, {
    x: toStagePx(rect.left),
    y: toStagePx(rect.top),
    width: toStagePx(rect.width),
    height: toStagePx(rect.height),
  })
}

function roleNameForPlayer(player: PlayerView): string {
  const roleId = String(player.role || '').trim()
  return roleId ? (characters.value[roleId]?.name || roleId) : player.name
}

function handCountForPlayer(player: PlayerView): number {
  return player.hand?.length ?? player.hand_count ?? 0
}

function maxHandForPlayer(player: PlayerView): number {
  return typeof player.max_hand === 'number' && player.max_hand >= 0 ? player.max_hand : handCountForPlayer(player)
}

function battleStatusItemsForPlayer(player: PlayerView) {
  const items = new Map<string, { key: string; effect: string; label: string; count: number }>()
  for (const fc of player.field || []) {
    if (fc.mode !== 'Effect' || !fc.effect) continue
    if (HIDDEN_MY_FIELD_EFFECTS.has(fc.effect) || !BATTLE_STATUS_ICON_EFFECTS.has(fc.effect)) continue
    const label = SEAL_FIELD_EFFECT_PROMPT_LABELS[fc.effect] || PLAYER_STATUS_EFFECT_LABEL[fc.effect] || fc.effect
    const existing = items.get(fc.effect)
    if (existing) {
      existing.count += 1
    } else {
      items.set(fc.effect, {
        key: fc.effect,
        effect: fc.effect,
        label,
        count: 1,
      })
    }
  }
  return [...items.values()]
}

interface SeatMarkRow {
  kind: 'status' | 'cover' | 'token'
  key: string
  label: string
  hint: string
  /** "×2" / "2/3"；单个场上状态不显示。 */
  amount: string
}

/** 悬停展开面板：列出座位上全部标记的名称、数量与一句规则。 */
function seatMarkRowsFor(player: PlayerView): SeatMarkRow[] {
  const rows: SeatMarkRow[] = []
  for (const m of seatStatusMarks(player, HIDDEN_MY_FIELD_EFFECTS)) {
    rows.push({ kind: 'status', key: m.key, label: m.label, hint: m.hint, amount: m.count > 1 ? `×${m.count}` : '' })
  }
  for (const m of seatCoverMarks(player)) {
    rows.push({ kind: 'cover', key: m.key, label: m.label, hint: m.hint, amount: `×${m.count}` })
  }
  for (const m of seatTokenMarks(player)) {
    rows.push({ kind: 'token', key: m.key, label: m.label, hint: m.hint, amount: m.cap ? `${m.value}/${m.cap}` : `×${m.value}` })
  }
  return rows
}

const hoveredBattleSeatPlayerId = ref<string | null>(null)
const hoveredStatusRailPlayerId = ref<string | null>(null)

// 生成 15 个粒子的配置
const particleList = computed(() => Array.from({ length: 15 }, (_, i) => i))

// 获取每个粒子的随机动画属性（扩散角度、距离、大小、延迟）
function getRandomParticleStyle(): Record<string, string> {
  const angle = Math.random() * Math.PI * 2
  const distance = 40 + Math.random() * 80
  const tx = Math.cos(angle) * distance
  const ty = Math.sin(angle) * distance
  const size = 2 + Math.random() * 4
  const delay = Math.random() * 2
  const duration = 1.5 + Math.random() * 1.5

  return {
    '--tx': `${tx}px`,
    '--ty': `${ty}px`,
    '--animation-delay': `${delay}s`,
    '--animation-duration': `${duration}s`,
    width: `${size}px`,
    height: `${size}px`,
  }
}

const myFieldStatusItems = computed(() => {
  const field = myAreaPlayer.value?.field || []
  return field
    .filter((fc) => fc.mode === 'Effect' && fc.effect && !HIDDEN_MY_FIELD_EFFECTS.has(fc.effect))
    .map((fc, idx) => ({
      key: `${fc.effect}-${idx}`,
      effect: fc.effect,
      label: PLAYER_STATUS_EFFECT_LABEL[fc.effect] || fc.effect,
    }))
})

const roseCourtyardActive = computed(() =>
  Object.values(players.value ?? {}).some((player: PlayerView) =>
    player.field?.some((fc) => fc.mode === 'Effect' && fc.effect === ROSE_COURTYARD_EFFECT)
  )
)

// 行动选择 prompt 不触发 blur（已在 ActionPanel 内联展示）
const gameEndTitle = computed(() => {
  const winner = uiGameEndSnapshot.value?.winner
  if (winner === 'Red') return '红方胜利'
  if (winner === 'Blue') return '蓝方胜利'
  const msg = gameEndMessage.value || ''
  if (msg.includes('红方胜利')) return '红方胜利'
  if (msg.includes('蓝方胜利')) return '蓝方胜利'
  return '对局结束'
})
const gameEndSnapshot = computed(() => uiGameEndSnapshot.value)
const moraleBurstRanking = computed(() => rawMoraleBurstRanking.value.slice(0, 8))
const moraleChangesForReview = computed(() =>
  [...moraleChanges.value].sort((a, b) => b.timestamp - a.timestamp).slice(0, 12)
)
const gameEndReasonSummary = computed(() => {
  const snap = gameEndSnapshot.value
  if (!snap) return '未记录终局判定点'
  if (snap.endReasonKind === 'cups') return '星杯达到 5（资源胜利）'
  if (snap.endReasonKind === 'morale') return '士气归零（战斗胜利）'
  return '服务器结束事件'
})

function campLabel(camp?: string): string {
  return camp === 'Red' ? '红方' : camp === 'Blue' ? '蓝方' : '未知'
}

function isMagicBulletCard(cardIdx: number): boolean {
  const card = myPlayableCards.value.find(item => item.index === cardIdx)?.card
  return !!card && card.type === 'Magic' && card.name === '魔弹'
}

function moraleDeltaLabel(delta: number): string {
  return delta > 0 ? `+${delta}` : `${delta}`
}

const targetDebugEnabled = computed(() => {
  if (typeof window === 'undefined') return false
  const query = new URLSearchParams(window.location.search)
  return import.meta.env.DEV || query.has('debug') || query.has('debug_target')
})

function promptOptionsDebugSnapshot() {
  const options = currentPrompt.value?.options || []
  return options.map((option: any, idx: number) => ({
    idx,
    id: option?.id,
    label: String(option?.label || '').slice(0, 48)
  }))
}

function logTargetDebug(stage: string, payload?: Record<string, unknown>) {
  if (!targetDebugEnabled.value) return
  const data = {
    stage,
    me: myPlayerId.value,
    isMyTurn: isMyTurn.value,
    isPromptForMe: isPromptForMe.value,
    promptPresentationKind: currentPrompt.value?.presentation?.kind || '',
    actionMode: actionMode.value,
    skillMode: skillMode.value,
    selectedHandIndexForAction: selectedHandIndexForAction.value ?? -1,
    selectedTargets: [...selectedTargets.value],
    skillTargets: [...skillTargetIds.value],
    promptCounterTarget: promptCounterTarget.value,
    ...payload
  }
  console.log('[TargetDebug][GameBoard]', data)
  battleReviewStore.addLog(`[TargetDebug][GameBoard] ${stage}`)
}

type ActionHubOptionId = 'attack' | 'magic' | 'special' | 'cannot_act'

function normalizeActionHubOptionId(option: { id?: string; label?: string }): ActionHubOptionId | null {
  const id = String(option?.id || '').trim()
  if (id === 'attack' || id === 'magic' || id === 'special' || id === 'cannot_act') {
    return id
  }
  return null
}

function isActionSelectionPrompt(prompt: Prompt | null): boolean {
  if (!prompt) return false
  if (prompt.presentation?.kind !== 'action_hub') return false
  return (prompt.options || []).some((option: any) => normalizeActionHubOptionId(option) !== null)
}

const promptGuideContext = computed(() => {
  const p = currentPrompt.value
  if (!p || !isPromptForMe.value) return null
  if (isActionSelectionPrompt(p)) return null
  return p
})

type CocoonPromptMode = 'none' | 'confirm' | 'cards'
type CocoonPromptOption = {
  optionIndex: number
  fieldIndex: number
}

function parseCocoonFieldIndexFromLabel(label: string): number | null {
  const matched = String(label || '').match(/茧\[(\d+)\]/)
  if (!matched) return null
  const parsed = Number.parseInt(matched[1] || '', 10)
  if (!Number.isFinite(parsed) || parsed < 0) return null
  return parsed
}

function parseCocoonFieldIndexFromOption(option: any): number | null {
  const rawFieldIndex = option?.field_index
  if (rawFieldIndex !== undefined && rawFieldIndex !== null && rawFieldIndex !== '') {
    const parsed = Number.parseInt(String(rawFieldIndex), 10)
    if (Number.isFinite(parsed) && parsed >= 0) return parsed
  }
  return parseCocoonFieldIndexFromLabel(String(option?.label || ''))
}

const cocoonPromptContext = computed(() => {
  const p = promptGuideContext.value
  if (!p || !Array.isArray(p.options) || p.options.length === 0) {
    return {
      active: false,
      mode: 'none' as CocoonPromptMode,
      min: 0,
      max: 0,
      options: [] as CocoonPromptOption[],
      fieldToOptionIndex: {} as Record<number, number>
    }
  }

  const options: CocoonPromptOption[] = []
  for (let idx = 0; idx < p.options.length; idx++) {
    const option = p.options[idx]
    const fieldIndex = parseCocoonFieldIndexFromOption(option)
    if (fieldIndex === null) continue
    options.push({
      optionIndex: idx,
      fieldIndex
    })
  }
  if (options.length === 0) {
    return {
      active: false,
      mode: 'none' as CocoonPromptMode,
      min: 0,
      max: 0,
      options: [] as CocoonPromptOption[],
      fieldToOptionIndex: {} as Record<number, number>
    }
  }

  let mode: CocoonPromptMode = 'none'
  if (p.type === 'confirm') mode = 'confirm'
  if (p.type === 'choose_card' || p.type === 'choose_cards') mode = 'cards'
  if (p.presentation?.kind === 'card_picker') {
    mode = (Number.isFinite(p.max) ? p.max : 1) > 1 ? 'cards' : 'confirm'
  }
  if (mode === 'none') {
    return {
      active: false,
      mode,
      min: 0,
      max: 0,
      options: [] as CocoonPromptOption[],
      fieldToOptionIndex: {} as Record<number, number>
    }
  }

  const fieldToOptionIndex: Record<number, number> = {}
  for (const option of options) {
    if (fieldToOptionIndex[option.fieldIndex] === undefined) {
      fieldToOptionIndex[option.fieldIndex] = option.optionIndex
    }
  }

  return {
    active: true,
    mode,
    min: Math.max(1, Number.isFinite(p.min) ? p.min : 1),
    max: Math.max(1, Number.isFinite(p.max) ? p.max : 1),
    options,
    fieldToOptionIndex,
  }
})

const selectedCocoonFieldIndices = ref<number[]>([])

const promptNeedsCocoonGuide = computed(() => cocoonPromptContext.value.active)

type SpiritCasterPowerPromptOption = {
  optionIndex: number
  powerIndex: number
  fieldIndex: number
}

function numericPromptOptionId(optionId: unknown): number | null {
  const normalized = String(optionId ?? '').trim()
  if (!/^\d+$/.test(normalized)) return null
  const parsed = Number.parseInt(normalized, 10)
  if (!Number.isFinite(parsed) || parsed < 0) return null
  return parsed
}

function parseSpiritCasterPowerIndexFromLabel(label: string): number | null {
  const matched = String(label || '').match(/妖力\[(\d+)\]/)
  if (!matched) return null
  const parsed = Number.parseInt(matched[1] || '', 10)
  if (!Number.isFinite(parsed) || parsed < 0) return null
  return parsed
}

const spiritCasterPowerPromptContext = computed(() => {
  const p = promptGuideContext.value
  if (!p || !Array.isArray(p.options) || p.options.length === 0 || p.presentation?.card_source !== 'field') {
    return {
      active: false,
      min: 0,
      max: 0,
      options: [] as SpiritCasterPowerPromptOption[],
      fieldToOptionIndex: {} as Record<number, number>
    }
  }

  // 获取妖力盖牌列表，按 field 顺序排列
  const spiritCasterPowerEntries = myCoverCards.value.filter(entry => entry.fieldCard.effect === 'SpiritCasterPower')

  const options: SpiritCasterPowerPromptOption[] = []
  for (let idx = 0; idx < p.options.length; idx++) {
    const option = p.options[idx]
    const fieldIndexFromOption = numericPromptOptionId(option?.field_index)
    if (fieldIndexFromOption !== null && spiritCasterPowerEntries.some(entry => entry.fieldIndex === fieldIndexFromOption)) {
      options.push({
        optionIndex: idx,
        powerIndex: spiritCasterPowerEntries.findIndex(entry => entry.fieldIndex === fieldIndexFromOption),
        fieldIndex: fieldIndexFromOption
      })
      continue
    }

    const powerIndex = numericPromptOptionId(option?.id) ?? parseSpiritCasterPowerIndexFromLabel(String(option?.label || ''))
    if (powerIndex === null) continue
    // powerIndex 是妖力在 spiritCasterPowerEntries 中的索引
    if (powerIndex < 0 || powerIndex >= spiritCasterPowerEntries.length) continue
    const powerEntry = spiritCasterPowerEntries[powerIndex]
    if (!powerEntry) continue
    const fieldIndex = powerEntry.fieldIndex
    options.push({
      optionIndex: idx,
      powerIndex,
      fieldIndex
    })
  }
  if (options.length === 0) {
    return {
      active: false,
      min: 0,
      max: 0,
      options: [] as SpiritCasterPowerPromptOption[],
      fieldToOptionIndex: {} as Record<number, number>
    }
  }

  const fieldToOptionIndex: Record<number, number> = {}
  for (const option of options) {
    if (fieldToOptionIndex[option.fieldIndex] === undefined) {
      fieldToOptionIndex[option.fieldIndex] = option.optionIndex
    }
  }

  return {
    active: true,
    min: Math.max(1, Number.isFinite(p.min) ? p.min : 1),
    max: Math.max(1, Number.isFinite(p.max) ? p.max : 1),
    options,
    fieldToOptionIndex,
  }
})

const promptNeedsSpiritCasterPowerGuide = computed(() => spiritCasterPowerPromptContext.value.active)

const spiritCasterPowerGuideText = computed(() => {
  const ctx = spiritCasterPowerPromptContext.value
  if (!ctx.active) return ''
  return '请在扩展区点击对应妖力，完成后点击确认'
})

const promptNeedsElementalShotGuide = computed(() => {
  const p = promptGuideContext.value
  if (!p || !isPromptForMe.value) return false
  return p.presentation?.card_filter === 'magic_or_elf_blessing'
})

const promptNeedsCardSelectionGuide = computed(() => {
  const p = promptGuideContext.value
  if (!p || !isPromptForMe.value) return false
  return p.presentation?.card_filter === 'magic_or_elf_blessing'
})

const cocoonGuideText = computed(() => {
  const ctx = cocoonPromptContext.value
  const p = promptGuideContext.value
  if (!ctx.active) return ''
  if (p?.presentation?.card_filter === 'effect:MoonDarkMoon') {
    return '请在扩展区点击要展示并移除的同系闇月'
  }
  if (p?.presentation?.kind === 'card_picker' && p.presentation?.card_source === 'field') {
    return '请在扩展区点击对应盖牌，完成后点击确认'
  }
  if (ctx.mode === 'confirm') {
    return '请在扩展区点击对应的茧完成选择'
  }
  const selected = selectedCocoonFieldIndices.value.length
  if (ctx.min === ctx.max) {
    return `请在扩展区选择 ${ctx.min} 个茧（已选 ${selected}/${ctx.min}）`
  }
  return `请在扩展区选择茧（已选 ${selected}，需 ${ctx.min}-${ctx.max} 个）`
})

const canConfirmCocoonSelection = computed(() => {
  const ctx = cocoonPromptContext.value
  if (!ctx.active || ctx.mode !== 'cards') return false
  const n = selectedCocoonFieldIndices.value.length
  return n >= ctx.min && n <= ctx.max
})

/** 扩展区选牌时的提示：茧/闇月/妖力/元素射击都在扩展区里选。 */
const expansionChoosing = computed(() =>
  promptNeedsCocoonGuide.value || promptNeedsSpiritCasterPowerGuide.value || promptNeedsElementalShotGuide.value
)

const expansionSelectionHeader = computed(() => {
  if (!expansionChoosing.value) return null
  const p = promptGuideContext.value
  if (!p) return null
  const skillId = String(p.skill_id || '').trim()
  let title = ''
  if (skillId) {
    for (const character of Object.values(characters.value)) {
      const skill = character.skills?.find((s) => s.id === skillId)
      if (skill) {
        title = skill.title
        break
      }
    }
  }
  const bracket = (p.message || '').match(/【([^】]+)】/)?.[1] || ''
  const promptMessage = String(p.message || '').replace(/^【[^】]+】\s*[:：]?\s*/, '').trim()
  let selected = 0
  let max = 0
  let message = promptMessage
  if (promptNeedsCocoonGuide.value) {
    const ctx = cocoonPromptContext.value
    max = ctx.mode === 'cards' ? ctx.max : 0
    selected = selectedCocoonFieldIndices.value.length
    message = promptMessage || cocoonGuideText.value
  } else if (promptNeedsSpiritCasterPowerGuide.value) {
    const ctx = spiritCasterPowerPromptContext.value
    max = ctx.max > 1 ? ctx.max : 0
    selected = selectedFieldOptionIndexes.value.length
    message = promptMessage || spiritCasterPowerGuideText.value
  } else {
    message = promptMessage || '请点击手牌区或扩展区的法术牌/祝福牌完成元素射击消耗选择。'
  }
  return { title: title || bracket || '请选择', message, selected, max }
})

watch(
  () => expansionChoosing.value,
  (active, wasActive) => {
    if (wasActive && !active) collapseExpansion()
  }
)

watch(
  () => cocoonPromptContext.value.active,
  (active) => {
    selectedCocoonFieldIndices.value = []
    if (active) {
      showExpansionCards.value = true
    }
  }
)

watch(
  () => promptNeedsElementalShotGuide.value,
  (active) => {
    if (active) {
      showExpansionCards.value = true
    }
  }
)

watch(
  () => promptNeedsCardSelectionGuide.value,
  (active) => {
    if (active) {
      showExpansionCards.value = true
    }
  }
)

watch(
  () => promptNeedsSpiritCasterPowerGuide.value,
  (active) => {
    if (active) {
      showExpansionCards.value = true
    }
  }
)

watch(
  () => currentPrompt.value,
  () => {
    selectedCocoonFieldIndices.value = []
  }
)

const promptNeedsCardGuide = computed(() => {
  if (promptNeedsCocoonGuide.value) return false
  if (promptNeedsElementalShotGuide.value) return false
  if (promptNeedsCardSelectionGuide.value) return false
  if (promptNeedsSpiritCasterPowerGuide.value) return false
  const p = promptGuideContext.value
  if (!p) return false
  if (p.presentation?.card_filter === 'magic_or_elf_blessing') return true
  if (p.presentation?.card_source === 'proxy') return true
  if (promptHandOptionUIIndexSet().size > 0) return true
  if (p.presentation?.kind === 'card_picker') return true
  const optionIds = new Set((p.options || []).map((option: any) => String(option?.id || '')))
  return optionIds.has('counter') || optionIds.has('defend')
})

function isOverflowDiscardPrompt(prompt: Prompt | null): boolean {
  if (!prompt) return false
  if (prompt.presentation?.kind !== 'card_picker') return false
  const discardReason = String(prompt.presentation?.discard_reason || '').trim()
  if (discardReason) return discardReason === 'hand_overflow'
  return prompt.presentation?.card_filter === 'overflow_discard'
}

function parseOverflowDiscardCount(prompt: Prompt | null): number | null {
  if (!prompt || !isOverflowDiscardPrompt(prompt)) return null
  if (Number.isFinite(prompt.min) && Number.isFinite(prompt.max) && prompt.min > 0 && prompt.min === prompt.max) {
    return prompt.min
  }
  return null
}

const promptNeedsOverflowDiscardGuide = computed(() => {
  const p = promptGuideContext.value
  return isOverflowDiscardPrompt(p)
})

const overflowDiscardCount = computed(() => {
  const p = promptGuideContext.value
  return parseOverflowDiscardCount(p)
})

const overflowDiscardGuideText = computed(() => {
  const count = overflowDiscardCount.value
  if (count !== null) {
    return `你的手牌超过上限，请从下方手牌区选择 ${count} 张手牌弃置后继续。`
  }
  return '你的手牌超过上限，请从下方手牌区选择需要弃置的手牌后继续。'
})

function isCocoonCoverSelectable(fieldIndex: number): boolean {
  const ctx = cocoonPromptContext.value
  if (!ctx.active) return false
  return ctx.options.some((option) => option.fieldIndex === fieldIndex)
}

function isCocoonCoverSelected(fieldIndex: number): boolean {
  return selectedCocoonFieldIndices.value.includes(fieldIndex)
}

function isCoverSelectable(fieldIndex: number): boolean {
  const ctx = cocoonPromptContext.value
  if (ctx.active) {
    return isCocoonCoverSelectable(fieldIndex)
  }
  const powerCtx = spiritCasterPowerPromptContext.value
  if (powerCtx.active) {
    return powerCtx.options.some((option) => option.fieldIndex === fieldIndex)
  }
  // 元素射击：祝福盖牌根据 prompt.options 判断可选性
  if (currentPrompt.value?.presentation?.card_filter === 'magic_or_elf_blessing') {
    const cover = myCoverCards.value.find((entry) => entry.fieldIndex === fieldIndex)
    if (cover && cover.fieldCard.effect === ELF_BLESSING_EFFECT) {
      const coverCardID = String(cover.fieldCard.card?.id || '').trim()
      if (!coverCardID) return false
      const validCardIDs = new Set((currentPrompt.value?.options || []).map((o: any) => String(o?.card_id || '').trim()).filter(Boolean))
      return validCardIDs.has(coverCardID)
    }
  }
  const playableIndex = playableIndexForBlessingCover(fieldIndex)
  if (playableIndex === null) return false
  return isCardSelectableForAction(playableIndex)
}

function isCoverSelected(fieldIndex: number): boolean {
  const ctx = cocoonPromptContext.value
  if (ctx.active) {
    return isCocoonCoverSelected(fieldIndex)
  }
  const powerCtx = spiritCasterPowerPromptContext.value
  if (powerCtx.active) {
    const optionIndex = powerCtx.fieldToOptionIndex[fieldIndex]
    return optionIndex !== undefined && selectedFieldOptionIndexes.value.includes(optionIndex)
  }
  // 元素射击：祝福盖牌的选择状态
  if (currentPrompt.value?.presentation?.card_filter === 'magic_or_elf_blessing') {
    const cover = myCoverCards.value.find((entry) => entry.fieldIndex === fieldIndex)
    if (cover && cover.fieldCard.effect === ELF_BLESSING_EFFECT) {
      const playableIdx = playableIndexForBlessingCover(fieldIndex)
      if (playableIdx === null) return false
      return selectedHandIndexes.value.includes(playableIdx) ||
        selectedHandIndexForAction.value === playableIdx ||
        skillDiscardHandIndexes.value.includes(playableIdx)
    }
  }
  const playableIndex = playableIndexForBlessingCover(fieldIndex)
  if (playableIndex === null) return false
  return selectedHandIndexes.value.includes(playableIndex) ||
    selectedHandIndexForAction.value === playableIndex ||
    skillDiscardHandIndexes.value.includes(playableIndex)
}

function onCoverCardClick(fieldIndex: number) {
  const ctx = cocoonPromptContext.value
  const prompt = currentPrompt.value
  const isFieldCardPicker =
    prompt?.presentation?.kind === 'card_picker' &&
    prompt?.presentation?.card_source === 'field'
  if (ctx.active) {
    if (!isCocoonCoverSelectable(fieldIndex)) {
      const isFieldPicker = currentPrompt.value?.presentation?.card_source === 'field'
      if (isFieldPicker) {
        interruptStore.showError('当前步骤不可选择该闇月')
      } else {
        interruptStore.showError('当前步骤不可选择该茧')
      }
      return
    }

    if (ctx.mode === 'confirm') {
      const optionIndex = ctx.fieldToOptionIndex[fieldIndex]
      if (optionIndex === undefined) {
        interruptStore.showError('未找到对应茧选项，请重试')
        return
      }
      if (isFieldCardPicker) {
        selectedCocoonFieldIndices.value = [fieldIndex]
        interruptStore.setSelectedFieldOptionIndexes([optionIndex])
        return
      }
      interaction.submitOptionIndex(optionIndex)
      return
    }

    if (ctx.max <= 1) {
      interaction.submitOptionIndex(fieldIndex)
      return
    }

    const pos = selectedCocoonFieldIndices.value.indexOf(fieldIndex)
    if (pos >= 0) {
      selectedCocoonFieldIndices.value.splice(pos, 1)
      const selectedOptionIndexes = selectedCocoonFieldIndices.value
        .map((idx) => ctx.fieldToOptionIndex[idx])
        .filter((idx): idx is number => idx !== undefined)
      interruptStore.setSelectedFieldOptionIndexes(selectedOptionIndexes)
      return
    }
    if (selectedCocoonFieldIndices.value.length >= ctx.max) {
      interruptStore.showError(`最多只能选择 ${ctx.max} 个茧`)
      return
    }
    selectedCocoonFieldIndices.value.push(fieldIndex)
    selectedCocoonFieldIndices.value.sort((a, b) => a - b)
    {
      const selectedOptionIndexes = selectedCocoonFieldIndices.value
        .map((idx) => ctx.fieldToOptionIndex[idx])
        .filter((idx): idx is number => idx !== undefined)
      interruptStore.setSelectedFieldOptionIndexes(selectedOptionIndexes)
    }
    return
  }

  const powerCtx = spiritCasterPowerPromptContext.value
  if (powerCtx.active) {
    if (!powerCtx.options.some((option) => option.fieldIndex === fieldIndex)) {
      interruptStore.showError('当前步骤不可选择该妖力')
      return
    }
    const optionIndex = powerCtx.fieldToOptionIndex[fieldIndex]
    if (optionIndex === undefined) {
      interruptStore.showError('未找到对应妖力选项，请重试')
      return
    }
    interruptStore.setSelectedFieldOptionIndexes([optionIndex])
    return
  }

  // 元素射击：祝福盖牌直接计算可操作索引
  if (currentPrompt.value?.presentation?.card_filter === 'magic_or_elf_blessing') {
    const cover = myCoverCards.value.find((entry) => entry.fieldIndex === fieldIndex)
    if (cover && cover.fieldCard.effect === ELF_BLESSING_EFFECT) {
      const playableIdx = playableIndexForBlessingCover(fieldIndex)
      if (playableIdx === null) {
        interruptStore.showError('当前步骤不可选择该盖牌')
        return
      }
      onCardClick(playableIdx)
      return
    }
  }

  const playableIndex = playableIndexForBlessingCover(fieldIndex)
  if (playableIndex === null) {
    interruptStore.showError('当前步骤不可选择该盖牌')
    return
  }
  if (!isCardSelectableForAction(playableIndex)) {
    interruptStore.showError('当前步骤不可选择该盖牌')
    return
  }
  onCardClick(playableIndex)
}

function confirmCocoonSelection() {
  const ctx = cocoonPromptContext.value
  if (!ctx.active) return
  if (!canConfirmCocoonSelection.value) {
    interruptStore.showError(`请选择 ${ctx.min}-${ctx.max} 个茧`)
    return
  }
  const prompt = currentPrompt.value
  const isFieldCardPicker =
    prompt?.presentation?.kind === 'card_picker' &&
    prompt?.presentation?.card_source === 'field'
  if (isFieldCardPicker) {
    const selectedOptionIndexes = selectedCocoonFieldIndices.value.map((fieldIndex) => ctx.fieldToOptionIndex[fieldIndex])
    if (selectedOptionIndexes.some((optionIndex) => optionIndex === undefined)) {
      interruptStore.showError('未找到对应盖牌选项，请重试')
      return
    }
    interaction.submitOptionIndexes(selectedOptionIndexes as number[])
    return
  }
  interaction.submitOptionIndexes([...selectedCocoonFieldIndices.value])
}

const promptNeedsTargetGuide = computed(() => {
  if (actionMode.value === 'attack' && selectedHandIndexForAction.value !== null) {
    return targetablePlayers.value.length > 0
  }
  if (
    actionMode.value === 'magic' &&
    magicSubChoice.value === 'card' &&
    selectedHandIndexForAction.value !== null
  ) {
    return targetablePlayers.value.length > 0
  }
  if (skillMode.value === 'choosing_target' && selectedSkill.value) {
    return targetablePlayersForSkill.value.length > 0
  }
  const p = promptGuideContext.value
  if (!p) return false
  if (p.presentation?.kind === 'target_picker') return true
  if (p.type === 'choose_target') return true
  if ((p.counter_target_ids?.length ?? 0) > 0) return counterFlowStage.value === 'target'
  return Object.keys(players.value).some((playerId) => promptOptionIndexForPlayer(playerId) >= 0)
})

function promptOptionIndexForPlayer(playerId: string, debugTrace: boolean = false): number {
  const p = currentPrompt.value
  if (!p || !isPromptForMe.value || !Array.isArray(p.options)) {
    if (debugTrace) {
      logTargetDebug('prompt_option_resolve_blocked_no_prompt', { playerId })
    }
    return -1
  }
  const directIdx = p.options.findIndex((o: any) => String(o?.target_id || '').trim() === playerId)
  if (directIdx >= 0) {
    if (debugTrace) {
      logTargetDebug('prompt_option_resolve_by_target_id', { playerId, optionIdx: directIdx })
    }
    return directIdx
  }
  if (debugTrace) {
    logTargetDebug('prompt_option_resolve_missing_target_id', { playerId })
  }
  return -1
}

function promptRequiresManualTargetConfirm(prompt: Prompt | null): boolean {
  return !!prompt && prompt.presentation?.kind === 'target_picker'
}

function togglePromptTargetSelection(playerId: string) {
  const prompt = currentPrompt.value
  if (!prompt) return
  const selected = selectedTargets.value
  if (selected.includes(playerId)) {
    interruptStore.setSelectedTargets(selected.filter(id => id !== playerId))
    return
  }
  const max = Math.max(1, prompt.max || 1)
  if (max === 1) { interruptStore.setSelectedTargets([playerId]); return }
  if (selected.length >= max) {
    interruptStore.showError(`最多选择${max}名目标`)
    return
  }
  interruptStore.setSelectedTargets([...selected, playerId])
}

type PlayerSelectState = {
  selectable: boolean
  reason: string
}

function playerSelectState(playerId: string): PlayerSelectState {
  if (isGameEnded.value) return { selectable: false, reason: 'game_ended' }
  if (interruptStore.isSubmitting || !!interruptStore.pendingRequest || interruptStore.promptGated) return { selectable: false, reason: 'input_pending' }

  const prompt = currentPrompt.value
  const promptIsActionHub = isActionSelectionPrompt(prompt)
  if (prompt && !isPromptForMe.value) {
    return { selectable: false, reason: 'prompt_not_for_me' }
  }

  if (prompt && isPromptForMe.value && !promptIsActionHub) {
    if (prompt.presentation?.kind === 'skill_choice') {
      return { selectable: false, reason: 'prompt_skill_choice_requires_button' }
    }
    const idx = promptOptionIndexForPlayer(playerId)
    if (prompt.presentation?.kind === 'target_picker') {
      if (idx >= 0) return { selectable: true, reason: `prompt_target_picker_option_${idx}` }
      return { selectable: false, reason: 'prompt_target_picker_no_option_match' }
    }
    if (idx >= 0) return { selectable: true, reason: `prompt_confirm_option_${idx}` }
    if (isPromptCounterTargetSelectable(playerId)) {
      return { selectable: true, reason: 'prompt_counter_target_selectable' }
    }
    return { selectable: false, reason: 'prompt_confirm_no_option_match' }
  }

  if (
    prompt &&
    isPromptForMe.value &&
    promptIsActionHub &&
    actionMode.value === 'none' &&
    skillMode.value === 'none'
  ) {
    return { selectable: false, reason: 'action_hub_waiting_for_mode_choice' }
  }

  if (
    actionMode.value === 'attack' &&
    selectedHandIndexForAction.value !== null &&
    targetablePlayers.value.some((t) => t.id === playerId)
  ) {
    return { selectable: true, reason: 'action_mode_targetable' }
  }
  if (skillMode.value === 'choosing_target' && targetablePlayersForSkill.value.some((t) => t.id === playerId)) {
    return { selectable: true, reason: 'skill_mode_targetable' }
  }
  if (
    actionMode.value === 'magic' &&
    selectedHandIndexForAction.value !== null &&
    targetablePlayers.value.some((t) => t.id === playerId)
  ) {
    return { selectable: true, reason: 'magic_mode_targetable' }
  }

  if (skillMode.value === 'choosing_target') {
    return { selectable: false, reason: 'skill_mode_target_not_in_targetablePlayersForSkill' }
  }
  if (actionMode.value !== 'none') {
    if (selectedHandIndexForAction.value === null) return { selectable: false, reason: 'action_mode_no_card_selected' }
    if (!canTargetOpponent.value) return { selectable: false, reason: 'action_mode_canTargetOpponent_false' }
    return { selectable: false, reason: 'action_mode_target_not_in_targetablePlayers' }
  }

  return { selectable: false, reason: 'no_target_context' }
}

function isPromptCounterTargetSelectable(playerId: string): boolean {
  const ids = currentPrompt.value?.counter_target_ids
  if (!currentPrompt.value || !isPromptForMe.value || !ids?.length) return false
  // 应战两步流程：只有第二步（已选应战牌）才能点目标
  if (counterFlowStage.value !== 'target') return false
  return ids.includes(playerId)
}

/** 多目标技能已选满时，下一次点新目标会被替换掉的那个座位（加虚线提示）。 */
const skillTargetReplaceNextId = computed(() => '')

function isPlayerSelected(playerId: string): boolean {
  if (interruptStore.selectedActionTarget === playerId && actionMode.value !== 'none') return true
  if (skillMode.value === 'choosing_target' && skillTargetIds.value.includes(playerId)) return true
  if (currentPrompt.value?.presentation?.kind === 'target_picker' && selectedTargets.value.includes(playerId)) return true
  if (promptRequiresManualTargetConfirm(currentPrompt.value) && selectedTargets.value.includes(playerId)) return true
  if (promptCounterTarget.value === playerId && isPromptCounterTargetSelectable(playerId)) return true
  return false
}

function isPlayerSelectable(playerId: string): boolean {
  return playerSelectState(playerId).selectable
}

function playerSelectReason(playerId: string): string {
  return playerSelectState(playerId).reason
}

function onTargetClick(playerId: string) {
  if (interruptStore.isSubmitting || !!interruptStore.pendingRequest || interruptStore.promptGated) return
  if (isGameEnded.value) {
    logTargetDebug('click_blocked_game_ended', { playerId })
    return
  }
  const prompt = currentPrompt.value
  const promptIsActionHub = isActionSelectionPrompt(prompt)
  logTargetDebug('click_received', {
    playerId,
    promptOptions: promptOptionsDebugSnapshot(),
    counterTargetIds: currentPrompt.value?.counter_target_ids || [],
    promptIsActionHub
  })
  
  if (prompt && isPromptForMe.value && !promptIsActionHub) {
    if (prompt.presentation?.kind === 'skill_choice') {
      logTargetDebug('prompt_skill_choice_ignore_target_click', { playerId })
      return
    }
    if (promptRequiresManualTargetConfirm(prompt)) {
      const promptIdx = promptOptionIndexForPlayer(playerId, true)
      if (promptIdx >= 0) {
        togglePromptTargetSelection(playerId)
        logTargetDebug('prompt_target_picker_toggled', {
          playerId,
          optionIdx: promptIdx,
          selectedTargets: [...selectedTargets.value]
        })
      } else {
        logTargetDebug('prompt_target_picker_reject_click', { playerId })
      }
      return
    }
    if (prompt.presentation?.kind === 'target_picker') {
      const promptIdx = promptOptionIndexForPlayer(playerId, true)
      if (promptIdx >= 0) {
        logTargetDebug('prompt_target_picker_send_select', { playerId, optionIdx: promptIdx })
        interaction.submitOptionIndex(promptIdx)
      } else {
        logTargetDebug('prompt_target_picker_reject_click', { playerId })
      }
      return
    }
    const optionIdx = promptOptionIndexForPlayer(playerId, true)
    if (optionIdx >= 0) {
      logTargetDebug('prompt_option_send_select', { playerId, optionIdx })
      interaction.submitOptionIndex(optionIdx)
      return
    }
    if (isPromptCounterTargetSelectable(playerId)) {
      const next = promptCounterTarget.value === playerId ? '' : playerId
      interruptStore.setPromptCounterTarget(next)
      logTargetDebug('prompt_counter_target_toggled', { playerId, nextTarget: next })
      return
    }
    logTargetDebug('prompt_click_no_matching_route', { playerId })
    return
  }
  if (prompt && isPromptForMe.value && promptIsActionHub) {
    logTargetDebug('action_hub_prompt_bypassed_for_target_click', {
      playerId,
      actionMode: actionMode.value,
      selectedHandIndexForAction: selectedHandIndexForAction.value ?? -1
    })
  }

  // 技能选目标模式
  if (skillMode.value === 'choosing_target' && selectedSkill.value) {
    const isCandidate = targetablePlayersForSkill.value.some((p) => p.id === playerId)
    if (!isCandidate) {
      logTargetDebug('skill_target_blocked_not_candidate', {
        playerId,
        candidates: targetablePlayersForSkill.value.map(p => p.id)
      })
      return
    }

    // 已提交、等回包时锁住目标，避免改了选择却和实际发出的不一致
    if (interruptStore.isSubmitting) return
    // 单目标可切换；多目标点已选项取消，选满时先取消再选新目标。
    // 发动统一走选目标面板的「确认发动」按钮，避免误触直接发动。
    const skill = selectedSkill.value
    const { min: minTargets, max: maxTargets } = skillTargetBounds(skill)
    const currentTargets = [...skillTargetIds.value]
    if (maxTargets > 1 && currentTargets.length >= maxTargets && !currentTargets.includes(playerId)) {
      interruptStore.showError(`最多选择 ${maxTargets} 个目标，请先取消一个`)
      return
    }
    const nextTargets = nextSkillTargets(currentTargets, playerId, maxTargets)
    interruptStore.setSkillTargetIds(nextTargets)
    logTargetDebug(currentTargets.includes(playerId) ? 'skill_target_unselected' : 'skill_target_selected', {
      playerId,
      skillId: skill.id,
      minTargets,
      maxTargets,
      skillTargets: nextTargets,
    })
    return
  }
  // 攻击/法术模式
  if (!canTargetOpponent.value) {
    logTargetDebug('action_target_blocked_canTargetOpponent_false', { playerId })
    return
  }
  const cardIdx = selectedHandIndexForAction.value
  if (cardIdx === null) {
    logTargetDebug('action_target_blocked_no_card_selected', { playerId })
    return
  }
  const selectedItem = myPlayableCards.value.find(item => item.index === cardIdx)
  if (!selectedItem) {
    interruptStore.setSelectedHandIndexForAction(null)
    interruptStore.showError('所选卡牌已变化，请重新选择')
    logTargetDebug('action_target_blocked_card_not_found', { playerId, cardIdx })
    return
  }
  if (actionMode.value === 'attack') {
    if (selectedItem.card.type !== 'Attack') {
      interruptStore.setSelectedHandIndexForAction(null)
      interruptStore.showError('所选卡牌不是攻击牌，请重新选择')
      logTargetDebug('action_target_blocked_card_not_attack', { playerId, cardIdx, cardType: selectedItem.card.type })
      return
    }
    logTargetDebug('action_attack_send', { playerId, cardIdx, cardName: selectedItem.card.name })
    interruptStore.setSelectedActionTarget(playerId)
    if (presentation.quickPlay) actions.submitAttack(playerId, selectedItem.card.id)
  } else if (actionMode.value === 'magic') {
    if (!canPlayAsActiveMagic(selectedItem.card)) {
      interruptStore.setSelectedHandIndexForAction(null)
      interruptStore.showError('请选择可主动使用的法术牌（圣光仅限响应）')
      logTargetDebug('action_target_blocked_card_not_magic', { playerId, cardIdx, cardType: selectedItem.card.type })
      return
    }
    if (isMagicBulletCard(cardIdx)) {
      logTargetDebug('action_magic_missile_send', { playerId, cardIdx, cardName: selectedItem.card.name })
      if (presentation.quickPlay) actions.submitMagic(undefined, selectedItem.card.id)
    } else {
      logTargetDebug('action_magic_send', { playerId, cardIdx, cardName: selectedItem.card.name })
      interruptStore.setSelectedActionTarget(playerId)
      if (presentation.quickPlay) actions.submitMagic(playerId, selectedItem.card.id)
    }
  }
}

function plagueDeathTouchPromptElementSet(prompt: Prompt | null): Set<string> {
  const set = new Set<string>()
  if (!prompt || prompt.presentation?.card_filter !== 'plague_death_touch_element') return set
  for (const option of prompt.options || []) {
    const element = String(option.element || '').trim()
    if (element) set.add(element)
  }
  return set
}

// UI-only helper: maps prompt option card UUIDs back to current hand/blessing
// display indexes for highlighting. Submission still uses card_id/card_ids.
function promptHandOptionUIIndexSet(): Set<number> {
  const set = new Set<number>()
  const p = currentPrompt.value?.presentation
  if (!p) return set
  if (p.kind !== 'card_picker' || (p.card_source !== 'hand' && p.card_source !== 'proxy')) return set
  const options = currentPrompt.value?.options || []
  for (const option of options) {
    const optionCardID = String(option.card_id || '').trim()
    if (!optionCardID) continue
    const handIndex = myHand.value.findIndex(card => String(card.id || '').trim() === optionCardID)
    if (handIndex >= 0) set.add(handIndex)
  }
  return set
}

function isWaterShadowPromptForSelection(prompt: Prompt | null): boolean {
  if (!prompt) return false
  if (prompt.skill_id !== 'water_shadow') return false
  const options = prompt.options || []
  const hasCounterOrDefend = options.some((option: any) => option?.id === 'counter' || option?.id === 'defend')
  return !hasCounterOrDefend
}

function isStealthedForWaterShadow(): boolean {
  return !!myAreaPlayer.value?.field?.some((fc) => fc.mode === 'Effect' && fc.effect === 'Stealth')
}

type PromptCardSelectionState = {
  selectable: boolean
  reason: string
  error?: string
}



function promptCardSelectionState(idx: number): PromptCardSelectionState {
  const prompt = currentPrompt.value
  if (!prompt || !isPromptForMe.value) {
    return { selectable: false, reason: 'no_prompt_for_me' }
  }
  if (isActionSelectionPrompt(prompt)) {
    return { selectable: false, reason: 'action_hub_prompt' }
  }
  if (prompt.presentation?.card_source === 'field') {
    const fieldPickHint = prompt.presentation?.card_filter === 'effect:SpiritCasterPower'
      ? '请在扩展区选择要移除的妖力'
      : '请在扩展区选择对应盖牌'
    return { selectable: false, reason: 'prompt_field_cover_only', error: fieldPickHint }
  }

  const playableItem = myPlayableCards.value.find((item) => item.index === idx)
  const playableCard = playableItem?.card

  // 对于元素射击，根据 prompt.options 判断可选性（后端已排除攻击牌）
  if (prompt.presentation?.card_filter === 'magic_or_elf_blessing') {
    const cardID = String(playableCard?.id || '').trim()
    const validCardIDs = new Set((prompt.options || []).map((o: any) => String(o?.card_id || '').trim()).filter(Boolean))
    if (!cardID || !validCardIDs.has(cardID)) {
      return { selectable: false, reason: 'prompt_elf_elemental_shot_pick_not_in_options' }
    }
    return { selectable: true, reason: 'prompt_elf_elemental_shot_pick_valid' }
  }

  if (!playableCard) {
    return { selectable: false, reason: 'card_not_playable', error: '请从手牌区选择有效卡牌' }
  }

  const options = prompt.options || []
  const optionIds = new Set(options.map((option: any) => String(option?.id || '')))
  const hasCounter = optionIds.has('counter')
  const hasDefend = optionIds.has('defend')
  const isMagicMissilePrompt = prompt.presentation?.kind === 'response' && prompt.presentation?.layout === 'magic_missile'
  const isCombatResponse = prompt.presentation?.kind === 'response' && optionIds.has('take')

  // 应战/防御：只有引擎列出的牌可选（与提交校验同源，已含角色形态、暗影抗拒、命格应战等特例）
  if (isCombatResponse || hasCounter || hasDefend) {
    const cardID = String(playableCard.id || '').trim()
    const counterIDs = new Set(prompt.counter_card_ids || [])
    const defendIDs = new Set(prompt.defend_card_ids || [])
    // 应战两步流程中只允许选应战牌（防御要先返回响应面板）
    if (counterFlowStage.value !== 'none') {
      if (hasCounter && counterIDs.has(cardID)) return { selectable: true, reason: 'prompt_counter_flow_card_valid' }
      return {
        selectable: false,
        reason: 'prompt_counter_flow_card_invalid',
        error: isMagicMissilePrompt ? '传递只能使用【魔弹】' : '应战需同系攻击牌或暗灭',
      }
    }
    if ((hasCounter && counterIDs.has(cardID)) || (hasDefend && defendIDs.has(cardID))) {
      return { selectable: true, reason: 'prompt_counter_defend_valid' }
    }
    if (!hasCounter && !hasDefend) {
      return { selectable: false, reason: 'prompt_take_only', error: '没有可用于应战或防御的牌，只能承受' }
    }
    const counterHint = isMagicMissilePrompt ? '传递只能使用【魔弹】' : '应战需同系攻击牌或暗灭'
    const defendHint = '防御只能使用【圣光】（圣盾需提前放置）'
    return {
      selectable: false,
      reason: 'prompt_counter_defend_invalid',
      error: hasCounter && hasDefend ? `${counterHint}；${defendHint}` : (hasCounter ? counterHint : defendHint),
    }
  }

  const card = myHand.value[idx]
  if (!card) {
    return { selectable: false, reason: 'prompt_hand_only', error: '当前步骤只能选择手牌区卡牌' }
  }

  if (isWaterShadowPromptForSelection(prompt)) {
    const selectedPromptCards = selectedHandIndexes.value
      .map((i) => myHand.value[i])
      .filter((c): c is NonNullable<typeof c> => !!c)
    const waterCount = selectedPromptCards.filter((c) => c.element === 'Water').length
    const magicCount = selectedPromptCards.filter((c) => c.type === 'Magic' && c.element !== 'Water').length
    const stealthed = isStealthedForWaterShadow()
    if (card.element === 'Water') {
      return { selectable: true, reason: 'prompt_water_shadow_water' }
    }
    if (stealthed && card.type === 'Magic') {
      if (selectedHandIndexes.value.includes(idx)) {
        return { selectable: true, reason: 'prompt_water_shadow_keep_selected_magic' }
      }
      if (magicCount >= 1) {
        return {
          selectable: false,
          reason: 'prompt_water_shadow_magic_limit',
          error: '水影仅可弃水系牌，潜行状态下最多额外弃1张法术牌'
        }
      }
      if (waterCount > 0) {
        return { selectable: true, reason: 'prompt_water_shadow_magic_after_water' }
      }
    }
    return {
      selectable: false,
      reason: 'prompt_water_shadow_invalid',
      error: stealthed ? '水影仅可弃水系牌，潜行状态下最多额外弃1张法术牌' : '水影仅可弃水系牌'
    }
  }

  if (prompt.presentation?.card_filter === 'same_element_combo') {
    const handOptionSet = promptHandOptionUIIndexSet()
    if (handOptionSet.size > 0 && !handOptionSet.has(idx)) {
      return {
        selectable: false,
        reason: 'prompt_fraud_pick_not_in_candidates',
        error: '当前步骤只能选择可用于欺诈的同系手牌'
      }
    }
    if (selectedHandIndexes.value.includes(idx)) {
      return { selectable: true, reason: 'prompt_fraud_pick_keep_selected' }
    }
    const selectedFraudCards = selectedHandIndexes.value
      .map((i) => myHand.value[i])
      .filter((c): c is NonNullable<typeof c> => !!c)
    if (selectedFraudCards.length >= 3) {
      return {
        selectable: false,
        reason: 'prompt_fraud_pick_max_reached',
        error: '欺诈最多选择3张同系牌'
      }
    }
    if (selectedFraudCards.length > 0) {
      const requiredElement = selectedFraudCards[0]?.element
      if (requiredElement && card.element !== requiredElement) {
        return {
          selectable: false,
          reason: 'prompt_fraud_pick_element_mismatch',
          error: '欺诈需选择同系牌（2张可选五系攻击，3张自动转暗灭）'
        }
      }
    }
    return { selectable: true, reason: 'prompt_fraud_pick_same_element' }
  }

  // 圣洁法典等"异系牌"选择：与已选牌同系的手牌不可再选
  if (prompt.presentation?.card_filter === 'distinct_elements') {
    if (selectedHandIndexes.value.includes(idx)) {
      return { selectable: true, reason: 'prompt_distinct_elements_keep_selected' }
    }
    const selectedElements = new Set(
      selectedHandIndexes.value
        .map((i) => myHand.value[i]?.element)
        .filter((e): e is NonNullable<typeof e> => !!e)
    )
    if (card.element && selectedElements.has(card.element)) {
      return {
        selectable: false,
        reason: 'prompt_distinct_elements_duplicate',
        error: '需选择不同系别的牌'
      }
    }
  }

  if (prompt.presentation?.card_filter === 'plague_death_touch_element') {
    const allowedElements = plagueDeathTouchPromptElementSet(prompt)
    if (allowedElements.size === 0) {
      return {
        selectable: false,
        reason: 'prompt_plague_death_touch_element_no_candidates',
        error: '当前无法匹配死亡之触可选系别'
      }
    }
    if (!allowedElements.has(card.element)) {
      return {
        selectable: false,
        reason: 'prompt_plague_death_touch_element_mismatch',
        error: '死亡之触需选择提示系别对应的手牌'
      }
    }
    const selectedPromptCards = selectedHandIndexes.value
      .map((i) => myHand.value[i])
      .filter((c): c is NonNullable<typeof c> => !!c)
    if (selectedPromptCards.length > 0) {
      const requiredElement = selectedPromptCards[0]?.element
      if (requiredElement && card.element !== requiredElement) {
        return {
          selectable: false,
          reason: 'prompt_plague_death_touch_element_not_same',
          error: '死亡之触本步骤只能选择同系手牌'
        }
      }
    }
    return { selectable: true, reason: 'prompt_plague_death_touch_element_match' }
  }

  if (prompt.presentation?.card_filter === 'same_element_attack_pair') {
    const handOptionSet = promptHandOptionUIIndexSet()
    if (handOptionSet.size > 0 && !handOptionSet.has(idx)) {
      return {
        selectable: false,
        reason: 'prompt_holy_shard_not_in_candidates',
        error: '圣屑飓暴需选择可组成同系组合的攻击牌'
      }
    }
    if (card.type !== 'Attack') {
      return {
        selectable: false,
        reason: 'prompt_holy_shard_not_attack',
        error: '圣屑飓暴只能弃置攻击牌'
      }
    }
    if (selectedHandIndexes.value.includes(idx)) {
      return { selectable: true, reason: 'prompt_holy_shard_keep_selected' }
    }
    if (selectedHandIndexes.value.length >= 2) {
      return {
        selectable: false,
        reason: 'prompt_holy_shard_max_reached',
        error: '圣屑飓暴只能选择2张同系攻击牌'
      }
    }
    const selectedShardCards = selectedHandIndexes.value
      .map((i) => myHand.value[i])
      .filter((c): c is NonNullable<typeof c> => !!c)
    if (selectedShardCards.length > 0) {
      const requiredElement = selectedShardCards[0]?.element
      if (requiredElement && card.element !== requiredElement) {
        return {
          selectable: false,
          reason: 'prompt_holy_shard_element_mismatch',
          error: '圣屑飓暴需选择2张同系攻击牌'
        }
      }
    }
    return { selectable: true, reason: 'prompt_holy_shard_same_element_attack' }
  }

  // 暗之障壁：单步选择法术牌或雷系牌，级联约束（选了法术牌就只能继续选法术牌）
  if (prompt.presentation?.card_filter === 'magic_or_thunder_chain') {
    const isMagic = card.type === 'Magic'
    const isThunder = card.element === 'Thunder'
    if (!isMagic && !isThunder) {
      return {
        selectable: false,
        reason: 'prompt_dark_barrier_not_magic_or_thunder',
        error: '暗之障壁需选择法术牌或雷系牌'
      }
    }
    if (selectedHandIndexes.value.includes(idx)) {
      return { selectable: true, reason: 'prompt_dark_barrier_keep_selected' }
    }
    const selectedTypes = selectedHandIndexes.value.map(i => {
      const c = myHand.value[i]
      return { isMagic: c?.type === 'Magic', isThunder: c?.element === 'Thunder' }
    })
    const selectedHasMagic = selectedTypes.some(t => t.isMagic)
    const selectedHasThunder = selectedTypes.some(t => t.isThunder)
    // 级联约束：已选法术牌 → 只能继续选法术牌（雷系牌灰显）
    if (selectedHasMagic && !isMagic) {
      return {
        selectable: false,
        reason: 'prompt_dark_barrier_magic_only',
        error: '已选择法术牌，需继续选择法术牌'
      }
    }
    // 级联约束：已选雷系牌 → 只能继续选雷系牌（法术牌灰显）
    if (selectedHasThunder && !isThunder) {
      return {
        selectable: false,
        reason: 'prompt_dark_barrier_thunder_only',
        error: '已选择雷系牌，需继续选择雷系牌'
      }
    }
    return { selectable: true, reason: 'prompt_dark_barrier_same_type' }
  }

  // 充盈弃牌步骤：从手牌区选择弃牌
  if (prompt.presentation?.card_filter === 'option_limited') {
    const validIndices = new Set(
      (prompt.options || []).map((o: any) => {
        const cardID = String(o?.card_id || '').trim()
        if (!cardID) return null
        const idx = myHand.value.findIndex(card => String(card.id || '').trim() === cardID)
        return idx >= 0 ? idx : null
      }).filter((i): i is number => i !== null)
    )
    if (validIndices.size > 0 && !validIndices.has(idx)) {
      return {
        selectable: false,
        reason: 'prompt_fullness_discard_not_in_candidates',
        error: '当前步骤只能选择提示中的手牌'
      }
    }
    return { selectable: true, reason: 'prompt_fullness_discard_valid' }
  }

  const handOptionSet = promptHandOptionUIIndexSet()
  if (handOptionSet.size > 0) {
    if (handOptionSet.has(idx)) {
      return { selectable: true, reason: 'prompt_hand_option_match' }
    }
    return {
      selectable: false,
      reason: 'prompt_hand_option_mismatch',
      error: '当前步骤只能选择提示中的手牌'
    }
  }

  if (prompt.presentation?.kind === 'card_picker') {
    return { selectable: false, reason: 'prompt_card_picker_missing_card_id_option' }
  }

  return { selectable: false, reason: 'prompt_not_card_selection' }
}

function cardPassesSkillDiscardRules(idx: number): PromptCardSelectionState {
  const skill = selectedSkill.value
  const card = myHand.value[idx]
  if (!skill || !card) {
    return { selectable: false, reason: 'skill_discard_no_skill_or_card' }
  }
  if (skill.require_exclusive) {
    const roleId = String(sessionStore.myCharRole || myAreaPlayer.value?.role || '').trim()
    if (!roleId || !cardMatchesExclusive(card, roleId, skill.title)) {
      return {
        selectable: false,
        reason: 'skill_discard_exclusive_mismatch',
        error: `必须使用标有「${skill.title}」的独有技手牌`,
      }
    }
  }
  const effectiveElement = skillDiscardEffectiveElement(card, myRoleIdForCardRules(), myAreaPlayer.value?.form)
  if (skill.discard_element && effectiveElement !== skill.discard_element) {
    return {
      selectable: false,
      reason: 'skill_discard_element_mismatch',
      error: `需要弃置${skill.discard_element}牌`,
    }
  }
  if (skill.discard_type && card.type !== skill.discard_type) {
    return {
      selectable: false,
      reason: 'skill_discard_type_mismatch',
      error: `需要弃置${skill.discard_type === 'Magic' ? '法术' : '攻击'}牌`,
    }
  }
  if ((skill.id === 'magic_bullet_fusion' || skill.id === 'magic_bullet_fusion_chain') && card.element !== 'Fire' && card.element !== 'Earth') {
    return {
      selectable: false,
      reason: 'skill_discard_magic_bullet_fusion_mismatch',
      error: '魔弹融合需要弃置1张火系或地系牌',
    }
  }
  if (skill.id === 'onmyoji_shikigami_descend') {
    if (!card.faction) {
      return {
        selectable: false,
        reason: 'skill_discard_onmyoji_no_faction',
        error: '式神降临需要弃置有命格的手牌',
      }
    }
    const selected = skillDiscardHandIndexes.value
      .map((i) => myHand.value[i])
      .filter((c): c is NonNullable<typeof c> => !!c)
    if (selected.length > 0) {
      const reqFaction = selected[0]?.faction
      if (reqFaction && card.faction !== reqFaction) {
        return {
          selectable: false,
          reason: 'skill_discard_onmyoji_faction_mismatch',
          error: '式神降临需要弃置2张命格相同的手牌',
        }
      }
    }
  }
  return { selectable: true, reason: 'skill_discard_pass' }
}

function myRoleIdForCardRules(): string {
  return String(sessionStore.myCharRole || myAreaPlayer.value?.role || '').trim()
}

function effectiveHandCardElement(card: { type?: string; element: string }): string {
  if (!shouldShowEffectiveHandCardElement()) return card.element
  return skillDiscardEffectiveElement(card, myRoleIdForCardRules(), myAreaPlayer.value?.form)
}

function effectiveHandCardHint(card: { type?: string; element: string }): string {
  if (!shouldShowEffectiveHandCardElement()) return ''
  if (!hasBlazeWitchFlameElementOverride(card, myRoleIdForCardRules(), myAreaPlayer.value?.form)) return ''
  return '烈焰形态：非水/暗攻击牌视为火系'
}

function shouldShowEffectiveHandCardElement(): boolean {
  if (skillMode.value === 'choosing_discard') return true
  const prompt = currentPrompt.value
  if (!prompt || !isPromptForMe.value) return false
  const optionIds = new Set((prompt.options || []).map((option: any) => String(option?.id || '')))
  if (optionIds.has('counter') || optionIds.has('defend')) return false
  return prompt.choice_type === 'system_discard_cards' && !!prompt.skill_id
}

/** 技能弃牌上限：与 ActionPanel 弃牌面板同一口径（requiredSkillDiscardCount）。 */
const selectedSkillDiscardLimit = computed(() => requiredSkillDiscardCount(selectedSkill.value, myHand.value.length))

function isCardSelectableForSkillDiscard(idx: number): boolean {
  if (idx < 0 || idx >= myHand.value.length) return false
  if (!selectedSkill.value) return false
  if (skillDiscardHandIndexes.value.includes(idx)) return true
  if (skillDiscardHandIndexes.value.length >= selectedSkillDiscardLimit.value) return false
  return cardPassesSkillDiscardRules(idx).selectable
}

function isCardSelectableForExclusiveSkillCard(idx: number): boolean {
  if (idx < 0 || idx >= myHand.value.length) return false
  const skill = selectedSkill.value
  if (!requiresExclusiveCardSelectionBeforeTarget(skill)) return false
  const card = myHand.value[idx]
  if (!card) return false
  const roleId = sessionStore.myCharRole || myAreaPlayer.value?.role || ''
  return cardMatchesExclusive(card, roleId, skill?.title || '')
}

// 正在从手牌里挑牌（攻击/法术选牌、技能弃牌、需要选牌的提示）时，不可选的牌才压暗；其余时候整手牌保持原色
const isHandChoosing = computed(() =>
  !isGameEnded.value && (
    skillMode.value === 'choosing_discard' ||
    skillMode.value === 'choosing_exclusive' ||
    actionMode.value === 'attack' ||
    (actionMode.value === 'magic' && magicSubChoice.value === 'card') ||
    (isPromptForMe.value && myHandEntries.value.some(entry => promptCardSelectionState(entry.index).selectable))
  )
)

function isCardSelectableForAction(idx: number): boolean {
  if (isGameEnded.value || interruptStore.isSubmitting || !!interruptStore.pendingRequest || interruptStore.promptGated) return false
  if (skillMode.value === 'confirming_skill' || skillMode.value === 'choosing_target') return false
  if (skillMode.value === 'choosing_discard') return isCardSelectableForSkillDiscard(idx)
  if (skillMode.value === 'choosing_exclusive') return isCardSelectableForExclusiveSkillCard(idx)
  if (actionMode.value === 'attack') {
    const card = myPlayableCards.value.find(item => item.index === idx)?.card
    if (!card || card.type !== 'Attack') return false
    // 额外行动元素约束：只有符合元素要求的攻击牌可选
    if (extraActionElementConstraint.value && !extraActionElementConstraint.value.includes(card.element.toLowerCase())) {
      return false
    }
    return true
  }
  if (actionMode.value === 'magic' && magicSubChoice.value === 'card') {
    const card = myPlayableCards.value.find(item => item.index === idx)?.card
    return canPlayAsActiveMagic(card)
  }
  if (isPromptForMe.value) return promptCardSelectionState(idx).selectable
  return isMyTurn.value
}

function togglePromptSelectedCard(idx: number) {
  const nextSelected = [...selectedHandIndexes.value]
  const existingIndex = nextSelected.indexOf(idx)
  if (existingIndex >= 0) {
    nextSelected.splice(existingIndex, 1)
  } else if (currentPrompt.value?.max === 1) {
    nextSelected.splice(0, nextSelected.length, idx)
  } else {
    nextSelected.push(idx)
  }
  interruptStore.setSelectedHandIndexes(nextSelected)
}

function toggleExclusiveSkillHandCard(idx: number) {
  const skill = selectedSkill.value
  if (!requiresExclusiveCardSelectionBeforeTarget(skill)) return
  const card = myHand.value[idx]
  const roleId = sessionStore.myCharRole || myAreaPlayer.value?.role || ''
  if (!card || !cardMatchesExclusive(card, roleId, skill?.title || '')) {
    interruptStore.showError(`请先在手牌区选择对应的「${skill?.title || '独有技'}」独有技手牌`)
    return
  }
  interruptStore.setSkillDiscardHandIndexes(skillDiscardHandIndexes.value.includes(idx) ? [] : [idx])
}

function onCardClick(idx: number) {
  if (isGameEnded.value || interruptStore.isSubmitting || !!interruptStore.pendingRequest || interruptStore.promptGated) return
  // 优先级：actionMode > skillMode(选牌/弃牌) > prompt 选牌 > 默认
  if (actionMode.value !== 'none') {
    const card = myPlayableCards.value.find(item => item.index === idx)?.card
    if (actionMode.value === 'magic' && !canPlayAsActiveMagic(card)) {
      interruptStore.showError('请选择可主动使用的法术牌（圣光仅限响应）')
      return
    }
    if (actionMode.value === 'attack' && card && card.type !== 'Attack') {
      interruptStore.showError('请选择攻击牌')
      return
    }
    if (actionMode.value === 'attack' && card && extraActionElementConstraint.value && !extraActionElementConstraint.value.includes(card.element.toLowerCase())) {
      interruptStore.showError('当前为额外攻击行动，只能使用对应系别的攻击牌')
      return
    }
    if (actionMode.value === 'magic' && card && isMagicBulletCard(idx)) {
      // 魔弹按固定传递顺序自动结算，不需要手动点目标。
      interruptStore.setSelectedHandIndexForAction(idx)
      if (presentation.quickPlay) actions.submitMagic(undefined, card.id)
      return
    }
    interruptStore.setSelectedHandIndexForAction(selectedHandIndexForAction.value === idx ? null : idx)
    return
  }
  // 技能弃牌模式：检查元素要求后切换选中
  if (skillMode.value === 'choosing_discard' && selectedSkill.value) {
    const skill = selectedSkill.value
    const state = cardPassesSkillDiscardRules(idx)
    if (!state.selectable && !skillDiscardHandIndexes.value.includes(idx)) {
      if (state.error) {
        interruptStore.showError(state.error)
      }
      return
    }
    // 检查是否已选满
    const limit = requiredSkillDiscardCount(skill, myHand.value.length)
    if (!skillDiscardHandIndexes.value.includes(idx) && skillDiscardHandIndexes.value.length >= limit) {
      interruptStore.showError(`最多选择 ${limit} 张牌`)
      return
    }
    interruptStore.toggleSkillDiscardHandIndex(idx)
    return
  }
  if (skillMode.value === 'choosing_exclusive' && selectedSkill.value) {
    toggleExclusiveSkillHandCard(idx)
    return
  }
  if (isPromptForMe.value) {
    const state = promptCardSelectionState(idx)
    if (!state.selectable) {
      logTargetDebug('prompt_card_click_blocked', {
        cardIdx: idx,
        reason: state.reason
      })
      if (state.error) {
        interruptStore.showError(state.error)
      }
    return
  }
    togglePromptSelectedCard(idx)
    logTargetDebug('prompt_card_toggled', {
      cardIdx: idx,
      selectedHandIndexes: [...selectedHandIndexes.value],
      reason: state.reason
    })
    return
  }
  if (isMyTurn.value) {
    interruptStore.setSelectedHandIndexForAction(selectedHandIndexForAction.value === idx ? null : idx)
  }
}

function turnOrderFor(playerId: string): number | undefined {
  return turnOrderMap.value[playerId]
}

function soulLinkBindingTextFor(playerId: string): string | undefined {
  return soulLinkBindingDisplayByPlayer.value?.[playerId]?.text
}

function soulLinkBindingTitleFor(playerId: string): string | undefined {
  return soulLinkBindingDisplayByPlayer.value?.[playerId]?.title
}

type DrawFlightVisual = {
  id: string
  startX: number
  startY: number
  deltaX: number
  deltaY: number
  delayMs: number
}

const drawFlightCards = ref<DrawFlightVisual[]>([])

function rebuildDrawFlights() {
  const root = boardRootRef.value
  const deck = deckCounterRef.value
  if (!root || !deck || drawBursts.value.length === 0) {
    drawFlightCards.value = []
    return
  }

  const rootRect = root.getBoundingClientRect()
  const deckRect = deck.getBoundingClientRect()
  const startX = toStagePx(deckRect.left + deckRect.width / 2 - rootRect.left)
  const startY = toStagePx(deckRect.top + deckRect.height / 2 - rootRect.top)
  const visuals: DrawFlightVisual[] = []

  for (const burst of drawBursts.value) {
    const anchor = root.querySelector<HTMLElement>(`[data-player-anchor="${burst.playerId}"]`)
    if (!anchor) continue
    const targetRect = anchor.getBoundingClientRect()
    const targetX = toStagePx(targetRect.left + targetRect.width / 2 - rootRect.left)
    const targetY = toStagePx(targetRect.top + targetRect.height / 2 - rootRect.top)
    const visibleCount = Math.min(6, Math.max(1, burst.count))

    for (let i = 0; i < visibleCount; i++) {
      const jitterX = (i - Math.floor(visibleCount / 2)) * 10
      const jitterY = -Math.min(16, i * 3)
      visuals.push({
        id: `${burst.id}-${i}`,
        startX,
        startY,
        deltaX: targetX - startX + jitterX,
        deltaY: targetY - startY + jitterY,
        delayMs: i * 90
      })
    }
  }

  drawFlightCards.value = visuals
}

function drawFlightStyle(card: DrawFlightVisual): Record<string, string> {
  return {
    left: `${card.startX}px`,
    top: `${card.startY}px`,
    '--draw-dx': `${card.deltaX}px`,
    '--draw-dy': `${card.deltaY}px`,
    animationDelay: `${card.delayMs}ms`
  }
}

function refreshDrawFlightsSoon() {
  nextTick(() => {
    rebuildDrawFlights()
  })
}

watch(
  () => drawBursts.value.map((item) => `${item.id}-${item.playerId}-${item.count}`).join('|'),
  () => {
    refreshDrawFlightsSoon()
  },
  { immediate: true }
)

watch(
  () => [battleSeatPlayers.value.length, !!myAreaPlayer.value, myPlayerId.value, deckCount.value],
  () => {
    if (drawBursts.value.length > 0) {
      refreshDrawFlightsSoon()
    }
  }
)

function handleResize() {
  if (drawBursts.value.length > 0) {
    rebuildDrawFlights()
  }
  rebuildLinkLines()
}

onBeforeUnmount(clearExpansionHoverTimer)

onMounted(() => {
  window.addEventListener('resize', handleResize)
})

onBeforeUnmount(() => {
  window.removeEventListener('resize', handleResize)
  if (turnBannerTimer) {
    clearTimeout(turnBannerTimer)
    turnBannerTimer = null
  }
})

function leaveToLobby() {
  actions.disconnect()
}

function takeoverOfflinePlayer(playerId: string) {
  if (!playerId) return
  actions.takeoverPlayer(playerId)
}

function dissolveRoomByHost() {
  dissolveConfirmOpen.value = false
  if (!isHostInRoom.value) return
  if (sessionStore.tutorialLesson) actions.leaveTutorial('lobby')
  else actions.dissolveRoom()
}

const bloodSharedLifeByPlayer = computed(() => {
  const result: Record<string, { text: string; title: string; role: 'source' | 'bound' }> = {}
  const seen = new Set<string>()

  for (const player of Object.values(players.value ?? {}) as PlayerView[]) {
    if (!player.field?.length) continue
    for (const fc of player.field) {
      if (fc.mode !== 'Effect' || fc.effect !== 'BloodSharedLife') continue
      const sourceId = fc.source_id
      const ownerId = player.id
      if (!sourceId || !ownerId) continue

      const pairKey = [sourceId, ownerId].sort().join('|')
      if (seen.has(pairKey)) continue
      seen.add(pairKey)

      const sourceName = players.value[sourceId]?.name || sourceId
      const ownerName = players.value[ownerId]?.name || ownerId
      const title = sourceId === ownerId
        ? `同生共死：${sourceName}`
        : `同生共死：${sourceName} 与 ${ownerName} 的手牌上限保持联动`

      result[sourceId] = {
        text: '同生共死',
        title,
        role: 'source',
      }
      if (ownerId !== sourceId) {
        result[ownerId] = {
          text: '同生共死',
          title,
          role: 'bound',
        }
      }
    }
  }

  return result
})

const fighterHundredDragonByPlayer = computed(() => {
  const result: Record<string, { text: string; title: string; role: 'source' | 'bound' }> = {}
  const seen = new Set<string>()

  for (const player of Object.values(players.value ?? {}) as PlayerView[]) {
    if (!player.field?.length) continue
    for (const fc of player.field) {
      if (fc.mode !== 'Effect' || fc.effect !== 'FighterHundredDragonLock') continue
      const sourceId = fc.source_id
      const ownerId = player.id
      if (!sourceId || !ownerId) continue

      const pairKey = [sourceId, ownerId].sort().join('|')
      if (seen.has(pairKey)) continue
      seen.add(pairKey)

      const sourceName = players.value[sourceId]?.name || sourceId
      const ownerName = players.value[ownerId]?.name || ownerId
      const title = sourceId === ownerId
        ? `百式幻龙拳：${sourceName} 的本行动阶段锁定目标`
        : `百式幻龙拳：${sourceName} 锁定 ${ownerName}，本行动阶段只能主动攻击该角色`

      result[sourceId] = {
        text: '幻龙锁定',
        title,
        role: 'source',
      }
      if (ownerId !== sourceId) {
        result[ownerId] = {
          text: '幻龙锁定',
          title,
          role: 'bound',
        }
      }
    }
  }

  return result
})

// Touch positions are physical pixels, while the scaled hand scrolls in stage pixels.
let handSwipe: { x: number; y: number; scrollLeft: number } | null = null

function startHandSwipe(event: TouchEvent) {
  const list = event.currentTarget as HTMLElement
  const touch = event.touches[0]
  handSwipe = touch && event.touches.length === 1 && list.scrollWidth > list.clientWidth && getComputedStyle(list).overflowX === 'auto'
    ? { x: touch.clientX, y: touch.clientY, scrollLeft: list.scrollLeft }
    : null
}

function moveHandSwipe(event: TouchEvent) {
  const touch = event.touches[0]
  if (!handSwipe || !touch || event.touches.length !== 1) return
  const dx = handSwipe.x - touch.clientX
  if (Math.abs(dx) < 6 || Math.abs(dx) < Math.abs(handSwipe.y - touch.clientY)) return
  if (event.cancelable) event.preventDefault()
  const list = event.currentTarget as HTMLElement
  list.scrollLeft = handSwipe.scrollLeft + toStagePx(dx)
}

const draggedCardIndex = ref<number | null>(null)
function onCardDragStart(event: DragEvent, index: number) {
  if (!isCardSelectableForAction(index)) { event.preventDefault(); return }
  const item = myPlayableCards.value.find(card => card.index === index)
  if (!item) { event.preventDefault(); return }
  if (actionMode.value === 'none' && skillMode.value === 'none' && (!currentPrompt.value || isActionSelectionPrompt(currentPrompt.value))) {
    interruptStore.setActionMode(item.card.type === 'Attack' ? 'attack' : 'magic')
    if (item.card.type === 'Magic') interruptStore.setMagicSubChoice('card')
  }
  if (currentPrompt.value?.presentation?.kind === 'response' && currentPrompt.value.counter_card_ids?.includes(item.card.id)) {
    interruptStore.setSelectedHandIndexes([index])
    interruptStore.setCounterFlowStage('target')
  } else if (actionMode.value === 'none') { event.preventDefault(); return }
  draggedCardIndex.value = index
  interruptStore.setSelectedHandIndexForAction(index)
  event.dataTransfer?.setData('application/x-starcup-card', item.card.id)
  if (event.dataTransfer) event.dataTransfer.effectAllowed = 'move'
}
function onCardDrop(event: DragEvent, playerId: string) {
  const index = draggedCardIndex.value
  draggedCardIndex.value = null
  if (index === null) return
  const item = myPlayableCards.value.find(card => card.index === index)
  if (!item || event.dataTransfer?.getData('application/x-starcup-card') !== item.card.id) return
  if (!isPlayerSelectable(playerId)) return
  onTargetClick(playerId)
}
function onBattleKeydown(event: KeyboardEvent) {
  if (event.key !== 'Escape' || interruptStore.isSubmitting || interruptStore.pendingRequest) return
  if ((event.target as HTMLElement)?.closest('input,textarea,select')) return
  if (isPromptForMe.value && currentPrompt.value?.presentation?.kind !== 'action_hub') {
    if (['abort','decline','back'].includes(currentPrompt.value?.presentation?.cancel_policy || '')) interaction.cancelPrompt()
  } else {
    interruptStore.clearActionMode()
    interruptStore.clearSkillMode()
  }
  event.preventDefault()
}
const endPresentationReady = ref(false)
let endPresentationTimer: ReturnType<typeof setTimeout> | null = null
watch([isGameEnded, () => stageQueue.isPlaying], ([ended, playing]) => {
  if (!ended) {
    endPresentationReady.value = false
    if (endPresentationTimer) clearTimeout(endPresentationTimer)
    endPresentationTimer = null
  } else if (!playing) {
    endPresentationReady.value = true
  } else if (!endPresentationTimer) {
    endPresentationTimer = setTimeout(() => {
      stageQueue.flushStatic()
      endPresentationReady.value = true
      endPresentationTimer = null
    }, 2000)
  }
}, { immediate: true })
onBeforeUnmount(() => { if (endPresentationTimer) clearTimeout(endPresentationTimer) })

</script>

<template>
  <div ref="boardRootRef" class="h-full w-full flex flex-col board-shell p-2 sm:p-3 md:p-4 min-h-0 relative"
    :class="{ 'board-shell--xp-choosing': expansionOpen && expansionChoosing, 'board-shell--reduced-motion': presentation.effectiveReducedMotion, 'form-changes-live': snapshotStore.animateFormChanges && !presentation.effectiveReducedMotion }"
    :data-reduced-motion="presentation.effectiveReducedMotion"
    :style="{ '--motion-scale': stageQueue.activeMotionScale, '--form-motion-scale': 1 / presentation.speed }"
    @keydown="onBattleKeydown"
    data-testid="game-board"
  >
    <TutorialCoach v-if="sessionStore.tutorial" :can-act="!!activeTeaching" />
    <Teleport to="head">
      <link v-for="src in seatedFormArt" :key="src" rel="preload" as="image" :href="src" fetchpriority="low" />
    </Teleport>
    <div class="board-ambient board-ambient-left" />
    <div class="board-ambient board-ambient-right" />
    <div v-if="roseCourtyardActive" class="rose-courtyard-vfx" data-testid="rose-courtyard-vfx" aria-hidden="true">
      <div class="rose-courtyard-vfx__edge rose-courtyard-vfx__edge--top-left" />
      <div class="rose-courtyard-vfx__edge rose-courtyard-vfx__edge--top-right" />
      <div class="rose-courtyard-vfx__edge rose-courtyard-vfx__edge--bottom-left" />
      <div class="rose-courtyard-vfx__edge rose-courtyard-vfx__edge--bottom-right" />
      <div class="rose-courtyard-vfx__edge rose-courtyard-vfx__edge--left" />
      <div class="rose-courtyard-vfx__edge rose-courtyard-vfx__edge--right" />
      <div class="rose-courtyard-vfx__corner rose-courtyard-vfx__corner--tl" />
      <div class="rose-courtyard-vfx__corner rose-courtyard-vfx__corner--tr" />
      <div class="rose-courtyard-vfx__corner rose-courtyard-vfx__corner--bl" />
      <div class="rose-courtyard-vfx__corner rose-courtyard-vfx__corner--br" />
      <span
        v-for="idx in 14"
        :key="`rose-petal-${idx}`"
        class="rose-courtyard-vfx__petal"
        :class="`rose-courtyard-vfx__petal--${idx}`"
      />
    </div>
    <ConfirmRoomDissolve
      v-if="isHostInRoom && dissolveConfirmOpen"
      @cancel="dissolveConfirmOpen = false"
      @confirm="dissolveRoomByHost"
    />

    <div class="top-hud">
      <!-- 资源图标（银色镀铬风格），以 symbol 定义一次，两侧阵营条复用 -->
      <svg class="top-hud-defs" aria-hidden="true" focusable="false">
        <symbol id="bt-hud-heal" viewBox="0 0 16 16">
          <path fill="currentColor" d="M8 14S1.5 10.2 1.5 5.7a3.6 3.6 0 0 1 6.5-2 3.6 3.6 0 0 1 6.5 2C14.5 10.2 8 14 8 14Z" />
        </symbol>
        <symbol id="bt-hud-hand" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5">
          <rect x="6" y="2" width="8" height="11" rx="1.2" />
          <path d="m4 4-2 .6 2.3 10 6.7-1.3" />
        </symbol>
        <symbol id="bt-hud-icon-cup" viewBox="0 0 16 16">
          <path d="M4.2 3.4H2.4v1.2a2.6 2.6 0 0 0 2.4 2.6M11.8 3.4h1.8v1.2a2.6 2.6 0 0 1-2.4 2.6" style="fill: none; stroke: var(--bt-chrome); stroke-width: 1.1" />
          <path d="M4 1.6h8v3.6a4 4 0 0 1-8 0z" style="fill: var(--bt-chrome)" />
          <path d="M4 1.6h4v7.6a4 4 0 0 1-4-4z" style="fill: var(--bt-chrome-hi)" />
          <path d="M10.4 2.6v2.8a2.4 2.4 0 0 1-1.2 2.1" style="fill: none; stroke: var(--bt-chrome-lo); stroke-width: 0.9" />
          <rect x="7.1" y="9.1" width="1.8" height="2.6" style="fill: var(--bt-chrome-mid)" />
          <path d="M4.8 14.4l0.8-2.4h4.8l0.8 2.4z" style="fill: var(--bt-chrome)" />
          <path d="M4.8 14.4l0.8-2.4H8v2.4z" style="fill: var(--bt-chrome-hi)" />
        </symbol>
        <symbol id="bt-hud-icon-gem" viewBox="0 0 16 16">
          <polygon points="8,1 13.4,5.6 8,15 2.6,5.6" style="fill: var(--bt-red)" />
          <polygon points="8,1 2.6,5.6 8,6.6" style="fill: var(--bt-chrome-hi); fill-opacity: 0.55" />
          <polygon points="8,1 13.4,5.6 8,6.6" style="fill: var(--bt-chrome-hi); fill-opacity: 0.2" />
          <polygon points="2.6,5.6 8,6.6 8,15" style="fill: var(--bt-chrome-hi); fill-opacity: 0.12" />
          <polygon points="13.4,5.6 8,6.6 8,15" style="fill: var(--bt-bg-0); fill-opacity: 0.38" />
          <polygon points="8,1 13.4,5.6 8,15 2.6,5.6" style="fill: none; stroke: var(--bt-chrome-hi); stroke-opacity: 0.72; stroke-width: 0.6; stroke-linejoin: round" />
        </symbol>
        <symbol id="bt-hud-icon-crystal" viewBox="0 0 16 16">
          <polygon points="8,0.8 12.6,4.6 12.6,10.8 8,15.2 3.4,10.8 3.4,4.6" style="fill: var(--bt-blue)" />
          <polygon points="8,0.8 3.4,4.6 8,5.8" style="fill: var(--bt-chrome-hi); fill-opacity: 0.6" />
          <polygon points="8,0.8 12.6,4.6 8,5.8" style="fill: var(--bt-chrome-hi); fill-opacity: 0.25" />
          <polygon points="3.4,4.6 8,5.8 8,15.2 3.4,10.8" style="fill: var(--bt-select); fill-opacity: 0.3" />
          <polygon points="12.6,4.6 8,5.8 8,15.2 12.6,10.8" style="fill: var(--bt-bg-0); fill-opacity: 0.35" />
          <polygon points="8,0.8 12.6,4.6 12.6,10.8 8,15.2 3.4,10.8 3.4,4.6" style="fill: none; stroke: var(--bt-chrome-hi); stroke-opacity: 0.75; stroke-width: 0.6; stroke-linejoin: round" />
        </symbol>
      </svg>

      <div class="mobile-round" aria-label="当前回合">
        <img src="/assets/ui/star-emblem.svg" alt="" />
        <span>{{ turnNumber ? '回合' : '开场' }}</span><strong v-if="turnNumber">{{ String(turnNumber).padStart(2, '0') }}</strong>
      </div>
      <div class="camp-bar camp-blue-bar">
        <span class="camp-side-label camp-side-label-left">蓝阵营</span>
        <Transition name="turn-dock">
          <span
            v-if="dockedTurnBadge && dockedTurnBadge.camp === 'Blue' && !turnBanner.visible"
            :key="dockedTurnBadge.text"
            class="turn-dock turn-dock--blue"
            :class="{ 'turn-dock--mine': dockedTurnBadge.isMine }"
            role="status"
            :aria-label="`${dockedTurnBadge.text} ${dockedTurnBadge.sub}`"
            data-testid="turn-dock"
          >
            <span class="turn-dock__avatar" aria-hidden="true">
              <img
                v-if="dockedTurnBadge.portrait && !dockedTurnBadgePortraitFailed"
                :src="dockedTurnBadge.portrait"
                alt=""
                draggable="false"
                @error="dockedTurnBadgePortraitFailed = true"
              />
            </span>
            <span class="turn-dock__text">{{ dockedTurnBadge.text }}</span>
            <span v-if="!dockedTurnBadge.isMine" class="turn-dock__verb">行动中</span>
            <span v-if="dockedTurnBadge.sub" class="turn-dock__sub">{{ dockedTurnBadge.sub }}</span>
          </span>
        </Transition>

        <div class="camp-center-metrics">
          <!-- :key 绑定数值，数值变化时重新挂载以触发 bump 动画 -->
          <span :key="'blue-morale-' + blueMorale" class="camp-score" data-camp-anchor="Blue:morale" title="士气">{{ blueMorale }}</span>
          <span
            v-for="effect in blueCampEffects"
            :key="effect.key + effect.sourceId"
            class="camp-effect"
            :title="campEffectTitle(effect)"
            data-testid="camp-persistent-effect"
          >{{ effect.label }}</span>
          <span class="camp-divider" aria-hidden="true"></span>
          <span class="camp-cup" title="星杯">
            <svg class="camp-icon" aria-hidden="true" focusable="false"><use href="#bt-hud-icon-cup" /></svg>
            <span :key="'blue-cups-' + blueCups" class="camp-num">{{ blueCups }}</span>
          </span>
          <span class="camp-gem" title="宝石" data-camp-anchor="Blue:gem">
            <svg class="camp-icon" aria-hidden="true" focusable="false"><use href="#bt-hud-icon-gem" /></svg>
            <span :key="'blue-gems-' + blueGems" class="camp-num">{{ blueGems }}</span>
          </span>
          <span class="camp-crystal" title="水晶" data-camp-anchor="Blue:crystal">
            <svg class="camp-icon" aria-hidden="true" focusable="false"><use href="#bt-hud-icon-crystal" /></svg>
            <span :key="'blue-crystals-' + blueCrystals" class="camp-num">{{ blueCrystals }}</span>
          </span>
        </div>
      </div>

      <div
        ref="deckCounterRef"
        class="top-deck-indicator"
        data-deck-anchor
        :class="{ 'top-deck-indicator--active': drawBursts.length > 0 }"
        title="当前公共牌堆剩余卡牌"
      >
        <span class="top-deck-label">公共牌堆</span>
        <span :key="'deck-' + deckCount" class="top-deck-count">{{ deckCount }}</span>
      </div>

      <Transition name="turn-banner">
        <div
          v-if="turnBanner.visible"
          :key="turnBanner.id"
          class="turn-banner"
          :class="{
            'turn-banner--red': turnBanner.camp === 'Red',
            'turn-banner--blue': turnBanner.camp === 'Blue',
            'turn-banner--mine': turnBanner.isMine,
          }"
          role="status"
          aria-live="polite"
          data-testid="turn-banner"
        >
          <span class="turn-banner__avatar" aria-hidden="true">
            <img
              v-if="turnBanner.portrait && !turnBannerPortraitFailed"
              :src="turnBanner.portrait"
              alt=""
              draggable="false"
              @error="turnBannerPortraitFailed = true"
            />
          </span>
          <span class="turn-banner__body">
            <span class="turn-banner__text" data-testid="turn-banner-text">{{ turnBanner.text }}</span>
            <span v-if="turnBanner.subtitle" class="turn-banner__sub" data-testid="turn-banner-sub">{{ turnBanner.subtitle }}</span>
          </span>
          <i class="turn-banner__gem" aria-hidden="true" />
        </div>
      </Transition>

      <div class="camp-bar camp-red-bar">
        <span class="camp-side-label camp-side-label-right">红阵营</span>
        <Transition name="turn-dock">
          <span
            v-if="dockedTurnBadge && dockedTurnBadge.camp === 'Red' && !turnBanner.visible"
            :key="dockedTurnBadge.text"
            class="turn-dock turn-dock--red"
            :class="{ 'turn-dock--mine': dockedTurnBadge.isMine }"
            role="status"
            :aria-label="`${dockedTurnBadge.text} ${dockedTurnBadge.sub}`"
            data-testid="turn-dock"
          >
            <span class="turn-dock__avatar" aria-hidden="true">
              <img
                v-if="dockedTurnBadge.portrait && !dockedTurnBadgePortraitFailed"
                :src="dockedTurnBadge.portrait"
                alt=""
                draggable="false"
                @error="dockedTurnBadgePortraitFailed = true"
              />
            </span>
            <span class="turn-dock__text">{{ dockedTurnBadge.text }}</span>
            <span v-if="!dockedTurnBadge.isMine" class="turn-dock__verb">行动中</span>
            <span v-if="dockedTurnBadge.sub" class="turn-dock__sub">{{ dockedTurnBadge.sub }}</span>
          </span>
        </Transition>

        <div class="camp-center-metrics">
          <span :key="'red-morale-' + redMorale" class="camp-score" data-camp-anchor="Red:morale" title="士气">{{ redMorale }}</span>
          <span
            v-for="effect in redCampEffects"
            :key="effect.key + effect.sourceId"
            class="camp-effect"
            :title="campEffectTitle(effect)"
            data-testid="camp-persistent-effect"
          >{{ effect.label }}</span>
          <span class="camp-divider" aria-hidden="true"></span>
          <span class="camp-cup" title="星杯">
            <svg class="camp-icon" aria-hidden="true" focusable="false"><use href="#bt-hud-icon-cup" /></svg>
            <span :key="'red-cups-' + redCups" class="camp-num">{{ redCups }}</span>
          </span>
          <span class="camp-gem" title="宝石" data-camp-anchor="Red:gem">
            <svg class="camp-icon" aria-hidden="true" focusable="false"><use href="#bt-hud-icon-gem" /></svg>
            <span :key="'red-gems-' + redGems" class="camp-num">{{ redGems }}</span>
          </span>
          <span class="camp-crystal" title="水晶" data-camp-anchor="Red:crystal">
            <svg class="camp-icon" aria-hidden="true" focusable="false"><use href="#bt-hud-icon-crystal" /></svg>
            <span :key="'red-crystals-' + redCrystals" class="camp-num">{{ redCrystals }}</span>
          </span>
        </div>
      </div>
      <nav ref="toolsNav" class="board-corner-tools" aria-label="对局菜单" @keydown.esc="closeBoardTools">
        <button ref="toolsToggle" class="mobile-tools-toggle" type="button"
          aria-label="对局菜单" aria-controls="board-tools" :aria-expanded="toolsOpen" @click="toolsOpen = !toolsOpen">
          <span aria-hidden="true">•••</span>
        </button>
        <div id="board-tools" class="board-tools-list" :class="{ 'board-tools-list--open': toolsOpen }">
          <SoundToggle />
          <BattleTurnRecord ref="turnBook" @read-turn="actions.readBattleTurn" />
          <BattlePreferences />
          <button
            v-if="isHostInRoom"
            type="button"
            class="host-dissolve-btn"
            @click="dissolveConfirmOpen = true"
          >
            解散房间
          </button>
        </div>
      </nav>
    </div>

    <div v-if="offlinePlayers.length > 0" class="disconnect-panel" :class="{ 'disconnect-panel-host': canHostTakeover }">
      <div class="disconnect-title">
        {{ canHostTakeover ? '玩家离线（房主可选择托管）' : '玩家离线，等待房主处理' }}
      </div>
      <div class="disconnect-list">
        <div v-for="p in offlinePlayers" :key="`offline-${p.id}`" class="disconnect-item">
          <span class="disconnect-name">{{ p.name }} ({{ p.id }})</span>
          <button
            v-if="canHostTakeover"
            class="disconnect-takeover-btn"
            type="button"
            @click="takeoverOfflinePlayer(p.id)"
          >
            机器人接管
          </button>
        </div>
      </div>
    </div>


    <div
      class="main-grid flex-1 min-h-0 min-w-0 mt-2 arena-blur-focus"
      
    >
      <section class="center-stage">
        <div class="stage-main">
          <div class="battle-table-scene" data-testid="battle-table-scene">
            <div class="battle-table-surface" aria-hidden="true">
              <div class="battle-table-ring battle-table-ring--outer" />
              <div class="battle-table-ring battle-table-ring--inner" />
              <div class="battle-table-orb">
                <span class="battle-table-orb__label">TURN</span>
                <span class="battle-table-orb__count">{{ deckCount }}</span>
              </div>
            </div>

            <div class="battle-seat-ring">
              <div
                v-for="(p, idx) in battleSeatPlayers"
                :key="p.id"
                class="player-anchor-wrap battle-table-seat"
                :class="[
                  `battle-table-seat--${idx}`,
                  p.camp === 'Red' ? 'battle-table-seat--red' : 'battle-table-seat--blue',
                  playerAnchorClasses(p.id, 'table'),
                  {
                    'battle-table-seat--me': p.id === myPlayerId,
                    'battle-table-seat--active': p.is_active,
                    'battle-table-seat--previewing': hoveredBattleSeatPlayerId === p.id,
                    'target-guide-pulse': promptNeedsTargetGuide && isPlayerSelectable(p.id),
                    'battle-table-seat--replace-next': skillTargetReplaceNextId === p.id
                  }
                ]"
                @dragover.prevent
                @drop.prevent="onCardDrop($event, p.id)"
                :data-player-anchor="p.id"
                :data-testid="`battle-table-seat-${idx}`"
                @mouseenter="hoveredBattleSeatPlayerId = p.id"
                @mouseleave="hoveredBattleSeatPlayerId = null"
              >
                <PlayerArea
                  :animate-form="snapshotStore.animateFormChanges && !presentation.effectiveReducedMotion"
                  :player="p"
                  :isMe="p.id === myPlayerId"
                  :isOpponent="p.camp !== myCamp"
                  :selectable="isPlayerSelectable(p.id)"
                  :debugTargetReason="playerSelectReason(p.id)"
                  :selected="isPlayerSelected(p.id)"
                  :turnOrder="turnOrderFor(p.id)"
                  :soulLinkBindingText="soulLinkBindingTextFor(p.id)"
                  :soulLinkBindingTitle="soulLinkBindingTitleFor(p.id)"
                  :fighterHundredDragonText="fighterHundredDragonByPlayer[p.id]?.text"
                  :fighterHundredDragonTitle="fighterHundredDragonByPlayer[p.id]?.title"
                  :fighterHundredDragonRole="fighterHundredDragonByPlayer[p.id]?.role"
                  :bloodSharedLifeText="bloodSharedLifeByPlayer[p.id]?.text"
                  :bloodSharedLifeTitle="bloodSharedLifeByPlayer[p.id]?.title"
                  :bloodSharedLifeRole="bloodSharedLifeByPlayer[p.id]?.role"
                  compact
                  @select="onTargetClick"
                  @cover-preview="(open) => (hoveredStatusRailPlayerId = open ? p.id : null)"
                />
                <div
                  v-if="battleStatusItemsForPlayer(p).length"
                  class="player-anchor-status-rail"
                  :class="idx <= 2 ? 'player-anchor-status-rail--right' : 'player-anchor-status-rail--left'"
                  aria-label="状态栏"
                  @mouseenter="hoveredStatusRailPlayerId = p.id"
                  @mouseleave="hoveredStatusRailPlayerId = null"
                >
                  <div
                    v-for="status in battleStatusItemsForPlayer(p)"
                    :key="`anchor-status-${p.id}-${status.key}`"
                    class="player-anchor-status-icon"
                    :class="[
                      `player-anchor-status-icon--${status.effect}`,
                      SEAL_FIELD_EFFECTS.has(status.effect) ? 'player-anchor-status-icon--seal' : '',
                    ]"
                    :title="status.label"
                    :aria-label="status.label"
                    tabindex="0"
                  >
                    <StatusEffectIcon :effect="status.effect" :count="status.count" />
                  </div>
                </div>
                <div
                  v-if="hoveredBattleSeatPlayerId === p.id && hoveredStatusRailPlayerId !== p.id && playerArtSrc(p)"
                  class="character-inspect-popout"
                  :class="[
                    idx <= 2 ? 'character-inspect-popout--from-left' : 'character-inspect-popout--from-right',
                    idx === 0 || idx === 3 ? 'character-inspect-popout--top' : '',
                    idx === 1 || idx === 4 ? 'character-inspect-popout--middle' : '',
                    idx === 2 || idx === 5 ? 'character-inspect-popout--bottom' : ''
                  ]"
                  aria-hidden="true"
                >
                  <div class="popout-mist" :class="p.camp === 'Red' ? 'mist-red' : 'mist-blue'"></div>

                  <div class="popout-particles">
                    <span
                      v-for="n in particleList"
                      :key="`particle-${p.id}-${n}`"
                      class="magic-particle"
                      :class="p.camp === 'Red' ? 'particle-red' : 'particle-blue'"
                      :style="getRandomParticleStyle()"
                    ></span>
                  </div>

                  <div class="active-character-preview" :style="{ '--form-accent': portraitForm(p.role, p.form)?.accent }" :class="p.camp === 'Red' ? 'preview-camp-red' : 'preview-camp-blue'">
                    <FormPortraitGlow :accent="portraitForm(p.role, p.form)?.accent" />
                    <span v-if="p.id === myPlayerId" class="my-status-self-badge active-popout-self-badge">你</span>
                    <span v-if="p.is_active" class="my-status-state-badge active-popout-state-badge">当前行动</span>

                    <div class="my-status-portrait-column active-popout-portrait-column">
                      <img
                        v-if="playerArtSrc(p)"
                        class="my-status-portrait active-popout-portrait"
                        :src="playerArtSrc(p)"
                        :alt="roleNameForPlayer(p)"
                      >
                      <span v-else class="my-status-portrait my-status-portrait--placeholder active-popout-portrait-placeholder">
                        {{ (roleNameForPlayer(p) || '?').charAt(0) }}
                      </span>
                    </div>

                    <div class="player-overlay my-status-overlay active-popout-overlay">
                      <div class="player-overlay-title-row">
                        <span class="text-sm" aria-hidden="true">{{ p.camp === 'Red' ? '🔴' : '🔵' }}</span>
                        <span class="player-overlay-role" :title="roleNameForPlayer(p)">{{ roleNameForPlayer(p) }}</span>
                      </div>

                      <div class="player-overlay-player" :title="`玩家：${p.name || p.id}`">
                        玩家：{{ p.name || p.id }}
                      </div>

                      <div class="player-overlay-stats">
                        <div class="player-overlay-stat">
                          <span aria-hidden="true">💖</span>
                          <span>{{ p.heal }}/{{ p.max_heal }}</span>
                        </div>
                        <div class="player-overlay-stat" :title="`手牌 ${handCountForPlayer(p)}/${maxHandForPlayer(p)}`">
                          <span aria-hidden="true">🃏</span>
                          <span>{{ handCountForPlayer(p) }}/{{ maxHandForPlayer(p) }}</span>
                        </div>
                        <div v-if="(p.gem || 0) + (p.crystal || 0) > 0" class="player-overlay-resource">
                          <span v-if="p.gem" class="my-status-resource my-status-resource--gem">
                            <span aria-hidden="true">♦</span>{{ p.gem }}
                          </span>
                          <span v-if="p.crystal" class="my-status-resource my-status-resource--crystal">
                            <span aria-hidden="true">🔷</span>{{ p.crystal }}
                          </span>
                        </div>
                      </div>

                      <ul
                        v-if="seatMarkRowsFor(p).length"
                        class="active-popout-marks"
                        :class="{ 'active-popout-marks--dense': seatMarkRowsFor(p).length > 4 }"
                        aria-label="标记明细"
                      >
                        <li
                          v-for="row in seatMarkRowsFor(p)"
                          :key="`popout-mark-${p.id}-${row.kind}-${row.key}`"
                          class="active-popout-mark"
                        >
                          <span class="active-popout-mark-icon" :class="`active-popout-mark-icon--${row.kind}`">
                            <BattleMarkIcon :kind="row.kind" :mark-key="row.key" />
                          </span>
                          <span class="active-popout-mark-body">
                            <span class="active-popout-mark-head">
                              <span class="active-popout-mark-name">{{ row.label }}</span>
                              <span v-if="row.amount" class="active-popout-mark-amount">{{ row.amount }}</span>
                            </span>
                            <span v-if="row.hint" class="active-popout-mark-hint">{{ row.hint }}</span>
                          </span>
                        </li>
                      </ul>
                    </div>
                  </div>
                </div>
              </div>
            </div>
          </div>

          <div class="center-battle battle-field">
            <BattleZone
              class="battle-zone-fill"
              :stage-overlay-active="stageOverlayEnabled"
              :narrative-suspended="!!hoveredBattleSeatPlayerId"
              :actor-seat-positions="battleSeatPositionByPlayerId"
            />
          </div>

        </div>

        <div class="bottom-hud flex-shrink-0 min-h-0 mt-2">
          <div class="bottom-hud-main">
            <div
              class="my-status-strip"
              :class="{
                'my-status-strip--empty': !myAreaPlayer,
                'my-status-strip--active': isMyTurn || isPromptForMe,
                'my-status-strip--in-form': !!myStatusForm
              }"
              :style="myStatusForm ? { '--form-accent': myStatusForm.accent } : undefined"
              data-testid="my-status-strip"
            >
              <template v-if="myAreaPlayer">
                <FormPortraitGlow :accent="myStatusForm?.accent" :animate="snapshotStore.animateFormChanges && !presentation.effectiveReducedMotion" />
                <span class="my-status-self-badge">你</span>
                <span v-if="isMyTurn || isPromptForMe" class="my-status-state-badge">
                  {{ isMyTurn ? '当前行动' : '等待响应' }}
                </span>
                <div class="my-status-portrait-column">
                  <img
                    v-if="myStatusPortraitSrc"
                    class="my-status-portrait"
                    :src="myStatusPortraitSrc"
                    :alt="myStatusRoleName"
                    :title="myStatusRoleName"
                  >
                  <span
                    v-else
                    class="my-status-portrait my-status-portrait--placeholder"
                    :title="myStatusRoleName || '当前角色'"
                    aria-hidden="true"
                  >
                    {{ (myStatusRoleName || '?').charAt(0) }}
                  </span>
                </div>
                <span
                  class="my-status-emblem"
                  :class="myAreaPlayer.camp === 'Red' ? 'my-status-emblem--red' : 'my-status-emblem--blue'"
                  :title="myAreaPlayer.camp === 'Red' ? '红方' : '蓝方'"
                  aria-hidden="true"
                />
                <div class="player-overlay my-status-overlay">
                  <!-- 形态 / 持续效果 / 指示物 -->
                  <div
                    v-if="myStatusForm || myStatusPersistentEffects.length || myStatusTokens.length"
                    class="my-status-chips"
                    data-testid="my-status-chips"
                  >
                    <span v-if="myStatusForm" class="my-status-chip my-status-chip--form" :title="myStatusForm.label">
                      {{ myStatusForm.label }}
                    </span>
                    <span
                      v-for="effect in myStatusPersistentEffects"
                      :key="effect.key"
                      class="my-status-chip my-status-chip--effect"
                      :title="effect.hint"
                    >
                      {{ effect.label }}<span v-if="effect.valueText" class="my-status-chip__value">{{ effect.valueText }}</span>
                    </span>
                    <span
                      v-for="token in myStatusTokens"
                      :key="token.key"
                      class="my-status-chip"
                      :title="token.hint ? `${token.label}: ${token.value}（${token.hint}）` : `${token.label}: ${token.value}`"
                      :data-mark-key="token.key"
                    >
                      <span v-if="token.mark" class="my-status-chip__icon"><BattleMarkIcon kind="token" :mark-key="token.key" /></span>
                      <span v-else>{{ token.label }}</span>
                      <span class="my-status-chip__value">{{ token.cap ? `${token.value}/${token.cap}` : token.value }}</span>
                    </span>
                  </div>

                  <div class="player-overlay-title-row">
                    <span class="text-sm" aria-hidden="true">{{ myAreaPlayer.camp === 'Red' ? '🔴' : '🔵' }}</span>
                    <span class="player-overlay-role" :title="myStatusRoleName">{{ myStatusRoleName }}</span>
                    <button
                      v-if="myStatusHasSkills"
                      type="button"
                      class="my-status-skill-btn"
                      data-testid="my-status-skill-btn"
                      @click.stop="openMySkillModal($event)"
                    >
                      技能
                    </button>
                  </div>

                  <div class="player-overlay-player" :title="`玩家：${myAreaPlayer.name || myAreaPlayer.id}`">
                    玩家：{{ myAreaPlayer.name || myAreaPlayer.id }}
                  </div>

                  <div class="player-overlay-stats">
                    <div class="player-overlay-stat">
                      <svg class="my-status-icon" aria-hidden="true"><use href="#bt-hud-heal" /></svg>
                      <span>{{ myAreaPlayer.heal }}/{{ myAreaPlayer.max_heal }}</span>
                    </div>
                    <div class="player-overlay-stat" :title="`手牌 ${myStatusHandCount}/${myStatusMaxHand}`">
                      <svg class="my-status-icon" aria-hidden="true"><use href="#bt-hud-hand" /></svg>
                      <span>{{ myStatusHandCount }}/{{ myStatusMaxHand }}</span>
                    </div>
                    <div v-if="(myAreaPlayer.gem || 0) + (myAreaPlayer.crystal || 0) > 0" class="player-overlay-resource">
                      <span v-if="myAreaPlayer.gem" class="my-status-resource my-status-resource--gem">
                        <span aria-hidden="true">♦</span>{{ myAreaPlayer.gem }}
                      </span>
                      <span v-if="myAreaPlayer.crystal" class="my-status-resource my-status-resource--crystal">
                        <span aria-hidden="true">🔷</span>{{ myAreaPlayer.crystal }}
                      </span>
                    </div>
                  </div>

                  <div
                    class="my-status-progress"
                    :class="{ 'my-status-progress--over': myStatusMaxHand > 0 && myStatusHandCount > myStatusMaxHand }"
                    role="progressbar"
                    :aria-label="`手牌 ${myStatusHandCount}/${myStatusMaxHand}`"
                    :aria-valuenow="myStatusHandCount"
                    aria-valuemin="0"
                    :aria-valuemax="myStatusMaxHand"
                  >
                    <span
                      class="my-status-progress__fill"
                      :style="{ width: `${myStatusMaxHand > 0 ? Math.min(100, Math.round((myStatusHandCount / myStatusMaxHand) * 100)) : 0}%` }"
                    />
                  </div>

                  <div v-if="myFieldStatusItems.length" class="player-overlay-effects">
                    <div
                      v-for="field in myFieldStatusItems"
                      :key="`field-${field.key}`"
                      class="effect-icon-item"
                      :title="field.label"
                    >
                      <StatusEffectIcon :effect="field.effect" />
                    </div>
                  </div>
                </div>
              </template>
            </div>
            <div
              class="hand-rail bottom-slot-hand rounded-lg sm:rounded-xl min-h-0"
              :class="{
                'hand-rail--prompt-guide': promptNeedsCardGuide,
                'hand-rail--overflow-discard': promptNeedsOverflowDiscardGuide
              }"
            >
              <div
                v-if="expansionGroups.length > 0"
                class="expansion-tray"
                :class="{
                  'expansion-tray--open': expansionOpen,
                  'expansion-tray--choosing': expansionChoosing,
                  'expansion-tray--pinned': expansionIsPinned
                }"
                @pointerenter="clearExpansionHoverTimer"
                @pointerleave="onExpansionPointerLeave"
              >
                <!-- 立绘旁的种类标记：图标 + 名称 + 数量，无边框 -->
                <ul class="expansion-chips" aria-label="扩展区">
                  <li v-for="group in expansionGroups" :key="`chip-${group.key}`">
                    <button
                      type="button"
                      class="expansion-chip"
                      :class="{
                        'expansion-chip--active': expansionActiveGroupKey === group.key,
                        'expansion-chip--choosing': expansionChoosingGroupKey === group.key && expansionChoosing,
                        'expansion-chip--exclusive': group.key === EXCLUSIVE_GROUP_KEY
                      }"
                      :style="{ '--xp-tint': expansionGroupView(group.key).tint }"
                      :aria-label="`扩展区 ${group.label} ×${group.count}`"
                      :aria-expanded="expansionActiveGroupKey === group.key"
                      aria-controls="expansion-fan"
                      @pointerenter="onExpansionChipPointerEnter($event, group.key)"
                      @click="onExpansionChipClick(group.key)"
                    >
                      <ExpansionTypeTile :group-key="group.key" :active="expansionActiveGroupKey === group.key" />
                      <span class="expansion-chip-text">
                        <span class="expansion-chip-label">{{ group.label }}</span>
                        <span class="expansion-chip-count">×{{ group.count }}</span>
                      </span>
                    </button>
                  </li>
                </ul>

                <!-- 悬停 / 固定的那一种：牌从图标右侧依次滑出，浮在手牌上方 -->
                <Transition name="xp-fan">
                  <div
                    v-if="expansionActiveGroup"
                    id="expansion-fan"
                    class="expansion-fan"
                    :style="{ '--xp-tint': expansionGroupView(expansionActiveGroup.key).tint }"
                    data-testid="expansion-drawer"
                    :data-group="expansionActiveGroup.key"
                  >
                    <!-- 选择中：技能名与完整提示已在决策面板里，这里只留进度与确认 -->
                    <div v-if="expansionSelectionHeader" class="expansion-select-head">
                      <span class="expansion-select-title">{{ expansionSelectionHeader.title }}</span>
                      <span
                        v-if="expansionSelectionHeader.max > 0"
                        class="expansion-select-progress"
                        aria-live="polite"
                      >
                        已选 <b class="expansion-select-num">{{ expansionSelectionHeader.selected }}</b>/{{ expansionSelectionHeader.max }}
                        <span class="expansion-select-bar" aria-hidden="true">
                          <span
                            class="expansion-select-bar__fill"
                            :style="{ width: `${Math.min(100, (expansionSelectionHeader.selected / expansionSelectionHeader.max) * 100)}%` }"
                          />
                        </span>
                      </span>
                      <button
                        v-if="promptNeedsCocoonGuide && cocoonPromptContext.mode === 'cards'"
                        class="expansion-cocoon-confirm-btn"
                        :class="{ 'expansion-cocoon-confirm-btn--disabled': !canConfirmCocoonSelection }"
                        :disabled="!canConfirmCocoonSelection"
                        @click="confirmCocoonSelection"
                      >
                        确认
                      </button>
                    </div>

                    <div v-if="!expansionSelectionHeader" class="expansion-fan-head">
                      <span class="expansion-fan-title">{{ expansionActiveGroup.label }}<span class="expansion-fan-count">×{{ expansionActiveGroup.count }}</span></span>
                      <span class="expansion-fan-sub">
                        {{ expansionActiveGroup.key === EXCLUSIVE_GROUP_KEY ? '正面可见 · 可像手牌一样打出' : '盖牌 · 牌面仅自己可见' }}
                      </span>
                      <button
                        v-if="expansionIsPinned"
                        type="button"
                        class="expansion-fan-close"
                        aria-label="收起扩展区"
                        @click="collapseExpansion"
                      >
                        收起
                      </button>
                    </div>

                    <!-- 换种类时重建，牌重新依次滑出 -->
                    <div :key="expansionActiveGroup.key" class="expansion-fan-cards">
                      <template v-if="expansionActiveGroup.key === EXCLUSIVE_GROUP_KEY">
                        <div
                          v-for="(card, idx) in myExclusiveCards"
                          :key="`exclusive-${card.id || idx}`"
                          class="expansion-fan-card expansion-exclusive-item"
                          :class="{ 'expansion-exclusive-item--playable': isExclusivePlayable(card) }"
                          :style="{ '--i': idx }"
                        >
                          <CardComponent :card="card" battle-mini />
                          <span class="expansion-exclusive-tag">{{ isExclusivePlayable(card) ? '可打出' : '专属' }}</span>
                        </div>
                      </template>
                      <template v-else>
                        <div
                          v-for="(cover, idx) in expansionActiveCovers"
                          :key="`cover-${cover.fieldCard.card.id || cover.fieldIndex}`"
                          class="expansion-fan-card"
                          :style="{ '--i': idx }"
                        >
                          <CoverCard
                            :card="cover.fieldCard.card"
                            :effect="cover.fieldCard.effect"
                            :index="cover.fieldIndex"
                            :test-id="`cover-card-${cover.fieldIndex}`"
                            :selectable="isCoverSelectable(cover.fieldIndex)"
                            :selected="isCoverSelected(cover.fieldIndex)"
                            :choosing="expansionChoosing"
                            face-up
                            @click="onCoverCardClick"
                          />
                        </div>
                      </template>
                    </div>
                  </div>
                </Transition>
              </div>
              <Transition name="guide-hint" mode="out-in">
                <div
                  v-if="promptNeedsOverflowDiscardGuide"
                  key="overflow-discard-guide"
                  class="overflow-discard-guide"
                >
                  <div class="overflow-discard-guide__head">
                    <div class="overflow-discard-guide__title">爆牌弃牌阶段</div>
                    <span
                      class="overflow-discard-guide__counter"
                      :class="{ 'overflow-discard-guide__counter--ready': overflowDiscardCount !== null && selectedHandIndexes.length === overflowDiscardCount }"
                      data-testid="overflow-discard-counter"
                      aria-live="polite"
                    >
                      已选 {{ selectedHandIndexes.length }}{{ overflowDiscardCount !== null ? ` / ${overflowDiscardCount}` : '' }}
                    </span>
                  </div>
                  <div class="overflow-discard-guide__desc">
                    {{ overflowDiscardGuideText }}
                  </div>
                </div>
                <div
                  v-else-if="promptNeedsCardGuide"
                  key="prompt-card-guide"
                  class="prompt-card-guide-chip"
                >
                  点击下方手牌完成选择
                </div>
              </Transition>
              <div
                class="overflow-x-auto hand-list" data-hand-anchor
                @touchstart.passive="startHandSwipe" @touchmove="moveHandSwipe"
                @touchend="handSwipe = null" @touchcancel="handSwipe = null"
              >
                <div
                  class="hand-card-row hand-fan"
                  :class="{ 'hand-fan--crowded': myHandEntries.length >= 8, 'hand-fan--choosing': isHandChoosing }"
                  :style="{ '--fan-n': myHandEntries.length }"
                >
                  <div
                    v-for="(entry, fanIdx) in myHandEntries"
                    :key="entry.card.id"
                    :draggable="isCardSelectableForAction(entry.index)"
                    @dragstart="onCardDragStart($event, entry.index)"
                    @dragend="draggedCardIndex = null"
                    class="hand-fan-slot"
                    :class="{ 'hand-fan-slot--available': isHandChoosing && isCardSelectableForAction(entry.index), 'hand-fan-slot--unavailable': isHandChoosing && !isCardSelectableForAction(entry.index) }"
                    :style="{ '--fan-t': fanIdx - (myHandEntries.length - 1) / 2 }"
                  >
                  <span v-if="isHandChoosing && skillMode === 'choosing_exclusive' && isCardSelectableForAction(entry.index)" class="hand-choice-label">{{ selectedSkill?.title }} · 可选</span>
                  <CardComponent
                    :card="entry.card"
                    :index="entry.index"
                    :effective-element="effectiveHandCardElement(entry.card)"
                    :effective-element-hint="effectiveHandCardHint(entry.card)"
                    medium
                    hand-card
                    :selectable="isCardSelectableForAction(entry.index)"
                    :selected="isHandSelected(entry.index)"
                    @click="onCardClick(entry.index)"
                  />
                  </div>
              </div>
          <div v-if="myHand.length === 0" class="hand-empty-text py-4 text-sm">没有手牌</div>
        </div>
              <div class="hand-cradle" aria-hidden="true" />
      </div>
            <div
              v-if="!skillIntro"
              class="right-action-dock"
              :class="{
                'right-action-dock--active': isMyTurn || isPromptForMe,
                'right-action-dock--confirm-pulse': isPromptForMe && (promptNeedsOverflowDiscardGuide || promptNeedsCardGuide),
                'right-action-dock--confirm-ready': promptNeedsOverflowDiscardGuide && overflowDiscardCount !== null && selectedHandIndexes.length === overflowDiscardCount
              }"
            >
              <div v-if="interruptStore.submissionTimedOut" class="submission-retry" role="status">
                尚未收到操作回执
                <button type="button" class="dc-pill" data-testid="retry-submission" @click="actions.retrySubmission()">重试同一操作</button>
              </div>
              <ActionPanel />
            </div>
      </div>
        </div>
      </section>
    </div>

    <div v-if="!stageOverlayEnabled && drawFlightCards.length > 0" class="draw-flight-layer">
      <div
        v-for="card in drawFlightCards"
        :key="card.id"
        class="draw-flight-card"
        :style="drawFlightStyle(card)"
      >
        <div class="draw-flight-card-face" />
      </div>
    </div>

    <!-- Toast 通知（参考 noname） -->
    <Transition name="toast">
      <div
        v-if="errorMessage"
        class="toast error"
        role="alert"
      >
        {{ errorMessage }}
      </div>
    </Transition>
    <!-- 伤害结算通知弹框 -->

    <!-- 技能详情中央弹窗（所有人可查看任意角色） -->
    <SkillDetailModal
      :character="skillModalCharacter"
      :visible="!!skillModalCharacterId"
      :anchor="skillModalAnchor"
      :guided-skill-id="skillModalCharacterId === myStatusRoleId ? skillIntro?.skill_id : undefined"
      @close="uiStore.openSkillModal(null)"
    />

    <Transition name="game-end">
      <div v-if="isGameEnded && endPresentationReady" class="game-end-overlay">
        <div class="game-end-card">
          <BattleTurnRecord @read-turn="actions.readBattleTurn" />
          <div class="game-end-title">{{ gameEndTitle }}</div>
          <div class="game-end-message">{{ gameEndMessage || '游戏结束' }}</div>

          <div class="game-end-layout">
            <section class="game-end-summary">
              <div class="summary-title">胜利条件判定点</div>
              <div class="summary-end-reason">{{ gameEndReasonSummary }}</div>
              <div class="summary-source" v-if="gameEndSnapshot?.endCauseSource">
                来源：{{ gameEndSnapshot.endCauseSource }}
                <span v-if="gameEndSnapshot.endMoraleCamp">
                  （{{ campLabel(gameEndSnapshot.endMoraleCamp) }}{{ gameEndSnapshot.endMoraleLoss ? ` -${gameEndSnapshot.endMoraleLoss}` : '' }}）
                </span>
              </div>
              <div class="summary-source" v-else>
                来源：无明确记录（以服务端结算为准）
              </div>
              <div class="summary-metrics">
                <div class="metric-item">
                  <span>红方士气</span>
                  <strong>{{ gameEndSnapshot?.finalRedMorale ?? redMorale }}</strong>
                </div>
                <div class="metric-item">
                  <span>蓝方士气</span>
                  <strong>{{ gameEndSnapshot?.finalBlueMorale ?? blueMorale }}</strong>
                </div>
                <div class="metric-item">
                  <span>红方星杯</span>
                  <strong>{{ gameEndSnapshot?.finalRedCups ?? redCups }}</strong>
                </div>
                <div class="metric-item">
                  <span>蓝方星杯</span>
                  <strong>{{ gameEndSnapshot?.finalBlueCups ?? blueCups }}</strong>
                </div>
              </div>
            </section>

            <section class="game-end-review">
              <div class="review-block">
                <div class="review-title">爆士气排行（高到低）</div>
                <div v-if="moraleBurstRanking.length === 0" class="review-empty">
                  暂无可复盘的爆士气记录
                </div>
                <div v-else class="review-list">
                  <div v-for="(item, idx) in moraleBurstRanking" :key="item.id" class="review-row">
                    <span class="review-rank">#{{ idx + 1 }}</span>
                    <span class="review-camp">{{ campLabel(item.camp) }}</span>
                    <span class="review-delta">-{{ Math.abs(item.delta) }}</span>
                    <span class="review-source">{{ item.source }}</span>
                  </div>
                </div>
              </div>

              <div class="review-block">
                <div class="review-title">士气变化来源</div>
                <div v-if="moraleChangesForReview.length === 0" class="review-empty">
                  本局暂无士气变化记录
                </div>
                <div v-else class="review-list review-list-history">
                  <div v-for="item in moraleChangesForReview" :key="`history-${item.id}`" class="review-row review-row-history">
                    <span class="review-camp">{{ campLabel(item.camp) }}</span>
                    <span class="review-flow">{{ item.before }}→{{ item.after }}（{{ moraleDeltaLabel(item.delta) }}）</span>
                    <span class="review-source">{{ item.source }}</span>
                  </div>
                </div>
              </div>
            </section>
          </div>

          <button class="game-end-btn" @click="leaveToLobby">返回房间大厅</button>
        </div>
      </div>
    </Transition>
    <!-- 双人关联连线 SVG 层 -->
    <svg v-if="linkLines.length" class="link-lines-layer" aria-hidden="true">
      <defs>
        <filter id="link-glow">
          <feGaussianBlur stdDeviation="2" result="blur" />
          <feMerge><feMergeNode in="blur"/><feMergeNode in="SourceGraphic"/></feMerge>
        </filter>
      </defs>
      <path
        v-for="link in linkLines"
        :key="link.id"
        :d="link.path"
        :stroke="link.color"
        :stroke-width="link.strokeWidth"
        fill="none"
        :opacity="link.strokeOpacity"
        stroke-dasharray="6 4"
        filter="url(#link-glow)"
        class="link-line"
      />
    </svg>

    <StageOverlay v-if="stageOverlayEnabled" :root-el="boardRootRef" @review-turn="turnBook?.show($event)" />
    <PublicCardReader v-if="sceneRecord.reader" :readings="sceneRecord.reader.readings" :start-key="sceneRecord.reader.key" @close="sceneRecord.closeReader" />
    <DecisionDock />
    <!-- 技能发动流程的选牌 / 选目标步骤由 ActionPanel 传送到这里（手牌上方） -->
    <div id="decision-skill-slot" class="decision-skill-slot" />
  </div>
</template>

<style scoped>
.board-shell--reduced-motion *, .board-shell--reduced-motion *::before, .board-shell--reduced-motion *::after { animation:none!important; transition:none!important; }
.submission-retry {
  display: grid;
  gap: 8px;
  padding: 10px;
  color: var(--sc-paper);
  background: var(--sc-surface);
  position: absolute;
  bottom: calc(100% + 6px);
  left: 0;
  right: 0;
  border: 1px solid var(--sc-line);
  border-left: 3px solid var(--sc-gold);
  border-radius: var(--sc-radius);
  box-shadow: var(--sc-frame-shadow);
}

.game-end-enter-active,
.game-end-leave-active {
  transition: opacity 0.24s ease;
}

.game-end-enter-from,
.game-end-leave-to {
  opacity: 0;
}

.link-lines-layer {
  position: absolute;
  inset: 0;
  width: 100%;
  height: 100%;
  z-index: 50;
  pointer-events: none;
  overflow: visible;
}

.link-line {
  transition: opacity 0.3s ease;
}

/* 连线中点图标 */
.game-end-overlay {
  position: absolute;
  inset: 0;
  z-index: 80;
  display: flex;
  align-items: center;
  justify-content: center;
  background: var(--sc-scrim);
  backdrop-filter: blur(4px);
}

.game-end-card {
  width: min(calc(96 * var(--vw, 1vw)), 920px);
  max-height: calc(84 * var(--vh, 1vh));
  overflow: hidden;
  border-radius: var(--sc-radius);
  border: 1px solid var(--sc-line);
  background: var(--sc-surface);
  box-shadow: var(--sc-frame-shadow);
  padding: 22px 20px 18px;
  text-align: center;
  display: flex;
  flex-direction: column;
  color: var(--sc-paper);
}

.game-end-title {
  font-family: var(--sc-font-title);
  font-size: 28px;
  line-height: 1.1;
  font-weight: 700;
  color: var(--sc-gold);
  letter-spacing: 0.06em;
  text-shadow: 0 2px 10px rgba(12, 6, 2, 0.58);
}

.game-end-message {
  margin-top: 10px;
  font-size: 14px;
  color: var(--sc-muted);
  line-height: 1.5;
}

.game-end-layout {
  margin-top: 14px;
  display: grid;
  grid-template-columns: minmax(0, 0.95fr) minmax(0, 1.05fr);
  gap: 12px;
  min-height: 0;
  overflow: hidden;
}

.game-end-summary,
.game-end-review {
  border-radius: var(--sc-radius);
  border: 1px solid var(--bt-hairline-soft);
  background: var(--sc-panel);
  text-align: left;
  padding: 12px;
}

.summary-title,
.review-title {
  font-size: 12px;
  letter-spacing: 0.08em;
  font-weight: 700;
  color: var(--sc-gold);
  margin-bottom: 6px;
}

.summary-end-reason {
  color: var(--sc-paper);
  font-size: 15px;
  font-weight: 700;
  line-height: 1.35;
}

.summary-source {
  margin-top: 6px;
  font-size: 12px;
  color: var(--sc-muted);
  line-height: 1.4;
}

.summary-metrics {
  margin-top: 10px;
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 8px;
}

.metric-item {
  border-radius: var(--sc-radius);
  border: 1px solid var(--bt-hairline-soft);
  background: var(--sc-ink);
  padding: 8px 10px;
  display: flex;
  align-items: center;
  justify-content: space-between;
  color: var(--sc-muted);
  font-size: 12px;
}

.metric-item strong {
  color: var(--sc-paper);
  font-size: 16px;
  font-weight: 800;
}

.game-end-review {
  display: flex;
  flex-direction: column;
  gap: 10px;
}

.review-block {
  min-height: 0;
}

.review-empty {
  border-radius: var(--sc-radius);
  border: 1px dashed var(--sc-line);
  color: var(--sc-muted);
  background: var(--sc-ink);
  padding: 10px;
  font-size: 12px;
}

.review-list {
  display: flex;
  flex-direction: column;
  gap: 6px;
  max-height: 132px;
  overflow: auto;
  padding-right: 4px;
}

.review-list-history {
  max-height: 164px;
}

.review-row {
  border-radius: var(--sc-radius);
  border: 1px solid var(--bt-hairline-soft);
  background: var(--sc-ink);
  padding: 7px 8px;
  display: grid;
  grid-template-columns: auto auto auto minmax(0, 1fr);
  gap: 8px;
  align-items: center;
  font-size: 12px;
  color: var(--sc-paper);
}

.review-row-history {
  grid-template-columns: auto auto minmax(0, 1fr);
}

.review-rank {
  color: var(--sc-gold);
  font-weight: 700;
}

.review-camp {
  color: var(--sc-muted);
  font-weight: 600;
}

.review-delta {
  color: var(--bt-danger);
  font-weight: 700;
}

.review-flow {
  color: var(--sc-paper);
  font-weight: 600;
}

.review-source {
  color: var(--sc-muted);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.game-end-btn {
  margin-top: 18px;
  width: 100%;
  height: 40px;
  border-radius: var(--sc-radius);
  border: 1px solid var(--sc-line);
  background: var(--sc-primary);
  color: var(--sc-on-primary);
  font-size: 14px;
  font-weight: 600;
  letter-spacing: 0.02em;
  transition: transform 0.14s ease, box-shadow 0.14s ease, filter 0.14s ease;
}

@container stage (max-width: 900px) {
  .game-end-card {
    width: min(calc(96 * var(--vw, 1vw)), 640px);
    max-height: calc(88 * var(--vh, 1vh));
  }

  .game-end-layout {
    grid-template-columns: 1fr;
    overflow: auto;
    padding-right: 2px;
  }

  .review-list,
  .review-list-history {
    max-height: none;
  }
}

.game-end-btn:hover {
  transform: translateY(-1px);
  box-shadow: 0 10px 18px rgba(102, 61, 23, 0.36);
  filter: brightness(1.03);
}

.game-end-btn:active {
  transform: translateY(0);
}

/* 回合横幅：位于牌桌之上（seat 12 / 战斗区 5），低于提示/操作坞（24+）与连线层 */
/* 放在顶部 HUD 内、居中压在牌堆上：落在两侧阵营分数之间的空白段，不遮挡下方的战斗链 */
.turn-banner {
  /* 阵营色只做点缀：细线、头像光圈、菱形 */
  --turn-banner-camp: var(--sc-brass);
  --turn-banner-camp-glow: rgba(201, 164, 92, 0.35);
  position: absolute;
  left: 50%;
  top: 50%;
  z-index: 25;
  transform: translate(-50%, -50%);
  display: flex;
  align-items: center;
  gap: 12px;
  min-width: 260px;
  /* 两侧阵营分数约占到 30% / 70%，中间 40% 是空白段 */
  max-width: min(440px, calc(38 * var(--vw, 1vw)));
  height: 60px;
  padding: 0 34px 0 8px;
  pointer-events: none;
  /* 切角徽章：左右两端斜切 */
  clip-path: polygon(14px 0, calc(100% - 14px) 0, 100% 50%, calc(100% - 14px) 100%, 14px 100%, 0 50%);
  background:
    linear-gradient(90deg, transparent, var(--turn-banner-camp) 18%, var(--turn-banner-camp) 82%, transparent) top / 100% 1px no-repeat,
    linear-gradient(90deg, transparent, var(--turn-banner-camp) 18%, var(--turn-banner-camp) 82%, transparent) bottom / 100% 1px no-repeat,
    radial-gradient(120% 140% at 22% 50%, var(--turn-banner-camp-glow), transparent 60%),
    var(--sc-surface);
  filter: drop-shadow(0 6px 14px rgba(0, 0, 0, 0.55));
}

.turn-banner--red {
  --turn-banner-camp: var(--sc-red);
  --turn-banner-camp-glow: rgba(192, 48, 60, 0.32);
}

.turn-banner--blue {
  --turn-banner-camp: var(--sc-blue);
  --turn-banner-camp-glow: rgba(59, 111, 216, 0.32);
}

/* 轮到我：金色描边加强 + 一次光扫 */
.turn-banner--mine {
  --turn-banner-camp: var(--sc-gold);
  --turn-banner-camp-glow: rgba(255, 217, 138, 0.3);
}
.turn-banner--mine::after {
  content: '';
  position: absolute;
  inset: 0;
  background: linear-gradient(105deg, transparent 35%, rgba(255, 236, 190, 0.28) 50%, transparent 65%);
  transform: translateX(-100%);
  animation: turn-banner-sweep 1.1s ease-out 0.25s both;
}

.turn-banner__avatar {
  position: relative;
  flex: none;
  width: 46px;
  height: 46px;
  border-radius: 50%;
  overflow: hidden;
  background: var(--bt-bg-1, #111722);
  box-shadow:
    0 0 0 2px var(--turn-banner-camp),
    0 0 0 4px rgba(0, 0, 0, 0.55),
    0 0 12px var(--turn-banner-camp-glow);
}
.turn-banner__avatar img {
  width: 100%;
  height: 100%;
  object-fit: cover;
  object-position: center 18%;
}

.turn-banner__body {
  display: flex;
  flex-direction: column;
  min-width: 0;
  line-height: 1.2;
}

.turn-banner__text {
  color: #f4ecd8;
  font-size: clamp(16px, calc(1.5 * var(--vw, 1vw)), 20px);
  font-weight: 800;
  letter-spacing: 0.12em;
  text-shadow: 0 1px 0 rgba(0, 0, 0, 0.6);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}
.turn-banner--mine .turn-banner__text {
  color: #ffd98a;
}

.turn-banner__sub {
  margin-top: 3px;
  font-size: 12px;
  letter-spacing: 0.08em;
  color: var(--bt-text-sub, #9aa4b5);
  white-space: nowrap;
}

.turn-banner__gem {
  position: absolute;
  right: 16px;
  top: 50%;
  width: 8px;
  height: 8px;
  transform: translateY(-50%) rotate(45deg);
  background: var(--turn-banner-camp);
  box-shadow: 0 0 8px var(--turn-banner-camp-glow);
}

/* 常驻停靠徽章：阵营条内侧（靠中间牌堆一侧）的紧凑胶囊，阵营色细描边 */
.turn-dock {
  --turn-dock-camp: var(--camp-accent, #c9a45c);
  position: absolute;
  top: 50%;
  z-index: 2;
  transform: translateY(-50%);
  display: inline-flex;
  align-items: center;
  gap: 6px;
  height: 30px;
  max-width: 40%;
  padding: 0 12px 0 3px;
  border-radius: 999px;
  pointer-events: none;
  white-space: nowrap;
  background: linear-gradient(180deg, rgba(20, 27, 39, 0.92), rgba(11, 15, 22, 0.92));
  box-shadow:
    inset 0 0 0 1px color-mix(in srgb, var(--turn-dock-camp) 70%, transparent),
    0 0 10px color-mix(in srgb, var(--turn-dock-camp) 30%, transparent);
}
/* 蓝方条在左：贴右端（靠牌堆）；红方条在右：贴左端 */
.turn-dock--blue {
  right: calc(var(--camp-chamfer, 16px) + 10px);
}
.turn-dock--red {
  left: calc(var(--camp-chamfer, 16px) + 10px);
}
.turn-dock--mine {
  --turn-dock-camp: #ffd98a;
}
.turn-dock__avatar {
  flex: none;
  width: 24px;
  height: 24px;
  border-radius: 50%;
  overflow: hidden;
  background: var(--bt-bg-1, #111722);
  box-shadow: 0 0 0 1.5px var(--turn-dock-camp);
}
.turn-dock__avatar img {
  width: 100%;
  height: 100%;
  object-fit: cover;
  object-position: center 18%;
}
.turn-dock__text {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  font-size: 13px;
  font-weight: 700;
  letter-spacing: 0.08em;
  color: #f4ecd8;
}
.turn-dock--mine .turn-dock__text {
  color: #ffd98a;
}
.turn-dock__verb {
  font-size: 12px;
  color: var(--bt-text-sub, #9aa4b5);
}
.turn-dock__sub {
  font-size: 11px;
  color: var(--bt-text-sub, #9aa4b5);
}
/* 停靠的同时阵营条上的数值不能被挡：这一侧的数值向外让出位置 */
.camp-blue-bar:has(.turn-dock) .camp-center-metrics {
  transform: translateX(-18%);
}
.camp-red-bar:has(.turn-dock) .camp-center-metrics {
  transform: translateX(18%);
}
.camp-center-metrics {
  transition: transform 0.3s ease;
}

.turn-dock-enter-active,
.turn-dock-leave-active {
  transition: opacity 0.3s ease, transform 0.3s ease;
}
.turn-dock-enter-from,
.turn-dock-leave-to {
  opacity: 0;
}
.turn-dock--blue.turn-dock-enter-from {
  transform: translate(24px, -50%);
}
.turn-dock--red.turn-dock-enter-from {
  transform: translate(-24px, -50%);
}

.turn-banner-enter-active,
.turn-banner-leave-active {
  transition: opacity 0.26s ease, transform 0.26s ease;
}

/* 从牌堆里"展开"：先收在中间，再向两侧撑开 */
.turn-banner-enter-from {
  opacity: 0;
  transform: translate(-50%, -50%) scaleX(0.4);
}

.turn-banner-leave-to {
  opacity: 0;
  transform: translate(-50%, -50%) scaleX(0.7);
}

@keyframes turn-banner-sweep {
  to {
    transform: translateX(100%);
  }
}

@media (prefers-reduced-motion: reduce) {
  .turn-banner-enter-active,
  .turn-banner-leave-active {
    transition: opacity 0.2s ease;
  }

  .turn-banner-enter-from,
  .turn-banner-leave-to {
    transform: translate(-50%, -50%);
  }

  .turn-banner--mine::after {
    animation: none;
    display: none;
  }
}

.toast {
  position: absolute;
  z-index: 90;
  top: calc(var(--safe-top) + 64px);
  left: 50%;
  width: max-content;
  max-width: min(64%, 520px);
  padding: 8px 16px;
  transform: translateX(-50%);
  border: 1px solid var(--sc-line);
  border-left: 3px solid var(--bt-danger);
  border-radius: var(--sc-radius);
  background: var(--sc-panel);
  box-shadow: var(--sc-frame-shadow);
  color: var(--sc-paper);
  font-size: 14px;
  overflow-wrap: anywhere;
  text-align: center;
  pointer-events: none;
}

.toast-enter-active,
.toast-leave-active {
  transition: transform 0.28s ease, opacity 0.28s ease;
}
.toast-enter-from,
.toast-leave-to {
  transform: translate(-50%, -4px);
  opacity: 0;
}

.board-shell {
  width: 100%;
  /* 舞台已按 1600×900 等比放大，这里只限制超宽屏时座位间距不过大 */
  max-width: 1920px;
  margin: 0 auto;
  overflow: hidden;
  /* clip 而非仅 hidden：hidden 容器仍可被聚焦/点击滚动，扇形手牌的变换会把超出右侧的 ambient 层拉进视口 */
  overflow: clip;
  position: relative;
  --battle-player-card-max-width: 355px;
  --battle-player-card-max-height: 341px;
  --battle-player-card-fit-height: min(30cqh, calc(54cqw / 1.04), var(--battle-player-card-max-height));
  --battle-player-card-width: clamp(126px, calc(var(--battle-player-card-fit-height) * 1.04), var(--battle-player-card-max-width));
  /* 下限不能超过环高的 1/3，否则一列三个座位互相压住（1280×720 下环高约 342px） */
  --battle-player-card-height: clamp(96px, var(--battle-player-card-fit-height), var(--battle-player-card-max-height));
  --battle-seat-edge-inset: clamp(22px, calc(2.78 * var(--vw, 1vw)), 40px);
  --battle-seat-vertical-inset: clamp(12px, calc(2.95 * var(--vh, 1vh)), 20px);
  --self-status-card-width: clamp(126px, calc(9.72 * var(--vw, 1vw)), 140px);
  --self-status-card-height: clamp(190px, calc(14.58 * var(--vw, 1vw)), 210px);
  --active-popout-width: clamp(170px, calc(13.2 * var(--vw, 1vw)), 190px);
  --active-popout-height: clamp(242px, calc(18.75 * var(--vw, 1vw)), 270px);
  --bottom-hud-height: 240px;
  padding-top: max(8px, var(--safe-top));
  padding-right: 0;
  padding-bottom: calc(8px + var(--safe-bottom));
  padding-left: 0;
  background: transparent;
  border: none;
  box-shadow: none;
}

@container stage (min-width: 1800px) {
  .board-shell {
    --self-status-card-width: 150px;
    --self-status-card-height: 224px;
    --active-popout-width: 204px;
    --active-popout-height: 290px;
    --bottom-hud-height: 254px;
  }
}

.board-shell::before {
  content: '';
  position: absolute;
  inset: 0;
  /* 对战房间背景：星穹金环大教堂（outimage/星穹金环大教堂*.png）。
     上面叠一层暗化遮罩，中间留亮、四周压暗，保证座位卡与战斗链文字可读；
     center 70% 让地面法阵落在牌桌中央附近。 */
  background:
    radial-gradient(960px 460px at 50% 40%, rgba(42, 86, 132, 0.04), rgba(16, 27, 42, 0.2) 58%, rgba(8, 14, 24, 0.5) 100%),
    linear-gradient(180deg, rgba(8, 16, 28, 0.2), rgba(5, 10, 18, 0.34)),
    url('/assets/bg/arena_starlit_cathedral.webp') center 70% / cover no-repeat;
  z-index: 0;
}

.board-shell::after {
  content: '';
  position: absolute;
  inset: 0;
  background:
    radial-gradient(980px 420px at 50% 42%, rgba(120, 195, 219, 0.1), transparent 72%),
    linear-gradient(180deg, rgba(2, 10, 20, 0.08), rgba(2, 7, 16, 0.3));
  pointer-events: none;
  z-index: 0;
}

.board-shell > *:not(.top-hud):not(dialog):not(.toast):not(.game-end-overlay):not(.tutorial-coach):not(.link-lines-layer):not(.stage-overlay):not(.board-ambient):not(.rose-courtyard-vfx):not(.draw-flight-layer):not(.right-action-dock):not(.decision-dock-layer):not(.decision-skill-slot) {
  position: relative;
  z-index: 2;
}

.board-ambient {
  position: absolute;
  pointer-events: none;
  border-radius: 9999px;
  filter: blur(34px);
  opacity: 0.36;
  z-index: 1;
}

.board-ambient-left {
  width: 210px;
  height: 210px;
  left: -84px;
  top: 24%;
  background: rgba(106, 182, 188, 0.18);
}

.board-ambient-right {
  width: 230px;
  height: 230px;
  right: -104px;
  top: 10%;
  background: rgba(213, 168, 104, 0.16);
}

.rose-courtyard-vfx {
  position: absolute;
  inset: 0;
  z-index: 3;
  pointer-events: none;
  overflow: hidden;
  mix-blend-mode: screen;
}

.rose-courtyard-vfx__edge,
.rose-courtyard-vfx__corner,
.rose-courtyard-vfx__petal {
  position: absolute;
  pointer-events: none;
}

.rose-courtyard-vfx__edge {
  opacity: 0.62;
  filter:
    drop-shadow(0 0 12px rgba(244, 63, 94, 0.34))
    drop-shadow(0 0 22px rgba(136, 19, 55, 0.28));
}

.rose-courtyard-vfx__edge::before,
.rose-courtyard-vfx__edge::after {
  content: '';
  position: absolute;
  inset: 0;
  border-radius: inherit;
}

.rose-courtyard-vfx__edge::before {
  background:
    repeating-linear-gradient(118deg, transparent 0 26px, rgba(159, 18, 57, 0.36) 27px 30px, transparent 31px 54px),
    linear-gradient(90deg, transparent, rgba(244, 63, 94, 0.28), transparent);
  mask-image: linear-gradient(90deg, transparent, #000 18%, #000 82%, transparent);
  animation: roseVineDrift 7s linear infinite;
}

.rose-courtyard-vfx__edge::after {
  background:
    radial-gradient(circle at 14% 52%, rgba(251, 113, 133, 0.7) 0 4px, transparent 5px),
    radial-gradient(circle at 36% 38%, rgba(225, 29, 72, 0.62) 0 3px, transparent 4px),
    radial-gradient(circle at 62% 58%, rgba(251, 113, 133, 0.66) 0 4px, transparent 5px),
    radial-gradient(circle at 84% 44%, rgba(190, 18, 60, 0.64) 0 3px, transparent 4px);
  animation: rosePulse 3.8s ease-in-out infinite;
}

.rose-courtyard-vfx__edge--top-left,
.rose-courtyard-vfx__edge--top-right,
.rose-courtyard-vfx__edge--bottom-left,
.rose-courtyard-vfx__edge--bottom-right {
  width: clamp(132px, calc(14 * var(--vw, 1vw)), 238px);
  height: clamp(34px, calc(5.4 * var(--vh, 1vh)), 72px);
}

.rose-courtyard-vfx__edge--top-left,
.rose-courtyard-vfx__edge--top-right {
  top: clamp(8px, calc(2.2 * var(--vh, 1vh)), 28px);
}

.rose-courtyard-vfx__edge--top-left,
.rose-courtyard-vfx__edge--bottom-left {
  left: clamp(12px, calc(2 * var(--vw, 1vw)), 34px);
}

.rose-courtyard-vfx__edge--top-right,
.rose-courtyard-vfx__edge--bottom-right {
  right: clamp(12px, calc(2 * var(--vw, 1vw)), 34px);
}

.rose-courtyard-vfx__edge--bottom-left,
.rose-courtyard-vfx__edge--bottom-right {
  bottom: clamp(12px, calc(2.4 * var(--vh, 1vh)), 34px);
  transform: rotate(180deg);
}

.rose-courtyard-vfx__edge--left,
.rose-courtyard-vfx__edge--right {
  top: clamp(96px, calc(17 * var(--vh, 1vh)), 178px);
  bottom: clamp(128px, calc(20 * var(--vh, 1vh)), 238px);
  width: clamp(34px, calc(4.8 * var(--vw, 1vw)), 72px);
}

.rose-courtyard-vfx__edge--left {
  left: clamp(10px, calc(1.8 * var(--vw, 1vw)), 30px);
}

.rose-courtyard-vfx__edge--right {
  right: clamp(10px, calc(1.8 * var(--vw, 1vw)), 30px);
}

.rose-courtyard-vfx__corner {
  width: clamp(76px, calc(8 * var(--vw, 1vw)), 128px);
  height: clamp(76px, calc(8 * var(--vw, 1vw)), 128px);
  border-radius: 999px;
  opacity: 0.46;
  background:
    radial-gradient(circle at 50% 50%, rgba(251, 113, 133, 0.36), transparent 34%),
    conic-gradient(from 20deg, transparent, rgba(190, 18, 60, 0.5), transparent 38%, rgba(244, 63, 94, 0.42), transparent 72%);
  filter: blur(0.4px) drop-shadow(0 0 18px rgba(244, 63, 94, 0.28));
  animation: roseCornerBloom 5.4s ease-in-out infinite;
}

.rose-courtyard-vfx__corner--tl {
  top: clamp(58px, calc(8 * var(--vh, 1vh)), 96px);
  left: clamp(16px, calc(2 * var(--vw, 1vw)), 36px);
}

.rose-courtyard-vfx__corner--tr {
  top: clamp(58px, calc(8 * var(--vh, 1vh)), 96px);
  right: clamp(16px, calc(2 * var(--vw, 1vw)), 36px);
  animation-delay: -1.4s;
}

.rose-courtyard-vfx__corner--bl {
  bottom: clamp(78px, calc(10 * var(--vh, 1vh)), 132px);
  left: clamp(16px, calc(2 * var(--vw, 1vw)), 36px);
  animation-delay: -2.7s;
}

.rose-courtyard-vfx__corner--br {
  right: clamp(16px, calc(2 * var(--vw, 1vw)), 36px);
  bottom: clamp(78px, calc(10 * var(--vh, 1vh)), 132px);
  animation-delay: -4s;
}

.rose-courtyard-vfx__petal {
  width: 9px;
  height: 14px;
  border-radius: 70% 30% 70% 30%;
  background: linear-gradient(155deg, rgba(255, 205, 213, 0.86), rgba(225, 29, 72, 0.58) 58%, rgba(136, 19, 55, 0.18));
  opacity: 0;
  filter: drop-shadow(0 0 8px rgba(244, 63, 94, 0.42));
  animation: rosePetalLoop 8.5s ease-in-out infinite;
}

.rose-courtyard-vfx__petal--1 { left: 7%; top: 22%; animation-delay: -0.4s; }
.rose-courtyard-vfx__petal--2 { left: 13%; top: 67%; animation-delay: -3.1s; }
.rose-courtyard-vfx__petal--3 { left: 18%; top: 7%; animation-delay: -5.8s; }
.rose-courtyard-vfx__petal--4 { left: 29%; top: 5%; animation-delay: -1.9s; }
.rose-courtyard-vfx__petal--5 { right: 29%; top: 5%; animation-delay: -6.8s; }
.rose-courtyard-vfx__petal--6 { right: 18%; top: 7%; animation-delay: -2.8s; }
.rose-courtyard-vfx__petal--7 { right: 8%; top: 24%; animation-delay: -4.4s; }
.rose-courtyard-vfx__petal--8 { right: 13%; top: 68%; animation-delay: -0.9s; }
.rose-courtyard-vfx__petal--9 { left: 9%; top: 45%; animation-delay: -7.2s; }
.rose-courtyard-vfx__petal--10 { right: 9%; top: 46%; animation-delay: -5.2s; }
.rose-courtyard-vfx__petal--11 { left: 20%; bottom: 6%; animation-delay: -2.2s; }
.rose-courtyard-vfx__petal--12 { left: 32%; bottom: 5%; animation-delay: -6.2s; }
.rose-courtyard-vfx__petal--13 { right: 32%; bottom: 5%; animation-delay: -3.8s; }
.rose-courtyard-vfx__petal--14 { right: 18%; bottom: 11%; animation-delay: -1.2s; }

@keyframes roseVineDrift {
  0% { transform: translateX(-34px); opacity: 0.5; }
  50% { opacity: 0.86; }
  100% { transform: translateX(34px); opacity: 0.5; }
}

@keyframes rosePulse {
  0%, 100% { transform: scale(0.96); opacity: 0.42; }
  50% { transform: scale(1.04); opacity: 0.86; }
}

@keyframes roseCornerBloom {
  0%, 100% { transform: scale(0.86) rotate(0deg); opacity: 0.28; }
  48% { transform: scale(1.08) rotate(28deg); opacity: 0.58; }
}

@keyframes rosePetalLoop {
  0% { transform: translate3d(0, 10px, 0) rotate(0deg) scale(0.7); opacity: 0; }
  16% { opacity: 0.72; }
  58% { opacity: 0.62; }
  100% { transform: translate3d(18px, -46px, 0) rotate(172deg) scale(1); opacity: 0; }
}

.host-dissolve-btn {
  min-height: 30px;
  padding: 0 10px;
  border: 1px solid var(--bt-red);
  border-radius: var(--sc-radius);
  color: var(--sc-paper);
  background: color-mix(in srgb, var(--bt-red) 35%, var(--bt-bg-0));
  font-size: 12px;
  font-weight: 700;
  white-space: nowrap;
  cursor: pointer;
}

.my-status-icon { width: 1em; height: 1em; color: var(--bt-chrome); }
.mobile-round, .mobile-tools-toggle { display: none; }
.board-tools-list { display: flex; align-items: flex-start; gap: 6px; }

.board-corner-tools {
  grid-column: 1 / -1;
  justify-self: end;
  display: flex;
  align-items: flex-start;
  gap: 6px;
}

.host-dissolve-btn:hover {
  filter: brightness(1.08);
}

.top-hud {
  position: relative;
  z-index: 9;
  display: grid;
  grid-template-columns: minmax(0, 1fr) auto minmax(0, 1fr);
  align-items: center;
  gap: 2px 18px;
  margin-bottom: 2px;
  padding: 0 var(--battle-seat-edge-inset);
}

/* 仅承载 <symbol> 定义，不参与布局 */
.top-hud-defs {
  position: absolute;
  width: 0;
  height: 0;
  overflow: hidden;
}

.disconnect-panel {
  border-radius: var(--sc-radius);
  border: 1px solid var(--bt-danger);
  background: var(--sc-panel);
  padding: 6px 10px;
  margin: 0 0 8px;
}

.disconnect-panel-host {
  border-color: var(--sc-gold);
  background: var(--sc-panel);
}

.disconnect-title {
  font-size: 12px;
  color: #f4d7ac;
  font-weight: 700;
}

.disconnect-list {
  margin-top: 4px;
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
}

.disconnect-item {
  display: inline-flex;
  align-items: center;
  gap: 8px;
  border-radius: 999px;
  border: 1px solid rgba(194, 145, 132, 0.34);
  background: rgba(58, 25, 24, 0.46);
  padding: 2px 7px;
}

.disconnect-name {
  font-size: 11px;
  color: #f6dbd3;
}

.disconnect-takeover-btn {
  border-radius: 999px;
  border: 1px solid var(--sc-line);
  background: var(--sc-control);
  color: var(--sc-paper);
  font-size: 10px;
  font-weight: 700;
  padding: 1px 7px;
}

/* 牌堆：圆形镀铬框徽章 */
.top-deck-indicator {
  position: relative;
  width: 64px;
  height: 64px;
  min-width: 64px;
  border-radius: 50%;
  border: 2px solid transparent;
  background:
    radial-gradient(circle at 50% 32%, var(--bt-panel-raised) 0%, var(--bt-bg-0) 78%) padding-box,
    var(--bt-chrome-gradient) border-box;
  box-shadow: var(--bt-frame-shadow), inset 0 0 0 1px var(--bt-hairline-soft);
  display: inline-flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 1px;
  padding: 0;
  white-space: nowrap;
}

/* 两侧的镀铬短连接线，衔接左右阵营条 */
.top-deck-indicator::before,
.top-deck-indicator::after {
  content: '';
  position: absolute;
  top: 50%;
  width: 16px;
  height: 1px;
  background: var(--bt-hairline);
  pointer-events: none;
}

.top-deck-indicator::before {
  right: 100%;
}

.top-deck-indicator::after {
  left: 100%;
}

.top-deck-indicator--active {
  box-shadow:
    var(--bt-frame-shadow),
    inset 0 0 0 1px var(--bt-hairline-soft),
    0 0 14px var(--bt-select-glow);
  animation: deckPulse 0.52s ease-out;
}

.top-deck-label {
  font-size: 10px;
  letter-spacing: 0.08em;
  line-height: 1;
  color: var(--bt-text-dim);
}

.top-deck-count {
  display: inline-block;
  font-family: var(--bt-font-num);
  font-size: 26px;
  font-weight: 400;
  line-height: 1;
  color: var(--bt-chrome-hi);
  text-shadow: 0 1px 3px var(--bt-bg-0);
  animation: camp-num-bump 0.42s ease-out;
}

.draw-flight-layer {
  position: absolute;
  inset: 0;
  z-index: 28;
  pointer-events: none;
  overflow: hidden;
}

.draw-flight-card {
  position: absolute;
  width: 30px;
  height: 42px;
  margin-left: -15px;
  margin-top: -21px;
  animation: drawCardFlight 0.95s cubic-bezier(0.22, 0.61, 0.36, 1) forwards;
}

.draw-flight-card-face {
  width: 100%;
  height: 100%;
  border-radius: 7px;
  border: 1px solid rgba(229, 197, 137, 0.72);
  background:
    linear-gradient(145deg, rgba(97, 64, 32, 0.95), rgba(66, 43, 22, 0.96)),
    repeating-linear-gradient(40deg, rgba(229, 197, 137, 0.24) 0 3px, rgba(229, 197, 137, 0) 3px 7px);
  box-shadow:
    0 8px 20px rgba(5, 10, 20, 0.5),
    inset 0 1px 0 rgba(255, 243, 219, 0.24);
}

@keyframes drawCardFlight {
  0% {
    transform: translate(0, 0) scale(0.78) rotate(-6deg);
    opacity: 0;
  }
  18% {
    opacity: 1;
  }
  100% {
    transform: translate(var(--draw-dx), var(--draw-dy)) scale(0.96) rotate(0deg);
    opacity: 0;
  }
}

@keyframes deckPulse {
  0% {
    transform: scale(0.92);
    filter: brightness(0.88);
  }
  55% {
    transform: scale(1.04);
    filter: brightness(1.08);
  }
  100% {
    transform: scale(1);
    filter: brightness(1);
  }
}

/*
 * 阵营条：两端切角的细长黑漆条。
 * 外层底色 = 镀铬细边，::before 内缩 1px 作为面板，::after 为阵营色细下划线。
 */
.camp-bar {
  --camp-chamfer: 16px;
  --camp-accent: var(--bt-chrome);
  --camp-accent-soft: var(--bt-hairline-soft);
  height: 44px;
  position: relative;
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 0 calc(var(--camp-chamfer) + 8px);
  color: var(--bt-text);
  background: var(--bt-hairline);
  clip-path: polygon(
    var(--camp-chamfer) 0,
    calc(100% - var(--camp-chamfer)) 0,
    100% 50%,
    calc(100% - var(--camp-chamfer)) 100%,
    var(--camp-chamfer) 100%,
    0 50%
  );
}

.camp-bar::before {
  content: '';
  position: absolute;
  inset: 1px;
  background:
    linear-gradient(180deg, var(--bt-panel-raised) 0%, var(--bt-panel) 55%, var(--bt-bg-0) 100%);
  clip-path: inherit;
  pointer-events: none;
}

.camp-bar::after {
  content: '';
  position: absolute;
  left: calc(var(--camp-chamfer) + 4px);
  right: calc(var(--camp-chamfer) + 4px);
  bottom: 3px;
  height: 2px;
  border-radius: 1px;
  background: linear-gradient(90deg, transparent 0%, var(--camp-accent) 18%, var(--camp-accent) 82%, transparent 100%);
  box-shadow: 0 0 6px var(--camp-accent-soft);
  pointer-events: none;
}

.camp-center-metrics {
  position: relative;
  display: flex;
  align-items: center;
  gap: 12px;
  justify-content: center;
  min-width: 0;
  z-index: 1;
}

.camp-side-label {
  position: absolute;
  top: 50%;
  z-index: 1;
  transform: translateY(-50%);
  font-family: var(--font-ui-title);
  font-size: 12px;
  font-weight: 600;
  letter-spacing: 0.14em;
  color: var(--bt-text-sub);
  white-space: nowrap;
  pointer-events: none;
  text-shadow: 0 1px 2px var(--bt-bg-0);
}

.camp-side-label-left {
  left: calc(var(--camp-chamfer) + 6px);
}

.camp-side-label-right {
  right: calc(var(--camp-chamfer) + 6px);
}

.camp-effect {
  align-self: center;
  margin-left: 6px;
  padding: 1px 6px;
  border-radius: 999px;
  font-size: 11px;
  font-weight: 700;
  color: #ffe9b0;
  border: 1px solid rgba(227, 196, 106, 0.75);
  background: rgba(60, 44, 12, 0.85);
  white-space: nowrap;
  animation: camp-effect-glow 2.4s ease-in-out infinite;
}
@keyframes camp-effect-glow {
  0%, 100% { box-shadow: 0 0 0 rgba(227, 196, 106, 0); }
  50% { box-shadow: 0 0 10px rgba(227, 196, 106, 0.55); }
}
@media (prefers-reduced-motion: reduce) {
  .camp-effect { animation: none; }
}
.camp-score {
  display: inline-block;
  font-family: var(--bt-font-num);
  font-size: 32px;
  font-weight: 400;
  line-height: 1;
  color: var(--bt-chrome-hi);
  min-width: 26px;
  text-align: center;
  text-shadow: 0 1px 0 var(--bt-chrome-lo), 0 2px 6px var(--bt-bg-0);
  animation: camp-num-bump 0.42s ease-out;
}

.camp-divider {
  width: 1px;
  height: 20px;
  background: var(--bt-hairline-soft);
  flex: none;
}

.camp-gem,
.camp-crystal,
.camp-cup {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  font-size: 13px;
  line-height: 1;
  white-space: nowrap;
  color: var(--bt-text);
}

.camp-icon {
  width: 17px;
  height: 17px;
  flex: none;
  filter: drop-shadow(0 1px 1px var(--bt-bg-0));
}

.camp-num {
  display: inline-block;
  min-width: 0.7em;
  font-family: var(--bt-font-num);
  font-variant-numeric: tabular-nums;
  text-align: left;
  animation: camp-num-bump 0.42s ease-out;
}

.camp-red-bar {
  --camp-accent: var(--bt-red);
  --camp-accent-soft: var(--bt-red-soft);
}

.camp-blue-bar {
  --camp-accent: var(--bt-blue);
  --camp-accent-soft: var(--bt-blue-soft);
}

/* 数值变化时的轻微上滚 + 放大 */
@keyframes camp-num-bump {
  0% {
    transform: translateY(35%) scale(0.92);
    opacity: 0.2;
  }
  60% {
    transform: translateY(-6%) scale(1.08);
    opacity: 1;
  }
  100% {
    transform: translateY(0) scale(1);
    opacity: 1;
  }
}

@media (prefers-reduced-motion: reduce) {
  .camp-score,
  .camp-num,
  .top-deck-count,
  .top-deck-indicator--active {
    animation: none;
  }
}

.main-grid {
  display: grid;
  flex: 1 1 0;
  grid-template-columns: minmax(0, 1fr);
  grid-template-rows: minmax(0, 1fr);
  gap: 0;
  align-items: stretch;
  min-height: 0;
  min-width: 0;
}

@container stage (min-width: 1600px) {
  .bottom-hud {
    --hand-max-width: 940px;
    --action-dock-width: 320px;
  }
}

@container stage (min-width: 2000px) {
  .board-shell {
    max-width: 2080px;
  }

  .bottom-hud {
    --hand-max-width: 1040px;
    --action-dock-width: 340px;
  }

  .hand-rail {
    max-width: 1020px;
  }
}

.player-anchor-wrap {
  width: 100%;
  position: relative;
  transition:
    transform 0.42s cubic-bezier(0.2, 0.82, 0.22, 1),
    filter 0.36s ease,
    box-shadow 0.36s ease;
  will-change: transform;
}

.player-anchor-wrap--focus-active {
  z-index: 16;
  filter: drop-shadow(0 14px 22px rgba(6, 20, 34, 0.48));
}

.player-anchor-wrap--focus-active :deep(.player-area) {
  box-shadow:
    0 0 0 1px rgba(237, 218, 164, 0.36),
    0 12px 26px rgba(8, 22, 36, 0.4);
}

.player-anchor-status-rail {
  position: absolute;
  top: 4px;
  bottom: 4px;
  z-index: 160;
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 5px;
  width: 36px;
  padding: 0;
  border-radius: 0;
  border: 0;
  background: transparent;
  box-shadow: none;
  overflow: visible;
  pointer-events: none;
}

.player-anchor-status-rail--right {
  right: -4px;
  transform: translateX(100%);
  --status-preview-x: 8px;
  --status-preview-origin: left center;
}

.player-anchor-status-rail--left {
  left: -4px;
  transform: translateX(-100%);
  --status-preview-x: -8px;
  --status-preview-origin: right center;
}

/* 技能发动流程的步骤面板：浮在手牌上方中央，与决策面板窄条同一位置 */
.decision-skill-slot {
  position: absolute;
  left: 50%;
  bottom: 196px;
  z-index: 40;
  width: min(560px, calc(100% - 32px));
  transform: translateX(-50%);
  display: flex;
  flex-direction: column;
  pointer-events: none;
}

.decision-skill-slot > * {
  pointer-events: auto;
  box-shadow: 0 0 0 3px rgba(0, 0, 0, 0.55), 0 18px 40px rgba(0, 0, 0, 0.6);
}

.decision-skill-slot:empty {
  display: none;
}

/* 状态栏图标：外框与类别色由 BattleMarkIcon 自带，这里只负责尺寸与悬停放大 */
.player-anchor-status-icon {
  position: relative;
  width: 28px;
  height: 28px;
  flex: 0 0 28px;
  z-index: 1;
  border-radius: 999px;
  transform-origin: var(--status-preview-origin, center);
  transition:
    transform 0.18s ease,
    filter 0.18s ease,
    opacity 0.18s ease;
  will-change: transform;
  pointer-events: auto;
}

.player-anchor-status-icon:hover,
.player-anchor-status-icon:focus-within {
  z-index: 30;
  transform: translateX(var(--status-preview-x, 0)) scale(var(--status-preview-scale, 2.6));
  filter: drop-shadow(0 0 6px var(--bt-select-glow));
}

.player-anchor-status-icon:focus-visible {
  outline: 1px solid var(--bt-select);
  outline-offset: 2px;
}

@media (prefers-reduced-motion: reduce) {
  .player-anchor-status-icon {
    transition: none;
  }
}

.player-anchor-status-icon :deep(.status-effect-icon) {
  width: 100%;
  height: 100%;
}

/* 封印徽章略大一圈，便于区分五系 */
.player-anchor-status-icon--seal {
  --status-preview-scale: 3;
  width: 30px;
  height: 30px;
  flex-basis: 30px;
}

.center-stage {
  height: 100%;
  min-height: 0;
  min-width: 0;
  position: relative;
  border-radius: 0;
  border: 0;
  background: transparent;
  box-shadow: none;
  padding: 0;
  display: flex;
  flex-direction: column;
  overflow: visible;
}

.table-decor {
  position: absolute;
  left: 50%;
  pointer-events: none;
  z-index: 0;
}

.table-decor-base {
  width: min(98%, 1220px);
  height: clamp(310px, calc(58 * var(--vh, 1vh)), 610px);
  top: clamp(34px, calc(6.2 * var(--vh, 1vh)), 82px);
  transform: translateX(-50%);
  background:
    radial-gradient(110% 76% at 50% 54%, rgba(76, 120, 168, 0.34), rgba(38, 59, 92, 0.22) 58%, rgba(14, 21, 32, 0.15) 100%);
  filter:
    drop-shadow(0 18px 34px rgba(2, 10, 16, 0.62))
    drop-shadow(0 0 16px rgba(133, 178, 214, 0.14));
  opacity: 0.98;
}

.table-decor-edge {
  width: min(90%, 1020px);
  height: clamp(54px, calc(8 * var(--vh, 1vh)), 86px);
  bottom: clamp(150px, calc(20.5 * var(--vh, 1vh)), 254px);
  transform: translateX(-50%);
  background:
    linear-gradient(180deg, rgba(111, 141, 168, 0.64), rgba(51, 67, 88, 0.84));
  filter: drop-shadow(0 10px 20px rgba(1, 8, 14, 0.6));
  opacity: 0.96;
}

.stage-main {
  flex: 1 1 auto;
  min-height: 0;
  min-width: 0;
  display: grid;
  align-items: stretch;
  position: relative;
  overflow: hidden;
  border-radius: 14px 14px 0 0;
  border: 0;
  background: transparent;
  z-index: 2;
  padding: 0;
  box-shadow: none;
}

.stage-main::before {
  content: '';
  position: absolute;
  inset: 0;
  pointer-events: none;
  background:
    radial-gradient(ellipse 74% 52% at 50% 52%, rgba(103, 152, 196, 0.08), transparent 72%),
    linear-gradient(180deg, rgba(255, 255, 255, 0.04), transparent 24%, rgba(0, 0, 0, 0.16));
  z-index: 0;
  display: none;
}

.stage-main::after {
  content: '';
  position: absolute;
  inset: clamp(28px, calc(5 * var(--vw, 1vw)), 62px) clamp(58px, calc(8 * var(--vw, 1vw)), 118px) clamp(44px, calc(7 * var(--vw, 1vw)), 88px);
  pointer-events: none;
  border-radius: 50%;
  border: 1px solid rgba(232, 200, 133, 0.2);
  background:
    radial-gradient(ellipse at 50% 45%, rgba(119, 170, 209, 0.18), rgba(19, 43, 69, 0.3) 52%, rgba(2, 8, 17, 0.18) 72%),
    conic-gradient(from 24deg, rgba(221, 186, 111, 0.05), rgba(110, 164, 211, 0.1), rgba(221, 186, 111, 0.08), rgba(168, 79, 70, 0.08), rgba(221, 186, 111, 0.05));
  box-shadow:
    0 20px 42px rgba(0, 0, 0, 0.36),
    inset 0 0 42px rgba(172, 206, 234, 0.08);
  z-index: 0;
  display: none;
}

.stage-main > * {
  position: relative;
  z-index: 2;
}

.battle-table-scene {
  position: absolute;
  inset: 0;
  z-index: 12;
  border: 0;
  background: transparent;
  box-shadow: none;
  pointer-events: none;
}

.battle-table-surface {
  position: absolute;
  inset: clamp(30px, calc(5.4 * var(--vw, 1vw)), 68px) clamp(62px, calc(8.5 * var(--vw, 1vw)), 126px) clamp(48px, calc(7.2 * var(--vw, 1vw)), 96px);
  border-radius: 50%;
  pointer-events: none;
  display: none;
}

.battle-table-ring {
  position: absolute;
  border-radius: 50%;
  pointer-events: none;
}

.battle-table-ring--outer {
  inset: 0;
  border: 1px solid rgba(232, 196, 125, 0.32);
  box-shadow:
    0 0 34px rgba(115, 171, 213, 0.12),
    inset 0 0 30px rgba(230, 200, 130, 0.08);
}

.battle-table-ring--inner {
  inset: 22%;
  border: 1px solid rgba(131, 183, 221, 0.22);
  background: radial-gradient(circle, rgba(14, 35, 58, 0.7), rgba(4, 13, 25, 0.16) 62%, transparent 70%);
}

.battle-table-orb {
  position: absolute;
  left: 50%;
  top: 48%;
  width: clamp(72px, calc(7 * var(--vw, 1vw)), 104px);
  aspect-ratio: 1;
  transform: translate(-50%, -50%);
  border-radius: 999px;
  border: 1px solid rgba(226, 190, 118, 0.42);
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  background:
    radial-gradient(circle at 50% 34%, rgba(239, 211, 151, 0.18), transparent 44%),
    rgba(5, 17, 30, 0.72);
  box-shadow:
    0 0 28px rgba(220, 181, 103, 0.14),
    inset 0 0 22px rgba(119, 176, 217, 0.08);
}

.battle-table-orb__label {
  color: rgba(177, 205, 225, 0.9);
  font-size: 10px;
  font-weight: 800;
  letter-spacing: 0.16em;
}

.battle-table-orb__count {
  color: #f6dba2;
  font-size: clamp(22px, calc(2.6 * var(--vw, 1vw)), 34px);
  font-weight: 900;
  line-height: 1;
}

.battle-seat-ring {
  position: absolute;
  inset: var(--battle-seat-vertical-inset) var(--battle-seat-edge-inset);
  z-index: 7;
  display: block;
  pointer-events: none;
  container-type: size;
}

.battle-table-seat {
  position: absolute;
  width: var(--battle-player-card-width);
  height: var(--battle-player-card-height);
  --seat-scale: 1;
  --seat-active-scale: 1;
  --seat-focus-scale: 1.03;
  z-index: var(--seat-z, 8);
  transform-origin: center center;
  transition: filter 0.28s ease, box-shadow 0.28s ease;
  pointer-events: auto;
}

.battle-table-seat::before {
  content: '';
  position: absolute;
  inset: 0;
  z-index: 0;
  border-radius: 12px;
  border: 1px solid rgba(143, 186, 219, 0.18);
  background:
    linear-gradient(180deg, rgba(17, 36, 58, 0.28), rgba(6, 16, 29, 0.42));
  box-shadow:
    inset 0 1px 0 rgba(233, 244, 255, 0.05),
    0 10px 24px rgba(0, 0, 0, 0.18);
  opacity: 0.82;
  pointer-events: none;
}

.battle-table-seat :deep(.player-area) {
  position: relative;
  z-index: 1;
  width: 100%;
  height: var(--battle-player-card-height);
  min-width: 0;
  max-width: 100%;
}

.battle-table-seat--0 {
  top: 0;
  left: 0;
  --seat-z: 9;
  transform-origin: left top;
}

.battle-table-seat--1 {
  top: calc(50% - var(--battle-player-card-height) / 2);
  left: 0;
  --seat-z: 9;
  transform-origin: left center;
}

.battle-table-seat--2 {
  bottom: 0;
  left: 0;
  --seat-z: 9;
  transform-origin: left bottom;
}

.battle-table-seat--3 {
  top: 0;
  right: 0;
  --seat-z: 10;
  transform-origin: right top;
}

.battle-table-seat--4 {
  top: calc(50% - var(--battle-player-card-height) / 2);
  right: 0;
  --seat-z: 11;
  transform-origin: right center;
}

.battle-table-seat--5 {
  bottom: 0;
  right: 0;
  --seat-z: 10;
  transform-origin: right bottom;
}

.battle-table-seat--active {
  z-index: 14;
}

.battle-table-seat:hover {
  z-index: 15;
}

.battle-table-seat--previewing {
  z-index: 22;
}

.battle-table-seat.player-anchor-wrap--focus-slot-table.player-anchor-wrap--focus-active {
  z-index: 16;
}

.battle-table-seat--me :deep(.player-area) {
  box-shadow:
    0 0 0 1px rgba(255, 221, 151, 0.44),
    0 0 28px rgba(236, 192, 100, 0.22);
}

.battle-table-seat--active :deep(.player-area) {
  box-shadow: none;
}

/* --- 包装器：统领光雾、粒子和卡牌 --- */
.character-inspect-popout {
  position: absolute;
  width: var(--active-popout-width);
  height: var(--active-popout-height);
  z-index: 150;
  pointer-events: none;
}

.character-inspect-popout .popout-mist,
.character-inspect-popout .popout-particles {
  opacity: 0.52;
}

.character-inspect-popout--top {
  top: 0;
}

.character-inspect-popout--middle {
  top: 0;
  bottom: 0;
  margin: auto 0;
}

.character-inspect-popout--bottom {
  bottom: 0;
}

.character-inspect-popout--from-left {
  left: calc(100% + 25px);
  animation: popCardLeft 0.55s cubic-bezier(0.34, 1.56, 0.64, 1);
}

.character-inspect-popout--from-right {
  right: calc(100% + 25px);
  animation: popCardRight 0.55s cubic-bezier(0.34, 1.56, 0.64, 1);
}

/* --- 层级1：弥散光雾 --- */
.popout-mist {
  position: absolute;
  inset: -30px;
  border-radius: 30px;
  filter: blur(24px);
  opacity: 0.7;
  z-index: 1;
  animation: mistBreathe 2.5s ease-in-out infinite alternate;
}

.mist-blue {
  background: radial-gradient(circle, rgba(56, 189, 248, 0.8) 20%, transparent 70%);
}

.mist-red {
  background: radial-gradient(circle, rgba(248, 113, 113, 0.8) 20%, transparent 70%);
}

@keyframes mistBreathe {
  0% {
    transform: scale(0.9);
    opacity: 0.5;
  }
  100% {
    transform: scale(1.1);
    opacity: 0.8;
  }
}

/* --- 层级2：流光粒子 --- */
.popout-particles {
  position: absolute;
  inset: 0;
  z-index: 2;
}

.magic-particle {
  position: absolute;
  top: 50%;
  left: 50%;
  border-radius: 50%;
  opacity: 0;
  animation: particleFloat var(--animation-duration) cubic-bezier(0.25, 1, 0.5, 1) var(--animation-delay) infinite;
}

.particle-blue {
  background: #bae6fd;
  box-shadow: 0 0 6px #38bdf8, 0 0 12px #fff;
}

.particle-red {
  background: #fecaca;
  box-shadow: 0 0 6px #f87171, 0 0 12px #fff;
}

@keyframes particleFloat {
  0% {
    transform: translate(-50%, -50%) scale(0);
    opacity: 0;
  }
  20% {
    opacity: 1;
    transform: translate(calc(-50% + var(--tx) * 0.2), calc(-50% + var(--ty) * 0.2)) scale(1);
  }
  100% {
    transform: translate(calc(-50% + var(--tx)), calc(-50% + var(--ty))) scale(0);
    opacity: 0;
  }
}

/* --- 层级3：卡牌实体 --- */
.active-character-preview {
  position: absolute;
  inset: 0;
  width: 100%;
  height: 100%;
  z-index: 10;
  border-radius: 10px;
  border: 1px solid rgba(132, 172, 207, 0.28);
  overflow: hidden;
  background: linear-gradient(180deg, rgba(18, 36, 54, 0.72), rgba(10, 23, 37, 0.82));
  box-shadow:
    inset 0 1px 0 rgba(236, 247, 255, 0.08),
    0 10px 24px rgba(2, 8, 16, 0.34);
}

.active-character-preview.preview-camp-blue {
  border-color: #38bdf8 !important;
  box-shadow:
    0 0 20px rgba(56, 189, 248, 0.5),
    inset 0 0 15px rgba(56, 189, 248, 0.3);
}

.active-character-preview.preview-camp-red {
  border-color: #f87171 !important;
  box-shadow:
    0 0 20px rgba(248, 113, 113, 0.5),
    inset 0 0 15px rgba(248, 113, 113, 0.3);
}

.active-popout-self-badge,
.active-popout-state-badge {
  z-index: 3;
}

.active-popout-portrait-column {
  z-index: 0;
}

.active-popout-portrait {
  object-position: 50% 12%;
}

.active-popout-overlay.player-overlay {
  z-index: 2;
}

.active-popout-marks {
  display: flex;
  flex-direction: column;
  gap: 4px;
  margin: 4px 0 0;
  padding: 6px 6px 0;
  list-style: none;
  border-top: 1px solid var(--bt-hairline-soft);
  flex: 1 1 auto;
  min-height: 0;
  overflow: hidden;
}

.active-popout-mark {
  display: flex;
  align-items: flex-start;
  gap: 6px;
  text-align: left;
}

.active-popout-mark-icon {
  width: 22px;
  height: 22px;
  flex: none;
}

.active-popout-mark-icon--cover {
  width: 17px;
  height: 22px;
  margin: 0 2.5px;
}

.active-popout-mark-body {
  display: flex;
  flex-direction: column;
  min-width: 0;
}

.active-popout-mark-head {
  display: flex;
  align-items: baseline;
  gap: 4px;
}

.active-popout-mark-name {
  font-size: 12px;
  font-weight: 700;
  color: var(--bt-text);
}

.active-popout-mark-amount {
  font-family: var(--bt-font-num);
  font-size: 11px;
  color: var(--bt-active);
}

.active-popout-mark-hint {
  font-size: 10px;
  line-height: 1.3;
  color: var(--bt-text-sub);
  display: -webkit-box;
  -webkit-line-clamp: 2;
  -webkit-box-orient: vertical;
  overflow: hidden;
}

/* 标记较多时每条只留一行说明，保证全部条目都能放下 */
.active-popout-marks--dense .active-popout-mark-hint {
  -webkit-line-clamp: 1;
}

@keyframes popCardLeft {
  0% {
    opacity: 0;
    transform: translateX(-40px) scale(0.85);
  }
  100% {
    opacity: 1;
    transform: none;
  }
}

@keyframes popCardRight {
  0% {
    opacity: 0;
    transform: translateX(40px) scale(0.85);
  }
  100% {
    opacity: 1;
    transform: none;
  }
}

@container stage (max-width: 1180px) {
  .board-shell {
    --battle-player-card-width: clamp(116px, calc(12.5 * var(--vw, 1vw)), 148px);
    --battle-seat-edge-inset: clamp(6px, calc(1 * var(--vw, 1vw)), 12px);
    --battle-seat-vertical-inset: clamp(3px, calc(0.8 * var(--vh, 1vh)), 8px);
  }

  .battle-seat-ring {
    inset: var(--battle-seat-vertical-inset) var(--battle-seat-edge-inset);
  }
}

@container stage (max-width: 900px) and (orientation: portrait) {
  .battle-table-scene {
    position: relative;
    inset: auto;
    min-height: 520px;
  }

  .battle-seat-ring {
    position: relative;
    inset: auto;
    display: grid;
    grid-template-columns: repeat(2, minmax(0, 1fr));
    gap: 8px;
    padding: 54px 8px 10px;
  }

  .battle-table-seat,
  .battle-table-seat--0,
  .battle-table-seat--1,
  .battle-table-seat--2,
  .battle-table-seat--3,
  .battle-table-seat--4,
  .battle-table-seat--5 {
    position: relative;
    inset: auto;
    width: auto;
    transform: none;
  }

  .battle-table-surface {
    inset: 34px 18px 18px;
  }

  .center-battle {
    display: none;
  }
}

.battle-zone-fill {
  flex: 1 1 auto;
  width: 100%;
  height: 100%;
  min-height: 0;
  min-width: 0;
}

.center-battle {
  position: absolute;
  left: 50%;
  top: 50%;
  width: calc(100% - var(--battle-player-card-width) * 2 - clamp(40px, calc(4 * var(--vw, 1vw)), 80px));
  height: calc(100% - clamp(8px, calc(1.8 * var(--vh, 1vh)), 24px));
  transform: translate(-50%, -50%);
  min-height: 0;
  min-width: 0;
  display: flex;
  align-items: stretch;
  justify-content: center;
  border-radius: 0;
  border: 0;
  background: transparent;
  box-shadow: none;
  z-index: 5;
}

.battle-field {
  position: relative;
  overflow: hidden;
}

.hand-rail {
  flex: 1 1 560px;
  min-width: 280px;
  max-width: none;
  height: var(--self-status-card-height);
  min-height: 0;
  position: relative;
  /* 左：扩展区托盘；右上：提示条；右下：扇形手牌 + 镀铬弧形托架 */
  display: grid;
  grid-template-columns: auto minmax(0, 1fr);
  grid-template-rows: auto minmax(0, 1fr);
  column-gap: clamp(6px, calc(0.8 * var(--vw, 1vw)), 12px);
  overflow: visible;
  padding: 0;
  --hand-card-width: clamp(84px, calc(7.3 * var(--vw, 1vw)), 112px);
  --hand-card-height: clamp(120px, min(calc(10.6 * var(--vw, 1vw)), calc(var(--self-status-card-height) - 52px)), 162px);
  --hand-card-row-gap: 0px;
  background: transparent;
  border: 0;
  border-radius: 0;
  box-shadow: none;
}

.hand-rail > * {
  grid-column: 2;
  min-width: 0;
}

.hand-rail--prompt-guide {
  --hand-card-width: clamp(76px, calc(6.6 * var(--vw, 1vw)), 102px);
  --hand-card-height: clamp(108px, min(calc(9.9 * var(--vw, 1vw)), calc(var(--self-status-card-height) - 84px)), 150px);
}

.hand-rail--overflow-discard {
  --hand-card-width: clamp(72px, calc(6.2 * var(--vw, 1vw)), 98px);
  --hand-card-height: clamp(102px, min(calc(9.3 * var(--vw, 1vw)), calc(var(--self-status-card-height) - 92px)), 144px);
}

.my-status-strip {
  position: relative;
  grid-area: status;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: flex-end;
  gap: 8px;
  width: var(--self-status-card-width);
  height: var(--self-status-card-height);
  margin-bottom: 0;
  min-height: 0;
  padding: 8px;
  border-radius: var(--bt-radius);
  border: 1px solid var(--bt-chrome-mid);
  background: var(--bt-bg-1);
  /* 双层镀铬框：内细线 + 黑缝 + 外细线 */
  box-shadow:
    inset 0 0 0 1px var(--bt-bg-0),
    inset 0 0 0 2px var(--bt-hairline-soft),
    0 0 0 1px var(--bt-bg-0),
    0 0 0 2px var(--bt-hairline),
    0 8px 18px var(--bt-bg-0);
  overflow: hidden;
  pointer-events: auto;
  transition: border-color 0.2s ease, box-shadow 0.2s ease;
}

.my-status-strip--active {
  border-color: var(--bt-active);
  box-shadow:
    inset 0 0 0 1px var(--bt-bg-0),
    inset 0 0 0 2px var(--bt-active-glow),
    0 0 0 1px var(--bt-bg-0),
    0 0 0 2px var(--bt-active),
    0 0 18px var(--bt-active-glow);
}

/* 右下角阵营徽记（参考图中的小盾形徽章） */
.my-status-emblem {
  position: absolute;
  right: 6px;
  top: 40%;
  z-index: 3;
  width: 26px;
  height: 26px;
  border-radius: 999px;
  background:
    radial-gradient(circle at 50% 50%, var(--emblem-color) 0 34%, var(--bt-bg-0) 36% 58%, transparent 60%),
    var(--bt-chrome-gradient);
  box-shadow:
    0 0 0 1px var(--bt-bg-0),
    0 0 8px var(--emblem-soft);
  pointer-events: none;
}

.my-status-emblem--blue {
  --emblem-color: var(--bt-blue);
  --emblem-soft: var(--bt-blue-soft);
}

.my-status-emblem--red {
  --emblem-color: var(--bt-red);
  --emblem-soft: var(--bt-red-soft);
}

/* 底部细进度条：手牌数 / 手牌上限 */
.my-status-progress {
  position: relative;
  height: 5px;
  margin: 2px 4px 0;
  border-radius: 999px;
  background: var(--bt-bg-0);
  box-shadow: 0 0 0 1px var(--bt-hairline-soft);
  overflow: hidden;
}

.my-status-progress__fill {
  position: absolute;
  inset: 0 auto 0 0;
  border-radius: inherit;
  background: linear-gradient(90deg, var(--bt-blue), var(--bt-select));
  box-shadow: 0 0 6px var(--bt-select-glow);
  transition: width 0.3s ease;
}

.my-status-progress--over .my-status-progress__fill {
  background: var(--bt-danger);
  box-shadow: 0 0 6px var(--bt-red-soft);
}

.my-status-strip--empty {
  visibility: hidden;
}

.my-status-strip::after {
  content: '';
  position: absolute;
  inset: 0;
  z-index: 0;
  background:
    linear-gradient(180deg, rgba(2, 8, 16, 0) 42%, rgba(2, 8, 16, 0.5) 72%, rgba(2, 8, 16, 0.9) 100%),
    linear-gradient(90deg, rgba(2, 8, 16, 0.18), rgba(2, 8, 16, 0) 44%, rgba(2, 8, 16, 0.18));
  pointer-events: none;
}

.my-status-portrait-column {
  position: absolute;
  inset: 0;
  z-index: 0;
  display: flex;
  align-items: center;
  justify-content: center;
  width: 100%;
  min-height: 0;
}

.my-status-self-badge,
.my-status-state-badge {
  position: absolute;
  z-index: 2;
  border-radius: 999px;
  border: 1px solid rgba(226, 241, 255, 0.5);
  background: rgba(5, 14, 25, 0.78);
  box-shadow: 0 4px 10px rgba(2, 8, 16, 0.34);
  font-weight: 900;
  line-height: 1;
  text-shadow: 0 1px 2px rgba(0, 0, 0, 0.72);
}

.my-status-self-badge {
  top: 8px;
  left: 8px;
  padding: 5px 8px;
  border-color: rgba(132, 207, 255, 0.72);
  color: #def4ff;
  background: linear-gradient(180deg, rgba(25, 88, 132, 0.92), rgba(12, 48, 80, 0.94));
  font-size: 12px;
}

.my-status-state-badge {
  top: 8px;
  right: 8px;
  padding: 5px 8px;
  border-color: rgba(239, 203, 126, 0.76);
  color: #ffedbf;
  background: linear-gradient(180deg, rgba(121, 82, 31, 0.92), rgba(82, 53, 18, 0.95));
  font-size: 11px;
}

.my-status-portrait {
  width: 100%;
  height: 100%;
  flex: 1 1 auto;
  border-radius: 0;
  border: 0;
  background: radial-gradient(circle at 50% 18%, rgba(237, 205, 143, 0.26), rgba(5, 14, 25, 0.84));
  box-shadow: none;
  object-fit: cover;
  object-position: 50% 12%;
}

.my-status-portrait--placeholder {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  color: #f8dfad;
  font-size: 40px;
  font-weight: 800;
  line-height: 1;
}

.my-status-overlay.player-overlay {
  position: absolute;
  left: 0;
  right: 0;
  bottom: 0;
  z-index: 1;
  min-height: 52%;
  padding: 6px 6px 7px;
  display: flex;
  flex-direction: column;
  gap: 3px;
  justify-content: flex-end;
  background:
    linear-gradient(180deg, rgba(4, 10, 18, 0.04) 0%, rgba(8, 16, 27, 0.78) 32%, rgba(6, 12, 21, 0.94) 100%);
  backdrop-filter: blur(2px);
}

.my-status-overlay .player-overlay-title-row {
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 4px;
  min-height: 16px;
}

.my-status-overlay .player-overlay-role {
  min-width: 0;
  max-width: calc(100% - 22px);
  overflow: hidden;
  color: var(--portrait-name-color, var(--bt-text));
  font-size: 12px;
  font-weight: 700;
  line-height: 1.15;
  text-overflow: ellipsis;
  text-shadow: 0 1px 2px rgba(3, 10, 20, 0.68);
  white-space: nowrap;
}

.my-status-overlay .player-overlay-player {
  overflow: hidden;
  color: rgba(196, 213, 227, 0.92);
  font-size: 10px;
  line-height: 1.1;
  text-align: center;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.my-status-overlay .player-overlay-stats {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 2px 4px;
  color: rgba(228, 237, 245, 0.92);
  font-size: 11px;
}

.my-status-overlay .player-overlay-stat {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 2px;
  min-width: 0;
}

.my-status-overlay .player-overlay-resource {
  grid-column: 1 / -1;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 6px;
}

.my-status-resource {
  display: inline-flex;
  align-items: center;
  gap: 2px;
}

.my-status-resource--gem {
  color: #f8b8ae;
}

.my-status-resource--crystal {
  color: #b7ddf4;
}

.my-status-chips {
  display: flex;
  flex-wrap: wrap;
  justify-content: center;
  gap: 3px;
  margin-bottom: 2px;
}

.my-status-chip {
  display: inline-flex;
  align-items: center;
  gap: 2px;
  padding: 1px 5px;
  border-radius: 3px;
  border: 1px solid var(--bt-hairline);
  background: rgba(8, 16, 27, 0.88);
  color: var(--bt-text-sub);
  font-size: 10px;
  font-weight: 700;
  line-height: 1.3;
  white-space: nowrap;
}

.my-status-chip__icon {
  display: inline-flex;
  width: 13px;
  height: 13px;
}

.my-status-chip__value {
  color: var(--bt-text);
  font-family: var(--bt-font-num);
}

.my-status-chip--form {
  border-color: var(--form-accent);
  background: linear-gradient(180deg, color-mix(in srgb, var(--form-accent) 45%, #120c06), rgba(16, 10, 6, 0.92));
  color: #fff;
  text-shadow: 0 0 4px var(--form-accent);
}

.my-status-chip--effect {
  color: #fff3d0;
  border-color: rgba(227, 196, 106, 0.7);
  background: var(--sc-raised);
}

.my-status-skill-btn {
  flex-shrink: 0;
  padding: 1px 6px;
  border: 0;
  border-radius: 3px;
  background: var(--bt-panel-raised);
  box-shadow: inset 0 0 0 1px var(--bt-chrome-mid);
  color: var(--bt-chrome-hi);
  font-size: 10.5px;
  font-weight: 700;
  line-height: 1.3;
  cursor: pointer;
}

.my-status-skill-btn:hover,
.my-status-skill-btn:focus-visible {
  box-shadow: inset 0 0 0 1px var(--bt-chrome-hi);
  color: var(--bt-text);
}

.my-status-overlay .player-overlay-effects {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: center;
  gap: 4px;
  max-height: 32px;
  overflow: hidden;
}

.my-status-overlay .effect-icon-item {
  width: 24px;
  height: 24px;
  flex-shrink: 0;
}

.my-status-overlay .effect-icon-item :deep(.status-effect-icon) {
  width: 100%;
  height: 100%;
}

.prompt-card-guide-chip {
  width: fit-content;
  margin: 0 auto 8px;
  padding: 4px 10px;
  border-radius: var(--sc-radius);
  border: 1px solid var(--sc-line);
  background: var(--sc-ink);
  color: var(--sc-gold);
  font-size: 11px;
  font-weight: 700;
  letter-spacing: 0.02em;
  box-shadow: 0 2px 5px rgb(0 0 0 / 28%);
  animation: guideChipFloat 1.25s ease-in-out infinite;
}

.overflow-discard-guide {
  width: min(100%, 560px);
  /* 偏右对齐，靠近右侧操作坞里的确认按钮 */
  margin: 0 0 6px auto;
  padding: 5px 10px;
  border-radius: var(--bt-radius-sm);
  background: var(--bt-panel);
  box-shadow:
    inset 0 0 0 1px var(--bt-danger), 0 2px 5px rgb(0 0 0 / 28%);
}

.overflow-discard-guide__head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}

.overflow-discard-guide__title {
  color: var(--bt-danger);
  font-size: 12px;
  font-weight: 700;
  letter-spacing: 0.02em;
  line-height: 1.3;
}

.overflow-discard-guide__counter {
  flex-shrink: 0;
  padding: 2px 8px;
  border-radius: 999px;
  border: 1px solid var(--bt-hairline);
  background: var(--bt-bg-0);
  color: var(--bt-text);
  font-family: var(--bt-font-num);
  font-size: 12px;
  font-weight: 700;
  line-height: 1.2;
  font-variant-numeric: tabular-nums;
  transition: border-color 0.18s ease, color 0.18s ease, box-shadow 0.18s ease;
}

.overflow-discard-guide__counter--ready {
  border-color: var(--bt-heal);
  color: var(--bt-heal);
  box-shadow: 0 0 8px var(--bt-select-glow);
}

.overflow-discard-guide__desc {
  margin-top: 2px;
  color: var(--bt-text-sub);
  font-size: 11px;
  line-height: 1.35;
}

.guide-hint-enter-active,
.guide-hint-leave-active {
  transition: opacity 0.2s ease, transform 0.2s ease;
}

.guide-hint-enter-from,
.guide-hint-leave-to {
  opacity: 0;
  transform: translateY(8px);
}

.battle-table-seat--replace-next::before {
  content: '';
  position: absolute;
  inset: -6px;
  border-radius: 16px;
  border: 1px dashed rgba(240, 160, 110, 0.85);
  pointer-events: none;
  z-index: 2;
}

.target-guide-pulse::after {
  content: '';
  position: absolute;
  inset: -4px;
  border-radius: 14px;
  border: 1px solid rgba(225, 193, 137, 0.72);
  box-shadow: 0 0 14px rgba(226, 190, 127, 0.38);
  pointer-events: none;
  animation: targetGuidePulse 1.4s ease-in-out infinite;
}

@keyframes handGuidePulse {
  0%,
  100% {
    box-shadow:
      inset 0 1px 0 rgba(244, 236, 216, 0.14),
      inset 0 0 16px rgba(164, 126, 72, 0.14),
      0 8px 24px rgba(1, 8, 16, 0.42),
      0 0 0 1px rgba(203, 169, 107, 0.18);
  }
  50% {
    box-shadow:
      inset 0 1px 0 rgba(247, 240, 225, 0.2),
      inset 0 0 24px rgba(182, 142, 84, 0.24),
      0 12px 28px rgba(1, 8, 16, 0.5),
      0 0 0 1px rgba(218, 184, 123, 0.34);
  }
}

@keyframes overflowDiscardPulse {
  0%,
  100% {
    box-shadow:
      inset 0 1px 0 rgba(248, 232, 220, 0.14),
      inset 0 0 18px rgba(172, 92, 57, 0.18),
      0 8px 24px rgba(1, 8, 16, 0.46),
      0 0 0 1px rgba(204, 127, 89, 0.2);
  }
  50% {
    box-shadow:
      inset 0 1px 0 rgba(255, 241, 231, 0.22),
      inset 0 0 28px rgba(188, 101, 64, 0.28),
      0 12px 30px rgba(1, 8, 16, 0.52),
      0 0 0 1px rgba(224, 146, 107, 0.36);
  }
}

@keyframes targetGuidePulse {
  0%,
  100% {
    opacity: 0.35;
    transform: scale(0.98);
  }
  50% {
    opacity: 0.92;
    transform: scale(1.02);
  }
}

@keyframes guideChipFloat {
  0%,
  100% {
    transform: translateY(0);
  }
  50% {
    transform: translateY(-3px);
  }
}

.hand-rail > .hand-list {
  grid-row: 2;
}

.hand-rail > .expansion-tray {
  grid-column: 1;
  grid-row: 1 / -1;
}

.hand-list {
  position: relative;
  z-index: 1;
  width: 100%;
  height: 100%;
  min-width: 0;
  min-height: 0;
  /* 扇形手牌靠重叠收纳，不再横向滚动；旋转/抬起的卡牌需要溢出可见。 */
  overflow: visible !important;
  display: flex;
  flex-direction: column;
  justify-content: flex-end;
  padding-top: 0;
  margin-top: 0;
}

.hand-list > .hand-card-row.hand-fan {
  flex: 1 1 auto;
  height: auto;
  min-height: 0;
}

/*
 * 扇形手牌：每张牌的 --fan-t 为相对中心的偏移（-k … 0 … +k），--fan-n 为张数。
 *   旋转  = t × step，step 随张数增多而减小（总张角约 ±14°）
 *   下沉  = t² × drop，沿抛物线近似圆弧，中间高两侧低（drop ∝ 1/n²，外沿下沉量恒定）
 *   重叠  = 负 margin，张数越多重叠越深（≤5 张约 0.1 张牌宽，8 张 0.34，≥13 张封顶 0.62）
 */
.hand-card-row.hand-fan {
  --fan-step: clamp(1.4deg, calc(28deg / var(--fan-n, 1)), 5deg);
  /* 边缘下沉 ≈ drop × (n/2)² → 取 80px/n²，使最外侧牌恒定下沉约 16–20px */
  --fan-drop: clamp(0px, calc(80px / (var(--fan-n, 1) * var(--fan-n, 1))), 6px);
  --fan-overlap: clamp(0.1, calc((var(--fan-n, 1) - 4) * 0.06 + 0.1), 0.62);
  display: flex;
  align-items: flex-end;
  justify-content: center;
  width: 100%;
  min-width: 0;
  height: 100%;
  gap: 0;
  /* 底部留白 ≥ 外沿下沉量，保证两端旋转的牌不出屏 */
  padding: 0 calc(var(--hand-card-width) * 0.2) clamp(18px, calc(2.4 * var(--vh, 1vh)), 26px);
}

.hand-fan-slot {
  position: relative;
  flex: 0 0 auto;
  margin-left: calc(var(--hand-card-width) * var(--fan-overlap) * -1);
  transform-origin: 50% 100%;
  transform:
    translateX(var(--fan-part, 0px))
    translateY(calc(var(--fan-t) * var(--fan-t) * var(--fan-drop) + var(--fan-lift, 0px)))
    rotate(calc(var(--fan-t) * var(--fan-step) * var(--fan-rot, 1)));
  transition: transform 0.2s ease, margin 0.2s ease;
}

.hand-fan-slot:first-child {
  margin-left: 0;
}

/* 当前步骤的合法牌持续亮边，触屏也可辨识。 */
.hand-fan--choosing .hand-fan-slot--available :deep(.card-shell.selectable:not(.selected)) {
  box-shadow: 0 0 0 2px var(--sc-focus), 0 0 14px color-mix(in srgb, var(--sc-focus) 35%, transparent);
}
.hand-fan--choosing .hand-fan-slot--unavailable :deep(.card-shell) {
  filter: brightness(.55) saturate(.5);
}
.hand-choice-label {
  position: absolute;
  z-index: 41;
  inset: -22px 4px auto;
  padding: 2px 5px;
  text-align: center;
  color: var(--sc-on-primary);
  background: var(--sc-primary);
  border: 1px solid var(--sc-brass);
  border-radius: var(--sc-radius);
  font-size: 12px;
  font-weight: 700;
  pointer-events: none;
}

/* 不在挑牌时，取消 CardComponent 对不可选牌的压暗 */
.hand-fan:not(.hand-fan--choosing) .hand-fan-slot :deep(.card-shell:not(.selectable):not(.selected)) {
  opacity: 1;
  filter: none;
}

/* Keep printed unique skills visible even when the hand is crowded. */
.hand-fan--crowded .hand-fan-slot :deep(.card-text-panel) {
  opacity: 1;
}

.hand-fan-slot:hover,
.hand-fan-slot:focus-within {
  z-index: 30;
  --fan-lift: -18px;
  --fan-rot: 0.35;
}

/*
 * 悬停牌两侧整体向外让开（左侧全部左移、右侧全部右移），
 * 保持其余牌之间的相对叠放不变，避免某张牌被挤到下一张下面而点不到。
 * 选中牌不提升层级，只靠 CardComponent 自身上移，防止盖住相邻牌的点击区。
 */
.hand-fan-slot:hover ~ .hand-fan-slot {
  --fan-part: calc(var(--hand-card-width) * 0.18);
}

.hand-fan-slot:has(~ .hand-fan-slot:hover) {
  --fan-part: calc(var(--hand-card-width) * -0.18);
}

.hand-empty-text {
  width: 100%;
  text-align: center;
  color: var(--bt-text-dim);
}

/* 扇形手牌下方的镀铬弧形托架 */
.hand-cradle {
  position: absolute;
  grid-column: 2;
  grid-row: 2;
  left: 4%;
  right: 4%;
  bottom: 0;
  height: clamp(26px, calc(3.4 * var(--vh, 1vh)), 40px);
  z-index: 0;
  border-top: 2px solid var(--bt-chrome);
  border-radius: 50% 50% 0 0 / 100% 100% 0 0;
  background: linear-gradient(180deg, var(--bt-hairline-soft), transparent 70%);
  box-shadow:
    inset 0 2px 0 var(--bt-bg-0),
    inset 0 3px 0 var(--bt-hairline-soft),
    0 -1px 0 var(--bt-bg-0);
  -webkit-mask-image: linear-gradient(90deg, transparent 0%, #000 14%, #000 86%, transparent 100%);
  mask-image: linear-gradient(90deg, transparent 0%, #000 14%, #000 86%, transparent 100%);
  pointer-events: none;
}

.hand-cradle::after {
  content: '';
  position: absolute;
  left: 50%;
  top: -6px;
  width: 9px;
  height: 9px;
  transform: translateX(-50%) rotate(45deg);
  background: var(--bt-bg-0);
  box-shadow: 0 0 0 1px var(--bt-chrome);
}

@media (prefers-reduced-motion: reduce) {
  .hand-fan-slot {
    transition: none;
  }
}

.bottom-slot-hand :deep(.card-size-medium) {
  width: var(--hand-card-width);
  height: var(--hand-card-height);
  max-width: min(var(--hand-card-width), 100%);
  max-height: calc(100% - 1px);
  font-size: clamp(10px, calc(0.92 * var(--vw, 1vw)), 14px);
}

.bottom-slot-hand :deep(.card-size-medium .card-title-text) {
  font-size: clamp(11px, calc(0.78 * var(--vw, 1vw)), 13px) !important;
  letter-spacing: 0.02em;
}

.bottom-slot-hand :deep(.card-size-medium .card-element-medal > span) {
  font-size: clamp(9px, calc(0.66 * var(--vw, 1vw)), 11px) !important;
}

.bottom-slot-hand :deep(.card-size-medium .card-ribbon-text) {
  font-size: clamp(9.5px, calc(0.66 * var(--vw, 1vw)), 11px) !important;
}

.bottom-slot-hand :deep(.card-size-medium .card-desc-btn) {
  font-size: clamp(10px, calc(0.7 * var(--vw, 1vw)), 12px) !important;
}

.bottom-slot-hand :deep(.card-size-medium .card-exclusive-corner) {
  font-size: clamp(9.5px, calc(0.66 * var(--vw, 1vw)), 11px) !important;
}

/* 扩展区：贴在立绘右侧，无边框。
 * 收起时只是一列「种类图标 + 名称 + 数量」；悬停某一种时，该种的牌从图标右侧依次滑出，
 * 浮在手牌上方，底下垫一层羽化的暗影保证可读，不画面板框。 */
.expansion-tray {
  --xp-gold: rgba(232, 196, 120, 0.95);
  --xp-gold-glow: rgba(232, 196, 120, 0.4);
  --xp-line: rgba(120, 165, 225, 0.42);
  --xp-line-soft: rgba(120, 165, 225, 0.18);
  --xp-line-hi: rgba(160, 200, 255, 0.85);
  --xp-glow: rgba(80, 150, 255, 0.35);
  position: relative;
  align-self: end;
  width: max-content;
  margin-bottom: 8px;
  pointer-events: auto;
}

.expansion-chips {
  display: flex;
  flex-direction: column;
  gap: 4px;
  margin: 0;
  padding: 0;
  list-style: none;
}

.expansion-chip {
  --xp-tint: #9fb3cf;
  --xp-tile-size: 28px;
  position: relative;
  display: flex;
  align-items: center;
  gap: 7px;
  padding: 3px 10px 3px 3px;
  border: 0;
  border-radius: 999px;
  background: transparent;
  color: #e6edf8;
  cursor: pointer;
  transition: background 0.18s ease, transform 0.18s ease;
}

/* 悬停 / 当前展开：只在背后亮起一抹色调光，不加框 */
.expansion-chip::before {
  content: '';
  position: absolute;
  inset: 0;
  border-radius: inherit;
  background: linear-gradient(90deg, color-mix(in srgb, var(--xp-tint) 28%, transparent), transparent 85%);
  opacity: 0;
  transition: opacity 0.18s ease;
  pointer-events: none;
}

.expansion-chip:hover::before,
.expansion-chip--active::before {
  opacity: 1;
}

.expansion-chip--active {
  transform: translateX(2px);
}

.expansion-chip:focus-visible {
  outline: 2px solid var(--bt-select);
  outline-offset: 1px;
}

.expansion-chip-text {
  position: relative;
  display: flex;
  align-items: baseline;
  gap: 3px;
  white-space: nowrap;
  text-shadow: 0 1px 3px rgba(0, 0, 0, 0.95), 0 0 8px rgba(0, 0, 0, 0.8);
}

.expansion-chip-label {
  font-size: 12px;
  font-weight: 600;
  letter-spacing: 0.08em;
}

.expansion-chip--exclusive .expansion-chip-label {
  color: rgba(255, 226, 156, 0.96);
}

.expansion-chip-count {
  color: rgba(210, 225, 245, 0.85);
  font-size: 12px;
  font-weight: 700;
  font-variant-numeric: tabular-nums;
}

/* 需要从这一种里选牌：图标呼吸提示 */
.expansion-chip--choosing :deep(.xp-tile) {
  animation: xpChipPulse 1.6s ease-in-out infinite;
}

@keyframes xpChipPulse {
  0%,
  100% {
    box-shadow: inset 0 0 0 1px var(--xp-tint), 0 0 4px color-mix(in srgb, var(--xp-tint) 40%, transparent);
  }
  50% {
    box-shadow: inset 0 0 0 1px var(--xp-tint), 0 0 14px color-mix(in srgb, var(--xp-tint) 85%, transparent);
  }
}

/* —— 展开的牌：从图标列右侧滑出，底边与图标列对齐 —— */
.expansion-fan {
  --xp-tint: #9fb3cf;
  position: absolute;
  left: calc(100% + 6px);
  bottom: -4px;
  z-index: 40;
  display: flex;
  flex-direction: column;
  gap: 6px;
  width: max-content;
  max-width: min(900px, calc(calc(100 * var(--vw, 1vw)) - 240px));
  padding: 10px 18px 10px 14px;
  isolation: isolate;
}

/* 羽化暗影：代替面板底色，边缘自然消散 */
.expansion-fan::before {
  content: '';
  position: absolute;
  inset: -18px -36px -14px -24px;
  z-index: -1;
  background:
    radial-gradient(60% 70% at 30% 60%, color-mix(in srgb, var(--xp-tint) 14%, transparent), transparent 70%),
    radial-gradient(closest-side, rgba(3, 7, 16, 0.9), rgba(3, 7, 16, 0.7) 60%, transparent);
  filter: blur(4px);
  pointer-events: none;
}

.expansion-fan-head {
  display: flex;
  align-items: baseline;
  gap: 10px;
  padding-left: 2px;
  text-shadow: 0 1px 3px rgba(0, 0, 0, 0.9);
}

.expansion-fan-title {
  color: #eef3fb;
  font-size: 13px;
  font-weight: 700;
  letter-spacing: 0.12em;
}

.expansion-fan-count {
  margin-left: 4px;
  color: color-mix(in srgb, var(--xp-tint) 60%, #ffffff);
  font-variant-numeric: tabular-nums;
}

.expansion-fan-sub {
  color: rgba(170, 192, 222, 0.7);
  font-size: 10px;
}

.expansion-fan-close {
  margin-left: auto;
  padding: 1px 8px;
  border: 0;
  border-radius: 999px;
  background: rgba(255, 255, 255, 0.06);
  color: rgba(200, 218, 242, 0.85);
  font-size: 10px;
}

.expansion-fan-close:hover {
  background: rgba(255, 255, 255, 0.12);
  color: #eef3fb;
}

.expansion-fan-close:focus-visible {
  outline: 2px solid var(--bt-select);
  outline-offset: 1px;
}

.expansion-fan-cards {
  display: flex;
  align-items: flex-end;
  gap: 8px;
  /* 给可选 / 已选牌的抬起与勾选角标留出空间 */
  padding-top: 12px;
}

/* 牌依次滑出 */
.expansion-fan-card {
  position: relative;
  animation: xpCardIn 0.26s cubic-bezier(0.2, 0.8, 0.2, 1) both;
  animation-delay: calc(var(--i, 0) * 40ms);
}

@keyframes xpCardIn {
  from {
    opacity: 0;
    transform: translateX(-14px) scale(0.96);
  }
  to {
    opacity: 1;
    transform: none;
  }
}

.xp-fan-enter-active {
  transition: opacity 0.18s ease;
}

.xp-fan-leave-active {
  transition: opacity 0.14s ease, transform 0.14s ease;
  pointer-events: none;
}

.xp-fan-enter-from,
.xp-fan-leave-to {
  opacity: 0;
}

.xp-fan-leave-to {
  transform: translateX(-8px);
}

@media (prefers-reduced-motion: reduce) {
  .expansion-fan-card,
  .expansion-chip--choosing :deep(.xp-tile) {
    animation: none;
  }

  .expansion-chip,
  .xp-fan-enter-active,
  .xp-fan-leave-active {
    transition: none;
  }
}

/* 扩展区选牌且已展开：决策面板整体上移，让出牌的区域 */
.board-shell--xp-choosing {
  --decision-dock-hand-clearance: calc(var(--self-status-card-height) + 40px);
}

/* 选择中：牌上方一行 技能名 · 已选 n/m · 确认 */
.expansion-select-head {
  display: flex;
  align-items: center;
  gap: 10px;
  padding-left: 2px;
  white-space: nowrap;
  text-shadow: 0 1px 3px rgba(0, 0, 0, 0.9);
}

.expansion-select-title {
  color: #eef3fb;
  font-size: 13px;
  font-weight: 700;
  letter-spacing: 0.1em;
}

.expansion-select-progress {
  display: inline-flex;
  align-items: baseline;
  gap: 2px;
  position: relative;
  padding-bottom: 4px;
  color: rgba(200, 218, 242, 0.85);
  font-size: 11px;
  font-variant-numeric: tabular-nums;
}

.expansion-select-num {
  color: #8fc2ff;
  font-weight: 800;
}

.expansion-select-bar {
  position: absolute;
  left: 0;
  right: 0;
  bottom: 0;
  height: 2px;
  border-radius: 2px;
  background: rgba(120, 165, 225, 0.2);
  overflow: hidden;
}

.expansion-select-bar__fill {
  position: absolute;
  inset: 0 auto 0 0;
  background: linear-gradient(90deg, #4f9bff, #9fd0ff);
  box-shadow: 0 0 6px rgba(80, 160, 255, 0.8);
  transition: width 0.2s ease;
}

.expansion-cocoon-confirm-btn {
  flex-shrink: 0;
  height: 26px;
  padding: 0 12px;
  border-radius: 999px;
  border: 1px solid var(--xp-gold);
  background: var(--sc-primary);
  color: var(--sc-on-primary);
  font-size: 12px;
  font-weight: 700;
  letter-spacing: 0.04em;
  box-shadow: 0 0 10px rgba(232, 196, 120, 0.25);
}

.expansion-cocoon-confirm-btn:not(:disabled):hover {
  filter: brightness(1.12);
}

.expansion-cocoon-confirm-btn--disabled,
.expansion-cocoon-confirm-btn:disabled {
  opacity: 0.45;
  cursor: default;
  filter: none;
  box-shadow: none;
}

/* 专属牌：金色细边 + 底部标签 */
.expansion-exclusive-item {
  padding-bottom: 8px;
}

.expansion-exclusive-item :deep(.card-shell) {
  box-shadow:
    0 0 0 1px rgba(232, 196, 120, 0.7),
    0 0 0 2px rgba(0, 0, 0, 0.7),
    0 8px 16px rgba(0, 0, 0, 0.6);
}

.expansion-exclusive-item--playable :deep(.card-shell) {
  box-shadow:
    0 0 0 1px var(--xp-gold),
    0 0 0 2px rgba(0, 0, 0, 0.7),
    0 0 16px var(--xp-gold-glow);
}

.expansion-exclusive-tag {
  position: absolute;
  left: 50%;
  bottom: 0;
  z-index: 3;
  transform: translateX(-50%);
  padding: 1px 10px;
  border-radius: 3px;
  background: var(--sc-control);
  box-shadow: 0 0 0 1px rgba(232, 196, 120, 0.6);
  color: var(--sc-muted);
  font-size: 10px;
  font-weight: 700;
  white-space: nowrap;
  pointer-events: none;
}

.expansion-exclusive-item--playable .expansion-exclusive-tag {
  box-shadow: 0 0 0 1px var(--xp-gold), 0 0 8px var(--xp-gold-glow);
  color: rgba(255, 236, 190, 0.98);
}

/* 扩展区里的专属牌保持原亮度（不当作"不可选"压暗） */
.expansion-fan :deep(.card-shell:not(.selectable):not(.selected)) {
  opacity: 1;
  filter: none;
}

.bottom-hud {
  height: var(--bottom-hud-height);
  padding: 0;
  display: flex;
  flex-direction: column;
  align-items: stretch;
  justify-content: flex-end;
  width: 100%;
  gap: 0;
  position: relative;
  z-index: 2;
  background: transparent !important;
  border: 0 !important;
  box-shadow: none !important;
  pointer-events: none;
  margin-top: 0 !important;
  --hand-max-width: none;
  --status-card-width: var(--self-status-card-width);
  --action-dock-width: 280px;
  --hud-main-gap: 15px;
}

.bottom-hud-main {
  width: 100%;
  min-width: 0;
  display: grid;
  grid-template-columns: var(--status-card-width) minmax(0, 1fr) var(--action-dock-width);
  grid-template-areas: "status hand action";
  align-items: end;
  column-gap: var(--hud-main-gap);
  margin: 0;
  background: transparent !important;
  border: 0 !important;
  box-shadow: none !important;
  pointer-events: none;
}

.bottom-slot-hand {
  grid-area: hand;
  width: 100%;
  max-width: none;
  min-width: 0;
  justify-self: stretch;
  pointer-events: auto;
}

.right-action-dock {
  grid-area: action;
  position: relative;
  width: 100%;
  z-index: 24;
  pointer-events: auto;
  transition: filter 0.22s ease, transform 0.22s ease;
  align-self: end;
  justify-self: stretch;
  min-height: var(--self-status-card-height);
  height: var(--self-status-card-height);
  /* 只做定位槽位：边框、底板、角花都由 ActionPanel 的 .dock-panel 自己画，避免双层框 */
  padding: 0;
  border: none;
  background: transparent;
  box-shadow: none;
  overflow: visible;
}

.right-action-dock--active {
  transform: translateY(-2px);
}

/* 选牌类提示进行中：坞内确认按钮呼吸闪烁，指引玩家选完牌后到这里确认 */
.right-action-dock--confirm-pulse :deep([data-testid="prompt-confirm-btn"]:not(:disabled)),
.right-action-dock--confirm-pulse :deep([data-testid="prompt-option-confirm"]:not(:disabled)) {
  border-radius: var(--sc-radius);
  animation: dockConfirmPulse 1.4s ease-in-out infinite;
}

.right-action-dock--confirm-ready :deep([data-testid="prompt-confirm-btn"]:not(:disabled)),
.right-action-dock--confirm-ready :deep([data-testid="prompt-option-confirm"]:not(:disabled)) {
  animation-duration: 0.9s;
}

/* 按钮自身 box-shadow 被 PromptDialog 以 !important 清零，这里用 drop-shadow 发光 */
@keyframes dockConfirmPulse {
  0%,
  100% {
    filter: brightness(1) drop-shadow(0 0 0 var(--bt-active-glow));
  }
  50% {
    filter: brightness(1.14) drop-shadow(0 0 10px var(--bt-active));
  }
}

@media (prefers-reduced-motion: reduce) {
  .right-action-dock--confirm-pulse :deep([data-testid="prompt-confirm-btn"]:not(:disabled)),
  .right-action-dock--confirm-pulse :deep([data-testid="prompt-option-confirm"]:not(:disabled)) {
    animation: none;
    filter: drop-shadow(0 0 6px var(--bt-active));
  }

  .right-action-dock {
    transition: none;
  }
}

.right-action-dock :deep(.action-panel-root) {
  height: 100%;
}

.right-action-dock :deep(.action-panel-root--hub),
.right-action-dock :deep(.action-panel-root--panel),
.right-action-dock :deep(.action-panel-root--prompt-inline) {
  background: transparent !important;
  box-shadow: none !important;
}

@container stage (max-width: 1200px) {
  .bottom-hud {
    --hand-max-width: 700px;
    --action-dock-width: 248px;
  }
}

@container stage (max-width: 900px) {
  .board-shell {
    --self-status-card-width: clamp(112px, calc(15 * var(--vw, 1vw)), 132px);
    --self-status-card-height: 198px;
  }

  .right-action-dock {
    z-index: 36;
  }
}

@container stage (max-width: 640px) {
  .board-shell {
    --self-status-card-width: min(112px, calc(29 * var(--vw, 1vw)));
    --self-status-card-height: 176px;
  }

  .bottom-hud {
    --action-dock-width: min(176px, calc(48 * var(--vw, 1vw)));
  }
}

@container stage (min-width: 640px) {
  .bottom-hud {
    --hand-max-width: 860px;
  }
}

/* 针对 1440x678 这类“宽屏但高度较矮”的桌面，收紧高度避免侧边座位互相压叠。 */
@container stage (min-width: 1360px) and (max-width: 1599px) and (max-height: 760px) {
  .board-shell {
    --battle-player-card-max-width: 190px;
    --battle-player-card-max-height: 183px;
    --self-status-card-height: 200px;
    --active-popout-width: 158px;
    --active-popout-height: 224px;
    --bottom-hud-height: 220px;
  }

  .main-grid {
    grid-template-columns: 168px minmax(0, 1fr) 168px;
    gap: 14px;
  }

  .side-rail {
    gap: 10px;
  }

  .bottom-hud {
    --hand-max-width: 760px;
    --action-dock-width: 280px;
  }
}

@container stage (max-width: 1024px) {
  .main-grid {
    grid-template-columns: 132px minmax(0, 1fr) 132px;
  }

  .side-rail {
    gap: 6px;
  }

  .bottom-hud {
    --hand-max-width: 700px;
    --action-dock-width: 238px;
  }

  .hand-rail {
    max-width: none;
  }

  .table-decor-base {
    width: min(104%, 1040px);
    height: clamp(280px, calc(54 * var(--vh, 1vh)), 520px);
    top: clamp(24px, calc(5 * var(--vh, 1vh)), 60px);
  }

  .table-decor-edge {
    width: min(94%, 900px);
    bottom: clamp(138px, calc(20 * var(--vh, 1vh)), 214px);
  }
}

@container stage (max-width: 1024px) and (orientation: landscape) { /* @media (pointer: coarse) */
  .board-shell {
    width: 100%;
    max-width: none;
    min-height: var(--app-vh);
    height: var(--app-vh);
    overflow: hidden;
    padding-top: max(4px, var(--safe-top));
    padding-right: max(6px, var(--safe-right));
    padding-bottom: calc(4px + var(--safe-bottom));
    padding-left: max(6px, var(--safe-left));
    border-left: none;
    border-right: none;
    border-radius: 0;
  }

  .top-hud {
    margin-bottom: 4px;
    gap: 6px;
  }

  .top-deck-indicator {
    width: 46px;
    height: 46px;
    min-width: 46px;
  }

  .top-deck-indicator::before,
  .top-deck-indicator::after {
    width: 6px;
  }

  .top-deck-label {
    display: none;
  }

  .top-deck-count {
    font-size: 20px;
  }

  .draw-flight-card {
    width: 26px;
    height: 36px;
    margin-left: -13px;
    margin-top: -18px;
  }

  .camp-bar {
    --camp-chamfer: 11px;
    height: 36px;
  }

  .camp-side-label {
    font-size: 10px;
  }

  .camp-score {
    font-size: 24px;
  }

  .camp-center-metrics {
    gap: 6px;
  }

  .camp-gem,
  .camp-crystal,
  .camp-cup {
    font-size: 11px;
    gap: 2px;
  }

  .camp-icon {
    width: 14px;
    height: 14px;
  }

  .main-grid {
    grid-template-columns: 124px minmax(0, 1fr) 124px;
    gap: 6px;
  }

  .side-rail {
    gap: 4px;
  }

  .center-stage {
    padding: 0;
    border-radius: 10px;
  }

  .stage-main {
    min-height: 0;
  }

  .table-decor-base {
    width: min(104%, 920px);
    height: clamp(238px, calc(58 * var(--vh, 1vh)), 420px);
    top: clamp(18px, calc(4.2 * var(--vh, 1vh)), 42px);
  }

  .table-decor-edge {
    width: min(92%, 760px);
    bottom: clamp(118px, calc(18 * var(--vh, 1vh)), 176px);
  }

  .bottom-hud {
    --hand-max-width: 100%;
    --action-dock-width: 230px;
    --hud-main-gap: 6px;
  }

  .bottom-slot-hand {
    width: 100%;
  }

  .hand-rail {
    min-width: 0;
    max-width: none;
  }
}

@container stage (max-width: 760px) and (orientation: landscape) { /* @media (pointer: coarse) */
  .main-grid {
    grid-template-columns: 108px minmax(0, 1fr) 108px;
  }

  .camp-side-label {
    display: none;
  }

  .table-decor-base {
    width: min(106%, 780px);
    height: clamp(210px, calc(62 * var(--vh, 1vh)), 360px);
    top: clamp(16px, calc(4 * var(--vh, 1vh)), 34px);
  }

  .table-decor-edge {
    width: min(94%, 640px);
    bottom: clamp(100px, calc(18 * var(--vh, 1vh)), 154px);
  }

  .bottom-hud {
    --action-dock-width: 208px;
  }
}

@container stage (max-width: 900px) and (orientation: portrait) {
  .board-shell {
    overflow-y: auto;
    overflow-x: hidden;
    -webkit-overflow-scrolling: touch;
    overscroll-behavior: contain;
    padding-bottom: calc(10px + var(--safe-bottom));
  }

  .top-hud {
    position: sticky;
    top: 0;
    z-index: 10;
    margin-bottom: 6px;
    padding: 2px 0;
    backdrop-filter: blur(4px);
  }

  .main-grid {
    grid-template-columns: 1fr;
    grid-template-rows: auto minmax(0, 1fr) auto;
    gap: 8px;
  }

  .side-rail {
    flex-direction: row;
    overflow-x: auto;
    gap: 6px;
    padding-bottom: 2px;
    scrollbar-width: thin;
    scroll-snap-type: x proximity;
  }

  .side-rail :deep(.player-area) {
    scroll-snap-align: start;
  }

  .side-rail-left,
  .side-rail-right {
    align-items: stretch;
    justify-content: flex-start;
  }

  .player-anchor-wrap--focus-slot-left.player-anchor-wrap--focus-active {
    transform: translate(clamp(16px, calc(3.2 * var(--vw, 1vw)), 28px), 0) scale(1.03);
  }

  .player-anchor-wrap--focus-slot-right.player-anchor-wrap--focus-active {
    transform: translate(clamp(-28px, calc(-3.2 * var(--vw, 1vw)), -16px), 0) scale(1.03);
  }

  .player-anchor-wrap--focus-slot-bottom.player-anchor-wrap--focus-active {
    transform: translate(0, clamp(-52px, calc(-6.4 * var(--vh, 1vh)), -34px)) scale(1.04);
  }

  .center-stage {
    width: 100%;
  }

  .stage-main {
    min-height: clamp(300px, calc(44 * var(--vh, 1vh)), 520px);
  }

  .table-decor-base {
    width: min(108%, 920px);
    height: clamp(310px, calc(46 * var(--vh, 1vh)), 520px);
    top: clamp(44px, calc(9 * var(--vh, 1vh)), 96px);
  }

  .table-decor-edge {
    width: min(98%, 720px);
    bottom: clamp(188px, calc(24 * var(--vh, 1vh)), 310px);
  }

  .bottom-hud {
    width: 100%;
    gap: 6px;
    --hand-max-width: 100%;
    --action-dock-width: min(198px, calc(42 * var(--vw, 1vw)));
    --hud-main-gap: 6px;
  }

  .bottom-hud-main {
    grid-template-columns: minmax(112px, var(--status-card-width)) minmax(160px, var(--action-dock-width));
    grid-template-areas:
      "status action"
      "hand hand";
    align-items: stretch;
    row-gap: var(--hud-main-gap);
  }

  .hand-rail {
    flex: 1 1 auto;
    max-width: none;
  }
}

@container stage (max-width: 640px) {
  .board-shell {
    border-left: none;
    border-right: none;
    border-radius: 0;
    box-shadow: none;
  }

  .top-hud {
    gap: 5px;
  }

  .top-deck-indicator {
    width: 44px;
    height: 44px;
    min-width: 44px;
  }

  .top-deck-indicator::before,
  .top-deck-indicator::after {
    width: 5px;
  }

  .top-deck-label {
    display: none;
  }

  .top-deck-count {
    font-size: 20px;
  }

  .bottom-hud {
    --hand-max-width: 100%;
  }

  .table-decor-base {
    width: min(112%, 720px);
    height: clamp(280px, calc(42 * var(--vh, 1vh)), 420px);
    top: clamp(38px, calc(8.8 * var(--vh, 1vh)), 72px);
  }

  .table-decor-edge {
    width: min(100%, 580px);
    bottom: clamp(178px, calc(23 * var(--vh, 1vh)), 254px);
    opacity: 0.9;
  }

  .camp-bar {
    --camp-chamfer: 10px;
    height: 36px;
  }

  .camp-side-label {
    font-size: 10px;
  }

  .camp-score {
    font-size: 22px;
  }

  .camp-center-metrics {
    gap: 5px;
  }

  .camp-gem,
  .camp-crystal,
  .camp-cup {
    font-size: 10px;
    gap: 2px;
  }

  .camp-icon {
    width: 13px;
    height: 13px;
  }
}

@container stage (max-width: 480px) {
  .camp-side-label {
    display: none;
  }

  .camp-center-metrics {
    width: 100%;
    justify-content: space-between;
    gap: 4px;
  }

  .camp-score {
    min-width: 18px;
    font-size: 20px;
  }

  .camp-divider {
    display: none;
  }

  .camp-gem,
  .camp-crystal,
  .camp-cup {
    font-size: 9px;
  }

  .camp-icon {
    width: 11px;
    height: 11px;
  }
}

.arena-blur-focus {
  transition: filter 0.3s ease;
}

.arena-blur-focus.blur-active {
  filter: blur(2px) brightness(0.85);
  pointer-events: none;
}

/* Battle table layout wins over legacy side-rail media rules. */
.main-grid {
  grid-template-columns: minmax(0, 1fr);
  grid-template-rows: minmax(0, 1fr);
  gap: 0;
}

.battle-table-seat:hover:not(.player-anchor-wrap--focus-active) {
  filter: brightness(1.04);
}

@container stage (max-width: 1024px) {
  .main-grid {
    grid-template-columns: minmax(0, 1fr);
    gap: 0;
  }
}

@container stage (max-width: 1024px) and (orientation: landscape) { /* @media (pointer: coarse) */
  .main-grid {
    grid-template-columns: minmax(0, 1fr);
    gap: 0;
  }

  .stage-main {
    min-height: 0;
  }

  .board-shell {
    --battle-player-card-max-width: 160px;
    --battle-player-card-max-height: 154px;
    --battle-seat-edge-inset: clamp(4px, calc(0.8 * var(--vw, 1vw)), 8px);
    --battle-seat-vertical-inset: clamp(2px, calc(0.6 * var(--vh, 1vh)), 6px);
  }

  .battle-seat-ring {
    inset: var(--battle-seat-vertical-inset) var(--battle-seat-edge-inset);
  }

  .center-battle {
    width: calc(100% - var(--battle-player-card-width) * 2 - 36px);
    height: 90%;
  }
}

@container stage (max-width: 900px) and (orientation: portrait) {
  .main-grid {
    grid-template-columns: minmax(0, 1fr);
    grid-template-rows: auto;
    gap: 8px;
  }

  .battle-table-seat.player-anchor-wrap--focus-slot-table.player-anchor-wrap--focus-active {
    --seat-current-scale: 1.02;
  }

  .character-inspect-popout {
    display: none;
  }
}

/*
 * 手机横屏紧凑模式：逻辑高度约 560（舞台缩放 0.55–0.64）。
 * 主要文字逻辑字号 ≥13px，缩放后屏幕上约 ≥8px；座位三行、手牌、行动面板纵向预算：
 * 顶栏 ≈52 + 座位环 ≈290 + 底栏 192 ≈ 560。放在样式末尾，压过上面按宽度写的旧规则。
 */
@container stage (max-height: 620px) {
  .board-shell {
    padding-top: max(4px, var(--safe-top));
    padding-bottom: calc(4px + var(--safe-bottom));
    /* 座位：一列三个，每个占环高的 32%；宽度固定，名牌放得下 14px 角色名 */
    --battle-player-card-max-height: 120px;
    --battle-player-card-fit-height: min(32cqh, var(--battle-player-card-max-height));
    --battle-player-card-height: clamp(60px, var(--battle-player-card-fit-height), var(--battle-player-card-max-height));
    --battle-player-card-width: 156px;
    --battle-seat-edge-inset: max(8px, var(--safe-left));
    --battle-seat-vertical-inset: 4px;
    --self-status-card-width: 136px;
    --self-status-card-height: 184px;
    --bottom-hud-height: 190px;
  }

  .battle-seat-ring {
    inset: var(--battle-seat-vertical-inset) var(--battle-seat-edge-inset);
  }

  .center-battle {
    width: calc(100% - var(--battle-player-card-width) * 2 - 40px);
  }

  .top-hud {
    margin-bottom: 2px;
    gap: 2px 10px;
    padding: 0 var(--battle-seat-edge-inset);
  }

  .camp-bar {
    height: 40px;
  }

  .top-deck-indicator {
    width: 52px;
    height: 52px;
    min-width: 52px;
  }

  .top-deck-label {
    display: none;
  }

  .top-deck-count {
    font-size: 24px;
  }

  .camp-side-label {
    display: none;
  }

  .camp-score {
    font-size: 30px;
  }

  .camp-gem,
  .camp-crystal,
  .camp-cup {
    font-size: 16px;
  }

  .camp-icon {
    width: 18px;
    height: 18px;
  }

  .camp-effect {
    font-size: 13px;
  }

  .turn-dock {
    height: 32px;
  }

  .turn-dock__text {
    font-size: 15px;
    letter-spacing: 0.04em;
  }

  .turn-dock__verb {
    font-size: 13px;
  }

  /* 回合数在窄条里会压住士气/星杯数值，紧凑模式只留「你的回合」 */
  .turn-dock__sub {
    display: none;
  }

  .camp-center-metrics {
    gap: 8px;
  }

  .host-dissolve-btn {
    height: 32px;
    font-size: 14px;
  }

  .bottom-hud {
    --action-dock-width: 248px;
    --hand-max-width: 100%;
    --hud-main-gap: 8px;
  }

  .hand-rail {
    --hand-card-width: 100px;
    --hand-card-height: 140px;
  }

  .hand-rail--prompt-guide {
    --hand-card-width: 94px;
    --hand-card-height: 132px;
  }

  .hand-rail--overflow-discard {
    --hand-card-width: 88px;
    --hand-card-height: 124px;
  }

  .hand-card-row.hand-fan {
    /* 外沿牌旋转下沉约 16px，留白要盖住，否则两端的牌出屏 */
    padding-bottom: 18px;
  }

  .bottom-slot-hand :deep(.card-size-medium) {
    font-size: 14px;
  }

  /* 名称条让出左侧内边距，四字牌名 14px 放得下 */
  .bottom-slot-hand :deep(.card-size-medium .card-title-banner) {
    padding: 0 3px 0 calc(5% + 2px);
  }

  .bottom-slot-hand :deep(.card-size-medium .card-title-banner.has-fate) {
    right: 22%;
  }

  .bottom-slot-hand :deep(.card-size-medium .card-title-text) {
    font-size: 14px !important;
    letter-spacing: 0;
  }

  .bottom-slot-hand :deep(.card-size-medium .card-desc-btn) {
    font-size: 15px !important;
  }

  .bottom-slot-hand :deep(.card-size-medium .card-element-medal > span) {
    font-size: 12px !important;
  }

  .prompt-card-guide-chip {
    font-size: 13px;
  }

  .expansion-chip-label,
  .expansion-chip-count {
    font-size: 13px;
  }

  /* 自己的状态卡 */
  .my-status-self-badge {
    top: 6px;
    left: 6px;
    padding: 4px 7px;
    font-size: 14px;
  }

  .my-status-state-badge {
    top: 6px;
    right: 6px;
    padding: 4px 7px;
    font-size: 14px;
  }

  .my-status-overlay.player-overlay {
    padding: 4px 5px 6px;
    gap: 2px;
  }

  .my-status-overlay .player-overlay-role {
    font-size: 15px;
  }

  .my-status-skill-btn {
    font-size: 13px;
  }

  .my-status-overlay .player-overlay-player {
    font-size: 13px;
  }

  .my-status-skill-btn {
    font-size: 14px;
  }

  .my-status-overlay .player-overlay-stats {
    font-size: 15px;
  }

  .my-status-chip {
    font-size: 12px;
  }
}
</style>

<style src="../styles/mobile-battle.css"></style>
