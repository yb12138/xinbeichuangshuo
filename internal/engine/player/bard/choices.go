// gameflow: 吟游诗人角色选择流。

package bard

import (
	"fmt"

	"starcup-engine/internal/engine/core/runtimeutil"
	"starcup-engine/internal/engine/hook/promptfmt"
	engineplayer "starcup-engine/internal/engine/player"
	"starcup-engine/internal/model"
)

type choiceHandler struct{}

const (
	descentFlowID      = "bd_descent"
	descentStepConfirm = "confirm"
	descentStepCards   = "cards"
	descentStepTarget  = "target"

	dissonanceFlowID      = "bd_dissonance"
	dissonanceStepX       = "x"
	dissonanceStepMode    = "mode"
	dissonanceStepTarget  = "target"
	dissonanceStepDiscard = "discard"

	// 希望赋格曲：先摸牌 → 选分支 → 选目标（转移分支再弃 1 张牌）。总步数取上限，放置分支只走前三步。
	hopeFlowID      = "bd_hope"
	hopeStepDraw    = "draw"
	hopeStepMode    = "mode"
	hopeStepTarget  = "target"
	hopeStepDiscard = "discard"

	rousingFlowID      = "bd_rousing"
	rousingStepMode    = "mode"
	rousingStepTargets = "targets"
	rousingStepDiscard = "discard"
)

var (
	descentFlowRuntime = model.MustNewPromptFlowRuntime(descentFlowID, []model.PromptFlowStepSpec{
		{ID: descentStepConfirm, ChoiceType: "bd_descent_confirm", CancelPolicy: model.CancelPolicyAbort},
		{ID: descentStepCards, ChoiceType: "bd_descent_cards", CancelPolicy: model.CancelPolicyBack},
		{ID: descentStepTarget, ChoiceType: "bd_descent_target", CancelPolicy: model.CancelPolicyAbort},
	})
	dissonanceFlowRuntime = model.MustNewPromptFlowRuntime(dissonanceFlowID, []model.PromptFlowStepSpec{
		{ID: dissonanceStepX, ChoiceType: "bd_dissonance_x", CancelPolicy: model.CancelPolicyAbort},
		{ID: dissonanceStepMode, ChoiceType: "bd_dissonance_mode", CancelPolicy: model.CancelPolicyBack},
		{ID: dissonanceStepTarget, ChoiceType: "bd_dissonance_target", CancelPolicy: model.CancelPolicyBack},
		// 弃牌步骤已进入强制结算（灵感已扣、分支已定），被弃牌者不能取消逃过弃牌。
		{ID: dissonanceStepDiscard, ChoiceType: "bd_dissonance_discard_step", CancelPolicy: model.CancelPolicyDeny},
	})
	hopeFlowRuntime = model.MustNewPromptFlowRuntime(hopeFlowID, []model.PromptFlowStepSpec{
		{ID: hopeStepDraw, ChoiceType: "bd_hope_draw_confirm", CancelPolicy: model.CancelPolicyDeny},
		{ID: hopeStepMode, ChoiceType: "bd_hope_mode", CancelPolicy: model.CancelPolicyDeny},
		{ID: hopeStepTarget, ChoiceType: "bd_hope_place_target", CancelPolicy: model.CancelPolicyDeny},
		{ID: hopeStepDiscard, ChoiceType: "bd_hope_transfer_discard", CancelPolicy: model.CancelPolicyDeny},
	})
	rousingFlowRuntime = model.MustNewPromptFlowRuntime(rousingFlowID, []model.PromptFlowStepSpec{
		{ID: rousingStepMode, ChoiceType: "bd_rousing_mode", CancelPolicy: model.CancelPolicyDecline},
		{ID: rousingStepTargets, ChoiceType: "bd_rousing_targets", CancelPolicy: model.CancelPolicyAbort},
		{ID: rousingStepDiscard, ChoiceType: "bd_rousing_discard_cards", CancelPolicy: model.CancelPolicyAbort},
	})
)

func NewChoiceHandler() engineplayer.ChoiceHandler {
	return choiceHandler{}
}

func (choiceHandler) BuildPrompt(rt engineplayer.ChoiceRuntime, choiceType, playerID string, player *model.Player, data map[string]interface{}) *model.Prompt {
	switch choiceType {
	case "bd_descent_confirm":
		return &model.Prompt{Type: model.PromptConfirm, PlayerID: playerID, ChoiceType: "bd_descent_confirm", Message: "【沉沦协奏曲】是否发动该技能？", Options: []model.PromptOption{{ID: "0", Label: "是"}, {ID: "1", Label: "否"}}, Min: 1, Max: 1, Presentation: &model.PromptPresentation{Kind: model.PresentationBranchSelect, Layout: "overlay"}}
	case "bd_descent_cards":
		// 直接展示所有同系牌候选，无需重复确认步骤
		remaining := engineplayer.ParseIntSliceContextValue(data["remaining_indices"])
		flow, err := model.RequirePromptFlow(data, descentFlowID, "沉沦协奏曲")
		if err != nil {
			return nil
		}
		selected := len(flow.Selection(descentStepCards).OptionIndexes)
		options := make([]model.PromptOption, 0, len(remaining))
		for _, idx := range remaining {
			if idx < 0 || idx >= len(player.Hand) {
				continue
			}
			card := player.Hand[idx]
			options = append(options, model.PromptOption{ID: fmt.Sprintf("%d", idx), Label: fmt.Sprintf("%d: %s", idx+1, promptfmt.FormatCardInfo(card)), CardID: card.ID})
		}
		remainingPick := 2 - selected
		if remainingPick < 1 {
			remainingPick = 1
		}
		if len(options) > 0 && remainingPick > len(options) {
			remainingPick = len(options)
		}
		return &model.Prompt{Type: model.PromptChooseCards, PlayerID: playerID, ChoiceType: "bd_descent_cards", Message: fmt.Sprintf("【沉沦协奏曲】请选择要弃置的%d张同系牌：", remainingPick), Options: options, Min: remainingPick, Max: remainingPick, Presentation: &model.PromptPresentation{Kind: model.PresentationCardPicker, CardSource: "hand"}}
	case "bd_dissonance_x":
		maxX := runtimeutil.ToIntContextValue(data["max_x"])
		if maxX < 2 {
			maxX = 2
		}
		options := make([]model.PromptOption, 0, maxX-1)
		for x := 2; x <= maxX; x++ {
			options = append(options, model.PromptOption{ID: fmt.Sprintf("%d", x), Label: fmt.Sprintf("X=%d", x)})
		}
		return &model.Prompt{Type: model.PromptConfirm, PlayerID: playerID, Message: "【不谐和弦】请选择X值：", Options: options, Min: 1, Max: 1, Presentation: &model.PromptPresentation{Kind: model.PresentationNumeric, NumericBase: 0}}
	case "bd_dissonance_mode":
		flow, err := model.RequirePromptFlow(data, dissonanceFlowID, "不谐和弦")
		if err != nil {
			return nil
		}
		xValue := flow.Selection(dissonanceStepX).Count
		return &model.Prompt{Type: model.PromptConfirm, PlayerID: playerID, Message: fmt.Sprintf("【不谐和弦】请选择分支（X=%d）：", xValue), Options: []model.PromptOption{{ID: "0", Label: fmt.Sprintf("你与目标各摸%d张牌", xValue-1)}, {ID: "1", Label: fmt.Sprintf("你与目标各弃%d张牌", xValue-1)}}, Min: 1, Max: 1, Presentation: &model.PromptPresentation{Kind: model.PresentationBranchSelect, Layout: "overlay"}}
	case "bd_dissonance_discard_step":
		currentActorID, _ := data["current_actor_id"].(string)
		actor := rt.GetPlayers()[currentActorID]
		if actor == nil {
			return nil
		}
		flow, err := model.RequirePromptFlow(data, dissonanceFlowID, "不谐和弦")
		if err != nil {
			return nil
		}
		discardSelection := flow.Selection(dissonanceStepDiscard)
		need := discardSelection.Count
		selected := len(discardSelection.OptionIndexes)
		options := make([]model.PromptOption, 0, len(actor.Hand))
		for idx, c := range actor.Hand {
			options = append(options, model.PromptOption{ID: fmt.Sprintf("%d", idx), Label: fmt.Sprintf("%d: %s", idx+1, promptfmt.FormatCardInfo(c)), CardID: c.ID})
		}
		remainingPick := need - selected
		if remainingPick < 1 {
			remainingPick = 1
		}
		if len(options) > 0 && remainingPick > len(options) {
			remainingPick = len(options)
		}
		return &model.Prompt{Type: model.PromptChooseCards, PlayerID: actor.ID, Message: fmt.Sprintf("【不谐和弦】请选择要弃置的%d张手牌：", remainingPick), Options: options, Min: remainingPick, Max: remainingPick, Presentation: &model.PromptPresentation{Kind: model.PresentationCardPicker, CardSource: "hand"}}
	case "bd_rousing_mode":
		opts := []model.PromptOption{
			{ID: "0", Label: "对2名对手各造成1点法术伤害"},
			{ID: "1", Label: "弃2张牌"},
			{ID: "2", Label: "跳过"},
		}
		return &model.Prompt{Type: model.PromptConfirm, PlayerID: playerID, Message: "【激昂狂想曲】请选择效果：", Options: opts, Min: 1, Max: 1, Presentation: &model.PromptPresentation{Kind: model.PresentationBranchSelect, Layout: "overlay"}}
	case "bd_rousing_targets":
		targetIDs := runtimeutil.ParseStringSliceContextValue(data["target_ids"])
		flow, err := model.RequirePromptFlow(data, rousingFlowID, "激昂狂想曲")
		if err != nil {
			return nil
		}
		selectedIDs := runtimeutil.DedupeIDs(flow.Selection(rousingStepTargets).TargetIDs)
		selectedSet := runtimeutil.IDsToSet(selectedIDs)
		options := make([]model.PromptOption, 0, len(targetIDs))
		for _, targetID := range targetIDs {
			if selectedSet[targetID] {
				continue
			}
			if target := rt.GetPlayers()[targetID]; target != nil {
				options = append(options, model.PromptOption{ID: targetID, Label: target.Name, TargetID: targetID})
			}
		}
		return &model.Prompt{Type: model.PromptConfirm, PlayerID: playerID, Message: fmt.Sprintf("【激昂狂想曲】请选择第 %d/2 名目标：", len(selectedIDs)+1), Options: options, Min: 1, Max: 1, Presentation: &model.PromptPresentation{Kind: model.PresentationTargetPicker, TargetFilter: "custom"}}
	case "bd_rousing_discard_cards":
		flow, err := model.RequirePromptFlow(data, rousingFlowID, "激昂狂想曲")
		if err != nil {
			return nil
		}
		selected := len(flow.Selection(rousingStepDiscard).OptionIndexes)
		remaining := engineplayer.ParseIntSliceContextValue(data["remaining_indices"])
		options := make([]model.PromptOption, 0, len(remaining))
		for _, idx := range remaining {
			if idx < 0 || idx >= len(player.Hand) {
				continue
			}
			card := player.Hand[idx]
			options = append(options, model.PromptOption{ID: fmt.Sprintf("%d", idx), Label: fmt.Sprintf("%d: %s", idx+1, promptfmt.FormatCardInfo(card)), CardID: card.ID})
		}
		remainingPick := 2 - selected
		if remainingPick < 1 {
			remainingPick = 1
		}
		if len(options) > 0 && remainingPick > len(options) {
			remainingPick = len(options)
		}
		return &model.Prompt{Type: model.PromptChooseCards, PlayerID: playerID, Message: fmt.Sprintf("【激昂狂想曲】请选择要弃置的%d张手牌：", remainingPick), Options: options, Min: remainingPick, Max: remainingPick, Presentation: &model.PromptPresentation{Kind: model.PresentationCardPicker, CardSource: "hand"}}
	case "bd_victory_confirm":
		return &model.Prompt{
			Type:     model.PromptConfirm,
			PlayerID: playerID,
			Message:  "【胜利交响诗】请选择效果：",
			Options: []model.PromptOption{
				victoryExtractOption(rt, victoryHolderFromData(rt, player, data)),
				{ID: "1", Label: "我方战绩区+1宝石，你+1治疗"},
				{ID: "2", Label: "取消"},
			},
			Min:          1,
			Max:          1,
			Presentation: &model.PromptPresentation{Kind: model.PresentationBranchSelect, Layout: "overlay"},
		}
	case "bd_victory_mode":
		return &model.Prompt{Type: model.PromptConfirm, PlayerID: playerID, Message: "【胜利交响诗】请选择效果：", Options: []model.PromptOption{victoryExtractOption(rt, victoryHolderFromData(rt, player, data)), {ID: "1", Label: "我方战绩区+1宝石，你+1治疗"}}, Min: 1, Max: 1, Presentation: &model.PromptPresentation{Kind: model.PresentationBranchSelect, Layout: "overlay"}}
	case "bd_victory_extract_stone":
		options := make([]model.PromptOption, 0, 2)
		if player != nil {
			camp := string(player.Camp)
			if rt.GetCampGems(camp) > 0 {
				options = append(options, model.PromptOption{ID: "0", Label: "提炼1个宝石"})
			}
			if rt.GetCampCrystals(camp) > 0 {
				options = append(options, model.PromptOption{ID: "1", Label: "提炼1个水晶"})
			}
		}
		return &model.Prompt{Type: model.PromptConfirm, PlayerID: playerID, Message: "【胜利交响诗】请选择要提炼的星石：", Options: options, Min: 1, Max: 1, Presentation: &model.PromptPresentation{Kind: model.PresentationBranchSelect, Layout: "overlay"}}
	case "bd_hope_draw_confirm":
		// 发动后的第一步只是"要不要先摸 1 张"，选项直接写动作，避免看起来像又问一次是否发动
		drawHint := ""
		if player != nil {
			drawHint = fmt.Sprintf("手牌 %d → %d", len(player.Hand), len(player.Hand)+1)
		}
		return &model.Prompt{Type: model.PromptConfirm, PlayerID: playerID, Message: "【希望赋格曲】发动后可先摸1张牌，然后选择放置或转移永恒乐章：", Options: []model.PromptOption{{ID: "0", Label: "摸1张牌", Hint: drawHint}, {ID: "1", Label: "不摸牌"}}, Min: 1, Max: 1, Presentation: &model.PromptPresentation{Kind: model.PresentationBranchSelect, Layout: "overlay"}}
	case "bd_hope_mode":
		opts := []model.PromptOption{{ID: "0", Label: "将永恒乐章放置于目标队友面前"}}
		if EternalHolderID(rt, player) != "" {
			opts = append(opts,
				model.PromptOption{ID: "1", Label: "转移永恒乐章，弃1张牌并+1治疗"},
				model.PromptOption{ID: "2", Label: "转移永恒乐章，弃1张牌并+1灵感"},
			)
		}
		return &model.Prompt{Type: model.PromptConfirm, PlayerID: playerID, Message: "【希望赋格曲】请选择分支：", Options: opts, Min: 1, Max: 1, Presentation: &model.PromptPresentation{Kind: model.PresentationBranchSelect, Layout: "overlay"}}
	case "bd_hope_transfer_discard":
		options := make([]model.PromptOption, 0, len(player.Hand))
		for idx, c := range player.Hand {
			options = append(options, model.PromptOption{ID: fmt.Sprintf("%d", idx), Label: fmt.Sprintf("%d: %s", idx+1, promptfmt.FormatCardInfo(c)), CardID: c.ID})
		}
		return &model.Prompt{Type: model.PromptConfirm, PlayerID: playerID, Message: "【希望赋格曲】请选择弃置1张手牌：", Options: options, Min: 1, Max: 1, Presentation: &model.PromptPresentation{Kind: model.PresentationCardPicker, CardSource: "hand"}}
	case "bd_descent_target":
		return engineplayer.BuildTargetChoicePrompt(rt, choiceType, playerID, "【沉沦协奏曲】请选择1点法术伤害目标：", data, false)
	case "bd_dissonance_target":
		return engineplayer.BuildTargetChoicePrompt(rt, choiceType, playerID, "【不谐和弦】请选择目标角色：", data, false)
	case "bd_hope_place_target":
		return engineplayer.BuildTargetChoicePrompt(rt, choiceType, playerID, "【希望赋格曲】请选择放置永恒乐章的目标队友：", data, false)
	case "bd_hope_transfer_target":
		return engineplayer.BuildTargetChoicePrompt(rt, choiceType, playerID, "【希望赋格曲】请选择转移永恒乐章的目标队友：", data, false)
	default:
		return nil
	}
}

func (choiceHandler) HandleChoice(rt engineplayer.ChoiceRuntime, _ string, selectionIndex int, ctxData map[string]interface{}) (bool, error) {
	choiceType, _ := ctxData["choice_type"].(string)
	switch choiceType {
	case "bd_descent_confirm":
		return true, handleDescentConfirm(rt, ctxData, selectionIndex)
	case "bd_descent_cards":
		return true, handleDescentCards(rt, ctxData, selectionIndex)
	case "bd_descent_target":
		return true, handleDescentTarget(rt, ctxData, selectionIndex)
	case "bd_dissonance_x":
		return true, handleDissonanceX(rt, ctxData, selectionIndex)
	case "bd_dissonance_mode":
		return true, handleDissonanceMode(rt, ctxData, selectionIndex)
	case "bd_dissonance_target":
		return true, handleDissonanceTarget(rt, ctxData, selectionIndex)
	case "bd_dissonance_discard_step":
		return true, handleDissonanceDiscardStep(rt, ctxData, selectionIndex)
	case "bd_rousing_mode":
		return true, handleRousingMode(rt, ctxData, selectionIndex)
	case "bd_rousing_targets":
		return true, handleRousingTargets(rt, ctxData, selectionIndex)
	case "bd_rousing_discard_cards":
		return true, handleRousingDiscardCards(rt, ctxData, selectionIndex)
	case "bd_victory_confirm":
		return true, handleVictoryConfirm(rt, ctxData, selectionIndex)
	case "bd_victory_mode":
		return true, handleVictoryMode(rt, ctxData, selectionIndex)
	case "bd_victory_extract_stone":
		return true, handleVictoryExtractStone(rt, ctxData, selectionIndex)
	case "bd_hope_draw_confirm":
		return true, handleHopeDrawConfirm(rt, ctxData, selectionIndex)
	case "bd_hope_mode":
		return true, handleHopeMode(rt, ctxData, selectionIndex)
	case "bd_hope_place_target":
		return true, handleHopePlaceTarget(rt, ctxData, selectionIndex)
	case "bd_hope_transfer_target":
		return true, handleHopeTransferTarget(rt, ctxData, selectionIndex)
	case "bd_hope_transfer_discard":
		return true, handleHopeTransferDiscard(rt, ctxData, selectionIndex)
	default:
		return false, nil
	}
}

func (choiceHandler) HandleCancel(rt engineplayer.ChoiceRuntime, _ string, ctxData map[string]interface{}) (bool, error) {
	choiceType, _ := ctxData["choice_type"].(string)
	switch choiceType {
	case "bd_victory_confirm":
		return true, cancelVictorySymphony(rt, ctxData)
	case "bd_dissonance_mode":
		// 退回选 X 之前先撤销选 X 时的结算，避免再次确认时重复扣灵感。
		// 返回 false 交给通用 prompt flow 处理退回上一步。
		return false, rollbackDissonanceX(rt, ctxData)
	}
	return false, nil
}

// rollbackDissonanceX 撤销不谐和弦选 X 时已执行的扣灵感和脱离永恒囚徒形态。
func rollbackDissonanceX(rt engineplayer.ChoiceRuntime, ctxData map[string]interface{}) error {
	userID, _ := ctxData["user_id"].(string)
	user := rt.GetPlayers()[userID]
	if user == nil {
		return fmt.Errorf("玩家不存在")
	}
	flow, err := model.RequirePromptFlow(ctxData, dissonanceFlowID, "不谐和弦")
	if err != nil {
		return err
	}
	xValue := flow.Selection(dissonanceStepX).Count
	if xValue > 0 {
		addBardInspiration(user, xValue)
	}
	if left, _ := ctxData["dissonance_left_prisoner"].(bool); left {
		EnterEternalPrisonerForm(user)
	}
	delete(ctxData, "dissonance_left_prisoner")
	flow.PutSelection(dissonanceStepX, model.PromptFlowSelection{})
	rt.Log(fmt.Sprintf("%s 退回 [不谐和弦] 选择X：返还%d点灵感", user.Name, xValue))
	return nil
}

// ---- 沉沦协奏曲 ----

func descentCandidateIndices(user *model.Player) []int {
	if user == nil {
		return nil
	}
	elemCounts := getSameElementCounts(user)
	candidateIndices := make([]int, 0)
	for _, ele := range engineplayer.ElementOrderForPrompt() {
		if elemCounts[ele] < 2 {
			continue
		}
		candidateIndices = append(candidateIndices, engineplayer.GetCardIndicesByElement(user, ele)...)
	}
	return candidateIndices
}

func handleDescentConfirm(rt engineplayer.ChoiceRuntime, ctxData map[string]interface{}, selectionIndex int) error {
	userID, _ := ctxData["user_id"].(string)
	user := rt.GetPlayers()[userID]
	if user == nil {
		return fmt.Errorf("玩家不存在")
	}
	if selectionIndex < 0 || selectionIndex > 1 {
		return fmt.Errorf("无效的选项索引: %d", selectionIndex)
	}
	flow, err := model.RequirePromptFlow(ctxData, descentFlowID, "沉沦协奏曲")
	if err != nil {
		return err
	}
	flow.PutSelection(descentStepConfirm, model.PromptFlowSelection{
		OptionIndexes: []int{selectionIndex},
	})
	if selectionIndex == 1 {
		rt.Log(fmt.Sprintf("%s 选择不发动 [沉沦协奏曲]", user.Name))
		rt.PopInterrupt()
		if rt.GetPendingInterrupt() == nil && len(rt.GetPendingDamageQueue()) > 0 {
			rt.EnterDamageResolution(nil)
		}
		return nil
	}

	remaining := engineplayer.ParseIntSliceContextValue(ctxData["remaining_indices"])
	if len(remaining) == 0 {
		remaining = descentCandidateIndices(user)
		ctxData["remaining_indices"] = remaining
	}
	if len(remaining) == 0 {
		return fmt.Errorf("沉沦协奏曲没有可弃置的同系牌")
	}

	flow.PutSelection(descentStepCards, model.PromptFlowSelection{Count: 2})
	return engineplayer.AdvancePromptFlowRuntimeChoice(rt, ctxData, descentFlowRuntime, flow, descentStepCards)
}

func handleDescentCards(rt engineplayer.ChoiceRuntime, ctxData map[string]interface{}, selectionIndex int) error {
	userID, _ := ctxData["user_id"].(string)
	user := rt.GetPlayers()[userID]
	if user == nil {
		return fmt.Errorf("玩家不存在")
	}
	remaining := engineplayer.ParseIntSliceContextValue(ctxData["remaining_indices"])
	flow, err := model.RequirePromptFlow(ctxData, descentFlowID, "沉沦协奏曲")
	if err != nil {
		return err
	}
	selected := append([]int{}, flow.Selection(descentStepCards).OptionIndexes...)
	cardIdx, ok := runtimeutil.ResolveSelectionToCandidate(selectionIndex, remaining)
	if !ok || cardIdx < 0 || cardIdx >= len(user.Hand) {
		return fmt.Errorf("无效的选项索引: %d", selectionIndex)
	}
	selected = append(selected, cardIdx)
	// 选完第 1 张后，候选只保留与第 1 张同系的牌（手牌下标在弃牌前不变）。
	firstElement := user.Hand[selected[0]].Element
	nextRemaining := make([]int, 0, len(remaining))
	for _, idx := range remaining {
		if idx == cardIdx || idx < 0 || idx >= len(user.Hand) {
			continue
		}
		if user.Hand[idx].Element != firstElement {
			continue
		}
		nextRemaining = append(nextRemaining, idx)
	}
	if len(selected) < 2 {
		flow.PutSelection(descentStepCards, model.PromptFlowSelection{
			OptionIndexes: selected,
			Count:         2,
		})
		ctxData["remaining_indices"] = nextRemaining
		engineplayer.NotifyChoiceContext(rt, ctxData)
		return nil
	}
	// 验证所选2张牌是否同系
	if len(selected) >= 2 && user.Hand[selected[0]].Element != user.Hand[selected[1]].Element {
		return fmt.Errorf("沉沦协奏曲需弃置同系牌")
	}
	flow.PutSelection(descentStepCards, model.PromptFlowSelection{
		OptionIndexes: selected,
		Count:         2,
	})
	removed, err := engineplayer.RemoveCardsByIndicesFromHand(user, append([]int{}, selected...))
	if err != nil {
		return err
	}
	rt.NotifyCardRevealed(user.ID, removed, "discard")
	rt.AppendToDiscard(removed)
	user.TurnState.UsedSkillCounts["bd_descent"] = 1
	now := addBardInspiration(user, 1)
	chosenEle := string(removed[0].Element)
	rt.Log(fmt.Sprintf("%s 发动 [沉沦协奏曲]：弃2张%s系牌，灵感+1（当前%d）", user.Name, chosenEle, now))

	hasMagic := false
	for _, card := range removed {
		if card.Type == model.CardTypeMagic {
			hasMagic = true
			break
		}
	}
	if hasMagic {
		// 含法术牌：等追加伤害目标选定后再发 skill_activated（带目标）。
		ctxData["target_ids"] = campEnemyIDs(rt, user)
		return engineplayer.AdvancePromptFlowRuntimeChoice(rt, ctxData, descentFlowRuntime, flow, descentStepTarget)
	}
	engineplayer.NotifySkillActivated(rt, user, user.ID, "bd_descent_concerto")
	rt.PopInterrupt()
	if rt.GetPendingInterrupt() == nil && len(rt.GetPendingDamageQueue()) > 0 {
		rt.EnterDamageResolution(nil)
	}
	return nil
}

func handleDescentTarget(rt engineplayer.ChoiceRuntime, ctxData map[string]interface{}, selectionIndex int) error {
	userID, _ := ctxData["user_id"].(string)
	user := rt.GetPlayers()[userID]
	if user == nil {
		return fmt.Errorf("玩家不存在")
	}
	targetIDs := runtimeutil.ParseStringSliceContextValue(ctxData["target_ids"])
	if selectionIndex < 0 || selectionIndex >= len(targetIDs) {
		return fmt.Errorf("无效的选项索引: %d", selectionIndex)
	}
	targetID := targetIDs[selectionIndex]
	target := rt.GetPlayers()[targetID]
	if target == nil {
		return fmt.Errorf("目标不存在")
	}
	flow, err := model.RequirePromptFlow(ctxData, descentFlowID, "沉沦协奏曲")
	if err != nil {
		return err
	}
	flow.PutSelection(descentStepTarget, model.PromptFlowSelection{
		OptionIndexes: []int{selectionIndex},
		TargetIDs:     []string{targetID},
	})
	rt.AddPendingDamage(model.PendingDamage{SourceID: user.ID, TargetID: target.ID, Damage: 1, DamageType: model.MagicAttack})
	rt.Log(fmt.Sprintf("%s 的 [沉沦协奏曲] 追加效果：对 %s 造成1点法术伤害", user.Name, target.Name))
	engineplayer.NotifySkillActivated(rt, user, user.ID, "bd_descent_concerto", target.ID)
	rt.PopInterrupt()
	if rt.GetPendingInterrupt() == nil {
		rt.EnterDamageResolution(nil)
	}
	return nil
}

// ---- 不谐和弦 ----

func handleDissonanceX(rt engineplayer.ChoiceRuntime, ctxData map[string]interface{}, selectionIndex int) error {
	userID, _ := ctxData["user_id"].(string)
	user := rt.GetPlayers()[userID]
	if user == nil {
		return fmt.Errorf("玩家不存在")
	}
	maxX := runtimeutil.ToIntContextValue(ctxData["max_x"])
	xValue := selectionIndex + 2
	if xValue < 2 || xValue > maxX {
		return fmt.Errorf("无效的X值")
	}
	if bardInspiration(user) < xValue {
		return fmt.Errorf("灵感不足")
	}
	flow, err := model.RequirePromptFlow(ctxData, dissonanceFlowID, "不谐和弦")
	if err != nil {
		return err
	}
	flow.PutSelection(dissonanceStepX, model.PromptFlowSelection{
		OptionIndexes: []int{selectionIndex},
		Count:         xValue,
	})
	addBardInspiration(user, -xValue)
	ctxData["dissonance_left_prisoner"] = false
	if InEternalPrisonerForm(user) {
		LeaveEternalPrisonerForm(user)
		ctxData["dissonance_left_prisoner"] = true
		rt.Log(fmt.Sprintf("%s 发动 [不谐和弦]：脱离永恒囚徒形态", user.Name))
	}
	return engineplayer.AdvancePromptFlowRuntimeChoice(rt, ctxData, dissonanceFlowRuntime, flow, dissonanceStepMode)
}

func handleDissonanceMode(rt engineplayer.ChoiceRuntime, ctxData map[string]interface{}, selectionIndex int) error {
	userID, _ := ctxData["user_id"].(string)
	user := rt.GetPlayers()[userID]
	if user == nil {
		return fmt.Errorf("玩家不存在")
	}
	if selectionIndex != 0 && selectionIndex != 1 {
		return fmt.Errorf("无效的选项索引: %d", selectionIndex)
	}
	flow, err := model.RequirePromptFlow(ctxData, dissonanceFlowID, "不谐和弦")
	if err != nil {
		return err
	}
	flow.PutSelection(dissonanceStepMode, model.PromptFlowSelection{
		OptionIndexes: []int{selectionIndex},
		Count:         selectionIndex,
	})
	ctxData["target_ids"] = append([]string{}, rt.GetPlayerOrder()...)
	return engineplayer.AdvancePromptFlowRuntimeChoice(rt, ctxData, dissonanceFlowRuntime, flow, dissonanceStepTarget)
}

func handleDissonanceTarget(rt engineplayer.ChoiceRuntime, ctxData map[string]interface{}, selectionIndex int) error {
	userID, _ := ctxData["user_id"].(string)
	user := rt.GetPlayers()[userID]
	if user == nil {
		return fmt.Errorf("玩家不存在")
	}
	targetIDs := runtimeutil.ParseStringSliceContextValue(ctxData["target_ids"])
	if selectionIndex < 0 || selectionIndex >= len(targetIDs) {
		return fmt.Errorf("无效的选项索引: %d", selectionIndex)
	}
	targetID := targetIDs[selectionIndex]
	target := rt.GetPlayers()[targetID]
	if target == nil {
		return fmt.Errorf("目标不存在")
	}
	flow, err := model.RequirePromptFlow(ctxData, dissonanceFlowID, "不谐和弦")
	if err != nil {
		return err
	}
	xValue := flow.Selection(dissonanceStepX).Count
	mode := flow.Selection(dissonanceStepMode).Count
	n := xValue - 1
	if n < 0 {
		n = 0
	}
	flow.PutSelection(dissonanceStepTarget, model.PromptFlowSelection{
		OptionIndexes: []int{selectionIndex},
		TargetIDs:     []string{targetID},
	})
	rt.ConfirmSkillTargets(user.ID, "bd_dissonance_chord", []string{targetID}, false)
	if mode == 0 {
		if n > 0 {
			rt.DrawCards(user.ID, n)
			rt.DrawCards(target.ID, n)
		}
		rt.Log(fmt.Sprintf("%s 发动 [不谐和弦]：与 %s 各摸%d张牌", user.Name, target.Name, n))
		rt.PopInterrupt()
		if rt.GetPendingInterrupt() == nil {
			rt.RoutePendingDamageOr(model.TurnStageExtraAction, func() {
				rt.EnterExtraActionStage()
			})
		}
		return nil
	}
	// mode == 1: 弃牌分支
	actors := []string{user.ID, target.ID}
	startCursor := 0
	for startCursor < len(actors) {
		actor := rt.GetPlayers()[actors[startCursor]]
		if actor != nil && len(actor.Hand) > 0 && n > 0 {
			break
		}
		startCursor++
	}
	if n <= 0 || startCursor >= len(actors) {
		rt.Log(fmt.Sprintf("%s 发动 [不谐和弦]：弃牌分支无可执行弃牌", user.Name))
		rt.PopInterrupt()
		if rt.GetPendingInterrupt() == nil {
			rt.EnterExtraActionStage()
		}
		return nil
	}
	currentActor := rt.GetPlayers()[actors[startCursor]]
	ctxData["actor_ids"] = actors
	ctxData["cursor"] = startCursor
	ctxData["current_actor_id"] = currentActor.ID
	flow.PutSelection(dissonanceStepDiscard, model.PromptFlowSelection{Count: n})
	ctxData["remaining_indices"] = engineplayer.AllHandIndices(currentActor)
	// 弃牌由弃牌者本人选择：中断要交给他，否则提示仍发给吟游诗人，目标收不到而卡住
	if intr := rt.GetPendingInterrupt(); intr != nil {
		intr.PlayerID = currentActor.ID
	}
	return engineplayer.AdvancePromptFlowRuntimeChoice(rt, ctxData, dissonanceFlowRuntime, flow, dissonanceStepDiscard)
}

func handleDissonanceDiscardStep(rt engineplayer.ChoiceRuntime, ctxData map[string]interface{}, selectionIndex int) error {
	userID, _ := ctxData["user_id"].(string)
	user := rt.GetPlayers()[userID]
	if user == nil {
		return fmt.Errorf("玩家不存在")
	}
	actorIDs := runtimeutil.ParseStringSliceContextValue(ctxData["actor_ids"])
	cursor := runtimeutil.ToIntContextValue(ctxData["cursor"])
	if cursor < 0 || cursor >= len(actorIDs) {
		return fmt.Errorf("弃牌游标无效")
	}
	currentActorID, _ := ctxData["current_actor_id"].(string)
	if currentActorID == "" {
		currentActorID = actorIDs[cursor]
	}
	actor := rt.GetPlayers()[currentActorID]
	if actor == nil {
		return fmt.Errorf("弃牌角色不存在")
	}
	flow, err := model.RequirePromptFlow(ctxData, dissonanceFlowID, "不谐和弦")
	if err != nil {
		return err
	}
	discardSelection := flow.Selection(dissonanceStepDiscard)
	needCount := discardSelection.Count
	remaining := engineplayer.ParseIntSliceContextValue(ctxData["remaining_indices"])
	selected := append([]int{}, discardSelection.OptionIndexes...)
	cardIdx, ok := runtimeutil.ResolveSelectionToCandidate(selectionIndex, remaining)
	if !ok || cardIdx < 0 || cardIdx >= len(actor.Hand) {
		return fmt.Errorf("无效的选项索引: %d", selectionIndex)
	}
	selected = append(selected, cardIdx)
	nextRemaining := make([]int, 0, len(remaining))
	for _, idx := range remaining {
		if idx != cardIdx {
			nextRemaining = append(nextRemaining, idx)
		}
	}
	if len(selected) < needCount && len(nextRemaining) > 0 {
		flow.PutSelection(dissonanceStepDiscard, model.PromptFlowSelection{
			OptionIndexes: selected,
			Count:         needCount,
		})
		ctxData["remaining_indices"] = nextRemaining
		engineplayer.NotifyChoiceContext(rt, ctxData)
		return nil
	}
	removed, err := engineplayer.RemoveCardsByIndicesFromHand(actor, append([]int{}, selected...))
	if err != nil {
		return err
	}
	rt.NotifyCardRevealed(actor.ID, removed, "discard")
	rt.AppendToDiscard(removed)
	rt.Log(fmt.Sprintf("%s 的 [不谐和弦]：%s 弃置了%d张手牌", user.Name, actor.Name, len(removed)))

	nextCursor := cursor + 1
	for nextCursor < len(actorIDs) {
		nextActor := rt.GetPlayers()[actorIDs[nextCursor]]
		if nextActor == nil || len(nextActor.Hand) == 0 {
			nextCursor++
			continue
		}
		ctxData["cursor"] = nextCursor
		ctxData["current_actor_id"] = nextActor.ID
		flow.PutSelection(dissonanceStepDiscard, model.PromptFlowSelection{Count: needCount})
		ctxData["remaining_indices"] = engineplayer.AllHandIndices(nextActor)
		if intr := rt.GetPendingInterrupt(); intr != nil {
			intr.PlayerID = nextActor.ID
		}
		engineplayer.NotifyChoiceContext(rt, ctxData)
		return nil
	}
	rt.PopInterrupt()
	if rt.GetPendingInterrupt() == nil {
		rt.RoutePendingDamageOr(model.TurnStageExtraAction, func() {
			rt.EnterExtraActionStage()
		})
	}
	return nil
}

// ---- 激昂狂想曲 ----

func handleRousingMode(rt engineplayer.ChoiceRuntime, ctxData map[string]interface{}, selectionIndex int) error {
	holderID, _ := ctxData["user_id"].(string)
	holder := rt.GetPlayers()[holderID]
	if holder == nil {
		return fmt.Errorf("永恒乐章持有者不存在")
	}
	switch selectionIndex {
	case 0:
		bardID, _ := ctxData["bard_id"].(string)
		flow, err := model.RequirePromptFlow(ctxData, rousingFlowID, "激昂狂想曲")
		if err != nil {
			return err
		}
		flow.PutSelection(rousingStepMode, model.PromptFlowSelection{
			OptionIndexes: []int{selectionIndex},
			Count:         selectionIndex,
		})
		flow.PutSelection(rousingStepTargets, model.PromptFlowSelection{Count: 2})
		if err := rousingFlowRuntime.MoveTo(flow, rousingStepTargets); err != nil {
			return err
		}
		ctxData["choice_type"] = "bd_rousing_targets"
		intr := rt.GetPendingInterrupt()
		if intr != nil {
			intr.Context = ctxData
			// 目标选择由吟游诗人执行（伤害来源是吟游诗人）
			intr.PlayerID = bardID
		}
		rt.NotifyInterruptPrompt()
		return nil
	case 1:
		if len(holder.Hand) < 2 {
			return fmt.Errorf("手牌不足2张，无法执行弃2张牌分支")
		}
		flow, err := model.RequirePromptFlow(ctxData, rousingFlowID, "激昂狂想曲")
		if err != nil {
			return err
		}
		flow.PutSelection(rousingStepMode, model.PromptFlowSelection{
			OptionIndexes: []int{selectionIndex},
			Count:         selectionIndex,
		})
		flow.PutSelection(rousingStepDiscard, model.PromptFlowSelection{Count: 2})
		ctxData["remaining_indices"] = engineplayer.AllHandIndices(holder)
		return engineplayer.AdvancePromptFlowRuntimeChoice(rt, ctxData, rousingFlowRuntime, flow, rousingStepDiscard)
	case 2: // 跳过
		flow, err := model.RequirePromptFlow(ctxData, rousingFlowID, "激昂狂想曲")
		if err == nil {
			flow.PutSelection(rousingStepMode, model.PromptFlowSelection{
				OptionIndexes: []int{selectionIndex},
				Count:         selectionIndex,
			})
		}
		rt.Log(fmt.Sprintf("%s 选择跳过 [激昂狂想曲]", holder.Name))
		rt.PopInterrupt()
		if rt.GetPendingInterrupt() == nil {
			if !rt.RoutePendingDamageWithReturn(model.TurnStageActionStart) {
				rt.ApplyChoiceResumePoint(model.TurnStageActionStart)
			}
		}
		return nil
	default:
		return fmt.Errorf("无效的选项索引: %d", selectionIndex)
	}
}

func handleRousingTargets(rt engineplayer.ChoiceRuntime, ctxData map[string]interface{}, selectionIndex int) error {
	bardID, _ := ctxData["bard_id"].(string)
	bard := rt.GetPlayers()[bardID]
	holderID, _ := ctxData["user_id"].(string)
	holder := rt.GetPlayers()[holderID]
	if bard == nil || holder == nil {
		return fmt.Errorf("吟游诗人或持有者不存在")
	}
	targetIDs := runtimeutil.ParseStringSliceContextValue(ctxData["target_ids"])
	flow, err := model.RequirePromptFlow(ctxData, rousingFlowID, "激昂狂想曲")
	if err != nil {
		return err
	}
	selected := runtimeutil.DedupeIDs(flow.Selection(rousingStepTargets).TargetIDs)
	selectedSet := runtimeutil.IDsToSet(selected)
	remaining := make([]string, 0, len(targetIDs))
	for _, targetID := range targetIDs {
		if !selectedSet[targetID] {
			remaining = append(remaining, targetID)
		}
	}
	if selectionIndex < 0 || selectionIndex >= len(remaining) {
		return fmt.Errorf("无效的选项索引: %d", selectionIndex)
	}
	selected = append(selected, remaining[selectionIndex])
	if len(selected) < 2 {
		flow.PutSelection(rousingStepTargets, model.PromptFlowSelection{
			TargetIDs: selected,
			Count:     2,
		})
		engineplayer.NotifyChoiceContext(rt, ctxData)
		return nil
	}
	flow.PutSelection(rousingStepTargets, model.PromptFlowSelection{
		OptionIndexes: []int{selectionIndex},
		TargetIDs:     selected,
		Count:         2,
	})
	for _, targetID := range selected {
		rt.AddPendingDamage(model.PendingDamage{SourceID: bard.ID, TargetID: targetID, Damage: 1, DamageType: model.MagicAttack})
	}
	rt.Log(fmt.Sprintf("%s 发动 [激昂狂想曲]（%s 触发）：对2名目标各造成1点法术伤害", bard.Name, holder.Name))
	engineplayer.NotifySkillActivated(rt, bard, holder.ID, "bd_rousing_rhapsody", selected...)
	resolveBardForbiddenVerseAfterSong(rt, bard, "激昂狂想曲")
	rt.PopInterrupt()
	if rt.GetPendingInterrupt() == nil {
		if !rt.RoutePendingDamageWithReturn(model.TurnStageActionStart) {
			rt.ApplyChoiceResumePoint(model.TurnStageActionStart)
		}
	}
	return nil
}

func handleRousingDiscardCards(rt engineplayer.ChoiceRuntime, ctxData map[string]interface{}, selectionIndex int) error {
	bardID, _ := ctxData["bard_id"].(string)
	bard := rt.GetPlayers()[bardID]
	holderID, _ := ctxData["user_id"].(string)
	holder := rt.GetPlayers()[holderID]
	if bard == nil || holder == nil {
		return fmt.Errorf("吟游诗人或持有者不存在")
	}
	remaining := engineplayer.ParseIntSliceContextValue(ctxData["remaining_indices"])
	flow, err := model.RequirePromptFlow(ctxData, rousingFlowID, "激昂狂想曲")
	if err != nil {
		return err
	}
	discardSelection := flow.Selection(rousingStepDiscard)
	selected := append([]int{}, discardSelection.OptionIndexes...)
	cardIdx, ok := runtimeutil.ResolveSelectionToCandidate(selectionIndex, remaining)
	if !ok || cardIdx < 0 || cardIdx >= len(holder.Hand) {
		return fmt.Errorf("无效的选项索引: %d", selectionIndex)
	}
	selected = append(selected, cardIdx)
	nextRemaining := make([]int, 0, len(remaining))
	for _, idx := range remaining {
		if idx != cardIdx {
			nextRemaining = append(nextRemaining, idx)
		}
	}
	if len(selected) < 2 {
		flow.PutSelection(rousingStepDiscard, model.PromptFlowSelection{
			OptionIndexes: selected,
			Count:         2,
		})
		ctxData["remaining_indices"] = nextRemaining
		engineplayer.NotifyChoiceContext(rt, ctxData)
		return nil
	}
	flow.PutSelection(rousingStepDiscard, model.PromptFlowSelection{
		OptionIndexes: selected,
		Count:         2,
	})
	removed, err := engineplayer.RemoveCardsByIndicesFromHand(holder, append([]int{}, selected...))
	if err != nil {
		return err
	}
	rt.NotifyCardRevealed(holder.ID, removed, "discard")
	rt.AppendToDiscard(removed)
	rt.Log(fmt.Sprintf("%s 发动 [激昂狂想曲]（%s 触发）：选择弃2张牌", bard.Name, holder.Name))
	engineplayer.NotifySkillActivated(rt, bard, holder.ID, "bd_rousing_rhapsody", holder.ID)
	resolveBardForbiddenVerseAfterSong(rt, bard, "激昂狂想曲")
	rt.PopInterrupt()
	if rt.GetPendingInterrupt() == nil {
		if !rt.RoutePendingDamageWithReturn(model.TurnStageActionStart) {
			rt.ApplyChoiceResumePoint(model.TurnStageActionStart)
		}
	}
	return nil
}

// ---- 胜利交响诗 ----

// victoryExtractUnavailableReason 返回"提炼星石"分支当前不可用的原因；可用时返回空串。
// 提示构建与选择处理共用同一判定，保证置灰的选项与服务端拒绝一致。
func victoryExtractUnavailableReason(rt engineplayer.ChoiceRuntime, holder *model.Player) string {
	if holder == nil {
		return "永恒乐章持有者不存在"
	}
	camp := string(holder.Camp)
	if rt.GetCampGems(camp)+rt.GetCampCrystals(camp) <= 0 {
		return "我方战绩区没有可提炼的星石"
	}
	if engineplayer.PlayerEnergyRoom(holder, rt.GetPlayerEnergyCap(holder)) <= 0 {
		return "能量已达上限，无法提炼"
	}
	return ""
}

// victoryHolderFromData 取胜利交响诗的持有者（user_id），缺省回退为提示接收者。
func victoryHolderFromData(rt engineplayer.ChoiceRuntime, fallback *model.Player, data map[string]interface{}) *model.Player {
	if holderID, _ := data["user_id"].(string); holderID != "" {
		if holder := rt.GetPlayers()[holderID]; holder != nil {
			return holder
		}
	}
	return fallback
}

// victoryExtractOption 构建"提炼星石"选项：不满足条件时置灰并写明原因。
func victoryExtractOption(rt engineplayer.ChoiceRuntime, holder *model.Player) model.PromptOption {
	opt := model.PromptOption{ID: "0", Label: "将我方战绩区1个星石提炼为你的能量"}
	if reason := victoryExtractUnavailableReason(rt, holder); reason != "" {
		opt.Disabled = true
		opt.DisabledReason = reason
	}
	return opt
}

func handleVictoryConfirm(rt engineplayer.ChoiceRuntime, ctxData map[string]interface{}, selectionIndex int) error {
	bardID, _ := ctxData["bard_id"].(string)
	bard := rt.GetPlayers()[bardID]
	holderID, _ := ctxData["user_id"].(string)
	holder := rt.GetPlayers()[holderID]
	if bard == nil || holder == nil {
		return fmt.Errorf("吟游诗人或持有者不存在")
	}
	switch selectionIndex {
	case 0, 1: // 选择任一分支即视为发动
		return handleVictoryMode(rt, ctxData, selectionIndex)
	case 2: // 不发动
		return cancelVictorySymphony(rt, ctxData)
	default:
		return fmt.Errorf("无效的选项索引: %d", selectionIndex)
	}
}

func cancelVictorySymphony(rt engineplayer.ChoiceRuntime, ctxData map[string]interface{}) error {
	holderID, _ := ctxData["user_id"].(string)
	holder := rt.GetPlayers()[holderID]
	if holder == nil {
		return fmt.Errorf("永恒乐章持有者不存在")
	}
	rt.Log(fmt.Sprintf("%s 选择不发动 [胜利交响诗]", holder.Name))
	rt.PopInterrupt()
	if rt.GetPendingInterrupt() == nil {
		rt.RoutePendingDamageOr(model.TurnStageTurnEnd, func() {
			rt.EnterTurnEndStage()
		})
	}
	return nil
}

func handleVictoryMode(rt engineplayer.ChoiceRuntime, ctxData map[string]interface{}, selectionIndex int) error {
	bardID, _ := ctxData["bard_id"].(string)
	bard := rt.GetPlayers()[bardID]
	holderID, _ := ctxData["user_id"].(string)
	holder := rt.GetPlayers()[holderID]
	if bard == nil || holder == nil {
		return fmt.Errorf("吟游诗人或持有者不存在")
	}
	switch selectionIndex {
	case 0:
		if reason := victoryExtractUnavailableReason(rt, holder); reason != "" {
			return fmt.Errorf("%s", reason)
		}
		ctxData["choice_type"] = "bd_victory_extract_stone"
		intr := rt.GetPendingInterrupt()
		if intr != nil {
			intr.Context = ctxData
		}
		rt.NotifyInterruptPrompt()
		return nil
	case 1:
		camp := string(holder.Camp)
		addCampResource(rt, camp, "gem")
		rt.Heal(holder.ID, 1)
		rt.Log(fmt.Sprintf("%s 发动 [胜利交响诗]（%s 触发）：我方战绩区+1宝石，%s+1治疗", bard.Name, holder.Name, holder.Name))
		engineplayer.NotifySkillActivated(rt, bard, holder.ID, "bd_victory_symphony", holder.ID)
	default:
		return fmt.Errorf("无效的选项索引: %d", selectionIndex)
	}
	resolveBardForbiddenVerseAfterSong(rt, bard, "胜利交响诗")
	rt.PopInterrupt()
	if rt.GetPendingInterrupt() == nil {
		rt.RoutePendingDamageOr(model.TurnStageTurnEnd, func() {
			rt.EnterTurnEndStage()
		})
	}
	return nil
}

func handleVictoryExtractStone(rt engineplayer.ChoiceRuntime, ctxData map[string]interface{}, selectionIndex int) error {
	bardID, _ := ctxData["bard_id"].(string)
	bard := rt.GetPlayers()[bardID]
	holderID, _ := ctxData["user_id"].(string)
	holder := rt.GetPlayers()[holderID]
	if bard == nil || holder == nil {
		return fmt.Errorf("吟游诗人或持有者不存在")
	}
	camp := string(holder.Camp)
	available := make([]string, 0, 2)
	if rt.GetCampGems(camp) > 0 {
		available = append(available, "gem")
	}
	if rt.GetCampCrystals(camp) > 0 {
		available = append(available, "crystal")
	}
	if selectionIndex < 0 || selectionIndex >= len(available) {
		return fmt.Errorf("无效的选项索引: %d", selectionIndex)
	}
	maxEnergy := rt.GetPlayerEnergyCap(holder)
	if engineplayer.PlayerEnergyRoom(holder, maxEnergy) <= 0 {
		return fmt.Errorf("能量已达上限，无法提炼")
	}
	addGem, addCrystal := 0, 0
	switch available[selectionIndex] {
	case "gem":
		rt.ModifyGem(camp, -1)
		addGem = 1
	case "crystal":
		rt.ModifyCrystal(camp, -1)
		addCrystal = 1
	default:
		return fmt.Errorf("无效的星石类型")
	}
	if addGem > 0 {
		addGem = engineplayer.AddPlayerGemCapped(holder, addGem, maxEnergy)
	}
	if addCrystal > 0 {
		addCrystal = engineplayer.AddPlayerCrystalCapped(holder, addCrystal, maxEnergy)
	}
	rt.Log(fmt.Sprintf("%s 发动 [胜利交响诗]（%s 触发）：提炼1个星石为个人能量（+%d宝石 +%d水晶）", bard.Name, holder.Name, addGem, addCrystal))
	engineplayer.NotifySkillActivated(rt, bard, holder.ID, "bd_victory_symphony", holder.ID)
	resolveBardForbiddenVerseAfterSong(rt, bard, "胜利交响诗")
	rt.PopInterrupt()
	if rt.GetPendingInterrupt() == nil {
		rt.RoutePendingDamageOr(model.TurnStageTurnEnd, func() {
			rt.EnterTurnEndStage()
		})
	}
	return nil
}

// ---- 希望赋格曲 ----

func handleHopeDrawConfirm(rt engineplayer.ChoiceRuntime, ctxData map[string]interface{}, selectionIndex int) error {
	userID, _ := ctxData["user_id"].(string)
	user := rt.GetPlayers()[userID]
	if user == nil {
		return fmt.Errorf("吟游诗人不存在")
	}
	if selectionIndex == 0 {
		rt.DrawCards(user.ID, 1)
	} else if selectionIndex != 1 {
		return fmt.Errorf("无效的选项索引: %d", selectionIndex)
	}
	advanceHopeFlow(ctxData, hopeStepMode)
	ctxData["choice_type"] = "bd_hope_mode"
	intr := rt.GetPendingInterrupt()
	if intr != nil {
		intr.Context = ctxData
	}
	rt.NotifyInterruptPrompt()
	return nil
}

// advanceHopeFlow 推进希望赋格曲的步骤进度（只用于"第几步"显示）。
// 旧存档 / 测试里直接构造的中断没有流状态，此时静默跳过。
func advanceHopeFlow(ctxData map[string]interface{}, stepID string) {
	if flow := model.PromptFlowFromContext(ctxData); flow != nil && flow.FlowID == hopeFlowID {
		_ = hopeFlowRuntime.MoveTo(flow, stepID)
	}
}

func handleHopeMode(rt engineplayer.ChoiceRuntime, ctxData map[string]interface{}, selectionIndex int) error {
	userID, _ := ctxData["user_id"].(string)
	user := rt.GetPlayers()[userID]
	if user == nil {
		return fmt.Errorf("吟游诗人不存在")
	}
	switch selectionIndex {
	case 0:
		targetIDs := bardAlliesExcluding(rt, user.Camp, user.ID)
		if len(targetIDs) == 0 {
			return fmt.Errorf("无可选队友目标")
		}
		advanceHopeFlow(ctxData, hopeStepTarget)
		ctxData["choice_type"] = "bd_hope_place_target"
		ctxData["target_ids"] = targetIDs
		intr := rt.GetPendingInterrupt()
		if intr != nil {
			intr.Context = ctxData
		}
		rt.NotifyInterruptPrompt()
		return nil
	case 1, 2:
		holderID := EternalHolderID(rt, user)
		if holderID == "" {
			return fmt.Errorf("当前没有永恒乐章可转移")
		}
		if len(user.Hand) == 0 {
			return fmt.Errorf("手牌不足，无法执行转移分支")
		}
		targetIDs := make([]string, 0)
		for _, targetID := range bardAlliesExcluding(rt, user.Camp, user.ID) {
			if targetID == holderID {
				continue
			}
			targetIDs = append(targetIDs, targetID)
		}
		if len(targetIDs) == 0 {
			return fmt.Errorf("没有可转移的目标角色")
		}
		ctxData["mode"] = selectionIndex
		advanceHopeFlow(ctxData, hopeStepTarget)
		ctxData["choice_type"] = "bd_hope_transfer_target"
		ctxData["target_ids"] = targetIDs
		intr := rt.GetPendingInterrupt()
		if intr != nil {
			intr.Context = ctxData
		}
		rt.NotifyInterruptPrompt()
		return nil
	default:
		return fmt.Errorf("无效的选项索引: %d", selectionIndex)
	}
}

func handleHopePlaceTarget(rt engineplayer.ChoiceRuntime, ctxData map[string]interface{}, selectionIndex int) error {
	userID, _ := ctxData["user_id"].(string)
	user := rt.GetPlayers()[userID]
	if user == nil {
		return fmt.Errorf("吟游诗人不存在")
	}
	targetIDs := runtimeutil.ParseStringSliceContextValue(ctxData["target_ids"])
	if selectionIndex < 0 || selectionIndex >= len(targetIDs) {
		return fmt.Errorf("无效的选项索引: %d", selectionIndex)
	}
	target := rt.GetPlayers()[targetIDs[selectionIndex]]
	if target == nil {
		return fmt.Errorf("目标不存在")
	}
	if err := PlaceEternalMovement(rt, user, target); err != nil {
		return err
	}
	rt.Log(fmt.Sprintf("%s 发动 [希望赋格曲]：将永恒乐章放置于 %s 面前", user.Name, target.Name))
	rt.PopInterrupt()
	if rt.GetPendingInterrupt() == nil {
		rt.ApplyChoiceResumePoint(model.TurnStageActionStart)
	}
	return nil
}

func handleHopeTransferTarget(rt engineplayer.ChoiceRuntime, ctxData map[string]interface{}, selectionIndex int) error {
	userID, _ := ctxData["user_id"].(string)
	user := rt.GetPlayers()[userID]
	if user == nil {
		return fmt.Errorf("吟游诗人不存在")
	}
	targetIDs := runtimeutil.ParseStringSliceContextValue(ctxData["target_ids"])
	if selectionIndex < 0 || selectionIndex >= len(targetIDs) {
		return fmt.Errorf("无效的选项索引: %d", selectionIndex)
	}
	target := rt.GetPlayers()[targetIDs[selectionIndex]]
	if target == nil {
		return fmt.Errorf("目标不存在")
	}
	if err := transferBardEternalMovement(rt, user, target); err != nil {
		return err
	}
	advanceHopeFlow(ctxData, hopeStepDiscard)
	ctxData["choice_type"] = "bd_hope_transfer_discard"
	intr := rt.GetPendingInterrupt()
	if intr != nil {
		intr.Context = ctxData
	}
	rt.NotifyInterruptPrompt()
	return nil
}

func handleHopeTransferDiscard(rt engineplayer.ChoiceRuntime, ctxData map[string]interface{}, selectionIndex int) error {
	userID, _ := ctxData["user_id"].(string)
	user := rt.GetPlayers()[userID]
	if user == nil {
		return fmt.Errorf("吟游诗人不存在")
	}
	if selectionIndex < 0 || selectionIndex >= len(user.Hand) {
		return fmt.Errorf("无效的选项索引: %d", selectionIndex)
	}
	card := user.Hand[selectionIndex]
	user.Hand = append(user.Hand[:selectionIndex], user.Hand[selectionIndex+1:]...)
	rt.NotifyCardRevealed(user.ID, []model.Card{card}, "discard")
	rt.AppendToDiscard([]model.Card{card})
	mode := runtimeutil.ToIntContextValue(ctxData["mode"])
	switch mode {
	case 1:
		rt.Heal(user.ID, 1)
		rt.Log(fmt.Sprintf("%s 的 [希望赋格曲] 转移分支：+1治疗", user.Name))
	case 2:
		now := addBardInspiration(user, 1)
		rt.Log(fmt.Sprintf("%s 的 [希望赋格曲] 转移分支：灵感+1（当前%d）", user.Name, now))
	default:
		return fmt.Errorf("希望赋格曲转移分支模式无效")
	}
	rt.PopInterrupt()
	if rt.GetPendingInterrupt() == nil {
		rt.ApplyChoiceResumePoint(model.TurnStageActionStart)
	}
	return nil
}

// ---- Helper functions ----

const bardInspirationCap = 3

func getSameElementCounts(player *model.Player) map[model.Element]int {
	out := map[model.Element]int{}
	if player == nil {
		return out
	}
	for _, c := range player.Hand {
		if c.Element == "" {
			continue
		}
		out[c.Element]++
	}
	return out
}

// Token helpers

func addTokenValueBounded(player *model.Player, key string, delta int, cap int) int {
	if player == nil {
		return 0
	}
	if player.Tokens == nil {
		player.Tokens = map[string]int{}
	}
	current := player.Tokens[key]
	newVal := current + delta
	if newVal < 0 {
		newVal = 0
	}
	if cap > 0 && newVal > cap {
		newVal = cap
	}
	player.Tokens[key] = newVal
	return newVal
}

func bardInspiration(player *model.Player) int {
	return engineplayer.TokenValue(player, "bd_inspiration", bardInspirationCap)
}

func addBardInspiration(player *model.Player, delta int) int {
	return addTokenValueBounded(player, "bd_inspiration", delta, bardInspirationCap)
}

// Camp helpers

func campEnemyIDs(rt engineplayer.ChoiceRuntime, user *model.Player) []string {
	if user == nil {
		return nil
	}
	var ids []string
	for _, pid := range rt.GetPlayerOrder() {
		p := rt.GetPlayers()[pid]
		if p == nil || p.Camp == user.Camp {
			continue
		}
		ids = append(ids, p.ID)
	}
	return ids
}

func bardAlliesExcluding(rt engineplayer.ChoiceRuntime, camp model.Camp, excludeID string) []string {
	var ids []string
	for _, pid := range rt.GetPlayerOrder() {
		p := rt.GetPlayers()[pid]
		if p == nil || p.Camp != camp || p.ID == excludeID {
			continue
		}
		ids = append(ids, p.ID)
	}
	return ids
}

// Bard eternal movement helpers

func transferBardEternalMovement(rt engineplayer.ChoiceRuntime, bard *model.Player, target *model.Player) error {
	if bard == nil || target == nil {
		return fmt.Errorf("转移永恒乐章时角色不存在")
	}
	if target.Camp != bard.Camp {
		return fmt.Errorf("永恒乐章只能转移给我方角色")
	}
	holder, _ := rt.FindEffectCard(bard, model.EffectBardEternalMovement)
	if holder == nil {
		return fmt.Errorf("当前没有永恒乐章可转移")
	}
	if holder.ID == target.ID {
		return fmt.Errorf("永恒乐章已在该角色面前")
	}
	// Detach from current holder and attach to new target.
	// We need to find the existing card first.
	_, existingCard := rt.FindEffectCard(bard, model.EffectBardEternalMovement)
	if existingCard == nil {
		return fmt.Errorf("当前没有永恒乐章可转移")
	}
	card := existingCard.Card
	// Remove from current holder by removing the field card.
	holder.RemoveFieldCard(existingCard)
	// Attach to new target.
	return rt.AttachEffectCard(bard, target, model.EffectBardEternalMovement, card)
}

// resolveBardForbiddenVerseAfterSong implements the forbidden verse after-song logic.
func resolveBardForbiddenVerseAfterSong(rt engineplayer.ChoiceRuntime, bard *model.Player, songName string) {
	if bard == nil {
		return
	}
	rt.WithSkillCause("bd_forbidden_verse", bard.ID, func() {
		applyBardForbiddenVerse(rt, bard, songName)
	})
}

func applyBardForbiddenVerse(rt engineplayer.ChoiceRuntime, bard *model.Player, songName string) {
	engineplayer.EnsurePlayerTokensMap(bard)
	engineplayer.NotifySkillActivated(rt, bard, bard.ID, "bd_forbidden_verse", bard.ID)
	if bardInspiration(bard) < bardInspirationCap {
		now := addBardInspiration(bard, 1)
		removed := RemoveEternalMovement(rt, bard)
		if removed {
			rt.Log(fmt.Sprintf("%s 的 [禁忌诗篇] 生效：灵感+1（当前%d），并移除永恒乐章", bard.Name, now))
		} else {
			rt.Log(fmt.Sprintf("%s 的 [禁忌诗篇] 生效：灵感+1（当前%d）", bard.Name, now))
		}
		return
	}

	if !InEternalPrisonerForm(bard) {
		EnterEternalPrisonerForm(bard)
		rt.Log(fmt.Sprintf("%s 的 [禁忌诗篇] 生效：转为永恒囚徒形态", bard.Name))
	}
	rt.AddPendingDamage(model.PendingDamage{
		SourceID:   bard.ID,
		TargetID:   bard.ID,
		Damage:     3,
		DamageType: model.MagicAttack,
	})
	rt.Log(fmt.Sprintf("%s 的 [禁忌诗篇] 生效：灵感已满，对自己造成3点法术伤害（来源：%s）", bard.Name, songName))
}

// addCampResource adds a camp resource (gem or crystal) respecting the max total of 5.
func addCampResource(rt engineplayer.ChoiceRuntime, camp string, resourceType string) bool {
	const maxTotalResources = 5
	currentTotal := rt.GetCampGems(camp) + rt.GetCampCrystals(camp)
	if currentTotal >= maxTotalResources {
		return false
	}
	switch resourceType {
	case "gem":
		rt.ModifyGem(camp, 1)
	default:
		rt.ModifyCrystal(camp, 1)
	}
	return true
}

var _ engineplayer.CancelChoiceHandler = choiceHandler{}
