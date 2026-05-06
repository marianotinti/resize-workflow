# Runpod CV Worker Models Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Turn the existing Runpod CV worker scaffold into a single GPU worker image that can run segmentation and OCR operations behind the current contract.

**Architecture:** Keep `workers/runpod-cv-worker` as the boundary used by Runpod jobs. Add focused modules for image IO, artifact writing, lazy model loading, SAM/ViTMatte segmentation, and OCR extraction while preserving current validation and provider adapter behavior. Build on a CUDA/PyTorch base image and cache model files under `/workspace/models`.

**Tech Stack:** Python 3.11, Runpod serverless worker API, PyTorch/CUDA, Ultralytics SAM, Transformers ViTMatte, EasyOCR, Pillow, OpenCV, NumPy, unittest.

---

### Task 1: Local Artifact And Image Utilities

**Files:**
- Create: `workers/runpod-cv-worker/src/cv_worker/images.py`
- Create: `workers/runpod-cv-worker/src/cv_worker/artifacts.py`
- Test: `workers/runpod-cv-worker/tests/test_operations.py`

- [x] **Step 1: Add tests for URL download failures and local artifact paths**

Add tests that inject fake transports or local images so the worker can validate image input without loading models.

- [x] **Step 2: Implement image loading and artifact path resolution**

`images.py` downloads `http(s)` URLs, rejects `s3://` without a configured storage adapter, and opens images as RGB PIL images. `artifacts.py` maps empty or relative `output_prefix` values to local paths under `/workspace/outputs` and returns stable URL-like paths already accepted by the contract.

- [x] **Step 3: Run worker tests**

Run: `PYTHONPATH=workers/runpod-cv-worker/src python3 -m unittest discover workers/runpod-cv-worker/tests`

Expected: PASS.

### Task 2: Lazy Model Runtime

**Files:**
- Create: `workers/runpod-cv-worker/src/cv_worker/model_runtime.py`
- Modify: `workers/runpod-cv-worker/requirements.txt`

- [x] **Step 1: Add tests with injected fake model runtime**

Tests should prove `segment_product` and `extract_assets` can call a runtime without importing GPU libraries during unit tests.

- [x] **Step 2: Implement lazy runtime loaders**

`model_runtime.py` exposes a cached runtime object. It loads SAM and ViTMatte only when segmentation runs, and EasyOCR only when OCR runs. Model cache uses `CV_MODEL_CACHE_DIR` or `/workspace/models`.

- [x] **Step 3: Update dependencies**

Keep `runpod`, add `pillow`, `numpy`, `opencv-python-headless`, `requests`, `ultralytics`, `transformers`, `easyocr`, and rely on the Docker base image for PyTorch.

### Task 3: Implement Segment And OCR Operations

**Files:**
- Modify: `workers/runpod-cv-worker/src/cv_worker/operations.py`
- Create: `workers/runpod-cv-worker/src/cv_worker/segmentation.py`
- Create: `workers/runpod-cv-worker/src/cv_worker/ocr.py`
- Test: `workers/runpod-cv-worker/tests/test_operations.py`

- [x] **Step 1: Preserve provider override behavior**

If `CV_SEGMENT_PRODUCT_URL` or `CV_EXTRACT_ASSETS_URL` is configured, keep delegating to providers before local models run.

- [x] **Step 2: Add runtime injection points**

Allow tests to pass fake model runtimes into operation functions while production uses the cached runtime.

- [x] **Step 3: Return contract-compatible outputs**

`segment_product` writes a PNG mask/cutout and returns `outputs.mask_url` plus crop metadata. `extract_assets` writes a manifest JSON and returns `assets` plus `outputs.manifest_url`.

### Task 4: GPU Docker Image And Validation

**Files:**
- Modify: `workers/runpod-cv-worker/Dockerfile`
- Modify: `workers/runpod-cv-worker/README.md`

- [x] **Step 1: Switch Docker base image**

Use a Runpod/PyTorch CUDA image compatible with RTX 4090 and expose `/workspace/models` as the cache path.

- [x] **Step 2: Document build and Runpod create commands**

Add exact local build, push, and `runpodctl pod create` examples with `--ports`, `--volume-mount-path /workspace`, `--gpu-id "$RUNPOD_DEFAULT_GPU"`, and auto-stop.

- [x] **Step 3: Run validation**

Run Python worker unit tests. Run TypeScript tests if server contract changes.

