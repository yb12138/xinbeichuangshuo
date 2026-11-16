package bard_test

import (
	"testing"

	"starcup-engine/internal/engine"
	bardpkg "starcup-engine/internal/engine/player/bard"
	"starcup-engine/internal/model"
	"starcup-engine/internal/testutils"
)

// These fixtures enter real turn hooks, never inject a choice context.
func bardPresentationSongTurn(t *testing.T, stage model.TurnStage, observer model.GameObserver) *engine.GameEngine {
	t.Helper()
	game := newBardFourPlayerGame(t, observer)
	bard, holder := game.State.Players["p1"], game.State.Players["p2"]
	holder.Hand = []model.Card{
		bardTestCard("song-keep", "保留", model.CardTypeAttack, model.ElementWater),
		bardTestCard("song-pay-a", "弃牌甲", model.CardTypeAttack, model.ElementFire),
		bardTestCard("song-pay-b", "弃牌乙", model.CardTypeAttack, model.ElementEarth),
	}
	if err := bardpkg.PlaceEternalMovement(engine.NewRoleChoiceRuntime(game), bard, holder); err != nil {
		t.Fatal(err)
	}
	game.State.RedGems, game.State.RedCrystals = 2, 1
	holder.IsActive = true
	holder.TurnState = model.NewPlayerTurnState()
	game.State.CurrentTurn = 1
	game.State.TurnStage = stage
	game.Drive()
	return game
}

func TestBardPresentation_RousingNaturalTurnStartDiscardsOnlyAfterBothChoices(t *testing.T) {
	obs := &testutils.CaptureObserver{}
	game := bardPresentationSongTurn(t, model.TurnStageTurnStart, obs)
	bard, holder := game.State.Players["p1"], game.State.Players["p2"]
	testutils.RequireChoicePrompt(t, game, holder.ID, "bd_rousing_mode")
	testutils.MustHandleAction(t, game, model.PlayerAction{PlayerID: holder.ID, Type: model.CmdSelect, Selections: []int{1}})
	testutils.RequireChoicePrompt(t, game, holder.ID, "bd_rousing_discard_cards")
	testutils.MustHandleAction(t, game, model.PlayerAction{PlayerID: holder.ID, Type: model.CmdSelect, Selections: []int{1}})
	if len(holder.Hand) != 3 || bard.Tokens["bd_inspiration"] != 0 {
		t.Fatal("first choice is a draft: it must not pay a card or grant inspiration")
	}
	testutils.RequireChoicePrompt(t, game, holder.ID, "bd_rousing_discard_cards")
	// Remaining option 1 is original hand index 2, not a second use of index 1.
	testutils.MustHandleAction(t, game, model.PlayerAction{PlayerID: holder.ID, Type: model.CmdSelect, Selections: []int{1}})
	if len(holder.Hand) != 1 || holder.Hand[0].ID != "song-keep" {
		t.Fatalf("must discard the two chosen cards exactly once: %+v", holder.Hand)
	}
	paid := map[string]bool{}
	for _, card := range game.State.DiscardPile {
		paid[card.ID] = true
	}
	if !paid["song-pay-a"] || !paid["song-pay-b"] || paid["song-keep"] {
		t.Fatalf("wrong public discard result: %+v", paid)
	}
	if bard.Tokens["bd_inspiration"] != 1 || bardpkg.EternalHolderID(engine.NewRoleChoiceRuntime(game), bard) != "" {
		t.Fatal("song must resolve forbidden verse once and return eternal movement")
	}
	if game.State.RedGems != 2 || game.State.RedCrystals != 1 || game.State.PendingInterrupt != nil || game.State.TurnStage != model.TurnStageActionExecution {
		t.Fatalf("must preserve stones and resume holder action, stage=%v intr=%+v", game.State.TurnStage, game.State.PendingInterrupt)
	}
	testutils.RequireSingleSkillActivation(t, obs, "bd_rousing_rhapsody", holder.ID, holder.ID)
}

func TestBardPresentation_RousingCancelAfterDraftDoesNotPayOrTriggerVerse(t *testing.T) {
	obs := &testutils.CaptureObserver{}
	game := bardPresentationSongTurn(t, model.TurnStageTurnStart, obs)
	bard, holder := game.State.Players["p1"], game.State.Players["p2"]
	testutils.MustHandleAction(t, game, model.PlayerAction{PlayerID: holder.ID, Type: model.CmdSelect, Selections: []int{1}})
	testutils.MustHandleAction(t, game, model.PlayerAction{PlayerID: holder.ID, Type: model.CmdSelect, Selections: []int{0}})
	testutils.MustHandleAction(t, game, model.PlayerAction{PlayerID: holder.ID, Type: model.CmdCancel})
	if len(holder.Hand) != 3 || holder.Hand[0].ID != "song-keep" || bard.Tokens["bd_inspiration"] != 0 {
		t.Fatal("aborting an uncommitted two-card selection must preserve cards and inspiration")
	}
	if bardpkg.EternalHolderID(engine.NewRoleChoiceRuntime(game), bard) != holder.ID || game.State.RedGems != 2 || game.State.RedCrystals != 1 {
		t.Fatal("abort must preserve movement and both public resources")
	}
	if game.State.PendingInterrupt != nil || game.State.TurnStage != model.TurnStageActionExecution {
		t.Fatalf("abort must resume the holder action: stage=%v intr=%+v", game.State.TurnStage, game.State.PendingInterrupt)
	}
}

func TestBardPresentation_VictoryNaturalTurnEndExtractsChosenCrystalAndResumes(t *testing.T) {
	game := bardPresentationSongTurn(t, model.TurnStageTurnEnd, testutils.NoopObserver{})
	bard, holder := game.State.Players["p1"], game.State.Players["p2"]
	testutils.RequireChoicePrompt(t, game, holder.ID, "bd_victory_confirm")
	testutils.MustHandleAction(t, game, model.PlayerAction{PlayerID: holder.ID, Type: model.CmdSelect, Selections: []int{0}})
	testutils.RequireChoicePrompt(t, game, holder.ID, "bd_victory_extract_stone")
	if game.State.RedGems != 2 || game.State.RedCrystals != 1 || holder.Gem != 0 || holder.Crystal != 0 {
		t.Fatal("selecting extraction mode must not prepay either resource")
	}
	// With both resource types present, option 1 explicitly selects crystal.
	testutils.MustHandleAction(t, game, model.PlayerAction{PlayerID: holder.ID, Type: model.CmdSelect, Selections: []int{1}})
	if game.State.RedGems != 2 || game.State.RedCrystals != 0 || holder.Gem != 0 || holder.Crystal != 1 || len(holder.Hand) != 3 {
		t.Fatalf("must transfer only chosen crystal without drawing: team=%d/%d personal=%d/%d hand=%d", game.State.RedGems, game.State.RedCrystals, holder.Gem, holder.Crystal, len(holder.Hand))
	}
	if bard.Tokens["bd_inspiration"] != 1 || bardpkg.EternalHolderID(engine.NewRoleChoiceRuntime(game), bard) != "" {
		t.Fatal("completed extraction must trigger forbidden verse once")
	}
	if intr := game.State.PendingInterrupt; intr != nil && intr.PlayerID == holder.ID {
		t.Fatalf("turn-end song must not leave the holder stuck: %+v", intr)
	}
}
