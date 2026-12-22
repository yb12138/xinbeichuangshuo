"""拟音零件：气流、玻璃碎裂、石屑、火、水、铁链、烛火。

每个函数返回单声道数组，峰值没有归一，由调用方用 dB 摆放。
"""

from __future__ import annotations

import numpy as np

from .dsp import (
    SR,
    Array,
    Band,
    Mix,
    Param,
    Tilt,
    bandpass,
    bump,
    count,
    curve,
    fade,
    gain,
    highpass,
    lowpass,
    paint,
    param,
    peak_normal,
    perc,
    saturate,
    times,
    wander,
)
from .modal import Modes, contact_click, drive, glass_plate, iron, ring, stone, t60_from_q

# ---------------------------------------------------------------------------
# 气流
# ---------------------------------------------------------------------------


def whoosh(
    seconds: float,
    peak_at: float,
    low: float,
    high: float,
    rng: np.random.Generator,
    width: float = 1.2,
    power: float = 2.6,
    edge_db: float = -99.0,
    flutter: float = 0.22,
    sharp: tuple[float, float] = (1.6, 1.4),
) -> Array:
    """物体掠过空气。速度先升后降，频率与响度都跟着速度走，所以听得出"挥过去"。

    edge_db 加一条很窄的哨音，像刀刃切开空气。
    """
    speed = bump(seconds, peak_at, *sharp)
    t = times(seconds)

    def follow(scale: float) -> Param:
        return lambda at: np.interp(at, t, scale * (low + (high - low) * speed))

    def level(offset: float) -> Param:
        return lambda at: np.interp(at, t, offset + 20.0 * power * np.log10(speed * 0.985 + 0.015))

    layers: list[Band | Tilt] = [
        Band(follow(1.0), width, level(0.0), 1.3),
        Band(follow(2.3), width * 0.8, level(-9.0), 1.2),
        Band(follow(0.42), width * 0.9, level(-7.0), 1.4),
    ]
    if edge_db > -90.0:
        layers += [Band(follow(1.55), 0.1, level(edge_db), 1.8), Band(follow(2.62), 0.08, level(edge_db - 5.0), 1.8)]
    body = paint(seconds, layers, rng, 512)
    return body * np.maximum(1.0 + flutter * wander(len(body), 34.0, rng), 0.05)


def breath(seconds: float, points: Param, rng: np.random.Generator, centre: Param = 900.0, width: float = 2.0) -> Array:
    """气息：宽而软的噪声，带一点湍流。points 给电平曲线（dB）。"""
    body = paint(seconds, [Band(centre, width, points, 1.1), Tilt(-5.0, -14.0, 400.0, 90.0, 6000.0)], rng, 1024)
    t = times(seconds)
    follow = gain(param(points, t))
    return body * np.maximum(1 + 0.3 * wander(len(body), 18.0, rng), 0.05) * np.minimum(follow * 1.2, 1.0)


def puff(seconds: float, rng: np.random.Generator, strength: float = 1.0) -> Array:
    """一口气吹灭蜡烛：低频扑一下，中频气声很快散掉。"""
    air = paint(
        seconds,
        [
            Band([(0, 700), (0.02, 1500), (0.09, 900), (seconds, 420)], 1.7, 0.0, 1.1),
            Band([(0, 2600), (0.05, 3200), (seconds, 1800)], 1.3, -13.0, 1.1),
        ],
        rng,
        512,
    ) * perc(seconds, 0.012, 0.3 + 0.1 * strength)
    pop = paint(seconds, [Band(130.0, 1.5, 0.0, 1.5)], rng, 1024) * perc(seconds, 0.006, 0.12)
    return air * (1 + 0.25 * wander(len(air), 28.0, rng)) + 0.9 * strength * pop


# ---------------------------------------------------------------------------
# 玻璃
# ---------------------------------------------------------------------------


def shards(
    seconds: float,
    amount: int,
    rng: np.random.Generator,
    spread: float = 0.045,
    linger: float = 0.26,
    low: float = 3000.0,
    high: float = 13500.0,
    ring_time: tuple[float, float] = (0.018, 0.22),
    start: float = 0.0,
    fall: float = 2.2,
) -> Array:
    """碎片雨。每片有自己的大小（音高）、力度和落地后的几次弹跳，弹跳间隔越来越短。

    六成碎片在开头 spread 秒内炸开，其余在 linger 尺度上慢慢落完。对照的真实录音里，
    碎裂的能量重心在 5 到 8 kHz，头 40 毫秒就掉 10 dB，尾巴却能拖到 0.8 秒。
    """
    out = np.zeros(count(seconds))
    total = len(out)
    for index_of in range(amount):
        early = index_of < 0.6 * amount
        at = start + (rng.exponential(spread) if early else rng.exponential(linger))
        f0 = float(np.exp(rng.uniform(np.log(low), np.log(high))))
        freq = f0 * np.array([1.0, rng.uniform(1.15, 1.4), rng.uniform(1.5, 1.85), rng.uniform(2.0, 2.5), rng.uniform(2.8, 3.6)])
        length = float(np.exp(rng.uniform(np.log(ring_time[0]), np.log(ring_time[1]))))
        keep = freq < 16500.0
        modes = Modes(freq[keep], (np.array([1.0, 0.9, 0.8, 0.6, 0.4]) * rng.uniform(0.4, 1.0, 5))[keep], (length * np.array([1.0, 0.95, 0.85, 0.7, 0.55]))[keep])
        level = 10 ** ((rng.normal(-3.0 if early else -10.0, 5.0) - fall * (at - start) / 0.1) / 20)
        gap = rng.uniform(0.04, 0.13)
        for _ in range(1 + int(rng.integers(0, 3))):
            index = int(at * SR)
            if index >= total - 32:
                break
            hit = ring(modes, min(length * 1.1 + 0.004, (total - index) / SR), rng, contact_ms=0.02, phase_spread=1.5)
            out[index : index + len(hit)] += level * hit[: total - index]
            at += gap
            gap *= rng.uniform(0.5, 0.75)
            level *= rng.uniform(0.35, 0.6)
    return out


def crack_run(
    seconds: float,
    rng: np.random.Generator,
    start_rate: float = 30.0,
    end_rate: float = 260.0,
    low: float = 2200.0,
    high: float = 9500.0,
) -> Array:
    """裂纹在玻璃里跑：一串越来越密的细小脆响，用来铺垫破碎。"""
    out = np.zeros(count(seconds) + count(0.06))
    at = 0.0
    while at < seconds:
        progress = at / seconds
        f0 = float(np.exp(rng.uniform(np.log(low), np.log(high))))
        freq = f0 * np.array([1.0, rng.uniform(1.25, 1.6), rng.uniform(1.8, 2.4)])
        freq = freq[freq < 15000.0]
        length = rng.uniform(0.008, 0.045)
        hit = ring(Modes(freq, np.array([1.0, 0.75, 0.5])[: freq.size], np.full(freq.size, length)), 0.05, rng, contact_ms=0.03, phase_spread=1.5)
        index = int(at * SR)
        room = min(len(hit), len(out) - index)
        out[index : index + room] += hit[:room] * rng.uniform(0.25, 1.0) * (0.45 + 0.55 * progress)
        at += rng.exponential(1.0 / (start_rate * (end_rate / start_rate) ** progress))
    return out


def fracture(seconds: float, rng: np.random.Generator, decay: float = 0.07) -> Array:
    """断裂瞬间的致密碎响：很多极短脆响糊在一起，比白噪声更像玻璃。"""
    n = count(seconds)
    rate = 9000.0 * np.exp(-times(seconds) / (decay * 0.4))
    impulses = np.where(rng.random(n) < rate / SR, rng.standard_normal(n), 0.0)
    body = paint(seconds, [Band([(0, 7600), (seconds, 6200)], 2.2, -4.0, 1.0), Band(2300.0, 1.6, -9.0, 1.2)], rng, 256)
    grit = np.zeros(n)
    for centre, share in ((1900.0, 0.35), (3300.0, 0.6), (5600.0, 1.0), (8600.0, 1.1), (12200.0, 0.8)):
        freq = centre * np.array([1.0, 1.23])
        grit += share * drive(Modes(freq, np.ones(2), np.full(2, 0.014)), impulses * 26.0)
    return peak_normal(grit) + 0.8 * peak_normal(body * perc(seconds, 0.0006, decay))


def shatter(
    rng: np.random.Generator,
    seconds: float = 1.3,
    pane: tuple[float, float, float] = (34.0, 26.0, 5.0),
    amount: int = 230,
    weight_db: float = 0.0,
    spread: float = 0.04,
    linger: float = 0.26,
    low: float = 3000.0,
) -> Array:
    """整片玻璃碎掉：板体闷响、断裂、碎片雨三段叠加。pane 是宽高（厘米）和厚度（毫米）。"""
    mix = Mix()
    body = ring(glass_plate(*pane, rng, edge=58.0, tilt=-1.0), min(0.4, seconds), rng, contact_ms=0.08, beat_hz=4.0, phase_spread=1.4)
    mix.add(peak_normal(body), 0.0, -6.0 + weight_db)
    mix.add(peak_normal(fracture(0.2, rng, 0.06)), 0.001, -1.5)
    mix.add(peak_normal(shards(seconds, amount, rng, spread, linger, low)), 0.002, 0.0)
    return mix.out(seconds)


def glass_dust(seconds: float, amount: int, rng: np.random.Generator, notes: list[float] | None = None) -> Array:
    """细小的玻璃闪光。给了 notes 就落在音阶上，听起来是"亮"，不是"碎"。"""
    out = np.zeros(count(seconds))
    for _ in range(amount):
        at = rng.uniform(0.0, seconds * 0.86)
        f0 = float(rng.choice(notes)) if notes else float(np.exp(rng.uniform(np.log(2600), np.log(7200))))
        freq = f0 * np.array([1.0, 2.32, 4.25])
        freq = freq[freq < 14000.0]
        modes = Modes(freq, np.array([1.0, 0.3, 0.12])[: freq.size], rng.uniform(0.09, 0.32) * np.array([1.0, 0.5, 0.3])[: freq.size])
        hit = ring(modes, 0.34, rng, contact_ms=0.2)
        index = int(at * SR)
        room = min(len(hit), len(out) - index)
        out[index : index + room] += hit[:room] * rng.uniform(0.2, 1.0)
    return out


# ---------------------------------------------------------------------------
# 石、铁
# ---------------------------------------------------------------------------


def rubble(seconds: float, amount: int, rng: np.random.Generator, spread: float = 0.16, low: float = 260.0, high: float = 1500.0) -> Array:
    """石块散落。每块只有闷短的一声，越晚越轻。"""
    out = np.zeros(count(seconds))
    for _ in range(amount):
        at = rng.exponential(spread)
        index = int(at * SR)
        if index >= len(out) - 64:
            continue
        f0 = float(np.exp(rng.uniform(np.log(low), np.log(high))))
        hit = ring(stone(f0, rng, 6, rng.uniform(6, 13)), 0.09, rng, contact_ms=rng.uniform(0.25, 0.8))
        grit = contact_click(0.03, rng, rng.uniform(0.8, 2.5)) * 0.22
        hit[: len(grit)] += grit
        room = min(len(hit), len(out) - index)
        out[index : index + room] += hit[:room] * 10 ** (rng.normal(-7, 4) / 20) * np.exp(-at / (spread * 2.2)) * (500 / f0) ** 0.3
    return highpass(lowpass(out, 5200.0), 90.0)


def scrape(seconds: float, rng: np.random.Generator, points: Param, low: float = 500.0, high: float = 2600.0, grain: float = 420.0) -> Array:
    """重物在石面上拖行：颗粒状的摩擦噪声激励石头模态。"""
    n = count(seconds)
    grains = np.where(rng.random(n) < grain / SR, rng.standard_normal(n) * 30.0, 0.0) + 0.35 * rng.standard_normal(n)
    modes = stone(rng.uniform(150, 220), rng, 10, 7.0)
    body = drive(modes, grains) * 1.6 + 0.35 * bandpass(grains, low, high)
    return body * gain(param(points, times(seconds))) * np.maximum(1 + 0.35 * wander(n, 22.0, rng), 0.05)


def chain(seconds: float, moments: list[tuple[float, float]], rng: np.random.Generator, size: float = 1.0) -> Array:
    """铁链。moments 是每节链环碰撞的时刻与力度；每一节的铁环都略有不同。"""
    out = np.zeros(count(seconds))
    links = [iron(rng.uniform(820, 1500) / size, rng, 0.16 * size, 11, 0.9) for _ in range(5)]
    for index, (at, level) in enumerate(moments):
        link = links[index % len(links)].tuned(rng.uniform(0.95, 1.06))
        hit = ring(link, 0.24 * size, rng, contact_ms=rng.uniform(0.12, 0.3), beat_hz=5.0)
        click = contact_click(0.02, rng, 0.35) * 0.25
        hit[: len(click)] += click
        start = int(at * SR)
        room = min(len(hit), len(out) - start)
        if room > 0:
            out[start : start + room] += hit[:room] * level
    return out


# ---------------------------------------------------------------------------
# 火、水、雷
# ---------------------------------------------------------------------------


def flame(seconds: float, points: Param, rng: np.random.Generator, size: float = 1.0) -> Array:
    """火焰的呼啸：低频翻滚，中频撕扯，电平被 6 到 30 Hz 的湍流不停拨动，抖得比风明显得多。"""
    n = count(seconds)
    roar = paint(
        seconds,
        [
            Band(140.0 / size, 1.9, 0.0, 1.4),
            Band([(0, 380.0), (seconds * 0.35, 620.0), (seconds, 300.0)], 1.7, -4.0, 1.3),
            Band(1900.0, 1.6, -19.0, 1.2),
        ],
        rng,
        1024,
    )
    churn = np.abs(0.75 + 0.55 * wander(n, 9.0, rng) + 0.5 * wander(n, 24.0, rng))
    return roar * np.clip(churn, 0.04, 2.6) * gain(param(points, times(seconds)))


def pops(seconds: float, rate: float, rng: np.random.Generator, points: Param = 0.0) -> Array:
    """干燥的爆裂声：一两毫秒的脆响，力度差别极大。火的辨识度主要靠它。"""
    out = np.zeros(count(seconds) + count(0.03))
    level = gain(param(points, times(seconds)))
    at = rng.exponential(1.0 / rate)
    while at < seconds:
        length = rng.uniform(0.004, 0.018)
        width = rng.uniform(0.0004, 0.0022)
        t = times(length)
        burst = rng.standard_normal(len(t)) * np.exp(-t / width)
        burst = np.convolve(burst, np.ones(int(rng.integers(2, 9))), mode="same")
        index = int(at * SR)
        room = min(len(burst), len(out) - index)
        size = min(rng.pareto(1.5) * 0.3 + 0.08, 2.4)
        out[index : index + room] += burst[:room] * size * level[min(index, len(level) - 1)]
        at += rng.exponential(1.0 / rate) * rng.choice([0.3, 1.0, 1.6])
    return highpass(out[: count(seconds)], 420.0)


def embers(seconds: float, rate: float, rng: np.random.Generator, points: Param = 0.0) -> Array:
    """火里玻璃受热的脆响：稀疏、短、带一点音高，作为爆裂声里的点缀。"""
    out = np.zeros(count(seconds))
    level = gain(param(points, times(seconds)))
    at = rng.exponential(1.0 / rate)
    while at < seconds - 0.02:
        f0 = float(np.exp(rng.uniform(np.log(1500), np.log(7500))))
        freq = f0 * np.array([1.0, rng.uniform(1.3, 1.6), rng.uniform(1.8, 2.2)])
        modes = Modes(freq, np.array([1.0, 0.7, 0.45]), np.full(3, rng.uniform(0.004, 0.035)))
        hit = ring(modes, 0.05, rng, contact_ms=0.08, phase_spread=1.5)
        index = int(at * SR)
        room = min(len(hit), len(out) - index)
        out[index : index + room] += hit[:room] * rng.pareto(2.2) * 0.4 * level[index]
        at += rng.exponential(1.0 / rate)
    return np.clip(out, -1.5, 1.5)


def splash(seconds: float, rate: float, rng: np.random.Generator, points: Param = 0.0, low: float = 500.0, high: float = 5200.0) -> Array:
    """水花：成百上千个小水团各自拍开。每团是 4 到 30 毫秒的窄带噪声，所以听起来是颗粒状的，不是风。"""
    n = count(seconds)
    out = np.zeros(n + count(0.05))
    level = gain(param(points, times(seconds)))
    noise = rng.standard_normal(n + SR)
    bank = [peak_normal(bandpass(noise, centre * 0.72, centre * 1.4)) for centre in np.geomspace(low, high, 9)]
    amount = int(rate * seconds)
    moments = rng.uniform(0, seconds, amount)
    for at in moments:
        index = int(at * SR)
        weight = level[min(index, n - 1)]
        if weight < 0.004:
            continue
        length = count(float(np.exp(rng.uniform(np.log(0.004), np.log(0.03)))))
        band = bank[int(rng.integers(0, len(bank)))]
        start = int(rng.integers(0, len(band) - length))
        shape = np.exp(-np.arange(length) / (0.3 * length)) * np.minimum(np.arange(length) / 14.0, 1.0)
        out[index : index + length] += band[start : start + length] * shape * weight * min(rng.pareto(2.0) * 0.4 + 0.1, 2.0)
    return out[:n]


def bubbles(
    seconds: float,
    rate: float,
    rng: np.random.Generator,
    radius_mm: tuple[float, float] = (1.4, 6.0),
    points: Param = 0.0,
    rise: float = 0.14,
) -> Array:
    """水泡。按气泡共振公式取频率和阻尼，音高在消失前微微上翘，这是"湿"的来源。"""
    out = np.zeros(count(seconds) + count(0.2))
    level = gain(param(points, times(seconds + 0.2)))
    at = rng.exponential(1.0 / rate)
    while at < seconds:
        radius = float(np.exp(rng.uniform(np.log(radius_mm[0]), np.log(radius_mm[1])))) / 1000.0
        freq = 3.26 / radius
        damping = 0.13 / radius + 0.0072 * radius**-1.5
        length = min(6.0 / damping, 0.2)
        t = times(length)
        sweep = freq * (1 + rise * damping * t * rng.uniform(0.4, 1.6))
        wave = np.sin(2 * np.pi * np.cumsum(sweep) / SR) * np.exp(-damping * t) * np.minimum(t / 0.0008, 1.0)
        index = int(at * SR)
        room = min(len(wave), len(out) - index)
        out[index : index + room] += wave[:room] * (radius * 250.0) ** 0.8 * rng.uniform(0.25, 1.0) * level[index]
        at += rng.exponential(1.0 / rate)
    return out[: count(seconds)]


def tear(seconds: float, rng: np.random.Generator, strokes: int = 7, spread: float = 0.05) -> Array:
    """干裂的雷：几道极短的冲击连着撕开空气，每道都有自己的亮度，低频也一起炸开。"""
    n = count(seconds)
    out = np.zeros(n)
    moments = np.sort(np.concatenate([[0.0], rng.exponential(spread, strokes - 1)]))
    for order, at in enumerate(moments):
        length = rng.uniform(0.025, 0.08)
        burst = rng.standard_normal(count(length)) * perc(length, 0.0004, length * 1.1)
        body = lowpass(highpass(burst, rng.uniform(90, 240)), rng.uniform(1400, 3200)) * 2.2
        burst = body + 0.7 * lowpass(highpass(burst, 1500.0), rng.uniform(6500, 13000))
        index = int(at * SR)
        room = min(len(burst), n - index)
        if room > 0:
            out[index : index + room] += burst[:room] * (1.0 if order == 0 else rng.uniform(0.35, 0.85))
    return saturate(out, 6.0)


def arcs(seconds: float, rng: np.random.Generator, points: Param = 0.0, hum: Param = 112.0) -> Array:
    """电弧"滋滋"声：每秒一百来次、轻重不一的细小放电，时断时续。"""
    n = count(seconds)
    t = times(seconds)
    level = gain(param(points, t))
    rate = param(hum, t)
    gate = np.clip(0.75 + 1.1 * wander(n, 17.0, rng), 0.0, 1.8)
    out = np.zeros(n + count(0.02))
    at = 0.0
    while at < seconds:
        index = int(at * SR)
        if gate[index] > 0.12:
            length = count(rng.uniform(0.002, 0.007))
            burst = rng.standard_normal(length) * np.exp(-np.arange(length) / (0.22 * length))
            out[index : index + length] += burst * gate[index] * level[index] * rng.uniform(0.35, 1.0)
        at += (1.0 / rate[index]) * rng.uniform(0.86, 1.14) * (0.5 if rng.random() < 0.12 else 1.0)
    return highpass(lowpass(out[:n], 9500.0), 700.0)


def rumble(seconds: float, points: Param, rng: np.random.Generator, centre: float = 75.0) -> Array:
    """滚动的低频，带不规则的起伏。"""
    body = paint(seconds, [Band(centre, 1.6, 0.0, 1.5), Band(centre * 2.7, 1.4, -11.0, 1.3)], rng, 2048)
    return body * np.maximum(1 + 0.5 * wander(len(body), 7.0, rng), 0.05) * gain(param(points, times(seconds)))


def blast(seconds: float, rng: np.random.Generator, t60: float = 0.9, centre: float = 120.0, slope: float = -8.0, attack: float = 0.004) -> Array:
    """爆燃和雷声的主体：能量堆在 400 Hz 以下，往上每八度掉 8 分贝左右，尾巴慢慢散开。"""
    body = paint(seconds, [Band(centre, 1.9, 0.0, 1.1), Tilt(slope, -6.0, 300.0, 120.0, [(0, 9000.0), (0.12, 5000.0), (seconds, 1500.0)])], rng, 1024)
    churn = np.clip(1 + 0.42 * wander(len(body), 13.0, rng) + 0.2 * wander(len(body), 45.0, rng), 0.08, 2.4)
    return saturate(peak_normal(body * churn * perc(seconds, attack, t60)), 7.0)


def droplets(seconds: float, moments: list[tuple[float, float]], rng: np.random.Generator) -> Array:
    """一颗颗水珠落进水里：先是"嗒"的一声噪声，紧跟一个音高上翘的小气泡。"""
    mix = Mix()
    for at, db in moments:
        centre = float(np.exp(rng.uniform(np.log(1100), np.log(3000))))
        length = rng.uniform(0.02, 0.07)
        hit = paint(length, [Band(centre, 1.7, 0.0, 1.2)], rng, 256) * perc(length, 0.0008, length * 0.9)
        mix.add(peak_normal(hit), at, db)
        radius = rng.uniform(1.1, 3.6) / 1000.0
        freq, damping = 3.26 / radius, 0.13 / radius + 0.0072 * radius**-1.5
        t = times(min(5.0 / damping, 0.09))
        chirp = np.sin(2 * np.pi * np.cumsum(freq * (1 + 0.35 * damping * t)) / SR) * np.exp(-damping * t) * np.minimum(t / 0.0015, 1.0)
        mix.add(chirp, at + rng.uniform(0.004, 0.02), db - 7.0)
    return mix.out(seconds)


# ---------------------------------------------------------------------------
# 冲击
# ---------------------------------------------------------------------------


def thump(seconds: float, start_hz: float, end_hz: float, rng: np.random.Generator, drop: float = 0.045, t60: float = 0.3, drive_db: float = 6.0) -> Array:
    """重击的身体：音高快速下坠的低频，饱和后带出泛音，手机上也有分量。"""
    t = times(seconds)
    freq = end_hz + (start_hz - end_hz) * np.exp(-t / drop)
    wave = np.sin(2 * np.pi * np.cumsum(freq) / SR + 0.2)
    wave = saturate(wave * perc(seconds, 0.0025, t60), drive_db)
    skin = paint(seconds, [Band(start_hz * 2.4, 1.8, 0.0, 1.3)], rng, 256) * perc(seconds, 0.001, 0.05)
    return fade(wave + 0.18 * skin, 0.0, 0.01)


def thwack(seconds: float, rng: np.random.Generator, centre: float = 700.0, t60: float = 0.06) -> Array:
    """打在布料和甲片上的中频"啪"。"""
    body = paint(
        seconds,
        [Band([(0, centre * 1.5), (0.03, centre), (seconds, centre * 0.6)], 1.7, 0.0, 1.2), Band(centre * 4.2, 1.4, -11.0, 1.2)],
        rng,
        256,
    )
    return body * perc(seconds, 0.0007, t60)


def rising_shimmer(seconds: float, notes: list[float], rng: np.random.Generator, density: float = 26.0, up: bool = True) -> Array:
    """沿音阶向上（或向下）流动的一片小玻璃音，密度前疏后密。"""
    out = np.zeros(count(seconds) + count(0.6))
    order = sorted(notes) if up else sorted(notes, reverse=True)
    at = 0.0
    while at < seconds:
        progress = at / seconds
        centre = progress * (len(order) - 1)
        choice = int(np.clip(round(centre + rng.normal(0, 0.8)), 0, len(order) - 1))
        freq = order[choice] * np.array([1.0, 2.32, 4.25])
        freq = freq[freq < 14000.0]
        modes = Modes(freq, np.array([1.0, 0.28, 0.12])[: freq.size], np.array([0.42, 0.2, 0.1])[: freq.size])
        hit = ring(modes, 0.55, rng, contact_ms=0.35, beat_hz=2.0)
        index = int(at * SR)
        room = min(len(hit), len(out) - index)
        out[index : index + room] += hit[:room] * rng.uniform(0.4, 1.0) * (0.5 + 0.5 * progress)
        at += rng.exponential(1.0 / (density * (0.5 + progress)))
    return out
