package blood_priestess_test

import (
	"fmt"
	"testing"

	"starcup-engine/internal/engine"
	"starcup-engine/internal/model"
	"starcup-engine/internal/testutils"
)

func TestBloodPriestessBloodWail_NaturalActionAcceptsEachXAndResumesAfterOrderedDamage(t *testing.T) {
	for x := 0; x <= 2; x++ {
		t.Run(fmt.Sprintf("X=%d", x), func(t *testing.T) {
			observer := &testutils.CaptureObserver{}
			game := engine.NewGameEngine(observer)
			if err := game.AddPlayer("priestess", "巫女", "blood_priestess", model.RedCamp); err != nil {
				t.Fatal(err)
			}
			if err := game.AddPlayer("enemy", "敌方", "archer", model.BlueCamp); err != nil {
				t.Fatal(err)
			}
			actor, target := game.State.Players["priestess"], game.State.Players["enemy"]
			actor.TurnState, target.TurnState = model.NewPlayerTurnState(), model.NewPlayerTurnState()
			actor.IsActive, actor.Form, actor.Gem, actor.Crystal = true, model.FormBloodPriestessBleeding, 2, 1
			for i := 0; i < 3; i++ {
				actor.Hand = append(actor.Hand, model.Card{ID: fmt.Sprintf("original_%d", i), Name: "原有手牌", Type: model.CardTypeAttack, Element: model.ElementEarth})
			}
			actor.ExclusiveCards = append(actor.ExclusiveCards, model.Card{ID: "wail_exclusive", Name: "血之悲鸣", Type: model.CardTypeMagic, Element: model.ElementDark, ExclusiveChar1: "blood_priestess", ExclusiveSkill1: "血之悲鸣"})
			target.Hand = []model.Card{{ID: "target_original", Name: "目标原有牌", Type: model.CardTypeAttack, Element: model.ElementFire}}
			for i := 0; i < 20; i++ {
				game.State.Deck = append(game.State.Deck, model.Card{ID: fmt.Sprintf("wail_draw_%d", i), Name: "普通摸牌", Type: model.CardTypeAttack, Element: model.ElementEarth})
			}
			game.State.CurrentTurn = 0
			game.State.TurnStage = model.TurnStageActionExecution
			game.State.RedMorale, game.State.BlueMorale = 15, 15
			testutils.MustHandleAction(t, game, model.PlayerAction{PlayerID: actor.ID, Type: model.CmdSkill, SkillID: "bp_blood_wail", TargetID: target.ID})
			testutils.RequireChoicePrompt(t, game, actor.ID, "bp_blood_wail_x")
			prompt := game.GetCurrentPrompt()
			if len(prompt.Options) != 3 || prompt.Options[x].ID != fmt.Sprint(x) || len(actor.Hand) != 3 || len(target.Hand) != 1 || len(game.State.PendingDamageQueue) != 0 {
				t.Fatalf("numeric stage must expose 0..2 before any damage: prompt=%+v", prompt)
			}
			if actor.HasExclusiveCard("blood_priestess", "血之悲鸣") {
				t.Fatal("skill framework should consume the matching exclusive card before the X prompt")
			}
			testutils.MustHandleAction(t, game, model.PlayerAction{PlayerID: actor.ID, Type: model.CmdSelect, Selections: []int{x}})
			damage := x + 1
			if len(target.Hand) != 1+damage || len(actor.Hand) != 3+damage || actor.Gem != 2 || actor.Crystal != 1 {
				t.Fatalf("X=%d should cause each participant to draw %d, no extra energy fee: actor=%+v target=%+v", x, damage, actor, target)
			}
			var dealt []model.DamageDealtPayload
			for _, event := range observer.Events {
				if event.Type == model.EventDamageDealt && event.DamageDealt != nil && event.DamageDealt.SourceID == actor.ID {
					dealt = append(dealt, *event.DamageDealt)
				}
			}
			if len(dealt) != 2 || dealt[0].TargetID != target.ID || dealt[1].TargetID != actor.ID || dealt[0].Damage != damage || dealt[1].Damage != damage || dealt[0].DamageType != string(model.MagicAttack) || dealt[1].DamageType != string(model.MagicAttack) {
				t.Fatalf("wail must resolve target first, then self, as two magic segments: %+v", dealt)
			}
			if len(game.State.PendingDamageQueue) != 0 || game.State.PendingInterrupt != nil || !game.IsActionSelectionWindow() || game.State.PlayerOrder[game.State.CurrentTurn] != target.ID {
				t.Fatalf("wail must finish both damage segments and restore normal action selection: %s interrupt=%+v", game.RuntimeStateLabel(), game.State.PendingInterrupt)
			}
			paid := 0
			for _, card := range game.State.DiscardPile {
				if card.ID == "wail_exclusive" {
					paid++
				}
			}
			if paid != 1 || game.State.RedMorale != 15 || game.State.BlueMorale != 15 {
				t.Fatalf("exclusive must be consumed once and no overflow morale fabricated: cost=%d morale=%d/%d", paid, game.State.RedMorale, game.State.BlueMorale)
			}
		})
	}
}
