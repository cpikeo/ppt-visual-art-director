# -*- coding: utf-8 -*-
"""XML 安全解析、OOXML 命名空间与成品 PPTX 包完整性 / 解压防护（zip bomb、XXE、孤立部件）。

由 model.py 按职责拆出（v28）；model.py 重新导出全部公开名，旧的 `from model import ...` 保持可用。
"""
from __future__ import annotations

import collections
import re
from pathlib import Path
from typing import Any, Dict, List, Tuple
from lxml import etree
from contract import LIMITS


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
