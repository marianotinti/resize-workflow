from __future__ import annotations

import os
import urllib.request
from io import BytesIO
from pathlib import Path
from typing import Callable
from urllib.parse import urlparse

from PIL import Image, UnidentifiedImageError


ImageTransport = Callable[[str], bytes]


class ImageLoadError(RuntimeError):
    def __init__(self, code: str, message: str) -> None:
        super().__init__(message)
        self.code = code


def default_image_transport(url: str) -> bytes:
    timeout_seconds = float(os.environ.get("CV_IMAGE_FETCH_TIMEOUT_SECONDS", "30"))
    with urllib.request.urlopen(url, timeout=timeout_seconds) as response:
        return response.read()


def load_image_from_url(url: str, transport: ImageTransport | None = None) -> Image.Image:
    if url.startswith("s3://"):
        raise ImageLoadError(
            "unsupported_image_url",
            "s3:// image inputs require a storage adapter or presigned http(s) URL.",
        )

    try:
        data = _read_image_bytes(url, transport=transport)
        with Image.open(BytesIO(data)) as image:
            return image.convert("RGB")
    except ImageLoadError:
        raise
    except UnidentifiedImageError as error:
        raise ImageLoadError("invalid_image", "image_url did not resolve to a readable image.") from error
    except Exception as error:
        raise ImageLoadError("image_fetch_failed", str(error)) from error


def _read_image_bytes(url: str, transport: ImageTransport | None = None) -> bytes:
    if url.startswith("file://"):
        parsed = urlparse(url)
        return Path(parsed.path).read_bytes()

    if url.startswith(("http://", "https://")):
        selected_transport = transport or default_image_transport
        return selected_transport(url)

    raise ImageLoadError("unsupported_image_url", "image_url must use http(s), file://, or a configured storage adapter.")
