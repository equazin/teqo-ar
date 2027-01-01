import { createHash, timingSafeEqual } from "node:crypto";
import { waitUntil } from "@vercel/functions";
import type { VercelRequest, VercelResponse } from "@vercel/node";

import { fail, methodNotAllowed, ok } from "../_shared/http.js";
import { cotizarDropshipping, envioParaCobrar } from "../_shared/newBytesCompras.js";
import { NB_API_PRODUCCION } from "../_shared/newBytesServidor.js";
import {
  CLAVE_DE_RETIRO,
  ID_DE_RETIRO,
  leerConfiguracionDeRetiro,
  retiroCompleto,
  retiroListo,
  type ConfiguracionDeRetiro,
  type DatosDelRetiro,
} from "../_shared/retiro.js";
import { CLAVE_DE_ENTREGA_EN_LOCAL, entregaSinCargar, faltantesDeLaEntrega, leerEntregaEnLocal } from "../_shared/entregaEnLocal.js";
import { getRoleFromRequest } from "../_shared/roles.js";
import { getSupabaseAdmin, getSupabaseClient } from "../_shared/supabaseServer.js";
import {
  claveDeAvisos,
  cotizarConZipnova,
  crearEnvioEnZipnova,
  cuentasDeZipnova,
  diasDeDuracion,
  direccionesDeZipnova,
  documentoDelEnvio,
  hayCredencialesDeZipnova,
  obtenerEnvioDeZipnova,
  suscribirAvisos,
  type EnvioDeZipnova,
  type ItemDeZipnova,
  type ResultadoDeCotizacion,
} from "../_shared/zipnova.js";
import { cambiarEstadoDeLaTienda, type PedidoActual } from "./orders.js";

/**
 * Envíos de la tienda (/api/envios?recurso=...):
 * - cotizar (público): opciones a domicilio y en sucursal para un carrito y un destino.
 * - retiro (público): si ese carrito se puede retirar en el local y, si se puede, dónde y cuándo.
 * - configuracion, cuentas, avisos, pendientes, crear, etiqueta (panel, solo administradores).
 * - aviso (Zipnova): cambio de estado de un envío; se confirma consultando el envío antes de tocar el pedido.
 *
 * Lo que despacha Teqo se cotiza con Zipnova (más el margen del panel). Lo que despacha New Bytes se cotiza con
 * New Bytes para ese código postal y esos productos: es lo que New Bytes le cobra a Teqo al pedirle la compra, y
 * cambia mucho con el destino y el tamaño del bulto. Su tarifa plana queda de respaldo, por si New Bytes no
 * responde. Lo de otro mayorista directo paga su tarifa plana. Si el carrito mezcla, se cobra el envío más alto y
 * solo se ofrece la entrega a domicilio, porque el mayorista entrega en el domicilio. Sin Zipnova activo, lo de Teqo
 * usa la tabla de tarifas por peso.
 *
 * El envío sale gratis por dos caminos: el subtotal llega a `envio_gratis_desde` (configuración), o todos los
 * productos del carrito llevan la etiqueta `envio-gratis`. En los dos casos se cotiza igual, para guardar lo que
 * le cuesta a Teqo y los datos del transporte.
 */

/** Los productos con esta etiqueta no pagan envío. Vale si la lleva todo el carrito: con uno sin ella se cobra entero. */
export const ETIQUETA_DE_ENVIO_GRATIS = "envio-gratis";

type Supabase = ReturnType<typeof getSupabaseAdmin>;

export interface DestinoDelEnvio {
  codigo_postal: string;
  localidad: string;
  provincia: string;
}

/**
 * Un destino al que la tienda no envía (configuración `envio_sin_cobertura`, una lista de estos). Se reconoce por el
 * nombre de la provincia o por el código postal, para que no alcance con elegir otra provincia en el formulario.
 * Sin la clave, o con la lista vacía, la tienda envía a todos lados.
 */
export interface DestinoSinCobertura {
  provincia: string;
  codigos_postales: Array<[number, number]>;
}

const CLAVE_SIN_COBERTURA = "envio_sin_cobertura";

const sinAcentos = (texto: string): string => texto.normalize("NFD").replace(/[̀-ͯ]/g, "").trim().toLowerCase();

function leerSinCobertura(crudo: unknown): DestinoSinCobertura[] {
  if (!Array.isArray(crudo)) return [];
  const lista: DestinoSinCobertura[] = [];
  for (const fila of crudo as Array<Record<string, unknown>>) {
    const provincia = String(fila?.provincia ?? "").trim();
    if (!provincia) continue;
    const rangos = Array.isArray(fila.codigos_postales) ? (fila.codigos_postales as unknown[]) : [];
    const codigos_postales = rangos
      .map((r) => (Array.isArray(r) ? [Number(r[0]), Number(r[1])] : [Number.NaN, Number.NaN]) as [number, number])
      .filter(([desde, hasta]) => Number.isInteger(desde) && Number.isInteger(hasta) && desde <= hasta);
    lista.push({ provincia, codigos_postales });
  }
  return lista;
}

/** Los destinos sin cobertura cargados en la configuración. Ante un error de lectura no se bloquea ninguna compra. */
export async function destinosSinCobertura(supabase: Supabase): Promise<DestinoSinCobertura[]> {
  const { data, error } = await supabase.from("tienda_configuracion").select("valor").eq("clave", CLAVE_SIN_COBERTURA).maybeSingle();
  if (error) {
    console.error("[envios] No se pudo leer la cobertura del envío:", error.message);
    return [];
  }
  return leerSinCobertura((data as { valor?: unknown } | null)?.valor);
}

/** La provincia sin cobertura a la que corresponde ese destino, o null si la tienda envía ahí. */
export function provinciaSinCobertura(reglas: DestinoSinCobertura[], destino: DestinoDelEnvio): string | null {
  const provincia = sinAcentos(destino.provincia);
  const codigo = Number(destino.codigo_postal);
  const regla = reglas.find(
    (r) => sinAcentos(r.provincia) === provincia || r.codigos_postales.some(([desde, hasta]) => codigo >= desde && codigo <= hasta),
  );
  return regla ? regla.provincia : null;
}

export const mensajeSinCobertura = (provincia: string): string => `Por ahora no enviamos a ${provincia}.`;

export interface ItemDelEnvio {
  product_id: number;
  cantidad: number;
}

export interface DatosParaZipnova {
  carrier_id: number;
  transporte: string;
  service_type: string;
  logistic_type: string;
  precio_zipnova: number;
}

/** "local" es el retiro en el local de Teqo (api/_shared/retiro.ts): no sale de una cotización. */
export type FormaDeEntrega = "domicilio" | "sucursal" | "local";

/** Lo que New Bytes cotizó para lo suyo al armar una opción: con qué transporte y a cuánto. Uso interno. */
export interface EnvioDeNewBytes {
  transporte_id: number;
  transporte: string;
  /** Lo que cotizó New Bytes, sin redondear. */
  costo: number;
  /** New Bytes avisa que la cotización es estimada: el precio final lo fija al procesar la compra. */
  estimada: boolean;
}

export interface OpcionDeEnvio {
  /**
   * Único dentro de una cotización y estable entre cotizaciones: "domicilio" para la única opción sin Zipnova, y
   * "<forma>-<id del transporte>" para cada transporte de Zipnova (uno por transporte y forma, el más barato).
   */
  id: string;
  /** A domicilio o retiro en una sucursal del transporte. Las cotizaciones guardadas antes de esto no lo tienen. */
  forma?: FormaDeEntrega;
  precio: number;
  gratis: boolean;
  demora_dias_min: number | null;
  demora_dias_max: number | null;
  entrega_estimada: string | null;
  transporte: string | null;
  sucursales?: Array<{ id: number; nombre: string; direccion: string; horario: string | null }>;
  /** Solo en el retiro en el local: dónde y cuándo se retira. */
  retiro?: DatosDelRetiro;
  zipnova: DatosParaZipnova | null;
  /** Lo que le cuesta el envío a Teqo (con IVA), aunque al cliente le salga gratis; nulo si no se sabe. Uso interno. */
  costo: number | null;
  /** Si parte del carrito la despacha New Bytes y se pudo cotizar: lo que cotizó para ese destino. Uso interno. */
  new_bytes?: EnvioDeNewBytes;
}

interface ConfiguracionDeZipnova {
  activo: boolean;
  account_id: number | null;
  origen_id: number | null;
  margen_porcentaje: number;
  margen_fijo: number;
  sucursal: boolean;
}

interface ParteDelEnvio {
  product_id: number;
  nombre: string;
  cantidad: number;
  directo: boolean;
  tarifa: number | null;
  demora_dias_min: number | null;
  demora_dias_max: number | null;
  peso_kg: number;
  alto_cm: number;
  ancho_cm: number;
  largo_cm: number;
}

const numero = (v: unknown, defecto = 0): number => {
  const n = Number(v);
  return Number.isFinite(n) ? n : defecto;
};

const mensaje = (e: unknown) => (e instanceof Error ? e.message : String(e));

/** Lo que se configura del envío de lo que despacha New Bytes (clave envio_new_bytes de la configuración). */
export interface ConfiguracionDeNewBytes {
  /** Lo que se le suma a lo que cotiza New Bytes antes de cobrárselo al comprador, en %. Sin cargar, cero. */
  recargo_porcentaje: number;
}

const CLAVE_DE_NEW_BYTES = "envio_new_bytes";

const recargoValido = (v: unknown): number => Math.min(Math.max(numero(v), 0), 300);

async function leerConfiguracion(
  supabase: Supabase,
): Promise<{ zipnova: ConfiguracionDeZipnova; gratisDesde: number | null; redondeo: number; newBytes: ConfiguracionDeNewBytes; retiro: ConfiguracionDeRetiro }> {
  const { data } = await supabase
    .from("tienda_configuracion")
    .select("clave, valor")
    .in("clave", ["zipnova", "envio_gratis_desde", "redondeo_pesos", CLAVE_DE_NEW_BYTES, CLAVE_DE_RETIRO]);
  const filas = new Map(((data ?? []) as Array<{ clave: string; valor: unknown }>).map((f) => [f.clave, f.valor]));
  const z = (filas.get("zipnova") ?? {}) as Partial<ConfiguracionDeZipnova>;
  const gratis = filas.get("envio_gratis_desde");
  return {
    zipnova: {
      activo: Boolean(z.activo),
      account_id: z.account_id ? numero(z.account_id) : null,
      origen_id: z.origen_id ? numero(z.origen_id) : null,
      margen_porcentaje: Math.min(Math.max(numero(z.margen_porcentaje), 0), 300),
      margen_fijo: Math.max(numero(z.margen_fijo), 0),
      sucursal: z.sucursal !== false,
    },
    gratisDesde: gratis === null || gratis === undefined ? null : numero(gratis, 0) || null,
    redondeo: Math.max(numero(filas.get("redondeo_pesos"), 10) || 10, 1),
    newBytes: { recargo_porcentaje: recargoValido((filas.get(CLAVE_DE_NEW_BYTES) as Partial<ConfiguracionDeNewBytes> | null | undefined)?.recargo_porcentaje) },
    retiro: leerConfiguracionDeRetiro(filas.get(CLAVE_DE_RETIRO)),
  };
}

const zipnovaListo = (z: ConfiguracionDeZipnova) => z.activo && z.account_id !== null && z.origen_id !== null && hayCredencialesDeZipnova();

async function partesDelEnvio(supabase: Supabase, items: ItemDelEnvio[]): Promise<ParteDelEnvio[]> {
  const { data, error } = await supabase.rpc("tienda_envio_partes", { p_items: items });
  if (error) throw new Error(`No se pudo cotizar el envío: ${error.message}`);
  return ((data ?? []) as ParteDelEnvio[]).map((p) => ({
    ...p,
    tarifa: p.tarifa === null ? null : numero(p.tarifa),
    peso_kg: numero(p.peso_kg, 1),
  }));
}

/** Si todo el carrito lleva la etiqueta de envío gratis. Ante un error de lectura no se regala el envío. */
async function todosConEnvioGratis(supabase: Supabase, items: ItemDelEnvio[]): Promise<boolean> {
  const ids = [...new Set(items.map((i) => i.product_id))];
  if (ids.length === 0) return false;
  const { data, error } = await supabase.from("products").select("id, tags").in("id", ids);
  if (error) {
    console.error("[envios] No se pudieron leer las etiquetas de envío gratis:", error.message);
    return false;
  }
  const filas = (data ?? []) as Array<{ id: number; tags: string[] | null }>;
  return filas.length === ids.length && filas.every((f) => Array.isArray(f.tags) && f.tags.includes(ETIQUETA_DE_ENVIO_GRATIS));
}

function itemsParaZipnova(propios: ParteDelEnvio[]): ItemDeZipnova[] {
  const items: ItemDeZipnova[] = [];
  for (const p of propios) {
    for (let i = 0; i < p.cantidad && items.length < 60; i += 1) {
      items.push({
        weight: Math.max(10, Math.round(p.peso_kg * 1000)),
        height: p.alto_cm,
        width: p.ancho_cm,
        length: p.largo_cm,
        description: p.nombre.slice(0, 80),
      });
    }
  }
  return items;
}

/** Sin entregas en el día ni urgentes: la propuesta es la misma para todo el país. */
const esValida = (r: ResultadoDeCotizacion) =>
  typeof r.carrier?.id === "number" &&
  Number.isFinite(Number(r.amounts?.price_incl_tax)) &&
  r.selectable !== false && !r.service_type?.is_urgent && !/same_?day|express|urgent|flex/i.test(r.service_type?.code ?? "");
const esSucursal = (r: ResultadoDeCotizacion) => /pickup/i.test(r.service_type?.code ?? "");
const precioDe = (r: ResultadoDeCotizacion) => numero(r.amounts?.price_incl_tax, Number.POSITIVE_INFINITY);

function diasDe(r: ResultadoDeCotizacion): { min: number | null; max: number | null } {
  const total = r.delivery_time?.times?.total;
  const min = diasDeDuracion(total?.min) ?? (r.delivery_time?.min ?? null);
  const max = diasDeDuracion(total?.max) ?? (r.delivery_time?.max ?? null) ?? min;
  return { min, max };
}

const mayor = (a: number | null, b: number | null) => (a === null ? b : b === null ? a : Math.max(a, b));

// ── Lo que despachan los mayoristas directos ────────────────────────────────

/** Cuánto se espera cada respuesta de New Bytes al cotizar para una compra, y cuánto la consulta entera. */
const ESPERA_DE_NEW_BYTES_MS = 10_000;
const TOPE_DE_NEW_BYTES_MS = 14_000;

/** Por qué un carrito no tiene envío a un destino, cuando la causa es lo que despacha un mayorista. */
export type MotivoSinEnvio = "sin-envio" | "sin-cotizar";

const MENSAJE_SIN_ENVIO: Record<MotivoSinEnvio, string> = {
  "sin-envio": "Por ahora no tenemos envío a ese código postal para los productos de tu carrito. Escribinos y lo vemos.",
  "sin-cotizar": "No pudimos cotizar el envío en este momento. Probá de nuevo en unos minutos.",
};

/** La promesa, o un error si tarda más que el tope: la compra no se queda esperando a un servicio que no responde. */
function conTope<T>(promesa: Promise<T>, ms: number, aviso: string): Promise<T> {
  let reloj: ReturnType<typeof setTimeout> | undefined;
  const tope = new Promise<never>((_, rechazar) => {
    reloj = setTimeout(() => rechazar(new Error(aviso)), ms);
  });
  return Promise.race([promesa, tope]).finally(() => clearTimeout(reloj));
}

const esNewBytes = (nombre: string | null | undefined): boolean => (nombre ?? "").toLowerCase().replace(/\s+/g, "") === "newbytes";

export interface FilaDeMayorista {
  id: string;
  product_id: number;
  supplier_id: string;
  external_id: string | null;
  active: boolean | null;
  stock_available: number | null;
  stock_reserved: number | null;
  cost_price: number | null;
}

/**
 * Quién despacha un producto, con la misma regla que tienda_proveedor_de (migración 133): la fila activa con stock
 * más barata; si ninguna tiene stock, la activa más barata. Si cambia una, cambia la otra.
 */
export function filaQueDespacha(filas: FilaDeMayorista[]): FilaDeMayorista | null {
  const inactiva = (f: FilaDeMayorista) => (f.active === true ? 0 : f.active === false ? 1 : 2);
  const sinStock = (f: FilaDeMayorista) => (numero(f.stock_available) - numero(f.stock_reserved) <= 0 ? 1 : 0);
  const costo = (f: FilaDeMayorista) => (f.cost_price === null || f.cost_price === undefined ? Number.POSITIVE_INFINITY : numero(f.cost_price, Number.POSITIVE_INFINITY));
  const porId = (a: FilaDeMayorista, b: FilaDeMayorista) => (String(a.id) < String(b.id) ? -1 : String(a.id) > String(b.id) ? 1 : 0);
  const ordenadas = [...filas].sort((a, b) => inactiva(a) - inactiva(b) || sinStock(a) - sinStock(b) || costo(a) - costo(b) || porId(a, b));
  return ordenadas[0] ?? null;
}

/** New Bytes entre los mayoristas que despachan directo, y si es el único. Nulo si no está. */
async function newBytesEntreLosDirectos(supabase: Supabase): Promise<{ id: string; unico: boolean } | null> {
  const { data, error } = await supabase.from("suppliers").select("id, name, despacho_directo");
  if (error) throw new Error(`No se pudieron leer los mayoristas: ${error.message}`);
  const directos = ((data ?? []) as Array<{ id: string; name: string | null; despacho_directo: boolean | null }>).filter((p) => p.despacho_directo === true);
  const newBytes = directos.find((p) => esNewBytes(p.name));
  return newBytes ? { id: newBytes.id, unico: directos.length === 1 } : null;
}

/** De a cuántos productos se le pregunta a la base por sus mayoristas (la consulta viaja en la dirección). */
const PRODUCTOS_POR_CONSULTA = 200;

/** Las filas de mayoristas de esos productos, por producto. */
async function filasDeMayoristas(supabase: Supabase, ids: number[]): Promise<Map<number, FilaDeMayorista[]>> {
  const porProducto = new Map<number, FilaDeMayorista[]>();
  for (let desde = 0; desde < ids.length; desde += PRODUCTOS_POR_CONSULTA) {
    const { data, error } = await supabase
      .from("product_suppliers")
      .select("id, product_id, supplier_id, external_id, active, stock_available, stock_reserved, cost_price")
      .in("product_id", ids.slice(desde, desde + PRODUCTOS_POR_CONSULTA));
    if (error) throw new Error(`No se pudieron leer los mayoristas de los productos: ${error.message}`);
    for (const fila of (data ?? []) as FilaDeMayorista[]) {
      const id = Number(fila.product_id);
      porProducto.set(id, [...(porProducto.get(id) ?? []), fila]);
    }
  }
  return porProducto;
}

/**
 * De los productos que despacha un mayorista directo (lo decide la base, en tienda_envio_partes), cuáles despacha New
 * Bytes, con su código en New Bytes (nulo si falta o no es un número: ese producto no se puede cotizar). Si New Bytes
 * es el único mayorista directo, todos son suyos; si hay más de uno, decide la misma regla que usa la base.
 */
async function codigosDeNewBytes(supabase: Supabase, directos: ParteDelEnvio[]): Promise<Map<number, number | null>> {
  const codigos = new Map<number, number | null>();
  const newBytes = await newBytesEntreLosDirectos(supabase);
  if (!newBytes) return codigos;
  const ids = [...new Set(directos.map((p) => p.product_id))];
  const porProducto = await filasDeMayoristas(supabase, ids);
  for (const productoId of ids) {
    const lista = porProducto.get(productoId) ?? [];
    const despacha = filaQueDespacha(newBytes.unico ? lista.filter((f) => f.supplier_id === newBytes.id) : lista);
    if (!newBytes.unico && despacha?.supplier_id !== newBytes.id) continue;
    const codigo = Number(String(despacha?.external_id ?? "").trim() || Number.NaN);
    codigos.set(productoId, Number.isInteger(codigo) && codigo > 0 ? codigo : null);
  }
  return codigos;
}

/**
 * De esos productos de despacho directo, los que despacha New Bytes: su envío se cotiza con New Bytes según el
 * destino, así que no tienen un costo fijo para anunciar. La usa el feed de productos.
 */
export async function productosQueCotizaNewBytes(supabase: Supabase, idsDirectos: number[]): Promise<Set<number>> {
  const ids = [...new Set(idsDirectos)];
  if (ids.length === 0) return new Set();
  const newBytes = await newBytesEntreLosDirectos(supabase);
  if (!newBytes) return new Set();
  if (newBytes.unico) return new Set(ids);
  const porProducto = await filasDeMayoristas(supabase, ids);
  return new Set(ids.filter((id) => filaQueDespacha(porProducto.get(id) ?? [])?.supplier_id === newBytes.id));
}

/**
 * Lo que cotiza New Bytes por mandar sus productos a ese código postal. "sin-envio": New Bytes respondió y no ofrece
 * Entregar ni Andreani con dropshipping a ese destino. Nulo: no se pudo consultar (no responde, o falta el código de
 * un producto).
 */
async function cotizarLoDeNewBytes(
  partes: ParteDelEnvio[],
  codigos: Map<number, number | null>,
  codigoPostal: string,
): Promise<(EnvioDeNewBytes & { dias: number | null }) | "sin-envio" | null> {
  const cantidades = new Map<number, number>();
  for (const p of partes) {
    const codigo = codigos.get(p.product_id);
    if (!codigo) {
      console.error(`[envios] El producto ${p.product_id} no tiene su código de New Bytes: no se puede cotizar el envío con New Bytes.`);
      return null;
    }
    cantidades.set(codigo, (cantidades.get(codigo) ?? 0) + p.cantidad);
  }
  try {
    const cotizacion = await conTope(
      cotizarDropshipping(
        NB_API_PRODUCCION,
        [...cantidades].map(([productId, cantidad]) => ({ productId, cantidad })),
        codigoPostal,
        ESPERA_DE_NEW_BYTES_MS,
      ),
      TOPE_DE_NEW_BYTES_MS,
      "New Bytes no respondió a tiempo la cotización del envío.",
    );
    const elegido = envioParaCobrar(cotizacion.opciones);
    if (!elegido) {
      const cotizados = cotizacion.opciones.map((o) => `${o.nombre}${o.dropshipping === false ? " (sin dropshipping)" : ""}`).join(", ") || "ninguno";
      console.warn(`[envios] New Bytes no ofrece Entregar ni Andreani con dropshipping al código postal ${codigoPostal}. Cotizó: ${cotizados}.`);
      return "sin-envio";
    }
    return { transporte_id: elegido.id, transporte: elegido.nombre, costo: elegido.costo, estimada: cotizacion.estimada, dias: elegido.dias };
  } catch (e: unknown) {
    console.error("[envios] New Bytes no cotizó el envío:", mensaje(e));
    return null;
  }
}

interface EnvioDeLosDirectos {
  /** Lo que paga el comprador por lo que despachan los mayoristas (antes de mirar el envío sin cargo). */
  precio: number;
  /** Lo que le cuesta a Teqo. */
  costo: number;
  min: number | null;
  max: number | null;
  /** Lo que cotizó New Bytes, si parte es suya y respondió. */
  newBytes: EnvioDeNewBytes | null;
  /** New Bytes no respondió y se cobró su tarifa plana de respaldo. */
  respaldo: boolean;
}

/**
 * El envío de lo que despachan los mayoristas directos a ese destino. Lo de New Bytes se cotiza con New Bytes (más el
 * recargo del panel, si hay); si New Bytes no responde, paga su tarifa plana de respaldo. Lo de otro mayorista paga su
 * tarifa plana. Si esa parte del carrito no se puede enviar o cotizar, devuelve el motivo (o nulo si falta la tarifa
 * de otro mayorista).
 */
async function envioDeLosDirectos(
  supabase: Supabase,
  directos: ParteDelEnvio[],
  destino: DestinoDelEnvio,
  redondear: (n: number) => number,
  recargoDeNewBytes: number,
): Promise<EnvioDeLosDirectos | MotivoSinEnvio | null> {
  const codigos = await codigosDeNewBytes(supabase, directos);
  const deNewBytes = directos.filter((p) => codigos.has(p.product_id));
  const conTarifa = directos.filter((p) => !codigos.has(p.product_id));
  if (conTarifa.some((p) => p.tarifa === null)) return null;
  const tarifaDeOtros = conTarifa.length > 0 ? Math.max(...conTarifa.map((p) => p.tarifa ?? 0)) : 0;
  let precio = tarifaDeOtros;
  let costo = tarifaDeOtros;
  let dias: number | null = null;
  let newBytes: EnvioDeNewBytes | null = null;
  let respaldo = false;
  if (deNewBytes.length > 0) {
    const cotizado = await cotizarLoDeNewBytes(deNewBytes, codigos, destino.codigo_postal);
    if (cotizado === "sin-envio") return "sin-envio";
    if (cotizado) {
      const { dias: diasDeNewBytes, ...loCotizado } = cotizado;
      newBytes = loCotizado;
      dias = diasDeNewBytes;
      precio = Math.max(precio, redondear(cotizado.costo * (1 + recargoDeNewBytes / 100)));
      costo += cotizado.costo;
    } else {
      // New Bytes no respondió: la tarifa plana de respaldo. Sin tarifa cargada, no se vende a ciegas.
      if (deNewBytes.some((p) => p.tarifa === null)) return "sin-cotizar";
      const tarifaDeRespaldo = Math.max(...deNewBytes.map((p) => p.tarifa ?? 0));
      console.warn(`[envios] Se cobra la tarifa de respaldo de New Bytes (${tarifaDeRespaldo}) al código postal ${destino.codigo_postal}.`);
      precio = Math.max(precio, tarifaDeRespaldo);
      costo += tarifaDeRespaldo;
      respaldo = true;
    }
  }
  const minCargado = directos.reduce<number | null>((m, p) => mayor(m, p.demora_dias_min), null);
  const maxCargado = directos.reduce<number | null>((m, p) => mayor(m, p.demora_dias_max ?? p.demora_dias_min), null);
  // El plazo cargado en el panel no promete menos de lo que estima New Bytes; sin plazo cargado, no se promete ninguno.
  const min = minCargado === null ? null : mayor(minCargado, dias);
  const max = maxCargado === null ? null : mayor(maxCargado, mayor(min, dias));
  return { precio, costo, min, max, newBytes, respaldo };
}

/**
 * El retiro en el local para ese carrito, o nulo si no se ofrece: está apagado, sin dirección y horario, o no hay nada
 * que retirar. Vale para toda la tienda (pedido de Nico del 1/1/2027), también para lo que despacha directo un
 * mayorista: eso se le pide con entrega en el local. No tiene costo ni depende del destino, así que no entra en la
 * cotización: la compra lo pregunta aparte y el servidor lo vuelve a mirar al confirmar.
 */
export async function retiroEnElLocal(supabase: Supabase, items: ItemDelEnvio[]): Promise<OpcionDeEnvio | null> {
  const { retiro } = await leerConfiguracion(supabase);
  if (!retiroListo(retiro)) return null;
  const partes = await partesDelEnvio(supabase, items);
  if (partes.length === 0) return null;
  const { direccion, horario, indicaciones } = retiro;
  return {
    id: ID_DE_RETIRO,
    forma: "local",
    precio: 0,
    gratis: true,
    demora_dias_min: null,
    demora_dias_max: null,
    entrega_estimada: null,
    transporte: null,
    retiro: { direccion, horario, indicaciones },
    zipnova: null,
    costo: 0,
  };
}

/** Las opciones de envío de un carrito a un destino. La usan la cotización pública y el checkout. */
export async function opcionesDeEnvio(supabase: Supabase, items: ItemDelEnvio[], subtotal: number, destino: DestinoDelEnvio): Promise<OpcionDeEnvio[]> {
  return (await opcionesConMotivo(supabase, items, subtotal, destino)).opciones;
}

/**
 * Las opciones de envío y, si no hay ninguna por lo que despacha un mayorista, el motivo (para decírselo al comprador).
 * `respaldo` avisa que New Bytes no respondió y se cobró su tarifa plana: esa cotización no se guarda.
 */
async function opcionesConMotivo(
  supabase: Supabase,
  items: ItemDelEnvio[],
  subtotal: number,
  destino: DestinoDelEnvio,
): Promise<{ opciones: OpcionDeEnvio[]; motivo: MotivoSinEnvio | null; respaldo: boolean }> {
  let respaldo = false;
  const sinOpciones = (motivo: MotivoSinEnvio | null = null) => ({ opciones: [] as OpcionDeEnvio[], motivo, respaldo: false });
  const con = (opciones: OpcionDeEnvio[]) => ({ opciones, motivo: null, respaldo });
  const partes = await partesDelEnvio(supabase, items);
  if (partes.length === 0) return sinOpciones();
  const { zipnova, gratisDesde, redondeo, newBytes } = await leerConfiguracion(supabase);
  // Gratis por el monto de la compra o porque todo el carrito lleva la etiqueta de envío gratis.
  const gratis = (gratisDesde !== null && subtotal >= gratisDesde) || (await todosConEnvioGratis(supabase, items));
  const redondear = (n: number) => Math.ceil(n / redondeo) * redondeo;

  const directos = partes.filter((p) => p.directo);
  const propios = partes.filter((p) => !p.directo);
  const conZipnova = zipnovaListo(zipnova);
  // Lo de los mayoristas y lo de Teqo se cotizan a la vez: son consultas a servicios distintos.
  const [deLosDirectos, deZipnova] = await Promise.all([
    directos.length > 0 ? envioDeLosDirectos(supabase, directos, destino, redondear, newBytes.recargo_porcentaje) : null,
    propios.length > 0 && conZipnova
      ? cotizarConZipnova({
          accountId: zipnova.account_id as number,
          origenId: zipnova.origen_id as number,
          destino: { zipcode: destino.codigo_postal, city: destino.localidad, state: destino.provincia },
          valorDeclarado: subtotal,
          items: itemsParaZipnova(propios),
        })
      : null,
  ]);
  // Lo de un mayorista no se puede enviar o cotizar a ese destino: no se vende a medias.
  if (typeof deLosDirectos === "string") return sinOpciones(deLosDirectos);
  if (directos.length > 0 && deLosDirectos === null) return sinOpciones();
  const directo = deLosDirectos;
  respaldo = directo?.respaldo ?? false;
  const deNewBytes = directo?.newBytes ? { new_bytes: directo.newBytes } : {};

  // Solo productos de mayoristas directos: a domicilio.
  if (propios.length === 0 && directo) {
    return con([{ id: "domicilio", forma: "domicilio", precio: gratis ? 0 : directo.precio, gratis, demora_dias_min: directo.min, demora_dias_max: directo.max, entrega_estimada: null, transporte: null, zipnova: null, costo: directo.costo, ...deNewBytes }]);
  }

  if (!conZipnova) {
    if (directo?.newBytes) {
      // Sin Zipnova y con la cotización de New Bytes: lo de Teqo sale de la tabla de tarifas por peso y se cobra el
      // envío más alto de los dos, como siempre que el carrito mezcla.
      const peso = propios.reduce((suma, p) => suma + p.peso_kg * p.cantidad, 0);
      const { data, error } = await supabase.rpc("tienda_cotizar_envio", { p_peso_kg: peso, p_subtotal: 0 });
      if (error) throw new Error(`No se pudo cotizar el envío: ${error.message}`);
      const porPeso = (Array.isArray(data) ? data[0] : data) as { precio: number | null; demora_dias_min: number | null; demora_dias_max: number | null; disponible: boolean } | null;
      if (!porPeso?.disponible || porPeso.precio === null) return sinOpciones();
      const precioLleno = Math.max(numero(porPeso.precio), directo.precio);
      return con([{ id: "domicilio", forma: "domicilio", precio: gratis ? 0 : precioLleno, gratis, demora_dias_min: mayor(porPeso.demora_dias_min, directo.min), demora_dias_max: mayor(porPeso.demora_dias_max, directo.max), entrega_estimada: null, transporte: null, zipnova: null, costo: numero(porPeso.precio) + directo.costo, ...deNewBytes }]);
    }
    // Sin Zipnova: la tabla de tarifas por peso de siempre (ya contempla la tarifa plana del mayorista directo y el envío gratis).
    const { data, error } = await supabase.rpc("tienda_cotizar_envio_carrito", { p_items: items, p_subtotal: subtotal });
    if (error) throw new Error(`No se pudo cotizar el envío: ${error.message}`);
    const fila = (Array.isArray(data) ? data[0] : data) as { precio: number | null; demora_dias_min: number | null; demora_dias_max: number | null; gratis: boolean; disponible: boolean } | null;
    if (!fila?.disponible || fila.precio === null) return sinOpciones();
    // La tarifa por peso es lo que cuesta el envío; con el envío gratis por monto (lo resuelve la base) no queda registrada.
    const costo = fila.gratis ? null : numero(fila.precio);
    const sinCargo = gratis || Boolean(fila.gratis);
    return con([{ id: "domicilio", forma: "domicilio", precio: sinCargo ? 0 : numero(fila.precio), gratis: sinCargo, demora_dias_min: fila.demora_dias_min, demora_dias_max: fila.demora_dias_max, entrega_estimada: null, transporte: null, zipnova: null, costo }]);
  }

  const resultados = (deZipnova ?? []).filter(esValida);

  // Cada transporte de Zipnova es una opción (el comprador elige con cuál): a domicilio y, si está habilitado, retiro
  // en sucursal. Lo del mayorista directo se entrega en el domicilio: con un carrito mezclado no se ofrece sucursal.
  const formas: FormaDeEntrega[] = zipnova.sucursal && !directo ? ["domicilio", "sucursal"] : ["domicilio"];
  const opciones: OpcionDeEnvio[] = [];
  for (const forma of formas) {
    const deLaForma = resultados.filter((r) => (forma === "sucursal" ? esSucursal(r) && (r.pickup_points?.length ?? 0) > 0 : !esSucursal(r)));
    const precios = porTransporte(deLaForma).map((r) => {
      const conMargen = redondear(precioDe(r) * (1 + zipnova.margen_porcentaje / 100) + zipnova.margen_fijo);
      return { r, precioLleno: Math.max(conMargen, directo?.precio ?? 0) };
    });
    // Con el envío sin cargo, la opción más barata de cada forma no se cobra; las demás pagan solo la diferencia.
    const piso = precios.length > 0 ? Math.min(...precios.map((p) => p.precioLleno)) : 0;
    for (const { r, precioLleno } of precios) {
      const precio = gratis ? precioLleno - piso : precioLleno;
      const dias = diasDe(r);
      opciones.push({
        id: `${forma}-${r.carrier.id}`,
        forma,
        precio,
        gratis: precio === 0,
        demora_dias_min: mayor(dias.min, directo?.min ?? null),
        demora_dias_max: mayor(dias.max, directo?.max ?? null),
        entrega_estimada: r.delivery_time?.estimated_delivery ?? null,
        transporte: r.carrier?.name ?? null,
        sucursales:
          forma === "sucursal"
            ? (r.pickup_points ?? []).map((p) => ({
                id: p.point_id,
                nombre: p.description,
                direccion: [`${p.location?.street ?? ""} ${p.location?.street_number ?? ""}`.trim(), p.location?.city].filter(Boolean).join(", "),
                horario: p.open_hours ?? null,
              }))
            : undefined,
        zipnova: { carrier_id: r.carrier.id, transporte: r.carrier.name, service_type: r.service_type.code, logistic_type: r.logistic_type, precio_zipnova: precioDe(r) },
        // Con un carrito mezclado se pagan los dos envíos: Zipnova y el del mayorista directo.
        costo: precioDe(r) + (directo?.costo ?? 0),
        ...deNewBytes,
      });
    }
  }
  return con(opciones);
}

/** Hasta cuántos transportes se ofrecen por forma de entrega (los más baratos). */
const TRANSPORTES_POR_FORMA = 10;

/** Un resultado por transporte (el más barato de los suyos), del más barato al más caro. */
function porTransporte(resultados: ResultadoDeCotizacion[]): ResultadoDeCotizacion[] {
  const mejores = new Map<number, ResultadoDeCotizacion>();
  for (const r of resultados) {
    if (!Number.isFinite(precioDe(r))) continue;
    const actual = mejores.get(r.carrier.id);
    if (!actual || precioDe(r) < precioDe(actual)) mejores.set(r.carrier.id, r);
  }
  return [...mejores.values()].sort((a, b) => precioDe(a) - precioDe(b)).slice(0, TRANSPORTES_POR_FORMA);
}

/** Para el checkout de antes de que hubiera varias opciones: la más barata de cada forma, con la forma de id. */
function paraElCheckoutViejo(opciones: OpcionDeEnvio[]): OpcionDeEnvio[] {
  return (["domicilio", "sucursal"] as const).flatMap((forma) => {
    const masBarata = opciones.filter((o) => formaDe(o) === forma).sort((a, b) => a.precio - b.precio)[0];
    return masBarata ? [{ ...masBarata, id: forma }] : [];
  });
}

/** Lo que se le dice al comprador cuando la opción que eligió ya no está o cambió de precio: el checkout vuelve a cotizar. */
export const MENSAJE_ENVIO_CAMBIO = "El envío cambió desde que lo cotizaste: elegí de nuevo cómo recibirlo.";

/** La forma de entrega de una opción. Las cotizaciones guardadas antes de que hubiera varias usaban la forma de id. */
export const formaDe = (o: Pick<OpcionDeEnvio, "id" | "forma">): FormaDeEntrega => o.forma ?? (o.id === "sucursal" ? "sucursal" : "domicilio");

/**
 * La opción que eligió el comprador. Un id viejo ("domicilio" o "sucursal", de una pestaña abierta antes de que hubiera
 * varias opciones) toma la más barata de esa forma.
 */
export function opcionElegida(opciones: OpcionDeEnvio[], id: string): OpcionDeEnvio | undefined {
  const exacta = opciones.find((o) => o.id === id);
  if (exacta) return exacta;
  if (id !== "domicilio" && id !== "sucursal") return undefined;
  return opciones.filter((o) => formaDe(o) === id).sort((a, b) => a.precio - b.precio)[0];
}

/** Lo que ve el navegador: sin los datos internos para crear el envío. */
export const paraElPublico = (o: OpcionDeEnvio) => {
  const { zipnova: _interno, costo: _costo, new_bytes: _deNewBytes, ...resto } = o;
  return resto;
};

// ── Acceso ──────────────────────────────────────────────────────────────────

async function usuarioAdmin(req: VercelRequest): Promise<string | null> {
  const supabase = getSupabaseClient(req);
  const rol = await getRoleFromRequest(req, supabase);
  if (rol !== "admin") return null;
  const token = req.headers.authorization?.startsWith("Bearer ") ? req.headers.authorization.slice(7) : "";
  return (await supabase.auth.getUser(token)).data.user?.id ?? "admin";
}

const sitio = () => (process.env.VITE_SITE_URL?.trim() || process.env.API_ALLOWED_ORIGIN?.split(",")[0]?.trim() || "").replace(/\/$/, "");

const intentos = new Map<string, number[]>();
function excedeLaTasa(clave: string, porMinuto: number): boolean {
  const ahora = Date.now();
  const recientes = (intentos.get(clave) ?? []).filter((t) => ahora - t < 60_000);
  recientes.push(ahora);
  intentos.set(clave, recientes);
  if (intentos.size > 5_000) {
    const vieja = intentos.keys().next().value;
    if (vieja !== undefined) intentos.delete(vieja);
  }
  return recientes.length > porMinuto;
}

// ── Recursos ────────────────────────────────────────────────────────────────

export default async function handler(req: VercelRequest, res: VercelResponse) {
  const recurso = String(req.query.recurso ?? "");
  try {
    switch (recurso) {
      case "cotizar":
        return await cotizar(req, res);
      case "retiro":
        return await retiro(req, res);
      case "aviso":
        return await aviso(req, res);
      case "configuracion":
      case "cuentas":
      case "avisos":
      case "pendientes":
      case "crear":
      case "etiqueta": {
        const userId = await usuarioAdmin(req);
        if (!userId) return fail(res, "Solo para administradores", 403);
        if (recurso === "configuracion") return await configuracion(req, res);
        if (recurso === "cuentas") return await cuentas(req, res);
        if (recurso === "avisos") return await activarAvisos(req, res);
        if (recurso === "pendientes") return await pendientes(req, res);
        if (recurso === "crear") return await crear(req, res, userId);
        return await etiqueta(req, res);
      }
      default:
        return fail(res, "No existe ese recurso de envíos.", 404);
    }
  } catch (e: unknown) {
    console.error(`[envios:${recurso}]`, mensaje(e));
    return fail(res, mensaje(e), 500);
  }
}

// ── La cotización reciente ──────────────────────────────────────────────────
// Cotizar con el correo tarda de 3 a 7 segundos. La cotización que arma el servidor queda guardada media hora con
// una clave que sale del carrito, el subtotal y el destino: al confirmar la compra se reutiliza en vez de consultar
// otra vez. La guarda y la lee solo el servidor, así que el precio del envío sigue sin salir del navegador.
const MINUTOS_QUE_VALE_UNA_COTIZACION = 30;
/** Sube cuando cambia la forma de cotizar: una cotización guardada con las reglas de antes no se reutiliza. */
const REGLAS_DE_COTIZACION = 2;

function claveDeCotizacion(items: ItemDelEnvio[], subtotal: number, destino: DestinoDelEnvio): string {
  const cantidades = new Map<number, number>();
  for (const i of items) cantidades.set(i.product_id, (cantidades.get(i.product_id) ?? 0) + i.cantidad);
  const texto = JSON.stringify({
    reglas: REGLAS_DE_COTIZACION,
    items: [...cantidades].sort((a, b) => a[0] - b[0]),
    subtotal: Math.round(subtotal * 100) / 100,
    codigo_postal: destino.codigo_postal.trim(),
    localidad: destino.localidad.trim().toLowerCase().replace(/\s+/g, " "),
    provincia: destino.provincia.trim().toLowerCase(),
  });
  return createHash("sha256").update(texto).digest("hex");
}

/** La cotización guardada hace poco para el mismo carrito, subtotal y destino. Nulo si no hay o ya es vieja. */
export async function cotizacionReciente(supabase: Supabase, items: ItemDelEnvio[], subtotal: number, destino: DestinoDelEnvio): Promise<OpcionDeEnvio[] | null> {
  const desde = new Date(Date.now() - MINUTOS_QUE_VALE_UNA_COTIZACION * 60_000).toISOString();
  const { data, error } = await supabase
    .from("envio_cotizaciones")
    .select("opciones")
    .eq("clave", claveDeCotizacion(items, subtotal, destino))
    .gte("creado_en", desde)
    .maybeSingle();
  if (error) {
    console.error("[envios] cotización guardada:", error.message);
    return null;
  }
  const opciones = (data as { opciones?: unknown } | null)?.opciones;
  return Array.isArray(opciones) && opciones.length > 0 ? (opciones as OpcionDeEnvio[]) : null;
}

/** Guarda una cotización recién hecha y borra las de más de un día. Nunca tira: es una ayuda, no parte de la compra. */
export async function guardarCotizacion(supabase: Supabase, items: ItemDelEnvio[], subtotal: number, destino: DestinoDelEnvio, opciones: OpcionDeEnvio[]): Promise<void> {
  if (opciones.length === 0) return;
  try {
    const { error } = await supabase
      .from("envio_cotizaciones")
      .upsert({ clave: claveDeCotizacion(items, subtotal, destino), opciones, creado_en: new Date().toISOString() });
    if (error) console.error("[envios] no se pudo guardar la cotización:", error.message);
    await supabase.from("envio_cotizaciones").delete().lt("creado_en", new Date(Date.now() - 24 * 3_600_000).toISOString());
  } catch (e: unknown) {
    console.error("[envios] no se pudo guardar la cotización:", mensaje(e));
  }
}

function leerDestino(crudo: unknown): DestinoDelEnvio | null {
  const d = (crudo ?? {}) as Record<string, unknown>;
  const codigo_postal = String(d.codigo_postal ?? "").trim();
  const localidad = String(d.localidad ?? "").trim().slice(0, 120);
  const provincia = String(d.provincia ?? "").trim().slice(0, 60);
  if (!/^\d{4}$/.test(codigo_postal) || localidad.length < 2 || provincia.length < 2) return null;
  return { codigo_postal, localidad, provincia };
}

function leerItems(crudo: unknown): ItemDelEnvio[] | null {
  if (!Array.isArray(crudo) || crudo.length === 0 || crudo.length > 50) return null;
  const items: ItemDelEnvio[] = [];
  for (const i of crudo as Array<Record<string, unknown>>) {
    const product_id = Math.trunc(numero(i.product_id));
    const cantidad = Math.trunc(numero(i.cantidad ?? i.quantity, 1));
    if (product_id <= 0 || cantidad < 1 || cantidad > 99) return null;
    items.push({ product_id, cantidad });
  }
  return items;
}

async function cotizar(req: VercelRequest, res: VercelResponse) {
  if (req.method !== "POST") return methodNotAllowed(res, ["POST"]);
  const ip = String(req.headers["x-forwarded-for"] ?? req.socket?.remoteAddress ?? "").split(",")[0].trim();
  if (excedeLaTasa(`cotizar|${ip}`, 30)) return fail(res, "Demasiadas consultas seguidas. Esperá un minuto.", 429);
  const cuerpo = (req.body ?? {}) as Record<string, unknown>;
  const items = leerItems(cuerpo.items);
  const destino = leerDestino(cuerpo.destino);
  if (!items || !destino) return fail(res, "Revisá el código postal, la localidad y la provincia.", 400);
  const subtotal = Math.max(numero(cuerpo.subtotal), 0);
  try {
    const supabase = getSupabaseAdmin();
    const sinCobertura = provinciaSinCobertura(await destinosSinCobertura(supabase), destino);
    if (sinCobertura) return ok(res, { opciones: [], error: mensajeSinCobertura(sinCobertura) });
    // El checkout de ahora pide version 2 (una opción por transporte). Una pestaña abierta antes de eso recibe la
    // forma de antes: la más barata de cada forma, con id "domicilio" o "sucursal".
    const paraEsteCheckout = (lista: OpcionDeEnvio[]) => (numero(cuerpo.version) >= 2 ? lista : paraElCheckoutViejo(lista)).map(paraElPublico);
    const guardada = await cotizacionReciente(supabase, items, subtotal, destino);
    if (guardada) {
      // Se renueva: la media hora para confirmar corre desde la última vez que el comprador la vio.
      waitUntil(guardarCotizacion(supabase, items, subtotal, destino, guardada));
      return ok(res, { opciones: paraEsteCheckout(guardada) });
    }
    const { opciones, motivo, respaldo } = await opcionesConMotivo(supabase, items, subtotal, destino);
    // Se guarda después de responder: al confirmar la compra el servidor la reutiliza y no consulta otra vez al correo.
    // Lo cotizado con la tarifa de respaldo no se guarda: la próxima consulta y la compra vuelven a preguntarle a New Bytes.
    if (!respaldo) waitUntil(guardarCotizacion(supabase, items, subtotal, destino, opciones));
    return ok(res, { opciones: paraEsteCheckout(opciones), ...(opciones.length === 0 && motivo ? { error: MENSAJE_SIN_ENVIO[motivo] } : {}) });
  } catch (e: unknown) {
    console.error("[envios:cotizar]", mensaje(e));
    return ok(res, { opciones: [], error: "No pudimos cotizar el envío a ese código postal. Revisá los datos o probá en un rato." });
  }
}

/** Público: la compra lo pregunta al abrirse, antes de pedir la dirección. Ante un error no se ofrece el retiro. */
async function retiro(req: VercelRequest, res: VercelResponse) {
  if (req.method !== "POST") return methodNotAllowed(res, ["POST"]);
  const ip = String(req.headers["x-forwarded-for"] ?? req.socket?.remoteAddress ?? "").split(",")[0].trim();
  if (excedeLaTasa(`retiro|${ip}`, 30)) return fail(res, "Demasiadas consultas seguidas. Esperá un minuto.", 429);
  const items = leerItems(((req.body ?? {}) as Record<string, unknown>).items);
  if (!items) return fail(res, "Revisá los productos del carrito.", 400);
  try {
    const opcion = await retiroEnElLocal(getSupabaseAdmin(), items);
    return ok(res, { retiro: opcion?.retiro ?? null });
  } catch (e: unknown) {
    console.error("[envios:retiro]", mensaje(e));
    return ok(res, { retiro: null });
  }
}

async function configuracion(req: VercelRequest, res: VercelResponse) {
  const supabase = getSupabaseAdmin();
  if (req.method === "PUT" || req.method === "PATCH") {
    const cuerpo = (req.body ?? {}) as Record<string, unknown>;
    if (cuerpo.zipnova && typeof cuerpo.zipnova === "object") {
      const z = cuerpo.zipnova as Record<string, unknown>;
      const valor: ConfiguracionDeZipnova = {
        activo: Boolean(z.activo),
        account_id: z.account_id ? Math.trunc(numero(z.account_id)) || null : null,
        origen_id: z.origen_id ? Math.trunc(numero(z.origen_id)) || null : null,
        margen_porcentaje: Math.min(Math.max(numero(z.margen_porcentaje), 0), 300),
        margen_fijo: Math.max(numero(z.margen_fijo), 0),
        sucursal: z.sucursal !== false,
      };
      if (valor.activo && (!valor.account_id || !valor.origen_id)) return fail(res, "Para activar Zipnova elegí la cuenta y el origen.", 400);
      const { error } = await supabase.from("tienda_configuracion").upsert({ clave: "zipnova", valor });
      if (error) return fail(res, error.message, 500);
    }
    if (cuerpo.new_bytes && typeof cuerpo.new_bytes === "object") {
      const valor: ConfiguracionDeNewBytes = { recargo_porcentaje: recargoValido((cuerpo.new_bytes as Record<string, unknown>).recargo_porcentaje) };
      const { error } = await supabase.from("tienda_configuracion").upsert({ clave: CLAVE_DE_NEW_BYTES, valor });
      if (error) return fail(res, error.message, 500);
    }
    if (cuerpo.retiro && typeof cuerpo.retiro === "object") {
      const valor = leerConfiguracionDeRetiro(cuerpo.retiro);
      // La dirección y el horario los carga el panel: sin ellos no se le puede ofrecer el retiro a nadie.
      if (valor.activo && !retiroCompleto(valor)) return fail(res, "Para activar el retiro en el local cargá la dirección y el horario.", 400);
      const { error } = await supabase.from("tienda_configuracion").upsert({ clave: CLAVE_DE_RETIRO, valor });
      if (error) return fail(res, error.message, 500);
    }
    if (cuerpo.entrega && typeof cuerpo.entrega === "object") {
      const valor = leerEntregaEnLocal(cuerpo.entrega);
      const faltan = entregaSinCargar(valor) ? [] : faltantesDeLaEntrega(valor);
      if (faltan.length) return fail(res, `Para recibir en el local falta cargar: ${faltan.join(", ")}.`, 400);
      const { error } = await supabase.from("tienda_configuracion").upsert({ clave: CLAVE_DE_ENTREGA_EN_LOCAL, valor });
      if (error) return fail(res, error.message, 500);
    }
    if (Array.isArray(cuerpo.medidas)) {
      for (const m of cuerpo.medidas as Array<Record<string, unknown>>) {
        const categoria_id = Math.trunc(numero(m.categoria_id));
        if (categoria_id <= 0) continue;
        if (m.borrar) {
          await supabase.from("envio_medidas").delete().eq("categoria_id", categoria_id);
          continue;
        }
        const fila = {
          categoria_id,
          alto_cm: Math.min(Math.max(Math.trunc(numero(m.alto_cm)), 1), 500),
          ancho_cm: Math.min(Math.max(Math.trunc(numero(m.ancho_cm)), 1), 500),
          largo_cm: Math.min(Math.max(Math.trunc(numero(m.largo_cm)), 1), 500),
          actualizado_en: new Date().toISOString(),
        };
        const { error } = await supabase.from("envio_medidas").upsert(fila);
        if (error) return fail(res, error.message, 500);
      }
    }
  } else if (req.method !== "GET") {
    return methodNotAllowed(res, ["GET", "PUT"]);
  }
  const [{ zipnova, newBytes, retiro: retiroEnLocal }, entrega, medidas, categorias] = await Promise.all([
    leerConfiguracion(supabase),
    supabase.from("tienda_configuracion").select("valor").eq("clave", CLAVE_DE_ENTREGA_EN_LOCAL).maybeSingle(),
    supabase.from("envio_medidas").select("categoria_id, alto_cm, ancho_cm, largo_cm"),
    supabase.from("categories").select("id, name, slug, parent_id").order("name"),
  ]);
  return ok(res, {
    zipnova,
    new_bytes: newBytes,
    retiro: retiroEnLocal,
    entrega: leerEntregaEnLocal((entrega.data as { valor?: unknown } | null)?.valor),
    credenciales: hayCredencialesDeZipnova(),
    medidas: medidas.data ?? [],
    categorias: categorias.data ?? [],
  });
}

async function cuentas(_req: VercelRequest, res: VercelResponse) {
  const [cuentasZ, direcciones] = await Promise.all([cuentasDeZipnova(), direccionesDeZipnova()]);
  return ok(res, { cuentas: cuentasZ, direcciones });
}

async function activarAvisos(req: VercelRequest, res: VercelResponse) {
  if (req.method !== "POST") return methodNotAllowed(res, ["POST"]);
  const { zipnova } = await leerConfiguracion(getSupabaseAdmin());
  if (!zipnova.account_id) return fail(res, "Primero elegí la cuenta de Zipnova.", 400);
  const base = sitio();
  if (!base) return fail(res, "Falta VITE_SITE_URL para armar la dirección de los avisos.", 500);
  await suscribirAvisos(zipnova.account_id, `${base}/api/envios?recurso=aviso&clave=${claveDeAvisos()}`);
  return ok(res, { activados: true });
}

interface PedidoParaEnviar extends PedidoActual {
  order_number: string;
  subtotal: number | null;
  comprador_nombre: string | null;
  comprador_email: string | null;
  comprador_telefono: string | null;
  comprador_documento: string | null;
  direccion_envio: Record<string, string | null> | null;
  envio_detalle: { opcion?: string; sucursal_id?: number | null; sucursal?: string | null; zipnova?: DatosParaZipnova | null } | null;
  zipnova_envio_id: number | null;
  tracking_number: string | null;
  envio_seguimiento_url: string | null;
  shipping_transport: string | null;
  created_at: string;
}

const COLUMNAS_DEL_PEDIDO =
  "id, client_id, status, origen, pagado_en, order_number, subtotal, comprador_nombre, comprador_email, comprador_telefono, comprador_documento, direccion_envio, envio_detalle, zipnova_envio_id, tracking_number, envio_seguimiento_url, shipping_transport, created_at";

async function pendientes(_req: VercelRequest, res: VercelResponse) {
  const { data, error } = await getSupabaseAdmin()
    .from("orders")
    .select(COLUMNAS_DEL_PEDIDO)
    .eq("origen", "tienda")
    .in("status", ["pagado", "preparando", "enviado"])
    .not("envio_detalle->zipnova", "is", null)
    .order("created_at", { ascending: false })
    .limit(100);
  if (error) return fail(res, error.message, 500);
  return ok(res, data ?? []);
}

async function crear(req: VercelRequest, res: VercelResponse, userId: string) {
  if (req.method !== "POST") return methodNotAllowed(res, ["POST"]);
  const orderId = Math.trunc(numero((req.body ?? {}).order_id));
  if (orderId <= 0) return fail(res, "Falta el pedido.", 400);
  const supabase = getSupabaseAdmin();
  const { data, error } = await supabase.from("orders").select(COLUMNAS_DEL_PEDIDO).eq("id", orderId).single();
  if (error || !data) return fail(res, "No encontramos el pedido.", 404);
  const pedido = data as unknown as PedidoParaEnviar;
  if (pedido.origen !== "tienda") return fail(res, "Solo se crean envíos de pedidos de la tienda.", 400);
  if (!["pagado", "preparando"].includes(pedido.status)) return fail(res, `El pedido está "${pedido.status}": el envío se crea cuando está pagado.`, 409);
  if (pedido.zipnova_envio_id) return fail(res, "Este pedido ya tiene un envío en Zipnova.", 409);
  const elegido = pedido.envio_detalle?.zipnova;
  if (!elegido) return fail(res, "Este pedido no se cotizó con Zipnova.", 409);
  if (!pedido.comprador_documento?.trim()) return fail(res, "Falta el DNI del comprador: Zipnova lo pide para el envío. Cargalo en el pedido.", 409);

  const { zipnova } = await leerConfiguracion(supabase);
  if (!zipnova.account_id || !zipnova.origen_id) return fail(res, "Falta elegir la cuenta y el origen de Zipnova en Configuración › Envíos.", 409);

  const { data: lineas } = await supabase.from("order_items").select("product_id, quantity").eq("order_id", orderId).not("product_id", "is", null);
  const items = ((lineas ?? []) as Array<{ product_id: number; quantity: number }>).map((l) => ({ product_id: l.product_id, cantidad: l.quantity }));
  const propios = (await partesDelEnvio(supabase, items)).filter((p) => !p.directo);
  if (propios.length === 0) return fail(res, "Este pedido no tiene productos que despache Teqo.", 409);

  const dir = pedido.direccion_envio ?? {};
  const sucursal = pedido.envio_detalle?.opcion === "sucursal" ? (pedido.envio_detalle?.sucursal_id ?? null) : null;
  const envio: EnvioDeZipnova = await crearEnvioEnZipnova({
    account_id: zipnova.account_id,
    origin_id: String(zipnova.origen_id),
    external_id: pedido.order_number,
    service_type: elegido.service_type,
    logistic_type: elegido.logistic_type,
    carrier_id: elegido.carrier_id,
    declared_value: Math.round(numero(pedido.subtotal)),
    type_packaging: "dynamic",
    destination: {
      name: pedido.comprador_nombre ?? "",
      document: (pedido.comprador_documento ?? "").replace(/\D/g, ""),
      email: pedido.comprador_email ?? "",
      phone: pedido.comprador_telefono ?? "",
      street: dir.calle ?? "",
      street_number: dir.numero ?? "",
      street_extras: dir.piso ?? undefined,
      city: dir.localidad ?? "",
      state: dir.provincia ?? "",
      zipcode: dir.codigo_postal ?? "",
      ...(sucursal ? { point_id: sucursal } : {}),
    },
    items: itemsParaZipnova(propios),
  });

  const { error: errorGuardar } = await supabase
    .from("orders")
    .update({
      zipnova_envio_id: envio.id,
      shipping_provider: "zipnova",
      shipping_transport: envio.carrier?.name ?? elegido.transporte,
      tracking_number: envio.carrier_tracking_id ?? null,
      envio_seguimiento_url: envio.tracking ?? envio.tracking_external ?? null,
    })
    .eq("id", orderId);
  if (errorGuardar) return fail(res, `El envío se creó en Zipnova (${envio.id}) pero no se pudo guardar en el pedido: ${errorGuardar.message}`, 500);

  if (pedido.status === "pagado") {
    const r = await cambiarEstadoDeLaTienda(pedido, "preparando", {}, userId === "admin" ? null : userId);
    if (r.error) console.error("[envios:crear] No se pudo pasar a preparando:", r.error);
  }
  return ok(res, { zipnova_envio_id: envio.id, estado: envio.status_name, seguimiento: envio.tracking ?? null });
}

async function etiqueta(req: VercelRequest, res: VercelResponse) {
  const orderId = Math.trunc(numero(req.query.order_id));
  const que = req.query.que === "document" ? "document" : "label";
  const { data } = await getSupabaseAdmin().from("orders").select("zipnova_envio_id, order_number").eq("id", orderId).single();
  const fila = data as { zipnova_envio_id: number | null; order_number: string } | null;
  if (!fila?.zipnova_envio_id) return fail(res, "Este pedido no tiene envío en Zipnova.", 404);
  const pdf = await documentoDelEnvio(fila.zipnova_envio_id, que);
  res.setHeader("Content-Type", "application/pdf");
  res.setHeader("Content-Disposition", `inline; filename="${que === "label" ? "etiqueta" : "guia"}-${fila.order_number}.pdf"`);
  return res.status(200).send(pdf);
}

// ── Avisos de Zipnova ───────────────────────────────────────────────────────

const ENTREGADO = /^delivered$/i;
const EN_CAMINO = /(in_transit|out_for_delivery|shipped|dispatched|picked_up|with_carrier|in_distribution|at_destination|transit)/i;

function claveValida(recibida: string): boolean {
  const esperada = claveDeAvisos();
  if (!recibida || recibida.length !== esperada.length) return false;
  return timingSafeEqual(Buffer.from(recibida), Buffer.from(esperada));
}

async function aviso(req: VercelRequest, res: VercelResponse) {
  if (req.method !== "POST") return methodNotAllowed(res, ["POST"]);
  if (!hayCredencialesDeZipnova() || !claveValida(String(req.query.clave ?? ""))) return fail(res, "Aviso no autorizado.", 403);
  const datos = ((req.body ?? {}) as { data?: { shipment_id?: number } }).data;
  const envioId = Math.trunc(numero(datos?.shipment_id));
  if (envioId <= 0) return ok(res, { ignorado: true });

  const supabase = getSupabaseAdmin();
  const { data } = await supabase.from("orders").select(COLUMNAS_DEL_PEDIDO).eq("zipnova_envio_id", envioId).maybeSingle();
  const pedido = data as unknown as PedidoParaEnviar | null;
  if (!pedido) return ok(res, { ignorado: true });

  // El aviso no viene firmado: el estado sale de consultar el envío en Zipnova.
  const envio = await obtenerEnvioDeZipnova(envioId);
  await supabase
    .from("orders")
    .update({
      tracking_number: envio.carrier_tracking_id ?? pedido.tracking_number,
      envio_seguimiento_url: envio.tracking ?? envio.tracking_external ?? pedido.envio_seguimiento_url,
    })
    .eq("id", pedido.id);

  const estado = envio.status ?? "";
  let actual = pedido.status;
  // Cada paso se hace solo si la compra sigue en el estado leído. Si uno no se aplicó porque otro (el panel, otro
  // aviso) ya la movió, se relee el estado real antes del paso siguiente.
  const releer = async (): Promise<string> => {
    const { data: fila } = await supabase.from("orders").select("status").eq("id", pedido.id).single();
    return (fila as { status: string } | null)?.status ?? actual;
  };
  if ((EN_CAMINO.test(estado) || ENTREGADO.test(estado)) && (actual === "pagado" || actual === "preparando")) {
    if (actual === "pagado") {
      const r = await cambiarEstadoDeLaTienda({ ...pedido, status: actual }, "preparando", {}, null);
      actual = r.error ? await releer() : "preparando";
    }
    if (actual === "pagado" || actual === "preparando") {
      const r = await cambiarEstadoDeLaTienda({ ...pedido, status: actual }, "enviado", {}, null);
      if (!r.error) actual = "enviado";
      else {
        console.error("[envios:aviso] No se pudo pasar a enviado:", r.error);
        actual = await releer();
      }
    }
  }
  if (ENTREGADO.test(estado) && actual === "enviado") {
    const r = await cambiarEstadoDeLaTienda({ ...pedido, status: actual }, "entregado", {}, null);
    if (r.error) console.error("[envios:aviso] No se pudo pasar a entregado:", r.error);
  }
  return ok(res, { procesado: true, estado: envio.status_name });
}
