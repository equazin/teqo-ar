import type { VercelRequest, VercelResponse } from "@vercel/node";
import { waitUntil } from "@vercel/functions";
import { z } from "zod";

import { avisarAlComprador, avisarDespues, productosDeLaCompra, sitioPublico, tokenParaOpinar } from "../_shared/avisos.js";
import { fail, methodNotAllowed, ok } from "../_shared/http.js";
import { createMailerTransport, getDefaultFromEmail, sanitizeHeaderText } from "../_shared/mailer.js";
import { getRoleFromRequest } from "../_shared/roles.js";
import { getSupabaseAdmin, getSupabaseClient } from "../_shared/supabaseServer.js";

/**
 * Opiniones de compras verificadas (/api/tienda?modulo=opiniones&recurso=...). Decisión de Nico del 11/12/2026: solo
 * opina quien compró, desde el enlace del mail que sale 10 días después de entregada la compra (una sola vez por compra);
 * se publican cuando el panel las aprueba, también las negativas, y solo se sacan insultos, datos personales y enlaces.
 *   POST correr              la base (opiniones_correr, cada hora): manda los pedidos de opinión que corresponden.
 *                            Se identifica con una clave que sirve una sola vez (x-teqo-llamada)
 *   POST formulario {token}  público: la compra del enlace, sus productos y lo que ya opinó
 *   POST enviar             público: guarda las opiniones (quedan para revisar) y le avisa al admin
 *   POST frenar {token}      público: esa persona no recibe más pedidos de opinión
 *   POST revisar             panel: publicar, ocultar, responder, editar o volver a revisar una opinión
 *   POST pedir {order_id}    panel: el enlace para opinar de una compra entregada, para pasárselo antes del mail (por
 *                            WhatsApp o a mano); con mandar, le sale ahora ese mismo mail y el automático no lo repite
 *
 * A quién pedirle la opinión y cuándo lo decide la base (opiniones_pendientes y opinion_freno, migración 158). Lo
 * público solo conoce el token del enlace del mail, que no sirve para ver la compra: solo para opinar sobre ella.
 */

const TAREA = "opiniones";
const POR_CORRIDA = 20;
/** Con el tope de 60 s de la función, no se empieza otro mail pasado este tiempo: sale en la corrida siguiente. */
const TIEMPO_PARA_EMPEZAR_MS = 35_000;
const FIRMA_SIN_NOMBRE = "Comprador de Teqo";
const NO_ENCONTRADO = "No encontramos ese pedido de opinión. Revisá que el enlace del mail esté completo.";
const DATOS_A_REVISAR = "Revisá los datos de la opinión.";
const LARGO_DEL_NOMBRE_EN_LA_BASE = 300;

/** Las compras sobre las que no se puede opinar (opinion_freno), con lo que se le dice a quien entra al formulario. */
const MOTIVO_NO_DISPONIBLE = {
  no_entregada: "Vas a poder opinar cuando recibas la compra.",
  reintegrada: "Esta compra se reintegró, así que no queda para opinar.",
  arrepentimiento: "Esta compra tiene un pedido de arrepentimiento, así que no queda para opinar.",
} as const;
type FrenoQueImpideOpinar = keyof typeof MOTIVO_NO_DISPONIBLE;
/** Sin email o con los pedidos de opinión frenados igual se puede opinar desde el enlace: eso solo frena los mails. */
const noDisponible = (freno: string | null): freno is FrenoQueImpideOpinar =>
  freno !== null && Object.prototype.hasOwnProperty.call(MOTIVO_NO_DISPONIBLE, freno);
/**
 * opinion_freno da no_entregada a toda compra que no figura entregada. Una que pasó a reintegrada después de
 * entregada (cuando ya tenía el enlace) no espera ninguna entrega: se le dice que se reintegró.
 */
const motivoNoDisponible = (freno: FrenoQueImpideOpinar, estadoDeLaCompra: string): string =>
  freno === "no_entregada" && estadoDeLaCompra === "reintegrado" ? MOTIVO_NO_DISPONIBLE.reintegrada : MOTIVO_NO_DISPONIBLE[freno];

// ── Limitador por IP (en memoria, por instancia, como en recordatorios) ─────

const intentos = new Map<string, number[]>();
function excedeLaTasa(clave: string, porMinuto: number): boolean {
  const ahora = Date.now();
  const recientes = [...(intentos.get(clave) ?? []).filter((t) => ahora - t < 60_000), ahora];
  intentos.set(clave, recientes);
  if (intentos.size > 5_000) {
    const masVieja = intentos.keys().next().value;
    if (masVieja !== undefined) intentos.delete(masVieja);
  }
  return recientes.length > porMinuto;
}

const ipDe = (req: VercelRequest): string => String(req.headers["x-forwarded-for"] ?? req.socket?.remoteAddress ?? "").split(",")[0].trim();
const DEMASIADOS = "Demasiados intentos seguidos. Esperá un minuto y volvé a probar.";

// ── Textos que escribe el comprador o el panel ──────────────────────────────

/** Caracteres de control (salvo el salto de línea) y marcas que dan vuelta la dirección del texto: no se guardan. */
// eslint-disable-next-line no-control-regex
const CONTROL = /[\u0000-\u0009\u000B-\u001F\u007F-\u009F\u202A-\u202E\u2066-\u2069]/g;

/** Recorta, saca caracteres de control y deja como mucho una línea en blanco seguida. Vacío: null. */
function limpiarTexto(texto: string | null | undefined): string | null {
  if (typeof texto !== "string") return null;
  const limpio = texto
    .replace(/\r\n?/g, "\n")
    .replace(/\t/g, " ")
    .replace(CONTROL, "")
    .replace(/[ \u00A0]+\n/g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
  return limpio === "" ? null : limpio;
}

/** Para el título: una sola línea. */
function limpiarLinea(texto: string | null | undefined): string | null {
  const limpio = limpiarTexto(texto);
  return limpio === null ? null : limpio.replace(/\s+/g, " ");
}

/**
 * Un texto opcional: se limpia y después se controla el largo, que es el de la base. El largo en JavaScript cuenta
 * igual o más que char_length en la base, así que lo que pasa acá entra allá.
 */
function textoLibre(maximo: number, mensaje: string, unaLinea = false) {
  return z
    .string()
    .max(maximo * 2, mensaje)
    .nullish()
    .transform((v) => (unaLinea ? limpiarLinea(v) : limpiarTexto(v)))
    .refine((v) => v === null || v.length <= maximo, { message: mensaje });
}

const tokenSchema = z.string().regex(/^[0-9a-f]{48}$/);
const conTokenSchema = z.object({ token: tokenSchema });
const estrellasSchema = z.number().int("Elegí de 1 a 5 estrellas.").min(1, "Elegí de 1 a 5 estrellas.").max(5, "Elegí de 1 a 5 estrellas.");
const textoDeLaOpinion = textoLibre(2000, "La opinión puede tener hasta 2000 caracteres.");
const tituloDeLaOpinion = textoLibre(80, "El título puede tener hasta 80 caracteres.", true);
const respuestaSchema = textoLibre(1000, "La respuesta puede tener hasta 1000 caracteres.");

const enviarSchema = z
  .object({
    token: tokenSchema,
    firma: z.enum(["nombre", "anonima"]),
    tienda: z.object({ estrellas: estrellasSchema, texto: textoDeLaOpinion }).nullish(),
    productos: z
      .array(
        z.object({
          producto_id: z.number().int().positive().max(2_147_483_647),
          estrellas: estrellasSchema,
          titulo: tituloDeLaOpinion,
          texto: textoDeLaOpinion,
        }),
      )
      .max(30, "Son demasiados productos para una compra.")
      .nullish(),
  })
  .refine((c) => Boolean(c.tienda) || (c.productos?.length ?? 0) > 0, { message: "Elegí las estrellas de la tienda o de algún producto." })
  .refine((c) => new Set((c.productos ?? []).map((p) => p.producto_id)).size === (c.productos ?? []).length, { message: "Hay un producto repetido." });

const idSchema = z.coerce.number().int("Falta la opinión.").positive("Falta la opinión.");
const revisarSchema = z.discriminatedUnion("accion", [
  z.object({ accion: z.literal("publicar"), id: idSchema, respuesta: respuestaSchema }),
  z.object({ accion: z.literal("ocultar"), id: idSchema, motivo: z.enum(["insultos", "datos_personales", "enlaces", "otro"]), avisar: z.boolean().default(true) }),
  z.object({ accion: z.literal("responder"), id: idSchema, respuesta: respuestaSchema }),
  z.object({ accion: z.literal("editar"), id: idSchema, titulo: tituloDeLaOpinion, texto: textoDeLaOpinion }),
  z.object({ accion: z.literal("volver"), id: idSchema }),
]);

/**
 * Los mensajes de los esquemas son para quien opina o revisa; lo que no tiene uno propio (un tipo equivocado, una
 * acción desconocida) dice lo mismo para todo, en vez del mensaje en inglés de zod.
 */
const pedirSchema = z.object({ order_id: z.coerce.number().int().positive(), mandar: z.boolean().optional() });
const mensajeGenerico: z.ZodErrorMap = () => ({ message: DATOS_A_REVISAR });
const primerError = (error: z.ZodError): string => error.issues[0]?.message ?? DATOS_A_REVISAR;

// ── La firma ────────────────────────────────────────────────────────────────

/** Hasta seis palabras de letras (con apóstrofo, guion o punto en las que siguen a la primera). */
const PARECE_UN_NOMBRE = /^\p{L}[\p{L}\p{M}'’-]*(?: \p{L}[\p{L}\p{M}'’.-]*){0,5}$/u;

/**
 * Cómo firma una opinión quien eligió mostrar su nombre: el primer nombre y la inicial del último ("martín gómez" →
 * "Martín G.", "ANA" → "Ana"). El nombre lo escribió quien compró y puede traer cualquier cosa: si no parece un
 * nombre, null (y la opinión va firmada como "Comprador de Teqo").
 */
export function firmaDelComprador(nombre: string | null): string | null {
  const limpio = (nombre ?? "").trim().replace(/\s+/g, " ");
  if (limpio === "" || limpio.length > 120 || !PARECE_UN_NOMBRE.test(limpio)) return null;
  const palabras = limpio.split(" ");
  const [inicial = "", ...resto] = Array.from(palabras[0]);
  const primerNombre = Array.from(inicial.toLocaleUpperCase("es-AR") + resto.join("").toLocaleLowerCase("es-AR"))
    .slice(0, 40)
    .join("");
  if (palabras.length === 1) return primerNombre;
  const [inicialDelApellido = ""] = Array.from(palabras[palabras.length - 1]);
  return `${primerNombre} ${inicialDelApellido.toLocaleUpperCase("es-AR")}.`;
}

// ── La compra del enlace ────────────────────────────────────────────────────

interface CompraParaOpinar {
  id: number;
  order_number: string;
  comprador_nombre: string | null;
  comprador_email: string | null;
  status: string;
  origen: string;
  entregado_en: string | null;
}

interface FormularioDeOpinion {
  numero: string;
  entregadaEn: string | null;
  disponible: boolean;
  motivo: string | null;
  frenado: boolean;
  firmas: { conNombre: string | null; sinNombre: string };
  tienda: { ya: boolean };
  productos: Array<{ id: number; nombre: string; imagen: string | null; ruta: string | null; ya: boolean }>;
}

/** La compra de un token de opinión. El email se lee solo para saber si pidió no recibir más pedidos: no sale. */
async function compraDelToken(token: string): Promise<CompraParaOpinar | null> {
  const supabase = getSupabaseAdmin();
  const { data: pedida, error } = await supabase.from("opiniones_pedidas").select("order_id").eq("token", token).maybeSingle();
  if (error) throw new Error(error.message);
  const orderId = Number((pedida as { order_id: number } | null)?.order_id);
  if (!Number.isInteger(orderId) || orderId <= 0) return null;
  const { data: compra, error: errorDeLaCompra } = await supabase
    .from("orders")
    .select("id, order_number, comprador_nombre, comprador_email, status, origen, entregado_en")
    .eq("id", orderId)
    .maybeSingle();
  if (errorDeLaCompra) throw new Error(errorDeLaCompra.message);
  return compra as CompraParaOpinar | null;
}

/** Por qué no se le pide la opinión a esa compra (o null si se le puede pedir): ver opinion_freno, migración 158. */
async function frenoDe(orderId: number): Promise<string | null> {
  const { data, error } = await getSupabaseAdmin().rpc("opinion_freno", { p_order_id: orderId });
  if (error) throw new Error(error.message);
  return typeof data === "string" ? data : null;
}

/** Si ese email pidió no recibir más pedidos de opinión. Se compara el hash: el email no se guarda. */
async function estaFrenado(email: string | null): Promise<boolean> {
  if (!email?.trim()) return false;
  const supabase = getSupabaseAdmin();
  const { data: hash, error } = await supabase.rpc("carrito_hash_del_email", { p_email: email });
  if (error) throw new Error(error.message);
  if (typeof hash !== "string") return false;
  const { data, error: errorAlLeer } = await supabase.from("opiniones_frenadas").select("email_hash").eq("email_hash", hash).maybeSingle();
  if (errorAlLeer) throw new Error(errorAlLeer.message);
  return data !== null;
}

/** Sobre qué ya opinó en esa compra: la tienda y los productos. */
async function yaOpinado(orderId: number): Promise<{ tienda: boolean; productos: ReadonlySet<number> }> {
  const { data, error } = await getSupabaseAdmin().from("opiniones").select("product_id").eq("order_id", orderId);
  if (error) throw new Error(error.message);
  const filas = (data ?? []) as Array<{ product_id: number | null }>;
  return {
    tienda: filas.some((f) => f.product_id === null),
    productos: new Set(filas.flatMap((f) => (f.product_id === null ? [] : [Number(f.product_id)]))),
  };
}

/**
 * La misma foto principal que muestra la tienda (imagenPrincipal en src/lib/tienda/catalogo.ts): la primera de
 * `imagenes` y, si no hay ninguna, `imagen`. El cliente la resuelve como el resto de las fotos de la tienda.
 */
function fotoPrincipal(producto: { imagenes: unknown; imagen: string | null }): string | null {
  const primera = Array.isArray(producto.imagenes) ? producto.imagenes.map(String).find((url) => url.trim() !== "") : undefined;
  return primera ?? (producto.imagen?.trim() ? producto.imagen : null);
}

/** Los productos de la compra con la foto y la dirección de los que siguen publicados en la tienda. */
async function productosConFoto(orderId: number): Promise<Array<{ id: number; nombre: string; imagen: string | null; ruta: string | null }>> {
  const lineas = await productosDeLaCompra(orderId);
  if (lineas.length === 0) return [];
  const { data, error } = await getSupabaseAdmin()
    .from("tienda_productos")
    .select("id, slug, categoria_slug, imagenes, imagen")
    .in(
      "id",
      lineas.map((l) => l.id),
    );
  if (error) throw new Error(error.message);
  const publicados = new Map(
    ((data ?? []) as Array<{ id: number; slug: string | null; categoria_slug: string | null; imagenes: unknown; imagen: string | null }>).map((p) => [
      Number(p.id),
      p,
    ]),
  );
  return lineas.map((l) => {
    const publicado = publicados.get(l.id);
    return {
      id: l.id,
      nombre: l.nombre,
      imagen: publicado ? fotoPrincipal(publicado) : null,
      // Como panel_opiniones: una categoría sin slug (nula o vacía) va por /productos.
      ruta: publicado?.slug ? `/${publicado.categoria_slug || "productos"}/${publicado.slug}` : null,
    };
  });
}

// ── Recursos ────────────────────────────────────────────────────────────────

async function correr(req: VercelRequest, res: VercelResponse) {
  if (req.method !== "POST") return methodNotAllowed(res, ["POST"]);
  const empezo = Date.now();
  const clave = req.headers["x-teqo-llamada"];
  if (typeof clave !== "string" || !/^[0-9a-f]{64}$/.test(clave)) return fail(res, "Sin permiso", 401);
  const supabase = getSupabaseAdmin();
  const { data: valida, error: errorDeClave } = await supabase.rpc("tienda_usar_llamada", { p_clave: clave, p_tarea: TAREA });
  if (errorDeClave) throw new Error(errorDeClave.message);
  if (valida !== true) return fail(res, "Sin permiso", 401);

  const { data, error } = await supabase.rpc("opiniones_pendientes");
  if (error) throw new Error(error.message);
  let enviados = 0;
  for (const pendiente of ((data ?? []) as Array<{ order_id: number | null }>).slice(0, POR_CORRIDA)) {
    if (Date.now() - empezo > TIEMPO_PARA_EMPEZAR_MS) break;
    if (pendiente.order_id === null) continue;
    // Un solo intento: si el servidor de correo falla, la compra no vuelve a la lista (se le escribe una sola vez).
    const resultado = await avisarAlComprador(Number(pendiente.order_id), "opinion", { unSoloIntento: true });
    if (resultado.enviado) enviados += 1;
  }
  return ok(res, { enviados });
}

async function formulario(req: VercelRequest, res: VercelResponse) {
  if (req.method !== "POST") return methodNotAllowed(res, ["POST"]);
  if (excedeLaTasa(`formulario|${ipDe(req)}`, 30)) return fail(res, DEMASIADOS, 429);
  const parseado = conTokenSchema.safeParse(req.body ?? {});
  if (!parseado.success) return fail(res, NO_ENCONTRADO, 404);
  const compra = await compraDelToken(parseado.data.token);
  if (!compra) return fail(res, NO_ENCONTRADO, 404);

  const [freno, productos, ya] = await Promise.all([frenoDe(compra.id), productosConFoto(compra.id), yaOpinado(compra.id)]);
  const disponible = !noDisponible(freno);
  // opinion_freno devuelve el primer motivo que encuentra: si la compra no está disponible, que haya pedido no
  // recibir más pedidos se pregunta aparte.
  const frenado = freno === "frenado" || (!disponible && (await estaFrenado(compra.comprador_email)));
  const respuesta: FormularioDeOpinion = {
    numero: compra.order_number,
    entregadaEn: compra.entregado_en,
    disponible,
    motivo: noDisponible(freno) ? motivoNoDisponible(freno, compra.status) : null,
    frenado,
    firmas: { conNombre: firmaDelComprador(compra.comprador_nombre), sinNombre: FIRMA_SIN_NOMBRE },
    tienda: { ya: ya.tienda },
    productos: productos.map((p) => ({ ...p, ya: ya.productos.has(p.id) })),
  };
  return ok(res, respuesta);
}

/** Al admin, cuando llegan opiniones para revisar. Nunca tira: corre después de responder. */
async function avisarAlAdmin(numero: string, cantidad: number): Promise<void> {
  try {
    const llegaron = cantidad === 1 ? `Llegó 1 opinión de la compra ${numero}. Está` : `Llegaron ${cantidad} opiniones de la compra ${numero}. Están`;
    await createMailerTransport().sendMail({
      from: `"Teqo" <${getDefaultFromEmail()}>`,
      to: process.env.ADMIN_EMAIL?.trim() || getDefaultFromEmail(),
      subject: sanitizeHeaderText(`Opiniones para revisar: ${numero}`, "Opiniones para revisar"),
      text: `${llegaron} en el panel, en Ventas › Opiniones: ${sitioPublico()}/admin`,
    });
  } catch (e: unknown) {
    console.error("[opiniones] admin", numero, e instanceof Error ? e.message : e);
  }
}

async function enviar(req: VercelRequest, res: VercelResponse) {
  if (req.method !== "POST") return methodNotAllowed(res, ["POST"]);
  if (excedeLaTasa(`enviar|${ipDe(req)}`, 10)) return fail(res, DEMASIADOS, 429);
  const parseado = enviarSchema.safeParse(req.body ?? {}, { errorMap: mensajeGenerico });
  if (!parseado.success) return fail(res, primerError(parseado.error));
  const datos = parseado.data;
  const compra = await compraDelToken(datos.token);
  if (!compra) return fail(res, NO_ENCONTRADO, 404);
  const freno = await frenoDe(compra.id);
  if (noDisponible(freno)) return fail(res, motivoNoDisponible(freno, compra.status), 409);

  // Solo los productos de esta compra, con el nombre con que se vendieron.
  const deLaCompra = new Map((await productosDeLaCompra(compra.id)).map((p) => [p.id, p.nombre]));
  const productos = datos.productos ?? [];
  if (productos.some((p) => !deLaCompra.has(p.producto_id))) return fail(res, "Ese producto no es de esta compra.");

  const nombre = datos.firma === "nombre" ? firmaDelComprador(compra.comprador_nombre) : null;
  const firma = { firma: nombre ?? FIRMA_SIN_NOMBRE, con_nombre: nombre !== null };
  const filas = [
    ...(datos.tienda
      ? [{ order_id: compra.id, product_id: null, producto_nombre: null, estrellas: datos.tienda.estrellas, titulo: null, texto: datos.tienda.texto, ...firma }]
      : []),
    ...productos.map((p) => ({
      order_id: compra.id,
      product_id: p.producto_id,
      // Recortado por caracteres y no por unidades de JavaScript: así no queda medio emoji, que la base rechaza.
      producto_nombre: Array.from(deLaCompra.get(p.producto_id) ?? "Producto")
        .slice(0, LARGO_DEL_NOMBRE_EN_LA_BASE)
        .join(""),
      estrellas: p.estrellas,
      titulo: p.titulo,
      texto: p.texto,
      ...firma,
    })),
  ];

  // De a una: la que ya estaba (índice único) no frena a las demás. Quedan para revisar (el estado por defecto).
  const supabase = getSupabaseAdmin();
  let guardadas = 0;
  let yaEstaban = 0;
  let falla: string | null = null;
  for (const fila of filas) {
    const { error } = await supabase.from("opiniones").insert(fila);
    if (!error) guardadas += 1;
    else if (error.code === "23505") yaEstaban += 1;
    else {
      falla = error.message;
      break;
    }
  }
  // Lo que se guardó se avisa aunque una haya fallado: si no, nadie se entera de que hay opiniones para revisar.
  if (guardadas > 0) waitUntil(avisarAlAdmin(compra.order_number, guardadas));
  if (falla !== null) throw new Error(falla);
  return ok(res, { guardadas, yaEstaban });
}

async function frenar(req: VercelRequest, res: VercelResponse) {
  if (req.method !== "POST") return methodNotAllowed(res, ["POST"]);
  if (excedeLaTasa(`frenar|${ipDe(req)}`, 10)) return fail(res, DEMASIADOS, 429);
  const parseado = conTokenSchema.safeParse(req.body ?? {});
  if (!parseado.success) return fail(res, NO_ENCONTRADO, 404);
  const { data, error } = await getSupabaseAdmin().rpc("opinion_frenar", { p_token: parseado.data.token });
  if (error) throw new Error(error.message);
  if (data !== true) return fail(res, NO_ENCONTRADO, 404);
  return ok(res, { frenado: true });
}

// ── Panel ───────────────────────────────────────────────────────────────────

const COLUMNAS_DE_LA_OPINION =
  "id, order_id, product_id, producto_nombre, estrellas, titulo, texto, firma, con_nombre, estado, motivo, respuesta, respondida_en, editada_en, revisada_en, creada_en";

interface OpinionGuardada {
  id: number;
  order_id: number;
  product_id: number | null;
  producto_nombre: string | null;
  estrellas: number;
  titulo: string | null;
  texto: string | null;
  firma: string;
  con_nombre: boolean;
  estado: "para_revisar" | "publicada" | "oculta";
  motivo: "insultos" | "datos_personales" | "enlaces" | "otro" | null;
  respuesta: string | null;
  respondida_en: string | null;
  editada_en: string | null;
  revisada_en: string | null;
  creada_en: string;
}

/** La misma forma que cada elemento de panel_opiniones().opiniones (migración 158). */
interface OpinionDelPanel extends Omit<OpinionGuardada, "product_id"> {
  numero: string;
  sobre: "tienda" | "producto";
  producto_id: number | null;
  producto_ruta: string | null;
}

async function quienRevisa(req: VercelRequest): Promise<{ panel: boolean; userId: string | null }> {
  const supabase = getSupabaseClient(req);
  const rol = await getRoleFromRequest(req, supabase);
  if (rol !== "admin" && rol !== "vendedor" && rol !== "sales") return { panel: false, userId: null };
  const bearer = req.headers.authorization;
  const token = bearer?.startsWith("Bearer ") ? bearer.slice(7) : undefined;
  const userId = token ? ((await supabase.auth.getUser(token)).data.user?.id ?? null) : null;
  return { panel: true, userId };
}

/** La dirección del producto en la tienda, como la arma panel_opiniones: aunque ya no esté publicado. */
async function rutaDelProducto(productId: number | null): Promise<string | null> {
  if (productId === null) return null;
  const supabase = getSupabaseAdmin();
  const { data, error } = await supabase.from("products").select("slug, category_id").eq("id", productId).maybeSingle();
  if (error) throw new Error(error.message);
  const producto = data as { slug: string | null; category_id: number | null } | null;
  if (!producto?.slug) return null;
  if (producto.category_id === null) return `/productos/${producto.slug}`;
  const { data: categoria, error: errorDeCategoria } = await supabase.from("categories").select("slug").eq("id", producto.category_id).maybeSingle();
  if (errorDeCategoria) throw new Error(errorDeCategoria.message);
  return `/${(categoria as { slug: string | null } | null)?.slug || "productos"}/${producto.slug}`;
}

async function filaDelPanel(opinion: OpinionGuardada): Promise<OpinionDelPanel> {
  const [{ data: compra, error }, ruta] = await Promise.all([
    getSupabaseAdmin().from("orders").select("order_number").eq("id", opinion.order_id).maybeSingle(),
    rutaDelProducto(opinion.product_id === null ? null : Number(opinion.product_id)),
  ]);
  if (error) throw new Error(error.message);
  const { product_id, ...resto } = opinion;
  return {
    ...resto,
    id: Number(opinion.id),
    order_id: Number(opinion.order_id),
    numero: (compra as { order_number: string } | null)?.order_number ?? "",
    sobre: product_id === null ? "tienda" : "producto",
    producto_id: product_id === null ? null : Number(product_id),
    producto_ruta: ruta,
    estrellas: Number(opinion.estrellas),
  };
}

async function revisar(req: VercelRequest, res: VercelResponse) {
  if (req.method !== "POST") return methodNotAllowed(res, ["POST"]);
  const { panel, userId } = await quienRevisa(req);
  if (!panel) return fail(res, "Solo para el panel", 403);
  const parseado = revisarSchema.safeParse(req.body ?? {}, { errorMap: mensajeGenerico });
  if (!parseado.success) return fail(res, primerError(parseado.error));
  const pedido = parseado.data;

  const supabase = getSupabaseAdmin();
  const { data: actual, error: errorAlLeer } = await supabase.from("opiniones").select(COLUMNAS_DE_LA_OPINION).eq("id", pedido.id).maybeSingle();
  if (errorAlLeer) throw new Error(errorAlLeer.message);
  const antes = actual as OpinionGuardada | null;
  if (!antes) return fail(res, "No encontramos esa opinión.", 404);

  const ahora = new Date().toISOString();
  const revisada = { revisada_en: ahora, revisada_por: userId };
  // Si la respuesta no cambió, se conserva cuándo se respondió.
  const respondida = (respuesta: string | null) => ({ respuesta, respondida_en: respuesta === null ? null : respuesta === antes.respuesta ? antes.respondida_en : ahora });
  let cambios: Record<string, unknown>;
  // El mail a quien opinó: la primera vez que se responde una opinión publicada, o cuando se oculta (si el panel quiere).
  let aviso: "opinion_respondida" | "opinion_oculta" | null = null;
  switch (pedido.accion) {
    case "publicar":
      cambios = { estado: "publicada", motivo: null, ...revisada, ...(pedido.respuesta ? respondida(pedido.respuesta) : {}) };
      // Se avisa la primera vez que queda publicada con respuesta: también si la respuesta se guardó mientras estaba
      // para revisar u oculta (si no, nadie le avisaría). Una que ya estaba publicada con respuesta no avisa de nuevo.
      if ((pedido.respuesta ?? antes.respuesta) && !(antes.estado === "publicada" && antes.respuesta)) aviso = "opinion_respondida";
      break;
    case "ocultar":
      cambios = { estado: "oculta", motivo: pedido.motivo, ...revisada };
      if (pedido.avisar) aviso = "opinion_oculta";
      break;
    case "responder":
      cambios = respondida(pedido.respuesta);
      if (antes.estado === "publicada" && !antes.respuesta && pedido.respuesta) aviso = "opinion_respondida";
      break;
    case "editar":
      // Para sacar datos personales: no cambia el estado. Una opinión de la tienda no lleva título.
      cambios = { titulo: antes.product_id === null ? null : pedido.titulo, texto: pedido.texto, editada_en: ahora };
      break;
    case "volver":
      cambios = { estado: "para_revisar", motivo: null };
      break;
  }

  const { data: guardada, error } = await supabase.from("opiniones").update(cambios).eq("id", antes.id).select(COLUMNAS_DE_LA_OPINION).maybeSingle();
  if (error) throw new Error(error.message);
  const opinion = guardada as OpinionGuardada | null;
  if (!opinion) return fail(res, "No encontramos esa opinión.", 404);
  if (aviso) avisarDespues(Number(opinion.order_id), aviso, { opinionId: Number(opinion.id) });
  return ok(res, { opinion: await filaDelPanel(opinion) });
}

// ── El panel: pedirle la opinión a una compra sin esperar el mail de los 10 días ──

/** Por qué no se le pasa el enlace a una compra, dicho para quien la atiende en el panel. */
const MOTIVO_PARA_EL_PANEL: Record<string, string> = {
  no_entregada: "A esta compra le falta la fecha de entrega: sin eso no se puede opinar.",
  reintegrada: "La compra se reintegró: no queda para opinar.",
  arrepentimiento: "La compra tiene un pedido de arrepentimiento: no queda para opinar.",
  frenado: "Esa persona pidió que no le pidamos más opiniones.",
};

/** Cómo está el pedido de opinión de una compra, para el resumen del pedido del panel. */
interface PedidoDeOpinion {
  numero: string;
  /** Si se le puede pasar el enlace ahora. */
  disponible: boolean;
  motivo: string | null;
  /** El enlace para opinar: el mismo del mail. Nulo si no está disponible. */
  enlace: string | null;
  mail: { se_puede: boolean; motivo: string | null; enviado_en: string | null; confirmado: boolean };
  /** Cuántas opiniones dejó ya esa compra y si le queda algo por opinar. */
  opiniones: number;
  queda_por_opinar: boolean;
  /** Solo cuando se pidió mandar el mail: cómo terminó. */
  envio?: { enviado: boolean; motivo: string | null };
}

/**
 * El enlace para opinar de una compra entregada, para pasárselo sin esperar el mail de los 10 días. Las reglas son las
 * mismas del mail y del formulario (opinion_freno): la compra tiene que figurar entregada. Con `mandar` sale ahora el
 * mismo mail, que queda anotado: el automático no lo repite.
 */
async function pedir(req: VercelRequest, res: VercelResponse) {
  if (req.method !== "POST") return methodNotAllowed(res, ["POST"]);
  const { panel } = await quienRevisa(req);
  if (!panel) return fail(res, "Solo para el panel", 403);
  const parseado = pedirSchema.safeParse(req.body ?? {});
  if (!parseado.success) return fail(res, "Falta la compra.");
  const orderId = parseado.data.order_id;

  const supabase = getSupabaseAdmin();
  const { data, error } = await supabase.from("orders").select("id, order_number, origen").eq("id", orderId).maybeSingle();
  if (error) throw new Error(error.message);
  const compra = data as { id: number; order_number: string; origen: string | null } | null;
  if (!compra || compra.origen !== "tienda") return fail(res, "No encontramos esa compra de la tienda.", 404);

  const [ya, productos] = await Promise.all([yaOpinado(orderId), productosDeLaCompra(orderId)]);
  const quedaPorOpinar = !ya.tienda || productos.some((p) => !ya.productos.has(p.id));

  let envio: PedidoDeOpinion["envio"];
  if (parseado.data.mandar) {
    if (!quedaPorOpinar) {
      envio = { enviado: false, motivo: "Ya opinó sobre toda la compra: no hace falta pedirle nada más." };
    } else {
      // Pedido a mano desde el panel: sale aunque ya se haya mandado. Si no corresponde, avisarAlComprador dice por qué.
      const resultado = await avisarAlComprador(orderId, "opinion", { reenviar: true });
      envio = resultado.enviado ? { enviado: true, motivo: null } : { enviado: false, motivo: resultado.motivo };
    }
  }

  const freno = await frenoDe(orderId);
  // El enlace se pasa solo si con él se puede opinar, y nunca a quien pidió que no le pidamos más opiniones.
  const disponible = !noDisponible(freno) && freno !== "frenado";
  const { data: anotado, error: errorDelMail } = await supabase
    .from("avisos_al_comprador")
    .select("enviado_en, confirmado_en")
    .eq("order_id", orderId)
    .eq("tipo", "opinion")
    .maybeSingle();
  if (errorDelMail) throw new Error(errorDelMail.message);
  const mail = anotado as { enviado_en: string | null; confirmado_en: string | null } | null;

  const respuesta: PedidoDeOpinion = {
    numero: compra.order_number,
    disponible,
    motivo: disponible ? null : (MOTIVO_PARA_EL_PANEL[freno ?? ""] ?? "A esta compra no se le puede pedir la opinión ahora."),
    enlace: disponible ? `${sitioPublico()}/opinar?t=${await tokenParaOpinar(orderId)}` : null,
    mail: {
      // Sin email no hay mail, pero el enlace se puede pasar igual por WhatsApp.
      se_puede: freno === null,
      motivo: freno === "sin_email" ? "La compra no tiene email: pasale el enlace por WhatsApp." : null,
      enviado_en: mail?.enviado_en ?? null,
      confirmado: Boolean(mail?.confirmado_en),
    },
    opiniones: (ya.tienda ? 1 : 0) + ya.productos.size,
    queda_por_opinar: quedaPorOpinar,
    ...(envio ? { envio } : {}),
  };
  return ok(res, respuesta);
}

const RECURSOS: Record<string, (req: VercelRequest, res: VercelResponse) => Promise<unknown>> = { correr, formulario, enviar, frenar, revisar, pedir };

export default async function handler(req: VercelRequest, res: VercelResponse) {
  // Todo es de una compra o del panel: que ninguna respuesta quede guardada en un intermediario.
  res.setHeader("Cache-Control", "no-store");
  const recurso = typeof req.query.recurso === "string" ? req.query.recurso : "";
  const manejador = Object.prototype.hasOwnProperty.call(RECURSOS, recurso) ? RECURSOS[recurso] : undefined;
  if (!manejador) return fail(res, "No existe ese recurso.", 404);
  try {
    return await manejador(req, res);
  } catch (e: unknown) {
    console.error("[opiniones]", recurso, e instanceof Error ? e.message : e);
    return fail(res, "No se pudo completar. Probá de nuevo en un rato.", 500);
  }
}
