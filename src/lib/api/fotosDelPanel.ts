/**
 * Las fotos que se cargan desde el panel: quedan en el depósito de la tienda (bucket `products`) ya achicadas.
 * Una foto del fabricante puede pesar 4 MB y medir 2400 px; para la tienda alcanza con 1200 px y unos 150 KB, y así
 * también se ve bien la vista previa cuando alguien comparte el producto por WhatsApp.
 */
import { PRODUCTS_BUCKET, storageUrl } from "@/lib/constants";
import { supabase } from "@/lib/supabase";

const LADO_MAXIMO = 1200;
const CALIDAD = 0.84;
const EXTENSION: Record<string, string> = { "image/jpeg": "jpg", "image/png": "png", "image/webp": "webp", "image/gif": "gif" };

/** Las medidas para que la foto entre en el lado máximo sin deformarse. Nunca la agranda. */
export function medidasParaLaTienda(ancho: number, alto: number, maximo = LADO_MAXIMO): { ancho: number; alto: number } {
  if (!(ancho > 0) || !(alto > 0)) return { ancho: 0, alto: 0 };
  const escala = Math.min(1, maximo / Math.max(ancho, alto));
  return { ancho: Math.max(1, Math.round(ancho * escala)), alto: Math.max(1, Math.round(alto * escala)) };
}

/**
 * Deja una foto lista para la tienda: JPG de hasta 1200 px de lado, sobre fondo blanco (las fotos con fondo
 * transparente se ven así en las tarjetas). Si el navegador no la puede leer, o si ya era un JPG chico y liviano,
 * devuelve el archivo como vino.
 */
export async function prepararFoto(archivo: Blob): Promise<Blob> {
  try {
    const imagen = await createImageBitmap(archivo);
    const { ancho, alto } = medidasParaLaTienda(imagen.width, imagen.height);
    if (ancho === 0) return archivo;
    const lienzo = document.createElement("canvas");
    lienzo.width = ancho;
    lienzo.height = alto;
    const contexto = lienzo.getContext("2d");
    if (!contexto) return archivo;
    contexto.fillStyle = "#ffffff";
    contexto.fillRect(0, 0, ancho, alto);
    contexto.imageSmoothingQuality = "high";
    contexto.drawImage(imagen, 0, 0, ancho, alto);
    const sinAchicar = ancho === imagen.width && alto === imagen.height;
    imagen.close?.();
    const jpg = await new Promise<Blob | null>((resolver) => lienzo.toBlob(resolver, "image/jpeg", CALIDAD));
    if (!jpg) return archivo;
    if (sinAchicar && archivo.type === "image/jpeg" && archivo.size <= jpg.size) return archivo;
    return jpg;
  } catch {
    return archivo;
  }
}

/** Sube una foto tal cual al depósito de la tienda y devuelve su dirección pública. El nombre no se repite nunca. */
export async function subirFotoLista(foto: Blob): Promise<string> {
  const extension = EXTENSION[foto.type] ?? "jpg";
  const ruta = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}.${extension}`;
  const { error } = await supabase.storage
    .from(PRODUCTS_BUCKET)
    .upload(ruta, foto, { contentType: foto.type || "image/jpeg", cacheControl: "31536000", upsert: false });
  if (error) throw error;
  return storageUrl(PRODUCTS_BUCKET, ruta);
}

/** Deja la foto lista para la tienda (ver prepararFoto) y la sube. Devuelve su dirección pública. */
export async function subirFotoDeProducto(archivo: Blob): Promise<string> {
  return subirFotoLista(await prepararFoto(archivo));
}
