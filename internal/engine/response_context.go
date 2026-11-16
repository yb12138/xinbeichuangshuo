package engine

import (
	"starcup-engine/internal/engine/core/runtimeutil"
	"starcup-engine/internal/model"
)

func presentationInt(v int) *int { return &v }

func (e *GameEngine) awaitedCombatPlay(p *model.Prompt) *model.CombatPlayRef {
	if e.State == nil {
		return nil
	}
	if ctx := p.ResponseContext; ctx != nil {
		switch ctx.Kind {
		case "attack", "magic_missile":
			return &model.CombatPlayRef{Kind: ctx.Kind, SourceID: ctx.SourceID, TargetID: ctx.TargetID}
		case "heal":
			// Damage from other spells or skills can involve the same two
			// players; only keep a public attack or an actual missile hit.
			if len(e.State.PendingDamageQueue) == 0 {
				return nil
			}
			pd := e.State.PendingDamageQueue[0]
			if pd.Card == nil || pd.SourceID != ctx.SourceID || pd.TargetID != ctx.TargetID {
				return nil
			}
			if pd.DamageType == model.AttackDamage {
				return &model.CombatPlayRef{Kind: "attack", SourceID: pd.SourceID, TargetID: pd.TargetID}
			}
			if pd.DamageType == model.MagicDamage && pd.Card.Type == model.CardTypeMagic && pd.Card.Name == "魔弹" {
				return &model.CombatPlayRef{Kind: "magic_missile", SourceID: pd.SourceID, TargetID: pd.TargetID}
			}
		}
	}
	intr := e.State.PendingInterrupt
	if intr == nil || intr.Type != model.InterruptResponseSkill || intr.PlayerID != p.PlayerID {
		return nil
	}
	ctx, _ := intr.Context.(*model.Context)
	if data, ok := intr.Context.(map[string]interface{}); ok {
		ctx, _ = data["user_ctx"].(*model.Context)
	}
	if ctx != nil && ctx.EventCtx != nil {
		ev := ctx.EventCtx
		switch ctx.Timing {
		case model.TimingAttackResponse:
			return &model.CombatPlayRef{Kind: "attack", SourceID: ev.SourceID, TargetID: ev.TargetID}
		case model.TimingMagicMissileResponseSkill:
			return &model.CombatPlayRef{Kind: "magic_missile", SourceID: ev.SourceID, TargetID: ev.TargetID}
		}
	}
	return nil
}

// decorateResponseContext uses live rule objects, never labels or prose.
func (e *GameEngine) decorateResponseContext(p *model.Prompt) {
	if p == nil || e.State == nil || p.ResponseContext != nil {
		return
	}
	if p.Presentation != nil && p.Presentation.Kind == model.PresentationResponse {
		if p.Presentation.Layout == "magic_missile" && e.State.MagicBulletChain != nil {
			c := e.State.MagicBulletChain
			r := &model.ResponseContext{Kind: "magic_missile", DamageStatus: "current", SourceID: c.SourcePlayerID, TargetID: c.TargetID, Damage: presentationInt(c.CurrentDamage), CurrentDamage: presentationInt(c.CurrentDamage), DamageType: string(model.MagicDamage), Direction: "default", NextTargetID: e.findNextMagicBulletTarget(c.TargetID)}
			if c.Reverse {
				r.Direction = "reverse"
			}
			if t := e.State.Players[c.TargetID]; t != nil {
				r.HasShield = t.HasFieldEffect(model.EffectShield)
			}
			e.annotateHealingRestriction(r, &model.PendingDamage{SourceID: r.SourceID, TargetID: r.TargetID, DamageType: model.MagicDamage})
			p.ResponseContext = r
		} else if len(e.State.CombatStack) > 0 {
			c := e.State.CombatStack[len(e.State.CombatStack)-1]
			r := &model.ResponseContext{Kind: "attack", DamageStatus: "declared", SourceID: c.AttackerID, TargetID: c.TargetID, DamageType: string(model.AttackDamage), AttackElement: p.AttackElement, AttackFaction: p.AttackFaction, ForcedHit: c.IsForcedHit, CannotCounter: !e.canUseCounter(&c), IgnoreShield: c.IgnoreShield || c.HasInterceptTag(model.CombatInterceptIgnoreHolyShield)}
			if c.Card != nil {
				r.Damage = presentationInt(c.Card.Damage)
			}
			if t := e.State.Players[c.TargetID]; t != nil {
				r.HasShield = e.HasUsableShieldForCombat(t, c)
			}
			e.annotateHealingRestriction(r, &model.PendingDamage{SourceID: r.SourceID, TargetID: r.TargetID, DamageType: model.AttackDamage})
			p.ResponseContext = r
		}
	}
	if e.State.PendingInterrupt == nil {
		return
	}
	data, ok := e.State.PendingInterrupt.Context.(map[string]interface{})
	if !ok {
		return
	}
	if data["choice_type"] == "heal" && len(e.State.PendingDamageQueue) > 0 {
		pd := e.State.PendingDamageQueue[0]
		max := runtimeutil.ToIntContextValue(data["max_heal"])
		r := &model.ResponseContext{Kind: "heal", DamageStatus: "before_heal", SourceID: pd.SourceID, TargetID: pd.TargetID, Damage: presentationInt(pd.Damage), DamageType: string(pd.DamageType), HealMax: presentationInt(max)}
		if t := e.State.Players[pd.TargetID]; t != nil {
			r.HealAvailable = presentationInt(t.Heal)
		}
		p.ResponseContext = r
	}
}

func (e *GameEngine) notifyResolvedSettlement(result model.SettlementResult) {
	result.Status = "resolved"
	e.publishTimelineMarker(model.TimelineMarkerPayload{PlayerID: result.SourceID, TargetIDs: []string{result.TargetID}, NarrativeKind: "settlement_resolved", VisualKind: "none", Settlement: &result})
}

func (e *GameEngine) annotateHealingRestriction(r *model.ResponseContext, pd *model.PendingDamage) {
	if t := e.State.Players[pd.TargetID]; t != nil {
		r.HealAvailable = presentationInt(t.Heal)
		if t.Heal <= 0 {
			r.HealDisabledReason = "没有可用治疗"
		}
	}
	for _, entry := range roleRegistry.Entries() {
		if entry.HealingRestriction != nil {
			if reason := entry.HealingRestriction(e.State.Players, pd); reason != "" {
				r.HealDisabledReason = reason
				r.HealMax = presentationInt(0)
				return
			}
		}
	}
	if pd.IgnoreHeal {
		r.HealDisabledReason = "本次伤害无法使用治疗抵御"
		r.HealMax = presentationInt(0)
	}
}
