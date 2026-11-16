package server

import (
	"encoding/json"
	"fmt"
	"testing"

	"starcup-engine/internal/model"
)

func TestTakeOnlyResponseWaitsForHumanConfirmation(t *testing.T) {
	for _, disconnected := range []bool{false, true} {
		for _, missile := range []bool{false, true} {
			t.Run(fmt.Sprintf("disconnected=%t/missile=%t", disconnected, missile), func(t *testing.T) {
				room := presentationTestRoom(t)
				defender := room.Engine.State.Players["p2"]
				defender.Hand = nil
				defender.Field = []*model.FieldCard{{
					Mode: model.FieldEffect, Effect: model.EffectShield, SourceID: "p2", OwnerID: "p2",
					Card: model.Card{ID: "shield", Name: "圣盾", Type: model.CardTypeMagic},
				}}
				for _, client := range room.Clients {
					for len(client.Send) > 0 {
						<-client.Send
					}
				}
				room.Clients["p2"].Disconnected = disconnected
				card := model.Card{ID: "swing", Name: "火焰斩", Type: model.CardTypeAttack, Element: model.ElementFire, Damage: 2}
				action := model.PlayerAction{PlayerID: "p1", Type: model.CmdAttack, CardID: card.ID, TargetID: "p2"}
				if missile {
					card.Name = "魔弹"
					card.Type = model.CardTypeMagic
					action.Type = model.CmdMagic
				}
				room.Engine.State.Players["p1"].Hand = []model.Card{card}
				if err := room.submitAction(action); err != nil {
					t.Fatal(err)
				}
				prompt := room.Engine.GetCurrentPrompt()
				if prompt == nil || prompt.PlayerID != "p2" || len(prompt.Options) != 1 || prompt.Options[0].ID != "take" {
					t.Fatalf("expected take-only prompt, got %+v", prompt)
				}
				for i := 0; i < 3; i++ {
					room.Engine.Drive()
				}
				if !defender.HasFieldEffect(model.EffectShield) || len(defender.Hand) != 0 {
					t.Fatal("unconfirmed response consumed shield or drew damage cards")
				}
				waiting := false
				for len(room.Clients["p1"].Send) > 0 {
					var message WSMessage
					if err := json.Unmarshal(<-room.Clients["p1"].Send, &message); err != nil {
						t.Fatal(err)
					}
					if message.Cmd == CmdRequireAction {
						var payload RequireActionPayload
						if err := json.Unmarshal(message.Data, &payload); err != nil {
							t.Fatal(err)
						}
						waiting = waiting || payload.Waiting && payload.TargetUserID == "p2"
					}
				}
				if !waiting {
					t.Fatal("attacker was not told to wait for defender")
				}
				if err := room.submitAction(model.PlayerAction{PlayerID: "p2", Type: model.CmdRespond, ExtraArgs: []string{"take"}}); err != nil {
					t.Fatal(err)
				}
				if defender.HasFieldEffect(model.EffectShield) || len(defender.Hand) != 0 {
					t.Fatal("explicit take should consume shield and prevent damage draw")
				}
			})
		}
	}
}
