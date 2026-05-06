from __future__ import annotations

from dataclasses import dataclass
from typing import Any, Mapping


ANALYZE_IMAGE = "analyze_image"
SEGMENT_PRODUCT = "segment_product"
EXTRACT_ASSETS = "extract_assets"
CLEAN_BACKGROUND = "clean_background"
QA_OUTPUT = "qa_output"

SUPPORTED_OPERATIONS = {
    ANALYZE_IMAGE,
    SEGMENT_PRODUCT,
    EXTRACT_ASSETS,
    CLEAN_BACKGROUND,
    QA_OUTPUT,
}

MODEL_STATUS = "needs_model"
ACCEPTED_STATUS = "accepted"

URL_SCHEMES = ("http://", "https://", "s3://", "file://")


@dataclass(frozen=True)
class WorkerInput:
    operation: str
    job_id: str
    payload: Mapping[str, Any]


class ValidationError(ValueError):
    def __init__(self, code: str, message: str, field: str | None = None) -> None:
        super().__init__(message)
        self.code = code
        self.field = field

    def to_response(self) -> dict[str, Any]:
        error: dict[str, Any] = {"code": self.code, "message": str(self)}
        if self.field is not None:
            error["field"] = self.field
        return {"status": "error", "error": error}


def require_mapping(value: Any, code: str, message: str) -> Mapping[str, Any]:
    if not isinstance(value, Mapping):
        raise ValidationError(code, message)
    return value


def require_text(payload: Mapping[str, Any], field: str) -> str:
    value = payload.get(field)
    if not isinstance(value, str) or not value.strip():
        raise ValidationError("missing_field", f"{field} is required.", field)
    return value.strip()


def require_url(payload: Mapping[str, Any], field: str = "image_url") -> str:
    value = require_text(payload, field)
    if not is_url(value):
        raise ValidationError(
            "invalid_url",
            f"{field} must be an http(s) or s3 URL, not inline image data.",
            field,
        )
    return value


def is_url(value: str) -> bool:
    return value.startswith(URL_SCHEMES)


def validate_operation_input(payload: Mapping[str, Any]) -> WorkerInput:
    operation = payload.get("operation")
    if not isinstance(operation, str) or not operation.strip():
        raise ValidationError("missing_field", "operation is required.", "operation")

    operation = operation.strip()
    if operation not in SUPPORTED_OPERATIONS:
        raise ValidationError("unknown_operation", f"Unsupported operation: {operation}")

    job_id = require_text(payload, "job_id")
    return WorkerInput(operation=operation, job_id=job_id, payload=payload)


def validate_bbox(value: Any) -> tuple[float, float, float, float]:
    if not isinstance(value, (list, tuple)) or len(value) != 4:
        raise ValidationError("invalid_bbox", "bbox must contain four numeric values.", "bbox")

    numbers: list[float] = []
    for item in value:
        if isinstance(item, bool) or not isinstance(item, (int, float)):
            raise ValidationError("invalid_bbox", "bbox must contain four numeric values.", "bbox")
        numbers.append(float(item))

    x1, y1, x2, y2 = numbers
    if x2 <= x1 or y2 <= y1:
        raise ValidationError("invalid_bbox", "bbox must satisfy x2>x1 and y2>y1.", "bbox")

    return x1, y1, x2, y2


def output_location(
    output_prefix: Any,
    operation: str,
    job_id: str,
    filename: str,
) -> str:
    prefix = output_prefix.strip().rstrip("/") if isinstance(output_prefix, str) else ""
    if not prefix:
        prefix = f"outputs/{job_id}"
    return f"{prefix}/{operation}/{filename}"
