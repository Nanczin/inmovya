// background.js
chrome.runtime.onInstalled.addListener(details => {
  // extensão atualizada/recarregada: recarrega as abas do WhatsApp Web e do Inmovya (o "F5" que você fazia)
  if (details?.reason === 'update') {
    chrome.tabs.query({ url: ['https://web.whatsapp.com/*', 'https://inmovya-main.vercel.app/*'] })
      .then(abas => abas.filter(a => !String(a.url || '').includes('inmovya_auto')).forEach(a => chrome.tabs.reload(a.id).catch(() => {})))
      .catch(() => {});
  }
  chrome.action.disable();
  chrome.declarativeContent.onPageChanged.removeRules(undefined, () => {
    chrome.declarativeContent.onPageChanged.addRules([
      {
        conditions: [
          new chrome.declarativeContent.PageStateMatcher({
            pageUrl: { hostEquals: 'web.whatsapp.com' }
          })
        ],
        actions: [new chrome.declarativeContent.ShowAction()]
      }
    ]);
  });
});


chrome.action.onClicked.addListener((tab) => {
  if (tab.url && tab.url.includes("web.whatsapp.com")) {
    chrome.tabs.sendMessage(tab.id, { action: "toggle_panel" });
  } else {
    chrome.tabs.create({ url: "https://web.whatsapp.com" });
  }
});

// Uma coisa por vez no WhatsApp: envios do Inmovya (esteira, disparo), leituras e o 1º contato automático
// da própria extensão entram nesta fila — nunca abrem duas janelas do WhatsApp ao mesmo tempo.
// PRIORIDADE: o 1º contato de lead novo (e a conferência de WhatsApp da captura) passa na frente da esteira
// e do disparo, para não perder o tempo do lead. Enquanto o 1º contato está atendendo um lead
// (conferir conversa → salvar contato → enviar), a esteira espera ele terminar.
// FILA ÚNICA (1.47): o Disparo (que trabalha na aba principal) também pega senha aqui, e antes de
// passar a vez para quem usa a aba principal a fila devolve o WhatsApp para ela ("Usar aqui") e espera carregar.
const filaWAAlta = [];
const filaWANormal = [];
let filaWARodando = false;
let prioridadeAtiva = 0; // > 0: um atendimento de 1º contato em andamento
let filaWAAgora = null; // { quem, desde } — quem está usando o WhatsApp agora
let abaPrincipalCedida = false; // uma janelinha do WhatsApp (inmovya_auto) roubou a sessão da aba principal
function naVezWA(tarefa, opcoes = {}) {
  return new Promise((resolve, reject) => {
    (opcoes.prioridade ? filaWAAlta : filaWANormal).push({ tarefa, resolve, reject, quem: opcoes.quem || (opcoes.prioridade ? '1º contato' : 'Inmovya'), abaPrincipal: !!opcoes.abaPrincipal, desde: Date.now() });
    processarFilaWA();
  });
}
const naVezWAPrioridade = (tarefa, quem = '1º contato') => naVezWA(tarefa, { prioridade: true, quem });
function resumoFilaWA() {
  const esperando = [...filaWAAlta, ...filaWANormal].map(x => x.quem);
  const cont = {};
  for (const q of esperando) cont[q] = (cont[q] || 0) + 1;
  return {
    agora: filaWAAgora ? { quem: filaWAAgora.quem, desde: filaWAAgora.desde } : prioridadeAtiva > 0 ? { quem: '1º contato', desde: Date.now() } : null,
    esperando: Object.entries(cont).map(([quem, n]) => ({ quem, n })),
    total: esperando.length,
  };
}
// a aba principal do WhatsApp volta a ser a dona da sessão: clica "Usar aqui" e espera a lista de conversas
async function retomarAbaPrincipal() {
  if (!abaPrincipalCedida) return;
  try {
    // espera as janelinhas fecharem (no máx. 15 s)
    for (let i = 0; i < 30; i++) {
      const abas = await chrome.tabs.query({ url: 'https://web.whatsapp.com/*' }).catch(() => []);
      if (!abas.some(t => String(t.url || '').includes('inmovya_auto'))) break;
      await new Promise(r => setTimeout(r, 500));
    }
    const abas = (await chrome.tabs.query({ url: 'https://web.whatsapp.com/*' }).catch(() => [])).filter(t => !String(t.url || '').includes('inmovya_auto'));
    const aba = abas[0];
    if (!aba) return;
    filaWAAgora = { quem: 'devolvendo o WhatsApp para a sua aba', desde: Date.now() };
    for (let tentativa = 0; tentativa < 4; tentativa++) {
      const r = await new Promise(res => {
        try { chrome.tabs.sendMessage(aba.id, { action: 'retomar_aba' }, x => res(chrome.runtime.lastError ? null : x)); } catch (_) { res(null); }
      });
      if (r?.ok) return;
      // a aba recarregou ao clicar em "Usar aqui": espera terminar e confere de novo
      await waitForTabComplete(aba.id).catch(() => {});
      await new Promise(res => setTimeout(res, 2000));
    }
  } finally {
    abaPrincipalCedida = false;
  }
}
chrome.tabs.onUpdated.addListener((_id, info, tab) => {
  const url = info.url || tab?.url || tab?.pendingUrl || '';
  if (/^https:\/\/web\.whatsapp\.com\/.*inmovya_auto/.test(url)) abaPrincipalCedida = true;
});
chrome.tabs.onCreated.addListener(tab => {
  if (/inmovya_auto/.test(String(tab?.pendingUrl || tab?.url || ''))) abaPrincipalCedida = true;
});
async function processarFilaWA() {
  if (filaWARodando) return;
  filaWARodando = true;
  try {
    for (;;) {
      let item = filaWAAlta.shift();
      if (!item) {
        if (!filaWANormal.length) break;
        // 1º contato no meio do atendimento: a esteira espera (no máximo 10 min, por segurança)
        const limite = Date.now() + 10 * 60 * 1000;
        while (prioridadeAtiva > 0 && !filaWAAlta.length && Date.now() < limite) await new Promise(r => setTimeout(r, 500));
        item = filaWAAlta.shift() || filaWANormal.shift();
        if (!item) continue;
      }
      try {
        if (item.abaPrincipal) await retomarAbaPrincipal();
        filaWAAgora = { quem: item.quem, desde: Date.now() };
        item.resolve(await item.tarefa());
      } catch (err) {
        item.reject(err);
      } finally {
        filaWAAgora = null;
      }
    }
  } finally {
    filaWARodando = false;
    if (filaWAAlta.length || filaWANormal.length) processarFilaWA();
  }
}
// Senha da fila para quem trabalha na aba principal (Disparo): entrar → perguntar a vez → sair.
// Quem some (aba fechada, F5) perde a vez sozinho em 45 s sem notícias; ninguém segura a vez mais de 8 min.
const senhasWA = new Map();
function entrarNaFilaWA(quem) {
  const id = crypto.randomUUID();
  const s = { estado: 'fila', visto: Date.now(), soltar: null };
  senhasWA.set(id, s);
  naVezWA(() => new Promise(fim => {
    if (s.cancelada) return fim();
    s.estado = 'vez';
    s.desde = Date.now();
    const vigia = setInterval(() => {
      if (Date.now() - s.visto > 45000 || Date.now() - s.desde > 8 * 60000) s.soltar?.();
    }, 2000);
    s.soltar = () => { clearInterval(vigia); s.estado = 'fim'; senhasWA.delete(id); fim(); };
  }), { quem, abaPrincipal: true }).catch(() => {});
  return id;
}
// ---------- Respostas dos leads (tira da esteira na hora) ----------
// Fila guardada (sobrevive ao Chrome fechar); entregue a toda aba do Inmovya aberta.
async function respostaRecebida(telefone, t) {
  const tel = String(telefone || '').replace(/\D/g, '');
  if (tel.length < 10) return;
  const { respostasPendentes = [] } = await chrome.storage.local.get('respostasPendentes');
  const resto = respostasPendentes.filter(x => String(x.telefone) !== tel && Date.now() - (x.t || 0) < 3 * 24 * 3600 * 1000);
  resto.push({ telefone: tel, t: t || Date.now() });
  await chrome.storage.local.set({ respostasPendentes: resto.slice(-300) });
  entregarRespostas().catch(() => {});
}
async function entregarRespostas() {
  const { respostasPendentes = [] } = await chrome.storage.local.get('respostasPendentes');
  if (!respostasPendentes.length) return;
  const abas = await chrome.tabs.query({ url: 'https://inmovya-main.vercel.app/*' });
  for (const aba of abas) {
    chrome.tabs.sendMessage(aba.id, { action: 'inmovya_respostas', itens: respostasPendentes }, () => void chrome.runtime.lastError);
  }
}

/** Marca o começo/fim de um atendimento de 1º contato (vários passos seguidos no WhatsApp). */
async function comPrioridade(fn) {
  prioridadeAtiva++;
  try {
    return await fn();
  } finally {
    prioridadeAtiva = Math.max(0, prioridadeAtiva - 1);
  }
}

// O Plano: abre o WhatsApp Web (aba em segundo plano) quando ele está fechado. Uma vez só, mesmo com vários pedidos ao mesmo tempo.
let abrindoWhatsApp = null;
function abrirWhatsAppParaLeitura() {
  if (abrindoWhatsApp) return abrindoWhatsApp;
  abrindoWhatsApp = (async () => {
    try {
      const tab = await chrome.tabs.create({ url: 'https://web.whatsapp.com/', active: false });
      await waitForTabComplete(tab.id, 60000).catch(() => {});
    } catch (_) { /* sem permissão ou janela fechada: o Inmovya mostra o aviso */ }
  })().finally(() => setTimeout(() => { abrindoWhatsApp = null; }, 5000));
  return abrindoWhatsApp;
}

async function waitForTabComplete(tabId, timeoutMs = 30000) {
  const current = await chrome.tabs.get(tabId);
  if (current.status === 'complete') return;
  await new Promise((resolve, reject) => {
    const timeout = setTimeout(() => {
      chrome.tabs.onUpdated.removeListener(listener);
      reject(new Error('Tempo esgotado ao abrir o WhatsApp.'));
    }, timeoutMs);
    const listener = (updatedTabId, changeInfo) => {
      if (updatedTabId !== tabId || changeInfo.status !== 'complete') return;
      clearTimeout(timeout);
      chrome.tabs.onUpdated.removeListener(listener);
      resolve();
    };
    chrome.tabs.onUpdated.addListener(listener);
  });
}

// Segundo plano: cada envio abre numa janela pequena, sem foco, no canto da tela,
// para você continuar usando o computador (o Inmovya pode ficar em outra aba).
// Antes abria uma janelinha separada; agora abre uma ABA escondida na mesma janela que você está usando
// (não troca a aba da frente) e fecha sozinha no fim.
const abasEscondidas = new Set();
async function abrirJanelaDeEnvio(url) {
  let windowId;
  try {
    const janelas = await chrome.windows.getAll({ windowTypes: ['normal'] });
    const focada = janelas.find(w => w.focused) || janelas[0];
    windowId = focada?.id;
  } catch (_) { windowId = undefined; }
  const tab = await chrome.tabs.create({ url, active: false, ...(windowId != null ? { windowId } : {}) });
  abasEscondidas.add(tab.id);
  return { tab, windowId: null };
}

// envios que o WhatsApp já mandou (marcados pela aba): nunca repetir
const enviosJaFeitos = new Set();
chrome.runtime.onMessage.addListener((request, _sender, sendResponse) => {
  if (request?.action === 'campaign_sent_mark' && request.envioId) enviosJaFeitos.add(request.envioId);
  // timer da aba escondida do WhatsApp (timer-oculto.js): acorda depois de "ms" sem o atraso do Chrome
  if (request?.action === 'acordar') {
    setTimeout(() => { try { sendResponse(true); } catch (_) { /* aba fechou */ } }, Math.min(Math.max(0, Number(request.ms) || 0), 10 * 60000));
    return true;
  }
});

async function enviarNaAbaDoWhatsApp(request) {
  if (request.semAba || request.imageLocalId) return { naoTentou: true };
  const abas = await chrome.tabs.query({ url: 'https://web.whatsapp.com/*' }).catch(() => []);
  // a janelinha de envio também é web.whatsapp.com: só a aba "normal" (sem inmovya_auto)
  const normais = abas.filter(a => !String(a.url || '').includes('inmovya_auto'));
  for (const aba of normais) {
    const r = await new Promise(res => {
      try {
        chrome.tabs.sendMessage(aba.id, { ...request, action: 'campaign_send_aba', permitirOculta: !!request.background }, x => res(chrome.runtime.lastError ? { naoTentou: true } : x || { naoTentou: true }));
      } catch (_) { res({ naoTentou: true }); }
    });
    if (r?.ok || (r && !r.naoTentou)) return r;
  }
  return { naoTentou: true };
}

async function sendCampaignMessage(request, returnTabId = null) {
  const envioId = request.envioId || crypto.randomUUID();
  const phone = String(request.phone || '').replace(/\D/g, '');
  if (!phone) throw new Error('Telefone inválido.');
  const url = `https://web.whatsapp.com/send?phone=${phone}&inmovya_auto=1`;
  const segundoPlano = !!request.background;
  let tab;
  let sendWindowId = null;
  let abaEscondida = false;
  if (segundoPlano && !request.janela) {
    // em segundo plano: aba escondida NA MESMA JANELA que você está usando (sem abrir janela nova)
    let windowId;
    try { windowId = returnTabId ? (await chrome.tabs.get(returnTabId)).windowId : (await chrome.windows.getLastFocused()).id; } catch (_) { windowId = undefined; }
    tab = await chrome.tabs.create({ url, active: false, ...(windowId != null ? { windowId } : {}) });
    abaEscondida = true;
  } else if (segundoPlano) {
    const aberto = await abrirJanelaDeEnvio(url);
    tab = aberto.tab;
    abaEscondida = true;
  } else {
    tab = await chrome.tabs.create({ url, active: true });
  }
  if (!tab || !tab.id) throw new Error('Não foi possível abrir o WhatsApp.');

  try {
    await waitForTabComplete(tab.id);
    let lastError;
    for (let attempt = 0; attempt < 15; attempt++) {
      try {
        const storedMedia = request.imageLocalId
          ? (await chrome.storage.local.get(`campaign_media_${request.imageLocalId}`))[`campaign_media_${request.imageLocalId}`]
          : null;
        if (request.imageLocalId && !storedMedia?.nativePath) {
          throw new Error('A imagem original da campanha não está mais disponível neste computador. Selecione-a novamente ao editar a campanha.');
        }
        const response = await chrome.tabs.sendMessage(tab.id, {
          action: 'campaign_auto_send',
          text: request.text || '',
          attachment: storedMedia || null,
          // anexos das esteiras do Inmovya (qualquer tipo de arquivo, já em base64)
          attachments: Array.isArray(request.attachments) ? request.attachments : [],
          gapMinMs: Number(request.gapMinMs) || 0,
          gapMaxMs: Number(request.gapMaxMs) || 0,
          envioId
        });
        if (response?.ok) return response;
        if (enviosJaFeitos.has(envioId)) return { ok: true, jaEnviado: true };
        // número que não existe no WhatsApp: não adianta tentar de novo
        if (response?.semWhatsapp) throw Object.assign(new Error(response.error || 'Este número não tem WhatsApp.'), { semWhatsapp: true });
        lastError = new Error(response?.error || 'Envio não confirmado.');
      } catch (error) {
        if (error?.semWhatsapp) throw error;
        lastError = error;
        if (enviosJaFeitos.has(envioId)) return { ok: true, jaEnviado: true };
      }
      await new Promise(resolve => setTimeout(resolve, 1000));
      if (enviosJaFeitos.has(envioId)) return { ok: true, jaEnviado: true };
    }
    throw lastError || new Error('A extensão não conseguiu concluir o envio.');
  } finally {
    await new Promise(resolve => setTimeout(resolve, 1500));
    if (sendWindowId != null) {
      await chrome.windows.remove(sendWindowId).catch(() => {});
    } else {
      await chrome.tabs.remove(tab.id).catch(() => {});
      if (!abaEscondida && returnTabId && returnTabId !== tab.id) {
        await chrome.tabs.update(returnTabId, { active: true }).catch(() => {});
      }
    }
  }
}

// ---------- Só colar em lote: usa a aba do WhatsApp que já está aberta (ou abre uma) ----------
// Para cada lead: procura a conversa na própria aba (nome; se não achar, número) e cola o texto.
// Se mesmo assim não achar, abre pelo link do número com o texto já escrito (o próprio WhatsApp preenche).
async function mensagemNaAba(tabId, msg, tentativas = 40) {
  let recarregou = false;
  let lastError;
  for (let attempt = 0; attempt < tentativas; attempt++) {
    try {
      return await chrome.tabs.sendMessage(tabId, msg);
    } catch (error) {
      lastError = error;
      // aba aberta antes de a extensão ser recarregada: recarrega uma vez
      if (!recarregou && /Receiving end does not exist|Could not establish connection/i.test(error.message || '')) {
        recarregou = true;
        await chrome.tabs.reload(tabId).catch(() => {});
        await new Promise(resolve => setTimeout(resolve, 1500));
        await waitForTabComplete(tabId, 60000).catch(() => {});
      }
      await new Promise(resolve => setTimeout(resolve, 1500));
    }
  }
  throw new Error('O WhatsApp Web não respondeu. Recarregue a aba do WhatsApp (F5) e tente de novo.' + (lastError ? ` (${lastError.message})` : ''));
}

async function colarEmLote(request) {
  const items = Array.isArray(request.items) ? request.items : [];
  if (!items.length) return { results: [] };
  let [tab] = await chrome.tabs.query({ url: 'https://web.whatsapp.com/*' });
  if (!tab) {
    tab = await chrome.tabs.create({ url: 'https://web.whatsapp.com/', active: true });
    await waitForTabComplete(tab.id, 60000).catch(() => {});
  }
  await chrome.tabs.update(tab.id, { active: true }).catch(() => {});
  if (tab.windowId != null) await chrome.windows.update(tab.windowId, { focused: true }).catch(() => {});

  const results = [];
  for (const item of items) {
    try {
      let r = await mensagemNaAba(tab.id, { action: 'paste_one_tab', item });
      if (!r?.ok && r?.naoAchou) {
        // não achou na busca: abre pelo número (recarrega a aba do WhatsApp) e cola lá
        const phone = String(item.phone || '').replace(/\D/g, '');
        if (!phone) throw new Error('Telefone inválido.');
        await chrome.tabs.update(tab.id, { url: `https://web.whatsapp.com/send?phone=${phone}` });
        await new Promise(resolve => setTimeout(resolve, 1500));
        await waitForTabComplete(tab.id, 60000).catch(() => {});
        r = await mensagemNaAba(tab.id, { action: 'paste_one_tab', item, jaAberto: true });
      }
      results.push(r?.ok ? { id: item.id, ok: true } : { id: item.id, ok: false, error: r?.error || 'Não colado.' });
    } catch (error) {
      results.push({ id: item.id, ok: false, error: error.message });
    }
  }
  return { results };
}

// ---------- Agente da esteira: ler a conversa e trocar etiquetas de um contato ----------
// Abre a conversa (na janelinha do canto quando background=true), executa a ação no WhatsApp e fecha.
async function agenteNaConversa(request, acaoConteudo, returnTabId = null) {
  const phone = String(request.phone || '').replace(/\D/g, '');
  if (!phone) throw new Error('Telefone inválido.');
  const url = `https://web.whatsapp.com/send?phone=${phone}&inmovya_auto=1`;
  let tab;
  let windowId = null;
  if (request.background) {
    const aberto = await abrirJanelaDeEnvio(url);
    tab = aberto.tab;
    windowId = aberto.windowId;
  } else {
    tab = await chrome.tabs.create({ url, active: true });
  }
  if (!tab || !tab.id) throw new Error('Não foi possível abrir o WhatsApp.');
  try {
    await waitForTabComplete(tab.id);
    let lastError;
    for (let attempt = 0; attempt < 15; attempt++) {
      try {
        const response = await chrome.tabs.sendMessage(tab.id, { ...request, action: acaoConteudo });
        if (response?.ok) return response;
        lastError = new Error(response?.error || 'O WhatsApp não respondeu.');
        if (response?.final) break;
      } catch (error) {
        lastError = error;
      }
      await new Promise(resolve => setTimeout(resolve, 1000));
    }
    throw lastError || new Error('A extensão não conseguiu concluir.');
  } finally {
    await new Promise(resolve => setTimeout(resolve, 800));
    if (windowId != null) {
      await chrome.windows.remove(windowId).catch(() => {});
    } else {
      await chrome.tabs.remove(tab.id).catch(() => {});
      if (returnTabId && returnTabId !== tab.id && !abasEscondidas.has(tab.id)) await chrome.tabs.update(returnTabId, { active: true }).catch(() => {});
    }
  }
}

// Lote do agente: abre UMA janela do WhatsApp e processa todos os contatos pela busca (muito mais rápido).
async function agenteEmLote(request, returnTabId = null) {
  const itens = Array.isArray(request.itens) ? request.itens : [];
  const url = 'https://web.whatsapp.com/?inmovya_auto=1';
  let tab;
  let windowId = null;
  if (request.background !== false) {
    const aberto = await abrirJanelaDeEnvio(url);
    tab = aberto.tab;
    windowId = aberto.windowId;
  } else {
    tab = await chrome.tabs.create({ url, active: true });
  }
  if (!tab || !tab.id) throw new Error('Não foi possível abrir o WhatsApp.');
  const resultados = [];
  try {
    await waitForTabComplete(tab.id, 60000);
    for (const item of itens) {
      let resposta = null;
      for (let tentativa = 0; tentativa < 20; tentativa++) {
        try {
          resposta = await chrome.tabs.sendMessage(tab.id, { ...item, action: 'agent_batch_item' });
          if (resposta) break;
        } catch (error) {
          resposta = { ok: false, error: error.message };
        }
        await new Promise(r => setTimeout(r, 1000));
      }
      resultados.push({ id: item.id, ...(resposta || { ok: false, error: 'Sem resposta do WhatsApp.' }) });
    }
  } finally {
    if (windowId != null) await chrome.windows.remove(windowId).catch(() => {});
    else {
      await chrome.tabs.remove(tab.id).catch(() => {});
      if (returnTabId && returnTabId !== tab.id && !abasEscondidas.has(tab.id)) await chrome.tabs.update(returnTabId, { active: true }).catch(() => {});
    }
  }
  return { resultados };
}

// Leitura das etiquetas (WhatsApp -> Inmovya): usa a aba do WhatsApp Web já aberta.
// A aba vem para a frente durante a leitura (o Chrome deixa abas escondidas muito lentas)
// e depois o foco volta para o Inmovya. Nada é alterado no WhatsApp.
async function readWhatsAppLabels(returnTabId = null) {
  const tabs = await chrome.tabs.query({ url: 'https://web.whatsapp.com/*' });
  const tab = tabs.find(t => !String(t.url || '').includes('inmovya_auto=1'));
  if (!tab?.id) throw new Error('Abra o WhatsApp Web numa aba para ler as etiquetas.');
  await chrome.tabs.update(tab.id, { active: true }).catch(() => {});
  if (tab.windowId != null) await chrome.windows.update(tab.windowId, { focused: true }).catch(() => {});
  try {
    const response = await chrome.tabs.sendMessage(tab.id, { action: 'start_scraper' });
    const data = response?.data;
    if (!data) throw new Error('O WhatsApp Web não respondeu. Dê F5 nele e tente de novo.');
    if (!Array.isArray(data)) throw new Error(data.error || 'Não consegui ler as etiquetas.');
    return { labels: data.map(label => ({ name: label.name, contacts: label.contacts || [] })) };
  } finally {
    if (returnTabId && returnTabId !== tab.id && !abasEscondidas.has(tab.id)) {
      await chrome.tabs.update(returnTabId, { active: true }).catch(() => {});
      const back = await chrome.tabs.get(returnTabId).catch(() => null);
      if (back?.windowId != null) await chrome.windows.update(back.windowId, { focused: true }).catch(() => {});
    }
  }
}

const NATIVE_FILE_HOST = 'com.inmovya.scale.files';

function callNativeFileHost(message) {
  return new Promise((resolve, reject) => {
    const port = chrome.runtime.connectNative(NATIVE_FILE_HOST);
    const chunks = [];
    let metadata = {};
    let settled = false;
    const finish = (callback, value) => { if (settled) return; settled = true; port.disconnect(); callback(value); };
    port.onMessage.addListener(response => {
      if (!response || response.ok === false) return finish(reject, new Error(response?.error || 'Falha no aplicativo auxiliar.'));
      if (response.event === 'chunk') { chunks.push(response.data || ''); return; }
      if (response.event === 'start') { metadata = response; return; }
      if (response.event === 'complete') return finish(resolve, { ...metadata, ...response, data: chunks.join('') });
      finish(resolve, response);
    });
    port.onDisconnect.addListener(() => { if (!settled) finish(reject, new Error(chrome.runtime.lastError?.message || 'Aplicativo auxiliar desconectado.')); });
    port.postMessage(message);
  });
}

function debuggerCommand(target, method, params = {}) {
  return chrome.debugger.sendCommand(target, method, params);
}

function attributesToObject(attributes = []) {
  const result = {};
  for (let index = 0; index < attributes.length; index += 2) {
    result[attributes[index]] = attributes[index + 1] || '';
  }
  return result;
}

function scoreFileInput(attributes, kind) {
  const accept = (attributes.accept || '').toLowerCase();
  const hasCapture = Object.prototype.hasOwnProperty.call(attributes, 'capture');
  const multiple = Object.prototype.hasOwnProperty.call(attributes, 'multiple');
  if (hasCapture) return -1;

  if (kind === 'media') {
    const imageAccepted = accept.includes('image/') || /\.(jpe?g|png|gif|webp|heic|heif)/.test(accept);
    const videoAccepted = accept.includes('video/') || /\.(mp4|mov|m4v|3gp|webm)/.test(accept);
    if (!imageAccepted && !videoAccepted) return -1;
    return (videoAccepted ? 100 : 0) + (imageAccepted ? 50 : 0) + (multiple ? 10 : 0);
  }

  if (accept.includes('image/') || accept.includes('video/') || accept.includes('audio/')) return -1;
  const documentAccepted = accept.includes('application/') || accept.includes('*') ||
    /\.(pdf|docx?|xlsx?|pptx?|txt|csv|zip|rar|7z)/.test(accept);
  return (documentAccepted ? 100 : 20) + (multiple ? 10 : 0);
}

async function setFilesWithDebugger(tabId, paths, kind, targetToken = '') {
  if (!tabId || !Array.isArray(paths) || !paths.length) throw new Error('Lista de arquivos inválida.');
  const target = { tabId };
  await chrome.debugger.attach(target, '1.3');
  try {
    const { root } = await debuggerCommand(target, 'DOM.getDocument', { depth: -1, pierce: true });
    let exactTarget = /^[a-zA-Z0-9_-]+$/.test(targetToken);
    let { nodeIds = [] } = await debuggerCommand(target, 'DOM.querySelectorAll', {
      nodeId: root.nodeId,
      selector: exactTarget
        ? `input[type="file"][data-inmovya-upload-target="${targetToken}"]`
        : 'input[type="file"]'
    });
    if (!nodeIds.length && targetToken) {
      exactTarget = false;
      ({ nodeIds = [] } = await debuggerCommand(target, 'DOM.querySelectorAll', {
        nodeId: root.nodeId,
        selector: 'input[type="file"]'
      }));
    }
    const candidates = [];
    for (const nodeId of nodeIds) {
      const { attributes } = await debuggerCommand(target, 'DOM.getAttributes', { nodeId });
      const parsed = attributesToObject(attributes);
      const score = exactTarget ? 1000 : scoreFileInput(parsed, kind);
      if (score >= 0) candidates.push({ nodeId, score });
    }
    candidates.sort((left, right) => right.score - left.score);
    if (!candidates.length) throw new Error(`Campo de ${kind === 'media' ? 'fotos e vídeos' : 'documentos'} não encontrado.`);
    await debuggerCommand(target, 'DOM.setFileInputFiles', { files: paths, nodeId: candidates[0].nodeId });
    return { ok: true };
  } finally {
    await chrome.debugger.detach(target).catch(() => {});
  }
}

chrome.runtime.onMessage.addListener((request, sender, sendResponse) => {
  if (request?.action === 'campaign_pick_image') {
    (async () => {
      const result = await callNativeFileHost({ action: 'pick', multiple: false, kind: 'image' });
      const file = Array.isArray(result?.files) ? result.files[0] : null;
      if (!file) throw new Error('Nenhuma imagem foi selecionada.');
      if (!(file.type || '').toLowerCase().startsWith('image/')) throw new Error('Selecione somente uma imagem.');
      const localId = String(request.localId || '').trim() || crypto.randomUUID();
      const attachment = {
        name: file.name,
        type: file.type,
        size: file.size || 0,
        nativePath: file.path
      };
      await chrome.storage.local.set({ [`campaign_media_${localId}`]: attachment });
      return { localId, attachment };
    })()
      .then(({ localId, attachment }) => sendResponse({ ok: true, file: { localId, name: attachment.name, type: attachment.type, size: attachment.size } }))
      .catch(error => sendResponse({ ok: false, error: error.message }));
    return true;
  }
  // 1º contato automático: o Inmovya entrega o token do agente (e liga/desliga)
  if (request?.action === 'agente_config') {
    (async () => {
      const c = request.config || {};
      if (c.token && c.url && c.anonKey) {
        await chrome.storage.local.set({ agentePrimeiroContato: { url: c.url, anonKey: c.anonKey, token: c.token } });
        agenteGarantirAlarme();
        if (c.rodarAgora) agenteRodada().catch(() => {});
      } else {
        await chrome.storage.local.remove('agentePrimeiroContato');
      }
      const { agenteUltimoEnvio = 0 } = await chrome.storage.local.get('agenteUltimoEnvio');
      return { ultimoEnvio: agenteUltimoEnvio };
    })()
      .then(result => sendResponse({ ok: true, ...result }))
      .catch(error => sendResponse({ ok: false, error: error.message }));
    return true;
  }
  if (request?.action === 'campaign_send') {
    // 1º jeito (igual ao Disparo): envia no WhatsApp Web que já está aberto, sem abrir janelinha nem recarregar.
    // Se não der para abrir a conversa ali (aba escondida, ocupada…), usa a janelinha de sempre.
    naVezWA(async () => {
      request.envioId = request.envioId || request.token || crypto.randomUUID();
      const aqui = await enviarNaAbaDoWhatsApp(request);
      if (aqui?.ok) return aqui;
      if (aqui && !aqui.naoTentou) throw Object.assign(new Error(aqui.error || 'Envio não confirmado.'), { semWhatsapp: !!aqui.semWhatsapp });
      try {
        return await sendCampaignMessage(request, sender.tab?.id || null);
      } catch (err) {
        // a aba escondida não conseguiu (o WhatsApp às vezes não termina de abrir escondido): tenta na janelinha
        if (!err?.semWhatsapp && request.background && !request.janela && !enviosJaFeitos.has(request.envioId)) {
          return sendCampaignMessage({ ...request, janela: true }, sender.tab?.id || null);
        }
        throw err;
      }
    }, { quem: request.quem || 'esteira / envio do Inmovya', abaPrincipal: true })
      .then(result => sendResponse({ ok: true, ...result }))
      .catch(error => sendResponse({ ok: false, error: error.message, semWhatsapp: !!error?.semWhatsapp || /não tem WhatsApp/.test(error?.message || '') }));
    return true;
  }
  if (request?.action === 'paste_batch') {
    naVezWA(() => colarEmLote(request))
      .then(result => sendResponse({ ok: true, ...result }))
      .catch(error => sendResponse({ ok: false, error: error.message }));
    return true;
  }
  if (request?.action === 'agent_batch') {
    naVezWA(() => agenteEmLote(request, sender.tab?.id || null))
      .then(result => sendResponse({ ok: true, ...result }))
      .catch(error => sendResponse({ ok: false, error: error.message }));
    return true;
  }
  if (request?.action === 'agent_save_and_label') {
    naVezWA(() => agenteNaConversa(request, 'agent_save_and_label_tab', sender.tab?.id || null))
      .then(result => sendResponse({ ok: true, ...result }))
      .catch(error => sendResponse({ ok: false, error: error.message }));
    return true;
  }
  // Lead respondeu no WhatsApp: guarda na fila e entrega para o Inmovya tirar da esteira na hora
  if (request?.action === 'lead_respondeu') {
    travaMarcarResposta(request.telefone, request.t, false).catch(() => {});
    respostaRecebida(request.telefone, request.t).then(() => sendResponse({ ok: true }));
    return true;
  }
  // O Plano: o Inmovya pede as conversas do WhatsApp Web aberto (só leitura, não abre conversa nem envia nada)
  if (request?.action === 'ler_conversas') {
    (async () => {
      const todasWA = await chrome.tabs.query({ url: 'https://web.whatsapp.com/*' });
      const abas = todasWA.filter(a => !String(a.url || '').includes('inmovya_auto'));
      if (!abas.length) {
        // só a aba escondida da esteira está aberta: não abre outra (o WhatsApp só aceita uma janela por vez)
        if (todasWA.length) return { ok: false, error: 'O WhatsApp Web não está aberto (a esteira está usando o WhatsApp agora)' };
        // WhatsApp fechado: abre em segundo plano para a leitura; o Inmovya espera as conversas carregarem
        await abrirWhatsAppParaLeitura();
        return { ok: false, error: 'as conversas do WhatsApp ainda não carregaram (abri o WhatsApp Web, carregando…)' };
      }
      let ultimoErro = '';
      for (const aba of abas) {
        const r = await new Promise(res => chrome.tabs.sendMessage(aba.id, { action: 'ler_conversas_aba', args: request.args || {} }, x => res(chrome.runtime.lastError ? { ok: false, error: chrome.runtime.lastError.message } : x)));
        if (r?.ok) return r;
        ultimoErro = r?.error || ultimoErro;
      }
      return { ok: false, error: ultimoErro || 'não consegui ler o WhatsApp' };
    })().then(sendResponse);
    return true;
  }
  // Varredura: o Inmovya manda os leads da esteira e o WhatsApp Web aberto diz quem respondeu
  if (request?.action === 'varrer_respostas') {
    (async () => {
      const abas = await chrome.tabs.query({ url: 'https://web.whatsapp.com/*' });
      if (!abas.length) return { ok: false, error: 'O WhatsApp Web não está aberto' };
      let ultimoErro = '';
      for (const aba of abas) {
        const r = await new Promise(res => chrome.tabs.sendMessage(aba.id, { action: 'varrer_respostas_aba', itens: request.itens || [], tipo: request.tipo || 'resposta' }, x => res(chrome.runtime.lastError ? { ok: false, error: chrome.runtime.lastError.message } : x)));
        if (r?.ok) return r;
        ultimoErro = r?.error || ultimoErro;
      }
      return { ok: false, error: ultimoErro || 'não consegui ler o WhatsApp' };
    })().then(sendResponse);
    return true;
  }
  // o Inmovya pede para a extensão se recarregar (depois de uma atualização dos arquivos)
  if (request?.action === 'recarregar_extensao') {
    sendResponse({ ok: true, versao: chrome.runtime.getManifest().version });
    setTimeout(() => chrome.runtime.reload(), 300);
    return false;
  }
  // Cartão do lead (WhatsApp → Inmovya): repassa o pedido para uma aba do Inmovya logada.
  // Sem aba do Inmovya aberta, abre uma em segundo plano (sem tirar você do WhatsApp).
  if (request?.action === 'inmovya_op') {
    (async () => {
      const pedir = (tabId) => new Promise(res => chrome.tabs.sendMessage(tabId, { action: 'inmovya_op_aba', op: request.op, dados: request.dados }, x => res(chrome.runtime.lastError ? null : x)));
      const pronta = (tabId) => new Promise(res => chrome.tabs.sendMessage(tabId, { action: 'inmovya_ponte_pronta' }, x => res(!chrome.runtime.lastError && !!x?.ok)));
      let abas = await chrome.tabs.query({ url: 'https://inmovya-main.vercel.app/*' });
      // prefere uma aba onde a ponte já está pronta (logada)
      for (const a of abas) if (await pronta(a.id)) { const r = await pedir(a.id); if (r) return r; }
      if (!abas.length) {
        const nova = await chrome.tabs.create({ url: 'https://inmovya-main.vercel.app/', active: false });
        abas = [nova];
      }
      for (let i = 0; i < 20; i++) {
        await new Promise(r => setTimeout(r, 1000));
        for (const a of abas) if (await pronta(a.id)) { const r = await pedir(a.id); if (r) return r; }
      }
      return { ok: false, erro: 'Abra o Inmovya neste Chrome e faça login (o cartão usa o seu login de lá).' };
    })().then(r => {
      // "abrir ficha" com esteira rodando na aba: abre outra aba do Inmovya
      if (r?.ok && r.dados?.abrirEmNovaAba) chrome.tabs.create({ url: `https://inmovya-main.vercel.app${r.dados.abrirEmNovaAba}`, active: true });
      else if (r?.ok && (request.op === 'abrir' || request.op === 'focarInmovya')) chrome.tabs.query({ url: 'https://inmovya-main.vercel.app/*' }).then(t => t[0] && chrome.tabs.update(t[0].id, { active: true }).then(() => chrome.windows.update(t[0].windowId, { focused: true })));
      sendResponse(r);
    }).catch(e => sendResponse({ ok: false, erro: e?.message }));
    return true;
  }

  // Agenda do Inmovya: abre a conversa do lead na aba do WhatsApp Web e traz a aba para a frente.
  // Se uma esteira/disparo estiver enviando, não mexe (para não atrapalhar o envio).
  if (request?.action === 'abrir_conversa') {
    (async () => {
      if (filaWARodando) return { ok: false, ocupado: true };
      const abas = (await chrome.tabs.query({ url: 'https://web.whatsapp.com/*' })).filter(a => !String(a.url || '').includes('inmovya_auto') && !abasEscondidas.has(a.id));
      if (!abas.length) return { ok: false, erro: 'WhatsApp Web não está aberto' };
      const aba = abas[0];
      const r = await new Promise(res => chrome.tabs.sendMessage(aba.id, { action: 'abrir_conversa_aba', telefone: request.telefone }, x => res(chrome.runtime.lastError ? { ok: false, erro: chrome.runtime.lastError.message } : x)));
      if (r?.ocupado) return { ok: false, ocupado: true };
      if (!r?.ok) {
        // número sem conversa ainda: abre o "enviar para" do próprio WhatsApp NESTA aba (não cria outra)
        const tel = String(request.telefone || '').replace(/\D/g, '');
        if (!tel) return { ok: false, erro: r?.erro || 'sem telefone' };
        await chrome.tabs.update(aba.id, { url: `https://web.whatsapp.com/send?phone=${tel}`, active: true });
        try { await chrome.windows.update(aba.windowId, { focused: true }); } catch (_) { /* segue */ }
        return { ok: true, recarregou: true };
      }
      try { await chrome.tabs.update(aba.id, { active: true }); await chrome.windows.update(aba.windowId, { focused: true }); } catch (_) { /* segue */ }
      return { ok: true };
    })().then(sendResponse).catch(e => sendResponse({ ok: false, erro: e?.message }));
    return true;
  }
  if (request?.action === 'teste_abrir') {
    (async () => {
      const abas = (await chrome.tabs.query({ url: 'https://web.whatsapp.com/*' })).filter(a => !String(a.url || '').includes('inmovya_auto'));
      if (!abas.length) return { erro: 'WhatsApp Web não está aberto' };
      const r = await new Promise(res => chrome.tabs.sendMessage(abas[0].id, { action: 'teste_abrir_aba', phone: request.phone }, x => res(chrome.runtime.lastError ? { erro: chrome.runtime.lastError.message } : x)));
      return { abas: abas.length, ativaNaJanela: abas[0].active, ...r };
    })().then(sendResponse);
    return true;
  }
  // Etiquetas e contatos mudados no WhatsApp (também pelo celular) → Inmovya
  if (request?.action === 'wa_mudancas') {
    (async () => {
      const { waMudancas = [] } = await chrome.storage.local.get('waMudancas');
      const porTel = new Map(waMudancas.map(x => [String(x.telefone).slice(-8), x]));
      for (const it of request.itens || []) {
        const k = String(it.telefone || '').replace(/\D/g, '').slice(-8);
        if (!k) continue;
        const velho = porTel.get(k);
        // junta com o pendente do mesmo telefone (fica a foto mais nova, sem perder que o nome mudou)
        porTel.set(k, { ...it, antes: velho ? velho.antes : it.antes, mudouEtiqueta: !!(it.mudouEtiqueta || velho?.mudouEtiqueta), mudouNome: !!(it.mudouNome || velho?.mudouNome) });
      }
      const lista = [...porTel.values()].filter(x => Date.now() - (x.t || 0) < 7 * 24 * 3600 * 1000).slice(-500);
      await chrome.storage.local.set({ waMudancas: lista, waTodasEtiquetas: request.todas || [] });
      const abas = await chrome.tabs.query({ url: 'https://inmovya-main.vercel.app/*' }).catch(() => []);
      for (const aba of abas) chrome.tabs.sendMessage(aba.id, { action: 'inmovya_wa_mudancas', itens: lista, todas: request.todas || [] }, () => void chrome.runtime.lastError);
      sendResponse({ ok: true });
    })();
    return true;
  }
  if (request?.action === 'wa_mudancas_pendentes') {
    chrome.storage.local.get(['waMudancas', 'waTodasEtiquetas']).then(d => sendResponse({ ok: true, itens: d.waMudancas || [], todas: d.waTodasEtiquetas || [] }));
    return true;
  }
  if (request?.action === 'wa_mudancas_ok') {
    (async () => {
      const feitos = new Map((request.itens || []).map(x => [String(x.telefone).slice(-8), Number(x.t) || 0]));
      const { waMudancas = [] } = await chrome.storage.local.get('waMudancas');
      // só tira o que foi tratado (se chegou mudança mais nova do mesmo telefone, ela fica)
      await chrome.storage.local.set({ waMudancas: waMudancas.filter(x => { const t = feitos.get(String(x.telefone).slice(-8)); return t === undefined || (x.t || 0) > t; }) });
      sendResponse({ ok: true });
    })();
    return true;
  }
  if (request?.action === 'respostas_pendentes') {
    chrome.storage.local.get('respostasPendentes').then(d => sendResponse({ ok: true, itens: d.respostasPendentes || [] }));
    return true;
  }
  if (request?.action === 'respostas_ok') {
    const feitos = new Set((request.telefones || []).map(String));
    chrome.storage.local.get('respostasPendentes').then(async d => {
      await chrome.storage.local.set({ respostasPendentes: (d.respostasPendentes || []).filter(x => !feitos.has(String(x.telefone))) });
      sendResponse({ ok: true });
    });
    return true;
  }
  // Ferramentas que aparecem no WhatsApp Web (ligadas em Configurações do Inmovya)
  if (request?.action === 'ferramentas_get') {
    chrome.storage.local.get('ferramentasWA').then(d => sendResponse({ ok: true, ferramentas: { dnm: false, disparo: false, ...(d.ferramentasWA || {}) } }));
    return true;
  }
  if (request?.action === 'ferramentas_set') {
    chrome.storage.local.get('ferramentasWA').then(async d => {
      const f = { dnm: false, disparo: false, ...(d.ferramentasWA || {}), ...(request.ferramentas || {}) };
      await chrome.storage.local.set({ ferramentasWA: { dnm: !!f.dnm, disparo: !!f.disparo } });
      sendResponse({ ok: true, ferramentas: { dnm: !!f.dnm, disparo: !!f.disparo } });
    });
    return true;
  }
  if (request?.action === 'fila_entrar') {
    sendResponse({ ok: true, senha: entrarNaFilaWA(String(request.quem || 'Disparo')), fila: resumoFilaWA() });
    return true;
  }
  if (request?.action === 'fila_vez') {
    const s = senhasWA.get(request.senha);
    if (s) s.visto = Date.now();
    sendResponse({ ok: true, estado: s ? s.estado : 'perdida', fila: resumoFilaWA() });
    return true;
  }
  if (request?.action === 'fila_sair') {
    const s = senhasWA.get(request.senha);
    if (s) { if (s.estado === 'vez') s.soltar?.(); else { s.cancelada = true; senhasWA.delete(request.senha); } }
    sendResponse({ ok: true });
    return true;
  }
  if (request?.action === 'fila_status') {
    sendResponse({ ok: true, fila: resumoFilaWA() });
    return true;
  }
  if (request?.action === 'prioridade_status') {
    chrome.storage.local.get(['agentePendentes', 'agenteProximoEnvio']).then(d => {
      sendResponse({ ok: true, emAtendimento: prioridadeAtiva > 0, naFila: filaWAAlta.length, pendentes: d.agentePendentes || 0, proximoEnvio: d.agenteProximoEnvio || 0 });
    });
    return true;
  }
  if (request?.action === 'agent_read_chat' || request?.action === 'agent_set_labels') {
    naVezWA(() => agenteNaConversa(request, request.action === 'agent_read_chat' ? 'agent_read_chat_tab' : 'agent_set_labels_tab', sender.tab?.id || null))
      .then(result => sendResponse({ ok: true, ...result }))
      .catch(error => sendResponse({ ok: false, error: error.message }));
    return true;
  }
  if (request?.action === 'read_wa_labels') {
    readWhatsAppLabels(sender.tab?.id || null)
      .then(result => sendResponse({ ok: true, ...result }))
      .catch(error => sendResponse({ ok: false, error: error.message }));
    return true;
  }
  if (request?.action === 'debugger_set_files') {
    setFilesWithDebugger(sender.tab?.id, request.paths, request.kind, request.targetToken)
      .then(result => sendResponse(result))
      .catch(error => sendResponse({ ok: false, error: error.message }));
    return true;
  }
  const nativeActions = {
    native_pick_files: 'pick',
    native_read_file: 'read',
    native_prepare_files: 'prepare',
    native_attach_to_dialog: 'attach',
    native_activate_and_attach: 'activate_attach',
    native_press_enter: 'press_enter'
  };
  const nativeAction = nativeActions[request?.action];
  if (!nativeAction) return false;
  callNativeFileHost({ action: nativeAction, path: request.path || '', paths: request.paths || [], multiple: true })
    .then(result => sendResponse({ ok: true, ...result }))
    .catch(error => sendResponse({ ok: false, error: error.message }));
  return true;
});

// 1º contato automático (roda sozinho, com o Inmovya fechado)
importScripts("trava.js");
importScripts("agente-primeiro-contato.js");
importScripts("robo-anuncios.js");

// ---------- Manter acordadas as abas que trabalham sozinhas (Midrah, WhatsApp, Inmovya) ----------
// O Chrome "põe para dormir" (descarta) abas paradas para economizar memória; aí a captura do Midrah,
// o 1º contato e as esteiras param. Marcamos essas abas como "não descartar" e, se alguma já dormiu, acordamos.
const ABAS_ACORDADAS = ['https://crm.midrah.com.br/*', 'https://web.whatsapp.com/*', 'https://inmovya-main.vercel.app/*'];
async function manterAbasAcordadas() {
  try {
    const abas = await chrome.tabs.query({ url: ABAS_ACORDADAS });
    for (const t of abas) {
      if (t.autoDiscardable !== false) await chrome.tabs.update(t.id, { autoDiscardable: false }).catch(() => {});
      if (t.discarded) {
        console.log('[Inmovya] acordando aba que o Chrome pôs para dormir:', t.url);
        await chrome.tabs.reload(t.id).catch(() => {});
      } else if (/^https:\/\/crm\.midrah\.com\.br\//.test(t.url || '')) {
        chrome.tabs.sendMessage(t.id, { action: 'midrah_conferir' }).catch?.(() => {});
      }
    }
  } catch (e) { console.warn('[Inmovya] manter abas acordadas', e); }
}
chrome.alarms.get('manter_abas_acordadas', a => { if (!a) chrome.alarms.create('manter_abas_acordadas', { periodInMinutes: 1, delayInMinutes: 0.1 }); });
chrome.alarms.onAlarm.addListener(a => { if (a?.name === 'manter_abas_acordadas') manterAbasAcordadas(); });
chrome.tabs.onUpdated.addListener((_id, info, tab) => {
  if (info.status === 'complete' && tab?.url && /^https:\/\/(crm\.midrah\.com\.br|web\.whatsapp\.com|inmovya-main\.vercel\.app)\//.test(tab.url)) manterAbasAcordadas();
});
manterAbasAcordadas();
