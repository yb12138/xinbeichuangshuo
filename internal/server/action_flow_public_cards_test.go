package server

import (
	"encoding/json"
	"strings"
	"testing"

	"starcup-engine/internal/model"
)

func TestSkillPublicCardsRequireExactRevealsAndKeepCopiesInOrder(t *testing.T) {
	trigger := model.Card{ID: "arrow", Name: "雷光斩", Type: model.CardTypeAttack, Element: model.ElementThunder, Faction: "技", ExclusiveSkill1: "精准射击", Damage: 2}
	cost := model.Card{ID: "first", Name: "火焰斩", Type: model.CardTypeAttack, Description: "一号印刷说明"}
	second := cost
	second.ID = "second"
	cause := &model.Cause{ID: "cast", OwnerID: "p1", SkillID: "shot", TriggerCardID: trigger.ID}
	events := []TimelineEvent{
		{EventID: 1, ActionID: "a", SkillID: "shot", GameplayType: "skill_activated", ActorUserID: "p1", Cause: cause},
		{EventID: 2, ActionID: "a", VisualKind: "card", ActorUserID: "p1", CardRole: "attack", Cards: []model.Card{trigger}, Hidden: true},
		{EventID: 3, ActionID: "a", VisualKind: "card", ActorUserID: "p1", CardRole: "discard", Cards: []model.Card{trigger}, Visibility: "private", Cause: cause},
		{EventID: 4, ActionID: "a", VisualKind: "card", ActorUserID: "p1", CardRole: "attack", TargetUserIDs: []string{"p2"}, Cards: []model.Card{trigger}},
		{EventID: 5, ActionID: "a", VisualKind: "card", ActorUserID: "p2", CardRole: "discard", Cards: []model.Card{cost, second}, Cause: cause},
	}
	before := buildActionFlow(events[:3], nil)
	if cards := skillNodes(*before, "shot")[0].PublicCards; len(cards) != 0 {
		t.Fatalf("published a private/unplayed card: %+v", cards)
	}
	raw, _ := json.Marshal(before)
	if strings.Contains(string(raw), trigger.ExclusiveSkill1) || strings.Contains(string(raw), trigger.ID) {
		t.Fatalf("private trigger id or face leaked on wire: %s", raw)
	}
	for _, f := range []ActionFlowDTO{buildLiveActionFlows(events[:4], events[4], nil)[0], buildReplayActionFlows(events, nil)[0]} {
		n := skillNodes(f, "shot")[0]
		c := n.PublicCards
		if len(c) != 3 || c[0].Reason != "trigger" || c[0].Card != trigger || c[1].Card != cost || c[2].Card != second || c[1].ActorUserID != "p2" || c[1].Reason != "discard" || c[1].Position != 0 || c[2].Position != 1 || c[1].EventID != c[2].EventID {
			t.Fatalf("incorrect causal cards: %+v", c)
		}
	}
}

func TestEffectiveCounterNeverOverwritesPrintAndVirtualNamesHaveNoFace(t *testing.T) {
	card := model.Card{ID: "bullet", Name: "魔弹", Type: model.CardTypeMagic, Element: model.ElementWater, Damage: 2, Description: "印刷"}
	converted := card
	converted.Type = model.CardTypeAttack
	final := converted
	final.Damage = 1
	cause := &model.Cause{ID: "own", OwnerID: "p2", SkillID: "ms_shadow_reject", TriggerCardID: card.ID}
	events := []TimelineEvent{
		{EventID: 1, ActionID: "a", ActorUserID: "p2", VisualKind: "card", CardRole: "counter", TargetUserIDs: []string{"p3"}, Cards: []model.Card{card}, EffectiveCard: &converted},
		{EventID: 2, ActionID: "a", ActorUserID: "p2", GameplayType: "skill_activated", SkillID: "ms_shadow_reject", Cause: cause},
		{EventID: 3, ActionID: "a", ActorUserID: "p2", TargetUserIDs: []string{"p3"}, NarrativeKind: "combat_declared", CardRole: "attack", EffectiveCard: &final},
		{EventID: 4, ActionID: "a", ActorUserID: "p4", TargetUserIDs: []string{"p3"}, NarrativeKind: "combat_declared", CardRole: "attack", Cards: []model.Card{{ID: "virtual", Name: "火焰斩", Type: model.CardTypeAttack}}},
	}
	f := buildActionFlow(events, nil)
	n := skillNodes(*f, "ms_shadow_reject")[0]
	if len(n.PublicCards) != 1 || n.PublicCards[0].Card != card || n.PublicCards[0].EffectiveCard == nil || *n.PublicCards[0].EffectiveCard != final {
		t.Fatalf("missing printed/effective split: %+v", n.PublicCards)
	}
	found := false
	for _, edge := range f.Edges {
		if edge.FromUserID == "p4" {
			found = true
			if len(edge.PublicCards) != 0 || !edge.VirtualCard {
				t.Fatalf("virtual attack has a face: %+v", edge)
			}
		}
	}
	if !found {
		t.Fatal("missing virtual attack")
	}
}

func TestPublicExclusivePlacementDeduplicatesMarkerRevealAndDeltaWithoutCover(t *testing.T) {
	card := model.Card{ID: "starter-p1-five_elements_bind", Name: "五系束缚", Type: model.CardTypeMagic, Element: model.ElementLight, ExclusiveChar1: "sealer", ExclusiveSkill1: "五系束缚"}
	cause := &model.Cause{OwnerID: "p1", ID: "cast", SkillID: "five_elements_bind"}
	fc := &model.FieldCard{Mode: model.FieldEffect, OwnerID: "p2", SourceID: "p1", Card: card}
	hidden := &model.FieldCard{Mode: model.FieldCover, Card: model.Card{ID: "secret", Name: "hidden"}}
	history := []TimelineEvent{
		{EventID: 1, ActionID: "a", SkillID: cause.SkillID, ActorUserID: "p1", NarrativeKind: "skill_declared", Cause: cause},
		{EventID: 3, ActionID: "a", NarrativeKind: "field_effect_applied", FieldCard: fc, Cause: cause},
		{EventID: 4, ActionID: "a", Deltas: []TimelineDelta{{Type: "field_card_added", FieldCard: fc}, {Type: "field_card_added", FieldCard: hidden}}, Cause: cause},
	}
	for _, events := range [][]TimelineEvent{history, append([]TimelineEvent{{EventID: 2, ActionID: "a", ActorUserID: "p1", VisualKind: "card", CardRole: "field_effect", Cards: []model.Card{card}, Cause: cause}}, history...)} {
		f := buildActionFlow(events, nil)
		items := skillNodes(*f, cause.SkillID)[0].PublicCards
		if len(items) != 1 || items[0].Reason != "place" || items[0].Card != card || items[0].ActorUserID != "p1" {
			t.Fatalf("expected one exposed exclusive, got %+v", items)
		}
	}
}
