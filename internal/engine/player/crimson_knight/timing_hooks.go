// gameflow: 红莲骑士 Timing Hook 实现。

package crimson_knight

import (
	"fmt"

	engineplayer "starcup-engine/internal/engine/player"
	"starcup-engine/internal/model"
)

// healResistHook 红莲骑士：仅允许"腥红信仰白名单"中的自伤使用治疗抵御。
// 非自伤 或 未在腥红信仰白名单中的自伤，设置 IgnoreHeal = true。
func healingRestriction(players map[string]*model.Player, pd *model.PendingDamage) string {
	if pd == nil {
		return ""
	}
	p := players[pd.TargetID]
	if p == nil || !engineplayer.IsCharacter(p, "crimson_knight") {
		return ""
	}
	if pd.SourceID == p.ID && pd.AllowCrimsonFaithHeal {
		return ""
	}
	return "腥红信仰：治疗仅能抵御允许的自身伤害"
}
func healResistHook(rt engineplayer.HookRuntime, ctx engineplayer.TimingHookContext) engineplayer.TimingHookResult {
	if ctx.PendingDamage != nil && !ctx.PendingDamage.IgnoreHeal && healingRestriction(rt.GetPlayers(), ctx.PendingDamage) != "" {
		ctx.PendingDamage.IgnoreHeal = true
	}
	return engineplayer.TimingHookResult{}
}

// turnEndHook 回合结束：热血沸腾形态退场。
func turnEndHook(rt engineplayer.HookRuntime, ctx engineplayer.TimingHookContext) engineplayer.TimingHookResult {
	p := rt.GetPlayer(ctx.SourceID)
	if p == nil || !rt.IsCharacter(p, "crimson_knight") {
		return engineplayer.TimingHookResult{}
	}
	if !rt.HasForm(p, model.FormCrimsonKnightHotBlooded) {
		return engineplayer.TimingHookResult{}
	}
	defer rt.PoseChangeGuard()
	engineplayer.ClearForm(p, model.FormCrimsonKnightHotBlooded)
	engineplayer.NotifySkillActivated(rt, p, p.ID, "crk_hot_blood", p.ID)
	rt.Heal(p.ID, 2)
	rt.Log(fmt.Sprintf("%s 回合结束脱离 [热血沸腾形态]，获得2点治疗", p.Name))
	return engineplayer.TimingHookResult{}
}

// moraleLossHook 红莲骑士：伤害导致士气下降时，强制进入热血沸腾形态。
func moraleLossHook(rt engineplayer.HookRuntime, ctx engineplayer.TimingHookContext) engineplayer.TimingHookResult {
	if !ctx.FromDamageDraw || ctx.MoraleLoss <= 0 {
		return engineplayer.TimingHookResult{}
	}
	victim := rt.GetPlayer(ctx.TargetID)
	if victim == nil || !engineplayer.IsCharacter(victim, "crimson_knight") {
		return engineplayer.TimingHookResult{}
	}
	if engineplayer.HasForm(victim, model.FormCrimsonKnightHotBlooded) {
		return engineplayer.TimingHookResult{}
	}
	defer rt.PoseChangeGuard()
	engineplayer.SetForm(victim, model.FormCrimsonKnightHotBlooded)
	engineplayer.NotifySkillActivated(rt, victim, victim.ID, "crk_hot_blood", victim.ID)
	rt.Log(fmt.Sprintf("%s 的 [热血沸腾] 触发，进入热血沸腾形态", victim.Name))
	return engineplayer.TimingHookResult{}
}
