package server

import (
	"encoding/json"
	"strings"
	"testing"

	"starcup-engine/internal/model"
	"starcup-engine/internal/server/timeline"
)

func TestBattleTurnArchiveAcrossRollingWindow(t *testing.T) {
	r := NewRoom("archive")
	payload := r.buildTimelineNotify(timeline.Payload{Type: "card_revealed", ActionType: "discard", PlayerID: "p1", Hidden: true,
		Cards: []model.Card{{ID: "secret-id", Name: "secret-face"}}})
	opening := payload.Events[0]
	opening.TurnID = 0
	opening.Forms = map[string]string{"p1": "heroic_form"}
	r.recordTimelineHistory([]TimelineEvent{opening})
	for i := 2; i <= 245; i++ {
		r.recordTimelineHistory([]TimelineEvent{{EventID: int64(i), TurnID: 1 + (i-2)/81, ActionID: "purchase", ActorUserID: "p1", GameplayType: "special_action", ActionType: "buy"}})
	}
	r.recordTimelineHistory([]TimelineEvent{{EventID: 246, TurnID: 1, Visibility: "owner", Cards: []model.Card{{Name: "private-face"}}}})
	if got := len(r.snapshotTimelineHistory()); got != 200 {
		t.Fatalf("rolling window %d", got)
	}
	page := r.battleTurnPage(0)
	if len(page.Events) != 1 || page.Events[0].Forms["p1"] != "heroic_form" || page.Events[0].CardCount != 1 {
		t.Fatalf("bad opening %#v", page)
	}
	for turn := 0; turn < 5; turn++ {
		data, err := json.Marshal(r.battleTurnPage(turn))
		if err != nil || strings.Contains(string(data), "secret-") || strings.Contains(string(data), "private-face") {
			t.Fatalf("unexpected page %d", turn)
		}
	}
	if len(r.battleTurnPage(1).Events) != 81 {
		t.Fatal("missing turn 1")
	}
	r.resetPresentationSession()
	if len(r.battleTurnPage(0).Events) != 0 {
		t.Fatal("archive crossed matches")
	}
}

func TestLongCombatRetainsItsFirstCardInLiveAndRecovery(t *testing.T) {
	r := NewRoom("long")
	first := TimelineEvent{EventID: 1, TurnID: 1, NarrativeWindowID: "window", ActionID: "swing", CombatID: "combat", ActorUserID: "A", TargetUserIDs: []string{"B"}, NarrativeKind: "combat_declared", CardRole: "attack"}
	r.recordTimelineHistory([]TimelineEvent{first})
	for i := 2; i < 251; i++ {
		r.recordTimelineHistory([]TimelineEvent{{EventID: int64(i), TurnID: 1, NarrativeWindowID: "window", ActionID: "swing", GameplayType: "log"}})
	}
	verdict := first
	verdict.EventID = 251
	verdict.NarrativeKind = "combat_verdict"
	verdict.CardRole = ""
	verdict.EffectType = "attack_hit"
	flows := buildLiveActionFlows(r.flowHistory(verdict), verdict, nil)
	if len(flows) != 1 || len(flows[0].Edges) != 1 || flows[0].Edges[0].EventID != 1 || flows[0].Edges[0].Outcome != "hit" {
		t.Fatalf("lost initial attack: %+v", flows)
	}
	replay := r.buildTimelineReplayNotify()
	if replay == nil || len(replay.Events) != 250 || replay.Events[0].EventID != 1 {
		t.Fatal("reconnect lost the first event of the current exchange")
	}
}
