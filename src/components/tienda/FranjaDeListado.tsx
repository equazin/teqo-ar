import type { ReactNode } from "react";
import { cn } from "@/lib/utils";

interface Props {
  titulo: string;
  bajada?: string | null;
  /** Cuántos productos hay; sin el dato todavía, el número ocupa su lugar sin verse y nada salta cuando llega. */
  cantidad?: number;
  /** Lo que va debajo de la bajada, como el botón del asesoramiento en las categorías gamer. */
  accion?: ReactNode;
  /** Cómo se llama lo que se cuenta, en singular y en plural. Sin el dato, "producto" y "productos". */
  unidad?: [string, string];
}

/**
 * La cabecera de un listado (categoría, ofertas, nuevos ingresos) en la franja grafito de los bloques del inicio: el
 * título, la bajada y la cantidad de productos a la derecha (maqueta 5, elegida por Nico el 14/12/2026). En el celular
 * va sin la bajada y más baja, para que la franja no empuje el listado fuera de la pantalla.
 */
export function FranjaDeListado({ titulo, bajada, cantidad, accion, unidad = ["producto", "productos"] }: Props) {
  return (
    <div className="flex items-end justify-between gap-4 rounded-2xl bg-foreground px-4 py-3.5 text-background md:gap-8 md:px-7 md:py-6">
      <div className="flex min-w-0 max-w-[760px] flex-col gap-2">
        <h1 className="font-display text-[28px] font-bold uppercase leading-none md:text-[44px]">{titulo}</h1>
        {bajada && <p className="hidden text-[15px] leading-relaxed text-background/75 md:block">{bajada}</p>}
        {accion && <div className="mt-2 flex flex-wrap items-center gap-x-3.5 gap-y-2">{accion}</div>}
      </div>
      <p className={cn("flex shrink-0 flex-col items-end leading-none", cantidad === undefined && "invisible")} aria-hidden={cantidad === undefined || undefined}>
        <span className="font-display text-[24px] font-bold tabular-nums md:text-[34px]">{cantidad ?? 0}</span>
        <span className="mt-0.5 whitespace-nowrap text-xs text-background/75 md:mt-1 md:text-[13px]">{cantidad === 1 ? unidad[0] : unidad[1]}</span>
      </p>
    </div>
  );
}
