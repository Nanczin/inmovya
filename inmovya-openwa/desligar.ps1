# Desliga o OpenWA (o WhatsApp continua conectado; ao ligar de novo não precisa de QR Code).
$app = Join-Path $env:LOCALAPPDATA 'Inmovya\openwa\app'
$p = Get-CimInstance Win32_Process -Filter "name='node.exe'" | Where-Object { $_.CommandLine -like "*$app\dist\main.js*" }
if ($p) { $p | ForEach-Object { Invoke-CimMethod -InputObject $_ -MethodName Terminate | Out-Null }; Write-Host 'OpenWA desligado.' -ForegroundColor Green } else { Write-Host 'O OpenWA já estava desligado.' }
# fecha o Chrome escondido que o OpenWA usa (se ficar aberto, o OpenWA não consegue reconectar: "The browser is already running")
$sess = Join-Path $app 'data\sessions'
Start-Sleep 2
Get-CimInstance Win32_Process -Filter "name='chrome.exe'" | Where-Object { $_.CommandLine -like "*$sess*" } | ForEach-Object { Invoke-CimMethod -InputObject $_ -MethodName Terminate -ErrorAction SilentlyContinue | Out-Null }
Start-Sleep 2
Get-ChildItem $sess -Recurse -Force -Include 'SingletonLock','SingletonCookie','SingletonSocket','lockfile' -ErrorAction SilentlyContinue | Remove-Item -Force -ErrorAction SilentlyContinue
# para também o leitor de etiquetas
$pidEtq = Join-Path $env:LOCALAPPDATA 'Inmovya\openwa\etiquetas.pid'
Get-CimInstance Win32_Process -Filter "name='powershell.exe'" | Where-Object { $_.CommandLine -like '*etiquetas.ps1*' } | ForEach-Object { Invoke-CimMethod -InputObject $_ -MethodName Terminate | Out-Null }
if (Test-Path $pidEtq) { Remove-Item $pidEtq -Force -ErrorAction SilentlyContinue }
Start-Sleep 3
