import { storeToRefs } from 'pinia'
import { computed } from 'vue'
import { ROLE_NAME_MAP } from '../constants/roleNameMap'
import { useInterruptStore } from '../stores/interrupt.store'
import { useSessionStore } from '../stores/session.store'
import { useSnapshotStore } from '../stores/snapshot.store'
import { skillTargetBounds } from '../constants/skillFlowRules'
import {
  cannotBeActiveAttackTarget,
  hasFieldEffect as hasEffect,
  isSkillTargetSelectionValid,
  legalSkillTargets,
} from '../constants/skillTargetRules'
import type { AvailableSkill, Card, CharacterView, SkillView } from '../types/game'

const BASIC_EFFECT_BY_MAGIC_CARD_NAME: Record<string, string> = {
  '中毒': 'Poison',
  '虚弱': 'Weak',
  '圣盾': 'Shield'
}
const ELF_BLESSING_EFFECT = 'ElfBlessing'

export function canPlayAsActiveMagic(card: Card | undefined): boolean {
  return card?.type === 'Magic' && card.name !== '圣光'
}

export function useBattleInteractionState() {
  const sessionStore = useSessionStore()
  const snapshotStore = useSnapshotStore()
  const interruptStore = useInterruptStore()

  const { myPlayerId, myCamp, myCharRole } = storeToRefs(sessionStore)
  const { currentPlayer, turnStage, players, characters, availableSkills } = storeToRefs(snapshotStore)
  const {
    presentedPrompt: currentPrompt,
    actionMode,
    selectedHandIndexForAction,
    selectedSkill,
    skillTargetIds,
  } = storeToRefs(interruptStore)

  const myPlayer = computed(() => players.value[myPlayerId.value] || null)
  const myHand = computed(() => myPlayer.value?.hand || [])
  const myBlessings = computed(() => {
    const fieldBlessings = (myPlayer.value?.field || [])
      .filter((fieldCard) => fieldCard?.mode === 'Cover' && fieldCard.effect === ELF_BLESSING_EFFECT && !!fieldCard.card)
      .map((fieldCard) => fieldCard.card)
    return fieldBlessings
  })
  const myExclusiveCards = computed(() => myPlayer.value?.exclusive_cards || [])
  const myPlayableCards = computed(() => {
    const all = [
      ...myHand.value.map((card, index) => ({
        card,
        index,
        source: 'hand' as const
      })),
      ...myBlessings.value.map((card, index) => ({
        card,
        index: myHand.value.length + index,
        source: 'blessing' as const
      }))
    ]
    return all
  })
  const extraActionElementConstraint = computed<string[] | null>(() => {
    const extraAction = myPlayer.value?.current_extra_action
    const extraElements = myPlayer.value?.current_extra_element
    if (extraAction === 'Attack' && extraElements && extraElements.length > 0) {
      return extraElements.map(e => e.toLowerCase())
    }
    return null
  })
  const isMyTurn = computed(() => currentPlayer.value === myPlayerId.value)
  const isPromptForMe = computed(() => currentPrompt.value?.player_id === myPlayerId.value)

  function getRoleDisplayName(roleId?: string): string {
    if (!roleId) return '未知角色'
    return characters.value[roleId]?.name || ROLE_NAME_MAP[roleId] || '未知角色'
  }

  function getCharacter(roleId: string): CharacterView | null {
    return characters.value[roleId] ?? null
  }

  function cardMatchesExclusive(
    card: {
      exclusive_char1?: string
      exclusive_char2?: string
      exclusive_skill1?: string
      exclusive_skill2?: string
    },
    roleId: string,
    skillTitle: string,
    roleName?: string
  ): boolean {
    if (!card || !roleId || !skillTitle) return false
    const normalize = (text?: string): string => String(text || '').trim()
    const roleCandidates = new Set<string>()
    const pushCandidate = (value?: string) => {
      const raw = normalize(value)
      if (!raw) return
      roleCandidates.add(raw)
      roleCandidates.add(raw.toLowerCase())
      // 兼容：如果传入的是中文名，补充对应角色 ID；如果传入的是角色 ID，补充中文名。
      for (const [id, name] of Object.entries(ROLE_NAME_MAP)) {
        if (raw === id || raw === id.toLowerCase()) {
          roleCandidates.add(name)
          break
        }
        if (raw === name) {
          roleCandidates.add(id)
          roleCandidates.add(id.toLowerCase())
          break
        }
      }
    }
    pushCandidate(roleId)
    pushCandidate(roleName)

    const cardChar1 = normalize(card.exclusive_char1)
    const cardChar2 = normalize(card.exclusive_char2)
    const skill1 = normalize(card.exclusive_skill1)
    const skill2 = normalize(card.exclusive_skill2)
    const expectedSkill = normalize(skillTitle)
    return (
      (roleCandidates.has(cardChar1) && skill1 === expectedSkill) ||
      (roleCandidates.has(cardChar1.toLowerCase()) && skill1 === expectedSkill) ||
      (roleCandidates.has(cardChar2) && skill2 === expectedSkill) ||
      (roleCandidates.has(cardChar2.toLowerCase()) && skill2 === expectedSkill)
    )
  }

  const selectedActionCard = computed(() => {
    if (selectedHandIndexForAction.value === null) return null
    return myPlayableCards.value.find((item) => item.index === selectedHandIndexForAction.value)?.card || null
  })

  const selectedActionIsMagicBullet = computed(() =>
    actionMode.value === 'magic' &&
    selectedActionCard.value?.type === 'Magic' &&
    selectedActionCard.value?.name === '魔弹'
  )

  function selectedMagicBasicEffect(): string {
    if (actionMode.value !== 'magic' || selectedHandIndexForAction.value === null) return ''
    const item = myPlayableCards.value.find((it) => it.index === selectedHandIndexForAction.value)
    if (!item || item.card.type !== 'Magic') return ''
    return BASIC_EFFECT_BY_MAGIC_CARD_NAME[item.card.name] || ''
  }

  const redPlayers = computed(() =>
    Object.values(players.value).filter((player) => player.camp === 'Red')
  )
  const bluePlayers = computed(() =>
    Object.values(players.value).filter((player) => player.camp === 'Blue')
  )
  const opponentPlayers = computed(() =>
    myCamp.value === 'Red' ? bluePlayers.value : redPlayers.value
  )

  const targetablePlayers = computed(() => {
    if (actionMode.value === 'attack') {
      return opponentPlayers.value.filter((player) => !cannotBeActiveAttackTarget(player))
    }
    if (actionMode.value === 'magic') {
      if (selectedActionIsMagicBullet.value) return []
      const allPlayers = Object.values(players.value)
      const basicEffect = selectedMagicBasicEffect()
      if (!basicEffect) return allPlayers
      return allPlayers.filter((player) => !hasEffect(player, basicEffect))
    }
    return []
  })

  const targetablePlayersForSkill = computed(() =>
    legalSkillTargets(selectedSkill.value, Object.values(players.value), {
      me: myPlayerId.value,
      camp: myCamp.value,
    })
  )

  const canTargetOpponent = computed(() =>
    actionMode.value !== 'none' &&
    selectedHandIndexForAction.value !== null &&
    !(actionMode.value === 'magic' && selectedActionIsMagicBullet.value)
  )

  function catalogActionSkills(): AvailableSkill[] {
    const roleLookup = myCharRole.value || myPlayer.value?.role || ''
    const char = getCharacter(roleLookup)
    if (!char?.skills?.length) return []
    const actionSkills = char.skills.filter((skill: { type?: number }) => (skill.type ?? 2) === 2)
    const catalogAvailableSkills = actionSkills
      .map((skill: SkillView) => {
        const targetType = skill.target_type ?? 0
        const minTargets = skill.min_targets ?? 0
        const maxTargets = skill.max_targets ?? 0
        return {
          id: skill.id,
          title: skill.title,
          description: skill.description,
          min_targets: minTargets || (targetType >= 2 ? 1 : 0),
          max_targets: maxTargets || (targetType >= 2 ? 1 : 1),
          target_type: targetType,
          cost_gem: skill.cost_gem ?? 0,
          cost_crystal: skill.cost_crystal ?? 0,
          cost_discards: skill.cost_discards ?? 0,
          discard_element: skill.discard_element,
          require_exclusive: skill.require_exclusive,
        }
      })
    return catalogAvailableSkills
  }

  const effectiveAvailableSkills = computed((): AvailableSkill[] => {
    if (isMyTurn.value && turnStage.value === 'ActionExecution') {
      const serverSkillByID = new Map(availableSkills.value.map(skill => [skill.id, skill]))
      const merged = catalogActionSkills().map(skill => serverSkillByID.get(skill.id) || (sessionStore.matchId ? { ...skill, disabled: true, disabled_reason: '当前阶段或角色条件不允许发动' } : skill))
      const seen = new Set(merged.map(skill => skill.id))
      for (const skill of availableSkills.value) {
        if (!seen.has(skill.id)) {
          merged.push(skill)
        }
      }
      return merged
    }
    if (turnStage.value === 'ActionExecution') {
      return availableSkills.value
    }
    if (availableSkills.value.length > 0) return availableSkills.value
    return catalogActionSkills()
  })

  const canConfirmSkill = computed(() => {
    const skill = selectedSkill.value
    if (!skill) return false
    if (sessionStore.matchId && !availableSkills.value.some(item => item.id === skill.id && !item.disabled)) return false
    if (skill.target_type === 0) return true
    const candidateIds = new Set(targetablePlayersForSkill.value.map((player) => player.id))
    return isSkillTargetSelectionValid(skillTargetIds.value, skillTargetBounds(skill), candidateIds)
  })

  return {
    myPlayer,
    myHand,
    myBlessings,
    myExclusiveCards,
    myPlayableCards,
    extraActionElementConstraint,
    isMyTurn,
    isPromptForMe,
    selectedActionCard,
    selectedActionIsMagicBullet,
    targetablePlayers,
    targetablePlayersForSkill,
    canTargetOpponent,
    effectiveAvailableSkills,
    canConfirmSkill,
    getCharacter,
    getRoleDisplayName,
    cardMatchesExclusive,
  }
}
