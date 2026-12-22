/**
 * Reglas de la preventa que comparten la tienda, el panel y el servidor, sin red ni entorno.
 *
 * Un producto se vende en preventa cuando no le queda stock, AIR informa unidades en camino y en el panel se le
 * cargó desde qué fecha se despacha. La cuenta de cuántas unidades quedan la hace la base (migración 170): acá
 * está solo lo que hay que decidir o mostrar con ese dato.
 */

/** Una fecha de calendario como la guarda la base: "2027-01-15". */
const FECHA = /^(\d{4})-(\d{2})-(\d{2})$/;

/** Si el texto es una fecha de calendario que existe. */
export function esFecha(valor: unknown): valor is string {
  if (typeof valor !== "string") return false;
  const partes = FECHA.exec(valor);
  if (!partes) return false;
  const [anio, mes, dia] = [Number(partes[1]), Number(partes[2]), Number(partes[3])];
  const fecha = new Date(Date.UTC(anio, mes - 1, dia));
  return fecha.getUTCFullYear() === anio && fecha.getUTCMonth() === mes - 1 && fecha.getUTCDate() === dia;
}

// Es un día de calendario, no un instante: se formatea en UTC para que no se corra según dónde se lea.
const larga = new Intl.DateTimeFormat("es-AR", { timeZone: "UTC", day: "numeric", month: "long", year: "numeric" });
const corta = new Intl.DateTimeFormat("es-AR", { timeZone: "UTC", day: "numeric", month: "long" });

const comoFecha = (fecha: string): Date => new Date(`${fecha}T00:00:00Z`);

/** "2027-01-15" → "15 de enero de 2027". Lo que no es una fecha vuelve como vino. */
export function fechaLarga(fecha: string): string {
  return esFecha(fecha) ? larga.format(comoFecha(fecha)) : fecha;
}

/** "2027-01-15" → "15 de enero", para las etiquetas. */
export function fechaCorta(fecha: string): string {
  return esFecha(fecha) ? corta.format(comoFecha(fecha)) : fecha;
}

/** El día de hoy en la Argentina, como lo calcula la base (tienda_hoy). */
export function hoyEnArgentina(ahora: Date = new Date()): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "America/Argentina/Buenos_Aires", year: "numeric", month: "2-digit", day: "2-digit" }).format(ahora);
}

/** Lo que el comprador tiene que leer antes de pagar una preventa. Sin promesa de entrega: solo el despacho. */
export function fraseDeDespacho(fecha: string): string {
  return `Se despacha desde el ${fechaLarga(fecha)}.`;
}

/** La preventa de un producto, como la devuelve tienda_preventa_de: cuántas unidades quedan y desde cuándo se despacha. */
export interface PreventaDisponible {
  disponible: number;
  fecha: string;
}

export type LineaEvaluada =
  /** Se puede vender. `preventa` es la fecha de despacho si sale de la preventa, o null si sale del stock. */
  | { ok: true; preventa: string | null }
  /** No alcanza. `enPreventa` dice de dónde faltan; `quedan`, cuántas se pueden pedir. */
  | { ok: false; enPreventa: boolean; quedan: number };

/**
 * Si una cantidad de un producto se puede vender y de dónde sale. Va igual que tienda_crear_pedido (migración 170):
 * mientras queda stock se vende solo el stock, y la preventa empieza cuando se termina. Una misma línea no mezcla
 * stock y preventa.
 */
export function evaluarLinea(cantidad: number, stock: number, reservado: number, preventa: PreventaDisponible | null | undefined): LineaEvaluada {
  const disponible = stock - reservado;
  if (cantidad <= disponible) return { ok: true, preventa: null };
  const enPreventa = disponible <= 0 && preventa ? Math.max(0, preventa.disponible) : 0;
  if (enPreventa > 0 && preventa) {
    return cantidad <= enPreventa ? { ok: true, preventa: preventa.fecha } : { ok: false, enPreventa: true, quedan: enPreventa };
  }
  return { ok: false, enPreventa: false, quedan: Math.max(0, disponible) };
}

/** La fecha desde la que se despacha un pedido entero: la más lejana de sus líneas, o null si nada es preventa. */
export function fechaDelPedido(fechas: ReadonlyArray<string | null | undefined>): string | null {
  const validas = fechas.filter(esFecha).sort();
  return validas.length > 0 ? validas[validas.length - 1] : null;
}

/**
 * Si lo que aceptó el comprador cubre la fecha real del pedido. Aceptar una fecha más lejana vale (la real es
 * antes); una más cercana, o ninguna, no.
 */
export function aceptaLaFecha(aceptada: unknown, real: string | null): boolean {
  if (real === null) return true;
  return esFecha(aceptada) && aceptada >= real;
}
