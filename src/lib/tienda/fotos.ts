/**
 * Las fotos de los productos vienen de los servidores de los mayoristas a tamaño completo: hasta 440 KB para
 * mostrarlas a 140 píxeles. Para los listados, el carrito y la ficha se pide una versión liviana:
 * - ELIT publica cada foto en tres tamaños (_l de 1500 px, _m de 500 y _s de 100): las miniaturas usan la mediana,
 *   que no gasta cupo del servicio de imágenes; la foto grande de la ficha pasa por ese servicio.
 * - New Bytes publica un PNG de 800 × 800: lo achica y lo pasa a WebP el servicio de imágenes del hosting
 *   (/_vercel/image, configurado en vercel.json). Ese servicio existe solo en el sitio desplegado.
 * - Las fotos propias (las que se suben o se aprueban en el panel, que quedan en el depósito de la tienda, y las de
 *   la carpeta /fotos del sitio) pasan por el mismo servicio: se guardan a 1000 o 1200 px.
 * Lo demás queda como está. Si la versión liviana no carga, FotoDeProducto vuelve sola a la original.
 * Cada servidor de origen tiene que estar en `images.remotePatterns` de vercel.json.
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

/** Si una foto es propia: está en el depósito de la tienda (bucket `products`) o en la carpeta /fotos del sitio. */
export function esFotoPropia(url: string): boolean {
  const base = sinBarraFinal(import.meta.env.VITE_SUPABASE_URL);
  const sitio = sinBarraFinal(import.meta.env.VITE_SITE_URL);
  return (
    (base.startsWith("https://") && url.startsWith(`${base}/storage/v1/object/public/products/`)) ||
    (sitio.startsWith("https://") && url.startsWith(`${sitio}/fotos/`))
  );
}

export function fotoLiviana(url: string, uso: UsoDeFoto = "miniatura"): string {
  if (!url) return url;
  const deElit = DE_ELIT.test(url);
  if (deElit && uso === "miniatura") return url.replace(/_l\.webp$/, "_m.webp");
  if ((deElit || DE_NEW_BYTES.test(url) || esFotoPropia(url)) && import.meta.env.PROD) {
    return `/_vercel/image?url=${encodeURIComponent(url)}&w=${ANCHO[uso]}&q=${CALIDAD}`;
  }
  return url;
}
