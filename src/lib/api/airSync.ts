import { checkAirToken, fetchAirCatalogo, fetchAllAirProducts, fetchAllAirSyp, type AirProduct, type AirSyp } from "@/lib/api/airApi";
import { syncSupplierCatalogRecords, type SupplierCatalogRecord } from "@/lib/api/supplierSync";
import {
  camposDeAir,
  DEPOSITOS_POR_DEFECTO,
  depositosValidos,
  entranteDeAir,
  monedaDeAir,
  numeroDeAir,
  stockDeAir,
  type ArticuloDeAir,
  type DepositoDeAir,
} from "@/lib/suppliers/air/reglas";
import { supabase } from "@/lib/supabase";

export interface SyncProgress {
  phase: "idle" | "checking" | "fetching" | "upserting" | "done" | "error";
  page: number;
  fetched: number;
  processed?: number;
  total?: number;
  inserted: number;
  updated: number;
  skipped: number;
  errors: string[];
  startedAt?: string;
  finishedAt?: string;
  durationSeconds?: number;
}

export type SyncProgressCallback = (p: SyncProgress) => void;

const INITIAL: SyncProgress = {
  phase: "idle",
  page: 0,
  fetched: 0,
  processed: 0,
  total: 0,
  inserted: 0,
  updated: 0,
  skipped: 0,
  errors: [],
};

const AIR_SUPPLIER_NAME = "AIR";
const AIR_INCOMING_LEAD_TIME_DAYS = 5;

// ── Lo que hace falta saber para leer un artículo ────────────────────────────

/**
 * Con qué se lee un artículo de AIR: el dólar de AIR (para los precios en pesos), los depósitos que cuentan como
 * stock (los que se eligen en Precios › Dólar) y los nombres de rubros y grupos, que en el artículo vienen en código.
 */
export interface ContextoDeAir {
  cotizacion: number | null;
  depositos: DepositoDeAir[];
  rubros: ReadonlyMap<string, string>;
  grupos: ReadonlyMap<string, string>;
}

export const CONTEXTO_DE_AIR_POR_DEFECTO: ContextoDeAir = {
  cotizacion: null,
  depositos: [...DEPOSITOS_POR_DEFECTO],
  rubros: new Map(),
  grupos: new Map(),
};

const CLAVE_DEL_CATALOGO = "air_catalogo_v1";
const DIAS_DEL_CATALOGO = 7;
const MINUTOS_DE_LA_COTIZACION = 30;

type Nombres = Array<[string, string]>;
let catalogoEnMemoria: { rubros: Nombres; grupos: Nombres } | null = null;
let cotizacionEnMemoria: { valor: number; hasta: number } | null = null;

/** Para las pruebas: olvida el catálogo y la cotización guardados en memoria. */
export function olvidarContextoDeAir(): void {
  catalogoEnMemoria = null;
  cotizacionEnMemoria = null;
}

const codigoDe = (valor: unknown) => String(valor ?? "").trim();

function nombresDe(lista: unknown): Nombres {
  if (!Array.isArray(lista)) return [];
  return lista
    .map((item): [string, string] => [codigoDe((item as { codigo?: unknown })?.codigo), codigoDe((item as { nombre?: unknown })?.nombre)])
    .filter(([codigo, nombre]) => codigo !== "" && nombre !== "");
}

/**
 * Los nombres de rubros y grupos de AIR. Cambian muy poco y AIR rechaza la misma consulta repetida dentro de los
 * 5 minutos, así que se guardan en el navegador por una semana. Si no se pueden traer, vale la última copia.
 */
async function catalogoDeAir(): Promise<{ rubros: Nombres; grupos: Nombres }> {
  if (catalogoEnMemoria) return catalogoEnMemoria;
  let guardado: { guardado?: string; rubros?: Nombres; grupos?: Nombres } | null = null;
  try {
    guardado = JSON.parse(localStorage.getItem(CLAVE_DEL_CATALOGO) ?? "null");
  } catch {
    guardado = null;
  }
  const copia = guardado && Array.isArray(guardado.rubros) && Array.isArray(guardado.grupos) ? { rubros: guardado.rubros, grupos: guardado.grupos } : null;
  const edad = copia && guardado?.guardado ? Date.now() - Date.parse(guardado.guardado) : Number.POSITIVE_INFINITY;
  if (copia && edad < DIAS_DEL_CATALOGO * 24 * 60 * 60_000) {
    catalogoEnMemoria = copia;
    return copia;
  }
  try {
    const catalogo = await fetchAirCatalogo();
    const nuevo = { rubros: nombresDe(catalogo?.rubros), grupos: nombresDe(catalogo?.grupos) };
    if (nuevo.rubros.length > 0 || nuevo.grupos.length > 0) {
      catalogoEnMemoria = nuevo;
      try {
        localStorage.setItem(CLAVE_DEL_CATALOGO, JSON.stringify({ guardado: new Date().toISOString(), ...nuevo }));
      } catch {
        // Sin lugar en el navegador: queda en memoria.
      }
      return nuevo;
    }
  } catch {
    // Sin catálogo: sigue con la copia anterior, o sin nombres.
  }
  return copia ?? { rubros: [], grupos: [] };
}

async function depositosElegidos(): Promise<DepositoDeAir[]> {
  try {
    const { data } = await supabase.from("tienda_configuracion").select("valor").eq("clave", "sincronizacion_air").maybeSingle();
    return depositosValidos((data?.valor as { depositos?: unknown } | null)?.depositos);
  } catch {
    return [...DEPOSITOS_POR_DEFECTO];
  }
}

async function cotizacionDeAir(): Promise<number | null> {
  if (cotizacionEnMemoria && cotizacionEnMemoria.hasta > Date.now()) return cotizacionEnMemoria.valor;
  try {
    const valor = numeroDeAir((await checkAirToken())?.cotiza);
    if (valor > 0) {
      cotizacionEnMemoria = { valor, hasta: Date.now() + MINUTOS_DE_LA_COTIZACION * 60_000 };
      return valor;
    }
  } catch {
    // Sin cotización: los artículos en pesos se saltean, los que vienen en dólares no la necesitan.
  }
  return null;
}

/**
 * Arma el contexto para leer `articulos`. La cotización solo se le pide a AIR si alguno viene en pesos, y los
 * nombres de rubros y grupos solo si `conNombres` (hacen falta para dar de alta, no para actualizar costos).
 */
export async function cargarContextoDeAir(articulos: readonly ArticuloDeAir[] = [], opciones: { conNombres?: boolean } = {}): Promise<ContextoDeAir> {
  const hayEnPesos = articulos.some((articulo) => monedaDeAir(articulo.moneda) === "ARS");
  const [depositos, cotizacion, catalogo] = await Promise.all([
    depositosElegidos(),
    hayEnPesos ? cotizacionDeAir() : Promise.resolve(null),
    opciones.conNombres === false ? Promise.resolve({ rubros: [] as Nombres, grupos: [] as Nombres }) : catalogoDeAir(),
  ]);
  return { cotizacion, depositos, rubros: new Map(catalogo.rubros), grupos: new Map(catalogo.grupos) };
}

/** El nombre de un rubro o de un grupo. Un rubro "001-0160" sin nombre propio toma el de su familia, "001". */
export function nombreEnAir(nombres: ReadonlyMap<string, string>, codigo: unknown): string | null {
  const clave = codigoDe(codigo);
  if (!clave) return null;
  return nombres.get(clave) ?? nombres.get(clave.replace(/^0+(?=.)/, "")) ?? nombres.get(clave.split("-")[0]) ?? null;
}

// ── De un artículo de AIR a un registro del catálogo ─────────────────────────

/** Lo que se ve de un artículo antes de importarlo: lo mismo que después se guarda. */
export interface VistaDeArticulo {
  /** Costo comparable en dólares, con impuesto interno. Nulo si no se puede leer. */
  costoUsd: number | null;
  /** Por qué no se puede leer: sin precio, o en pesos sin la cotización de AIR. */
  motivo: "sin_precio" | "moneda" | null;
  moneda: "USD" | "ARS";
  /** Lo disponible en los depósitos elegidos. */
  stock: number;
  /** Lo disponible en el resto de los depósitos, que no cuenta como stock. */
  stockEnOtros: number;
  entrante: number;
  marca: string | null;
  rubro: string | null;
}

export function leerArticuloDeAir(articulo: ArticuloDeAir, contexto: ContextoDeAir): VistaDeArticulo {
  const leido = camposDeAir(articulo, contexto);
  const { disponible } = stockDeAir(articulo, contexto.depositos);
  const enTodos = stockDeAir(articulo, ["ros", "lug", "cba", "mza"]).disponible;
  return {
    costoUsd: "campos" in leido ? leido.campos.cost_price : null,
    motivo: "motivo" in leido ? leido.motivo : null,
    moneda: monedaDeAir(articulo.moneda) ?? "USD",
    stock: disponible,
    stockEnOtros: Math.max(0, enTodos - disponible),
    entrante: entranteDeAir(articulo),
    marca: nombreEnAir(contexto.grupos, articulo.grupo),
    rubro: nombreEnAir(contexto.rubros, articulo.rubro),
  };
}

/** Un número de parte que en realidad es un código de barras (EAN o UPC). */
const esCodigoDeBarras = (valor: string) => /^\d{12,14}$/.test(valor);

/**
 * El registro de un artículo de AIR, o null si no se puede leer su precio. Costo, moneda, stock y demora salen
 * de las mismas reglas que usa la sincronización automática (api/_shared/airReglas.ts).
 */
function buildAirCatalogRecord(product: AirProduct, contexto: ContextoDeAir): SupplierCatalogRecord | null {
  const leido = camposDeAir(product, contexto);
  if (!leido.ok) return null;
  const { campos } = leido;
  const incomingStock = entranteDeAir(product);
  const otros = Math.max(0, stockDeAir(product, ["ros", "lug", "cba", "mza"]).disponible - campos.stock_available);
  const partNumber = String(product.part_number ?? "").trim() || null;
  const sku = String(product.codigo ?? "").trim();
  const leadTimeDays = campos.stock_available > 0 ? campos.lead_time_days : incomingStock > 0 ? AIR_INCOMING_LEAD_TIME_DAYS : 0;
  const marca = nombreEnAir(contexto.grupos, product.grupo);
  const rubro = nombreEnAir(contexto.rubros, product.rubro);

  return {
    supplierName: AIR_SUPPLIER_NAME,
    supplierExternalId: sku,
    supplierSku: sku,
    canonicalSku: partNumber || sku,
    manufacturerPartNumber: partNumber,
    ean: partNumber && esCodigoDeBarras(partNumber) ? partNumber : null,
    brand: marca,
    name: String(product.descrip ?? "").trim(),
    description: partNumber ? `Part#: ${partNumber}` : "",
    category: rubro ?? "Sin categoria",
    image: "",
    costPrice: campos.cost_price,
    sourceCostPrice: campos.source_cost_price,
    sourceCurrency: campos.source_currency,
    sourceExchangeRate: campos.source_exchange_rate,
    stockAvailable: campos.stock_available,
    stockPorDeposito: campos.stock_por_deposito,
    impuestoInterno: campos.impuesto_interno,
    impuestoInternoAlicuota: campos.impuesto_interno_alicuota,
    active: campos.active,
    ivaRate: numeroDeAir(product.impuesto_iva?.alicuota) || 21,
    leadTimeDays,
    priceMultiplier: 1,
    metadata: {
      ...(otros > 0 ? { air_stock_otros_depositos: String(otros) } : {}),
      ...(incomingStock > 0
        ? {
            air_incoming_stock: String(incomingStock),
            air_incoming_lead_days: String(leadTimeDays || AIR_INCOMING_LEAD_TIME_DAYS),
          }
        : {}),
      // air_group es el nombre (lo usa el emparejador como marca); los códigos quedan aparte.
      ...(marca ? { air_group: marca } : {}),
      air_group_code: String(product.grupo ?? "").trim() || null,
      air_rubro: String(product.rubro ?? "").trim() || null,
      air_part_number: partNumber,
      ...(String(product.garantia ?? "").trim() ? { air_garantia: String(product.garantia).trim() } : {}),
    },
  };
}

/** El registro de una fila de stock y precio (q=syp): no trae nombre ni número de parte, solo actualiza. */
function buildAirSypRecord(entry: AirSyp, contexto: ContextoDeAir): SupplierCatalogRecord | null {
  const supplierExternalId = String(entry.codigo ?? "").trim();
  const leido = camposDeAir(entry, contexto);
  if (!leido.ok) return null;
  const { campos } = leido;
  const incomingStock = entranteDeAir(entry);
  const leadTimeDays = campos.stock_available > 0 ? campos.lead_time_days : incomingStock > 0 ? AIR_INCOMING_LEAD_TIME_DAYS : 0;

  return {
    supplierName: AIR_SUPPLIER_NAME,
    supplierExternalId,
    supplierSku: supplierExternalId,
    canonicalSku: supplierExternalId,
    manufacturerPartNumber: null,
    name: supplierExternalId,
    costPrice: campos.cost_price,
    sourceCostPrice: campos.source_cost_price,
    sourceCurrency: campos.source_currency,
    sourceExchangeRate: campos.source_exchange_rate,
    stockAvailable: campos.stock_available,
    stockPorDeposito: campos.stock_por_deposito,
    impuestoInterno: campos.impuesto_interno,
    impuestoInternoAlicuota: campos.impuesto_interno_alicuota,
    active: campos.active,
    leadTimeDays,
    metadata: {
      ...(incomingStock > 0
        ? {
            air_incoming_stock: String(incomingStock),
            air_incoming_lead_days: String(leadTimeDays || AIR_INCOMING_LEAD_TIME_DAYS),
          }
        : {}),
    },
  };
}

function registrosDe<T extends ArticuloDeAir>(
  articulos: readonly T[],
  armar: (articulo: T) => SupplierCatalogRecord | null,
): { records: SupplierCatalogRecord[]; sinLeer: number } {
  const records: SupplierCatalogRecord[] = [];
  let sinLeer = 0;
  for (const articulo of articulos) {
    const record = armar(articulo);
    if (!record) sinLeer += 1;
    else if (record.supplierExternalId) records.push(record);
  }
  return { records, sinLeer };
}

const avisoDeSinLeer = (cuantos: number) =>
  cuantos > 0 ? [`${cuantos} ${cuantos === 1 ? "artículo no se importó" : "artículos no se importaron"}: AIR no informa su precio o está en pesos sin cotización.`] : [];

// ── Los cuatro recorridos ────────────────────────────────────────────────────

interface Corrida {
  progress: SyncProgress;
  report: (patch: Partial<SyncProgress>) => void;
  alAvanzar: (snapshot: { processed: number; total: number; inserted: number; updated: number; skipped: number }) => void;
  terminar: (result: { inserted: number; updated: number; skipped: number; errors: string[] }, sinLeer?: number) => void;
  fallar: (error: unknown) => void;
}

function nuevaCorrida(onProgress?: SyncProgressCallback): Corrida {
  const progress: SyncProgress = { ...INITIAL, startedAt: new Date().toISOString() };
  const report = (patch: Partial<SyncProgress>) => {
    Object.assign(progress, patch);
    onProgress?.(progress);
  };
  return {
    progress,
    report,
    alAvanzar: (snapshot) =>
      report({ processed: snapshot.processed, total: snapshot.total, inserted: snapshot.inserted, updated: snapshot.updated, skipped: snapshot.skipped }),
    terminar: (result, sinLeer = 0) =>
      report({
        phase: "done",
        inserted: result.inserted,
        updated: result.updated,
        skipped: result.skipped + sinLeer,
        errors: [...result.errors, ...avisoDeSinLeer(sinLeer)],
        finishedAt: new Date().toISOString(),
        durationSeconds: Math.round((Date.now() - new Date(progress.startedAt!).getTime()) / 1000),
      }),
    fallar: (error) => report({ phase: "error", errors: [...progress.errors, error instanceof Error ? error.message : String(error)] }),
  };
}

const NADA = { inserted: 0, updated: 0, skipped: 0, errors: [] as string[] };

/**
 * Todo el catálogo de AIR: da de alta, sin publicar y sin foto, cada artículo que no esté ya en la tienda.
 * Son miles; para sumar de a poco está la vista previa (syncSelectedAirProducts).
 */
export async function syncAirCatalog(onProgress?: SyncProgressCallback, userId?: string): Promise<SyncProgress> {
  const corrida = nuevaCorrida(onProgress);
  try {
    corrida.report({ phase: "fetching" });
    const airProducts = await fetchAllAirProducts((page, total) => corrida.report({ page, fetched: total }));
    const contexto = await cargarContextoDeAir(airProducts);

    corrida.report({ fetched: airProducts.length, phase: "upserting" });
    const { records, sinLeer } = registrosDe(airProducts, (product) => buildAirCatalogRecord(product, contexto));
    if (records.length === 0) {
      corrida.terminar(NADA, sinLeer);
      return corrida.progress;
    }
    const result = await syncSupplierCatalogRecords(records, userId, {
      matching: "exact",
      existingProductsMode: "price_only",
      onProgress: corrida.alAvanzar,
    });
    corrida.terminar(result, sinLeer);
  } catch (error) {
    corrida.fallar(error);
  }
  return corrida.progress;
}

/**
 * Los artículos elegidos en la vista previa. El que ya está en la tienda (mismo número de parte o EAN) recibe
 * solo el costo y el stock de AIR; el resto entra como producto nuevo, sin publicar y sin foto.
 */
export async function syncSelectedAirProducts(
  products: AirProduct[],
  options: {
    forceCreateExternalIds?: string[];
    contexto?: ContextoDeAir;
  } = {},
  onProgress?: SyncProgressCallback,
  userId?: string
): Promise<SyncProgress> {
  const corrida = nuevaCorrida(onProgress);
  try {
    corrida.report({ phase: "upserting", fetched: products.length });
    const contexto = options.contexto ?? (await cargarContextoDeAir(products));
    const forceCreateSet = new Set((options.forceCreateExternalIds ?? []).map((id) => String(id).trim()));
    const { records, sinLeer } = registrosDe(products, (product) => {
      const record = buildAirCatalogRecord(product, contexto);
      if (record && forceCreateSet.has(record.supplierExternalId)) record.forceCreate = true;
      return record;
    });
    if (records.length === 0) {
      corrida.terminar(NADA, sinLeer);
      return corrida.progress;
    }
    const result = await syncSupplierCatalogRecords(records, userId, {
      matching: "exact",
      existingProductsMode: "price_only",
      onProgress: corrida.alAvanzar,
    });
    corrida.terminar(result, sinLeer);
  } catch (error) {
    corrida.fallar(error);
  }
  return corrida.progress;
}

/**
 * Costos y stock de los productos que ya están vinculados a AIR. No da de alta ni vincula nada: una fila de
 * stock y precio solo trae el código interno de AIR, que no alcanza para saber de qué producto se trata.
 */
export async function syncAirPricesStock(onProgress?: SyncProgressCallback, userId?: string): Promise<SyncProgress> {
  const corrida = nuevaCorrida(onProgress);
  try {
    corrida.report({ phase: "fetching" });
    const allSyp = await fetchAllAirSyp((page, total) => corrida.report({ page, fetched: total }));
    const contexto = await cargarContextoDeAir(allSyp, { conNombres: false });

    corrida.report({ fetched: allSyp.length, phase: "upserting" });
    const { records, sinLeer } = registrosDe(allSyp, (entry) => buildAirSypRecord(entry, contexto));
    if (records.length === 0) {
      corrida.terminar(NADA, sinLeer);
      return corrida.progress;
    }
    const result = await syncSupplierCatalogRecords(records, userId, {
      matching: "exact",
      existingProductsMode: "price_only",
      createMissingProducts: false,
      onProgress: corrida.alAvanzar,
    });
    // Lo salteado acá es el resto del catálogo de AIR, que no está en la tienda: no es un aviso.
    corrida.terminar(result);
  } catch (error) {
    corrida.fallar(error);
  }
  return corrida.progress;
}

/** Los artículos de AIR que están por entrar: se dan de alta sin stock y con la demora estimada. */
export async function syncAirIncomingCatalog(onProgress?: SyncProgressCallback, userId?: string): Promise<SyncProgress> {
  const corrida = nuevaCorrida(onProgress);
  try {
    corrida.report({ phase: "fetching" });
    const airProducts = await fetchAllAirProducts((page, total) => corrida.report({ page, fetched: total }));
    const incomingProducts = airProducts.filter((product) => entranteDeAir(product) > 0);
    const contexto = await cargarContextoDeAir(incomingProducts);

    corrida.report({ fetched: incomingProducts.length, phase: "upserting" });
    const { records, sinLeer } = registrosDe(incomingProducts, (product) => buildAirCatalogRecord(product, contexto));
    if (records.length === 0) {
      corrida.terminar(NADA, sinLeer);
      return corrida.progress;
    }
    const result = await syncSupplierCatalogRecords(records, userId, {
      matching: "exact",
      existingProductsMode: "price_only",
      onProgress: corrida.alAvanzar,
    });
    corrida.terminar(result, sinLeer);
  } catch (error) {
    corrida.fallar(error);
  }
  return corrida.progress;
}

const LAST_SYNC_KEY = "air_last_sync";

export interface LastSyncInfo {
  type: "catalog" | "syp" | "incoming";
  finishedAt: string;
  inserted: number;
  updated: number;
  errors: number;
}

export function saveLastSync(info: LastSyncInfo): void {
  localStorage.setItem(LAST_SYNC_KEY, JSON.stringify(info));
}

export function getLastSync(): LastSyncInfo | null {
  try {
    const raw = localStorage.getItem(LAST_SYNC_KEY);
    return raw ? (JSON.parse(raw) as LastSyncInfo) : null;
  } catch {
    return null;
  }
}
