/**
 * Las fotos de los productos de AIR.
 *
 * AIR no manda fotos con el stock y el precio, pero la ficha de cada artículo (q=get_meta) trae sus direcciones en
 * pictures[].source. Para cada producto vinculado a AIR que no tiene foto se pide la ficha, se bajan las fotos, se
 * revisa que sean imágenes de verdad y de un tamaño que sirva, y se guarda una copia en la tienda.
 *
 * Acá está el recorrido, sin red ni base de datos: lo que consulta, baja y guarda llega por parámetro
 * (api/_tienda/sincronizacion.ts pone lo real y las pruebas, lo suyo). Un producto que ya tiene foto no se toca.
 */
import { createHash } from "node:crypto";

import { fotosDeLaFichaDeAir } from "./airReglas.js";
import { ErrorDeAir, type MotivoDeAir } from "./airServidor.js";
import type { FotoDescargada } from "./descargaDeFotos.js";
import { medidasDeFoto, motivoParaNoUsarFoto } from "./fotosReglas.js";

/** Cuántos productos se revisan por corrida: el resto sigue en la próxima. */
export const PRODUCTOS_CON_FOTOS_POR_CORRIDA = 12;
/** Días sin volver a preguntar por un producto del que AIR no tiene fotos que sirvan. */
export const DIAS_SIN_FOTOS = 7;
/** Horas sin reintentar un producto cuyas fotos no se pudieron bajar o guardar. */
export const HORAS_DESPUES_DE_UN_FALLO = 6;

const PRODUCTOS_A_LA_VEZ = 3;
const PESO_MAXIMO_MB = 8;
/** Tres productos seguidos sin poder bajar nada: el problema no es de un producto, se corta hasta la próxima corrida. */
const FALLOS_SEGUIDOS_PARA_CORTAR = 3;
/** Con menos tiempo que este no se empieza con otro producto. */
const TIEMPO_POR_PRODUCTO_MS = 8_000;

/**
 * Lo que se anota en las specs de un producto para no pedirle lo mismo a AIR en cada corrida. Las dos claves
 * empiezan con "air_": la tienda no muestra las specs con ese prefijo (vista tienda_productos).
 */
export const MARCA_SIN_FOTOS = "air_sin_fotos";
export const MARCA_DE_FALLO = "air_fotos_fallo";
export type MarcaDeFotos = "sin_fotos" | "fallo";

type Specs = Record<string, unknown> | null | undefined;

/** Si todavía no toca volver a pedirle a AIR las fotos de un producto, por lo que quedó anotado en sus specs. */
export function fotosDeAirEnPausa(specs: Specs, ahora: number): boolean {
  const hace = (clave: string) => {
    const cuando = Date.parse(String(specs?.[clave] ?? ""));
    return Number.isFinite(cuando) && cuando <= ahora ? ahora - cuando : Infinity;
  };
  return hace(MARCA_SIN_FOTOS) < DIAS_SIN_FOTOS * 24 * 60 * 60_000 || hace(MARCA_DE_FALLO) < HORAS_DESPUES_DE_UN_FALLO * 60 * 60_000;
}

/** Si las specs traen alguna de las dos anotaciones. */
export function tieneMarcaDeFotos(specs: Specs): boolean {
  return Boolean(specs) && (MARCA_SIN_FOTOS in (specs as object) || MARCA_DE_FALLO in (specs as object));
}

/** Las specs con la anotación nueva en lugar de la anterior; con null, sin ninguna (el producto quedó con foto). */
export function specsConMarca(specs: Specs, marca: MarcaDeFotos | null, ahora: number): Record<string, unknown> {
  const nuevas: Record<string, unknown> = { ...(specs ?? {}) };
  delete nuevas[MARCA_SIN_FOTOS];
  delete nuevas[MARCA_DE_FALLO];
  if (marca) nuevas[marca === "sin_fotos" ? MARCA_SIN_FOTOS : MARCA_DE_FALLO] = new Date(ahora).toISOString();
  return nuevas;
}

export interface ProductoSinFoto {
  id: number;
  /** El código del artículo en AIR. */
  codigo: string;
}

export interface FotoLista extends FotoDescargada {
  /** El comienzo del SHA-256 del archivo: le da un nombre estable y evita guardar dos veces la misma foto. */
  huella: string;
  ancho: number | null;
  alto: number | null;
}

export interface TareasDeFotos {
  /** La ficha del artículo (q=get_meta). */
  ficha(codigo: string, esperaMs: number): Promise<unknown>;
  bajar(direccion: string, esperaMs: number): Promise<FotoDescargada>;
  /** Guarda las fotos en la tienda y se las pone al producto. false si mientras tanto alguien le cargó una foto. */
  guardar(producto: ProductoSinFoto, fotos: FotoLista[]): Promise<boolean>;
  anotar(producto: ProductoSinFoto, marca: MarcaDeFotos): Promise<void>;
  ahora?: () => number;
}

export interface ResultadoDeFotosDeAir {
  revisado_en: string;
  /** parcial: quedó algo para más adelante. error: AIR no dejó consultar y no se completó ninguno. */
  estado: "ok" | "parcial" | "error";
  /** Productos vinculados a AIR que estaban sin foto y tocaba revisar. */
  pendientes: number;
  /** Productos que quedaron con foto, y cuántas fotos se guardaron entre todos. */
  completados: number;
  fotos: number;
  /** AIR no tiene fotos de estos, o ninguna sirve: se vuelve a preguntar en unos días. */
  sin_fotos_en_air: number;
  /** No se pudo bajar o guardar ninguna foto: se reintenta en unas horas. */
  fallidos: number;
  /** No se llegó a revisarlos: siguen en la próxima corrida. */
  restantes: number;
  /** De qué servidores se bajaron las fotos. */
  servidores: string[];
  /** Hasta 10 de los completados: cuántas fotos, y la medida y el peso de la primera. Para revisar qué entró. */
  muestra: Array<{ id: number; fotos: number; ancho: number | null; alto: number | null; kb: number }>;
  /** El primer inconveniente que apareció con una foto, tal como se le diría a una persona. */
  problema?: string;
  error?: string;
}

const mensaje = (e: unknown) => (e instanceof Error ? e.message : String(e)).slice(0, 200);

/**
 * Revisa los productos de `pendientes` (hasta PRODUCTOS_CON_FOTOS_POR_CORRIDA, de a tres a la vez) hasta el momento
 * `hasta`, y devuelve qué pasó con cada grupo. No lanza errores: lo que falla queda contado en el resultado.
 * Si AIR rechaza una consulta (credenciales, cuenta, red, o pide esperar), no se le pregunta nada más en esta
 * corrida y lo que falta queda para la siguiente, sin anotar nada en esos productos.
 */
export async function completarFotosDeAir(pendientes: ProductoSinFoto[], hasta: number, tareas: TareasDeFotos): Promise<ResultadoDeFotosDeAir> {
  const ahora = tareas.ahora ?? Date.now;
  const tanda = pendientes.slice(0, PRODUCTOS_CON_FOTOS_POR_CORRIDA);
  const resultado: ResultadoDeFotosDeAir = {
    revisado_en: new Date(ahora()).toISOString(),
    estado: "ok",
    pendientes: pendientes.length,
    completados: 0,
    fotos: 0,
    sin_fotos_en_air: 0,
    fallidos: 0,
    restantes: pendientes.length - tanda.length,
    servidores: [],
    muestra: [],
  };
  const servidores = new Set<string>();
  /** El error de AIR que impide seguir consultando (credenciales, cuenta, red). */
  let errorDeAir: string | null = null;
  let cortado = false;
  let fallosSeguidos = 0;

  const anotarProblema = (texto: string) => {
    if (!resultado.problema && texto) resultado.problema = texto.slice(0, 200);
  };
  const anotar = async (producto: ProductoSinFoto, marca: MarcaDeFotos) => {
    try {
      await tareas.anotar(producto, marca);
    } catch (e: unknown) {
      anotarProblema(mensaje(e));
    }
  };
  const fallo = async (producto: ProductoSinFoto) => {
    resultado.fallidos += 1;
    fallosSeguidos += 1;
    if (fallosSeguidos >= FALLOS_SEGUIDOS_PARA_CORTAR) cortado = true;
    await anotar(producto, "fallo");
  };
  const sinFotos = async (producto: ProductoSinFoto) => {
    resultado.sin_fotos_en_air += 1;
    await anotar(producto, "sin_fotos");
  };

  // La documentación de AIR muestra las consultas una detrás de otra: las fichas se piden de a una, aunque las
  // fotos de varios productos se bajen a la vez. Quien espera su turno vuelve a mirar si todavía hay que seguir.
  const SIN_TURNO = Symbol("sin turno");
  let fila: Promise<unknown> = Promise.resolve();
  const pedirFicha = (codigo: string): Promise<unknown> => {
    const turno = fila.then(() => (cortado || hasta - ahora() < TIEMPO_POR_PRODUCTO_MS ? SIN_TURNO : tareas.ficha(codigo, Math.min(10_000, hasta - ahora() - 4_000))));
    fila = turno.catch(() => undefined);
    return turno;
  };

  const revisar = async (producto: ProductoSinFoto): Promise<void> => {
    let ficha: unknown;
    try {
      ficha = await pedirFicha(producto.codigo);
    } catch (e: unknown) {
      const motivo: MotivoDeAir = e instanceof ErrorDeAir ? e.motivo : "red";
      // "respuesta" es AIR contestando un error para ese código: ese artículo no tiene ficha.
      if (motivo === "respuesta") return sinFotos(producto);
      // Cualquier otra cosa vale para todos: en esta corrida no se le pregunta nada más a AIR.
      cortado = true;
      if (motivo === "espera") anotarProblema("AIR pidió esperar entre consultas: las fotos siguen en la próxima corrida.");
      else errorDeAir = mensaje(e);
      resultado.restantes += 1;
      return;
    }
    if (ficha === SIN_TURNO) {
      resultado.restantes += 1;
      return;
    }

    const { direcciones, descartadas } = fotosDeLaFichaDeAir(ficha);
    if (direcciones.length === 0) {
      if (descartadas > 0) anotarProblema(`La ficha de AIR del artículo ${producto.codigo} trae fotos con una dirección que no se puede usar.`);
      return sinFotos(producto);
    }

    const fotos: FotoLista[] = [];
    let noBajaron = 0;
    let sinTiempo = false;
    for (const direccion of direcciones) {
      const queda = hasta - ahora() - 3_000;
      if (queda < 3_000) {
        sinTiempo = true;
        break;
      }
      let foto: FotoDescargada;
      try {
        foto = await tareas.bajar(direccion, Math.min(15_000, queda));
      } catch (e: unknown) {
        noBajaron += 1;
        anotarProblema(mensaje(e));
        continue;
      }
      const motivo = foto.bytes.length > PESO_MAXIMO_MB * 1024 * 1024 ? `La foto pesa más de ${PESO_MAXIMO_MB} MB.` : motivoParaNoUsarFoto(foto.bytes);
      if (motivo) {
        anotarProblema(motivo);
        continue;
      }
      const huella = createHash("sha256").update(foto.bytes).digest("hex").slice(0, 16);
      if (fotos.some((f) => f.huella === huella)) continue;
      const medida = medidasDeFoto(foto.bytes);
      fotos.push({ ...foto, huella, ancho: medida?.ancho ?? null, alto: medida?.alto ?? null });
      try {
        servidores.add(new URL(direccion).hostname);
      } catch {
        // Una dirección mal formada no suma servidor.
      }
    }

    if (fotos.length > 0) {
      let guardado: boolean;
      try {
        guardado = await tareas.guardar(producto, fotos);
      } catch (e: unknown) {
        anotarProblema(mensaje(e));
        return fallo(producto);
      }
      fallosSeguidos = 0;
      if (!guardado) return;
      resultado.completados += 1;
      resultado.fotos += fotos.length;
      if (resultado.muestra.length < 10) {
        resultado.muestra.push({ id: producto.id, fotos: fotos.length, ancho: fotos[0].ancho, alto: fotos[0].alto, kb: Math.round(fotos[0].bytes.length / 1024) });
      }
      return;
    }
    if (noBajaron > 0) return fallo(producto);
    if (sinTiempo) {
      resultado.restantes += 1;
      return;
    }
    // Las bajó todas y ninguna sirve como foto de producto.
    return sinFotos(producto);
  };

  let siguiente = 0;
  await Promise.all(
    Array.from({ length: Math.min(PRODUCTOS_A_LA_VEZ, tanda.length) }, async () => {
      while (siguiente < tanda.length) {
        const producto = tanda[siguiente];
        siguiente += 1;
        try {
          await revisar(producto);
        } catch (e: unknown) {
          // No debería pasar: cada paso ya atrapa lo suyo. Por las dudas, ese producto queda para la próxima.
          anotarProblema(mensaje(e));
          resultado.restantes += 1;
        }
      }
    }),
  );

  resultado.servidores = [...servidores].slice(0, 6);
  if (errorDeAir) resultado.error = errorDeAir;
  resultado.estado = errorDeAir && resultado.completados === 0 ? "error" : resultado.restantes > 0 || resultado.fallidos > 0 || errorDeAir ? "parcial" : "ok";
  return resultado;
}
