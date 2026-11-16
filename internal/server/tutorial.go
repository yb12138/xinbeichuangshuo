package server

import (
	"fmt"
	"slices"

	"starcup-engine/internal/model"
	"starcup-engine/internal/rules"
	"starcup-engine/internal/server/protocol"
)

// seats are in engine turn order, with the learner at seat zero.
type tutorialSession struct {
	seats          []string
	checkpoint     int
	acknowledged   int
	completed      bool
	feedback       string
	lastHit        model.SettlementResult
	hitTurn        int
	lastDraw       int
	beforeOverflow int
}

// Checkpoints are the two reading pauses in turn order.
const (
	tutorialSkillIntro = 1
	tutorialHitReview  = 2
)

var tutorialRoles = [...]string{"archer", "sealer", "saintess", "elementalist", "prayer_master", "bard"}

func (r *Room) lessonID() string {
	if r.tutorial == nil {
		return ""
	}
	return "basic"
}

func (s *tutorialSession) seat(id string) int { return slices.Index(s.seats, id) }

func (r *Room) prepareTutorial(host *Client) error {
	seats := r.openSeatIDsLocked()
	if r.Started || len(r.Clients) != 1 || len(seats) != 5 || !r.isHost(host) || r.Clients[host.PlayerID] != host || host.Disconnected || host.IsBot {
		return fmt.Errorf("请从大厅创建独立教学房")
	}
	s := &tutorialSession{seats: append([]string{host.PlayerID}, seats...)}
	host.CharRole = tutorialRoles[0]
	host.Camp = model.BlueCamp
	host.Ready = false
	for i, id := range seats {
		c := r.newRoomBot(id, fmt.Sprintf("陪练%d", i+1))
		c.Camp = model.RedCamp
		if i%2 == 1 {
			c.Camp = model.BlueCamp
		}
		c.CharRole = tutorialRoles[i+1]
		r.Clients[id] = c
	}
	r.tutorial = s
	return nil
}

// Order actual cards without manufacturing copies or changing their printed properties.
func tutorialDeck() ([]string, error) {
	hands := [6][4]string{
		{"精准射击", "圣光", "火焰斩", "水涟斩"},
		{"魔弹", "火焰斩", "地裂斩", "水涟斩"},
		{"治愈之光", "风神斩", "水涟斩", "地裂斩"},
		{"火焰斩", "风神斩", "地裂斩", "水涟斩"},
		{"圣盾", "水涟斩", "风神斩", "火焰斩"},
		{"火焰斩", "水涟斩", "风神斩", "地裂斩"},
	}
	pool := rules.InitDeck()
	deck := make([]string, 0, len(pool))
	for seat, hand := range hands {
		for _, key := range hand {
			idx := slices.IndexFunc(pool, func(c model.Card) bool {
				switch key {
				case "精准射击":
					return c.MatchExclusive("archer", key)
				case "治愈之光":
					// A wind card grants one heal without also triggering Frost Prayer.
					return c.Element == model.ElementWind && c.MatchExclusive("saintess", key)
				}
				return c.Name == key && (seat != 0 || (c.ExclusiveChar1 != "archer" && c.ExclusiveChar2 != "archer"))
			})
			if idx < 0 {
				return nil, fmt.Errorf("教学牌库中缺少%s", key)
			}
			deck = append(deck, pool[idx].ID)
			pool = slices.Delete(pool, idx, idx+1)
		}
	}
	for _, c := range pool {
		deck = append(deck, c.ID)
	}
	return deck, nil
}

func (r *Room) startTutorialGame() error {
	deck, err := tutorialDeck()
	if err != nil {
		return err
	}
	return r.Engine.StartWithDeal(deck, 0)
}

// Called with the room membership lock. Keep this check separate from engine
// state so the watchdog cannot invert the reconnect lock order.
func (r *Room) tutorialLearnerOfflineLocked() bool {
	if r.tutorial == nil {
		return false
	}
	c := r.Clients[r.tutorial.seats[0]]
	return c == nil || c.Disconnected
}

func (r *Room) tutorialBotsPaused() bool {
	return r.tutorial != nil && (r.tutorial.completed || r.tutorial.checkpoint != 0)
}

func (r *Room) tutorialBotAction(p *model.Prompt) (model.PlayerAction, bool) {
	s := r.tutorial
	seat := s.seat(p.PlayerID)
	turn := r.Engine.TurnNumber()
	a := model.PlayerAction{PlayerID: p.PlayerID}
	hand := r.Engine.State.Players[p.PlayerID].Hand
	if p.UIMode == model.PromptUIModeActionHub {
		target := s.seats[1]
		if seat%2 == 1 {
			target = s.seats[0]
		}
		if seat == 2 && turn == 3 {
			for i, c := range hand {
				if c.MatchExclusive("saintess", "治愈之光") {
					a.Type = model.CmdSkill
					a.SkillID = "healing_light"
					a.TargetIDs = []string{s.seats[0]}
					a.TargetID = s.seats[0]
					a.Selections = []int{i}
					return a, true
				}
			}
		}
		for _, c := range hand {
			switch {
			case turn == 2 && c.Name == "魔弹":
				a.Type, a.CardID = model.CmdMagic, c.ID
				return a, true
			case turn == 5 && c.Name == "圣盾":
				a.Type, a.CardID, a.TargetID = model.CmdMagic, c.ID, p.PlayerID
				return a, true
			}
		}
		for _, c := range hand {
			if c.Type == model.CardTypeAttack {
				a.Type = model.CmdAttack
				a.CardID = c.ID
				a.TargetID = target
				return a, true
			}
		}
		return a, false
	}
	if p.ResponseContext != nil {
		switch p.ResponseContext.Kind {
		case "attack", "magic_missile":
			a.Type = model.CmdRespond
			a.ExtraArgs = []string{"take"}
			return a, true
		case "heal":
			a.Type = model.CmdSelect
			a.Selections = []int{0}
			return a, true
		}
	}
	if p.Presentation != nil && p.Presentation.CancelPolicy == "decline" {
		a.Type = model.CmdCancel
		return a, true
	}
	return a, false
}

// A guide is derived from the actual pending decision. The engine still validates
// payment, legal targets, response cards and selection bounds on every submission.
type tutorialGuide struct {
	protocol.TutorialView
	action   model.PlayerActionType
	response string
	number   *int
}

func (r *Room) lessonGuide(p *model.Prompt) tutorialGuide {
	s := r.tutorial
	g := tutorialGuide{TutorialView: protocol.TutorialView{Lesson: r.lessonID(), Step: "watch", Instruction: s.feedback}}
	if s.checkpoint != 0 && p != nil {
		g.Step = "review"
		if s.checkpoint == tutorialSkillIntro {
			g.Control = "my-skills"
			g.SkillID = "precise_shot"
		} else {
			g.Control = "team-gem"
		}
		g.PromptID = p.PromptID
		return g
	}
	if s.completed {
		g.Step = "complete"
		return g
	}
	if p == nil || p.PlayerID != s.seats[0] {
		return g
	}
	g.PromptID = p.PromptID
	turn := r.Engine.TurnNumber()
	me := r.Engine.State.Players[p.PlayerID]
	set := func(step, text string, cmd model.PlayerActionType) {
		g.Step = step
		g.Instruction = text
		g.action = cmd
		g.Control = string(cmd)
	}
	if p.UIMode == model.PromptUIModeActionHub {
		if turn == 1 {
			set("attack", "选印有「精准射击」的攻击牌，再点封印师，确认出牌。", model.CmdAttack)
			g.TargetIDs = []string{s.seats[1]}
			for _, c := range me.Hand {
				if c.MatchExclusive("archer", "精准射击") {
					g.CardIDs = append(g.CardIDs, c.ID)
				}
			}
		} else {
			set("buy", "点「特殊 → 购买」，摸三张牌并为队伍获得星石。", model.CmdBuy)
			if h := s.lastHit; h.TargetID == me.ID && h.HealUsed != nil && h.FinalDamage != nil {
				g.Instruction = fmt.Sprintf("刚才用 %d 治疗抵伤，摸了 %d 张牌。现在点「特殊 → 购买」补牌。", *h.HealUsed, s.lastDraw)
			}
		}
		return g
	}
	if p.ResponseContext != nil {
		ctx := p.ResponseContext
		if ctx.Kind == "heal" {
			n := min(1, p.Max)
			set("heal", fmt.Sprintf("这次使用 %d 点治疗，确认后观察实际摸牌数。", n), model.CmdSelect)
			g.number = &n
			g.Control = fmt.Sprintf("number-%d", n)
			return g
		}
		if ctx.Kind == "attack" || ctx.Kind == "magic_missile" {
			mode, text := "take", "选「承受」，观察这次攻击如何结算。"
			switch {
			case ctx.Kind == "magic_missile":
				mode = "defend"
				text = "魔弹飞向你了。选手里的圣光，再点「圣光抵挡」。"
			case turn == 4:
				mode = "counter"
				text = "点「应战」，用同为火系的攻击牌，再选一名新的对手。"
			case turn == 6:
				text = "点「承受」，接下来可以用圣女给你的治疗抵伤。"
			case turn == 8:
				text = "点「承受」。留意这次摸牌后，你的手牌是否超过上限。"
			}
			set(mode, text, model.CmdRespond)
			g.response = mode
			g.Control = mode
			if mode == "defend" {
				g.CardIDs = p.DefendCardIDs
			}
			if mode == "counter" {
				g.CardIDs = p.CounterCardIDs
				g.TargetIDs = p.CounterTargetIDs
			}
			return g
		}
	}
	switch {
	case p.Presentation != nil && p.Presentation.DiscardReason == "hand_overflow":
		set("overflow", fmt.Sprintf("手牌超过上限，亲手选弃 %d 张，再看己方士气的变化。", p.Min), model.CmdSelect)
	case p.SkillID == "precise_shot" || slices.ContainsFunc(p.Options, func(o model.PromptOption) bool { return o.ID == "precise_shot" }):
		set("precise", "你用神箭手打出了对应的攻击牌。现在可以发动「精准射击」让攻击强制命中、伤害减一，也可以不发动。", "")
	default:
		set("decision", "按当前提示完成选择，再观察桌面上的结算。", "")
	}
	return g
}

func (r *Room) tutorialView(id string) *protocol.TutorialView {
	s := r.tutorial
	if s == nil || id != s.seats[0] {
		return nil
	}
	g := r.lessonGuide(r.activePrompt)
	return &g.TutorialView
}

func (r *Room) validateTutorialAction(a model.PlayerAction) error {
	s := r.tutorial
	p := r.activePrompt
	if s.checkpoint != 0 {
		return fmt.Errorf("%s", s.feedback)
	}
	if s.completed || p == nil || p.PlayerID != a.PlayerID || a.PlayerID != s.seats[0] {
		return fmt.Errorf("请等待你的教学步骤")
	}
	if a.Type == model.CmdCheat {
		return fmt.Errorf("教学房只接受正式对局操作")
	}
	g := r.lessonGuide(p)
	wrongAction := g.action != "" && a.Type != g.action
	wrongResponse := g.response != "" && (len(a.ExtraArgs) != 1 || a.ExtraArgs[0] != g.response)
	wrongCard := len(g.CardIDs) > 0 && !slices.Contains(g.CardIDs, a.CardID)
	wrongTarget := len(g.TargetIDs) > 0 && !slices.Contains(g.TargetIDs, a.TargetID)
	wrongAmount := g.number != nil && (len(a.Selections) != 1 || a.Selections[0] != *g.number)
	if wrongAction || wrongResponse || wrongCard || wrongTarget || wrongAmount {
		return fmt.Errorf("%s", g.Instruction)
	}
	return nil
}

func (r *Room) observeTutorial(event model.GameEvent) {
	s := r.tutorial
	if s.completed || r.Engine == nil {
		return
	}
	turn := r.Engine.TurnNumber()
	state := r.Engine.State
	learner := s.seats[0]
	if marker := event.TimelineMarker; marker != nil && marker.Settlement != nil {
		v := marker.Settlement
		switch v.Kind {
		case "damage":
			s.lastHit = *v
			s.hitTurn = turn
			s.lastDraw = 0
		case "draw":
			if turn == s.hitTurn && v.DamageType != "" && v.TargetID == s.lastHit.TargetID && v.SourceID == s.lastHit.SourceID && v.ActualDraw != nil && s.lastHit.FinalDamage != nil {
				s.lastDraw = *v.ActualDraw
				s.feedback = fmt.Sprintf("%s承受 %d 点伤害，实际摸 %d 张牌。", state.Players[v.TargetID].Character.Name, *s.lastHit.FinalDamage, s.lastDraw)
			}
		}
	}
	if p := event.Prompt; p != nil && p.PlayerID == learner && p.Presentation != nil && p.Presentation.DiscardReason == "hand_overflow" {
		s.beforeOverflow = state.BlueMorale
	}
	if p := event.SpecialAction; p != nil && p.PlayerID == s.seats[0] {
		s.feedback = p.Summary
	}
	if p := event.SkillActivated; p != nil && p.SkillID == "healing_light" {
		s.feedback = "圣女用「治愈之光」给了你 1 点治疗。"
	}
	if p := event.Prompt; p != nil && p.UIMode == model.PromptUIModeActionHub {
		if turn == tutorialSkillIntro && p.PlayerID == learner && s.acknowledged < turn {
			s.checkpoint = turn
			s.feedback = "每个角色都有自己的技能。点左下角神箭手名字旁的「技能」，看看你的响应技能「精准射击」。"
		}
		if turn == tutorialHitReview && s.acknowledged < turn {
			s.checkpoint = turn
			s.feedback = fmt.Sprintf("攻击命中，封印师摸了 %d 张牌。蓝方战绩区现在有 %d 颗红宝石。", s.lastDraw, state.BlueGems)
		}
		if s.beforeOverflow > state.BlueMorale {
			s.feedback = fmt.Sprintf("你弃掉了超出上限的手牌，蓝方士气从 %d 降到 %d。", s.beforeOverflow, state.BlueMorale)
			s.completed = true
		}
	}
}
