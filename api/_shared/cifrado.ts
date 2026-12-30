import { createCipheriv, createDecipheriv, createHash, createHmac, hkdfSync, randomBytes, timingSafeEqual } from "node:crypto";

/**
 * Cifrado simétrico para lo poco que la tienda tiene que guardar cifrado en la base: hoy, los tokens de Mercado
 * Libre (docs/plan-mercadolibre.md, 3.3). AES-256-GCM de node:crypto, sin dependencias.
 *
 * - La clave son 32 bytes al azar en base64 y vive solo en una variable de entorno de Vercel
 *   (MERCADOLIBRE_CLAVE_DE_CIFRADO). Nunca en la base ni en el repositorio. Para generarla:
 *   `openssl rand -base64 32`.
 * - Cada valor cifrado guarda versión, vector de inicio, sello y texto cifrado: "v1:<vector>:<sello>:<cifrado>",
 *   las tres partes en base64url. El vector es nuevo en cada cifrado: el mismo texto nunca da dos veces lo mismo.
 * - Si el valor se tocó o la clave no es la que cifró, descifrar falla; nunca devuelve otra cosa.
 * - Ningún error lleva la clave, el texto ni el valor cifrado: solo dicen qué pasó y qué variable revisar.
 *
 * Límite: la clave de servicio de Supabase y esta clave viven las dos en Vercel. El cifrado cubre una fuga de la
 * base o de una copia de la base, no una fuga de Vercel. Si la clave se pierde o se cambia, lo guardado no se puede
 * leer más: hay que vincular Mercado Libre de nuevo.
 */

/** La variable de entorno con la clave que cifra los tokens de Mercado Libre. */
export const VARIABLE_DE_LA_CLAVE = "MERCADOLIBRE_CLAVE_DE_CIFRADO";

/**
 * sin_clave: la variable no está. clave_invalida: no son 32 bytes en base64. formato: el valor guardado no tiene la
 * forma de un valor cifrado. no_descifra: se tocó, o lo cifró otra clave.
 */
export type MotivoDeCifrado = "sin_clave" | "clave_invalida" | "formato" | "no_descifra";

export class ErrorDeCifrado extends Error {
  constructor(
    mensaje: string,
    readonly motivo: MotivoDeCifrado,
  ) {
    super(mensaje);
    this.name = "ErrorDeCifrado";
  }
}

const VERSION = "v1";
const BYTES_DE_LA_CLAVE = 32;
const BYTES_DEL_VECTOR = 12;
const BYTES_DEL_SELLO = 16;
const BASE64URL = /^[A-Za-z0-9_-]+$/;

/** Lee una clave de 32 bytes en base64 (común o base64url, con o sin relleno). El mensaje nombra la variable, nunca el valor. */
export function claveDesdeBase64(valor: string | undefined | null, variable: string = VARIABLE_DE_LA_CLAVE): Buffer {
  const texto = (valor ?? "").trim();
  if (!texto) throw new ErrorDeCifrado(`Falta ${variable}: cargala en Vercel (32 bytes al azar en base64).`, "sin_clave");
  const sinRelleno = texto.replace(/=+$/, "");
  const clave = /^[A-Za-z0-9+/_-]+$/.test(sinRelleno) ? Buffer.from(sinRelleno.replace(/-/g, "+").replace(/_/g, "/"), "base64") : null;
  // 32 bytes son 43 caracteres sin relleno: así no pasa una clave con basura al final.
  if (!clave || clave.length !== BYTES_DE_LA_CLAVE || sinRelleno.length !== 43) {
    throw new ErrorDeCifrado(`${variable} no sirve: tienen que ser 32 bytes al azar en base64.`, "clave_invalida");
  }
  return clave;
}

/** La clave de cifrado del entorno. Tira ErrorDeCifrado si falta o no son 32 bytes. */
export function claveDeCifrado(variable: string = VARIABLE_DE_LA_CLAVE): Buffer {
  return claveDesdeBase64(process.env[variable], variable);
}

/** Si la clave está cargada y sirve, sin tirar: para decir "falta configurar" sin intentar nada. */
export function hayClaveDeCifrado(variable: string = VARIABLE_DE_LA_CLAVE): boolean {
  try {
    claveDeCifrado(variable);
    return true;
  } catch {
    return false;
  }
}

function exigirClave(clave: Buffer): void {
  if (!Buffer.isBuffer(clave) || clave.length !== BYTES_DE_LA_CLAVE) {
    throw new ErrorDeCifrado("La clave de cifrado tiene que ser de 32 bytes.", "clave_invalida");
  }
}

/** Cifra con AES-256-GCM. Sale "v1:<vector>:<sello>:<cifrado>". */
export function cifrar(texto: string, clave: Buffer): string {
  exigirClave(clave);
  const vector = randomBytes(BYTES_DEL_VECTOR);
  const cifrador = createCipheriv("aes-256-gcm", clave, vector);
  const cifrado = Buffer.concat([cifrador.update(texto, "utf8"), cifrador.final()]);
  return [VERSION, vector.toString("base64url"), cifrador.getAuthTag().toString("base64url"), cifrado.toString("base64url")].join(":");
}

/** Descifra lo que dejó `cifrar`. Si el valor se tocó o la clave no es la misma, tira ErrorDeCifrado. */
export function descifrar(guardado: string, clave: Buffer): string {
  exigirClave(clave);
  const partes = typeof guardado === "string" ? guardado.split(":") : [];
  const [version, vector, sello, cifrado] = partes;
  // Un texto vacío cifra a una parte vacía: es válido. El vector y el sello tienen largo fijo.
  const formaValida =
    partes.length === 4 && version === VERSION && BASE64URL.test(vector) && BASE64URL.test(sello) && (cifrado === "" || BASE64URL.test(cifrado));
  if (!formaValida) throw new ErrorDeCifrado("El valor guardado no tiene la forma de un valor cifrado.", "formato");
  const bytesDelVector = Buffer.from(vector, "base64url");
  const bytesDelSello = Buffer.from(sello, "base64url");
  if (bytesDelVector.length !== BYTES_DEL_VECTOR || bytesDelSello.length !== BYTES_DEL_SELLO) {
    throw new ErrorDeCifrado("El valor guardado no tiene la forma de un valor cifrado.", "formato");
  }
  try {
    const descifrador = createDecipheriv("aes-256-gcm", clave, bytesDelVector);
    descifrador.setAuthTag(bytesDelSello);
    return Buffer.concat([descifrador.update(Buffer.from(cifrado, "base64url")), descifrador.final()]).toString("utf8");
  } catch {
    // El error de node no se repite: alcanza con saber que no descifró.
    throw new ErrorDeCifrado("No se pudo descifrar: el valor se tocó o la clave de cifrado no es la que lo cifró.", "no_descifra");
  }
}

/**
 * Una clave de 32 bytes para otro uso, sacada de la de cifrado con HKDF-SHA256: cada uso tiene la suya (la firma
 * del state de Mercado Libre, por ejemplo) y ninguna deja ver la original.
 */
export function claveDerivada(clave: Buffer, uso: string): Buffer {
  exigirClave(clave);
  return Buffer.from(hkdfSync("sha256", clave, Buffer.alloc(0), uso, BYTES_DE_LA_CLAVE));
}

/** Compara dos textos en tiempo constante, sin dejar ver ni el largo. */
export function igualesEnTiempoConstante(a: string, b: string): boolean {
  const resumen = (texto: string) => createHash("sha256").update(texto).digest();
  return timingSafeEqual(resumen(a), resumen(b));
}

/** Firma y comprueba textos con HMAC-SHA256. La forma es la que piden las reglas puras (mercadolibreReglas.ts). */
export interface Firma {
  firmar(texto: string): string;
  /** Compara en tiempo constante. */
  valida(texto: string, firma: string): boolean;
}

export function firmaCon(clave: Buffer): Firma {
  exigirClave(clave);
  const firmar = (texto: string) => createHmac("sha256", clave).update(texto).digest("base64url");
  return { firmar, valida: (texto, firma) => typeof firma === "string" && igualesEnTiempoConstante(firmar(texto), firma) };
}

/** Un valor al azar para un intento o una cookie: 32 bytes en base64url (43 caracteres). */
export function valorAlAzar(): string {
  return randomBytes(32).toString("base64url");
}
