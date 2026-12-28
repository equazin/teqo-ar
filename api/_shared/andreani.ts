/**
 * Cliente de la API de Andreani para seguir los envíos que Teqo despacha directo con Andreani y carga a mano en el
 * panel (documentación: https://developers.andreani.com/document, planillas "Trazas de un Envío v3" y "Maestro de
 * Eventos y Estados").
 *
 * - Login: GET {base}/login con Basic (usuario y contraseña de la API, que se generan en andreani.com › Integraciones).
 *   Devuelve un token que dura 24 horas, en el header `x-authorization-token` (algunas versiones también en el cuerpo).
 * - Estado actual: GET {base}/v3/envios/{numero} → { numeroDeTracking, ciclo, estado, fechaEstado, ... }.
 * - Movimientos: GET {base}/v3/envios/{numero}/trazas → { eventos: [{ Fecha, Ciclo, Evento, Motivo, Submotivo, Estado,
 *   Sucursal, SucursalId, Comentario }] }.
 *
 * Variables de entorno: ANDREANI_USUARIO y ANDREANI_CLAVE (sin las dos, el seguimiento queda apagado) y ANDREANI_API_URL
 * (opcional: producción por defecto; https://apisqa.andreani.com es la de prueba).
 *
 * Ojo con "EnvioEntregado": Andreani usa el mismo evento cuando un envío que no se pudo entregar vuelve al remitente.
 * Solo cuenta como entrega al comprador si pasó en un ciclo de ida (Distribution, Directo, Resend o Reenvio).
 */

const BASE_DE_PRODUCCION = "https://apis.andreani.com";
const ESPERA_MS = 10_000;
/** El token dura 24 horas; se renueva antes, por las dudas. */
const VIDA_DEL_TOKEN_MS = 20 * 60 * 60 * 1000;
/** Si Andreani rechaza el usuario y la contraseña, no se insiste hasta pasado este tiempo (que no bloqueen el usuario). */
const PAUSA_TRAS_RECHAZO_MS = 30 * 60 * 1000;
const MAXIMO_DE_MOVIMIENTOS = 40;

export const ENLACE_PUBLICO = "https://www.andreani.com/envio/";

export function hayCredencialesDeAndreani(): boolean {
  return Boolean(process.env.ANDREANI_USUARIO?.trim() && process.env.ANDREANI_CLAVE?.trim());
}

function base(): string {
  const url = process.env.ANDREANI_API_URL?.trim() || BASE_DE_PRODUCCION;
  return url.replace(/\/+$/, "");
}

/** Andreani rechazó el usuario y la contraseña de la API: no tiene sentido seguir con las demás compras. */
export class ErrorDeCredencialesDeAndreani extends Error {}

// ── Números y enlaces ───────────────────────────────────────────────────────

/**
 * El número de Andreani de lo que se cargó como seguimiento: el número solo (con o sin espacios o guiones) o el link
 * de la página de Andreani (https://www.andreani.com/envio/<numero>, o los formatos viejos con informacionEnvio o
 * numeroAndreani). Devuelve null si no parece un número de Andreani.
 */
export function numeroDeAndreani(texto: string | null | undefined): string | null {
  const limpio = (texto ?? "").trim();
  if (!limpio || limpio.length > 200) return null;
  const enLink =
    /andreani\.com\/[^\s]*?envio\/([A-Za-z0-9]+)/i.exec(limpio) ??
    /informacionEnvio\/([A-Za-z0-9]+)/i.exec(limpio) ??
    /numeroAndreani=([A-Za-z0-9]+)/i.exec(limpio);
  const candidato = enLink ? enLink[1] : limpio.replace(/[\s-]/g, "");
  return /^[A-Za-z]?\d{8,20}$/.test(candidato) ? candidato.toUpperCase() : null;
}

export const enlaceDeAndreani = (numero: string): string => `${ENLACE_PUBLICO}${encodeURIComponent(numero)}`;

export const ENLACE_DE_ENTREGAR = "https://app.entregarweb.com/tracking/";

/**
 * El código de Entregar de lo que se cargó como seguimiento: el código solo (por ejemplo E001406393, con o sin
 * espacios o guiones) o el link de su página de seguimiento (https://app.entregarweb.com/tracking/<codigo>).
 * Devuelve null si no parece un código.
 */
export function numeroDeEntregar(texto: string | null | undefined): string | null {
  const limpio = (texto ?? "").trim();
  if (!limpio || limpio.length > 200) return null;
  const enLink = /entregarweb\.com\/[^\s]*?tracking\/([A-Za-z0-9]+)/i.exec(limpio);
  const candidato = enLink ? enLink[1] : limpio.replace(/[\s-]/g, "");
  return /^[A-Za-z]{0,3}\d{4,20}$/.test(candidato) ? candidato.toUpperCase() : null;
}

export const enlaceDeEntregar = (numero: string): string => `${ENLACE_DE_ENTREGAR}${encodeURIComponent(numero)}`;

/** Los transportes cargados a mano que tienen página de seguimiento: cómo se lee el número y cómo se arma el link. */
const SEGUIMIENTO_CON_LINK: Record<string, { numero: (texto: string | null | undefined) => string | null; enlace: (numero: string) => string }> = {
  andreani: { numero: numeroDeAndreani, enlace: enlaceDeAndreani },
  entregar: { numero: numeroDeEntregar, enlace: enlaceDeEntregar },
};

const numeroSegun = (proveedor: string, texto: string | null | undefined): string | null =>
  SEGUIMIENTO_CON_LINK[proveedor]?.numero(texto) ?? null;

const NOMBRE_DEL_TRANSPORTE: Record<string, string> = { andreani: "Andreani", oca: "OCA", entregar: "Entregar" };

export const SEGUIMIENTO_EN_BLANCO = {
  envio_estado: null,
  envio_estado_en: null,
  envio_movimientos: null,
  envio_consultado_en: null,
  envio_consulta_error: null,
} as const;

interface EnvioGuardado {
  shipping_provider?: string | null;
  tracking_number?: string | null;
}

/**
 * Lo que se suma a un cambio del panel cuando se carga a mano el transporte o el seguimiento de una compra de la tienda:
 * - Andreani y Entregar: el seguimiento queda como número (si se pegó el link, se saca de ahí), el link va a
 *   envio_seguimiento_url (el botón "Seguir el envío" de los mails y de la página de la compra) y el transporte se
 *   llama Andreani o Entregar.
 * - OCA: el transporte se llama OCA, sin link. Otro y logística propia: sin link; el transporte cotizado queda como
 *   estaba, salvo que antes se haya cargado Andreani, OCA o Entregar (ese nombre se borra).
 * - Si cambió el transporte o el número, se borra lo último que se supo del envío: lo vuelve a llenar la consulta.
 * Sin transporte ni seguimiento en el cambio, no suma nada.
 */
export function datosDelEnvioCargadoAMano(cambios: EnvioGuardado, guardado: EnvioGuardado): Record<string, unknown> {
  if (cambios.shipping_provider === undefined && cambios.tracking_number === undefined) return {};
  const proveedor = (cambios.shipping_provider ?? guardado.shipping_provider ?? "").trim().toLowerCase();
  if (!["andreani", "oca", "entregar", "otro", "propio"].includes(proveedor)) return {};

  const seguimiento = cambios.tracking_number !== undefined ? cambios.tracking_number : guardado.tracking_number;
  const numero = numeroSegun(proveedor, seguimiento);
  const proveedorGuardado = (guardado.shipping_provider ?? "").trim().toLowerCase();
  const numeroGuardado = numeroSegun(proveedorGuardado, guardado.tracking_number);
  const cambioElEnvio = proveedorGuardado !== proveedor || numero !== numeroGuardado;
  // De Andreani, OCA o Entregar a otro o logística propia: el nombre que se puso ya no corresponde.
  const transporte = NOMBRE_DEL_TRANSPORTE[proveedor] ?? (NOMBRE_DEL_TRANSPORTE[proveedorGuardado] ? null : undefined);

  return {
    ...(transporte !== undefined ? { shipping_transport: transporte } : {}),
    ...(numero ? { tracking_number: numero } : {}),
    envio_seguimiento_url: numero ? SEGUIMIENTO_CON_LINK[proveedor].enlace(numero) : null,
    ...(cambioElEnvio ? SEGUIMIENTO_EN_BLANCO : {}),
  };
}

// ── Acceso a la API ─────────────────────────────────────────────────────────

let tokenEnMemoria: { valor: string; vence: number } | null = null;
let loginEnCurso: Promise<string> | null = null;
let loginRechazado: { hasta: number; mensaje: string } | null = null;

/** Lo que le queda a una consulta: nunca más que ESPERA_MS ni más allá de `limite` (el tope de la función). */
function senal(limite?: number): AbortSignal {
  const queda = limite === undefined ? ESPERA_MS : Math.min(ESPERA_MS, limite - Date.now());
  return AbortSignal.timeout(Math.max(queda, 1_000));
}

/** El token de la API. Si dos consultas lo piden a la vez, comparten el mismo login. */
async function token(renovar: boolean, limite?: number): Promise<string> {
  if (loginRechazado && loginRechazado.hasta > Date.now()) throw new ErrorDeCredencialesDeAndreani(loginRechazado.mensaje);
  if (!renovar && tokenEnMemoria && tokenEnMemoria.vence > Date.now()) return tokenEnMemoria.valor;
  if (loginEnCurso) return loginEnCurso;
  loginEnCurso = pedirToken(limite).finally(() => {
    loginEnCurso = null;
  });
  return loginEnCurso;
}

async function pedirToken(limite?: number): Promise<string> {
  const usuario = process.env.ANDREANI_USUARIO?.trim();
  const clave = process.env.ANDREANI_CLAVE?.trim();
  if (!usuario || !clave) throw new ErrorDeCredencialesDeAndreani("Faltan ANDREANI_USUARIO y ANDREANI_CLAVE en las variables de entorno.");

  const respuesta = await fetch(`${base()}/login`, {
    method: "GET",
    headers: { Authorization: `Basic ${Buffer.from(`${usuario}:${clave}`).toString("base64")}`, Accept: "application/json" },
    signal: senal(limite),
  });
  if (!respuesta.ok) {
    tokenEnMemoria = null;
    if (respuesta.status === 401 || respuesta.status === 403) {
      const mensaje = `Andreani rechazó el usuario y la contraseña de la API (${respuesta.status}). Revisá ANDREANI_USUARIO y ANDREANI_CLAVE.`;
      loginRechazado = { hasta: Date.now() + PAUSA_TRAS_RECHAZO_MS, mensaje };
      throw new ErrorDeCredencialesDeAndreani(mensaje);
    }
    throw new Error(`El login de Andreani respondió ${respuesta.status}.`);
  }
  loginRechazado = null;
  let valor = respuesta.headers.get("x-authorization-token")?.trim() ?? "";
  if (!valor) {
    const cuerpo = (await respuesta.json().catch(() => null)) as { token?: string } | null;
    valor = typeof cuerpo?.token === "string" ? cuerpo.token.trim() : "";
  }
  if (!valor) throw new Error("El login de Andreani no devolvió el token.");
  tokenEnMemoria = { valor, vence: Date.now() + VIDA_DEL_TOKEN_MS };
  return valor;
}

/** GET a la API con el token. Devuelve null si Andreani no conoce el envío (404). Ante un 401 renueva el token una vez. */
async function pedirJson<T>(ruta: string, limite?: number): Promise<T | null> {
  for (let intento = 0; intento < 2; intento++) {
    const respuesta = await fetch(`${base()}${ruta}`, {
      method: "GET",
      headers: { "x-authorization-token": await token(intento > 0, limite), Accept: "application/json" },
      signal: senal(limite),
    });
    if (respuesta.status === 404) return null;
    if (respuesta.status === 401 && intento === 0) continue;
    if (!respuesta.ok) {
      const texto = (await respuesta.text().catch(() => "")).replace(/\s+/g, " ").trim();
      throw new Error(`Andreani respondió ${respuesta.status}${texto && texto.startsWith("{") ? `: ${texto.slice(0, 200)}` : ""}`);
    }
    const texto = await respuesta.text();
    if (!texto.trim()) return null;
    try {
      return JSON.parse(texto) as T;
    } catch {
      throw new Error(`Andreani respondió algo que no se puede leer (${respuesta.status}). Puede estar en mantenimiento.`);
    }
  }
  throw new Error("Andreani no aceptó el token de la API.");
}

// ── Lectura de los datos ────────────────────────────────────────────────────

type Crudo = Record<string, unknown>;

/** Lee un campo sin distinguir mayúsculas: la API manda "Fecha" en las trazas y "fechaEstado" en el envío. */
function campo(objeto: Crudo | null | undefined, ...nombres: string[]): string | null {
  if (!objeto) return null;
  for (const nombre of nombres) {
    const clave = Object.keys(objeto).find((k) => k.toLowerCase() === nombre.toLowerCase());
    const valor = clave ? objeto[clave] : undefined;
    if (typeof valor === "string" && valor.trim()) return valor.trim();
    if (typeof valor === "number") return String(valor);
  }
  return null;
}

/** Las fechas de Andreani vienen sin zona (hora de Argentina) y a veces con siete decimales. */
export function fechaDeAndreani(texto: string | null): string | null {
  if (!texto) return null;
  let limpio = texto.trim().replace(" ", "T").replace(/(\.\d{3})\d+/, "$1");
  if (!/(Z|[+-]\d{2}:?\d{2})$/i.test(limpio)) limpio += "-03:00";
  const fecha = new Date(limpio);
  return Number.isNaN(fecha.getTime()) ? null : fecha.toISOString();
}

/** Sin acentos, sin espacios ni signos y en minúscula: "Logística Inversa" → "logisticainversa". */
const comparable = (texto: string | null | undefined): string =>
  (texto ?? "")
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/[^a-z]/g, "");

const conjunto = (...nombres: string[]) => new Set(nombres.map(comparable));

const CICLOS_DE_IDA = conjunto("Distribution", "Directo", "Resend", "Reenvio");
const CICLOS_DE_VUELTA = conjunto("Drop", "Devolucion", "Logistica Inversa", "Rescate", "Siniestro");
/** Eventos que dicen que el envío no llega al comprador y empieza a volver. */
const EVENTOS_DE_VUELTA = conjunto("EnvioNoEntregado", "SolicitudDeRescate", "Rescate", "Siniestro", "Destruccion", "PedidoDeDestruccion");
/** Trámites que pasan después de la entrega (remito, rendición, constancia): no cambian dónde está el envío. */
const EVENTOS_ADMINISTRATIVOS = conjunto(
  "RemitoDigitalizado",
  "ConstanciaElectronica",
  "EnvioEnInformeDeRendicion",
  "InicioCicloDeRendicion",
  "EnvioRendido",
  "Impresion",
  "CierreDeEntidad",
);

const esCicloDeIda = (ciclo: string | null) => CICLOS_DE_IDA.has(comparable(ciclo));
const esCicloDeVuelta = (ciclo: string | null) => CICLOS_DE_VUELTA.has(comparable(ciclo));

export interface MovimientoDeAndreani {
  fecha: string | null;
  ciclo: string | null;
  evento: string | null;
  estado: string | null;
  motivo: string | null;
  submotivo: string | null;
  sucursal: string | null;
  comentario: string | null;
  /** El movimiento en palabras, para el panel. */
  texto: string;
}

/** Los eventos más comunes, en palabras de todos los días. Los demás usan el estado que manda Andreani. */
const EVENTO_EN_PALABRAS: Record<string, string> = Object.fromEntries(
  Object.entries({
    OrdenDeEnvioSolicitada: "Pendiente de ingreso a Andreani",
    OrdenDeEnvioCreada: "Pendiente de ingreso a Andreani",
    AltaRemota: "Pendiente de ingreso a Andreani",
    Admision: "Ingresó a Andreani",
    AltaAutomatica: "Ingresó a Andreani",
    AltaManual: "Ingresó a Andreani",
    EnvioConsolidado: "En viaje",
    EnvioDespachado: "En viaje",
    ExpedicionHojaDeRutaCabecera: "En viaje",
    ExpedicionHojaDeRutaDeViaje: "En viaje",
    RecepcionEnSucursalDestino: "Llegó a la sucursal de destino",
    Distribucion: "Salió a distribución",
    Visita: "Visita al domicilio",
    ComienzoCustodiaEnSucursal: "Espera en la sucursal para que lo retiren",
    AsignacionACaja: "Espera en la sucursal para que lo retiren",
    IncorporarMarcaDeCustodia: "Espera en la sucursal para que lo retiren",
    FinCustodiaEnSucursal: "Terminó la espera en la sucursal",
    EnvioEntregado: "Entregado",
    EnvioNoEntregado: "No se pudo entregar: vuelve al remitente",
    CambioDeDestino: "Cambio de destino",
    NuevaFechaDeEntregaPactada: "Nueva fecha de entrega acordada",
    NuevaFechaDeEntregaRepactada: "Nueva fecha de entrega acordada",
    SolicitudDeRescate: "Rescate pedido: vuelve al remitente",
    Siniestro: "Siniestro informado por Andreani",
    EnvioAnulado: "Envío anulado",
  }).map(([evento, texto]) => [comparable(evento), texto]),
);

function textoDelMovimiento(m: Omit<MovimientoDeAndreani, "texto">): string {
  const evento = comparable(m.evento);
  const entregaDeVuelta = evento === comparable("EnvioEntregado") && esCicloDeVuelta(m.ciclo);
  const principal = entregaDeVuelta
    ? "Devuelto al remitente"
    : (EVENTO_EN_PALABRAS[evento] ?? m.estado ?? (m.evento ? m.evento.replace(/([a-z])([A-Z])/g, "$1 $2") : "Movimiento"));
  // En una devolución, "Entregado en domicilio" habla del remitente: no se repite.
  const detalle = entregaDeVuelta
    ? []
    : [...new Set([m.motivo, m.submotivo].filter((t): t is string => Boolean(t) && comparable(t) !== comparable(principal)))];
  return [principal, ...detalle, ...(m.sucursal ? [`Sucursal ${m.sucursal}`] : [])].join(" · ");
}

function movimientoDe(crudo: Crudo): MovimientoDeAndreani {
  const datos = {
    fecha: fechaDeAndreani(campo(crudo, "Fecha", "FechaEstado")),
    ciclo: campo(crudo, "Ciclo"),
    evento: campo(crudo, "Evento"),
    estado: campo(crudo, "Estado"),
    motivo: campo(crudo, "Motivo"),
    submotivo: campo(crudo, "Submotivo", "SubMotivo"),
    sucursal: campo(crudo, "Sucursal"),
    comentario: campo(crudo, "Comentario"),
  };
  return { ...datos, texto: textoDelMovimiento(datos) };
}

const esEntrega = (m: MovimientoDeAndreani): boolean =>
  comparable(m.evento) === comparable("EnvioEntregado") || (!m.evento && comparable(m.estado) === "entregado");

const esAdministrativo = (m: MovimientoDeAndreani): boolean =>
  EVENTOS_ADMINISTRATIVOS.has(comparable(m.evento)) || comparable(m.ciclo).includes("rendicion");

export interface SeguimientoDeAndreani {
  numero: string;
  /** Andreani conoce el envío (al menos una de las dos consultas no dio 404). */
  encontrado: boolean;
  /** Dónde está el envío, en palabras (o "Todavía sin movimientos en Andreani"). */
  estado: string;
  estadoEn: string | null;
  /** Se entregó al comprador: un "EnvioEntregado" en un ciclo de ida. */
  entregado: boolean;
  entregadoEn: string | null;
  /** El envío está volviendo (o volvió) al remitente: no se pudo entregar, rescate o siniestro. */
  devolucion: boolean;
  /** Del más viejo al más nuevo, hasta los últimos 40. */
  movimientos: MovimientoDeAndreani[];
}

/**
 * Arma el seguimiento con lo que devolvió Andreani. No llama a nada: se puede razonar sola.
 * `envio` es la respuesta de /v3/envios/{n} y `eventos`, la lista de /v3/envios/{n}/trazas (cualquiera puede faltar).
 */
export function resumirSeguimiento(numero: string, envio: Crudo | null, eventos: Crudo[], encontrado = true): SeguimientoDeAndreani {
  const movimientos = eventos
    .map(movimientoDe)
    .map((m, i) => ({ m, i }))
    .sort((a, b) => (a.m.fecha ?? "").localeCompare(b.m.fecha ?? "") || a.i - b.i)
    .map(({ m }) => m);
  // Lo que dice dónde está el envío, sin los trámites posteriores (remito digitalizado, rendición).
  const relevantes = movimientos.filter((m) => !esAdministrativo(m));
  const ultimo = relevantes[relevantes.length - 1];
  const cicloVigente = [...relevantes].reverse().find((m) => esCicloDeIda(m.ciclo) || esCicloDeVuelta(m.ciclo))?.ciclo ?? null;
  const huboVuelta = relevantes.some((m) => esCicloDeVuelta(m.ciclo) || EVENTOS_DE_VUELTA.has(comparable(m.evento)));

  // Una entrega sin ciclo solo cuenta si nada indica que el envío volvió.
  const entregaDeIda = [...relevantes].reverse().find((m) => esEntrega(m) && (esCicloDeIda(m.ciclo) || (!m.ciclo && !huboVuelta)));

  const estadoDelEnvio = campo(envio, "estado");
  const cicloDelEnvio = campo(envio, "ciclo");
  const fechaDelEnvio = fechaDeAndreani(campo(envio, "fechaEstado"));
  // El estado del envío solo se usa si no hay movimientos, y con la misma regla de ciclos.
  const sinMovimientos = relevantes.length === 0;
  const entregadoSegunElEnvio = sinMovimientos && comparable(estadoDelEnvio) === "entregado" && esCicloDeIda(cicloDelEnvio);

  const entregado = Boolean(entregaDeIda) || entregadoSegunElEnvio;
  const devolucion =
    !entregado &&
    (esCicloDeVuelta(cicloVigente) ||
      EVENTOS_DE_VUELTA.has(comparable(ultimo?.evento)) ||
      (sinMovimientos && esCicloDeVuelta(cicloDelEnvio)));

  let estado: string;
  let estadoEn: string | null;
  if (entregaDeIda) {
    estado = entregaDeIda.texto;
    estadoEn = entregaDeIda.fecha;
  } else if (entregadoSegunElEnvio) {
    estado = "Entregado";
    estadoEn = fechaDelEnvio;
  } else if (ultimo) {
    estado = devolucion && !/remitente/i.test(ultimo.texto) ? `Vuelve al remitente · ${ultimo.texto}` : ultimo.texto;
    estadoEn = ultimo.fecha;
  } else if (estadoDelEnvio) {
    estado = devolucion ? `Vuelve al remitente · ${estadoDelEnvio}` : estadoDelEnvio;
    estadoEn = fechaDelEnvio;
  } else {
    estado = "Todavía sin movimientos en Andreani";
    estadoEn = null;
  }

  return {
    numero,
    encontrado,
    estado,
    estadoEn,
    entregado,
    entregadoEn: entregaDeIda?.fecha ?? (entregadoSegunElEnvio ? fechaDelEnvio : null),
    devolucion,
    movimientos: movimientos.slice(-MAXIMO_DE_MOVIMIENTOS),
  };
}

/**
 * Consulta el estado y los movimientos de un envío. Un envío que Andreani todavía no conoce vuelve sin movimientos y
 * con `encontrado` en false. `limite` es el momento (Date.now()) a partir del cual no se espera más a Andreani.
 */
export async function consultarSeguimientoDeAndreani(numero: string, limite?: number): Promise<SeguimientoDeAndreani> {
  const ruta = `/v3/envios/${encodeURIComponent(numero)}`;
  const [envio, trazas] = await Promise.all([pedirJson<Crudo>(ruta, limite), pedirJson<Crudo | Crudo[]>(`${ruta}/trazas`, limite)]);
  const eventos = Array.isArray(trazas) ? trazas : trazas ? Object.entries(trazas).find(([k]) => k.toLowerCase() === "eventos")?.[1] : undefined;
  const lista = Array.isArray(eventos) ? (eventos as unknown[]) : [];
  return resumirSeguimiento(
    numero,
    envio && typeof envio === "object" && !Array.isArray(envio) ? envio : null,
    lista.filter((e): e is Crudo => Boolean(e) && typeof e === "object" && !Array.isArray(e)),
    envio !== null || trazas !== null,
  );
}
