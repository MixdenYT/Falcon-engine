param([string]$Salida = "$PSScriptRoot/bin")
$ErrorActionPreference='Stop'
$root=(Resolve-Path "$PSScriptRoot/../..").Path
$destino=Join-Path $root 'rau/target/falcon-mcp'
$bin=(New-Item -ItemType Directory -Force $Salida).FullName
New-Item -ItemType Directory -Force "$destino/nativo" | Out-Null
Copy-Item -LiteralPath "$root/rau/ejemplos/nativo/bufer.rau" -Destination "$destino/nativo/"
Copy-Item -LiteralPath "$PSScriptRoot/../examples/native-rtx/json.rau" -Destination $destino
foreach($nombre in 'documento','windows','activos','identidad','catalogo','nucleo_mcp','canal_mcp'){
 Copy-Item -LiteralPath "$PSScriptRoot/../editor-nativo/$nombre.rau" -Destination $destino
}
Copy-Item -Path "$PSScriptRoot/*.rau" -Destination $destino
Push-Location $destino
try {
 & "$root/rau/target/rau-propio/rau.exe" compilar falcon_mcp.rau -o FalconMCP.exe
 if($LASTEXITCODE){throw 'Error al compilar Falcon MCP en Rau'}
 Copy-Item -LiteralPath FalconMCP.exe -Destination $bin
}finally{Pop-Location}
