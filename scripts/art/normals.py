"""为人物立绘生成切线空间法线图。

三层叠加：
1. 按轮廓「充气」的大形体，让边缘能接到背光；
2. Depth Anything V2 估出的前后关系（手臂在前、披风在后）；
3. 画面内黑色轮廓线两侧的小起伏，让盔甲每一块切面各自受光。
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
def _depth_session():
    import onnxruntime as ort

    options = ort.SessionOptions()
    options.intra_op_num_threads = int(os.environ.get("STARCUP_ART_THREADS", "2"))
    return ort.InferenceSession(str(MODEL_DIR / "depth.onnx"), options, providers=["CPUExecutionProvider"])


def estimate_depth(rgb: np.ndarray) -> np.ndarray:
    h, w = rgb.shape[:2]
    scale = 518 / max(h, w)
    rh, rw = (max(14, int(round(v * scale / 14)) * 14) for v in (h, w))
    x = cv2.resize(rgb, (rw, rh), interpolation=cv2.INTER_AREA).astype(np.float32) / 255.0
    x = (x - np.array([0.485, 0.456, 0.406], np.float32)) / np.array([0.229, 0.224, 0.225], np.float32)
    session = _depth_session()
    out = session.run(None, {session.get_inputs()[0].name: x.transpose(2, 0, 1)[None]})[0][0]
    return cv2.resize(out.astype(np.float32), (w, h), interpolation=cv2.INTER_CUBIC)


def height_field(rgba: np.ndarray) -> np.ndarray:
    alpha = rgba[..., 3].astype(np.float32) / 255
    rgb = rgba[..., :3]
    solid = (alpha > 0.5).astype(np.uint8)
    size = max(rgba.shape[:2])

    inside = cv2.distanceTransform(solid, cv2.DIST_L2, 5)
    radius = size * 0.045
    t = np.clip(inside / radius, 0, 1)
    puff = np.sqrt(np.clip(1 - (1 - t) ** 2, 0, 1)) * radius
    puff = cv2.GaussianBlur(puff, (0, 0), size * 0.006)

    backdrop = np.where(alpha[..., None] > 0.5, rgb, 205).astype(np.uint8)
    depth = estimate_depth(backdrop)
    lo, hi = np.percentile(depth[solid > 0], [2, 98]) if solid.any() else (0, 1)
    depth = np.clip((depth - lo) / max(1e-5, hi - lo), 0, 1)
    depth = cv2.bilateralFilter(depth.astype(np.float32), 9, 0.08, 7) * size * 0.075

    # 轮廓线是凹槽，切面在线与线之间微微鼓起。
    gray = cv2.cvtColor(rgb, cv2.COLOR_RGB2GRAY).astype(np.float32) / 255
    ink = ((gray < 0.17) & (solid > 0)).astype(np.uint8)
    ink = cv2.morphologyEx(ink, cv2.MORPH_OPEN, np.ones((2, 2), np.uint8))
    away = cv2.distanceTransform(1 - ink, cv2.DIST_L2, 5)
    facet = np.clip(away / (size * 0.011), 0, 1)
    facet = cv2.GaussianBlur(np.sqrt(facet), (0, 0), 1.6) * size * 0.0042

    return puff * 0.55 + depth + facet


def normal_map(rgba: np.ndarray, strength: float = 1.0) -> np.ndarray:
    height = height_field(rgba)
    gx = cv2.Sobel(height, cv2.CV_32F, 1, 0, ksize=5) / 128
    gy = cv2.Sobel(height, cv2.CV_32F, 0, 1, ksize=5) / 128
    nx, ny = -gx * strength, gy * strength
    nz = np.ones_like(nx)
    length = np.sqrt(nx * nx + ny * ny + nz * nz)
    n = np.dstack([nx / length, ny / length, nz / length])
    out = ((n * 0.5 + 0.5) * 255).round().clip(0, 255).astype(np.uint8)
    out[rgba[..., 3] < 3] = (128, 128, 255)
    return out


if __name__ == "__main__":
    src = cv2.cvtColor(cv2.imread(sys.argv[1], cv2.IMREAD_UNCHANGED), cv2.COLOR_BGRA2RGBA)
    cv2.imwrite(sys.argv[2], cv2.cvtColor(normal_map(src), cv2.COLOR_RGB2BGR))
