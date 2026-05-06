from __future__ import annotations

import os
from functools import lru_cache
from pathlib import Path
from typing import Any, Sequence


def local_models_enabled() -> bool:
    return os.environ.get("CV_ENABLE_LOCAL_MODELS", "").lower() == "true"


@lru_cache(maxsize=1)
def get_model_runtime() -> "CvModelRuntime":
    return CvModelRuntime()


class CvModelRuntime:
    def __init__(self) -> None:
        self.model_cache_dir = Path(os.environ.get("CV_MODEL_CACHE_DIR", "/workspace/models"))
        self.model_cache_dir.mkdir(parents=True, exist_ok=True)
        os.environ.setdefault("TORCH_HOME", str(self.model_cache_dir / "torch"))
        os.environ.setdefault("HF_HOME", str(self.model_cache_dir / "huggingface"))
        os.environ.setdefault("YOLO_CONFIG_DIR", str(self.model_cache_dir / "ultralytics"))
        self._sam: Any | None = None
        self._ocr_reader: Any | None = None

    def segment_product(self, image: Any, bbox: Sequence[float]) -> dict[str, Any]:
        import cv2
        import numpy as np
        from PIL import Image

        sam = self._load_sam()
        results = sam(image, bboxes=[list(bbox)], verbose=False)
        if not results or results[0].masks is None:
            raise RuntimeError("SAM did not return a product mask.")

        mask = results[0].masks.data[0].cpu().numpy()
        mask_uint8 = (mask * 255).clip(0, 255).astype(np.uint8)
        image_array = np.array(image.convert("RGB"))
        if mask_uint8.shape != image_array.shape[:2]:
            mask_uint8 = cv2.resize(
                mask_uint8,
                (image_array.shape[1], image_array.shape[0]),
                interpolation=cv2.INTER_NEAREST,
            )

        alpha = self._maybe_refine_alpha(image, mask_uint8)
        rgba = np.zeros((image_array.shape[0], image_array.shape[1], 4), dtype=np.uint8)
        rgba[:, :, :3] = image_array
        rgba[:, :, 3] = alpha

        x1, y1, x2, y2 = [float(value) for value in bbox]
        return {
            "mask": Image.fromarray(mask_uint8, mode="L"),
            "cutout": Image.fromarray(rgba, mode="RGBA"),
            "crop": {"x": x1, "y": y1, "width": x2 - x1, "height": y2 - y1},
        }

    def extract_assets(self, image: Any) -> list[dict[str, Any]]:
        import numpy as np

        reader = self._load_ocr_reader()
        results = reader.readtext(np.array(image.convert("RGB")))
        assets: list[dict[str, Any]] = []
        for bbox_points, text, confidence in results:
            xs = [float(point[0]) for point in bbox_points]
            ys = [float(point[1]) for point in bbox_points]
            assets.append(
                {
                    "kind": "text",
                    "text": str(text),
                    "confidence": float(confidence),
                    "bbox": [min(xs), min(ys), max(xs), max(ys)],
                }
            )
        return assets

    def _load_sam(self) -> Any:
        if self._sam is None:
            from ultralytics import SAM

            model_name = os.environ.get("CV_SAM_MODEL", "sam2_b.pt")
            self._sam = SAM(model_name)
        return self._sam

    def _load_ocr_reader(self) -> Any:
        if self._ocr_reader is None:
            import easyocr

            languages = [lang.strip() for lang in os.environ.get("CV_OCR_LANGS", "en,es").split(",") if lang.strip()]
            self._ocr_reader = easyocr.Reader(languages, gpu=True, model_storage_directory=str(self.model_cache_dir / "easyocr"))
        return self._ocr_reader

    def _maybe_refine_alpha(self, image: Any, mask_uint8: Any) -> Any:
        if os.environ.get("CV_ENABLE_VITMATTE", "false").lower() != "true":
            return mask_uint8

        try:
            import cv2
            import numpy as np
            import torch
            from PIL import Image
            from transformers import VitMatteForImageMatting, VitMatteImageProcessor

            processor = VitMatteImageProcessor.from_pretrained("hustvl/vitmatte-small-composition-1k")
            model = VitMatteForImageMatting.from_pretrained("hustvl/vitmatte-small-composition-1k")
            device = "cuda" if torch.cuda.is_available() else "cpu"
            model = model.to(device)
            model.eval()

            kernel = np.ones((15, 15), np.uint8)
            eroded = cv2.erode(mask_uint8, kernel, iterations=1)
            dilated = cv2.dilate(mask_uint8, kernel, iterations=2)
            trimap = np.zeros_like(mask_uint8)
            trimap[dilated == 255] = 128
            trimap[eroded == 255] = 255

            inputs = processor(images=image, trimaps=Image.fromarray(trimap).convert("L"), return_tensors="pt").to(device)
            with torch.no_grad():
                outputs = model(**inputs)
            return (outputs.alphas.squeeze().cpu().numpy() * 255).clip(0, 255).astype(np.uint8)
        except Exception:
            return mask_uint8
