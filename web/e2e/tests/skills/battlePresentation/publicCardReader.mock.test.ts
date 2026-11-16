import { test, expect } from '../../../fixtures/protocolHarness.fixture'
import { card, characterView, notifyTimelineMessage, playerInfo, playerView, syncState } from '../../../scenarios/builders'

test.use({ hasTouch: true, viewport: { width: 960, height: 540 } })

test('a touch player can reopen each public trigger print and dismiss review with the keyboard', async ({ page, protocolHarness }) => {
  const roles = ['berserker', 'saintess', 'archer', 'magic_bow', 'holy_bow', 'priest']
  const characters = roles.map(role => characterView({ id: role, name:role }))
  const players = roles.map((role, i) => playerInfo({ id:'p'+(i+1), name: role, char_role:role, camp:i<3 ? 'Red':'Blue' }))
  const state = syncState({ characters, players: players.map(p => playerView({id:p.id,name:p.name,camp:p.camp,role:p.char_role})), turn_player_id:'p1' })
  await protocolHarness.bootGame({roomCode:'CARDS', myPlayerId:'p1', myPlayerName:'berserker', players, characters, initialState:state})
  const played = card({id:'fire',name:'火焰斩',element:'Fire',damage:2,faction:'血'})
  const physical = card({id:'water',name:'水涟斩',element:'Water',description:'此牌在技能触发时公开。',damage:2,faction:'咏'})
  await protocolHarness.pushServerMessage(notifyTimelineMessage({
    room_id:'CARDS',match_id:'m',seq_start:1,seq_end:1,events:[{event_id:1,turn_id:1,chain_id:'cast',action_id:'cast',type:'action',outcome:'',visibility:'public'}],action_flows:[{
      flow_id:'cast',action_id:'cast',action_type:'attack',actors:[],actor_user_id:'p1',
      edges:[{id:'attack',event_id:1,order:1,from_user_id:'p1',to_user_id:'p4',phase:'attack',cards:[played],outcome:'hit',
        public_cards:[{event_id:11,position:0,reason:'played',actor_user_id:'p1',card:played}]}],
      nodes:[{id:'frenzy',order:2,kind:'skill',anchor_edge_id:'attack',actor_user_id:'p1',skill_id:'berserker_frenzy',skill_name:'狂化',
        public_cards:[{event_id:12,position:0,reason:'trigger',actor_user_id:'p1',card:physical}]}],
    }],
  }))
  const trigger = page.getByTestId('completed-scene').getByRole('button',{name:'查看水涟斩的公开牌面'})
  await expect(trigger).toBeVisible({timeout:12000})
  await trigger.tap()
  const reader = page.getByRole('dialog',{name:'公开牌面'})
  await expect(reader).toBeVisible()
  await expect(reader.getByRole('heading')).toHaveText('水涟斩')
  await expect(reader.getByText('触发牌',{exact:true})).toBeVisible()
  await expect(reader.getByText('此牌在技能触发时公开。')).toBeInViewport()
  const print = reader.getByTestId('stage-public-card-art').locator('img')
  await expect(print).toBeInViewport()
  await expect(print).toHaveAttribute('src','/image/shuiLianZhan.png')
  await reader.getByRole('button',{name:'上一张公开牌'}).tap()
  await expect(reader.getByRole('heading')).toHaveText('火焰斩')
  await reader.getByRole('button',{name:'关闭牌面'}).focus()
  await page.keyboard.press('ArrowRight')
  await expect(reader.getByRole('heading')).toHaveText('水涟斩')
  await page.keyboard.press('Escape')
  await expect(reader).toHaveCount(0)
  await expect(trigger).toBeFocused()
  await page.keyboard.press('Enter')
  await expect(reader.getByRole('heading')).toHaveText('水涟斩')
  await reader.getByRole('button',{name:'关闭牌面'}).tap()
  await expect(reader).toHaveCount(0)
})
