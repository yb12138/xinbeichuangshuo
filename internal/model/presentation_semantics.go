package model

type CombatPlayRef struct {
	Kind, SourceID, TargetID string
}

// ResponseContext is authoritative presentation data. Unknown values are omitted.
// AllocationMin/Max bound each selection; AllocationTotal bounds their sum.
// AllocationExact requires equality, otherwise the sum may be below the total.
type ResponseContext struct {
	Kind               string `json:"kind"`
	SourceID           string `json:"source_id,omitempty"`
	TargetID           string `json:"target_id,omitempty"`
	Damage             *int   `json:"damage,omitempty"`
	DamageStatus       string `json:"damage_status,omitempty"`
	DamageType         string `json:"damage_type,omitempty"`
	AttackElement      string `json:"attack_element,omitempty"`
	AttackFaction      string `json:"attack_faction,omitempty"`
	ForcedHit          bool   `json:"forced_hit,omitempty"`
	HealDisabledReason string `json:"heal_disabled_reason,omitempty"`
	CannotCounter      bool   `json:"cannot_counter,omitempty"`
	IgnoreShield       bool   `json:"ignore_shield,omitempty"`
	HasShield          bool   `json:"has_shield,omitempty"`
	HealAvailable      *int   `json:"heal_available,omitempty"`
	HealMax            *int   `json:"heal_max,omitempty"`
	NextTargetID       string `json:"next_target_id,omitempty"`
	Direction          string `json:"direction,omitempty"`
	CurrentDamage      *int   `json:"current_damage,omitempty"`
	AllocationTotal    *int   `json:"allocation_total,omitempty"`
	AllocationExact    bool   `json:"allocation_exact,omitempty"`
	AllocationMin      *int   `json:"allocation_min,omitempty"`
	AllocationMax      *int   `json:"allocation_max,omitempty"`
}

// SettlementResult is emitted only for a resolved outcome, including zero.
// Damage settlement and actual draw are distinct so before-draw interrupts remain truthful.
type SettlementResult struct {
	Kind             string `json:"kind"`
	Status           string `json:"status"`
	SourceID         string `json:"source_id,omitempty"`
	TargetID         string `json:"target_id"`
	FinalDamage      *int   `json:"final_damage,omitempty"`
	DamageBeforeHeal *int   `json:"damage_before_heal,omitempty"`
	HealUsed         *int   `json:"heal_used,omitempty"`
	ActualDraw       *int   `json:"actual_draw,omitempty"`
	DamageType       string `json:"damage_type,omitempty"`
	Reason           string `json:"reason,omitempty"`
}

type GameResult struct {
	EventID    int64  `json:"event_id,omitempty"`
	ActionID   string `json:"action_id,omitempty"`
	CombatID   string `json:"combat_id,omitempty"`
	CauseID    string `json:"cause_id,omitempty"`
	Winner     string `json:"winner"`
	Reason     string `json:"reason"`
	MoraleRed  int    `json:"morale_red"`
	MoraleBlue int    `json:"morale_blue"`
	CupsRed    int    `json:"cups_red"`
	CupsBlue   int    `json:"cups_blue"`
}
