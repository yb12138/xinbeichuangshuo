package server

import (
	"encoding/json"
	"fmt"
	"strings"
	"testing"

	"starcup-engine/internal/engine"
	"starcup-engine/internal/model"
	"starcup-engine/internal/rules"
	"starcup-engine/internal/server/timeline"
)

func presentationTestRoom(t *testing.T) *Room {
	t.Helper()
	r := NewRoom("presentation")
	r.Started = true
	r.BotsPaused = true
	r.Engine = engine.NewGameEngine(r)
	for _, p := range []struct {
		id, role string
		camp     model.Camp
	}{{"p1", "elementalist", model.RedCamp}, {"p2", "sage", model.BlueCamp}} {
		if err := r.Engine.AddPlayer(p.id, p.id, p.role, p.camp); err != nil {
			t.Fatal(err)
		}
		r.Clients[p.id] = &Client{PlayerID: p.id, Name: p.id, Send: make(chan []byte, 4096)}
	}
	r.Engine.State.Deck = rules.InitDeck()
	r.Engine.State.CurrentTurn = 0
	r.Engine.State.Players["p1"].IsActive = true
	r.Engine.State.TurnStage = model.TurnStageActionExecution
	r.Engine.Drive()
	return r
}

func TestPresentationSession_PrivatePromptAndStableReconnectIdentity(t *testing.T) {
	r := presentationTestRoom(t)
	for _, c := range r.Clients {
		for len(c.Send) > 0 {
			<-c.Send
		}
	}
	p := &model.Prompt{Type: model.PromptConfirm, PlayerID: "p1", Message: "private branch message", Options: []model.PromptOption{{ID: "private-uuid", CardID: "private-uuid", Label: "private card"}}, CounterCardIDs: []string{"private-uuid"}, Presentation: &model.PromptPresentation{Kind: model.PresentationBranchSelect}}
	r.OnGameEvent(model.GameEvent{Type: model.EventAskInput, Prompt: p})
	id := r.activePrompt.PromptID
	match := r.matchID
	if id == "" || match == "" {
		t.Fatal("missing identity")
	}
	for len(r.Clients["p2"].Send) > 0 {
		raw := <-r.Clients["p2"].Send
		if strings.Contains(string(raw), "private") {
			t.Fatalf("private prompt leaked: %s", raw)
		}
		var msg WSMessage
		_ = json.Unmarshal(raw, &msg)
		if msg.Cmd == CmdRequireAction {
			var wait RequireActionPayload
			_ = json.Unmarshal(msg.Data, &wait)
			if !wait.Waiting || wait.Prompt != nil || len(wait.ValidActions) > 0 {
				t.Fatalf("not sanitized: %+v", wait)
			}
		}
	}
	r.OnGameEvent(model.GameEvent{Type: model.EventAskInput, Prompt: p})
	if r.activePrompt.PromptID != id {
		t.Fatal("retransmitted prompt changed identity")
	}
	r.sendRequireActionToClient(r.Clients["p1"], p)
	if r.matchID != match || r.activePrompt.PromptID != id {
		t.Fatal("reconnect send changed identity")
	}
	old := r.matchID
	r.resetPresentationSession()
	if r.matchID == old || r.activePrompt != nil || len(r.actionReceipts) != 0 {
		t.Fatal("new match retained old session")
	}
}

func TestPresentationSession_IdempotentRequestsAndStalePrompt(t *testing.T) {
	r := presentationTestRoom(t)
	req := ClientActionRequest{ActionType: model.CmdBuy, MatchID: r.matchID, PromptID: r.activePrompt.PromptID, ClientRequestID: "buy-1"}
	first := r.processClientAction("p1", req)
	if !first.Accepted {
		t.Fatalf("buy rejected: %+v", first)
	}
	count := len(r.Engine.State.Players["p1"].Hand)
	second := r.processClientAction("p1", req)
	if first != second || len(r.Engine.State.Players["p1"].Hand) != count {
		t.Fatal("retransmission executed twice or changed receipt")
	}
	req.ClientRequestID = "stale-attempt"
	if got := r.processClientAction("p1", req); got.Code != "stale_prompt" {
		t.Fatalf("stale prompt accepted: %+v", got)
	}
	req.ClientRequestID = "buy-1"
	req.ActionType = model.CmdExtract
	if got := r.processClientAction("p1", req); got.Code != "request_id_conflict" {
		t.Fatalf("request id reused: %+v", got)
	}
	req.ClientRequestID = "wrong-match"
	req.MatchID = "old-match"
	if got := r.processClientAction("p1", req); got.Code != "stale_match" {
		t.Fatalf("stale match accepted: %+v", got)
	}
	// Legacy clients can continue sending the original schema.
	if got := r.processClientAction("p2", ClientActionRequest{ActionType: model.CmdBuy}); !got.Accepted {
		t.Fatalf("legacy request rejected: %+v", got)
	}
}

func TestPresentationSession_StructuredZeroAndVictory(t *testing.T) {
	r := presentationTestRoom(t)
	zero := 0
	notify := r.buildTimelineNotify(timeline.Payload{Type: "timeline_marker", Settlement: &model.SettlementResult{Kind: "damage", Status: "resolved", SourceID: "p1", TargetID: "p2", FinalDamage: &zero}})
	raw, _ := json.Marshal(notify)
	if !strings.Contains(string(raw), `"final_damage":0`) || notify.MatchID != r.matchID || notify.Events[0].MatchID != r.matchID {
		t.Fatalf("zero or match lost: %s", raw)
	}
	r.Engine.State.RedCups = 5
	r.Engine.State.BlueMorale = 0
	result := r.currentGameResult()
	if result == nil || result.Winner != "Red" || result.Reason != "cups" {
		t.Fatalf("changed victory precedence: %+v", result)
	}
}

func TestPresentationSession_DynamicEnergyCapAndHiddenCards(t *testing.T) {
	r := presentationTestRoom(t)
	state := r.buildSyncStatePayload("p2")
	found := false
	for _, p := range state.Players {
		if p.ID == "p2" {
			found = p.EnergyCap == 4
		}
	}
	if !found {
		t.Fatal("sage real energy cap not projected")
	}
	notify := r.buildTimelineNotify(timeline.Payload{Type: "card_revealed", PlayerID: "p1", Hidden: true, Cards: []model.Card{{ID: "hidden-uuid", Name: "secret card", Element: model.ElementWater}}})
	raw, _ := json.Marshal(notify)
	if strings.Contains(string(raw), "hidden-uuid") || strings.Contains(string(raw), "secret card") || notify.Events[0].CardCount != 1 {
		t.Fatalf("hidden card leaked: %s", raw)
	}
}

func TestPresentationSession_TerminalResultKeepsDecisiveEventOnReconnect(t *testing.T) {
	r := presentationTestRoom(t)
	r.Engine.State.RedCups = 5
	r.Engine.State.GameOver = true
	event := r.buildTimelineNotify(timeline.Payload{Type: "game_end", GameResult: r.currentGameResult(),
		Trace: &model.NarrativeTracePayload{ActionID: "decisive-action", CombatID: "decisive-combat"},
		Cause: &model.Cause{ID: "decisive-cause", SkillID: "decisive-skill", OwnerID: "p1"}}).Events[0]
	result := event.GameResult
	if result == nil || result.EventID != event.EventID || result.ActionID != "decisive-action" || result.CombatID != "decisive-combat" || result.CauseID != "decisive-cause" {
		t.Fatalf("terminal result lost causal identity: %+v", result)
	}
	r.recordTimelineHistory([]TimelineEvent{event})
	recovered := r.buildSyncStatePayload("p1").GameResult
	if recovered == nil || *recovered != *result {
		t.Fatalf("reconnect changed decisive result: %+v", recovered)
	}
}

func TestPresentationSession_PrivateFieldMarkersAreMaskedBeforeFlowAndReplay(t *testing.T) {
	r := presentationTestRoom(t)
	cover := &model.FieldCard{Mode: model.FieldCover, Effect: model.EffectMagicBowCharge, OwnerID: "p1", Card: model.Card{ID: "private-cover-uuid", Name: "private-cover-name", Type: model.CardTypeAttack, Element: model.ElementFire}}
	notify := r.buildTimelineNotify(timeline.Payload{Type: "state_delta", Cause: &model.Cause{ID: "cover-cause", SkillID: "mb_charge", OwnerID: "p1"},
		Trace:  &model.NarrativeTracePayload{NarrativeWindowID: "cover-window", ActionID: "cover-action", FieldCard: cover, NarrativeKind: "field_effect_applied"},
		Deltas: []TimelineDelta{{Type: "field_added", TargetUserID: "p1", FieldCard: cover}},
	})
	r.recordTimelineHistory(notify.Events)
	for _, payload := range []any{notify, r.buildTimelineReplayNotify()} {
		raw, _ := json.Marshal(payload)
		for _, secret := range []string{"private-cover-uuid", "private-cover-name", `"element":"Fire"`, `"type":"Attack"`} {
			if strings.Contains(string(raw), secret) {
				t.Fatalf("private field marker leaked %s: %s", secret, raw)
			}
		}
	}
	if cover.Card.ID != "private-cover-uuid" || cover.Card.Type != model.CardTypeAttack {
		t.Fatal("masking mutated authoritative field card")
	}
}

func TestActionFlowSettlement_PreservesZeroDamageAndActualDraw(t *testing.T) {
	zero := 0
	two := 2
	events := []TimelineEvent{
		{EventID: 1, ActionID: "a", NarrativeKind: "action_started", ActionType: "attack", ActorUserID: "p1", TargetUserIDs: []string{"p2"}},
		{EventID: 2, ActionID: "a", CombatID: "c", NarrativeKind: "combat_declared", ActorUserID: "p1", TargetUserIDs: []string{"p2"}},
		{EventID: 3, ActionID: "a", CombatID: "c", Settlement: &model.SettlementResult{Kind: "damage", Status: "resolved", DamageType: "attack", SourceID: "p1", TargetID: "p2", FinalDamage: &zero, DamageBeforeHeal: &two, HealUsed: &two}},
		{EventID: 4, ActionID: "a", CombatID: "c", Settlement: &model.SettlementResult{Kind: "draw", Status: "resolved", DamageType: "attack", SourceID: "p1", TargetID: "p2", ActualDraw: &zero}},
	}
	flow := buildActionFlow(events, func(id, fallback string) string { return id })
	if flow == nil || len(flow.Edges) != 1 {
		t.Fatalf("bad flow: %+v", flow)
	}
	result := flow.Edges[0].Settlement
	if result == nil || result.FinalDamage == nil || *result.FinalDamage != 0 || result.ActualDraw == nil || *result.ActualDraw != 0 || *result.HealUsed != 2 {
		t.Fatalf("incomplete settlement: %+v", result)
	}
}

func TestActionFlowSettlement_KeepsMultiTargetResultsSeparate(t *testing.T) {
	two, one := 2, 1
	cause := &model.Cause{ID: "multi-cause", SkillID: "multi-skill", OwnerID: "p1"}
	events := []TimelineEvent{
		{EventID: 1, ActionID: "a", NarrativeKind: "skill_triggered", VisualKind: "skill_token", ActorUserID: "p1", SkillID: "multi-skill", TargetUserIDs: []string{"p2", "p3"}, Cause: cause},
		{EventID: 2, ActionID: "a", Cause: cause, Settlement: &model.SettlementResult{Kind: "damage", Status: "resolved", DamageType: "magic", SourceID: "p1", TargetID: "p2", FinalDamage: &two}},
		{EventID: 3, ActionID: "a", Cause: cause, Settlement: &model.SettlementResult{Kind: "damage", Status: "resolved", DamageType: "magic", SourceID: "p1", TargetID: "p3", FinalDamage: &one}},
	}
	flow := buildActionFlow(events, func(id, fallback string) string { return id })
	if flow == nil || len(flow.Edges) != 2 {
		t.Fatalf("expected two per-target edges: %+v", flow)
	}
	foundSkill := false
	for _, node := range flow.Nodes {
		if node.SkillID == "multi-skill" {
			foundSkill = true
			if len(node.TargetUserIDs) != 2 || node.Settlement != nil {
				t.Fatalf("multi-target opening borrowed a victim result: %+v", node)
			}
		}
	}
	if !foundSkill {
		t.Fatal("missing skill opening")
	}
	for _, edge := range flow.Edges {
		want := two
		if edge.ToUserID == "p3" {
			want = one
		} else if edge.ToUserID != "p2" {
			t.Fatalf("unexpected target: %+v", edge)
		}
		if edge.Settlement == nil || edge.Settlement.FinalDamage == nil || *edge.Settlement.FinalDamage != want || edge.Damage != want {
			t.Fatalf("target result mixed up, want %d: %+v", want, edge)
		}
	}
}

func TestActionFlowSettlement_KeepsRepeatedHitsAndTheirDrawsSeparate(t *testing.T) {
	two, one, zero := 2, 1, 0
	cause := &model.Cause{ID: "repeat-cause", SkillID: "repeat-skill", OwnerID: "p1"}
	events := []TimelineEvent{
		{EventID: 1, ActionID: "a", NarrativeKind: "skill_triggered", VisualKind: "skill_token", ActorUserID: "p1", SkillID: "repeat-skill", TargetUserIDs: []string{"p2"}, Cause: cause},
		{EventID: 2, ActionID: "a", Cause: cause, Settlement: &model.SettlementResult{Kind: "damage", Status: "resolved", DamageType: "magic", SourceID: "p1", TargetID: "p2", FinalDamage: &two}},
		{EventID: 3, ActionID: "a", Cause: cause, Settlement: &model.SettlementResult{Kind: "draw", Status: "resolved", DamageType: "magic", SourceID: "p1", TargetID: "p2", ActualDraw: &one}},
		{EventID: 4, ActionID: "a", Cause: cause, Settlement: &model.SettlementResult{Kind: "damage", Status: "resolved", DamageType: "magic", SourceID: "p1", TargetID: "p2", FinalDamage: &one}},
		{EventID: 5, ActionID: "a", Cause: cause, Settlement: &model.SettlementResult{Kind: "draw", Status: "resolved", DamageType: "magic", SourceID: "p1", TargetID: "p2", ActualDraw: &zero}},
	}
	flow := buildActionFlow(events, func(id, fallback string) string { return id })
	if flow == nil || len(flow.Edges) != 2 {
		t.Fatalf("expected two hits to the same target: %+v", flow)
	}
	for i, want := range []struct{ damage, draw int }{{two, one}, {one, zero}} {
		result := flow.Edges[i].Settlement
		if result == nil || result.FinalDamage == nil || *result.FinalDamage != want.damage || result.ActualDraw == nil || *result.ActualDraw != want.draw {
			t.Fatalf("hit %d lost its own settlement: %+v", i, result)
		}
	}
	for _, node := range flow.Nodes {
		if node.SkillID == "repeat-skill" && node.Settlement != nil {
			t.Fatalf("multi-hit skill borrowed a single hit: %+v", node)
		}
	}
}

func TestPresentationSession_ConcurrentDuplicateInputExecutesOnce(t *testing.T) {
	r := presentationTestRoom(t)
	req := ClientActionRequest{ActionType: model.CmdBuy, MatchID: r.matchID, PromptID: r.activePrompt.PromptID, ClientRequestID: "concurrent-buy"}
	results := make(chan ActionResultPayload, 2)
	for i := 0; i < 2; i++ {
		go func() { results <- r.processClientAction("p1", req) }()
	}
	a, b := <-results, <-results
	if !a.Accepted || a != b || len(r.Engine.State.Players["p1"].Hand) != 3 {
		t.Fatalf("duplicate input not atomic: %+v %+v", a, b)
	}
}

func TestPresentationSession_RetryReceiptSurvivesLongMatch(t *testing.T) {
	r := presentationTestRoom(t)
	req := ClientActionRequest{ActionType: model.CmdBuy, MatchID: r.matchID, PromptID: r.activePrompt.PromptID, ClientRequestID: "first-buy"}
	first := r.processClientAction("p1", req)
	if !first.Accepted {
		t.Fatalf("buy rejected: %+v", first)
	}
	count := len(r.Engine.State.Players["p1"].Hand)
	for i := 0; i < 1100; i++ {
		stale := ClientActionRequest{ActionType: model.CmdSelect, MatchID: r.matchID, PromptID: "expired", ClientRequestID: fmt.Sprintf("stale-%d", i)}
		r.processClientAction("p2", stale)
	}
	if got := r.processClientAction("p1", req); got != first || len(r.Engine.State.Players["p1"].Hand) != count {
		t.Fatalf("long-match retry lost its original receipt or executed again: %+v", got)
	}
}
