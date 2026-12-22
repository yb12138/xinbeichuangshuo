"""把平底色人物图抠成透明 PNG。

生成图的底色是均匀浅灰，人物有完整的粗黑轮廓，因此主要靠颜色判断，
isnet-anime 只用来裁决「胳膊与身体之间的空隙」这类被轮廓围住的区域。

用法：python scripts/art/matte.py 输入.jpg 输出.png
"""
from __future__ import annotations

import os
import sys
from functools import lru_cache
from pathlib import Path

import cv2
import numpy as np

MODEL_DIR = Path(os.environ.get("STARCUP_ART_MODELS", "/tmp/models"))


@lru_cache(maxsize=1)
def _isnet():
    import onnxruntime as ort

    options = ort.SessionOptions()
    options.intra_op_num_threads = int(os.environ.get("STARCUP_ART_THREADS", "2"))
    return ort.InferenceSession(str(MODEL_DIR / "isnet-anime.onnx"), options, providers=["CPUExecutionProvider"])


def person_mask(rgb: np.ndarray) -> np.ndarray:
    """isnet-anime 的人物概率图，0..1，与输入同尺寸。"""
    h, w = rgb.shape[:2]
    size = 1024
    scale = size / max(h, w)
    rh, rw = int(round(h * scale)), int(round(w * scale))
    canvas = np.zeros((size, size, 3), np.float32)
    top, left = (size - rh) // 2, (size - rw) // 2
    canvas[top:top + rh, left:left + rw] = cv2.resize(rgb, (rw, rh), interpolation=cv2.INTER_AREA) / 255.0
    session = _isnet()
    out = session.run(None, {session.get_inputs()[0].name: canvas.transpose(2, 0, 1)[None]})[0][0, 0]
    return np.clip(cv2.resize(out[top:top + rh, left:left + rw], (w, h), interpolation=cv2.INTER_LINEAR), 0, 1)


def background_color(rgb: np.ndarray) -> np.ndarray:
    edge = np.concatenate([rgb[:12].reshape(-1, 3), rgb[-12:].reshape(-1, 3), rgb[:, :12].reshape(-1, 3), rgb[:, -12:].reshape(-1, 3)])
    return np.median(edge.astype(np.float32), axis=0)


def strongest_neighbour(img: np.ndarray, dist: np.ndarray, where: np.ndarray, radius: int = 2) -> np.ndarray:
    """where 处每个像素周围离底色最远的颜色。"""
    h, w = dist.shape
    ys, xs = np.nonzero(where)
    best = np.full(len(ys), -1.0, np.float32)
    color = np.zeros((len(ys), 3), np.float32)
    for dy in range(-radius, radius + 1):
        for dx in range(-radius, radius + 1):
            if dy * dy + dx * dx > radius * radius + 1:
                continue
            y, x = np.clip(ys + dy, 0, h - 1), np.clip(xs + dx, 0, w - 1)
            d = dist[y, x]
            better = d > best
            best[better] = d[better]
            color[better] = img[y[better], x[better]]
    return color


def matte(rgb: np.ndarray, keep_glow: bool = True) -> np.ndarray:
    """返回 RGBA。keep_glow 保留人物旁边漂浮的发光物（羽片、符纸）。"""
    bg = background_color(rgb)
    img = rgb.astype(np.float32)
    # 底色可能有极轻微的明暗起伏，用大核模糊估计每处的底色。
    dist0 = np.abs(img - bg).max(axis=2)
    flat = (dist0 < 16).astype(np.uint8)
    weight = cv2.GaussianBlur(flat.astype(np.float32), (0, 0), 41) + 1e-4
    local = np.stack([cv2.GaussianBlur(img[..., c] * flat, (0, 0), 41) / weight for c in range(3)], axis=2)
    local = np.where(weight[..., None] > 0.02, local, bg)
    dist = np.sqrt(((img - local) ** 2).sum(axis=2))

    near = (dist < 14).astype(np.uint8)
    count, labels, stats, _ = cv2.connectedComponentsWithStats(near, connectivity=4)
    person = person_mask(rgb)
    is_bg = np.zeros(count, bool)
    border = np.unique(np.concatenate([labels[0], labels[-1], labels[:, 0], labels[:, -1]]))
    is_bg[border[border > 0]] = True
    means = np.bincount(labels.ravel(), person.ravel(), count) / np.maximum(1, stats[:, cv2.CC_STAT_AREA])
    # 被轮廓围住的小空隙：颜色像底色，人物概率又低，就是背景。
    is_bg |= (stats[:, cv2.CC_STAT_AREA] >= 10) & (means < 0.6)
    is_bg[0] = False
    background = is_bg[labels]

    alpha = np.where(background, 0.0, 1.0).astype(np.float32)
    band = cv2.dilate(background.astype(np.uint8), cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (7, 7))).astype(bool) & ~background
    ink = strongest_neighbour(img, dist, band)
    # 轮廓像素是「底色」与「旁边最深的墨线」的混合，解出墨线占几成，颜色直接取墨线。
    span = ink - local[band]
    mix = ((img[band] - local[band]) * span).sum(axis=1) / np.maximum((span ** 2).sum(axis=1), 1)
    solved = np.clip((mix - 0.1) / 0.72, 0, 1)
    alpha[band] = solved
    img = img.copy()
    img[band] = np.where(solved[:, None] < 0.97, ink, img[band])

    if not keep_glow:
        alpha[person < 0.12] = 0

    # 去掉离主体很远的小碎屑
    solid = (alpha > 0.35).astype(np.uint8)
    count, labels, stats, _ = cv2.connectedComponentsWithStats(solid, connectivity=8)
    if count > 1:
        largest = stats[1:, cv2.CC_STAT_AREA].max()
        for i in range(1, count):
            if stats[i, cv2.CC_STAT_AREA] < max(40, largest * 0.0002):
                alpha[labels == i] = 0

    color = img
    # 透明处填入最近的人物颜色，避免缩放和压缩时出现灰边。
    known = (alpha > 0.6).astype(np.uint8)
    _, nearest = cv2.distanceTransformWithLabels(1 - known, cv2.DIST_L2, 5, labelType=cv2.DIST_LABEL_PIXEL)
    index = np.zeros(nearest.max() + 1, np.int64)
    flat_known = np.flatnonzero(known)
    index[nearest.ravel()[flat_known]] = flat_known
    fill = color.reshape(-1, 3)[index[nearest.ravel()]].reshape(color.shape)
    color = np.where(alpha[..., None] > 0.6, color, fill * 0.65 + color * 0.35)
    color = np.where(alpha[..., None] < 0.02, fill, color)
    return np.dstack([color, alpha * 255]).round().clip(0, 255).astype(np.uint8)


def load_rgb(path: str | Path) -> np.ndarray:
    image = cv2.imread(str(path), cv2.IMREAD_COLOR)
    if image is None:
        raise FileNotFoundError(path)
    return cv2.cvtColor(image, cv2.COLOR_BGR2RGB)


def save_rgba(path: str | Path, rgba: np.ndarray) -> None:
    Path(path).parent.mkdir(parents=True, exist_ok=True)
    cv2.imwrite(str(path), cv2.cvtColor(rgba, cv2.COLOR_RGBA2BGRA))


if __name__ == "__main__":
    save_rgba(sys.argv[2], matte(load_rgb(sys.argv[1])))
