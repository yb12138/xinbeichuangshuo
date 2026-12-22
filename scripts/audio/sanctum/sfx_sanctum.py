"""圣殿自身的声音：光幕、玻璃盾、羽片、魔弹、星石、彩窗、烛火。"""

from __future__ import annotations

import numpy as np

from .catalog import recipe
from .dsp import SR, Array, Band, Mix, curve, fade, highpass, lowpass, paint, peak_normal, perc, pitch, saturate, times, wander
from .foley import breath, bubbles, crack_run, flame, fracture, glass_dust, pops, puff, rising_shimmer, rumble, shards, shatter, thump, thwack, whoosh
from .modal import glass_plate, iron, ring, stone
from .space import cathedral, reverb
from .voices import bell, bowed_glass, choir_note, clink, glass_note, glass_wash, low_strings, war_drum

HALO = [pitch(note) for note in ("A5", "D6", "F6", "A6", "C7", "D7", "F7", "A7")]


# ---------------------------------------------------------------------------
# 防御
# ---------------------------------------------------------------------------


@recipe("ward_open")
def ward_open(r: np.random.Generator, v: int) -> Array:
    """光幕像一排玻璃帘从上往下拉开：密集的小玻璃条依次相碰，合唱在后面托住。"""
    mix = Mix()
    at = 0.0
    for index in range(22):
        progress = index / 21
        freq = 4300.0 * 2 ** (-1.25 * progress) * (1 + 0.03 * r.standard_normal())
        mix.add(clink(r, freq, 0.28 + 0.2 * progress), at, -9.0 + 5.0 * np.sin(np.pi * min(progress * 1.2, 1.0)) + r.normal(0, 1.5))
        at += 0.021 * r.uniform(0.6, 1.5)
    mix.add(peak_normal(whoosh(0.6, 0.24, 420.0, 1900.0, r, width=1.9, power=1.8)), 0.0, -7.0)
    for note, db in (("D5", -7.0), ("A5", -9.0)):
        mix.add(peak_normal(choir_note(pitch(note), 0.5, r, "S", 4, "o", "a", attack=0.2, release=0.4)), 0.12, db)
    mix.add(peak_normal(glass_note(pitch("D6"), 0.9, r, soft=0.1, t60=0.9)), 0.36, -8.0)
    return mix.out()


@recipe("ward_block")
def ward_block(r: np.random.Generator, v: int) -> Array:
    """重击落在光幕上：冲击被兜住变闷，幕面荡开一圈发亮的涟漪。"""
    mix = Mix()
    mix.add(peak_normal(thump(0.4, 230.0, 84.0, r, drop=0.035, t60=0.24, drive_db=12.0)), 0.0, -1.0)
    mix.add(peak_normal(lowpass(thwack(0.24, r, 420.0, 0.14), 1800.0)), 0.0, -1.0)
    seconds = 0.95
    t = times(seconds)
    ripple = 1 + 0.55 * np.sin(2 * np.pi * (13.0 * t - 5.0 * t * t)) * np.exp(-t / 0.4)
    for note, db in ((("D5", -3.0), ("A5", -4.0), ("E6", -8.0)), (("A4", -3.0), ("E5", -4.0), ("D6", -8.0)))[v]:
        tone = glass_note(pitch(note), seconds, r, soft=0.3, t60=1.0, bright=0.8)
        mix.add(peak_normal(tone * ripple), 0.006, db)
    mix.add(peak_normal(glass_wash(0.9, r, 0.02, 1.0, 2600.0, 90) * ripple[: int(0.9 * SR)]), 0.0, -10.0)
    mix.add(peak_normal(whoosh(0.5, 0.05, 260.0, 900.0, r, width=1.8, power=1.8)), 0.0, -7.0)
    return saturate(peak_normal(mix.out()), 4.0)


@recipe("shield_place")
def shield_place(r: np.random.Generator, v: int) -> Array:
    """一人高的玻璃盾顿在石地上：石头一声闷，玻璃整面低低地响起来。"""
    mix = Mix()
    mix.add(peak_normal(whoosh(0.16, 0.12, 240.0, 900.0, r, width=1.5)), 0.0, -12.0)
    at = 0.12
    mix.add(peak_normal(ring(stone(165.0, r, 13, 10.0), 0.3, r, contact_ms=0.6)), at, -1.0)
    mix.add(peak_normal(thump(0.3, 190.0, 82.0, r, drop=0.025, t60=0.17, drive_db=10.0)), at, -2.0)
    pane = ring(glass_plate(62.0, 44.0, 8.0, r, edge=9.0, tilt=-1.0), 0.95, r, contact_ms=0.12, beat_hz=4.0, phase_spread=1.3)
    mix.add(peak_normal(pane), at, -1.0)
    mix.add(clink(r, 2637.0, 0.36, 0.45), at + 0.002, -5.0)
    mix.add(peak_normal(glass_note(pitch("D5"), 1.0, r, soft=0.15, t60=1.0)), at + 0.01, -7.0)
    return mix.out()


@recipe("shield_shatter")
def shield_shatter(r: np.random.Generator, v: int) -> Array:
    """整面大盾碎掉：比爆牌更大、更低，碎片落得更久。"""
    mix = Mix()
    mix.add(peak_normal(shatter(r, 1.5, (52.0, 38.0, 7.0), 310, 2.0, 0.045, 0.33, 2400.0)), 0.0, 0.0)
    mix.add(peak_normal(thump(0.36, 260.0, 92.0, r, drop=0.025, t60=0.2, drive_db=13.0)), 0.0, -3.0)
    mix.add(peak_normal(thwack(0.18, r, 560.0, 0.1)), 0.0, -2.0)
    mix.add(peak_normal(shards(1.0, 24, r, 0.2, 0.3, 1900.0, 4200.0, (0.06, 0.3))), 0.12, -7.0)
    return saturate(peak_normal(mix.out()), 3.0)


@recipe("feather_catch")
def feather_catch(r: np.random.Generator, v: int) -> Array:
    """金羽接住砸来的牌：牌被轻轻托住，暖而软的一声和鸣。"""
    mix = Mix()
    mix.add(peak_normal(breath(0.4, [(0, -14), (0.05, 0), (0.4, -34)], r, [(0, 1900.0), (0.4, 900.0)], 1.7)), 0.0, -11.0)
    mix.add(clink(r, 2637.0, 0.22, 0.0, 0.7), 0.012, -9.0)
    notes = (("D5", "A5", "D6"), ("F5", "C6", "F6"), ("A4", "F5", "C6"))[v]
    for index, note in enumerate(notes):
        mix.add(peak_normal(glass_note(pitch(note), 1.05, r, soft=0.42, bright=0.65, t60=1.15, purity=0.55)), 0.02 + 0.045 * index, -1.0 - 1.5 * index)
    mix.add(peak_normal(choir_note(pitch(notes[1]), 0.3, r, "S", 4, "u", attack=0.12, release=0.4)), 0.03, -13.0)
    return mix.out()


# ---------------------------------------------------------------------------
# 魔弹
# ---------------------------------------------------------------------------


def _orb(r: np.random.Generator, note: str, seconds: float, bend: list[tuple[float, float]] | None = None) -> Array:
    """玻璃球的本体声：空心球壳的几根低模式，微微颤动。"""
    shell = ring(glass_plate(24.0, 24.0, 4.0, r, edge=8.0, tilt=-2.0), seconds, r, contact_ms=0.2, beat_hz=6.0, bend=bend)
    hum = glass_note(pitch(note), seconds, r, soft=0.25, t60=seconds * 0.9)
    return 0.6 * peak_normal(shell) + peak_normal(hum)


@recipe("missile_launch")
def missile_launch(r: np.random.Generator, v: int) -> Array:
    """玻璃从四周聚拢成球（0.25 秒），嗡地一下弹射出去。"""
    mix = Mix()
    gather = 0.26
    pull = glass_wash(gather, r, 0.002, gather * 1.4, 2000.0, 80)[::-1]
    mix.add(fade(peak_normal(pull), 0.03, 0.004), 0.0, -8.0)
    mix.add(peak_normal(paint(gather, [Band([(0, 2400), (gather, 500)], 1.5, [(0, -28), (gather - 0.02, 0), (gather, -20)], 1.3)], r, 512)), 0.0, -8.0)
    mix.add(peak_normal(_orb(r, "D5", 0.75)), gather, -4.0)
    mix.add(peak_normal(thump(0.32, 260.0, 88.0, r, drop=0.028, t60=0.18, drive_db=12.0)), gather, -2.0)
    mix.add(peak_normal(thwack(0.14, r, 620.0, 0.08)), gather, -3.0)
    mix.add(peak_normal(whoosh(0.55, 0.09, 260.0, 1700.0, r, width=1.5, power=2.0)), gather, -1.0)
    return mix.out()


@recipe("missile_pass")
def missile_pass(r: np.random.Generator, v: int) -> Array:
    """球被接住（一声轻碰）再甩出去。只用一个主音 A4，调用方每传一次抬高 rate。"""
    mix = Mix()
    mix.add(peak_normal(whoosh(0.2, 0.13, 420.0, 1500.0, r, width=1.3)), 0.0, -7.0)
    at = 0.12
    mix.add(clink(r, 2637.0, 0.3, 0.0, 0.3), at, -6.0)
    mix.add(peak_normal(_orb(r, "A4", 0.7)), at, -1.0)
    mix.add(peak_normal(thwack(0.1, r, 460.0, 0.06)), at, -5.0)
    mix.add(peak_normal(whoosh(0.46, 0.14, 300.0, 1900.0, r, width=1.4, power=2.2, edge_db=-14.0)), at + 0.05, -1.0)
    return mix.out()


@recipe("missile_hit")
def missile_hit(r: np.random.Generator, v: int) -> Array:
    """传了一圈的大玻璃球当面炸开。"""
    mix = Mix()
    mix.add(peak_normal(shatter(r, 1.3, (30.0, 30.0, 5.0), 230, 0.0, 0.04, 0.28, 2600.0)), 0.0, -1.0)
    mix.add(peak_normal(thump(0.5, 300.0, 74.0, r, drop=0.03, t60=0.28, drive_db=14.0)), 0.0, -1.0)
    mix.add(peak_normal(thwack(0.2, r, 520.0, 0.12)), 0.0, -1.0)
    mix.add(peak_normal(paint(0.6, [Band([(0, 900), (0.6, 260)], 2.2, 0.0, 1.2)], r, 512) * perc(0.6, 0.004, 0.42)), 0.0, -4.0)
    for note, db in (("D5", -10.0), ("G5", -12.0)):
        mix.add(peak_normal(glass_note(pitch(note), 0.9, r, soft=0.05, t60=0.8)), 0.0, db)
    return saturate(peak_normal(mix.out()), 4.0)


# ---------------------------------------------------------------------------
# 星石与彩窗
# ---------------------------------------------------------------------------


@recipe("gem_pop")
def gem_pop(r: np.random.Generator, v: int) -> Array:
    """红宝石：从身上崩落的一声"啵"，厚而圆的玻璃音，落点偏低偏暖。"""
    mix = Mix()
    mix.add(peak_normal(thump(0.12, 330.0, 170.0, r, drop=0.016, t60=0.07)), 0.0, -4.0)
    mix.add(peak_normal(puff(0.12, r, 0.4)), 0.0, -12.0)
    mix.add(clink(r, 2349.0, 0.3, 0.5), 0.004, -5.0)
    for index, note in enumerate((("D5", "F5"), ("C5", "A5"))[v]):
        mix.add(peak_normal(glass_note(pitch(note), 0.75, r, soft=0.18, bright=0.75, t60=0.75, purity=0.2)), 0.004 + 0.075 * index, -0.5 - 2.0 * index)
    return mix.out()


@recipe("crystal_pop")
def crystal_pop(r: np.random.Generator, v: int) -> Array:
    """蓝水晶：更尖更冷，像棱柱被敲断，余音高而长。"""
    mix = Mix()
    mix.add(peak_normal(crack_run(0.03, r, 200.0, 500.0, 3200.0, 11000.0)), 0.0, -7.0)
    mix.add(clink(r, 3520.0, 0.42, 0.6), 0.006, -2.0)
    for index, note in enumerate((("A5", "E6"), ("D6", "A6"))[v]):
        mix.add(peak_normal(glass_note(pitch(note), 0.95, r, soft=0.0, bright=1.1, t60=1.0)), 0.006 + 0.06 * index, -1.0 - 2.0 * index)
    mix.add(peak_normal(shards(0.5, 12, r, 0.05, 0.16, 5200.0, 14000.0, (0.05, 0.2))), 0.02, -11.0)
    return mix.out()


@recipe("stone_socket")
def stone_socket(r: np.random.Generator, v: int) -> Array:
    """星石卡进石窗台的凹槽：石头扣合的"咔嗒"，随后石头里亮起一声低鸣。"""
    mix = Mix()
    mix.add(peak_normal(ring(stone(520.0, r, 10, 14.0), 0.12, r, contact_ms=0.25)), 0.0, -4.0)
    mix.add(peak_normal(ring(stone(290.0 - 20 * v, r, 12, 12.0), 0.2, r, contact_ms=0.45)), 0.055, 0.0)
    mix.add(peak_normal(ring(iron(1100.0, r, 0.07, 9), 0.12, r, contact_ms=0.2)), 0.055, -10.0)
    mix.add(peak_normal(thwack(0.08, r, 420.0, 0.05)), 0.055, -4.0)
    mix.add(clink(r, 2794.0, 0.26), 0.057, -8.0)
    mix.add(peak_normal(glass_note(pitch(("D5", "A4")[v]), 0.85, r, soft=0.25, bright=0.7, t60=0.85, purity=0.3)), 0.06, -4.0)
    return mix.out()


@recipe("stone_melt", room_db=-15.0)
def stone_melt(r: np.random.Generator, v: int) -> Array:
    """三块星石先后受热开裂，音高各自往下塌，最后融成一团咕嘟作响的热玻璃。"""
    mix = Mix(stereo=True)
    glow = flame(1.55, [(0, -30), (0.5, -8), (1.05, 0), (1.55, -34)], r, 1.6)
    mix.add(peak_normal(glow), 0.0, -7.0)
    for index, (note, pan) in enumerate((("A5", -0.55), ("F5", 0.0), ("D5", 0.55))):
        at = 0.02 + 0.24 * index
        mix.add(peak_normal(crack_run(0.06, r, 180.0, 420.0)), at, -9.0, pan)
        mix.add(clink(r, 2794.0 - 220 * index, 0.3), at + 0.02, -7.0, pan)
        sag = bowed_glass(pitch(note), 0.72 - 0.1 * index, r, attack=0.04, release=0.4, pressure=0.55, bend=[(0, 1.0), (0.25, 0.985), (1.1, 0.62)], friction=0.12)
        mix.add(peak_normal(sag), at + 0.02, -6.0, pan)
    mix.add(peak_normal(bubbles(1.0, 26.0, r, (7.0, 22.0), [(0, -14), (0.5, 0), (1.0, -8)], 0.1)), 0.5, -5.0)
    hum = paint(1.5, [Band([(0, 520), (1.5, 190)], 1.0, [(0, -30), (0.9, 0), (1.5, -30)], 1.5)], r, 1024)
    mix.add(peak_normal(hum), 0.0, -8.0)
    return mix.out()


@recipe("window_fill", room_db=-14.0)
def window_fill(r: np.random.Generator, v: int) -> Array:
    """熔化的玻璃从下往上涨：低音托着，明亮的泛音一格一格升上来，越满越亮。"""
    mix = Mix(stereo=True)
    seconds = 2.0
    body = paint(seconds, [Band([(0, 130), (1.7, 520), (seconds, 640)], 1.3, [(0, -30), (0.5, -8), (1.75, 0), (seconds, -26)], 1.4)], r, 1024)
    mix.add(peak_normal(body * np.maximum(1 + 0.35 * wander(len(body), 6.0, r), 0.1)), 0.0, -7.0)
    mix.add(peak_normal(bubbles(1.8, 24.0, r, (5.0, 20.0), [(0, 0), (1.8, -10)], 0.12)), 0.0, -10.0)
    for index, (note, pan) in enumerate((("D4", -0.4), ("A4", 0.4), ("D5", -0.25), ("F5", 0.25), ("A5", 0.0))):
        at = 0.08 + 0.27 * index
        rise = bowed_glass(pitch(note), 1.75 - at, r, attack=0.5, release=0.3, pressure=0.35 + 0.1 * index, bend=[(0, 0.88), (0.45, 1.0)], friction=0.08)
        mix.add(peak_normal(rise * curve(len(rise) / SR, [(0, 0.35), (1.75 - at, 1.0), (len(rise) / SR, 1.0)])[: len(rise)]), at, -8.0 - 0.5 * index, pan)
    for index, note in enumerate(("D5", "F5", "A5", "C6", "D6", "F6", "A6", "C7")):
        at = 0.25 + 1.42 * (index / 7) ** 0.86
        mix.add(peak_normal(glass_note(pitch(note), 0.8, r, soft=0.15, t60=0.75, purity=0.2)), at, -10.0 + 0.7 * index, (-0.6, 0.6)[index % 2])
    mix.add(peak_normal(rising_shimmer(1.5, HALO, r, 14.0)), 0.35, -11.0)
    for pan in (-0.7, 0.7):
        voice = choir_note(pitch("D5" if pan < 0 else "A5"), 1.0, r, "S", 5, "u", "a", attack=0.8, release=0.25)
        mix.add(peak_normal(voice), 0.75, -13.0, pan)
    return mix.out()


@recipe("window_lit", room_db=-90.0, tail_db=-50.0)
def window_lit(r: np.random.Generator, v: int) -> Array:
    """彩窗亮起：大钟、大鼓、合唱与整片玻璃同时鸣响，空心五度加九度，和战斗音乐的任何和弦都能叠。"""
    mix = Mix(stereo=True)
    mix.add(peak_normal(war_drum(r, 1.0, 55.0)), 0.0, -3.0)
    mix.add(peak_normal(thump(0.4, 300.0, 110.0, r, drop=0.025, t60=0.22, drive_db=12.0)), 0.0, -6.0)
    for note, pan, db in (("D3", 0.0, -3.0), ("D4", -0.3, -1.5), ("A4", 0.35, -3.0), ("D5", -0.15, -4.0)):
        mix.add(peak_normal(bell(pitch(note), 2.9, r, 3.4, 1.1, 0.5)), 0.0 + r.uniform(0, 0.006), db, pan)
    for index, (note, pan) in enumerate((("D5", -0.6), ("A5", 0.6), ("E6", -0.3), ("A6", 0.3))):
        mix.add(peak_normal(glass_note(pitch(note), 2.2, r, soft=0.05, t60=2.0)), 0.014 * index, -5.0 - index, pan)
    for pan in (-0.8, 0.8):
        mix.add(peak_normal(glass_wash(2.4, r, 0.004, 2.3, 2500.0, 150)), 0.0, -8.0, pan)
    for note, part, pan in (("D4", "T", -0.45), ("A4", "A", 0.45), ("D5", "S", -0.2), ("E5", "S", 0.25)):
        voice = choir_note(pitch(note), 1.25, r, part, 6, "a", attack=0.09, release=1.2, vibrato=18.0)
        mix.add(peak_normal(voice), 0.03, -8.0, pan)
    for note, pan in (("D2", -0.1), ("D3", 0.1)):
        mix.add(peak_normal(low_strings(pitch(note), 1.2, r, 0.08, 1.2, 6, 900.0)), 0.0, -9.0, pan)
    mix.add(peak_normal(glass_dust(1.5, 34, r, HALO)), 0.15, -14.0, 0.0)
    dry = saturate(peak_normal(mix.out()), 3.0)
    return reverb(dry, cathedral(), -8.0)[: int(3.6 * SR)]


@recipe("energy_take")
def energy_take(r: np.random.Generator, v: int) -> Array:
    """散落的光点往掌心收：稀疏的小玻璃音越来越密、越来越近，最后合成一声。"""
    mix = Mix()
    span = 0.5
    for index in range(17):
        at = span * (1 - (1 - index / 17) ** 1.7)
        note = HALO[int(r.integers(0, 5))]
        mix.add(peak_normal(glass_note(note, 0.3, r, soft=0.1, t60=0.2)), at, -16.0 + 9.0 * index / 17 + r.normal(0, 1.0))
    pull = paint(span + 0.05, [Band([(0, 900), (span, 3600)], 1.5, [(0, -30), (span - 0.02, 0), (span + 0.05, -34)], 1.3)], r, 512)
    mix.add(peak_normal(pull), 0.0, -8.0)
    mix.add(clink(r, 2794.0, 0.36), span, -5.0)
    for note, db in (("A5", -2.0), ("D6", -4.0)):
        mix.add(peak_normal(glass_note(pitch(note), 0.8, r, soft=0.1, t60=0.8)), span, db)
    mix.add(peak_normal(thump(0.16, 240.0, 130.0, r, drop=0.02, t60=0.09)), span, -9.0)
    return mix.out()


@recipe("buy_cards")
def buy_cards(r: np.random.Generator, v: int) -> Array:
    """星石落进石碗（一声），三张玻璃牌依次滑到面前。"""
    mix = Mix()
    mix.add(peak_normal(ring(stone(430.0, r, 11, 13.0), 0.16, r, contact_ms=0.35)), 0.0, -2.0)
    mix.add(clink(r, 2349.0, 0.3, 0.7), 0.004, -3.0)
    mix.add(peak_normal(glass_note(pitch("D5"), 0.6, r, soft=0.2, t60=0.55)), 0.004, -7.0)
    for index in range(3):
        at = 0.21 + 0.115 * index
        mix.add(peak_normal(whoosh(0.13, 0.085, 900.0, 3300.0 + 300 * index, r, width=1.3)), at, -9.0)
        mix.add(clink(r, 2637.0 + 160 * index, 0.24, 0.3), at + 0.09, -2.0 + 0.6 * index)
        mix.add(peak_normal(thwack(0.05, r, 420.0, 0.035)), at + 0.09, -12.0)
    return mix.out()


# ---------------------------------------------------------------------------
# 士气与烛火
# ---------------------------------------------------------------------------


@recipe("candle_snuff")
def candle_snuff(r: np.random.Generator, v: int) -> Array:
    """噗地一口气，火苗抖两下灭掉，玻璃烛罩留下一丝细长的尾音。"""
    mix = Mix()
    mix.add(peak_normal(puff(0.36, r, 1.0 + 0.1 * v)), 0.0, 0.0)
    flutter = flame(0.24, [(0, -4), (0.05, 0), (0.24, -36)], r, 0.55)
    mix.add(peak_normal(flutter), 0.015, -7.0)
    tail = bowed_glass(pitch(("A6", "F6", "D6")[v]), 0.22, r, attack=0.05, release=0.75, pressure=0.2, bend=[(0, 1.0), (0.9, 0.985)], drift_cents=6.0)
    mix.add(peak_normal(tail), 0.05, -17.0)
    mix.add(clink(r, 3136.0, 0.34, 0.0, 0.8), 0.045, -15.0)
    smoke = breath(0.7, [(0, -40), (0.12, -2), (0.2, 0), (0.7, -34)], r, [(0, 3000.0), (0.7, 5200.0)], 1.2)
    mix.add(peak_normal(smoke), 0.06, -19.0)
    return mix.out()


@recipe("candle_light")
def candle_light(r: np.random.Generator, v: int) -> Array:
    """灯芯"嚓"地着起来，火苗站稳，烛罩轻轻一亮。"""
    mix = Mix()
    strike = paint(0.1, [Band([(0, 4200), (0.1, 2000)], 1.8, 0.0, 1.0)], r, 256) * perc(0.1, 0.006, 0.09)
    mix.add(peak_normal(strike), 0.0, -4.0)
    mix.add(peak_normal(flame(0.6, [(0, -22), (0.07, 0), (0.18, -6), (0.6, -36)], r, 0.55)), 0.02, 0.0)
    mix.add(peak_normal(pops(0.4, 26.0, r, [(0, 0), (0.4, -14)])), 0.03, -9.0)
    mix.add(peak_normal(glass_note(pitch(("D6", "A5", "F6")[v]), 0.7, r, soft=0.35, bright=0.7, t60=0.7, purity=0.3)), 0.07, -10.0)
    return mix.out()


@recipe("morale_low", room_db=-12.0)
def morale_low(r: np.random.Generator, v: int) -> Array:
    """不刺耳的警示：两口低钟贴着小二度相互拍打，低弦跟着沉下去。"""
    mix = Mix(stereo=True)
    for note, pan, db in (("D3", -0.35, 0.0), ("Eb3", 0.35, -3.5), ("A2", 0.0, -5.0)):
        mix.add(peak_normal(bell(pitch(note), 2.1, r, 2.4, 0.8, 1.4)), 0.0, db, pan)
    mix.add(peak_normal(war_drum(r, 0.8, 58.0)), 0.0, -8.0)
    for note, pan in (("D2", -0.2), ("D3", 0.2)):
        mix.add(peak_normal(low_strings(pitch(note), 0.9, r, 0.25, 0.8, 6, 700.0)), 0.05, -9.0, pan)
    groan = bowed_glass(pitch("D5"), 1.0, r, attack=0.5, release=0.6, pressure=0.7, bend=[(0, 1.0), (1.5, 0.93)], friction=0.16)
    mix.add(peak_normal(lowpass(groan, 2400.0)), 0.1, -16.0, 0.15)
    mix.add(peak_normal(rumble(1.6, [(0, -8), (0.3, 0), (1.6, -34)], r, 70.0)), 0.0, -13.0)
    return mix.out()


__all__ = ["HALO", "fracture", "highpass"]
