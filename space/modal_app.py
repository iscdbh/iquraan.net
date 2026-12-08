"""iquraan.net recitation checker on Modal (serverless CPU, free monthly credits).

Deploy:  cd space && modal deploy modal_app.py
The same FastAPI app as the Docker/Hugging Face version (app.py + core.py).
"""
from pathlib import Path

import modal

HERE = Path(__file__).parent

image = (
    modal.Image.debian_slim(python_version="3.12")
    .pip_install("torch", index_url="https://download.pytorch.org/whl/cpu")
    .pip_install(
        "quran-muaalem==0.4.0",
        "quran-transcript==0.7.1",
        "transformers==5.26.0",
        "huggingface_hub==2.6.0",
        "numpy==2.5.5",
        "Levenshtein==0.27.6",
        "fastapi==0.165.2",
    )
    # the Muaalem model (obadx/muaalem-model-v3_2, MIT) is baked into the image: no download at start
    .run_commands(
        "python -c \"from huggingface_hub import snapshot_download; "
        "snapshot_download('obadx/muaalem-model-v3_2', local_dir='/model')\""
    )
    .env({"MUAALEM_MODEL": "/model", "HF_HUB_OFFLINE": "1", "TORCH_THREADS": "8", "OMP_NUM_THREADS": "8"})
    .add_local_file(HERE / "core.py", "/root/core.py")
    .add_local_file(HERE / "app.py", "/root/app.py")
)

app = modal.App("iquraan-muaalem", image=image)


@app.function(
    cpu=4.0,              # 4 physical cores (8 vCPU): an ayah is checked in about half the time
    memory=6144,          # the model takes ~2.5 GB
    timeout=180,
    scaledown_window=240,  # stay warm 4 minutes after the last ayah, then sleep (no cost while asleep)
    max_containers=2,
)
@modal.concurrent(max_inputs=8)
@modal.asgi_app()
def web():
    from app import app as fastapi_app
    return fastapi_app
