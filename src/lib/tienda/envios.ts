import { supabase } from "@/lib/supabase";
import { formatearPesos } from "@/lib/tienda/dinero";

export interface CotizacionDeEnvio {
  precio: number | null;
  demora_dias_min: number | null;
  demora_dias_max: number | null;
  gratis: boolean;
  disponible: boolean;
}

export interface ItemDeEnvio {
  product_id: number;
  cantidad: number;
}

/**
 * Lo que se sabe del envío antes de tener el destino (ficha y carrito). Lo que despacha Teqo se cotiza con el
 * transporte según el destino, y lo que despacha New Bytes, con New Bytes: acá sale sin costo ni plazo ("no
 * disponible"), salvo que el envío sea sin cargo. Un mayorista directo con tarifa plana cargada informa esa tarifa
 * (New Bytes también, mientras tenga cargada la de respaldo). El servidor vuelve a calcular todo al confirmar la compra.
 */
export async function cotizarEnvio(items: ItemDeEnvio[], subtotal: number): Promise<CotizacionDeEnvio> {
  const { data, error } = await supabase.rpc("tienda_cotizar_envio_carrito", { p_items: items, p_subtotal: subtotal });
  if (error) throw new Error(`No se pudo cotizar el envío: ${error.message}`);
  const fila = (Array.isArray(data) ? data[0] : data) as CotizacionDeEnvio | undefined;
  return fila ?? { precio: null, demora_dias_min: null, demora_dias_max: null, gratis: false, disponible: false };
}

export interface SucursalDeEnvio {
  id: number;
  nombre: string;
  direccion: string;
  horario: string | null;
}

export type FormaDeEntrega = "domicilio" | "sucursal";

/**
 * Una opción de envío cotizada para un destino: un transporte, a domicilio o con retiro en una de sus sucursales.
 * Con el envío sin cargo, la más barata de cada forma sale sin cargo y las demás cobran solo la diferencia.
 */
export interface OpcionDeEnvio {
  /** "domicilio" (la única opción, sin Zipnova) o "<forma>-<transporte>": lo que se manda al confirmar. */
  id: string;
  forma?: FormaDeEntrega;
  precio: number;
  gratis: boolean;
  demora_dias_min: number | null;
  demora_dias_max: number | null;
  entrega_estimada: string | null;
  transporte: string | null;
  sucursales?: SucursalDeEnvio[];
}

export interface DestinoDeEnvio {
  codigo_postal: string;
  localidad: string;
  provincia: string;
}

/**
 * Cotiza el envío a un destino con el servidor (Zipnova para lo que despacha Teqo, New Bytes para lo que despacha
 * New Bytes y la tarifa plana para otro mayorista directo). El servidor vuelve a cotizar al confirmar la compra.
 */
export async function cotizarEnvioADestino(
  items: ItemDeEnvio[],
  subtotal: number,
  destino: DestinoDeEnvio,
): Promise<{ opciones: OpcionDeEnvio[]; error: string | null }> {
  const respuesta = await fetch("/api/envios?recurso=cotizar", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    // version 2: una opción por transporte (sin ella, el servidor responde la más barata de cada forma).
    body: JSON.stringify({ items, subtotal, destino, version: 2 }),
  });
  const json = (await respuesta.json().catch(() => ({}))) as { data?: { opciones?: OpcionDeEnvio[]; error?: string }; error?: string };
  if (!respuesta.ok) return { opciones: [], error: json.error ?? "No pudimos cotizar el envío. Probá en un rato." };
  return { opciones: json.data?.opciones ?? [], error: json.data?.error ?? null };
}

export const formaDe = (o: Pick<OpcionDeEnvio, "id" | "forma">): FormaDeEntrega => o.forma ?? (o.id === "sucursal" ? "sucursal" : "domicilio");

// ── Retiro en el local ───────────────────────────────────────────────────────
// Quien compra puede pasar a buscar el pedido por el local de Teqo en vez de recibirlo por un transporte, si el
// panel lo tiene encendido (Configuración › Envíos). No tiene costo ni depende del destino: no sale de la
// cotización ni pide dirección. Se pasa a retirar recién cuando llega el aviso de pedido preparado y listo.

/** La opción que se manda al confirmar una compra con retiro en el local. */
export const ID_DE_RETIRO = "local";

/** Dónde y cuándo se retira. */
export interface RetiroEnElLocal {
  direccion: string;
  horario: string;
  /** Qué llevar o por dónde entrar. Puede venir vacío. */
  indicaciones: string;
}

/** La aclaración que acompaña al retiro mientras el pedido no está listo. */
export const ACLARACION_DEL_RETIRO = "Pasá a retirar recién cuando te llegue el aviso de que tu pedido está preparado y listo. Te lo mandamos por email.";

/**
 * Si este carrito se puede retirar en el local y, si se puede, dónde y cuándo. No se ofrece cuando el retiro está
 * apagado o cuando algún producto sale directo del depósito de un mayorista. Ante un error tampoco: queda el envío.
 * El servidor lo vuelve a mirar al confirmar la compra.
 */
export async function consultarRetiro(items: ItemDeEnvio[]): Promise<RetiroEnElLocal | null> {
  if (items.length === 0) return null;
  try {
    const respuesta = await fetch("/api/envios?recurso=retiro", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ items }),
    });
    const json = (await respuesta.json().catch(() => ({}))) as { data?: { retiro?: Partial<RetiroEnElLocal> | null } };
    const datos = respuesta.ok ? json.data?.retiro : null;
    if (!datos || typeof datos.direccion !== "string" || typeof datos.horario !== "string" || !datos.direccion.trim() || !datos.horario.trim()) return null;
    return { direccion: datos.direccion.trim(), horario: datos.horario.trim(), indicaciones: typeof datos.indicaciones === "string" ? datos.indicaciones.trim() : "" };
  } catch {
    return null;
  }
}

/**
 * Dónde y cuándo se retira una compra con retiro en el local. La compra lo guarda en un texto de un dato por renglón
 * (dirección, horario, indicaciones). Nulo si no quedó guardado.
 */
export function retiroDeLaCompra(texto: string | null | undefined): RetiroEnElLocal | null {
  const [direccion = "", horario = "", ...resto] = (texto ?? "").split("\n").map((renglon) => renglon.trim());
  return direccion ? { direccion, horario, indicaciones: resto.filter(Boolean).join(" ") } : null;
}

/**
 * La fecha que estima el transporte, en palabras ("jueves 17 de diciembre"), o null si no vino o ya pasó. Zipnova la
 * manda como fecha (2026-12-17) o fecha y hora; se toma el día en Argentina.
 */
export function fechaEstimada(texto: string | null | undefined, hoy: Date = new Date()): string | null {
  const fecha = fechaDeLaEntrega(texto);
  // Una fecha de hoy o anterior ya no dice nada: los días cuentan desde que se acredita el pago.
  if (!fecha || diaEnArgentina(fecha) <= diaEnArgentina(hoy)) return null;
  return new Intl.DateTimeFormat("es-AR", { weekday: "long", day: "numeric", month: "long", timeZone: ZONA_ARGENTINA }).format(fecha).replace(",", "");
}

const ZONA_ARGENTINA = "America/Argentina/Buenos_Aires";

/** "2026-12-17" en el huso de Argentina: se compara como texto. */
const diaEnArgentina = (fecha: Date): string =>
  new Intl.DateTimeFormat("en-CA", { timeZone: ZONA_ARGENTINA, year: "numeric", month: "2-digit", day: "2-digit" }).format(fecha);

/** Con hora y huso (Z o -03:00) vale ese instante; una fecha sola se toma al mediodía de Argentina. */
function fechaDeLaEntrega(texto: string | null | undefined): Date | null {
  const limpio = (texto ?? "").trim();
  if (/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}.*(Z|[+-]\d{2}:?\d{2})$/i.test(limpio)) {
    const instante = new Date(limpio);
    return Number.isNaN(instante.getTime()) ? null : instante;
  }
  const partes = /^(\d{4})-(\d{2})-(\d{2})/.exec(limpio);
  if (!partes) return null;
  const fecha = new Date(Date.UTC(Number(partes[1]), Number(partes[2]) - 1, Number(partes[3]), 15));
  return Number.isNaN(fecha.getTime()) ? null : fecha;
}

/**
 * La opción "Más rápido" de una lista: si todas traen fecha estimada, la de fecha más temprana; si no, la de menos
 * días hábiles. Solo si es estrictamente más rápida que todas las demás; si empatan o faltan datos, ninguna.
 */
export function laMasRapida(lista: OpcionDeEnvio[]): string | undefined {
  if (lista.length < 2) return undefined;
  const fechas = lista.map((o) => fechaDeLaEntrega(o.entrega_estimada));
  const conFecha = fechas.every((f): f is Date => f !== null);
  const clave = (o: OpcionDeEnvio, i: number): number | null =>
    conFecha ? Number(diaEnArgentina(fechas[i] as Date).replace(/-/g, "")) : (o.demora_dias_max ?? o.demora_dias_min);
  const claves = lista.map(clave);
  if (claves.some((c) => c === null)) return undefined;
  const minimo = Math.min(...(claves as number[]));
  const empatadas = claves.filter((c) => c === minimo).length;
  return empatadas === 1 ? lista[claves.indexOf(minimo)].id : undefined;
}

export function textoDeDemora(cotizacion: Pick<CotizacionDeEnvio, "demora_dias_min" | "demora_dias_max">): string {
  const { demora_dias_min: min, demora_dias_max: max } = cotizacion;
  if (min === null || max === null) return "";
  if (min === max) return `Llega en ${min} ${min === 1 ? "día hábil" : "días hábiles"}`;
  return `Llega en ${min} a ${max} días hábiles`;
}

export interface ResumenDelEnvio {
  /** El costo, "Sin cargo", "A calcular" (depende del destino) o "Cotizando". */
  costo: string;
  /** Cuándo llega, o de qué depende. */
  plazo: string;
  /** El costo ya es el definitivo: no cambia con el destino. */
  costoFirme: boolean;
  /** El costo y el plazo son los mismos en cualquier provincia: solo entonces la tienda lo dice. */
  igualEnTodoElPais: boolean;
}

/**
 * Cómo contar el envío en la ficha y en el carrito, antes de que el comprador cargue su dirección. No promete lo
 * que no se sabe: si el costo depende del destino dice "A calcular", nunca un importe ni un plazo.
 */
export function resumenDelEnvio(cotizacion: CotizacionDeEnvio | null, enPreventa = false): ResumenDelEnvio {
  if (!cotizacion) return { costo: "Cotizando", plazo: "Consultando el envío", costoFirme: false, igualEnTodoElPais: false };
  if (!cotizacion.disponible) return { costo: "A calcular", plazo: "Depende de tu dirección", costoFirme: false, igualEnTodoElPais: false };
  const demora = textoDeDemora(cotizacion);
  return {
    costo: cotizacion.gratis ? "Sin cargo" : formatearPesos(cotizacion.precio ?? 0),
    // En preventa el plazo del transporte corre desde el despacho, no desde el pago.
    plazo: demora ? `${demora} ${enPreventa ? "desde el despacho" : "desde que se acredita el pago"}` : "El plazo depende de tu dirección",
    costoFirme: true,
    igualEnTodoElPais: demora !== "",
  };
}

/** Las 24 jurisdicciones, para el formulario de envío. */
export const PROVINCIAS = [
  "Buenos Aires",
  "Ciudad Autónoma de Buenos Aires",
  "Catamarca",
  "Chaco",
  "Chubut",
  "Córdoba",
  "Corrientes",
  "Entre Ríos",
  "Formosa",
  "Jujuy",
  "La Pampa",
  "La Rioja",
  "Mendoza",
  "Misiones",
  "Neuquén",
  "Río Negro",
  "Salta",
  "San Juan",
  "San Luis",
  "Santa Cruz",
  "Santa Fe",
  "Santiago del Estero",
  "Tierra del Fuego",
  "Tucumán",
] as const;

export type Provincia = (typeof PROVINCIAS)[number];
