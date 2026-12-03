"""统一入口：`python -m ppt_vad`（已安装 / 可编辑安装）或 `python scripts <命令>`（直接用源码树，无需安装）。"""
import sys

if not __package__:   # python scripts ...：scripts/ 目录没有包名，按 pyproject 的同一映射把它注册为 ppt_vad
    import importlib.util
    from pathlib import Path

    _here = Path(__file__).resolve().parent
    _spec = importlib.util.spec_from_file_location("ppt_vad", _here / "__init__.py", submodule_search_locations=[str(_here)])
    _pkg = importlib.util.module_from_spec(_spec)
    sys.modules["ppt_vad"] = _pkg
    _spec.loader.exec_module(_pkg)

from ppt_vad.cli import main  # noqa: E402

sys.exit(main())
