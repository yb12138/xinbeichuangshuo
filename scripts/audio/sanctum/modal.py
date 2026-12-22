"""模态合成：把物体看成一组各自衰减的振动模式。

玻璃、铁、石头、鼓皮的区别只在三件事：模式频率怎么排列、每个模式响多久、敲它的东西有多硬。

玻璃的参数是对照试听和真实录音的统计量定下来的：各次泛音接近等强、衰减不随频率急剧变快、
每个模式有拍频，主音之间还要塞满几十根弱的杂散模式（真实碰杯的谱峰只比底部高 35 dB 左右）。
只剩一个慢慢衰减的基音就会变成合成器提示音；高频死得太快就会变成木头或塑料。
所以"被手捂住的玻璃"用与频率无关的 edge 阻尼来缩短，而不是降低 Q。
"""

from __future__ import annotations

from dataclasses import dataclass, replace

import numpy as np
from scipy import signal

from .dsp import SR, Array, Param, count, param, wander

# 酒杯口沿、自由板条、圆形鼓皮的模式频率比，来自板壳与膜的振动理论。
GLASS_RIM = (1.0, 2.32, 4.25, 6.63, 9.38, 12.22)
FREE_BAR = (1.0, 2.756, 5.404, 8.933, 13.34)
MEMBRANE = (1.0, 1.594, 2.136, 2.296, 2.653, 2.918, 3.156, 3.501, 3.652, 4.06, 4.601, 5.131)


@dataclass(frozen=True)
class Modes:
    freq: Array
    amp: Array
    t60: Array

    def tuned(self, ratio: float) -> "Modes":
        return replace(self, freq=self.freq * ratio)

    def damped(self, factor: float) -> "Modes":
        return replace(self, t60=self.t60 * factor)

    def shaded(self, db_per_octave: float, ref: float = 1000.0) -> "Modes":
        """整体调亮或调暗。"""
        return replace(self, amp=self.amp * 10 ** (db_per_octave * np.log2(self.freq / ref) / 20))

    def joined(self, other: "Modes", level: float = 1.0) -> "Modes":
        return Modes(
            np.concatenate([self.freq, other.freq]),
            np.concatenate([self.amp, other.amp * level]),
            np.concatenate([self.t60, other.t60]),
        )


def _modes(freq: Array, amp: Array, t60: Array, fmax: float = 15500.0) -> Modes:
    keep = (freq > 25.0) & (freq < fmax)
    return Modes(freq[keep], amp[keep], t60[keep])


def t60_from_q(freq: Array, q: float, edge: float = 0.0) -> Array:
    """材质阻尼：Q 值固定时频率越高衰减越快；edge 是夹持和铅条带来的额外损耗（每秒奈培）。"""
    return 6.9078 / (np.pi * freq / q + edge)


def glass_plate(
    width_cm: float,
    height_cm: float,
    thick_mm: float,
    rng: np.random.Generator,
    edge: float = 14.0,
    q: float = 950.0,
    strike: tuple[float, float] | None = None,
    tilt: float = -1.0,
    fmax: float = 15000.0,
) -> Modes:
    """矩形玻璃片。尺寸决定音高，敲击位置决定各模式的比例，所以换个位置就是一个自然的变体。

    edge 越大越像被手捏住或嵌在铅条里（每秒奈培，50 约等于 0.14 秒余音）。
    """
    spot = strike if strike else (rng.uniform(0.18, 0.44), rng.uniform(0.17, 0.45))
    m, n = np.meshgrid(np.arange(1, 13), np.arange(1, 13), indexing="ij")
    stiffness = 0.4534 * (thick_mm / 1000.0) * 5300.0
    freq = stiffness * ((m / (width_cm / 100.0)) ** 2 + (n / (height_cm / 100.0)) ** 2)
    amp = np.abs(np.sin(m * np.pi * spot[0]) * np.sin(n * np.pi * spot[1])) + 0.05
    freq, amp = freq.ravel(), amp.ravel()
    freq = freq * (1.0 + 0.018 * rng.standard_normal(freq.size))
    amp = amp * rng.uniform(0.6, 1.0, freq.size) * 10 ** (tilt * np.log2(freq / freq.min()) / 20)
    return _modes(freq, amp, t60_from_q(freq, q, edge), fmax)


def glass_ring(f0: float, rng: np.random.Generator, t60: float = 1.4, bright: float = 1.0, purity: float = 0.0) -> Modes:
    """杯形玻璃（酒杯、玻璃铃）：口沿模式几乎等强，几十根杂散的弱模式填在中间，合起来就是"叮"。

    purity 从 0（音效用，真实碰杯）到 1（音乐用，基音突出、和弦里不浑浊）。
    """
    ratio = np.array(GLASS_RIM)
    raw = np.array([0.7, 0.9, 0.8, 0.6, 0.42, 0.28])
    clean = np.array([1.0, 0.42, 0.34, 0.2, 0.12, 0.06])
    amp = (raw + (clean - raw) * purity) * np.array([1.0] + [bright] * 5) * rng.uniform(0.8, 1.0, 6)
    freq = f0 * ratio * (1.0 + 0.006 * rng.standard_normal(ratio.size) * (np.arange(ratio.size) > 0))
    modes = _modes(freq, amp, t60 * ratio ** (-0.35 - 0.4 * purity))
    stray = 90
    extra = np.exp(rng.uniform(np.log(f0 * 1.6), np.log(min(15500.0, f0 * 24.0)), stray))
    level = 0.25 * (1.0 - 0.88 * purity) * bright * rng.exponential(1.0, stray) * np.minimum(1.0, (extra / 3000.0) ** 0.5)
    return modes.joined(_modes(extra, level, t60 * rng.uniform(0.2, 0.7, stray) * (extra / f0) ** -0.35))


def glass_bar(f0: float, rng: np.random.Generator, t60: float = 0.9, bright: float = 1.0) -> Modes:
    """玻璃条（类似钢片琴）：起音更脆，适合琶音和利刃。"""
    ratio = np.array(FREE_BAR)
    amp = np.array([1.0, 0.7, 0.5, 0.3, 0.15]) * np.array([1.0] + [bright] * 4)
    freq = f0 * ratio * (1.0 + 0.003 * rng.standard_normal(ratio.size) * (np.arange(ratio.size) > 0))
    return _modes(freq, amp, t60 * ratio**-0.6)


def sanctum_bell(f0: float, rng: np.random.Generator, t60: float = 4.0, bright: float = 1.0) -> Modes:
    """圣殿里的钟：低八度嗡音、基音、八度和十二度。去掉了教堂钟的小三度泛音，配大小和弦都不打架。"""
    ratio = np.array([0.5, 1.0, 1.503, 2.0, 2.99, 4.17, 5.43, 6.79, 8.21])
    amp = np.array([0.26, 1.0, 0.13, 0.5, 0.24, 0.2, 0.11, 0.06, 0.03])
    amp = amp * np.where(ratio > 1.6, bright, 1.0)
    decay = np.array([1.25, 1.0, 0.6, 0.62, 0.4, 0.26, 0.18, 0.13, 0.1])
    return _modes(f0 * ratio, amp * rng.uniform(0.9, 1.0, ratio.size), t60 * decay)


def iron(f0: float, rng: np.random.Generator, t60: float = 0.8, size: int = 14, spread: float = 1.0) -> Modes:
    """黑铁：密而不谐的泛音，衰减比玻璃更均匀，所以听起来沉而钝。"""
    ratio = np.sort(np.concatenate([[1.0], 1.0 + np.cumsum(rng.uniform(0.35, 1.0, size - 1)) * spread]))
    amp = rng.uniform(0.35, 1.0, size) * ratio ** -0.55
    return _modes(f0 * ratio, amp, t60 * rng.uniform(0.6, 1.1, size) * ratio ** -0.42, 12000.0)


def stone(f0: float, rng: np.random.Generator, size: int = 12, q: float = 11.0) -> Modes:
    """石头：几乎没有余音，低频为主。"""
    ratio = np.sort(np.concatenate([[1.0], 1.0 + np.cumsum(rng.uniform(0.25, 0.8, size - 1))]))
    amp = rng.uniform(0.4, 1.0, size) * ratio ** -0.7
    freq = f0 * ratio
    return _modes(freq, amp, t60_from_q(freq, q, 12.0), 6500.0)


def drum_skin(f0: float, rng: np.random.Generator, t60: float = 0.5, off_centre: float = 0.35) -> Modes:
    """鼓皮。敲中心时基音为主，越靠边高次模式越多。"""
    ratio = np.array(MEMBRANE)
    amp = np.where(np.arange(ratio.size) == 0, 1.0, off_centre * rng.uniform(0.5, 1.0, ratio.size)) * ratio ** -0.4
    return _modes(f0 * ratio, amp, t60 * ratio ** -0.75, 5000.0)


def _hardness(freq: Array, contact_ms: float) -> Array:
    """接触时间越长（越软），高次模式越激发不起来。"""
    return 1.0 / (1.0 + (1.7 * freq * contact_ms / 1000.0) ** 2)


def ring(
    modes: Modes,
    seconds: float,
    rng: np.random.Generator,
    contact_ms: float = 0.5,
    beat_hz: float = 0.0,
    bend: Param | None = None,
    phase_spread: float = 0.6,
) -> Array:
    """敲一下并让它自己衰减。

    beat_hz 把每个模式分裂成一对靠得很近的频率，真实玻璃的壁厚不匀就会这样，声音会微微晃动。
    bend 是随时间变化的音高倍率（1 为不变）。
    """
    n = count(seconds)
    t = np.arange(n) / SR
    clock = t if bend is None else np.cumsum(param(bend, t)) / SR
    out = np.zeros(n)
    levels = modes.amp * _hardness(modes.freq, contact_ms)
    for freq, amp, t60 in zip(modes.freq, levels, modes.t60):
        if amp < 1e-5:
            continue
        length = min(n, count(t60 * 1.35) + 8)
        local = clock[:length]
        shape = np.exp(-6.9078 * t[:length] / t60)
        phase = rng.uniform(-phase_spread, phase_spread)
        if beat_hz > 0.0:
            split = beat_hz * rng.uniform(0.6, 1.4) * (freq / modes.freq[0]) ** 0.3
            share = rng.uniform(0.3, 0.48)
            wave = (1 - share) * np.sin(2 * np.pi * freq * local + phase)
            wave += share * np.sin(2 * np.pi * (freq + split) * local + phase * 0.5)
        else:
            wave = np.sin(2 * np.pi * freq * local + phase)
        out[:length] += amp * shape * wave
    rise = max(4, int(contact_ms * 0.5 * SR / 1000.0))
    out[:rise] *= 0.5 - 0.5 * np.cos(np.pi * np.arange(rise) / rise)
    return out


def drive(modes: Modes, force: Array) -> Array:
    """用任意力信号持续激励（刮擦、弓拉、碎石滚落），每个模式是一个两极点共振器。"""
    out = np.zeros(len(force))
    for freq, amp, t60 in zip(modes.freq, modes.amp, modes.t60):
        radius = np.exp(-6.9078 / (t60 * SR))
        theta = 2 * np.pi * freq / SR
        b = [0.0, (1 - radius) * 2.0 * np.sin(theta)]
        a = [1.0, -2 * radius * np.cos(theta), radius * radius]
        out += amp * signal.lfilter(b, a, force)
    return out


def contact_click(seconds: float, rng: np.random.Generator, contact_ms: float = 0.4) -> Array:
    """硬物相碰那一瞬间的短促噪声，给模态声加一个真实的"咬字"。"""
    n = count(seconds)
    t = np.arange(n) / SR * 1000.0
    burst = rng.standard_normal(n) * np.exp(-t / contact_ms) * np.minimum(t / (0.25 * contact_ms), 1.0)
    return burst * (1.0 + 0.3 * wander(n, 900.0, rng))
