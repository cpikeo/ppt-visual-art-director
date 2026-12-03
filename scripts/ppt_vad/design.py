from __future__ import annotations

# ===== merged from brief_lint.py =====
"""设计简报与页面字段的文本 Lint（纯函数，无 I/O）。

这是字段 Lint，不是设计判断，也不理解语义。它只回答三个能被机械核对的问题：
  1. 字段是不是仍然是占位词 / 空值 / 缺项（kind=placeholder | structure）；
  2. 两个字段是不是几乎逐字相同（kind=copy）；
  3. 概念卡 / 系统卡有没有空的子项（kind=card_empty）。

刻意不做的事（旧 judgment.py 做过，已删除，原因见 dev/AUDIT.md）：
  - 内容长度阈值：字数不代表洞察质量，且会误伤“先看大数字”这样的短而有效的字段；
  - 概念与洞察的关键词 / 二字词重合：同义改写、概念抽象化都会被误判，重合也不证明概念源于洞察；
  - 证据必须含数字或具名实体：定性证据、无引号的中文实体会被误判；
  - 否决项必须含“不 / 禁 / 避免”：关键词匹配替代不了“是否可观察”的判断（条数已由 schema minItems 约束）。
概念是否从洞察长出来、证据是否成立、否决项是否可观察，只能由看过内容的人 / AI 判断。
"""

import re
from difflib import SequenceMatcher
from typing import Any, Dict, List, NamedTuple

PLACEHOLDERS = {
    "x", "xx", "xxx", "xxxx", "tbd", "tba", "todo", "n/a", "na", "none", "null", "nil", "test", "demo", "foo", "bar",
    "lorem", "placeholder", "待定", "待补", "待填", "待写", "未声明", "未填", "未定", "同上", "如上", "见上", "略", "无",
    "暂无", "测试", "占位", "占位符", "填写", "省略", "无内容", "不适用",
}
_PH_RE = re.compile(r"^(?:[xX]+|[.\-_?\s·…。]+|\d{1,2}|[a-zA-Z])$")
_PH_IN = re.compile(r"未声明|待判断|lorem ipsum|\bTBD\b|待定|待补|同上", re.I)

UNDECLARED = "未声明"   # web 导出在 deck-meta 缺字段时写入的占位；唯一出处（checks 的 E/W-PENDING 与 review_signals 的 L-* 共用）

CARDS = {"constrains": ("image", "color", "composition", "rhythm"), "system": ("type_scale", "ink", "grid", "image_world")}


class Lint(NamedTuple):
    kind: str          # placeholder | structure | copy | card_empty
    where: str         # 字段路径，或页 id
    observation: str   # 事实
    question: str      # 复核问题（placeholder / structure 为必须补写的记录缺口）


def norm(s: Any) -> str:
    return re.sub(r"[\s\W_]+", "", str(s or "").lower())


def is_placeholder(s: Any) -> bool:
    t = str(s or "").strip()
    if not t or norm(t) in PLACEHOLDERS or norm(t) == "":
        return True
    return bool(_PH_RE.match(t) or _PH_IN.search(t))


def insight_parts(ins: Any) -> Dict[str, str]:
    if isinstance(ins, dict):
        return {k: str(ins.get(k) or "") for k in ("believed", "evidence", "gap")}
    return {}


def _copy(a: str, b: str, ratio: float) -> bool:
    na, nb = norm(a), norm(b)
    return bool(na and nb) and (na == nb or SequenceMatcher(None, na, nb).ratio() >= ratio)


def check_deck(plan: Dict[str, Any], cfg: Dict[str, Any]) -> List[Lint]:
    out: List[Lint] = []
    brief = plan.get("brief") or {}
    ins = brief.get("insight")
    fields: Dict[str, str] = {k: str(plan.get(k) or "") for k in ("audience", "goal", "core_claim")}
    fields["brief.concept"] = str(brief.get("concept") or "")
    if isinstance(ins, dict):
        for k, v in insight_parts(ins).items():
            fields[f"brief.insight.{k}"] = v
    else:
        fields["brief.insight"] = str(ins or "")
        out.append(Lint("structure", "brief.insight", "brief.insight 不是 {believed, evidence, gap} 对象",
                        "补成三段：观众原以为什么、证据、落差"))
    for name, val in fields.items():
        if is_placeholder(val):
            out.append(Lint("placeholder", name, f"{name} 是空值或占位词", "写出该字段的真实内容"))
    for i, v in enumerate(str(x) for x in (brief.get("veto") or [])):
        if is_placeholder(v):
            out.append(Lint("placeholder", f"brief.veto[{i}]", f"brief.veto[{i}] 是空值或占位词", "写出一条具体的“不做什么”"))

    keys = [k for k, v in fields.items() if v.strip() and not is_placeholder(v)]
    for i, a in enumerate(keys):
        for b in keys[i + 1:]:
            if _copy(fields[a], fields[b], cfg["dup_ratio"]):
                out.append(Lint("copy", f"{a} / {b}", f"{a} 与 {b} 文字几乎相同（归一化后相等或相似度 ≥ {cfg['dup_ratio']}）",
                                "两个字段是在回答不同的问题吗？若是，是否需要各自重写"))
    for card, subs in CARDS.items():
        got = brief.get(card) or {}
        empty = [k for k in subs if is_placeholder(got.get(k))]
        if empty:
            out.append(Lint("card_empty", f"brief.{card}", f"brief.{card} 的 {'、'.join(empty)} 为空或占位词",
                            "这些子项是有意留空，还是尚未决定？"))
    return out


def undeclared_fields(plan: Dict[str, Any]) -> List[str]:
    brief = plan.get("brief") or {}
    miss = [k for k in ("audience", "goal", "core_claim") if UNDECLARED in str(plan.get(k) or "")]
    miss += [f"brief.{k}" for k in ("insight", "concept") if UNDECLARED in str(brief.get(k) or "")]
    if any(UNDECLARED in str(v) for v in (brief.get("veto") or [])):
        miss.append("brief.veto")
    return miss


class Scan(NamedTuple):
    undeclared: List[str]   # 仍是「未声明」占位的整稿字段（非空时整稿字段不做复制比较：占位词互相相似没有意义）
    lints: List[Lint]       # placeholder | structure（工程记录缺口，checks 消费）与 copy | card_empty（复核信号，review_signals 消费）


def scan(plan: Dict[str, Any], cfg: Dict[str, Any]) -> Scan:
    """一次扫描：整稿字段 + 页面字段只遍历、比较一次；工程与复核两类消费者按 kind 各取所需。"""
    miss = undeclared_fields(plan)
    return Scan(miss, ([] if miss else check_deck(plan, cfg)) + check_pages(plan.get("pages") or [], cfg))


def check_pages(pages: List[Dict[str, Any]], cfg: Dict[str, Any]) -> List[Lint]:
    out: List[Lint] = []
    seen: Dict[str, List[str]] = {}
    for p in pages:
        pid = str(p.get("id") or "?")
        claim, focus, why = (str(p.get(k) or "") for k in ("claim", "focus", "composition_rationale"))
        if claim and is_placeholder(claim):
            out.append(Lint("placeholder", pid, f"data-claim「{claim[:24]}」是占位词", "写出本页的论断"))
        for nm, v in (("focus", focus), ("composition_rationale", why)):
            if v and not v.startswith("【待判断】") and is_placeholder(v):
                out.append(Lint("placeholder", pid, f"{nm} =「{v[:20]}」是占位词", f"写出 {nm}"))
        if focus and why and norm(focus) == norm(why):
            out.append(Lint("copy", pid, "focus 与 composition_rationale 文字相同",
                            "一个回答“先看什么”，一个回答“为什么、放弃了什么”，是否需要分开写"))
        if why:
            seen.setdefault(norm(why), []).append(pid)
    for ids in seen.values():
        if len(ids) >= cfg["rationale_copy_pages"]:
            out.append(Lint("copy", "整稿", f"{len(ids)} 页的 composition_rationale 完全相同（{', '.join(ids[:5])}…）",
                            "这些页的取舍真的相同吗？"))
    return out

# ===== merged from imagery.py =====
# -*- coding: utf-8 -*-
"""图片：尺寸缓存、像素解码、图像世界指纹、文字落区的对比与纹理量测。

由 model.py 按职责拆出（v28）；model.py 重新导出全部公开名，旧的 `from model import ...` 保持可用。
"""

import collections
import json
import re
import math
from contextlib import contextmanager
from pathlib import Path
from typing import Any, Dict, List, Optional, Tuple
from .core import HERE, LIMITS
from .core import _lab, _lum_rgb, hex_rgb, luma_weighted, rel_luminance
from .core import Box, crop_geometry, explicit_box, flatten, intersection, media_box


_SIZE_CACHE: Dict[Tuple[str, int, int], Tuple[int, int]] = {}   # 键含 mtime_ns 与字节数：文件变了即失效；只存两个整数，无内存压力

def image_size(path: Path) -> Tuple[int, int]:
    """素材像素尺寸的唯一入口：首次解码时 verify()（损坏 / SVG / 超限像素在此抛异常），之后同一文件复用结果。
    原先 checks（verify）、image_probe、compile.add_image 各自 Image.open 一次，现在每个文件一次。"""
    from PIL import Image
    st = Path(path).stat()
    key = (str(path), st.st_mtime_ns, st.st_size)
    hit = _SIZE_CACHE.get(key)
    if hit is None:
        with Image.open(path) as img:
            size = img.size
            img.verify()
        hit = _SIZE_CACHE[key] = (int(size[0]), int(size[1]))
    return hit

def image_probe(path: Path, w: float, h: float, focus: Optional[Dict[str, float]], zoom: Optional[float] = None, fit: str = "fill"):
    """返回（有效 ppi, 被裁掉的原图比例）。裁掉太多说明画幅选错，不是"裁切很紧"。"""
    try:
        px_w, px_h = image_size(path)
    except Exception:
        return None, None
    if w <= 0 or h <= 0 or not px_w or not px_h:
        return None, None
    if fit == "fit":   # 绘制框是按比例缩小后的内接矩形：有效 ppi 看缩放后的尺寸，没有裁切损失
        _, _, w, h = media_box(px_w, px_h, (0.0, 0.0, w, h), "fit")
    left, right, top, bottom = crop_geometry(px_w, px_h, w, h, focus, zoom, fit)
    loss = 1 - (1 - left - right) * (1 - top - bottom)
    # 有效分辨率按"最终留在画面里的那部分像素"算：裁得越紧，同样的框里 ppi 越高。
    return min(px_w * (1 - left - right) / w, px_h * (1 - top - bottom) / h), loss

# ---- 像素解码：同一进程里同一张图只解码一次 ----------------------------------------------------
# 编译期 zone_probe（每个落字区一次）与 image_signature（每张图一次）原先各自 Image.open + convert，
# 同一张 PNG 在一次 compile 里被整幅解码十几次（cProfile：ImagingDecoder.decode 占 compile 约 1/4）。
# 缓存键含 mtime_ns 与大小，文件变了就失效；超过 _RGB_CACHE_MAX_PIXELS 的大图不缓存（避免吃内存）。
# 调用方只读（crop / resize / convert 都产生新对象），不得就地修改，也不得 close。
_RGB_CACHE: "collections.OrderedDict[Tuple[str, int, int, Optional[Tuple[int, int]]], Any]" = collections.OrderedDict()

_RGB_CACHE_SLOTS = 3

_RGB_CACHE_MAX_PIXELS = 16_000_000

@contextmanager
def rgb_view(path: Path, draft: Optional[Tuple[int, int]] = None):
    from PIL import Image
    st = Path(path).stat()
    key = (str(path), st.st_mtime_ns, st.st_size, draft)
    img = _RGB_CACHE.get(key)
    if img is None:
        with Image.open(path) as src:
            if draft:
                src.draft("RGB", draft)
            img = src.convert("RGB")
        if img.size[0] * img.size[1] <= _RGB_CACHE_MAX_PIXELS:
            _RGB_CACHE[key] = img
            while len(_RGB_CACHE) > _RGB_CACHE_SLOTS:
                _RGB_CACHE.popitem(last=False)
    else:
        _RGB_CACHE.move_to_end(key)
    yield img

def image_signature(path: Path, el: Dict[str, Any]) -> Optional[Dict[str, float]]:
    """最终裁切（含 duotone）后图像的整体指纹：感知明度 L*、冷暖 b*（正=暖黄）、色度 C*。

    只描述“这些图是不是同一个世界”的可计算部分，不评价好看；读不了图返回 None。
    """
    box = explicit_box(el)
    if box is None:
        return None
    try:
        from PIL import Image
        with rgb_view(path, draft=(768, 768)) as src:   # JPEG 解码时直接降采样：只要整体统计，不需要全分辨率
            pw, ph = src.size
            l, r, t, b = crop_geometry(pw, ph, box[2], box[3], el.get("crop_focus"), el.get("crop_zoom"), el.get("fit", "fill"))
            x0, y0 = int(l * pw), int(t * ph)
            crop = src.crop((x0, y0, max(int((1 - r) * pw), x0 + 1), max(int((1 - b) * ph), y0 + 1)))
            data = crop.resize((48, 48), Image.BOX).tobytes()
    except Exception:
        return None
    duo = el.get("duotone")
    dk, lt = (hex_rgb(duo["dark"]), hex_rgb(duo["light"])) if duo else (None, None)
    n = len(data) // 3
    sl = sa = sb = sc = 0.0
    for i in range(n):
        px = (data[3 * i], data[3 * i + 1], data[3 * i + 2])
        if duo:
            g = luma_weighted(px) / 255.0
            px = tuple(round(dk[k] + (lt[k] - dk[k]) * g) for k in range(3))  # type: ignore[index]
        L, a, bb = _lab(px)
        sl, sa, sb, sc = sl + L, sa + a, sb + bb, sc + math.hypot(a, bb)
    return {"L": sl / n, "a": sa / n, "b": sb / n, "C": sc / n}

def backdrop_image(page: Dict[str, Any], target: Dict[str, Any]) -> Optional[Tuple[Dict[str, Any], bool]]:
    """文字落在哪张图上：返回（图片元素，图与文字之间是否隔着色块/渐变蒙版）；没有图则 None。

    判定与 resolve_bg 一致：图覆盖文字框 ≥ 60%。取声明顺序里最靠上的那张。
    """
    box = explicit_box(target)
    if box is None:
        return None
    area = max(box[2] * box[3], 1e-6)
    found: Optional[Dict[str, Any]] = None
    scrim = False
    for item in flatten(page):
        el = item["el"]
        if el is target:
            break
        below = explicit_box(el)
        if below is None:
            continue
        ix, iy = intersection(below, box)
        cover = ix * iy / area
        if el.get("type") == "image" and cover >= 0.6:
            found, scrim = el, False
        elif found is not None and el.get("type") in ("shape", "divider") and cover >= 0.3:
            scrim = True
    return (found, scrim) if found is not None else None

def zone_probe(path: Path, img_el: Dict[str, Any], text_box: Box, page_background: str) -> Optional[Dict[str, Any]]:
    """文字框正下方的真实像素：按裁切、duotone、透明度还原最终落点，返回相对亮度样本与纹理强度。

    这是静态近似（不含渲染引擎的色彩管理，也不含图上其他元素），用来在编译期发现“字落在亮暗交界或高纹理区”，
    结论仍以真实渲染为准。读不了图返回 None。
    """
    img_box = explicit_box(img_el)
    if img_box is None:
        return None
    try:
        from PIL import Image
        with rgb_view(path) as src:
            pw, ph = src.size
            l, r, t, b = crop_geometry(pw, ph, img_box[2], img_box[3], img_el.get("crop_focus"), img_el.get("crop_zoom"), img_el.get("fit", "fill"))
            x0, y0 = max(img_box[0], text_box[0]), max(img_box[1], text_box[1])
            x1 = min(img_box[0] + img_box[2], text_box[0] + text_box[2])
            y1 = min(img_box[1] + img_box[3], text_box[1] + text_box[3])
            if x1 - x0 <= 0.02 or y1 - y0 <= 0.02:
                return None

            def src_px(fx: float, fy: float, total_w: float, total_h: float, lo_x: float, lo_y: float):
                return ((l + ((fx - lo_x) / total_w) * (1 - l - r)) * pw,
                        (t + ((fy - lo_y) / total_h) * (1 - t - b)) * ph)

            ax, ay = src_px(x0, y0, img_box[2], img_box[3], img_box[0], img_box[1])
            bx, by = src_px(x1, y1, img_box[2], img_box[3], img_box[0], img_box[1])
            zone = LIMITS["image"]["zone"]
            n, tn = int(zone["samples"]), int(zone["texture_samples"])
            raw = src.crop((int(max(ax, 0)), int(max(ay, 0)), max(int(bx), int(ax) + 1), max(int(by), int(ay) + 1)))
            flat = lambda im: list(im.get_flattened_data() if hasattr(im, "get_flattened_data") else im.getdata())
            pixels = flat(raw.resize((n, n), Image.BOX))
            tex_pixels = flat(raw.resize((tn, tn), Image.BOX))
    except Exception:
        return None
    duo = img_el.get("duotone")
    alpha = float(img_el.get("alpha", 1.0))
    bg = hex_rgb(page_background)
    dk, lt = (hex_rgb(duo["dark"]), hex_rgb(duo["light"])) if duo else (None, None)

    def final_rgb(px: Tuple[int, int, int]) -> Tuple[int, int, int]:
        """裁切之后的处理链：duotone → alpha 与页面底色混合（与渲染器同序，均在 sRGB 编码值上做）。"""
        rgb = px
        if duo:
            g = luma_weighted(px) / 255.0
            rgb = tuple(round(dk[i] + (lt[i] - dk[i]) * g) for i in range(3))
        if alpha < 0.999:
            rgb = tuple(round(bg[i] + (rgb[i] - bg[i]) * alpha) for i in range(3))
        return rgb

    lums = [_lum_rgb(final_rgb(px)) for px in pixels]
    # 纹理 = 高通残差的均方根：灰度（编码值，Rec.709 权重，0–255）减去其 box 模糊后的 RMS。
    # 平滑渐变（雾、光晕）残差≈0，不误报；碎裂的细节（叶、杯沿、文字、条纹）残差大。
    # 旧口径是整区灰度标准差：渐变落字区被误判为“碎”，而真正的局部细节取决于平均后的明暗跨度。
    from PIL import Image, ImageFilter
    tg = [luma_weighted(c) for c in map(final_rgb, tex_pixels)]
    plane = Image.new("L", (tn, tn))
    plane.putdata([int(round(v)) for v in tg])
    low = flat(plane.filter(ImageFilter.BoxBlur(int(zone["texture_blur"]))))
    texture = (sum((a - b) ** 2 for a, b in zip(flat(plane), low)) / len(low)) ** 0.5
    return {"lums": lums, "texture": texture, "gray_mean": sum(tg) / len(tg)}

def zone_contrast(ink_hex: str, probe: Dict[str, Any], limit: float) -> Tuple[float, float]:
    """（达标像素占比，最不利 5% 像素的对比度）。"""
    li = rel_luminance(ink_hex)
    ratios = sorted((max(li, v) + 0.05) / (min(li, v) + 0.05) for v in probe["lums"])
    ok = sum(1 for r in ratios if r >= limit) / len(ratios)
    return ok, ratios[max(int(len(ratios) * 0.05) - 1, 0)]


# ---------------------------------------------------------------- 图片资产描述契约（v28）
# 字段表、每类资产必须由作者决定的字段、可自动推导的字段：只读 asset_types.json（唯一出处）。
ASSET_TYPES: Dict[str, Any] = json.loads((HERE / "asset_types.json").read_text(encoding="utf-8-sig"))


def _has(brief: Dict[str, Any], key: str) -> bool:
    v = brief.get(key)
    return bool(v) and str(v).strip() not in ("", "none")


def derive_asset_brief(brief: Dict[str, Any], asset: Optional[Dict[str, Any]] = None, frame: Optional[Tuple[float, float]] = None) -> Dict[str, Any]:
    """按 asset_type 补全资产描述：能推导的自动决定（来源 provenance、画框比例、落字区），推导不出的列入 gaps。

    返回 {type, contract, authored, derived, gaps}。不评价好坏，只指出『哪些决定还没做』。"""
    kind = brief.get("asset_type")
    spec = ASSET_TYPES["types"].get(kind)
    if spec is None:
        return {"type": kind, "contract": dict(brief), "authored": [], "derived": [], "gaps": [], "known": False}
    contract: Dict[str, Any] = {k: brief[k] for k in ASSET_TYPES["fields"] if _has(brief, k)}
    authored = sorted(contract)
    derived: List[str] = []
    contract.setdefault("visual_role", spec["visual_role"]); derived += ["visual_role"] if "visual_role" not in authored else []
    for field, how in spec["derive"].items():
        if field in contract:
            continue
        if how == "quiet_zone" and _has(brief, "quiet_zone"):
            contract[field] = brief["quiet_zone"]
        elif how == "asset" and asset is not None:
            gen = asset.get("generation")
            contract[field] = f"generated:{gen.get('tool')}" if gen else f"real:{asset.get('source')}"
        elif how == "frame" and frame is not None:
            w, h = frame
            contract[field] = (f"{w / h:.3f}:1" if field == "aspect_ratio" else f"{w:.2f}×{h:.2f} in")
        else:
            continue
        derived.append(field)
    gaps = []
    for req in spec["require"]:
        if not any(_has(brief, alt) or alt in contract for alt in req.split("|")):
            gaps.append(req.split("|")[0])
    return {"type": kind, "contract": contract, "authored": authored, "derived": derived, "gaps": gaps, "known": True}


def aspect_mismatch(declared: str, size: Tuple[int, int]) -> Optional[float]:
    """声明的 aspect_ratio（'16:9' / '1.78:1' / '1.78'）与像素比例的相对偏差；无法解析返回 None。"""
    m = re.fullmatch(r"\s*([\d.]+)\s*[:/×x]\s*([\d.]+)\s*", str(declared)) or re.fullmatch(r"\s*([\d.]+)\s*()", str(declared))
    if not m:
        return None
    try:
        want = float(m.group(1)) / (float(m.group(2)) if m.group(2) else 1.0)
    except (ValueError, ZeroDivisionError):
        return None
    got = size[0] / size[1]
    return abs(got - want) / want


def corners_transparent(path: Path) -> Optional[bool]:
    """四角像素是否透明（独立对象图 transparent_background 的可测事实）；无 alpha 通道 = False，读不出 = None。"""
    try:
        from PIL import Image
        with Image.open(path) as im:
            if im.mode not in ("RGBA", "LA", "PA") and "transparency" not in im.info:
                return False
            a = im.convert("RGBA").getchannel("A"); w, h = a.size
            lim = ASSET_TYPES["measure"]["alpha_corner_max"]
            return all(a.getpixel(p) <= lim for p in ((0, 0), (w - 1, 0), (0, h - 1), (w - 1, h - 1)))
    except Exception:
        return None
