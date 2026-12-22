param([string]$ExpectedHash, [string]$InstallDir)
$ErrorActionPreference = 'Stop'
if ($env:RUNNER_ENVIRONMENT -ne 'github-hosted' -or $env:GITHUB_REPOSITORY -ne 'MixdenYT/Falcon-engine') {throw 'Solo para CI'}
Add-Type -AssemblyName UIAutomationClient
Add-Type -AssemblyName UIAutomationTypes
$next = New-Object System.Windows.Automation.PropertyCondition([System.Windows.Automation.AutomationElement]::AutomationIdProperty, '1')
# En la sesión sin escritorio del ejecutor, InvokePattern puede devolver éxito
# sin activar el botón. Usar el botón del asistente NSIS ya verificado.
Add-Type -TypeDefinition @'
using System;
using System.Runtime.InteropServices;
public static class FalconSetupDialog {
    [DllImport("user32.dll")] static extern IntPtr GetDlgItem(IntPtr dialog, int id);
    [DllImport("user32.dll")] static extern bool IsWindowEnabled(IntPtr window);
    [DllImport("user32.dll")] static extern bool IsWindowVisible(IntPtr window);
    [DllImport("user32.dll")] static extern uint GetWindowThreadProcessId(IntPtr window, out uint pid);
    [DllImport("user32.dll")] static extern bool PostMessage(IntPtr window, uint message, IntPtr param, IntPtr data);
    public static bool Next(IntPtr dialog, uint pid, bool activate) {
        uint owner;
        GetWindowThreadProcessId(dialog, out owner);
        if (owner != pid || !IsWindowEnabled(dialog)) return false;
        IntPtr button = GetDlgItem(dialog, 1);
        if (button == IntPtr.Zero || !IsWindowEnabled(button) || !IsWindowVisible(button)) return false;
        if (activate) return PostMessage(button, 0x00F5, IntPtr.Zero, IntPtr.Zero); // BM_CLICK
        return PostMessage(dialog, 0x0111, new IntPtr(1), button); // WM_COMMAND, IDOK
    }
}
'@
$verified = @{}
$screen = ''
$clicks = 0
$deadline = (Get-Date).AddSeconds(145)
$iteration = 0
$jsonPath = Join-Path $InstallDir 'resources\app\package.json'
$ready = 0
while ((Get-Date) -lt $deadline) {
    Start-Sleep -Seconds 2
    $iteration++
    $setup = Get-Process -Name 'Falcon-Engine-1.8.2-windows-arm64' -ErrorAction SilentlyContinue
    if (($iteration % 8) -eq 1) {
        Get-Process -Name 'Falcon*' -ErrorAction SilentlyContinue | Select-Object Name, Id, MainWindowTitle | Format-Table
    }
    foreach ($p in $setup) {
        if (-not $p.Path) {continue}
        if (-not $verified.ContainsKey($p.Id)) {
            $file = [System.IO.File]::OpenRead($p.Path)
            $sha256 = [System.Security.Cryptography.SHA256]::Create()
            try { $actualHash = [System.BitConverter]::ToString($sha256.ComputeHash($file)).Replace('-', '') }
            finally { $file.Dispose(); $sha256.Dispose() }
            if ($actualHash -ne $ExpectedHash) {throw 'Instalador incorrecto'}
            $verified[$p.Id] = $true
            Write-Output 'NSIS actualizado verificado por SHA-256'
        }
        if ($p.MainWindowHandle -eq 0) {continue}
        try {
            $w = [System.Windows.Automation.AutomationElement]::FromHandle($p.MainWindowHandle)
            $b = $w.FindFirst([System.Windows.Automation.TreeScope]::Children, $next)
            if ($b -and $b.Current.IsEnabled -and $b.Current.Name -match '^(Next|Install|Finish)') {
                if ($screen -ne $b.Current.Name) {
                    $screen = $b.Current.Name
                    $clicks = 0
                }
                if ($clicks -eq 0 -or $clicks -eq 4) {
                    $controls = $w.FindAll([System.Windows.Automation.TreeScope]::Descendants, [System.Windows.Automation.Condition]::TrueCondition)
                    foreach ($c in $controls) {
                        if ($c.Current.Name -and $c.Current.Name.Length -lt 180) {Write-Output $c.Current.Name}
                    }
                }
                if ($clicks -gt 8) {throw 'No avanza el asistente de prueba'}
                $clicks++
                Write-Output ([FalconSetupDialog]::Next($p.MainWindowHandle,$p.Id,($clicks -eq 1)))
            }
        } catch [System.Windows.Automation.ElementNotAvailableException] {continue}
          catch [System.InvalidOperationException] {continue}
    }
    if (Test-Path -LiteralPath $jsonPath) {
        try { $app = [System.IO.File]::ReadAllText($jsonPath) } catch {continue}
        if ($app -match '"version"\s*:\s*"1\.8\.2"' -and -not $setup) {
            $ready++
            if ($ready -ge 2) {Write-Output 'Falcon Engine 1.8.2 instalado'; exit 0}
        }
    }
}
throw 'No finalizo el instalador de Windows ARM64'
