package bot

import (
	"sort"
	"strconv"
	"strings"

	"starcup-engine/internal/model"
)

// 多选提示的组合数可能很大；保底只需要找到一个合法组合，不需要穷举。
const maxSafeCombinations = 400

// SafeActions 列出一个提示从最保守到最勉强的作答，供机器人的首选动作与常规兜底都被引擎拒绝时逐个尝试。
// 顺序：承受 → 不发动 → 最靠前的可选项 → 取消 / 返回上一步；
// 行动阶段则为：放弃行动 → 特殊行动 → 攻击 → 法术 → 技能。
func SafeActions(playerID string, prompt *model.Prompt, state StateSnapshot, skills []AvailableSkill) []model.PlayerAction {
	if prompt == nil {
		return nil
	}
	var actions []model.PlayerAction
	if hasPromptOption(prompt, "take") {
		actions = append(actions, model.PlayerAction{Type: model.CmdRespond, ExtraArgs: []string{"take"}})
	}
	if prompt.UIMode == model.PromptUIModeActionHub {
		actions = append(actions, safeHubActions(playerID, prompt, state, skills)...)
	} else {
		actions = append(actions, safeChoiceActions(prompt)...)
	}
	for i := range actions {
		actions[i].PlayerID = playerID
	}
	return actions
}

func safeChoiceActions(prompt *model.Prompt) []model.PlayerAction {
	policy := ""
	if prompt.Presentation != nil {
		policy = prompt.Presentation.CancelPolicy
	}
	cancel := model.PlayerAction{Type: model.CmdCancel}

	var actions []model.PlayerAction
	if policy == model.CancelPolicyDecline {
		actions = append(actions, cancel)
	}
	enabled := make([]int, 0, len(prompt.Options))
	for i, option := range prompt.Options {
		if option.Disabled {
			continue
		}
		enabled = append(enabled, i)
		if isDeclineOption(prompt, i) {
			actions = append(actions, model.PlayerAction{Type: model.CmdSelect, Selections: []int{i}})
		}
	}
	minPick := max(1, prompt.Min)
	for size := minPick; size <= min(max(minPick, prompt.Max), len(enabled)); size++ {
		for _, picked := range combinations(enabled, size, maxSafeCombinations-len(actions)) {
			actions = append(actions, selectOptions(prompt, picked)...)
		}
	}
	if prompt.Min <= 0 {
		actions = append(actions, model.PlayerAction{Type: model.CmdSelect})
	}
	if policy == model.CancelPolicyAbort || policy == model.CancelPolicyBack {
		actions = append(actions, cancel)
	}
	return actions
}

// selectOptions 给出同一组选项的各种提交形式：真人客户端对手牌类选项提交牌 ID、其余提交序号；
// 少数角色选择以选项 ID 上的数字作答。
func selectOptions(prompt *model.Prompt, picked []int) []model.PlayerAction {
	cardIDs := make([]string, 0, len(picked))
	numbers := make([]int, 0, len(picked))
	differs := false
	for _, i := range picked {
		option := prompt.Options[i]
		if option.CardID != "" {
			cardIDs = append(cardIDs, option.CardID)
		}
		if n, err := strconv.Atoi(option.ID); err == nil {
			numbers = append(numbers, n)
			differs = differs || n != i
		}
	}
	var actions []model.PlayerAction
	if len(cardIDs) == len(picked) {
		actions = append(actions, model.PlayerAction{Type: model.CmdSelect, CardIDs: cardIDs})
	}
	actions = append(actions, model.PlayerAction{Type: model.CmdSelect, Selections: picked})
	if len(numbers) == len(picked) && differs {
		actions = append(actions, model.PlayerAction{Type: model.CmdSelect, Selections: numbers})
	}
	return actions
}

func isDeclineOption(prompt *model.Prompt, index int) bool {
	if p := prompt.Presentation; p != nil && p.HasDecline && p.DeclineIndex == index {
		return true
	}
	switch strings.ToLower(strings.TrimSpace(prompt.Options[index].ID)) {
	case "skip", "decline", "cancel", "pass", "refuse", "no", "none", "-1":
		return true
	default:
		return false
	}
}

func safeHubActions(playerID string, prompt *model.Prompt, state StateSnapshot, skills []AvailableSkill) []model.PlayerAction {
	me := state.Players[playerID]
	var enemies, allies []string
	for _, id := range sortedPlayerIDs(state) {
		if state.Players[id].Camp == me.Camp {
			allies = append(allies, id)
		} else {
			enemies = append(enemies, id)
		}
	}
	everyone := append(append([]string{}, enemies...), allies...)

	actions := []model.PlayerAction{{Type: model.CmdCannotAct}}
	for _, special := range []struct {
		option string
		cmd    model.PlayerActionType
	}{{"buy", model.CmdBuy}, {"extract", model.CmdExtract}, {"synthesize", model.CmdSynthesize}} {
		if hasPromptOption(prompt, special.option) {
			actions = append(actions, model.PlayerAction{Type: special.cmd})
		}
	}
	playable := botPlayableCards(me)
	for _, card := range playable {
		if card.Type == model.CardTypeAttack {
			for _, target := range enemies {
				actions = append(actions, model.PlayerAction{Type: model.CmdAttack, CardID: card.ID, TargetID: target})
			}
		}
	}
	for _, card := range playable {
		if card.CanPlayAsActiveMagic() {
			for _, target := range everyone {
				actions = append(actions, model.PlayerAction{Type: model.CmdMagic, CardID: card.ID, TargetID: target})
			}
		}
	}
	for _, skill := range skills {
		for _, targets := range safeSkillTargets(skill, playerID, enemies, allies, everyone) {
			actions = append(actions, model.PlayerAction{
				Type: model.CmdSkill, SkillID: skill.ID, TargetIDs: targets, TargetID: firstOrEmpty(targets),
			})
		}
	}
	return actions
}

func safeSkillTargets(skill AvailableSkill, playerID string, enemies, allies, everyone []string) [][]string {
	var pool []string
	switch model.TargetType(skill.TargetType) {
	case model.TargetNone:
		return [][]string{nil}
	case model.TargetSelf:
		pool = []string{playerID}
	case model.TargetEnemy:
		pool = enemies
	case model.TargetAlly, model.TargetAllySelf:
		pool = allies
	default:
		pool = everyone
	}
	indexes := make([]int, len(pool))
	for i := range pool {
		indexes[i] = i
	}
	var sets [][]string
	if skill.MinTargets <= 0 {
		sets = append(sets, nil)
	}
	for size := max(1, skill.MinTargets); size <= min(max(1, skill.MinTargets, skill.MaxTargets), len(pool)); size++ {
		for _, picked := range combinations(indexes, size, maxSafeCombinations) {
			targets := make([]string, len(picked))
			for i, index := range picked {
				targets[i] = pool[index]
			}
			sets = append(sets, targets)
		}
	}
	return sets
}

func sortedPlayerIDs(state StateSnapshot) []string {
	ids := make([]string, 0, len(state.Players))
	for id := range state.Players {
		ids = append(ids, id)
	}
	sort.Strings(ids)
	return ids
}

// combinations 按字典序列出 items 中取 size 个的组合，最多 limit 组。
func combinations(items []int, size, limit int) [][]int {
	if size <= 0 || size > len(items) || limit <= 0 {
		return nil
	}
	var out [][]int
	picked := make([]int, 0, size)
	var walk func(from int)
	walk = func(from int) {
		if len(picked) == size {
			out = append(out, append([]int{}, picked...))
			return
		}
		for i := from; i <= len(items)-(size-len(picked)) && len(out) < limit; i++ {
			picked = append(picked, items[i])
			walk(i + 1)
			picked = picked[:len(picked)-1]
		}
	}
	walk(0)
	return out
}
