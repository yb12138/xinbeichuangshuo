package viewmodel

import (
	"fmt"
	"strings"

	"starcup-engine/internal/model"
)

// PromptDTO 前端 Prompt 数据传输对象（wire DTO）
// 与 model.Prompt 解耦，仅保留前端渲染需要的字段
type PromptDTO struct {
	PromptID         string                    `json:"prompt_id,omitempty"`
	MatchID          string                    `json:"match_id,omitempty"`
	AfterEventID     int64                     `json:"after_event_id,omitempty"`
	ActionID         string                    `json:"action_id,omitempty"`
	CombatID         string                    `json:"combat_id,omitempty"`
	CauseID          string                    `json:"cause_id,omitempty"`
	ResponseContext  *model.ResponseContext    `json:"response_context,omitempty"`
	Type             string                    `json:"type"`
	PlayerID         string                    `json:"player_id"`
	Message          string                    `json:"message"`
	ChoiceType       string                    `json:"choice_type,omitempty"`
	SkillID          string                    `json:"skill_id,omitempty"`
	Options          []PromptOptionDTO         `json:"options"`
	SpecialOptions   []PromptOptionDTO         `json:"special_options,omitempty"`
	UIMode           string                    `json:"ui_mode,omitempty"`
	Presentation     *model.PromptPresentation `json:"presentation"`
	Interaction      *PromptInteractionDTO     `json:"interaction,omitempty"`
	EffectHints      []string                  `json:"effect_hints,omitempty"`
	Min              int                       `json:"min"`
	Max              int                       `json:"max"`
	AttackerID       string                    `json:"attacker_id,omitempty"`
	CounterTargetIDs []string                  `json:"counter_target_ids,omitempty"`
	AttackElement    string                    `json:"attack_element,omitempty"`
	AttackFaction    string                    `json:"attack_faction,omitempty"`
	DefendCardIDs    []string                  `json:"defend_card_ids,omitempty"`
	CounterCardIDs   []string                  `json:"counter_card_ids,omitempty"`
}

// PromptInteractionDTO 明确声明 Prompt 的前端交互与提交契约。
// 前端应优先使用此字段决定选择状态和 SubmitAction 形态，避免从展示类型猜测。
type PromptInteractionDTO struct {
	SelectionSource string `json:"selection_source"` // option/hand/field/target/none
	SelectionValue  string `json:"selection_value"`  // option_index/card_id/confirm/none
	ConfirmMode     string `json:"confirm_mode"`     // immediate/manual
	SubmitAction    string `json:"submit_action"`    // select/cancel/confirm/respond
}

// PromptOptionDTO 选项 DTO
type PromptOptionDTO struct {
	ID             string `json:"id"`
	Label          string `json:"label"`
	ButtonLabel    string `json:"button_label"`
	Hint           string `json:"hint,omitempty"`
	CardID         string `json:"card_id,omitempty"`
	TargetID       string `json:"target_id,omitempty"`
	FieldIndex     *int   `json:"field_index,omitempty"`
	Element        string `json:"element,omitempty"`
	Disabled       bool   `json:"disabled,omitempty"`
	DisabledReason string `json:"disabled_reason,omitempty"`
}

// ToPromptDTO 将 model.Prompt 转换为 PromptDTO
func ToPromptDTO(p *model.Prompt) *PromptDTO {
	if p == nil {
		return nil
	}
	presentation := presentationForPrompt(p)
	validateTargetPickerOptions(p, presentation)
	validateCardPickerOptions(p, presentation)
	dto := &PromptDTO{
		PromptID: p.PromptID, MatchID: p.MatchID, AfterEventID: p.AfterEventID, ActionID: p.ActionID, CombatID: p.CombatID, CauseID: p.CauseID, ResponseContext: p.ResponseContext,
		Type:             string(p.Type),
		PlayerID:         p.PlayerID,
		Message:          p.Message,
		ChoiceType:       p.ChoiceType,
		SkillID:          p.SkillID,
		UIMode:           p.UIMode,
		Presentation:     presentation,
		Interaction:      interactionForPrompt(p, presentation),
		EffectHints:      p.EffectHints,
		Min:              p.Min,
		Max:              p.Max,
		AttackerID:       p.AttackerID,
		CounterTargetIDs: p.CounterTargetIDs,
		DefendCardIDs:    append([]string(nil), p.DefendCardIDs...),
		CounterCardIDs:   append([]string(nil), p.CounterCardIDs...),
		AttackElement:    p.AttackElement,
		AttackFaction:    p.AttackFaction,
	}
	// 转换 Options
	for _, o := range p.Options {
		optionIndex := len(dto.Options)
		dto.Options = append(dto.Options, PromptOptionDTO{
			ID:             o.ID,
			Label:          o.Label,
			ButtonLabel:    promptOptionButtonLabel(p, presentation, o, optionIndex),
			Hint:           o.Hint,
			CardID:         o.CardID,
			TargetID:       o.TargetID,
			FieldIndex:     o.FieldIndex,
			Element:        o.Element,
			Disabled:       o.Disabled,
			DisabledReason: o.DisabledReason,
		})
	}
	// 转换 SpecialOptions
	for _, o := range p.SpecialOptions {
		optionIndex := len(dto.SpecialOptions)
		dto.SpecialOptions = append(dto.SpecialOptions, PromptOptionDTO{
			ID:             o.ID,
			Label:          o.Label,
			ButtonLabel:    promptOptionButtonLabel(p, presentation, o, optionIndex),
			Hint:           o.Hint,
			CardID:         o.CardID,
			TargetID:       o.TargetID,
			FieldIndex:     o.FieldIndex,
			Element:        o.Element,
			Disabled:       o.Disabled,
			DisabledReason: o.DisabledReason,
		})
	}
	return dto
}

func validateCardPickerOptions(p *model.Prompt, presentation *model.PromptPresentation) {
	if p == nil || presentation == nil || presentation.Kind != model.PresentationCardPicker {
		return
	}
	if presentation.CardSource != "hand" && presentation.CardSource != "proxy" {
		return
	}
	validateCardPickerOptionList(p, p.Options, "options")
	validateCardPickerOptionList(p, p.SpecialOptions, "special_options")
}

func validateCardPickerOptionList(p *model.Prompt, options []model.PromptOption, fieldName string) {
	for i, o := range options {
		if strings.TrimSpace(o.CardID) != "" {
			continue
		}
		if isCardPickerControlOption(o) {
			continue
		}
		panic(fmt.Sprintf("card_picker prompt %q for player %q has %s[%d] without card_id", p.ChoiceType, p.PlayerID, fieldName, i))
	}
}

func isCardPickerControlOption(o model.PromptOption) bool {
	id := strings.ToLower(strings.TrimSpace(o.ID))
	switch id {
	case "", "-1", "cancel", "skip", "decline", "pass", "refuse", "no", "none":
		return true
	}
	if strings.TrimSpace(o.Element) != "" {
		return true
	}
	return false
}

func validateTargetPickerOptions(p *model.Prompt, presentation *model.PromptPresentation) {
	if p == nil || presentation == nil || presentation.Kind != model.PresentationTargetPicker {
		return
	}
	validateTargetPickerOptionList(p, p.Options, "options")
	validateTargetPickerOptionList(p, p.SpecialOptions, "special_options")
}

func validateTargetPickerOptionList(p *model.Prompt, options []model.PromptOption, fieldName string) {
	for i, o := range options {
		if strings.TrimSpace(o.TargetID) != "" {
			continue
		}
		if isTargetPickerControlOption(o.ID) {
			continue
		}
		panic(fmt.Sprintf("target_picker prompt %q for player %q %s[%d] (%q) is missing target_id", p.ChoiceType, p.PlayerID, fieldName, i, o.ID))
	}
}

func isTargetPickerControlOption(id string) bool {
	switch strings.ToLower(strings.TrimSpace(id)) {
	case "-1", "cancel", "decline", "refuse", "skip", "pass", "back", "done", "finish":
		return true
	default:
		return false
	}
}
