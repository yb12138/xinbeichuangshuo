"""把一名角色打包后的全部姿势按舞台比例排在同一条地平线上，检查身材、站位和抠图边缘。

  python scripts/art/lineup.py 角色id 输出.png [素材目录]
"""
import json
import sys
from pathlib import Path

from PIL import Image, ImageDraw

SCALE = 190  # 每个世界单位多少像素


def main(hero: str, out: str, root: str = "web/public/stage/heroes") -> None:
    base = Path(root) / hero
    rig = json.loads((base / "rig.json").read_text("utf-8"))
    items = [(k, v, f"{k}.webp") for k, v in rig["poses"].items()]
    for form, poses in rig.get("forms", {}).items():
        items += [(f"{form}-{k}", v, f"{form}-{k}.webp") for k, v in poses.items()]
    cells = []
    for name, pose, file in items:
        image = Image.open(base / file).convert("RGBA")
        k = pose["unit"] * SCALE
        image = image.resize((max(1, round(pose["size"][0] * k)), max(1, round(pose["size"][1] * k))), Image.LANCZOS)
        cells.append((name, pose, image))
    above = max(round(p["feet"][1] * i.height) for _, p, i in cells) + 14
    below = max(round((1 - p["feet"][1]) * i.height) for _, p, i in cells) + 30
    per_row = 4
    rows = [cells[i:i + per_row] for i in range(0, len(cells), per_row)]
    width = max(sum(i.width + 16 for _, _, i in row) for row in rows)
    sheet = Image.new("RGB", (width, (above + below) * len(rows)), (22, 20, 48))
    d = ImageDraw.Draw(sheet)
    for r, row in enumerate(rows):
        ground = r * (above + below) + above
        d.line([(0, ground), (width, ground)], fill=(90, 110, 190), width=1)
        x = 8
        for name, pose, image in row:
            top = ground - round(pose["feet"][1] * image.height)
            if r % 2:
                d.rectangle([x, top, x + image.width, top + image.height], fill=(214, 80, 150))
            sheet.paste(image, (x, top), image)
            hx, hy, hr = pose["head"]
            cx, cy, cr = x + hx * image.width, top + hy * image.height, hr * image.height
            d.ellipse([cx - cr, cy - cr, cx + cr, cy + cr], outline=(255, 230, 90))
            d.text((x + 4, ground + 8), name, fill=(255, 255, 255))
            x += image.width + 16
    sheet.save(out)
    print(out, sheet.size)


if __name__ == "__main__":
    main(*sys.argv[1:4])
