(() => {
  const announceReady = () => window.dispatchEvent(new CustomEvent('INMOVYA_EXTENSION_READY', { detail: { version: chrome.runtime.getManifest().version } }));

  window.addEventListener('INMOVYA_CHECK_EXTENSION', announceReady);

  // 1º contato automático: o Inmovya entrega o token do agente para a extensão (que roda sozinha depois)
  window.addEventListener('INMOVYA_AGENTE_CONFIG', event => {
    const detail = event.detail || {};
    chrome.runtime.sendMessage({ action: 'agente_config', config: detail.config || {} }, response => {
      const error = chrome.runtime.lastError?.message;
      window.dispatchEvent(new CustomEvent('INMOVYA_AGENTE_CONFIG_RESULT', {
        detail: { token: detail.token, ok: !!response?.ok && !error, error: error || response?.error || '', ultimoEnvio: response?.ultimoEnvio || 0 }
      }));
    });
  });
  window.addEventListener('INMOVYA_OPEN_WHATSAPP', event => {
    const detail = event.detail || {};
    chrome.runtime.sendMessage({ action: 'campaign_send', ...detail }, response => {
      const error = chrome.runtime.lastError?.message;
      window.dispatchEvent(new CustomEvent('INMOVYA_WHATSAPP_RESULT', {
        detail: {
          token: detail.token,
          ok: !!response?.ok && !error,
          error: error || response?.error || '',
          semWhatsapp: !!response?.semWhatsapp
        }
      }));
    });
  });

  // Esteira "Só colar" em lote: cola a mensagem (sem enviar) na conversa de cada lead, uma atrás da outra
  window.addEventListener('INMOVYA_PASTE_BATCH', event => {
    const detail = event.detail || {};
    chrome.runtime.sendMessage({ action: 'paste_batch', items: detail.items || [] }, response => {
      const error = chrome.runtime.lastError?.message;
      window.dispatchEvent(new CustomEvent('INMOVYA_PASTE_BATCH_RESULT', {
        detail: { token: detail.token, ok: !!response?.ok && !error, results: response?.results || [], error: error || response?.error || '' }
      }));
    });
  });

  // Agente da esteira: ler conversa / trocar etiquetas de um contato
  window.addEventListener('INMOVYA_AGENT', event => {
    const detail = event.detail || {};
    const action = detail.op === 'batch' ? 'agent_batch' : detail.op === 'labels' ? 'agent_set_labels' : detail.op === 'save_label' ? 'agent_save_and_label' : 'agent_read_chat';
    chrome.runtime.sendMessage({ ...detail, action }, response => {
      const error = chrome.runtime.lastError?.message;
      window.dispatchEvent(new CustomEvent('INMOVYA_AGENT_RESULT', {
        detail: { ...(response || {}), token: detail.token, ok: !!response?.ok && !error, error: error || response?.error || '' }
      }));
    });
  });

  // Ferramentas do WhatsApp (Dinheiro na Mesa, Disparo): ligar/desligar pelo Inmovya
  window.addEventListener('INMOVYA_FERRAMENTAS', event => {
    const detail = event.detail || {};
    const msg = detail.ferramentas ? { action: 'ferramentas_set', ferramentas: detail.ferramentas } : { action: 'ferramentas_get' };
    chrome.runtime.sendMessage(msg, response => {
      const error = chrome.runtime.lastError?.message;
      window.dispatchEvent(new CustomEvent('INMOVYA_FERRAMENTAS_RESULT', {
        detail: { token: detail.token, ok: !!response?.ok && !error, ferramentas: response?.ferramentas || null, error: error || '' }
      }));
    });
  });

  // Cartão do lead no WhatsApp: o background pede, a página do Inmovya (PonteScale) faz com o seu login
  chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
    if (msg?.action === 'inmovya_ponte_pronta') { sendResponse({ ok: !!window.__inmovyaPonteOk }); return; }
    if (msg?.action !== 'inmovya_op_aba') return;
    const token = Math.random().toString(36).slice(2) + Date.now().toString(36);
    const fim = setTimeout(() => { window.removeEventListener('INMOVYA_SCALE_RESPOSTA', ouvir); sendResponse({ ok: false, erro: 'o Inmovya não respondeu (faça login nele e deixe a aba aberta)' }); }, 20000);
    function ouvir(ev) {
      const d = ev.detail || {};
      if (d.token !== token) return;
      clearTimeout(fim);
      window.removeEventListener('INMOVYA_SCALE_RESPOSTA', ouvir);
      sendResponse(d);
    }
    window.addEventListener('INMOVYA_SCALE_RESPOSTA', ouvir);
    window.dispatchEvent(new CustomEvent('INMOVYA_SCALE_PEDIDO', { detail: { token, op: msg.op, dados: msg.dados } }));
    return true;
  });
  window.addEventListener('INMOVYA_SCALE_PRONTA', () => { window.__inmovyaPonteOk = true; });

  // 1º contato: quais etiquetas do WhatsApp o lead recebe (por origem) — ler/gravar
  window.addEventListener('INMOVYA_ETIQUETAS_1C', event => {
    const detail = event.detail || {};
    const responder = (dados) => window.dispatchEvent(new CustomEvent('INMOVYA_ETIQUETAS_1C_RESULT', { detail: { token: detail.token, ...dados } }));
    try {
      chrome.runtime.sendMessage({ action: 'agente_etiquetas_cfg', cfg: detail.cfg || null }, response => {
        const error = chrome.runtime.lastError?.message;
        responder(error ? { ok: false, error } : response || { ok: false });
      });
    } catch (e) {
      responder({ ok: false, error: 'extensão recarregada: atualize a página' });
    }
  });

  // Agenda: abrir a conversa de um lead no WhatsApp Web que já está aberto (sem abrir outra aba)
  window.addEventListener('INMOVYA_ABRIR_CONVERSA', event => {
    const detail = event.detail || {};
    const responder = (dados) => window.dispatchEvent(new CustomEvent('INMOVYA_ABRIR_CONVERSA_RESULT', { detail: { token: detail.token, ...dados } }));
    try {
      chrome.runtime.sendMessage({ action: 'abrir_conversa', telefone: detail.telefone, texto: detail.texto || '' }, response => {
        const error = chrome.runtime.lastError?.message;
        responder(error ? { ok: false, erro: error } : response || { ok: false });
      });
    } catch (e) {
      responder({ ok: false, erro: 'extensão recarregada' });
    }
  });

  // Trava de engajamento: o Inmovya pergunta se pode enviar, registra envios/respostas, vê o status e testa
  const TRAVA_OPS = ['pode', 'registrar', 'resposta', 'status', 'retomar', 'cfg', 'alarme', 'teste'];
  window.addEventListener('INMOVYA_TRAVA', event => {
    const detail = event.detail || {};
    const responder = (dados) => window.dispatchEvent(new CustomEvent('INMOVYA_TRAVA_RESULT', { detail: { token: detail.token, ...dados } }));
    if (!TRAVA_OPS.includes(detail.op)) return responder({ ok: false, error: 'operação desconhecida' });
    try {
      chrome.runtime.sendMessage({ ...(detail.dados || {}), action: `trava_${detail.op}` }, response => {
        const error = chrome.runtime.lastError?.message;
        responder(error ? { ok: false, error } : response || { ok: false, error: 'sem resposta' });
      });
    } catch (e) {
      responder({ ok: false, error: 'A extensão foi recarregada. Atualize esta página (F5).' });
    }
  });

  // Respostas dos leads (WhatsApp → Inmovya): o lead sai da esteira na hora
  const entregarRespostasNaPagina = itens => {
    if (Array.isArray(itens) && itens.length) window.dispatchEvent(new CustomEvent('INMOVYA_RESPOSTAS', { detail: { itens } }));
  };
  chrome.runtime.onMessage.addListener(msg => {
    if (msg?.action === 'inmovya_respostas') entregarRespostasNaPagina(msg.itens);
  });
  const buscarRespostas = () =>
    chrome.runtime.sendMessage({ action: 'respostas_pendentes' }, r => {
      if (chrome.runtime.lastError) return;
      entregarRespostasNaPagina(r?.itens);
    });
  window.addEventListener('INMOVYA_RESPOSTAS_BUSCAR', buscarRespostas);
  // Etiquetas e contatos mudados no WhatsApp (inclusive pelo celular) → Inmovya
  const entregarMudancas = (itens, todas) => {
    if (Array.isArray(itens) && itens.length) window.dispatchEvent(new CustomEvent('INMOVYA_WA_MUDANCAS', { detail: { itens, todas: todas || [] } }));
  };
  chrome.runtime.onMessage.addListener(msg => {
    if (msg?.action === 'inmovya_wa_mudancas') entregarMudancas(msg.itens, msg.todas);
  });
  window.addEventListener('INMOVYA_WA_MUDANCAS_BUSCAR', () => {
    try {
      chrome.runtime.sendMessage({ action: 'wa_mudancas_pendentes' }, r => { if (!chrome.runtime.lastError) entregarMudancas(r?.itens, r?.todas); });
    } catch (_) { /* recarregada */ }
  });
  window.addEventListener('INMOVYA_WA_MUDANCAS_OK', event => {
    try { chrome.runtime.sendMessage({ action: 'wa_mudancas_ok', itens: event.detail?.itens || [] }, () => void chrome.runtime.lastError); } catch (_) { /* recarregada */ }
  });
  window.addEventListener('INMOVYA_RECARREGAR_EXTENSAO', () => {
    chrome.runtime.sendMessage({ action: 'recarregar_extensao' }, () => void chrome.runtime.lastError);
  });
  window.addEventListener('INMOVYA_TESTE_ABRIR', event => {
    const detail = event.detail || {};
    chrome.runtime.sendMessage({ action: 'teste_abrir', phone: detail.phone }, r => {
      window.dispatchEvent(new CustomEvent('INMOVYA_TESTE_ABRIR_RESULT', { detail: { token: detail.token, r: chrome.runtime.lastError ? { erro: chrome.runtime.lastError.message } : r } }));
    });
  });
  // O Plano: conversas do WhatsApp Web para o time de agentes (por telefone ou etiqueta)
  window.addEventListener('INMOVYA_LER_CONVERSAS', event => {
    const detail = event.detail || {};
    try {
      chrome.runtime.sendMessage({ action: 'ler_conversas', args: detail.args || {} }, response => {
        const error = chrome.runtime.lastError?.message || (!response?.ok && response?.error) || '';
        window.dispatchEvent(new CustomEvent('INMOVYA_LER_CONVERSAS_RESULT', {
          detail: { token: detail.token, ok: !!response?.ok && !error, conversas: response?.conversas || [], diag: response?.diag || null, error }
        }));
      });
    } catch (e) {
      window.dispatchEvent(new CustomEvent('INMOVYA_LER_CONVERSAS_RESULT', { detail: { token: detail.token, ok: false, conversas: [], error: 'extensão recarregada: atualize a página' } }));
    }
  });
  // Varredura: quem da esteira já respondeu (o WhatsApp Web aberto confere)
  window.addEventListener('INMOVYA_VARRER_RESPOSTAS', event => {
    const detail = event.detail || {};
    chrome.runtime.sendMessage({ action: 'varrer_respostas', itens: detail.itens || [], tipo: detail.tipo || 'resposta' }, response => {
      const error = chrome.runtime.lastError?.message || (!response?.ok && response?.error) || '';
      window.dispatchEvent(new CustomEvent('INMOVYA_VARRER_RESPOSTAS_RESULT', {
        detail: { token: detail.token, ok: !!response?.ok && !chrome.runtime.lastError, respondidos: response?.respondidos || [], error }
      }));
    });
  });
  window.addEventListener('INMOVYA_RESPOSTAS_OK', event => {
    chrome.runtime.sendMessage({ action: 'respostas_ok', telefones: event.detail?.telefones || [] }, () => void chrome.runtime.lastError);
  });

  // Prioridade: o Inmovya pergunta se o 1º contato está atendendo / tem lead novo esperando
  window.addEventListener('INMOVYA_PRIORIDADE', event => {
    const detail = event.detail || {};
    chrome.runtime.sendMessage({ action: 'prioridade_status' }, response => {
      const error = chrome.runtime.lastError?.message;
      window.dispatchEvent(new CustomEvent('INMOVYA_PRIORIDADE_RESULT', {
        detail: { ...(response || {}), token: detail.token, ok: !!response?.ok && !error, error: error || response?.error || '' }
      }));
    });
  });

  // Leitura das etiquetas do WhatsApp (o WhatsApp é a referência do Inmovya)
  window.addEventListener('INMOVYA_READ_WA_LABELS', event => {
    const detail = event.detail || {};
    chrome.runtime.sendMessage({ action: 'read_wa_labels' }, response => {
      const error = chrome.runtime.lastError?.message;
      window.dispatchEvent(new CustomEvent('INMOVYA_WA_LABELS_RESULT', {
        detail: {
          token: detail.token,
          ok: !!response?.ok && !error,
          labels: response?.labels || [],
          error: error || response?.error || ''
        }
      }));
    });
  });

  window.addEventListener('INMOVYA_PICK_CAMPAIGN_IMAGE', event => {
    const detail = event.detail || {};
    chrome.runtime.sendMessage({ action: 'campaign_pick_image', localId: detail.localId }, response => {
      const error = chrome.runtime.lastError?.message;
      window.dispatchEvent(new CustomEvent('INMOVYA_CAMPAIGN_IMAGE_RESULT', {
        detail: {
          token: detail.token,
          ok: !!response?.ok && !error,
          file: response?.file || null,
          error: error || response?.error || ''
        }
      }));
    });
  });

  // Inmovya lê as esteiras/etiquetas guardadas no Scale (para unificar no CRM)
  window.addEventListener('INMOVYA_SCALE_EXPORT', async event => {
    const detail = event.detail || {};
    try {
      const keys = ['replies', 'categories', 'settings', 'waLabels', 'leadCategoryAssignments', 'leadStageAssignments'];
      const data = await chrome.storage.local.get(keys);
      // anexos vão só com nome/tipo (sem o arquivo em si)
      if (Array.isArray(data.replies)) {
        data.replies = data.replies.map(reply => ({
          ...reply,
          attachments: (reply.attachments || []).map(att => ({ name: att.name, type: att.type }))
        }));
      }
      window.dispatchEvent(new CustomEvent('INMOVYA_SCALE_DATA', {
        detail: { token: detail.token, ok: true, json: JSON.stringify({ backupVersion: 2, data }) }
      }));
    } catch (error) {
      window.dispatchEvent(new CustomEvent('INMOVYA_SCALE_DATA', {
        detail: { token: detail.token, ok: false, error: error?.message || String(error) }
      }));
    }
  });

  announceReady();

  // ---------- Anexos das esteiras: arquivo ORIGINAL do computador (igual ao Scale, pelo aplicativo auxiliar) ----------
  window.addEventListener('INMOVYA_ESCOLHER_ORIGINAIS', event => {
    const d = event.detail || {};
    chrome.runtime.sendMessage({ action: 'native_pick_files' }, response => {
      const error = chrome.runtime.lastError?.message;
      window.dispatchEvent(new CustomEvent('INMOVYA_ESCOLHER_ORIGINAIS_RESULT', {
        detail: { token: d.token, ok: !!response?.ok && !error, error: error || response?.error || '', files: Array.isArray(response?.files) ? response.files : [] }
      }));
    });
  });

  // ---------- Anexos das esteiras: guardados NA EXTENSÃO (igual aos anexos do Scale) ----------
  // chrome.storage.local com "unlimitedStorage": o Chrome não apaga, mesmo com pouco espaço ou limpeza de site.
  const chaveAnexo = (id) => 'esteiraAnexo:' + id;
  const responderAnexo = (token, dados) => window.dispatchEvent(new CustomEvent('INMOVYA_ANEXO_RESULT', { detail: { token, ...dados } }));
  window.addEventListener('INMOVYA_ANEXO', async event => {
    const d = event.detail || {};
    try {
      if (d.op === 'guardar') {
        if (!d.id || !d.data) throw new Error('anexo sem conteúdo');
        await chrome.storage.local.set({ [chaveAnexo(d.id)]: { nome: d.nome || 'arquivo', tipo: d.tipo || '', data: d.data, em: Date.now() } });
        responderAnexo(d.token, { ok: true });
      } else if (d.op === 'ler') {
        const r = await chrome.storage.local.get(chaveAnexo(d.id));
        const a = r[chaveAnexo(d.id)];
        responderAnexo(d.token, a ? { ok: true, nome: a.nome, tipo: a.tipo, data: a.data } : { ok: false, faltando: true });
      } else if (d.op === 'tem') {
        const ids = Array.isArray(d.ids) ? d.ids : [];
        const r = ids.length ? await chrome.storage.local.get(ids.map(chaveAnexo)) : {};
        const tem = {};
        ids.forEach(id => { tem[id] = !!r[chaveAnexo(id)]; });
        responderAnexo(d.token, { ok: true, tem });
      } else if (d.op === 'apagar') {
        if (d.id) await chrome.storage.local.remove(chaveAnexo(d.id));
        responderAnexo(d.token, { ok: true });
      } else {
        responderAnexo(d.token, { ok: false, erro: 'operação desconhecida' });
      }
    } catch (e) {
      responderAnexo(d.token, { ok: false, erro: String(e?.message || e) });
    }
  });
})();
