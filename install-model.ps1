$ErrorActionPreference = 'Stop'
$folder = Join-Path $PSScriptRoot 'models'
New-Item -ItemType Directory -Force -Path $folder | Out-Null
$target = Join-Path $folder 'qwen.gguf'
$expected = '74a4da8c9fdbcd15bd1f6d01d621410d31c6fc00986f5eb687824e7b93d7a9db'
if (Test-Path -LiteralPath $target) {
    if ((Get-FileHash -LiteralPath $target -Algorithm SHA256).Hash -eq $expected) {
        Write-Output 'Qwen is already installed and verified.'
        exit 0
    }
    throw 'Existing model differs from the expected file. Move it aside before installing.'
}
$partial = Join-Path $folder 'qwen.partial'
$url = 'https://huggingface.co/Qwen/Qwen2.5-0.5B-Instruct-GGUF/resolve/main/qwen2.5-0.5b-instruct-q4_k_m.gguf?download=true'
curl.exe -fLsS --retry 2 -o $partial $url
if ($LASTEXITCODE -ne 0) { throw 'Download failed.' }
if ((Get-FileHash -LiteralPath $partial -Algorithm SHA256).Hash -ne $expected) {
    throw 'Unexpected model hash. The model will not be loaded.'
}
Move-Item -LiteralPath $partial -Destination $target
Write-Output 'Qwen installed and verified.'

