/**
 * Las reglas para leer un artículo de AIR (api.air-intra.com), sin red ni variables de entorno. Las usan la
 * sincronización automática (api/_shared/airServidor.ts) y la importación del panel (src/lib/api/airSync.ts),
 * para que las dos calculen el mismo costo y el mismo stock.
 *
 * Un artículo de AIR trae, entre otros: codigo, descrip, part_number, precio (sin IVA ni impuestos internos),
 * moneda ("DOL" o pesos), impuesto_iva e impuesto_interno {alicuota, base_imponible, impuesto_determinado} y el
 * stock por depósito: ros (Rosario), lug (Lugano), cba (Córdoba), mza (Mendoza) y air (General), cada uno con
 * {fisico, disponible, entrante}. No trae fotos.
 *
 * - Costo: precio más el impuesto interno (el IVA es crédito fiscal, el interno no). Si viene en pesos se pasa a
 *   dólares con la cotización que AIR informa al ingresar.
 * - Stock: la suma de lo disponible en los depósitos elegidos en el panel (por defecto, Rosario). "General" no se
 *   ofrece: no es la suma de los otros y no está documentado qué cuenta.
 * - Aparte, para Mercado Libre: lo disponible en cada depósito y el impuesto interno que ya está dentro del costo.
 *   No cambian el costo, el stock ni el precio de la tienda. Sus tres columnas las crea la migración 183, que se
 *   aplica ANTES de publicar este código: sin ellas la base rechaza la fila entera y AIR deja de actualizarse.
 */

export type DepositoDeAir = "ros" | "lug" | "cba" | "mza";

export const DEPOSITOS_DE_AIR: ReadonlyArray<{ clave: DepositoDeAir; nombre: string }> = [
  { clave: "ros", nombre: "Rosario" },
  { clave: "lug", nombre: "Lugano" },
  { clave: "cba", nombre: "Córdoba" },
  { clave: "mza", nombre: "Mendoza" },
];

export const DEPOSITOS_POR_DEFECTO: readonly DepositoDeAir[] = ["ros"];

/** Lo que se guarda en stock_por_deposito cuando AIR deja de ofrecer un artículo. En nulo diría "falta leer AIR". */
const SIN_STOCK_EN_NINGUN_DEPOSITO: Readonly<Record<DepositoDeAir, number>> = { ros: 0, lug: 0, cba: 0, mza: 0 };

/** Lo más grande que entra en impuesto_interno_alicuota, numeric(6,2). Un dato pasado de eso frenaría toda la tanda. */
const ALICUOTA_MAXIMA = 9999.99;

/** Días que suma un producto que no está en Rosario y viaja desde otro depósito. */
const DEMORA_DESDE_OTRO_DEPOSITO = 3;

export interface StockDeAir {
  name?: unknown;
  fisico?: unknown;
  disponible?: unknown;
  entrante?: unknown;
}

export interface ImpuestoDeAir {
  alicuota?: unknown;
  base_imponible?: unknown;
  impuesto_determinado?: unknown;
}

export interface ArticuloDeAir {
  codigo?: unknown;
  descrip?: unknown;
  part_number?: unknown;
  precio?: unknown;
  moneda?: unknown;
  impuesto_iva?: ImpuestoDeAir | null;
  impuesto_interno?: ImpuestoDeAir | null;
  ros?: StockDeAir | null;
  lug?: StockDeAir | null;
  cba?: StockDeAir | null;
  mza?: StockDeAir | null;
  air?: StockDeAir | null;
  [clave: string]: unknown;
}

/** Los campos de product_suppliers que salen de un artículo de AIR. */
export interface CamposDeAir {
  cost_price: number;
  source_cost_price: number;
  source_currency: "USD" | "ARS";
  source_exchange_rate: number | null;
  stock_available: number;
  /** Unidades en camino a los depósitos que cuentan: son las que se pueden ofrecer en preventa. */
  stock_entrante: number;
  /** Lo disponible en cada depósito, cuente o no como stock de la tienda. */
  stock_por_deposito: Record<DepositoDeAir, number>;
  /** El impuesto interno que ya está sumado en source_cost_price, en la misma moneda. Cero si el artículo no lleva. */
  impuesto_interno: number;
  /** La alícuota del impuesto interno que informa AIR, en porcentaje. */
  impuesto_interno_alicuota: number;
  active: boolean;
  lead_time_days: number;
}

export type LecturaDeArticulo =
  | { ok: true; campos: CamposDeAir }
  /** sin_precio: AIR no informa precio. moneda: está en pesos sin cotización, o en una moneda que no se reconoce. */
  | { ok: false; motivo: "sin_precio" | "moneda" };

const redondear = (valor: number, decimales: number) => Number(valor.toFixed(decimales));

/** Un número de AIR: acepta números y textos como "1480.00", "1.480,50" o "1480,5". */
export function numeroDeAir(valor: unknown): number {
  if (typeof valor === "number") return Number.isFinite(valor) ? valor : 0;
  if (typeof valor !== "string") return 0;
  let texto = valor.trim().replace(/\s+/g, "");
  if (!texto) return 0;
  if (texto.includes(",") && texto.includes(".")) {
    texto = texto.lastIndexOf(",") > texto.lastIndexOf(".") ? texto.replace(/\./g, "").replace(",", ".") : texto.replace(/,/g, "");
  } else if (texto.includes(",")) {
    texto = texto.replace(",", ".");
  }
  const n = Number(texto);
  return Number.isFinite(n) ? n : 0;
}

/** El código de un artículo para compararlo: sin espacios, sin ceros a la izquierda y en mayúsculas. */
export function claveDeCodigo(valor: unknown): string {
  return String(valor ?? "")
    .trim()
    .replace(/^0+(?=.)/, "")
    .toUpperCase();
}

/** Los depósitos de una configuración guardada: solo los conocidos, sin repetir; si no queda ninguno, Rosario. */
export function depositosValidos(valor: unknown): DepositoDeAir[] {
  const conocidos = new Set<string>(DEPOSITOS_DE_AIR.map((d) => d.clave));
  const elegidos = Array.isArray(valor) ? valor.filter((v): v is DepositoDeAir => typeof v === "string" && conocidos.has(v)) : [];
  const unicos = DEPOSITOS_DE_AIR.map((d) => d.clave).filter((clave) => elegidos.includes(clave));
  return unicos.length > 0 ? unicos : [...DEPOSITOS_POR_DEFECTO];
}

/** "DOL" es dólares; sin dato se toma como dólares, que es como AIR publica su lista. Nulo si no se reconoce. */
export function monedaDeAir(valor: unknown): "USD" | "ARS" | null {
  const texto = String(valor ?? "").trim().toUpperCase();
  if (!texto) return "USD";
  if (/^(DOL|USD|U\$S|US\$)/.test(texto)) return "USD";
  if (/^(PES|ARS|\$)/.test(texto)) return "ARS";
  return null;
}

/** El impuesto interno de un artículo, en la moneda del precio. */
function impuestoInterno(articulo: ArticuloDeAir, precio: number): number {
  const interno = articulo.impuesto_interno;
  if (!interno) return 0;
  const determinado = numeroDeAir(interno.impuesto_determinado);
  if (determinado > 0) return determinado;
  const alicuota = numeroDeAir(interno.alicuota);
  if (alicuota <= 0) return 0;
  const base = numeroDeAir(interno.base_imponible) || precio;
  return (base * alicuota) / 100;
}

const disponibleEn = (articulo: ArticuloDeAir, clave: DepositoDeAir) => Math.max(0, Math.floor(numeroDeAir(articulo[clave]?.disponible)));

/** Lo disponible en cada depósito. Siempre van los cuatro: el que AIR no informa vale cero. */
export function stockPorDepositoDeAir(articulo: ArticuloDeAir): Record<DepositoDeAir, number> {
  return {
    ros: disponibleEn(articulo, "ros"),
    lug: disponibleEn(articulo, "lug"),
    cba: disponibleEn(articulo, "cba"),
    mza: disponibleEn(articulo, "mza"),
  };
}

/** Lo disponible en los depósitos elegidos y la demora si no hay nada en Rosario. */
export function stockDeAir(articulo: ArticuloDeAir, depositos: readonly DepositoDeAir[]): { disponible: number; demora: number } {
  const elegidos = depositos.length > 0 ? depositos : DEPOSITOS_POR_DEFECTO;
  const disponible = elegidos.reduce((total, clave) => total + disponibleEn(articulo, clave), 0);
  const enRosario = elegidos.includes("ros") ? disponibleEn(articulo, "ros") : 0;
  return { disponible, demora: disponible > 0 && enRosario <= 0 ? DEMORA_DESDE_OTRO_DEPOSITO : 0 };
}

/** Lo que está por entrar a cualquiera de los depósitos de AIR. */
export function entranteDeAir(articulo: ArticuloDeAir): number {
  return (["ros", "lug", "cba", "mza", "air"] as const).reduce((total, clave) => total + Math.max(0, numeroDeAir(articulo[clave]?.entrante)), 0);
}

/**
 * Lo que está por entrar a los depósitos elegidos, los mismos que cuentan como stock: son las unidades que se
 * pueden ofrecer en preventa. Si AIR no reparte los entrantes por depósito y los informa solo en el total general,
 * vale ese total.
 */
export function entranteDeAirEn(articulo: ArticuloDeAir, depositos: readonly DepositoDeAir[]): number {
  const elegidos = depositos.length > 0 ? depositos : DEPOSITOS_POR_DEFECTO;
  const de = (clave: DepositoDeAir | "air") => Math.max(0, Math.floor(numeroDeAir(articulo[clave]?.entrante)));
  const porDeposito = DEPOSITOS_DE_AIR.reduce((total, { clave }) => total + de(clave), 0);
  if (porDeposito === 0) return de("air");
  return elegidos.reduce((total, clave) => total + de(clave), 0);
}

/**
 * Costo comparable en dólares, stock (el total y el de cada depósito), impuesto interno y demora de un artículo de AIR.
 * `cotizacion` es el dólar que AIR informa al ingresar (campo cotiza); solo hace falta para los precios en pesos.
 */
export function camposDeAir(articulo: ArticuloDeAir, opciones: { cotizacion: number | null; depositos: readonly DepositoDeAir[] }): LecturaDeArticulo {
  const precio = numeroDeAir(articulo.precio);
  if (precio <= 0) return { ok: false, motivo: "sin_precio" };
  const moneda = monedaDeAir(articulo.moneda);
  if (!moneda) return { ok: false, motivo: "moneda" };
  const cotizacion = opciones.cotizacion && opciones.cotizacion > 0 ? opciones.cotizacion : null;
  if (moneda === "ARS" && !cotizacion) return { ok: false, motivo: "moneda" };

  const interno = impuestoInterno(articulo, precio);
  const original = redondear(precio + interno, 4);
  const enDolares = moneda === "ARS" ? redondear(original / (cotizacion as number), 4) : original;
  const { disponible, demora } = stockDeAir(articulo, opciones.depositos);
  return {
    ok: true,
    campos: {
      cost_price: enDolares,
      source_cost_price: original,
      source_currency: moneda,
      source_exchange_rate: cotizacion,
      stock_available: disponible,
      stock_entrante: entranteDeAirEn(articulo, opciones.depositos),
      stock_por_deposito: stockPorDepositoDeAir(articulo),
      // La base no acepta negativos en estas dos columnas, y una sola fila rechazada frena toda la tanda.
      impuesto_interno: Math.max(0, redondear(interno, 4)),
      impuesto_interno_alicuota: redondear(Math.min(ALICUOTA_MAXIMA, Math.max(0, numeroDeAir(articulo.impuesto_interno?.alicuota))), 2),
      active: true,
      lead_time_days: demora,
    },
  };
}

// ── De una lectura de AIR a los cambios en las filas vinculadas ───────────────

/** Una fila de product_suppliers vinculada a AIR. */
export interface FilaDeAir {
  id: string;
  product_id: number;
  supplier_id: string;
  external_id: string | null;
  cost_price: number | null;
  stock_available: number | null;
  stock_entrante?: number | null;
  active: boolean | null;
  last_synced_at: string | null;
}

export interface CambiosDeAir {
  /** Filas con el costo, el stock y los entrantes que informó AIR. */
  encontradas: Array<Record<string, unknown>>;
  /** Filas que quedan sin stock en ningún depósito ni entrantes, y conservan el último costo y su impuesto interno. */
  sinStock: Array<Record<string, unknown>>;
  /** Productos a los que hay que pasarles costo o stock nuevos. */
  cambiados: number[];
  /** Vinculados que AIR ya no devuelve, o devuelve sin precio. */
  noEncontrados: number;
  /** Vinculados con un precio en pesos que no se pudo pasar a dólares: no se tocaron. */
  omitidos: number;
  /** Vinculados con stock o entrantes por los que se preguntó y AIR no contestó nada confiable: no se tocaron. */
  sinNoticias: number;
  /** De esos, los que llevaban más de HORAS_SIN_NOTICIAS sin confirmarse y por eso quedaron sin stock. */
  vencidos: number;
}

/** Pasado este tiempo sin que AIR confirme un producto por el que se le pregunta, dejan de ofrecerse su stock y sus entrantes. */
export const HORAS_SIN_NOTICIAS = 48;

const cambio = (a: number, b: number) => Math.abs(a - b) >= 0.005;

/**
 * Qué hay que escribir en las filas vinculadas a AIR después de una lectura (ver stockYPrecioDeAir):
 * - AIR devolvió el artículo con un precio que se puede leer: costo, stock y entrantes nuevos.
 * - AIR contestó por esa lista y el artículo no vino, o vino sin precio: queda sin stock ni entrantes y conserva
 *   el costo.
 * - Vino en pesos y no hay cotización: no se toca.
 * - Se preguntó y AIR no contestó nada confiable: no se toca, salvo que tenga stock o entrantes y lleve más de
 *   48 horas sin confirmarse; ahí queda sin stock ni entrantes, para no vender algo que AIR dejó de informar.
 * - No se llegó a preguntar (faltó tiempo): no se toca; las más viejas van primero en la próxima corrida.
 */
export function cambiosDeAir(
  filas: readonly FilaDeAir[],
  lectura: { articulos: ReadonlyMap<string, ArticuloDeAir>; consultados: ReadonlySet<string>; preguntados: ReadonlySet<string> },
  opciones: { cotizacion: number | null; depositos: readonly DepositoDeAir[]; ahora: Date },
): CambiosDeAir {
  const ahora = opciones.ahora.toISOString();
  const limite = opciones.ahora.getTime() - HORAS_SIN_NOTICIAS * 60 * 60_000;
  const cambios: CambiosDeAir = { encontradas: [], sinStock: [], cambiados: [], noEncontrados: 0, omitidos: 0, sinNoticias: 0, vencidos: 0 };
  const cambiados = new Set<number>();

  for (const fila of filas) {
    const clave = claveDeCodigo(fila.external_id);
    if (!clave) continue;
    const base = { id: fila.id, product_id: fila.product_id, supplier_id: fila.supplier_id, last_synced_at: ahora, updated_at: ahora };
    const stock = fila.stock_available ?? 0;
    const entrante = fila.stock_entrante ?? 0;
    const dejarSinStock = () => {
      if (stock !== 0) cambiados.add(fila.product_id);
      cambios.sinStock.push({ ...base, stock_available: 0, stock_entrante: 0, stock_por_deposito: { ...SIN_STOCK_EN_NINGUN_DEPOSITO } });
    };

    if (!lectura.consultados.has(clave)) {
      if (!lectura.preguntados.has(clave) || (stock <= 0 && entrante <= 0)) continue;
      cambios.sinNoticias += 1;
      const ultima = fila.last_synced_at ? Date.parse(fila.last_synced_at) : Number.NaN;
      if (Number.isFinite(ultima) && ultima < limite) {
        cambios.vencidos += 1;
        dejarSinStock();
      }
      continue;
    }

    const articulo = lectura.articulos.get(clave);
    const leido = articulo ? camposDeAir(articulo, opciones) : null;
    if (leido && leido.ok) {
      const { campos } = leido;
      if (cambio(Number(fila.cost_price ?? 0), campos.cost_price) || stock !== campos.stock_available || fila.active !== campos.active) {
        cambiados.add(fila.product_id);
      }
      cambios.encontradas.push({ ...base, ...campos });
    } else if (leido && "motivo" in leido && leido.motivo === "moneda") {
      cambios.omitidos += 1;
    } else {
      cambios.noEncontrados += 1;
      dejarSinStock();
    }
  }
  cambios.cambiados = [...cambiados];
  return cambios;
}

// ── Metadatos (q=get_meta) ───────────────────────────────────────────────────
// La documentación de AIR nombra la consulta pero no dice qué devuelve. Se guarda solo la forma de la respuesta
// (nombres de campos, cuántas fotos y de qué servidor), nunca los valores.

export interface FormaDeMetadatos {
  /** Qué devolvió AIR: un objeto, una lista, un texto suelto o nada. */
  tipo: "objeto" | "lista" | "texto" | "vacio";
  /** Los nombres de los campos con su ruta, sin valores. */
  campos: string[];
  /** Cuántas direcciones de imagen aparecen. */
  imagenes: number;
  /** Los servidores de esas imágenes. */
  servidores: string[];
  /** Los campos que traen un texto largo: una descripción o una ficha técnica. */
  textos: string[];
}

const DIRECCION_DE_IMAGEN = /https?:\/\/[^\s"'<>\\)]+?\.(?:jpe?g|png|webp|avif|gif)(?:\?[^\s"'<>\\)]*)?/gi;
const NOMBRE_DE_FOTO = /ima?gen|image|foto|photo|picture|thumb|galer/i;
const MAXIMO_DE_CAMPOS = 60;
const MAXIMO_DE_NODOS = 4000;

function recorrer(valor: unknown, ruta: string, visitar: (ruta: string, clave: string, valor: unknown) => void, estado: { nodos: number }, nivel = 0): void {
  if (estado.nodos > MAXIMO_DE_NODOS || nivel > 5) return;
  estado.nodos += 1;
  if (Array.isArray(valor)) {
    for (const item of valor.slice(0, 40)) recorrer(item, `${ruta}[]`, visitar, estado, nivel + 1);
    return;
  }
  if (valor && typeof valor === "object") {
    for (const [clave, hijo] of Object.entries(valor as Record<string, unknown>)) {
      const propia = ruta ? `${ruta}.${clave}` : clave;
      visitar(propia, clave, hijo);
      recorrer(hijo, propia, visitar, estado, nivel + 1);
    }
  }
}

/** Las direcciones de imagen que aparecen en cualquier parte de una respuesta de metadatos, sin repetir. */
export function imagenesDeMetadatos(crudo: unknown): string[] {
  const encontradas = new Set<string>();
  const mirar = (clave: string, valor: unknown) => {
    if (typeof valor !== "string") return;
    for (const coincidencia of valor.match(DIRECCION_DE_IMAGEN) ?? []) encontradas.add(coincidencia);
    const texto = valor.trim();
    if (NOMBRE_DE_FOTO.test(clave) && /^https?:\/\/\S+$/.test(texto)) encontradas.add(texto);
  };
  if (typeof crudo === "string") mirar("", crudo);
  const visitarLista = (valor: unknown) => {
    if (Array.isArray(valor)) for (const item of valor) if (typeof item === "string") mirar("", item);
  };
  visitarLista(crudo);
  recorrer(
    crudo,
    "",
    (_ruta, clave, valor) => {
      mirar(clave, valor);
      if (Array.isArray(valor)) for (const item of valor) if (typeof item === "string") mirar(clave, item);
    },
    { nodos: 0 },
  );
  return [...encontradas].filter((url) => url.startsWith("https://") || url.startsWith("http://"));
}

/** La forma de una respuesta de metadatos: qué campos trae y si hay fotos, sin copiar ningún valor. */
export function formaDeMetadatos(crudo: unknown): FormaDeMetadatos {
  const campos = new Set<string>();
  const textos = new Set<string>();
  recorrer(
    crudo,
    "",
    (ruta, _clave, valor) => {
      if (campos.size < MAXIMO_DE_CAMPOS) campos.add(ruta);
      if (typeof valor === "string" && valor.trim().length >= 120 && textos.size < 12) textos.add(ruta);
    },
    { nodos: 0 },
  );
  const imagenes = imagenesDeMetadatos(crudo);
  const servidores = new Set<string>();
  for (const url of imagenes) {
    try {
      servidores.add(new URL(url).hostname);
    } catch {
      // Una dirección mal formada no suma servidor.
    }
  }
  const vacio = crudo === null || crudo === undefined || crudo === "" || (Array.isArray(crudo) && crudo.length === 0) || (typeof crudo === "object" && !Array.isArray(crudo) && Object.keys(crudo as object).length === 0);
  return {
    tipo: vacio ? "vacio" : Array.isArray(crudo) ? "lista" : typeof crudo === "object" ? "objeto" : "texto",
    campos: [...campos],
    imagenes: imagenes.length,
    servidores: [...servidores].slice(0, 6),
    textos: [...textos],
  };
}

// ── Fotos de la ficha (q=get_meta, pictures[].source) ─────────────────────────
// La ficha de un artículo tiene la forma de una publicación de Mercado Libre: título, atributos, garantía y
// pictures[].source, que son las direcciones de sus fotos. Acá solo se leen esas direcciones; bajarlas y
// revisarlas es tarea del servidor (api/_shared/airFotos.ts).

/** Cuántas fotos de AIR se guardan por producto, como máximo. */
export const FOTOS_DE_AIR_POR_PRODUCTO = 5;

/** Nombres de archivo de una imagen de relleno ("sin imagen", "no disponible"): eso no es una foto del producto. */
const ARCHIVO_DE_RELLENO = /(^|[-_. ])(sin[-_ ]?(imagen|foto)|no[-_ ]?(imagen|image|foto|photo|disponible|available)|noimage|nophoto|placeholder)([-_. ]|$)/i;

export interface FotosDeLaFicha {
  /** Las direcciones para bajar, en el orden de AIR, sin repetir y siempre por https. */
  direcciones: string[];
  /** Cuántas entradas de pictures no se pueden usar: sin dirección, con una dirección incompleta o de relleno. */
  descartadas: number;
}

function direccionDeFoto(valor: unknown): string | null {
  if (typeof valor !== "string") return null;
  const texto = valor.trim();
  if (!texto || texto.length > 600) return null;
  let url: URL;
  try {
    // Una dirección sin servidor ("fotos/1.jpg") no se puede completar: no se sabe de dónde cuelga.
    url = new URL(texto.startsWith("//") ? `https:${texto}` : texto);
  } catch {
    return null;
  }
  if (url.protocol === "http:") url.protocol = "https:";
  if (url.protocol !== "https:" || url.username || url.password) return null;
  let archivo = url.pathname.split("/").pop() ?? "";
  try {
    archivo = decodeURIComponent(archivo);
  } catch {
    // Queda como vino.
  }
  return ARCHIVO_DE_RELLENO.test(archivo) ? null : url.href;
}

/**
 * Las fotos que trae la ficha de un artículo de AIR. Solo cuentan las de pictures: una dirección suelta dentro de
 * un texto de la ficha puede ser cualquier cosa. La respuesta puede venir como objeto o como lista de un objeto.
 */
export function fotosDeLaFichaDeAir(crudo: unknown, maximo = FOTOS_DE_AIR_POR_PRODUCTO): FotosDeLaFicha {
  const ficha = Array.isArray(crudo) ? crudo.find((item) => item && typeof item === "object" && !Array.isArray(item)) : crudo;
  const lista = ficha && typeof ficha === "object" ? (ficha as Record<string, unknown>).pictures : null;
  const direcciones: string[] = [];
  let descartadas = 0;
  for (const item of Array.isArray(lista) ? lista : []) {
    const valor = item && typeof item === "object" && !Array.isArray(item) ? (item as Record<string, unknown>).source : item;
    const direccion = direccionDeFoto(valor);
    if (!direccion) descartadas += 1;
    else if (!direcciones.includes(direccion) && direcciones.length < maximo) direcciones.push(direccion);
  }
  return { direcciones, descartadas };
}
