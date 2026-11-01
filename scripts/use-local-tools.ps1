# Dot-source this script: . ./scripts/use-local-tools.ps1
$tiAgentRoot = Split-Path -Parent $PSScriptRoot
$tiAgentNodeVersion = (Get-Content -LiteralPath (Join-Path $tiAgentRoot '.node-version') -Raw).Trim()
$tiAgentPackageManager = (Get-Content -LiteralPath (Join-Path $tiAgentRoot 'package.json') -Raw | ConvertFrom-Json).packageManager
$tiAgentNodeDir = Join-Path $tiAgentRoot ".tools/node-v$tiAgentNodeVersion-win-x64"
$tiAgentPnpmDir = Join-Path $tiAgentRoot '.tools/package-manager/node_modules/@pnpm/exe.win32-x64'
if (!(Test-Path (Join-Path $tiAgentNodeDir 'node.exe')) -or !(Test-Path (Join-Path $tiAgentPnpmDir 'pnpm.exe'))) {
  throw "Local tools are missing. Install Node.js $tiAgentNodeVersion and $tiAgentPackageManager or follow README.md."
}
$env:PATH = "$tiAgentNodeDir;$tiAgentPnpmDir;" + $env:PATH
