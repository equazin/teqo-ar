import { supabase } from "@/lib/supabase";
import {
  MAXIMO_POR_LECTURA,
  type CambiosDeAjustes,
  type CambiosDelProducto,
  type CodigoDeError,
  type PedidoDeCalcular,
  type PedidoDeCotizar,
  type ProductoDeMercadoLibre,
  type RespuestaDeAjustes,
  type RespuestaDeCalcular,
  type RespuestaDeCategoria,
  type RespuestaDeCotizar,
  type RespuestaDeCuenta,
  type RespuestaDeDesvincular,
  type RespuestaDeMantener,
  type RespuestaDeProducto,
  type RespuestaDeProductos,
  type RespuestaDeVincular,
} from "../../../api/_shared/mercadolibreReglas";

/**
 * Panel › Mercado Libre: la cuenta vinculada, los ajustes y la ganancia de cada producto de AIR. Todo pasa por
 * /api/tienda?modulo=mercadolibre con la sesión de administrador: el navegador no lee estas tablas ni ve un token.
 * Los tipos y los nombres para mostrar son los del servidor y se reexportan para las pantallas.
 */

export {
  CRITERIOS_FISCALES,
  ERRORES,
  ESTADOS_DE_GANANCIA,
  IMPIDEN_COTIZAR,
  NOMBRES_DE_CUOTAS,
  NOMBRES_DE_ESTADOS,
  NOMBRES_DE_ESTADOS_DE_AIR,
  NOMBRES_DE_FALTANTES,
  NOMBRES_DE_MOTIVOS,
  NOMBRES_DE_TIPOS,
  OPCIONES_DE_CUOTAS,
  OPCION_POR_DEFECTO,
  PUBLICACION_EN_MERCADOLIBRE,
  TIPOS_DE_PUBLICACION,
  dominioDe,
} from "../../../api/_shared/mercadolibreReglas";
export type {
  AjustesDeMercadoLibre,
  CambiosDeAjustes,
  CambiosDelProducto,
  CategoriaSugerida,
  CriterioFiscal,
  CuentaDelPanel,
  EstadoDeGanancia,
  EstadoDeLaCuenta,
  Faltante,
  GananciaDelPanel,
  LecturaDelPanel,
  OpcionDeCuotas,
  ProductoDeMercadoLibre,
  ReputacionGuardada,
  RespuestaDeCalcular,
  RespuestaDeCuenta,
  RespuestaDeProductos,
  TipoDePublicacion,
} from "../../../api/_shared/mercadolibreReglas";

/** Un error del módulo. El mensaje se muestra tal cual; las decisiones se toman por `codigo`. */
export class ErrorDeMercadoLibre extends Error {
  readonly codigo: CodigoDeError | null;
  constructor(mensaje: string, codigo: CodigoDeError | null) {
    super(mensaje);
    this.name = "ErrorDeMercadoLibre";
    this.codigo = codigo;
  }
}

type Recurso = "cuenta" | "vincular" | "desvincular" | "ajustes" | "productos" | "producto" | "cotizar" | "calcular" | "categoria" | "mantener";

async function llamar<T>(recurso: Recurso, init: { method?: "GET" | "POST" | "PATCH"; cuerpo?: unknown; consulta?: Record<string, string> } = {}): Promise<T> {
  const {
    data: { session },
  } = await supabase.auth.getSession();
  const consulta = new URLSearchParams({ modulo: "mercadolibre", recurso, ...init.consulta });
  let respuesta: Response;
  try {
    respuesta = await fetch(`/api/tienda?${consulta.toString()}`, {
      method: init.method ?? "GET",
      headers: { "Content-Type": "application/json", ...(session?.access_token ? { Authorization: `Bearer ${session.access_token}` } : {}) },
      ...(init.cuerpo === undefined ? {} : { body: JSON.stringify(init.cuerpo) }),
    });
  } catch {
    throw new ErrorDeMercadoLibre("No se pudo hablar con la tienda. Revisá la conexión y probá de nuevo.", null);
  }
  const json = (await respuesta.json().catch(() => null)) as { ok?: boolean; data?: T; error?: string; details?: { codigo?: CodigoDeError } } | null;
  // Una respuesta que no es JSON (la función se quedó sin tiempo, por ejemplo) también es un error, aunque diga 200.
  if (!respuesta.ok || !json || json.ok !== true) {
    throw new ErrorDeMercadoLibre(json?.error ?? `No se pudo completar el pedido (error ${respuesta.status}).`, json?.details?.codigo ?? null);
  }
  return json.data as T;
}

export const mensajeDelError = (error: unknown, siNoHay: string): string => (error instanceof Error && error.message ? error.message : siNoHay);

export const leerCuenta = () => llamar<RespuestaDeCuenta>("cuenta");
export const pedirVinculacion = () => llamar<RespuestaDeVincular>("vincular", { method: "POST", cuerpo: {} });
export const desvincularCuenta = () => llamar<RespuestaDeDesvincular>("desvincular", { method: "POST", cuerpo: {} });
/** Vuelve a leer en Mercado Libre la reputación y la modalidad de envío. Responde bien también si falló: hay que mirar `ok`. */
export const releerCuenta = () => llamar<RespuestaDeMantener>("mantener", { method: "POST", cuerpo: {} });

/** Lleva el navegador a Mercado Libre a dar el permiso. A la vuelta, el servidor deja en /admin. */
export function irAMercadoLibre(direccion: string): void {
  window.location.assign(direccion);
}

export const leerAjustes = async () => (await llamar<RespuestaDeAjustes>("ajustes")).ajustes;
export const guardarAjustes = async (cambios: CambiosDeAjustes) => (await llamar<RespuestaDeAjustes>("ajustes", { method: "PATCH", cuerpo: cambios })).ajustes;

export const leerProductos = () => llamar<RespuestaDeProductos>("productos");
export const guardarProducto = (cambios: CambiosDelProducto) => llamar<RespuestaDeProducto>("producto", { method: "PATCH", cuerpo: cambios });
export const calcularCuenta = (pedido: PedidoDeCalcular) => llamar<RespuestaDeCalcular>("calcular", { method: "POST", cuerpo: pedido });
export const sugerirCategorias = async (productId: number) => (await llamar<RespuestaDeCategoria>("categoria", { consulta: { product_id: String(productId) } })).sugerencias;

export interface FinDeLaLectura {
  /** Por qué no se terminó. Nulo si se leyeron todos. */
  cortada: RespuestaDeCotizar["cortada"] | "frenada";
  /** Cuántos quedaron sin leer. */
  faltan: number;
}

/**
 * "Leer cargos" de una lista de productos, de a tandas. Cada llamada tiene un presupuesto de tiempo en el servidor y
 * devuelve los que no alcanzó: se piden de nuevo solo si se cortó por tiempo. Si Mercado Libre limita los pedidos o no
 * contesta, se frena y decide la persona. Lo leído hasta ahí ya está guardado y se avisa con `alAvanzar`, junto con el
 * dólar con que el servidor hizo las cuentas.
 */
export async function leerCargos(
  productIds: number[],
  opciones: { precio?: PedidoDeCotizar["precio"]; alAvanzar: (leidos: ProductoDeMercadoLibre[], hechos: number, dolar: number | null) => void; hayQueFrenar?: () => boolean },
): Promise<FinDeLaLectura> {
  let cola = productIds;
  while (cola.length > 0) {
    if (opciones.hayQueFrenar?.()) return { cortada: "frenada", faltan: cola.length };
    const tanda: PedidoDeCotizar = { product_ids: cola.slice(0, MAXIMO_POR_LECTURA), ...(opciones.precio ? { precio: opciones.precio } : {}) };
    const respuesta = await llamar<RespuestaDeCotizar>("cotizar", { method: "POST", cuerpo: tanda });
    const quedan = [...respuesta.pendientes, ...cola.slice(MAXIMO_POR_LECTURA)];
    opciones.alAvanzar(respuesta.productos, productIds.length - quedan.length, respuesta.dolar);
    if (respuesta.cortada === "limite" || respuesta.cortada === "sin_respuesta") return { cortada: respuesta.cortada, faltan: quedan.length };
    // Una tanda que no avanzó nada no se repite: sería un bucle sin fin.
    if (quedan.length >= cola.length) return { cortada: "tiempo", faltan: quedan.length };
    cola = quedan;
  }
  return { cortada: null, faltan: 0 };
}

/** Los puntos separan miles solo si van de a tres y el número no arranca con cero: 12.500 sí, 0.500 no. */
const CON_PUNTOS_DE_MILES = /^[1-9]\d{0,2}(\.\d{3})+$/;

/**
 * Un número escrito a mano, con hasta dos decimales: "12.500,50", "12500.50" y "$ 12.500" valen. Vacío: nulo. Algo
 * que no se entiende: NaN.
 */
export function leerNumeroEscrito(texto: string): number | null {
  const limpio = texto.replace(/[$%\s]/g, "");
  if (!limpio) return null;
  const coma = limpio.indexOf(",");
  const entera = coma === -1 ? limpio : limpio.slice(0, coma);
  // Con coma, los puntos solo pueden ser de miles.
  if (coma !== -1 && entera.includes(".") && !CON_PUNTOS_DE_MILES.test(entera)) return Number.NaN;
  const normal = (CON_PUNTOS_DE_MILES.test(entera) ? entera.replace(/\./g, "") : entera) + (coma === -1 ? "" : `.${limpio.slice(coma + 1)}`);
  return /^\d+(\.\d{1,2})?$/.test(normal) ? Number(normal) : Number.NaN;
}
