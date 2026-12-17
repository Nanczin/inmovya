// content/privacidade.js — MODO PRIVACIDADE no WhatsApp Web.
// Embaça nomes, fotos, prévias e mensagens para quem olha a sua tela. Passe o mouse para ver.
// Liga/desliga: botão do olho (canto de baixo, à esquerda) ou Alt+P. Fica lembrado.
// Só muda a aparência (CSS): não mexe em nada do WhatsApp nem nos envios.
(() => {
  if (window.__isPrivacidade) return;
  window.__isPrivacidade = true;
  if (String(location.href).includes('inmovya_auto')) return; // janela escondida da esteira

  const CHAVE = 'privacidadeAtiva';
  const css = document.createElement('style');
  css.id = 'is-privacidade-style';
  css.textContent = `
    html.is-priv #pane-side [role="listitem"],
    html.is-priv #pane-side [role="row"],
    html.is-priv #main header,
    html.is-priv #main [role="row"],
    html.is-priv #main [role="listitem"],
    html.is-priv #main .message-in,
    html.is-priv #main .message-out,
    html.is-priv #main footer:not(:focus-within),
    html.is-priv [data-animate-drawer-content] section,
    html.is-priv #is-cartao .topo,
    html.is-priv #is-cartao .corpo,
    html.is-priv #is-cartao-btn .st,
    html.is-priv [role="dialog"] [role="listitem"],
    html.is-priv [role="application"] [role="listitem"] {
      filter: blur(7px) saturate(.6);
      transition: filter .18s ease;
    }
    html.is-priv #pane-side [role="listitem"]:hover,
    html.is-priv #pane-side [role="row"]:hover,
    html.is-priv #main header:hover,
    html.is-priv #main [role="row"]:hover,
    html.is-priv #main [role="listitem"]:hover,
    html.is-priv #main .message-in:hover,
    html.is-priv #main .message-out:hover,
    html.is-priv #main footer:hover,
    html.is-priv [data-animate-drawer-content] section:hover,
    html.is-priv #is-cartao:hover .topo,
    html.is-priv #is-cartao:hover .corpo,
    html.is-priv #is-cartao-btn:hover .st,
    html.is-priv [role="dialog"] [role="listitem"]:hover,
    html.is-priv [role="application"] [role="listitem"]:hover {
      filter: none;
    }
    /* linhas dentro de linhas não somam o embaçado */
    html.is-priv #pane-side [role="listitem"] [role="row"],
    html.is-priv #pane-side [role="row"] [role="listitem"],
    html.is-priv #main [role="row"] [role="listitem"],
    html.is-priv #main [role="listitem"] [role="row"],
    html.is-priv #main [role="row"] .message-in,
    html.is-priv #main [role="row"] .message-out { filter: none; }
    #is-topo {
      position: fixed; z-index: 10001; display: none; align-items: center; gap: 6px;
      padding: 3px; border-radius: 999px; cursor: grab; touch-action: none; user-select: none;
    }
    #is-topo:hover { background: rgba(0,0,0,.05); }
    #is-topo.on { display: inline-flex; }
    #is-fila-pill { display: none; align-items: center; gap: 4px; height: 26px; padding: 0 9px; border-radius: 999px;
      background: #fff7e6; color: #7a4b00; border: 1px solid #f3d39b; font: 600 11.5px/1 system-ui, sans-serif; white-space: nowrap; cursor: default; }
    #is-fila-pill.on { display: inline-flex; }
    #is-fila-pill.livre { background: #e8f7ee; color: #146c3a; border-color: #b6e3c6; }
    #is-priv-btn {
      width: 32px; height: 32px; border-radius: 999px; border: 1px solid rgba(0,0,0,.08);
      display: grid; place-items: center; cursor: pointer; padding: 0;
      background: #ffffff; color: #013459; box-shadow: 0 2px 8px rgba(0,0,0,.12);
      transition: transform .15s ease, background .15s ease;
    }
    #is-topo #is-dsp-botao {
      position: relative !important; left: auto !important; bottom: auto !important;
      width: 32px; height: 32px; padding: 0 !important; border-radius: 999px !important; justify-content: center;
      font-size: 0 !important; gap: 0 !important; box-shadow: 0 2px 8px rgba(29,78,216,.25) !important;
    }
    #is-topo #is-dsp-botao::before { content: '📣'; font-size: 15px; line-height: 1; }
    #is-topo #is-dsp-botao .dsp-ponto { position: absolute; top: -1px; right: -1px; width: 9px; height: 9px; }
    #is-priv-btn:hover { transform: translateY(-2px); }
    html.is-priv #is-priv-btn { background: #013459; color: #fff; border-color: #013459; }
    body.dark #is-priv-btn { background: #202c33; color: #e9edef; border-color: rgba(255,255,255,.08); }
    html.is-priv body.dark #is-priv-btn { background: #f5a142; color: #2a1503; }
    #is-priv-btn svg { width: 17px; height: 17px; }
    #is-priv-aviso {
      position: fixed; left: 50%; top: 14px; z-index: 10005; padding: 6px 10px; border-radius: 999px;
      background: #013459; color: #fff; font: 600 12px/1.2 -apple-system, "Segoe UI", Roboto, Arial, sans-serif;
      box-shadow: 0 6px 18px rgba(0,0,0,.18); opacity: 0; transform: translate(-50%, -6px); transition: all .2s ease; pointer-events: none;
    }
    #is-priv-aviso.on { opacity: 1; transform: translate(-50%, 0); }
  `;
  (document.head || document.documentElement).appendChild(css);

  const OLHO = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M2 12s3.6-7 10-7 10 7 10 7-3.6 7-10 7S2 12 2 12z"/><circle cx="12" cy="12" r="3"/></svg>';
  const OLHO_FECHADO = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M17.9 17.9A10.4 10.4 0 0 1 12 19c-6.4 0-10-7-10-7a18.6 18.6 0 0 1 5.1-5.9"/><path d="M9.9 5.2A9.7 9.7 0 0 1 12 5c6.4 0 10 7 10 7a18.7 18.7 0 0 1-2.2 3.2"/><path d="M14.1 14.1a3 3 0 1 1-4.2-4.2"/><path d="m2 2 20 20"/></svg>';

  let ativo = false;
  let btn = null;
  let aviso = null;
  let timerAviso = 0;

  function avisar(texto) {
    if (!aviso) {
      aviso = document.createElement('div');
      aviso.id = 'is-priv-aviso';
      aviso.setAttribute('role', 'status');
      document.body.appendChild(aviso);
    }
    aviso.textContent = texto;
    aviso.classList.add('on');
    clearTimeout(timerAviso);
    timerAviso = setTimeout(() => aviso && aviso.classList.remove('on'), 1800);
  }

  function aplicar(v, mostrarAviso) {
    ativo = !!v;
    document.documentElement.classList.toggle('is-priv', ativo);
    if (btn) {
      btn.innerHTML = ativo ? OLHO_FECHADO : OLHO;
      btn.title = ativo ? 'Privacidade ligada: passe o mouse para ver. Clique (ou Alt+P) para desligar.' : 'Ligar privacidade (embaça contatos e mensagens) — Alt+P';
      btn.setAttribute('aria-label', btn.title);
      btn.setAttribute('aria-pressed', String(ativo));
    }
    if (mostrarAviso) avisar(ativo ? 'Privacidade ligada' : 'Privacidade desligada');
  }

  function alternar() {
    aplicar(!ativo, true);
    try { chrome.storage.local.set({ [CHAVE]: ativo }); } catch (_) { /* extensão recarregada */ }
  }

  // título "WhatsApp" / "WhatsApp Business" no topo da lista de conversas (procura o TEXTO, guarda e reaproveita)
  let tituloCache = null;
  const ehTitulo = n => /^\s*WhatsApp( Business)?\s*$/i.test(n.nodeValue || '');
  function visivelNoTopo(node) {
    const el = node && node.parentElement;
    if (!el || !el.isConnected) return null;
    const range = document.createRange();
    range.selectNodeContents(node);
    const r = range.getBoundingClientRect();
    if (!r.width || !r.height || r.top > 160 || r.left > window.innerWidth * 0.6) return null;
    return r;
  }
  function tituloWhatsApp() {
    if (tituloCache && ehTitulo(tituloCache)) {
      const r = visivelNoTopo(tituloCache);
      if (r) return r;
    }
    tituloCache = null;
    const raiz = document.getElementById('app') || document.body;
    const w = document.createTreeWalker(raiz, NodeFilter.SHOW_TEXT, { acceptNode: n => (ehTitulo(n) ? NodeFilter.FILTER_ACCEPT : NodeFilter.FILTER_SKIP) });
    let n;
    while ((n = w.nextNode())) {
      if (n.parentElement && n.parentElement.closest('#is-topo, #is-cartao, #main')) continue;
      const r = visivelNoTopo(n);
      if (r) { tituloCache = n; return r; }
    }
    // o nome "WhatsApp" do WhatsApp novo é um desenho (data-icon="wa-wordmark…")
    for (const el of document.querySelectorAll('[data-icon*="wordmark" i], [data-icon*="wa-logo" i], [data-icon="wa-wordmark-refreshed"]')) {
      if (el.closest('#is-topo, #main')) continue;
      const r = el.getBoundingClientRect();
      if (r.width && r.height && r.top < 160 && r.left < window.innerWidth * 0.6) return r;
    }
    // o nome pode ser um desenho (logo em SVG) com o rótulo "WhatsApp"
    for (const el of document.querySelectorAll('[aria-label], [title], svg title, h1')) {
      const rot = el.tagName === 'title' ? el.textContent : el.getAttribute('aria-label') || el.getAttribute('title') || (el.tagName === 'H1' ? el.textContent : '');
      if (!/^\s*WhatsApp( Business)?\s*$/i.test(rot || '')) continue;
      const alvo = el.tagName === 'title' ? el.parentElement : el;
      if (!alvo || alvo.closest('#is-topo, #main')) continue;
      const r = alvo.getBoundingClientRect();
      if (r.width && r.height && r.width < 420 && r.height < 70 && r.top < 160 && r.left < window.innerWidth * 0.6) return r;
    }
    return null;
  }
  // reserva: os ícones do topo da lista (⋮ e nova conversa). Os botões ficam à esquerda deles.
  function iconesDoTopo() {
    const side = document.getElementById('side') || document.getElementById('pane-side');
    const rs = side ? side.getBoundingClientRect() : { left: 70, right: window.innerWidth * 0.45 };
    let melhor = null;
    for (const el of document.querySelectorAll('[data-icon], [role="button"], button')) {
      if (el.closest('#is-topo, #main, #pane-side, #is-cartao')) continue;
      const r = el.getBoundingClientRect();
      if (!r.width || r.width > 48 || r.height > 48 || r.top > 90 || r.top < 0) continue;
      // só os ícones da metade direita do topo da lista (⋮ e nova conversa)
      if (r.left < rs.left + (rs.right - rs.left) * 0.5 || r.right > rs.right + 4) continue;
      if (!melhor || r.left < melhor.left) melhor = r;
    }
    return melhor;
  }
  // caixinha ao lado do nome "WhatsApp": olho da privacidade + botão do Disparo
  // posição escolhida arrastando (fica lembrada)
  // A posição arrastada é guardada RELATIVA ao nome "WhatsApp" (não em pixels da tela),
  // e os botões nunca saem do topo da lista de conversas (nem vão para cima da conversa).
  const CHAVE_POS = 'privTopoRel';
  let posSalva = null;
  try {
    chrome.storage.local.remove('privTopoPos'); // posição antiga em pixels da tela: descartada
    chrome.storage.local.get(CHAVE_POS, r => { posSalva = r && r[CHAVE_POS] ? r[CHAVE_POS] : null; });
  } catch (_) { /* segue */ }
  let arrastando = false;
  let ultimaAuto = { l: 0, t: 0 };
  function limitesDoTopo(box) {
    const lista = document.getElementById('side') || document.getElementById('pane-side');
    const rl = lista ? lista.getBoundingClientRect() : { left: 0, right: window.innerWidth * 0.4 };
    const larg = box.getBoundingClientRect().width || 76;
    // reserva os últimos 110 px do topo da lista para os ícones do WhatsApp (⋮ e nova conversa)
    return { minL: rl.left + 4, maxL: Math.max(rl.left + 4, rl.right - 110 - larg), minT: 4, maxT: 120 };
  }
  function prender(box, l, t) {
    const lim = limitesDoTopo(box);
    box.style.left = `${Math.round(Math.min(lim.maxL, Math.max(lim.minL, l)))}px`;
    box.style.top = `${Math.round(Math.min(lim.maxT, Math.max(lim.minT, t)))}px`;
  }
  function ligarArraste(box) {
    let ini = null;
    box.addEventListener('pointerdown', e => {
      if (e.button !== 0) return;
      const r = box.getBoundingClientRect();
      ini = { x: e.clientX, y: e.clientY, l: r.left, t: r.top, moveu: false };
    });
    window.addEventListener('pointermove', e => {
      if (!ini) return;
      const dx = e.clientX - ini.x, dy = e.clientY - ini.y;
      // só conta como arraste se mexer de verdade (um clique com a mão tremendo não move nada)
      if (!ini.moveu && Math.abs(dx) + Math.abs(dy) < 14) return;
      ini.moveu = true;
      arrastando = true;
      prender(box, ini.l + dx, ini.t + dy);
      box.style.cursor = 'grabbing';
    });
    window.addEventListener('pointerup', () => {
      if (!ini) return;
      if (ini.moveu) {
        posSalva = { dx: parseFloat(box.style.left) - ultimaAuto.l, dy: parseFloat(box.style.top) - ultimaAuto.t };
        try { chrome.storage.local.set({ [CHAVE_POS]: posSalva }); } catch (_) { /* segue */ }
        avisar('Posição salva (duplo clique volta ao lugar padrão)');
        // o clique que termina o arraste não liga/desliga nada
        setTimeout(() => { arrastando = false; }, 50);
      }
      box.style.cursor = '';
      ini = null;
    });
    box.addEventListener('click', e => { if (arrastando) { e.preventDefault(); e.stopPropagation(); } }, true);
    box.addEventListener('dblclick', e => {
      // duplo clique no espaço entre os botões: volta para a posição automática
      if (e.target !== box) return;
      posSalva = null;
      try { chrome.storage.local.remove(CHAVE_POS); } catch (_) { /* segue */ }
      avisar('Posição automática');
    });
  }
  // acompanha o zoom e a largura da lista na hora (sem esperar o próximo segundo)
  let listaObservada = null, quadro = 0;
  const reposicionar = () => { if (quadro) return; quadro = requestAnimationFrame(() => { quadro = 0; botao(); }); };
  const obs = typeof ResizeObserver === 'function' ? new ResizeObserver(reposicionar) : null;
  function observarLista(lista) {
    if (!obs || lista === listaObservada) return;
    if (listaObservada) obs.unobserve(listaObservada);
    listaObservada = lista;
    obs.observe(lista);
  }
  function posicaoAutomatica(rs) {
    const r = tituloWhatsApp();
    // o nome "WhatsApp" tem que estar dentro da lista, no topo (não um texto da tela de carregamento)
    if (r && r.left >= rs.left - 4 && r.right <= rs.right + 4 && r.top < rs.top + 160) return { l: r.right + 12, t: r.top + r.height / 2 - 16 };
    // sem achar o nome: guia pela caixa "Pesquisar" (o nome "WhatsApp" fica logo acima dela, alinhado à esquerda)
    const busca = document.querySelector('#side [contenteditable="true"][role="textbox"], #side input[type="text"], [aria-label*="Pesquisar" i][contenteditable], input[placeholder*="Pesquisar" i]');
    const rb = busca && busca.getBoundingClientRect();
    if (rb && rb.width) {
      const caixa = busca.closest('div[class]') || busca;
      const rc = caixa.getBoundingClientRect();
      if (rb.left >= rs.left - 4 && rb.right <= rs.right + 4) return { l: Math.min(rb.left, rc.left) + 112, t: Math.max(6, Math.min(rb.top, rc.top) - 52) };
    }
    return null;
  }
  function topo() {
    let box = document.getElementById('is-topo');
    if (!box) {
      box = document.createElement('div');
      box.id = 'is-topo';
      box.title = 'Arraste para mudar de lugar (duplo clique volta ao padrão)';
      document.body.appendChild(box);
      ligarArraste(box);
    }
    if (arrastando) return box;
    // só aparece quando a lista de conversas já está na tela (na tela de carregamento fica escondido)
    const lista = document.getElementById('side') || document.getElementById('pane-side');
    const rs = lista && lista.getBoundingClientRect();
    if (!rs || rs.width < 150 || rs.height < 150) { box.classList.remove('on'); return box; }
    observarLista(lista);
    const auto = posicaoAutomatica(rs);
    if (!auto) { box.classList.remove('on'); return box; }
    ultimaAuto = auto;
    const dx = posSalva && typeof posSalva.dx === 'number' ? posSalva.dx : 0;
    const dy = posSalva && typeof posSalva.dy === 'number' ? posSalva.dy : 0;
    prender(box, ultimaAuto.l + dx, ultimaAuto.t + dy);
    box.classList.add('on');
    return box;
  }
  function botao() {
    if (!document.body) return;
    const box = topo();
    if (!document.getElementById('is-priv-btn')) {
      btn = document.createElement('button');
      btn.id = 'is-priv-btn';
      btn.type = 'button';
      btn.addEventListener('click', e => { e.preventDefault(); e.stopPropagation(); alternar(); });
      aplicar(ativo, false);
    }
    if (btn && btn.parentElement !== box) box.prepend(btn);
    // o botão do Disparo vem para cá também (sai do canto de baixo)
    const dsp = document.getElementById('is-dsp-botao');
    if (dsp && dsp.parentElement !== box) box.appendChild(dsp);
    // 🚦 fila única do WhatsApp: quem está usando agora e quantos esperam
    let pill = document.getElementById('is-fila-pill');
    if (!pill) { pill = document.createElement('span'); pill.id = 'is-fila-pill'; }
    if (pill.parentElement !== box) box.appendChild(pill);
  }
  let filaUltima = '';
  function mostrarFila(f) {
    const pill = document.getElementById('is-fila-pill');
    if (!pill) return;
    const agora = f && f.agora ? f.agora.quem : '';
    const total = f ? f.total || 0 : 0;
    if (!agora && !total) { pill.classList.remove('on'); filaUltima = ''; return; }
    const curto = q => (/1º contato/i.test(q) ? '1º contato' : /esteira/i.test(q) ? 'esteira' : /disparo/i.test(q) ? 'Disparo' : /devolvendo/i.test(q) ? 'voltando p/ esta aba' : q);
    const texto = `🚦 ${agora ? curto(agora) : 'livre'}${total ? ` · ${total} esperando` : ''}`;
    const dica = `Fila do WhatsApp (uma tarefa por vez)\nAgora: ${agora || 'ninguém'}${(f.esperando || []).length ? `\nEsperando: ${(f.esperando || []).map(x => `${x.quem}${x.n > 1 ? ` (${x.n})` : ''}`).join(', ')}` : ''}`;
    if (texto + dica === filaUltima) return;
    filaUltima = texto + dica;
    pill.textContent = texto;
    pill.title = dica;
    pill.classList.toggle('livre', !agora);
    pill.classList.add('on');
  }
  setInterval(() => {
    try { chrome.runtime.sendMessage({ action: 'fila_status' }, r => { if (!chrome.runtime.lastError) mostrarFila(r && r.fila); }); } catch (_) { /* extensão recarregada */ }
  }, 2500);

  // atalho Alt+P
  document.addEventListener('keydown', e => {
    if (e.altKey && !e.ctrlKey && !e.metaKey && (e.code === 'KeyP' || String(e.key).toLowerCase() === 'p')) {
      e.preventDefault();
      e.stopPropagation();
      alternar();
    }
  }, true);

  // outra aba do WhatsApp mudou: acompanha
  try {
    chrome.storage.onChanged.addListener((mud, area) => {
      if (area === 'local' && mud[CHAVE]) aplicar(!!mud[CHAVE].newValue, false);
    });
    chrome.storage.local.get(CHAVE, r => aplicar(!!(r && r[CHAVE]), false));
  } catch (_) { /* segue */ }

  botao();
  setInterval(botao, 400); // o WhatsApp redesenha a página: garante os botões no lugar
  // zoom da página (Ctrl + / Ctrl -) muda o tamanho da janela: reposiciona logo e de novo quando o WhatsApp terminar de redesenhar
  window.addEventListener('resize', () => { botao(); setTimeout(botao, 120); setTimeout(botao, 400); });
})();
