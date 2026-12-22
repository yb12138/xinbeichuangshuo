package server

import (
	"encoding/json"
	"fmt"
	"log"

	"starcup-engine/internal/model"
	"starcup-engine/internal/server/protocol"
	"starcup-engine/internal/server/timeline"
)

const (
	protocolErrorCodeUnknownCmd        = "unknown_cmd"
	protocolErrorCodeInvalidJSON       = "invalid_json"
	protocolErrorCodeUnknownActionType = "unknown_action_type"
	protocolErrorCodeUnknownRoomAction = "unknown_room_action"
)

type protocolInputError struct {
	code    string
	message string
	context map[string]interface{}
}

func (e *protocolInputError) Error() string {
	return e.message
}

func newProtocolInputError(code, message string, context map[string]interface{}) *protocolInputError {
	return &protocolInputError{
		code:    code,
		message: message,
		context: context,
	}
}

func (r *Room) sendProtocolErrorToClient(client *Client, code, message string, cmd WSCommand, context map[string]interface{}) {
	payload := ProtocolErrorPayload{
		Code:    code,
		Message: message,
		Cmd:     cmd,
		Context: context,
	}
	r.sendToClient(client, CmdProtocolError, payload)
}

// HandleMessage processes incoming WebSocket messages.
func (r *Room) HandleMessage(client *Client, msg *WSMessage) {
	if msg == nil {
		r.sendProtocolErrorToClient(client, protocolErrorCodeInvalidJSON, "消息体为空", WSCommand(""), nil)
		return
	}
	switch msg.Cmd {
	case CmdReadBattleTurn:
		var req protocol.BattleTurnRequest
		if err := json.Unmarshal(msg.Data, &req); err != nil {
			return
		}
		_ = r.executeViaActor(func() error {
			if req.MatchID == r.matchID && req.TurnID >= 0 {
				r.sendToClient(client, CmdBattleTurn, r.battleTurnPage(req.TurnID))
			}
			return nil
		})
	case CmdSubmitAction:
		r.handleAction(client, msg.Data)
	case CmdChatMessage:
		r.handleChat(client, msg.Data)
	case CmdRoomAction:
		_ = r.executeViaActor(func() error {
			r.handleRoomAction(client, msg.Data)
			return nil
		})
	default:
		r.sendProtocolErrorToClient(client, protocolErrorCodeUnknownCmd, "未知命令", msg.Cmd, map[string]interface{}{
			"cmd": msg.Cmd,
		})
	}
}

func (r *Room) handleAction(client *Client, payload json.RawMessage) {

	var req ClientActionRequest
	if err := json.Unmarshal(payload, &req); err != nil {
		log.Printf("Error parsing action: %v", err)
		r.sendProtocolErrorToClient(client, protocolErrorCodeInvalidJSON, "SubmitAction 负载不是合法 JSON", CmdSubmitAction, map[string]interface{}{
			"error": err.Error(),
		})
		return
	}

	// The reply reads match state, so it is sent before the actor moves on: a rejected late
	// answer must not race with the decision timer or a bot already playing the next step.
	_ = r.executeViaActor(func() error {
		result := r.processClientAction(client.PlayerID, req)
		if !result.Accepted {
			if result.Code == protocolErrorCodeUnknownActionType {
				r.sendProtocolErrorToClient(client, result.Code, result.Message, CmdSubmitAction, nil)
			} else {
				r.sendNotifyTimelineToClient(client, timeline.Payload{Type: "error", Message: result.Message})
			}
		}
		r.sendToClient(client, CmdActionResult, result)
		return nil
	})
}

func (r *Room) submitAction(action model.PlayerAction) error {
	return r.executeViaActor(func() error {
		return r.submitActionDirect(action)
	})
}

func (r *Room) submitActionDirect(action model.PlayerAction) error {
	r.engineMu.Lock()
	defer r.engineMu.Unlock()
	return r.submitActionLocked(action)
}

// submitActionLocked runs while engineMu is held by input validation or bot submission.
func (r *Room) submitActionLocked(action model.PlayerAction) error {
	if !r.Started || r.Engine == nil {
		return fmt.Errorf("游戏尚未开始")
	}

	r.mu.RLock()
	promptEpochBefore := r.botPromptEpoch
	r.mu.RUnlock()

	if r.tutorial != nil {
		if err := r.validateTutorialAction(action); err != nil {
			return err
		}
	}
	r.forceNewPrompt = true
	if err := r.Engine.HandleAction(action); err != nil {
		r.forceNewPrompt = false
		return err
	}
	r.Engine.Drive()

	r.mu.RLock()
	promptEpochAfter := r.botPromptEpoch
	r.mu.RUnlock()
	if promptEpochAfter == promptEpochBefore && r.Engine.State.PendingInterrupt == nil {
		r.OnGameEvent(model.GameEvent{Type: model.EventStateUpdate})
	}
	return nil
}

func (r *Room) handleChat(client *Client, payload json.RawMessage) {
	var chatMsg struct {
		Message string `json:"message"`
	}
	if err := json.Unmarshal(payload, &chatMsg); err != nil {
		r.sendProtocolErrorToClient(client, protocolErrorCodeInvalidJSON, "ChatMessage 负载不是合法 JSON", CmdChatMessage, map[string]interface{}{
			"error": err.Error(),
		})
		return
	}

	r.broadcastTimeline(timeline.Payload{
		Type:       "chat",
		Message:    chatMsg.Message,
		PlayerID:   client.PlayerID,
		PlayerName: client.Name,
	})
}
