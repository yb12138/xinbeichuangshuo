package server

import (
	"encoding/json"
	"testing"
	"time"

	"starcup-engine/internal/model"
)

func emoteTestRoom() (*Room, *Client, *Client) {
	r := NewRoom("EMOTE")
	alice := &Client{Room: r, PlayerID: "p1", Name: "甲", Camp: model.RedCamp, CharRole: "angel", Send: make(chan []byte, 64)}
	bob := &Client{Room: r, PlayerID: "p2", Name: "乙", Camp: model.BlueCamp, CharRole: "archer", Send: make(chan []byte, 64)}
	r.Clients["p1"], r.Clients["p2"], r.HostID = alice, bob, "p1"
	r.Clients["p3"] = &Client{Room: r, PlayerID: "p3", Name: "机器人", IsBot: true, Send: make(chan []byte, 64)}
	return r, alice, bob
}

func sendEmote(r *Room, client *Client, emote string) {
	r.handleRoomAction(client, json.RawMessage(`{"action":"emote","emote":"`+emote+`"}`))
}

// drainRoomEvents returns the raw payload of every queued RoomEvent.
func drainRoomEvents(t *testing.T, client *Client) []string {
	t.Helper()
	var out []string
	for len(client.Send) > 0 {
		var msg WSMessage
		if err := json.Unmarshal(<-client.Send, &msg); err != nil {
			t.Fatal(err)
		}
		if msg.Cmd == CmdRoomEvent {
			out = append(out, string(msg.Data))
		}
	}
	return out
}

func requireEmotes(t *testing.T, client *Client, want ...string) {
	t.Helper()
	got := drainRoomEvents(t, client)
	if len(got) != len(want) {
		t.Fatalf("%s: expected %d room events, got %q", client.PlayerID, len(want), got)
	}
	for i, emote := range want {
		var event RoomEvent
		if err := json.Unmarshal([]byte(got[i]), &event); err != nil {
			t.Fatal(err)
		}
		if event.Action != "emote" || string(event.Emote) != emote {
			t.Fatalf("%s: expected emote %q, got %s", client.PlayerID, emote, got[i])
		}
	}
}

func TestEmote_ReachesEveryoneInTheLobbyWithTheAgreedShape(t *testing.T) {
	r, alice, bob := emoteTestRoom()
	sendEmote(r, alice, "greet")
	const want = `{"action":"emote","room_code":"EMOTE","player_id":"p1","player_name":"甲","emote":"greet"}`
	for _, client := range []*Client{alice, bob} {
		if got := drainRoomEvents(t, client); len(got) != 1 || got[0] != want {
			t.Fatalf("%s: expected %s, got %q", client.PlayerID, want, got)
		}
	}
	if len(r.Clients["p3"].Send) != 0 {
		t.Fatal("bots have nobody to show an emote to")
	}
}

func TestEmote_AcceptsExactlyTheAgreedIDs(t *testing.T) {
	r, alice, bob := emoteTestRoom()
	for _, emote := range []string{"greet", "praise", "taunt", "think", "sorry", "thanks", "hurry", "cheer"} {
		alice.lastEmoteAt = time.Time{}
		sendEmote(r, alice, emote)
		requireEmotes(t, alice, emote)
		requireEmotes(t, bob, emote)
	}
	alice.lastEmoteAt = time.Time{}
	for _, emote := range []string{"", "Greet", "dance"} {
		sendEmote(r, alice, emote)
		if got := drainRoomEvents(t, alice); len(got) != 1 || got[0] != `{"action":"error","room_code":"","message":"无效表情"}` {
			t.Fatalf("%q: sender should be told the emote is invalid, got %q", emote, got)
		}
		requireEmotes(t, bob)
	}
	// 无效表情不占用冷却。
	sendEmote(r, alice, "cheer")
	requireEmotes(t, bob, "cheer")
}

func TestEmote_RateLimitIsPerPlayerAndSilent(t *testing.T) {
	r, alice, bob := emoteTestRoom()
	sendEmote(r, alice, "taunt")
	sendEmote(r, alice, "taunt")
	sendEmote(r, bob, "sorry")
	requireEmotes(t, alice, "taunt", "sorry")
	requireEmotes(t, bob, "taunt", "sorry")

	// 被忽略的表情不延长冷却：距离上一次“发出”的表情满 1.5 秒即可再发。
	alice.lastEmoteAt = time.Now().Add(-emoteCooldown + 200*time.Millisecond)
	sendEmote(r, alice, "hurry")
	requireEmotes(t, bob)
	alice.lastEmoteAt = alice.lastEmoteAt.Add(-200 * time.Millisecond)
	sendEmote(r, alice, "hurry")
	requireEmotes(t, bob, "hurry")
}

func TestEmote_RequiresTheCurrentConnectionOfAHumanSeat(t *testing.T) {
	r, alice, bob := emoteTestRoom()

	// 旧连接的发送队列已关闭：既不能广播，也不能因为回错误而崩溃。
	replaced := &Client{Room: r, PlayerID: "p1", Name: "甲", Send: make(chan []byte)}
	close(replaced.Send)
	sendEmote(r, replaced, "greet")
	sendEmote(r, replaced, "nonsense")
	sendEmote(r, r.Clients["p3"], "greet")
	bob.Disconnected = true
	sendEmote(r, bob, "greet")
	requireEmotes(t, alice)
}

func TestEmote_WorksInMatchAndTutorialButIsNeverReplayed(t *testing.T) {
	r := presentationTestRoom(t)
	for _, client := range r.Clients {
		drainRoomEvents(t, client)
	}
	before := len(r.snapshotTimelineHistory())
	sendEmote(r, r.Clients["p1"], "think")
	requireEmotes(t, r.Clients["p1"], "think")
	requireEmotes(t, r.Clients["p2"], "think")
	if len(r.snapshotTimelineHistory()) != before {
		t.Fatal("emotes must not enter the match timeline")
	}

	r.handleUnregister(r.Clients["p1"])
	incoming := &Client{Name: "p1", ReconnectPlayerID: "p1", Send: make(chan []byte, 4096)}
	r.handleRegister(incoming)
	for _, raw := range drainRoomEvents(t, incoming) {
		var event RoomEvent
		if err := json.Unmarshal([]byte(raw), &event); err != nil {
			t.Fatal(err)
		}
		if event.Action == "emote" || event.Emote != "" {
			t.Fatalf("emote replayed on reconnect: %s", raw)
		}
	}
	// 断线重连不能绕过冷却。
	drainRoomEvents(t, r.Clients["p2"])
	sendEmote(r, incoming, "think")
	requireEmotes(t, r.Clients["p2"])

	lesson := NewRoom("LESSON")
	learner := &Client{Room: lesson, PlayerID: "p1", Name: "学员", Send: make(chan []byte, 2048)}
	lesson.Clients["p1"], lesson.HostID, lesson.BotsPaused = learner, "p1", true
	lesson.handleRoomAction(learner, mustMarshal(RoomActionRequest{Action: RoomActionTutorial}))
	drainRoomEvents(t, learner)
	sendEmote(lesson, learner, "cheer")
	requireEmotes(t, learner, "cheer")
	if err := lesson.readyForGame(learner); err != nil {
		t.Fatal(err)
	}
	drainRoomEvents(t, learner)
	learner.lastEmoteAt = time.Time{}
	sendEmote(lesson, learner, "thanks")
	requireEmotes(t, learner, "thanks")
}
