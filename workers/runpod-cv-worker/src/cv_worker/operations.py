from __future__ import annotations

import json
import os
from typing import Any, Mapping

from cv_worker.contracts import (
    ACCEPTED_STATUS,
    ANALYZE_IMAGE,
    CLEAN_BACKGROUND,
    EXTRACT_ASSETS,
    MODEL_STATUS,
    QA_OUTPUT,
    SEGMENT_PRODUCT,
    ValidationError,
    is_url,
    output_location,
    require_mapping,
    require_url,
    validate_bbox,
    validate_operation_input,
)
from cv_worker.images import ImageLoadError
from cv_worker.model_runtime import get_model_runtime, local_models_enabled
from cv_worker.ocr import run_extract_assets
from cv_worker.providers import Transport, call_configured_provider
from cv_worker.segmentation import execution_error_response, image_error_response, run_segment_product


def handle_job(job: Mapping[str, Any], transport: Transport | None = None, runtime: Any | None = None) -> dict[str, Any]:
    try:
        job_payload = require_mapping(job, "invalid_job", "RunPod job must be an object.")
        worker_input = require_mapping(
            job_payload.get("input"),
            "missing_input",
            "RunPod job input is required.",
        )
        parsed = validate_operation_input(worker_input)
        return dispatch_operation(parsed.payload, transport=transport, runtime=runtime)
    except ValidationError as error:
        return error.to_response()


def dispatch_operation(
    payload: Mapping[str, Any],
    transport: Transport | None = None,
    runtime: Any | None = None,
) -> dict[str, Any]:
    operation = payload["operation"]

    if operation == ANALYZE_IMAGE:
        return analyze_image(payload, transport=transport)
    if operation == SEGMENT_PRODUCT:
        return segment_product(payload, transport=transport, runtime=runtime)
    if operation == EXTRACT_ASSETS:
        return extract_assets(payload, transport=transport, runtime=runtime)
    if operation == CLEAN_BACKGROUND:
        return clean_background(payload, transport=transport)
    if operation == QA_OUTPUT:
        return qa_output(payload, transport=transport)

    raise ValidationError("unknown_operation", f"Unsupported operation: {operation}")


def analyze_image(payload: Mapping[str, Any], transport: Transport | None = None) -> dict[str, Any]:
    image_url = require_url(payload)
    job_id = str(payload["job_id"])
    provider_result = call_configured_provider(ANALYZE_IMAGE, payload, transport=transport)
    if provider_result is not None:
        return provider_result

    return {
        "operation": ANALYZE_IMAGE,
        "job_id": job_id,
        "status": MODEL_STATUS,
        "source": {"image_url": image_url},
        "candidates": [],
        "message": "Image analysis requires a configured CV model.",
    }


def segment_product(payload: Mapping[str, Any], transport: Transport | None = None, runtime: Any | None = None) -> dict[str, Any]:
    image_url = require_url(payload)
    job_id = str(payload["job_id"])
    x1, y1, x2, y2 = validate_bbox(payload.get("bbox"))
    provider_result = call_configured_provider(SEGMENT_PRODUCT, payload, transport=transport)
    if provider_result is not None:
        return provider_result

    presigned_outputs = payload.get("presigned_outputs")
    if isinstance(presigned_outputs, Mapping):
        os.environ["CV_PRESIGNED_OUTPUTS_JSON"] = json.dumps(dict(presigned_outputs))

    selected_runtime = runtime or (get_model_runtime() if local_models_enabled() else None)
    if selected_runtime is not None:
        try:
            return run_segment_product(payload, selected_runtime)
        except ImageLoadError as error:
            return image_error_response(SEGMENT_PRODUCT, job_id, error)
        except Exception as error:
            return execution_error_response(SEGMENT_PRODUCT, job_id, error)

    return {
        "operation": SEGMENT_PRODUCT,
        "job_id": job_id,
        "status": MODEL_STATUS,
        "source": {"image_url": image_url},
        "crop": {
            "x": x1,
            "y": y1,
            "width": x2 - x1,
            "height": y2 - y1,
        },
        "outputs": {
            "mask_url": output_location(
                payload.get("output_prefix"),
                SEGMENT_PRODUCT,
                job_id,
                f"{job_id}-mask.png",
            )
        },
        "message": "Product segmentation requires a configured segmentation model.",
    }


def extract_assets(payload: Mapping[str, Any], transport: Transport | None = None, runtime: Any | None = None) -> dict[str, Any]:
    image_url = require_url(payload)
    job_id = str(payload["job_id"])
    provider_result = call_configured_provider(EXTRACT_ASSETS, payload, transport=transport)
    if provider_result is not None:
        return provider_result

    selected_runtime = runtime or (get_model_runtime() if local_models_enabled() else None)
    if selected_runtime is not None:
        try:
            return run_extract_assets(payload, selected_runtime)
        except ImageLoadError as error:
            return image_error_response(EXTRACT_ASSETS, job_id, error)
        except Exception as error:
            return execution_error_response(EXTRACT_ASSETS, job_id, error)

    return {
        "operation": EXTRACT_ASSETS,
        "job_id": job_id,
        "status": MODEL_STATUS,
        "source": {"image_url": image_url},
        "assets": [],
        "outputs": {
            "manifest_url": output_location(
                payload.get("output_prefix"),
                EXTRACT_ASSETS,
                job_id,
                f"{job_id}-assets.json",
            )
        },
        "message": "Asset extraction requires configured detection and OCR models.",
    }


def clean_background(payload: Mapping[str, Any], transport: Transport | None = None) -> dict[str, Any]:
    image_url = require_url(payload)
    job_id = str(payload["job_id"])
    provider_result = call_configured_provider(CLEAN_BACKGROUND, payload, transport=transport)
    if provider_result is not None:
        return provider_result

    return {
        "operation": CLEAN_BACKGROUND,
        "job_id": job_id,
        "status": MODEL_STATUS,
        "source": {"image_url": image_url},
        "outputs": {
            "image_url": output_location(
                payload.get("output_prefix"),
                CLEAN_BACKGROUND,
                job_id,
                f"{job_id}-clean.png",
            )
        },
        "message": "Background cleaning requires a configured inpainting model.",
    }


def qa_output(payload: Mapping[str, Any], transport: Transport | None = None) -> dict[str, Any]:
    job_id = str(payload["job_id"])
    artifact_urls = payload.get("artifact_urls")
    if not isinstance(artifact_urls, list) or not artifact_urls:
        raise ValidationError(
            "missing_field",
            "artifact_urls must contain at least one output URL.",
            "artifact_urls",
        )

    for artifact_url in artifact_urls:
        if not isinstance(artifact_url, str) or not artifact_url.strip() or not is_url(artifact_url.strip()):
            raise ValidationError(
                "invalid_url",
                "artifact_urls must contain http(s) or s3 URLs.",
                "artifact_urls",
            )

    provider_result = call_configured_provider(QA_OUTPUT, payload, transport=transport)
    if provider_result is not None:
        return provider_result

    return {
        "operation": QA_OUTPUT,
        "job_id": job_id,
        "status": ACCEPTED_STATUS,
        "artifact_urls": artifact_urls,
        "artifact_count": len(artifact_urls),
        "checks": [],
        "message": "QA contract accepted; model-backed scoring is not configured in this scaffold.",
    }
