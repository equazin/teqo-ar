/**
 * La capa de fiestas (16/12/2026 al 6/1/2027, pedido de Nico del 16/12/2026): la franja de arriba, las luces, el aviso
 * de envíos, los regalos por presupuesto, la etiqueta "Idea de regalo" y el saludo del pie. Cada pieza se dibuja sola
 * según la etapa de hoy (src/lib/tienda/fiestas.ts) y fuera de las fiestas no dibuja nada.
 */
import { useEffect, useId, useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { CalendarDays, Gift } from "lucide-react";
import { FotoDeProducto } from "@/components/tienda/FotoDeProducto";
import { Bloque, EncabezadoDeSeccion } from "@/components/tienda/Seccion";
import { imagenPrincipal, listarCategorias, listarProductosPorIds, type ProductoPublico } from "@/lib/tienda/catalogo";
import { formatearPesos } from "@/lib/tienda/dinero";
import { BAJADA_DEL_BLOQUE_DE_REGALOS, TEXTOS_DE_FIESTAS, avisoDeEnvios, etapaDeFiestas, mensajeDeLaFranja, useFiestas } from "@/lib/tienda/fiestas";
import { catalogoParaRegalar, categoriasParaRegalar, resumirPorRango, type RangoDeRegalo, type ResumenDeRango } from "@/lib/tienda/regalos";
import { cn } from "@/lib/utils";

/** La dirección de la guía de regalos, entera o abierta en un rango. */
export const rutaDeRegalos = (rango?: RangoDeRegalo | null): string => (rango ? `/regalos?presupuesto=${rango.id}` : "/regalos");

// ── Las luces ───────────────────────────────────────────────────────────────

const ANCHO_DEL_TRAMO = 720;
const ALTO_DE_LAS_LUCES = 30;
const RADIO_DEL_FOCO = 4.6;

/** Azar repetible: las luces salen iguales en cada visita. */
function azar(semilla: number): () => number {
  let a = semilla >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const redondo = (v: number): number => Math.round(v * 100) / 100;

/** Un tramo de guirnalda que empieza y termina a la misma altura, para repetirlo a lo ancho sin que se note la unión. */
function trazarGuirnalda(semilla: number): { cable: string; focos: Array<{ x: number; y: number; giro: number }> } {
  const al = azar(semilla);
  const ondas = 4;
  const paso = ANCHO_DEL_TRAMO / ondas;
  const caida = 8;
  const porOnda = 5;
  let cable = "";
  const focos: Array<{ x: number; y: number; giro: number }> = [];
  for (let i = 0; i < ondas; i += 1) {
    const x1 = i * paso;
    const x2 = x1 + paso;
    const cx = (x1 + x2) / 2;
    const cy = caida * 2 * (0.85 + al() * 0.3);
    cable += `${i === 0 ? "M0,0" : ""} Q${redondo(cx)},${redondo(cy)} ${redondo(x2)},0`;
    for (let k = 1; k <= porOnda; k += 1) {
      const t = (k - 0.5) / porOnda;
      focos.push({ x: (1 - t) * (1 - t) * x1 + 2 * (1 - t) * t * cx + t * t * x2, y: 2 * (1 - t) * t * cy, giro: (al() - 0.5) * 26 });
    }
  }
  return { cable, focos };
}

const GUIRNALDA = trazarGuirnalda(17);
const r = RADIO_DEL_FOCO;
const FORMA_DEL_FOCO = `M0,${redondo(r * 0.55)} C${redondo(r * 0.95)},${redondo(r * 0.75)} ${redondo(r * 0.95)},${redondo(r * 2.5)} 0,${redondo(r * 2.6)} C${redondo(-r * 0.95)},${redondo(r * 2.5)} ${redondo(-r * 0.95)},${redondo(r * 0.75)} 0,${redondo(r * 0.55)}Z`;

/**
 * Una guirnalda de luces a todo el ancho, en rojo y en el color del texto (grafito sobre claro, blanco sobre grafito).
 * `conBrillo`: un halo detrás de cada foco, para los fondos oscuros.
 */
export function Guirnalda({ conBrillo = false, className }: { conBrillo?: boolean; className?: string }) {
  const id = `luces-${useId().replace(/[^a-zA-Z0-9]/g, "")}`;
  return (
    <svg aria-hidden focusable="false" width="100%" height={ALTO_DE_LAS_LUCES} className={cn("pointer-events-none block", className)}>
      <defs>
        <pattern id={id} width={ANCHO_DEL_TRAMO} height={ALTO_DE_LAS_LUCES} patternUnits="userSpaceOnUse">
          <path d={GUIRNALDA.cable} fill="none" stroke="hsl(var(--foreground) / 0.45)" strokeWidth={1.3} strokeLinecap="round" />
          {GUIRNALDA.focos.map((foco, i) => {
            const color = i % 2 === 0 ? "hsl(var(--primary))" : "hsl(var(--foreground))";
            return (
              <g key={i} transform={`translate(${redondo(foco.x)},${redondo(foco.y)}) rotate(${redondo(foco.giro)})`}>
                {conBrillo && <circle cx={0} cy={redondo(r * 1.5)} r={redondo(r * 2.6)} fill={color} fillOpacity={0.16} />}
                <rect x={redondo(-r * 0.42)} y={redondo(-r * 0.1)} width={redondo(r * 0.84)} height={redondo(r * 0.8)} rx={redondo(r * 0.18)} fill="hsl(var(--foreground) / 0.7)" />
                <path d={FORMA_DEL_FOCO} fill={color} />
                <ellipse cx={redondo(-r * 0.28)} cy={redondo(r * 1.3)} rx={redondo(r * 0.16)} ry={redondo(r * 0.42)} fill="hsl(var(--background))" fillOpacity={0.55} />
              </g>
            );
          })}
        </pattern>
      </defs>
      <rect width="100%" height={ALTO_DE_LAS_LUCES} fill={`url(#${id})`} />
    </svg>
  );
}

/** Las luces que cuelgan del encabezado en las páginas interiores (en el inicio ya están en la portada). */
export function GuirnaldaDelEncabezado() {
  if (!etapaDeFiestas()) return null;
  return (
    <div className="pointer-events-none absolute inset-x-0 top-full z-[5] h-[30px] overflow-hidden" aria-hidden>
      <Guirnalda className="-mt-0.5" />
    </div>
  );
}

// ── La franja de arriba y el acceso a la guía ────────────────────────────────

/** La franja grafito arriba de todo: la etapa, el plazo de envío si está cargado (si no, las cuotas) y el enlace a la guía. */
export function FranjaDeFiestas() {
  const { etapa, datos } = useFiestas();
  if (!etapa) return null;
  const textos = TEXTOS_DE_FIESTAS[etapa];
  const mensaje = mensajeDeLaFranja(etapa, datos);
  return (
    <div className="bg-foreground text-background">
      <p className="container mx-auto flex min-h-[38px] items-center justify-center gap-2 px-2.5 py-1 text-center text-[12.5px] leading-tight md:min-h-[42px] md:gap-3 md:px-4 md:text-[13.5px]">
        <Gift className="hidden h-[17px] w-[17px] shrink-0 md:block" aria-hidden />
        <b className="whitespace-nowrap font-bold">{textos.franja.titulo}</b>
        <span className="hidden h-1 w-1 shrink-0 rounded-full bg-primary min-[350px]:block" aria-hidden />
        <span className="hidden whitespace-nowrap min-[350px]:inline md:hidden">{mensaje.corto}</span>
        <span className="hidden whitespace-nowrap md:inline">{mensaje.largo}</span>
        <Link
          to="/regalos"
          className="whitespace-nowrap rounded-chip border border-background/50 px-2.5 py-[3px] text-xs font-bold transition-colors hover:bg-background/10 md:px-3 md:py-1 md:text-[12.5px]"
        >
          <span className="md:hidden">Ver</span>
          <span className="hidden md:inline">{textos.franja.enlace}</span> →
        </Link>
      </p>
    </div>
  );
}

/** "Regalos" en la barra de categorías, antes de Ofertas, mientras duran las fiestas. */
export function AccesoARegalos({ className }: { className?: string }) {
  if (!etapaDeFiestas()) return null;
  return (
    <Link to="/regalos" className={cn("flex items-center gap-2 whitespace-nowrap rounded-chip bg-foreground font-bold text-background transition-colors hover:bg-foreground/85", className)}>
      <Gift className="h-4 w-4" aria-hidden />
      Regalos
    </Link>
  );
}

// ── El aviso de envíos ───────────────────────────────────────────────────────

/** El aviso de envíos de las fiestas, con las fechas cargadas en el panel. Sin fechas no se muestra. */
export function AvisoDeEnviosDeFiestas({ className }: { className?: string }) {
  const { etapa, datos } = useFiestas();
  if (!etapa) return null;
  const texto = avisoDeEnvios(etapa, datos);
  if (!texto) return null;
  return (
    <div className={cn("flex flex-wrap items-start gap-x-3.5 gap-y-2 rounded-2xl border border-primary/30 bg-primary/5 px-3.5 py-3 text-[13.5px] leading-snug sm:flex-nowrap sm:items-center sm:px-5 sm:text-[14.5px]", className)}>
      <span className="flex h-[30px] w-[30px] shrink-0 items-center justify-center rounded-full bg-primary text-primary-foreground sm:h-9 sm:w-9">
        <CalendarDays className="h-4 w-4 sm:h-[19px] sm:w-[19px]" aria-hidden />
      </span>
      <p className="min-w-0 flex-1 basis-[200px]">
        <b className="font-bold">{TEXTOS_DE_FIESTAS[etapa].aviso}</b> {texto}
      </p>
      <Link to="/ayuda" className="-my-3 ml-[44px] whitespace-nowrap py-3 text-sm font-bold hover:underline sm:ml-0">
        Cómo son los envíos →
      </Link>
    </div>
  );
}

// ── Regalos por presupuesto ──────────────────────────────────────────────────

/** La etiqueta colgante con el tope del rango: "Hasta $ 50.000". */
export function EtiquetaDeRango({ rango, className }: { rango: RangoDeRegalo; className?: string }) {
  return (
    <span className={cn("flex origin-top -rotate-[4deg] flex-col items-center drop-shadow-[0_6px_8px_rgba(0,0,0,0.16)]", className)}>
      <span className="h-[22px] w-[1.5px] bg-foreground/40" />
      <span className="relative -mt-[9px] flex h-20 w-[98px] flex-col items-center justify-end bg-card pb-[11px] [clip-path:polygon(22px_0,calc(100%-22px)_0,100%_22px,100%_100%,0_100%,0_22px)] sm:h-[90px] sm:w-28 sm:pb-3.5">
        <span className="absolute left-1/2 top-[9px] h-[9px] w-[9px] -translate-x-1/2 rounded-full bg-border" />
        <span className="text-[10px] font-bold uppercase leading-none tracking-[0.16em] text-primary">{rango.antes}</span>
        <span className="mt-[3px] whitespace-nowrap font-display text-[23px] font-extrabold leading-none text-foreground sm:text-[26px]">{formatearPesos(rango.monto)}</span>
      </span>
    </span>
  );
}

export interface RegalosPorRango {
  resumen: ResumenDeRango[];
  /** Las fichas de las muestras, por id. */
  productos: Map<number, ProductoPublico>;
  /** Cuántos productos con stock hay en total. */
  total: number;
}

/**
 * El catálogo con stock repartido en los cinco rangos, con las muestras de cada uno. null mientras carga o si falla.
 * `porRango`: cuántas muestras por rango (una para el bloque del inicio, cuatro para la guía).
 */
export function useRegalosPorRango(porRango: number, ideas: number[], activo = true): RegalosPorRango | null {
  const [regalos, setRegalos] = useState<RegalosPorRango | null>(null);
  const claveDeIdeas = ideas.join(",");
  useEffect(() => {
    if (!activo) return;
    let cancelado = false;
    Promise.all([catalogoParaRegalar(), listarCategorias()])
      .then(async ([filas, raices]) => {
        const resumen = resumirPorRango(filas, { paraRegalar: categoriasParaRegalar(raices), ideas, porRango });
        const fichas = await listarProductosPorIds(resumen.flatMap((x) => x.muestras));
        if (!cancelado) setRegalos({ resumen, productos: new Map(fichas.map((p) => [p.id, p])), total: filas.length });
      })
      .catch(() => {
        // Sin catálogo no hay guía: el bloque del inicio no se dibuja y la página lo dice.
        if (!cancelado) setRegalos({ resumen: [], productos: new Map(), total: 0 });
      });
    return () => {
      cancelado = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [porRango, claveDeIdeas, activo]);
  return regalos;
}

function TarjetaDeRango({ item, foto }: { item: ResumenDeRango; foto: string | null }) {
  return (
    <Link to={rutaDeRegalos(item.rango)} className="flex h-full flex-col gap-[7px] rounded-2xl border border-border bg-card p-[9px] transition-colors hover:border-input sm:gap-2.5 sm:p-3">
      <span className="relative flex h-[150px] items-end justify-end rounded-xl bg-placa-foto p-2.5 sm:h-[178px] sm:px-4 sm:py-3.5">
        <EtiquetaDeRango rango={item.rango} className="absolute left-2 top-0 z-[2] sm:left-3" />
        {foto && <FotoDeProducto src={foto} alt="" loading="lazy" className="max-h-[84px] max-w-[44%] object-contain mix-blend-multiply sm:max-h-[122px] sm:max-w-[45%]" />}
      </span>
      <span className="flex items-center justify-between px-1 pb-0.5 text-[13px] sm:text-sm">
        <span>
          <b className="font-bold tabular-nums">{item.total}</b> {item.total === 1 ? "idea" : "ideas"}
        </span>
        <span className="font-bold">Ver →</span>
      </span>
    </Link>
  );
}

function EsqueletoDeRango() {
  return <div className="h-[196px] animate-pulse rounded-2xl border border-border bg-placa-foto sm:h-[238px]" aria-hidden />;
}

/** El bloque del inicio: cinco tarjetas, una por rango de precio, con cuántas ideas hay en stock en cada uno. */
export function RegalosPorPresupuesto() {
  const { etapa, datos } = useFiestas();
  const regalos = useRegalosPorRango(1, datos.ideas_de_regalo, Boolean(etapa));
  const conIdeas = useMemo(() => regalos?.resumen.filter((x) => x.total > 0) ?? [], [regalos]);
  if (!etapa) return null;
  // Con la guía cargada y ningún rango con stock, el bloque no va.
  if (regalos && conIdeas.length === 0) return null;
  return (
    <Bloque etiqueta={TEXTOS_DE_FIESTAS[etapa].bloque}>
      <EncabezadoDeSeccion titulo={TEXTOS_DE_FIESTAS[etapa].bloque} bajada={BAJADA_DEL_BLOQUE_DE_REGALOS} enlace={{ texto: "Ver la guía de regalos", ruta: "/regalos" }} />
      <ul className="grid grid-cols-2 gap-2.5 sm:grid-cols-3 sm:gap-4 lg:grid-cols-5">
        {regalos
          ? conIdeas.map((item) => {
              const muestra = item.muestras.map((id) => regalos.productos.get(id)).find((p) => p && imagenPrincipal(p));
              return (
                <li key={item.rango.id}>
                  <TarjetaDeRango item={item} foto={muestra ? imagenPrincipal(muestra) : null} />
                </li>
              );
            })
          : Array.from({ length: 5 }).map((_, i) => (
              <li key={i}>
                <EsqueletoDeRango />
              </li>
            ))}
        {/* En el celular las cinco tarjetas dejan un hueco: lo ocupa el acceso a la guía entera. */}
        <li className="lg:hidden">
          <Link to="/regalos" className="flex h-full min-h-[150px] flex-col justify-between rounded-2xl bg-primary p-4 text-primary-foreground transition-colors hover:bg-primary/90">
            <Gift className="h-[30px] w-[30px]" aria-hidden />
            <strong className="font-display text-[27px] font-extrabold uppercase leading-[0.95]">Toda la guía de regalos</strong>
            <span className="text-sm font-bold">Ver la guía →</span>
          </Link>
        </li>
      </ul>
    </Bloque>
  );
}

// ── La etiqueta de las tarjetas y el saludo del pie ──────────────────────────

/** "Idea de regalo" entre las etiquetas de la foto de la tarjeta, en los productos elegidos en el panel. */
export function IdeaDeRegalo({ productoId }: { productoId: number }) {
  const { etapa, datos } = useFiestas();
  if (!etapa || !datos.ideas_de_regalo.includes(productoId)) return null;
  return (
    <span className="ml-auto inline-flex items-center gap-[5px] whitespace-nowrap rounded-chip border border-border bg-card py-[3px] pl-[7px] pr-[9px] text-[11px] font-bold leading-tight text-foreground">
      <Gift className="h-3 w-3 text-primary" aria-hidden />
      Idea de regalo
    </span>
  );
}

/** El saludo de las fiestas, arriba del pie, con sus luces. */
export function SaludoDeFiestas() {
  const etapa = etapaDeFiestas();
  if (!etapa) return null;
  const { titulo, texto } = TEXTOS_DE_FIESTAS[etapa].saludo;
  return (
    <div className="relative overflow-hidden rounded-2xl border border-border bg-card px-[18px] pb-[18px] pt-[34px] sm:px-7 sm:pb-5">
      <Guirnalda conBrillo className="absolute inset-x-0 -top-[3px]" />
      <p className="flex flex-col gap-1.5 text-[15px] sm:flex-row sm:items-baseline sm:gap-2.5">
        <b className="font-display text-2xl font-bold uppercase leading-none tracking-[0.01em]">{titulo}</b>
        <span className="text-muted-foreground">{texto}</span>
      </p>
    </div>
  );
}
