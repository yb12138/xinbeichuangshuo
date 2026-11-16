package server

import "starcup-engine/internal/server/protocol"

type battleEventRef struct{ turn, index int }

// Index the same public occurrence by flow and window. A long counter chain
// can outlive the rolling diagnostics buffer while someone is deciding.
func (r *Room) archiveBattleEvent(e TimelineEvent) {
	if r.battleTurns == nil {
		r.battleTurns = make(map[int][]TimelineEvent)
		r.battleFlowIndex = make(map[string][]battleEventRef)
		r.battleWindowIndex = make(map[string][]battleEventRef)
	}
	ref := battleEventRef{e.TurnID, len(r.battleTurns[e.TurnID])}
	r.battleTurns[e.TurnID] = append(r.battleTurns[e.TurnID], e)
	if id := timelineFlowID(e); id != "" {
		r.battleFlowIndex[id] = append(r.battleFlowIndex[id], ref)
	}
	if id := e.NarrativeWindowID; id != "" {
		r.battleWindowIndex[id] = append(r.battleWindowIndex[id], ref)
	}
}

func (r *Room) archivedEvents(refs []battleEventRef) []TimelineEvent {
	events := make([]TimelineEvent, 0, len(refs))
	for _, ref := range refs {
		events = append(events, r.battleTurns[ref.turn][ref.index])
	}
	return events
}

func (r *Room) flowHistory(e TimelineEvent) []TimelineEvent {
	r.timelineMu.Lock()
	defer r.timelineMu.Unlock()
	return r.archivedEvents(r.battleFlowIndex[timelineFlowID(e)])
}

// The archive contains only room broadcasts. A private prompt or targeted message never
// enters it. Rebuild one turn on demand, without replaying it through the room or engine.
func (r *Room) battleTurnPage(turn int) protocol.BattleTurnPage {
	r.timelineMu.Lock()
	events := append([]TimelineEvent{}, r.battleTurns[turn]...)
	r.timelineMu.Unlock()
	page := protocol.BattleTurnPage{MatchID: r.matchID, TurnID: turn, Events: events}
	page.ActionFlows = buildReplayActionFlows(events, r.timelineDisplayName)
	// Review uses structured results. Protocol diagnostics and chat/log prose have no face.
	for i := range page.Events {
		e := &page.Events[i]
		e.Message, e.Summary = "", ""
		if e.Hidden {
			e.Cards = nil
			e.CardIDs = nil
			e.EffectiveCard = nil
		}
	}
	for i := range page.ActionFlows {
		page.ActionFlows[i].Logs = nil
	}
	return page
}
