# 彩窗圣殿 · 交接

日期：2026-12-22。分支：`cursor/sanctum-stage-fbeb`，基于 `master`（`d216b40`）。尚未推送前的工作都在这个分支上；交接时以推送后的最新提交为准。

用户要求：规则、剧情、养成、配音都不改。重做的是美术、操作和沉浸感。画风已选定为彩窗圣殿，平台是网页上的 WebGL 立体舞台。方案正文在当时的计划文件里，不要改那份计划。美术规范以本目录的 [art-bible.md](art-bible.md) 为准。

回复用户时用简体中文。

## 现在能看到什么

开发服务器若还在跑，地址是 `http://127.0.0.1:5173`。

- 旧对局界面仍是默认入口，规则、联机、旧演出都还在。
- 新舞台目前只能在开发模式用原型页打开：`http://127.0.0.1:5173/?proto`。可用参数：`left`、`right`（角色 id，逗号分隔）、`ml`/`mr`（士气）、`cl`/`cr`（星杯数）、`tier`（`high` 等）。页面会挂上 `window.__stage`，时钟是手动推进的，方便逐帧截图。
- 计划里的 `?stage=sanctum` 还没有接到真实对局。`web/src/hud/` 还不存在。旧的 `?stage=legacy` 和 `stageOverlayEnabled` 仍走原来的座位连线舞台。

原型页默认六人：左 `berserker,saintess,blade_master`，右 `sealer,magical_girl,assassin`。这六人已有舞台数据文件。其余角色没有数据文件时，会落到咏唱身法的占位配置，但只要 `web/public/stage/heroes/<id>/` 里有打包图，立绘就能加载。

## 已经完成的部分

服务器（已合并进本分支）：

- 时间线事件和行动流效果带上 `damage_before` / `damage_after`，结算带上 `damage_before_heal`。
- 房间动作 `emote`（greet、praise、taunt、think、sorry、thanks、hurry、cheer）。
- 房间动作 `set_timer`，字段 `decision_seconds` 为 0、20、40、90。到时由机器人代做一次选择。测试模式接受 `decision_ms`。
- 前端类型已重新生成。四场机器人整局录像在 `web/src/stage/__fixtures__/match-1.jsonl.gz` 到 `match-4.jsonl.gz`，覆盖 24 个角色。
- 决策时限按 `prompt_id` 计时，同一提示重发或重连不重置。到时代答一次后，席位仍归本人。机器人和教学房不计时。`RequireAction` 在限时开启时带 `timeout` 和 `remaining_ms`；不限时时 `timeout` 为 0，且没有 `remaining_ms`。
- 录像里反复出现、导演必须按这个顺序处理的事实：`SyncState` 只紧贴在 `RequireAction` 之前；约八成提示会立刻重发，`prompt_id` 不变；`game_end` 之后还有事件和带 `game_result` 的快照；`state_delta` 的 `after` 为 0 时会省略；潜行、天之弓的伤害修正早于命中判定，撕裂和狂化的追加晚于判定；狂化基础加值、火之矢、蓄力一击、百式幻龙拳、居合没有伤害修正事件，所以第一个 `damage_before` 可能不等于牌面伤害。
- 重新录制：`node scripts/record_match.mjs --backend http://127.0.0.1:8080 --roles 蓝1,蓝2,蓝3,红1,红2,红3 --out x.jsonl.gz`。默认只保留第一份 `characters` 表，`--full` 原样保留。

客户端舞台 `web/src/stage/`：

- 自建后期：半精度目标、分级泛光、最终调色（含碎裂、色散、暗灭）。没有用 `postprocessing`，因为它要求的 three 版本低于当前的 0.188.0。
- 场景：星空、月亮、彩窗人像、地面倒影、两侧烛台（每边 15 支，3×5）、星石、牌库环。
- 角色：立绘平面、呼吸和飘动、法线卡通光、玻璃化（石像、形态壳、潜行、碎裂）。
- 特效：碎片、牌面飞行、手牌光环、衬线字幕、斩击与元素笔触、圣盾、圣光、魔弹、锁链、毒雾、金羽。
- 导演：桥接步骤说明谁做了什么，事件差值说明数值变成多少。台面只在演到那一步时才改。`Performer` 实现 `Stagehand`。`useConductorStore` 实现演出队列接口。
- 玩法消息处理可以注入 `stageQueue`。默认仍是旧队列，所以旧界面不受影响。
- 六名样板角色的数据：`berserker`、`saintess`、`blade_master`、`sealer`、`magical_girl`、`assassin`。招牌演出函数在 `director/signatures.ts`。
- 声音接口只有 `Sound` / `SILENT`。真正的播放器还没接上。

美术流程 `scripts/art/`：抠图、法线、标注、打包、排队检查。牌面 18 张和场景图已经在 `web/public/stage/`。

## 交接时的测试结果

在 `web/src/stage/director` 跑官方回放：

```bash
cd web && npx vitest run src/stage/director
```

2026-12-22 这次保存前的结果：4 场里 2 场通过（match-2、match-3），2 场失败（match-1、match-4）。

失败都发生在开局不久的站位比较，手牌、治疗、星石这些数值当时是对的：

- match-1，`t=297`：左队 `p2`/`p3` 的 slot 对调，右队 `p4`/`p5` 的 slot 对调。
- match-4，`t=1514`：右队 `p4`/`p5` 的 slot 对调。

站位规则在 `web/src/stage/director/table.ts` 的 `seating`：我方在左，我站最前，其余人按行动顺序往后排。测试用 `session.roomPlayers` 的顺序算期望站位，导演用同一份名单。失败说明某一侧的先后和房间名单不一致，先查座次名单到达的时机，以及 `conductor.store.ts` 里按名单重新排位的那段。

`vue-tsc --noEmit -p tsconfig.app.json` 在保存前通过。

还没跑、也不要当成已经通过的：`npm --prefix web test` 全量、`npm --prefix web run build`、Go 测试、旧界面的 138 个端到端测试。

本环境只有软件渲染。计划里的 60 帧桌面、30 帧手机在这里验不了。

## 美术进度

已打包、四张姿势齐全的角色（27 名）：

`adventurer`、`angel`、`arbiter`、`archer`、`assassin`、`berserker`、`blade_master`、`blaze_witch`、`blood_priestess`、`crimson_knight`、`crimson_sword_spirit`、`elementalist`、`elf_archer`、`fighter`、`hero`、`holy_bow`、`holy_lancer`、`magical_girl`、`magic_bow`、`magic_swordsman`、`moon_goddess`、`onmyoji`、`priest`、`sage`、`saintess`、`sealer`、`valkyrie`。

其中已带形态待机和出招的：

`arbiter_judgment_form`、`assassin_stealth_form`、`blaze_witch_flame_form`、`blood_witch_bleeding_form`、`crimson_knight_hot_blooded_form`、`elf_archer_ritual_form`、`fighter_hundred_dragon_form`、`hero_exhaustion_form`、`holy_bow_holy_glory_form`、`magic_swordsman_shadow_form`、`moon_goddess_dark_moon_form`、`onmyoji_shikigami_form`、`saintess_mercy_form`、`heroic_form`（女武神）。

还没打包的 10 名：

`sword_emperor`、`beast_samurai`、`magic_lancer`、`war_homunculus`、`plague_mage`、`prayer_master`、`soul_sorcerer`、`spirit_caster`、`bard`、`butterfly_dancer`。

`art/sanctum-src/` 里另有 `bard`（5 张）和 `magic_lancer`（4 张）的原画，还没标注、没打包。缺的形态原画包括战偶、祈祷师、兽武士、魔枪、吟游诗人，以及这 10 人自己的四张姿势。

选定的原画在 `art/sanctum-src/<角色 id>/`。提示词在 `scripts/art/prompts/`，标注在 `scripts/art/rigs/`。`assassin`、`blaze_witch`、`blood_priestess` 已打包，但提示词文件缺失，重画前要补登记。

这批图是分头画的，画到一半停了，负责人还没有逐张按排队图验收。音效脚本也停在草稿。已知画面问题：斩击和命中仍可能过亮，圣光可读但偏亮，部分角色边缘和姿势一致性还没看过。

重新打包需要 Python 环境，以及 `/tmp/models/isnet-anime.onnx` 和 `/tmp/models/depth.onnx`（也可用环境变量 `STARCUP_ART_MODELS` 改目录）。这两个模型不在仓库里。流程见 `scripts/art/prompts/README.md`。打包会抢 `/tmp/starcup-pack.lock`。

```bash
python scripts/art/pack_hero.py --src art/sanctum-src --out web/public/stage/heroes <角色 id>
python scripts/art/lineup.py <角色 id> /tmp/line_<角色 id>.png
```

## 声音

`scripts/audio/sanctum/` 里有一套用 Python 合成音效的草稿（约三千行），没有命令行入口，也没有生成出的音频文件。`web/src/stage/audio` 和 `web/public/stage/audio` 都不存在。导演目前走静音。计划中的播放器接口是：`unlock`、`load`、`play`、`setIntensity`、`startMusic`、`stopMusic`、`duck`、`tensionPad`、`setVolumes`、`setMuted`、`dispose`。

## 建议的下一步

按方案顺序，不要先删旧画面：

1. 修好回放里的站位，让四场录像都通过。导演必须继续遵守：伤害牌等服务器真正发牌再砸下；治疗差值若先于结算到达，不能扣两次；已经演过的牌不要再亮一次；快照落后于差值时不要拿旧快照对齐。
2. 用 `?stage=sanctum` 把新舞台接到真实对局，旧舞台保持可用。
3. 做 `web/src/hud/`：拖牌到敌人出牌，或先点牌再点人。普通牌不用确认。耗能量或要弃牌的技能保留一次确认。对峙时，合法牌抬起；拖到敌人的队友是应战，拖到自己是圣光，按住自己是承受。七种提示都要能在场上完成：`response`、`branch_select`、`numeric`、`card_picker`、`target_picker`、`skill_choice`、`action_hub`。买牌、合成、提炼靠点牌库、窗、星石，并保留三个小图标和不可用原因。等待时可以预选应对、转镜头、发表情。现有提交入口仍是 `useSubmitAction`、`useBattleInteractionState`、`useInteractionController`、`useInterruptStore`。
4. 验收六人样板战：动作、招牌技、光影、玻璃特效、三层音乐和音效。然后按七种身法补其余角色、19 种形态、37 个招牌技。
5. 大厅、选角、开局、教学、结算、手机适配。大厅首次下载不超过 3 MB，一局只加载本局六人。
6. 用户看过样板并同意之后，才把新舞台设为默认，并删除旧画面代码和旧素材。在那之前不要删。

计划里写过两段拉取请求：先做可选用的新舞台，再做默认切换。目前还没有打开任何拉取请求。

## 不要做的事

- 不改规则引擎的胜负、牌库和技能效果。
- 不改方案文件。
- 不把未验收的角色图当成已经定稿。
- 不在样板验收前删除旧界面。旧端到端测试查的是旧 DOM。

## 常用命令

```bash
# 前端
cd web && npm run dev
cd web && npx vue-tsc --noEmit -p tsconfig.app.json
cd web && npx vitest run src/stage/director
cd web && npm test
cd web && npm run build

# 服务端与生成类型
make check-generated-types
go test ./internal/server/... ./internal/engine/...
```

TypeScript 开了 `strict`、`noUnusedLocals`、`noUnusedParameters`、`erasableSyntaxOnly`：不要用枚举，不要用参数属性。
