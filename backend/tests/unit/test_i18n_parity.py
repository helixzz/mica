"""Guard tests ensuring backend zh-CN and en-US catalogs stay in parity and cover all static keys."""

from __future__ import annotations

import json
import pathlib
import re


def _flatten(d: dict, prefix: str = "") -> dict[str, str]:
    out: dict[str, str] = {}
    for k, v in d.items():
        key = f"{prefix}.{k}" if prefix else k
        if isinstance(v, dict):
            out.update(_flatten(v, key))
        else:
            out[key] = str(v)
    return out


def test_backend_i18n_catalogs_are_in_parity_and_cover_static_keys() -> None:
    app_root = pathlib.Path(__file__).resolve().parents[2] / "app"
    zh = _flatten(json.loads((app_root / "i18n" / "messages" / "zh-CN.json").read_text()))
    en = _flatten(json.loads((app_root / "i18n" / "messages" / "en-US.json").read_text()))

    assert set(zh) == set(en)

    pattern = re.compile(
        r"""(?:\bt\(|HTTPException\([^,]+,\s*(?:detail=)?)([\"\'])([a-z][a-z0-9_]*\.[a-z0-9_.-]+)\1"""
    )
    missing: list[str] = []
    for path in sorted(app_root.rglob("*.py")):
        text = path.read_text()
        for lineno, line in enumerate(text.splitlines(), 1):
            for match in pattern.finditer(line):
                key = match.group(2)
                if key not in zh or key not in en:
                    missing.append(f"{path.relative_to(app_root)}:{lineno} -> {key}")

    assert missing == []
