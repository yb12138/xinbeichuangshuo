package server

import (
	"encoding/json"

	"starcup-engine/internal/model"
	"starcup-engine/internal/server/prompting"
	"starcup-engine/internal/server/timeline"
)

func (r *Room) sendToClient(client *Client, cmd WSCommand, data interface{}) {
	if client == nil || client.IsBot || client.Disconnected {
		return
	}
	client.SendMessage(newWSMessage(cmd, data))
}

func (r *Room) sendRoomEventToClient(client *Client, event RoomEvent) {
	r.sendToClient(client, CmdRoomEvent, event)
}

func (r *Room) sendNotifyTimelineToClient(client *Client, payload timeline.Payload) {
	if client == nil {
		return
	}
	r.sendToClient(client, CmdNotifyTimeline, r.buildTimelineNotify(payload))
}

func (r *Room) sendSyncStateToClient(client *Client) {
	if client == nil {
		return
	}
	r.sendToClient(client, CmdSyncState, r.buildSyncStatePayload(client.PlayerID))
}

func (r *Room) sendTimelineReplayToClient(client *Client) {
	if client == nil {
		return
	}
	payload := r.buildTimelineReplayNotify()
	if payload == nil {
		return
	}
	r.sendToClient(client, CmdNotifyTimeline, *payload)
}

func (r *Room) sendRequireActionToClient(client *Client, prompt *model.Prompt) {
	if r.tutorial != nil && (r.tutorial.checkpoint != 0 || r.tutorial.completed) {
		return
	}
	if prompt == nil {
		return
	}
	cp := prompting.ClonePrompt(prompt)
	if r.activePrompt != nil && r.activePrompt.PlayerID == prompt.PlayerID {
		cp.PromptID = r.activePrompt.PromptID
		cp.MatchID = r.activePrompt.MatchID
		cp.AfterEventID = r.activePrompt.AfterEventID
		cp.ActionID = r.activePrompt.ActionID
		cp.CombatID = r.activePrompt.CombatID
		cp.CauseID = r.activePrompt.CauseID
	}
	payload := prompting.BuildRequireActionPayload(cp)
	if client.PlayerID != prompt.PlayerID {
		payload = RequireActionPayload{MatchID: cp.MatchID, PromptID: cp.PromptID, AfterEventID: cp.AfterEventID, Waiting: true, TargetUserID: cp.PlayerID, InterruptType: "WaitChoice", Msg: "等待玩家完成决策"}
	}
	if play := cp.AwaitedPlay; play != nil && cp.ActionID != "" && play.SourceID != "" && play.TargetID != "" {
		payload.ResponseActionID = cp.ActionID
		payload.ResponseSourceID = play.SourceID
		payload.ResponseTargetID = play.TargetID
		payload.ResponseKind = play.Kind
	}
	r.addCountdown(&payload)
	r.sendToClient(client, CmdRequireAction, payload)
}

func (r *Room) broadcastHumans(cmd WSCommand, data interface{}) {
	msg := newWSMessage(cmd, data)
	raw, _ := json.Marshal(msg)
	for _, c := range r.Clients {
		if c == nil || c.IsBot || c.Disconnected {
			continue
		}
		select {
		case c.Send <- raw:
		default:
		}
	}
}

func (r *Room) broadcastRoomEvent(event RoomEvent) {
	r.broadcastHumans(CmdRoomEvent, event)
}

func (r *Room) broadcastToAll(message []byte) {
	for _, client := range r.Clients {
		if client.IsBot || client.Disconnected {
			continue
		}
		select {
		case client.Send <- message:
		default:
		}
	}
}
