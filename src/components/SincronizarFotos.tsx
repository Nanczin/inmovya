// Em segundo plano (computador com o Inmovya Scale): uma vez por dia, busca no WhatsApp Web as fotos
// de perfil dos leads que ainda não têm (ou que têm há mais de 7 dias). Não abre conversa nenhuma.
import { useEffect } from "react";
import { sincronizarFotos } from "@/lib/fotosLeads";

export function SincronizarFotos() {
  useEffect(() => {
    const t = window.setTimeout(() => sincronizarFotos().catch(() => undefined), 45000);
    return () => window.clearTimeout(t);
  }, []);
  return null;
}
