import { waitUntil } from "@vercel/functions";

import { createMailerTransport, getDefaultFromEmail, registroDelEnvio, sanitizeHeaderText } from "./mailer.js";
import {
  compraVencidaHTML,
  faltaPagarHTML,
  listaParaRetirarHTML,
  opinionOcultaHTML,
  opinionRespondidaHTML,
  pagoAcreditadoHTML,
  pedidoCanceladoHTML,
  pedidoEntregadoHTML,
  pedidoEnviadoHTML,
  pedidoReintegradoHTML,
  pedirOpinionHTML,
  seguimientoCargadoHTML,
} from "./plantillas.js";
import { esFecha, hoyEnArgentina } from "./preventa.js";
import { retiroDelPedido } from "./retiro.js";
import { getSupabaseAdmin } from "./supabaseServer.js";
import { esCobroEnLinea, NOMBRE_DEL_PROVEEDOR, nombreDelMedio, proveedorDelMedio } from "./medios.js";

/**
 * Avisos al comprador de la tienda por cada paso del pedido. Cada aviso se anota en
 * avisos_al_comprador antes de salir: el mismo aviso no se manda dos veces, salvo que el panel
 * pida reenviarlo. Nunca tira: devuelve si el mail salió y, si no, por qué.
 *
 * Los pasos que marca el panel (pago confirmado, enviada, entregada, cancelada, reintegrada) no esperan al servidor
 * de correo: el aviso sale después de responder (avisarDespues) y el panel pregunta a los pocos segundos cómo terminó
 * (estadoDelMail). La anotación guarda `confirmado_en` cuando el servidor de correo aceptó el mail.
 */

export type TipoDeAviso =
  | "pago_acreditado"
  | "seguimiento"
  | "enviado"
  | "entregado"
  | "cancelado"
  | "reintegrado"
  | "falta_pagar"
  | "vencida"
  | "opinion"
  | "opinion_respondida"
  | "opinion_oculta";

/** Los recordatorios de una compra sin pagar, con el estado en que tiene que seguir la compra para que salgan. */
export const ESTADO_DEL_RECORDATORIO = { falta_pagar: "pendiente_pago", vencida: "vencido" } as const;
export type TipoDeRecordatorio = keyof typeof ESTADO_DEL_RECORDATORIO;
export const esRecordatorio = (tipo: string): tipo is TipoDeRecordatorio => Object.prototype.hasOwnProperty.call(ESTADO_DEL_RECORDATORIO, tipo);

/** Por qué no se manda un recordatorio (recordatorio_freno, en la base), dicho para el panel. */
const MOTIVO_DEL_FRENO: Record<string, string> = {
  pago_en_curso: "Hay un pago en proceso: esperá a que se resuelva antes de escribirle.",
  compro_otra: "Esa persona ya pagó otra compra.",
  por_vencer: "El plazo para pagar está por vencer: esperá unos minutos y mandale el de compra vencida.",
  sin_stock: "Ninguno de los productos de esa compra se puede comprar ahora.",
};

/** Por qué no se pide la opinión de una compra (opinion_freno, en la base, migración 158), dicho para el panel. */
const MOTIVO_DEL_FRENO_DE_OPINION: Record<string, string> = {
  no_entregada: "La compra todavía no figura como entregada.",
  sin_email: "La compra no tiene email.",
  reintegrada: "La compra se reintegró.",
  arrepentimiento: "La compra tiene un pedido de arrepentimiento.",
  frenado: "Esa persona pidió no recibir más pedidos de opinión.",
};

/** Cómo sigue "No la publicamos porque…" en el mail de una opinión oculta, según el motivo que eligió el panel. */
const TEXTO_DEL_MOTIVO_DE_OCULTAR: Record<string, string> = {
  insultos: "tiene palabras que no publicamos",
  datos_personales: "tiene datos personales",
  enlaces: "tiene enlaces",
  otro: "no cumple con cómo publicamos las opiniones",
};

/** Cuántos productos van con estrellas en el mail que pide la opinión; los demás se califican en el formulario. */
const PRODUCTOS_EN_EL_PEDIDO_DE_OPINION = 5;

/** Lo que pasó con un aviso. El panel lo muestra cuando el aviso se pidió a mano. */
export type ResultadoDelAviso = { enviado: true } | { enviado: false; motivo: string };

/** Cómo terminó un aviso que salió después de responder. */
export type EstadoDelMail = "enviado" | "saliendo" | "fallo";

export interface ExtraDelAviso {
  motivo?: string | null;
  /** Lo reintegrado, para el aviso de reintegro. Sin dato, el total de la compra. */
  monto?: number;
  /** Pedido a mano desde el panel: sale aunque ya se haya mandado. */
  reenviar?: boolean;
  /**
   * Se intenta una sola vez: si falla, la anotación queda (sin confirmar) y no se vuelve a mandar solo. Para los
   * recordatorios automáticos, que se revisan cada 15 minutos: un servidor de correo que acepta el mail pero tarda en
   * contestar haría que el comprador lo reciba muchas veces.
   */
  unSoloIntento?: boolean;
  /** La opinión de esa compra de la que se avisa: para la respuesta de Teqo y para la opinión no publicada. */
  opinionId?: number;
}

/** Lo máximo que puede tardar un mail en salir antes de darlo por perdido: los topes del servidor de correo suman menos. */
const TOPE_SALIENDO_MS = 45_000;

interface PedidoParaAvisar {
  id: number;
  order_number: string;
  status: string;
  origen: string;
  total: number;
  comprador_email: string | null;
  comprador_nombre: string | null;
  token_acceso: string | null;
  tracking_number: string | null;
  shipping_provider: string | null;
  envio_demora_dias_min: number | null;
  envio_demora_dias_max: number | null;
  /** Si la compra lleva productos en preventa: desde qué fecha se despacha. */
  preventa_fecha: string | null;
  pagado_en: string | null;
  shipping_transport: string | null;
  envio_seguimiento_url: string | null;
  envio_detalle: { opcion?: string; sucursal?: string | null; retiro?: unknown } | null;
  payment_method: string | null;
  shipping_address: string | null;
  created_at: string;
  products: Array<{ name?: string; quantity?: number }> | null;
}

const lineasDe = (pedido: PedidoParaAvisar): Array<{ nombre: string; cantidad: number }> =>
  (Array.isArray(pedido.products) ? pedido.products : []).map((l) => ({ nombre: l.name ?? "Producto", cantidad: Number(l.quantity ?? 1) }));

const ASUNTOS: Record<TipoDeAviso, string> = {
  pago_acreditado: "Pago acreditado de tu compra {numero}",
  seguimiento: "Seguimiento de tu compra {numero}",
  enviado: "Tu compra {numero} está en camino",
  entregado: "Entregamos tu compra {numero}",
  cancelado: "Tu compra {numero} quedó cancelada",
  reintegrado: "Reintegro de tu compra {numero}",
  falta_pagar: "Falta el pago de tu compra {numero}",
  vencida: "Venció el plazo para pagar tu compra {numero}",
  opinion: "¿Cómo te fue con tu compra {numero}?",
  opinion_respondida: "Te respondimos tu opinión sobre la compra {numero}",
  opinion_oculta: "Sobre tu opinión de la compra {numero}",
};

/**
 * Con retiro en el local, dos pasos se llaman distinto: "enviado" es el aviso de pedido preparado y listo, y
 * "entregado", que la compra se retiró. El tipo de aviso que se anota es el mismo.
 */
const ASUNTOS_CON_RETIRO: Partial<Record<TipoDeAviso, string>> = {
  enviado: "Tu compra {numero} está lista para retirar",
  entregado: "Retiraste tu compra {numero}",
};

export function sitioPublico(): string {
  return (process.env.VITE_SITE_URL?.trim() || process.env.API_ALLOWED_ORIGIN?.split(",")[0]?.trim() || "").replace(/\/$/, "");
}

function textoDeDemora(min: number | null, max: number | null): string | null {
  if (min === null || max === null) return null;
  if (min === max) return `Llega en ${min} ${min === 1 ? "día hábil" : "días hábiles"} desde el despacho.`;
  return `Llega en ${min} a ${max} días hábiles desde el despacho.`;
}

/** Los transportes que se cargan a mano en el panel (orders.shipping_provider) que tienen un nombre para mostrar. */
const NOMBRE_DEL_TRANSPORTE: Record<string, string> = { andreani: "Andreani", oca: "OCA", entregar: "Entregar" };

/**
 * El transporte que ve el comprador. Con Zipnova (o sin nada cargado), el nombre está en shipping_transport,
 * que al comprar guarda el de la cotización. Si el envío se cargó a mano en el panel vale ese: "otro" y
 * "propio" no nombran a nadie, y el de la cotización ya no corresponde.
 */
function transporteDe(pedido: PedidoParaAvisar): string | null {
  const cargado = pedido.shipping_provider?.trim().toLowerCase();
  if (!cargado || cargado === "zipnova") return pedido.shipping_transport ?? null;
  return NOMBRE_DEL_TRANSPORTE[cargado] ?? null;
}

const sucursalDe = (pedido: PedidoParaAvisar): string | null => (pedido.envio_detalle?.opcion === "sucursal" ? (pedido.envio_detalle.sucursal ?? null) : null);

export const esTipoDeAviso = (valor: string): valor is TipoDeAviso => Object.prototype.hasOwnProperty.call(ASUNTOS, valor);

/**
 * Los productos de una compra, sin servicios ni repetidos y en el orden en que se cargaron, con el nombre con que se
 * vendieron (order_items.name). Sale de order_items y no de orders.products, que trae costos.
 */
export async function productosDeLaCompra(orderId: number): Promise<Array<{ id: number; nombre: string }>> {
  const { data, error } = await getSupabaseAdmin()
    .from("order_items")
    .select("product_id, name")
    .eq("order_id", orderId)
    .not("product_id", "is", null)
    .order("id", { ascending: true });
  if (error) throw new Error(error.message);
  const lineas = ((data ?? []) as Array<{ product_id: number | null; name: string | null }>)
    .map((l) => ({ id: Number(l.product_id), nombre: (l.name ?? "").trim() || "Producto" }))
    .filter((l) => Number.isInteger(l.id) && l.id > 0);
  return lineas.filter((l, indice) => lineas.findIndex((otra) => otra.id === l.id) === indice);
}

/** El token del enlace para opinar sobre una compra: uno por compra, lo genera la base la primera vez. */
export async function tokenParaOpinar(orderId: number): Promise<string> {
  const supabase = getSupabaseAdmin();
  const { error } = await supabase.from("opiniones_pedidas").upsert({ order_id: orderId }, { onConflict: "order_id", ignoreDuplicates: true });
  if (error) throw new Error(error.message);
  const { data, error: errorAlLeer } = await supabase.from("opiniones_pedidas").select("token").eq("order_id", orderId).maybeSingle();
  if (errorAlLeer) throw new Error(errorAlLeer.message);
  const token = (data as { token: string } | null)?.token ?? "";
  if (!/^[0-9a-f]{48}$/.test(token)) throw new Error("No se pudo preparar el enlace para opinar.");
  return token;
}

interface OpinionParaAvisar {
  product_id: number | null;
  producto_nombre: string | null;
  estado: string;
  motivo: string | null;
  respuesta: string | null;
}

/** La opinión, solo si es de esa compra: un id de otra compra no le manda a nadie un mail ajeno. */
async function leerOpinionParaAvisar(opinionId: number, orderId: number): Promise<OpinionParaAvisar | null> {
  const { data, error } = await getSupabaseAdmin()
    .from("opiniones")
    .select("product_id, producto_nombre, estado, motivo, respuesta")
    .eq("id", opinionId)
    .eq("order_id", orderId)
    .maybeSingle();
  if (error) throw new Error(error.message);
  return data as OpinionParaAvisar | null;
}

/**
 * Dónde se ve publicada una opinión: en la ficha del producto, si sigue publicado, o en las opiniones de la tienda.
 * Un producto que ya no está en la tienda no tiene dónde mostrarla: va a las opiniones de la tienda.
 */
async function enlaceDeLaOpinion(base: string, productId: number | null): Promise<string> {
  if (productId === null) return `${base}/opiniones`;
  const { data, error } = await getSupabaseAdmin().from("tienda_productos").select("slug, categoria_slug").eq("id", productId).maybeSingle();
  if (error) throw new Error(error.message);
  const producto = data as { slug: string | null; categoria_slug: string | null } | null;
  return producto?.slug ? `${base}/${producto.categoria_slug || "productos"}/${producto.slug}#opiniones` : `${base}/opiniones`;
}

/** De qué es la opinión, para el mail: null si es sobre la tienda. */
const sobreDeLaOpinion = (opinion: OpinionParaAvisar): string | null =>
  opinion.product_id === null ? null : opinion.producto_nombre?.trim() || "el producto que compraste";

/**
 * Manda el aviso después de responder: quien lo pide no espera al servidor de correo, que tarda varios segundos.
 * avisarAlComprador nunca tira, así que no queda una promesa rechazada sin atender.
 */
export function avisarDespues(orderId: number, tipo: TipoDeAviso, extra: ExtraDelAviso = {}): void {
  waitUntil(avisarAlComprador(orderId, tipo, extra));
}

/** Cómo terminó un aviso que salió después de responder. Lo pregunta el panel a los pocos segundos. */
export async function estadoDelMail(orderId: number, tipo: TipoDeAviso): Promise<EstadoDelMail> {
  const { data, error } = await getSupabaseAdmin().from("avisos_al_comprador").select("enviado_en, confirmado_en").eq("order_id", orderId).eq("tipo", tipo).maybeSingle();
  if (error) throw new Error(error.message);
  const fila = data as { enviado_en: string; confirmado_en: string | null } | null;
  // Sin anotación: el mail no salió (la anotación se borra cuando falla) o no había a quién mandárselo.
  if (!fila) return "fallo";
  if (fila.confirmado_en) return "enviado";
  return Date.now() - new Date(fila.enviado_en).getTime() < TOPE_SALIENDO_MS ? "saliendo" : "fallo";
}

export async function avisarAlComprador(orderId: number, tipo: TipoDeAviso, extra: ExtraDelAviso = {}): Promise<ResultadoDelAviso> {
  try {
    const supabase = getSupabaseAdmin();
    const { data } = await supabase
      .from("orders")
      .select("id, order_number, status, origen, total, comprador_email, comprador_nombre, token_acceso, tracking_number, shipping_provider, envio_demora_dias_min, envio_demora_dias_max, preventa_fecha, pagado_en, shipping_transport, envio_seguimiento_url, envio_detalle, payment_method, shipping_address, created_at, products")
      .eq("id", orderId)
      .maybeSingle();
    const pedido = data as PedidoParaAvisar | null;
    if (!pedido || pedido.origen !== "tienda") return { enviado: false, motivo: "No es una compra de la tienda." };
    if (!pedido.comprador_email) return { enviado: false, motivo: "La compra no tiene el email del comprador." };
    const seguimiento = pedido.tracking_number?.trim() ?? "";
    if (tipo === "seguimiento" && !seguimiento) return { enviado: false, motivo: "Falta el número de seguimiento." };

    // Entre que se decidió mandarlo y ahora la compra pudo pagarse o vencer: ese recordatorio ya no corresponde.
    if (esRecordatorio(tipo)) {
      if (pedido.status !== ESTADO_DEL_RECORDATORIO[tipo]) return { enviado: false, motivo: "La compra cambió de estado: actualizá la pantalla." };
      const { data: freno, error: errorDelFreno } = await supabase.rpc("recordatorio_freno", { p_order_id: pedido.id });
      if (errorDelFreno) throw new Error(errorDelFreno.message);
      if (typeof freno === "string") return { enviado: false, motivo: MOTIVO_DEL_FRENO[freno] ?? "Ese recordatorio no corresponde ahora." };
    }

    // Lo que necesitan los avisos de opiniones se prepara antes de anotarlos: si algo falla o ya no corresponde, el
    // aviso no queda anotado y se puede volver a intentar.
    let paraOpinar: { token: string; productos: Array<{ id: number; nombre: string }> } | null = null;
    let opinion: { leida: OpinionParaAvisar; enlace: string } | null = null;
    if (tipo === "opinion") {
      // Entre que la base lo eligió y ahora la compra pudo reintegrarse, tener un arrepentimiento o la persona pudo
      // pedir que no le escribamos más.
      const { data: freno, error: errorDelFreno } = await supabase.rpc("opinion_freno", { p_order_id: pedido.id });
      if (errorDelFreno) throw new Error(errorDelFreno.message);
      if (typeof freno === "string") return { enviado: false, motivo: MOTIVO_DEL_FRENO_DE_OPINION[freno] ?? "Ese pedido de opinión no corresponde ahora." };
      paraOpinar = { token: await tokenParaOpinar(pedido.id), productos: await productosDeLaCompra(pedido.id) };
    } else if (tipo === "opinion_respondida" || tipo === "opinion_oculta") {
      if (!extra.opinionId) return { enviado: false, motivo: "Falta la opinión." };
      const leida = await leerOpinionParaAvisar(extra.opinionId, pedido.id);
      if (!leida) return { enviado: false, motivo: "No encontramos esa opinión." };
      // El aviso sale después de responder: si en el medio el panel la volvió a cambiar, ya no corresponde.
      if (tipo === "opinion_respondida" && (leida.estado !== "publicada" || !leida.respuesta)) {
        return { enviado: false, motivo: "La opinión no está publicada con una respuesta." };
      }
      if (tipo === "opinion_oculta" && leida.estado !== "oculta") return { enviado: false, motivo: "La opinión ya no está oculta." };
      opinion = { leida, enlace: tipo === "opinion_respondida" ? await enlaceDeLaOpinion(sitioPublico(), leida.product_id) : "" };
    }

    // Reenvío pedido desde el panel: se saca la anotación anterior para que el mismo aviso pueda salir otra vez.
    if (extra.reenviar) await supabase.from("avisos_al_comprador").delete().eq("order_id", pedido.id).eq("tipo", tipo);
    const { error: errorAnotacion } = await supabase.from("avisos_al_comprador").insert({ order_id: pedido.id, tipo, email: pedido.comprador_email });
    // Ya se mandó (índice único) o no se pudo anotar: no se manda.
    if (errorAnotacion) return { enviado: false, motivo: "Ese aviso ya se había mandado." };

    const base = sitioPublico();
    const enlace = `${base}/compra/${pedido.id}?t=${pedido.token_acceso ?? ""}`;
    const nombre = pedido.comprador_nombre ?? "";
    const demora = textoDeDemora(pedido.envio_demora_dias_min, pedido.envio_demora_dias_max);
    // Con retiro en el local: dónde y cuándo se retira, tal como quedó guardado en el pedido.
    const retiro = retiroDelPedido(pedido.envio_detalle);
    let html: string;
    switch (tipo) {
      case "pago_acreditado":
        // La fecha de la preventa va solo si todavía no llegó: después, la compra se prepara como cualquier otra.
        html = pagoAcreditadoHTML({
          numero: pedido.order_number,
          nombre,
          total: Number(pedido.total),
          demora,
          enlace,
          preventaFecha: esFecha(pedido.preventa_fecha) && pedido.preventa_fecha >= hoyEnArgentina() ? pedido.preventa_fecha : null,
          retiro,
        });
        break;
      case "seguimiento":
        html = seguimientoCargadoHTML({
          numero: pedido.order_number,
          nombre,
          transporte: transporteDe(pedido),
          seguimiento,
          enlace,
          enlaceSeguimiento: pedido.envio_seguimiento_url,
          sucursal: sucursalDe(pedido),
        });
        break;
      case "enviado":
        if (retiro) {
          html = listaParaRetirarHTML({ numero: pedido.order_number, nombre, retiro, enlace });
          break;
        }
        html = pedidoEnviadoHTML({
          numero: pedido.order_number,
          nombre,
          transporte: transporteDe(pedido),
          seguimiento: pedido.tracking_number,
          demora,
          enlace,
          enlaceSeguimiento: pedido.envio_seguimiento_url,
          sucursal: sucursalDe(pedido),
        });
        break;
      case "entregado": {
        // El cupón para la próxima compra lo emite cambiarEstadoDeLaTienda antes de este aviso (si está activo).
        const { data: cupon } = await supabase
          .from("coupons")
          .select("code, discount_type, discount_value, min_purchase, max_discount, expires_at")
          .eq("origen_order_id", pedido.id)
          .maybeSingle();
        const c = cupon as {
          code: string;
          discount_type: "percentage" | "fixed";
          discount_value: number;
          min_purchase: number | null;
          max_discount: number | null;
          expires_at: string | null;
        } | null;
        // Los puntos los acredita la base al pasar a entregado, antes de este aviso.
        const { data: movimientos } = await supabase
          .from("puntos_movimientos")
          .select("puntos, disponible_desde")
          .eq("order_id", pedido.id)
          .in("tipo", ["compra", "bono"]);
        const listaDePuntos = (movimientos ?? []) as Array<{ puntos: number; disponible_desde: string }>;
        const sumados = listaDePuntos.reduce((suma, m) => suma + Number(m.puntos), 0);
        html = pedidoEntregadoHTML({
          numero: pedido.order_number,
          nombre,
          enlace,
          enlaceArrepentimiento: `${base}/arrepentimiento?compra=${encodeURIComponent(pedido.order_number)}`,
          cupon: c
            ? {
                codigo: c.code,
                tipo: c.discount_type,
                valor: Number(c.discount_value),
                minimo: c.min_purchase === null ? null : Number(c.min_purchase),
                tope: c.max_discount === null ? null : Number(c.max_discount),
                venceEn: c.expires_at,
              }
            : null,
          email: pedido.comprador_email ?? undefined,
          enlaceCuenta: `${base}/cuenta?cupon=${c ? encodeURIComponent(c.code) : ""}`,
          puntos: sumados > 0 ? { cantidad: sumados, desde: listaDePuntos[0]?.disponible_desde ?? null, enlace: `${base}/cuenta?seccion=puntos` } : null,
          retirada: retiro !== null,
        });
        break;
      }
      case "cancelado":
        html = pedidoCanceladoHTML({ numero: pedido.order_number, nombre, motivo: extra.motivo ?? null, pagado: Boolean(pedido.pagado_en), enlace });
        break;
      case "reintegrado":
        html = pedidoReintegradoHTML({
          numero: pedido.order_number,
          nombre,
          motivo: extra.motivo ?? null,
          monto: new Intl.NumberFormat("es-AR", { style: "currency", currency: "ARS", maximumFractionDigits: 0 }).format(Number(extra.monto ?? pedido.total)),
          // Quién devolvió la plata: el proveedor que cobró (Mercado Pago, Mobbex u Openpay); nulo, por transferencia.
          pagadoCon: esCobroEnLinea(pedido.payment_method) ? NOMBRE_DEL_PROVEEDOR[proveedorDelMedio(pedido.payment_method) ?? "mercadopago"] : null,
          cancelada: pedido.status === "reintegrado" || pedido.status === "cancelado",
          enlace,
        });
        break;
      case "falta_pagar": {
        const { data: venceEn } = await supabase.rpc("tienda_vence_en", { p_medio: pedido.payment_method, p_creado_en: pedido.created_at });
        html = faltaPagarHTML({
          numero: pedido.order_number,
          nombre,
          total: Number(pedido.total),
          medioPago: pedido.payment_method,
          venceEn: typeof venceEn === "string" ? new Date(venceEn) : null,
          lineas: lineasDe(pedido),
          enlace,
        });
        break;
      }
      case "vencida":
        html = compraVencidaHTML({ numero: pedido.order_number, nombre, lineas: lineasDe(pedido), enlace });
        break;
      case "opinion": {
        if (!paraOpinar) throw new Error("Falta preparar el pedido de opinión.");
        // En el enlace va el token de la opinión y no el de la compra (token_acceso): con este solo se puede opinar.
        const enlaceParaOpinar = `${base}/opinar?t=${paraOpinar.token}`;
        html = pedirOpinionHTML({
          nombre: pedido.comprador_nombre,
          numero: pedido.order_number,
          enlace: enlaceParaOpinar,
          productos: paraOpinar.productos.slice(0, PRODUCTOS_EN_EL_PEDIDO_DE_OPINION),
          masProductos: Math.max(0, paraOpinar.productos.length - PRODUCTOS_EN_EL_PEDIDO_DE_OPINION),
          enlaceParaFrenar: `${enlaceParaOpinar}&frenar=1`,
        });
        break;
      }
      case "opinion_respondida": {
        const respuesta = opinion?.leida.respuesta;
        if (!opinion || !respuesta) throw new Error("Falta la respuesta de la opinión.");
        html = opinionRespondidaHTML({
          nombre: pedido.comprador_nombre,
          numero: pedido.order_number,
          sobre: sobreDeLaOpinion(opinion.leida),
          respuesta,
          enlace: opinion.enlace,
        });
        break;
      }
      case "opinion_oculta":
        if (!opinion) throw new Error("Falta la opinión.");
        html = opinionOcultaHTML({
          nombre: pedido.comprador_nombre,
          numero: pedido.order_number,
          sobre: sobreDeLaOpinion(opinion.leida),
          motivo: TEXTO_DEL_MOTIVO_DE_OCULTAR[opinion.leida.motivo ?? "otro"] ?? TEXTO_DEL_MOTIVO_DE_OCULTAR.otro,
        });
        break;
    }
    try {
      const transporte = createMailerTransport();
      const enviado = await transporte.sendMail({
        from: `"Teqo" <${getDefaultFromEmail()}>`,
        to: pedido.comprador_email,
        subject: sanitizeHeaderText(((retiro && ASUNTOS_CON_RETIRO[tipo]) || ASUNTOS[tipo]).replace("{numero}", pedido.order_number), "Novedades de tu compra"),
        html,
      });
      console.info("[avisos]", tipo, pedido.order_number, registroDelEnvio(enviado));
    } catch (e: unknown) {
      // No salió: se borra la anotación para que el mismo aviso se pueda volver a mandar.
      if (!extra.unSoloIntento) await supabase.from("avisos_al_comprador").delete().eq("order_id", pedido.id).eq("tipo", tipo);
      throw e;
    }
    // El servidor de correo lo aceptó: el panel, que no esperó, lo lee de acá.
    await supabase.from("avisos_al_comprador").update({ confirmado_en: new Date().toISOString() }).eq("order_id", pedido.id).eq("tipo", tipo);
    // El aviso al admin es para preparar la compra: en un reenvío al comprador no hace falta.
    if (tipo === "pago_acreditado" && !extra.reenviar) await avisarAlAdmin(pedido, base);
    return { enviado: true };
  } catch (e: unknown) {
    console.error("[avisos]", tipo, orderId, e instanceof Error ? e.message : e);
    return { enviado: false, motivo: "No se pudo mandar el mail. Probá de nuevo en un rato." };
  }
}


/** Al admin, cuando se acredita el pago de una compra de la tienda: hay que prepararla. Nunca tira. */
async function avisarAlAdmin(pedido: PedidoParaAvisar, base: string): Promise<void> {
  try {
    const pesos = new Intl.NumberFormat("es-AR", { style: "currency", currency: "ARS", maximumFractionDigits: 0 }).format(Number(pedido.total));
    const medio = nombreDelMedio(pedido.payment_method);
    await createMailerTransport().sendMail({
      from: `"Teqo" <${getDefaultFromEmail()}>`,
      to: process.env.ADMIN_EMAIL?.trim() || getDefaultFromEmail(),
      subject: sanitizeHeaderText(`Pago acreditado: ${pedido.order_number} por ${pesos}`, "Pago acreditado"),
      text: [
        `Se acreditó el pago de la compra ${pedido.order_number}: ${pesos} con ${medio}.`,
        "",
        `Comprador: ${pedido.comprador_nombre ?? "sin nombre"} (${pedido.comprador_email ?? "sin email"})`,
        retiroDelPedido(pedido.envio_detalle)
          ? "Entrega: retira en el local. Cuando esté preparada, marcala como lista para retirar en el panel: ahí le llega el aviso al comprador."
          : `Envío: ${pedido.shipping_address ?? "sin dirección"}`,
        "",
        `La ves en el panel, en Pedidos: ${base}/admin`,
        "Ahí están el proveedor, los costos y la ganancia de la compra.",
      ].join("\n"),
    });
  } catch (e: unknown) {
    console.error("[avisos] admin", pedido.id, e instanceof Error ? e.message : e);
  }
}

/**
 * Al admin, cuando quien compró carga el comprobante de su transferencia: hay que revisarlo y, si la plata entró,
 * confirmar el pago en el panel. La compra sigue pendiente hasta entonces. Nunca tira.
 */
export async function avisarAlAdminDelComprobante(pedido: {
  id: number;
  order_number: string;
  total: number;
  comprador_nombre: string | null;
  comprador_email: string | null;
}): Promise<void> {
  try {
    const pesos = new Intl.NumberFormat("es-AR", { style: "currency", currency: "ARS", maximumFractionDigits: 0 }).format(Number(pedido.total));
    await createMailerTransport().sendMail({
      from: `"Teqo" <${getDefaultFromEmail()}>`,
      to: process.env.ADMIN_EMAIL?.trim() || getDefaultFromEmail(),
      subject: sanitizeHeaderText(`Comprobante para revisar: ${pedido.order_number} por ${pesos}`, "Comprobante para revisar"),
      text: [
        `Cargaron el comprobante de transferencia de la compra ${pedido.order_number}, por ${pesos}.`,
        "",
        `Comprador: ${pedido.comprador_nombre ?? "sin nombre"} (${pedido.comprador_email ?? "sin email"})`,
        "",
        `Lo ves en el panel, en Pedidos, dentro del resumen de la compra: ${sitioPublico()}/admin`,
        "Si la plata entró a la cuenta, marcá la compra como pagada ahí mismo. Hasta entonces sigue pendiente de pago.",
      ].join("\n"),
    });
  } catch (e: unknown) {
    console.error("[avisos] comprobante", pedido.id, e instanceof Error ? e.message : e);
  }
}
