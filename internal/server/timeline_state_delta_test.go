package server

import (
	"testing"

	"starcup-engine/internal/engine"
	"starcup-engine/internal/model"
)

func TestPublicTimelineStateDeltaDiffsVisibleState(t *testing.T) {
	room := NewRoom("DELTA")
	room.Engine = engine.NewGameEngine(room)
	if err := room.Engine.AddPlayer("p1", "Alice", "berserker", model.RedCamp); err != nil {
		t.Fatal(err)
	}
	if err := room.Engine.AddPlayer("p2", "Bob", "angel", model.BlueCamp); err != nil {
		t.Fatal(err)
	}
	room.resetPublicTimelineSnapshot()

	state := room.Engine.State
	state.RedMorale = 13
	state.RedGems = 2
	state.DiscardPile = append(state.DiscardPile, model.Card{ID: "discarded", Name: "弃牌", Type: model.CardTypeAttack})
	state.Players["p1"].MaxHand = 5
	state.Players["p1"].MaxHeal++
	state.Players["p1"].Gem = 1
	state.Players["p1"].Hand = append(state.Players["p1"].Hand, model.Card{ID: "h1", Name: "手牌", Type: model.CardTypeMagic})
	state.Players["p1"].Field = append(state.Players["p1"].Field, &model.FieldCard{
		Card:     model.Card{ID: "secret", Name: "秘密牌", Type: model.CardTypeMagic},
		OwnerID:  "p1",
		SourceID: "p1",
		Mode:     model.FieldCover,
		Effect:   model.EffectMagicBowCharge,
	})

	next := room.capturePublicTimelineSnapshot()
	deltas := diffPublicTimelineSnapshots(room.publicTimelineSnapshot, next, "test")

	assertDelta := func(deltaType string) {
		t.Helper()
		for _, delta := range deltas {
			if delta.Type == deltaType {
				return
			}
		}
		t.Fatalf("expected delta %s in %+v", deltaType, deltas)
	}
	assertDelta("morale")
	assertDelta("team_gem")
	assertDelta("discard_count")
	assertDelta("player_gem")
	assertDelta("hand_count")
	assertDelta("max_hand")
	assertDelta("max_heal")
	assertDelta("field_card_added")

	for _, delta := range deltas {
		if delta.Type == "field_card_added" {
			if delta.FieldCard == nil {
				t.Fatalf("expected masked field card")
			}
			if delta.FieldCard.Card.Name == "秘密牌" || delta.FieldCard.Card.ID == "secret" {
				t.Fatalf("field delta leaked cover card front: %+v", delta.FieldCard.Card)
			}
		}
	}
}

func TestRemovingEarlierFieldCardDoesNotRevealSurvivorsAsNewPlacements(t *testing.T) {
	player := &model.Player{ID: "p1"}
	for _, id := range []string{"removed", "kept"} {
		player.Field = append(player.Field, &model.FieldCard{
			Card: model.Card{ID: id, Name: "圣盾"}, OwnerID: player.ID, Mode: model.FieldEffect,
		})
	}
	before := publicTimelineField(player)
	player.Field = player.Field[1:]
	deltas := diffFieldCardDeltas(player.ID, "", before, publicTimelineField(player), "")
	if len(deltas) != 1 || deltas[0].Type != "field_card_removed" || deltas[0].FieldCard.Card.ID != "removed" {
		t.Fatalf("removing one card generated spurious reveals: %+v", deltas)
	}
}
