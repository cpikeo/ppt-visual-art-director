#!/usr/bin/env python3
"""图像 probe：一次 Pillow 调用 → 取样色 / 文字安全区候选 / 光向估计 / 可测量验收。可选依赖：pip install -e .[image]
python scripts/probe.py image.jpg [--ratio 16:9] [--frame 1280x720] [--ink #FFFFFF] [--palette #E8743B,#8FA3B8] [--deck-light left|top-right|315]
输出一份 JSON（stdout）：
  samples            彩度加权取样（剔除高光 / 死黑 / 近灰），可直接作为 deck-meta.brief.system.color_system.seed，或 `node -e "DeckColor.derive({samples})"`
  text_safe_area     块方差最低的矩形候选（x/y/w/h 为占画幅百分比；mean_L / var 供对比度估计）
  light              光向估计（0°=光从上方来，顺时针；conf < .08 = 无明显方向，不判定）与整稿主光对比
  accept             五项里可测量的部分：ratio｜resolution｜palette_dE｜safe_area_contrast｜light_match；「主体正确 / 材质可信 / 结构无畸形」永远留给人（human_only）
退出码 0；任一 measured 项 fail 不改退出码（由调用方在 review 阶段决定）。"""
import argparse, json, math, sys

try:
    from PIL import Image
except ImportError:                                           # 可选依赖缺失：如实报告，不静默
    print(json.dumps({"status": "UNVERIFIED", "reason": "Pillow 未安装：pip install -e .[image]"}, ensure_ascii=False)); sys.exit(4)

GRID_W, GRID_H = 32, 18                                       # 16:9 的 32×18 块（每块 = 画幅 1/32 × 1/18）
THUMB = (128, 72)


def _lin(v): v /= 255; return v / 12.92 if v <= .04045 else ((v + .055) / 1.055) ** 2.4
def _oklab(rgb):
    r, g, b = (_lin(v) for v in rgb)
    l = (.4122214708 * r + .5363325363 * g + .0514459929 * b) ** (1 / 3); m = (.2119034982 * r + .6806995451 * g + .1073969566 * b) ** (1 / 3); s = (.0883024619 * r + .2817188376 * g + .6299787005 * b) ** (1 / 3)
    return (.2104542553 * l + .793617785 * m - .0040720468 * s, 1.9779984951 * l - 2.428592205 * m + .4505937099 * s, .0259040371 * l + .7827717662 * m - .808675766 * s)
def _hex(rgb): return "#%02X%02X%02X" % tuple(int(round(v)) for v in rgb)
def _rgb(h): h = h.lstrip("#"); return tuple(int(h[i:i + 2], 16) for i in (0, 2, 4))
def _Y(rgb): r, g, b = (_lin(v) for v in rgb); return .2126 * r + .7152 * g + .0722 * b
def _contrast(a, b): x, y = _Y(a), _Y(b); return (max(x, y) + .05) / (min(x, y) + .05)
def _dE(a, b): p, q = _oklab(a), _oklab(b); return 100 * math.dist(p, q)

DIRS = {"top": 0, "top-right": 45, "right": 90, "bottom-right": 135, "bottom": 180, "bottom-left": 225, "left": 270, "top-left": 315}


def sample_colors(px, k=5):
    """彩度加权取样：剔除高光（L>.93）、死黑（L<.08）、近灰（C<.03）；按 OKLab 12×12 色格聚类，取权重最高的 k 个簇中心。"""
    bins = {}
    for rgb in px:
        L, a, b = _oklab(rgb); C = math.hypot(a, b)
        if L > .93 or L < .08 or C < .03: continue
        key = (int(L * 6), int((a + .4) * 12), int((b + .4) * 12)); w = C
        s = bins.setdefault(key, [0, 0, 0, 0]); s[0] += w; s[1] += rgb[0] * w; s[2] += rgb[1] * w; s[3] += rgb[2] * w
    top = sorted(bins.values(), reverse=True)[:k]
    return [_hex((s[1] / s[0], s[2] / s[0], s[3] / s[0])) for s in top]


def safe_areas(lum, w, h, n=3):
    """lum：THUMB 尺寸的亮度（0–1）。在 GRID 块上算均值 / 方差，枚举 ≥ 8×5 块的矩形，取「均值方差最低且不重叠」的 n 个。"""
    bw, bh = w // GRID_W, h // GRID_H; mean = [[0] * GRID_W for _ in range(GRID_H)]; var = [[0] * GRID_W for _ in range(GRID_H)]
    for gy in range(GRID_H):
        for gx in range(GRID_W):
            v = [lum[(gy * bh + y) * w + gx * bw + x] for y in range(bh) for x in range(bw)]; m = sum(v) / len(v)
            mean[gy][gx] = m; var[gy][gx] = sum((t - m) ** 2 for t in v) / len(v)
    def S(t):                                                  # 二维前缀和
        P = [[0] * (GRID_W + 1) for _ in range(GRID_H + 1)]
        for y in range(GRID_H):
            for x in range(GRID_W): P[y + 1][x + 1] = t[y][x] + P[y][x + 1] + P[y + 1][x] - P[y][x]
        return P
    Pm, Pv = S(mean), S(var); cand = []
    for h0 in range(5, GRID_H + 1, 1):
        for w0 in range(8, GRID_W + 1, 2):
            for y in range(0, GRID_H - h0 + 1):
                for x in range(0, GRID_W - w0 + 1):
                    area = w0 * h0; sv = (Pv[y + h0][x + w0] - Pv[y][x + w0] - Pv[y + h0][x] + Pv[y][x]) / area; sm = (Pm[y + h0][x + w0] - Pm[y][x + w0] - Pm[y + h0][x] + Pm[y][x]) / area
                    cand.append((sv / (area ** .5), x, y, w0, h0, sv, sm))
    cand.sort(); out = []
    for _, x, y, w0, h0, sv, sm in cand:
        if any(not (x + w0 <= o["_x"] or o["_x"] + o["_w"] <= x or y + h0 <= o["_y"] or o["_y"] + o["_h"] <= y) for o in out): continue
        out.append({"x": round(x / GRID_W * 100, 1), "y": round(y / GRID_H * 100, 1), "w": round(w0 / GRID_W * 100, 1), "h": round(h0 / GRID_H * 100, 1), "var": round(sv, 5), "mean_L": round(sm, 3), "_x": x, "_y": y, "_w": w0, "_h": h0})
        if len(out) == n: break
    for o in out: [o.pop(k) for k in ("_x", "_y", "_w", "_h")]
    return out


def light_dir(lum, w, h):
    """亮度重心偏移：Σ(L−mean)·(x−cx, y−cy)；光来自亮的一侧。角度 0=从上方来，顺时针。conf = 偏移幅度（0–1）。"""
    mean = sum(lum) / len(lum); vx = vy = tot = 0
    for y in range(h):
        for x in range(w):
            d = lum[y * w + x] - mean; vx += d * (x / w - .5); vy += d * (y / h - .5); tot += abs(d)
    if tot == 0: return {"angle": None, "conf": 0.0}
    n = math.hypot(vx, vy) / tot * 2
    return {"angle": round((math.degrees(math.atan2(vx, -vy)) + 360) % 360), "conf": round(n, 3)}


def probe(path, ratio=None, frame=None, ink=None, palette=None, deck_light=None):
    im0 = Image.open(path); W, H = im0.size; im = im0.convert("RGB"); im.thumbnail(THUMB); w, h = im.size
    if (w, h) != THUMB: im = im.resize(THUMB); w, h = THUMB
    px = list(im.getdata()); lum = [_Y(p) ** (1 / 2.2) for p in px]
    samples = sample_colors(px); areas = safe_areas(lum, w, h); ld = light_dir(lum, w, h)
    res = {"file": path, "size": [W, H], "samples": samples, "derive_input": {"samples": samples}, "text_safe_area": areas, "light": {**ld}}
    acc, human = {}, ["主体正确", "材质可信", "结构无畸形"]
    if ratio:
        a, b = (float(x) for x in ratio.split(":")); acc["ratio"] = {"want": ratio, "got": round(W / H, 4), "pass": abs(W / H - a / b) / (a / b) <= .02}
    if frame:
        fw, fh = (int(x) for x in frame.lower().split("x")); acc["resolution"] = {"want_min": [fw, fh], "got": [W, H], "pass": W >= fw and H >= fh}
    if palette and samples:
        pal = [_rgb(x) for x in palette.split(",")]; dev = max(min(_dE(_rgb(s), p) for p in pal) for s in samples[:3]); acc["palette_dE"] = {"max_of_top3": round(dev, 1), "limit": 25, "pass": dev <= 25}
    if ink and areas:
        a = areas[0]; mid = _hex([round(255 * a["mean_L"] ** 2.2)] * 3); c = _contrast(_rgb(ink), _rgb(mid)); acc["safe_area_contrast"] = {"area": {k: a[k] for k in "xywh"}, "ink": ink, "ratio": round(c, 2), "pass": c >= 4.5, "note": "按区域均值估计；逐页真实像素中位数见 W-CONTRAST"}
    if deck_light is not None:
        want = DIRS.get(str(deck_light).lower()) if not str(deck_light).lstrip("-").isdigit() else float(deck_light) % 360
        if ld["angle"] is None or ld["conf"] < .08: res["light"]["verdict"] = "no-direction"; acc["light_match"] = {"pass": None, "note": "图像无明显光向（conf < .08）：UNVERIFIED，交人看"}
        else:
            d = abs((ld["angle"] - want + 180) % 360 - 180); res["light"]["deck_main"] = want; res["light"]["delta_deg"] = round(d); res["light"]["verdict"] = "match" if d <= 45 else "mismatch"; acc["light_match"] = {"pass": d <= 45, "limit_deg": 45}
    res["accept"] = {"measured": acc, "human_only": human}
    return res


if __name__ == "__main__":
    ap = argparse.ArgumentParser(description=__doc__.split("\n")[0]); ap.add_argument("image")
    ap.add_argument("--ratio"); ap.add_argument("--frame"); ap.add_argument("--ink"); ap.add_argument("--palette"); ap.add_argument("--deck-light")
    a = ap.parse_args(); print(json.dumps(probe(a.image, a.ratio, a.frame, a.ink, a.palette, a.deck_light), ensure_ascii=False, indent=1))
