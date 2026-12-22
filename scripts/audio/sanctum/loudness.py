"""响度与峰值测量（ITU-R BS.1770 的 K 加权），以及把音效推到目标响度。"""

from __future__ import annotations

import numpy as np
from scipy import signal

from .dsp import SR, Array, limit


def _k_filter(rate: int) -> tuple[tuple[Array, Array], tuple[Array, Array]]:
    k = np.tan(np.pi * 1681.974450955533 / rate)
    q, vh = 0.7071752369554196, 10 ** (3.999843853973347 / 20)
    vb = vh**0.4996667741545416
    a0 = 1 + k / q + k * k
    shelf_b = np.array([vh + vb * k / q + k * k, 2 * (k * k - vh), vh - vb * k / q + k * k]) / a0
    shelf_a = np.array([1.0, 2 * (k * k - 1) / a0, (1 - k / q + k * k) / a0])
    k = np.tan(np.pi * 38.13547087602444 / rate)
    q = 0.5003270373238773
    a0 = 1 + k / q + k * k
    pass_a = np.array([1.0, 2 * (k * k - 1) / a0, (1 - k / q + k * k) / a0])
    return (shelf_b, shelf_a), (np.array([1.0, -2.0, 1.0]), pass_a)


def _weighted_power(x: Array, rate: int = SR) -> Array:
    """K 加权后的瞬时功率，各声道相加。"""
    y = x if x.ndim == 2 else x[:, None]
    for b, a in _k_filter(rate):
        y = signal.lfilter(b, a, y, axis=0)
    return np.square(y).sum(axis=1)


def _windowed(x: Array, seconds: float, rate: int) -> Array:
    """滑动窗平均功率；短声音两侧补静音，和 ffmpeg ebur128 的 momentary 一致。"""
    size = int(round(seconds * rate))
    pad = np.zeros(size)
    power = np.concatenate([pad, _weighted_power(x, rate), pad])
    total = np.concatenate([[0.0], np.cumsum(power)])
    return (total[size:] - total[:-size]) / size


def momentary_max(x: Array, seconds: float = 0.4, rate: int = SR) -> float:
    """最响的 400 毫秒有多响（LUFS）。短音效用它当响度。"""
    return float(-0.691 + 10 * np.log10(max(_windowed(x, seconds, rate).max(), 1e-14)))


def perceived(x: Array, rate: int = SR) -> float:
    """音效的响度：最响的 100 毫秒（K 加权）。

    人耳对短声音的累积时间大约就是这么长。400 毫秒窗会把一声 20 毫秒的轻点算得过轻，
    结果反而被放得太响，所以归一化用它，报告里再同时给出 ffmpeg 的 400 毫秒数值。
    """
    return momentary_max(x, 0.1, rate)


def integrated(x: Array, rate: int = SR) -> float:
    """带门限的整体响度（LUFS），音乐用它。"""
    size, hop = int(0.4 * rate), int(0.1 * rate)
    power = _weighted_power(x, rate)
    if len(power) < size:
        return momentary_max(x, rate=rate)
    total = np.concatenate([[0.0], np.cumsum(power)])
    starts = np.arange(0, len(power) - size + 1, hop)
    blocks = (total[starts + size] - total[starts]) / size
    level = -0.691 + 10 * np.log10(np.maximum(blocks, 1e-14))
    kept = blocks[level > -70.0]
    if kept.size == 0:
        return -70.0
    gate = -0.691 + 10 * np.log10(kept.mean()) - 10.0
    kept = blocks[(level > -70.0) & (level > gate)]
    return float(-0.691 + 10 * np.log10(kept.mean()))


def true_peak_db(x: Array) -> float:
    """四倍过采样后的峰值（dBTP）。"""
    up = signal.resample_poly(np.pad(x, ((64, 64),) + ((0, 0),) * (x.ndim - 1)), 4, 1, axis=0)
    return float(20 * np.log10(max(np.abs(up).max(), 1e-9)))


def to_loudness(x: Array, target: float, ceiling_db: float = -1.6, measure=perceived, max_squash_db: float = 7.0) -> Array:
    """调到目标响度。峰值超限时交给限幅器，但最多压 max_squash_db，宁可轻一点也不压扁瞬态。"""
    base = x * 10 ** ((target - measure(x)) / 20)
    overshoot = true_peak_db(base) - ceiling_db
    if overshoot <= 0:
        return base
    allowed = base * 10 ** (min(0.0, max_squash_db - overshoot) / 20)
    out = limit(allowed, ceiling_db)
    for _ in range(4):
        shortfall = target - measure(out)
        if shortfall < 0.15 or true_peak_db(allowed) - ceiling_db > max_squash_db - 0.1:
            break
        allowed = allowed * 10 ** (min(shortfall, max_squash_db) / 20)
        out = limit(allowed, ceiling_db)
    return out
