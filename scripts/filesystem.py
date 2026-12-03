# -*- coding: utf-8 -*-
"""文件系统：输出路径守卫、原子写入、暂存文件、标准输出编码。

由 model.py 按职责拆出（v28）；model.py 重新导出全部公开名，旧的 `from model import ...` 保持可用。
"""
from __future__ import annotations

import hashlib
import os
import sys
import tempfile
from pathlib import Path
from typing import TYPE_CHECKING, Any, Dict, List, Optional, Tuple

if TYPE_CHECKING:   # 仅用于类型标注，避免与 model.py 循环导入
    from model import Report


def guard_paths(rep: "Report", inputs: Dict[str, Optional[Path]], outputs: List[Tuple[str, Optional[Path], str]],
                force: bool = False, dirs: Optional[Dict[str, Optional[Path]]] = None) -> None:
    """所有 CLI 共用的路径守卫：输入、输出、报告三类路径只在这一处判定。

    outputs = [(标签, 路径, 必须的扩展名)]。规则：输出不得与任何输入（含硬链接 / 符号链接指向的同一文件）
    相同；输出之间不得相同；扩展名必须匹配（报告只能是 .json，所以不可能覆盖图片或 PPTX）；不得经符号链接写出；
    已存在默认不覆盖。dirs = 专用输出目录（渲染目录），不得是任何输入文件所在目录——那是用户的工作目录，不是产物目录。
    """
    ins = {k: Path(v).resolve() for k, v in inputs.items() if v is not None}

    def same(a: Path, b: Path) -> bool:
        if a == b:
            return True
        try:
            return a.exists() and b.exists() and a.samefile(b)
        except OSError:
            return False

    seen: List[Tuple[str, Path]] = []
    for label, raw, suffix in outputs:
        if raw is None:
            continue
        raw = Path(raw)
        target = raw.resolve()
        if raw.is_symlink():
            rep.hard("E-EXIST", str(raw), f"{label}是符号链接，拒绝经链接写出")
        for in_label, in_path in ins.items():
            if same(target, in_path):
                rep.hard("E-EXIST", str(target), f"{label}与输入（{in_label}）是同一个文件，会覆盖它")
        for other_label, other in seen:
            if same(target, other):
                rep.hard("E-EXIST", str(target), f"{label}与{other_label}同路径，会互相覆盖")
        seen.append((label, target))
        if suffix and target.suffix.lower() != suffix:
            rep.hard("E-FORMAT", str(target), f"{label}只能是 {suffix} 文件；收到 {target.name!r}")
        try:
            if target.is_file() and target.stat().st_nlink > 1:
                rep.hard("E-EXIST", str(target), f"{label}是硬链接（链接数 {target.stat().st_nlink}），拒绝覆盖：它可能同时是别处的输入")
        except OSError:
            pass
        if target.is_dir():
            rep.hard("E-EXIST", str(target), f"{label}路径是目录")
        elif not target.parent.is_dir():
            rep.hard("E-EXIST", str(target.parent), f"{label}所在目录不存在，先建目录")
        elif target.exists() and not force:
            rep.hard("E-EXIST", str(target), f"{label}已存在，未写入；确认要替换就加 --force")
    for label, raw in (dirs or {}).items():
        if raw is None:
            continue
        target = Path(raw).resolve()
        if target.exists() and not target.is_dir():
            rep.hard("E-EXIST", str(target), f"{label}不是目录")
        for in_label, in_path in ins.items():
            if in_path.parent == target:
                rep.hard("E-EXIST", str(target), f"{label}是输入（{in_label}）所在的目录；产物须写进专用子目录，不碰工作目录")
                break

def place_atomic(tmp: Path, dest: Path, force: bool = False) -> None:
    """把已写好的临时文件放到交付名：所有 CLI（compile / verify / web_verify）唯一的落点。

    默认不覆盖：os.link 在目标已存在时原子失败（FileExistsError），关闭“检查后、放入前”被并发进程抢占的窗口；
    force 才 os.replace。成功后临时文件已被移走或删除。
    """
    tmp, dest = Path(tmp), Path(dest)
    if force:
        os.replace(tmp, dest)
    else:
        os.link(tmp, dest)
        tmp.unlink()

def temp_beside(path: Path, suffix: str = ".part") -> Path:
    """与目标同目录的唯一临时文件（O_EXCL 创建，不可预测、不经符号链接、并发互不踩踏）。调用方负责清理。"""
    path = Path(path)
    fd, name = tempfile.mkstemp(prefix=f".{path.name}.", suffix=suffix, dir=str(path.parent))
    os.close(fd)
    umask = os.umask(0)
    os.umask(umask)
    os.chmod(name, 0o666 & ~umask)   # mkstemp 默认 0600；交付物应取普通文件权限，而不是只有属主可读
    return Path(name)

def write_atomic(path: Path, data: bytes, force: bool = False, verify: Any = None) -> None:
    """所有 CLI 共用的落盘：同目录临时文件 → 写后回读校验 → 原子放入。

    默认不覆盖：用 os.link 放入（目标已存在则失败，关闭“检查后、写入前”被抢占的窗口）；force 才 os.replace。
    任何一步失败都清掉临时文件，已有目标一个字节不动。verify(bytes) 返回错误串或 None，写后对回读内容再验一遍。
    """
    path = Path(path)
    fd, tmp_name = tempfile.mkstemp(prefix=f".{path.name}.", suffix=".tmp", dir=str(path.parent))
    tmp = Path(tmp_name)
    try:
        with os.fdopen(fd, "wb") as fh:
            fh.write(data)
            fh.flush()
            os.fsync(fh.fileno())
        back = tmp.read_bytes()
        if hashlib.sha256(back).digest() != hashlib.sha256(data).digest():
            raise OSError("写后回读哈希不一致")
        err = verify(back) if verify else None
        if err:
            raise ValueError(f"写后校验失败：{err}")
        place_atomic(tmp, path, force)
    finally:
        if tmp.exists():
            tmp.unlink()

def utf8_stdio() -> None:
    """控制台代码页不是 UTF-8 时（Windows 中文终端很常见），中文与 ⏎ 会抛 UnicodeEncodeError。"""
    for stream in (sys.stdout, sys.stderr):
        try:
            stream.reconfigure(encoding="utf-8", errors="replace")  # type: ignore[attr-defined]
        except (AttributeError, ValueError):
            pass
