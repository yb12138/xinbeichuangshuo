# E2E 证据说明

当前已具备真实测试API `/api/test/setup-scenario`、多真人房间、真实Go引擎＋Vite的Playwright配置，以及独立的协议mock配置。旧文档中“需要先实现测试API／无法进入游戏”的结论已经不适用。

默认真实测试集合同时匹配 `room/**/*.real.test.ts` 和 `skills/**/*.real.test.ts`。场景包括入房、角色技能、基础攻击／抵挡／治疗／魔弹、购买／合成／提炼与复杂充能隐私。测试源码存在不等于已经通过；实际结果以本次Playwright输出和报告为准，不在此维护会过时的静态通过率。

每次改变确认手势、选择器、协议或引擎规则后，运行对应真实用例；失败要区分测试准备、UI可操作性、协议提交与引擎结果，不能通过模拟SyncState或强制点击屏外按钮把失败改成通过。

全量219技能的定义／注册／动画映射、逐技能人工流程规格、Go真实行执行证据与浏览器场景证据分开存放，入口为 [`battle-presentation-validation.md`](../../docs/battle-presentation-validation.md)。
