"""七系元素。每系一个出手（cast）和一个命中（hit），遮住画面也要能分清是哪一系。"""

from __future__ import annotations

import numpy as np

from .catalog import recipe
from .dsp import Array, Band, Mix, count, curve, fade, highpass, lowpass, paint, peak_normal, perc, pitch, saturate, sweep_lowpass, times, wander
from .foley import arcs, blast, breath, bubbles, droplets, embers, flame, glass_dust, pops, rising_shimmer, rubble, rumble, scrape, shards, splash, tear, thump, thwack, whoosh
from .modal import glass_plate, ring, stone
from .voices import bowed_glass, choir_note, glass_note, glass_wash

SCALE = [pitch(note) for note in ("D5", "F5", "A5", "C6", "D6", "F6", "A6", "C7", "D7")]


# ---------------------------------------------------------------------------
# 火
# ---------------------------------------------------------------------------


@recipe("cast_fire")
def cast_fire(r: np.random.Generator, v: int) -> Array:
    """先是"呼"地点着，再卷成一团往前涌，柴火般的爆裂里夹几声受热的玻璃。"""
    mix = Mix()
    mix.add(peak_normal(thump(0.24, 150.0, 74.0, r, drop=0.05, t60=0.2, drive_db=8.0)), 0.01, -8.0)
    mix.add(peak_normal(blast(0.85, r, 0.8, 130.0, -7.0, 0.09)), 0.0, -4.0)
    mix.add(peak_normal(flame(1.0, [(0, -26), (0.06, -4), (0.22, 0), (0.5, -3), (0.75, -12), (1.0, -46)], r)), 0.0, 0.0)
    mix.add(peak_normal(pops(0.95, 60.0, r, [(0, -10), (0.15, 0), (0.6, -5), (0.95, -20)])), 0.02, -3.0)
    mix.add(peak_normal(embers(0.8, 14.0, r, [(0, -14), (0.25, 0), (0.8, -18)])), 0.05, -12.0)
    return saturate(peak_normal(mix.out()), 4.0)


@recipe("hit_fire")
def hit_fire(r: np.random.Generator, v: int) -> Array:
    """火球炸开：低沉的爆燃为主，火舌翻卷着散去，碎玻璃只在边缘闪几下。"""
    mix = Mix()
    mix.add(peak_normal(blast(1.25, r, 0.95, 125.0 + 14 * v, -7.0)), 0.0, 0.0)
    mix.add(peak_normal(thump(0.4, 170.0, 62.0, r, drop=0.05, t60=0.26, drive_db=13.0)), 0.0, -7.0)
    mix.add(peak_normal(thwack(0.14, r, 520.0, 0.08)), 0.0, -4.0)
    mix.add(peak_normal(flame(1.3, [(0, -18), (0.1, -3), (0.3, 0), (0.65, -8), (1.3, -46)], r, 1.0)), 0.02, -4.0)
    mix.add(peak_normal(pops(1.1, 34.0, r, [(0, -12), (0.25, 0), (1.1, -16)])), 0.1, -9.0)
    mix.add(peak_normal(shards(0.8, 22, r, 0.05, 0.22, 2600.0, 9000.0)), 0.01, -16.0)
    return saturate(peak_normal(mix.out()), 5.0)


# ---------------------------------------------------------------------------
# 水
# ---------------------------------------------------------------------------


def _wet_glass(note: str, seconds: float, r: np.random.Generator, depth: float = 0.035, rate: float = 5.2) -> Array:
    """盛着水的玻璃被敲响：水面晃动让音高摇摆着往下沉。"""
    t = times(seconds)
    sway = 1 + depth * np.exp(-t / (0.45 * seconds)) * np.sin(2 * np.pi * rate * t + r.uniform(0, 1.0)) - 0.03 * t / seconds
    dry = glass_note(pitch(note), seconds, r, soft=0.18, t60=seconds * 1.1)
    positions = np.clip(np.cumsum(sway), 0, len(dry) - 2)
    return peak_normal(np.interp(positions, np.arange(len(dry)), dry))


def _drops(r: np.random.Generator, start: float, end: float, amount: int, first_db: float, last_db: float) -> list[tuple[float, float]]:
    at = np.sort(start + (end - start) * r.random(amount) ** 1.4)
    return [(float(t), float(np.interp(t, [start, end], [first_db, last_db]) + r.normal(0, 3.5))) for t in at]


@recipe("cast_water")
def cast_water(r: np.random.Generator, v: int) -> Array:
    """水浪涌起：低沉的一推，颗粒状的水花越来越密，水泡咕噜着往上冒。"""
    mix = Mix()
    push = paint(0.95, [Band([(0, 170), (0.36, 420), (0.95, 230)], 1.7, [(0, -30), (0.34, 0), (0.6, -6), (0.95, -40)], 1.4)], r, 1024)
    mix.add(peak_normal(push * np.maximum(1 + 0.45 * wander(len(push), 8.0, r), 0.05)), 0.0, -5.0)
    mix.add(peak_normal(splash(1.0, 2200.0, r, [(0, -24), (0.36, 0), (0.6, -5), (1.0, -34)], 520.0, 6000.0)), 0.0, 0.0)
    mix.add(peak_normal(droplets(1.0, _drops(r, 0.02, 0.9, 17, -4.0, -8.0), r)), 0.0, -3.0)
    mix.add(peak_normal(bubbles(0.8, 26.0, r, (1.8, 6.0), [(0, 0), (0.8, -8)])), 0.0, -9.0)
    mix.add(_wet_glass("A4", 0.7, r), 0.16, -22.0)
    return mix.out()


@recipe("hit_water")
def hit_water(r: np.random.Generator, v: int) -> Array:
    """整道浪拍在身上：一声厚的"啪"，水花散开，水珠稀稀拉拉落回水里。"""
    mix = Mix()
    mix.add(peak_normal(thump(0.24, 210.0, 90.0, r, drop=0.03, t60=0.13, drive_db=10.0)), 0.0, -7.0)
    mix.add(peak_normal(thwack(0.16, r, 620.0, 0.1)), 0.0, -1.0)
    mix.add(peak_normal(splash(1.0, 4200.0, r, [(0, 0), (0.05, -1), (0.2, -10), (0.5, -21), (1.0, -40)], 520.0, 6800.0)), 0.0, 1.0)
    wash = paint(0.7, [Band([(0, 1500), (0.7, 700)], 2.4, 0.0, 1.2)], r, 512) * perc(0.7, 0.004, 0.34)
    mix.add(peak_normal(wash * np.maximum(1 + 0.5 * wander(len(wash), 22.0, r), 0.05)), 0.0, -4.0)
    mix.add(peak_normal(splash(0.3, 2600.0, r, [(0, -12), (0.04, 0), (0.3, -26)], 600.0, 6000.0)), 0.2 + 0.05 * v, -9.0)
    mix.add(peak_normal(droplets(1.15, _drops(r, 0.12, 1.05, 21, -2.0, -15.0), r)), 0.0, -5.0)
    mix.add(_wet_glass(("D5", "C5")[v], 0.8, r, 0.045), 0.02, -24.0)
    return saturate(peak_normal(mix.out()), 3.0)


# ---------------------------------------------------------------------------
# 地
# ---------------------------------------------------------------------------


def _block(f0: float, r: np.random.Generator, grit_db: float = -6.0) -> Array:
    """一块石头撞石头：低而短，带一层碎屑声。"""
    mix = Mix()
    mix.add(peak_normal(ring(stone(f0, r, 13, 10.0), 0.3, r, contact_ms=0.7)), 0.0, 0.0)
    grit = paint(0.14, [Band(900.0, 2.0, 0.0, 1.2), Band(2600.0, 1.4, -9.0, 1.2)], r, 256) * perc(0.14, 0.001, 0.09)
    mix.add(peak_normal(grit), 0.0, grit_db)
    return peak_normal(mix.out())


@recipe("cast_earth")
def cast_earth(r: np.random.Generator, v: int) -> Array:
    mix = Mix()
    mix.add(peak_normal(scrape(0.72, r, [(0, -24), (0.2, -4), (0.5, 0), (0.72, -30)], 300.0, 1700.0, 520.0)), 0.0, -3.0)
    mix.add(peak_normal(rumble(0.85, [(0, -20), (0.35, 0), (0.85, -36)], r, 105.0)), 0.0, -11.0)
    for at, f0, db in ((0.06, 205.0, -3.0), (0.26, 250.0, -1.0), (0.45, 310.0, 1.0)):
        mix.add(_block(f0, r), at, db)
    mix.add(peak_normal(rubble(0.7, 34, r, 0.2, 480.0, 2300.0)), 0.18, -3.0)
    return saturate(peak_normal(mix.out()), 4.0)


@recipe("hit_earth")
def hit_earth(r: np.random.Generator, v: int) -> Array:
    mix = Mix()
    mix.add(peak_normal(thump(0.5, 165.0 - 12 * v, 54.0, r, drop=0.04, t60=0.3, drive_db=14.0)), 0.0, -4.5)
    mix.add(peak_normal(thump(0.3, 330.0 - 20 * v, 128.0, r, drop=0.025, t60=0.16, drive_db=14.0)), 0.0, -2.0)
    mix.add(_block(172.0 + 14 * v, r, -1.0), 0.0, 1.0)
    mix.add(_block(290.0 - 16 * v, r, -1.0), 0.012, -1.0)
    crunch = paint(0.35, [Band([(0, 1200), (0.35, 520)], 2.2, 0.0, 1.1)], r, 256)
    mix.add(peak_normal(crunch * perc(0.35, 0.002, 0.24) * np.maximum(1 + 0.6 * wander(len(crunch), 60.0, r), 0.05)), 0.0, 1.5)
    mix.add(peak_normal(rubble(1.15, 70, r, 0.26, 330.0, 2200.0)), 0.05, 0.5)
    mix.add(peak_normal(rumble(1.0, [(0, 0), (1.0, -34)], r, 80.0)), 0.02, -13.0)
    return saturate(peak_normal(mix.out()), 5.0)


# ---------------------------------------------------------------------------
# 风
# ---------------------------------------------------------------------------


def _blade(seconds: float, low: float, high: float, r: np.random.Generator, edge: float = -3.0) -> Array:
    """一片薄风：窄、快、带轻微的啸叫。"""
    air = whoosh(seconds, seconds * 0.42, low, high, r, width=0.9, power=2.8, edge_db=edge, flutter=0.12, sharp=(2.2, 1.7))
    return peak_normal(highpass(air, 260.0))


@recipe("cast_wind")
def cast_wind(r: np.random.Generator, v: int) -> Array:
    mix = Mix()
    mix.add(peak_normal(whoosh(0.75, 0.36, 230.0, 700.0, r, width=1.8, flutter=0.3)), 0.0, -7.0)
    for at, high, db in ((0.0, 2600.0, -3.0), (0.13, 3300.0, -1.0), (0.27, 4300.0, 0.0)):
        mix.add(_blade(0.34, 620.0, high, r), at, db)
    return mix.out()


@recipe("hit_wind")
def hit_wind(r: np.random.Generator, v: int) -> Array:
    """三刀连切，前两刀轻、最后一刀吃到身上；切完还有一股回旋的风。"""
    mix = Mix()
    for at, high, db in ((0.0, 3600.0, -4.0), (0.08, 4500.0 - 300 * v, -2.0), (0.17, 3100.0, 0.0)):
        mix.add(_blade(0.19, 520.0, high, r, -7.0), at, db)
    last = 0.17 + 0.07
    mix.add(peak_normal(thwack(0.2, r, 420.0, 0.11)), last, -2.0)
    mix.add(peak_normal(thump(0.28, 250.0, 104.0, r, drop=0.022, t60=0.15, drive_db=9.0)), last, -5.0)
    swirl = whoosh(0.7, 0.16, 300.0, 1250.0, r, width=1.5, edge_db=-16.0, flutter=0.35)
    mix.add(peak_normal(swirl), last - 0.05, -2.0)
    mix.add(peak_normal(shards(0.6, 22, r, 0.04, 0.18, 3600.0, 12500.0)), last + 0.004, -17.0)
    return saturate(peak_normal(mix.out()), 3.0)


# ---------------------------------------------------------------------------
# 雷
# ---------------------------------------------------------------------------


@recipe("cast_thunder")
def cast_thunder(r: np.random.Generator, v: int) -> Array:
    """电荷聚拢：断断续续的滋滋声越来越密、越来越高，底下压着一层闷雷。"""
    mix = Mix()
    mix.add(peak_normal(arcs(0.78, r, [(0, -15), (0.3, -7), (0.62, 0), (0.7, 0), (0.78, -24)], [(0, 74.0), (0.45, 104.0), (0.78, 168.0)])), 0.0, 0.0)
    mix.add(peak_normal(pops(0.78, 70.0, r, [(0, -12), (0.62, 0), (0.78, -12)])), 0.0, -6.0)
    mix.add(peak_normal(rumble(0.8, [(0, -16), (0.62, 0), (0.8, -24)], r, 105.0)), 0.0, -6.0)
    return saturate(peak_normal(mix.out()), 6.0)


@recipe("hit_thunder")
def hit_thunder(r: np.random.Generator, v: int) -> Array:
    """干裂在前，跟着是滚开的雷声；残余电弧和被震响的玻璃只在缝隙里露一点。"""
    mix = Mix()
    mix.add(peak_normal(tear(0.22, r, 6 + v, 0.022)), 0.0, 0.0)
    mix.add(peak_normal(blast(1.5, r, 1.15, 115.0, -7.5)), 0.006, 0.5)
    swells = 0.55 + 0.45 * np.clip(wander(count(1.5), 4.5, r), -1.0, 1.6)
    mix.add(peak_normal(blast(1.5, r, 1.5, 95.0, -9.0, 0.05) * swells), 0.08, -4.0)
    mix.add(peak_normal(arcs(0.32, r, [(0, 0), (0.12, -8), (0.32, -30)], [(0, 170.0), (0.32, 90.0)])), 0.03, -12.0)
    seconds = 0.9
    t = times(seconds)
    buzz = 1 + 0.6 * np.sin(2 * np.pi * 97.0 * t + 1.5 * np.sin(2 * np.pi * 7.0 * t)) * np.exp(-t / 0.35)
    pane = ring(glass_plate(34.0, 25.0, 4.5, r, edge=7.0, tilt=-1.0), seconds, r, contact_ms=0.12, beat_hz=11.0, phase_spread=1.5)
    mix.add(peak_normal(pane * buzz), 0.03, -14.0)
    return saturate(peak_normal(mix.out()), 5.0)


# ---------------------------------------------------------------------------
# 光
# ---------------------------------------------------------------------------


@recipe("cast_light")
def cast_light(r: np.random.Generator, v: int) -> Array:
    mix = Mix()
    for index, note in enumerate(("D5", "A5", "D6", "F6", "A6", "D7")):
        mix.add(peak_normal(glass_note(pitch(note), 0.9, r, soft=0.05, t60=0.9)), 0.085 * index, -5.0 + 0.8 * index)
    mix.add(peak_normal(rising_shimmer(0.62, SCALE, r, 40.0)), 0.0, -3.0)
    bloom = glass_wash(0.85, r, 0.5, 1.6, 2600.0, 120)
    mix.add(peak_normal(bloom * curve(0.85, [(0, 0.0), (0.55, 1.0), (0.85, 0.0)])), 0.0, -8.0)
    for note, db in (("D5", -8.0), ("A5", -9.0)):
        mix.add(peak_normal(choir_note(pitch(note), 0.42, r, "S", 5, "o", "a", attack=0.3, release=0.35)), 0.05, db)
    mix.add(peak_normal(breath(0.8, [(0, -30), (0.45, 0), (0.8, -36)], r, [(0, 1500.0), (0.8, 4800.0)], 1.8)), 0.0, -13.0)
    return mix.out()


@recipe("hit_light")
def hit_light(r: np.random.Generator, v: int) -> Array:
    mix = Mix()
    chord = (("D5", "A5", "D6", "E6", "A6"), ("A4", "E5", "A5", "D6", "F6"))[v]
    for index, note in enumerate(chord):
        mix.add(peak_normal(glass_note(pitch(note), 1.25, r, soft=0.02, t60=1.35)), 0.007 * index, -1.0 - 1.2 * index)
    mix.add(peak_normal(glass_wash(1.1, r, 0.003, 1.5, 2600.0, 170)), 0.0, -4.0)
    mix.add(peak_normal(thump(0.26, 260.0, 110.0, r, drop=0.02, t60=0.14, drive_db=8.0)), 0.0, -4.0)
    mix.add(peak_normal(thwack(0.14, r, 900.0, 0.08)), 0.0, -4.0)
    mix.add(peak_normal(choir_note(pitch("A5"), 0.35, r, "S", 5, "a", attack=0.03, release=0.6)), 0.01, -9.0)
    mix.add(peak_normal(glass_dust(0.8, 22, r, SCALE[4:])), 0.1, -12.0)
    return saturate(peak_normal(mix.out()), 2.0)


# ---------------------------------------------------------------------------
# 暗
# ---------------------------------------------------------------------------


def _inhale(seconds: float, r: np.random.Generator, start: float = 3200.0, end: float = 190.0) -> Array:
    """倒吸：音量越来越大，频率却越来越低，最后被掐断。"""
    t = times(seconds)
    rise = np.exp(4.6 * (t / seconds - 1.0))
    air = paint(seconds, [Band([(0, start), (seconds * 0.7, 900.0), (seconds, end)], 1.7, 0.0, 1.2), Band([(0, start * 1.8), (seconds, end * 3)], 1.2, -8.0, 1.2)], r, 512)
    wash = glass_wash(seconds, r, 0.003, seconds * 1.3, 1500.0, 90)[::-1]
    out = peak_normal(air * rise) + 0.5 * peak_normal(sweep_lowpass(wash, [(0, 9000.0), (seconds, 700.0)]))
    return fade(out, 0.01, 0.006)


@recipe("cast_dark", room_db=-26.0)
def cast_dark(r: np.random.Generator, v: int) -> Array:
    mix = Mix()
    mix.add(peak_normal(_inhale(0.62, r)), 0.0, 0.0)
    pull = bowed_glass(pitch("D4"), 0.56, r, attack=0.42, release=0.05, pressure=0.9, bend=[(0, 1.35), (0.6, 0.72)], friction=0.18)
    mix.add(peak_normal(lowpass(pull, 1400.0)), 0.0, -17.0)
    mix.add(peak_normal(rumble(0.62, [(0, -26), (0.58, 0), (0.62, -20)], r, 60.0)), 0.0, -5.0)
    mix.add(peak_normal(thump(0.26, 190.0, 70.0, r, drop=0.03, t60=0.15, drive_db=12.0)), 0.63, -7.0)
    return saturate(peak_normal(mix.out()), 4.0)


@recipe("hit_dark", room_db=-24.0)
def hit_dark(r: np.random.Generator, v: int) -> Array:
    """0.15 秒的倒吸，30 毫秒的空白，然后是闷而深的一击。空白让低响显得更重。"""
    mix = Mix()
    mix.add(peak_normal(_inhale(0.15, r, 2600.0, 260.0)), 0.0, -8.0)
    at = 0.18
    mix.add(peak_normal(thump(0.75, 150.0 - 10 * v, 46.0, r, drop=0.05, t60=0.45, drive_db=18.0)), at, -4.0)
    mix.add(peak_normal(thump(0.45, 330.0 - 24 * v, 126.0, r, drop=0.03, t60=0.24, drive_db=16.0)), at, 0.0)
    dead = ring(glass_plate(32.0, 24.0, 5.0, r, edge=34.0, tilt=-3.0), 0.4, r, contact_ms=0.5, beat_hz=3.0)
    mix.add(peak_normal(lowpass(dead, 1600.0)), at, 1.0)
    mix.add(peak_normal(thwack(0.24, r, 420.0, 0.16)), at, 1.0)
    tail = paint(0.95, [Band([(0, 420), (0.95, 120)], 1.6, 0.0, 1.4)], r, 1024) * perc(0.95, 0.02, 0.9)
    mix.add(peak_normal(tail), at + 0.02, -9.0)
    return saturate(peak_normal(mix.out()), 5.0)

