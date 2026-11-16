package server

import (
	"testing"

	"starcup-engine/internal/model"
)

// The counter is announced during the old combat. The empty declaration and
// separate take step use its new combat id, while the card keeps its old edge.
func TestVerdictFollowsCounterCardAndTheFirstAttackDamage(t *testing.T) {
	actor, target := "b", "c"
	event := func(id int64, source, target, combat, kind, phase string) TimelineEvent {
		return TimelineEvent{EventID: id, ActionID: "action", CombatID: combat, ActorUserID: source,
			TargetUserIDs: []string{target}, NarrativeKind: kind, CardRole: phase}
	}
	attack := event(1, "a", actor, "one", "combat_declared", "attack")
	counter := event(2, actor, target, "one", "combat_response", "counter")
	counter.Cards, counter.VisualKind, counter.GameplayType = []model.Card{{Name: "反击"}}, "card", "card_revealed"
	miss := event(3, "a", actor, "one", "field_effect_applied", "")
	miss.EffectType, miss.Reason = "attack_miss", "counter"
	declare := event(4, actor, target, "two", "combat_declared", "attack")
	take := event(5, actor, target, "two", "combat_response", "take")
	hit := event(6, actor, target, "two", "combat_verdict", "")
	hit.EffectType, hit.Reason = "attack_hit", "forced"
	amount := 0
	settle := event(7, actor, target, "two", "", "")
	settle.Settlement = &model.SettlementResult{Kind: "damage", Status: "resolved", SourceID: actor, TargetID: target, DamageType: "Attack", FinalDamage: &amount}
	more := settle
	more.EventID++
	flow := buildActionFlow([]TimelineEvent{attack, counter, miss, declare, take, hit, settle, more}, nil)
	if len(flow.Edges) != 5 {
		t.Fatalf("wanted separate repeated damage, got %+v", flow.Edges)
	}
	if e := flow.Edges[0]; e.Outcome != "miss" || e.OutcomeReason != "counter" {
		t.Fatalf("incoming: %+v", e)
	}
	if e := flow.Edges[1]; e.Outcome != "hit" || e.OutcomeReason != "forced" {
		t.Fatalf("actual counter: %+v", e)
	}
	if e := flow.Edges[3]; e.VerdictEdgeID != flow.Edges[1].ID || e.Settlement.FinalDamage == nil || *e.Settlement.FinalDamage != 0 {
		t.Fatalf("paired take: %+v", e)
	}
	if e := flow.Edges[4]; e.VerdictEdgeID != "" {
		t.Fatalf("unrelated later attack damage paired twice: %+v", e)
	}
}

func TestMissileResponsesCloseOnlyTheIncomingHop(t *testing.T) {
	for _, tc := range []struct{ phase, outcome, reason string }{
		{"missile", "passed", ""}, {"missile_end", "ended", ""}, {"shield", "blocked", "shield"}, {"defend", "blocked", "defend"},
	} {
		t.Run(tc.phase, func(t *testing.T) {
			first := TimelineEvent{EventID: 1, ActionID: "a", ActorUserID: "p1", TargetUserIDs: []string{"p2"}, NarrativeKind: "combat_response", CardRole: "missile"}
			answer := TimelineEvent{EventID: 2, ActionID: "a", ActorUserID: "p2", TargetUserIDs: []string{"p1"}, NarrativeKind: "combat_response", CardRole: tc.phase}
			if tc.phase == "missile_end" {
				answer.TargetUserIDs = []string{"p2"}
			}
			flow := buildActionFlow([]TimelineEvent{first, answer}, nil)
			e := flow.Edges[0]
			if e.Outcome != tc.outcome || e.OutcomeReason != tc.reason || len(flow.Edges) != 2 {
				t.Fatalf("wrong missile outcome: %+v", flow.Edges)
			}
		})
	}
}

func TestMissVerdictSurvivesMagicDamageToTheSameTarget(t *testing.T) {
	events := []TimelineEvent{
		{EventID: 1, ActionID: "a", ActorUserID: "p1", TargetUserIDs: []string{"p2"}, NarrativeKind: "combat_declared", CardRole: "attack"},
		{EventID: 2, ActionID: "a", ActorUserID: "p1", TargetUserIDs: []string{"p2"}, EffectType: "attack_miss", Reason: "shield"},
		{EventID: 3, ActionID: "a", ActorUserID: "p1", TargetUserIDs: []string{"p2"}, NarrativeKind: "damage_dealt", DamageType: "Magic", Damage: 2},
	}
	flow := buildActionFlow(events, nil)
	if len(flow.Edges) != 2 || flow.Edges[0].Outcome != "miss" || flow.Edges[1].Phase != "take" || flow.Edges[1].Damage != 2 {
		t.Fatalf("miss-triggered spell overwrote attack adjudication: %+v", flow.Edges)
	}
}
