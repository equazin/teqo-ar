import { useEffect, useRef, useState, type ChangeEvent } from "react";
import { Button } from "@/components/ui/button";
import { prepararComprobante } from "@/lib/tienda/comprobante";
import { cargarComprobante, comprobantesCargados, type ComprobantesDeLaCompra } from "@/lib/tienda/pagos";

const formatoFechaHora = new Intl.DateTimeFormat("es-AR", { dateStyle: "long", timeStyle: "short" });

const NO_SE_PUDO_CARGAR = "No pudimos cargar el comprobante. Probá de nuevo en un rato.";

/**
 * Quien paga por transferencia carga acá el comprobante: una foto, una captura de pantalla o el PDF. Queda guardado en
 * privado para que la tienda lo revise. La compra sigue pendiente hasta que la tienda confirma que la plata entró.
 */
export function ComprobanteDeTransferencia({ pedidoId, token }: { pedidoId: number; token: string }) {
  const [estado, setEstado] = useState<ComprobantesDeLaCompra | null>(null);
  const [cargando, setCargando] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const entrada = useRef<HTMLInputElement>(null);

  useEffect(() => {
    let cancelado = false;
    comprobantesCargados(pedidoId, token)
      .then((leido) => {
        if (!cancelado) setEstado(leido);
      })
      // Sin la lista igual se puede cargar: el servidor decide si corresponde.
      .catch(() => undefined);
    return () => {
      cancelado = true;
    };
  }, [pedidoId, token]);

  async function alElegir(evento: ChangeEvent<HTMLInputElement>) {
    const archivo = evento.target.files?.[0];
    // Se vacía para que elegir el mismo archivo otra vez vuelva a avisar.
    evento.target.value = "";
    if (!archivo || cargando) return;
    setError(null);
    setCargando(true);
    try {
      const listo = await prepararComprobante(archivo);
      setEstado(await cargarComprobante(pedidoId, token, listo));
    } catch (e: unknown) {
      // Los mensajes propios se muestran; uno del navegador (sin conexión) o un código pelado, no.
      const propio = e instanceof Error && !(e instanceof TypeError) && e.message !== "" && !/^Error \d+$/.test(e.message);
      setError(propio ? (e as Error).message : NO_SE_PUDO_CARGAR);
    } finally {
      setCargando(false);
    }
  }

  const cargados = estado?.comprobantes ?? [];
  const puedeCargar = estado ? estado.se_puede_cargar : true;
  if (!puedeCargar && cargados.length === 0) return null;

  return (
    <div className="space-y-3 rounded-2xl border border-border bg-secondary p-6" aria-live="polite">
      <p className="font-bold">{cargados.length > 0 ? "Recibimos tu comprobante" : "Cargá el comprobante"}</p>
      {cargados.length > 0 ? (
        <>
          <ul className="space-y-1 text-sm">
            {cargados.map((c) => (
              <li key={c.cargado_en}>Cargado el {formatoFechaHora.format(new Date(c.cargado_en))}</li>
            ))}
          </ul>
          <p className="text-sm text-muted-foreground">Lo revisamos y te avisamos por email cuando el pago quede acreditado. No hace falta que hagas nada más.</p>
        </>
      ) : (
        <p className="text-sm text-muted-foreground">
          Cuando hagas la transferencia, cargá acá la foto, la captura de pantalla o el PDF del comprobante. Lo revisamos y te avisamos por email cuando el
          pago quede acreditado.
        </p>
      )}
      {puedeCargar && (
        <>
          <input ref={entrada} type="file" accept="image/*,application/pdf" className="sr-only" tabIndex={-1} aria-hidden="true" onChange={alElegir} />
          <Button type="button" size="lg" variant={cargados.length > 0 ? "outline" : "default"} disabled={cargando} onClick={() => entrada.current?.click()}>
            {cargando ? "Cargando el comprobante" : cargados.length > 0 ? "Cargar otro comprobante" : "Elegir el archivo"}
          </Button>
        </>
      )}
      {error && (
        <p className="text-sm text-danger" role="alert">
          {error}
        </p>
      )}
    </div>
  );
}
