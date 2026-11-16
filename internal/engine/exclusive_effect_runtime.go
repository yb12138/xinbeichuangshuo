// gameflow: 场上效果牌按 FieldHook 结算（中毒等）。

package engine

import (
	"fmt"

	"starcup-engine/internal/model"
)

// RunFieldCardsForHook 按场上牌的结算钩子处理效果牌（如中毒等）。
func (e *GameEngine) RunFieldCardsForHook(p *model.Player, hook model.FieldHook, ctx *model.Context) {
	var remain []*model.FieldCard

	for _, fc := range p.Field {
		if fc.Mode != model.FieldEffect || fc.Hook != hook {
			remain = append(remain, fc)
			continue
		}

		switch fc.Effect {
		case model.EffectPoison:
			e.applyPoisonEffect(p, fc, ctx)
		case model.EffectWeak:
			remain = append(remain, fc)
			continue
		default:
			remain = append(remain, fc)
			continue
		}

		e.State.DiscardPile = append(e.State.DiscardPile, fc.Card)
		e.Log(fmt.Sprintf("[Field] %s 面前的【%s】触发效果并被弃置", p.Name, fc.Card.Name))
	}

	p.Field = remain
}

// applyPoisonEffect 应用中毒效果。
func (e *GameEngine) applyPoisonEffect(p *model.Player, fc *model.FieldCard, ctx *model.Context) {
	sourceID := fc.SourceID
	e.publishTimelineMarker(model.TimelineMarkerPayload{
		PlayerID: p.ID, PlayerName: p.Name, TargetIDs: []string{p.ID},
		NarrativeKind: "field_effect_triggered", VisualKind: "effect_token",
		EffectType: string(model.EffectPoison), FieldCard: fc,
		EffectText: "回合开始 · 中毒触发 · 基础法术伤害 1", Timing: string(model.TimingActionBefore),
	})
	allowCrimsonFaithHeal := sourceID != "" && sourceID == p.ID
	e.AddPendingDamage(model.PendingDamage{
		SourceID:              sourceID,
		TargetID:              p.ID,
		Damage:                1,
		DamageType:            "poison",
		AllowCrimsonFaithHeal: allowCrimsonFaithHeal,
	})
	e.Log(fmt.Sprintf("[Effect] %s 受到中毒伤害", p.Name))
}

func (e *GameEngine) findSourceEffectCard(source *model.Player, effect model.EffectType) (*model.Player, *model.FieldCard) {
	if source == nil {
		return nil, nil
	}
	return e.FindFieldEffectBySource(effect, source.ID)
}

func (e *GameEngine) attachSourceEffectCard(source *model.Player, target *model.Player, effect model.EffectType, card model.Card) error {
	if source == nil || target == nil {
		return fmt.Errorf("放置来源场上牌时角色不存在")
	}
	if card.ID == "" || card.Name == "" {
		return fmt.Errorf("放置来源场上牌时卡牌无效")
	}
	target.AddFieldCard(&model.FieldCard{
		Card:     card,
		OwnerID:  target.ID,
		SourceID: source.ID,
		Mode:     model.FieldEffect,
		Effect:   effect,
		Hook:     model.FieldHookManual,
	})
	return nil
}

func (e *GameEngine) detachSourceEffectCard(source *model.Player, effect model.EffectType) (*model.Player, model.Card, bool) {
	holder, fc := e.findSourceEffectCard(source, effect)
	if holder == nil || fc == nil {
		return nil, model.Card{}, false
	}
	holder.RemoveFieldCard(fc)
	return holder, fc.Card, true
}

func (e *GameEngine) removeExclusiveEffectCard(source *model.Player, effect model.EffectType, restoreCard bool) bool {
	_, card, ok := e.detachSourceEffectCard(source, effect)
	if !ok {
		return false
	}
	if restoreCard && source != nil {
		source.RestoreExclusiveCard(card)
	} else {
		e.State.DiscardPile = append(e.State.DiscardPile, card)
	}
	return true
}
