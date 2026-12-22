"""合成的基础零件：时间轴、包络、噪声、滤波、饱和、立体声摆位。

约定：单声道是形状 (n,) 的 float64 数组，立体声是 (n, 2)；采样率固定为 SR。
所有随机数都来自 rng_for(...)，同样的键永远得到同样的声音。
"""

from __future__ import annotations

import hashlib
from typing import Callable, Sequence, Union

import numpy as np
from numpy.typing import NDArray
from scipy import signal
from scipy.interpolate import CubicSpline
from scipy.ndimage import minimum_filter1d, uniform_filter1d

SR = 44100
Array = NDArray[np.float64]
Points = Sequence[tuple[float, float]]
Param = Union[float, Points, Callable[[Array], Array]]

_NOTE_INDEX = {"C": 0, "D": 2, "E": 4, "F": 5, "G": 7, "A": 9, "B": 11}


def rng_for(*key: object) -> np.random.Generator:
    """按名字取随机源。用 sha256 而不是 hash()，换进程、换机器结果都一样。"""
    digest = hashlib.sha256("/".join(str(part) for part in key).encode()).digest()
    return np.random.default_rng(int.from_bytes(digest[:8], "little"))


def count(seconds: float) -> int:
    return max(1, int(round(seconds * SR)))


def times(seconds: float) -> Array:
    return np.arange(count(seconds)) / SR


def gain(db: float | Array) -> Array:
    return np.power(10.0, np.asarray(db, dtype=np.float64) / 20.0)


def to_db(value: float | Array, floor: float = -140.0) -> Array:
    return 20.0 * np.log10(np.maximum(np.abs(value), 10.0 ** (floor / 20.0)))


def midi_of(name: str) -> int:
    """音名转 MIDI 编号，支持 # 和 b，例如 Bb3、F#5。"""
    letter, rest = name[0].upper(), name[1:]
    shift = 0
    while rest and rest[0] in "#b":
        shift += 1 if rest[0] == "#" else -1
        rest = rest[1:]
    return 12 * (int(rest) + 1) + _NOTE_INDEX[letter] + shift


def pitch(note: str | int | float) -> float:
    """音名或 MIDI 编号转频率（A4 = 440 Hz）。"""
    number = midi_of(note) if isinstance(note, str) else float(note)
    return 440.0 * 2.0 ** ((number - 69.0) / 12.0)


# ---------------------------------------------------------------------------
# 包络与控制信号
# ---------------------------------------------------------------------------


def param(value: Param, t: Array, log: bool = False) -> Array:
    """把常数、折线点或函数统一成随时间变化的数组；log 用于频率这类按比例变化的量。"""
    if callable(value):
        return np.asarray(value(t), dtype=np.float64)
    if isinstance(value, (int, float, np.floating)):
        return np.full(t.shape, float(value))
    xs = np.array([p[0] for p in value], dtype=np.float64)
    ys = np.array([p[1] for p in value], dtype=np.float64)
    if log:
        return np.exp(np.interp(t, xs, np.log(ys)))
    return np.interp(t, xs, ys)


def curve(seconds: float, points: Points, shape: str = "smooth") -> Array:
    """折线包络。smooth 用余弦过渡；exp 按分贝线性过渡，更接近自然衰减。"""
    t = times(seconds)
    xs = np.array([p[0] for p in points], dtype=np.float64)
    ys = np.array([p[1] for p in points], dtype=np.float64)
    if shape == "exp":
        out = np.interp(t, xs, to_db(ys, -90.0))
        return np.where(out <= -89.9, 0.0, gain(out))
    if shape == "lin":
        return np.interp(t, xs, ys)
    index = np.clip(np.searchsorted(xs, t, side="right") - 1, 0, len(xs) - 2)
    span = np.maximum(xs[index + 1] - xs[index], 1e-9)
    frac = np.clip((t - xs[index]) / span, 0.0, 1.0)
    frac = 0.5 - 0.5 * np.cos(np.pi * frac)
    return ys[index] + (ys[index + 1] - ys[index]) * frac


def perc(seconds: float, attack: float, t60: float, hold: float = 0.0) -> Array:
    """打击包络：余弦起音，指数衰减，t60 是掉 60 dB 的时间。"""
    t = times(seconds)
    rise = np.where(t < attack, 0.5 - 0.5 * np.cos(np.pi * np.clip(t / max(attack, 1e-6), 0, 1)), 1.0)
    fall = np.exp(-6.9078 * np.maximum(t - attack - hold, 0.0) / t60)
    return rise * fall


def bump(seconds: float, peak_at: float, sharp_in: float = 2.0, sharp_out: float = 2.0) -> Array:
    """一个隆起：在 peak_at 处到顶，两侧陡度分别可调。挥击、呼吸、浪都用它。"""
    t = times(seconds)
    up = np.clip(t / max(peak_at, 1e-6), 0.0, 1.0)
    down = np.clip((seconds - t) / max(seconds - peak_at, 1e-6), 0.0, 1.0)
    return np.where(t < peak_at, np.sin(0.5 * np.pi * up) ** sharp_in, np.sin(0.5 * np.pi * down) ** sharp_out)


def wander(n: int, rate: float, rng: np.random.Generator, periodic: bool = False) -> Array:
    """缓慢游走的随机曲线，标准差约 1。用来做音高漂移和火焰抖动；periodic 用于循环素材。"""
    knots = max(4, int(np.ceil(n / SR * rate)) + (0 if periodic else 3))
    values = rng.standard_normal(knots)
    if periodic:
        xs = np.linspace(0.0, n, knots + 1)
        spline = CubicSpline(xs, np.append(values, values[0]), bc_type="periodic")
    else:
        xs = np.linspace(0.0, n, knots)
        spline = CubicSpline(xs, values)
    return np.clip(spline(np.arange(n)), -2.6, 2.6)


def fade(x: Array, fade_in: float = 0.0, fade_out: float = 0.0) -> Array:
    out = x.copy()
    n_in, n_out = min(len(x), int(fade_in * SR)), min(len(x), int(fade_out * SR))
    if n_in > 1:
        ramp = 0.5 - 0.5 * np.cos(np.pi * np.arange(n_in) / n_in)
        out[:n_in] *= ramp if x.ndim == 1 else ramp[:, None]
    if n_out > 1:
        ramp = 0.5 + 0.5 * np.cos(np.pi * np.arange(1, n_out + 1) / n_out)
        out[-n_out:] *= ramp if x.ndim == 1 else ramp[:, None]
    return out


# ---------------------------------------------------------------------------
# 噪声：直接在时频平面上"画"出随时间移动的频谱
# ---------------------------------------------------------------------------


class Band:
    """噪声里的一条频带。fc 中心频率，width 宽度（八度），db 电平，都可以随时间变化。

    两侧按每八度固定分贝数往下掉，和真实滤波器、真实气流一样；skirt 越大掉得越快，
    窄带会自动更陡，所以同一个类既能画宽厚的风声，也能画细哨音。
    """

    def __init__(self, fc: Param, width: Param = 1.0, db: Param = 0.0, skirt: float = 1.6):
        self.fc, self.width, self.db, self.skirt = fc, width, db, skirt

    def power(self, t: Array, f: Array) -> Array:
        centre = param(self.fc, t, log=True)[:, None]
        width = np.maximum(param(self.width, t), 0.03)[:, None]
        level = param(self.db, t)[:, None]
        octaves = np.log2(np.maximum(f, 8.0)[None, :] / centre)
        slope = 10.0 * self.skirt * (1.0 + 0.6 / width) * np.where(octaves > 0, 1.15, 1.0)
        half = 0.5 * width
        return np.power(10.0, (level - slope * (np.sqrt(octaves**2 + half**2) - half)) / 10.0)


class Tilt:
    """整体倾斜的底噪：ref 处为 db，每八度变化 slope 分贝，lo/hi 之外迅速收掉。"""

    def __init__(self, slope: float, db: Param = 0.0, ref: float = 1000.0, lo: Param = 30.0, hi: Param = 14000.0):
        self.slope, self.db, self.ref, self.lo, self.hi = slope, db, ref, lo, hi

    def power(self, t: Array, f: Array) -> Array:
        safe = np.maximum(f, 8.0)[None, :]
        level = param(self.db, t)[:, None] + self.slope * np.log2(safe / self.ref)
        low = param(self.lo, t, log=True)[:, None]
        high = param(self.hi, t, log=True)[:, None]
        return np.power(10.0, level / 10.0) / (1.0 + (low / safe) ** 6) / (1.0 + (safe / high) ** 6)


def paint(seconds: float, layers: Sequence[Band | Tilt], rng: np.random.Generator, win: int = 1024) -> Array:
    """按时频图生成噪声。0 dB 的平直频谱对应单位方差白噪声。瞬态用 win=256，长音用 1024 以上。"""
    n, hop = count(seconds), win // 4
    frames = n // hop + 5
    t = (np.arange(frames) - 2) * hop / SR
    f = np.fft.rfftfreq(win, 1.0 / SR)
    power = np.zeros((frames, f.size))
    for layer in layers:
        power += layer.power(np.maximum(t, 0.0), f)
    power[:, 0] = 0.0
    raw = rng.standard_normal((frames, f.size)) + 1j * rng.standard_normal((frames, f.size))
    grains = np.fft.irfft(raw * np.sqrt(0.5 * win * power), n=win, axis=1)
    window = np.hanning(win + 1)[:-1]
    grains *= window
    out = np.zeros(frames * hop + win)
    for index in range(frames):
        start = index * hop
        out[start : start + win] += grains[index]
    # 第 index 帧的中心对应时刻 (index - 2) * hop，所以输出从整整一个窗长之后开始取。
    return out[win : win + n] / np.sqrt(1.5)


# ---------------------------------------------------------------------------
# 滤波与均衡
# ---------------------------------------------------------------------------


def _sos(kind: str, freq: float | tuple[float, float], order: int) -> Array:
    limit = 0.49 * SR
    if isinstance(freq, tuple):
        edges = [min(max(freq[0], 5.0), limit), min(freq[1], limit)]
        return signal.butter(order, edges, kind, fs=SR, output="sos")
    return signal.butter(order, min(max(freq, 5.0), limit), kind, fs=SR, output="sos")


def lowpass(x: Array, freq: float, order: int = 2) -> Array:
    return signal.sosfilt(_sos("lowpass", freq, order), x, axis=0)


def highpass(x: Array, freq: float, order: int = 2) -> Array:
    return signal.sosfilt(_sos("highpass", freq, order), x, axis=0)


def bandpass(x: Array, low: float, high: float, order: int = 2) -> Array:
    return signal.sosfilt(_sos("bandpass", (low, high), order), x, axis=0)


def _biquad(x: Array, b: Sequence[float], a: Sequence[float]) -> Array:
    return signal.lfilter(np.array(b) / a[0], np.array(a) / a[0], x, axis=0)


def peak_eq(x: Array, freq: float, db: float, q: float = 1.0) -> Array:
    amp, w0 = 10 ** (db / 40), 2 * np.pi * freq / SR
    alpha, cos = np.sin(w0) / (2 * q), np.cos(w0)
    return _biquad(x, [1 + alpha * amp, -2 * cos, 1 - alpha * amp], [1 + alpha / amp, -2 * cos, 1 - alpha / amp])


def shelf(x: Array, freq: float, db: float, high: bool = True) -> Array:
    amp, w0 = 10 ** (db / 40), 2 * np.pi * freq / SR
    cos, sign = np.cos(w0), 1.0 if high else -1.0
    beta = 2 * np.sqrt(amp) * np.sin(w0) / 2 * np.sqrt(2.0)
    b = [
        amp * ((amp + 1) + sign * (amp - 1) * cos + beta),
        -2 * sign * amp * ((amp - 1) + sign * (amp + 1) * cos),
        amp * ((amp + 1) + sign * (amp - 1) * cos - beta),
    ]
    a = [
        (amp + 1) - sign * (amp - 1) * cos + beta,
        2 * sign * ((amp - 1) - sign * (amp + 1) * cos),
        (amp + 1) - sign * (amp - 1) * cos - beta,
    ]
    return _biquad(x, b, a)


def sweep_lowpass(x: Array, freq: Param, block: int = 64) -> Array:
    """截止频率会动的二阶低通。分小块更新系数并保留滤波器状态，没有拉链声。"""
    n = len(x)
    centres = param(freq, np.arange(0, n, block) / SR, log=True)
    state = np.zeros(2)
    out = np.empty(n)
    for index, cutoff in enumerate(centres):
        w0 = 2 * np.pi * min(cutoff, 0.45 * SR) / SR
        alpha, cos = np.sin(w0) / (2 * 0.75), np.cos(w0)
        b = np.array([(1 - cos) / 2, 1 - cos, (1 - cos) / 2]) / (1 + alpha)
        a = np.array([1 + alpha, -2 * cos, 1 - alpha]) / (1 + alpha)
        start = index * block
        out[start : start + block], state = signal.lfilter(b, a, x[start : start + block], zi=state)
    return out


# ---------------------------------------------------------------------------
# 非线性与动态
# ---------------------------------------------------------------------------


def saturate(x: Array, drive_db: float, bias: float = 0.0) -> Array:
    """四倍过采样的 tanh 软饱和。小信号增益为 1，大信号被压圆并长出泛音，小音箱也能听见低频。"""
    drive = 10 ** (drive_db / 20)
    up = signal.resample_poly(x, 4, 1, axis=0)
    shaped = (np.tanh(drive * up + bias) - np.tanh(bias)) / (drive * (1 - np.tanh(bias) ** 2))
    return signal.resample_poly(shaped, 1, 4, axis=0)[: len(x)]


def limit(x: Array, ceiling_db: float, lookahead: float = 0.0015, release: float = 0.05) -> Array:
    """前瞻限幅：先看到峰值再平滑收声，不产生削波毛刺。"""
    level = np.abs(signal.resample_poly(x, 4, 1, axis=0)).reshape(len(x), -1).max(axis=1)
    ceiling = 10 ** (ceiling_db / 20)
    if level.max() <= ceiling:
        return x
    wanted = np.minimum(1.0, ceiling / np.maximum(level, 1e-9))
    size = max(3, int(lookahead * SR)) | 1
    held = minimum_filter1d(wanted, 2 * size + 1)
    step = 1.0 - np.exp(-1.0 / (release * SR))
    smooth = np.empty(len(held))
    current = 1.0
    for index, target in enumerate(held.tolist()):
        current = target if target < current else current + (target - current) * step
        smooth[index] = current
    smooth = np.minimum(uniform_filter1d(smooth, size), 1.0)
    return x * (smooth if x.ndim == 1 else smooth[:, None])


def compress(x: Array, threshold_db: float, ratio: float, attack: float = 0.004, release: float = 0.12) -> Array:
    """温和的总线压缩，按较慢的均方电平工作，把层与层粘在一起。"""
    power = np.square(x) if x.ndim == 1 else np.square(x).mean(axis=1)
    fast = signal.lfilter([1 - np.exp(-1 / (attack * SR))], [1, -np.exp(-1 / (attack * SR))], power)
    slow = signal.lfilter([1 - np.exp(-1 / (release * SR))], [1, -np.exp(-1 / (release * SR))], power)
    level = 10 * np.log10(np.maximum(np.maximum(fast, slow), 1e-12))
    over = np.maximum(level - threshold_db, 0.0)
    reduction = gain(-over * (1 - 1 / ratio))
    return x * (reduction if x.ndim == 1 else reduction[:, None])


# ---------------------------------------------------------------------------
# 变速与立体声
# ---------------------------------------------------------------------------


def respeed(x: Array, rate: float) -> Array:
    """按比例改变速度和音高，像磁带。"""
    positions = np.arange(0, len(x) - 1, rate)
    if x.ndim == 1:
        return np.interp(positions, np.arange(len(x)), x)
    return np.stack([np.interp(positions, np.arange(len(x)), x[:, c]) for c in range(2)], axis=1)


def warp(x: Array, rate: Param) -> Array:
    """播放速度随时间变化，用来做冻结、倒吸、坠落的音高弯曲。"""
    t = np.arange(len(x) * 4) / SR
    positions = np.cumsum(param(rate, t))
    positions = positions[positions < len(x) - 1]
    return np.interp(positions, np.arange(len(x)), x)


def panned(x: Array, pan: float | Array) -> Array:
    """等功率声像，pan 取 -1（左）到 1（右）。"""
    if x.ndim == 2:
        angle = (np.clip(pan, -1, 1) + 1) * np.pi / 4
        return x * np.array([np.cos(angle), np.sin(angle)]) * np.sqrt(2)
    angle = (np.clip(pan, -1, 1) + 1) * np.pi / 4
    return np.stack([x * np.cos(angle), x * np.sin(angle)], axis=1)


def to_stereo(x: Array) -> Array:
    return x if x.ndim == 2 else np.stack([x, x], axis=1) * np.sqrt(0.5)


def to_mono(x: Array) -> Array:
    return x if x.ndim == 1 else x.sum(axis=1) * np.sqrt(0.5)


def widen(x: Array, amount: float) -> Array:
    """调整左右差信号，1 为不变。"""
    mid, side = (x[:, 0] + x[:, 1]) * 0.5, (x[:, 0] - x[:, 1]) * 0.5 * amount
    return np.stack([mid + side, mid - side], axis=1)


class Mix:
    """把零件按时间、电平、声像叠成一个声音；长度自动跟随内容。"""

    def __init__(self, stereo: bool = False):
        self.stereo = stereo
        self.parts: list[tuple[Array, int]] = []

    def add(self, x: Array, at: float = 0.0, db: float = 0.0, pan: float = 0.0) -> "Mix":
        level = 10 ** (db / 20)
        if self.stereo:
            shaped = panned(x, pan) if x.ndim == 1 or pan != 0.0 else x
        else:
            shaped = to_mono(x)
        self.parts.append((shaped * level, max(0, int(round(at * SR)))))
        return self

    def out(self, seconds: float | None = None) -> Array:
        length = max(start + len(x) for x, start in self.parts)
        if seconds is not None:
            length = max(length, count(seconds))
        buffer = np.zeros((length, 2) if self.stereo else length)
        for x, start in self.parts:
            buffer[start : start + len(x)] += x
        return buffer if seconds is None else buffer[: count(seconds)]


def peak_normal(x: Array, db: float = 0.0) -> Array:
    top = float(np.abs(x).max())
    return x if top < 1e-12 else x * (10 ** (db / 20) / top)


def trim_tail(x: Array, floor_db: float = -62.0, fade_out: float = 0.04) -> Array:
    """剪掉低于峰值 floor_db 的尾巴，再做一个短淡出。"""
    level = np.abs(x) if x.ndim == 1 else np.abs(x).max(axis=1)
    audible = np.nonzero(level > level.max() * 10 ** (floor_db / 20))[0]
    end = min(len(x), int(audible[-1]) + 1 + int(fade_out * SR)) if audible.size else len(x)
    return fade(x[:end], 0.0, fade_out)
