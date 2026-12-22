"""全部音效的登记表：编号、说明、响度目标、变体数、播放参数。声音本身写在 sfx_*.py 里。"""

from __future__ import annotations

from dataclasses import dataclass
from typing import Callable

import numpy as np

from .dsp import Array

# 响度目标：最响 100 毫秒的 K 加权响度（见 loudness.perceived）。改平衡只动这一列数字。
HEAVY = -12.0


@dataclass(frozen=True)
class Cue:
    id: str
    group: str
    text: str
    lufs: float
    variants: int = 1
    stereo: bool = False
    send: float = 0.16  # 播放时送进公共混响的比例
    jitter: float = 0.0  # 播放时随机变速幅度；有音高的声音必须为 0
    priority: int = 5  # 声部不够时先让位给数字大的


CUES: tuple[Cue, ...] = (
    # 界面
    Cue("ui_hover", "ui", "指尖掠过玻璃片", -29.0, 3, send=0.06, jitter=0.03, priority=1),
    Cue("ui_tap", "ui", "指甲轻点玻璃", -24.0, 3, send=0.08, jitter=0.02, priority=2),
    Cue("ui_confirm", "ui", "两声上行的玻璃音，确认", -21.5, send=0.14, priority=3),
    Cue("ui_cancel", "ui", "两声下行的闷玻璃音，取消", -23.0, send=0.1, priority=3),
    Cue("ui_error", "ui", "两下低哑的玻璃叩击，不能这样做", -21.0, send=0.08, priority=3),
    Cue("ui_open", "ui", "玻璃面板展开", -23.0, send=0.16, priority=2),
    Cue("ui_close", "ui", "玻璃面板合拢落位", -23.5, send=0.12, priority=2),
    Cue("emote_pop", "ui", "玻璃泡泡弹出，表情", -20.5, 2, send=0.12, priority=3),
    # 卡牌
    Cue("card_pick", "cards", "从手里抽起一张玻璃牌", -21.0, 3, send=0.1, jitter=0.03, priority=3),
    Cue("card_drop_back", "cards", "牌落回手中", -22.0, 2, send=0.1, jitter=0.03, priority=2),
    Cue("card_throw", "cards", "牌脱手，化成能量飞出", -16.5, 2, send=0.2, jitter=0.02, priority=6),
    Cue("card_draw", "cards", "一张牌飞进手里", -19.5, 4, send=0.12, jitter=0.03, priority=3),
    Cue("card_slam", "cards", "玻璃牌重重砸在人身上，主要受伤声", HEAVY, 4, send=0.14, jitter=0.025, priority=9),
    Cue("card_slot", "cards", "牌嵌进光环的卡槽", -18.0, 3, send=0.12, jitter=0.02, priority=4),
    Cue("card_burst", "cards", "超出手牌上限，牌炸成碎片", -13.0, 3, send=0.2, jitter=0.03, priority=8),
    Cue("card_reveal", "cards", "翻牌亮出，光泽一闪", -17.5, send=0.24, priority=5),
    Cue("deck_shuffle", "cards", "一叠玻璃牌快速洗过", -19.0, send=0.14, priority=4),
    Cue("discard", "cards", "牌丢进火盆", -19.0, 2, send=0.14, jitter=0.03, priority=4),
    # 元素：出手与命中
    Cue("cast_fire", "elements", "火焰卷起，玻璃受热噼啪", -15.0, send=0.2, priority=6),
    Cue("hit_fire", "elements", "火球炸开，碎玻璃与火舌", HEAVY, 2, send=0.2, jitter=0.02, priority=9),
    Cue("cast_water", "elements", "水浪涌起，湿玻璃鸣响", -15.0, send=0.2, priority=6),
    Cue("hit_water", "elements", "水浪拍下，水花与玻璃余音", HEAVY, 2, send=0.2, jitter=0.02, priority=9),
    Cue("cast_earth", "elements", "石块从地面拔起", -15.0, send=0.18, priority=6),
    Cue("hit_earth", "elements", "巨石砸落，碎石滚开", HEAVY, 2, send=0.18, jitter=0.02, priority=9),
    Cue("cast_wind", "elements", "几片薄刃状的风飞出", -15.0, send=0.18, priority=6),
    Cue("hit_wind", "elements", "风刃连续切过，最后一刀最重", -12.5, 2, send=0.2, jitter=0.02, priority=9),
    Cue("cast_thunder", "elements", "电荷聚拢，噼啪升高", -15.0, send=0.18, priority=6),
    Cue("hit_thunder", "elements", "一声干裂，随后整片玻璃嗡鸣", HEAVY, 2, send=0.22, jitter=0.02, priority=9),
    Cue("cast_light", "elements", "玻璃光芒层层升起", -15.0, send=0.26, priority=6),
    Cue("hit_light", "elements", "光芒迸开，明亮的玻璃和鸣", -12.5, 2, send=0.28, priority=9),
    Cue("cast_dark", "elements", "声音被吸走", -15.5, send=0.14, priority=6),
    Cue("hit_dark", "elements", "倒吸之后一记沉闷的低响", HEAVY, 2, send=0.16, jitter=0.02, priority=9),
    # 通用战斗
    Cue("swing_heavy", "combat", "重兵器抡过", -14.5, 2, send=0.12, jitter=0.04, priority=6),
    Cue("swing_fast", "combat", "快剑划过", -16.5, 3, send=0.12, jitter=0.05, priority=5),
    Cue("thrust", "combat", "长枪直刺", -16.0, 2, send=0.12, jitter=0.04, priority=5),
    Cue("bow_draw", "combat", "弓身绷紧", -20.5, send=0.1, priority=4),
    Cue("bow_release", "combat", "弓弦弹开，箭离弦", -15.0, 2, send=0.14, jitter=0.03, priority=6),
    Cue("stab", "combat", "短刃贴身刺入", -13.5, 2, send=0.1, jitter=0.03, priority=7),
    Cue("chant", "combat", "低声咏唱，两三人的和声", -16.5, 2, send=0.34, priority=5),
    Cue("talisman", "combat", "符纸振动，带一声玻璃铃", -17.0, 2, send=0.2, jitter=0.02, priority=5),
    Cue("parry", "combat", "玻璃刃磕飞玻璃刃", -13.5, 3, send=0.24, jitter=0.02, priority=8),
    Cue("standoff_in", "combat", "时间冻住，玻璃声倒放", -14.5, stereo=True, send=0.1, priority=8),
    Cue("standoff_out", "combat", "时间恢复流动", -16.5, stereo=True, send=0.12, priority=7),
    Cue("knockback", "combat", "被打退，脚底擦过石面", -14.0, 2, send=0.14, jitter=0.04, priority=7),
    Cue("forced_hit", "combat", "无法阻挡的一击，铁与石", HEAVY, send=0.2, priority=9),
    Cue("slash_split", "combat", "一刀把画面切成两半", -12.5, stereo=True, send=0.16, priority=9),
    # 防御
    Cue("ward_open", "defence", "光幕从手中展开", -15.5, send=0.28, priority=7),
    Cue("ward_block", "defence", "攻击撞上光幕，被吸收", -13.0, 2, send=0.24, jitter=0.02, priority=8),
    Cue("shield_place", "defence", "一面玻璃盾立在身前", -15.0, send=0.2, priority=6),
    Cue("shield_shatter", "defence", "玻璃盾整面碎裂", -12.5, 2, send=0.24, jitter=0.02, priority=9),
    Cue("feather_catch", "defence", "金羽托住一张牌", -17.0, 3, send=0.26, priority=6),
    # 魔弹
    Cue("missile_launch", "missile", "玻璃球成形并弹出", -14.5, send=0.2, priority=7),
    Cue("missile_pass", "missile", "玻璃球被接住再抛出，音高由调用方抬升", -15.5, send=0.2, priority=7),
    Cue("missile_hit", "missile", "玻璃球炸开", HEAVY, send=0.22, priority=9),
    # 资源
    Cue("gem_pop", "resources", "红宝石崩出，圆润的玻璃音", -16.0, 2, send=0.2, priority=6),
    Cue("crystal_pop", "resources", "蓝水晶崩出，冷而高的棱柱音", -16.0, 2, send=0.22, priority=6),
    Cue("stone_socket", "resources", "星石嵌进窗台", -15.5, 2, send=0.18, priority=6),
    Cue("stone_melt", "resources", "三块星石一起熔化", -15.5, stereo=True, send=0.16, priority=7),
    Cue("window_fill", "resources", "熔化的玻璃涨满窗格", -14.5, stereo=True, send=0.16, priority=8),
    Cue("window_lit", "resources", "彩窗亮起，整座圣殿共鸣", HEAVY, stereo=True, send=0.0, priority=10),
    Cue("energy_take", "resources", "能量被提炼，向掌心收拢", -18.0, send=0.2, priority=5),
    Cue("buy_cards", "resources", "付出星石，三张牌落下", -18.0, send=0.14, priority=5),
    # 士气
    Cue("candle_snuff", "morale", "烛火被吹灭，留下一丝玻璃尾音", -16.0, 3, send=0.24, jitter=0.03, priority=7),
    Cue("candle_light", "morale", "一支蜡烛点亮", -20.0, 3, send=0.2, jitter=0.03, priority=4),
    Cue("morale_low", "morale", "低沉的警示共鸣，士气将尽", -15.5, stereo=True, send=0.1, priority=8),
    # 状态
    Cue("heal", "status", "金色羽片升起，治疗", -16.5, send=0.28, priority=6),
    Cue("poison", "status", "毒雾冒泡", -18.0, send=0.14, priority=5),
    Cue("seal_place", "status", "铁链缠上并锁住", -15.5, send=0.18, priority=6),
    Cue("seal_trigger", "status", "铁链猛然收紧，炸开", -13.0, send=0.22, priority=8),
    Cue("chain_link", "status", "灵魂链接，两端各亮一声", -17.5, send=0.26, priority=5),
    Cue("stealth_in", "status", "身形化为透明玻璃", -19.0, send=0.22, priority=5),
    Cue("stealth_out", "status", "从透明中现身", -17.5, send=0.2, priority=5),
    Cue("form_break", "status", "英雄震碎玻璃外壳而出", -12.5, stereo=True, send=0.18, priority=9),
    Cue("status_clear", "status", "状态被一扫而净", -19.0, send=0.24, priority=5),
    Cue("token_up", "status", "指示物增加，玻璃珠落入", -20.5, 2, send=0.14, priority=3),
    Cue("token_down", "status", "指示物减少，玻璃珠取走", -21.5, 2, send=0.12, priority=3),
    Cue("extra_action", "status", "额外行动，一串上行玻璃音", -16.5, send=0.22, priority=6),
    # 流程
    Cue("turn_mine", "flow", "轮到你：动机开头的两声暖玻璃钟", -13.5, stereo=True, send=0.12, priority=10),
    Cue("turn_other", "flow", "轮到别人：一声轻钟", -22.0, send=0.22, priority=4),
    Cue("prompt", "flow", "需要你应对：三声明亮的玻璃音", -13.0, send=0.16, priority=10),
    Cue("timer_tick", "flow", "倒计时滴答", -22.0, 2, send=0.06, priority=4),
    Cue("timer_low", "flow", "时间将尽，滴答加上低沉心跳", -17.0, send=0.08, priority=7),
    Cue("match_start", "flow", "三十支烛依次点亮，圣殿苏醒", -13.5, stereo=True, send=0.0, priority=10),
    Cue("victory", "flow", "胜利：动机以大调收束", -13.0, stereo=True, send=0.0, priority=10),
    Cue("defeat", "flow", "失败：动机倒转下行，最后一支烛熄灭", -14.5, stereo=True, send=0.0, priority=10),
    Cue("statue_awake", "flow", "玻璃立像苏醒", -15.5, stereo=True, send=0.14, priority=7),
    Cue("hero_pick", "flow", "选定英雄，基座亮起", -16.0, send=0.24, priority=6),
)

BY_ID: dict[str, Cue] = {cue.id: cue for cue in CUES}

Recipe = Callable[[np.random.Generator, int], Array]
RECIPES: dict[str, Recipe] = {}
FINISH: dict[str, dict[str, float | bool]] = {}


def recipe(cue_id: str, **finish: float | bool) -> Callable[[Recipe], Recipe]:
    """登记某个音效的合成方法。参数是随机源和变体序号（从 0 开始）；finish 透传给 finish.finish()。"""
    if cue_id not in BY_ID:
        raise KeyError(f"未登记的音效：{cue_id}")

    def register(function: Recipe) -> Recipe:
        RECIPES[cue_id] = function
        FINISH[cue_id] = finish
        return function

    return register
