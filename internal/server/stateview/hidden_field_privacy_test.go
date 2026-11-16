package stateview_test

import (
	"reflect"
	"testing"

	"starcup-engine/internal/model"
	"starcup-engine/internal/server/stateview"
)

func TestHiddenFieldCovers_OnlyHolderCanSeeIdentityAndType(t *testing.T) {
	for _, effect := range []model.EffectType{
		model.EffectMagicBowCharge, model.EffectSpiritCasterPower, model.EffectMoonDarkMoon,
		model.EffectButterflyCocoon, model.EffectElfBlessing, model.EffectSwordSoul,
	} {
		t.Run(string(effect), func(t *testing.T) {
			card := model.Card{ID: "private-real-card-uuid", Name: "秘密法术牌", Type: model.CardTypeMagic, Element: model.ElementWater, Faction: "咏", Damage: 3, Description: "秘密说明"}
			owner := &model.Player{ID: "holder", Field: []*model.FieldCard{{Card: card, Mode: model.FieldCover, Effect: effect, OwnerID: "holder", SourceID: "holder"}}}
			holder := stateview.BuildMaskedFieldForViewer(owner, owner.ID)
			if len(holder) != 1 || !reflect.DeepEqual(holder[0].Card, card) {
				t.Fatalf("holder must keep full cover identity: %+v", holder)
			}
			for _, viewerID := range []string{"teammate", "enemy", ""} {
				view := stateview.BuildMaskedFieldForViewer(owner, viewerID)
				if len(view) != 1 || view[0].Card.ID != "" || view[0].Card.Type != "" || view[0].Card.Element != "" || view[0].Card.Faction != "" || view[0].Card.Damage != 0 || view[0].Card.Name == card.Name || view[0].Card.Description == card.Description {
					t.Fatalf("viewer %q learned a hidden card attribute: %+v", viewerID, view)
				}
				if view[0].Mode != model.FieldCover || view[0].Effect != effect || view[0].OwnerID != owner.ID {
					t.Fatalf("public cover position/effect must remain visible: %+v", view[0])
				}
			}
			if !reflect.DeepEqual(owner.Field[0].Card, card) {
				t.Fatal("masking must not mutate the authoritative card")
			}
		})
	}
}

func TestPublicFieldEffects_KeepTheirRevealedCard(t *testing.T) {
	card := model.Card{ID: "public-shield", Name: "圣盾", Type: model.CardTypeMagic, Element: model.ElementWater}
	owner := &model.Player{ID: "holder", Field: []*model.FieldCard{{Card: card, Mode: model.FieldEffect, Effect: model.EffectShield, OwnerID: "holder"}}}
	view := stateview.BuildMaskedFieldForViewer(owner, "enemy")
	if len(view) != 1 || !reflect.DeepEqual(view[0].Card, card) {
		t.Fatalf("a revealed effect card must retain its public identity: %+v", view)
	}
}
