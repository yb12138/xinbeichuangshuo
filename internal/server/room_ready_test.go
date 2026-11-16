package server

import (
	"bytes"
	"testing"

	"starcup-engine/internal/model"
)

func TestReadyOnlyCountsCurrentHumanSeat(t *testing.T) {
	r := NewRoom("R1")
	host := &Client{PlayerID: "p1", Camp: model.RedCamp, CharRole: "angel", Send: make(chan []byte, 32)}
	guest := &Client{PlayerID: "p2", Camp: model.BlueCamp, CharRole: "archer", Send: make(chan []byte, 32)}
	r.Clients[host.PlayerID], r.Clients[guest.PlayerID], r.HostID = host, guest, host.PlayerID
	for _, action := range []RoomActionType{RoomActionReady, RoomActionReady, RoomActionStart} {
		r.handleRoomAction(host, mustMarshal(RoomActionRequest{Action: action, TargetID: guest.PlayerID}))
		if !host.lobbyReady() || guest.lobbyReady() || r.Started || r.Engine != nil {
			t.Fatal("one human's ready/legacy start cannot ready another or deal cards")
		}
	}
	r.handleUnregister(guest)
	replacement := &Client{PlayerID: guest.PlayerID, Camp: guest.Camp, CharRole: guest.CharRole}
	r.Clients[guest.PlayerID] = replacement
	r.expireLobbySeat(guest)
	if r.Clients[guest.PlayerID] != replacement || r.readyForGame(guest) == nil {
		t.Fatal("a previous connection must not evict or ready its replacement")
	}
	replacement.Disconnected = true
	r.expireLobbySeat(replacement)
	if len(r.Clients) != 1 || host.lobbyReady() || r.Started || r.Engine != nil {
		t.Fatal("releasing an abandoned lobby seat must clear readiness and leave the game unstarted")
	}
}

func TestRepeatedDissolveDrainsFinalEventForBothPlayers(t *testing.T) {
	room := NewRoom("D1")
	host, guest := NewClient(nil, "房主"), NewClient(nil, "队友")
	host.PlayerID, guest.PlayerID = "p1", "p2"
	room.Clients[host.PlayerID], room.Clients[guest.PlayerID], room.HostID = host, guest, host.PlayerID

	room.handleDissolveRoomAction(host)
	room.handleDissolveRoomAction(host)
	for _, player := range []*Client{host, guest} {
		var messages [][]byte
		for message := range player.Send {
			messages = append(messages, message)
		}
		if len(messages) != 1 || !bytes.Contains(messages[0], []byte(`"action":"dissolved"`)) {
			t.Fatalf("%s: expected one final dissolved event, got %q", player.PlayerID, messages)
		}
	}
}
