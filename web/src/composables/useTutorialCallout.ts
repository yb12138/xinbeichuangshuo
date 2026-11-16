import { onMounted, onBeforeUnmount, watch, type Ref } from 'vue'
import { stageViewport, toStagePx } from './useStageScale'

/** The board and its teleported decision panels share one scaled coordinate system. */
const landmarks = '.top-hud, .battle-table-seat, .my-status-strip, .hand-fan-slot .game-card, .right-action-dock, .decision-dock, .special-modal-card'
const clamp = (n: number, min: number, max: number) => Math.min(Math.max(n, min), max)

export function useTutorialCallout(sheet: Ref<HTMLElement | null>, selector: Readonly<Ref<string>>) {
  let frame = 0
  let resize: ResizeObserver | undefined
  let changes: MutationObserver | undefined
  let lit: HTMLElement[] = []

  function schedule() {
    if (!frame) frame = requestAnimationFrame(layout)
  }

  function layout() {
    frame = 0
    const note = sheet.value
    const board = note?.parentElement
    if (!note || !board) return
    const scope = board.parentElement ?? board
    const visible = (el: HTMLElement) => el.getBoundingClientRect().width > 0
    const targets = selector.value ? Array.from(scope.querySelectorAll<HTMLElement>(selector.value)).filter(visible) : []
    for (const el of lit) if (!targets.includes(el)) el.removeAttribute('data-coach-light')
    for (const el of targets) if (!el.hasAttribute('data-coach-light')) el.setAttribute('data-coach-light', '')
    lit = targets

    const target = targets[0]
    if (!target) {
      delete note.dataset.side
      return
    }
    const origin = board.getBoundingClientRect()
    const anchor = target.getBoundingClientRect()
    const group = target.closest('.decision-dock, .special-modal-card')
    const bounds = group?.getBoundingClientRect() ?? anchor
    const obstacles = Array.from(scope.querySelectorAll<HTMLElement>(landmarks)).filter(visible).map(el => el.getBoundingClientRect())
    const { width, height } = note.getBoundingClientRect()
    const scale = origin.width / board.offsetWidth
    const gap = 14 * scale
    const cx = anchor.left + anchor.width / 2
    const cy = anchor.top + anchor.height / 2
    // Try the closest space first. Prefer the open table over other cards or controls.
    const candidates = [
      { side: 'left', x: bounds.left - gap - width, y: cy - height / 2 },
      { side: 'right', x: bounds.right + gap, y: cy - height / 2 },
      { side: 'above', x: cx - width / 2, y: bounds.top - gap - height },
      { side: 'below', x: cx - width / 2, y: bounds.bottom + gap },
    ]
    const ranked = candidates.map(pos => {
      const x = clamp(pos.x, origin.left + gap, origin.right - gap - width)
      const y = clamp(pos.y, origin.top + gap, origin.bottom - gap - height)
      const overlap = (r: DOMRect) => Math.max(0, Math.min(x + width, r.right) - Math.max(x, r.left))
        * Math.max(0, Math.min(y + height, r.bottom) - Math.max(y, r.top))
      const cost = overlap(bounds) * 8 + obstacles.reduce((sum, r) => sum + overlap(r), 0)
        + Math.abs(pos.x - x) + Math.abs(pos.y - y)
      return { side: pos.side, x, y, cost }
    }).sort((a, b) => a.cost - b.cost)
    const { side, x, y } = ranked[0]!
    note.style.setProperty('--coach-x', toStagePx(x - origin.left) + 'px')
    note.style.setProperty('--coach-y', toStagePx(y - origin.top) + 'px')
    const lateral = side === 'left' || side === 'right'
    const tip = lateral ? cy - y : cx - x
    note.style.setProperty('--coach-tip', clamp(toStagePx(tip), 15, toStagePx(lateral ? height : width) - 15) + 'px')
    note.dataset.side = side
  }

  watch([selector, stageViewport], schedule, { flush: 'post' })
  onMounted(() => {
    const note = sheet.value
    const board = note?.parentElement
    if (!note || !board) return
    const scope = board.parentElement ?? board
    resize = new ResizeObserver(schedule)
    resize.observe(note)
    resize.observe(board)
    changes = new MutationObserver(schedule)
    // Reposition when a prompt mounts, expands or is dragged, including in the stage portal.
    changes.observe(scope, { subtree: true, childList: true, attributes: true, attributeFilter: ['hidden', 'disabled', 'aria-pressed', 'class'] })
    scope.addEventListener('transitionend', schedule, true)
    scope.addEventListener('scroll', schedule, true)
    scope.addEventListener('pointerup', schedule, true)
    layout()
  })
  onBeforeUnmount(() => {
    resize?.disconnect()
    changes?.disconnect()
    const scope = sheet.value?.parentElement?.parentElement
    scope?.removeEventListener('transitionend', schedule, true)
    scope?.removeEventListener('scroll', schedule, true)
    scope?.removeEventListener('pointerup', schedule, true)
    cancelAnimationFrame(frame)
    lit.forEach(el => el.removeAttribute('data-coach-light'))
  })
}
