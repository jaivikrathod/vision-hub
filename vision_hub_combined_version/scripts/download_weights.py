#!/usr/bin/env python3
"""Install the pretrained analysis weights once, then work offline.

Run from the repository root with the project virtual environment:

    .venv/bin/python scripts/download_weights.py                  # everything (~820 MB)
    .venv/bin/python scripts/download_weights.py --skip-large     # YOLO pose only (~26 MB)
    .venv/bin/python scripts/download_weights.py human_pose       # one model
    .venv/bin/python scripts/download_weights.py --from ~/old/model_weights   # reuse local copies

Weights go to ``data/weights`` (or PRETRAINED_WEIGHTS_DIR). ``--from`` hard-links
(or copies, across file systems) weights that already exist in another folder,
for example an older vision-hub install, so nothing is downloaded twice.

This script is the only place that fetches the X-CLIP snapshot from its model
hub; the application itself only ever reads it from disk. Trained project
models need no download at all.
"""

from __future__ import annotations

import argparse
import os
import shutil
import sys
from pathlib import Path

REPO_ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(REPO_ROOT / "backend"))
os.environ["ALLOW_MODEL_DOWNLOAD"] = "true"

from app.vision import weights  # noqa: E402
from app.vision.base_model import WeightInfo  # noqa: E402
from app.vision.model_registry import registry  # noqa: E402

LARGE_MB = 100
SNAPSHOT_PATTERNS = ["*.json", "*.txt", "*.model", "*.safetensors", "merges.txt", "vocab.*"]


def _link_tree(source: Path, target: Path) -> None:
    """Hard-link ``source`` into ``target`` (file or directory), copying when links fail."""
    if source.is_dir():
        for item in source.rglob("*"):
            if item.is_file():
                _link_tree(item, target / item.relative_to(source))
        return
    target.parent.mkdir(parents=True, exist_ok=True)
    if target.exists():
        return
    try:
        os.link(source, target)
    except OSError:
        shutil.copy2(source, target)


def _install(info: WeightInfo, source_dir: Path | None) -> Path:
    if weights.is_present(info):
        return weights.weight_path(info)
    if source_dir is not None and (source_dir / info.name).exists():
        _link_tree(source_dir / info.name, weights.weight_path(info))
        if weights.is_present(info):
            return weights.weight_path(info)
    if info.kind == "hf_snapshot":
        from huggingface_hub import snapshot_download

        path = weights.weight_path(info)
        snapshot_download(repo_id=info.source, local_dir=str(path), allow_patterns=SNAPSHOT_PATTERNS)
        if not weights.is_present(info):
            raise RuntimeError("the download did not produce usable weights")
        return path
    return weights.ensure_weights(info)


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("models", nargs="*", help="model ids or weight names (default: every built-in model)")
    parser.add_argument("--skip-large", action="store_true", help=f"skip weights larger than {LARGE_MB} MB")
    parser.add_argument("--from", dest="source", type=Path, default=None,
                        help="folder holding weights to reuse instead of downloading")
    args = parser.parse_args()
    source_dir = args.source.expanduser().resolve() if args.source else None
    if source_dir is not None and not source_dir.is_dir():
        print(f"--from folder not found: {source_dir}")
        return 2

    registry.discover()
    specs = [s for s in registry.specs() if not registry.is_dynamic(s.model_id)]
    if args.models:
        wanted = set(args.models)
        specs = [s for s in specs if s.model_id in wanted or any(w.name in wanted for w in s.weights)]
        if not specs:
            print(f"Nothing matches {', '.join(args.models)}. Built-in models: "
                  f"{', '.join(s.model_id for s in registry.specs() if not registry.is_dynamic(s.model_id))}")
            return 2

    weights.settings.model_weights_dir.mkdir(parents=True, exist_ok=True)
    failed = 0
    for spec in specs:
        if not spec.weights:
            print(f"- {spec.model_id}: no weights needed")
            continue
        for w in spec.weights:
            if args.models and spec.model_id not in args.models and w.name not in args.models:
                continue
            if args.skip_large and (w.size_mb or 0) > LARGE_MB and not weights.is_present(w):
                print(f"- {spec.model_id}: skipped {w.name} (~{w.size_mb:.0f} MB)")
                continue
            try:
                path = _install(w, source_dir)
                print(f"✓ {spec.model_id}: {w.name}  sha256={weights.sha256_of(w)}  ({path})")
            except Exception as exc:  # keep going with the others
                failed += 1
                print(f"✗ {spec.model_id}: {w.name} failed: {getattr(exc, 'message', exc)}")
    return 1 if failed else 0


if __name__ == "__main__":
    raise SystemExit(main())
