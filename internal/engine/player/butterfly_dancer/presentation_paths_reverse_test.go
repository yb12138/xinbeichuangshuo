package butterfly_dancer_test

import (
	"testing"

	"starcup-engine/internal/engine"
	"starcup-engine/internal/model"
	"starcup-engine/internal/rules"
	"starcup-engine/internal/testutils"
)

// Branch 1 naturally pays two hand cards, then opens bt_reverse_target. Cocoon
// removal belongs to branch 2 and must not be fabricated to reach this target step.
func TestPresentationPathButterflyReverse_Branch1TargetsAndResolvesIgnoringHeal(t *testing.T) {
	observer := &testutils.CaptureObserver{}
	game := engine.NewGameEngine(observer)
	if err := game.AddPlayer("p1", "Butterfly", "butterfly_dancer", model.RedCamp); err != nil {
		t.Fatal(err)
	}
	if err := game.AddPlayer("p2", "Enemy", "berserker", model.BlueCamp); err != nil {
		t.Fatal(err)
	}
	game.State.CurrentTurn = 0
	game.State.TurnStage = model.TurnStageActionExecution
	game.State.Deck = rules.InitDeck()
	source, target := game.State.Players["p1"], game.State.Players["p2"]
	source.IsActive = true
	source.TurnState = model.NewPlayerTurnState()
	target.TurnState = model.NewPlayerTurnState()
	source.Crystal = 1
	source.Hand = []model.Card{
		butterflyTestCard("reverse-cost-a", model.CardTypeAttack, model.ElementFire),
		butterflyTestCard("reverse-cost-b", model.CardTypeMagic, model.ElementWater),
		butterflyTestCard("reverse-reserve", model.CardTypeAttack, model.ElementWind),
	}
	target.Heal = 2

	testutils.MustHandleAction(t, game, model.PlayerAction{
		PlayerID: source.ID, Type: model.CmdSkill, SkillID: "bt_reverse_butterfly",
	})
	if game.State.PendingInterrupt == nil || !engine.IsDiscardSelectionInterrupt(game.State.PendingInterrupt) || game.State.PendingInterrupt.PlayerID != source.ID {
		t.Fatalf("skill must naturally request its two hand-card costs first, got %+v", game.State.PendingInterrupt)
	}
	if len(source.Hand) != 3 {
		t.Fatalf("opening the payment picker must retain all hand cards, got %+v", source.Hand)
	}
	testutils.MustHandleAction(t, game, model.PlayerAction{
		PlayerID: source.ID, Type: model.CmdSelect, Selections: []int{0, 1},
	})
	testutils.RequireChoicePrompt(t, game, source.ID, "bt_reverse_mode")
	if source.Crystal != 0 || len(source.Hand) != 1 || source.Hand[0].ID != "reverse-reserve" {
		t.Fatalf("branch selection must follow payment of one crystal and exactly the selected two cards, crystal=%d hand=%+v", source.Crystal, source.Hand)
	}
	for _, id := range []string{"reverse-cost-a", "reverse-cost-b"} {
		count := 0
		for _, card := range game.State.DiscardPile {
			if card.ID == id {
				count++
			}
		}
		if count != 1 {
			t.Fatalf("cost card %s must be discarded exactly once, got %d", id, count)
		}
	}
	reveal := testutils.FindPublicDiscardReveal(observer, source.ID)
	if reveal == nil || len(reveal.Cards) != 2 || reveal.Cards[0].ID != "reverse-cost-a" || reveal.Cards[1].ID != "reverse-cost-b" {
		t.Fatalf("actual hand-card payment must be publicly revealed before branch selection, got %+v", reveal)
	}

	testutils.MustHandleAction(t, game, model.PlayerAction{
		PlayerID: source.ID, Type: model.CmdSelect, Selections: []int{0},
	})
	ctx := testutils.RequireChoiceContext(t, game, source.ID, "bt_reverse_target")
	if len(target.Hand) != 0 || target.Heal != 2 || len(game.State.PendingDamageQueue) != 0 {
		t.Fatalf("branch selection must wait for a real target without applying damage, target=%+v queue=%+v", target, game.State.PendingDamageQueue)
	}
	testutils.MustHandleAction(t, game, model.PlayerAction{
		PlayerID: source.ID, Type: model.CmdSelect,
		Selections: []int{testutils.ChoiceIndexForTarget(t, ctx, target.ID)},
	})

	var damages []model.DamageDealtPayload
	for _, event := range observer.Events {
		if event.Type == model.EventDamageDealt && event.DamageDealt != nil {
			damages = append(damages, *event.DamageDealt)
		}
	}
	if len(damages) != 1 || damages[0].SourceID != source.ID || damages[0].TargetID != target.ID || damages[0].Damage != 1 || damages[0].DamageType != string(model.MagicAttack) {
		t.Fatalf("branch 1 must actually resolve exactly one magic damage to the selected target, got %+v", damages)
	}
	if target.Heal != 2 || len(target.Hand) != 1 {
		t.Fatalf("IgnoreHeal must preserve both heals and cause one actual damage draw, heal=%d hand=%+v", target.Heal, target.Hand)
	}
	if source.Crystal != 0 || len(source.Hand) != 1 || source.Hand[0].ID != "reverse-reserve" || source.TurnState.UsedSkillCounts["bt_reverse_butterfly"] != 1 {
		t.Fatalf("resolution must not charge again or lose the reserve card, crystal=%d hand=%+v uses=%v", source.Crystal, source.Hand, source.TurnState.UsedSkillCounts)
	}
	if len(game.State.PendingDamageQueue) != 0 || len(game.State.CombatStack) != 0 || game.State.CurrentTurn != 1 {
		t.Fatalf("completed damage must resume ExtraAction and finish the source turn, current=%d queue=%+v stack=%+v", game.State.CurrentTurn, game.State.PendingDamageQueue, game.State.CombatStack)
	}
	if intr := game.State.PendingInterrupt; intr != nil && intr.PlayerID == source.ID {
		t.Fatalf("resolved reverse target must not strand the source in its old choice: %+v", intr)
	}
}
