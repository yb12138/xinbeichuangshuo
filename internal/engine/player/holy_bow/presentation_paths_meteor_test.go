package holy_bow_test

import (
	"testing"

	"starcup-engine/internal/engine"
	"starcup-engine/internal/model"
	"starcup-engine/internal/rules"
	"starcup-engine/internal/testutils"
)

func TestPresentationMeteorBullet_NaturalAttackPaysChosenResourceAndResumes(t *testing.T) {
	for _, cost := range []struct {
		name                string
		option              int
		wantHeal, wantFaith int
	}{
		{name: "heal", option: 0, wantHeal: 1, wantFaith: 2},
		{name: "faith", option: 1, wantHeal: 2, wantFaith: 1},
	} {
		t.Run(cost.name, func(t *testing.T) {
			observer := &testutils.CaptureObserver{}
			game := engine.NewGameEngine(observer)
			for _, player := range []struct {
				id, role string
				camp     model.Camp
			}{
				{"bow", "holy_bow", model.RedCamp},
				{"enemy", "adventurer", model.BlueCamp},
				{"ally", "angel", model.RedCamp},
			} {
				if err := game.AddPlayer(player.id, player.id, player.role, player.camp); err != nil {
					t.Fatal(err)
				}
			}
			bow, ally, enemy := game.State.Players["bow"], game.State.Players["ally"], game.State.Players["enemy"]
			bow.IsActive = true
			bow.TurnState = model.NewPlayerTurnState()
			bow.Form = model.FormHolyBowHolyGlory
			bow.Heal, bow.Tokens["hb_faith"] = 2, 2
			// Keep the independent turn-end auto-fill choice out of this attack fixture.
			bow.Gem, bow.Crystal = 0, 0
			attack := holyBowTestCard("meteor-attack", "火焰斩", model.CardTypeAttack, model.ElementFire, 2)
			attack.Faction = "幻" // Heavenly Bow reduces this attack to one; it does not add faith on hit.
			bow.Hand = []model.Card{attack}
			game.State.CurrentTurn = 0
			game.State.TurnStage = model.TurnStageActionExecution
			game.State.Deck = rules.InitDeck()

			// Enter through the real attack declaration timing, not a seeded choice interrupt.
			testutils.MustHandleAction(t, game, model.PlayerAction{PlayerID: "bow", Type: model.CmdAttack, TargetID: "enemy", CardID: attack.ID})
			testutils.ChooseResponseSkillByID(t, game, "bow", "hb_meteor_bullet")
			testutils.RequireChoicePrompt(t, game, "bow", "hb_meteor_bullet_cost")
			testutils.RequireSingleSkillActivation(t, observer, "hb_meteor_bullet", "bow")
			prompt := game.BuildChoicePrompt()
			if prompt == nil || len(prompt.Options) != 2 {
				t.Fatalf("both owned resources must produce a real cost branch, got %+v", prompt)
			}
			if bow.Heal != 2 || bow.Tokens["hb_faith"] != 2 || ally.Heal != 0 {
				t.Fatal("opening the cost branch must not pay or grant treatment")
			}
			testutils.MustHandleAction(t, game, model.PlayerAction{PlayerID: "bow", Type: model.CmdSelect, Selections: []int{cost.option}})
			testutils.RequireChoicePrompt(t, game, "bow", "hb_meteor_bullet_target")
			if bow.Heal != 2 || bow.Tokens["hb_faith"] != 2 || ally.Heal != 0 {
				t.Fatal("choosing the resource branch must defer payment until a target is confirmed")
			}
			prompt = game.BuildChoicePrompt()
			allyIndex := -1
			for index, option := range prompt.Options {
				if option.TargetID == "enemy" {
					t.Fatal("meteor treatment must not offer an enemy")
				}
				if option.TargetID == "ally" {
					allyIndex = index
				}
			}
			if allyIndex < 0 {
				t.Fatalf("expected the teammate in the real target options, got %+v", prompt)
			}
			testutils.MustHandleAction(t, game, model.PlayerAction{PlayerID: "bow", Type: model.CmdSelect, Selections: []int{allyIndex}})
			testutils.RequireSingleSkillTargetConfirmation(t, observer, "hb_meteor_bullet", "ally")
			if bow.Heal != cost.wantHeal || bow.Tokens["hb_faith"] != cost.wantFaith || ally.Heal != 1 {
				t.Fatalf("wrong one-time %s payment or treatment: bow heal=%d faith=%d ally heal=%d", cost.name, bow.Heal, bow.Tokens["hb_faith"], ally.Heal)
			}
			if game.State.PendingInterrupt != nil || !game.IsCombatInteractionWindow() || len(game.State.CombatStack) != 1 || game.State.CombatStack[0].TargetID != "enemy" {
				t.Fatalf("meteor must resume the original attack's defender response, state=%s interrupt=%+v combat=%+v", game.RuntimeStateLabel(), game.State.PendingInterrupt, game.State.CombatStack)
			}
			testutils.MustHandleAction(t, game, model.PlayerAction{PlayerID: "enemy", Type: model.CmdRespond, ExtraArgs: []string{"take"}})
			if len(enemy.Hand) != 1 || len(game.State.PendingDamageQueue) != 0 || len(game.State.CombatStack) != 0 {
				t.Fatalf("original attack must finish exactly once with one actual damage draw, hand=%d pending=%+v combat=%+v", len(enemy.Hand), game.State.PendingDamageQueue, game.State.CombatStack)
			}
			if bow.Heal != cost.wantHeal || bow.Tokens["hb_faith"] != cost.wantFaith || ally.Heal != 1 {
				t.Fatal("resuming and finishing the attack must not pay the meteor cost or heal the ally twice")
			}
			damageEvents := 0
			for _, event := range observer.Events {
				if event.DamageDealt == nil {
					continue
				}
				if event.DamageDealt.SourceID != "bow" || event.DamageDealt.TargetID != "enemy" || event.DamageDealt.Damage != 1 || event.DamageDealt.DamageType != string(model.AttackDamage) {
					t.Fatalf("unexpected real damage after meteor: %+v", event.DamageDealt)
				}
				damageEvents++
			}
			if damageEvents != 1 {
				t.Fatalf("expected one original attack settlement, got %d", damageEvents)
			}
		})
	}
}
