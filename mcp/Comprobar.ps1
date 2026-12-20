[CmdletBinding()]
param(
 [Parameter(Mandatory=$true)][string]$Proyecto,
 [switch]$Editar,[switch]$Scripts,
 [string]$Servidor
)
$ErrorActionPreference='Stop'
if(!$Servidor){
 $Servidor=Join-Path $PSScriptRoot 'FalconMCP.exe'
 if(!(Test-Path -LiteralPath $Servidor)){$Servidor=Join-Path $PSScriptRoot 'bin/FalconMCP.exe'}
}
if($Scripts -and !$Editar){throw 'Para scripts activa tambien -Editar.'}
$dir=(Resolve-Path -LiteralPath $Proyecto).Path
$opciones=@("--proyecto=$dir")
$cuenta=7
if($Editar){$opciones+='--editar';$cuenta=11}
if($Scripts){$opciones+='--scripts';$cuenta=13}
$peticiones=@(
 '{"jsonrpc":"2.0","id":1,"method":"initialize","params":{"protocolVersion":"2025-11-25","capabilities":{},"clientInfo":{"name":"prueba-falcon","version":"1"}}}'
 '{"jsonrpc":"2.0","method":"notifications/initialized"}'
 '{"jsonrpc":"2.0","id":2,"method":"tools/list"}'
 '{"jsonrpc":"2.0","id":3,"method":"tools/call","params":{"name":"falcon_proyecto","arguments":{}}}'
 '{"jsonrpc":"2.0","id":4,"method":"tools/call","params":{"name":"falcon_validar","arguments":{}}}'
)
$salida=@($peticiones | & $Servidor @opciones)
if($LASTEXITCODE -ne 0 -or $salida.Count -ne 4){throw 'Falcon MCP no pudo abrir el proyecto.'}
$res=@($salida|ForEach-Object {ConvertFrom-Json -InputObject $_})
foreach($r in $res){if($r.error){throw $r.error.message};if($r.result.isError){throw $r.result.content[0].text}}
if($res[1].result.tools.Count -ne $cuenta -or $res[0].result.serverInfo.name -ne 'falcon-engine'){throw 'Respuesta MCP inesperada.'}
$p=$res[2].result.structuredContent
$v=$res[3].result.structuredContent
[pscustomobject]@{Proyecto=$p.nombre;Tipo=$p.tipo;Escena=$p.escena_principal;Nodos=$v.total_nodos;Avisos=$v.total_avisos;Herramientas=$cuenta;Version=$res[0].result.serverInfo.version}
