/**
 * El servicio de búsqueda de imágenes que usa el buscador de fotos del panel (Serper, sobre Google Imágenes).
 * La clave va solo en la variable SERPER_API_KEY de Vercel: nunca en el código ni en una respuesta.
 * A ese servicio le llega únicamente el texto de la búsqueda (marca y número de parte, o marca y nombre).
 */
import type { CandidatoDeFoto } from "./fotosReglas.js";

export type MotivoDelBuscador = "sin_clave" | "clave" | "cupo" | "respuesta" | "red";

export class ErrorDelBuscador extends Error {
  constructor(
    readonly motivo: MotivoDelBuscador,
    mensaje: string,
  ) {
    super(mensaje);
  }
}

export const FALTA_LA_CLAVE = "Falta cargar SERPER_API_KEY en Vercel: sin esa clave el buscador de fotos no puede buscar.";

export function claveDelBuscador(): string {
  return process.env.SERPER_API_KEY?.trim() ?? "";
}

interface ImagenDeSerper {
  title?: unknown;
  imageUrl?: unknown;
  imageWidth?: unknown;
  imageHeight?: unknown;
  /** La página donde aparece la imagen. */
  link?: unknown;
  /** El dominio de esa página, por si la respuesta no trae la dirección entera. */
  domain?: unknown;
}

const texto = (valor: unknown) => (typeof valor === "string" ? valor : "");

/** Una búsqueda de imágenes. Devuelve los resultados tal cual, sin filtrar: de eso se ocupa elegirFotos. */
export async function buscarImagenes(consulta: string, esperaMs = 12_000): Promise<CandidatoDeFoto[]> {
  const clave = claveDelBuscador();
  if (!clave) throw new ErrorDelBuscador("sin_clave", FALTA_LA_CLAVE);

  let respuesta: Response;
  try {
    respuesta = await fetch("https://google.serper.dev/images", {
      method: "POST",
      headers: { "X-API-KEY": clave, "Content-Type": "application/json" },
      body: JSON.stringify({ q: consulta, gl: "ar", hl: "es", num: 20 }),
      signal: AbortSignal.timeout(esperaMs),
    });
  } catch {
    throw new ErrorDelBuscador("red", "No se pudo conectar con el servicio de búsqueda de imágenes.");
  }

  const cuerpo = await respuesta.text().catch(() => "");
  if (respuesta.status === 401 || respuesta.status === 403) {
    throw new ErrorDelBuscador("clave", "El servicio de búsqueda rechazó la clave. Revisá SERPER_API_KEY en Vercel.");
  }
  if (respuesta.status === 402 || respuesta.status === 429 || /credit/i.test(cuerpo.slice(0, 300))) {
    throw new ErrorDelBuscador("cupo", "El servicio de búsqueda no acepta más búsquedas por ahora: se terminó el cupo de la cuenta o hubo demasiadas seguidas.");
  }
  if (!respuesta.ok) throw new ErrorDelBuscador("respuesta", `El servicio de búsqueda respondió ${respuesta.status}.`);

  let datos: { images?: unknown };
  try {
    datos = JSON.parse(cuerpo) as { images?: unknown };
  } catch {
    throw new ErrorDelBuscador("respuesta", "El servicio de búsqueda devolvió algo que no se puede leer.");
  }
  const imagenes = Array.isArray(datos.images) ? (datos.images as ImagenDeSerper[]) : [];
  return imagenes
    .filter((imagen) => imagen && typeof imagen === "object" && texto(imagen.imageUrl) !== "")
    .map((imagen) => ({
      url: texto(imagen.imageUrl),
      pagina: texto(imagen.link) || (texto(imagen.domain) ? `https://${texto(imagen.domain)}/` : null),
      titulo: texto(imagen.title) || null,
      ancho: Number(imagen.imageWidth) || null,
      alto: Number(imagen.imageHeight) || null,
    }));
}
