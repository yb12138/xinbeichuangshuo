import { describe, expect, it } from 'vitest'
import { render, screen, fireEvent } from '@testing-library/vue'
import SkillChoicePromptRenderer from '../SkillChoicePromptRenderer.vue'
import { DECISION_DOCKED } from '../../dockContext'

const dockedGlobal = { provide: { [DECISION_DOCKED as symbol]: true } }

describe('SkillChoicePromptRenderer (docked)', () => {
  it('single response skill: the card is the description, 发动 fires it, the ghost button declines', async () => {
    const { emitted } = render(SkillChoicePromptRenderer, {
      props: {
        inlineVisible: false,
        overlayVisible: true,
        title: '你触发了响应技能【剑气斩】',
        buttons: [],
        branches: [
          { id: 'se_sword_qi_slash', title: '剑气斩', description: '移除X点剑气，对任意1名角色造成X点法术伤害。', disabled: false },
          { id: 'skip', title: '', description: '不发动响应技能', disabled: false },
        ],
      },
      global: dockedGlobal,
    })
    expect(screen.queryByTestId('skill-branch-overlay')).toBeNull()
    expect(screen.getByText('剑气斩')).toBeTruthy()
    const fire = screen.getByTestId('decision-confirm-btn') as HTMLButtonElement
    expect(fire.disabled).toBe(false)
    await fireEvent.click(fire)
    await fireEvent.click(screen.getByTestId('prompt-option-skip'))
    expect(emitted().select).toEqual([['se_sword_qi_slash'], ['skip']])
    expect(screen.getByTestId('prompt-option-skip').textContent).toContain('不发动响应技能')
  })

  it('several skills: must pick one before 发动', async () => {
    const { emitted } = render(SkillChoicePromptRenderer, {
      props: {
        inlineVisible: false,
        overlayVisible: true,
        title: '选择要发动的技能',
        buttons: [],
        branches: [
          { id: 'a', title: '技能A', description: '', disabled: false },
          { id: 'b', title: '技能B', description: '', disabled: false },
        ],
      },
      global: dockedGlobal,
    })
    const fire = screen.getByTestId('decision-confirm-btn') as HTMLButtonElement
    expect(fire.disabled).toBe(true)
    await fireEvent.click(screen.getByTestId('branch-option-1'))
    await fireEvent.click(fire)
    expect(emitted().select).toEqual([['b']])
  })

  it('enables the same single skill after its presentation gate releases', async () => {
    const skill = { id: 'mb_charge', title: '充能', disabled: true }
    const { emitted, rerender } = render(SkillChoicePromptRenderer, {
      props: { inlineVisible: false, overlayVisible: true, title: '启动技能', buttons: [], branches: [skill], blocked: true },
      global: dockedGlobal,
    })
    const confirm = screen.getByTestId('decision-confirm-btn') as HTMLButtonElement
    expect(confirm.disabled).toBe(true)
    expect((screen.getByTestId('prompt-option-skip') as HTMLButtonElement).disabled).toBe(true)
    await rerender({ branches: [{ ...skill, disabled: false }], blocked: false })
    expect(confirm.disabled).toBe(false)
    await fireEvent.click(confirm)
    expect(emitted().select).toEqual([['mb_charge']])
  })

  it('keeps a valid multi-skill selection on refresh and hides forbidden cancellation', async () => {
    const branches = [{ id: 'a', title: '技能A', disabled: false }, { id: 'b', title: '技能B', disabled: true }]
    const { emitted, rerender } = render(SkillChoicePromptRenderer, {
      props: { inlineVisible: false, overlayVisible: true, title: '强制选择', buttons: [], branches, canCancel: false },
      global: dockedGlobal,
    })
    expect(screen.queryByTestId('prompt-option-skip')).toBeNull()
    await fireEvent.click(screen.getByTestId('branch-option-0'))
    await rerender({ branches: [branches[0], { ...branches[1]!, disabled: false }] })
    await fireEvent.click(screen.getByTestId('decision-confirm-btn'))
    expect(emitted().select).toEqual([['a']])
    await rerender({ branches: [{ ...branches[0]!, disabled: true }, { ...branches[1]!, disabled: false }] })
    expect((screen.getByTestId('decision-confirm-btn') as HTMLButtonElement).disabled).toBe(true)
  })
})

// A server-provided skip is an ordinary legal selection, even when Cancel is denied.
it.each([1, 2])('retains an explicit decline for %s skills under a deny cancellation policy', async count => {
  const {getByTestId, emitted} = render(SkillChoicePromptRenderer, {
    props:{inlineVisible:false,overlayVisible:true,title:'是否发动',buttons:[],canCancel:false,
      branches:[...Array.from({length:count},(_,i)=>({id:`skill-${i}`,title:'技能',disabled:false})),{id:'skip',title:'',description:'不发动',disabled:false}]},
    global:dockedGlobal,
  })
  const skip = getByTestId('prompt-option-skip')
  expect(skip).toBeEnabled()
  expect(skip).toHaveTextContent('不发动')
  await fireEvent.click(skip)
  expect(emitted().select).toEqual([['skip']])
})
