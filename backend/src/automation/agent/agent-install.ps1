# KubeEZ Gateway Agent installer (Windows)
#
# Installs to %USERPROFILE%\.kubeez-agent, saves the connection settings there
# (config.json) and registers a Scheduled Task "KubeEZ Gateway Agent" that keeps
# the agent running - it comes back after reboots and crashes, no new token needed:
#   run as Administrator -> starts at boot (no login needed)
#   normal user          -> starts when you log in
# Safe to run again: it replaces the running agent - never two copies.
param (
    [Parameter(Mandatory = $true)][string]$Token,
    [Parameter(Mandatory = $true)][string]$AgentId,
    [Parameter(Mandatory = $true)][string]$ServerUrl,
    [string]$AllowInsecure = "no"
)
$ErrorActionPreference = 'Stop'
# Windows PowerShell 5.1: its progress bar slows Invoke-WebRequest to a crawl (the
# Node.js download), and older Windows Server offers only TLS 1.0 unless asked
$ProgressPreference = 'SilentlyContinue'
[Net.ServicePointManager]::SecurityProtocol = [Net.ServicePointManager]::SecurityProtocol -bor [Net.SecurityProtocolType]::Tls12
$TaskName = 'KubeEZ Gateway Agent'
function Say($m, $c = 'Cyan') { Write-Host "[KubeEZ Gateway] $m" -ForegroundColor $c }

$AgentDir = Join-Path $HOME '.kubeez-agent'
New-Item -ItemType Directory -Force -Path $AgentDir | Out-Null
Set-Location $AgentDir

# -- Node.js: a supported release (system node >= 22 that can trust the system's
#    certificates - see --use-system-ca below - otherwise a portable copy)
# Older Node lines are end-of-life (no security fixes). The portable copy is
# pinned, checked against its official SHA-256, and replaces an older one.
$NodeMin = 22
$NodeVer = 'v24.22.3'
$NodeSha = 'e612af99f626ab415ea225af6bce5c971feb448cb5cae250bb1c3fa50c5f7d9f'
$NodeBin = $null
$sys = Get-Command node -ErrorAction SilentlyContinue
if ($sys) {
    $major = [int]((& $sys.Source -p "process.versions.node.split('.')[0]") 2>$null)
    $sysCa = $false
    try { & $sys.Source --use-system-ca -e 0 2>$null; $sysCa = ($LASTEXITCODE -eq 0) } catch { }
    if ($major -ge $NodeMin -and $sysCa) { $NodeBin = $sys.Source }
}
if (-not $NodeBin) {
    $NodeBin = Join-Path $AgentDir 'bin\node.exe'
    if (-not (Test-Path $NodeBin) -or ((& $NodeBin -v) 2>$null) -ne $NodeVer) {
        Say "Downloading Node.js $NodeVer (portable, for the agent only)..." 'Gray'
        Invoke-WebRequest -Uri "https://nodejs.org/dist/$NodeVer/node-$NodeVer-win-x64.zip" -OutFile 'node.zip' -UseBasicParsing
        # the official SHA-256 (nodejs.org SHASUMS256.txt) — a different file is not run
        if ((Get-FileHash 'node.zip' -Algorithm SHA256).Hash.ToLower() -ne $NodeSha) {
            Remove-Item 'node.zip' -Force
            throw 'The Node.js download does not match its official checksum - not installed'
        }
        Expand-Archive -Path 'node.zip' -DestinationPath '.' -Force
        New-Item -ItemType Directory -Force -Path 'bin' | Out-Null
        Move-Item -Path "node-$NodeVer-win-x64\node.exe" -Destination 'bin\node.exe' -Force
        Remove-Item -Path "node-$NodeVer-win-x64", 'node.zip' -Recurse -Force
    }
}

# Trust the certificates Windows trusts too: a company network that inspects HTTPS re-signs
# KubeEZ's certificate with its own CA, which Node's built-in list does not have
# (Node >= 22.15; an older one does not know the option and keeps its own list)
$NodeFlags = ''
try { & $NodeBin --use-system-ca -e 0 2>$null; if ($LASTEXITCODE -eq 0) { $NodeFlags = '--use-system-ca' } } catch { }

# -- Stop any earlier copy (re-install / upgrade) -----------------------------
Stop-ScheduledTask -TaskName $TaskName -ErrorAction SilentlyContinue
Get-CimInstance Win32_Process -ErrorAction SilentlyContinue |
    Where-Object { $_.CommandLine -and $_.CommandLine -like '*.kubeez-agent*' -and $_.ProcessId -ne $PID } |
    ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }
Start-Sleep -Seconds 1

# -- Agent + settings ---------------------------------------------------------
$HttpUrl = $ServerUrl -replace '^ws', 'http'
Invoke-WebRequest -Uri "$HttpUrl/agent-bundle.js" -OutFile 'agent-bundle.js' -UseBasicParsing
# The bundle is CommonJS - pin it so a parent package.json cannot turn it into an ES module
Set-Content -Path (Join-Path $AgentDir 'package.json') -Value '{"type":"commonjs"}' -Encoding ascii
@{ token = $Token; agentId = $AgentId; server = $ServerUrl; allowInsecure = ($AllowInsecure -eq "yes") } | ConvertTo-Json -Compress |
    Set-Content -Path (Join-Path $AgentDir 'config.json') -Encoding ascii

# Keeps the agent running: restarts it whenever it exits (except 78 = removed in KubeEZ)
# (the agent writes UTF-8: read it as UTF-8, or its log shows mangled dashes)
$Runner = @"
[Console]::OutputEncoding = [Text.Encoding]::UTF8
Set-Location '$AgentDir'
while (`$true) {
    & '$NodeBin' $NodeFlags agent-bundle.js --config config.json *>> agent.log
    if (`$LASTEXITCODE -eq 78) { break }
    Start-Sleep -Seconds 5
}
"@
Set-Content -Path (Join-Path $AgentDir 'run-agent.ps1') -Value $Runner -Encoding ascii

# -- Scheduled Task -----------------------------------------------------------
$isAdmin = ([Security.Principal.WindowsPrincipal][Security.Principal.WindowsIdentity]::GetCurrent()).IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)
$user = "$env:USERDOMAIN\$env:USERNAME"
$action = New-ScheduledTaskAction -Execute 'powershell.exe' -Argument "-NoProfile -WindowStyle Hidden -ExecutionPolicy Bypass -File `"$AgentDir\run-agent.ps1`""
$settings = New-ScheduledTaskSettingsSet -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -StartWhenAvailable `
    -ExecutionTimeLimit ([TimeSpan]::Zero) -RestartCount 999 -RestartInterval (New-TimeSpan -Minutes 1) -MultipleInstances IgnoreNew
if ($isAdmin) {
    $trigger = New-ScheduledTaskTrigger -AtStartup
    $principal = New-ScheduledTaskPrincipal -UserId $user -LogonType S4U -RunLevel Limited
    $when = 'at boot (no login needed)'
} else {
    $trigger = New-ScheduledTaskTrigger -AtLogOn -User $user
    $principal = New-ScheduledTaskPrincipal -UserId $user -LogonType Interactive -RunLevel Limited
    $when = 'when you log in (run as Administrator to start at boot)'
}
function Get-AgentProcess {
    Get-CimInstance Win32_Process -ErrorAction SilentlyContinue |
        Where-Object { $_.Name -eq 'node.exe' -and $_.CommandLine -like '*agent-bundle.js*' }
}
# started = seen, and the same process still there 3 seconds later (one that exits at once was only "seen")
function Test-AgentRunning([int]$Seconds) {
    for ($i = 0; $i -lt $Seconds; $i++) {
        Start-Sleep -Seconds 1
        $p = @(Get-AgentProcess)
        if ($p.Count) {
            Start-Sleep -Seconds 3
            $ids = @(Get-AgentProcess | ForEach-Object { $_.ProcessId })
            return [bool]($p | Where-Object { $ids -contains $_.ProcessId })
        }
    }
    return $false
}
function Register-AgentTask($Trigger, $Principal) {
    Register-ScheduledTask -TaskName $TaskName -Action $action -Trigger $Trigger -Principal $Principal -Settings $settings -Force | Out-Null
    Start-ScheduledTask -TaskName $TaskName
}
# The task's last result, for the error message (267011 = 0x41303: it has not run)
function Get-TaskResult { try { '0x{0:X}' -f (Get-ScheduledTaskInfo -TaskName $TaskName -ErrorAction Stop).LastTaskResult } catch { 'unknown' } }

$mode = 'task'
$running = $false
try {
    Register-AgentTask $trigger $principal
    $running = Test-AgentRunning 10
    if (-not $running -and $isAdmin) {
        # A task "at boot" logs on without a password (S4U). Windows does not start such a task
        # for a Microsoft Entra ID (Azure AD) account or where policy forbids it - and says
        # nothing. Then: a task that starts when this user logs in.
        Say "The task to start at boot did not run (result $(Get-TaskResult) - typical for a Microsoft Entra ID account) - starting it at login instead." 'Yellow'
        $trigger = New-ScheduledTaskTrigger -AtLogOn -User $user
        $principal = New-ScheduledTaskPrincipal -UserId $user -LogonType Interactive -RunLevel Limited
        $when = 'when you log in'
        Register-AgentTask $trigger $principal
        $running = Test-AgentRunning 10
    }
    if (-not $running) { throw "the Scheduled Task did not start (result $(Get-TaskResult))" }
    # a login entry from an earlier install would start a second copy at login
    Remove-ItemProperty -Path 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Run' -Name 'KubeEZGatewayAgent' -ErrorAction SilentlyContinue
} catch {
    # No Task Scheduler access, or its task does not run: start now and add a per-user Run key for logins
    $why = "$($_.Exception.Message)".Trim()
    Say "Could not run the agent as a Scheduled Task ($why) - using a login entry instead." 'Yellow'
    # typical: the task was made from an Administrator PowerShell before - a normal user cannot change it
    if ($why -match 'Access is denied' -and -not $isAdmin -and (Get-ScheduledTask -TaskName $TaskName -ErrorAction SilentlyContinue)) {
        Say "The task '$TaskName' was set up as Administrator. To keep it (starts at boot), run this command again in an Administrator PowerShell." 'Yellow'
    }
    Unregister-ScheduledTask -TaskName $TaskName -Confirm:$false -ErrorAction SilentlyContinue
    $cmd = "powershell.exe -NoProfile -WindowStyle Hidden -ExecutionPolicy Bypass -File `"$AgentDir\run-agent.ps1`""
    Set-ItemProperty -Path 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Run' -Name 'KubeEZGatewayAgent' -Value $cmd
    Start-Process powershell.exe -WindowStyle Hidden -ArgumentList "-NoProfile -ExecutionPolicy Bypass -File `"$AgentDir\run-agent.ps1`""
    $mode = 'run-key'; $when = 'when you log in'
    $running = Test-AgentRunning 15
}

# -- Verify -------------------------------------------------------------------
if (-not $running) {
    Say 'ERROR: the agent did not start.' 'Red'
    $log = Join-Path $AgentDir 'agent.log'
    if ((Test-Path $log) -and (Get-Item $log).Length -gt 0) { Say 'Last log lines:' 'Red'; Get-Content $log -Tail 15 }
    else {
        Say 'It wrote no log - it never ran. Try it in this window to see why:' 'Yellow'
        Write-Host "   cd `"$AgentDir`"; & `"$NodeBin`" $NodeFlags agent-bundle.js --config config.json" -ForegroundColor Gray
    }
    exit 1
}

Write-Host '==========================================================' -ForegroundColor Cyan
Write-Host " [SUCCESS] KubeEZ Gateway Agent is running ($mode)" -ForegroundColor Green
Write-Host " Starts $when and restarts by itself after a crash." -ForegroundColor White
Write-Host " Logs:    Get-Content `"$AgentDir\agent.log`" -Tail 50 -Wait" -ForegroundColor Gray
Write-Host " Running this command again is safe (it replaces the agent)." -ForegroundColor Gray
Write-Host '==========================================================' -ForegroundColor Cyan
