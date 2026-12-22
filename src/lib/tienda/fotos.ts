/**
 * Las fotos de los productos vienen de los servidores de los mayoristas a tamaño completo: hasta 440 KB para
 * mostrarlas a 140 píxeles. Para los listados, el carrito y la ficha se pide una versión liviana:
 * - ELIT publica cada foto en tres tamaños (_l de 1500 px, _m de 500 y _s de 100): las miniaturas usan la mediana,
 *   que no gasta cupo del servicio de imágenes; la foto grande de la ficha pasa por ese servicio.
 * - New Bytes publica un PNG de 800 × 800: lo achica y lo pasa a WebP el servicio de imágenes del hosting
 *   (/_vercel/image, configurado en vercel.json). Ese servicio existe solo en el sitio desplegado.
 * - Las fotos propias pasan por el mismo servicio, porque se guardan a 1000 o 1200 px: las que se suben o se
 *   aprueban en el panel (quedan en el depósito de la tienda) y las de la carpeta /fotos del sitio. Estas últimas
 *   se piden por su camino ("/fotos/..."), y el servicio las toma del mismo despliegue.
 * Lo demás queda como está. Si la versión liviana no carga, FotoDeProducto vuelve sola a la original.
 * Cada servidor de origen (los mayoristas y el depósito) tiene que estar en `images.remotePatterns` de vercel.json.
 *
 * scripts/prerender.mjs repite esta cuenta para adelantar la carga de la foto de cada ficha: si cambia acá,
 * tiene que cambiar allá.
 */
export type UsoDeFoto = "miniatura" | "ficha";

/** Los anchos tienen que estar en `images.sizes` de vercel.json, y la calidad en `images.qualities`. */
const ANCHO: Record<UsoDeFoto, number> = { miniatura: 384, ficha: 828 };
const CALIDAD = 75;
const DE_ELIT = /^https:\/\/images\.elit\.com\.ar\/.+_l\.webp$/;
const DE_NEW_BYTES = /^https:\/\/static\.nb\.com\.ar\/i\//;

const sinBarraFinal = (direccion: string | undefined) => (direccion ?? "").trim().replace(/\/+$/, "");

/** El camino de una foto que sirve el propio sitio desde su carpeta /fotos ("/fotos/modelo/1.jpg"), o null. */
export function caminoEnElSitio(url: string): string | null {
  const sitio = sinBarraFinal(import.meta.env.VITE_SITE_URL);
  const camino = url.startsWith("/fotos/") ? url : sitio.startsWith("https://") && url.startsWith(`${sitio}/fotos/`) ? url.slice(sitio.length) : null;
  return camino && !/[?#]/.test(camino) ? camino : null;
}

/** Si una foto está en el depósito de la tienda (bucket `products`): las que se suben o se aprueban en el panel. */
export function esDelDeposito(url: string): boolean {
  const base = sinBarraFinal(import.meta.env.VITE_SUPABASE_URL);
  return base.startsWith("https://") && url.startsWith(`${base}/storage/v1/object/public/products/`);
}

export function fotoLiviana(url: string, uso: UsoDeFoto = "miniatura"): string {
  if (!url) return url;
  const deElit = DE_ELIT.test(url);
  if (deElit && uso === "miniatura") return url.replace(/_l\.webp$/, "_m.webp");
  if (!import.meta.env.PROD) return url;
  const origen = caminoEnElSitio(url) ?? (deElit || DE_NEW_BYTES.test(url) || esDelDeposito(url) ? url : null);
  return origen ? `/_vercel/image?url=${encodeURIComponent(origen)}&w=${ANCHO[uso]}&q=${CALIDAD}` : url;
}
