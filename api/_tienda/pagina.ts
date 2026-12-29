import type { VercelRequest, VercelResponse } from "@vercel/node";

import { sitioPublico } from "../_shared/avisos.js";
import { codificarDireccionDeImagen } from "../_shared/direccionDeImagen.js";
import { getSupabaseAdmin } from "../_shared/supabaseServer.js";

/**
 * GET /api/tienda?modulo=pagina&categoria=<slug>[&producto=<slug>]
 *
 * Qué responder en una dirección de categoría o de producto que no tiene página propia en el despliegue: un
 * producto publicado después del último despliegue, el producto de prueba, o una dirección que no existe.
 * vercel.json manda acá solo esas direcciones: las páginas prerenderizadas y las pantallas de la aplicación
 * (carrito, checkout, mi cuenta, el panel) se sirven antes, sin pasar por una función.
 *
 * Devuelve siempre la base de la aplicación, que es la que dibuja la página: con 200 si la categoría o el
 * producto existen y con 404 si no, para que los buscadores dejen de tomar las direcciones inexistentes como
 * páginas. Si la base de datos no responde, sale con 200: un problema nuestro no convierte páginas reales en 404.
 *
 * Cuando existe, la base sale con el título, la descripción y la imagen de ese producto o de esa categoría, como
 * las páginas que escribe scripts/prerender.mjs: así el enlace de un producto recién publicado se comparte por
 * WhatsApp con su nombre y su foto sin esperar al próximo despliegue. El producto de prueba sale con la base sola.
 */

const SLUG = /^[a-z0-9][a-z0-9-]{0,120}$/;
const MINUTOS_EN_MEMORIA = 5;
// Lo que sigue repite a scripts/prerender.mjs, que no se puede importar desde acá: si cambia uno, cambiar el otro.
const NOMBRE = "Teqo";
const SEGMENTO_SIN_CATEGORIA = "productos";
const ETIQUETA_DE_PRUEBA = "prueba";
const CARPETA_DE_COMPARTIR = "compartir";
/** Hasta dónde se sube por las categorías que contienen a una, por si la base trajera un ciclo. */
const NIVELES_DE_CATEGORIA = 6;

/** La imagen que acompaña al enlace compartido. Las tarjetas traen sus medidas; la foto de un producto, no. */
interface Imagen {
  direccion: string;
  ancho?: number;
  alto?: number;
  texto: string;
}

/** Lo propio de una categoría o de un producto. `tarjetas` son las imágenes para compartir que le sirven, en orden. */
interface Vista {
  titulo: string;
  descripcion: string;
  ruta: string;
  tipo: "product" | null;
  foto: string | null;
  tarjetas: Array<{ nombre: string; texto: string }>;
}

interface ProductoPublicado {
  slug: string;
  nombre: string | null;
  descripcion_corta: string | null;
  imagenes: unknown;
  imagen: string | null;
  categoria_slug: string | null;
  tags: unknown;
}

interface CategoriaPublicada {
  id: number | string;
  slug: string | null;
  nombre: string | null;
  descripcion: string | null;
  padre_id: number | string | null;
}

let baseEnMemoria: { html: string; hasta: number } | null = null;
let tarjetasEnMemoria: { nombres: Set<string>; ancho: number; alto: number; hasta: number } | null = null;

/** La base de la aplicación (aplicacion.html del despliegue), que se pide al propio sitio y queda unos minutos en memoria. */
async function baseDeLaAplicacion(): Promise<string | null> {
  if (baseEnMemoria && baseEnMemoria.hasta > Date.now()) return baseEnMemoria.html;
  const sitio = sitioPublico();
  if (!sitio) return null;
  try {
    const respuesta = await fetch(`${sitio}/aplicacion`, { headers: { Accept: "text/html" } });
    if (!respuesta.ok) return null;
    const html = await respuesta.text();
    if (!html.includes('id="root"')) return null;
    baseEnMemoria = { html, hasta: Date.now() + MINUTOS_EN_MEMORIA * 60_000 };
    return html;
  } catch (e: unknown) {
    console.error("[pagina] no se pudo leer la base de la aplicación:", e instanceof Error ? e.message : e);
    return null;
  }
}

/** Las imágenes para compartir que hay en el despliegue (compartir/indice.json, que escribe el prerender). */
async function tarjetasDelDespliegue(sitio: string): Promise<{ nombres: Set<string>; ancho: number; alto: number } | null> {
  if (tarjetasEnMemoria && tarjetasEnMemoria.hasta > Date.now()) return tarjetasEnMemoria;
  try {
    const respuesta = await fetch(`${sitio}/${CARPETA_DE_COMPARTIR}/indice.json`, { headers: { Accept: "application/json" } });
    if (!respuesta.ok) return null;
    const datos = (await respuesta.json()) as { ancho?: unknown; alto?: unknown; imagenes?: unknown };
    const ancho = Number(datos.ancho);
    const alto = Number(datos.alto);
    if (!(ancho > 0) || !(alto > 0) || !Array.isArray(datos.imagenes)) return null;
    const nombres = new Set(datos.imagenes.filter((x): x is string => typeof x === "string" && SLUG.test(x)));
    tarjetasEnMemoria = { nombres, ancho, alto, hasta: Date.now() + MINUTOS_EN_MEMORIA * 60_000 };
    return tarjetasEnMemoria;
  } catch (e: unknown) {
    console.error("[pagina] no se pudo leer la lista de imágenes para compartir:", e instanceof Error ? e.message : e);
    return null;
  }
}

/** La primera foto del producto como dirección completa. Las del almacenamiento propio van por su ruta pública. */
function fotoDe(p: ProductoPublicado, sitio: string): string | null {
  const lista = Array.isArray(p.imagenes) ? p.imagenes.filter((x): x is string => typeof x === "string" && x.trim() !== "") : [];
  const primera = (lista[0] ?? p.imagen ?? "").trim().replace("/storage/v1/object/products/", "/storage/v1/object/public/products/");
  const completa = primera.startsWith("//") ? `https:${primera}` : primera.startsWith("/") ? `${sitio}${primera}` : primera;
  return /^https?:\/\//i.test(completa) ? codificarDireccionDeImagen(completa) : null;
}

/**
 * Lo que hay publicado en esa dirección: un producto (por su slug) o una categoría de la tienda. Devuelve null si
 * no hay nada; si lo hay, su vista, o `vista: null` cuando existe pero se sirve con la base sola.
 */
async function buscar(categoria: string, producto: string | null, sitio: string): Promise<{ vista: Vista | null } | null> {
  const supabase = getSupabaseAdmin();
  if (producto) {
    const { data, error } = await supabase
      .from("tienda_productos")
      .select("slug, nombre, descripcion_corta, imagenes, imagen, categoria_slug, tags")
      .eq("slug", producto)
      .limit(1);
    if (error) throw new Error(error.message);
    const p = ((data ?? []) as ProductoPublicado[])[0];
    if (!p) return null;
    const nombre = p.nombre?.trim() ?? "";
    if (!nombre || (Array.isArray(p.tags) && p.tags.includes(ETIQUETA_DE_PRUEBA))) return { vista: null };
    const segmento = p.categoria_slug && SLUG.test(p.categoria_slug) ? p.categoria_slug : p.categoria_slug ? categoria : SEGMENTO_SIN_CATEGORIA;
    return {
      vista: {
        titulo: nombre,
        descripcion: p.descripcion_corta?.trim() || `${nombre} con envío a domicilio y precio final con IVA incluido.`,
        ruta: `/${segmento}/${producto}`,
        tipo: "product",
        foto: fotoDe(p, sitio),
        tarjetas: [],
      },
    };
  }
  const { data, error } = await supabase.rpc("tienda_categorias");
  if (error) throw new Error(error.message);
  const filas = (data ?? []) as CategoriaPublicada[];
  const fila = filas.find((c) => c.slug === categoria);
  if (!fila) return null;
  const nombre = fila.nombre?.trim() ?? "";
  if (!nombre) return { vista: null };
  // La tarjeta de la categoría o, si todavía no tiene, la de la categoría que la contiene.
  const porId = new Map(filas.map((c) => [Number(c.id), c]));
  const tarjetas: Vista["tarjetas"] = [];
  let actual: CategoriaPublicada | undefined = fila;
  for (let nivel = 0; actual && nivel < NIVELES_DE_CATEGORIA; nivel += 1) {
    if (actual.slug && actual.nombre) tarjetas.push({ nombre: `categoria-${actual.slug}`, texto: actual.nombre });
    actual = actual.padre_id === null || actual.padre_id === undefined ? undefined : porId.get(Number(actual.padre_id));
  }
  return {
    vista: {
      titulo: nombre,
      descripcion: fila.descripcion?.trim() || `${nombre} con envío a domicilio y precios finales con IVA incluido.`,
      ruta: `/${categoria}`,
      tipo: null,
      foto: null,
      tarjetas,
    },
  };
}

const ESCAPES: Record<string, string> = { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" };
const escapar = (texto: string | number): string => String(texto).replace(/[&<>"']/g, (c) => ESCAPES[c] ?? c);

/** Cambia el contenido de un <meta> de la base o, si no está, lo agrega antes de </head>. `nombre` va sin caracteres de expresión regular. */
function conMeta(html: string, atributo: "name" | "property", nombre: string, contenido: string): string {
  const etiqueta = `<meta ${atributo}="${nombre}" content="${escapar(contenido)}" />`;
  const patron = new RegExp(`<meta ${atributo}="${nombre}" content="[^"]*" ?/?>`);
  // Con función: un "$" del texto no se toma como referencia del reemplazo.
  return patron.test(html) ? html.replace(patron, () => etiqueta) : html.replace("</head>", () => `    ${etiqueta}\n  </head>`);
}

/** Pone la imagen del enlace compartido en lugar de la del sitio, con sus etiquetas juntas. */
function conImagen(html: string, imagen: Imagen): string {
  const etiquetas = [
    `<meta property="og:image" content="${escapar(imagen.direccion)}" />`,
    ...(imagen.ancho && imagen.alto
      ? [`<meta property="og:image:width" content="${escapar(imagen.ancho)}" />`, `<meta property="og:image:height" content="${escapar(imagen.alto)}" />`]
      : []),
    `<meta property="og:image:alt" content="${escapar(imagen.texto)}" />`,
  ].join("\n    ");
  const sinDetalle = html.replace(/\s*<meta property="og:image:(?:width|height|alt)" content="[^"]*" ?\/?>/g, "");
  const patron = /<meta property="og:image" content="[^"]*" ?\/?>/;
  return patron.test(sinDetalle) ? sinDetalle.replace(patron, () => etiquetas) : sinDetalle.replace("</head>", () => `    ${etiquetas}\n  </head>`);
}

/** La base con lo propio de la página: título, descripción, imagen y dirección. El cuerpo no cambia. */
async function conVistaPropia(base: string, vista: Vista, sitio: string): Promise<string> {
  let imagen: Imagen | null = vista.foto ? { direccion: vista.foto, texto: vista.titulo } : null;
  if (!imagen && vista.tarjetas.length > 0) {
    const disponibles = await tarjetasDelDespliegue(sitio);
    const tarjeta = disponibles ? vista.tarjetas.find((t) => disponibles.nombres.has(t.nombre)) : undefined;
    if (disponibles && tarjeta) {
      imagen = { direccion: `${sitio}/${CARPETA_DE_COMPARTIR}/${tarjeta.nombre}.jpg`, ancho: disponibles.ancho, alto: disponibles.alto, texto: tarjeta.texto };
    }
  }
  const completo = `${vista.titulo} | ${NOMBRE}`;
  let html = base.replace(/<title>[^<]*<\/title>/, () => `<title>${escapar(completo)}</title>`);
  html = conMeta(html, "name", "description", vista.descripcion);
  html = conMeta(html, "property", "og:title", completo);
  html = conMeta(html, "property", "og:description", vista.descripcion);
  if (vista.tipo) html = conMeta(html, "property", "og:type", vista.tipo);
  if (imagen) html = conImagen(html, imagen);
  const direccion = escapar(sitio + vista.ruta);
  return html.replace("</head>", () => `    <link rel="canonical" href="${direccion}" />\n    <meta property="og:url" content="${direccion}" />\n  </head>`);
}

const unSolo = (valor: unknown): string => (typeof valor === "string" ? valor : Array.isArray(valor) && typeof valor[0] === "string" ? valor[0] : "");

export default async function handler(req: VercelRequest, res: VercelResponse) {
  if (req.method !== "GET" && req.method !== "HEAD") {
    res.setHeader("Allow", "GET, HEAD");
    res.status(405).end();
    return;
  }
  const categoria = unSolo(req.query.categoria);
  const producto = unSolo(req.query.producto) || null;
  const sitio = sitioPublico();

  let encontrada = false;
  let vista: Vista | null = null;
  if (SLUG.test(categoria) && (producto === null || SLUG.test(producto))) {
    try {
      const resultado = await buscar(categoria, producto, sitio);
      encontrada = resultado !== null;
      vista = resultado?.vista ?? null;
    } catch (e: unknown) {
      console.error("[pagina]", categoria, producto ?? "", e instanceof Error ? e.message : e);
      encontrada = true;
    }
  }

  const html = await baseDeLaAplicacion();
  res.setHeader("Content-Type", "text/html; charset=utf-8");
  if (!html) {
    // Sin la base no hay aplicación que dibujar: una página mínima con el código que corresponde.
    res.setHeader("Cache-Control", "no-store");
    res
      .status(encontrada ? 503 : 404)
      .send('<!doctype html><html lang="es"><head><meta charset="UTF-8" /><meta name="robots" content="noindex" /><title>Teqo</title></head><body><p>No pudimos cargar la página.</p><a href="/">Ir al inicio</a></body></html>');
    return;
  }
  if (encontrada) {
    // La vista previa propia es un agregado: si falla, la página sale igual, con la base.
    let propia = html;
    if (vista) {
      try {
        propia = await conVistaPropia(html, vista, sitio);
      } catch (e: unknown) {
        console.error("[pagina] no se pudo armar la vista previa:", categoria, producto ?? "", e instanceof Error ? e.message : e);
      }
    }
    res.setHeader("Cache-Control", "public, max-age=0, s-maxage=300, stale-while-revalidate=3600");
    res.status(200).send(propia);
    return;
  }
  res.setHeader("Cache-Control", "public, max-age=0, s-maxage=60");
  res.setHeader("X-Robots-Tag", "noindex");
  res.status(404).send(html);
}
