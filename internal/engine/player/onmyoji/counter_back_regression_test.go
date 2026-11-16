package onmyoji_test

import (
	"testing"

	"starcup-engine/internal/engine"
	"starcup-engine/internal/model"
	"starcup-engine/internal/rules"
	"starcup-engine/internal/testutils"
)

func newOnmyojiCounterBackGame(t *testing.T, binding bool) (*engine.GameEngine, *model.Player) {
	t.Helper()
	game := engine.NewGameEngine(testutils.NoopObserver{})
	for _, spec := range []struct {
		id, role string
		camp     model.Camp
	}{
		{"attacker", "berserker", model.RedCamp},
		{"onmyoji", "onmyoji", model.BlueCamp},
		{"red_ally", "angel", model.RedCamp},
		{"blue_ally", "angel", model.BlueCamp},
	} {
		if err := game.AddPlayer(spec.id, spec.id, spec.role, spec.camp); err != nil {
			t.Fatal(err)
		}
		game.State.Players[spec.id].TurnState = model.NewPlayerTurnState()
	}
	game.State.CurrentTurn = 0
	game.State.Deck = rules.InitDeck()
	game.State.TurnStage = model.TurnStageActionExecution
	game.State.BlueGems, game.State.BlueCrystals = 1, 1
	attacker, actor := game.State.Players["attacker"], game.State.Players["onmyoji"]
	attacker.IsActive = true
	attacker.Hand = []model.Card{{ID: "incoming", Name: "火焰斩", Type: model.CardTypeAttack, Element: model.ElementFire, Faction: "咏", Damage: 2}}
	actor.Hand = []model.Card{
		{ID: "counter_a", Name: "火焰斩甲", Type: model.CardTypeAttack, Element: model.ElementFire, Faction: "咏", Damage: 2},
		{ID: "counter_b", Name: "火焰斩乙", Type: model.CardTypeAttack, Element: model.ElementFire, Faction: "咏", Damage: 2},
	}
	targetID := actor.ID
	if binding {
		actor.Form = model.FormOnmyojiShikigami
		targetID = "blue_ally"
	}
	testutils.MustHandleAction(t, game, model.PlayerAction{PlayerID: attacker.ID, Type: model.CmdAttack, TargetID: targetID, CardID: "incoming"})
	return game, actor
}

func TestOnmyojiCounter_TargetBackRebuildsOriginalBranchAndCanFinish(t *testing.T) {
	for _, binding := range []bool{false, true} {
		name, prefix := "yinyang", "onmyoji_yinyang"
		if binding {
			name, prefix = "binding", "onmyoji_binding"
		}
		t.Run(name, func(t *testing.T) {
			game, actor := newOnmyojiCounterBackGame(t, binding)
			testutils.RequireChoicePrompt(t, game, actor.ID, prefix+"_confirm")
			testutils.MustHandleAction(t, game, model.PlayerAction{PlayerID: actor.ID, Type: model.CmdSelect, Selections: []int{0}})
			testutils.MustHandleAction(t, game, model.PlayerAction{PlayerID: actor.ID, Type: model.CmdSelect, CardIDs: []string{"counter_a"}})
			testutils.RequireChoicePrompt(t, game, actor.ID, prefix+"_counter_target")
			testutils.MustHandleAction(t, game, model.PlayerAction{PlayerID: actor.ID, Type: model.CmdCancel})
			testutils.RequireChoicePrompt(t, game, actor.ID, prefix+"_card")
			if len(actor.Hand) != 2 || game.State.BlueGems != 1 || game.State.BlueCrystals != 1 || actor.Tokens["onmyoji_ghost_fire"] != 0 {
				t.Fatalf("back must only update selection, actor=%+v resources=%d/%d", actor, game.State.BlueGems, game.State.BlueCrystals)
			}
			// Rechoose the other card: the old pending selection must not be consumed.
			testutils.MustHandleAction(t, game, model.PlayerAction{PlayerID: actor.ID, Type: model.CmdSelect, CardIDs: []string{"counter_b"}})
			testutils.RequireChoicePrompt(t, game, actor.ID, prefix+"_counter_target")
			testutils.MustHandleAction(t, game, model.PlayerAction{PlayerID: actor.ID, Type: model.CmdSelect, Selections: []int{0}})
			stack := game.State.CombatStack
			if len(stack) == 0 || stack[len(stack)-1].AttackerID != actor.ID || stack[len(stack)-1].Card == nil || stack[len(stack)-1].Card.ID != "counter_b" {
				t.Fatalf("expected counter using reselected card, got %+v", stack)
			}
			if len(actor.Hand) == 0 || actor.Hand[0].ID != "counter_a" {
				t.Fatalf("old selected card must remain in hand: %+v", actor.Hand)
			}
			if binding {
				if game.State.BlueGems != 0 || game.State.BlueCrystals != 0 || actor.Tokens["onmyoji_ghost_fire"] != 0 || actor.Form != model.FormOnmyojiShikigami {
					t.Fatalf("normal binding should pay exactly once without conversion: actor=%+v resources=%d/%d", actor, game.State.BlueGems, game.State.BlueCrystals)
				}
			} else if game.State.BlueGems != 1 || game.State.BlueCrystals != 1 || actor.Tokens["onmyoji_ghost_fire"] != 2 {
				t.Fatalf("yinyang should convert once without binding payment: actor=%+v", actor)
			}
		})
	}
}

func TestOnmyojiCounter_BackThenAbortKeepsOriginalCombat(t *testing.T) {
	for _, binding := range []bool{false, true} {
		name, originalTarget := "yinyang", "onmyoji"
		if binding {
			name, originalTarget = "binding", "blue_ally"
		}
		t.Run(name, func(t *testing.T) {
			game, actor := newOnmyojiCounterBackGame(t, binding)
			testutils.MustHandleAction(t, game, model.PlayerAction{PlayerID: actor.ID, Type: model.CmdSelect, Selections: []int{0}})
			testutils.MustHandleAction(t, game, model.PlayerAction{PlayerID: actor.ID, Type: model.CmdSelect, CardIDs: []string{"counter_a"}})
			testutils.MustHandleAction(t, game, model.PlayerAction{PlayerID: actor.ID, Type: model.CmdCancel})
			testutils.MustHandleAction(t, game, model.PlayerAction{PlayerID: actor.ID, Type: model.CmdCancel})
			if len(actor.Hand) != 2 || game.State.BlueGems != 1 || game.State.BlueCrystals != 1 || actor.Tokens["onmyoji_ghost_fire"] != 0 {
				t.Fatalf("aborted selection must not consume cards, camp resources, or conversion: actor=%+v", actor)
			}
			stack := game.State.CombatStack
			if len(stack) != 1 || stack[0].AttackerID != "attacker" || stack[0].TargetID != originalTarget || stack[0].Card == nil || stack[0].Card.ID != "incoming" {
				t.Fatalf("aborting must preserve the original attack: %+v", stack)
			}
			// The original defender can still respond after the optional skill was aborted.
			testutils.MustHandleAction(t, game, model.PlayerAction{PlayerID: originalTarget, Type: model.CmdRespond, ExtraArgs: []string{"take"}})
		})
	}
}
