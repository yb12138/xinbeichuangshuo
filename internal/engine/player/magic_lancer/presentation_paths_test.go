package magic_lancer_test

import (
	"reflect"
	"testing"

	"starcup-engine/internal/engine"
	"starcup-engine/internal/model"
	"starcup-engine/internal/rules"
	"starcup-engine/internal/testutils"
)

// Begin with a real attack, so the choice keeps the damage pipeline's resume
// context instead of constructing a stand-alone ml_dark_barrier_cards prompt.
func presentationDarkBarrierGame(t *testing.T) (*engine.GameEngine, *testutils.CaptureObserver) {
	t.Helper()
	observer := &testutils.CaptureObserver{}
	game := engine.NewGameEngine(observer)
	if err := game.AddPlayer("attacker", "攻击者", "adventurer", model.RedCamp); err != nil {
		t.Fatal(err)
	}
	if err := game.AddPlayer("lancer", "魔枪", "magic_lancer", model.BlueCamp); err != nil {
		t.Fatal(err)
	}
	attacker, lancer := game.State.Players["attacker"], game.State.Players["lancer"]
	attacker.IsActive = true
	attacker.TurnState = model.NewPlayerTurnState()
	lancer.TurnState = model.NewPlayerTurnState()
	attacker.Hand = []model.Card{magicLancerTestCard("incoming", "火焰斩", model.CardTypeAttack, model.ElementFire, 2)}
	lancer.Hand = []model.Card{
		magicLancerTestCard("magic-light", "圣光", model.CardTypeMagic, model.ElementLight, 0),
		magicLancerTestCard("magic-thunder", "雷系法术", model.CardTypeMagic, model.ElementThunder, 0),
		magicLancerTestCard("attack-thunder", "雷光斩", model.CardTypeAttack, model.ElementThunder, 2),
		magicLancerTestCard("attack-fire", "火焰斩", model.CardTypeAttack, model.ElementFire, 2),
	}
	game.State.CurrentTurn = 0
	game.State.TurnStage = model.TurnStageActionExecution
	game.State.Deck = rules.InitDeck()
	testutils.MustHandleAction(t, game, model.PlayerAction{PlayerID: "attacker", Type: model.CmdAttack, TargetID: "lancer", CardID: "incoming"})
	testutils.MustHandleAction(t, game, model.PlayerAction{PlayerID: "lancer", Type: model.CmdRespond, ExtraArgs: []string{"take"}})
	testutils.RequireResponseSkillPrompt(t, game, "lancer")
	if !testutils.InterruptHasSkillID(game.State.PendingInterrupt, "ml_dark_barrier") {
		t.Fatalf("expected incoming damage to offer dark barrier, got %+v", game.State.PendingInterrupt)
	}
	return game, observer
}

func presentationChooseDarkBarrier(t *testing.T, game *engine.GameEngine) {
	t.Helper()
	testutils.ChooseResponseSkillByID(t, game, "lancer", "ml_dark_barrier")
	testutils.RequireChoicePrompt(t, game, "lancer", "ml_dark_barrier_cards")
	prompt := game.BuildChoicePrompt()
	if prompt == nil || prompt.Min != 1 || prompt.Max != 3 || len(prompt.Options) != 3 {
		t.Fatalf("expected only the three magic/thunder cards to be selectable, got %+v", prompt)
	}
	if len(game.State.Players["lancer"].Hand) != 4 {
		t.Fatal("opening the optional discard must not discard cards or draw the incoming damage yet")
	}
}

func presentationAssertBarrierResolved(t *testing.T, game *engine.GameEngine, observer *testutils.CaptureObserver, discardedIDs []string) {
	t.Helper()
	lancer := game.State.Players["lancer"]
	if len(game.State.PendingDamageQueue) != 0 || game.State.CurrentTurn != 1 {
		t.Fatalf("expected the original damage to finish, interrupt=%+v pending=%+v", game.State.PendingInterrupt, game.State.PendingDamageQueue)
	}
	if next := game.State.PendingInterrupt; next != nil && (next.Type != model.InterruptStartupSkill || next.PlayerID != "lancer") {
		t.Fatalf("only the next player's independent startup choice may remain, got %+v", next)
	}
	if len(lancer.Hand) != 4 {
		t.Fatalf("expected four original cards minus two costs plus two actual draws, got %d", len(lancer.Hand))
	}
	reveal := testutils.FindPublicDiscardReveal(observer, "lancer")
	if reveal == nil || len(reveal.Cards) != 2 {
		t.Fatalf("expected exactly the two selected costs revealed publicly, got %+v", reveal)
	}
	gotDiscarded := map[string]bool{}
	for _, card := range reveal.Cards {
		gotDiscarded[card.ID] = true
	}
	for _, id := range discardedIDs {
		if !gotDiscarded[id] {
			t.Fatalf("selected card %s missing from public cost reveal: %+v", id, reveal.Cards)
		}
		for _, card := range lancer.Hand {
			if card.ID == id {
				t.Fatalf("discarded card %s remains in hand", id)
			}
		}
	}
	draws, damages := 0, 0
	for _, event := range observer.Events {
		if event.DrawCards != nil && event.DrawCards.PlayerID == "lancer" {
			draws += event.DrawCards.DrawCount
		}
		if event.DamageDealt != nil && event.DamageDealt.TargetID == "lancer" {
			damages += event.DamageDealt.Damage
		}
	}
	if draws != 2 || damages != 2 {
		t.Fatalf("barrier discards cards and resumes the unchanged incoming damage; got draws=%d damage=%d", draws, damages)
	}
}

func TestPresentationDarkBarrier_AllMagicCardsResolveIncomingDamage(t *testing.T) {
	game, observer := presentationDarkBarrierGame(t)
	presentationChooseDarkBarrier(t, game)
	testutils.MustHandleAction(t, game, model.PlayerAction{PlayerID: "lancer", Type: model.CmdSelect, Selections: []int{0, 1}})
	presentationAssertBarrierResolved(t, game, observer, []string{"magic-light", "magic-thunder"})
}

func TestPresentationDarkBarrier_AllThunderCardsMayMixCardTypes(t *testing.T) {
	game, observer := presentationDarkBarrierGame(t)
	presentationChooseDarkBarrier(t, game)
	testutils.MustHandleAction(t, game, model.PlayerAction{PlayerID: "lancer", Type: model.CmdSelect, Selections: []int{1, 2}})
	presentationAssertBarrierResolved(t, game, observer, []string{"magic-thunder", "attack-thunder"})
}

func TestPresentationDarkBarrier_InvalidMixedSelectionKeepsChoiceAndCanRetry(t *testing.T) {
	game, observer := presentationDarkBarrierGame(t)
	presentationChooseDarkBarrier(t, game)
	before := append([]model.Card(nil), game.State.Players["lancer"].Hand...)
	discardCount := len(game.State.DiscardPile)
	if err := game.HandleAction(model.PlayerAction{PlayerID: "lancer", Type: model.CmdSelect, Selections: []int{0, 2}}); err == nil {
		t.Fatal("light magic plus thunder attack is neither all magic nor all thunder")
	}
	testutils.RequireChoicePrompt(t, game, "lancer", "ml_dark_barrier_cards")
	if !reflect.DeepEqual(before, game.State.Players["lancer"].Hand) || len(game.State.DiscardPile) != discardCount {
		t.Fatal("a rejected combination must not consume any cards")
	}
	if reveal := testutils.FindPublicDiscardReveal(observer, "lancer"); reveal != nil {
		t.Fatalf("a rejected combination must not reveal a cost: %+v", reveal)
	}
	testutils.MustHandleAction(t, game, model.PlayerAction{PlayerID: "lancer", Type: model.CmdSelect, Selections: []int{0, 1}})
	presentationAssertBarrierResolved(t, game, observer, []string{"magic-light", "magic-thunder"})
}

func TestPresentationDarkBarrier_CancelAfterChoosingSkillPreservesCommittedChoice(t *testing.T) {
	game, observer := presentationDarkBarrierGame(t)
	presentationChooseDarkBarrier(t, game)
	before := append([]model.Card(nil), game.State.Players["lancer"].Hand...)
	if err := game.HandleAction(model.PlayerAction{PlayerID: "lancer", Type: model.CmdCancel}); err == nil {
		t.Fatal("the committed dark barrier card choice does not expose a cancel route")
	}
	testutils.RequireChoicePrompt(t, game, "lancer", "ml_dark_barrier_cards")
	if !reflect.DeepEqual(before, game.State.Players["lancer"].Hand) {
		t.Fatal("a rejected cancel must preserve the selected skill's cards")
	}
	testutils.MustHandleAction(t, game, model.PlayerAction{PlayerID: "lancer", Type: model.CmdSelect, Selections: []int{1, 2}})
	presentationAssertBarrierResolved(t, game, observer, []string{"magic-thunder", "attack-thunder"})
}
