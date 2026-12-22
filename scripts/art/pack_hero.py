"""把一名角色的原画打包成舞台素材。

输入：
  <src>/<角色 id>/<姿势>.jpg          idle / strike / cast / hurt
  <src>/<角色 id>/<形态 id>-<姿势>.jpg  形态的 idle 与 strike
  scripts/art/rigs/<角色 id>.json      人工标注（归一化坐标，以原图为准，原点在左上角）
输出：
  <out>/<角色 id>/*.webp  *.n.webp  rig.json

标注格式：
  { "idle": { "head": [x, y, r], "feet": [x, y], "chest": [x, y], "tip": [x, y], "flutter": [[x, y, r, a], ...] }, ... }
  head 的 r 是下巴到头顶（不含翘发、帽饰）距离的一半，除以图高。身材就靠它统一，请量准。

用法：python scripts/art/pack_hero.py --src 原画目录 --out web/public/stage/heroes berserker saintess ...
"""
from __future__ import annotations

import argparse
import fcntl
import json
import sys
from pathlib import Path

import cv2
import numpy as np
from PIL import Image

sys.path.insert(0, str(Path(__file__).parent))
from matte import load_rgb, matte  # noqa: E402
from normals import normal_map  # noqa: E402

RIGS = Path(__file__).parent / "rigs"
POSES = ("idle", "strike", "cast", "hurt")
# 角色从脚底到头顶在舞台上的高度，与 web/src/stage/actors/rig.ts 的 HERO_HEIGHT 一致。
HERO_HEIGHT = 2.62
MAX_SIDE = 1000
MARGIN = 14


def crop_box(alpha: np.ndarray) -> tuple[int, int, int, int]:
    ys, xs = np.where(alpha > 24)
    h, w = alpha.shape
    return max(0, xs.min() - MARGIN), max(0, ys.min() - MARGIN), min(w, xs.max() + MARGIN + 1), min(h, ys.max() + MARGIN + 1)


def fit4(value: float) -> int:
    return max(4, int(round(value / 4)) * 4)


def pack_pose(source: Path, out: Path, note: dict, world_per_head: float) -> dict:
    rgb = load_rgb(source)
    src_h, src_w = rgb.shape[:2]
    rgba = matte(rgb)
    x0, y0, x1, y1 = crop_box(rgba[..., 3])
    cut = rgba[y0:y1, x0:x1]
    h, w = cut.shape[:2]
    k = min(1.0, MAX_SIDE / max(w, h))
    size = (fit4(w * k), fit4(h * k))
    normal = normal_map(cut)
    # 预乘后缩放，避免透明边把底色带进来。
    a = cut[..., 3:4].astype(np.float32) / 255
    pre = cv2.resize(np.dstack([cut[..., :3].astype(np.float32) * a, a * 255]), size, interpolation=cv2.INTER_AREA)
    alpha = pre[..., 3:4] / 255
    plain = cv2.resize(cut[..., :3], size, interpolation=cv2.INTER_AREA).astype(np.float32)
    color = np.where(alpha > 0.02, pre[..., :3] / np.maximum(alpha, 0.02), plain)
    packed = np.dstack([color, pre[..., 3:4]]).round().clip(0, 255).astype(np.uint8)
    out.parent.mkdir(parents=True, exist_ok=True)
    Image.fromarray(packed, "RGBA").save(out, quality=84, method=6, exact=True, alpha_quality=92)
    small = (fit4(size[0] * 0.5), fit4(size[1] * 0.5))
    Image.fromarray(cv2.resize(normal, small, interpolation=cv2.INTER_AREA), "RGB").save(out.with_suffix("").with_suffix(".n.webp"), quality=82, method=6)

    def to_cut(x: float, y: float) -> list[float]:
        return [round((x * src_w - x0) / w, 4), round((y * src_h - y0) / h, 4)]

    head = note["head"]
    radius_px = head[2] * src_h * size[1] / h
    ys, xs = np.where(cut[..., 3] > 90)
    return {
        "size": list(size),
        "unit": round(world_per_head / radius_px, 7),
        "feet": to_cut(*note["feet"]),
        "head": [*to_cut(head[0], head[1]), round(head[2] * src_h / h, 4)],
        "chest": to_cut(*note["chest"]),
        "tip": to_cut(*note["tip"]),
        "box": [round(xs.min() / w, 4), round(ys.min() / h, 4), round(xs.max() / w, 4), round(ys.max() / h, 4)],
        "flutter": [[*to_cut(f[0], f[1]), round(f[2] * src_h / h, 4), f[3]] for f in note.get("flutter", [])[:6]],
    }


def pack(hero: str, src: Path, out: Path) -> None:
    notes = json.loads((RIGS / f"{hero}.json").read_text("utf-8"))
    idle = notes["idle"]
    # 待机图里头顶到脚底的像素高度对应 HERO_HEIGHT；其余姿势按头的大小换算。
    scale = notes.get("height", 1.0)
    idle_src = load_rgb(src / hero / "idle.jpg")
    src_h = idle_src.shape[0]
    stature = (idle["feet"][1] - (idle["head"][1] - idle["head"][2])) * src_h
    world_per_head = HERO_HEIGHT * scale * idle["head"][2] * src_h / stature
    rig: dict = {"id": hero, "poses": {}, "forms": {}}
    for key, note in notes.items():
        if not isinstance(note, dict):
            continue
        source = src / hero / f"{key}.jpg"
        if not source.exists():
            print("  missing", source)
            continue
        entry = pack_pose(source, out / hero / f"{key}.webp", note, world_per_head)
        if key in POSES:
            rig["poses"][key] = entry
        else:
            form, pose = key.rsplit("-", 1)
            rig["forms"].setdefault(form, {})[pose] = entry
    if not rig["forms"]:
        del rig["forms"]
    (out / hero / "rig.json").write_text(json.dumps(rig, ensure_ascii=False, separators=(",", ":")), "utf-8")
    total = sum(p.stat().st_size for p in (out / hero).glob("*"))
    print(hero, list(rig["poses"]), list(rig.get("forms", {})), f"{total // 1024} KB")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--src", type=Path, required=True)
    parser.add_argument("--out", type=Path, default=Path("web/public/stage/heroes"))
    parser.add_argument("heroes", nargs="+")
    options = parser.parse_args()
    # 抠图与深度模型吃内存，同一台机器上一次只跑一个。
    with open("/tmp/starcup-pack.lock", "w") as lock:
        fcntl.flock(lock, fcntl.LOCK_EX)
        for name in options.heroes:
            pack(name, options.src, options.out)
