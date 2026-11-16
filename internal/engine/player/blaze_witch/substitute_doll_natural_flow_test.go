package blaze_witch_test

import (
	"fmt"
	"testing"

	"starcup-engine/internal/engine"
	"starcup-engine/internal/model"
	"starcup-engine/internal/testutils"
)

func TestBlazeWitchSubstituteDoll_NaturalAttackSelectsCardBeforePaymentAndResumesDamage(t *testing.T) {
	observer := &testutils.CaptureObserver{}
	game := engine.NewGameEngine(observer)
	for _, spec := range []struct {
		id, role string
		camp     model.Camp
	}{
		{"attacker", "archer", model.RedCamp},
		{"witch", "blaze_witch", model.BlueCamp},
		{"ally", "archer", model.BlueCamp},
	} {
		if err := game.AddPlayer(spec.id, spec.id, spec.role, spec.camp); err != nil {
			t.Fatal(err)
		}
		game.State.Players[spec.id].TurnState = model.NewPlayerTurnState()
	}
	attacker, witch, ally := game.State.Players["attacker"], game.State.Players["witch"], game.State.Players["ally"]
	attacker.IsActive = true
	attacker.Hand = []model.Card{{ID: "incoming_attack", Name: "普通火攻击", Type: model.CardTypeAttack, Element: model.ElementFire, Faction: "咏", Damage: 2}}
	witch.Hand = []model.Card{
		{ID: "keep_attack", Name: "保留攻击", Type: model.CardTypeAttack, Element: model.ElementWind, Faction: "血", Damage: 2},
		{ID: "doll_magic", Name: "人偶代价", Type: model.CardTypeMagic, Element: model.ElementEarth, Faction: "血"},
		{ID: "keep_magic", Name: "保留法术", Type: model.CardTypeMagic, Element: model.ElementThunder, Faction: "血"},
	}
	ally.Hand = []model.Card{{ID: "ally_original", Name: "原有手牌", Type: model.CardTypeAttack, Element: model.ElementEarth}}
	for i := 0; i < 20; i++ {
		game.State.Deck = append(game.State.Deck, model.Card{ID: fmt.Sprintf("doll_draw_%d", i), Name: "普通摸牌", Type: model.CardTypeAttack, Element: model.ElementEarth, Faction: "血", Damage: 2})
	}
	game.State.CurrentTurn = 0
	game.State.TurnStage = model.TurnStageActionExecution
	game.State.RedMorale, game.State.BlueMorale = 15, 15

	testutils.MustHandleAction(t, game, model.PlayerAction{PlayerID: attacker.ID, Type: model.CmdAttack, TargetID: witch.ID, CardID: "incoming_attack"})
	testutils.MustHandleAction(t, game, model.PlayerAction{PlayerID: witch.ID, Type: model.CmdRespond, ExtraArgs: []string{"take"}})
	testutils.RequireResponseSkillPrompt(t, game, witch.ID)
	responseIndex := -1
	for index, id := range game.State.PendingInterrupt.SkillIDs {
		if id == "bw_substitute_doll" {
			responseIndex = index
		}
	}
	if responseIndex < 0 {
		t.Fatal("attack damage must naturally offer substitute doll")
	}
	testutils.MustHandleAction(t, game, model.PlayerAction{PlayerID: witch.ID, Type: model.CmdSelect, Selections: []int{responseIndex}})
	testutils.RequireChoicePrompt(t, game, witch.ID, "bw_substitute_doll_card")
	prompt := game.GetCurrentPrompt()
	if len(prompt.Options) != 2 || prompt.Presentation.CardSource != "hand" {
		t.Fatalf("substitute doll must offer the two actual magic hand cards: %+v", prompt)
	}
	testutils.MustHandleAction(t, game, model.PlayerAction{PlayerID: witch.ID, Type: model.CmdSelect, CardIDs: []string{"doll_magic"}})
	testutils.RequireChoicePrompt(t, game, witch.ID, "bw_substitute_doll_target")
	if len(witch.Hand) != 3 || len(ally.Hand) != 1 {
		t.Fatal("choosing a cost card must only stage it until the ally is confirmed")
	}
	// Back preserves the unspent card and rebuilds the real card picker.
	testutils.MustHandleAction(t, game, model.PlayerAction{PlayerID: witch.ID, Type: model.CmdCancel})
	testutils.RequireChoicePrompt(t, game, witch.ID, "bw_substitute_doll_card")
	testutils.MustHandleAction(t, game, model.PlayerAction{PlayerID: witch.ID, Type: model.CmdSelect, CardIDs: []string{"doll_magic"}})
	testutils.MustHandleAction(t, game, model.PlayerAction{PlayerID: witch.ID, Type: model.CmdSelect, TargetID: ally.ID})

	if len(ally.Hand) != 2 || len(witch.Hand) != 4 || witch.Gem != 0 || witch.Crystal != 0 {
		t.Fatalf("pay one magic, ally draws one, then original attack draws two: witch=%+v ally=%+v", witch, ally)
	}
	paid := 0
	for _, card := range game.State.DiscardPile {
		if card.ID == "doll_magic" {
			paid++
		}
	}
	if paid != 1 || len(game.State.PendingDamageQueue) != 0 || game.State.PendingInterrupt != nil || len(game.State.CombatStack) != 0 {
		t.Fatalf("cost must be paid once and original attack fully resume: paid=%d damage=%+v interrupt=%+v combat=%+v", paid, game.State.PendingDamageQueue, game.State.PendingInterrupt, game.State.CombatStack)
	}
	for _, card := range witch.Hand {
		if card.ID == "doll_magic" {
			t.Fatal("paid card must not return to hand after attack resumes")
		}
	}
	foundOriginalDamage := false
	for _, event := range observer.Events {
		if result := event.DamageDealt; event.Type == model.EventDamageDealt && result != nil && result.SourceID == attacker.ID && result.TargetID == witch.ID && result.Damage == 2 {
			foundOriginalDamage = true
		}
	}
	if !foundOriginalDamage || !game.IsActionSelectionWindow() || game.State.PlayerOrder[game.State.CurrentTurn] != witch.ID {
		t.Fatalf("substitute must not replace original damage or strand the next action: damage=%t state=%s", foundOriginalDamage, game.RuntimeStateLabel())
	}
}
