package tests

import (
	"encoding/json"
	"fmt"
	"os"
	"testing"

	"starcup-engine/internal/data"
	"starcup-engine/internal/engine"
	"starcup-engine/internal/model"
)

// Keep one reproducible, public declaration per skill, including the seats that
// actually received it. A prompt, log line or role's presence is not a cast.
type skillCastSample struct {
	Actor     string   `json:"actor"`
	Activator string   `json:"activated_by,omitempty"`
	Targets   []string `json:"targets"`
	Lineup    []string `json:"lineup"`
	Evidence  string   `json:"evidence"`
	Kind      string   `json:"kind"`
}

// STARCUP_SKILL_AUDIT_OUT selects an explicit destination for the animation
// audit. The usual Go suite need not replay hundreds of additional matches.
func TestExportSkillAnimationMatches(t *testing.T) {
	path := os.Getenv("STARCUP_SKILL_AUDIT_OUT")
	if path == "" {
		t.Skip("set STARCUP_SKILL_AUDIT_OUT to export observed declarations")
	}
	report := struct {
		Matches       int                        `json:"matches"`
		Startups      int                        `json:"production_startups"`
		Skills        map[string]skillCastSample `json:"skills"`
		PublicResults map[string]skillCastSample `json:"other_public_results"`
		Incomplete    []string                   `json:"incomplete_focused_runs,omitempty"`
	}{Skills: make(map[string]skillCastSample), PublicResults: make(map[string]skillCastSample)}
	play := func(plan directedScenarioPlan, tag string, focus bool) {
		t.Helper()
		samples := make(map[string]skillCastSample)
		results := make(map[string]skillCastSample)
		plan.observeEvent = func(event model.GameEvent) {
			// These are additional public origins used by the server's action
			// graph. A private choice, plain log or cause alone is not evidence.
			var id, actor, kind string
			var targets []string
			switch {
			case event.TimelineMarker != nil && (event.TimelineMarker.NarrativeKind == "skill_declared" || event.TimelineMarker.NarrativeKind == "skill_resolved"):
				m := event.TimelineMarker
				id, actor, kind, targets = m.SkillID, m.PlayerID, m.NarrativeKind, m.TargetIDs
			case event.StateDelta != nil && len(event.StateDelta.Deltas) > 0 && event.Cause != nil && event.Cause.ID != "":
				id, actor, kind = event.Cause.SkillID, event.Cause.OwnerID, "public_state_delta"
				// A resource payment has a recipient but isn't a declared target.
			}
			if id != "" && actor != "" {
				if prev, ok := results[id]; !ok || len(targets) > len(prev.Targets) || (prev.Kind == "public_state_delta" && kind != prev.Kind) {
					results[id] = skillCastSample{Actor: actor, Targets: append([]string{}, targets...), Lineup: plan.Lineup, Evidence: plan.Name + "/" + tag, Kind: kind}
				}
			}
			cast := event.SkillActivated
			if event.Type != model.EventSkillActivated || cast == nil {
				return
			}
			previous, ok := samples[cast.SkillID]
			if ok && len(previous.Targets) >= len(cast.TargetIDs) {
				return
			}
			owner := cast.PlayerID
			activator := ""
			if c := event.Cause; c != nil && c.SkillID == cast.SkillID && c.OwnerID != "" && c.OwnerID != owner {
				owner, activator = c.OwnerID, cast.PlayerID
			}
			samples[cast.SkillID] = skillCastSample{
				Actor: owner, Activator: activator, Targets: append([]string{}, cast.TargetIDs...),
				Lineup: plan.Lineup, Evidence: plan.Name + "/" + tag, Kind: "skill_activated",
			}
		}
		if _, err := runAutoGameWithScenarioSeedTag(plan.Lineup, autoGameStepLimit, &plan, tag); err != nil {
			if focus {
				report.Incomplete = append(report.Incomplete, fmt.Sprintf("%s/%s: %v", plan.Name, tag, err))
				return
			}
			t.Fatalf("animation audit %s/%s %v: %v", plan.Name, tag, plan.Lineup, err)
		}
		for id, sample := range samples {
			if prev, seen := report.Skills[id]; !seen || len(sample.Targets) > len(prev.Targets) {
				report.Skills[id] = sample
			}
		}
		for id, sample := range results {
			if prev, seen := report.PublicResults[id]; !seen || len(sample.Targets) > len(prev.Targets) || (prev.Kind == "public_state_delta" && prev.Kind != sample.Kind) {
				report.PublicResults[id] = sample
			}
		}
		report.Matches++
	}
	roles := collectRoleIDs()
	for _, lineup := range buildRegressionLineups(roles) {
		play(directedScenarioPlan{Lineup: lineup}, "baseline", false)
	}
	for _, plan := range buildDirectedScenarios() {
		for i := 0; i < plan.Runs; i++ {
			match := plan
			if i%2 == 1 {
				match.Lineup = mirrorLineup(plan.Lineup)
			}
			play(match, fmt.Sprintf("%s_run_%02d", plan.Name, i), false)
		}
	}
	// Give the less frequently chosen legal skills priority in real turns.
	// Costs, responses, target selection and state changes still use the engine.
	for _, role := range data.GetCharacters() {
		var lineup []string
		for i, id := range roles {
			if id == role.ID {
				lineup = rotateRoleIDs(roles, i)[:autoGamePlayers]
				break
			}
		}
		if len(lineup) == 0 {
			continue
		}
		for _, skill := range role.Skills {
			if _, exists := report.Skills[skill.ID]; exists {
				continue
			}
			plan := directedScenarioPlan{
				Name: skill.ID, Lineup: lineup,
				RoleActionSkillPriority:    map[string][]string{role.ID: {skill.ID}},
				RoleInterruptSkillPriority: map[string][]string{role.ID: {skill.ID}},
			}
			for i := 0; i < 4; i++ {
				play(plan, fmt.Sprintf("focus-%d", i), true)
				if _, observed := report.Skills[skill.ID]; observed {
					break
				}
			}
		}
	}
	// The deterministic auto-player supplies its own initial deals. Exercise
	// production StartGame separately for the four opening resource skills.
	lineup := []string{"arbiter", "hero", "war_homunculus", "holy_bow", "archer", "sealer"}
	opening := engine.NewGameEngine(&autoGameObserver{observeEvent: func(event model.GameEvent) {
		cast := event.SkillActivated
		if event.Type != model.EventSkillActivated || cast == nil {
			return
		}
		if _, exists := report.Skills[cast.SkillID]; !exists {
			report.Skills[cast.SkillID] = skillCastSample{Actor: cast.PlayerID, Targets: append([]string{}, cast.TargetIDs...), Lineup: lineup, Evidence: "opening-resources/StartGame", Kind: "skill_activated"}
		}
	}})
	for i, role := range lineup {
		id := fmt.Sprintf("p%d", i+1)
		camp := model.RedCamp
		if i >= len(lineup)/2 {
			camp = model.BlueCamp
		}
		if err := opening.AddPlayer(id, role, role, camp); err != nil {
			t.Fatal(err)
		}
	}
	if err := opening.StartGame(); err != nil {
		t.Fatal(err)
	}
	report.Startups++
	for id := range report.Skills {
		delete(report.PublicResults, id)
	}
	raw, err := json.MarshalIndent(report, "", "  ")
	if err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(path, append(raw, '\n'), 0644); err != nil {
		t.Fatal(err)
	}
	t.Logf("%d distinct public skill declarations in %d completed matches", len(report.Skills), report.Matches)
}
