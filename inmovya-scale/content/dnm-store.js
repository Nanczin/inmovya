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
  // ---------- O Plano: conversas para o time de agentes ler (só leitura: não abre conversa, não marca como lida) ----------
  const isoDe = t => (Number(t) ? new Date(Number(t) * 1000).toISOString() : null);
  const ehDeMim = id => !!(id && (typeof id === 'string' ? id.startsWith('true_') : (id.fromMe ?? pegar(id, 'fromMe'))));
  const chaveMsg = id => (id ? String(typeof id === 'string' ? id : (id._serialized || pegar(id, '_serialized') || id.id || '')) : '');
  function textoDaMsg(tipo, corpo, legenda) {
    let texto = String(corpo || legenda || '');
    if (/^data:|^\/9j\//.test(texto)) texto = String(legenda || '');
    if (!texto && tipo !== 'chat') texto = `[${tipo === 'ptt' || tipo === 'audio' ? 'áudio' : tipo === 'image' ? 'imagem' : tipo === 'video' ? 'vídeo' : tipo === 'document' ? 'documento' : tipo === 'sticker' ? 'figurinha' : tipo}]`;
    return texto.slice(0, 600);
  }
  // ligação pelo WhatsApp (registro "call_log"): vira uma linha que a IA entende
  function textoDaLigacao(m, meu) {
    const dur = Number(pegar(m, 'callDuration') || m.callDuration || 0);
    const res = String(pegar(m, 'callOutcome') || m.callOutcome || '').toLowerCase();
    const video = !!(pegar(m, 'isVideoCall') || m.isVideoCall);
    const quem = meu ? 'você ligou para o lead' : 'o lead ligou';
    const tempo = dur > 0 ? `, conversaram ${dur >= 60 ? `${Math.floor(dur / 60)} min ${dur % 60 ? `${dur % 60} s` : ''}`.trim() : `${dur} s`}` : /miss|perd|reject|recus|cancel|busy|ocup/.test(res) || !dur ? ' — não atendida' : '';
    return `[📞 ligação pelo WhatsApp${video ? ' (vídeo)' : ''}: ${quem}${tempo}]`;
  }
  const mensagemDoModelo = m => {
    const id = pegar(m, 'id');
    const tipo = String(pegar(m, 'type') || 'chat');
    const meu = ehDeMim(id);
    const texto = tipo === 'call_log' ? textoDaLigacao(m, meu) : textoDaMsg(tipo, pegar(m, 'body'), pegar(m, 'caption'));
    return { k: chaveMsg(id), t: Number(pegar(m, 't')) || 0, quem: meu ? 'corretor' : 'lead', tipo, texto };
  };
  const real = m => m.texto && (m.tipo === 'call_log' || !TIPOS_SISTEMA.has(m.tipo));

  // Mensagens gravadas no banco do próprio WhatsApp Web (IndexedDB "model-storage"). É onde ficam as
  // mensagens que a esteira mandou pela aba escondida: a aba principal não as tem na memória.
  let bancoWA = null; // Promise<IDBDatabase|null>
  const diag = { banco: null, carregar: null };
  function abrirBancoWA() {
    if (bancoWA) return bancoWA;
    bancoWA = new Promise(ok => {
      try {
        const r = indexedDB.open('model-storage');
        r.onupgradeneeded = () => { try { r.transaction.abort(); } catch (_) { /* não cria nada */ } ok(null); };
        r.onsuccess = () => ok(r.result);
        r.onerror = () => ok(null);
        r.onblocked = () => ok(null);
      } catch (_) { ok(null); }
    });
    return bancoWA;
  }
  const pedirIdb = req => new Promise(ok => { req.onsuccess = () => ok(req.result || []); req.onerror = () => ok([]); });
  async function mensagensDoBanco(chatIds) {
    const ids = (Array.isArray(chatIds) ? chatIds : [chatIds]).filter(Boolean);
    const db = await abrirBancoWA();
    if (!db || !db.objectStoreNames.contains('message')) { diag.banco = db ? 'sem a tabela message' : 'banco não abriu'; return null; }
    try {
      const loja = db.transaction('message', 'readonly').objectStore('message');
      if (!diag.banco) diag.banco = { chave: loja.keyPath, indices: Array.from(loja.indexNames || []) };
      let regs = [];
      // a conversa pode estar gravada pelo @lid e também pelo número (@c.us): a esteira, que envia
      // pela aba escondida com o número, grava as mensagens dela no formato do número
      if (loja.keyPath === 'id') {
        for (const cid of ids) for (const lado of ['true', 'false']) {
          const ini = `${lado}_${cid}_`;
          regs = regs.concat(await pedirIdb(loja.getAll(IDBKeyRange.bound(ini, ini + '\uffff'))));
        }
      }
      return regs.map(r => {
        const tipo = String(r.type || 'chat');
        return { k: chaveMsg(r.id), t: Number(r.t) || 0, quem: ehDeMim(r.id) ? 'corretor' : 'lead', tipo, texto: tipo === 'call_log' ? textoDaLigacao(r, ehDeMim(r.id)) : textoDaMsg(tipo, r.body, r.caption) };
      });
    } catch (e) {
      diag.banco = 'erro: ' + String(e && e.message || e);
      return null;
    }
  }
  const moduloCarregar = () => exigir('WAWebChatLoadMessages');
  async function carregarAntigas(chat) {
    const mod = moduloCarregar();
    if (!diag.carregar) diag.carregar = mod ? Object.keys(mod).filter(k => typeof mod[k] === 'function').slice(0, 20) : 'sem módulo';
    if (!mod || typeof mod.loadEarlierMsgs !== 'function') return false;
    try {
      const r = await Promise.race([mod.loadEarlierMsgs({ chat }), espera(6000).then(() => null)]);
      return !!(r && r.length);
    } catch (_) {
      try { const r = await Promise.race([mod.loadEarlierMsgs(chat), espera(6000).then(() => null)]); return !!(r && r.length); } catch (__) { return false; }
    }
  }

  async function lerUmaConversa(chat, limite, carregar) {
    const chatId = idTexto(chat);
    const tChat = Number(pegar(chat, 't')) || 0;
    const juntar = (mapa, arr) => { for (const m of arr || []) if (m && m.k && !mapa.has(m.k)) mapa.set(m.k, m); };
    const mapa = new Map();
    const telConv = String(telefoneDoChat(chat) || '').replace(/\D/g, '');
    const idsDaConversa = new Set([chatId, ...(telConv ? [`${telConv}@c.us`, `${telConv}@s.whatsapp.net`] : [])]);
    juntar(mapa, lista(pegar(chat, 'msgs')).map(mensagemDoModelo));
    // mensagens que estão na memória geral do WhatsApp (ex.: a prévia da última) mas fora da janela da conversa
    try {
      const todas = lista(colecoes().Msg);
      juntar(mapa, todas.filter(m => { const id = pegar(m, 'id'); const rem = id && (id.remote || pegar(id, 'remote')); return rem && idsDaConversa.has(String(rem._serialized || pegar(rem, '_serialized') || rem)); }).map(mensagemDoModelo));
    } catch (_) { /* sem coleção geral nesta versão */ }
    const reais = () => [...mapa.values()].filter(real);
    const maisNova = () => reais().reduce((a, m) => Math.max(a, m.t), 0);
    let usouBanco = false;
    if (carregar) {
      // falta a última (mandada pela esteira em outra aba) ou poucas mensagens: lê do banco do WhatsApp
      if (tChat - maisNova() > 60 || reais().length < limite) {
        const tel = String(telefoneDoChat(chat) || '').replace(/\D/g, '');
        const doBanco = await mensagensDoBanco([chatId, ...(tel ? [`${tel}@c.us`, `${tel}@s.whatsapp.net`] : [])]);
        if (doBanco && doBanco.length) { juntar(mapa, doBanco); usouBanco = true; }
      }
      // ainda poucas: pede ao WhatsApp as mais antigas (sem abrir a conversa)
      for (let i = 0; i < 3 && reais().length < limite; i++) {
        if (!(await carregarAntigas(chat))) break;
        juntar(mapa, lista(pegar(chat, 'msgs')).map(mensagemDoModelo));
      }
    }
    const ordenadas = reais().sort((a, b) => a.t - b.t);
    const ultimas = ordenadas.slice(-limite);
    const nova = maisNova();
    let incompleta = false;
    let motivo = '';
    if (!ultimas.length) { incompleta = true; motivo = 'nenhuma mensagem carregada desta conversa'; }
    else if (tChat - nova > 60) { incompleta = true; motivo = `a última mensagem (${new Date(tChat * 1000).toLocaleString('pt-BR')}) não está carregada neste WhatsApp Web`; }
    return {
      chatId,
      telefone: telefoneDoChat(chat) || '',
      nome: nomeDoChat(chat),
      etiquetas: nomesDasEtiquetas(chat),
      ultima: isoDe(tChat),
      naoLidas: Number(pegar(chat, 'unreadCount')) || 0,
      mensagens: ultimas.map(m => ({ quem: m.quem, texto: m.texto, hora: isoDe(m.t) })),
      conversaIncompleta: incompleta,
      motivoIncompleta: motivo || undefined,
      usouBanco,
    };
  }

  // ---------- Fotos de perfil dos leads (só leitura: não abre conversa) ----------
  // Miniatura de ~96px em JPEG (data URL), para o Inmovya mostrar no lugar das iniciais.
  async function miniatura(blob) {
    try {
      const bmp = await createImageBitmap(blob);
      const lado = 96;
      const esc = Math.max(lado / bmp.width, lado / bmp.height);
      const w = Math.round(bmp.width * esc), h = Math.round(bmp.height * esc);
      const cv = document.createElement('canvas');
      cv.width = lado; cv.height = lado;
      cv.getContext('2d').drawImage(bmp, (lado - w) / 2, (lado - h) / 2, w, h);
      return cv.toDataURL('image/jpeg', 0.8);
    } catch (_) { return null; }
  }
  async function fotosDosChats(args) {
    const chats = lista(colecoes().Chat).filter(ehPessoa);
    if (!chats.length) throw new Error('as conversas do WhatsApp ainda não carregaram');
    const porTel = new Map();
    for (const c of chats) { const k = ultimos8(telefoneDoChat(c)); if (k.length === 8 && !porTel.has(k)) porTel.set(k, c); }
    const col = colecoes().ProfilePicThumb;
    const res = [];
    for (const tel of (args?.telefones || []).slice(0, 40)) {
      const chat = porTel.get(ultimos8(tel));
      if (!chat) { res.push({ telefone: tel, achou: false }); continue; }
      const id = pegar(chat, 'id');
      let foto = null;
      try {
        let m = col && typeof col.get === 'function' ? col.get(id) : null;
        if ((!m || !(pegar(m, 'img') || pegar(m, 'eurl'))) && col && typeof col.find === 'function') m = await Promise.race([col.find(id), espera(5000).then(() => null)]);
        const url = m && (pegar(m, 'img') || pegar(m, 'eurl'));
        if (url) {
          const r = await fetch(url);
          if (r.ok) foto = await miniatura(await r.blob());
        }
      } catch (_) { /* sem foto ou privada */ }
      res.push({ telefone: tel, achou: true, foto });
      await espera(250); // devagar, para não pesar no WhatsApp
    }
    return res;
  }

  // Sua própria foto de perfil do WhatsApp (para a Apresentação de imóvel do Inmovya), em 320px
  async function minhaFoto(args) {
    const meuTelefone = String(args?.telefone || '').replace(/\D/g, '');
    const fotoGrande = async (blob) => {
      try {
        const bmp = await createImageBitmap(blob);
        const lado = 320;
        const esc = Math.max(lado / bmp.width, lado / bmp.height);
        const w = Math.round(bmp.width * esc), h = Math.round(bmp.height * esc);
        const cv = document.createElement('canvas');
        cv.width = lado; cv.height = lado;
        cv.getContext('2d').drawImage(bmp, (lado - w) / 2, (lado - h) / 2, w, h);
        return cv.toDataURL('image/jpeg', 0.88);
      } catch (_) { return null; }
    };
    let eu = null;
    try {
      const M = exigir('WAWebUserPrefsMeUser');
      eu = (M && (M.getMaybeMePnUser?.() || M.getMaybeMeUser?.() || M.getMeUser?.())) || null;
    } catch (_) { eu = null; }
    if (!eu) try { const C = exigir('WAWebConnModel'); eu = C?.Conn?.wid || C?.default?.wid || null; } catch (_) { eu = null; }
    // outros jeitos de achar você: o contato marcado como "eu" ou o seu número
    if (!eu) try { const c = lista(colecoes().Contact).find(x => pegar(x, 'isMe')); eu = c ? pegar(c, 'id') : null; } catch (_) { eu = null; }
    if (!eu && meuTelefone) try { const F = exigir('WAWebWidFactory'); eu = F?.createWid ? F.createWid(`${meuTelefone}@c.us`) : null; } catch (_) { eu = null; }
    const ids = [eu];
    if (meuTelefone) try { const F = exigir('WAWebWidFactory'); if (F?.createWid) ids.push(F.createWid(`${meuTelefone}@c.us`)); } catch (_) { /* segue */ }
    const col = colecoes().ProfilePicThumb;
    for (const id of ids.filter(Boolean)) {
      if (!col) break;
      try {
        let m = typeof col.get === 'function' ? col.get(id) : null;
        if ((!m || !(pegar(m, 'imgFull') || pegar(m, 'img') || pegar(m, 'eurl'))) && typeof col.find === 'function') m = await Promise.race([col.find(id), espera(6000).then(() => null)]);
        const url = m && (pegar(m, 'imgFull') || pegar(m, 'img') || pegar(m, 'eurl'));
        if (url) {
          const r = await fetch(url);
          if (r.ok) { const foto = await fotoGrande(await r.blob()); if (foto) return { foto, de: 'whatsapp' }; }
        }
      } catch (_) { /* tenta o próximo jeito */ }
    }
    // reserva: a foto que aparece no canto do WhatsApp Web (menu de perfil)
    const img = [...document.querySelectorAll('header img, nav img, [data-testid="default-user"] img, #app img')]
      .find(i => /pps\.whatsapp\.net/.test(i.src || '') && i.getBoundingClientRect().left < 120 && i.getBoundingClientRect().top < 200)
      || [...document.querySelectorAll('img')].find(i => /pps\.whatsapp\.net/.test(i.src || '') && i.getBoundingClientRect().left < 80);
    if (img) {
      try { const r = await fetch(img.src); if (r.ok) { const foto = await fotoGrande(await r.blob()); if (foto) return { foto }; } } catch (_) { /* sem foto */ }
    }
    return { foto: null };
  }

  // Lista (rápida, sem mensagens) de TODAS as conversas com estas etiquetas
  function listaParaPlano(args) {
    const chats = lista(colecoes().Chat).filter(ehPessoa);
    if (!chats.length) throw new Error('as conversas do WhatsApp ainda não carregaram');
    if (!lista(colecoes().Label).length) throw new Error('as etiquetas do WhatsApp ainda não carregaram');
    const alvosEtq = (args?.etiquetas || []).map(normal);
    return chats.filter(c => nomesDasEtiquetas(c).some(n => alvosEtq.includes(normal(n)))).map(c => ({
      chatId: idTexto(c),
      telefone: telefoneDoChat(c) || '',
      nome: nomeDoChat(c),
      etiquetas: nomesDasEtiquetas(c),
      ultima: isoDe(pegar(c, 't')),
      naoLidas: Number(pegar(c, 'unreadCount')) || 0,
    }));
  }

  async function conversasParaPlano(args) {
    const limite = Math.min(60, Math.max(1, Number(args?.limite) || 20));
    const chats = lista(colecoes().Chat).filter(ehPessoa);
    if (!chats.length) throw new Error('as conversas do WhatsApp ainda não carregaram');
    const alvosId = new Set((args?.chatIds || []).map(String));
    const alvosTel = new Set((args?.telefones || []).map(ultimos8).filter(k => k.length === 8));
    const alvosEtq = (args?.etiquetas || []).map(normal);
    let escolhidos = chats.filter(c => {
      if (alvosId.size) return alvosId.has(idTexto(c));
      if (alvosTel.size && alvosTel.has(ultimos8(telefoneDoChat(c)))) return true;
      if (alvosEtq.length) return nomesDasEtiquetas(c).some(n => alvosEtq.includes(normal(n)));
      return false;
    }).sort((a, b) => (Number(pegar(b, 't')) || 0) - (Number(pegar(a, 't')) || 0));
    // por chatIds: lê exatamente os pedidos (o Inmovya manda em lotes pequenos); senão, o limite de antes
    if (!alvosId.size) escolhidos = escolhidos.slice(0, Math.min(150, Math.max(1, Number(args?.maxConversas) || 60)));
    const res = [];
    for (const chat of escolhidos) {
      res.push(await lerUmaConversa(chat, limite, !!args?.carregar));
      if (args?.carregar) await espera(120); // respiro para o WhatsApp Web não travar
    }
    return args?.diagnostico ? { conversas: res, diag } : res;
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
  // Inmovya (página) → muda etiquetas de um contato pelo telefone (ex.: "Definir etiqueta" na Lista fria)
  async function etiquetarPorTelefone(args) {
    const k = ultimos8(args?.telefone);
    const chat = lista(colecoes().Chat).filter(ehPessoa).find(c => ultimos8(telefoneDoChat(c)) === k);
    if (!chat) return { ok: false, erro: 'conversa não encontrada no WhatsApp' };
    const r = await mudarEtiquetas(idTexto(chat), args?.adicionar || [], args?.remover || []);
    return { ...r, etiquetas: nomesDasEtiquetas(chat) };
  }
  function nomesDeTodasEtiquetas() {
    return lista(colecoes().Label).map(e => String(pegar(e, 'name') || '')).filter(Boolean);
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

  // ---------- Notas do cliente (WhatsApp Business): escreve a etapa do Inmovya numa linha da nota ----------
  // Só mexe na linha "📊 Etapa (Inmovya): …"; o resto do que você escreveu na nota fica igual.
  async function notaEtapa(args) {
    const gate = exigir('WAWebBizGatingUtils');
    if (gate && typeof gate.smbNotesV1Enabled === 'function' && !gate.smbNotesV1Enabled()) return { ok: false, semNotas: true, erro: 'as notas do cliente não estão ativas neste WhatsApp' };
    const acao = exigir('WAWebNoteAction');
    const paraJid = exigir('WAWebWidToJid');
    if (!acao || typeof acao.noteAddAction !== 'function' || !paraJid) return { ok: false, semApi: true, erro: 'não achei as notas nesta versão do WhatsApp Web' };
    const k = ultimos8(args?.telefone);
    const chat = lista(colecoes().Chat).filter(ehPessoa).find(c => ultimos8(telefoneDoChat(c)) === k);
    if (!chat) return { ok: false, erro: 'conversa não encontrada no WhatsApp' };
    const wid = pegar(chat, 'id');
    const jid = typeof paraJid.widToUserJid === 'function' ? paraJid.widToUserJid(wid) : wid;
    let atual = '';
    try {
      const n = typeof acao.retrieveOnlyNoteForChatJid === 'function' ? await acao.retrieveOnlyNoteForChatJid(jid) : null;
      atual = String((n && (n.content || pegar(n, 'content'))) || '');
    } catch (_) { /* sem nota ainda */ }
    const linha = `📊 Etapa (Inmovya): ${String(args?.etapa || '').trim()}`;
    const outras = atual.split('\n').filter(l => !/^📊 Etapa \(Inmovya\):/.test(l.trim()));
    const nova = [linha, ...outras].join('\n').replace(/\n{3,}/g, '\n\n').trim();
    if (nova === atual.trim()) return { ok: true, igual: true };
    await acao.noteAddAction('unstructured', jid, nova);
    return { ok: true };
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
      else if (op === 'conversasParaPlano') resposta = { ok: true, dados: await conversasParaPlano(args) };
      else if (op === 'listaParaPlano') resposta = { ok: true, dados: listaParaPlano(args) };
      else if (op === 'fotosDosChats') resposta = { ok: true, dados: await fotosDosChats(args) };
      else if (op === 'acharConversa') resposta = { ok: true, dados: acharConversa(args.telefone) };
      else if (op === 'etiquetasConversa') resposta = { ok: true, dados: etiquetasConversa(args.chatId) };
      else if (op === 'etiquetarPorTelefone') resposta = { ok: true, dados: await etiquetarPorTelefone(args) };
      else if (op === 'notaEtapa') resposta = { ok: true, dados: await notaEtapa(args) };
      else if (op === 'nomesDeTodasEtiquetas') resposta = { ok: true, dados: nomesDeTodasEtiquetas() };
      else if (op === 'minhaFoto') resposta = { ok: true, dados: await minhaFoto(args) };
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
