"""通用战斗动作。重兵器靠低频和速度感，快剑靠窄而薄的风；真正的玻璃与铁只在碰上的那一刻出现。"""

from __future__ import annotations

import numpy as np

from .catalog import recipe
from .dsp import SR, Array, Band, Mix, curve, fade, highpass, lowpass, paint, peak_normal, perc, pitch, saturate, sweep_lowpass, times, wander
from .foley import blast, breath, crack_run, fracture, glass_dust, pops, rubble, rumble, scrape, shards, shatter, thump, thwack, whoosh
from .modal import contact_click, drive, glass_bar, glass_plate, iron, ring, stone
from .voices import bell, bowed_glass, choir_note, clink, glass_note, glass_wash, iron_clang, war_drum


@recipe("swing_heavy")
def swing_heavy(r: np.random.Generator, v: int) -> Array:
    """两米长的巨刃抡过去：主体在 100 到 600 Hz，后面拖着一股被带起来的风。"""
    mix = Mix()
    mix.add(peak_normal(whoosh(0.62, 0.26 + 0.03 * v, 95.0, 480.0, r, width=1.7, power=2.4, flutter=0.3)), 0.0, 0.0)
    mix.add(peak_normal(whoosh(0.5, 0.24 + 0.03 * v, 320.0, 1500.0, r, width=1.2, power=3.0, edge_db=-14.0)), 0.02, -7.0)
    mix.add(peak_normal(whoosh(0.7, 0.4, 70.0, 210.0, r, width=1.6, power=2.0)), 0.04, -5.0)
    return saturate(peak_normal(mix.out()), 4.0)


@recipe("swing_fast")
def swing_fast(r: np.random.Generator, v: int) -> Array:
    seconds = (0.26, 0.24, 0.28)[v]
    mix = Mix()
    mix.add(peak_normal(whoosh(seconds, seconds * 0.46, 420.0, 2300.0 + 350 * v, r, width=1.1, power=3.0, edge_db=-7.0, flutter=0.12, sharp=(2.0, 1.6))), 0.0, 0.0)
    mix.add(peak_normal(whoosh(seconds * 1.2, seconds * 0.5, 210.0, 800.0, r, width=1.4, power=2.4)), 0.0, -8.0)
    return mix.out()


@recipe("thrust")
def thrust(r: np.random.Generator, v: int) -> Array:
    """枪尖笔直向前：风声一路收窄变尖，到顶突然停住。"""
    mix = Mix()
    seconds = 0.3
    rise = paint(seconds, [Band([(0, 380), (0.2, 1500 + 200 * v), (seconds, 2600)], [(0, 1.6), (0.24, 0.6), (seconds, 0.6)], [(0, -34), (0.2, 0), (0.25, -3), (seconds, -44)], 1.6)], r, 256)
    mix.add(peak_normal(rise), 0.0, 0.0)
    mix.add(peak_normal(whoosh(0.32, 0.19, 160.0, 520.0, r, width=1.5, power=2.6)), 0.0, -5.0)
    shaft = ring(iron(640.0 + 30 * v, r, 0.16, 9), 0.25, r, contact_ms=0.4)
    mix.add(peak_normal(shaft), 0.2, -16.0)
    return mix.out()


@recipe("bow_draw")
def bow_draw(r: np.random.Generator, v: int) -> Array:
    """木与弦的粘滑：吱呀声越来越密，张力音越来越高。"""
    seconds = 0.62
    n = len(times(seconds))
    rate = np.interp(times(seconds), [0, 0.45, seconds], [26.0, 74.0, 92.0]) * (1 + 0.12 * wander(n, 7.0, r))
    slips = np.diff(np.floor(np.cumsum(rate) / SR), prepend=0.0) * r.uniform(0.4, 1.0, n) * 30.0
    wood = drive(stone(310.0, r, 12, 26.0), slips + 0.05 * r.standard_normal(n))
    shape = curve(seconds, [(0, 0.0), (0.06, 0.5), (0.45, 1.0), (seconds, 0.0)])
    mix = Mix()
    mix.add(peak_normal(wood * shape), 0.0, 0.0)
    string = bowed_glass(pitch("D3"), 0.5, r, attack=0.3, release=0.12, pressure=1.0, bend=[(0, 0.8), (0.5, 1.25)], friction=0.5)
    mix.add(peak_normal(string), 0.0, -13.0)
    mix.add(peak_normal(breath(seconds, [(0, -34), (0.45, 0), (seconds, -30)], r, 700.0, 1.6)), 0.0, -13.0)
    return mix.out()


@recipe("bow_release")
def bow_release(r: np.random.Generator, v: int) -> Array:
    """弦猛地弹回：低而干的一声"嘣"，箭带着尖风飞走。"""
    seconds = 0.34
    t = times(seconds)
    f0 = 132.0 + 10 * v
    freq = f0 * (1 + 0.35 * np.exp(-t / 0.012))
    phase = np.cumsum(freq) / SR
    string = sum(np.sin(2 * np.pi * k * phase * (1 + 0.0006 * k * k) + r.uniform(0, 6.28)) / k**0.8 * np.exp(-t * (11 + 7 * k)) for k in range(1, 15))
    mix = Mix()
    mix.add(peak_normal(string * np.minimum(t / 0.0008, 1.0)), 0.0, 0.0)
    mix.add(peak_normal(thwack(0.08, r, 900.0, 0.045)), 0.0, -3.0)
    mix.add(peak_normal(thump(0.16, 190.0, 96.0, r, drop=0.014, t60=0.09)), 0.0, -4.0)
    mix.add(peak_normal(whoosh(0.4, 0.07, 700.0, 3300.0, r, width=0.9, power=2.6, edge_db=-6.0, flutter=0.1)), 0.008, -3.0)
    return mix.out()


@recipe("stab")
def stab(r: np.random.Generator, v: int) -> Array:
    """短、近、狠：一丝风，刃口没入布甲，玻璃匕首轻轻一颤。"""
    mix = Mix()
    mix.add(peak_normal(whoosh(0.09, 0.055, 1100.0, 4200.0, r, width=1.1, power=2.6, edge_db=-8.0)), 0.0, -8.0)
    at = 0.05
    mix.add(peak_normal(thwack(0.12, r, 780.0 + 60 * v, 0.06)), at, 0.0)
    mix.add(peak_normal(thwack(0.09, r, 2600.0, 0.05)), at, -6.0)
    mix.add(peak_normal(thump(0.22, 240.0, 105.0, r, drop=0.018, t60=0.12, drive_db=10.0)), at, -3.0)
    cloth = paint(0.12, [Band([(0, 3800), (0.12, 1900)], 1.8, 0.0, 1.1)], r, 256) * perc(0.12, 0.004, 0.1)
    mix.add(peak_normal(cloth), at + 0.004, -7.0)
    mix.add(clink(r, 2960.0, 0.2), at, -13.0)
    return saturate(peak_normal(mix.out()), 4.0)


@recipe("chant")
def chant(r: np.random.Generator, v: int) -> Array:
    """两三个人在石厅里低声唱一个音节：空心五度，从"呜"开口到"啊"。"""
    notes = (("D3", "T"), ("A3", "T"), ("D4", "A")) if v == 0 else (("A2", "B"), ("E3", "T"), ("A3", "A"))
    mix = Mix()
    for index, (note, part) in enumerate(notes):
        voice = choir_note(pitch(note), 0.62, r, part, 3, "u", "a", attack=0.12, release=0.38, vibrato=14.0, air=0.1)
        mix.add(peak_normal(voice), 0.018 * index, -1.5 * index)
    mix.add(peak_normal(breath(0.5, [(0, -8), (0.05, 0), (0.5, -30)], r, 1700.0, 2.0)), 0.0, -19.0)
    return mix.out()


@recipe("talisman")
def talisman(r: np.random.Generator, v: int) -> Array:
    """符纸哗地抖直，纸边高频颤动，末尾亮起一声小铃。"""
    seconds = 0.4
    n = len(times(seconds))
    flap = np.abs(np.sin(np.pi * np.cumsum(np.interp(times(seconds), [0, seconds], [46.0, 24.0]) * (1 + 0.2 * wander(n, 15.0, r))) / SR)) ** 5
    paper = paint(seconds, [Band([(0, 3600), (seconds, 2300)], 2.0, 0.0, 1.0), Band(900.0, 1.4, -8.0, 1.2)], r, 256)
    mix = Mix()
    mix.add(peak_normal(paper * (0.12 + flap) * perc(seconds, 0.006, 0.42)), 0.0, 0.0)
    mix.add(peak_normal(thwack(0.05, r, 1700.0, 0.03)), 0.0, -4.0)
    mix.add(peak_normal(whoosh(0.32, 0.12, 380.0, 1500.0, r, width=1.4)), 0.0, -6.0)
    for index, note in enumerate((("A5", "D6"), ("F5", "C6"))[v]):
        mix.add(peak_normal(glass_note(pitch(note), 0.8, r, soft=0.1, t60=0.8)), 0.16 + 0.06 * index, -7.0 - index)
    return mix.out()


@recipe("parry")
def parry(r: np.random.Generator, v: int) -> Array:
    """两把玻璃刃相磕：极脆的一击、刃口擦过的一小段嘶声，然后长长的双音余振。"""
    mix = Mix()
    mix.add(clink(r, 2349.0, 0.5, 0.0), 0.0, 0.0)
    mix.add(clink(r, 2960.0 - 120 * v, 0.4, 0.0), 0.004, -2.0)
    for f0, db in ((1174.7 * (1.0 + 0.03 * v), -5.0), (1567.0, -7.0)):
        blade = ring(glass_bar(f0, r, 0.85, 1.3), 0.9, r, contact_ms=0.04, beat_hz=13.0, phase_spread=1.4)
        mix.add(peak_normal(blade), 0.0, db)
    slide = paint(0.16, [Band([(0, 3800), (0.16, 8200)], 1.1, [(0, -2), (0.05, 0), (0.16, -26)], 1.4)], r, 256)
    mix.add(peak_normal(slide), 0.006, -7.0)
    mix.add(peak_normal(fracture(0.08, r, 0.025)), 0.0, -8.0)
    mix.add(peak_normal(thwack(0.1, r, 640.0, 0.06)), 0.0, -4.0)
    mix.add(peak_normal(thump(0.18, 260.0, 130.0, r, drop=0.015, t60=0.09)), 0.0, -7.0)
    mix.add(peak_normal(whoosh(0.34, 0.09, 500.0, 2400.0, r, width=1.2, power=2.6)), 0.03, -11.0)
    return mix.out()


# ---------------------------------------------------------------------------
# 对峙：时间冻住与恢复
# ---------------------------------------------------------------------------


@recipe("standoff_in", room_db=-20.0, tail_db=-46.0)
def standoff_in(r: np.random.Generator, v: int) -> Array:
    """倒放的玻璃从两侧涌向中间，到顶一刀掐断；只剩一记闷鼓和悬在半空的一丝弓玻璃。"""
    mix = Mix(stereo=True)
    rise = 0.52
    for note, pan, db in (("D5", -0.7, -3.0), ("A5", 0.7, -3.0), ("E6", -0.2, -8.0), ("D6", 0.35, -6.0)):
        tone = glass_note(pitch(note), rise * 1.5, r, soft=0.05, t60=rise * 1.7)[: int(rise * SR)][::-1]
        mix.add(fade(peak_normal(tone), 0.05, 0.004), 0.0, db, pan)
    for pan in (-0.85, 0.85):
        wash = glass_wash(rise, r, 0.002, rise * 1.2, 2200.0, 110)[::-1]
        mix.add(fade(peak_normal(wash), 0.05, 0.004), 0.0, -7.0, pan)
    pull = paint(rise, [Band([(0, 500), (rise, 2600)], 1.4, [(0, -34), (rise - 0.02, 0), (rise, -8)], 1.3)], r, 512)
    mix.add(peak_normal(pull), 0.0, -9.0)
    mix.add(peak_normal(thump(0.6, 130.0, 48.0, r, drop=0.05, t60=0.42, drive_db=13.0)), rise, -1.0)
    mix.add(peak_normal(thump(0.3, 280.0, 118.0, r, drop=0.03, t60=0.17, drive_db=13.0)), rise, -5.0)
    for note, pan, db in (("D6", -0.5, -17.0), ("Eb6", 0.5, -20.0)):
        thread = bowed_glass(pitch(note), 0.45, r, attack=0.08, release=0.6, pressure=0.25, drift_cents=7.0)
        mix.add(peak_normal(thread), rise + 0.02, db, pan)
    return mix.out()


@recipe("standoff_out", room_db=-16.0)
def standoff_out(r: np.random.Generator, v: int) -> Array:
    """冻住的空气"啪"地松开，碎光向两侧散去，风重新流动。"""
    mix = Mix(stereo=True)
    mix.add(peak_normal(crack_run(0.09, r, 120.0, 420.0)), 0.0, -8.0)
    at = 0.085
    mix.add(clink(r, 2794.0, 0.35, 0.6), at, -5.0, -0.15)
    for note, pan, db in (("A5", -0.45, -4.0), ("D6", 0.45, -5.0)):
        mix.add(peak_normal(glass_note(pitch(note), 0.8, r, soft=0.08, t60=0.75)), at, db, pan)
    for pan, high in ((-0.8, 1500.0), (0.8, 1900.0)):
        mix.add(peak_normal(whoosh(0.6, 0.12, 260.0, high, r, width=1.7, power=2.0)), at - 0.03, -4.0, pan)
    mix.add(peak_normal(shards(0.6, 26, r, 0.05, 0.2, 3400.0, 12500.0)), at, -12.0)
    mix.add(peak_normal(thump(0.2, 210.0, 100.0, r, drop=0.02, t60=0.11)), at, -7.0)
    return mix.out()


@recipe("knockback")
def knockback(r: np.random.Generator, v: int) -> Array:
    """身体被顶得后退：胸口一闷，鞋底在石面上擦出一道，最后站住。"""
    mix = Mix()
    mix.add(peak_normal(thump(0.32, 210.0, 78.0, r, drop=0.03, t60=0.18, drive_db=12.0)), 0.0, -2.0)
    mix.add(peak_normal(thwack(0.18, r, 380.0, 0.1)), 0.0, 0.0)
    skid = scrape(0.42, r, [(0, -20), (0.05, 0), (0.28, -6), (0.42, -34)], 700.0, 3600.0, 760.0)
    mix.add(peak_normal(highpass(skid, 240.0)), 0.05, -3.0)
    mix.add(peak_normal(thwack(0.1, r, 260.0, 0.07)), 0.41 + 0.03 * v, -7.0)
    mix.add(peak_normal(rubble(0.5, 14, r, 0.15, 700.0, 2600.0)), 0.12, -9.0)
    return saturate(peak_normal(mix.out()), 4.0)


@recipe("forced_hit")
def forced_hit(r: np.random.Generator, v: int) -> Array:
    """挡不住的一击：大鼓、黑铁和石头同时落下，没有任何铺垫。"""
    mix = Mix()
    mix.add(peak_normal(war_drum(r, 1.0, 62.0)), 0.0, -3.0)
    mix.add(peak_normal(thump(0.4, 340.0, 112.0, r, drop=0.022, t60=0.2, drive_db=15.0)), 0.0, -1.0)
    mix.add(peak_normal(thwack(0.2, r, 520.0, 0.11)), 0.0, 0.0)
    clang = iron_clang(r, 293.7, 1.1) * perc(1.1, 0.001, 0.9)
    mix.add(peak_normal(clang), 0.0, -5.0)
    mix.add(peak_normal(blast(0.7, r, 0.5, 150.0, -7.0)), 0.0, -5.0)
    mix.add(peak_normal(ring(stone(210.0, r, 13, 10.0), 0.3, r, contact_ms=0.5)), 0.0, -4.0)
    mix.add(peak_normal(rubble(0.8, 30, r, 0.2, 380.0, 2000.0)), 0.05, -9.0)
    mix.add(peak_normal(fracture(0.12, r, 0.045)), 0.0, -7.0)
    return saturate(peak_normal(mix.out()), 6.0)


@recipe("slash_split", room_db=-14.0)
def slash_split(r: np.random.Generator, v: int) -> Array:
    """一道极细的风从左到右划过，静了 70 毫秒，裂纹追上来，画面塌成两半。"""
    mix = Mix(stereo=True)
    slice_len = 0.15
    air = peak_normal(whoosh(slice_len, 0.085, 1300.0, 6800.0, r, width=0.8, power=2.4, edge_db=-1.0, flutter=0.05, sharp=(1.4, 2.2)))
    sweep = np.linspace(-0.95, 0.95, len(air))
    mix.add(np.stack([air * np.cos((sweep + 1) * np.pi / 4), air * np.sin((sweep + 1) * np.pi / 4)], axis=1), 0.0, -3.0)
    line = ring(glass_bar(2349.0, r, 0.5, 1.0), 0.5, r, contact_ms=0.03, beat_hz=15.0)
    mix.add(peak_normal(line), 0.08, -13.0, 0.2)
    run_at = 0.22
    run = crack_run(0.16, r, 160.0, 900.0)
    travel = np.linspace(-0.9, 0.9, len(run))
    mix.add(peak_normal(np.stack([run * np.cos((travel + 1) * np.pi / 4), run * np.sin((travel + 1) * np.pi / 4)], axis=1)), run_at, -6.0)
    fall = run_at + 0.16
    mix.add(peak_normal(thump(0.6, 160.0, 46.0, r, drop=0.045, t60=0.4, drive_db=14.0)), fall, -2.0)
    mix.add(peak_normal(thump(0.3, 330.0, 120.0, r, drop=0.025, t60=0.17, drive_db=14.0)), fall, -2.0)
    for pan in (-0.75, 0.75):
        mix.add(peak_normal(shatter(r, 1.2, (40.0, 30.0, 6.0), 130, 0.0, 0.05, 0.27, 2700.0)), fall + r.uniform(0, 0.012), -1.0, pan)
    mix.add(peak_normal(rumble(0.8, [(0, 0), (0.8, -36)], r, 90.0)), fall, -9.0)
    return saturate(peak_normal(mix.out()), 3.0)
