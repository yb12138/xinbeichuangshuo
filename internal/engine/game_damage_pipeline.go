// gameflow: 伤害管线公共步骤（若存在）。

package engine

import (
	"fmt"

	"starcup-engine/internal/model"
)

// AddPendingDamage 将延迟伤害添加到队列
func (e *GameEngine) AddPendingDamage(pd model.PendingDamage) {
	e.stampPendingDamageCause(&pd)
	e.State.PendingDamageQueue = append(e.State.PendingDamageQueue, pd)
	e.Log(fmt.Sprintf("[System] 延迟伤害已添加: Source: %s, Target: %s, Damage: %d, Type: %s",
		pd.SourceID, pd.TargetID, pd.Damage, pd.DamageType))
	e.dispatchDamageRulebookTiming(model.TimingDamageSourceDeal, &pd)

	if !e.isDamageResolutionActive() {
		if e.State.ReturnTurnStage == "" && e.State.ReturnCombatStage == model.CombatStageNone && e.State.ReturnSubflow == model.SubflowNone {
			if point := e.CurrentChoiceResumePoint(); hasChoiceResumePoint(point) {
				e.setReturnPoint(point)
			}
		}
		e.enterDamageResolution(nil)
	}
}

// AddPendingDamageFront 将延迟伤害插入队列头部（用于“必须先结算”的伤害）。
func (e *GameEngine) AddPendingDamageFront(pd model.PendingDamage) {
	e.stampPendingDamageCause(&pd)
	e.State.PendingDamageQueue = append([]model.PendingDamage{pd}, e.State.PendingDamageQueue...)
	e.Log(fmt.Sprintf("[System] 延迟伤害已前插: Source: %s, Target: %s, Damage: %d, Type: %s",
		pd.SourceID, pd.TargetID, pd.Damage, pd.DamageType))
	e.dispatchDamageRulebookTiming(model.TimingDamageSourceDeal, &pd)

	if !e.isDamageResolutionActive() {
		if e.State.ReturnTurnStage == "" && e.State.ReturnCombatStage == model.CombatStageNone && e.State.ReturnSubflow == model.SubflowNone {
			if point := e.CurrentChoiceResumePoint(); hasChoiceResumePoint(point) {
				e.setReturnPoint(point)
			}
		}
		e.enterDamageResolution(nil)
	}
}

// ProcessPendingDamages 处理伤害队列中的所有伤害
// 返回 true 如果产生了中断需要暂停 Drive
func (e *GameEngine) ProcessPendingDamages() bool {
	for len(e.State.PendingDamageQueue) > 0 {
		var stop, skip bool
		e.withCause(e.State.PendingDamageQueue[0].Cause, func() {
			stop, skip = e.processHeadPendingDamage()
		})
		if stop {
			return true
		}
		if skip {
			continue
		}
	}
	return false
}

// processHeadPendingDamage 结算队首伤害一步；stop=需暂停 Drive，skip=队首已移除继续下一条。
func (e *GameEngine) processHeadPendingDamage() (stop, skip bool) {
	// 伤害流水线固定顺序：
	// 1) 攻击命中链 -> 2) 承伤前规则 -> 3) 承伤触发 -> 4) 扣血前规则 -> 5) 扣血 -> 6) 结算后规则。
	pd := &e.State.PendingDamageQueue[0]

	// 如果有待处理的中断，暂停处理等待中断完成
	if e.State.PendingInterrupt != nil {
		return true, false
	}

	if e.processPendingAttackHit(pd) {
		return true, false
	}
	if e.removePendingDamageIfAttackMissed(pd) {
		return false, true
	}
	if e.processPendingDamageBeforeApply(pd) {
		return true, false
	}

	resolved := e.applyAndPopPendingDamage(pd)
	if e.applyDamageResolvedRules(&resolved) {
		return true, false
	}
	// 结算后若产生新中断（如爆牌/后续技能选择），暂停 Drive。
	if e.State.PendingInterrupt != nil {
		return true, false
	}
	return false, false
}

func (e *GameEngine) removePendingDamageIfAttackMissed(pd *model.PendingDamage) bool {
	if pd == nil || !pd.HasCheck(model.PendingDamageCheckAttackMissResolved) {
		return false
	}
	e.State.PendingDamageQueue = e.State.PendingDamageQueue[1:]
	return true
}

func (e *GameEngine) processPendingDamageBeforeApply(pd *model.PendingDamage) bool {
	// 承伤前统一阶段：角色规则通过 hooks 注入，主流程不写角色特判。
	if e.dispatchDamageRulebookTimingOnce(model.TimingDamageTargetBefore, pd, pendingDamageCheckTimingDamageTargetBefore) {
		return true
	}
	if e.applyDamageTargetBeforeRules(pd) {
		return true
	}
	if e.dispatchPendingDamageTaken(pd) {
		return true
	}
	if e.applyDamageAfterTakenRules(pd) {
		return true
	}
	if e.dispatchDamageRulebookTimingOnce(model.TimingHealBefore, pd, pendingDamageCheckTimingHealBefore) {
		return true
	}
	if e.resolvePendingDamageHealChoice(pd) {
		return true
	}
	if e.dispatchDamageRulebookTimingOnce(model.TimingDamageApplied, pd, pendingDamageCheckTimingDamageApplied) {
		return true
	}
	if e.applyDamageAppliedRules(pd) {
		return true
	}
	if e.applyDamageTakenRules(pd) {
		return true
	}
	return false
}

func (e *GameEngine) applyAndPopPendingDamage(pd *model.PendingDamage) model.PendingDamage {
	if pd.Damage < 0 {
		pd.Damage = 0
	}
	settlement := model.SettlementResult{Kind: "damage", SourceID: pd.SourceID, TargetID: pd.TargetID, FinalDamage: presentationInt(pd.Damage), DamageBeforeHeal: pd.PresentationDamageBeforeHeal, HealUsed: pd.PresentationHealUsed, DamageType: string(pd.DamageType)}
	if pd.Damage == 0 {
		settlement.ActualDraw = presentationInt(0)
	}
	e.notifyResolvedSettlement(settlement)
	target := e.State.Players[pd.TargetID]
	source := e.State.Players[pd.SourceID]
	if target != nil && pd.Damage > 0 {
		if pd.DamageType == model.AttackDamage && source != nil {
			e.NotifyActionStep(fmt.Sprintf("总共对%s造成%d点伤害", model.GetPlayerDisplayName(target), pd.Damage))
		}
		e.NotifyDamageDealt(pd.SourceID, pd.TargetID, pd.Damage, pd.DamageType)
	}
	if target != nil {
		// 扣血/摸牌等基础结算
		e.applyDamageWithOptions(target, pd.Damage, pd.DamageType, pd.CapDrawToHandLimit, pd.SourceID, pd.SourceSkillID, pd.OverflowMoraleLossFixed, pd.NoMoraleLoss)
		// 扣血后角色/状态清理由 hooks 注入。
		e.applyDamageAfterApplyRules(pd, target)
	}

	resolved := *pd
	e.State.PendingDamageQueue = e.State.PendingDamageQueue[1:]
	e.dispatchDamageRulebookTiming(model.TimingDamageResolved, &resolved)
	return resolved
}
