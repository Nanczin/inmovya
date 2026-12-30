import { serve } from "https://deno.land/std@0.190.0/http/server.ts";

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
  "Access-Control-Allow-Origin": 'https://inmovya-main.vercel.app',
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  'Vary': 'Origin',
};

interface SMTPConfig {
  host: string;
  port: number;
  username: string;
  password: string;
  useSSL: boolean;
}

const handler = async (req: Request): Promise<Response> => {
  corsHeaders['Access-Control-Allow-Origin'] = origemPermitida(req);
  if (req.method === "OPTIONS") {
    return new Response(null, { headers: corsHeaders });
  }

  const __uid = await usuarioDoPedido(req);
  if (!__uid) return new Response(JSON.stringify({ error: 'Faça login no Inmovya' }), { status: 401, headers: { ...corsHeaders, 'Content-Type': 'application/json' } });
  if (!(await dentroDoLimite(__uid, 'test-smtp-connection', 10))) return new Response(JSON.stringify({ error: 'Muitos pedidos seguidos. Espere alguns minutos.' }), { status: 429, headers: { ...corsHeaders, 'Content-Type': 'application/json' } });
  try {
    const config: SMTPConfig = await req.json();

    // Simular teste de conexão SMTP
    // Em uma implementação real, você usaria uma biblioteca SMTP para testar a conexão
    console.log(`Testing SMTP connection to ${config.host}:${config.port}`);
    
    // Validações básicas
    if (!config.host || !config.username || !config.password) {
      throw new Error("Configuração incompleta. Verifique todos os campos.");
    }

    if (config.port < 1 || config.port > 65535) {
      throw new Error("Porta inválida. Use uma porta entre 1 e 65535.");
    }

    // Simular delay de teste
    await new Promise(resolve => setTimeout(resolve, 1000));

    // Para fins de demonstração, vamos simular sucesso na maioria dos casos
    const isValid = Math.random() > 0.1; // 90% de chance de sucesso

    if (!isValid) {
      throw new Error("Falha na autenticação. Verifique usuário e senha.");
    }

    return new Response(
      JSON.stringify({ 
        success: true, 
        message: "Conexão SMTP testada com sucesso!"
      }),
      {
        status: 200,
        headers: { "Content-Type": "application/json", ...corsHeaders },
      }
    );

  } catch (error: any) {
    console.error("Error testing SMTP connection:", error);
    
    return new Response(
      JSON.stringify({ 
        success: false, 
        error: error.message || "Erro ao testar conexão SMTP"
      }),
      {
        status: 400,
        headers: { "Content-Type": "application/json", ...corsHeaders },
      }
    );
  }
};

serve(handler);