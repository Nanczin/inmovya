// Foto do WhatsApp do lead (ou as iniciais, se não tiver foto).
import { useFotoLead } from "@/lib/fotosLeads";

const iniciais = (nome?: string | null) =>
  String(nome || "?")
    .replace(/[^\p{L}\p{N}\s]/gu, " ")
    .trim()
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((p) => p[0]!.toUpperCase())
    .join("") || "?";

export function FotoLead({ leadId, nome, tamanho = 32, className = "" }: { leadId?: string | null; nome?: string | null; tamanho?: number; className?: string }) {
  const foto = useFotoLead(leadId);
  const estilo = { width: tamanho, height: tamanho, minWidth: tamanho };
  if (foto)
    return <img src={foto} alt={nome ? `Foto de ${nome}` : "Foto do lead"} width={tamanho} height={tamanho} loading="lazy" className={`rounded-full object-cover shrink-0 ${className}`} style={estilo} />;
  return (
    <span
      aria-hidden="true"
      className={`inline-flex items-center justify-center rounded-full bg-primary/15 text-primary font-bold shrink-0 select-none ${className}`}
      style={{ ...estilo, fontSize: Math.max(10, Math.round(tamanho * 0.38)) }}
    >
      {iniciais(nome)}
    </span>
  );
}
