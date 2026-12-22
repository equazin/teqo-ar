/**
 * Fotos de los productos desde el panel (pantalla Imágenes): qué productos no tienen foto, la búsqueda de fotos
 * oficiales del fabricante (/api/image-finder) y la aprobación de una sugerencia.
 *
 * Al aprobar, la foto no queda enlazada al sitio de origen: el servidor guarda una copia en el depósito de la
 * tienda, el panel la achica (src/lib/api/fotosDelPanel.ts) y esa copia es la que usa el producto.
 */
import { encabezadosDelPanel } from "@/lib/api/encabezadosDelPanel";
import { prepararFoto, subirFotoDeProducto, subirFotoLista } from "@/lib/api/fotosDelPanel";
import { PRODUCTS_BUCKET } from "@/lib/constants";
import { supabase } from "@/lib/supabase";
import { esFotoReal } from "@/lib/tienda/fotoDelProducto";
import { isValidImageMime } from "@/lib/validateImageMime";
import type { Product } from "@/models/products";

// ---------------------------------------------------------------------------
// Tipos
// ---------------------------------------------------------------------------

export interface ImageSuggestion {
  id: string;
  product_id: number;
  image_url: string;
  score: number;
  /** El sitio del fabricante donde está publicada la foto. */
  source: string;
  status: "pending" | "approved" | "rejected";
  created_at: string;
}

export type EstadoDeBusqueda = "sugeridas" | "sin_novedades" | "sin_resultados" | "sin_marca";

export interface ResultadoDeBusqueda {
  productoId: number;
  estado: EstadoDeBusqueda;
  nuevas: number;
  deOtrosSitios: number;
  marca: string | null;
  codigo: string | null;
  marcaDelNombre: boolean;
}

export interface ResumenDeBusqueda {
  buscados: number;
  conSugerencias: number;
  sinNovedades: number;
  sinResultados: number;
  sinMarca: number;
}

export interface AvanceDeBusqueda {
  hechos: number;
  total: number;
  resumen: ResumenDeBusqueda;
}

/** Cuántos productos van en cada pedido al servidor (su tope es 3). */
const PRODUCTOS_POR_PEDIDO = 3;
const PESO_MAXIMO_AL_SUBIR = 15 * 1024 * 1024;

// ---------------------------------------------------------------------------
// Llamadas al servidor
// ---------------------------------------------------------------------------

function resolveApiBaseUrl(): string {
  const configured = (import.meta.env.VITE_API_BASE_URL || "").trim();
  if (!configured) return "";
  try {
    const parsed = new URL(configured);
    const isLocalTarget = parsed.hostname === "localhost" || parsed.hostname === "127.0.0.1";
    const isLocalOrigin = typeof window !== "undefined" && (window.location.hostname === "localhost" || window.location.hostname === "127.0.0.1");
    if (isLocalTarget && !isLocalOrigin) return "";
    return configured.replace(/\/$/, "");
  } catch {
    return configured.replace(/\/$/, "");
  }
}

async function llamar<T>(metodo: "GET" | "POST", cuerpo?: unknown, signal?: AbortSignal): Promise<T> {
  let respuesta: Response;
  try {
    respuesta = await fetch(`${resolveApiBaseUrl()}/api/image-finder`, {
      method: metodo,
      headers: { ...(cuerpo === undefined ? {} : { "Content-Type": "application/json" }), ...(await encabezadosDelPanel()) },
      body: cuerpo === undefined ? undefined : JSON.stringify(cuerpo),
      signal,
    });
  } catch (e: unknown) {
    if (e instanceof Error && e.name === "AbortError") throw e;
    throw new Error("No se pudo conectar con el buscador de fotos.");
  }
  const datos = (await respuesta.json().catch(() => null)) as { ok?: boolean; data?: T; error?: string } | null;
  if (!respuesta.ok || !datos?.ok) throw new Error(datos?.error || `El buscador de fotos respondió ${respuesta.status}.`);
  return datos.data as T;
}

/** Si el servidor tiene cargada la clave del servicio de búsqueda. Sin ella solo se pueden subir fotos a mano. */
export async function estadoDelBuscador(): Promise<{ configurado: boolean }> {
  return llamar<{ configurado: boolean }>("GET");
}

// ---------------------------------------------------------------------------
// Productos y sugerencias
// ---------------------------------------------------------------------------

const COLUMNAS = "id, name, name_custom, name_original, brand_name, sku, category, image, images, active, publicado";
const PAGINA = 1000;

/** Los productos activos, con lo justo para esta pantalla. */
export async function productosParaFotos(): Promise<Product[]> {
  const todos: Product[] = [];
  for (let desde = 0; ; desde += PAGINA) {
    const { data, error } = await supabase
      .from("products")
      .select(COLUMNAS)
      .eq("active", true)
      .order("name")
      .order("id")
      .range(desde, desde + PAGINA - 1);
    if (error) throw new Error(`No se pudieron leer los productos: ${error.message}`);
    todos.push(...((data ?? []) as unknown as Product[]));
    if (!data || data.length < PAGINA) break;
  }
  return todos;
}

/** Cuántas fotos esperan revisión en cada producto. */
export async function pendientesPorProducto(): Promise<Map<number, number>> {
  const cuenta = new Map<number, number>();
  for (let desde = 0; ; desde += PAGINA) {
    const { data, error } = await supabase
      .from("image_suggestions")
      .select("product_id")
      .eq("status", "pending")
      .order("id")
      .range(desde, desde + PAGINA - 1);
    if (error) throw new Error(`No se pudieron leer las sugerencias: ${error.message}`);
    for (const fila of (data ?? []) as Array<{ product_id: number }>) cuenta.set(fila.product_id, (cuenta.get(fila.product_id) ?? 0) + 1);
    if (!data || data.length < PAGINA) break;
  }
  return cuenta;
}

export async function sugerenciasDe(productId: number): Promise<ImageSuggestion[]> {
  const { data, error } = await supabase.from("image_suggestions").select("*").eq("product_id", productId).order("score", { ascending: false });
  if (error) throw new Error(`No se pudieron leer las sugerencias: ${error.message}`);
  return (data ?? []) as ImageSuggestion[];
}

// ---------------------------------------------------------------------------
// Búsqueda
// ---------------------------------------------------------------------------

export function resumenVacio(): ResumenDeBusqueda {
  return { buscados: 0, conSugerencias: 0, sinNovedades: 0, sinResultados: 0, sinMarca: 0 };
}

export function sumarAlResumen(resumen: ResumenDeBusqueda, resultados: ResultadoDeBusqueda[]): ResumenDeBusqueda {
  const suma = { ...resumen };
  for (const resultado of resultados) {
    suma.buscados += 1;
    if (resultado.estado === "sugeridas") suma.conSugerencias += 1;
    else if (resultado.estado === "sin_novedades") suma.sinNovedades += 1;
    else if (resultado.estado === "sin_marca") suma.sinMarca += 1;
    else suma.sinResultados += 1;
  }
  return suma;
}

/** Con qué se buscó un producto, en palabras: "ASUS · PRIME B760M-A AX6 II". */
export function buscadoComo(resultado: ResultadoDeBusqueda): string {
  if (!resultado.marca) return "";
  const como = [resultado.marca, resultado.codigo].filter(Boolean).join(" · ");
  return resultado.marcaDelNombre ? `${como} (la marca se tomó del nombre: el producto no la tiene cargada)` : como;
}

/** Qué pasó con la búsqueda de un producto, en palabras. */
export function textoDeBusqueda(resultado: ResultadoDeBusqueda | undefined): string {
  if (!resultado) return "No se pudo buscar ese producto.";
  const otros = resultado.deOtrosSitios === 1 ? " Se descartó una de otro sitio." : resultado.deOtrosSitios > 1 ? ` Se descartaron ${resultado.deOtrosSitios} de otros sitios.` : "";
  if (resultado.estado === "sugeridas") return `${resultado.nuevas === 1 ? "Hay una foto nueva" : `Hay ${resultado.nuevas} fotos nuevas`} para revisar.${otros}`;
  if (resultado.estado === "sin_novedades") return `No apareció ninguna foto oficial que no hayas visto ya.${otros}`;
  if (resultado.estado === "sin_marca") {
    return "El producto no tiene marca cargada y no se reconoce ninguna en su nombre: sin la marca no se puede saber cuál es el sitio del fabricante. Cargásela desde Editar producto y volvé a buscar, o subí la foto a mano.";
  }
  return `No se encontraron fotos en el sitio del fabricante.${otros} Podés subir la foto a mano.`;
}

/** Busca fotos de los productos indicados, de a pocos por pedido. Devuelve lo que pasó con cada uno. */
export async function buscarFotos(ids: number[], alAvanzar?: (avance: AvanceDeBusqueda) => void, signal?: AbortSignal): Promise<ResultadoDeBusqueda[]> {
  const todos: ResultadoDeBusqueda[] = [];
  let resumen = resumenVacio();
  for (let i = 0; i < ids.length; i += PRODUCTOS_POR_PEDIDO) {
    if (signal?.aborted) break;
    const tanda = ids.slice(i, i + PRODUCTOS_POR_PEDIDO);
    const { resultados } = await llamar<{ resultados: ResultadoDeBusqueda[] }>("POST", { accion: "buscar", productos: tanda }, signal);
    todos.push(...resultados);
    resumen = sumarAlResumen(resumen, resultados);
    alAvanzar?.({ hechos: Math.min(i + tanda.length, ids.length), total: ids.length, resumen });
  }
  return todos;
}

// ---------------------------------------------------------------------------
// Asignar una foto
// ---------------------------------------------------------------------------

/** El servidor no pudo bajar la foto de una sugerencia (el sitio la niega, ya no existe, no es una imagen). */
export class ErrorAlTraerLaFoto extends Error {}

export interface FotoAsignada {
  image: string;
  images?: string[];
}

/**
 * Deja `url` como foto principal del producto. Si ya tenía otras fotos, las conserva detrás: la tienda muestra
 * primero la lista `images` y, solo si está vacía, `image`.
 */
export async function asignarFoto(productId: number, url: string): Promise<FotoAsignada> {
  const { data: actual, error: errorAlLeer } = await supabase.from("products").select("images").eq("id", productId).maybeSingle();
  if (errorAlLeer) throw new Error(`No se pudo leer el producto: ${errorAlLeer.message}`);
  const lista = (actual as { images?: unknown } | null)?.images;
  const cambios: FotoAsignada =
    Array.isArray(lista) && lista.length > 0 ? { image: url, images: [url, ...lista.filter(esFotoReal).filter((foto) => foto !== url)] } : { image: url };
  const { error } = await supabase.from("products").update(cambios).eq("id", productId);
  if (error) throw new Error(`No se pudo guardar la foto en el producto: ${error.message}`);
  return cambios;
}

/**
 * Aprueba una sugerencia: el servidor guarda una copia de la foto en la tienda, el panel la achica y la asigna al
 * producto. Las otras sugerencias pendientes de ese producto se descartan.
 */
export async function aprobarSugerencia(sugerencia: ImageSuggestion): Promise<FotoAsignada> {
  let traida: { url: string; ruta: string };
  try {
    traida = await llamar<{ url: string; ruta: string }>("POST", { accion: "traer", sugerencia: sugerencia.id });
  } catch (e: unknown) {
    throw new ErrorAlTraerLaFoto(e instanceof Error ? e.message : "No se pudo traer la foto.");
  }

  // La copia achicada reemplaza al original. Si algo de esto falla queda el original, que también sirve.
  let final = traida.url;
  try {
    const respuesta = await fetch(traida.url);
    if (respuesta.ok) {
      const original = await respuesta.blob();
      const lista = await prepararFoto(original);
      if (lista !== original) {
        final = await subirFotoLista(lista);
        await supabase.storage.from(PRODUCTS_BUCKET).remove([traida.ruta]);
      }
    }
  } catch {
    final = traida.url;
  }

  const asignada = await asignarFoto(sugerencia.product_id, final);

  const ahora = new Date().toISOString();
  const { error } = await supabase.from("image_suggestions").update({ status: "approved", updated_at: ahora }).eq("id", sugerencia.id);
  if (error) throw new Error(`La foto quedó asignada, pero no se pudo marcar la sugerencia: ${error.message}`);
  await supabase
    .from("image_suggestions")
    .update({ status: "rejected", updated_at: ahora })
    .eq("product_id", sugerencia.product_id)
    .eq("status", "pending")
    .neq("id", sugerencia.id);
  await supabase.from("image_processing_log").insert({
    product_id: sugerencia.product_id,
    source: sugerencia.source,
    image_url: sugerencia.image_url,
    score: sugerencia.score,
    action: "approved",
  });
  return asignada;
}

export async function descartarSugerencia(sugerencia: ImageSuggestion): Promise<void> {
  const { error } = await supabase.from("image_suggestions").update({ status: "rejected", updated_at: new Date().toISOString() }).eq("id", sugerencia.id);
  if (error) throw new Error(`No se pudo descartar la sugerencia: ${error.message}`);
  await supabase.from("image_processing_log").insert({
    product_id: sugerencia.product_id,
    source: sugerencia.source,
    image_url: sugerencia.image_url,
    score: sugerencia.score,
    action: "rejected",
  });
}

/** Sube una foto elegida en la computadora y la deja como foto principal del producto. */
export async function usarFotoSubida(productId: number, archivo: File): Promise<FotoAsignada> {
  if (archivo.size > PESO_MAXIMO_AL_SUBIR) throw new Error("La foto pesa más de 15 MB. Elegí una más liviana.");
  if (!(await isValidImageMime(archivo))) throw new Error("El archivo no es una imagen JPG, PNG, WEBP ni GIF.");
  return asignarFoto(productId, await subirFotoDeProducto(archivo));
}
