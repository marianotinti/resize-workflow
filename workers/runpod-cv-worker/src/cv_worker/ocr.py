from __future__ import annotations

from typing import Any, Mapping

from cv_worker.artifacts import resolve_artifact_target, save_json
from cv_worker.contracts import EXTRACT_ASSETS, require_url
from cv_worker.images import load_image_from_url


def run_extract_assets(payload: Mapping[str, Any], runtime: Any) -> dict[str, Any]:
    image_url = require_url(payload)
    job_id = str(payload["job_id"])
    image = load_image_from_url(image_url)
    assets = runtime.extract_assets(image)

    manifest_target = resolve_artifact_target(
        payload.get("output_prefix"),
        EXTRACT_ASSETS,
        job_id,
        f"{job_id}-assets.json",
    )
    save_json({"operation": EXTRACT_ASSETS, "job_id": job_id, "assets": assets}, manifest_target)

    return {
        "operation": EXTRACT_ASSETS,
        "job_id": job_id,
        "status": "completed",
        "source": {"image_url": image_url},
        "assets": assets,
        "outputs": {"manifest_url": manifest_target.url},
    }
