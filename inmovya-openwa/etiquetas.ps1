# Etiquetas do WhatsApp <-> Inmovya, pelo OpenWA (sem precisar do WhatsApp Web aberto).
# A cada 2 minutos: lê as etiquetas de todas as conversas e manda para o Inmovya (assinado com o segredo da ponte).
# O Inmovya devolve as etiquetas que você mudou pelo celular, e este script aplica no WhatsApp.
# Fica rodando escondido; o "Ligar OpenWA" liga ele junto.
$ErrorActionPreference = 'Stop'
$base = Join-Path $env:LOCALAPPDATA 'Inmovya\openwa'
$cfg  = Get-Content (Join-Path $base 'config.json') -Raw | ConvertFrom-Json
$api  = 'http://127.0.0.1:2785/api'
$h    = @{ 'X-API-Key' = $cfg.apiKey }
$log  = Join-Path $base 'etiquetas.log'
$trava = Join-Path $base 'etiquetas.pid'
function Anota($t) { try { Add-Content -Path $log -Value ("{0:dd/MM HH:mm:ss} {1}" -f (Get-Date), $t) -Encoding UTF8 } catch {} }

# só um rodando por vez
if (Test-Path $trava) { $velho = [int](Get-Content $trava -ErrorAction SilentlyContinue | Select-Object -First 1); if ($velho -gt 4 -and $velho -ne $PID -and (Get-Process -Id $velho -ErrorAction SilentlyContinue)) { exit 0 } }
Set-Content -Path $trava -Value $PID
if ((Test-Path $log) -and (Get-Item $log).Length -gt 1MB) { Remove-Item $log -Force }

function Assinatura([byte[]]$bytes) {
  $hm = New-Object System.Security.Cryptography.HMACSHA256
  $hm.Key = [Text.Encoding]::UTF8.GetBytes($cfg.segredo)
  'sha256=' + (($hm.ComputeHash($bytes) | ForEach-Object { $_.ToString('x2') }) -join '')
}
function Enviar($obj) {
  $json = $obj | ConvertTo-Json -Depth 6 -Compress
  $bytes = [Text.Encoding]::UTF8.GetBytes($json)
  Invoke-RestMethod $cfg.webhookUrl -Method Post -ContentType 'application/json; charset=utf-8' -Body $bytes -Headers @{ 'X-OpenWA-Signature' = (Assinatura $bytes) } -TimeoutSec 60
}
function Sem([string]$t) { ($t.Normalize([Text.NormalizationForm]::FormD) -replace '\p{Mn}', '').Trim().ToLower() }

# telefone de cada conversa (o WhatsApp manda as conversas com um id interno, …@lid): guardado neste PC
$arqTel = Join-Path $base 'telefones.json'
$tels = @{}
if (Test-Path $arqTel) { try { (Get-Content $arqTel -Raw | ConvertFrom-Json).PSObject.Properties | ForEach-Object { $tels[$_.Name] = [string]$_.Value } } catch {} }

$feitos = @()
$ruins = 0
while ($true) {
  $espera = 180
  try {
    $passo = 'sessão'
    $sess = @(Invoke-RestMethod "$api/sessions?name=inmovya" -Headers $h -TimeoutSec 10 | ForEach-Object { $_ }) | Where-Object { $_.name -eq 'inmovya' } | Select-Object -First 1
    if ($sess -and (Invoke-RestMethod "$api/sessions/$($sess.id)" -Headers $h -TimeoutSec 10).status -eq 'ready') {
      $id = $sess.id
      $passo = 'lista de etiquetas'
      $labels = @(Invoke-RestMethod "$api/sessions/$id/labels" -Headers $h -TimeoutSec 30 | ForEach-Object { $_ })
      $porChat = @{}
      $falhas = @()
      foreach ($l in $labels) {
        $passo = "conversas da etiqueta $($l.name)"
        # o WhatsApp Web às vezes não lista as conversas de uma etiqueta: ela fica como estava (sem inventar "tirou")
        try { $chats = @(Invoke-RestMethod "$api/sessions/$id/labels/$([uri]::EscapeDataString($l.id))/chats" -Headers $h -TimeoutSec 60 | ForEach-Object { $_ }) }
        catch { $falhas += [string]$l.name; continue }
        finally { Start-Sleep -Milliseconds 400 } # sem pressa: não estoura o limite de pedidos do OpenWA
        foreach ($c in $chats) {
          if ($c.isGroup) { continue }
          if (-not $porChat.ContainsKey($c.id)) { $porChat[$c.id] = @{ chat = $c.id; telefone = [string]$c.phone; nome = [string]$c.name; etiquetas = @() } }
          $porChat[$c.id].etiquetas += [string]$l.name
        }
      }
      $passo = 'envio para o Inmovya'
      # acha o telefone das conversas novas (no máximo 150 por rodada, sem estourar o limite do OpenWA)
      $passo = 'telefones das conversas'
      $novos = 0
      foreach ($c in @($porChat.Values)) {
        if ($c.telefone.Length -ge 10) { $tels[$c.chat] = $c.telefone; continue }
        if ($tels.ContainsKey($c.chat)) { $c.telefone = $tels[$c.chat]; continue }
        if ($novos -ge 150) { continue }
        $novos++
        try {
          $t = Invoke-RestMethod "$api/sessions/$id/contacts/$([uri]::EscapeDataString($c.chat))/phone" -Headers $h -TimeoutSec 15
          $d = ([string]$(if ($t.phone) { $t.phone } else { $t.number })) -replace '\D', ''
          if ($d.Length -ge 10) { $tels[$c.chat] = $d; $c.telefone = $d }
        } catch {}
        Start-Sleep -Milliseconds 300
      }
      if ($novos) { try { $tels | ConvertTo-Json -Compress | Set-Content -Path $arqTel -Encoding UTF8 } catch {} }
      if ($falhas.Count) { Anota "não listou as conversas de: $($falhas -join ', ')" }
      $r = Enviar @{ event = 'inmovya.etiquetas'; completo = ($falhas.Count -lt $labels.Count); todas = @($labels | ForEach-Object { [string]$_.name }); falhas = @($falhas); chats = @($porChat.Values); feitos = $feitos }
      $feitos = @()
      # pedidos feitos no Inmovya (pelo celular): aplica no WhatsApp
      foreach ($pd in @($r.pedidos)) {
        if (-not $pd) { continue }
        $erro = $null
        try {
          $chat = [string]$pd.chat
          if (-not $chat) { $chat = "$($pd.telefone)@c.us" }
          foreach ($nome in @($pd.adicionar)) {
            if (-not $nome) { continue }
            $lb = $labels | Where-Object { (Sem $_.name) -eq (Sem $nome) } | Select-Object -First 1
            if (-not $lb) { throw "etiqueta '$nome' não existe no WhatsApp" }
            Invoke-RestMethod "$api/sessions/$id/labels/chat/$([uri]::EscapeDataString($chat))" -Method Post -Headers $h -ContentType 'application/json' -Body (@{ labelId = [string]$lb.id } | ConvertTo-Json) -TimeoutSec 30 | Out-Null
          }
          foreach ($nome in @($pd.remover)) {
            if (-not $nome) { continue }
            $lb = $labels | Where-Object { (Sem $_.name) -eq (Sem $nome) } | Select-Object -First 1
            if ($lb) { Invoke-RestMethod "$api/sessions/$id/labels/chat/$([uri]::EscapeDataString($chat))/$([uri]::EscapeDataString($lb.id))" -Method Delete -Headers $h -TimeoutSec 30 | Out-Null }
          }
        } catch { $erro = $_.Exception.Message; Anota "pedido $($pd.id): $erro" }
        $feitos += @{ id = $pd.id; erro = $erro }
        Start-Sleep 3
      }
      if ($feitos.Count) { $espera = 5 } # confirma logo e já lê de novo
      $ruins = 0
    } else {
      $espera = 60
      # vigia: se o WhatsApp caiu (Chrome travou ou fechou), fecha o Chrome escondido preso e reconecta sozinho
      $st = if ($sess) { (Invoke-RestMethod "$api/sessions/$($sess.id)" -Headers $h -TimeoutSec 10).status } else { '' }
      if ($sess -and $st -in @('failed', 'disconnected', 'error', 'stopped')) {
        $ruins++
        if ($ruins -ge 2) {
          Anota "WhatsApp caiu ($st): fechando o Chrome preso e reconectando"
          $sessDir = Join-Path $base 'app\data\sessions'
          Get-CimInstance Win32_Process -Filter "name='chrome.exe'" -ErrorAction SilentlyContinue | Where-Object { $_.CommandLine -like "*$sessDir*" } | ForEach-Object { Invoke-CimMethod -InputObject $_ -MethodName Terminate -ErrorAction SilentlyContinue | Out-Null }
          Start-Sleep 3
          Get-ChildItem $sessDir -Recurse -Force -Include 'SingletonLock','SingletonCookie','SingletonSocket','lockfile' -ErrorAction SilentlyContinue | Remove-Item -Force -ErrorAction SilentlyContinue
          try { Invoke-RestMethod "$api/sessions/$($sess.id)/start" -Method Post -Headers $h -TimeoutSec 60 | Out-Null } catch { Anota "reconectar -> $($_.Exception.Message)" }
          $ruins = 0
          $espera = 90
        }
      } else { $ruins = 0 }
    }
  } catch { Anota "$passo -> $($_.Exception.Message)"; $espera = if ("$($_.Exception.Message)" -match '429') { 600 } else { 90 } }
  Start-Sleep $espera
}
