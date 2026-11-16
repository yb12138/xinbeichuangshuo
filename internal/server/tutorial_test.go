package server

import (
	"fmt"
	"slices"
	"strings"
	"testing"

	"starcup-engine/internal/model"
)

func TestTutorialThroughRoom(t *testing.T) {
	for _, activate := range []bool{true, false} {
		t.Run(fmt.Sprintf("precise_shot_%t", activate), func(t *testing.T) {
			r := NewRoom("LESSON")
			r.BotsPaused = true
			host := &Client{PlayerID: "p1", Name: "学员", Send: make(chan []byte, 2048)}
			r.Clients["p1"] = host
			r.HostID = "p1"
			r.handleRoomAction(host, mustMarshal(RoomActionRequest{Action: RoomActionTutorial}))
			if len(r.Clients) != 6 || r.Started {
				t.Fatal("expected six seats awaiting ready")
			}
			if err := r.readyForGame(host); err != nil || r.Engine == nil {
				t.Fatalf("start: %v", err)
			}
			steps := []string{}
			for i := 0; i < 130 && !r.tutorial.completed; i++ {
				p := r.activePrompt
				turn := r.Engine.TurnNumber()
				if r.tutorial.checkpoint != 0 {
					g := r.tutorialView(host.PlayerID)
					if g.Step != "review" || g.PromptID != p.PromptID {
						t.Fatal("checkpoint identity changed")
					}
					if turn == 1 {
						if g.SkillID != "precise_shot" || g.Control != "my-skills" {
							t.Fatalf("missing skill panel introduction: %+v", g)
						}
						steps = append(steps, "skill panel")
						player := r.Engine.State.Players[host.PlayerID]
						req := ClientActionRequest{ClientRequestID: "before-reading", MatchID: r.matchID, PromptID: p.PromptID, ActionType: model.CmdAttack, CardID: player.Hand[0].ID, Targets: []TargetNode{{TargetUserID: "p2"}}}
						if r.processClientAction("p1", req).Accepted || len(player.Hand) != 4 {
							t.Fatal("pending introduction allowed an attack")
						}
					} else {
						want := "摸了 2 张牌"
						if activate {
							want = "摸了 1 张牌"
						}
						if !strings.Contains(g.Instruction, want) {
							t.Fatalf("T%d incorrect settlement: %s", turn, g.Instruction)
						}
					}
					r.handleRoomAction(host, mustMarshal(RoomActionRequest{Action: "tutorial_continue", MatchID: "old", PromptID: p.PromptID}))
					if r.tutorial.checkpoint == 0 {
						t.Fatal("old match released checkpoint")
					}
					r.handleRoomAction(host, mustMarshal(RoomActionRequest{Action: "tutorial_continue", MatchID: r.matchID, PromptID: p.PromptID}))
					continue
				}
				if p == nil {
					t.Fatal("missing prompt")
				}
				if p.PlayerID != "p1" {
					before := r.botPromptEpoch
					if err := r.runBotTurn(p.PlayerID, p, before); err != nil || before == r.botPromptEpoch {
						t.Fatalf("T%d bot %s %s %s: %v", turn, p.PlayerID, p.ChoiceType, p.Message, err)
					}
					continue
				}
				g := r.lessonGuide(p)
				steps = append(steps, g.Step)
				t.Logf("T%d %s %s %s", turn, g.Step, p.ChoiceType, p.Message)
				if r.tutorialView("p2") != nil {
					t.Fatal("learner instructions leaked")
				}
				req := ClientActionRequest{ActionType: g.action, ClientRequestID: fmt.Sprint(i), PromptID: p.PromptID, MatchID: r.matchID}
				if len(g.CardIDs) > 0 {
					req.CardID = g.CardIDs[0]
				}
				if len(g.TargetIDs) > 0 {
					req.Targets = []TargetNode{{TargetUserID: g.TargetIDs[0]}}
				}
				if g.response != "" {
					req.ExtraArgs = []string{g.response}
				}
				if g.number != nil {
					req.OptionIndexes = []int{*g.number}
				}
				switch g.Step {
				case "overflow":
					for j := 0; j < p.Min; j++ {
						req.CardIDs = append(req.CardIDs, r.Engine.State.Players["p1"].Hand[j].ID)
					}
				case "precise":
					req.ActionType = model.CmdCancel
					if activate {
						req.ActionType = model.CmdSelect
						req.OptionIndexes = []int{0}
					}
				case "defend":
					if p.ResponseContext.Kind != "magic_missile" {
						t.Fatal("expected Holy Light against an actual missile")
					}
				case "buy":
					if !strings.Contains(g.Instruction, "用 1 治疗抵伤，摸了 1 张牌") {
						t.Fatalf("missing actual heal/draw: %s", g.Instruction)
					}
				case "decision":
					req.ActionType = model.CmdCancel
				}
				if g.Step == "attack" {
					bad := req
					bad.ActionType = model.CmdExtract
					before := len(r.Engine.State.Players[host.PlayerID].Hand)
					bad.ClientRequestID = "other"
					if r.processClientAction("p1", bad).Accepted || r.activePrompt.PromptID != p.PromptID || len(r.Engine.State.Players[host.PlayerID].Hand) != before {
						t.Fatal("wrong input consumed prompt")
					}
				}
				res := r.processClientAction("p1", req)
				if !res.Accepted {
					t.Fatalf("T%d req=%+v result=%+v prompt=%+v", turn, req, res, p)
				}
				if r.processClientAction("p1", req) != res {
					t.Fatal("duplicate changed receipt")
				}
			}
			wantSteps := []string{"skill panel", "attack", "precise", "defend", "counter", "take", "heal", "buy", "take", "overflow"}
			if !slices.Equal(steps, wantSteps) {
				t.Fatalf("steps = %v, want %v", steps, wantSteps)
			}
			if r.Engine.State.BlueMorale != 14 || !strings.Contains(r.tutorial.feedback, "15 降到 14") {
				t.Fatalf("final settlement: %s", r.tutorial.feedback)
			}
			if !r.tutorial.completed {
				t.Fatalf("unfinished: %v", steps)
			}
		})
	}
}
