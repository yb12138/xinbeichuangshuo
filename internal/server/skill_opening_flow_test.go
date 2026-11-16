package server

import (
	"fmt"
	"slices"
	"testing"

	"starcup-engine/internal/model"
)

func TestStartingResourceSkillsReachLiveAndReplayBeforeFirstAction(t *testing.T) {
	roles := map[string]string{"p1": "arbiter", "p2": "hero", "p3": "war_homunculus", "p4": "holy_bow"}
	camps := map[string]model.Camp{"p1": model.RedCamp, "p2": model.BlueCamp, "p3": model.RedCamp, "p4": model.BlueCamp}
	room := newCauseFlowRoom(t, roles, camps, []string{"p1", "p2", "p3", "p4"})
	owners := map[string]string{"arbiter_law": "p1", "hero_heart": "p2", "hom_battle_pattern": "p3", "hb_heavenly_bow": "p4"}

	history := room.snapshotTimelineHistory()
	opening := string(model.TimingGameInitial)
	firstPID := room.Engine.State.PlayerOrder[room.Engine.State.CurrentTurn]
	firstWindow := fmt.Sprintf("nw-t1-%s", firstPID)
	deals, firstTurnEvents := 0, 0
	flowBySkill := map[string]string{}
	for i, event := range history {
		if event.Reason == "initial_deal" {
			deals++
			if event.NarrativeWindowID != opening || event.TurnID != 0 || event.TurnStage != "" {
				t.Fatalf("initial hand counted as a turn: %+v", event)
			}
		}
		if event.NarrativeWindowID == firstWindow {
			firstTurnEvents++
			if event.TurnID != 1 || len(flowBySkill) != len(owners) {
				t.Fatalf("first turn must follow all opening grants: %+v", event)
			}
		}
		owner, ok := owners[event.SkillID]
		if !ok || event.GameplayType != "skill_activated" {
			continue
		}
		if event.TurnID != 0 || event.NarrativeWindowID != opening || event.Timing != opening || event.ActionID != "" || event.Cause == nil || event.Cause.SkillID != event.SkillID || event.Cause.OwnerID != owner {
			t.Fatalf("wrong origin for opening skill: %+v", event)
		}
		live := buildLiveActionFlows(history[:i], event, room.timelineDisplayName)
		if len(live) != 1 || live[0].FlowID == "" || live[0].ActionID != "" || flowBySkill[event.SkillID] != "" {
			t.Fatalf("opening skill %s needs one independent flow, got %+v", event.SkillID, live)
		}
		nodes := skillNodes(live[0], event.SkillID)
		if len(nodes) != 1 || nodes[0].ActorUserID != owner || !slices.Equal(nodes[0].TargetUserIDs, []string{owner}) {
			t.Fatalf("opening skill %s has wrong node: %+v", event.SkillID, nodes)
		}
		if nodes[0].Timing != opening || live[0].NarrativeWindowID != opening || len(live[0].Edges) != 0 {
			t.Fatalf("opening grant presented as a player action: %+v", live[0])
		}
		for field, want := range map[string]map[string]int{
			"arbiter_law": {"crystal": 2}, "hero_heart": {"crystal": 2},
			"hom_battle_pattern": {"token:hom_war_rune": 3},
			"hb_heavenly_bow":    {"crystal": 2, "token:hb_cannon": 1, "max_heal": 1},
		}[event.SkillID] {
			if !hasDelta(nodes[0].Deltas, field, want) {
				t.Fatalf("%s missing %s gain %d: %+v", event.SkillID, field, want, nodes[0])
			}
		}
		flowBySkill[event.SkillID] = live[0].FlowID
	}
	if len(flowBySkill) != len(owners) || deals != 4 || firstTurnEvents == 0 || room.Engine.TurnNumber() != 1 {
		t.Fatalf("missing initial skill activations: %v", flowBySkill)
	}
	replay := room.buildTimelineReplayNotify()
	if replay == nil || !replay.IsReplay {
		t.Fatal("expected first-turn recovery to include the initial skills")
	}
	for id, flowID := range flowBySkill {
		count := 0
		for _, flow := range replay.ActionFlows {
			if flow.FlowID == flowID {
				count += len(skillNodes(flow, id))
			}
		}
		if count != 1 {
			t.Fatalf("recovering opening skill %s in flow %s produced %d nodes", id, flowID, count)
		}
	}
	p := room.Engine.State.Players
	if p["p1"].Crystal != 2 || p["p2"].Crystal != 2 || p["p3"].Tokens["hom_war_rune"] != 3 || p["p4"].Tokens["hb_cannon"] != 1 {
		t.Fatal("opening skills granted their resources more than once")
	}
	// Even if the same seat gets an extra turn, start a fresh turn window.
	room.Engine.SetNextTurnPlayer(firstPID)
	room.Engine.NextTurn()
	room.Engine.Drive()
	secondWindow := fmt.Sprintf("nw-t2-%s", firstPID)
	history = room.snapshotTimelineHistory()
	last := history[len(history)-1]
	if room.Engine.TurnNumber() != 2 || last.TurnID != 2 || last.NarrativeWindowID != secondWindow {
		t.Fatalf("wrong boundary for the second turn: %+v", last)
	}
	for _, event := range room.buildTimelineReplayNotify().Events {
		if event.NarrativeWindowID == opening {
			t.Fatalf("opening replayed in the second turn: %+v", event)
		}
	}
}

func TestOutOfActionChoiceAndHiddenCardsDoNotStartSkillFlow(t *testing.T) {
	cause := &model.Cause{ID: "c-1", OwnerID: "p1", SkillID: "a-skill"}
	events := []TimelineEvent{
		{EventID: 1, GameplayType: "ask_input", ActorUserID: "p1", Cause: cause},
		{EventID: 2, GameplayType: "log", ActorUserID: "p1", Cause: cause},
		{EventID: 3, VisualKind: "card", Hidden: true, Cards: []model.Card{{Name: "private"}}, ActorUserID: "p1", Cause: cause},
	}
	for i, e := range events {
		if got := buildLiveActionFlows(events[:i], e, nil); len(got) != 0 {
			t.Fatalf("event %d exposed a false skill activation: %+v", e.EventID, got)
		}
	}
	if got := buildReplayActionFlows(events, nil); len(got) != 0 {
		t.Fatalf("false skill activations in replay: %+v", got)
	}
}

func TestSkillFlowSettlementsAddActualRecipientsWithinTheSameCause(t *testing.T) {
	cause := &model.Cause{ID: "c-1", OwnerID: "p1", SkillID: "sc_hundred_night"}
	initial := TimelineEvent{EventID: 1, GameplayType: "skill_activated", ActorUserID: "p1", SkillID: cause.SkillID, Cause: cause}
	history := []TimelineEvent{initial}
	zero := 0
	for _, targetID := range []string{"p3", "p4"} {
		event := TimelineEvent{EventID: int64(len(history) + 1), NarrativeKind: "settlement_resolved", ActorUserID: "p1", Cause: cause,
			Settlement: &model.SettlementResult{Kind: "damage", Status: "resolved", TargetID: targetID, FinalDamage: &zero}}
		live := buildLiveActionFlows(history, event, nil)
		if len(live) != 1 || live[0].FlowID != timelineFlowID(initial) {
			t.Fatalf("lost the original flow: %+v", live)
		}
		history = append(history, event)
	}
	flows := buildReplayActionFlows(history, nil)
	nodes := skillNodes(flows[0], cause.SkillID)
	if len(nodes) != 1 || !slices.Equal(nodes[0].TargetUserIDs, []string{"p3", "p4"}) || nodes[0].Settlement != nil {
		t.Fatalf("multiple actual recipients must share one cast and retain separate results: %+v", nodes)
	}
}

func TestConfirmedSkillRecipientsSurvivePaymentsReplayAndSingleRemainingArea(t *testing.T) {
	cause := &model.Cause{ID: "one", SkillID: "sc_hundred_night", OwnerID: "p1"}
	history := []TimelineEvent{
		{EventID: 1, ActionID: "cast", ActorUserID: "p1", SkillID: cause.SkillID, NarrativeKind: "skill_declared", Cause: cause},
		{EventID: 2, ActionID: "cast", ActorUserID: "p1", SkillID: cause.SkillID, NarrativeKind: "skill_targets_confirmed", TargetUserIDs: []string{"p3"}, GroupTargets: true, Cause: cause},
		{EventID: 3, ActionID: "cast", ActorUserID: "p1", Settlement: &model.SettlementResult{Kind: "draw", Status: "resolved", TargetID: "p1"}, Cause: cause},
	}
	initial := buildLiveActionFlows(nil, history[0], nil)
	n := skillNodes(initial[0], cause.SkillID)
	if len(n) != 1 || len(n[0].TargetUserIDs) != 0 {
		t.Fatalf("uncommitted choice should have no recipients: %+v", n)
	}
	for _, flows := range [][]ActionFlowDTO{buildLiveActionFlows(history[:2], history[2], nil), buildReplayActionFlows(history, nil)} {
		n := skillNodes(flows[0], cause.SkillID)
		if len(n) != 1 || !n[0].TargetsConfirmed || !n[0].GroupTargets || !slices.Equal(n[0].TargetUserIDs, []string{"p3"}) {
			t.Fatalf("self draw should not become an area target: %+v", n)
		}
	}
}

func TestDeclaredSkillTargetsExcludeSubsequentRecoil(t *testing.T) {
	cause := &model.Cause{ID: "attack", SkillID: "bw_pain_link", OwnerID: "p1"}
	events := []TimelineEvent{
		{EventID: 1, ActionID: "cast", ActorUserID: "p1", SkillID: cause.SkillID, NarrativeKind: "skill_declared", TargetUserIDs: []string{"p3"}, Cause: cause},
		{EventID: 2, ActionID: "cast", Settlement: &model.SettlementResult{Kind: "damage", Status: "resolved", TargetID: "p1"}, Cause: cause},
	}
	for _, flows := range [][]ActionFlowDTO{buildLiveActionFlows(events[:1], events[1], nil), buildReplayActionFlows(events, nil)} {
		n := skillNodes(flows[0], cause.SkillID)
		if len(n) != 1 || !n[0].TargetsConfirmed || n[0].GroupTargets || !slices.Equal(n[0].TargetUserIDs, []string{"p3"}) {
			t.Fatalf("declared victim should survive self damage: %+v", n)
		}
	}
}
