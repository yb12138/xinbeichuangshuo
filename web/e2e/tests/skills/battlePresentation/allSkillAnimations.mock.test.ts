import { readFileSync } from 'node:fs'
import type { Page } from '@playwright/test'
import { tabletopTiming, TABLETOP_MS } from '../../../../src/constants/battlePacing'
import { tabletopTargetMode } from '../../../../src/constants/tabletopTargets'
import { SKILL_ANIMATION_MAP } from '../../../../src/constants/skillAnimationMap'
import { test, expect } from '../../../fixtures/protocolHarness.fixture'
import { characterView, notifyTimelineMessage, playerInfo, playerView, syncState, syncStateMessage } from '../../../scenarios/builders'

type Skill = {
  role_id: string
  role_name: string
  skill_id: string
  name: string
  definition: { target_type: number; max_targets: number }
}
interface Sample { actor: string; activated_by?: string; targets: string[]; lineup: string[]; evidence: string; kind: string }
const docs = new URL('../../../../../docs/', import.meta.url)
const catalogue = JSON.parse(readFileSync(new URL('battle-presentation-coverage.json', docs), 'utf8')) as {
  skills: Skill[]; roles: { role_id: string; role_name: string }[]
}
const samplePath = process.env.STARCUP_SKILL_SAMPLES || new URL('design/battle-presentation/skill-engine-samples.json', docs)
const captured = JSON.parse(readFileSync(samplePath, 'utf8')) as { skills: Record<string, Sample>; other_public_results?: Record<string, Sample> }
const samples = { ...captured.other_public_results, ...captured.skills }
const characters = catalogue.roles.map(r => characterView({ id: r.role_id, name: r.role_name }))
// The corresponding real-engine test asserts the live caps/restrictions for these rules.
const ids = ['p1', 'p2', 'p3', 'p4', 'p5', 'p6']

function visualCase(skill: Skill) {
  const observed = samples[skill.skill_id]
  const sample = observed && ['skill_activated', 'skill_declared'].includes(observed.kind) ? observed : undefined
  const actor = sample?.actor || ids[0]!
  const fixtureRecipient = skill.definition.target_type === 2 ? 'p4' : skill.definition.target_type === 1 ? actor : 'p2'
  const targets = sample?.targets || (skill.definition.max_targets > 0 ? [fixtureRecipient] : [])
  const lineup = sample?.lineup || [...new Set([skill.role_id, 'hero', 'angel', 'archer', 'sealer', 'blade_master', 'sage'])].slice(0, 6)
  const players = ids.map((id, i) => playerInfo({
    id, name: id, char_role: lineup[i], camp: i < 3 ? 'Red' : 'Blue',
  }))
  const state = syncState({
    characters, turn_player_id: actor, players: players.map(p => playerView({
      id: p.id, name: p.name, camp: p.camp, role: p.char_role,
    })),
  })
  return { actor, targets, lineup, state, players, sample }
}

// Capture the actual production component on consecutive repaint frames. Each sample
// enters through the public timeline protocol. Playwright advances browser time so
// slow rasterization on a shared machine cannot skip an entire short impact beat.
function observeFrames(page: Page, skill: Skill, casterRole: string, receiverRole: string | undefined, timeoutMs: number) {
  return page.evaluate(skill => new Promise<{
    readMs: number; impactMs: number; frames: number; progressSpan: number; poses: number; portrait: boolean; label: boolean
    arrivalSeats: string[]; modes: string[]; bothPainted: boolean; pairMounted: boolean; centralStamp: boolean; openingSeal: boolean; onPortrait: boolean; boardStamp: boolean; glyph: string; motion: string; paintedInk: boolean; projected: boolean
  }>(resolve => {
    let frames = 0, minProgress = 1, maxProgress = 0
    let portrait = false, label = false, paintedInk = false, projected = false, onPortrait = false, boardStamp = false, glyph = '', motion = ''
    let bothPainted = false, pairMounted = false, centralStamp = false, openingSeal = false
    const modes = new Set<string>(), arrivals = new Set<string>(), poses = new Set<string>()
    let readStart = -1, readMs = 0, impactStart = -1, impactMs = 0
    const deadline = performance.now() + skill.timeoutMs
    function visible(el: Element) {
      const box = el.getBoundingClientRect()
      return box.width > 1 && box.height > 1 && box.left < innerWidth && box.top < innerHeight &&
        box.right > 0 && box.bottom > 0 && el.checkVisibility({ opacityProperty: true, visibilityProperty: true })
    }
    function sample() {
      const cue = document.querySelector<HTMLElement>(`[data-testid="tabletop-play-fx"][data-skill-id="${skill.skill_id}"]`)
      if (cue) {
        const at = performance.now()
        if (cue.dataset.readable === 'true') {
          if (readStart < 0) readStart = at
          readMs = at - readStart
        }
        if (cue.dataset.hold === 'effect') {
          if (impactStart < 0) impactStart = at
          impactMs = at - impactStart
        }
        if (cue.dataset.targetMode) modes.add(cue.dataset.targetMode)
        const local = cue.dataset.targetMode === 'group' || cue.dataset.targetMode === 'pending'
        const actorSeat = document.querySelector(`[data-player-anchor="${cue.dataset.source}"]`)
        const face = cue.querySelector('[data-duel-card="source"]')
        const target = cue.querySelector('[data-duel-card="target"]')
        const img = (local ? actorSeat : face || cue)?.querySelector<HTMLImageElement>(`img[src$="/${skill.role_id}.webp"]`)
        if (face || target) pairMounted = true
        if (img?.naturalWidth && visible(img)) {
          portrait = true
          const receiver = target?.querySelector<HTMLImageElement>('img')
          if (face && target && receiver?.naturalWidth && visible(receiver) &&
            receiver.currentSrc.endsWith('/' + skill.receiverRole + '.webp')) bothPainted = true
          const b = img.getBoundingClientRect()
          poses.add([b.x, b.y, b.width].map(Math.round).join('/'))
        }
        if (cue.textContent?.includes(skill.name)) label = true
        glyph ||= cue.dataset.glyph || ''
        motion ||= cue.dataset.motion || ''
        if (cue.querySelector('.tabletop-fx__trail, .tabletop-fx__aim')) projected = true
        for (const mark of cue.querySelectorAll<SVGGraphicsElement>('.tabletop-fx__trail, .tabletop-fx__stamp, [data-skill-ink], [data-anchor="caster-opening"] > g')) {
          if (!visible(mark)) continue
          const b = mark.getBoundingClientRect()
          poses.add([b.x, b.y, b.width].map(Math.round).join('/'))
          if (mark.matches('[data-skill-ink]') && mark.querySelector('path')) paintedInk = true
          if (mark.parentElement?.getAttribute('data-anchor') === 'caster-opening' && mark.querySelector('path')) {
            const seat = actorSeat?.getBoundingClientRect(), origin = mark.getScreenCTM()
            if (origin && seat && origin.e >= seat.left && origin.e <= seat.right && origin.f >= seat.top && origin.f <= seat.bottom) {
              openingSeal = true
              paintedInk = true
            }
          }
          if (!mark.matches('.tabletop-fx__stamp')) continue
          const pos = mark.getScreenCTM()
          if (!pos) continue
          if (mark.dataset.anchor === 'portrait') {
            const frame = mark.closest('.tabletop-face')?.getBoundingClientRect()
            if (frame && frame.left < pos.e && pos.e < frame.right && frame.top < pos.f && pos.f < frame.bottom && cue.dataset.source) {
              onPortrait = true
              arrivals.add(cue.dataset.source)
            }
            continue
          }
          if (mark.dataset.anchor === 'duel-target') {
            const r = target?.getBoundingClientRect()
            if (r && pos.e >= r.left && pos.e <= r.right && pos.f >= r.top && pos.f <= r.bottom && cue.dataset.target) {
              centralStamp = true
              arrivals.add(cue.dataset.target)
            }
            continue
          }
          if (mark.dataset.anchor !== 'seat') continue
          boardStamp = true
          for (const seat of document.querySelectorAll<HTMLElement>('[data-player-anchor]')) {
            const s = seat.getBoundingClientRect()
            if (pos.e >= s.left && pos.e <= s.right && pos.f >= s.top && pos.f <= s.bottom) arrivals.add(seat.dataset.playerAnchor!)
          }
        }
        const p = Number(cue.dataset.progress)
        minProgress = Math.min(p, minProgress)
        maxProgress = Math.max(p, maxProgress)
        frames++
      }
      if ((!cue && frames) || performance.now() >= deadline) {
        resolve({ readMs, impactMs, frames, progressSpan: Number((maxProgress-minProgress).toFixed(2)), poses: poses.size,
          portrait, label, arrivalSeats: [...arrivals], modes: [...modes], pairMounted, bothPainted, centralStamp, openingSeal, onPortrait, boardStamp, paintedInk, glyph, motion, projected })
      } else requestAnimationFrame(sample)
    }
    sample()
  }), { skill_id: skill.skill_id, role_id: casterRole, receiverRole, name: skill.name, timeoutMs })
}

// The paired effects can be applied to one player. Keep this oracle independent
// of the presentation table, which also names skills with mandatory group targets.
for (const skillId of ['elementalist_freeze', 'css_blood_rose']) {
  test('paired effects route to the same confirmed recipient · ' + skillId, async ({ page, protocolHarness }) => {
    const skill = catalogue.skills.find(row => row.skill_id === skillId)!
    const { actor, state, players, lineup } = visualCase(skill)
    const target = actor === 'p4' ? 'p2' : 'p4'
    await page.clock.install()
    await protocolHarness.bootGame({
      roomCode: 'SKILLS', myPlayerId: 'p1', myPlayerName: 'p1', players, characters, initialState: state,
    })
    await page.clock.pauseAt(await page.evaluate(() => Date.now() + 1000))
    const profile = SKILL_ANIMATION_MAP[skillId]!
    const duration = tabletopTiming({kind:'skill', effects:profile.effects}, TABLETOP_MS.active).durationMs + 650
    const observation = observeFrames(page, skill, lineup[ids.indexOf(actor)]!, lineup[ids.indexOf(target)], duration)
    await protocolHarness.pushServerMessage(notifyTimelineMessage({
      room_id: 'SKILLS', seq_start: 1, seq_end: 1, action_flows: [{
        flow_id: 'paired', action_id: 'paired', action_type: 'skill', actors: [], actor_user_id: actor,
        nodes: [{ id: 'opening', kind: 'skill', order: 1, actor_user_id: actor, target_user_ids: [target],
          targets_confirmed: true, skill_id: skillId, skill_name: skill.name }],
      }],
    }))
    await page.clock.runFor(duration + 48)
    const seen = await observation
    expect(seen.modes).toEqual(['single'])
    expect(seen.arrivalSeats).toEqual([target])
    expect(seen.centralStamp && seen.bothPainted).toBe(true)
    expect(seen.boardStamp).toBe(false)
  })
}

test.describe.configure({ mode: 'parallel' })

for (const role of catalogue.roles) {
  test(`public skill animation frames · ${role.role_id}`, async ({ page, protocolHarness }, info) => {
    const skills = catalogue.skills.filter(s => s.role_id === role.role_id)
    const first = visualCase(skills[0]!)
    const results: Record<string, unknown>[] = []
    test.setTimeout(20_000 + 9_000 * skills.length)
    await page.clock.install()
    await protocolHarness.bootGame({
      roomCode: 'SKILLS', myPlayerId: 'p1', myPlayerName: 'p1', players: first.players, characters, initialState: first.state,
    })
    await page.clock.pauseAt(await page.evaluate(() => Date.now() + 1000))
    for (const [index, skill] of skills.entries()) {
      const { actor, targets, lineup, state, sample } = visualCase(skill)
      if (index > 0) await protocolHarness.pushServerMessage(syncStateMessage(state))
      const mode = tabletopTargetMode(actor, targets, skill.skill_id)
      const landings = mode === 'self' ? [actor] : [...new Set(targets)]
      const receiverRole = mode === 'single' ? lineup[ids.indexOf(targets[0]!)] : undefined
      const casterRole = lineup[ids.indexOf(actor)]!
      // Wait for the art and the six newly synced seats before starting this independent sample.
      // In a match the lineup is already loaded long before the player chooses the skill.
      await page.evaluate(async role => {
        const image = new Image()
        image.src = '/characters/art/' + role + '.webp'
        await Promise.all([image.decode(), document.fonts.ready])
      }, casterRole)
      await page.clock.runFor(32)
      const profile = SKILL_ANIMATION_MAP[skill.skill_id]!
      const timing = tabletopTiming({kind:'skill', effects:profile.effects, targetIds:targets, targetMode:mode}, TABLETOP_MS.active)
      const playbackMs = timing.durationMs
      const sampleMs = playbackMs + 650 // allow initial protocol and render frames
      const observation = observeFrames(page, skill, casterRole, receiverRole, sampleMs)
      const id = 'skill-' + skill.skill_id
      await protocolHarness.pushServerMessage(notifyTimelineMessage({
        room_id: 'SKILLS', seq_start: index + 1, seq_end: index + 1,
        action_flows: [{
          flow_id: id, action_id: id, action_type: 'skill', actors: [], actor_user_id: actor,
          nodes: [{ id, kind: 'skill', order: 1, actor_user_id: actor, target_user_ids: targets,
            skill_id: skill.skill_id, skill_name: skill.name }],
        }],
      }))
      // Sample the public table for both visible and intentionally merged casts.
      await page.clock.runFor(sampleMs + 48)
      const seen = await observation
      results.push({ id: skill.skill_id, name: skill.name, role: role.role_id, source: sample ? 'engine_declaration_sample' : 'protocol_fixture',
        evidence: sample?.evidence, publicEvent: sample?.kind, actor, activatedBy: sample?.activated_by, casterRole, targets, ...seen })
      if (profile.ruleOnly || profile.attackModifier) {
        expect.soft(seen.frames, skill.skill_id + ' must not interrupt the table with a standalone cast').toBe(0)
        continue
      }
      // Visibility is measured on RAF, so the first and last observations can
      // each fall up to one 16 ms frame inside the complete held interval.
      expect.soft(seen.readMs, skill.skill_id + ' readable opening').toBeGreaterThanOrEqual(timing.readMs - 32)
      expect.soft(seen.impactMs, skill.skill_id + ' readable result').toBeGreaterThanOrEqual(timing.effectMs - 32)
      expect.soft(seen.glyph, skill.skill_id + ' insignia').toBe(SKILL_ANIMATION_MAP[skill.skill_id]!.glyph)
      expect.soft(seen.motion, skill.skill_id + ' gesture').toBe(SKILL_ANIMATION_MAP[skill.skill_id]!.motion)
      expect.soft(seen.frames, skill.skill_id + ' repaints').toBeGreaterThan(2)
      expect.soft(seen.poses, skill.skill_id + ' visible motion').toBeGreaterThan(2)
      expect.soft(seen.progressSpan, skill.skill_id + ' lifetime').toBeGreaterThan(0.4)
      expect.soft(seen.portrait && seen.label && seen.paintedInk, skill.skill_id + ' art, name and effect').toBe(true)
      expect.soft(seen.arrivalSeats.sort(), skill.skill_id + ' landings').toEqual(landings.sort())
      expect.soft(seen.modes, skill.skill_id + ' confirmed routing').toEqual([mode])
      expect.soft(seen.pairMounted, skill.skill_id + ' both actors enter the center').toBe(mode === 'single')
      expect.soft(seen.bothPainted, skill.skill_id + ' both correct portraits are visible together').toBe(mode === 'single')
      expect.soft(seen.centralStamp, skill.skill_id + ' central target is hit').toBe(mode === 'single')
      expect.soft(seen.onPortrait, skill.skill_id + ' source portrait mark').toBe(mode === 'self')
      expect.soft(seen.boardStamp, skill.skill_id + ' local seat mark').toBe(mode === 'group' && targets.length > 0)
      expect.soft(seen.openingSeal, skill.skill_id + ' caster announces without a target mark').toBe(mode === 'pending' || (mode === 'group' && !targets.length))
      if (mode === 'self' || mode === 'pending' || !targets.length) expect.soft(seen.projected, skill.skill_id + ' source-only cue').toBe(false)
    }
    await info.attach('skill-visual-evidence', { body: JSON.stringify(results), contentType: 'application/json' })
  })
}
