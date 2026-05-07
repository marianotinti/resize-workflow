from __future__ import annotations

from typing import Any, Mapping, Sequence

from cv_worker.artifacts import resolve_artifact_target, save_png
from cv_worker.contracts import SEGMENT_PRODUCT, require_url, validate_bbox
from cv_worker.images import ImageLoadError, load_image_from_url


def run_segment_product(payload: Mapping[str, Any], runtime: Any) -> dict[str, Any]:
    image_url = require_url(payload)
    job_id = str(payload["job_id"])
    bbox = validate_bbox(payload.get("bbox"))
    image = load_image_from_url(image_url)
    result = runtime.segment_product(image, bbox)

    mask_target = resolve_artifact_target(
        payload.get("output_prefix"),
        SEGMENT_PRODUCT,
        job_id,
        f"{job_id}-mask.png",
    )
    cutout_target = resolve_artifact_target(
        payload.get("output_prefix"),
        SEGMENT_PRODUCT,
        job_id,
        f"{job_id}-cutout.png",
    )

    save_png(result["mask"], mask_target)
    save_png(result["cutout"], cutout_target)

    return {
        "operation": SEGMENT_PRODUCT,
        "job_id": job_id,
        "status": "completed",
        "source": {"image_url": image_url},
        "crop": _normalize_crop(result.get("crop"), bbox),
        "outputs": {
            "mask_url": mask_target.url,
            "cutout_url": cutout_target.url,
            **({"mask_presigned_url": mask_target.upload_url} if mask_target.upload_url else {}),
            **({"cutout_presigned_url": cutout_target.upload_url} if cutout_target.upload_url else {}),
        },
    }


def image_error_response(operation: str, job_id: str, error: ImageLoadError) -> dict[str, Any]:
    return {
        "operation": operation,
        "job_id": job_id,
        "status": "error",
        "error": {"code": error.code, "message": str(error)},
    }


def execution_error_response(operation: str, job_id: str, error: Exception) -> dict[str, Any]:
    return {
        "operation": operation,
        "job_id": job_id,
        "status": "error",
        "error": {"code": "model_execution_failed", "message": str(error)},
    }


def _normalize_crop(value: Any, bbox: Sequence[float]) -> dict[str, float]:
    if isinstance(value, Mapping):
        x = _float_or_default(value.get("x"), bbox[0])
        y = _float_or_default(value.get("y"), bbox[1])
        width = _float_or_default(value.get("width"), bbox[2] - bbox[0])
        height = _float_or_default(value.get("height"), bbox[3] - bbox[1])
        return {"x": x, "y": y, "width": width, "height": height}

    x1, y1, x2, y2 = bbox
    return {"x": x1, "y": y1, "width": x2 - x1, "height": y2 - y1}


def _float_or_default(value: Any, default: float) -> float:
    if isinstance(value, bool) or not isinstance(value, (int, float)):
        return float(default)
    return float(value)
