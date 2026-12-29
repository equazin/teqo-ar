import type { VercelRequest, VercelResponse } from "@vercel/node";
import { fail, methodNotAllowed, ok, parsePagination } from "../_shared/http.js";
import { getRoleFromRequest, ensureWriteRole } from "../_shared/roles.js";
import { createOrderSchema, updateOrderSchema, ORDER_STATUSES, type OrderStatus } from "../_shared/schemas.js";
import { getSupabaseClient, getSupabaseAdmin } from "../_shared/supabaseServer.js";
import { notifyOrderStatusChange } from "../_shared/notifications.js";
import { avisarAlComprador, avisarDespues, type ResultadoDelAviso, type TipoDeAviso } from "../_shared/avisos.js";
import { datosDelEnvioCargadoAMano, SEGUIMIENTO_EN_BLANCO } from "../_shared/andreani.js";
import {
  CLAVE_DE_RETIRO,
  MENSAJE_FALTAN_DATOS_DEL_RETIRO,
  MENSAJE_SE_COMPRO_CON_RETIRO,
  detalleConRetiroAlDia,
  detalleQuePasaARetiro,
  envioAntesDelRetiro,
  leerDatosDelRetiro,
  retiroCompleto,
  retiroDelPedido,
  textoDeDondeSeRetira,
} from "../_shared/retiro.js";
import type { ApiRole } from "../_shared/roles.js";

/**
 * Pedidos. Los de la tienda (origen = 'tienda') siguen su propio flujo:
 *   pendiente_pago → pagado → preparando → enviado → entregado, más cancelado, reintegrado y vencido.
 * "pagado" nunca se pone desde acá: solo lo ponen el aviso firmado de Mercado Pago y la confirmación
 * manual de una transferencia (api/pagos.ts). Al enviar se descuenta el stock; al cancelar se libera.
 * De pagado se puede pasar directo a enviado: lo que despacha el mayorista no se prepara acá.
 * Con retiro en el local (api/_shared/retiro.ts) los mismos pasos quieren decir otra cosa: "enviado" es lista para
 * retirar (ahí sale el aviso de pedido preparado y listo) y "entregado", retirada.
 * Los pedidos mayoristas heredados conservan el flujo de Bartez.
 */

const ESTADOS_DE_LA_TIENDA = ["pendiente_pago", "pagado", "preparando", "enviado", "entregado", "cancelado", "reintegrado", "vencido"] as const;
type EstadoDeLaTienda = (typeof ESTADOS_DE_LA_TIENDA)[number];

const FLUJO_DE_LA_TIENDA: Record<EstadoDeLaTienda, EstadoDeLaTienda[]> = {
  pendiente_pago: ["cancelado"],
  pagado: ["preparando", "enviado", "cancelado"],
  preparando: ["enviado", "cancelado"],
  enviado: ["entregado"],
  entregado: [],
  cancelado: [],
  reintegrado: [],
  vencido: ["cancelado"],
};

// Transitions each role is allowed to trigger (pedidos mayoristas heredados y pasos de la tienda)
const ALLOWED_TRANSITIONS: Record<ApiRole, OrderStatus[]> = {
  admin:     [...ORDER_STATUSES],
  vendedor:  ["confirmed", "preparing", "picked", "shipped", "delivered", "rejected", "preparando", "enviado", "entregado"],
  sales:     ["confirmed", "preparing", "picked", "shipped", "delivered", "rejected", "preparando", "enviado", "entregado"],
  cliente:   ["cancelled"],
  client:    ["cancelled"],
  anonymous: [],
};

const esDeLaTienda = (estado: string): estado is EstadoDeLaTienda => (ESTADOS_DE_LA_TIENDA as readonly string[]).includes(estado);

/**
 * El mail que el panel puede reenviar según el estado de la compra. Pendiente de pago y vencido no tienen uno:
 * el de "compra recibida" sale del checkout con el detalle del carrito.
 */
const AVISO_DEL_ESTADO: Partial<Record<EstadoDeLaTienda, TipoDeAviso>> = {
  pagado: "pago_acreditado",
  preparando: "pago_acreditado",
  enviado: "enviado",
  entregado: "entregado",
  cancelado: "cancelado",
  reintegrado: "reintegrado",
};

export default async function handler(req: VercelRequest, res: VercelResponse) {
  if (req.method === "GET")   return listOrders(req, res);
  if (req.method === "POST")  return createOrder(req, res);
  if (req.method === "PATCH") return updateOrder(req, res);
  return methodNotAllowed(res, ["GET", "POST", "PATCH"]);
}

async function listOrders(req: VercelRequest, res: VercelResponse) {
  try {
    const supabase = getSupabaseClient(req);
    const { limit, offset } = parsePagination(req);
    const clientId = req.query.client_id ? String(req.query.client_id) : undefined;
    const status = req.query.status ? String(req.query.status) : undefined;

    let query = supabase
      .from("orders")
      .select("*")
      .order("created_at", { ascending: false })
      .range(offset, offset + limit - 1);

    if (clientId) query = query.eq("client_id", clientId);
    if (status) query = query.eq("status", status);

    const { data, error } = await query;
    if (error) return fail(res, error.message, 500);
    return ok(res, data ?? []);
  } catch (error) {
    return fail(res, (error as Error).message, 500);
  }
}

async function createOrder(req: VercelRequest, res: VercelResponse) {
  try {
    const supabase = getSupabaseClient(req);
    if (!(await ensureWriteRole(req, res, supabase))) return;

    const parsed = createOrderSchema.safeParse(req.body ?? {});
    if (!parsed.success) {
      return fail(res, "Invalid order payload", 400, parsed.error.flatten());
    }

    const body = parsed.data;
    const payload = {
      client_id: body.client_id,
      products: body.products,
      total: body.total,
      status: body.status ?? "pending",
      order_number: body.order_number ?? null,
      numero_remito: body.numero_remito ?? null,
    };

    const { data, error } = await supabase
      .from("orders")
      .insert(payload)
      .select("*")
      .single();

    if (error) return fail(res, error.message, 500);
    return ok(res, data, 201);
  } catch (error) {
    return fail(res, (error as Error).message, 500);
  }
}

/** Una fecha válida que no está en el futuro, o null. */
function fechaYaPasada(valor: unknown): string | null {
  if (typeof valor !== "string") return null;
  const fecha = new Date(valor);
  const tiempo = fecha.getTime();
  return Number.isNaN(tiempo) || tiempo > Date.now() + 60_000 ? null : fecha.toISOString();
}

/**
 * El detalle de una compra con retiro en el local, con la dirección y el horario que el panel tiene cargados hoy.
 * Nulo si la compra no es con retiro o no hay nada que actualizar. Nunca tira: el paso sigue con lo guardado.
 */
async function detalleDelRetiroAlDia(admin: ReturnType<typeof getSupabaseAdmin>, orderId: number): Promise<Record<string, unknown> | null> {
  try {
    const { data: pedido } = await admin.from("orders").select("envio_detalle").eq("id", orderId).maybeSingle();
    const detalle = (pedido as { envio_detalle?: unknown } | null)?.envio_detalle;
    if (!retiroDelPedido(detalle)) return null;
    const { data: configuracion } = await admin.from("tienda_configuracion").select("valor").eq("clave", CLAVE_DE_RETIRO).maybeSingle();
    return detalleConRetiroAlDia(detalle, (configuracion as { valor?: unknown } | null)?.valor);
  } catch (e: unknown) {
    console.error("[orders] No se pudo actualizar el retiro de la compra:", orderId, e instanceof Error ? e.message : e);
    return null;
  }
}

export interface PedidoActual {
  id: number;
  client_id: string | null;
  status: string;
  origen: string | null;
  pagado_en: string | null;
}

/**
 * También lo usan los avisos de Zipnova (api/_tienda/envios.ts) para pasar un pedido a enviado o entregado, y el
 * seguimiento de Andreani (api/_tienda/andreani.ts) para pasarlo a entregado.
 * Con `sinAviso` el cambio a enviado o entregado no le manda el mail al comprador (el panel lo pide cuando se
 * destilda "Notificar al cliente"). `aviso` cuenta qué pasó con el mail, cuando el cambio manda uno.
 * Con `avisoDespues` (el panel) el mail sale después de responder, para no esperar al servidor de correo:
 * `mailSaliendo` dice cuál quedó saliendo y el panel pregunta después cómo terminó.
 */
export async function cambiarEstadoDeLaTienda(
  pedido: PedidoActual,
  nuevo: EstadoDeLaTienda,
  resto: Record<string, unknown>,
  userId: string | null,
  opciones: { sinAviso?: boolean; avisoDespues?: boolean } = {},
): Promise<{ error?: string; estado?: number; data?: unknown; aviso?: ResultadoDelAviso; mailSaliendo?: TipoDeAviso }> {
  const admin = getSupabaseAdmin();
  let aviso: ResultadoDelAviso | undefined;
  let mailSaliendo: TipoDeAviso | undefined;
  const avisar = async (tipo: TipoDeAviso, extra: { motivo?: string } = {}): Promise<void> => {
    if (opciones.avisoDespues) {
      avisarDespues(pedido.id, tipo, extra);
      mailSaliendo = tipo;
    } else {
      aviso = await avisarAlComprador(pedido.id, tipo, extra);
    }
  };
  const actual = pedido.status as EstadoDeLaTienda;
  if (nuevo === "pagado") return { error: "Un pedido se marca pagado solo desde Pagos: por el aviso de Mercado Pago o confirmando la transferencia.", estado: 409 };
  if (nuevo === actual) return { error: `El pedido ya está "${actual}".`, estado: 409 };
  const permitidos = esDeLaTienda(actual) ? FLUJO_DE_LA_TIENDA[actual] : [];
  if (!permitidos.includes(nuevo)) return { error: `De "${actual}" no se pasa a "${nuevo}".`, estado: 409 };

  const ahora = new Date().toISOString();
  const patch: Record<string, unknown> = { ...resto, status: nuevo };

  if (nuevo === "cancelado") {
    const motivo = typeof resto.notes === "string" && resto.notes.trim() ? resto.notes.trim() : "Cancelado desde el panel.";
    if (actual === "pendiente_pago" || actual === "vencido") {
      const { data: cancelado, error } = await admin.rpc("tienda_cancelar_pedido", { p_order_id: pedido.id, p_estado: "cancelado", p_motivo: motivo });
      if (error) return { error: error.message, estado: 500 };
      if (!cancelado && actual === "pendiente_pago") return { error: "No se pudo cancelar el pedido.", estado: 409 };
      if (actual === "vencido") await admin.from("orders").update({ status: "cancelado", cancelado_en: ahora }).eq("id", pedido.id);
    } else {
      // Pagado o preparando: se libera la reserva y el dinero se devuelve desde Pagos.
      const { error } = await admin.rpc("tienda_liberar_reserva", { p_order_id: pedido.id });
      if (error) return { error: error.message, estado: 500 };
      await admin.from("orders").update({ status: "cancelado", cancelado_en: ahora, notes: motivo }).eq("id", pedido.id);
    }
    await avisar("cancelado", { motivo });
  } else {
    if (nuevo === "preparando") patch.preparando_en = ahora;
    if (nuevo === "enviado") {
      patch.enviado_en = ahora;
      patch.shipped_at = ahora;
      // Con retiro en el local este paso es "lista para retirar": la compra queda con la dirección y el horario de
      // hoy, que son los que van en el aviso de pedido listo y en la página de la compra.
      const conRetiroAlDia = await detalleDelRetiroAlDia(admin, pedido.id);
      const retiroAlDia = retiroDelPedido(conRetiroAlDia);
      if (conRetiroAlDia && retiroAlDia) {
        patch.envio_detalle = conRetiroAlDia;
        patch.shipping_address = textoDeDondeSeRetira(retiroAlDia);
      }
    }
    // El seguimiento de Andreani pasa la fecha en que el transporte la entregó; desde el panel es ahora.
    if (nuevo === "entregado") patch.entregado_en = fechaYaPasada(resto.entregado_en) ?? ahora;
    // Solo si la compra sigue en el estado que se leyó: si otro (el panel, un aviso, una corrida) ya la cambió,
    // no se repite el paso, ni el descuento de stock, ni el cupón, ni el mail.
    const { data: cambiadas, error } = await admin.from("orders").update(patch).eq("id", pedido.id).eq("status", actual).select("id");
    if (error) return { error: error.message, estado: 500 };
    if (!cambiadas || cambiadas.length === 0) return { error: "La compra ya cambió de estado.", estado: 409 };
    if (nuevo === "enviado") {
      // El stock se descuenta una sola vez: después de que este pedido ganó el paso a enviado.
      const { error: errorStock } = await admin.rpc("tienda_descontar_stock", { p_order_id: pedido.id });
      if (errorStock) {
        await admin.from("orders").update({ status: actual, enviado_en: null, shipped_at: null }).eq("id", pedido.id).eq("status", "enviado");
        return { error: errorStock.message, estado: 500 };
      }
    }
    if (nuevo === "enviado" && !opciones.sinAviso) await avisar("enviado");
    if (nuevo === "entregado") {
      // Cupón para la próxima compra (si está activo en Marketing › Cupones): va en el email de entrega.
      const { error: errorCupon } = await admin.rpc("tienda_emitir_cupon_de_compra", { p_order_id: pedido.id });
      if (errorCupon) console.error("[orders] No se pudo emitir el cupón de la compra:", pedido.id, errorCupon.message);
      if (!opciones.sinAviso) await avisar("entregado");
    }
  }

  await admin.from("activity_logs").insert({ user_id: userId, action: "cambiar_estado_pedido", entity_type: "order", entity_id: String(pedido.id), metadata: { de: actual, a: nuevo } });
  const { data } = await admin.from("orders").select("*").eq("id", pedido.id).single();
  return { data, aviso, mailSaliendo };
}

/** Por qué una compra no se puede dejar lista para retirar, según su estado. */
const SIN_AVISO_DE_RETIRO: Partial<Record<EstadoDeLaTienda, string>> = {
  pendiente_pago: "La compra todavía no está paga: se puede avisar que está lista para retirar cuando el pago esté acreditado.",
  vencido: "La compra venció sin pagarse: no se puede dejar lista para retirar.",
  entregado: "La compra ya figura entregada.",
  cancelado: "La compra está cancelada: no se puede dejar lista para retirar.",
  reintegrado: "La compra está reintegrada: no se puede dejar lista para retirar.",
};

/**
 * Logística y envío › Retiro en el local: la compra se retira en el local y ya se puede pasar a buscar. Vale también
 * para una que se compró con envío y se acordó retirar: deja de ser un envío (api/_shared/retiro.ts). El correo lleva
 * la dirección y el horario que el panel tiene cargados hoy; sin ellos no se avisa nada.
 * Pagada o en preparación, pasa a lista para retirar: descuenta el stock y el aviso sale después de responder. Si ya
 * estaba enviada o lista, se ponen al día los datos y el aviso sale de nuevo, sin tocar el estado ni el stock.
 */
async function avisarQueSePuedeRetirar(
  pedido: PedidoActual,
  userId: string | null,
  sinAviso: boolean,
): Promise<{ error?: string; estado?: number; data?: unknown; aviso?: ResultadoDelAviso; mailSaliendo?: TipoDeAviso }> {
  const admin = getSupabaseAdmin();
  const actual = pedido.status;
  if (actual !== "pagado" && actual !== "preparando" && actual !== "enviado") {
    return { error: (esDeLaTienda(actual) && SIN_AVISO_DE_RETIRO[actual]) || `Una compra en estado "${actual}" no se puede dejar lista para retirar.`, estado: 409 };
  }
  const { data: configuracion } = await admin.from("tienda_configuracion").select("valor").eq("clave", CLAVE_DE_RETIRO).maybeSingle();
  const datos = leerDatosDelRetiro((configuracion as { valor?: unknown } | null)?.valor);
  if (!retiroCompleto(datos)) return { error: MENSAJE_FALTAN_DATOS_DEL_RETIRO, estado: 409 };
  const { data: fila } = await admin.from("orders").select("envio_detalle, shipping_address, shipping_transport, shipping_provider, tracking_number").eq("id", pedido.id).maybeSingle();
  const guardado = (fila ?? {}) as { envio_detalle?: unknown } & Partial<Record<"shipping_address" | "shipping_transport" | "shipping_provider" | "tracking_number", string | null>>;
  const cambios: Record<string, unknown> = {
    envio_detalle: detalleQuePasaARetiro(guardado.envio_detalle, datos, {
      shipping_address: guardado.shipping_address ?? null,
      shipping_transport: guardado.shipping_transport ?? null,
      shipping_provider: guardado.shipping_provider ?? null,
      tracking_number: guardado.tracking_number ?? null,
    }),
    shipping_address: textoDeDondeSeRetira(datos),
    // Ya no es un envío: sin transporte ni seguimiento, para que ninguna corrida lo siga consultando.
    shipping_provider: null,
    tracking_number: null,
    shipping_transport: null,
    envio_seguimiento_url: null,
    ...SEGUIMIENTO_EN_BLANCO,
  };
  if (actual !== "enviado") return cambiarEstadoDeLaTienda(pedido, "enviado", cambios, userId, { sinAviso, avisoDespues: true });

  const { data: cambiadas, error } = await admin.from("orders").update(cambios).eq("id", pedido.id).eq("status", "enviado").select("id");
  if (error) return { error: error.message, estado: 500 };
  if (!cambiadas || cambiadas.length === 0) return { error: "La compra ya cambió de estado.", estado: 409 };
  await admin.from("activity_logs").insert({ user_id: userId, action: "avisar_retiro_en_local", entity_type: "order", entity_id: String(pedido.id), metadata: { estado: actual } });
  const aviso = sinAviso ? undefined : await avisarAlComprador(pedido.id, "enviado", { reenviar: true });
  const { data } = await admin.from("orders").select("*").eq("id", pedido.id).single();
  return { data, aviso };
}

async function updateOrder(req: VercelRequest, res: VercelResponse) {
  try {
    const supabase = getSupabaseClient(req);
    const role = await getRoleFromRequest(req, supabase);

    if (role === "anonymous") return fail(res, "Unauthorized", 401);

    const parsed = updateOrderSchema.safeParse(req.body ?? {});
    if (!parsed.success) return fail(res, "Invalid payload", 400, parsed.error.flatten());

    const { id, status, notificar, reenviar_aviso, sin_aviso, retiro_en_local, ...rest } = parsed.data;

    // Validate status transition is allowed for this role
    if (status !== undefined && !ALLOWED_TRANSITIONS[role].includes(status)) {
      return fail(res, `Role '${role}' cannot set order status to '${status}'`, 403);
    }

    const admin = getSupabaseAdmin();
    const { data: currentOrder, error: fetchError } = await admin
      .from("orders")
      .select("id, client_id, status, origen, pagado_en, shipping_provider, tracking_number")
      .eq("id", id)
      .single();

    if (fetchError || !currentOrder) return fail(res, "Order not found", 404);
    const pedido = currentOrder as PedidoActual & { shipping_provider: string | null; tracking_number: string | null };

    // Los pedidos de la tienda siguen su flujo y solo los opera el panel.
    if (pedido.origen === "tienda") {
      if (role === "cliente" || role === "client") return fail(res, "Los pedidos de la tienda se operan desde el panel.", 403);
      // Envío cargado a mano: con Andreani, el número sale del link si se pegó el link, y el link queda para los mails.
      const resto: Record<string, unknown> = { ...rest, ...datosDelEnvioCargadoAMano(rest, pedido) };
      // Reenviar el mail del estado actual: no toca el pedido.
      if (reenviar_aviso) {
        const tipo = esDeLaTienda(pedido.status) ? AVISO_DEL_ESTADO[pedido.status] : undefined;
        if (!tipo) return fail(res, `Una compra en estado "${pedido.status}" no tiene un mail para reenviar.`, 409);
        const aviso = await avisarAlComprador(pedido.id, tipo, { reenviar: true });
        if (aviso.enviado === false) return fail(res, aviso.motivo, 409);
        return ok(res, { reenviado: tipo });
      }
      const bearer = req.headers.authorization?.slice(7) ?? "";
      // Logística y envío › Retiro en el local: deja la compra lista para retirar y le avisa al comprador.
      if (retiro_en_local) {
        if (!ALLOWED_TRANSITIONS[role].includes("enviado")) return fail(res, `Role '${role}' cannot set order status to 'enviado'`, 403);
        const userId = (await supabase.auth.getUser(bearer)).data.user?.id ?? null;
        const resultado = await avisarQueSePuedeRetirar(pedido, userId, sin_aviso === true);
        if (resultado.error) return fail(res, resultado.error, resultado.estado ?? 500);
        return ok(res, {
          ...(resultado.data as Record<string, unknown>),
          ...(resultado.mailSaliendo ? { mail_saliendo: resultado.mailSaliendo } : {}),
          ...(resultado.aviso ? { aviso: resultado.aviso } : {}),
        });
      }
      if (status !== undefined) {
        if (!esDeLaTienda(status)) return fail(res, `"${status}" no es un estado de la tienda.`, 400);
        const userId = (await supabase.auth.getUser(bearer)).data.user?.id ?? null;
        // El transporte y el seguimiento que vienen en el mismo pedido se guardan con el cambio de estado:
        // así el mail de "en camino" ya sale con el número.
        // El mail del paso sale después de responder: `mail_saliendo` le dice al panel por cuál preguntar después.
        const resultado = await cambiarEstadoDeLaTienda(pedido, status, resto, userId, { sinAviso: sin_aviso === true, avisoDespues: true });
        if (resultado.error) return fail(res, resultado.error, resultado.estado ?? 500);
        return ok(res, resultado.mailSaliendo ? { ...(resultado.data as Record<string, unknown>), mail_saliendo: resultado.mailSaliendo } : resultado.data);
      }
      const cambios = Object.fromEntries(Object.entries(resto).filter(([, valor]) => valor !== undefined));
      if (Object.keys(cambios).length === 0) return fail(res, "No hay datos para guardar: completá el transporte o el número de seguimiento.", 400);
      // Un transporte o un seguimiento cargados a una compra con retiro en el local: si el panel la había pasado a
      // retiro, vuelve a ser el envío que era; si se compró con retiro, no hay a dónde mandarla.
      if (cambios.shipping_provider !== undefined || cambios.tracking_number !== undefined) {
        const { data: conDetalle } = await admin.from("orders").select("envio_detalle").eq("id", id).maybeSingle();
        const detalle = (conDetalle as { envio_detalle?: unknown } | null)?.envio_detalle;
        if (retiroDelPedido(detalle)) {
          const antes = envioAntesDelRetiro(detalle);
          if (!antes) return fail(res, MENSAJE_SE_COMPRO_CON_RETIRO, 409);
          cambios.envio_detalle = antes.envio_detalle;
          cambios.shipping_address = antes.shipping_address;
          if (cambios.shipping_transport === undefined) cambios.shipping_transport = antes.shipping_transport;
        }
      }
      const { data, error } = await admin.from("orders").update(cambios).eq("id", id).select("*").single();
      if (error) return fail(res, error.message, 500);
      // Transporte y seguimiento cargados a mano: si el panel lo pide, el comprador recibe el mail con esos datos.
      // Sale cada vez que se pide, así una corrección del número también le llega.
      if (notificar) {
        const aviso = await avisarAlComprador(pedido.id, "seguimiento", { reenviar: true });
        return ok(res, { ...(data as Record<string, unknown>), aviso });
      }
      return ok(res, data);
    }

    // Clients can only cancel their own orders while still pending
    if (role === "cliente" || role === "client") {
      const { data: authData } = await supabase.auth.getUser(
        req.headers.authorization?.slice(7) ?? ""
      );
      const userId = authData.user?.id;
      if (pedido.client_id !== userId) {
        return fail(res, "Cannot modify another client's order", 403);
      }
      if (pedido.status !== "pending") {
        return fail(res, "Can only cancel orders in pending status", 403);
      }
    }

    const patch: Record<string, unknown> = { ...rest };
    if (status !== undefined) patch.status = status;

    const { data, error } = await supabase
      .from("orders")
      .update(patch)
      .eq("id", id)
      .select("*")
      .single();

    if (error) return fail(res, error.message, 500);

    // Fire-and-forget notifications on status change — never blocks the response
    if (status !== undefined && status !== pedido.status && pedido.client_id) {
      void notifyOrderStatusChange(
        data as { id: number; order_number?: string; client_id: string; total?: number; shipping_provider?: string; tracking_number?: string },
        status,
        admin,
      );
    }

    return ok(res, data);
  } catch (error) {
    return fail(res, (error as Error).message, 500);
  }
}
