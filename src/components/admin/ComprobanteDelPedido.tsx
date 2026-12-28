import { useEffect, useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { useAuth } from "@/context/AuthContext";
import type { MailAlComprador } from "@/lib/api/mailsDelPanel";
import { leerComprobantes, validarTransferencia, type ComprobanteDeTransferencia } from "@/lib/api/pagos";

const pesos = new Intl.NumberFormat("es-AR", { style: "currency", currency: "ARS", maximumFractionDigits: 0 });
const formatoFechaHora = new Intl.DateTimeFormat("es-AR", { dateStyle: "long", timeStyle: "short" });

interface Props {
  pedido: { id: string | number; order_number?: string | null; status: string; total: number; payment_method?: string | null };
  /** La compra quedó pagada: quien muestra el pedido actualiza el estado y sigue el mail que le sale al comprador. */
  alAcreditar?: (mail?: MailAlComprador) => void;
}

/**
 * El comprobante de transferencia que cargó quien compró, a la vista en el resumen del pedido, con el botón para dejar
 * la compra pagada ahí mismo. Ese botón hace lo mismo que «Confirmar transferencia» de Pagos: solo un administrador, y
 * cuando la plata ya entró a la cuenta. El comprobante solo no acredita nada.
 */
export function ComprobanteDelPedido({ pedido, alAcreditar }: Props) {
  const { isAdmin } = useAuth();
  const [comprobantes, setComprobantes] = useState<ComprobanteDeTransferencia[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [confirmando, setConfirmando] = useState(false);
  const id = Number(pedido.id);
  const porTransferencia = pedido.payment_method === "transferencia";
  const esperaElPago = pedido.status === "pendiente_pago" || pedido.status === "vencido";

  useEffect(() => {
    if (!porTransferencia) return;
    let cancelado = false;
    setComprobantes(null);
    setError(null);
    leerComprobantes(id)
      .then((leido) => {
        if (!cancelado) setComprobantes(Array.isArray(leido?.comprobantes) ? leido.comprobantes : []);
      })
      .catch((e: unknown) => {
        if (!cancelado) setError(e instanceof Error ? e.message : "No se pudo leer el comprobante.");
      });
    return () => {
      cancelado = true;
    };
  }, [id, porTransferencia]);

  async function confirmar() {
    if (confirmando) return;
    const numero = pedido.order_number ?? `#${id}`;
    const pregunta = `¿Confirmás que entró la transferencia de ${pesos.format(Math.round(pedido.total))} de la compra ${numero}? La compra queda pagada y el comprador recibe el mail de pago acreditado.`;
    if (!confirm(pregunta)) return;
    setConfirmando(true);
    try {
      const { mail } = await validarTransferencia(id);
      toast.success(mail ? "Transferencia confirmada: la compra quedó pagada. El mail al comprador está saliendo." : "Transferencia confirmada: la compra quedó pagada.");
      alAcreditar?.(mail);
    } catch (e: unknown) {
      toast.error(e instanceof Error ? e.message : "No se pudo confirmar la transferencia.");
    } finally {
      setConfirmando(false);
    }
  }

  if (!porTransferencia) return null;
  // Una compra que ya no espera el pago y no tiene comprobante cargado: no hay nada para mostrar.
  if (!esperaElPago && !(comprobantes && comprobantes.length > 0)) return null;

  return (
    <div className="space-y-3 rounded-xl border border-border p-3 text-xs">
      <p className="text-[10px] font-semibold uppercase tracking-wide text-muted-foreground">Comprobante de transferencia</p>
      {error ? (
        <p className="text-danger">{error}</p>
      ) : comprobantes === null ? (
        <p className="text-muted-foreground">Buscando el comprobante</p>
      ) : comprobantes.length === 0 ? (
        <p className="text-muted-foreground">El comprador todavía no cargó el comprobante.</p>
      ) : (
        <div className="space-y-3">
          {comprobantes.map((c) => (
            <div key={c.nombre} className="space-y-1">
              <p className="text-muted-foreground">Cargado el {formatoFechaHora.format(new Date(c.cargado_en))}</p>
              {!c.url ? (
                <p className="text-danger">No se pudo abrir este archivo. Cerrá el pedido y volvé a abrirlo.</p>
              ) : c.tipo === "application/pdf" ? (
                <Button asChild size="sm" variant="outline">
                  <a href={c.url} target="_blank" rel="noreferrer">
                    Abrir el PDF del comprobante
                  </a>
                </Button>
              ) : (
                <a href={c.url} target="_blank" rel="noreferrer" title="Abrir en tamaño completo" className="block">
                  <img src={c.url} alt="Comprobante de transferencia" className="max-h-[480px] w-auto max-w-full rounded-lg border border-border" />
                </a>
              )}
            </div>
          ))}
        </div>
      )}
      {esperaElPago &&
        (isAdmin ? (
          <div className="space-y-2">
            <Button type="button" size="sm" disabled={confirmando} onClick={confirmar}>
              {confirmando ? "Confirmando" : "Marcar como pagada"}
            </Button>
            <p className="text-[11px] text-muted-foreground">Antes de confirmar, fijate que la plata haya entrado a la cuenta: el comprobante solo no acredita el pago.</p>
          </div>
        ) : (
          <p className="text-[11px] text-muted-foreground">Solo un administrador puede confirmar el pago.</p>
        ))}
    </div>
  );
}
