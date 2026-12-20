param([string]$Salida="$PSScriptRoot/../../Falcon-1.8-Alpha/Falcon-QHD")
$ErrorActionPreference='Stop'
$root=(Resolve-Path -LiteralPath $Salida).Path
$out=Join-Path (Split-Path $root) 'Falcon-Rau-Windows-x64.zip'
if ((Get-ChildItem "$root/Plantillas/*/proyecto.falcon" -File).Count -ne 14) { throw 'Faltan plantillas del gestor' }
Add-Type -AssemblyName System.IO.Compression.FileSystem
$tmp="$out.$([guid]::NewGuid()).tmp"
$zip=[IO.Compression.ZipFile]::Open($tmp,'Create')
function Add-FalconEntry($file,$rel) {
    [void][IO.Compression.ZipFileExtensions]::CreateEntryFromFile($zip,$file,$rel)
}
try {
    foreach ($file in 'FalconEditor.exe','VisorRau.exe','puente.py','exportar.py') { Add-FalconEntry "$root/$file" $file }
    Add-FalconEntry "$PSScriptRoot/README.md" 'LEEME.md'
    foreach ($file in 'LICENSE','THIRD_PARTY_NOTICES.md') { Add-FalconEntry "$PSScriptRoot/../$file" $file }
    if (!(Test-Path "$root/Interfaz/iconos.bgra")) { throw 'Faltan los recursos de la interfaz nativa' }
    if (!(Test-Path "$root/MCP/FalconMCP.exe") -or !(Test-Path "$root/MCP/Falcon-Engine.mcpb")) { throw 'Falta el paquete MCP' }
    foreach ($dir in 'Plantillas','Ejemplo','Interfaz','MCP') {
        foreach ($item in Get-ChildItem "$root/$dir" -Recurse -Force) {
            $rel=$item.FullName.Substring($root.Length+1).Replace('\','/')
            if($item.Attributes -band [IO.FileAttributes]::ReparsePoint){throw "Enlace inesperado $rel"}
            if($item.PSIsContainer){ [void]$zip.CreateEntry("$rel/"); continue }
            if($item.Name -match '\.(log|bak|tmp|blend1)$'){continue}
            Add-FalconEntry $item.FullName $rel
        }
    }
} finally { $zip.Dispose() }
Move-Item -LiteralPath $tmp -Destination $out -Force
Get-FileHash -LiteralPath $out
