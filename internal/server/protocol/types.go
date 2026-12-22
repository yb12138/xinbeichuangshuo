package protocol

import (
	"encoding/json"

	"starcup-engine/internal/model"
	"starcup-engine/internal/server/viewmodel"
)

const (
	CmdReadBattleTurn WSCommand = "ReadBattleTurn"
	CmdBattleTurn     WSCommand = "BattleTurn"
	CmdActionResult   WSCommand = "ActionResult"
	CmdSyncState      WSCommand = "SyncState"
	CmdRequireAction  WSCommand = "RequireAction"
	CmdNotifyTimeline WSCommand = "NotifyTimeline"
	CmdSubmitAction   WSCommand = "SubmitAction"
	CmdRoomAction     WSCommand = "RoomAction"
	CmdRoomEvent      WSCommand = "RoomEvent"
	CmdChatMessage    WSCommand = "ChatMessage"
	CmdProtocolError  WSCommand = "ProtocolError"
)

type WSCommand string

// WSMessage is the standard websocket envelope used by both client and server.
type WSMessage struct {
	Cmd  WSCommand       `json:"Cmd"`
	Data json.RawMessage `json:"Data,omitempty"`
}

type ProtocolErrorPayload struct {
	Code    string                 `json:"code"`
	Message string                 `json:"message"`
	Cmd     WSCommand              `json:"cmd,omitempty"`
	Context map[string]interface{} `json:"context,omitempty"`
}

type TargetNode struct {
	TargetUserID       string   `json:"target_user_id,omitempty"`
	SelectedFieldCards []string `json:"selected_field_cards,omitempty"`
	SelectedHandCards  []string `json:"selected_hand_cards,omitempty"`
	SelectedTokens     []string `json:"selected_tokens,omitempty"`
}

// ClientActionRequest is the submit-action protocol payload.
type ClientActionRequest struct {
	ClientRequestID string                 `json:"client_request_id,omitempty"`
	PromptID        string                 `json:"prompt_id,omitempty"`
	MatchID         string                 `json:"match_id,omitempty"`
	ActionType      model.PlayerActionType `json:"action_type"`
	CardID          string                 `json:"card_id,omitempty"`
	CardIDs         []string               `json:"card_ids,omitempty"`
	Targets         []TargetNode           `json:"targets,omitempty"`
	SkillID         string                 `json:"skill_id,omitempty"`

	// OptionIndexes carries prompt option indexes for Select/Confirm actions.
	// It is distinct from CardID/CardIDs which carry card selection by UUID.
	OptionIndexes []int `json:"option_indexes,omitempty"`
	// ExtraArgs carries additional string arguments (Respond modes, Cheat subcommands).
	ExtraArgs []string `json:"extra_args,omitempty"`
}

type RoomActionRequest struct {
	MatchID  string            `json:"match_id,omitempty"`
	PromptID string            `json:"prompt_id,omitempty"`
	Lesson   string            `json:"lesson,omitempty"`
	Action   RoomActionType    `json:"action"`
	Camp     string            `json:"camp,omitempty"`
	CharRole string            `json:"char_role,omitempty"`
	TargetID string            `json:"target_id,omitempty"`
	BotName  string            `json:"bot_name,omitempty"`
	Emote    viewmodel.EmoteID `json:"emote,omitempty"`
	// DecisionSeconds belongs to set_timer: 0 means unlimited, a missing value is rejected.
	DecisionSeconds *int `json:"decision_seconds,omitempty"`
}

type RoomActionType string

const (
	RoomActionDissolveRoom     RoomActionType = "dissolve_room"
	RoomActionAddBot           RoomActionType = "add_bot"
	RoomActionRemoveBot        RoomActionType = "remove_bot"
	RoomActionTakeoverPlayer   RoomActionType = "takeover_player"
	RoomActionChangeCamp       RoomActionType = "change_camp"
	RoomActionChangeRole       RoomActionType = "change_role"
	RoomActionStart            RoomActionType = "start"
	RoomActionQuickStart       RoomActionType = "quick_start"
	RoomActionTutorialContinue RoomActionType = "tutorial_continue"
	RoomActionTutorial         RoomActionType = "tutorial"
	RoomActionReady            RoomActionType = "ready"
	RoomActionEmote            RoomActionType = "emote"
	RoomActionSetTimer         RoomActionType = "set_timer"
)

// TutorialView contains only learner-visible instructions and cards already in their hand.
type TutorialView struct {
	Lesson      string   `json:"lesson"`
	Step        string   `json:"step"`
	Instruction string   `json:"instruction"`
	PromptID    string   `json:"prompt_id,omitempty"`
	CardIDs     []string `json:"card_ids,omitempty"`
	TargetIDs   []string `json:"target_ids,omitempty"`
	Control     string   `json:"control,omitempty"`
	SkillID     string   `json:"skill_id,omitempty"`
}
type SyncStatePayload struct {
	Tutorial              *TutorialView              `json:"tutorial,omitempty"`
	BattleTurnArchive     bool                       `json:"battle_turn_archive,omitempty"`
	RecentActionSummaries []string                   `json:"recent_action_summaries,omitempty"`
	MatchID               string                     `json:"match_id,omitempty"`
	GameResult            *model.GameResult          `json:"game_result,omitempty"`
	RoomState             string                     `json:"room_state"`
	TurnStage             string                     `json:"turn_stage,omitempty"`
	CombatStage           string                     `json:"combat_stage,omitempty"`
	Subflow               string                     `json:"subflow,omitempty"`
	TurnPlayerID          string                     `json:"turn_player_id"`
	HasPerformedStartup   bool                       `json:"has_performed_startup"`
	TurnNumber            int                        `json:"turn_number,omitempty"`
	MoraleRed             int                        `json:"morale_red"`
	MoraleBlue            int                        `json:"morale_blue"`
	CupsRed               int                        `json:"cups_red"`
	CupsBlue              int                        `json:"cups_blue"`
	StonesRed             []int                      `json:"stones_red"`
	StonesBlue            []int                      `json:"stones_blue"`
	DeckCount             int                        `json:"deck_count"`
	DiscardCount          int                        `json:"discard_count"`
	AvailableSkills       []viewmodel.AvailableSkill `json:"available_skills,omitempty"`
	Characters            []viewmodel.CharacterView  `json:"characters,omitempty"`
	Players               []viewmodel.PlayerView     `json:"players"`
}

// RequireActionPayload asks one player to decide. Everybody else gets it with Waiting set.
//
// Timeout is the total time for this decision in seconds, 0 when it is not timed.
// RemainingMS is what was left of it when the message was sent, present only while timed.
type RequireActionPayload struct {
	// Public identity of the play awaiting a combat decision. Options and hand IDs stay private.
	ResponseActionID string               `json:"response_action_id,omitempty"`
	ResponseSourceID string               `json:"response_source_id,omitempty"`
	ResponseTargetID string               `json:"response_target_id,omitempty"`
	ResponseKind     string               `json:"response_kind,omitempty"`
	MatchID          string               `json:"match_id,omitempty"`
	PromptID         string               `json:"prompt_id,omitempty"`
	AfterEventID     int64                `json:"after_event_id,omitempty"`
	Waiting          bool                 `json:"waiting,omitempty"`
	InterruptType    string               `json:"interrupt_type"`
	TargetUserID     string               `json:"target_user_id"`
	Timeout          int                  `json:"timeout"`
	RemainingMS      *int                 `json:"remaining_ms,omitempty"`
	Msg              string               `json:"msg"`
	ValidActions     []WSCommand          `json:"valid_actions,omitempty"`
	RequireCount     int                  `json:"require_count,omitempty"`
	PromptType       string               `json:"prompt_type,omitempty"`
	Prompt           *viewmodel.PromptDTO `json:"prompt,omitempty"`
}

type TimelineDelta struct {
	Type          string           `json:"type"`
	Scope         string           `json:"scope,omitempty"`
	TargetUserID  string           `json:"target_user_id,omitempty"`
	Camp          string           `json:"camp,omitempty"`
	Field         string           `json:"field,omitempty"`
	Before        int              `json:"before,omitempty"`
	After         int              `json:"after,omitempty"`
	Value         int              `json:"value,omitempty"`
	Reason        string           `json:"reason,omitempty"`
	SourceEventID string           `json:"source_event_id,omitempty"`
	BeforeText    string           `json:"before_text,omitempty"`
	AfterText     string           `json:"after_text,omitempty"`
	FieldCard     *model.FieldCard `json:"field_card,omitempty"`
}

type BattleTurnRequest struct {
	MatchID string `json:"match_id"`
	TurnID  int    `json:"turn_id"`
}

type BattleTurnPage struct {
	Restore     bool            `json:"restore,omitempty"`
	MatchID     string          `json:"match_id"`
	TurnID      int             `json:"turn_id"`
	Events      []TimelineEvent `json:"events"`
	ActionFlows []ActionFlowDTO `json:"action_flows,omitempty"`
}

type TimelineEvent struct {
	Forms              map[string]string       `json:"forms,omitempty"`
	MissilePower       int                     `json:"missile_power,omitempty"`
	EffectiveCard      *model.Card             `json:"effective_card,omitempty"`
	GroupTargets       bool                    `json:"group_targets,omitempty"`
	CardCount          int                     `json:"card_count,omitempty"`
	MatchID            string                  `json:"match_id,omitempty"`
	Settlement         *model.SettlementResult `json:"settlement,omitempty"`
	GameResult         *model.GameResult       `json:"game_result,omitempty"`
	EventID            int64                   `json:"event_id"`
	TurnID             int                     `json:"turn_id"`
	TurnStage          string                  `json:"turn_stage,omitempty"`
	CombatStage        string                  `json:"combat_stage,omitempty"`
	Subflow            string                  `json:"subflow,omitempty"`
	Timing             string                  `json:"timing,omitempty"`
	ChainID            string                  `json:"chain_id"`
	ParentEventID      *int64                  `json:"parent_event_id,omitempty"`
	SourceEventID      string                  `json:"source_event_id,omitempty"`
	NarrativeWindowID  string                  `json:"narrative_window_id,omitempty"`
	ActionID           string                  `json:"action_id,omitempty"`
	CombatID           string                  `json:"combat_id,omitempty"`
	NarrativeKind      string                  `json:"narrative_kind,omitempty"`
	VisualKind         string                  `json:"visual_kind,omitempty"`
	CardRole           string                  `json:"card_role,omitempty"`
	SkillPhase         string                  `json:"skill_phase,omitempty"`
	EffectType         string                  `json:"effect_type,omitempty"`
	ExtraActionType    string                  `json:"extra_action_type,omitempty"`
	ExtraActionElement string                  `json:"extra_action_element,omitempty"`
	FieldCard          *model.FieldCard        `json:"field_card,omitempty"`
	Type               string                  `json:"type"`
	Outcome            string                  `json:"outcome"`
	Visibility         string                  `json:"visibility"`
	ActorUserID        string                  `json:"actor_user_id,omitempty"`
	ActorName          string                  `json:"actor_name,omitempty"`
	TargetUserIDs      []string                `json:"target_user_ids,omitempty"`
	TargetName         string                  `json:"target_name,omitempty"`
	ActionType         string                  `json:"action_type,omitempty"`
	SkillID            string                  `json:"skill_id,omitempty"`
	SkillName          string                  `json:"skill_name,omitempty"`
	EffectText         string                  `json:"effect_text,omitempty"`
	Summary            string                  `json:"summary,omitempty"`
	CardIDs            []string                `json:"card_ids,omitempty"`
	Cards              []model.Card            `json:"cards,omitempty"`
	Hidden             bool                    `json:"hidden,omitempty"`
	Damage             int                     `json:"damage,omitempty"`
	DamageType         string                  `json:"damage_type,omitempty"`
	DetailKind         string                  `json:"detail_kind,omitempty"`
	CuePhase           string                  `json:"cue_phase,omitempty"`
	DrawCount          int                     `json:"draw_count,omitempty"`
	Reason             string                  `json:"reason,omitempty"`
	Deltas             []TimelineDelta         `json:"deltas,omitempty"`
	Message            string                  `json:"message,omitempty"`
	GameplayType       string                  `json:"gameplay_type,omitempty"`
	// DamageBefore / DamageAfter 伤害修正（damage_modified / damage_prevented）前后的数值。
	// 0 有意义（完全抵消），缺省表示该事件不是伤害修正。
	DamageBefore *int `json:"damage_before,omitempty"`
	DamageAfter  *int `json:"damage_after,omitempty"`
	// Cause 该条目归属的效果因果（技能 / 父因果 / 放置来源）；前端按它聚合与画触发链。
	Cause *model.Cause `json:"cause,omitempty"`
}

type ActionFlowActorDTO struct {
	PlayerID string `json:"player_id"`
	Order    int    `json:"order"`
}

// ActionFlowCardDTO refers to one occurrence in an explicitly public reveal.
type ActionFlowCardDTO struct {
	EventID       int64       `json:"event_id"`
	Position      int         `json:"position"`
	Reason        string      `json:"reason"`
	ActorUserID   string      `json:"actor_user_id,omitempty"`
	Card          model.Card  `json:"card"`
	EffectiveCard *model.Card `json:"effective_card,omitempty"`
}

type ActionFlowNodeDTO struct {
	Timing           string                  `json:"timing,omitempty"`
	PublicCards      []ActionFlowCardDTO     `json:"public_cards,omitempty"`
	TargetsConfirmed bool                    `json:"targets_confirmed,omitempty"`
	GroupTargets     bool                    `json:"group_targets,omitempty"`
	Settlement       *model.SettlementResult `json:"settlement,omitempty"`
	ID               string                  `json:"id"`
	Order            int                     `json:"order"`
	Kind             string                  `json:"kind"`
	ActorUserID      string                  `json:"actor_user_id,omitempty"`
	TargetUserIDs    []string                `json:"target_user_ids,omitempty"`
	EventID          int64                   `json:"event_id,omitempty"`
	AnchorEdgeID     string                  `json:"anchor_edge_id,omitempty"`
	SkillID          string                  `json:"skill_id,omitempty"`
	SkillName        string                  `json:"skill_name,omitempty"`
	EffectText       string                  `json:"effect_text,omitempty"`
	Cards            []model.Card            `json:"cards,omitempty"`
	Outcome          string                  `json:"outcome,omitempty"`
	Damage           int                     `json:"damage,omitempty"`
	DamageType       string                  `json:"damage_type,omitempty"`
	Label            string                  `json:"label,omitempty"`
	// CauseID 技能节点对应的效果因果；同一因果的宣言、结算与状态变化合并到一个节点。
	CauseID       string `json:"cause_id,omitempty"`
	ParentCauseID string `json:"parent_cause_id,omitempty"` // 触发链：被哪个因果引起
	OriginCauseID string `json:"origin_cause_id,omitempty"` // 延迟效果的放置来源（如封印）
	// Deltas 该因果名下的公开状态变化（宝石 -1、蛹 +1、茧 ×4……），前端据此生成结果文案。
	Deltas []TimelineDelta `json:"deltas,omitempty"`
	// Effects 该因果名下的非公开战斗结果（攻击改向 / 代为应战 / 伤害修正 / 伤害抵消）。
	Effects []ActionFlowEffectDTO `json:"effects,omitempty"`
}

// ActionFlowEffectDTO 技能对战斗的语义结果。Kind: attack_redirected / attack_taken_over / damage_modified / damage_prevented。
// DamageBefore / DamageAfter 仅伤害类 Kind 携带，含义与 TimelineEvent 相同。
type ActionFlowEffectDTO struct {
	Kind         string   `json:"kind"`
	Summary      string   `json:"summary,omitempty"`
	TargetIDs    []string `json:"target_ids,omitempty"`
	DamageBefore *int     `json:"damage_before,omitempty"`
	DamageAfter  *int     `json:"damage_after,omitempty"`
}

type ActionFlowEdgeDTO struct {
	EventID       int64  `json:"event_id,omitempty"`
	CombatID      string `json:"combat_id,omitempty"`
	MissilePower  int    `json:"missile_power,omitempty"`
	OutcomeReason string `json:"outcome_reason,omitempty"`
	// VerdictEdgeID links a separate damage-taking step to the adjudicated attack.
	VerdictEdgeID string                  `json:"verdict_edge_id,omitempty"`
	VirtualCard   bool                    `json:"virtual_card,omitempty"`
	PublicCards   []ActionFlowCardDTO     `json:"public_cards,omitempty"`
	Settlement    *model.SettlementResult `json:"settlement,omitempty"`
	ID            string                  `json:"id"`
	Order         int                     `json:"order"`
	FromUserID    string                  `json:"from_user_id"`
	ToUserID      string                  `json:"to_user_id"`
	Phase         string                  `json:"phase"`
	CardEventID   int64                   `json:"card_event_id,omitempty"`
	Cards         []model.Card            `json:"cards,omitempty"`
	NodeIDs       []string                `json:"node_ids,omitempty"`
	Outcome       string                  `json:"outcome,omitempty"`
	Damage        int                     `json:"damage,omitempty"`
	DamageType    string                  `json:"damage_type,omitempty"`
	Label         string                  `json:"label,omitempty"`
}

type ActionFlowLogDTO struct {
	Order int    `json:"order"`
	Text  string `json:"text"`
}

type ActionFlowDTO struct {
	FlowID            string               `json:"flow_id"`
	ActionID          string               `json:"action_id"`
	NarrativeWindowID string               `json:"narrative_window_id,omitempty"`
	ActorUserID       string               `json:"actor_user_id,omitempty"`
	ActionType        string               `json:"action_type"`
	Actors            []ActionFlowActorDTO `json:"actors"`
	Nodes             []ActionFlowNodeDTO  `json:"nodes,omitempty"`
	Edges             []ActionFlowEdgeDTO  `json:"edges,omitempty"`
	Logs              []ActionFlowLogDTO   `json:"logs,omitempty"`
}

type TimelineNotifyPayload struct {
	MatchID     string          `json:"match_id,omitempty"`
	RoomID      string          `json:"room_id"`
	SeqStart    int64           `json:"seq_start"`
	SeqEnd      int64           `json:"seq_end"`
	IsReplay    bool            `json:"is_replay"`
	Events      []TimelineEvent `json:"events"`
	ActionFlows []ActionFlowDTO `json:"action_flows,omitempty"`
}

// ActionResultPayload acknowledges acceptance independently from state broadcasts.
type ActionResultPayload struct {
	ClientRequestID string `json:"client_request_id,omitempty"`
	PromptID        string `json:"prompt_id,omitempty"`
	MatchID         string `json:"match_id"`
	Accepted        bool   `json:"accepted"`
	Code            string `json:"code,omitempty"`
	Message         string `json:"message,omitempty"`
	AfterEventID    int64  `json:"after_event_id"`
}
