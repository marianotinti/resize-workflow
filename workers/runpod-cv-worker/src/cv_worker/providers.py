from __future__ import annotations

import json
import os
import urllib.request
from typing import Any, Callable, Mapping

from cv_worker.contracts import (
    ANALYZE_IMAGE,
    CLEAN_BACKGROUND,
    EXTRACT_ASSETS,
    QA_OUTPUT,
    SEGMENT_PRODUCT,
)


Transport = Callable[[str, Mapping[str, Any]], Mapping[str, Any]]

DEFAULT_PROVIDER_STATUS = "completed"
PROVIDER_ENV_BY_OPERATION = {
    ANALYZE_IMAGE: "CV_ANALYZE_IMAGE_URL",
    SEGMENT_PRODUCT: "CV_SEGMENT_PRODUCT_URL",
    EXTRACT_ASSETS: "CV_EXTRACT_ASSETS_URL",
    CLEAN_BACKGROUND: "CV_CLEAN_BACKGROUND_URL",
    QA_OUTPUT: "CV_QA_OUTPUT_URL",
}


def default_http_transport(url: str, payload: Mapping[str, Any]) -> Mapping[str, Any]:
    body = json.dumps(dict(payload)).encode("utf-8")
    request = urllib.request.Request(
        url,
        data=body,
        headers={
            "Content-Type": "application/json",
            "Accept": "application/json",
        },
        method="POST",
    )

    with urllib.request.urlopen(request, timeout=30) as response:
        response_body = response.read().decode("utf-8")

    decoded = json.loads(response_body) if response_body.strip() else {}
    if not isinstance(decoded, Mapping):
        raise ValueError("Provider response must be a JSON object.")
    return decoded


def call_configured_provider(
    operation: str,
    payload: Mapping[str, Any],
    transport: Transport | None = None,
) -> dict[str, Any] | None:
    provider_url = _provider_url(operation)
    if provider_url is None:
        return None

    selected_transport = transport or default_http_transport
    job_id = str(payload["job_id"])

    try:
        response = selected_transport(provider_url, dict(payload))
        if not isinstance(response, Mapping):
            raise ValueError("Provider response must be a JSON object.")
    except Exception as error:
        return {
            "status": "error",
            "operation": operation,
            "job_id": job_id,
            "error": {
                "code": "provider_request_failed",
                "message": str(error),
                "operation": operation,
                "provider_url": provider_url,
            },
        }

    return normalize_provider_response(operation, job_id, response)


def normalize_provider_response(
    operation: str,
    job_id: str,
    response: Mapping[str, Any],
) -> dict[str, Any]:
    normalized = dict(response)
    provider_operation = normalized.get("operation")
    provider_job_id = normalized.get("job_id")

    if provider_operation is not None or provider_job_id is not None:
        existing_provider_metadata = normalized.get("provider_metadata")
        provider_metadata = (
            dict(existing_provider_metadata)
            if isinstance(existing_provider_metadata, Mapping)
            else {}
        )
        if provider_operation is not None:
            provider_metadata["provider_operation"] = provider_operation
        if provider_job_id is not None:
            provider_metadata["provider_job_id"] = provider_job_id
        normalized["provider_metadata"] = provider_metadata

    normalized["operation"] = operation
    normalized["job_id"] = job_id
    normalized.setdefault("status", DEFAULT_PROVIDER_STATUS)
    return normalized


def _provider_url(operation: str) -> str | None:
    env_name = PROVIDER_ENV_BY_OPERATION.get(operation)
    if env_name is None:
        return None

    value = os.environ.get(env_name)
    if not isinstance(value, str) or not value.strip():
        return None
    return value.strip()
