/**
 * Lo que las fotos de AIR leen y escriben en la tienda: qué productos están sin foto, dónde se guarda cada copia
 * (depósito `products`, carpeta air/) y cómo queda anotado lo que AIR no tiene. El recorrido está en airFotos.ts.
 * El cliente llega por parámetro: el servidor pasa el de administración y las pruebas, uno de mentira.
 */
import { fotosDeAirEnPausa, specsConMarca, tieneMarcaDeFotos, type FotoLista, type MarcaDeFotos, type ProductoSinFoto } from "./airFotos.js";
import { tieneFoto } from "./fotosReglas.js";
import type { getSupabaseAdmin } from "./supabaseServer.js";

/** El depósito de fotos de la tienda: el mismo donde quedan las que se suben o se aprueban en el panel. */
export const DEPOSITO_DE_FOTOS = "products";

type Specs = Record<string, unknown> | null;
/** El cliente de la base: acá solo se usan la tabla products y el depósito de fotos. */
export type Tienda = ReturnType<typeof getSupabaseAdmin>;

/** Dónde se guarda la foto número `orden` (desde 1) de un producto. El nombre sale del contenido del archivo. */
export function rutaDeFotoDeAir(productoId: number, orden: number, foto: Pick<FotoLista, "huella" | "extension">): string {
  return `air/${productoId}/${orden}-${foto.huella}.${foto.extension}`;
}

/**
 * De los productos vinculados a AIR, los que están activos, no tienen foto y toca revisar (ver fotosDeAirEnPausa);
 * los más nuevos primero.
 */
export async function productosDeAirSinFoto(tienda: Tienda, vinculados: Array<{ productoId: number; codigo: string }>, ahora = Date.now()): Promise<ProductoSinFoto[]> {
  const codigoDe = new Map(vinculados.filter((v) => v.codigo).map((v) => [v.productoId, v.codigo]));
  const ids = [...codigoDe.keys()];
  const pendientes: ProductoSinFoto[] = [];
  for (let i = 0; i < ids.length; i += 300) {
    const { data, error } = await tienda.from("products").select("id, image, images, specs, active").in("id", ids.slice(i, i + 300));
    if (error) throw new Error(`No se pudieron leer los productos de AIR: ${error.message}`);
    for (const p of (data ?? []) as Array<{ id: number; image: string | null; images: unknown; specs: Specs; active: boolean | null }>) {
      if (p.active === false || tieneFoto(p) || fotosDeAirEnPausa(p.specs, ahora)) continue;
      pendientes.push({ id: p.id, codigo: codigoDe.get(p.id)! });
    }
  }
  return pendientes.sort((a, b) => b.id - a.id);
}

/**
 * Guarda las fotos en el depósito de la tienda y se las pone al producto. Antes vuelve a mirar el producto: si
 * mientras tanto alguien le cargó una foto, no toca nada y devuelve false. Repetir la tarea no deja copias
 * sueltas, porque cada archivo va siempre al mismo lugar.
 */
export async function guardarFotosDeAir(tienda: Tienda, producto: ProductoSinFoto, fotos: FotoLista[], ahora = Date.now()): Promise<boolean> {
  if (fotos.length === 0) return false;
  const { data, error } = await tienda.from("products").select("image, images, specs").eq("id", producto.id).maybeSingle();
  if (error) throw new Error(`No se pudo leer el producto ${producto.id}: ${error.message}`);
  const actual = data as { image: string | null; images: unknown; specs: Specs } | null;
  if (!actual || tieneFoto(actual)) return false;

  const deposito = tienda.storage.from(DEPOSITO_DE_FOTOS);
  const direcciones: string[] = [];
  for (const [i, foto] of fotos.entries()) {
    const ruta = rutaDeFotoDeAir(producto.id, i + 1, foto);
    const { error: errorAlSubir } = await deposito.upload(ruta, foto.bytes, { contentType: foto.tipo, cacheControl: "31536000", upsert: true });
    if (errorAlSubir) throw new Error(`No se pudo guardar la foto en la tienda: ${errorAlSubir.message}`);
    direcciones.push(deposito.getPublicUrl(ruta).data.publicUrl);
  }
  const { error: errorAlGuardar } = await tienda
    .from("products")
    .update({ image: direcciones[0], images: direcciones, ...(tieneMarcaDeFotos(actual.specs) ? { specs: specsConMarca(actual.specs, null, ahora) } : {}) })
    .eq("id", producto.id);
  if (errorAlGuardar) throw new Error(`No se pudieron poner las fotos en el producto ${producto.id}: ${errorAlGuardar.message}`);
  return true;
}

/** Anota en el producto que AIR no tiene fotos, o que no se pudieron bajar, para no insistir en cada corrida. */
export async function anotarFotosDeAir(tienda: Tienda, producto: ProductoSinFoto, marca: MarcaDeFotos, ahora = Date.now()): Promise<void> {
  const { data, error } = await tienda.from("products").select("specs").eq("id", producto.id).maybeSingle();
  if (error) throw new Error(`No se pudo leer el producto ${producto.id}: ${error.message}`);
  if (!data) return;
  const specs = specsConMarca((data as { specs: Specs }).specs, marca, ahora);
  const { error: errorAlGuardar } = await tienda.from("products").update({ specs }).eq("id", producto.id);
  if (errorAlGuardar) throw new Error(`No se pudo anotar el producto ${producto.id}: ${errorAlGuardar.message}`);
}
