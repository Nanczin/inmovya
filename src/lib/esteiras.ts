// Esteiras de follow-up dentro do Inmovya.
// O Inmovya guarda esteiras, passos e em que passo cada lead está;
// a extensão Inmovya Scale apenas envia a mensagem no WhatsApp Web.
import { spin } from "@/lib/spintax";
import { supabase } from "@/integrations/supabase/client";
import { supabaseComOrigem } from "@/lib/historicoAcoes";

// envios e limpezas automáticas da esteira aparecem no Histórico de ações como "Esteira"
const supaEsteira = supabaseComOrigem("esteira");
export interface Esteira {
  id: string;
  nome: string;
  ordem: number;
  ao_concluir_tag: string | null;
  ao_concluir_etapa?: string | null; // coluna do Negócios para onde o lead vai ao terminar (ex.: "Perdido")
  ao_concluir_dias?: number | null; // dias sem resposta depois do último passo antes de finalizar
  etapa_final?: string | null; // coluna do passo que encerra a esteira (ex.: "P3"); vazio = o último passo
  etapa?: string | null; // etapa de Negócios ligada (ex.: "20%")
  scale_id?: string | null;
  created_at?: string;
}

/** Sugere a etapa de Negócios pelo nome da esteira do Scale (ex.: "Esteira 50%" -> "50%"). */
export const etapaPeloNome = (nome: string): string | null => {
  const n = String(nome || "").toLowerCase();
  if (/\b20\s*%?/.test(n)) return "20%";
  if (/\b50\s*%?/.test(n)) return "50%";
  if (/\b(70|75)\s*%?/.test(n)) return "70%";
  if (/\b90\s*%?/.test(n)) return "90%";
  return null;
};

export interface EsteiraPasso {
  id: string;
  esteira_id: string;
  ordem: number;
  titulo: string;
  mensagem: string;
  dias_espera: number;
  so_colar: boolean;
  scale_id?: string | null;
  anexos?: EsteiraAnexo[] | null;
  etapa?: string | null; // coluna do Negócios para onde o card vai quando este passo é enviado (ex.: "P3")
}

// ---------- Anexos (PDF, vídeo, imagem, áudio, documentos...) ----------
// Igual ao Inmovya Scale: o arquivo fica guardado DENTRO DA EXTENSÃO (armazenamento ilimitado que o Chrome não apaga).
// Reservas: uma cópia no navegador e outra na nuvem do Inmovya. O envio tenta extensão → navegador → nuvem
// e, se achar numa reserva, devolve o arquivo para a extensão.
export interface EsteiraAnexo {
  local_id?: string; // atalho do arquivo guardado neste computador
  path?: string; // cópia na nuvem (Storage), usada se o arquivo sumir do navegador
  native_path?: string; // arquivo ORIGINAL no computador (igual ao Scale): lido na hora do envio pelo aplicativo auxiliar
  name: string;
  type: string;
  size: number;
  legenda?: string | null; // legenda própria do anexo (aceita {{nome}}, {{saudacao}}...)
  legenda_texto?: boolean; // usa o texto da mensagem escolhida como legenda deste anexo
  depois_de?: number | null; // vai depois da mensagem N (0 = 1ª parte separada por ===); vazio = no fim
}

/** Divide o texto do passo nas mensagens separadas por === (igual à extensão). */
export const partesDaMensagem = (texto: string) => {
  const t = String(texto || "").replace(/\r\n?/g, "\n");
  const partes = t.includes("\n\n===\n\n") ? t.split("\n\n===\n\n") : t.split("===");
  return partes.length ? partes : [""];
};

export const ANEXOS_BUCKET = "esteira-anexos";
export const ANEXO_MAX_MB = 40;

const DB_NOME = "inmovya-anexos";
const abrirDb = () =>
  new Promise<IDBDatabase>((resolve, reject) => {
    const req = indexedDB.open(DB_NOME, 1);
    req.onupgradeneeded = () => req.result.createObjectStore("arquivos");
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
    req.onblocked = () => reject(new Error("O armazenamento de arquivos está travado por outra aba do Inmovya. Feche as outras abas e tente de novo."));
  });
const idb = async <T,>(modo: IDBTransactionMode, fn: (st: IDBObjectStore) => IDBRequest<T>) => {
  // nunca fica travado em silêncio: em 20 s dá erro
  let timer = 0;
  const limite = new Promise<never>((_, reject) => {
    timer = window.setTimeout(() => reject(new Error("O navegador não respondeu ao guardar o arquivo. Recarregue a página (F5) e tente de novo.")), 20000);
  });
  try {
    return await Promise.race([
      (async () => {
        const db = await abrirDb();
        return new Promise<T>((resolve, reject) => {
          const tx = db.transaction("arquivos", modo);
          const req = fn(tx.objectStore("arquivos"));
          req.onsuccess = () => resolve(req.result);
          req.onerror = () => reject(req.error);
          tx.onabort = () => reject(tx.error || new Error("Não consegui guardar o arquivo (espaço do navegador cheio?)."));
        });
      })(),
      limite,
    ]);
  } finally {
    window.clearTimeout(timer);
  }
};

// Anexos novos: uma CÓPIA do arquivo fica guardada neste navegador (IndexedDB), no seu computador,
// nunca no Supabase. Não depende de permissão do Chrome nem de o arquivo continuar na mesma pasta.
export const TIPOS_ANEXO_ACEITOS = ".pdf,.jpg,.jpeg,.jfif,.jfi,.jpe,.pjpeg,.pjp,.png,.webp,.mp4,.mov,.3gp,application/pdf,image/jpeg,image/png,image/webp,video/*";

/** Abre a janela de escolher arquivo (chamar direto no clique). Cancelar devolve lista vazia. */
export function escolherArquivos(accept = TIPOS_ANEXO_ACEITOS): Promise<File[]> {
  return new Promise((resolve) => {
    const input = document.createElement("input");
    input.type = "file";
    input.multiple = true;
    input.accept = accept;
    input.style.display = "none";
    let feito = false;
    const fim = (files: File[]) => {
      if (feito) return;
      feito = true;
      input.remove();
      resolve(files);
    };
    input.addEventListener("change", () => fim(Array.from(input.files || [])));
    input.addEventListener("cancel", () => fim([]));
    document.body.appendChild(input);
    input.click();
  });
}

// ---- guarda na extensão (Inmovya Scale) ----
type RespostaAnexo = { ok: boolean; erro?: string; faltando?: boolean; nome?: string; tipo?: string; data?: string; tem?: Record<string, boolean> };
function pedirAnexoExtensao(op: string, dados: Record<string, any>, esperaMs: number): Promise<RespostaAnexo | null> {
  return new Promise((resolve) => {
    const token = crypto.randomUUID();
    let fim = 0;
    const ouvir = (ev: Event) => {
      const d = (ev as CustomEvent).detail || {};
      if (d.token !== token) return;
      window.clearTimeout(fim);
      window.removeEventListener("INMOVYA_ANEXO_RESULT", ouvir);
      resolve(d as RespostaAnexo);
    };
    fim = window.setTimeout(() => {
      window.removeEventListener("INMOVYA_ANEXO_RESULT", ouvir);
      resolve(null); // extensão desligada ou versão antiga
    }, esperaMs);
    window.addEventListener("INMOVYA_ANEXO_RESULT", ouvir);
    window.dispatchEvent(new CustomEvent("INMOVYA_ANEXO", { detail: { token, op, ...dados } }));
  });
}
const idDoAnexo = (a: EsteiraAnexo) => a.local_id || a.path || "";
export async function guardarNaExtensao(id: string, blob: Blob, nome: string) {
  if (!id) return false;
  const data = await blobParaDataUrl(blob);
  const r = await pedirAnexoExtensao("guardar", { id, nome, tipo: blob.type, data }, 30000);
  return !!r?.ok;
}
async function lerDaExtensao(id: string): Promise<Blob | null> {
  if (!id) return null;
  const r = await pedirAnexoExtensao("ler", { id }, 8000);
  if (!r?.ok || !r.data) return null;
  try {
    return await (await fetch(r.data)).blob();
  } catch {
    return null;
  }
}
async function temNaExtensao(ids: string[]): Promise<Record<string, boolean>> {
  const validos = ids.filter(Boolean);
  if (!validos.length) return {};
  const r = await pedirAnexoExtensao("tem", { ids: validos }, 5000);
  return r?.ok && r.tem ? r.tem : {};
}

/**
 * Escolhe arquivos ORIGINAIS do computador pelo aplicativo auxiliar do Inmovya Scale (igual aos anexos do Scale):
 * guarda só o caminho; na hora do envio a extensão lê o arquivo do disco. Devolve null se o auxiliar não estiver disponível.
 */
export async function escolherArquivosOriginais(): Promise<EsteiraAnexo[] | null> {
  // só a extensão 1.37.1+ tem essa ponte; sem ela, volta na hora para a janela do navegador
  if (!(await checarExtensao(1500)) || !extensaoAtualizada("1.37.1")) return null;
  return new Promise((resolve) => {
    const token = crypto.randomUUID();
    let fim = 0;
    const ouvir = (ev: Event) => {
      const d = (ev as CustomEvent).detail || {};
      if (d.token !== token) return;
      window.clearTimeout(fim);
      window.removeEventListener("INMOVYA_ESCOLHER_ORIGINAIS_RESULT", ouvir);
      if (!d.ok) return resolve(/cancel/i.test(String(d.error || "")) ? [] : null);
      resolve(
        (Array.isArray(d.files) ? d.files : [])
          .filter((f: any) => f && f.path)
          .map((f: any) => ({ local_id: crypto.randomUUID(), native_path: String(f.path), name: f.name || String(f.path).split(/[\\/]/).pop() || "arquivo", type: f.type || "application/octet-stream", size: Number(f.size) || 0 }))
      );
    };
    // a janela de escolher arquivo fica aberta enquanto a pessoa escolhe: espera bastante
    fim = window.setTimeout(() => {
      window.removeEventListener("INMOVYA_ESCOLHER_ORIGINAIS_RESULT", ouvir);
      resolve(null);
    }, 10 * 60 * 1000);
    window.addEventListener("INMOVYA_ESCOLHER_ORIGINAIS_RESULT", ouvir);
    window.dispatchEvent(new CustomEvent("INMOVYA_ESCOLHER_ORIGINAIS", { detail: { token } }));
  });
}

/** Pede ao Chrome para não apagar os arquivos guardados (armazenamento persistente). */
export function pedirArmazenamentoPersistente() {
  try {
    (navigator as any).storage?.persist?.().catch(() => {});
  } catch {
    /* ignora */
  }
}

/** Sobe uma cópia do arquivo para a nuvem do Inmovya e devolve o caminho (ou null se não der). */
export async function subirCopiaNaNuvem(blob: Blob, local_id: string, nome: string): Promise<string | null> {
  try {
    const { data } = await supabase.auth.getSession();
    const uid = data?.session?.user?.id;
    if (!uid) return null;
    const seguro = String(nome || "arquivo").normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/[^A-Za-z0-9._-]+/g, "_").slice(-80);
    const path = `${uid}/${local_id}/${seguro}`;
    const { error } = await supabase.storage.from(ANEXOS_BUCKET).upload(path, blob, { upsert: true, contentType: blob.type || "application/octet-stream" });
    return error ? null : path;
  } catch {
    return null;
  }
}

/** Guarda a cópia do arquivo neste navegador (e na nuvem) e devolve o anexo. */
export async function guardarArquivoNoNavegador(f: File): Promise<EsteiraAnexo> {
  if (f.size > ANEXO_MAX_MB * 1024 * 1024) throw new Error(`${f.name} tem mais de ${ANEXO_MAX_MB} MB.`);
  pedirArmazenamentoPersistente();
  const local_id = crypto.randomUUID();
  await idb("readwrite", (st) => st.put(f, local_id));
  await guardarNaExtensao(local_id, f, f.name).catch(() => false);
  const path = await subirCopiaNaNuvem(f, local_id, f.name);
  return { local_id, ...(path ? { path } : {}), name: f.name, type: f.type || "application/octet-stream", size: f.size };
}

/** O que está guardado pode ser a cópia (File/Blob) ou o atalho antigo para o arquivo (FileSystemFileHandle). */
const ehCopia = (v: any): v is Blob => typeof Blob !== "undefined" && v instanceof Blob;

export const anexosLocaisSuportados = () => typeof (window as any).showOpenFilePicker === "function";

/** Abre a janela do computador para escolher arquivos (qualquer tipo). */
export async function escolherArquivosDoComputador(): Promise<EsteiraAnexo[]> {
  if (!anexosLocaisSuportados()) throw new Error("Use o Google Chrome (ou Edge) no computador para anexar arquivos.");
  let handles: any[] = [];
  try {
    handles = await (window as any).showOpenFilePicker({
      multiple: true,
      excludeAcceptAllOption: false, // "Todos os arquivos" continua disponível
      types: [
        { description: "PDF e imagens (JPG, PNG)", accept: { "application/pdf": [".pdf"], "image/jpeg": [".jpg", ".jpeg", ".jfif", ".jfi", ".jpe", ".pjpeg", ".pjp"], "image/png": [".png"], "image/webp": [".webp"] } },
        { description: "Vídeos", accept: { "video/*": [".mp4", ".mov", ".3gp"] } },
      ],
    });
  } catch (err: any) {
    if (err?.name === "AbortError") return [];
    throw err;
  }
  const out: EsteiraAnexo[] = [];
  for (const h of handles) {
    const f: File = await h.getFile();
    if (f.size > ANEXO_MAX_MB * 1024 * 1024) throw new Error(`${f.name} tem mais de ${ANEXO_MAX_MB} MB.`);
    const local_id = crypto.randomUUID();
    // guarda a cópia do arquivo (não o atalho): não precisa pedir permissão depois
    await idb("readwrite", (st) => st.put(f, local_id));
    await guardarNaExtensao(local_id, f, f.name).catch(() => false);
    const path = await subirCopiaNaNuvem(f, local_id, f.name);
    out.push({ local_id, ...(path ? { path } : {}), name: f.name, type: f.type || "application/octet-stream", size: f.size });
  }
  return out;
}

/** Guarda o atalho de um arquivo já escolhido (ex.: arrastado para a tela) e devolve o id. */
export async function guardarAtalhoDeArquivo(handle: any) {
  const local_id = crypto.randomUUID();
  await idb("readwrite", (st) => st.put(handle, local_id));
  return local_id;
}

/** Lê do computador um arquivo guardado pelo atalho (precisa da permissão de leitura do Chrome). */
export async function lerArquivoLocal(local_id: string, nome = "arquivo"): Promise<File> {
  const h: any = await idb("readonly", (st) => st.get(local_id)).catch(() => null);
  if (!h) throw new Error(`O arquivo ${nome} não está neste computador. Anexe de novo no template.`);
  if (ehCopia(h)) return h instanceof File ? h : new File([h], nome, { type: h.type });
  const p = await h.queryPermission?.({ mode: "read" });
  if (p && p !== "granted") throw new Error(`Sem permissão para ler ${nome}. Clique em "Liberar arquivos" no disparo automático.`);
  try {
    return await h.getFile();
  } catch {
    throw new Error(`Não consegui abrir ${nome} (foi movido, apagado ou sem permissão).`);
  }
}

export async function esquecerArquivoLocal(local_id: string) {
  await idb("readwrite", (st) => st.delete(local_id)).catch(() => {});
}

/** Pede ao Chrome a permissão de leitura (precisa ser chamado logo após um clique). */
export async function liberarArquivosLocais(anexos: EsteiraAnexo[]) {
  const faltando: string[] = [];
  const naExt = await temNaExtensao(anexos.map(idDoAnexo));
  for (const a of anexos) {
    if (a.native_path) continue; // original no computador: a extensão lê na hora
    if (naExt[idDoAnexo(a)]) continue; // guardado na extensão: pronto para enviar
    if (!a.local_id) continue;
    const h: any = await idb("readonly", (st) => st.get(a.local_id!)).catch(() => null);
    if (!h) {
      if (!a.path) faltando.push(a.name); // com cópia na nuvem, o envio baixa de lá
      continue;
    }
    if (ehCopia(h)) continue; // cópia guardada: não precisa de permissão
    if (a.path && (await h.queryPermission?.({ mode: "read" }).catch(() => "prompt")) !== "granted") continue; // usa a da nuvem
    let p = await h.queryPermission?.({ mode: "read" });
    if (p !== "granted") p = await h.requestPermission?.({ mode: "read" });
    if (p !== "granted") {
      faltando.push(a.name);
      continue;
    }
    // liberado: guarda uma cópia do arquivo no navegador, para os envios automáticos não pedirem de novo
    try {
      const f = await h.getFile();
      await idb("readwrite", (st) => st.put(f, a.local_id!));
    } catch {
      /* fica com a permissão desta sessão */
    }
  }
  return faltando;
}

/** Quais anexos do computador ainda precisam de um clique para liberar (não pede nada, só confere). */
export async function anexosPrecisandoLiberar(anexos?: EsteiraAnexo[] | null) {
  const faltam: string[] = [];
  const naExt = await temNaExtensao((Array.isArray(anexos) ? anexos : []).map(idDoAnexo));
  for (const a of Array.isArray(anexos) ? anexos : []) {
    if (a.native_path || naExt[idDoAnexo(a)]) continue;
    if (!a.local_id || a.path) continue; // tem cópia na nuvem: não precisa liberar nada
    const h: any = await idb("readonly", (st) => st.get(a.local_id!)).catch(() => null);
    if (!h || ehCopia(h)) continue;
    const p = await h.queryPermission?.({ mode: "read" }).catch(() => "prompt");
    if (p !== "granted") faltam.push(a.name);
  }
  return faltam;
}

const blobParaDataUrl = (blob: Blob) =>
  new Promise<string>((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(String(r.result));
    r.onerror = () => reject(r.error);
    r.readAsDataURL(blob);
  });

/** Lê os anexos do computador e devolve no formato que a extensão envia no WhatsApp. */
export async function prepararAnexosParaEnvio(anexos?: EsteiraAnexo[] | null, leadNome = "", totalPartes = 1, observacoes?: string | null) {
  const lista = Array.isArray(anexos) ? anexos : [];
  const out: { id: string; name: string; type: string; size: number; data: string; nativePath?: string; useCaption: boolean; caption: string; messageIndex: number }[] = [];
  const partesComLegenda = new Set<number>();
  for (const a of lista) {
    if (a.native_path) {
      // original do computador: a extensão lê o arquivo do disco na hora de enviar (igual ao Scale)
      const caption = (a.legenda || "").trim() ? montarMensagem(String(a.legenda), leadNome, observacoes) : "";
      const ultima = Math.max(0, totalPartes - 1);
      const messageIndex = Number.isInteger(a.depois_de) ? Math.min(Math.max(0, a.depois_de as number), ultima) : ultima;
      const useCaption = !caption && !!a.legenda_texto && !partesComLegenda.has(messageIndex);
      if (useCaption) partesComLegenda.add(messageIndex);
      out.push({ id: a.local_id || a.native_path, name: a.name, type: a.type, size: a.size, data: "", nativePath: a.native_path, useCaption, caption, messageIndex });
      continue;
    }
    let blob: Blob | null = await lerDaExtensao(idDoAnexo(a));
    const veioDaExtensao = !!blob;
    if (!blob && a.local_id) {
      const h: any = await idb("readonly", (st) => st.get(a.local_id!)).catch(() => null);
      if (h) {
        try {
          blob = ehCopia(h) ? h : await h.getFile();
        } catch {
          blob = null;
        }
      }
    }
    if (!blob && a.path) {
      // sumiu do navegador (ou sem permissão): baixa a cópia da nuvem e guarda de novo aqui
      const { data, error } = await supabase.storage.from(ANEXOS_BUCKET).download(a.path);
      if (!error && data) {
        blob = data;
        if (a.local_id) await idb("readwrite", (st) => st.put(data, a.local_id!)).catch(() => {});
      }
    }
    if (!blob && (a.local_id || a.path)) {
      throw new Error(`O arquivo ${a.name} não está na extensão, neste computador nem na nuvem. Anexe de novo na esteira.`);
    }
    // achou numa reserva: devolve para a extensão (da próxima vez já sai de lá)
    if (blob && !veioDaExtensao) guardarNaExtensao(idDoAnexo(a), blob, a.name).catch(() => false);
    if (!blob) continue;
    // JFIF (e .jpe/.pjpeg) é JPG com outro nome: o WhatsApp só manda como foto se vier como image/jpeg e .jpg
    const ehJfif = /\.(jfif|jfi|jpe|pjpeg|pjp)$/i.test(a.name || "") || /image\/(pjpeg|jfif)/i.test(blob.type || a.type || "");
    const tipo = ehJfif ? "image/jpeg" : blob.type || a.type;
    const nomeEnvio = ehJfif ? String(a.name || "imagem").replace(/\.(jfif|jfi|jpe|pjpeg|pjp)$/i, "") + ".jpg" : a.name;
    const data = await blobParaDataUrl(blob.type === tipo ? blob : new Blob([blob], { type: tipo }));
    const caption = (a.legenda || "").trim() ? montarMensagem(String(a.legenda), leadNome, observacoes) : "";
    const ultima = Math.max(0, totalPartes - 1);
    const messageIndex = Number.isInteger(a.depois_de) ? Math.min(Math.max(0, a.depois_de as number), ultima) : ultima;
    // só um anexo por mensagem pode levar o texto dela como legenda
    const useCaption = !caption && !!a.legenda_texto && !partesComLegenda.has(messageIndex);
    if (useCaption) partesComLegenda.add(messageIndex);
    out.push({ id: a.local_id || a.path || a.name, name: nomeEnvio, type: tipo, size: a.size, data, useCaption, caption, messageIndex });
  }
  return out;
}

/**
 * Anexos antigos (só no navegador): sobe uma cópia para a nuvem e grava o caminho no passo.
 * Roda sozinho ao abrir as Esteiras; devolve quantos anexos ganharam cópia.
 */
export async function garantirCopiasNaNuvem(passos: { id: string; anexos?: EsteiraAnexo[] | null }[]) {
  pedirArmazenamentoPersistente();
  let feitos = 0;
  // 1) todo anexo guardado também na extensão (igual ao Scale)
  const todos = passos.flatMap((p) => (Array.isArray(p.anexos) ? p.anexos : [])).filter((a) => !a.native_path);
  const naExt = await temNaExtensao(todos.map(idDoAnexo));
  const extensaoRespondeu = Object.keys(naExt).length > 0;
  if (extensaoRespondeu) {
    for (const a of todos) {
      const id = idDoAnexo(a);
      if (!id || naExt[id]) continue;
      let blob: Blob | null = null;
      if (a.local_id) {
        const h: any = await idb("readonly", (st) => st.get(a.local_id!)).catch(() => null);
        if (h && ehCopia(h)) blob = h;
        else if (h && (await h.queryPermission?.({ mode: "read" }).catch(() => "prompt")) === "granted") blob = await h.getFile().catch(() => null);
      }
      if (!blob && a.path) {
        const { data } = await supabase.storage.from(ANEXOS_BUCKET).download(a.path);
        blob = data || null;
      }
      if (blob && (await guardarNaExtensao(id, blob, a.name).catch(() => false))) {
        naExt[id] = true;
        feitos++;
      }
    }
  }
  // 2) reserva na nuvem
  for (const p of passos) {
    const lista = Array.isArray(p.anexos) ? p.anexos : [];
    if (!lista.some((a) => a.local_id && !a.path && !a.native_path)) continue;
    let mudou = false;
    const nova: EsteiraAnexo[] = [];
    for (const a of lista) {
      if (!a.local_id || a.path || a.native_path) {
        nova.push(a);
        continue;
      }
      const h: any = await idb("readonly", (st) => st.get(a.local_id!)).catch(() => null);
      let blob: Blob | null = null;
      if (h && ehCopia(h)) blob = h;
      else if (h && (await h.queryPermission?.({ mode: "read" }).catch(() => "prompt")) === "granted") blob = await h.getFile().catch(() => null);
      const path = blob ? await subirCopiaNaNuvem(blob, a.local_id, a.name) : null;
      if (path) {
        nova.push({ ...a, path });
        mudou = true;
        feitos++;
      } else nova.push(a);
    }
    if (mudou) await supabase.from("esteira_passos").update({ anexos: nova as any }).eq("id", p.id);
  }
  return feitos;
}

/** Quais anexos não estão guardados em lugar nenhum (nem extensão, nem navegador, nem nuvem). */
export async function anexosPerdidos(anexos: EsteiraAnexo[]) {
  const naExt = await temNaExtensao(anexos.map(idDoAnexo));
  const out: string[] = [];
  for (const a of anexos) {
    if (a.native_path || naExt[idDoAnexo(a)] || a.path) continue;
    const h: any = a.local_id ? await idb("readonly", (st) => st.get(a.local_id!)).catch(() => null) : null;
    if (!h) out.push(a.name);
  }
  return out;
}

export async function apagarDaExtensao(id: string) {
  if (id) await pedirAnexoExtensao("apagar", { id }, 5000);
}

export async function removerAnexoDoStorage(path: string) {
  await supabase.storage.from(ANEXOS_BUCKET).remove([path]);
}

export const tamanhoLegivel = (bytes: number) =>
  bytes >= 1024 * 1024 ? `${(bytes / 1024 / 1024).toFixed(1)} MB` : `${Math.max(1, Math.round(bytes / 1024))} KB`;

// Intervalo entre envios (regra: no mínimo 2 minutos, com variação)
export const INTERVALO_MIN_SEG = 120;
export const INTERVALO_MAX_SEG = 180;
export const intervaloAleatorio = () =>
  INTERVALO_MIN_SEG + Math.floor(Math.random() * (INTERVALO_MAX_SEG - INTERVALO_MIN_SEG + 1));

// ---------- Variáveis (mesmas do Scale) ----------
export const primeiroNome = (nome = "") => {
  const n = String(nome || "").normalize("NFC").replace(/\s+/g, " ").trim();
  if (!n) return "";
  const p = n
    .split(" ")
    .map((part) => part.replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}'’-]+$/gu, ""))
    .find((part) => /\p{L}/u.test(part));
  const first = p || n.split(" ")[0];
  return first.charAt(0).toUpperCase() + first.slice(1).toLowerCase();
};

export const saudacao = (d = new Date()) => {
  const h = d.getHours();
  if (h >= 5 && h < 12) return "bom dia";
  if (h >= 12 && h < 18) return "boa tarde";
  return "boa noite";
};

const MEU_NOME_KEY = "inmovya_meu_nome";
export const getMeuNome = () => {
  try {
    return localStorage.getItem(MEU_NOME_KEY) || "";
  } catch {
    return "";
  }
};
export const setMeuNome = (v: string) => {
  try {
    localStorage.setItem(MEU_NOME_KEY, v);
  } catch {
    /* ignore */
  }
};

// Texto usado no {{empreendimento}} quando a descrição do lead não traz o empreendimento
export const EMPREENDIMENTO_PADRAO = "imóveis";

const semAcentoEmp = (s: string) =>
  String(s || "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/[^\p{L}\p{N}]+/gu, " ").toLowerCase().trim();

// Textos que ocupam o campo mas não são um projeto (ex.: "Informar empreendimento", "não informado", "-")
const naoEhProjeto = (texto: string) => {
  const t = semAcentoEmp(texto);
  if (!t) return true;
  if (/^(informar|informe|preencher|definir|a definir|sem|nenhum|qual|cadastrar)( o| um)? (empreendimento|empreendimentos|projeto|imovel|produto)$/.test(t)) return true;
  if (/^(empreendimento|projeto|imovel) (nao informado|a definir|indefinido)$/.test(t)) return true;
  return /^(n a|na|nao informado|nao informou|a definir|indefinido|nenhum|sem|null|undefined|empreendimento|projeto)$/.test(t);
};

/**
 * Nome do projeto que o lead procura, lido da descrição (observações) do lead.
 * - "Empreendimento: X" em qualquer linha -> X
 * - Cadastro do Bitrix ("692363: Nome do Lead | Nurban Vila Buarque | Bitrix #692363") -> só o projeto
 * - Senão, a primeira linha preenchida.
 * Textos automáticos ("Lead criado automaticamente...") e de preencher ("Informar empreendimento") não contam.
 */
export const empreendimentoDoLead = (observacoes?: string | null, leadNome = "") => {
  const linhas = String(observacoes || "")
    .split(/\r?\n/)
    .map((l) => l.replace(/\s+/g, " ").trim())
    .filter(Boolean);
  for (const l of linhas) {
    const m = l.match(/^(?:empreendimento|empreendimentos|projeto|im[óo]vel|interesse)\s*[:\-–]\s*(.+)$/i);
    if (m && m[1].trim() && !naoEhProjeto(m[1])) return m[1].trim();
  }
  const primeira = linhas[0] || "";
  if (!primeira || /^lead criado automaticamente/i.test(primeira)) return "";
  if (primeira.includes("|")) {
    const nome = semAcentoEmp(leadNome);
    const partes = primeira
      .split("|")
      .map((p) => p.trim().replace(/[.;,]+$/, "").trim())
      .filter(Boolean)
      .filter((p) => !/^\d+\s*:/.test(p)) // "692363: Nome do lead"
      .filter((p) => !/\bbitrix\b/i.test(p) && !/#\s*\d+/.test(p)) // "Bitrix #692363"
      .filter((p) => !/^\d+$/.test(p))
      .filter((p) => !nome || semAcentoEmp(p) !== nome)
      .filter((p) => !naoEhProjeto(p));
    return partes[0] || "";
  }
  const projeto = primeira.replace(/[.;,]+$/, "");
  return naoEhProjeto(projeto) ? "" : projeto;
};

/**
 * Sem projeto, troca "{{empreendimento}}" por "imóveis" ajustando a palavra antes dele:
 * "cadastro no {{empreendimento}}" -> "cadastro buscando imóveis"; "interesse em/do/o..." -> "em/de/ imóveis".
 */
const semProjeto = (template: string) =>
  template
    .replace(/\b(n[oa]s?)\s+\{\{\s*empreendimento\s*\}\}/gi, `buscando ${EMPREENDIMENTO_PADRAO}`)
    .replace(/\b(d[oa]s?)\s+\{\{\s*empreendimento\s*\}\}/gi, `de ${EMPREENDIMENTO_PADRAO}`)
    .replace(/\b(pel[oa]s?)\s+\{\{\s*empreendimento\s*\}\}/gi, `por ${EMPREENDIMENTO_PADRAO}`)
    .replace(/(^|[^\p{L}])([oa]s?)\s+\{\{\s*empreendimento\s*\}\}/giu, `$1${EMPREENDIMENTO_PADRAO}`)
    .replace(/\{\{\s*empreendimento\s*\}\}/gi, EMPREENDIMENTO_PADRAO);

export const montarMensagem = (template: string, leadNome: string, observacoes?: string | null, semente?: string) => {
  if (!template) return "";
  const now = new Date();
  // spintax {Oi|Olá}: com semente, cada lead recebe sempre a mesma variação (a prévia é o que vai)
  template = spin(template, semente);
  const projeto = empreendimentoDoLead(observacoes, leadNome);
  return (projeto ? template.replace(/\{\{\s*empreendimento\s*\}\}/gi, projeto) : semProjeto(template))
    .replace(/\{\{\s*(nome|primeiro_nome)\s*\}\}/gi, primeiroNome(leadNome))
    .replace(/\{\{\s*nome_completo\s*\}\}/gi, leadNome || "")
    .replace(/\{\{\s*saudacao\s*\}\}/gi, saudacao(now))
    .replace(/\{\{\s*meu_nome\s*\}\}/gi, getMeuNome())
    .replace(/\{\{\s*data\s*\}\}/gi, now.toLocaleDateString("pt-BR"))
    .replace(/\{\{\s*hora\s*\}\}/gi, now.toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit" }));
};

// Telefone para o WhatsApp: 55 + DDD + número
export const telefoneWhatsApp = (telefone?: string | null) => {
  let d = String(telefone || "").replace(/\D/g, "");
  if (!d) return "";
  if (d.startsWith("00")) d = d.slice(2);
  if (!d.startsWith("55") && (d.length === 10 || d.length === 11)) d = "55" + d;
  return d;
};

// ---------- Ponte com a extensão ----------
// versão do Inmovya Scale que respondeu por último (versões antigas não informam)
export let versaoExtensao: string | null = null;
const versaoNum = (v: string | null) => (v || "0").split(".").map((n) => parseInt(n) || 0);
export const extensaoAtualizada = (minima = "1.2.1") => {
  const a = versaoNum(versaoExtensao), b = versaoNum(minima);
  for (let i = 0; i < 3; i++) if ((a[i] || 0) !== (b[i] || 0)) return (a[i] || 0) > (b[i] || 0);
  return true;
};

export const checarExtensao = (timeoutMs = 1500) =>
  new Promise<boolean>((resolve) => {
    let done = false;
    const onReady = (ev?: Event) => {
      if (done) return;
      done = true;
      versaoExtensao = (ev as CustomEvent | undefined)?.detail?.version || null;
      window.removeEventListener("INMOVYA_EXTENSION_READY", onReady);
      resolve(true);
    };
    window.addEventListener("INMOVYA_EXTENSION_READY", onReady);
    window.dispatchEvent(new CustomEvent("INMOVYA_CHECK_EXTENSION"));
    setTimeout(() => {
      if (done) return;
      done = true;
      window.removeEventListener("INMOVYA_EXTENSION_READY", onReady);
      resolve(false);
    }, timeoutMs);
  });

// Intervalo entre as mensagens do MESMO envio (partes separadas por === e anexos)
const GAP_KEY = "inmovya_intervalo_mensagens";
export const getIntervaloMensagens = (): { min: number; max: number } => {
  try {
    const v = JSON.parse(localStorage.getItem(GAP_KEY) || "null");
    if (v && Number.isFinite(v.min) && Number.isFinite(v.max)) return { min: Math.max(0, v.min), max: Math.max(v.min, v.max) };
  } catch {
    /* ignore */
  }
  return { min: 10, max: 20 };
};
export const setIntervaloMensagens = (min: number, max: number) => {
  try {
    localStorage.setItem(GAP_KEY, JSON.stringify({ min: Math.max(0, min), max: Math.max(min, max) }));
  } catch {
    /* ignore */
  }
};

// ---------- Pausas ----------
// Depois de X envios, para Y minutos (evita bloqueio do WhatsApp). Geral (rodada inteira) e por esteira.
// Fica neste navegador. cada = 0 → sem pausa.
export interface ConfigPausa {
  cada: number;
  minutos: number;
  gapMin: number; // segundos entre as mensagens do mesmo lead
  gapMax: number;
}
const PAUSA_KEY = "inmovya_esteira_pausa";
const PAUSA_EST_KEY = "inmovya_esteira_pausa_por_esteira";
const lerJson = (k: string, padrao: any) => {
  try {
    return JSON.parse(localStorage.getItem(k) || "null") ?? padrao;
  } catch {
    return padrao;
  }
};
const limpaPausa = (c: any): ConfigPausa => {
  const gapMin = Math.max(0, Number(c?.gapMin ?? 10) || 0);
  return {
    cada: Math.max(0, Math.floor(Number(c?.cada) || 0)),
    minutos: Math.max(0, Number(c?.minutos) || 0),
    gapMin,
    gapMax: Math.max(gapMin, Number(c?.gapMax ?? 20) || 0),
  };
};
export const getPausaGeral = (): ConfigPausa => limpaPausa(lerJson(PAUSA_KEY, { cada: 0, minutos: 15 }));
export const setPausaGeral = (c: ConfigPausa) => {
  try {
    localStorage.setItem(PAUSA_KEY, JSON.stringify(limpaPausa(c)));
  } catch {
    /* ignore */
  }
};
export const getPausaEsteira = (esteiraId: string): ConfigPausa => {
  const g = getIntervaloMensagens(); // padrão: o intervalo que já estava configurado
  return limpaPausa({ cada: 0, minutos: 15, gapMin: g.min, gapMax: g.max, ...((lerJson(PAUSA_EST_KEY, {}) || {})[esteiraId] || {}) });
};
export const setPausaEsteira = (esteiraId: string, c: ConfigPausa) => {
  try {
    const m = lerJson(PAUSA_EST_KEY, {}) || {};
    m[esteiraId] = limpaPausa(c);
    localStorage.setItem(PAUSA_EST_KEY, JSON.stringify(m));
  } catch {
    /* ignore */
  }
};

// Envio em segundo plano: a extensão abre o WhatsApp numa janela pequena, sem tirar o foco
const SEGUNDO_PLANO_KEY = "inmovya_esteira_segundo_plano";
export const getSegundoPlano = () => {
  try {
    return localStorage.getItem(SEGUNDO_PLANO_KEY) !== "0";
  } catch {
    return true;
  }
};
export const setSegundoPlano = (v: boolean) => {
  try {
    localStorage.setItem(SEGUNDO_PLANO_KEY, v ? "1" : "0");
  } catch {
    /* ignore */
  }
};

// Uma janela do WhatsApp por vez: esteira, disparo da Oferta Ativa e 1º contato automático
// entram nesta fila e cada um espera o anterior terminar (nunca abrem duas janelas juntas).
let filaWhatsApp: Promise<unknown> = Promise.resolve();
export const naVezDoWhatsApp = <T,>(tarefa: () => Promise<T>): Promise<T> => {
  const p = filaWhatsApp.then(tarefa, tarefa);
  filaWhatsApp = p.catch(() => undefined);
  return p;
};

export const enviarPeloWhatsApp = (
  phone: string,
  text: string,
  attachments: any[] = [],
  background = false,
  intervalo?: { min: number; max: number } // segundos entre as mensagens do mesmo lead (da esteira)
) =>
  naVezDoWhatsApp(() => enviarAgora(phone, text, attachments, background, intervalo));

/** Envia sem entrar na fila: só para quem JÁ está dentro de naVezDoWhatsApp (senão trava esperando a si mesmo). */
export const enviarAgora = (
  phone: string,
  text: string,
  attachments: any[],
  background: boolean,
  intervalo?: { min: number; max: number },
  timeoutMs?: number // quanto esperar a extensão responder (padrão: ~2 min + anexos)
) =>
  new Promise<void>((resolve, reject) => {
    const token = crypto.randomUUID();
    const gap = intervalo || getIntervaloMensagens();
    const timeout = window.setTimeout(() => {
      window.removeEventListener("INMOVYA_WHATSAPP_RESULT", onResult as EventListener);
      reject(Object.assign(new Error("Tempo esgotado aguardando a confirmação da extensão."), { semResposta: true }));
    }, timeoutMs ?? 120000 + 12 * 60000 /* pode esperar o 1º contato passar na frente */ + attachments.length * 60000 + (text.split("===").length + attachments.length) * gap.max * 1000);
    const onResult = (event: CustomEvent) => {
      if (event.detail?.token !== token) return;
      window.clearTimeout(timeout);
      window.removeEventListener("INMOVYA_WHATSAPP_RESULT", onResult as EventListener);
      event.detail?.ok
        ? resolve()
        : reject(Object.assign(new Error(event.detail?.error || "O envio não foi confirmado."), { semWhatsapp: !!event.detail?.semWhatsapp }));
    };
    window.addEventListener("INMOVYA_WHATSAPP_RESULT", onResult as EventListener);
    window.dispatchEvent(new CustomEvent("INMOVYA_OPEN_WHATSAPP", {
        detail: {
          phone,
          text,
          token,
          attachments,
          gapMinMs: gap.min * 1000,
          gapMaxMs: Math.max(gap.min, gap.max) * 1000,
          background,
        },
      }));
  });

// ---------- Prioridade do 1º contato ----------
// Lead novo não pode esperar: antes de cada envio da esteira, se o 1º contato estiver atendendo
// ou com lead novo na vez, a esteira espera (Inmovya Scale 1.11.0+).
export type StatusPrioridade = { emAtendimento: boolean; naFila: number; pendentes: number; proximoEnvio: number };
export const perguntarPrioridade = (timeoutMs = 3000) =>
  new Promise<StatusPrioridade | null>((resolve) => {
    const token = crypto.randomUUID();
    const timeout = window.setTimeout(() => {
      window.removeEventListener("INMOVYA_PRIORIDADE_RESULT", onResult as EventListener);
      resolve(null); // extensão antiga: segue sem esperar
    }, timeoutMs);
    const onResult = (event: CustomEvent) => {
      if (event.detail?.token !== token) return;
      window.clearTimeout(timeout);
      window.removeEventListener("INMOVYA_PRIORIDADE_RESULT", onResult as EventListener);
      resolve(event.detail?.ok ? event.detail : null);
    };
    window.addEventListener("INMOVYA_PRIORIDADE_RESULT", onResult as EventListener);
    window.dispatchEvent(new CustomEvent("INMOVYA_PRIORIDADE", { detail: { token } }));
  });

/** Espera o 1º contato terminar (no máximo `maxMin` minutos). Devolve quantas vezes precisou esperar. */
export async function esperarVezDoPrimeiroContato(aoEsperar?: (s: StatusPrioridade) => void, deveParar?: () => boolean, maxMin = 15) {
  const limite = Date.now() + maxMin * 60000;
  let esperas = 0;
  while (Date.now() < limite) {
    if (deveParar?.()) break;
    const st = await perguntarPrioridade();
    if (!st) break;
    const naVez = st.emAtendimento || st.naFila > 0 || (st.pendentes > 0 && st.proximoEnvio <= Date.now() + 20000);
    if (!naVez) break;
    esperas++;
    aoEsperar?.(st);
    await new Promise((r) => setTimeout(r, 10000));
  }
  return esperas;
}

/** Só colar em lote: o Scale abre cada conversa na aba do WhatsApp e cola o texto, sem enviar e sem esperar. */
export const colarEmLotePeloScale = (items: { id: string; phone: string; name: string; text: string; attachments?: any[] }[]) =>
  naVezDoWhatsApp(() => colarAgora(items));

const colarAgora = (items: { id: string; phone: string; name: string; text: string; attachments?: any[] }[]) =>
  new Promise<{ id: string; ok: boolean; error?: string }[]>((resolve, reject) => {
    const token = crypto.randomUUID();
    const timeout = window.setTimeout(() => {
      window.removeEventListener("INMOVYA_PASTE_BATCH_RESULT", onResult as EventListener);
      reject(new Error("Tempo esgotado aguardando o Inmovya Scale."));
    }, 120000 + items.reduce((t, i) => t + 60000 + (i.attachments?.length || 0) * 90000, 0));
    const onResult = (event: CustomEvent) => {
      if (event.detail?.token !== token) return;
      window.clearTimeout(timeout);
      window.removeEventListener("INMOVYA_PASTE_BATCH_RESULT", onResult as EventListener);
      event.detail?.ok ? resolve(event.detail.results || []) : reject(new Error(event.detail?.error || "Não consegui colar."));
    };
    window.addEventListener("INMOVYA_PASTE_BATCH_RESULT", onResult as EventListener);
    window.dispatchEvent(new CustomEvent("INMOVYA_PASTE_BATCH", { detail: { token, items } }));
  });

// Lê os dados guardados no Scale (precisa da extensão atualizada)
export const lerDadosDoScale = (timeoutMs = 8000) =>
  new Promise<any>((resolve, reject) => {
    const token = crypto.randomUUID();
    const timeout = window.setTimeout(() => {
      window.removeEventListener("INMOVYA_SCALE_DATA", onData as EventListener);
      reject(new Error("A extensão não respondeu. Atualize o Inmovya Scale (Recarregar em chrome://extensions) ou importe o arquivo de backup."));
    }, timeoutMs);
    const onData = (event: CustomEvent) => {
      if (event.detail?.token !== token) return;
      window.clearTimeout(timeout);
      window.removeEventListener("INMOVYA_SCALE_DATA", onData as EventListener);
      if (!event.detail?.ok) return reject(new Error(event.detail?.error || "Falha ao ler o Scale."));
      try {
        resolve(event.detail.json ? JSON.parse(event.detail.json) : event.detail.data);
      } catch (err) {
        reject(err);
      }
    };
    window.addEventListener("INMOVYA_SCALE_DATA", onData as EventListener);
    window.dispatchEvent(new CustomEvent("INMOVYA_SCALE_EXPORT", { detail: { token } }));
  });

/**
 * Passos que valem para a esteira: se ela tem "Etapa final" (ex.: P3), para no passo dessa coluna
 * (os passos depois dela não são enviados). Sem etapa final: todos os passos.
 */
export function cortarNaEtapaFinal<T extends { etapa?: string | null }>(esteira: { etapa_final?: string | null } | null | undefined, passos: T[]): T[] {
  const alvo = String(esteira?.etapa_final || "").trim().toLowerCase();
  if (!alvo) return passos;
  const i = passos.findIndex((p) => String(p.etapa || "").trim().toLowerCase() === alvo);
  return i >= 0 ? passos.slice(0, i + 1) : passos;
}

// ---------- Avanço do lead na esteira ----------
const addDias = (dias: number) => new Date(Date.now() + Math.max(0, dias) * 86400000).toISOString();

type LeadAvanco = { id: string; nome: string; status?: string | null; tags?: string[] | null; esteira_passo?: number | null };

/** Calcula como o lead fica depois de enviar o passo (sem gravar). */
export function calcularAvanco(
  lead: LeadAvanco,
  esteira: Esteira,
  passos: EsteiraPasso[],
  passoEnviado: EsteiraPasso,
  opcoes: { proximoHoje?: boolean } = {}
) {
  const indice = passos.findIndex((p) => p.id === passoEnviado.id);
  const proximo = passos[indice + 1];
  const agora = new Date().toISOString();

  let update: Record<string, any>;
  let concluiu = false;
  // O card anda no Negócios junto com a esteira: a coluna é SEMPRE o dia em que o lead está
  // (enviou o D1 -> card vai para a coluna do D2, que é o próximo envio). No último passo fica na coluna dele.
  const etapaDoPasso = (passoEnviado.etapa || "").trim();
  const etapaDoProximo = (proximo?.etapa || "").trim();
  if (proximo) {
    const coluna = etapaDoProximo || etapaDoPasso;
    update = {
      ...(coluna ? { status: coluna } : {}),
      esteira_passo: indice + 1,
      // 2 esteiras no dia: depois da 1ª, o próximo passo fica para hoje mesmo
      // sem "2 esteiras hoje": vai sempre para o próximo dia (no mínimo 1 dia, mesmo se o passo estiver com 0)
      esteira_proximo: opcoes.proximoHoje ? new Date().toISOString() : addDias(Math.max(1, proximo.dias_espera ?? 1)),
      esteira_ultimo_envio: agora,
      ultimo_contato: agora,
    };
  } else {
    // ÚLTIMO passo enviado: o lead fica na esteira aguardando resposta. Quem finaliza é o SERVIDOR
    // (função finalizar_esteiras_vencidas, de hora em hora): passado o prazo sem resposta, move para a
    // coluna de "Ao terminar sem resposta" (ex.: Lista fria), põe as etiquetas (ex.: disparo) e tira da esteira.
    // Prazo: "dias sem resposta" da esteira; se 0, o intervalo do último passo; se 0, 1 dia.
    const dias = (esteira.ao_concluir_dias || 0) > 0 ? esteira.ao_concluir_dias! : Math.max(1, passoEnviado.dias_espera || 0);
    update = {
      ...(etapaDoPasso ? { status: etapaDoPasso } : {}),
      esteira_passo: indice + 1,
      esteira_proximo: addDias(dias),
      esteira_ultimo_envio: agora,
      ultimo_contato: agora,
    };
  }
  return { update, concluiu, indice };
}

/** Registra o envio do passo atual e move o lead para o próximo passo (ou conclui a esteira). */
export async function avancarLead(
  lead: LeadAvanco,
  esteira: Esteira,
  passos: EsteiraPasso[],
  passoEnviado: EsteiraPasso,
  detalhe: string,
  opcoes: { proximoHoje?: boolean } = {}
) {
  const { update, concluiu, indice } = calcularAvanco(lead, esteira, passos, passoEnviado, opcoes);

  let { error } = await supaEsteira.from("leads").update(update).eq("id", lead.id);
  if (error && "status" in update) {
    // Se o banco não aceitar etapa vazia, mantém a etapa e só aplica o resto
    const { status, ...semStatus } = update;
    ({ error } = await supaEsteira.from("leads").update(semStatus).eq("id", lead.id));
  }
  if (error) throw error;

  // a tabela só aceita call/email/meeting/note/status_change ("whatsapp" era recusado em silêncio)
  const { error: erroHistorico } = await supaEsteira.from("lead_timeline").insert({
    lead_id: lead.id,
    type: "note",
    title: `Esteira ${esteira.nome} — ${passoEnviado.titulo || `Passo ${indice + 1}`}`,
    description: concluiu ? `${detalhe}\n\nEsteira concluída.` : detalhe,
    author: "Esteira",
  });
  if (erroHistorico) console.error("Histórico da esteira não gravado:", erroHistorico);

  return { concluiu };
}

/** Coloca leads numa esteira, começando no primeiro passo (D1), com envio para agora. */
export async function colocarNaEsteira(leadIds: string[], esteiraId: string) {
  for (let i = 0; i < leadIds.length; i += 200) {
    const chunk = leadIds.slice(i, i + 200);
    const { error } = await supabase
      .from("leads")
      .update({ esteira_id: esteiraId, esteira_passo: 0, esteira_proximo: new Date().toISOString() })
      .in("id", chunk);
    if (error) throw error;
  }
}

/** Coloca o lead num passo escolhido da esteira (ex.: D3), com envio para hoje. */
export async function moverParaPasso(leadIds: string[], esteiraId: string, indice: number, passos?: EsteiraPasso[]) {
  // O card vai para a coluna do dia escolhido (ex.: D2 -> coluna P2), com envio hoje
  const etapa = ((passos && passos[Math.max(0, indice)]?.etapa) || "").trim();
  for (let i = 0; i < leadIds.length; i += 200) {
    const chunk = leadIds.slice(i, i + 200);
    const { error } = await supabase
      .from("leads")
      .update({
        esteira_id: esteiraId,
        esteira_passo: Math.max(0, indice),
        esteira_proximo: new Date().toISOString(),
        ...(etapa ? { status: etapa } : {}),
      })
      .in("id", chunk);
    if (error) throw error;
  }
}

export async function tirarDaEsteira(leadIds: string[]) {
  for (let i = 0; i < leadIds.length; i += 200) {
    const chunk = leadIds.slice(i, i + 200);
    const { error } = await supabase
      .from("leads")
      .update({ esteira_id: null, esteira_passo: 0, esteira_proximo: null })
      .in("id", chunk);
    if (error) throw error;
  }
}

// ---------- Importação do Scale ----------
const semAcento = (s: string) =>
  String(s || "")
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLocaleLowerCase()
    .replace(/\s+/g, " ")
    .trim();

export interface PlanoImportacao {
  esteiras: { scaleId: string; nome: string; passos: { scaleId: string; titulo: string; mensagem: string; soColar: boolean; anexos: number }[] }[];
  leads: { leadId: string; leadNome: string; scaleEsteiraId: string; passoIndex: number }[];
  semCorrespondencia: string[];
  concluidos: number;
  anexosIgnorados: number;
}

/** Monta o que será importado a partir do backup do Scale (sem gravar nada). */
export function planejarImportacao(
  backup: any,
  leads: { id: string; nome: string; telefone?: string | null }[]
): PlanoImportacao {
  const src = backup?.backupVersion && backup?.data ? backup.data : backup || {};
  const categories: any[] = Array.isArray(src.categories) ? src.categories : [];
  const replies: any[] = Array.isArray(src.replies) ? src.replies : [];
  const waLabels: any[] = Array.isArray(src.waLabels) ? src.waLabels : [];
  const catAssign: Record<string, string> = src.leadCategoryAssignments || {};
  const stageAssign: Record<string, string> = src.leadStageAssignments || {};

  let anexosIgnorados = 0;
  const esteiras = categories.map((c) => {
    const passos = replies
      .filter((r) => r.categoryId === c.id)
      .sort((a, b) => (a.order ?? 0) - (b.order ?? 0))
      .map((r) => {
        const anexos = Array.isArray(r.attachments) ? r.attachments.length : 0;
        anexosIgnorados += anexos;
        return { scaleId: String(r.id), titulo: String(r.title || ""), mensagem: String(r.message || ""), soColar: !!r.pasteOnly, anexos };
      });
    return { scaleId: String(c.id), nome: String(c.name || "Esteira"), passos };
  });

  // Contatos conhecidos pelo Scale (chave -> nome / telefone do chatId)
  const contatos = new Map<string, { nome: string; telefone: string }>();
  waLabels.forEach((l) =>
    (Array.isArray(l.contacts) ? l.contacts : []).forEach((ct: any) => {
      const nomeNorm = semAcento(ct.name || "");
      const key = ct.chatId || nomeNorm;
      if (!key) return;
      const tel = String(ct.chatId || "").split("@")[0].replace(/\D/g, "");
      contatos.set(key, { nome: ct.name || "", telefone: tel });
    })
  );

  const porTelefone = new Map<string, { id: string; nome: string }>();
  const porNome = new Map<string, { id: string; nome: string }[]>();
  leads.forEach((l) => {
    const t = String(l.telefone || "").replace(/\D/g, "");
    if (t.length >= 8) porTelefone.set(t.slice(-8), l);
    const n = semAcento(l.nome);
    if (n) porNome.set(n, [...(porNome.get(n) || []), l]);
  });

  const resultado: PlanoImportacao["leads"] = [];
  const semCorrespondencia: string[] = [];
  let concluidos = 0;

  Object.entries(catAssign).forEach(([leadKey, catId]) => {
    const esteira = esteiras.find((e) => e.scaleId === catId);
    if (!esteira) return;
    const stage = stageAssign[`${catId}:${leadKey}`] || "unassigned";
    if (stage === "completed") {
      concluidos++;
      return;
    }
    const idx = esteira.passos.findIndex((p) => p.scaleId === stage);
    const passoIndex = idx >= 0 ? idx : 0;

    const contato = contatos.get(leadKey);
    const tel = (contato?.telefone || String(leadKey).split("@")[0]).replace(/\D/g, "");
    let lead = tel.length >= 8 ? porTelefone.get(tel.slice(-8)) : undefined;
    if (!lead) {
      const candidatos = porNome.get(semAcento(contato?.nome || leadKey)) || [];
      if (candidatos.length === 1) lead = candidatos[0];
    }
    if (!lead) {
      semCorrespondencia.push(contato?.nome || leadKey);
      return;
    }
    resultado.push({ leadId: lead.id, leadNome: lead.nome, scaleEsteiraId: esteira.scaleId, passoIndex });
  });

  return { esteiras, leads: resultado, semCorrespondencia, concluidos, anexosIgnorados };
}

/** Grava as esteiras/passos e posiciona os leads. Esteiras já importadas (mesmo scale_id) são atualizadas. */
export async function executarImportacao(plano: PlanoImportacao) {
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) throw new Error("Usuário não autenticado");

  const { data: existentes } = await supabase.from("esteiras").select("id, scale_id").eq("user_id", user.id);
  const idPorScale = new Map<string, string>();
  (existentes || []).forEach((e: any) => e.scale_id && idPorScale.set(e.scale_id, e.id));

  const passosPorEsteira = new Map<string, number>();
  for (const [i, e] of plano.esteiras.entries()) {
    let esteiraId = idPorScale.get(e.scaleId);
    if (esteiraId) {
      await supabase.from("esteiras").update({ nome: e.nome, ordem: i }).eq("id", esteiraId);
      // liga à etapa de Negócios se o nome indicar (só se ainda não estiver ligada)
      const etapa = etapaPeloNome(e.nome);
      if (etapa) await supabase.from("esteiras").update({ etapa }).eq("id", esteiraId).is("etapa", null);
      await supabase.from("esteira_passos").delete().eq("esteira_id", esteiraId);
    } else {
      const { data, error } = await supabase
        .from("esteiras")
        .insert({ nome: e.nome, ordem: i, scale_id: e.scaleId, user_id: user.id, ao_concluir_tag: "disparo", etapa: etapaPeloNome(e.nome) })
        .select("id")
        .single();
      if (error) throw error;
      esteiraId = data.id;
      idPorScale.set(e.scaleId, esteiraId!);
    }
    if (e.passos.length) {
      const { error } = await supabase.from("esteira_passos").insert(
        e.passos.map((p, ordem) => ({
          esteira_id: esteiraId,
          user_id: user.id,
          ordem,
          titulo: p.titulo || `D${ordem + 1}`,
          mensagem: p.mensagem,
          so_colar: p.soColar,
          dias_espera: ordem === 0 ? 0 : 1,
          scale_id: p.scaleId,
        }))
      );
      if (error) throw error;
    }
    passosPorEsteira.set(e.scaleId, e.passos.length);
  }

  // Leads: posiciona no passo em que estavam no Scale. O Scale já avança o lead ao enviar,
  // então o passo importado é o de amanhã (com "agora" o lead recebia 2 passos no mesmo dia).
  const amanha = new Date();
  amanha.setDate(amanha.getDate() + 1);
  amanha.setHours(0, 0, 0, 0);
  const proximoEnvio = amanha.toISOString();
  for (const l of plano.leads) {
    const esteiraId = idPorScale.get(l.scaleEsteiraId);
    if (!esteiraId) continue;
    const total = passosPorEsteira.get(l.scaleEsteiraId) || 0;
    const { error } = await supabase
      .from("leads")
      .update({ esteira_id: esteiraId, esteira_passo: Math.min(l.passoIndex, Math.max(0, total - 1)), esteira_proximo: proximoEnvio })
      .eq("id", l.leadId);
    if (error) throw error;
  }
}

/** Finaliza quem terminou a esteira e não respondeu no prazo (também roda sozinho no banco a cada 30 min). */
export async function finalizarEsteirasVencidas() {
  const { data, error } = await supabase.rpc("finalizar_esteiras_vencidas" as any);
  if (error) return 0;
  return Number(data) || 0;
}

// "Excluir quem terminar sem responder": vai junto das etiquetas de fim (assim o servidor marca o lead
// ao finalizar e o Inmovya apaga depois, mesmo que a esteira termine com o Inmovya fechado)
export const TAG_EXCLUIR_AO_FIM = "excluir-ao-fim";
const todasEtiquetasFim = (e: { ao_concluir_tag?: string | null }) =>
  Array.from(new Set(String(e.ao_concluir_tag || "").split(",").map((t) => t.trim()).filter(Boolean)));
export const excluiAoFim = (e: { ao_concluir_tag?: string | null }) => todasEtiquetasFim(e).includes(TAG_EXCLUIR_AO_FIM);
/** Monta o campo de etiquetas de fim (com ou sem a marca de excluir). */
export const montarEtiquetasFim = (etiquetas: string[], excluir: boolean) =>
  Array.from(new Set([...etiquetas.map((t) => t.trim()).filter((t) => t && t !== TAG_EXCLUIR_AO_FIM), ...(excluir ? [TAG_EXCLUIR_AO_FIM] : [])])).join(",") || null;

/** Etiquetas que a esteira coloca ao terminar (várias, separadas por vírgula no banco). */
export const etiquetasDaEsteira = (e: { ao_concluir_tag?: string | null }) => todasEtiquetasFim(e).filter((t) => t !== TAG_EXCLUIR_AO_FIM);

// Leads marcados para fazer 2 esteiras hoje (guardado neste navegador, vale só para o dia)
const DOIS_KEY = () => `inmovya_dois_hoje_${new Date().toLocaleDateString("pt-BR")}`;
export const getDoisHoje = (): Set<string> => {
  try {
    return new Set(JSON.parse(localStorage.getItem(DOIS_KEY()) || "[]"));
  } catch {
    return new Set();
  }
};
export const setDoisHoje = (ids: Set<string>) => {
  try {
    localStorage.setItem(DOIS_KEY(), JSON.stringify(Array.from(ids)));
  } catch {
    /* ignore */
  }
};
export const enviadoHoje = (iso?: string | null) => {
  if (!iso) return false;
  const d = new Date(iso);
  const hoje = new Date();
  return d.getFullYear() === hoje.getFullYear() && d.getMonth() === hoje.getMonth() && d.getDate() === hoje.getDate();
};


// ---------- Número que não existe no WhatsApp: sai do CRM ----------
const CHAVE_SEM_WHATS = "inmovya_excluidos_sem_whatsapp";
export type ExcluidoSemWhats = { nome: string; telefone: string; em: string; como: "excluido" | "desativado" };
export const lerExcluidosSemWhats = (): ExcluidoSemWhats[] => {
  try {
    return JSON.parse(localStorage.getItem(CHAVE_SEM_WHATS) || "[]");
  } catch {
    return [];
  }
};
export const ehSemWhatsapp = (err: any) => !!err?.semWhatsapp || /não tem WhatsApp|sem WhatsApp/i.test(String(err?.message || ""));

/** O WhatsApp disse que o número não existe: apaga o lead do CRM (e com isso sai da esteira).
 *  Se o banco não deixar apagar (algo ligado a ele), tira da esteira e manda para Deny List. */
/** Apaga o lead do CRM (com o histórico). Se o banco não deixar, tira da esteira e manda para Deny List. */
async function apagarLead(id: string) {
  await supaEsteira.from("lead_timeline").delete().eq("lead_id", id);
  const { error } = await supaEsteira.from("leads").delete().eq("id", id);
  return !error;
}

const CHAVE_FIM_EXCLUIDOS = "inmovya_excluidos_fim_esteira";
export const lerExcluidosFimEsteira = (): { nome: string; telefone: string; em: string }[] => {
  try {
    return JSON.parse(localStorage.getItem(CHAVE_FIM_EXCLUIDOS) || "[]");
  } catch {
    return [];
  }
};
let excluindoFim = false;
/** Finaliza as esteiras vencidas e apaga quem terminou sem responder numa esteira com "excluir ao terminar". */
export async function excluirQuemTerminouSemResposta(): Promise<string[]> {
  if (excluindoFim) return [];
  excluindoFim = true;
  try {
    await finalizarEsteirasVencidas();
    const { data, error } = await supaEsteira
      .from("leads")
      .select("id, nome, telefone, status, tags")
      .contains("tags", [TAG_EXCLUIR_AO_FIM])
      .is("esteira_id", null);
    if (error || !data?.length) return [];
    const nomes: string[] = [];
    for (const l of data as any[]) {
      // respondeu no meio do caminho? não apaga, só tira a marca
      if (/^(respondeu|interessado)$/i.test(String(l.status || "").trim())) {
        await supaEsteira.from("leads").update({ tags: (l.tags || []).filter((t: string) => t !== TAG_EXCLUIR_AO_FIM) }).eq("id", l.id);
        continue;
      }
      const ok = await apagarLead(l.id);
      if (!ok) {
        await supaEsteira
          .from("leads")
          .update({ status: "Deny List", tags: (l.tags || []).filter((t: string) => t !== TAG_EXCLUIR_AO_FIM) })
          .eq("id", l.id);
      }
      nomes.push(l.nome || l.telefone || "lead");
      try {
        const lista = lerExcluidosFimEsteira();
        lista.unshift({ nome: l.nome || "", telefone: l.telefone || "", em: new Date().toISOString() });
        localStorage.setItem(CHAVE_FIM_EXCLUIDOS, JSON.stringify(lista.slice(0, 300)));
      } catch {
        /* ignore */
      }
    }
    return nomes;
  } finally {
    excluindoFim = false;
  }
}

export async function excluirSemWhatsapp(lead: { id: string; nome?: string | null; telefone?: string | null }) {
  let como: ExcluidoSemWhats["como"] = "excluido";
  await supaEsteira.from("lead_timeline").delete().eq("lead_id", lead.id);
  const { error } = await supaEsteira.from("leads").delete().eq("id", lead.id);
  if (error) {
    como = "desativado";
    await supaEsteira
      .from("leads")
      .update({ esteira_id: null, esteira_passo: 0, esteira_proximo: null, status: "Deny List" })
      .eq("id", lead.id);
  }
  try {
    const lista = lerExcluidosSemWhats();
    lista.unshift({ nome: lead.nome || "", telefone: lead.telefone || "", em: new Date().toISOString(), como });
    localStorage.setItem(CHAVE_SEM_WHATS, JSON.stringify(lista.slice(0, 200)));
  } catch {
    /* ignore */
  }
  return como;
}
