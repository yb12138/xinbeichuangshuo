"""标注辅助：在原画上画坐标网格，或把已有标注画上去核对。

  python scripts/art/annotate.py grid  图.jpg 输出.png
  python scripts/art/annotate.py check 图.jpg 角色id 姿势 输出.png
"""
import json
import sys
from pathlib import Path

from PIL import Image, ImageDraw, ImageFont

RIGS = Path(__file__).parent / "rigs"


def font(size: int):
    try:
        return ImageFont.load_default(size)
    except TypeError:
        return ImageFont.load_default()


def grid(src: str, out: str) -> None:
    image = Image.open(src).convert("RGB")
    d = ImageDraw.Draw(image)
    w, h = image.size
    for i in range(1, 20):
        t = i / 20
        major = i % 2 == 0
        color = (255, 0, 120) if major else (90, 150, 255)
        d.line([(t * w, 0), (t * w, h)], fill=color, width=2 if major else 1)
        d.line([(0, t * h), (w, t * h)], fill=color, width=2 if major else 1)
        if major:
            d.text((t * w + 3, 2), f"{t:.1f}", fill=(200, 0, 90), font=font(22))
            d.text((3, t * h + 2), f"{t:.1f}", fill=(200, 0, 90), font=font(22))
    image.save(out)


def check(src: str, hero: str, pose: str, out: str) -> None:
    note = json.loads((RIGS / f"{hero}.json").read_text("utf-8"))[pose]
    image = Image.open(src).convert("RGB")
    d = ImageDraw.Draw(image)
    w, h = image.size

    def ring(x, y, r, color, label):
        d.ellipse([x * w - r * h, y * h - r * h, x * w + r * h, y * h + r * h], outline=color, width=4)
        d.text((x * w + r * h + 4, y * h - 12), label, fill=color, font=font(22))

    ring(*note["head"], (255, 0, 0), "head")
    fx, fy = note["feet"]
    d.line([(0, fy * h), (w, fy * h)], fill=(0, 140, 0), width=3)
    ring(fx, fy, 0.012, (0, 140, 0), "feet")
    ring(*note["chest"], 0.014, (0, 90, 255), "chest")
    ring(*note["tip"], 0.014, (255, 120, 0), "tip")
    for i, f in enumerate(note.get("flutter", [])):
        ring(f[0], f[1], f[2], (170, 0, 200), f"f{i} {f[3]}")
    image.save(out)


if __name__ == "__main__":
    if sys.argv[1] == "grid":
        grid(*sys.argv[2:4])
    else:
        check(*sys.argv[2:6])
