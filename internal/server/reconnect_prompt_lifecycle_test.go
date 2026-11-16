package server

import (
	"encoding/json"
	"testing"

	"starcup-engine/internal/model"
)

func reconnectPresentationClient(t *testing.T, r *Room, playerID string) (*Client, []RequireActionPayload) {
	t.Helper()
	r.handleUnregister(r.Clients[playerID])
	incoming := &Client{Name: playerID, ReconnectPlayerID: playerID, Send: make(chan []byte, 4096)}
	r.handleRegister(incoming)
	if r.Clients[playerID] != incoming {
		t.Fatal("reconnect did not reclaim the seat")
	}
	var prompts []RequireActionPayload
	for len(incoming.Send) > 0 {
		raw := <-incoming.Send
		var msg WSMessage
		if err := json.Unmarshal(raw, &msg); err != nil {
			t.Fatal(err)
		}
		if msg.Cmd == CmdRequireAction {
			var prompt RequireActionPayload
			if err := json.Unmarshal(msg.Data, &prompt); err != nil {
				t.Fatal(err)
			}
			prompts = append(prompts, prompt)
		}
	}
	return incoming, prompts
}

func TestReconnectPrompt_ActionHubIdentitySurvivesRepeatedReconnect(t *testing.T) {
	r := presentationTestRoom(t)
	if r.activePrompt == nil || r.activePrompt.Presentation.Kind != model.PresentationActionHub || r.Engine.GetCurrentPrompt() != nil {
		t.Fatal("fixture must wait at a non-rebuilt ordinary action hub")
	}
	promptID, matchID := r.activePrompt.PromptID, r.matchID
	for i := 0; i < 2; i++ {
		_, prompts := reconnectPresentationClient(t, r, "p1")
		if len(prompts) != 1 || prompts[0].Prompt == nil || prompts[0].PromptID != promptID || prompts[0].MatchID != matchID || prompts[0].Prompt.PromptID != promptID || prompts[0].Waiting {
			t.Fatalf("reconnect %d lost or changed the pending decision: %+v", i+1, prompts)
		}
	}
}

func TestReconnectPrompt_NonOwnerGetsOnlyActionHubWait(t *testing.T) {
	r := presentationTestRoom(t)
	_, prompts := reconnectPresentationClient(t, r, "p2")
	if len(prompts) != 1 || !prompts[0].Waiting || prompts[0].Prompt != nil || len(prompts[0].ValidActions) != 0 || prompts[0].PromptID != r.activePrompt.PromptID || prompts[0].TargetUserID != "p1" {
		t.Fatalf("non-owner reconnect must get the same decision's sanitized waiting state: %+v", prompts)
	}
}

func TestReconnectPrompt_ExpiredActionHubIsNotReissued(t *testing.T) {
	for _, change := range []string{"different_player", "different_stage", "new_match"} {
		t.Run(change, func(t *testing.T) {
			r := presentationTestRoom(t)
			switch change {
			case "different_player":
				r.Engine.State.CurrentTurn = 1
				r.Engine.State.Players["p1"].IsActive = false
				r.Engine.State.Players["p2"].IsActive = true
			case "different_stage":
				r.Engine.State.TurnStage = model.TurnStageTurnEnd
			case "new_match":
				r.matchID = "replacement-match"
			}
			_, prompts := reconnectPresentationClient(t, r, "p1")
			if len(prompts) != 0 {
				t.Fatalf("stale cached/active action hub was reissued after %s: %+v", change, prompts)
			}
		})
	}
}

func TestReconnectPrompt_GameOverDoesNotResurrectPendingOrCachedPrompt(t *testing.T) {
	r := presentationTestRoom(t)
	// End a match while the last decision and bot fallback still exist. A stale
	// pending interrupt must not be rebuilt after a terminal SyncState either.
	r.Engine.State.RedCups, r.Engine.State.GameOver = 5, true
	r.Engine.State.PendingInterrupt = &model.Interrupt{Type: model.InterruptChoice, PlayerID: "p1", Context: map[string]interface{}{"choice_type": "heal", "target_id": "p1", "max_heal": 1}}
	_, prompts := reconnectPresentationClient(t, r, "p1")
	if len(prompts) != 0 {
		t.Fatalf("terminal reconnect resurrected an old decision: %+v", prompts)
	}
}
