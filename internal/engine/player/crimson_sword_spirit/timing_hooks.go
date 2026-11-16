// gameflow: 血色剑灵 Timing Hook 实现。

package crimson_sword_spirit

import (
	"fmt"

	"starcup-engine/internal/engine/player"
	"starcup-engine/internal/model"
)

// afterApplyHook 伤害应用后重置血色屏障锁定。
func afterApplyHook(rt player.HookRuntime, ctx player.TimingHookContext) player.TimingHookResult {
	target := rt.GetPlayers()[ctx.TargetID]
	if target == nil {
		return player.TimingHookResult{}
	}
	player.EnsurePlayerSkillFlowState(target)
	target.TurnState.SkillFlowState["css_blood_barrier_lock"] = 0
	return player.TimingHookResult{}
}

// healResistHook 血蔷薇庭院：场上效果在场期间，所有伤害均不可被治疗抵伤。
func healingRestriction(players map[string]*model.Player, pd *model.PendingDamage) string {
	if pd == nil {
		return ""
	}
	for _, p := range players {
		if p == nil || !player.IsCharacter(p, "crimson_sword_spirit") {
			continue
		}
		for _, fc := range p.Field {
			if fc != nil && fc.Mode == model.FieldEffect && fc.Effect == model.EffectRoseCourtyard {
				return "血蔷薇庭院：所有治疗暂时无法抵伤"
			}
		}
	}
	return ""
}
func healResistHook(rt player.HookRuntime, ctx player.TimingHookContext) player.TimingHookResult {
	if ctx.PendingDamage != nil && !ctx.PendingDamage.IgnoreHeal && healingRestriction(rt.GetPlayers(), ctx.PendingDamage) != "" {
		ctx.PendingDamage.IgnoreHeal = true
	}
	return player.TimingHookResult{}
}

// turnEndHook 回合结束：血蔷薇庭院移回专属卡区。
func turnEndHook(rt player.HookRuntime, ctx player.TimingHookContext) player.TimingHookResult {
	p := rt.GetPlayer(ctx.SourceID)
	if p == nil || !rt.IsCharacter(p, "crimson_sword_spirit") {
		return player.TimingHookResult{}
	}
	hasCourtyard := false
	for _, fc := range p.Field {
		if fc != nil && fc.Mode == model.FieldEffect && fc.Effect == model.EffectRoseCourtyard {
			hasCourtyard = true
			break
		}
	}
	if !hasCourtyard {
		return player.TimingHookResult{}
	}
	// 鲜血上限始终为 3；散华轮舞宝石分支留下的超额鲜血（最高 4）不在回合结束时截回。
	p.Tokens["css_blood_cap"] = 3
	if rt.RemoveExclusiveEffectCard(p, model.EffectRoseCourtyard, true) {
		rt.Log(fmt.Sprintf("%s 的 [血蔷薇庭院] 回合结束移回专属卡区", p.Name))
	} else {
		rt.Log(fmt.Sprintf("%s 的 [血蔷薇庭院] 回合结束失效", p.Name))
	}
	return player.TimingHookResult{}
}
