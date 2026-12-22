import { useId, useMemo, useState } from "react";
import { formatearPesos } from "@/lib/tienda/dinero";
import { fechaEstimada, formaDe, laMasRapida, textoDeDemora, type FormaDeEntrega, type OpcionDeEnvio } from "@/lib/tienda/envios";
import { cn } from "@/lib/utils";

/**
 * Checkout › Envío: el comprador elige el transporte (propuesta B, aprobada por Nico el 3/12/2026). Pestañas para
 * domicilio o retiro en sucursal, cada una "desde" su precio más bajo; en la lista, las cuatro más baratas más la más
 * rápida, y el resto con "Ver más". Cada opción dice su plazo en días hábiles y la fecha que estima el transporte.
 */

/** Cuántas opciones se ven antes de "Ver más" (además de la más rápida, si no entra). */
const A_LA_VISTA = 4;

const NOMBRE_DE_LA_FORMA: Record<FormaDeEntrega, string> = { domicilio: "A domicilio", sucursal: "Retiro en sucursal" };

const CLASE_SELECT =
  "flex h-11 w-full rounded-xl border border-input bg-card px-3 text-sm text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring";

interface Props {
  opciones: OpcionDeEnvio[];
  elegidaId: string;
  onElegir: (id: string) => void;
  sucursalId: string;
  onElegirSucursal: (id: string) => void;
  /** "Elegí la sucursal donde retirás.", cuando se quiso confirmar sin elegirla. */
  errorDeSucursal?: string;
  /**
   * La compra lleva productos en preventa: los días hábiles cuentan desde el despacho y no se muestra la fecha que
   * estima el transporte, que supone que sale hoy.
   */
  enPreventa?: boolean;
}

function Etiqueta({ children }: { children: React.ReactNode }) {
  return <span className="rounded-chip bg-accent px-2.5 py-0.5 text-xs font-medium text-foreground">{children}</span>;
}

export function OpcionesDeEnvio({ opciones, elegidaId, onElegir, sucursalId, onElegirSucursal, errorDeSucursal, enPreventa = false }: Props) {
  const [verTodas, setVerTodas] = useState(false);
  const idDeLaLista = useId();
  const elegida = opciones.find((o) => o.id === elegidaId) ?? null;
  const formaElegida: FormaDeEntrega = elegida ? formaDe(elegida) : "domicilio";

  const porForma = useMemo(() => {
    const grupos: Record<FormaDeEntrega, OpcionDeEnvio[]> = { domicilio: [], sucursal: [] };
    for (const o of opciones) grupos[formaDe(o)].push(o);
    for (const forma of Object.keys(grupos) as FormaDeEntrega[]) grupos[forma].sort((a, b) => a.precio - b.precio);
    return grupos;
  }, [opciones]);

  const formas = (Object.keys(porForma) as FormaDeEntrega[]).filter((forma) => porForma[forma].length > 0);
  const lista = porForma[formaElegida];
  const hayGratis = lista.some((o) => o.gratis);
  const varias = lista.length > 1;
  // "Más barato" solo si de verdad es la más barata (sin empate con la segunda).
  const masBarata = varias && lista[0].precio < lista[1].precio ? lista[0].id : undefined;
  const masRapida = laMasRapida(lista);
  // A la vista: las más baratas, la más rápida y siempre la elegida.
  const aLaVista = new Set(lista.slice(0, A_LA_VISTA).map((o) => o.id));
  if (masRapida) aLaVista.add(masRapida);
  if (elegidaId) aLaVista.add(elegidaId);
  const visibles = verTodas ? lista : lista.filter((o) => aLaVista.has(o.id));
  const plegables = lista.length - lista.filter((o) => aLaVista.has(o.id)).length;

  function elegirForma(forma: FormaDeEntrega) {
    const primera = porForma[forma][0];
    if (!primera || forma === formaElegida) return;
    setVerTodas(false);
    onElegir(primera.id);
  }

  return (
    <div className="space-y-3">
      {formas.length > 1 && (
        <div className="grid grid-cols-2 gap-1.5 rounded-chip border border-border bg-card p-1" role="group" aria-label="Forma de entrega">
          {formas.map((forma) => {
            const activa = forma === formaElegida;
            return (
              <button
                key={forma}
                type="button"
                onClick={() => elegirForma(forma)}
                aria-pressed={activa}
                className={cn(
                  "flex min-h-[52px] flex-col items-center justify-center rounded-chip border px-3 py-1.5 text-sm transition-colors",
                  activa ? "border-foreground bg-foreground text-background" : "border-transparent text-foreground hover:bg-secondary",
                )}
              >
                <span className="font-bold">{NOMBRE_DE_LA_FORMA[forma]}</span>
                <span className="text-xs">{porForma[forma][0].gratis ? "sin cargo" : `desde ${formatearPesos(porForma[forma][0].precio)}`}</span>
              </button>
            );
          })}
        </div>
      )}

      <div id={idDeLaLista} className="space-y-2.5">
        {visibles.map((opcion) => {
          const fecha = enPreventa ? "" : fechaEstimada(opcion.entrega_estimada);
          const demora = textoDeDemora(opcion);
          const plazo = [demora, fecha ? `llega cerca del ${fecha}` : ""].filter(Boolean).join(" · ");
          const titulo = opcion.transporte ?? (formaDe(opcion) === "sucursal" ? "Retiro en sucursal del transporte" : "A domicilio");
          return (
            <label
              key={opcion.id}
              className={cn(
                "flex cursor-pointer gap-3 rounded-2xl border p-4 transition-colors",
                opcion.id === elegidaId ? "border-foreground bg-secondary" : "border-border bg-card hover:bg-secondary",
              )}
            >
              <input type="radio" name="opcion_envio" value={opcion.id} checked={opcion.id === elegidaId} onChange={() => onElegir(opcion.id)} className="mt-1" />
              <span className="min-w-0 flex-1 space-y-1">
                <span className="flex flex-wrap items-baseline justify-between gap-2">
                  <span className="flex flex-wrap items-center gap-2">
                    <span className="font-bold">{titulo}</span>
                    {varias && opcion.id === masBarata && <Etiqueta>Más barato</Etiqueta>}
                    {varias && opcion.id === masRapida && <Etiqueta>Más rápido</Etiqueta>}
                  </span>
                  <span className="font-bold tabular-nums">{opcion.gratis ? "Sin cargo" : formatearPesos(opcion.precio)}</span>
                </span>
                {plazo && <span className="block text-sm text-muted-foreground">{plazo}</span>}
                {hayGratis && !opcion.gratis && <span className="block text-xs text-muted-foreground">Pagás solo la diferencia con el envío sin cargo.</span>}
              </span>
            </label>
          );
        })}
      </div>
      {plegables > 0 && (
        <button
          type="button"
          onClick={() => setVerTodas((previo) => !previo)}
          aria-expanded={verTodas}
          aria-controls={idDeLaLista}
          className="min-h-11 rounded-xl border border-input px-4 text-sm font-bold text-foreground hover:bg-secondary"
        >
          {verTodas ? "Ver menos opciones" : plegables === 1 ? "Ver 1 opción más" : `Ver ${plegables} opciones más`}
        </button>
      )}

      {elegida && formaElegida === "sucursal" && (
        <label className="block space-y-1 text-sm">
          <span className="font-medium">{elegida.transporte ? `Sucursal de ${elegida.transporte} donde retirás` : "Sucursal donde retirás"}</span>
          <select value={sucursalId} onChange={(e) => onElegirSucursal(e.target.value)} className={CLASE_SELECT} aria-invalid={Boolean(errorDeSucursal)}>
            <option value="">Elegí la sucursal</option>
            {(elegida.sucursales ?? []).map((s) => (
              <option key={s.id} value={String(s.id)}>
                {`${s.nombre} · ${s.direccion}${s.horario ? ` · ${s.horario}` : ""}`}
              </option>
            ))}
          </select>
          {errorDeSucursal && <span className="block text-danger">{errorDeSucursal}</span>}
        </label>
      )}

      {lista.some((o) => textoDeDemora(o)) && (
        <p className="text-xs text-muted-foreground">
          {enPreventa
            ? "Los días hábiles cuentan desde el despacho de la preventa."
            : "Los días hábiles cuentan desde que se acredita el pago. La fecha la estima el transporte."}
        </p>
      )}
    </div>
  );
}
