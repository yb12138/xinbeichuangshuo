package server

import (
	"time"

	"starcup-engine/internal/server/viewmodel"
)

type EmoteID = viewmodel.EmoteID

const emoteCooldown = 1500 * time.Millisecond

// handleEmoteRoomAction shows one emote to everybody currently in the room.
// It is a live broadcast only: nothing is stored, so a reconnect never replays it.
func (r *Room) handleEmoteRoomAction(client *Client, emote EmoteID) {
	r.mu.Lock()
	defer r.mu.Unlock()

	// A replaced connection can still deliver its last message. Its queue is
	// already closed, so it must not even receive an error.
	if client == nil || r.Clients[client.PlayerID] != client || client.IsBot || client.Disconnected {
		return
	}
	if !emote.Valid() {
		r.sendRoomErrorToClient(client, "无效表情")
		return
	}
	now := time.Now()
	if now.Sub(client.lastEmoteAt) < emoteCooldown {
		return
	}
	client.lastEmoteAt = now
	r.broadcastRoomEvent(RoomEvent{
		Action:     "emote",
		RoomCode:   r.Code,
		PlayerID:   client.PlayerID,
		PlayerName: client.Name,
		Emote:      emote,
	})
}
