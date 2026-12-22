# 对战 E2E

这里有两类测试，证据含义不同：

- `*.real.test.ts`：启动真实Go服务器和Vite，使用原生WebSocket连接实际引擎。默认配置同时收集 `room` 与 `skills` 下的真实测试。
- `*.mock.test.ts`：通过 `protocolHarness` 模拟协议输入，验证界面和提交参数；不证明真实引擎的技能规则已通过。

## 运行

在 `web/`：

```sh
npm run test:e2e -- --list
npm run test:e2e
npm run test:e2e -- skills/battlePresentation --reporter=line
npm run test:e2e:skills
```

如果本机安装的是完整Chromium而非headless shell，设置 `E2E_BROWSER_CHANNEL=chromium`。通过 `E2E_BACKEND_PORT` / `E2E_FRONTEND_PORT` 可隔离本地并行测试。配置会自动启动服务器，默认测试端口18080／15173；不复用未知的既有进程。

人工进入真实六人局仍使用项目标准入口：启动 `STARCUP_TEST_MODE=1 go run ./cmd/server`、`npm run dev` 后执行 `npm run dev:battle`。

## 真实场景准备

使用已有 `POST /api/test/setup-scenario`。`helpers/realTestSetup.ts` 支持单真人 `human_player` 或多真人 `human_players`、机器人列表、初始cheat和暂停机器人；响应包含每个真人的ID。接口只在 `STARCUP_TEST_MODE=1` 开放。

```ts
const scenario = await setupTestScenario({
  human_players: [
    { name: 'Attacker', camp: 'Red', char_role: 'sealer' },
    { name: 'Defender', camp: 'Blue', char_role: 'archer' },
  ],
  bot_players: [],
  setup: { first_turn_player: 'human0', bots_paused: true, cheats: [] },
})
const observer = await enterRealGame(page, scenario.room_code, 'Attacker')
```

场景准备后所有游戏选择走真实UI。`realGameObserver.ts` 只读取原生WebSocket中的快照、提示与协议错误，不替换连接、不修改Pinia；失败时可附加测试房间的网络诊断。不要只断言“棋盘仍可见”，应断言治疗、手牌、场牌、团队／个人资源、士气及当前响应人。

`setup.decision_ms` 可选，单位毫秒，给真人席位的每次决策设时限（0 或缺省 = 不限时）。到时由机器人逻辑代答一次，因此很小的值（如 50）能让没有人操作的客户端把整局打完。

`first_turn_player` 的现有测试命令会强制进入普通行动阶段，不能用它证明启动技可在法术菜单发动。魔弓测试先固定另一名真人的行动回合，让其通过UI购买结束回合，再由正常回合流程进入魔弓启动窗口；购买者初始手牌必须满足购买的容量限制。不要用调试命令伪造提示取代自然启动链。

## 选择与确认

- 普攻／定向法术：选牌→目标→`action-commit-confirm`；按服务端确定目标的魔弹也需要出牌确认。
- 应战：合法牌→合法新目标→`counter-flow-confirm`；魔弹接力只确认合法响应牌，不自由选新目标。
- 数字：先点 `numeric-option-N`，再点 `decision-confirm-btn`。
- 技能：有本地选牌／目标时走最终确认；没有本地后续输入时可能先出现 `skill-activation-confirm`。启动／响应技能选择自身已有发动确认。
- 提炼／通用选牌／目标选择使用实际 `prompt-confirm-btn`；不要假设点一个数字或目标就已经提交。

使用真实提示的合法ID与当前步骤，不根据中文文案、固定手牌位置或`p1,p2`顺序猜规则。服务器会产生实际座位顺序；经济连贯场景按当前 `turn_player_id` 决定由哪一页操作。

Mock兼容集合的 `expectSubmitAction` 会完成测试已经选好的草稿确认，不代选牌、目标、数字或分支；成功后消费对应请求，下一步必须有新发送的请求，不能用旧 `Select[0]` 冒充后续提交。生命之火通过服务端派生上限快照的显示回归验证，不提供主动发动入口；实际 `HandLimit` 计算由Go回归验证。

完整规范、覆盖清点及验收口径见 [`docs/battle-presentation-flow-spec.md`](../../docs/battle-presentation-flow-spec.md) 与 [`docs/battle-presentation-validation.md`](../../docs/battle-presentation-validation.md)。
