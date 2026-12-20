[CmdletBinding()]
param(
 [Parameter(Mandatory=$true)][ValidateSet('Claude','ChatGPT')][string]$Cliente,
 [Parameter(Mandatory=$true)][string]$Proyecto,
 [switch]$Editar,[switch]$Scripts,
 [string]$Tunel,
 [switch]$Iniciar
)
$ErrorActionPreference='Stop'
$root=(Resolve-Path -LiteralPath $Proyecto).Path
$exe=Join-Path $PSScriptRoot '../../Falcon-1.8-Alpha/Falcon-MCP/FalconMCP.exe'
if(!(Test-Path -LiteralPath $exe -PathType Leaf)){throw 'Genera el paquete con empaquetar.ps1 antes de configurar el cliente.'}
$exe=(Resolve-Path -LiteralPath $exe).Path
$test=& (Join-Path $PSScriptRoot 'Comprobar.ps1') -Proyecto $root -Editar:$Editar -Scripts:$Scripts -Servidor $exe
$test|Format-List|Out-Host
$flags=@("--proyecto=$root")
if($Editar){$flags+='--editar'}
if($Scripts){$flags+='--scripts'}
if($Cliente -eq 'Claude'){
 if($Iniciar -or $Tunel){throw 'Solo ChatGPT usa un tunel.'}
 & $exe --claude @flags
}elseif($Iniciar){
 if($Tunel -cnotmatch '^tunnel_[a-zA-Z0-9_-]{1,128}$'){throw 'Indica -Tunel tunnel_... con el identificador de OpenAI Platform.'}
 & $exe "--chatgpt=$Tunel" @flags
}else{
 Write-Host 'Prueba local correcta. Para conectar, vuelve a ejecutar con -Tunel e -Iniciar.'
}
if($LASTEXITCODE -ne 0){throw 'Error al iniciar el cliente de Falcon MCP.'}
