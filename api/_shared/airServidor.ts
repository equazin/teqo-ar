/**
 * AIR (api.air-intra.com) desde el servidor, para la sincronización automática.
 * Credenciales en las variables de entorno AIR_API_USER y AIR_API_PASS (la cuenta de la intranet de AIR); si no
 * están, se usa el token fijo de AIR_API_TOKEN, que no se puede renovar solo. Nunca salen en las respuestas ni en
 * los registros: AIR pide el usuario y la contraseña en la dirección del ingreso, así que esa dirección no se
 * registra ni se copia a ningún mensaje de error.
 *
 * AIR rechaza la misma consulta repetida dentro de los 5 minutos ("Too many queries detected"). Por eso acá no se
 * reintenta nada salvo un token vencido, y quien llama trata ese rechazo como una espera, no como una falla.
 */

import { claveDeCodigo, numeroDeAir, type ArticuloDeAir } from "./airReglas.js";

const AIR_API = "https://api.air-intra.com/v2";
const ESPERA_DEL_INGRESO_MS = 12_000;
const ESPERA_DE_LA_CONSULTA_MS = 20_000;
/** Si AIR no dice cuándo vence el token, se pide otro a las 6 horas. */
const VIGENCIA_POR_DEFECTO_MS = 6 * 60 * 60_000;
/** Cuántos códigos van en cada consulta de stock y precio por lista. */
export const CODIGOS_POR_CONSULTA = 250;

/**
 * credenciales: usuario o contraseña mal cargados. cuenta: AIR dice que la cuenta no está activa.
 * token: el token venció. espera: la misma consulta dentro de los 5 minutos. respuesta: AIR contestó otra cosa.
 * red: no se pudo conectar o tardó demasiado.
 */
export type MotivoDeAir = "credenciales" | "cuenta" | "token" | "espera" | "respuesta" | "red";

export class ErrorDeAir extends Error {
  constructor(
    public readonly motivo: MotivoDeAir,
    mensaje: string,
  ) {
    super(mensaje);
    this.name = "ErrorDeAir";
  }
}

interface SesionDeAir {
  token: string;
  /** El dólar que AIR usa para sus precios en pesos (campo cotiza del ingreso). */
  cotizacion: number | null;
  vence: number;
}

let sesion: SesionDeAir | null = null;

const usuarioYClave = () => ({ usuario: process.env.AIR_API_USER?.trim() ?? "", clave: process.env.AIR_API_PASS?.trim() ?? "" });
const tokenFijo = () => process.env.AIR_API_TOKEN?.trim() || process.env.AIR_TOKEN?.trim() || "";

export function hayCredencialesDeAir(): boolean {
  const { usuario, clave } = usuarioYClave();
  return Boolean((usuario && clave) || tokenFijo());
}

/** Para las pruebas: olvida el ingreso guardado y las fichas recién pedidas. */
export function olvidarSesionDeAir(): void {
  sesion = null;
  fichas.clear();
}

/**
 * El JSON de una respuesta de AIR. A veces llega con texto antes o después: se toma lo que va entre la primera
 * llave o corchete y su cierre. Devuelve null si vino vacía y undefined si no hay JSON que leer.
 */
export function leerJsonDeAir(texto: string): unknown {
  const limpio = texto.replace(/^\uFEFF/, "").trim();
  if (!limpio) return null;
  try {
    return JSON.parse(limpio);
  } catch {
    // Sigue: puede tener texto alrededor.
  }
  const inicios = [limpio.indexOf("{"), limpio.indexOf("[")].filter((i) => i >= 0);
  if (inicios.length === 0) return undefined;
  const desde = Math.min(...inicios);
  const hasta = limpio.lastIndexOf(limpio[desde] === "[" ? "]" : "}");
  if (hasta <= desde) return undefined;
  try {
    return JSON.parse(limpio.slice(desde, hasta + 1));
  } catch {
    return undefined;
  }
}

/** Un error de AIR ({error_id, error_name, error_detail}) como ErrorDeAir, o null si la respuesta no es un error. */
export function errorDeAir(cuerpo: unknown): ErrorDeAir | null {
  if (!cuerpo || typeof cuerpo !== "object" || Array.isArray(cuerpo)) return null;
  const datos = cuerpo as Record<string, unknown>;
  if (datos.error_id === undefined && datos.error_name === undefined) return null;
  const nombre = typeof datos.error_name === "string" ? datos.error_name.trim().slice(0, 120) : "";
  const bajo = nombre.toLowerCase();
  if (bajo.includes("too many") || bajo.includes("demasiad")) return new ErrorDeAir("espera", "AIR no acepta la misma consulta dos veces en 5 minutos.");
  if (bajo.includes("password") || bajo.includes("incorrect")) {
    return new ErrorDeAir("credenciales", "AIR no aceptó el usuario y la contraseña. Revisá AIR_API_USER y AIR_API_PASS en Vercel.");
  }
  if (bajo.includes("inactiva") || bajo.includes("no registrado")) {
    return new ErrorDeAir("cuenta", `AIR respondió "${nombre}". Consultalo con tu oficial de cuenta de AIR.`);
  }
  if (Number(datos.error_id) === 401) return new ErrorDeAir("token", "AIR rechazó el token de ingreso.");
  return new ErrorDeAir("respuesta", nombre ? `AIR respondió "${nombre}".` : `AIR respondió el error ${String(datos.error_id).slice(0, 12)}.`);
}

async function ingresar(): Promise<SesionDeAir> {
  const { usuario, clave } = usuarioYClave();
  if (!usuario || !clave) {
    const fijo = tokenFijo();
    if (!fijo) throw new ErrorDeAir("credenciales", "Faltan AIR_API_USER y AIR_API_PASS en Vercel.");
    return { token: fijo, cotizacion: null, vence: Date.now() + VIGENCIA_POR_DEFECTO_MS };
  }
  let respuesta: Response;
  try {
    respuesta = await fetch(`${AIR_API}/?q=login&user=${encodeURIComponent(usuario)}&pass=${encodeURIComponent(clave)}`, {
      signal: AbortSignal.timeout(ESPERA_DEL_INGRESO_MS),
    });
  } catch {
    // Sin el detalle del error: podría traer la dirección, que lleva la contraseña.
    throw new ErrorDeAir("red", "No se pudo conectar con AIR para ingresar.");
  }
  const cuerpo = leerJsonDeAir(await respuesta.text().catch(() => ""));
  const error = errorDeAir(cuerpo);
  if (error) throw error.motivo === "token" ? new ErrorDeAir("credenciales", "AIR no aceptó el ingreso. Revisá AIR_API_USER y AIR_API_PASS en Vercel.") : error;
  const datos = (cuerpo && typeof cuerpo === "object" && !Array.isArray(cuerpo) ? cuerpo : {}) as Record<string, unknown>;
  const token = typeof datos.token === "string" ? datos.token.trim() : "";
  if (!respuesta.ok || !token) throw new ErrorDeAir("respuesta", `AIR no devolvió el token de ingreso (respuesta ${respuesta.status}).`);
  const expira = numeroDeAir(datos.expira);
  return {
    token,
    cotizacion: numeroDeAir(datos.cotiza) || null,
    vence: expira > 1_000_000_000 ? expira * 1000 : Date.now() + VIGENCIA_POR_DEFECTO_MS,
  };
}

async function sesionDeAir(renovar = false): Promise<SesionDeAir> {
  if (!renovar && sesion && sesion.vence - 5 * 60_000 > Date.now()) return sesion;
  sesion = await ingresar();
  return sesion;
}

/**
 * Una consulta a AIR (POST /?q=...) con el token. `consulta` es el valor de q, con sus parámetros ya codificados.
 * Si el token venció y hay usuario y contraseña, ingresa de nuevo y reintenta una sola vez.
 */
export async function pedirAAir(consulta: string, cuerpo: unknown = {}, esperaMs = ESPERA_DE_LA_CONSULTA_MS): Promise<unknown> {
  const pedir = async (renovar: boolean): Promise<unknown> => {
    const { token } = await sesionDeAir(renovar);
    let respuesta: Response;
    try {
      respuesta = await fetch(`${AIR_API}/?q=${consulta}`, {
        method: "POST",
        headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
        body: JSON.stringify(cuerpo ?? {}),
        signal: AbortSignal.timeout(Math.max(1_000, esperaMs)),
      });
    } catch (e: unknown) {
      const porTiempo = e instanceof Error && (e.name === "TimeoutError" || e.name === "AbortError");
      throw new ErrorDeAir("red", porTiempo ? "AIR tardó demasiado en responder." : "No se pudo conectar con AIR.");
    }
    const json = leerJsonDeAir(await respuesta.text().catch(() => ""));
    const error = errorDeAir(json);
    if (error) throw error;
    if (!respuesta.ok) throw new ErrorDeAir(respuesta.status === 401 ? "token" : "respuesta", `AIR respondió ${respuesta.status}.`);
    if (json === undefined) throw new ErrorDeAir("respuesta", "AIR devolvió una respuesta que no se pudo leer.");
    return json;
  };
  try {
    return await pedir(false);
  } catch (e: unknown) {
    if (!(e instanceof ErrorDeAir) || e.motivo !== "token") throw e;
    const { usuario, clave } = usuarioYClave();
    if (!usuario || !clave) throw new ErrorDeAir("credenciales", "AIR rechazó el token fijo. Cargá AIR_API_USER y AIR_API_PASS en Vercel para que se renueve solo.");
    return pedir(true);
  }
}

function articulosDe(respuesta: unknown): ArticuloDeAir[] {
  const esArticulo = (item: unknown): item is ArticuloDeAir => Boolean(item) && typeof item === "object" && !Array.isArray(item);
  if (Array.isArray(respuesta)) return respuesta.filter(esArticulo);
  if (respuesta && typeof respuesta === "object") {
    for (const clave of ["data", "articulos", "items", "result"]) {
      const valor = (respuesta as Record<string, unknown>)[clave];
      if (Array.isArray(valor)) return valor.filter(esArticulo);
    }
  }
  return [];
}

export interface LecturaDeAir {
  /** Los artículos que devolvió AIR, por código (ver claveDeCodigo). */
  articulos: Map<string, ArticuloDeAir>;
  /**
   * Los códigos de los que AIR dio una respuesta confiable: el que está acá y no en `articulos`, AIR ya no lo
   * devuelve (se le preguntó dos veces y contestó por otros de la misma lista).
   */
  consultados: Set<string>;
  /** Todos los códigos por los que se llegó a preguntar, haya contestado algo útil o no. */
  preguntados: Set<string>;
  /** false si no se llegó a preguntar por todo: faltó tiempo o AIR dejó de responder a mitad de camino. */
  completo: boolean;
  /** Por qué se cortó, si se cortó por un error de AIR después de la primera consulta. */
  corte: MotivoDeAir | null;
  /** El dólar de AIR para sus precios en pesos, si se pudo saber. */
  cotizacion: number | null;
}

/** Cuántas veces se vuelve a preguntar por los códigos que faltan en una respuesta. */
const VUELTAS_PARA_CONFIRMAR = 4;

/**
 * Stock y precio de una lista de códigos (q=syp_list), de a CODIGOS_POR_CONSULTA y una tanda por vez, hasta el
 * momento `hasta`. Si la primera consulta falla, el error sube: no se sabe nada. Si falla una posterior, se
 * devuelve lo leído y el resto queda para la próxima corrida.
 *
 * AIR no documenta qué hace con un código que no conoce ni si recorta las listas largas, así que un código que
 * falta en la respuesta no se da por perdido de entrada: se vuelve a preguntar solo por los que faltan, hasta que
 * AIR no devuelve ninguno de ellos. Recién ahí quedan como "consultados" sin artículo. Si de toda una tanda no
 * vuelve ningún código pedido (lista vacía, o artículos con otros códigos), de esa tanda no se sabe nada.
 */
export async function stockYPrecioDeAir(codigos: string[], hasta: number): Promise<LecturaDeAir> {
  const lectura: LecturaDeAir = { articulos: new Map(), consultados: new Set(), preguntados: new Set(), completo: true, corte: null, cotizacion: null };
  /** Anota los artículos de una respuesta y devuelve cuáles de `pedidos` vinieron. */
  const pedir = async (pedidos: string[]): Promise<Set<string>> => {
    const queda = hasta - Date.now();
    if (queda < 3_000) throw new ErrorDeAir("red", "No quedó tiempo para consultar a AIR.");
    const devueltos = new Set<string>();
    for (const articulo of articulosDe(await pedirAAir("syp_list", pedidos, Math.min(ESPERA_DE_LA_CONSULTA_MS, queda)))) {
      const clave = claveDeCodigo(articulo.codigo);
      if (!clave) continue;
      lectura.articulos.set(clave, articulo);
      devueltos.add(clave);
    }
    return devueltos;
  };

  for (let i = 0; i < codigos.length; i += CODIGOS_POR_CONSULTA) {
    if (hasta - Date.now() < 3_000) {
      lectura.completo = false;
      break;
    }
    const tanda = codigos.slice(i, i + CODIGOS_POR_CONSULTA);
    let devueltos: Set<string>;
    try {
      devueltos = await pedir(tanda);
    } catch (e: unknown) {
      if (i === 0) throw e;
      lectura.completo = false;
      lectura.corte = e instanceof ErrorDeAir ? e.motivo : "red";
      break;
    }
    for (const codigo of tanda) lectura.preguntados.add(claveDeCodigo(codigo));
    let faltantes = tanda.filter((codigo) => !devueltos.has(claveDeCodigo(codigo)));
    // No vino ninguno de los pedidos: no se sabe nada de esta tanda.
    if (faltantes.length === tanda.length) continue;
    for (const codigo of tanda) if (devueltos.has(claveDeCodigo(codigo))) lectura.consultados.add(claveDeCodigo(codigo));

    let confirmados = faltantes.length === 0;
    try {
      for (let vuelta = 0; !confirmados && vuelta < VUELTAS_PARA_CONFIRMAR; vuelta += 1) {
        const vinieron = await pedir(faltantes);
        for (const codigo of faltantes) if (vinieron.has(claveDeCodigo(codigo))) lectura.consultados.add(claveDeCodigo(codigo));
        const quedan = faltantes.filter((codigo) => !vinieron.has(claveDeCodigo(codigo)));
        // No vino ninguno de los que faltaban: AIR no los tiene.
        confirmados = quedan.length === faltantes.length || quedan.length === 0;
        faltantes = quedan;
      }
    } catch (e: unknown) {
      // Sin poder confirmar: de los que faltan no se sabe nada, y lo demás queda para la próxima corrida.
      lectura.completo = false;
      lectura.corte = e instanceof ErrorDeAir ? e.motivo : "red";
      break;
    }
    if (confirmados) for (const codigo of faltantes) lectura.consultados.add(claveDeCodigo(codigo));
  }
  lectura.cotizacion = sesion?.cotizacion ?? null;
  return lectura;
}

/**
 * El dólar de AIR. Con usuario y contraseña ya vino en el ingreso; con un token fijo se le pregunta a AIR
 * (q=check_token), una vez por ingreso guardado. Devuelve null si no se pudo saber.
 */
export async function cotizacionDeAir(): Promise<number | null> {
  if (sesion?.cotizacion) return sesion.cotizacion;
  try {
    const datos = await pedirAAir("check_token", {}, 10_000);
    const cotizacion = datos && typeof datos === "object" && !Array.isArray(datos) ? numeroDeAir((datos as Record<string, unknown>).cotiza) : 0;
    if (cotizacion > 0 && sesion) sesion.cotizacion = cotizacion;
    return cotizacion > 0 ? cotizacion : null;
  } catch {
    return null;
  }
}

const ESPERA_ENTRE_CONSULTAS_IGUALES_MS = 5 * 60_000;
/** Las fichas pedidas hace menos de 5 minutos, por código: AIR rechaza la misma consulta repetida en ese lapso. */
const fichas = new Map<string, { hasta: number; promesa: Promise<unknown> }>();

/**
 * La ficha de un artículo (q=get_meta): título, atributos, garantía y las direcciones de sus fotos en
 * pictures[].source, con la forma de una publicación de Mercado Libre. La documentación de AIR nombra la consulta
 * pero no dice qué devuelve. Si la misma ficha se pidió hace menos de 5 minutos, devuelve esa respuesta en vez de
 * volver a preguntar; una consulta que falló no se guarda.
 */
export async function metadatosDeAir(codigo: string, esperaMs = 10_000): Promise<unknown> {
  const clave = codigo.trim();
  const ahora = Date.now();
  const guardada = fichas.get(clave);
  if (guardada && guardada.hasta > ahora) return guardada.promesa;
  if (fichas.size > 300) for (const [otra, ficha] of fichas) if (ficha.hasta <= ahora) fichas.delete(otra);
  const promesa = pedirAAir(`get_meta&codiart=${encodeURIComponent(clave)}`, {}, esperaMs);
  fichas.set(clave, { hasta: ahora + ESPERA_ENTRE_CONSULTAS_IGUALES_MS, promesa });
  promesa.catch(() => {
    if (fichas.get(clave)?.promesa === promesa) fichas.delete(clave);
  });
  return promesa;
}
