@echo off
setlocal
chcp 65001 >nul
echo Falcon Engine 1.8   ^|   MCP   ^|   Solo lectura
"%~dp0FalconMCP.exe" --comprobar
if errorlevel 1 echo Revisa la carpeta del proyecto y la configuracion.
pause
