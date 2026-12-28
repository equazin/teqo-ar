import { useEffect, useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { enlaceDeWhatsApp } from "@/lib/api/compradores";
import { leerPedidoDeOpinion, mandarPedidoDeOpinion, type PedidoDeOpinion } from "@/lib/api/opiniones";

const formatoFecha = new Intl.DateTimeFormat("es-AR", { dateStyle: "long" });

function fecha(iso: string | null | undefined): string {
  const dia = iso ? new Date(iso) : null;
  return dia && !Number.isNaN(dia.getTime()) ? formatoFecha.format(dia) : "";
}

/** Las compras ya pagadas que todavía no figuran entregadas: recién ahí se les puede pedir la opinión. */
const EN_CAMINO = ["pagado", "preparando", "enviado"];

interface Props {
  pedido: { id: string | number; order_number?: string | null; status: string; comprador_telefono?: string | null };
}

/**
 * El enlace para opinar de una compra entregada, a mano en el resumen del pedido: para mandárselo por WhatsApp o por
 * mail sin esperar el mail automático de los 10 días. Las reglas las pone el servidor (recurso pedir de
 * api/_tienda/opiniones.ts): solo compras entregadas, y nunca a quien pidió que no le pidamos más opiniones.
 */
export function OpinionDelPedido({ pedido }: Props) {
  const id = Number(pedido.id);
  const entregada = pedido.status === "entregado";
  const [estado, setEstado] = useState<PedidoDeOpinion | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [mandando, setMandando] = useState(false);

  useEffect(() => {
    if (!entregada) return;
    let cancelado = false;
    setEstado(null);
    setError(null);
    leerPedidoDeOpinion(id)
      .then((leido) => {
        if (!cancelado) setEstado(leido);
      })
      .catch((e: unknown) => {
        if (!cancelado) setError(e instanceof Error ? e.message : "No se pudo leer el pedido de opinión.");
      });
    return () => {
      cancelado = true;
    };
  }, [id, entregada]);

  if (EN_CAMINO.includes(pedido.status)) {
    return (
      <p className="rounded-xl border border-border bg-secondary/40 p-3 text-xs text-muted-foreground">
        <span className="font-semibold text-foreground">Opinión de la compra.</span> Cuando la compra figure entregada o retirada, acá vas a poder mandarle
        el enlace para que deje su opinión, sin esperar el mail de los 10 días.
      </p>
    );
  }
  if (!entregada) return null;

  const numero = pedido.order_number ?? `#${id}`;
  const enlace = estado?.enlace ?? null;
  const mensaje = enlace ? `Hola, te escribimos de Teqo por tu compra ${numero}. ¿Nos contás cómo te fue? Dejás tu opinión acá: ${enlace}` : "";
  // Con un teléfono que no se puede llevar al formato de WhatsApp, se abre WhatsApp para elegir el contacto a mano.
  const whatsapp = enlace ? `${enlaceDeWhatsApp(pedido.comprador_telefono ?? null) ?? "https://wa.me/"}?text=${encodeURIComponent(mensaje)}` : null;
  const mailEnviadoEn = estado?.mail?.enviado_en ?? null;
  const cuantas = Number(estado?.opiniones ?? 0);

  async function copiar() {
    if (!enlace) return;
    try {
      await navigator.clipboard.writeText(enlace);
      toast.success("Enlace copiado.");
    } catch {
      toast.error("No se pudo copiar. Seleccioná el enlace del recuadro y copialo a mano.");
    }
  }

  async function mandar() {
    if (mandando || !estado) return;
    const pregunta = mailEnviadoEn
      ? `El mail para opinar de la compra ${numero} ya salió. ¿Se lo mandás de nuevo?`
      : `¿Le mandás ahora el mail para que opine sobre la compra ${numero}? Es el mismo que sale solo a los 10 días de entregada: no le va a llegar dos veces.`;
    if (!confirm(pregunta)) return;
    setMandando(true);
    try {
      const nuevo = await mandarPedidoDeOpinion(id);
      setEstado(nuevo);
      if (nuevo.envio?.enviado) toast.success(`El mail para opinar de ${numero} salió.`);
      else toast.error(nuevo.envio?.motivo ?? "No se pudo mandar el mail. Probá de nuevo en un rato.");
    } catch (e: unknown) {
      toast.error(e instanceof Error ? e.message : "No se pudo mandar el mail. Probá de nuevo en un rato.");
    } finally {
      setMandando(false);
    }
  }

  return (
    <div className="space-y-2 rounded-xl border border-border bg-secondary/40 p-3 text-xs">
      <p className="text-[10px] font-semibold uppercase tracking-wide text-muted-foreground">Opinión de la compra</p>
      {error ? (
        <p className="text-danger">{error}</p>
      ) : !estado ? (
        <p className="text-muted-foreground">Leyendo el pedido de opinión</p>
      ) : (
        <>
          {cuantas > 0 && (
            <p className="font-semibold text-foreground">
              Ya dejó {cuantas} {cuantas === 1 ? "opinión: la ves" : "opiniones: las ves"} en Opiniones.
            </p>
          )}
          {!estado.disponible ? (
            <p className="text-muted-foreground">{estado.motivo ?? "A esta compra no se le puede pedir la opinión ahora."}</p>
          ) : !estado.queda_por_opinar ? (
            <p className="text-muted-foreground">Ya opinó sobre toda la compra: no hace falta pedirle nada más.</p>
          ) : (
            <>
              <p className="text-muted-foreground">
                El mail para opinar le llega solo a los 10 días de entregada, si está encendido en Opiniones. Si querés que opine antes, mandale el enlace ahora.
              </p>
              <div className="flex flex-wrap items-center gap-2">
                {whatsapp && (
                  <Button asChild size="sm" variant="outline">
                    <a href={whatsapp} target="_blank" rel="noopener noreferrer">
                      Mandarlo por WhatsApp
                    </a>
                  </Button>
                )}
                <Button type="button" size="sm" variant="outline" disabled={!enlace} onClick={() => void copiar()}>
                  Copiar el enlace
                </Button>
                <Button type="button" size="sm" variant="outline" disabled={mandando || !estado.mail?.se_puede} onClick={() => void mandar()}>
                  {mandando ? "Mandando el mail" : mailEnviadoEn ? "Volver a mandar el mail" : "Mandar el mail ahora"}
                </Button>
              </div>
              {enlace && (
                <input
                  readOnly
                  value={enlace}
                  aria-label="Enlace para opinar"
                  onFocus={(evento) => evento.currentTarget.select()}
                  className="w-full rounded-lg border border-border bg-background px-2 py-1.5 text-xs text-foreground"
                />
              )}
              {estado.mail?.motivo && <p className="text-muted-foreground">{estado.mail.motivo}</p>}
              <p className="text-muted-foreground">
                {!mailEnviadoEn
                  ? "Todavía no le salió el mail para opinar."
                  : estado.mail?.confirmado
                    ? `El mail para opinar le salió el ${fecha(mailEnviadoEn)}.`
                    : `El mail para opinar del ${fecha(mailEnviadoEn)} quedó sin confirmar: puede no haberle llegado.`}
              </p>
            </>
          )}
        </>
      )}
    </div>
  );
}
