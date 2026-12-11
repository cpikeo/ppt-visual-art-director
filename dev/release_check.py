#!/usr/bin/env python3
"""发行自检（开发期 / CI 工具，不进运行时）：依赖锁定、版本漂移、README 文件树、反引号路径、pt 数值单一来源、必要文件。
用法：python dev/release_check.py [--root .]   退出码：0 一致｜1 有漂移或不一致。
原先在 scripts/browser.py 的 lock_status / package_status，v45 移出运行时；--doctor 只保留环境探测与版本一致性。"""
from __future__ import annotations
import json, re, sys
import re as _re
from pathlib import Path
from typing import Any, Dict, List, Optional
sys.path.insert(0, str(Path(__file__).resolve().parent.parent / "scripts"))
from browser import *  # noqa: E402,F401,F403
from pptx_engine import *  # noqa: E402,F401,F403


def lock_status(chromium: Optional[str] = None) -> Dict[str, Any]:
    """v40：把已安装的依赖、Playwright 与 Chromium 与 pyproject.toml 的锁定基准逐项比对（只报告，不修改环境）。
    pyproject.toml 是依赖版本的唯一来源；schemas/deck.schema.json 是发行版本/契约号的唯一来源。"""
    import json
    import re as _re
    from importlib import metadata
    root = Path(__file__).resolve().parent.parent
    out: Dict[str, Any] = {"source": "pyproject.toml", "mismatches": [], "checked": {}}
    try:
        text = (root / "pyproject.toml").read_text("utf-8")
    except OSError:
        out["mismatches"].append("pyproject.toml 不可读"); out["ok"] = False; return out
    for m in _re.finditer(r'"([A-Za-z0-9_.\-]+)==([^"]+)"', text):
        name, want = m.group(1), m.group(2)
        try:
            got = metadata.version(name)
        except metadata.PackageNotFoundError:
            got = None
        out["checked"][name] = {"want": want, "got": got}
        if got != want:
            out["mismatches"].append(f"{name}: 锁定 {want}，已安装 {got}")
    rt = _re.search(r'chromium\s*=\s*"([^"]+)"', text)
    if rt and chromium:
        out["checked"]["chromium"] = {"want": rt.group(1), "got": chromium}
        if chromium != rt.group(1):
            out["mismatches"].append(f"chromium: 锁定 {rt.group(1)}，实际 {chromium}")
    try:
        sch = json.loads((root / "schemas" / "deck.schema.json").read_text("utf-8"))
        sv, sc = sch["x-skill-version"], str(sch["x-contract-version"])
        out["checked"]["authority"] = {"skill": sv, "contract": sc}
        seen = {"pyproject.toml": _re.search(r'^version\s*=\s*"([^"]+)"', text, _re.M).group(1)}  # type: ignore[union-attr]
        for name, rx in (("SKILL.md", r"^version:\s*(\S+)"), ("README.md", r"^# PPT Visual Art Director · v(\S+)")):
            try:
                m = _re.search(rx, (root / name).read_text("utf-8"), _re.M)
                seen[name] = m.group(1) if m else None
            except OSError:
                seen[name] = None
        for name, got in seen.items():
            out["checked"][name] = {"want": sv, "got": got}
            if got != sv:
                out["mismatches"].append(f"版本漂移：schema x-skill-version={sv} ≠ {name} {got}")
        m = _re.search(r"const CONTRACT = '([^']+)'", (root / "web" / "deck.js").read_text("utf-8"))
        out["checked"]["web/deck.js CONTRACT"] = {"want": sc, "got": m.group(1) if m else None}
        if not m or m.group(1) != sc:
            out["mismatches"].append(f"契约漂移：schema x-contract-version={sc} ≠ web/deck.js CONTRACT={m.group(1) if m else None}")
    except Exception as e:  # noqa: BLE001
        out["mismatches"].append(f"版本权威比对失败：{e}")
    out["ok"] = not out["mismatches"]
    out["drift"] = [m for m in out["mismatches"] if m.startswith(("版本漂移", "契约漂移", "版本权威比对失败"))]   # 发行物自身的漂移（区别于本机依赖/浏览器与锁定值不同）
    return out


# ───────────── 发行门禁常量（集中在此；白名单每项必须带具体原因；已删除的文件或目录不得加入白名单）─────────────
PKG_IGNORE_DIRS = {"__pycache__", "node_modules", "dist", "build", "dev"}   # 本地产物目录：不参与文件树比对（.gitignore 同样忽略）
PKG_REF_ALLOW = {
    "dev/": "包外：开发树（度量、发行自检、golden、表格生成），另行打包，不进发行包",     # 反引号路径白名单：只允许明确「包外」的用户输入 / 输出 / 外部工作环境路径（以 / 结尾 = 前缀匹配）
    "deck.html": "包外：用户创作的输入稿件，不随 Skill 包分发",
    "inventory.json": "包外：读取既有 PPTX 时在用户本机生成的内容清单（输出文件）",
    ".git/": "包外：Git 元数据目录，仅在 export.py 的路径保护规则中点名，不属于发行内容",
    "fonts/": "包外：用户稿件目录下的字体子目录；字体是用户稿件资源，不是 Skill 包依赖",
}
PKG_PT_ALLOW = (      # 非 craft.md 文件中允许出现 pt 的片段（文件, 精确片段, 原因）；禁止整份文档豁免
    ("SKILL.md", "960×540 pt", "PDF 页面尺寸（MediaBox 单位 pt），不是排印参数"),
    ("README.md", "960×540 pt", "PDF 页面尺寸（MediaBox 单位 pt），不是排印参数"),
    ("references/ops.md", "960×540 pt", "PDF MediaBox 验收值（页面尺寸），不是排印参数"),
    ("schemas/deck.schema.json", "below_14pt", "导出报告 pages[].legibility 的字段名（below_14pt / table_below_14pt）是已发布的数据契约键名，与 pptx_engine 输出一致；改名会破坏契约，数值定义仍只在 craft.md 总表"),
)
PKG_REQUIRED = ("references/design-core.md", "references/craft.md", "SKILL.md", "README.md", "LICENSE", "pyproject.toml", "schemas/deck.schema.json", "schemas/asset_types.json",
                "scripts/export.py", "scripts/browser.py", "scripts/pptx_engine.py",
                "web/deck.js", "web/deck.css", "web/chart.js", "web/chart-ext.js", "web/chart-core.js", "web/color.js", "scripts/probe.py", "extensions/motion-3d/motion.schema.json", "web/archetypes.svg", "web/extract.js", "web/gold.html", "web/archetypes.css", "web/template.html", "extensions/motion-3d/scene.js")
PKG_REF_EXT = (".md", ".json", ".py", ".js", ".css", ".html", ".toml", ".pptx", ".pdf", ".woff2", ".ttf", ".otf", ".txt", ".png", ".jpg", ".jpeg", ".svg")
PKG_REF_ROOTS = ("references", "schemas", "scripts", "web", "extensions", "dev")
PKG_TREE_LINE = re.compile(r"^((?:│   |    )*)([├└])── (\S+)\s*$")


def package_status(root: Optional[Path] = None) -> Dict[str, Any]:
    """--doctor 的发行包自检（只读文件事实，不碰浏览器，不新增依赖）：
    ① Schema 版本与契约号一致；② web/*.js|css 头注释版本 = x-skill-version；③ README「发行文件结构」逐文件登记 = 真实发行文件（存在 .git 时同时核对 git ls-files）；
    ④ Python 源文件 = 3；⑤ SKILL / README / references / web/template.html / schemas 的反引号相对路径必须真实存在；⑥ 非 craft.md 文件不得出现 pt 字号数值；⑦ 必要运行时文件完整。
    返回 {ok, mismatches[], refs[], web_headers{}, tree{}, python_files[]}；任何不一致只是事实报告，由 export.py 决定退出码。"""
    import json
    import posixpath
    import subprocess
    root = root or Path(__file__).resolve().parent.parent
    out: Dict[str, Any] = {"mismatches": [], "refs": [], "web_headers": {}, "tree": {"listed_dirs": [], "missing": [], "unlisted": []}, "python_files": []}
    bad = out["mismatches"]

    def visible(p: Path) -> bool:
        return not (p.name.startswith(".") or p.name in PKG_IGNORE_DIRS or p.name.endswith(".egg-info"))

    def walk_files(d: Path):
        for p in sorted(d.iterdir()):
            if visible(p):
                yield from (walk_files(p) if p.is_dir() else [p])

    disk = {p.relative_to(root).as_posix() for p in walk_files(root)}

    # ① Schema 版本与契约号 / asset_types 契约号
    sv = None
    try:
        sch = json.loads((root / "schemas" / "deck.schema.json").read_text("utf-8"))
        sv, cv, cmin = sch["x-skill-version"], str(sch["x-contract-version"]), int(sch["x-contract-min"])
        if not _re.fullmatch(r"\d+\.\d+\.\d+", sv):
            bad.append(f"schemas/deck.schema.json x-skill-version 不是 x.y.z：{sv!r}")
        if not (cmin <= int(cv)):
            bad.append(f"schemas/deck.schema.json x-contract-min {cmin} 大于 x-contract-version {cv}")
        at = json.loads((root / "schemas" / "asset_types.json").read_text("utf-8")).get("contract_version")
        if at is not None and str(at) != cv:
            bad.append(f"schemas/asset_types.json contract_version {at!r} ≠ schemas/deck.schema.json x-contract-version {cv}")
    except Exception as e:  # noqa: BLE001
        bad.append(f"Schema 版本/契约号不可读：{e}")

    # ② web 头注释版本
    for f in sorted((root / "web").glob("*")):
        if f.suffix not in (".js", ".css"):
            continue
        m = _re.match(r"\s*/\*([^\n]*)", f.read_text("utf-8")[:600])
        v = _re.search(r"(?<![\w.])v?(\d+\.\d+\.\d+)(?![\w.])", m.group(1)) if m else None
        got = v.group(1) if v else None
        out["web_headers"][f"web/{f.name}"] = {"want": sv, "got": got}
        if sv and got != sv:
            bad.append(f"web/{f.name} 头注释版本 {got} ≠ x-skill-version {sv}")

    # ②b v43 契约漂移检查：Schema 是唯一权威，下面逐项核对「声明」与「实际行为」是否一致
    try:
        sch = json.loads((root / "schemas" / "deck.schema.json").read_text("utf-8"))
        cv_i, cmin_i = int(sch["x-contract-version"]), int(sch["x-contract-min"])
        # (a) schema_version 的 pattern 必须逐值接受 [x-contract-min, x-contract-version]，拒绝区间之外（v42 的 pattern 不接受 42）
        sp = sch["$defs"]["meta"]["properties"]["schema_version"]
        rx = _re.compile(sp["pattern"])
        for n in range(cmin_i, cv_i + 1):
            for form in (str(n), f"{n}.0", f"{n}.0.0"):
                if not rx.fullmatch(form):
                    bad.append(f"schema_version pattern 不接受兼容范围内的 {form!r}（范围 {cmin_i}–{cv_i}）：契约漂移")
        for n in (cmin_i - 1, cv_i + 1, 100):
            if rx.fullmatch(str(n)):
                bad.append(f"schema_version pattern 接受了范围之外的 {n}（范围 {cmin_i}–{cv_i}）")
        if f"{cmin_i}–{cv_i}" not in sp.get("description", ""):
            bad.append(f"schema_version 描述没有写明当前兼容区间 {cmin_i}–{cv_i}")
        # (b) 当前版本说明里不得出现与当前契约号不同的数字（旧版本说明只允许放在 x-history）
        stale_fields = {"deck.schema.json title": sch.get("title", ""), "deck.schema.json $comment": sch.get("$comment", ""),
                        "asset_types.json _note": json.loads((root / "schemas" / "asset_types.json").read_text("utf-8")).get("_note", "")}
        for fname, text in stale_fields.items():
            for mm in _re.finditer(r"(?:contract|契约|\bv)\s?(\d{2})(?!\d|\.)", text):
                if int(mm.group(1)) != cv_i:
                    bad.append(f"{fname} 含过时契约号 {mm.group(1)}（当前 {cv_i}）；历史写进 x-history")
        # (c) web/*.js 里的 version 字面量 = x-skill-version
        for f in sorted((root / "web").glob("*.js")):
            for mm in _re.finditer(r"version\s*:\s*'(\d+\.\d+\.\d+)'", f.read_text("utf-8")):
                if sv and mm.group(1) != sv:
                    bad.append(f"web/{f.name} 的 version 字面量 {mm.group(1)} ≠ x-skill-version {sv}")
        # (d) README 必须有当前版本的发行记录
        if sv and f"**v{sv}（契约 {cv_i}）**" not in (root / "README.md").read_text("utf-8"):
            bad.append(f"README 发行记录缺少当前版本 **v{sv}（契约 {cv_i}）**")
        msch = json.loads((root / "extensions" / "motion-3d" / "motion.schema.json").read_text("utf-8"))   # v46：动效定义只在扩展 Schema
        # (e) 预算契约：Schema budget 字段 = scene.js 实际读取的字段
        sj = ((root / "extensions" / "motion-3d" / "scene.js")).read_text("utf-8")
        for k in msch["$defs"]["scene"]["properties"]["budget"]["properties"]:
            if not _re.search(r"\b" + k + r"\b", sj):
                bad.append(f"Schema budget.{k} 没有被 web/scene.js 读取：契约漂移（字段只有声明，没有实现）")
        for k in set(_re.findall(r"\bbudget\.(\w+)", sj)):
            if k not in msch["$defs"]["scene"]["properties"]["budget"]["properties"]:
                bad.append(f"web/scene.js 读取了 Schema 未声明的 budget.{k}")
        # (f) 冻结诊断码：Schema 枚举 = DeckPage.DIAG（Python 映射）
        enum = set(msch["$defs"]["freeze_diagnosis"]["enum"])
        diag = set(DeckPage.DIAG)
        for k in sorted(diag - enum):
            bad.append(f"诊断码 {k} 在 DeckPage.DIAG 中有映射，但不在 Schema freeze_diagnosis 枚举里")
        for k in sorted(enum - diag):
            bad.append(f"诊断码 {k} 在 Schema 枚举里，但 DeckPage.DIAG 没有映射")
        # (h) v44：extract 记录声明的页面字段必须被 web/extract.js 读取；composition_relation / 页面节奏枚举必须被 Python 校验使用（字段不得只声明不实现）
        ej = (root / "web" / "extract.js").read_text("utf-8")
        for k in ("role", "claim", "density", "weight", "motion", "fusion", "rhythm", "relations"):
            if k not in sch["$defs"]["extract"]["properties"]:
                bad.append(f"Schema extract 缺少页面字段 {k}")
            if f"S.dataset.{k}" not in ej:
                bad.append(f"web/extract.js 没有读取 data-{k}：字段只有声明，没有实现")
        if tuple(sch["$defs"]["composition_relation"]["enum"]) != RELATIONS or "data-rhythm" not in PAGE_ENUMS:
            bad.append("composition_relation / rhythm 枚举与 Python 校验使用的值不一致")
        # (g) 排印：chart.js 表格字号不得低于 craft.md 总表的信息性文字下限；行距数值只在 craft.md 总表出现一次
        craft = (root / "references" / "craft.md").read_text("utf-8")
        lo = _re.search(r"\|\s*信息性文字下限\s*\|\s*(\d+(?:\.\d+)?)\s*pt", craft)
        ft = _re.search(r"table\s*:\s*(\d+(?:\.\d+)?)", (root / "web" / "chart.js").read_text("utf-8"))
        if not (lo and ft):
            bad.append("无法读取 craft.md 信息性文字下限或 chart.js FS.table")
        elif float(ft.group(1)) * 0.75 + 1e-9 < float(lo.group(1)):
            bad.append(f"web/chart.js FS.table={ft.group(1)} px = {float(ft.group(1)) * 0.75:g} pt，低于 craft.md 信息性文字下限 {lo.group(1)} pt")
        lh = _re.compile(r"行距[^\n]{0,16}?(?:\d\.\d+\s*[–-]\s*\d\.\d+|[≥≤]\s*\d\.\d+)")
        for f in sorted(root.rglob("*.md")):
            if not visible(f.parent) and f.parent != root:
                continue
            for n, line in enumerate(f.read_text("utf-8").splitlines(), 1):
                if lh.search(line) and not (f.name == "craft.md" and line.startswith("|")):
                    bad.append(f"{f.relative_to(root).as_posix()}:{n} 重复写了行距数值：排印参数只能在 references/craft.md 总表出现一次")
    except Exception as e:  # noqa: BLE001
        bad.append(f"契约漂移检查失败：{e}")

    # ③ README 文件树 ↔ 真实发行文件（逐文件；禁止压缩写法、缩略名与省略号）
    listed_files: set = set()
    try:
        readme = (root / "README.md").read_text("utf-8")
        blk = _re.search(r"##\s*发行文件结构[^\n]*\n(?:.*?\n)*?```[^\n]*\n(.*?)```", readme, _re.S)
        if not blk:
            raise ValueError("README 缺少「发行文件结构」代码块")
        stack: List[str] = []
        listed_dirs: set = set()
        for line in blk.group(1).splitlines():
            if not line.strip() or line.rstrip().endswith("/") and "──" not in line:
                continue                                     # 根目录行
            m = PKG_TREE_LINE.match(line)
            if not m:
                bad.append(f"README 文件树行格式不合规（须逐文件一行、完整文件名，禁止压缩写法/省略号）：{line.strip()!r}"); continue
            depth, name = len(m.group(1)) // 4, m.group(3)
            if any(ch in name for ch in "·…") or name.endswith("..") or "（" in name:
                bad.append(f"README 文件树出现压缩/缩略写法：{name!r}"); continue
            del stack[depth:]
            stack.append(name.rstrip("/"))
            path = "/".join(stack)
            if name.endswith("/"):
                listed_dirs.add(path)
                if not (root / path).is_dir():
                    out["tree"]["missing"].append(path + "/"); bad.append(f"README 文件树列出的目录不存在：{path}/")
            else:
                if "." not in name and name != "LICENSE":
                    bad.append(f"README 文件树文件名缺少扩展名：{path}")
                if path in listed_files:
                    bad.append(f"README 文件树重复登记：{path}")
                listed_files.add(path)
        out["tree"]["listed_dirs"] = sorted(listed_dirs)
        for f in sorted(listed_files - disk):
            out["tree"]["missing"].append(f); bad.append(f"README 文件树列出但磁盘不存在：{f}")
        for f in sorted(disk - listed_files):
            out["tree"]["unlisted"].append(f); bad.append(f"磁盘有发行文件但 README 文件树未登记：{f}")
        if (root / ".git").exists():                          # 与 Git 实际跟踪的发行文件核对（没有 git 或不是仓库时跳过）
            try:
                r = subprocess.run(["git", "-C", str(root), "ls-files"], capture_output=True, text=True, timeout=15)
                if r.returncode == 0 and r.stdout.strip():
                    tracked = {t for t in r.stdout.splitlines() if t and not any(seg in PKG_IGNORE_DIRS for seg in t.split("/"))}
                    for f in sorted(tracked - listed_files):
                        bad.append(f"Git 跟踪文件未在 README 文件树登记：{f}")
                    for f in sorted(listed_files - tracked):
                        bad.append(f"README 文件树登记的文件未被 Git 跟踪：{f}")
            except Exception:  # noqa: BLE001
                pass
    except Exception as e:  # noqa: BLE001
        bad.append(f"README 文件树检查失败：{e}")

    # ④ Python 源文件总数
    out["python_files"] = sorted(f for f in disk if f.endswith(".py"))
    if len(out["python_files"]) != 3:
        bad.append(f"Python 源文件应为 3 个，实际 {len(out['python_files'])}：{out['python_files']}")

    # ⑦ 必要运行时文件完整性
    for f in PKG_REQUIRED:
        if f not in disk:
            bad.append(f"必要发行文件缺失：{f}")

    # ⑤ 反引号相对路径反向检查 + ⑥ 排印数值单一来源
    names = {}
    for f in disk:
        names.setdefault(posixpath.basename(f), []).append(f)
    scan = [f for f in sorted(disk) if f in ("SKILL.md", "README.md", "web/template.html") or (f.startswith("references/") and f.endswith(".md")) or (f.startswith("schemas/") and f.endswith(".json"))]

    def add_ref(src: str, ref: str, why: str) -> None:
        out["refs"].append({"source": src, "ref": ref, "reason": why})
        bad.append(f"{src}：反引号路径 `{ref}` {why}")

    for src in scan:
        text = (root / src).read_text("utf-8")
        for m in _re.finditer(r"`([^`\n]+)`", _re.sub(r"```.*?```", "", text, flags=_re.S)):
            tok = m.group(1).strip().split("#", 1)[0]          # Schema fragment 先剥离再解析
            if not tok or "://" in tok or tok.startswith(("-", "/")) or (tok.startswith(".") and not tok.endswith("/")):
                continue
            if not _re.fullmatch(r"[\w.\-/\u4e00-\u9fff]+", tok):
                continue                                         # CLI 参数、CSS、Schema 字段、公式、通配符等非路径标识符
            is_dir = tok.endswith("/")
            if not (tok.lower().endswith(PKG_REF_EXT) or is_dir or tok.split("/")[0] in PKG_REF_ROOTS):
                continue
            if tok in PKG_REF_ALLOW or any(k.endswith("/") and (tok == k or tok.startswith(k)) for k in PKG_REF_ALLOW):
                continue
            rel = posixpath.normpath(tok.rstrip("/"))
            if rel.startswith(".."):
                add_ref(src, tok, "指向发行包之外（归一化后越界）"); continue
            cands = [rel, posixpath.normpath(posixpath.join(posixpath.dirname(src), rel))]
            if "/" not in rel:
                cands += names.get(rel, [])
            if is_dir or tok.split("/")[0] in PKG_REF_ROOTS and "." not in posixpath.basename(rel):
                ok = any((root / c).is_dir() for c in cands)
            else:
                ok = any(c in disk for c in cands)
            if not ok:
                add_ref(src, tok, "不存在（拼写错误、旧路径或已删除的文件/目录）")
    for src in scan:
        if src == "references/craft.md":
            continue
        text = (root / src).read_text("utf-8")
        for f, frag, _why in PKG_PT_ALLOW:
            if f == src:
                text = text.replace(frag, "")
        for ln, line in enumerate(text.splitlines(), 1):
            mm = _re.search(r"\d+\s*pt", line)
            if mm:
                bad.append(f"{src}：排印数值只允许出现在 references/craft.md 总表，发现 `{mm.group(0)}`（约第 {ln} 行；应改为引用总表参数名）")
    out["ok"] = not bad
    return out



if __name__ == "__main__":
    root = Path(sys.argv[sys.argv.index("--root") + 1]).resolve() if "--root" in sys.argv else Path(__file__).resolve().parent.parent
    lk, pk = lock_status(None), package_status(root)
    bad = lk.get("drift", []) + pk.get("mismatches", [])
    print(json.dumps({"lock": lk, "package": pk}, ensure_ascii=False, indent=1))
    sys.exit(1 if bad else 0)
