import { waitUntil } from "@vercel/functions";
import type { VercelRequest, VercelResponse } from "@vercel/node";

import { fail, methodNotAllowed, ok } from "../_shared/http.js";
import { createMailerTransport, getDefaultFromEmail, registroDelEnvio, sanitizeHeaderText } from "../_shared/mailer.js";
import { compraRecibidaHTML } from "../_shared/plantillas.js";
import { aceptaLaFecha, esFecha, evaluarLinea, fechaDelPedido, fechaLarga, type PreventaDisponible } from "../_shared/preventa.js";
import { ID_DE_RETIRO, MENSAJE_SIN_RETIRO, retiroDelPedido, textoDeDondeSeRetira, textoDelRetiro, type DatosDelRetiro } from "../_shared/retiro.js";
import { pedidoDeLaTiendaSchema, type PedidoDeLaTienda } from "../_shared/schemas.js";
import { getSupabaseAdmin } from "../_shared/supabaseServer.js";
import { medioConfigurado } from "../_shared/cobros.js";
import {
  cotizacionReciente,
  destinosSinCobertura,
  formaDe,
  MENSAJE_ENVIO_CAMBIO,
  mensajeSinCobertura,
  opcionElegida,
  opcionesDeEnvio,
  provinciaSinCobertura,
  retiroEnElLocal,
  type FormaDeEntrega,
  type OpcionDeEnvio,
} from "./envios.js";

/**
 * POST /api/checkout · crea el pedido de un invitado.
 * Los precios, el envío, el cupón y el stock se resuelven acá, nunca con lo que manda el navegador.
 * El pedido nace pendiente de pago; solo la función de pagos lo marca pagado.
 * Un producto sin stock se vende solo si está en preventa (migración 170), y con la fecha de despacho aceptada.
 */

/**
 * El pedido lleva productos en preventa y el comprador no aceptó esa fecha (o aceptó una anterior): no se crea nada.
 * La tienda recibe la fecha, se la muestra y le pide que confirme.
 */
export class PreventaSinAceptar extends Error {
  constructor(
    readonly fecha: string,
    retira = false,
  ) {
    super(`Este pedido tiene productos en preventa: se ${retira ? "prepara" : "despacha"} desde el ${fechaLarga(fecha)}. Confirmá esa fecha para seguir.`);
    this.name = "PreventaSinAceptar";
  }
}

export const config = { maxDuration: 30 };

const INTENTOS_POR_MINUTO = 10;
const intentos = new Map<string, number[]>();

function excedeLaTasa(clave: string): boolean {
  const ahora = Date.now();
  const recientes = (intentos.get(clave) ?? []).filter((t) => ahora - t < 60_000);
  recientes.push(ahora);
  intentos.set(clave, recientes);
  if (intentos.size > 5_000) {
    const masVieja = intentos.keys().next().value;
    if (masVieja !== undefined) intentos.delete(masVieja);
  }
  return recientes.length > INTENTOS_POR_MINUTO;
}

interface ProductoParaVender {
  id: number;
  name: string;
  name_custom: string | null;
  name_original: string | null;
  sku: string | null;
  active: boolean;
  stock: number;
  stock_reserved: number | null;
  precio_final_ars: number | null;
  /** Solo si hoy está en oferta: el precio sin la oferta. */
  precio_lista_ars?: number | null;
  iva_rate: number | null;
  weight_kg: number | null;
  cost_price: number | null;
  supplier_multiplier: number | null;
  publicado: boolean;
  category_id: number | null;
}

interface ServicioParaVender {
  id: string;
  nombre: string;
  precios: Record<string, unknown> | null;
  solo_con_pc: boolean;
  activo: boolean;
  iva_rate: number | null;
}

// Las piezas de una PC completa, por categoría: las mismas que PASOS_DE_UNA_PC en src/lib/tienda/servicios.ts
// (procesador, motherboard, memoria, almacenamiento y gabinete) con las categorías de src/lib/tienda/armador.ts.
const CATEGORIAS_DE_UNA_PC = ["procesadores", "motherboards", "memorias-ram", "discos-internos", "gabinetes"];

async function carritoConPcCompleta(supabase: ReturnType<typeof getSupabaseAdmin>, ids: number[]): Promise<boolean> {
  const { data, error } = await supabase.from("tienda_productos").select("id, categoria_slug").in("id", ids);
  if (error) throw new Error(`No se pudieron leer las categorías del carrito: ${error.message}`);
  const categorias = new Set(((data ?? []) as Array<{ categoria_slug: string | null }>).map((p) => p.categoria_slug));
  return CATEGORIAS_DE_UNA_PC.every((c) => categorias.has(c));
}

interface Cupon {
  id: string;
  code: string;
  discount_type: "percentage" | "fixed";
  discount_value: number;
  min_purchase: number | null;
  max_discount: number | null;
  max_uses: number | null;
  used_count: number | null;
  expires_at: string | null;
  client_id: string | null;
  is_active: boolean | null;
  /** Cupón personal (el de la próxima compra): se usa solo con la sesión de la cuenta que lo activó. */
  email_destino: string | null;
  categorias: number[] | null;
}

export interface UsuarioDeLaSesion {
  id: string;
  email: string | null;
}

/** La sesión del cliente, si compra con la cuenta abierta: la necesitan los cupones personales. */
async function usuarioDeLaSesion(req: VercelRequest): Promise<UsuarioDeLaSesion | null> {
  const bearer = req.headers.authorization;
  const token = bearer?.startsWith("Bearer ") ? bearer.slice(7) : undefined;
  if (!token) return null;
  const { data } = await getSupabaseAdmin().auth.getUser(token);
  return data.user ? { id: data.user.id, email: data.user.email ?? null } : null;
}

/** Las categorías del cupón con sus subcategorías (hasta tres niveles). */
async function categoriasConHijas(supabase: ReturnType<typeof getSupabaseAdmin>, raices: number[]): Promise<Set<number>> {
  const todas = new Set(raices.map(Number));
  let nivel = [...todas];
  for (let i = 0; i < 3 && nivel.length > 0; i += 1) {
    const { data, error } = await supabase.from("categories").select("id").in("parent_id", nivel);
    if (error) throw new Error(`No se pudieron leer las categorías del cupón: ${error.message}`);
    nivel = ((data ?? []) as Array<{ id: number }>).map((c) => Number(c.id)).filter((id) => !todas.has(id));
    for (const id of nivel) todas.add(id);
  }
  return todas;
}

const aDosDecimales = (n: number): number => Math.round(n * 100) / 100;

/** Lo que la compra guarda del creador cuyo código usó el comprador (programa de creadores, migración 178). */
export interface CreadorDeLaCompra {
  creador_id: string;
  creador_modalidad: "credito" | "comision";
  creador_porcentaje: number;
}

/** Las reglas generales del programa que deciden sobre cuánto suma una compra. */
export interface ReglasDeCreadores {
  /** Un producto con más oferta que esta no suma (en %). */
  ofertaMaxima: number;
  /** La comisión de un producto no se lleva más que esta parte de lo que deja (en %). */
  topeSobreGanancia: number;
}

/** Las reglas como están guardadas en la configuración, con los mismos límites y valores por defecto que la base. */
export function reglasDeCreadores(valor: unknown): ReglasDeCreadores {
  const v = (valor && typeof valor === "object" ? valor : {}) as { oferta_maxima?: unknown; tope_sobre_ganancia?: unknown };
  const numero = (crudo: unknown, porDefecto: number, minimo: number, maximo: number): number => {
    const n = crudo === null || crudo === undefined || crudo === "" ? NaN : Number(crudo);
    return Number.isFinite(n) ? Math.min(Math.max(n, minimo), maximo) : porDefecto;
  };
  return { ofertaMaxima: numero(v.oferta_maxima, 5, 0, 100), topeSobreGanancia: numero(v.tope_sobre_ganancia, 60, 1, 100) };
}

/**
 * El creador de un código, con la modalidad y el porcentaje de este momento (la compra los guarda así) y las reglas
 * del programa. Sin código, null. Un código que no existe, de un creador en pausa o con el programa apagado tampoco
 * suma, y la compra sigue igual: el código puede venir cargado desde un enlace de hace semanas, y eso no es motivo para
 * perder la venta. Lo único que frena es el código propio: un creador no suma por sus compras, y se le avisa.
 */
export async function resolverCreador(
  supabase: ReturnType<typeof getSupabaseAdmin>,
  codigo: string | undefined,
  emails: Array<string | null | undefined>,
): Promise<{ creador: CreadorDeLaCompra; reglas: ReglasDeCreadores } | null> {
  const limpio = codigo?.trim().toUpperCase();
  if (!limpio || !/^[A-Z0-9]{3,20}$/.test(limpio)) return null;
  type FilaDeCreador = { id: string; email: string; modalidad: string; porcentaje_credito: number | string; porcentaje_comision: number | string; activo: boolean };
  let c: FilaDeCreador | null;
  let valor: { activo?: unknown } | null;
  try {
    const [{ data: creador, error }, { data: configuracion, error: errorDeConfiguracion }] = await Promise.all([
      supabase.from("creadores").select("id, email, modalidad, porcentaje_credito, porcentaje_comision, activo").eq("codigo", limpio).maybeSingle(),
      supabase.from("tienda_configuracion").select("valor").eq("clave", "programa_de_creadores").maybeSingle(),
    ]);
    if (error || errorDeConfiguracion) throw new Error((error ?? errorDeConfiguracion)?.message ?? "sin detalle");
    c = creador as FilaDeCreador | null;
    valor = ((configuracion as { valor?: unknown } | null)?.valor ?? null) as { activo?: unknown } | null;
  } catch (e: unknown) {
    // Si no se puede leer, la compra sigue sin creador: queda en el registro para revisarlo.
    console.error(`[checkout] No se pudo leer el código de creador ${limpio}:`, e instanceof Error ? e.message : e);
    return null;
  }
  // "activo" como lo lee la base: verdadero solo si está guardado así.
  const programaActivo = valor?.activo === true || valor?.activo === "true";
  if (!c || !c.activo || !programaActivo) return null;
  const propios = emails.filter((e): e is string => Boolean(e)).map((e) => e.trim().toLowerCase());
  if (propios.includes(String(c.email ?? "").toLowerCase())) throw new Error("Ese es tu código de creador: tus propias compras no suman. Dejalo vacío para seguir.");
  const modalidad = c.modalidad === "comision" ? "comision" : "credito";
  const porcentaje = Number(modalidad === "comision" ? c.porcentaje_comision : c.porcentaje_credito);
  return {
    creador: { creador_id: c.id, creador_modalidad: modalidad, creador_porcentaje: Number.isFinite(porcentaje) ? porcentaje : 0 },
    reglas: reglasDeCreadores(valor),
  };
}

/** Una línea de producto del pedido, con lo que hace falta para saber si suma para un creador y sobre cuánto. */
export interface LineaParaElCreador {
  /** El precio del producto antes del margen del medio de pago (precio_final_ars). */
  precioBase: number;
  /** El precio sin la oferta, si hoy está en oferta (precio_lista_ars); null si no. */
  precioDeLista: number | null;
  cantidad: number;
  /** Lo que paga el comprador por unidad, con el medio que eligió. */
  cobrado: number;
  /** Lo que cuesta la unidad con IVA, en pesos de hoy; null si no se conoce. */
  costoConIva: number | null;
}

/**
 * Sobre cuánto suma una compra para el creador. Cuenta el precio de contado de cada producto (el del medio de pago más
 * barato: que el comprador pague en cuotas no suma más), sin los productos con más oferta que la permitida ni aquellos
 * donde la comisión se llevaría más que el tope de lo que el producto deja, y baja en la misma proporción que el
 * descuento del pedido. Los servicios y el envío no entran: acá solo llegan líneas de producto.
 */
export function baseDelCreador(
  lineas: LineaParaElCreador[],
  d: ReglasDeCreadores & { porcentaje: number; margenDeContado: number; redondeo: number; subtotal: number; descuento: number },
): { base: number; sinComision: number } {
  const redondeo = Math.max(Number(d.redondeo) || 10, 1);
  let suma = 0;
  let sinComision = 0;
  for (const l of lineas) {
    // El precio de contado, redondeado como lo muestra la tienda; nunca más que lo que se cobró.
    const contado = Math.min(Math.round((l.precioBase * (1 + d.margenDeContado / 100)) / redondeo) * redondeo, l.cobrado);
    // Con más oferta que la permitida. El precio con oferta ya viene redondeado, así que se le da ese medio paso.
    const enOferta = l.precioDeLista !== null && l.precioDeLista > 0 && l.precioBase < l.precioDeLista * (1 - d.ofertaMaxima / 100) - redondeo / 2 - 0.01;
    // La red de seguridad: con el costo de hoy, la comisión no se lleva más que el tope de lo que deja el producto.
    const comision = (contado * d.porcentaje) / 100;
    const dejaPoco = l.costoConIva !== null && l.costoConIva > 0 && comision > ((contado - l.costoConIva) * d.topeSobreGanancia) / 100 + 0.01;
    if (enOferta || dejaPoco) {
      sinComision += 1;
      continue;
    }
    suma += contado * l.cantidad;
  }
  const queda = d.subtotal > 0 ? Math.min(Math.max(1 - d.descuento / d.subtotal, 0), 1) : 0;
  return { base: aDosDecimales(suma * queda), sinComision };
}

/**
 * Lo que la compra guarda para el creador además de quién es: sobre cuánto suma y cuántos productos quedaron afuera.
 * Si no se puede calcular devuelve los dos vacíos y la compra sigue: la cuenta del creador usa entonces lo pagado en
 * productos (creadores_ventas, migración 178).
 */
async function montoParaElCreador(
  supabase: ReturnType<typeof getSupabaseAdmin>,
  calculado: Pick<PedidoCalculado, "paraElCreador" | "redondeo" | "subtotal" | "descuento">,
  porcentaje: number,
  reglas: ReglasDeCreadores,
): Promise<{ creador_base: number | null; creador_sin_comision: number | null }> {
  try {
    // El precio de contado es el del medio de pago más barato entre los activos, como en la vista pública de precios.
    // Sin este dato el monto no se puede calcular: si la lectura falla, se intenta una vez más.
    const leer = () => supabase.from("medios_de_pago").select("margen_porcentaje").eq("activo", true);
    let leido = await leer();
    if (leido.error) leido = await leer();
    const { data, error } = leido;
    if (error) throw new Error(error.message);
    const margenes = ((data ?? []) as Array<{ margen_porcentaje: number | string | null }>).map((m) => Number(m.margen_porcentaje ?? 0)).filter((n) => Number.isFinite(n));
    if (margenes.length === 0) throw new Error("no hay medios de pago activos");
    const margenDeContado = Math.min(Math.max(Math.min(...margenes), 0), 500);
    const { base, sinComision } = baseDelCreador(calculado.paraElCreador, {
      ...reglas,
      porcentaje,
      margenDeContado,
      redondeo: calculado.redondeo,
      subtotal: calculado.subtotal,
      descuento: calculado.descuento,
    });
    return { creador_base: base, creador_sin_comision: sinComision };
  } catch (e: unknown) {
    console.error("[checkout] No se pudo calcular sobre cuánto suma el creador:", e instanceof Error ? e.message : e);
    return { creador_base: null, creador_sin_comision: null };
  }
}

/** Al editar un pedido cambia lo que lleva: si tiene creador, se vuelve a calcular sobre cuánto suma. Nunca tira. */
async function recalcularElMontoDelCreador(supabase: ReturnType<typeof getSupabaseAdmin>, orderId: number, calculado: PedidoCalculado): Promise<void> {
  try {
    const { data, error } = await supabase.from("orders").select("creador_id, creador_porcentaje").eq("id", orderId).maybeSingle();
    if (error) throw new Error(error.message);
    const fila = data as { creador_id?: string | null; creador_porcentaje?: number | string | null } | null;
    if (!fila?.creador_id) return;
    const { data: configuracion } = await supabase.from("tienda_configuracion").select("valor").eq("clave", "programa_de_creadores").maybeSingle();
    // El porcentaje es el que el pedido guardó al crearse, no el que el creador tenga hoy.
    const monto = await montoParaElCreador(supabase, calculado, Number(fila.creador_porcentaje ?? 0) || 0, reglasDeCreadores((configuracion as { valor?: unknown } | null)?.valor));
    const { error: errorAlGuardar } = await supabase.from("orders").update(monto).eq("id", orderId);
    if (errorAlGuardar) throw new Error(errorAlGuardar.message);
  } catch (e: unknown) {
    console.error(`[checkout] No se pudo recalcular el monto del creador del pedido ${orderId}:`, e instanceof Error ? e.message : e);
    // Mejor sin monto guardado que con el de antes de editar: la cuenta del creador usa entonces lo pagado en productos.
    try {
      await supabase.from("orders").update({ creador_base: null, creador_sin_comision: null }).eq("id", orderId);
    } catch {
      // Ya quedó anotado arriba; la base además nunca cuenta más que lo pagado en productos.
    }
  }
}

/** Los errores que se le muestran tal cual a quien compra; el resto sale como un error genérico. */
export const esUnErrorDelComprador = (mensaje: string): boolean => /stock|carrito|cupón|cupon|envío|envio|precio|preventa|creador/i.test(mensaje);
const nombreDe = (p: ProductoParaVender): string => p.name_custom?.trim() || p.name_original?.trim() || p.name;

/** API_ALLOWED_ORIGIN admite varios orígenes separados por coma (el dominio propio y el de vercel.app). */
function origenPermitido(req: VercelRequest, res: VercelResponse): boolean {
  const permitidos = (process.env.API_ALLOWED_ORIGIN ?? "")
    .split(",")
    .map((o) => o.trim().replace(/\/$/, ""))
    .filter(Boolean);
  const origen = req.headers.origin;
  if (permitidos.length > 0 && origen && !permitidos.includes(origen)) return false;
  if (origen) {
    res.setHeader("Access-Control-Allow-Origin", origen);
    res.setHeader("Vary", "Origin");
  }
  return true;
}

function direccionDelPedido(envio: PedidoDeLaTienda["envio"], forma: FormaDeEntrega): Omit<PedidoDeLaTienda["envio"], "precio_visto"> {
  // Con retiro en el local no se guarda ninguna dirección de quien compra: solo la forma.
  if (forma === ID_DE_RETIRO) return { opcion: ID_DE_RETIRO };
  const { precio_visto: _visto, ...direccion } = envio;
  return { ...direccion, opcion: forma };
}

export default async function handler(req: VercelRequest, res: VercelResponse) {
  if (req.method === "OPTIONS") {
    origenPermitido(req, res);
    res.setHeader("Access-Control-Allow-Methods", "POST, OPTIONS");
    res.setHeader("Access-Control-Allow-Headers", "Content-Type, Authorization");
    return res.status(204).end();
  }
  if (req.method !== "POST") return methodNotAllowed(res, ["POST"]);
  if (!origenPermitido(req, res)) return fail(res, "Origen no permitido", 403);

  const parseado = pedidoDeLaTiendaSchema.safeParse(req.body ?? {});
  if (!parseado.success) {
    const primero = parseado.error.issues[0];
    return fail(res, primero ? `Revisá ${primero.path.join(".") || "los datos"}: ${primero.message}` : "Datos incompletos", 400);
  }
  const pedido = parseado.data;

  const ip = String(req.headers["x-forwarded-for"] ?? req.socket?.remoteAddress ?? "").split(",")[0].trim();
  // También por conexión: cada compra manda mails al email que se escribe, y cambiarlo no tiene que dar más intentos.
  if (excedeLaTasa(`${ip}|${pedido.comprador.email.toLowerCase()}`) || (ip !== "" && excedeLaTasa(ip))) {
    return fail(res, "Demasiados intentos seguidos. Esperá un minuto y volvé a probar.", 429);
  }

  try {
    const { resultado, aviso } = await crearPedido(pedido, await usuarioDeLaSesion(req));
    // El mail de "compra recibida" sale después de responder: el comprador no espera al servidor de correo.
    waitUntil(aviso);
    return ok(res, resultado, 201);
  } catch (e: unknown) {
    if (e instanceof PreventaSinAceptar) return fail(res, e.message, 409, { preventa_fecha: e.fecha });
    const mensaje = e instanceof Error ? e.message : "No se pudo crear el pedido.";
    const esDelCliente = esUnErrorDelComprador(mensaje);
    console.error("[checkout]", mensaje);
    return fail(res, esDelCliente ? mensaje : "No se pudo crear el pedido. Probá de nuevo en un momento.", esDelCliente ? 409 : 500);
  }
}

/**
 * Lo que cambia cuando un administrador carga el pedido desde el panel (Ventas › Pagos › Cargar un pedido), para un
 * comprador que arregló la compra por otro lado (WhatsApp, teléfono) y no tiene cuenta:
 * - puede llevar productos que todavía no están publicados (siguen haciendo falta activos, con precio y con stock);
 * - el envío puede ir con un precio a mano (por ejemplo, 0 o lo que se acordó) en lugar de la cotización;
 * - puede llevar un descuento en pesos (sin cupón);
 * - el mail de "compra recibida" sale solo si el administrador lo pide.
 * Los precios se calculan igual que en el checkout, con el margen del medio de pago.
 */
export interface OpcionesDelPanel {
  envioAMano: number | null;
  /** Al editar: el envío que ya tenía el pedido, sin volver a cotizar. */
  envioPrevio?: OpcionDeEnvio;
  descuento: number;
  avisarAlComprador: boolean;
}

/** Un producto de un pedido del panel que no tiene stock suficiente en lo que informa el mayorista. */
export interface Faltante {
  nombre: string;
  cantidad: number;
  disponible: number;
}

interface PedidoCalculado {
  faltantes: Faltante[];
  items: Array<Record<string, unknown>>;
  lineasDelEmail: Array<{ nombre: string; cantidad: number; precioFinal: number }>;
  subtotal: number;
  envio: OpcionDeEnvio;
  forma: FormaDeEntrega;
  sucursal: { id: number; nombre: string; direccion: string } | undefined;
  costoEnvio: number;
  descuento: number;
  cuponId: string | null;
  total: number;
  /** Desde qué fecha se despacha si lleva productos en preventa (la más lejana de sus líneas), o null. */
  preventaFecha: string | null;
  /** Las líneas de producto, para saber sobre cuánto suma un creador (baseDelCreador). */
  paraElCreador: LineaParaElCreador[];
  /** A cuántos pesos redondea la tienda sus precios. */
  redondeo: number;
}

/**
 * Precios, servicios, envío, cupón y total de un pedido, con lo que dice la base y nunca con lo que manda el navegador.
 * Lo usan el checkout, la carga desde el panel y la edición de un pedido pendiente (que pasa lo que ya reserva).
 */
async function calcularPedido(
  supabase: ReturnType<typeof getSupabaseAdmin>,
  pedido: PedidoDeLaTienda,
  usuario: UsuarioDeLaSesion | null,
  panel: OpcionesDelPanel | null,
  reservadoPorElPedido: Map<number, number> = new Map(),
): Promise<PedidoCalculado> {

  // Un producto por línea, sumando cantidades repetidas.
  const cantidades = new Map<number, number>();
  for (const item of pedido.items) cantidades.set(item.product_id, (cantidades.get(item.product_id) ?? 0) + item.quantity);
  const ids = [...cantidades.keys()];

  // Todo lo que hace falta leer para armar el pedido, en una sola ida a la base.
  const [{ data: medio }, { data: productosCrudos, error: errorProductos }, { data: dolarCrudo }, { data: configuracion }, { data: proveedoresCrudos }, { data: preventasCrudas, error: errorPreventas }] = await Promise.all([
    supabase.from("medios_de_pago").select("id, activo, margen_porcentaje").eq("id", pedido.medio_pago).maybeSingle(),
    supabase.from("products").select("id, name, name_custom, name_original, sku, active, publicado, stock, stock_reserved, precio_final_ars, precio_lista_ars, iva_rate, weight_kg, cost_price, supplier_multiplier, category_id").in("id", ids),
    supabase.rpc("dolar_vigente"),
    supabase.from("tienda_configuracion").select("clave, valor").in("clave", ["peso_por_defecto_kg", "redondeo_pesos"]),
    // El proveedor de cada producto (el preferido) queda en la línea del pedido: el panel muestra a quién comprarle.
    supabase.from("product_suppliers").select("product_id, supplier_id, is_preferred, active, cost_price, suppliers(name)").in("product_id", ids),
    // Los que hoy se venden en preventa: cuántas unidades quedan y desde cuándo se despachan.
    supabase.rpc("tienda_preventa_de", { p_ids: ids }),
  ]);
  const medioLeido = medio as { activo?: boolean; margen_porcentaje?: number | string | null } | null;
  // Un medio activo cobra solo si tiene sus credenciales cargadas (Mercado Pago, Mobbex u Openpay).
  const medioActivo = Boolean(medioLeido?.activo) && medioConfigurado(pedido.medio_pago);
  if (!medioActivo) throw new Error("Ese medio de pago no está disponible. Elegí otro.");
  // El margen sobre el costo lo pone el medio (Configuración › Transferencia y medios). precio_final_ars ya es
  // costo con IVA (más una regla de precios u oferta, si hay), así que el margen del medio se aplica encima.
  const margenDelMedio = Math.min(Math.max(Number(medioLeido?.margen_porcentaje ?? 0) || 0, 0), 500);

  if (errorProductos) throw new Error(`No se pudieron leer los productos: ${errorProductos.message}`);
  const productos = new Map<number, ProductoParaVender>();
  for (const p of (productosCrudos ?? []) as ProductoParaVender[]) productos.set(p.id, p);
  if (errorPreventas) throw new Error(`No se pudo leer la preventa de los productos: ${errorPreventas.message}`);
  const preventaDe = new Map<number, PreventaDisponible>();
  for (const fila of (Array.isArray(preventasCrudas) ? preventasCrudas : []) as Array<{ id: number; disponible: number; fecha: string }>) {
    if (esFecha(fila.fecha) && Number(fila.disponible) > 0) preventaDe.set(Number(fila.id), { disponible: Number(fila.disponible), fecha: fila.fecha });
  }

  const proveedorDe = elegirProveedores(
    (proveedoresCrudos ?? []) as Array<FilaDeProveedor>,
  );
  const dolar = typeof dolarCrudo === "number" ? dolarCrudo : Number(dolarCrudo ?? 0) || null;
  // Mismo redondeo que tienda_redondear en la base, para que el precio cobrado sea el que se mostró.
  const redondeo = Math.max(Number((configuracion ?? []).find((c: { clave: string; valor: unknown }) => c.clave === "redondeo_pesos")?.valor ?? 10) || 10, 1);
  const conMargenDelMedio = (precio: number) => Math.round((precio * (1 + margenDelMedio / 100)) / redondeo) * redondeo;
  // El costo (cost_price) siempre está en dólares: la sincronización con los mayoristas lo
  // normaliza. Se pasa a pesos con el dólar vigente.

  const items: Array<Record<string, unknown>> = [];
  const faltantes: Faltante[] = [];
  const lineasDelEmail: Array<{ nombre: string; cantidad: number; precioFinal: number }> = [];
  const paraElCreador: LineaParaElCreador[] = [];
  let subtotal = 0;
  // Lo que suma cada categoría: un cupón puede valer solo para algunas.
  const subtotalPorCategoria = new Map<number, number>();
  const fechasDePreventa: string[] = [];

  for (const [productoId, cantidad] of cantidades) {
    const p = productos.get(productoId);
    // Desde el panel se puede vender lo que todavía no se publicó (por ejemplo, sin foto); nunca lo inactivo.
    if (!p || !p.active || (!p.publicado && !panel)) throw new Error("Un producto del carrito ya no está en la tienda.");
    if (p.precio_final_ars === null) throw new Error(`"${nombreDe(p)}" no tiene precio todavía. Sacalo del carrito para seguir.`);
    // Al editar un pedido, lo que ya reserva ese mismo pedido cuenta como disponible: del stock y, si lo tenía vendido
    // por encima del stock, también de la preventa.
    const propio = reservadoPorElPedido.get(p.id) ?? 0;
    const reservado = p.stock_reserved ?? 0;
    const leida = preventaDe.get(p.id);
    const preventa = leida ? { ...leida, disponible: leida.disponible + Math.min(propio, Math.max(reservado - p.stock, 0)) } : null;
    const linea = evaluarLinea(cantidad, p.stock, reservado - propio, preventa);
    // ("quedan" in linea, y no linea.ok: la app se compila sin el modo estricto y ahí no distingue por un booleano.)
    if (!("quedan" in linea)) {
      if (linea.preventa) fechasDePreventa.push(linea.preventa);
    } else {
      // Desde el panel se vende igual (Nico le compra al mayorista al entrar el pedido): queda anotado para avisarle.
      if (!panel) {
        throw new Error(
          linea.enPreventa
            ? `No quedan tantas unidades en preventa de "${nombreDe(p)}": quedan ${linea.quedan}.`
            : `No queda stock suficiente de "${nombreDe(p)}": quedan ${linea.quedan} unidades.`,
        );
      }
      faltantes.push({ nombre: nombreDe(p), cantidad, disponible: linea.quedan });
    }

    const precioFinal = conMargenDelMedio(Number(p.precio_final_ars));
    const iva = p.iva_rate ?? 21;
    const neto = aDosDecimales(precioFinal / (1 + iva / 100));
    const costoPesos = aDosDecimales((p.cost_price ?? 0) * (p.supplier_multiplier ?? 1) * (dolar ?? 0));

    subtotal += precioFinal * cantidad;
    if (p.category_id !== null) subtotalPorCategoria.set(Number(p.category_id), (subtotalPorCategoria.get(Number(p.category_id)) ?? 0) + precioFinal * cantidad);
    items.push({
      product_id: p.id,
      name: nombreDe(p),
      sku: p.sku ?? "",
      quantity: cantidad,
      cost_price: costoPesos,
      unit_price: neto,
      total_price: aDosDecimales(neto * cantidad),
      margin: costoPesos > 0 ? aDosDecimales((neto / costoPesos - 1) * 100) : null,
      iva_rate: iva,
      precio_final: precioFinal,
      costo_pesos: costoPesos,
      dolar,
      costo_moneda: "USD",
      proveedor_id: proveedorDe.get(p.id)?.id ?? null,
      proveedor: proveedorDe.get(p.id)?.nombre ?? null,
    });
    lineasDelEmail.push({ nombre: nombreDe(p), cantidad, precioFinal });
    paraElCreador.push({
      precioBase: Number(p.precio_final_ars),
      precioDeLista: p.precio_lista_ars === null || p.precio_lista_ars === undefined ? null : Number(p.precio_lista_ars),
      cantidad,
      cobrado: precioFinal,
      costoConIva: costoPesos > 0 ? aDosDecimales(costoPesos * (1 + iva / 100)) : null,
    });
  }

  // En la tienda, una preventa se confirma solo con la fecha de despacho a la vista: se mira acá, antes de cotizar
  // el envío. Quien carga el pedido desde el panel ve la fecha en el resultado.
  const preventaFecha = fechaDelPedido(fechasDePreventa);
  if (!panel && preventaFecha && !aceptaLaFecha(pedido.preventa_aceptada, preventaFecha)) throw new PreventaSinAceptar(preventaFecha, pedido.envio.opcion === ID_DE_RETIRO);

  // Servicios (armado, sistema y drivers...): precio final con IVA por medio de pago, cargado en el panel.
  // No reservan stock ni suman peso; en la tienda, los "solo con PC" piden una PC completa en el mismo pedido. Desde el
  // panel se cargan igual (por ejemplo, una PC con piezas que trae el cliente): lo decide el administrador.
  const serviciosPedidos = [...new Set(pedido.servicios ?? [])];
  if (serviciosPedidos.length > 0) {
    const { data: serviciosCrudos, error: errorServicios } = await supabase
      .from("servicios_tienda")
      .select("id, nombre, precios, solo_con_pc, activo, iva_rate")
      .in("id", serviciosPedidos);
    if (errorServicios) throw new Error(`No se pudieron leer los servicios: ${errorServicios.message}`);
    const servicios = (serviciosCrudos ?? []) as ServicioParaVender[];
    if (servicios.length !== serviciosPedidos.length || servicios.some((s) => !s.activo)) {
      throw new Error("Un servicio del carrito ya no está disponible. Sacalo para seguir.");
    }
    const pcCompleta = panel || !servicios.some((s) => s.solo_con_pc) ? true : await carritoConPcCompleta(supabase, ids);
    for (const s of servicios) {
      if (s.solo_con_pc && !pcCompleta) throw new Error(`"${s.nombre}" se ofrece solo con una PC completa en el carrito.`);
      // Sin precio propio en cuotas, Mobbex u Openpay, el servicio vale lo mismo que con Mercado Pago en 1 pago (como en
      // la vista pública, servicio_precio_con_medio).
      const precios = s.precios ?? {};
      const conTarjeta = pedido.medio_pago === "mercadopago_cuotas" || pedido.medio_pago === "mobbex" || pedido.medio_pago === "openpay";
      const precio = Number(precios[pedido.medio_pago] ?? (conTarjeta ? precios.mercadopago : undefined));
      if (!Number.isFinite(precio) || precio <= 0) throw new Error(`"${s.nombre}" no tiene precio con ese medio de pago.`);
      const precioFinal = aDosDecimales(precio);
      const iva = Number(s.iva_rate ?? 21);
      const neto = aDosDecimales(precioFinal / (1 + iva / 100));
      subtotal += precioFinal;
      items.push({
        servicio_id: s.id,
        name: s.nombre,
        sku: "",
        quantity: 1,
        cost_price: null,
        unit_price: neto,
        total_price: neto,
        margin: null,
        iva_rate: iva,
        precio_final: precioFinal,
        costo_pesos: null,
        dolar,
        costo_moneda: null,
      });
      lineasDelEmail.push({ nombre: s.nombre, cantidad: 1, precioFinal });
    }
  }
  subtotal = aDosDecimales(subtotal);

  // El precio del envío nunca sale del navegador: lo cotiza el servidor (envioCotizado) o lo pone un administrador
  // desde el panel (envioAMano).
  const itemsDeEnvio = [...cantidades].map(([productoId, cantidad]) => ({ product_id: productoId, cantidad }));
  // Con retiro en el local no hay destino ni cotización: el servidor vuelve a mirar que el retiro siga encendido y
  // que ese carrito se pueda retirar. Al editar manteniendo el envío vale el retiro que ya tenía el pedido.
  const retira = panel?.envioPrevio ? formaDe(panel.envioPrevio) === ID_DE_RETIRO : pedido.envio.opcion === ID_DE_RETIRO;
  let envio: OpcionDeEnvio;
  if (retira) {
    envio = panel?.envioPrevio ?? (await envioConRetiro(supabase, pedido, itemsDeEnvio));
  } else {
    const destinoDelEnvio = destinoDe(pedido.envio);
    // Se mira antes de usar una cotización guardada: una de antes de cerrar ese destino no habilita la compra.
    const sinCobertura = provinciaSinCobertura(await destinosSinCobertura(supabase), destinoDelEnvio);
    if (sinCobertura) throw new Error(mensajeSinCobertura(sinCobertura));
    envio =
      panel?.envioPrevio ??
      (panel?.envioAMano != null ? envioAMano(panel.envioAMano) : await envioCotizado(supabase, pedido, itemsDeEnvio, subtotal, destinoDelEnvio));
  }
  const forma = formaDe(envio);
  const sucursal = forma === "sucursal" ? envio.sucursales?.find((s) => s.id === pedido.envio.sucursal_id) : undefined;
  if (forma === "sucursal" && !sucursal) throw new Error("Elegí la sucursal del envío donde vas a retirar.");
  const costoEnvio = Number(envio.precio);

  let cuponId: string | null = null;
  let descuento = 0;
  if (pedido.cupon) {
    const { data: cupon } = await supabase.from("coupons").select("*").eq("code", pedido.cupon.trim().toUpperCase()).maybeSingle();
    const c = cupon as Cupon | null;
    const vigente = c && c.is_active !== false && (!c.expires_at || new Date(c.expires_at) > new Date());
    const conUsos = c && (!c.max_uses || (c.used_count ?? 0) < c.max_uses);
    const alcanza = c && subtotal >= (c.min_purchase ?? 0);
    if (!c) {
      // Un código de creador cargado como cupón: que lo pase al campo que corresponde.
      const { data: deCreador } = await supabase.from("creadores").select("id").eq("codigo", pedido.cupon.trim().toUpperCase()).eq("activo", true).maybeSingle();
      if (deCreador) throw new Error("Ese es un código de creador, no un cupón: cargalo en Código de creador.");
    }
    if (!c || !vigente || !conUsos) throw new Error("El cupón no es válido o ya venció.");
    if (c.email_destino) {
      // Cupón personal: lo usa solo la cuenta que lo activó, con la sesión abierta.
      if (!c.client_id) throw new Error("Ese cupón todavía no está activado: entrá a Mi cuenta con el email de la compra y activalo.");
      if (!usuario || usuario.id !== c.client_id) throw new Error("Ese cupón es personal: entrá a tu cuenta para usarlo.");
    } else if (c.client_id) {
      // Los cupones con cliente del portal mayorista no valen en la tienda.
      throw new Error("El cupón no es válido o ya venció.");
    }
    if (!alcanza) throw new Error(`El cupón vale para compras desde ${new Intl.NumberFormat("es-AR", { style: "currency", currency: "ARS", maximumFractionDigits: 0 }).format(c.min_purchase ?? 0)}.`);
    // La base del descuento: todo el subtotal, o solo lo de las categorías del cupón.
    let base = subtotal;
    if (c.categorias && c.categorias.length > 0) {
      const validas = await categoriasConHijas(supabase, c.categorias);
      base = aDosDecimales([...subtotalPorCategoria].reduce((suma, [categoria, monto]) => (validas.has(categoria) ? suma + monto : suma), 0));
      if (base <= 0) throw new Error("El cupón vale solo para productos de otras categorías.");
    }
    descuento = c.discount_type === "fixed" ? Number(c.discount_value) : (base * Number(c.discount_value)) / 100;
    if (c.max_discount && descuento > Number(c.max_discount)) descuento = Number(c.max_discount);
    descuento = aDosDecimales(Math.min(descuento, base));
    cuponId = c.id;
  }

  // El descuento del panel (en pesos, sin cupón): nunca más que los productos y servicios.
  if (panel && panel.descuento > 0) descuento = aDosDecimales(Math.min(descuento + panel.descuento, subtotal));

  const total = aDosDecimales(subtotal + costoEnvio - descuento);
  return { items, lineasDelEmail, subtotal, envio, forma, sucursal, costoEnvio, descuento, cuponId, total, faltantes, preventaFecha, paraElCreador, redondeo };
}

/** Lo que se eligió y lo que hace falta para crear el envío en Zipnova desde el panel. */
function detalleDelEnvio(calculado: PedidoCalculado): Record<string, unknown> {
  const { envio, forma, sucursal } = calculado;
  const retiro: DatosDelRetiro | null = forma === ID_DE_RETIRO ? (envio.retiro ?? null) : null;
  return {
    envio_detalle: {
      // "domicilio", "sucursal" o "local": lo leen el panel, los mails y la creación del envío en Zipnova.
      opcion: forma,
      sucursal_id: sucursal?.id ?? null,
      // Con retiro en el local, dónde y cuándo se retira: es lo que muestra la página de la compra.
      sucursal: sucursal ? `${sucursal.nombre} · ${sucursal.direccion}` : retiro ? textoDelRetiro(retiro) : null,
      ...(retiro ? { retiro } : {}),
      transporte: envio.transporte,
      entrega_estimada: envio.entrega_estimada,
      zipnova: envio.zipnova,
      // Lo que le cuesta el envío a Teqo, para la ganancia del pedido en el panel (nunca sale al comprador).
      costo: envio.costo,
      // Con qué transporte y a cuánto cotizó New Bytes lo suyo: es el que se elige al pedirle la compra.
      ...(envio.new_bytes ? { new_bytes: envio.new_bytes } : {}),
      cotizado_en: new Date().toISOString(),
    },
    shipping_transport: envio.transporte,
    // La base arma este texto con la dirección de quien compra: con retiro no hay, y va dónde se retira.
    ...(retiro ? { shipping_address: textoDeDondeSeRetira(retiro) } : {}),
  };
}

export async function crearPedido(
  pedido: PedidoDeLaTienda,
  usuario: UsuarioDeLaSesion | null,
  panel: OpcionesDelPanel | null = null,
): Promise<{ resultado: { id: number; numero: string; token: string; preventa_fecha: string | null }; aviso: Promise<void>; faltantes: Faltante[] }> {
  const supabase = getSupabaseAdmin();
  const calculado = await calcularPedido(supabase, pedido, usuario, panel);
  const { items, lineasDelEmail, subtotal, envio, forma, costoEnvio, descuento, cuponId, total } = calculado;
  // El código de creador se mira antes de crear nada. Uno que no existe o ya no está activo no frena la compra (queda
  // sin creador); el propio sí, con un aviso.
  const delCreador = await resolverCreador(supabase, pedido.codigo_creador, [pedido.comprador.email, usuario?.email]);
  // Sobre cuánto suma también se calcula antes: con el pedido ya creado solo queda guardarlo.
  const montoDelCreador = delCreador ? await montoParaElCreador(supabase, calculado, delCreador.creador.creador_porcentaje, delCreador.reglas) : null;

  // El panel usa su propia función: la misma, sin el freno de stock (migración 166). La tienda entra por la que
  // vuelve a mirar la fecha aceptada con la reserva ya hecha: si otro compró la última unidad en el medio y este
  // pedido pasó a preventa, falla y no queda nada creado (migración 170).
  const { data: creado, error: errorCreacion } = await supabase.rpc(panel ? "tienda_crear_pedido_panel" : "tienda_crear_pedido_aceptando", {
    ...(panel ? {} : { p_preventa_aceptada: pedido.preventa_aceptada ?? null }),
    p_items: items,
    p_comprador: pedido.comprador,
    // La dirección guarda la forma ("domicilio", "sucursal" o "local"), como envio_detalle; el precio visto no se guarda.
    p_direccion: direccionDelPedido(pedido.envio, forma),
    p_medio_pago: pedido.medio_pago,
    p_subtotal: subtotal,
    p_envio_costo: costoEnvio,
    p_envio_demora_min: envio.demora_dias_min,
    p_envio_demora_max: envio.demora_dias_max,
    p_descuento: descuento,
    p_cupon_id: cuponId,
    p_total: total,
    p_notas: pedido.notas ?? null,
  });
  if (errorCreacion) {
    const sinAceptar = /PREVENTA_SIN_ACEPTAR:(\d{4}-\d{2}-\d{2})/.exec(errorCreacion.message);
    if (sinAceptar) throw new PreventaSinAceptar(sinAceptar[1]);
    throw new Error(errorCreacion.message);
  }
  const leido = creado as { id: number; numero: string; token: string; preventa_fecha?: unknown };
  let preventaFecha = esFecha(leido.preventa_fecha) ? leido.preventa_fecha : null;
  if (panel) {
    // La función del panel no marca la preventa: se marca acá, con la reserva ya anotada.
    const { data: marcada, error: errorDeMarca } = await supabase.rpc("tienda_marcar_preventa", { p_order_id: leido.id });
    if (errorDeMarca) console.error("[checkout] No se pudo marcar la preventa del pedido:", errorDeMarca.message);
    else preventaFecha = esFecha(marcada) ? marcada : null;
  }
  const resultado = { id: leido.id, numero: leido.numero, token: leido.token, preventa_fecha: preventaFecha };

  const { error: errorDetalle } = await supabase.from("orders").update(detalleDelEnvio(calculado)).eq("id", resultado.id);
  if (errorDetalle) console.error("[checkout] No se pudo guardar el detalle del envío:", errorDetalle.message);
  if (delCreador) {
    // El pedido ya está creado: pase lo que pase acá, la compra sigue. Si no se puede guardar con el monto, se guarda
    // al menos de quién es la venta: la cuenta del creador usa entonces lo pagado en productos.
    try {
      const { error: errorCreador } = await supabase.from("orders").update({ ...delCreador.creador, ...montoDelCreador }).eq("id", resultado.id);
      if (errorCreador) {
        console.error(`[checkout] No se pudo guardar el monto del creador del pedido ${resultado.numero}:`, errorCreador.message);
        const { error: errorSinMonto } = await supabase.from("orders").update(delCreador.creador).eq("id", resultado.id);
        if (errorSinMonto) throw new Error(errorSinMonto.message);
      }
    } catch (e: unknown) {
      console.error(`[checkout] No se pudo guardar el creador del pedido ${resultado.numero}:`, e instanceof Error ? e.message : e);
    }
  }

  // El mail no se espera acá: quien llama lo deja corriendo después de responder. avisarAlComprador nunca tira.
  const aviso = Promise.all([
    panel && !panel.avisarAlComprador
      ? Promise.resolve()
      : avisarAlComprador(pedido, resultado, { lineasDelEmail, subtotal, envio: costoEnvio, descuento, total, retiro: forma === ID_DE_RETIRO ? (envio.retiro ?? null) : null }),
    olvidarCarritoDe(supabase, pedido.comprador.email),
  ]).then(() => undefined);
  return { resultado, aviso, faltantes: calculado.faltantes };
}

/**
 * Edita un pedido de la tienda pendiente de pago (solo desde el panel): recalcula todo como el checkout, libera lo que
 * reservaba y reserva lo nuevo, reemplaza las líneas y cancela los enlaces de pago con el monto anterior. No manda mails.
 */
export async function editarPedido(
  orderId: number,
  pedido: PedidoDeLaTienda,
  panel: OpcionesDelPanel,
  mantenerEnvio = false,
): Promise<{ id: number; numero: string; total: number; pagos_cancelados: number; faltantes: Faltante[]; preventa_fecha: string | null }> {
  const supabase = getSupabaseAdmin();
  const { data: actual, error: errorActual } = await supabase
    .from("orders")
    .select("id, status, origen, shipping_cost, envio_demora_dias_min, envio_demora_dias_max, envio_detalle")
    .eq("id", orderId)
    .maybeSingle();
  if (errorActual) throw new Error(errorActual.message);
  const fila = actual as {
    id: number;
    status: string;
    origen: string | null;
    shipping_cost: number | null;
    envio_demora_dias_min: number | null;
    envio_demora_dias_max: number | null;
    envio_detalle: Record<string, unknown> | null;
  } | null;
  if (!fila || fila.origen !== "tienda") throw new Error("No existe esa compra de la tienda.");
  if (fila.status !== "pendiente_pago") throw new Error(`Solo se edita un pedido pendiente de pago: este está "${fila.status}".`);

  const { data: lineas, error: errorLineas } = await supabase.from("order_items").select("product_id, quantity, preventa_fecha").eq("order_id", orderId);
  if (errorLineas) throw new Error(errorLineas.message);
  const reservado = new Map<number, number>();
  // Cómo estaba cada producto antes de editar: en preventa con su fecha, o normal (null).
  const marcaAnterior = new Map<number, string | null>();
  for (const l of (lineas ?? []) as Array<{ product_id: number | null; quantity: number; preventa_fecha?: string | null }>) {
    if (l.product_id === null) continue;
    reservado.set(l.product_id, (reservado.get(l.product_id) ?? 0) + Number(l.quantity));
    marcaAnterior.set(l.product_id, esFecha(l.preventa_fecha) ? l.preventa_fecha : (marcaAnterior.get(l.product_id) ?? null));
  }

  // Mantener el envío: el mismo precio, transporte, plazo y datos para Zipnova (y la sucursal, si era retiro).
  let opciones = panel;
  let pedidoFinal = pedido;
  if (mantenerEnvio) {
    const detalle = fila.envio_detalle ?? {};
    const retiroPrevio = retiroDelPedido(detalle);
    const forma: FormaDeEntrega = retiroPrevio ? ID_DE_RETIRO : detalle.opcion === "sucursal" ? "sucursal" : "domicilio";
    const sucursalId = Number(detalle.sucursal_id) || undefined;
    const precio = Number(fila.shipping_cost ?? 0);
    const previo: OpcionDeEnvio = {
      id: forma,
      forma,
      precio,
      gratis: precio <= 0,
      demora_dias_min: fila.envio_demora_dias_min,
      demora_dias_max: fila.envio_demora_dias_max,
      entrega_estimada: (detalle.entrega_estimada as string | null | undefined) ?? null,
      transporte: (detalle.transporte as string | null | undefined) ?? null,
      sucursales: sucursalId ? [{ id: sucursalId, nombre: String(detalle.sucursal ?? ""), direccion: "", horario: null }] : undefined,
      ...(retiroPrevio ? { retiro: retiroPrevio } : {}),
      zipnova: (detalle.zipnova as OpcionDeEnvio["zipnova"] | undefined) ?? null,
      costo: detalle.costo === null || detalle.costo === undefined ? null : Number(detalle.costo),
      ...(detalle.new_bytes ? { new_bytes: detalle.new_bytes as OpcionDeEnvio["new_bytes"] } : {}),
    };
    opciones = { ...panel, envioAMano: null, envioPrevio: previo };
    pedidoFinal = { ...pedido, envio: { ...pedido.envio, opcion: forma, sucursal_id: sucursalId } };
  }

  const calculado = await calcularPedido(supabase, pedidoFinal, null, opciones, reservado);
  const { data, error } = await supabase.rpc("tienda_editar_pedido", {
    p_order_id: orderId,
    p_items: calculado.items,
    p_comprador: pedidoFinal.comprador,
    p_direccion: direccionDelPedido(pedidoFinal.envio, calculado.forma),
    p_medio_pago: pedidoFinal.medio_pago,
    p_subtotal: calculado.subtotal,
    p_envio_costo: calculado.costoEnvio,
    p_envio_demora_min: calculado.envio.demora_dias_min,
    p_envio_demora_max: calculado.envio.demora_dias_max,
    p_descuento: calculado.descuento,
    p_total: calculado.total,
    p_notas: pedidoFinal.notas ?? null,
  });
  if (error) throw new Error(error.message);
  const resultado = data as { id: number; numero: string; pagos_cancelados: number };
  // La edición borra y vuelve a escribir las líneas: lo que ya estaba prometido en preventa conserva su fecha, y lo
  // que era una compra normal sigue normal salvo que ahora lleve más unidades (eso se evalúa de nuevo, como lo nuevo).
  const cantidadNueva = new Map<number, number>();
  for (const item of pedidoFinal.items) cantidadNueva.set(item.product_id, (cantidadNueva.get(item.product_id) ?? 0) + item.quantity);
  const conservar: Record<string, string | null> = {};
  for (const [productoId, marca] of marcaAnterior) {
    if (marca !== null || (cantidadNueva.get(productoId) ?? 0) <= (reservado.get(productoId) ?? 0)) conservar[String(productoId)] = marca;
  }
  const { data: marcada, error: errorDeMarca } = await supabase.rpc("tienda_marcar_preventa", { p_order_id: orderId, p_conservar: conservar });
  if (errorDeMarca) console.error("[checkout] No se pudo marcar la preventa del pedido editado:", errorDeMarca.message);
  const preventaFecha = !errorDeMarca && esFecha(marcada) ? marcada : null;
  // Con el envío de antes, el detalle (transporte, sucursal, Zipnova) queda como estaba.
  if (!mantenerEnvio) {
    const { error: errorDetalle } = await supabase.from("orders").update(detalleDelEnvio(calculado)).eq("id", orderId);
    if (errorDetalle) console.error("[checkout] No se pudo guardar el detalle del envío del pedido editado:", errorDetalle.message);
  } else if (calculado.forma === ID_DE_RETIRO && calculado.envio.retiro) {
    // La edición vuelve a armar el texto de la entrega con la dirección de quien compra: con retiro va dónde se retira.
    const { error: errorTexto } = await supabase.from("orders").update({ shipping_address: textoDeDondeSeRetira(calculado.envio.retiro) }).eq("id", orderId);
    if (errorTexto) console.error("[checkout] No se pudo guardar dónde se retira el pedido editado:", errorTexto.message);
  }
  await recalcularElMontoDelCreador(supabase, orderId, calculado);
  return { ...resultado, total: calculado.total, faltantes: calculado.faltantes, preventa_fecha: preventaFecha };
}

/** El destino de un envío. El esquema del pedido ya pidió los tres datos para todo lo que no es retiro en el local. */
function destinoDe(envio: PedidoDeLaTienda["envio"]): { codigo_postal: string; localidad: string; provincia: string } {
  const { codigo_postal, localidad, provincia } = envio;
  if (!codigo_postal || !localidad || !provincia) throw new Error("Falta el destino del envío: revisá el código postal, la localidad y la provincia.");
  return { codigo_postal, localidad, provincia };
}

/** El retiro en el local, si sigue encendido en el panel y ese carrito se puede retirar. No tiene costo ni se cotiza. */
async function envioConRetiro(
  supabase: ReturnType<typeof getSupabaseAdmin>,
  pedido: PedidoDeLaTienda,
  itemsDeEnvio: Array<{ product_id: number; cantidad: number }>,
): Promise<OpcionDeEnvio> {
  const retiro = await retiroEnElLocal(supabase, itemsDeEnvio);
  if (!retiro) throw new Error(MENSAJE_SIN_RETIRO);
  // Nunca se cobra distinto de lo que vio el comprador: el retiro no tiene costo.
  if (pedido.envio.precio_visto !== undefined && pedido.envio.precio_visto > 0.5) throw new Error(MENSAJE_ENVIO_CAMBIO);
  return retiro;
}

/** El envío que eligió el comprador entre los que cotiza el servidor (nunca el precio que manda el navegador). */
async function envioCotizado(
  supabase: ReturnType<typeof getSupabaseAdmin>,
  pedido: PedidoDeLaTienda,
  itemsDeEnvio: Array<{ product_id: number; cantidad: number }>,
  subtotal: number,
  destinoDelEnvio: { codigo_postal: string; localidad: string; provincia: string },
): Promise<OpcionDeEnvio> {
  // Lo que despacha Teqo se cotiza con Zipnova (o por peso, si Zipnova no está activo), lo que despacha New Bytes
  // se cotiza con New Bytes y lo de otro mayorista directo paga su tarifa plana; si se mezclan, se cobra solo el
  // envío más alto. Se usa la cotización que el servidor armó un momento antes para este mismo carrito, subtotal y
  // destino (la que vio el comprador) y, si no hay una reciente, se cotiza acá. Consultar al correo tarda de 3 a 7
  // segundos, y repetirlo era la mayor parte de la espera al confirmar.
  const opciones =
    (await cotizacionReciente(supabase, itemsDeEnvio, subtotal, destinoDelEnvio)) ??
    (await opcionesDeEnvio(supabase, itemsDeEnvio, subtotal, destinoDelEnvio).catch((e: unknown) => {
      console.error("[checkout] cotización del envío:", e instanceof Error ? e.message : e);
      return [];
    }));
  const envio = opcionElegida(opciones, pedido.envio.opcion);
  if (!envio) {
    // Un transporte que ya no cotiza (la cotización que vio el comprador venció y la nueva no lo trae): que elija otro.
    if (opciones.length > 0 && pedido.envio.opcion.includes("-")) throw new Error(MENSAJE_ENVIO_CAMBIO);
    throw new Error("No pudimos cotizar el envío a ese destino. Revisá el código postal o elegí otra forma de entrega.");
  }
  // Nunca se cobra un envío distinto del que vio el comprador: si cambió, vuelve a cotizar y elige.
  if (pedido.envio.precio_visto !== undefined && Math.abs(pedido.envio.precio_visto - Number(envio.precio)) > 0.5) {
    throw new Error(MENSAJE_ENVIO_CAMBIO);
  }
  return envio;
}

/** El envío con el precio que puso el administrador: a domicilio, sin transporte ni datos para Zipnova. */
function envioAMano(precio: number): OpcionDeEnvio {
  return {
    id: "domicilio",
    forma: "domicilio",
    precio: aDosDecimales(Math.max(precio, 0)),
    gratis: precio <= 0,
    demora_dias_min: null,
    demora_dias_max: null,
    entrega_estimada: null,
    transporte: "A coordinar",
    zipnova: null,
    costo: null,
  };
}

/** Terminó la compra: el carrito que había pedido recordar ya no se guarda. Nunca tira. */
async function olvidarCarritoDe(supabase: ReturnType<typeof getSupabaseAdmin>, email: string): Promise<void> {
  const { error } = await supabase.from("carritos_para_recordar").delete().eq("email", email.trim().toLowerCase());
  if (error) console.error("[checkout] No se pudo borrar el carrito para recordar:", error.message);
}

interface FilaDeProveedor {
  product_id: number;
  supplier_id: string;
  is_preferred: boolean | null;
  active: boolean | null;
  cost_price: number | null;
  suppliers: { name: string | null } | Array<{ name: string | null }> | null;
}

/**
 * El proveedor de cada producto: el preferido; si ninguno está marcado, el activo más barato; si no hay activos,
 * cualquiera. Muchos productos tienen un solo mayorista sin marcar como preferido.
 */
function elegirProveedores(filas: FilaDeProveedor[]): Map<number, { id: string; nombre: string | null }> {
  const puntaje = (f: FilaDeProveedor) => (f.is_preferred ? 0 : f.active !== false ? 1 : 2);
  const mejor = new Map<number, FilaDeProveedor>();
  for (const f of filas) {
    const actual = mejor.get(f.product_id);
    if (
      !actual ||
      puntaje(f) < puntaje(actual) ||
      (puntaje(f) === puntaje(actual) && Number(f.cost_price ?? Infinity) < Number(actual.cost_price ?? Infinity))
    ) {
      mejor.set(f.product_id, f);
    }
  }
  const resultado = new Map<number, { id: string; nombre: string | null }>();
  for (const [productoId, f] of mejor) {
    const proveedor = Array.isArray(f.suppliers) ? f.suppliers[0] : f.suppliers;
    resultado.set(productoId, { id: f.supplier_id, nombre: proveedor?.name ?? null });
  }
  return resultado;
}

async function avisarAlComprador(
  pedido: PedidoDeLaTienda,
  creado: { id: number; numero: string; token: string; preventa_fecha: string | null },
  montos: {
    lineasDelEmail: Array<{ nombre: string; cantidad: number; precioFinal: number }>;
    subtotal: number;
    envio: number;
    descuento: number;
    total: number;
    /** Con retiro en el local: dónde y cuándo se retira. */
    retiro?: DatosDelRetiro | null;
  },
): Promise<void> {
  try {
    const base = (process.env.VITE_SITE_URL?.trim() || process.env.API_ALLOWED_ORIGIN?.split(",")[0]?.trim() || "").replace(/\/$/, "");
    const enlace = `${base}/compra/${creado.id}?t=${creado.token}`;
    const transporte = createMailerTransport();
    const enviado = await transporte.sendMail({
      from: `"Teqo" <${getDefaultFromEmail()}>`,
      to: pedido.comprador.email,
      subject: sanitizeHeaderText(`Recibimos tu compra ${creado.numero}`, "Recibimos tu compra"),
      html: compraRecibidaHTML({
        numero: creado.numero,
        nombre: pedido.comprador.nombre,
        lineas: montos.lineasDelEmail,
        subtotal: montos.subtotal,
        envio: montos.envio,
        descuento: montos.descuento,
        total: montos.total,
        medioPago: pedido.medio_pago,
        enlace,
        preventaFecha: creado.preventa_fecha,
        retiro: montos.retiro ?? null,
      }),
    });
    console.info("[checkout] Email de compra recibida:", creado.numero, registroDelEnvio(enviado));
  } catch (e: unknown) {
    console.error("[checkout] No se pudo mandar el email de compra recibida:", e instanceof Error ? e.message : e);
  }
}
