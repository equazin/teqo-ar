/**
 * Buscador de fotos del panel (pantalla Imágenes). Solo para administradores y vendedores con sesión.
 *
 *   GET                                  → { configurado }: si está cargada la clave del servicio de búsqueda.
 *   POST { accion: "buscar", productos } → busca fotos oficiales de hasta 3 productos y deja las que encuentra
 *                                          como sugerencias pendientes. No asigna ninguna.
 *   POST { accion: "traer", sugerencia } → baja la foto de una sugerencia pendiente y guarda una copia en el
 *                                          depósito de la tienda. El panel la achica, la asigna y borra el original.
 *
 * Reglas (api/_shared/fotosReglas.ts): se busca por marca y número de parte, y solo se proponen fotos publicadas
 * en un sitio del fabricante. Nada de otras tiendas ni de sitios de venta. Cada foto la aprueba una persona.
 */
import type { VercelRequest, VercelResponse } from "@vercel/node";
import type { SupabaseClient } from "@supabase/supabase-js";
import { descargarFoto, ErrorDeDescarga } from "./_shared/descargaDeFotos.js";
import { consultasPara, elegirFotos, esCodigoParaBuscar, marcaEnElNombre, type CandidatoDeFoto, type ProductoParaFotos } from "./_shared/fotosReglas.js";
import { buscarImagenes, claveDelBuscador, ErrorDelBuscador, FALTA_LA_CLAVE } from "./_shared/fotosServidor.js";
import { fail, methodNotAllowed, ok } from "./_shared/http.js";
import { getRoleFromRequest } from "./_shared/roles.js";
import { getSupabaseAdmin, getSupabaseClient } from "./_shared/supabaseServer.js";

const PRODUCTOS_POR_PEDIDO = 3;
const SUGERENCIAS_POR_PRODUCTO = 4;
const ES_UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

type EstadoDeBusqueda = "sugeridas" | "sin_novedades" | "sin_resultados" | "sin_marca";

interface ResultadoDeBusqueda {
  productoId: number;
  estado: EstadoDeBusqueda;
  /** Sugerencias nuevas que quedaron pendientes. */
  nuevas: number;
  /** Resultados que se descartaron por no estar en un sitio del fabricante. */
  deOtrosSitios: number;
  /** Con qué marca y qué número de parte se buscó, para mostrarlo en el panel. */
  marca: string | null;
  codigo: string | null;
  /** La marca no estaba cargada en el producto: se tomó de su nombre. */
  marcaDelNombre: boolean;
}

interface FilaDeProducto {
  id: number;
  name: string | null;
  name_custom: string | null;
  name_original: string | null;
  brand_name: string | null;
  brand_id: string | null;
  sku: string | null;
  specs: Record<string, unknown> | null;
}

const cadena = (valor: unknown) => (typeof valor === "string" && valor.trim() !== "" ? valor.trim() : null);

/** Las marcas del catálogo, por id. Si no se pueden leer, se sigue sin ellas. */
async function marcasDelCatalogo(supabase: SupabaseClient): Promise<Map<string, string>> {
  const { data } = await supabase.from("brands").select("id, name").eq("active", true).limit(2000);
  const marcas = new Map<string, string>();
  for (const marca of (data ?? []) as Array<{ id: string; name: string | null }>) {
    const nombre = cadena(marca.name);
    if (nombre) marcas.set(marca.id, nombre);
  }
  return marcas;
}

/**
 * Lo que el buscador usa de un producto. La marca es la misma que muestra la tienda (la del producto, la de su
 * ficha de marca o la que informó el mayorista); si no hay ninguna, una marca conocida que figure en el nombre.
 */
function paraFotos(fila: FilaDeProducto, marcas: Map<string, string>): { producto: ProductoParaFotos; marcaDelNombre: boolean } {
  const specs = fila.specs ?? {};
  const nombre = cadena(fila.name_custom) ?? cadena(fila.name_original) ?? cadena(fila.name) ?? "";
  const guardada =
    cadena(fila.brand_name) ?? (fila.brand_id ? (marcas.get(fila.brand_id) ?? null) : null) ?? cadena(specs.supplier_brand) ?? cadena(specs.elit_brand);
  const conocidas = [...marcas.values()];
  const delNombre = guardada ? null : (marcaEnElNombre(nombre, conocidas) ?? marcaEnElNombre(cadena(fila.name_original) ?? cadena(fila.name), conocidas));
  return {
    producto: { id: fila.id, nombre, marca: guardada ?? delNombre, codigo: cadena(specs.manufacturer_part_number) ?? cadena(fila.sku) },
    marcaDelNombre: !guardada && delNombre !== null,
  };
}

async function buscar(ids: number[]): Promise<ResultadoDeBusqueda[]> {
  const supabase = getSupabaseAdmin();
  const [{ data, error }, marcas] = await Promise.all([
    supabase.from("products").select("id, name, name_custom, name_original, brand_name, brand_id, sku, specs").in("id", ids),
    marcasDelCatalogo(supabase),
  ]);
  if (error) throw new Error(`No se pudieron leer los productos: ${error.message}`);

  const resultados: ResultadoDeBusqueda[] = [];
  for (const fila of (data ?? []) as FilaDeProducto[]) {
    const { producto, marcaDelNombre } = paraFotos(fila, marcas);
    const buscado = { marca: producto.marca, codigo: esCodigoParaBuscar(producto.codigo) ? producto.codigo : null, marcaDelNombre };
    const consultas = consultasPara(producto);
    if (consultas.length === 0) {
      resultados.push({ productoId: producto.id, estado: "sin_marca", nuevas: 0, deOtrosSitios: 0, ...buscado });
      continue;
    }

    // Primero la búsqueda por número de parte; la del nombre solo si esa no alcanzó.
    const candidatos: CandidatoDeFoto[] = [];
    let eleccion = elegirFotos(candidatos, producto, SUGERENCIAS_POR_PRODUCTO);
    for (const consulta of consultas) {
      candidatos.push(...(await buscarImagenes(consulta)));
      eleccion = elegirFotos(candidatos, producto, SUGERENCIAS_POR_PRODUCTO);
      if (eleccion.elegidas.length >= 2) break;
    }

    const { data: previas, error: errorPrevias } = await supabase.from("image_suggestions").select("image_url").eq("product_id", producto.id);
    if (errorPrevias) throw new Error(`No se pudieron leer las sugerencias: ${errorPrevias.message}`);
    const yaVistas = new Set(((previas ?? []) as Array<{ image_url: string }>).map((p) => p.image_url));
    // Las que ya se propusieron no vuelven a quedar pendientes: si se descartó una foto, sigue descartada.
    const nuevas = eleccion.elegidas.filter((foto) => !yaVistas.has(foto.url));

    if (nuevas.length > 0) {
      const { error: errorAlta } = await supabase
        .from("image_suggestions")
        .insert(nuevas.map((foto) => ({ product_id: producto.id, image_url: foto.url, score: foto.puntaje, source: foto.sitio, status: "pending" })));
      if (errorAlta) throw new Error(`No se pudieron guardar las sugerencias: ${errorAlta.message}`);
    }
    const mejor = nuevas[0] ?? eleccion.elegidas[0];
    await supabase.from("image_processing_log").insert({
      product_id: producto.id,
      query: consultas.join(" | ").slice(0, 300),
      source: mejor?.sitio ?? "ninguno",
      image_url: mejor?.url ?? null,
      score: mejor?.puntaje ?? 0,
      action: nuevas.length > 0 ? "suggested" : "discarded",
    });

    resultados.push({
      productoId: producto.id,
      estado: nuevas.length > 0 ? "sugeridas" : eleccion.elegidas.length > 0 ? "sin_novedades" : "sin_resultados",
      nuevas: nuevas.length,
      deOtrosSitios: eleccion.deOtrosSitios,
      ...buscado,
    });
  }
  return resultados;
}

async function traer(sugerenciaId: string): Promise<{ url: string; ruta: string; tipo: string; bytes: number }> {
  const supabase = getSupabaseAdmin();
  const { data, error } = await supabase.from("image_suggestions").select("id, product_id, image_url, source, status").eq("id", sugerenciaId).maybeSingle();
  if (error) throw new Error(`No se pudo leer la sugerencia: ${error.message}`);
  const sugerencia = data as { id: string; product_id: number; image_url: string; source: string | null; status: string } | null;
  if (!sugerencia) throw new ErrorDeDescarga("Esa sugerencia ya no existe.");
  if (sugerencia.status !== "pending") throw new ErrorDeDescarga("Esa sugerencia ya se resolvió.");

  const foto = await descargarFoto(sugerencia.image_url, sugerencia.source);
  const ruta = `originales/${sugerencia.product_id}-${Date.now()}.${foto.extension}`;
  const { error: errorAlSubir } = await supabase.storage.from("products").upload(ruta, foto.bytes, { contentType: foto.tipo, cacheControl: "31536000", upsert: false });
  if (errorAlSubir) throw new Error(`No se pudo guardar la foto en la tienda: ${errorAlSubir.message}`);
  const { data: publica } = supabase.storage.from("products").getPublicUrl(ruta);
  return { url: publica.publicUrl, ruta, tipo: foto.tipo, bytes: foto.bytes.length };
}

export default async function handler(req: VercelRequest, res: VercelResponse) {
  if (req.method !== "GET" && req.method !== "POST") return methodNotAllowed(res, ["GET", "POST"]);

  try {
    const rol = await getRoleFromRequest(req, getSupabaseClient(req));
    if (rol === "anonymous") return fail(res, "Iniciá sesión en el panel para usar el buscador de fotos.", 401);
    if (rol !== "admin" && rol !== "vendedor") return fail(res, "El buscador de fotos es solo para administradores y vendedores.", 403);

    if (req.method === "GET") return ok(res, { configurado: claveDelBuscador() !== "" });

    const cuerpo = (req.body ?? {}) as { accion?: unknown; productos?: unknown; sugerencia?: unknown };

    if (cuerpo.accion === "buscar") {
      if (!claveDelBuscador()) return fail(res, FALTA_LA_CLAVE, 503);
      const ids = [...new Set((Array.isArray(cuerpo.productos) ? cuerpo.productos : []).map(Number).filter((id) => Number.isInteger(id) && id > 0))];
      if (ids.length === 0) return fail(res, "Indicá al menos un producto.", 400);
      if (ids.length > PRODUCTOS_POR_PEDIDO) return fail(res, `Se buscan hasta ${PRODUCTOS_POR_PEDIDO} productos por pedido.`, 400);
      return ok(res, { resultados: await buscar(ids) });
    }

    if (cuerpo.accion === "traer") {
      const id = typeof cuerpo.sugerencia === "string" ? cuerpo.sugerencia : "";
      if (!ES_UUID.test(id)) return fail(res, "La sugerencia no es válida.", 400);
      return ok(res, await traer(id));
    }

    return fail(res, "Acción desconocida.", 400);
  } catch (e: unknown) {
    if (e instanceof ErrorDelBuscador) return fail(res, e.message, e.motivo === "cupo" ? 429 : e.motivo === "sin_clave" || e.motivo === "clave" ? 503 : 502);
    if (e instanceof ErrorDeDescarga) return fail(res, e.message, 422);
    console.error("[image-finder]", e instanceof Error ? e.message : String(e));
    return fail(res, e instanceof Error ? e.message : "No se pudo completar el pedido.", 500);
  }
}
