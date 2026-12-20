[CmdletBinding()]
param([switch]$Descargar)
$ErrorActionPreference='Stop'
$flags=@()
if($Descargar){$flags+='--descargar'}
& python -X utf8 (Join-Path $PSScriptRoot 'empaquetar.py') @flags
if($LASTEXITCODE -ne 0){throw 'No se pudo empaquetar el MCP de Falcon.'}
