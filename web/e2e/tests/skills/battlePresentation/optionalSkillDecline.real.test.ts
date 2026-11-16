import { expect, test } from '@playwright/test'
import { setupTestScenario } from '../../../helpers/realTestSetup'
import { attachRealGameDiagnostics, enterRealGame, playAttack } from '../../../helpers/realGameObserver'

test.afterEach(async ({ context }, info) => attachRealGameDiagnostics(context, info))

test('Precise Shot offers an explicit decline and continues with the unmodified attack', async ({page}, info) => {
  const scenario = await setupTestScenario({
    human_players:[{name:'神箭手',camp:'Red',char_role:'archer'},{name:'防守方',camp:'Blue',char_role:'sealer'}],
    bot_players:[], setup:{first_turn_player:'human0',bots_paused:true,cheats:[
      {target:'human0',command:'discard',args:['99']},
      {target:'human0',command:'card_exclusive',args:['archer','precise_shot','1']},
      {target:'human1',command:'discard',args:['99']},
    ]},
  })
  const defender = await page.context().newPage()
  const actor = await enterRealGame(page,scenario.room_code,'神箭手')
  const receiver = await enterRealGame(defender,scenario.room_code,'防守方')
  const printed = actor.player(scenario.human_player_ids[0]!)!.hand![0]!.damage
  await playAttack(page,0,scenario.human_player_ids[1]!)
  await expect(page.getByTestId('skill-choice-docked')).toContainText('精准射击')
  const skip = page.getByTestId('prompt-option-skip')
  await expect(skip).toBeEnabled()
  await expect(skip).toContainText('不发动')
  await page.screenshot({path:info.outputPath('precise-shot-decline.png')})
  await skip.click()
  await expect(defender.getByTestId('response-take')).toBeEnabled()
  await defender.getByTestId('response-take').click()
  await expect.poll(()=>receiver.player(scenario.human_player_ids[1]!)?.hand_count).toBe(printed)
  expect(actor.errors).toEqual([])
  expect(receiver.errors).toEqual([])
})
