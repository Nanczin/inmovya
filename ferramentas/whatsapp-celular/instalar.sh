#!/data/data/com.termux/files/usr/bin/bash
# Instala o leitor do WhatsApp do Inmovya no Termux (Android). Só leitura: nunca envia mensagem.
# Uso (dentro do Termux):
#   curl -fsSL https://raw.githubusercontent.com/Nanczin/inmovya/main/ferramentas/whatsapp-celular/instalar.sh | bash
set -e
BASE="https://raw.githubusercontent.com/Nanczin/inmovya/main/ferramentas/whatsapp-celular"
PASTA="$HOME/inmovya-leitor"

echo ""
echo "== Inmovya: instalando o leitor do WhatsApp (leva uns 5 a 10 minutos) =="
yes | pkg update -y >/dev/null 2>&1 || true
pkg install -y nodejs-lts git curl termux-tools >/dev/null

mkdir -p "$PASTA" "$HOME/.termux/boot"
cd "$PASTA"
curl -fsSL "$BASE/package.json" -o package.json
curl -fsSL "$BASE/leitor.mjs" -o leitor.mjs
echo "== baixando as peças (npm) =="
npm install --omit=dev --no-audit --no-fund --loglevel=error

# roda sempre: segura o celular acordado, atualiza o leitor uma vez por dia e religa se cair
cat > "$PASTA/rodar.sh" <<'RODAR'
#!/data/data/com.termux/files/usr/bin/bash
cd "$HOME/inmovya-leitor"
termux-wake-lock 2>/dev/null || true
ULTIMA=0
while true; do
  AGORA=$(date +%s)
  if [ $((AGORA - ULTIMA)) -gt 86400 ]; then
    curl -fsSL "https://raw.githubusercontent.com/Nanczin/inmovya/main/ferramentas/whatsapp-celular/leitor.mjs" -o leitor.novo && mv leitor.novo leitor.mjs || rm -f leitor.novo
    ULTIMA=$AGORA
  fi
  node leitor.mjs 2>&1 | tee -a leitor.log
  tail -n 2000 leitor.log > leitor.log.tmp 2>/dev/null && mv leitor.log.tmp leitor.log
  echo "leitor parou — religando em 10 segundos"
  sleep 10
done
RODAR
chmod +x "$PASTA/rodar.sh"

# liga sozinho quando o celular reinicia (precisa do app Termux:Boot)
cat > "$HOME/.termux/boot/inmovya-leitor.sh" <<'BOOT'
#!/data/data/com.termux/files/usr/bin/bash
termux-wake-lock
nohup "$HOME/inmovya-leitor/rodar.sh" >/dev/null 2>&1 &
BOOT
chmod +x "$HOME/.termux/boot/inmovya-leitor.sh"

echo ""
echo "== Pronto! Agora abra o Inmovya > Fila do WhatsApp > Servidor e clique em 'Aprovar este servidor'. =="
echo "== Deixe o Termux aberto (pode minimizar). Para parar: segure Ctrl e aperte C. =="
echo ""
exec "$PASTA/rodar.sh"
