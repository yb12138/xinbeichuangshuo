package onmyoji_test

import (
	"fmt"
	"testing"

	"starcup-engine/internal/engine"
	"starcup-engine/internal/model"
	"starcup-engine/internal/testutils"
)

type lifeBarrierFixture struct {
	game                 *engine.GameEngine
	actor, first, second *model.Player
	observer             *testutils.CaptureObserver
}

func newLifeBarrierFixture(t *testing.T, shikigami bool) lifeBarrierFixture {
	t.Helper()
	observer := &testutils.CaptureObserver{}
	game := engine.NewGameEngine(observer)
	for _, spec := range []struct {
		id, role string
		camp     model.Camp
	}{
		{"onmyoji", "onmyoji", model.RedCamp},
		{"first_ally", "archer", model.RedCamp},
		{"second_ally", "archer", model.RedCamp},
		{"enemy", "archer", model.BlueCamp},
	} {
		if err := game.AddPlayer(spec.id, spec.id, spec.role, spec.camp); err != nil {
			t.Fatal(err)
		}
		game.State.Players[spec.id].TurnState = model.NewPlayerTurnState()
		game.State.Players[spec.id].Hand = []model.Card{{ID: spec.id + "_card", Name: "普通攻击", Type: model.CardTypeAttack, Element: model.ElementFire, Faction: "咏", Damage: 2}}
	}
	actor := game.State.Players["onmyoji"]
	actor.Hand = []model.Card{
		{ID: "first_fire", Name: "第一组火", Type: model.CardTypeAttack, Element: model.ElementFire, Faction: "咏", Damage: 2},
		{ID: "first_water", Name: "第一组水", Type: model.CardTypeAttack, Element: model.ElementWater, Faction: "咏", Damage: 2},
		{ID: "second_wind", Name: "第二组风", Type: model.CardTypeAttack, Element: model.ElementWind, Faction: "幻", Damage: 2},
		{ID: "second_dark", Name: "第二组暗", Type: model.CardTypeAttack, Element: model.ElementDark, Faction: "幻", Damage: 2},
	}
	actor.IsActive, actor.Crystal = true, 2
	if shikigami {
		actor.Form = model.FormOnmyojiShikigami
	}
	game.State.CurrentTurn = 0
	game.State.TurnStage = model.TurnStageActionExecution
	game.State.RedMorale, game.State.BlueMorale = 15, 15
	for i := 0; i < 20; i++ {
		game.State.Deck = append(game.State.Deck, model.Card{ID: fmt.Sprintf("draw_%d", i), Name: "普通摸牌", Type: model.CardTypeAttack, Element: model.ElementEarth, Faction: "血", Damage: 2})
	}
	return lifeBarrierFixture{game, actor, game.State.Players["first_ally"], game.State.Players["second_ally"], observer}
}

func startLifeBarrier(t *testing.T, f lifeBarrierFixture) {
	t.Helper()
	testutils.MustHandleAction(t, f.game, model.PlayerAction{PlayerID: f.actor.ID, Type: model.CmdSkill, SkillID: "onmyoji_life_barrier"})
	testutils.RequireChoicePrompt(t, f.game, f.actor.ID, "onmyoji_life_barrier_mode")
}

func selectLifeBarrierOption(t *testing.T, f lifeBarrierFixture, playerID, optionID string) {
	t.Helper()
	prompt := f.game.GetCurrentPrompt()
	if prompt == nil || prompt.PlayerID != playerID {
		t.Fatalf("expected prompt owned by %s, got %+v", playerID, prompt)
	}
	for index, option := range prompt.Options {
		if option.ID == optionID {
			testutils.MustHandleAction(t, f.game, model.PlayerAction{PlayerID: playerID, Type: model.CmdSelect, Selections: []int{index}})
			return
		}
	}
	t.Fatalf("option %q missing from %+v", optionID, prompt.Options)
}

func requireLifeBarrierSelfDamage(t *testing.T, f lifeBarrierFixture, expected int) {
	t.Helper()
	count := 0
	for _, event := range f.observer.Events {
		if event.Type == model.EventDamageDealt && event.DamageDealt != nil && event.DamageDealt.SourceID == f.actor.ID && event.DamageDealt.TargetID == f.actor.ID {
			count++
			if event.DamageDealt.Damage != expected || event.DamageDealt.DamageType != string(model.MagicAttack) {
				t.Fatalf("unexpected self damage: %+v", event.DamageDealt)
			}
		}
	}
	if count != 1 {
		t.Fatalf("expected one self-damage result, got %d", count)
	}
}

func TestOnmyojiLifeBarrier_SupportSelectsAllyThenResolvesSelfDamage(t *testing.T) {
	f := newLifeBarrierFixture(t, false)
	beforeHand := len(f.actor.Hand)
	startLifeBarrier(t, f)
	if f.actor.Crystal != 1 || f.actor.Tokens["onmyoji_ghost_fire"] != 1 || f.second.Gem != 0 || f.second.Heal != 0 {
		t.Fatalf("energy and ghost fire are paid before mode; support not yet applied: actor=%+v ally=%+v", f.actor, f.second)
	}
	selectLifeBarrierOption(t, f, f.actor.ID, "0")
	testutils.RequireChoicePrompt(t, f.game, f.actor.ID, "onmyoji_life_barrier_support_target")
	testutils.MustHandleAction(t, f.game, model.PlayerAction{PlayerID: f.actor.ID, Type: model.CmdSelect, TargetID: f.second.ID})
	if f.second.Gem != 1 || f.second.Heal != 1 || f.first.Gem != 0 || f.first.Heal != 0 {
		t.Fatalf("only the selected ally should receive support: first=%+v second=%+v", f.first, f.second)
	}
	if f.actor.Crystal != 1 || len(f.actor.Hand) != beforeHand+1 || f.game.State.RedMorale != 15 {
		t.Fatalf("self-damage must draw once without paying again: crystal=%d hand=%d morale=%d", f.actor.Crystal, len(f.actor.Hand), f.game.State.RedMorale)
	}
	requireLifeBarrierSelfDamage(t, f, 1)
}

func TestOnmyojiLifeBarrier_ThreeGhostFireOverflowKeepsMoraleAndHonorsAllyCap(t *testing.T) {
	f := newLifeBarrierFixture(t, false)
	f.actor.Tokens["onmyoji_ghost_fire"] = 2
	for len(f.actor.Hand) < f.game.GetMaxHand(f.actor) {
		f.actor.Hand = append(f.actor.Hand, model.Card{ID: fmt.Sprintf("extra_%d", len(f.actor.Hand)), Name: "原有手牌", Type: model.CardTypeAttack, Element: model.ElementEarth})
	}
	beforeHand := len(f.actor.Hand)
	f.second.Gem = f.game.GetPlayerEnergyCap(f.second)
	f.second.Heal = f.second.MaxHeal
	startLifeBarrier(t, f)
	selectLifeBarrierOption(t, f, f.actor.ID, "0")
	testutils.MustHandleAction(t, f.game, model.PlayerAction{PlayerID: f.actor.ID, Type: model.CmdSelect, TargetID: f.second.ID})
	testutils.RequireChoicePrompt(t, f.game, f.actor.ID, "system_discard_cards")
	if len(f.actor.Hand) != beforeHand+3 || f.second.Gem != f.game.GetPlayerEnergyCap(f.second) || f.second.Heal != f.second.MaxHeal {
		t.Fatalf("self damage is 3 and capped support must not overfill: hand=%d ally=%+v", len(f.actor.Hand), f.second)
	}
	requireLifeBarrierSelfDamage(t, f, 3)
	testutils.MustHandleAction(t, f.game, model.PlayerAction{PlayerID: f.actor.ID, Type: model.CmdSelect, CardIDs: []string{"draw_0", "draw_1", "draw_2"}})
	if f.game.State.RedMorale != 15 || len(f.actor.Hand) != beforeHand || f.actor.Crystal != 1 {
		t.Fatalf("three-ghost self damage must not lose morale on overflow: morale=%d hand=%d crystal=%d", f.game.State.RedMorale, len(f.actor.Hand), f.actor.Crystal)
	}
}

func runLifeBarrierRelease(t *testing.T, gemSubstitute bool, comboID, targetID string, removedIDs, keptIDs []string) {
	t.Helper()
	f := newLifeBarrierFixture(t, true)
	if gemSubstitute {
		f.actor.Crystal, f.actor.Gem = 0, 1
	}
	startLifeBarrier(t, f)
	selectLifeBarrierOption(t, f, f.actor.ID, "1")
	testutils.RequireChoicePrompt(t, f.game, f.actor.ID, "onmyoji_life_barrier_release_combo")
	if len(f.actor.Hand) != 4 || f.actor.Form != model.FormOnmyojiShikigami {
		t.Fatalf("opening combo selection must not pay hand cards or leave form")
	}
	selectLifeBarrierOption(t, f, f.actor.ID, comboID)
	testutils.RequireChoicePrompt(t, f.game, f.actor.ID, "onmyoji_life_barrier_release_target")
	if len(f.actor.Hand) != 2 || f.actor.Form != "" || f.actor.Tokens["onmyoji_ghost_fire"] != 1 {
		t.Fatalf("combo submission should pay exactly two and leave form: actor=%+v", f.actor)
	}
	for _, want := range keptIDs {
		found := false
		for _, card := range f.actor.Hand {
			found = found || card.ID == want
		}
		if !found {
			t.Fatalf("unselected card %s must stay in hand: %+v", want, f.actor.Hand)
		}
	}
	for _, want := range removedIDs {
		found := false
		for _, card := range f.game.State.DiscardPile {
			found = found || card.ID == want
		}
		if !found {
			t.Fatalf("selected combo card %s must be publicly discarded", want)
		}
	}
	testutils.MustHandleAction(t, f.game, model.PlayerAction{PlayerID: f.actor.ID, Type: model.CmdSelect, TargetID: targetID})
	testutils.RequireChoicePrompt(t, f.game, targetID, "system_discard_cards")
	prompt := f.game.GetCurrentPrompt()
	if len(prompt.Options) != 1 || prompt.Options[0].CardID != targetID+"_card" {
		t.Fatalf("discard prompt must show only the chosen ally's own card: %+v", prompt)
	}
	testutils.MustHandleAction(t, f.game, model.PlayerAction{PlayerID: targetID, Type: model.CmdSelect, CardIDs: []string{targetID + "_card"}})
	if len(f.game.State.Players[targetID].Hand) != 0 || len(f.actor.Hand) != 2 || f.actor.Gem != 0 || f.actor.Crystal != map[bool]int{false: 1, true: 0}[gemSubstitute] {
		t.Fatalf("release must charge energy only once and discard chosen ally's card: actor=%+v target=%+v", f.actor, f.game.State.Players[targetID])
	}
	other := f.first
	if targetID == other.ID {
		other = f.second
	}
	if len(other.Hand) != 1 || other.Heal != 0 || other.Gem != 0 {
		t.Fatalf("unselected ally must stay unchanged: %+v", other)
	}
	if f.game.State.PendingInterrupt != nil && choiceTypeOf(f.game.State.PendingInterrupt) == "system_discard_cards" {
		t.Fatalf("release must finish its discard subflow")
	}
}

func TestOnmyojiLifeBarrier_ReleaseFirstComboTransfersDiscardToChosenAlly(t *testing.T) {
	runLifeBarrierRelease(t, false, "0,1", "second_ally", []string{"first_fire", "first_water"}, []string{"second_wind", "second_dark"})
}

func TestOnmyojiLifeBarrier_ReleaseOtherComboUsesGemSubstitute(t *testing.T) {
	runLifeBarrierRelease(t, true, "2,3", "first_ally", []string{"second_wind", "second_dark"}, []string{"first_fire", "first_water"})
}

func TestOnmyojiLifeBarrier_CancelCannotUndoCommittedEnergyAndGhostFire(t *testing.T) {
	f := newLifeBarrierFixture(t, false)
	startLifeBarrier(t, f)
	pending := f.game.State.PendingInterrupt
	if err := f.game.HandleAction(model.PlayerAction{PlayerID: f.actor.ID, Type: model.CmdCancel}); err == nil {
		t.Fatal("life barrier has no abort/back branch after its immediate ghost-fire effect")
	}
	if f.game.State.PendingInterrupt != pending || f.actor.Crystal != 1 || f.actor.Tokens["onmyoji_ghost_fire"] != 1 || len(f.actor.Hand) != 4 {
		t.Fatalf("denied cancellation must preserve the same prompt and committed state: actor=%+v interrupt=%+v", f.actor, f.game.State.PendingInterrupt)
	}
	// Continue the same legal flow after the cancellation boundary.
	selectLifeBarrierOption(t, f, f.actor.ID, "0")
	testutils.MustHandleAction(t, f.game, model.PlayerAction{PlayerID: f.actor.ID, Type: model.CmdSelect, TargetID: f.first.ID})
	if f.first.Gem != 1 || f.first.Heal != 1 || f.actor.Crystal != 1 {
		t.Fatalf("cancel must not duplicate or erase the subsequent support: actor=%+v ally=%+v", f.actor, f.first)
	}
	requireLifeBarrierSelfDamage(t, f, 1)
}
