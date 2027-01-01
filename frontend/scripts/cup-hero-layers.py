"""波 P143.2 起：hero 分层与侧翼素材归集。

P143.3 把 hero 收回单张全幅主图，hero/ 六层暂时不挂——但脚本留着，
六层是完整主图的分层，想要景深视差随时重跑一次就有（layers/ 沿原图位置
叠起来等于 cover-original，这是它唯一值钱的地方）。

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
    # 侧翼与过渡三件在 P143.8 删了（hero 全宽后主图自带冰塔与火山，
    # 侧翼再挂同题材抠件是重复）。想恢复就取消下面这三行的注释。
    # (f"{SRC}/web/landmarks/ice-tower.webp", "wing/ice-tower.webp", 524, 84),
    # (f"{SRC}/web/landmarks/volcano.webp", "wing/volcano.webp", 438, 84),
    # (f"{SRC}/web/landmarks/snow-village.webp", "wing/snow-village.webp", 1100, 76),]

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

# ---------------------------------------------------------------------------
# 波 P143.11：SJ Cup 手绘补给图标（另一条命令，不在上面的 JOBS 里）
#
# 补给六件走同批透明 PNG 转 webp（80 KB）。图标字体的路子也量过：
# 补给那六个码位子集出来 701 KB——彩色图标的 COLR 数据本身就重，
# 三枚装饰 glyph 倒是只有 13 KB，但那三枚后来也不用了（星星只留主字标自带）。
#
#   python -m fontTools.subset "…/OTF/SJ-Gear.otf" \
#     --unicodes=U+E107,U+E109,U+E10A --flavor=woff2 \
#     --layout-features= --no-hinting --desubroutinize \
#     --output-file=frontend/public/fonts/cup-icons/sj-gear.woff2
#
# 彩色字体 subset 前要装 lxml，否则 subset/svg.py 直接 ImportError。
# 想启用 SJ 520（520 活动礼物）就把 unicodes 换成 U+E200-E208 重跑一次。
# ---------------------------------------------------------------------------
