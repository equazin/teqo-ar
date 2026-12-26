/**
 * Compra a New Bytes con envío directo al comprador (dropshipping), desde el panel.
 *
 * Flujo de la API (developers.nb.com.ar, "Cómo realizar una compra"):
 *   POST /carrito/new                                  carrito nuevo, queda como el activo de la cuenta
 *   POST /carrito/item  [{productId, amount, type:0}]  productos
 *   GET  /provinces                                    para la provincia de la dirección
 *   POST /miCuenta/shippingAddress                     dirección del comprador → addressId (idDirCli)
 *   GET  /carrito/calcularEnvioPara/{cp}/{idDir}       envíos posibles y datos del bulto
 *   POST /carrito/process                              la compra: dropShipping true y dpPayload {clientName, clientEmail}
 * Para mostrar la compra antes de hacerla, sin tocar la cuenta: POST /dropshipping/shippingQuote?postalCode=
 * (la documentación dice GET, pero New Bytes responde 404 a GET; si POST tampoco existe se prueba GET con cuerpo)
 * (con cuerpo {items}) y GET /carrito/mediosDePago.
 *
 * Seguridad (decisión de Nico del 17/12/2026: el pedido sale recién cuando él confirma en el panel):
 *   NB_COMPRAS sin valor o "apagado": se puede ver la compra, pero no hacerla.
 *   NB_COMPRAS=prueba: compra en el entorno de prueba de New Bytes (no genera pedidos reales).
 *   NB_COMPRAS=produccion: compra de verdad en api.nb.com.ar.
 */
import { request } from "node:https";

import { NB_API_PRODUCCION, NB_API_PRUEBA, olvidarTokenDeNewBytes, pedirANewBytes, tokenDeNewBytes } from "./newBytesServidor.js";

const ESPERA_MS = 20_000;
const ESPERA_COMPRA_MS = 45_000;
/** "Efectivo Caja": New Bytes lo acepta solo para retirar en su sucursal, así que no sirve para dropshipping. */
const MEDIO_SOLO_RETIRO = 5;

export type ModoDeCompras = "apagado" | "prueba" | "produccion";

export function modoDeCompras(valor: string | undefined = process.env.NB_COMPRAS): ModoDeCompras {
  const v = (valor ?? "").trim().toLowerCase();
  if (v === "produccion" || v === "producción") return "produccion";
  if (v === "prueba" || v === "sandbox") return "prueba";
  return "apagado";
}

/** La API contra la que se arma y se hace la compra. Apagado: producción, solo para mirar. */
export function baseDeCompras(modo: ModoDeCompras = modoDeCompras()): string {
  if (modo === "prueba") return (process.env.NB_COMPRAS_URL_PRUEBA?.trim() || NB_API_PRUEBA).replace(/\/$/, "");
  return NB_API_PRODUCCION;
}

/** Por qué no se puede comprar ahora, o null si se puede. */
export function motivoParaNoComprar(modo: ModoDeCompras, base: string): string | null {
  if (modo === "apagado") return "Las compras a New Bytes están apagadas (NB_COMPRAS en Vercel). Podés ver la compra, pero no hacerla.";
  if (modo === "prueba" && base === NB_API_PRODUCCION) return "El modo de prueba apunta a la API real de New Bytes. Revisá NB_COMPRAS_URL_PRUEBA.";
  if (modo === "produccion" && base !== NB_API_PRODUCCION) return "El modo producción tiene que usar api.nb.com.ar.";
  return null;
}

/** Un intento de compra anotado en activity_logs (nb_compra_iniciada, _hecha, _fallida o _dudosa). */
export interface IntentoDeCompra {
  action: string;
  created_at: string;
  metadata: Record<string, unknown> | null;
}

/**
 * Qué hacer según el último intento del mismo modo: libre (nunca se pidió o falló antes de procesar), hecha (no se
 * repite) o revisar (quedó iniciada o dudosa: puede haber salido, se repite solo si Nico confirma que la revisó).
 */
export function estadoPorIntento(intento: IntentoDeCompra | null): "libre" | "hecha" | "revisar" {
  if (!intento || intento.action === "nb_compra_fallida") return "libre";
  if (intento.action === "nb_compra_hecha") return "hecha";
  return "revisar";
}

// ── Lectura de respuestas (New Bytes no documenta todas: se aceptan variantes) ──

export interface OpcionDeEnvioNb {
  id: number;
  nombre: string;
  costo: number | null;
  dias: number | null;
  estimado: string | null;
  /** null: la consulta no lo dice (la del carrito no lo informa). */
  dropshipping: boolean | null;
}

export interface PaqueteNb {
  weightKg: number;
  sizeCm: string;
  amount: number;
}

export interface MedioDePagoNb {
  id: number;
  nombre: string;
  interes: number;
  soloRetiro: boolean;
}

export interface ProvinciaNb {
  id: number;
  nombre: string;
}

type Objeto = Record<string, unknown>;
const esObjeto = (v: unknown): v is Objeto => Boolean(v) && typeof v === "object" && !Array.isArray(v);

const numeroONulo = (v: unknown): number | null => {
  if (typeof v === "number") return Number.isFinite(v) ? v : null;
  if (typeof v === "string" && v.trim()) {
    const n = Number(v.trim().replace(",", "."));
    return Number.isFinite(n) ? n : null;
  }
  return null;
};
const texto = (v: unknown): string | null => (typeof v === "string" && v.trim() ? v.trim() : typeof v === "number" ? String(v) : null);

/** La lista dentro de la respuesta: la respuesta misma o la primera clave conocida que sea una lista. */
function lista(json: unknown, claves: string[]): Objeto[] {
  if (Array.isArray(json)) return json.filter(esObjeto);
  if (esObjeto(json)) {
    for (const clave of claves) {
      const valor = json[clave];
      if (Array.isArray(valor)) return valor.filter(esObjeto);
      if (esObjeto(valor)) {
        const adentro = lista(valor, claves);
        if (adentro.length) return adentro;
      }
    }
  }
  return [];
}

function paqueteDe(valor: unknown): PaqueteNb | null {
  const p = Array.isArray(valor) ? valor[0] : valor;
  if (!esObjeto(p)) return null;
  const peso = numeroONulo(p.weightKg);
  const medidas = texto(p.sizeCm);
  if (peso === null || !medidas) return null;
  return { weightKg: peso, sizeCm: medidas, amount: Math.max(1, Math.round(numeroONulo(p.amount) ?? 1)) };
}

/** POST /dropshipping/shippingQuote: {estimated, quotes[{carrierId, carrierName, total, deliveryEstimate, deliveryDays, dropshippingEnabled}], package}. */
export function leerCotizacionDropshipping(json: unknown): { opciones: OpcionDeEnvioNb[]; paquete: PaqueteNb | null; estimada: boolean } {
  const raiz = esObjeto(json) && esObjeto(json.data) ? json.data : json;
  const opciones = lista(raiz, ["quotes", "cotizacion"]).flatMap((q) => {
    const id = numeroONulo(q.carrierId ?? q.id);
    if (id === null) return [];
    return [
      {
        id,
        nombre: texto(q.carrierName ?? q.description) ?? `Envío ${id}`,
        costo: numeroONulo(q.total),
        dias: numeroONulo(q.deliveryDays ?? q.plazoEntregaNumero),
        estimado: texto(q.deliveryEstimate ?? q.plazoEntrega),
        dropshipping: typeof q.dropshippingEnabled === "boolean" ? q.dropshippingEnabled : null,
      },
    ];
  });
  const r = esObjeto(raiz) ? raiz : {};
  return { opciones, paquete: paqueteDe(r.package ?? r.datosBulto), estimada: r.estimated === true };
}

/** GET /carrito/calcularEnvioPara: {cotizacion[{id, description, plazoEntrega, plazoEntregaNumero, total}], datosBulto}. */
export function leerCotizacionDelCarrito(json: unknown): { opciones: OpcionDeEnvioNb[]; paquete: PaqueteNb | null } {
  const raiz = esObjeto(json) && esObjeto(json.data) ? json.data : json;
  const opciones = lista(raiz, ["cotizacion", "quotes"]).flatMap((c) => {
    const id = numeroONulo(c.id ?? c.carrierId);
    if (id === null) return [];
    return [
      {
        id,
        nombre: texto(c.description ?? c.carrierName) ?? `Envío ${id}`,
        costo: numeroONulo(c.total),
        dias: numeroONulo(c.plazoEntregaNumero ?? c.deliveryDays),
        estimado: texto(c.plazoEntrega ?? c.deliveryEstimate),
        dropshipping: typeof c.dropshippingEnabled === "boolean" ? c.dropshippingEnabled : null,
      },
    ];
  });
  const r = esObjeto(raiz) ? raiz : {};
  return { opciones, paquete: paqueteDe(r.datosBulto ?? r.package) };
}

const esEntregar = (o: OpcionDeEnvioNb): boolean => /\bentregar\b/i.test(o.nombre);

export interface EnviosParaElegir {
  /** Los que se pueden elegir para la compra con dropshipping. */
  elegibles: OpcionDeEnvioNb[];
  /** Los que New Bytes cotizó sin marcarlos como habilitados para dropshipping: se muestran, no se eligen. */
  sinDropshipping: OpcionDeEnvioNb[];
  /** Por qué no se puede elegir Entregar; null si se puede o si New Bytes no cotizó ningún envío. */
  notaDeEntregar: string | null;
}

/**
 * Reparte la cotización de dropshipping. Si New Bytes dice qué envíos tienen dropshipping, se eligen solo esos y los
 * demás quedan a la vista; si no lo dice de ninguno, se pueden elegir todos. El envío de los productos de New Bytes se
 * cobra con la tarifa de Entregar (Configuración › Envíos): cuando Entregar no se puede elegir, se dice por qué.
 */
export function enviosParaElegir(opciones: OpcionDeEnvioNb[]): EnviosParaElegir {
  const conDato = opciones.some((o) => o.dropshipping !== null);
  const elegibles = conDato ? opciones.filter((o) => o.dropshipping === true) : opciones;
  const sinDropshipping = conDato ? opciones.filter((o) => o.dropshipping !== true) : [];
  let notaDeEntregar: string | null = null;
  if (opciones.length > 0 && !elegibles.some(esEntregar)) {
    notaDeEntregar = sinDropshipping.some(esEntregar)
      ? "New Bytes cotizó Entregar para este envío, pero no lo marca como habilitado para dropshipping."
      : "New Bytes no cotizó Entregar para este código postal y estos productos.";
  }
  return { elegibles, sinDropshipping, notaDeEntregar };
}

/**
 * Los transportes con los que New Bytes le manda a un cliente de Teqo: Entregar y Andreani, a domicilio. New Bytes
 * cotiza también moto, camioneta, OCA y medios que no son un envío a domicilio (retiro, unido a otro envío): sobre
 * esos no se cobra nunca. Se reconocen por el nombre o, si la respuesta viene sin nombre, por el número que les da
 * New Bytes en su documentación (4065 Andreani, 4069 Entregar).
 */
const TRANSPORTES_DE_TEQO = /\b(entregar|andreani)\b/i;
const IDS_DE_LOS_TRANSPORTES_DE_TEQO: ReadonlySet<number> = new Set([4065, 4069]);
const NO_ES_A_DOMICILIO = /\b(retiro|retira|sucursal|punto)\b/i;
const esTransporteDeTeqo = (o: OpcionDeEnvioNb): boolean =>
  (TRANSPORTES_DE_TEQO.test(o.nombre) || IDS_DE_LOS_TRANSPORTES_DE_TEQO.has(o.id)) && !NO_ES_A_DOMICILIO.test(o.nombre);

export type EnvioConPrecio = OpcionDeEnvioNb & { costo: number };

/**
 * El envío que paga el comprador por lo que despacha New Bytes: el más barato entre Entregar y Andreani a domicilio,
 * de los que se pueden elegir con dropshipping. Es el mismo que después se elige al pedirle la compra a New Bytes.
 * Nulo si New Bytes no ofrece ninguno de los dos con precio: a ese destino no hay envío.
 */
export function envioParaCobrar(opciones: OpcionDeEnvioNb[]): EnvioConPrecio | null {
  return enviosParaElegir(opciones)
    .elegibles.filter((o): o is EnvioConPrecio => o.costo !== null && o.costo > 0 && esTransporteDeTeqo(o))
    .reduce<EnvioConPrecio | null>((mejor, o) => (mejor === null || o.costo < mejor.costo ? o : mejor), null);
}

/** GET /carrito/mediosDePago: [{payMethodId, description, interest}]. */
export function leerMediosDePago(json: unknown): MedioDePagoNb[] {
  return lista(json, ["data", "mediosDePago", "payMethods", "items", "result"]).flatMap((m) => {
    const id = numeroONulo(m.payMethodId ?? m.id);
    if (id === null) return [];
    return [{ id, nombre: texto(m.description ?? m.descripcion ?? m.name) ?? `Medio ${id}`, interes: numeroONulo(m.interest ?? m.interes) ?? 0, soloRetiro: id === MEDIO_SOLO_RETIRO }];
  });
}

/** GET /provinces. La forma de la respuesta no está documentada: se aceptan id/provinceId y name/description/nombre. */
export function leerProvincias(json: unknown): ProvinciaNb[] {
  return lista(json, ["data", "provinces", "provincias", "items", "result"]).flatMap((p) => {
    const id = numeroONulo(p.id ?? p.provinceId ?? p.idProvincia);
    const nombre = texto(p.name ?? p.description ?? p.descripcion ?? p.nombre ?? p.provincia);
    return id === null || !nombre ? [] : [{ id, nombre }];
  });
}

const normalizarProvincia = (nombre: string): string =>
  nombre
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[.,]/g, " ")
    .replace(/\b(provincia|pcia|prov)\b( de)?/g, " ")
    .replace(/\s+/g, " ")
    .trim();

const CAPITAL = ["caba", "capital federal", "ciudad autonoma de buenos aires", "ciudad de buenos aires", "c a b a", "cap fed", "capital"];

/** La provincia de New Bytes que corresponde a la que cargó el comprador, o null. */
export function provinciaQueCoincide(provincias: ProvinciaNb[], nombre: string | null | undefined): ProvinciaNb | null {
  if (!nombre?.trim()) return null;
  const buscada = normalizarProvincia(nombre);
  const conNombre = provincias.map((p) => ({ p, n: normalizarProvincia(p.nombre) }));
  const exacta = conNombre.find((x) => x.n === buscada);
  if (exacta) return exacta.p;
  if (CAPITAL.includes(buscada)) return conNombre.find((x) => CAPITAL.includes(x.n))?.p ?? null;
  // "Buenos Aires" no tiene que caer en la capital ni al revés.
  if (buscada === "buenos aires" || buscada === "bs as") return conNombre.find((x) => x.n === "buenos aires" || x.n === "bs as")?.p ?? null;
  return conNombre.find((x) => !CAPITAL.includes(x.n) && (x.n.includes(buscada) || buscada.includes(x.n)))?.p ?? null;
}

export interface DireccionDelPedido {
  calle?: string | null;
  numero?: string | null;
  piso?: string | null;
  localidad?: string | null;
  provincia?: string | null;
  codigo_postal?: string | null;
  referencias?: string | null;
  opcion?: string | null;
}

export interface DireccionParaNewBytes {
  direccion: string;
  telefono: string;
  codigoPostal: string;
  localidad: string;
  provincia: string;
}

/** La dirección del pedido como la pide New Bytes, o la lista de lo que falta. */
export function direccionParaNewBytes(d: DireccionDelPedido | null | undefined, telefono: string | null | undefined): { direccion: DireccionParaNewBytes } | { faltan: string[] } {
  const faltan: string[] = [];
  const calle = d?.calle?.trim();
  const numero = d?.numero?.trim();
  const cp = d?.codigo_postal?.trim();
  const localidad = d?.localidad?.trim();
  const provincia = d?.provincia?.trim();
  const tel = (telefono ?? "").replace(/\D/g, "");
  if (!calle || !numero) faltan.push("calle y número");
  if (!cp || !/^\d{4}$/.test(cp)) faltan.push("código postal");
  if (!localidad) faltan.push("localidad");
  if (!provincia) faltan.push("provincia");
  if (tel.length < 8) faltan.push("teléfono");
  if (faltan.length) return { faltan };
  const piso = d?.piso?.trim();
  return {
    direccion: {
      direccion: `${calle} ${numero}${piso ? `, ${piso}` : ""}`.slice(0, 120),
      telefono: tel.slice(0, 20),
      codigoPostal: cp as string,
      localidad: localidad as string,
      provincia: provincia as string,
    },
  };
}

// ── Consultas ──

async function json(respuesta: Response): Promise<unknown> {
  const crudo = await respuesta.text();
  try {
    return crudo ? JSON.parse(crudo) : null;
  } catch {
    return crudo;
  }
}

function detalle(cuerpo: unknown): string {
  if (typeof cuerpo === "string") return cuerpo.slice(0, 200);
  if (esObjeto(cuerpo)) {
    const mensaje = texto(cuerpo.msg ?? cuerpo.message ?? cuerpo.error ?? cuerpo.mensaje);
    if (mensaje) return mensaje.slice(0, 200);
  }
  return "";
}

async function exigir(respuesta: Response, paso: string): Promise<unknown> {
  const cuerpo = await json(respuesta);
  if (!respuesta.ok) {
    const extra = detalle(cuerpo);
    throw new ErrorDeNewBytes(`New Bytes respondió ${respuesta.status} al ${paso}${extra ? `: ${extra}` : "."}`, paso);
  }
  return cuerpo;
}

export class ErrorDeNewBytes extends Error {
  constructor(
    mensaje: string,
    readonly paso: string,
  ) {
    super(mensaje);
  }
}

/** Un GET con cuerpo JSON (lo pide la cotización de dropshipping); fetch no lo permite. */
function pedirConCuerpo(metodo: "GET" | "POST", url: string, token: string, cuerpo: unknown, espera: number): Promise<{ status: number; cuerpo: unknown }> {
  return new Promise((resolver, rechazar) => {
    const datos = Buffer.from(JSON.stringify(cuerpo));
    const pedido = request(
      url,
      { method: metodo, headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json", "Content-Length": datos.length }, timeout: espera },
      (respuesta) => {
        const partes: Buffer[] = [];
        respuesta.on("data", (parte: Buffer) => partes.push(parte));
        respuesta.on("end", () => {
          const crudo = Buffer.concat(partes).toString("utf8");
          let leido: unknown = crudo;
          try {
            leido = crudo ? JSON.parse(crudo) : null;
          } catch {
            /* queda el texto */
          }
          resolver({ status: respuesta.statusCode ?? 0, cuerpo: leido });
        });
      },
    );
    pedido.on("timeout", () => pedido.destroy(new Error("New Bytes no respondió a tiempo la cotización del envío.")));
    pedido.on("error", rechazar);
    pedido.end(datos);
  });
}

export interface ItemParaNewBytes {
  productId: number;
  cantidad: number;
}

/**
 * Los envíos con dropshipping que ofrece New Bytes para esos productos a ese código postal. No toca la cuenta.
 * `espera` es cuánto se aguarda la respuesta: la compra pública espera menos que el panel.
 */
export async function cotizarDropshipping(base: string, items: ItemParaNewBytes[], codigoPostal: string, espera: number = ESPERA_MS) {
  const url = `${base}/dropshipping/shippingQuote?postalCode=${encodeURIComponent(codigoPostal)}`;
  const cuerpo = { items: items.map((i) => ({ itemId: i.productId, quantity: i.cantidad })) };
  const intentar = async (metodo: "GET" | "POST") => {
    let r = await pedirConCuerpo(metodo, url, await tokenDeNewBytes(base), cuerpo, espera);
    if (r.status === 401) {
      olvidarTokenDeNewBytes();
      r = await pedirConCuerpo(metodo, url, await tokenDeNewBytes(base), cuerpo, espera);
    }
    return r;
  };
  // La documentación dice GET, pero en producción GET da 404: la ruta real es POST. Si POST no existe (404/405), GET.
  let r = await intentar("POST");
  if (r.status === 404 || r.status === 405) r = await intentar("GET");
  if (r.status < 200 || r.status >= 300) {
    const extra = detalle(r.cuerpo);
    throw new ErrorDeNewBytes(`New Bytes respondió ${r.status} al cotizar el envío${extra ? `: ${extra}` : "."}`, "cotizar");
  }
  return leerCotizacionDropshipping(r.cuerpo);
}

export async function mediosDePagoDeNewBytes(base: string): Promise<MedioDePagoNb[]> {
  return leerMediosDePago(await exigir(await pedirANewBytes("/carrito/mediosDePago", { base, espera: ESPERA_MS }), "leer los medios de pago"));
}

export interface CompraParaNewBytes {
  base: string;
  items: ItemParaNewBytes[];
  direccion: DireccionParaNewBytes;
  comprador: { nombre: string; email: string };
  medioDePagoId: number;
  envioId: number;
  nota: string;
}

export interface CompraHecha {
  /** Lo que devolvió /carrito/process, tal cual (New Bytes no documenta la forma). */
  respuesta: unknown;
  envio: OpcionDeEnvioNb;
  direccionId: number;
}

/**
 * Hace la compra. Si falla antes de procesar, borra la dirección que cargó. Después de procesar la deja: New Bytes
 * no dice si el pedido la sigue usando para entregar.
 */
export async function comprarConDropshipping(compra: CompraParaNewBytes): Promise<CompraHecha> {
  const { base } = compra;
  if (compra.medioDePagoId === MEDIO_SOLO_RETIRO) throw new ErrorDeNewBytes("Ese medio de pago es solo para retirar en New Bytes.", "validar");
  if (compra.items.length === 0) throw new ErrorDeNewBytes("No hay productos para pedir.", "validar");

  const provincias = leerProvincias(await exigir(await pedirANewBytes("/provinces", { base, espera: ESPERA_MS }), "leer las provincias"));
  const provincia = provinciaQueCoincide(provincias, compra.direccion.provincia);
  if (!provincia) throw new ErrorDeNewBytes(`New Bytes no tiene la provincia "${compra.direccion.provincia}". Cargá el pedido a mano.`, "provincia");

  await exigir(await pedirANewBytes("/carrito/new", { base, metodo: "POST", espera: ESPERA_MS }), "crear el carrito");
  await exigir(
    await pedirANewBytes("/carrito/item", { base, metodo: "POST", espera: ESPERA_MS, cuerpo: compra.items.map((i) => ({ productId: i.productId, amount: i.cantidad, type: 0 })) }),
    "agregar los productos",
  );
  const alta = await exigir(
    await pedirANewBytes("/miCuenta/shippingAddress", {
      base,
      metodo: "POST",
      espera: ESPERA_MS,
      cuerpo: {
        direccion: compra.direccion.direccion,
        telefono: compra.direccion.telefono,
        codigoPostal: compra.direccion.codigoPostal,
        predeterminado: false,
        provinceId: provincia.id,
        placeString: compra.direccion.localidad,
      },
    }),
    "cargar la dirección",
  );
  const direccionId = numeroONulo(esObjeto(alta) ? (alta.addressId ?? alta.idDirCli ?? alta.id) : null);
  if (direccionId === null) throw new ErrorDeNewBytes("New Bytes no devolvió el número de la dirección cargada.", "cargar la dirección");

  let procesada = false;
  try {
    const cotizacion = leerCotizacionDelCarrito(
      await exigir(
        await pedirANewBytes(`/carrito/calcularEnvioPara/${encodeURIComponent(compra.direccion.codigoPostal)}/${direccionId}`, { base, espera: ESPERA_MS }),
        "calcular el envío",
      ),
    );
    const envio = cotizacion.opciones.find((o) => o.id === compra.envioId);
    if (!envio) throw new ErrorDeNewBytes("New Bytes ya no ofrece el envío elegido para esa dirección. Volvé a preparar la compra.", "calcular el envío");
    if (!cotizacion.paquete) throw new ErrorDeNewBytes("New Bytes no devolvió los datos del bulto.", "calcular el envío");

    procesada = true; // desde acá, ante cualquier error, la compra pudo haber salido
    const respuesta = await exigir(
      await pedirANewBytes("/carrito/process", {
        base,
        metodo: "POST",
        espera: ESPERA_COMPRA_MS,
        cuerpo: {
          note: compra.nota.slice(0, 200),
          medioDePagoId: compra.medioDePagoId,
          codigoPostalFavorito: compra.direccion.codigoPostal,
          mediodeEnvioId: compra.envioId,
          idDirCli: String(direccionId),
          datosBultos: cotizacion.paquete,
          dropShipping: true,
          dpPayload: { clientName: compra.comprador.nombre.slice(0, 120), clientEmail: compra.comprador.email },
        },
      }),
      "procesar la compra",
    );
    return { respuesta, envio, direccionId };
  } catch (e) {
    if (procesada && !(e instanceof ErrorDeNewBytes)) {
      // Un corte o una demora en /carrito/process: la compra pudo haber salido igual.
      throw new ErrorDeNewBytes(`No sabemos si New Bytes tomó la compra (${e instanceof Error ? e.message : "sin respuesta"}). Revisala en nb.com.ar antes de repetirla.`, "procesar la compra");
    }
    throw e;
  } finally {
    if (!procesada) {
      await pedirANewBytes(`/miCuenta/shippingAddress/${direccionId}`, { base, metodo: "DELETE", espera: ESPERA_MS }).catch(() => undefined);
    }
  }
}
