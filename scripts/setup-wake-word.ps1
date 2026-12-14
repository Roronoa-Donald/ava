# Downloads the small offline English speech model Ava uses to hear "Hi Ava"
# (Vosk, Apache-2.0, about 40 MB) and packs it the way vosk-browser loads it.
# Everything stays in the project's wake folder (git-ignored). Run once:
#   powershell -ExecutionPolicy Bypass -File scripts\setup-wake-word.ps1

$ErrorActionPreference = "Stop"
$root = Split-Path -Parent $PSScriptRoot
$wake = Join-Path $root "wake"
$name = "vosk-model-small-en-us-0.15"
$url = "https://alphacephei.com/vosk/models/$name.zip"
$zip = Join-Path $wake "$name.zip"
$work = Join-Path $wake "unpacked"
$out = Join-Path $wake "model.tar.gz"

New-Item -ItemType Directory -Force $wake | Out-Null
if (Test-Path $out) { Write-Host "Already set up: $out"; exit 0 }

if (-not (Test-Path $zip)) {
  Write-Host "Downloading $url ..."
  $ProgressPreference = "SilentlyContinue"
  Invoke-WebRequest -Uri $url -OutFile $zip -UseBasicParsing
}
Write-Host ("SHA256 " + (Get-FileHash $zip -Algorithm SHA256).Hash)

if (Test-Path $work) { Remove-Item -Recurse -Force $work }
Expand-Archive -Path $zip -DestinationPath $work
if (-not (Test-Path (Join-Path $work "$name\am\final.mdl"))) { throw "The archive doesn't look like a Vosk model." }

# vosk-browser wants a .tar.gz with the model in one top folder (it strips that folder).
& "$env:SystemRoot\System32\tar.exe" -czf $out -C $work $name
if ($LASTEXITCODE -ne 0) { throw "tar failed ($LASTEXITCODE)" }
Copy-Item (Join-Path $work "$name\graph\words.txt") (Join-Path $wake "words.txt") -ErrorAction SilentlyContinue
Remove-Item -Recurse -Force $work
Remove-Item -Force $zip
Write-Host ("Ready: $out ({0:N1} MB)" -f ((Get-Item $out).Length / 1MB))
