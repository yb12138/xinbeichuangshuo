"""界面音效：全部是小块玻璃，音高落在 D 小调五声音阶上，盖在音乐上不会跑调。"""

from __future__ import annotations

import numpy as np

from .catalog import recipe
from .dsp import SR, Array, Band, Mix, fade, paint, peak_normal, perc, pitch, times
from .foley import puff, thwack, whoosh
from .modal import contact_click, glass_plate, iron, ring
from .voices import clink, glass_note


def _tap(r: np.random.Generator, width: float, height: float, hold: float, contact: float, seconds: float = 0.16) -> Array:
    """小玻璃片被轻点一下；hold 是手指按住它的程度，越大余音越短。"""
    return peak_normal(ring(glass_plate(width, height, 3.4, r, edge=hold, tilt=-1.5), seconds, r, contact_ms=contact, beat_hz=4.0))


@recipe("ui_hover")
def ui_hover(r: np.random.Generator, v: int) -> Array:
    mix = Mix()
    mix.add(clink(r, (2794.0, 2960.0, 2637.0)[v], 0.12, 0.0, 0.7), 0.003, 0.0)
    skin = paint(0.05, [Band(5200.0, 1.5, 0.0, 1.4)], r, 256) * perc(0.05, 0.007, 0.05)
    mix.add(peak_normal(skin), 0.0, -13.0)
    return mix.out()


@recipe("ui_tap")
def ui_tap(r: np.random.Generator, v: int) -> Array:
    mix = Mix()
    mix.add(clink(r, (2794.0, 2900.0, 2690.0)[v], 0.3), 0.0, 0.0)
    mix.add(_tap(r, 12.5 + 0.5 * v, 9.0, 55.0, 0.06), 0.0, -13.0)
    return mix.out()


@recipe("ui_confirm")
def ui_confirm(r: np.random.Generator, v: int) -> Array:
    mix = Mix()
    for at, note, db in ((0.0, "A5", -2.5), (0.088, "D6", 0.0)):
        mix.add(peak_normal(glass_note(pitch(note), 0.9, r, soft=0.0, t60=0.7)), at, db)
        mix.add(_tap(r, 14.0, 10.0, 40.0, 0.05), at, db - 7.0)
        mix.add(peak_normal(thwack(0.05, r, 520.0, 0.035)), at, db - 13.0)
    return mix.out()


@recipe("ui_cancel")
def ui_cancel(r: np.random.Generator, v: int) -> Array:
    mix = Mix()
    for at, note, hold, db in ((0.0, "F5", 0.34, -1.0), (0.08, "D5", 0.42, 0.0)):
        mix.add(peak_normal(glass_note(pitch(note), 0.45, r, soft=0.22, bright=0.8, t60=hold)), at, db)
        mix.add(_tap(r, 15.0, 11.0, 70.0, 0.18), at, db - 9.0)
    return mix.out()


@recipe("ui_error")
def ui_error(r: np.random.Generator, v: int) -> Array:
    """两片贴着小二度的厚玻璃被捂住敲两下：听得出"不行"，但不刺耳。"""
    mix = Mix()
    for index, at in enumerate((0.0, 0.12)):
        db = -2.0 if index == 0 else 0.0
        mix.add(peak_normal(glass_note(pitch("D4"), 0.26, r, soft=0.4, bright=0.8, t60=0.2)), at, db)
        mix.add(peak_normal(glass_note(pitch("Eb4"), 0.26, r, soft=0.4, bright=0.8, t60=0.18)), at, db - 2.0)
        mix.add(_tap(r, 24.0, 17.0, 75.0, 0.25), at, db - 4.0)
        mix.add(peak_normal(thwack(0.06, r, 300.0, 0.05)), at, db - 9.0)
    return mix.out()


@recipe("ui_open")
def ui_open(r: np.random.Generator, v: int) -> Array:
    mix = Mix()
    mix.add(peak_normal(ring(iron(1250.0, r, 0.05, 8), 0.08, r, 0.2)), 0.0, -15.0)
    mix.add(peak_normal(whoosh(0.3, 0.17, 600.0, 2600.0, r, width=1.5)), 0.0, -7.0)
    for index, note in enumerate(("A5", "D6", "F6", "A6")):
        mix.add(peak_normal(glass_note(pitch(note), 0.6, r, soft=0.1, t60=0.55)), 0.045 + 0.043 * index, -7.0 + index)
    return mix.out()


@recipe("ui_close")
def ui_close(r: np.random.Generator, v: int) -> Array:
    mix = Mix()
    mix.add(peak_normal(whoosh(0.24, 0.08, 500.0, 2000.0, r, width=1.5)), 0.0, -8.0)
    for index, note in enumerate(("A6", "F6", "D6")):
        mix.add(peak_normal(glass_note(pitch(note), 0.4, r, soft=0.15, t60=0.35)), 0.04 * index, -9.0)
    mix.add(_tap(r, 17.0, 13.0, 45.0, 0.12, 0.22), 0.14, 0.0)
    mix.add(peak_normal(thwack(0.07, r, 260.0, 0.05)), 0.14, -8.0)
    return mix.out()


@recipe("emote_pop")
def emote_pop(r: np.random.Generator, v: int) -> Array:
    """气泡破开的上滑音，叠一声俏皮的小玻璃铃。"""
    seconds = 0.07
    t = times(seconds)
    sweep = (420.0 + 50.0 * v) * 2 ** (1.5 * (t / seconds) ** 1.6)
    blob = np.sin(2 * np.pi * np.cumsum(sweep) / SR) * np.minimum(t / 0.006, 1) * fade(np.ones(len(t)), 0, 0.012)
    mix = Mix()
    mix.add(blob, 0.0, -6.0)
    mix.add(peak_normal(puff(0.12, r, 0.3)), 0.058, -16.0)
    mix.add(peak_normal(contact_click(0.02, r, 0.4)), 0.064, -13.0)
    first, second = (("A5", "D6"), ("C6", "F6"))[v]
    mix.add(peak_normal(glass_note(pitch(first), 0.6, r, soft=0.05, t60=0.55)), 0.066, -2.0)
    mix.add(peak_normal(glass_note(pitch(second), 0.7, r, soft=0.02, t60=0.65)), 0.13, -3.0)
    return mix.out()
