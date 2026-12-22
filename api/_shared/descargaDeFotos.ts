/**
 * Descarga de una foto aprobada en el panel, para guardar una copia en la tienda.
 *
 * La dirección sale de una sugerencia que armó el propio servidor, pero igual se trata como ajena: solo https, sin
 * usuario ni puerto raro, nunca hacia una red interna (ni en la primera dirección ni en las redirecciones), con tope
 * de peso y de tiempo, y lo que llega tiene que ser de verdad un JPG, un PNG o un WEBP.
 */
import { lookup } from "node:dns/promises";
import { isIP } from "node:net";
import { esIpInterna, EXTENSION_DE_FOTO, tipoDeFoto, type TipoDeFoto } from "./fotosReglas.js";

export class ErrorDeDescarga extends Error {}

export const PESO_MAXIMO_DE_FOTO = 12 * 1024 * 1024;
const REDIRECCIONES = 3;

export interface FotoDescargada {
  bytes: Buffer;
  tipo: TipoDeFoto;
  extension: string;
}

async function validarDestino(url: URL): Promise<void> {
  if (url.protocol !== "https:") throw new ErrorDeDescarga("La foto no está en una dirección segura (https).");
  if (url.username || url.password || (url.port && url.port !== "443")) throw new ErrorDeDescarga("La dirección de la foto no es válida.");
  const servidor = url.hostname.replace(/^\[|\]$/g, "");
  let direcciones: string[];
  if (isIP(servidor)) {
    direcciones = [servidor];
  } else {
    try {
      direcciones = (await lookup(servidor, { all: true })).map((d) => d.address);
    } catch {
      throw new ErrorDeDescarga("No se encontró el sitio de la foto.");
    }
  }
  if (direcciones.length === 0 || direcciones.some(esIpInterna)) throw new ErrorDeDescarga("La dirección de la foto no es pública.");
}

/**
 * Baja la foto de `direccion` y devuelve sus bytes con el tipo real. Cualquier problema sale como ErrorDeDescarga.
 * `sitio` es el sitio del fabricante donde estaba publicada: va como referente, porque algunos solo entregan sus
 * fotos a pedidos que vienen de su propia página.
 *
 * Solo https, y con el certificado verificado contra el nombre: por eso, aunque un nombre cambie de dirección entre
 * la revisión y el pedido, un servicio interno no puede contestar (no tiene certificado válido para ese nombre).
 */
export async function descargarFoto(direccion: string, sitio?: string | null, esperaMs = 25_000): Promise<FotoDescargada> {
  let url: URL;
  try {
    url = new URL(direccion);
  } catch {
    throw new ErrorDeDescarga("La dirección de la foto no es válida.");
  }

  const referente = sitio && /^[a-z0-9.-]+\.[a-z]{2,}$/i.test(sitio) ? `https://${sitio}/` : null;
  const corte = new AbortController();
  const reloj = setTimeout(() => corte.abort(), esperaMs);
  try {
    for (let salto = 0; salto <= REDIRECCIONES; salto += 1) {
      await validarDestino(url);
      const respuesta = await fetch(url, {
        redirect: "manual",
        signal: corte.signal,
        headers: {
          "User-Agent": "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0 Safari/537.36",
          Accept: "image/webp,image/png,image/jpeg,image/*;q=0.8",
          ...(referente ? { Referer: referente } : {}),
        },
      });

      if (respuesta.status >= 300 && respuesta.status < 400) {
        const destino = respuesta.headers.get("location");
        await respuesta.body?.cancel().catch(() => undefined);
        if (!destino) throw new ErrorDeDescarga("El sitio redirige la foto sin decir adónde.");
        try {
          url = new URL(destino, url);
        } catch {
          throw new ErrorDeDescarga("El sitio redirige la foto a una dirección que no es válida.");
        }
        continue;
      }
      if (!respuesta.ok) throw new ErrorDeDescarga(`El sitio respondió ${respuesta.status} al pedir la foto.`);
      if (Number(respuesta.headers.get("content-length") ?? 0) > PESO_MAXIMO_DE_FOTO) throw new ErrorDeDescarga("La foto pesa más de 12 MB.");

      const lector = respuesta.body?.getReader();
      if (!lector) throw new ErrorDeDescarga("El sitio no devolvió la foto.");
      const partes: Uint8Array[] = [];
      let total = 0;
      for (;;) {
        const { done, value } = await lector.read();
        if (done) break;
        total += value.byteLength;
        if (total > PESO_MAXIMO_DE_FOTO) {
          await lector.cancel().catch(() => undefined);
          throw new ErrorDeDescarga("La foto pesa más de 12 MB.");
        }
        partes.push(value);
      }
      const bytes = Buffer.concat(partes);
      const tipo = tipoDeFoto(bytes);
      if (!tipo) throw new ErrorDeDescarga("Lo que devolvió el sitio no es una foto JPG, PNG ni WEBP.");
      return { bytes, tipo, extension: EXTENSION_DE_FOTO[tipo] };
    }
    throw new ErrorDeDescarga("La dirección de la foto redirige demasiadas veces.");
  } catch (e: unknown) {
    if (e instanceof ErrorDeDescarga) throw e;
    if (corte.signal.aborted) throw new ErrorDeDescarga("El sitio tardó demasiado en devolver la foto.");
    throw new ErrorDeDescarga("No se pudo bajar la foto del sitio.");
  } finally {
    clearTimeout(reloj);
  }
}
