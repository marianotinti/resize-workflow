from __future__ import annotations

import json
import os
import urllib.request
from dataclasses import dataclass
from io import BytesIO
from pathlib import Path
from typing import Any, Mapping
from urllib.parse import urlparse


@dataclass(frozen=True)
class ArtifactTarget:
    path: Path
    url: str
    upload_url: str | None = None


def resolve_artifact_target(output_prefix: Any, operation: str, job_id: str, filename: str) -> ArtifactTarget:
    base_dir = Path(os.environ.get("CV_OUTPUT_DIR", "/workspace/outputs"))
    prefix = output_prefix.strip().rstrip("/") if isinstance(output_prefix, str) else ""

    upload_url = _presigned_output_url(operation, filename)

    if prefix.startswith("s3://"):
        return ArtifactTarget(
            path=base_dir / job_id / operation / filename,
            url=f"{prefix}/{operation}/{filename}",
            upload_url=upload_url,
        )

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
    if target.upload_url:
        buffer = BytesIO()
        image.save(buffer, format="PNG")
        _upload_bytes(target.upload_url, buffer.getvalue(), "image/png")
        return

    image.save(target.path, format="PNG")


def save_json(payload: Mapping[str, Any], target: ArtifactTarget) -> None:
    if target.upload_url:
        _upload_bytes(
            target.upload_url,
            json.dumps(dict(payload), ensure_ascii=False, indent=2).encode("utf-8"),
            "application/json",
        )
        return

    target.path.write_text(json.dumps(dict(payload), ensure_ascii=False, indent=2), encoding="utf-8")


def _has_url_scheme(value: str) -> bool:
    parsed = urlparse(value)
    return bool(parsed.scheme)


def _presigned_output_url(operation: str, filename: str) -> str | None:
    raw = os.environ.get("CV_PRESIGNED_OUTPUTS_JSON")
    if not raw:
        return None
    try:
        outputs = json.loads(raw)
    except json.JSONDecodeError:
        return None
    if not isinstance(outputs, Mapping):
        return None

    value = outputs.get(f"{operation}/{filename}")
    return value if isinstance(value, str) and value.startswith(("http://", "https://")) else None


def _upload_bytes(url: str, body: bytes, content_type: str) -> None:
    request = urllib.request.Request(
        url,
        data=body,
        headers={"Content-Type": content_type},
        method="PUT",
    )
    with urllib.request.urlopen(request, timeout=float(os.environ.get("CV_ARTIFACT_UPLOAD_TIMEOUT_SECONDS", "60"))) as response:
        response.read()
