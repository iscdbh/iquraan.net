# iquraan.net recitation checker — Hugging Face Space (Docker, free CPU)
FROM python:3.13-slim

RUN useradd -m -u 1000 user
ENV HOME=/home/user \
    PATH=/home/user/.local/bin:$PATH \
    HF_HOME=/home/user/.cache/huggingface \
    PYTHONUNBUFFERED=1 \
    OMP_NUM_THREADS=2
WORKDIR /home/user/app

# CPU-only torch keeps the image small
RUN pip install --no-cache-dir torch --index-url https://download.pytorch.org/whl/cpu
COPY requirements.txt .
RUN pip install --no-cache-dir -r requirements.txt

USER user
# The Muaalem model (obadx/muaalem-model-v3_2) is baked into the image so the Space starts fast
RUN python -c "from huggingface_hub import snapshot_download; snapshot_download('obadx/muaalem-model-v3_2', local_dir='/home/user/model')"
ENV MUAALEM_MODEL=/home/user/model HF_HUB_OFFLINE=1

COPY --chown=user core.py app.py ./
EXPOSE 7860
CMD ["uvicorn", "app:app", "--host", "0.0.0.0", "--port", "7860", "--workers", "1"]
