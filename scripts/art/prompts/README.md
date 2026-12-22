# 角色原画：提示词与流程

每名角色一个 `<角色 id>.json`，登记每张图用的描述，坏了可以照着重做。

```json
{
  "id": "berserker",
  "look": "角色外貌与服装（英文，生成用）",
  "weapon": "武器（英文）",
  "poses": {
    "idle": "待机姿势（英文）",
    "strike": "出招姿势",
    "cast": "施法姿势",
    "hurt": "受击姿势",
    "<形态 id>-idle": "形态待机",
    "<形态 id>-strike": "形态出招"
  }
}
```

## 拼接模板

第一张（待机，兼设定图）。参考图给两张：`docs/sanctum/keyart/style-berserker.webp`（画法）和 `docs/sanctum/keyart/style-assassin.webp` 或旧立绘（造型）。比例 3:4。

> Full body game character sprite of ONE anime hero, entire figure visible from top of hair to shoes with margin on every side, standing in three-quarter view facing right, on a completely flat uniform light grey background, no floor, no cast shadow, no scenery. CHARACTER: {look}. WEAPON: {weapon}. POSE: {pose}. STYLE: stained-glass inspired japanese cel illustration: very bold clean black contour lines of even weight, clothing built from faceted flat colour planes like cut glass, hard-edged two-tone cel shadows, no gradients, no airbrush, clean anime face, a thin cool blue rim light along the left back edge and warm candle light from the right front. Tall heroic proportions about seven and a half heads. Crisp edges against the background. No text, no letters, no watermark, no border.

其余姿势。参考图只给这名角色自己的待机图。横向大动作用 4:3，其余 3:4。

> Full body game character sprite of ONE anime hero, exactly the same character, same face, same hair, same {一句话服装}, same colours, same {武器} and same drawing style as the reference image. Entire figure and entire weapon visible with margin on every side, on a completely flat uniform light grey background, no floor, no cast shadow, no scenery, no motion lines, no effects. {He/She} faces right. NEW POSE: {pose}. STYLE: stained-glass inspired japanese cel illustration, very bold clean black contour lines, faceted flat colour planes, hard-edged two-tone cel shadows, thin cool blue rim light along the left back edge, warm light from the right. No text, no letters, no watermark, no border.

形态：参考图同样给待机图，把 "same ..." 改成 "the same character transformed: {变化}"。

## 流程

1. 生成，存到 `<原画目录>/<角色 id>/<姿势>.jpg`。
2. `python scripts/art/annotate.py grid <图> <输出.png>` 看网格，写 `scripts/art/rigs/<角色 id>.json`。
3. `python scripts/art/annotate.py check <图> <角色 id> <姿势> <输出.png>` 核对标注。
4. `python scripts/art/pack_hero.py --src <原画目录> --out web/public/stage/heroes <角色 id>` 打包。
5. `python scripts/art/lineup.py <角色 id> <输出.png>` 把所有姿势按舞台比例排在同一条地平线上：头要一样大，脚要踩在线上，边缘不能有灰边。
