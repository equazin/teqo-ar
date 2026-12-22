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
