"""有音高的乐器：弓拉玻璃、玻璃钟、合唱、低弦、鼓。音乐和音效共用同一套，所以听起来是同一座圣殿。"""

from __future__ import annotations

from functools import lru_cache

import numpy as np
from scipy import signal

from .dsp import (
    SR,
    Array,
    Band,
    Param,
    bandpass,
    count,
    fade,
    highpass,
    lowpass,
    paint,
    param,
    peak_normal,
    perc,
    rng_for,
    saturate,
    sweep_lowpass,
    times,
    wander,
)
from .modal import GLASS_RIM, Modes, contact_click, drum_skin, glass_bar, glass_ring, iron, ring, sanctum_bell

TABLE = 4096


def _wavetable(levels: Array, rng: np.random.Generator) -> Array:
    """由各次谐波的振幅生成单周期波形，相位随机，避免蜂鸣感的尖峰。"""
    spectrum = np.zeros(TABLE // 2 + 1, dtype=complex)
    phases = rng.uniform(0, 2 * np.pi, levels.size)
    spectrum[1 : levels.size + 1] = levels * np.exp(1j * phases) * TABLE / 2
    table = np.fft.irfft(spectrum, TABLE)
    return np.append(table, table[0])


def _read(table: Array, phase: Array) -> Array:
    """按相位（周期数）线性插值读波表。"""
    position = (phase % 1.0) * TABLE
    index = position.astype(np.int64)
    frac = position - index
    return table[index] * (1 - frac) + table[index + 1] * frac


def _level(x: Array, rms: float = 0.16) -> Array:
    """按有声部分的有效值统一音量，让高低音、不同元音之间一样响，像调好平衡的乐队。"""
    power = np.square(x)
    loud = power[power > power.max() * 1e-3]
    return x * (rms / np.sqrt(loud.mean() + 1e-20)) if loud.size else x


def _envelope(n: int, seconds: float, attack: float, release: float) -> Array:
    t = np.arange(n) / SR
    rise = np.clip(t / attack, 0, 1)
    rise = np.sin(0.5 * np.pi * rise) ** 2
    fall = np.clip((t - seconds) / release, 0, 1)
    return rise * np.cos(0.5 * np.pi * fall) ** 2


# ---------------------------------------------------------------------------
# 弓拉玻璃（湿手指摩擦杯沿）
# ---------------------------------------------------------------------------


def bowed_glass(
    freq: float,
    seconds: float,
    rng: np.random.Generator,
    attack: float = 0.35,
    release: float = 0.7,
    pressure: float = 0.4,
    drift_cents: float = 4.0,
    bend: Param | None = None,
    friction: float = 0.05,
) -> Array:
    """粘滑摩擦让泛音严格成倍数，但每个泛音各自忽强忽弱，再加贴着音高的窄带摩擦声，所以不会像正弦波。"""
    n = count(seconds + release)
    t = np.arange(n) / SR
    cents = drift_cents * wander(n, 0.7, rng) + 1.6 * wander(n, 5.5, rng) - 9.0 * np.exp(-t / 0.12)
    glide = 1.0 if bend is None else param(bend, t, log=True)
    phase = np.cumsum(freq * 2 ** (cents / 1200) * glide) / SR
    levels = np.array([1.0, 0.1 + 0.22 * pressure, 0.07 + 0.16 * pressure, 0.025 + 0.1 * pressure, 0.012 + 0.06 * pressure, 0.03 * pressure])
    out = np.zeros(n)
    for order, level in enumerate(levels, start=1):
        if freq * order > 13000:
            break
        sway = 1 + (0.07 + 0.05 * order) * wander(n, 2.4 + 0.8 * order, rng)
        out += level * np.maximum(sway, 0.1) * np.sin(2 * np.pi * order * phase + rng.uniform(0, 6.28))
    rate = 3.4 + 0.5 * rng.standard_normal()
    out *= 1 + 0.09 * np.sin(2 * np.pi * rate * t + 0.6 * wander(n, 0.5, rng) + rng.uniform(0, 6.28))
    rub = lowpass(rng.standard_normal(n), 42.0) * np.sqrt(SR / 2 / 42.0) * 0.8
    out += friction * rub * (np.sin(2 * np.pi * phase) + 0.7 * np.sin(4 * np.pi * phase) + 0.5 * np.sin(6 * np.pi * phase))
    hiss = bandpass(rng.standard_normal(n), 2200.0, 7000.0) * 0.012 * (0.4 + pressure)
    return _level((out + hiss) * _envelope(n, seconds, attack, release))


# ---------------------------------------------------------------------------
# 合唱：脉冲波表 + 共振峰
# ---------------------------------------------------------------------------

# 每个声部、每个元音的共振峰：频率、相对电平（dB）、带宽。数值取自歌唱合成常用的公开共振峰表。
FORMANTS: dict[str, dict[str, tuple[tuple[float, float, float], ...]]] = {
    "S": {
        "a": ((800, 0, 80), (1150, -6, 90), (2900, -30, 120), (3900, -24, 130), (4950, -46, 140)),
        "o": ((450, 0, 70), (800, -11, 80), (2830, -24, 100), (3800, -26, 130), (4950, -50, 135)),
        "u": ((325, 0, 50), (700, -16, 60), (2700, -36, 170), (3800, -42, 180), (4950, -60, 200)),
    },
    "A": {
        "a": ((800, 0, 80), (1150, -4, 90), (2800, -22, 120), (3500, -34, 130), (4950, -56, 140)),
        "o": ((450, 0, 70), (800, -9, 80), (2830, -18, 100), (3500, -30, 130), (4950, -55, 135)),
        "u": ((325, 0, 50), (700, -12, 60), (2530, -31, 170), (3500, -42, 180), (4950, -64, 200)),
    },
    "T": {
        "a": ((650, 0, 80), (1080, -6, 90), (2650, -9, 120), (2900, -10, 130), (3250, -23, 140)),
        "o": ((400, 0, 40), (800, -10, 80), (2600, -14, 100), (2800, -14, 120), (3000, -27, 120)),
        "u": ((350, 0, 40), (600, -18, 60), (2700, -20, 100), (2900, -18, 120), (3300, -28, 120)),
    },
    "B": {
        "a": ((600, 0, 60), (1040, -7, 70), (2250, -11, 110), (2450, -11, 120), (2750, -22, 130)),
        "o": ((400, 0, 40), (750, -11, 80), (2400, -22, 100), (2600, -21, 120), (2900, -40, 120)),
        "u": ((350, 0, 40), (600, -19, 80), (2400, -32, 100), (2675, -28, 120), (2950, -36, 120)),
    },
}


def _tract(source: Array, part: str, vowel: str, size: float) -> Array:
    """并联共振峰滤波器，相邻共振峰反相以免中间出现深谷。"""
    out = np.zeros(len(source))
    for index, (centre, level, width) in enumerate(FORMANTS[part][vowel]):
        b, a = signal.iirpeak(min(centre * size, 0.45 * SR), centre / (width * 1.25), fs=SR)
        out += (-1) ** index * 10 ** (level / 20) * signal.lfilter(b, a, source)
    return out


def choir_note(
    freq: float,
    seconds: float,
    rng: np.random.Generator,
    part: str = "S",
    singers: int = 6,
    vowel: str = "a",
    open_to: str | None = None,
    attack: float = 0.28,
    release: float = 0.6,
    vibrato: float = 20.0,
    air: float = 0.05,
) -> Array:
    """一个声部齐唱一个音。每名歌手的音准、起音、颤音都不同；open_to 让元音在音符里慢慢打开。"""
    n = count(seconds + release)
    t = np.arange(n) / SR
    harmonics = max(3, int(7800.0 / freq))
    levels = np.arange(1, harmonics + 1, dtype=float) ** -0.45
    groups = [np.zeros(n), np.zeros(n)]
    for singer in range(singers):
        table = _wavetable(levels, rng)
        onset = float(np.clip(rng.normal(0.03, 0.03), 0, 0.09))
        depth = vibrato * rng.uniform(0.6, 1.3) * np.clip((t - 0.25 - onset) / 0.5, 0, 1)
        rate = rng.uniform(4.7, 5.9) + 0.25 * wander(n, 0.6, rng)
        cents = rng.normal(0, 5.0) + 4.0 * wander(n, 0.8, rng) + 2.2 * wander(n, 9.0, rng)
        cents = cents + depth * np.sin(2 * np.pi * np.cumsum(rate) / SR + rng.uniform(0, 6.28))
        cents = cents - rng.uniform(15, 45) * np.exp(-np.maximum(t - onset, 0) / 0.05)
        phase = np.cumsum(freq * 2 ** (cents / 1200)) / SR + rng.uniform()
        voice = _read(table, phase) * _envelope(n, seconds + rng.normal(0, 0.02), attack + onset, release)
        groups[singer % 2] += voice * (1 + 0.16 * wander(n, 2.2, rng))
    scale = 1.0 / np.sqrt(singers)
    whisper = rng.standard_normal(n) * _envelope(n, seconds, attack * 0.7, release) * air * np.sqrt(harmonics) * 0.7
    out = np.zeros(n)
    for source, size in zip(groups, (0.965, 1.04)):
        excite = source * scale + 0.5 * whisper
        closed = _tract(excite, part, vowel, size)
        if open_to is None:
            out += closed
        else:
            opened = _tract(excite, part, open_to, size)
            morph = np.clip(t / max(seconds, 0.1), 0, 1) ** 1.3
            out += closed * np.sqrt(1 - morph) + opened * np.sqrt(morph)
    return _level(out)


# ---------------------------------------------------------------------------
# 低弦
# ---------------------------------------------------------------------------


@lru_cache(maxsize=1)
def _cello_body() -> Array:
    """琴箱：几十个木头共振的脉冲响应。没有它，锯齿波只会像合成器。"""
    rng = rng_for("voices", "cello-body")
    fixed = np.array([98.0, 176.0, 203.0, 300.0, 415.0, 560.0, 720.0])
    freq = np.concatenate([fixed, np.exp(rng.uniform(np.log(800), np.log(5200), 46))])
    hill = np.exp(-0.5 * (np.log2(freq / 1500.0) / 1.05) ** 2)
    amp = np.concatenate([[0.8, 1.0, 0.9, 0.55, 0.6, 0.45, 0.4], 0.42 * hill[7:] * rng.uniform(0.4, 1.0, 46)])
    t = times(0.09)
    out = np.zeros(len(t))
    for f, a in zip(freq, amp):
        q = 16.0 if f < 800 else 26.0
        out += a * rng.choice([-1, 1]) * np.sin(2 * np.pi * f * t) * np.exp(-np.pi * f / q * t)
    out[0] += 1.6
    return fade(out, 0.0, 0.03) / np.sqrt(np.square(out).sum())


def _bow_section(freq: float, n: int, rng: np.random.Generator, players: int, detune: float, vibrato: float, settle: float) -> Array:
    t = np.arange(n) / SR
    harmonics = max(4, int(9000.0 / freq))
    order = np.arange(1, harmonics + 1, dtype=float)
    out = np.zeros(n)
    for _ in range(players):
        notch = 1 - 0.55 * np.cos(2 * np.pi * order * rng.uniform(0.09, 0.14))
        table = _wavetable(order**-1.05 * notch, rng)
        cents = rng.normal(0, detune) + 2.5 * wander(n, 1.1, rng) + 1.5 * wander(n, 11.0, rng)
        cents = cents + vibrato * np.sin(2 * np.pi * rng.uniform(4.6, 5.6) * t + rng.uniform(0, 6.28)) * np.clip(t / 0.5, 0, 1)
        cents = cents + settle * np.exp(-t / 0.03)
        out += _read(table, np.cumsum(freq * 2 ** (cents / 1200)) / SR + rng.uniform()) * (1 + 0.1 * wander(n, 3.0, rng))
    return out / np.sqrt(players)


def low_strings(
    freq: float, seconds: float, rng: np.random.Generator, attack: float = 0.5, release: float = 0.8, players: int = 6, bright: float = 1200.0
) -> Array:
    """持续的低弦铺底。"""
    n = count(seconds + release)
    section = _bow_section(freq, n, rng, players, 5.0, 7.0, 0.0)
    noise = paint(n / SR, [Band(1700.0, 2.0, 0.0, 1.1)], rng, 1024)[:n] * 0.012
    body = signal.fftconvolve(section + noise, _cello_body())[:n]
    return _level(lowpass(body, bright, 2) * _envelope(n, seconds, attack, release))


def spiccato(freq: float, rng: np.random.Generator, length: float = 0.2, accent: float = 1.0, players: int = 5) -> Array:
    """跳弓：起音有弓毛咬弦的沙声，亮度随衰减迅速变暗。accent 越大越亮越响。"""
    seconds = length + 0.16
    n = count(seconds)
    out = np.zeros(n)
    for _ in range(2):
        late = int(abs(rng.normal(0, 0.004)) * SR)
        part = _bow_section(freq, n - late, rng, max(2, players // 2), 6.0, 0.0, 14.0)
        out[late:] += part
    t = np.arange(n) / SR
    shape = np.minimum(t / 0.012, 1.0) * np.where(t < length * 0.45, 1.0, np.exp(-(t - length * 0.45) / (0.32 * length + 0.012)))
    chiff = paint(seconds, [Band(1500.0, 2.0, 0.0, 1.1), Band(3600.0, 1.2, -8.0, 1.2)], rng, 256) * perc(seconds, 0.004, 0.07)
    toned = sweep_lowpass(out * shape, [(0, 900 + 2600 * accent), (0.05, 700 + 1300 * accent), (0.22, 520.0)])
    body = signal.fftconvolve(toned + chiff * 0.1 * accent, _cello_body())[:n]
    return fade(_level(body, 0.2) * (0.55 + 0.45 * accent), 0.0, 0.03)


# ---------------------------------------------------------------------------
# 玻璃与钟
# ---------------------------------------------------------------------------


def clink(rng: np.random.Generator, freq: float = 2794.0, t60: float = 0.31, bounce: float = 0.0, soft: float = 0.0) -> Array:
    """两片小玻璃轻碰。所有"玻璃触感"都从这里来。

    参数由搜索得到：几百组随机参数里，与真实碰杯录音最接近的都落在基音 2.5 到 3 kHz、余音约 0.3 秒、
    基音弱于第二泛音、接触噪声比主音还强一点的地方。bounce 是约 55 毫秒后回弹那一下的力度，
    soft 让接触变软（指腹而不是指甲）。
    """
    ratio = np.array(GLASS_RIM)
    amp = np.array([0.5, 0.95, 0.9, 0.75, 0.55, 0.4]) * 10 ** (-1.6 * np.arange(6) / 20) * rng.uniform(0.8, 1.0, 6)
    main = freq * ratio * (1.0 + 0.01 * rng.standard_normal(6))
    keep = main < 16000.0
    modes = Modes(main[keep], amp[keep], (t60 * ratio**-0.4)[keep])
    extra = np.exp(rng.uniform(np.log(freq * 0.72), np.log(16000.0), 13))
    modes = modes.joined(Modes(extra, 0.08 * rng.exponential(1.0, 13), t60 * rng.uniform(0.15, 0.8, 13) * (extra / freq) ** -0.4))
    seconds = t60 * 1.3 + 0.08
    body = ring(modes, seconds, rng, contact_ms=0.155 + 0.25 * soft, beat_hz=6.0, phase_spread=1.5)
    click = highpass(contact_click(0.05, rng, 0.47 + 0.5 * soft), 1700.0)
    body[: len(click)] += click * 1.15 * (1.0 - 0.55 * soft)
    out = np.zeros(len(body) + count(0.08))
    out[: len(body)] += body
    if bounce > 0:
        at = count(rng.uniform(0.05, 0.066))
        out[at : at + len(body)] += bounce * body[: len(out) - at]
    return peak_normal(fade(out, 0.0, 0.04))


def glass_note(
    freq: float, seconds: float, rng: np.random.Generator, soft: float = 0.3, bright: float = 1.0, t60: float | None = None, purity: float = 0.0
) -> Array:
    """敲响一只有音高的玻璃杯。soft 是槌头软硬：0 像指甲，1 像毛毡；purity 见 modal.glass_ring。"""
    decay = t60 if t60 else 1.7 * (587.0 / freq) ** 0.35
    contact = 0.04 + 0.4 * soft
    cup = ring(glass_ring(freq, rng, decay, bright, purity), seconds, rng, contact_ms=contact, beat_hz=3.4 - 1.6 * purity, phase_spread=1.4)
    tick = highpass(contact_click(min(0.05, seconds), rng, 0.6 + 0.5 * soft), 2300.0 - 900.0 * soft)
    cup[: len(tick)] += tick * 0.32 * (1.0 - 0.75 * soft) * (1.0 - 0.6 * purity)
    if purity < 0.5:
        touch = clink(rng, 2793.8, min(0.3, decay * 0.6), 0.0, soft)
        room = min(len(touch), len(cup))
        cup[:room] += touch[:room] * float(np.abs(cup).max()) * (0.9 - 0.6 * soft) * (1.0 - 2.0 * purity)
    return fade(cup, 0.0, min(0.06, seconds * 0.3))


def bell(freq: float, seconds: float, rng: np.random.Generator, t60: float = 4.0, bright: float = 1.0, soft: float = 0.8) -> Array:
    """圣殿钟声，带缓慢的拍频。"""
    body = ring(sanctum_bell(freq, rng, t60, bright), seconds, rng, contact_ms=soft, beat_hz=0.8)
    strike = ring(iron(freq * 2.4, rng, 0.12, 8), 0.16, rng, contact_ms=0.25) * 0.05 * bright
    body[: len(strike)] += strike
    return fade(body, 0.0, min(0.2, seconds * 0.3))


def glass_wash(seconds: float, rng: np.random.Generator, attack: float = 0.004, t60: float = 2.2, low: float = 2400.0, dense: int = 170) -> Array:
    """代替镲片的玻璃泼洒：一百多个高频模式一起亮起再各自熄灭。"""
    freq = np.exp(rng.uniform(np.log(low), np.log(11500), dense))
    modes = Modes(freq, rng.rayleigh(0.5, dense) * (freq / 4000.0) ** -0.5, t60 * (freq / 3000.0) ** -0.75 * rng.uniform(0.5, 1.2, dense))
    body = ring(modes, seconds, rng, contact_ms=0.05, beat_hz=6.0, phase_spread=3.14)
    air = paint(seconds, [Band(6500.0, 1.8, 0.0, 1.2)], rng, 512) * perc(seconds, attack, t60 * 0.45)
    shape = np.minimum(times(seconds) / max(attack, 1e-4), 1.0) ** 1.5
    return peak_normal(body * shape) + 0.3 * peak_normal(air)


# ---------------------------------------------------------------------------
# 鼓
# ---------------------------------------------------------------------------


def frame_dum(rng: np.random.Generator, level: float = 1.0, f0: float = 84.0) -> Array:
    """框鼓中心一击：圆而低。"""
    seconds = 0.55
    t = times(seconds)
    bend = 1 + 0.2 * level * np.exp(-t / 0.028)
    skin = ring(drum_skin(f0, rng, 0.42, 0.22), seconds, rng, contact_ms=2.2, bend=lambda at: np.interp(at, t, bend))
    hand = paint(seconds, [Band(420.0, 1.8, 0.0, 1.2)], rng, 256) * perc(seconds, 0.001, 0.045)
    return fade(saturate(skin * 1.4, 5.0) + 0.16 * hand, 0.0, 0.05) * level


def frame_tek(rng: np.random.Generator, level: float = 1.0) -> Array:
    """框鼓边沿一击：短而脆，带木框声。"""
    seconds = 0.2
    skin = ring(drum_skin(rng.uniform(290, 320), rng, 0.11, 0.8), seconds, rng, contact_ms=0.5)
    slap = paint(seconds, [Band(1900.0, 1.6, 0.0, 1.2), Band(4300.0, 1.2, -7.0, 1.2)], rng, 256) * perc(seconds, 0.0006, 0.05)
    return fade(skin * 0.5 + slap * 0.3, 0.0, 0.03) * level


def war_drum(rng: np.random.Generator, level: float = 1.0, f0: float = 58.0) -> Array:
    """大鼓：两层鼓皮略微失谐，饱和出泛音，尾音长。"""
    seconds = 1.1
    t = times(seconds)
    bend = 1 + 0.32 * level * np.exp(-t / 0.035)
    glide = lambda at: np.interp(at, t, bend)  # noqa: E731
    top = ring(drum_skin(f0, rng, 0.85, 0.34), seconds, rng, contact_ms=2.6, bend=glide)
    low = ring(drum_skin(f0 * 1.46, rng, 0.5, 0.3), seconds, rng, contact_ms=2.0, bend=glide)
    stick = paint(seconds, [Band(900.0, 1.9, 0.0, 1.2), Band(2700.0, 1.4, -6.0, 1.2)], rng, 256) * perc(seconds, 0.0008, 0.055)
    shell = ring(iron(168.0, rng, 0.22, 7, 0.8), seconds, rng, contact_ms=1.0)
    body = saturate(top * 1.5 + low * 0.7, 9.0)
    return fade(body + 0.3 * stick + 0.12 * shell, 0.0, 0.12) * level


def glass_tick(rng: np.random.Generator, freq: float, level: float = 1.0) -> Array:
    """玻璃滴答：指甲弹薄玻璃，干净、极短。"""
    modes = glass_bar(freq, rng, 0.075, 1.1)
    body = ring(modes, 0.12, rng, contact_ms=0.16)
    return fade(highpass(body + contact_click(0.12, rng, 0.22) * 0.09, 700.0), 0.0, 0.02) * level


def iron_clang(rng: np.random.Generator, freq: float = 311.0, seconds: float = 2.4) -> Array:
    """黑铁重击：暗、长、不和谐但音量压得低。"""
    body = ring(iron(freq, rng, 1.9, 18, 0.72), seconds, rng, contact_ms=0.5, beat_hz=1.8)
    return fade(body + 0.1 * contact_click(seconds, rng, 1.2), 0.0, 0.4)
