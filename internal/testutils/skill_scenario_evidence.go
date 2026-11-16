package testutils

import (
	"encoding/json"
	"fmt"
	"os"
	"runtime"
	"strings"

	"starcup-engine/internal/model"
)

// Optional instrumentation of the test observer, never the running game.
// See scripts/collect_skill_engine_cases.py for the export command.
var traceSkillScenarios = os.Getenv("STARCUP_TRACE_SKILL_TESTS") == "1"

func recordSkillScenario(event model.GameEvent) {
	var id, actor, kind string
	var targets []string
	switch {
	case event.SkillActivated != nil:
		c := event.SkillActivated
		id, actor, kind, targets = c.SkillID, c.PlayerID, "skill_activated", c.TargetIDs
	case event.TimelineMarker != nil && (event.TimelineMarker.NarrativeKind == "skill_declared" || event.TimelineMarker.NarrativeKind == "skill_resolved"):
		c := event.TimelineMarker
		id, actor, kind, targets = c.SkillID, c.PlayerID, c.NarrativeKind, c.TargetIDs
	case event.Cause != nil && event.Cause.ID != "" && event.TimelineMarker != nil:
		c := event.TimelineMarker
		switch c.NarrativeKind {
		case "damage_modified", "damage_prevented", "attack_taken_over", "attack_redirected":
			id, actor, kind, targets = event.Cause.SkillID, event.Cause.OwnerID, c.NarrativeKind, c.TargetIDs
		case "settlement_resolved":
			s := c.Settlement
			if s == nil || s.Status != "resolved" || s.TargetID == "" || (s.Kind != "draw" && s.Kind != "damage") {
				return
			}
			id, actor, kind, targets = event.Cause.SkillID, event.Cause.OwnerID, "resolved_"+s.Kind, []string{s.TargetID}
		default:
			return
		}
	case event.Cause != nil && event.Cause.ID != "" && event.StateDelta != nil && len(event.StateDelta.Deltas) > 0:
		id, actor, kind = event.Cause.SkillID, event.Cause.OwnerID, "public_state_delta"
	case event.Cause != nil && event.Cause.ID != "" && event.CardRevealed != nil && !event.CardRevealed.Hidden && len(event.CardRevealed.Cards) > 0:
		// A public cost can prove the effect fired without making the paying
		// player a spell target. Neither this audit nor the record exports cards.
		id, actor, kind = event.Cause.SkillID, event.Cause.OwnerID, "public_card_"+event.CardRevealed.ActionType
	default:
		return
	}
	// Exclude tests that directly call the notification function or synthesize
	// a payload. Require an actual engine command, turn or resolution path.
	var pcs [64]uintptr
	n := runtime.Callers(2, pcs[:])
	frames := runtime.CallersFrames(pcs[:n])
	entry := ""
	for {
		frame, more := frames.Next()
		if strings.HasSuffix(frame.File, "_test.go") {
			break
		}
		if fn, ok := strings.CutPrefix(frame.Function, "starcup-engine/internal/engine.(*GameEngine)."); ok {
			switch fn {
			case "HandleAction", "HandleInterruptAction", "HandleCombatResponse", "ConfirmResponseSkill", "ConfirmStartupSkill", "StartGame", "Drive", "UseSkill", "RunTurnEndTimingStageHooks", "HandlePostDamageResolved":
				entry = fn
			}
		}
		if !more {
			break
		}
	}
	if entry == "" || id == "" || actor == "" {
		return
	}
	writeSkillScenario(id, actor, kind, targets, entry)
}

func writeSkillScenario(id, actor, kind string, targets []string, entry string) {
	record, err := json.Marshal(map[string]any{"skill": id, "entry": entry, "actor": actor, "targets": append([]string{}, targets...), "kind": kind})
	if err != nil {
		panic(err)
	}
	fmt.Printf("STARCUP_SCENARIO_SKILL %s\n", record)
}
