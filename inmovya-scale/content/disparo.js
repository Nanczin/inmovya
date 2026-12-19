// disparo.js — DISPARO de WhatsApp do Inmovya Scale (dentro do WhatsApp Web).
// Lista por ETIQUETA do WhatsApp ou por PLANILHA (colar/CSV), mensagem com variações {Oi|Olá} e {{nome}},
// várias mensagens separadas por ===, anexos (PDF/imagem/vídeo) e proteção anti-bloqueio:
// intervalo aleatório entre envios, pausa a cada lote, limite por dia e
// "não mandar de novo para quem recebeu nos últimos N dias".
// Cada envio usa o mesmo envio das esteiras (janela pequena em segundo plano) e respeita a prioridade
// do 1º contato. O progresso fica guardado neste Chrome: dá para pausar, fechar e continuar depois.
window.IS = window.IS || {};

window.IS.Disparo = (() => {
  const CHAVE = 'disparoAtual';
  const CHAVE_ANEXOS = 'disparoAnexos';
  const CHAVE_HIST = 'disparoHistorico'; // telefone → quando recebeu o último disparo
  const CHAVE_HOJE = 'disparoHoje';
  const CHAVE_CFG = 'disparoConfig';
  const MAX_ANEXO_MB = 16;

  const CFG_PADRAO = {
    intervaloMin: 120, // segundos entre um contato e outro
    intervaloMax: 180,
    lote: 20, // a cada N envios...
    pausaLote: 15, // ...pausa N minutos
    limiteDia: 100,
    evitarDias: 7, // não manda para quem recebeu disparo nos últimos N dias (0 = desliga)
    maxPessoas: 0, // envia para no máximo N pessoas da lista (0 = todas)
    autoVariar: true, // cada envio sai diferente: sinônimos e pontuação sorteados
    tempoAuto: true, // tempo "humano": intervalo, tamanho do lote e pausas sorteados sozinhos
    semIntervalo: false, // sem espera entre um contato e outro (risco alto de bloqueio)
    // Antes de enviar para cada lead: salvar o contato (com o nome da lista) e pôr numa etiqueta
    prepSalvar: false,
    prepEtiqueta: '', // nome da etiqueta do WhatsApp ('' = não põe)
    // Trava de engajamento (termômetro de respostas deste disparo)
    trava: { ligada: true, verde: 40, amarelo: 20, cada: 10, janelaMin: 60 },
  };

  // tempo automático: nunca menos de 2 min entre envios
  const TEMPO_AUTO = { min: 120, max: 260, loteMin: 12, loteMax: 22, pausaMin: 10, pausaMax: 25 };

  const st = {
    aberto: false,
    tela: 'novo', // novo | rodando | fim
    fonte: 'etiqueta', // etiqueta | planilha
    etiquetas: undefined, // undefined = carregando · null = sem acesso
    marcadas: {},
    textoPlanilha: '',
    contatos: [], // lista montada antes de começar
    mensagem: '',
    anexos: [], // { id, name, type, size, data, legenda }
    cfg: { ...CFG_PADRAO },
    campanha: null,
    previa: '',
    ocupado: false,
    aviso: '',
    erro: '',
    espera: '', // texto do que está esperando (intervalo, pausa, horário…)
    hist: {}, // telefone -> quando recebeu o último disparo (últimos 120 dias)
    repetir: null, // quem já recebeu disparo: null (ainda não escolheu) | 'pular' | 'enviar'
    proximoEm: 0,
    trava: null, // status da trava de engajamento (vem do background)
    fatorTrava: 1,
  };
  let rodandoLoop = false;
  let seq = 0;

  // ---------- utilidades ----------
  const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const digitos = s => String(s || '').replace(/\D/g, '');
  const telInternacional = t => {
    let d = digitos(t);
    if (!d) return '';
    if (d.startsWith('00')) d = d.slice(2);
    if (!d.startsWith('55') && (d.length === 10 || d.length === 11)) d = '55' + d;
    return d.length >= 12 ? d : '';
  };
  const telBonito = t => {
    const d = telInternacional(t);
    if (d.startsWith('55') && (d.length === 12 || d.length === 13)) {
      const n = d.slice(4);
      return `(${d.slice(2, 4)}) ${n.length === 9 ? `${n.slice(0, 5)}-${n.slice(5)}` : `${n.slice(0, 4)}-${n.slice(4)}`}`;
    }
    return d ? `+${d}` : String(t || '');
  };
  const dormir = ms => new Promise(r => setTimeout(r, ms));
  const agenteNormDsp = s => String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').trim().toLowerCase();
  const hojeStr = () => new Date().toLocaleDateString('pt-BR');
  const uuid = () => (crypto.randomUUID ? crypto.randomUUID() : `${Date.now()}-${Math.random().toString(16).slice(2)}`);
  const sorteio = (a, b) => Math.round(Math.min(a, b) + Math.random() * Math.abs(b - a));
  const mmss = ms => {
    const s = Math.max(0, Math.round(ms / 1000));
    return s >= 3600 ? `${Math.floor(s / 3600)}h${String(Math.floor((s % 3600) / 60)).padStart(2, '0')}` : `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
  };
  const primeiroNome = nome => {
    const p = String(nome || '').replace(/[^\p{L}\s'-]/gu, ' ').trim().split(/\s+/)[0] || '';
    return p ? p[0].toUpperCase() + p.slice(1).toLowerCase() : '';
  };
  const saudacao = () => {
    const h = new Date().getHours();
    return h < 12 ? 'Bom dia' : h < 18 ? 'Boa tarde' : 'Boa noite';
  };

  // ---------- SPINTAX AVANÇADO ----------
  // {Oi|Olá|Oii}        sorteia uma opção (aceita um dentro do outro)
  // {Oi|Olá||}          opção vazia = às vezes não aparece nada
  // {Oi::3|Olá}         peso: "Oi" sai 3x mais que "Olá"
  // {?texto}            aparece em metade dos envios
  // {~frase A|frase B}  todas, em ordem embaralhada (separadas por espaço)
  // {+a|b|c}            todas, embaralhadas, em forma de lista: "b, c e a"
  // {2:a|b|c|d}         escolhe 2 diferentes, em lista: "d e a"
  // {@ola=Oi|Olá} ... {@ola}   sorteia uma vez e repete a MESMA escolha onde aparecer {@ola}
  // {{variáveis}} ficam protegidas. marcar=true: o sorteado fica entre \u0002 e \u0003 (para a prévia)
  const SPIN_MODELOS = [
    ['{Oi|Olá|Oii}', 'sorteia uma opção'],
    ['{Oi::3|Olá}', 'peso: "Oi" sai 3 vezes mais que "Olá"'],
    ['{ 😊| 🙂|}', 'opção vazia: às vezes não aparece nada'],
    ['{?Tudo bem? }', 'aparece em metade dos envios'],
    ['{~Frase A.|Frase B.|Frase C.}', 'todas as frases, em ordem diferente para cada um'],
    ['{+lazer completo|metrô perto|varanda gourmet}', 'todas, embaralhadas em lista: "metrô perto, varanda gourmet e lazer completo"'],
    ['{2:lazer completo|metrô perto|varanda|vaga}', 'escolhe 2 diferentes, em lista'],
    ['{@ola=Oi|Olá}', 'sorteia uma vez e guarda...'],
    ['{@ola}', '...e repete a mesma escolha onde aparecer'],
  ];
  const embaralhar = arr => { const a = [...arr]; for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; } return a; };
  const emLista = arr => (arr.length <= 1 ? arr.join('') : `${arr.slice(0, -1).join(', ')} e ${arr[arr.length - 1]}`);
  function opcoesComPeso(dentro) {
    return dentro.split('|').map(o => {
      const m = o.match(/^([\s\S]*?)::(\d{1,3})$/);
      return m ? { t: m[1], p: Math.max(0, Number(m[2])) } : { t: o, p: 1 };
    });
  }
  function sortearPeso(ops) {
    const total = ops.reduce((x, o) => x + o.p, 0);
    if (total <= 0) return ops[0]?.t ?? '';
    let r = Math.random() * total;
    for (const o of ops) { if ((r -= o.p) < 0) return o.t; }
    return ops[ops.length - 1].t;
  }
  function resolverGrupo(dentro, memo) {
    let m;
    if ((m = dentro.match(/^@([\wÀ-ÿ]+)=([\s\S]*)$/))) { const v = sortearPeso(opcoesComPeso(m[2])); memo[m[1].toLowerCase()] = v; return { v, variou: true }; }
    if ((m = dentro.match(/^@([\wÀ-ÿ]+)$/))) return { v: memo[m[1].toLowerCase()] ?? '', variou: false };
    if (dentro.startsWith('?')) { const sim = Math.random() < 0.5; return { v: sim ? dentro.slice(1) : '', variou: true }; }
    if (dentro.startsWith('~')) return { v: embaralhar(dentro.slice(1).split('|').map(x => x.trim()).filter(Boolean)).join(' '), variou: true };
    if (dentro.startsWith('+')) return { v: emLista(embaralhar(dentro.slice(1).split('|').map(x => x.trim()).filter(Boolean))), variou: true };
    if ((m = dentro.match(/^(\d{1,2}):(?!\d)([\s\S]*)$/))) {
      const itens = m[2].split('|').map(x => x.trim()).filter(Boolean);
      return { v: emLista(embaralhar(itens).slice(0, Math.min(itens.length, Number(m[1]) || 1))), variou: true };
    }
    const ops = opcoesComPeso(dentro);
    return { v: sortearPeso(ops), variou: ops.length > 1 };
  }
  function spin(texto, marcar = false) {
    const vars = [];
    let t = String(texto || '').replace(/\{\{[^{}]*\}\}/g, m => `\u0000${vars.push(m) - 1}\u0000`);
    const memo = {};
    // as definições {@x=...} são resolvidas antes das repetições {@x}, na ordem em que aparecem
    for (let i = 0; i < 30; i++) {
      const antes = t;
      t = t.replace(/\{([^{}]*)\}/g, (inteiro, dentro) => {
        if (/^@[\wÀ-ÿ]+$/.test(dentro) && !(dentro.slice(1).toLowerCase() in memo)) return inteiro; // espera a definição
        const { v, variou } = resolverGrupo(dentro, memo);
        return marcar && variou ? `\u0002${v.replace(/[\u0002\u0003]/g, '')}\u0003` : v;
      });
      if (t === antes) break;
    }
    t = t.replace(/\{@[\wÀ-ÿ]+\}/g, ''); // repetição sem definição: some
    return t.replace(/\u0000(\d+)\u0000/g, (_, i) => vars[+i])
      .replace(/\u0002\u0003/g, '')
      .replace(/[ \t]{2,}/g, ' ') // opção vazia não deixa espaço duplo
      .replace(/ +([,.!?])/g, '$1');
  }
  // erros comuns de escrita do spintax (para avisar antes de enviar)
  function problemasSpintax(texto) {
    const t = String(texto || '').replace(/\{\{[^{}]*\}\}/g, '');
    let nivel = 0;
    for (const ch of t) {
      if (ch === '{') nivel++;
      else if (ch === '}') { nivel--; if (nivel < 0) return 'tem uma } sobrando (fechou sem abrir)'; }
    }
    if (nivel > 0) return `tem ${nivel} { sem fechar`;
    const defs = new Set((t.match(/\{@([\wÀ-ÿ]+)=/g) || []).map(x => x.slice(2, -1).toLowerCase()));
    const sem = (t.match(/\{@([\wÀ-ÿ]+)\}/g) || []).map(x => x.slice(2, -1)).filter(x => !defs.has(x.toLowerCase()));
    if (sem.length) return `{@${sem[0]}} é usado mas não foi definido (escreva antes {@${sem[0]}=opção 1|opção 2})`;
    return '';
  }
  // ---------- gerador automático de variações (sinônimos em português) ----------
  // cada grupo: palavras/expressões que podem trocar de lugar sem mudar o sentido
  const SINONIMOS = [
    ['oi', 'olá', 'oii', 'opa'],
    ['tudo bem', 'tudo bom', 'tudo certo', 'como vai'],
    ['bom dia', 'ótimo dia'],
    ['boa tarde', 'ótima tarde'],
    ['boa noite', 'ótima noite'],
    ['separei', 'selecionei', 'reservei'],
    ['oportunidade', 'opção'],
    ['excelente', 'espetacular', 'sensacional'],
    ['ótima', 'excelente', 'muito boa'],
    ['ótimo', 'excelente', 'muito bom'],
    ['incrível', 'espetacular', 'sensacional'],
    ['imperdível', 'muito vantajosa', 'que vale a pena'],
    ['gostaria', 'queria'],
    ['posso te enviar', 'posso te mandar', 'te envio'],
    ['posso te mostrar', 'posso te apresentar'],
    ['te mostrar', 'te apresentar'],
    ['enviar', 'mandar'],
    ['envio', 'mando'],
    ['mais informações', 'mais detalhes'],
    ['informações', 'detalhes'],
    ['agora', 'neste momento'],
    ['hoje', 'ainda hoje'],
    ['rapidinho', 'rapidamente'],
    ['me avisa', 'me fala', 'me diz'],
    ['me chama', 'me dá um toque', 'me responde'],
    ['fico à disposição', 'estou à disposição', 'qualquer dúvida, é só chamar'],
    ['obrigado', 'valeu', 'agradeço'],
    ['abraço', 'abraços', 'um abraço'],
    ['interessado', 'com interesse'],
    ['investimento', 'negócio'],
    ['localização', 'região'],
    ['lançamento', 'novo empreendimento'],
    ['apartamento', 'apto', 'imóvel'],
    ['condições', 'facilidades'],
    ['parcelas', 'prestações'],
    ['visitar', 'conhecer'],
    ['podemos', 'a gente pode'],
    ['conversar', 'bater um papo', 'falar'],
    ['aproveitar', 'garantir'],
    ['últimas unidades', 'poucas unidades'],
    ['lembrei de você', 'pensei em você'],
    ['faz sentido', 'te interessa'],
    ['quer', 'deseja'],
    ['muito', 'bastante'],
    ['porque', 'pois'],
    ['então', 'aí'],
    ['empreendimento', 'projeto'],
    ['rentabilidade', 'retorno'],
    ['valorização', 'potencial de valorização'],
    ['perto', 'próximo'],
    ['dá uma olhada', 'veja', 'confere'],
    ['me conta', 'me diz'],
    ['novidade', 'notícia'],
    ['vale a pena', 'compensa'],
    ['consegue', 'pode'],
    ['seria ótimo', 'seria muito bom'],
    ['agendar', 'marcar'],
    ['horário', 'momento'],
    ['rápido', 'breve'],
    ['tem interesse', 'faz sentido para você'],
    ['passando para', 'vim'],
    ['com certeza', 'certamente'],
  ];
  const semAcento = t => t.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
  const LETRA = 'A-Za-zÀ-ÖØ-öø-ÿ';
  function mesmaCaixa(modelo, palavra) {
    if (modelo === modelo.toUpperCase() && modelo.length > 1) return palavra.toUpperCase();
    if (modelo[0] === modelo[0].toUpperCase()) return palavra[0].toUpperCase() + palavra.slice(1);
    return palavra;
  }
  /** Transforma o texto em spintax: "Oi, separei uma oportunidade" → "{Oi|Olá|Oii}, {separei|selecionei} uma {oportunidade|opção}". */
  function gerarSpintax(texto) {
    // protege o que já é variação {a|b} e as variáveis {{nome}}
    const guardados = [];
    const guardar = m => `\u0001${guardados.push(m) - 1}\u0001`;
    let t = String(texto || '').replace(/\{\{[^{}]*\}\}/g, guardar);
    for (let i = 0; i < 5; i++) t = t.replace(/\{[^{}]*\}/g, guardar);
    // expressões mais longas primeiro, para "tudo bem" não virar só "tudo"
    const itens = [];
    SINONIMOS.forEach(g => g.forEach(p => itens.push({ p, g })));
    itens.sort((a, b) => b.p.length - a.p.length);
    for (const { p, g } of itens) {
      const re = new RegExp(`(^|[^${LETRA}\u0001])(${p.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')})(?=$|[^${LETRA}\u0001])`, 'gi');
      t = t.replace(re, (_, antes, achado) => {
        const ops = [achado, ...g.filter(x => semAcento(x) !== semAcento(achado)).map(x => mesmaCaixa(achado, x))];
        return antes + guardar(`{${ops.join('|')}}`);
      });
    }
    return t.replace(/\u0001(\d+)\u0001/g, (_, i) => guardados[+i]).replace(/\u0001(\d+)\u0001/g, (_, i) => guardados[+i]);
  }
  /** Toques finais sorteados em cada envio: pontuação. */
  function variarDetalhes(texto, marcar = false) {
    const partes = texto.split(/(^\s*===\s*$)/m);
    return partes.map(p => {
      if (/^\s*===\s*$/.test(p)) return p;
      let x = p;
      // "!" às vezes vira "." ou "!!"
      x = x.replace(/!(?=[\s\u0002\u0003]|$)/g, () => { const r = Math.random(); const t = r < 0.2 ? '.' : r < 0.32 ? '!!' : '!'; return marcar && t !== '!' ? `\u0002${t}\u0003` : t; });
      return x;
    }).join('');
  }

  function combinacoes(texto) {
    const fat = n => { let r = 1; for (let i = 2; i <= n; i++) r *= i; return r; };
    let total = 1;
    let t = String(texto || '').replace(/\{\{[^{}]*\}\}/g, '');
    for (let i = 0; i < 30; i++) {
      const antes = t;
      t = t.replace(/\{([^{}]*)\}/g, (_, d) => {
        let n = 1, m;
        if (/^@[\wÀ-ÿ]+$/.test(d)) n = 1;
        else if ((m = d.match(/^@[\wÀ-ÿ]+=([\s\S]*)$/))) n = m[1].split('|').length;
        else if (d.startsWith('?')) n = 2;
        else if (d.startsWith('~') || d.startsWith('+')) n = fat(d.slice(1).split('|').filter(x => x.trim()).length);
        else if ((m = d.match(/^(\d{1,2}):(?!\d)([\s\S]*)$/))) { const k = m[2].split('|').filter(x => x.trim()).length; const q = Math.min(k, Number(m[1]) || 1); n = fat(k) / fat(k - q); }
        else n = d.split('|').length;
        total *= Math.max(1, n);
        return 'x';
      });
      if (t === antes) break;
    }
    return Math.min(total, 1e15);
  }
  const hashTexto = t => { let h = 5381; const x = String(t || '').replace(/\s+/g, ' ').trim().toLowerCase(); for (let i = 0; i < x.length; i++) h = ((h << 5) + h + x.charCodeAt(i)) | 0; return h; };
  const tirarMarcas = t => String(t || '').replace(/[\u0002\u0003]/g, '');
  const marcasHtml = t => esc(t).replace(/\u0002/g, '<mark>').replace(/\u0003/g, '</mark>');
  function montarTexto(modelo, contato, auto = false, marcar = false) {
    const nome = primeiroNome(contato.nome);
    const base = auto ? gerarSpintax(modelo) : modelo;
    const sorteado = auto ? variarDetalhes(spin(base, marcar), marcar) : spin(base, marcar);
    return sorteado
      .replace(/\{\{\s*nome\s*\}\}/gi, nome)
      .replace(/\{\{\s*nome_completo\s*\}\}/gi, String(contato.nome || '').trim() || nome)
      .replace(/\{\{\s*telefone\s*\}\}/gi, telBonito(contato.telefone || ''))
      // colunas da planilha: {{empreendimento}}, {{cidade}}… (em branco se a pessoa não tiver)
      .replace(/\{\{\s*([a-z0-9_]+)\s*\}\}/gi, (m, k) => (k.toLowerCase() === 'saudacao' ? m : String(contato.campos?.[k.toLowerCase()] ?? '').trim()))
      .replace(/\{\{\s*saudacao\s*\}\}/gi, (m, pos, tudo) => (/^[\s\u0002\u0003]*$|[.!?\n][\s\u0002\u0003]*$/.test(tudo.slice(0, pos)) ? saudacao() : saudacao().toLowerCase()))
      .replace(/\s+([,.!?])/g, '$1') // "Oi , tudo bem" quando não tem nome
      .replace(/^[,\s]+/, '');
  }

  // ---------- memória do WhatsApp (mesma ponte do Dinheiro na Mesa: dnm-store.js) ----------
  function loja(op, args = {}, timeout = 8000) {
    return new Promise(resolve => {
      const id = `dsp${Date.now()}_${++seq}`;
      const fim = setTimeout(() => { window.removeEventListener('message', ouvir); resolve({ ok: false, erro: 'sem resposta' }); }, timeout);
      function ouvir(ev) {
        if (ev.source !== window || !ev.data || ev.data.__isDnm !== 'resposta' || ev.data.id !== id) return;
        clearTimeout(fim);
        window.removeEventListener('message', ouvir);
        resolve(ev.data);
      }
      window.addEventListener('message', ouvir);
      window.postMessage({ __isDnm: 'pedido', id, op, args }, '*');
    });
  }

  // ---------- guardar / carregar ----------
  const salvarCampanha = () => chrome.storage.local.set({ [CHAVE]: st.campanha }).catch(() => {});
  async function carregar() {
    try {
      const r = await chrome.storage.local.get([CHAVE, CHAVE_ANEXOS, CHAVE_CFG, CHAVE_HIST]);
      st.campanha = r[CHAVE] || null;
      st.hist = r[CHAVE_HIST] || {};
      if (r[CHAVE_CFG]) st.cfg = { ...CFG_PADRAO, ...r[CHAVE_CFG] };
      if (st.campanha) {
        st.anexos = (r[CHAVE_ANEXOS] || []).map(x => { const y = { ...x }; delete y.legenda; return y; });
        // a página foi recarregada no meio: fica pausado até você continuar
        if (st.campanha.status === 'rodando' && !rodandoLoop) st.campanha.status = 'pausado';
        st.tela = st.campanha.status === 'concluido' ? 'fim' : 'rodando';
      }
    } catch (_) { /* sem armazenamento */ }
  }
  async function contadorHoje() {
    const r = (await chrome.storage.local.get(CHAVE_HOJE).catch(() => ({})))[CHAVE_HOJE];
    return r && r.dia === hojeStr() ? r.n : 0;
  }
  async function somarHoje() {
    const n = (await contadorHoje()) + 1;
    await chrome.storage.local.set({ [CHAVE_HOJE]: { dia: hojeStr(), n } }).catch(() => {});
    return n;
  }
  async function historico() {
    return (await chrome.storage.local.get(CHAVE_HIST).catch(() => ({})))[CHAVE_HIST] || {};
  }
  async function marcarHistorico(tel) {
    const h = await historico();
    h[tel] = Date.now();
    st.hist = h;
    // guarda só os últimos 120 dias
    const corte = Date.now() - 120 * 864e5;
    for (const k of Object.keys(h)) if (h[k] < corte) delete h[k];
    await chrome.storage.local.set({ [CHAVE_HIST]: h }).catch(() => {});
  }

  const quandoFoi = ts => {
    const d = new Date(ts);
    const hoje = new Date();
    const ontem = new Date(Date.now() - 864e5);
    const hora = d.toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' });
    if (d.toDateString() === hoje.toDateString()) return `hoje às ${hora}`;
    if (d.toDateString() === ontem.toDateString()) return `ontem às ${hora}`;
    return `${d.toLocaleDateString('pt-BR', { day: '2-digit', month: '2-digit' })} às ${hora}`;
  };
  // quem desta lista já recebeu disparo antes
  const jaReceberam = () => st.contatos.filter(c => st.hist[c.telefone]).map(c => ({ ...c, quando: st.hist[c.telefone] }));
  async function novaLista() {
    st.hist = await historico();
    st.repetir = null;
  }

  // ---------- montar a lista ----------
  async function listarEtiquetas() {
    const r = await loja('etiquetas');
    st.etiquetas = r.ok && Array.isArray(r.dados) ? r.dados.sort((a, b) => a.nome.localeCompare(b.nome, 'pt-BR')) : null;
    render();
  }

  function deduplicar(lista) {
    const vistos = new Set();
    const out = [];
    let semNumero = 0;
    for (const c of lista) {
      const tel = telInternacional(c.telefone);
      if (!tel) { semNumero++; continue; }
      if (vistos.has(tel)) continue;
      vistos.add(tel);
      out.push({ nome: String(c.nome || '').trim(), telefone: tel, ...(c.campos ? { campos: c.campos } : {}) });
    }
    return { contatos: out, semNumero };
  }

  async function carregarDasEtiquetas() {
    const ids = Object.keys(st.marcadas).filter(k => st.marcadas[k]);
    if (!ids.length) { st.erro = 'Marque pelo menos uma etiqueta.'; return render(); }
    st.ocupado = true; st.erro = ''; st.aviso = ''; render();
    try {
      const todos = [];
      for (const id of ids) {
        const r = await loja('contatos', { labelId: id }, 20000);
        if (r.ok && Array.isArray(r.dados)) todos.push(...r.dados);
      }
      const { contatos, semNumero } = deduplicar(todos);
      st.contatos = contatos;
      await novaLista();
      const nomes = (st.etiquetas || []).filter(e => st.marcadas[e.id]).map(e => e.nome).join(', ');
      st.aviso = `${contatos.length} contato(s) de ${nomes}.${semNumero ? ` ${semNumero} sem número visível ficaram de fora.` : ''}`;
    } catch (e) {
      st.erro = e.message || String(e);
    } finally {
      st.ocupado = false;
      render();
    }
  }

  // ---------- planilha: lê as colunas, acha telefone e nome e transforma o resto em variáveis ----------
  const pareceTelefone = v => { const d = digitos(v); return d.length >= 10 && d.length <= 15 && /^[\d\s()+.\-]+$/.test(String(v).trim()); };
  const slugBase = t => String(t || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '');
  const slug = t => { const k = slugBase(t); return k === 'e_mail' ? 'email' : k; };
  /** Texto (colado ou do arquivo) → linhas e colunas. Entende aspas do CSV e escolhe o separador (TAB ; , |). */
  function lerTabela(texto) {
    const t = String(texto || '').replace(/\r\n?/g, '\n');
    const amostra = t.split('\n').slice(0, 20).join('\n');
    const conta = c => (amostra.match(new RegExp(c === '|' ? '\\|' : c, 'g')) || []).length;
    const sep = ['\t', ';', ',', '|'].map(c => [c, conta(c)]).sort((a, b) => b[1] - a[1])[0];
    const delim = sep && sep[1] > 0 ? sep[0] : '\t';
    const linhas = [];
    let linha = [], campo = '', aspas = false;
    for (let i = 0; i < t.length; i++) {
      const ch = t[i];
      if (aspas) {
        if (ch === '"' && t[i + 1] === '"') { campo += '"'; i++; }
        else if (ch === '"') aspas = false;
        else campo += ch;
      } else if (ch === '"' && campo === '') aspas = true;
      else if (ch === delim) { linha.push(campo.trim()); campo = ''; }
      else if (ch === '\n') { linha.push(campo.trim()); linhas.push(linha); linha = []; campo = ''; }
      else campo += ch;
    }
    if (campo || linha.length) { linha.push(campo.trim()); linhas.push(linha); }
    return linhas.filter(l => l.some(c => c));
  }
  /** Descobre cabeçalho, coluna do telefone, coluna do nome e as variáveis das outras colunas. */
  function analisarTabela(linhas) {
    const nCol = Math.max(0, ...linhas.map(l => l.length));
    const primeira = linhas[0] || [];
    const temCabecalho = primeira.length > 0 && !primeira.some(pareceTelefone) && primeira.some(c => /[a-zà-ú]/i.test(c));
    const dados = temCabecalho ? linhas.slice(1) : linhas;
    const titulos = Array.from({ length: nCol }, (_, k) => (temCabecalho ? primeira[k] || '' : '') || `Coluna ${k + 1}`);
    const proporcao = (k, teste) => { const v = dados.map(l => l[k] || '').filter(Boolean); return v.length ? v.filter(teste).length / v.length : 0; };
    let colTel = titulos.findIndex(t => /tel|fone|cel|whats|phone|n[uú]mero/i.test(t) && proporcao(titulos.indexOf(t), pareceTelefone) > 0.3);
    if (colTel < 0) {
      let melhor = -1, nota = 0;
      for (let k = 0; k < nCol; k++) { const p = proporcao(k, pareceTelefone); if (p > nota) { nota = p; melhor = k; } }
      colTel = nota >= 0.3 ? melhor : -1;
    }
    const ehTexto = v => /[a-zà-ú]/i.test(v) && !/@/.test(v);
    let colNome = titulos.findIndex((t, k) => k !== colTel && /^(nome|name|cliente|lead|contato|primeiro nome)/i.test(t.trim()));
    if (colNome < 0) colNome = titulos.findIndex((t, k) => k !== colTel && proporcao(k, ehTexto) > 0.6);
    const usadas = new Set();
    const colunas = titulos.map((titulo, k) => {
      let chave = k === colNome ? 'nome' : k === colTel ? 'telefone' : slug(titulo) || `coluna_${k + 1}`;
      if (['saudacao', 'nome_completo'].includes(chave)) chave = `${chave}_planilha`;
      while (usadas.has(chave)) chave += '_2';
      usadas.add(chave);
      return { idx: k, titulo, chave };
    });
    return { temCabecalho, colTel, colNome, colunas, dados };
  }
  function analisarColunas(a) {
    const usadas = new Set();
    const colunas = a.colunas.map(c => {
      let chave = c.idx === a.colNome ? 'nome' : c.idx === a.colTel ? 'telefone' : slug(c.titulo) || `coluna_${c.idx + 1}`;
      if (['nome', 'telefone', 'saudacao', 'nome_completo'].includes(chave) && c.idx !== a.colNome && c.idx !== a.colTel) chave = `${chave}_planilha`;
      while (usadas.has(chave)) chave += '_2';
      usadas.add(chave);
      return { ...c, chave };
    });
    return { colunas };
  }
  function contatosDaTabela(a) {
    if (a.colTel < 0) return [];
    return a.dados.map(l => {
      const campos = {};
      a.colunas.forEach(c => { if (c.idx !== a.colTel && c.idx !== a.colNome) campos[c.chave] = l[c.idx] || ''; });
      return { nome: a.colNome >= 0 ? l[a.colNome] || '' : '', telefone: l[a.colTel] || '', campos };
    }).filter(c => pareceTelefone(c.telefone));
  }
  // variáveis que a lista carregada tem (para mostrar e para avisar das que não existem)
  const variaveisDaLista = () => {
    const ks = new Set();
    st.contatos.forEach(c => Object.keys(c.campos || {}).forEach(k => ks.add(k)));
    return Array.from(ks);
  };
  const VARIAVEIS_FIXAS = ['nome', 'nome_completo', 'saudacao', 'telefone'];
  const variaveisDesconhecidas = texto => {
    const conhecidas = new Set([...VARIAVEIS_FIXAS, ...variaveisDaLista()]);
    return Array.from(new Set((String(texto || '').match(/\{\{\s*([a-z0-9_]+)\s*\}\}/gi) || []).map(m => m.replace(/[{}\s]/g, '').toLowerCase()))).filter(k => !conhecidas.has(k));
  };

  async function carregarDaPlanilha(manterMapa = false) {
    const analise = analisarTabela(lerTabela(st.textoPlanilha));
    // você pode trocar qual coluna é o telefone/nome; aí refaz com a sua escolha
    if (manterMapa && st.mapa) {
      analise.colTel = st.mapa.colTel;
      analise.colNome = st.mapa.colNome;
      Object.assign(analise, analisarColunas(analise));
    }
    st.mapa = { colTel: analise.colTel, colNome: analise.colNome, colunas: analise.colunas, temCabecalho: analise.temCabecalho };
    const bruto = contatosDaTabela(analise);
    const { contatos, semNumero } = deduplicar(bruto);
    st.contatos = contatos;
    await novaLista();
    st.erro = contatos.length ? '' : analise.colTel < 0 ? 'Não achei a coluna do telefone. Confira o arquivo ou escolha a coluna abaixo.' : 'Não achei nenhum telefone válido na coluna escolhida.';
    st.aviso = contatos.length ? `${contatos.length} contato(s) da planilha.${semNumero ? ` ${semNumero} número(s) inválido(s) ficaram de fora.` : ''}` : '';
    render();
  }

  // ---------- anexos ----------
  function escolherAnexos() {
    const input = document.createElement('input');
    input.type = 'file';
    input.multiple = true;
    input.accept = '.pdf,.jpg,.jpeg,.png,.webp,.mp4,application/pdf,image/*,video/mp4';
    input.style.display = 'none';
    input.addEventListener('change', async () => {
      const files = Array.from(input.files || []);
      input.remove();
      for (const f of files) {
        if (f.size > MAX_ANEXO_MB * 1024 * 1024) { st.erro = `${f.name} tem mais de ${MAX_ANEXO_MB} MB.`; continue; }
        const data = await new Promise((ok, falha) => {
          const r = new FileReader();
          r.onload = () => ok(r.result);
          r.onerror = () => falha(r.error);
          r.readAsDataURL(f);
        }).catch(() => null);
        if (!data) { st.erro = `Não consegui ler ${f.name}.`; continue; }
        st.anexos.push({ id: uuid(), name: f.name, type: f.type || 'application/octet-stream', size: f.size, data });
      }
      st.aviso = files.length ? `${files.length} arquivo(s) anexado(s).` : '';
      render();
    });
    document.body.appendChild(input);
    input.click();
  }
  function lerCsv() {
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = '.xlsx,.xlsm,.xls,.ods,.csv,.tsv,.txt,.vcf,.json,text/csv,text/plain,text/vcard,application/json,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet,application/vnd.oasis.opendocument.spreadsheet';
    input.style.display = 'none';
    input.addEventListener('change', async () => {
      const f = input.files && input.files[0];
      input.remove();
      if (!f) return;
      try {
        st.textoPlanilha = window.IS?.lerArquivoContatos ? await window.IS.lerArquivoContatos(f) : await f.text();
      } catch (e) {
        st.erro = `Não consegui ler ${f.name}: ${e.message || e}`;
        return render();
      }
      carregarDaPlanilha();
    });
    document.body.appendChild(input);
    input.click();
  }

  // ---------- rodar ----------
  // espera mostrando a contagem; para na hora se você pausar/parar
  async function esperar(ms, texto) {
    const fim = Date.now() + ms;
    st.proximoEm = fim;
    st.espera = texto;
    while (Date.now() < fim) {
      if (!st.campanha || st.campanha.status !== 'rodando') break;
      atualizarContagem();
      await dormir(1000);
    }
    st.espera = '';
    st.proximoEm = 0;
  }

  function montarEnvio(contato) {
    const partes = String(st.campanha.mensagem || '');
    const auto = !!st.campanha.cfg?.autoVariar;
    // nunca o mesmo texto para duas pessoas desta lista (sorteia de novo até 15 vezes)
    const usados = (st.campanha.textosUsados ||= []);
    let marcado = montarTexto(partes, contato, auto, true);
    for (let i = 0; i < 15 && usados.includes(hashTexto(tirarMarcas(marcado))); i++) marcado = montarTexto(partes, contato, auto, true);
    usados.push(hashTexto(tirarMarcas(marcado)));
    if (usados.length > 2000) usados.splice(0, usados.length - 2000);
    const texto = tirarMarcas(marcado);
    const nPartes = texto.split(/^\s*===\s*$/m).length;
    const ultimaParte = (texto.split(/^\s*===\s*$/m).pop() || '').trim();
    let legendaUsada = false;
    const usaMensagem = (a) => {
      // imagem sem legenda própria leva o texto da mensagem como legenda (padrão), a não ser que você desmarque
      if (legendaUsada || !ultimaParte || ultimaParte.length > 1000) return false;
      if (String(a.legendaTexto || '').trim() || a.semLegenda || !(a.type || '').startsWith('image/')) return false;
      legendaUsada = true;
      return true;
    };
    const anexos = (st.anexos || []).map(a => ({
      id: a.id,
      name: a.name,
      type: a.type,
      size: a.size,
      data: a.data,
      messageIndex: nPartes - 1, // depois da última mensagem
      // legenda própria do anexo (aceita {{nome}} e variações); senão, opção de usar o texto da mensagem
      // spintax/variação sempre ligada na legenda (independe da opção da mensagem)
      captionMarcada: String(a.legendaTexto || '').trim() ? montarTexto(a.legendaTexto, contato, true, true) : '',
      useCaption: usaMensagem(a),
    }));
    // o que este contato recebeu (com o que variou marcado), para você conferir depois
    const legendas = anexos.filter(x => x.captionMarcada).map(x => `📎 ${x.name}: ${x.captionMarcada}`);
    const registro = [marcado, ...legendas].filter(Boolean).join('\n');
    anexos.forEach(x => { x.caption = tirarMarcas(x.captionMarcada); delete x.captionMarcada; });
    return { texto, anexos, registro };
  }

  // aviso do WhatsApp de número inválido / sem WhatsApp
  // aviso do WhatsApp de número inexistente: só a frase exata e só em janela visível
  // (o texto solto "inválido" aparece em outras janelas do WhatsApp)
  const RX_SEM_WHATS = /(compartilhad[oa][^.]{0,60}inv[aá]lid|shared via url is invalid|n[aã]o est[aá] no whatsapp|isn.t on whatsapp|is not on whatsapp)/i;
  const dialogosVisiveis = () => Array.from(document.querySelectorAll('[role="dialog"], [data-animate-modal-popup="true"]')).filter(el => el.getClientRects().length > 0);
  function numeroInvalidoNaTela() {
    return dialogosVisiveis().some(el => RX_SEM_WHATS.test(el.innerText || el.textContent || ''));
  }
  function fecharDialogo() {
    const d = document.querySelector('[role="dialog"], [data-animate-modal-popup="true"]');
    const b = d && Array.from(d.querySelectorAll('button')).find(x => /ok|fechar|entendi/i.test(x.innerText || ''));
    if (b) b.click();
    else document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
  }
  // espera a conversa certa (mesmo telefone) ficar aberta e pronta nesta aba
  async function conferirAberta(telefone, ms) {
    const alvo = digitos(telefone).slice(-8);
    const fim = Date.now() + ms;
    while (Date.now() < fim) {
      if (numeroInvalidoNaTela()) return 'invalido';
      const r = await loja('ativa', {}, 3000);
      const t = r?.dados?.telefone;
      if (t && digitos(t).slice(-8) === alvo && window.IS?.WhatsAppDOM?.findMessageInput?.()) return true;
      await dormir(400);
    }
    return false;
  }
  // abre a conversa AQUI, sem recarregar o WhatsApp: true | 'invalido' | false (não deu)
  async function abrirAqui(contato) {
    const achado = await loja('acharConversa', { telefone: contato.telefone }, 5000);
    if (achado?.dados?.chatId) {
      const ab = await loja('abrir', { chatId: achado.dados.chatId }, 8000);
      if (ab?.dados && (await conferirAberta(contato.telefone, 10000)) === true) return true;
    }
    // número que ainda não tem conversa: tenta o link do próprio WhatsApp, sem sair da página
    const a = document.createElement('a');
    a.href = `https://wa.me/${digitos(contato.telefone)}`;
    a.dataset.isDisparo = '1';
    a.style.display = 'none';
    const segurar = ev => { if (ev.target === a) ev.preventDefault(); };
    window.addEventListener('click', segurar); // nunca deixa a página navegar
    document.body.appendChild(a);
    try { a.click(); } finally { a.remove(); window.removeEventListener('click', segurar); }
    const r = await conferirAberta(contato.telefone, 12000);
    if (r === 'invalido') { fecharDialogo(); return 'invalido'; }
    return r === true;
  }

  // Envio pedido pela esteira do Inmovya (pelo background): na própria aba, igual ao Disparo.
  // { naoTentou: true } = não deu para abrir aqui (aba escondida, ocupada…): o background usa a janelinha.
  let ocupadoAqui = false;
  chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
    if (msg?.action !== 'campaign_send_aba') return;
    (async () => {
      // aba escondida só quando a esteira pediu "em segundo plano" (os timers seguem em dia pelo timer-oculto.js)
      if (typeof window.IS?.enviarCampanhaNaAba !== 'function' || !document.querySelector('#pane-side')) return { naoTentou: true, motivo: 'carregando' };
      if (ocupadoAqui) return { naoTentou: true, motivo: 'ocupado' };
      if (document.hidden && !msg.permitirOculta) return { naoTentou: true, motivo: 'oculta' };
      if (st.campanha?.status === 'rodando' && st.atual) return { naoTentou: true, motivo: 'ocupado' }; // o Disparo está enviando agora
      ocupadoAqui = true;
      try {
        let anterior = null;
        try { anterior = (await loja('ativa', {}, 3000))?.dados?.chatId || null; } catch (_) { anterior = null; }
        const aberto = await abrirAqui({ telefone: String(msg.phone || '').replace(/\D/g, '') });
        if (aberto === 'invalido') return { ok: false, error: 'Este número não tem WhatsApp.', semWhatsapp: true };
        if (aberto !== true) return { naoTentou: true, motivo: 'nao_abriu' };
        let r;
        try {
          r = await window.IS.enviarCampanhaNaAba({
            text: msg.text || '',
            attachments: Array.isArray(msg.attachments) ? msg.attachments : [],
            envioId: msg.envioId || msg.token,
            gapMinMs: Number(msg.gapMinMs) || 0,
            gapMaxMs: Number(msg.gapMaxMs) || 0,
          });
        } catch (e) {
          r = { ok: false, error: e.message };
        }
        if (anterior && anterior !== (await loja('ativa', {}, 3000))?.dados?.chatId) loja('abrir', { chatId: anterior }, 8000);
        return r || { ok: false, error: 'sem resposta' };
      } finally {
        ocupadoAqui = false;
      }
    })().then(sendResponse);
    return true;
  });

  // UMA ABA SÓ (1.49): o background usa esta aba para tudo (ler conversa, etiquetas, salvar contato…)
  // fila_travar_aba: reserva a aba (ninguém mais abre conversa aqui) · fila_abrir_conversa: reserva e abre o contato
  // fila_liberar_aba: volta para a conversa que estava aberta (se pedido) e solta a reserva. Reserva cai sozinha em 3 min.
  let reservaTimer = null;
  const reservar = () => {
    ocupadoAqui = true;
    clearTimeout(reservaTimer);
    reservaTimer = setTimeout(() => { ocupadoAqui = false; }, 3 * 60000);
  };
  chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
    if (!['fila_travar_aba', 'fila_abrir_conversa', 'fila_liberar_aba'].includes(msg?.action)) return;
    (async () => {
      if (msg.action === 'fila_liberar_aba') {
        try { if (msg.anterior && msg.anterior !== (await loja('ativa', {}, 3000))?.dados?.chatId) await loja('abrir', { chatId: msg.anterior }, 8000); } catch (_) { /* tudo bem */ }
        clearTimeout(reservaTimer);
        ocupadoAqui = false;
        return { ok: true };
      }
      if (!document.querySelector('#pane-side')) return { naoTentou: true, motivo: 'carregando' };
      if (ocupadoAqui || (st.campanha?.status === 'rodando' && st.atual)) return { naoTentou: true, motivo: 'ocupado' };
      reservar();
      let anterior = null;
      try { anterior = (await loja('ativa', {}, 3000))?.dados?.chatId || null; } catch (_) { anterior = null; }
      if (msg.action === 'fila_travar_aba') return { ok: true, anterior };
      try {
        const aberto = await abrirAqui({ telefone: String(msg.phone || '').replace(/\D/g, '') });
        if (aberto === true) return { ok: true, anterior };
        if (anterior) loja('abrir', { chatId: anterior }, 8000);
        clearTimeout(reservaTimer);
        ocupadoAqui = false;
        if (aberto === 'invalido') return { ok: false, semWhatsapp: true, error: 'Este número não tem WhatsApp.' };
        return { naoTentou: true, motivo: 'nao_abriu' };
      } catch (e) {
        clearTimeout(reservaTimer);
        ocupadoAqui = false;
        return { naoTentou: true, motivo: 'nao_abriu', error: e.message };
      }
    })().then(sendResponse).catch(e => sendResponse({ naoTentou: true, motivo: 'nao_abriu', error: e.message }));
    return true;
  });

  // Teste sem enviar nada: abre a conversa aqui (mesmo com a aba escondida), diz o que viu e volta.
  chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
    if (msg?.action !== 'teste_abrir_aba') return;
    (async () => {
      const tel = String(msg.phone || '').replace(/\D/g, '');
      const info = { escondida: document.hidden, ocupadoAqui, disparoRodando: st.campanha?.status === 'rodando', temAtual: !!st.atual };
      try { info.anterior = (await loja('ativa', {}, 3000))?.dados || null; } catch (_) { info.anterior = null; }
      const achado = await loja('acharConversa', { telefone: tel }, 5000);
      info.achou = achado?.dados || achado?.erro || null;
      if (achado?.dados?.chatId) {
        const ab = await loja('abrir', { chatId: achado.dados.chatId }, 8000);
        info.abriu = ab?.dados ?? ab?.erro ?? null;
        const t0 = Date.now();
        for (let i = 0; i < 25; i++) {
          const at = await loja('ativa', {}, 3000);
          info.ativa = at?.dados || null;
          info.temCaixaDeTexto = !!window.IS?.WhatsAppDOM?.findMessageInput?.();
          if (info.temCaixaDeTexto && info.ativa?.telefone && String(info.ativa.telefone).replace(/\D/g, '').slice(-8) === tel.slice(-8)) break;
          await dormir(400);
        }
        info.ms = Date.now() - t0;
        info.dialogos = dialogosVisiveis().map(el => String(el.innerText || el.textContent || '').slice(0, 120));
        info.invalidoNaTela = numeroInvalidoNaTela();
        info.conferiu = await conferirAberta(tel, 3000);
        if (info.anterior?.chatId && info.anterior.chatId !== achado.dados.chatId) await loja('abrir', { chatId: info.anterior.chatId }, 8000);
      }
      return info;
    })().then(sendResponse).catch(e => sendResponse({ erro: e.message }));
    return true;
  });

  // Antes de enviar: abre a conversa aqui, põe a etiqueta escolhida e salva o contato com o nome da lista.
  // Devolve { invalido } quando o número não tem WhatsApp; senão anota em contato.prep o que foi feito.
  async function prepararLead(contato, cfg) {
    const feito = [];
    const aberto = await abrirAqui(contato);
    if (aberto === 'invalido') return { invalido: true };
    if (aberto !== true) { contato.prep = 'não consegui abrir a conversa para salvar/etiquetar'; return {}; }
    await dormir(800);
    if (cfg.prepEtiqueta) {
      const chatId = (await loja('ativa', {}, 3000))?.dados?.chatId;
      const r = chatId ? await loja('adicionarEtiqueta', { chatId, nome: cfg.prepEtiqueta }, 10000) : null;
      const d = r?.dados;
      feito.push(d?.ok ? `🏷️ ${cfg.prepEtiqueta}${d.jaEstava ? ' (já tinha)' : ''}` : `🏷️ não pus "${cfg.prepEtiqueta}"${d?.erro ? ` (${d.erro})` : ''}`);
      await dormir(600);
    }
    if (cfg.prepSalvar) {
      if (!String(contato.nome || '').trim()) feito.push('👤 sem nome na lista: não salvei');
      else if (typeof agenteSalvarContato !== 'function') feito.push('👤 salvar contato indisponível');
      else {
        let c;
        try { c = await agenteSalvarContato(contato.nome, contato.telefone); } catch (e) { c = { salvo: false, motivo: e.message }; }
        feito.push(c?.salvo ? (c.jaEstava ? '👤 já era contato' : '👤 contato salvo') : `👤 não salvei (${c?.motivo || 'erro'})`);
        document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
        await dormir(1000);
      }
    }
    contato.prep = feito.join(' · ');
    return {};
  }

  // ---------- Fila única do WhatsApp (com a esteira e o 1º contato) ----------
  const pedirBg = (m) => new Promise(res => {
    try { chrome.runtime.sendMessage(m, r => res(chrome.runtime.lastError ? null : r)); } catch (_) { res(null); }
  });
  const textoFila = f => {
    if (!f) return '';
    const agora = f.agora ? `${f.agora.quem} está usando o WhatsApp agora` : 'o WhatsApp está terminando outra tarefa';
    const outros = (f.esperando || []).filter(x => x.quem !== 'Disparo').map(x => `${x.quem}${x.n > 1 ? ` (${x.n})` : ''}`);
    return `⏳ Na fila: ${agora}.${outros.length ? ` Também esperando: ${outros.join(', ')}.` : ''} O Disparo segue sozinho quando for a vez dele.`;
  };
  let senhaAtual = null, vigiaSenha = null;
  // pega a vez; devolve false se você pausou enquanto esperava
  async function pegarVez() {
    const r = await pedirBg({ action: 'fila_entrar', quem: 'Disparo' });
    if (!r?.senha) return true; // extensão antiga/sem resposta: segue como antes
    senhaAtual = r.senha;
    let mostrando = false;
    for (;;) {
      if (!st.campanha || st.campanha.status !== 'rodando') { await soltarVez(); return false; }
      const v = await pedirBg({ action: 'fila_vez', senha: senhaAtual });
      if (!v || v.estado === 'vez') break;
      if (v.estado === 'perdida' || v.estado === 'fim') { // perdeu a senha (Chrome reiniciou a extensão): pega outra
        const n = await pedirBg({ action: 'fila_entrar', quem: 'Disparo' });
        senhaAtual = n?.senha || null;
        if (!senhaAtual) break;
      }
      const txt = textoFila(v.fila);
      if (txt !== st.espera) { st.espera = txt; st.proximoEm = 0; mostrando = true; render(); }
      await dormir(1500);
    }
    if (mostrando) { st.espera = ''; render(); }
    // enquanto o Disparo usa o WhatsApp, avisa a fila que continua vivo
    clearInterval(vigiaSenha);
    vigiaSenha = setInterval(() => { if (senhaAtual) pedirBg({ action: 'fila_vez', senha: senhaAtual }); }, 10000);
    return true;
  }
  async function soltarVez() {
    clearInterval(vigiaSenha);
    vigiaSenha = null;
    const s = senhaAtual;
    senhaAtual = null;
    if (s) await pedirBg({ action: 'fila_sair', senha: s });
  }

  async function enviarUm(contato, anteriorForcado, antesDaReserva) {
    const { texto, anexos, registro } = montarEnvio(contato);
    contato.textoEnviado = registro;
    const pedido = { text: texto, attachments: anexos, envioId: contato.envioId, gapMinMs: 1500, gapMaxMs: 4000 };
    // 1º jeito: aqui mesmo, na aba que você está usando (sem reiniciar o WhatsApp).
    // Com a aba escondida o Chrome deixa a página lenta; aí usa a janelinha de reserva.
    if (typeof window.IS?.enviarCampanhaNaAba === 'function' && !document.hidden) {
      let anterior = anteriorForcado || null;
      if (!anterior) try { anterior = (await loja('ativa', {}, 3000))?.dados?.chatId || null; } catch (_) { anterior = null; }
      const aberto = await abrirAqui(contato);
      if (aberto === 'invalido') return { ok: false, error: 'número sem WhatsApp' };
      if (aberto === true) {
        let r;
        try { r = await window.IS.enviarCampanhaNaAba(pedido); } catch (e) { r = { ok: false, error: e.message }; }
        // volta para a conversa que você estava antes
        if (anterior && anterior !== (await loja('ativa', {}, 3000))?.dados?.chatId) loja('abrir', { chatId: anterior }, 8000);
        return r || { ok: false, error: 'sem resposta' };
      }
    }
    // reserva: janelinha de envio (só quando não deu para abrir a conversa aqui). Ela entra na fila: solta a vez antes.
    if (antesDaReserva) await antesDaReserva();
    return new Promise(resolve => {
      try {
        chrome.runtime.sendMessage(
          { action: 'campaign_send', semAba: true, phone: contato.telefone, text: texto, attachments: anexos, background: true, envioId: contato.envioId, gapMinMs: 1500, gapMaxMs: 4000 },
          r => resolve(chrome.runtime.lastError ? { ok: false, error: chrome.runtime.lastError.message } : r || { ok: false, error: 'sem resposta' })
        );
      } catch (e) {
        resolve({ ok: false, error: 'A extensão foi recarregada. Recarregue o WhatsApp (F5) e clique em Continuar.' });
      }
    });
  }

  async function rodar() {
    if (rodandoLoop || !st.campanha) return;
    rodandoLoop = true;
    st.campanha.status = 'rodando';
    await salvarCampanha();
    render();
    try {
      const c = st.campanha;
      const cfg = c.cfg;
      while (c.status === 'rodando') {
        const item = c.contatos.find(x => x.status === 'pendente');
        if (!item) { c.status = 'concluido'; break; }
        if (cfg.maxPessoas > 0 && c.contatos.filter(x => x.status === 'enviado').length >= cfg.maxPessoas) {
          for (const x of c.contatos) if (x.status === 'pendente') { x.status = 'pulado'; x.erro = `limite de ${cfg.maxPessoas} pessoas atingido`; }
          c.status = 'concluido';
          break;
        }
        if ((await contadorHoje()) >= cfg.limiteDia) { await esperar(5 * 60000, `Limite de ${cfg.limiteDia} envios por dia atingido. Continua amanhã.`); continue; }
        const loteAlvo = cfg.tempoAuto ? (c.loteAlvo ||= sorteio(TEMPO_AUTO.loteMin, TEMPO_AUTO.loteMax)) : cfg.lote;
        if (loteAlvo > 0 && (c.noLote || 0) >= loteAlvo) {
          const min = cfg.tempoAuto ? sorteio(TEMPO_AUTO.pausaMin, TEMPO_AUTO.pausaMax) : cfg.pausaLote;
          await esperar(min * 60000, `Pausa de segurança de ${min} min (depois de ${loteAlvo} envios).`);
          if (c.status !== 'rodando') break;
          c.noLote = 0;
          c.loteAlvo = 0;
          await salvarCampanha();
          continue;
        }
        if (c.repetir) {
          // a escolha foi feita antes de começar; confere de novo na hora (pode ter recebido por outro disparo)
          const h = await historico();
          const quando = h[item.telefone] || item.jaRecebeu || 0;
          if (quando && c.repetir === 'pular') {
            item.status = 'pulado';
            item.erro = `já tinha recebido disparo ${quandoFoi(quando)}`;
            await salvarCampanha();
            render();
            continue;
          }
          if (quando) item.repetido = quando;
        } else if (cfg.evitarDias > 0) {
          const h = await historico();
          if (h[item.telefone] && Date.now() - h[item.telefone] < cfg.evitarDias * 864e5) {
            item.status = 'pulado';
            item.erro = `recebeu disparo há menos de ${cfg.evitarDias} dia(s)`;
            await salvarCampanha();
            render();
            continue;
          }
        }
        // Trava de engajamento: pode enviar agora? (alarme, pausa geral, pausa do disparo, termômetro)
        const cfgTrava = normalizarCfg(st.cfg).trava;
        const tv = window.IS.trava ? await window.IS.trava.pode({ origem: 'disparo', nome: 'Disparo', cfg: cfgTrava }) : null;
        atualizarTrava();
        if (tv && tv.ok && !tv.pode) {
          await esperar(60000, `🛑 ${tv.motivo} Continua sozinho quando a trava liberar.`);
          continue;
        }
        st.fatorTrava = tv?.fator || 1;
        // fila única: espera a esteira / o 1º contato terminarem o que estão fazendo no WhatsApp
        if (!(await pegarVez())) break;
        item.status = 'enviando';
        st.atual = item;
        render();
        let r;
        try {
        const cfgPrep = normalizarCfg(c.cfg || {});
        if ((cfgPrep.prepSalvar || cfgPrep.prepEtiqueta) && !item.prepFeito) {
          // antes de enviar: põe na etiqueta e salva o contato (uma vez por lead)
          let anterior = null;
          try { anterior = (await loja('ativa', {}, 3000))?.dados?.chatId || null; } catch (_) { anterior = null; }
          let p;
          try { p = await prepararLead(item, cfgPrep); } catch (e) { p = {}; item.prep = `erro ao salvar/etiquetar: ${e.message}`; }
          item.prepFeito = true;
          await salvarCampanha();
          r = p.invalido ? { ok: false, error: 'número sem WhatsApp', semWhatsapp: true } : await enviarUm(item, anterior, soltarVez);
        } else {
          r = await enviarUm(item, null, soltarVez);
        }
        } finally {
          await soltarVez(); // solta a vez durante o intervalo: a esteira e o 1º contato usam esse tempo
        }
        item.em = Date.now();
        if (r && r.ok) {
          item.status = 'enviado';
          item.erro = '';
          c.noLote = (c.noLote || 0) + 1;
          await somarHoje();
          await marcarHistorico(item.telefone);
          if (window.IS.trava) await window.IS.trava.registrar({ telefone: item.telefone, origem: 'disparo', nome: 'Disparo', cfg: cfgTrava });
        } else {
          item.status = 'erro';
          item.erro = (r && r.error) || 'não enviado';
          // erro de envio (não "número sem WhatsApp") = alarme da trava: pausa tudo até você clicar em Retomar
          if (window.IS.trava) await window.IS.trava.alarme({ erro: item.erro, semWhatsapp: !!(r && r.semWhatsapp) });
        }
        atualizarTrava();
        st.atual = null;
        await salvarCampanha();
        render();
        if (c.status === 'rodando' && c.contatos.some(x => x.status === 'pendente') && !cfg.semIntervalo) {
          const fator = st.fatorTrava || 1;
          await esperar(proximoIntervalo(cfg) * 1000 * fator, fator > 1 ? 'Próximo envio em (🟡 poucas respostas: intervalo dobrado)' : 'Próximo envio em');
        }
      }
      if (st.campanha && st.campanha.status === 'concluido') {
        st.tela = 'fim';
        st.campanha.fim = Date.now();
      }
      // "parar" devolve quem estava enviando para a fila
      for (const x of (st.campanha?.contatos || [])) if (x.status === 'enviando') x.status = 'pendente';
      await salvarCampanha();
    } finally {
      rodandoLoop = false;
      render();
    }
  }

  // segundos até o próximo envio
  function proximoIntervalo(cfg) {
    if (cfg.semIntervalo) return 0;
    if (!cfg.tempoAuto) return sorteio(cfg.intervaloMin, cfg.intervaloMax);
    let s = sorteio(TEMPO_AUTO.min, TEMPO_AUTO.max);
    if (Math.random() < 0.12) s += sorteio(60, 240); // de vez em quando "se distrai" um pouco mais
    return s;
  }

  async function iniciar() {
    if (!st.contatos.length) { st.erro = 'Monte a lista primeiro (etiqueta ou planilha).'; return render(); }
    if (!st.mensagem.trim() && !st.anexos.length) { st.erro = 'Escreva a mensagem ou anexe um arquivo.'; return render(); }
    { const p = problemasSpintax(st.mensagem + ' ' + st.anexos.map(a => a.legendaTexto || '').join(' ')); if (p) { st.erro = `Spintax com erro: ${p}.`; return render(); } }
    st.hist = await historico();
    const repetidos = jaReceberam();
    if (repetidos.length && !st.repetir) { st.erro = `${repetidos.length} pessoa(s) da lista já receberam disparo. Escolha lá em cima se quer enviar de novo ou pular.`; return render(); }
    const cfg = normalizarCfg(st.cfg);
    st.cfg = cfg;
    await chrome.storage.local.set({ [CHAVE_CFG]: cfg, [CHAVE_ANEXOS]: st.anexos }).catch(() => {});
    st.campanha = {
      id: uuid(),
      criada: Date.now(),
      origem: st.fonte === 'etiqueta' ? `Etiqueta: ${(st.etiquetas || []).filter(e => st.marcadas[e.id]).map(e => e.nome).join(', ')}` : 'Planilha',
      mensagem: st.mensagem,
      cfg,
      noLote: 0,
      status: 'pausado',
      repetir: st.repetir || 'pular',
      contatos: st.contatos.map(c => ({ ...c, status: 'pendente', erro: '', envioId: uuid(), jaRecebeu: st.hist[c.telefone] || 0 })),
    };
    st.tela = 'rodando';
    st.erro = ''; st.aviso = '';
    await salvarCampanha();
    rodar();
  }

  function normalizarCfg(c) {
    const n = (v, min, max, pad) => {
      const x = Number(v);
      return Number.isFinite(x) ? Math.min(max, Math.max(min, Math.round(x))) : pad;
    };
    const out = {
      intervaloMin: n(c.intervaloMin, 120, 3600, CFG_PADRAO.intervaloMin), // mínimo 2 min
      intervaloMax: n(c.intervaloMax, 120, 3600, CFG_PADRAO.intervaloMax),
      lote: n(c.lote, 0, 500, CFG_PADRAO.lote),
      pausaLote: n(c.pausaLote, 1, 600, CFG_PADRAO.pausaLote),
      limiteDia: n(c.limiteDia, 1, 1000, CFG_PADRAO.limiteDia),
      evitarDias: n(c.evitarDias, 0, 90, CFG_PADRAO.evitarDias),
      autoVariar: c.autoVariar !== false,
      maxPessoas: n(c.maxPessoas, 0, 100000, 0),
      tempoAuto: c.semIntervalo === true ? false : c.tempoAuto !== false,
      semIntervalo: c.semIntervalo === true,
      prepSalvar: c.prepSalvar === true,
      prepEtiqueta: String(c.prepEtiqueta || '').trim().slice(0, 80),
      trava: (() => {
        const t = c.trava || {};
        const r = {
          ligada: t.ligada !== false,
          verde: n(t.verde, 1, 100, 40),
          amarelo: n(t.amarelo, 0, 100, 20),
          cada: n(t.cada, 3, 100, 10),
          janelaMin: n(t.janelaMin, 10, 1440, 60),
        };
        if (r.amarelo > r.verde) r.amarelo = r.verde;
        return r;
      })(),
    };
    if (out.intervaloMax < out.intervaloMin) out.intervaloMax = out.intervaloMin;
    return out;
  }

  function contagem(c) {
    const t = { total: 0, enviado: 0, erro: 0, pulado: 0, pendente: 0 };
    for (const x of c?.contatos || []) {
      t.total++;
      if (x.status === 'enviado') t.enviado++;
      else if (x.status === 'erro') t.erro++;
      else if (x.status === 'pulado') t.pulado++;
      else t.pendente++;
    }
    return t;
  }

  function baixarRelatorio() {
    const c = st.campanha;
    if (!c) return;
    const linhas = [['Nome', 'Telefone', 'Situação', 'Motivo', 'Antes do envio', 'Quando', 'Mensagem enviada'].join(';')];
    for (const x of c.contatos) {
      linhas.push([x.nome, telBonito(x.telefone), x.status, x.erro || '', x.prep || '', x.em ? new Date(x.em).toLocaleString('pt-BR') : '', tirarMarcas(x.textoEnviado || '')].map(v => `"${String(v).replace(/"/g, '""')}"`).join(';'));
    }
    const blob = new Blob(['﻿' + linhas.join('\n')], { type: 'text/csv;charset=utf-8' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `disparo-${new Date(c.criada).toISOString().slice(0, 10)}.csv`;
    document.body.appendChild(a);
    a.click();
    setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 1000);
  }

  async function novaCampanha() {
    if (st.campanha && st.campanha.status === 'rodando') return;
    st.campanha = null;
    st.contatos = [];
    st.tela = 'novo';
    st.erro = ''; st.aviso = '';
    await chrome.storage.local.remove([CHAVE]).catch(() => {});
    render();
    listarEtiquetas();
  }

  // ---------- tela ----------
  function estilos() {
    if (document.getElementById('is-dsp-style')) return;
    const css = document.createElement('style');
    css.id = 'is-dsp-style';
    css.textContent = `
      #is-dsp-botao{position:fixed;left:14px;bottom:60px;z-index:10002;display:flex;align-items:center;gap:6px;padding:9px 14px;border:none;border-radius:999px;
        background:linear-gradient(135deg,#2563eb,#1d4ed8);color:#fff;font:700 13px/1 -apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,Arial,sans-serif;cursor:pointer;
        box-shadow:0 6px 18px rgba(29,78,216,.35)}
      #is-dsp-botao:hover{filter:brightness(1.08)}
      #is-dsp-botao .dsp-ponto{width:8px;height:8px;border-radius:50%;background:#4ade80;box-shadow:0 0 0 3px rgba(74,222,128,.35)}
      #is-dsp{position:fixed;top:50%;left:50%;transform:translate(-50%,-50%);width:520px;max-width:calc(100vw - 24px);max-height:92vh;z-index:10004;
        display:flex;flex-direction:column;overflow:hidden;border-radius:14px;
        background:var(--inmovya-background,#fff);color:var(--inmovya-text,#111b21);border:1px solid var(--inmovya-border,#d1d7db);
        box-shadow:0 18px 50px rgba(0,0,0,.35);font:13px/1.45 -apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,Arial,sans-serif}
      #is-dsp *{box-sizing:border-box}
      #is-dsp .dsp-top{padding:14px 16px;background:linear-gradient(135deg,#2563eb,#1d4ed8);color:#fff;display:flex;align-items:center;gap:10px;cursor:move;user-select:none}
      #is-dsp .dsp-top h2{margin:0;font-size:16px;flex:1;letter-spacing:.3px}
      #is-dsp .dsp-x{background:rgba(255,255,255,.15);border:none;color:#fff;width:30px;height:30px;border-radius:50%;cursor:pointer;font-size:16px}
      #is-dsp .dsp-corpo{flex:1;overflow-y:auto;padding:14px 16px;display:flex;flex-direction:column;gap:14px}
      #is-dsp .dsp-sec{display:flex;flex-direction:column;gap:8px}
      #is-dsp .dsp-tit{font-weight:800;font-size:13px;display:flex;align-items:center;gap:6px}
      #is-dsp .dsp-num{width:20px;height:20px;border-radius:50%;background:#2563eb;color:#fff;display:inline-flex;align-items:center;justify-content:center;font-size:11px}
      #is-dsp .dsp-btn{border:none;border-radius:8px;padding:9px 12px;font-weight:700;cursor:pointer;font-size:13px}
      #is-dsp .dsp-btn:disabled{opacity:.5;cursor:default}
      #is-dsp .dsp-pri{background:#2563eb;color:#fff}
      #is-dsp .dsp-ver{background:#0a8f4e;color:#fff}
      #is-dsp .dsp-perigo{background:#c62838;color:#fff}
      #is-dsp .dsp-sec2{background:var(--inmovya-surface,#f0f2f5);color:var(--inmovya-text,#111b21);border:1px solid var(--inmovya-border,#d1d7db)}
      #is-dsp .dsp-abas{display:flex;gap:6px}
      #is-dsp .dsp-aba{flex:1;padding:8px;border-radius:8px;border:2px solid var(--inmovya-border,#d1d7db);background:transparent;color:inherit;font-weight:700;cursor:pointer}
      #is-dsp .dsp-aba.on{border-color:#2563eb;background:rgba(37,99,235,.08);color:#1d4ed8}
      #is-dsp .dsp-ets{display:flex;flex-direction:column;gap:4px;max-height:170px;overflow-y:auto;border:1px solid var(--inmovya-border,#d1d7db);border-radius:8px;padding:6px}
      #is-dsp .dsp-et{display:flex;align-items:center;gap:8px;padding:6px 8px;border-radius:6px;cursor:pointer}
      #is-dsp .dsp-et:hover{background:var(--inmovya-hover,#f5f6f6)}
      #is-dsp .dsp-et input{width:auto;margin:0}
      #is-dsp .dsp-bola{width:10px;height:10px;border-radius:50%;flex:0 0 auto}
      #is-dsp textarea,#is-dsp input,#is-dsp select{width:100%;border:1px solid var(--inmovya-border,#d1d7db);border-radius:8px;padding:8px;font:inherit;background:var(--inmovya-background,#fff);color:inherit}
      #is-dsp .dsp-grade{display:grid;grid-template-columns:1fr 1fr;gap:8px}
      #is-dsp .dsp-grade label{display:flex;flex-direction:column;gap:4px;font-size:12px;font-weight:600}
      #is-dsp .dsp-mini{font-size:11px;color:var(--inmovya-text-secondary,#667781)}
      #is-dsp .dsp-ok{padding:8px 10px;border-radius:8px;background:#e8f6ee;color:#0a6b3a;font-size:12px}
      #is-dsp .dsp-erro{padding:8px 10px;border-radius:8px;background:#fdecee;color:#a8212f;font-size:12px}
      #is-dsp .dsp-alerta{padding:8px 10px;border-radius:8px;background:#fff7e6;color:#7a4b00;font-size:12px}
      #is-dsp .dsp-mapa{border:1px dashed #c7d2cc;border-radius:8px;padding:8px;background:#f7faf8}
      #is-dsp .dsp-mapa select{font-size:12px;padding:2px 4px;margin-left:4px;max-width:150px}
      #is-dsp .dsp-var{font-size:11px;border:1px solid #c7d2cc;background:#fff;border-radius:999px;padding:2px 8px;cursor:pointer;font-family:monospace}
      #is-dsp .dsp-var:hover{background:#e7f5ee}
      #is-dsp mark{background:#ffe08a;color:#111b21;border-radius:3px;padding:0 2px}
      #is-dsp .dsp-enviado summary{display:flex;gap:6px;align-items:center;cursor:pointer;list-style:none}
      #is-dsp .dsp-enviado summary::-webkit-details-marker{display:none}
      #is-dsp .dsp-enviado .dsp-previa{margin:4px 0 6px;font-size:12px}
      #is-dsp .dsp-log .dsp-previa{display:block;border-bottom:0;padding:6px 8px}
      #is-dsp .dsp-previa{white-space:pre-wrap;background:#d9fdd3;color:#111b21;border-radius:8px;padding:8px 10px;font-size:13px}
      #is-dsp .dsp-anexo{display:flex;align-items:center;gap:8px;padding:6px 8px;border:1px solid var(--inmovya-border,#d1d7db);border-radius:8px}
      #is-dsp .dsp-anexo span{flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
      #is-dsp .dsp-placar{display:grid;grid-template-columns:repeat(4,1fr);gap:6px}
      #is-dsp .dsp-placar5{grid-template-columns:repeat(5,1fr)}
      #is-dsp .dsp-placar5 b{font-size:15px}
      #is-dsp .dsp-placar5 span{font-size:10.5px}
      #is-dsp .dsp-trava{display:flex;flex-direction:column;gap:8px;padding:10px;border-radius:10px;border:1px solid var(--inmovya-border,#d1d7db)}
      #is-dsp .dsp-trava.on{border-color:rgba(220,38,38,.45);background:rgba(220,38,38,.06)}
      #is-dsp .dsp-trava-motivo{font-weight:700}
      #is-dsp .dsp-trava .dsp-btn{align-self:flex-start;padding:6px 10px;font-size:12px}
      #is-dsp .dsp-placar div{padding:8px;border-radius:8px;background:var(--inmovya-surface,#f0f2f5);text-align:center}
      #is-dsp .dsp-placar b{display:block;font-size:18px}
      #is-dsp .dsp-placar span{font-size:11px;color:var(--inmovya-text-secondary,#667781)}
      #is-dsp .dsp-barra{height:8px;border-radius:4px;background:var(--inmovya-surface,#f0f2f5);overflow:hidden}
      #is-dsp .dsp-barra i{display:block;height:100%;background:#2563eb}
      #is-dsp .dsp-log{display:flex;flex-direction:column;gap:2px;max-height:200px;overflow-y:auto;font-size:12px}
      #is-dsp .dsp-log div{display:flex;gap:8px;padding:3px 0;border-bottom:1px solid var(--inmovya-border,#eef0f2)}
      #is-dsp .dsp-log b{flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-weight:600}
      #is-dsp .dsp-rodape{padding:12px 16px;border-top:1px solid var(--inmovya-border,#d1d7db);display:flex;gap:8px}
      #is-dsp .dsp-rodape .dsp-btn{flex:1;padding:12px;font-size:14px}
      #is-dsp .dsp-contagem{font-size:22px;font-weight:800;text-align:center;letter-spacing:.5px}
    `;
    document.head.appendChild(css);
  }

  // aparece só se estiver ligado em Configurações do Inmovya (ou com um disparo rodando)
  let ligado = false;
  async function lerLigado() {
    try {
      const d = await chrome.storage.local.get('ferramentasWA');
      ligado = !!(d.ferramentasWA && d.ferramentasWA.disparo);
    } catch (_) { ligado = false; }
    if (!ligado && !(st.campanha && st.campanha.status === 'rodando') && st.aberto) fechar();
    botao();
  }

  function botao() {
    let b = document.getElementById('is-dsp-botao');
    if (!ligado && !(st.campanha && st.campanha.status === 'rodando')) {
      b?.remove();
      return;
    }
    if (!b) {
      b = document.createElement('button');
      b.id = 'is-dsp-botao';
      b.type = 'button';
      b.title = 'Disparo de mensagens do Inmovya Scale';
      b.addEventListener('click', () => (st.aberto ? fechar() : abrir()));
      document.body.appendChild(b);
    }
    const ativo = st.campanha && st.campanha.status === 'rodando';
    const html = `${ativo ? '<span class="dsp-ponto"></span>' : ''}📣 Disparo${ativo ? ` ${contagem(st.campanha).enviado}/${contagem(st.campanha).total}` : ''}`;
    if (b.innerHTML !== html) b.innerHTML = html;
  }

  async function abrir() {
    st.aberto = true;
    if (!st.campanha) await carregar();
    render();
    atualizarTrava();
    if (st.tela === 'novo') listarEtiquetas();
  }
  function fechar() {
    st.aberto = false;
    document.getElementById('is-dsp')?.remove();
  }

  const avisos = () => `${st.erro ? `<div class="dsp-erro">${esc(st.erro)}</div>` : ''}${st.aviso ? `<div class="dsp-ok">${esc(st.aviso)}</div>` : ''}`;

  function htmlNovo() {
    const cfg = st.cfg;
    const comb = combinacoes(st.mensagem);
    const partes = st.mensagem.trim() ? st.mensagem.split(/^\s*===\s*$/m).length : 0;
    const zero = cfg.semIntervalo === true;
    const auto = !zero && cfg.tempoAuto !== false;
    const medioSeg = zero ? 15 : auto ? (TEMPO_AUTO.min + TEMPO_AUTO.max) / 2 + 0.12 * 150 : (cfg.intervaloMin + cfg.intervaloMax) / 2;
    const loteMedio = auto ? (TEMPO_AUTO.loteMin + TEMPO_AUTO.loteMax) / 2 : cfg.lote;
    const pausaMedia = auto ? (TEMPO_AUTO.pausaMin + TEMPO_AUTO.pausaMax) / 2 : cfg.pausaLote;
    const qtd = cfg.maxPessoas > 0 ? Math.min(cfg.maxPessoas, st.contatos.length) : st.contatos.length;
    const tempoMedio = medioSeg * Math.max(0, qtd - 1);
    const pausas = loteMedio > 0 ? Math.floor(Math.max(0, qtd - 1) / loteMedio) * pausaMedia * 60 : 0;
    const etiquetas = st.etiquetas === undefined
      ? '<div class="dsp-mini">Carregando etiquetas…</div>'
      : st.etiquetas === null
      ? '<div class="dsp-alerta">Não consegui ler as etiquetas deste WhatsApp. Espere ele carregar e clique em Atualizar, ou use a planilha.</div>'
      : st.etiquetas.length
        ? `<div class="dsp-ets">${st.etiquetas.map(e => `<label class="dsp-et"><input type="checkbox" data-et="${esc(e.id)}" ${st.marcadas[e.id] ? 'checked' : ''}><span class="dsp-bola" style="background:${esc(e.cor || '#8696a0')}"></span><span style="flex:1">${esc(e.nome)}</span><span class="dsp-mini">${e.total ?? ''}</span></label>`).join('')}</div>`
        : '<div class="dsp-mini">Este WhatsApp não tem etiquetas.</div>';
    return `
      ${avisos()}
      <div class="dsp-sec">
        <div class="dsp-tit"><span class="dsp-num">1</span> Para quem</div>
        <div class="dsp-abas">
          <button type="button" class="dsp-aba ${st.fonte === 'etiqueta' ? 'on' : ''}" data-fonte="etiqueta">🏷️ Etiqueta do WhatsApp</button>
          <button type="button" class="dsp-aba ${st.fonte === 'planilha' ? 'on' : ''}" data-fonte="planilha">📄 Planilha</button>
        </div>
        ${st.fonte === 'etiqueta' ? `
          ${etiquetas}
          <div style="display:flex;gap:6px"><button type="button" class="dsp-btn dsp-pri" data-carregar-et ${st.ocupado ? 'disabled' : ''} style="flex:1">${st.ocupado ? 'Lendo contatos…' : 'Usar estas etiquetas'}</button>
          <button type="button" class="dsp-btn dsp-sec2" data-atualizar-et>Atualizar</button></div>
        ` : `
          <textarea id="dsp-planilha" rows="5" placeholder="Uma pessoa por linha:&#10;Maria Silva;11999998888&#10;João;(11) 98888-7777&#10;ou só o telefone">${esc(st.textoPlanilha)}</textarea>
          <div style="display:flex;gap:6px"><button type="button" class="dsp-btn dsp-pri" data-carregar-pl style="flex:1">Usar esta lista</button>
          <button type="button" class="dsp-btn dsp-sec2" data-csv>Abrir arquivo</button></div>
          <div class="dsp-mini">Abre Excel (.xlsx), LibreOffice/Google Planilhas (.ods), CSV, TXT, contatos do celular (.vcf) e .json. Ou copie as colunas Nome e Telefone e cole aqui.</div>
        `}
        ${st.fonte === 'planilha' && st.mapa && st.mapa.colunas.length ? `<div class="dsp-mapa">
          <div class="dsp-mini" style="margin-bottom:4px"><b>Colunas encontradas</b>${st.mapa.temCabecalho ? '' : ' (sem cabeçalho)'} — confira:</div>
          <div style="display:flex;gap:8px;flex-wrap:wrap;margin-bottom:6px">
            <label class="dsp-mini" style="color:inherit">📞 Telefone <select data-mapa="colTel">${st.mapa.colunas.map(c => `<option value="${c.idx}" ${c.idx === st.mapa.colTel ? 'selected' : ''}>${esc(c.titulo)}</option>`).join('')}</select></label>
            <label class="dsp-mini" style="color:inherit">👤 Nome <select data-mapa="colNome"><option value="-1">(sem nome)</option>${st.mapa.colunas.map(c => `<option value="${c.idx}" ${c.idx === st.mapa.colNome ? 'selected' : ''}>${esc(c.titulo)}</option>`).join('')}</select></label>
          </div>
          ${st.mapa.colunas.filter(c => c.idx !== st.mapa.colTel && c.idx !== st.mapa.colNome).length ? `<div class="dsp-mini">Outras colunas viram variáveis para a mensagem: ${st.mapa.colunas.filter(c => c.idx !== st.mapa.colTel && c.idx !== st.mapa.colNome).map(c => `${esc(c.titulo)} → <code>{{${esc(c.chave)}}}</code>`).join(' · ')}</div>` : ''}
        </div>` : ''}
        ${st.contatos.length ? `<div class="dsp-mini"><b>${st.contatos.length}</b> na lista: ${st.contatos.slice(0, 4).map(c => esc(c.nome || telBonito(c.telefone))).join(', ')}${st.contatos.length > 4 ? '…' : ''}</div>` : ''}
        ${(() => {
          const rep = jaReceberam();
          if (!rep.length) return '';
          const nomes = rep.slice(0, 5).map(c => `<b>${esc(c.nome || telBonito(c.telefone))}</b> (${quandoFoi(c.quando)})`).join(', ');
          return `<div class="dsp-alerta">⚠️ <b>${rep.length} pessoa(s) desta lista já receberam disparo:</b> ${nomes}${rep.length > 5 ? ` e mais ${rep.length - 5}` : ''}.
            <div style="display:flex;flex-direction:column;gap:4px;margin-top:6px">
              <label style="display:flex;gap:6px;align-items:center"><input type="radio" name="dsp-rep" data-repetir="pular" ${st.repetir === 'pular' ? 'checked' : ''} style="width:auto"> Pular quem já recebeu</label>
              <label style="display:flex;gap:6px;align-items:center"><input type="radio" name="dsp-rep" data-repetir="enviar" ${st.repetir === 'enviar' ? 'checked' : ''} style="width:auto"> Enviar de novo para elas</label>
            </div>
            ${st.repetir === 'enviar' ? '<div style="margin-top:6px">Atenção: mandar de novo para a mesma pessoa em pouco tempo aumenta a chance de ela bloquear ou denunciar o seu número. Prefira uma mensagem diferente da anterior.</div>' : ''}
          </div>`;
        })()}
        <label style="display:flex;align-items:center;gap:8px;font-size:13px">Enviar para no máximo <input type="number" min="0" data-cfg="maxPessoas" value="${cfg.maxPessoas || ''}" placeholder="todas" style="width:90px"> pessoas</label>
        ${cfg.maxPessoas > 0 && st.contatos.length > cfg.maxPessoas ? `<div class="dsp-mini">Vai enviar para <b>${cfg.maxPessoas}</b> de ${st.contatos.length} (na ordem da lista). Os outros ficam de fora.</div>` : ''}
      </div>

      <div class="dsp-sec">
        <div class="dsp-tit"><span class="dsp-num">2</span> Mensagem</div>
        <textarea id="dsp-msg" rows="6" placeholder="{Oi|Olá|Oii} {{nome}}, {{saudacao}}! Tudo bem?&#10;===&#10;Separei uma oportunidade que combina com você…">${esc(st.mensagem)}</textarea>
        <div class="dsp-mini">{{nome}} = primeiro nome · {{saudacao}} = Bom dia/Boa tarde/Boa noite · {Oi|Olá} = cada um recebe uma opção · uma linha só com === separa em várias mensagens</div>
        <div style="display:flex;gap:4px;flex-wrap:wrap;align-items:center"><span class="dsp-mini">Inserir:</span>${[...VARIAVEIS_FIXAS, ...variaveisDaLista()].map(k => `<button type="button" class="dsp-var" data-inserir-var="${esc(k)}">{{${esc(k)}}}</button>`).join('')}</div>
        ${(() => { const d = variaveisDesconhecidas(st.mensagem + ' ' + st.anexos.map(a => a.legendaTexto || '').join(' ')); return d.length ? `<div class="dsp-alerta">A lista não tem ${d.map(k => `<code>{{${esc(k)}}}</code>`).join(', ')}: vai sair em branco. Confira o nome da coluna.</div>` : ''; })()}
        ${(() => { const p = problemasSpintax(st.mensagem); return p ? `<div class="dsp-alerta">⚠️ Spintax com erro: ${esc(p)}. Corrija antes de enviar.</div>` : ''; })()}
        <details class="dsp-mini" style="color:inherit"><summary style="cursor:pointer"><b>🧩 Spintax avançado</b> — como usar (toque para inserir)</summary>
          <div style="display:flex;flex-direction:column;gap:4px;margin-top:6px">
            ${SPIN_MODELOS.map(([cod, expl]) => `<div style="display:flex;gap:6px;align-items:flex-start"><button type="button" class="dsp-var" data-inserir-spin="${esc(cod)}" style="white-space:nowrap">${esc(cod)}</button><span>${esc(expl)}</span></div>`).join('')}
            <div>Ninguém da mesma lista recebe exatamente o mesmo texto: se sortear igual, sorteia de novo.</div>
          </div>
        </details>
        <div style="display:flex;gap:6px;flex-wrap:wrap;align-items:center">
          <button type="button" class="dsp-btn dsp-sec2" data-gerar-spin title="Coloca opções {a|b|c} nas palavras que têm sinônimo">✨ Gerar variações (spintax)</button>
          ${st.textoAntesSpin != null ? '<button type="button" class="dsp-btn dsp-sec2" data-desfazer-spin>↩ Desfazer</button>' : ''}
        </div>
        <label class="dsp-mini" style="display:flex;align-items:center;gap:6px;color:inherit"><input type="checkbox" data-cfg-bool="autoVariar" ${cfg.autoVariar !== false ? 'checked' : ''} style="width:auto"> <span><b>Variar automaticamente cada envio</b> — troca palavras por sinônimos, muda a pontuação, para ninguém receber o texto igual</span></label>
        ${st.mensagem.trim()
          ? cfg.autoVariar !== false && comb <= 1
            ? `<div class="dsp-ok">✓ Variação automática ligada: ${combinacoes(gerarSpintax(st.mensagem)).toLocaleString('pt-BR')} combinações de palavras, mais pontuação</div>`
            : comb > 1
            ? `<div class="dsp-ok">✓ Variação ativa: ${comb.toLocaleString('pt-BR')} combinações${partes > 1 ? ` · ${partes} mensagens` : ''}</div>`
            : '<div class="dsp-alerta">Sem variação: todos recebem o mesmo texto, o que aumenta o risco de bloqueio. Use {Oi|Olá|Oii}.</div>'
          : ''}
        <div style="display:flex;gap:6px;align-items:center"><button type="button" class="dsp-btn dsp-sec2" data-previa>👁️ Ver prévia</button><span class="dsp-mini">com ${esc(st.contatos[0]?.nome || 'Maria Silva')}</span></div>
        ${st.previa ? `<div class="dsp-mini">3 exemplos de como cada um recebe. <mark>Destacado</mark> = o que foi sorteado.</div>${st.previa.map(p => `<div class="dsp-mini" style="margin-top:4px"><b>Para ${esc(p.nome)}:</b></div><div class="dsp-previa">${marcasHtml(p.texto)}</div>`).join('')}<button type="button" class="dsp-btn dsp-sec2" data-previa>🎲 Sortear de novo</button>` : ''}
      </div>

      <div class="dsp-sec">
        <div class="dsp-tit"><span class="dsp-num">3</span> Anexos <span class="dsp-mini" style="font-weight:400">(opcional · a imagem leva a mensagem como legenda)</span></div>
        ${st.anexos.map(a => `<div class="dsp-anexo" style="flex-direction:column;align-items:stretch;gap:6px">
          <div style="display:flex;align-items:center;gap:6px"><span style="flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap">${(a.type || '').startsWith('image/') ? '🖼️' : (a.type || '').includes('pdf') ? '📄' : '📎'} ${esc(a.name)}</span>
          <button type="button" class="dsp-btn dsp-sec2" data-tirar-anexo="${esc(a.id)}" title="Tirar">✕</button></div>
          <textarea rows="2" data-legenda-texto="${esc(a.id)}" placeholder="Legenda deste anexo (opcional). Ex.: {Segue|Te mando} o book, {{nome}}!">${esc(a.legendaTexto || '')}</textarea>
          ${String(a.legendaTexto || '').trim() ? `<div style="display:flex;gap:6px;align-items:center;flex-wrap:wrap"><button type="button" class="dsp-btn dsp-sec2" data-gerar-spin-legenda="${esc(a.id)}">✨ Gerar variações</button><span class="dsp-ok" style="margin:0">✓ Spintax ativo na legenda: ${combinacoes(gerarSpintax(a.legendaTexto)).toLocaleString('pt-BR')} combinações, mais pontuação</span></div>${(() => { const p = problemasSpintax(a.legendaTexto); return p ? `<div class="dsp-alerta">⚠️ Spintax com erro na legenda: ${esc(p)}. Corrija antes de enviar.</div>` : ''; })()}` : ''}
          ${(a.type || '').startsWith('image/') && !String(a.legendaTexto || '').trim() ? `<label class="dsp-mini" style="display:flex;align-items:center;gap:4px"><input type="checkbox" data-legenda="${esc(a.id)}" ${a.semLegenda ? '' : 'checked'} style="width:auto"> ou usar o texto da mensagem como legenda da imagem (a mensagem vai junto, na própria imagem)</label>` : ''}
        </div>`).join('')}
        ${st.anexos.length ? '<div class="dsp-mini">Spintax sempre ativo nas legendas: aceita {{nome}}, {{saudacao}} e variações {a|b}, e cada envio sai com a legenda diferente (sinônimos e pontuação sorteados).</div>' : ''}
        <button type="button" class="dsp-btn dsp-sec2" data-anexar>📎 Anexar PDF ou imagem</button>
      </div>

      <div class="dsp-sec">
        <div class="dsp-tit"><span class="dsp-num">4</span> Antes de enviar <span class="dsp-mini" style="font-weight:400">(opcional · fica salvo)</span></div>
        <label class="dsp-mini" style="display:flex;align-items:center;gap:6px;color:inherit"><input type="checkbox" data-cfg-bool="prepSalvar" ${cfg.prepSalvar ? 'checked' : ''} style="width:auto"> <span><b>👤 Salvar o contato</b> no WhatsApp com o nome da lista (quem já é contato fica como está)</span></label>
        <label class="dsp-mini" style="display:flex;align-items:center;gap:6px;color:inherit;flex-wrap:wrap">🏷️ <b>Pôr na etiqueta</b>
          <select data-cfg-prep-et style="flex:1;min-width:140px">
            <option value="">(não pôr etiqueta)</option>
            ${(st.etiquetas || []).map(e => `<option value="${esc(e.nome)}" ${agenteNormDsp(e.nome) === agenteNormDsp(cfg.prepEtiqueta) ? 'selected' : ''}>${esc(e.nome)}</option>`).join('')}
            ${cfg.prepEtiqueta && !(st.etiquetas || []).some(e => agenteNormDsp(e.nome) === agenteNormDsp(cfg.prepEtiqueta)) ? `<option value="${esc(cfg.prepEtiqueta)}" selected>${esc(cfg.prepEtiqueta)}</option>` : ''}
          </select></label>
        ${st.etiquetas === undefined ? '<div class="dsp-mini">Carregando etiquetas…</div>' : ''}
        ${cfg.prepSalvar || cfg.prepEtiqueta ? `<div class="dsp-ok">✓ Na vez de cada lead: abre a conversa${cfg.prepEtiqueta ? `, põe em <b>${esc(cfg.prepEtiqueta)}</b>` : ''}${cfg.prepSalvar ? ', salva o contato' : ''} e só depois manda a mensagem.</div>` : ''}
        ${cfg.prepSalvar && st.contatos.length && st.contatos.some(c => !String(c.nome || '').trim()) ? `<div class="dsp-alerta">${st.contatos.filter(c => !String(c.nome || '').trim()).length} pessoa(s) da lista estão sem nome: para elas só a etiqueta (o contato não é salvo).</div>` : ''}
      </div>

      <div class="dsp-sec">
        <div class="dsp-tit"><span class="dsp-num">5</span> Proteção contra bloqueio</div>
        <div style="display:flex;flex-direction:column;gap:6px;margin-bottom:6px">
          <label class="dsp-mini" style="display:flex;align-items:flex-start;gap:6px;color:inherit"><input type="radio" name="dsp-tempo" data-tempo="auto" ${auto ? 'checked' : ''} style="width:auto;margin-top:2px"> <span><b>⏱️ Automático (recomendado)</b> — sorteia de 2 a 4,3 min entre um envio e outro (às vezes um pouco mais) e faz uma pausa de ${TEMPO_AUTO.pausaMin} a ${TEMPO_AUTO.pausaMax} min a cada ${TEMPO_AUTO.loteMin}–${TEMPO_AUTO.loteMax} envios</span></label>
          <label class="dsp-mini" style="display:flex;align-items:center;gap:6px;color:inherit;flex-wrap:wrap"><input type="radio" name="dsp-tempo" data-tempo="fixo" ${!auto && !zero ? 'checked' : ''} style="width:auto"> <b>Definir o tempo:</b> entre
            <input type="number" min="2" step="0.5" data-cfg-min="intervaloMin" value="${Math.round(cfg.intervaloMin / 6) / 10}" style="width:64px" ${auto || zero ? 'disabled' : ''}> e
            <input type="number" min="2" step="0.5" data-cfg-min="intervaloMax" value="${Math.round(cfg.intervaloMax / 6) / 10}" style="width:64px" ${auto || zero ? 'disabled' : ''}> minutos</label>
          <label class="dsp-mini" style="display:flex;align-items:flex-start;gap:6px;color:inherit"><input type="radio" name="dsp-tempo" data-tempo="zero" ${zero ? 'checked' : ''} style="width:auto;margin-top:2px"> <span><b>🚀 Sem intervalo</b> — manda um atrás do outro, sem esperar</span></label>
        </div>
        ${zero ? `<div class="dsp-alerta">⚠️ <b>Risco alto de bloqueio do número.</b> Sem intervalo, o WhatsApp percebe envio em massa muito rápido, principalmente para quem não tem seu contato. Use para listas pequenas ou de clientes que já falam com você. Se quiser um respiro, coloque uma pausa a cada X envios logo abaixo.</div>`
          : auto ? '' : `<div class="dsp-mini">Os dois números iguais = tempo exato. Mínimo de 2 min para não arriscar bloqueio.</div>`}
        <div class="dsp-grade">
          ${auto ? '' : `<label>Pausar a cada (envios, 0 = sem pausa)<input type="number" min="0" data-cfg="lote" value="${cfg.lote}"></label>
          <label>Pausa de (minutos)<input type="number" min="1" data-cfg="pausaLote" value="${cfg.pausaLote}"></label>`}
          <label>Limite por dia<input type="number" min="1" data-cfg="limiteDia" value="${cfg.limiteDia}"></label>
        </div>

        ${st.contatos.length ? `<div class="dsp-mini">Tempo estimado: <b>${mmss((tempoMedio + pausas) * 1000)}</b> para ${qtd} contato(s)${qtd > cfg.limiteDia ? `, em ${Math.ceil(qtd / cfg.limiteDia)} dias (limite de ${cfg.limiteDia}/dia)` : ''}.</div>` : ''}
      </div>`;
  }

  // ---------- Trava de engajamento: quadrinho + configuração ----------
  let travaPedindo = false;
  async function atualizarTrava() {
    if (travaPedindo || !window.IS.trava) return;
    travaPedindo = true;
    try {
      const s = await window.IS.trava.status(false);
      if (!s || !s.ok) return;
      const antes = JSON.stringify(st.trava && { a: st.trava.alarme, g: st.trava.global, o: st.trava.origens?.disparo, i: st.trava.ignoradosHoje });
      st.trava = s;
      const depois = JSON.stringify({ a: s.alarme, g: s.global, o: s.origens?.disparo, i: s.ignoradosHoje });
      if (antes !== depois && st.aberto) redesenhar();
    } finally {
      travaPedindo = false;
    }
  }
  try { chrome.storage.onChanged.addListener((m, area) => { if (area === 'local' && (m.travaEstado || m.travaLog)) atualizarTrava(); }); } catch (_) { /* recarregada */ }
  setInterval(() => { if (st.aberto) atualizarTrava(); }, 30000);

  const TRAVA_COR = { verde: ['🟢', 'normal'], amarelo: ['🟡', 'intervalo dobrado'], vermelho: ['🔴', 'pausado'], medindo: ['⚪', 'medindo…'] };
  function htmlTravaQuadro() {
    const s = st.trava;
    const cfgT = normalizarCfg(st.cfg).trava;
    if (!s) return '<div class="dsp-trava"><div class="dsp-mini">Trava de engajamento: carregando…</div></div>';
    const o = s.origens?.disparo;
    const n = o?.numeros || { enviados: 0, responderam: 0, ignoraram: 0, taxa: null, maduras: 0 };
    const stt = !cfgT.ligada ? 'desligada' : o?.status || 'medindo';
    const [bola, txt] = stt === 'desligada' ? ['⚫', 'desligada'] : TRAVA_COR[stt];
    let motivo = '';
    if (s.alarme) motivo = `<div class="dsp-trava-motivo">⚠️ ${esc(s.alarme.motivo)}</div><button type="button" class="dsp-btn dsp-ver" data-trava-retomar="alarme">Retomar</button>`;
    else if (s.global) motivo = `<div class="dsp-trava-motivo">⏸️ ${esc(s.global.motivo)}</div><button type="button" class="dsp-btn dsp-sec2" data-trava-retomar="global">Retomar mesmo assim</button>`;
    else if (o?.pausa) motivo = `<div class="dsp-trava-motivo">⏸️ ${esc(o.pausa.motivo)}</div><button type="button" class="dsp-btn dsp-sec2" data-trava-retomar="disparo">Retomar mesmo assim</button>`;
    else if (stt === 'amarelo') motivo = `<div class="dsp-mini">🟡 Poucas respostas: o tempo entre os envios está dobrado até a próxima medição (${o.proximaMedicao} envios).</div>`;
    else if (stt === 'medindo' && cfgT.ligada) motivo = `<div class="dsp-mini">Medindo… a taxa só conta mensagens enviadas há mais de ${cfgT.janelaMin} min (precisa de ${cfgT.cada}; tem ${n.maduras}).</div>`;
    return `<div class="dsp-trava${s.alarme || s.global || o?.pausa ? ' on' : ''}">
      <div class="dsp-tit" style="justify-content:space-between">🛡️ Trava de engajamento — hoje <span class="dsp-mini">${bola} ${txt}</span></div>
      <div class="dsp-placar dsp-placar5">
        <div><b>${n.enviados}</b><span>enviados</span></div>
        <div><b>${n.responderam}</b><span>responderam</span></div>
        <div><b>${n.ignoraram}</b><span>ignoraram</span></div>
        <div><b>${n.taxa == null ? '—' : n.taxa + '%'}</b><span>taxa</span></div>
        <div><b>${bola}</b><span>${txt}</span></div>
      </div>
      ${motivo}
      <div class="dsp-mini">Ignorados hoje somando esteiras e disparo: <b>${s.ignoradosHoje}/${s.limiteDia}</b> (no limite, tudo pausa até amanhã).</div>
    </div>`;
  }
  function htmlTravaCfg() {
    const t = normalizarCfg(st.cfg).trava;
    return `<div class="dsp-sec" style="gap:6px">
        <label class="dsp-mini" style="display:flex;align-items:flex-start;gap:6px;color:inherit"><input type="checkbox" data-cfg-trava-bool="ligada" ${t.ligada ? 'checked' : ''} style="width:auto;margin-top:2px"> <span><b>🛡️ Trava de engajamento</b> — mede quantos responderam e freia este disparo se muita gente ignorar</span></label>
        ${t.ligada ? `<div class="dsp-grade">
          <label>Normal a partir de (% que respondeu)<input type="number" min="1" max="100" data-cfg-trava="verde" value="${t.verde}"></label>
          <label>Abaixo de (%) pausa até amanhã<input type="number" min="0" max="100" data-cfg-trava="amarelo" value="${t.amarelo}"></label>
          <label>Medir a cada (envios)<input type="number" min="3" max="100" data-cfg-trava="cada" value="${t.cada}"></label>
          <label>Esperar resposta por (minutos)<input type="number" min="10" max="1440" data-cfg-trava="janelaMin" value="${t.janelaMin}"></label>
        </div>
        <div class="dsp-mini">Entre ${t.amarelo}% e ${t.verde}%: o tempo entre os envios dobra. O 1º contato de lead novo não é afetado.</div>` : ''}
      </div>`;
  }

  function htmlRodando() {
    const c = st.campanha;
    const t = contagem(c);
    const pct = t.total ? Math.round(((t.enviado + t.erro + t.pulado) / t.total) * 100) : 0;
    const ultimos = c.contatos.filter(x => x.status !== 'pendente').sort((a, b) => (b.em || 0) - (a.em || 0)).slice(0, 40);
    const marca = { enviado: '✅', erro: '⚠️', pulado: '⏭️', enviando: '⏳' };
    return `
      ${avisos()}
      <div class="dsp-mini">${esc(c.origem)} · criado em ${new Date(c.criada).toLocaleString('pt-BR')}</div>
      <div class="dsp-placar">
        <div><b>${t.enviado}</b><span>enviados</span></div>
        <div><b>${t.pendente}</b><span>na fila</span></div>
        <div><b>${t.erro}</b><span>com erro</span></div>
        <div><b>${t.pulado}</b><span>pulados</span></div>
      </div>
      <div class="dsp-barra"><i style="width:${pct}%"></i></div>

      ${c.status === 'rodando'
        ? st.atual
          ? `<div class="dsp-ok">⏳ Enviando para <b>${esc(st.atual.nome || telBonito(st.atual.telefone))}</b>…${st.atual.repetido ? ` <span style="color:#7a4b00">🔁 já tinha recebido disparo ${esc(quandoFoi(st.atual.repetido))}</span>` : ''}</div>`
          : st.espera
            ? `<div class="dsp-sec"><div class="dsp-mini" style="text-align:center">${esc(st.espera)}</div>${st.proximoEm ? `<div class="dsp-contagem" id="dsp-contagem">${mmss(st.proximoEm - Date.now())}</div>` : ''}</div>`
            : '<div class="dsp-mini">Preparando…</div>'
        : `<div class="dsp-alerta">⏸️ Pausado. ${t.pendente ? `Faltam ${t.pendente}.` : ''} Deixe o WhatsApp Web aberto e clique em Continuar.</div>`}
      <div class="dsp-mini">Deixe esta aba do WhatsApp aberta e na frente: cada envio abre a conversa aqui mesmo e volta para onde você estava (evite digitar durante o envio). Se chegar um lead novo, o 1º contato passa na frente.</div>
      ${ultimos.length ? `<div class="dsp-mini">Clique em um enviado para ver a mensagem que ele recebeu (<mark>destacado</mark> = o que variou).</div><div class="dsp-log">${ultimos.map(linhaLog).join('')}</div>` : ''}`;
  }

  function linhaLog(x) {
    const marca = { enviado: '✅', erro: '⚠️', pulado: '⏭️', enviando: '⏳' };
    const info = esc(x.status === 'enviado' ? (x.em ? new Date(x.em).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' }) : '') : x.erro || '');
    const cab = `<span>${marca[x.status] || ''}</span><b>${esc(x.nome || telBonito(x.telefone))}</b>${x.prep ? `<span class="dsp-mini" title="Antes do envio">${esc(x.prep)}</span>` : ''}${x.repetido && x.status === 'enviado' ? `<span class="dsp-mini" title="Já tinha recebido disparo ${esc(quandoFoi(x.repetido))}">🔁 de novo</span>` : ''}<span class="dsp-mini">${info}</span>`;
    if (x.status === 'enviado' && x.textoEnviado) {
      return `<details class="dsp-enviado"><summary>${cab}</summary><div class="dsp-previa">${marcasHtml(x.textoEnviado.replace(/^\s*===\s*$/gm, '— — —'))}</div></details>`;
    }
    return `<div>${cab}</div>`;
  }

  function htmlFim() {
    const c = st.campanha;
    const t = contagem(c);
    return `
      <div class="dsp-ok" style="font-size:14px">✅ Disparo concluído: <b>${t.enviado}</b> enviado(s)${t.erro ? `, ${t.erro} com erro` : ''}${t.pulado ? `, ${t.pulado} pulado(s)` : ''}.</div>
      <div class="dsp-mini">${esc(c.origem)}</div>
      ${t.enviado ? `<div class="dsp-sec"><div class="dsp-tit">O que cada um recebeu</div><div class="dsp-mini"><mark>Destacado</mark> = o que variou. O relatório traz a mensagem de cada um.</div><div class="dsp-log">${c.contatos.filter(x => x.status === 'enviado').map(linhaLog).join('')}</div></div>` : ''}
      ${t.erro ? `<div class="dsp-sec"><div class="dsp-tit">Com erro</div><div class="dsp-log">${c.contatos.filter(x => x.status === 'erro').map(x => `<div><span>⚠️</span><b>${esc(x.nome || telBonito(x.telefone))}</b><span class="dsp-mini">${esc(x.erro)}</span></div>`).join('')}</div>
        <button type="button" class="dsp-btn dsp-sec2" data-reenviar-erros>Tentar de novo os com erro</button></div>` : ''}`;
  }

  function render() {
    botao();
    if (!st.aberto) return;
    estilos();
    let raiz = document.getElementById('is-dsp');
    if (!raiz) {
      raiz = document.createElement('div');
      raiz.id = 'is-dsp';
      document.body.appendChild(raiz);
      raiz.addEventListener('click', aoClicar);
      raiz.addEventListener('input', aoDigitar);
      raiz.addEventListener('change', aoMudar);
      raiz.addEventListener('keydown', ev => ev.stopPropagation()); // o WhatsApp não rouba o teclado
      ativarArrastar(raiz);
    }
    const rolagem = raiz.querySelector('.dsp-corpo')?.scrollTop || 0;
    const corpo = st.tela === 'fim' ? htmlFim() : st.tela === 'rodando' ? htmlRodando() : htmlNovo();
    const c = st.campanha;
    let rodape = '';
    if (st.tela === 'novo') rodape = `<button type="button" class="dsp-btn dsp-ver" data-iniciar ${st.contatos.length ? '' : 'disabled'}>▶ Iniciar disparo para ${st.contatos.length} contato(s)</button>`;
    else if (st.tela === 'rodando') rodape = c.status === 'rodando'
      ? `<button type="button" class="dsp-btn dsp-sec2" data-pausar>⏸ Pausar</button><button type="button" class="dsp-btn dsp-perigo" data-parar>⏹ Encerrar</button>`
      : `<button type="button" class="dsp-btn dsp-ver" data-continuar ${rodandoLoop ? 'disabled' : ''}>▶ Continuar</button><button type="button" class="dsp-btn dsp-sec2" data-relatorio>⬇ Relatório</button><button type="button" class="dsp-btn dsp-perigo" data-parar>⏹ Encerrar</button>`;
    else rodape = `<button type="button" class="dsp-btn dsp-sec2" data-relatorio>⬇ Baixar relatório</button><button type="button" class="dsp-btn dsp-pri" data-nova>Novo disparo</button>`;
    // não redesenha por cima de um campo que está sendo digitado
    const foco = document.activeElement && raiz.contains(document.activeElement) && /INPUT|TEXTAREA/.test(document.activeElement.tagName) ? document.activeElement : null;
    if (foco && st.tela === 'novo' && !raiz.dataset.forcar) return;
    delete raiz.dataset.forcar;
    raiz.innerHTML = `
      <div class="dsp-top"><h2>📣 DISPARO</h2><button type="button" class="dsp-x" data-fechar title="Fechar (o disparo continua)">✕</button></div>
      <div class="dsp-corpo">${corpo}</div>
      <div class="dsp-rodape">${rodape}</div>`;
    raiz.querySelector('.dsp-corpo').scrollTop = rolagem;
  }
  const redesenhar = () => {
    const raiz = document.getElementById('is-dsp');
    if (raiz) raiz.dataset.forcar = '1';
    render();
  };

  function atualizarContagem() {
    botao();
    const el = document.getElementById('dsp-contagem');
    if (el && st.proximoEm) el.textContent = mmss(st.proximoEm - Date.now());
    else if (st.aberto && st.tela === 'rodando' && !document.getElementById('dsp-contagem') && st.proximoEm) render();
  }

  function ativarArrastar(raiz) {
    raiz.addEventListener('mousedown', ev => {
      const topo = ev.target.closest('.dsp-top');
      if (!topo || ev.target.closest('button')) return;
      const r = raiz.getBoundingClientRect();
      const dx = ev.clientX - r.left, dy = ev.clientY - r.top;
      const mover = e => {
        raiz.style.left = `${Math.max(0, Math.min(window.innerWidth - 120, e.clientX - dx))}px`;
        raiz.style.top = `${Math.max(0, Math.min(window.innerHeight - 60, e.clientY - dy))}px`;
        raiz.style.transform = 'none';
      };
      const soltar = () => { document.removeEventListener('mousemove', mover); document.removeEventListener('mouseup', soltar); };
      document.addEventListener('mousemove', mover);
      document.addEventListener('mouseup', soltar);
      ev.preventDefault();
    });
  }

  function aoDigitar(ev) {
    const el = ev.target;
    if (el.id === 'dsp-msg') { st.mensagem = el.value; st.previa = ''; st.textoAntesSpin = null; }
    else if (el.id === 'dsp-planilha') st.textoPlanilha = el.value;
    else if (el.dataset.legendaTexto) {
      const a = st.anexos.find(x => x.id === el.dataset.legendaTexto);
      if (a) a.legendaTexto = el.value;
      st.previa = '';
    }
    else if (el.dataset.cfgMin) st.cfg[el.dataset.cfgMin] = Math.round(Number(String(el.value).replace(',', '.')) * 60);
    else if (el.dataset.cfg) st.cfg[el.dataset.cfg] = el.type === 'time' ? el.value : Number(el.value);
    else if (el.dataset.cfgTrava) st.cfg.trava = { ...(st.cfg.trava || CFG_PADRAO.trava), [el.dataset.cfgTrava]: Number(el.value) };
  }
  function aoMudar(ev) {
    const el = ev.target;
    if (el.dataset.et) { st.marcadas[el.dataset.et] = el.checked; return; }
    if (el.dataset.mapa && st.mapa) {
      st.mapa[el.dataset.mapa] = Number(el.value);
      return carregarDaPlanilha(true);
    }
    if (el.dataset.repetir) { st.repetir = el.dataset.repetir; st.erro = ''; return redesenhar(); }
    if (el.dataset.tempo) {
      st.cfg.tempoAuto = el.dataset.tempo === 'auto';
      st.cfg.semIntervalo = el.dataset.tempo === 'zero';
      if (st.cfg.semIntervalo && !(Number(st.cfg.lote) > 0)) { st.cfg.lote = 0; }
      st.cfg = normalizarCfg(st.cfg);
      chrome.storage.local.set({ [CHAVE_CFG]: st.cfg }).catch(() => {});
      return redesenhar();
    }
    if (el.dataset.cfgMin || el.dataset.cfg) {
      st.cfg = normalizarCfg(st.cfg);
      chrome.storage.local.set({ [CHAVE_CFG]: st.cfg }).catch(() => {});
    }
    if (el.dataset.cfgTrava || el.dataset.cfgTravaBool) {
      if (el.dataset.cfgTravaBool) st.cfg.trava = { ...(st.cfg.trava || CFG_PADRAO.trava), ligada: el.checked };
      st.cfg = normalizarCfg(st.cfg);
      chrome.storage.local.set({ [CHAVE_CFG]: st.cfg }).catch(() => {});
      if (window.IS.trava) window.IS.trava.cfg({ origem: 'disparo', nome: 'Disparo', cfg: st.cfg.trava });
      return redesenhar();
    }
    if ('cfgPrepEt' in el.dataset) {
      st.cfg.prepEtiqueta = el.value;
      st.cfg = normalizarCfg(st.cfg);
      chrome.storage.local.set({ [CHAVE_CFG]: st.cfg }).catch(() => {});
      return redesenhar();
    }
    if (el.dataset.cfgBool) {
      st.cfg[el.dataset.cfgBool] = el.checked;
      chrome.storage.local.set({ [CHAVE_CFG]: normalizarCfg(st.cfg) }).catch(() => {});
      return redesenhar();
    }
    if (el.dataset.legenda) {
      const a = st.anexos.find(x => x.id === el.dataset.legenda);
      if (a) { a.semLegenda = !el.checked; delete a.legenda; }
      st.previa = '';
      chrome.storage.local.set({ [CHAVE_ANEXOS]: st.anexos }).catch(() => {});
      return redesenhar();
    }
    if (el.dataset.legendaTexto) chrome.storage.local.set({ [CHAVE_ANEXOS]: st.anexos }).catch(() => {});
    if (el.dataset.cfg || el.dataset.cfgMin || el.id === 'dsp-msg' || el.dataset.legendaTexto) redesenhar(); // atualiza avisos e estimativa ao sair do campo
  }

  async function aoClicar(ev) {
    const alvo = ev.target.closest('button');
    if (!alvo) return;
    const d = alvo.dataset;
    if ('fechar' in d) return fechar();
    st.erro = ''; st.aviso = '';
    if (d.fonte) { st.fonte = d.fonte; return redesenhar(); }
    if ('atualizarEt' in d) { st.etiquetas = undefined; redesenhar(); return listarEtiquetas(); }
    if ('carregarEt' in d) return carregarDasEtiquetas();
    if ('carregarPl' in d) return carregarDaPlanilha();
    if (d.inserirSpin) {
      const ta = document.getElementById('is-dsp')?.querySelector('#dsp-msg');
      const tag = d.inserirSpin;
      if (ta) {
        const ini = ta.selectionStart ?? st.mensagem.length;
        const fim = ta.selectionEnd ?? ini;
        st.mensagem = st.mensagem.slice(0, ini) + tag + st.mensagem.slice(fim);
      } else st.mensagem += tag;
      st.previa = '';
      return redesenhar();
    }
    if (d.inserirVar) {
      const ta = document.getElementById('is-dsp')?.querySelector('#dsp-msg');
      const tag = `{{${d.inserirVar}}}`;
      if (ta) {
        const ini = ta.selectionStart ?? st.mensagem.length;
        const fim = ta.selectionEnd ?? ini;
        st.mensagem = st.mensagem.slice(0, ini) + tag + st.mensagem.slice(fim);
      } else st.mensagem += tag;
      st.previa = '';
      return redesenhar();
    }
    if ('csv' in d) return lerCsv();
    if ('anexar' in d) return escolherAnexos();
    if (d.tirarAnexo) { st.anexos = st.anexos.filter(a => a.id !== d.tirarAnexo); return redesenhar(); }
    if ('gerarSpin' in d) {
      if (!st.mensagem.trim()) { st.erro = 'Escreva a mensagem primeiro.'; return redesenhar(); }
      const novo = gerarSpintax(st.mensagem);
      if (novo === st.mensagem) { st.aviso = 'Não achei palavras com sinônimo para variar. Você pode escrever {opção 1|opção 2} à mão.'; return redesenhar(); }
      st.textoAntesSpin = st.mensagem;
      st.mensagem = novo;
      st.previa = '';
      st.aviso = `Pronto: ${combinacoes(novo).toLocaleString('pt-BR')} combinações. Confira e ajuste o que quiser.`;
      return redesenhar();
    }
    if (d.gerarSpinLegenda) {
      const a = st.anexos.find(x => x.id === d.gerarSpinLegenda);
      if (a && String(a.legendaTexto || '').trim()) {
        const novo = gerarSpintax(a.legendaTexto);
        if (novo === a.legendaTexto) st.aviso = 'Não achei palavras com sinônimo na legenda. Você pode escrever {opção 1|opção 2} à mão.';
        else { a.legendaTexto = novo; st.aviso = `Legenda com ${combinacoes(novo).toLocaleString('pt-BR')} combinações.`; }
        chrome.storage.local.set({ [CHAVE_ANEXOS]: st.anexos }).catch(() => {});
        st.previa = '';
      }
      return redesenhar();
    }
    if ('desfazerSpin' in d) {
      if (st.textoAntesSpin != null) st.mensagem = st.textoAntesSpin;
      st.textoAntesSpin = null;
      st.previa = '';
      return redesenhar();
    }
    if ('previa' in d) {
      const exemplos = st.contatos.length ? st.contatos.slice(0, 3) : [{ nome: 'Maria Silva' }, { nome: 'João' }, { nome: 'Ana' }];
      const auto = st.cfg.autoVariar !== false;
      const um = ex => {
        const texto = st.mensagem.trim() ? montarTexto(st.mensagem, ex, auto, true).replace(/^\s*===\s*$/gm, '— — —') : '';
        const anexos = st.anexos.map(x => {
          const leg = String(x.legendaTexto || '').trim() ? montarTexto(x.legendaTexto, ex, true, true) : !x.semLegenda && (x.type || '').startsWith('image/') ? '(o texto da mensagem acima vai como legenda desta imagem)' : '';
          return `📎 ${x.name}${leg ? `\n   Legenda: ${leg}` : ''}`;
        });
        return [texto, ...anexos].filter(Boolean).join('\n');
      };
      st.previa = (st.mensagem.trim() || st.anexos.length) ? exemplos.map(ex => ({ nome: ex.nome || telBonito(ex.telefone), texto: um(ex) })) : '';
      if (!st.previa) st.erro = 'Escreva a mensagem ou anexe um arquivo.';
      return redesenhar();
    }
    if ('iniciar' in d) return iniciar();
    if ('pausar' in d) { if (st.campanha) { st.campanha.status = 'pausado'; await salvarCampanha(); } return redesenhar(); }
    if ('continuar' in d) { st.tela = 'rodando'; return rodar(); }
    if ('parar' in d) {
      if (!st.campanha) return;
      st.campanha.status = 'concluido';
      for (const x of st.campanha.contatos) if (x.status === 'pendente' || x.status === 'enviando') { x.status = 'pulado'; x.erro = 'disparo encerrado'; }
      st.tela = 'fim';
      await salvarCampanha();
      return redesenhar();
    }
    if ('reenviar-erros' in d || 'reenviarErros' in d) {
      for (const x of st.campanha.contatos) if (x.status === 'erro') { x.status = 'pendente'; x.erro = ''; x.envioId = uuid(); }
      st.campanha.status = 'pausado';
      st.tela = 'rodando';
      await salvarCampanha();
      return rodar();
    }
    if ('relatorio' in d) return baixarRelatorio();
    if ('nova' in d) return novaCampanha();
  }

  function iniciarModulo() {
    estilos();
    carregar().then(() => lerLigado());
    try {
      chrome.storage.onChanged.addListener((mud, area) => { if (area === 'local' && mud.ferramentasWA) lerLigado(); });
    } catch (_) { /* extensão recarregada */ }
    setInterval(botao, 5000); // o WhatsApp às vezes refaz o <body>
  }

  return { iniciar: iniciarModulo, _st: st, _htmlNovo: () => htmlNovo(), _lerTabela: lerTabela, _analisarTabela: analisarTabela, _montarTexto: montarTexto, _combinacoes: combinacoes, _telInternacional: telInternacional };
})();

if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', () => window.IS.Disparo.iniciar());
else window.IS.Disparo.iniciar();
