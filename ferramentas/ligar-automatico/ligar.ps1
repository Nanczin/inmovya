# Inmovya - ligar automatico pelo Vincular ao Celular
# Recebe "inmovya-ligar:+5511999999999", abre o numero no Vincular ao Celular e aperta o botao de ligar.
param([string]$url)
$ErrorActionPreference = 'SilentlyContinue'
$pasta = Join-Path $env:LOCALAPPDATA 'Inmovya'
$log = Join-Path $pasta 'ligar.log'
function Anotar($t) { try { Add-Content -Path $log -Value ("{0:dd/MM HH:mm:ss}  {1}" -f (Get-Date), $t) -Encoding UTF8 } catch {} }

$num = ($url -replace '^inmovya-ligar:', '') -replace '%2B', '+' -replace '[^\d\+]', ''
if ($num.Length -lt 10) { Anotar "numero invalido: $url"; exit }
# trava: se o mesmo numero foi pedido ha menos de 10 segundos, nao liga de novo (evita ligacao dupla)
$trava = Join-Path $pasta 'ultima.txt'
try {
  $ult = Get-Content $trava -ErrorAction Stop
  $p = $ult -split ';'
  if ($p[0] -eq $num -and ((Get-Date) - [datetime]::Parse($p[1])).TotalSeconds -lt 10) { Anotar "ignorado (pedido repetido) $num"; exit }
} catch {}
Set-Content -Path $trava -Value ("{0};{1:o}" -f $num, (Get-Date))
Anotar "ligando $num"
Start-Process "tel:$num"

Add-Type -AssemblyName UIAutomationClient
Add-Type -AssemblyName UIAutomationTypes
Add-Type -AssemblyName System.Windows.Forms
Add-Type @"
using System;
using System.Runtime.InteropServices;
public class InmovyaJanela {
  [DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr hWnd);
  [DllImport("user32.dll")] public static extern bool ShowWindow(IntPtr hWnd, int nCmdShow);
  [DllImport("user32.dll")] public static extern bool IsIconic(IntPtr hWnd);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] public static extern IntPtr FindWindow(string cls, string title);
  [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] public static extern int GetWindowText(IntPtr hWnd, System.Text.StringBuilder sb, int max);
  public static string Titulo(IntPtr h) { var sb = new System.Text.StringBuilder(256); GetWindowText(h, sb, 256); return sb.ToString(); }
  [DllImport("user32.dll")] public static extern bool SetProcessDPIAware();
  public delegate bool EnumProc(IntPtr h, IntPtr l);
  [DllImport("user32.dll")] public static extern bool EnumWindows(EnumProc cb, IntPtr l);
  [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr h, out uint pid);
  [DllImport("user32.dll")] public static extern bool IsWindowVisible(IntPtr h);
  [StructLayout(LayoutKind.Sequential)] public struct RECT { public int L, T, R, B; }
  [DllImport("user32.dll")] public static extern bool GetWindowRect(IntPtr h, out RECT r);
  // todas as janelas visiveis: "hwnd|pid|largura|altura|titulo"
  public static string[] Visiveis() {
    var lista = new System.Collections.Generic.List<string>();
    EnumWindows((h, l) => {
      if (!IsWindowVisible(h)) return true;
      uint pid; GetWindowThreadProcessId(h, out pid);
      RECT r; GetWindowRect(h, out r);
      lista.Add(h.ToInt64() + "|" + pid + "|" + (r.R - r.L) + "|" + (r.B - r.T) + "|" + Titulo(h));
      return true;
    }, IntPtr.Zero);
    return lista.ToArray();
  }
}
"@
[InmovyaJanela]::SetProcessDPIAware() | Out-Null
$AE = [System.Windows.Automation.AutomationElement]
$TS = [System.Windows.Automation.TreeScope]
$botaoCond = New-Object System.Windows.Automation.PropertyCondition($AE::ControlTypeProperty, [System.Windows.Automation.ControlType]::Button)

# ---------- acha a janelinha da chamada pelo que esta na tela ----------
function Achar-Janelinha {
  $vistas = @{}
  $raiz = $AE::RootElement
  $walker = [System.Windows.Automation.TreeWalker]::ControlViewWalker
  foreach ($tela in [System.Windows.Forms.Screen]::AllScreens) {
    $bd = $tela.Bounds
    for ($y = $bd.Top + 20; $y -lt $bd.Bottom - 30; $y += 50) {
      for ($x = $bd.Left + 20; $x -lt $bd.Right - 10; $x += 60) {
        $el = $null
        try { $el = $AE::FromPoint((New-Object System.Windows.Point($x, $y))) } catch { continue }
        if (-not $el) { continue }
        # pula logo o que e do navegador/Claude (rapido: so pelo processo)
        $pidE = 0; try { $pidE = [int]$el.Current.ProcessId } catch { continue }
        if (-not $script:nomesProc.ContainsKey($pidE)) { $nm = ''; try { $nm = (Get-Process -Id $pidE -ErrorAction Stop).ProcessName } catch {}; $script:nomesProc[$pidE] = $nm }
        if ($script:nomesProc[$pidE] -match '^(chrome|msedge|firefox|opera|brave|claude|Code)$') { continue }
        # sobe ate a janela de cima
        $topo = $el
        try {
          for ($k = 0; $k -lt 40; $k++) {
            $pai = $walker.GetParent($topo)
            if (-not $pai -or [System.Windows.Automation.Automation]::Compare($pai, $raiz)) { break }
            $topo = $pai
          }
        } catch { continue }
        $chave = ($topo.GetRuntimeId() -join '.')
        if ($vistas.ContainsKey($chave)) { continue }
        $vistas[$chave] = 1
        try {
          $r = $topo.Current.BoundingRectangle
          $pn = ''; try { $pn = (Get-Process -Id $topo.Current.ProcessId -ErrorAction Stop).ProcessName } catch {}
          if (-not $anotouGrade) { $script:gradeLista += ("'" + $topo.Current.Name + "' [" + $pn + "] " + [math]::Round($r.Width) + "x" + [math]::Round($r.Height)) }
          if ($r.IsEmpty -or $r.Width -gt 900 -or $r.Height -gt 650) { continue }
          if ($pn -match '^(chrome|msedge|firefox|opera|brave|claude|Code)$') { continue }
          $temDesl = $false; $temRel = $false; $temNum = $false; $nb = 0
          foreach ($b in $topo.FindAll($TS::Descendants, $botaoCond)) { $nb++; if (($b.Current.Name) -match $desligarNomes) { $temDesl = $true } }
          foreach ($t in $topo.FindAll($TS::Descendants, $textoCond)) { $n = ($t.Current.Name).Trim(); if ($n -match $relogio) { $temRel = $true }; if ($n -match '^\+?[\d\s\(\)-]{10,}$' -or $n -match 'Chamando|Discando|Calling') { $temNum = $true } }
          if ($temDesl -or (($temRel -or $temNum) -and $nb -le 12)) { return $topo }
        } catch {}
      }
    }
  }
  if (-not $anotouGrade) { $script:anotouGrade = $true; Anotar ("na tela (nao achei a janelinha): " + ($script:gradeLista -join ', ')) }
  return $null
}
$gradeLista = @(); $anotouGrade = $false; $nomesProc = @{}

# ---------- passa o audio da chamada para o celular ----------
function Trocar-Audio($b) {
  $n = $b.Current.Name
  try {
    $ip = $b.GetCurrentPattern([System.Windows.Automation.InvokePattern]::Pattern)
    $ip.Invoke()
  } catch {
    try { $tp = $b.GetCurrentPattern([System.Windows.Automation.TogglePattern]::Pattern); $tp.Toggle() } catch { Anotar "nao consegui apertar '$n': $($_.Exception.Message)"; return $false }
  }
  Anotar "apertei '$n' (audio para o celular)"
  # se abriu um menu para escolher o aparelho, escolhe o celular
  Start-Sleep -Milliseconds 700
  try {
    $condItem = ([System.Windows.Automation.OrCondition]::new([System.Windows.Automation.Condition[]]@(
      (New-Object System.Windows.Automation.PropertyCondition($AE::ControlTypeProperty, [System.Windows.Automation.ControlType]::MenuItem)),
      (New-Object System.Windows.Automation.PropertyCondition($AE::ControlTypeProperty, [System.Windows.Automation.ControlType]::ListItem)),
      (New-Object System.Windows.Automation.PropertyCondition($AE::ControlTypeProperty, [System.Windows.Automation.ControlType]::RadioButton)))))
    $itens = @()
    foreach ($jw in $AE::RootElement.FindAll($TS::Children, [System.Windows.Automation.Condition]::TrueCondition)) {
      if ($pids.ContainsKey([int]$jw.Current.ProcessId)) { $itens += @($jw.FindAll($TS::Descendants, $condItem)) }
    }
    foreach ($it in $itens) {
      $in = ($it.Current.Name).Trim()
      if ($in -match '(telefone|celular|smartphone|phone)' -and $in -notmatch '(PC|computador|alto-falante|fone de ouvido|speaker|headset)') {
        try { $it.GetCurrentPattern([System.Windows.Automation.SelectionItemPattern]::Pattern).Select() } catch { try { $it.GetCurrentPattern([System.Windows.Automation.InvokePattern]::Pattern).Invoke() } catch {} }
        Anotar "escolhi '$in' no menu de audio"
        break
      }
    }
  } catch {}
  return $true
}

# ---------- acompanha a chamada e conta para a Oferta Ativa (http://localhost:47811/estado) ----------
# chamando -> em_chamada (apareceu o cronometro = o lead atendeu) -> encerrada / nao_atendeu
function Acompanhar-Chamada {
  $porta = 47811
  $ouvinte = $null
  for ($i = 0; $i -lt 8 -and -not $ouvinte; $i++) {
    try {
      $o = New-Object System.Net.Sockets.TcpListener([System.Net.IPAddress]::Loopback, $porta)
      $o.Start(); $ouvinte = $o
    } catch {
      # outra ligacao ainda esta sendo acompanhada: pede para ela parar
      try { $c = New-Object System.Net.Sockets.TcpClient('127.0.0.1', $porta); $sw = New-Object System.IO.StreamWriter($c.GetStream()); $sw.Write("GET /parar HTTP/1.0`r`n`r`n"); $sw.Flush(); $c.Close() } catch {}
      Start-Sleep -Milliseconds 400
    }
  }
  if (-not $ouvinte) { Anotar "nao consegui abrir o canal 47811"; return }
  $estado = 'chamando'; $tempo = ''; $atendeu = $false; $viuControles = $false
  $inicio = Get-Date; $semChamadaDesde = $null; $fimEm = $null; $ultimaVarredura = [datetime]::MinValue; $anotouTextos = $false
  $relogio = '^\d{1,2}:\d{2}(:\d{2})?$'
  $desligarNomes = '(Encerrar|Desligar|Finalizar|End call|Hang up)'
  # botao que passa o audio da chamada do PC para o celular
  $audioNomes = '(telefone|celular|smartphone|phone|dispositivo|device).*(.udio|audio)|(.udio|audio).*(telefone|celular|smartphone|phone|dispositivo|device)|Transferir (a )?(chamada|.udio)|Alternar .udio|Switch audio|Use phone|Usar (o )?(telefone|celular)'
  $baseRel = @{}; $ultimoRelogio = $null; $relogioAndou = $false
  $CT = [System.Windows.Automation.ControlType]
  $amploCond = [System.Windows.Automation.OrCondition]::new([System.Windows.Automation.Condition[]]@(
    $botaoCond,
    (New-Object System.Windows.Automation.PropertyCondition($AE::ControlTypeProperty, $CT::MenuItem)),
    (New-Object System.Windows.Automation.PropertyCondition($AE::ControlTypeProperty, $CT::ListItem)),
    (New-Object System.Windows.Automation.PropertyCondition($AE::ControlTypeProperty, $CT::SplitButton)),
    (New-Object System.Windows.Automation.PropertyCondition($AE::ControlTypeProperty, $CT::Hyperlink)),
    (New-Object System.Windows.Automation.PropertyCondition($AE::ControlTypeProperty, $CT::CheckBox))
  ))
  $ultimaBuscaGeral = [datetime]::MinValue; $anotouAchado = $false; $anotouTodas = $false; $anotouChamada = $false; $anotouPequena = $false; $janelaFixa = $null; $ultimaGrade = [datetime]::MinValue; $ultimaAssin = ''; $expansoes = 0; $ultimaExpansao = [datetime]::MinValue
  $trocouAudio = $false; $tentativasAudio = 0; $anotouJanelas = $false
  # janelas do Vincular ao Celular (pelo processo, porque a janela da chamada pode ter outro titulo)
  $pids = @{}
  foreach ($nomeProc in @('PhoneExperienceHost', 'YourPhone', 'PhoneLink')) { foreach ($pr in (Get-Process -Name $nomeProc -ErrorAction SilentlyContinue)) { $pids[[int]$pr.Id] = 1 } }
  $textoCond = New-Object System.Windows.Automation.PropertyCondition($AE::ControlTypeProperty, [System.Windows.Automation.ControlType]::Text)
  while (((Get-Date) - $inicio).TotalMinutes -lt 90) {
    # --- olha o Vincular ao Celular a cada 0,7 s ---
    if (((Get-Date) - $ultimaVarredura).TotalMilliseconds -ge 700 -and -not $fimEm) {
      $ultimaVarredura = Get-Date
      $achouRelogio = $null; $achouDesligar = $false; $textos = @(); $relogiosAgora = @(); $botoesAudio = @(); $todosBotoes = @(); $titulos = @()
      try {
        $janelas = $AE::RootElement.FindAll($TS::Children, [System.Windows.Automation.Condition]::TrueCondition)
        foreach ($j in $janelas) {
          $t = $j.Current.Name
          $doPhoneLink = $pids.ContainsKey([int]$j.Current.ProcessId)
          if (-not $doPhoneLink -and $t -notlike '*Vincular ao Celular*' -and $t -notlike '*Phone Link*' -and $t -notlike '*Vincular ao Telefone*' -and $t -notlike '*Chamada*' -and $t -notlike '*Call*') { continue }
          $titulos += "'$t'"
          foreach ($x in $j.FindAll($TS::Descendants, $textoCond)) {
            $n = ($x.Current.Name).Trim()
            if ($n) { $textos += $n; if ($n -match $relogio) { $relogiosAgora += $n } }
          }
          foreach ($b in $j.FindAll($TS::Descendants, $amploCond)) {
            $bn = ($b.Current.Name).Trim()
            if ($bn) { $todosBotoes += $bn }
            if ($bn -match $desligarNomes) { $achouDesligar = $true }
            elseif ($bn -match $audioNomes) { $botoesAudio += $b }
          }
        }
      } catch {}
      # janelinha da chamada (numero, tempo, botao vermelho e a setinha). O Windows nao a lista como janela normal,
      # entao ela e achada pelo que esta NA TELA: pergunta "o que esta neste ponto?" numa grade pela tela toda.
      if (((Get-Date) - $ultimaBuscaGeral).TotalMilliseconds -ge 1000) {
        $ultimaBuscaGeral = Get-Date
        $janelaChamada = $null; $botoesChamada = @()
        if ($janelaFixa) { try { $null = $janelaFixa.Current.BoundingRectangle; if ($janelaFixa.Current.BoundingRectangle.IsEmpty) { $janelaFixa = $null } } catch { $janelaFixa = $null } }
        if (-not $janelaFixa -and ((Get-Date) - $ultimaGrade).TotalSeconds -ge 4 -and ((Get-Date) - $inicio).TotalSeconds -lt 120) {
          $ultimaGrade = Get-Date
          $janelaFixa = Achar-Janelinha
          if ($janelaFixa) { Anotar ("achei a janelinha da chamada na tela: '" + $janelaFixa.Current.Name + "'") }
        }
        if ($janelaFixa) {
          try {
            $j2 = $janelaFixa
            $bs = @(); $temDesligar = $false; $auds = @(); $rels = @()
            foreach ($b2 in $j2.FindAll($TS::Descendants, $amploCond)) {
              $bn2 = ($b2.Current.Name).Trim()
              $bs += ,@($b2, $bn2)
              if ($bn2 -match $desligarNomes) { $temDesligar = $true }
              elseif ($bn2 -and $bn2 -match $audioNomes) { $auds += $b2 }
            }
            foreach ($x2 in $j2.FindAll($TS::Descendants, $textoCond)) { $n2 = ($x2.Current.Name).Trim(); if ($n2 -match $relogio) { $rels += $n2 } }
            $janelaChamada = $j2; $botoesChamada = $bs
            if ($temDesligar) { $achouDesligar = $true }
            $relogiosAgora += $rels; $botoesAudio += $auds
            $assin = (($bs | ForEach-Object { "'" + $_[1] + "'" }) -join ', ')
            if ($assin -ne $ultimaAssin) { $ultimaAssin = $assin; Anotar ("botoes da janelinha: " + $assin + " / horarios: " + ($rels -join ', ')) }
            if ($auds.Count -and -not $anotouAchado) { $anotouAchado = $true; Anotar ("achei '" + $auds[0].Current.Name + "' na janelinha da chamada") }
          } catch { Anotar ("erro lendo a janelinha: " + $_.Exception.Message); $janelaFixa = $null }
        }
        # ainda discando: ja abre a setinha da janelinha para o "Usar telefone" ficar pronto (nunca aperta o botao vermelho)
        if ($janelaChamada -and -not $botoesAudio.Count -and -not $trocouAudio -and $expansoes -lt 2 -and ((Get-Date) - $ultimaExpansao).TotalSeconds -gt 2) {
          $outros = @($botoesChamada | Where-Object { $_[1] -notmatch $desligarNomes -and $_[1] -notmatch '(Fechar|Close|Minimizar|Minimize|Maximizar|Maximize|Mudo|Mute|Teclado|Keypad)' })
          $seta = $outros | Where-Object { $_[1] -match '(Expandir|Mostrar|Mais|Abrir|Expand|More|Show|op..es|options|controles|controls)' } | Select-Object -First 1
          if (-not $seta -and $outros.Count -eq 1) { $seta = $outros[0] }
          if ($seta) {
            $expansoes++; $ultimaExpansao = Get-Date
            try { $seta[0].GetCurrentPattern([System.Windows.Automation.InvokePattern]::Pattern).Invoke() } catch {
              try { $seta[0].GetCurrentPattern([System.Windows.Automation.ExpandCollapsePattern]::Pattern).Expand() } catch {
                try { $seta[0].GetCurrentPattern([System.Windows.Automation.TogglePattern]::Pattern).Toggle() } catch { Anotar "nao consegui abrir a setinha: $($_.Exception.Message)" }
              }
            }
            Anotar ("abri a setinha '" + $seta[1] + "' da janelinha da chamada")
          } elseif ($expansoes -eq 0) { $expansoes = 2; Anotar "nao sei qual e a setinha da janelinha da chamada" }
        }
      }
      if (-not $anotouTextos -and ((Get-Date) - $inicio).TotalSeconds -gt 6) {
        Anotar ("textos vistos na chamada: " + (($textos | Select-Object -Unique | Select-Object -First 25) -join ' | ') + " / botao desligar: $achouDesligar")
        $anotouTextos = $true
      }
      # cronometro da chamada = um horario que NAO estava na tela no comeco e que muda (anda) de uma olhada para outra
      # (assim horarios do historico/mensagens nao sao confundidos com o lead atendendo)
      if (((Get-Date) - $inicio).TotalSeconds -lt 2) { foreach ($r in $relogiosAgora) { $baseRel[$r] = 1 } }
      else {
        $novo = $relogiosAgora | Where-Object { -not $baseRel.ContainsKey($_) } | Select-Object -First 1
        if ($novo) {
          if ($relogioAndou -or ($ultimoRelogio -and $novo -ne $ultimoRelogio)) { $relogioAndou = $true; $achouRelogio = $novo }
          $ultimoRelogio = $novo
        }
      }
      if (-not $anotouJanelas -and ((Get-Date) - $inicio).TotalSeconds -gt 8) {
        Anotar ("janelas do Vincular: " + ($titulos -join ', ') + " / botoes: " + (($todosBotoes | Select-Object -Unique | Select-Object -First 40) -join ' | '))
        $anotouJanelas = $true
      }
      if ($achouRelogio -or $achouDesligar) { $viuControles = $true; $semChamadaDesde = $null }
      # a ligacao esta rolando (cronometro andando): aperta "Usar telefone" (uma vez por ligacao)
      if (-not $trocouAudio -and $botoesAudio.Count -and $tentativasAudio -lt 5 -and $achouRelogio) {
        $tentativasAudio++
        $trocouAudio = Trocar-Audio $botoesAudio[0]
      }
      if ($achouRelogio -and $achouRelogio -ne '0:00' -and $achouRelogio -ne '00:00') {
        if (-not $atendeu) { Anotar ("o lead atendeu ($achouRelogio). Botoes na chamada: " + (($todosBotoes | Select-Object -Unique) -join ' | ')) }
        $atendeu = $true; $estado = 'em_chamada'; $tempo = $achouRelogio
      } elseif ($achouDesligar) {
        if (-not $atendeu) { $estado = 'chamando' }
      } elseif ($viuControles) {
        if (-not $semChamadaDesde) { $semChamadaDesde = Get-Date }
        elseif (((Get-Date) - $semChamadaDesde).TotalSeconds -gt 4) {
          $estado = if ($atendeu) { 'encerrada' } else { 'nao_atendeu' }
          Anotar "chamada terminou: $estado $tempo"
          $fimEm = Get-Date
        }
      } elseif (((Get-Date) - $inicio).TotalSeconds -gt 25) { $estado = 'desconhecido' }
    }
    # --- responde a Oferta Ativa ---
    try {
      while ($ouvinte.Pending()) {
        $cli = $ouvinte.AcceptTcpClient()
        $cli.ReceiveTimeout = 1000
        $rd = New-Object System.IO.StreamReader($cli.GetStream())
        $linha = $rd.ReadLine()
        while ($true) { $l = $rd.ReadLine(); if ($l -eq $null -or $l -eq '') { break } }
        if ($linha -like '*/parar*') { $cli.Close(); $ouvinte.Stop(); Anotar "acompanhamento parado (nova ligacao)"; return }
        $corpo = '{"estado":"' + $estado + '","tempo":"' + $tempo + '","numero":"' + $num + '"}'
        $cab = "HTTP/1.1 200 OK`r`nContent-Type: application/json`r`nAccess-Control-Allow-Origin: *`r`nAccess-Control-Allow-Methods: GET, OPTIONS`r`nAccess-Control-Allow-Headers: *`r`nAccess-Control-Allow-Private-Network: true`r`nCache-Control: no-store`r`nContent-Length: " + [Text.Encoding]::UTF8.GetByteCount($corpo) + "`r`nConnection: close`r`n`r`n"
        $bytes = [Text.Encoding]::UTF8.GetBytes($cab + $corpo)
        $cli.GetStream().Write($bytes, 0, $bytes.Length)
        $cli.Close()
      }
    } catch {}
    # depois que terminou, continua respondendo 2 minutos (para a tela pegar o resultado) e sai
    if ($fimEm -and ((Get-Date) - $fimEm).TotalSeconds -gt 120) { break }
    Start-Sleep -Milliseconds 150
  }
  try { $ouvinte.Stop() } catch {}
}

# nomes do botao de ligar (portugues e ingles)
$nomes = @('Ligar', 'Chamar', 'Fazer chamada', 'Iniciar chamada', 'Ligar para', 'Call', 'Make call', 'Start call')

$fim = (Get-Date).AddSeconds(15)
$vistos = @{}
while ((Get-Date) -lt $fim) {
  Start-Sleep -Milliseconds 400
  $janelas = $AE::RootElement.FindAll($TS::Children, [System.Windows.Automation.Condition]::TrueCondition)
  foreach ($j in $janelas) {
    $titulo = $j.Current.Name
    if ($titulo -notlike '*Vincular ao Celular*' -and $titulo -notlike '*Phone Link*' -and $titulo -notlike '*Vincular ao Telefone*') { continue }
    $botoes = $j.FindAll($TS::Descendants, $botaoCond)
    foreach ($b in $botoes) {
      $n = ($b.Current.Name).Trim()
      if ($n) { $vistos[$n] = 1 }
      # o botao verde se chama "Ligar Numero discado +55..." (ou so "Ligar"/"Call")
      $ehLigar = ($nomes -contains $n) -or ($n -match '^(Ligar|Chamar|Call)\s+(N.mero|number)')
      if ($ehLigar -and $b.Current.IsEnabled) {
        try {
          # traz o Vincular ao Celular para frente, seleciona o botao verde e aperta Enter
          $h = [IntPtr]$j.Current.NativeWindowHandle
          if ($h -eq [IntPtr]::Zero) { $h = [InmovyaJanela]::FindWindow($null, $titulo) }
          if ($h -ne [IntPtr]::Zero) { if ([InmovyaJanela]::IsIconic($h)) { [InmovyaJanela]::ShowWindow($h, 9) | Out-Null }; [InmovyaJanela]::SetForegroundWindow($h) | Out-Null }
          Start-Sleep -Milliseconds 250
          $b.SetFocus()
          Start-Sleep -Milliseconds 200
          [System.Windows.Forms.SendKeys]::SendWait('{ENTER}')
          Anotar "selecionei e apertei Enter no botao '$n'"
          # deixa a chamada comecar e minimiza o Vincular ao Celular (volta para o Inmovya)
          Start-Sleep -Milliseconds 1500
          if ($h -eq [IntPtr]::Zero) { $h = [InmovyaJanela]::FindWindow($null, $titulo) }
          if ($h -eq [IntPtr]::Zero) {
            # so minimiza a janela da frente se ela for mesmo o Vincular ao Celular (nunca o Chrome)
            $f = [InmovyaJanela]::GetForegroundWindow(); $tf = [InmovyaJanela]::Titulo($f)
            if ($tf -like '*Vincular ao Celular*' -or $tf -like '*Phone Link*' -or $tf -like '*Vincular ao Telefone*') { $h = $f } else { Anotar "janela da frente nao e o Vincular ao Celular: '$tf'" }
          }
          if ($h -ne [IntPtr]::Zero) {
            $ok = [InmovyaJanela]::ShowWindow($h, 6)
            Anotar "minimizei o Vincular ao Celular (janela $h, '$titulo', resultado $ok)"
          } else { Anotar "nao achei a janela para minimizar ('$titulo')" }
          Acompanhar-Chamada
          exit
        } catch { Anotar "nao consegui apertar '$n': $($_.Exception.Message)" }
      }
    }
  }
}
Anotar ("nao achei o botao de ligar. Botoes vistos: " + (($vistos.Keys | Sort-Object) -join ' | '))
