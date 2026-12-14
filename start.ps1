$ErrorActionPreference = 'Stop'
$workspace = (Resolve-Path (Join-Path $PSScriptRoot '../..')).Path
$protectedKey = Join-Path $workspace 'experiments/口型驱动对比/config/ayang-live-key.dpapi'
$labKey = Join-Path $workspace 'output/口型网格实验/minimax-key.dpapi'
$useLabKey = Test-Path -LiteralPath $labKey
if ($useLabKey) { $protectedKey = $labKey }
if ($useLabKey -or (!$env:MINIMAX_API_KEY -and (Test-Path -LiteralPath $protectedKey))) {
    try {
        $secure = Get-Content -LiteralPath $protectedKey | ConvertTo-SecureString
        $env:MINIMAX_API_KEY = [Net.NetworkCredential]::new('', $secure).Password
    } catch { Write-Warning 'MiniMax 凭据不可用。视频驱动仍可使用。' }
}
& "$workspace/tools/py-VideoMatting/.venv/Scripts/python.exe" -X utf8 -u "$PSScriptRoot/server.py"
exit $LASTEXITCODE
