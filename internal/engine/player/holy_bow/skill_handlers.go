// gameflow: 圣弓技能处理器。

package holy_bow

import (
	"fmt"
	engineplayer "starcup-engine/internal/engine/player"

	"starcup-engine/internal/model"
)

// Handler structs for Holy Bow skills.
type HolyBowHeavenlyBowHandler struct{ engineplayer.BaseHandler }

type HolyBowShardStormHandler struct{ engineplayer.BaseHandler }

type HolyBowRadiantDescentHandler struct{ engineplayer.BaseHandler }

type HolyBowLightBurstHandler struct{ engineplayer.BaseHandler }

type HolyBowMeteorBulletHandler struct{ engineplayer.BaseHandler }

type HolyBowRadiantCannonHandler struct{ engineplayer.BaseHandler }

type HolyBowAutoFillHandler struct{ engineplayer.BaseHandler }

// HolyBowHeavenlyBowHandler implementations.

func (h *HolyBowHeavenlyBowHandler) CanUse(ctx *model.Context) bool { return false }

func (h *HolyBowHeavenlyBowHandler) Execute(ctx *model.Context) error { return nil }

// HolyBowAutoFillHandler implementations.

func (h *HolyBowAutoFillHandler) CanUse(ctx *model.Context) bool { return false }

func (h *HolyBowAutoFillHandler) Execute(ctx *model.Context) error { return nil }

// Skill helper functions (prefixed with "skill" to avoid conflicts with choices.go).

func skillPairCombos(user *model.Player) []string {
	if user == nil {
		return nil
	}
	elemToIdx := map[model.Element][]int{}
	for i, c := range user.Hand {
		if c.Type != model.CardTypeAttack || c.Element == "" {
			continue
		}
		elemToIdx[c.Element] = append(elemToIdx[c.Element], i)
	}
	order := []model.Element{
		model.ElementEarth, model.ElementWater, model.ElementFire,
		model.ElementWind, model.ElementThunder, model.ElementLight, model.ElementDark,
	}
	var combos []string
	for _, ele := range order {
		idxs := elemToIdx[ele]
		if len(idxs) < 2 {
			continue
		}
		for i := 0; i < len(idxs)-1; i++ {
			for j := i + 1; j < len(idxs); j++ {
				combos = append(combos, fmt.Sprintf("%s:%d,%d", ele, idxs[i], idxs[j]))
			}
		}
	}
	return combos
}

func skillAllies(game model.IGameEngine, user *model.Player, includeSelf bool) []string {
	if game == nil || user == nil {
		return nil
	}
	var ids []string
	for _, p := range game.GetAllPlayers() {
		if p == nil || p.Camp != user.Camp {
			continue
		}
		if !includeSelf && p.ID == user.ID {
			continue
		}
		ids = append(ids, p.ID)
	}
	return ids
}

func skillEnemies(game model.IGameEngine, user *model.Player) []string {
	if game == nil || user == nil {
		return nil
	}
	var ids []string
	for _, p := range game.GetAllPlayers() {
		if p == nil || p.Camp == user.Camp {
			continue
		}
		ids = append(ids, p.ID)
	}
	return ids
}

func skillMoraleGap(game model.IGameEngine, user *model.Player) int {
	if game == nil || user == nil {
		return 0
	}
	selfMorale := game.GetCampMorale(string(user.Camp))
	enemyCamp := model.RedCamp
	if user.Camp == model.RedCamp {
		enemyCamp = model.BlueCamp
	}
	enemyMorale := game.GetCampMorale(string(enemyCamp))
	if enemyMorale <= selfMorale {
		return 0
	}
	return enemyMorale - selfMorale
}

func skillCanUseLightBurstModeA(user *model.Player) bool {
	if user == nil {
		return false
	}
	return user.Heal >= 1
}

func skillCanUseLightBurstModeB(game model.IGameEngine, user *model.Player, enemyIDs []string, maxX int) bool {
	if game == nil || user == nil || maxX <= 0 || len(enemyIDs) == 0 {
		return false
	}
	enemies := map[string]*model.Player{}
	for _, p := range game.GetAllPlayers() {
		if p == nil {
			continue
		}
		enemies[p.ID] = p
	}
	handCount := len(user.Hand)
	for x := 1; x <= maxX; x++ {
		limit := handCount - x
		for _, eid := range enemyIDs {
			if ep := enemies[eid]; ep != nil && len(ep.Hand) <= limit {
				return true
			}
		}
	}
	return false
}

// HolyBowShardStormHandler implementations.

func (h *HolyBowShardStormHandler) CanUse(ctx *model.Context) bool {
	if ctx == nil || ctx.User == nil || ctx.Game == nil {
		return false
	}
	if len(skillPairCombos(ctx.User)) == 0 {
		return false
	}
	return len(skillEnemies(ctx.Game, ctx.User)) > 0
}

// BlockedReason 技能列表置灰时显示的原因（与 CanUse 判定一一对应）。
func (h *HolyBowShardStormHandler) BlockedReason(ctx *model.Context) string {
	if ctx == nil || ctx.User == nil || ctx.Game == nil {
		return ""
	}
	if len(skillPairCombos(ctx.User)) == 0 {
		return "手牌中没有2张同系攻击牌。"
	}
	if len(skillEnemies(ctx.Game, ctx.User)) == 0 {
		return "没有可攻击的敌方目标。"
	}
	return ""
}

func (h *HolyBowShardStormHandler) Execute(ctx *model.Context) error {
	if ctx == nil || ctx.User == nil || ctx.Game == nil {
		return fmt.Errorf("圣屑飓暴上下文无效")
	}
	combos := skillPairCombos(ctx.User)
	if len(combos) == 0 {
		return fmt.Errorf("没有可弃置的同系攻击牌组合")
	}
	enemyIDs := skillEnemies(ctx.Game, ctx.User)
	if len(enemyIDs) == 0 {
		return fmt.Errorf("没有可选敌方目标")
	}
	ctx.Game.PushInterrupt(&model.Interrupt{
		Type:     model.InterruptChoice,
		PlayerID: ctx.User.ID,
		Context: map[string]interface{}{
			"choice_type":              "hb_holy_shard_combo",
			"user_id":                  ctx.User.ID,
			"combos":                   combos,
			"target_ids":               enemyIDs,
			model.PromptFlowContextKey: holyShardFlowRuntime.Begin(),
		},
	})
	ctx.Game.Log(fmt.Sprintf("%s 发动 [圣屑飓暴]：请选择弃置的同系攻击牌组合", ctx.User.Name))
	return nil
}

// HolyBowRadiantDescentHandler implementations.

func (h *HolyBowRadiantDescentHandler) CanUse(ctx *model.Context) bool {
	if ctx == nil || ctx.User == nil {
		return false
	}
	if InHolyGloryForm(ctx.User) {
		return false
	}
	return ctx.User.Heal >= 2 || Faith(ctx.User) >= 2
}

func (h *HolyBowRadiantDescentHandler) BlockedReason(ctx *model.Context) string {
	if ctx == nil || ctx.User == nil {
		return ""
	}
	if InHolyGloryForm(ctx.User) {
		return "已处于圣煌形态。"
	}
	if ctx.User.Heal < 2 && Faith(ctx.User) < 2 {
		return "治疗与信仰均不足2。"
	}
	return ""
}

func (h *HolyBowRadiantDescentHandler) Execute(ctx *model.Context) error {
	if ctx == nil || ctx.User == nil || ctx.Game == nil {
		return fmt.Errorf("圣煌降临上下文无效")
	}
	if InHolyGloryForm(ctx.User) {
		return fmt.Errorf("已处于圣煌形态")
	}
	var costModes []string
	if ctx.User.Heal >= 2 {
		costModes = append(costModes, "heal")
	}
	if Faith(ctx.User) >= 2 {
		costModes = append(costModes, "faith")
	}
	if len(costModes) == 0 {
		return fmt.Errorf("治疗与信仰均不足2，无法发动圣煌降临")
	}
	ctx.Game.PushInterrupt(&model.Interrupt{
		Type:     model.InterruptChoice,
		PlayerID: ctx.User.ID,
		Context: map[string]interface{}{
			"choice_type":  "hb_radiant_descent_cost",
			"user_id":      ctx.User.ID,
			"cost_modes":   costModes,
			"resume_phase": model.TurnStageExtraAction,
		},
	})
	ctx.Game.Log(fmt.Sprintf("%s 发动 [圣煌降临]：请选择支付方式", ctx.User.Name))
	return nil
}

// HolyBowLightBurstHandler implementations.

func (h *HolyBowLightBurstHandler) BlockedReason(ctx *model.Context) string {
	if ctx == nil || ctx.User == nil || ctx.Game == nil {
		return ""
	}
	if !InHolyGloryForm(ctx.User) {
		return "仅圣煌形态下可发动。"
	}
	return "没有满足条件的目标或可弃置的手牌。"
}

func (h *HolyBowLightBurstHandler) CanUse(ctx *model.Context) bool {
	if ctx == nil || ctx.User == nil || ctx.Game == nil {
		return false
	}
	if !InHolyGloryForm(ctx.User) {
		return false
	}
	allyIDs := skillAllies(ctx.Game, ctx.User, false)
	enemyIDs := skillEnemies(ctx.Game, ctx.User)
	maxX := ctx.User.Heal
	if len(ctx.User.Hand) < maxX {
		maxX = len(ctx.User.Hand)
	}
	canModeA := skillCanUseLightBurstModeA(ctx.User) && len(allyIDs) > 0
	return canModeA || skillCanUseLightBurstModeB(ctx.Game, ctx.User, enemyIDs, maxX)
}

func (h *HolyBowLightBurstHandler) Execute(ctx *model.Context) error {
	if ctx == nil || ctx.User == nil || ctx.Game == nil {
		return fmt.Errorf("圣光爆裂上下文无效")
	}
	if !InHolyGloryForm(ctx.User) {
		return fmt.Errorf("仅圣煌形态可发动圣光爆裂")
	}
	allyIDs := skillAllies(ctx.Game, ctx.User, false)
	enemyIDs := skillEnemies(ctx.Game, ctx.User)
	maxX := ctx.User.Heal
	if len(ctx.User.Hand) < maxX {
		maxX = len(ctx.User.Hand)
	}
	canModeA := skillCanUseLightBurstModeA(ctx.User) && len(allyIDs) > 0
	if !canModeA && !skillCanUseLightBurstModeB(ctx.Game, ctx.User, enemyIDs, maxX) {
		return fmt.Errorf("当前不满足圣光爆裂任一分支发动条件")
	}
	ctx.Game.PushInterrupt(&model.Interrupt{
		Type:     model.InterruptChoice,
		PlayerID: ctx.User.ID,
		Context: map[string]interface{}{
			"choice_type":              "hb_light_burst_mode",
			"user_id":                  ctx.User.ID,
			"ally_ids":                 allyIDs,
			"enemy_ids":                enemyIDs,
			"max_x":                    maxX,
			model.PromptFlowContextKey: lightBurstFlowRuntime.Begin(),
		},
	})
	ctx.Game.Log(fmt.Sprintf("%s 发动 [圣光爆裂]：请选择发动分支", ctx.User.Name))
	return nil
}

// HolyBowMeteorBulletHandler implementations.

func (h *HolyBowMeteorBulletHandler) CanUse(ctx *model.Context) bool {
	if ctx == nil || ctx.User == nil || ctx.Game == nil || ctx.EventCtx == nil {
		return false
	}
	if !ctx.AttackDeclarePhase() {
		return false
	}
	if !InHolyGloryForm(ctx.User) {
		return false
	}
	if ctx.EventCtx.AttackInfo != nil && ctx.EventCtx.AttackInfo.CounterInitiator != "" {
		return false
	}
	if ctx.User.Heal <= 0 && Faith(ctx.User) <= 0 {
		return false
	}
	// 文案为"我方目标角色"：包括自己。
	return len(skillAllies(ctx.Game, ctx.User, true)) > 0
}

// The attack defender triggered the timing window. The recipient is chosen later.
func (*HolyBowMeteorBulletHandler) PublicActivationTargets(*model.Context) []string {
	return nil
}

func (h *HolyBowMeteorBulletHandler) Execute(ctx *model.Context) error {
	if ctx == nil || ctx.User == nil || ctx.Game == nil {
		return fmt.Errorf("流星圣弹上下文无效")
	}
	if !InHolyGloryForm(ctx.User) {
		return fmt.Errorf("仅圣煌形态可发动流星圣弹")
	}
	var costModes []string
	if ctx.User.Heal > 0 {
		costModes = append(costModes, "heal")
	}
	if Faith(ctx.User) > 0 {
		costModes = append(costModes, "faith")
	}
	if len(costModes) == 0 {
		return fmt.Errorf("治疗与信仰均不足，无法发动流星圣弹")
	}
	allyIDs := skillAllies(ctx.Game, ctx.User, true)
	if len(allyIDs) == 0 {
		return fmt.Errorf("没有可选我方目标")
	}
	ctx.Game.PushInterrupt(&model.Interrupt{
		Type:     model.InterruptChoice,
		PlayerID: ctx.User.ID,
		Context: map[string]interface{}{
			"choice_type": "hb_meteor_bullet_cost",
			"user_id":     ctx.User.ID,
			"cost_modes":  costModes,
			"ally_ids":    allyIDs,
			"user_ctx":    ctx,
		},
	})
	ctx.Game.Log(fmt.Sprintf("%s 发动 [流星圣弹]：请选择移除资源并指定我方目标", ctx.User.Name))
	return nil
}

// HolyBowRadiantCannonHandler implementations.

func (h *HolyBowRadiantCannonHandler) CanUse(ctx *model.Context) bool {
	if ctx == nil || ctx.User == nil || ctx.Game == nil {
		return false
	}
	if !InHolyGloryForm(ctx.User) {
		return false
	}
	if Cannon(ctx.User) <= 0 {
		return false
	}
	// 我方士气不落后时额外移除 0 点信仰，成本仅为 4 点信仰
	requiredFaith := 4 + skillMoraleGap(ctx.Game, ctx.User)
	return Faith(ctx.User) >= requiredFaith
}

func (h *HolyBowRadiantCannonHandler) BlockedReason(ctx *model.Context) string {
	if ctx == nil || ctx.User == nil || ctx.Game == nil {
		return ""
	}
	if !InHolyGloryForm(ctx.User) {
		return "仅圣煌形态下可发动。"
	}
	if Cannon(ctx.User) <= 0 {
		return "圣煌辉光炮指示物不足。"
	}
	if need := 4 + skillMoraleGap(ctx.Game, ctx.User); Faith(ctx.User) < need {
		return fmt.Sprintf("信仰不足（需要 %d，当前 %d）。", need, Faith(ctx.User))
	}
	return ""
}

func (h *HolyBowRadiantCannonHandler) Execute(ctx *model.Context) error {
	if ctx == nil || ctx.User == nil || ctx.Game == nil {
		return fmt.Errorf("圣煌辉光炮上下文无效")
	}
	if !InHolyGloryForm(ctx.User) {
		return fmt.Errorf("仅圣煌形态可发动圣煌辉光炮")
	}
	if Cannon(ctx.User) <= 0 {
		return fmt.Errorf("圣煌辉光炮指示物不足")
	}
	// 我方士气不落后时额外移除 0 点信仰，成本仅为 4 点信仰
	requiredFaith := 4 + skillMoraleGap(ctx.Game, ctx.User)
	if Faith(ctx.User) < requiredFaith {
		return fmt.Errorf("信仰不足，需要%d点", requiredFaith)
	}
	ctx.Game.PushInterrupt(&model.Interrupt{
		Type:     model.InterruptChoice,
		PlayerID: ctx.User.ID,
		Context: map[string]interface{}{
			"choice_type":    "hb_radiant_cannon_side",
			"user_id":        ctx.User.ID,
			"required_faith": requiredFaith,
		},
	})
	ctx.Game.Log(fmt.Sprintf("%s 发动 [圣煌辉光炮]：请选择士气对齐方向", ctx.User.Name))
	return nil
}
