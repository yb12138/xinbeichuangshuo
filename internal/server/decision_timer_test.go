package server

import (
	"bytes"
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"net/url"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/gorilla/websocket"

	"starcup-engine/internal/engine"
	"starcup-engine/internal/model"
	"starcup-engine/internal/rules"
	"starcup-engine/internal/server/catalog"
)

// timedRoom is a running two-player match waiting at p1's action hub, both seats human.
func timedRoom(t *testing.T, limit time.Duration, roles ...string) *Room {
	t.Helper()
	if len(roles) == 0 {
		roles = []string{"elementalist", "sage"}
	}
	r := NewRoom("TIMED")
	r.Started, r.BotsPaused, r.HostID, r.decisionLimit = true, true, "p1", limit
	r.Engine = engine.NewGameEngine(r)
	for i, camp := range []model.Camp{model.RedCamp, model.BlueCamp} {
		id := fmt.Sprintf("p%d", i+1)
		if err := r.Engine.AddPlayer(id, id, roles[i], camp); err != nil {
			t.Fatal(err)
		}
		r.Clients[id] = &Client{Room: r, PlayerID: id, Name: id, Camp: camp, CharRole: roles[i], Send: make(chan []byte, 4096)}
	}
	r.Engine.State.Deck = rules.InitDeck()
	r.Engine.State.CurrentTurn = 0
	r.Engine.State.Players["p1"].IsActive = true
	r.Engine.State.TurnStage = model.TurnStageActionExecution
	return r
}

func drainRequireActions(t *testing.T, client *Client) []RequireActionPayload {
	t.Helper()
	var out []RequireActionPayload
	for len(client.Send) > 0 {
		var msg WSMessage
		if err := json.Unmarshal(<-client.Send, &msg); err != nil {
			t.Fatal(err)
		}
		if msg.Cmd != CmdRequireAction {
			continue
		}
		var payload RequireActionPayload
		if err := json.Unmarshal(msg.Data, &payload); err != nil {
			t.Fatal(err)
		}
		if (payload.RemainingMS != nil) != (payload.Timeout > 0) || payload.RemainingMS == nil && bytes.Contains(msg.Data, []byte("remaining_ms")) {
			t.Fatalf("timeout and remaining_ms must appear together: %s", msg.Data)
		}
		out = append(out, payload)
	}
	return out
}

func requireCountdown(t *testing.T, payload RequireActionPayload, promptID string, seconds int, atLeast, atMost time.Duration) {
	t.Helper()
	if payload.PromptID != promptID || payload.Timeout != seconds || payload.RemainingMS == nil {
		t.Fatalf("expected prompt %s timed with %d s, got %+v", promptID, seconds, payload)
	}
	if left := time.Duration(*payload.RemainingMS) * time.Millisecond; left < atLeast || left > atMost {
		t.Fatalf("expected %s to %s left, got %s", atLeast, atMost, left)
	}
}

func (c *decisionCountdown) spend(d time.Duration) {
	c.mu.Lock()
	defer c.mu.Unlock()
	c.deadline = c.deadline.Add(-d)
}

// currentPrompt reads the open decision the way another goroutine has to.
func (r *Room) currentPrompt() (promptID, playerID string, over bool) {
	r.engineMu.Lock()
	defer r.engineMu.Unlock()
	if r.activePrompt != nil {
		promptID, playerID = r.activePrompt.PromptID, r.activePrompt.PlayerID
	}
	return promptID, playerID, r.Engine != nil && r.Engine.State.GameOver
}

func waitForNextPrompt(t *testing.T, r *Room, previous string, within time.Duration) (promptID, playerID string) {
	t.Helper()
	for deadline := time.Now().Add(within); time.Now().Before(deadline); time.Sleep(2 * time.Millisecond) {
		if id, player, _ := r.currentPrompt(); id != previous {
			return id, player
		}
	}
	t.Fatalf("prompt %s was still open after %s", previous, within)
	return "", ""
}

func TestSetTimer_OnlyTheHostBeforeTheMatch(t *testing.T) {
	r, host, guest := emoteTestRoom()
	set := func(client *Client, data string) { r.handleRoomAction(client, json.RawMessage(data)) }
	last := func(client *Client) string {
		events := drainRoomEvents(t, client)
		if len(events) == 0 {
			t.Fatalf("%s: expected a room event", client.PlayerID)
		}
		return events[len(events)-1]
	}
	rejected := func(client *Client, data, reason string) {
		t.Helper()
		before := r.decisionLimit
		set(client, data)
		if got := last(client); !strings.Contains(got, `"action":"error"`) || !strings.Contains(got, reason) {
			t.Fatalf("%s: expected %q, got %s", data, reason, got)
		}
		if r.decisionLimit != before {
			t.Fatalf("%s: a rejected request changed the limit", data)
		}
	}

	r.mu.Lock()
	r.broadcastPlayerList()
	r.mu.Unlock()
	if got := last(guest); !strings.Contains(got, `"decision_seconds":0`) {
		t.Fatalf("the default must be announced explicitly: %s", got)
	}
	for _, seconds := range []int{20, 40, 90, 0, 40} {
		set(host, fmt.Sprintf(`{"action":"set_timer","decision_seconds":%d}`, seconds))
		for _, client := range []*Client{host, guest} {
			if got := last(client); !strings.Contains(got, `"action":"player_list"`) || !strings.Contains(got, fmt.Sprintf(`"decision_seconds":%d}`, seconds)) {
				t.Fatalf("%s: expected the new limit %d in the player list, got %s", client.PlayerID, seconds, got)
			}
		}
	}

	rejected(guest, `{"action":"set_timer","decision_seconds":20}`, "仅房主")
	for _, data := range []string{`{"action":"set_timer"}`, `{"action":"set_timer","decision_seconds":-20}`, `{"action":"set_timer","decision_seconds":30}`, `{"action":"set_timer","decision_seconds":1}`} {
		rejected(host, data, "无效的决策时限")
	}
	t.Setenv("STARCUP_TEST_MODE", "1")
	set(host, `{"action":"set_timer","decision_seconds":1}`)
	if got := last(host); !strings.Contains(got, `"decision_seconds":1}`) {
		t.Fatalf("test mode must accept one second: %s", got)
	}

	late := &Client{Name: "丙", Send: make(chan []byte, 64)}
	r.handleRegister(late)
	if got := last(late); !strings.Contains(got, `"decision_seconds":1}`) {
		t.Fatalf("a late joiner must see the limit: %s", got)
	}
	r.Started = true
	drainRoomEvents(t, host)
	rejected(host, `{"action":"set_timer","decision_seconds":90}`, "游戏已开始")
}

func TestDecisionTimer_UnlimitedByDefault(t *testing.T) {
	r := timedRoom(t, 0)
	r.Engine.Drive()
	for _, client := range r.Clients {
		prompts := drainRequireActions(t, client)
		if len(prompts) != 1 || prompts[0].Timeout != 0 || prompts[0].RemainingMS != nil {
			t.Fatalf("%s: an unlimited match must look exactly as before: %+v", client.PlayerID, prompts)
		}
	}
	if r.countdown.timer != nil {
		t.Fatal("no timer may run in an unlimited match")
	}
}

func TestDecisionTimer_EverybodySeesTheTimeLeftAtTheMomentOfSending(t *testing.T) {
	r := timedRoom(t, 20*time.Second)
	r.Engine.Drive()
	id := r.activePrompt.PromptID
	check := func(client *Client, prompts []RequireActionPayload, atLeast, atMost time.Duration) {
		t.Helper()
		if len(prompts) != 1 {
			t.Fatalf("%s: expected one prompt, got %+v", client.PlayerID, prompts)
		}
		requireCountdown(t, prompts[0], id, 20, atLeast, atMost)
		if waiting := client.PlayerID != "p1"; prompts[0].Waiting != waiting || (prompts[0].Prompt == nil) != waiting {
			t.Fatalf("%s: countdown changed who has to decide: %+v", client.PlayerID, prompts[0])
		}
	}
	for _, client := range r.Clients {
		check(client, drainRequireActions(t, client), 19*time.Second, 20*time.Second)
	}

	// 同一提示重发（状态刷新）不重新计时。
	r.countdown.spend(5 * time.Second)
	r.Engine.Drive()
	for _, client := range r.Clients {
		check(client, drainRequireActions(t, client), 14*time.Second, 15*time.Second)
	}

	// 重连只显示剩余时间，掉线期间照常计时。
	r.countdown.spend(5 * time.Second)
	for _, playerID := range []string{"p1", "p2"} {
		client, prompts := reconnectPresentationClient(t, r, playerID)
		check(client, prompts, 9*time.Second, 10*time.Second)
	}

	// 新提示重新计时；作答过的提示不再计时。
	drainRequireActions(t, r.Clients["p2"])
	if got := r.processClientAction("p1", ClientActionRequest{ActionType: model.CmdBuy, MatchID: r.matchID, PromptID: id}); !got.Accepted {
		t.Fatalf("buy rejected: %+v", got)
	}
	if _, _, ok := r.countdown.left(id); ok || r.activePrompt.PromptID == id {
		t.Fatal("the answered prompt is still being timed")
	}
	id = r.activePrompt.PromptID
	next := drainRequireActions(t, r.Clients["p2"])
	requireCountdown(t, next[len(next)-1], id, 20, 19*time.Second, 20*time.Second)
}

func TestDecisionTimer_ExpiryMakesOneChoiceThenReturnsControl(t *testing.T) {
	const limit = 500 * time.Millisecond
	r := timedRoom(t, limit)
	go r.Run()
	start := time.Now()
	if err := r.executeViaActor(func() error {
		r.engineMu.Lock()
		defer r.engineMu.Unlock()
		r.Engine.Drive()
		return nil
	}); err != nil {
		t.Fatal(err)
	}
	first, _, _ := r.currentPrompt()
	second, player := waitForNextPrompt(t, r, first, 5*time.Second)
	if waited := time.Since(start); waited < limit {
		t.Fatalf("the choice came after %s, before the limit of %s", waited, limit)
	}

	// 只代为作答一次：席位仍是真人，下一个提示由本人作答。
	r.handleAction(r.Clients[player], mustMarshal(ClientActionRequest{ActionType: model.CmdBuy, PromptID: second, ClientRequestID: "mine"}))
	third, _ := waitForNextPrompt(t, r, second, 5*time.Second)
	limitOfThird, left, timed := r.countdown.left(third)
	closesAt := time.Now().Add(left)
	if !timed || limitOfThird != limit {
		t.Fatalf("the next prompt must be timed with the full limit, got %s (timed=%t)", limitOfThird, timed)
	}
	r.mu.RLock()
	for id, client := range r.Clients {
		if client.IsBot || client.BotMode != "" {
			t.Errorf("%s lost control of the seat", id)
		}
	}
	r.mu.RUnlock()
	accepted := false
	for len(r.Clients[player].Send) > 0 {
		var msg WSMessage
		_ = json.Unmarshal(<-r.Clients[player].Send, &msg)
		accepted = accepted || msg.Cmd == CmdActionResult && bytes.Contains(msg.Data, []byte(`"client_request_id":"mine"`)) && bytes.Contains(msg.Data, []byte(`"accepted":true`))
	}
	if !accepted {
		t.Fatal("the player's own answer to the next prompt was not accepted")
	}

	// 上一个提示的计时已作废，不会提前关掉这一个。
	waitForNextPrompt(t, r, third, 5*time.Second)
	if early := time.Until(closesAt); early > time.Millisecond {
		t.Fatalf("a stale countdown closed the next prompt %s early", early)
	}
}

func TestDecisionTimer_LateExpiryDoesNothing(t *testing.T) {
	r := timedRoom(t, time.Hour)
	r.Engine.Drive()
	id := r.activePrompt.PromptID
	unchanged := func(why string) {
		t.Helper()
		if err := r.resolveExpiredDecision(id); err != nil || r.activePrompt == nil || r.activePrompt.PromptID != id {
			t.Fatalf("%s: the expiry must be ignored, err=%v", why, err)
		}
	}
	unchanged("time left")

	// 到期已排队，但本人抢先作答：旧到期不能替他回答下一个提示。
	r.countdown.spend(time.Hour)
	if got := r.processClientAction("p1", ClientActionRequest{ActionType: model.CmdBuy, PromptID: id}); !got.Accepted {
		t.Fatalf("buy rejected: %+v", got)
	}
	next := r.activePrompt.PromptID
	if err := r.resolveExpiredDecision(id); err != nil || r.activePrompt.PromptID != next {
		t.Fatalf("a stale expiry answered the next prompt, err=%v", err)
	}
}

func TestDecisionTimer_FollowsTheSeatBetweenHumanAndBot(t *testing.T) {
	r := timedRoom(t, 40*time.Second)
	r.Engine.Drive()
	id := r.activePrompt.PromptID
	r.handleUnregister(r.Clients["p1"])
	if _, _, ok := r.countdown.left(id); !ok {
		t.Fatal("an offline human must stay on the clock")
	}

	host := r.Clients["p2"]
	drainRequireActions(t, host)
	r.handleRoomAction(host, mustMarshal(RoomActionRequest{Action: RoomActionTakeoverPlayer, TargetID: "p1"}))
	if _, _, ok := r.countdown.left(id); ok || !r.Clients["p1"].IsBot {
		t.Fatal("bots are never timed")
	}
	if got := drainRequireActions(t, host); len(got) != 1 || got[0].PromptID != id || !got[0].Waiting || got[0].Timeout != 0 {
		t.Fatalf("the others must stop showing a countdown: %+v", got)
	}

	back := &Client{Name: "p1", ReconnectPlayerID: "p1", Send: make(chan []byte, 4096)}
	r.handleRegister(back)
	for _, client := range []*Client{back, host} {
		got := drainRequireActions(t, client)
		if len(got) != 1 || got[0].Waiting != (client == host) {
			t.Fatalf("%s: expected the same decision once, got %+v", client.PlayerID, got)
		}
		requireCountdown(t, got[0], id, 40, 39*time.Second, 40*time.Second)
	}
}

func TestDecisionTimer_StopsWithTheMatch(t *testing.T) {
	r := timedRoom(t, 40*time.Second)
	r.Engine.Drive()
	prompt := r.activePrompt
	r.OnGameEvent(model.GameEvent{Type: model.EventGameEnd, Message: "红方胜利！"})
	if r.countdown.timer != nil {
		t.Fatal("the countdown survived the end of the match")
	}
	r.Engine.State.GameOver = true
	r.OnGameEvent(model.GameEvent{Type: model.EventAskInput, Prompt: prompt})
	if r.countdown.timer != nil {
		t.Fatal("a prompt after the end of the match was timed")
	}

	r = timedRoom(t, 40*time.Second)
	r.Engine.Drive()
	id := r.activePrompt.PromptID
	r.handleRoomAction(r.Clients["p1"], mustMarshal(RoomActionRequest{Action: RoomActionDissolveRoom}))
	if r.countdown.timer != nil || r.decisionLimit != 0 {
		t.Fatal("the countdown survived the room")
	}
	if err := r.resolveExpiredDecision(id); err != nil {
		t.Fatal(err)
	}
}

func TestDecisionTimer_LessonsAreNotTimed(t *testing.T) {
	r := NewRoom("LESSON")
	host := &Client{Room: r, PlayerID: "p1", Name: "学员", Send: make(chan []byte, 2048)}
	r.Clients["p1"], r.HostID, r.BotsPaused = host, "p1", true
	seconds := 20
	r.handleRoomAction(host, mustMarshal(RoomActionRequest{Action: RoomActionSetTimer, DecisionSeconds: &seconds}))
	r.handleRoomAction(host, mustMarshal(RoomActionRequest{Action: RoomActionTutorial}))
	events := drainRoomEvents(t, host)
	if got := events[len(events)-1]; !strings.Contains(got, `"decision_seconds":0}`) {
		t.Fatalf("a lesson must announce itself as unlimited: %s", got)
	}
	r.handleRoomAction(host, mustMarshal(RoomActionRequest{Action: RoomActionSetTimer, DecisionSeconds: &seconds}))
	if got := drainRoomEvents(t, host); len(got) != 1 || !strings.Contains(got[0], `"action":"error"`) {
		t.Fatalf("a lesson has no timer to set: %q", got)
	}
	if err := r.readyForGame(host); err != nil {
		t.Fatal(err)
	}
	if r.activePrompt == nil || r.countdown.timer != nil {
		t.Fatal("lessons must wait for the learner")
	}
}

// 机器人的首选动作会被拒绝的真实局面：手里只有不能主动打出的圣光，机器人想宣告无法行动，
// 但神官此时能用圣光发动技能，规则不允许。必须继续找到那个合法的行动，否则整局卡死。
func TestDecisionTimer_KeepsTryingUntilTheEngineAccepts(t *testing.T) {
	for _, isBot := range []bool{false, true} {
		t.Run(fmt.Sprintf("bot=%t", isBot), func(t *testing.T) {
			r := timedRoom(t, time.Hour, "priest", "sage")
			r.Clients["p1"].IsBot = isBot
			for i := 0; i < 4; i++ {
				r.Engine.State.Players["p1"].Hand = append(r.Engine.State.Players["p1"].Hand,
					model.Card{ID: fmt.Sprintf("light-%d", i), Name: "圣光", Type: model.CardTypeMagic, Element: model.ElementLight})
			}
			r.Engine.Drive()
			id := r.activePrompt.PromptID
			state := r.buildBotStateSnapshot("p1")
			action, _ := r.decideBotAction("p1", state, r.activePrompt, buildBotAvailableSkills(r.buildUsableActionSkills("p1")))
			action.PlayerID = "p1"
			if err := r.submitActionLocked(action); err == nil {
				t.Fatalf("fixture must reproduce a rejected bot decision, but %+v was accepted", action)
			}

			var err error
			if isBot {
				err = r.runBotTurn("p1", r.activePrompt, 0)
			} else {
				r.countdown.spend(time.Hour)
				err = r.resolveExpiredDecision(id)
			}
			if err != nil {
				t.Fatal(err)
			}
			if r.activePrompt.PromptID == id || r.Engine.State.PendingInterrupt == nil {
				t.Fatalf("expected the skill's own prompt next, still at %+v", r.activePrompt)
			}
		})
	}
}

// 限时对局里六名真人全部挂机，也必须能自己打完。阵容覆盖全部角色，走真实的开局接口、计时器与 actor。
func TestDecisionTimer_IdleMatchesAlwaysFinish(t *testing.T) {
	t.Setenv("STARCUP_TEST_MODE", "1")
	roles := catalog.AvailableRoles()
	server := NewServer()
	var rooms []*Room
	for from := 0; from < len(roles); from += 6 {
		req := TestScenarioRequest{Setup: TestSetup{DecisionMs: 1}}
		for i := 0; i < 6; i++ {
			camp := model.RedCamp
			if i%2 == 1 {
				camp = model.BlueCamp
			}
			req.HumanPlayers = append(req.HumanPlayers, TestPlayerConfig{Name: fmt.Sprintf("玩家%d", i+1), Camp: string(camp), CharRole: roles[(from+i)%len(roles)]})
		}
		recorder := httptest.NewRecorder()
		server.HandleTestSetupScenario(recorder, httptest.NewRequest(http.MethodPost, "/api/test/setup-scenario", bytes.NewReader(mustMarshal(req))))
		var created TestScenarioResponse
		if err := json.Unmarshal(recorder.Body.Bytes(), &created); err != nil {
			t.Fatalf("setup failed: %s", recorder.Body)
		}
		room := server.getRoom(created.RoomCode)
		room.engineMu.Lock()
		room.Engine.State.RedMorale, room.Engine.State.BlueMorale = 2, 2
		room.engineMu.Unlock()
		rooms = append(rooms, room)
	}
	deadline := time.Now().Add(2 * time.Minute)
	for _, room := range rooms {
		for {
			id, player, over := room.currentPrompt()
			if over {
				break
			}
			if time.Now().After(deadline) {
				t.Fatalf("room %s never finished: waiting for %s at %s", room.Code, player, id)
			}
			time.Sleep(5 * time.Millisecond)
		}
		if room.countdown.timer != nil {
			t.Fatalf("room %s: countdown still running after the match", room.Code)
		}
	}
}

// 两名真人通过真实连接同时抢答、发表情、断线重连，计时器也在不停到期。
// 用 -race 运行时验证它们互不竞争；对局必须照常推进，解散后计时停止。
func TestDecisionTimer_RacesWithLivePlayers(t *testing.T) {
	t.Setenv("STARCUP_TEST_MODE", "1")
	server := NewServer()
	web := httptest.NewServer(http.HandlerFunc(server.HandleWebSocket))
	defer web.Close()

	setup := httptest.NewRecorder()
	server.HandleTestSetupScenario(setup, httptest.NewRequest(http.MethodPost, "/api/test/setup-scenario", bytes.NewReader(mustMarshal(TestScenarioRequest{
		HumanPlayers: []TestPlayerConfig{
			{Name: "甲", Camp: "Red", CharRole: "archer"},
			{Name: "乙", Camp: "Blue", CharRole: "butterfly_dancer"},
		},
		Setup: TestSetup{DecisionMs: 3},
	}))))
	var created TestScenarioResponse
	if err := json.Unmarshal(setup.Body.Bytes(), &created); err != nil {
		t.Fatalf("setup failed: %s", setup.Body)
	}
	room := server.getRoom(created.RoomCode)

	stop := make(chan struct{})
	var players sync.WaitGroup
	play := func(name, playerID string) {
		defer players.Done()
		query := url.Values{"room": {created.RoomCode}, "name": {name}, "player_id": {playerID}}
		for round := 0; ; round++ {
			select {
			case <-stop:
				return
			default:
			}
			conn, _, err := websocket.DefaultDialer.Dial("ws"+strings.TrimPrefix(web.URL, "http")+"/ws?"+query.Encode(), nil)
			if err != nil {
				t.Errorf("%s: %v", name, err)
				return
			}
			// 每条连接只活一小段时间，然后像掉线一样直接断开并重连。
			for seen := 0; seen < 400; seen++ {
				wait := 100 * time.Millisecond
				if seen == 0 {
					wait = 10 * time.Second // 先等席位登记完成
				}
				var msg WSMessage
				_ = conn.SetReadDeadline(time.Now().Add(wait))
				if err := conn.ReadJSON(&msg); err != nil {
					break // 对局已经打完，没有新消息
				}
				var ask RequireActionPayload
				if msg.Cmd != CmdRequireAction || json.Unmarshal(msg.Data, &ask) != nil || ask.Waiting {
					continue
				}
				_ = conn.WriteJSON(newWSMessage(CmdRoomAction, RoomActionRequest{Action: RoomActionEmote, Emote: "hurry"}))
				answer := ClientActionRequest{ActionType: model.CmdSelect, OptionIndexes: []int{0}, PromptID: ask.PromptID, MatchID: ask.MatchID, ClientRequestID: fmt.Sprintf("%s-%d-%d", playerID, round, seen)}
				if ask.PromptType == string(model.PromptConfirm) {
					answer.ActionType, answer.OptionIndexes, answer.ExtraArgs = model.CmdRespond, nil, []string{"take"}
				}
				_ = conn.WriteJSON(newWSMessage(CmdSubmitAction, answer))
			}
			conn.Close()
		}
	}
	players.Add(2)
	go play("甲", created.HumanPlayerIDs[0])
	go play("乙", created.HumanPlayerIDs[1])

	first, _, _ := room.currentPrompt()
	time.Sleep(1500 * time.Millisecond)
	last, _, over := room.currentPrompt()
	close(stop)
	players.Wait()
	if last == first && !over {
		t.Fatal("the match did not move")
	}

	if err := room.executeViaActor(func() error {
		room.handleDissolveRoomAction(room.Clients[room.HostID])
		return nil
	}); err != nil {
		t.Fatal(err)
	}
	if _, _, ok := room.countdown.left(last); ok {
		t.Fatal("the countdown survived the room")
	}
}

func TestSetupScenario_RejectsNegativeDecisionTime(t *testing.T) {
	t.Setenv("STARCUP_TEST_MODE", "1")
	recorder := httptest.NewRecorder()
	NewServer().HandleTestSetupScenario(recorder, httptest.NewRequest(http.MethodPost, "/api/test/setup-scenario", strings.NewReader(`{"setup":{"decision_ms":-1}}`)))
	if recorder.Code != http.StatusBadRequest {
		t.Fatalf("expected 400, got %d", recorder.Code)
	}
}
