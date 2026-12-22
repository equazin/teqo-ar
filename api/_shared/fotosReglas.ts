/**
 * Reglas del buscador de fotos del panel, sin red ni variables de entorno (las usan el servidor y las pruebas).
 *
 * La tienda solo usa fotos oficiales del fabricante: de lo que devuelve la búsqueda queda únicamente lo que está
 * publicado en un sitio del fabricante (la página donde aparece la foto, o el servidor que la aloja). Lo de otras
 * tiendas y de sitios de venta se descarta. Nada se asigna solo: cada foto la aprueba una persona en el panel.
 */

/** Lo que el buscador necesita saber de un producto. */
export interface ProductoParaFotos {
  id: number;
  nombre: string;
  marca: string | null;
  /** Número de parte del fabricante, si se conoce. */
  codigo: string | null;
}

/** Un resultado de la búsqueda de imágenes, ya con nombres propios. */
export interface CandidatoDeFoto {
  url: string;
  /** La página donde aparece la foto. */
  pagina?: string | null;
  titulo?: string | null;
  ancho?: number | null;
  alto?: number | null;
}

export interface FotoElegida {
  url: string;
  /** El sitio del fabricante donde está publicada, para mostrarlo en el panel. */
  sitio: string;
  puntaje: number;
}

export interface Eleccion {
  elegidas: FotoElegida[];
  /** Resultados descartados por no estar en un sitio del fabricante. */
  deOtrosSitios: number;
}

const sinAcentos = (texto: string) => texto.normalize("NFD").replace(/[\u0300-\u036f]/g, "");

/** Solo letras y números, en minúscula: "TP-Link" → "tplink", "PRIME B760M-A" → "primeb760ma". */
export function compacto(texto: string | null | undefined): string {
  return sinAcentos(String(texto ?? "")).toLowerCase().replace(/[^a-z0-9]+/g, "");
}

/**
 * Otros nombres con los que un fabricante publica sus fotos: su dominio no siempre lleva el nombre de la marca.
 * La clave y los valores van compactos (ver `compacto`).
 */
const OTROS_DOMINIOS: Record<string, string[]> = {
  westerndigital: ["wd", "wdc", "sandisk"],
  wd: ["westerndigital", "wdc"],
  sandisk: ["westerndigital"],
  hikvision: ["hiksemitech"],
  hiksemi: ["hiksemitech"],
  gigabyte: ["aorus"],
  aorus: ["gigabyte"],
  rog: ["asus"],
  hyperx: ["hp"],
  omen: ["hp"],
  predator: ["acer"],
  nitro: ["acer"],
  legion: ["lenovo"],
  thinkpad: ["lenovo"],
  alienware: ["dell"],
  crucial: ["micron"],
};

const SEGUNDO_NIVEL = new Set(["com", "co", "net", "org", "gob", "gov", "edu", "ac", "ind"]);

/** El servidor de una dirección https, en minúscula y sin "www."; "" si la dirección no sirve. */
export function servidorDe(direccion: string | null | undefined): string {
  try {
    const url = new URL(String(direccion ?? ""));
    if (url.protocol !== "https:") return "";
    return url.hostname.toLowerCase().replace(/^www\./, "");
  } catch {
    return "";
  }
}

/**
 * El nombre propio de un dominio, compacto: de "dlcdnwebimgs.asus.com" → "asus", de "www.lg.com.ar" → "lg".
 * Es lo que se compara con la marca: un subdominio "asus.otratienda.com" no cuenta como ASUS.
 */
export function nombreDelDominio(servidor: string): string {
  const partes = servidor.split(".").filter(Boolean);
  if (partes.length < 2) return "";
  const ultima = partes[partes.length - 1];
  const anteultima = partes[partes.length - 2];
  const sufijoDoble = ultima.length === 2 && SEGUNDO_NIVEL.has(anteultima) && partes.length >= 3;
  return compacto(partes[partes.length - (sufijoDoble ? 3 : 2)]);
}

/** Los nombres de dominio que valen para una marca: el suyo y los de OTROS_DOMINIOS. */
export function dominiosDeLaMarca(marca: string | null | undefined): string[] {
  const clave = compacto(marca);
  if (clave.length < 2) return [];
  return [clave, ...(OTROS_DOMINIOS[clave] ?? [])];
}

/**
 * Si una dirección es de un sitio del fabricante. El nombre del dominio tiene que ser el de la marca; con marcas de
 * cinco letras o más también vale que empiece con ella ("logitechg", "redragonzone"). Con marcas cortas (HP, LG,
 * MSI, ASUS) tiene que ser idéntico: "hpe" o "lge" son otras empresas o no se puede saber.
 */
export function esDelFabricante(marca: string | null | undefined, direccion: string | null | undefined): boolean {
  const nombre = nombreDelDominio(servidorDe(direccion));
  if (!nombre) return false;
  return dominiosDeLaMarca(marca).some((dominio) => nombre === dominio || (dominio.length >= 5 && nombre.startsWith(dominio)));
}

/** Palabras que anuncian compatibilidad: la marca que les sigue no es la del producto ("cartucho para HP"). */
const ANUNCIAN_COMPATIBILIDAD = new Set(["para", "p", "compatible", "compatibles", "alternativo", "alternativa", "simil", "similar", "tipo", "for"]);

/**
 * La marca conocida que aparece en el nombre de un producto, para cuando el producto no tiene marca cargada.
 * Tiene que estar como palabra entera ("HP" no sale de "HPE") y no venir después de "para" o "compatible".
 * Si aparecen varias, vale la primera: los nombres empiezan por el tipo de producto y su marca.
 */
export function marcaEnElNombre(nombre: string | null | undefined, marcasConocidas: readonly string[]): string | null {
  const conocidas = new Map<string, string>();
  for (const marca of marcasConocidas) {
    const clave = compacto(marca);
    if (clave.length >= 2 && !conocidas.has(clave)) conocidas.set(clave, marca.trim());
  }
  if (conocidas.size === 0) return null;

  const palabras = sinAcentos(String(nombre ?? ""))
    .toLowerCase()
    .split(/[^a-z0-9-]+/)
    .map((palabra) => palabra.replace(/^-+|-+$/g, ""))
    .filter(Boolean);
  for (let i = 0; i < palabras.length; i += 1) {
    if (i > 0 && ANUNCIAN_COMPATIBILIDAD.has(palabras[i - 1])) continue;
    // Primero las marcas de varias palabras ("Western Digital", "Cooler Master"), después las de una.
    for (let largo = Math.min(3, palabras.length - i); largo >= 1; largo -= 1) {
      const marca = conocidas.get(compacto(palabras.slice(i, i + largo).join("")));
      if (marca) return marca;
    }
  }
  return null;
}

/**
 * Un número de parte que sirve para buscar: de 5 caracteres o más, con letras y números ("SA400S37/480G") o con
 * números separados ("910-005790"). No sirven un código de barras ni el código interno de un mayorista, que son
 * números corridos.
 */
export function esCodigoParaBuscar(codigo: string | null | undefined): codigo is string {
  const limpio = String(codigo ?? "").trim();
  const junto = compacto(limpio);
  if (junto.length < 5 || limpio.length > 40 || !/[0-9]/.test(junto)) return false;
  if (/[a-z]/.test(junto)) return true;
  return /[0-9][-/.][0-9]/.test(limpio) && ![8, 12, 13, 14].includes(junto.length);
}

const PALABRAS_DE_RELLENO = new Set([
  "para", "con", "sin", "los", "las", "del", "una", "uno", "que", "por", "the", "and", "for", "with",
  "nuevo", "new", "modelo", "model", "serie", "series", "color", "negro", "blanco", "black", "white", "gris",
]);

/** Las palabras del nombre que distinguen al producto, sin acentos ni relleno. */
export function palabrasDelNombre(nombre: string): string[] {
  return sinAcentos(nombre)
    .toLowerCase()
    .replace(/[^a-z0-9+.\- ]+/g, " ")
    .split(/\s+/)
    .map((palabra) => palabra.replace(/^[.\-+]+|[.\-+]+$/g, ""))
    .filter((palabra) => palabra.length >= 2 && !PALABRAS_DE_RELLENO.has(palabra));
}

/**
 * Las búsquedas para un producto, de la más precisa a la más amplia: marca + número de parte, y marca + nombre.
 * Sin marca no hay búsqueda: no se podría saber qué sitio es el del fabricante.
 */
export function consultasPara(producto: ProductoParaFotos): string[] {
  const marca = (producto.marca ?? "").trim();
  if (compacto(marca).length < 2) return [];
  const consultas: string[] = [];
  if (esCodigoParaBuscar(producto.codigo)) consultas.push(`${marca} ${producto.codigo.trim()}`);
  const marcaCompacta = compacto(marca);
  const palabras = palabrasDelNombre(producto.nombre).filter((palabra) => compacto(palabra) !== marcaCompacta).slice(0, 8);
  if (palabras.length >= 2) consultas.push(`${marca} ${palabras.join(" ")}`);
  return consultas;
}

const NO_ES_FOTO_DE_PRODUCTO = [/favicon/i, /logo/i, /banner/i, /sprite/i, /icon[-_.]/i, /placeholder/i, /no[-_]?image/i, /\/thumbs?\//i, /avatar/i, /\.svg(\?|$)/i, /\.gif(\?|$)/i];

/** De 0 a 1: cuánto se parece un resultado a la foto oficial de ese producto. */
export function puntajeDeFoto(candidato: CandidatoDeFoto, producto: ProductoParaFotos): number {
  const texto = compacto(`${candidato.titulo ?? ""} ${candidato.url} ${candidato.pagina ?? ""}`);
  let puntaje = 0;

  if (esCodigoParaBuscar(producto.codigo) && texto.includes(compacto(producto.codigo))) puntaje += 0.45;

  const palabras = palabrasDelNombre(producto.nombre).slice(0, 8);
  if (palabras.length > 0) {
    const titulo = compacto(candidato.titulo);
    const halladas = palabras.filter((palabra) => titulo.includes(compacto(palabra))).length;
    puntaje += 0.25 * (halladas / palabras.length);
  }

  const ancho = Number(candidato.ancho) || 0;
  const alto = Number(candidato.alto) || 0;
  const menor = Math.min(ancho, alto);
  if (menor >= 1000) puntaje += 0.15;
  else if (menor >= 600) puntaje += 0.1;
  else puntaje += 0.05;

  const proporcion = ancho > 0 && alto > 0 ? ancho / alto : 1;
  puntaje += proporcion >= 0.75 && proporcion <= 1.34 ? 0.1 : 0.03;

  if (esDelFabricante(producto.marca, candidato.url)) puntaje += 0.05;
  return Math.min(1, Number(puntaje.toFixed(2)));
}

/**
 * De los resultados de una búsqueda, las fotos que se le proponen al panel: solo https, solo de sitios del
 * fabricante, de 400 px o más si se sabe la medida, sin repetir y ordenadas por puntaje.
 */
export function elegirFotos(candidatos: CandidatoDeFoto[], producto: ProductoParaFotos, maximo = 4): Eleccion {
  const vistas = new Set<string>();
  const elegidas: FotoElegida[] = [];
  let deOtrosSitios = 0;

  for (const candidato of candidatos) {
    const servidor = servidorDe(candidato.url);
    if (!servidor || candidato.url.length > 600) continue;
    if (NO_ES_FOTO_DE_PRODUCTO.some((patron) => patron.test(candidato.url))) continue;
    const ancho = Number(candidato.ancho) || 0;
    const alto = Number(candidato.alto) || 0;
    if (ancho > 0 && alto > 0 && Math.min(ancho, alto) < 400) continue;

    const enLaPagina = esDelFabricante(producto.marca, candidato.pagina);
    if (!enLaPagina && !esDelFabricante(producto.marca, candidato.url)) {
      deOtrosSitios += 1;
      continue;
    }
    const clave = candidato.url.split("?")[0].toLowerCase();
    if (vistas.has(clave)) continue;
    vistas.add(clave);
    elegidas.push({
      url: candidato.url,
      sitio: (enLaPagina ? servidorDe(candidato.pagina) : servidor).slice(0, 80),
      puntaje: puntajeDeFoto(candidato, producto),
    });
  }

  elegidas.sort((a, b) => b.puntaje - a.puntaje);
  return { elegidas: elegidas.slice(0, maximo), deOtrosSitios };
}

// ── Descarga de la foto aprobada ──────────────────────────────────────────────

export type TipoDeFoto = "image/jpeg" | "image/png" | "image/webp";

/** El tipo real de una imagen por sus primeros bytes, o null si no es JPG, PNG ni WEBP. */
export function tipoDeFoto(bytes: Uint8Array): TipoDeFoto | null {
  if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return "image/jpeg";
  if (bytes.length >= 8 && bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47) return "image/png";
  if (
    bytes.length >= 12 &&
    bytes[0] === 0x52 && bytes[1] === 0x49 && bytes[2] === 0x46 && bytes[3] === 0x46 &&
    bytes[8] === 0x57 && bytes[9] === 0x45 && bytes[10] === 0x42 && bytes[11] === 0x50
  ) {
    return "image/webp";
  }
  return null;
}

export const EXTENSION_DE_FOTO: Record<TipoDeFoto, string> = { "image/jpeg": "jpg", "image/png": "png", "image/webp": "webp" };

export interface MedidasDeFoto {
  ancho: number;
  alto: number;
}

const medidas = (ancho: number, alto: number): MedidasDeFoto | null => (ancho > 0 && alto > 0 ? { ancho, alto } : null);

/** El ancho y el alto de un JPG, un PNG o un WEBP, leídos de su encabezado. null si no se pueden leer. */
export function medidasDeFoto(bytes: Uint8Array): MedidasDeFoto | null {
  const tipo = tipoDeFoto(bytes);
  const de16 = (i: number) => (bytes[i] << 8) | bytes[i + 1];
  const de32 = (i: number) => ((bytes[i] << 24) | (bytes[i + 1] << 16) | (bytes[i + 2] << 8) | bytes[i + 3]) >>> 0;

  if (tipo === "image/png") {
    // Las medidas van en el primer bloque (IHDR), después de la firma.
    const esIhdr = bytes.length >= 24 && bytes[12] === 0x49 && bytes[13] === 0x48 && bytes[14] === 0x44 && bytes[15] === 0x52;
    return esIhdr ? medidas(de32(16), de32(20)) : null;
  }

  if (tipo === "image/jpeg") {
    // Se salta de bloque en bloque hasta el que trae las medidas (SOF). Así no se confunde con la miniatura
    // que algunas cámaras guardan adentro de los datos EXIF.
    let i = 2;
    while (i + 3 < bytes.length) {
      if (bytes[i] !== 0xff || bytes[i + 1] === 0xff) {
        i += 1;
        continue;
      }
      const marca = bytes[i + 1];
      if (marca === 0xd8 || marca === 0x01 || (marca >= 0xd0 && marca <= 0xd7)) {
        i += 2;
        continue;
      }
      // Fin de la imagen o comienzo de los datos sin haber pasado por las medidas.
      if (marca === 0xd9 || marca === 0xda) return null;
      const largo = de16(i + 2);
      if (largo < 2) return null;
      if (marca >= 0xc0 && marca <= 0xcf && marca !== 0xc4 && marca !== 0xc8 && marca !== 0xcc) {
        return i + 8 < bytes.length ? medidas(de16(i + 7), de16(i + 5)) : null;
      }
      i += 2 + largo;
    }
    return null;
  }

  if (tipo === "image/webp" && bytes.length >= 30) {
    const formato = String.fromCharCode(bytes[12], bytes[13], bytes[14], bytes[15]);
    if (formato === "VP8X") {
      return medidas(1 + (bytes[24] | (bytes[25] << 8) | (bytes[26] << 16)), 1 + (bytes[27] | (bytes[28] << 8) | (bytes[29] << 16)));
    }
    if (formato === "VP8L" && bytes[20] === 0x2f) {
      return medidas(1 + (((bytes[22] & 0x3f) << 8) | bytes[21]), 1 + (((bytes[24] & 0x0f) << 10) | (bytes[23] << 2) | ((bytes[22] & 0xc0) >> 6)));
    }
    if (formato === "VP8 " && bytes[23] === 0x9d && bytes[24] === 0x01 && bytes[25] === 0x2a) {
      return medidas((bytes[26] | (bytes[27] << 8)) & 0x3fff, (bytes[28] | (bytes[29] << 8)) & 0x3fff);
    }
  }
  return null;
}

/** Una foto de producto tiene que medir al menos esto: más chica es un ícono o una miniatura. */
export const LADO_MAYOR_MINIMO = 400;
export const LADO_MENOR_MINIMO = 200;
/** Si no se pueden leer las medidas, por debajo de este peso no se la toma por una foto. */
const PESO_MINIMO_SIN_MEDIDAS = 15 * 1024;

/** Por qué una imagen no sirve como foto de un producto de la tienda, o null si sirve. */
export function motivoParaNoUsarFoto(bytes: Uint8Array): string | null {
  const medida = medidasDeFoto(bytes);
  if (!medida) return bytes.length < PESO_MINIMO_SIN_MEDIDAS ? "No se pudieron leer las medidas de la imagen y pesa muy poco para ser una foto." : null;
  const chica = Math.max(medida.ancho, medida.alto) < LADO_MAYOR_MINIMO || Math.min(medida.ancho, medida.alto) < LADO_MENOR_MINIMO;
  return chica ? `La imagen mide ${medida.ancho} × ${medida.alto}: es muy chica para ser la foto de un producto.` : null;
}

// ── Si un producto tiene foto ─────────────────────────────────────────────────
// La misma cuenta que hace la base para no dejar publicar sin foto (migración 164, función tienda_tiene_foto):
// si cambia acá, tiene que cambiar allá. El panel viejo guardaba "/placeholder.png" cuando un producto no tenía
// imagen: eso no es una foto.

const RELLENO = /(^|\/)placeholder[^/]*$/;

/** Si una dirección es una foto de verdad: no vacía y no la imagen de relleno. */
export function esFotoReal(url: unknown): url is string {
  if (typeof url !== "string") return false;
  const limpia = url.split("?")[0].split("#")[0].trim().toLowerCase();
  return limpia !== "" && !RELLENO.test(limpia);
}

/** Si el producto tiene al menos una foto de verdad, en image o en images. */
export function tieneFoto(producto: { image?: unknown; images?: unknown }): boolean {
  return esFotoReal(producto.image) || (Array.isArray(producto.images) && producto.images.some(esFotoReal));
}

/**
 * Si una dirección IP es de una red interna o reservada: el servidor nunca descarga de ahí, aunque la dirección
 * figure en una sugerencia. Cubre IPv4, IPv6 y las IPv4 escritas dentro de una IPv6.
 */
export function esIpInterna(ip: string): boolean {
  const texto = ip.trim().toLowerCase();
  const v4 = texto.match(/^(?:::ffff:)?(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/);
  if (v4) {
    const [a, b] = [Number(v4[1]), Number(v4[2])];
    if ([a, b, Number(v4[3]), Number(v4[4])].some((n) => n > 255)) return true;
    return (
      a === 0 || a === 10 || a === 127 || a >= 224 ||
      (a === 100 && b >= 64 && b <= 127) ||
      (a === 169 && b === 254) ||
      (a === 172 && b >= 16 && b <= 31) ||
      (a === 192 && b === 168) ||
      (a === 192 && b === 0) ||
      (a === 198 && (b === 18 || b === 19))
    );
  }
  if (!texto.includes(":")) return true;
  if (texto === "::" || texto === "::1") return true;
  // fc00::/7 (privadas), fe80::/10 (de enlace), ff00::/8 (multidifusión), 64:ff9b::/96 y ::ffff:0:0/96 en hexadecimal.
  return /^f[cd]/.test(texto) || /^fe[89ab]/.test(texto) || texto.startsWith("ff") || texto.startsWith("64:ff9b:") || texto.startsWith("::ffff:");
}
