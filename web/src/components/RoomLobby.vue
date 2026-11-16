<script setup lang="ts">
import { ref, computed, onMounted, watch } from 'vue'
import { useInterruptStore } from '../stores/interrupt.store'
import { useSessionStore } from '../stores/session.store'
import { useSnapshotStore } from '../stores/snapshot.store'
import { useSubmitAction } from '../composables/useSubmitAction'
import { useWebSocket } from '../composables/useWebSocket'
import { characterArtSrc, characterFullCardSrc } from '../constants/characterArt'
import { ROLE_NAME_MAP } from '../constants/roleNameMap'
import { autoJoinRoomFromUrl } from '../utils/autoJoinRoom'
import { hasFinishedTutorial, tutorialDestination, tutorialRoomURL } from '../constants/tutorial'
import SkillDetailModal from './SkillDetailModal.vue'
import TutorialRules from './TutorialRules.vue'
import LobbyTitleScreen from './LobbyTitleScreen.vue'
import DraftHeroPlate from './DraftHeroPlate.vue'
import ConfirmRoomDissolve from './ConfirmRoomDissolve.vue'
import '../styles/lobby-theme.css'

const interruptStore = useInterruptStore()
const sessionStore = useSessionStore()
const snapshotStore = useSnapshotStore()
const actions = useSubmitAction()
const ws = useWebSocket()

const playerName = ref('')
const roomCodeInput = ref('')
const isJoining = ref(false)
const tutorialPending = ref<'creating' | 'seating' | ''>('')
const tutorialReady = computed(() => sessionStore.tutorialLesson)
function enterTutorial() {
  if (isJoining.value || tutorialPending.value) return
  tutorialPending.value = 'creating'
  createRoom()
}
const quickDraft = ref(false)
const quickStarting = ref(false)
const errorMsg = ref('')
const confirmingDissolve = ref(false)
const copyFeedback = ref(false)
const skillModalRoleId = ref('')
const portraitFallbackStep = ref<Record<string, number>>({})
const previewRoleId = ref('')
const factionFilter = ref('')
const searchKeyword = ref('')
const page = ref(0)
const inviteFeedback = ref(false)

const PAGE_SIZE = 12


/**
 * 复制到剪贴板。navigator.clipboard 只在安全上下文（https / localhost）存在，
 * 局域网 IP 打开时退回到隐藏 textarea + execCommand('copy')。
 */
async function writeClipboard(text: string) {
  if (navigator.clipboard?.writeText) {
    try {
      await navigator.clipboard.writeText(text)
      return
    } catch {
      // 权限被拒或窗口未聚焦：走下面的兜底
    }
  }
  const area = document.createElement('textarea')
  area.value = text
  area.setAttribute('readonly', '')
  area.style.position = 'fixed'
  area.style.opacity = '0'
  document.body.appendChild(area)
  area.select()
  const ok = document.execCommand('copy')
  document.body.removeChild(area)
  if (!ok) throw new Error('copy failed')
}

async function copyRoomCode() {
  try {
    await writeClipboard(sessionStore.roomCode)
    copyFeedback.value = true
    setTimeout(() => {
      copyFeedback.value = false
    }, 1500)
  } catch {
    errorMsg.value = '复制失败'
  }
}

const roomPlayers = computed(() => sessionStore.roomPlayers)
const isHost = computed(() => roomPlayers.value.some(p => p.id === sessionStore.myPlayerId && p.is_host))
const canQuickStart = computed(() => isHost.value && roomPlayers.value.length === 1 &&
  sessionStore.isConnected && !sessionStore.gameStarted && !quickStarting.value)
watch(() => isHost.value && sessionStore.isConnected && tutorialPending.value === 'creating', ready => {
  if (!ready) return
  tutorialPending.value = 'seating'
  ws.startTutorial()
})
watch(tutorialReady, ready => {
  if (ready) tutorialPending.value = ''
})

// An expired bookmarked room can be restarted from the lobby.
watch(() => sessionStore.roomPlayers, players => {
  if (!players.length || tutorialReady.value || !new URLSearchParams(window.location.search).has('lesson')) return
  ws.disconnect()
  tutorialRoomURL('')
  errorMsg.value = '这间教学房已结束，点「新手教学」可以再练一次。'
})
const botCount = computed(() => roomPlayers.value.filter(p => p.is_bot).length)

const redCount = computed(() => roomPlayers.value.filter(p => p.camp === 'Red').length)
const blueCount = computed(() => roomPlayers.value.filter(p => p.camp === 'Blue').length)
const allCampsSelected = computed(() => {
  if (roomPlayers.value.length < 2) return false
  return roomPlayers.value.every(p => p.camp && p.camp !== '')
})
const allRolesSelected = computed(() => {
  if (roomPlayers.value.length < 2) return false
  return roomPlayers.value.every(p => p.char_role && p.char_role !== '')
})
const lineupComplete = computed(() => allCampsSelected.value && allRolesSelected.value && redCount.value > 0 && blueCount.value > 0)
const readyCount = computed(() => roomPlayers.value.filter(player => player.ready).length)
const myReady = computed(() => roomPlayers.value.some(player => player.id === sessionStore.myPlayerId && player.ready))
const allReadyToStart = computed(() => lineupComplete.value && readyCount.value === roomPlayers.value.length)

const characterOptions = computed(() => Object.values(snapshotStore.characters))
const characterMap = computed(() => {
  const map = new Map<string, (typeof characterOptions.value)[number]>()
  for (const role of characterOptions.value) {
    map.set(role.id, role)
  }
  return map
})

const takenRoleMap = computed(() => {
  const map = new Map<string, (typeof roomPlayers.value)[number]>()
  for (const p of roomPlayers.value) {
    if (p.char_role) {
      map.set(p.char_role, p)
    }
  }
  return map
})

const bluePlayers = computed(() =>
  roomPlayers.value
    .filter(p => p.camp === 'Blue')
    .slice()
    .sort((a, b) => a.id.localeCompare(b.id))
)

const redPlayers = computed(() =>
  roomPlayers.value
    .filter(p => p.camp === 'Red')
    .slice()
    .sort((a, b) => a.id.localeCompare(b.id))
)

const unassignedPlayers = computed(() =>
  roomPlayers.value
    .filter(p => !p.camp)
    .slice()
    .sort((a, b) => a.id.localeCompare(b.id))
)

const blueSlots = computed(() => Array.from({ length: 3 }, (_, i) => bluePlayers.value[i] || null))
const redSlots = computed(() => Array.from({ length: 3 }, (_, i) => redPlayers.value[i] || null))

const teams = computed(() => [
  { key: 'blue', camp: 'Blue' as const, label: '蓝方', slots: blueSlots.value, otherKey: 'red', otherCamp: 'Red' as const },
  { key: 'red', camp: 'Red' as const, label: '红方', slots: redSlots.value, otherKey: 'blue', otherCamp: 'Blue' as const },
])

const skillModalCharacter = computed(() => {
  if (!skillModalRoleId.value) return null
  return characterMap.value.get(skillModalRoleId.value) ?? null
})
const displayError = computed(() => errorMsg.value || interruptStore.errorMessage)

const lobbyHint = computed(() => {
  if (roomPlayers.value.length < 2) return `至少需要 2 名玩家（当前 ${roomPlayers.value.length}/6）`
  if (!allCampsSelected.value) return '等待所有玩家选择阵营'
  if (!allRolesSelected.value) return '等待所有玩家锁定角色'
  if (!redCount.value || !blueCount.value) return '红蓝双方各需要至少一名玩家'
  if (allReadyToStart.value) return '全员已准备，正在发牌…'
  if (myReady.value) return '你已准备，等待其他玩家'
  return '全员准备后发放起手牌'
})

function createRoom(quick = false) {
  if (isJoining.value) return
  if (!playerName.value.trim() && !quick && !tutorialPending.value) {
    errorMsg.value = '请输入玩家名称'
    document.getElementById('lobby-player-name')?.focus()
    return
  }
  isJoining.value = true
  errorMsg.value = ''
  quickDraft.value = quick
  interruptStore.clearError()
  ws.connect('', playerName.value.trim() || '玩家', true)
}

function joinRoom() {
  if (isJoining.value) return
  quickDraft.value = false
  if (!playerName.value.trim()) {
    errorMsg.value = '请输入玩家名称'
    document.getElementById('lobby-player-name')?.focus()
    return
  }
  if (!roomCodeInput.value.trim()) {
    errorMsg.value = '请输入房间码'
    document.getElementById('lobby-room-code')?.focus()
    return
  }
  isJoining.value = true
  errorMsg.value = ''
  ws.connect(roomCodeInput.value.trim().toUpperCase(), playerName.value.trim())
}

watch(() => sessionStore.isInRoom, inRoom => {
  isJoining.value = false
  if (!inRoom) {
    confirmingDissolve.value = false
    quickDraft.value = false
    quickStarting.value = false
    previewRoleId.value = ''
  }
})

watch(() => interruptStore.errorMessage, message => {
  if (message) {
    if (tutorialPending.value === 'seating') {
      ws.disconnect()
      errorMsg.value = message
    }
    tutorialPending.value = ''
    isJoining.value = false
    quickStarting.value = false
    if (!sessionStore.isInRoom && new URLSearchParams(window.location.search).has('lesson')) {
      tutorialRoomURL('')
    }
  }
})
// If another player enters while the host is browsing, keep their seat and use the normal lobby.
watch(() => roomPlayers.value.length, count => {
  if (count > 1) {
    quickDraft.value = false
    quickStarting.value = false
  }
})
watch(() => sessionStore.isConnected, connected => {
  if (!connected) {
    tutorialPending.value = ''
    isJoining.value = false
    quickStarting.value = false
  }
})

function startWithBots(role: string) {
  if (!role || !canQuickStart.value) return
  interruptStore.clearError()
  quickStarting.value = true
  actions.quickStart(role)
}

onMounted(() => {
  if (typeof window === 'undefined') return

  if (tutorialDestination.value) {
    const destination = tutorialDestination.value
    tutorialDestination.value = ''
    interruptStore.clearError()
    if (destination === 'quick') createRoom(true)
    return
  }
  const didAutoJoin = autoJoinRoomFromUrl({
    search: window.location.search,
    isInRoom: () => sessionStore.isInRoom,
    connect: (roomCode, name) => {
      playerName.value = name
      roomCodeInput.value = roomCode
      isJoining.value = true
      errorMsg.value = ''
      ws.connect(roomCode, name)
    },
  })

  if (!didAutoJoin) {
    // 邀请链接只带房间码时，预填到加入输入框
    const room = new URLSearchParams(window.location.search).get('room')
    if (room) roomCodeInput.value = room.trim().toUpperCase()
  }
})

function getCharacterName(roleId: string) {
  if (!roleId) return '未选择角色'
  return snapshotStore.characters[roleId]?.name || ROLE_NAME_MAP[roleId] || '未知角色'
}

function portraitSrc(roleId: string) {
  const step = portraitFallbackStep.value[roleId] ?? 0
  if (step === 0) return characterArtSrc(roleId)
  return step === 1 ? characterFullCardSrc(roleId) : '/assets/card-back.webp'
}

function onPortraitError(roleId: string) {
  const current = portraitFallbackStep.value[roleId] ?? 0
  if (current < 2) portraitFallbackStep.value = { ...portraitFallbackStep.value, [roleId]: current + 1 }
}

function roleTakenBy(roleId: string) {
  return takenRoleMap.value.get(roleId)
}

function isRoleTakenByOther(roleId: string) {
  const owner = roleTakenBy(roleId)
  return !!owner && owner.id !== sessionStore.myPlayerId
}

function canSelectRole(roleId: string) {
  if (sessionStore.gameStarted) return false
  return !isRoleTakenByOther(roleId)
}

function openSkillModal(roleId: string) {
  skillModalRoleId.value = roleId
}

function closeSkillModal() {
  skillModalRoleId.value = ''
}

function selectCamp(camp: string) {
  actions.changeCamp(camp)
}

function selectRole(role: string) {
  if (!role) return
  actions.changeRole(role)
}

function selectCampFor(playerId: string, camp: string) {
  actions.changeCamp(camp, playerId)
}

function selectRoleFor(playerId: string, role: string) {
  if (!role) return
  actions.changeRole(role, playerId)
}

function pickRole(roleId: string) {
  if (!canSelectRole(roleId)) return
  selectRole(roleId)
}

function canJoinCamp(camp: 'Red' | 'Blue') {
  if (sessionStore.myCamp === camp) return true
  if (camp === 'Red') return redCount.value < 3
  return blueCount.value < 3
}

function addBot() {
  actions.addBot(`机器人${botCount.value + 1}`)
}

function removeBot(playerId: string) {
  actions.removeBot(playerId)
}

function dissolveRoom() {
  if (!isHost.value) return
  confirmingDissolve.value = false
  actions.dissolveRoom()
}

// 五大命格固定顺序
const FACTION_ORDER = ['圣', '血', '幻', '技', '咏']

const factionOptions = computed(() => {
  const present = new Set(characterOptions.value.map(role => role.faction))
  return FACTION_ORDER.filter(faction => present.has(faction))
})

const filteredRoles = computed(() => {
  const keyword = searchKeyword.value.trim()
  return characterOptions.value.filter(role => {
    if (factionFilter.value && role.faction !== factionFilter.value) return false
    if (keyword && !role.name.includes(keyword) && !(role.title || '').includes(keyword)) return false
    return true
  })
})

const pageCount = computed(() => Math.max(1, Math.ceil(filteredRoles.value.length / PAGE_SIZE)))
const pagedRoles = computed(() => {
  const current = Math.min(page.value, pageCount.value - 1)
  return filteredRoles.value.slice(current * PAGE_SIZE, (current + 1) * PAGE_SIZE)
})

const previewCharacter = computed(() => {
  const id = previewRoleId.value || sessionStore.myCharRole || ''
  return (id && characterMap.value.get(id)) || null
})

const featuredRole = computed(() => previewCharacter.value || pagedRoles.value[0])

const previewSkillLine = computed(() => {
  const skill = previewCharacter.value?.skills?.[0]
  if (!skill) return ''
  return `${skill.title}：${skill.description}`
})

const previewLockedByMe = computed(() => !!previewCharacter.value && previewCharacter.value.id === sessionStore.myCharRole)
const canConfirmPreview = computed(() => {
  const role = previewCharacter.value
  if (!role || previewLockedByMe.value) return false
  return canSelectRole(role.id)
})

function setFaction(faction: string) {
  factionFilter.value = faction
  page.value = 0
}

function onSearchInput() {
  page.value = 0
}

function changePage(delta: number) {
  page.value = Math.min(pageCount.value - 1, Math.max(0, page.value + delta))
}

function previewRole(roleId: string) {
  previewRoleId.value = roleId
}

function confirmPreview() {
  const role = previewCharacter.value
  if (!role || !canConfirmPreview.value) return
  if (quickDraft.value) startWithBots(role.id)
  else pickRole(role.id)
}

async function copyInviteLink() {
  const url = `${window.location.origin}${window.location.pathname}?room=${encodeURIComponent(sessionStore.roomCode)}`
  try {
    await writeClipboard(url)
    inviteFeedback.value = true
    setTimeout(() => {
      inviteFeedback.value = false
    }, 1500)
  } catch {
    errorMsg.value = '复制邀请链接失败'
  }
}
</script>

<template>
  <div class="lobby-shell" :class="sessionStore.isInRoom ? 'lobby-shell-draft' : 'lobby-shell-login'">
    <LobbyTitleScreen v-if="!sessionStore.isInRoom"
      v-model:player-name="playerName" v-model:room-code="roomCodeInput" :busy="isJoining" :error="displayError"
      @quick="createRoom(true)" @tutorial="enterTutorial" @create="createRoom()" @join="joinRoom"
    />

    <div v-else-if="tutorialReady || tutorialPending" class="login-stage">
      <section v-if="tutorialReady" class="lesson-ready ornate-panel" data-testid="tutorial-ready">
        <h2>新手教学</h2>
        <div class="lesson-body">
          <div class="lesson-lineup">
            <p>{{ hasFinishedTutorial() ? '你已完成过这场练习，可以再打一遍。' : '你是蓝方的神箭手，与圣女、祈祷师并肩作战。准备后，每人领四张手牌。' }}</p>
            <div v-for="team in teams" :key="team.key" class="lesson-team" :class="'lesson-team--' + team.key">
              <strong>{{ team.label }}</strong>
              <div class="lesson-seats">
                <span v-for="p in team.slots.filter(Boolean)" :key="p!.id">
                  <img :src="portraitSrc(p!.char_role)" alt="" />{{ getCharacterName(p!.char_role) }}{{ p!.id === sessionStore.myPlayerId ? '（你）' : '' }}
                </span>
              </div>
            </div>
          </div>
          <TutorialRules />
        </div>
        <footer class="lesson-actions">
          <button type="button" class="bronze-btn" @click="ws.leaveTutorial('lobby'); tutorialDestination = ''">返回大厅</button>
          <button type="button" class="gold-btn" data-testid="room-ready-button" :disabled="myReady || !sessionStore.isConnected" @click="actions.readyForGame()">准备</button>
        </footer>
        <p v-if="displayError" role="alert">{{ displayError }}</p>
      </section>
      <p v-else class="login-pending" role="status">正在安排陪练…</p>
    </div>

    <!-- 英雄选择 -->
    <main v-else class="draft-stage" :class="quickDraft ? 'quick-draft' : 'ready-table'">
      <header class="draft-topbar">
        <div class="topbar-brand">
          <img class="topbar-emblem" src="/assets/ui/star-emblem.svg" alt="" aria-hidden="true" />
          <div>
            <div class="topbar-title">星杯传说</div>
            <div class="topbar-sub">STAR CUP LEGEND</div>
          </div>
        </div>
        <span v-if="quickDraft" class="mast-rule" aria-hidden="true"></span>
        <div v-else class="topbar-center">
          <h1 class="topbar-heading">{{ lineupComplete ? '房间准备' : '英雄选择' }}</h1>
        </div>
        <button v-if="quickDraft" type="button" class="quick-back" :disabled="quickStarting" @click="ws.disconnect()">返回大厅</button>
        <div v-else class="topbar-ready" :class="{ ready: allReadyToStart }">
          已准备 {{ readyCount }}/{{ roomPlayers.length }}
        </div>
      </header>

      <DraftHeroPlate v-if="quickDraft" :role="featuredRole" :art="featuredRole ? portraitSrc(featuredRole.id) : ''"
        :companion="!previewCharacter ? pagedRoles[1] : undefined" :selected="!!previewCharacter"
        @art-error="onPortraitError" @preview="previewRole" @inspect="openSkillModal" />
      <div v-else class="draft-info-row">
        <div class="room-box ornate-panel">
          <div class="room-box-label">房间码</div>
          <!-- 房间码本身可选中复制；按钮只包“复制”字样（按钮内的文字浏览器不让选中） -->
          <div class="room-code-btn">
            <span class="room-code" data-testid="room-code">{{ sessionStore.roomCode }}</span>
            <button type="button" class="room-copy-hint" @click="copyRoomCode">{{ copyFeedback ? '✓ 已复制' : '复制' }}</button>
          </div>
        </div>

        <div class="status-box ornate-panel" :class="{ 'status-ready': allReadyToStart }">
          <div class="status-text">
            <div class="status-main">{{ lobbyHint }}</div>
          </div>
          <div class="status-actions">
            <button
              v-if="isHost && roomPlayers.length === 1 && sessionStore.myCharRole"
              class="gold-btn compact"
              :disabled="!canQuickStart"
              @click="startWithBots(sessionStore.myCharRole)"
            >快速开始</button>
            <button class="blue-btn" @click="copyInviteLink">{{ inviteFeedback ? '✓ 链接已复制' : '+ 邀请队友' }}</button>
            <button
              v-if="isHost && !sessionStore.gameStarted && roomPlayers.length < 6"
              class="blue-btn"
              data-testid="add-bot-button"
              @click="addBot"
            >
              + 添加机器人
            </button>
            <button
              v-if="roomPlayers.length >= 2"
              class="gold-btn compact"
              data-testid="room-ready-button"
              :disabled="!lineupComplete || myReady || !sessionStore.isConnected"
              @click="actions.readyForGame()"
            >
              {{ myReady ? '已准备' : '准备' }}
            </button>
            <button v-if="isHost" class="bronze-btn" @click="confirmingDissolve = true">解散房间</button>
          </div>
        </div>
      </div>

      <div class="draft-main" :class="{ 'quick-pool': quickDraft }">
        <aside
          v-for="team in (quickDraft ? [] : teams)"
          :key="team.camp"
          class="team-panel ornate-panel"
          :class="`team-${team.key}`"
        >
          <div class="team-head">
            <span class="team-title">{{ team.label }}</span>
            <span class="team-count">{{ team.camp === 'Blue' ? blueCount : redCount }} / 3</span>
            <button
              v-if="!sessionStore.gameStarted"
              class="team-join-btn"
              :data-testid="`join-camp-${team.key}`"
              :disabled="!canJoinCamp(team.camp)"
              @click="selectCamp(team.camp)"
            >
              {{ sessionStore.myCamp === team.camp ? '已加入' : '加入' }}
            </button>
          </div>

          <div class="team-slots">
            <div
              v-for="(player, idx) in team.slots"
              :key="`${team.key}-${idx}`"
              class="team-slot"
              :class="{ filled: !!player, me: player?.id === sessionStore.myPlayerId, locked: !!player?.char_role }"
            >
              <template v-if="player">
                <button
                  type="button"
                  class="slot-avatar"
                  :disabled="!player.char_role"
                  :aria-label="player.char_role ? `${getCharacterName(player.char_role)} 技能详情` : '未选择角色'"
                  @click="player.char_role && openSkillModal(player.char_role)"
                >
                  <img
                    v-if="player.char_role"
                    :src="portraitSrc(player.char_role)"
                    :alt="getCharacterName(player.char_role)"
                    @error="onPortraitError(player.char_role)"
                  />
                  <svg v-else viewBox="0 0 24 24" aria-hidden="true"><path d="M12 12a4.5 4.5 0 1 0 0-9 4.5 4.5 0 0 0 0 9Zm0 2c-4.4 0-8 2.4-8 5.4V21h16v-1.6c0-3-3.6-5.4-8-5.4Z" /></svg>
                </button>
                <div class="slot-info">
                  <div class="slot-name">{{ player.name }}</div>
                  <div class="slot-role">{{ player.char_role ? getCharacterName(player.char_role) : '选择中…' }}</div>
                  <div class="slot-tags">
                    <span v-if="player.id === sessionStore.myPlayerId" class="slot-tag me">你</span>
                    <span v-if="player.is_host" class="slot-tag host">房主</span>
                    <span v-if="player.is_bot && !player.name.includes('机器人')" class="slot-tag">机器人</span>
                    <span v-if="player.char_role" class="slot-tag" :class="{ 'slot-tag--ready': player.ready }">{{ player.ready ? '已准备' : '未准备' }}</span>
                    <span v-if="!player.is_bot && player.is_online === false" class="slot-tag offline">离线</span>
                  </div>
                </div>

                <div v-if="player.is_bot && isHost && !sessionStore.gameStarted" class="slot-bot-controls">
                  <select
                    class="bot-role-select"
                    :data-testid="`bot-role-${player.id}`"
                    :value="player.char_role || ''"
                    aria-label="机器人角色"
                    @change="selectRoleFor(player.id, ($event.target as HTMLSelectElement).value)"
                  >
                    <option value="">选择角色</option>
                    <option
                      v-for="c in characterOptions"
                      :key="`${team.key}-bot-${player.id}-${c.id}`"
                      :value="c.id"
                      :disabled="roomPlayers.some(p => p.id !== player.id && p.char_role === c.id)"
                    >
                      {{ c.name }}（{{ c.title }}）
                    </option>
                  </select>
                  <div class="bot-btn-row">
                    <button
                      class="bot-mini-btn"
                      :data-testid="`bot-camp-${team.otherKey}-${player.id}`"
                      :disabled="team.otherKey === 'red' ? redCount >= 3 : blueCount >= 3"
                      @click="selectCampFor(player.id, team.otherCamp)"
                    >
                      转到{{ team.otherKey === 'red' ? '红方' : '蓝方' }}
                    </button>
                    <button class="bot-mini-btn danger" @click="removeBot(player.id)">移除</button>
                  </div>
                </div>
              </template>
              <template v-else>
                <span class="slot-avatar empty" aria-hidden="true">
                  <svg viewBox="0 0 24 24"><path d="M12 12a4.5 4.5 0 1 0 0-9 4.5 4.5 0 0 0 0 9Zm0 2c-4.4 0-8 2.4-8 5.4V21h16v-1.6c0-3-3.6-5.4-8-5.4Z" /></svg>
                </span>
                <span class="slot-empty-text">空位</span>
              </template>
            </div>
          </div>
        </aside>

        <section class="pool-panel ornate-panel">
          <div v-if="!quickDraft && unassignedPlayers.length > 0" class="unassigned-strip">
            <span class="unassigned-title">待分配阵营</span>
            <div v-for="player in unassignedPlayers" :key="`pending-${player.id}`" class="pending-chip">
              <span>{{ player.name }}</span>
              <span v-if="player.id === sessionStore.myPlayerId" class="pending-me">你</span>
              <template v-if="player.is_bot && isHost && !sessionStore.gameStarted">
                <button class="pending-btn blue" :data-testid="`bot-camp-blue-${player.id}`" :disabled="blueCount >= 3" @click="selectCampFor(player.id, 'Blue')">蓝方</button>
                <button class="pending-btn red" :data-testid="`bot-camp-red-${player.id}`" :disabled="redCount >= 3" @click="selectCampFor(player.id, 'Red')">红方</button>
              </template>
            </div>
          </div>

          <div v-if="quickDraft" class="catalog-heading">
            <h1>选择英雄</h1>
            <p>与两名机器人队友一起，迎战三名对手。</p>
          </div>
          <div class="pool-toolbar">
            <div class="faction-tabs" role="tablist" aria-label="命格筛选">
              <button
                type="button"
                role="tab"
                class="faction-tab"
                :class="{ active: !factionFilter }"
                :aria-selected="!factionFilter"
                @click="setFaction('')"
              >
                全部
              </button>
              <button
                v-for="faction in factionOptions"
                :key="faction"
                type="button"
                role="tab"
                class="faction-tab"
                :class="{ active: factionFilter === faction }"
                :aria-selected="factionFilter === faction"
                @click="setFaction(faction)"
              >
                {{ faction }}
              </button>
            </div>
            <label class="pool-search">
              <input
                v-model="searchKeyword"
                type="search"
                placeholder="搜索英雄"
                aria-label="搜索角色"
                data-testid="role-search"
                @input="onSearchInput"
              />
              <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M10.5 3a7.5 7.5 0 0 1 5.9 12.1l4.8 4.8-1.4 1.4-4.8-4.8A7.5 7.5 0 1 1 10.5 3Zm0 2a5.5 5.5 0 1 0 0 11 5.5 5.5 0 0 0 0-11Z" /></svg>
            </label>
          </div>

          <div class="role-grid">
            <button
              v-for="role in pagedRoles"
              :key="role.id"
              type="button"
              class="role-card"
              :class="{
                previewing: previewCharacter?.id === role.id,
                mine: sessionStore.myCharRole === role.id,
                taken: isRoleTakenByOther(role.id),
              }"
              :data-testid="`role-card-${role.id}`"
              :aria-pressed="previewCharacter?.id === role.id"
              @click="previewRole(role.id)"
              @dblclick="!quickDraft && pickRole(role.id)"
            >
              <img
                class="role-portrait"
                :src="portraitSrc(role.id)"
                alt=""
                loading="lazy"
                @error="onPortraitError(role.id)"
              />
              <span class="role-faction" :aria-label="role.faction + '命格'">{{ role.faction }}</span>
              <span class="role-name">{{ role.name }}</span>
              <span v-if="roleTakenBy(role.id)" class="role-owner">
                {{ sessionStore.myCharRole === role.id ? '已锁定' : roleTakenBy(role.id)?.name }}
              </span>
            </button>
            <div v-if="pagedRoles.length === 0" class="role-empty">
              <span>没有符合条件的英雄</span>
              <button v-if="factionFilter || searchKeyword" type="button" @click="searchKeyword = ''; setFaction('')">清除筛选</button>
            </div>
          </div>

          <div class="pool-pager">
            <span class="pool-count">{{ filteredRoles.length }} 位英雄</span>
            <button type="button" class="pager-btn" aria-label="上一页" :disabled="page <= 0" @click="changePage(-1)">‹</button>
            <span class="pager-text">{{ Math.min(page, pageCount - 1) + 1 }} / {{ pageCount }}</span>
            <button type="button" class="pager-btn" aria-label="下一页" :disabled="page >= pageCount - 1" @click="changePage(1)">›</button>
          </div>
        </section>
      </div>

      <footer class="preview-bar ornate-panel">
        <template v-if="previewCharacter">
          <button v-if="!quickDraft" type="button" class="preview-portrait" aria-label="查看技能详情" @click="openSkillModal(previewCharacter.id)">
            <img
              :src="portraitSrc(previewCharacter.id)"
              :alt="previewCharacter.name"
              @error="onPortraitError(previewCharacter.id)"
            />
          </button>
          <div class="preview-info">
            <div class="preview-head">
              <span class="preview-name">{{ previewCharacter.name }}</span>
              <span class="preview-tag">{{ previewCharacter.faction }}命格<span v-if="previewCharacter.title && previewCharacter.title !== previewCharacter.faction"> · {{ previewCharacter.title }}</span></span>
              <button type="button" class="preview-detail" @click="openSkillModal(previewCharacter.id)">技能详情</button>
            </div>
            <p class="preview-desc">{{ previewSkillLine || '点击「技能详情」查看完整技能描述。' }}</p>
          </div>
        </template>
        <div v-else class="preview-empty">点选英雄卡查看技能，确认后锁定。</div>

        <button
          class="lobby-gilded preview-confirm"
          data-testid="confirm-role-button"
          :disabled="!canConfirmPreview || (quickDraft && !canQuickStart)"
          @click="confirmPreview"
        >
          <img src="/assets/ui/star-emblem.svg" alt="" />
          {{ quickDraft ? (quickStarting ? '正在分配…' : '选定角色') : previewLockedByMe ? '已锁定' : previewCharacter && isRoleTakenByOther(previewCharacter.id) ? '已被选择' : '确认选择' }}
          <i aria-hidden="true"></i>
        </button>
      </footer>

      <div v-if="displayError" class="draft-error" role="alert">{{ displayError }}</div>
    </main>

    <ConfirmRoomDissolve v-if="confirmingDissolve && isHost" @cancel="confirmingDissolve = false" @confirm="dissolveRoom" />
    <SkillDetailModal
      :character="skillModalCharacter"
      :visible="!!skillModalCharacter"
      @close="closeSkillModal"
    />
  </div>
</template>

<style scoped src="../styles/room-table.css"></style>
