"""卡牌音效。牌是一片 10 x 15 厘米的玻璃，四周包着铅条：轻的时候清脆，砸下来的时候闷而重。"""

from __future__ import annotations

import numpy as np

from .catalog import recipe
from .dsp import Array, Band, Mix, paint, peak_normal, perc, pitch, saturate, times
from .foley import embers, flame, fracture, glass_dust, pops, shards, shatter, thump, thwack, whoosh
from .modal import drive, glass_plate, iron, ring
from .voices import clink, glass_note, glass_wash

GLINT = [pitch(note) for note in ("D6", "F6", "A6", "C7", "D7", "F7")]


def glass_card(r: np.random.Generator, seconds: float = 0.3, hold: float = 40.0, contact: float = 0.07, size: float = 1.0, bounce: float = 0.0) -> Array:
    """标准的一片玻璃牌被碰响：清脆的碰触在上，牌面自己的共振垫在下。hold 是被手或卡槽夹住的程度。"""
    touch = clink(r, 2830.0 / size, min(0.42, 7.5 / hold), bounce, min(1.0, contact * 3.0))
    plate = glass_plate(10.0 * size, 15.0 * size, 3.0, r, edge=hold)
    body = peak_normal(ring(plate, seconds, r, contact_ms=contact, beat_hz=4.0, phase_spread=1.2))
    out = np.zeros(max(len(touch), len(body)))
    out[: len(touch)] += touch
    out[: len(body)] += 0.3 * body
    return peak_normal(out)


def _slide(r: np.random.Generator, seconds: float, low: float, high: float) -> Array:
    """玻璃在玻璃上滑过：颗粒状的摩擦带着牌自己的共振。"""
    n = len(times(seconds))
    rub = r.standard_normal(n) * 0.4 + np.where(r.random(n) < 0.02, r.standard_normal(n) * 6.0, 0.0)
    body = drive(glass_plate(10.0, 15.0, 3.0, r, edge=90.0, tilt=1.0), rub)
    air = paint(seconds, [Band([(0, low), (seconds, high)], 1.6, 0.0, 1.3)], r, 256)
    shape = np.sin(np.pi * np.linspace(0, 1, n)) ** 1.2
    return peak_normal((peak_normal(body) * 0.6 + peak_normal(air) * 0.55) * shape)


@recipe("card_pick")
def card_pick(r: np.random.Generator, v: int) -> Array:
    mix = Mix()
    mix.add(_slide(r, 0.09, 3400.0, 7000.0), 0.0, -7.0)
    mix.add(glass_card(r, 0.4, 24.0, 0.02, 0.98 - 0.03 * v, 0.7), 0.05, 0.0)
    return mix.out()


@recipe("card_drop_back")
def card_drop_back(r: np.random.Generator, v: int) -> Array:
    mix = Mix()
    mix.add(glass_card(r, 0.22, 62.0, 0.1, 1.1), 0.0, 0.0)
    mix.add(glass_card(r, 0.18, 74.0, 0.12, 1.06), 0.04 + 0.009 * v, -5.0)
    mix.add(_slide(r, 0.06, 5200.0, 3000.0), 0.0, -13.0)
    mix.add(peak_normal(thwack(0.07, r, 320.0, 0.05)), 0.0, -13.0)
    return mix.out()


@recipe("card_throw")
def card_throw(r: np.random.Generator, v: int) -> Array:
    """脱手的一瞬是玻璃声，随后化成一道气流，后面拖着越飘越高的碎光。"""
    mix = Mix()
    mix.add(glass_card(r, 0.3, 30.0, 0.05), 0.0, -3.0)
    mix.add(peak_normal(whoosh(0.42, 0.13, 480.0, 3000.0 + 300 * v, r, width=1.5, edge_db=-15.0)), 0.0, 0.0)
    trail = glass_wash(0.5, r, 0.06, 0.55, 3200.0, 60)
    mix.add(peak_normal(trail), 0.05, -11.0)
    for index, note in enumerate(("A6", "D7", "F7", "A7")):
        mix.add(peak_normal(glass_note(pitch(note), 0.4, r, soft=0.1, t60=0.3)), 0.12 + 0.05 * index + r.uniform(0, 0.012), -12.0 - index)
    return mix.out()


@recipe("card_draw")
def card_draw(r: np.random.Generator, v: int) -> Array:
    mix = Mix()
    mix.add(peak_normal(whoosh(0.17, 0.115, 1100.0, 4600.0 - 250 * v, r, width=1.3, edge_db=-13.0)), 0.0, -4.0)
    mix.add(glass_card(r, 0.34, 30.0, 0.02, 0.96 + 0.03 * v, 0.45), 0.125, 0.0)
    mix.add(_slide(r, 0.05, 6000.0, 4000.0), 0.12, -10.0)
    return mix.out()


@recipe("card_slam")
def card_slam(r: np.random.Generator, v: int) -> Array:
    """主要受伤声：一整片厚玻璃拍在人身上，当场开裂。

    重量来自下坠的低频和身体的闷响，玻璃占最前面一截和零星碎屑，听几百次也不刺耳。
    """
    weight = (1.0, 0.93, 1.07, 0.88)[v]
    mix = Mix()
    mix.add(peak_normal(thump(0.3, 330.0 * weight, 118.0 * weight, r, drop=0.022, t60=0.15, drive_db=14.0)), 0.0, 0.0)
    mix.add(peak_normal(thump(0.32, 150.0 * weight, 62.0 * weight, r, drop=0.03, t60=0.17, drive_db=8.0)), 0.0, -6.0)
    mix.add(peak_normal(thwack(0.18, r, 440.0 * weight, 0.09)), 0.0, 0.5)
    mix.add(peak_normal(thwack(0.08, r, 1300.0 * weight, 0.04)), 0.0, -4.0)
    slab = ring(glass_plate(20.0, 14.0, 4.0, r, edge=90.0, tilt=0.0), 0.18, r, contact_ms=0.05, beat_hz=5.0, phase_spread=1.5)
    mix.add(peak_normal(slab), 0.0, -2.5)
    mix.add(peak_normal(fracture(0.14, r, 0.055)), 0.001, 0.0)
    mix.add(peak_normal(shards(0.9, 62 + 6 * v, r, 0.03, 0.24, 3000.0, 13000.0, (0.015, 0.15))), 0.003, 1.5)
    return saturate(peak_normal(mix.out()), 5.0)


@recipe("card_slot")
def card_slot(r: np.random.Generator, v: int) -> Array:
    mix = Mix()
    mix.add(peak_normal(ring(iron(1480.0, r, 0.05, 9), 0.09, r, 0.1)), 0.0, -7.0)
    mix.add(glass_card(r, 0.3, 30.0, 0.02, 0.97), 0.028, 0.0)
    mix.add(peak_normal(thwack(0.06, r, 420.0, 0.045)), 0.028, -10.0)
    mix.add(peak_normal(glass_note(pitch(("A5", "D6", "F6")[v]), 0.5, r, soft=0.08, t60=0.5)), 0.03, -4.0)
    return mix.out()


@recipe("card_burst")
def card_burst(r: np.random.Generator, v: int) -> Array:
    """比砸牌更亮更散：先是绷不住的一声脆裂，再是满地碎片。"""
    mix = Mix()
    mix.add(peak_normal(shatter(r, 1.3, (16.0, 12.0, 3.2), 250, -1.0, 0.035, 0.27)), 0.0, 0.0)
    mix.add(peak_normal(thump(0.2, 320.0, 130.0, r, drop=0.018, t60=0.11)), 0.0, -7.0)
    mix.add(peak_normal(thwack(0.12, r, 700.0, 0.06)), 0.0, -7.0)
    return saturate(peak_normal(mix.out()), 2.0)


@recipe("card_reveal")
def card_reveal(r: np.random.Generator, v: int) -> Array:
    mix = Mix()
    mix.add(peak_normal(whoosh(0.2, 0.12, 700.0, 3000.0, r, width=1.5)), 0.0, -7.0)
    mix.add(glass_card(r, 0.4, 26.0, 0.05), 0.13, -5.0)
    for index, note in enumerate(("D5", "A5", "D6")):
        mix.add(peak_normal(glass_note(pitch(note), 1.1, r, soft=0.08, t60=1.2)), 0.135 + 0.022 * index, -2.0 - 1.5 * index)
    mix.add(peak_normal(glass_wash(0.8, r, 0.03, 0.9, 3400.0, 70)), 0.14, -13.0)
    mix.add(peak_normal(glass_dust(0.6, 14, r, GLINT)), 0.2, -13.0)
    return mix.out()


@recipe("deck_shuffle")
def deck_shuffle(r: np.random.Generator, v: int) -> Array:
    """一叠薄玻璃牌哗啦啦交错落下：每片大小、力度、间隔都不同，最后磕齐。"""
    mix = Mix()
    at = 0.0
    for index in range(26):
        progress = index / 26
        size = float(np.exp(r.uniform(np.log(0.7), np.log(1.25))))
        mix.add(glass_card(r, 0.12, r.uniform(80.0, 140.0), 0.06, size), at, -9.0 + 5.0 * np.sin(np.pi * progress) + r.normal(0, 2.5))
        at += (0.046 - 0.026 * np.sin(np.pi * progress)) * r.uniform(0.45, 1.6)
    flutter = paint(at, [Band([(0, 3000.0), (at * 0.6, 5600.0), (at, 4200.0)], 1.8, 0.0, 1.2)], r, 256)
    grain = np.maximum(np.interp(times(at), np.linspace(0, at, 90), r.uniform(0.0, 1.0, 90)), 0.1)
    mix.add(peak_normal(flutter * grain * np.sin(np.pi * np.linspace(0, 1, len(flutter))) ** 0.6), 0.0, -5.0)
    for offset, db in ((0.07, -2.0), (0.16, 0.0)):
        mix.add(glass_card(r, 0.24, 50.0, 0.08, 1.15), at + offset, db)
        mix.add(peak_normal(thwack(0.08, r, 330.0, 0.05)), at + offset, db - 8.0)
    return mix.out()


@recipe("discard")
def discard(r: np.random.Generator, v: int) -> Array:
    """牌落进火盆：滑出、碰到铁盆、火苗一蹿，玻璃受热噼啪。"""
    mix = Mix()
    mix.add(peak_normal(whoosh(0.17, 0.05, 800.0, 2400.0, r, width=1.4)), 0.0, -7.0)
    mix.add(glass_card(r, 0.26, 44.0, 0.07, 1.02), 0.11, -5.0)
    mix.add(peak_normal(ring(iron(520.0 + 40 * v, r, 0.2, 10), 0.3, r, 0.35)), 0.112, -11.0)
    flare = flame(0.6, [(0, -26), (0.09, 0), (0.24, -4), (0.6, -40)], r, 0.8)
    mix.add(peak_normal(flare), 0.13, 0.0)
    mix.add(peak_normal(pops(0.6, 70.0, r, [(0, 0), (0.6, -18)])), 0.14, -4.0)
    mix.add(peak_normal(embers(0.5, 14.0, r, [(0, 0), (0.5, -18)])), 0.15, -12.0)
    return mix.out()
