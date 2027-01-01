import { randomBytes } from "node:crypto";
import type { VercelRequest, VercelResponse } from "@vercel/node";

import { fail, methodNotAllowed, ok } from "../_shared/http.js";
import { configuracionDeMercadoPago, crearPreferencia, firmaValida, obtenerPago, reintegrar as reintegrarEnMercadoPago } from "../_shared/mercadopago.js";
import { getRoleFromRequest } from "../_shared/roles.js";
import { getSupabaseAdmin, getSupabaseClient } from "../_shared/supabaseServer.js";
import { avisarAlAdminDelComprobante, avisarAlComprador, avisarDespues, esTipoDeAviso, estadoDelMail } from "../_shared/avisos.js";
import { cobroEnLinea, codigoDelAviso, codigoDelAvisoValido, medioConfigurado, type CobroEnLinea } from "../_shared/cobros.js";
import { cuotasDeLaPreferencia, esDeMercadoPago, MEDIOS_DE_LA_TIENDA, NOMBRE_DEL_PROVEEDOR, proveedorDelMedio, type ProveedorDePago } from "../_shared/medios.js";
import { listarCompradores } from "./compradores.js";
import { crearPedido, editarPedido } from "./checkout.js";
import { ID_DE_RETIRO } from "../_shared/retiro.js";
import { CLAVE_DE_ENTREGA_EN_LOCAL, destinoDeLaCompra, leerEntregaEnLocal, type DestinoDeLaCompra } from "../_shared/entregaEnLocal.js";
import { pedidoDelPanelSchema } from "../_shared/schemas.js";
import { waitUntil } from "@vercel/functions";
import {
  baseDeCompras,
  comprarConDropshipping,
  cotizarDropshipping,
  direccionParaNewBytes,
  enviosParaElegir,
  ErrorDeNewBytes,
  mediosDePagoDeNewBytes,
  modoDeCompras,
  motivoParaNoComprar,
  estadoPorIntento,
  type DireccionDelPedido,
  type IntentoDeCompra,
  type ModoDeCompras,
} from "../_shared/newBytesCompras.js";

/**
 * Pagos de la tienda.
 *   GET   ?recurso=medios                       público: los medios activos (Mercado Pago solo si está configurado)
 *   POST  ?recurso=preferencia {id, token}      público: el enlace de pago de la compra (Mercado Pago, Mobbex u Openpay)
 *   POST  ?recurso=aviso                        Mercado Pago: el aviso firmado; el único camino a "pagado" para ese medio
 *   POST  ?recurso=aviso-cobro&proveedor&pago&c Mobbex y Openpay: el aviso no viene firmado; con el código propio de la
 *                                               dirección se consulta el estado al proveedor (único camino a "pagado")
 *   GET   ?recurso=transferencia&id&token       público: la cuenta para transferir y el plazo
 *   GET   ?recurso=lista                        panel: pedidos de la tienda con sus pagos
 *   POST  ?recurso=validar {order_id}           admin: confirma una transferencia (único camino a "pagado" para ese medio)
 *   POST  ?recurso=cancelar {order_id, motivo}  admin: cancela un pedido pendiente y libera el stock
 *   POST  ?recurso=reintegrar {pago_id, monto?} admin: reintegro total o parcial; el total cancela la compra que no salió,
 *                                               libera el stock y le avisa al comprador
 *   GET   ?recurso=mail&order_id&tipo           panel: cómo terminó un mail al comprador que salió después de responder
 *   GET   ?recurso=compradores                  panel: quién compró, con sus compras, sus puntos y los mails que recibió
 *   GET/PATCH ?recurso=configuracion           admin: cuenta bancaria, medios activos, margen por medio y plazo de vencimiento
 *   GET/POST ?recurso=vencer                    admin o cron: vence los pedidos pendientes que pasaron el plazo
 *   POST  ?recurso=nb-preparar {order_id}       admin: lo que se le pediría a New Bytes (productos, envíos con
 *                                               dropshipping y medios de pago), sin tocar la cuenta de New Bytes
 *   POST  ?recurso=cargar {items, servicios?, comprador, envio, envio_a_mano?, medio_pago, descuento?, notas?,
 *                         avisar_al_comprador?}
 *                                               admin: carga un pedido de la tienda para un comprador sin cuenta (solo
 *                                               email); nace pendiente de pago, como uno del checkout
 *   GET   ?recurso=comprobante&order_id         panel: lo que lleva el PDF del pedido (productos, totales, comprador,
 *                                               envío y, si se paga por transferencia, la cuenta y el plazo)
 *   GET   ?recurso=pedido&order_id              admin: lo que hace falta para editar un pedido pendiente de pago
 *   POST  ?recurso=editar {order_id, items, servicios?, comprador, envio, envio_a_mano?, medio_pago, descuento?, notas?}
 *                                               admin: edita un pedido pendiente de pago; recalcula como el checkout,
 *                                               rehace la reserva de stock y cancela los enlaces de pago anteriores
 *   POST  ?recurso=nb-comprar {order_id, envio_id, medio_de_pago_id, revisado?}
 *                                               admin: hace la compra a New Bytes con envío directo al comprador.
 *                                               Solo con NB_COMPRAS=prueba o produccion; nunca dos veces el mismo pedido
 */

export const config = { maxDuration: 30 };

interface PedidoParaPagar {
  id: number;
  order_number: string;
  total: number;
  status: string;
  payment_method: string | null;
  comprador_email: string | null;
  comprador_nombre: string | null;
  comprador_documento: string | null;
  token_acceso: string | null;
  created_at: string;
}

interface FilaDePago {
  id: number;
  order_id: number;
  proveedor: ProveedorDePago;
  estado: string;
  monto: number;
  id_externo: string | null;
  referencia: string | null;
  detalle: Record<string, unknown>;
  reintegrado_monto: number;
  reintegro_clave: string | null;
}

interface ConfiguracionDeTransferencia {
  titular: string | null;
  cuit: string | null;
  banco: string | null;
  cbu: string | null;
  alias: string | null;
}

const intentos = new Map<string, number[]>();
function excedeLaTasa(clave: string, porMinuto: number): boolean {
  const ahora = Date.now();
  const recientes = (intentos.get(clave) ?? []).filter((t) => ahora - t < 60_000);
  recientes.push(ahora);
  intentos.set(clave, recientes);
  return recientes.length > porMinuto;
}

const ipDe = (req: VercelRequest): string => String(req.headers["x-forwarded-for"] ?? req.socket?.remoteAddress ?? "").split(",")[0].trim();

function sitio(): string {
  const base = (process.env.VITE_SITE_URL?.trim() || process.env.API_ALLOWED_ORIGIN?.split(",")[0]?.trim() || "").replace(/\/$/, "");
  if (!base) throw new Error("Falta VITE_SITE_URL: la tienda no sabe su propia dirección para volver de Mercado Pago.");
  return base;
}

async function quienPide(req: VercelRequest): Promise<{ admin: boolean; panel: boolean; userId: string | null }> {
  const supabase = getSupabaseClient(req);
  const rol = await getRoleFromRequest(req, supabase);
  const bearer = req.headers.authorization;
  const token = bearer?.startsWith("Bearer ") ? bearer.slice(7) : undefined;
  const userId = token ? ((await supabase.auth.getUser(token)).data.user?.id ?? null) : null;
  return { admin: rol === "admin", panel: rol === "admin" || rol === "vendedor" || rol === "sales", userId };
}

function esElCron(req: VercelRequest): boolean {
  const secreto = process.env.CRON_SECRET?.trim();
  return Boolean(secreto) && req.headers.authorization === `Bearer ${secreto}`;
}

async function leerConfiguracion(claves: string[]): Promise<Record<string, unknown>> {
  const { data, error } = await getSupabaseAdmin().from("tienda_configuracion").select("clave, valor").in("clave", claves);
  if (error) throw new Error(error.message);
  const valores: Record<string, unknown> = {};
  for (const fila of (data ?? []) as Array<{ clave: string; valor: unknown }>) valores[fila.clave] = fila.valor;
  return valores;
}

/**
 * Hasta cuándo se puede pagar una compra pendiente. La cuenta la hace la base (tienda_vence_en) con el plazo del
 * medio: Mercado Pago tiene uno corto propio y la transferencia el general. Nulo: ese medio no vence.
 */
async function venceEnDe(pedido: { payment_method: string | null; created_at: string }): Promise<Date | null> {
  const { data, error } = await getSupabaseAdmin().rpc("tienda_vence_en", { p_medio: pedido.payment_method, p_creado_en: pedido.created_at });
  if (error) throw new Error(error.message);
  return typeof data === "string" ? new Date(data) : null;
}

const horasONulo = (valor: unknown): number | null => (typeof valor === "number" ? valor : null);

async function pedidoConToken(id: unknown, token: unknown): Promise<PedidoParaPagar> {
  const numero = Number(id);
  if (!Number.isInteger(numero) || typeof token !== "string" || !/^[0-9a-f]{48}$/.test(token)) throw new Error("La compra no es válida.");
  const { data, error } = await getSupabaseAdmin()
    .from("orders")
    .select("id, order_number, total, status, payment_method, comprador_email, comprador_nombre, comprador_documento, token_acceso, created_at")
    .eq("id", numero)
    .maybeSingle();
  if (error) throw new Error(error.message);
  const pedido = data as PedidoParaPagar | null;
  if (!pedido || pedido.token_acceso !== token) throw new Error("No encontramos esa compra.");
  return pedido;
}

/** El total que tiene hoy el pedido; nulo si no se pudo leer. */
async function totalDelPedidoDe(orderId: number): Promise<number | null> {
  const { data, error } = await getSupabaseAdmin().from("orders").select("total").eq("id", orderId).maybeSingle();
  if (error || !data) return null;
  return Number((data as { total: number }).total);
}

async function registrarActividad(userId: string | null, accion: string, entidadId: string, metadata: Record<string, unknown>): Promise<void> {
  await getSupabaseAdmin().from("activity_logs").insert({ user_id: userId, action: accion, entity_type: "order", entity_id: entidadId, metadata });
}

export default async function handler(req: VercelRequest, res: VercelResponse) {
  const recurso = String(req.query.recurso ?? "");
  try {
    switch (recurso) {
      case "medios":
        return await medios(req, res);
      case "preferencia":
        return await preferencia(req, res);
      case "aviso":
        return await aviso(req, res);
      case "aviso-cobro":
        return await avisoDeCobro(req, res);
      case "transferencia":
        return await transferencia(req, res);
      case "comprobante-transferencia":
        return await comprobanteDeTransferencia(req, res);
      case "revisar-comprobante":
        return await revisarComprobante(req, res);
      case "lista":
        return await lista(req, res);
      case "validar":
        return await validar(req, res);
      case "cancelar":
        return await cancelar(req, res);
      case "reintegrar":
        return await reintegrar(req, res);
      case "mail":
        return await mail(req, res);
      case "compradores":
        return await compradores(req, res);
      case "configuracion":
        return await configuracion(req, res);
      case "vencer":
        return await vencer(req, res);
      case "cargar":
        return await cargarPedido(req, res);
      case "pedido":
        return await pedidoParaEditar(req, res);
      case "comprobante":
        return await comprobante(req, res);
      case "editar":
        return await editarPedidoPendiente(req, res);
      case "nb-preparar":
        return await prepararCompraNewBytes(req, res);
      case "nb-comprar":
        return await comprarANewBytes(req, res);
      default:
        return fail(res, "Recurso desconocido", 404);
    }
  } catch (e: unknown) {
    const mensaje = e instanceof Error ? e.message : "Error inesperado";
    console.error("[pagos]", recurso, mensaje);
    return fail(res, mensaje, 500);
  }
}

// ── Pedido cargado desde el panel ───────────────────────────────────────────
// Para un comprador que arregló la compra por otro lado (WhatsApp, teléfono) y no tiene cuenta: el pedido queda a su
// email, con los precios del checkout, y el panel devuelve el enlace de la compra para mandárselo (desde ahí ve los
// datos para transferir o paga con Mercado Pago). Nace pendiente de pago; se marca pagado por los caminos de siempre.
async function cargarPedido(req: VercelRequest, res: VercelResponse) {
  if (req.method !== "POST") return methodNotAllowed(res, ["POST"]);
  const { admin, userId } = await quienPide(req);
  if (!admin) return fail(res, "Solo para administradores", 403);
  const parseado = pedidoDelPanelSchema.safeParse(req.body ?? {});
  if (!parseado.success) {
    const primero = parseado.error.issues[0];
    return fail(res, primero ? `Revisá ${primero.path.join(".") || "los datos"}: ${primero.message}` : "Datos incompletos", 400);
  }
  const { envio_a_mano, descuento, avisar_al_comprador, mantener_envio: _soloAlEditar, comprador, ...resto } = parseado.data;
  const avisar = avisar_al_comprador === true;
  try {
    const { resultado, aviso, faltantes } = await crearPedido(
      { ...resto, comprador: { ...comprador, telefono: comprador.telefono ?? "", documento: comprador.documento ?? "" } },
      null,
      { envioAMano: envio_a_mano ?? null, descuento: descuento ?? 0, avisarAlComprador: avisar },
    );
    waitUntil(aviso);
    await registrarActividad(userId, "cargar_pedido_tienda", String(resultado.id), {
      numero: resultado.numero,
      medio_pago: resto.medio_pago,
      envio_a_mano: envio_a_mano ?? null,
      descuento: descuento ?? 0,
      aviso_al_comprador: avisar,
      sin_stock: faltantes,
    });
    // Sin VITE_SITE_URL el enlace queda relativo: el pedido ya está creado y no se tira por eso.
    let base = "";
    try {
      base = sitio();
    } catch {
      base = "";
    }
    return ok(res, { id: resultado.id, numero: resultado.numero, enlace: `${base}/compra/${resultado.id}?t=${resultado.token}`, mail: avisar, faltantes }, 201);
  } catch (e: unknown) {
    const mensaje = e instanceof Error ? e.message : "No se pudo cargar el pedido.";
    console.error("[pagos:cargar]", mensaje);
    return fail(res, mensaje, 409);
  }
}

// ── Editar un pedido pendiente de pago ──────────────────────────────────────
// Solo administradores y solo mientras nadie pagó: productos, cantidades, servicios, envío, descuento, medio de pago y
// datos del comprador. El número del pedido y el enlace de la compra no cambian; el comprador ve el total nuevo.
async function pedidoParaEditar(req: VercelRequest, res: VercelResponse) {
  if (req.method !== "GET") return methodNotAllowed(res, ["GET"]);
  const { admin } = await quienPide(req);
  if (!admin) return fail(res, "Solo para administradores", 403);
  const orderId = Number(req.query.order_id);
  if (!Number.isInteger(orderId)) return fail(res, "Falta el pedido.");
  const supabase = getSupabaseAdmin();
  const [{ data: pedido, error }, { data: lineas, error: errorLineas }] = await Promise.all([
    supabase
      .from("orders")
      .select("id, order_number, status, origen, payment_method, comprador_nombre, comprador_email, comprador_telefono, comprador_documento, direccion_envio, envio_detalle, shipping_cost, discount_amount, coupon_id, notes, total")
      .eq("id", orderId)
      .maybeSingle(),
    supabase.from("order_items").select("product_id, servicio_id, name, quantity, precio_final").eq("order_id", orderId),
  ]);
  if (error || errorLineas) throw new Error((error ?? errorLineas)?.message);
  const p = pedido as Record<string, unknown> | null;
  if (!p || p.origen !== "tienda") return fail(res, "No existe esa compra de la tienda.", 404);
  if (p.status !== "pendiente_pago") return fail(res, `Solo se edita un pedido pendiente de pago: este está "${String(p.status)}".`, 409);
  const filas = (lineas ?? []) as Array<{ product_id: number | null; servicio_id: string | null; name: string; quantity: number; precio_final: number | null }>;
  const ids = filas.map((l) => l.product_id).filter((id): id is number => id !== null);
  const { data: productos } = ids.length
    ? await supabase.from("products").select("id, name, name_custom, precio_final_ars, stock, stock_reserved, publicado").in("id", ids)
    : { data: [] };
  const porId = new Map(((productos ?? []) as Array<Record<string, unknown>>).map((x) => [Number(x.id), x]));
  const envioDetalle = (p.envio_detalle ?? {}) as Record<string, unknown>;
  return ok(res, {
    id: p.id,
    numero: p.order_number,
    medio_pago: p.payment_method,
    comprador: { nombre: p.comprador_nombre, email: p.comprador_email, telefono: p.comprador_telefono, documento: p.comprador_documento },
    direccion: p.direccion_envio,
    envio: { costo: Number(p.shipping_cost ?? 0), transporte: envioDetalle.transporte ?? null, cotizado: Boolean(envioDetalle.zipnova), retiro: envioDetalle.opcion === ID_DE_RETIRO },
    descuento: Number(p.discount_amount ?? 0),
    con_cupon: Boolean(p.coupon_id),
    notas: p.notes,
    total: Number(p.total),
    lineas: filas
      .filter((l) => l.product_id !== null)
      .map((l) => {
        const x = porId.get(Number(l.product_id));
        return {
          id: Number(l.product_id),
          nombre: (x?.name_custom as string | null)?.trim() || (x?.name as string | undefined) || l.name,
          cantidad: Number(l.quantity),
          precio_final_ars: x?.precio_final_ars === null || x?.precio_final_ars === undefined ? null : Number(x.precio_final_ars),
          // Lo que reserva este mismo pedido cuenta como disponible al editarlo.
          disponible: Math.max(Number(x?.stock ?? 0) - Number(x?.stock_reserved ?? 0), 0) + Number(l.quantity),
          publicado: Boolean(x?.publicado),
        };
      }),
    servicios: filas.filter((l) => l.servicio_id !== null).map((l) => l.servicio_id),
  });
}

async function editarPedidoPendiente(req: VercelRequest, res: VercelResponse) {
  if (req.method !== "POST") return methodNotAllowed(res, ["POST"]);
  const { admin, userId } = await quienPide(req);
  if (!admin) return fail(res, "Solo para administradores", 403);
  const cuerpo = (req.body ?? {}) as Record<string, unknown>;
  const orderId = Number(cuerpo.order_id);
  if (!Number.isInteger(orderId)) return fail(res, "Falta el pedido.");
  const parseado = pedidoDelPanelSchema.safeParse(cuerpo);
  if (!parseado.success) {
    const primero = parseado.error.issues[0];
    return fail(res, primero ? `Revisá ${primero.path.join(".") || "los datos"}: ${primero.message}` : "Datos incompletos", 400);
  }
  const { envio_a_mano, descuento, avisar_al_comprador: _sinMail, mantener_envio, comprador, ...resto } = parseado.data;
  try {
    const resultado = await editarPedido(
      orderId,
      { ...resto, comprador: { ...comprador, telefono: comprador.telefono ?? "", documento: comprador.documento ?? "" } },
      { envioAMano: envio_a_mano ?? null, descuento: descuento ?? 0, avisarAlComprador: false },
      mantener_envio === true,
    );
    await registrarActividad(userId, "editar_pedido_tienda", String(orderId), {
      numero: resultado.numero,
      total: resultado.total,
      medio_pago: resto.medio_pago,
      envio_a_mano: envio_a_mano ?? null,
      mantener_envio: mantener_envio === true,
      descuento: descuento ?? 0,
      pagos_cancelados: resultado.pagos_cancelados,
      sin_stock: resultado.faltantes,
    });
    return ok(res, resultado);
  } catch (e: unknown) {
    const mensaje = e instanceof Error ? e.message : "No se pudo editar el pedido.";
    console.error("[pagos:editar]", mensaje);
    return fail(res, mensaje, 409);
  }
}

// ── El PDF del pedido ───────────────────────────────────────────────────────
// Lo arma el panel (src/lib/panel/pdfDelPedido.ts) con estos datos, para mandárselo al comprador. Sin costos ni márgenes:
// solo lo que el comprador ya ve en la página de su compra.
async function comprobante(req: VercelRequest, res: VercelResponse) {
  if (req.method !== "GET") return methodNotAllowed(res, ["GET"]);
  const { panel } = await quienPide(req);
  if (!panel) return fail(res, "Solo para el panel", 403);
  const orderId = Number(req.query.order_id);
  if (!Number.isInteger(orderId)) return fail(res, "Falta el pedido.");
  const supabase = getSupabaseAdmin();
  const [{ data: crudo, error }, { data: lineas, error: errorLineas }] = await Promise.all([
    supabase
      .from("orders")
      .select("id, order_number, status, origen, payment_method, created_at, comprador_nombre, comprador_email, comprador_telefono, comprador_documento, direccion_envio, envio_detalle, shipping_cost, subtotal, discount_amount, total, token_acceso")
      .eq("id", orderId)
      .maybeSingle(),
    supabase.from("order_items").select("name, quantity, precio_final, servicio_id").eq("order_id", orderId).order("id"),
  ]);
  if (error || errorLineas) throw new Error((error ?? errorLineas)?.message);
  const p = crudo as Record<string, unknown> | null;
  if (!p || p.origen !== "tienda") return fail(res, "No existe esa compra de la tienda.", 404);
  const porTransferencia = p.payment_method === "transferencia";
  const pendiente = p.status === "pendiente_pago";
  const [valores, venceEn] = await Promise.all([
    porTransferencia ? leerConfiguracion(["transferencia"]) : Promise.resolve({} as Record<string, unknown>),
    pendiente ? venceEnDe({ payment_method: p.payment_method as string | null, created_at: String(p.created_at) }) : Promise.resolve(null),
  ]);
  const cuenta = (valores.transferencia ?? null) as Partial<ConfiguracionDeTransferencia> | null;
  let base = "";
  try {
    base = sitio();
  } catch {
    base = "";
  }
  const detalle = (p.envio_detalle ?? {}) as Record<string, unknown>;
  return ok(res, {
    numero: p.order_number,
    fecha: p.created_at,
    estado: p.status,
    medio_pago: p.payment_method,
    comprador: { nombre: p.comprador_nombre, email: p.comprador_email, telefono: p.comprador_telefono, documento: p.comprador_documento },
    direccion: p.direccion_envio,
    envio: {
      costo: Number(p.shipping_cost ?? 0),
      transporte: (detalle.transporte as string | null | undefined) ?? null,
      sucursal: (detalle.sucursal as string | null | undefined) ?? null,
      // "local": retiro en el local. Ahí "sucursal" trae dónde y cuándo se retira, un dato por renglón.
      opcion: (detalle.opcion as string | null | undefined) ?? null,
    },
    lineas: ((lineas ?? []) as Array<{ name: string; quantity: number; precio_final: number | null }>).map((l) => ({
      nombre: l.name,
      cantidad: Number(l.quantity),
      precio: Number(l.precio_final ?? 0) * Number(l.quantity),
    })),
    subtotal: Number(p.subtotal ?? 0),
    descuento: Number(p.discount_amount ?? 0),
    total: Number(p.total ?? 0),
    cuenta: porTransferencia && cuenta
      ? { titular: cuenta.titular ?? null, cuit: cuenta.cuit ?? null, banco: cuenta.banco ?? null, cbu: cuenta.cbu ?? null, alias: cuenta.alias ?? null }
      : null,
    vence_en: venceEn ? venceEn.toISOString() : null,
    enlace: pendiente && base ? `${base}/compra/${p.id}?t=${String(p.token_acceso)}` : null,
  });
}

// ── Medios activos ──────────────────────────────────────────────────────────
// El margen de cada medio no sale acá: con el margen y el precio se podría calcular el costo.
async function mediosActivos(): Promise<Array<{ id: string; nombre: string; detalle: string }>> {
  const { data, error } = await getSupabaseAdmin().from("medios_de_pago").select("id, nombre, detalle, activo, orden").order("orden");
  if (error) throw new Error(error.message);
  // Un medio activo que todavía no tiene sus credenciales cargadas no se ofrece.
  return ((data ?? []) as Array<{ id: string; nombre: string; detalle: string; activo: boolean }>)
    .filter((m) => m.activo && medioConfigurado(m.id))
    .map(({ id, nombre, detalle }) => ({ id, nombre, detalle }));
}

async function medios(req: VercelRequest, res: VercelResponse) {
  if (req.method !== "GET") return methodNotAllowed(res, ["GET"]);
  res.setHeader("Cache-Control", "public, s-maxage=60, stale-while-revalidate=300");
  return ok(res, await mediosActivos());
}

// ── Mercado Pago: la preferencia ────────────────────────────────────────────
async function preferencia(req: VercelRequest, res: VercelResponse) {
  if (req.method !== "POST") return methodNotAllowed(res, ["POST"]);
  if (excedeLaTasa(`preferencia|${ipDe(req)}`, 20)) return fail(res, "Demasiados intentos. Esperá un minuto.", 429);
  const cuerpo = (req.body ?? {}) as { id?: unknown; token?: unknown };
  let pedido: PedidoParaPagar;
  try {
    pedido = await pedidoConToken(cuerpo.id, cuerpo.token);
  } catch (e: unknown) {
    return fail(res, e instanceof Error ? e.message : "La compra no es válida.", 404);
  }
  if (pedido.status !== "pendiente_pago") return fail(res, "Esta compra ya no está pendiente de pago.", 409);
  const proveedor = proveedorDelMedio(pedido.payment_method);
  if (proveedor === "mobbex" || proveedor === "openpay") return await enlaceDeCobro(res, pedido, proveedor);
  const config = configuracionDeMercadoPago();
  if (!config) return fail(res, "Mercado Pago no está disponible en este momento.", 503);
  if (!esDeMercadoPago(pedido.payment_method)) return fail(res, "Esta compra no se paga con Mercado Pago.", 409);
  // El plazo se mira antes de devolver un enlace ya creado: Mercado Pago rechaza una preferencia vencida.
  const venceEn = await venceEnDe(pedido);
  if (venceEn && venceEn.getTime() < Date.now()) return fail(res, "Venció el plazo para pagar esta compra.", 409);

  const supabase = getSupabaseAdmin();
  const { data: existente } = await supabase
    .from("pagos")
    .select("id, referencia, detalle")
    .eq("order_id", pedido.id)
    .eq("proveedor", "mercadopago")
    .eq("estado", "pendiente")
    .order("creado_en", { ascending: false })
    .limit(1)
    .maybeSingle();
  const previo = existente as { id: number; referencia: string | null; detalle: Record<string, unknown> } | null;
  if (previo?.referencia && typeof previo.detalle?.url === "string") return ok(res, { url: previo.detalle.url });

  let pagoId = previo?.id;
  if (!pagoId) {
    const { data: creado, error } = await supabase
      .from("pagos")
      .insert({ order_id: pedido.id, proveedor: "mercadopago", estado: "pendiente", monto: pedido.total, moneda: "ARS" })
      .select("id")
      .single();
    if (error || !creado) throw new Error(`No se pudo anotar el intento de pago: ${error?.message ?? ""}`);
    pagoId = (creado as { id: number }).id;
  }

  const cuotas = cuotasDeLaPreferencia(pedido.payment_method ?? "");

  const base = sitio();
  const creada = await crearPreferencia(config, {
    pagoId,
    numero: pedido.order_number,
    total: Number(pedido.total),
    email: pedido.comprador_email ?? "",
    vuelta: `${base}/compra/${pedido.id}?t=${pedido.token_acceso}`,
    aviso: `${base}/api/pagos?recurso=aviso`,
    cuotasMaximas: cuotas.maximas,
    cuotasPorDefecto: cuotas.porDefecto,
    soloCredito: cuotas.soloCredito,
    venceEn,
  });
  await supabase.from("pagos").update({ referencia: creada.id, detalle: { url: creada.url, preferencia: creada.id }, actualizado_en: new Date().toISOString() }).eq("id", pagoId);
  return ok(res, { url: creada.url });
}

// ── Mercado Pago: el aviso firmado ──────────────────────────────────────────
const ESTADO_DEL_PAGO: Record<string, string> = {
  approved: "aprobado",
  pending: "pendiente",
  in_process: "pendiente",
  authorized: "pendiente",
  rejected: "rechazado",
  cancelled: "cancelado",
  refunded: "reintegrado",
  charged_back: "reintegrado",
};

async function aviso(req: VercelRequest, res: VercelResponse) {
  if (req.method !== "POST") return methodNotAllowed(res, ["POST"]);
  const config = configuracionDeMercadoPago();
  if (!config) return fail(res, "Mercado Pago no está configurado", 503);

  const cuerpo = (req.body ?? {}) as { type?: unknown; action?: unknown; data?: { id?: unknown } };
  const tipo = String(req.query.type ?? req.query.topic ?? cuerpo.type ?? "");
  const dataId = String(req.query["data.id"] ?? cuerpo.data?.id ?? "");
  if (tipo !== "payment" || !dataId) return ok(res, { resultado: "ignorado" });

  const firma = req.headers["x-signature"];
  const solicitud = req.headers["x-request-id"];
  const valida = firmaValida(
    { firma: Array.isArray(firma) ? firma[0] : firma, idDeSolicitud: Array.isArray(solicitud) ? solicitud[0] : solicitud, idDelRecurso: dataId },
    config.secreto,
  );
  if (!valida) {
    console.warn("[pagos] aviso con firma inválida", dataId);
    return fail(res, "Firma inválida", 401);
  }

  const supabase = getSupabaseAdmin();
  const pago = await obtenerPago(config, dataId);
  const claveDelAviso = `${pago.id}:${pago.estado}`;
  const { data: yaVisto } = await supabase.from("avisos_recibidos").select("id").eq("proveedor", "mercadopago").eq("id_externo", claveDelAviso).maybeSingle();
  if (yaVisto) return ok(res, { resultado: "repetido" });

  let resultado = "registrado";
  const referencia = Number(pago.referencia);
  const { data: filaCruda } = Number.isInteger(referencia)
    ? await supabase.from("pagos").select("id, order_id, proveedor, estado, monto, id_externo, referencia, detalle, reintegrado_monto, reintegro_clave").eq("id", referencia).maybeSingle()
    : { data: null };
  const fila = filaCruda as FilaDePago | null;

  if (!fila || fila.proveedor !== "mercadopago") {
    resultado = "ignorado_referencia";
  } else {
    const estadoNuevo = ESTADO_DEL_PAGO[pago.estado] ?? "pendiente";
    // También contra el total de hoy: un pedido editado después de armar el enlace tiene otro total.
    const totalDelPedido = await totalDelPedidoDe(fila.order_id);
    const montoCoincide =
      pago.monto !== null &&
      Math.abs(pago.monto - Number(fila.monto)) < 1 &&
      totalDelPedido !== null &&
      Math.abs(pago.monto - totalDelPedido) < 1 &&
      (pago.moneda === null || pago.moneda === "ARS");
    const nota = !montoCoincide && pago.estado === "approved" ? "revisar: el monto o la moneda no coinciden con el pedido" : null;
    const yaAprobado = fila.estado === "aprobado";
    // Los intentos sobre el mismo enlace comparten esta fila. Si uno está en revisión o aprobado, el rechazo de otro no
    // lo tapa: la compra parecería sin pagar. El aviso queda anotado igual.
    const tapariaOtroIntento =
      (estadoNuevo === "rechazado" || estadoNuevo === "cancelado") &&
      fila.id_externo !== null &&
      String(fila.id_externo) !== String(pago.id) &&
      ["aprobado", "pendiente", "vencido"].includes(fila.estado);
    if (tapariaOtroIntento) {
      resultado = "otro_intento";
    } else {
      await supabase
        .from("pagos")
        .update({
          id_externo: pago.id,
          estado: yaAprobado && estadoNuevo === "pendiente" ? "aprobado" : estadoNuevo,
          cuotas: pago.cuotas,
          detalle: { ...fila.detalle, ...pago.detalle, moneda: pago.moneda, monto_mercadopago: pago.monto },
          nota: nota ?? undefined,
          aprobado_en: pago.estado === "approved" ? new Date().toISOString() : undefined,
          actualizado_en: new Date().toISOString(),
        })
        .eq("id", fila.id);
    }

    if (pago.estado === "approved" && montoCoincide) {
      const { data: marcado, error } = await supabase.rpc("tienda_marcar_pagado", { p_order_id: fila.order_id });
      if (error) throw new Error(`El pago está aprobado pero no se pudo marcar el pedido: ${error.message}`);
      resultado = marcado ? "acreditado" : "ya_pagado";
      if (marcado) await avisarAlComprador(fila.order_id, "pago_acreditado");
    } else if (pago.estado === "approved") {
      resultado = "revisar_monto";
    } else if (pago.estado === "refunded" || pago.estado === "charged_back") {
      await supabase.from("orders").update({ notes: `Mercado Pago avisa que el pago ${pago.id} quedó ${pago.estado === "refunded" ? "reintegrado" : "con contracargo"}: revisar.` }).eq("id", fila.order_id);
      resultado = "revisar_estado";
    }
  }

  const { error: errorAviso } = await supabase
    .from("avisos_recibidos")
    .insert({ proveedor: "mercadopago", id_externo: claveDelAviso, cuerpo: { type: tipo, action: cuerpo.action ?? null, data_id: dataId, estado: pago.estado, referencia: pago.referencia }, resultado });
  if (errorAviso && !/duplicate|unique/i.test(errorAviso.message)) throw new Error(errorAviso.message);
  return ok(res, { resultado });
}

// ── Mobbex y Openpay: el enlace de pago ─────────────────────────────────────
// Sus avisos no vienen firmados (decisión de Nico del 27/11/2026): la dirección del aviso lleva un código propio y
// el estado siempre se consulta al proveedor con las credenciales de la tienda (ver _shared/cobros.ts).
async function enlaceDeCobro(res: VercelResponse, pedido: PedidoParaPagar, proveedor: "mobbex" | "openpay") {
  const cobro = cobroEnLinea(proveedor);
  if (!cobro) return fail(res, `${NOMBRE_DEL_PROVEEDOR[proveedor]} no está disponible en este momento.`, 503);
  const venceEn = await venceEnDe(pedido);
  if (venceEn && venceEn.getTime() < Date.now()) return fail(res, "Venció el plazo para pagar esta compra.", 409);

  const supabase = getSupabaseAdmin();
  const { data: existente } = await supabase
    .from("pagos")
    .select("id, referencia, detalle")
    .eq("order_id", pedido.id)
    .eq("proveedor", proveedor)
    .eq("estado", "pendiente")
    .order("creado_en", { ascending: false })
    .limit(1)
    .maybeSingle();
  const previo = existente as { id: number; referencia: string | null; detalle: Record<string, unknown> | null } | null;
  // Un enlace ya creado sirve mientras le queden unos minutos; si no, se crea otro para el mismo pago.
  const venceElEnlace = typeof previo?.detalle?.enlace_vence === "string" ? Date.parse(previo.detalle.enlace_vence) : Number.NaN;
  if (previo?.referencia && typeof previo.detalle?.url === "string" && venceElEnlace - Date.now() > 5 * 60_000) return ok(res, { url: previo.detalle.url });

  let pagoId = previo?.id;
  if (!pagoId) {
    const { data: creado, error } = await supabase
      .from("pagos")
      .insert({ order_id: pedido.id, proveedor, estado: "pendiente", monto: pedido.total, moneda: "ARS" })
      .select("id")
      .single();
    if (error || !creado) throw new Error(`No se pudo anotar el intento de pago: ${error?.message ?? ""}`);
    pagoId = (creado as { id: number }).id;
  }

  // El enlace dura lo que le queda al plazo para pagar (entre 10 minutos y 2 días); sin plazo, 2 horas.
  const minutos = venceEn ? Math.min(Math.max(Math.floor((venceEn.getTime() - Date.now()) / 60_000), 10), 2880) : 120;
  const base = sitio();
  const creado = await cobro.crear({
    pagoId,
    numero: pedido.order_number,
    total: Number(pedido.total),
    email: pedido.comprador_email ?? "",
    nombre: pedido.comprador_nombre ?? "",
    documento: (pedido.comprador_documento ?? "").replace(/\D/g, ""),
    vuelta: `${base}/compra/${pedido.id}?t=${pedido.token_acceso}`,
    aviso: `${base}/api/pagos?recurso=aviso-cobro&proveedor=${proveedor}&pago=${pagoId}&c=${codigoDelAviso(cobro, pagoId)}`,
    minutos,
  });
  await supabase
    .from("pagos")
    .update({
      referencia: creado.referencia,
      detalle: { ...(previo?.detalle ?? {}), ...creado.detalle, url: creado.url, enlace_vence: new Date(Date.now() + minutos * 60_000).toISOString() },
      actualizado_en: new Date().toISOString(),
    })
    .eq("id", pagoId);
  return ok(res, { url: creado.url });
}

// ── Mobbex y Openpay: el aviso ──────────────────────────────────────────────
// Nada del cuerpo del aviso se usa: sin el código propio se descarta, y con el código se pregunta el estado al
// proveedor. Idempotente: el mismo estado de la misma operación se procesa una sola vez (avisos_recibidos).
async function avisoDeCobro(req: VercelRequest, res: VercelResponse) {
  if (req.method !== "POST") return methodNotAllowed(res, ["POST"]);
  const proveedor = String(req.query.proveedor ?? "");
  const cobro: CobroEnLinea | null = proveedor === "mobbex" || proveedor === "openpay" ? cobroEnLinea(proveedor) : null;
  if (!cobro) return fail(res, "Ese medio no está configurado", 503);
  const pagoId = Number(req.query.pago);
  const codigo = String(req.query.c ?? "");
  if (!Number.isInteger(pagoId) || pagoId <= 0 || !codigoDelAvisoValido(cobro, pagoId, codigo)) {
    console.warn("[pagos] aviso de cobro sin código válido", proveedor, String(req.query.pago ?? ""));
    return fail(res, "Aviso no válido", 401);
  }

  const supabase = getSupabaseAdmin();
  const { data: filaCruda } = await supabase
    .from("pagos")
    .select("id, order_id, proveedor, estado, monto, id_externo, referencia, detalle, reintegrado_monto, reintegro_clave")
    .eq("id", pagoId)
    .maybeSingle();
  const fila = filaCruda as FilaDePago | null;
  if (!fila || fila.proveedor !== cobro.id || !fila.referencia) return ok(res, { resultado: "ignorado_referencia" });

  const estado = await cobro.consultar(fila.referencia);
  const claveDelAviso = `${estado.idExterno ?? fila.referencia}:${estado.estado}`;
  const { data: yaVisto } = await supabase.from("avisos_recibidos").select("id").eq("proveedor", cobro.id).eq("id_externo", claveDelAviso).maybeSingle();
  if (yaVisto) return ok(res, { resultado: "repetido" });

  let resultado = "registrado";
  // También contra el total de hoy: un pedido editado después de armar el enlace tiene otro total.
  const totalDelPedido = await totalDelPedidoDe(fila.order_id);
  const montoCoincide =
    estado.monto !== null &&
    Math.abs(estado.monto - Number(fila.monto)) < 1 &&
    totalDelPedido !== null &&
    Math.abs(estado.monto - totalDelPedido) < 1 &&
    (estado.moneda === null || estado.moneda === "ARS");
  const yaAprobado = fila.estado === "aprobado";
  // Un pago aprobado no vuelve atrás por un aviso posterior: un reintegro o un contracargo se revisa a mano.
  await supabase
    .from("pagos")
    .update({
      id_externo: estado.idExterno ?? undefined,
      estado: yaAprobado ? "aprobado" : estado.estado,
      cuotas: estado.cuotas ?? undefined,
      detalle: { ...fila.detalle, ...estado.detalle, moneda: estado.moneda, monto_informado: estado.monto },
      nota: !montoCoincide && estado.estado === "aprobado" ? "revisar: el monto o la moneda no coinciden con el pedido" : undefined,
      aprobado_en: estado.estado === "aprobado" && !yaAprobado ? new Date().toISOString() : undefined,
      actualizado_en: new Date().toISOString(),
    })
    .eq("id", fila.id);

  if (estado.estado === "aprobado" && montoCoincide) {
    const { data: marcado, error } = await supabase.rpc("tienda_marcar_pagado", { p_order_id: fila.order_id });
    if (error) throw new Error(`El pago está aprobado pero no se pudo marcar el pedido: ${error.message}`);
    resultado = marcado ? "acreditado" : "ya_pagado";
    if (marcado) await avisarAlComprador(fila.order_id, "pago_acreditado");
  } else if (estado.estado === "aprobado") {
    resultado = "revisar_monto";
  } else if (yaAprobado && estado.estado !== "pendiente") {
    await supabase
      .from("orders")
      .update({ notes: `${cobro.nombre} informa el pago ${estado.idExterno ?? fila.referencia} como ${estado.estado}: revisar.` })
      .eq("id", fila.order_id);
    resultado = "revisar_estado";
  }

  const { error: errorAviso } = await supabase
    .from("avisos_recibidos")
    .insert({ proveedor: cobro.id, id_externo: claveDelAviso, cuerpo: { pago: fila.id, referencia: fila.referencia, estado: estado.estado, detalle: estado.detalle }, resultado });
  if (errorAviso && !/duplicate|unique/i.test(errorAviso.message)) throw new Error(errorAviso.message);
  return ok(res, { resultado });
}

// ── Comprobante de transferencia ────────────────────────────────────────────
// Quien compra con transferencia puede cargar el comprobante desde la página de su compra, con el mismo enlace que le
// da acceso a ella. El archivo queda en un depósito privado, sin dirección pública: el panel lo ve con un enlace que
// vence. Cargar un comprobante NO cambia el estado de la compra: paga queda solo cuando un administrador confirma la
// transferencia (validar), después de ver que la plata entró a la cuenta.
const DEPOSITO_DE_COMPROBANTES = "payment-proofs";
const PESO_MAXIMO_DEL_COMPROBANTE = 3 * 1024 * 1024;
const COMPROBANTES_POR_COMPRA = 3;
const ESPERAN_EL_PAGO = ["pendiente_pago", "vencido"];
const TIPO_POR_EXTENSION: Record<string, string> = { jpg: "image/jpeg", png: "image/png", webp: "image/webp", pdf: "application/pdf" };
/** Los nombres los pone el servidor: el momento de la carga, unas letras al azar y la extensión. */
const NOMBRE_DE_COMPROBANTE = /^(\d{13})-[0-9a-f]{8}\.(jpg|png|webp|pdf)$/;
const MENSAJE_DEL_TIPO = "Cargá una foto o una captura de pantalla (JPG, PNG o WebP) o el PDF del comprobante.";
const MENSAJE_DEL_PESO = "El archivo pesa más de 3 MB. Probá con una captura de pantalla del comprobante.";

/** La carpeta de una compra en el depósito. El número va con ceros adelante: el orden por nombre es el de las compras. */
const carpetaDeComprobantes = (orderId: number): string => `tienda/${String(orderId).padStart(10, "0")}`;

/** El tipo sale de los primeros bytes del archivo, nunca de lo que declara quien lo sube. */
function extensionDelComprobante(contenido: Buffer): string | null {
  const comienzo = contenido.subarray(0, 12).toString("latin1");
  if (comienzo.startsWith("\xff\xd8\xff")) return "jpg";
  if (comienzo.startsWith("\x89PNG\r\n\x1a\n")) return "png";
  if (comienzo.startsWith("RIFF") && comienzo.slice(8, 12) === "WEBP") return "webp";
  if (comienzo.startsWith("%PDF-")) return "pdf";
  return null;
}

interface ComprobanteGuardado {
  nombre: string;
  tipo: string;
  peso: number | null;
  cargado_en: string;
}

/** Los comprobantes que tiene cargados una compra, del primero al último. */
async function comprobantesDe(orderId: number): Promise<ComprobanteGuardado[]> {
  const { data, error } = await getSupabaseAdmin()
    .storage.from(DEPOSITO_DE_COMPROBANTES)
    .list(carpetaDeComprobantes(orderId), { limit: 20, sortBy: { column: "name", order: "asc" } });
  if (error) throw new Error(error.message);
  const guardados: ComprobanteGuardado[] = [];
  for (const archivo of data ?? []) {
    const partes = NOMBRE_DE_COMPROBANTE.exec(archivo.name);
    if (!partes) continue;
    const peso = Number((archivo.metadata as { size?: unknown } | null)?.size);
    guardados.push({
      nombre: archivo.name,
      tipo: TIPO_POR_EXTENSION[partes[2]],
      peso: Number.isFinite(peso) ? peso : null,
      cargado_en: new Date(Number(partes[1])).toISOString(),
    });
  }
  return guardados;
}

/** Lo que ve quien compró: cuándo cargó cada comprobante y si todavía puede cargar otro. Nunca el archivo. */
function comprobantesParaElComprador(pedido: PedidoParaPagar, guardados: ComprobanteGuardado[]) {
  const quedan = Math.max(0, COMPROBANTES_POR_COMPRA - guardados.length);
  const esperaElPago = pedido.payment_method === "transferencia" && ESPERAN_EL_PAGO.includes(pedido.status);
  return { comprobantes: guardados.map((c) => ({ cargado_en: c.cargado_en })), se_puede_cargar: esperaElPago && quedan > 0, quedan };
}

async function comprobanteDeTransferencia(req: VercelRequest, res: VercelResponse) {
  if (req.method !== "GET" && req.method !== "POST") return methodNotAllowed(res, ["GET", "POST"]);
  const entrada = (req.method === "POST" ? (req.body ?? {}) : req.query) as Record<string, unknown>;
  let pedido: PedidoParaPagar;
  try {
    pedido = await pedidoConToken(entrada.id, entrada.token);
  } catch (e: unknown) {
    return fail(res, e instanceof Error ? e.message : "La compra no es válida.", 404);
  }
  const porTransferencia = pedido.payment_method === "transferencia";
  if (req.method === "GET") return ok(res, comprobantesParaElComprador(pedido, porTransferencia ? await comprobantesDe(pedido.id) : []));

  if (!porTransferencia) return fail(res, "Esta compra no se paga por transferencia.", 409);
  if (!ESPERAN_EL_PAGO.includes(pedido.status)) {
    const cancelada = pedido.status === "cancelado" || pedido.status === "reintegrado";
    return fail(res, cancelada ? "Esta compra está cancelada: no se le puede cargar un comprobante." : "Esta compra ya figura paga: no hace falta cargar el comprobante.", 409);
  }
  if (excedeLaTasa(`comprobante|${ipDe(req)}`, 6)) return fail(res, "Demasiados intentos seguidos. Esperá un minuto.", 429);

  const crudo = entrada.archivo;
  if (typeof crudo !== "string" || crudo === "") return fail(res, MENSAJE_DEL_TIPO);
  // En base64 el archivo ocupa un tercio más: pasado este largo ya supera el máximo y ni se decodifica.
  if (crudo.length > 4_200_000) return fail(res, MENSAJE_DEL_PESO, 413);
  const contenido = Buffer.from(crudo.replace(/^data:[^;,]*;base64,/, ""), "base64");
  if (contenido.length === 0) return fail(res, MENSAJE_DEL_TIPO);
  if (contenido.length > PESO_MAXIMO_DEL_COMPROBANTE) return fail(res, MENSAJE_DEL_PESO, 413);
  const extension = extensionDelComprobante(contenido);
  if (!extension) return fail(res, MENSAJE_DEL_TIPO);

  const guardados = await comprobantesDe(pedido.id);
  if (guardados.length >= COMPROBANTES_POR_COMPRA) {
    return fail(res, `Ya cargaste ${COMPROBANTES_POR_COMPRA} comprobantes en esta compra. Si necesitás mandar otro, respondé el email de la compra.`, 409);
  }
  const nombre = `${Date.now()}-${randomBytes(4).toString("hex")}.${extension}`;
  const tipo = TIPO_POR_EXTENSION[extension];
  const { error } = await getSupabaseAdmin()
    .storage.from(DEPOSITO_DE_COMPROBANTES)
    .upload(`${carpetaDeComprobantes(pedido.id)}/${nombre}`, contenido, { contentType: tipo, upsert: false });
  if (error) {
    console.error("[pagos] comprobante", pedido.id, error.message);
    return fail(res, "No pudimos guardar el comprobante. Probá de nuevo en un rato o respondé el email de la compra con el archivo.", 502);
  }
  await registrarActividad(null, "cargar_comprobante", String(pedido.id), { archivo: nombre, tipo, peso: contenido.length });
  // El aviso al administrador sale después de responder: quien compró no espera al servidor de correo.
  waitUntil(avisarAlAdminDelComprobante(pedido));
  const cargado: ComprobanteGuardado = { nombre, tipo, peso: contenido.length, cargado_en: new Date(Number(nombre.slice(0, 13))).toISOString() };
  return ok(res, comprobantesParaElComprador(pedido, [...guardados, cargado]));
}

/**
 * Para el panel. Con order_id: los comprobantes de esa compra, cada uno con un enlace que vence en una hora. Sin
 * order_id: qué compras tienen alguno cargado, para marcarlas en la lista de pedidos.
 */
async function revisarComprobante(req: VercelRequest, res: VercelResponse) {
  if (req.method !== "GET") return methodNotAllowed(res, ["GET"]);
  const { panel } = await quienPide(req);
  if (!panel) return fail(res, "Solo para el panel", 403);
  const deposito = getSupabaseAdmin().storage.from(DEPOSITO_DE_COMPROBANTES);
  if (req.query.order_id === undefined) {
    const { data, error } = await deposito.list("tienda", { limit: 1000, sortBy: { column: "name", order: "desc" } });
    if (error) throw new Error(error.message);
    const compras = (data ?? []).filter((carpeta) => /^\d{10}$/.test(carpeta.name)).map((carpeta) => Number(carpeta.name));
    return ok(res, { compras });
  }
  const orderId = Number(req.query.order_id);
  if (!Number.isInteger(orderId) || orderId <= 0) return fail(res, "Falta el pedido.");
  const guardados = await comprobantesDe(orderId);
  const comprobantes = await Promise.all(
    guardados.map(async (c) => {
      const { data } = await deposito.createSignedUrl(`${carpetaDeComprobantes(orderId)}/${c.nombre}`, 3600);
      return { ...c, url: data?.signedUrl ?? null };
    }),
  );
  return ok(res, { comprobantes });
}

// ── Transferencia: la cuenta y el plazo ─────────────────────────────────────
async function transferencia(req: VercelRequest, res: VercelResponse) {
  if (req.method !== "GET") return methodNotAllowed(res, ["GET"]);
  let pedido: PedidoParaPagar;
  try {
    pedido = await pedidoConToken(req.query.id, req.query.token);
  } catch (e: unknown) {
    return fail(res, e instanceof Error ? e.message : "La compra no es válida.", 404);
  }
  const [valores, venceEn] = await Promise.all([leerConfiguracion(["transferencia"]), venceEnDe(pedido)]);
  const cuenta = (valores.transferencia ?? {}) as Partial<ConfiguracionDeTransferencia>;
  return ok(res, {
    numero: pedido.order_number,
    total: pedido.total,
    estado: pedido.status,
    cuenta: { titular: cuenta.titular ?? null, cuit: cuenta.cuit ?? null, banco: cuenta.banco ?? null, cbu: cuenta.cbu ?? null, alias: cuenta.alias ?? null },
    vence_en: venceEn ? venceEn.toISOString() : null,
  });
}

// ── Panel ───────────────────────────────────────────────────────────────────
async function lista(req: VercelRequest, res: VercelResponse) {
  if (req.method !== "GET") return methodNotAllowed(res, ["GET"]);
  const { panel } = await quienPide(req);
  if (!panel) return fail(res, "Solo para el panel", 403);
  const supabase = getSupabaseAdmin();
  const { data: pedidos, error } = await supabase
    .from("orders")
    .select("id, order_number, status, payment_method, total, comprador_nombre, comprador_email, comprador_telefono, comprador_documento, direccion_envio, created_at, pagado_en, notes")
    .eq("origen", "tienda")
    .order("created_at", { ascending: false })
    .limit(200);
  if (error) throw new Error(error.message);
  const ids = (pedidos ?? []).map((p: { id: number }) => p.id);
  const [{ data: pagos }, despachos] = await Promise.all([
    ids.length > 0 ? supabase.from("pagos").select("*").in("order_id", ids).order("creado_en", { ascending: false }) : Promise.resolve({ data: [] }),
    lineasDeDespachoDirecto(ids),
  ]);
  return ok(res, { pedidos: pedidos ?? [], pagos: pagos ?? [], despachos });
}

/** Las líneas que despacha un mayorista directo (New Bytes), para hacerle el pedido a mano. */
async function lineasDeDespachoDirecto(ids: number[]) {
  if (ids.length === 0) return [];
  const supabase = getSupabaseAdmin();
  const { data: directos, error: errorDirectos } = await supabase.from("suppliers").select("id, name").eq("despacho_directo", true);
  if (errorDirectos) throw new Error(errorDirectos.message);
  const nombres = new Map(((directos ?? []) as Array<{ id: string; name: string }>).map((s) => [s.id, s.name]));
  if (nombres.size === 0) return [];
  const { data: lineas, error } = await supabase
    .from("order_items")
    .select("order_id, product_id, name, sku, quantity, despacha_proveedor_id")
    .in("order_id", ids)
    .in("despacha_proveedor_id", [...nombres.keys()]);
  if (error) throw new Error(error.message);
  const productos = [...new Set(((lineas ?? []) as Array<{ product_id: number | null }>).map((l) => l.product_id).filter((id): id is number => id !== null))];
  const { data: externos } = productos.length
    ? await supabase.from("product_suppliers").select("product_id, supplier_id, external_id").in("product_id", productos).in("supplier_id", [...nombres.keys()])
    : { data: [] };
  const codigo = new Map(((externos ?? []) as Array<{ product_id: number; supplier_id: string; external_id: string | null }>).map((e) => [`${e.product_id}:${e.supplier_id}`, e.external_id]));
  return ((lineas ?? []) as Array<{ order_id: number; product_id: number | null; name: string; sku: string | null; quantity: number; despacha_proveedor_id: string }>).map((l) => ({
    order_id: l.order_id,
    nombre: l.name,
    sku: l.sku,
    cantidad: l.quantity,
    proveedor: nombres.get(l.despacha_proveedor_id) ?? "",
    id_del_mayorista: l.product_id ? (codigo.get(`${l.product_id}:${l.despacha_proveedor_id}`) ?? null) : null,
  }));
}

async function validar(req: VercelRequest, res: VercelResponse) {
  if (req.method !== "POST") return methodNotAllowed(res, ["POST"]);
  const { admin, userId } = await quienPide(req);
  if (!admin) return fail(res, "Solo para administradores", 403);
  const orderId = Number((req.body ?? {}).order_id);
  if (!Number.isInteger(orderId)) return fail(res, "Falta el pedido.");
  const supabase = getSupabaseAdmin();
  const { data: pedido } = await supabase.from("orders").select("id, status, payment_method, total").eq("id", orderId).maybeSingle();
  const p = pedido as { id: number; status: string; payment_method: string | null; total: number } | null;
  if (!p) return fail(res, "No existe ese pedido.", 404);
  if (p.payment_method !== "transferencia") return fail(res, "Ese pedido no se paga por transferencia.", 409);
  if (p.status === "pagado") return ok(res, { resultado: "ya_pagado" });
  if (p.status !== "pendiente_pago" && p.status !== "vencido") return fail(res, `El pedido está "${p.status}": no se puede confirmar.`, 409);

  const { error: errorPago } = await supabase
    .from("pagos")
    .insert({ order_id: p.id, proveedor: "transferencia", estado: "aprobado", monto: p.total, moneda: "ARS", validado_por: userId, aprobado_en: new Date().toISOString(), nota: "Transferencia confirmada desde el panel" });
  if (errorPago) throw new Error(errorPago.message);
  const { error } = await supabase.rpc("tienda_marcar_pagado", { p_order_id: p.id });
  if (error) throw new Error(error.message);
  await registrarActividad(userId, "validar_transferencia", String(p.id), { total: p.total, estado_anterior: p.status });
  // El mail sale después de responder: el panel no espera al servidor de correo y pregunta después cómo terminó.
  avisarDespues(p.id, "pago_acreditado");
  return ok(res, { resultado: "acreditado", mail: "pago_acreditado" });
}

async function cancelar(req: VercelRequest, res: VercelResponse) {
  if (req.method !== "POST") return methodNotAllowed(res, ["POST"]);
  const { admin, userId } = await quienPide(req);
  if (!admin) return fail(res, "Solo para administradores", 403);
  const cuerpo = (req.body ?? {}) as { order_id?: unknown; motivo?: unknown };
  const orderId = Number(cuerpo.order_id);
  if (!Number.isInteger(orderId)) return fail(res, "Falta el pedido.");
  const motivo = typeof cuerpo.motivo === "string" && cuerpo.motivo.trim() ? cuerpo.motivo.trim().slice(0, 300) : "Cancelado desde el panel.";
  const { data, error } = await getSupabaseAdmin().rpc("tienda_cancelar_pedido", { p_order_id: orderId, p_estado: "cancelado", p_motivo: motivo });
  if (error) throw new Error(error.message);
  if (!data) return fail(res, "Solo se cancela un pedido pendiente de pago.", 409);
  await registrarActividad(userId, "cancelar_pedido", String(orderId), { motivo });
  avisarDespues(orderId, "cancelado", { motivo });
  return ok(res, { resultado: "cancelado", mail: "cancelado" });
}

// ── Panel: los compradores de la tienda ─────────────────────────────────────
async function compradores(req: VercelRequest, res: VercelResponse) {
  if (req.method !== "GET") return methodNotAllowed(res, ["GET"]);
  const { panel } = await quienPide(req);
  if (!panel) return fail(res, "Solo para el panel", 403);
  // Datos personales: que no queden guardados en ningún intermediario.
  res.setHeader("Cache-Control", "no-store");
  return ok(res, await listarCompradores());
}

// ── Panel: cómo terminó un mail que salió después de responder ──────────────
async function mail(req: VercelRequest, res: VercelResponse) {
  if (req.method !== "GET") return methodNotAllowed(res, ["GET"]);
  const { panel } = await quienPide(req);
  if (!panel) return fail(res, "Solo para el panel", 403);
  const orderId = Number(req.query.order_id);
  const tipo = String(req.query.tipo ?? "");
  if (!Number.isInteger(orderId) || !esTipoDeAviso(tipo)) return fail(res, "Falta el pedido o el tipo de mail.");
  return ok(res, { estado: await estadoDelMail(orderId, tipo) });
}

async function reintegrar(req: VercelRequest, res: VercelResponse) {
  if (req.method !== "POST") return methodNotAllowed(res, ["POST"]);
  const { admin, userId } = await quienPide(req);
  if (!admin) return fail(res, "Solo para administradores", 403);
  const cuerpo = (req.body ?? {}) as { pago_id?: unknown; monto?: unknown; motivo?: unknown };
  const pagoId = Number(cuerpo.pago_id);
  if (!Number.isInteger(pagoId)) return fail(res, "Falta el pago.");
  const supabase = getSupabaseAdmin();
  const { data: filaCruda } = await supabase.from("pagos").select("id, order_id, proveedor, estado, monto, id_externo, referencia, detalle, reintegrado_monto, reintegro_clave").eq("id", pagoId).maybeSingle();
  const fila = filaCruda as FilaDePago | null;
  if (!fila) return fail(res, "No existe ese pago.", 404);
  if (fila.estado !== "aprobado") return fail(res, `El pago está "${fila.estado}": solo se reintegra un pago aprobado.`, 409);

  const queda = Number(fila.monto) - Number(fila.reintegrado_monto);
  const pedidoMonto = cuerpo.monto === undefined || cuerpo.monto === null || cuerpo.monto === "" ? null : Number(cuerpo.monto);
  if (pedidoMonto !== null && (!Number.isFinite(pedidoMonto) || pedidoMonto <= 0 || pedidoMonto > queda + 0.01)) return fail(res, `El monto tiene que estar entre 0 y ${queda}.`);
  const monto = pedidoMonto ?? queda;
  const motivo = typeof cuerpo.motivo === "string" ? cuerpo.motivo.trim().slice(0, 300) : "";
  // La clave de idempotencia se anota antes de pedir: pedir dos veces el mismo reintegro no reintegra dos veces.
  const clave = fila.reintegro_clave ?? `${fila.id}-${Date.now()}`;
  if (!fila.reintegro_clave) await supabase.from("pagos").update({ reintegro_clave: clave }).eq("id", fila.id);

  let idExterno: string | null = null;
  if (fila.proveedor === "mercadopago") {
    const config = configuracionDeMercadoPago();
    if (!config || !fila.id_externo) return fail(res, "No se puede reintegrar: falta Mercado Pago o el id del pago.", 409);
    idExterno = (await reintegrarEnMercadoPago(config, fila.id_externo, monto >= queda ? null : monto, clave)).id;
  }
  const reintegrado = Number(fila.reintegrado_monto) + monto;
  const total = reintegrado >= Number(fila.monto) - 0.01;
  await supabase
    .from("pagos")
    .update({ reintegrado_monto: reintegrado, reintegro_id_externo: idExterno ?? undefined, estado: total ? "reintegrado" : "aprobado", nota: motivo || undefined, actualizado_en: new Date().toISOString() })
    .eq("id", fila.id);
  // Reintegro total (decisión de Nico del 18/11/2026: si se vende algo que el mayorista ya no tiene, se reintegra
  // siempre). Una compra que todavía no salió, pagada o en preparación, queda cancelada acá mismo y devuelve el stock
  // que tenía reservado. Una compra enviada o entregada conserva su estado: ahí el reintegro es una devolución.
  if (total) {
    const { data: pedidoCrudo } = await supabase.from("orders").select("status, notes").eq("id", fila.order_id).maybeSingle();
    const pedido = pedidoCrudo as { status: string; notes: string | null } | null;
    const sinSalir = pedido?.status === "pagado" || pedido?.status === "preparando";
    if (sinSalir) {
      const { error: errorReserva } = await supabase.rpc("tienda_liberar_reserva", { p_order_id: fila.order_id });
      if (errorReserva) console.error("[pagos] No se pudo liberar la reserva al reintegrar:", fila.order_id, errorReserva.message);
    }
    if (pedido && (sinSalir || pedido.status === "cancelado")) {
      const cambios = sinSalir
        ? { status: "reintegrado", cancelado_en: new Date().toISOString(), notes: [pedido.notes, motivo].filter(Boolean).join(" · ") || null }
        : { status: "reintegrado" };
      await supabase.from("orders").update(cambios).eq("id", fila.order_id);
    }
    // El mail sale después de responder; el panel pregunta después cómo terminó.
    avisarDespues(fila.order_id, "reintegrado", { motivo: motivo || null, monto: reintegrado });
  }
  await registrarActividad(userId, "reintegrar", String(fila.order_id), { pago_id: fila.id, monto, total, proveedor: fila.proveedor, motivo });
  return ok(res, { resultado: total ? "reintegrado" : "reintegro_parcial", monto, ...(total ? { mail: "reintegrado" } : {}) });
}

async function configuracion(req: VercelRequest, res: VercelResponse) {
  const { admin, userId } = await quienPide(req);
  if (!admin) return fail(res, "Solo para administradores", 403);
  const supabase = getSupabaseAdmin();

  if (req.method === "PATCH") {
    const cuerpo = (req.body ?? {}) as {
      transferencia?: Partial<ConfiguracionDeTransferencia>;
      medios?: Record<string, boolean>;
      margenes?: Record<string, unknown>;
      pendiente_vence_horas?: unknown;
      pendiente_vence_horas_mercadopago?: unknown;
    };
    const ahora = new Date().toISOString();
    if (cuerpo.transferencia) {
      const t = cuerpo.transferencia;
      const limpio = (v: unknown, max: number) => (typeof v === "string" && v.trim() ? v.trim().slice(0, max) : null);
      const cuenta: ConfiguracionDeTransferencia = { titular: limpio(t.titular, 120), cuit: limpio(t.cuit, 20), banco: limpio(t.banco, 80), cbu: limpio(t.cbu, 30), alias: limpio(t.alias, 40) };
      if (cuenta.cbu && !/^\d{22}$/.test(cuenta.cbu)) return fail(res, "El CBU o CVU tiene 22 números.");
      const { error } = await supabase.from("tienda_configuracion").update({ valor: cuenta, actualizado_en: ahora, actualizado_por: userId }).eq("clave", "transferencia");
      if (error) throw new Error(error.message);
    }
    if (cuerpo.pendiente_vence_horas !== undefined) {
      const horas = cuerpo.pendiente_vence_horas === null || cuerpo.pendiente_vence_horas === "" ? null : Number(cuerpo.pendiente_vence_horas);
      if (horas !== null && (!Number.isInteger(horas) || horas < 1 || horas > 720)) return fail(res, "El plazo va de 1 a 720 horas, o vacío para que no venza.");
      const { error } = await supabase.from("tienda_configuracion").update({ valor: horas, actualizado_en: ahora, actualizado_por: userId }).eq("clave", "pendiente_vence_horas");
      if (error) throw new Error(error.message);
    }
    if (cuerpo.pendiente_vence_horas_mercadopago !== undefined) {
      const crudo = cuerpo.pendiente_vence_horas_mercadopago;
      const horas = crudo === null || crudo === "" ? null : Number(crudo);
      if (horas !== null && (!Number.isInteger(horas) || horas < 1 || horas > 720)) return fail(res, "El plazo de Mercado Pago va de 1 a 720 horas, o vacío para usar el de transferencia.");
      const { error } = await supabase
        .from("tienda_configuracion")
        .update({ valor: horas, actualizado_en: ahora, actualizado_por: userId })
        .eq("clave", "pendiente_vence_horas_mercadopago");
      if (error) throw new Error(error.message);
    }
    if (cuerpo.medios) {
      for (const [id, activo] of Object.entries(cuerpo.medios)) {
        if (!(MEDIOS_DE_LA_TIENDA as readonly string[]).includes(id)) continue;
        const { error } = await supabase.from("medios_de_pago").update({ activo: Boolean(activo), actualizado_en: ahora }).eq("id", id);
        if (error) throw new Error(error.message);
      }
    }
    if (cuerpo.margenes) {
      for (const [id, valor] of Object.entries(cuerpo.margenes)) {
        if (!(MEDIOS_DE_LA_TIENDA as readonly string[]).includes(id)) continue;
        const margen = Number(valor);
        if (!Number.isFinite(margen) || margen < 0 || margen > 500) return fail(res, "El margen va de 0 a 500 %.");
        const { error } = await supabase
          .from("medios_de_pago")
          .update({ margen_porcentaje: Math.round(margen * 100) / 100, actualizado_en: ahora })
          .eq("id", id);
        if (error) throw new Error(error.message);
      }
    }
    await registrarActividad(userId, "configurar_pagos", "configuracion", { claves: Object.keys(cuerpo) });
  } else if (req.method !== "GET") {
    return methodNotAllowed(res, ["GET", "PATCH"]);
  }

  const valores = await leerConfiguracion(["transferencia", "pendiente_vence_horas", "pendiente_vence_horas_mercadopago"]);
  const { data: mediosCrudos } = await supabase.from("medios_de_pago").select("id, nombre, detalle, activo, orden, margen_porcentaje").order("orden");
  return ok(res, {
    transferencia: valores.transferencia ?? {},
    pendiente_vence_horas: horasONulo(valores.pendiente_vence_horas),
    pendiente_vence_horas_mercadopago: horasONulo(valores.pendiente_vence_horas_mercadopago),
    medios: mediosCrudos ?? [],
    mercadopago_configurado: configuracionDeMercadoPago() !== null,
    webhook_configurado: Boolean(configuracionDeMercadoPago()?.secreto),
    mobbex_configurado: cobroEnLinea("mobbex") !== null,
    openpay_configurado: cobroEnLinea("openpay") !== null,
  });
}

async function vencer(req: VercelRequest, res: VercelResponse) {
  if (req.method !== "GET" && req.method !== "POST") return methodNotAllowed(res, ["GET", "POST"]);
  if (!esElCron(req)) {
    const { admin } = await quienPide(req);
    if (!admin) return fail(res, "Solo para administradores", 403);
  }
  // Cada pedido vence con el plazo de su medio (tienda_vence_en). En la base también lo corre pg_cron cada 15 minutos.
  const valores = await leerConfiguracion(["pendiente_vence_horas", "pendiente_vence_horas_mercadopago"]);
  const horas = horasONulo(valores.pendiente_vence_horas);
  const horasDeMercadoPago = horasONulo(valores.pendiente_vence_horas_mercadopago) ?? horas;
  if (!horas && !horasDeMercadoPago) return ok(res, { vencidos: 0, aviso: "Sin plazo configurado: los pedidos pendientes no vencen." });
  const { data, error } = await getSupabaseAdmin().rpc("tienda_vencer_pendientes");
  if (error) throw new Error(error.message);
  return ok(res, { vencidos: Number(data ?? 0), horas, horas_mercadopago: horasDeMercadoPago });
}

// ── Panel: la compra a New Bytes con envío directo al comprador, o al local si la compra es con retiro ─────────────
// Decisión de Nico del 17/12/2026: el panel arma la compra y sale recién cuando él la confirma. Cada intento queda en
// activity_logs (nb_compra_iniciada → nb_compra_hecha, nb_compra_fallida o nb_compra_dudosa) con el modo (prueba o
// produccion), y eso impide pedir dos veces el mismo pedido.

const ESTADOS_PARA_PEDIR = new Set(["pagado", "preparando"]);

interface PedidoParaNewBytes {
  id: number;
  order_number: string;
  status: string;
  comprador_nombre: string | null;
  comprador_email: string | null;
  comprador_telefono: string | null;
  direccion_envio: DireccionDelPedido | null;
  shipping_cost: number | null;
  envio_detalle: { opcion?: unknown; new_bytes?: { transporte_id?: unknown; transporte?: unknown; costo?: unknown } | null } | null;
}

/** A dónde manda New Bytes este pedido: al domicilio de quien compra o, si la compra es con retiro, al local. */
async function destinoParaNewBytes(pedido: PedidoParaNewBytes): Promise<DestinoDeLaCompra> {
  const { data, error } = await getSupabaseAdmin().from("tienda_configuracion").select("valor").eq("clave", CLAVE_DE_ENTREGA_EN_LOCAL).maybeSingle();
  if (error) throw new Error(error.message);
  return destinoDeLaCompra(pedido, leerEntregaEnLocal((data as { valor?: unknown } | null)?.valor));
}

/** El envío que New Bytes cotizó al vender (lo que pagó el comprador), si el pedido lo tiene guardado. */
function envioCotizadoAlVender(pedido: PedidoParaNewBytes): { transporte_id: number; transporte: string; costo: number } | null {
  const cotizado = pedido.envio_detalle?.new_bytes;
  const transporteId = Number(cotizado?.transporte_id);
  const costo = Number(cotizado?.costo);
  if (!cotizado || !Number.isInteger(transporteId) || !Number.isFinite(costo)) return null;
  return { transporte_id: transporteId, transporte: typeof cotizado.transporte === "string" ? cotizado.transporte : `Envío ${transporteId}`, costo };
}

interface LineaParaNewBytes {
  nombre: string;
  sku: string | null;
  cantidad: number;
  id_del_mayorista: string | null;
  cobrado: number | null;
  costo: number | null;
}

async function datosParaNewBytes(orderId: number): Promise<{ pedido: PedidoParaNewBytes; lineas: LineaParaNewBytes[] } | null> {
  const supabase = getSupabaseAdmin();
  const { data: pedido, error } = await supabase
    .from("orders")
    .select("id, order_number, status, comprador_nombre, comprador_email, comprador_telefono, direccion_envio, shipping_cost, envio_detalle")
    .eq("id", orderId)
    .eq("origen", "tienda")
    .maybeSingle();
  if (error) throw new Error(error.message);
  if (!pedido) return null;
  const { data: proveedores, error: errorProveedores } = await supabase.from("suppliers").select("id, name");
  if (errorProveedores) throw new Error(errorProveedores.message);
  const newBytes = ((proveedores ?? []) as Array<{ id: string; name: string }>).find((p) => p.name.toLowerCase().replace(/\s+/g, "") === "newbytes");
  if (!newBytes) return { pedido: pedido as PedidoParaNewBytes, lineas: [] };
  const { data: filas, error: errorLineas } = await supabase
    .from("order_items")
    .select("product_id, name, sku, quantity, total_price, costo_pesos")
    .eq("order_id", orderId)
    .eq("despacha_proveedor_id", newBytes.id);
  if (errorLineas) throw new Error(errorLineas.message);
  const lineas = (filas ?? []) as Array<{ product_id: number | null; name: string; sku: string | null; quantity: number; total_price: number | null; costo_pesos: number | null }>;
  const productos = [...new Set(lineas.map((l) => l.product_id).filter((id): id is number => id !== null))];
  const { data: externos } = productos.length
    ? await supabase.from("product_suppliers").select("product_id, external_id").eq("supplier_id", newBytes.id).in("product_id", productos)
    : { data: [] };
  const codigo = new Map(((externos ?? []) as Array<{ product_id: number; external_id: string | null }>).map((e) => [e.product_id, e.external_id]));
  return {
    pedido: pedido as PedidoParaNewBytes,
    lineas: lineas.map((l) => ({
      nombre: l.name,
      sku: l.sku,
      cantidad: l.quantity,
      id_del_mayorista: l.product_id ? (codigo.get(l.product_id) ?? null) : null,
      cobrado: l.total_price === null ? null : Number(l.total_price),
      costo: l.costo_pesos === null ? null : Number(l.costo_pesos) * l.quantity,
    })),
  };
}

/** Lo que impide pedirle este pedido a New Bytes, o la lista vacía. */
function impedimentos(pedido: PedidoParaNewBytes, lineas: LineaParaNewBytes[], destino: DestinoDeLaCompra): string[] {
  const motivos: string[] = [];
  if (!ESTADOS_PARA_PEDIR.has(pedido.status)) motivos.push(`El pedido está "${pedido.status}": se le pide a New Bytes cuando está pagado.`);
  if (lineas.length === 0) motivos.push("Este pedido no tiene productos que despache New Bytes.");
  const sinCodigo = lineas.filter((l) => !/^\d+$/.test(l.id_del_mayorista ?? ""));
  if (sinCodigo.length) motivos.push(`Falta el código de New Bytes de: ${sinCodigo.map((l) => l.nombre).join(", ")}.`);
  if (pedido.direccion_envio?.opcion === "sucursal") motivos.push("El comprador eligió retirar en una sucursal del transporte: New Bytes envía a domicilio. Cargalo a mano.");
  // Con retiro en el local New Bytes entrega en el local, con los datos que carga el panel.
  if (destino.faltaCargar.length) {
    motivos.push(`El comprador retira en el local. Para que New Bytes lo mande ahí, cargá en Configuración › Envíos, en Recibir en el local: ${destino.faltaCargar.join(", ")}.`);
    return motivos;
  }
  const direccion = direccionParaNewBytes(destino.direccion, destino.telefono);
  if ("faltan" in direccion) motivos.push(`Faltan datos del envío: ${direccion.faltan.join(", ")}.`);
  if (!destino.enElLocal && (!destino.nombre || !destino.email)) motivos.push("Faltan el nombre o el email del comprador.");
  return motivos;
}

/** El último intento de compra a New Bytes de este pedido en este modo (prueba y producción no se mezclan). */
async function ultimoIntento(orderId: number, modo: ModoDeCompras): Promise<IntentoDeCompra | null> {
  const { data, error } = await getSupabaseAdmin()
    .from("activity_logs")
    .select("action, created_at, metadata")
    .eq("entity_type", "order")
    .eq("entity_id", String(orderId))
    .in("action", ["nb_compra_iniciada", "nb_compra_hecha", "nb_compra_fallida", "nb_compra_dudosa"])
    .order("created_at", { ascending: false })
    .limit(20);
  if (error) throw new Error(error.message);
  return ((data ?? []) as IntentoDeCompra[]).find((i) => i.metadata?.modo === modo) ?? null;
}

async function prepararCompraNewBytes(req: VercelRequest, res: VercelResponse) {
  if (req.method !== "POST") return methodNotAllowed(res, ["POST"]);
  const { admin } = await quienPide(req);
  if (!admin) return fail(res, "Solo para administradores", 403);
  res.setHeader("Cache-Control", "no-store");
  const orderId = Number((req.body ?? {}).order_id);
  if (!Number.isInteger(orderId)) return fail(res, "Falta el pedido.");
  const datos = await datosParaNewBytes(orderId);
  if (!datos) return fail(res, "No existe ese pedido.", 404);
  const { pedido, lineas } = datos;
  const modo = modoDeCompras();
  const base = baseDeCompras(modo);
  const destino = await destinoParaNewBytes(pedido);
  const motivos = impedimentos(pedido, lineas, destino);
  const intento = await ultimoIntento(orderId, modo);
  const estado = estadoPorIntento(intento);
  if (estado === "hecha") motivos.unshift("Este pedido ya se le pidió a New Bytes.");

  const avisos: string[] = [];
  let envios: Awaited<ReturnType<typeof cotizarDropshipping>>["opciones"] = [];
  let enviosSinDropshipping: typeof envios = [];
  let notaDeEnvios: string | null = null;
  let medios: Awaited<ReturnType<typeof mediosDePagoDeNewBytes>> = [];
  if (motivos.length === 0) {
    const direccion = direccionParaNewBytes(destino.direccion, destino.telefono);
    const cp = "direccion" in direccion ? direccion.direccion.codigoPostal : "";
    const items = lineas.map((l) => ({ productId: Number(l.id_del_mayorista), cantidad: l.cantidad }));
    const [cotizacion, leidos] = await Promise.allSettled([cotizarDropshipping(base, items, cp), mediosDePagoDeNewBytes(base)]);
    if (cotizacion.status === "fulfilled") {
      const repartidos = enviosParaElegir(cotizacion.value.opciones);
      envios = repartidos.elegibles;
      enviosSinDropshipping = repartidos.sinDropshipping;
      notaDeEnvios = repartidos.notaDeEntregar;
      if (envios.length === 0) motivos.push("New Bytes no ofrece envío con dropshipping a ese código postal para estos productos.");
      if (cotizacion.value.estimada) avisos.push("New Bytes marca la cotización del envío como estimada.");
    } else {
      motivos.push(cotizacion.reason instanceof Error ? cotizacion.reason.message : "No se pudo cotizar el envío en New Bytes.");
    }
    if (leidos.status === "fulfilled") {
      medios = leidos.value.filter((m) => !m.soloRetiro);
      if (medios.length === 0) motivos.push("New Bytes no ofrece medios de pago para una compra con envío.");
    } else {
      motivos.push(leidos.reason instanceof Error ? leidos.reason.message : "No se pudieron leer los medios de pago de New Bytes.");
    }
  }
  if (estado === "revisar") {
    avisos.push(
      intento?.action === "nb_compra_dudosa"
        ? "El último intento no terminó claro: puede que New Bytes haya tomado la compra. Revisá tus pedidos en nb.com.ar antes de repetirla."
        : "Hay un intento anterior sin resultado. Revisá tus pedidos en nb.com.ar antes de repetirla.",
    );
  }
  const motivoModo = motivoParaNoComprar(modo, base);
  const d = destino.direccion;
  return ok(res, {
    modo,
    puede_comprar: motivos.length === 0 && motivoModo === null,
    motivos: motivoModo && motivos.length === 0 ? [motivoModo] : motivos,
    avisos,
    hay_que_revisar: estado === "revisar",
    pedido: {
      id: pedido.id,
      order_number: pedido.order_number,
      comprador: pedido.comprador_nombre,
      en_el_local: destino.enElLocal,
      recibe: destino.nombre || null,
      direccion: [[d.calle, d.numero, d.piso].filter(Boolean).join(" "), d.localidad, d.provincia, d.codigo_postal ? `CP ${d.codigo_postal}` : null].filter(Boolean).join(", "),
      envio_cobrado: pedido.shipping_cost === null ? null : Number(pedido.shipping_cost),
      envio_cotizado: envioCotizadoAlVender(pedido),
    },
    lineas,
    envios,
    envios_sin_dropshipping: enviosSinDropshipping,
    nota_de_envios: notaDeEnvios,
    medios,
  });
}

async function comprarANewBytes(req: VercelRequest, res: VercelResponse) {
  if (req.method !== "POST") return methodNotAllowed(res, ["POST"]);
  const { admin, userId } = await quienPide(req);
  if (!admin) return fail(res, "Solo para administradores", 403);
  res.setHeader("Cache-Control", "no-store");
  const cuerpo = (req.body ?? {}) as { order_id?: unknown; envio_id?: unknown; medio_de_pago_id?: unknown; revisado?: unknown };
  const orderId = Number(cuerpo.order_id);
  const envioId = Number(cuerpo.envio_id);
  const medioId = Number(cuerpo.medio_de_pago_id);
  if (!Number.isInteger(orderId) || !Number.isInteger(envioId) || !Number.isInteger(medioId)) return fail(res, "Faltan el pedido, el envío o el medio de pago.");

  const modo = modoDeCompras();
  const base = baseDeCompras(modo);
  const motivoModo = motivoParaNoComprar(modo, base);
  if (motivoModo) return fail(res, motivoModo, 409);
  if (excedeLaTasa(`nb-comprar:${orderId}`, 2)) return fail(res, "Esperá un minuto antes de volver a intentar.", 429);

  const datos = await datosParaNewBytes(orderId);
  if (!datos) return fail(res, "No existe ese pedido.", 404);
  const { pedido, lineas } = datos;
  const destino = await destinoParaNewBytes(pedido);
  const motivos = impedimentos(pedido, lineas, destino);
  if (motivos.length) return fail(res, motivos[0], 409);
  const estado = estadoPorIntento(await ultimoIntento(orderId, modo));
  if (estado === "hecha") return fail(res, "Este pedido ya se le pidió a New Bytes.", 409);
  if (estado === "revisar" && cuerpo.revisado !== true) return fail(res, "Hay un intento anterior sin resultado claro. Revisá tus pedidos en nb.com.ar y confirmá que no salió antes de repetirla.", 409);

  const direccion = direccionParaNewBytes(destino.direccion, destino.telefono);
  if (!("direccion" in direccion)) return fail(res, "Faltan datos del envío.", 409);
  const items = lineas.map((l) => ({ productId: Number(l.id_del_mayorista), cantidad: l.cantidad }));
  const base_metadata = { modo, envio_id: envioId, medio_de_pago_id: medioId, items, ...(destino.enElLocal ? { en_el_local: true } : {}) };
  await registrarActividad(userId, "nb_compra_iniciada", String(orderId), base_metadata);
  try {
    const hecha = await comprarConDropshipping({
      base,
      items,
      direccion: direccion.direccion,
      comprador: { nombre: destino.nombre, email: destino.email },
      medioDePagoId: medioId,
      envioId,
      nota: `Teqo ${pedido.order_number}`,
    });
    await registrarActividad(userId, "nb_compra_hecha", String(orderId), {
      ...base_metadata,
      envio: hecha.envio,
      direccion_id: hecha.direccionId,
      respuesta: hecha.respuesta,
    });
    return ok(res, { resultado: "pedido", modo, envio: hecha.envio, respuesta: hecha.respuesta });
  } catch (e: unknown) {
    const mensaje = e instanceof Error ? e.message : "Error inesperado";
    const dudosa = e instanceof ErrorDeNewBytes && e.paso === "procesar la compra";
    await registrarActividad(userId, dudosa ? "nb_compra_dudosa" : "nb_compra_fallida", String(orderId), { ...base_metadata, error: mensaje });
    return fail(res, mensaje, dudosa ? 502 : 409);
  }
}
