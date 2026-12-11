# -*- coding: utf-8 -*-
"""pptx_engine —— 数据契约、Schema 校验、PPTX 构建（可编辑 / 图像型）与文件完整性验证。

边界（三个 Python 文件的分工，依赖方向 export → browser → pptx_engine）：
  pptx_engine 不启动浏览器、不决定输出路径、不写磁盘：输入是 bytes / dict，输出是 bytes / Finding。
  browser     负责把 HTML 变成「已定格的提取表 + 栅格层 + 截图 + PDF」。
  export      负责 CLI、路径安全、原子写入、报告与 SHA-256。

唯一画幅：16:9 · 1280×720 px · 12192000×6858000 EMU。这里没有任何其他比例的分支。
"""
from __future__ import annotations

import io
import json
import os
import re
import unicodedata
import zipfile
from dataclasses import dataclass, field, asdict
from pathlib import Path
from typing import Any, Callable, Dict, List, Optional, Tuple

# ───────────────────────────── 1. 契约与数据模型 ─────────────────────────────

def _authority() -> Dict[str, Any]:
    """v40 唯一权威：版本 / 契约号 / 兼容下限只在 schemas/deck.schema.json（x-skill-version · x-contract-version · x-contract-min）定义；
    Python 在导入时读取，不再有第二份常量。pyproject.toml 的 version 只允许与之相等（独立 QA 的 lint 比对）。"""
    sp = Path(__file__).resolve().parent.parent / "schemas" / "deck.schema.json"
    d = json.loads(sp.read_text("utf-8"))
    return {"v": d["x-skill-version"], "c": str(d["x-contract-version"]), "m": int(d["x-contract-min"]), "scale": d["$defs"]["typography"]["properties"]["scale"]["default"]}


_AUTH = _authority()
__version__ = _AUTH["v"]
CONTRACT_VERSION = _AUTH["c"]
CONTRACT_MIN = _AUTH["m"]
TYPE_SCALE = _AUTH["scale"]                   # Schema $defs.typography.scale：字阶唯一出处
FUSIONS = ("bleed", "cross", "occlude", "edge", "figure")   # data-fusion：全幅出血｜跨边界｜前景遮挡｜有意的明确边界｜摄影与图表融合；Schema $defs.fusion_mode 同名
BLEED_PX, SEAM_DL = 10, 12.0                  # 近出血容差（px）；图像边缘两侧明度台阶 ΔL* 阈值（经验阈值：只报告可测量事实，不评价美丑）
def _page_enums() -> Dict[str, Tuple[str, ...]]:
    """页面属性枚举的唯一来源：Schema 中同时声明 role / density / weight / motion 的页面记录（Python 前置校验与 Schema 同源）。"""
    defs = json.loads((Path(__file__).resolve().parent.parent / "schemas" / "deck.schema.json").read_text("utf-8"))["$defs"]
    keys = ("role", "density", "weight", "motion", "rhythm")
    for d in defs.values():
        p = d.get("properties", {}) if isinstance(d, dict) else {}
        if all(isinstance(p.get(k), dict) and "enum" in p[k] for k in keys):
            return {f"data-{k}": tuple(v for v in p[k]["enum"] if v is not None) for k in keys}
    raise RuntimeError("schemas/deck.schema.json 中找不到页面属性枚举（role / density / weight / motion）")


def _relations() -> Tuple[str, ...]:
    """data-relations 的合法取值（Schema $defs.composition_relation 是唯一来源；Python 与 Schema 同源）。"""
    return tuple(json.loads((Path(__file__).resolve().parent.parent / "schemas" / "deck.schema.json").read_text("utf-8"))["$defs"]["composition_relation"]["enum"])


RELATIONS = _relations()                      # data-relations：scale｜position｜boundary｜occlusion｜color｜space
PAGE_ENUMS = _page_enums()                    # data-role / data-density / data-weight / data-motion 的合法值（browser.py 加载期前置校验使用）
ROLES = PAGE_ENUMS["data-role"]               # Story Spine 页面角色（枚举，非法值在加载期 E-SCHEMA）

CANVAS_W, CANVAS_H = 1280, 720          # 唯一画布（px）
EMU_PER_PX = 9525                        # 1px = 0.75pt = 9525 EMU
SLIDE_CX, SLIDE_CY = CANVAS_W * EMU_PER_PX, CANVAS_H * EMU_PER_PX   # 12192000 × 6858000
PDF_W_PT, PDF_H_PT = CANVAS_W * 0.75, CANVAS_H * 0.75               # 960 × 540
MIN_IMAGE_PX = (2560, 1440)              # 图像型 PPTX 的最小像素（= export.py 要求的 --scale ≥ 2；v38：与 SKILL/ops 文档一致，不再低于文档阈值）
CHART_VB_W, CHART_LABEL_VB = 640, 20     # web/chart.js 的 viewBox 宽与标签字号（FS.legend/axis/label = 20）：PPTX 原生图表字号由它与图表框实际宽度换算，不另立标准
MIN_INFO_PT, MIN_CHROME_PT = 14.0, 12.0  # craft.md S0：信息性文字 ≥ 14 pt；非信息 chrome ≥ 12 pt
CONTRAST_TEXT, CONTRAST_LARGE = 4.5, 3.0 # 采样对比度提示阈值（WCAG 比值；仅报告，不评价设计）
ROOT = Path(__file__).resolve().parent.parent
SCHEMAS = ROOT / "schemas"

EXIT_PASS, EXIT_BLOCK, EXIT_INPUT, EXIT_UNVERIFIED = 0, 1, 2, 4   # 工程阻断=1；参数/配置/输入错误=2；环境不可验证=4


class InputError(Exception):
    """参数、配置或输入稿件本身不合规（含非 16:9）→ 退出码 2。"""


@dataclass
class Finding:
    """一条可复现的检查结论。status ∈ PASS | BLOCK | UNVERIFIED | NOTE（NOTE 只提示，不参与门禁）。"""
    code: str
    status: str
    detail: str
    scope: str = ""          # 例如 "slide 3" / "pptx" / "pdf"
    evidence: Dict[str, Any] = field(default_factory=dict)

    def to_json(self) -> Dict[str, Any]:
        return asdict(self)


def blocked(findings: List[Finding]) -> bool:
    return any(f.status == "BLOCK" for f in findings)


# ───────────────────────────── 2. Schema 校验 ─────────────────────────────

_SCHEMA: Dict[bool, dict] = {}
MOTION_DIR = ROOT / "extensions" / "motion-3d"


def schema(motion: bool = False) -> dict:
    """核心 Schema；motion=True（deck 含 data-scene）才合并 extensions/motion-3d/motion.schema.json，并把 x-ext 占位节点换成 $ref。"""
    if motion not in _SCHEMA:
        s = json.loads((SCHEMAS / "deck.schema.json").read_text("utf-8"))
        if motion:
            m = json.loads((MOTION_DIR / "motion.schema.json").read_text("utf-8"))
            s["$defs"].update(m["$defs"])

            def bind(o):
                if isinstance(o, dict):
                    ext = o.pop("x-ext", None)
                    if ext and ext.startswith("motion-3d:"):
                        o["$ref"] = "#/$defs/" + ext.split(":", 1)[1]
                    for v in o.values():
                        bind(v)
                elif isinstance(o, list):
                    for v in o:
                        bind(v)
            bind(s["$defs"])
        _SCHEMA[motion] = s
    return _SCHEMA[motion]


def _validate(instance: Any, name: str, motion: bool = False) -> List[str]:
    from jsonschema import Draft202012Validator
    s = schema(motion)
    v = Draft202012Validator({"$ref": f"#/$defs/{name}", "$defs": s["$defs"]})
    out = []
    for e in sorted(v.iter_errors(instance), key=lambda e: list(map(str, e.absolute_path))):
        path = "/".join(map(str, e.absolute_path)) or "<root>"
        out.append(f"{path}: {e.message[:160]}")
    return out[:12]


def validate_meta(meta: dict) -> None:
    """deck-meta：page 可省略；写了就必须恰好是 1280×720。非 16:9 的旧稿明确拒绝，不拉伸、不裁切、不留白。"""
    page = meta.get("page")
    if page is not None and not (isinstance(page, dict) and page.get("width_px") == CANVAS_W and page.get("height_px") == CANVAS_H):
        w, h = (page or {}).get("width_px"), (page or {}).get("height_px")
        ratio = f"{w / h:.4f}" if isinstance(w, (int, float)) and isinstance(h, (int, float)) and h else "未知"
        raise InputError(f"E-CANVAS 画幅被拒绝：deck-meta.page = {page}（宽高比 {ratio}）。本工具只接受 16:9 · {CANVAS_W}×{CANVAS_H}；"
                         "请按 16:9 重新设计该稿，不提供 4:3 或其他比例的转换、拉伸、裁切或留白兼容。")
    sv = meta.get("schema_version")
    m = re.fullmatch(r"(\d+)(\.\d+){0,2}", str(sv)) if sv is not None else None
    if sv is not None and not (m and CONTRACT_MIN <= int(m.group(1)) <= int(CONTRACT_VERSION)):
        raise InputError(f"E-SCHEMA deck-meta.schema_version = {sv!r} 不在本工具支持的 {CONTRACT_MIN}–{CONTRACT_VERSION} 内（本工具契约版本 {CONTRACT_VERSION}）。迁移见 references/ops.md「契约版本与迁移」。")
    errs = _validate(meta, "meta")
    if errs:
        raise InputError("E-SCHEMA deck-meta 不符合 schemas/deck.schema.json: " + "; ".join(errs))


def validate_slide_size(w: float, h: float, index: int) -> Optional[Finding]:
    """实测 .slide 尺寸。非 16:9 → InputError（输入稿件须重做）；16:9 但不是 1280×720 → BLOCK（工程错误）。"""
    if abs(w * 9 - h * 16) > 0.5:
        raise InputError(f"E-CANVAS 第 {index + 1} 页实测 {w:g}×{h:g}（比例 {w / h:.4f}）不是 16:9。请按 1280×720 重新设计，不做静默拉伸、裁切或留白。")
    if round(w) != CANVAS_W or round(h) != CANVAS_H:
        return Finding("E-CANVAS", "BLOCK", f"第 {index + 1} 页实测 {w:g}×{h:g}，画布契约是 {CANVAS_W}×{CANVAS_H}", f"slide {index + 1}")
    return None


def validate_extract(doc: dict) -> List[Finding]:
    errs = _validate(doc, "extract", motion=bool(doc.get("scenes")))
    return [Finding("E-SCHEMA", "BLOCK", e, f"slide {doc.get('index', 0) + 1}") for e in errs]


_ASSET_TYPES: Optional[dict] = None


def asset_types() -> dict:
    global _ASSET_TYPES
    if _ASSET_TYPES is None:
        _ASSET_TYPES = json.loads((SCHEMAS / "asset_types.json").read_text("utf-8"))
    return _ASSET_TYPES


def enable_motion_assets() -> None:
    """仅在检测到 data-scene 时并入扩展资产类型 scene_poster。"""
    ext = json.loads((MOTION_DIR / "asset_types.motion.json").read_text("utf-8"))
    asset_types()["types"].update(ext["types"])


def compile_image_prompt(brief: dict, palette_fallback: Optional[List[str]] = None) -> str:
    """简报字段 → 一条可直接投喂图像模型的提示词。顺序与默认负面约束见 schemas/asset_types.json 的 compile。
    模板：主体｜构图与文字安全区｜光向 / 色温 / 软硬｜材质微观｜镜头（焦段 / 光圈 / 视角）｜色板 hex｜情绪｜比例｜负面约束。
    感官张力（优雅、神秘、诱惑）只经轮廓、姿态、肌理、光影进入「情绪」字段；不写裸露与低俗符号。"""
    cfg = asset_types()["compile"]; b = brief or {}
    pal = b.get("palette") or palette_fallback
    pal = "、".join(pal) if isinstance(pal, list) else pal
    safe = "；".join(x for x in (b.get("composition"), (f"文字安全区：{b['text_safe_area']}" if b.get("text_safe_area") else (f"留白：{b['negative_space']}" if b.get("negative_space") else None))) if x)
    parts = {"subject": b.get("subject") or b.get("concept"), "composition+text_safe_area": safe, "lighting": (f"光：{b['lighting']}" if b.get("lighting") else None),
             "material": (f"材质微观：{b['material']}" if b.get("material") else None), "camera_language": (f"镜头：{b['camera_language']}" if b.get("camera_language") else None),
             "palette": (f"色板 {pal}" if pal else None), "emotion": (f"情绪：{b['emotion']}" if b.get("emotion") else None),
             "aspect_ratio": (f"比例 {b['aspect_ratio']}" if b.get("aspect_ratio") else None), "negative": "负面约束：" + (b.get("negative") or cfg["negative_default"])}
    return "｜".join(str(parts[k]) for k in cfg["order"] if parts.get(k))


def check_assets(doc: dict) -> List[Finding]:
    """图片资产：来源 / 权利 / 简报完整度。现代 13 字段格式是唯一格式——完整的新格式资产不产生任何告警。"""
    if doc.get("scenes"):
        enable_motion_assets()
    out: List[Finding] = []
    sc = f"slide {doc['index'] + 1}"
    for n in doc["nodes"]:
        if n["kind"] != "image":
            continue
        a = n.get("asset") or {}
        data, duty = a.get("data"), a.get("duty")
        label = n["src"][-48:]
        if data is None:
            out.append(Finding("W-ASSET", "NOTE", f"图片无 data-asset 来源登记：…{label}", sc))
            continue
        errs = _validate(data, "asset")
        out += [Finding("E-ASSET", "BLOCK", f"data-asset 不符合 Schema：{e}", sc) for e in errs]
        gen = data.get("generation")
        if gen and (data.get("used_as_evidence") or duty == "evidence"):
            out.append(Finding("E-ASSET", "BLOCK", f"生成图不得作为证据：…{label}", sc))
        if not (a.get("rights") or data.get("rights")):
            out.append(Finding("W-RIGHTS", "UNVERIFIED", f"权利未确认（须在交付说明披露）：…{label}", sc))
        brief = (gen or {}).get("brief") or {}
        legacy = [k for k in asset_types().get("legacy_fields_removed", []) if k in brief]
        if legacy:
            out.append(Finding("W-ASSET", "NOTE", f"旧简报字段已移除：{legacy}（intent→concept，quiet_zone→text_safe_area）", sc))
        if gen and gen.get("prompt") and brief and gen["prompt"] != compile_image_prompt(brief):
            out.append(Finding("W-ASSET", "NOTE", f"generation.prompt 与简报编译结果不一致（简报改过而提示词没更新？）：…{label}", sc))
        t = brief.get("asset_type")
        spec = asset_types()["types"].get(t) if t else None
        if gen and not spec:
            out.append(Finding("W-ASSET", "NOTE", f"生成图缺少合法 asset_type（{'|'.join(asset_types()['types'])}）：…{label}", sc))
        elif spec:
            missing = [r for r in spec["require"] if not any(brief.get(alt) for alt in r.split("|"))]
            if missing:
                out.append(Finding("W-ASSET", "NOTE", f"{t} 简报缺少作者决定：{missing}", sc))
            ar = brief.get("aspect_ratio")
            m = re.fullmatch(r"\s*(\d+(?:\.\d+)?)\s*[:/]\s*(\d+(?:\.\d+)?)\s*", str(ar or ""))
            if m and n.get("natural"):
                want, got = float(m[1]) / float(m[2]), n["natural"][0] / n["natural"][1]
                if abs(want - got) / want > asset_types()["measure"]["aspect_tolerance"]:
                    out.append(Finding("W-ASSET", "NOTE", f"素材画框声明 {ar}，实际像素比 {got:.3f}", sc))
    return out


# ───────────────────────────── 叙事与三维契约检查（跨页、跨模块的数据一致性）─────────────────────────────

def check_story(meta: dict, docs: List[dict]) -> List[Finding]:
    """叙事契约的**可测量部分**：引用是否落在实际页数内、角色是否在 Spine 内、证据是否被分类、缺口是否登记、节奏是否单调。
    不评价叙事好坏——那是 [人] 判断；这里只拦截数据自相矛盾（BLOCK：E-STORY-REF）并把缺失写成 NOTE，不制造“叙事分数”。"""
    out: List[Finding] = []
    n = len(docs)
    nar = meta.get("narrative") or {}
    for k, label in (("audience", "受众"), ("goal", "目标"), ("core_claim", "核心主张")):
        if not str(meta.get(k) or "").strip():
            out.append(Finding("W-STORY", "NOTE", f"deck-meta.{k}（{label}）为空：全稿没有可回扣的叙事锚点", "meta"))
    vc = meta.get("visual_concept")
    if not vc:
        out.append(Finding("W-CONCEPT", "NOTE", "deck-meta.visual_concept 为空：概念没有落成可复核的记录（隐喻、被淘汰的方向、摄影/色彩/字体/动态的理由）", "meta"))
    elif len(vc.get("rejected") or []) < 2:
        out.append(Finding("W-CONCEPT", "NOTE", "visual_concept.rejected 少于 2 条：SKILL 要求至少淘汰两个实质不同的方向并写明被淘汰的关系", "meta"))
    if not str(nar.get("problem") or "").strip():
        out.append(Finding("W-STORY", "NOTE", "narrative.problem（核心问题）为空：没有写出观众此刻要解决的问题，洞察无从落点", "meta"))
    if str(meta.get("core_claim") or "").strip() and not str(nar.get("refutable_by") or "").strip():
        out.append(Finding("W-STORY", "NOTE", "narrative.refutable_by 为空：核心主张没有写明什么证据会推翻它（不可被反驳的主张通常只是口号）", "meta"))
    ev = nar.get("evidence") or []
    for i, e in enumerate(ev):
        sl = e.get("slide")
        if sl is not None and not (1 <= sl <= n):
            out.append(Finding("E-STORY-REF", "BLOCK", f"narrative.evidence[{i}].slide = {sl} 超出实际页数 1–{n}（证据指向不存在的页面）", "meta"))
        if e.get("kind") == "fact" and not str(e.get("source") or "").strip():
            out.append(Finding("W-STORY", "NOTE", f"narrative.evidence[{i}] 声称是事实却没有 source：无法复核，应降级为推断或补来源", "meta"))
    for gi, g in enumerate(nar.get("gaps") or []):     # v36：结构化缺口必须披露最小假设与影响，否则缺口只是“声明了不知道”
        if isinstance(g, dict) and not (g.get("assumption") and g.get("impact")):
            out.append(Finding("W-STORY", "NOTE", f"narrative.gaps[{gi}]（{g.get('topic', '?')}）缺少 assumption 或 impact：未披露采用了什么最小假设、影响什么结论", "meta"))
    if any(e.get("kind") == "unknown" for e in ev) and not nar.get("gaps"):
        out.append(Finding("W-STORY", "NOTE", "存在 kind=unknown 的证据，但 narrative.gaps 为空：信息缺口没有登记", "meta"))
    roles = [d.get("role") for d in docs]
    for i, r in enumerate(roles):
        if r is not None and r not in ROLES:
            out.append(Finding("W-STORY", "NOTE", f"role={r!r} 不在 Story Spine（{'/'.join(ROLES)}）内：允许扩展，但需确认不是笔误", f"slide {i + 1}"))
    if n > 2:
        if "open" not in roles[:1] and roles[0] is not None:
            out.append(Finding("W-STORY", "NOTE", "首页角色不是 open：确认开场是否建立了视觉世界与核心悬念", "slide 1"))
        if "close" not in roles[-1:] and roles[-1] is not None:
            out.append(Finding("W-STORY", "NOTE", "末页角色不是 close：确认结尾是否回扣核心主张并形成行动落点", f"slide {n}"))
        if not any(r in ("turn", "hold", "breathe") for r in roles):
            out.append(Finding("W-STORY", "NOTE", "全稿没有 turn / hold / breathe：节奏可能只有 build 的连续堆叠", "meta"))
    missing = [i + 1 for i, d in enumerate(docs) if not (d.get("claim") or "").strip()]
    if missing and n > 1:
        out.append(Finding("W-STORY", "NOTE", f"{len(missing)}/{n} 页没有 data-claim（本页唯一核心信息）：{missing[:8]}{'…' if len(missing) > 8 else ''}", "meta"))
    seen: Dict[str, int] = {}
    for i, d in enumerate(docs):         # 信息去重：同一核心信息出现在两页 = 两页没有各自的叙事职责
        key = re.sub(r"\s+", "", str(d.get("claim") or "")).lower()
        if key and key in seen:
            out.append(Finding("W-STORY", "NOTE", f"第 {seen[key]} 页与第 {i + 1} 页的 data-claim 相同：信息重复，其中一页应推进、转折或删除", f"slide {i + 1}"))
        elif key:
            seen[key] = i + 1
    run = 1
    for i in range(1, n):
        a, b = docs[i - 1], docs[i]
        same = a.get("role") and a.get("role") == b.get("role") and a.get("density") and a.get("density") == b.get("density") and a.get("weight") == b.get("weight")
        run = run + 1 if same else 1
        if run == 4:
            out.append(Finding("W-RHYTHM", "NOTE", f"第 {i - 2}–{i + 1} 页连续 4 页角色、信息密度、视觉重量都相同：节奏没有变化", f"slide {i + 1}"))
    run = 1
    for i in range(1, n):          # v44：声明的页面视觉节奏（data-rhythm）连续 4 页相同 = 构成语言塌陷；只比较两页都写了的情况，不替作者推断
        a, b = docs[i - 1].get("rhythm"), docs[i].get("rhythm")
        run = run + 1 if (a and a == b) else 1
        if run == 4:
            out.append(Finding("W-RHYTHM", "NOTE", f"第 {i - 2}–{i + 1} 页连续 4 页声明的视觉节奏都是 {b}：构成语言没有变化（秩序页｜张力页｜沉浸页｜细节页｜转场页应交替）", f"slide {i + 1}"))
    return out


def story_summary(meta: dict, docs: List[dict]) -> dict:
    """写入导出报告的叙事快照：页面角色序列、节奏维度与证据分类计数（事实｜推断｜观点｜未知）。"""
    ev = (meta.get("narrative") or {}).get("evidence") or []
    return {"roles": [d.get("role") for d in docs], "density": [d.get("density") for d in docs], "weight": [d.get("weight") for d in docs],
            "motion": [d.get("motion") for d in docs], "rhythm": [d.get("rhythm") for d in docs], "relations": [d.get("relations") or [] for d in docs], "claims": [d.get("claim") for d in docs],
            "evidence": {k: sum(1 for e in ev if e.get("kind") == k) for k in ("fact", "inference", "opinion", "unknown")},
            "gaps": len((meta.get("narrative") or {}).get("gaps") or [])}


def _lstar(rgb: Tuple[float, float, float]) -> float:
    lin = lambda c: (c / 255) / 12.92 if c / 255 <= 0.04045 else (((c / 255) + 0.055) / 1.055) ** 2.4
    y = 0.2126 * lin(rgb[0]) + 0.7152 * lin(rgb[1]) + 0.0722 * lin(rgb[2])
    return 116 * (y ** (1 / 3) if y > 0.008856 else 7.787 * y + 16 / 116) - 16


def check_fusion(doc: dict, png: bytes) -> Tuple[List[Finding], dict]:
    """v37 摄影与空间的可测量事实（不评价融合好坏）：大图是否「差一点出血」（W-BLEED）、图像内部边缘两侧的明度台阶 ΔL*（W-SEAM）。
    作者用 data-fusion 声明构图意图；声明 edge = 这条边是设计，不报 W-SEAM。采样：边界内外各 6px 条带，取边中段 60%，直接读已定格截图（含文字遮挡，故为近似）。"""
    import io
    from PIL import Image
    im = Image.open(io.BytesIO(png)).convert("RGB")
    k = im.width / CANVAS_W
    label, declared = f"slide {doc['index'] + 1}", doc.get("fusion")
    out: List[Finding] = []
    rec: Dict[str, Any] = {"declared": declared, "images": []}
    if declared is not None and declared not in FUSIONS:
        out.append(Finding("W-FUSION", "NOTE", f"data-fusion={declared!r} 不在 {'/'.join(FUSIONS)} 内", label))

    def mean(x0: float, y0: float, x1: float, y1: float) -> Optional[Tuple[float, float, float]]:
        box = tuple(int(round(v * k)) for v in (max(0, x0), max(0, y0), min(CANVAS_W, x1), min(CANVAS_H, y1)))
        if box[2] - box[0] < 1 or box[3] - box[1] < 1:
            return None
        return im.crop(box).resize((1, 1), Image.BOX).getpixel((0, 0))

    for n in doc["nodes"]:
        if n["kind"] != "image" or n["w"] * n["h"] < 0.08 * CANVAS_W * CANVAS_H:
            continue
        x0, y0, x1, y1 = n["x"], n["y"], n["x"] + n["w"], n["y"] + n["h"]
        gap = {"left": x0, "top": y0, "right": CANVAS_W - x1, "bottom": CANVAS_H - y1}
        near = {e: round(d, 1) for e, d in gap.items() if 0 < d < BLEED_PX}
        seams: Dict[str, float] = {}
        ys0, ys1 = y0 + 0.2 * n["h"], y0 + 0.8 * n["h"]
        xs0, xs1 = x0 + 0.2 * n["w"], x0 + 0.8 * n["w"]
        strips = {"left": ((x0 - 6, ys0, x0, ys1), (x0, ys0, x0 + 6, ys1)), "right": ((x1, ys0, x1 + 6, ys1), (x1 - 6, ys0, x1, ys1)),
                  "top": ((xs0, y0 - 6, xs1, y0), (xs0, y0, xs1, y0 + 6)), "bottom": ((xs0, y1, xs1, y1 + 6), (xs0, y1 - 6, xs1, y1))}
        for e, (o, i_) in strips.items():
            if gap[e] < BLEED_PX:
                continue
            a, c = mean(*o), mean(*i_)
            if a and c:
                seams[e] = round(abs(_lstar(a) - _lstar(c)), 1)
        rec["images"].append({"src": str(n["src"])[-60:], "box": [round(x0), round(y0), round(n["w"]), round(n["h"])], "near_bleed_px": near, "seam_dL": seams})
        if near:
            out.append(Finding("W-BLEED", "NOTE", f"图像边缘距画布边 {near} px（0 < d < {BLEED_PX}）：要么出血越过边界，要么有明确的边；「差一点出血」几乎总是事故", label))
        hard = {e: v for e, v in seams.items() if v > SEAM_DL}
        if hard and declared != "edge":
            out.append(Finding("W-SEAM", "NOTE", f"图像内部边缘两侧明度台阶 ΔL*={hard}（>{SEAM_DL}）：若这条边是设计，写 data-fusion=\"edge\"；否则回到取景/素材/空间重构（space-fusion.md 三）", label))
    return out, rec

# ───────────────────────────── v38 排印与可读性：只报告可测量事实 ─────────────────────────────

def chart_pt(n: dict) -> float:
    """图表文字的 PPTX 字号 = HTML 图表标签在页面上的实际 pt（viewBox 20 × 图表框宽/640 × 0.75），且不低于 14 pt。"""
    return round(max(MIN_INFO_PT, CHART_LABEL_VB * (n["w"] / CHART_VB_W) * 0.75), 1)


def _rel_lum(rgb: Tuple[float, float, float]) -> float:
    lin = lambda c: (c / 255) / 12.92 if c / 255 <= 0.03928 else (((c / 255) + 0.055) / 1.055) ** 2.4
    return 0.2126 * lin(rgb[0]) + 0.7152 * lin(rgb[1]) + 0.0722 * lin(rgb[2])


def _contrast(a: Tuple[float, float, float], b: Tuple[float, float, float]) -> float:
    x, y = _rel_lum(a), _rel_lum(b)
    return (max(x, y) + 0.05) / (min(x, y) + 0.05)


def contact_sheet(pngs: List[bytes], gray: bool = False, cols: int = 0, thumb_w: int = 480) -> bytes:
    """全稿 contact sheet：一张图看完节奏、主导对比与明度骨架（彩色 + 灰度各一张，供一次性视觉评审）。只拼图，不评分。"""
    from PIL import Image, ImageDraw
    n = len(pngs)
    cols = cols or (3 if n <= 9 else 4)
    th = thumb_w * CANVAS_H // CANVAS_W
    gap, rows = 12, -(-n // cols)
    sheet = Image.new("RGB", (cols * thumb_w + (cols + 1) * gap, rows * th + (rows + 1) * gap), (24, 24, 24))
    d = ImageDraw.Draw(sheet)
    for k, raw in enumerate(pngs):
        im = Image.open(io.BytesIO(raw)).convert("RGB").resize((thumb_w, th), Image.LANCZOS)
        if gray:
            im = im.convert("L").convert("RGB")
        x, y = gap + (k % cols) * (thumb_w + gap), gap + (k // cols) * (th + gap)
        sheet.paste(im, (x, y))
        d.rectangle([x, y, x + 26, y + 16], fill=(24, 24, 24)); d.text((x + 5, y + 2), f"{k + 1:02d}", fill=(235, 235, 235))
    buf = io.BytesIO(); sheet.save(buf, "PNG", optimize=True)
    return buf.getvalue()


_HEX6 = re.compile(r"#?[0-9A-Fa-f]{6}")


def _hex_rgb(h: str) -> Tuple[float, float, float]:
    h = h.lstrip("#"); return (int(h[0:2], 16), int(h[2:4], 16), int(h[4:6], 16))


def _median_px(px: list) -> Tuple[float, float, float]:
    return tuple(sorted(p[ch] for p in px)[len(px) // 2] for ch in range(3))  # type: ignore[return-value]


class _Leg:
    """check_legibility 的累加器：只存测量值，不做评价。"""

    def __init__(self, im, label: str, scale: Optional[dict]) -> None:
        self.im, self.k, self.label = im, im.width / CANVAS_W, label
        self.small: List[Tuple[float, str]] = []; self.low: List[Tuple[float, str]] = []
        self.min_pt: Optional[float] = None; self.tmin_pt: Optional[float] = None
        self.tbl_small = self.tbl_low = self.tbl_k = 0
        self.cell_rows: List[dict] = []
        self.sizes: Dict[float, str] = {}                  # size_px → 首个文字样例（W-TYPE-SIZE）
        sc = {**TYPE_SCALE, **(scale or {})}
        self.steps, self.tol = sc["steps_px"], sc["tolerance"]

    def box_median(self, x0: float, y0: float, x1: float, y1: float) -> Optional[Tuple[float, float, float]]:
        box = tuple(int(round(v * self.k)) for v in (max(0, x0), max(0, y0), min(CANVAS_W, x1), min(CANVAS_H, y1)))
        if box[2] - box[0] < 2 or box[3] - box[1] < 2:
            return None
        c = self.im.crop(box); c.thumbnail((32, 32))
        return _median_px(list(c.getdata()))

    def cell_backdrop(self, box: dict, pad: List[float]) -> Tuple[Optional[Tuple[float, float, float]], str]:
        """单元格自己的真实像素：优先取内边距带（通常无文字），太小则退回整格中位数。"""
        x0, y0, x1, y1 = (max(0.0, box["x"]), max(0.0, box["y"]), min(float(CANVAS_W), box["x"] + box["w"]), min(float(CANVAS_H), box["y"] + box["h"]))
        if x1 - x0 < 4 or y1 - y0 < 4:
            return None, "pixel-cell"
        g = min(pad) if pad else 0
        px: List[Tuple[int, int, int]] = []
        if g >= 4:
            ins, th = 2.0, max(1.0, g - 3.0)
            for sx0, sy0, sx1, sy1 in [(x0 + ins, y0 + ins, x1 - ins, y0 + ins + th), (x0 + ins, y1 - ins - th, x1 - ins, y1 - ins),
                                       (x0 + ins, y0 + ins, x0 + ins + th, y1 - ins), (x1 - ins - th, y0 + ins, x1 - ins, y1 - ins)]:
                bx = tuple(int(round(v * self.k)) for v in (sx0, sy0, sx1, sy1))
                if bx[2] - bx[0] >= 1 and bx[3] - bx[1] >= 1:
                    px += list(self.im.crop(bx).getdata())
        if len(px) >= 8:
            return _median_px(px), "pixel-cell-padding"
        c = self.im.crop(tuple(int(round(v * self.k)) for v in (x0, y0, x1, y1))); c.thumbnail((32, 32))
        return _median_px(list(c.getdata())), "pixel-cell"

    def run(self, r: dict, bg, txt: str, tag: str = "", src: str = "") -> Optional[float]:
        """一个文字 run：记录字号、字阶落点、对比度。返回 pt。"""
        pt = r["size_px"] * 0.75
        self.min_pt = pt if self.min_pt is None else min(self.min_pt, pt)
        self.sizes.setdefault(round(r["size_px"], 1), txt)
        if pt < MIN_INFO_PT - 0.05:
            self.small.append((pt, tag + txt))
        if bg is not None and r.get("color") and _HEX6.fullmatch(str(r["color"])):
            a = float(r.get("alpha", 1) or 1)
            fg = _hex_rgb(r["color"]); eff = tuple(fg[i] * a + bg[i] * (1 - a) for i in range(3))
            ratio = _contrast(eff, bg)  # type: ignore[arg-type]
            big = pt >= 24 or (pt >= 18.5 and r.get("bold"))
            if ratio < (CONTRAST_LARGE if big else CONTRAST_TEXT):
                self.low.append((ratio, f"{tag}{txt}（{ratio:.1f}:1，{pt:.0f}pt{'，背景来源 ' + src if src else ''}）"))
        return pt

    def text(self, n: dict) -> None:
        runs = [r for p in n["paragraphs"] for r in p["runs"] if str(r.get("t", "")).strip()]
        bg = self.box_median(n["x"], n["y"], n["x"] + n["w"], n["y"] + n["h"]) if runs else None
        for r in runs:
            self.run(r, bg, str(r["t"]).strip()[:14])

    def table(self, doc: dict, n: dict) -> None:
        tid = table_id(doc["index"], self.tbl_k); self.tbl_k += 1
        xs_, ys_ = n["xs"], n["ys"]
        for c in n.get("cells", []):
            cruns = [r for para in c["paragraphs"] for r in para["runs"] if str(r.get("t", "")).strip()]
            r0, c0 = c["r"], c["c"]
            if not cruns or r0 < 0 or c0 < 0 or r0 + c["rs"] > len(ys_) - 1 or c0 + c["cs"] > len(xs_) - 1:
                continue
            box = {"x": xs_[c0], "y": ys_[r0], "w": xs_[c0 + c["cs"]] - xs_[c0], "h": ys_[r0 + c["rs"]] - ys_[r0]}
            fill = c.get("fill")
            if fill and float(fill.get("alpha", 1) or 1) >= 0.999 and _HEX6.fullmatch(str(fill["color"])):
                cbg, src = _hex_rgb(fill["color"]), "fill-opaque"      # 不透明填充 = 已知真值
            else:
                cbg, src = self.cell_backdrop(box, c.get("pad") or [0, 0, 0, 0])
            for ri, r in enumerate(cruns):
                n_low, n_small = len(self.low), len(self.small)
                pt = self.run(r, cbg, str(r["t"]).strip()[:12], f"表格 {tid} r{r0}c{c0}：", src)
                self.tmin_pt = pt if self.tmin_pt is None else min(self.tmin_pt, pt)
                self.tbl_small += len(self.small) - n_small; self.tbl_low += len(self.low) - n_low
                if cbg is not None and r.get("color") and _HEX6.fullmatch(str(r["color"])):
                    a_ = float(r.get("alpha", 1) or 1); fg = _hex_rgb(r["color"])
                    eff = tuple(fg[i] * a_ + cbg[i] * (1 - a_) for i in range(3))
                    self.cell_rows.append({"table": tid, "r": r0, "c": c0, "run": ri, "pt": round(pt, 2), "ratio": round(_contrast(eff, cbg), 2), "bg_source": src})  # type: ignore[arg-type]

    def chart(self, n: dict) -> None:
        html_pt = CHART_LABEL_VB * (n["w"] / CHART_VB_W) * 0.75
        self.min_pt = html_pt if self.min_pt is None else min(self.min_pt, html_pt)
        if html_pt < MIN_INFO_PT - 0.05:
            self.small.append((html_pt, f"图表标签（图表框宽 {n['w']:.0f}px）"))
        bg, ink = self.box_median(n["x"], n["y"], n["x"] + n["w"], n["y"] + n["h"]), (n["resolved"].get("ink") or "").lstrip("#")
        if bg is not None and re.fullmatch(r"[0-9A-Fa-f]{6}", ink):
            ratio = _contrast(_hex_rgb(ink), bg)
            if ratio < CONTRAST_TEXT:
                self.low.append((ratio, f"图表标签（{ratio:.1f}:1）"))

    def off_scale(self) -> List[str]:
        """字阶实测：> 最小阶的字号必须落在 typography.scale 某一阶 ±tolerance 内；返回偏离项。"""
        lo = self.steps[0] * (1 - self.tol)
        return [f"{px:g}px「{t}」" for px, t in sorted(self.sizes.items())
                if px >= lo and not any(abs(px - s_) <= s_ * self.tol for s_ in self.steps)]


def check_legibility(doc: dict, png: bytes, scale: Optional[dict] = None) -> Tuple[List[Finding], dict]:
    """字号、字阶与对比度的**实测**（不评价设计）：
    · W-TYPE-SIZE：实际 pt = size_px×0.75；低于总表·非信息 chrome 下限 UNVERIFIED，其间 NOTE（只有非信息 chrome 可以如此，[人] 判断）；图表标签按缩放后实测。
    · W-TYPE-SIZE：字号偏离 Schema typography.scale 的任一阶（NOTE；阈值与阶值只在 Schema）。
    · W-CONTRAST：文字/图表墨色与**真实截图像素**的对比度（文字盒内像素中位数，不读祖先 backgroundColor）。仅 NOTE。"""
    import io
    from PIL import Image
    L = _Leg(Image.open(io.BytesIO(png)).convert("RGB"), f"slide {doc['index'] + 1}", scale)
    for n in doc["nodes"]:
        if n["kind"] == "text":
            L.text(n)
        elif n["kind"] == "table":
            L.table(doc, n)
        elif n["kind"] == "chart" and n.get("resolved"):
            L.chart(n)
    out: List[Finding] = []
    hard = [x for x in L.small if x[0] < MIN_CHROME_PT - 0.05]
    soft = [x for x in L.small if x[0] >= MIN_CHROME_PT - 0.05]
    if hard:
        out.append(Finding("W-TYPE-SIZE", "UNVERIFIED", f"{len(hard)} 处文字 < {MIN_CHROME_PT:g} pt（最小 {min(h[0] for h in hard):.1f} pt）：{[h[1] for h in hard[:4]]}；低于 craft.md 任何角色的下限", L.label))
    if soft:
        out.append(Finding("W-TYPE-SIZE", "NOTE", f"{len(soft)} 处文字在 {MIN_CHROME_PT:g}–{MIN_INFO_PT:g} pt：{[h[1] for h in soft[:4]]}；只有非信息 chrome 可以如此，信息性文字应 ≥ {MIN_INFO_PT:g} pt（[人] 判断）", L.label))
    off = L.off_scale()
    if off:
        out.append(Finding("W-TYPE-SIZE", "NOTE", f"{len(off)} 个字号不在字阶上（容差 ±{L.tol:.0%}）：{off[:5]}；阶值 = Schema typography.scale", L.label))
    if L.low:
        L.low.sort(key=lambda x: x[0])
        out.append(Finding("W-CONTRAST", "NOTE", f"{len(L.low)} 处文字与其下真实像素的对比度低于阈值（文字 {CONTRAST_TEXT}:1 / 大字 {CONTRAST_LARGE}:1）：{[x[1] for x in L.low[:4]]}。采样为文字盒内像素中位数，近似；投影下的可读性仍须 [人] 看真实渲染", L.label))
    rec = {"min_pt": round(L.min_pt, 1) if L.min_pt is not None else None, "below_14pt": len(L.small), "low_contrast": len(L.low), "off_scale": len(off),
           "table_min_pt": round(L.tmin_pt, 1) if L.tmin_pt is not None else None, "table_below_14pt": L.tbl_small, "table_low_contrast": L.tbl_low, "table_cells": L.cell_rows}
    return out, rec


def check_charts(doc: dict) -> List[Finding]:
    """图表诊断：web/chart.js 的解析结果带 default_palette_used（真正使用了内置 PALETTE，且没有 color_map / color_system.data / 自定义 palette）时给 NOTE，不阻断导出。"""
    out: List[Finding] = []
    label = f"slide {doc['index'] + 1}"
    charts = [x.get("resolved") or {} for x in doc["nodes"] if x["kind"] == "chart"]
    n = sum(1 for R in charts if R.get("default_palette_used") is True)
    if n:
        out.append(Finding("W-CHART-DEFAULT-PALETTE", "NOTE", "使用了默认色板，craft.md 禁止直接套用。", label, {"charts": n}))
    for R in charts:                      # chart.js 解析期的诊断：只转述，不在 Python 重算
        for w in R.get("warnings") or []:
            out.append(Finding(w["code"], "NOTE", w["detail"], label))
    diffs = sorted({d for R in charts for d in R.get("native_diff") or []})
    if diffs:
        out.append(Finding("W-CHART-NATIVE-DIFF", "NOTE", "可编辑 PPTX 的原生图表与 HTML / PDF 的图表表达不完全等价（" + "、".join(diffs) + "）；差异项见 web.md 五·原生差异表，需在 PowerPoint 中人工核对", label, {"diff": diffs}))
    return out


def check_scenes(doc: dict) -> List[Finding]:
    """三维场景契约：Schema 之外只检查跨模块一致性——freeze 策略是否一致、poster 文件是否真实存在。"""
    import urllib.parse
    out: List[Finding] = []
    sc_label = f"slide {doc['index'] + 1}"
    for k, rec in enumerate(doc.get("scenes") or []):
        sc = rec["scene"]; sid = sc.get("id", k)
        errs = _validate(sc, "scene", motion=True)
        out += [Finding("E-SCENE", "BLOCK", f"data-scene[{sid}] 不符合 Schema：{e}", sc_label) for e in errs]
        fs = (sc.get("freeze") or {}).get("strategy")
        if rec.get("freeze_attr") and fs and rec["freeze_attr"] != fs:
            out.append(Finding("E-SCENE", "BLOCK", f"scene[{sid}] freeze.strategy={fs!r} 与元素 data-freeze={rec['freeze_attr']!r} 含义不一致：同一字段只能有一个解释", sc_label))
        timed = sc.get("renderer") in ("webgl", "three", "canvas", "css3d", "video")
        if timed and (sc.get("freeze") or {}).get("t") is None:
            out.append(Finding("W-SCENE", "UNVERIFIED", f"scene[{sid}] 未声明 freeze.t：{sc.get('renderer')} 场景的静态终态没有确定的定格时刻，PPTX/PDF 的画面无法证明与指定状态一致", sc_label))
        mo = sc.get("motion") or {}
        ft, dur = (sc.get("freeze") or {}).get("t"), mo.get("duration_s")
        if timed and ft is not None and dur and not mo.get("loop") and ft + 1e-6 < dur:      # v39：定格时刻早于动画终点 = 终态不是 motion.to
            out.append(Finding("W-SCENE", "UNVERIFIED", f"scene[{sid}] freeze.t={ft} 早于 motion.duration_s={dur}：定格帧不是动画终点（motion.to 描述的完整终态），静态交付物会停在中间状态", sc_label))
        if timed and ft is not None and mo.get("reduced") == "none":
            out.append(Finding("W-SCENE", "NOTE", f"scene[{sid}] motion.reduced=none：Reduced Motion 下仍会运动，与 Export / 静态终态不一致", sc_label))
        if mo.get("loop"):
            out.append(Finding("W-SCENE", "NOTE", f"scene[{sid}] motion.loop=true：无限循环默认不允许；确认离页即停、reduced-motion 进入 freeze 终态", sc_label))
        cam = sc.get("camera") or {}
        if cam.get("motion") not in (None, "static") and cam.get("range_deg") is None:
            out.append(Finding("W-SCENE", "NOTE", f"scene[{sid}] camera.motion={cam.get('motion')} 未声明 range_deg：镜头运动幅度没有上限", sc_label))
        if timed and sc.get("renderer") != "video" and not (sc.get("lighting") or {}).get("key"):
            out.append(Finding("W-SCENE", "NOTE", f"scene[{sid}] 没有主光 lighting.key：光向、软硬、色温无法与摄影/整稿主光向互相核对", sc_label))
        # v42：scene.js 与 Schema 的跨字段语义（Schema 只能表达形状，下面是 Runtime 实际依赖的一致性）
        if cam.get("fov") is not None and cam.get("focal_mm") is not None:
            import math
            fov_f = 2 * math.degrees(math.atan(12.0 / cam["focal_mm"]))         # 等效全画幅 36×24，与 scene.js fovFromFocal 同一公式
            if abs(fov_f - cam["fov"]) > 0.5:
                out.append(Finding("E-SCENE", "BLOCK", f"scene[{sid}] camera.focal_mm={cam['focal_mm']} 对应垂直 FOV {fov_f:.2f}° ≠ camera.fov={cam['fov']}°：同一镜头只能有一个焦距解释", sc_label))
        path = cam.get("path") or []
        ts = [k.get("t", 0) for k in path]
        if any(b2 <= a2 for a2, b2 in zip(ts, ts[1:])):
            out.append(Finding("E-SCENE", "BLOCK", f"scene[{sid}] camera.path 的 t 必须严格递增：{ts}", sc_label))
        if ts and ft is not None and ft + 1e-6 < ts[-1]:
            out.append(Finding("W-SCENE", "UNVERIFIED", f"scene[{sid}] freeze.t={ft} 早于镜头末关键帧 t={ts[-1]}：定格帧停在镜头运动中途", sc_label))
        if ts and dur and ts[-1] > dur + 1e-6:
            out.append(Finding("W-SCENE", "UNVERIFIED", f"scene[{sid}] 镜头末关键帧 t={ts[-1]} 晚于 motion.duration_s={dur}：自然播放在镜头到位之前就结束", sc_label))
        if cam.get("dof") and cam.get("projection") == "orthographic":
            out.append(Finding("E-SCENE", "BLOCK", f"scene[{sid}] 正交相机不支持 camera.dof：景深需要透视镜头与物距", sc_label))
        if cam.get("ortho_height") is not None and cam.get("projection") != "orthographic":
            out.append(Finding("E-SCENE", "BLOCK", f"scene[{sid}] camera.ortho_height 只在 projection=orthographic 时生效", sc_label))
        if cam.get("path") and cam.get("motion") in (None, "static"):
            out.append(Finding("W-SCENE", "NOTE", f"scene[{sid}] 声明了 camera.path 但 camera.motion 为 {cam.get('motion')!r}：镜头运动类型没有写明（dolly / orbit / pan / rack）", sc_label))
        bud = sc.get("budget") or {}
        if timed and sc.get("renderer") in ("webgl", "three") and not bud.get("max_triangles"):
            out.append(Finding("W-SCENE", "NOTE", f"scene[{sid}] 没有 budget.max_triangles：3D 场景没有资源预算，降级阶梯无从触发", sc_label))
        u = urllib.parse.urlparse(rec.get("poster_url") or "")
        if u.scheme == "file":
            pp = Path(urllib.parse.unquote(u.path))
            if pp.is_file():
                try:
                    from PIL import Image
                    with Image.open(pp) as pim:
                        pw, ph = pim.size
                    if pw < 640 or ph < 360 or abs(pw / ph - 16 / 9) > 0.35:
                        out.append(Finding("W-SCENE", "UNVERIFIED", f"scene[{sid}] poster 为 {pw}×{ph}：低于 640×360 或比例偏离 16:9 过多，降级时会被明显放大或大幅裁切", sc_label, {"poster_px": [pw, ph]}))
                except Exception as e:
                    out.append(Finding("W-SCENE", "UNVERIFIED", f"scene[{sid}] poster 不是可读的图片（{type(e).__name__}）", sc_label))
            if not pp.is_file():
                out.append(Finding("W-SCENE", "UNVERIFIED", f"scene[{sid}] 的 poster 文件不存在：总览缩略图与 WebGL 缓冲不可读时没有静态后备", sc_label))
        elif not rec.get("poster_url"):
            out.append(Finding("W-SCENE", "UNVERIFIED", f"scene[{sid}] 没有可解析的 poster", sc_label))
    return out


# ───────────────────────────── 3. 字体与中文排版 ─────────────────────────────

_CJK_SANS = {"noto sans cjk sc", "noto sans sc", "source han sans sc", "source han sans cn", "pingfang sc", "hiragino sans gb", "harmonyos sans sc",
             "microsoft yahei", "microsoft yahei ui", "heiti sc", "wenquanyi micro hei", "思源黑体", "苹方"}
_CJK_SERIF = {"noto serif cjk sc", "noto serif sc", "source han serif sc", "songti sc", "simsun", "stsong", "思源宋体", "宋体"}
_GENERIC = {"sans-serif": "Arial", "system-ui": "Arial", "-apple-system": "Arial", "blinkmacsystemfont": "Arial", "ui-sans-serif": "Arial",
            "serif": "Times New Roman", "ui-serif": "Times New Roman", "monospace": "Consolas", "ui-monospace": "Consolas", "cursive": "Arial", "fantasy": "Arial"}
DEFAULT_EA_SANS, DEFAULT_EA_SERIF = "Microsoft YaHei", "SimSun"
OFFICE_DEFAULT = {"simsun", "nsimsun", "microsoft yahei", "simhei", "kaiti", "fangsong", "dengxian", "arial", "times new roman", "consolas", "georgia", "calibri", "cambria", "segoe ui", "courier new"}   # Windows Office 随装字体（v37：字体风险分级；Mac 与其他机器仍须实机验证）
_TYPO: Dict[str, str] = {}          # build_editable 在构建期写入 deck-meta.typography 的 PPTX 字体映射（作者声明，优先于默认映射；CLI --ea-font 仍最优先）
_CJK_RE = re.compile(r"[\u3000-\u303f\u3400-\u4dbf\u4e00-\u9fff\uff00-\uffef]")


def pick_fonts(stack: List[str], ea_override: Optional[str] = None) -> Tuple[str, str, bool]:
    """CSS 字体栈 → (latin, ea, substituted)。PPTX 一个槽位只有一个字体：中文取栈中第一个 CJK 字体并映射到 Office 通用字体。
    未映射的具名字体原样保留（PowerPoint 上是否可用 = UNVERIFIED，见报告 fonts）。"""
    low = [s.lower() for s in stack]
    latin = next((s for s, l in zip(stack, low) if l not in _GENERIC and l not in _CJK_SANS and l not in _CJK_SERIF), None)
    subst = False
    if latin is None:
        latin = _GENERIC.get(next((l for l in low if l in _GENERIC), "sans-serif"), "Arial"); subst = True
    serif_hit = any(l in _CJK_SERIF for l in low) or (not any(l in _CJK_SANS for l in low) and "serif" in low and "sans-serif" not in low)
    if subst and serif_hit and _TYPO.get("latin_serif"):
        latin = _TYPO["latin_serif"]
    elif subst and not serif_hit and _TYPO.get("latin_sans"):
        latin = _TYPO["latin_sans"]
    ea = ea_override or (_TYPO.get("ea_serif") if serif_hit else _TYPO.get("ea_sans")) or (DEFAULT_EA_SERIF if serif_hit else DEFAULT_EA_SANS)
    if not ea_override and any(l in _CJK_SANS | _CJK_SERIF for l in low):
        subst = subst or not any(l == ea.lower() for l in low)
    return latin, ea, subst


# ───────────────────────────── 4. PPTX 构建 ─────────────────────────────

def _lxml():
    from lxml import etree
    return etree


def _qn(tag: str) -> str:
    from pptx.oxml.ns import qn
    return qn(tag)


def _emu(px: float) -> int:
    return int(round(px * EMU_PER_PX))


def _alpha(clr_holder, alpha: float) -> None:
    """给 a:srgbClr 加透明度。"""
    if alpha is None or alpha >= 0.999:
        return
    for c in clr_holder.iter(_qn("a:srgbClr")):
        a = _lxml().SubElement(c, _qn("a:alpha")); a.set("val", str(int(round(max(0, alpha) * 100000))))


def _new_presentation():
    """16:9 空白母版：只保留 Blank 版式并清空母版占位符，避免 python-pptx 默认模板里遗留的 4:3 几何。"""
    from pptx import Presentation
    prs = Presentation()
    prs.slide_width, prs.slide_height = SLIDE_CX, SLIDE_CY
    blank = prs.slide_layouts[6]
    for lay in list(prs.slide_layouts):
        if lay is not blank:
            prs.slide_layouts.remove(lay)
    for sp in list(prs.slide_master.shapes):
        sp._element.getparent().remove(sp._element)
    for sp in list(blank.shapes):
        sp._element.getparent().remove(sp._element)
    return prs, blank


def _name(shape, label: str) -> None:
    shape.name = label


def _set_fill(sp, fill: Optional[dict]) -> None:
    from pptx.dml.color import RGBColor
    if not fill:
        sp.fill.background(); return
    if fill["type"] == "solid":
        sp.fill.solid(); sp.fill.fore_color.rgb = RGBColor.from_string(fill["color"].upper())
        _alpha(sp._element.spPr.find(_qn("a:solidFill")), fill["alpha"]); return
    etree = _lxml()
    spPr = sp._element.spPr
    for tag in ("a:noFill", "a:solidFill", "a:gradFill"):
        for e in spPr.findall(_qn(tag)):
            spPr.remove(e)
    g = etree.Element(_qn("a:gradFill")); g.set("rotWithShape", "1")
    lst = etree.SubElement(g, _qn("a:gsLst"))
    for st in fill["stops"]:
        gs = etree.SubElement(lst, _qn("a:gs")); gs.set("pos", str(int(round(st["pos"] * 100000))))
        c = etree.SubElement(gs, _qn("a:srgbClr")); c.set("val", st["color"].upper()); _alpha(gs, st["alpha"])
    lin = etree.SubElement(g, _qn("a:lin")); lin.set("ang", str(int(((fill["angle"] - 90) % 360) * 60000))); lin.set("scaled", "0")
    spPr.find(_qn("a:prstGeom")).addnext(g)


def _set_line(sp, line: Optional[dict]) -> None:
    from pptx.dml.color import RGBColor
    from pptx.util import Emu
    if not line:
        sp.line.fill.background(); return
    sp.line.fill.solid(); sp.line.fill.fore_color.rgb = RGBColor.from_string(line["color"].upper())
    sp.line.width = Emu(_emu(line["width_px"]))
    ln = sp._element.spPr.find(_qn("a:ln"))
    _alpha(ln.find(_qn("a:solidFill")), line["alpha"])
    if line.get("dash") in ("dash", "dot"):
        d = _lxml().SubElement(ln, _qn("a:prstDash")); d.set("val", "dash" if line["dash"] == "dash" else "sysDot")


def _drop_style(sp) -> None:
    st = sp._element.find(_qn("p:style"))
    if st is not None:
        sp._element.remove(st)


def _add_shape(slide, n: dict) -> None:
    from pptx.enum.shapes import MSO_SHAPE
    kinds = {"rect": MSO_SHAPE.RECTANGLE, "roundRect": MSO_SHAPE.ROUNDED_RECTANGLE, "ellipse": MSO_SHAPE.OVAL}
    sp = slide.shapes.add_shape(kinds[n["shape"]], _emu(n["x"]), _emu(n["y"]), _emu(n["w"]), _emu(n["h"]))
    _drop_style(sp)
    if n["shape"] == "roundRect" and min(n["w"], n["h"]) > 0:
        sp.adjustments[0] = min(0.5, n["radius_px"] / min(n["w"], n["h"]))
    if n.get("rot"):
        sp.rotation = n["rot"]
    _set_fill(sp, n["fill"]); _set_line(sp, n["line"])
    _name(sp, "dk-shape")


def _fill_paragraph(p, para: dict, lh_px: Optional[float], fonts_seen: Dict[str, dict], ea_override: Optional[str]) -> None:
    from pptx.dml.color import RGBColor
    from pptx.enum.text import PP_ALIGN
    from pptx.util import Pt
    p.alignment = {"left": PP_ALIGN.LEFT, "center": PP_ALIGN.CENTER, "right": PP_ALIGN.RIGHT}[para["align"]]
    if lh_px:
        p.line_spacing = Pt(round(lh_px * 0.75, 2))
    for r in para["runs"]:
        if r.get("br"):
            p.add_line_break(); continue
        run = p.add_run(); run.text = r["t"]
        f = run.font
        f.size = Pt(round(r["size_px"] * 0.75, 2)); f.bold = bool(r.get("bold")); f.italic = bool(r.get("italic"))
        if r.get("underline"):
            f.underline = True
        f.color.rgb = RGBColor.from_string(r["color"].upper())
        rPr = run._r.get_or_add_rPr()
        _alpha(rPr.find(_qn("a:solidFill")), r.get("alpha", 1))
        latin, ea, subst = pick_fonts(r.get("fonts") or [], ea_override)
        f.name = latin
        latin_el = rPr.find(_qn("a:latin"))
        for tag, face in (("a:ea", ea), ("a:cs", latin)):
            e = _lxml().Element(_qn(tag)); e.set("typeface", face); latin_el.addnext(e); latin_el = e
        fonts_seen.setdefault((r.get("fonts") or ["?"])[0], {"css": (r.get("fonts") or ["?"])[0], "latin": latin, "ea": ea, "substituted": subst, "office_default": latin.lower() in OFFICE_DEFAULT and ea.lower() in OFFICE_DEFAULT})
        if r.get("strike"):
            rPr.set("strike", "sngStrike")
        if r.get("spacing_px"):
            rPr.set("spc", str(int(round(r["spacing_px"] * 0.75 * 100))))
        rPr.set("lang", "zh-CN" if _CJK_RE.search(r["t"]) else "en-US"); rPr.set("altLang", "en-US")


def _add_text(slide, n: dict, fonts_seen: dict, ea_override: Optional[str]) -> None:
    from pptx.enum.text import MSO_ANCHOR, MSO_AUTO_SIZE
    x, y, w, h = n["x"], n["y"], n["w"], n["h"]
    L, g, lines = n.get("lh_px"), n.get("glyph_h_px") or h, n.get("lines", 1)
    if L:    # CSS 行盒 = 字形盒上下各补 (L-g)/2；PPT 用精确行距 L，文本框按「行盒」定位
        y, h = y - (L - g) / 2, L * lines
    slack = max(2.0, w * 0.03)    # 字体替代后字宽差异的余量：宁可留空，不要意外折行
    al = n["align"] if "align" in n else n["paragraphs"][0]["align"]
    if al == "center":
        x -= slack / 2
    elif al == "right":
        x -= slack
    w += slack
    tb = slide.shapes.add_textbox(_emu(x), _emu(y), _emu(w), _emu(h))
    tf = tb.text_frame
    tf.word_wrap = bool(n["wrap"]); tf.auto_size = MSO_AUTO_SIZE.NONE; tf.vertical_anchor = MSO_ANCHOR.TOP
    tf.margin_left = tf.margin_right = tf.margin_top = tf.margin_bottom = 0
    for i, para in enumerate(n["paragraphs"]):
        _fill_paragraph(tf.paragraphs[0] if i == 0 else tf.add_paragraph(), para, L, fonts_seen, ea_override)
    if n.get("rot"):
        tb.rotation = n["rot"]
    _name(tb, "dk-text")


def _png_bytes(data: bytes) -> Tuple[bytes, Tuple[int, int]]:
    """python-pptx 只认 PNG/JPEG/GIF/BMP/TIFF；WebP/AVIF 等转 PNG。同时验证图像可解码。"""
    from PIL import Image
    im = Image.open(io.BytesIO(data)); im.load()
    if im.format in ("PNG", "JPEG", "GIF", "BMP", "TIFF"):
        return data, im.size
    buf = io.BytesIO(); im.convert("RGBA").save(buf, "PNG")
    return buf.getvalue(), im.size


def _set_geometry(pic, n: dict) -> None:
    prst = pic._element.spPr.find(_qn("a:prstGeom"))
    if n.get("ellipse"):
        prst.set("prst", "ellipse")
    elif n.get("radius_px", 0) > 0 and min(n["w"], n["h"]) > 0:
        prst.set("prst", "roundRect")
        av = prst.find(_qn("a:avLst"))
        if av is None:
            av = _lxml().SubElement(prst, _qn("a:avLst"))
        gd = _lxml().SubElement(av, _qn("a:gd")); gd.set("name", "adj"); gd.set("fmla", f"val {int(min(0.5, n['radius_px'] / min(n['w'], n['h'])) * 100000)}")


def _add_picture(slide, data: bytes, n: dict, label: str, crop: Optional[dict] = None, alpha: float = 1.0, alt: str = "") -> None:
    png, _ = _png_bytes(data)
    pic = slide.shapes.add_picture(io.BytesIO(png), _emu(n["x"]), _emu(n["y"]), _emu(n["w"]), _emu(n["h"]))
    if crop:
        pic.crop_left, pic.crop_top, pic.crop_right, pic.crop_bottom = (max(0.0, crop[k]) for k in ("l", "t", "r", "b"))
    if alpha < 0.999:
        blip = pic._element.blipFill.find(_qn("a:blip"))
        m = _lxml().SubElement(blip, _qn("a:alphaModFix")); m.set("amt", str(int(alpha * 100000)))
    if n.get("kind") == "image":
        _set_geometry(pic, n)
    pic._element.nvPicPr.cNvPr.set("descr", alt or label)
    _name(pic, label)


def table_id(slide_index: int, k: int) -> str:
    """v41 稳定标识：s{页号}-t{表序}（按 DOM 提取顺序）。HTML 提取、PPTX 对象名（dk-table:{id}）与回读报告使用同一个 id。"""
    return f"s{slide_index + 1}-t{k + 1}"


def table_spec(n: dict, tid: str, ea_override: Optional[str]) -> dict:
    """HTML 侧期望：逐单元格、逐文本 run 的文字 / 字号 / 颜色 / 粗体 / 字体 / 填充 / 合并。回读时与 OOXML 逐项比较。"""
    cells = []
    for c in n["cells"]:
        runs = []
        for para in c["paragraphs"]:
            for r in para["runs"]:
                if r.get("br") or not str(r.get("t", "")).strip():
                    continue
                latin, ea, _ = pick_fonts(r.get("fonts") or [], ea_override)
                runs.append({"t": str(r["t"]), "pt": round(r["size_px"] * 0.75, 2), "color": str(r["color"]).lstrip("#").upper(), "bold": bool(r.get("bold")), "latin": latin, "ea": ea})
        fill = c.get("fill")
        cells.append({"r": c["r"], "c": c["c"], "rs": c["rs"], "cs": c["cs"], "fill": ({"color": str(fill["color"]).lstrip("#").upper(), "alpha": float(fill.get("alpha", 1) or 1)} if fill else None), "runs": runs})
    return {"id": tid, "rows": len(n["ys"]) - 1, "cols": len(n["xs"]) - 1, "cells": cells}


def _add_table(slide, n: dict, fonts_seen: dict, ea_override: Optional[str], tid: str = "") -> None:
    from pptx.dml.color import RGBColor
    from pptx.enum.text import MSO_ANCHOR
    from pptx.util import Emu, Pt
    xs, ys = n["xs"], n["ys"]
    nr, nc = len(ys) - 1, len(xs) - 1
    gf = slide.shapes.add_table(nr, nc, _emu(xs[0]), _emu(ys[0]), _emu(xs[-1] - xs[0]), _emu(ys[-1] - ys[0]))
    tbl = gf.table
    tblPr = tbl._tbl.tblPr
    for a in ("firstRow", "bandRow"):
        tblPr.set(a, "0")
    for e in tblPr.findall(_qn("a:tableStyleId")):
        tblPr.remove(e)
    for i in range(nc):
        tbl.columns[i].width = Emu(_emu(xs[i + 1] - xs[i]))
    for j in range(nr):
        tbl.rows[j].height = Emu(_emu(ys[j + 1] - ys[j]))
    for c in n["cells"]:
        if c["r"] < 0 or c["c"] < 0 or c["r"] >= nr or c["c"] >= nc:
            continue
        cell = tbl.cell(c["r"], c["c"])
        if c["rs"] > 1 or c["cs"] > 1:
            cell.merge(tbl.cell(min(nr - 1, c["r"] + c["rs"] - 1), min(nc - 1, c["c"] + c["cs"] - 1)))
        cell.margin_left, cell.margin_top, cell.margin_right, cell.margin_bottom = (Emu(_emu(v)) for v in c["pad"])
        cell.vertical_anchor = {"top": MSO_ANCHOR.TOP, "middle": MSO_ANCHOR.MIDDLE, "bottom": MSO_ANCHOR.BOTTOM}[c["valign"]]
        tf = cell.text_frame
        runs_px = [r["size_px"] for para in c["paragraphs"] for r in para["runs"] if not r.get("br") and str(r.get("t", "")).strip()]
        # v40：单元格默认字号 = 该格真实 run 字号（HTML 与 PPTX 同值）；v39 一律 14 pt，会让空段落/续行与 HTML 字号不一致。无文字的格才回落 14 pt。
        tf.paragraphs[0].font.size = Pt(round(min(runs_px) * 0.75, 2) if runs_px else MIN_INFO_PT)
        for i, para in enumerate(c["paragraphs"]):
            _fill_paragraph(tf.paragraphs[0] if i == 0 else tf.add_paragraph(), para, None, fonts_seen, ea_override)
        if c["fill"]:
            cell.fill.solid(); cell.fill.fore_color.rgb = RGBColor.from_string(c["fill"]["color"].upper())
            _alpha(cell._tc.tcPr.find(_qn("a:solidFill")), c["fill"]["alpha"])
        else:
            cell.fill.background()
        tcPr = cell._tc.get_or_add_tcPr()
        for k, tag in enumerate(("a:lnL", "a:lnR", "a:lnT", "a:lnB")):
            b = c["borders"][(3, 1, 0, 2)[k]]
            ln = _lxml().Element(_qn(tag))
            if b:
                ln.set("w", str(_emu(b["width"]))); sf = _lxml().SubElement(ln, _qn("a:solidFill")); cl = _lxml().SubElement(sf, _qn("a:srgbClr")); cl.set("val", b["color"].upper()); _alpha(sf, b["alpha"])
            else:
                ln.set("w", "0"); _lxml().SubElement(ln, _qn("a:noFill"))
            tcPr.insert(k, ln)
    _name(gf, f"dk-table:{tid}" if tid else "dk-table")


def _mix(a: str, b: str, t: float) -> str:
    ca, cb = [int(a[i:i + 2], 16) for i in (0, 2, 4)], [int(b[i:i + 2], 16) for i in (0, 2, 4)]
    return "".join(f"{round(x + (y - x) * t):02X}" for x, y in zip(ca, cb))


def _dec_of(x) -> int:
    t = repr(float(x)).rstrip("0")
    return len(t.split(".")[1]) if "." in t else 0


def number_format(decimals: int, unit: str = "") -> str:
    """Excel 数字格式：千分位、固定小数位（与 chart.js 的 decimals 同一来源）、负号 −。不再用 `#,##0.##`（整数会显示成 `40.`）。"""
    pos = "#,##0" + ("." + "0" * int(decimals) if decimals else "") + (f'"{unit}"' if unit else "")
    return f'{pos};"−"{pos}'


def _add_chart(slide, n: dict) -> None:
    """原生图表。颜色、图例、数据标签、轴起点全部取自浏览器侧 chart.js 的解析结果（唯一实现），这里不复算。"""
    from pptx.chart.data import CategoryChartData
    from pptx.dml.color import RGBColor
    from pptx.enum.chart import XL_CHART_TYPE, XL_LEGEND_POSITION
    from pptx.util import Pt
    c, R = n["chart"], n["resolved"]
    cpt = chart_pt(n)                        # v38：原生图表文字 ≥ 14 pt，与 craft.md 一致（v37 为 10.5 pt，低于自身标准）
    d, kind = c["data"], R["kind"]
    ink = (R.get("ink") or "#000000").lstrip("#").upper()
    surface = (R.get("surface") or "#FFFFFF").lstrip("#").upper()
    cd = CategoryChartData(); cd.categories = [str(x) for x in d["categories"]]
    for s in d["series"]:
        cd.add_series(str(s["name"]), s["values"])
    stacked, horiz = bool(R.get("stacked")), bool(R.get("horizontal"))
    bar_t = (XL_CHART_TYPE.BAR_STACKED if horiz else XL_CHART_TYPE.COLUMN_STACKED) if stacked else (XL_CHART_TYPE.BAR_CLUSTERED if horiz else XL_CHART_TYPE.COLUMN_CLUSTERED)
    ct = {"bar": bar_t, "line": XL_CHART_TYPE.LINE_MARKERS,
          "area": XL_CHART_TYPE.AREA, "pie": XL_CHART_TYPE.PIE, "donut": XL_CHART_TYPE.DOUGHNUT}[kind]
    gf = slide.shapes.add_chart(ct, _emu(n["x"]), _emu(n["y"]), _emu(n["w"]), _emu(n["h"]), cd)
    ch = gf.chart
    ch.has_title = False
    ch.font.size = Pt(cpt); ch.font.color.rgb = RGBColor.from_string(ink)
    ch.has_legend = bool(R["legend"])           # legend_mode=direct 的直标在原生图表里回退为图例（resolved.native_diff 披露）
    if ch.has_legend:
        ch.legend.position = XL_LEGEND_POSITION.RIGHT; ch.legend.include_in_layout = False
        ch.legend.font.size = Pt(cpt); ch.legend.font.color.rgb = RGBColor.from_string(ink)
    plot = ch.plots[0]
    unit = R.get("unit") or ""
    plot.has_data_labels = bool(R["data_labels"])
    if plot.has_data_labels:
        dl = plot.data_labels
        dl.show_value = True
        dl.font.size = Pt(cpt); dl.font.color.rgb = RGBColor.from_string(ink)
        if R.get("label_mode") == "percent":     # 饼 / 环按占比显示：与 chart.js 的 label_mode 一致
            dl.show_value = False; dl.show_percentage = True
            dec = int(R.get("decimals", 0)); dl.number_format = "0" + ("." + "0" * dec if dec else "") + "%"
        else:
            dl.number_format = number_format(R.get("decimals", 0), unit)
        dl.number_format_is_linked = False
    if kind in ("pie", "donut"):
        fl = R["fills"][str(d["series"][0]["name"])]
        for i, cat in enumerate(d["categories"]):
            pt = plot.series[0].points[i]; pt.format.fill.solid(); pt.format.fill.fore_color.rgb = RGBColor.from_string(fl[i].lstrip("#"))
    else:
        for i, s in enumerate(d["series"]):
            fl = R["fills"][str(s["name"])]            # chart.js 的最终显示色（含 highlight 退让色）
            col = RGBColor.from_string(fl[0].lstrip("#"))
            ser = plot.series[i]
            if kind == "line":
                ser.format.line.color.rgb = col; ser.format.line.width = Pt(2.25); ser.smooth = False
                ser.marker.format.fill.solid(); ser.marker.format.fill.fore_color.rgb = col
            else:
                ser.format.fill.solid(); ser.format.fill.fore_color.rgb = col
                if kind == "bar" and len(set(fl)) > 1:     # 类别强调：逐点着色
                    for q, f in enumerate(fl):
                        pt = ser.points[q]; pt.format.fill.solid(); pt.format.fill.fore_color.rgb = RGBColor.from_string(f.lstrip("#"))
        if kind == "bar" and stacked:
            plot.overlap = 100
        va, ca = ch.value_axis, ch.category_axis
        if R.get("axis_min") is not None:
            va.minimum_scale = R["axis_min"]
        if R.get("axis_max") is not None:
            va.maximum_scale = R["axis_max"]
        if R.get("axis_step"):
            va.major_unit = R["axis_step"]
        va.tick_labels.number_format = number_format(max(0, _dec_of(R["axis_step"])) if R.get("axis_step") else 0); va.tick_labels.number_format_is_linked = False
        grid = RGBColor.from_string(_mix(surface, ink, 0.15))
        va.major_gridlines.format.line.color.rgb = grid
        for ax in (va, ca):
            ax.tick_labels.font.size = Pt(cpt); ax.tick_labels.font.color.rgb = RGBColor.from_string(ink)
            ax.format.line.color.rgb = grid
    cs = ch._chartSpace                      # 图表区/绘图区透明：背景由页面承担，保持空间连续
    etree = _lxml()
    sp = etree.Element(_qn("c:spPr")); etree.SubElement(sp, _qn("a:noFill")); ln = etree.SubElement(sp, _qn("a:ln")); etree.SubElement(ln, _qn("a:noFill"))
    tx = cs.find(_qn("c:txPr"))
    (tx.addprevious(sp) if tx is not None else cs.find(_qn("c:chart")).addnext(sp))
    _name(gf, "dk-chart")


def build_editable(meta: dict, docs: List[dict], rasters: Dict[Tuple[int, int], bytes], load_image: Callable[[str], bytes],
                   ea_font: Optional[str] = None) -> Tuple[bytes, Dict[str, Any]]:
    """可编辑 PPTX：文字、形状、线性渐变、图片、表格、图表为原生对象；无法原生的元素以局部图像进入，并写入 disclosures。
    docs = 每页 extract.js 输出；rasters[(slide_index, layer_id)] = browser 隔离截图的 PNG。"""
    prs, blank = _new_presentation()
    _TYPO.clear(); _TYPO.update({k: v for k, v in (meta.get("typography") or {}).items() if k in ("latin_serif", "latin_sans", "ea_serif", "ea_sans") and isinstance(v, str)})
    fonts: Dict[str, dict] = {}
    stats: List[Dict[str, Any]] = []
    for doc in docs:
        slide = prs.slides.add_slide(blank)
        cnt = {"text": 0, "shape": 0, "image": 0, "raster": 0, "table": 0, "chart": 0}
        tmin: List[float] = []
        tspecs: List[dict] = []
        cspecs: List[dict] = []
        for n in doc["nodes"]:
            k = n["kind"]
            if k == "shape":
                _add_shape(slide, n)
            elif k == "text":
                _add_text(slide, n, fonts, ea_font)
            elif k == "image":
                _add_picture(slide, load_image(n["src"]), n, "dk-image", n["crop"], n.get("alpha", 1), n.get("alt", ""))
            elif k == "raster":
                _add_picture(slide, rasters[(doc["index"], n["layer_id"])], n, f"dk-raster:{n['reason']}")
            elif k == "table":
                tid = table_id(doc["index"], len(tspecs)); tspecs.append(table_spec(n, tid, ea_font))
                _add_table(slide, n, fonts, ea_font, tid)
                tpx = [r["size_px"] for c in n["cells"] for para in c["paragraphs"] for r in para["runs"] if not r.get("br") and str(r.get("t", "")).strip()]
                if tpx:
                    tmin.append(round(min(tpx) * 0.75, 2))
            elif k == "chart":
                _add_chart(slide, n)
                cd_ = n["chart"]["data"]; cspecs.append({"categories": [str(x) for x in cd_["categories"]], "series": [{"name": str(x["name"]), "values": x["values"]} for x in cd_["series"]]})
            cnt[k] += 1
        if doc.get("notes"):
            slide.notes_slide.notes_text_frame.text = doc["notes"]
        stats.append({"slide": doc["index"] + 1, "title": doc.get("title", ""), **cnt, **({"table_min_pt": min(tmin)} if tmin else {}), "tables": tspecs, "charts": cspecs})
    return finalize(prs, meta), {"slides": stats, "fonts": sorted(fonts.values(), key=lambda f: f["css"])}


def build_image_pptx(meta: dict, pngs: List[bytes], notes: List[str]) -> bytes:
    """图像型 PPTX：每页一张全幅 PNG（1280×720 的整数倍，2× = 2560×1440）。不放文字、不留白边、不裁切。"""
    prs, blank = _new_presentation()
    for png, note in zip(pngs, notes):
        slide = prs.slides.add_slide(blank)
        pic = slide.shapes.add_picture(io.BytesIO(png), 0, 0, SLIDE_CX, SLIDE_CY)
        _name(pic, "dk-page-image")
        if note:
            slide.notes_slide.notes_text_frame.text = note
    return finalize(prs, meta)


def _epoch() -> "datetime":
    import datetime as dt
    e = os.environ.get("SOURCE_DATE_EPOCH")
    return dt.datetime.fromtimestamp(int(e), dt.timezone.utc).replace(tzinfo=None) if e else dt.datetime.now(dt.timezone.utc).replace(tzinfo=None, microsecond=0)


def finalize(prs, meta: dict) -> bytes:
    """写核心属性，并修正 python-pptx 模板遗留：sldSz 的 type="screen4x3"、app.xml 的 4:3 描述。"""
    cp = prs.core_properties
    cp.title = str(meta.get("title") or "Untitled"); cp.author = "PPT Visual Art Director"; cp.created = cp.modified = _epoch()
    cp.last_modified_by = "PPT Visual Art Director"; cp.revision = 1
    buf = io.BytesIO(); prs.save(buf)
    out = io.BytesIO()
    app = ('<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<Properties xmlns="http://schemas.openxmlformats.org/officeDocument/2006/extended-properties">'
           f'<Application>PPT Visual Art Director {__version__}</Application><PresentationFormat>Widescreen 16:9</PresentationFormat><Slides>{len(prs.slides)}</Slides></Properties>')
    with zipfile.ZipFile(io.BytesIO(buf.getvalue())) as zin, zipfile.ZipFile(out, "w", zipfile.ZIP_DEFLATED) as zout:
        for item in zin.infolist():
            data = zin.read(item.filename)
            if item.filename == "ppt/presentation.xml":
                s = data.decode("utf-8")
                s = re.sub(r"(<p:sldSz\b[^>]*?)\s+type=\"[^\"]*\"", r"\1", s)
                data = s.encode("utf-8")
            elif item.filename == "docProps/app.xml":
                data = app.encode("utf-8")
            zi = zipfile.ZipInfo(item.filename, date_time=(1980, 1, 1, 0, 0, 0)); zi.compress_type = zipfile.ZIP_DEFLATED; zi.external_attr = 0o600 << 16
            zout.writestr(zi, data)
    return out.getvalue()


# ───────────────────────────── 5. 文件完整性验证 ─────────────────────────────

def _natural_key(name: str) -> List[Any]:
    """自然数值排序键：slide2 < slide10（v39 的字典序会把 slide10 排在 slide2 之前）。"""
    return [int(t) if t.isdigit() else t for t in re.split(r"(\d+)", name)]


def slide_parts_in_order(z: "zipfile.ZipFile") -> List[str]:
    """按演示文稿的真实页序（presentation.xml 的 sldIdLst → rels）返回 slide 部件；任何异常回退到自然数值排序。
    页面顺序由 sldIdLst 决定而不是文件名——文件名只是部件名。"""
    from lxml import etree
    names = set(z.namelist())
    fallback = sorted((n for n in names if re.fullmatch(r"ppt/slides/slide\d+\.xml", n)), key=_natural_key)
    try:
        pres = etree.fromstring(z.read("ppt/presentation.xml"))
        rels = etree.fromstring(z.read("ppt/_rels/presentation.xml.rels"))
        tgt = {r.get("Id"): r.get("Target") for r in rels}
        rid_attr = "{http://schemas.openxmlformats.org/officeDocument/2006/relationships}id"
        out = []
        for sid in pres.iter("{http://schemas.openxmlformats.org/presentationml/2006/main}sldId"):
            t = tgt.get(sid.get(rid_attr))
            if not t:
                return fallback
            out.append(t.lstrip("/") if t.startswith("/") else os.path.normpath(os.path.join("ppt", t)).replace("\\", "/"))
        return out if sorted(out) == sorted(fallback) else fallback
    except Exception:
        return fallback


def verify_png(png: bytes, scope: str = "") -> List[Finding]:
    from PIL import Image
    im = Image.open(io.BytesIO(png)); im.load()
    w, h = im.size
    f: List[Finding] = []
    if w * 9 != h * 16:
        f.append(Finding("E-CANVAS", "BLOCK", f"截图 {w}×{h} 不是精确 16:9", scope))
    if w % CANVAS_W or h % CANVAS_H:
        f.append(Finding("E-CANVAS", "BLOCK", f"截图 {w}×{h} 不是 1280×720 的整数倍（缩放会引入重采样）", scope))
    return f or [Finding("CANVAS-PNG", "PASS", f"{w}×{h} = 16:9", scope)]


def readback_tables(root, slide_index: int, specs: List[dict]) -> Tuple[List[Finding], Dict[str, int]]:
    """逐表 / 逐格 / 逐 run 回读 OOXML，与 table_spec（HTML 期望）比较。错误定位到 slide · table id · cell r/c · run 序号 · 字段。"""
    A = "{http://schemas.openxmlformats.org/drawingml/2006/main}"
    P_ = "{http://schemas.openxmlformats.org/presentationml/2006/main}"
    out: List[Finding] = []
    st = {"tables": 0, "cells": 0, "runs": 0, "mismatches": 0}
    sc = f"slide {slide_index + 1}"
    frames_ = {e.find(f".//{P_}cNvPr").get("name"): e for e in root.iter(f"{P_}graphicFrame")}
    names = {k.split(":", 1)[1] for k in frames_ if k.startswith("dk-table:")}
    for spec in specs:
        st["tables"] += 1
        gf = frames_.get(f"dk-table:{spec['id']}")
        if gf is None:
            st["mismatches"] += 1
            out.append(Finding("E-TABLE-CELL", "BLOCK", f"table {spec['id']}：PPTX 中找不到对应的原生表格对象（dk-table:{spec['id']}）", sc)); continue
        trs = gf.findall(f".//{A}tr")
        grid = [tr.findall(f"{A}tc") for tr in trs]
        if len(grid) != spec["rows"] or any(len(r) != spec["cols"] for r in grid):
            st["mismatches"] += 1
            out.append(Finding("E-TABLE-CELL", "BLOCK", f"table {spec['id']}：网格 HTML {spec['rows']}×{spec['cols']} ≠ PPTX {len(grid)}×{len(grid[0]) if grid else 0}", sc))
            continue
        for cs_ in spec["cells"]:
            st["cells"] += 1
            r, c = cs_["r"], cs_["c"]
            if not (0 <= r < spec["rows"] and 0 <= c < spec["cols"]):
                continue
            tc = grid[r][c]; where = f"{sc} · table {spec['id']} · cell r{r}c{c}"
            errs: List[str] = []
            if cs_["cs"] > 1 and tc.get("gridSpan") != str(cs_["cs"]):
                errs.append(f"gridSpan HTML {cs_['cs']} ≠ PPTX {tc.get('gridSpan')}")
            if cs_["rs"] > 1 and tc.get("rowSpan") != str(cs_["rs"]):
                errs.append(f"rowSpan HTML {cs_['rs']} ≠ PPTX {tc.get('rowSpan')}")
            runs = [rr for p_ in tc.findall(f".//{A}p") for rr in p_.findall(f"{A}r")]
            if len(runs) != len(cs_["runs"]):
                errs.append(f"文本 run 数 HTML {len(cs_['runs'])} ≠ PPTX {len(runs)}")
            for k, (er, rr) in enumerate(zip(cs_["runs"], runs)):
                st["runs"] += 1
                rp = rr.find(f"{A}rPr"); t = rr.findtext(f"{A}t") or ""
                bits: List[str] = []
                if t != er["t"]:
                    bits.append(f"text {er['t']!r}→{t!r}")
                sz = int(rp.get("sz")) / 100 if rp is not None and rp.get("sz") else None
                if sz is None or abs(sz - er["pt"]) > 0.06:
                    bits.append(f"size HTML {er['pt']} pt ≠ PPTX {sz} pt")
                col = rp.find(f"{A}solidFill/{A}srgbClr") if rp is not None else None
                if col is None or (col.get("val") or "").upper() != er["color"]:
                    bits.append(f"color HTML #{er['color']} ≠ PPTX #{(col.get('val') if col is not None else None)}")
                if (rp is not None and rp.get("b") == "1") != er["bold"]:
                    bits.append(f"bold HTML {er['bold']} ≠ PPTX {rp.get('b') if rp is not None else None}")
                la = rp.find(f"{A}latin") if rp is not None else None; ea = rp.find(f"{A}ea") if rp is not None else None
                if la is None or la.get("typeface") != er["latin"]:
                    bits.append(f"latin font {er['latin']!r}→{la.get('typeface') if la is not None else None!r}")
                if ea is None or ea.get("typeface") != er["ea"]:
                    bits.append(f"ea font {er['ea']!r}→{ea.get('typeface') if ea is not None else None!r}")
                if bits:
                    errs.append(f"run {k}：" + "；".join(bits))
            tcpr = tc.find(f"{A}tcPr"); sf = tcpr.find(f"{A}solidFill") if tcpr is not None else None
            if cs_["fill"]:
                clr = sf.find(f"{A}srgbClr") if sf is not None else None
                if clr is None or (clr.get("val") or "").upper() != cs_["fill"]["color"]:
                    errs.append(f"fill HTML #{cs_['fill']['color']} ≠ PPTX #{clr.get('val') if clr is not None else None}")
                else:
                    al = clr.find(f"{A}alpha"); got = int(al.get("val")) / 1000 / 100 if al is not None else 1.0
                    if abs(got - cs_["fill"]["alpha"]) > 0.011:
                        errs.append(f"fill alpha HTML {cs_['fill']['alpha']} ≠ PPTX {got}")
            elif sf is not None:
                errs.append("HTML 单元格无填充，PPTX 却有 solidFill")
            for e in errs:
                st["mismatches"] += 1
                out.append(Finding("E-TABLE-CELL", "BLOCK", f"{e}", where))
    stray = names - {sp["id"] for sp in specs}
    for sid in sorted(stray):
        st["mismatches"] += 1
        out.append(Finding("E-TABLE-CELL", "BLOCK", f"table {sid}：PPTX 里有 HTML 提取表中不存在的表格对象", sc))
    return out[:40], st


def verify_pptx(data: bytes, mode: str, expected_slides: int, stats: Optional[List[dict]] = None) -> List[Finding]:
    """结构验证（不等于 PowerPoint 实机验证——后者永远是 UNVERIFIED，除非提供实机渲染证据）。
    mode = editable | image。"""
    from lxml import etree
    from PIL import Image
    f: List[Finding] = []
    try:
        z = zipfile.ZipFile(io.BytesIO(data))
    except zipfile.BadZipFile as e:
        return [Finding("E-OOXML", "BLOCK", f"不是合法 zip：{e}", "pptx")]
    bad = z.testzip()
    if bad:
        return [Finding("E-OOXML", "BLOCK", f"zip 条目损坏：{bad}", "pptx")]
    names = set(z.namelist())
    for nm in names:
        if nm.endswith((".xml", ".rels")):
            try:
                etree.fromstring(z.read(nm))
            except etree.XMLSyntaxError as e:
                f.append(Finding("E-OOXML", "BLOCK", f"{nm} 不是良构 XML：{e}", "pptx"))
    for nm in [n for n in names if n.endswith(".rels")]:
        base = os.path.dirname(os.path.dirname(nm))
        for rel in etree.fromstring(z.read(nm)):
            if rel.get("TargetMode") == "External":
                continue
            t = rel.get("Target")
            p = os.path.normpath(os.path.join(base, t)).replace("\\", "/") if not t.startswith("/") else t.lstrip("/")
            if p not in names:
                f.append(Finding("E-OOXML", "BLOCK", f"{nm} 指向不存在的部件 {t}", "pptx"))
    pres = z.read("ppt/presentation.xml").decode("utf-8")
    m = re.search(r"<p:sldSz\b([^>]*)/>", pres)
    cx, cy = (int(re.search(rf'\b{a}="(\d+)"', m.group(1))[1]) for a in ("cx", "cy")) if m else (0, 0)
    if (cx, cy) != (SLIDE_CX, SLIDE_CY) or "type=" in (m.group(1) if m else ""):
        f.append(Finding("E-CANVAS", "BLOCK", f"sldSz = {cx}×{cy}{' 含 type 属性' if m and 'type=' in m.group(1) else ''}，契约为 {SLIDE_CX}×{SLIDE_CY} 且无 4:3/自定义 type", "pptx"))
    else:
        f.append(Finding("CANVAS-PPTX", "PASS", f"sldSz {cx}×{cy} EMU = 16:9", "pptx"))
    if "4x3" in z.read("docProps/app.xml").decode("utf-8", "ignore") or "4:3" in z.read("docProps/app.xml").decode("utf-8", "ignore"):
        f.append(Finding("E-CANVAS", "BLOCK", "docProps/app.xml 仍含 4:3 描述", "pptx"))
    slides = slide_parts_in_order(z)
    if len(slides) != expected_slides:
        f.append(Finding("E-PAGES", "BLOCK", f"页数 {len(slides)} ≠ HTML 页数 {expected_slides}", "pptx"))
    ns = {"a": "http://schemas.openxmlformats.org/drawingml/2006/main", "p": "http://schemas.openxmlformats.org/presentationml/2006/main"}
    tb_total: Dict[str, int] = {}
    for i, sn in enumerate(slides):
        root = etree.fromstring(z.read(sn)); sc = f"slide {i + 1}"
        names_ = [e.get("name", "") for e in root.iter("{%s}cNvPr" % ns["p"])]
        pics = root.findall(".//p:pic", ns)
        texts = [t for t in root.iter("{%s}t" % ns["a"]) if (t.text or "").strip()]
        if mode == "image":
            if len(pics) != 1 or texts:
                f.append(Finding("E-IMAGE", "BLOCK", f"图像型页应恰为 1 张全幅图且无文字对象：pics={len(pics)} text={len(texts)}", sc)); continue
            off, ext = pics[0].find(".//a:off", ns), pics[0].find(".//a:ext", ns)
            if (int(off.get("x")), int(off.get("y")), int(ext.get("cx")), int(ext.get("cy"))) != (0, 0, SLIDE_CX, SLIDE_CY) or pics[0].find(".//a:srcRect", ns) is not None:
                f.append(Finding("E-IMAGE", "BLOCK", "全幅图未精确铺满（有偏移、缩放或裁切）", sc))
            rid = pics[0].find(".//a:blip", ns).get("{http://schemas.openxmlformats.org/officeDocument/2006/relationships}embed")
            rel = etree.fromstring(z.read(f"ppt/slides/_rels/{os.path.basename(sn)}.rels"))
            tgt = next(r.get("Target") for r in rel if r.get("Id") == rid)
            img = z.read(os.path.normpath(os.path.join("ppt/slides", tgt)).replace("\\", "/"))
            im = Image.open(io.BytesIO(img)); im.load()
            if im.size[0] < MIN_IMAGE_PX[0] or im.size[1] < MIN_IMAGE_PX[1] or im.size[0] * 9 != im.size[1] * 16:
                f.append(Finding("E-IMAGE", "BLOCK", f"页面图 {im.size[0]}×{im.size[1]}，要求 ≥{MIN_IMAGE_PX[0]}×{MIN_IMAGE_PX[1]} 且精确 16:9", sc))
        else:
            native = sum(1 for n in names_ if n.startswith(("dk-text", "dk-shape", "dk-table", "dk-chart", "dk-image")))
            full = [p for p in pics if (e := p.find(".//a:ext", ns)) is not None and int(e.get("cx")) >= SLIDE_CX * 0.97 and int(e.get("cy")) >= SLIDE_CY * 0.97]
            if full and native == 0 and not (stats and stats[i].get("raster") and not stats[i].get("text")):
                f.append(Finding("E-FAKE-EDITABLE", "BLOCK", "整页单图冒充可编辑页", sc))
            if full and any(n.startswith("dk-page-image") for n in names_):
                f.append(Finding("E-FAKE-EDITABLE", "BLOCK", "可编辑 PPTX 含整页图片", sc))
            # v41：表格回读——逐表、逐单元格、逐文本 run 与 HTML 期望比较（v40 只比较整页最小字号这一个汇总值，单格漂移会被掩盖）
            tf, tstat = readback_tables(root, i, (stats[i].get("tables") if stats and i < len(stats) else None) or [])
            f += tf
            tb_total = {k: tb_total.get(k, 0) + v for k, v in tstat.items()}
    if mode == "editable":
        total = {k: sum(s.get(k, 0) for s in (stats or [])) for k in ("text", "shape", "image", "raster", "table", "chart")}
        f.append(Finding("EDITABLE-OBJECTS", "PASS" if total["text"] + total["shape"] + total["table"] + total["chart"] > 0 else "BLOCK",
                         f"原生对象 text={total['text']} shape={total['shape']} table={total['table']} chart={total['chart']} image={total['image']}；局部图像 raster={total['raster']}", "pptx", total))
    if mode == "editable" and tb_total.get("tables"):
        bad_n = tb_total.get("mismatches", 0)
        f.append(Finding("TABLE-READBACK", "BLOCK" if bad_n else "PASS", f"OOXML 回读：{tb_total['tables']} 张表 / {tb_total['cells']} 个单元格 / {tb_total['runs']} 个文本 run 与 HTML 提取逐项比较，不一致 {bad_n} 处", "pptx", dict(tb_total)))
    if mode == "editable" and stats and any(s_.get("chart") for s_ in stats):
        try:
            n_ch, n_pt, bad_c = readback_charts(data, stats)
            f.append(Finding("CHART-READBACK", "BLOCK" if bad_c else "PASS", f"OOXML 回读：{n_ch} 张原生图表 / {n_pt} 个数据点与 chart_spec 逐项比较，不一致 {len(bad_c)} 处" + (f"：{'；'.join(bad_c[:5])}" if bad_c else ""), "pptx", {"charts": n_ch, "points": n_pt, "mismatches": len(bad_c)}))
        except Exception as e:      # noqa: BLE001 —— 回读本身失败 = 证据不足，不是通过
            f.append(Finding("CHART-READBACK", "UNVERIFIED", f"图表回读失败：{type(e).__name__}: {e}", "pptx"))
    if not blocked(f):
        f.append(Finding("OOXML-STRUCTURE", "PASS", f"{len(slides)} 页，zip/XML/关系完整", "pptx"))
    f.append(Finding("POWERPOINT-RENDER", "UNVERIFIED", "未在 Microsoft PowerPoint 实机打开验证（其他软件的结果不能替代）", "pptx"))
    return f


def readback_charts(data: bytes, stats: Optional[List[dict]]) -> Tuple[int, int, List[str]]:
    """图表回读（与表格回读同构）：从成品 PPTX 的原生图表读回类别、系列名与数值，和 HTML 解析前的 chart_spec 逐项比较；缺失值 null 必须读回为空单元格而不是 0。
    返回 (图表数, 数值点数, 不一致清单)。比较的是数据，不是外观；外观差异由 native_diff 披露。"""
    from pptx import Presentation
    prs = Presentation(io.BytesIO(data)); n_ch = n_pt = 0; bad: List[str] = []
    for i, slide in enumerate(prs.slides):
        want = ((stats[i].get("charts") if stats and i < len(stats) else None) or [])
        got = [sh.chart for sh in slide.shapes if getattr(sh, "has_chart", False) and sh.has_chart]
        if len(got) != len(want):
            bad.append(f"slide {i + 1}: 图表数 {len(got)} ≠ 期望 {len(want)}"); continue
        for q, (ch, sp) in enumerate(zip(got, want)):
            n_ch += 1; pl = ch.plots[0]
            if [str(x) for x in pl.categories] != sp["categories"]:
                bad.append(f"slide {i + 1} chart {q + 1}: 类别不一致")
            if [str(x.name) for x in pl.series] != [x["name"] for x in sp["series"]]:
                bad.append(f"slide {i + 1} chart {q + 1}: 系列名不一致"); continue
            for se, ws in zip(pl.series, sp["series"]):
                for k_, (a, b) in enumerate(zip(se.values, ws["values"])):
                    n_pt += 1
                    if (a is None) != (b is None) or (a is not None and abs(a - b) > 1e-9 * max(1.0, abs(b))):
                        bad.append(f"slide {i + 1} chart {q + 1} 「{ws['name']}」#{k_ + 1}: {a!r} ≠ {b!r}")
                if len(se.values) != len(ws["values"]):
                    bad.append(f"slide {i + 1} chart {q + 1} 「{ws['name']}」: 点数 {len(se.values)} ≠ {len(ws['values'])}")
    return n_ch, n_pt, bad


def pin_pdf_dates(data: bytes) -> bytes:
    """设置了 SOURCE_DATE_EPOCH 时，把 Chromium 写入 Info 字典的 CreationDate/ModDate 改成该时间（等长替换，xref 偏移不变）。
    不设置则原样返回。v32 的“重复导出一致性”对 PDF 不成立：每次导出 PDF 都带当前时间。"""
    e = os.environ.get("SOURCE_DATE_EPOCH")
    if not e:
        return data
    import datetime as dt
    stamp = dt.datetime.fromtimestamp(int(e), dt.timezone.utc).strftime("%Y%m%d%H%M%S").encode()
    return re.sub(rb"(/(?:CreationDate|ModDate) \(D:)\d{14}", rb"\g<1>" + stamp, data)


def verify_pdf(data: bytes, expected_pages: int, titles: List[str]) -> List[Finding]:
    """页数、页面尺寸（960×540 pt = 1280×720 px）、文字可搜索、整页栅格检测。"""
    from pypdf import PdfReader
    f: List[Finding] = []
    r = PdfReader(io.BytesIO(data))
    n = len(r.pages)
    f.append(Finding("PDF-PAGES", "PASS" if n == expected_pages else "BLOCK", f"PDF {n} 页，HTML {expected_pages} 页", "pdf"))
    sizes = {(round(float(p.mediabox.width), 1), round(float(p.mediabox.height), 1)) for p in r.pages}
    ok = all(abs(w - PDF_W_PT) < 0.6 and abs(h - PDF_H_PT) < 0.6 for w, h in sizes)
    f.append(Finding("CANVAS-PDF", "PASS" if ok else "BLOCK", f"页面尺寸 {sorted(sizes)} pt；契约 {PDF_W_PT:g}×{PDF_H_PT:g} pt = 16:9", "pdf"))
    chars, rastered, missing = 0, [], []
    # Chromium 对 OTF/CFF 中文字体常把「角、走、同」写成康熙部首（U+2F00–2FDF）；NFKC 归一后才能按常规汉字检索，见 ops.md「PDF 文字」
    norm = lambda s: re.sub(r"\s+", "", unicodedata.normalize("NFKC", s or ""))
    radicals = 0
    for i, p in enumerate(r.pages):
        txt = p.extract_text() or ""; chars += len(norm(txt)); radicals += len(re.findall(r"[\u2e80-\u2fdf]", txt))
        area = float(p.mediabox.width) * float(p.mediabox.height)
        try:
            for img in p.images:
                from PIL import Image
                w, h = Image.open(io.BytesIO(img.data)).size
                if w * h >= 1280 * 720 * 0.9 and not norm(txt):
                    rastered.append(i + 1)
        except Exception:      # noqa: BLE001 —— 图像流无法解码不阻断，但文字检查仍然生效
            pass
        if i < len(titles) and titles[i]:
            pat = "".join(f"(?:{re.escape(c)}|[\u2e80-\u2fdf])" if _CJK_RE.match(c) else re.escape(c) for c in norm(titles[i])[:12])
            if not re.search(pat, norm(txt)):
                missing.append(i + 1)
    f.append(Finding("PDF-TEXT", "PASS" if chars and not missing else "BLOCK", f"可提取文字 {chars} 字符；页标题检索缺失页：{missing or '无'}", "pdf"))
    if radicals:
        f.append(Finding("W-PDF-RADICALS", "NOTE", f"PDF 文字层含 {radicals} 个康熙部首字符（视觉正确；按字面检索需 NFKC 归一，换用 TTF 字体可避免）", "pdf"))
    f.append(Finding("PDF-VECTOR", "PASS" if not rastered else "BLOCK", f"整页位图页：{rastered or '无'}（有文字层且无整页图 = 未整页栅格化）", "pdf"))
    return f


def render_pdf_pages(data: bytes, width_px: int = CANVAS_W) -> List[bytes]:
    """用 PDFium（独立于 Chromium 打印管线的渲染器）把 PDF 每页渲成 PNG，用于与 HTML 截图做一致性对照。"""
    import pypdfium2 as pdfium
    pdf = pdfium.PdfDocument(data)
    out = []
    for page in pdf:
        bmp = page.render(scale=width_px / page.get_width())
        buf = io.BytesIO(); bmp.to_pil().convert("RGB").save(buf, "PNG"); out.append(buf.getvalue())
    return out


def diff_score(a_png: bytes, b_png: bytes) -> float:
    """两张图缩放到同一尺寸后的平均绝对差（0–255）。用于 HTML 截图 vs PDF 渲染的一致性证据。"""
    from PIL import Image, ImageChops, ImageStat
    a = Image.open(io.BytesIO(a_png)).convert("RGB"); b = Image.open(io.BytesIO(b_png)).convert("RGB")
    b = b.resize(a.size, Image.LANCZOS) if b.size != a.size else b
    return float(sum(ImageStat.Stat(ImageChops.difference(a, b)).mean) / 3)


def pptx_media_hashes(data: bytes) -> List[str]:
    import hashlib
    z = zipfile.ZipFile(io.BytesIO(data))
    return [hashlib.sha256(z.read(n)).hexdigest() for n in sorted(z.namelist()) if n.startswith("ppt/media/")]
