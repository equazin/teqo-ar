import type { VercelRequest, VercelResponse } from "@vercel/node";

import { sitioPublico } from "../_shared/avisos.js";
import { fail, methodNotAllowed, ok } from "../_shared/http.js";
import { createMailerTransport, getDefaultFromEmail, registroDelEnvio } from "../_shared/mailer.js";
import { avisoDeLlegadaHTML } from "../_shared/plantillas.js";
import { avisoDeLlegadaSchema, tokenDeAvisoSchema } from "../_shared/schemas.js";
import { getSupabaseAdmin } from "../_shared/supabaseServer.js";

/**
 * «Avisame cuando llegue» (/api/tienda?modulo=llegadas&recurso=...):
 *   POST pedir {product_id, email}  público: anota a quien quiere el aviso de un producto que todavía no se puede comprar
 *   POST baja {token}               público: borra ese pedido de aviso (el enlace del mail)
 *   POST correr                     la base (avisos_de_llegada_correr, cada 15 minutos): manda los avisos que corresponden.
 *                                   Se identifica con una clave que sirve una sola vez (x-teqo-llamada)
 *
 * Qué corresponde mandar lo decide la base (avisos_de_llegada_pendientes, migración 170). Son a lo sumo dos correos
 * por pedido de aviso: uno si el producto pasa a venderse en preventa y otro cuando tiene stock, que lo cierra. Cada
 * uno se anota antes de mandarlo y, si falla, no se reintenta. El panel ve cuántos esperan cada producto, nunca los
 * correos.
 */

const TAREA = "llegadas";
const POR_CORRIDA = 30;
/** Con el tope de 60 s de la función, no se empieza otro mail pasado este tiempo: sale en la corrida siguiente. */
const TIEMPO_PARA_EMPEZAR_MS = 35_000;
const PEDIDOS_POR_MINUTO = 10;
const LARGO_DEL_ASUNTO = 110;

interface Pendiente {
  id: string;
  tipo: string;
  product_id: number;
  email: string;
  token: string;
  nombre: string;
  slug: string | null;
  categoria_slug: string | null;
  imagen: string | null;
  preventa_fecha: string | null;
}

const intentos = new Map<string, number[]>();
function excedeLaTasa(clave: string): boolean {
  const ahora = Date.now();
  const recientes = [...(intentos.get(clave) ?? []).filter((t) => ahora - t < 60_000), ahora];
  intentos.set(clave, recientes);
  if (intentos.size > 5_000) {
    const masVieja = intentos.keys().next().value;
    if (masVieja !== undefined) intentos.delete(masVieja);
  }
  return recientes.length > PEDIDOS_POR_MINUTO;
}

const ipDe = (req: VercelRequest): string => String(req.headers["x-forwarded-for"] ?? req.socket?.remoteAddress ?? "").split(",")[0].trim();

const DEMASIADOS = "Demasiados intentos seguidos. Esperá un minuto y volvé a probar.";

async function pedir(req: VercelRequest, res: VercelResponse) {
  if (req.method !== "POST") return methodNotAllowed(res, ["POST"]);
  if (excedeLaTasa(ipDe(req))) return fail(res, DEMASIADOS, 429);
  const parseado = avisoDeLlegadaSchema.safeParse(req.body ?? {});
  if (!parseado.success) return fail(res, "Revisá el email: no parece una dirección válida.");
  // Quien completa el campo trampa recibe la misma respuesta que los demás y no queda anotado.
  if (parseado.data.sitio) return ok(res, { anotado: true });
  const { data, error } = await getSupabaseAdmin().rpc("aviso_de_llegada_pedir", { p_product_id: parseado.data.product_id, p_email: parseado.data.email });
  if (error) throw new Error(error.message);
  switch (data) {
    // La misma respuesta si ya estaba anotado: no deja averiguar qué correos pidieron un aviso.
    case "anotado":
    case "ya_estaba":
      return ok(res, { anotado: true });
    case "se_puede_comprar":
      return fail(res, "Ese producto ya se puede comprar. Actualizá la página para ver el stock.", 409);
    case "tope":
      return fail(res, "Ese email ya tiene muchos avisos pedidos. Cuando lleguen los primeros vas a poder pedir más.", 429);
    default:
      return fail(res, "Ese producto ya no está en la tienda.", 404);
  }
}

async function baja(req: VercelRequest, res: VercelResponse) {
  if (req.method !== "POST") return methodNotAllowed(res, ["POST"]);
  if (excedeLaTasa(`baja|${ipDe(req)}`)) return fail(res, DEMASIADOS, 429);
  const token = tokenDeAvisoSchema.safeParse((req.body as { token?: unknown } | undefined)?.token);
  if (!token.success) return fail(res, "El enlace no es válido.");
  const { data, error } = await getSupabaseAdmin().from("tienda_avisos_de_llegada").delete().eq("token", token.data).select("id");
  if (error) throw new Error(error.message);
  return ok(res, { habia: (data ?? []).length > 0 });
}

function asunto(tipo: "stock" | "preventa", nombre: string): string {
  const texto = `${tipo === "stock" ? "Ya tiene stock" : "Ya se puede comprar en preventa"}: ${nombre.replace(/\s+/g, " ").trim()}`;
  return texto.length > LARGO_DEL_ASUNTO ? `${texto.slice(0, LARGO_DEL_ASUNTO - 1).trimEnd()}…` : texto;
}

/** Nunca tira: un aviso que falla no frena a los demás. */
async function avisar(pendiente: Pendiente): Promise<boolean> {
  try {
    const tipo = pendiente.tipo === "stock" ? "stock" : pendiente.tipo === "preventa" ? "preventa" : null;
    if (!tipo || !pendiente.slug) return false;
    const supabase = getSupabaseAdmin();
    const ahora = new Date().toISOString();
    // Se anota antes de mandar, y solo si nadie lo anotó antes: aunque el correo falle, el mismo aviso no sale dos veces.
    const anotacion = supabase.from("tienda_avisos_de_llegada").update(tipo === "stock" ? { avisado_en: ahora } : { preventa_avisada_en: ahora }).eq("id", pendiente.id).is("avisado_en", null);
    const { data: anotado, error } = await (tipo === "stock" ? anotacion : anotacion.is("preventa_avisada_en", null)).select("id");
    if (error) throw new Error(error.message);
    if ((anotado ?? []).length !== 1) return false;

    const direccion = `${sitioPublico()}/${pendiente.categoria_slug || "productos"}/${pendiente.slug}`;
    const enviado = await createMailerTransport().sendMail({
      from: `"Teqo" <${getDefaultFromEmail()}>`,
      to: pendiente.email,
      subject: asunto(tipo, pendiente.nombre),
      html: avisoDeLlegadaHTML({
        tipo,
        producto: pendiente.nombre,
        imagen: pendiente.imagen,
        preventaFecha: tipo === "preventa" ? pendiente.preventa_fecha : null,
        enlace: direccion,
        enlaceDeBaja: tipo === "preventa" ? `${direccion}?cancelar-aviso=${pendiente.token}` : null,
      }),
    });
    console.info("[llegadas]", tipo, pendiente.product_id, registroDelEnvio(enviado));
    return true;
  } catch (e: unknown) {
    console.error("[llegadas]", pendiente.product_id, e instanceof Error ? e.message : e);
    return false;
  }
}

async function correr(req: VercelRequest, res: VercelResponse) {
  if (req.method !== "POST") return methodNotAllowed(res, ["POST"]);
  const clave = req.headers["x-teqo-llamada"];
  if (typeof clave !== "string" || !/^[0-9a-f]{64}$/.test(clave)) return fail(res, "Sin permiso", 401);
  const supabase = getSupabaseAdmin();
  const { data: valida, error: errorDeClave } = await supabase.rpc("tienda_usar_llamada", { p_clave: clave, p_tarea: TAREA });
  if (errorDeClave) throw new Error(errorDeClave.message);
  if (valida !== true) return fail(res, "Sin permiso", 401);

  const { data, error } = await supabase.rpc("avisos_de_llegada_pendientes", { p_limite: POR_CORRIDA });
  if (error) throw new Error(error.message);
  const empezo = Date.now();
  let enviados = 0;
  for (const pendiente of (data ?? []) as Pendiente[]) {
    if (Date.now() - empezo > TIEMPO_PARA_EMPEZAR_MS) break;
    if (await avisar(pendiente)) enviados += 1;
  }
  return ok(res, { enviados });
}

const RECURSOS: Record<string, (req: VercelRequest, res: VercelResponse) => Promise<unknown>> = { pedir, baja, correr };

export default async function handler(req: VercelRequest, res: VercelResponse) {
  const recurso = typeof req.query.recurso === "string" ? req.query.recurso : "";
  const manejador = Object.prototype.hasOwnProperty.call(RECURSOS, recurso) ? RECURSOS[recurso] : undefined;
  if (!manejador) return fail(res, "No existe ese recurso.", 404);
  try {
    return await manejador(req, res);
  } catch (e: unknown) {
    console.error("[llegadas]", recurso, e instanceof Error ? e.message : e);
    return fail(res, "No se pudo completar. Probá de nuevo en un rato.", 500);
  }
}
