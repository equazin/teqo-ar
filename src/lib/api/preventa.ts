import { supabase } from "@/lib/supabase";
import { esFecha } from "@/lib/tienda/preventa";

/**
 * Ventas › Preventa: los productos con unidades en camino en AIR, la preventa de cada uno y las compras en preventa
 * que falta despachar. Lo arma la base (panel_preventa, migración 170). De los avisos de llegada llega solo cuántas
 * personas esperan, nunca sus correos.
 */

export interface ProductoEnPreventa {
  id: number;
  nombre: string;
  sku: string | null;
  imagen: string | null;
  publicado: boolean;
  /** Stock que se puede vender hoy: el stock menos lo reservado por compras en curso. */
  disponible: number;
  /** Unidades en camino que informa AIR. No trae fecha de llegada. */
  entrante: number;
  preventa_activa: boolean;
  preventa_fecha: string | null;
  preventa_cupo: number | null;
  /** Por qué está apagada: "panel" (la apagó alguien) o "sin_entrantes" (se apagó sola). */
  preventa_motivo: "panel" | "sin_entrantes" | null;
  preventa_cambio_en: string | null;
  /** Unidades que la tienda vendería en preventa en este momento. */
  se_pueden_vender: number;
  /** Unidades vendidas en preventa que todavía no se despacharon. */
  vendidas: number;
  /** De esas, las que ya pasaron la fecha con la que se vendieron. */
  atrasadas: number;
  /** Personas que pidieron el aviso de llegada y todavía lo esperan. */
  esperan_aviso: number;
}

export interface CompraEnPreventa {
  id: number;
  numero: string;
  estado: string;
  creada_en: string;
  /** La fecha de despacho que aceptó quien compró. */
  preventa_fecha: string;
  /** Esa fecha ya pasó y la compra sigue sin despachar. */
  atrasada: boolean;
  nombre: string | null;
  total: number;
  unidades: number;
}

export interface Preventa {
  /** El día de hoy en la Argentina: el que usa la base para decidir si una fecha ya pasó. */
  hoy: string;
  productos: ProductoEnPreventa[];
  pedidos: CompraEnPreventa[];
}

const numero = (valor: unknown): number => {
  const n = Number(valor);
  return Number.isFinite(n) ? n : 0;
};
const texto = (valor: unknown): string | null => (typeof valor === "string" && valor.trim() !== "" ? valor : null);
const lista = (valor: unknown): Record<string, unknown>[] => (Array.isArray(valor) ? valor.filter((x): x is Record<string, unknown> => typeof x === "object" && x !== null) : []);

function productoDesde(fila: Record<string, unknown>): ProductoEnPreventa {
  const cupo = fila.preventa_cupo === null || fila.preventa_cupo === undefined ? null : numero(fila.preventa_cupo);
  return {
    id: numero(fila.id),
    nombre: texto(fila.nombre) ?? "Sin nombre",
    sku: texto(fila.sku),
    imagen: texto(fila.imagen),
    publicado: fila.publicado === true,
    disponible: numero(fila.disponible),
    entrante: numero(fila.entrante),
    preventa_activa: fila.preventa_activa === true,
    preventa_fecha: esFecha(fila.preventa_fecha) ? fila.preventa_fecha : null,
    preventa_cupo: cupo !== null && cupo > 0 ? cupo : null,
    preventa_motivo: fila.preventa_motivo === "panel" || fila.preventa_motivo === "sin_entrantes" ? fila.preventa_motivo : null,
    preventa_cambio_en: texto(fila.preventa_cambio_en),
    se_pueden_vender: numero(fila.se_pueden_vender),
    vendidas: numero(fila.vendidas),
    atrasadas: numero(fila.atrasadas),
    esperan_aviso: numero(fila.esperan_aviso),
  };
}

/** Lo que devuelve panel_preventa, con los números como números. Las compras sin una fecha válida se dejan afuera. */
export function preventaDesde(dato: unknown): Preventa {
  const objeto = (typeof dato === "object" && dato !== null ? dato : {}) as Record<string, unknown>;
  return {
    hoy: esFecha(objeto.hoy) ? objeto.hoy : "",
    productos: lista(objeto.productos).map(productoDesde),
    pedidos: lista(objeto.pedidos)
      .filter((fila) => esFecha(fila.preventa_fecha))
      .map((fila) => ({
        id: numero(fila.id),
        numero: texto(fila.numero) ?? `#${numero(fila.id)}`,
        estado: texto(fila.estado) ?? "",
        creada_en: texto(fila.creada_en) ?? "",
        preventa_fecha: fila.preventa_fecha as string,
        atrasada: fila.atrasada === true,
        nombre: texto(fila.nombre),
        total: numero(fila.total),
        unidades: numero(fila.unidades),
      })),
  };
}

export async function leerPreventa(): Promise<Preventa> {
  const { data, error } = await supabase.rpc("panel_preventa");
  if (error) throw new Error(`No se pudo cargar la preventa: ${error.message}`);
  return preventaDesde(data);
}

/**
 * Cuántas compras en preventa pasaron la fecha prometida sin despacharse, para el tablero. Si no se puede leer
 * devuelve 0: el número es una ayuda y no debe romper el panel.
 */
export async function contarPreventasAtrasadas(): Promise<number> {
  try {
    const { data, error } = await supabase.rpc("panel_preventa");
    if (error) return 0;
    return preventaDesde(data).pedidos.filter((p) => p.atrasada).length;
  } catch {
    return 0;
  }
}

export interface CambioDeLaPreventa {
  activa: boolean;
  /** Desde qué día se despacha (AAAA-MM-DD). Hace falta para encenderla. */
  fecha?: string | null;
  /** Tope de unidades a vender en preventa. Nulo: hasta las unidades en camino. */
  cupo?: number | null;
}

/** El tope como se escribió en el campo: nulo si quedó vacío, el número si es un entero de 1 o más y "mal" si es otra cosa. */
export function topeEscrito(escrito: string): number | null | "mal" {
  const limpio = escrito.trim();
  if (limpio === "") return null;
  if (!/^\d{1,6}$/.test(limpio)) return "mal";
  const tope = Number(limpio);
  return tope >= 1 ? tope : "mal";
}

/** Lo que falta para poder encender o cambiar la preventa, en palabras, o nulo si está bien. La base lo vuelve a revisar. */
export function revisarCambio(fecha: string, tope: number | null | "mal", hoy: string): string | null {
  if (!esFecha(fecha)) return "Cargá desde qué fecha se despacha la preventa.";
  if (hoy !== "" && fecha < hoy) return "La fecha de despacho tiene que ser de hoy en adelante.";
  if (tope === "mal") return "El tope de unidades tiene que ser 1 o más, o quedar vacío.";
  return null;
}

/** Enciende, cambia o apaga la preventa de un producto (solo administradores). Los errores de la base ya vienen en palabras. */
export async function guardarPreventa(productoId: number, cambio: CambioDeLaPreventa): Promise<void> {
  const { error } = await supabase.rpc("panel_preventa_guardar", {
    p_product_id: productoId,
    p_activa: cambio.activa,
    p_fecha: cambio.activa ? (cambio.fecha ?? null) : null,
    p_cupo: cambio.activa ? (cambio.cupo ?? null) : null,
  });
  if (error) throw new Error(error.message || "No se pudo guardar la preventa.");
}

/**
 * En qué está la preventa de un producto:
 *  - vendiendo: sin stock, con fecha vigente y unidades para vender.
 *  - completa: encendida, pero las unidades en camino (o el tope) ya están vendidas.
 *  - en_pausa: encendida, pero hay stock y el producto se vende normal.
 *  - vencida: encendida con una fecha que ya pasó; no se vende hasta cargar otra.
 *  - se_apago: se apagó sola porque AIR dejó de informar unidades en camino.
 *  - apagada: la apagó alguien desde el panel.
 *  - nunca: no se encendió nunca.
 */
export type EstadoDeLaPreventa = "vendiendo" | "completa" | "en_pausa" | "vencida" | "se_apago" | "apagada" | "nunca";

export function estadoDeLaPreventa(
  p: Pick<ProductoEnPreventa, "preventa_activa" | "preventa_fecha" | "preventa_motivo" | "disponible" | "se_pueden_vender">,
  hoy: string,
): EstadoDeLaPreventa {
  if (!p.preventa_activa) return p.preventa_motivo === "sin_entrantes" ? "se_apago" : p.preventa_motivo === "panel" ? "apagada" : "nunca";
  if (!p.preventa_fecha || (hoy !== "" && p.preventa_fecha < hoy)) return "vencida";
  if (p.disponible > 0) return "en_pausa";
  return p.se_pueden_vender > 0 ? "vendiendo" : "completa";
}
