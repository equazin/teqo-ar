import type { VercelRequest, VercelResponse } from "@vercel/node";
import type { z } from "zod";

import { claveDeCifrado, claveDerivada, cifrar, firmaCon, hayClaveDeCifrado, igualesEnTiempoConstante, valorAlAzar } from "../_shared/cifrado.js";
import { esFotoReal } from "../_shared/fotosReglas.js";
import { fail, methodNotAllowed, ok } from "../_shared/http.js";
import {
  aCentavos,
  ajustesDeLaFila,
  aPesos,
  armarProducto,
  armarState,
  buscarPrecioSugerido,
  calcularGanancia,
  CLAVE_DE_LA_TAREA,
  columnasDeLaLectura,
  columnasDelError,
  columnasDelSugerido,
  conLaSugerencia,
  COOKIE_DEL_INTENTO,
  costoDeLaFila,
  cuentaDelPanel,
  DESTINO_DEL_RETORNO,
  direccionDeRetorno,
  direccionParaVincular,
  dominioDe,
  errorDelModulo,
  ERRORES,
  esquemaDeCalcular,
  esquemaDeCategoria,
  esquemaDeCotizar,
  esquemaDeDesvincular,
  esquemaDeProducto,
  esquemaDeVincular,
  gananciaDelPanel,
  IMPIDEN_COTIZAR,
  intentoDelPanel,
  leerState,
  mensajeDeValidacion,
  MINUTOS_DEL_STATE,
  OPCION_POR_DEFECTO,
  paqueteDe,
  PEDIDOS_A_LA_VEZ,
  PrecioInvalido,
  PRESUPUESTO_DE_LECTURA_MS,
  reglasDe,
  RespuestaInesperada,
  SITIO,
  tachar,
  TAREA_DE_LA_BASE,
  USO_DE_LA_CLAVE_DEL_STATE,
  validarAjustes,
  validarProducto,
  vencimientoDelState,
  type AjustesDeMercadoLibre,
  type CodigoDeError,
  type ContextoDeLosProductos,
  type CorridaDeMantener,
  type CostoDeAir,
  type DatosDelProducto,
  type FilaDeAirParaMercadoLibre,
  type FilaDeCuenta,
  type FilaDeIntento,
  type FilaDeProducto,
  type FirmaDelState,
  type LecturaHecha,
  type MedidasDeEnvio,
  type OpcionDeCuotas,
  type PedidoDeCotizacion,
  type ProductoDeMercadoLibre,
  type RespuestaDeAjustes,
  type RespuestaDeCalcular,
  type RespuestaDeCategoria,
  type RespuestaDeCotizar,
  type RespuestaDeCuenta,
  type RespuestaDeDesvincular,
  type RespuestaDeProducto,
  type RespuestaDeProductos,
  type RespuestaDeVincular,
  type ResultadoDelIntento,
} from "../_shared/mercadolibreReglas.js";
import {
  canjearCodigo,
  configuracion,
  cotizarAUnPrecio,
  crearCliente,
  ErrorDeMercadoLibre,
  lectorConToken,
  leerCategoriaDeMercadoLibre,
  leerFilaDeLaCuenta,
  leerMiCuenta,
  leerModalidadDeEnvio,
  sugerirCategorias,
  variablesQueFaltan,
  type ClienteDeMercadoLibre,
} from "../_shared/mercadolibreServidor.js";
import { getRoleFromRequest } from "../_shared/roles.js";
import { getSupabaseAdmin, getSupabaseClient } from "../_shared/supabaseServer.js";
import { gtinValido } from "./feed.js";

/**
 * Mercado Libre, etapa 1: la conexión y la ganancia por producto. Solo lee: no publica ni cambia nada allá.
 * /api/tienda?modulo=mercadolibre&recurso=... (docs/plan-mercadolibre.md, 3.4 y 3.6)
 *   GET  cuenta             panel: qué falta configurar, la cuenta vinculada y el último intento
 *   POST vincular           panel: arma la dirección de Mercado Libre a la que va el navegador a dar el permiso
 *   GET  retorno            público: la vuelta de Mercado Libre, por /api/mercadolibre/retorno. La protegen el state
 *                           firmado, que sirve una sola vez, y la cookie del navegador que empezó. Siempre vuelve al panel
 *   POST desvincular        panel: da de baja el permiso y borra los tokens
 *   GET  ajustes / PATCH    panel: ganancia objetivo y mínima, impuestos estimados, embalaje, publicidad
 *   GET  productos          panel: los productos de AIR con su costo, su stock y su cuenta
 *   PATCH producto          panel: categoría, modelo, tipo de publicación y precio de uno
 *   POST cotizar            panel: lee de Mercado Libre el cargo y el envío, y los guarda. No cambia el precio guardado
 *   POST calcular           panel: la cuenta a un precio de prueba, con cargos leídos en el momento. No guarda nada
 *   GET  categoria          panel: las categorías que Mercado Libre sugiere para un producto
 *   GET, POST mantener      la base (mercadolibre_mantener_correr, una vez por día) con una clave que sirve una sola
 *                           vez (x-teqo-llamada), o el panel: mantiene vivo el permiso y relee la cuenta
 *
 * Todo lo del panel es solo para administradores: trae el costo y la ganancia.
 */

/** Cuánto puede usar un pedido hablando con Mercado Libre: Vercel corta a los 60 segundos. */
const TIEMPO_DEL_PEDIDO_MS = 55_000;
/** Guardar una categoría o desvincular no espera tanto: si Mercado Libre no contesta, se sigue sin él. */
const TIEMPO_CORTO_MS = 25_000;

type Extra = { mensaje?: string; dominio?: string } & Record<string, unknown>;

/** Un pedido que no se puede atender, con su código de ERRORES. */
class Rechazo extends Error {
  constructor(
    readonly codigo: CodigoDeError,
    readonly extra: Extra = {},
  ) {
    super(codigo);
  }
}

interface Pedido {
  req: VercelRequest;
  res: VercelResponse;
  /** Quien lo hace, ya comprobado que es administrador. */
  userId: string;
  empezo: number;
}

// ── Piezas comunes ──────────────────────────────────────────────────────────

const sitio = () => (process.env.VITE_SITE_URL?.trim() || process.env.API_ALLOWED_ORIGIN?.split(",")[0]?.trim() || "").replace(/\/$/, "");

const primero = (valor: string | string[] | undefined): string => (Array.isArray(valor) ? (valor[0] ?? "") : (valor ?? ""));

const numeroONulo = (valor: unknown): number | null => {
  if (valor === null || valor === undefined || valor === "") return null;
  const n = Number(valor);
  return Number.isFinite(n) ? n : null;
};

/** Si el error es de Mercado Libre o de la cuenta, su código; si no, "error". */
function codigoDe(e: unknown): CodigoDeError {
  if (e instanceof Rechazo || e instanceof ErrorDeMercadoLibre) return e.codigo;
  return e instanceof RespuestaInesperada ? "respuesta_inesperada" : "error";
}

/** Al registro va solo el mensaje, sin nada que tenga forma de token. */
function anotar(recurso: string, e: unknown): void {
  console.error("[mercadolibre]", recurso, tachar(e instanceof Error ? e.message : "Falló sin decir por qué."));
}

/** Los que se explican solos en la pantalla no van al registro. */
const SE_ANOTAN: readonly CodigoDeError[] = ["mercadolibre_no_responde", "mercadolibre_rechazo", "respuesta_inesperada", "error"];

/**
 * Un 401 o un 403 de Mercado Libre: a la aplicación le falta un permiso o el que tiene no sirve. Le pasa a cualquier
 * producto, y seguir pidiendo puede terminar en un bloqueo de la aplicación.
 */
const esFaltaDePermiso = (e: unknown): boolean => e instanceof ErrorDeMercadoLibre && e.codigo === "mercadolibre_rechazo" && (e.estado === 401 || e.estado === 403);
const AVISO_DE_PERMISO = "Mercado Libre no le da permiso a Teqo para leer estos datos. Revisá los permisos de la aplicación en Mercado Libre; si los cambiás, volvé a vincular la cuenta desde Ajustes.";

function responderError(res: VercelResponse, recurso: string, e: unknown) {
  const codigo = codigoDe(e);
  if (SE_ANOTAN.includes(codigo)) anotar(recurso, e);
  const extra: Extra = esFaltaDePermiso(e) ? { mensaje: AVISO_DE_PERMISO } : {};
  const { estado, error, details } = errorDelModulo(codigo, e instanceof Rechazo ? e.extra : extra);
  return fail(res, error, estado, details);
}

/** Vercel arma el cuerpo recién al leerlo y tira si no es un JSON válido. */
function cuerpoDe(req: VercelRequest): unknown {
  try {
    return req.body ?? {};
  } catch {
    throw new Rechazo("datos_invalidos");
  }
}

/** Lo que valida con un esquema de las reglas, o 400 con el primer problema. */
function validado<T>(esquema: z.ZodType<T, z.ZodTypeDef, unknown>, datos: unknown): T {
  const leido = esquema.safeParse(datos);
  if (leido.success === false) throw new Rechazo("datos_invalidos", { mensaje: mensajeDeValidacion(leido.error) });
  return leido.data;
}

async function quienPide(req: VercelRequest): Promise<string | null> {
  const supabase = getSupabaseClient(req);
  if ((await getRoleFromRequest(req, supabase)) !== "admin") return null;
  const token = req.headers.authorization?.replace(/^Bearer /, "") ?? "";
  return (await supabase.auth.getUser(token)).data.user?.id ?? null;
}

/** Lo que hizo una persona, para el registro de actividad. Si no se puede anotar, lo hecho queda igual. */
async function anotarActividad(userId: string, action: string, entityId: string): Promise<void> {
  const { error } = await getSupabaseAdmin().from("activity_logs").insert({ user_id: userId, action, entity_type: "mercadolibre", entity_id: entityId, metadata: {} });
  if (error) anotar(action, new Error(error.message));
}

/** Tira si la base falló: la respuesta de Supabase trae el error en vez de tirarlo. */
function sinError<T>({ data, error }: { data: T; error: { message: string } | null }): T {
  if (error) throw new Error(error.message);
  return data;
}

async function leerAjustes(): Promise<AjustesDeMercadoLibre> {
  const fila = sinError(await getSupabaseAdmin().from("mercadolibre_ajustes").select("*").eq("id", 1).maybeSingle());
  return ajustesDeLaFila((fila ?? {}) as Record<string, unknown>);
}

async function leerDolar(): Promise<number | null> {
  const dolar = numeroONulo(sinError(await getSupabaseAdmin().rpc("dolar_vigente")));
  return dolar !== null && dolar > 0 ? dolar : null;
}

// ── Los productos ───────────────────────────────────────────────────────────

const POR_PAGINA = 1000;
const POR_TANDA = 200;

const COLUMNAS_DE_AIR =
  "product_id, external_id, source_cost_price, source_currency, impuesto_interno, impuesto_interno_alicuota, stock_por_deposito, stock_reserved, price_multiplier, active, last_synced_at";
const COLUMNAS_DEL_PRODUCTO =
  "id, name, name_custom, name_original, sku, brand_id, brand_name, image, images, weight_kg, iva_rate, stock_reserved, supplier_multiplier, category_id, ean:specs->>ean, marca_del_mayorista:specs->>supplier_brand";

interface FilaDeLaTienda {
  id: number;
  name: string;
  name_custom: string | null;
  name_original: string | null;
  sku: string | null;
  brand_id: string | null;
  brand_name: string | null;
  image: string | null;
  images: unknown;
  weight_kg: number | string | null;
  iva_rate: number | string | null;
  stock_reserved: number | null;
  supplier_multiplier: number | string | null;
  category_id: number | null;
  ean: string | null;
  marca_del_mayorista: string | null;
}

type FilaDeAir = FilaDeAirParaMercadoLibre & { product_id: number };

/** Las filas de AIR vinculadas a un producto: todas, o las de los productos pedidos. */
async function filasDeAir(ids: number[] | null): Promise<FilaDeAir[]> {
  const supabase = getSupabaseAdmin();
  const proveedores = (sinError(await supabase.from("suppliers").select("id, name")) ?? []) as Array<{ id: string; name: string }>;
  // El mismo nombre que busca la sincronización (filasDelProveedor de api/_tienda/sincronizacion.ts).
  const air = proveedores.find((p) => p.name.toLowerCase().replace(/\s+/g, "") === "air");
  if (!air) return [];
  const filas: FilaDeAir[] = [];
  // De a mil: la API corta cada respuesta en 1000 filas.
  for (let desde = 0; ; desde += POR_PAGINA) {
    let consulta = supabase.from("product_suppliers").select(COLUMNAS_DE_AIR).eq("supplier_id", air.id);
    if (ids) consulta = consulta.in("product_id", ids);
    const pagina = (sinError(await consulta.order("id", { ascending: true }).range(desde, desde + POR_PAGINA - 1)) ?? []) as unknown as FilaDeAir[];
    filas.push(...pagina);
    if (pagina.length < POR_PAGINA) break;
  }
  return filas.filter((f) => f.external_id?.trim());
}

/** Las medidas de cada categoría o, si no tiene, las de su categoría padre. La caja por defecto no se usa. */
async function leerMedidas(): Promise<(categoria: number | null) => MedidasDeEnvio | null> {
  const supabase = getSupabaseAdmin();
  const [medidas, categorias] = await Promise.all([
    supabase.from("envio_medidas").select("categoria_id, alto_cm, ancho_cm, largo_cm"),
    supabase.from("categories").select("id, parent_id"),
  ]);
  const cajas = new Map(((sinError(medidas) ?? []) as Array<Record<"categoria_id" | "alto_cm" | "ancho_cm" | "largo_cm", number>>).map((m) => [Number(m.categoria_id), m]));
  const padres = new Map(((sinError(categorias) ?? []) as Array<{ id: number; parent_id: number | null }>).map((c) => [Number(c.id), c.parent_id === null ? null : Number(c.parent_id)]));
  return (categoria) => {
    if (categoria === null) return null;
    const propia = cajas.get(Number(categoria));
    const padre = padres.get(Number(categoria)) ?? null;
    const caja = propia ?? (padre === null ? undefined : cajas.get(padre));
    if (!caja) return null;
    return { altoCm: Number(caja.alto_cm), anchoCm: Number(caja.ancho_cm), largoCm: Number(caja.largo_cm), origen: propia ? "categoria" : "categoria_padre" };
  };
}

/** Los nombres de las marcas de los productos que solo tienen su número. */
async function leerMarcas(productos: FilaDeLaTienda[]): Promise<Map<string, string>> {
  const ids = [...new Set(productos.filter((p) => !p.brand_name?.trim() && p.brand_id !== null).map((p) => p.brand_id as string))];
  const marcas = new Map<string, string>();
  for (let i = 0; i < ids.length; i += POR_TANDA) {
    const filas = (sinError(await getSupabaseAdmin().from("brands").select("id, name").in("id", ids.slice(i, i + POR_TANDA))) ?? []) as Array<{ id: string; name: string }>;
    for (const f of filas) marcas.set(f.id, f.name);
  }
  return marcas;
}

/**
 * Los productos de AIR con todo lo que mira `armarProducto`. Sin `ids`, los publicados en la tienda; con `ids`, esos,
 * y el que no es de AIR no vuelve.
 */
async function leerProductos(ids: number[] | null): Promise<DatosDelProducto[]> {
  const supabase = getSupabaseAdmin();
  const [filas, medidasDe] = await Promise.all([filasDeAir(ids), leerMedidas()]);
  const deAir = new Map(filas.map((f) => [Number(f.product_id), f]));
  const suyos = [...deAir.keys()];
  const productos: FilaDeLaTienda[] = [];
  const guardados = new Map<number, FilaDeProducto>();
  for (let i = 0; i < suyos.length; i += POR_TANDA) {
    const tanda = suyos.slice(i, i + POR_TANDA);
    let consulta = supabase.from("products").select(COLUMNAS_DEL_PRODUCTO).in("id", tanda);
    if (!ids) consulta = consulta.eq("active", true).eq("publicado", true);
    const [dela, propios] = await Promise.all([consulta, supabase.from("mercadolibre_productos").select("*").in("product_id", tanda)]);
    productos.push(...((sinError(dela) ?? []) as unknown as FilaDeLaTienda[]));
    for (const g of (sinError(propios) ?? []) as FilaDeProducto[]) guardados.set(Number(g.product_id), g);
  }
  const marcas = await leerMarcas(productos);

  return productos.map((p) => {
    const id = Number(p.id);
    const imagenes = [...(Array.isArray(p.images) ? (p.images as unknown[]) : []), p.image].filter(esFotoReal);
    return {
      producto: {
        id,
        nombre: p.name_custom?.trim() || p.name_original?.trim() || p.name,
        sku: p.sku,
        // El mismo orden que la tienda (vista tienda_productos).
        marca: p.brand_name?.trim() || marcas.get(p.brand_id ?? "") || p.marca_del_mayorista?.trim() || null,
        imagen: imagenes[0] ?? null,
        fotos: new Set(imagenes).size,
        codigoDeBarras: gtinValido(p.ean),
        pesoKg: numeroONulo(p.weight_kg),
        ivaPct: numeroONulo(p.iva_rate),
        stockReservado: numeroONulo(p.stock_reserved),
        multiplicador: numeroONulo(p.supplier_multiplier),
      },
      fila: deAir.get(id) as FilaDeAir,
      medidas: medidasDe(p.category_id),
      guardado: guardados.get(id) ?? null,
    };
  });
}

async function leerUnProducto(id: number): Promise<DatosDelProducto> {
  const [datos] = await leerProductos([id]);
  if (!datos) throw new Rechazo("producto_desconocido");
  return datos;
}

/**
 * Guarda columnas de un producto y devuelve la fila como quedó. Primero se actualiza y recién si no había fila se
 * crea: un upsert con solo la opción de cuotas no pasaría el control de la tabla, que la pide junto con el tipo.
 */
async function guardarProducto(productId: number, columnas: Partial<FilaDeProducto>, userId: string): Promise<FilaDeProducto> {
  const tabla = () => getSupabaseAdmin().from("mercadolibre_productos");
  const valores = { ...columnas, actualizado_en: new Date().toISOString(), actualizado_por: userId };
  const actualizada = sinError(await tabla().update(valores).eq("product_id", productId).select("*").maybeSingle());
  if (actualizada) return actualizada as FilaDeProducto;
  return sinError(await tabla().upsert({ product_id: productId, ...valores }, { onConflict: "product_id" }).select("*").single()) as FilaDeProducto;
}

async function leerContexto({ vendedorId, modalidad }: Pick<ContextoDeLosProductos, "vendedorId" | "modalidad">): Promise<ContextoDeLosProductos> {
  const [ajustes, dolar] = await Promise.all([leerAjustes(), leerDolar()]);
  return { ajustes, dolar, vendedorId, modalidad, ahora: new Date() };
}

/** De quién es la cuenta vinculada y su modalidad, para saber si una lectura guardada sigue sirviendo. */
const deLaCuenta = (cuenta: FilaDeCuenta | null) => ({ vendedorId: cuenta?.vendedor_id ?? null, modalidad: cuenta?.modalidad_de_envio ?? null });

// ── Leer los cargos ─────────────────────────────────────────────────────────

/** Los errores que no son de un producto sino de la conexión: cortan el pedido entero. */
const DE_LA_CONEXION: readonly CodigoDeError[] = ["falta_configurar", "sin_cuenta", "cuenta_caida", "aplicacion_bloqueada"];

/**
 * Todo lo que tiene que estar antes de leer un cargo: las variables, la cuenta, un token que sirva y la modalidad de
 * envío, que si falta se lee en el momento y queda guardada.
 */
async function conexionParaLeer(empezo: number): Promise<{ cliente: ClienteDeMercadoLibre; vendedorId: string; modalidad: string }> {
  const cliente = crearCliente({ hasta: empezo + TIEMPO_DEL_PEDIDO_MS });
  const vendedorId = await cliente.vendedorId();
  const guardada = deLaCuenta(await leerFilaDeLaCuenta());
  // Si en el medio vincularon otra cuenta, la modalidad guardada es de esa.
  if (guardada.modalidad && guardada.vendedorId === vendedorId) return { cliente, vendedorId, modalidad: guardada.modalidad };
  let modalidad: string | null = null;
  try {
    modalidad = await leerModalidadDeEnvio(cliente, vendedorId);
  } catch (e: unknown) {
    if (DE_LA_CONEXION.includes(codigoDe(e))) throw e;
    anotar("modalidad", e);
    throw new Rechazo("sin_modalidad");
  }
  if (!modalidad) throw new Rechazo("sin_modalidad", { mensaje: "Mercado Libre no informa una modalidad de Mercado Envíos activa en la cuenta: sin eso no se cotiza ningún producto." });
  await guardarLecturaDeLaCuenta(vendedorId, { modalidad_de_envio: modalidad, modalidad_leida_en: new Date().toISOString() });
  return { cliente, vendedorId, modalidad };
}

/** Solo si sigue siendo la misma cuenta: en el medio pudieron vincular otra. */
async function guardarLecturaDeLaCuenta(vendedorId: string, columnas: Partial<FilaDeCuenta>): Promise<void> {
  const { error } = await getSupabaseAdmin()
    .from("mercadolibre_cuenta")
    .update({ ...columnas, actualizado_en: new Date().toISOString() })
    .eq("id", 1)
    .eq("vendedor_id", vendedorId);
  if (error) throw new Error(error.message);
}

/** Lo que se le manda a Mercado Libre por un producto, sin el precio, y su costo. Nulo si le falta algo. */
function pedidoDelProducto(datos: DatosDelProducto, contexto: ContextoDeLosProductos, armado: ProductoDeMercadoLibre, opcion: OpcionDeCuotas): { pedido: Omit<PedidoDeCotizacion, "precio">; costo: CostoDeAir } | null {
  const paquete = paqueteDe(datos.producto.pesoKg, datos.medidas);
  const costo = costoDeLaFila(datos.fila, datos.producto.ivaPct, contexto.dolar);
  if (!armado.se_puede_cotizar || !paquete || !armado.categoria_id || contexto.vendedorId === null || contexto.modalidad === null || costo.ok === false) return null;
  return { pedido: { vendedorId: contexto.vendedorId, categoriaId: armado.categoria_id, opcion, modalidad: contexto.modalidad, paquete }, costo: costo.costo };
}

/** Por qué se deja de leer: el código que va en `cortada`. Nulo si el problema es de ese producto solo. */
function corteDe(e: unknown): Exclude<RespuestaDeCotizar["cortada"], null> | null {
  if (!(e instanceof ErrorDeMercadoLibre) || e.codigo !== "mercadolibre_no_responde") return null;
  if (e.sinTiempo) return "tiempo";
  return e.estado === 429 ? "limite" : "sin_respuesta";
}

/** Qué queda escrito en el producto cuando su lectura falla. Nulo si el problema no es de ese producto. */
function mensajeDeLaLectura(e: unknown): string | null {
  if (e instanceof PrecioInvalido) return ERRORES.ningun_precio_alcanza.mensaje;
  if (esFaltaDePermiso(e)) return null;
  const codigo = codigoDe(e);
  // Con el estado y el motivo que dio Mercado Libre, ya sin secretos: es lo que dice qué corregir en ese producto.
  return codigo === "mercadolibre_rechazo" || codigo === "respuesta_inesperada" ? (e as Error).message : null;
}

/** Lee los cargos de un producto a su precio, o al sugerido, y guarda la lectura. No toca el precio guardado. */
async function leerCargos(cliente: ClienteDeMercadoLibre, datos: DatosDelProducto, contexto: ContextoDeLosProductos, sugerido: boolean, redondeoPesos: number, userId: string): Promise<ProductoDeMercadoLibre> {
  const armado = armarProducto(datos, contexto);
  const listo = pedidoDelProducto(datos, contexto, armado, armado.opcion_de_cuotas);
  // La pantalla ya muestra qué le falta.
  if (!listo) return armado;

  const hechas = new Map<number, Pick<LecturaHecha, "pedido" | "envio" | "cargo">>();
  const leer = async (precio: number) => {
    const pedido = { ...listo.pedido, precio };
    const lectura = { pedido, ...(await cotizarAUnPrecio(cliente, pedido)) };
    hechas.set(precio, lectura);
    return lectura;
  };

  let columnas: Partial<FilaDeProducto>;
  try {
    if (armado.precio_ars !== null && !sugerido) {
      const lectura = await leer(aCentavos(armado.precio_ars));
      columnas = columnasDeLaLectura({ ...lectura, dolar: contexto.dolar, origen: "precio_guardado" }, new Date());
    } else {
      const encontrado = await buscarPrecioSugerido({ ...reglasDe(contexto.ajustes), costo: listo.costo, redondeoPesos }, async (precio) => {
        const { envio, cargo } = await leer(precio);
        return { precio, cargo: cargo.cargo, envio: envio.costo, cargoPct: cargo.cargoPct };
      });
      const lectura = encontrado.ok ? hechas.get(encontrado.precio) : undefined;
      columnas =
        encontrado.ok && lectura
          ? columnasDelSugerido(columnasDeLaLectura({ ...lectura, dolar: contexto.dolar, origen: "precio_sugerido", converge: encontrado.converge }, new Date()), armado.precio_ars)
          : columnasDelError(ERRORES.ningun_precio_alcanza.mensaje, new Date());
    }
  } catch (e: unknown) {
    const mensaje = mensajeDeLaLectura(e);
    if (mensaje === null) throw e;
    columnas = columnasDelError(mensaje, new Date());
  }
  return armarProducto({ ...datos, guardado: await guardarProducto(datos.producto.id, columnas, userId) }, contexto);
}

/** El redondeo de la tienda, llevado a lo que aceptan las reglas: de 1 a 100.000 pesos, sin decimales. */
async function leerRedondeo(): Promise<number> {
  const fila = sinError(await getSupabaseAdmin().from("tienda_configuracion").select("valor").eq("clave", "redondeo_pesos").maybeSingle()) as { valor: unknown } | null;
  return Math.min(Math.max(Math.round(Number(fila?.valor ?? 10) || 10), 1), 100_000);
}

async function cotizar({ req, res, userId, empezo }: Pedido) {
  const pedido = validado(esquemaDeCotizar, cuerpoDe(req));
  const { cliente, ...cuenta } = await conexionParaLeer(empezo);
  const ids = [...new Set(pedido.product_ids)];
  const [contexto, encontrados, redondeo] = await Promise.all([leerContexto(cuenta), leerProductos(ids), leerRedondeo()]);
  const porId = new Map(encontrados.map((d) => [d.producto.id, d]));
  if (ids.some((id) => !porId.has(id))) throw new Rechazo("producto_desconocido");

  const listos = new Map<number, ProductoDeMercadoLibre>();
  const cola = [...ids];
  let cortada: RespuestaDeCotizar["cortada"] = null;
  let falla: { error: unknown } | null = null;
  const trabajar = async (): Promise<void> => {
    while (cola.length > 0 && !cortada && !falla) {
      if (Date.now() - empezo > PRESUPUESTO_DE_LECTURA_MS) {
        cortada = "tiempo";
        return;
      }
      const id = cola.shift() as number;
      try {
        listos.set(id, await leerCargos(cliente, porId.get(id) as DatosDelProducto, contexto, pedido.precio === "sugerido", redondeo, userId));
      } catch (e: unknown) {
        const corte = corteDe(e);
        if (corte) {
          anotar("cotizar", e);
          cortada ??= corte;
        } else falla ??= { error: e };
      }
    }
  };
  await Promise.all(Array.from({ length: PEDIDOS_A_LA_VEZ }, trabajar));
  if (falla) throw (falla as { error: unknown }).error;

  const pendientes = ids.filter((id) => !listos.has(id));
  // Con "tiempo" la pantalla vuelve a pedir sola: si no se avanzó nada, se repetiría sin fin.
  if (cortada === "tiempo" && listos.size === 0) cortada = "sin_respuesta";
  const respuesta: RespuestaDeCotizar = { productos: ids.flatMap((id) => listos.get(id) ?? []), pendientes, cortada, dolar: contexto.dolar };
  return ok(res, respuesta);
}

async function calcular({ req, res, empezo }: Pedido) {
  const pedido = validado(esquemaDeCalcular, cuerpoDe(req));
  const { cliente, ...cuenta } = await conexionParaLeer(empezo);
  const [contexto, datos] = await Promise.all([leerContexto(cuenta), leerUnProducto(pedido.product_id)]);
  const armado = armarProducto(datos, contexto);
  const opcion = pedido.opcion_de_cuotas ?? (pedido.tipo_de_publicacion ? OPCION_POR_DEFECTO[pedido.tipo_de_publicacion] : armado.opcion_de_cuotas);
  const listo = pedidoDelProducto(datos, contexto, armado, opcion);
  if (!listo) {
    const costo = costoDeLaFila(datos.fila, datos.producto.ivaPct, contexto.dolar);
    throw new Rechazo("no_se_puede_cotizar", { faltantes: armado.faltantes.filter((f) => IMPIDEN_COTIZAR.includes(f)), motivo: costo.ok === false ? costo.motivo : null });
  }

  const precio = aCentavos(pedido.precio_ars);
  const { envio, cargo } = await cotizarAUnPrecio(cliente, { ...listo.pedido, precio });
  const respuesta: RespuestaDeCalcular = {
    ganancia: gananciaDelPanel(precio, calcularGanancia({ ...reglasDe(contexto.ajustes), precio, cargo: cargo.cargo, envio: envio.costo, costo: listo.costo })),
    lectura: {
      leida_en: new Date().toISOString(),
      precio_ars: aPesos(precio),
      cargo_ars: aPesos(cargo.cargo),
      cargo_pct: cargo.cargoPct,
      costo_fijo_ars: cargo.costoFijo === null ? null : aPesos(cargo.costoFijo),
      envio_ars: aPesos(envio.costo),
      peso_facturable_g: envio.pesoFacturable,
      origen: "prueba",
      converge: null,
      estado: "al_dia",
    },
    dolar: contexto.dolar,
  };
  return ok(res, respuesta);
}

// ── Los productos y los ajustes del panel ───────────────────────────────────

async function productos({ res }: Pedido) {
  const cuenta = await leerFilaDeLaCuenta();
  const [contexto, datos] = await Promise.all([leerContexto(deLaCuenta(cuenta)), leerProductos(null)]);
  const respuesta: RespuestaDeProductos = {
    productos: datos.map((d) => armarProducto(d, contexto)).sort((a, b) => a.nombre.localeCompare(b.nombre, "es")),
    ajustes: contexto.ajustes,
    dolar: contexto.dolar,
    conexion: variablesQueFaltan().length > 0 ? "falta_configurar" : (cuenta?.estado ?? "sin_vincular"),
    modalidad_de_envio: contexto.modalidad,
  };
  return ok(res, respuesta);
}

/**
 * El nombre de la categoría según Mercado Libre, o nulo si no se le pudo preguntar: en ese caso se guarda lo que
 * llegó. Una categoría que no existe o que tiene otras adentro no se guarda, porque ahí no se puede publicar.
 */
async function comprobarCategoria(id: string, empezo: number): Promise<string | null> {
  try {
    const { nombre, sePublica } = await leerCategoriaDeMercadoLibre(crearCliente({ hasta: empezo + TIEMPO_CORTO_MS }), id);
    if (!sePublica) throw new Rechazo("datos_invalidos", { mensaje: "Esa categoría no es final: elegí una más específica." });
    return nombre;
  } catch (e: unknown) {
    if (e instanceof ErrorDeMercadoLibre && e.estado === 404) throw new Rechazo("datos_invalidos", { mensaje: "Esa categoría no existe en Mercado Libre." });
    if (e instanceof ErrorDeMercadoLibre || e instanceof RespuestaInesperada) return null;
    throw e;
  }
}

async function producto({ req, res, userId, empezo }: Pedido) {
  const cuerpo = cuerpoDe(req);
  const { product_id: id } = validado(esquemaDeProducto, cuerpo);
  const datos = await leerUnProducto(id);
  const leido = validarProducto(datos.guardado, cuerpo);
  if (leido.ok === false) throw new Rechazo("datos_invalidos", { mensaje: leido.error });

  const columnas = { ...leido.columnas };
  if (columnas.categoria_id && columnas.categoria_id !== datos.guardado?.categoria_id) {
    const nombre = await comprobarCategoria(columnas.categoria_id, empezo);
    if (nombre) columnas.categoria_nombre = nombre.slice(0, 200);
  }
  const guardado = await guardarProducto(id, conLaSugerencia(datos.guardado, columnas), userId);
  const contexto = await leerContexto(deLaCuenta(await leerFilaDeLaCuenta()));
  const respuesta: RespuestaDeProducto = { producto: armarProducto({ ...datos, guardado }, contexto), dolar: contexto.dolar };
  return ok(res, respuesta);
}

async function ajustes({ req, res, userId }: Pedido) {
  if (req.method === "GET") return ok(res, { ajustes: await leerAjustes() } satisfies RespuestaDeAjustes);
  const leido = validarAjustes(await leerAjustes(), cuerpoDe(req));
  if (leido.ok === false) throw new Rechazo("datos_invalidos", { mensaje: leido.error });
  const fila = sinError(
    await getSupabaseAdmin()
      .from("mercadolibre_ajustes")
      .update({ ...leido.cambios, actualizado_en: new Date().toISOString(), actualizado_por: userId })
      .eq("id", 1)
      .select("*")
      .single(),
  );
  await anotarActividad(userId, "guardar_ajustes_de_mercadolibre", "ajustes");
  return ok(res, { ajustes: ajustesDeLaFila(fila as Record<string, unknown>) } satisfies RespuestaDeAjustes);
}

async function categoria({ req, res, empezo }: Pedido) {
  const pedido = validado(esquemaDeCategoria, req.query);
  const cliente = crearCliente({ hasta: empezo + TIEMPO_DEL_PEDIDO_MS });
  await cliente.vendedorId();
  const { producto: p } = await leerUnProducto(pedido.product_id);
  const respuesta: RespuestaDeCategoria = { sugerencias: await sugerirCategorias(cliente, p.nombre) };
  return ok(res, respuesta);
}

// ── La cuenta ───────────────────────────────────────────────────────────────

async function cuenta({ res }: Pedido) {
  const supabase = getSupabaseAdmin();
  const [fila, intentos, tarea] = await Promise.all([
    leerFilaDeLaCuenta(),
    supabase.from("mercadolibre_intentos").select("creado_en, vence_en, usado_en, resultado").order("creado_en", { ascending: false }).limit(1),
    supabase.from("tienda_tareas").select("valor").eq("clave", CLAVE_DE_LA_TAREA).maybeSingle(),
  ]);
  const ultimo = ((sinError(intentos) ?? []) as FilaDeIntento[])[0];
  const corrida = sinError(tarea) as { valor: CorridaDeMantener } | null;
  const faltan = variablesQueFaltan();
  const base = sitio();
  const respuesta: RespuestaDeCuenta = {
    configurado: faltan.length === 0,
    faltan,
    direccion_de_retorno: base ? direccionDeRetorno(base) : null,
    dominio_para_vincular: dominioDe(base),
    cuenta: fila ? cuentaDelPanel(fila) : null,
    ultimo_intento: ultimo ? intentoDelPanel(ultimo, new Date()) : null,
    ultima_corrida: corrida?.valor ?? null,
  };
  return ok(res, respuesta);
}

const firmaDelState = (): FirmaDelState => firmaCon(claveDerivada(claveDeCifrado(), USO_DE_LA_CLAVE_DEL_STATE));

/** La cookie del intento. El prefijo __Host- obliga a Secure, a Path=/ y a no llevar dominio. */
const cookieDelIntento = (valor: string, segundos: number) => `${COOKIE_DEL_INTENTO}=${valor}; Path=/; Max-Age=${segundos}; HttpOnly; Secure; SameSite=Lax`;

async function vincular({ req, res, userId }: Pedido) {
  validado(esquemaDeVincular, cuerpoDe(req));
  const config = configuracion();
  const base = sitio();
  if (!base) throw new Rechazo("falta_la_direccion");
  const retorno = direccionDeRetorno(base);
  const dominio = dominioDe(retorno) ?? undefined;
  // La cookie es del dominio donde está abierto el panel, y Mercado Libre vuelve al registrado: tienen que ser el mismo.
  if (dominioDe(primero(req.headers["x-forwarded-host"]).split(",")[0] || req.headers.host) !== dominio) throw new Rechazo("otro_dominio", { dominio });

  const intento = valorAlAzar();
  const venceEn = vencimientoDelState(new Date());
  const { error } = await getSupabaseAdmin().from("mercadolibre_intentos").insert({ valor: intento, usuario_id: userId, vence_en: venceEn.toISOString() });
  if (error) throw new Error(error.message);
  res.setHeader("Set-Cookie", cookieDelIntento(intento, MINUTOS_DEL_STATE * 60));
  const state = armarState(firmaDelState(), { usuarioId: userId, venceEn, intento });
  const respuesta: RespuestaDeVincular = { direccion: direccionParaVincular({ authUrl: config.authUrl, appId: config.appId, direccionDeRetorno: retorno, state }) };
  return ok(res, respuesta);
}

/** La cookie del intento, o vacío. La cabecera se lee a mano: no depende de lo que arme el servidor. */
function cookieGuardada(req: VercelRequest): string {
  for (const parte of (req.headers.cookie ?? "").split(";")) {
    const [nombre, ...valor] = parte.trim().split("=");
    if (nombre === COOKIE_DEL_INTENTO) return valor.join("=");
  }
  return "";
}

/** Lo que falla en una lectura que no hace falta para vincular: queda nulo y lo completa `mantener`. */
async function siSePuede<T>(leer: () => Promise<T | null>): Promise<T | null> {
  try {
    return await leer();
  } catch (e: unknown) {
    anotar("retorno", e);
    return null;
  }
}

/** Con el intento ya usado: canjea el código, comprueba de quién es la cuenta y la guarda. Devuelve cómo terminó. */
async function terminarDeVincular(req: VercelRequest, usuarioId: string, intento: string, empezo: number): Promise<ResultadoDelIntento> {
  if (!igualesEnTiempoConstante(cookieGuardada(req), intento)) return "sin_cookie";
  const supabase = getSupabaseAdmin();
  const perfil = sinError(await supabase.from("profiles").select("role").eq("id", usuarioId).maybeSingle()) as { role: string | null } | null;
  if (perfil?.role?.toLowerCase() !== "admin") return "no_es_administrador";
  const base = sitio();
  if (variablesQueFaltan().length > 0 || !base) return "falta_configurar";
  const code = primero(req.query.code);
  if (!code) return "sin_codigo";

  let tokens;
  try {
    tokens = await canjearCodigo(code, direccionDeRetorno(base));
  } catch (e: unknown) {
    anotar("retorno", e);
    const codigo = codigoDe(e);
    if (codigo === "mercadolibre_rechazo") return "canje_rechazado";
    return codigo === "mercadolibre_no_responde" || codigo === "respuesta_inesperada" ? codigo : "error";
  }
  if (!tokens.renovacion) return "sin_token_de_renovacion";
  const venceEn = new Date(Date.now() + tokens.duraSegundos * 1000);

  const lector = lectorConToken(tokens.acceso, empezo + TIEMPO_DEL_PEDIDO_MS);
  const { usuario, reputacion } = await leerMiCuenta(lector);
  if (tokens.vendedorId !== null && usuario.id !== tokens.vendedorId) return "otro_usuario";
  // Un 206 puede venir sin el sitio: no alcanza para saber de qué país es la cuenta.
  if (!usuario.sitio) return "respuesta_inesperada";
  if (usuario.sitio !== SITIO) return "otro_sitio";
  const modalidad = await siSePuede(() => leerModalidadDeEnvio(lector, usuario.id));

  const { clave } = configuracion();
  const ahora = new Date().toISOString();
  // Todas las columnas: así no queda nada de la cuenta anterior, y una renovación suya en curso ya no puede guardar.
  const fila: FilaDeCuenta = {
    id: 1,
    vendedor_id: usuario.id,
    apodo: usuario.apodo.slice(0, 120),
    sitio: usuario.sitio,
    acceso_cifrado: cifrar(tokens.acceso, clave),
    renovacion_cifrada: cifrar(tokens.renovacion, clave),
    acceso_vence_en: venceEn.toISOString(),
    renovada_en: null,
    permisos: tokens.permisos?.slice(0, 500) ?? null,
    vinculada_por: usuarioId,
    vinculada_en: ahora,
    estado: "vinculada",
    estado_motivo: null,
    estado_en: ahora,
    reputacion,
    reputacion_leida_en: reputacion ? ahora : null,
    modalidad_de_envio: modalidad,
    modalidad_leida_en: modalidad ? ahora : null,
    renovando_hasta: null,
    turno_de_renovacion: null,
    actualizado_en: ahora,
  };
  const { error } = await supabase.from("mercadolibre_cuenta").upsert(fila, { onConflict: "id" });
  if (error) throw new Error(error.message);
  await anotarActividad(usuarioId, "vincular_mercadolibre", usuario.id);
  return "vinculada";
}

/** El navegador vuelve de Mercado Libre. Siempre termina en el panel, sin ningún dato en la dirección. */
async function retorno(req: VercelRequest, res: VercelResponse, empezo: number) {
  res.setHeader("Set-Cookie", cookieDelIntento("", 0));
  try {
    // Sin un state válido y sin usar no se sabe de qué intento es: no hay dónde anotar nada.
    const state = hayClaveDeCifrado() ? leerState(firmaDelState(), primero(req.query.state), new Date()) : null;
    const supabase = getSupabaseAdmin();
    const id = state ? (sinError(await supabase.rpc("mercadolibre_usar_intento", { p_valor: state.intento, p_usuario: state.usuarioId })) as string | null) : null;
    if (state && id) {
      let resultado: ResultadoDelIntento;
      try {
        resultado = await terminarDeVincular(req, state.usuarioId, state.intento, empezo);
      } catch (e: unknown) {
        anotar("retorno", e);
        const codigo = codigoDe(e);
        // Un rechazo acá es de /users/me, con el canje ya hecho: no es "canje_rechazado".
        resultado = codigo === "mercadolibre_no_responde" || codigo === "respuesta_inesperada" ? codigo : "error";
      }
      sinError(await supabase.from("mercadolibre_intentos").update({ resultado }).eq("id", id));
    }
  } catch (e: unknown) {
    anotar("retorno", e);
  }
  return res.redirect(302, DESTINO_DEL_RETORNO);
}

async function desvincular({ req, res, userId, empezo }: Pedido) {
  validado(esquemaDeDesvincular, cuerpoDe(req));
  const fila = await leerFilaDeLaCuenta();
  if (!fila) throw new Rechazo("sin_cuenta");
  let revocada = false;
  try {
    await crearCliente({ hasta: empezo + TIEMPO_CORTO_MS }).revocarPermiso();
    revocada = true;
  } catch (e: unknown) {
    // Los tokens se borran igual: es lo que se pidió, y el panel avisa que del otro lado no se pudo.
    anotar("desvincular", e);
  }
  // Solo esta vinculación: mientras Mercado Libre contestaba pudieron vincular otra cuenta, o la misma de nuevo.
  const { error } = await getSupabaseAdmin().from("mercadolibre_cuenta").delete().eq("id", 1).eq("vendedor_id", fila.vendedor_id).eq("vinculada_en", fila.vinculada_en);
  if (error) throw new Error(error.message);
  await anotarActividad(userId, "desvincular_mercadolibre", fila.vendedor_id);
  const respuesta: RespuestaDeDesvincular = { desvinculada: true, revocada_en_mercadolibre: revocada };
  return ok(res, respuesta);
}

/**
 * Relee la cuenta y la modalidad, renovando el permiso si hace falta. Lo que falló o vino incompleto no pisa lo
 * guardado; una respuesta completa sin ninguna modalidad activa sí borra la que había: ya no se puede cotizar con ella.
 */
async function releerLaCuenta(empezo: number): Promise<void> {
  const cliente = crearCliente({ hasta: empezo + TIEMPO_DEL_PEDIDO_MS });
  const vendedorId = await cliente.vendedorId();
  const [mia, modalidad] = await Promise.allSettled([leerMiCuenta(cliente), leerModalidadDeEnvio(cliente, vendedorId)]);
  const ahora = new Date().toISOString();
  const columnas: Partial<FilaDeCuenta> = {};
  if (mia.status === "fulfilled") {
    columnas.apodo = mia.value.usuario.apodo.slice(0, 120);
    if (mia.value.reputacion) Object.assign(columnas, { reputacion: mia.value.reputacion, reputacion_leida_en: ahora });
  }
  if (modalidad.status === "fulfilled") Object.assign(columnas, { modalidad_de_envio: modalidad.value, modalidad_leida_en: ahora });
  if (Object.keys(columnas).length > 0) await guardarLecturaDeLaCuenta(vendedorId, columnas);
  // Lo que se pudo leer ya quedó guardado; lo que falló se informa.
  const fallo = [mia, modalidad].find((r): r is PromiseRejectedResult => r.status === "rejected");
  if (fallo) throw fallo.reason;
}

async function mantener(req: VercelRequest, res: VercelResponse, empezo: number) {
  const supabase = getSupabaseAdmin();
  const clave = req.headers["x-teqo-llamada"];
  if (clave !== undefined) {
    const valida = typeof clave === "string" && /^[0-9a-f]{64}$/.test(clave) && sinError(await supabase.rpc("tienda_usar_llamada", { p_clave: clave, p_tarea: TAREA_DE_LA_BASE })) === true;
    if (!valida) throw new Rechazo("llamada_invalida");
  } else if (!(await quienPide(req))) throw new Rechazo("solo_administradores");

  let error: CodigoDeError | null = null;
  try {
    await releerLaCuenta(empezo);
  } catch (e: unknown) {
    anotar("mantener", e);
    error = codigoDe(e);
  }
  // Lo lee todo el equipo: solo el código, nunca un mensaje ni un dato de la cuenta.
  const corrida: CorridaDeMantener = { corrio_en: new Date().toISOString(), ok: error === null, error, disparada_por: clave === undefined ? "panel" : "base" };
  const guardada = await supabase.from("tienda_tareas").upsert({ clave: CLAVE_DE_LA_TAREA, valor: corrida, actualizado_en: corrida.corrio_en }, { onConflict: "clave" });
  if (guardada.error) anotar("mantener", new Error(guardada.error.message));
  return ok(res, corrida);
}

// ── El manejador ────────────────────────────────────────────────────────────

type Recurso = { metodos: Array<"GET" | "POST" | "PATCH"> } & (
  | { quien: "administrador"; atender: (pedido: Pedido) => Promise<unknown> }
  /** Se cuida solo: con el state y la cookie, o con la clave de un solo uso. */
  | { quien: "propio"; atender: (req: VercelRequest, res: VercelResponse, empezo: number) => Promise<unknown> }
);

const RECURSOS: Record<string, Recurso> = {
  cuenta: { metodos: ["GET"], quien: "administrador", atender: cuenta },
  vincular: { metodos: ["POST"], quien: "administrador", atender: vincular },
  retorno: { metodos: ["GET"], quien: "propio", atender: retorno },
  desvincular: { metodos: ["POST"], quien: "administrador", atender: desvincular },
  ajustes: { metodos: ["GET", "PATCH"], quien: "administrador", atender: ajustes },
  productos: { metodos: ["GET"], quien: "administrador", atender: productos },
  producto: { metodos: ["PATCH"], quien: "administrador", atender: producto },
  cotizar: { metodos: ["POST"], quien: "administrador", atender: cotizar },
  calcular: { metodos: ["POST"], quien: "administrador", atender: calcular },
  categoria: { metodos: ["GET"], quien: "administrador", atender: categoria },
  mantener: { metodos: ["GET", "POST"], quien: "propio", atender: mantener },
};

export default async function handler(req: VercelRequest, res: VercelResponse) {
  const empezo = Date.now();
  const nombre = primero(req.query.recurso);
  res.setHeader("Cache-Control", "no-store");
  try {
    const recurso = Object.prototype.hasOwnProperty.call(RECURSOS, nombre) ? RECURSOS[nombre] : undefined;
    if (!recurso) throw new Rechazo("recurso_desconocido");
    if (!recurso.metodos.some((m) => m === req.method)) return methodNotAllowed(res, recurso.metodos);
    if (recurso.quien === "propio") return await recurso.atender(req, res, empezo);
    const userId = await quienPide(req);
    if (!userId) throw new Rechazo("solo_administradores");
    return await recurso.atender({ req, res, userId, empezo });
  } catch (e: unknown) {
    return responderError(res, Object.prototype.hasOwnProperty.call(RECURSOS, nombre) ? nombre : "desconocido", e);
  }
}
