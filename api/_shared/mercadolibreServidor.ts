/**
 * El cliente de la API de Mercado Libre (docs/plan-mercadolibre.md, 3.3 y 3.5). Etapa 1: solo lee. Lo único que
 * cambia algo del otro lado es revocar el permiso al desvincular.
 *
 * - Los dos tokens viven cifrados en mercadolibre_cuenta y se descifran solo acá. Van siempre en la cabecera o en el
 *   cuerpo, nunca en la dirección, y ningún error los lleva: lo que contesta Mercado Libre pasa por `tachar`.
 * - El token de acceso se renueva al usarlo, cuando le quedan menos de 10 minutos o cuando Mercado Libre contesta 401.
 *   El de renovación sirve una sola vez, así que se renueva por turno (mercadolibre_tomar_turno): dos pedidos a la vez
 *   nunca gastan el mismo.
 * - Se reintentan solo los 429, los 5xx y los cortes de red. Repetir otros 4xx puede hacer que Mercado Libre bloquee
 *   la aplicación. El canje y la renovación no se reintentan nunca.
 * - No salen más de dos pedidos a la vez.
 */

import { cifrar, claveDeCifrado, descifrar, ErrorDeCifrado, hayClaveDeCifrado } from "./cifrado.js";
import {
  API_URL_POR_DEFECTO,
  AUTH_URL_POR_DEFECTO,
  consultaDeCargo,
  consultaDeEnvio,
  errorDeRenovacion,
  hayQueRenovar,
  leerCargo,
  leerCategoria,
  leerEnvio,
  leerErrorDeMercadoLibre,
  leerModalidad,
  leerReputacion,
  leerSugerencias,
  leerTokens,
  leerUsuario,
  PEDIDOS_A_LA_VEZ,
  RESPUESTA_NO_JSON,
  RespuestaInesperada,
  seReintenta,
  SITIO,
  TIEMPO_DE_ESPERA_MS,
  VARIABLES_OBLIGATORIAS,
  type CargoLeido,
  type CategoriaLeida,
  type CategoriaSugerida,
  type CodigoDeError,
  type EnvioLeido,
  type FilaDeCuenta,
  type PedidoDeCotizacion,
  type ReputacionGuardada,
  type TokensLeidos,
  type TurnoDeRenovacion,
  type UsuarioLeido,
} from "./mercadolibreReglas.js";
import { getSupabaseAdmin } from "./supabaseServer.js";

/** Cuántas veces se intenta un pedido común, contando la primera. */
const INTENTOS = 3;
/** Cuánto se espera antes de cada repetición, si Mercado Libre no pide otra cosa. */
const ESPERAS_MS = [1_000, 3_000];
/** Si Mercado Libre pide esperar más que esto (Retry-After), no se repite: insistir antes es otro 429 seguro. */
const ESPERA_MAXIMA_MS = 10_000;
/** Con menos de esto por delante no se empieza otro pedido. */
const TIEMPO_MINIMO_MS = 1_000;
/** Cuánto se espera a que otro pedido termine de renovar: la renovación tarda como mucho 10 segundos. */
const ESPERA_DEL_TURNO_MS = 12_000;
const ENTRE_RELECTURAS_MS = 1_000;
/**
 * Una renovación no se empieza si al pedido le queda menos que esto: si la función se corta entre que Mercado Libre
 * entrega el par nuevo y que se guarda, ese par se pierde y hay que vincular de nuevo. Es lo peor que puede tardar:
 * los 10 segundos que se espera la respuesta, casi uno entre los intentos de guardar y lo que tarda la base.
 */
const TIEMPO_PARA_RENOVAR_MS = 13_000;
/** Guardar el par nuevo sí se repite: es lo único que no se puede perder. */
const INTENTOS_DE_GUARDAR = 3;

const esperar = (ms: number) => new Promise<void>((seguir) => setTimeout(seguir, ms));

// ── Configuración ───────────────────────────────────────────────────────────

export interface Configuracion {
  appId: string;
  clientSecret: string;
  clave: Buffer;
  apiUrl: string;
  authUrl: string;
}

const variable = (nombre: string): string => process.env[nombre]?.trim() ?? "";

/** Los nombres de las variables obligatorias que faltan. La clave de cifrado cuenta solo si sirve. */
export function variablesQueFaltan(): string[] {
  return VARIABLES_OBLIGATORIAS.filter((nombre) => (nombre === "MERCADOLIBRE_CLAVE_DE_CIFRADO" ? !hayClaveDeCifrado() : !variable(nombre)));
}

/** Tira `falta_configurar` si falta alguna. */
export function configuracion(): Configuracion {
  const faltan = variablesQueFaltan();
  if (faltan.length > 0) throw new ErrorDeMercadoLibre("falta_configurar", `Faltan ${faltan.join(", ")}.`);
  return {
    appId: variable("MERCADOLIBRE_APP_ID"),
    clientSecret: variable("MERCADOLIBRE_CLIENT_SECRET"),
    clave: claveDeCifrado(),
    apiUrl: (variable("MERCADOLIBRE_API_URL") || API_URL_POR_DEFECTO).replace(/\/+$/, ""),
    authUrl: variable("MERCADOLIBRE_AUTH_URL") || AUTH_URL_POR_DEFECTO,
  };
}

// ── El pedido ───────────────────────────────────────────────────────────────

/**
 * Lo que salió mal con Mercado Libre o con la cuenta vinculada. `codigo` es el del módulo (ERRORES); el mensaje es
 * para el registro, ya sin secretos, y nunca se le muestra a nadie.
 */
export class ErrorDeMercadoLibre extends Error {
  constructor(
    readonly codigo: CodigoDeError,
    mensaje: string,
    /** El estado HTTP. Nulo si no hubo respuesta o si el problema no es de un pedido. */
    readonly estado: number | null = null,
    /** El código de error de Mercado Libre ("invalid_grant", "forbidden"...). */
    readonly codigoDeMercadoLibre: string | null = null,
    /** Verdadero si se cortó porque se acababa el tiempo de la función, no porque Mercado Libre haya fallado. */
    readonly sinTiempo = false,
  ) {
    super(mensaje);
    this.name = "ErrorDeMercadoLibre";
  }
}

/** Deja correr hasta `maximo` tareas a la vez; las demás esperan su lugar en orden. */
class Cola {
  private enCurso = 0;
  private readonly enEspera: Array<() => void> = [];

  constructor(private readonly maximo: number) {}

  async correr<T>(tarea: () => Promise<T>): Promise<T> {
    if (this.enCurso >= this.maximo) await new Promise<void>((seguir) => this.enEspera.push(seguir));
    else this.enCurso += 1;
    try {
      return await tarea();
    } finally {
      // El lugar pasa directo a quien espera: así nunca corren más de `maximo`.
      const siguiente = this.enEspera.shift();
      if (siguiente) siguiente();
      else this.enCurso -= 1;
    }
  }
}

/** Una sola para todo el proceso: Vercel puede atender varios pedidos del panel en la misma instancia. */
const cola = new Cola(PEDIDOS_A_LA_VEZ);

interface Pedido {
  metodo?: "GET" | "POST" | "DELETE";
  /** Sin consulta: es lo que se nombra en los errores. */
  ruta: string;
  consulta?: Record<string, string>;
  token?: string;
  /** Cuerpo de formulario: así lo pide /oauth/token, y nunca como consulta. */
  formulario?: Record<string, string>;
  secretos: readonly string[];
  intentos?: number;
  /** Momento (en ms) en que este pedido tiene que haber terminado. Sin él, vale solo la espera de cada intento. */
  hasta?: number;
}

/** Cuánto esperar antes de repetir. Nulo: Mercado Libre pide más que el tope y no conviene insistir. */
function esperaAntesDeRepetir(respuesta: Response, intento: number): number | null {
  const pedida = Number(respuesta.headers.get("retry-after"));
  if (respuesta.status === 429 && Number.isFinite(pedida) && pedida > 0) return pedida * 1000 > ESPERA_MAXIMA_MS ? null : pedida * 1000;
  return ESPERAS_MS[Math.min(intento, ESPERAS_MS.length - 1)];
}

/** Pide y devuelve el cuerpo de una respuesta buena (200 a 299: /users/me puede venir con 206). */
async function pedir(apiUrl: string, p: Pedido): Promise<string> {
  const secretos = [...p.secretos, ...(p.token ? [p.token] : [])];
  const consulta = p.consulta ? `?${new URLSearchParams(p.consulta).toString()}` : "";
  const intentos = p.intentos ?? INTENTOS;
  let ultimo: ErrorDeMercadoLibre | null = null;
  let espera = 0;

  for (let intento = 0; intento < intentos; intento += 1) {
    if (intento > 0) {
      if (p.hasta !== undefined && Date.now() + espera + TIEMPO_MINIMO_MS > p.hasta) break;
      await esperar(espera);
    }
    const queda = p.hasta === undefined ? TIEMPO_DE_ESPERA_MS : p.hasta - Date.now();
    if (queda < TIEMPO_MINIMO_MS) {
      ultimo ??= new ErrorDeMercadoLibre("mercadolibre_no_responde", `No quedó tiempo para pedir ${p.ruta}.`, null, null, true);
      break;
    }
    espera = ESPERAS_MS[Math.min(intento, ESPERAS_MS.length - 1)];

    let respuesta: Response;
    let cuerpo: string;
    try {
      respuesta = await fetch(`${apiUrl}${p.ruta}${consulta}`, {
        method: p.metodo ?? "GET",
        headers: {
          Accept: "application/json",
          ...(p.formulario ? { "Content-Type": "application/x-www-form-urlencoded" } : {}),
          ...(p.token ? { Authorization: `Bearer ${p.token}` } : {}),
        },
        ...(p.formulario ? { body: new URLSearchParams(p.formulario).toString() } : {}),
        signal: AbortSignal.timeout(Math.min(TIEMPO_DE_ESPERA_MS, queda)),
      });
      cuerpo = await respuesta.text();
    } catch (e: unknown) {
      // Sin el detalle del error: podría traer la dirección.
      const porTiempo = e instanceof Error && (e.name === "TimeoutError" || e.name === "AbortError");
      ultimo = new ErrorDeMercadoLibre(
        "mercadolibre_no_responde",
        `Mercado Libre ${porTiempo ? "tardó demasiado en responder" : "no se pudo alcanzar"} (${p.ruta}).`,
        null,
        null,
        porTiempo && queda < TIEMPO_DE_ESPERA_MS,
      );
      continue;
    }
    if (respuesta.ok) return cuerpo;

    const { codigo, detalle } = leerErrorDeMercadoLibre(cuerpo, secretos);
    const repetible = seReintenta(respuesta.status);
    ultimo = new ErrorDeMercadoLibre(
      repetible ? "mercadolibre_no_responde" : "mercadolibre_rechazo",
      `Mercado Libre respondió ${respuesta.status} en ${p.ruta}${detalle ? `: ${detalle}` : ""}.`,
      respuesta.status,
      codigo,
    );
    if (!repetible) break;
    const pedida = esperaAntesDeRepetir(respuesta, intento);
    if (pedida === null) break;
    espera = pedida;
  }
  throw ultimo ?? new ErrorDeMercadoLibre("mercadolibre_no_responde", `Mercado Libre no respondió (${p.ruta}).`);
}

function comoJson(cuerpo: string, ruta: string): unknown {
  try {
    return JSON.parse(cuerpo) as unknown;
  } catch {
    // El cuerpo no se cita: si no es JSON, no viene de la API sino de algo que tiene adelante.
    throw new ErrorDeMercadoLibre("respuesta_inesperada", `Mercado Libre respondió algo que no es JSON en ${ruta}.`, 200, RESPUESTA_NO_JSON);
  }
}

/** Un solo intento, con el tiempo de espera entero: repetir gasta un código o un token que sirven una sola vez. */
async function pedirTokens(config: Configuracion, datos: { grant_type: "authorization_code"; code: string; redirect_uri: string } | { grant_type: "refresh_token"; refresh_token: string }): Promise<TokensLeidos> {
  const ruta = "/oauth/token";
  const secreto = datos.grant_type === "authorization_code" ? datos.code : datos.refresh_token;
  const cuerpo = await pedir(config.apiUrl, {
    metodo: "POST",
    ruta,
    formulario: { ...datos, client_id: config.appId, client_secret: config.clientSecret },
    secretos: [config.clientSecret, secreto],
    intentos: 1,
  });
  return leerTokens(comoJson(cuerpo, ruta));
}

/** Canjea el código de la autorización. La dirección de retorno tiene que ser, letra por letra, la que se mandó al pedir el permiso. */
export function canjearCodigo(code: string, direccionDeRetorno: string): Promise<TokensLeidos> {
  const config = configuracion();
  return cola.correr(() => pedirTokens(config, { grant_type: "authorization_code", code, redirect_uri: direccionDeRetorno }));
}

// ── La cuenta y su token ────────────────────────────────────────────────────

/** La fila de la cuenta vinculada, con sus tokens cifrados. Para mostrarla, siempre por `cuentaDelPanel`. */
export async function leerFilaDeLaCuenta(): Promise<FilaDeCuenta | null> {
  const { data, error } = await getSupabaseAdmin().from("mercadolibre_cuenta").select("*").eq("id", 1).maybeSingle();
  if (error) throw new Error(`No se pudo leer la cuenta de Mercado Libre: ${error.message}`);
  return data as FilaDeCuenta | null;
}

interface Credencial {
  token: string;
  /** El token como está guardado: identifica cuál se usó sin tener que compararlo descifrado. */
  accesoCifrado: string;
  venceEn: string | Date;
  vendedorId: string;
}

async function llamarFuncion<T>(nombre: string, args?: Record<string, unknown>): Promise<T> {
  const { data, error } = await getSupabaseAdmin().rpc(nombre, args);
  if (error) throw new Error(`Falló ${nombre}: ${error.message}`);
  return data as T;
}

/** Si no se puede soltar no pasa nada: el turno vence solo a los 30 segundos. */
async function soltarTurno(turno: string): Promise<void> {
  try {
    await llamarFuncion("mercadolibre_soltar_turno", { p_turno: turno });
  } catch (e: unknown) {
    console.error("[mercadolibre]", e instanceof Error ? e.message : "No se pudo soltar el turno.");
  }
}

/** Si lo guardado no descifra (cambió la clave), no se marca nada en la base: se arregla vinculando de nuevo. */
function descifrarToken(guardado: string, clave: Buffer): string {
  try {
    return descifrar(guardado, clave);
  } catch (e: unknown) {
    if (e instanceof ErrorDeCifrado) throw new ErrorDeMercadoLibre("cuenta_caida", e.message);
    throw e;
  }
}

/** Si ese token de acceso sirve tal como está: vinculada, con margen, y no es el que Mercado Libre acaba de rechazar. */
const sirve = (fila: Pick<FilaDeCuenta, "estado" | "acceso_cifrado" | "acceso_vence_en">, descartar: string | undefined): boolean =>
  fila.estado === "vinculada" && fila.acceso_cifrado !== descartar && !hayQueRenovar(fila.acceso_vence_en, new Date());

async function leerFilaUsable(): Promise<FilaDeCuenta> {
  const fila = await leerFilaDeLaCuenta();
  if (!fila) throw new ErrorDeMercadoLibre("sin_cuenta", "No hay una cuenta vinculada.");
  if (fila.estado === "caida") throw new ErrorDeMercadoLibre("cuenta_caida", "La cuenta está caída.");
  return fila;
}

const credencialDe = (fila: FilaDeCuenta, clave: Buffer): Credencial => ({
  token: descifrarToken(fila.acceso_cifrado, clave),
  accesoCifrado: fila.acceso_cifrado,
  venceEn: fila.acceso_vence_en,
  vendedorId: fila.vendedor_id,
});

/** Guarda el par nuevo. Falso: el turno ya no es nuestro (o ya se había guardado y se perdió la respuesta). */
async function guardarTokens(turno: string, tokens: { accesoCifrado: string; renovacionCifrada: string; venceEn: Date; permisos: string | null }): Promise<boolean> {
  for (let intento = 1; ; intento += 1) {
    try {
      return await llamarFuncion<boolean>("mercadolibre_guardar_tokens", {
        p_turno: turno,
        p_acceso_cifrado: tokens.accesoCifrado,
        p_renovacion_cifrada: tokens.renovacionCifrada,
        p_acceso_vence_en: tokens.venceEn.toISOString(),
        p_permisos: tokens.permisos?.slice(0, 500) ?? null,
      });
    } catch (e: unknown) {
      if (intento >= INTENTOS_DE_GUARDAR) throw e;
      await esperar(300 * intento);
    }
  }
}

/**
 * Renueva con el turno tomado. Nulo: no hizo falta o el turno dejó de ser nuestro, y lo que vale es lo que está en la
 * base. Entre la respuesta de Mercado Libre y el guardado no va nada: el token anterior ya no sirve.
 */
async function renovarConTurno(config: Configuracion, turno: TurnoDeRenovacion, vendedorId: string, descartar: string | undefined): Promise<Credencial | null> {
  if (sirve(turno, descartar)) {
    await soltarTurno(turno.turno);
    return null;
  }
  let tokens: TokensLeidos;
  let renovacion: string;
  try {
    tokens = await pedirTokens(config, { grant_type: "refresh_token", refresh_token: descifrarToken(turno.renovacion_cifrada, config.clave) });
    if (!tokens.renovacion) throw new RespuestaInesperada("/oauth/token", "falta el token de renovación");
    renovacion = tokens.renovacion;
  } catch (e: unknown) {
    const que = e instanceof ErrorDeMercadoLibre && e.codigo !== "cuenta_caida" ? errorDeRenovacion(e.estado, e.codigoDeMercadoLibre) : "otro";
    if (e instanceof ErrorDeMercadoLibre && (que === "caida" || que === "aplicacion_bloqueada")) {
      const marcada = await llamarFuncion<boolean>("mercadolibre_marcar_caida", {
        p_turno: turno.turno,
        p_renovacion_cifrada: turno.renovacion_cifrada,
        p_estado: que,
        p_motivo: e.codigoDeMercadoLibre,
      });
      if (marcada) throw new ErrorDeMercadoLibre(que === "caida" ? "cuenta_caida" : "aplicacion_bloqueada", e.message, e.estado, e.codigoDeMercadoLibre);
      await soltarTurno(turno.turno);
      return null;
    }
    await soltarTurno(turno.turno);
    throw e;
  }
  const venceEn = new Date(Date.now() + tokens.duraSegundos * 1000);
  const accesoCifrado = cifrar(tokens.acceso, config.clave);
  const guardado = await guardarTokens(turno.turno, { accesoCifrado, renovacionCifrada: cifrar(renovacion, config.clave), venceEn, permisos: tokens.permisos });
  return guardado ? { token: tokens.acceso, accesoCifrado, venceEn, vendedorId: tokens.vendedorId ?? vendedorId } : null;
}

/**
 * El token de acceso para llamar a Mercado Libre, renovado si hace falta. `descartar` es el que Mercado Libre acaba de
 * rechazar con 401 (como está guardado): si sigue siendo el de la fila, se renueva aunque no haya vencido. Con la
 * aplicación bloqueada también se prueba renovar: es la única forma de saber si ya la desbloquearon.
 */
async function obtenerCredencial(config: Configuracion, hasta: number, descartar?: string): Promise<Credencial> {
  const fila = await leerFilaUsable();
  if (sirve(fila, descartar)) return credencialDe(fila, config.clave);

  const limite = Math.min(Date.now() + ESPERA_DEL_TURNO_MS, hasta - TIEMPO_PARA_RENOVAR_MS);
  for (;;) {
    if (Date.now() > limite) throw new ErrorDeMercadoLibre("mercadolibre_no_responde", "No se pudo renovar el permiso a tiempo.", null, null, true);
    const [turno] = (await llamarFuncion<TurnoDeRenovacion[] | null>("mercadolibre_tomar_turno")) ?? [];
    if (turno) {
      const nueva = await renovarConTurno(config, turno, fila.vendedor_id, descartar);
      if (nueva) return nueva;
      const actual = await leerFilaUsable();
      if (sirve(actual, descartar)) return credencialDe(actual, config.clave);
      throw new ErrorDeMercadoLibre("mercadolibre_no_responde", "Otro pedido tomó la renovación y no quedó un token que sirva.");
    }
    // Otro pedido está renovando: se espera y se relee.
    await esperar(ENTRE_RELECTURAS_MS);
    const actual = await leerFilaUsable();
    if (sirve(actual, descartar)) return credencialDe(actual, config.clave);
    if (actual.estado === "aplicacion_bloqueada" && !actual.renovando_hasta) throw new ErrorDeMercadoLibre("aplicacion_bloqueada", "Otro pedido probó renovar y Mercado Libre rechazó la aplicación.");
  }
}

// ── El cliente ──────────────────────────────────────────────────────────────

export interface ClienteDeMercadoLibre {
  /** El id de la cuenta vinculada. De paso confirma que hay un token que sirve, renovándolo si hace falta. */
  vendedorId(): Promise<string>;
  leer(ruta: string, consulta?: Record<string, string>): Promise<unknown>;
  /** Da de baja el permiso de la aplicación en la cuenta: es lo único que la etapa 1 cambia en Mercado Libre. */
  revocarPermiso(): Promise<void>;
}

/**
 * El cliente con la cuenta vinculada, para un pedido del panel o de la base: cada pedido arma el suyo. Un 401 renueva
 * una sola vez en todo el pedido y repite la llamada una vez; un segundo 401, o un 403, no insiste.
 */
export function crearCliente({ hasta }: { hasta: number }): ClienteDeMercadoLibre {
  const config = configuracion();
  let credencial: Credencial | null = null;
  let enCurso: Promise<Credencial> | null = null;
  let renovacionPor401: Promise<Credencial> | null = null;

  const vigente = async (): Promise<Credencial> => {
    if (credencial && !hayQueRenovar(credencial.venceEn, new Date())) return credencial;
    // Dos llamadas del mismo pedido esperan la misma renovación.
    enCurso ??= obtenerCredencial(config, hasta).finally(() => {
      enCurso = null;
    });
    credencial = await enCurso;
    return credencial;
  };

  const conElToken = (pedido: Omit<Pedido, "token" | "secretos" | "hasta">): Promise<string> =>
    cola.correr(async () => {
      const llamar = (c: Credencial) => pedir(config.apiUrl, { ...pedido, token: c.token, secretos: [config.clientSecret], hasta });
      const usada = await vigente();
      try {
        return await llamar(usada);
      } catch (e: unknown) {
        if (!(e instanceof ErrorDeMercadoLibre) || e.estado !== 401) throw e;
        renovacionPor401 ??= obtenerCredencial(config, hasta, usada.accesoCifrado);
        const nueva = await renovacionPor401;
        // Esta llamada ya iba con el token renovado: renovar otra vez no lo va a arreglar.
        if (nueva.accesoCifrado === usada.accesoCifrado) throw e;
        credencial = nueva;
        return llamar(nueva);
      }
    });

  return {
    vendedorId: async () => (await vigente()).vendedorId,
    leer: async (ruta, consulta) => comoJson(await conElToken({ ruta, consulta }), ruta),
    revocarPermiso: async () => {
      const { vendedorId } = await vigente();
      await conElToken({ metodo: "DELETE", ruta: `/users/${encodeURIComponent(vendedorId)}/applications/${encodeURIComponent(config.appId)}` });
    },
  };
}

/** Lee con un token recién canjeado, antes de guardar la cuenta. Acá no se renueva nada. */
export function lectorConToken(token: string, hasta: number): Pick<ClienteDeMercadoLibre, "leer"> {
  const config = configuracion();
  return { leer: async (ruta, consulta) => comoJson(await cola.correr(() => pedir(config.apiUrl, { ruta, consulta, token, secretos: [config.clientSecret], hasta })), ruta) };
}

// ── Cada lectura, con su lector ─────────────────────────────────────────────

type Lector = Pick<ClienteDeMercadoLibre, "leer">;

/** La cuenta del token. Puede venir incompleta (206): la reputación queda nula. */
export async function leerMiCuenta(cliente: Lector): Promise<{ usuario: UsuarioLeido; reputacion: ReputacionGuardada | null }> {
  const json = await cliente.leer("/users/me");
  return { usuario: leerUsuario(json), reputacion: leerReputacion(json) };
}

export async function leerModalidadDeEnvio(cliente: Lector, vendedorId: string): Promise<string | null> {
  return leerModalidad(await cliente.leer(`/users/${encodeURIComponent(vendedorId)}/shipping_preferences`));
}

/** El predictor necesita el nombre entero: con una palabra suelta se equivoca. */
export async function sugerirCategorias(cliente: Lector, nombre: string): Promise<CategoriaSugerida[]> {
  return leerSugerencias(await cliente.leer(`/sites/${SITIO}/domain_discovery/search`, { q: nombre, limit: "3" }), 3);
}

export async function leerCategoriaDeMercadoLibre(cliente: Lector, id: string): Promise<CategoriaLeida> {
  return leerCategoria(await cliente.leer(`/categories/${encodeURIComponent(id)}`));
}

/**
 * Lo que cobra Mercado Libre a un precio: dos llamadas, y en este orden. El envío devuelve el peso facturable, y en
 * Argentina el cargo por venta se pide con ese peso. El envío se pide para la cuenta del pedido, que es la que queda
 * anotada en la lectura: si en el medio vincularon otra, Mercado Libre lo rechaza en vez de mezclar las dos.
 */
export async function cotizarAUnPrecio(cliente: Lector, pedido: PedidoDeCotizacion): Promise<{ envio: EnvioLeido; cargo: CargoLeido }> {
  const consulta = consultaDeEnvio(pedido);
  const envio = leerEnvio(await cliente.leer(`/users/${encodeURIComponent(pedido.vendedorId)}/shipping_options/free`, consulta));
  const cargo = leerCargo(await cliente.leer(`/sites/${SITIO}/listing_prices`, consultaDeCargo(pedido, envio.pesoFacturable)), consulta.listing_type_id);
  return { envio, cargo };
}
