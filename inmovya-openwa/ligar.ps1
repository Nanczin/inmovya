# Liga o OpenWA, garante a sessão "inmovya" e o aviso (webhook) para o Inmovya, e mostra o QR Code se precisar.
param([switch]$silencioso)
$ErrorActionPreference = 'Stop'
$base = Join-Path $env:LOCALAPPDATA 'Inmovya\openwa'
$app  = Join-Path $base 'app'
$cfg  = Get-Content (Join-Path $base 'config.json') -Raw | ConvertFrom-Json
$api  = 'http://127.0.0.1:2785/api'
$h    = @{ 'X-API-Key' = $cfg.apiKey }
function Diz($t, $c = 'Gray') { if (-not $silencioso) { Write-Host $t -ForegroundColor $c } }
function Fim($t) { Diz $t 'Green'; if (-not $silencioso) { Start-Sleep 6 } ; exit 0 }
function Vivo { try { Invoke-RestMethod "$api/health/live" -TimeoutSec 3 | Out-Null; $true } catch { $false } }

if (-not (Vivo)) {
  Diz 'Ligando o OpenWA...' 'Cyan'
  # Chrome escondido que sobrou de outra vez trava a sessão ("The browser is already running"): fecha antes de ligar
  $sess = Join-Path $app 'data\sessions'
  Get-CimInstance Win32_Process -Filter "name='chrome.exe'" -ErrorAction SilentlyContinue | Where-Object { $_.CommandLine -like "*$sess*" } | ForEach-Object { Invoke-CimMethod -InputObject $_ -MethodName Terminate -ErrorAction SilentlyContinue | Out-Null }
  Get-ChildItem $sess -Recurse -Force -Include 'SingletonLock','SingletonCookie','SingletonSocket','lockfile' -ErrorAction SilentlyContinue | Remove-Item -Force -ErrorAction SilentlyContinue
  Start-Process -FilePath 'node' -ArgumentList "`"$app\dist\main.js`"" -WorkingDirectory $app -WindowStyle Hidden -RedirectStandardOutput (Join-Path $base 'openwa.log') -RedirectStandardError (Join-Path $base 'openwa-erro.log')
  $ok = $false
  for ($i = 0; $i -lt 90; $i++) { Start-Sleep 2; if (Vivo) { $ok = $true; break } }
  if (-not $ok) { Diz "O OpenWA não ligou. Veja o arquivo $base\openwa-erro.log" 'Red'; if (-not $silencioso) { Read-Host 'Enter para fechar' }; exit 1 }
}

$r = Invoke-RestMethod "$api/sessions?name=inmovya" -Headers $h; $lista = @($r | ForEach-Object { $_ })
$sess = $lista | Where-Object { $_.name -eq 'inmovya' } | Select-Object -First 1
if (-not $sess) {
  Diz 'Criando a sessão do WhatsApp...'
  $sess = Invoke-RestMethod "$api/sessions" -Method Post -Headers $h -ContentType 'application/json' -Body (@{ name = 'inmovya' } | ConvertTo-Json)
}
$id = $sess.id

# aviso (webhook) para o Inmovya: cada mensagem vai para lá
$r = Invoke-RestMethod "$api/sessions/$id/webhooks" -Headers $h; $whs = @($r | ForEach-Object { $_ })
if (-not ($whs | Where-Object { $_.url -eq $cfg.webhookUrl })) {
  $corpo = @{ url = $cfg.webhookUrl; secret = $cfg.segredo; events = @('message.received', 'message.sent', 'session.status', 'session.qr', 'session.authenticated', 'session.disconnected') } | ConvertTo-Json
  Invoke-RestMethod "$api/sessions/$id/webhooks" -Method Post -Headers $h -ContentType 'application/json; charset=utf-8' -Body ([Text.Encoding]::UTF8.GetBytes($corpo)) | Out-Null
  Diz 'Ponte com o Inmovya criada.'
}

# etiquetas do WhatsApp <-> Inmovya (inclusive o que você muda pelo celular): roda escondido junto com o OpenWA
$etq = Join-Path $base 'etiquetas.ps1'
if (Test-Path $etq) { Start-Process -FilePath "$env:SystemRoot\System32\WindowsPowerShell\v1.0\powershell.exe" -ArgumentList "-NoProfile -ExecutionPolicy Bypass -WindowStyle Hidden -File `"$etq`"" -WindowStyle Hidden }

$st = (Invoke-RestMethod "$api/sessions/$id" -Headers $h).status
if ($st -eq 'ready') { Fim 'OpenWA ligado e conectado ao seu WhatsApp. Pode fechar esta janela.' }
if ($st -notin @('initializing', 'qr_ready', 'authenticating')) { try { Invoke-RestMethod "$api/sessions/$id/start" -Method Post -Headers $h | Out-Null } catch {} }

Diz 'Esperando o WhatsApp...' 'Cyan'
$qrPng = Join-Path $base 'qrcode.png'; $mostrado = ''
for ($i = 0; $i -lt 150; $i++) {
  Start-Sleep 2
  $st = (Invoke-RestMethod "$api/sessions/$id" -Headers $h).status
  if ($st -eq 'ready') { Fim 'Conectado! O OpenWA já está mandando as mensagens para o Inmovya.' }
  if ($st -eq 'qr_ready') {
    if ($silencioso) { exit 0 } # ligado pelo Windows: o QR aparece quando você abrir "Ligar OpenWA"
    try {
      $qr = (Invoke-RestMethod "$api/sessions/$id/qr" -Headers $h).qrCode
      if ($qr -and $qr -ne $mostrado) {
        [IO.File]::WriteAllBytes($qrPng, [Convert]::FromBase64String(($qr -split ',')[1]))
        Start-Process $qrPng
        $mostrado = $qr
        Diz "`nNo celular: WhatsApp Business > Aparelhos conectados > Conectar um aparelho, e escaneie o QR Code que abriu." 'Yellow'
      }
    } catch {}
  }
}
Diz 'Demorou demais. Rode "Ligar OpenWA" de novo.' 'Red'
if (-not $silencioso) { Read-Host 'Enter para fechar' }
