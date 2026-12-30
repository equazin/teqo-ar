import type { VercelRequest, VercelResponse } from "@vercel/node";

import {
  cambiosDeAir,
  claveDeCodigo,
  DEPOSITOS_DE_AIR,
  depositosValidos,
  formaDeMetadatos,
  HORAS_SIN_NOTICIAS,
  monedaDeAir,
  type DepositoDeAir,
  type FilaDeAir,
  type FormaDeMetadatos,
} from "../_shared/airReglas.js";
import { completarFotosDeAir, type ResultadoDeFotosDeAir } from "../_shared/airFotos.js";
import { anotarFotosDeAir, guardarFotosDeAir, productosDeAirSinFoto } from "../_shared/airFotosEnLaTienda.js";
import { cotizacionDeAir, ErrorDeAir, hayCredencialesDeAir, metadatosDeAir, stockYPrecioDeAir, type MotivoDeAir } from "../_shared/airServidor.js";
import { descargarFoto } from "../_shared/descargaDeFotos.js";
import { huellaDelCatalogo, pedirDespliegueDespues } from "../_shared/despliegue.js";
import { consultarDolarBna, type TipoDeDolar } from "../_shared/dolarBna.js";
import { alNoEncontrarEnElit } from "../_shared/elitReglas.js";
import { camposDeElit, hayCredencialesDeElit, productoPorId, productosCambiadosDesde, type ProductoElit } from "../_shared/elitServidor.js";
import { fail, methodNotAllowed, ok } from "../_shared/http.js";
import { camposDeNewBytes, catalogoDeNewBytes, descripcionDeNewBytes, descripcionesDeNewBytes, hayCredencialesDeNewBytes, textoDeDescripcion } from "../_shared/newBytesServidor.js";
import { getRoleFromRequest } from "../_shared/roles.js";
import { getSupabaseAdmin, getSupabaseClient } from "../_shared/supabaseServer.js";

/**
 * Sincronización automática de la tienda: trae el dólar del BNA, los costos y el stock de ELIT, de New Bytes y de
 * AIR de los productos vinculados, y recalcula los precios.
 * El cron de Vercel la corre todos los días a las 9 y a las 18 (hora de Argentina) y, de lunes a viernes, también
 * cada hora entre las 10 y las 17, que es cuando los mayoristas mueven stock: así es menos probable vender algo
 * que ya no tienen. En el plan gratuito de Vercel cada tarea corre una sola vez por día y arranca en algún momento
 * dentro de su hora, por eso vercel.json tiene una tarea por hora (el parámetro turno solo las distingue).
 * Cada corrida tarda unos segundos; si un mayorista empieza a rechazar consultas, sale como error en el estado.
 *   GET/POST ?recurso=correr          admin o el cron (CRON_SECRET): corre la sincronización
 *   GET      ?recurso=estado          admin: configuración y resultado de la última corrida
 *   PATCH    ?recurso=configuracion   admin: {dolar: {activo, tipo}, elit: {activa}, newbytes: {activa},
 *                                              air: {activa, depositos}}
 *
 * AIR: se pide stock y precio solo de los códigos vinculados (q=syp_list), empezando por los que hace más que no
 * se actualizan. AIR rechaza la misma consulta repetida dentro de los 5 minutos: si pasa (por ejemplo, con dos
 * "Sincronizar ahora" seguidos) se conserva el resultado anterior y se avisa, no se anota como falla.
 * AIR no manda fotos con el stock y el precio: después de actualizarlos, a los productos vinculados que no tienen
 * foto se les piden las de su ficha (q=get_meta) y se guarda una copia en la tienda (ver api/_shared/airFotos.ts).
 */

export const config = { maxDuration: 60 };

/** Después de este tiempo no se piden más productos a ELIT: queda margen para guardar y recalcular. */
const TIEMPO_PARA_CONSULTAR_MS = 42_000;
/** ELIT filtra por fecha de cambio; se pide desde 4 horas antes de la última corrida por si su hora no es UTC. */
const MARGEN_DEL_FILTRO_MS = 4 * 60 * 60_000;
const PRIMERA_VEZ_DESDE_MS = 48 * 60 * 60_000;
/** Además de los cambios, cada corrida repasa por id las filas que hace más de 20 horas que no se actualizan. */
const REPASO_DESPUES_DE_MS = 20 * 60 * 60_000;
const REPASO_MAXIMO = 60;
const CONSULTAS_A_LA_VEZ = 4;
/** Un dólar nuevo que se aleja más que esto del vigente no se aplica solo: puede ser un error de lectura. */
const VARIACION_MAXIMA_DEL_DOLAR = 0.25;

interface ConfiguracionAutomatica {
  dolar: { activo: boolean; tipo: TipoDeDolar };
  elit: { activa: boolean };
  newbytes: { activa: boolean };
  /** depositos: los depósitos de AIR cuyo stock disponible cuenta para vender (ver api/_shared/airReglas.ts). */
  air: { activa: boolean; depositos: DepositoDeAir[] };
}

interface ResultadoDelDolar {
  estado: "actualizado" | "sin_cambios" | "apagado" | "error";
  valor?: number;
  anterior?: number | null;
  fecha?: string | null;
  origen?: string;
  error?: string;
}

interface ResultadoDeMayorista {
  estado: "ok" | "parcial" | "apagada" | "sin_credenciales" | "error";
  vinculados: number;
  revisados: number;
  productos_cambiados: number;
  no_encontrados: number;
  /** Productos que el mayorista devolvió pero no se pudieron leer (AIR: precio en pesos sin cotización). */
  omitidos?: number;
  /** Una aclaración que no es una falla (AIR: se conservó el resultado anterior por la espera de 5 minutos). */
  nota?: string;
  error?: string;
}

/**
 * La consulta de metadatos de AIR (q=get_meta) no está documentada. Cada tanto se prueba con un código y se
 * guarda solo la forma de la respuesta, para saber si AIR publica fotos o fichas de sus productos.
 * con_datos: respondió con campos. sin_datos: respondió vacío o con un error para ese código. error: no se
 * pudo consultar (credenciales, cuenta o red).
 */
interface PruebaDeMetadatos extends FormaDeMetadatos {
  probado_en: string;
  estado: "con_datos" | "sin_datos" | "error";
  /** true si se probó con un producto vinculado; false si fue con el código de ejemplo de la documentación. */
  con_codigo_vinculado: boolean;
  error?: string;
}

interface Corrida {
  empezo: string;
  termino: string;
  disparada_por: "cron" | "panel";
  dolar: ResultadoDelDolar;
  elit: ResultadoDeMayorista;
  newbytes: ResultadoDeMayorista;
  /** Las corridas anteriores al alta de AIR no lo traen. */
  air?: ResultadoDeMayorista;
  air_metadatos?: PruebaDeMetadatos;
  /** La última vez que hubo productos de AIR sin foto para revisar, y qué pasó con ellos. */
  air_fotos?: ResultadoDeFotosDeAir;
  recalculados: number | null;
  error_recalculo?: string;
  /** Descripciones de New Bytes que se completaron en esta corrida. */
  descripciones?: ResultadoDeDescripciones;
  /** Desde cuándo pedirle cambios a ELIT en la próxima corrida; solo avanza cuando la consulta terminó completa. */
  elit_hasta?: string;
  /** El resumen de precios y stock con el que terminó la corrida (ver api/_shared/despliegue.ts). */
  huella?: string;
  /** Si se pidió rehacer las páginas escritas: "pedido" cuando cambió algún precio o el stock de algún producto. */
  despliegue?: "pedido" | "sin_cambios" | "sin_dato";
}

interface FilaDeProveedor {
  id: string;
  product_id: number;
  supplier_id: string;
  external_id: string | null;
  cost_price: number | string | null;
  stock_available: number | null;
  stock_entrante: number | null;
  active: boolean;
  last_synced_at: string | null;
}

function esElCron(req: VercelRequest): boolean {
  const secreto = process.env.CRON_SECRET?.trim();
  return Boolean(secreto) && req.headers.authorization === `Bearer ${secreto}`;
}

async function esAdmin(req: VercelRequest): Promise<{ admin: boolean; userId: string | null }> {
  const supabase = getSupabaseClient(req);
  const rol = await getRoleFromRequest(req, supabase);
  const bearer = req.headers.authorization;
  const token = bearer?.startsWith("Bearer ") ? bearer.slice(7) : undefined;
  const userId = token ? ((await supabase.auth.getUser(token)).data.user?.id ?? null) : null;
  return { admin: rol === "admin", userId };
}

const mensaje = (e: unknown) => (e instanceof Error ? e.message : String(e));

export default async function handler(req: VercelRequest, res: VercelResponse) {
  const recurso = String(req.query.recurso ?? "");
  try {
    switch (recurso) {
      case "correr":
        return await correr(req, res);
      case "estado":
        return await estado(req, res);
      case "configuracion":
        return await configuracion(req, res);
      case "descripciones":
        return await descripciones(req, res);
      default:
        return fail(res, "Recurso desconocido", 404);
    }
  } catch (e: unknown) {
    console.error("[sincronizacion]", mensaje(e));
    return fail(res, mensaje(e), 500);
  }
}

// ── Configuración y estado ───────────────────────────────────────────────────
async function leerFilas(): Promise<Record<string, unknown>> {
  const { data, error } = await getSupabaseAdmin()
    .from("tienda_configuracion")
    .select("clave, valor")
    .in("clave", ["dolar_automatico", "sincronizacion_elit", "sincronizacion_newbytes", "sincronizacion_air", "sincronizacion_ultima"]);
  if (error) throw new Error(`No se pudo leer la configuración: ${error.message}`);
  const valores: Record<string, unknown> = {};
  for (const fila of (data ?? []) as Array<{ clave: string; valor: unknown }>) valores[fila.clave] = fila.valor;
  return valores;
}

function configuracionDe(valores: Record<string, unknown>): ConfiguracionAutomatica {
  const dolar = (valores.dolar_automatico ?? {}) as { activo?: unknown; tipo?: unknown };
  const elit = (valores.sincronizacion_elit ?? {}) as { activa?: unknown };
  const newbytes = (valores.sincronizacion_newbytes ?? {}) as { activa?: unknown };
  const air = (valores.sincronizacion_air ?? {}) as { activa?: unknown; depositos?: unknown };
  return {
    dolar: { activo: dolar.activo !== false, tipo: dolar.tipo === "divisa" ? "divisa" : "billete" },
    elit: { activa: elit.activa !== false },
    newbytes: { activa: newbytes.activa !== false },
    air: { activa: air.activa !== false, depositos: depositosValidos(air.depositos) },
  };
}

function ultimaDe(valores: Record<string, unknown>): Corrida | null {
  const ultima = valores.sincronizacion_ultima as Partial<Corrida> | null | undefined;
  return ultima && typeof ultima.empezo === "string" ? (ultima as Corrida) : null;
}

async function estado(req: VercelRequest, res: VercelResponse) {
  if (req.method !== "GET") return methodNotAllowed(res, ["GET"]);
  if (!(await esAdmin(req)).admin) return fail(res, "Solo para administradores", 403);
  const valores = await leerFilas();
  return ok(res, estadoPublico(valores));
}

function estadoPublico(valores: Record<string, unknown>) {
  return {
    configuracion: configuracionDe(valores),
    ultima: ultimaDe(valores),
    credenciales_elit: hayCredencialesDeElit(),
    credenciales_newbytes: hayCredencialesDeNewBytes(),
    credenciales_air: hayCredencialesDeAir(),
  };
}

async function configuracion(req: VercelRequest, res: VercelResponse) {
  if (req.method !== "PATCH") return methodNotAllowed(res, ["PATCH"]);
  const { admin, userId } = await esAdmin(req);
  if (!admin) return fail(res, "Solo para administradores", 403);

  const cuerpo = (req.body ?? {}) as {
    dolar?: { activo?: unknown; tipo?: unknown };
    elit?: { activa?: unknown };
    newbytes?: { activa?: unknown };
    air?: { activa?: unknown; depositos?: unknown };
  };
  const actual = configuracionDe(await leerFilas());
  const cambios: Array<{ clave: string; valor: unknown }> = [];
  if (cuerpo.dolar) {
    const tipo = cuerpo.dolar.tipo ?? actual.dolar.tipo;
    if (tipo !== "billete" && tipo !== "divisa") return fail(res, "El dólar automático toma billete o divisa.");
    const activo = typeof cuerpo.dolar.activo === "boolean" ? cuerpo.dolar.activo : actual.dolar.activo;
    cambios.push({ clave: "dolar_automatico", valor: { activo, tipo } });
  }
  if (cuerpo.elit) {
    const activa = typeof cuerpo.elit.activa === "boolean" ? cuerpo.elit.activa : actual.elit.activa;
    cambios.push({ clave: "sincronizacion_elit", valor: { activa } });
  }
  if (cuerpo.newbytes) {
    const activa = typeof cuerpo.newbytes.activa === "boolean" ? cuerpo.newbytes.activa : actual.newbytes.activa;
    cambios.push({ clave: "sincronizacion_newbytes", valor: { activa } });
  }
  if (cuerpo.air) {
    const activa = typeof cuerpo.air.activa === "boolean" ? cuerpo.air.activa : actual.air.activa;
    let depositos = actual.air.depositos;
    if (cuerpo.air.depositos !== undefined) {
      const conocidos = new Set<string>(DEPOSITOS_DE_AIR.map((d) => d.clave));
      const pedidos = Array.isArray(cuerpo.air.depositos) ? cuerpo.air.depositos : [];
      if (pedidos.length === 0 || pedidos.some((d) => typeof d !== "string" || !conocidos.has(d))) {
        return fail(res, "Elegí al menos un depósito de AIR: Rosario, Lugano, Córdoba o Mendoza.");
      }
      depositos = depositosValidos(pedidos);
    }
    cambios.push({ clave: "sincronizacion_air", valor: { activa, depositos } });
  }
  if (cambios.length === 0) return fail(res, "No hay nada para cambiar.");

  const supabase = getSupabaseAdmin();
  for (const cambio of cambios) {
    const fila = { valor: cambio.valor, actualizado_en: new Date().toISOString(), actualizado_por: userId };
    const { data, error } = await supabase.from("tienda_configuracion").update(fila).eq("clave", cambio.clave).select("clave");
    if (error) throw new Error(`No se pudo guardar la configuración: ${error.message}`);
    // Si la fila todavía no existe (una clave nueva antes de su migración), se crea: sin esto el cambio se perdería callado.
    if ((data ?? []).length === 0) {
      const { error: errorAlCrear } = await supabase.from("tienda_configuracion").insert({ clave: cambio.clave, ...fila });
      if (errorAlCrear) throw new Error(`No se pudo guardar la configuración: ${errorAlCrear.message}`);
    }
  }
  return ok(res, estadoPublico(await leerFilas()));
}

// ── Corrida ──────────────────────────────────────────────────────────────────
async function correr(req: VercelRequest, res: VercelResponse) {
  if (req.method !== "GET" && req.method !== "POST") return methodNotAllowed(res, ["GET", "POST"]);
  const delCron = esElCron(req);
  if (!delCron && !(await esAdmin(req)).admin) return fail(res, "Solo para administradores", 403);

  const inicio = Date.now();
  const valores = await leerFilas();
  const config = configuracionDe(valores);
  const anterior = ultimaDe(valores);

  const [dolar, { resultado: elit, completa }, newbytes, { resultado: air, metadatos: metadatosDeAirNuevos, fotos: fotosDeAirNuevas }] = await Promise.all([
    config.dolar.activo ? actualizarDolar(config.dolar.tipo) : Promise.resolve<ResultadoDelDolar>({ estado: "apagado" }),
    config.elit.activa ? sincronizarElit(anterior, inicio + TIEMPO_PARA_CONSULTAR_MS) : Promise.resolve({ resultado: elitVacia("apagada"), completa: false }),
    config.newbytes.activa ? sincronizarNewBytes() : Promise.resolve(elitVacia("apagada")),
    config.air.activa
      ? sincronizarAir(config.air.depositos, anterior, inicio + TIEMPO_PARA_CONSULTAR_MS)
      : Promise.resolve<{ resultado: ResultadoDeMayorista; metadatos?: PruebaDeMetadatos; fotos?: ResultadoDeFotosDeAir }>({ resultado: elitVacia("apagada") }),
  ]);

  let recalculados: number | null = null;
  let errorRecalculo: string | undefined;
  const { data, error } = await getSupabaseAdmin().rpc("recalcular_precios");
  if (error) errorRecalculo = error.message;
  else recalculados = Number(data ?? 0);

  // Las páginas escritas guardan el precio y el stock del último despliegue. Si desde la corrida anterior cambió
  // alguno (por esta sincronización, por una venta o por una edición en el panel), se rehacen: así lo que lee Google
  // en la ficha coincide con el feed, que sale de la base en el momento. La primera vez no hay con qué comparar y
  // se rehacen igual.
  const huella = await huellaDelCatalogo();
  const despliegue: Corrida["despliegue"] = huella === null ? "sin_dato" : anterior?.huella === huella ? "sin_cambios" : "pedido";
  if (despliegue === "pedido") pedirDespliegueDespues("sincronizacion");

  // Lo que entró de New Bytes sin descripción la toma acá, si queda tiempo.
  const descripcionesNuevas =
    config.newbytes.activa && hayCredencialesDeNewBytes() && Date.now() - inicio < 25_000 ? await completarDescripcionesNewBytes(50_000 - (Date.now() - inicio)) : undefined;

  const corrida: Corrida = {
    empezo: new Date(inicio).toISOString(),
    termino: new Date().toISOString(),
    disparada_por: delCron ? "cron" : "panel",
    dolar,
    elit,
    newbytes,
    air,
    // La prueba de metadatos no se repite en cada corrida: se conserva la última.
    ...(metadatosDeAirNuevos ?? anterior?.air_metadatos ? { air_metadatos: metadatosDeAirNuevos ?? anterior?.air_metadatos } : {}),
    // Lo mismo con las fotos: si en esta corrida no había nada que revisar, queda el resultado de la última vez.
    ...(fotosDeAirNuevas ?? anterior?.air_fotos ? { air_fotos: fotosDeAirNuevas ?? anterior?.air_fotos } : {}),
    recalculados,
    ...(errorRecalculo ? { error_recalculo: errorRecalculo } : {}),
    ...(descripcionesNuevas ? { descripciones: descripcionesNuevas } : {}),
    elit_hasta: completa ? new Date(inicio).toISOString() : anterior?.elit_hasta,
    // Sin dato nuevo se conserva la huella anterior, para volver a comparar en la próxima corrida.
    ...(huella ?? anterior?.huella ? { huella: huella ?? anterior?.huella } : {}),
    despliegue,
  };
  const { error: errorAlGuardar } = await getSupabaseAdmin()
    .from("tienda_configuracion")
    .update({ valor: corrida, actualizado_en: corrida.termino })
    .eq("clave", "sincronizacion_ultima");
  if (errorAlGuardar) console.error("[sincronizacion] No se pudo guardar el resultado:", errorAlGuardar.message);

  return ok(res, corrida);
}

async function actualizarDolar(tipo: TipoDeDolar): Promise<ResultadoDelDolar> {
  try {
    const cotizacion = await consultarDolarBna(tipo);
    const supabase = getSupabaseAdmin();
    const { data: vigente, error } = await supabase
      .from("cotizacion_dolar")
      .select("valor")
      .order("vigente_desde", { ascending: false })
      .order("id", { ascending: false })
      .limit(1)
      .maybeSingle();
    if (error) throw new Error(error.message);

    const anterior = vigente ? Number((vigente as { valor: unknown }).valor) : null;
    const base = { valor: cotizacion.venta, anterior, fecha: cotizacion.fecha, origen: cotizacion.origen };
    if (anterior !== null && Math.abs(anterior - cotizacion.venta) < 0.005) return { estado: "sin_cambios", ...base };
    if (anterior !== null && anterior > 0 && Math.abs(cotizacion.venta - anterior) / anterior > VARIACION_MAXIMA_DEL_DOLAR) {
      return { estado: "error", ...base, error: "El valor leído se aleja más de un 25 % del vigente: no se aplicó. Cargalo a mano si es correcto." };
    }

    const fuente = cotizacion.origen === "bna" ? "BNA" : "BNA vía dolarapi.com";
    const nota = `${fuente}, ${tipo} venta${cotizacion.fecha ? ` del ${cotizacion.fecha}` : ""}`;
    const { error: errorAlCargar } = await supabase.from("cotizacion_dolar").insert({ valor: cotizacion.venta, fuente: "api", nota });
    if (errorAlCargar) throw new Error(errorAlCargar.message);
    return { estado: "actualizado", ...base };
  } catch (e: unknown) {
    console.error("[sincronizacion] Dólar:", mensaje(e));
    return { estado: "error", error: mensaje(e) };
  }
}

const elitVacia = (estado: ResultadoDeMayorista["estado"], error?: string): ResultadoDeMayorista => ({
  estado,
  vinculados: 0,
  revisados: 0,
  productos_cambiados: 0,
  no_encontrados: 0,
  ...(error ? { error } : {}),
});

async function enTandas<T>(items: T[], aLaVez: number, tarea: (item: T) => Promise<void>): Promise<void> {
  let siguiente = 0;
  const trabajadores = Array.from({ length: Math.min(aLaVez, items.length) }, async () => {
    while (siguiente < items.length) {
      const item = items[siguiente];
      siguiente += 1;
      await tarea(item);
    }
  });
  await Promise.all(trabajadores);
}

async function sincronizarElit(anterior: Corrida | null, hasta: number): Promise<{ resultado: ResultadoDeMayorista; completa: boolean }> {
  if (!hayCredencialesDeElit()) return { resultado: elitVacia("sin_credenciales", "Faltan ELIT_API_USER_ID y ELIT_API_TOKEN en Vercel."), completa: false };
  try {
    const supabase = getSupabaseAdmin();
    const { data: proveedor, error: errorProveedor } = await supabase.from("suppliers").select("id").ilike("name", "ELIT").maybeSingle();
    if (errorProveedor) throw new Error(errorProveedor.message);
    if (!proveedor) return { resultado: elitVacia("ok"), completa: true };

    const { data, error } = await supabase
      .from("product_suppliers")
      .select("id, product_id, supplier_id, external_id, cost_price, stock_available, active, last_synced_at")
      .eq("supplier_id", (proveedor as { id: string }).id);
    if (error) throw new Error(error.message);
    const filas = (data ?? []) as FilaDeProveedor[];
    const porExterno = new Map(filas.filter((f) => f.external_id).map((f) => [String(f.external_id), f]));
    if (porExterno.size === 0) return { resultado: elitVacia("ok"), completa: true };

    // 1. Lo que ELIT cambió desde la última corrida completa.
    const ultimaVez = anterior?.elit_hasta ? Date.parse(anterior.elit_hasta) : Number.NaN;
    const desde = new Date((Number.isFinite(ultimaVez) ? ultimaVez : Date.now() - PRIMERA_VEZ_DESDE_MS) - MARGEN_DEL_FILTRO_MS);
    const cambios = await productosCambiadosDesde(desde, hasta);
    const vistos = new Map<string, ProductoElit>();
    for (const producto of cambios.productos) {
      const id = String(producto.id);
      if (porExterno.has(id)) vistos.set(id, producto);
    }

    // 2. Repaso por id de las filas más viejas que no aparecieron entre los cambios.
    const limite = Date.now() - REPASO_DESPUES_DE_MS;
    const viejas = filas
      .filter((f) => f.external_id && !vistos.has(String(f.external_id)) && (!f.last_synced_at || Date.parse(f.last_synced_at) < limite))
      .sort((a, b) => (a.last_synced_at ?? "").localeCompare(b.last_synced_at ?? ""))
      .slice(0, REPASO_MAXIMO);
    const noEncontradas: FilaDeProveedor[] = [];
    let repasoCompleto = true;
    await enTandas(viejas, CONSULTAS_A_LA_VEZ, async (fila) => {
      if (Date.now() > hasta) {
        repasoCompleto = false;
        return;
      }
      try {
        const producto = await productoPorId(String(fila.external_id));
        if (producto) vistos.set(String(fila.external_id), producto);
        else noEncontradas.push(fila);
      } catch (e: unknown) {
        console.error("[sincronizacion] ELIT por id:", mensaje(e));
      }
    });

    // 3. Guardar las filas revisadas y pasar costo y stock a los productos que cambiaron.
    const ahora = new Date().toISOString();
    const cambiados = new Set<number>();
    const nuevas = [...vistos].map(([externo, producto]) => {
      const fila = porExterno.get(externo)!;
      const campos = camposDeElit(producto);
      if (Number(fila.cost_price ?? 0) !== campos.cost_price || (fila.stock_available ?? 0) !== campos.stock_available || fila.active !== campos.active) {
        cambiados.add(fila.product_id);
      }
      return { id: fila.id, product_id: fila.product_id, supplier_id: fila.supplier_id, ...campos, last_synced_at: ahora, updated_at: ahora };
    });
    // El que ELIT ya no encuentra por su id queda sin stock y conserva el costo (alNoEncontrarEnElit), como en
    // New Bytes y AIR. Solo si ELIT devolvió algún producto en esta corrida: si contesta vacío a todo, la falla
    // puede ser suya y no se toca nada.
    const elitContesto = cambios.productos.length > 0 || vistos.size > 0;
    const sinStock: Array<Record<string, unknown>> = [];
    if (elitContesto) {
      const momento = new Date();
      for (const fila of noEncontradas) {
        if (alNoEncontrarEnElit(fila, momento) !== "sin_stock") continue;
        if ((fila.stock_available ?? 0) !== 0) cambiados.add(fila.product_id);
        sinStock.push({ id: fila.id, product_id: fila.product_id, supplier_id: fila.supplier_id, stock_available: 0, last_synced_at: ahora, updated_at: ahora });
      }
    }
    // Dos tandas aparte: un upsert con columnas distintas por fila pondría en nulo las que faltan.
    for (const tanda of [nuevas as Array<Record<string, unknown>>, sinStock]) {
      for (let i = 0; i < tanda.length; i += 200) {
        const { error: errorAlGuardar } = await supabase.from("product_suppliers").upsert(tanda.slice(i, i + 200), { onConflict: "id" });
        if (errorAlGuardar) throw new Error(`No se pudieron guardar las filas de ELIT: ${errorAlGuardar.message}`);
      }
    }
    if (cambiados.size > 0) {
      const { error: errorAlPasar } = await supabase.rpc("reconciliar_costos_y_stock", { p_ids: [...cambiados] });
      if (errorAlPasar) throw new Error(`No se pudieron pasar costo y stock a los productos: ${errorAlPasar.message}`);
    }

    // elit_hasta solo avanza si la consulta de cambios terminó completa; el repaso por id va aparte,
    // guiado por last_synced_at, y si se corta sigue en la próxima corrida.
    return {
      resultado: {
        estado: cambios.completo && repasoCompleto ? "ok" : "parcial",
        vinculados: porExterno.size,
        revisados: nuevas.length,
        productos_cambiados: cambiados.size,
        no_encontrados: noEncontradas.length,
      },
      completa: cambios.completo,
    };
  } catch (e: unknown) {
    console.error("[sincronizacion] ELIT:", mensaje(e));
    return { resultado: elitVacia("error", mensaje(e)), completa: false };
  }
}

async function filasDelProveedor(nombreNormalizado: string): Promise<FilaDeProveedor[]> {
  const supabase = getSupabaseAdmin();
  const { data: proveedores, error: errorProveedor } = await supabase.from("suppliers").select("id, name");
  if (errorProveedor) throw new Error(errorProveedor.message);
  const normalizar = (texto: string) => texto.toLowerCase().replace(/\s+/g, "");
  const proveedor = ((proveedores ?? []) as Array<{ id: string; name: string }>).find((p) => normalizar(p.name) === nombreNormalizado);
  if (!proveedor) return [];
  // De a mil: la API corta cada respuesta en 1000 filas y el resto quedaría sin actualizar.
  const filas: FilaDeProveedor[] = [];
  for (let desde = 0; ; desde += 1000) {
    const { data, error } = await supabase
      .from("product_suppliers")
      .select("id, product_id, supplier_id, external_id, cost_price, stock_available, stock_entrante, active, last_synced_at")
      .eq("supplier_id", proveedor.id)
      .order("id", { ascending: true })
      .range(desde, desde + 999);
    if (error) throw new Error(error.message);
    filas.push(...((data ?? []) as FilaDeProveedor[]));
    if (!data || data.length < 1000) break;
  }
  return filas;
}

/**
 * New Bytes manda el catálogo entero en una consulta: se actualizan todas las filas vinculadas, y la que
 * ya no aparece en el catálogo queda sin stock (conserva el último costo).
 */
async function sincronizarNewBytes(): Promise<ResultadoDeMayorista> {
  if (!hayCredencialesDeNewBytes()) return elitVacia("sin_credenciales", "Faltan NB_API_USER y NB_API_PASSWORD en Vercel.");
  try {
    const vinculadas = (await filasDelProveedor("newbytes")).filter((f) => f.external_id);
    if (vinculadas.length === 0) return elitVacia("ok");

    const catalogo = await catalogoDeNewBytes();
    if (catalogo.length === 0) throw new Error("New Bytes devolvió el catálogo vacío: no se tocó nada.");
    const porId = new Map(catalogo.map((p) => [String(p.id), p]));

    const ahora = new Date().toISOString();
    const cambiados = new Set<number>();
    const encontradas: Array<Record<string, unknown>> = [];
    const faltantes: Array<Record<string, unknown>> = [];
    for (const fila of vinculadas) {
      const producto = porId.get(String(fila.external_id));
      const base = { id: fila.id, product_id: fila.product_id, supplier_id: fila.supplier_id, last_synced_at: ahora, updated_at: ahora };
      if (producto) {
        const campos = camposDeNewBytes(producto);
        if (Number(fila.cost_price ?? 0) !== campos.cost_price || (fila.stock_available ?? 0) !== campos.stock_available || fila.active !== campos.active) {
          cambiados.add(fila.product_id);
        }
        encontradas.push({ ...base, ...campos });
      } else {
        if ((fila.stock_available ?? 0) !== 0) cambiados.add(fila.product_id);
        faltantes.push({ ...base, stock_available: 0 });
      }
    }

    const supabase = getSupabaseAdmin();
    // Dos tandas aparte: un upsert con columnas distintas por fila pondría en nulo las que faltan.
    for (const tanda of [encontradas, faltantes]) {
      for (let i = 0; i < tanda.length; i += 200) {
        const { error } = await supabase.from("product_suppliers").upsert(tanda.slice(i, i + 200), { onConflict: "id" });
        if (error) throw new Error(`No se pudieron guardar las filas de New Bytes: ${error.message}`);
      }
    }
    if (cambiados.size > 0) {
      const { error } = await supabase.rpc("reconciliar_costos_y_stock", { p_ids: [...cambiados] });
      if (error) throw new Error(`No se pudieron pasar costo y stock a los productos: ${error.message}`);
    }
    return {
      estado: "ok",
      vinculados: vinculadas.length,
      revisados: encontradas.length,
      productos_cambiados: cambiados.size,
      no_encontrados: faltantes.length,
    };
  } catch (e: unknown) {
    console.error("[sincronizacion] New Bytes:", mensaje(e));
    return elitVacia("error", mensaje(e));
  }
}

// ── AIR ───────────────────────────────────────────────────────────────────────
/** El código de ejemplo de la documentación pública de AIR, para probar los metadatos cuando no hay nada vinculado. */
const CODIGO_DE_EJEMPLO_DE_AIR = "214402";
const UN_DIA_MS = 24 * 60 * 60_000;

/**
 * Prueba la consulta de metadatos de AIR con un código y devuelve la forma de la respuesta, o undefined si no
 * toca probar: con datos alcanza una vez cada 30 días, sin datos una vez por día, y después de un error de
 * conexión o de credenciales en cada corrida (así se ve enseguida cuando se arreglan).
 */
async function probarMetadatosDeAir(anterior: Corrida | null, codigos: string[], hasta: number): Promise<{ prueba: PruebaDeMetadatos; motivo?: MotivoDeAir } | undefined> {
  const previa = anterior?.air_metadatos;
  if (previa && previa.estado !== "error" && !(codigos.length > 0 && !previa.con_codigo_vinculado)) {
    const hace = Date.now() - Date.parse(previa.probado_en);
    if (Number.isFinite(hace) && hace < (previa.estado === "con_datos" ? 30 : 1) * UN_DIA_MS) return undefined;
  }
  const espera = Math.min(10_000, hasta - Date.now() - 2_000);
  if (espera < 4_000) return undefined;
  const base = { probado_en: new Date().toISOString(), con_codigo_vinculado: codigos.length > 0 };
  const sinForma: FormaDeMetadatos = { tipo: "vacio", campos: [], imagenes: 0, servidores: [], textos: [] };
  try {
    const forma = formaDeMetadatos(await metadatosDeAir(codigos[0] ?? CODIGO_DE_EJEMPLO_DE_AIR, espera));
    return { prueba: { ...base, estado: forma.campos.length > 0 || forma.imagenes > 0 ? "con_datos" : "sin_datos", ...forma } };
  } catch (e: unknown) {
    const motivo: MotivoDeAir = e instanceof ErrorDeAir ? e.motivo : "red";
    // La espera de 5 minutos no dice nada sobre los metadatos: se prueba en otra corrida.
    if (motivo === "espera") return undefined;
    // "respuesta" es AIR contestando un error para ese código: la consulta funciona, no hay datos.
    return { prueba: { ...base, estado: motivo === "respuesta" ? "sin_datos" : "error", ...sinForma, error: mensaje(e) }, motivo };
  }
}

/**
 * AIR: stock y precio de los productos vinculados, por lista de códigos. Qué se escribe en cada fila lo decide
 * cambiosDeAir (api/_shared/airReglas.ts): el que AIR ya no devuelve queda sin stock y conserva el último costo;
 * el que viene en pesos sin cotización, o del que AIR no contestó nada confiable, no se toca.
 */
async function sincronizarAir(
  depositos: DepositoDeAir[],
  anterior: Corrida | null,
  hasta: number,
): Promise<{ resultado: ResultadoDeMayorista; metadatos?: PruebaDeMetadatos; fotos?: ResultadoDeFotosDeAir }> {
  if (!hayCredencialesDeAir()) return { resultado: elitVacia("sin_credenciales", "Faltan AIR_API_USER y AIR_API_PASS en Vercel.") };
  let vinculadas: FilaDeAir[] = [];
  try {
    // Las que hace más que no se actualizan van primero: si no alcanza el tiempo, la próxima corrida sigue.
    vinculadas = (await filasDelProveedor("air"))
      .filter((f) => f.external_id && claveDeCodigo(f.external_id))
      .map((f) => ({ ...f, cost_price: f.cost_price === null ? null : Number(f.cost_price) }))
      .sort((a, b) => (a.last_synced_at ?? "").localeCompare(b.last_synced_at ?? ""));

    if (vinculadas.length === 0) {
      // Nada que actualizar todavía. La prueba de metadatos sirve además para saber si AIR acepta las credenciales.
      const probado = await probarMetadatosDeAir(anterior, [], hasta);
      // Un usuario mal cargado o una cuenta inactiva se avisan ya; un corte de red sin nada vinculado no es una falla.
      if (probado && (probado.motivo === "credenciales" || probado.motivo === "cuenta")) {
        return { resultado: elitVacia("error", probado.prueba.error), metadatos: probado.prueba };
      }
      return { resultado: elitVacia("ok"), metadatos: probado?.prueba };
    }

    const lectura = await stockYPrecioDeAir(vinculadas.map((f) => String(f.external_id).trim()), hasta);
    const hayEnPesos = [...lectura.articulos.values()].some((a) => monedaDeAir(a.moneda) === "ARS");
    const cotizacion = lectura.cotizacion ?? (hayEnPesos ? await cotizacionDeAir() : null);

    const cambios = cambiosDeAir(vinculadas, lectura, { cotizacion, depositos, ahora: new Date() });

    const supabase = getSupabaseAdmin();
    // Dos tandas aparte: un upsert con columnas distintas por fila pondría en nulo las que faltan.
    for (const tanda of [cambios.encontradas, cambios.sinStock]) {
      for (let i = 0; i < tanda.length; i += 200) {
        const { error } = await supabase.from("product_suppliers").upsert(tanda.slice(i, i + 200), { onConflict: "id" });
        if (error) throw new Error(`No se pudieron guardar las filas de AIR: ${error.message}`);
      }
    }
    if (cambios.cambiados.length > 0) {
      const { error } = await supabase.rpc("reconciliar_costos_y_stock", { p_ids: cambios.cambiados });
      if (error) throw new Error(`No se pudieron pasar costo y stock a los productos: ${error.message}`);
    }
    // Las unidades en camino, al producto. Va sin lista: revisa todo lo que tiene o tenía entrantes, y apaga la
    // preventa del que AIR dejó de informar. Si falla, la corrida falla: no se vende en preventa con un dato viejo.
    const { error: errorDeEntrantes } = await supabase.rpc("tienda_pasar_entrantes");
    if (errorDeEntrantes) throw new Error(`No se pudieron pasar las unidades en camino a los productos: ${errorDeEntrantes.message}`);

    const notas: string[] = [];
    const pendientes = cambios.sinNoticias - cambios.vencidos;
    if (cambios.vencidos > 0) {
      notas.push(`${cambios.vencidos} ${cambios.vencidos === 1 ? "producto quedó" : "productos quedaron"} sin stock ni unidades en camino: AIR no los informa hace más de ${HORAS_SIN_NOTICIAS} horas`);
    }
    if (pendientes > 0) notas.push(`AIR no contestó por ${pendientes} ${pendientes === 1 ? "producto" : "productos"} con stock o unidades en camino: no se ${pendientes === 1 ? "tocó" : "tocaron"}`);
    if (lectura.corte === "espera") notas.push("AIR pidió esperar 5 minutos entre consultas: el resto sigue en la próxima corrida");
    else if (lectura.corte) notas.push("AIR dejó de responder antes de terminar");
    const resultado: ResultadoDeMayorista = {
      estado: lectura.completo && pendientes === 0 ? "ok" : "parcial",
      vinculados: vinculadas.length,
      revisados: cambios.encontradas.length + cambios.noEncontrados + cambios.omitidos,
      productos_cambiados: cambios.cambiados.length,
      no_encontrados: cambios.noEncontrados,
      ...(cambios.omitidos > 0 ? { omitidos: cambios.omitidos } : {}),
      ...(notas.length > 0 ? { nota: `${notas.join(". ")}.` } : {}),
    };
    const conRespuesta = vinculadas.map((f) => String(f.external_id).trim()).filter((codigo) => lectura.articulos.has(claveDeCodigo(codigo)));
    const probado = conRespuesta.length > 0 ? await probarMetadatosDeAir(anterior, conRespuesta, hasta) : undefined;
    // Con el stock y el precio ya guardados, las fotos: lo que falle acá no cambia el resultado de arriba.
    const fotos = await fotosDeAir(vinculadas, hasta - MARGEN_DE_LAS_FOTOS_MS);
    return { resultado, metadatos: probado?.prueba, ...(fotos ? { fotos } : {}) };
  } catch (e: unknown) {
    if (e instanceof ErrorDeAir && e.motivo === "espera") {
      // La misma consulta dentro de los 5 minutos: no es una falla. Vale lo que se leyó en la corrida anterior.
      const previo = anterior?.air;
      const nota = "AIR no acepta la misma consulta dos veces en 5 minutos: se conserva el resultado de la corrida anterior.";
      if (previo && (previo.estado === "ok" || previo.estado === "parcial")) return { resultado: { ...previo, nota } };
      return { resultado: { ...elitVacia("parcial"), vinculados: vinculadas.length, nota: "AIR pidió esperar 5 minutos entre consultas: sigue en la próxima corrida." } };
    }
    console.error("[sincronizacion] AIR:", mensaje(e));
    return { resultado: elitVacia("error", mensaje(e)) };
  }
}

// ── Fotos de AIR ──────────────────────────────────────────────────────────────
/** Las fotos terminan un poco antes que el resto de AIR: después todavía hay que subir la última y guardar. */
const MARGEN_DE_LAS_FOTOS_MS = 4_000;
/** Con menos tiempo que este por delante, las fotos quedan para la próxima corrida. */
const TIEMPO_MINIMO_PARA_FOTOS_MS = 10_000;

/**
 * Completa las fotos de los productos de AIR que no tienen. Devuelve undefined si no había nada que revisar o no
 * quedó tiempo: en ese caso la corrida conserva el resultado de la última vez. Nunca lanza un error.
 */
async function fotosDeAir(vinculadas: FilaDeAir[], hasta: number): Promise<ResultadoDeFotosDeAir | undefined> {
  if (hasta - Date.now() < TIEMPO_MINIMO_PARA_FOTOS_MS) return undefined;
  try {
    const supabase = getSupabaseAdmin();
    const pendientes = await productosDeAirSinFoto(
      supabase,
      vinculadas.map((f) => ({ productoId: f.product_id, codigo: String(f.external_id).trim() })),
    );
    if (pendientes.length === 0) return undefined;
    return await completarFotosDeAir(pendientes, hasta, {
      ficha: metadatosDeAir,
      // El referente es el propio servidor de la foto: algunos solo las entregan a pedidos que vienen de su sitio.
      bajar: (direccion, esperaMs) => descargarFoto(direccion, new URL(direccion).hostname, esperaMs),
      guardar: (producto, fotos) => guardarFotosDeAir(supabase, producto, fotos),
      anotar: (producto, marca) => anotarFotosDeAir(supabase, producto, marca),
    });
  } catch (e: unknown) {
    console.error("[sincronizacion] Fotos de AIR:", mensaje(e));
    return {
      revisado_en: new Date().toISOString(),
      estado: "error",
      pendientes: 0,
      completados: 0,
      fotos: 0,
      sin_fotos_en_air: 0,
      fallidos: 0,
      restantes: 0,
      servidores: [],
      muestra: [],
      error: mensaje(e),
    };
  }
}

// ── Descripciones de New Bytes ────────────────────────────────────────────────
interface ResultadoDeDescripciones {
  estado: "ok" | "sin_credenciales" | "error";
  sin_descripcion: number;
  completadas: number;
  sin_texto_en_new_bytes: number;
  /** Las que quedan por pedir: el panel vuelve a llamar hasta que lleguen a cero. */
  restantes: number;
  /** Cuántas descripciones trajo la consulta de todas juntas (diagnóstico). */
  recibidas_juntas: number;
  error?: string;
}

const sinTexto = (valor: unknown) => {
  const t = typeof valor === "string" ? valor.trim() : "";
  return !t || t === "-" || /^part#:/i.test(t);
};

/**
 * Completa la descripción de los productos vinculados a New Bytes que no tienen, con el texto que
 * New Bytes genera para las tiendas de sus clientes. Primero pide todas juntas; lo que no aparece ahí
 * lo pide de a uno, como el plugin oficial, mientras quede tiempo. No pisa una descripción cargada a
 * mano, y un producto sin texto en New Bytes queda marcado para no pedirlo en cada vuelta.
 */
async function completarDescripcionesNewBytes(tiempoMs = 40_000, pedirJuntas = true): Promise<ResultadoDeDescripciones> {
  const hasta = Date.now() + tiempoMs;
  const vacio = { sin_descripcion: 0, completadas: 0, sin_texto_en_new_bytes: 0, restantes: 0, recibidas_juntas: 0 };
  if (!hayCredencialesDeNewBytes()) return { estado: "sin_credenciales", ...vacio, error: "Faltan NB_API_USER y NB_API_PASSWORD en Vercel." };
  try {
    const vinculadas = (await filasDelProveedor("newbytes")).filter((f) => f.external_id);
    if (vinculadas.length === 0) return { estado: "ok", ...vacio };
    const supabase = getSupabaseAdmin();
    const pendientes: Array<{ id: number; externo: string; specs: Record<string, unknown> | null }> = [];
    for (let i = 0; i < vinculadas.length; i += 300) {
      const tanda = vinculadas.slice(i, i + 300);
      const { data, error } = await supabase.from("products").select("id, description, description_full, specs").in("id", tanda.map((f) => f.product_id));
      if (error) throw new Error(error.message);
      const externoDe = new Map(tanda.map((f) => [f.product_id, String(f.external_id)]));
      for (const p of (data ?? []) as Array<{ id: number; description: string | null; description_full: string | null; specs: Record<string, unknown> | null }>) {
        if (sinTexto(p.description_full) && sinTexto(p.description) && !p.specs?.supplier_sin_descripcion && !p.specs?.supplier_description) {
          pendientes.push({ id: p.id, externo: externoDe.get(p.id)!, specs: p.specs });
        }
      }
    }
    if (pendientes.length === 0) return { estado: "ok", ...vacio };

    let textos = new Map<string, string>();
    try {
      if (pedirJuntas) textos = await descripcionesDeNewBytes();
    } catch (e: unknown) {
      console.error("[sincronizacion] Descripciones juntas de New Bytes:", mensaje(e));
    }
    console.info("[sincronizacion] Descripciones juntas de New Bytes:", textos.size, "pendientes:", pendientes.length);

    let completadas = 0;
    let sinTextoEnNewBytes = 0;
    let restantes = 0;
    await enTandas(pendientes, 6, async (p) => {
      let crudo = textos.get(p.externo) ?? null;
      if (!crudo) {
        if (Date.now() > hasta) {
          restantes += 1;
          return;
        }
        try {
          crudo = await descripcionDeNewBytes(p.externo);
        } catch (e: unknown) {
          console.error("[sincronizacion] Descripción de New Bytes", p.externo, mensaje(e));
          restantes += 1;
          return;
        }
      }
      const texto = crudo ? textoDeDescripcion(crudo) : "";
      const ahora = new Date().toISOString();
      if (!texto) {
        sinTextoEnNewBytes += 1;
        await supabase.from("products").update({ specs: { ...(p.specs ?? {}), supplier_sin_descripcion: ahora } }).eq("id", p.id);
        return;
      }
      // El texto de New Bytes queda oculto, como referencia: lo generan con un modelo de lenguaje, en tuteo,
      // con superlativos y a veces con datos que no coinciden con el producto. No se publica (3/11/2026).
      const { error } = await supabase
        .from("products")
        .update({ specs: { ...(p.specs ?? {}), supplier_description: crudo } })
        .eq("id", p.id);
      if (error) {
        console.error("[sincronizacion] Descripción de", p.id, error.message);
        restantes += 1;
      } else completadas += 1;
    });
    return { estado: "ok", sin_descripcion: pendientes.length, completadas, sin_texto_en_new_bytes: sinTextoEnNewBytes, restantes, recibidas_juntas: textos.size };
  } catch (e: unknown) {
    console.error("[sincronizacion] Descripciones de New Bytes:", mensaje(e));
    return { estado: "error", ...vacio, error: mensaje(e) };
  }
}

async function descripciones(req: VercelRequest, res: VercelResponse) {
  if (req.method !== "GET" && req.method !== "POST") return methodNotAllowed(res, ["GET", "POST"]);
  if (!esElCron(req) && !(await esAdmin(req)).admin) return fail(res, "Solo para administradores", 403);
  return ok(res, await completarDescripcionesNewBytes(40_000, req.query.juntas !== "no"));
}
