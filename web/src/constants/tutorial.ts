import { ref } from 'vue'

// Carry the destination across the board → lobby component change.
export const tutorialDestination = ref<'lobby' | 'quick' | ''>('')
const completionKey = 'starcup.tutorial.v2.completed'
export function hasFinishedTutorial() {
  try { return localStorage.getItem(completionKey) === 'done' } catch { return false }
}
export function finishTutorial() {
  try { localStorage.setItem(completionKey, 'done') } catch { /* Storage is optional. */ }
}

export function tutorialRoomURL(room: string, name = '', lesson = '') {
  const url = new URL(window.location.href)
  if (!room && !url.searchParams.has('lesson')) return
  for (const [key, value] of Object.entries({ room, name, lesson })) {
    if (value) url.searchParams.set(key, value)
    else url.searchParams.delete(key)
  }
  window.history.replaceState(window.history.state, '', url)
}
