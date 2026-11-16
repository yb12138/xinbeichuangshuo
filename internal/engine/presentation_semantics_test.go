package engine

import (
	"encoding/json"
	"starcup-engine/internal/model"
	"strings"
	"testing"
)

type presentationObserver struct{ events []model.GameEvent }

func (o *presentationObserver) OnGameEvent(e model.GameEvent) { o.events = append(o.events, e) }

func TestPresentationContext_UsesLiveCombatAndHealRules(t *testing.T) {
	e := NewGameEngine(nil)
	_ = e.AddPlayer("a", "a", "elementalist", model.RedCamp)
	_ = e.AddPlayer("b", "b", "priest", model.BlueCamp)
	e.State.CombatStack = []model.CombatRequest{{AttackerID: "a", TargetID: "b", Card: &model.Card{Damage: 4}, CanBeResponded: false, IgnoreShield: true}}
	p := e.decoratePromptForClient(&model.Prompt{PlayerID: "b", AttackElement: "Thunder", Presentation: &model.PromptPresentation{Kind: model.PresentationResponse}})
	if c := p.ResponseContext; c == nil || c.Kind != "attack" || c.Damage == nil || *c.Damage != 4 || !c.CannotCounter || !c.IgnoreShield {
		t.Fatalf("bad combat context: %+v", c)
	}
	e.State.CombatStack = nil
	e.State.Players["b"].Heal = 4
	e.State.PendingDamageQueue = []model.PendingDamage{{SourceID: "a", TargetID: "b", Damage: 3, DamageType: model.MagicDamage}}
	if !e.resolvePendingDamageHealChoice(&e.State.PendingDamageQueue[0]) {
		t.Fatal("missing heal prompt")
	}
	p = e.decoratePromptForClient(e.GetCurrentPrompt())
	if c := p.ResponseContext; c == nil || c.Kind != "heal" || c.HealMax == nil || *c.HealMax != 1 || *c.HealAvailable != 4 {
		t.Fatalf("priest cap not authoritative: %+v", c)
	}
}

func TestPresentationSettlement_ZeroDamageAndActualDeckDraw(t *testing.T) {
	obs := &presentationObserver{}
	e := NewGameEngine(obs)
	_ = e.AddPlayer("a", "a", "elementalist", model.RedCamp)
	_ = e.AddPlayer("b", "b", "sage", model.BlueCamp)
	e.State.PendingDamageQueue = []model.PendingDamage{{SourceID: "a", TargetID: "b", Damage: 0, DamageType: model.MagicDamage}}
	e.ProcessPendingDamages()
	found := false
	for _, event := range obs.events {
		if event.TimelineMarker != nil && event.TimelineMarker.Settlement != nil {
			s := event.TimelineMarker.Settlement
			if s.Kind == "damage" && s.FinalDamage != nil && *s.FinalDamage == 0 {
				raw, _ := json.Marshal(s)
				found = strings.Contains(string(raw), `"final_damage":0`)
			}
		}
	}
	if !found {
		t.Fatal("zero settlement absent")
	}
	obs.events = nil
	e.State.Deck = []model.Card{{ID: "only-card", Name: "only card"}}
	e.State.DiscardPile = nil
	e.DrawCards("b", 3)
	for _, event := range obs.events {
		if event.TimelineMarker != nil && event.TimelineMarker.Settlement != nil {
			s := event.TimelineMarker.Settlement
			if s.Kind == "draw" && s.ActualDraw != nil && *s.ActualDraw == 1 {
				return
			}
		}
	}
	t.Fatal("actual deck draw count not emitted")
}

func TestPresentationContext_HealingRestrictionUsesSharedRule(t *testing.T) {
	e := NewGameEngine(nil)
	_ = e.AddPlayer("a", "a", "elementalist", model.RedCamp)
	_ = e.AddPlayer("b", "b", "plague_mage", model.BlueCamp)
	e.State.Players["b"].Heal = 2
	e.State.CombatStack = []model.CombatRequest{{AttackerID: "a", TargetID: "b", Card: &model.Card{Damage: 2}, CanBeResponded: true}}
	p := e.decoratePromptForClient(&model.Prompt{PlayerID: "b", Presentation: &model.PromptPresentation{Kind: model.PresentationResponse}})
	if p.ResponseContext == nil || !strings.Contains(p.ResponseContext.HealDisabledReason, "圣渎") {
		t.Fatalf("missing rule explanation: %+v", p.ResponseContext)
	}
	// Preview queries must not consume treatment, mutate combat, or enqueue a decision.
	if e.State.Players["b"].Heal != 2 || len(e.State.CombatStack) != 1 || e.State.PendingInterrupt != nil {
		t.Fatal("presentation query changed gameplay")
	}
}

func TestWeakChoiceReportsActualDrawWithOneCardLeft(t *testing.T) {
	observer := &presentationObserver{}
	game := NewGameEngine(observer)
	if err := game.AddPlayer("p1", "p1", "archer", model.BlueCamp); err != nil {
		t.Fatal(err)
	}
	game.State.Deck = []model.Card{{ID: "only-card"}}
	game.State.DiscardPile = nil
	if err := game.handleSystemWeakChoice("p1", 0, map[string]interface{}{}); err != nil {
		t.Fatal(err)
	}
	drawEvents := 0
	for _, event := range observer.events {
		if draw := event.DrawCards; draw != nil && draw.Reason == "weak_choice" {
			drawEvents++
			if draw.PlayerID != "p1" || draw.DrawCount != 1 {
				t.Fatalf("unexpected draw notice: %+v", draw)
			}
		}
	}
	if drawEvents != 1 || len(game.State.Players["p1"].Hand) != 1 {
		t.Fatalf("expected one notice and one drawn card, got %d notices and %d cards", drawEvents, len(game.State.Players["p1"].Hand))
	}
}
