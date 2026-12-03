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
from __future__ import annotations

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
