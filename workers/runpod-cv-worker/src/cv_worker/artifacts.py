from __future__ import annotations

import json
import os
from dataclasses import dataclass
from pathlib import Path
from typing import Any, Mapping
from urllib.parse import urlparse


@dataclass(frozen=True)
class ArtifactTarget:
    path: Path
    url: str


def resolve_artifact_target(output_prefix: Any, operation: str, job_id: str, filename: str) -> ArtifactTarget:
    base_dir = Path(os.environ.get("CV_OUTPUT_DIR", "/workspace/outputs"))
    prefix = output_prefix.strip().rstrip("/") if isinstance(output_prefix, str) else ""

    if prefix.startswith("file://"):
        prefix_path = Path(urlparse(prefix).path)
    elif prefix and not _has_url_scheme(prefix):
        prefix_path = base_dir / prefix
    else:
        prefix_path = base_dir / job_id

    path = prefix_path / operation / filename
    path.parent.mkdir(parents=True, exist_ok=True)
    return ArtifactTarget(path=path, url=path.resolve().as_uri())


def save_png(image: Any, target: ArtifactTarget) -> None:
    image.save(target.path, format="PNG")


def save_json(payload: Mapping[str, Any], target: ArtifactTarget) -> None:
    target.path.write_text(json.dumps(dict(payload), ensure_ascii=False, indent=2), encoding="utf-8")


def _has_url_scheme(value: str) -> bool:
    parsed = urlparse(value)
    return bool(parsed.scheme)
