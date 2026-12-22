package bot

import (
	"reflect"
	"testing"

	"starcup-engine/internal/model"
)

func safeSelect(indexes ...int) model.PlayerAction {
	return model.PlayerAction{PlayerID: "p1", Type: model.CmdSelect, Selections: indexes}
}

func TestSafeActions_MostConservativeAnswerFirst(t *testing.T) {
	cancel := model.PlayerAction{PlayerID: "p1", Type: model.CmdCancel}
	options := []model.PromptOption{{ID: "fire", Disabled: true}, {ID: "water"}, {ID: "earth"}}
	for name, tc := range map[string]struct {
		prompt model.Prompt
		want   []model.PlayerAction
	}{
		"attack response": {
			prompt: model.Prompt{Options: []model.PromptOption{{ID: "take"}, {ID: "defend"}}},
			want:   []model.PlayerAction{{PlayerID: "p1", Type: model.CmdRespond, ExtraArgs: []string{"take"}}, safeSelect(0), safeSelect(1), {PlayerID: "p1", Type: model.CmdSelect}},
		},
		"optional effect is declined": {
			prompt: model.Prompt{Min: 1, Max: 1, Options: options, Presentation: &model.PromptPresentation{CancelPolicy: model.CancelPolicyDecline}},
			want:   []model.PlayerAction{cancel, safeSelect(1), safeSelect(2)},
		},
		// 取消一个已经发动的技能会回到行动选择；先尝试走完它，免得在两个提示之间来回。
		"running skill is finished before it is aborted": {
			prompt: model.Prompt{Min: 1, Max: 1, Options: options, Presentation: &model.PromptPresentation{CancelPolicy: model.CancelPolicyAbort}},
			want:   []model.PlayerAction{safeSelect(1), safeSelect(2), cancel},
		},
		"decline can be an option": {
			prompt: model.Prompt{Min: 1, Max: 1, Options: []model.PromptOption{{ID: "tear"}, {ID: "skip"}}},
			want:   []model.PlayerAction{safeSelect(1), safeSelect(0), safeSelect(1)},
		},
		"cards are named by id, by position and by the number on the option": {
			prompt: model.Prompt{Min: 2, Max: 2, Options: []model.PromptOption{{ID: "4", CardID: "a"}, {ID: "7", CardID: "b"}}},
			want: []model.PlayerAction{
				{PlayerID: "p1", Type: model.CmdSelect, CardIDs: []string{"a", "b"}}, safeSelect(0, 1), safeSelect(4, 7),
			},
		},
	} {
		if got := SafeActions("p1", &tc.prompt, StateSnapshot{}, nil); !reflect.DeepEqual(got, tc.want) {
			t.Errorf("%s:\n got %+v\nwant %+v", name, got, tc.want)
		}
	}
}

func TestSafeActions_HubTriesEveryKindOfAction(t *testing.T) {
	state := StateSnapshot{Players: map[string]PlayerSnapshot{
		"p1": {ID: "p1", Camp: "Red", Hand: []model.Card{
			{ID: "slash", Type: model.CardTypeAttack},
			{ID: "poison", Name: "中毒", Type: model.CardTypeMagic},
			{ID: "light", Name: "圣光", Type: model.CardTypeMagic},
		}},
		"p2": {ID: "p2", Camp: "Blue"},
		"p3": {ID: "p3", Camp: "Red"},
	}}
	prompt := &model.Prompt{
		UIMode:         model.PromptUIModeActionHub,
		Options:        []model.PromptOption{{ID: "attack"}, {ID: "magic"}, {ID: "special"}},
		SpecialOptions: []model.PromptOption{{ID: "extract"}},
	}
	skills := []AvailableSkill{{ID: "duel", TargetType: int(model.TargetEnemy), MinTargets: 1, MaxTargets: 1}, {ID: "pray", TargetType: int(model.TargetNone)}}
	want := []model.PlayerAction{
		{Type: model.CmdCannotAct},
		{Type: model.CmdExtract},
		{Type: model.CmdAttack, CardID: "slash", TargetID: "p2"},
		{Type: model.CmdMagic, CardID: "poison", TargetID: "p2"},
		{Type: model.CmdMagic, CardID: "poison", TargetID: "p1"},
		{Type: model.CmdMagic, CardID: "poison", TargetID: "p3"},
		{Type: model.CmdSkill, SkillID: "duel", TargetID: "p2", TargetIDs: []string{"p2"}},
		{Type: model.CmdSkill, SkillID: "pray"},
	}
	for i := range want {
		want[i].PlayerID = "p1"
	}
	if got := SafeActions("p1", prompt, state, skills); !reflect.DeepEqual(got, want) {
		t.Fatalf("got %+v\nwant %+v", got, want)
	}
}

func TestSafeActions_CombinationsStayBounded(t *testing.T) {
	prompt := &model.Prompt{Min: 5, Max: 10}
	for i := 0; i < 20; i++ {
		prompt.Options = append(prompt.Options, model.PromptOption{ID: string(rune('a' + i))})
	}
	got := SafeActions("p1", prompt, StateSnapshot{}, nil)
	if len(got) != maxSafeCombinations {
		t.Fatalf("expected %d candidates, got %d", maxSafeCombinations, len(got))
	}
	if !reflect.DeepEqual(got[0].Selections, []int{0, 1, 2, 3, 4}) || !reflect.DeepEqual(got[1].Selections, []int{0, 1, 2, 3, 5}) {
		t.Fatalf("first options must come first: %v, %v", got[0].Selections, got[1].Selections)
	}
}
