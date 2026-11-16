package engine

import (
	"testing"

	"starcup-engine/internal/model"
)

func newSaintHealPresentationPath(t *testing.T) *GameEngine {
	t.Helper()
	game := NewGameEngine(nil)
	for _, player := range []struct {
		id, name, role string
		camp           model.Camp
	}{
		{"saint", "圣女", "saintess", model.RedCamp},
		{"ally", "同伴", "angel", model.RedCamp},
		{"enemy", "对方神官", "priest", model.BlueCamp},
	} {
		if err := game.AddPlayer(player.id, player.name, player.role, player.camp); err != nil {
			t.Fatal(err)
		}
	}
	game.State.CurrentTurn = 0
	game.State.TurnStage = model.TurnStageActionExecution
	caster := game.State.Players["saint"]
	caster.IsActive = true
	caster.TurnState = model.NewPlayerTurnState()
	caster.Crystal = 1
	game.State.Players["ally"].Heal = 1
	game.State.Players["enemy"].Heal = 2
	return game
}

func beginSaintHealPresentationAllocation(t *testing.T, game *GameEngine, targets []string) {
	t.Helper()
	if err := game.HandleAction(model.PlayerAction{
		PlayerID: "saint", Type: model.CmdSkill, SkillID: "saint_heal", TargetIDs: targets,
	}); err != nil {
		t.Fatalf("declare saint heal: %v", err)
	}
	prompt := game.GetCurrentPrompt()
	if prompt == nil || prompt.ChoiceType != "saint_heal_allocate" || prompt.PlayerID != "saint" {
		t.Fatalf("expected caster's real allocation prompt, got %+v", prompt)
	}
	if len(prompt.Options) != 2 || prompt.Options[0].TargetID != targets[0] || prompt.Options[1].TargetID != targets[1] {
		t.Fatalf("allocation prompt must retain submitted target order: %+v", prompt.Options)
	}
	if prompt.ResponseContext == nil || prompt.ResponseContext.AllocationTotal == nil || *prompt.ResponseContext.AllocationTotal != 3 ||
		prompt.ResponseContext.AllocationMin == nil || *prompt.ResponseContext.AllocationMin != 0 {
		t.Fatalf("expected authoritative budget 3 permitting zero, got %+v", prompt.ResponseContext)
	}
	if game.State.Players["saint"].Crystal != 0 {
		t.Fatal("skill declaration must pay the single crystal before allocation")
	}
	if game.State.Players["ally"].Heal != 1 || game.State.Players["enemy"].Heal != 2 {
		t.Fatal("declaring the two targets must not apply an automatic 2/1 allocation")
	}
}

func completeSaintHealPresentationAllocation(t *testing.T, game *GameEngine, amounts []int, wantAlly, wantEnemy int) {
	t.Helper()
	if err := game.HandleAction(model.PlayerAction{
		PlayerID: "saint", Type: model.CmdSelect, Selections: amounts,
	}); err != nil {
		t.Fatalf("submit allocation %v: %v", amounts, err)
	}
	if ally, enemy := game.State.Players["ally"].Heal, game.State.Players["enemy"].Heal; ally != wantAlly || enemy != wantEnemy {
		t.Fatalf("allocation %v produced ally=%d enemy=%d, want ally=%d enemy=%d", amounts, ally, enemy, wantAlly, wantEnemy)
	}
	caster := game.State.Players["saint"]
	if caster.Heal != 0 {
		t.Fatalf("the caster was not selected and must not receive healing, got %d", caster.Heal)
	}
	if caster.Crystal != 0 || caster.TurnState.UsedSkillCounts["saint_heal"] != 1 {
		t.Fatalf("allocation must not pay or activate the skill a second time: crystal=%d uses=%d", caster.Crystal, caster.TurnState.UsedSkillCounts["saint_heal"])
	}
	if game.State.PendingInterrupt != nil || !game.IsActionSelectionWindow() || caster.TurnState.CurrentExtraAction != model.ExtraActionAny {
		t.Fatalf("allocation must finish into the caster's unrestricted extra action, state=%s interrupt=%+v extra=%q", game.RuntimeStateLabel(), game.State.PendingInterrupt, caster.TurnState.CurrentExtraAction)
	}
}

func TestPresentationPathSaintHealAllocation_ZeroAndThreeAcrossCamps(t *testing.T) {
	game := newSaintHealPresentationPath(t)
	beginSaintHealPresentationAllocation(t, game, []string{"ally", "enemy"})
	// Zero leaves the ally's existing treatment untouched; all three go to the opposing priest.
	completeSaintHealPresentationAllocation(t, game, []int{0, 3}, 1, 5)
}

func TestPresentationPathSaintHealAllocation_PartialBudgetAddsToExistingTreatment(t *testing.T) {
	game := newSaintHealPresentationPath(t)
	beginSaintHealPresentationAllocation(t, game, []string{"enemy", "ally"})
	// Reverse target order and deliberately leave one of the three points unspent.
	completeSaintHealPresentationAllocation(t, game, []int{1, 1}, 2, 3)
}

func TestPresentationPathSaintHealAllocation_AllZeroStillCompletesThePaidSkill(t *testing.T) {
	game := newSaintHealPresentationPath(t)
	beginSaintHealPresentationAllocation(t, game, []string{"enemy", "ally"})
	// A zero allocation is a legal committed effect, not a decline or a refund.
	completeSaintHealPresentationAllocation(t, game, []int{0, 0}, 1, 2)
}
