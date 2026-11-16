// gameflow: 玩家增删、开局、终局。

package engine

import (
	"errors"
	"fmt"
	"math/rand"
	"time"

	"starcup-engine/internal/data"
	engineplayer "starcup-engine/internal/engine/player"
	"starcup-engine/internal/model"
	"starcup-engine/internal/rules"
)

// AddPlayer 加入一名玩家。role 为角色配置 ID（与房间 CharRole、前端 char_role 一致），仅按 data.Character.ID 绑定，不按展示名匹配。
func (e *GameEngine) AddPlayer(id, name, role string, camp model.Camp) error {
	if len(e.State.Players) >= 6 {
		return errors.New("游戏人数已满 (6人)")
	}
	if _, exists := e.State.Players[id]; exists {
		return errors.New("玩家ID已存在")
	}

	player := &model.Player{
		ID:             id,
		Name:           name,
		Camp:           camp,
		Role:           role,
		Hand:           make([]model.Card, 0),
		Blessings:      make([]model.Card, 0),
		ExclusiveCards: make([]model.Card, 0),
		MaxHand:        6, // 初始手牌上限
		Heal:           0,
		MaxHeal:        2,
		IsActive:       false,
		Tokens:         map[string]int{},
		Orientation:    model.OrientationNormal,
		TurnState:      model.NewPlayerTurnState(),
	}

	// 查找并绑定角色数据
	characters := data.GetCharacters()
	for _, c := range characters {
		if c.ID == role {
			charCopy := c // Copy struct
			player.Character = &charCopy
			player.MaxHand = c.MaxHand
			break
		}
	}
	if player.Character == nil {
		e.Log(fmt.Sprintf("Warning: Character not found for character id %s", role))
	}
	baseHealCap := player.MaxHeal
	e.runPlayerAddBootstrapTiming(player)
	entry := roleRegistry.Entry(role)
	if entry.OpeningResourceSkill != "" {
		var grants []model.StateDeltaItem
		add := func(kind, field string, before, after int) {
			if after != before {
				grants = append(grants, model.StateDeltaItem{Type: kind, Scope: "player", TargetUserID: id,
					Camp: string(camp), Field: field, Before: before, After: after, Value: after - before})
			}
		}
		add("player_crystal", "crystal", 0, player.Crystal)
		add("player_gem", "gem", 0, player.Gem)
		add("max_heal", "max_heal", baseHealCap, player.MaxHeal)
		if key := entry.OpeningResourceToken; key != "" {
			add("token", "token:"+key, 0, player.Tokens[key])
		}
		if e.openingGrants == nil {
			e.openingGrants = make(map[string][]model.StateDeltaItem)
		}
		e.openingGrants[id] = grants
	}

	e.State.Players[id] = player
	e.State.PlayerOrder = append(e.State.PlayerOrder, id)
	e.rebuildAttackDeclareRegistry()
	e.refreshPlayerDerivedState(player)
	return nil
}

// StartGame 开始游戏
func (e *GameEngine) StartGame() error {
	return e.startWithDeal(rules.Shuffle(rules.InitDeck()), -1)
}

// StartWithDeal runs the normal opening with a prescribed deck and first seat for lessons.
// Validate the permutation and use the canonical cards, including their printed skills.
func (e *GameEngine) StartWithDeal(ids []string, first int) error {
	cards := rules.InitDeck()
	if first < 0 || first >= len(e.State.PlayerOrder) || len(ids) != len(cards) {
		return errors.New("教学开局配置错误")
	}
	byID := make(map[string]model.Card, len(cards))
	for _, card := range cards {
		byID[card.ID] = card
	}
	for i, id := range ids {
		c, ok := byID[id]
		if !ok {
			return fmt.Errorf("教学牌序存在无效或重复的牌 %s", id)
		}
		cards[i] = c
		delete(byID, id)
	}
	return e.startWithDeal(cards, first)
}

func (e *GameEngine) startWithDeal(deck []model.Card, startIndex int) error {
	if len(e.State.Players) < 2 {
		return errors.New("玩家人数不足")
	}
	const initialHandSize = 4

	// 1. 初始化牌库
	e.State.Deck = deck

	// 发牌和开局被动共享一个独立窗口，直到先手真正进入回合。
	e.narrativeTrace = &narrativeTraceState{windowID: string(model.TimingGameInitial)}
	// 2. 发初始手牌
	for _, pid := range e.State.PlayerOrder {
		player := e.State.Players[pid]
		cards, newDeck, _ := rules.DrawCards(e.State.Deck, e.State.DiscardPile, initialHandSize)
		player.Hand = append(player.Hand, cards...)
		e.State.Deck = newDeck
		e.NotifyDrawCards(pid, len(cards), "initial_deal")
		e.runPlayerGameStartBootstrapTiming(player)
	}

	// The public starting resources are already present from player setup.
	// Present their source once, after the initial deal and before turn hooks.
	for _, id := range e.State.PlayerOrder {
		p := e.State.Players[id]
		if skillID := roleRegistry.Entry(p.Role).OpeningResourceSkill; skillID != "" {
			engineplayer.NotifySkillActivated(e, p, id, skillID, id)
		}
	}

	e.openingGrants = nil

	// 3. 随机决定先手
	if startIndex < 0 {
		startIndex = rand.New(rand.NewSource(time.Now().UnixNano())).Intn(len(e.State.PlayerOrder))
	}
	firstPlayerID := e.State.PlayerOrder[startIndex]
	e.Log(fmt.Sprintf("[Game] 游戏开始! 首发玩家: %s (%s)",
		e.State.Players[firstPlayerID].Name,
		e.State.Players[firstPlayerID].Camp))

	e.State.CurrentTurn = startIndex

	player := e.State.Players[firstPlayerID]
	player.IsActive = true
	player.TurnState = model.NewPlayerTurnState()
	e.actionSummaryTurn = 1

	e.State.TurnStage = model.TurnStageTurnBeforeStart
	e.State.CombatStage = model.CombatStageNone
	e.State.Subflow = model.SubflowNone
	e.resetTurnMagicDamageTracker()

	e.ensureNarrativeWindow(firstPlayerID)
	e.Drive()
	return nil
}

// checkGameEnd 检查游戏是否结束
func (e *GameEngine) checkGameEnd() {
	// 星杯胜利：任一方星杯达到 5
	if e.State.RedCups >= 5 {
		e.NotifyGameEnd("红方胜利！星杯达到 5")
		e.setGameOver(true)
		return
	}
	if e.State.BlueCups >= 5 {
		e.NotifyGameEnd("蓝方胜利！星杯达到 5")
		e.setGameOver(true)
		return
	}
	if e.State.RedMorale <= 0 {
		e.NotifyGameEnd("蓝方胜利！红方士气归零")
		e.setGameOver(true)
	} else if e.State.BlueMorale <= 0 {
		e.NotifyGameEnd("红方胜利！蓝方士气归零")
		e.setGameOver(true)
	}
}
