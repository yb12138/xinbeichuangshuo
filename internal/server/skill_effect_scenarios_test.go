package server

import (
	"encoding/json"
	"fmt"
	"os"
	"slices"
	"testing"

	"starcup-engine/internal/model"
	"starcup-engine/internal/testutils"
)

// Scenarios arrange only the gameplay preconditions. Commands, damage, timing
// hooks, public deltas and the resulting skill nodes all use production paths.
func newSkillEffectScenario(t *testing.T, role string) *Room {
	t.Helper()
	order := []string{"p1", "p2", "p3"}
	room := newCauseFlowRoom(t, map[string]string{"p1": role, "p2": "berserker", "p3": "berserker"},
		map[string]model.Camp{"p1": model.RedCamp, "p2": model.BlueCamp, "p3": model.BlueCamp}, order)
	setActivePlayer(room, "p1")
	st := room.Engine.State
	st.PendingInterrupt = nil
	st.InterruptQueue = nil
	st.TurnStage = model.TurnStageActionExecution
	st.CombatStage = model.CombatStageNone
	st.Subflow = model.SubflowNone
	for _, p := range st.Players {
		p.Hand = nil
		p.Heal = 0
		p.TurnState = model.NewPlayerTurnState()
	}
	room.resetPublicTimelineSnapshot()
	return room
}

func requireScenarioFlow(t *testing.T, room *Room, skill, entry string, matches func(ActionFlowNodeDTO) bool) {
	t.Helper()
	var candidates []ActionFlowNodeDTO
	for _, flow := range replayFlows(room) {
		for _, node := range skillNodes(flow, skill) {
			candidates = append(candidates, node)
			if node.ActorUserID != "p1" || node.CauseID == "" || node.SkillName == "" || !matches(node) {
				continue
			}
			if os.Getenv("STARCUP_TRACE_SKILL_TESTS") == "1" {
				body, err := json.Marshal(map[string]any{"skill": node.SkillID, "actor": node.ActorUserID, "targets": append([]string{}, node.TargetUserIDs...), "kind": "action_flow_skill", "entry": entry})
				if err != nil {
					t.Fatal(err)
				}
				fmt.Printf("STARCUP_SCENARIO_FLOW %s\n", body)
			}
			return
		}
	}
	t.Fatalf("expected a cause-backed %s node with its gameplay result, candidates=%+v", skill, candidates)
}

func chooseOfferedSkill(t *testing.T, room *Room, id string) {
	t.Helper()
	intr := room.Engine.State.PendingInterrupt
	if intr == nil {
		t.Fatalf("engine did not offer %s", id)
	}
	i := slices.Index(intr.SkillIDs, id)
	if i < 0 {
		t.Fatalf("expected %s among %v (%s)", id, intr.SkillIDs, intr.Type)
	}
	testutils.MustHandleAction(t, room.Engine, model.PlayerAction{PlayerID: intr.PlayerID, Type: model.CmdSelect, Selections: []int{i}})
}

func chooseScenarioTarget(t *testing.T, room *Room, choice, target string) {
	t.Helper()
	testutils.RequireChoicePrompt(t, room.Engine, "p1", choice)
	prompt := room.Engine.BuildPendingInterruptPrompt()
	for i, opt := range prompt.Options {
		if opt.TargetID == target || opt.ID == target {
			testutils.MustHandleAction(t, room.Engine, model.PlayerAction{PlayerID: "p1", Type: model.CmdSelect, Selections: []int{i}})
			return
		}
	}
	t.Fatalf("%s missing from %s: %+v", target, choice, prompt.Options)
}

func TestSkillEffectScenarioBloodBarrier(t *testing.T) {
	room := newSkillEffectScenario(t, "crimson_sword_spirit")
	g := room.Engine
	p := g.State.Players["p1"]
	p.Tokens["css_blood"] = 1
	room.resetPublicTimelineSnapshot()
	g.AddPendingDamage(model.PendingDamage{SourceID: "p2", TargetID: p.ID, Damage: 2, DamageType: model.MagicAttack})
	if !g.ProcessPendingDamages() {
		t.Fatal("expected the actual incoming spell damage to offer 血气屏障")
	}
	chooseOfferedSkill(t, room, "css_blood_barrier")
	chooseScenarioTarget(t, room, "css_blood_barrier_target", "p3")
	g.Drive()
	if p.Tokens["css_blood"] != 0 || len(p.Hand) != 1 || len(g.State.Players["p3"].Hand) != 1 || len(g.State.Players["p2"].Hand) != 0 {
		t.Fatal("expected 1 blood spent, 1 resisted damage and 1 reflected to the selected opponent")
	}
	requireScenarioFlow(t, room, "css_blood_barrier", "HandleAction", func(n ActionFlowNodeDTO) bool {
		return slices.Equal(n.TargetUserIDs, []string{"p1", "p3"})
	})
}

func TestSkillEffectScenarioDualEcho(t *testing.T) {
	room := newSkillEffectScenario(t, "war_homunculus")
	g := room.Engine
	p := g.State.Players["p1"]
	p.Crystal = 1
	room.resetPublicTimelineSnapshot()
	g.AddPendingDamage(model.PendingDamage{SourceID: p.ID, TargetID: "p2", Damage: 2, DamageType: model.MagicAttack})
	if !g.ProcessPendingDamages() {
		t.Fatal("expected outgoing damage to offer 双重回响")
	}
	chooseOfferedSkill(t, room, "hom_dual_echo")
	chooseScenarioTarget(t, room, "hom_dual_echo_target", "p3")
	g.Drive()
	if p.Crystal != 0 || len(g.State.Players["p2"].Hand) != 2 || len(g.State.Players["p3"].Hand) != 2 {
		t.Fatalf("echo did not settle both recipients, energy=%d hands=%d/%d", p.Crystal, len(g.State.Players["p2"].Hand), len(g.State.Players["p3"].Hand))
	}
	requireScenarioFlow(t, room, "hom_dual_echo", "HandleAction", func(n ActionFlowNodeDTO) bool {
		return slices.Equal(n.TargetUserIDs, []string{"p3"})
	})
}

func TestSkillEffectScenarioCalmMind(t *testing.T) {
	room := newSkillEffectScenario(t, "crimson_knight")
	g := room.Engine
	p := g.State.Players["p1"]
	p.Crystal = 1
	p.Form = model.FormCrimsonKnightHotBlooded
	p.Hand = []model.Card{{ID: "strike", Name: "火焰斩", Type: model.CardTypeAttack, Element: model.ElementFire, Damage: 1}}
	room.resetPublicTimelineSnapshot()
	testutils.MustHandleAction(t, g, model.PlayerAction{PlayerID: p.ID, Type: model.CmdAttack, CardID: "strike", TargetID: "p2"})
	if intr := g.State.PendingInterrupt; intr != nil && slices.Contains(intr.SkillIDs, "crk_crimson_pact") {
		testutils.MustHandleAction(t, g, model.PlayerAction{PlayerID: p.ID, Type: model.CmdCancel})
	}
	testutils.MustHandleAction(t, g, model.PlayerAction{PlayerID: "p2", Type: model.CmdRespond, ExtraArgs: []string{"take"}})
	chooseOfferedSkill(t, room, "crk_calm_mind")
	if p.Crystal != 0 || p.Form != "" {
		t.Fatalf("expected to pay and leave 热血沸腾, got energy=%d form=%s", p.Crystal, p.Form)
	}
	requireScenarioFlow(t, room, "crk_calm_mind", "HandleAction", func(n ActionFlowNodeDTO) bool {
		return hasDelta(n.Deltas, "crystal", -1)
	})
}

func TestSkillEffectScenarioAutoFill(t *testing.T) {
	room := newSkillEffectScenario(t, "holy_bow")
	g := room.Engine
	p := g.State.Players["p1"]
	p.Crystal = 1
	g.State.TurnStage = model.TurnStageTurnEnd
	room.resetPublicTimelineSnapshot()
	g.Drive()
	for _, choice := range []string{"hb_auto_fill_resource", "hb_auto_fill_gain"} {
		testutils.RequireChoicePrompt(t, g, "p1", choice)
		testutils.MustHandleAction(t, g, model.PlayerAction{PlayerID: p.ID, Type: model.CmdSelect, Selections: []int{0}})
	}
	if p.Crystal != 0 || p.Tokens["hb_faith"] != 1 {
		t.Fatal("expected the selected crystal to grant one faith")
	}
	requireScenarioFlow(t, room, "hb_auto_fill", "HandleAction", func(n ActionFlowNodeDTO) bool {
		return hasDelta(n.Deltas, "token:hb_faith", 1)
	})
}

func TestSkillEffectScenarioRoseCourtyard(t *testing.T) {
	room := newSkillEffectScenario(t, "crimson_sword_spirit")
	g := room.Engine
	p := g.State.Players["p1"]
	p.Crystal = 1
	g.State.TurnStage = model.TurnStageTurnStart
	room.resetPublicTimelineSnapshot()
	g.Drive()
	chooseOfferedSkill(t, room, "css_dance")
	testutils.RequireChoicePrompt(t, g, "p1", "css_dance_mode")
	testutils.MustHandleAction(t, g, model.PlayerAction{PlayerID: p.ID, Type: model.CmdSelect, Selections: []int{0}})
	if p.HasExclusiveCard(p.Character.ID, "血蔷薇庭院") {
		t.Fatal("the exclusive card should be on the field")
	}
	g.State.TurnStage = model.TurnStageTurnEnd
	g.Drive()
	if !p.HasExclusiveCard(p.Character.ID, "血蔷薇庭院") {
		t.Fatal("庭院 did not return at its owner's final turn end")
	}
	requireScenarioFlow(t, room, "css_rose_courtyard", "Drive", func(n ActionFlowNodeDTO) bool {
		for _, delta := range n.Deltas {
			if delta.FieldCard != nil && delta.FieldCard.Effect == model.EffectRoseCourtyard {
				return true
			}
		}
		return false
	})
}
