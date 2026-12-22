param([string]$ExpectedHash, [string]$InstallDir)
$ErrorActionPreference = 'Stop'
if ($env:RUNNER_ENVIRONMENT -ne 'github-hosted' -or $env:GITHUB_REPOSITORY -ne 'MixdenYT/Falcon-engine') {throw 'Solo para CI'}
Add-Type -AssemblyName UIAutomationClient
Add-Type -AssemblyName UIAutomationTypes
$next = New-Object System.Windows.Automation.PropertyCondition([System.Windows.Automation.AutomationElement]::AutomationIdProperty, '1')
$verified = @{}
$deadline = (Get-Date).AddSeconds(230)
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
            if ($b -and $b.Current.IsEnabled) {
                Write-Output $b.Current.Name
                $b.GetCurrentPattern([System.Windows.Automation.InvokePattern]::Pattern).Invoke()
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
