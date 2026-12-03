from __future__ import annotations

# ===== merged from ooxml.py =====
#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""OOXML 低层写入：填充、渐变、描边、圆角、双色调、run 属性。供 compile 与 charts 使用。"""


from typing import Any, Dict, Optional

from lxml import etree

from .core import Box, LIMITS, PT_EMU, corner_adj

DASH = {"solid": "solid", "dash": "dash", "dot": "sysDot", "dash_dot": "dashDot", "long_dash": "lgDash"}   # 虚线映射唯一出处


# a:blip 里排在 duotone 之后的元素（ECMA-376 CT_Blip 的 EG_ColorTransform 次序）。
_BLIP_AFTER_DUOTONE = ("fillOverlay", "grayscale", "hsl", "lum", "tint")

# ---------------------------------------------------------------- 绘图底件


def strip_style(shape) -> None:
    """删掉 p:style：主题的 effectRef 会带来投影，LibreOffice 与 PowerPoint 表现还不一致。
    形状的填充与描边全部由 plan 显式给出，不需要主题引用。"""
    style = shape._element.find(qn("p:style"))
    if style is not None:
        shape._element.remove(style)

def _alpha_on(color_node, alpha: float) -> None:
    for old in color_node.findall(qn("a:alpha")):
        color_node.remove(old)
    etree.SubElement(color_node, qn("a:alpha")).set("val", str(int(round(alpha * 100000))))

def apply_fill_alpha(shape, alpha: float) -> None:
    solid = shape.fill._xPr.find(qn("a:solidFill"))
    if solid is None:
        return
    _alpha_on(solid[0], alpha)

def apply_gradient(shape, grad: Dict[str, Any]) -> None:
    """两停线性渐变：两端各自可声明透明度。用于压图蒙版、光带与大面积色场过渡。"""
    from pptx.dml.color import RGBColor

    shape.fill.gradient()
    grad_fill = shape.fill._xPr.find(qn("a:gradFill"))
    gsLst = grad_fill.find(qn("a:gsLst"))
    while len(gsLst) > 2:  # 默认模板偶尔给三停，删掉多余的那端
        gsLst.remove(gsLst[-1])
    stops = list(shape.fill.gradient_stops)
    stops[0].position = 0.0
    stops[0].color.rgb = RGBColor.from_string(str(grad["from"]).lstrip("#").upper())
    stops[1].position = 1.0
    stops[1].color.rgb = RGBColor.from_string(str(grad["to"]).lstrip("#").upper())
    for i, key in enumerate(("from_alpha", "to_alpha")):
        if grad.get(key) is not None:
            clr = gsLst[i].find(qn("a:srgbClr"))
            if clr is not None:
                _alpha_on(clr, float(grad[key]))
    if grad.get("stops"):  # ≥3 色：重建完整 gsLst
        for gs in list(gsLst):
            gsLst.remove(gs)
        for st in grad["stops"]:
            gs = etree.SubElement(gsLst, qn("a:gs"))
            gs.set("pos", str(int(round(float(st["pos"]) * 100000))))
            clr = etree.SubElement(gs, qn("a:srgbClr"))
            clr.set("val", str(st["color"]).lstrip("#").upper())
            if st.get("alpha") is not None:
                _alpha_on(clr, float(st["alpha"]))
    for old in grad_fill.findall(qn("a:lin")):
        grad_fill.remove(old)
    lin = etree.Element(qn("a:lin"))
    lin.set("ang", str(int(round((float(grad.get("angle", 0)) % 360) * 60000))))
    lin.set("scaled", "0")
    grad_fill.insert(1, lin)

def apply_shadow(shape, sh: Dict[str, Any]) -> None:
    """单层外阴影 → a:effectLst/a:outerShdw（blur/dist 单位 pt → EMU）。"""
    spPr = shape._element.spPr
    eff = spPr.find(qn("a:effectLst"))
    if eff is None:
        eff = etree.SubElement(spPr, qn("a:effectLst"))
    for old in eff.findall(qn("a:outerShdw")):
        eff.remove(old)
    o = etree.SubElement(eff, qn("a:outerShdw"))
    for k, v in (("blurRad", sh["blur_pt"] * PT_EMU), ("dist", sh["dist_pt"] * PT_EMU), ("dir", sh["dir"] * 60000)):
        o.set(k, str(int(round(v))))
    o.set("algn", "ctr")
    o.set("rotWithShape", "0")
    clr = etree.SubElement(o, qn("a:srgbClr"))
    clr.set("val", str(sh["color"]).lstrip("#").upper())
    if sh.get("alpha") is not None:
        _alpha_on(clr, float(sh["alpha"]))


def set_corner_radius(shape, radius_in: float, box: Box) -> None:
    """默认 16.7% 常常过圆或过方；圆角半径按英寸声明，按短边换算后写入 adj。"""
    adj = corner_adj(radius_in, box[2], box[3])
    prst = shape._element.spPr.find(qn("a:prstGeom"))
    if prst is None:
        return
    for old in prst.findall(qn("a:avLst")):
        prst.remove(old)
    av = etree.SubElement(prst, qn("a:avLst"))
    gd = etree.SubElement(av, qn("a:gd"))
    gd.set("name", "adj")
    gd.set("fmla", f"val {adj}")

def apply_duotone(pic, duo: Dict[str, Any]) -> None:
    """把图压进整稿色域：暗部→一个色、亮部→另一个色。原生可编辑，随时可摘。

    a:blip 的子元素有固定次序（alphaModFix 在 duotone 之前）。插错位置时 PowerPoint
    多数情况仍能开，但严格校验器会报错——顺序由这里统一负责。
    """
    blip = pic._element.blipFill.find(qn("a:blip"))
    if blip is None:
        return
    for old in blip.findall(qn("a:duotone")):
        blip.remove(old)
    node = etree.Element(qn("a:duotone"))
    for key in ("dark", "light"):
        clr = etree.SubElement(node, qn("a:srgbClr"))
        clr.set("val", str(duo[key]).lstrip("#").upper())
    for i, child in enumerate(blip):
        local = etree.QName(child).localname
        if local in _BLIP_AFTER_DUOTONE:
            blip.insert(i, node)
            return
    blip.append(node)

def apply_stroke(shape, stroke: Optional[Dict[str, Any]], arrow: str = "none") -> None:
    from pptx.util import Pt
    from pptx.dml.color import RGBColor

    if not stroke:
        shape.line.fill.background()
        return
    shape.line.color.rgb = RGBColor.from_string(str(stroke["color"]).lstrip("#").upper())
    shape.line.width = Pt(float(stroke.get("width_pt") or LIMITS["geometry"]["stroke_default_pt"]))
    ln = shape.line._get_or_add_ln()
    if stroke.get("cap"):
        ln.set("cap", str(stroke["cap"]))
    if stroke.get("dash") and stroke["dash"] != "solid":
        for old in ln.findall(qn("a:prstDash")):
            ln.remove(old)
        etree.SubElement(ln, qn("a:prstDash")).set("val", DASH[str(stroke["dash"])])
    ends = {"end": ("tail",), "both": ("head", "tail")}.get(arrow, ())
    for side in ends:
        node = etree.SubElement(ln, qn(f"a:{side}End"))
        node.set("type", "triangle")
        node.set("w", "med")
        node.set("len", "med")

def ensure_family(font, family: str) -> None:
    """图表文字也要写东亚字体：只写 latin 时，中文会被渲染器换掉，整稿字族就断了。"""
    font.name = family
    rPr = getattr(font, "_rPr", None)
    if rPr is None:
        return
    for tag in ("a:ea", "a:cs"):
        node = rPr.find(qn(tag))
        if node is None:
            node = etree.SubElement(rPr, qn(tag))
        node.set("typeface", family)

def set_run_attrs(run, *, font: Optional[str] = None, font_ea: Optional[str] = None,
                  size: Optional[float] = None, color: Optional[str] = None,
                  bold: Optional[bool] = None, spacing: Optional[float] = None,
                  italic: Optional[bool] = None, alpha: Optional[float] = None) -> None:
    """只写已知属性；None 表示"不知道"，留空让目标文件继续继承。

    改稿通路的全部意义是"只改被点名的东西"。把继承值写成显式值，会把 44pt 的标题
    压成 18pt、把主题粗体改成常规，而保留核对仍然报 PASS——这是最坏的一种失败。
    """
    from pptx.util import Pt
    from pptx.dml.color import RGBColor

    font_obj = run.font
    if size is not None:
        font_obj.size = Pt(float(size))
    if bold is not None:
        font_obj.bold = bool(bold)
    if italic is not None:
        font_obj.italic = bool(italic)
    if font is not None:
        font_obj.name = font
    # 东亚/复杂文字字族只在**明确给出**时写。原稿 run 上本来没有 a:ea 时凭空补一个，
    # 等于把继承改成了显式值：样式其实没变，保留核对却会误报，目标机行为也变了。
    if font_ea is not None:
        rPr = run._r.get_or_add_rPr()
        for tag in ("a:ea", "a:cs"):
            node = rPr.find(qn(tag))
            if node is None:
                node = etree.SubElement(rPr, qn(tag))
            node.set("typeface", font_ea)
    if color is not None:
        font_obj.color.rgb = RGBColor.from_string(color.lstrip("#").upper())
    if alpha is not None and float(alpha) < 1 and color is not None:
        clr = run._r.get_or_add_rPr().find(qn("a:solidFill")).find(qn("a:srgbClr"))
        for old in clr.findall(qn("a:alpha")):
            clr.remove(old)
        etree.SubElement(clr, qn("a:alpha")).set("val", str(int(round(float(alpha) * 100000))))
    if spacing is not None:
        rPr = run._r.get_or_add_rPr()
        if spacing:
            rPr.set("spc", str(int(round(spacing * 100))))
        else:
            rPr.attrib.pop("spc", None)

def set_run_font(run, family: str, size: float, color: str, bold: bool, spacing: float = 0.0,
                 italic: bool = False, alpha: float = 1.0) -> None:
    """新建对象一律连东亚字族一起写：只写 latin 时中文会被渲染器换掉，整稿字族就断了。
    同时写 lang：缺省时中文在 PowerPoint 里被当成未标注语言，拼写检查满屏红线，断行规则也不稳。"""
    set_run_attrs(run, font=family, font_ea=family, size=size, color=color, bold=bold, spacing=spacing,
                  italic=italic, alpha=alpha)
    has_cjk = any("\u3400" <= ch <= "\u9fff" for ch in (run.text or ""))
    run._r.get_or_add_rPr().set("lang", "zh-CN" if has_cjk else "en-US")


def stable_xlsx(blob: bytes) -> bytes:
    """内嵌工作簿由 xlsxwriter 写出，zip 条目时间与 docProps/core.xml 的 created/modified 都是“此刻”，
    导致同一 plan 每次编译得到不同字节。把它们钉成固定值：相同输入 → 相同 PPTX（可复现）。"""
    import io
    import re
    import zipfile
    fixed = (2000, 1, 1, 0, 0, 0)
    out = io.BytesIO()
    with zipfile.ZipFile(io.BytesIO(blob)) as zin, zipfile.ZipFile(out, "w", zipfile.ZIP_DEFLATED) as zout:
        for item in zin.infolist():
            data = zin.read(item.filename)
            if item.filename == "docProps/core.xml":
                data = re.sub(rb"(<dcterms:(?:created|modified)[^>]*>)[^<]*", rb"\g<1>2000-01-01T00:00:00Z", data)
            info = zipfile.ZipInfo(item.filename, fixed)
            info.compress_type = zipfile.ZIP_DEFLATED
            info.external_attr = item.external_attr
            zout.writestr(info, data)
    return out.getvalue()


def app_props_xml(fmt: str, slides: int, notes: int = 0) -> bytes:
    """docProps/app.xml 最小件（python-pptx 模板遗留的是 On-screen Show (4:3)、0 页、Macintosh PowerPoint）。不声称由任何 Office 产品生成。"""
    return ('<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n'
            '<Properties xmlns="http://schemas.openxmlformats.org/officeDocument/2006/extended-properties" '
            'xmlns:vt="http://schemas.openxmlformats.org/officeDocument/2006/docPropsVTypes">'
            f'<TotalTime>0</TotalTime><Application>ppt-visual-art-director</Application>'
            f'<PresentationFormat>{fmt}</PresentationFormat><Slides>{slides}</Slides>'
            f'<Notes>{notes}</Notes><HiddenSlides>0</HiddenSlides></Properties>').encode("utf-8")


def stabilize_package(path, workbooks=None, replace=None) -> None:
    """把整个包里的 zip 条目时间钉成固定值，内嵌工作簿同样处理：相同输入 → 相同字节。
    只动 zip 元数据与工作簿时间戳，不改任何部件的 XML。
    `workbooks` 不为 None 时只重写其中列出的内嵌工作簿（改稿用：未点名图表的工作簿保持原字节）。
    `replace`：{部件名: 新字节}，在同一遍重写里替换部件（编译用，避免再多读写一遍整包）。"""
    import os
    import zipfile
    from pathlib import Path
    path = Path(path)
    tmp = path.with_name(path.name + ".stable")
    with zipfile.ZipFile(path) as zin, zipfile.ZipFile(tmp, "w", zipfile.ZIP_DEFLATED) as zout:
        for item in zin.infolist():
            replace = replace or {}
            if item.filename in replace:
                data = replace[item.filename]
            else:
                data = zin.read(item.filename)
                if (item.filename.startswith("ppt/embeddings/") and item.filename.endswith(".xlsx")
                        and (workbooks is None or item.filename in workbooks)):
                    data = stable_xlsx(data)
            info = zipfile.ZipInfo(item.filename, (2000, 1, 1, 0, 0, 0))
            info.compress_type = zipfile.ZIP_DEFLATED
            info.external_attr = item.external_attr
            zout.writestr(info, data)
    os.replace(tmp, path)

# ===== merged from package_security.py =====
# -*- coding: utf-8 -*-
"""XML 安全解析、OOXML 命名空间与成品 PPTX 包完整性 / 解压防护（zip bomb、XXE、孤立部件）。

由 model.py 按职责拆出（v28）；model.py 重新导出全部公开名，旧的 `from model import ...` 保持可用。
"""

import collections
import re
from pathlib import Path
from typing import Any, Dict, List, Tuple
from lxml import etree
from .core import LIMITS


# OOXML 命名空间。自己拼簇名而不用 pptx.oxml.ns.qn：那会把 pptx 提升为导入期依赖，
# 而本模块要先能在"只校验 plan"的场景下单独运行。
_NS = {
    "a": "http://schemas.openxmlformats.org/drawingml/2006/main",
    "p": "http://schemas.openxmlformats.org/presentationml/2006/main",
    "c": "http://schemas.openxmlformats.org/drawingml/2006/chart",
    "r": "http://schemas.openxmlformats.org/officeDocument/2006/relationships",
}

def qn(tag: str) -> str:
    prefix, local = tag.split(":")
    return "{%s}%s" % (_NS[prefix], local)

def ser_name(ser) -> str:
    """c:ser 的系列名（c:tx 下第一个 c:v；缺省为空串）。生成、独立审计与核验共用这一个读法。"""
    node = ser.find(qn("c:tx"))
    node = None if node is None else node.find(".//" + qn("c:v"))
    return node.text if node is not None and node.text else ""

# 解析来自外部的 PPTX 部件一律走这个解析器：不展开实体、不联网，防 XXE 与实体膨胀。
SAFE_PARSER = etree.XMLParser(resolve_entities=False, no_network=True, load_dtd=False, huge_tree=False)

def parse_xml(data: bytes):
    return etree.fromstring(data, SAFE_PARSER)

_XML_BAD = re.compile("[\x00-\x08\x0b\x0c\x0e-\x1f\ud800-\udfff\ufffe\uffff]")

def xml_illegal(node: Any, path: str = "") -> List[str]:
    """找出含 XML 1.0 非法字符的字符串路径（最多 5 条）。在载入期拦下，好过写包末段 E-RUNTIME 或写出 _x0001_ 乱码。"""
    if isinstance(node, str):
        return [path or "(根)"] if _XML_BAD.search(node) else []
    items = node.items() if isinstance(node, dict) else enumerate(node) if isinstance(node, list) else ()
    out: List[str] = []
    for k, v in items:
        out += xml_illegal(v, f"{path}/{k}" if path else str(k))
        if len(out) >= 5:
            break
    return out[:5]

PPTX_MAIN_CT = "application/vnd.openxmlformats-officedocument.presentationml.presentation.main+xml"

def _xml_part_problems(path, infos) -> List[str]:
    """逐个 XML 部件：禁止 DTD/实体声明（XXE、实体膨胀），且必须可被安全解析；否则在入口以 E-FORMAT 拦下，而不是在深处抛栈。"""
    import zipfile
    out: List[str] = []
    budget = LIMITS["package"]["max_xml_total_mb"] * 1024 * 1024   # 全包 XML 解压总预算：单件不大也可能有上万件
    with zipfile.ZipFile(path) as zf:
        for i in infos:
            if not i.filename.lower().endswith((".xml", ".rels")) or i.is_dir():
                continue
            if i.file_size > LIMITS["package"]["max_xml_part_mb"] * 1024 * 1024:  # OOXML 的 XML 部件远小于此；不把超大部件整块读进内存
                out.append(f"部件 {i.filename} 解压后超过 {LIMITS['package']['max_xml_part_mb']} MB，拒绝解析")
                continue
            budget -= i.file_size
            if budget < 0:
                out.append(f"XML 部件解压总量超过 {LIMITS['package']['max_xml_total_mb']} MB，停止解析")
                break
            data = zf.read(i)
            if b"<!DOCTYPE" in data or b"<!ENTITY" in data:
                out.append(f"部件 {i.filename} 含 DTD/实体声明，拒绝解析（OOXML 不使用）")
                continue
            try:
                root = parse_xml(data)
            except etree.XMLSyntaxError as exc:
                out.append(f"部件 {i.filename} 不是合法 XML：{str(exc)[:60]}")
                continue
            # UTF-16 等编码会绕过上面的字节匹配：以解析后的 docinfo 为准
            if root.getroottree().docinfo.doctype or root.getroottree().docinfo.internalDTD is not None:
                out.append(f"部件 {i.filename} 含 DTD/实体声明，拒绝解析（OOXML 不使用）")
    return out

def package_problems(path: Path, check_suffix: bool = True) -> List[str]:
    """文件是否真的是无宏 .pptx：扩展名、主部件内容类型与包内部件必须一致。

    PPTM（宏启用）与扩展名不符的包都在这里拦下；返回空列表才算合格。
    """
    import zipfile

    path = Path(path)
    problems: List[str] = []
    if check_suffix and path.suffix.lower() != ".pptx":
        problems.append(f"扩展名 {path.suffix or '(无)'} 不是 .pptx")
    try:
        with zipfile.ZipFile(path) as zf:
            infos = zf.infolist()
            names = [i.filename for i in infos]
            unpacked = sum(i.file_size for i in infos)
            ct = zf.getinfo("[Content_Types].xml")
            if ct.file_size > LIMITS["package"]["max_xml_part_mb"] * 1024 * 1024:
                return problems + ["[Content_Types].xml 过大，拒绝解析"]
            types = parse_xml(zf.read(ct))
    except (OSError, KeyError, zipfile.BadZipFile, etree.XMLSyntaxError) as exc:
        return problems + [f"不是可读的 OOXML 包：{type(exc).__name__}"]
    if any(n.startswith("/") or ".." in n.replace("\\", "/").split("/") for n in names):
        problems.append("包内含越界部件名（绝对路径或 ..）")
    if len(names) > LIMITS["package"]["max_entries"]:
        problems.append(f"包内部件 {len(names)} 个，超过 {LIMITS['package']['max_entries']}，拒绝处理")
    if unpacked > LIMITS["package"]["max_unpacked_mb"] * 1024 * 1024:
        problems.append(f"解压后超过 {LIMITS['package']['max_unpacked_mb']} MB，拒绝处理（疑似压缩炸弹）")
    ratio_cfg = LIMITS["package"]
    for i in infos:
        if (i.file_size > ratio_cfg["ratio_check_min_mb"] * 1024 * 1024
                and i.file_size / max(i.compress_size, 1) > ratio_cfg["max_part_ratio"]):
            problems.append(f"部件 {i.filename[:80]} 压缩比异常（{i.file_size // max(i.compress_size, 1)}:1），拒绝处理（疑似压缩炸弹）")
            break
    if any(not p.startswith("扩展名") for p in problems):
        return problems          # 越界、超限的包不再往下解压：核验本身不能成为炸弹的引爆点
    problems.extend(_xml_part_problems(path, infos))
    overrides = {o.get("PartName"): o.get("ContentType") or "" for o in types if o.get("PartName")}
    main_ct = overrides.get("/ppt/presentation.xml")
    if main_ct != PPTX_MAIN_CT:
        problems.append(f"主部件内容类型为 {main_ct}，不是 .pptx 格式（可能是宏启用或其他格式）")
    if any("vbaProject" in n for n in names) or any("macroEnabled" in v for v in overrides.values()):
        problems.append("含宏部件（vbaProject）或宏启用内容类型")
    problems.extend(package_integrity(path))
    return problems

def content_types(zf) -> Tuple[Dict[str, str], Dict[str, str]]:
    """([Content_Types].xml) → (Default：扩展名→类型, Override：/部件名→类型)。扩展名小写。"""
    root = parse_xml(zf.read("[Content_Types].xml"))
    defaults = {(d.get("Extension") or "").lower(): d.get("ContentType") or "" for d in root if etree.QName(d).localname == "Default"}
    overrides = {o.get("PartName"): o.get("ContentType") or "" for o in root if etree.QName(o).localname == "Override"}
    return defaults, overrides

def effective_content_types(zf) -> Dict[str, str]:
    """包内每个部件实际生效的内容类型（Override 优先，其次按扩展名的 Default；都没有则为空串）。

    Default 与 Override 的写法互换（python-pptx 保存时会重排）不改变语义，比较要比这个，不比 XML 文本。
    """
    defaults, overrides = content_types(zf)
    out: Dict[str, str] = {}
    for name in zf.namelist():
        if name == "[Content_Types].xml" or name.endswith("/"):
            continue
        ext = name.rsplit(".", 1)[-1].lower() if "." in name.rsplit("/", 1)[-1] else ""
        out[name] = overrides.get("/" + name) or defaults.get(ext, "")
    return out

def _rel_target(source: str, target: str) -> str:
    """关系目标 → 包内部件名。source 为关系所属的源部件（根关系为空串）。"""
    import posixpath
    target = target.split("#", 1)[0]
    if target.startswith("/"):
        return target.lstrip("/")
    return posixpath.normpath(posixpath.join(posixpath.dirname(source), target))

def package_integrity(path: Path) -> List[str]:
    """OPC 包的结构完整性：机器能证明的“文件会不会被 PowerPoint 判损坏”的那一部分。

    查：CRC、重名部件、每个部件都有内容类型、Override 指向存在的部件、内部关系的目标存在、
    关系文件指向存在的源部件。不能证明：部件内容本身符合 schema、PowerPoint 是否提示修复（需实机）。
    """
    import zipfile

    out: List[str] = []
    try:
        with zipfile.ZipFile(Path(path)) as zf:
            bad = zf.testzip()
            if bad:
                out.append(f"部件 CRC 校验失败：{bad}")
            names = zf.namelist()
            dup = sorted(n for n, c in collections.Counter(names).items() if c > 1)
            if dup:
                out.append(f"包内有重名部件：{dup[:4]}")
            nameset = set(names)
            _defaults, overrides = content_types(zf)
            effective = effective_content_types(zf)
            untyped = sorted(n for n, t in effective.items() if not t and not n.endswith(".rels"))
            if untyped:
                out.append(f"部件没有内容类型（[Content_Types].xml 缺 Default/Override）：{untyped[:4]}")
            ghost = sorted(p for p in overrides if p.lstrip("/") not in nameset)
            if ghost:
                out.append(f"[Content_Types].xml 的 Override 指向不存在的部件：{ghost[:4]}")
            dangling: List[str] = []
            for name in names:
                if not name.endswith(".rels"):
                    continue
                source = name.replace("_rels/", "", 1)[: -len(".rels")] if "_rels/" in name else ""
                if source and source not in nameset and not name.startswith("_rels/"):
                    dangling.append(f"{name} 的源部件 {source} 不存在")
                for rel in parse_xml(zf.read(name)):
                    if rel.get("TargetMode") == "External":
                        continue
                    target = _rel_target(source, rel.get("Target") or "")
                    if target not in nameset:
                        dangling.append(f"{name} → {rel.get('Target')}")
            if dangling:
                out.append(f"关系指向不存在的部件：{dangling[:4]}")
    except (OSError, KeyError, zipfile.BadZipFile, etree.XMLSyntaxError):
        pass  # 打不开的情形由 package_problems 主体报告
    return out
