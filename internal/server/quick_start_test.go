package server

import (
	"testing"

	"starcup-engine/internal/model"
)

func TestQuickStartRefusesWithoutChangingSeats(t *testing.T) {
	for _, tc := range []string{"invalid role", "human teammate", "manual bot", "stale host", "already started"} {
		t.Run(tc, func(t *testing.T) {
			room := NewRoom("TEST")
			host := &Client{PlayerID: "p3", Name: "host", Send: make(chan []byte, 16), Camp: model.RedCamp, CharRole: "archer"}
			room.Clients[host.PlayerID] = host
			room.HostID = host.PlayerID
			requester, role := host, "berserker"
			switch tc {
			case "invalid role":
				role = "unavailable"
			case "human teammate", "manual bot":
				room.Clients["p2"] = &Client{PlayerID: "p2", IsBot: tc == "manual bot"}
			case "stale host":
				requester = &Client{PlayerID: host.PlayerID, Send: make(chan []byte, 16)}
			case "already started":
				room.Started = true
			}
			count := len(room.Clients)
			room.handleRoomAction(requester, mustMarshal(RoomActionRequest{Action: RoomActionQuickStart, CharRole: role}))
			if len(requester.Send) == 0 || len(room.Clients) != count || room.Engine != nil || host.CharRole != "archer" || host.Camp != model.RedCamp || room.Started != (tc == "already started") {
				t.Fatal("rejected quick start must report an error and leave the original room intact")
			}
		})
	}
}
