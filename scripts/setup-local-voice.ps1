# Ava's local voice: OmniVoice (k2-fsa) in its own Python, everything under the tts folder of this project.
# Downloads about 7 GB: PyTorch with CUDA 12.8 (3.5 GB), the OmniVoice model (3.3 GB) and small libraries.
# Delete the tts folder to remove all of it.
$ErrorActionPreference = "Stop"
$root = Join-Path (Split-Path -Parent $PSScriptRoot) "tts"
New-Item -ItemType Directory -Force $root | Out-Null

# Keep uv's cache, its Python and the Hugging Face cache inside the project, not in your user folder.
$env:UV_CACHE_DIR = "$root\.uv-cache"
$env:UV_PYTHON_INSTALL_DIR = "$root\python"
$env:HF_HOME = "$root\hf"

uv python install 3.12
uv venv "$root\.venv" --python 3.12 --managed-python --allow-existing
$py = "$root\.venv\Scripts\python.exe"

# PyTorch with CUDA from the official PyTorch index; everything else from PyPI.
uv pip install --python $py `
  "torch==2.8.0+cu128" "torchaudio==2.8.0+cu128" "omnivoice==0.2.1" `
  --extra-index-url https://download.pytorch.org/whl/cu128 --index-strategy unsafe-best-match

# The model itself, from Hugging Face (k2-fsa/OmniVoice).
& $py -c "from huggingface_hub import snapshot_download; print(snapshot_download('k2-fsa/OmniVoice'))"

& $py -c "import torch, omnivoice; print('torch', torch.__version__, 'cuda', torch.cuda.is_available(), torch.cuda.get_device_name(0) if torch.cuda.is_available() else '')"
Write-Host "Local voice installed in $root"
