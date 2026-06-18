<#
.SYNOPSIS
  Instala whisper.cpp (binario + modelo GGML) en vendor/whisper para la
  transcripción local de las grabaciones de reuniones de Notas AI.

.DESCRIPTION
  Descarga el binario oficial de whisper.cpp (release v1.9.0) y un modelo
  GGML desde Hugging Face. Todo queda dentro del proyecto, en vendor/whisper.
  No requiere Python ni ffmpeg: la app graba el audio ya en WAV 16 kHz.

.PARAMETER Variant
  blas   (por defecto) CPU + OpenBLAS. Funciona en cualquier PC, sin CUDA.
  cuda12 GPU NVIDIA con CUDA 12 (mucho más rápido; requiere drivers/runtime CUDA).
  cpu    CPU básico, sin BLAS.

.PARAMETER Model
  Modelo GGML a descargar: small (por defecto), medium, base, large-v3,
  large-v3-turbo. 'small' es buen balance calidad/velocidad en español.

.EXAMPLE
  pwsh -File scripts/setup-whisper.ps1
  pwsh -File scripts/setup-whisper.ps1 -Variant cuda12 -Model medium
#>
[CmdletBinding()]
param(
  [ValidateSet('blas', 'cuda12', 'cpu')]
  [string]$Variant = 'blas',
  [ValidateSet('small', 'medium', 'base', 'large-v3', 'large-v3-turbo')]
  [string]$Model = 'small'
)

$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'  # acelera Invoke-WebRequest

$Tag = 'v1.9.0'
$AssetMap = @{
  blas   = 'whisper-blas-bin-x64.zip'
  cuda12 = 'whisper-cublas-12.4.0-bin-x64.zip'
  cpu    = 'whisper-bin-x64.zip'
}
$asset = $AssetMap[$Variant]
$binUrl = "https://github.com/ggerganov/whisper.cpp/releases/download/$Tag/$asset"
$modelUrl = "https://huggingface.co/ggerganov/whisper.cpp/resolve/main/ggml-$Model.bin"

# Carpetas: <proyecto>/vendor/whisper (este script vive en <proyecto>/scripts)
$root = Split-Path -Parent $PSScriptRoot
$vendor = Join-Path $root 'vendor/whisper'
$modelsDir = Join-Path $vendor 'models'
New-Item -ItemType Directory -Force -Path $vendor | Out-Null
New-Item -ItemType Directory -Force -Path $modelsDir | Out-Null

Write-Host "==> Instalando whisper.cpp ($Tag, variante '$Variant') en $vendor" -ForegroundColor Cyan

# --- 1) Binario ---
$binExe = Join-Path $vendor 'whisper-cli.exe'
if (Test-Path $binExe) {
  Write-Host "    Binario ya presente, se omite la descarga." -ForegroundColor DarkGray
}
else {
  $zip = Join-Path $env:TEMP $asset
  Write-Host "    Descargando binario: $asset"
  Invoke-WebRequest -Uri $binUrl -OutFile $zip
  $tmp = Join-Path $env:TEMP "whisper-extract-$([System.Guid]::NewGuid().ToString('N'))"
  Expand-Archive -Path $zip -DestinationPath $tmp -Force

  # El zip puede traer los archivos en la raíz o dentro de una subcarpeta.
  $exe = Get-ChildItem -Path $tmp -Recurse -Filter 'whisper-cli.exe' | Select-Object -First 1
  if (-not $exe) { $exe = Get-ChildItem -Path $tmp -Recurse -Filter 'main.exe' | Select-Object -First 1 }
  if (-not $exe) { throw "No se encontró whisper-cli.exe/main.exe en el zip descargado." }

  # Copiamos el exe y todos sus DLL/dependencias (estan junto al exe).
  Copy-Item -Path (Join-Path $exe.Directory.FullName '*') -Destination $vendor -Recurse -Force
  Remove-Item $zip, $tmp -Recurse -Force -ErrorAction SilentlyContinue
  Write-Host "    Binario instalado." -ForegroundColor Green
}

# --- 2) Modelo ---
$modelFile = Join-Path $modelsDir "ggml-$Model.bin"
if (Test-Path $modelFile) {
  Write-Host "    Modelo ggml-$Model.bin ya presente, se omite la descarga." -ForegroundColor DarkGray
}
else {
  Write-Host "    Descargando modelo ggml-$Model.bin (puede tardar varios minutos)..."
  Invoke-WebRequest -Uri $modelUrl -OutFile $modelFile
  Write-Host "    Modelo instalado." -ForegroundColor Green
}

Write-Host ""
Write-Host "Listo. whisper.cpp quedó en vendor/whisper." -ForegroundColor Green
Write-Host "  Binario: $binExe"
Write-Host "  Modelo : $modelFile"
Write-Host "Abre Notas AI y el botón 'Grabar reunión' quedará habilitado." -ForegroundColor Cyan
