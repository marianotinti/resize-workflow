import json
import os
import tempfile
import urllib.error
import unittest
import urllib.request
from pathlib import Path
from unittest.mock import patch

from PIL import Image

from cv_worker.operations import handle_job
from cv_worker.providers import call_configured_provider, normalize_provider_response


PROVIDER_ENV_VARS = {
    "CV_ANALYZE_IMAGE_URL": "",
    "CV_SEGMENT_PRODUCT_URL": "",
    "CV_EXTRACT_ASSETS_URL": "",
    "CV_CLEAN_BACKGROUND_URL": "",
    "CV_QA_OUTPUT_URL": "",
}


class FakeCvRuntime:
    def segment_product(self, image, bbox):
        width, height = image.size
        mask = Image.new("L", (width, height), 0)
        cutout = Image.new("RGBA", (width, height), (255, 0, 0, 255))
        return {
            "mask": mask,
            "cutout": cutout,
            "crop": {
                "x": float(bbox[0]),
                "y": float(bbox[1]),
                "width": float(bbox[2] - bbox[0]),
                "height": float(bbox[3] - bbox[1]),
            },
        }

    def extract_assets(self, image):
        return [
            {
                "kind": "text",
                "text": "SALE",
                "confidence": 0.98,
                "bbox": [1.0, 2.0, 30.0, 12.0],
            }
        ]


def create_source_image(path: Path) -> None:
    Image.new("RGB", (64, 32), (255, 255, 255)).save(path)


class HandleJobValidationTests(unittest.TestCase):
    def test_missing_input_returns_validation_error(self):
        result = handle_job({})

        self.assertEqual(result["status"], "error")
        self.assertEqual(result["error"]["code"], "missing_input")
        self.assertIn("input", result["error"]["message"])

    def test_unknown_operation_returns_validation_error(self):
        result = handle_job({"input": {"operation": "resize_canvas", "job_id": "job-1"}})

        self.assertEqual(result["status"], "error")
        self.assertEqual(result["error"]["code"], "unknown_operation")
        self.assertIn("resize_canvas", result["error"]["message"])


class WorkerUtilityTests(unittest.TestCase):
    def test_s3_image_urls_return_structured_error_without_storage_adapter(self):
        result = handle_job(
            {
                "input": {
                    "operation": "segment_product",
                    "image_url": "s3://bucket/source.png",
                    "job_id": "job-segment",
                    "bbox": [0, 0, 10, 10],
                }
            },
            runtime=FakeCvRuntime(),
        )

        self.assertEqual(result["status"], "error")
        self.assertEqual(result["error"]["code"], "unsupported_image_url")
        self.assertEqual(result["operation"], "segment_product")
        self.assertEqual(result["job_id"], "job-segment")

    def test_local_output_prefix_writes_artifacts_under_configured_output_dir(self):
        with tempfile.TemporaryDirectory() as temp_dir:
            source_path = Path(temp_dir) / "source.png"
            output_dir = Path(temp_dir) / "outputs"
            create_source_image(source_path)

            with patch.dict(os.environ, {"CV_OUTPUT_DIR": str(output_dir)}):
                result = handle_job(
                    {
                        "input": {
                            "operation": "segment_product",
                            "image_url": source_path.as_uri(),
                            "job_id": "job-segment",
                            "bbox": [5, 6, 25, 26],
                            "output_prefix": "jobs/job-segment",
                        }
                    },
                    runtime=FakeCvRuntime(),
                )

            self.assertEqual(result["status"], "completed")
            self.assertEqual(result["operation"], "segment_product")
            self.assertEqual(result["job_id"], "job-segment")
            self.assertEqual(result["crop"], {"x": 5.0, "y": 6.0, "width": 20.0, "height": 20.0})
            self.assertTrue(result["outputs"]["mask_url"].endswith("/jobs/job-segment/segment_product/job-segment-mask.png"))
            self.assertTrue(result["outputs"]["cutout_url"].endswith("/jobs/job-segment/segment_product/job-segment-cutout.png"))


class ProviderAdapterTests(unittest.TestCase):
    def setUp(self):
        self.env_patcher = patch.dict(os.environ, PROVIDER_ENV_VARS)
        self.env_patcher.start()

    def tearDown(self):
        self.env_patcher.stop()

    def test_normalized_response_uses_worker_operation_and_job_id(self):
        result = normalize_provider_response(
            "segment_product",
            "worker-job",
            {
                "operation": "wrong_operation",
                "job_id": "provider-job",
                "status": "completed",
            },
        )

        self.assertEqual(result["operation"], "segment_product")
        self.assertEqual(result["job_id"], "worker-job")

    def test_normalized_response_preserves_provider_identifiers_as_metadata(self):
        result = normalize_provider_response(
            "segment_product",
            "worker-job",
            {
                "operation": "wrong_operation",
                "job_id": "provider-job",
                "outputs": {"mask_url": "s3://bucket/mask.png"},
            },
        )

        self.assertEqual(
            result["provider_metadata"],
            {
                "provider_operation": "wrong_operation",
                "provider_job_id": "provider-job",
            },
        )

    def test_normalized_response_ignores_non_object_provider_metadata(self):
        result = normalize_provider_response(
            "segment_product",
            "worker-job",
            {
                "operation": "wrong_operation",
                "job_id": "provider-job",
                "provider_metadata": ["not", "an", "object"],
            },
        )

        self.assertEqual(result["operation"], "segment_product")
        self.assertEqual(result["job_id"], "worker-job")
        self.assertEqual(
            result["provider_metadata"],
            {
                "provider_operation": "wrong_operation",
                "provider_job_id": "provider-job",
            },
        )

    def test_default_transport_invalid_json_returns_structured_provider_error(self):
        class InvalidJsonResponse:
            def __enter__(self):
                return self

            def __exit__(self, exc_type, exc_value, traceback):
                return False

            def read(self):
                return b"{invalid-json"

        with (
            patch.dict(os.environ, {"CV_SEGMENT_PRODUCT_URL": "https://providers.example/segment"}),
            patch("urllib.request.urlopen", return_value=InvalidJsonResponse()),
        ):
            result = call_configured_provider(
                "segment_product",
                {"operation": "segment_product", "job_id": "job-segment"},
            )

        self.assertIsNotNone(result)
        self.assertEqual(result["status"], "error")
        self.assertEqual(result["operation"], "segment_product")
        self.assertEqual(result["job_id"], "job-segment")
        self.assertEqual(result["error"]["code"], "provider_request_failed")
        self.assertEqual(result["error"]["provider_url"], "https://providers.example/segment")

    def test_default_transport_non_object_json_returns_structured_provider_error(self):
        class NonObjectJsonResponse:
            def __enter__(self):
                return self

            def __exit__(self, exc_type, exc_value, traceback):
                return False

            def read(self):
                return b"[]"

        with (
            patch.dict(os.environ, {"CV_SEGMENT_PRODUCT_URL": "https://providers.example/segment"}),
            patch("urllib.request.urlopen", return_value=NonObjectJsonResponse()),
        ):
            result = call_configured_provider(
                "segment_product",
                {"operation": "segment_product", "job_id": "job-segment"},
            )

        self.assertIsNotNone(result)
        self.assertEqual(result["status"], "error")
        self.assertEqual(result["operation"], "segment_product")
        self.assertEqual(result["job_id"], "job-segment")
        self.assertEqual(result["error"]["code"], "provider_request_failed")
        self.assertIn("JSON object", result["error"]["message"])

    def test_default_transport_exception_returns_structured_provider_error(self):
        with (
            patch.dict(os.environ, {"CV_SEGMENT_PRODUCT_URL": "https://providers.example/segment"}),
            patch("urllib.request.urlopen", side_effect=TimeoutError("provider timed out")),
        ):
            result = call_configured_provider(
                "segment_product",
                {"operation": "segment_product", "job_id": "job-segment"},
            )

        self.assertIsNotNone(result)
        self.assertEqual(result["status"], "error")
        self.assertEqual(result["operation"], "segment_product")
        self.assertEqual(result["job_id"], "job-segment")
        self.assertEqual(result["error"]["code"], "provider_request_failed")
        self.assertIn("provider timed out", result["error"]["message"])

    def test_default_transport_http_error_returns_structured_provider_error(self):
        http_error = urllib.error.HTTPError(
            "https://providers.example/segment",
            503,
            "Service Unavailable",
            hdrs=None,
            fp=None,
        )

        with (
            patch.dict(os.environ, {"CV_SEGMENT_PRODUCT_URL": "https://providers.example/segment"}),
            patch("urllib.request.urlopen", side_effect=http_error),
        ):
            result = call_configured_provider(
                "segment_product",
                {"operation": "segment_product", "job_id": "job-segment"},
            )

        self.assertIsNotNone(result)
        self.assertEqual(result["status"], "error")
        self.assertEqual(result["operation"], "segment_product")
        self.assertEqual(result["job_id"], "job-segment")
        self.assertEqual(result["error"]["code"], "provider_request_failed")
        self.assertIn("HTTP Error 503", result["error"]["message"])


class WorkerOperationTests(unittest.TestCase):
    def setUp(self):
        self.env_patcher = patch.dict(os.environ, PROVIDER_ENV_VARS)
        self.env_patcher.start()

    def tearDown(self):
        self.env_patcher.stop()

    def test_analyze_image_accepts_url_payload(self):
        result = handle_job(
            {
                "input": {
                    "operation": "analyze_image",
                    "image_url": "https://example.com/source.png",
                    "job_id": "job-analyze",
                }
            }
        )

        self.assertEqual(result["operation"], "analyze_image")
        self.assertEqual(result["job_id"], "job-analyze")
        self.assertEqual(result["status"], "needs_model")
        self.assertEqual(result["candidates"], [])
        self.assertEqual(result["source"]["image_url"], "https://example.com/source.png")

    def test_segment_product_derives_crop_geometry_and_output_placeholder(self):
        result = handle_job(
            {
                "input": {
                    "operation": "segment_product",
                    "image_url": "https://example.com/source.png",
                    "job_id": "job-segment",
                    "bbox": [10, 20, 110, 220],
                    "output_prefix": "s3://bucket/jobs/job-segment",
                }
            }
        )

        self.assertEqual(result["operation"], "segment_product")
        self.assertEqual(result["job_id"], "job-segment")
        self.assertEqual(result["status"], "needs_model")
        self.assertEqual(
            result["crop"],
            {"x": 10.0, "y": 20.0, "width": 100.0, "height": 200.0},
        )
        self.assertEqual(
            result["outputs"]["mask_url"],
            "s3://bucket/jobs/job-segment/segment_product/job-segment-mask.png",
        )

    def test_segment_product_rejects_invalid_bbox(self):
        result = handle_job(
            {
                "input": {
                    "operation": "segment_product",
                    "image_url": "https://example.com/source.png",
                    "job_id": "job-segment",
                    "bbox": [10, 20, 5, 220],
                }
            }
        )

        self.assertEqual(result["status"], "error")
        self.assertEqual(result["error"]["code"], "invalid_bbox")

    def test_extract_assets_returns_structured_placeholder_assets(self):
        result = handle_job(
            {
                "input": {
                    "operation": "extract_assets",
                    "image_url": "https://example.com/source.png",
                    "job_id": "job-assets",
                    "output_prefix": "s3://bucket/jobs/job-assets",
                }
            }
        )

        self.assertEqual(result["operation"], "extract_assets")
        self.assertEqual(result["job_id"], "job-assets")
        self.assertEqual(result["status"], "needs_model")
        self.assertEqual(result["assets"], [])
        self.assertEqual(
            result["outputs"]["manifest_url"],
            "s3://bucket/jobs/job-assets/extract_assets/job-assets-assets.json",
        )

    def test_clean_background_accepts_valid_url_payload(self):
        result = handle_job(
            {
                "input": {
                    "operation": "clean_background",
                    "image_url": "https://example.com/source.png",
                    "job_id": "job-clean",
                    "output_prefix": "s3://bucket/jobs/job-clean",
                }
            }
        )

        self.assertEqual(result["operation"], "clean_background")
        self.assertEqual(result["status"], "needs_model")
        self.assertEqual(
            result["outputs"]["image_url"],
            "s3://bucket/jobs/job-clean/clean_background/job-clean-clean.png",
        )

    def test_qa_output_accepts_artifact_urls(self):
        result = handle_job(
            {
                "input": {
                    "operation": "qa_output",
                    "job_id": "job-qa",
                    "artifact_urls": [
                        "s3://bucket/jobs/job-qa/output-1.png",
                        "s3://bucket/jobs/job-qa/output-2.png",
                    ],
                }
            }
        )

        self.assertEqual(result["operation"], "qa_output")
        self.assertEqual(result["job_id"], "job-qa")
        self.assertEqual(result["status"], "accepted")
        self.assertEqual(result["checks"], [])
        self.assertEqual(result["artifact_count"], 2)

    def test_qa_output_rejects_invalid_artifact_urls(self):
        result = handle_job(
            {
                "input": {
                    "operation": "qa_output",
                    "job_id": "job-qa",
                    "artifact_urls": ["not-a-url"],
                }
            }
        )

        self.assertEqual(result["status"], "error")
        self.assertEqual(result["error"]["code"], "invalid_url")
        self.assertEqual(result["error"]["field"], "artifact_urls")

    def test_missing_required_field_reports_field_name(self):
        result = handle_job({"input": {"operation": "clean_background", "job_id": "job-clean"}})

        self.assertEqual(result["status"], "error")
        self.assertEqual(result["error"]["code"], "missing_field")
        self.assertEqual(result["error"]["field"], "image_url")

    def test_configured_segment_product_calls_provider_transport_with_payload(self):
        calls = []

        def transport(url, payload):
            calls.append((url, payload))
            return {"status": "completed", "outputs": {"mask_url": "s3://bucket/job-segment/mask.png"}}

        with patch.dict(os.environ, {"CV_SEGMENT_PRODUCT_URL": "https://providers.example/segment"}):
            result = handle_job(
                {
                    "input": {
                        "operation": "segment_product",
                        "image_url": "https://example.com/source.png",
                        "job_id": "job-segment",
                        "bbox": [10, 20, 110, 220],
                        "output_prefix": "s3://bucket/jobs/job-segment",
                    }
                },
                transport=transport,
            )

        self.assertEqual(len(calls), 1)
        self.assertEqual(calls[0][0], "https://providers.example/segment")
        self.assertEqual(result["operation"], "segment_product")
        self.assertEqual(result["job_id"], "job-segment")
        self.assertEqual(result["status"], "completed")
        self.assertEqual(result["outputs"]["mask_url"], "s3://bucket/job-segment/mask.png")
        self.assertEqual(calls[0][1]["image_url"], "https://example.com/source.png")
        self.assertEqual(calls[0][1]["bbox"], [10, 20, 110, 220])
        self.assertEqual(calls[0][1]["output_prefix"], "s3://bucket/jobs/job-segment")

    def test_segment_product_with_injected_runtime_writes_mask_and_cutout(self):
        with tempfile.TemporaryDirectory() as temp_dir:
            source_path = Path(temp_dir) / "source.png"
            output_dir = Path(temp_dir) / "outputs"
            create_source_image(source_path)

            with patch.dict(os.environ, {"CV_OUTPUT_DIR": str(output_dir)}):
                result = handle_job(
                    {
                        "input": {
                            "operation": "segment_product",
                            "image_url": source_path.as_uri(),
                            "job_id": "job-segment",
                            "bbox": [10, 20, 30, 28],
                        }
                    },
                    runtime=FakeCvRuntime(),
                )

            self.assertEqual(result["status"], "completed")
            self.assertTrue(result["outputs"]["mask_url"].startswith("file://"))
            self.assertTrue(result["outputs"]["cutout_url"].startswith("file://"))
            self.assertTrue(Path(result["outputs"]["mask_url"].removeprefix("file://")).exists())
            self.assertTrue(Path(result["outputs"]["cutout_url"].removeprefix("file://")).exists())

    def test_segment_product_uploads_s3_outputs_with_presigned_put_urls(self):
        with tempfile.TemporaryDirectory() as temp_dir:
            source_path = Path(temp_dir) / "source.png"
            create_source_image(source_path)
            uploads = []

            class FakeResponse:
                def __enter__(self):
                    return self

                def __exit__(self, exc_type, exc, tb):
                    return False

                def read(self):
                    return b""

            def fake_urlopen(request, timeout=30):
                uploads.append(
                    {
                        "url": request.full_url,
                        "method": request.get_method(),
                        "content_type": request.headers.get("Content-type"),
                        "body_length": len(request.data or b""),
                    }
                )
                return FakeResponse()

            with patch.object(urllib.request, "urlopen", fake_urlopen):
                result = handle_job(
                    {
                        "input": {
                            "operation": "segment_product",
                            "image_url": source_path.as_uri(),
                            "job_id": "job-segment",
                            "bbox": [10, 20, 30, 28],
                            "output_prefix": "s3://resize-artifacts/jobs/job-segment",
                            "presigned_outputs": {
                                "segment_product/job-segment-mask.png": "https://signed.example/mask",
                                "segment_product/job-segment-cutout.png": "https://signed.example/cutout",
                            },
                        }
                    },
                    runtime=FakeCvRuntime(),
                )

            self.assertEqual(result["status"], "completed")
            self.assertEqual(result["outputs"]["mask_url"], "s3://resize-artifacts/jobs/job-segment/segment_product/job-segment-mask.png")
            self.assertEqual(result["outputs"]["cutout_url"], "s3://resize-artifacts/jobs/job-segment/segment_product/job-segment-cutout.png")
            self.assertEqual(result["outputs"]["mask_presigned_url"], "https://signed.example/mask")
            self.assertEqual(result["outputs"]["cutout_presigned_url"], "https://signed.example/cutout")
            self.assertEqual([upload["method"] for upload in uploads], ["PUT", "PUT"])
            self.assertEqual(all(upload["body_length"] > 0 for upload in uploads), True)

    def test_extract_assets_with_injected_runtime_writes_manifest(self):
        with tempfile.TemporaryDirectory() as temp_dir:
            source_path = Path(temp_dir) / "source.png"
            output_dir = Path(temp_dir) / "outputs"
            create_source_image(source_path)

            with patch.dict(os.environ, {"CV_OUTPUT_DIR": str(output_dir)}):
                result = handle_job(
                    {
                        "input": {
                            "operation": "extract_assets",
                            "image_url": source_path.as_uri(),
                            "job_id": "job-assets",
                            "output_prefix": "jobs/job-assets",
                        }
                    },
                    runtime=FakeCvRuntime(),
                )

            self.assertEqual(result["status"], "completed")
            self.assertEqual(result["assets"][0]["text"], "SALE")
            manifest_path = Path(result["outputs"]["manifest_url"].removeprefix("file://"))
            self.assertTrue(manifest_path.exists())
            self.assertEqual(json.loads(manifest_path.read_text())["assets"][0]["text"], "SALE")

    def test_provider_response_missing_required_fields_is_normalized(self):
        def transport(url, payload):
            return {"outputs": {"mask_url": "s3://bucket/job-segment/mask.png"}}

        with patch.dict(os.environ, {"CV_SEGMENT_PRODUCT_URL": "https://providers.example/segment"}):
            result = handle_job(
                {
                    "input": {
                        "operation": "segment_product",
                        "image_url": "https://example.com/source.png",
                        "job_id": "job-segment",
                        "bbox": [10, 20, 110, 220],
                    }
                },
                transport=transport,
            )

        self.assertEqual(result["operation"], "segment_product")
        self.assertEqual(result["job_id"], "job-segment")
        self.assertEqual(result["status"], "completed")
        self.assertEqual(result["outputs"]["mask_url"], "s3://bucket/job-segment/mask.png")

    def test_provider_failure_returns_structured_error(self):
        def transport(url, payload):
            raise RuntimeError("connection refused")

        with patch.dict(os.environ, {"CV_SEGMENT_PRODUCT_URL": "https://providers.example/segment"}):
            result = handle_job(
                {
                    "input": {
                        "operation": "segment_product",
                        "image_url": "https://example.com/source.png",
                        "job_id": "job-segment",
                        "bbox": [10, 20, 110, 220],
                    }
                },
                transport=transport,
            )

        self.assertEqual(result["status"], "error")
        self.assertEqual(result["operation"], "segment_product")
        self.assertEqual(result["job_id"], "job-segment")
        self.assertEqual(result["error"]["code"], "provider_request_failed")
        self.assertEqual(result["error"]["operation"], "segment_product")
        self.assertEqual(result["error"]["provider_url"], "https://providers.example/segment")
        self.assertIn("connection refused", result["error"]["message"])

    def test_configured_clean_background_calls_expected_provider_url(self):
        calls = []

        def transport(url, payload):
            calls.append((url, payload))
            return {"outputs": {"image_url": "s3://bucket/job-clean/clean.png"}}

        with patch.dict(os.environ, {"CV_CLEAN_BACKGROUND_URL": "https://providers.example/inpaint"}):
            result = handle_job(
                {
                    "input": {
                        "operation": "clean_background",
                        "image_url": "https://example.com/source.png",
                        "job_id": "job-clean",
                        "output_prefix": "s3://bucket/jobs/job-clean",
                    }
                },
                transport=transport,
            )

        self.assertEqual(calls[0][0], "https://providers.example/inpaint")
        self.assertEqual(calls[0][1]["operation"], "clean_background")
        self.assertEqual(calls[0][1]["job_id"], "job-clean")
        self.assertEqual(result["operation"], "clean_background")
        self.assertEqual(result["job_id"], "job-clean")
        self.assertEqual(result["status"], "completed")

    def test_configured_extract_assets_calls_expected_provider_url(self):
        calls = []

        def transport(url, payload):
            calls.append((url, payload))
            return {"assets": [{"kind": "text", "text": "SALE"}]}

        with patch.dict(os.environ, {"CV_EXTRACT_ASSETS_URL": "https://providers.example/ocr"}):
            result = handle_job(
                {
                    "input": {
                        "operation": "extract_assets",
                        "image_url": "https://example.com/source.png",
                        "job_id": "job-assets",
                        "output_prefix": "s3://bucket/jobs/job-assets",
                    }
                },
                transport=transport,
            )

        self.assertEqual(calls[0][0], "https://providers.example/ocr")
        self.assertEqual(calls[0][1]["operation"], "extract_assets")
        self.assertEqual(calls[0][1]["job_id"], "job-assets")
        self.assertEqual(result["operation"], "extract_assets")
        self.assertEqual(result["job_id"], "job-assets")
        self.assertEqual(result["status"], "completed")
        self.assertEqual(result["assets"], [{"kind": "text", "text": "SALE"}])

    def test_configured_qa_output_calls_provider_after_validation(self):
        calls = []

        def transport(url, payload):
            calls.append((url, payload))
            return {"checks": [{"name": "exact_size", "status": "pass"}]}

        with patch.dict(os.environ, {"CV_QA_OUTPUT_URL": "https://providers.example/qa"}):
            result = handle_job(
                {
                    "input": {
                        "operation": "qa_output",
                        "job_id": "job-qa",
                        "artifact_urls": ["s3://bucket/jobs/job-qa/output-1.png"],
                    }
                },
                transport=transport,
            )

        self.assertEqual(calls[0][0], "https://providers.example/qa")
        self.assertEqual(calls[0][1]["artifact_urls"], ["s3://bucket/jobs/job-qa/output-1.png"])
        self.assertEqual(result["operation"], "qa_output")
        self.assertEqual(result["job_id"], "job-qa")
        self.assertEqual(result["status"], "completed")
        self.assertEqual(result["checks"], [{"name": "exact_size", "status": "pass"}])


if __name__ == "__main__":
    unittest.main()
