param([string]$ExpectedHash, [string]$InstallDir)
$ErrorActionPreference = 'Stop'
if ($env:RUNNER_ENVIRONMENT -ne 'github-hosted' -or $env:GITHUB_REPOSITORY -ne 'MixdenYT/Falcon-engine') {throw 'Solo para CI'}
Add-Type -AssemblyName UIAutomationClient
Add-Type -AssemblyName UIAutomationTypes
$next = New-Object System.Windows.Automation.PropertyCondition([System.Windows.Automation.AutomationElement]::AutomationIdProperty, '1')
$verified = @{}
$deadline = (Get-Date).AddSeconds(145)
$jsonPath = Join-Path $InstallDir 'resources\app\package.json'
$ready = 0
while ((Get-Date) -lt $deadline) {
    Start-Sleep -Seconds 2
    $setup = Get-Process -Name 'Falcon-Engine-1.8.2-windows-arm64' -ErrorAction SilentlyContinue
    foreach ($p in $setup) {
        if (-not $p.Path -or $p.MainWindowHandle -eq 0) {continue}
        if (-not $verified.ContainsKey($p.Id)) {
            if ((Get-FileHash -LiteralPath $p.Path -Algorithm SHA256).Hash -ne $ExpectedHash) {throw 'Instalador incorrecto'}
            $verified[$p.Id] = $true
            Write-Output 'NSIS actualizado verificado por SHA-256'
        }
        try {
            $w = [System.Windows.Automation.AutomationElement]::FromHandle($p.MainWindowHandle)
            $b = $w.FindFirst([System.Windows.Automation.TreeScope]::Children, $next)
            if ($b -and $b.Current.IsEnabled -and -not $b.Current.IsOffscreen) {
                Write-Output $b.Current.Name
                $b.GetCurrentPattern([System.Windows.Automation.InvokePattern]::Pattern).Invoke()
            }
        } catch [System.Windows.Automation.ElementNotAvailableException] {continue}
    }
    if (Test-Path -LiteralPath $jsonPath) {
        try { $app = Get-Content -Raw -LiteralPath $jsonPath | ConvertFrom-Json } catch {continue}
        if ($app.version -eq '1.8.2' -and -not $setup) {
            $ready++
            if ($ready -ge 2) {Write-Output 'Falcon Engine 1.8.2 instalado'; exit 0}
        }
    }
}
throw 'No finalizo el instalador de Windows ARM64'
