package server

import (
	"fmt"
	"math/rand"
	"slices"

	"starcup-engine/internal/model"
	"starcup-engine/internal/server/catalog"
)

// Only a solo host can turn a lobby into a practice match. Validate before changing any seat.
func (r *Room) prepareQuickStartLocked(host *Client, role string) error {
	if r.Started {
		return fmt.Errorf("游戏已开始")
	}
	if !r.isHost(host) || r.Clients[host.PlayerID] != host || host.Disconnected || host.IsBot {
		return fmt.Errorf("仅在线房主可快速开始")
	}
	seats := r.openSeatIDsLocked()
	if len(r.Clients) != 1 || len(seats) != 5 {
		return fmt.Errorf("快速开始需要只有你一人的房间")
	}
	if !isValidRole(role) {
		return fmt.Errorf("请选择可用的角色")
	}
	pool := slices.DeleteFunc(catalog.AvailableRoles(), func(id string) bool { return id == role })
	if len(pool) < len(seats) {
		return fmt.Errorf("可用角色不足，无法分配机器人")
	}
	rand.Shuffle(len(pool), func(i, j int) { pool[i], pool[j] = pool[j], pool[i] })
	if host.Camp == "" {
		host.Camp = model.BlueCamp
	}
	opposingCamp := model.RedCamp
	if host.Camp == model.RedCamp {
		opposingCamp = model.BlueCamp
	}
	host.CharRole = role
	host.Ready = false
	for i, pid := range seats {
		bot := r.newRoomBot(pid, fmt.Sprintf("机器人%d", i+1))
		bot.CharRole = pool[i]
		bot.Camp = opposingCamp
		if i < 2 {
			bot.Camp = host.Camp
		}
		r.Clients[pid] = bot
	}
	return nil
}
