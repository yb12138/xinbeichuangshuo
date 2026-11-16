package war_homunculus_test

import (
	"reflect"
	"testing"

	"starcup-engine/internal/engine"
	"starcup-engine/internal/model"
	"starcup-engine/internal/rules"
	"starcup-engine/internal/testutils"
)

// Both rune skills naturally begin with cards. X is the number of selected cards,
// and neither the cards nor the runes are paid until the following Y confirmation.
func TestPresentationRuneSmash_AttackHitCardsThenYCommitsActualDamage(t *testing.T) {
	game, observer, source, target := newPresentationHomunculusGame(t, false)
	beginPresentationHomunculusResponse(t, game, false)
	testutils.ChooseResponseSkillByID(t, game, source.ID, "hom_rune_smash")
	ctx := testutils.RequireChoiceContext(t, game, source.ID, "hom_rune_smash_cards")
	testutils.RequirePromptFlow(t, ctx, "hom_rune_smash", "cards")
	requirePresentationHomunculusUnpaid(t, game, observer, 3, 0)

	testutils.MustHandleAction(t, game, model.PlayerAction{
		PlayerID: source.ID, Type: model.CmdSelect, Selections: []int{0, 1},
	})
	ctx = testutils.RequireChoiceContext(t, game, source.ID, "hom_rune_smash_y")
	flow := testutils.RequirePromptFlow(t, ctx, "hom_rune_smash", "y")
	if got := flow.Selection("cards"); got.Count != 2 || !reflect.DeepEqual(got.OptionIndexes, []int{0, 1}) {
		t.Fatalf("expected X=2 from actual card selection, got %+v", got)
	}
	requirePresentationHomunculusUnpaid(t, game, observer, 3, 0)

	testutils.MustHandleAction(t, game, model.PlayerAction{
		PlayerID: source.ID, Type: model.CmdSelect, Selections: []int{1},
	})
	if len(source.Hand) != 0 || source.Tokens["hom_war_rune"] != 1 || source.Tokens["hom_magic_rune"] != 2 {
		t.Fatalf("Y=1 must discard both cards and flip two runes once, hand=%+v tokens=%v", source.Hand, source.Tokens)
	}
	requirePresentationHomunculusDiscarded(t, game, "rune-card-a", "rune-card-b")
	if len(target.Hand) != 4 {
		t.Fatalf("actual attack 2+X-1=3 plus magic Y=1 must draw four damage cards, got %d", len(target.Hand))
	}
	requirePresentationHomunculusDamage(t, observer, map[string][]int{
		string(model.AttackDamage): {3}, string(model.MagicAttack): {1},
	})
}

func TestPresentationGlyphFusion_DefendedAttackCardsThenYDealsActualMagic(t *testing.T) {
	game, observer, source, target := newPresentationHomunculusGame(t, true)
	beginPresentationHomunculusResponse(t, game, true)
	testutils.ChooseResponseSkillByID(t, game, source.ID, "hom_glyph_fusion")
	ctx := testutils.RequireChoiceContext(t, game, source.ID, "hom_glyph_fusion_cards")
	testutils.RequirePromptFlow(t, ctx, "hom_glyph_fusion", "cards")
	requirePresentationHomunculusUnpaid(t, game, observer, 0, 3)

	testutils.MustHandleAction(t, game, model.PlayerAction{
		PlayerID: source.ID, Type: model.CmdSelect, Selections: []int{0, 1},
	})
	ctx = testutils.RequireChoiceContext(t, game, source.ID, "hom_glyph_fusion_y")
	testutils.RequirePromptFlow(t, ctx, "hom_glyph_fusion", "y")
	requirePresentationHomunculusUnpaid(t, game, observer, 0, 3)

	testutils.MustHandleAction(t, game, model.PlayerAction{
		PlayerID: source.ID, Type: model.CmdSelect, Selections: []int{1},
	})
	if len(source.Hand) != 0 || source.Tokens["hom_war_rune"] != 2 || source.Tokens["hom_magic_rune"] != 1 {
		t.Fatalf("Y=1 must discard the two distinct elements and flip two magic runes, hand=%+v tokens=%v", source.Hand, source.Tokens)
	}
	requirePresentationHomunculusDiscarded(t, game, "rune-card-a", "rune-card-b")
	if len(target.Hand) != 2 {
		t.Fatalf("defended attack must deal no attack damage; X-1+Y=2 magic must draw two cards, got %d", len(target.Hand))
	}
	requirePresentationHomunculusDamage(t, observer, map[string][]int{string(model.MagicAttack): {2}})
}

func TestPresentationGlyphFusion_CancelYReturnsToCardsThenAbortsWithoutPayment(t *testing.T) {
	game, observer, source, target := newPresentationHomunculusGame(t, true)
	beginPresentationHomunculusResponse(t, game, true)
	testutils.ChooseResponseSkillByID(t, game, source.ID, "hom_glyph_fusion")
	testutils.RequireChoicePrompt(t, game, source.ID, "hom_glyph_fusion_cards")
	testutils.MustHandleAction(t, game, model.PlayerAction{
		PlayerID: source.ID, Type: model.CmdSelect, Selections: []int{0, 1},
	})
	testutils.RequireChoicePrompt(t, game, source.ID, "hom_glyph_fusion_y")
	requirePresentationHomunculusUnpaid(t, game, observer, 0, 3)

	testutils.MustHandleAction(t, game, model.PlayerAction{PlayerID: source.ID, Type: model.CmdCancel})
	ctx := testutils.RequireChoiceContext(t, game, source.ID, "hom_glyph_fusion_cards")
	flow := testutils.RequirePromptFlow(t, ctx, "hom_glyph_fusion", "cards")
	if len(flow.History) != 0 {
		t.Fatalf("return must reach the natural entry step, got history %v", flow.History)
	}
	requirePresentationHomunculusUnpaid(t, game, observer, 0, 3)

	testutils.MustHandleAction(t, game, model.PlayerAction{PlayerID: source.ID, Type: model.CmdCancel})
	if game.State.PendingInterrupt != nil {
		t.Fatalf("cancel at the entry step must abort and resume the missed attack, got %+v", game.State.PendingInterrupt)
	}
	requirePresentationHomunculusUnpaid(t, game, observer, 0, 3)
	if len(target.Hand) != 0 {
		t.Fatalf("cancelled fusion after holy-light defense must not cause damage draws, got %+v", target.Hand)
	}
	if len(game.State.CombatStack) != 0 || len(game.State.PendingDamageQueue) != 0 {
		t.Fatalf("abort must finish the missed attack without stranded combat or damage: stack=%+v damage=%+v", game.State.CombatStack, game.State.PendingDamageQueue)
	}
}

func newPresentationHomunculusGame(t *testing.T, glyph bool) (*engine.GameEngine, *testutils.CaptureObserver, *model.Player, *model.Player) {
	t.Helper()
	observer := &testutils.CaptureObserver{}
	game := engine.NewGameEngine(observer)
	if err := game.AddPlayer("p1", "Hom", "war_homunculus", model.RedCamp); err != nil {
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
	source.Form = model.FormWarHomunculusBurst
	source.Tokens["hom_war_rune"], source.Tokens["hom_magic_rune"] = 3, 0
	secondElement := model.ElementWater
	if glyph {
		source.Tokens["hom_war_rune"], source.Tokens["hom_magic_rune"] = 0, 3
		secondElement = model.ElementWind
		target.Hand = []model.Card{{ID: "holy-light", Name: "圣光", Type: model.CardTypeMagic, Element: model.ElementLight}}
	}
	source.Hand = []model.Card{
		{ID: "attack-fire", Name: "火焰斩", Type: model.CardTypeAttack, Element: model.ElementFire, Damage: 2},
		{ID: "rune-card-a", Name: "符文牌甲", Type: model.CardTypeAttack, Element: model.ElementWater, Damage: 2},
		{ID: "rune-card-b", Name: "符文牌乙", Type: model.CardTypeAttack, Element: secondElement, Damage: 2},
	}
	return game, observer, source, target
}

func beginPresentationHomunculusResponse(t *testing.T, game *engine.GameEngine, glyph bool) {
	t.Helper()
	testutils.MustHandleAction(t, game, model.PlayerAction{
		PlayerID: "p1", Type: model.CmdAttack, TargetID: "p2", CardID: testutils.PlayableCardID(t, game, "p1", 0),
	})
	response := model.PlayerAction{PlayerID: "p2", Type: model.CmdRespond, ExtraArgs: []string{"take"}}
	if glyph {
		response.CardID = testutils.PlayableCardID(t, game, "p2", 0)
		response.ExtraArgs = []string{"defend"}
	}
	testutils.MustHandleAction(t, game, response)
	testutils.RequireResponseSkillPrompt(t, game, "p1")
}

func requirePresentationHomunculusUnpaid(t *testing.T, game *engine.GameEngine, observer *testutils.CaptureObserver, war, magic int) {
	t.Helper()
	source := game.State.Players["p1"]
	if len(source.Hand) != 2 || source.Hand[0].ID != "rune-card-a" || source.Hand[1].ID != "rune-card-b" {
		t.Fatalf("unconfirmed skill must retain both selected cards, got %+v", source.Hand)
	}
	if source.Tokens["hom_war_rune"] != war || source.Tokens["hom_magic_rune"] != magic {
		t.Fatalf("unconfirmed/cancelled skill must retain its runes, got %v; want war=%d magic=%d", source.Tokens, war, magic)
	}
	for _, card := range game.State.DiscardPile {
		if card.ID == "rune-card-a" || card.ID == "rune-card-b" {
			t.Fatalf("unconfirmed/cancelled skill must not discard its selected card: %+v", card)
		}
	}
	requirePresentationHomunculusDamage(t, observer, map[string][]int{})
}

func requirePresentationHomunculusDiscarded(t *testing.T, game *engine.GameEngine, ids ...string) {
	t.Helper()
	for _, id := range ids {
		count := 0
		for _, card := range game.State.DiscardPile {
			if card.ID == id {
				count++
			}
		}
		if count != 1 {
			t.Fatalf("expected selected card %s discarded exactly once, got %d", id, count)
		}
	}
}

func requirePresentationHomunculusDamage(t *testing.T, observer *testutils.CaptureObserver, want map[string][]int) {
	t.Helper()
	got := map[string][]int{}
	for _, event := range observer.Events {
		if event.Type != model.EventDamageDealt || event.DamageDealt == nil {
			continue
		}
		damage := event.DamageDealt
		if damage.SourceID != "p1" || damage.TargetID != "p2" {
			t.Fatalf("unexpected damage source or target: %+v", damage)
		}
		got[damage.DamageType] = append(got[damage.DamageType], damage.Damage)
	}
	if !reflect.DeepEqual(got, want) {
		t.Fatalf("actual resolved damage events mismatch: got %v, want %v", got, want)
	}
}
