import type { VercelRequest, VercelResponse } from "@vercel/node";

import { fail, methodNotAllowed, ok } from "../_shared/http.js";
import { cookieDe, configDeMeta, enviarCompraAMeta } from "../_shared/metaConversiones.js";
import { getSupabaseAdmin } from "../_shared/supabaseServer.js";

/**
 * La página de la compra avisa acá cuando cuenta la venta en el navegador (salvo que la persona haya rechazado las cookies):
 * el servidor la reenvía a la API de Conversiones de Meta con el mismo id de evento que el píxel. El valor y los
 * productos se leen de la base, nunca del navegador. Pide el token de la compra, como la página.
 * Se llama directo: POST /api/tienda?modulo=medicion con { id, token }.
 */

const ESTADOS_PAGADOS = ["pagado", "preparando", "enviado", "entregado"];
const intentos = new Map<string, number[]>();

function excedeLaTasa(clave: string, porMinuto = 10): boolean {
  const ahora = Date.now();
  const recientes = (intentos.get(clave) ?? []).filter((t) => ahora - t < 60_000);
  recientes.push(ahora);
  intentos.set(clave, recientes);
  return recientes.length > porMinuto;
}

/** La misma regla que el navegador: pagada, o pedida por transferencia (el pago se confirma después). */
export function compraQueCuenta(estado: string, medioDePago: string | null): boolean {
  if (ESTADOS_PAGADOS.includes(estado)) return true;
  return estado === "pendiente_pago" && medioDePago === "transferencia";
}

export default async function medicion(req: VercelRequest, res: VercelResponse) {
  if (req.method !== "POST") return methodNotAllowed(res, ["POST"]);
  res.setHeader("Cache-Control", "no-store");
  if (!configDeMeta().token) return ok(res, { resultado: "inactivo" });

  const cuerpo = (req.body ?? {}) as { id?: unknown; token?: unknown };
  const id = Number(cuerpo.id);
  const token = typeof cuerpo.token === "string" ? cuerpo.token : "";
  if (!Number.isInteger(id) || !/^[0-9a-f]{48}$/.test(token)) return fail(res, "La compra no es válida.", 400);

  const ip = String(req.headers["x-forwarded-for"] ?? req.socket?.remoteAddress ?? "").split(",")[0].trim();
  if (excedeLaTasa(ip || "sin-ip")) return fail(res, "Demasiados avisos seguidos.", 429);

  const supabase = getSupabaseAdmin();
  const { data, error } = await supabase
    .from("orders")
    .select("id, order_number, status, payment_method, total, shipping_cost, token_acceso")
    .eq("id", id)
    .maybeSingle();
  if (error) throw new Error(error.message);
  const pedido = data as {
    id: number;
    order_number: string;
    status: string;
    payment_method: string | null;
    total: number;
    shipping_cost: number | null;
    token_acceso: string | null;
  } | null;
  if (!pedido || pedido.token_acceso !== token) return fail(res, "No encontramos esa compra.", 404);
  if (!compraQueCuenta(pedido.status, pedido.payment_method)) return ok(res, { resultado: "todavia_no_cuenta" });

  const { data: lineas, error: errorLineas } = await supabase.from("order_items").select("product_id, sku, quantity").eq("order_id", pedido.id);
  if (errorLineas) throw new Error(errorLineas.message);

  const origen = typeof req.headers.referer === "string" ? req.headers.referer.split("?")[0] : null;
  const resultado = await enviarCompraAMeta(
    {
      numero: pedido.order_number,
      total: Number(pedido.total),
      envioCosto: pedido.shipping_cost === null ? null : Number(pedido.shipping_cost),
      // La política de privacidad dice que a Meta no se le manda email ni teléfono: no van, ni siquiera cifrados.
      email: null,
      telefono: null,
      items: ((lineas ?? []) as Array<{ product_id: number | null; sku: string | null; quantity: number }>).map((l) => ({
        productoId: l.product_id,
        sku: l.sku,
        cantidad: Number(l.quantity),
      })),
    },
    {
      ip: ip || null,
      userAgent: typeof req.headers["user-agent"] === "string" ? req.headers["user-agent"] : null,
      fbp: cookieDe(req.headers.cookie, "_fbp"),
      fbc: cookieDe(req.headers.cookie, "_fbc"),
      url: origen,
    },
  );
  return ok(res, { resultado: resultado.enviado ? "enviado" : (resultado.motivo ?? "no_enviado") });
}
