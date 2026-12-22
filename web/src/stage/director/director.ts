import { STATUS_MARKS, TOKEN_MARKS, COVER_MARKS } from '../../constants/battleMarks'
import { FORM_DISPLAY } from '../../constants/forms'
import { SKILL_ANIMATION_MAP } from '../../constants/skillAnimationMap'
import type { TabletopPublicCard } from '../../constants/tabletopPublicCards'
import { hasPublicVisibility } from '../../network/actionTransitionSteps'
import type { TimelineEvent } from '../../network/protocol'
import type { AtomicStep, TabletopAction } from '../../stores/stageQueue.store'
import { cardFace } from '../fx/cards'
import type { StoneKind } from '../scene/stones'
import type { CardInfo, CastCue } from './performer'
import { applyDelta, campOf, rival, sealElement, stacks, type CampId, type SeatState, type TableState } from './table'
import type { Side } from '../scene/layout'

export type Item =
  | { kind: 'step'; step: AtomicStep }
  | { kind: 'event'; id: number; event?: TimelineEvent }

/** 导演要求舞台会做的事。Performer 实现它；测试里换成只记账的替身。 */
export interface Stagehand {
  /** 牌已经亮出来，但还在等出牌的人选方向或目标：牌悬在他手边。下一次出牌直接用它。 */
  present(o: { by: string; card: CardInfo }): Promise<void>
  strike(o: { from: string; to: string; card?: CardInfo; element?: string; kind: 'attack' | 'counter' }): Promise<void>
  hold(): void
  hit(o: { power: () => number; forced?: boolean }): Promise<void>
  miss(): Promise<void>
  ward(o: { by: string; kind: 'light' | 'shield'; card?: CardInfo }): Promise<void>
  missile(o: { from: string; to: string; power: number; card?: CardInfo }): Promise<void>
  missileHit(o: { to: string; power: number }): Promise<void>
  missileEnd(): Promise<void>
  spell(o: { from: string; targets: string[]; card: CardInfo }): Promise<void>
  bestow(o: { from: string; to: string; card: CardInfo; effect: string }): Promise<void>
  damage(o: { to: string; amount: number; healed?: number; red?: number }): Promise<void>
  draw(o: { to: string; count: number; from?: string }): Promise<void>
  reveal(o: { by: string; cards: CardInfo[]; burn?: boolean }): Promise<void>
  discard(o: { by: string; count: number; overflow?: boolean }): Promise<void>
  cast(o: CastCue): Promise<void>
  empower(o: { actor: string; name: string; skillId?: string; element?: string }): Promise<void>
  heal(o: { from?: string; to: string; count: number }): Promise<void>
  morale(o: { side: Side; from: number; to: number; victim?: string }): Promise<void>
  stones(o: { side: Side; player?: string; kind: StoneKind; count: number; toCamp: boolean }): Promise<void>
  energy(o: { player: string; kind: StoneKind; change: number }): Promise<void>
  forge(o: { side: Side; index: number; used: StoneKind[]; maker?: string }): Promise<void>
  trigger(o: { player: string; effect: string }): Promise<void>
  form(o: { player: string; role: string; form: string; color: string }): Promise<void>
  mark(o: { player: string; label: string; change: number }): Promise<void>
  note(o: { player: string; text: string }): Promise<void>
  turn(o: { player: string; mine: boolean; extra?: boolean }): Promise<void>
  deal(o: { hands: { playerId: string; count: number }[] }): Promise<void>
  finale(o: { winner: Side; reason: 'cups' | 'morale' }): Promise<void>
  rest(seconds?: number): Promise<void>
  /** 不演，直接让台上的物件与局面一致。 */
  sync(table: TableState): void
  readonly busy: boolean
}

export interface DirectorHooks {
  me: () => string
  /** 我方在左；旁观时以蓝方为左。 */
  sideOf: (camp: CampId) => Side
  /** 一次攻击停在目标面前，且还没有分晓。 */
  onStand?: (link: string) => void
  onFinish?: (winner: CampId) => void
}

const cardInfo = (card?: { name?: string; element?: string }, element?: string): CardInfo | undefined =>
  (card?.name ? { name: card.name, element: element ?? card.element, face: cardFace(card) } : undefined)

const WINDOW = /^nw-t(\d+)-(.+)$/
const ACTION = /^nw-t\d+-(.+?)-a\d+/

/** 事件本身不写行动者时，从行动编号里取。 */
export function actorOf(event: TimelineEvent): string {
  return event.actor_user_id || ACTION.exec(event.action_id ?? '')?.[1] || ''
}

/**
 * 把桥接层的步骤和服务器事件编成一场戏。
 * 步骤说明「谁对谁做了什么」，事件里的差值说明「数值变成多少」；
 * 台面状态只在演到那一步时才改，因此不会提前泄底，也不会和服务器对不上。
 */
export class Director {
  readonly table: TableState
  private hand: Stagehand
  private hooks: DirectorHooks
  /** 停着没分胜负的那次攻击或魔弹。 */
  standing = ''
  private current: { link: string; from: string; to: string; base: number } | null = null
  private missilePower = 0
  private victim = ''
  private lastHit = ''
  private empowered = new Set<string>()
  private casts = new Map<string, CastCue>()
  private triggered = new Set<string>()
  /** 已经由某个动作演过的亮牌事件。 */
  private staged = new Set<number>()
  private window = ''
  /** 牌已经离手、但出牌的动作还没演到：先记账，等那一拍再减，免得数字抢跑。 */
  private owed = new Map<string, number>()
  /** 已经算清、还没砸下来的伤害。heal 是金羽飞出去之后该剩下的片数。 */
  private incoming = new Map<string, { healed: number; red: number; heal?: number }>()
  private healDrop = new Map<string, number>()

  constructor(table: TableState, hand: Stagehand, hooks: DirectorHooks) {
    this.table = table
    this.hand = hand
    this.hooks = hooks
  }

  private seat(id?: string): SeatState | undefined {
    return id ? this.table.seats[id] : undefined
  }

  /** 牌真正落进或离开某人手里时调用，界面数字与画面同时变。 */
  land(id: string, change: number) {
    const seat = this.seat(id)
    if (!seat) return
    seat.hand = Math.max(0, seat.hand + change)
    const due = this.owed.get(id)
    if (due !== undefined && seat.hand <= due) this.owed.delete(id)
  }

  /** 队列演空时调用：记账没有等到对应的动作，就直接落账。 */
  drained() {
    if (!this.owed.size) return
    for (const [id, due] of this.owed) { const seat = this.seat(id); if (seat) seat.hand = due }
    this.owed.clear()
    this.hand.sync(this.table)
  }

  async play(item: Item, ahead: readonly Item[]): Promise<void> {
    if (item.kind === 'event') { if (item.event) await this.event(item.event, ahead); return }
    await this.step(item.step, ahead)
  }

  // ── 步骤 ───────────────────────────────

  private async step(step: AtomicStep, ahead: readonly Item[]) {
    const cards = step.type === 'skill-bubble' ? step.publicCards : step.type === 'tabletop-play' ? step.action.publicCards : undefined
    for (const c of cards ?? []) this.staged.add(Number(c.key.split(':')[0]))
    switch (step.type) {
      case 'tabletop-play': await this.action(step.action, ahead); break
      case 'link-end': if (step.verdictPlay) await this.verdict(step.verdictPlay, ahead); break
      case 'skill-bubble': {
        const spec = SKILL_ANIMATION_MAP[step.skillId ?? '']
        const targets = spec?.castAnchor === 'caster' ? [] : step.targetIds ?? []
        const cue: CastCue = {
          actor: step.playerId, targets, name: step.skillName, skillId: step.skillId, element: step.element ?? spec?.element, motion: spec?.motion,
          opening: step.gameInitial ? 'trigger' : step.opening ?? 'trigger', cards: shown(step.publicCards),
        }
        if (step.causeId) this.casts.set(step.causeId, cue)
        await this.hand.cast(cue)
        break
      }
      case 'narration-row': {
        const skill = step.skill
        if (!skill || !SKILL_ANIMATION_MAP[skill.skillId]?.attackModifier) break
        // 同一次攻击里同一个加伤技可能分两段生效，只亮一次。
        const key = `${this.current?.link ?? ''}|${skill.skillId}`
        if (this.empowered.has(key)) break
        this.empowered.add(key)
        await this.hand.empower({ actor: skill.actorId, name: skill.skillName, skillId: skill.skillId, element: skill.element })
        break
      }
      // 资源增减由星石、金羽本身表现；这里只留「额外行动」「跳过行动」这类看不见的变化。
      case 'value-chip': if (step.text.includes('行动')) await this.hand.note({ player: step.playerId, text: step.text }); break
      case 'mark-previous': case 'clear-stage':
        this.drained()
        this.casts.clear()
        this.empowered.clear()
        this.current = null
        this.standing = ''
        break
      // 其余步骤描述的都是数值、标记与连线，由紧随其后的事件差值驱动，避免同一件事演两遍。
      default: break
    }
  }

  private async action(action: TabletopAction, ahead: readonly Item[]) {
    const card = action.publicCards?.[0]
    switch (action.kind) {
      case 'attack': case 'counter': {
        const link = action.responseLink ?? ''
        this.current = { link, from: action.fromPlayerId, to: action.toPlayerId, base: card?.effectiveDamage ?? card?.card.damage ?? 2 }
        this.standing = ''
        await this.hand.strike({
          from: action.fromPlayerId, to: action.toPlayerId, kind: action.kind, element: card?.effectiveElement ?? action.element,
          card: cardInfo(card?.card ?? { name: action.label, element: action.element }, card?.effectiveElement),
        })
        this.stand(link, ahead)
        break
      }
      case 'missile': {
        this.missilePower = action.continuationLink ? this.missilePower + 1 : 2
        this.current = { link: action.responseLink ?? '', from: action.fromPlayerId, to: action.toPlayerId, base: this.missilePower }
        this.standing = ''
        await this.hand.missile({ from: action.fromPlayerId, to: action.toPlayerId, power: this.missilePower, card: { name: card?.card.name ?? '魔弹', element: card?.card.element, face: card ? cardFace(card.card) : 'missile' } })
        this.stand(action.responseLink ?? '', ahead)
        break
      }
      case 'light': case 'shield':
        this.standing = ''
        await this.hand.ward({ by: action.fromPlayerId, kind: action.kind, card: cardInfo(card?.card ?? { name: action.label, element: 'Light' }) })
        break
      case 'magic':
        await this.hand.spell({ from: action.fromPlayerId, targets: action.targetIds ?? [action.toPlayerId], card: cardInfo(card?.card ?? { name: action.label, element: action.element })! })
        break
      case 'status':
        if (action.placedStatus) await this.hand.bestow({
          from: action.fromPlayerId, to: action.toPlayerId, effect: action.placedStatus,
          card: cardInfo(card?.card ?? { name: action.label, element: action.element })!,
        })
        break
      case 'skill': {
        const known = action.causeId ? this.casts.get(action.causeId) : undefined
        if (action.skillStage === 'cards') { const cards = shown(action.publicCards); if (cards.length) await this.hand.reveal({ by: action.fromPlayerId, cards }) }
        else if (action.targetIds?.length) await this.hand.cast({
          actor: action.fromPlayerId, targets: action.targetIds, name: '', skillId: action.skillId, element: action.element,
          motion: SKILL_ANIMATION_MAP[action.skillId ?? '']?.motion, opening: known ? 'trigger' : 'active', cards: shown(action.publicCards),
        })
        break
      }
      case 'resource': await this.resource(action, ahead); break
      default: break
    }
  }

  private async resource(action: TabletopAction, ahead: readonly Item[]) {
    if (action.openingDeal) { await this.hand.deal({ hands: action.openingDeal }); return }
    const discards = action.publicCards?.filter(c => c.reason === 'discard') ?? []
    if (discards.length) {
      const source = ahead.find(i => i.kind === 'event')
      const overflow = source?.kind === 'event' && source.event?.subflow === 'DiscardSelection'
      const open = discards.filter(c => !c.hidden)
      if (open.length && !overflow) await this.hand.reveal({ by: action.fromPlayerId, cards: open.map(c => cardInfo(c.card)!) })
      else await this.hand.discard({ by: action.fromPlayerId, count: discards.length, overflow })
    }
    // 摸牌与盖牌的牌背由事件驱动，这里不重复。
  }

  private stand(link: string, ahead: readonly Item[]) {
    const settled = ahead.some(i => i.kind === 'step' && (i.step.type === 'link-end' && !!i.step.verdictPlay
      || i.step.type === 'tabletop-play' && ['counter', 'light', 'shield', 'missile'].includes(i.step.action.kind)))
    if (settled) return
    this.standing = link
    this.hand.hold()
    this.hooks.onStand?.(link)
  }

  private async verdict(play: TabletopAction, ahead: readonly Item[]) {
    const verdict = play.verdict
    this.standing = ''
    if (verdict?.outcome === 'magic') {
      if (verdict.title.includes('承受')) { this.lastHit = play.toPlayerId; await this.hand.missileHit({ to: play.toPlayerId, power: this.missilePower }) }
      else await this.hand.missileEnd()
      this.missilePower = 0
      return
    }
    if (verdict?.outcome === 'miss' || play.kind === 'miss') { await this.hand.miss(); return }
    this.lastHit = play.toPlayerId
    const defender = play.toPlayerId
    // 伤害数往往晚几毫秒到，等到真正击中的那一刻再看。
    const power = () => {
      for (const i of ahead) if (i.kind === 'event' && i.event?.settlement?.kind === 'damage' && i.event.settlement.target_id === defender) return Math.max(0.5, (i.event.settlement.damage_before_heal ?? 2) / 2)
      return 1
    }
    await this.hand.hit({ power, forced: verdict?.detail.includes('强制命中') })
  }

  // ── 事件 ───────────────────────────────

  private async event(event: TimelineEvent, ahead: readonly Item[]) {
    await this.turn(event)
    if (event.hidden && event.gameplay_type !== 'card_revealed') return
    const settlement = event.settlement
    if (settlement?.kind === 'damage' && settlement.status !== 'pending') await this.damage(settlement)
    if (event.gameplay_type === 'draw_cards') await this.drew(event)
    if (event.gameplay_type === 'card_revealed') await this.revealed(event, ahead)
    if (event.narrative_kind === 'morale_loss') this.victim = event.actor_user_id ?? ''
    if (event.narrative_kind === 'field_effect_triggered' && event.effect_type) await this.trigger(event)
    if (event.deltas?.length && hasPublicVisibility(event)) await this.settle(event, ahead)
    if (event.game_result?.winner) {
      const winner = campOf(event.game_result.winner)
      this.hooks.onFinish?.(winner)
      await this.hand.finale({ winner: this.hooks.sideOf(winner), reason: event.game_result.reason === 'cups' ? 'cups' : 'morale' })
    }
  }

  /** 回合窗口换人就是轮到下一名角色；同一人连着两个窗口是额外回合。 */
  private async turn(event: TimelineEvent) {
    const id = event.narrative_window_id || event.chain_id
    const match = WINDOW.exec(id ?? '')
    if (!match || id === this.window) return
    const player = match[2]!
    const extra = !!this.window && this.table.turnPlayer === player
    this.window = id
    this.healDrop.clear()
    if (!this.seat(player)) return
    this.table.turnPlayer = player
    this.table.turn = Number(match[1])
    this.standing = ''
    this.current = null
    await this.hand.turn({ player, mine: player === this.hooks.me(), extra })
  }

  private async damage(s: NonNullable<TimelineEvent['settlement']>) {
    const seat = this.seat(s.target_id)
    if (!seat) return
    const total = s.damage_before_heal ?? s.final_damage ?? 0, healed = Math.min(s.heal_used ?? 0, total)
    const bonus = this.current && this.lastHit === s.target_id && s.damage_type === 'Attack' ? Math.max(0, total - this.current.base) : 0
    const final = s.final_damage ?? total - healed
    // 治疗的差值有时先于结算到达：那时已经扣过，这里只补演金羽，不再扣第二遍。
    this.incoming.set(seat.id, { healed, red: Math.min(bonus, final), heal: healed ? this.healDrop.get(seat.id) : undefined })
    this.healDrop.delete(seat.id)
    // 金羽全接住时不会再摸牌，当场就演；否则等服务器真的发牌那一刻，牌才砸下来。
    if (final <= 0 && healed > 0) await this.impact(seat, 0)
  }

  private async impact(seat: SeatState, amount: number) {
    const due = this.incoming.get(seat.id) ?? { healed: 0, red: 0 }
    await this.hand.damage({ to: seat.id, amount, healed: due.healed, red: Math.min(due.red, amount) })
    this.incoming.delete(seat.id)
    seat.heal = due.heal ?? Math.max(0, seat.heal - due.healed)
  }

  private async drew(event: TimelineEvent) {
    // 开局发牌单独成一段。
    if (event.reason === 'initial_deal') return
    const seat = this.seat(event.actor_user_id || event.target_user_ids?.[0]), count = event.draw_count ?? 0
    if (!seat || count <= 0) return
    if (event.reason === 'damage_draw') await this.impact(seat, count)
    else await this.hand.draw({ to: seat.id, count })
  }

  /** 牌亮出来了，却还没有对应的出牌动作（例如魔弹正在选方向）：先悬在手边。 */
  private async revealed(event: TimelineEvent, ahead: readonly Item[]) {
    const by = event.actor_user_id, card = event.cards?.[0]
    if (event.hidden || !by || !card || !this.seat(by) || !PLAYED.has(event.action_type ?? '') || this.staged.has(event.event_id) || staged(ahead, by)) return
    await this.hand.present({ by, card: cardInfo(card)! })
  }

  private async trigger(event: TimelineEvent) {
    const player = event.target_user_ids?.[0] || event.actor_user_id
    const effect = event.effect_type!
    const key = `${event.event_id}`
    if (!player || !this.seat(player) || !STATUS_MARKS[effect] || this.triggered.has(key)) return
    this.triggered.add(key)
    await this.hand.trigger({ player, effect })
  }

  /** 把一条事件的差值演出来，再落到台面上。 */
  private async settle(event: TimelineEvent, ahead: readonly Item[]) {
    const { table } = this, deltas = event.deltas ?? []
    const before = (type: string, camp: CampId) => (type === 'gem' ? table.camps[camp].gem : table.camps[camp].crystal)
    const change = (type: string, camp: CampId) => {
      const d = deltas.find(x => x.type === `team_${type}` && campOf(x.camp) === camp)
      return d ? (d.after ?? 0) - before(type, camp) : 0
    }
    for (const camp of ['Red', 'Blue'] as const) {
      const side = this.hooks.sideOf(camp)
      const gem = change('gem', camp), crystal = change('crystal', camp)
      const cup = deltas.find(d => d.type === 'team_cup' && campOf(d.camp) === camp)
      if (cup && (cup.after ?? 0) > table.camps[camp].cups) {
        const maker = actorOf(event), index = table.camps[camp].cups
        const used: StoneKind[] = [...Array<StoneKind>(Math.max(0, -gem)).fill('gem'), ...Array<StoneKind>(Math.max(0, -crystal)).fill('crystal')]
        table.camps[camp].makers[index] = maker || undefined
        await this.hand.forge({ side, index, used, maker })
        continue
      }
      for (const [kind, n] of [['gem', gem], ['crystal', crystal]] as const) {
        if (n > 0) await this.hand.stones({ side, kind, count: n, toCamp: true, player: this.lastHit && this.seat(this.lastHit)?.camp === rival(camp) ? this.lastHit : actorOf(event) })
        else if (n < 0) {
          const taker = deltas.find(d => d.type === `player_${kind}` && (d.value ?? 0) > 0)?.target_user_id ?? actorOf(event)
          await this.hand.stones({ side, kind, count: -n, toCamp: false, player: taker })
        }
      }
    }
    for (const d of deltas) {
      const seat = this.seat(d.target_user_id)
      if (seat && d.type === 'hand_count') {
        this.owed.delete(seat.id)
        if ((d.after ?? 0) < seat.hand && staged(ahead, seat.id)) { this.owed.set(seat.id, d.after ?? 0); continue }
      }
      if (d.type === 'morale') {
        const camp = campOf(d.camp), from = table.camps[camp].morale, to = d.after ?? 0
        const victim = this.victim && this.seat(this.victim)?.camp === camp ? this.victim : undefined
        applyDelta(table, d)
        if (from !== to) await this.hand.morale({ side: this.hooks.sideOf(camp), from, to, victim })
        this.victim = ''
        continue
      }
      if (seat && d.type === 'heal') {
        const gained = (d.after ?? 0) - seat.heal, due = this.incoming.get(seat.id)
        if (due?.healed && gained < 0) { due.heal = d.after ?? 0; continue }
        if (gained < 0) {
          this.healDrop.set(seat.id, d.after ?? 0)
          // 结算就排在后面：先不动金羽，留给它们去接牌。
          if (ahead.some(i => i.kind === 'event' && i.event?.settlement?.kind === 'damage' && i.event.settlement.target_id === seat.id && !!i.event.settlement.heal_used)) continue
        }
        if (gained > 0) await this.hand.heal({ from: event.cause?.owner_id || actorOf(event), to: seat.id, count: gained })
      }
      if (seat && (d.type === 'player_gem' || d.type === 'player_crystal')) {
        const kind: StoneKind = d.type === 'player_gem' ? 'gem' : 'crystal'
        const paid = deltas.some(x => x.type === `team_${kind}` && (x.value ?? 0) < 0)
        const n = (d.after ?? 0) - (kind === 'gem' ? seat.gem : seat.crystal)
        if (n && !(n > 0 && paid)) await this.hand.energy({ player: seat.id, kind, change: n })
      }
      if (seat && d.type === 'form') {
        const next = d.after_text ?? ''
        if (next !== seat.form) { applyDelta(table, d); await this.hand.form({ player: seat.id, role: seat.role, form: next, color: FORM_DISPLAY[next || (d.before_text ?? '')]?.accent ?? '#dfe8ff' }) }
        continue
      }
      if (seat && d.type === 'token' && d.field) {
        const key = d.field.slice(d.field.indexOf(':') + 1), label = TOKEN_MARKS[key]?.label
        const old = seat.tokens[key] ?? 0
        applyDelta(table, d)
        const n = (seat.tokens[key] ?? 0) - old
        if (label && n) await this.hand.mark({ player: seat.id, label, change: n })
        continue
      }
      if (seat && (d.type === 'field_card_added' || d.type === 'field_card_removed') && d.field_card?.mode === 'Cover') {
        const label = COVER_MARKS[d.field_card.effect]?.label
        applyDelta(table, d)
        if (label) await this.hand.mark({ player: seat.id, label, change: d.type === 'field_card_added' ? 1 : -1 })
        continue
      }
      applyDelta(table, d)
    }
    this.hand.sync(table)
  }

  /** 从头对齐到一份新的局面，丢掉所有进行中的上下文。 */
  adopt(next: TableState) {
    Object.assign(this.table, next)
    this.incoming.clear()
    this.owed.clear()
    this.hand.sync(this.table)
  }

  reset() {
    this.standing = ''
    this.current = null
    this.missilePower = 0
    this.victim = this.lastHit = this.window = ''
    this.empowered.clear()
    this.casts.clear()
    this.triggered.clear()
    this.staged.clear()
    this.incoming.clear()
    this.owed.clear()
  }

  /** 场上某种效果的层数，供舞台与界面共用。 */
  count(player: string, effect: string) {
    const seat = this.seat(player)
    return seat ? stacks(seat, effect) : 0
  }
}

const PLAYED = new Set(['attack', 'magic', 'counter', 'missile', 'defend'])

/** 队列里是否已经排着这个人出牌、弃牌或亮牌的动作。 */
function staged(ahead: readonly Item[], by: string): boolean {
  return ahead.some(item => {
    if (item.kind !== 'step') return false
    const { step } = item
    if (step.type === 'skill-bubble') return step.playerId === by && shown(step.publicCards).length > 0
    if (step.type !== 'tabletop-play') return false
    const { action } = step
    return action.fromPlayerId === by && (!!action.publicCards?.length || ['attack', 'counter', 'missile', 'light', 'magic', 'status'].includes(action.kind))
  })
}

/** 只展示打出、展示和放置的牌；触发技能的那张刚刚亮过，不再重复。 */
function shown(cards?: TabletopPublicCard[]): CardInfo[] {
  return (cards ?? []).filter(c => !c.hidden && c.reason !== 'trigger' && c.reason !== 'played').flatMap(c => cardInfo(c.card, c.effectiveElement) ?? [])
}

export { sealElement }
