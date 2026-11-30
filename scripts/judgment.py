"""设计判断字段的“形”检查（纯函数，无 I/O）。

只检查形状：占位词、字段互相复制、过短、结构缺项、概念能否追溯到洞察、论断是否带谓语。
不评价“好不好”：质由 [人] 签收。启发式的局限写在每个函数里，不假装是语义理解。
阈值来自 limits.json -> design_gate（status=definitional：定义性下限，不是经验校准值）。
"""
from __future__ import annotations

import re
from difflib import SequenceMatcher
from typing import Any, Dict, List, Tuple

PLACEHOLDERS = {
    "x", "xx", "xxx", "xxxx", "tbd", "tba", "todo", "n/a", "na", "none", "null", "nil", "test", "demo", "foo", "bar",
    "lorem", "placeholder", "待定", "待补", "待填", "待写", "未声明", "未填", "未定", "同上", "如上", "见上", "略", "无",
    "暂无", "测试", "占位", "占位符", "填写", "省略", "无内容", "不适用",
}
_PH_RE = re.compile(r"^(?:[xX]+|[.\-_?\s·…。]+|\d{1,2}|[a-zA-Z])$")
_PH_IN = re.compile(r"未声明|待判断|lorem ipsum|\bTBD\b|待定|待补|同上", re.I)
_CJK = re.compile(r"[\u4e00-\u9fff]")
_LATIN_WORD = re.compile(r"[A-Za-z][A-Za-z0-9\-]+")
_NUM = re.compile(r"\d+(?:\.\d+)?")
_STOP_CH = set("的是不在了和与也都就而及或把被等有为将会能可要这那其之一个中上下对")
_STOP_EN = {"the", "and", "for", "that", "with", "this", "from", "are", "was", "not", "but", "has", "have", "will"}

_STRONG_ZH = re.compile(r"[是为将会能要需应使让把被比有无不没达超降升增减涨跌抬压拉缩扩占成变]|导致|意味|说明|证明|带来|造成|解释|回落|突破|决定|取决|超过|低于|高于")
_TOPIC_END = re.compile(r"(分析|汇报|报告|总结|概述|介绍|情况|现状|方案|规划|复盘|回顾|计划|简介|背景|目录|概况|展望|总览|数据|业绩)$")
_EN_VERB = re.compile(
    r"\b(is|are|was|were|will|can|could|should|must|has|have|had|do|does|did|cuts?|raises?|lifts?|drives?|reduces?|"
    r"increases?|grows?|falls?|drops?|rises?|beats?|exceeds?|needs?|means?|shows?|makes?|turns?|keeps?|costs?|"
    r"\w{3,}(?:ed|es))\b", re.I)
_NEG = re.compile(r"不|禁|无|别|避免|拒绝|\bno\b|\bnever\b|\bavoid\b|\bwithout\b|\bdon'?t\b|\bnot\b", re.I)
_VAGUE_ONLY = re.compile(r"^(不要|避免|不能|不|别)?(太|过于|过度)?(花哨|杂乱|丑|俗|难看|廉价|复杂|low|ugly|messy|cheap|boring|普通|一般)(的|了)?$", re.I)


def norm(s: Any) -> str:
    return re.sub(r"[\s\W_]+", "", str(s or "").lower())


def size(s: Any) -> int:
    """内容量：CJK 每字 1，拉丁词、数字每个 2。只用来挡“没写东西”，不衡量质量。"""
    t = str(s or "")
    return len(_CJK.findall(t)) + 2 * len(_LATIN_WORD.findall(_CJK.sub(" ", t))) + 2 * len(_NUM.findall(t))


def is_placeholder(s: Any) -> bool:
    t = str(s or "").strip()
    if not t or norm(t) in PLACEHOLDERS or norm(t) == "":
        return True
    return bool(_PH_RE.match(t) or _PH_IN.search(t))


def has_predicate(text: str) -> bool:
    """论断需含谓语。启发式：中文看强谓词字/词并排除话题式结尾；英文看动词表。会有误判，所以只挡“明显是话题”的。"""
    t = str(text or "").strip()
    if not t:
        return False
    zh = len(_CJK.findall(t))
    if zh >= 2 and zh >= len(t) * 0.3:
        if _TOPIC_END.search(t) and not re.search(r"[是为将会比达超降升导致意味说明使让]", t):
            return False
        return bool(_STRONG_ZH.search(t))
    words = _LATIN_WORD.findall(t)
    return len(words) >= 3 and bool(_EN_VERB.search(t))


def _units(text: str):
    nums = set(_NUM.findall(text))
    words = {w.lower() for w in _LATIN_WORD.findall(text) if len(w) >= 3 and w.lower() not in _STOP_EN}
    cjk = "".join(c if "\u4e00" <= c <= "\u9fff" else " " for c in text).split()
    bis = {seg[i:i + 2] for seg in cjk for i in range(len(seg) - 1) if not (set(seg[i:i + 2]) & _STOP_CH)}
    return nums, words, bis


def traceable(concept: str, insight_text: str, min_bigrams: int = 2) -> bool:
    """概念引用了洞察中的数字 / 拉丁实体，或至少 min_bigrams 个中文二字词。"""
    cn, cw, cb = _units(concept)
    inn, iw, ib = _units(insight_text)
    return bool(cn & inn) or bool(cw & iw) or len(cb & ib) >= min_bigrams


def insight_parts(ins: Any) -> Dict[str, str]:
    if isinstance(ins, dict):
        return {k: str(ins.get(k) or "") for k in ("believed", "evidence", "gap")}
    return {}


def check_deck(plan: Dict[str, Any], gate: Dict[str, Any]) -> List[str]:
    """返回整稿级问题列表（空 = 形上成立）。"""
    ms, out = gate["min_size"], []
    brief = plan.get("brief") or {}
    ins = brief.get("insight")
    fields: Dict[str, str] = {k: str(plan.get(k) or "") for k in ("audience", "goal", "core_claim")}
    fields["brief.concept"] = str(brief.get("concept") or "")
    parts = insight_parts(ins)
    if isinstance(ins, dict):
        for k in ("believed", "evidence", "gap"):
            fields[f"brief.insight.{k}"] = parts[k]
    else:
        fields["brief.insight"] = str(ins or "")
        out.append("[结构] brief.insight 须是 {believed: 观众原以为什么, evidence: 证据（含数字或具名实体）, gap: 二者的落差}，不是一句话")
    vetoes = [str(v) for v in (brief.get("veto") or [])]
    for i, v in enumerate(vetoes):
        fields[f"brief.veto[{i}]"] = v

    for name, val in fields.items():
        short = name.split(".")[-1].split("[")[0]
        need = ms.get(short, ms["default"])
        if is_placeholder(val):
            out.append(f"[占位] {name} =「{val[:20]}」是占位词，不是判断")
        elif size(val) < need:
            out.append(f"[过短] {name} 只有 {size(val)} 个内容单位（< {need}）：写成完整一句")

    keys = [k for k, v in fields.items() if v.strip() and not is_placeholder(v)]
    for i, a in enumerate(keys):
        for b in keys[i + 1:]:
            na, nb = norm(fields[a]), norm(fields[b])
            if not na or not nb:
                continue
            dup = na == nb or SequenceMatcher(None, na, nb).ratio() >= gate["dup_ratio"] or (
                min(size(fields[a]), size(fields[b])) >= 6 and (na in nb or nb in na))
            if dup:
                out.append(f"[复制] {a} 与 {b} 内容重复：各字段回答不同问题")

    if len(vetoes) < gate["veto_min"]:
        out.append(f"[否决项] brief.veto 只有 {len(vetoes)} 条（≥ {gate['veto_min']}）：写出两条别人一眼能在稿里查到的“不做什么”")
    for i, v in enumerate(vetoes):
        if v.strip() and not is_placeholder(v) and (not _NEG.search(v) or _VAGUE_ONLY.match(v.strip())):
            out.append(f"[否决项] brief.veto[{i}]「{v[:24]}」不是可观察的否定（需含“不/禁/避免”并指明对象，不是“别太花哨”）")

    if isinstance(ins, dict) and parts["evidence"] and not is_placeholder(parts["evidence"]):
        if not (_NUM.search(parts["evidence"]) or re.search(r"[A-Z][A-Za-z]{2,}|[《「“\"]", parts["evidence"])):
            out.append("[证据] brief.insight.evidence 没有数字或具名实体：写出可被核对的事实")
    src = " ".join(parts.values()) if parts else str(ins or "")
    con = fields["brief.concept"]
    if con.strip() and not is_placeholder(con) and src.strip() and not traceable(con, src, gate["trace_min_bigrams"]):
        out.append("[追溯] brief.concept 没有引用 insight 里的任何数字、实体或 ≥2 个关键词：概念须从洞察长出来，换主题就不成立")

    claim = fields["core_claim"]
    if claim.strip() and not is_placeholder(claim) and not has_predicate(claim):
        out.append(f"[论断] core_claim「{claim[:24]}」像话题不是论断：需要谓语（谁 怎么了 / 什么 导致 什么）")
    return out


def check_pages(pages: List[Dict[str, Any]], gate: Dict[str, Any]) -> List[Tuple[str, str]]:
    """逐页：claim 谓语、focus / rationale 占位与互抄；整稿级：rationale 复制粘贴。返回 [(页 id 或 '整稿', 信息)]。"""
    out: List[Tuple[str, str]] = []
    ms = gate["min_size"]
    seen: Dict[str, List[str]] = {}
    for p in pages:
        pid = p.get("id") or "?"
        claim, focus, why = str(p.get("claim") or ""), str(p.get("focus") or ""), str(p.get("composition_rationale") or "")
        if claim and (is_placeholder(claim) or not has_predicate(claim)):
            out.append((pid, f"[论断] data-claim「{claim[:24]}」不是含谓语的完整论断"))
        for nm, v in (("focus", focus), ("composition_rationale", why)):
            if v and not v.startswith("【待判断】") and is_placeholder(v):
                out.append((pid, f"[占位] {nm} =「{v[:20]}」是占位词"))
            elif v and not v.startswith("【待判断】") and size(v) < ms["page_field"]:
                out.append((pid, f"[过短] {nm} 只有 {size(v)} 个内容单位（< {ms['page_field']}）"))
        if focus and why and norm(focus) == norm(why):
            out.append((pid, "[复制] focus 与 composition_rationale 相同：一个写“先看什么”，一个写“为什么、放弃了什么”"))
        if why:
            seen.setdefault(norm(why), []).append(pid)
    for _k, ids in seen.items():
        if len(ids) >= gate["rationale_copy_pages"]:
            out.append(("整稿", f"[复制] {len(ids)} 页的 composition_rationale 完全相同（{', '.join(ids[:5])}…）：逐页写各自的取舍"))
    return out
