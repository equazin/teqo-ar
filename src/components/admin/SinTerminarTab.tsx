import { useCallback, useEffect, useState } from "react";
import { useAlVolverALaPestana } from "@/hooks/useAlVolverALaPestana";
import { toast } from "sonner";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { SurfaceCard } from "@/components/ui/surface-card";
import { Switch } from "@/components/ui/switch";
import { ESTADO_DE_LA_COMPRA, NOMBRE_DEL_MAIL } from "@/lib/api/compradores";
import { NOMBRE_DEL_MEDIO } from "@/lib/api/pagos";
import {
  encenderRecordatorios,
  leerSinTerminar,
  mandarRecordatorio,
  whatsappDeLaCompra,
  type CarritoSinTerminar,
  type CompraSinPagar,
  type RecordatoriosEncendidos,
  type SinTerminar,
} from "@/lib/api/sinTerminar";
import { formatearPesos } from "@/lib/tienda/dinero";

/**
 * Sin terminar: las compras que nadie pagó y los carritos de quienes pidieron un recordatorio, con cómo escribirles.
 * Los recordatorios automáticos se encienden acá (solo administradores).
 */

const formatoFechaYHora = new Intl.DateTimeFormat("es-AR", { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit", hour12: false });
const fechaYHora = (fecha: string): string => formatoFechaYHora.format(new Date(fecha));

const QUE_PASO_CON_EL_PAGO: Record<string, string> = {
  rechazado: "Intentó pagar, pero el pago fue rechazado o cancelado.",
  en_proceso: "Hay un pago en proceso.",
  sin_intento: "No llegó ningún intento de pago.",
};

const POR_QUE_NO_ESCRIBIRLE: Record<NonNullable<CompraSinPagar["freno"]>, string> = {
  pago_en_curso: "Esperá a que se resuelva antes de escribirle.",
  compro_otra: "No hace falta escribirle: ya pagó otra compra.",
  por_vencer: "El plazo está por vencer: en unos minutos vas a poder mandarle el de compra vencida.",
  sin_stock: "Ninguno de sus productos se puede comprar ahora.",
};

function textoDelPago(compra: CompraSinPagar): string {
  if (compra.medio === "transferencia" && compra.pago !== "en_proceso") return "No se confirmó ninguna transferencia.";
  return QUE_PASO_CON_EL_PAGO[compra.pago];
}

function Encendido({ titulo, detalle, desde, disabled, onCambiar }: { titulo: string; detalle: string; desde: string | null | undefined; disabled: boolean; onCambiar: (encendido: boolean) => void }) {
  return (
    <label className="flex items-start justify-between gap-4 py-4 first:pt-0 last:pb-0">
      <span className="min-w-0 space-y-1">
        <span className="block text-sm font-bold">{titulo}</span>
        <span className="block text-[13px] text-muted-foreground">{detalle}</span>
        <span className="block text-[13px]">{desde ? `Encendido desde el ${fechaYHora(desde)}.` : "Apagado."}</span>
      </span>
      <Switch checked={Boolean(desde)} disabled={disabled} onCheckedChange={onCambiar} aria-label={titulo} />
    </label>
  );
}

function recordatorioYaMandado(compra: CompraSinPagar): boolean {
  const tipo = compra.estado === "vencido" ? "vencida" : "falta_pagar";
  return compra.recordatorios.some((r) => r.tipo === tipo);
}

function FilaDeCompra({ compra, mandando, onMandar, onVerCompra }: { compra: CompraSinPagar; mandando: boolean; onMandar: () => void; onVerCompra: (id: number) => void }) {
  const whatsapp = whatsappDeLaCompra(compra);
  const yaMandado = recordatorioYaMandado(compra);
  const conviene = compra.freno === null;
  return (
    <li className="flex flex-col gap-3 px-5 py-4 text-sm">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0 space-y-1">
          <div className="flex flex-wrap items-center gap-2 font-bold">
            <span>
              {compra.numero} · <span className="tabular-nums">{formatearPesos(compra.total)}</span>
            </span>
            <Badge variant={compra.estado === "vencido" ? "muted" : "outline"}>{ESTADO_DE_LA_COMPRA[compra.estado] ?? compra.estado}</Badge>
            {compra.freno === "compro_otra" && <Badge variant="success">Pagó otra compra</Badge>}
          </div>
          <p>{compra.nombre ?? "Sin nombre"}</p>
          <p className="break-words text-[13px] text-muted-foreground">{[compra.email, compra.telefono].filter(Boolean).join(" · ")}</p>
        </div>
        <div className="flex flex-wrap gap-2">
          <Button type="button" variant="outline" size="sm" onClick={() => onVerCompra(compra.id)}>
            Ver la compra
          </Button>
          {whatsapp && conviene && (
            <Button asChild variant="outline" size="sm">
              <a href={whatsapp} target="_blank" rel="noreferrer">
                Escribirle por WhatsApp
              </a>
            </Button>
          )}
          {compra.email && conviene && (
            <Button type="button" size="sm" disabled={mandando} onClick={onMandar}>
              {mandando ? "Mandando" : yaMandado ? "Mandar otra vez" : "Mandar recordatorio"}
            </Button>
          )}
        </div>
      </div>
      {compra.productos.length > 0 && <p>{compra.productos.join(", ")}</p>}
      <p className="text-[13px] text-muted-foreground">
        {[
          `Hecha el ${fechaYHora(compra.creada_en)}`,
          NOMBRE_DEL_MEDIO[compra.medio ?? ""] ?? compra.medio,
          compra.vence_en ? `${compra.estado === "vencido" ? "venció" : "vence"} el ${fechaYHora(compra.vence_en)}` : null,
        ]
          .filter(Boolean)
          .join(" · ")}
        . {textoDelPago(compra)} {compra.freno ? POR_QUE_NO_ESCRIBIRLE[compra.freno] : ""}
      </p>
      {compra.recordatorios.map((r) => (
        <p key={r.tipo} className="text-[13px]">
          Mail «{NOMBRE_DEL_MAIL[r.tipo] ?? r.tipo}»: {fechaYHora(r.enviado_en)}, {r.confirmado_en ? "salió" : "sin confirmar"}.
        </p>
      ))}
    </li>
  );
}

function FilaDeCarrito({ carrito }: { carrito: CarritoSinTerminar }) {
  return (
    <li className="flex flex-col gap-1 px-5 py-4 text-sm">
      <p className="font-bold">{carrito.nombre ?? carrito.email}</p>
      {carrito.nombre && <p className="break-words text-[13px] text-muted-foreground">{carrito.email}</p>}
      <p>{carrito.productos.join(", ")}</p>
      <p className="text-[13px] text-muted-foreground">
        Último cambio el {fechaYHora(carrito.actualizado_en)}. {carrito.recordado_en ? `Recordatorio del ${fechaYHora(carrito.recordado_en)}.` : "Todavía sin recordatorio."}
      </p>
    </li>
  );
}

export function SinTerminarTab({ isAdmin, onVerCompra, activa = true }: { isAdmin: boolean; onVerCompra: (idDeLaCompra: number) => void; activa?: boolean }) {
  const [datos, setDatos] = useState<SinTerminar | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [guardando, setGuardando] = useState(false);
  const [mandando, setMandando] = useState<number | null>(null);

  const cargar = useCallback(async () => {
    setError(null);
    try {
      setDatos(await leerSinTerminar());
    } catch (e: unknown) {
      setError(e instanceof Error ? e.message : "No se pudo cargar lo que quedó sin terminar.");
    }
  }, []);

  useEffect(() => {
    void cargar();
  }, [cargar]);
  // Una compra que se pagó o se canceló desde otra pantalla deja de estar sin terminar: se lee al volver a esta.
  useAlVolverALaPestana(activa, () => void cargar());

  async function encender(cambio: { compras?: boolean; carritos?: boolean }, actual: RecordatoriosEncendidos) {
    setGuardando(true);
    try {
      const encendido = await encenderRecordatorios(cambio.compras ?? Boolean(actual.compras_desde), cambio.carritos ?? Boolean(actual.carritos_desde));
      setDatos((previo) => (previo ? { ...previo, encendido } : previo));
      toast.success("Guardado");
    } catch (e: unknown) {
      toast.error(e instanceof Error ? e.message : "No se pudo guardar.");
    } finally {
      setGuardando(false);
    }
  }

  async function mandar(compra: CompraSinPagar) {
    setMandando(compra.id);
    try {
      await mandarRecordatorio(compra.id, recordatorioYaMandado(compra));
      toast.success(`El recordatorio de ${compra.numero} salió.`);
    } catch (e: unknown) {
      toast.error(e instanceof Error ? e.message : "No se pudo mandar el recordatorio.");
    } finally {
      setMandando(null);
      void cargar();
    }
  }

  if (error)
    return (
      <div className="flex flex-col items-start gap-3 p-6">
        <p className="text-sm text-danger">{error}</p>
        <Button type="button" variant="outline" onClick={() => void cargar()}>
          Probar de nuevo
        </Button>
      </div>
    );
  if (!datos) return <p className="p-6 text-sm text-muted-foreground">Cargando lo que quedó sin terminar</p>;

  const { encendido, compras, carritos } = datos;
  return (
    <div className="flex max-w-[1080px] flex-col gap-6">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="flex flex-col gap-1.5">
          <h2 className="text-[28px] font-bold leading-[34px] tracking-[-0.4px]">Sin terminar</h2>
          <p className="max-w-[720px] text-sm text-muted-foreground">Las compras de los últimos 30 días que nadie pagó y los carritos de quienes pidieron un recordatorio.</p>
        </div>
        <Button type="button" variant="outline" onClick={() => void cargar()}>
          Actualizar
        </Button>
      </div>

      <SurfaceCard padding="md" className="divide-y divide-border">
        <Encendido
          titulo="Recordatorios de compras sin pagar"
          detalle="Un mail a la mitad del plazo para pagar (a la hora con Mercado Pago, al día con transferencia, con los plazos de hoy) y otro al día siguiente de vencer, si alguno de los productos se puede comprar. No le llega a quien tiene un pago en proceso o ya pagó otra compra. Vale para las compras que entren desde que lo encendés."
          desde={encendido.compras_desde}
          disabled={!isAdmin || guardando}
          onCambiar={(compras) => void encender({ compras }, encendido)}
        />
        <Encendido
          titulo="Recordatorio de carritos"
          detalle="Suma una casilla sin marcar en el checkout. A quien la marca y no confirma la compra le llega un solo mail, a las dos horas y de 9 a 21, y como mucho uno cada 7 días por persona."
          desde={encendido.carritos_desde}
          disabled={!isAdmin || guardando}
          onCambiar={(conCarritos) => void encender({ carritos: conCarritos }, encendido)}
        />
      </SurfaceCard>

      <section className="flex flex-col gap-2.5">
        <h3 className="text-lg font-bold">Compras sin pagar · {compras.length}</h3>
        {compras.length === 0 ? (
          <p className="text-sm text-muted-foreground">No hay compras sin pagar en los últimos 30 días.</p>
        ) : (
          <ul className="divide-y divide-border rounded-2xl border border-border bg-card">
            {compras.map((c) => (
              <FilaDeCompra key={c.id} compra={c} mandando={mandando === c.id} onMandar={() => void mandar(c)} onVerCompra={onVerCompra} />
            ))}
          </ul>
        )}
      </section>

      <section className="flex flex-col gap-2.5">
        <h3 className="text-lg font-bold">Carritos · {carritos.length}</h3>
        {carritos.length === 0 ? (
          <p className="text-sm text-muted-foreground">
            {encendido.carritos_desde ? "Todavía nadie pidió un recordatorio de su carrito." : "Con el recordatorio de carritos apagado, la tienda no guarda ninguno."}
          </p>
        ) : (
          <ul className="divide-y divide-border rounded-2xl border border-border bg-card">
            {carritos.map((c) => (
              <FilaDeCarrito key={c.id} carrito={c} />
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}
