"""Render the per-skill, human-readable audit from actual test exports."""
import argparse
import json
import re
from collections import Counter
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
DOC = ROOT / "docs/design/battle-presentation"
DEST = DOC / "skill-animation-audit.md"
MOTION = dict(cut="挥斩", shot="飞射", storm="风暴", ward="屏障", seal="落印", link="连线", bloom="绽放", pulse="扩散", gather="汇聚", shift="变形", fall="坠落", song="音波")
RULE = {
    "bt_life_fire": "蛹标记改变手牌上限",
    "crk_crimson_faith": "治疗上限显示在座位",
    "plague_blasphemy": "治疗上限显示在座位",
    "priest_guardian": "治疗上限显示在座位",
    "ml_dark_bind": "禁用普通法术牌",
}


GLYPH = {
    "anger": "怒气", "bird": "飞鸟", "blood-mark": "血印", "book": "法典", "broken-sword": "断剑",
    "butterfly": "蝶翼", "cards": "手牌", "chain-ring": "锁链", "claw-target": "瞄准印",
    "cocoon": "茧", "crescent": "弯月", "crystal": "水晶", "death-palm": "死灵之手",
    "doll": "人偶", "drop": "水滴", "eclipse": "日蚀", "eye": "眼", "fang": "兽牙",
    "fist": "拳", "flame": "火焰", "holy-cross": "圣十字", "hourglass": "沙漏",
    "ice": "冰晶", "laurel": "桂冠", "note": "音符", "palm": "手掌", "phoenix": "凤凰",
    "pray": "祷印", "prism": "棱晶", "rose": "蔷薇", "scale": "天平", "shield": "盾",
    "sigil": "法印", "skull": "骷髅", "soul-flame": "魂火", "soul-link": "魂链",
    "stone": "岩石", "sun": "日轮", "sword": "剑", "sword-qi": "剑气", "sword-up": "立剑",
    "talisman": "灵符", "taunt": "挑衅印", "twin-heart": "双心", "veil": "隐形帷幕",
    "war-rune": "战纹", "wing-arrow": "羽箭", "wing-helm": "翼盔",
    **{f"seal-{k}": v + "系封印" for k, v in dict(water="水", fire="火", earth="地", wind="风", thunder="雷").items()},
}
STROKE = dict(ascend="上扬", descend="下落", rake="抓痕", **{"return": "回转"}, cross="交叉",
              draw="拔刃", fan="扇形", pierce="贯穿", bind="缠绕", orbit="环绕", open="张开",
              fold="折叠", mirror="镜映", converge="汇聚", scatter="散射", ripple="涟漪")
ELEMENT = dict(Fire="火", Water="水", Earth="地", Wind="风", Thunder="雷", Dark="暗", Light="光")
SPECIAL = {
    "ss_soul_blast": "带高光与拖尾的魂火向前涌出",
    "plague_death_touch": "卷曲魂线与死灵手印",
    "wind_fury": "多道风刃扭转",
    "saint_heal": "羽光与圣十字向外展开",
}

# Only describe distinctions actually made by SkillCastingInk / BerserkerSlashPortrait.
def brush(skill, accents):
    sid, a = skill["skill_id"], skill["animation"]
    if sid in RULE:
        return "常驻规则", RULE[sid]
    stroke = skill["human_spec"].get("cast_stroke")
    if stroke:
        return "角色动作", stroke.rstrip("。")
    if sid in SPECIAL:
        return "定制笔触", SPECIAL[sid]
    element = ELEMENT.get(a.get("element"))
    ink = MOTION[a["motion"]] + " · " + GLYPH[a["glyph"]] + (f"（{element}色）" if element else "")
    if sid in accents:
        motif, stroke = accents[sid]
        return "共享动作＋副笔", ink + "，" + GLYPH[motif] + STROKE[stroke]
    return "共享动作", ink


def routing(frame):
    if frame["source"] == "live_engine_browser":
        return "座位／操作区"
    modes = frame.get("modes")
    if modes == ["single"] and frame.get("centralStamp") and frame.get("bothPainted"):
        return "中央双立绘，目标卡内"
    if modes == ["self"] and frame.get("onPortrait") and not frame.get("boardStamp"):
        return "中央本人卡内"
    if modes == ["group"] and frame.get("boardStamp") and not frame.get("pairMounted"):
        return "群体，原座位"
    if modes in (["pending"], ["group"]) and frame.get("openingSeal") and not frame.get("boardStamp") and not frame.get("arrivalSeats"):
        return ("群体待定" if modes == ["group"] else "待定") + "，仅发动者座位起势"
    raise ValueError(f"{frame['id']}: missing current-frame placement evidence; rebuild skill-browser-frames.json")


def load(path):
    return json.loads(path.read_text())


def render():
    registry = load(ROOT / "docs/battle-presentation-coverage.json")
    matches = load(DOC / "skill-engine-samples.json")
    cases = load(DOC / "skill-engine-cases.json")["skills"]
    frames = {v["id"]: v for v in load(DOC / "skill-browser-frames.json")["skills"]}
    skills = {s["skill_id"]: s for s in registry["skills"]}
    if set(frames) != set(skills) or set(RULE) != {sid for sid,s in skills.items() if s["animation"]["rule_only"]}:
        raise ValueError("incomplete or stale animation audit")
    # Direct real-browser cases use a real websocket and assert visible game assets.
    # Import the cases from the passed test report; never count source mentions.
    executed = load(ROOT / "docs/battle-presentation-execution.json")["browser"]["cases"]
    verified = {Path(t["file"]).name for t in executed if t["status"] == "expected" and t["attempt_results"] == ["passed"]}
    full = {sid for sid, file in [("mb_charge", "complexSkill.real.test.ts"), ("plague_death_touch", "plagueMageDeathTouch.real.test.ts")] if file in verified}
    full |= {sid for sid, row in frames.items() if "liveCast" in row}
    observed = (set(matches["skills"]) | set(matches["other_public_results"]) | set(cases) | full) & (set(skills) - set(RULE))
    remaining = set(skills) - observed - set(RULE)
    sample_count = sum(row["source"] == "engine_declaration_sample" for row in frames.values())
    fixture_count = sum(row["source"] == "protocol_fixture" for row in frames.values())
    lines = ["# 逐技能桌面演出核查", "",
             f"{len(registry['roles'])} 个角色，{len(skills)} 个技能。下表点技能名可在本机开发服预览。预览使用对局同一绘制组件，可拖动进度，不会提交游戏操作。", "",
             f"- {sample_count} 项使用引擎公开事件中的角色、阵容和目标，在 Chromium 按帧核对立绘、笔触和落点；另 {fixture_count} 项用构造的公开事件验证绘制。绘制通过不等于玩法的每个分支都经过真服浏览器。",
             f"- {len(RULE)} 项纯常驻技能在真服浏览器检查了上限或禁用操作，没有播放虚构的施法动画。「暗影抗拒」同时拥有常驻限制和魔弹应战的发动部分，按一个技能计。",
             f"- {matches['matches']} 局完成的引擎自动对局（含定向初始条件）与 {matches['production_startups']} 次独立正式开局，采到 {len(matches['skills'])} 个技能的发动通知；另 {len(matches['other_public_results'])} 个有其他公开宣告或带因果的结果。通过的 Go 定向测试另行记录。记录不到不代表技能没有实现。",
             f"- {len(observed)} 个有发动演出的技能有引擎公开发动、可归因的实际效果或真服浏览器证据。" + (f"其余 {len(remaining)} 个只确认了规则入口和画面，未取得这里定义的发动证据。" if remaining else "每项至少有一个经过验证的情形。具体选择、支付和递归组合不能从一次发动推断。"),
             "", "[真实引擎样本](skill-engine-samples.json) · [定向 Go 事件与用例](skill-engine-cases.json) · [逐技能 Chromium 帧与落点](skill-browser-frames.json) · [逐分支规则规格](../../battle-presentation-skills/) · [五系束缚实战录像](portrait-style-live.webp) · [原画风格同帧对比](portrait-style-comparison.png)", "",
             "表中的「实战动画」只给真正连接后端、操作后看到画面的浏览器用例。引擎列的「已宣告」只证明该动作发生；「未采到」包括无单独通知、依赖状态变化以及未达到触发条件等情况。", ""]
    accent_file = ROOT / "web/src/constants/skillInkAccents.ts"
    accents = {sid: (motif, stroke) for sid, motif, stroke in re.findall(
        r"^  (\w+): \{motif:'([^']+)',stroke:'([^']+)'\}", accent_file.read_text(), re.M)}
    categories = Counter(brush(s, accents)[0] for s in skills.values())
    placements = Counter(routing(f) for f in frames.values() if f["source"] != "live_engine_browser")
    modifiers = [s["name"] for s in skills.values() if s["animation"].get("attack_modifier")]
    lines += [
        "## 文案、笔触和落点", "",
        "现行对局把以下攻击修正并入原攻击演出，重复触发合并到攻击记录中。独立预览保留笔触供查看。「" + "」「".join(modifiers) + "」。", "",
        "在每个有发动的技能各取一次宣告，观测到" + "、".join(f"{label} {n} 项" for label, n in placements.most_common()) + "。",
        "",
        "、".join(f"{kind} {categories[kind]} 项" for kind in ("角色动作", "定制笔触", "共享动作＋副笔", "共享动作", "常驻规则")) + "。"
        "角色动作驱动狂战士立绘的姿态与武器；定制笔触改绘技能形状；共享动作用图记、色彩和副笔区分招式。",
        "",
        "每行并排给出角色卡上的规则与实际绘制方式。落点是本轮 Chromium 观测到的一次宣告；单人、多人、有待选择的分支可以取不同落点。"
        "下方角色标题后的规则规格记录了各技能的支付、选择、取消和结算顺序。治疗额度、手牌转移、增伤、是否命中等需观察其后独立的公开结算。",
        "",
        "- 「圣击」命中后给圣枪骑士本人加治疗，现以本人卡上的圣十字绽放表示。「强运」「血色荆棘」「腥红圣约」「审判浪潮」「灵魂吞噬」亦分别把收益留在实际受益者的卡上。",
        "- 「动物伙伴」由精灵射手本人摸弃，「宠物强化」改为受伤的对手摸弃。两种演出各用自己的落点。「疾风技」只授予下一次攻击机会，原次攻击仍独立响应。",
        "- 「天使羁绊」「冰霜祷言」选择接收治疗的人后才确认落点。「神圣领域」分别在伤害或治疗分支确认的对象上展示技能，神官自己的支付或治疗另行结算。",
        "- 「流星圣弹」的发动窗口来自攻击，对手与随后接受治疗的队友是两人。引擎在选资源时保留空目标，选定友方并支付后再公开接收者，原攻击继续等待对手响应。",
        "- 「天枪」卡面写明移除治疗、禁止应战，当前引擎还将该次攻击有效元素改为暗，笔触保留暗色。「暗之障壁」只展示并弃同组的法术或雷牌，原伤害照常结算，现以蚀印叠牌表现收手。「偷天换日」归到战绩区资源交换和额外行动。",
        "- 「冰冻」与「血染蔷薇」的两段效果可以落在同一人；只公布一名接收者就用单体演出，目标不同用群体；血蔷薇庭院在场则另有全场伤害，公开全场对象。「灵符-雷鸣」「灵符-风行」引擎要求两个不同目标。「百鬼夜行」会随分支变为群体，「苍白之月」「神圣领域」分支结算也不同。共享发动笔触只表示同一招的开始，哪一组人实际受影响以该分支的目标与后续结算为准。五项常驻技能的浏览器证据只覆盖下表所列的上限或操作限制。",
        "",
        "[全角色逐帧用例及两种双步骤同目标的中央落点断言](../../../web/e2e/tests/skills/battlePresentation/allSkillAnimations.mock.test.ts) · "
        "[圣枪有效元素钩子](../../../internal/engine/player/holy_lancer/hooks.go) · "
        "[暗之障壁弃牌后仍承受原伤害的引擎断言](../../../internal/engine/player/magic_lancer/presentation_paths_test.go)",
        "",
    ]
    for role in registry["roles"]:
        lines += ["## " + role["role_name"], "", f"[技能分支与处理器依据](../../battle-presentation-skills/{role['role_id']}.json)", "",
                  "| 技能 | 规则文案 | 发动动作与图记 | 观测落点 | 引擎证据 | 浏览器证据 |", "|---|---|---|---|---|---|"]
        for sid in role["skill_ids"]:
            s, fr = skills[sid], frames[sid]
            category, effect = brush(s, accents)
            if s["animation"].get("attack_modifier"):
                effect = "实战并入攻击；预览为" + effect
            description = " ".join(s["definition"]["description"].split()).replace("|", "｜").replace("<", "＜")
            ev = []
            if sid in matches["skills"]:
                ev.append("开局发动" if matches["skills"][sid]["evidence"] == "opening-resources/StartGame" else "整局发动")
            elif sid in matches["other_public_results"]:
                ev.append("公开结果" if matches["other_public_results"][sid]["kind"] == "public_state_delta" else "已宣告")
            if sid in cases:
                ev.append("定向引擎用例")
            if sid in full:
                ev.append("真服发动")
            if sid in RULE:
                ev.append("常驻规则")
            browser = {"protocol_fixture": "构造事件绘制", "engine_declaration_sample": "采样事件绘制", "live_engine_browser": "实战常驻状态"}[fr["source"]]
            if sid in full:
                browser += "、实战动画"
            if "persistent" in fr:
                browser += "、实战常驻状态"
            link = f"[{s['name']}](http://127.0.0.1:5173/?skill-preview={sid})"
            lines.append(f"| {link}（`{sid}`） | {description} | {category} · {effect} | {routing(fr)} | {'、'.join(ev) or '未采到'} | {browser} |")
        lines.append("")
    return "\n".join(lines)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--check", action="store_true")
    check = parser.parse_args().check
    content = render()
    if check:
        if not DEST.is_file() or DEST.read_text() != content:
            raise SystemExit("stale report: run scripts/render_skill_animation_audit.py")
    else:
        DEST.write_text(content)
