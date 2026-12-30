@echo off
title Atualizar OpenWA - Inmovya
echo Atualizando os scripts do OpenWA (as etiquetas passam a sincronizar pelo celular)...
set "DESTINO=%LOCALAPPDATA%\Inmovya\openwa"
if not exist "%DESTINO%\config.json" (
  echo.
  echo Nao achei o OpenWA instalado neste PC. Instale primeiro pelo INSTALAR.bat.
  pause
  exit /b 1
)
copy /Y "%~dp0ligar.ps1" "%DESTINO%\" >nul
copy /Y "%~dp0desligar.ps1" "%DESTINO%\" >nul
copy /Y "%~dp0etiquetas.ps1" "%DESTINO%\" >nul
powershell -NoProfile -ExecutionPolicy Bypass -File "%DESTINO%\ligar.ps1"
echo.
echo Pronto! As etiquetas do WhatsApp agora sincronizam com o Inmovya a cada 2 minutos, mesmo sem o WhatsApp Web aberto.
pause