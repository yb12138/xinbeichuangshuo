"""看声音：时频图拼版和关键数字，用来核对"听起来应该是什么"。"""

from __future__ import annotations

from pathlib import Path
from typing import Sequence

import numpy as np
from PIL import Image, ImageDraw, ImageFont
from scipy import signal

from .dsp import SR, Array, to_mono
from .loudness import momentary_max, perceived, true_peak_db

_STOPS = np.array(
    [[0, 0, 4], [31, 12, 72], [85, 15, 109], [136, 34, 106], [186, 54, 85], [227, 89, 51], [249, 140, 10], [249, 201, 50], [252, 255, 164]],
    dtype=float,
)


def measure(x: Array) -> dict[str, float]:
    """一组描述听感的数字：响度、真峰值、频谱重心、起音、有效时长、低频与高频占比。"""
    mono = to_mono(x)
    level = np.sqrt(np.maximum(signal.lfilter([1 / 88] * 88, [1.0], mono**2), 0))
    top = int(level.argmax())
    peak = float(level[top])
    before = level[: top + 1]
    low, high = np.nonzero(before > 0.1 * peak)[0][0], np.nonzero(before > 0.9 * peak)[0][0]
    audible = np.nonzero(level > peak * 0.01)[0]
    spectrum = np.abs(np.fft.rfft(mono)) ** 2
    freq = np.fft.rfftfreq(len(mono), 1 / SR)
    total = spectrum.sum() + 1e-20
    return {
        "seconds": len(x) / SR,
        "lufs": momentary_max(x),
        "short": perceived(x),
        "peak": true_peak_db(x),
        "centroid": float((spectrum * freq).sum() / total),
        "attack_ms": 1000.0 * (high - low) / SR,
        "peak_at_ms": 1000.0 * top / SR,
        "audible": (audible[-1] - audible[0]) / SR,
        "low": float(spectrum[freq < 160].sum() / total),
        "body": float(spectrum[(freq >= 160) & (freq < 800)].sum() / total),
        "mid": float(spectrum[(freq >= 800) & (freq < 6000)].sum() / total),
        "high": float(spectrum[freq > 6000].sum() / total),
    }


def _colour(level: Array) -> Array:
    position = np.clip(level, 0, 1) * (len(_STOPS) - 1)
    index = np.minimum(position.astype(int), len(_STOPS) - 2)
    frac = (position - index)[..., None]
    return (_STOPS[index] * (1 - frac) + _STOPS[index + 1] * frac).astype(np.uint8)


def picture(x: Array, title: str, seconds: float | None = None, size: tuple[int, int] = (420, 260), span_db: float = 78.0) -> Image.Image:
    """一张小图：上面是波形，下面是对数频率的时频图（50 Hz 到 18 kHz）。"""
    mono = to_mono(x)
    span = seconds if seconds else len(mono) / SR
    padded = np.zeros(max(int(span * SR), 64))
    padded[: min(len(mono), len(padded))] = mono[: len(padded)]
    width, height = size
    wave_h, text_h = 44, 30
    spec_h = height - wave_h - text_h
    nper = 1024 if span < 4 else 2048
    freq, _, grid = signal.stft(padded, SR, nperseg=nper, noverlap=nper - max(16, len(padded) // width // 2 or 16), padded=False, boundary="zeros")
    power = 20 * np.log10(np.abs(grid) + 1e-7)
    rows = np.geomspace(18000, 50, spec_h)
    picked = np.stack([np.interp(rows, freq, power[:, i]) for i in np.linspace(0, power.shape[1] - 1, width).astype(int)], axis=1)
    top = picked.max()
    image = Image.new("RGB", size, (12, 12, 20))
    image.paste(Image.fromarray(_colour((picked - top + span_db) / span_db)), (0, text_h + wave_h))
    draw = ImageDraw.Draw(image)
    peak = np.abs(padded).max() + 1e-9
    edges = np.linspace(0, len(padded), width + 1).astype(int)
    for column in range(width):
        part = padded[edges[column] : max(edges[column + 1], edges[column] + 1)] / peak
        middle = text_h + wave_h // 2
        draw.line([(column, middle - part.max() * 20), (column, middle - part.min() * 20)], fill=(140, 190, 255))
    font = ImageFont.load_default()
    data = measure(x)
    draw.text((4, 2), title, fill=(255, 255, 255), font=font)
    draw.text(
        (4, 15),
        f"{data['seconds']:.2f}s {data['short']:.1f}/{data['lufs']:.1f}LU pk{data['peak']:.1f} c{data['centroid']:.0f}Hz a{data['attack_ms']:.0f}ms {data['low']*100:.0f}/{data['body']*100:.0f}/{data['mid']*100:.0f}/{data['high']*100:.0f}",
        fill=(170, 200, 180),
        font=font,
    )
    for mark in (100, 1000, 10000):
        y = text_h + wave_h + int(np.interp(np.log(mark), np.log(rows[::-1]), np.arange(spec_h)[::-1]))
        draw.line([(0, y), (6, y)], fill=(255, 255, 255))
    step = 0.1 if span <= 1.2 else 0.5 if span <= 6 else 5.0
    for mark in np.arange(0, span, step):
        px = int(mark / span * width)
        draw.line([(px, height - 5), (px, height)], fill=(200, 200, 200))
    return image


def sheet(items: Sequence[tuple[str, Array]], path: str | Path, columns: int = 4, seconds: float | None = None, size: tuple[int, int] = (420, 260)) -> None:
    rows = (len(items) + columns - 1) // columns
    canvas = Image.new("RGB", (columns * (size[0] + 6), rows * (size[1] + 6)), (40, 40, 48))
    for index, (name, x) in enumerate(items):
        cell = picture(x, name, seconds, size)
        canvas.paste(cell, ((index % columns) * (size[0] + 6), (index // columns) * (size[1] + 6)))
    canvas.save(path)
