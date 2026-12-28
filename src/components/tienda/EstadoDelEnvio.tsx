import { useEffect, useRef, useState } from "react";
import { Link } from "react-router-dom";
import { Check, ChevronDown, CreditCard, ExternalLink, House, MapPin, Package, Truck, type LucideIcon } from "lucide-react";
import type { PedidoPublico } from "@/lib/tienda/pedidos";
import {
  actualizarSeguimiento,
  armarSeguimiento,
  debeConsultarElTransporte,
  fechaCorta,
  haceCuanto,
  type AccesoALaCompra,
  type IconoDelPaso,
  type PasoDelEnvio,
} from "@/lib/tienda/seguimiento";
import { cn } from "@/lib/utils";

const ICONOS: Record<IconoDelPaso, LucideIcon> = { pago: CreditCard, caja: Package, camion: Truck, domicilio: House, sucursal: MapPin, listo: Check };

/** Cuántos movimientos se ven antes de desplegar el resto. */
const MOVIMIENTOS_A_LA_VISTA = 4;

const PUNTO: Record<PasoDelEnvio["estado"], string> = {
  hecho: "border-foreground bg-foreground text-background",
  actual: "border-primary bg-primary text-primary-foreground shadow-[0_0_0_6px_hsl(var(--primary)/0.16)]",
  final: "border-success bg-success text-success-foreground shadow-[0_0_0_6px_hsl(var(--success)/0.16)]",
  pendiente: "border-border bg-card text-muted-foreground",
};

function Punto({ paso, chico = false }: { paso: PasoDelEnvio; chico?: boolean }) {
  const Icono = paso.estado === "hecho" || paso.estado === "final" ? Check : ICONOS[paso.icono];
  return (
    <span className={cn("relative z-[1] flex shrink-0 items-center justify-center rounded-full border-2", chico ? "h-8 w-8" : "h-9 w-9", PUNTO[paso.estado])}>
      <Icono className="h-4 w-4" strokeWidth={2.2} aria-hidden="true" />
    </span>
  );
}

const pasoCumplido = (paso: PasoDelEnvio) => paso.estado !== "pendiente";

interface Props {
  pedido: PedidoPublico;
  /** Con qué se abrió la compra: sirve para pedir una consulta nueva al transporte. */
  acceso: AccesoALaCompra;
  /** El transporte informó algo nuevo: hay que volver a cargar la compra. */
  alActualizar: () => void;
  /** En "Seguir mi compra" no está la caja del arrepentimiento de la página de la compra: se suma acá al entregarse. */
  conArrepentimiento?: boolean;
}

/** El estado del envío: los pasos con sus fechas, los movimientos del transporte y el botón para seguirlo en su página. */
export function EstadoDelEnvio({ pedido, acceso, alActualizar, conArrepentimiento = false }: Props) {
  const [ahora, setAhora] = useState(() => new Date());
  const [todos, setTodos] = useState(false);
  const consultada = useRef<number | null>(null);

  // Una consulta nueva al transporte por compra abierta, si la última tiene más de una hora.
  useEffect(() => {
    if (consultada.current === pedido.id || !debeConsultarElTransporte(pedido, new Date())) return;
    consultada.current = pedido.id;
    let vigente = true;
    actualizarSeguimiento(acceso)
      .then((hayNovedades) => {
        if (vigente && hayNovedades) alActualizar();
      })
      .catch(() => undefined);
    return () => {
      vigente = false;
    };
  }, [pedido, acceso, alActualizar]);

  // "Actualizado hace 12 minutos" sigue al día con la página abierta.
  useEffect(() => {
    const reloj = setInterval(() => setAhora(new Date()), 60_000);
    return () => clearInterval(reloj);
  }, []);

  const seguimiento = armarSeguimiento(pedido, ahora);
  if (!seguimiento) return null;

  const { titulo, detalle, pasos, movimientos, transporte, fuente, numero, enlace, consultadoEn } = seguimiento;
  const visibles = todos ? movimientos : movimientos.slice(0, MOVIMIENTOS_A_LA_VISTA);
  const actualizado = haceCuanto(consultadoEn, ahora);
  const entregado = pedido.estado === "entregado";

  return (
    <section aria-labelledby="estado-del-envio" className="rounded-2xl border border-border bg-card p-4 sm:p-6 md:px-7">
      <div className="flex flex-wrap items-start justify-between gap-x-6 gap-y-4">
        <div className="min-w-0 max-w-2xl">
          <p className="font-display text-xs font-semibold uppercase tracking-[1px] text-muted-foreground">{pedido.envio_opcion === "local" ? "Estado del retiro" : "Estado del envío"}</p>
          <h2 id="estado-del-envio" className="mt-2 text-[22px] font-bold leading-[28px] tracking-[-0.4px] md:text-[26px] md:leading-[30px]">
            {titulo}
          </h2>
          {detalle && <p className="mt-1.5 text-[15px] leading-[22px] text-muted-foreground">{detalle}</p>}
        </div>
        {numero && (
          <p className="text-sm text-muted-foreground md:text-right">
            Seguimiento{transporte ? ` ${transporte}` : ""}
            <span className="block select-all font-mono text-[15px] font-semibold tracking-[0.02em] text-foreground">{numero}</span>
          </p>
        )}
      </div>

      {/* Compu: los pasos en una fila. */}
      <ol className="mt-7 hidden md:grid" style={{ gridTemplateColumns: `repeat(${pasos.length}, minmax(0, 1fr))` }}>
        {pasos.map((paso, i) => (
          <li key={paso.nombre} className="relative flex flex-col items-center px-1.5 text-center">
            {i > 0 && (
              <span
                aria-hidden="true"
                className={cn("absolute top-[16.5px] h-[3px] rounded-full", pasoCumplido(paso) ? "bg-foreground" : "bg-border")}
                style={{ left: "calc(-50% + 22px)", right: "calc(50% + 22px)" }}
              />
            )}
            <Punto paso={paso} />
            <p className={cn("mt-3 text-sm leading-[18px]", pasoCumplido(paso) ? "font-semibold" : "font-medium text-muted-foreground")}>{paso.nombre}</p>
            <p className="mt-0.5 min-h-[17px] text-[13px] tabular-nums text-muted-foreground">{fechaCorta(paso.fecha, ahora) ?? ""}</p>
          </li>
        ))}
      </ol>

      {/* Celular: los pasos uno abajo del otro, con la fecha a la derecha. */}
      <ol className="mt-5 md:hidden">
        {pasos.map((paso, i) => {
          const siguiente = pasos[i + 1];
          return (
            <li key={paso.nombre} className={cn("relative grid grid-cols-[32px_1fr_auto] gap-x-3", siguiente && "pb-[18px]")}>
              {siguiente && (
                <span
                  aria-hidden="true"
                  className={cn("absolute bottom-0.5 left-[14.5px] top-[34px] w-[3px] rounded-full", pasoCumplido(siguiente) ? "bg-foreground" : "bg-border")}
                />
              )}
              <Punto paso={paso} chico />
              <p className={cn("mt-1.5 text-sm", pasoCumplido(paso) ? "font-semibold" : "font-medium text-muted-foreground")}>{paso.nombre}</p>
              <p className="mt-[7px] text-right text-[13px] tabular-nums text-muted-foreground">{fechaCorta(paso.fecha, ahora) ?? ""}</p>
              {paso.detalle && <p className="col-span-2 col-start-2 mt-0.5 text-[13px] text-muted-foreground">{paso.detalle}</p>}
            </li>
          );
        })}
      </ol>

      {movimientos.length > 0 && (
        <div className="mt-6 border-t border-border pt-5">
          <div className="mb-3 flex items-baseline justify-between gap-3">
            <h3 className="text-[15px] font-bold">Movimientos en {fuente}</h3>
            <p className="text-[13px] text-muted-foreground">
              {movimientos.length} en total
            </p>
          </div>
          <ol>
            {visibles.map((m, i) => (
              <li
                key={`${m.fecha ?? ""}-${i}`}
                className={cn(
                  "relative grid grid-cols-[14px_1fr] gap-x-2.5 md:grid-cols-[118px_14px_1fr] md:gap-x-3",
                  i < visibles.length - 1 && "pb-3.5",
                )}
              >
                <span aria-hidden="true" className="relative row-span-2 md:col-start-2 md:row-span-1">
                  <span className={cn("absolute left-[3px] top-[5px] h-2 w-2 rounded-full", i === 0 ? "bg-foreground" : "bg-border")} />
                  {i < visibles.length - 1 && <span className="absolute -bottom-3 left-[6px] top-[17px] w-0.5 bg-border" />}
                </span>
                <p className="text-[13px] tabular-nums text-muted-foreground md:col-start-1 md:row-start-1 md:text-right md:text-sm">{fechaCorta(m.fecha, ahora) ?? ""}</p>
                <p className={cn("text-sm leading-[19px]", i === 0 && "font-bold")}>
                  {m.texto}
                  {m.lugar && <span className="block font-normal text-muted-foreground">{m.lugar}</span>}
                </p>
              </li>
            ))}
          </ol>
          {movimientos.length > MOVIMIENTOS_A_LA_VISTA && (
            <button
              type="button"
              onClick={() => setTodos((t) => !t)}
              aria-expanded={todos}
              className="mt-3 inline-flex items-center gap-1.5 text-sm font-bold underline underline-offset-[3px]"
            >
              {todos ? "Ver menos" : `Ver los ${movimientos.length} movimientos`}
              <ChevronDown className={cn("h-4 w-4 transition-transform", todos && "rotate-180")} aria-hidden="true" />
            </button>
          )}
        </div>
      )}

      {(enlace || actualizado) && (
        <div className="mt-6 flex flex-wrap items-center gap-x-4 gap-y-2.5 border-t border-border pt-5">
          {enlace && (
            <a
              href={enlace}
              target="_blank"
              rel="noreferrer"
              className="inline-flex h-11 w-full items-center justify-center gap-2 rounded-xl border border-foreground bg-card px-[18px] text-sm font-bold transition-colors hover:bg-secondary sm:w-auto"
            >
              Seguir en {transporte ?? "el transporte"}
              <ExternalLink className="h-4 w-4" aria-hidden="true" />
            </a>
          )}
          <p className="text-[13px] text-muted-foreground">
            {actualizado
              ? `Actualizado ${actualizado} con ${fuente}`
              : numero && transporte !== "Andreani" && transporte !== "Entregar"
                ? `Si ${transporte ?? "el transporte"} te pide el número de seguimiento, está arriba.`
                : ""}
          </p>
        </div>
      )}

      {entregado && conArrepentimiento && (
        <p className="mt-5 rounded-xl bg-secondary px-4 py-3.5 text-sm text-muted-foreground">
          <span className="font-bold text-foreground">Botón de arrepentimiento.</span> Podés arrepentirte dentro de los 10 días corridos desde que
          recibiste el pedido, sin dar motivos.{" "}
          <Link
            to={`/arrepentimiento?compra=${encodeURIComponent(pedido.numero)}`}
            state={{ email: pedido.comprador.email }}
            className="font-bold text-foreground underline underline-offset-[3px]"
          >
            Me arrepentí de la compra
          </Link>
        </p>
      )}
    </section>
  );
}
