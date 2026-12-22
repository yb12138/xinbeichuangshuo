"""圣殿的空间：用噪声与镜像声源合成脉冲响应，再做卷积混响。

没有用任何录音。早期反射来自一个 16 x 38 x 21 米的长方体大厅的镜像声源，
后期混响是分频带衰减的噪声：低频拖得久，高频被空气吃掉，再加极轻的彩窗共振。
"""

from __future__ import annotations

from functools import lru_cache

import numpy as np
from scipy import signal

from .dsp import SR, Array, bandpass, count, highpass, lowpass, pitch, rng_for, shelf, to_stereo

SPEED_OF_SOUND = 343.0


def _early_reflections(
    size: tuple[float, float, float], source: tuple[float, float, float], ear: tuple[float, float, float], seconds: float, order: int
) -> Array:
    """镜像声源法。每反弹一次损失约 2 dB，并且越来越闷。"""
    n = count(seconds)
    layers = [np.zeros(n) for _ in range(order + 1)]
    direct = float(np.linalg.norm(np.subtract(source, ear)))
    span = range(-2, 3)
    for ix in span:
        for iy in span:
            for iz in span:
                bounces = abs(ix) + abs(iy) + abs(iz)
                if bounces == 0 or bounces > order:
                    continue
                image = [
                    (2 * np.ceil(i / 2) * length + (-1) ** (i % 2) * s) if i % 2 == 0 else ((i + 1) * length - s)
                    for i, length, s in zip((ix, iy, iz), size, source)
                ]
                distance = float(np.linalg.norm(np.subtract(image, ear)))
                at = (distance - direct) / SPEED_OF_SOUND * SR
                index = int(at)
                if index + 1 >= n:
                    continue
                level = direct / distance * 0.8**bounces
                layers[bounces][index] += level * (1 - (at - index))
                layers[bounces][index + 1] += level * (at - index)
    out = np.zeros(n)
    for bounces, layer in enumerate(layers):
        if bounces:
            out += lowpass(layer, 9000.0 / bounces**0.7, 1)
    return out


def _diffuse_tail(seconds: float, rt_low: float, rt_mid: float, rt_high: float, build: float, seed: str) -> Array:
    """分频带指数衰减的噪声，rt_* 分别是 200 Hz、1 kHz、8 kHz 处的混响时间。"""
    rng = rng_for("space", seed)
    n = count(seconds)
    t = np.arange(n) / SR
    edges = np.array([60, 125, 250, 500, 1000, 2000, 4000, 8000, 15000], dtype=float)
    centres = np.sqrt(edges[:-1] * edges[1:])
    rts = np.exp(np.interp(np.log(centres), np.log([200.0, 1000.0, 8000.0]), np.log([rt_low, rt_mid, rt_high])))
    out = np.zeros((n, 2))
    for low, high, rt in zip(edges[:-1], edges[1:], rts):
        noise = bandpass(rng.standard_normal((n, 2)), low, high)
        out += noise * np.exp(-6.9078 * t / rt)[:, None] * (1000.0 / np.sqrt(low * high)) ** 0.12
    return out * (1.0 - np.exp(-t / build))[:, None]


@lru_cache(maxsize=4)
def cathedral(seconds: float = 4.4) -> Array:
    """主空间：高大石殿，中频混响约 3.2 秒。能量归一，湿声电平可以直接按 dB 理解。"""
    size = (16.0, 38.0, 21.0)
    source = (6.6, 25.0, 2.0)
    early = np.stack(
        [_early_reflections(size, source, ear, 0.32, 4) for ear in ((7.1, 9.0, 1.7), (8.9, 9.6, 1.7))], axis=1
    )
    tail = _diffuse_tail(seconds, 3.9, 3.2, 1.25, 0.03, "cathedral")
    n = len(tail)
    out = np.zeros((n, 2))
    out[: len(early)] += early * 1.1
    lag = count(0.028)
    out[lag:] += tail[: n - lag] * 0.055
    out += _window_sympathy(n) * 0.0016
    out = shelf(highpass(out, 140.0), 4200.0, -7.0)
    end = count(0.5)
    out[-end:] *= (0.5 + 0.5 * np.cos(np.pi * np.arange(end) / end))[:, None]
    return out / np.sqrt(np.square(out).sum(axis=0).mean())


@lru_cache(maxsize=4)
def chamber(seconds: float = 0.9) -> Array:
    """音效自带的贴身空间：很短，只让声音不至于悬空，长混响交给播放时的公共发送。"""
    size = (7.0, 9.0, 6.0)
    source = (3.1, 5.2, 1.5)
    early = np.stack(
        [_early_reflections(size, source, ear, 0.09, 3) for ear in ((3.3, 2.0, 1.6), (4.1, 2.2, 1.6))], axis=1
    )
    tail = _diffuse_tail(seconds, 0.8, 0.7, 0.42, 0.008, "chamber")
    out = np.zeros((len(tail), 2))
    out[: len(early)] += early
    lag = count(0.009)
    out[lag:] += tail[: len(tail) - lag] * 0.05
    out = shelf(highpass(out, 260.0), 4200.0, -5.0)
    end = count(0.2)
    out[-end:] *= (0.5 + 0.5 * np.cos(np.pi * np.arange(end) / end))[:, None]
    return out / np.sqrt(np.square(out).sum(axis=0).mean())


def _window_sympathy(n: int) -> Array:
    """整面彩窗被声音带着轻轻共振：调在 D 小调五声音阶上的几根高频细线。"""
    rng = rng_for("space", "windows")
    t = np.arange(n) / SR
    out = np.zeros((n, 2))
    for note in ("D6", "A6", "D7", "F7", "A7"):
        for side in range(2):
            freq = pitch(note) * (1 + 0.003 * rng.standard_normal())
            rise = 1 - np.exp(-t / 0.06)
            out[:, side] += rise * np.exp(-6.9078 * t / rng.uniform(1.4, 2.4)) * np.sin(
                2 * np.pi * freq * t + rng.uniform(0, 6.28)
            )
    return out


def reverb(x: Array, ir: Array, wet_db: float, dry_db: float = 0.0, predelay: float = 0.0) -> Array:
    """线性卷积混响，输出立体声，长度包含混响尾巴。"""
    dry = to_stereo(x)
    lag = count(predelay) if predelay > 0 else 0
    wet = np.stack([signal.fftconvolve(dry[:, c], ir[:, c]) for c in range(2)], axis=1)
    out = np.zeros((lag + len(wet), 2))
    out[lag:] += wet * 10 ** (wet_db / 20)
    out[: len(dry)] += dry * 10 ** (dry_db / 20)
    return out


def reverb_mono(x: Array, ir: Array, wet_db: float, dry_db: float = 0.0) -> Array:
    """单声道版本：左右脉冲响应错开相加，避免梳状染色。"""
    kernel = (ir[:, 0] + ir[:, 1]) * np.sqrt(0.5)
    wet = signal.fftconvolve(x, kernel)
    out = wet * 10 ** (wet_db / 20)
    out[: len(x)] += x * 10 ** (dry_db / 20)
    return out


def reverb_loop(x: Array, ir: Array, wet_db: float, dry_db: float = 0.0) -> Array:
    """循环卷积：结尾的混响自然流回开头，循环点没有任何断层。x 的长度就是循环长度。"""
    n = len(x)
    dry = to_stereo(x)
    folded = np.zeros((n, 2))
    for start in range(0, len(ir), n):
        piece = ir[start : start + n]
        folded[: len(piece)] += piece
    wet = np.stack(
        [np.fft.irfft(np.fft.rfft(dry[:, c]) * np.fft.rfft(folded[:, c]), n=n) for c in range(2)], axis=1
    )
    return wet * 10 ** (wet_db / 20) + dry * 10 ** (dry_db / 20)
