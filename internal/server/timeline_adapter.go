package server

import (
	"fmt"
	"sync/atomic"

	"starcup-engine/internal/model"
	"starcup-engine/internal/server/timeline"
)

func (r *Room) nextTimelineEventMeta() (int64, string, int, string, string, string) {
	eventID := atomic.AddInt64(&r.timelineSeq, 1)

	turnID := 0
	turnStage := ""
	combatStage := ""
	subflow := ""
	if r.Engine != nil && r.Engine.State != nil {
		turnID = r.Engine.TurnNumber()
		turnStage = string(r.Engine.State.TurnStage)
		combatStage = string(r.Engine.State.CombatStage)
		subflow = string(r.Engine.State.Subflow)
	}

	return eventID, fmt.Sprintf("chain_%d", eventID), turnID, turnStage, combatStage, subflow
}

func (r *Room) buildTimelineNotify(payload timeline.Payload) TimelineNotifyPayload {
	if payload.Trace == nil && r.eventTrace != nil {
		// 只继承归属 ID，不继承具体的叙事种类（日志 / 差值有自己的种类）。
		payload.Trace = &model.NarrativeTracePayload{
			NarrativeWindowID: r.eventTrace.NarrativeWindowID,
			ActionID:          r.eventTrace.ActionID,
			CombatID:          r.eventTrace.CombatID,
			SourceEventID:     r.eventTrace.SourceEventID,
		}
	}
	if payload.Trace == nil {
		payload.Trace = r.inheritActiveNarrativeTrace()
	}
	eventID, chainID, turnID, turnStage, combatStage, subflow := r.nextTimelineEventMeta()
	if payload.Trace != nil {
		switch {
		case payload.Trace.NarrativeWindowID != "":
			chainID = payload.Trace.NarrativeWindowID
		case payload.Trace.ActionID != "":
			chainID = payload.Trace.ActionID
		case payload.Trace.CombatID != "":
			chainID = payload.Trace.CombatID
		}
	}
	if chainID == string(model.TimingGameInitial) {
		turnID, turnStage = 0, ""
	}
	event := timeline.BuildEvent(timeline.EventMeta{
		EventID:     eventID,
		TurnID:      turnID,
		TurnStage:   turnStage,
		CombatStage: combatStage,
		Subflow:     subflow,
		ChainID:     chainID,
	}, payload)
	event.MatchID = r.matchID
	if r.Engine != nil && r.Engine.State != nil {
		for id, player := range r.Engine.State.Players {
			if player != nil && player.Form != "" {
				if event.Forms == nil {
					event.Forms = make(map[string]string)
				}
				event.Forms[id] = player.Form
			}
		}
		if chain := r.Engine.State.MagicBulletChain; chain != nil && event.CardRole == "missile" {
			event.MissilePower = chain.CurrentDamage
		}
	}
	// Timeline and replay are public for every viewer. Mask cover contents at
	// this final boundary as well as in snapshots, including explicit engine
	// field markers and deltas that did not originate in the public-state diff.
	event.FieldCard = maskPublicTimelineFieldCard(event.FieldCard)
	for i := range event.Deltas {
		event.Deltas[i].FieldCard = maskPublicTimelineFieldCard(event.Deltas[i].FieldCard)
	}
	actionFlows := buildLiveActionFlows(r.flowHistory(event), event, r.timelineDisplayName)

	return TimelineNotifyPayload{
		MatchID:     r.matchID,
		RoomID:      r.Code,
		SeqStart:    eventID,
		SeqEnd:      eventID,
		IsReplay:    false,
		Events:      []TimelineEvent{event},
		ActionFlows: actionFlows,
	}
}

func (r *Room) snapshotTimelineHistory() []TimelineEvent {
	r.timelineMu.Lock()
	defer r.timelineMu.Unlock()
	if len(r.timelineHistory) == 0 {
		return nil
	}
	out := make([]TimelineEvent, len(r.timelineHistory))
	copy(out, r.timelineHistory)
	return out
}

func (r *Room) inheritActiveNarrativeTrace() *model.NarrativeTracePayload {
	r.timelineMu.Lock()
	defer r.timelineMu.Unlock()
	for i := len(r.timelineHistory) - 1; i >= 0; i-- {
		event := r.timelineHistory[i]
		if r.activeNarrativeWindowID != "" && event.NarrativeWindowID != r.activeNarrativeWindowID {
			continue
		}
		if event.NarrativeWindowID == "" {
			continue
		}
		return &model.NarrativeTracePayload{
			NarrativeWindowID: event.NarrativeWindowID,
			ActionID:          event.ActionID,
			CombatID:          event.CombatID,
			SourceEventID:     event.SourceEventID,
		}
	}
	return nil
}

func (r *Room) recordTimelineHistory(events []TimelineEvent) {
	if len(events) == 0 {
		return
	}
	r.timelineMu.Lock()
	defer r.timelineMu.Unlock()
	for _, event := range events {
		if event.NarrativeKind == "action_closed" {
			r.activeNarrativeWindowID = ""
		} else if event.NarrativeWindowID != "" {
			r.activeNarrativeWindowID = event.NarrativeWindowID
		}
		r.timelineHistory = append(r.timelineHistory, event)
		if event.Visibility == "" || event.Visibility == "TimelineVisibilityPublic" || event.Visibility == "public" {
			r.archiveBattleEvent(event)
		}
		if event.GameplayType == "action_step" && event.DetailKind == "summary" && event.Message != "" {
			r.recentActionSummaries = append(r.recentActionSummaries, event.Message)
			if len(r.recentActionSummaries) > 12 {
				r.recentActionSummaries = r.recentActionSummaries[1:]
			}
		}
	}
	const maxTimelineHistory = 200
	if extra := len(r.timelineHistory) - maxTimelineHistory; extra > 0 {
		r.timelineHistory = append([]TimelineEvent{}, r.timelineHistory[extra:]...)
	}
}

func (r *Room) buildTimelineReplayNotify() *TimelineNotifyPayload {
	r.timelineMu.Lock()
	defer r.timelineMu.Unlock()
	if r.activeNarrativeWindowID == "" {
		return nil
	}
	// During the first turn a reconnect can still review the public opening
	// passives. Keep their own window and omit historical dealing animations.
	includeOpening := len(r.timelineHistory) > 0 && r.timelineHistory[len(r.timelineHistory)-1].TurnID == 1
	events := make([]TimelineEvent, 0)
	if includeOpening && r.activeNarrativeWindowID != string(model.TimingGameInitial) {
		for _, event := range r.battleTurns[0] {
			if event.NarrativeWindowID == string(model.TimingGameInitial) && event.GameplayType == "skill_activated" {
				events = append(events, event)
			}
		}
	}
	events = append(events, r.archivedEvents(r.battleWindowIndex[r.activeNarrativeWindowID])...)

	if len(events) == 0 {
		return nil
	}
	return &TimelineNotifyPayload{
		MatchID:     r.matchID,
		RoomID:      r.Code,
		SeqStart:    events[0].EventID,
		SeqEnd:      events[len(events)-1].EventID,
		IsReplay:    true,
		Events:      events,
		ActionFlows: buildReplayActionFlows(events, r.timelineDisplayName),
	}
}

func (r *Room) timelineDisplayName(playerID, fallback string) string {
	if r == nil || r.Engine == nil || r.Engine.State == nil || playerID == "" {
		return fallback
	}
	player := r.Engine.State.Players[playerID]
	if player == nil {
		return fallback
	}
	name := model.GetPlayerDisplayName(player)
	if name == "" || name == "?" {
		return fallback
	}
	return name
}
