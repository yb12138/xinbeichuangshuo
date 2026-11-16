package server

import (
	"sort"
	"strings"

	"starcup-engine/internal/model"
)

// The only hand-card faces in this index come from public card reveals. An
// effective declaration (including virtual attacks) is never evidence of play.
func (b *actionFlowBuilder) attachPublicCardRecords(events []TimelineEvent) {
	byEvent := map[int64][]ActionFlowCardDTO{}
	byID := map[string][]ActionFlowCardDTO{}
	for _, event := range events {
		if !publicFlowCardEvent(event) || event.VisualKind != "card" {
			continue
		}
		for i, card := range event.Cards {
			if card.Name == "" {
				continue
			}
			entry := ActionFlowCardDTO{EventID: event.EventID, Position: i, Reason: publicRevealReason(event), ActorUserID: event.ActorUserID, Card: card, EffectiveCard: event.EffectiveCard}
			byEvent[event.EventID] = append(byEvent[event.EventID], entry)
			if card.ID != "" {
				byID[card.ID] = append(byID[card.ID], entry)
			}

		}
	}
	for _, event := range events {
		if !publicFlowCardEvent(event) {
			continue
		}
		// The final declaration can follow a skill's counter-card transform.
		// Match the actual physical play by identity and actor, irrespective of
		// separate edges for the response and the next combat.
		if final := event.EffectiveCard; final != nil && event.NarrativeKind == "combat_declared" {
			for i := len(byID[final.ID]) - 1; i >= 0; i-- {
				prior := byID[final.ID][i]
				if prior.EventID > event.EventID || prior.ActorUserID != event.ActorUserID || prior.Reason != "played" {
					continue
				}
				for j := range byEvent[prior.EventID] {
					if byEvent[prior.EventID][j].Position == prior.Position {
						byEvent[prior.EventID][j].EffectiveCard = final
					}
				}
				byID[final.ID][i].EffectiveCard = final
				break
			}
		}
	}
	for i := range b.flow.Edges {
		edge := &b.flow.Edges[i]
		edge.PublicCards = byEvent[edge.CardEventID]
		// The only physical source is the revealed play. A bare combat
		// declaration represents an as-if attack even when its name matches
		// a printed card.
		edge.VirtualCard = len(edge.Cards) > 0 && len(edge.PublicCards) == 0 && (edge.Phase == "attack" || edge.Phase == "counter")
	}
	for i := range b.flow.Nodes {
		n := &b.flow.Nodes[i]
		if n.Kind == "effect" {
			n.PublicCards = byEvent[n.EventID]
			if len(n.PublicCards) == 0 {
				for _, e := range events {
					if e.EventID == n.EventID && publicFlowCardEvent(e) && e.FieldCard != nil && e.FieldCard.Mode == model.FieldEffect && e.FieldCard.Card.Name != "" {
						n.PublicCards = []ActionFlowCardDTO{{EventID: e.EventID, Reason: "trigger", ActorUserID: e.FieldCard.SourceID, Card: e.FieldCard.Card}}
						break
					}
				}
			}
		}
	}
	triggerBound := map[string]bool{}
	for _, event := range events {
		cause := event.Cause
		if !publicFlowCardEvent(event) || cause == nil {
			continue
		}
		n, ok := b.nodeIndexByCause[cause.ID]
		if !ok {
			continue
		}
		dst := &b.flow.Nodes[n].PublicCards
		for _, entry := range byEvent[event.EventID] {
			addFlowCard(dst, entry)
		}
		if event.NarrativeKind == "field_effect_applied" {
			addPublicFieldPlacement(dst, event, 0, event.FieldCard)
		}
		for i, delta := range event.Deltas {
			if delta.Type == "field_card_added" {
				addPublicFieldPlacement(dst, event, i+1, delta.FieldCard)
			}
		}
		if fc := cause.FieldTrigger; fc != nil && fc.Mode == model.FieldEffect && fc.Card.Name != "" {
			// This exposed field card can persist across turns, outside the current flow.
			found := false
			for _, item := range *dst {
				if item.Card.ID == fc.Card.ID && item.Reason == "trigger" {
					found = true
					break
				}
			}
			if !found {
				addFlowCard(dst, ActionFlowCardDTO{EventID: event.EventID, Position: -1, Reason: "trigger", ActorUserID: fc.SourceID, Card: fc.Card})
			}
		}
		matches := byID[cause.TriggerCardID]
		if len(matches) == 0 || triggerBound[cause.ID] {
			continue
		}
		// Some timing hooks fire before the commit/reveal; the identity still
		// matches. Prefer the nearest preceding occurrence for a recycled card.
		hit := matches[0]
		for _, item := range matches {
			if item.EventID > event.EventID {
				break
			}
			hit = item
		}
		triggerBound[cause.ID] = true
		hit.Reason = "trigger"
		addFlowCard(dst, hit)
	}
	for i := range b.flow.Nodes {
		cards := b.flow.Nodes[i].PublicCards
		sort.SliceStable(cards, func(i, j int) bool {
			if cards[i].EventID == cards[j].EventID {
				return cards[i].Position < cards[j].Position
			}
			return cards[i].EventID < cards[j].EventID
		})
	}
}

// Exclusive skills may place an already public starter card directly from
// their exclusive zone. A field marker, state delta and hand reveal can all
// describe that same placement; a cover never supplies a printable face.
func addPublicFieldPlacement(cards *[]ActionFlowCardDTO, event TimelineEvent, position int, fc *model.FieldCard) {
	if fc == nil || fc.Mode != model.FieldEffect || fc.Card.ID == "" || fc.Card.Name == "" {
		return
	}
	addFlowCard(cards, ActionFlowCardDTO{EventID: event.EventID, Position: position, Reason: "place", ActorUserID: fc.SourceID, Card: fc.Card})
}

func addFlowCard(cards *[]ActionFlowCardDTO, item ActionFlowCardDTO) {
	for _, existing := range *cards {
		if existing.EventID == item.EventID && existing.Position == item.Position ||
			item.Reason == "place" && existing.Reason == "place" && item.Card.ID != "" && existing.Card.ID == item.Card.ID {
			return
		}
	}
	*cards = append(*cards, item)
}

func publicFlowCardEvent(event TimelineEvent) bool {
	return !event.Hidden && (event.Visibility == "" || event.Visibility == "TimelineVisibilityPublic")
}

func publicRevealReason(e TimelineEvent) string {
	switch strings.ToLower(firstNonEmptyString(e.CardRole, e.ActionType)) {
	case "attack", "counter", "magic", "defend", "missile", "respond":
		return "played"
	case "discard":
		return "discard"
	case "field_effect":
		return "place"
	case "transfer", "give":
		return "transfer"
	default:
		return "reveal"
	}
}
