# Desliga o OpenWA (o WhatsApp continua conectado; ao ligar de novo não precisa de QR Code).
$app = Join-Path $env:LOCALAPPDATA 'Inmovya\openwa\app'
$p = Get-CimInstance Win32_Process -Filter "name='node.exe'" | Where-Object { $_.CommandLine -like "*$app\dist\main.js*" }
if ($p) { $p | ForEach-Object { Invoke-CimMethod -InputObject $_ -MethodName Terminate | Out-Null }; Write-Host 'OpenWA desligado.' -ForegroundColor Green } else { Write-Host 'O OpenWA já estava desligado.' }
# para também o leitor de etiquetas
$pidEtq = Join-Path $env:LOCALAPPDATA 'Inmovya\openwa\etiquetas.pid'
if (Test-Path $pidEtq) { $n = Get-Content $pidEtq -ErrorAction SilentlyContinue; if ($n) { Stop-Process -Id $n -Force -ErrorAction SilentlyContinue }; Remove-Item $pidEtq -Force -ErrorAction SilentlyContinue }
Start-Sleep 3
