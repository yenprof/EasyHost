$ErrorActionPreference = "Stop"
$root = (Resolve-Path (Join-Path $PSScriptRoot "..")).Path
$runtime = Join-Path $root "src-tauri\runtime"
$node = Get-Command node.exe -ErrorAction Stop
$nodeVersionText = (& $node.Source --version).Trim().TrimStart("v")
$nodeVersion = [version]$nodeVersionText
if ($nodeVersion -lt [version]"22.12.0") {
  throw "EasyHost desktop packaging needs Node.js 22.12 or newer. Install the current LTS release and run this build again."
}
foreach ($requiredPath in @("dist", "dist-server", "package.json", "package-lock.json")) {
  if (-not (Test-Path (Join-Path $root $requiredPath))) {
    throw "Required build input '$requiredPath' is missing. Run the desktop build from the EasyHost project folder."
  }
}

if (Test-Path $runtime) {
  Remove-Item -LiteralPath $runtime -Recurse -Force
}
New-Item -ItemType Directory -Path $runtime | Out-Null
Copy-Item -LiteralPath $node.Source -Destination (Join-Path $runtime "node.exe")
Copy-Item -LiteralPath (Join-Path $root "package.json") -Destination $runtime
Copy-Item -LiteralPath (Join-Path $root "package-lock.json") -Destination $runtime
Copy-Item -LiteralPath (Join-Path $root "dist") -Destination $runtime -Recurse
Copy-Item -LiteralPath (Join-Path $root "dist-server") -Destination $runtime -Recurse

Push-Location $runtime
try {
  npm ci --omit=dev
  if ($LASTEXITCODE -ne 0) {
    throw "Could not install EasyHost's production dependencies for the desktop package."
  }
} finally {
  Pop-Location
}
