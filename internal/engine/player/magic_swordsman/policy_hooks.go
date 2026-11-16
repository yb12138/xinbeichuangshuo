// gameflow: 魔剑士策略 Hook 声明式注册。

package magic_swordsman

import (
	engineplayer "starcup-engine/internal/engine/player"
	"starcup-engine/internal/model"
)

// darkElementResponseHook 暗元素响应策略。
// 非魔剑士玩家面对暗元素攻击时，攻击标记为不可响应。
func darkElementResponseHook(rt engineplayer.HookRuntime, ctx engineplayer.TimingHookContext) engineplayer.TimingHookResult {
	req := ctx.CombatRequest
	if req == nil || req.Card == nil || req.Card.Element != model.ElementDark {
		return engineplayer.TimingHookResult{}
	}

	// 检查目标是否是魔剑士且可以使用暗影抗拒
	target := rt.GetPlayer(req.TargetID)
	currentTurnPlayerID := rt.CurrentTurnPlayerID()

	// 如果目标是魔剑士且可以使用暗影抗拒，则不拦截
	if target != nil && CanUseShadowRejectResponse(target, currentTurnPlayerID) {
		return engineplayer.TimingHookResult{}
	}

	// 标记攻击为不可响应
	req.SetInterceptTag(model.CombatInterceptUnrespondable)
	return engineplayer.TimingHookResult{Handled: true}
}

// The same rule is queried while building private prompts and while validating a command.
func isShadowRejectCounter(rt engineplayer.HookRuntime, player *model.Player, card *model.Card) bool {
	return card != nil && card.Type == model.CardTypeMagic && card.Name == "魔弹" &&
		CanUseShadowRejectResponse(player, rt.CurrentTurnPlayerID())
}

func shadowRejectMagicBulletHook(rt engineplayer.HookRuntime, ctx engineplayer.TimingHookContext) engineplayer.TimingHookResult {
	if ctx.CombatRequest == nil || !isShadowRejectCounter(rt, ctx.Player, ctx.CounterCard) {
		return engineplayer.TimingHookResult{}
	}
	return engineplayer.TimingHookResult{Handled: true, Card: *ctx.CounterCard}
}

// Only the committed counter has revealed the missile and the chosen recipient.
func shadowRejectCounterResolved(rt engineplayer.HookRuntime, ctx engineplayer.TimingHookContext) engineplayer.TimingHookResult {
	if !isShadowRejectCounter(rt, ctx.Player, ctx.CounterCardPtr) {
		return engineplayer.TimingHookResult{}
	}
	engineplayer.NotifySkillActivated(rt, ctx.Player, ctx.Player.ID, "ms_shadow_reject", ctx.TargetID)
	rt.Log("[Combat] " + ctx.Player.Name + " 触发[暗影抗拒]：非自己行动阶段使用【魔弹】应战")
	return engineplayer.TimingHookResult{}
}
