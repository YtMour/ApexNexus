// 素材归集入口：把 jobs 内嵌进 python 脚本再执行
import { execFileSync } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";

const OUT = "D:/ApexNexus/frontend/src/features/worlds-edge/assets";
mkdirSync(OUT + "/ammo", { recursive: true });

const jobs = [
  { rel: "世界尽头杯_游戏地图与分层/maps/cover-original.png", out: "cover-1600.webp", width: 1600, quality: 82 },
  { rel: "世界尽头杯_游戏地图与分层/maps/cover-original.png", out: "cover-1100.webp", width: 1100, quality: 82 },
  { rel: "世界尽头杯_游戏地图与分层/maps/cover-original.png", out: "cover-portrait.webp", width: 900, crop: [900, 900, 62], quality: 82 },
  { rel: "世界尽头杯_游戏地图与分层/maps/cup-wide.png", out: "cup.webp", width: 1280, quality: 84 },
  { rel: "世界尽头杯_游戏地图与分层/maps/village-wide.png", out: "village.webp", width: 1920, quality: 78 },
  { rel: "世界尽头杯_游戏地图与分层/maps/footer-wide.png", out: "footer-band.webp", width: 1920, quality: 82 },
  { rel: "世界尽头杯_游戏地图与分层/landmarks/ice-corner-left.png", out: "ice-left.webp", width: 560, wa: true },
  { rel: "世界尽头杯_游戏地图与分层/landmarks/ice-corner-right.png", out: "ice-right.webp", width: 560, wa: true },
  { rel: "ZDlogo/致动logo2.png", out: "zd-mark.webp", width: 620, trim: true, pad: 8 },
  ...["light", "heavy", "energy", "shotgun", "sniper", "rounds", "infinity", "badge"].map((k) => ({
    rel: "世界尽头杯_子弹图标/hd/" + (k === "badge" ? "badge-ammo" : "ammo-" + k) + ".png",
    out: "ammo/" + k + ".webp",
    width: 320,
    quality: 92,
  })),
];

const py = String.raw`
import json, sys
from PIL import Image
SRC = "C:/Users/YM/Downloads/apex"
OUT = "D:/ApexNexus/frontend/src/features/worlds-edge/assets"
JOBS = json.loads(sys.argv[1])

def save(img, name, width=None, quality=86):
    if width and img.width > width:
        img = img.resize((width, round(img.height * width / img.width)), Image.LANCZOS)
    img.save(OUT + "/" + name, "WEBP", quality=quality, method=6)
    print(name, img.width, "x", img.height)

def white_to_alpha(img, thresh=246):
    px = img.load()
    for y in range(img.height):
        for x in range(img.width):
            r, g, b, a = px[x, y]
            m = min(r, g, b)
            if m >= thresh:
                px[x, y] = (r, g, b, 0)
            elif m > 200:
                px[x, y] = (r, g, b, round(a * (thresh - m) / (thresh - 200)))
    return img

def trim(img, pad=0):
    bbox = img.getbbox()
    if not bbox:
        return img
    l, t, r, b = bbox
    return img.crop((max(0, l - pad), max(0, t - pad), min(img.width, r + pad), min(img.height, b + pad)))

for j in JOBS:
    im = Image.open(SRC + "/" + j["rel"]).convert("RGBA")
    if j.get("trim"): im = trim(im, j.get("pad", 0))
    if j.get("wa"): im = white_to_alpha(im, j.get("thresh", 246))
    if j.get("crop"):
        _, h, top = j["crop"]
        im = im.crop((0, top, im.width, top + h))
    save(im, j["out"], j.get("width"), j.get("quality", 86))
`;

const script = "D:/ApexNexus/.tmp/_cup_assets.py";
writeFileSync(script, py);
process.stdout.write(execFileSync("python", [script, JSON.stringify(jobs)], { encoding: "utf8" }));