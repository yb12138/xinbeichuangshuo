// gameflow: 跨角色系统级 choice（非单一职业专属）。

package engine

import (
	"fmt"
	"starcup-engine/internal/engine/core/runtimeutil"
	playerrole "starcup-engine/internal/engine/player"
	"strconv"

	"starcup-engine/internal/model"
	"starcup-engine/internal/rules"
)

func (e *GameEngine) buildSystemChoicePrompt(choiceType, playerID string, player *model.Player, data map[string]interface{}) *model.Prompt {
	playerName := playerID
	if player != nil && player.Name != "" {
		playerName = player.Name
	}

	switch choiceType {
	case "weak":
		return &model.Prompt{
			Type:     model.PromptConfirm,
			PlayerID: playerID,
			Message:  fmt.Sprintf("【虚弱状态】%s，你需要做出选择：", playerName),
			Options: []model.PromptOption{
				{ID: "draw_continue", Label: "摸3张牌继续执行后续行动"},
				{ID: "skip_turn", Label: "跳过此回合"},
			},
			Min: 1,
			Max: 1,
			Presentation: &model.PromptPresentation{
				Kind:   model.PresentationBranchSelect,
				Layout: "overlay",
			},
		}

	case "buy_resource":
		return &model.Prompt{
			Type:     model.PromptConfirm,
			PlayerID: playerID,
			Message:  "战绩区已有4个星石，选择添加宝石或水晶：",
			Options: []model.PromptOption{
				{ID: "0", Label: "添加宝石"},
				{ID: "1", Label: "添加水晶"},
			},
			Min:          1,
			Max:          1,
			Presentation: &model.PromptPresentation{Kind: model.PresentationBranchSelect, Layout: "overlay"},
		}

	case "heal":
		maxHeal := runtimeutil.ToIntContextValue(data["max_heal"])
		if maxHeal < 0 {
			maxHeal = 0
		}
		options := make([]model.PromptOption, 0, maxHeal+1)
		for i := 0; i <= maxHeal; i++ {
			label := fmt.Sprintf("使用 %d 点治疗", i)
			if i == 0 {
				label = "不使用治疗"
			}
			options = append(options, model.PromptOption{
				ID:    strconv.Itoa(i),
				Label: label,
			})
		}
		return &model.Prompt{
			Type:         model.PromptConfirm,
			PlayerID:     playerID,
			Message:      fmt.Sprintf("%s 受到伤害，可选择使用治疗抵消：", playerName),
			Options:      options,
			Min:          1,
			Max:          1,
			Presentation: &model.PromptPresentation{Kind: model.PresentationNumeric, NumericBase: 0},
		}

	case "basic_effect_pick":
		return buildBasicEffectChoicePrompt(playerID, data)

	case choiceTypeSystemDiscardCards:
		return e.buildDiscardChoicePromptFromData(playerID, data)

	case "extract":
		options := buildExtractChoicePromptOptions(data["extract_options"])
		if len(options) == 0 {
			return nil
		}
		minSel := runtimeutil.ToIntContextValue(data["extract_min"])
		maxSel := runtimeutil.ToIntContextValue(data["extract_max"])
		if minSel < 1 {
			minSel = 1
		}
		if maxSel < 1 {
			maxSel = 2
		}
		message := fmt.Sprintf("战绩区可提炼的星石（共 %d 个）：请选择 %d-%d 个提炼到能量区：", len(options), minSel, maxSel)
		return &model.Prompt{
			Type:         model.PromptChooseExtract,
			PlayerID:     playerID,
			Message:      message,
			Options:      options,
			Min:          minSel,
			Max:          maxSel,
			Presentation: &model.PromptPresentation{Kind: model.PresentationCardPicker, Layout: "extract", CardSource: "field"},
		}
	}

	return nil
}

func (e *GameEngine) handleSystemWeakChoice(playerID string, selectionIndex int, ctxData map[string]interface{}) error {
	player := e.State.Players[playerID]
	if player == nil {
		return fmt.Errorf("玩家不存在")
	}
	if e.RemoveFieldCardBy(player.ID, model.EffectWeak, "") {
		e.Log(fmt.Sprintf("[System] %s 的虚弱状态已移除", player.Name))
	}

	switch selectionIndex {
	case 0:
		e.Log(fmt.Sprintf("[Weak] %s 选择摸3张牌后继续行动阶段", player.Name))
		cards, newDeck, newDiscard := rules.DrawCards(e.State.Deck, e.State.DiscardPile, 3)
		e.State.Deck = newDeck
		e.State.DiscardPile = newDiscard
		player.Hand = append(player.Hand, cards...)
		e.NotifyDrawCards(player.ID, len(cards), "weak_choice")

		checkCtx := e.BuildContext(player, nil, model.TimingActionDuring, nil)
		checkCtx.Flags["StayInTurn"] = true
		e.CheckHandLimitCtx(player, checkCtx)

		ctxData["weak_next_stage"] = "action_start"
		return nil
	case 1:
		e.Log(fmt.Sprintf("[Weak] %s 选择跳过此回合", player.Name))
		player.TurnState.ActionPhaseSkippedThisTurn = true
		ctxData["weak_next_stage"] = "turn_end"
		return nil
	default:
		return fmt.Errorf("无效的选项索引: %d", selectionIndex)
	}
}

func (e *GameEngine) handleSystemBuyResourceChoice(playerID string, selectionIndex int, ctxData map[string]interface{}) error {
	camp, _ := ctxData["camp"].(string)
	if camp == "" {
		if player := e.State.Players[playerID]; player != nil {
			camp = string(player.Camp)
		}
	}
	if camp == "" {
		return fmt.Errorf("购买资源选择缺少阵营信息")
	}

	switch selectionIndex {
	case 0:
		e.ModifyGem(camp, 1)
		e.Log(fmt.Sprintf("[Action] 购买结算：%s 阵营战绩区 +1 宝石", camp))
	case 1:
		e.ModifyCrystal(camp, 1)
		e.Log(fmt.Sprintf("[Action] 购买结算：%s 阵营战绩区 +1 水晶", camp))
	default:
		return fmt.Errorf("无效的选项索引: %d", selectionIndex)
	}

	return nil
}

func (e *GameEngine) afterSystemWeakChoice(ctxData map[string]any) {
	if nextStage, _ := ctxData["weak_next_stage"].(string); nextStage == "turn_end" {
		e.enterTurnEndStage()
		return
	}
	e.setTurnStage(model.TurnStageActionStart)
	e.clearCombatStage()
	e.clearSubflow()
}

func (e *GameEngine) handleSystemHealChoice(selectionIndex int, ctxData map[string]interface{}) error {
	targetID, _ := ctxData["target_id"].(string)
	if targetID == "" {
		return fmt.Errorf("伤害上下文缺少 target_id")
	}

	if len(e.State.PendingDamageQueue) == 0 {
		return fmt.Errorf("伤害上下文不存在 (target_id=%s)", targetID)
	}
	pd := &e.State.PendingDamageQueue[0]
	if pd.TargetID != targetID {
		return fmt.Errorf("伤害上下文目标不匹配 (target_id=%s, queue_target_id=%s)", targetID, pd.TargetID)
	}

	target := e.State.Players[pd.TargetID]
	if target == nil {
		return fmt.Errorf("目标不存在")
	}
	healToUse := selectionIndex
	if healToUse < 0 {
		healToUse = 0
	}
	if healToUse > target.Heal {
		healToUse = target.Heal
	}
	if healToUse > pd.Damage {
		healToUse = pd.Damage
	}
	e.dispatchSettlementRulebookTiming(model.TimingHealUse, target, e.State.Players[pd.SourceID], &model.EventContext{
		Type:      model.EventHeal,
		SourceID:  pd.SourceID,
		TargetID:  pd.TargetID,
		DamageVal: &healToUse,
		Card:      pd.Card,
	})
	if healToUse > 0 {
		target.Heal -= healToUse
		pd.Damage -= healToUse
		pd.PresentationHealUsed = presentationInt(healToUse)
		e.addActionHealUse(target.ID, healToUse)
		e.Log(fmt.Sprintf("[Combat] %s 使用 %d 点治疗抵消伤害", target.Name, healToUse))
	} else {
		e.Log(fmt.Sprintf("[Combat] %s 选择不使用治疗", target.Name))
	}
	pd.HealResolved = true

	return nil
}

func (e *GameEngine) handleSystemDiscardChoiceSelections(playerID string, selections []int) error {
	data, err := e.pendingDiscardContext()
	if err != nil {
		return err
	}
	if hasSkillDiscardID(data) {
		return e.handleSkillDiscardSelection(playerID, selections, data)
	}
	return e.resolveDiscardSelection(playerID, selections, data)
}

func (e *GameEngine) cancelSystemDiscardChoice(playerID string, ctxData map[string]interface{}) error {
	if e == nil || e.State == nil || e.State.PendingInterrupt == nil {
		return fmt.Errorf("当前没有待处理的弃牌操作")
	}
	skillID, _ := ctxData["skill_id"].(string)
	if skillID == "" {
		return fmt.Errorf("当前弃牌为强制操作，不能取消")
	}
	if forced, _ := ctxData["discard_forced"].(bool); forced {
		reason, _ := ctxData["forced_reason"].(string)
		if reason == "" {
			reason = "当前弃牌为强制步骤，不能取消"
		}
		return fmt.Errorf(reason)
	}
	if _, hasUserCtx := ctxData["user_ctx"]; hasUserCtx {
		return e.SkipResponse()
	}

	e.Log(fmt.Sprintf("[System] %s 取消了技能 [%s] 的弃牌发动", playerID, skillID))
	return nil
}

func buildExtractChoicePromptOptions(raw interface{}) []model.PromptOption {
	options := make([]model.PromptOption, 0)
	optsIfaces, ok := raw.([]interface{})
	if !ok {
		return options
	}
	for i, item := range optsIfaces {
		om, _ := item.(map[string]interface{})
		if om == nil {
			continue
		}
		label := "红宝石"
		if typ, _ := om["type"].(string); typ == "crystal" {
			label = "蓝水晶"
		}
		options = append(options, model.PromptOption{
			ID:    strconv.Itoa(i),
			Label: label,
		})
	}
	return options
}

func (e *GameEngine) HandleExtractChoiceSelections(playerID string, selections []int) error {
	if e.State.PendingInterrupt == nil {
		return fmt.Errorf("没有待处理的中断")
	}
	data, ok := e.State.PendingInterrupt.Context.(map[string]interface{})
	if !ok {
		return fmt.Errorf("中断上下文格式错误")
	}
	player := e.State.Players[playerID]
	if player == nil {
		return fmt.Errorf("玩家不存在")
	}

	optsRaw, _ := data["extract_options"]
	optsIfaces, ok := optsRaw.([]interface{})
	if !ok || len(selections) == 0 {
		return fmt.Errorf("请选择要提炼的星石")
	}
	minSel := runtimeutil.ToIntContextValue(data["extract_min"])
	maxSel := runtimeutil.ToIntContextValue(data["extract_max"])
	if minSel < 1 {
		minSel = 1
	}
	if maxSel < 1 {
		maxSel = 2
	}
	if len(selections) < minSel || len(selections) > maxSel {
		return fmt.Errorf("请选择 %d-%d 个星石提炼", minSel, maxSel)
	}

	extractedGems := 0
	extractedCrystals := 0
	seen := make(map[int]bool, len(selections))
	for _, sel := range selections {
		if sel < 0 || sel >= len(optsIfaces) || seen[sel] {
			return fmt.Errorf("无效的提炼选择")
		}
		seen[sel] = true
		om, _ := optsIfaces[sel].(map[string]interface{})
		if om == nil {
			return fmt.Errorf("提炼选项格式错误")
		}
		switch typ, _ := om["type"].(string); typ {
		case "gem":
			extractedGems++
		case "crystal":
			extractedCrystals++
		}
	}

	// 星石接收者：默认为提炼者本人；冒险者天堂等会交给队友。
	recipient := player
	if rid, _ := data["extract_recipient_id"].(string); rid != "" {
		recipient = e.State.Players[rid]
		if recipient == nil {
			return fmt.Errorf("星石接收者不存在")
		}
	}
	energyCap := e.getPlayerEnergyCap(recipient)
	if extractedGems+extractedCrystals > playerrole.PlayerEnergyRoom(recipient, energyCap) {
		return fmt.Errorf("能量空间不足，无法提炼")
	}

	if player.Camp == model.RedCamp {
		if extractedGems > e.State.RedGems || extractedCrystals > e.State.RedCrystals {
			return fmt.Errorf("战绩区星石不足")
		}
		e.State.RedGems -= extractedGems
		e.State.RedCrystals -= extractedCrystals
	} else {
		if extractedGems > e.State.BlueGems || extractedCrystals > e.State.BlueCrystals {
			return fmt.Errorf("战绩区星石不足")
		}
		e.State.BlueGems -= extractedGems
		e.State.BlueCrystals -= extractedCrystals
	}

	gainedGems := playerrole.AddPlayerGemCapped(recipient, extractedGems, energyCap)
	gainedCrystals := playerrole.AddPlayerCrystalCapped(recipient, extractedCrystals, energyCap)
	if recipient.ID != player.ID {
		e.Log(fmt.Sprintf("[Action] %s 提炼：从战绩区提炼 %d 宝石 %d 水晶交给 %s（%s 当前能量: %d）",
			player.Name, gainedGems, gainedCrystals, recipient.Name, recipient.Name, recipient.Gem+recipient.Crystal))
	} else {
		e.Log(fmt.Sprintf("[Action] %s 提炼：从战绩区获得 %d 宝石 %d 水晶（当前能量: %d）",
			player.Name, gainedGems, gainedCrystals, player.Gem+player.Crystal))
	}

	// 提炼者额外移除能量（冒险者天堂："然后移除你的1能量"；没有能量时不移除）。
	// 优先移除水晶，再移除宝石。
	for cost := runtimeutil.ToIntContextValue(data["extract_extractor_energy_cost"]); cost > 0; cost-- {
		if player.Crystal > 0 {
			player.Crystal--
			e.Log(fmt.Sprintf("[Action] %s 移除1水晶（剩余能量: %d）", player.Name, player.Gem+player.Crystal))
		} else if player.Gem > 0 {
			player.Gem--
			e.Log(fmt.Sprintf("[Action] %s 移除1宝石（剩余能量: %d）", player.Name, player.Gem+player.Crystal))
		} else {
			break
		}
	}

	return nil
}

func (e *GameEngine) cancelExtractChoice(playerID string) error {
	e.PopInterrupt()
	if p := e.State.Players[playerID]; p != nil {
		// 提炼取消属于"行动未提交"，需要回滚预写入的行动收尾标记。
		p.TurnState.LastActionType = ""
		p.TurnState.LastActionCard = nil
		p.TurnState.HasActed = false
	}
	if e.State.PendingInterrupt == nil {
		e.enterActionExecutionStage()
	}
	if p := e.State.Players[playerID]; p != nil {
		e.Log("[System] " + p.Name + " 取消了提炼操作")
	} else {
		e.Log("[System] " + playerID + " 取消了提炼操作")
	}
	return nil
}
