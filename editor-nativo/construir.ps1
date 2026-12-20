param([string]$Salida = "$PSScriptRoot/../../Falcon-1.8-Alpha/Falcon-QHD",[switch]$RegenerarPlantillas)
$ErrorActionPreference = 'Stop'
$Salida = (New-Item -ItemType Directory -Force $Salida).FullName
Set-Location $PSScriptRoot
$rau = (Resolve-Path '../../rau').Path
$destino = Join-Path $rau 'target/editor-falcon'
New-Item -ItemType Directory -Force (Join-Path $destino 'nativo') | Out-Null
Copy-Item -LiteralPath "$rau/ejemplos/nativo/bufer.rau" -Destination "$destino/nativo/"
Copy-Item -LiteralPath '../examples/native-rtx/json.rau' -Destination $destino
Copy-Item -LiteralPath '../examples/native-rtx/glb.rau' -Destination $destino
Copy-Item -Path './*.rau' -Destination $destino
Push-Location $destino
try {
    & "$rau/target/rau-propio/rau.exe" compilar editor.rau -o FalconEditor.exe
    if ($LASTEXITCODE) {throw 'No se pudo compilar el editor'}
    Copy-Item -LiteralPath 'FalconEditor.exe' -Destination "$Salida/FalconEditor.exe"
    Copy-Item -LiteralPath "$PSScriptRoot/puente.py","$PSScriptRoot/exportar.py" -Destination $Salida
} finally { Pop-Location }
if ($RegenerarPlantillas -or (Get-ChildItem "$Salida/Plantillas/*/proyecto.falcon" -File -ErrorAction SilentlyContinue).Count -ne 14) {
    $parametros = @('empaquetar-plantillas.cjs', ('"' + $Salida + '"'))
} else {
    $parametros = @('empaquetar-plantillas.cjs', ('"' + $Salida + '"'), '--interfaz')
}
$electron = (Resolve-Path '../node_modules/electron/dist/electron.exe').Path
$build = Start-Process -FilePath $electron -WindowStyle Hidden -Wait -PassThru -ArgumentList $parametros
if ($build.ExitCode -ne 0) {throw 'No se pudieron preparar los recursos de la interfaz y las plantillas'}
Copy-Item -LiteralPath "$PSScriptRoot/README.md" -Destination "$Salida/LEEME.md"

# La extensión y el servidor se construyen desde los mismos módulos en Rau.
& "$PSScriptRoot/../mcp/compilar.ps1"
& python -X utf8 "$PSScriptRoot/../mcp/empaquetar.py" --descargar --editor $Salida
if ($LASTEXITCODE) {throw 'No se pudo integrar el MCP en el editor'}
