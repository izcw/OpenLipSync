$ErrorActionPreference = 'Stop'
Push-Location -LiteralPath $PSScriptRoot
try {
    if (!(Test-Path -LiteralPath 'node_modules/.bin/tsc.cmd')) {
        throw '请先在 OpenLipSync 目录执行 npm ci。'
    }
    & npm.cmd run build:web
    if ($LASTEXITCODE -ne 0) { throw 'TypeScript 构建失败，工作台未启动。' }
} finally {
    Pop-Location
}
$parent = Split-Path -Parent $PSScriptRoot
$workspace = if ($env:OPENLIPSYNC_WORKSPACE) {
    (Resolve-Path -LiteralPath $env:OPENLIPSYNC_WORKSPACE).Path
} elseif ((Split-Path -Leaf $parent) -ceq 'experiments') {
    Split-Path -Parent $parent
} else {
    Join-Path $PSScriptRoot '.local'
}
$python = if ($env:OPENLIPSYNC_PYTHON) {
    $env:OPENLIPSYNC_PYTHON
} else {
    Join-Path $workspace 'tools/py-VideoMatting/.venv/Scripts/python.exe'
}
if (!(Test-Path -LiteralPath $python -PathType Leaf)) {
    throw '工作台缺少 Python 解释器。请设置 OPENLIPSYNC_PYTHON，或用 npm run preview 运行独立示例。'
}
$python = (Resolve-Path -LiteralPath $python).Path
$labKey = Join-Path $workspace 'output/口型网格实验/minimax-key.dpapi'
$legacyKey = Join-Path $workspace 'experiments/口型驱动对比/config/ayang-live-key.dpapi'
$protectedKey = if (Test-Path -LiteralPath $labKey) { $labKey } else { $legacyKey }
$loadedHere = $false
if (!$env:MINIMAX_API_KEY -and (Test-Path -LiteralPath $protectedKey)) {
    try {
        # A Windows PowerShell child can inherit a PowerShell 7 module path.
        # Select the bundled security module for the running shell.
        Import-Module -Name (Join-Path $PSHOME 'Modules/Microsoft.PowerShell.Security/Microsoft.PowerShell.Security.psd1')
        $cipher = [System.IO.File]::ReadAllText($protectedKey).Trim()
        $secure = ConvertTo-SecureString -String $cipher
        try {
            $env:MINIMAX_API_KEY = [Net.NetworkCredential]::new('', $secure).Password
            $loadedHere = $true
        } finally { $secure.Dispose() }
    } catch { Write-Warning 'MiniMax 凭据不可用。视频驱动仍可使用。' }
}
Push-Location -LiteralPath $PSScriptRoot
try {
    & $python -X utf8 -u -m backend
    $code = $LASTEXITCODE
} finally {
    Pop-Location
    if ($loadedHere) { $env:MINIMAX_API_KEY = $null }
}
exit $code
