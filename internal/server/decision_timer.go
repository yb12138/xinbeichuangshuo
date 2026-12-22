package server

import (
	"log"
	"sync"
	"time"

	"starcup-engine/internal/model"
	"starcup-engine/internal/server/prompting"
)

// decisionCountdown times the one prompt a human is currently answering. It is
// read while Room.mu is held, so it has its own lock: always the innermost one,
// never held while calling back into the room.
type decisionCountdown struct {
	mu       sync.Mutex
	promptID string
	limit    time.Duration
	deadline time.Time
	timer    *time.Timer
}

// start begins timing a prompt and reports whether it did. A prompt that is
// already being timed keeps its deadline: sending it again (state refresh,
// reconnect) must not grant extra time.
func (c *decisionCountdown) start(promptID string, limit time.Duration, onExpire func()) bool {
	c.mu.Lock()
	defer c.mu.Unlock()
	if c.promptID == promptID {
		return false
	}
	c.clearLocked()
	c.promptID, c.limit, c.deadline = promptID, limit, time.Now().Add(limit)
	c.timer = time.AfterFunc(limit, onExpire)
	return true
}

func (c *decisionCountdown) stop() {
	c.mu.Lock()
	defer c.mu.Unlock()
	c.clearLocked()
}

func (c *decisionCountdown) clearLocked() {
	if c.timer != nil {
		c.timer.Stop()
	}
	c.promptID, c.limit, c.deadline, c.timer = "", 0, time.Time{}, nil
}

// left returns the total and the remaining time of a prompt that is being timed.
func (c *decisionCountdown) left(promptID string) (limit, remaining time.Duration, ok bool) {
	c.mu.Lock()
	defer c.mu.Unlock()
	if promptID == "" || c.promptID != promptID {
		return 0, 0, false
	}
	return c.limit, max(0, time.Until(c.deadline)), true
}

// roundUp keeps a fresh 20 s countdown at 20000 ms and a sub-second test limit visible.
func roundUp(d, unit time.Duration) int {
	return int((d + unit - 1) / unit)
}

func validDecisionSeconds(seconds int) bool {
	switch seconds {
	case 0, 20, 40, 90:
		return true
	case 1:
		return testModeEnabled()
	default:
		return false
	}
}

// decisionSecondsLocked is what the player list announces. Lessons are never timed.
func (r *Room) decisionSecondsLocked() *int {
	seconds := 0
	if r.tutorial == nil {
		seconds = roundUp(r.decisionLimit, time.Second)
	}
	return &seconds
}

func (r *Room) handleSetTimerRoomAction(client *Client, seconds *int) {
	r.mu.Lock()
	defer r.mu.Unlock()
	if client == nil || r.Clients[client.PlayerID] != client {
		return
	}
	if r.Started {
		r.sendRoomErrorToClient(client, "游戏已开始，无法修改决策时限")
		return
	}
	if !r.isHost(client) {
		r.sendRoomErrorToClient(client, "仅房主可设置决策时限")
		return
	}
	if seconds == nil || !validDecisionSeconds(*seconds) {
		r.sendRoomErrorToClient(client, "无效的决策时限")
		return
	}
	r.decisionLimit = time.Duration(*seconds) * time.Second
	r.broadcastPlayerList()
}

// trackDecisionLocked keeps the countdown on the prompt the engine is waiting
// for and reports whether a new one started. Offline humans are timed as well,
// otherwise a limited match could still hang on an empty seat.
func (r *Room) trackDecisionLocked(prompt *model.Prompt) bool {
	var seat *Client
	if prompt != nil {
		seat = r.Clients[prompt.PlayerID]
	}
	if r.decisionLimit <= 0 || r.tutorial != nil || seat == nil || seat.IsBot || r.Engine.State.GameOver {
		r.countdown.stop()
		return false
	}
	promptID := prompt.PromptID
	return r.countdown.start(promptID, r.decisionLimit, func() {
		r.enqueueViaActor(func() error {
			return r.resolveExpiredDecision(promptID)
		}, func(err error) {
			log.Printf("[Timer] room=%s %v", r.Code, err)
		})
	})
}

// addCountdown completes a RequireAction with the time left for its prompt. The
// waiting players get the same numbers as the one who has to decide.
func (r *Room) addCountdown(payload *RequireActionPayload) {
	limit, remaining, ok := r.countdown.left(payload.PromptID)
	if !ok {
		return
	}
	ms := roundUp(remaining, time.Millisecond)
	payload.Timeout = roundUp(limit, time.Second)
	payload.RemainingMS = &ms
}

// resolveExpiredDecision makes exactly one choice for a human who ran out of
// time. The seat stays human: the next prompt is theirs again, with a new limit.
func (r *Room) resolveExpiredDecision(promptID string) error {
	r.engineMu.Lock()
	defer r.engineMu.Unlock()

	// The expiry was queued behind other input. Only act when that input did not
	// answer the prompt, hand the seat to a bot or end the match in the meantime.
	prompt := prompting.ClonePrompt(r.activePrompt)
	if !r.Started || r.Engine == nil || prompt == nil || prompt.PromptID != promptID {
		return nil
	}
	if _, remaining, ok := r.countdown.left(promptID); !ok || remaining > 0 {
		return nil
	}

	err := r.answerForPlayerLocked(prompt, r.submitActionLocked)
	if err != nil && r.activePrompt != nil && r.activePrompt.PromptID == promptID {
		// Nothing was accepted. Give the player another round rather than a dead match.
		r.mu.RLock()
		defer r.mu.RUnlock()
		r.countdown.stop()
		r.trackDecisionLocked(prompt)
		r.resendPromptLocked(prompt)
	}
	return err
}

// resendPromptLocked repeats the current decision, with its current countdown, to
// everybody. It keeps its identity, so clients treat it as the same prompt.
func (r *Room) resendPromptLocked(prompt *model.Prompt) {
	for _, client := range r.Clients {
		r.sendRequireActionToClient(client, prompt)
	}
}
