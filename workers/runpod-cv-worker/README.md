# RunPod CV Worker

GPU worker for CV operations used by the canvas resize pipeline.

The worker accepts jobs shaped as `{"input": {...}}` and uses URL-based payloads such as `image_url`, `output_prefix`, `job_id`, `bbox`, and `artifact_urls`. It can run as an HTTP service in a Runpod Pod or as a Runpod serverless handler.

Local models are enabled with `CV_ENABLE_LOCAL_MODELS=true`. Without that flag, model-backed operations return deterministic `needs_model` responses so deployment and integration contracts can be tested safely.

## Provider Adapters

The worker can delegate validated operation payloads to configured HTTP providers without changing frontend code. Configure providers with worker environment variables:

- `CV_ANALYZE_IMAGE_URL` for image analysis.
- `CV_SEGMENT_PRODUCT_URL` for SAM/segmentation-like product masking.
- `CV_EXTRACT_ASSETS_URL` for OCR/asset extraction.
- `CV_CLEAN_BACKGROUND_URL` for inpainting/clean-background.
- `CV_QA_OUTPUT_URL` for QA scoring.

Configured providers receive a JSON `POST` body containing the already validated worker payload. Provider responses are normalized to include `operation`, `job_id`, and `status`; request failures return structured `provider_request_failed` errors instead of crashing the worker.

## Local Model Operations

- `segment_product` loads SAM lazily, writes a PNG mask and cutout, and returns `outputs.mask_url` plus `outputs.cutout_url`.
- `extract_assets` loads EasyOCR lazily, writes a JSON manifest, and returns `assets` plus `outputs.manifest_url`.
- `clean_background` and `qa_output` keep the current scaffold behavior until model implementations are added.

Model and output paths:

- `CV_MODEL_CACHE_DIR=/workspace/models`
- `CV_OUTPUT_DIR=/workspace/outputs`
- `CV_SAM_MODEL=sam2_b.pt`
- `CV_OCR_LANGS=en,es`
- `CV_ENABLE_VITMATTE=false`

Use presigned `http(s)` URLs for images. Direct `s3://` image reads intentionally return `unsupported_image_url` until a storage adapter is configured.

## HTTP Pod Mode

The Docker image defaults to HTTP mode:

```bash
CV_WORKER_MODE=http
PORT=8000
```

Endpoints:

```text
GET  /health
POST /run
```

Example request:

```bash
curl -X POST "https://<pod-id>-8000.proxy.runpod.net/run" \
  -H "content-type: application/json" \
  -d '{
    "input": {
      "operation": "segment_product",
      "job_id": "job-segment",
      "image_url": "https://example.com/source.png",
      "bbox": [10, 20, 110, 220],
      "output_prefix": "jobs/job-segment"
    }
  }'
```

## Build And Deploy To A Pod

Build and push the image:

```bash
docker build -t YOUR_REGISTRY/runpod-cv-worker:latest workers/runpod-cv-worker
docker push YOUR_REGISTRY/runpod-cv-worker:latest
```

Create a Pod with auto-stop:

```bash
set -a
source .env
set +a

runpodctl pod create \
  --name "sam-ocr-cv-worker" \
  --image "YOUR_REGISTRY/runpod-cv-worker:latest" \
  --gpu-id "$RUNPOD_DEFAULT_GPU" \
  --ports "8000/http" \
  --container-disk-size 60 \
  --volume-size "${RUNPOD_DEFAULT_VOLUME_GB:-100}" \
  --volume-mount-path "/workspace" \
  --env '{"CV_WORKER_MODE":"http","CV_ENABLE_LOCAL_MODELS":"true","PORT":"8000","CV_MODEL_CACHE_DIR":"/workspace/models","CV_OUTPUT_DIR":"/workspace/outputs"}' \
  --stop-after 4h
```

For serverless mode, set `CV_WORKER_MODE=serverless` and deploy the same image behind a Runpod serverless endpoint.

## Tests

Run local tests from the repository root:

```bash
PYTHONPATH=workers/runpod-cv-worker/src:workers/runpod-cv-worker python3 -m unittest discover workers/runpod-cv-worker/tests
```
