FROM runpod/pytorch:1.0.2-cu1281-torch280-ubuntu2404

WORKDIR /app

RUN apt-get update \
    && apt-get install -y --no-install-recommends libgl1 libglib2.0-0 \
    && rm -rf /var/lib/apt/lists/*

COPY requirements.txt .
RUN pip install --no-cache-dir -r requirements.txt

COPY handler.py .
COPY src ./src

ENV PYTHONPATH=/app/src
ENV CV_WORKER_MODE=http
ENV CV_ENABLE_LOCAL_MODELS=true
ENV CV_MODEL_CACHE_DIR=/workspace/models
ENV CV_OUTPUT_DIR=/workspace/outputs
ENV PORT=8000

EXPOSE 8000

CMD ["python", "handler.py"]
