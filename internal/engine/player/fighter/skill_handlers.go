// gameflow: 格斗家 handler。

package fighter

import (
	"fmt"
	"sort"
	engineplayer "starcup-engine/internal/engine/player"
	"starcup-engine/internal/model"
)

const fighterQiCap = 8

type FighterPsiFieldHandler struct{ engineplayer.BaseHandler }

type FighterChargeStrikeHandler struct{ engineplayer.BaseHandler }

type FighterPsiBulletHandler struct{ engineplayer.BaseHandler }

type FighterHundredDragonHandler struct{ engineplayer.BaseHandler }

type FighterBurstCrashHandler struct{ engineplayer.BaseHandler }

type FighterWarGodDriveHandler struct{ engineplayer.BaseHandler }

func (h *FighterPsiFieldHandler) CanUse(ctx *model.Context) bool {
	if ctx == nil || ctx.EventCtx == nil || ctx.EventCtx.DamageVal == nil {
		return false
	}
	return ctx.DamageTakenPhase() && *ctx.EventCtx.DamageVal > 4
}

// The field limits the bearer's incoming damage; the combat context's target is the damage source.
func (h *FighterPsiFieldHandler) PublicActivationTargets(ctx *model.Context) []string {
	return []string{ctx.User.ID}
}

func (h *FighterPsiFieldHandler) Execute(ctx *model.Context) error {
	if ctx == nil || ctx.EventCtx == nil || ctx.EventCtx.DamageVal == nil || ctx.User == nil || ctx.Game == nil {
		return nil
	}
	if *ctx.EventCtx.DamageVal > 4 {
		*ctx.EventCtx.DamageVal = 4
		ctx.Game.Log(fmt.Sprintf("%s 的 [念气力场] 生效：本次伤害被限制为4", ctx.User.Name))
	}
	return nil
}

func (h *FighterChargeStrikeHandler) CanUse(ctx *model.Context) bool {
	if ctx == nil || ctx.User == nil || ctx.EventCtx == nil {
		return false
	}
	if !ctx.AttackDeclarePhase() {
		return false
	}
	if ctx.EventCtx.AttackInfo != nil && ctx.EventCtx.AttackInfo.CounterInitiator != "" {
		return false
	}
	if engineplayer.HasForm(ctx.User, model.FormFighterHundredDragon) {
		return false
	}
	if engineplayer.GetSkillFlowState(ctx.User, "fighter_attack_start_skill_lock") > 0 {
		return false
	}
	return engineplayer.GetToken(ctx.User, "fighter_qi") < fighterQiCap
}

func (h *FighterChargeStrikeHandler) Execute(ctx *model.Context) error {
	if ctx == nil || ctx.User == nil || ctx.Game == nil {
		return fmt.Errorf("蓄力一击上下文无效")
	}
	if engineplayer.HasForm(ctx.User, model.FormFighterHundredDragon) {
		return fmt.Errorf("百式幻龙拳状态下不能发动蓄力一击")
	}
	if engineplayer.GetToken(ctx.User, "fighter_qi") >= fighterQiCap {
		return fmt.Errorf("斗气已达上限，不能发动蓄力一击")
	}
	qi := engineplayer.AddToken(ctx.User, "fighter_qi", 1, fighterQiCap)
	engineplayer.SetSkillFlowState(ctx.User, "fighter_attack_start_skill_lock", 1)
	engineplayer.SetSkillFlowState(ctx.User, "fighter_charge_pending", 1)
	ctx.Game.ApplyNextAttackDamageRule(ctx.User.ID, "fighter_charge_attack_bonus", "fighter_charge_strike", 1, model.RuleLifeThisEffectChain)
	ctx.Game.Log(fmt.Sprintf("%s 发动 [蓄力一击]：斗气+1（当前%d），本次攻击伤害额外+1；若未命中将按斗气自伤", ctx.User.Name, qi))
	return nil
}

func (h *FighterPsiBulletHandler) CanUse(ctx *model.Context) bool {
	if ctx == nil || ctx.User == nil || ctx.Game == nil || ctx.EventCtx == nil {
		return false
	}
	if ctx.Timing != model.TimingActionEnd {
		return false
	}
	if ctx.EventCtx.ActionType != model.ActionMagic {
		return false
	}
	if engineplayer.GetToken(ctx.User, "fighter_qi") >= fighterQiCap {
		return false
	}
	for _, p := range ctx.Game.GetAllPlayers() {
		if p != nil && p.Camp != ctx.User.Camp {
			return true
		}
	}
	return false
}

func (h *FighterPsiBulletHandler) Execute(ctx *model.Context) error {
	if ctx == nil || ctx.User == nil || ctx.Game == nil {
		return fmt.Errorf("念弹上下文无效")
	}
	if engineplayer.GetToken(ctx.User, "fighter_qi") >= fighterQiCap {
		return fmt.Errorf("斗气已达上限，不能发动念弹")
	}
	targetIDs := make([]string, 0)
	for _, p := range ctx.Game.GetAllPlayers() {
		if p == nil || p.Camp == ctx.User.Camp {
			continue
		}
		targetIDs = append(targetIDs, p.ID)
	}
	if len(targetIDs) == 0 {
		return nil
	}
	qi := engineplayer.AddToken(ctx.User, "fighter_qi", 1, fighterQiCap)
	ctx.Game.PushInterrupt(&model.Interrupt{
		Type:     model.InterruptChoice,
		PlayerID: ctx.User.ID,
		Context: map[string]interface{}{
			"choice_type": "fighter_psi_bullet_target",
			"user_id":     ctx.User.ID,
			"target_ids":  targetIDs,
		},
	})
	ctx.Game.Log(fmt.Sprintf("%s 发动 [念弹]：斗气+1（当前%d），请选择目标对手", ctx.User.Name, qi))
	return nil
}

func (h *FighterHundredDragonHandler) CanUse(ctx *model.Context) bool {
	if ctx == nil || ctx.User == nil {
		return false
	}
	if engineplayer.GetToken(ctx.User, "fighter_qi") < 3 || ctx.Game == nil {
		return false
	}
	for _, p := range ctx.Game.GetAllPlayers() {
		if p != nil && p.Camp != ctx.User.Camp {
			return true
		}
	}
	return false
}

func (h *FighterHundredDragonHandler) Execute(ctx *model.Context) error {
	if ctx == nil || ctx.User == nil || ctx.Game == nil {
		return fmt.Errorf("百式幻龙拳上下文无效")
	}
	if engineplayer.GetToken(ctx.User, "fighter_qi") < 3 {
		return fmt.Errorf("斗气不足3，无法发动百式幻龙拳")
	}
	targetIDs := make([]string, 0)
	lockedID := ""
	if engineplayer.HasForm(ctx.User, model.FormFighterHundredDragon) {
		// 已在百式状态下再次启动：只能指定上一个目标。
		if holder := findHundredDragonLockHolder(ctx.Game, ctx.User); holder != nil {
			lockedID = holder.ID
		}
	}
	for _, p := range ctx.Game.GetAllPlayers() {
		if p == nil || p.Camp == ctx.User.Camp {
			continue
		}
		if lockedID != "" && p.ID != lockedID {
			continue
		}
		targetIDs = append(targetIDs, p.ID)
	}
	if len(targetIDs) == 0 {
		return fmt.Errorf("百式幻龙拳没有可锁定的敌方目标")
	}
	// 移除斗气、横置等效果放到选定锁定目标之后结算：选目标这一步可以取消，
	// 取消时由通用退费机制回滚本回合发动次数（此时尚未产生任何效果）。
	ctx.Game.PushInterrupt(&model.Interrupt{
		Type:     model.InterruptChoice,
		PlayerID: ctx.User.ID,
		Context: map[string]interface{}{
			"choice_type":   "fighter_hundred_dragon_target",
			"user_id":       ctx.User.ID,
			"target_ids":    targetIDs,
			"waiting_phase": model.TurnStageActionExecution,
		},
	})
	ctx.Game.Log(fmt.Sprintf("%s 发动 [百式幻龙拳]，请选择锁定目标", ctx.User.Name))
	return nil
}

func (h *FighterBurstCrashHandler) CanUse(ctx *model.Context) bool {
	if ctx == nil || ctx.User == nil || ctx.EventCtx == nil {
		return false
	}
	if !ctx.AttackDeclarePhase() {
		return false
	}
	if ctx.EventCtx.AttackInfo != nil && ctx.EventCtx.AttackInfo.CounterInitiator != "" {
		return false
	}
	if engineplayer.GetSkillFlowState(ctx.User, "fighter_attack_start_skill_lock") > 0 {
		return false
	}
	return engineplayer.GetToken(ctx.User, "fighter_qi") > 0
}

func (h *FighterBurstCrashHandler) Execute(ctx *model.Context) error {
	if ctx == nil || ctx.User == nil || ctx.Game == nil {
		return fmt.Errorf("气绝崩击上下文无效")
	}
	if engineplayer.GetToken(ctx.User, "fighter_qi") <= 0 {
		return fmt.Errorf("斗气不足，无法发动气绝崩击")
	}
	qi := engineplayer.AddToken(ctx.User, "fighter_qi", -1, fighterQiCap)
	engineplayer.SetSkillFlowState(ctx.User, "fighter_attack_start_skill_lock", 2)
	engineplayer.SetSkillFlowState(ctx.User, "fighter_qiburst_force_no_counter", 1)
	if ctx.EventCtx != nil && ctx.EventCtx.AttackInfo != nil {
		ctx.EventCtx.AttackInfo.CanBeResponded = false
	}
	// 文案"……本次攻击对方无法应战，然后对自己造成X点法术伤害"：
	// 自伤要等本次攻击结算完（命中则攻击伤害结算后，未命中则未命中时）再入队，见 burstCrashSelfDamageHook。
	engineplayer.SetSkillFlowState(ctx.User, "fighter_burst_crash_self_damage", qi)
	ctx.Game.Log(fmt.Sprintf("%s 发动 [气绝崩击]：移除1斗气（剩余%d），本次攻击不可应战，攻击结算后对自己造成%d点法术伤害", ctx.User.Name, qi, qi))
	return nil
}

func (h *FighterWarGodDriveHandler) CanUse(ctx *model.Context) bool {
	return engineplayer.CanPayCrystalLike(ctx, 1)
}

func (h *FighterWarGodDriveHandler) Execute(ctx *model.Context) error {
	if ctx == nil || ctx.User == nil || ctx.Game == nil {
		return fmt.Errorf("斗神天驱上下文无效")
	}
	// CostCrystal 已在 ConfirmStartupSkillAction 由框架统一扣减（见 skill definition CostCrystal: 1）
	if len(ctx.User.Hand) > 3 {
		ctx.Game.PushInterrupt(&model.Interrupt{
			Type:     model.InterruptChoice,
			PlayerID: ctx.User.ID,
			Context: map[string]interface{}{
				"choice_type":                 "system_discard_cards",
				"discard_subflow":             true,
				"flow_continuation_role_id":   "fighter",
				"flow_continuation_player_id": ctx.User.ID,
				"flow_continuation_skill_id":  "fighter_war_god_drive",
				"discard_down_to":             3,
				"stay_in_turn":                true,
				"prompt":                      "【斗神天驱】请选择需要弃置的手牌：",
			},
		})
		ctx.Game.Log(fmt.Sprintf("%s 发动 [斗神天驱]：请先弃置手牌至3张", ctx.User.Name))
		return nil
	}
	ctx.Game.Heal(ctx.User.ID, 2)
	ctx.Game.Log(fmt.Sprintf("%s 发动 [斗神天驱]：手牌无需弃置，获得2点治疗", ctx.User.Name))
	return nil
}

// Helper functions

// 工具：为了避免不同阶段删除手牌导致索引错乱，批量删除时统一按降序处理。
func removeHandByIndices(p *model.Player, indices []int) []model.Card {
	sort.Sort(sort.Reverse(sort.IntSlice(indices)))
	var out []model.Card
	for _, i := range indices {
		if i < 0 || i >= len(p.Hand) {
			continue
		}
		out = append(out, p.Hand[i])
		p.Hand = append(p.Hand[:i], p.Hand[i+1:]...)
	}
	return out
}
