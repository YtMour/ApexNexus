"""波 P143.2：hero 分层与侧翼素材归集。

layers/ 六层都是 1536×1024 全画布透明 PNG——层与层沿原图位置叠加就是完整主图。
hero 要「显示全幅」+ 层间景深视差，所以六层全收，统一缩到 1280 宽（视差幅度
只有 2–6%，不需要全分辨率），按内容复杂度给不同质量。

侧翼（宽屏 gutter 装饰）用 landmarks 的独立抠件：冰塔、左右山岩、冰晶簇、
火山、雪村前景。它们本来就是局部抠图，只压不裁。
"""
import json
import os
from PIL import Image

SRC = "C:/Users/YM/Downloads/apex/世界尽头杯_游戏地图与分层"
OUT = "D:/ApexNexus/frontend/src/features/worlds-edge/assets"

JOBS = [
    # (源, 输出, 宽, 质量)
    (f"{SRC}/web/layers/00-sky-repaint.webp", "hero/sky.webp", 1280, 78),
    (f"{SRC}/web/layers/01-ridge.webp", "hero/ridge.webp", 1280, 70),
    (f"{SRC}/web/layers/02-tower.webp", "hero/tower.webp", 1280, 76),
    (f"{SRC}/web/layers/03-ice.webp", "hero/ice.webp", 1280, 80),
    (f"{SRC}/web/layers/04-village.webp", "hero/village.webp", 1280, 70),
    (f"{SRC}/web/layers/05-rocks.webp", "hero/rocks.webp", 1280, 76),
    # 侧翼
    (f"{SRC}/web/landmarks/ice-tower.webp", "wing/ice-tower.webp", 524, 84),
    (f"{SRC}/web/landmarks/cliff-left.webp", "wing/cliff-left.webp", 398, 84),
    (f"{SRC}/web/landmarks/cliff-right.webp", "wing/cliff-right.webp", 229, 84),
    (f"{SRC}/web/landmarks/ice-shards.webp", "wing/ice-shards.webp", 306, 84),
    (f"{SRC}/web/landmarks/volcano.webp", "wing/volcano.webp", 438, 84),
    (f"{SRC}/web/landmarks/snow-village.webp", "wing/snow-village.webp", 1100, 76),
]

for src, out, width, quality in JOBS:
    im = Image.open(src).convert("RGBA")
    if im.width > width:
        im = im.resize((width, round(im.height * width / im.width)), Image.LANCZOS)
    path = os.path.join(OUT, out)
    os.makedirs(os.path.dirname(path), exist_ok=True)
    im.save(path, "WEBP", quality=quality, method=6)
    print(f"{out:26s} {im.width}x{im.height}  {os.path.getsize(path) // 1024} KB")

total = sum(
    os.path.getsize(os.path.join(OUT, out))
    for _, out, _, _ in JOBS
)
print(f"\n合计 {total // 1024} KB")