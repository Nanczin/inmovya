# Instala o OpenWA no PC do Estevão (sem servidor, sem Docker) e liga a ponte com o Inmovya.
$ErrorActionPreference = 'Stop'
$aqui   = Split-Path -Parent $MyInvocation.MyCommand.Path
$base   = Join-Path $env:LOCALAPPDATA 'Inmovya\openwa'
$app    = Join-Path $base 'app'
$versao = '0.41.5'
function Passo($t) { Write-Host "`n==> $t" -ForegroundColor Cyan }
function Erro($t) { Write-Host "`n[ERRO] $t" -ForegroundColor Red; Read-Host 'Aperte Enter para fechar'; exit 1 }

Write-Host 'Inmovya + OpenWA - instalação' -ForegroundColor Yellow
Write-Host 'Isso leva uns 10 a 20 minutos na primeira vez. Não feche esta janela.'

Passo '1/5 Conferindo o Node.js'
$nodeOk = $false
try { $v = (node -v) -replace '^v', ''; if ([version]$v -ge [version]'22.19.0') { $nodeOk = $true; Write-Host "Node $v já instalado." } } catch {}
if (-not $nodeOk) {
  Write-Host 'Instalando o Node.js (pode pedir permissão do Windows: clique em Sim)...'
  winget install -e --id OpenJS.NodeJS.LTS --accept-source-agreements --accept-package-agreements
  $env:Path = [Environment]::GetEnvironmentVariable('Path', 'Machine') + ';' + [Environment]::GetEnvironmentVariable('Path', 'User')
  try { $v = (node -v) -replace '^v', '' } catch { Erro 'O Node.js não instalou. Instale pelo site nodejs.org (versão LTS) e rode de novo.' }
  if ([version]$v -lt [version]'22.19.0') { Erro "O Node.js instalado ($v) é antigo. Instale a versão LTS do site nodejs.org e rode de novo." }
}

Passo '2/5 Baixando o OpenWA'
New-Item -ItemType Directory -Force -Path $base | Out-Null
$zip = Join-Path $env:TEMP "openwa-$versao.zip"
$tmp = Join-Path $env:TEMP "openwa-$versao"
[Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12
Invoke-WebRequest -UseBasicParsing "https://github.com/rmyndharis/OpenWA/archive/refs/tags/v$versao.zip" -OutFile $zip
if (Test-Path $tmp) { Remove-Item -Recurse -Force $tmp }
Expand-Archive -Path $zip -DestinationPath $tmp -Force
$src = Get-ChildItem $tmp -Directory | Select-Object -First 1
New-Item -ItemType Directory -Force -Path $app | Out-Null
# copia por cima, sem apagar a pasta data (onde fica a sessão do WhatsApp)
robocopy $src.FullName $app /E /XD data node_modules /NFL /NDL /NJH /NJS /NP | Out-Null

Passo '3/5 Configurando'
$cfg = Get-Content (Join-Path $aqui 'config.json') -Raw | ConvertFrom-Json
$chrome = @("$env:ProgramFiles\Google\Chrome\Application\chrome.exe", "${env:ProgramFiles(x86)}\Google\Chrome\Application\chrome.exe", "$env:LOCALAPPDATA\Google\Chrome\Application\chrome.exe") | Where-Object { Test-Path $_ } | Select-Object -First 1
if (-not $chrome) { Erro 'Não achei o Google Chrome neste PC. Instale o Chrome e rode de novo.' }
$envTxt = @"
NODE_ENV=development
PORT=2785
BIND_HOST=127.0.0.1
SERVE_DASHBOARD=false
AUTO_START_SESSIONS=true
DATABASE_TYPE=sqlite
DATABASE_NAME=./data/openwa.sqlite
DATABASE_SYNCHRONIZE=true
DATABASE_LOGGING=false
ENGINE_TYPE=whatsapp-web.js
SESSION_DATA_PATH=./data/sessions
PUPPETEER_HEADLESS=true
PUPPETEER_EXECUTABLE_PATH=$chrome
PUPPETEER_ARGS=--disable-gpu,--disable-dev-shm-usage,--no-first-run
RESOLVE_LID_TO_PHONE=true
WEBHOOK_TIMEOUT=10000
WEBHOOK_RETRY_DELAY=5000
STORAGE_TYPE=local
STORAGE_LOCAL_PATH=./data/media
REDIS_ENABLED=false
QUEUE_ENABLED=false
CACHE_ENABLED=false
API_MASTER_KEY=$($cfg.apiKey)
UPDATE_CHECK_ENABLED=false
CORS_ORIGINS=https://inmovya-main.vercel.app
RATE_LIMIT_SHORT_LIMIT=40
RATE_LIMIT_MEDIUM_LIMIT=1500
RATE_LIMIT_LONG_LIMIT=30000
"@
[IO.File]::WriteAllText((Join-Path $app '.env'), $envTxt)

Passo '4/5 Instalando as peças (a parte mais demorada)'
$env:OPENWA_SKIP_DASHBOARD_POSTINSTALL = '1'
$env:PUPPETEER_SKIP_DOWNLOAD = 'true'
Push-Location $app
# --ignore-scripts: o banco (better-sqlite3) já vem pronto para Windows; sem isso o npm tenta compilar e pede o Visual Studio
npm ci --no-audit --no-fund --ignore-scripts
if ($LASTEXITCODE -eq 0) { node scripts/postinstall.js }
if ($LASTEXITCODE -ne 0) { Pop-Location; Erro 'A instalação das peças falhou. Tire um print desta janela e mande para o Claude.' }
npm run build
if ($LASTEXITCODE -ne 0) { Pop-Location; Erro 'A montagem do OpenWA falhou. Tire um print desta janela e mande para o Claude.' }
Pop-Location
Copy-Item (Join-Path $aqui 'ligar.ps1'), (Join-Path $aqui 'desligar.ps1'), (Join-Path $aqui 'etiquetas.ps1'), (Join-Path $aqui 'config.json') $base -Force

Passo '5/5 Criando os atalhos'
$sh = New-Object -ComObject WScript.Shell
$ps = "$env:SystemRoot\System32\WindowsPowerShell\v1.0\powershell.exe"
$at = $sh.CreateShortcut([IO.Path]::Combine([Environment]::GetFolderPath('Desktop'), 'Ligar OpenWA (Inmovya).lnk'))
$at.TargetPath = $ps; $at.Arguments = "-NoProfile -ExecutionPolicy Bypass -File `"$base\ligar.ps1`""; $at.WorkingDirectory = $base; $at.Save()
$at = $sh.CreateShortcut([IO.Path]::Combine([Environment]::GetFolderPath('Desktop'), 'Desligar OpenWA (Inmovya).lnk'))
$at.TargetPath = $ps; $at.Arguments = "-NoProfile -ExecutionPolicy Bypass -File `"$base\desligar.ps1`""; $at.WorkingDirectory = $base; $at.Save()
# liga sozinho quando o Windows inicia (escondido)
$at = $sh.CreateShortcut([IO.Path]::Combine([Environment]::GetFolderPath('Startup'), 'OpenWA Inmovya.lnk'))
$at.TargetPath = $ps; $at.Arguments = "-NoProfile -ExecutionPolicy Bypass -WindowStyle Hidden -File `"$base\ligar.ps1`" -silencioso"; $at.WorkingDirectory = $base; $at.Save()

Write-Host "`nInstalado! Agora vou ligar o OpenWA e mostrar o QR Code." -ForegroundColor Green
& (Join-Path $base 'ligar.ps1')
