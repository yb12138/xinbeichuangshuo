"""音效出厂前的最后一道：清低频、收高频、修头尾、贴身空间、统一响度。"""

from __future__ import annotations

import numpy as np

from .catalog import FINISH, RECIPES, Cue
from .dsp import SR, Array, count, fade, highpass, lowpass, rng_for, shelf, trim_tail
from .loudness import perceived, to_loudness
from .space import chamber, reverb, reverb_mono

CEILING_DB = -1.7  # 编码会让峰值略微抬高，先留出余量


def _snap_start(x: Array, threshold_db: float = -48.0, keep: float = 0.0015) -> Array:
    """去掉开头听不见的部分，让声音和画面的落点对齐。"""
    level = np.abs(x) if x.ndim == 1 else np.abs(x).max(axis=1)
    audible = np.nonzero(level > level.max() * 10 ** (threshold_db / 20))[0]
    start = max(0, int(audible[0]) - int(keep * SR)) if audible.size else 0
    return x[start:]


def finish(x: Array, cue: Cue, room_db: float = -11.0, snap: bool = True, tail_db: float = -54.0) -> Array:
    out = highpass(x, 32.0)
    if room_db > -60.0:
        space = chamber()
        out = reverb(out, space, room_db) if cue.stereo else reverb_mono(out, space, room_db)
    out = lowpass(out, 16500.0, 2)
    if snap:
        out = _snap_start(out)
    out = fade(trim_tail(out, tail_db, 0.12), 0.0006, 0.0)
    return to_loudness(out, cue.lufs, CEILING_DB)


def build(cue: Cue, variant: int) -> Array:
    """合成一个变体。随机源只由编号和变体决定，改动别的音效不会影响它。"""
    raw = RECIPES[cue.id](rng_for("sfx", cue.id, variant), variant)
    if cue.stereo and raw.ndim == 1:
        raise ValueError(f"{cue.id} 应该是立体声")
    if raw.ndim == 2 and not cue.stereo:
        raise ValueError(f"{cue.id} 应该是单声道")
    return finish(raw, cue, **FINISH[cue.id])


def shortfall(x: Array, cue: Cue) -> float:
    """离目标响度还差多少，正数表示被峰值上限卡住了。"""
    return cue.lufs - perceived(x)


__all__ = ["build", "finish", "shortfall", "count"]
