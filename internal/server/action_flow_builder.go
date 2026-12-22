package server

import (
	"fmt"
	"sort"
	"strings"

	"starcup-engine/internal/model"
)

type actionFlowEdgeMeta struct {
	CombatID string
}

type actionFlowBuilder struct {
	eventID             int64
	flow                ActionFlowDTO
	displayName         func(string, string) string
	actorSeen           map[string]bool
	nameByPlayerID      map[string]string
	targetHintsByActor  map[string][]string
	edgeIndexByID       map[string]int
	edgeMetaByID        map[string]actionFlowEdgeMeta
	nodeIndexByID       map[string]int
	skillNodeIndexByKey map[string]int
	nodeIndexByCause    map[string]int
	missileReveals      map[string]TimelineEvent
	latestEdgeID        string
	latestPendingEdgeID string
	nodeSeq             int
	edgeSeq             int
}

// A skill can resolve before the first action of the turn. Its cause gives
// those events a stable flow identity without inventing an engine action.
func timelineFlowID(event TimelineEvent) string {
	if event.NarrativeKind == "action_closed" {
		return ""
	}
	if event.ActionID != "" {
		return event.ActionID
	}
	cause := event.Cause
	if cause == nil || cause.ID == "" || cause.SkillID == "" || event.Hidden {
		return ""
	}
	// Merely asking for a choice or logging inside a skill does not activate it.
	if event.GameplayType == "skill_activated" || event.NarrativeKind == "skill_declared" ||
		event.NarrativeKind == "skill_resolved" || event.NarrativeKind == "skill_targets_confirmed" || len(event.Deltas) > 0 ||
		isCombatEffectKind(event.NarrativeKind) || hasResolvedSkillSettlement(event) ||
		(event.VisualKind == "card" && len(event.Cards) > 0) {
		return "skill-cause:" + cause.ID
	}
	return ""
}

func hasResolvedSkillSettlement(event TimelineEvent) bool {
	s := event.Settlement
	return !event.Hidden && s != nil && s.Status == "resolved" && s.TargetID != "" &&
		(s.Kind == "draw" || s.Kind == "damage")
}

func buildLiveActionFlows(history []TimelineEvent, event TimelineEvent, displayName func(string, string) string) []ActionFlowDTO {
	flowID := timelineFlowID(event)
	if flowID == "" {
		return nil
	}
	events := make([]TimelineEvent, 0, len(history)+1)
	for _, item := range history {
		if timelineFlowID(item) == flowID {
			events = append(events, item)
		}
	}
	events = append(events, event)
	flow := buildActionFlow(events, displayName)
	if flow == nil {
		return nil
	}
	return []ActionFlowDTO{*flow}
}

func buildReplayActionFlows(events []TimelineEvent, displayName func(string, string) string) []ActionFlowDTO {
	type actionGroup struct {
		firstID int64
		events  []TimelineEvent
	}

	groupByAction := map[string]*actionGroup{}
	order := make([]string, 0)
	for _, event := range events {
		flowID := timelineFlowID(event)
		if flowID == "" {
			continue
		}
		group := groupByAction[flowID]
		if group == nil {
			group = &actionGroup{firstID: event.EventID}
			groupByAction[flowID] = group
			order = append(order, flowID)
		}
		if group.firstID == 0 || event.EventID < group.firstID {
			group.firstID = event.EventID
		}
		group.events = append(group.events, event)
	}

	sort.SliceStable(order, func(i, j int) bool {
		return groupByAction[order[i]].firstID < groupByAction[order[j]].firstID
	})

	flows := make([]ActionFlowDTO, 0, len(order))
	for _, actionID := range order {
		flow := buildActionFlow(groupByAction[actionID].events, displayName)
		if flow != nil {
			flows = append(flows, *flow)
		}
	}
	return flows
}

func buildActionFlow(events []TimelineEvent, displayName func(string, string) string) *ActionFlowDTO {
	if len(events) == 0 {
		return nil
	}
	sort.SliceStable(events, func(i, j int) bool {
		return events[i].EventID < events[j].EventID
	})

	flowID := timelineFlowID(events[0])
	if flowID == "" {
		return nil
	}

	builder := &actionFlowBuilder{
		flow: ActionFlowDTO{
			FlowID:     flowID,
			ActionID:   events[0].ActionID,
			ActionType: "unknown",
		},
		displayName:         displayName,
		actorSeen:           map[string]bool{},
		missileReveals:      map[string]TimelineEvent{},
		nameByPlayerID:      map[string]string{},
		targetHintsByActor:  map[string][]string{},
		edgeIndexByID:       map[string]int{},
		edgeMetaByID:        map[string]actionFlowEdgeMeta{},
		nodeIndexByID:       map[string]int{},
		skillNodeIndexByKey: map[string]int{},
		nodeIndexByCause:    map[string]int{},
	}

	resolveLegacyCounterRecipients(events)
	for _, event := range events {
		builder.rememberEventMetadata(event)
	}
	for _, event := range events {
		builder.eventID = event.EventID
		builder.applyBackboneEvent(event)
	}
	for _, event := range events {
		builder.eventID = event.EventID
		builder.applySkillOrEffectEvent(event)
	}
	for _, event := range events {
		builder.eventID = event.EventID
		builder.applyExtraActionNodeEvent(event)
	}
	damageCountByCause := make(map[string]int)
	for _, event := range events {
		if event.Cause != nil && event.Settlement != nil && event.Settlement.Kind == "damage" {
			damageCountByCause[event.Cause.ID]++
		}
	}
	for _, event := range events {
		if event.Settlement == nil {
			continue
		}
		if event.Cause != nil {
			if index, ok := builder.nodeIndexByCause[event.Cause.ID]; ok {
				node := &builder.flow.Nodes[index]
				// A multi-target opening cannot borrow the last victim's result.
				// Per-target edges carry independent damage and treatment outcomes.
				if len(node.TargetUserIDs) <= 1 && damageCountByCause[event.Cause.ID] <= 1 {
					node.Settlement = mergeFlowSettlement(node.Settlement, event.Settlement)
				}
			}
		}
	}
	builder.attachPublicCardRecords(events)
	builder.ensureFallbackActionNode()
	builder.finalizeActors()
	builder.buildLogs()

	if len(builder.flow.Nodes) == 0 && len(builder.flow.Edges) == 0 {
		return nil
	}
	return &builder.flow
}

// Old card reveals did not contain the bounce target. Only a response or the
// following reflected combat confirms it; skill targets can be different.
func resolveLegacyCounterRecipients(events []TimelineEvent) {
	for i := range events {
		card := &events[i]
		if len(card.TargetUserIDs) != 0 || card.VisualKind != "card" || card.CardRole != "counter" || card.Hidden {
			continue
		}
		var legacyCue *TimelineEvent
		for j := i + 1; j < len(events); j++ {
			next := &events[j]
			if next.VisualKind == "card" && next.CardRole == "counter" {
				break
			}
			if next.NarrativeKind == "combat_response" {
				if next.CardRole != "counter" || (card.CombatID != "" && next.CombatID != card.CombatID) {
					break
				}
				if next.ActorUserID == card.ActorUserID {
					card.TargetUserIDs = next.TargetUserIDs
					break
				}
				// Old delegated counter cues described the incoming attack.
				legacyCue = next
			}
			if next.NarrativeKind == "combat_declared" {
				if next.ActorUserID == card.ActorUserID && len(next.TargetUserIDs) == 1 && len(next.Cards) == 0 {
					card.TargetUserIDs = next.TargetUserIDs
					if legacyCue != nil {
						legacyCue.ActorUserID = card.ActorUserID
						legacyCue.ActorName = card.ActorName
						legacyCue.TargetUserIDs = next.TargetUserIDs
						legacyCue.TargetName = next.TargetName
					}
				}
				break
			}
		}
	}
}

func (b *actionFlowBuilder) rememberEventMetadata(event TimelineEvent) {
	if event.NarrativeWindowID != "" && b.flow.NarrativeWindowID == "" {
		b.flow.NarrativeWindowID = event.NarrativeWindowID
	}
	if event.ActorUserID != "" && b.flow.ActorUserID == "" {
		b.flow.ActorUserID = event.ActorUserID
	}
	if nextActionType := normalizeFlowActionType(event); b.flow.ActionType == "unknown" && nextActionType != "unknown" {
		b.flow.ActionType = nextActionType
	}

	b.rememberName(event.ActorUserID, event.ActorName)
	if len(event.TargetUserIDs) == 1 {
		b.rememberName(event.TargetUserIDs[0], event.TargetName)
	}
	b.addActor(event.ActorUserID)
	for _, targetID := range event.TargetUserIDs {
		b.addActor(targetID)
	}
	// 只以自己为目标的事件（剑魂守护、佯攻等自身技能）不改写目标提示：否则同一行动里
	// 不带目标的出牌事件会落到“自己 → 自己”的边上，边编号随事件到达而错位，前端重复画节点。
	if event.ActorUserID != "" && len(event.TargetUserIDs) > 0 && !isExtraActionFlowEvent(event) && !targetsOnlySelf(event) {
		b.targetHintsByActor[event.ActorUserID] = uniqueFlowStrings(event.TargetUserIDs)
	}
}

func (b *actionFlowBuilder) applyBackboneEvent(event TimelineEvent) {
	if result := event.Settlement; result != nil {
		// Non-damage draws (buying, skill rewards) are not damage settlement.
		if result.Kind == "draw" && result.DamageType == "" {
			return
		}
		edgeID := b.findSettlementEdge(result, event.CombatID)
		// Each resolved damage is a separate occurrence, including repeated hits
		// from the same skill to the same target. A later draw updates that hit.
		if result.Kind == "damage" && edgeID != "" {
			if edge := b.edgeByID(edgeID); edge != nil && edge.Settlement != nil && edge.Settlement.FinalDamage != nil {
				edgeID = ""
			}
		}
		if edgeID == "" && result.Kind != "damage" {
			return
		}
		if edgeID == "" {
			edgeID = b.addEdge(result.SourceID, result.TargetID, "take", event.CombatID)
		}
		b.updateEdge(edgeID, func(edge *ActionFlowEdgeDTO) {
			edge.Settlement = mergeFlowSettlement(edge.Settlement, result)
			if result.Kind == "damage" && strings.EqualFold(result.DamageType, "attack") && edge.Phase == "take" {
				attackID := b.findAttackEdge(result.SourceID, result.TargetID, event.CombatID)
				if attack := b.edgeByID(attackID); attack != nil && attack.Outcome != "miss" {
					// Only pair the first damage of this combat with its attack.
					paired := false
					for _, other := range b.flow.Edges {
						if other.VerdictEdgeID == attackID {
							paired = true
							break
						}
					}
					if !paired {
						edge.VerdictEdgeID = attackID
						attack.Outcome = "hit"
					}
				}
			}
			if result.Kind == "damage" {
				edge.Outcome = "hit"
			}
			edge.DamageType = result.DamageType
			if result.FinalDamage != nil {
				edge.Damage = *result.FinalDamage
			}
		})
		return
	}

	kind := strings.TrimSpace(event.NarrativeKind)
	visualKind := strings.TrimSpace(event.VisualKind)
	cardRole := normalizeFlowPhase(firstNonEmptyString(event.CardRole, event.ActionType))

	switch {
	case kind == "action_started":
		if event.ActorUserID != "" && b.flow.ActorUserID == "" {
			b.flow.ActorUserID = event.ActorUserID
		}
		return
	case kind == "combat_declared" || kind == "combat_response":
		phase := cardRole
		if phase == "" || phase == "unknown" {
			if kind == "combat_declared" {
				phase = "attack"
			} else {
				phase = normalizeFlowPhase(event.CuePhase)
			}
		}
		if phase == "" || phase == "unknown" {
			phase = "counter"
		}
		for _, targetID := range event.TargetUserIDs {
			if phase == "missile" || phase == "missile_end" || phase == "defend" || phase == "shield" {
				// Missile responses have no attack hit test. Close just the live
				// hop whose recipient is making this public response.
				for i := len(b.flow.Edges) - 1; i >= 0; i-- {
					hop := &b.flow.Edges[i]
					if hop.Phase != "missile" {
						continue
					}
					if hop.Outcome == "pending" && hop.ToUserID == event.ActorUserID {
						switch phase {
						case "missile":
							hop.Outcome = "passed"
						case "missile_end":
							hop.Outcome = "ended"
						case "defend", "shield":
							if hop.FromUserID == targetID {
								hop.Outcome, hop.OutcomeReason = "blocked", phase
							}
						}
					}
					break
				}
			}
			if phase == "missile" || phase == "missile_end" {
				// The actual recipient is known after the direction or pass resolves. Each
				// hop is independent even if both seats appeared earlier in this chain.
				edgeID := b.addEdge(event.ActorUserID, targetID, phase, event.CombatID)
				if edge := b.edgeByID(edgeID); edge != nil {
					edge.MissilePower = event.MissilePower
				}
				if reveal, ok := b.missileReveals[event.ActorUserID]; ok {
					b.attachCardsToEdge(edgeID, reveal.EventID, reveal.Cards)
					delete(b.missileReveals, event.ActorUserID)
				}
				continue
			}
			edgeID := b.ensureEdge(event.ActorUserID, targetID, phase, event.CombatID)
			// 宣言带的攻击牌只在边上没有真实出牌时补上（技能视为的虚拟攻击：圣屑飓暴、多重射击）
			if kind == "combat_declared" && len(event.Cards) > 0 {
				if edge := b.edgeByID(edgeID); edge != nil && len(edge.Cards) == 0 {
					b.attachCardsToEdge(edgeID, event.EventID, event.Cards)
				}
			}
		}
		return
	case publicFlowCardEvent(event) && visualKind == "card" && len(event.Cards) > 0:
		b.applyCardEvent(event, cardRole)
		return
	case kind == "damage_dealt":
		b.applyDamageEvent(event)
		return
	case event.EffectType == "attack_miss" || event.EffectType == "attack_hit":
		b.applyAttackVerdict(event)
		return
	}
}

func (b *actionFlowBuilder) applySkillOrEffectEvent(event TimelineEvent) {
	if event.EffectType == "attack_hit" || event.EffectType == "attack_miss" {
		return
	}
	kind := strings.TrimSpace(event.NarrativeKind)
	visualKind := strings.TrimSpace(event.VisualKind)

	// 带技能因果的事件：宣言、结算与状态变化都并入该因果的技能节点，不再单独生成“效果”节点。
	// 只有真正的结果才建节点——技能事件本身、公开状态变化、战斗语义结果；
	// 技能推出的询问（玩家可能拒绝）或因果内其他技能的事件走原有路径。
	if cause := event.Cause; cause != nil && cause.SkillID != "" && (event.SkillID == "" || event.SkillID == cause.SkillID) &&
		(event.SkillID == cause.SkillID || len(event.Deltas) > 0 || isCombatEffectKind(kind) || hasResolvedSkillSettlement(event)) {
		index := b.ensureCauseNode(event)
		if index < 0 {
			return
		}
		node := &b.flow.Nodes[index]
		if len(event.Deltas) > 0 {
			node.Deltas = append(node.Deltas, event.Deltas...)
		}
		if isCombatEffectKind(kind) {
			node.Effects = append(node.Effects, ActionFlowEffectDTO{
				Kind:         kind,
				Summary:      event.Summary,
				TargetIDs:    uniqueFlowStrings(event.TargetUserIDs),
				DamageBefore: event.DamageBefore,
				DamageAfter:  event.DamageAfter,
			})
		}
		return
	}

	// 技能因果下公开展示的牌（圣屑飓暴弃2张同系并展示、沉沦协奏曲展示弃牌…）：
	// 挂到该技能节点上，战斗链据此把牌面画出来。暗弃 / 盖放（Hidden）不展示。
	if cause := event.Cause; cause != nil && cause.SkillID != "" && visualKind == "card" && publicFlowCardEvent(event) && len(event.Cards) > 0 {
		if index := b.ensureCauseNode(event); index >= 0 {
			node := &b.flow.Nodes[index]
			node.Cards = append(node.Cards, cloneFlowCards(event.Cards)...)
		}
	}

	switch {
	case strings.HasPrefix(kind, "skill") || event.GameplayType == "skill_activated" || visualKind == "skill_token":
		b.applySkillEvent(event)
		return
	case kind == "field_effect_applied" || kind == "field_effect_removed" || visualKind == "effect_token":
		b.applyEffectEvent(event)
		return
	}
}

func (b *actionFlowBuilder) applyExtraActionNodeEvent(event TimelineEvent) {
	if isExtraActionFlowEvent(event) {
		b.applyExtraActionEvent(event)
	}
}

func (b *actionFlowBuilder) applyCardEvent(event TimelineEvent, phase string) {
	if phase == "missile" || (phase == "magic" && firstCardName(event.Cards) == "魔弹") {
		b.missileReveals[event.ActorUserID] = event
		return
	}
	if isCombatFlowPhase(phase) || phase == "magic" {
		targets := b.targetsForCardEvent(event, phase)
		for _, targetID := range targets {
			edgeID := b.ensureEdge(event.ActorUserID, targetID, phase, event.CombatID)
			if edgeID == "" {
				continue
			}
			b.attachCardsToEdge(edgeID, event.EventID, event.Cards)
			nodeID := b.addNode(ActionFlowNodeDTO{
				Kind:          "card",
				ActorUserID:   event.ActorUserID,
				TargetUserIDs: []string{targetID},
				EventID:       event.EventID,
				AnchorEdgeID:  edgeID,
				Cards:         cloneFlowCards(event.Cards),
				Label:         firstCardName(event.Cards),
			})
			b.attachNodeToEdge(edgeID, nodeID)
		}
		if len(targets) == 0 {
			b.addNode(ActionFlowNodeDTO{
				Kind:        "card",
				ActorUserID: event.ActorUserID,
				EventID:     event.EventID,
				Cards:       cloneFlowCards(event.Cards),
				Label:       firstCardName(event.Cards),
			})
		}
		return
	}

	if phase == "field_effect" {
		targets := b.targetsForCardEvent(event, "effect")
		anchorEdgeID := ""
		if len(targets) > 0 {
			anchorEdgeID = b.ensureEdge(event.ActorUserID, targets[0], "effect", event.CombatID)
			b.attachCardsToEdge(anchorEdgeID, event.EventID, event.Cards)
		}
		nodeID := b.addNode(ActionFlowNodeDTO{
			Kind:          "effect",
			ActorUserID:   event.ActorUserID,
			TargetUserIDs: targets,
			EventID:       event.EventID,
			AnchorEdgeID:  anchorEdgeID,
			Cards:         cloneFlowCards(event.Cards),
			Label:         firstCardName(event.Cards),
			Outcome:       "resolved",
		})
		b.attachNodeToEdge(anchorEdgeID, nodeID)
	}
}

func (b *actionFlowBuilder) applySkillEvent(event TimelineEvent) {
	targets := uniqueFlowStrings(event.TargetUserIDs)
	anchorEdgeID := ""
	if b.flow.ActionType == "skill" && event.ActorUserID != "" && len(targets) > 0 {
		anchorEdgeID = b.ensureEdge(event.ActorUserID, targets[0], "skill", event.CombatID)
	} else {
		anchorEdgeID = b.findSkillTriggerEdge(event, targets)
	}
	// The combat that triggered a legacy skill need not share its recipient.
	// Keep its anchor for the journal without turning it into a cast target.
	key := actionFlowSkillNodeKey(event, targets, anchorEdgeID)
	if index, ok := b.skillNodeIndexByKey[key]; ok && index >= 0 && index < len(b.flow.Nodes) {
		node := &b.flow.Nodes[index]
		if node.EventID == 0 {
			node.EventID = event.EventID
		}
		if node.AnchorEdgeID == "" {
			node.AnchorEdgeID = anchorEdgeID
		}
		if node.SkillID == "" {
			node.SkillID = event.SkillID
		}
		if node.SkillName == "" {
			node.SkillName = firstNonEmptyString(event.SkillName, event.Summary)
		}
		if node.Label == "" {
			node.Label = firstNonEmptyString(event.SkillName, event.Summary, "技能")
		}
		if len(node.TargetUserIDs) == 0 {
			node.TargetUserIDs = targets
		}
		b.attachNodeToEdge(anchorEdgeID, node.ID)
		return
	}
	nodeID := b.addNode(ActionFlowNodeDTO{
		Kind:          "skill",
		ActorUserID:   event.ActorUserID,
		TargetUserIDs: targets,
		EventID:       event.EventID,
		AnchorEdgeID:  anchorEdgeID,
		SkillID:       event.SkillID,
		SkillName:     firstNonEmptyString(event.SkillName, event.Summary),
		EffectText:    event.EffectText,
		Outcome:       "resolved",
		Label:         firstNonEmptyString(event.SkillName, event.Summary, "技能"),
	})
	if index, ok := b.nodeIndexByID[nodeID]; ok {
		b.skillNodeIndexByKey[key] = index
	}
	b.attachNodeToEdge(anchorEdgeID, nodeID)
}

func isCombatEffectKind(kind string) bool {
	switch kind {
	case "attack_redirected", "attack_taken_over", "damage_modified", "damage_prevented":
		return true
	}
	return false
}

// ensureCauseNode 返回（必要时创建）事件因果对应的技能节点下标。
// 同一因果只有一个节点：主动技的宣言与结算、hook 内生效的被动技都落在这里，
// 被动技即使没有显式 skill_activated 事件也会因为带因果的状态变化而出现。
func (b *actionFlowBuilder) ensureCauseNode(event TimelineEvent) int {
	cause := event.Cause
	isSkillEvent := event.SkillID != "" && event.SkillID == cause.SkillID
	targets := []string{}
	// Declared targets have already passed engine validation. Later costs,
	// recoil and draws under the same cause are results, not new recipients.
	confirmed := event.NarrativeKind == "skill_targets_confirmed" ||
		event.NarrativeKind == "skill_declared" && len(event.TargetUserIDs) > 0
	index, exists := b.nodeIndexByCause[cause.ID]
	previouslyConfirmed := exists && b.flow.Nodes[index].TargetsConfirmed
	if confirmed {
		targets = uniqueFlowStrings(event.TargetUserIDs)
	} else if !previouslyConfirmed && isSkillEvent {
		targets = uniqueFlowStrings(event.TargetUserIDs)
	} else if !previouslyConfirmed && hasResolvedSkillSettlement(event) {
		// Multi-step choices may resolve after the opening. The server now knows
		// who actually received the damage/draw, including fully resisted damage.
		targets = []string{event.Settlement.TargetID}
	}
	if exists {
		node := &b.flow.Nodes[index]
		if confirmed {
			node.TargetsConfirmed = true
			for _, id := range targets {
				b.addActor(id)
			}
			node.TargetUserIDs = targets
			node.GroupTargets = event.GroupTargets || len(targets) > 1
		}
		if isSkillEvent {
			if event.Timing != "" {
				node.Timing = event.Timing
			}
			if node.EffectText == "" {
				node.EffectText = event.EffectText
			}
			if node.EventID == 0 {
				node.EventID = event.EventID
			}
		}
		for _, id := range targets {
			if !containsFlowString(node.TargetUserIDs, id) {
				node.TargetUserIDs = append(node.TargetUserIDs, id)
				b.addActor(id)
			}
		}
		return index
	}
	ownerID := firstNonEmptyString(cause.OwnerID, event.ActorUserID)
	skillName := firstNonEmptyString(cause.SkillName, event.SkillName, cause.SkillID)
	anchorEdgeID := ""
	if b.flow.ActionType == "skill" && ownerID != "" && len(targets) > 0 {
		anchorEdgeID = b.ensureEdge(ownerID, targets[0], "skill", event.CombatID)
	} else {
		anchorEdgeID = b.findSkillTriggerEdge(TimelineEvent{ActorUserID: ownerID, CombatID: event.CombatID}, targets)
	}
	node := ActionFlowNodeDTO{
		Kind:             "skill",
		ActorUserID:      ownerID,
		TargetUserIDs:    targets,
		AnchorEdgeID:     anchorEdgeID,
		SkillID:          cause.SkillID,
		SkillName:        skillName,
		Outcome:          "resolved",
		Label:            firstNonEmptyString(skillName, "技能"),
		CauseID:          cause.ID,
		TargetsConfirmed: confirmed,
		GroupTargets:     event.GroupTargets || len(targets) > 1,
		ParentCauseID:    cause.ParentID,
		OriginCauseID:    cause.OriginID,
	}
	if isSkillEvent {
		node.Timing = event.Timing
		node.EventID = event.EventID
		node.EffectText = event.EffectText
	}
	nodeID := b.addNode(node)
	index = b.nodeIndexByID[nodeID]
	b.nodeIndexByCause[cause.ID] = index
	b.attachNodeToEdge(anchorEdgeID, nodeID)
	return index
}

func actionFlowSkillNodeKey(event TimelineEvent, targets []string, anchorEdgeID string) string {
	sortedTargets := append([]string{}, uniqueFlowStrings(targets)...)
	sort.Strings(sortedTargets)
	skillKey := firstNonEmptyString(event.SkillID, event.SkillName, event.Summary, "技能")
	return strings.Join([]string{
		strings.TrimSpace(event.ActorUserID),
		strings.TrimSpace(skillKey),
		strings.TrimSpace(anchorEdgeID),
		strings.Join(sortedTargets, ","),
	}, "|")
}

func (b *actionFlowBuilder) findSkillTriggerEdge(event TimelineEvent, targets []string) string {
	targets = uniqueFlowStrings(targets)
	if len(targets) == 0 {
		targets = uniqueFlowStrings(b.targetHintsByActor[event.ActorUserID])
	}

	if event.ActorUserID != "" && len(targets) > 0 {
		for _, phase := range preferredSkillAnchorPhases(b.flow.ActionType) {
			if edgeID := b.findEdgeByActorTargetsPhase(event.ActorUserID, targets, phase, event.CombatID); edgeID != "" {
				return edgeID
			}
		}
		for _, phase := range []string{"attack", "counter", "magic", "effect"} {
			if edgeID := b.findEdgeByActorTargetsPhase(event.ActorUserID, targets, phase, event.CombatID); edgeID != "" {
				return edgeID
			}
		}
	}

	if event.CombatID != "" && event.ActorUserID != "" {
		for _, phase := range []string{"attack", "counter", "magic", "effect"} {
			if edgeID := b.findEdgeByActorPhase(event.ActorUserID, phase, event.CombatID); edgeID != "" {
				return edgeID
			}
		}
	}

	return b.findAnchorEdge(event.ActorUserID, targets, event.CombatID)
}

func preferredSkillAnchorPhases(actionType string) []string {
	switch normalizeFlowPhase(actionType) {
	case "attack":
		return []string{"attack", "counter"}
	case "magic":
		return []string{"magic", "effect"}
	case "special":
		return []string{"effect", "skill"}
	default:
		return []string{"attack", "counter", "magic", "effect"}
	}
}

func (b *actionFlowBuilder) applyEffectEvent(event TimelineEvent) {
	targets := uniqueFlowStrings(event.TargetUserIDs)
	// 只作用于自身的场上效果（剑魂盖牌等）由对应技能节点展示结果；没有自身边可挂时
	// 不退回“最近的边”，否则会把“剑魂”标签写到别人的承受边上。
	if targetsOnlySelf(event) && b.findEdgeForResolution(event.ActorUserID, event.ActorUserID, event.CombatID) == "" {
		return
	}
	anchorEdgeID := b.findAnchorEdge(event.ActorUserID, targets, event.CombatID)
	if anchorEdgeID == "" && event.ActorUserID != "" && len(targets) > 0 && (b.flow.ActionType == "skill" || b.flow.ActionType == "magic") {
		anchorEdgeID = b.ensureEdge(event.ActorUserID, targets[0], "effect", event.CombatID)
	}
	if anchorEdgeID != "" {
		b.updateEdge(anchorEdgeID, func(edge *ActionFlowEdgeDTO) {
			if edge.Outcome == "" || edge.Outcome == "pending" {
				edge.Outcome = "resolved"
			}
			if edge.Label == "" {
				edge.Label = firstNonEmptyString(timelineEventFieldCardName(event), event.Summary, event.EffectType)
			}
		})
		return
	}
	label := firstNonEmptyString(timelineEventFieldCardName(event), event.Summary, event.EffectType)
	if label == "" {
		// 无名称、无归属的状态变化（如规则结算的资源差值）不构成可读的步骤；差值仍随事件下发。
		return
	}
	effectNode := ActionFlowNodeDTO{
		Kind:          "effect",
		ActorUserID:   event.ActorUserID,
		TargetUserIDs: targets,
		EventID:       event.EventID,
		AnchorEdgeID:  anchorEdgeID,
		Outcome:       "resolved",
		Label:         label,
	}
	// 带上效果牌（虚弱 / 中毒的牌面），战斗链据此画卡面
	if event.FieldCard != nil && event.FieldCard.Card.Name != "" {
		effectNode.Cards = []model.Card{event.FieldCard.Card}
	}
	nodeID := b.addNode(effectNode)
	b.attachNodeToEdge(anchorEdgeID, nodeID)
}

func (b *actionFlowBuilder) applyDamageEvent(event TimelineEvent) {
	targets := uniqueFlowStrings(event.TargetUserIDs)
	if len(targets) == 0 {
		return
	}
	for _, targetID := range targets {
		edgeID := b.findSettlementEdge(&model.SettlementResult{
			SourceID: event.ActorUserID, TargetID: targetID, DamageType: event.DamageType,
		}, event.CombatID)
		if edgeID == "" {
			edgeID = b.ensureEdge(event.ActorUserID, targetID, "take", event.CombatID)
		}
		b.updateEdge(edgeID, func(edge *ActionFlowEdgeDTO) {
			edge.Damage = event.Damage
			edge.DamageType = event.DamageType
			edge.Outcome = "hit"
		})
	}
}

// findAttackEdge follows the combat declaration back to the actual played
// card. A counter is revealed under the incoming combat before its own combat
// begins, so its following empty declaration has the new combat identity.
func (b *actionFlowBuilder) findAttackEdge(source, target, combatID string) string {
	for i := len(b.flow.Edges) - 1; i >= 0; i-- {
		edge := b.flow.Edges[i]
		if edge.FromUserID != source || edge.ToUserID != target || (edge.Phase != "attack" && edge.Phase != "counter") {
			continue
		}
		id := b.edgeMetaByID[edge.ID].CombatID
		if combatID != "" && id != "" && id != combatID {
			continue
		}
		if edge.Phase == "attack" && len(edge.Cards) == 0 {
			for j := i - 1; j >= 0; j-- {
				prior := b.flow.Edges[j]
				if prior.Phase != "attack" && prior.Phase != "counter" {
					continue
				}
				if prior.Phase == "counter" && prior.FromUserID == source && prior.ToUserID == target {
					return prior.ID
				}
				break
			}
		}
		return edge.ID
	}
	return ""
}

func (b *actionFlowBuilder) applyAttackVerdict(event TimelineEvent) {
	for _, target := range uniqueFlowStrings(event.TargetUserIDs) {
		id := b.findAttackEdge(event.ActorUserID, target, event.CombatID)
		if id == "" {
			continue
		}
		b.updateEdge(id, func(edge *ActionFlowEdgeDTO) {
			edge.Outcome, edge.OutcomeReason = "hit", event.Reason
			if event.EffectType == "attack_miss" {
				edge.Outcome, edge.Label = "miss", "未命中"
			}
		})
	}
}

func (b *actionFlowBuilder) applyExtraActionEvent(event TimelineEvent) {
	label := firstNonEmptyString(event.Summary, event.ExtraActionType, "额外行动")
	if event.ExtraActionElement != "" {
		label = fmt.Sprintf("%s %s", label, event.ExtraActionElement)
	}
	detail := extraActionDetailText(event)
	if b.mergeExtraActionIntoSkillNode(event, detail) {
		return
	}
	b.addNode(ActionFlowNodeDTO{
		Kind:        "extra_action",
		ActorUserID: event.ActorUserID,
		EventID:     event.EventID,
		EffectText:  detail,
		Label:       label,
		Outcome:     "resolved",
	})
}

func (b *actionFlowBuilder) mergeExtraActionIntoSkillNode(event TimelineEvent, detail string) bool {
	sourceName := strings.TrimSpace(event.Summary)
	if sourceName == "" || event.ActorUserID == "" {
		return false
	}
	for index := len(b.flow.Nodes) - 1; index >= 0; index-- {
		node := &b.flow.Nodes[index]
		if node.Kind != "skill" || node.ActorUserID != event.ActorUserID {
			continue
		}
		if !skillNodeMatchesExtraActionSource(*node, sourceName) {
			continue
		}
		node.EffectText = appendFlowDetail(node.EffectText, detail)
		if node.Label == "" {
			node.Label = firstNonEmptyString(node.SkillName, sourceName)
		}
		return true
	}
	return false
}

func (b *actionFlowBuilder) targetsForCardEvent(event TimelineEvent, phase string) []string {
	targets := uniqueFlowStrings(event.TargetUserIDs)
	if len(targets) > 0 {
		return targets
	}
	if edgeID := b.findEdgeByActorPhase(event.ActorUserID, phase, event.CombatID); edgeID != "" {
		edge := b.edgeByID(edgeID)
		if edge != nil && edge.ToUserID != "" {
			return []string{edge.ToUserID}
		}
	}
	if phase == "counter" {
		return nil
	}
	if hints := b.targetHintsByActor[event.ActorUserID]; len(hints) > 0 {
		return append([]string{}, hints...)
	}
	return nil
}

func (b *actionFlowBuilder) ensureEdge(fromUserID, toUserID, phase, combatID string) string {
	fromUserID = strings.TrimSpace(fromUserID)
	toUserID = strings.TrimSpace(toUserID)
	phase = normalizeFlowPhase(phase)
	if fromUserID == "" || toUserID == "" || phase == "" || phase == "unknown" {
		return ""
	}
	if edgeID := b.findEdge(fromUserID, toUserID, phase, combatID); edgeID != "" {
		// The first public play can precede assignment of its combat ID.
		// Bind it on declaration so a later hop between the same seats starts a new edge.
		if combatID != "" && b.edgeMetaByID[edgeID].CombatID == "" {
			b.edgeMetaByID[edgeID] = actionFlowEdgeMeta{CombatID: combatID}
			b.edgeByID(edgeID).CombatID = combatID
		}
		b.latestEdgeID = edgeID
		if edge := b.edgeByID(edgeID); edge != nil && edge.Outcome == "pending" {
			b.latestPendingEdgeID = edgeID
		}
		return edgeID
	}
	return b.addEdge(fromUserID, toUserID, phase, combatID)
}

func (b *actionFlowBuilder) addEdge(fromUserID, toUserID, phase, combatID string) string {
	if fromUserID == "" || toUserID == "" {
		return ""
	}
	b.edgeSeq++
	edgeID := fmt.Sprintf("%s-edge-%d", b.flow.FlowID, b.edgeSeq)
	outcome := "pending"
	if phase == "defend" || phase == "shield" {
		outcome = "resolved"
	}
	edge := ActionFlowEdgeDTO{
		ID:         edgeID,
		EventID:    b.eventID,
		CombatID:   combatID,
		Order:      b.edgeSeq,
		FromUserID: fromUserID,
		ToUserID:   toUserID,
		Phase:      phase,
		Outcome:    outcome,
	}
	b.flow.Edges = append(b.flow.Edges, edge)
	b.edgeIndexByID[edgeID] = len(b.flow.Edges) - 1
	b.edgeMetaByID[edgeID] = actionFlowEdgeMeta{CombatID: combatID}
	b.latestEdgeID = edgeID
	if outcome == "pending" {
		b.latestPendingEdgeID = edgeID
	}
	b.addActor(fromUserID)
	b.addActor(toUserID)
	return edgeID
}

// Structured results carry their actual participants. They must never fall
// back to an unrelated pending edge, as narrative-only legacy events may do.
func (b *actionFlowBuilder) findSettlementEdge(result *model.SettlementResult, combatID string) string {
	sourceID, targetID := result.SourceID, result.TargetID
	for i := len(b.flow.Edges) - 1; i >= 0; i-- {
		edge := b.flow.Edges[i]
		if edge.FromUserID != sourceID || edge.ToUserID != targetID {
			continue
		}
		if edge.Outcome == "miss" || (strings.EqualFold(result.DamageType, "magic") && (edge.Phase == "attack" || edge.Phase == "counter")) {
			continue
		}
		meta := b.edgeMetaByID[edge.ID]
		if combatID == "" || meta.CombatID == "" || meta.CombatID == combatID {
			return edge.ID
		}
	}
	return ""
}

func (b *actionFlowBuilder) findEdge(fromUserID, toUserID, phase, combatID string) string {
	for i := len(b.flow.Edges) - 1; i >= 0; i-- {
		edge := b.flow.Edges[i]
		if edge.FromUserID != fromUserID || edge.ToUserID != toUserID || edge.Phase != phase {
			continue
		}
		meta := b.edgeMetaByID[edge.ID]
		if combatID == "" || meta.CombatID == "" || meta.CombatID == combatID {
			return edge.ID
		}
	}
	return ""
}

func (b *actionFlowBuilder) findEdgeByActorPhase(actorID, phase, combatID string) string {
	for i := len(b.flow.Edges) - 1; i >= 0; i-- {
		edge := b.flow.Edges[i]
		if edge.FromUserID != actorID || edge.Phase != phase {
			continue
		}
		meta := b.edgeMetaByID[edge.ID]
		if combatID == "" || meta.CombatID == "" || meta.CombatID == combatID {
			return edge.ID
		}
	}
	return ""
}

func (b *actionFlowBuilder) findEdgeByActorTargetsPhase(actorID string, targetIDs []string, phase, combatID string) string {
	targetSet := map[string]bool{}
	for _, targetID := range uniqueFlowStrings(targetIDs) {
		targetSet[targetID] = true
	}
	if actorID == "" || len(targetSet) == 0 {
		return ""
	}
	for i := len(b.flow.Edges) - 1; i >= 0; i-- {
		edge := b.flow.Edges[i]
		if edge.FromUserID != actorID || !targetSet[edge.ToUserID] || edge.Phase != phase {
			continue
		}
		meta := b.edgeMetaByID[edge.ID]
		if combatID == "" || meta.CombatID == "" || meta.CombatID == combatID {
			return edge.ID
		}
	}
	return ""
}

func (b *actionFlowBuilder) findEdgeForResolution(actorID, targetID, combatID string) string {
	if combatID != "" {
		for i := len(b.flow.Edges) - 1; i >= 0; i-- {
			edge := b.flow.Edges[i]
			if edge.FromUserID == actorID && edge.ToUserID == targetID && b.edgeMetaByID[edge.ID].CombatID == combatID {
				return edge.ID
			}
		}
	}
	for i := len(b.flow.Edges) - 1; i >= 0; i-- {
		edge := b.flow.Edges[i]
		if edge.FromUserID == actorID && edge.ToUserID == targetID {
			return edge.ID
		}
	}
	if b.latestPendingEdgeID != "" {
		return b.latestPendingEdgeID
	}
	return b.latestEdgeID
}

func (b *actionFlowBuilder) findAnchorEdge(actorID string, targetIDs []string, combatID string) string {
	if actorID != "" {
		for _, targetID := range targetIDs {
			if edgeID := b.findEdgeForResolution(actorID, targetID, combatID); edgeID != "" {
				return edgeID
			}
		}
	}
	if b.latestPendingEdgeID != "" {
		return b.latestPendingEdgeID
	}
	return b.latestEdgeID
}

func (b *actionFlowBuilder) attachCardsToEdge(edgeID string, eventID int64, cards []model.Card) {
	if edgeID == "" || len(cards) == 0 {
		return
	}
	b.updateEdge(edgeID, func(edge *ActionFlowEdgeDTO) {
		if edge.CardEventID == 0 {
			edge.CardEventID = eventID
		}
		edge.Cards = appendUniqueFlowCards(edge.Cards, cards)
	})
}

func (b *actionFlowBuilder) addNode(node ActionFlowNodeDTO) string {
	b.nodeSeq++
	node.ID = fmt.Sprintf("%s-node-%d", b.flow.FlowID, b.nodeSeq)
	node.Order = b.nodeSeq
	node.TargetUserIDs = uniqueFlowStrings(node.TargetUserIDs)
	node.Cards = cloneFlowCards(node.Cards)
	b.flow.Nodes = append(b.flow.Nodes, node)
	b.nodeIndexByID[node.ID] = len(b.flow.Nodes) - 1
	b.addActor(node.ActorUserID)
	for _, targetID := range node.TargetUserIDs {
		b.addActor(targetID)
	}
	return node.ID
}

func (b *actionFlowBuilder) attachNodeToEdge(edgeID, nodeID string) {
	if edgeID == "" || nodeID == "" {
		return
	}
	b.updateEdge(edgeID, func(edge *ActionFlowEdgeDTO) {
		if !containsFlowString(edge.NodeIDs, nodeID) {
			edge.NodeIDs = append(edge.NodeIDs, nodeID)
		}
	})
	if nodeIndex, ok := b.nodeIndexByID[nodeID]; ok && b.flow.Nodes[nodeIndex].AnchorEdgeID == "" {
		b.flow.Nodes[nodeIndex].AnchorEdgeID = edgeID
	}
}

func (b *actionFlowBuilder) updateEdge(edgeID string, update func(*ActionFlowEdgeDTO)) {
	index, ok := b.edgeIndexByID[edgeID]
	if !ok || index < 0 || index >= len(b.flow.Edges) || update == nil {
		return
	}
	update(&b.flow.Edges[index])
}

func (b *actionFlowBuilder) edgeByID(edgeID string) *ActionFlowEdgeDTO {
	index, ok := b.edgeIndexByID[edgeID]
	if !ok || index < 0 || index >= len(b.flow.Edges) {
		return nil
	}
	return &b.flow.Edges[index]
}

func (b *actionFlowBuilder) ensureFallbackActionNode() {
	if len(b.flow.Nodes) > 0 || len(b.flow.Edges) > 0 || b.flow.ActorUserID == "" {
		return
	}
	// 占位节点用独立 ID，不占 node-1：流图每次都按当前事件重建，等真正的技能节点出现时
	// 它会排到 node-1。若占位也叫 node-1，前端按 ID 记"已显示"，就会把真正的技能节点当成
	// 已显示跳过，退回成一句"当前行动 · 技能 X"的文字框，进不了战斗链。
	node := ActionFlowNodeDTO{
		ID:          fmt.Sprintf("%s-node-pending", b.flow.FlowID),
		Kind:        "action",
		ActorUserID: b.flow.ActorUserID,
		Label:       actionTypeVerb(b.flow.ActionType),
		Outcome:     "pending",
	}
	b.flow.Nodes = append(b.flow.Nodes, node)
	b.nodeIndexByID[node.ID] = len(b.flow.Nodes) - 1
	b.addActor(node.ActorUserID)
}

func (b *actionFlowBuilder) addActor(playerID string) {
	playerID = strings.TrimSpace(playerID)
	if playerID == "" || b.actorSeen[playerID] {
		return
	}
	b.actorSeen[playerID] = true
	b.flow.Actors = append(b.flow.Actors, ActionFlowActorDTO{
		PlayerID: playerID,
		Order:    len(b.flow.Actors) + 1,
	})
}

func (b *actionFlowBuilder) rememberName(playerID, name string) {
	playerID = strings.TrimSpace(playerID)
	name = strings.TrimSpace(name)
	if playerID == "" || name == "" || b.nameByPlayerID[playerID] != "" {
		return
	}
	b.nameByPlayerID[playerID] = name
}

func (b *actionFlowBuilder) nameFor(playerID string) string {
	fallback := firstNonEmptyString(b.nameByPlayerID[playerID], playerID)
	if b.displayName != nil {
		return b.displayName(playerID, fallback)
	}
	return fallback
}

func (b *actionFlowBuilder) finalizeActors() {
	if b.flow.ActorUserID != "" {
		b.addActor(b.flow.ActorUserID)
	}
	for index := range b.flow.Actors {
		b.flow.Actors[index].Order = index + 1
	}
}

func (b *actionFlowBuilder) buildLogs() {
	type logCandidate struct {
		order int
		text  string
	}
	candidates := make([]logCandidate, 0, len(b.flow.Edges)+len(b.flow.Nodes))
	for _, edge := range b.flow.Edges {
		parts := []string{
			actionTypeVerb(edge.Phase),
			fmt.Sprintf("%s -> %s", b.nameFor(edge.FromUserID), b.nameFor(edge.ToUserID)),
		}
		if cardName := firstCardName(edge.Cards); cardName != "" {
			parts = append(parts, cardName)
		}
		if edge.Outcome == "miss" || edge.Label == "未命中" {
			parts = append(parts, "未命中")
		} else if edge.Damage > 0 {
			parts = append(parts, fmt.Sprintf("伤害: %d", edge.Damage))
		} else if edge.Outcome == "resolved" {
			parts = append(parts, "已结算")
		}
		candidates = append(candidates, logCandidate{
			order: edge.Order * 10,
			text:  strings.Join(parts, " | "),
		})
	}
	for _, node := range b.flow.Nodes {
		if node.Kind != "skill" && node.Kind != "extra_action" && node.Kind != "effect" {
			continue
		}
		if node.AnchorEdgeID != "" && node.Kind == "effect" {
			continue
		}
		verb := actionTypeVerb(node.Kind)
		label := firstNonEmptyString(node.SkillName, node.Label, node.EffectText)
		if label == "" {
			continue
		}
		actor := b.nameFor(node.ActorUserID)
		text := fmt.Sprintf("%s %s", verb, actor)
		if actor == "" {
			text = verb
		}
		text = strings.TrimSpace(text + "：" + label)
		candidates = append(candidates, logCandidate{
			order: 10000 + node.Order,
			text:  text,
		})
	}
	sort.SliceStable(candidates, func(i, j int) bool {
		return candidates[i].order < candidates[j].order
	})
	b.flow.Logs = make([]ActionFlowLogDTO, 0, len(candidates))
	for index, candidate := range candidates {
		b.flow.Logs = append(b.flow.Logs, ActionFlowLogDTO{
			Order: index + 1,
			Text:  candidate.text,
		})
	}
}

func targetsOnlySelf(event TimelineEvent) bool {
	targets := uniqueFlowStrings(event.TargetUserIDs)
	return len(targets) == 1 && targets[0] == event.ActorUserID
}

func isExtraActionFlowEvent(event TimelineEvent) bool {
	kind := strings.TrimSpace(event.NarrativeKind)
	return kind == "extra_action_granted" || strings.TrimSpace(event.ExtraActionType) != ""
}

func skillNodeMatchesExtraActionSource(node ActionFlowNodeDTO, sourceName string) bool {
	sourceName = strings.TrimSpace(sourceName)
	if sourceName == "" {
		return false
	}
	for _, candidate := range []string{node.SkillName, node.Label} {
		if strings.TrimSpace(candidate) == sourceName {
			return true
		}
	}
	return false
}

func appendFlowDetail(existing, detail string) string {
	existing = strings.TrimSpace(existing)
	detail = strings.TrimSpace(detail)
	if detail == "" || strings.Contains(existing, detail) {
		return existing
	}
	if existing == "" {
		return detail
	}
	return existing + "；" + detail
}

func extraActionDetailText(event TimelineEvent) string {
	actionText := extraActionTypeText(event.ExtraActionType)
	elementText := extraActionElementText(event.ExtraActionElement)
	return "额外+1" + elementText + actionText
}

func extraActionTypeText(value string) string {
	switch normalizeFlowPhase(value) {
	case "attack":
		return "攻击行动"
	case "magic":
		return "法术行动"
	case "special":
		return "特殊行动"
	case "", strings.ToLower(model.ExtraActionAny):
		return "行动"
	default:
		return "行动"
	}
}

func extraActionElementText(value string) string {
	switch model.Element(strings.TrimSpace(value)) {
	case model.ElementWater:
		return "水系"
	case model.ElementFire:
		return "火系"
	case model.ElementEarth:
		return "地系"
	case model.ElementWind:
		return "风系"
	case model.ElementThunder:
		return "雷系"
	case model.ElementLight:
		return "光系"
	case model.ElementDark:
		return "暗系"
	default:
		return ""
	}
}

func normalizeFlowActionType(event TimelineEvent) string {
	for _, raw := range []string{event.ActionType, event.CardRole} {
		switch normalizeFlowPhase(raw) {
		case "attack":
			return "attack"
		case "magic":
			return "magic"
		case "skill":
			return "skill"
		}
	}
	kind := strings.TrimSpace(event.NarrativeKind)
	if strings.HasPrefix(kind, "skill") {
		if event.ActionID != "" && strings.HasSuffix(strings.ToLower(event.ActionID), "-skill") {
			return "skill"
		}
	}
	actionID := strings.ToLower(event.ActionID)
	for _, suffix := range []string{"attack", "magic", "skill", "special"} {
		if strings.HasSuffix(actionID, "-"+suffix) {
			return suffix
		}
	}
	return "unknown"
}

func normalizeFlowPhase(value string) string {
	normalized := strings.ToLower(strings.TrimSpace(value))
	switch normalized {
	case "attack":
		return "attack"
	case "counter", "respond":
		return "counter"
	case "defend", "defense":
		return "defend"
	case "shield":
		return "shield"
	case "magic":
		return "magic"
	case "skill":
		return "skill"
	case "field_effect", "effect":
		return "effect"
	case "take", "damage":
		return "take"
	case "buy", "synthesize", "extract", "special":
		return "special"
	case "extra_action":
		return "extra_action"
	case "":
		return ""
	default:
		return normalized
	}
}

func isCombatFlowPhase(phase string) bool {
	switch phase {
	case "attack", "counter", "defend", "shield":
		return true
	default:
		return false
	}
}

func actionTypeVerb(value string) string {
	switch normalizeFlowPhase(value) {
	case "attack":
		return "攻击"
	case "counter":
		return "应战"
	case "defend":
		return "防御"
	case "shield":
		return "圣盾"
	case "missile":
		return "魔弹传递"
	case "missile_end":
		return "魔弹终止"
	case "magic":
		return "法术"
	case "skill":
		return "技能"
	case "effect":
		return "效果"
	case "take":
		return "承受"
	case "extra_action":
		return "额外行动"
	case "special":
		return "特殊"
	default:
		return "行动"
	}
}

func cloneFlowCards(cards []model.Card) []model.Card {
	if len(cards) == 0 {
		return nil
	}
	out := make([]model.Card, len(cards))
	copy(out, cards)
	return out
}

func appendUniqueFlowCards(existing []model.Card, cards []model.Card) []model.Card {
	out := cloneFlowCards(existing)
	for _, card := range cards {
		key := flowCardKey(card)
		if key == "" {
			continue
		}
		exists := false
		for _, item := range out {
			if flowCardKey(item) == key {
				exists = true
				break
			}
		}
		if !exists {
			out = append(out, card)
		}
	}
	return out
}

func flowCardKey(card model.Card) string {
	if card.ID != "" {
		return "id:" + card.ID
	}
	return fmt.Sprintf("card:%s:%s:%s", card.Name, card.Type, card.Element)
}

func firstCardName(cards []model.Card) string {
	for _, card := range cards {
		if strings.TrimSpace(card.Name) != "" {
			return card.Name
		}
	}
	return ""
}

func uniqueFlowStrings(values []string) []string {
	seen := map[string]bool{}
	out := make([]string, 0, len(values))
	for _, value := range values {
		value = strings.TrimSpace(value)
		if value == "" || seen[value] {
			continue
		}
		seen[value] = true
		out = append(out, value)
	}
	return out
}

func containsFlowString(values []string, needle string) bool {
	for _, value := range values {
		if value == needle {
			return true
		}
	}
	return false
}

func firstNonEmptyString(values ...string) string {
	for _, value := range values {
		if strings.TrimSpace(value) != "" {
			return value
		}
	}
	return ""
}

func timelineEventFieldCardName(event TimelineEvent) string {
	if event.FieldCard == nil {
		return ""
	}
	return event.FieldCard.Card.Name
}

func mergeFlowSettlement(old, next *model.SettlementResult) *model.SettlementResult {
	if old == nil || old.TargetID != next.TargetID {
		return next
	}
	cp := *old
	if next.Kind == "damage" {
		cp = *next
		if old.ActualDraw != nil {
			cp.ActualDraw = old.ActualDraw
		}
	} else if next.ActualDraw != nil {
		cp.ActualDraw = next.ActualDraw
	}
	return &cp
}
