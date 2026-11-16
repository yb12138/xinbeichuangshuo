// gameflow: 赤剑圣灵角色选择流。

package crimson_sword_spirit

import (
	"fmt"

	"starcup-engine/internal/engine/core/runtimeutil"
	engineplayer "starcup-engine/internal/engine/player"
	"starcup-engine/internal/model"
)

type choiceHandler struct{}

func NewChoiceHandler() engineplayer.ChoiceHandler {
	return choiceHandler{}
}

func (choiceHandler) BuildPrompt(rt engineplayer.ChoiceRuntime, choiceType, playerID string, _ *model.Player, data map[string]interface{}) *model.Prompt {
	switch choiceType {
	case "css_blood_rose_remove_heal_target":
		return engineplayer.BuildTargetChoicePrompt(rt, choiceType, playerID, "【血染蔷薇】请选择移除治疗的目标：", data, false)
	case "css_blood_rose_gain_heal_target":
		prompt := engineplayer.BuildTargetChoicePrompt(rt, choiceType, playerID, "【血染蔷薇】请选择获得治疗的队友：", data, false)
		if prompt != nil {
			prompt.EffectHints = []string{"仅可选择队友（不含自己）"}
			prompt.Presentation = &model.PromptPresentation{Kind: model.PresentationTargetPicker, TargetFilter: "custom"}
		}
		return prompt
	case "css_blood_barrier_target":
		// 费用与减伤已在发动时生效，此提示不可取消。
		prompt := engineplayer.BuildTargetChoicePrompt(rt, choiceType, playerID, "【血气屏障】请选择一名对手，对其造成1点法术伤害：", data, false)
		if prompt != nil {
			prompt.EffectHints = []string{"仅可选择对手"}
		}
		return prompt
	case "css_dance_mode":
		canCrystal, _ := data["can_crystal"].(bool)
		canGem, _ := data["can_gem"].(bool)
		options := make([]model.PromptOption, 0, 2)
		if canCrystal {
			options = append(options, model.PromptOption{ID: fmt.Sprintf("%d", len(options)), Label: "消耗1蓝水晶（可用红宝石替代）：放置庭院并+2鲜血"})
		}
		if canGem {
			options = append(options, model.PromptOption{ID: fmt.Sprintf("%d", len(options)), Label: "消耗1红宝石：放置庭院并+2鲜血（上限4）且弃牌至4"})
		}
		return &model.Prompt{
			Type:         model.PromptConfirm,
			PlayerID:     playerID,
			Message:      "【散华轮舞】请选择发动分支：",
			Options:      options,
			Min:          1,
			Max:          1,
			Presentation: &model.PromptPresentation{Kind: model.PresentationBranchSelect, Layout: "overlay"},
		}
	default:
		return nil
	}
}

func (choiceHandler) HandleChoice(rt engineplayer.ChoiceRuntime, _ string, selectionIndex int, ctxData map[string]interface{}) (bool, error) {
	choiceType, _ := ctxData["choice_type"].(string)
	switch choiceType {
	case "css_blood_rose_remove_heal_target":
		return true, handleBloodRoseRemoveHealTargetChoice(rt, selectionIndex, ctxData)
	case "css_blood_rose_gain_heal_target":
		return true, handleBloodRoseGainHealTargetChoice(rt, selectionIndex, ctxData)
	case "css_blood_barrier_target":
		return true, handleBloodBarrierTargetChoice(rt, selectionIndex, ctxData)
	case "css_dance_mode":
		return true, handleCrimsonSwordSpiritDanceModeChoice(rt, selectionIndex, ctxData)
	default:
		return false, nil
	}
}

// handleBloodBarrierTargetChoice 结算血气屏障反伤：对选定对手造成1点法术伤害，随后恢复原伤害结算。
func handleBloodBarrierTargetChoice(rt engineplayer.ChoiceRuntime, selectionIndex int, ctxData map[string]interface{}) error {
	userID, _ := ctxData["user_id"].(string)
	user := rt.GetPlayers()[userID]
	if user == nil {
		return fmt.Errorf("玩家不存在")
	}
	targetIDs := runtimeutil.ParseStringSliceContextValue(ctxData["target_ids"])
	if selectionIndex < 0 || selectionIndex >= len(targetIDs) {
		return fmt.Errorf("无效的选项索引: %d", selectionIndex)
	}
	target := rt.GetPlayers()[targetIDs[selectionIndex]]
	if target == nil {
		return fmt.Errorf("目标不存在")
	}
	if target.Camp == user.Camp {
		return fmt.Errorf("血气屏障的反伤目标必须是对手")
	}

	rt.PopInterrupt()
	// 反伤追加到伤害队列尾部，排在当前正在结算的原伤害之后。
	rt.AddPendingDamage(model.PendingDamage{
		SourceID:   user.ID,
		TargetID:   target.ID,
		Damage:     1,
		DamageType: model.MagicAttack,
	})
	rt.Log(fmt.Sprintf("%s 的 [血气屏障] 对 %s 造成1点法术伤害", user.Name, target.Name))
	if rt.GetPendingInterrupt() == nil {
		if len(rt.GetPendingDamageQueue()) > 0 {
			rt.EnterDamageResolution(nil)
		} else if len(rt.GetActionQueue()) > 0 {
			rt.EnterResponseWindow()
		}
	}
	return nil
}

// handleBloodRoseRemoveHealTargetChoice 处理血染蔷薇第1步：选择移除治疗目标后切换到第2步
func handleBloodRoseRemoveHealTargetChoice(rt engineplayer.ChoiceRuntime, selectionIndex int, ctxData map[string]interface{}) error {
	userID, _ := ctxData["user_id"].(string)
	user := rt.GetPlayers()[userID]
	if user == nil {
		return fmt.Errorf("玩家不存在")
	}

	targetIDs := runtimeutil.ParseStringSliceContextValue(ctxData["target_ids"])
	if selectionIndex < 0 || selectionIndex >= len(targetIDs) {
		return fmt.Errorf("无效的选项索引: %d", selectionIndex)
	}
	removeHealTargetID := targetIDs[selectionIndex]
	removeHealTarget := rt.GetPlayers()[removeHealTargetID]
	if removeHealTarget == nil {
		return fmt.Errorf("目标不存在")
	}

	// 构建第2阶段的目标列表：文案为"任意1名队友"，队友不含自己。
	allyIDs := make([]string, 0, len(rt.GetPlayers()))
	for _, p := range rt.GetAllPlayers() {
		if p != nil && p.Camp == user.Camp && p.ID != user.ID {
			allyIDs = append(allyIDs, p.ID)
		}
	}
	if len(allyIDs) == 0 {
		// 没有队友：+1治疗部分无从结算，其余效果照常结算。
		ctxData["remove_heal_target_id"] = removeHealTargetID
		return resolveBloodRose(rt, ctxData, user, removeHealTarget, nil)
	}

	// 存储移除目标，切换到队友治疗选择阶段
	ctxData["remove_heal_target_id"] = removeHealTargetID
	ctxData["target_ids"] = allyIDs
	ctxData["choice_type"] = "css_blood_rose_gain_heal_target"

	intr := rt.GetPendingInterrupt()
	if intr != nil {
		intr.Context = ctxData
	}
	rt.NotifyInterruptPrompt()
	rt.Log(fmt.Sprintf("%s 的 [血染蔷薇] 选择 %s 为移除治疗目标，继续选择队友获得治疗", user.Name, removeHealTarget.Name))
	return nil
}

// handleBloodRoseGainHealTargetChoice 处理血染蔷薇第2步：选择队友获得治疗后结算效果
func handleBloodRoseGainHealTargetChoice(rt engineplayer.ChoiceRuntime, selectionIndex int, ctxData map[string]interface{}) error {
	userID, _ := ctxData["user_id"].(string)
	user := rt.GetPlayers()[userID]
	if user == nil {
		return fmt.Errorf("玩家不存在")
	}

	removeHealTargetID, _ := ctxData["remove_heal_target_id"].(string)
	removeHealTarget := rt.GetPlayers()[removeHealTargetID]
	if removeHealTarget == nil {
		return fmt.Errorf("移除治疗目标不存在")
	}

	targetIDs := runtimeutil.ParseStringSliceContextValue(ctxData["target_ids"])
	if selectionIndex < 0 || selectionIndex >= len(targetIDs) {
		return fmt.Errorf("无效的选项索引: %d", selectionIndex)
	}
	gainHealTargetID := targetIDs[selectionIndex]
	gainHealTarget := rt.GetPlayers()[gainHealTargetID]
	if gainHealTarget == nil {
		return fmt.Errorf("治疗目标不存在")
	}

	// 验证阵营约束：队友不含自己
	if gainHealTarget.Camp != user.Camp || gainHealTarget.ID == user.ID {
		return fmt.Errorf("血染蔷薇的治疗目标必须是队友（不含自己）")
	}
	return resolveBloodRose(rt, ctxData, user, removeHealTarget, gainHealTarget)
}

// resolveBloodRose 结算血染蔷薇；gainHealTarget 为 nil 表示没有可选队友，跳过 +1 治疗。
func resolveBloodRose(rt engineplayer.ChoiceRuntime, _ map[string]interface{}, user, removeHealTarget, gainHealTarget *model.Player) error {
	targets := []string{removeHealTarget.ID}
	if gainHealTarget != nil && gainHealTarget.ID != removeHealTarget.ID {
		targets = append(targets, gainHealTarget.ID)
	}
	hasRoseCourtyard := false
	for _, fc := range user.Field {
		if fc != nil && fc.Mode == model.FieldEffect && fc.Effect == model.EffectRoseCourtyard {
			hasRoseCourtyard = true
			break
		}
	}
	if hasRoseCourtyard {
		targets = nil
		for _, recipient := range rt.GetAllPlayers() {
			targets = append(targets, recipient.ID)
		}
	}
	rt.ConfirmSkillTargets(user.ID, "css_blood_rose", targets, hasRoseCourtyard || len(targets) > 1)
	// 消耗鲜血
	addBlood(user, -2)

	// 移除目标的治疗
	if removeHealTarget.Heal > 0 {
		loss := 2
		if removeHealTarget.Heal < loss {
			loss = removeHealTarget.Heal
		}
		removeHealTarget.Heal -= loss
	}

	// 阵营水晶转宝石
	if rt.GetCampCrystals(string(user.Camp)) > 0 {
		rt.ModifyCrystal(string(user.Camp), -1)
		rt.ModifyGem(string(user.Camp), 1)
	}

	// 队友获得治疗
	gainName := "（无队友）"
	if gainHealTarget != nil {
		rt.Heal(gainHealTarget.ID, 1)
		gainName = gainHealTarget.Name
	}

	// 血蔷薇庭院在场效果
	if hasRoseCourtyard {
		for _, p := range rt.GetAllPlayers() {
			rt.AddPendingDamage(model.PendingDamage{
				SourceID:   user.ID,
				TargetID:   p.ID,
				Damage:     1,
				DamageType: model.MagicAttack,
			})
		}
	}

	rt.Log(fmt.Sprintf("%s 发动 [血染蔷薇]：%s -2治疗，阵营1水晶转1宝石，%s +1治疗", user.Name, removeHealTarget.Name, gainName))
	rt.PopInterrupt()
	return nil
}

func handleCrimsonSwordSpiritDanceModeChoice(rt engineplayer.ChoiceRuntime, selectionIndex int, ctxData map[string]interface{}) error {
	userID, _ := ctxData["user_id"].(string)
	user := rt.GetPlayers()[userID]
	if user == nil {
		return fmt.Errorf("玩家不存在")
	}
	canCrystal, _ := ctxData["can_crystal"].(bool)
	canGem, _ := ctxData["can_gem"].(bool)
	modeList := make([]int, 0, 2)
	if canCrystal {
		modeList = append(modeList, 0)
	}
	if canGem {
		modeList = append(modeList, 1)
	}
	if selectionIndex < 0 || selectionIndex >= len(modeList) {
		return fmt.Errorf("无效的选项索引: %d", selectionIndex)
	}
	mode := modeList[selectionIndex]
	if user.Character == nil || user.Character.ID == "" {
		return fmt.Errorf("角色信息缺失")
	}

	if user.Tokens == nil {
		user.Tokens = map[string]int{}
	}
	if !user.HasExclusiveCard(user.Character.ID, "血蔷薇庭院") {
		return fmt.Errorf("未找到【血蔷薇庭院】专属技能卡")
	}
	// 先扣费，扣费成功后再放置庭院，避免扣费失败时庭院已上场。
	if mode == 0 {
		if !rt.ConsumeCrystalCost(user.ID, 1) {
			return fmt.Errorf("蓝水晶不足（红宝石可替代）")
		}
	} else {
		if user.Gem <= 0 {
			return fmt.Errorf("红宝石不足")
		}
		user.Gem--
	}

	courtyardCard, ok := user.ConsumeExclusiveCard(user.Character.ID, "血蔷薇庭院")
	if !ok {
		return fmt.Errorf("未找到【血蔷薇庭院】专属技能卡")
	}
	if err := rt.AttachEffectCard(user, user, model.EffectRoseCourtyard, courtyardCard); err != nil {
		user.RestoreExclusiveCard(courtyardCard)
		return err
	}

	user.Tokens["css_blood_cap"] = 3
	if mode == 0 {
		addBlood(user, 2)
	} else {
		// 本次 +2 无视鲜血上限，但最高为 4；鲜血上限本身仍为 3。
		addBloodWithCap(user, 2, 4)
		if len(user.Hand) > 4 {
			rt.PushInterrupt(&model.Interrupt{
				Type:     model.InterruptChoice,
				PlayerID: user.ID,
				Context: map[string]interface{}{
					"choice_type":     "system_discard_cards",
					"discard_down_to": 4,
					"stay_in_turn":    true,
					"prompt":          "【散华轮舞】请弃置手牌至4张：",
				},
			})
		}
	}

	rt.PopInterrupt()
	return nil
}

func addBlood(player *model.Player, delta int) int {
	if player == nil {
		return 0
	}
	if player.Tokens == nil {
		player.Tokens = map[string]int{}
	}
	return addBloodWithCap(player, delta, player.Tokens["css_blood_cap"])
}

// addBloodWithCap 按指定上限增减鲜血。增加时若当前值已超过 cap（如散华轮舞宝石分支留下的 4 点），
// 不会被截回 cap，只是不再增加。
func addBloodWithCap(player *model.Player, delta int, cap int) int {
	if player == nil {
		return 0
	}
	if player.Tokens == nil {
		player.Tokens = map[string]int{}
	}
	current := player.Tokens["css_blood"]
	newVal := current + delta
	if delta > 0 && cap > 0 && newVal > cap {
		newVal = cap
		if current > cap {
			newVal = current
		}
	}
	if newVal < 0 {
		newVal = 0
	}
	player.Tokens["css_blood"] = newVal
	return newVal
}
