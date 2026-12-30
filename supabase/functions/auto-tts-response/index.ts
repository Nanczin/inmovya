import { serve } from 'https://deno.land/std@0.168.0/http/server.ts'

// ---- segurança: só as origens do Inmovya (CORS) e, quando exigido, só quem está logado ----
const ORIGENS_OK = /^(https:\/\/inmovya[a-z0-9-]*\.vercel\.app|https:\/\/[a-z0-9-]+\.lovableproject\.com|https?:\/\/localhost(:\d+)?|capacitor:\/\/localhost)$/;
function origemPermitida(req: Request) {
  const o = req.headers.get("Origin") || "";
  return ORIGENS_OK.test(o) ? o : "https://inmovya-main.vercel.app";
}
async function dentroDoLimite(uid: string, funcao: string, max: number): Promise<boolean> {
  if (uid === "servidor") return true;
  try {
    const r = await fetch(`${Deno.env.get("SUPABASE_URL")}/rest/v1/rpc/limite_uso_ok`, {
      method: "POST",
      headers: { apikey: Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "", Authorization: `Bearer ${Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? ""}`, "Content-Type": "application/json" },
      body: JSON.stringify({ p_user: uid, p_funcao: funcao, p_max: max, p_janela_min: 10 }),
    });
    return r.ok ? (await r.json()) !== false : true;
  } catch (_) { return true; }
}
async function usuarioDoPedido(req: Request): Promise<string | null> {
  const tk = (req.headers.get("Authorization") || "").replace(/^Bearer\s+/i, "").trim();
  if (!tk) return null;
  const srv = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  if (srv && tk === srv) return "servidor";
  try {
    const r = await fetch(`${Deno.env.get("SUPABASE_URL")}/auth/v1/user`, { headers: { apikey: Deno.env.get("SUPABASE_ANON_KEY") ?? "", Authorization: `Bearer ${tk}` } });
    if (!r.ok) return null;
    const u = await r.json().catch(() => null);
    return u?.id ?? null;
  } catch (_) { return null; }
}


const corsHeaders: Record<string, string> = {
  'Access-Control-Allow-Origin': 'https://inmovya-main.vercel.app',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Vary': 'Origin',
}

interface AutoTTSRequest {
  mensagem: string
  texto: string
  piper_endpoint?: string
}

interface AutoTTSResponse {
  mensagem: string
  texto: string
  audio_url?: string
  erro?: string
}

serve(async (req) => {
  // Handle CORS preflight requests
  corsHeaders['Access-Control-Allow-Origin'] = origemPermitida(req);
  if (req.method === 'OPTIONS') {
    return new Response('ok', { headers: corsHeaders })
  }

  const __uid = await usuarioDoPedido(req);
  if (!__uid) return new Response(JSON.stringify({ error: 'Faça login no Inmovya' }), { status: 401, headers: { ...corsHeaders, 'Content-Type': 'application/json' } });
  if (!(await dentroDoLimite(__uid, 'auto-tts-response', 60))) return new Response(JSON.stringify({ error: 'Muitos pedidos seguidos. Espere alguns minutos.' }), { status: 429, headers: { ...corsHeaders, 'Content-Type': 'application/json' } });
  try {
    const { mensagem, texto, piper_endpoint }: AutoTTSRequest = await req.json()

    if (!texto || texto.trim() === '') {
      return new Response(
        JSON.stringify({ 
          mensagem,
          texto: '',
          erro: 'Texto é obrigatório' 
        }),
        {
          status: 400,
          headers: { ...corsHeaders, 'Content-Type': 'application/json' },
        },
      )
    }

    const endpoint = piper_endpoint || 'https://0db839bdc4c3.ngrok-free.app'
    console.log(`🎤 Convertendo texto em áudio: "${texto.substring(0, 50)}..."`)
    console.log(`🌐 Usando endpoint: ${endpoint}`)

    try {
      // Construir URL com parâmetros de query
      const audioUrl = new URL(`${endpoint}/audio-url`)
      audioUrl.searchParams.append('texto', texto.trim())
      
      console.log('📤 URL de requisição:', audioUrl.toString())

      // Chamar o endpoint Piper com timeout
      const controller = new AbortController()
      const timeoutId = setTimeout(() => controller.abort(), 10000) // 10 segundos timeout

      const piperResponse = await fetch(audioUrl.toString(), {
        method: 'GET',
        signal: controller.signal,
        headers: {
          'Accept': 'application/json',
          'User-Agent': 'Inmovya-AutoTTS/1.0'
        }
      })

      clearTimeout(timeoutId)

      if (!piperResponse.ok) {
        throw new Error(`Piper retornou erro ${piperResponse.status}`)
      }

      const responseText = await piperResponse.text()
      console.log('📡 Resposta do Piper:', responseText)

      // Assumir que a resposta é uma URL direta para o arquivo WAV
      let audioFileUrl = responseText.trim()
      
      // Se não for uma URL válida, verificar se é JSON
      try {
        const jsonResponse = JSON.parse(responseText)
        if (jsonResponse.audio_url) {
          audioFileUrl = jsonResponse.audio_url
        }
      } catch {
        // Se não for JSON, assumir que é uma URL direta
      }

      // Validar se é uma URL válida
      if (!audioFileUrl.startsWith('http')) {
        audioFileUrl = `${endpoint}/${audioFileUrl.replace(/^\/+/, '')}`
      }

      console.log(`✅ Áudio gerado: ${audioFileUrl}`)

      const response: AutoTTSResponse = {
        mensagem: mensagem || texto,
        texto: texto,
        audio_url: audioFileUrl
      }

      return new Response(
        JSON.stringify(response),
        {
          headers: { ...corsHeaders, 'Content-Type': 'application/json' },
        },
      )

    } catch (piperError) {
      console.error('❌ Erro no Piper TTS:', piperError)
      
      // Retornar resposta sem áudio em caso de erro
      const fallbackResponse: AutoTTSResponse = {
        mensagem: mensagem || texto,
        texto: texto,
        erro: `Piper TTS offline: ${piperError.message}`
      }

      return new Response(
        JSON.stringify(fallbackResponse),
        {
          headers: { ...corsHeaders, 'Content-Type': 'application/json' },
        },
      )
    }

  } catch (error) {
    console.error('❌ Erro na Auto TTS Function:', error)
    return new Response(
      JSON.stringify({ 
        erro: error.message || 'Erro interno do servidor',
        mensagem: '',
        texto: ''
      }),
      {
        status: 500,
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      },
    )
  }
})