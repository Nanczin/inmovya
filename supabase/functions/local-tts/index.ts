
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

serve(async (req) => {
  corsHeaders['Access-Control-Allow-Origin'] = origemPermitida(req);
  if (req.method === 'OPTIONS') {
    return new Response('ok', { headers: corsHeaders })
  }

  const __uid = await usuarioDoPedido(req);
  if (!__uid) return new Response(JSON.stringify({ error: 'Faça login no Inmovya' }), { status: 401, headers: { ...corsHeaders, 'Content-Type': 'application/json' } });
  if (!(await dentroDoLimite(__uid, 'local-tts', 60))) return new Response(JSON.stringify({ error: 'Muitos pedidos seguidos. Espere alguns minutos.' }), { status: 429, headers: { ...corsHeaders, 'Content-Type': 'application/json' } });
  try {
    const { text, voice = 'pt_BR-cadu-medium', serverUrl } = await req.json()

    if (!text) {
      throw new Error('Text is required')
    }

    // Get server URL from request or environment or use default
    const piperServerUrl = serverUrl || Deno.env.get('PIPER_TTS_URL') || 'http://127.0.0.1:8080'
    
    // Build URL with query parameters for GET request
    const url = new URL(`${piperServerUrl}/speak`)
    url.searchParams.append('text', text)
    url.searchParams.append('voice', voice)

    console.log(`Chamando Piper TTS: ${url.toString()}`)

    // Make request to local Piper TTS server
    const response = await fetch(url.toString(), {
      method: 'GET',
      headers: {
        'Accept': 'audio/wav',
        'User-Agent': 'Inmovya-TTS/1.0'
      }
    })

    console.log(`Resposta do servidor: ${response.status} ${response.statusText}`)
    console.log(`Content-Type: ${response.headers.get('content-type')}`)

    if (!response.ok) {
      const errorText = await response.text()
      console.error(`Erro do servidor Piper: ${errorText}`)
      
      // Check if it's an HTML response (like ngrok warning page)
      if (errorText.includes('<!DOCTYPE html>') || errorText.includes('<html')) {
        throw new Error('Servidor ngrok bloqueado. Configure o ngrok com --host-header=rewrite ou use um túnel autenticado.')
      }
      
      throw new Error(`Servidor Piper TTS retornou erro ${response.status}: ${errorText}`)
    }

    const contentType = response.headers.get('content-type')
    
    // Check if response is actually audio
    if (!contentType?.includes('audio')) {
      const responseText = await response.text()
      console.error(`Resposta inesperada (não é áudio): ${responseText}`)
      
      if (responseText.includes('<!DOCTYPE html>') || responseText.includes('<html')) {
        throw new Error('Servidor ngrok retornou página HTML. Configure o ngrok corretamente ou use um servidor direto.')
      }
      
      throw new Error('Servidor não retornou áudio válido')
    }

    // Get the WAV file as array buffer
    const audioBuffer = await response.arrayBuffer()
    
    if (audioBuffer.byteLength === 0) {
      throw new Error('Áudio gerado está vazio')
    }

    console.log(`Áudio gerado: ${audioBuffer.byteLength} bytes`)
    
    // Convert to base64 for transport
    const base64Audio = btoa(
      String.fromCharCode(...new Uint8Array(audioBuffer))
    )

    return new Response(
      JSON.stringify({ 
        success: true,
        audio_data: base64Audio,
        content_type: 'audio/wav',
        text,
        voice
      }),
      {
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      },
    )
  } catch (error) {
    console.error('Erro na geração de áudio:', error)
    
    return new Response(
      JSON.stringify({ 
        success: false,
        error: error.message || 'Servidor de voz indisponível no momento.'
      }),
      {
        status: 500,
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      },
    )
  }
})
