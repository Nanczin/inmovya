# Desliga o OpenWA (o WhatsApp continua conectado; ao ligar de novo não precisa de QR Code).
$app = Join-Path $env:LOCALAPPDATA 'Inmovya\openwa\app'
$p = Get-CimInstance Win32_Process -Filter "name='node.exe'" | Where-Object { $_.CommandLine -like "*$app\dist\main.js*" }
if ($p) { $p | ForEach-Object { Invoke-CimMethod -InputObject $_ -MethodName Terminate | Out-Null }; Write-Host 'OpenWA desligado.' -ForegroundColor Green } else { Write-Host 'O OpenWA já estava desligado.' }
# para também o leitor de etiquetas
$pidEtq = Join-Path $env:LOCALAPPDATA 'Inmovya\openwa\etiquetas.pid'
Get-CimInstance Win32_Process -Filter "name='powershell.exe'" | Where-Object { $_.CommandLine -like '*etiquetas.ps1*' } | ForEach-Object { Invoke-CimMethod -InputObject $_ -MethodName Terminate | Out-Null }
if (Test-Path $pidEtq) { Remove-Item $pidEtq -Force -ErrorAction SilentlyContinue }
Start-Sleep 3
