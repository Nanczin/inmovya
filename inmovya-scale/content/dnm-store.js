// dnm-store.js — roda no "MAIN world" do WhatsApp Web (mesmo lugar do código do próprio WhatsApp).
// Lê, SEM abrir conversa nenhuma, as etiquetas do WhatsApp Business e os contatos de cada etiqueta
// (nome + telefone), direto da memória do WhatsApp Web. Usado pelo modo "Dinheiro na Mesa".
// Só leitura: não manda mensagem, não muda etiqueta, não mexe em nada.
// Conversa com o content script (dinheiro-na-mesa.js) por window.postMessage.
(() => {
  if (window.__isDnmStore) return;
  window.__isDnmStore = true;

  const exigir = nome => {
    try {
      return typeof window.require === 'function' ? window.require(nome) : null;
    } catch (_) {
      return null;
    }
  };
  const colecoes = () => exigir('WAWebCollections') || {};
  const lista = col => {
    if (!col) return [];
    try {
      if (typeof col.getModelsArray === 'function') return col.getModelsArray();
      if (Array.isArray(col.models)) return col.models;
      if (Array.isArray(col._models)) return col._models;
    } catch (_) { /* coleção ainda carregando */ }
    return [];
  };
  const pegar = (obj, campo) => {
    if (!obj) return undefined;
    const v = obj[campo];
    if (v !== undefined) return v;
    return obj[`__x_${campo}`];
  };

  const ehPessoa = c => {
    const id = pegar(c, 'id');
    const server = id && (id.server || pegar(id, 'server'));
    return server !== 'g.us' && server !== 'broadcast' && server !== 'newsletter';
  };

  function etiquetas() {
    const labels = lista(colecoes().Label);
    if (!labels.length) return null;
    const chats = lista(colecoes().Chat);
    return labels.map(l => {
      const id = String(pegar(l, 'id'));
      const total = chats.filter(c => (pegar(c, 'labels') || []).map(String).includes(id) && ehPessoa(c)).length;
      return { id, nome: String(pegar(l, 'name') || '').trim(), cor: pegar(l, 'hexColor') || null, total };
    }).filter(l => l.nome);
  }

  function telefoneDoChat(chat) {
    const id = pegar(chat, 'id');
    const server = id && (id.server || pegar(id, 'server'));
    const user = id && (id.user || pegar(id, 'user'));
    if (server === 'c.us' && user) return String(user);
    const contato = pegar(chat, 'contact');
    const candidatos = [
      contato && pegar(contato, 'phoneNumber'),
      pegar(chat, 'phoneNumber'),
    ];
    try {
      const api = exigir('WAWebApiContact');
      if (api && typeof api.getPhoneNumber === 'function') candidatos.push(api.getPhoneNumber(id));
    } catch (_) { /* sem esse módulo nesta versão */ }
    for (const c of candidatos) {
      const u = c && (c.user || pegar(c, 'user') || (typeof c === 'string' ? c.split('@')[0] : null));
      if (u && /^\d{8,15}$/.test(String(u))) return String(u);
    }
    return '';
  }

  function nomeDoChat(chat) {
    const contato = pegar(chat, 'contact');
    return String(
      pegar(chat, 'formattedTitle') ||
      (contato && (pegar(contato, 'name') || pegar(contato, 'verifiedName') || pegar(contato, 'pushname'))) ||
      pegar(chat, 'name') ||
      ''
    ).trim();
  }

  function contatosDaEtiqueta(labelId) {
    const chats = lista(colecoes().Chat);
    if (!chats.length) return null;
    return chats
      .filter(c => (pegar(c, 'labels') || []).map(String).includes(String(labelId)))
      .filter(ehPessoa)
      .map(c => {
        const id = pegar(c, 'id');
        return {
          chatId: id ? String(id._serialized || pegar(id, '_serialized') || id) : '',
          nome: nomeDoChat(c),
          telefone: telefoneDoChat(c),
          ultimaMsg: Number(pegar(c, 't') || 0) * 1000 || null,
        };
      });
  }

  async function abrirConversa(chatId) {
    const chat = lista(colecoes().Chat).find(c => {
      const id = pegar(c, 'id');
      return id && String(id._serialized || pegar(id, '_serialized') || id) === chatId;
    });
    if (!chat) return false;
    const cmdMod = exigir('WAWebCmd');
    const cmd = cmdMod && (cmdMod.Cmd || cmdMod.default || cmdMod);
    if (!cmd) return false;
    for (const tentar of [
      () => cmd.openChatBottom && cmd.openChatBottom({ chat }),
      () => cmd.openChatBottom && cmd.openChatBottom(chat),
      () => cmd.openChatAt && cmd.openChatAt({ chat }),
      () => cmd.openChatAt && cmd.openChatAt(chat),
    ]) {
      try {
        const r = tentar();
        if (r === undefined) continue;
        // com a aba escondida o WhatsApp pode não "terminar" a animação de abrir: não espera para sempre
        await Promise.race([Promise.resolve(r), new Promise(ok => setTimeout(ok, 1500))]);
        return true;
      } catch (_) { /* tenta o próximo jeito */ }
    }
    return false;
  }

  // Mensagens já carregadas da conversa (para achar o empreendimento de interesse). Só leitura.
  function mensagens(chatId) {
    const chat = lista(colecoes().Chat).find(c => {
      const id = pegar(c, 'id');
      return id && String(id._serialized || pegar(id, '_serialized') || id) === chatId;
    });
    if (!chat) return null;
    const msgs = lista(pegar(chat, 'msgs')).slice(-120);
    return msgs.map(m => {
      const id = pegar(m, 'id');
      const ctwa = pegar(m, 'ctwaContext') || pegar(m, 'externalAdReply') || null;
      return {
        texto: String(pegar(m, 'body') || pegar(m, 'caption') || '').slice(0, 1500),
        deMim: !!(id && (id.fromMe ?? pegar(id, 'fromMe'))),
        hora: (() => { const t = Number(pegar(m, 't')) || 0; return t ? new Date(t * 1000).toISOString() : null; })(),
        anuncio: ctwa ? {
          titulo: String(ctwa.title || pegar(ctwa, 'title') || ''),
          descricao: String(ctwa.description || pegar(ctwa, 'description') || ctwa.body || ''),
        } : null,
      };
    }).filter(m => (m.texto && !/^data:|^\/9j\//.test(m.texto)) || m.anuncio);
  }

  // ---------- Etiqueta do projeto (usada pelo 1º contato e pela captura do Midrah) ----------
  const normal = t => String(t || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').trim().toLowerCase();
  const espera = ms => new Promise(r => setTimeout(r, ms));
  function moduloCriarEtiqueta() {
    for (const n of ['WAWebBizLabelEditingAction', 'WAWebLabelEditingAction', 'WAWebBizLabelActions']) {
      const m = exigir(n);
      if (m && typeof m.labelAddAction === 'function') return m;
    }
    try {
      const mapa = (exigir('__debug') || {}).modulesMap || {};
      for (const nome of Object.keys(mapa).filter(n => /label/i.test(n) && /action|edit/i.test(n))) {
        const m = exigir(nome);
        if (m && typeof m.labelAddAction === 'function') return m;
      }
    } catch (_) { /* sem mapa de módulos nesta versão */ }
    return null;
  }
  const etiquetaPeloNome = nome => lista(colecoes().Label).find(l => normal(pegar(l, 'name')) === normal(nome));

  async function garantirEtiqueta(nome, limite = 20) {
    nome = String(nome || '').trim().slice(0, 25);
    if (!nome) return { ok: false, erro: 'sem nome' };
    const labels = lista(colecoes().Label);
    if (!labels.length) return { ok: false, erro: 'as etiquetas do WhatsApp ainda não carregaram' };
    if (etiquetaPeloNome(nome)) return { ok: true, existe: true };
    if (labels.length >= limite) return { ok: false, cheio: true, total: labels.length };
    const mod = moduloCriarEtiqueta();
    if (!mod) return { ok: false, erro: 'não achei como criar etiqueta nesta versão do WhatsApp Web' };
    await mod.labelAddAction(nome, labels.length % 20);
    for (let i = 0; i < 30; i++) {
      if (etiquetaPeloNome(nome)) return { ok: true, criada: true };
      await espera(300);
    }
    return { ok: false, erro: 'pedi para criar, mas a etiqueta não apareceu' };
  }

  // ---------- Etiquetas de projeto: achar a conversa pelo número e SÓ ADICIONAR uma etiqueta ----------
  const idTexto = c => {
    const id = pegar(c, 'id');
    return id ? String(id._serialized || pegar(id, '_serialized') || id) : '';
  };
  const ultimos8 = t => String(t || '').replace(/\D/g, '').slice(-8);
  function nomesDasEtiquetas(chat) {
    const ids = (pegar(chat, 'labels') || []).map(String);
    if (!ids.length) return [];
    return lista(colecoes().Label).filter(l => ids.includes(String(pegar(l, 'id')))).map(l => String(pegar(l, 'name') || '').trim());
  }
  // só conversas que JÁ existem na sua lista (nunca cria conversa)
  function acharConversa(telefone) {
    const alvo = ultimos8(telefone);
    if (alvo.length < 8) return null;
    const chats = lista(colecoes().Chat);
    if (!chats.length) throw new Error('as conversas do WhatsApp ainda não carregaram');
    const chat = chats.filter(ehPessoa).find(c => ultimos8(telefoneDoChat(c)) === alvo);
    if (!chat) return null;
    return { chatId: idTexto(chat), etiquetas: nomesDasEtiquetas(chat) };
  }
  // O Plano: conversas para o time de agentes ler (por telefone e/ou por etiqueta), com as últimas mensagens
  function conversasParaPlano(args) {
    const limite = Math.min(60, Math.max(1, Number(args?.limite) || 20));
    const maxConversas = Math.min(150, Math.max(1, Number(args?.maxConversas) || 60));
    const chats = lista(colecoes().Chat).filter(ehPessoa);
    if (!chats.length) throw new Error('as conversas do WhatsApp ainda não carregaram');
    const alvosTel = new Set((args?.telefones || []).map(ultimos8).filter(k => k.length === 8));
    const alvosEtq = (args?.etiquetas || []).map(normal);
    const escolhidos = chats.filter(c => {
      if (alvosTel.size && alvosTel.has(ultimos8(telefoneDoChat(c)))) return true;
      if (alvosEtq.length) return nomesDasEtiquetas(c).some(n => alvosEtq.includes(normal(n)));
      return false;
    }).sort((a, b) => (Number(pegar(b, 't')) || 0) - (Number(pegar(a, 't')) || 0)).slice(0, maxConversas);
    return escolhidos.map(chat => {
      const msgs = lista(pegar(chat, 'msgs')).filter(m => !TIPOS_SISTEMA.has(String(pegar(m, 'type') || ''))).slice(-limite).map(m => {
        const id = pegar(m, 'id');
        const t = Number(pegar(m, 't')) || 0;
        const tipo = String(pegar(m, 'type') || 'chat');
        let texto = String(pegar(m, 'body') || pegar(m, 'caption') || '');
        if (/^data:|^\/9j\//.test(texto)) texto = '';
        if (!texto && tipo !== 'chat') texto = `[${tipo === 'ptt' || tipo === 'audio' ? 'áudio' : tipo === 'image' ? 'imagem' : tipo === 'video' ? 'vídeo' : tipo === 'document' ? 'documento' : tipo}]`;
        return { quem: id && (id.fromMe ?? pegar(id, 'fromMe')) ? 'corretor' : 'lead', texto: texto.slice(0, 600), hora: t ? new Date(t * 1000).toISOString() : null };
      }).filter(m => m.texto);
      return {
        telefone: telefoneDoChat(chat) || '',
        nome: nomeDoChat(chat),
        etiquetas: nomesDasEtiquetas(chat),
        ultima: Number(pegar(chat, 't')) ? new Date(Number(pegar(chat, 't')) * 1000).toISOString() : null,
        naoLidas: Number(pegar(chat, 'unreadCount')) || 0,
        mensagens: msgs,
      };
    });
  }
  // telefone da conversa aberta agora (para o Disparo conferir que abriu a pessoa certa)
  function conversaAtiva() {
    const col = colecoes().Chat;
    let chat = null;
    try { chat = col && typeof col.getActive === 'function' ? col.getActive() : null; } catch (_) { chat = null; }
    if (!chat) chat = lista(col).find(c => pegar(c, 'active'));
    if (!chat) return null;
    return { chatId: idTexto(chat), telefone: telefoneDoChat(chat) || '' };
  }
  // Varredura de respostas: quem destes telefones mandou mensagem depois de "desde" (ms)?
  // Usa as mensagens que o WhatsApp já tem carregadas (a última de cada conversa sempre está).
  const TIPOS_SISTEMA = new Set(['e2e_notification', 'notification', 'notification_template', 'gp2', 'call_log', 'protocol', 'revoked', 'ciphertext_failed', 'broadcast_notification']);
  // meu=true: mensagens que VOCÊ mandou (para saber quem já foi chamado hoje)
  function respondeuDesde(itens, meu = false) {
    const chats = lista(colecoes().Chat).filter(ehPessoa);
    if (!chats.length) throw new Error('as conversas do WhatsApp ainda não carregaram');
    const porTel = new Map();
    for (const c of chats) {
      const k = ultimos8(telefoneDoChat(c));
      if (k.length === 8 && !porTel.has(k)) porTel.set(k, c);
    }
    const res = [];
    for (const it of itens || []) {
      const chat = porTel.get(ultimos8(it.telefone));
      if (!chat) continue;
      const desde = Number(it.desde) || 0;
      let quando = 0;
      for (const m of lista(pegar(chat, 'msgs'))) {
        const id = pegar(m, 'id');
        const eMeu = !!(id && (id.fromMe || pegar(id, 'fromMe')));
        if (eMeu !== meu || TIPOS_SISTEMA.has(String(pegar(m, 'type') || ''))) continue;
        const t = Number(pegar(m, 't') || 0) * 1000;
        if (t > desde && t > quando) quando = t;
      }
      // sem mensagens carregadas: conversa com novidade não lida depois do envio
      if (!meu && !quando && Number(pegar(chat, 'unreadCount') || 0) > 0) {
        const t = Number(pegar(chat, 't') || 0) * 1000;
        if (t > desde) quando = t;
      }
      if (quando) res.push({ telefone: it.telefone, quando });
    }
    return res;
  }
  // Trava de engajamento: tracinhos (ack) da SUA última mensagem para cada telefone, enviada depois de "desde".
  // ack: -1 erro · 0 relógio · 1 enviado (1 tracinho) · 2 entregue · 3 lido
  function acks(itens) {
    const chats = lista(colecoes().Chat).filter(ehPessoa);
    if (!chats.length) throw new Error('as conversas do WhatsApp ainda não carregaram');
    const porTel = new Map();
    for (const c of chats) {
      const k = ultimos8(telefoneDoChat(c));
      if (k.length === 8 && !porTel.has(k)) porTel.set(k, c);
    }
    const res = [];
    for (const it of itens || []) {
      const chat = porTel.get(ultimos8(it.telefone));
      if (!chat) continue;
      const desde = Number(it.desde) || 0;
      let ultima = null;
      let tUlt = 0;
      for (const m of lista(pegar(chat, 'msgs'))) {
        const id = pegar(m, 'id');
        if (!(id && (id.fromMe || pegar(id, 'fromMe'))) || TIPOS_SISTEMA.has(String(pegar(m, 'type') || ''))) continue;
        const t = Number(pegar(m, 't') || 0) * 1000;
        if (t >= desde && t >= tUlt) { tUlt = t; ultima = m; }
      }
      if (ultima) res.push({ telefone: it.telefone, ack: Number(pegar(ultima, 'ack')), t: tUlt });
    }
    return res;
  }
  // Cartão do lead: etiquetas desta conversa e todas as etiquetas do WhatsApp
  function etiquetasConversa(chatId) {
    const chat = lista(colecoes().Chat).find(c => idTexto(c) === chatId);
    const todas = lista(colecoes().Label).map(l => ({ id: String(pegar(l, 'id')), nome: String(pegar(l, 'name') || '').trim(), cor: pegar(l, 'hexColor') || null })).filter(l => l.nome);
    const ativas = chat ? (pegar(chat, 'labels') || []).map(String) : [];
    return { todas, ativas, nomeConversa: chat ? nomeDoChat(chat) : '' };
  }
  async function mudarEtiquetas(chatId, adicionar, remover) {
    const chat = lista(colecoes().Chat).find(c => idTexto(c) === chatId);
    if (!chat) return { ok: false, erro: 'conversa não encontrada' };
    const L = colecoes().Label;
    if (!L || typeof L.addOrRemoveLabels !== 'function') return { ok: false, erro: 'este WhatsApp não deixa mudar etiquetas por aqui' };
    const tem = (pegar(chat, 'labels') || []).map(String);
    const ops = [];
    for (const n of adicionar || []) { const e = etiquetaPeloNome(n); if (e && !tem.includes(String(pegar(e, 'id')))) ops.push({ id: String(pegar(e, 'id')), type: 'add' }); }
    for (const n of remover || []) { const e = etiquetaPeloNome(n); if (e && tem.includes(String(pegar(e, 'id')))) ops.push({ id: String(pegar(e, 'id')), type: 'remove' }); }
    if (!ops.length) return { ok: true, ativas: tem };
    // tira primeiro e põe depois, uma operação por vez (algumas versões do WhatsApp aplicam só parte de um lote)
    const ordem = [...ops.filter(o => o.type === 'remove'), ...ops.filter(o => o.type === 'add')];
    const confere = () => {
      const agora = (pegar(chat, 'labels') || []).map(String);
      return ordem.every(o => (o.type === 'add') === agora.includes(o.id));
    };
    for (let tentativa = 0; tentativa < 2 && !confere(); tentativa++) {
      for (const o of ordem) {
        const agora = (pegar(chat, 'labels') || []).map(String);
        if ((o.type === 'add') === agora.includes(o.id)) continue;
        try { await L.addOrRemoveLabels([o], [chat]); } catch (err) { return { ok: false, erro: String(err && err.message || err) }; }
        await espera(250);
      }
      for (let i = 0; i < 12 && !confere(); i++) await espera(250);
    }
    const ativas = (pegar(chat, 'labels') || []).map(String);
    return confere() ? { ok: true, ativas } : { ok: false, erro: 'o WhatsApp não aplicou a troca de etiqueta', ativas };
  }
  async function adicionarEtiqueta(chatId, nome) {
    const chat = lista(colecoes().Chat).find(c => idTexto(c) === chatId);
    if (!chat) return { ok: false, erro: 'conversa não encontrada' };
    const etq = etiquetaPeloNome(nome);
    if (!etq) return { ok: false, erro: `etiqueta "${nome}" não existe` };
    const idEtq = String(pegar(etq, 'id'));
    if ((pegar(chat, 'labels') || []).map(String).includes(idEtq)) return { ok: true, jaEstava: true };
    const L = colecoes().Label;
    if (!L || typeof L.addOrRemoveLabels !== 'function') return { ok: false, semApi: true };
    try {
      await L.addOrRemoveLabels([{ id: idEtq, type: 'add' }], [chat]);
    } catch (err) {
      return { ok: false, semApi: true, erro: String(err && err.message || err) };
    }
    for (let i = 0; i < 20; i++) {
      if ((pegar(chat, 'labels') || []).map(String).includes(idEtq)) return { ok: true };
      await espera(250);
    }
    return { ok: false, semApi: true, erro: 'a etiqueta não apareceu na conversa' };
  }

  window.addEventListener('message', async ev => {
    if (ev.source !== window || !ev.data || ev.data.__isDnm !== 'pedido') return;
    const { id, op, args = {} } = ev.data;
    let resposta;
    try {
      if (op === 'etiquetas') resposta = { ok: true, dados: etiquetas() };
      else if (op === 'contatos') resposta = { ok: true, dados: contatosDaEtiqueta(args.labelId) };
      else if (op === 'abrir') resposta = { ok: true, dados: await abrirConversa(args.chatId) };
      else if (op === 'mensagens') resposta = { ok: true, dados: mensagens(args.chatId) };
      else if (op === 'enviouDesde') resposta = { ok: true, dados: respondeuDesde(args.itens, true) };
      else if (op === 'respondeuDesde') resposta = { ok: true, dados: respondeuDesde(args.itens) };
      else if (op === 'acks') resposta = { ok: true, dados: acks(args.itens) };
      else if (op === 'ativa') resposta = { ok: true, dados: conversaAtiva() };
      else if (op === 'conversasParaPlano') resposta = { ok: true, dados: conversasParaPlano(args) };
      else if (op === 'acharConversa') resposta = { ok: true, dados: acharConversa(args.telefone) };
      else if (op === 'etiquetasConversa') resposta = { ok: true, dados: etiquetasConversa(args.chatId) };
      else if (op === 'mudarEtiquetas') resposta = { ok: true, dados: await mudarEtiquetas(args.chatId, args.adicionar, args.remover) };
      else if (op === 'adicionarEtiqueta') resposta = { ok: true, dados: await adicionarEtiqueta(args.chatId, args.nome) };
      else if (op === 'garantirEtiqueta') resposta = { ok: true, dados: await garantirEtiqueta(args.nome, args.limite) };
      else resposta = { ok: false, erro: 'operação desconhecida' };
    } catch (err) {
      resposta = { ok: false, erro: String(err && err.message || err) };
    }
    window.postMessage({ __isDnm: 'resposta', id, ...resposta }, '*');
  });
})();
