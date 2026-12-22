"""把场景与牌面的原画打包成舞台贴图。

用法：python scripts/art/pack_env.py 原画目录 web/public/stage
"""
from __future__ import annotations

import sys
from pathlib import Path

import cv2
import numpy as np
from PIL import Image

CARDS = {
    "card_fire": "fire", "card_water": "water", "card_earth-2": "earth", "card_wind": "wind", "card_thunder": "thunder",
    "card_dark": "dark", "card_light": "light", "card_missile": "missile", "card_shield": "shield", "card_poison": "poison",
    "card_weak": "weak", "card_bind": "bind", "card_rose": "rose", "card_music": "music", "card_taunt": "taunt",
    "card_soul": "soul", "card_twin": "twin", "card_back": "back",
}


def read(path: Path) -> np.ndarray:
    return cv2.cvtColor(cv2.imread(str(path), cv2.IMREAD_COLOR), cv2.COLOR_BGR2RGB)


def pack_window(src: Path, out: Path) -> None:
    """窗的 alpha 通道存三种区域：0 窗外、0.5 铅条、1 玻璃。

    铅条总是包在玻璃外面，线性过滤时数值单调变化，不会露出假边。
    """
    rgb = read(src)
    value = rgb.max(axis=2).astype(np.float32)
    lum = cv2.GaussianBlur(value, (0, 0), 0.8)
    # 窗外是纯黑，窗框是有纹理的深灰：先找窗框外轮廓，再填满。
    solid = (cv2.GaussianBlur(value, (0, 0), 2.0) > 9).astype(np.uint8)
    solid = cv2.morphologyEx(solid, cv2.MORPH_CLOSE, np.ones((15, 15), np.uint8))
    contours, _ = cv2.findContours(solid, cv2.RETR_EXTERNAL, cv2.CHAIN_APPROX_NONE)
    shape = np.zeros_like(solid)
    cv2.drawContours(shape, [max(contours, key=cv2.contourArea)], -1, 1, -1)
    shape = cv2.erode(shape, np.ones((3, 3), np.uint8))
    x, y, w, h = cv2.boundingRect(shape)
    glass = np.clip((lum - 46) / 40, 0, 1) * shape
    # 铅条处的颜色填成邻近玻璃的颜色，放大时不会发灰。
    known = (glass > 0.85).astype(np.uint8)
    filled = cv2.inpaint(rgb, 1 - known, 3, cv2.INPAINT_TELEA)
    alpha = np.where(shape > 0, 0.5 + 0.5 * glass, 0)
    alpha = cv2.GaussianBlur(alpha.astype(np.float32), (0, 0), 0.7)
    rgba = np.dstack([filled, (alpha * 255).round().astype(np.uint8)])[y:y + h, x:x + w]
    image = Image.fromarray(rgba, "RGBA").resize((512, int(round(h * 512 / w / 4)) * 4), Image.LANCZOS)
    image.save(out, quality=88, method=6, exact=True)
    print("window", image.size, out.stat().st_size)


def main(src: Path, dst: Path) -> None:
    env, cards = dst / "env", dst / "cards"
    env.mkdir(parents=True, exist_ok=True)
    cards.mkdir(parents=True, exist_ok=True)
    pack_window(src / "window_blue2.jpg", env / "window.webp")
    Image.open(src / "sky_nebula.jpg").save(env / "sky.webp", quality=84, method=6)
    moon = read(src / "moon.jpg")
    value = moon.max(axis=2)
    alpha = np.clip((cv2.GaussianBlur(value, (0, 0), 1.2).astype(np.float32) - 10) / 40, 0, 1)
    Image.fromarray(np.dstack([moon, (alpha * 255).astype(np.uint8)]), "RGBA").resize((512, 512), Image.LANCZOS).save(env / "moon.webp", quality=84, method=6)
    for name, short in CARDS.items():
        path = src / f"{name}.jpg"
        if not path.exists():
            print("missing", name)
            continue
        image = Image.open(path).resize((480, 640), Image.LANCZOS)
        image.save(cards / f"{short}.webp", quality=80, method=6)
    total = sum(p.stat().st_size for p in [*env.glob("*"), *cards.glob("*")])
    print("total", total // 1024, "KB")


if __name__ == "__main__":
    main(Path(sys.argv[1]), Path(sys.argv[2]))
