package server

import (
	"encoding/json"
	"fmt"
	"starcup-engine/internal/model"
	"starcup-engine/internal/server/prompting"
	"sync/atomic"
)

type actionReceipt struct {
	signature string
	result    ActionResultPayload
}

func (r *Room) resetPresentationSession() {
	r.matchID = generateReconnectToken()
	r.promptSequence = 0
	r.activePrompt = nil
	r.promptSignature = ""
	r.forceNewPrompt = false
	r.actionReceipts = make(map[string]actionReceipt)
	r.timelineMu.Lock()
	r.timelineHistory = nil
	r.battleTurns = nil
	r.battleFlowIndex = nil
	r.battleWindowIndex = nil
	r.recentActionSummaries = nil
	r.activeNarrativeWindowID = ""
	r.timelineMu.Unlock()
	atomic.StoreInt64(&r.timelineSeq, 0)
}

// The same pending decision retains its identity across retransmission/reconnect.
// A successfully submitted input starts a new decision even if its prose is identical.
func (r *Room) identifyPrompt(prompt *model.Prompt, event model.GameEvent) *model.Prompt {
	cp := prompting.ClonePrompt(prompt)
	raw, _ := json.Marshal(cp)
	signature := string(raw)
	if r.activePrompt != nil && signature == r.promptSignature && !r.forceNewPrompt {
		return prompting.ClonePrompt(r.activePrompt)
	}
	r.promptSequence++
	cp.MatchID = r.matchID
	cp.PromptID = fmt.Sprintf("%s-p%d", r.matchID, r.promptSequence)
	cp.AfterEventID = atomic.LoadInt64(&r.timelineSeq)
	if event.Narrative != nil {
		cp.ActionID = event.Narrative.ActionID
		cp.CombatID = event.Narrative.CombatID
	}
	if event.Cause != nil {
		cp.CauseID = event.Cause.ID
	}
	r.promptSignature = signature
	r.activePrompt = prompting.ClonePrompt(cp)
	r.forceNewPrompt = false
	return cp
}

func (r *Room) currentGameResult() *model.GameResult {
	if r.Engine == nil || r.Engine.State == nil {
		return nil
	}
	// Keep the exact decisive event on reconnect, rather than reconstructing
	// only the final totals and losing its place in the causal chain.
	history := r.snapshotTimelineHistory()
	for i := len(history) - 1; i >= 0; i-- {
		if history[i].GameResult != nil {
			result := *history[i].GameResult
			return &result
		}
	}
	s := r.Engine.State
	result := &model.GameResult{MoraleRed: s.RedMorale, MoraleBlue: s.BlueMorale, CupsRed: s.RedCups, CupsBlue: s.BlueCups}
	switch {
	case s.RedCups >= 5:
		result.Winner = "Red"
		result.Reason = "cups"
	case s.BlueCups >= 5:
		result.Winner = "Blue"
		result.Reason = "cups"
	case s.RedMorale <= 0:
		result.Winner = "Blue"
		result.Reason = "morale"
	case s.BlueMorale <= 0:
		result.Winner = "Red"
		result.Reason = "morale"
	default:
		return nil
	}
	return result
}

func (r *Room) processClientAction(playerID string, req ClientActionRequest) ActionResultPayload {
	r.engineMu.Lock()
	defer r.engineMu.Unlock()
	result := ActionResultPayload{ClientRequestID: req.ClientRequestID, PromptID: req.PromptID, MatchID: r.matchID, AfterEventID: atomic.LoadInt64(&r.timelineSeq)}
	raw, _ := json.Marshal(req)
	signature := string(raw)
	key := playerID + "/" + req.ClientRequestID
	if req.ClientRequestID != "" {
		if old, ok := r.actionReceipts[key]; ok {
			if old.signature == signature {
				return old.result
			}
			result.Code = "request_id_conflict"
			result.Message = "同一请求编号不能用于不同操作"
			return result
		}
	}
	reject := func(code, message string) ActionResultPayload {
		result.Code = code
		result.Message = message
		r.rememberActionReceipt(key, signature, req.ClientRequestID, result)
		return result
	}
	if !r.Started || r.Engine == nil {
		return reject("not_started", "游戏尚未开始")
	}
	if r.Engine.State.GameOver {
		return reject("game_over", "游戏已结束")
	}
	if r.tutorial != nil && (req.ClientRequestID == "" || req.PromptID == "" || req.MatchID == "") {
		return reject("stale_prompt", "请使用当前教学步骤重新选择")
	}
	if req.MatchID != "" && req.MatchID != r.matchID {
		return reject("stale_match", "对局已变化，请同步当前状态")
	}
	if req.PromptID != "" && (r.activePrompt == nil || req.PromptID != r.activePrompt.PromptID || r.activePrompt.PlayerID != playerID) {
		return reject("stale_prompt", "该决策已结束，请使用当前提示")
	}
	action, err := r.translateClientAction(playerID, req)
	if err != nil {
		if pe, ok := err.(*protocolInputError); ok {
			return reject(pe.code, pe.message)
		}
		return reject("invalid_action", err.Error())
	}
	r.forceNewPrompt = true
	if err = r.submitActionLocked(action); err != nil {
		r.forceNewPrompt = false
		return reject("action_rejected", err.Error())
	}
	result.Accepted = true
	result.AfterEventID = atomic.LoadInt64(&r.timelineSeq)
	r.rememberActionReceipt(key, signature, req.ClientRequestID, result)
	return result
}

func (r *Room) rememberActionReceipt(key, signature, requestID string, result ActionResultPayload) {
	if requestID == "" {
		return
	}
	if r.actionReceipts == nil {
		r.actionReceipts = make(map[string]actionReceipt)
	}
	r.actionReceipts[key] = actionReceipt{signature: signature, result: result}

}
