from __future__ import annotations

import os
from typing import Any, Mapping

from fastapi import FastAPI

from cv_worker.operations import handle_job


def handler(job: Mapping[str, Any]) -> dict[str, Any]:
    return handle_job(job)


def create_app() -> FastAPI:
    app = FastAPI(title="Runpod CV Worker")

    @app.get("/health")
    def health() -> dict[str, str]:
        return {"status": "ready", "service": "runpod-cv-worker"}

    @app.post("/run")
    def run(job: dict[str, Any]) -> dict[str, Any]:
        return handler(job)

    return app


app = create_app()


if __name__ == "__main__":
    if os.environ.get("CV_WORKER_MODE", "serverless").lower() == "http":
        import uvicorn

        uvicorn.run(app, host="0.0.0.0", port=int(os.environ.get("PORT", "8000")))
    else:
        import runpod

        runpod.serverless.start({"handler": handler})
