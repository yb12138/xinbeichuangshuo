import { useSessionStore } from '../stores/session.store'
import { useSnapshotStore } from '../stores/snapshot.store'
import { ROLE_NAME_MAP } from '../constants/roleNameMap'
import { portraitForm } from '../constants/forms'
import { characterArtSrc } from '../constants/characterArt'

export function useScenePerson() {
  const state = useSnapshotStore()
  const session = useSessionStore()
  return (id: string, forms: Record<string, string>) => {
    const p = state.players[id]
    const role = p?.role || session.roomPlayers.find((seat) => seat.id === id)?.char_role
    return {
      id,
      name: state.characters[role || '']?.name || ROLE_NAME_MAP[role || ''] || p?.name || id,
      portrait: characterArtSrc(role, forms[id]),
      accent: portraitForm(role, forms[id])?.accent,
      camp: p?.camp,
    }
  }
}
