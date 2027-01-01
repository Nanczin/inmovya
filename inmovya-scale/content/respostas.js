// respostas.js — content script do WhatsApp Web: repassa para a extensão o telefone de quem
// acabou de mandar mensagem (detectado pelo respostas-store.js), para o lead sair da esteira na hora.
(() => {
  if (window.__isRespostasRelay) return;
  window.__isRespostasRelay = true;
  window.addEventListener('message', event => {
    if (event.source !== window) return;
    const d = event.data;
    if (d && d.__inmovyaMudancas === true && Array.isArray(d.itens)) {
      // etiquetas/contato mudados (também pelo celular): a extensão guarda e entrega ao Inmovya
      try { chrome.runtime.sendMessage({ action: 'wa_mudancas', itens: d.itens, todas: d.todas || [] }, () => void chrome.runtime.lastError); } catch (_) { /* recarregada */ }
      return;
    }
    if (!d || d.__inmovyaResposta !== true || !d.telefone) return;
    try {
      chrome.runtime.sendMessage({ action: 'lead_respondeu', telefone: String(d.telefone), t: Number(d.t) || Date.now() }, () => void chrome.runtime.lastError);
    } catch (_) { /* extensão recarregada: ignora */ }
  });

  // Varredura pedida pelo Inmovya: quem da esteira respondeu (inclusive enquanto o WhatsApp Web estava fechado)
  let seq = 0;
  const perguntar = (op, args, timeout = 20000) => new Promise(resolve => {
    const id = `resp${Date.now()}_${++seq}`;
    const fim = setTimeout(() => { window.removeEventListener('message', ouvir); resolve({ ok: false, erro: 'o WhatsApp não respondeu' }); }, timeout);
    function ouvir(ev) {
      if (ev.source !== window || !ev.data || ev.data.__isDnm !== 'resposta' || ev.data.id !== id) return;
      clearTimeout(fim);
      window.removeEventListener('message', ouvir);
      resolve(ev.data);
    }
    window.addEventListener('message', ouvir);
    window.postMessage({ __isDnm: 'pedido', id, op, args }, '*');
  });
  // O Plano: o Inmovya pede as conversas (por telefone ou por etiqueta 20/50/70) para o time de agentes ler
  chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
    if (msg?.action !== 'ler_conversas_aba') return;
    const args = msg.args || {};
    // modo "lista": todas as conversas com as etiquetas, sem mensagens (rápido); senão, as conversas com mensagens
    const op = ({ lista: 'listaParaPlano', fotos: 'fotosDosChats', etiquetar: 'etiquetarPorTelefone', nota_etapa: 'notaEtapa', nomes_etiquetas: 'nomesDeTodasEtiquetas', minha_foto: 'minhaFoto' })[args.modo] || 'conversasParaPlano';
    perguntar(op, args, args.carregar || args.modo === 'fotos' ? 55000 : 25000).then(r => {
      if (!r.ok) return sendResponse({ ok: false, error: r.erro || 'erro' });
      const d = r.dados;
      if (args.modo === 'etiquetar' || args.modo === 'nota_etapa' || args.modo === 'nomes_etiquetas' || args.modo === 'minha_foto') return sendResponse({ ok: true, conversas: [d] });
      sendResponse(Array.isArray(d) ? { ok: true, conversas: d } : { ok: true, conversas: d?.conversas || [], diag: d?.diag || null });
    });
    return true;
  });
  chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
    if (msg?.action !== 'varrer_respostas_aba') return;
    perguntar(msg.tipo === 'enviado' ? 'enviouDesde' : 'respondeuDesde', { itens: msg.itens || [] }).then(r => sendResponse(r.ok ? { ok: true, respondidos: r.dados || [] } : { ok: false, error: r.erro || 'erro' }));
    return true;
  });
})();
