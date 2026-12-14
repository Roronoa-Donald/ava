# Ava voice input: downloads whisper.cpp (CUDA build for NVIDIA GPUs) and a
# multilingual speech model into this project's stt folder. Nothing is installed
# system-wide; delete the stt folder to remove it.
#
#   whisper-bin-win-cuda-12.4.0-x64.zip   ~735 MB  official ggml-org/whisper.cpp GitHub release b5907 (2026-11-20)
#   ggml-large-v3-turbo-q5_0.bin          ~574 MB  official ggerganov/whisper.cpp model repo on Hugging Face
#
# Run:  powershell -ExecutionPolicy Bypass -File scripts\setup-voice-input.ps1

$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'   # Invoke-WebRequest is far faster without the progress bar

$root   = Split-Path -Parent $PSScriptRoot
$stt    = Join-Path $root 'stt'
$models = Join-Path $stt 'models'
New-Item -ItemType Directory -Force -Path $stt, $models | Out-Null

$zipUrl   = 'https://github.com/ggml-org/whisper.cpp/releases/download/b5907/whisper-bin-win-cuda-12.4.0-x64.zip'
$zipPath  = Join-Path $stt 'whisper-bin-win-cuda-12.4.0-x64.zip'
$binDir   = Join-Path $stt 'whisper'
$modelUrl = 'https://huggingface.co/ggerganov/whisper.cpp/resolve/main/ggml-large-v3-turbo-q5_0.bin'
$model    = Join-Path $models 'ggml-large-v3-turbo-q5_0.bin'
$modelSha = '394221709cd5ad1f40c46e6031ca61bce88931e6e088c188294c6d5a55ffa7e2'

if (-not (Get-ChildItem -Path $binDir -Recurse -Filter 'whisper-server.exe' -ErrorAction SilentlyContinue)) {
    Write-Host "Downloading whisper.cpp (about 735 MB)..."
    Invoke-WebRequest -Uri $zipUrl -OutFile $zipPath
    Write-Host "Unpacking..."
    Expand-Archive -Path $zipPath -DestinationPath $binDir -Force
    Remove-Item $zipPath
} else {
    Write-Host "whisper.cpp is already there."
}

if (-not (Test-Path $model) -or ((Get-FileHash $model -Algorithm SHA256).Hash.ToLower() -ne $modelSha)) {
    Write-Host "Downloading the speech model (about 574 MB)..."
    Invoke-WebRequest -Uri $modelUrl -OutFile "$model.part"
    $hash = (Get-FileHash "$model.part" -Algorithm SHA256).Hash.ToLower()
    if ($hash -ne $modelSha) {
        Remove-Item "$model.part"
        throw "The model download didn't match its published checksum; nothing was kept. Try again."
    }
    Move-Item -Force "$model.part" $model
} else {
    Write-Host "The speech model is already there (checksum OK)."
}

$server = Get-ChildItem -Path $binDir -Recurse -Filter 'whisper-server.exe' | Select-Object -First 1
if (-not $server) { throw "whisper-server.exe wasn't found in the download." }
Write-Host ""
Write-Host "Voice input is ready:"
Write-Host "  $($server.FullName)"
Write-Host "  $model"
Write-Host "Restart Ava, then press the mic button or Ctrl+Alt+Space to talk."
