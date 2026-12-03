# -*- coding: utf-8 -*-
"""契约载入：limits.json 的唯一读取点与单位常量（EMU、pt）。其余模块都从这里取 LIMITS，不再各自读文件。

由 model.py 按职责拆出（v28）；model.py 重新导出全部公开名，旧的 `from model import ...` 保持可用。
"""
from __future__ import annotations

import json
from pathlib import Path
from typing import Any, Dict


HERE = Path(__file__).resolve().parent

LIMITS: Dict[str, Any] = json.loads((HERE / "limits.json").read_text(encoding="utf-8-sig"))

EMU = float(LIMITS["units"]["emu_per_in"])   # limits.json units：Node 与核验脚本读同一处

PT_EMU = float(LIMITS["units"]["emu_per_pt"])
